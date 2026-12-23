"""Bounded, read-only import scan for a private SigLIP2 generation.

Called by an admitted offline worker. The caller supplies the reviewed image
binding, the prior policy and store, a lazy model factory and a fresh directory.
Only a separate operator can publish the resulting generation.
"""
from __future__ import annotations

import contextlib
from hashlib import sha256
from pathlib import Path
import sqlite3
import time

import library_semantic_index as index
from incremental_semantic_index import PendingGeneration, require, stage
from app.access.private_storage import require_private_file, require_private_directory
from app.access.semantic_eligibility import MAX_ENTRIES
from app.access.visual_vector_artifacts import identity_sha256
from app.access.visual_vector_loader import _COLUMNS, _validated_rows
from app.access.visual_vector_schema import verify_visual_vector_schema


_VISIBLE = """ FROM access_asset_libraries m JOIN assets a ON a.id=m.asset_id
 WHERE m.library_id=? AND (a.status IS NULL OR a.status='active')
 AND a.mime GLOB 'image/*' """


def _catalog(db, library_id, identity):
    """Close each snapshot before preprocessing. Never hold a writer open."""
    db = index.preparation._canonical_path(db, directory=False)
    require_private_file(db)
    limit = time.monotonic() + 25
    with contextlib.closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True, timeout=1)) as c:
        c.execute('PRAGMA query_only=ON')
        c.execute('PRAGMA trusted_schema=OFF')
        c.execute('PRAGMA temp_store=MEMORY')
        c.set_progress_handler(lambda: int(time.monotonic() > limit), 3000)
        c.execute('BEGIN')
        require(verify_visual_vector_schema(c))
        require(c.execute('SELECT state FROM access_libraries WHERE id=?',
                          (library_id,)).fetchall() == [('active',)])
        rows = c.execute("""SELECT a.id,a.hash_sha256,a.file_size,a.mime,a.path,
            EXISTS(SELECT 1 FROM access_asset_libraries x
                WHERE x.asset_id=a.id AND x.library_id<>m.library_id)""" + _VISIBLE +
            'ORDER BY a.id LIMIT ?', (library_id, MAX_ENTRIES + 1)).fetchall()
        require(0 < len(rows) <= MAX_ENTRIES and not any(row[-1] for row in rows))
        columns = ','.join('v.' + name for name in _COLUMNS.split(','))
        sql = ('SELECT ' + columns + ' FROM image_vector_artifacts v JOIN (' +
               'SELECT a.id' + _VISIBLE + """) allowed ON allowed.id=v.asset_id
               WHERE v.status='ready' AND v.identity_sha256=?
               ORDER BY v.asset_id,v.record_id LIMIT ?""")
        vectors = c.execute(sql, (library_id, identity_sha256(identity), MAX_ENTRIES + 1)).fetchall()
    records = _validated_rows(vectors, identity)
    require(0 < len(records) == len(vectors) <= len(rows))
    sources = {str(key): (h, size, mime, path) for key, h, size, mime, path, _ in rows}
    require(len(sources) == len(rows))
    return sources, records


def stage_imports(directory: Path, *, database, library_id, roots, binding, guard, store,
                  load_model, check, max_additions=128, max_bytes=8 * 1024**3,
                  pending: PendingGeneration | None = None, previous_additions=None):
    """Stage only new files, or return a no-op without loading any model.

    Fail closed on membership loss, modified files and incomplete batches. The
    unchanged reviewed generation is still needed for rollback and verification.
    """
    require(type(max_additions) is int and 0 < max_additions <= 128)
    require(type(max_bytes) is int and 0 < max_bytes <= 8 * 1024**3)
    require(binding.binding_sha256 == guard.binding_sha256 and
            binding.image_identity == store.identity)
    approved = index._validate_roots(roots)
    directory = index._private_target(directory, approved, resume=False)
    require_private_directory(directory)
    check()
    observed = _catalog(database, library_id, store.identity)
    checked_count = checked_bytes = 0

    def current():
        check()
        require(_catalog(database, library_id, store.identity) == observed)
        sources, records = observed
        if previous_additions is not None:
            require(type(previous_additions) is dict and records.keys().isdisjoint(previous_additions))
            # stage() verifies the complete union against the current approved
            # policy and bulk cohort before deriving the new request.
            records = records | previous_additions
        return ({k: row[0] for k, row in sources.items()}, records,
                sha256(index.canonical(sources)).hexdigest())

    def selected(request):
        nonlocal checked_count, checked_bytes
        checked_count += len(request)
        require(0 < checked_count <= max_additions)
        assets = []
        for key, digest in request.items():
            check()
            h, size, mime, name = observed[0][key]
            require(h == digest and type(size) is int and 0 < size <= index.preparation.MAX_ORIGINAL_BYTES)
            checked_bytes += size
            require(checked_bytes <= max_bytes and mime in ('image/jpeg', 'image/png'))
            approved_file = index.preparation._approved_source(name, approved)
            require(approved_file.stat().st_size == size)
            assets.append(dict(asset_id=key, path=str(approved_file), sha256=h, mime=mime,
                               width=None, height=None))
        return index.validate_snapshot(dict(schema=index.SCHEMA, library_id=library_id,
                                            assets=assets))

    def verify_reuse(keys):
        snapshot = selected({key: observed[0][key][0] for key in keys})
        for item in snapshot['assets']:
            check()
            actual = index._hash_source(item['path'], approved, check)
            require(actual['failure'] is None and actual['source_sha256'] == item['sha256'])

    def prepare(request):
        snapshot = selected(request)
        check()
        model = load_model()
        require(model.binding is None and model.image_identity == binding.image_identity
                and model.text_identity == binding.text_identity)
        target = directory / 'delta'
        result = index.execute(snapshot, target, model=model, original_roots=approved, check=check)
        require(result['failure_count'] == 0 and result['record_count'] == len(request))
        check()
        manifest, rows, identities = index.inspect_library_index(
            target, expected_snapshot=snapshot, verify_original_bytes=True)
        require(manifest['complete'] and identities['image'] == binding.image_identity
                and identities['text'] == binding.text_identity)
        model.verify()
        return target, rows

    return stage(directory, library_id=library_id, guard=guard, store=store,
                 current=current, prepare=prepare, check=check, pending=pending,
                 verify_reuse=verify_reuse)
