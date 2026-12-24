"""Shared account router for web and native clients in the closed application.

No settings/database factory, app construction, startup, providers or model imports.
Integration must explicitly supply app.state.access_runtime.
This router alone provides no protection to routes outside it.
"""
from dataclasses import dataclass, replace
import hashlib
import hmac
import json
import sqlite3
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool

from .admission import Admission, AdmissionDenied
from .credentials import session_digest
from .service import AccessDenied, AccessService, Conflict, INVITATION_ROLES

COOKIE = '__Host-ph_session'
MAX_BODY = 2048
PRIVACY_HEADERS = {'Cache-Control': 'no-store', 'Pragma': 'no-cache',
                   'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
                   'Cross-Origin-Resource-Policy': 'same-origin'}


@dataclass(frozen=True)
class AccessRuntime:
    """Explicit integration contract. Factory yields/closes a fresh connection.

    The connection is to PhotoHouse's existing SQLite DB, foreign_keys=ON, no
    pending transaction, no schema fallback. Open it inside the worker thread.
    web_origin is reviewed configuration, never derived from request headers.
    """
    connection_factory: object
    web_origin: str
    clock: object = time.time
    memory_groups_enabled: bool = False

    def __post_init__(self):
        if type(self.memory_groups_enabled) is not bool:
            raise ValueError('Explicit memory group opt-in required')
        parsed = urlsplit(self.web_origin)
        if (parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password
                or parsed.path or parsed.query or parsed.fragment or not callable(self.connection_factory)):
            raise ValueError('Explicit HTTPS web origin and connection factory required')

    def call(self, action, *args, source=None, **kwargs):
        # Opening/closing the connection and all SQL/KDF work happen on one thread.
        with self.connection_factory() as connection:
            service = AccessService(connection, clock=self.clock,
                                    memory_groups_enabled=self.memory_groups_enabled)
            if action in {'login', 'register'}:
                with Admission(service).attempt(source, args[0]):
                    return getattr(service, action)(*args, **kwargs)
            if action not in {'profile', 'logout', 'accept_invitation', 'invite', 'cancel_invitation',
                              'cancel_pending_invitations', 'list_memberships', 'revoke_membership'}:
                raise AccessDenied('Access denied')
            return getattr(service, action)(*args, **kwargs)


TRANSPORT_ERROR_CODES = {'memory_conversation_full': 429}


class TransportError(Exception):
    def __init__(self, status, message, *, code=None):
        if code is not None and (type(status) is not int or type(code) is not str or
                                 TRANSPORT_ERROR_CODES.get(code) != status):
            raise ValueError('invalid_transport_error_code')
        self.status, self.message, self.code = status, message, code


def _single(request, name):
    values = request.headers.getlist(name)
    if len(values) > 1:
        raise TransportError(400, 'Invalid request')
    return values[0] if values else None


def _runtime(request, *, allow_query=False):
    query = request.scope.get('query_string', b'')
    if (query and not allow_query) or len(query) > 1024:
        raise TransportError(400, 'Invalid request')
    runtime = getattr(request.app.state, 'access_runtime', None)
    if not isinstance(runtime, AccessRuntime):
        raise TransportError(503, 'Access unavailable')
    if (request.url.scheme != 'https'
            or _single(request, 'host') != urlsplit(runtime.web_origin).netloc):
        raise TransportError(400, 'Invalid request')
    origin = _single(request, 'origin')
    if origin is not None and origin != runtime.web_origin:
        raise TransportError(403, 'Access denied')
    if _single(request, 'sec-fetch-site') not in (None, 'same-origin', 'none'):
        raise TransportError(403, 'Access denied')
    # No query strings on account endpoints: no tokens, passwords or phone labels
    # in URLs, and no ignored credential/redirect parameters.
    return runtime


def _memory_runtime(request, *, allow_query=False):
    """Apply this app's memory-group opt-in to a request-local runtime copy."""
    runtime = _runtime(request, allow_query=allow_query)
    return replace(runtime, memory_groups_enabled=request.app.state.memory_groups_enabled)


def _cookie(request):
    # Reject duplicate/malformed security cookies instead of first/last-wins parsing.
    values = []
    for header in request.headers.getlist('cookie'):
        for item in header.split(';'):
            name, separator, value = item.strip().partition('=')
            if name == COOKIE:
                if not separator:
                    raise TransportError(401, 'Access denied')
                values.append(value)
    if len(values) > 1:
        raise TransportError(401, 'Access denied')
    return values[0] if values else None


def csrf_token(token):
    return hmac.new(token.encode('ascii'), b'PhotoHouse web CSRF v1', hashlib.sha256).hexdigest()


def credentials_from_request(request, *, allow_query=False):
    """Parse transport credentials, NOT an authorization grant. Always call policy."""
    runtime = _runtime(request, allow_query=allow_query)
    authorization, cookie = _single(request, 'authorization'), _cookie(request)
    if authorization is not None and cookie is not None:
        raise TransportError(401, 'Access denied')
    if authorization is not None:
        if _single(request, 'origin') is not None or not authorization.startswith('Bearer '):
            raise TransportError(401, 'Access denied')
        token, mode = authorization[7:], 'native'
    elif cookie is not None:
        # Browser cookies require a positive same-origin signal. Missing Fetch
        # Metadata is not permission for sibling-site image embedding. Native
        # clients use their explicit bearer transport and do not need this signal.
        if (_single(request, 'sec-fetch-site') != 'same-origin'
                and _single(request, 'origin') != runtime.web_origin):
            raise TransportError(403, 'Access denied')
        token, mode = cookie, 'web'
    else:
        raise TransportError(401, 'Access denied')
    try:
        session_digest(token)
    except ValueError:
        raise TransportError(401, 'Access denied') from None
    if mode == 'web' and request.method not in {'GET', 'HEAD'}:
        supplied = _single(request, 'x-csrf-token') or ''
        if (_single(request, 'origin') != runtime.web_origin or not supplied.isascii()
                or not hmac.compare_digest(supplied, csrf_token(token))):
            raise TransportError(403, 'Access denied')
    return token, mode


async def _body(request, fields, *, max_body=MAX_BODY, optional_fields=()):
    if _single(request, 'content-encoding') is not None:
        raise TransportError(400, 'Invalid request')
    if (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'application/json':
        raise TransportError(400, 'Invalid request')
    length = _single(request, 'content-length')
    if length is not None and (not length.isascii() or not length.isdecimal() or int(length) > max_body):
        raise TransportError(413, 'Request too large')
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > max_body:
            raise TransportError(413, 'Request too large')
        raw.extend(chunk)
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('Duplicate field')
            result[key] = value
        return result
    try:
        body = json.loads(raw, object_pairs_hook=unique)
        required, optional = set(fields), set(optional_fields)
        if (not isinstance(body, dict) or not required <= set(body)
                or not set(body) - required <= optional):
            raise ValueError('Invalid fields')
        if any(not isinstance(value, str) for value in body.values()):
            raise ValueError('Invalid value')
        # Reject surrogate code points before KDF/SQL encoding, without echoing input.
        for value in body.values():
            value.encode('utf-8')
        return body
    except (ValueError, UnicodeError, RecursionError):
        raise TransportError(400, 'Invalid request') from None


class AccessRoute(APIRoute):
    allow_query = False

    def get_route_handler(self):
        handler = super().get_route_handler()
        async def guarded(request):
            try:
                _runtime(request, allow_query=self.allow_query)
                response = await handler(request)
            except TransportError as exc:
                body = {'detail': exc.message}
                if exc.code is not None:
                    body['code'] = exc.code
                response = JSONResponse(body, status_code=exc.status)
            except AdmissionDenied:
                response = JSONResponse({'detail': 'Try again later'}, status_code=429,
                                        headers={'Retry-After': str(Admission.WINDOW_SECONDS)})
            except (AccessDenied, ValueError):
                response = JSONResponse({'detail': 'Access denied'}, status_code=401)
            except Conflict:
                response = JSONResponse({'detail': 'Refresh account state'}, status_code=409)
            except sqlite3.Error:
                response = JSONResponse({'detail': 'Access unavailable'}, status_code=503)
            except Exception:
                # Do not delegate connection/provider errors containing private
                # parameters to main.py's legacy str(exception) response handler.
                response = JSONResponse({'detail': 'Access unavailable'}, status_code=503)
            if response.status_code == 401 and request.url.path == '/auth/session':
                # A stale HttpOnly cookie must not trap the browser in a failed
                # session/login loop. Clearing it grants no new access.
                response.delete_cookie(COOKIE, path='/', secure=True, httponly=True, samesite='strict')
            for key, value in PRIVACY_HEADERS.items():
                response.headers[key] = value
            return response
        return guarded


router = APIRouter(route_class=AccessRoute)


async def _sign_in(request, registration=False):
    runtime = _runtime(request)
    if _single(request, 'authorization') is not None or _cookie(request) is not None:
        raise TransportError(401, 'Access denied')
    fields = {'phone', 'password', 'transport'} | ({'code', 'name'} if registration else set())
    body = await _body(request, fields)
    mode = body['transport']
    origin = _single(request, 'origin')
    if mode not in {'web', 'native'} or (mode == 'web' and origin != runtime.web_origin) or (mode == 'native' and origin is not None):
        raise TransportError(403, 'Access denied')
    if request.client is None:
        raise TransportError(503, 'Access unavailable')
    args = [body['phone'], body['password']] + ([body['code'], body['name']] if registration else [])
    token = await run_in_threadpool(runtime.call, 'register' if registration else 'login',
                                   *args, source=request.client.host)
    result = {'expires_in': AccessService.SESSION_SECONDS}
    if mode == 'native':
        result.update(access_token=token, token_type='Bearer')
    else:
        result['csrf_token'] = csrf_token(token)
    response = JSONResponse(result, status_code=201 if registration else 200)
    if mode == 'web':
        response.set_cookie(COOKIE, token, max_age=AccessService.SESSION_SECONDS,
                            path='/', secure=True, httponly=True, samesite='strict')
    return response


@router.post('/auth/login')
async def login(request: Request):
    return await _sign_in(request)


@router.post('/auth/register')
async def register(request: Request):
    return await _sign_in(request, registration=True)


@router.get('/auth/session')
async def session(request: Request):
    token, mode = credentials_from_request(request)
    view = _single(request, 'x-photohouse-session-view')
    if view is not None and (view != 'navigation' or mode != 'web'):
        raise TransportError(400, 'Invalid request')
    runtime = _runtime(request)
    result = await run_in_threadpool(runtime.call, 'profile', token)
    if mode == 'web':
        if view == 'navigation':
            from .library_organization import LibraryOrganization
            try:
                result['navigation_catalogue'] = await run_in_threadpool(
                    LibraryOrganization(runtime).catalogue, token, False)
            except sqlite3.Error:
                result['navigation_catalogue'] = None
            except TransportError as exc:
                if exc.status != 503:
                    raise
                result['navigation_catalogue'] = None
        result['csrf_token'] = csrf_token(token)
        return JSONResponse(result, headers={'X-PhotoHouse-Pending-Invite-Cancel': '1'})
    return JSONResponse(result)


@router.post('/auth/logout')
async def logout(request: Request):
    token, mode = credentials_from_request(request)
    # Idempotent revocation, including expired sessions. CSRF still required for web.
    runtime = _runtime(request)
    lifecycle = getattr(request.app.state, 'selected_story_lifecycle', None)
    if lifecycle is None:
        await run_in_threadpool(runtime.call, 'logout', token)
    else:
        await lifecycle.access_change('logout', token)
    response = JSONResponse({'ok': True})
    if mode == 'web':
        response.delete_cookie(COOKIE, path='/', secure=True, httponly=True, samesite='strict')
    return response


@router.post('/auth/invitations/accept')
async def accept_invitation(request: Request):
    token, mode = credentials_from_request(request)
    view = _single(request, 'x-photohouse-invitation-view')
    if view is not None and (view != 'joined-library' or mode != 'web'):
        raise TransportError(400, 'Invalid request')
    body = await _body(request, {'code'})
    library_id = await run_in_threadpool(_runtime(request).call, 'accept_invitation', token, body['code'])
    result = {'ok': True}
    if view == 'joined-library':
        result['library_id'] = library_id
    return JSONResponse(result)


@router.post('/libraries/{library_id}/invitations')
async def invite(library_id: str, request: Request):
    token, _ = credentials_from_request(request)
    body = await _body(request, {'phone'}, optional_fields={'role'})
    role = body.get('role', 'viewer')
    if role not in INVITATION_ROLES:
        raise TransportError(400, 'Invalid request')
    code = await run_in_threadpool(_runtime(request).call, 'invite', token, library_id, body['phone'], role=role)
    return JSONResponse({'code': code, 'expires_in': 86400}, status_code=201)


@router.post('/libraries/{library_id}/invitations/cancel')
async def cancel_invitation(library_id: str, request: Request):
    token, _ = credentials_from_request(request)
    body = await _body(request, set(), optional_fields={'code', 'phone'})
    if set(body) == {'code'}:
        action, target = 'cancel_invitation', body['code']
    elif set(body) == {'phone'}:
        action, target = 'cancel_pending_invitations', body['phone']
    else:
        raise TransportError(400, 'Invalid request')
    await run_in_threadpool(_runtime(request).call, action, token, library_id, target)
    return JSONResponse({'ok': True})
