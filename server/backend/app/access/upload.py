"""Member uploads: bounded bytes into a per-member incoming folder, in no library.

An accepted upload writes an `assets` row and an `access_uploads` provenance row, and
deliberately **no** `access_asset_libraries` row. The photo is therefore in no library and is
invisible to every member until an operator promotes and assigns it.

The incoming root must sit **outside** every configured original root. That is what makes an
unassigned upload unservable by construction rather than by an authorization decision: the
media route resolves an original from the stored path and requires it to sit under a configured
root, so bytes here are unreachable even if a policy check were wrong.

No image library is imported. Dimensions come from a bounded header parse, which is all the
pixel cap and the asset row need, and which keeps this module free of the decoder that a
decompression bomb would target.
"""
from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import re
import secrets
import stat
import struct

from .service import AccessDenied

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_PIXELS = 64 * 1024 * 1024
MAX_ORIGINAL_NAME = 200
BATCH_PATTERN = re.compile(r'[0-9a-f]{32}')


def _identity(record):
    return (record.st_dev, record.st_ino, record.st_size, record.st_mtime_ns)


def _verify_candidate(path, data):
    """A retry may reuse complete bytes, never a symlink or a partial old write."""
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_size != len(data):
        raise OSError('Upload candidate is not reusable')
    with path.open('rb') as stream:
        if _identity(os.fstat(stream.fileno())) != _identity(before):
            raise OSError('Upload candidate changed')
        digest = hashlib.sha256()
        remaining = len(data)
        while remaining:
            chunk = stream.read(min(65536, remaining))
            if not chunk:
                raise OSError('Upload candidate is incomplete')
            digest.update(chunk)
            remaining -= len(chunk)
        if stream.read(1) or digest.digest() != hashlib.sha256(data).digest():
            raise OSError('Upload candidate differs')
    if _identity(path.lstat()) != _identity(before):
        raise OSError('Upload candidate changed')


def _stage_candidate(root, data):
    """Complete the bounded bulk write before taking the SQLite writer lock."""
    root.mkdir(parents=True, exist_ok=True)
    temporary = root / ('.upload-' + secrets.token_hex(16) + '.pending')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        temporary.unlink()
        raise
    return temporary


def _publish_candidate(temporary, path, data):
    """Called under the writer lock also held by promotion and unassignment."""
    if path.parent.resolve() != path.parent:
        raise OSError('Upload destination requires review')
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.parent.resolve() != path.parent:
        raise OSError('Upload destination changed')
    try:
        os.link(temporary, path)  # Complete bytes become visible, with no overwrite.
    except FileExistsError:
        _verify_candidate(path, data)


# Leading bytes decide the type. The declared filename is advisory and never selects it.
SIGNATURES = ((b'\xff\xd8\xff', 'image/jpeg', '.jpg'),
              (b'\x89PNG\r\n\x1a\n', 'image/png', '.png'))


def heic_candidate(data: bytes):
    # This only routes the file. The bounded decoder must still prove a single HEVC still.
    return data[4:8] == b'ftyp' and data[8:12] in {b'heic', b'heix', b'mif1'}


def sniff(data: bytes):
    """Return (mime, suffix) from the leading bytes, or refuse."""
    if not isinstance(data, bytes) or not data:
        raise AccessDenied('Access denied')
    for magic, mime, suffix in SIGNATURES:
        if data.startswith(magic):
            return mime, suffix
    raise AccessDenied('Access denied')


def _png_dimensions(data):
    # 8-byte signature, 4-byte length, 'IHDR', then width and height as big-endian u32.
    if len(data) < 24 or data[12:16] != b'IHDR':
        return None
    width, height = struct.unpack('>II', data[16:24])
    return width, height


def _jpeg_dimensions(data):
    # Walk the segment chain to a start-of-frame. Bounded: a malformed length cannot loop
    # forever because every step must advance by at least the two length bytes.
    index, end = 2, len(data)
    while index + 9 <= end:
        if data[index] != 0xFF:
            return None
        marker = data[index + 1]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            index += 2
            continue
        length = struct.unpack('>H', data[index + 2:index + 4])[0]
        if length < 2 or index + 2 + length > end:
            return None
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
                      0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            height, width = struct.unpack('>HH', data[index + 5:index + 9])
            return width, height
        index += 2 + length
    return None


def dimensions(data: bytes, mime: str):
    """Bounded header parse; None when the header is unreadable."""
    return _png_dimensions(data) if mime == 'image/png' else _jpeg_dimensions(data)


@dataclass(frozen=True)
class UploadRuntime:
    """Explicit roots only; construction must not stat anything or read settings.

    The incoming root is required to sit **outside** every original root, and that is checked
    here rather than trusted to the caller. It is what makes an unassigned upload unservable by
    construction: the media route resolves an original from the stored path and requires it to
    sit under a configured original root, so bytes here are unreachable even if a policy check
    were later wrong.
    """

    access: object
    incoming_root: Path
    original_roots: tuple[Path, ...]
    photo_cache: object = None

    def __post_init__(self):
        if not isinstance(self.incoming_root, Path) or not self.incoming_root.is_absolute():
            raise ValueError('Explicit absolute incoming root required')
        if not self.original_roots or any(not isinstance(p, Path) or not p.is_absolute()
                                          for p in self.original_roots):
            raise ValueError('Explicit absolute original roots required')
        incoming = self.incoming_root.resolve()
        for root in self.original_roots:
            resolved = root.resolve()
            if incoming.is_relative_to(resolved) or resolved.is_relative_to(incoming):
                raise ValueError('The incoming root must sit outside every original root')

    def inspect_heic(self, opened):
        from ..photo_delivery import PhotoCache, Refused
        from .transport import TransportError

        pin = _identity(os.fstat(opened.fileno()))
        if not 0 < pin[2] <= MAX_UPLOAD_BYTES:
            raise TransportError(413, 'HEIC image too large')
        cache = self.photo_cache
        if not isinstance(cache, PhotoCache):
            raise TransportError(503, 'HEIC decoder unavailable')
        for root in (self.incoming_root, *self.original_roots):
            resolved = root.resolve()
            if cache.root.is_relative_to(resolved) or resolved.is_relative_to(cache.root):
                raise TransportError(503, 'Preview storage unavailable')
        try:
            return cache.inspect_heic(opened, pin)
        except Refused as exc:
            if exc.status == 404:
                raise TransportError(415, 'Unsupported HEIC photo') from None
            if exc.code == 'heic_decoder_unavailable':
                raise TransportError(503, 'HEIC decoder unavailable') from None
            raise TransportError(exc.status, 'Preview unavailable') from None

    def store(self, token, data, filename, batch, destination_library_id=None):
        """Accept one upload and return its public result.

        Bulk bytes are staged outside the write transaction. Under the SQLite writer
        lock, select authoritative provenance and publish a complete file before recording
        its row. Promotion uses the same lock, so neither its commit nor rollback can race
        publication. A DB failure can still leave a reviewable final orphan, never a dangling
        row. Capability is re-checked after staging and inside the recording transaction.
        """
        from .service import AccessService

        access = self.access
        if not isinstance(data, bytes) or not data or len(data) > MAX_UPLOAD_BYTES:
            raise AccessDenied('Access denied')
        if not isinstance(filename, str) or not filename or len(filename) > MAX_ORIGINAL_NAME:
            raise AccessDenied('Access denied')
        if not isinstance(batch, str) or BATCH_PATTERN.fullmatch(batch) is None:
            raise AccessDenied('Access denied')
        heic = heic_candidate(data)
        if heic:
            mime, suffix = 'image/heic', '.heic'
        else:
            mime, suffix = sniff(data)
            size = dimensions(data, mime)
            if size is None or size[0] < 1 or size[1] < 1 or size[0] * size[1] > MAX_PIXELS:
                raise AccessDenied('Access denied')
        digest = hashlib.sha256(data).hexdigest()

        with access.connection_factory() as connection:
            service = AccessService(connection, clock=access.clock)
            _account_id, label = service.uploader(token)
            if destination_library_id is not None:
                from .provisioning import _library, PlanRejected
                try:
                    _library(destination_library_id)
                except PlanRejected:
                    raise AccessDenied('Access denied') from None
                service.require(token, destination_library_id, 'library.read')

        temporary = _stage_candidate(self.incoming_root, data)
        try:
            if heic:
                with temporary.open('rb') as stream:
                    size = self.inspect_heic(stream)
                _verify_candidate(temporary, data)
            with access.connection_factory() as connection:
                service = AccessService(connection, clock=access.clock)
                with service._transaction(write=True):
                    if destination_library_id is not None:
                        service._member(token, destination_library_id)
                        account = service._session(token)['account_id']
                        assigned = service._one('''SELECT u.asset_id,u.incoming_label,u.batch,
                            u.sha256,u.bytes,a.mime,a.width,a.height,a.path,u.approval_mode
                            FROM access_uploads u JOIN assets a ON a.id=u.asset_id
                            JOIN access_asset_libraries scope ON scope.asset_id=u.asset_id
                            WHERE u.account_id=? AND u.batch=? AND u.sha256=?
                            AND u.destination_library_id=? AND u.state='assigned'
                            AND scope.library_id=? ORDER BY u.id LIMIT 1''',
                            (account, batch, digest, destination_library_id,
                             destination_library_id))
                        if assigned:
                            path = Path(assigned['path'])
                            if (not any(path.is_relative_to(root) for root in self.original_roots)
                                    or assigned['bytes'] != len(data) or assigned['mime'] != mime
                                    or (assigned['width'], assigned['height']) != size):
                                raise OSError('Stored upload path requires review')
                            _verify_candidate(path, data)
                            result = service._upload_result(assigned['asset_id'],
                                assigned['incoming_label'], assigned['batch'], digest,
                                len(data), mime, size, 0)
                            result.update(library_id=destination_library_id,
                                destination_library_id=destination_library_id,
                                approval_state=assigned['approval_mode'] or 'manual')
                            return result
                    existing = service._incoming_upload(token, digest, destination_library_id)
                    if existing:
                        # Use stored provenance even after a name/batch change. Never
                        # create a second final file merely to discard it afterwards.
                        path = Path(existing['path'])
                        expected = self.incoming_root / existing['incoming_label'] / existing['batch'] / (digest + suffix)
                        if (path != expected or not path.is_relative_to(self.incoming_root)
                                or '..' in path.parts or existing['bytes'] != len(data)
                                or existing['mime'] != mime
                                or (existing['width'], existing['height']) != size):
                            raise OSError('Stored upload path requires review')
                    else:
                        path = self.incoming_root / label / batch / (digest + suffix)
                    _publish_candidate(temporary, path, data)
                    result = service._record_upload_in_transaction(token, label, batch, path,
                        filename, digest, len(data), mime, size, destination_library_id)
            return result
        finally:
            # Only this request's unique staging name is removed. A final file left
            # after DB failure remains reviewable, and canonical files are never deleted.
            temporary.unlink()

    def history(self, token, *, page=1, notes_for=None):
        """Own receipts only, with current library access checked in one snapshot.

        This read never stats incoming files, prepares media or retries jobs. Receipt
        acceptance and library visibility are separate facts; no processing state is
        inferred from a missing thumbnail or caption.
        """
        from .service import AccessService, AccessDenied
        from .transport import TransportError
        from .resumable import valid_receipt_media

        if type(page) is not int or not 1 <= page <= 100000:
            raise ValueError('Invalid page')
        if notes_for is not None:
            from .provisioning import _library, PlanRejected
            try:
                _library(notes_for)
            except PlanRejected:
                raise TransportError(400, 'Invalid request') from None
        with self.access.connection_factory() as connection:
            service = AccessService(connection, clock=self.access.clock)
            with service._transaction():
                account = service._session(token)['account_id']
                if not service._may_submit(account):
                    raise AccessDenied('Access denied')
                if notes_for is not None:
                    service._require(token, notes_for, 'library.read')
                total = connection.execute('SELECT count(*) FROM access_uploads WHERE account_id=?',
                                           (account,)).fetchone()[0]
                if not 0 <= total <= 2147483647:
                    raise TransportError(503, 'Upload history unavailable')
                rows = connection.execute('''SELECT u.asset_id,u.created_at,u.bytes,u.state,
                    a.status,a.mime,scope.library_id,u.destination_library_id FROM access_uploads u
                    JOIN assets a ON a.id=u.asset_id
                    LEFT JOIN access_asset_libraries scope ON scope.asset_id=a.id
                    WHERE u.account_id=? ORDER BY u.id DESC LIMIT 10 OFFSET ?''',
                    (account, (page-1)*10)).fetchall()
                items = []
                for asset, created, size, receipt, status, mime, mapped, destination in rows:
                    if (type(asset) is not int or not 1 <= asset <= 2**63-1
                            or type(created) is not int or not 0 <= created <= 253402300799
                            or not valid_receipt_media(mime, size)):
                        raise TransportError(503, 'Upload history unavailable')
                    state, library = 'unavailable', None
                    if status in (None, 'active'):
                        if receipt == 'incoming' and mapped is None:
                            state = 'awaiting_review'
                        elif receipt == 'assigned' and mapped is not None:
                            try:
                                service._require(token, mapped, 'library.read')
                                state, library = 'available', mapped
                            except AccessDenied:
                                pass
                    item = dict(asset_id=str(asset), created_at=created, bytes=size,
                                kind='video' if mime.startswith('video/') else 'image',
                                state=state, library_id=library)
                    if notes_for is not None:
                        # A pending upload is never a library asset. Only advertise
                        # the matching notes action, never another destination.
                        item['notes_available'] = destination == notes_for and (
                            state == 'awaiting_review' or library == notes_for)
                    items.append(item)
                return dict(page=page, page_size=10, total=total, items=items)

    def centre(self, token, library_id):
        """Summarize the caller's upload ledger in one authorized read snapshot."""
        from .provisioning import _library, PlanRejected
        from .resumable import MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MEDIA_SUFFIXES
        from .service import AccessService
        from .transport import TransportError

        try:
            _library(library_id)
        except PlanRejected:
            raise TransportError(400, 'Invalid request') from None

        unfinished_scope = '''FROM access_upload_transfers
            WHERE account_id=:account AND destination_library_id=:library
            AND state='uploading' AND asset_id IS NULL AND kind IN ('image','video')
            AND typeof(bytes)='integer' AND bytes BETWEEN 1 AND
                CASE kind WHEN 'image' THEN :image_limit ELSE :video_limit END
            AND typeof(offset)='integer' AND offset BETWEEN 0 AND bytes
            AND typeof(created_at)='integer' AND created_at BETWEEN 0 AND 253402300799'''
        with self.access.connection_factory() as connection:
            service = AccessService(connection, clock=self.access.clock)
            with service._transaction():
                member = service._require(token, library_id, 'library.read')
                scope = {'account': member['account_id'], 'library': library_id,
                         'image_limit': MAX_IMAGE_BYTES, 'video_limit': MAX_VIDEO_BYTES}
                unfinished, remaining = connection.execute(
                    'SELECT count(*),coalesce(sum(bytes-offset),0) ' + unfinished_scope, scope
                ).fetchone()
                items = connection.execute('''SELECT kind,bytes,offset,
                        strftime('%Y-%m-%dT%H:%M:%SZ', created_at, 'unixepoch') ''' + unfinished_scope + '''
                    ORDER BY created_at DESC, rowid DESC LIMIT 5''', scope).fetchall()

                # Unmapped pending uploads need an explicit destination. Current
                # assignment is authoritative for legacy approval and reassignment.
                media = {f'mime_{index}': mime for index, mime in enumerate(MEDIA_SUFFIXES)}
                accepted_mimes = ','.join(':' + name for name in media)
                receipts = dict(connection.execute(f'''SELECT u.state,count(*)
                    FROM access_uploads u JOIN assets a ON a.id=u.asset_id
                    LEFT JOIN access_asset_libraries mapped ON mapped.asset_id=a.id
                    WHERE u.account_id=:account AND (a.status IS NULL OR a.status='active')
                    AND a.mime IN ({accepted_mimes}) AND typeof(u.bytes)='integer'
                    AND u.bytes BETWEEN 1 AND CASE
                        WHEN a.mime='image/heic' THEN :heic_limit
                        WHEN a.mime LIKE 'video/%' THEN :video_limit ELSE :image_limit END
                    AND ((u.state='incoming' AND u.destination_library_id=:library
                            AND mapped.asset_id IS NULL)
                         OR (u.state='assigned' AND mapped.library_id=:library))
                    GROUP BY u.state''', {**scope, **media, 'heic_limit': MAX_UPLOAD_BYTES}))
                return dict(library_id=library_id, unfinished=unfinished, remaining_bytes=remaining,
                            awaiting_review=receipts.get('incoming', 0), approved=receipts.get('assigned', 0),
                            items=[dict(kind=kind, bytes=size, offset=offset, created_at=created)
                                   for kind, size, offset, created in items])

    def story_selection(self, token, library_id, asset_ids):
        """Resolve own approved receipts to ordered story references in one snapshot."""
        from .library import _integer
        from .resumable import valid_receipt_media
        from .service import AccessService
        from .story_outline import MAX_ITEMS
        from .transport import TransportError

        if (type(library_id) is not str or not 1 <= len(library_id) <= 128
                or any(ord(char) < 32 for char in library_id)
                or type(asset_ids) is not list or not 1 <= len(asset_ids) <= MAX_ITEMS
                or any(type(value) is not str for value in asset_ids)):
            raise TransportError(400, 'Invalid request')
        ids = [_integer(value, 2**63 - 1) for value in asset_ids]
        if len(set(ids)) != len(ids) or any(str(asset) != value for asset, value in zip(ids, asset_ids)):
            raise TransportError(400, 'Invalid request')

        with self.access.connection_factory() as connection:
            service = AccessService(connection, clock=self.access.clock)
            with service._transaction():
                account = service._session(token)['account_id']
                if not service._may_submit(account):
                    raise TransportError(403, 'Access denied')
                try:
                    service._require(token, library_id, 'story.write')
                except AccessDenied:
                    raise TransportError(403, 'Access denied') from None

                # The current assignment takes precedence over the originally requested
                # destination. Older manually approved receipts may lack an approval mode.
                placeholders = ','.join('?' for _ in ids)
                rows = connection.execute(f'''SELECT u.asset_id,a.mime,u.bytes FROM access_uploads u
                    JOIN assets a ON a.id=u.asset_id
                    JOIN access_asset_libraries scope ON scope.asset_id=a.id
                    WHERE u.account_id=? AND scope.library_id=? AND u.state='assigned'
                    AND (a.status IS NULL OR a.status='active')
                    AND a.id IN ({placeholders})''', (account, library_id, *ids)).fetchall()
                if len(rows) != len(ids) or any(not valid_receipt_media(mime, size)
                                                for _, mime, size in rows):
                    raise TransportError(403, 'Access denied')
                kinds = {asset: 'video' if mime.startswith('video/') else 'image'
                         for asset, mime, _ in rows}
                return {'library_id': library_id,
                        'items': [{'id': value, 'kind': kinds[asset]}
                                  for value, asset in zip(asset_ids, ids)]}
