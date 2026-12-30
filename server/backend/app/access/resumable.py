"""Disk-backed, account-bound transfers. Bounded chunks; no whole-file buffering.

Each transfer has an OS-held file lock (released on process death), and an explicit
migration-owned SQLite ledger. Bytes are fsynced before advancing offset. A crash
leaving extra bytes is repaired by truncating to the committed offset. Completion
records the receipt and transfer state in the same transaction, so a lost reply
cannot duplicate even a subsequently approved upload.
"""
from contextlib import contextmanager
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import struct

from .service import AccessService, AccessDenied
from .transport import TransportError
from .upload import dimensions, heic_candidate, sniff, MAX_PIXELS, MAX_UPLOAD_BYTES, _identity

CHUNK_BYTES = 4 * 1024 * 1024
MAX_IMAGE_BYTES = 256 * 1024 * 1024
MAX_VIDEO_BYTES = 16 * 1024 * 1024 * 1024
MEDIA_SUFFIXES = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic',
    'video/mp4': '.mp4', 'video/quicktime': '.mov',
}
FIELDS = 'id,account_id,request_id,batch,filename,bytes,sha256,kind,offset,state,asset_id,created_at,destination_library_id'
TRANSFER_IDENTITY = frozenset({'request_id', 'batch', 'filename', 'bytes', 'sha256', 'kind'})
HEX32 = re.compile('[0-9a-f]{32}')
HEX64 = re.compile('[0-9a-f]{64}')
WEB_RECOVERY = 'web-review-v1'
_RECOVERY_WINDOW = 7 * 86400


def _review_request_id(member, body, batch):
    # The random batch already makes this idempotency key distinct for every
    # selection. It is not an authorization credential. Both ends reproduce
    # the key only after checking the contributor's current membership.
    binding = [WEB_RECOVERY, member['account_id'], body['review_library_id'], member['revision'],
               batch, body['filename'], body['kind'], body['bytes'], body['sha256']]
    try:
        raw = json.dumps(binding, ensure_ascii=False, separators=(',', ':')).encode()
    except UnicodeEncodeError:
        raise TransportError(400, 'Invalid request') from None
    return hashlib.sha256(raw).hexdigest()[:32]


def _validate_destination(destination):
    from .provisioning import _library, PlanRejected
    try:
        _library(destination)
    except PlanRejected:
        raise TransportError(400, 'Invalid destination') from None


def _validate_transfer_identity(body):
    for key, regex in (('request_id', HEX32), ('batch', HEX32), ('sha256', HEX64)):
        if not isinstance(body[key], str) or not regex.fullmatch(body[key]):
            raise TransportError(400, 'Invalid request')
    name, kind, size = body['filename'], body['kind'], body['bytes']
    if (not isinstance(name, str) or not 1 <= len(name) <= 200 or any(ord(c) < 32 or c in '/\\' for c in name)
            or name in {'.', '..'} or not isinstance(kind, str) or kind not in {'image', 'video'} or type(size) is not int):
        raise TransportError(400, 'Invalid request')
    if not 1 <= size <= (MAX_IMAGE_BYTES if kind == 'image' else MAX_VIDEO_BYTES):
        raise TransportError(413, 'Upload too large')


def valid_receipt_media(mime, size):
    """History, preparation and promotion must agree on accepted original files."""
    if type(mime) is not str or mime not in MEDIA_SUFFIXES or type(size) is not int:
        return False
    if mime == 'image/heic':
        return 0 < size <= MAX_UPLOAD_BYTES
    return 0 < size <= (MAX_VIDEO_BYTES if mime.startswith('video/') else MAX_IMAGE_BYTES)


def _is_windows():
    return os.name == 'nt'


def _acquire_windows_byte_lock(fd, msvcrt):
    if os.fstat(fd).st_size == 0:
        os.write(fd, b'0')
    os.lseek(fd, 0, 0)
    try:
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
    except OSError as exc:
        # The Windows CRT reports EACCES when LK_NBLCK finds another owner.
        # Normalize only that lock call; unrelated filesystem errors stay visible.
        if exc.errno == errno.EACCES:
            raise BlockingIOError() from None
        raise


def file_digest(stream):
    stream.seek(0); digest = hashlib.sha256()
    while chunk := stream.read(65536): digest.update(chunk)
    return digest.hexdigest()


def media_header(stream, size, kind, *, upload=None):
    stream.seek(0); head = stream.read(min(size, 1024 * 1024))
    if kind == 'image':
        if heic_candidate(head) and upload is not None:
            return 'image/heic', MEDIA_SUFFIXES['image/heic'], upload.inspect_heic(stream)
        try: mime, suffix = sniff(head)
        except AccessDenied: raise TransportError(415, 'Unsupported media') from None
        shape = dimensions(head, mime)
        if shape is None or min(shape) < 1 or shape[0] * shape[1] > MAX_PIXELS:
            raise TransportError(415, 'Unsupported image dimensions')
        return mime, suffix, shape
    # ISO BMFF container check only, not decoder or playback acceptance. Never
    # interpret supplied URLs or invoke a media/network subprocess on the API path.
    if len(head) < 16 or head[4:8] != b'ftyp': raise TransportError(415, 'Unsupported video')
    ftyp = struct.unpack('>I', head[:4])[0]
    if not 16 <= ftyp <= min(len(head), 4096): raise TransportError(415, 'Unsupported video')
    brands = {head[i:i+4] for i in [8, *range(16, ftyp, 4)]}
    if not brands & {b'isom',b'iso2',b'iso4',b'iso5',b'iso6',b'mp41',b'mp42',b'avc1',b'qt  ',b'M4V '}:
        raise TransportError(415, 'Unsupported video')
    position = 0; seen = set()
    for _ in range(10000):
        if position == size: break
        stream.seek(position); box = stream.read(16)
        if len(box) < 8: raise TransportError(415, 'Invalid video container')
        length = struct.unpack('>I', box[:4])[0]; header = 8
        if length == 1:
            if len(box) < 16: raise TransportError(415, 'Invalid video container')
            length = struct.unpack('>Q', box[8:16])[0]; header = 16
        elif length == 0: length = size-position
        if length < header or position+length > size: raise TransportError(415, 'Invalid video container')
        if length > header: seen.add(box[4:8])
        position += length
    if position != size or not {b'moov',b'mdat'} <= seen: raise TransportError(415, 'Invalid video container')
    return ('video/quicktime','.mov',(None,None)) if b'qt  ' in brands else ('video/mp4','.mp4',(None,None))


class Transfers:
    def __init__(self, upload, on_received=None, *, recovering=False):
        self.recovering = recovering
        self.upload = upload
        self.on_received = on_received

    def actor(self, token):
        with self.upload.access.connection_factory() as db:
            return AccessService(db, clock=self.upload.access.clock).uploader(token)[0]

    def service(self, db): return AccessService(db, clock=self.upload.access.clock)

    def row(self, db, token, identifier, service):
        if not isinstance(identifier, str) or not HEX32.fullmatch(identifier): raise TransportError(404, 'Upload unavailable')
        session = service._session(token)
        if not service._may_submit(session['account_id']): raise AccessDenied('Access denied')
        found = db.execute('SELECT '+FIELDS+' FROM access_upload_transfers WHERE id=? AND account_id=?',
                           (identifier,session['account_id'])).fetchone()
        if not found: raise TransportError(404, 'Upload unavailable')
        row = dict(zip(FIELDS.split(','),found))
        if self.recovering:
            library = row['destination_library_id']
            if library is None:
                raise TransportError(409, 'Upload recovery changed')
            self._check_recovery(service, service._member(token, library), row)
        return row

    @staticmethod
    def result(row):
        result = dict(upload_id=row['id'], bytes=row['bytes'], offset=row['offset'],
                    chunk_bytes=CHUNK_BYTES, state=row['state'],
                    asset_id=str(row['asset_id']) if row['asset_id'] is not None else None)
        if row['destination_library_id'] is not None:
            result['destination_library_id'] = row['destination_library_id']
        return result

    def completed_result(self, token, row):
        result = self.result(row)
        destination = row['destination_library_id']
        if destination is None:
            return result
        with self.upload.access.connection_factory() as db:
            access = self.service(db)
            with access._transaction():
                fresh = self.row(db, token, row['id'], access)
                if fresh['state'] != 'complete' or fresh['asset_id'] != row['asset_id']:
                    raise TransportError(409, 'Upload changed')
                upload = access._one('''SELECT u.state,u.approval_mode,m.library_id,a.status
                    FROM access_uploads u JOIN assets a ON a.id=u.asset_id LEFT JOIN access_asset_libraries m
                    ON m.asset_id=u.asset_id WHERE u.asset_id=?''', (row['asset_id'],))
                if upload is None:
                    raise TransportError(409, 'Upload changed')
                if upload['status'] not in (None, 'active'):
                    result['approval_state'] = 'unavailable'
                elif upload['state'] == 'assigned' and upload['library_id'] == destination:
                    try:
                        access._member(token, destination)
                    except AccessDenied:
                        result['approval_state'] = 'unavailable'
                    else:
                        result['approval_state'] = upload['approval_mode'] or 'manual'
                        result['library_id'] = destination
                elif upload['state'] == 'incoming' and upload['library_id'] is None:
                    result['approval_state'] = 'awaiting_review'
                else:
                    result['approval_state'] = 'unavailable'
        return result

    def create(self, token, body, *, after_request=None):
        expected = TRANSFER_IDENTITY
        if type(body) is not dict or set(body) not in (
                expected, expected | {'destination_library_id'}, expected | {'review_library_id'}):
            raise TransportError(400,'Invalid request')
        # Browsers ask explicitly for owner review at both creation and completion.
        # Old servers reject this shape before accepting gigabytes of file data.
        review = 'review_library_id' in body
        if after_request is not None and (
                not review or not isinstance(after_request, str) or not HEX32.fullmatch(after_request)):
            raise TransportError(400, 'Invalid continuation')
        destination = body.get('review_library_id' if review else 'destination_library_id')
        if (review or 'destination_library_id' in body) and destination is None:
            raise TransportError(400,'Invalid destination')
        if destination is not None:
            _validate_destination(destination)
        _validate_transfer_identity(body)
        with self.upload.access.connection_factory() as db:
            access=self.service(db)
            with access._transaction(write=True):
                account=access._session(token)['account_id']
                if not access._may_submit(account): raise AccessDenied('Access denied')
                member = access._member(token,destination) if destination is not None else None
                if after_request is not None:
                    # Rejoin may send files that never reached the server. Keep
                    # the original receipt check, file match, and any insertion
                    # in this write transaction. A cancelled session cannot
                    # become a new create by racing a previous read-only probe.
                    anchor = db.execute('SELECT '+FIELDS+""" FROM access_upload_transfers
                        WHERE account_id=? AND destination_library_id=? AND batch=?
                          AND request_id=? AND state='complete'""",
                        (account,destination,body['batch'],after_request)).fetchone()
                    if anchor is None:
                        raise TransportError(409, 'Upload recovery changed')
                    self._check_recovery(access, member, dict(zip(FIELDS.split(','),anchor)))
                    existing = self._recovery_match(db, access, member, body, same_batch=True)
                    if existing:
                        return self.result(existing)
                old=db.execute('SELECT '+FIELDS+' FROM access_upload_transfers WHERE account_id=? AND request_id=?',
                               (account,body['request_id'])).fetchone()
                if old:
                    if after_request is not None:
                        raise TransportError(409, 'Upload recovery changed')
                    row=dict(zip(FIELDS.split(','),old))
                    if any(row[key]!=body[key] for key in expected):
                        raise TransportError(409,'Upload request changed')
                    if row['destination_library_id'] != destination:
                        # A previous Web build may already have committed a part or
                        # the entire file without a destination. Report the original
                        # receipt unchanged. Never redirect it or create another copy.
                        if not (review and row['destination_library_id'] is None):
                            raise TransportError(409,'Upload request changed')
                    return self.result(row)
                other=db.execute('''SELECT 1 FROM access_upload_transfers
                    WHERE account_id=? AND batch=? AND destination_library_id IS NOT ?
                    UNION ALL SELECT 1 FROM access_uploads
                    WHERE account_id=? AND batch=? AND destination_library_id IS NOT ?
                    LIMIT 1''',(account,body['batch'],destination,
                                 account,body['batch'],destination)).fetchone()
                if other is not None:
                    raise TransportError(409,'Upload batch changed')
                identifier=secrets.token_hex(16)
                db.execute('''INSERT INTO access_upload_transfers
                    (id,account_id,request_id,batch,filename,bytes,sha256,kind,offset,state,created_at,destination_library_id)
                    VALUES (?,?,?,?,?,?,?,?,0,'uploading',?,?)''',
                    (identifier,account,body['request_id'],body['batch'],body['filename'],body['bytes'],body['sha256'],body['kind'],access._now(),destination))
                return self.result(self.row(db,token,identifier,access))

    @staticmethod
    def _check_recovery(access, member, row):
        library = row['destination_library_id']
        now = access._now()
        binding = dict(row, review_library_id=library)
        if (not now-_RECOVERY_WINDOW < row['created_at'] <= now or not HEX32.fullmatch(row['batch'])
                or row['request_id'] != _review_request_id(member, binding, row['batch'])):
            raise TransportError(409, 'Upload recovery changed')
        if row['state'] == 'complete':
            visible = access._one("""SELECT 1 FROM access_uploads u JOIN assets a ON a.id=u.asset_id
                LEFT JOIN access_asset_libraries m ON m.asset_id=u.asset_id
                WHERE u.account_id=? AND u.asset_id=? AND u.destination_library_id=?
                  AND (a.status IS NULL OR a.status='active')
                  AND ((u.state='incoming' AND m.asset_id IS NULL)
                    OR (u.state='assigned' AND m.library_id=?))""",
                (member['account_id'], row['asset_id'], library, library))
            if not visible:
                raise TransportError(409, 'Upload recovery changed')

    def _recovery_match(self, db, access, member, body, *, same_batch):
        if (not access._may_submit(member['account_id'])
                or body['request_id'] != _review_request_id(member, body, body['batch'])):
            raise TransportError(409, 'Upload recovery changed')
        # Expiry can precede the next file's create or follow a final
        # commit. Either can leave zero unfinished rows in the centre.
        now = access._now()
        rows = db.execute('SELECT '+FIELDS+""" FROM access_upload_transfers
            WHERE account_id=:account AND destination_library_id=:review_library_id
              AND created_at>:start AND created_at<=:now
              AND filename=:filename AND kind=:kind AND bytes=:bytes AND sha256=:sha256
              AND state IN ('uploading','complete')
            ORDER BY (batch=:batch) DESC LIMIT 2""",
            {**body, 'account':member['account_id'], 'start':now-_RECOVERY_WINDOW, 'now':now}).fetchall()
        if not rows:
            return None
        matches = [dict(zip(FIELDS.split(','), item)) for item in rows]
        row = matches[0]
        if same_batch:
            # A different batch is neither a retry nor a new file.
            if row['batch'] != body['batch'] or (len(matches) > 1 and matches[1]['batch'] == row['batch']):
                raise TransportError(409, 'Upload recovery changed')
        elif len(rows) != 1:
            raise TransportError(409, 'Upload recovery changed')
        self._check_recovery(access, member, row)
        return row

    def find_existing_for_resume(self, token, body, *, same_batch=False, receipt=False):
        """Explicit browser recovery. Neither lookup nor receipt replay may create a transfer."""
        if type(body) is not dict or set(body) != TRANSFER_IDENTITY | {'review_library_id'}:
            raise TransportError(400, 'Invalid request')
        library = body['review_library_id']
        _validate_destination(library)
        _validate_transfer_identity(body)
        with self.upload.access.connection_factory() as db:
            access = self.service(db)
            with access._transaction():
                member = access._member(token, library)
                row = self._recovery_match(db, access, member, body, same_batch=same_batch or receipt)
                if not row:
                    if receipt:
                        raise TransportError(409, 'Upload recovery changed')
                    return {'match': None}
                if receipt:
                    return self.result(row)
                return {'match': {'batch': row['batch'], 'request_id': row['request_id']}}

    def find_existing_for_stop(self, token, body):
        """Recover the caller's exact outstanding library-bound transfer, without creating one."""
        if type(body) is not dict or set(body) != TRANSFER_IDENTITY | {'review_library_id'}:
            raise TransportError(400, 'Invalid request')
        destination = body['review_library_id']
        _validate_destination(destination)
        _validate_transfer_identity(body)
        with self.upload.access.connection_factory() as db:
            access = self.service(db)
            with access._transaction():
                member = access._member(token, destination)
                row = access._one('SELECT ' + FIELDS + ''' FROM access_upload_transfers
                    WHERE account_id=? AND request_id=? AND destination_library_id=?
                      AND state IN ('uploading','cancelled') AND asset_id IS NULL''',
                    (member['account_id'], body['request_id'], destination))
                if row is None or any(row[key] != body[key] for key in TRANSFER_IDENTITY):
                    raise TransportError(404, 'Upload unavailable')
                return self.result(row)

    def get(self, token, identifier):
        with self.upload.access.connection_factory() as db:
            access=self.service(db)
            with access._transaction(): return self.result(self.row(db,token,identifier,access))

    @contextmanager
    def lock(self, token, identifier):
        self.get(token,identifier)  # Authenticate and bind account before any filesystem IO.
        root=self.upload.incoming_root / '.transfers'
        root.mkdir(parents=True,exist_ok=True)
        if root.resolve()!=root: raise TransportError(503,'Upload storage unavailable')
        path=root/(identifier+'.lock')
        fd=os.open(path,os.O_RDWR|os.O_CREAT|getattr(os,'O_NOFOLLOW',0),0o600)
        locked=False
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode) or path.resolve()!=path: raise OSError('Invalid lock')
            if _is_windows():
                import msvcrt
                try:
                    _acquire_windows_byte_lock(fd, msvcrt)
                except BlockingIOError:
                    raise TransportError(429,'Upload busy') from None
            else:
                import fcntl
                try:
                    fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
                except BlockingIOError:
                    raise TransportError(429,'Upload busy') from None
            locked=True
            yield root/(identifier+'.part')
        finally:
            try:
                if locked:
                    if _is_windows():
                        os.lseek(fd,0,0);msvcrt.locking(fd,msvcrt.LK_UNLCK,1)
                    else: fcntl.flock(fd,fcntl.LOCK_UN)
            finally:
                os.close(fd)

    @contextmanager
    def part(self,path):
        fd=os.open(path,os.O_RDWR|os.O_CREAT|getattr(os,'O_NOFOLLOW',0),0o600)
        with os.fdopen(fd,'r+b') as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode) or path.resolve()!=path: raise OSError('Invalid part')
            yield stream

    def append(self,token,identifier,offset,data,digest):
        if type(offset) is not int or offset<0 or not isinstance(data,bytes) or not 0<len(data)<=CHUNK_BYTES:
            raise TransportError(400,'Invalid chunk')
        if not isinstance(digest,str) or not HEX64.fullmatch(digest) or hashlib.sha256(data).hexdigest()!=digest:
            raise TransportError(422,'Chunk checksum mismatch')
        with self.lock(token,identifier) as path:
            with self.upload.access.connection_factory() as db:
                access=self.service(db)
                with access._transaction(write=True):
                    row=self.row(db,token,identifier,access)
                    if row['state']!='uploading' or offset!=row['offset']: raise TransportError(409,'Refresh upload offset')
                    if row['destination_library_id'] is not None:
                        access._member(token,row['destination_library_id'])
                    if offset+len(data)>row['bytes']: raise TransportError(413,'Chunk exceeds declared size')
                    with self.part(path) as stream:
                        if os.fstat(stream.fileno()).st_size<offset: raise TransportError(409,'Upload storage changed')
                        stream.truncate(offset);stream.seek(offset);stream.write(data);stream.flush();os.fsync(stream.fileno())
                    # Session and membership checked again at the commit boundary.
                    self.row(db,token,identifier,access)
                    db.execute('UPDATE access_upload_transfers SET offset=? WHERE id=?',(offset+len(data),identifier))
                    row['offset']=offset+len(data)
                    return self.result(row)

    def cancel(self,token,identifier):
        with self.lock(token,identifier) as path:
            with self.upload.access.connection_factory() as db:
                access=self.service(db)
                with access._transaction(write=True):
                    row=self.row(db,token,identifier,access)
                    if row['state']=='complete': raise TransportError(409,'Upload already received')
                    db.execute("UPDATE access_upload_transfers SET state='cancelled' WHERE id=?",(identifier,))
                    row['state']='cancelled'
            # Only this transfer's staged data; a crash here leaves removable scratch.
            if path.exists():
                if path.resolve()!=path or not stat.S_ISREG(path.lstat().st_mode): raise OSError('Invalid part')
                path.unlink()
            return self.result(row)

    def complete(self, token, identifier, *, review_library_id=None):
        def check_destination(row):
            if review_library_id is not None and (
                    type(review_library_id) is not str or not review_library_id
                    or row['destination_library_id'] != review_library_id):
                raise TransportError(409, 'Upload destination changed')

        with self.lock(token,identifier) as path:
            with self.upload.access.connection_factory() as db:
                access=self.service(db)
                with access._transaction():
                    row=self.row(db,token,identifier,access)
                    check_destination(row)
                    if row['state'] != 'complete' and row['destination_library_id'] is not None:
                        access._member(token,row['destination_library_id'])
            if row['state']=='complete': return self.completed_result(token,row)
            if row['state']!='uploading' or row['offset']!=row['bytes']: raise TransportError(409,'Upload incomplete')
            with self.part(path) as stream:
                pin=_identity(os.fstat(stream.fileno()))
                if pin[2]!=row['bytes']: raise TransportError(409,'Upload storage changed')
                if file_digest(stream)!=row['sha256']: raise TransportError(422,'File checksum mismatch')
                mime,suffix,shape=media_header(stream,row['bytes'],row['kind'],upload=self.upload)
                if _identity(os.fstat(stream.fileno()))!=pin: raise TransportError(409,'Upload storage changed')
            with self.upload.access.connection_factory() as db:
                access=self.service(db)
                with access._transaction(write=True):
                    row=self.row(db,token,identifier,access)
                    check_destination(row)
                    if row['destination_library_id'] is not None:
                        access._member(token,row['destination_library_id'])
                    from .service import incoming_label
                    session=access._session(token);label=incoming_label(session['display_name'],session['account_id'])
                    existing=access._incoming_upload(token,row['sha256'],row['destination_library_id'])
                    newly_recorded = existing is None
                    if existing:
                        if existing['bytes']!=row['bytes'] or existing['mime']!=mime: raise TransportError(409,'Upload changed')
                        asset=existing['asset_id']
                    else:
                        target=self.upload.incoming_root/label/row['batch']/(row['sha256']+suffix)
                        target.parent.mkdir(parents=True,exist_ok=True)
                        if target.parent.resolve()!=target.parent or _identity(path.lstat())!=pin: raise OSError('Upload storage changed')
                        try: os.link(path,target)
                        except FileExistsError:
                            # A prior crashed completion may have published the same complete
                            # inode. Never overwrite or silently trust another file.
                            if (target.lstat().st_dev,target.lstat().st_ino)!=(pin[0],pin[1]): raise TransportError(409,'Upload storage needs review')
                        receipt=access._record_upload_in_transaction(token,label,row['batch'],target,row['filename'],row['sha256'],row['bytes'],mime,shape,row['destination_library_id'])
                        asset=int(receipt['asset_id'])
                    db.execute("UPDATE access_upload_transfers SET state='complete',asset_id=? WHERE id=?",(asset,identifier))
                    row.update(state='complete',asset_id=asset)
            # A hardlink was published (or account-private content reused). Never remove it.
            path.unlink()
            if (newly_recorded and review_library_id is None and row['destination_library_id'] is not None
                    and self.on_received is not None):
                self.on_received(token,row['destination_library_id'],asset)
            return self.completed_result(token,row)
