"""Member upload transport.

The route exists whenever the app is built, but answers `503` unless an incoming root was
configured: `app.state.upload_runtime` is `None` by default, so no existing deployment changes
behaviour. The capability itself (`upload.submit`) is enforced in the service, not here, so a
direct caller of the service boundary cannot bypass it either.
"""
import asyncio
import hmac
import json
import threading

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .transport import (TransportError, _body, _runtime, _single,
                        credentials_from_request, csrf_token)
from .resumable import CHUNK_BYTES, Transfers, WEB_RECOVERY
from .upload import MAX_UPLOAD_BYTES, UploadRuntime
from .library import LibraryRoute, _integer
from .media import MediaRuntime
from .upload_preparation import UploadPreparation
from .upload_updates import upload_updates

router = APIRouter(route_class=LibraryRoute)


def runtime(request, *, allow_query=False):
    access = _runtime(request, allow_query=allow_query)
    result = getattr(request.app.state, 'upload_runtime', None)
    if not isinstance(result, UploadRuntime) or result.access is not access:
        raise TransportError(503, 'Access unavailable')
    return result


def auto_approval(request, upload):
    """Only the explicitly configured review runtime may release approved media."""
    from .upload_review import UploadReviewRuntime
    review = getattr(request.app.state, 'upload_review_runtime', None)
    return review.auto_approve if isinstance(review, UploadReviewRuntime) and review.upload is upload else None


async def payload(request):
    """Read the raw body, applying the cap while streaming and not only from the header.

    A declared `Content-Length` over the cap is refused before any body is read; a chunked body
    with no length is refused as soon as the accumulated bytes cross it. Neither path buffers an
    oversize body in order to discover that it is oversize.
    """
    if _single(request, 'content-encoding') is not None:
        raise TransportError(400, 'Invalid request')
    if (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'application/octet-stream':
        raise TransportError(400, 'Invalid request')
    declared = _single(request, 'content-length')
    if declared is not None:
        if not declared.isascii() or not declared.isdecimal():
            raise TransportError(400, 'Invalid request')
        if int(declared) > MAX_UPLOAD_BYTES:
            raise TransportError(413, 'Upload too large')
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > MAX_UPLOAD_BYTES:
            raise TransportError(413, 'Upload too large')
    return bytes(raw)


@router.post('/uploads')
async def create_upload(request: Request):
    """Accept one photo into the caller's own incoming folder, in no library.

    The batch identifier is supplied by the caller and strictly validated, so one upload session
    is one review unit and one "this batch → library X" action. The server does not invent it:
    a per-request identifier would put every photo in its own folder and destroy that grouping.
    """
    upload = runtime(request)
    token, _mode = credentials_from_request(request)
    filename = _single(request, 'x-upload-filename')
    batch = _single(request, 'x-upload-batch')
    destination = _single(request, 'x-upload-destination-library')
    if filename is None or batch is None:
        raise TransportError(400, 'Invalid request')
    data = await payload(request)
    result = await run_in_threadpool(upload.store, token, data, filename, batch, destination)
    if destination is not None:
        approved = result.get('approval_state') == 'automatic'
        callback = auto_approval(request, upload)
        if result['tasks_enqueued'] > 0 and callback is not None:
            approved = await run_in_threadpool(callback, token, destination, int(result['asset_id']))
        result.update(destination_library_id=destination,
                      approval_state=result.get('approval_state') or
                      ('automatic' if approved else 'awaiting_review'))
        if approved:
            result['library_id'] = destination
    return JSONResponse(result, status_code=201)


@router.get('/uploads')
async def own_uploads(request: Request):
    upload = runtime(request, allow_query=True)
    token, mode = credentials_from_request(request, allow_query=True)
    pairs = list(request.query_params.multi_items())
    query = dict(pairs)
    if len(pairs) != len(query):
        raise TransportError(400, 'Invalid request')
    if 'centre_for' in query:
        if query.keys() == {'centre_for', 'view'} and query['view'] == 'counts':
            # Another tab can replace a valid cookie with a different library
            # member's. Bind this summary to the session that opened Jude.
            proof = _single(request, 'x-csrf-token') or ''
            if mode != 'web' or not proof.isascii() or not hmac.compare_digest(proof, csrf_token(token)):
                raise TransportError(403, 'Access denied')
            data = await run_in_threadpool(upload.centre, token, query['centre_for'])
            return JSONResponse({key: data[key] for key in
                                 ('library_id', 'unfinished', 'awaiting_review', 'approved')})
        if len(query) != 1:
            raise TransportError(400, 'Invalid request')
        return JSONResponse(await run_in_threadpool(upload.centre, token, query['centre_for']),
                            headers={'X-PhotoHouse-Upload-Recovery': WEB_RECOVERY})
    if 'updates_for' in query:
        if query.keys() - {'updates_for', 'page', 'version'}:
            raise TransportError(400, 'Invalid request')
        page = _integer(query.get('page', '1'), 100000)
        version = _integer(query.get('version', '1'), 2)
        media = getattr(request.app.state, 'media_runtime', None)
        updates = await run_in_threadpool(upload_updates, upload, token,
                                          query['updates_for'], page, media, version=version)
        # Offer a foreground action only. An on-demand preview never turns an
        # approval into a ready notification or starts a decoder during polling.
        headers = {}
        if (version == 2 and isinstance(media, MediaRuntime) and media.on_demand_photos
                and any(item['kind'] == 'image' and item['stage'] == 'approved' for item in updates['items'])):
            headers['X-PhotoHouse-Photo-Preview'] = 'on-demand-v1'
        return JSONResponse(updates, headers=headers)
    if query.keys() - {'page', 'notes_for'}:
        raise TransportError(400, 'Invalid request')
    page = _integer(query.get('page', '1'), 100000)
    return JSONResponse(await run_in_threadpool(upload.history, token, page=page,
                                                notes_for=query.get('notes_for')))


@router.get('/upload-preparation')
async def upload_preparation(request: Request):
    upload = runtime(request, allow_query=True)
    token, _mode = credentials_from_request(request, allow_query=True)
    pairs = list(request.query_params.multi_items())
    if len(pairs) != len(dict(pairs)) or set(dict(pairs)) - {'page', 'version'}:
        raise TransportError(400, 'Invalid request')
    query = dict(pairs)
    page = _integer(query.get('page', '1'), 100000)
    version = _integer(query.get('version', '1'), 2)
    result = await run_in_threadpool(UploadPreparation(upload).page, token, page=page, version=version)
    return JSONResponse(result)

# Two bounded body/finalization slots per worker; one serialized transfer on disk.
# Idle connections do not retain a buffer beyond 4 MiB or a database writer lock.
_TRANSFER_SLOTS = threading.BoundedSemaphore(2)


async def _upload_json(request, *, utf8_only=False):
    if (_single(request, 'content-encoding') is not None
            or (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'application/json'):
        raise TransportError(400, 'Invalid request')

    async def read():
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > 4096:
                raise TransportError(413, 'Request too large')
            raw.extend(chunk)
        return raw

    def unique(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                raise ValueError('Duplicate field')
            out[key] = value
        return out

    try:
        raw = await asyncio.wait_for(read(), 30)
        body = json.loads(raw.decode('utf-8') if utf8_only else raw, object_pairs_hook=unique)
        if type(body) is not dict:
            raise ValueError()
        for value in body.values():
            if isinstance(value, str):
                value.encode('utf-8')
        return body
    except (ValueError, UnicodeError, RecursionError):
        raise TransportError(400, 'Invalid request') from None
    except TimeoutError:
        raise TransportError(408, 'Upload timed out') from None


@router.post('/uploads/story-selection')
async def upload_story_selection(request: Request):
    upload = runtime(request)
    token, _mode = credentials_from_request(request)
    body = await _upload_json(request, utf8_only=True)
    if set(body) != {'library_id', 'asset_ids'}:
        raise TransportError(400, 'Invalid request')
    result = await run_in_threadpool(upload.story_selection, token, body['library_id'], body['asset_ids'])
    return JSONResponse(result)


@router.post('/upload-sessions')
async def create_transfer(request: Request):
    transfer=Transfers(runtime(request));token,_=credentials_from_request(request)
    await run_in_threadpool(transfer.actor,token)
    if not _TRANSFER_SLOTS.acquire(blocking=False): raise TransportError(429,'Upload busy')
    try:
        body = await _upload_json(request)
        if 'continue_batch' in body:
            if set(body) != {'continue_batch','after_request'} or body['after_request'] is None:
                raise TransportError(400, 'Invalid continuation')
            result = await run_in_threadpool(transfer.create, token, body['continue_batch'],
                                             after_request=body['after_request'])
            return JSONResponse(result, status_code=201, headers={'X-PhotoHouse-Upload-Recovery': WEB_RECOVERY})
        if 'find_existing_for_resume' in body or 'resume_existing' in body:
            # None of these envelopes can fall through to create, including
            # when talking to an older server that lacks a recovery handler.
            receipt = 'resume_existing' in body
            key = 'resume_existing' if receipt else 'find_existing_for_resume'
            if set(body) != {key} and not (
                    not receipt and set(body) == {key,'same_batch'} and body['same_batch'] is True):
                raise TransportError(400, 'Invalid request')
            result = await run_in_threadpool(transfer.find_existing_for_resume, token, body[key],
                                             same_batch='same_batch' in body, receipt=receipt)
            return JSONResponse(result, headers={'X-PhotoHouse-Upload-Recovery': WEB_RECOVERY})
        if 'find_existing_for_stop' in body:
            # This envelope deliberately has none of the top-level create fields.
            # Older servers reject it, and malformed lookups never fall through.
            if set(body) != {'find_existing_for_stop'}:
                raise TransportError(400, 'Invalid request')
            result = await run_in_threadpool(transfer.find_existing_for_stop, token,
                                             body['find_existing_for_stop'])
            return JSONResponse(result)
        result = await run_in_threadpool(transfer.create, token, body)
    finally:
        _TRANSFER_SLOTS.release()
    return JSONResponse(result,status_code=201)


@router.get('/upload-sessions/{upload_id}')
async def get_transfer(upload_id: str, request: Request):
    transfer=Transfers(runtime(request));token,_=credentials_from_request(request)
    return JSONResponse(await run_in_threadpool(transfer.get,token,upload_id))


def _recovering(request):
    value = _single(request, 'x-photohouse-upload-recovery')
    if value is not None and value != WEB_RECOVERY:
        raise TransportError(400, 'Invalid recovery version')
    return value is not None


@router.put('/upload-sessions/{upload_id}')
async def append_transfer(upload_id: str, request: Request):
    transfer=Transfers(runtime(request), recovering=_recovering(request));token,_=credentials_from_request(request)
    await run_in_threadpool(transfer.get,token,upload_id)
    offset=_single(request,'upload-offset');digest=_single(request,'x-chunk-sha256')
    if offset is None or not offset.isascii() or not offset.isdecimal() or len(offset)>11 or (len(offset)>1 and offset[0]=='0'): raise TransportError(400,'Invalid offset')
    if _single(request,'content-encoding') is not None or (_single(request,'content-type') or '').split(';')[0].strip().lower()!='application/octet-stream': raise TransportError(400,'Invalid chunk')
    length=_single(request,'content-length')
    if length is not None and (not length.isascii() or not length.isdecimal() or len(length)>8 or int(length)>CHUNK_BYTES): raise TransportError(413,'Chunk too large')
    if not _TRANSFER_SLOTS.acquire(blocking=False): raise TransportError(429,'Upload busy')
    async def read():
        raw=bytearray()
        async for chunk in request.stream():
            if len(raw)+len(chunk)>CHUNK_BYTES: raise TransportError(413,'Chunk too large')
            raw.extend(chunk)
        return bytes(raw)
    try:
        try: data=await asyncio.wait_for(read(),120)
        except TimeoutError: raise TransportError(408,'Upload timed out') from None
        result=await run_in_threadpool(transfer.append,token,upload_id,int(offset),data,digest)
    finally: _TRANSFER_SLOTS.release()
    return JSONResponse(result)


@router.post('/upload-sessions/{upload_id}/complete')
async def complete_transfer(upload_id: str, request: Request):
    upload=runtime(request)
    transfer=Transfers(upload,on_received=auto_approval(request,upload),
                       recovering=_recovering(request));token,_=credentials_from_request(request)
    body = await _body(request, set(), optional_fields={'review_library_id'})
    if not _TRANSFER_SLOTS.acquire(blocking=False): raise TransportError(429,'Upload busy')
    try:
        result = await run_in_threadpool(transfer.complete, token, upload_id,
                                         review_library_id=body.get('review_library_id'))
    finally: _TRANSFER_SLOTS.release()
    return JSONResponse(result)


@router.delete('/upload-sessions/{upload_id}')
async def cancel_transfer(upload_id: str, request: Request):
    transfer=Transfers(runtime(request), recovering=_recovering(request));token,_=credentials_from_request(request)
    return JSONResponse(await run_in_threadpool(transfer.cancel,token,upload_id))
