"""Publish a verified, additive image index under an operator-owned lock.

The scheduler supplies one private root, exclusive writer, fixed library,
configuration and encoder. Neither SQLite nor the incumbent store is writable.
"""
from __future__ import annotations

import os
from pathlib import Path
from uuid import uuid4

from app.access.private_storage import require_private_directory, sync_directory
from app.access.semantic_bulk_vectors import _load_incremental_generation, _read_incremental_selection
from incremental_library_refresh import stage_imports
from incremental_publication import prepare_publication
from incremental_semantic_index import _create, require
import library_semantic_index as index


def refresh(root: Path, scratch: Path, *, database, roots, binding, guard, store,
            load_model, check, bootstrap=False, pending=None, pending_delta=None):
    """Reuse a trusted first batch or scan for additions to the selected index.

    Bootstrap requires an empty selector slot. Normal runs never fall back to
    the base if that selector is lost. A failed build leaves selection unchanged.
    """
    root = index.preparation._canonical_path(root, directory=True)
    require_private_directory(root)
    require(type(bootstrap) is bool and guard.library_id == store.library_id == 'family')
    require((pending is None) == (pending_delta is None) and (pending is None or bootstrap))
    require(not scratch.is_relative_to(root) and not root.is_relative_to(scratch))
    selector = root / 'current.json'
    if bootstrap:
        require(not os.path.lexists(selector))
        old, active, bulk, extra = None, guard, store, {}
    else:
        old, (active, bulk, extra) = _load_incremental_generation(root, guard, store, check)

    receipt = stage_imports(scratch, database=database, library_id='family', roots=roots,
                            binding=binding, guard=active, store=bulk, check=check,
                            load_model=load_model, pending=pending, previous_additions=extra)
    check()
    reused, encoded = receipt['reused'], receipt['encoded']
    if not encoded and not reused:
        require(not bootstrap)
        require(_read_incremental_selection(root, guard, check) == old)
        return dict(published=False, indexed=receipt['retained'], omitted=receipt['omitted'],
                    generation=old['generation'], encoded=0, reused=0)

    deltas = [pending_delta] if reused else []
    if encoded:
        deltas.append(scratch / 'delta')
    else:
        # A reuse-only scan deliberately leaves no new staging receipt.
        scratch, receipt = pending.directory, pending.receipt
    generation = uuid4().hex
    new = prepare_publication(root / generation, stage_directory=scratch,
                              stage_receipt=receipt, delta_directories=deltas, database=database,
                              library_id='family', original_roots=roots, binding=binding,
                              guard=active, store=bulk, check=check, previous_additions=extra)
    selection = dict(version=1, base=guard.descriptor, generation=generation,
                     bulk_sha256=new.store.file_sha256, policy_sha256=new.guard.file_sha256,
                     records_sha256=new.artifact_sha256)
    tmp = root / (generation + '.tmp')
    _create(tmp, [index.canonical(selection)])
    check()
    if bootstrap:
        require(not os.path.lexists(selector))
    else:
        require(_read_incremental_selection(root, guard, check) == old)
    os.replace(tmp, selector)
    sync_directory(root)
    return dict(published=True, indexed=receipt['retained'] + new.added,
                omitted=receipt['omitted'], generation=generation, encoded=encoded, reused=reused)
