"""Opt-in, private playback registrations for approved member videos.

The offline catalogue stays pinned. A separate directory per library contains
immutable one-item PreparedVideos indexes, and a single atomic registry. Only
the worker writes it. Reopening a registration requires both the database's
signature and the current upload mapping. No encoding on any request path.
"""
from __future__ import annotations

import hmac
import json
import os
from pathlib import Path
import stat
import threading

from ..home_catalog import identity
from ..home_feed import bounded_read, direct_path, Refused, unique
from .prepared_video import PreparedVideos, direct
from .provisioning import _library
from .service import AccessService
from .transport import TransportError

MAX_REGISTRY = 16 * 1024**2
# A registered copy remains scoped to its original, unambiguous approval.
# The worker separately checks the latest released probe at publication.
# Playback must not scan historical jobs for each notification or byte range.
APPROVED = """
  FROM access_uploads u
  JOIN assets a ON a.id=u.asset_id
  JOIN access_asset_libraries m ON m.asset_id=u.asset_id
  JOIN access_libraries l ON l.id=m.library_id AND l.state='active'
 WHERE u.state='assigned' AND u.approval_mode IN ('manual','automatic')
   AND u.destination_library_id=:library AND m.library_id=:library
   AND a.status='active' AND a.mime IN ('video/mp4','video/quicktime')
   AND a.hash_sha256=u.sha256 AND a.file_size=u.bytes
   AND typeof(u.bytes)='integer' AND u.bytes BETWEEN 1 AND 17179869184
   AND (SELECT count(*) FROM access_asset_libraries WHERE asset_id=a.id)=1
"""


def _mac(db, library, raw):
    secret, = db.execute('SELECT secret FROM access_admission_key WHERE id=1').fetchone()
    return hmac.digest(secret, b'PhotoHouse upload playback v1\0' + library.encode('ascii') + b'\0' + raw, 'sha256')


def _directory(path):
    direct(direct_path(path))
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400
            or (os.name != 'nt' and (info.st_uid != os.geteuid() or info.st_mode & 0o077))):
        raise ValueError('Private playback directory required')
    return info.st_dev, info.st_ino


class UploadPlayback:
    def __init__(self, root: Path, library: str):
        self.library = _library(library)
        self.root = root
        self._pin = _directory(root)
        self._slots = threading.BoundedSemaphore(4)

    def check(self, *other_paths):
        if _directory(self.root) != self._pin:
            raise ValueError('Playback directory changed')
        for path in other_paths:
            if path is not None:
                other = path.resolve()
                if other.is_relative_to(self.root) or self.root.is_relative_to(other):
                    raise ValueError('Playback directory must be separate')

    def load(self, db):
        self.check()
        path = self.root / 'registrations'
        try:
            path.lstat()
        except FileNotFoundError:
            return {}
        try:
            signed = bounded_read(path, MAX_REGISTRY)
            raw = signed[32:]
            if not hmac.compare_digest(signed[:32], _mac(db, self.library, raw)):
                raise ValueError()
            rows = json.loads(raw, object_pairs_hook=unique)
            if not isinstance(rows, dict):
                raise ValueError()
            return rows
        except (ValueError, Refused, OSError, RecursionError):
            raise TransportError(503, 'Playback registrations unavailable') from None

    def signed(self, db, rows):
        raw = json.dumps(rows, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
        if len(raw) + 32 > MAX_REGISTRY:
            raise ValueError('Registration budget reached')
        return _mac(db, self.library, raw) + raw

    def registered_ids(self, db, library):
        if library != self.library:
            return []
        rows = self.load(db)
        ready = [int(key) for key, row in rows.items() if row['state'] == 'ready']
        if not ready:
            return []
        # Like the pinned gallery, this is a catalogue filter. Actual playback
        # independently checks the original and the prepared bytes.
        return [aid for aid, uid, sha in db.execute(
            'SELECT a.id,u.id,u.sha256' + APPROVED +
            ' AND a.id IN (SELECT value FROM json_each(:ids))',
            {'library': library, 'ids': json.dumps(ready)})
            if (uid, sha) == (rows[str(aid)]['receipt'], rows[str(aid)]['source'])]

    def stopped_for_uploader(self, access, token, library, assets):
        """Read the signed terminal state for this uploader's current approvals."""
        if library != self.library or not assets:
            return set()
        with access.connection_factory() as db:
            service = AccessService(db, clock=access.clock)
            with service._transaction():
                member = service._require(token, library, 'library.read')
                receipts = db.execute('SELECT a.id,u.id,u.sha256' + APPROVED + '''
                    AND u.account_id=:account AND a.id IN (SELECT value FROM json_each(:ids))''',
                    dict(library=library, account=member['account_id'], ids=json.dumps(assets))).fetchall()
                if not receipts:
                    return set()
                rows = self.load(db)
                stopped = set()
                for aid, receipt, source in receipts:
                    row = rows.get(str(aid))
                    if (isinstance(row, dict) and row.get('state') == 'failed'
                            and (row.get('receipt'), row.get('source')) == (receipt, source)):
                        stopped.add((aid, receipt, source))
                return stopped

    def verified(self, row, aid, source_pin, slots=None):
        if len(row['directory']) != 32 or any(c not in '0123456789abcdef' for c in row['directory']):
            raise TransportError(409, 'Prepared media changed')
        directory = direct(self.root / row['directory'])
        provider = PreparedVideos(directory / 'index.json', row['index'], directory / 'media')
        if (list(provider.entries) != [aid] or provider.entries[aid]['directory'] != 'clip' or
                tuple(provider.entries[aid]['source_identity']) != source_pin or
                identity(provider.root / 'clip' / 'video.mp4') != tuple(row['output_pin'])):
            raise TransportError(409, 'Prepared media changed')
        # A new index object must not grant another four playback slots.
        provider.slots = slots if slots is not None else self._slots
        return provider

    def resolve(self, access, token, library, aid, source_pin, slots):
        if library != self.library:
            return None
        with access.connection_factory() as db:
            service = AccessService(db, clock=access.clock)
            with service._transaction():
                service._require(token, library, 'library.read')
                receipt = db.execute('SELECT u.id,u.sha256' + APPROVED + ' AND a.id=:aid',
                                     {'aid': aid, 'library': library}).fetchone()
                if not receipt:
                    return None
                row = self.load(db).get(str(aid))
                if (not row or row['state'] != 'ready'
                        or tuple(receipt) != (row['receipt'], row['source'])):
                    return None
        return self.verified(row, aid, source_pin, slots)
