#!/usr/bin/env python3
"""Render one library's intake thumbnails, optionally including owner-reviewed photos."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from functools import partial
import hashlib
from itertools import islice, zip_longest
import json
import os
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory
import time
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bounded_windows_job import WindowsAPI
import run_approved_cpu_worker as cpu


BATCH_SIZE = 8
WORKERS = 2
BATCH_SECONDS = 120
MAX_RENDERER_BYTES = 24 * 1024**2


class Scope(NamedTuple):
    intake_account: str
    library: str
    since: int
    include_reviewed: bool = False


class Approval(NamedTuple):
    upload_id: int
    account: str
    created_at: int
    mode: str


def _eligible(db, scope, mode, task_id):
    # Use a direct key lookup while holding the write lock for one publication.
    task_filter = '' if task_id is None else 'AND t.id=:task'
    rows = db.execute(f'''SELECT DISTINCT t.id,t.type,t.payload_json,t.retry_count,t.priority,a.id,
            u.rowid,u.account_id,u.created_at,u.approval_mode
        FROM tasks t JOIN assets a ON a.id=CASE WHEN json_valid(t.payload_json)=1
            THEN json_extract(t.payload_json,'$.asset_id') END
        JOIN access_uploads u ON u.asset_id=a.id AND u.sha256=a.hash_sha256 AND u.bytes=a.file_size
        JOIN access_asset_libraries m ON m.asset_id=a.id AND m.library_id=u.destination_library_id
        WHERE t.type='thumb' AND t.state='pending' AND t.cancel_requested=0
          AND (t.scheduled_at IS NULL OR t.scheduled_at<=CURRENT_TIMESTAMP)
          AND u.destination_library_id=:library AND typeof(u.created_at)='integer' AND u.created_at>=:since
          AND u.state='assigned' AND u.approval_mode=:mode
          AND typeof(u.account_id)='text' AND length(u.account_id)>0
          AND ((u.approval_mode='manual' AND :reviewed=1)
               OR (u.approval_mode='automatic' AND u.account_id=:account))
          AND a.status='active' AND a.mime IN ('image/jpeg','image/png','image/heic')
          {task_filter}
        ORDER BY t.priority,t.id''', dict(library=scope.library, since=scope.since, mode=mode,
                                         account=scope.intake_account, reviewed=scope.include_reviewed, task=task_id))
    # The upload's INTEGER PRIMARY KEY aliases rowid. Keep the exact approval
    # with the job until the transactional recheck, including on a failed render.
    # Unusable tasks (including HEIC without a decoder) never consume a slot.
    for task, asset in cpu.approved_task_assets(db, rows):
        if task[5] != asset[0]:
            continue
        yield (*task[:4], *asset, Approval(*task[6:]))


def candidates(db, scope, task_id=None):
    scope = Scope(*scope)
    automatic = _eligible(db, scope, 'automatic', task_id)
    if not scope.include_reviewed:
        return list(islice(automatic, BATCH_SIZE))
    # Intake goes first. Alternate while both queues have work, then give
    # all remaining slots to the nonempty queue, under one shared limit.
    reviewed = _eligible(db, scope, 'manual', task_id)
    rows = (row for pair in zip_longest(automatic, reviewed) for row in pair if row is not None)
    return list(islice(rows, BATCH_SIZE))


def assert_dispatch_available(db):
    cpu.validate_schema(db)
    if db.execute("SELECT 1 FROM tasks WHERE state='running' AND type IN ('thumb','phash') LIMIT 1").fetchone():
        raise cpu.Refused('Existing running media task requires inspection')


def claim_pending(db, scope, row):
    assert_dispatch_available(db)
    if candidates(db, scope, row[0]) != [row]:
        return False
    return db.execute("UPDATE tasks SET state='running',started_at=CURRENT_TIMESTAMP,last_error=NULL "
                      "WHERE id=? AND state='pending' AND cancel_requested=0", (row[0],)).rowcount == 1


def read_renderer(path, digest):
    path = cpu.direct_path(path)
    identity = cpu.identity(path)
    if not re.fullmatch(r'[0-9a-f]{64}', digest) or not 0 < identity[2] <= MAX_RENDERER_BYTES:
        raise cpu.Refused('Pinned renderer required')
    with path.open('rb') as stream:
        binary = stream.read(MAX_RENDERER_BYTES + 1)
    if cpu.identity(path) != identity or len(binary) != identity[2] or hashlib.sha256(binary).hexdigest() != digest:
        raise cpu.Refused('Renderer identity mismatch')
    return binary


def prepare(row, *, renderer, originals, derived, staging, stop_file, deadline):
    source = Path(row[5])
    roots = [root for root in originals if source != root and source.is_relative_to(root)]
    if not roots:
        raise ValueError('source_scope')
    path, before = cpu.source_info(row, max(roots, key=lambda root: len(root.parts)))
    cpu.sha_and_verify(path, row[6], row[7], derived, stop_file, deadline)
    stage = staging / str(row[0])
    stage.mkdir()
    backend = 'pillow'
    if row[8] != cpu.HEIC_MIME:
        try:
            cpu.run_child([str(renderer), str(path), str(stage)], cpu.ROOT, derived, stop_file, deadline)
            pending = cpu.validate_thumbnails(stage)
            backend = 'rust'
        except (ValueError, SyntaxError, OSError):
            # Keep partial native outputs separate from the existing Pillow fallback.
            stage = stage / 'pillow'
            stage.mkdir()
    if backend == 'pillow':
        cpu.render_pillow_thumbnail(path, stage, derived, stop_file, deadline)
        pending = cpu.validate_thumbnails(stage)
    cpu.sha_and_verify(path, row[6], row[7], derived, stop_file, deadline)
    return path, before, pending, backend


def dispatch(rows, *, database, originals, derived, staging, stop_file, scope, renderer):
    deadline = time.monotonic() + BATCH_SECONDS
    stage_row = partial(prepare, renderer=renderer, originals=originals, derived=derived,
                        staging=staging, stop_file=stop_file, deadline=deadline)
    stats = {'attempted': 0, 'rust': 0, 'pillow': 0, 'failed': 0}

    def stopped():
        return os.path.lexists(stop_file) or time.monotonic() >= deadline

    # Workers only touch private staging. The dispatcher owns all task state
    # and claims in the same transaction that rechecks approval and publishes.
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for start in range(0, len(rows), WORKERS):
            if stopped():
                break
            wave = [(row, pool.submit(stage_row, row)) for row in rows[start:start + WORKERS]]
            stats['attempted'] += len(wave)
            for row, future in wave:
                try:
                    path, before, pending, backend = future.result()
                    if not stopped() and cpu.publish_task(row[:-1], database, path, before, derived, stop_file,
                            pending, claim_pending=partial(claim_pending, scope=scope, row=row)):
                        stats[backend] += 1
                except (OSError, RuntimeError, ValueError, SyntaxError) as error:
                    if stopped():
                        continue
                    cpu.record_failure(database, row[0], row[3], error,
                                       check_pending=lambda db: candidates(db, scope, row[0]) == [row])
                    stats['failed'] += 1
    return {**stats, 'completed': stats['rust'] + stats['pillow'], 'stopped': stopped()}


def run(args):
    database = cpu.direct_path(args.database)
    originals = tuple(cpu.direct_path(root, directory=True) for root in args.originals_root)
    derived = cpu.direct_path(args.derived_root, directory=True)
    stop_file = cpu.direct_path(args.stop_file, new=True)
    scope = Scope(args.intake_account, args.library, args.since, args.include_reviewed_photos)
    if not args.intake_account or not args.library or not 0 <= args.since <= 2**63 - 1:
        raise cpu.Refused('An intake account, library and timestamp are required')
    if not args.execute:
        with closing(cpu.connect(database)) as db:
            assert_dispatch_available(db)
            rows = candidates(db, scope)
            result = {'preflight': 'passed', 'claimable': len(rows)}
            if scope.include_reviewed:
                reviewed = sum(row[-1].mode == 'manual' for row in rows)
                result.update(automatic=len(rows) - reviewed, reviewed=reviewed)
            return result
    if sys.platform != 'win32' or WindowsAPI().consume_job_proof(cpu_rate=2000) != {
            'flags': 0x2208, 'memory_limit': 1536 * 1024**2, 'process_limit': 6}:
        raise cpu.Refused('An approved Windows Job is required')
    if not args.renderer or not args.renderer_sha256:
        raise cpu.Refused('Pinned renderer required')
    executable = read_renderer(args.renderer, args.renderer_sha256)
    with cpu.kernel_lock(database), cpu.worker_memory_envelope():
        with closing(cpu.connect(database)) as db:
            assert_dispatch_available(db)
            rows = candidates(db, scope)
        with TemporaryDirectory(prefix='.family-thumbnail-', dir=derived) as directory:
            staging = Path(directory)
            renderer = staging / 'renderer.exe'
            renderer.write_bytes(executable)
            return dispatch(rows, database=database, originals=originals, derived=derived,
                            staging=staging, stop_file=stop_file, scope=scope, renderer=renderer)


def main(argv=None):
    parser = cpu.Parser(description=__doc__, allow_abbrev=False)
    for name in ('database', 'derived-root', 'stop-file', 'intake-account', 'library'):
        parser.add_argument('--' + name, required=True)
    parser.add_argument('--originals-root', action='append', required=True)
    parser.add_argument('--since', type=int, required=True)
    parser.add_argument('--include-reviewed-photos', action='store_true',
                        help='Also process manually approved photos from contributors in this library since --since.')
    parser.add_argument('--renderer')
    parser.add_argument('--renderer-sha256')
    parser.add_argument('--execute', action='store_true')
    try:
        print(json.dumps(run(parser.parse_args(argv)), sort_keys=True))
        return 0
    except (Exception, KeyboardInterrupt) as error:
        return cpu.emit_worker_failure(error, refused_types=(cpu.Refused,))


if __name__ == '__main__':
    raise SystemExit(main())
