"""Verify and prepare one operator-authorized, additive SigLIP2 generation.

The caller retains the current reviewed generation and supplies a separately
trusted stage receipt. Publication builds an immutable private sidecar and
never opens the catalog for writes. The caller owns selection and rollback.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from hashlib import sha256
from pathlib import Path
import struct

import library_semantic_index as index
from incremental_library_refresh import _catalog
from incremental_semantic_index import _create, additions, require
from app.access import semantic_bulk_vectors as bulk
from app.access import semantic_eligibility as policy
from app.access.private_storage import require_private_directory, require_private_file, sync_directory
from app.access.semantic_encoder import JointSpaceBinding
from app.access.visual_vector_artifacts import (
    ImmutableVectorArtifact, identity_sha256, validate_artifact,
)
from app.access.visual_vector_loader import _read_vector
from app.access.visual_candidates import canonical_vector_checksum


_MAX_ADDITIONS = 128
_MAX_BYTES = 8 * 1024**3
_RECEIPT_FIELDS = {
    "added", "retained", "omitted", "activated", "bulk_sha256", "policy_sha256",
    "evidence_sha256", "catalog_sha256",
}


@dataclass(frozen=True, slots=True)
class PreparedPublication:
    directory: Path
    guard: policy.SemanticEligibilityStore
    store: bulk.BulkVectorStore
    artifact_path: Path
    artifact_sha256: str
    catalog_sha256: str
    base_artifacts_sha256: str
    added: int
    record_count: int

    @property
    def descriptor(self) -> dict:
        return {
            "bulk_vectors": self.store.descriptor,
            "eligibility": {"path": str(self.guard.path), "file_sha256": self.guard.file_sha256},
            "artifacts": {"path": str(self.artifact_path), "file_sha256": self.artifact_sha256},
            "catalog_sha256": self.catalog_sha256,
            "base_artifacts_sha256": self.base_artifacts_sha256,
            "added": self.added,
            "record_count": self.record_count,
        }



def _directory(path):
    path = index.preparation._canonical_path(path, directory=True)
    require_private_directory(path)
    return path


def _database(path):
    path = index.preparation._canonical_path(path, directory=False)
    require_private_file(path)
    return path


def _digest(value):
    return sha256(index.canonical(value)).hexdigest()


def _pinned_document(path, digest, check):
    raw = policy._read_private(path, digest, check, lambda _: None)
    doc = policy._strict_json(raw)
    require(type(doc) is dict and index.canonical(doc) == raw)
    return doc, raw


def _receipt(directory, trusted, sources, check):
    require(type(trusted) is dict and set(trusted) in
            (_RECEIPT_FIELDS, _RECEIPT_FIELDS | {"encoded", "reused"}))
    for key in ("added", "retained", "omitted"):
        require(type(trusted[key]) is int and 0 <= trusted[key] <= policy.MAX_ENTRIES)
    require(trusted["activated"] is False and 0 < trusted["added"] <= _MAX_ADDITIONS)
    for key in ("bulk_sha256", "policy_sha256", "evidence_sha256", "catalog_sha256"):
        require(policy._valid_hash(trusted[key]))
    receipt, _ = _pinned_document(directory / "STAGED.json", _digest(trusted), check)
    require(receipt == trusted)
    if "encoded" in receipt:
        require(type(receipt["encoded"]) is int and type(receipt["reused"]) is int
                and 0 < receipt["encoded"] <= receipt["added"] and 0 <= receipt["reused"]
                and receipt["encoded"] + receipt["reused"] == receipt["added"])
        expected = _digest(sources)
    else:
        # The earlier approved Windows scanner hashed each row before hashing
        # the whole roster. Receipt field sets identify these two producers.
        expected = _digest({key: _digest(value) for key, value in sources.items()})
    require(receipt["catalog_sha256"] == expected)
    return receipt


def _source_catalog(keys, sources, roots, check):
    total = 0
    selected = {}
    for key in keys:
        check()
        digest, size, mime, name = sources[key]
        require(type(size) is int and 0 < size <= index.preparation.MAX_ORIGINAL_BYTES
                and mime in ("image/jpeg", "image/png"))
        total += size
        require(total <= _MAX_BYTES)
        path = index.preparation._approved_source(name, roots)
        require(path.lstat().st_size == size)
        selected[key] = dict(asset_id=key, path=str(path), sha256=digest, mime=mime,
                             width=None, height=None)
    return selected


def _delta_files(directories, candidates, selected, sources, roots, library_id, binding, check):
    vectors, source_stats = {}, {}
    for directory in directories:
        check()
        require(not any(directory.is_relative_to(root) for root in roots))
        snapshot = index.validate_snapshot(index._load_json_inspector(
            directory / "snapshot.json", index.MAX_MANIFEST_BYTES))
        ids = tuple(entry["asset_id"] for entry in snapshot["assets"])
        require(0 < len(ids) <= len(candidates) and set(ids) <= candidates.keys() - vectors.keys()
                and tuple(sorted(ids, key=int)) == ids)
        expected = dict(schema=index.SCHEMA, library_id=library_id,
                        assets=[selected[key] for key in ids])
        run = index._load_json_inspector(directory / "run.json", index.MAX_DOCUMENT_BYTES)
        require(index._validate_roots(run["original_roots"]) == roots)
        manifest, rows, identities = index.inspect_library_index(directory, expected_snapshot=expected)
        require(manifest["complete"] is True and len(rows) == len(ids)
                and identities == {"image": binding.image_identity, "text": binding.text_identity})
        for row, summary in zip(rows, manifest["records"], strict=True):
            key = row.asset_id
            require(row == candidates[key] and row.model_name == index.MODEL_NAME)
            path = selected[key]["path"]
            source_stat = summary["source_stat_identity"]
            require(Path(path).lstat().st_size == sources[key][1])
            index._verify_source(path, row.source_sha256, source_stat, roots, check)
            pin = (row.source_sha256, source_stat)
            require(source_stats.setdefault(path, pin) == pin)
            vector = _read_vector(directory, row)
            require(vector is not None and canonical_vector_checksum(vector) == row.component_sha256)
            vectors[key] = vector
    require(vectors.keys() == candidates.keys())
    return vectors, source_stats


def _candidate(directory, receipt, guard, store, old, ids, omitted, sources, check):
    evidence, raw = _pinned_document(directory / "additions.json", receipt["evidence_sha256"], check)
    parent_fields = {"parent_evidence_sha256"} if receipt.get("reused", 0) else set()
    require(set(evidence) == {"library_id", "catalog_sha256", "previous", "additions"} | parent_fields
            and evidence["previous"] == guard.descriptor and evidence["library_id"] == guard.library_id
            and evidence["catalog_sha256"] == receipt["catalog_sha256"]
            and (not parent_fields or policy._valid_hash(evidence["parent_evidence_sha256"])))
    require(type(evidence["additions"]) is list and len(evidence["additions"]) == len(ids))
    fresh = {}
    for key, entry in zip(ids, evidence["additions"], strict=True):
        check()
        require(type(entry) is dict and set(entry) == set(ImmutableVectorArtifact.__dataclass_fields__))
        row = ImmutableVectorArtifact(**entry)
        require(validate_artifact(row, store.identity) and row.asset_id == key
                and row.source_sha256 == sources[key][0])
        fresh[key] = row
    cohort = tuple((old | fresh)[key] for key in sorted(old.keys() | fresh.keys(), key=int))
    draft, _ = _pinned_document(directory / "candidate-policy.json", receipt["policy_sha256"], check)
    proposed = dict(format_version=1, library_id=guard.library_id, operator_reviewed=False,
        binding_sha256=guard.binding_sha256, bulk_sha256=receipt["bulk_sha256"],
        index_evidence_sha256=receipt["evidence_sha256"], omitted=omitted,
        eligible=[dict(asset_id=r.asset_id, source_sha256=r.source_sha256, record_id=r.record_id)
                  for r in cohort])
    require(index.canonical(draft) == index.canonical(proposed))
    return fresh, cohort, draft, raw


def _bulk_bytes(path, digest, identity, library_id, rows, check):
    raw, _ = bulk._read_secure_file(path, digest, check, None)
    header, payload = bulk._decode_container(raw)
    expected = dict(schema=1, library_id=library_id, identity=asdict(identity),
        identity_sha256=identity_sha256(identity), cohort_sha256=bulk._cohort_digest(rows, check),
        count=len(rows), asset_ids=[row.asset_id for row in rows])
    require(header == expected)
    return raw, payload


def _candidate_bytes(stage, receipt, store, cohort, old, fresh_vectors, check):
    old_rows = tuple(old[key] for key in sorted(old, key=int))
    _, previous = _bulk_bytes(store.path, store.file_sha256, store.identity, store.library_id,
                              old_rows, check)
    raw, payload = _bulk_bytes(stage / "candidate.bulk", receipt["bulk_sha256"], store.identity,
                               store.library_id, cohort, check)
    width = store.identity.dimension * 4
    positions = {row.asset_id: n * width for n, row in enumerate(old_rows)}
    for n, row in enumerate(cohort):
        check()
        key = row.asset_id
        if key in positions:
            start = positions[key]
            expected = previous[start:start + width]
        else:
            expected = struct.pack(f">{row.dimension}f", *fresh_vectors[key])
        require(payload[n * width:(n + 1) * width] == expected)
    return raw


def _approved_overlay(previous_additions, sources, persisted, identity, check):
    if previous_additions is None:
        return {}
    require(type(previous_additions) is dict and len(previous_additions) <= policy.MAX_ENTRIES
            and not previous_additions.keys() & persisted.keys())
    overlay = dict(previous_additions)
    for key, record in overlay.items():
        check()
        require(type(key) is str and key in sources
                and validate_artifact(record, identity) and record.asset_id == key
                and record.source_sha256 == sources[key][0] and record.model_name == index.MODEL_NAME)
    return overlay


def prepare_publication(destination: Path, *, stage_directory, stage_receipt, delta_directories,
                        database, library_id, original_roots, binding, guard, store,
                        check, previous_additions: dict[str, ImmutableVectorArtifact] | None = None
                        ) -> PreparedPublication:
    """Create an inactive reviewed bulk, eligibility policy and artifact sidecar.

    Any previous sidecar rows must be supplied explicitly. They are accepted
    only if they exactly match the current reviewed guard and bulk cohort
    after joining them to active image records in the chosen library.
    """
    check()
    require(type(binding) is JointSpaceBinding
            and type(guard) is policy.SemanticEligibilityStore and type(store) is bulk.BulkVectorStore
            and binding.binding_sha256 == guard.binding_sha256 and binding.image_identity == store.identity
            and guard.library_id == store.library_id == library_id and guard.bulk_sha256 == store.file_sha256)
    database = _database(database)
    db_stat = database.lstat()
    require(db_stat.st_ino > 0)
    roots = index._validate_roots(original_roots)
    stage = _directory(stage_directory)
    require(type(delta_directories) in (tuple, list) and 1 <= len(delta_directories) <= _MAX_ADDITIONS)
    deltas = tuple(_directory(directory) for directory in delta_directories)
    require(len(set(deltas)) == len(deltas))
    destination = Path(destination)
    for path in (stage, *deltas, guard.path, store.path, database, guard.source_root):
        require(not destination.is_relative_to(path) and not path.is_relative_to(destination))
    destination = index._private_target(destination, roots, resume=False)
    sources, persisted = _catalog(database, library_id, store.identity)
    overlay = _approved_overlay(previous_additions, sources, persisted, store.identity, check)
    old = persisted | overlay
    receipt = _receipt(stage, stage_receipt, sources, check)
    hashes = {key: row[0] for key, row in sources.items()}
    ids, omitted = additions(guard, store, library_id, hashes, old, check)
    require(len(ids) == receipt["added"] and len(old) == receipt["retained"]
            and len(omitted) == receipt["omitted"])
    fresh, cohort, draft, evidence = _candidate(stage, receipt, guard, store, old, ids, omitted, sources, check)
    selected = _source_catalog(ids, sources, roots, check)
    vectors, source_stats = _delta_files(deltas, fresh, selected, sources, roots, library_id, binding, check)
    candidate = _candidate_bytes(stage, receipt, store, cohort, old, vectors, check)
    new_bulk_path = destination / "vectors.bulk"
    # Keep the operator's deadline active during the potentially large copy.
    view = memoryview(candidate)
    step = 1024 * 1024

    def chunks():
        for offset in range(0, len(candidate), step):
            check()
            yield view[offset:offset + step]

    new_bulk_sha = _create(new_bulk_path, chunks())
    require(new_bulk_sha == receipt["bulk_sha256"])
    require(_create(destination / "additions.json", [evidence]) == receipt["evidence_sha256"])
    approved = bulk._canonical_json(dict(draft, operator_reviewed=True))
    require(len(approved) <= policy.MAX_POLICY_BYTES)
    new_policy_path = destination / "eligibility.json"
    new_policy_sha = _create(new_policy_path, [approved])
    new_store = bulk.BulkVectorStore(new_bulk_path, new_bulk_sha, library_id, store.identity)
    new_guard = policy.SemanticEligibilityStore(new_policy_path, new_policy_sha, library_id,
                                                binding.binding_sha256, new_bulk_sha, guard.source_root)
    require(new_guard.read_and_validate(hashes, old | fresh, library_id=library_id,
                                        check=check).omitted_ids == frozenset(r["asset_id"] for r in omitted))
    overlay_rows = overlay | fresh
    records = []
    for key in sorted(overlay_rows, key=int):
        check()
        records.append(asdict(overlay_rows[key]))
    encoded = bulk._canonical_json(records)
    require(len(encoded) <= policy.MAX_POLICY_BYTES)
    artifact_path = destination / "records.json"
    artifact_sha = _create(artifact_path, [encoded])
    require(_catalog(database, library_id, store.identity) == (sources, persisted))
    for path, (_, source_stat) in source_stats.items():
        check()
        index._verify_source_stat(path, source_stat, roots)
    end = database.lstat()
    require((db_stat.st_dev, db_stat.st_ino) == (end.st_dev, end.st_ino))
    base_rows = tuple(persisted[key] for key in sorted(persisted, key=int))
    prepared = PreparedPublication(destination, new_guard, new_store, artifact_path, artifact_sha,
                                  _digest(sources), bulk._cohort_digest(base_rows, check),
                                  len(fresh), len(overlay_rows))
    check()
    _create(destination / "PUBLICATION.private.json", [index.canonical(prepared.descriptor)])
    sync_directory(destination)
    sync_directory(destination.parent)
    return prepared
