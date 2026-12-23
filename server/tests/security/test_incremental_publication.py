"""Generated-catalog coverage for read-only incremental publication."""
from contextlib import closing
from dataclasses import asdict, astuple, replace
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[2]
sys.path[:0] = [str(HERE), str(SOURCE / "server/tests/security"),
                str(SOURCE / "server/scripts"), str(SOURCE / "server/backend")]

import test_library_semantic_index as samples
import incremental_library_refresh as scanner
import incremental_publication as publication
from incremental_publication import prepare_publication
from incremental_semantic_index import PendingGeneration
from app.access import semantic_bulk_vectors as bulk
from app.access.semantic_eligibility import SemanticEligibilityStore
from app.access.semantic_encoder import JointSpaceBinding
from app.access.visual_vector_artifacts import ImmutableVectorArtifact
from app.access.visual_vector_schema import create_visual_vector_schema


def _write_document(path, value):
    contents = samples.index.canonical(value)
    path.write_bytes(contents)
    path.chmod(0o600)
    return sha256(contents).hexdigest()


class IncrementalPublicationTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        snapshot, self.originals, self.private = samples._fixture(Path(scratch.name).resolve(), 6)
        self.assets = snapshot["assets"]
        snapshot["library_id"] = "family"
        self.model = samples.FakeModel()
        self.binding = JointSpaceBinding(self.model.image_identity, self.model.text_identity, "1" * 64)
        self.database = self.private / "catalog.sqlite"
        self.old_root = self.private / "incumbent"
        base = dict(snapshot, assets=self.assets[:1])
        samples.index.execute(base, self.old_root, model=self.model,
                              original_roots=[self.originals], free_space_floor=0)
        _, self.old_rows, _ = samples.index.inspect_library_index(self.old_root, expected_snapshot=base)
        self.store = bulk.write_bulk_vectors(self.private / "base.bulk", self.old_root, self.old_rows,
                                             self.model.image_identity, "family")
        eligible = [dict(asset_id=r.asset_id, source_sha256=r.source_sha256, record_id=r.record_id)
                    for r in self.old_rows]
        self.omitted = [dict(asset_id="2", source_sha256=self.assets[1]["sha256"], reason="source_missing")]
        policy_path = self.private / "incumbent.json"
        digest = _write_document(policy_path, dict(format_version=1, library_id="family",
            operator_reviewed=True, binding_sha256=self.binding.binding_sha256,
            bulk_sha256=self.store.file_sha256, index_evidence_sha256="2" * 64,
            eligible=eligible, omitted=self.omitted))
        self.guard = SemanticEligibilityStore(policy_path, digest, "family", self.binding.binding_sha256,
                                              self.store.file_sha256, SOURCE)
        with closing(sqlite3.connect(self.database)) as db:
            db.executescript("""CREATE TABLE assets(id INTEGER PRIMARY KEY, hash_sha256 TEXT,
                    file_size INTEGER, mime TEXT, path TEXT, status TEXT);
                CREATE TABLE access_libraries(id TEXT, state TEXT);
                CREATE TABLE access_asset_libraries(asset_id INTEGER, library_id TEXT);""")
            create_visual_vector_schema(db)
            db.executemany("INSERT INTO access_libraries VALUES(?, 'active')", [("family",), ("other",)])
            for asset in self.assets:
                key = int(asset["asset_id"])
                db.execute("INSERT INTO assets VALUES(?,?,?,?,?,?)",
                           (key, asset["sha256"], Path(asset["path"]).stat().st_size, asset["mime"],
                            asset["path"], "deleted" if key in (4, 6) else "active"))
                db.execute("INSERT INTO access_asset_libraries VALUES(?,?)",
                           (key, "other" if key == 5 else "family"))
            db.execute("INSERT INTO image_vector_artifacts VALUES(" + ",".join("?" * 16) + ")",
                       astuple(self.old_rows[0]))
            db.commit()
        self.database.chmod(0o600)

    def activate(self, asset_id):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("UPDATE assets SET status='active' WHERE id=?", (asset_id,))
            db.commit()

    def stage(self, name="stage", *, guard=None, store=None, overlay=None, pending=None):
        target = self.private / name
        get_catalog = scanner._catalog

        def current(*args):
            sources, records = get_catalog(*args)
            return sources, records | (overlay or {})

        with patch.object(samples.index, "_space_available"), patch.object(scanner, "_catalog", current):
            receipt = scanner.stage_imports(target, database=self.database, library_id="family",
                roots=[self.originals], binding=self.binding, guard=guard or self.guard,
                store=store or self.store, load_model=lambda: self.model, check=lambda: None, pending=pending)
        return target, receipt

    def publish(self, stage, receipt, *, dest="publication", deltas=None, guard=None, store=None, **kwargs):
        return prepare_publication(
            self.private / dest, stage_directory=stage, stage_receipt=receipt,
            delta_directories=[stage / "delta"] if deltas is None else deltas,
            database=self.database, library_id="family", original_roots=[self.originals],
            binding=kwargs.pop("binding", self.binding), guard=guard or self.guard, store=store or self.store,
            check=kwargs.pop("check", lambda: None), **kwargs,
        )

    @staticmethod
    def sidecar(prepared):
        return {entry["asset_id"]: ImmutableVectorArtifact(**entry)
                for entry in json.loads(prepared.artifact_path.read_bytes())}

    def test_closed_generation_and_read_only_rollback(self):
        stage, receipt = self.stage()
        before = [samples._digest(path) for path in (self.database, self.guard.path, self.store.path)]
        prepared = self.publish(stage, receipt)
        self.assertEqual((prepared.added, prepared.record_count), (1, 1))
        self.assertEqual(set(self.sidecar(prepared)), {"3"})
        self.assertEqual(samples._digest(prepared.artifact_path), prepared.artifact_sha256)
        self.assertEqual(samples._digest(prepared.store.path), receipt["bulk_sha256"])
        self.assertEqual(json.loads(prepared.guard.path.read_bytes())["omitted"], self.omitted)
        self.assertTrue(json.loads(prepared.guard.path.read_bytes())["operator_reviewed"])
        self.assertFalse(json.loads((stage / "candidate-policy.json").read_bytes())["operator_reviewed"])
        self.assertEqual(json.loads((prepared.directory / "PUBLICATION.private.json").read_bytes()),
                         prepared.descriptor)
        roster, persisted = scanner._catalog(self.database, "family", self.store.identity)
        self.assertEqual(set(persisted), {"1"})
        cohort = persisted | self.sidecar(prepared)
        hashes = {key: row[0] for key, row in roster.items()}
        self.assertEqual(prepared.guard.read_and_validate(hashes, cohort, library_id="family").eligible_ids,
                         {"1", "3"})
        self.assertEqual(prepared.store.snapshot(tuple(cohort.values()), library_id="family").count, 2)
        # Selecting the retained base recovers its previous exact cohort.
        self.assertEqual(self.guard.read_and_validate({k: hashes[k] for k in ("1", "2")}, persisted,
                                                      library_id="family").omitted_ids, {"2"})
        self.assertEqual(before, [samples._digest(p) for p in (self.database, self.guard.path, self.store.path)])

    def test_two_publications_keep_prior_overlay_and_never_extend_sql(self):
        stage, receipt = self.stage()
        first = self.publish(stage, receipt)
        old_overlay = self.sidecar(first)
        self.activate(4)
        stage, receipt = self.stage("next-stage", guard=first.guard, store=first.store, overlay=old_overlay)
        second = self.publish(stage, receipt, dest="next-publication", guard=first.guard,
                              store=first.store, previous_additions=old_overlay)
        self.assertEqual((second.added, second.record_count), (1, 2))
        combined = self.sidecar(second)
        self.assertEqual(list(combined), ["3", "4"])
        self.assertEqual(combined["3"], old_overlay["3"])
        self.assertEqual(second.base_artifacts_sha256, first.base_artifacts_sha256)
        self.assertEqual(list(scanner._catalog(self.database, "family", self.store.identity)[1]), ["1"])
        for altered in ({}, {"3": replace(old_overlay["3"], created_at=4)},
                        {"1": self.old_rows[0], **old_overlay}, {"5": old_overlay["3"], **old_overlay}):
            with self.subTest(altered=tuple(altered)):
                with self.assertRaises(ValueError):
                    self.publish(stage, receipt, dest=f"bad-{id(altered)}", guard=first.guard,
                                 store=first.store, previous_additions=altered)

    def test_pending_reuse_requires_original_delta_for_every_addition(self):
        first, receipt = self.stage()
        self.activate(4)
        combined, result = self.stage("pending-stage", pending=PendingGeneration(first, receipt))
        self.assertEqual((result["encoded"], result["reused"]), (1, 1))
        with self.assertRaises(ValueError):
            self.publish(combined, result, dest="missing-delta")
        prepared = self.publish(combined, result, deltas=[first / "delta", combined / "delta"])
        self.assertEqual(list(self.sidecar(prepared)), ["3", "4"])

    def test_legacy_windows_nested_digest_and_sibling_delta(self):
        stage, receipt = self.stage()
        delta = stage / "delta"
        sibling = self.private / "delta"
        delta.rename(sibling)
        sources, _ = scanner._catalog(self.database, "family", self.store.identity)
        digest = sha256(samples.index.canonical({
            key: sha256(samples.index.canonical(row)).hexdigest() for key, row in sources.items()
        })).hexdigest()
        evidence = json.loads((stage / "additions.json").read_bytes())
        evidence["catalog_sha256"] = digest
        evidence_hash = _write_document(stage / "additions.json", evidence)
        draft = json.loads((stage / "candidate-policy.json").read_bytes())
        draft["index_evidence_sha256"] = evidence_hash
        policy_hash = _write_document(stage / "candidate-policy.json", draft)
        legacy_receipt = dict(receipt, catalog_sha256=digest, evidence_sha256=evidence_hash, policy_sha256=policy_hash)
        legacy_receipt.pop("encoded")
        legacy_receipt.pop("reused")
        _write_document(stage / "STAGED.json", legacy_receipt)
        self.assertEqual(self.publish(stage, legacy_receipt, deltas=[sibling]).record_count, 1)

    def test_refuses_changed_original_membership_binding_and_receipt(self):
        stage, receipt = self.stage()
        with self.assertRaises(ValueError):
            self.publish(stage, dict(receipt, retained=2), dest="forged")
        wrong = JointSpaceBinding(self.model.image_identity, self.model.text_identity, "3" * 64)
        with self.assertRaises(ValueError):
            self.publish(stage, receipt, dest="wrong-binding", binding=wrong)
        source = Path(self.assets[2]["path"])
        data = source.read_bytes()
        source.write_bytes(data[:-1] + bytes((data[-1] ^ 1,)))
        with self.assertRaises(ValueError):
            self.publish(stage, receipt, dest="changed-image")
        source.write_bytes(data)
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("INSERT INTO access_asset_libraries VALUES(3, 'other')")
            db.commit()
        with self.assertRaises(ValueError):
            self.publish(stage, receipt, dest="cross-library")
        self.assertFalse(any(self.private.glob("*/PUBLICATION.private.json")))

    def test_refuses_rehashed_candidate_with_changed_retained_float32_bytes(self):
        stage, receipt = self.stage()
        path = stage / "candidate.bulk"
        changed = bytearray(path.read_bytes())
        _, payload = bulk._decode_container(bytes(changed))
        offset = len(changed) - len(payload)
        struct.pack_into(">f", changed, offset, -1.0)
        path.write_bytes(changed)
        digest = samples._digest(path)
        draft = json.loads((stage / "candidate-policy.json").read_bytes())
        draft["bulk_sha256"] = digest
        draft_hash = _write_document(stage / "candidate-policy.json", draft)
        trusted = dict(receipt, bulk_sha256=digest, policy_sha256=draft_hash)
        _write_document(stage / "STAGED.json", trusted)
        with self.assertRaises(ValueError):
            self.publish(stage, trusted)
        self.assertFalse((self.private / "publication/PUBLICATION.private.json").exists())

    def test_late_catalog_or_original_drift_prevents_completion(self):
        for what in ("catalog", "original"):
            with self.subTest(what=what):
                stage, receipt = self.stage(what + "-stage")
                create = publication._create

                def drift(path, chunks):
                    result = create(path, chunks)
                    if path.name == "records.json":
                        if what == "catalog":
                            self.activate(4)
                        else:
                            source = Path(self.assets[2]["path"])
                            data = source.read_bytes()
                            source.write_bytes(data + b"changed")
                    return result

                with patch.object(publication, "_create", side_effect=drift):
                    with self.assertRaises(ValueError):
                        self.publish(stage, receipt, dest=what)
                self.assertFalse((self.private / what / "PUBLICATION.private.json").exists())
                # Isolate the second cause from the first catalog change.
                if what == "catalog":
                    with closing(sqlite3.connect(self.database)) as db:
                        db.execute("UPDATE assets SET status='deleted' WHERE id=4")
                        db.commit()


if __name__ == "__main__":
    unittest.main()
