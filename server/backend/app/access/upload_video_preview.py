"""Render a private, in-memory excerpt from an authorized incoming video."""
from contextlib import suppress
from io import BytesIO
import os
from pathlib import Path
import stat
import subprocess
from threading import Event, Lock, Timer

from .resumable import media_header
from .transport import TransportError
from ..home_feed import direct_path


MAX_OUTPUT_BYTES = 2 * 1024**2
RENDER_SECONDS = 12
_SLOT = Lock()


def _require_pin(opened, pin):
    info = os.fstat(opened.fileno())
    if (not stat.S_ISREG(info.st_mode)
            or (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns) != tuple(pin)):
        raise TransportError(409, 'Upload changed; review again')


def _transcode(executable, opened):
    """Run a single CPU-only FFmpeg process with explicitly restricted I/O."""
    # fd: inherits a seekable stdin, so uploads with a trailing moov work.
    # Only this descriptor is allowed on input, including inside the demuxer.
    # The output format is explicit and requires no temporary file or seek.
    command = [
        str(executable), '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror',
        '-max_alloc', str(64 * 1024**2), '-cpucount', '1', '-filter_threads', '1',
        '-protocol_whitelist', 'fd', '-f', 'mov', '-enable_drefs', '0',
        '-use_absolute_path', '0', '-ignore_chapters', '1', '-max_streams', '8',
        '-probesize', str(2 * 1024**2), '-analyzeduration', '2000000',
        '-max_probe_packets', '256', '-threads', '1', '-max_pixels', '16000000',
        '-hwaccel', 'none', '-i', 'fd:',
        '-map', '0:V:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-map_metadata:s:v', '-1', '-map_chapters', '-1',
        '-vf', r'fps=15,scale=min(640\,iw):min(640\,ih):force_original_aspect_ratio=decrease:'
               'force_divisible_by=2,setsar=1,sidedata=mode=delete',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-maxrate', '1000k',
        '-bufsize', '1000k', '-pix_fmt', 'yuv420p', '-threads', '1', '-bf', '0', '-g', '15',
        '-bsf:v', 'filter_units=remove_types=6', '-frames:v', '60', '-t', '4',
        '-fs', str(MAX_OUTPUT_BYTES), '-fflags', '+bitexact',
        '-movflags', '+empty_moov+frag_keyframe+default_base_moof', '-f', 'mp4', 'pipe:1',
    ]
    # Do not pass private application environment variables, FFREPORT, or PATH.
    env = {'SystemRoot': os.environ['SystemRoot']} if os.name == 'nt' else {}
    process = subprocess.Popen(
        command, stdin=opened, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        cwd=executable.parent, env=env, close_fds=True,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    expired = Event()

    def expire():
        expired.set()
        with suppress(OSError):
            process.kill()

    timer = Timer(RENDER_SECONDS, expire)
    timer.daemon = True
    try:
        timer.start()
        # Read a fixed maximum even if FFmpeg overshoots the muxer's file cap.
        raw = process.stdout.read(MAX_OUTPUT_BYTES + 1)
        if len(raw) > MAX_OUTPUT_BYTES:
            raise TransportError(415, 'Video preview unavailable')
        status = process.wait(timeout=2)
        if expired.is_set():
            raise TransportError(503, 'Video preview unavailable')
        if status != 0:
            raise TransportError(415, 'Video preview unavailable')
        return raw
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
        process.stdout.close()
        process.wait(timeout=2)


def render_video_preview(executable: Path | None, source: Path, pin: tuple) -> bytes:
    try:
        # Keep the configured tool outside upload roots even if a parent
        # directory or the executable has since become a link.
        executable = direct_path(executable)
        if (executable.resolve(strict=True) != executable
                or executable.name.lower() not in ('ffmpeg', 'ffmpeg.exe')
                or not executable.is_file()
                or (os.name == 'nt' and executable.suffix.lower() != '.exe')):
            raise ValueError()
    except (OSError, ValueError, RuntimeError):
        raise TransportError(503, 'Video preview unavailable') from None
    if not _SLOT.acquire(blocking=False):
        raise TransportError(429, 'Video preview busy')
    try:
        flags = (os.O_RDONLY | getattr(os, 'O_BINARY', 0)
                 | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with os.fdopen(os.open(source, flags), 'rb') as opened:
            _require_pin(opened, pin)
            raw = _transcode(executable, opened)
            _require_pin(opened, pin)
        # In particular refuse a muxer header produced without any video samples.
        try:
            mime, _, _ = media_header(BytesIO(raw), len(raw), 'video')
            if mime != 'video/mp4':
                raise ValueError()
        except (TransportError, ValueError):
            raise TransportError(415, 'Video preview unavailable') from None
        return raw
    except (OSError, subprocess.TimeoutExpired):
        raise TransportError(503, 'Video preview unavailable') from None
    finally:
        _SLOT.release()
