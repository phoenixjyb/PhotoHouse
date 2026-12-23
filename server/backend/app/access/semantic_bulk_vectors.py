"""Explicit, bounded immutable bulk snapshots for semantic vector ranking.

This module is a storage primitive only. It has no provider, model, database,
configuration, or activation behavior. Callers must select it explicitly and
must supply the complete current ready-artifact cohort on every snapshot.
"""
from __future__ import annotations

from dataclasses import asdict
from functools import lru_cache
import hashlib
import json
import math
import operator
import os
from pathlib import Path
import re
import stat
import struct
import sys
import threading
from typing import Callable

from . import semantic_eligibility as eligibility_format
from .semantic_eligibility import SemanticEligibilityStore, SemanticEligibilityUnavailable
from .private_storage import require_private_directory, require_private_file
from .vector_acceleration import backend as _vector_backend
from .visual_candidates import MAX_DIMENSION, VectorRecord, VectorSpaceIdentity, _canonical_components
from .visual_vector_artifacts import ImmutableVectorArtifact, identity_sha256, validate_artifact
from .visual_vector_loader import _COLUMNS, _checked_root, _is_reparse, _read_vector, _root_snapshot, _same_file


MAX_BULK_BYTES = 128 * 1024 * 1024
MAX_HEADER_BYTES = 32 * 1024 * 1024
MAX_CACHE_BYTES = 256 * 1024 * 1024
MAX_CANDIDATES = 100_000
_MAGIC = b"PHVSBULK1\0"
_LIBRARY = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}\Z", re.ASCII)
_ASSET_ID = re.compile(r"[1-9][0-9]{0,18}\Z", re.ASCII)
_SHA256 = re.compile(r"[0-9a-f]{64}\Z", re.ASCII)
_READ_CHUNK = 1024 * 1024
_CACHE_BLOCK_BYTES = 4 * 1024 * 1024
_RANK_NUMPY_MIN_ROWS = 128
_RANK_NUMPY_MIN_DIMENSION = 128
_RANK_PRODUCT_BUFFER_BYTES = 4 * 1024 * 1024
_CACHE_LAYOUT = "canonical_f64_native_v1"
_ARTIFACT_COHORT_FIELDS = (
    "record_id", "asset_id", "source_sha256", "model_name", "artifact_sha256",
    "preprocessing_sha256", "vector_space_id", "model_version", "dimension",
    "normalization", "identity_sha256", "relative_path", "file_sha256",
    "component_sha256", "created_at", "status",
)
_ARTIFACT_COHORT_GETTER = operator.attrgetter(*_ARTIFACT_COHORT_FIELDS)
_ARTIFACT_COHORT_TYPES = tuple(
    int if name in ("dimension", "created_at") else str
    for name in _ARTIFACT_COHORT_FIELDS
)
_ARTIFACT_SQL_FIELDS = tuple(_COLUMNS.split(","))
_ARTIFACT_SQL_TYPES = tuple(
    int if name == "asset_id" else expected
    for name, expected in zip(_ARTIFACT_COHORT_FIELDS, _ARTIFACT_COHORT_TYPES)
)


class BulkVectorUnavailable(ValueError):
    """Fixed refusal for invalid, stale, or unsafe bulk vector data."""

    def __init__(self):
        super().__init__("bulk_vectors_unavailable")


class _CallbackFailure(Exception):
    def __init__(self, error):
        self.error = error


def _unavailable():
    raise BulkVectorUnavailable() from None


def _check_callback(check: Callable[[], None]) -> None:
    if not callable(check):
        _unavailable()
    try:
        check()
    except BaseException as error:
        raise _CallbackFailure(error) from None


def _call_charge(charge, amount):
    if not callable(charge):
        _unavailable()
    try:
        charge(amount)
    except BaseException as error:
        raise _CallbackFailure(error) from None


def _unwrap_callbacks(function):
    def wrapped(*args, **kwargs):
        try:
            return function(*args, **kwargs)
        except _CallbackFailure as failure:
            raise failure.error
        except (MemoryError, RecursionError, OverflowError):
            _unavailable()
    return wrapped


def _valid_library(library_id: object) -> bool:
    return type(library_id) is str and _LIBRARY.fullmatch(library_id) is not None


def _valid_artifact_cohort(artifacts, identity, library_id, check):
    if type(artifacts) is not tuple or len(artifacts) > MAX_CANDIDATES:
        _unavailable()
    if not _valid_library(library_id) or type(identity) is not VectorSpaceIdentity:
        _unavailable()
    try:
        identity_digest = identity_sha256(identity)
    except (AttributeError, TypeError, ValueError):
        _unavailable()
    seen_ids, seen_records = set(), set()
    for artifact in artifacts:
        _check_callback(check)
        if type(artifact) is not ImmutableVectorArtifact or not validate_artifact(artifact, identity):
            _unavailable()
        if artifact.asset_id in seen_ids or artifact.record_id in seen_records:
            _unavailable()
        seen_ids.add(artifact.asset_id)
        seen_records.add(artifact.record_id)
    ordered = tuple(sorted(artifacts, key=lambda item: (int(item.asset_id), item.record_id)))
    return identity_digest, ordered


def _canonical_json(value) -> bytes:
    try:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True,
                          allow_nan=False).encode("ascii")
    except (TypeError, ValueError, UnicodeEncodeError, OverflowError):
        _unavailable()


def _cohort_digest(artifacts, check) -> str:
    digest = hashlib.sha256()
    for artifact in artifacts:
        _check_callback(check)
        encoded = _canonical_json(asdict(artifact))
        digest.update(struct.pack(">I", len(encoded)))
        digest.update(encoded)
    return digest.hexdigest()


def _artifact_cohort_key(artifacts, check):
    """Copy validated cohort metadata into immutable primitive tuples."""
    rows = []
    for artifact in artifacts:
        _check_callback(check)
        if type(artifact) is not ImmutableVectorArtifact:
            _unavailable()
        # Cold callers validate grammar before this copy. Warm callers rely on
        # exact primitive types plus equality with the prior validated rows.
        # Store values rather than frozen dataclass references: object.__setattr__
        # can still mutate a retained dataclass instance after this snapshot.
        row = _ARTIFACT_COHORT_GETTER(artifact)
        if not all(map(operator.is_, map(type, row), _ARTIFACT_COHORT_TYPES)):
            _unavailable()
        rows.append(row)
    return tuple(rows)


def _warm_artifact_cohort_key(artifacts, cached, check):
    """Copy current fields for comparison with one prior validated cohort."""
    if (type(artifacts) is not tuple or len(artifacts) > MAX_CANDIDATES
            or type(cached) is not _CacheGeneration or len(cached) != 3
            or type(cached[0]) is not tuple or len(cached[0]) != 4
            or type(cached[1]) is not tuple or len(cached[1]) != len(artifacts)):
        return None
    # The cached rows came from a complete validation and are immutable builtin
    # primitives. A warm hit still copies and type-checks every current field;
    # equality can therefore reuse only the prior grammar/cohort proof.
    return _artifact_cohort_key(artifacts, check)


def _private_artifact_copies(cohort_key, check):
    """Detach downstream work from caller-owned artifact instances."""
    copies = []
    for row in cohort_key:
        _check_callback(check)
        if type(row) is not tuple or len(row) != len(_ARTIFACT_COHORT_FIELDS):
            _unavailable()
        copies.append(ImmutableVectorArtifact(*row))
    return tuple(copies)


def _safe_file_parent(path: Path):
    if (not isinstance(path, Path) or not path.is_absolute() or ".." in path.parts
            or path.name in ("", ".", "..")):
        _unavailable()
    snapshot = _root_snapshot(path.parent)
    if snapshot is None:
        _unavailable()
    return snapshot


def _write_all(fd: int, data: bytes, check: Callable[[], None]) -> None:
    offset = 0
    while offset < len(data):
        _check_callback(check)
        wrote = os.write(fd, data[offset:offset + _READ_CHUNK])
        if wrote <= 0:
            _unavailable()
        offset += wrote


@_unwrap_callbacks
def write_bulk_vectors(destination, vector_root, artifacts, identity, library_id,
                       check=lambda: None) -> "BulkVectorStore":
    """Build and atomically publish an immutable bulk file without overwrite."""
    _check_callback(check)
    identity_digest, artifacts = _valid_artifact_cohort(artifacts, identity, library_id, check)
    if not isinstance(vector_root, Path) or _checked_root(vector_root) is None:
        _unavailable()
    if (not isinstance(destination, Path) or not destination.is_absolute()
            or ".." in destination.parts):
        _unavailable()
    parent_snapshot = _safe_file_parent(destination)
    try:
        require_private_directory(destination.parent)
    except (OSError, ValueError, TypeError):
        _unavailable()
    header = {
        "schema": 1,
        "library_id": library_id,
        "identity": asdict(identity),
        "identity_sha256": identity_digest,
        "cohort_sha256": _cohort_digest(artifacts, check),
        "count": len(artifacts),
        "asset_ids": [item.asset_id for item in artifacts],
    }
    header_bytes = _canonical_json(header)
    if len(header_bytes) > MAX_HEADER_BYTES:
        _unavailable()
    raw_prefix = _MAGIC + struct.pack(">I", len(header_bytes)) + header_bytes
    if len(raw_prefix) > MAX_BULK_BYTES:
        _unavailable()
    temp = destination.with_name(f".{destination.name}.{os.urandom(16).hex()}.tmp")
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    fd = None
    owned_temp = None
    try:
        _check_callback(check)
        fd = os.open(temp, flags, 0o600)
        created = os.fstat(fd)
        owned_temp = (created.st_dev, created.st_ino)
        try:
            require_private_file(temp)
        except (OSError, ValueError, TypeError):
            _unavailable()
        _write_all(fd, raw_prefix, check)
        payload_bytes = len(artifacts) * identity.dimension * 4
        if len(raw_prefix) + payload_bytes > MAX_BULK_BYTES:
            _unavailable()
        for artifact in artifacts:
            _check_callback(check)
            vector = _read_vector(vector_root, artifact)
            _check_callback(check)
            if vector is None:
                _unavailable()
            record = VectorRecord(artifact.asset_id, identity, vector, artifact.component_sha256)
            try:
                _canonical_components(record, identity)
                packed = struct.pack(f">{identity.dimension}f", *vector)
            except (ValueError, TypeError, OverflowError, struct.error):
                _unavailable()
            _write_all(fd, packed, check)
        os.fsync(fd)
        os.close(fd)
        fd = None
        _check_callback(check)
        if _root_snapshot(destination.parent) != parent_snapshot:
            _unavailable()
        # A hard link publishes the complete inode atomically and refuses an
        # existing final name. Temp and final remain in the same directory.
        os.link(temp, destination, follow_symlinks=False)
        os.unlink(temp)
        temp = None
        try:
            require_private_file(destination)
        except (OSError, ValueError, TypeError):
            _unavailable()
        if _root_snapshot(destination.parent) != parent_snapshot:
            _unavailable()
        raw_hash = _hash_published(destination, check)
        return BulkVectorStore(destination, raw_hash, library_id, identity)
    except BulkVectorUnavailable:
        raise
    except (OSError, TypeError, OverflowError, MemoryError):
        _unavailable()
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if temp is not None and owned_temp is not None:
            try:
                info = os.lstat(temp)
                if (_root_snapshot(destination.parent) == parent_snapshot
                        and stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode)
                        and not _is_reparse(info) and info.st_nlink == 1
                        and (info.st_dev, info.st_ino) == owned_temp):
                    os.unlink(temp)
            except OSError:
                pass


def _hash_published(path, check):
    raw, _ = _read_secure_file(path, None, check, None)
    return hashlib.sha256(raw).hexdigest()


def _read_secure_file(path: Path, expected_sha: str | None, check, charge):
    parent_snapshot = _safe_file_parent(path)
    try:
        require_private_directory(path.parent)
        before = os.lstat(path)
        require_private_file(path)
        if (not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(before.st_mode)
                or _is_reparse(before) or before.st_nlink != 1
                or before.st_size > MAX_BULK_BYTES or before.st_size < len(_MAGIC) + 4):
            _unavailable()
        if os.name != "nt" and before.st_mode & 0o077:
            _unavailable()
        descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0))
        try:
            opened = os.fstat(descriptor)
            if (not _same_file(before, opened) or not stat.S_ISREG(opened.st_mode)
                    or opened.st_nlink != 1 or opened.st_size != before.st_size):
                _unavailable()
            chunks, total = [], 0
            while total < opened.st_size:
                _check_callback(check)
                requested = min(_READ_CHUNK, opened.st_size - total)
                if charge is not None:
                    _call_charge(charge, requested)
                chunk = os.read(descriptor, requested)
                if not chunk:
                    _unavailable()
                chunks.append(chunk)
                total += len(chunk)
            raw = b"".join(chunks)
            after_fd, after_path = os.fstat(descriptor), os.lstat(path)
            require_private_directory(path.parent)
            require_private_file(path)
            if (len(raw) != opened.st_size or not stat.S_ISREG(after_fd.st_mode)
                    or after_fd.st_nlink != 1 or _is_reparse(after_fd)
                    or not stat.S_ISREG(after_path.st_mode) or after_path.st_nlink != 1
                    or _is_reparse(after_path) or not _same_file(opened, after_fd)
                    or not _same_file(opened, after_path)
                    or _root_snapshot(path.parent) != parent_snapshot):
                _unavailable()
        finally:
            os.close(descriptor)
    except BulkVectorUnavailable:
        raise
    except (OSError, ValueError, TypeError):
        _unavailable()
    _check_callback(check)
    if expected_sha is not None and hashlib.sha256(raw).hexdigest() != expected_sha:
        _unavailable()
    return raw, parent_snapshot


class _CacheGeneration(tuple):
    """An atomically published, deeply immutable verified generation.

    Validate primitives once when building the cold generation. Warm callers
    still copy and validate every current metadata row and hash the file, but
    never compare those rows with caller-replaced objects or custom equality.
    """
    __slots__ = ()

    def __new__(cls, key, cohort, matrix):
        if (type(key) is not tuple or len(key) != 4
                or any(type(value) is not str for value in key)
                or any(_SHA256.fullmatch(key[index]) is None for index in (0, 1, 3))
                or not _valid_library(key[2])
                or type(cohort) is not tuple or len(cohort) > MAX_CANDIDATES):
            _unavailable()
        for row in cohort:
            if (type(row) is not tuple or len(row) != len(_ARTIFACT_COHORT_FIELDS)
                    or any(type(value) is not (int if name in ("dimension", "created_at") else str)
                           for name, value in zip(_ARTIFACT_COHORT_FIELDS, row))):
                _unavailable()
        if type(matrix) is not tuple or len(matrix) != 3 or type(matrix[2]) is not tuple or len(matrix[2]) != 5:
            _unavailable()
        _native_matrix_parts(matrix, matrix[2][2], len(cohort), key[3])
        return tuple.__new__(cls, (key, cohort, matrix))


def _checked_cache(cache):
    if cache is not None and type(cache) is not _CacheGeneration:
        _unavailable()
    return cache


class BulkVectorStore:
    """Pinned bulk file descriptor with a single immutable verified cache."""

    __slots__ = ('path', 'file_sha256', 'library_id', 'identity', '_cache', '_cache_lock')

    def __init__(self, path, file_sha256, library_id, identity):
        if (not isinstance(path, Path) or not path.is_absolute() or ".." in path.parts
                or path.name in ("", ".", "..") or type(file_sha256) is not str
                or _SHA256.fullmatch(file_sha256) is None or not _valid_library(library_id)
                or type(identity) is not VectorSpaceIdentity):
            _unavailable()
        try:
            identity_sha256(identity)
        except (AttributeError, TypeError, ValueError):
            _unavailable()
        object.__setattr__(self, "path", path)
        object.__setattr__(self, "file_sha256", file_sha256)
        object.__setattr__(self, "library_id", library_id)
        object.__setattr__(self, "identity", identity)
        object.__setattr__(self, "_cache", None)
        object.__setattr__(self, "_cache_lock", threading.Lock())

    def __setattr__(self, name, value):
        raise AttributeError("immutable_bulk_store")

    @property
    def descriptor(self):
        return {"path": str(self.path), "file_sha256": self.file_sha256,
                "library_id": self.library_id, "identity_sha256": identity_sha256(self.identity)}

    @_unwrap_callbacks
    def _artifacts_from_current_sql(self, rows, *, library_id, identity, check=lambda: None):
        """Reuse only the cached grammar proof for an exact fresh SQL cohort.

        This bridge never authorizes or validates the cohort on its own. It
        requires the current ordered SQL projection to exactly match the
        primitive rows captured by a previously verified store generation;
        callers retain all fresh source, policy, file and authorization checks.
        """
        _check_callback(check)
        if (_ARTIFACT_SQL_FIELDS != _ARTIFACT_COHORT_FIELDS
                or type(rows) is not tuple or len(rows) > MAX_CANDIDATES
                or not _valid_library(library_id) or library_id != self.library_id
                or type(identity) is not VectorSpaceIdentity
                or type(self.identity) is not VectorSpaceIdentity):
            return None
        cached = _checked_cache(self._cache)
        if type(cached) is not _CacheGeneration:
            return None
        if (type(cached[0]) is not tuple or len(cached[0]) != 4
                or type(cached[1]) is not tuple):
            _unavailable()
        if len(cached[1]) != len(rows):
            return None
        try:
            current_identity_digest = identity_sha256(identity)
            store_identity_digest = identity_sha256(self.identity)
        except (AttributeError, TypeError, ValueError, OverflowError):
            return None
        key = cached[0]
        if (key[0] != self.file_sha256 or key[2] != library_id
                or key[3] != current_identity_digest
                or key[3] != store_identity_digest):
            return None

        artifacts = {}
        for row, previous in zip(rows, cached[1]):
            _check_callback(check)
            if self._cache is not cached:
                return None
            # The exact _CacheGeneration constructor already validated every
            # cached primitive type; retain shape checking here and poll once
            # per paired indexed row.
            if (type(previous) is not tuple
                    or len(previous) != len(_ARTIFACT_COHORT_FIELDS)):
                _unavailable()
            if (type(row) is not tuple or len(row) != len(_ARTIFACT_COHORT_FIELDS)
                    or not all(map(operator.is_, map(type, row), _ARTIFACT_SQL_TYPES))
                    or not 1 <= row[1] <= 2**63 - 1):
                return None
            asset_id = str(row[1])
            if row[:1] + (asset_id,) + row[2:] != previous:
                return None
            if asset_id in artifacts:
                return None
            artifacts[asset_id] = ImmutableVectorArtifact(*previous)

        # A callback can mutate even a frozen identity or replace the store's
        # cache via object.__setattr__; recheck all generation pins after the
        # final callback before publishing fresh artifact copies.
        _check_callback(check)
        if self._cache is not cached:
            return None
        try:
            if (identity_sha256(identity) != current_identity_digest
                    or identity_sha256(self.identity) != store_identity_digest):
                return None
        except (AttributeError, TypeError, ValueError, OverflowError):
            return None
        if (self.file_sha256 != key[0] or self.library_id != key[2]
                or library_id != self.library_id):
            return None
        return artifacts

    @_unwrap_callbacks
    def snapshot(self, artifacts, *, library_id, check=lambda: None, charge=lambda size: None):
        _check_callback(check)
        cached = _checked_cache(self._cache)
        identity_digest = None
        cohort_key = None
        warm_hit = False
        if (library_id == self.library_id and _valid_library(library_id)
                and type(self.identity) is VectorSpaceIdentity):
            try:
                identity_digest = identity_sha256(self.identity)
            except (AttributeError, TypeError, ValueError):
                _unavailable()
            if (type(cached) is _CacheGeneration and len(cached) == 3
                    and type(cached[0]) is tuple and len(cached[0]) == 4
                    and cached[0][0] == self.file_sha256
                    and cached[0][2] == library_id
                    and cached[0][3] == identity_digest):
                current_key = _warm_artifact_cohort_key(artifacts, cached, check)
                if current_key is not None and current_key == cached[1]:
                    cohort_key = current_key
                    warm_hit = True
        if not warm_hit:
            identity_digest, artifacts = _valid_artifact_cohort(
                artifacts, self.identity, library_id, check,
            )
            try:
                current_identity_digest = identity_sha256(self.identity)
            except (AttributeError, TypeError, ValueError):
                _unavailable()
            if library_id != self.library_id or identity_digest != current_identity_digest:
                _unavailable()
            cohort_key = _artifact_cohort_key(artifacts, check)
        # Every downstream operation receives artifacts reconstructed from the
        # complete typed primitive copy. Callbacks and caller-held references
        # can mutate the originals without changing this coherent snapshot.
        artifacts = _private_artifact_copies(cohort_key, check)
        try:
            current_identity_digest = identity_sha256(self.identity)
        except (AttributeError, TypeError, ValueError):
            _unavailable()
        if identity_digest != current_identity_digest:
            _unavailable()
        # Reuse only the digest for an exact copy of the freshly validated
        # primitive fields; never retain mutable artifact objects in the cache.
        cohort_digest = (cached[0][1] if cached is not None and cached[1] == cohort_key
                         else _cohort_digest(artifacts, check))
        raw, _ = _read_secure_file(self.path, self.file_sha256, check, charge)
        header, payload = _decode_container(raw)
        expected_header = {"schema": 1, "library_id": library_id, "identity": asdict(self.identity),
                           "identity_sha256": identity_digest, "cohort_sha256": cohort_digest,
                           "count": len(artifacts), "asset_ids": [item.asset_id for item in artifacts]}
        if header != expected_header:
            _unavailable()
        key = (self.file_sha256, cohort_digest, library_id, identity_digest)
        cached = _checked_cache(self._cache)
        if cached is not None and cached[0] == key and cached[1] == cohort_key:
            canonical_matrix = cached[2]
        else:
            # One lock owns cold verification and cache publication. Waiters
            # remain cancellable, and no partial cache is ever visible.
            while not self._cache_lock.acquire(timeout=0.05):
                _check_callback(check)
            try:
                _check_callback(check)
                cached = _checked_cache(self._cache)
                if cached is not None and cached[0] == key and cached[1] == cohort_key:
                    canonical_matrix = cached[2]
                else:
                    canonical_matrix = _canonical_matrix(payload, artifacts, self.identity, check)
                    _check_callback(check)
                    object.__setattr__(self, "_cache", _CacheGeneration(key, cohort_key, canonical_matrix))
            finally:
                self._cache_lock.release()
        return BulkVectorSnapshot(artifacts, self.identity, canonical_matrix)


def _checked_identity_digest(identity):
    try:
        return identity_sha256(identity)
    except (AttributeError, TypeError, ValueError, OverflowError):
        _unavailable()


def _native_matrix_parts(matrix, dimension, count, identity_digest):
    # This format is private to one process, never the portable bulk file.
    # Exact types prevent bool/int equality or mutable buffers from selecting
    # a generation. Validate every block, including rows outside a filter.
    if (type(dimension) is not int or not 1 <= dimension <= MAX_DIMENSION
            or type(count) is not int or not 0 <= count <= MAX_CANDIDATES
            or type(identity_digest) is not str or _SHA256.fullmatch(identity_digest) is None
            or count * dimension * 8 > MAX_CACHE_BYTES
            or struct.calcsize("d") != 8
            or type(matrix) is not tuple or len(matrix) != 3):
        _unavailable()
    blocks, rows_per_block, layout = matrix
    expected_rows = max(1, _CACHE_BLOCK_BYTES // (dimension * 8))
    if (type(blocks) is not tuple or type(rows_per_block) is not int
            or rows_per_block != expected_rows
            or type(layout) is not tuple or len(layout) != 5
            or tuple(type(value) for value in layout) != (str, str, int, int, str)
            or layout != (_CACHE_LAYOUT, sys.byteorder, dimension, count, identity_digest)
            or len(blocks) != (count + rows_per_block - 1) // rows_per_block):
        _unavailable()
    for number, block in enumerate(blocks):
        rows = min(rows_per_block, count - number * rows_per_block)
        if type(block) is not bytes or len(block) != rows * dimension * 8:
            _unavailable()
    return blocks, rows_per_block


def _rank_numpy_backend():
    """Load the optional product-vector backend only for a large rank request."""
    try:
        import numpy
    except ImportError:
        return None
    return numpy


def _snapshot_asset_ids(artifacts):
    if type(artifacts) is not tuple or len(artifacts) > MAX_CANDIDATES:
        _unavailable()
    if artifacts and set(map(type, artifacts)) != {ImmutableVectorArtifact}:
        _unavailable()
    try:
        asset_ids = tuple(map(operator.attrgetter("asset_id"), artifacts))
    except AttributeError:
        _unavailable()
    if asset_ids and set(map(type, asset_ids)) != {str}:
        _unavailable()
    return asset_ids


def _native_rank_blocks(native, blocks, rows_per_block, dimension, query, ordered_ids, wanted, check):
    query_bytes = struct.pack(f"={dimension}d", *query)
    ranked = []
    for number, block in enumerate(blocks):
        start = number * rows_per_block
        count = min(rows_per_block, len(ordered_ids) - start)
        def selected(offset):
            _check_callback(check)
            return ordered_ids[start + offset] in wanted
        scores = native.score(block, query_bytes, dimension, selected)
        expected = tuple(offset for offset in range(count) if ordered_ids[start + offset] in wanted)
        if (type(scores) is not list or len(scores) != len(expected)
                or any(type(row) is not tuple or len(row) != 2
                       or type(row[0]) is not int or row[0] != offset or type(row[1]) is not float
                       for row, offset in zip(scores, expected))):
            _unavailable()
        ranked.extend((ordered_ids[start + offset], score) for offset, score in scores)
    return ranked


class BulkVectorSnapshot:
    """Internal view of a Store-validated cohort, not an input admission API.

    Only BulkVectorStore.snapshot produces these in application code. Complete
    artifact grammar/current-cohort and file validation remains in that factory;
    this boundary additionally enforces immutable layout and exact row types.
    """
    __slots__ = ("_artifacts", "identity", "_matrix", "_ids", "_asset_ids",
                 "_dimension", "_identity_sha256", "_generation", "_sealed")

    def __init__(self, artifacts, identity, matrix):
        if type(artifacts) is not tuple or len(artifacts) > MAX_CANDIDATES:
            _unavailable()
        digest = _checked_identity_digest(identity)
        dimension = identity.dimension
        _native_matrix_parts(matrix, dimension, len(artifacts), digest)
        asset_ids = _snapshot_asset_ids(artifacts)
        if (any(type(aid) is not str or _ASSET_ID.fullmatch(aid) is None for aid in asset_ids)
                or len(set(asset_ids)) != len(asset_ids)
                or _checked_identity_digest(identity) != digest):
            _unavailable()
        object.__setattr__(self, "_artifacts", artifacts)
        object.__setattr__(self, "identity", identity)
        object.__setattr__(self, "_matrix", matrix)
        object.__setattr__(self, "_asset_ids", asset_ids)
        object.__setattr__(self, "_ids", frozenset(asset_ids))
        object.__setattr__(self, "_dimension", dimension)
        object.__setattr__(self, "_identity_sha256", digest)
        object.__setattr__(self, "_generation",
            (artifacts, identity, matrix, asset_ids, self._ids, dimension, digest))
        object.__setattr__(self, "_sealed", True)

    def __setattr__(self, name, value):
        if getattr(self, "_sealed", False):
            raise AttributeError("immutable_bulk_snapshot")
        object.__setattr__(self, name, value)

    @property
    def count(self):
        return len(self._asset_ids)

    @_unwrap_callbacks
    def rank(self, query, asset_ids, *, check=lambda: None):
        _check_callback(check)
        generation = self._generation
        if type(generation) is not tuple or len(generation) != 7:
            _unavailable()
        artifacts, identity, matrix, ordered_ids, allowed_ids, dimension, identity_digest = generation
        if (self._artifacts is not artifacts or self.identity is not identity
                or self._matrix is not matrix or self._asset_ids is not ordered_ids
                or self._ids is not allowed_ids or self._dimension is not dimension
                or self._identity_sha256 is not identity_digest):
            _unavailable()
        if (type(query) is not tuple or len(query) != dimension
                or any(type(value) not in (float, int) or not math.isfinite(value) for value in query)
                or type(asset_ids) is not tuple or len(asset_ids) > self.count
                or any(type(value) is not str or _ASSET_ID.fullmatch(value) is None for value in asset_ids)
                or len(set(asset_ids)) != len(asset_ids) or not set(asset_ids) <= allowed_ids):
            _unavailable()
        wanted = set(asset_ids)
        if _checked_identity_digest(identity) != identity_digest:
            _unavailable()
        blocks, rows_per_block = _native_matrix_parts(
            matrix, dimension, len(ordered_ids), identity_digest)
        try:
            native = _vector_backend()
            ranked = (_native_rank_blocks(native, blocks, rows_per_block, dimension,
                      query, ordered_ids, wanted, check) if native is not None else [])
        except (ValueError, TypeError, struct.error):
            _unavailable()
        views = {}
        numpy_backend = None
        numpy_checked = False
        numpy_query = None
        product_scratch = None
        product_offsets = None
        product_cursor = 0
        product_view = None
        product_block_number = None
        # The native path has already called check once per row, including
        # unselected rows. The existing Python/NumPy path stays the default.
        for index, aid in (() if native is not None else enumerate(ordered_ids)):
            _check_callback(check)
            if aid not in wanted:
                continue
            block_number = index // rows_per_block
            block_index = index % rows_per_block
            if (len(asset_ids) >= _RANK_NUMPY_MIN_ROWS
                    and dimension >= _RANK_NUMPY_MIN_DIMENSION):
                if not numpy_checked:
                    numpy_checked = True
                    # Keep import lazy so ordinary CPU installs need no NumPy
                    # package. ImportError alone selects the scalar path.
                    numpy_backend = _rank_numpy_backend()
            if (len(asset_ids) >= _RANK_NUMPY_MIN_ROWS
                    and dimension >= _RANK_NUMPY_MIN_DIMENSION
                    and numpy_backend is not None):
                if product_block_number != block_number:
                    block_start = block_number * rows_per_block
                    block_count = min(rows_per_block, len(ordered_ids) - block_start)
                    try:
                        block_values = numpy_backend.frombuffer(
                            blocks[block_number], dtype=numpy_backend.float64).reshape(
                                (block_count, dimension))
                        # Build one bounded integer-offset array instead of a
                        # Python list plus per-row lookup dictionary. Products
                        # for this block are prepared only after its first
                        # selected row's callback has passed; later callbacks
                        # still run before each score is read or returned.
                        selected_offsets = numpy_backend.fromiter(
                            (offset for offset in range(block_count)
                             if ordered_ids[block_start + offset] in wanted),
                            dtype=numpy_backend.intp)
                        selected_count = len(selected_offsets)
                        if (not selected_count or int(selected_offsets[0]) != block_index or
                                int(selected_offsets[-1]) >= block_count or
                                selected_offsets.nbytes > 32 * 1024 or
                                selected_count * dimension * 8 > _RANK_PRODUCT_BUFFER_BYTES):
                            _unavailable()
                        if product_scratch is None:
                            scratch_rows = max(1, min(
                                _RANK_PRODUCT_BUFFER_BYTES // (dimension * 8), len(ordered_ids)))
                            product_scratch = numpy_backend.empty(
                                (scratch_rows, dimension), dtype=numpy_backend.float64)
                            numpy_query = numpy_backend.asarray(query, dtype=numpy_backend.float64)
                        if selected_count > product_scratch.shape[0]:
                            _unavailable()
                        product_target = product_scratch[:selected_count]
                        numpy_backend.take(block_values, selected_offsets, axis=0,
                                           out=product_target, mode="clip")
                        with numpy_backend.errstate(over="ignore", invalid="ignore", under="ignore"):
                            numpy_backend.multiply(product_target, numpy_query, out=product_target)
                        product_offsets = selected_offsets
                        product_cursor = 0
                        product_view = memoryview(product_target).cast("B").cast("d")
                        product_block_number = block_number
                    except (TypeError, ValueError, OverflowError, struct.error):
                        _unavailable()
                if (product_cursor >= len(product_offsets) or
                        int(product_offsets[product_cursor]) != block_index):
                    _unavailable()
                product_index = product_cursor
                product_cursor += 1
                product_start = product_index * dimension
                products = product_view[product_start:product_start + dimension]
                if len(products) != dimension:
                    _unavailable()
                score = math.fsum(products)
            else:
                view = views.get(block_number)
                if view is None:
                    # Cancellation precedes decoding each selected block.
                    try:
                        view = memoryview(blocks[block_number]).cast("d")
                    except (TypeError, ValueError):
                        _unavailable()
                    views[block_number] = view
                start = block_index * dimension
                vector = view[start:start + dimension]
                if len(vector) != dimension:
                    _unavailable()
                score = math.fsum(map(operator.mul, query, vector))
            ranked.append((aid, score))
        if (len(ranked) != len(asset_ids) or self._generation is not generation
                or self._matrix is not matrix
                or self.identity is not identity or self._artifacts is not artifacts
                or self._asset_ids is not ordered_ids
                or self._ids is not allowed_ids
                or type(self._dimension) is not int or self._dimension != dimension
                or self._identity_sha256 != identity_digest
                or _checked_identity_digest(identity) != identity_digest
                or _snapshot_asset_ids(artifacts) != ordered_ids):
            _unavailable()
        return tuple(sorted(ranked, key=lambda item: (-item[1], int(item[0]))))


def _decode_container(raw):
    try:
        if len(raw) < len(_MAGIC) + 4 or raw[:len(_MAGIC)] != _MAGIC:
            _unavailable()
        header_size = struct.unpack_from(">I", raw, len(_MAGIC))[0]
        start = len(_MAGIC) + 4
        end = start + header_size
        if header_size > MAX_HEADER_BYTES or end > len(raw):
            _unavailable()
        encoded = raw[start:end]
        header = json.loads(encoded.decode("ascii"))
        if (type(header) is not dict or type(header.get('schema')) is not int
                or header.get('schema') != 1 or _canonical_json(header) != encoded):
            _unavailable()
        identity = header.get("identity")
        count, asset_ids = header.get("count"), header.get("asset_ids")
        if (type(count) is not int or not 0 <= count <= MAX_CANDIDATES
                or type(asset_ids) is not list or len(asset_ids) != count
                or type(identity) is not dict):
            _unavailable()
        dimension = identity.get("dimension")
        if type(dimension) is not int or not 1 <= dimension <= MAX_DIMENSION:
            _unavailable()
        expected_data = count * dimension * 4
        if end + expected_data != len(raw):
            _unavailable()
        return header, memoryview(raw)[end:]
    except BulkVectorUnavailable:
        raise
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError, TypeError, OverflowError, MemoryError):
        _unavailable()


def _canonical_matrix(payload, artifacts, identity, check):
    digest = _checked_identity_digest(identity)
    private_identity = VectorSpaceIdentity(**asdict(identity))
    if _checked_identity_digest(private_identity) != digest:
        _unavailable()
    dimension = private_identity.dimension
    row_bytes = dimension * 4
    canonical_row_bytes = dimension * 8
    required = len(artifacts) * canonical_row_bytes
    if required > MAX_CACHE_BYTES:
        _unavailable()
    rows_per_block = max(1, _CACHE_BLOCK_BYTES // canonical_row_bytes)
    blocks = []
    try:
        native = _vector_backend()
        # File admission produces immutable bytes. Keep arbitrary mutable or
        # noncontiguous internal test buffers on the reference path so row
        # callbacks retain their existing observation semantics.
        immutable = (type(payload) is bytes or (type(payload) is memoryview
                     and type(payload.obj) is bytes and payload.readonly
                     and payload.c_contiguous and payload.format == "B" and payload.ndim == 1))
        for block_start in range(0, len(artifacts), rows_per_block):
            block_count = min(rows_per_block, len(artifacts) - block_start)
            if native is not None and immutable:
                def checksum(offset):
                    _check_callback(check)
                    value = artifacts[block_start + offset].component_sha256
                    if type(value) is not str or _SHA256.fullmatch(value) is None:
                        _unavailable()
                    return value
                block = native.canonicalize(bytes(payload[block_start * row_bytes:
                    (block_start + block_count) * row_bytes]), dimension, checksum)
                if type(block) is not bytes or len(block) != block_count * canonical_row_bytes:
                    _unavailable()
                blocks.append(block)
                continue
            matrix = bytearray(block_count * canonical_row_bytes)
            for offset in range(block_count):
                index = block_start + offset
                artifact = artifacts[index]
                _check_callback(check)
                raw_values = struct.unpack_from(f">{dimension}f", payload, index * row_bytes)
                record = VectorRecord(artifact.asset_id, private_identity, tuple(raw_values), artifact.component_sha256)
                canonical = _canonical_components(record, private_identity)
                struct.pack_into(f"={dimension}d", matrix, offset * canonical_row_bytes, *canonical)
            blocks.append(bytes(matrix))
        _check_callback(check)
        if _checked_identity_digest(identity) != digest:
            _unavailable()
        return (tuple(blocks), rows_per_block,
                (_CACHE_LAYOUT, sys.byteorder, dimension, len(artifacts), digest))
    except _CallbackFailure:
        raise
    except (ValueError, TypeError, OverflowError, struct.error, MemoryError):
        _unavailable()


_ARTIFACT_KEYS = frozenset(_COLUMNS.split(','))
_REFRESH_SELECTOR_FIELDS = frozenset(
    ('version', 'base', 'generation', 'bulk_sha256', 'policy_sha256', 'records_sha256'))
_REFRESH_MAX_SELECTOR_BYTES = 4096


def _read_incremental_selection(root, guard, check):
    """Read the single mutable selector through a bounded, stable private handle."""
    if not eligibility_format._safe_path(root) or _checked_root(root) != root:
        raise SemanticEligibilityUnavailable()
    parent_snapshot = eligibility_format._ancestor_snapshot(root)
    if parent_snapshot is None:
        raise SemanticEligibilityUnavailable()
    path = root / 'current.json'
    try:
        check()
        require_private_directory(root)
        require_private_file(path)
        original = path.lstat()
        if (not stat.S_ISREG(original.st_mode) or eligibility_format._reparse(original)
                or original.st_nlink != 1 or not 0 < original.st_size <= _REFRESH_MAX_SELECTOR_BYTES):
            raise SemanticEligibilityUnavailable()
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0)
        with os.fdopen(os.open(path, flags), 'rb') as stream:
            opened = os.fstat(stream.fileno())
            if not eligibility_format._same_identity(original, opened):
                raise SemanticEligibilityUnavailable()
            raw = stream.read(_REFRESH_MAX_SELECTOR_BYTES + 1)
            final = os.fstat(stream.fileno())
        require_private_file(path)
        require_private_directory(root)
        if (len(raw) != opened.st_size
                or not eligibility_format._same_identity(original, final)
                or not eligibility_format._same_identity(original, path.lstat())
                or eligibility_format._ancestor_snapshot(root) != parent_snapshot):
            raise SemanticEligibilityUnavailable()
        check()
        result = eligibility_format._strict_json(raw)
        if (type(result) is not dict or set(result) != _REFRESH_SELECTOR_FIELDS
                or type(result['version']) is not int or result['version'] != 1
                or result['base'] != guard.descriptor
                or type(result['generation']) is not str
                or re.fullmatch(r'[a-f0-9]{32}', result['generation']) is None
                or any(not eligibility_format._valid_hash(result[name])
                       for name in ('bulk_sha256', 'policy_sha256', 'records_sha256'))):
            raise SemanticEligibilityUnavailable()
        return result
    except (OSError, TypeError, ValueError, RecursionError, OverflowError):
        raise SemanticEligibilityUnavailable() from None


@lru_cache(maxsize=1)
def _incremental_bulk_store(path, digest, library_id, identity):
    # BulkVectorStore reopens/pins bytes and compares the whole artifact cohort
    # even on a warm cache hit. The cache only retains a validated matrix.
    return BulkVectorStore(path, digest, library_id, identity)


@eligibility_format._unwrap_callbacks
def _load_incremental_generation(root, guard, store, check):
    if (type(guard) is not SemanticEligibilityStore or type(store) is not BulkVectorStore
            or not eligibility_format._safe_path(root)
            or store.file_sha256 != guard.bulk_sha256 or store.library_id != guard.library_id
            or any(not eligibility_format._outside_source(root, path)
                   for path in (guard.source_root, guard.path, store.path))):
        raise SemanticEligibilityUnavailable()
    selection = _read_incremental_selection(root, guard, check)
    directory = root / selection['generation']
    payload = eligibility_format._read_private(
        directory / 'records.json', selection['records_sha256'], check, lambda _: None)
    rows = eligibility_format._strict_json(payload)
    if type(rows) is not list or not 0 < len(rows) <= eligibility_format.MAX_ENTRIES:
        raise SemanticEligibilityUnavailable()
    extras, record_ids, last_id = {}, set(), 0
    for values in rows:
        check()
        if type(values) is not dict or set(values) != _ARTIFACT_KEYS:
            raise SemanticEligibilityUnavailable()
        record = ImmutableVectorArtifact(**values)
        if (not validate_artifact(record, store.identity) or int(record.asset_id) <= last_id
                or record.record_id in record_ids):
            raise SemanticEligibilityUnavailable()
        last_id = int(record.asset_id)
        extras[record.asset_id] = record
        record_ids.add(record.record_id)
    bulk = _incremental_bulk_store(
        directory / 'vectors.bulk', selection['bulk_sha256'], guard.library_id, store.identity)
    policy = SemanticEligibilityStore(
        directory / 'eligibility.json', selection['policy_sha256'], guard.library_id,
        guard.binding_sha256, bulk.file_sha256, guard.source_root)
    return selection, (policy, bulk, extras)


def load_incremental_generation(root, guard, store, check):
    """Load one selector's hash-pinned metadata for an explicitly selected base."""
    return _load_incremental_generation(root, guard, store, check)[1]
