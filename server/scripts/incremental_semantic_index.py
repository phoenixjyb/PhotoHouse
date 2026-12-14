"""Prepare a separate additive generation from a reviewed semantic image index.

The operator supplies a fresh, membership-scoped catalog and a private output
directory. This module has no writer for the live database or provider config.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from hashlib import sha256
import os
from pathlib import Path
import re
import struct

from app.access import semantic_bulk_vectors as bulk
from app.access import semantic_eligibility as policy
from app.access.private_storage import require_private_directory, require_private_file
from app.access.visual_vector_artifacts import ImmutableVectorArtifact
from app.access.visual_vector_loader import _read_vector
from app.access.visual_candidates import canonical_vector_checksum


class RefreshRefused(ValueError):
    """The catalog needs reconciliation or the candidate is incomplete."""


def require(ok):
    if not ok:
        raise RefreshRefused("semantic_refresh_refused")


def additions(guard, store, library_id, hashes, records, check=lambda: None):
    """Check all prior rows, including omissions. Return ordered new IDs only."""
    require(guard.library_id == library_id == store.library_id)
    require(store.file_sha256 == guard.bulk_sha256)
    require(type(hashes) is dict and 0 < len(hashes) <= policy.MAX_ENTRIES)
    for key, value in hashes.items():
        require(type(key) is str and re.fullmatch(r"[1-9][0-9]{0,18}", key)
                and int(key) < 2**63 and type(value) is str
                and re.fullmatch(r"[0-9a-f]{64}", value))
    raw = policy._read_private(guard.path, guard.file_sha256, check, lambda _: None)
    doc = policy._strict_json(raw)
    historical = {row["asset_id"] for row in doc["eligible"] + doc["omitted"]}
    require(historical <= hashes.keys())
    # The old generation must be complete and unchanged within the current
    # transaction. Never call the serving path with a filtered catalog.
    confirmed = guard.read_and_validate(
        {key: hashes[key] for key in historical}, records, library_id=library_id, check=check)
    require(confirmed.eligible_ids | confirmed.omitted_ids == historical)
    require(store.snapshot(tuple(records.values()), library_id=library_id, check=check).count == len(records))
    return tuple(sorted(hashes.keys() - historical, key=int)), doc["omitted"]


def _create(path, chunks):
    require_private_directory(path.parent)
    signature = sha256()
    with open(path, "xb", opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
        require_private_file(path)
        for data in chunks:
            stream.write(data)
            signature.update(data)
        stream.flush()
        os.fsync(stream.fileno())
    require_private_file(path)
    return signature.hexdigest()


def _write_candidate(directory, base, old, fresh, vector_root, library_id, check):
    """Reuse verified float32 bytes, including when IDs interleave numerically."""
    identity = base.identity
    digest, ordered = bulk._valid_artifact_cohort(
        tuple(old.values()) + tuple(fresh.values()), identity, library_id, check)
    raw, _ = bulk._read_secure_file(base.path, base.file_sha256, check, lambda _: None)
    previous, data = bulk._decode_container(raw)
    expected = sorted(old, key=int)
    require(previous["asset_ids"] == expected and previous["identity"] == asdict(identity))
    offsets = {key: n for n, key in enumerate(expected)}
    width = 4 * identity.dimension
    header = bulk._canonical_json(dict(schema=1, library_id=library_id, identity=asdict(identity),
        identity_sha256=digest, cohort_sha256=bulk._cohort_digest(ordered, check),
        count=len(ordered), asset_ids=[r.asset_id for r in ordered]))
    require(len(header) <= bulk.MAX_HEADER_BYTES)
    prefix = bulk._MAGIC + struct.pack(">I", len(header)) + header
    require(len(prefix) + width * len(ordered) <= bulk.MAX_BULK_BYTES)

    def rows():
        yield prefix
        for record in ordered:
            check()
            if record.asset_id in offsets:
                start = width * offsets[record.asset_id]
                yield data[start:start + width]
            else:
                vector = _read_vector(vector_root, record)
                require(vector is not None and
                        canonical_vector_checksum(vector) == record.component_sha256)
                yield struct.pack(f">{identity.dimension}f", *vector)

    path = directory / "candidate.bulk"
    file_hash = _create(path, rows())
    result = bulk.BulkVectorStore(path, file_hash, library_id, identity)
    require(result.snapshot(ordered, library_id=library_id, check=check).count == len(ordered))
    return result, ordered


@dataclass(frozen=True)
class PendingGeneration:
    """The receipt must come from a trusted earlier run, never directory discovery."""
    directory: Path
    receipt: dict

    def reopen(self, guard, store, old, ids, hashes, omitted, check):
        receipt = self.receipt
        require(type(receipt) is dict and receipt.get("activated") is False
                and receipt.get("retained") == len(old) and receipt.get("omitted") == len(omitted))

        def read(name, digest):
            return policy._strict_json(policy._read_private(
                self.directory / name, digest, check, lambda _: None))

        pinned = sha256(bulk._canonical_json(receipt)).hexdigest()
        require(read("STAGED.json", pinned) == receipt)
        evidence = read("additions.json", receipt["evidence_sha256"])
        require(evidence["previous"] == guard.descriptor
                and evidence["library_id"] == guard.library_id
                and evidence["catalog_sha256"] == receipt["catalog_sha256"])
        draft = read("candidate-policy.json", receipt["policy_sha256"])
        require(draft["operator_reviewed"] is False and draft["omitted"] == omitted
                and draft["library_id"] == guard.library_id
                and draft["binding_sha256"] == guard.binding_sha256
                and draft["bulk_sha256"] == receipt["bulk_sha256"]
                and draft["index_evidence_sha256"] == receipt["evidence_sha256"])
        rows = tuple(ImmutableVectorArtifact(**r) for r in evidence["additions"])
        cached = {r.asset_id: r for r in rows}
        require(0 < len(rows) == len(cached) == receipt["added"]
                and cached.keys() <= set(ids)
                and all(hashes[k] == r.source_sha256 for k, r in cached.items()))
        base = bulk.BulkVectorStore(self.directory / "candidate.bulk", receipt["bulk_sha256"],
                                    guard.library_id, store.identity)
        cohort = tuple(old.values()) + rows
        require(base.snapshot(cohort, library_id=guard.library_id, check=check).count == len(cohort))
        return base, cached


def stage(directory: Path, *, library_id, guard, store, current, prepare, check=lambda: None,
          pending: PendingGeneration | None = None, verify_reuse=None):
    """Call prepare only for current additions and commit a receipt last.

    current returns (hashes by ID, approved records by ID, membership/source
    fingerprint) from a consistent read. prepare receives the IDs and matching
    hashes and returns (verified delta index root, new artifact sequence).
    A pending batch may supply verified bytes but can never replace the reviewed
    guard. Rejected or incomplete generations never receive a completion receipt.
    """
    require_private_directory(directory)
    require(directory.is_absolute() and directory.resolve(strict=True) == directory
            and not any(directory.iterdir()))
    check()
    snapshot = current()
    hashes, old, version = snapshot
    require(type(version) is str and re.fullmatch(r"[0-9a-f]{64}", version))
    ids, omitted = additions(guard, store, library_id, hashes, old, check)
    base, cached = store, {}
    if pending is not None:
        require(type(pending) is PendingGeneration and callable(verify_reuse))
        base, cached = pending.reopen(guard, store, old, ids, hashes, omitted, check)
        verify_reuse(tuple(cached))
    request = {key: hashes[key] for key in ids if key not in cached}
    if not request:
        require(current() == snapshot)
        return dict(added=0, encoded=0, reused=len(cached), retained=len(old),
                    omitted=len(omitted), activated=False)
    check()
    root, values = prepare(request.copy())
    fresh = {item.asset_id: item for item in values}
    require(len(fresh) == len(values) and fresh.keys() == request.keys())
    require(all(item.source_sha256 == hashes[key] for key, item in fresh.items()))
    require(current() == snapshot)
    candidate, ordered = _write_candidate(directory, base, old | cached, fresh, root, library_id, check)
    require(len(ordered) + len(omitted) == len(hashes))
    accumulated = cached | fresh
    evidence = dict(library_id=library_id, catalog_sha256=version, previous=guard.descriptor,
                    additions=[asdict(accumulated[key]) for key in ids])
    if pending is not None:
        evidence["parent_evidence_sha256"] = pending.receipt["evidence_sha256"]
    encoded = bulk._canonical_json(evidence)
    evidence_hash = _create(directory / "additions.json", [encoded])
    proposed = dict(format_version=1, library_id=library_id, operator_reviewed=False,
                    binding_sha256=guard.binding_sha256, bulk_sha256=candidate.file_sha256,
                    index_evidence_sha256=evidence_hash, omitted=omitted,
                    eligible=[dict(asset_id=r.asset_id, source_sha256=r.source_sha256,
                                   record_id=r.record_id) for r in ordered])
    raw = bulk._canonical_json(proposed)
    require(len(raw) <= policy.MAX_POLICY_BYTES)
    policy_hash = _create(directory / "candidate-policy.json", [raw])
    check()
    require(current() == snapshot)
    require(additions(guard, store, library_id, hashes, old, check) == (ids, omitted))
    result = dict(added=len(ids), encoded=len(fresh), reused=len(cached),
                  retained=len(old), omitted=len(omitted), activated=False,
                  bulk_sha256=candidate.file_sha256, policy_sha256=policy_hash,
                  evidence_sha256=evidence_hash, catalog_sha256=version)
    _create(directory / "STAGED.json", [bulk._canonical_json(result)])
    return result
