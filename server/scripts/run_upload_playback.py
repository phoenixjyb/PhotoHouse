"""Prepare at most one approved member upload for protected playback per invocation.

The opt-in worker has a separate private root and never changes the offline
catalogue, originals, probe tasks or upload rows. Invoke periodically. No work
is done in the API process. An interrupted publication can resume from a
verified, invisible checkpoint without transcoding the same file again.
"""
from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import time
from typing import NamedTuple
import uuid

SERVER = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(SERVER / 'backend'), str(SERVER / 'scripts')]

from app.access.prepared_video import direct, pin
from app.access.resumable import _acquire_windows_byte_lock, file_digest
from app.access.runtime import ExistingDatabase
from app.access.upload_playback import APPROVED, UploadPlayback
from app.home_catalog import CHUNK_BYTES, MAX_VIDEO, identity, validate_video

# Use the latest starter even when it has been deferred or cancelled. Only
# the exact payload emitted by UploadRuntime can release a video. Resolve
# eligible tasks in one pass rather than one history scan per upload.
CANDIDATES = """
WITH probes AS (
  SELECT id,payload_json,state,cancel_requested,scheduled_at,
         CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.asset_id') END AS asset
    FROM tasks WHERE type='video_probe'
), latest AS (
  SELECT asset,max(id) AS id FROM probes GROUP BY asset
)
SELECT a.id,u.id,u.sha256,u.bytes,a.path,a.mime""" + APPROVED + """
 AND a.id IN (
   SELECT p.asset FROM probes p JOIN latest b ON p.id=b.id
    WHERE p.cancel_requested=0 AND p.state IN ('pending','running','finished')
      AND (p.scheduled_at IS NULL OR p.scheduled_at<=CURRENT_TIMESTAMP)
      AND typeof(p.asset)='integer' AND p.payload_json='{"asset_id": ' || p.asset || '}')
"""
RESERVE = 2 * 1024**3
# Only pass an already opened regular file to the MOV demuxer. Even references
# inside an untrusted container cannot enable a network or filesystem protocol.
INPUT = ['-cpucount', '1', '-max_alloc', str(64 * 1024**2),
         '-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-ignore_chapters', '1', '-max_streams', '8',
         '-probesize', str(2 * 1024**2), '-analyzeduration', '2000000', '-max_probe_packets', '256']
DECODE = ['-nostdin', '-v', 'error', '-xerror', '-filter_threads', '1',
          '-threads', '1', '-hwaccel', 'none', '-max_pixels', '16777216',
          *INPUT, '-i', 'fd:', '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn']


class Candidate(NamedTuple):
    asset: int
    receipt: int
    sha: str
    size: int
    path: str
    mime: str


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _write(path, data):
    # Only replace the small registry. Prepared files are immutable.
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY |
                           getattr(os, 'O_BINARY', 0), 0o600), 'wb') as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())


@contextmanager
def _exclusive(root):
    path = root / '.worker.lock'
    if os.path.lexists(path):
        identity(path)
    fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or pin(info) != identity(path):
            raise ValueError('Unsafe worker lock')
        if os.name == 'nt':
            import msvcrt
            _acquire_windows_byte_lock(fd, msvcrt)
        else:
            import fcntl
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


@contextmanager
def _open(path, expected):
    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(path, flags), 'rb', buffering=0) as stream:
        def check():
            info = os.fstat(stream.fileno())
            if info.st_nlink != 1 or pin(info) != expected or identity(path) != expected:
                raise ValueError('Media changed')
        check()
        yield stream
        check()


def _run(tool, args, stream, capture=False):
    stream.seek(0)
    env = {'SystemRoot': os.environ['SystemRoot']} if os.name == 'nt' else {}
    return subprocess.run([tool, *args], stdin=stream, check=True, timeout=20 if capture else 600,
                          stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                          cwd=tool.parent, stderr=subprocess.DEVNULL, env=env, close_fds=True).stdout


def _probe(tool, stream, *, output=False):
    raw = _run(tool, ['-v', 'error', *INPUT, '-show_entries',
        'stream=codec_type,codec_name,height,width,duration,pix_fmt:format=duration:stream_disposition=attached_pic',
        '-of', 'json', 'fd:'], stream, True)
    if len(raw) > 16384:
        raise ValueError('Probe too large')
    info = json.loads(raw)
    tracks = info['streams']
    video, = [s for s in tracks if s['codec_type'] == 'video' and not s['disposition']['attached_pic']]
    audio = [s for s in tracks if s['codec_type'] == 'audio']
    duration = float(info['format']['duration'])
    video_time = float(video.get('duration', duration))
    if (video['codec_name'] not in {'h264', 'hevc'} or video['width'] * video['height'] > 16777216
            or not 0 < duration <= 86400 or not 0 < video_time <= 86400
            or (output and (video['codec_name'] != 'h264' or video['pix_fmt'] != 'yuv420p'
                or len(tracks) != 1 + int(bool(audio)) or (audio and audio[0]['codec_name'] != 'aac')))):
        raise ValueError('Unexpected stream')
    return video, bool(audio), duration, video_time


def _encode(tool, stream, path, budget):
    _run(tool, ['-n', *DECODE, '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1',
        '-vf', r'scale=min(1920\,iw):min(1080\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,sidedata=mode=delete',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-threads', '1', '-c:a', 'aac', '-ac', '2', '-bsf:v', 'filter_units=remove_types=6',
        '-fflags', '+bitexact', '-movflags', '+faststart',
        '-fs', str(budget), '-f', 'mp4', str(path)], stream)


def _index(tool, probe, movie, source, asset, source_pin, budget):
    output_pin = identity(movie)
    if not 0 < output_pin[2] < budget:
        raise ValueError('Output budget reached')
    with _open(movie, output_pin) as stream:
        video, audio, duration, video_time = _probe(probe, stream, output=True)
        if (source[1] != audio or abs(source[2] - duration) > 0.25
                or abs(source[3] - video_time) > 0.25):
            raise ValueError('Incomplete playback')
        _run(tool, [*DECODE, '-threads', '1', '-f', 'null', '-'], stream)
        stream.seek(0)
        digest = hashlib.sha256()
        hashes = []
        while data := stream.read(CHUNK_BYTES):
            digest.update(data)
            hashes.append(_sha(data))
    chunks = json.dumps(hashes).encode()
    video = dict(state='ready', mime='video/mp4', video_codec='h264', audio_codec='aac' if audio else None,
                 width=video['width'], height=video['height'], duration_ms=round(duration * 1000),
                 bytes=output_pin[2], sha256=digest.hexdigest(), chunks_sha256=_sha(chunks))
    validate_video(video)
    _write(movie.with_name('video.chunks.json'), chunks)
    raw = json.dumps(dict(version=1, assets=[dict(id=asset, directory='clip',
                          source_identity=source_pin, video=video)])).encode()
    directory = movie.parents[2]
    _write(directory / 'index.json', raw)
    return dict(directory=directory.name, index=_sha(raw), output_pin=list(output_pin))


class UploadPlaybackWorker:
    def __init__(self, database, registry, originals, ffmpeg, ffprobe, *, after_upload_id, clock=time.time):
        if type(after_upload_id) is not int or not 0 <= after_upload_id < 2**63:
            raise ValueError('Explicit upload boundary required')
        self.database, self.registry, self.originals = database, registry, direct(originals)
        self.ffmpeg, self.ffprobe = direct(ffmpeg), direct(ffprobe)
        if not self.originals.is_dir() or not all(p.is_file() for p in (ffmpeg, ffprobe)):
            raise ValueError('Invalid worker paths')
        if any(p.is_relative_to(self.originals) for p in (ffmpeg, ffprobe)):
            raise ValueError('Worker tools must be outside the library')
        self.tools = {p: identity(p) for p in (ffmpeg, ffprobe)}
        self.after_upload_id, self.clock = after_upload_id, clock

    def _check(self):
        self.registry.check(self.originals, self.database.path, self.ffmpeg, self.ffprobe,
                            getattr(self.database.original_deletions, 'path', None))
        if any(identity(p) != expected for p, expected in self.tools.items()):
            raise ValueError('Worker tool changed')

    @contextmanager
    def _stage(self, db, rows):
        self._check()
        raw = self.registry.signed(db, rows)
        root = self.registry.root
        temp = root / ('.register-' + uuid.uuid4().hex)
        _write(temp, raw)
        try:
            yield temp
        finally:
            temp.unlink(missing_ok=True)

    def _save(self, db, rows):
        with self._stage(db, rows) as temp:
            os.replace(temp, self.registry.root / 'registrations')

    def _failure(self, db, rows, record, reason):
        record['failures'].append(reason)
        attempts = len(record['failures'])
        record.update(state='failed' if attempts >= 3 else 'retry',
                      due=int(self.clock()) + 15 * 2 ** (attempts - 1))
        self._save(db, rows)
        return dict(status=record['state'], reason=reason, attempts=attempts)

    def _select(self, db, rows):
        args = dict(library=self.registry.library, after=self.after_upload_id)
        now = int(self.clock())
        for values in db.execute(CANDIDATES + ' AND u.id>:after ORDER BY u.id', args):
            item = Candidate(*values)
            record = rows.get(str(item.asset))
            if record is None:
                return item, dict(receipt=item.receipt, source=item.sha, failures=[])
            if (record['receipt'], record['source']) != (item.receipt, item.sha):
                raise ValueError('Receipt mismatch')
            if record['state'] not in ('ready', 'failed') and record.get('due', 0) <= now:
                return item, record
        return None, None

    def _publish(self, rows, item, record, path, source_pin):
        # Expensive decoding and integrity checks happen outside the brief
        # write fence. No primary rows are written or committed here.
        self._check()
        provider = self.registry.verified(record, item.asset, source_pin)
        with closing(provider.open(item.asset, source_pin)) as reader:
            for index in range(len(reader.hashes)):
                reader.chunk(index)
            latest = dict(rows)
            latest[str(item.asset)] = dict(record, state='ready', due=0)
            with self.database() as db, self._stage(db, latest) as temp:
                # Prepare and sync the private registry before taking the
                # writer fence. Only the guarded rename makes it visible.
                db.execute('BEGIN IMMEDIATE')
                current = db.execute(CANDIDATES + ' AND a.id=:asset',
                                     dict(library=self.registry.library, asset=item.asset)).fetchall()
                if current != [item] or identity(path) != source_pin:
                    raise ValueError('Approval or source changed')
                reader.check()
                self._check()
                os.replace(temp, self.registry.root / 'registrations')

    def _process(self, rows, item, record):
        phase = 'source'
        try:
            path = direct(Path(item.path))
            source_pin = identity(path)
            if (not path.is_relative_to(self.originals / '_member_uploads')
                    or source_pin[2] != item.size or path.suffix.lower() not in ('.mp4', '.mov')):
                raise ValueError('Unexpected original')
            with _open(path, source_pin) as stream:
                if file_digest(stream) != item.sha:
                    raise ValueError('Unexpected source')
                if 'index' not in record:
                    phase = 'probe'
                    source = _probe(self.ffprobe, stream)
                    phase = 'storage'
                    self._check()
                    budget = min(MAX_VIDEO, shutil.disk_usage(self.registry.root).free - RESERVE)
                    if budget < 1024**2:
                        raise ValueError('Disk reserve')
                    directory = self.registry.root / uuid.uuid4().hex
                    directory.mkdir(mode=0o700)
                    folder = directory / 'media' / 'clip'
                    folder.mkdir(parents=True)
                    movie = folder / 'video.mp4'
                    phase = 'encode'
                    _encode(self.ffmpeg, stream, movie, budget)
                    phase = 'verify'
                    metadata = _index(self.ffmpeg, self.ffprobe, movie, source, item.asset, source_pin, budget)
                    if file_digest(stream) != item.sha:
                        raise ValueError('Source changed during preparation')
                    # Keep the attempt open until publication. The index pin
                    # allows a retry to resume here without another encode.
                    record.update(metadata)
                    phase = 'checkpoint'
                    with self.database() as db:
                        self._save(db, rows)
            phase = 'register'
            self._publish(rows, item, record, path, source_pin)
            return {'status': 'ready'}
        except Exception as error:
            # Never surface private filenames, command lines or decoder output.
            # A failed connection close after a successful rename must not
            # roll back a published item or issue a second ready event.
            if phase == 'register':
                with self.database() as db:
                    published = self.registry.load(db).get(str(item.asset))
                    if published == dict(record, state='ready', due=0):
                        return {'status': 'ready'}
            reason = phase + ('_timeout' if isinstance(error, subprocess.TimeoutExpired) else '')
            with self.database() as db:
                return self._failure(db, rows, record, reason)

    def run_once(self):
        self._check()
        try:
            with _exclusive(self.registry.root):
                with self.database() as db:
                    rows = self.registry.load(db)
                    item, record = self._select(db, rows)
                    if item is None:
                        return {'status': 'idle'}
                    # With the exclusive lock held, a prior running attempt
                    # was interrupted. Charge it once, even if the supervisor
                    # stopped the process before it could report a failure.
                    if record.get('state') == 'running':
                        return self._failure(db, rows, record, 'interrupted')
                    rows[str(item.asset)] = record
                    record.update(state='running', due=0)
                    self._save(db, rows)
                return self._process(rows, item, record)
        except BlockingIOError:
            return {'status': 'busy'}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('database', 'original-root', 'upload-playback-root', 'ffmpeg', 'ffprobe'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--upload-playback-library', required=True)
    parser.add_argument('--after-upload-id', type=int, required=True)
    parser.add_argument('--original-deletion-journal', type=Path)
    parser.add_argument('--original-deletion-namespace')
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args(argv)
    if not args.execute:
        print(json.dumps({'status': 'disabled'}))
        return 0
    try:
        if sys.platform == 'win32':
            from bounded_windows_job import WindowsAPI
            if WindowsAPI().consume_job_proof(cpu_rate=2000) != {
                    'flags': 0x2208, 'memory_limit': 1536 * 1024**2, 'process_limit': 6}:
                raise ValueError('Bounded Job required')
        journal = None
        if args.original_deletion_journal is not None or args.original_deletion_namespace is not None:
            from app.access.original_deletions import OriginalDeletionJournal
            journal = OriginalDeletionJournal(args.original_deletion_journal, args.original_deletion_namespace)
        worker = UploadPlaybackWorker(
            ExistingDatabase(args.database, original_deletions=journal),
            UploadPlayback(args.upload_playback_root, args.upload_playback_library),
            args.original_root, args.ffmpeg, args.ffprobe, after_upload_id=args.after_upload_id)
        result = worker.run_once()
    except Exception:
        result = {'status': 'refused'}
    print(json.dumps(result))
    return 0 if result['status'] in ('idle', 'ready', 'busy') else 1


if __name__ == '__main__':
    raise SystemExit(main())
