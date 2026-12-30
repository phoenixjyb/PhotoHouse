"""Own upload notices backed by the current protected media delivery paths."""

from contextlib import closing
from io import BytesIO
from threading import BoundedSemaphore

from ..home_feed import LIMITS, Refused, jpeg_dimensions
from .media import MediaRuntime
from .prepared_video import pin
from .provisioning import PlanRejected, _library
from .resumable import MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MEDIA_SUFFIXES
from .service import AccessDenied, AccessService
from .transport import TransportError
from .upload import MAX_UPLOAD_BYTES
from .upload_playback import UploadPlayback


PAGE_SIZE = 8
RECENT_SECONDS = 30 * 24 * 60 * 60
# Do not let foreground update checks monopolize the four playback slots.
# Each page holds at most one media reader at a time.
_PROBES = BoundedSemaphore(2)


def _snapshot(access, token, library, page):
    media = {f'mime_{index}': mime for index, mime in enumerate(MEDIA_SUFFIXES)}
    mimes = ','.join(':' + name for name in media)
    scope = f'''FROM access_uploads u JOIN assets a ON a.id=u.asset_id
        LEFT JOIN access_asset_libraries mapped ON mapped.asset_id=a.id
        WHERE u.account_id=:account AND (a.status IS NULL OR a.status='active')
          AND a.mime IN ({mimes}) AND typeof(u.bytes)='integer'
          AND u.bytes BETWEEN 1 AND CASE WHEN a.mime='image/heic' THEN :heic_limit
              WHEN a.mime LIKE 'video/%' THEN :video_limit ELSE :image_limit END'''
    with access.connection_factory() as connection:
        service = AccessService(connection, clock=access.clock)
        with service._transaction():
            member = service._require(token, library, 'library.read')
            now = service._now()
            args = dict(media, account=member['account_id'], library=library,
                        heic_limit=MAX_UPLOAD_BYTES, video_limit=MAX_VIDEO_BYTES,
                        image_limit=MAX_IMAGE_BYTES, since=max(0, now - RECENT_SECONDS),
                        now=now, limit=PAGE_SIZE + 1, offset=(page - 1) * PAGE_SIZE)
            pending = connection.execute('SELECT 1 ' + scope + ''' AND u.state='incoming'
                AND u.destination_library_id=:library AND mapped.asset_id IS NULL
                AND typeof(u.created_at)='integer' AND u.created_at BETWEEN :since AND :now LIMIT 1''', args).fetchone()
            rows = connection.execute('''SELECT u.asset_id,u.created_at,a.mime,a.path,u.destination_library_id,
                u.id,u.sha256,a.hash_sha256,a.file_size,a.status
                ''' + scope + '''
                AND u.state='assigned' AND mapped.library_id=:library
                AND (u.destination_library_id IS NULL OR u.destination_library_id=:library)
                AND typeof(u.created_at)='integer' AND u.created_at BETWEEN :since AND :now
                ORDER BY u.id DESC LIMIT :limit OFFSET :offset''', args).fetchall()
    return bool(pending), len(rows) > PAGE_SIZE, [tuple(row) for row in rows[:PAGE_SIZE]]


def _valid_thumbnail(raw, size):
    width, height = jpeg_dimensions(raw)
    if not (0 < width <= size and 0 < height <= size):
        return False
    # Full framing validation above gives one scan and a terminal EOI. Require
    # entropy data between the end of the scan header and the EOI marker.
    scan_length = raw.rfind(b'\xff\xda') + 2
    if scan_length + int.from_bytes(raw[scan_length:scan_length + 2], 'big') >= len(raw) - 2:
        return False
    try:
        from PIL import Image
    except ModuleNotFoundError as error:
        # The minimal protected API has no image decoder dependency.
        if error.name != 'PIL':
            raise
        return True
    with Image.open(BytesIO(raw), formats=['JPEG']) as image:
        if image.size != (width, height):
            return False
        image.load()
    return True


def _verified_thumbnail(media, access, token, library, asset):
    # The viewer tries 1024 before 256. A rejected existing 1024 does not fall back.
    size = 1024
    try:
        stream, info, _ = media.open_file(access, token, library, asset, 'thumbnail', size)
    except FileNotFoundError:
        if media.photo_cache is not None:
            # On-demand delivery can handle a miss. Polling must never render or touch LRU state.
            return False
        size = 256
        stream, info, _ = media.open_file(access, token, library, asset, 'thumbnail', size)
    with stream:
        maximum = LIMITS['grid'][2]
        if not 0 < info.st_size <= maximum:
            return False
        raw = stream.read(info.st_size + 1)
        if len(raw) != info.st_size or not _valid_thumbnail(raw, size):
            return False
    fresh, latest, _ = media.open_file(access, token, library, asset, 'thumbnail', size)
    fresh.close()
    if pin(info) != pin(latest):
        return False
    if size == 256:
        # If the preferred derivative appeared during the fallback check, retry
        # on the next poll, which will check the bytes the viewer now opens.
        try:
            preferred, _, _ = media.open_file(access, token, library, asset, 'thumbnail', 1024)
        except FileNotFoundError:
            return True
        preferred.close()
        return False
    return True


def _notice_stage(media, access, token, library, asset, kind):
    try:
        if kind == 'image':
            return 'ready' if _verified_thumbnail(media, access, token, library, asset) else 'approved'
        source_pin = media.playback_source_pin(access, token, library, asset)
        provider = media.playback_provider(access, token, library, asset, source_pin)
        if provider is None:
            # Only positively absent playback can have a terminal notice.
            return None
        with closing(provider.open(asset, source_pin)) as reader:
            media.checked_playback_chunk(access, token, library, asset, reader, source_pin, 0)
        return 'ready'
    except (AccessDenied, TransportError, Refused, OSError, ValueError, SyntaxError):
        # A missing, busy or changed derivative cannot establish readiness.
        return 'approved'


def upload_updates(upload, token, library, page, media, *, version=1):
    try:
        _library(library)
    except PlanRejected:
        raise TransportError(400, 'Invalid request') from None
    if type(page) is not int or not 1 <= page <= 100000 or type(version) is not int or version not in (1, 2):
        raise TransportError(400, 'Invalid request')

    access = upload.access
    pending, has_more, rows = _snapshot(access, token, library, page)
    stages = {}
    if rows and isinstance(media, MediaRuntime):
        if not _PROBES.acquire(blocking=False):
            raise TransportError(429, 'Upload updates busy')
        try:
            for row in rows:
                asset, _, mime, *_ = row
                kind = 'video' if mime.startswith('video/') else 'image'
                stages[row] = _notice_stage(media, access, token, library, asset, kind)
            registry = media.upload_playback
            if version == 2 and isinstance(registry, UploadPlayback):
                unprepared = [row for row in rows if stages[row] is None]
                try:
                    stopped = registry.stopped_for_uploader(access, token, library, [row[0] for row in unprepared])
                except (AccessDenied, TransportError, Refused, OSError, ValueError):
                    stopped = set()
                for row in unprepared:
                    asset, _, _, _, _, receipt, source, asset_source, _, status = row
                    if status == 'active' and source == asset_source and (asset, receipt, source) in stopped:
                        stages[row] = 'playback_stopped'
        finally:
            _PROBES.release()
        # File opens take their own authorization reservation. Read the current
        # receipts again outside those reservations before returning any notice.
        pending, has_more, rows = _snapshot(access, token, library, page)

    items = [dict(asset_id=str(row[0]), created_at=row[1],
                  kind='video' if row[2].startswith('video/') else 'image',
                  stage=stages.get(row) or 'approved') for row in rows]
    return dict(library_id=library, page=page, has_more=has_more, pending=pending, items=items)
