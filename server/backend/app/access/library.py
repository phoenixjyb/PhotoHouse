"""Bounded library reads through the same current account/membership policy.

Only migrated metadata and explicit asset mappings are read. No ORM/configuration,
media bytes, vector index, model or processing side effects are imported.
Optional prepared browsing reads only the pinned catalog identity after authorization.
"""
from datetime import date
from urllib.parse import urlencode
import json

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .service import AccessDenied, AccessService
from .transport import AccessRoute, TransportError, _runtime, credentials_from_request
from .date_hints import date_hint
from .photo_stacks import build_photo_stacks


class LibraryRoute(AccessRoute):
    allow_query = True


router = APIRouter(route_class=LibraryRoute)
SOURCE = ''' FROM assets a JOIN access_asset_libraries scope ON scope.asset_id=a.id
    WHERE scope.library_id=? AND (a.status IS NULL OR a.status='active')'''
FIELDS = 'a.id,a.mime,a.width,a.height,a.duration_sec,a.taken_at'
HINT_FIELDS = FIELDS + ''',a.path,
    (SELECT u.created_at FROM access_uploads u WHERE u.asset_id=a.id LIMIT 1)'''
# An undated member upload belongs near the time it arrived, not after every
# dated photo in a large library. Keep capture metadata unchanged and prefer it
# whenever present. Unregistered undated assets retain their existing ordering.
GALLERY_ORDER = ''' ORDER BY COALESCE(a.taken_at,
    (SELECT datetime(u.created_at,'unixepoch') FROM access_uploads u
     WHERE u.asset_id=a.id)) DESC,a.id DESC'''
# Compare the civil day recorded on the asset, even when the timestamp has an
# offset. Filename and receipt hints cannot stand in for a capture date.
ANNIVERSARY_FILTER = ''' AND a.taken_at >= '0001-01-01' AND a.taken_at < ?
    AND substr(a.taken_at,6,5) = ?
    AND date(substr(a.taken_at,1,10),'+0 days') = substr(a.taken_at,1,10)
    AND substr(a.taken_at,11,1) IN ('',' ','T') AND datetime(a.taken_at) IS NOT NULL
    AND (a.mime GLOB 'image/*' OR a.mime GLOB 'video/*')'''
# Shared mobile response budget, measured with the actual JSON wire serializer.
CAPTION_RESPONSE_BYTES = 512 * 1024


def _asset(row, library_id, *, hints=False):
    return _asset_projection(row, urlencode({'library': library_id}), hints=hints)


def _asset_projection(row, library_query, *, hints=False):
    asset_id, mime, width, height, duration, taken_at = row[:6]
    result = {'id': str(asset_id), 'kind': 'video' if (mime or '').startswith('video/') else
            'image' if (mime or '').startswith('image/') else 'other',
            'width': width, 'height': height, 'duration_sec': duration, 'taken_at': taken_at,
            'thumbnail_url': f'/assets/{asset_id}/thumbnail?' + library_query}
    if hints:
        result['date_hint'] = date_hint(row[6], taken_at, row[7])
    return result


class LibraryReads:
    def __init__(self, service, prepared=None, upload_playback=None):
        self.access = service
        self.prepared = prepared
        self.upload_playback = upload_playback

    def gallery(self, token, library_id, *, page=1, page_size=50, media='all', date_hints=False,
                photo_stacks=False, anniversary=None):
        if type(page) is not int or not 1 <= page <= 100000 or type(page_size) is not int or not 1 <= page_size <= 100:
            raise ValueError('Invalid pagination')
        if type(media) is not str or media not in {'all', 'image', 'video', 'prepared_video'}:
            raise ValueError('Invalid media')
        if type(photo_stacks) is not bool:
            raise ValueError('Invalid photo stack option')
        if anniversary is not None and type(anniversary) is not date:
            raise ValueError('Invalid anniversary day')
        with self.access._transaction():
            member = self.access._require(token, library_id, 'library.read')
            db = self.access.db
            media_sql = '' if media == 'all' else ' AND a.mime GLOB ?'
            media_arg = () if media == 'all' else (('video' if media == 'prepared_video' else media) + '/*',)
            if media == 'prepared_video':
                # Resolve availability only after current library authorization.
                # This is a pinned preparation catalog, not a playback guarantee:
                # opening media still checks source identity, bytes and access.
                from .prepared_video import PreparedVideos
                ids = set()
                if isinstance(self.prepared, PreparedVideos):
                    self.prepared.current()
                    ids.update(self.prepared.entries)
                elif self.prepared is not None or self.upload_playback is None or self.upload_playback.library != library_id:
                    raise TransportError(503, 'Prepared playback unavailable')
                if self.upload_playback is not None:
                    ids.update(self.upload_playback.registered_ids(db, library_id))
                media_sql += ' AND a.id IN (SELECT value FROM json_each(?))'
                media_arg += (json.dumps(sorted(ids)),)
            order = GALLERY_ORDER
            if anniversary is not None:
                media_sql += ANNIVERSARY_FILTER
                media_arg += (anniversary.replace(month=1, day=1).isoformat(), anniversary.isoformat()[5:])
                order = ' ORDER BY a.taken_at DESC,a.id DESC'
            total = db.execute('SELECT count(*)' + SOURCE + media_sql,
                               (library_id,) + media_arg).fetchone()[0]
            projection = HINT_FIELDS if date_hints else FIELDS
            if photo_stacks:
                # Keep stack evidence in this authorized page snapshot. These
                # fields are internal inputs to the projection, never returned.
                projection += ''',a.perceptual_hash,
                    (SELECT u.account_id FROM access_uploads u WHERE u.asset_id=a.id LIMIT 1),
                    (SELECT u.batch FROM access_uploads u WHERE u.asset_id=a.id LIMIT 1)'''
            rows = db.execute('SELECT ' + projection + SOURCE +
                media_sql + order + ' LIMIT ? OFFSET ?',
                (library_id,) + media_arg + (page_size, (page - 1) * page_size)).fetchall()
            if media == 'prepared_video' and self.prepared is not None:
                self.prepared.current()
            result = {'library_id': library_id, 'page': page, 'page_size': page_size,
                    'total': total, 'originals_allowed': bool(member['originals']),
                    'items': [_asset(row, library_id, hints=date_hints) for row in rows]}
            if photo_stacks:
                result['photo_stacks'] = build_photo_stacks(rows, hints=date_hints)
            return result

    def detail(self, token, library_id, asset_id, *, date_hints=False, upload_notes=False):
        with self.access._transaction():
            member = self.access._require(token, library_id, 'library.read')
            row = self.access.db.execute('SELECT ' + (HINT_FIELDS if date_hints else FIELDS) + SOURCE + ' AND a.id=?',
                                         (library_id, asset_id)).fetchone()
            if row is None:
                raise AccessDenied('Access denied')
            asset = _asset(row, library_id, hints=date_hints)
            if upload_notes:
                # Only the opted-in WebUI needs this hint. Keep the pinned
                # native detail response unchanged and reveal no uploader,
                # batch or previous destination for a moved asset.
                notes = self.access.db.execute('''SELECT 1 FROM access_uploads
                    WHERE asset_id=? AND destination_library_id=? AND state='assigned' LIMIT 1''',
                    (asset_id, library_id)).fetchone()
                asset['upload_notes_available'] = notes is not None
            return {'library_id': library_id, 'originals_allowed': bool(member['originals']),
                    'asset': asset}

    def captions(self, token, library_id, asset_id):
        with self.access._transaction():
            self.access._require(token, library_id, 'library.read')
            if self.access.db.execute('SELECT a.id' + SOURCE + ' AND a.id=?',
                                      (library_id, asset_id)).fetchone() is None:
                raise AccessDenied('Access denied')
            # Parent approval above and child join below share one SQLite snapshot.
            # Bound both row count and text; no model/debug/path metadata is returned.
            rows = self.access.db.execute('''SELECT c.id,substr(c.text,1,8192),length(c.text),
                c.user_edited,c.created_at,c.updated_at FROM captions c
                JOIN assets a ON a.id=c.asset_id
                JOIN access_asset_libraries scope ON scope.asset_id=a.id
                WHERE scope.library_id=? AND a.id=? AND (a.status IS NULL OR a.status='active')
                AND c.superseded=0 ORDER BY c.user_edited DESC,c.id DESC LIMIT 21''',
                (library_id, asset_id)).fetchall()
            result = {'library_id': library_id, 'asset_id': str(asset_id),
                      'has_more': bool(rows), 'items': []}
            for r in rows[:20]:
                result['items'].append({'id': str(r[0]), 'text': r[1], 'truncated': r[2] > 8192,
                    'user_edited': bool(r[3]), 'created_at': r[4], 'updated_at': r[5]})
                result['has_more'] = len(rows) > len(result['items'])
                # UTF-8 and JSON escaping can exceed a character-count budget.
                # Keep an ordered prefix of whole rows. Text truncation retains
                # its existing meaning; has_more also reports omitted rows.
                if len(JSONResponse(result).body) > CAPTION_RESPONSE_BYTES:
                    result['items'].pop()
                    result['has_more'] = True
                    break
            return result


def _read(runtime, action, *args, prepared=None, upload_playback=None, **kwargs):
    if action not in {'gallery', 'detail', 'captions'}:
        raise AccessDenied('Access denied')
    with runtime.connection_factory() as connection:
        reads = LibraryReads(AccessService(connection, clock=runtime.clock), prepared, upload_playback)
        return getattr(reads, action)(*args, **kwargs)


def _query(request, allowed):
    if len(request.scope.get('query_string', b'')) > 1024:
        raise TransportError(400, 'Invalid request')
    pairs = list(request.query_params.multi_items())
    if len(pairs) != len(dict(pairs)) or set(dict(pairs)) - allowed:
        raise TransportError(400, 'Invalid request')
    query = dict(pairs)
    library = query.get('library', '')
    if not library or len(library) > 128 or any(ord(c) < 32 for c in library):
        raise TransportError(400, 'Invalid request')
    return query


def _integer(value, maximum):
    if not value.isascii() or not value.isdecimal() or len(value) > 19 or not 1 <= int(value) <= maximum:
        raise TransportError(400, 'Invalid request')
    return int(value)


@router.get('/assets')
async def gallery(request: Request):
    token, _ = credentials_from_request(request, allow_query=True)
    query = _query(request, {'library', 'page', 'page_size', 'media', 'date_hints', 'photo_stacks', 'anniversary'})
    if query.get('media', 'all') not in {'all', 'image', 'video', 'prepared_video'}:
        raise TransportError(400, 'Invalid request')
    if query.get('date_hints', '0') not in {'0', '1'}:
        raise TransportError(400, 'Invalid request')
    if query.get('photo_stacks', '0') not in {'0', '1'}:
        raise TransportError(400, 'Invalid request')
    anniversary = None
    if 'anniversary' in query:
        try:
            anniversary = date.fromisoformat(query['anniversary'])
        except ValueError:
            raise TransportError(400, 'Invalid request') from None
        if anniversary.isoformat() != query['anniversary']:
            raise TransportError(400, 'Invalid request')
    result = await run_in_threadpool(_read, _runtime(request, allow_query=True), 'gallery', token,
        query['library'], page=_integer(query.get('page', '1'), 100000),
        page_size=_integer(query.get('page_size', '50'), 100), media=query.get('media', 'all'),
        date_hints=query.get('date_hints') == '1',
        photo_stacks=query.get('photo_stacks') == '1', anniversary=anniversary,
        prepared=getattr(getattr(request.app.state, 'media_runtime', None), 'prepared_videos', None),
        upload_playback=getattr(getattr(request.app.state, 'media_runtime', None), 'upload_playback', None))
    return JSONResponse(result)


@router.get('/assets/detail/{asset_id}')
async def detail(asset_id: str, request: Request):
    token, _ = credentials_from_request(request, allow_query=True)
    query = _query(request, {'library', 'date_hints', 'upload_notes'})
    if query.get('date_hints', '0') not in {'0', '1'}:
        raise TransportError(400, 'Invalid request')
    if query.get('upload_notes', '0') not in {'0', '1'}:
        raise TransportError(400, 'Invalid request')
    result = await run_in_threadpool(_read, _runtime(request, allow_query=True), 'detail', token,
                                    query['library'], _integer(asset_id, 2**63-1),
                                    date_hints=query.get('date_hints') == '1',
                                    upload_notes=query.get('upload_notes') == '1')
    return JSONResponse(result)


@router.get('/assets/{asset_id}/captions')
async def captions(asset_id: str, request: Request):
    token, _ = credentials_from_request(request, allow_query=True)
    query = _query(request, {'library'})
    result = await run_in_threadpool(_read, _runtime(request, allow_query=True), 'captions', token,
                                    query['library'], _integer(asset_id, 2**63-1))
    return JSONResponse(result)
