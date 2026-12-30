"""Protected, per-account assistant history and server-owned read-only turns.

The client supplies words and a revision, never trusted context or replies.
Readback revalidates current source authorization and never replays effects.
"""
import asyncio
import json
import re
import secrets
import threading
import unicodedata
import uuid
from contextlib import ExitStack, nullcontext, suppress
from urllib.parse import parse_qsl

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool

from . import assistant as assistant_engine
from . import discovery as discovery_engine
from .assistant_journal import Journal, JournalUnavailable, JournalConflict, JournalMissing
from .assistant_saved_memory_tool import AssistantSavedMemoryTool, _language as _memory_language
from .assistant_memory_followup import (AssistantMemoryFollowupTool,
                                        parse_memory_continuation,
                                        parse_saved_memory_followup,
                                        parse_saved_memory_action,
                                        resolve_memory_question)
from .assistant_memory_discovery import AssistantMemoryDiscovery
from .assistant_query_plan import split_story_plan, story_trip_search

from .assistant_workspace_store import (AssistantWorkspaceStore, MAX_THREAD_LABEL_QUERY_BYTES, MAX_THREAD_TIMESTAMP,
    WorkspaceStoreConflict, WorkspaceStoreMissing, WorkspaceStoreUnavailable, WorkspaceThreadFull,
    _text as _workspace_text)
from .assistant_speech import (AssistantSpeechUnavailable, LocalAssistantTts,
                               valid_reply_wav)
from .assistant_reading_segments import saved_reading_segments, MAX_SEGMENTS
from .assistant_agent import AgentIdentity, AgentUnavailable
from .agent_decision import RECALL_PROFILE, validate_recall_decision
from .assistant_thread_memory import PROFILE as QUESTION_VECTOR_PROFILE, Ranking, question_day, questions_on_day
from .service import AccessDenied, AccessService
from .transport import (AccessRuntime, PRIVACY_HEADERS, TransportError, _runtime,
                        _single, credentials_from_request, _memory_runtime)

MAX_BODY = 2048
MAX_QUERY = 1024
MAX_REVISION = (1 << 63) - 2
MAX_RESPONSE_BYTES = 240 * 1024
MAX_MEMORY_READER_RESPONSE_BYTES = 1024 * 1024
MAX_MEMORY_READER_ORDINAL = 11
MAX_AGENT_DIALOGUE_PAIRS = 4
MAX_AGENT_DIALOGUE_TEXT_BYTES = 1024
MAX_AGENT_DIALOGUE_BYTES = 4096
STORY_PLAN_HEADER = 'x-photohouse-story-plan'
THREAD_MATCH_HEADER = 'X-PhotoHouse-Thread-Match'
THREAD_QUESTIONS_MATCH = 'questions-v1'
THREAD_RECALL_HEADER = 'X-PhotoHouse-Thread-Recall'
QUESTION_VECTOR_HEADER = 'X-PhotoHouse-Question-Vectors'
THREAD_COMPARE_HEADER = 'X-PhotoHouse-Thread-Compare'
THREAD_COMPARE_PROFILE = 'pair-v1'
THREAD_DAY_HEADER = 'X-PhotoHouse-Thread-Day'
THREAD_DAY_PROFILE = 'day-v1'


class WorkspaceInvalid(ValueError):
    pass


def _failure(status, code, detail):
    return JSONResponse({'error': code, 'detail': detail}, status_code=status,
                        headers=PRIVACY_HEADERS)


class WorkspaceRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def guarded(request):
            try:
                _runtime(request, allow_query=request.method == 'GET')
                version = _single(request, 'x-photohouse-search-version')
                scene_reword = _single(request, 'x-photohouse-scene-reword-version')
                if (scene_reword is not None and
                        (scene_reword != '1' or request.method != 'GET' or
                         re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+',
                                      request.url.path) is None)):
                    raise TransportError(400, 'Scene reword projection is not supported on this endpoint')
                if (version not in (None, '1', '2', '3', '4') or
                        (version in ('2', '3') and not assistant_engine._search_v2_endpoint(request)) or
                        (version == '4' and not assistant_engine._scene_endpoint(request))):
                    raise TransportError(400, 'Search version is not supported on this endpoint')
                response = await handler(request)
            except TransportError as exc:
                code = ('assistant_unavailable' if isinstance(exc, AgentUnavailable) else
                        'search_version_unsupported' if exc.status == 400 and
                        exc.message == 'Search version is not supported on this endpoint' else
                        'access_denied' if exc.status in (401, 403) else
                        'request_too_large' if exc.status == 413 else 'invalid_request')
                response = _failure(exc.status, code, exc.message)
            except AccessDenied:
                response = _failure(401, 'access_denied', 'Access denied')
            except WorkspaceInvalid:
                response = _failure(400, 'invalid_request', 'Invalid workspace request')
            except WorkspaceStoreConflict:
                response = _failure(409, 'revision_conflict', 'Refresh workspace state')
            except WorkspaceStoreMissing:
                response = _failure(404, 'workspace_unavailable', 'Workspace item unavailable')
            except WorkspaceThreadFull:
                response = _failure(429, 'assistant_thread_full', 'Start a new conversation')
            except WorkspaceStoreUnavailable:
                response = _failure(503, 'workspace_unavailable', 'Workspace unavailable')
            except (assistant_engine.AssistantChanged, discovery_engine.DiscoveryChanged):
                response = _failure(409, 'context_changed', 'Refresh assistant results')
            except (assistant_engine.AssistantInvalid, discovery_engine.DiscoveryInvalid):
                response = _failure(400, 'invalid_request', 'Invalid assistant request')
            except discovery_engine.DiscoveryBusy:
                response = _failure(429, 'assistant_busy', 'Assistant busy')
                response.headers['Retry-After'] = '2'
            except discovery_engine.DiscoveryCancelled:
                response = _failure(499, 'request_cancelled', 'Request cancelled')
            except JournalUnavailable:
                response = _failure(503, 'tracking_unavailable', 'Request tracking unavailable')
            except JournalConflict:
                response = _failure(409, 'request_conflict', 'Check the existing request')
            except JournalMissing:
                response = _failure(404, 'receipt_unavailable', 'Receipt unavailable')
            except AssistantSpeechUnavailable:
                response = _failure(503, 'speech_unavailable', 'Local speech service unavailable')
            except asyncio.CancelledError:
                raise
            except Exception:
                response = _failure(503, 'workspace_unavailable', 'Workspace unavailable')
            for key, value in PRIVACY_HEADERS.items():
                response.headers[key] = value
            return response

        return guarded


router = APIRouter(route_class=WorkspaceRoute)


class PrivateReplySpeechRoute(assistant_engine.AssistantRoute, WorkspaceRoute):
    """Compose assistant receipt finalization with workspace error mapping."""


def _workspace(request):
    store = getattr(request.app.state, 'assistant_workspace_store', None)
    if (not getattr(request.app.state, 'assistant_enabled', False) or
            not isinstance(store, AssistantWorkspaceStore) or
            not getattr(request.app.state, 'assistant_workspace_healthy', False)):
        raise WorkspaceStoreUnavailable()
    return store


def _query(request, allowed, required):
    raw = request.scope.get('query_string', b'')
    if len(raw) > MAX_QUERY:
        raise WorkspaceInvalid()
    try:
        text = raw.decode('ascii')
        if re.search(r'%(?![0-9a-fA-F]{2})', text):
            raise ValueError()
        pairs = parse_qsl(text, keep_blank_values=True, strict_parsing=True,
                          errors='strict', max_num_fields=len(allowed))
        values = dict(pairs)
        if (len(values) != len(pairs) or set(values) - set(allowed) or
                not set(required) <= set(values)):
            raise ValueError()
        return values
    except (UnicodeError, ValueError):
        raise WorkspaceInvalid() from None


def _library(value):
    if type(value) is not str:
        raise WorkspaceInvalid()
    try:
        valid_length = 1 <= len(value.encode('utf-8')) <= 128
    except UnicodeError:
        raise WorkspaceInvalid() from None
    if not valid_length or any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise WorkspaceInvalid()
    return value


def _revision(value):
    if type(value) is not int or not 0 <= value <= MAX_REVISION:
        raise WorkspaceInvalid()
    return value


def _thread_id(value):
    try:
        parsed = uuid.UUID(value)
        if parsed.version != 4 or str(parsed) != value:
            raise ValueError()
        return value
    except (ValueError, TypeError, AttributeError):
        raise WorkspaceInvalid() from None


async def _body(request, fields, *, required=None, maximum=MAX_BODY):
    if request.scope.get('query_string') or _single(request, 'content-encoding') is not None:
        raise WorkspaceInvalid()
    if (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'application/json':
        raise WorkspaceInvalid()
    length = _single(request, 'content-length')
    if length is not None and (not length.isascii() or not length.isdecimal() or int(length) > maximum):
        raise TransportError(413, 'Request too large')
    raw = bytearray()
    try:
        async with asyncio.timeout(3):
            async for chunk in request.stream():
                if len(raw) + len(chunk) > maximum:
                    raise TransportError(413, 'Request too large')
                raw.extend(chunk)
    except TimeoutError:
        raise TransportError(408, 'Request timed out') from None
    if length is not None and len(raw) != int(length):
        raise WorkspaceInvalid()

    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError()
            value[key] = item
        return value

    try:
        value = json.loads(raw.decode('utf-8'), object_pairs_hook=unique,
                           parse_constant=lambda _constant: (_ for _ in ()).throw(ValueError()))
        if (type(value) is not dict or set(value) - set(fields) or
                not set(required if required is not None else fields) <= set(value)):
            raise ValueError()
        return value
    except (UnicodeError, ValueError, RecursionError):
        raise WorkspaceInvalid() from None


async def _principal(request, library):
    access = _runtime(request, allow_query=request.method == 'GET')
    token, _mode = credentials_from_request(request, allow_query=request.method == 'GET')
    header_library = _single(request, 'x-photohouse-library-id')
    if header_library is not None and header_library != library:
        raise WorkspaceInvalid()
    return await run_in_threadpool(_authorize, access, token, library)


def _authorize(access, token, library):
    with access.connection_factory() as connection:
        return AccessService(connection, clock=access.clock).library_principal(token, library)


def _store_call(store, method, *args, **kwargs):
    return getattr(store, method)(*args, **kwargs)


async def _call(store, method, *args, **kwargs):
    return await run_in_threadpool(_store_call, store, method, *args, **kwargs)


def _safe_thread(row):
    fields = ('thread_id', 'library_id', 'created_at', 'updated_at', 'expires_at',
              'revision', 'exchange_count', 'label')
    return {key: row[key] for key in fields if key in row}


def _safe_exchange(row):
    cards = row.get('cards', [])
    by_type = {}
    for card in cards:
        kind = card.get('type') if type(card) is dict else None
        if kind not in {'media', 'album', 'story', 'memoir', 'timeline'}:
            kind = 'unavailable'
        by_type[kind] = by_type.get(kind, 0) + 1
    return {'exchange_id': row['exchange_id'], 'revision': row['revision'],
            'request_id': row['request_id'],
            'created_at': row['created_at'], 'expires_at': row['expires_at'],
            'input_text': row['input_text'], 'reply': row['reply'],
            'cards': [{'type': kind, 'count': count, 'actionable': False}
                      for kind, count in sorted(by_type.items())],
            'receipt_count': len(row.get('receipts', []))}


def _json_size(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(',', ':'),
                          allow_nan=False).encode('utf-8'))


def _bounded_exchange_rows(rows, response, *, has_older):
    """Drop oldest complete projections until the serialized response fits."""
    selected = list(rows)
    dropped = False
    while selected:
        more = bool(has_older or dropped)
        if _json_size(response(selected, more)) <= MAX_RESPONSE_BYTES:
            return selected, more
        selected.pop(0)
        dropped = True
    if _json_size(response([], False)) > MAX_RESPONSE_BYTES:
        raise WorkspaceStoreUnavailable()
    # An empty response must never claim another page exists.
    return [], False


def _canonical_revision(value, *, positive=False):
    if (type(value) is not str or re.fullmatch(r'(?:0|[1-9][0-9]*)', value) is None):
        raise WorkspaceInvalid()
    parsed = int(value)
    if parsed > MAX_REVISION or positive and parsed == 0:
        raise WorkspaceInvalid()
    return parsed


def _agent_dialogue(exchanges):
    """Project only bounded user/assistant text, newest complete pairs first."""
    def bounded(text):
        encoded = text.encode('utf-8', errors='strict')
        if len(encoded) <= MAX_AGENT_DIALOGUE_TEXT_BYTES:
            return text, False
        clipped = encoded[:MAX_AGENT_DIALOGUE_TEXT_BYTES]
        while clipped:
            try:
                return clipped.decode('utf-8'), True
            except UnicodeDecodeError:
                clipped = clipped[:-1]
        return '', True

    selected = []
    used = 0
    truncated = len(exchanges) > MAX_AGENT_DIALOGUE_PAIRS
    for exchange in reversed(exchanges):
        user, user_clipped = bounded(exchange['input_text'])
        assistant, assistant_clipped = bounded(exchange['reply'])
        pair_size = len(user.encode('utf-8')) + len(assistant.encode('utf-8'))
        if len(selected) >= MAX_AGENT_DIALOGUE_PAIRS or used + pair_size > MAX_AGENT_DIALOGUE_BYTES:
            truncated = True
            break
        selected.append({'user': user, 'assistant': assistant})
        used += pair_size
        truncated = truncated or user_clipped or assistant_clipped
    selected.reverse()
    return {'version': 1, 'turns': selected, 'truncated': truncated}


def _create_owned_thread(store, account, library, selected):
    if selected is not None:
        try:
            return store.get_thread(account, library, selected)['thread'], False
        except WorkspaceStoreMissing:
            pass
    try:
        return store.create_thread(account, library, selected), True
    except WorkspaceStoreConflict:
        # Another identical request may have committed while its response was
        # lost. A foreign thread still cannot be adopted or read.
        if selected is None:
            raise
        return store.get_thread(account, library, selected)['thread'], False


def _turn_text(value):
    if type(value) is not str or not value.strip():
        raise WorkspaceInvalid()
    try:
        if len(value.encode('utf-8')) > 1024:
            raise WorkspaceInvalid()
    except UnicodeError:
        raise WorkspaceInvalid() from None
    if any(ord(char) < 32 and char not in '\n\t' or ord(char) == 127 for char in value):
        raise WorkspaceInvalid()
    return value


def _turn_result(engine, token, library, summary, *, recovered, cancelled=None):
    from .assistant_search import SearchRuntime
    from .assistant_scene_search import SceneSearchRuntime
    if summary['version'] == 4:
        if type(engine) is not SceneSearchRuntime:
            raise assistant_engine.AssistantChanged()
        return engine.restore(token, library, summary, cancelled=cancelled)
    if type(engine) is SceneSearchRuntime:
        engine = engine.base_engine({'search_version': summary['version'] if summary['version'] in (2, 3) else 2})
    if summary['version'] in (2, 3) and not isinstance(engine, SearchRuntime):
        raise assistant_engine.AssistantChanged()
    if summary['version'] == 3 and engine.search_version != 3:
        raise assistant_engine.AssistantChanged()
    if summary['version'] == 2 and isinstance(engine, SearchRuntime) and engine.search_version != 2:
        # A v3-capable client can still read a saved v2 exchange against its
        # original binding policy. History never upgrades an old query silently.
        engine = SearchRuntime(engine.runtime, engine.kinship_provider)
    if summary['version'] == 1 and isinstance(engine, SearchRuntime):
        engine = engine.runtime
    result = {key: value for key, value in summary.items() if key != 'pending_intent'}
    context = summary['context']
    items = []
    if context is not None:
        context = assistant_engine._context(context, library)
        found = assistant_engine._context_result(engine, token, library, context, cancelled)
        items = found['items']
    if summary['version'] in (2, 3):
        interpretation = found.get('interpretation') if context is not None else None
        if interpretation is None:
            binding = (context['binding'] if context else
                       summary.get('pending_intent', {}).get('binding'))
            presentation = engine.call('presentation', token, library, lambda: False,
                {'binding': binding} if binding else {})
            interpretation = {key: value for key, value in presentation.items() if key != 'version'}
            interpretation.update(people=[], tags=[], locations=[])
        result['interpretation'] = interpretation
    result['items'] = items
    if recovered:
        result['effect'] = None
        if result['kind'] == 'open':
            result['kind'] = 'results'
            result['reply'] = ('结果已恢复，请选择要打开的照片或视频。'
                               if assistant_engine._language(result['reply']) == 'zh' else
                               'Results restored. Choose the photo or video to open.')
    return result


async def _turn_envelope(request, account, library, row, *, recovered, memory_outcome=None,
                         turn_engine=None, story_template=None):
    if (row.get('error_code') == 'scene_query_unsupported'
            and _single(request, 'x-photohouse-search-version') != '4'):
        raise TransportError(400, 'Search version is not supported on this endpoint')
    result = None
    revision = row['revision']
    if row['status'] == 'completed':
        token, _mode = credentials_from_request(request, allow_query=request.method == 'GET')
        _access, engine = assistant_engine._engine(request)
        if engine is None:
            raise WorkspaceStoreUnavailable()
        if memory_outcome is not None and not recovered:
            _saved_memory_enabled(request)
            await run_in_threadpool(_validate_memory_outcome, _memory_runtime(request), token, library,
                                    memory_outcome)
            result = memory_outcome.fresh_result()
        else:
            with _result_read_scope(engine, reuse_from=turn_engine):
                result = await run_in_threadpool(_turn_result, engine, token, library,
                                                 row['result_summary'], recovered=recovered)
    else:
        owned = await _call(_workspace(request), 'get_thread', account, library, row['thread_id'])
        revision = owned['thread']['revision']
    headers = dict(PRIVACY_HEADERS)
    if (story_template is not None and not recovered and result is not None and
            result['kind'] == 'results' and result['effect'] is None and
            result['total'] > 0 and result['items']):
        try:
            # A newer request may have superseded this result after commit.
            await _call(_workspace(request), 'get_result_page_source', account,
                        library, row['thread_id'], row['request_id'], revision)
        except (WorkspaceStoreConflict, WorkspaceStoreMissing):
            pass
        else:
            headers[STORY_PLAN_HEADER] = story_template
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'thread_id': row['thread_id'],
        'request_id': row['request_id'], 'status': row['status'],
        'revision': revision, 'recovered': recovered,
        'error': row['error_code'], 'result': result}, headers=headers)


def _journal(request):
    journal = getattr(request.app.state, 'assistant_journal', None)
    if journal is not None and (not isinstance(journal, Journal) or
            not getattr(request.app.state, 'assistant_journal_healthy', False)):
        raise JournalUnavailable()
    return journal


def _reply_speech_dependencies(request):
    if not getattr(request.app.state, 'assistant_reply_speech_enabled', False):
        raise WorkspaceStoreUnavailable()
    tts = getattr(request.app.state, 'assistant_tts', None)
    journal = getattr(request.app.state, 'assistant_journal', None)
    if not isinstance(tts, LocalAssistantTts):
        raise AssistantSpeechUnavailable()
    if not isinstance(journal, Journal) or not getattr(request.app.state,
                                                       'assistant_journal_healthy', False):
        raise JournalUnavailable()
    return _workspace(request), journal, tts


async def _reply_speech_available(request, account):
    if not getattr(request.app.state, 'assistant_reply_speech_enabled', False):
        return False
    try:
        store, journal, tts = _reply_speech_dependencies(request)
        if not isinstance(tts, LocalAssistantTts):
            return False
        await _call(store, 'get_preferences', account)
        await run_in_threadpool(journal.inspect, limit=0)
        return True
    except Exception:
        return False


def _error_code(exc):
    if isinstance(exc, discovery_engine.DiscoveryQueryUnsupported):
        return 'scene_query_unsupported'
    if isinstance(exc, (assistant_engine.AssistantChanged, discovery_engine.DiscoveryChanged)):
        return 'context_changed'
    if isinstance(exc, AccessDenied):
        return 'access_denied'
    if isinstance(exc, TransportError):
        if exc.status in (401, 403):
            return 'access_denied'
        if exc.status == 409:
            return 'context_changed'
        if exc.status in (400, 413, 422):
            return 'invalid_request'
    if isinstance(exc, (WorkspaceInvalid, assistant_engine.AssistantInvalid,
                        discovery_engine.DiscoveryInvalid)):
        return 'invalid_request'
    if isinstance(exc, asyncio.CancelledError):
        return 'request_cancelled'
    if isinstance(exc, WorkspaceStoreUnavailable):
        return 'storage_unavailable'
    return 'assistant_unavailable'


def _saved_memory_enabled(request):
    if (not getattr(request.app.state, 'assistant_saved_memory_cards_enabled', False) or
            not getattr(request.app.state, 'memory_collaboration_enabled', False) or
            not getattr(request.app.state, 'memory_retention_healthy', False)):
        raise WorkspaceStoreUnavailable()
    _workspace(request)


def _memory_command(access, token, library, words, language):
    with access.connection_factory() as connection:
        return AssistantSavedMemoryTool(AccessService(connection, clock=access.clock,
            memory_groups_enabled=access.memory_groups_enabled)).run(
            token, library, words, locale=language)


def _validate_memory_outcome(access, token, library, outcome):
    with access.connection_factory() as connection:
        domain = AccessService(connection, clock=access.clock,
                               memory_groups_enabled=access.memory_groups_enabled)
        domain.library_principal(token, library)
        version = connection.execute('PRAGMA data_version').fetchone()[0]
        reader = AssistantMemoryDiscovery(domain)
        for ref in outcome.references:
            reader.read_reference(token, library, ref.kind, ref.id,
                                  ref.revision, ref.source_revision)
        if connection.execute('PRAGMA data_version').fetchone()[0] != version:
            raise TransportError(409, 'Saved memory changed; refresh before reading')


def _memory_readers_available(access, token, library):
    with access.connection_factory() as connection:
        reader = AssistantMemoryDiscovery(AccessService(connection, clock=access.clock,
            memory_groups_enabled=access.memory_groups_enabled))
        reader.stories.list(token, library, 1)
        reader.books.list(token, library, 1)


def _saved_memory_reader(access, token, library, reference):
    """Resolve one opaque stored card to its current authorized detail."""
    if (type(reference) is not dict or
            set(reference) != {'type', 'id', 'revision', 'fingerprint'} or
            reference.get('type') not in {'story', 'memoir'} or
            type(reference.get('id')) is not str or
            type(reference.get('revision')) is not str or
            type(reference.get('fingerprint')) is not str or
            reference['revision'] != reference['fingerprint'] or
            re.fullmatch(r'[0-9a-f]{64}', reference['revision']) is None):
        raise WorkspaceStoreMissing()
    try:
        ident = _thread_id(reference['id'])
    except WorkspaceInvalid:
        raise WorkspaceStoreMissing() from None

    with access.connection_factory() as connection:
        domain = AccessService(connection, clock=access.clock,
                               memory_groups_enabled=access.memory_groups_enabled)
        domain.library_principal(token, library)
        try:
            source_version = connection.execute('PRAGMA data_version').fetchone()[0]
            reader = AssistantMemoryDiscovery(domain)
            source_type = reference['type']
            detail_reader = reader.stories if source_type == 'story' else reader.books
            # Stored assistant refs intentionally retain only the source digest.
            # Discover the current numeric revision through the authorized reader.
            detail = detail_reader.get(token, library, ident)
            current_revision = detail.get('revision')
            if (type(current_revision) is not str or
                    re.fullmatch(r'[1-9][0-9]{0,18}', current_revision) is None or
                    int(current_revision) > MAX_REVISION):
                raise WorkspaceStoreMissing()
            payload = reader.read_reference(token, library, source_type, ident,
                                            current_revision, reference['revision'])
            if connection.execute('PRAGMA data_version').fetchone()[0] != source_version:
                raise TransportError(409, 'Saved memory changed; refresh before reading')
        except AccessDenied:
            # Missing, moved, withdrawn and foreign source objects share one
            # opaque response at this transport boundary.
            raise WorkspaceStoreMissing() from None
        except TransportError as exc:
            if exc.status in (400, 401, 403, 404):
                raise WorkspaceStoreMissing() from None
            raise

    envelope = {'version': 1, 'kind': source_type, 'reader': payload}
    if _json_size(envelope) > MAX_MEMORY_READER_RESPONSE_BYTES:
        raise WorkspaceStoreUnavailable()
    return envelope


def _saved_memory_followup_parent(store, account, library, thread_id,
                                  request_id, revision, followup=None):
    """Bind a followup to the exact latest completed display cohort."""
    thread = store.get_thread(account, library, thread_id)
    if (thread.get('thread', {}).get('revision') != revision or
            thread.get('latest_request_id') != request_id):
        raise WorkspaceStoreConflict()
    turn = store.get_turn(account, library, thread_id, request_id)
    if turn.get('status') != 'completed' or turn.get('revision') != revision:
        raise WorkspaceStoreConflict()
    exchanges = [item for item in thread.get('exchanges', [])
                 if item.get('request_id') == request_id]
    if len(exchanges) != 1 or exchanges[0].get('revision') != revision:
        raise WorkspaceStoreConflict()
    cards = exchanges[0].get('cards')
    if type(cards) is not list or len(cards) > MAX_MEMORY_READER_ORDINAL + 1:
        raise WorkspaceStoreMissing()
    seen = set()
    for card in cards:
        if (type(card) is not dict or set(card) !=
                {'type', 'id', 'revision', 'fingerprint'} or
                type(card.get('type')) is not str or
                card.get('type') not in {'story', 'memoir'} or
                type(card.get('id')) is not str or
                type(card.get('revision')) is not str or
                card.get('revision') != card.get('fingerprint') or
                re.fullmatch(r'[0-9a-f]{64}', card['revision']) is None):
            raise WorkspaceStoreMissing()
        try:
            _thread_id(card['id'])
        except WorkspaceInvalid:
            raise WorkspaceStoreMissing() from None
        identity = (card['type'], card['id'])
        if identity in seen:
            raise WorkspaceStoreMissing()
        seen.add(identity)
    if followup is not None:
        followup = resolve_memory_question(followup, exchanges[0], turn['result_summary'],
                                           int(store.clock()))
    return cards, followup


def _memory_followup(access, token, library, locale, followup, cards):
    return AssistantMemoryFollowupTool().run(access, token, library, locale,
        followup.mode, cards, followup.ordinal, expected_kind=followup.kind)


def _reader_expected_revision(value):
    if (type(value) is not str or
            re.fullmatch(r'[1-9][0-9]{0,18}', value) is None or
            int(value) > MAX_REVISION):
        raise WorkspaceInvalid()
    return int(value)


@router.get('/assistant/workspace/v1/saved-memory-capabilities')
async def saved_memory_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    available = False
    try:
        _saved_memory_enabled(request)
        await _call(_workspace(request), 'get_preferences', account)
        access, engine = assistant_engine._engine(request)
        if engine is not None:
            token, _mode = credentials_from_request(request, allow_query=True)
            await run_in_threadpool(_memory_readers_available, _memory_runtime(request, allow_query=True), token, library)
            available = True
    except AccessDenied:
        raise
    except Exception:
        available = False
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'available': available}, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/saved-memory-followup-capabilities')
@router.get('/assistant/workspace/v1/saved-memory-action-capabilities')
async def saved_memory_followup_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    available = False
    try:
        _saved_memory_enabled(request)
        await _call(_workspace(request), 'get_preferences', account)
        access, engine = assistant_engine._engine(request)
        if engine is not None:
            token, _mode = credentials_from_request(request, allow_query=True)
            await run_in_threadpool(_memory_readers_available,
                _memory_runtime(request, allow_query=True), token, library)
            available = True
    except AccessDenied:
        raise
    except Exception:
        available = False
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'available': available}, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/saved-memory-reader-capabilities')
async def saved_memory_reader_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    available = False
    try:
        _saved_memory_enabled(request)
        await _call(_workspace(request), 'get_preferences', account)
        access, engine = assistant_engine._engine(request)
        if engine is not None:
            token, _mode = credentials_from_request(request, allow_query=True)
            await run_in_threadpool(_memory_readers_available,
                                    _memory_runtime(request, allow_query=True),
                                    token, library)
            available = True
    except AccessDenied:
        raise
    except Exception:
        available = False
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'available': available}, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/threads/{thread_id}/requests/{turn_id}/memory-cards/{ordinal}')
async def read_saved_memory_card(request: Request, thread_id: str,
                                 turn_id: str, ordinal: str):
    query = _query(request, {'library_id', 'expected_revision'},
                   {'library_id', 'expected_revision'})
    library = _library(query['library_id'])
    expected_revision = _reader_expected_revision(query['expected_revision'])
    selected_thread = _thread_id(thread_id)
    selected_turn = _thread_id(turn_id)
    if (type(ordinal) is not str or
            re.fullmatch(r'(?:0|[1-9][0-9]*)', ordinal) is None or
            int(ordinal) > MAX_MEMORY_READER_ORDINAL):
        raise WorkspaceInvalid()
    selected_ordinal = int(ordinal)

    account = await _principal(request, library)
    _saved_memory_enabled(request)
    store = _workspace(request)
    turn = await _call(store, 'get_turn', account, library,
                       selected_thread, selected_turn)
    current = await _call(store, 'get_thread', account, library, selected_thread)
    if (turn.get('status') != 'completed' or
            turn.get('revision') != expected_revision or
            current['thread'].get('revision') != expected_revision):
        raise WorkspaceStoreConflict()
    exchange = next((item for item in current['exchanges']
                     if item.get('request_id') == selected_turn), None)
    if exchange is None or exchange.get('revision') != expected_revision:
        raise WorkspaceStoreConflict()
    cards = exchange.get('cards')
    if (type(cards) is not list or not cards or len(cards) > 12 or
            any(type(card) is not dict or card.get('type') not in {'story', 'memoir'}
                for card in cards)):
        raise WorkspaceStoreMissing()
    if selected_ordinal >= len(cards):
        raise WorkspaceStoreMissing()

    token, _mode = credentials_from_request(request, allow_query=True)
    access = _memory_runtime(request, allow_query=True)
    await run_in_threadpool(_validate_saved_reader_references,
                           access, token, library, cards)
    result = await run_in_threadpool(_saved_memory_reader, access, token, library,
                                     cards[selected_ordinal])

    # Revalidate the full owner and revision chain after reading source detail.
    _saved_memory_enabled(request)
    latest_turn = await _call(store, 'get_turn', account, library,
                              selected_thread, selected_turn)
    latest_thread = await _call(store, 'get_thread', account, library, selected_thread)
    latest_exchange = next((item for item in latest_thread['exchanges']
                            if item.get('request_id') == selected_turn), None)
    if (latest_turn.get('status') != 'completed' or
            latest_turn.get('revision') != expected_revision or
            latest_thread['thread'].get('revision') != expected_revision or
            latest_exchange is None or
            latest_exchange.get('revision') != expected_revision or
            latest_exchange.get('cards') != cards):
        raise WorkspaceStoreConflict()
    await run_in_threadpool(_validate_saved_reader_references,
                           access, token, library, cards)
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse(result, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/saved-memory-speech-capabilities')
async def saved_memory_speech_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    available = False
    try:
        _saved_memory_enabled(request)
        access, engine = assistant_engine._engine(request)
        if engine is not None:
            token, _mode = credentials_from_request(request, allow_query=True)
            await run_in_threadpool(_memory_readers_available, _memory_runtime(request, allow_query=True), token, library)
            available = await _reply_speech_available(request, account)
    except AccessDenied:
        raise
    except Exception:
        available = False
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'available': available}, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/saved-memory-reading-capabilities')
async def saved_memory_reading_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    available = False
    try:
        _saved_memory_enabled(request)
        access, engine = assistant_engine._engine(request)
        if engine is not None:
            token, _mode = credentials_from_request(request, allow_query=True)
            await _call(_workspace(request), 'get_preferences', account)
            await run_in_threadpool(_memory_readers_available,
                                    _memory_runtime(request, allow_query=True), token, library)
            available = await _reply_speech_available(request, account)
    except AccessDenied:
        raise
    except Exception:
        available = False
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'available': available}, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/saved-memory-segment-reading-capabilities')
async def saved_memory_segment_reading_capabilities(request: Request):
    # Separate negotiation keeps old clients' exact opening contracts unchanged.
    return await saved_memory_reading_capabilities(request)


def _validate_saved_speech_references(access, token, library, cards):
    if type(cards) is not list or not 1 <= len(cards) <= 12:
        raise WorkspaceInvalid()
    with access.connection_factory() as connection:
        reader = AssistantMemoryDiscovery(AccessService(connection, clock=access.clock,
            memory_groups_enabled=access.memory_groups_enabled))
        version = connection.execute('PRAGMA data_version').fetchone()[0]
        seen = set()
        for ref in cards:
            if (type(ref) is not dict or set(ref) != {'type', 'id', 'revision', 'fingerprint'} or
                    type(ref['type']) is not str or
                    ref['type'] not in {'story', 'memoir'} or
                    type(ref['revision']) is not str or
                    re.fullmatch('[0-9a-f]{64}', ref['revision']) is None or
                    ref['revision'] != ref['fingerprint']):
                raise WorkspaceInvalid()
            _thread_id(ref['id'])
            identity = (ref['type'], ref['id'])
            if identity in seen:
                raise WorkspaceInvalid()
            seen.add(identity)
            domain = reader.stories if ref['type'] == 'story' else reader.books
            current = domain.get(token, library, ref['id'])
            reader.read_reference(token, library, ref['type'], ref['id'],
                                  current['revision'], ref['revision'])
        if connection.execute('PRAGMA data_version').fetchone()[0] != version:
            raise TransportError(409, 'Saved memory changed; refresh before reading')


def _validate_saved_speech_references_for_reading(access, token, library, cards):
    """Map unexpected current-source storage failures to a safe speech error."""
    try:
        return _validate_saved_speech_references(access, token, library, cards)
    except (AccessDenied, TransportError, WorkspaceInvalid, WorkspaceStoreConflict,
            WorkspaceStoreMissing, WorkspaceStoreUnavailable, AssistantSpeechUnavailable):
        raise
    except Exception:
        raise AssistantSpeechUnavailable() from None


def _validate_saved_reader_references(access, token, library, cards):
    """Keep the reader's withdrawn-source concealment while validating its cohort."""
    try:
        return _validate_saved_speech_references_for_reading(access, token, library, cards)
    except AccessDenied:
        raise TransportError(404, 'Saved memory unavailable') from None
    except TransportError as exc:
        if exc.status in (401, 403, 404):
            raise TransportError(404, 'Saved memory unavailable') from None
        raise


def _recall_search(engine, token, library, current, target, action, lang, reply_length):
    """Revalidate the search being left and reconstruct the destination from live cards."""
    if target is not None:
        if (not current or current['binding'] != target['binding'] or
                target.get('search_version') != engine.search_version or not target['filters'] or
                (action in ('matches', 'recent') and target['total'] == 0)):
            raise assistant_engine.AssistantChanged()
        if target != current:
            assistant_engine._context_result(engine, token, library, assistant_engine._context(current, library))
        # Build the spoken confirmation only after the second read succeeds.
        reply = None
    elif action == 'step':
        reply = ('刚才没有可以直接撤销的单个筛选变更。要回到之前的查找，可以说“回到上一次搜索”。' if lang == 'zh' else
                 'I can only undo one filter right after it changes. To revisit an earlier search, '
                 'say “Go back to the previous search”.')
    elif action == 'filter':
        reply = ('没法单独撤销一个条件。请说要改哪个条件，或说“回到上一次搜索”。' if lang == 'zh' else
                 'I can’t isolate one filter change. Name the filter or say “go back to the previous search”.')
    elif action in ('matches', 'recent'):
        reply = ('最近没有找到可以恢复的结果。想换个时间或条件吗？' if lang == 'zh' else
                 'I couldn’t find an earlier search with matches. Try another date or filter.')
    elif action == 'first':
        reply = ('我无法确认这段对话里的第一次搜索。可以试试说“回到上一次搜索”，或告诉我想找什么。' if lang == 'zh' else
                 'I can’t identify the first search in this conversation. Try “go back one search”, '
                 'or tell me what to find.')
    elif action == 'two_back':
        reply = ('没能恢复上上次搜索。可以试试说“回到上一次搜索”，或告诉我想找什么。' if lang == 'zh' else
                 'I couldn’t restore the search from two searches ago. Try “go back one search”, '
                 'or tell me what to find.')
    else:
        reply = ('没有更早的搜索可以恢复。请告诉我想找什么。' if lang == 'zh' else
                 'There’s no earlier search I can restore here. What would you like to find?')
    context = target if target is not None else current
    total = context['total'] if context else 0
    summary = dict(version=engine.search_version, kind='results' if target else 'clarification',
                   reply=reply, context=context, filters=context['filters'] if context else None,
                   total=total, has_more=bool(context and total > len(context['visible_ids'])), effect=None)
    result = _turn_result(engine, token, library, summary, recovered=False)
    if target is not None:
        result['reply'] = assistant_engine._restored_search_reply(result, lang, reply_length)
    return result


def _workspace_search_turn(engine, token, library, words, previous, clock, *, language,
                            pending_intent=None, reply_length=None, prior_search=None, result_focus=None):
    """Resolve a server-owned clarification without changing either user input.

    Explicit v2/v3 searches may create pending state when the selected parser
    can account for the whole date-masked query. The slot belongs to the
    current stored thread revision; the provider never sees a rewritten answer
    or private pending metadata, and recovery does not call this function.
    """
    from datetime import datetime
    from .assistant_search import SearchRuntime
    from .search_explanation import asks_for_both, search_history_action
    from .search_intent import intent_mode, _strong_content_cue_before
    from .search_refinement import (month_answer_year, month_question,
                                    plan_query as plan_deterministic, query_mode)
    from .search_pending import (current_pending, description_context_digest,
                                 exclusion_context_digest, find_date_slot,
                                 make_description_pending, make_exclusion_pending,
                                 make_pending, make_scope_pending, resolve_date_answer,
                                 resolve_scope_answer, scope_filters, validate_pending)

    if (type(previous) is dict and previous.get('search_version') == 4 and
            not isinstance(engine, SearchRuntime)):
        if not re.match(assistant_engine.SEARCH_PREFIX, words.strip().casefold()):
            raise assistant_engine.AssistantChanged()
        previous = None
    if not isinstance(engine, SearchRuntime) or engine.search_version not in (2, 3):
        if pending_intent is not None and pending_intent.get('question') == 'library_scope':
            raise assistant_engine.AssistantChanged()
        return assistant_engine._turn(engine, token, library, words, previous, clock,
                                       language=language), None
    stamp = int(clock())
    now = datetime.fromtimestamp(stamp)
    lang = language if language in ('zh', 'en') else assistant_engine._language(words)
    history_action = search_history_action(words)
    new_search = (not history_action and not asks_for_both(words) and
                  not assistant_engine._refers_to_results(words) and
                  (intent_mode(words) if engine.search_version == 3 else query_mode(words)) == 'search')
    if type(previous) is dict and previous.get('search_version') == 4:
        if not new_search:
            # A legacy refinement cannot silently discard semantic order or
            # reinterpret it as literal caption evidence. A complete new search
            # deliberately leaves the old scene scope behind.
            raise assistant_engine.AssistantChanged()
        previous = None

    def question(state, *, expired=False):
        presentation = engine.call('presentation', token, library, lambda: False,
                                  {'binding': state['binding']} if state else {})
        interpretation = {key: value for key, value in presentation.items() if key != 'version'}
        interpretation.update(people=[], tags=[], locations=[])
        if expired:
            reply = ('这次补充时间的等待已过期，请重新说完整的查找条件。' if lang == 'zh' else
                     'The time question has expired. Please repeat the full search request.')
        else:
            reply = ('大概是哪一年或哪几个月？可以只回答时间，我会保留这次查找的其他条件。' if lang == 'zh' else
                     'About which year or months? Answer with the time; I will keep the other search details.')
        return {'version': engine.search_version, 'kind': 'clarification', 'reply': reply,
                'context': None, 'filters': None, 'items': [], 'total': 0,
                'has_more': False, 'effect': None, 'interpretation': interpretation}

    def description_question(state, *, expired=False, keep_context=True):
        if keep_context and previous is not None:
            existing = assistant_engine._context_result(engine, token, library, previous)
            binding = previous['binding']
        else:
            existing = None
            binding = state['binding'] if state else None
        presentation = engine.call('presentation', token, library, lambda: False,
                                   {'binding': binding} if binding else {})
        interpretation = {key: value for key, value in presentation.items() if key != 'version'}
        interpretation.update(people=[], tags=[], locations=[])
        if expired:
            reply = ('这次补充场景线索的等待已过期，请重新发送完整查找条件。' if lang == 'zh' else
                     'The scene-clue question has expired. Please send the complete search again.')
        else:
            reply = ('请只回复一条带引号的场景或说明线索；当前人物、日期和媒体条件会保留。' if lang == 'zh' else
                     'Reply with one quoted scene or caption clue; the current person, date, and media filters will stay in place.')
        context = previous if existing is not None else None
        return {'version': 3, 'kind': 'clarification', 'reply': reply,
                'context': context,
                'filters': context['filters'] if context else None,
                'items': existing['items'] if existing else [],
                'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False,
                'effect': None, 'interpretation': interpretation}

    def exclusion_question(state, *, expired=False):
        # A short answer cannot resolve this query safely. Revalidate the
        # exact prior context and current source binding, then ask for a full
        # revised request while retaining the original pending query.
        try:
            context_matches = exclusion_context_digest(previous) == state['context_digest']
        except ValueError:
            context_matches = False
        if (not context_matches or
                (previous is not None and previous.get('binding') != state['binding'])):
            raise assistant_engine.AssistantChanged()
        existing = None
        if previous is not None:
            existing = assistant_engine._context_result(engine, token, library, previous)
        presentation = engine.call('presentation', token, library, lambda: False,
                                   {'binding': state['binding']})
        interpretation = {key: value for key, value in presentation.items()
                          if key != 'version'}
        interpretation.update(people=[], tags=[], locations=[])
        from .search_policy import exclusion_reply
        reply = exclusion_reply(lang, continuation=True, expired=expired)
        context = previous if existing is not None else None
        return {'version': engine.search_version, 'kind': 'clarification',
                'reply': reply, 'context': context,
                'filters': context['filters'] if context else None,
                'items': existing['items'] if existing else [],
                'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False,
                'effect': None, 'interpretation': interpretation}

    def scope_prompt():
        return ('想查整个相册库，还是找某个人出镜的画面？直接说“整个相册库”或已登记的姓名就好，其他条件会保留。'
                if lang == 'zh' else
                'The whole library or someone in the pictures? Say “the whole library” or a registered name. '
                'I’ll keep your other filters.')

    if pending_intent is not None and not new_search:
        if pending_intent.get('question') == 'library_scope':
            state = validate_pending(pending_intent)
            if previous is not None or state['search_version'] != engine.search_version:
                raise assistant_engine.AssistantChanged()
            active = current_pending(state, stamp)
            if active:
                binding = state['binding']
                choices = engine.call('entities', token, library, lambda: False,
                                      {'words': words, 'binding': binding})
                choice = resolve_scope_answer(words, choices, now)
                if choice is not None:
                    # Derive the original conditions afresh on the same source.
                    # A reply across midnight must not shift "last month".
                    unquoted = re.sub(r'[“"][^“”"]+[”"]', ' ', state['query'])
                    original = engine.call('entities', token, library, lambda: False,
                                           {'words': unquoted, 'binding': binding})
                    filters = scope_filters(state['query'], original,
                                            datetime.fromtimestamp(state['created_at']))
                    if filters is None:
                        raise assistant_engine.AssistantChanged()
                    source = {}
                    result = assistant_engine._search_reply(engine, token, library, binding,
                        {**filters, **choice}, source, lang, reply_length)
                    result['version'] = result['context']['search_version'] = engine.search_version
                    result['interpretation'] = source['interpretation']
                    return result, None
            reply = scope_prompt() if active else (
                '这次提问已过期，请重新说完整的查找条件。' if lang == 'zh' else
                'This question has expired. Please repeat the full search request.')
            summary = dict(version=engine.search_version, kind='clarification', reply=reply,
                           context=None, filters=None, total=0, has_more=False, effect=None)
            if active:
                summary['pending_intent'] = state
            return _turn_result(engine, token, library, summary, recovered=False), active
        if pending_intent.get('question') == 'exclusion':
            # Unlike date/description continuations, this pending question is
            # intentionally retained past TTL until the user starts a full
            # new search. Expiry changes the prompt, never the guard.
            state = validate_pending(pending_intent)
            active = current_pending(state, stamp) is not None
            return exclusion_question(state, expired=not active), state
        state = current_pending(pending_intent, stamp)
        if pending_intent.get('question') == 'description':
            if state is None:
                return description_question(pending_intent, expired=True,
                                            keep_context=previous is not None), None
            if (previous is None or previous.get('search_version') != 3 or
                    previous.get('binding') != state['binding']):
                raise assistant_engine.AssistantChanged()
            try:
                context_matches = description_context_digest(previous) == state['context_digest']
            except ValueError:
                context_matches = False
            if not context_matches:
                raise assistant_engine.AssistantChanged()
            clue = _quoted_description_answer(words)
            if clue is None:
                return description_question(state), state
            synthetic = f'also add {clue} clue'
            result = assistant_engine._turn(engine, token, library, synthetic, previous,
                clock, language=language, reply_length=reply_length,
                continuation={'binding': state['binding'],
                              'context_digest': state['context_digest']})
            return result, state if result['kind'] != 'results' else None
        if state is None:
            return question(None, expired=True), None
        entities = engine.call('entities', token, library, lambda: False,
                               {'words': words, 'binding': state['binding']})
        original_entities = engine.call('entities', token, library, lambda: False,
                                        {'words': state['query'], 'binding': state['binding']})
        if find_date_slot(state['query'], original_entities, now) != (state['start'], state['end']):
            raise assistant_engine.AssistantChanged()
        resolved = resolve_date_answer(state, words, now, entities)
        if resolved is None:
            return question(state), state
        masked, date_filter = resolved
        result = assistant_engine._turn(engine, token, library, masked, None, clock,
            language=language, reply_length=reply_length,
            continuation={'binding': state['binding'], 'date': date_filter,
                                            'redacted_span': (state['start'], state['end'])})
        # A temporary planner failure can be retried with the same date answer;
        # the original question's expiry is never extended by an invalid answer.
        return result, state if result['kind'] == 'clarification' else None

    if history_action:
        return _recall_search(engine, token, library, previous, prior_search, history_action,
                              lang, reply_length), None

    if new_search and find_date_slot(words, {'labels': []}, now) is not None:
        entities = engine.call('entities', token, library, lambda: False, {'words': words})
        slot = (find_date_slot(words, entities, now) if not entities['ambiguous']
                and 'date' in entities['enabled'] else None)
        if slot is not None:
            # A date-like phrase can be ordinary literal content after an
            # explicit cue (for example, "containing childhood snow"). If
            # the untouched request already compiles completely, honor that
            # interpretation and let the regular turn path search it as-is.
            original = plan_deterministic(words, now=now, entities=entities,
                                          previous_filters=None, refine=False)
            if (original.status == 'ready' and
                    _strong_content_cue_before(words, slot[0])):
                slot = None
        if slot is not None and engine.search_version == 2:
            # V2 has no intent provider. Ask only if its deterministic parser
            # can account for every other condition after the vague date is
            # removed, so the follow-up cannot promise to retain unsupported
            # scene or action text.
            masked = list(words)
            masked[slot[0]:slot[1]] = ' ' * (slot[1] - slot[0])
            supported = plan_deterministic(''.join(masked), now=now, entities=entities,
                                           previous_filters=None, refine=False)
            if supported.status != 'ready':
                slot = None
        if slot is not None:
            state = make_pending(words, slot, entities['binding'], stamp)
            return question(state), state
    planner_outcome = {}
    result = assistant_engine._turn(engine, token, library, words, previous, clock,
                                    language=language, planner_outcome=planner_outcome,
                                    reply_length=reply_length, prior_search=prior_search, result_focus=result_focus)
    if (previous and result['kind'] == 'clarification' and result['context'] == previous
            and planner_outcome.get('reason') in ('date_context_unavailable', 'month_day_reference_unavailable')
            and month_question(words, previous['filters'])):
        year = month_answer_year(previous['filters'])
        if year:
            result['reply'] = f'是{year}年的哪个月？' if lang == 'zh' else f'Which month in {year}?'
        else:
            result['reply'] = '是哪一年、哪个月？' if lang == 'zh' else 'Which month and year?'
    if (new_search and result['kind'] == 'clarification' and result['context'] is None
            and planner_outcome.get('can_answer_scope')):
        result['reply'] = scope_prompt()
        return result, make_scope_pending(words, planner_outcome['binding'], engine.search_version, stamp)
    if (not new_search and reply_length != 'brief' and previous and previous['total'] and
            previous['filters'] and result['kind'] == 'results' and result['total'] == 0 and
            result['filters'] and previous['binding'] == result['context']['binding']):
        hint = (' 说“回到上次有结果的搜索”就能返回。' if lang == 'zh' else
                ' Say “back to the last matches” to return.')
        if len((result['reply'] + hint).encode('utf-8')) <= assistant_engine.MAX_REPLY_BYTES:
            result['reply'] += hint
    if (engine.search_version == 3 and previous is not None and
            previous.get('search_version') == 3 and intent_mode(words) != 'search' and
            planner_outcome.get('status') == 'clarification' and
            planner_outcome.get('reason') == 'intent_description' and
            result['kind'] == 'clarification' and result['context'] == previous):
        pending = make_description_pending(words, planner_outcome['binding'], previous, stamp)
        return result, pending
    # An independent v3 search deliberately drops the old results. Bind a
    # new exclusion question to the context actually kept by the planner.
    if (engine.search_version in (2, 3) and
            planner_outcome.get('status') == 'clarification' and
            planner_outcome.get('reason') == 'unsupported_negation' and
            result['kind'] == 'clarification' and
            (result['context'] == previous or (new_search and result['context'] is None))):
        pending = make_exclusion_pending(words, planner_outcome['binding'], result['context'], stamp)
        return result, pending
    return result, None


def _quoted_description_answer(value):
    """Accept one bounded, quote-only clue, with no surrounding instruction."""
    if type(value) is not str:
        return None
    text = value.strip()
    try:
        if len(text.encode('utf-8', errors='strict')) > 256:
            return None
    except UnicodeError:
        return None
    if len(text) < 3 or any(ord(char) < 32 and char not in '\t' for char in text):
        return None
    if text[0] == '"' and text[-1] == '"':
        clue = text[1:-1]
    elif text[0] == '“' and text[-1] == '”':
        clue = text[1:-1]
    else:
        return None
    if (not clue.strip() or any(mark in clue for mark in '"“”\r\n') or
            any(ord(char) < 32 for char in clue)):
        return None
    return clue.strip()


async def _agent_turn(operation, *, store, access, engine, token, journal, journal_parent):
    """Own reservation through reconciliation; never retain an HTTP waiter."""
    from .assistant_agent_tools import AgentTools
    ident = operation.identity
    args = (ident.account_id, ident.library_id, ident.thread_id, ident.request_id)
    reservation = completion = runtime_task = journal_reservation = None
    row = None
    journal_started = committed = False

    def live():
        operation.check()
        if _authorize(access, token, ident.library_id) != ident.account_id:
            raise AccessDenied()
        current = store.get_turn(*args)
        if (current['status'] != 'pending' or operation.scope is None or
                current['lease_id'] != operation.scope.lease_id or
                current['revision'] != ident.expected_revision):
            raise WorkspaceStoreConflict()
        operation.check()

    async def finish_journal(*, error=None, kind=None, total=None):
        status, http_status = ('succeeded', 200) if committed else ('failed', 503)
        if row is not None and row['status'] == 'interrupted':
            error, http_status = row['error_code'], 409

        async def read():
            return await operation.reconcile(operation.spawn_call(journal.get,
                ident.request_id, ident.account_id, ident.library_id))

        def matches(receipt):
            return (receipt['status'] == status and receipt['http_status'] == http_status
                    and receipt['error_code'] == error)

        receipt = await read()
        if receipt['status'] != 'received':
            if not matches(receipt):
                raise JournalUnavailable()
            return
        try:
            await operation.reconcile(operation.spawn_call(journal.finish,
                ident.request_id, status, http_status=http_status, error=error,
                kind=kind if committed else None, total=total if committed else None))
        except Exception:
            # finish is intentionally non-idempotent. Read its outcome instead
            # of blindly repeating a possibly committed terminal write.
            if not matches(await read()):
                raise

    try:
        # The owner was registered before this reservation can await or commit.
        operation.start()
        reservation = operation.spawn_call(store.begin_turn, *args,
                                            ident.expected_revision, ident.text)
        row = await operation.wait(reservation)
        if row['replayed']:
            return {'row': row, 'recovered': True, 'tracking': journal is not None,
                    'receipt': None}
        operation.bind(row['lease_id'])
        await operation.call(live)
        if journal is not None:
            journal_reservation = operation.spawn_call(journal.begin, ident.account_id,
                ident.library_id, 'turn', ident.request_id, journal_parent, ident.text)
            await operation.wait(journal_reservation)
            journal_started = True
            await operation.call(journal.stage, ident.request_id, 'action_started')
        preferences = await operation.call(store.get_preferences, ident.account_id)
        # Dialogue is read from the exact protected thread after reservation.
        # Live checks on both sides bind it to the same account, library, lease,
        # and revision; no cards, identifiers, or receipts enter the model.
        await operation.call(live)
        history = await operation.call(store.get_thread, ident.account_id,
                                       ident.library_id, ident.thread_id)
        thread_snapshot = history.get('thread') if type(history) is dict else None
        if (type(thread_snapshot) is not dict or
                thread_snapshot.get('thread_id') != ident.thread_id or
                thread_snapshot.get('library_id') != ident.library_id or
                thread_snapshot.get('revision') != ident.expected_revision or
                type(history.get('exchanges')) is not list):
            raise WorkspaceStoreConflict()
        await operation.call(live)
        dialogue = _agent_dialogue(history['exchanges'])
        tools = AgentTools(engine=engine, token=token, library=ident.library_id,
            words=ident.text, context=row['context'], pending_intent=row.get('pending_intent'),
            prior_search=row.get('prior_search'), result_focus=row.get('result_focus'),
            clock=access.clock, language=preferences['locale'], check=live,
            invalidated=operation.cancelled, reply_length=preferences['reply_length'])

        async def dispatch(name, arguments):
            return await operation.dispatch(tools, name, arguments)

        operation.runtime_started = True
        bind_scope = getattr(operation.owner.runtime, 'bind_scope', None)
        if bind_scope is not None:
            bind_scope(operation.scope)
        runtime_task = operation.spawn(operation.owner.runtime.run(
            {'version': 1, 'text': ident.text, 'locale': preferences['locale'],
             'dialogue': dialogue},
            dispatch, operation.invalidation))
        selector = await operation.wait(runtime_task)
        outcome = await operation.call(tools.resolve, selector)
        await operation.call(live)
        summary, cards = outcome.summary(), outcome.cards()
        # Domain capabilities close BEFORE an asynchronous commit is initiated.
        operation.phase = 'finalizing'
        completion = operation.spawn_call(store.complete_turn, *args,
            row['lease_id'], summary, cards, [ident.request_id] if journal_started else [])
        row = await operation.wait(completion, finalizing=True)
        committed = row['status'] == 'completed'
        if journal_started:
            await finish_journal(error=None if committed else row['error_code'],
                                 kind=summary['kind'], total=summary['total'])
        return {'row': row, 'recovered': False, 'tracking': journal is not None,
                'receipt': ('succeeded' if committed else 'failed') if journal_started else None}
    except BaseException as error:
        operation.invalidate()
        # A response timeout is not a claim that an in-flight commit rolled back.
        operation.publish_error(AgentUnavailable() if isinstance(
            error, (asyncio.CancelledError, TimeoutError)) else error)
        if runtime_task is not None and not runtime_task.done():
            runtime_task.cancel()
        try:
            if completion is not None:
                try:
                    row = await operation.reconcile(completion)
                except Exception:
                    # A store wrapper/transport can fail after its commit. Its
                    # durable original receipt, rather than another completion,
                    # resolves that uncertainty.
                    row = await operation.reconcile(operation.spawn_call(store.get_turn, *args))
                committed = row['status'] == 'completed'
            elif reservation is not None:
                try:
                    row = await operation.reconcile(reservation)
                except (WorkspaceStoreConflict, WorkspaceStoreMissing, WorkspaceThreadFull):
                    # Definitive admission failures created no owned lease or
                    # model work. They do not poison the optional lane.
                    row = None
            if (not committed and row is not None and row['status'] == 'pending' and
                    operation.scope is not None and row.get('lease_id') == operation.scope.lease_id):
                row = await operation.reconcile(operation.spawn_call(store.fail_turn,
                    *args, operation.scope.lease_id, _error_code(error)))
            if not journal_started and journal_reservation is not None:
                try:
                    await operation.reconcile(journal_reservation)
                    journal_started = True
                except (JournalConflict, JournalMissing):
                    # A pre-existing or foreign receipt was never ours to finish.
                    pass
                except Exception:
                    try:
                        receipt = await operation.reconcile(operation.spawn_call(journal.get,
                            ident.request_id, ident.account_id, ident.library_id))
                    except JournalMissing:
                        receipt = None
                    if receipt is not None:
                        if (receipt['operation'] != 'turn' or receipt['input_text'] != ident.text or
                                receipt['parent_request_id'] != journal_parent):
                            raise JournalConflict()
                        journal_started = True
            if journal_started:
                await finish_journal(error=None if committed else
                                     (row and row.get('error_code')) or _error_code(error))
        except BaseException:
            # Retain an unavailable lane and the existing bounded durable lease.
            operation.owner.healthy = False
        raise


async def _agent_response(request, account, library, operation):
    value = await asyncio.shield(operation.result)
    response = await _turn_envelope(request, account, library, value['row'],
                                    recovered=value['recovered'])
    if value['tracking']:
        response.headers['X-PhotoHouse-Request-Id'] = operation.identity.request_id
    response.headers['X-PhotoHouse-Tracking'] = 'enabled' if value['tracking'] else 'disabled'
    if value['receipt'] is not None:
        response.headers['X-PhotoHouse-Receipt-Status'] = value['receipt']
    return response


def _story_plan_parent(store, account, library, thread, revision):
    """Pin an immediately preceding completed result before reserving this turn."""
    latest = store.latest_turn_id(account, library, thread)
    if latest is None:
        return None
    try:
        source = store.get_result_page_source(account, library, thread, latest, revision)
    except (WorkspaceStoreConflict, WorkspaceStoreMissing):
        return None
    summary = source['summary']
    return summary if summary['total'] > 0 and 'pending_intent' not in summary else None


def _story_plan_turn(engine, token, library, plan, parent, current, now, *, language, reply_length):
    from datetime import datetime
    from .assistant_query_plan import plan_query
    from .search_refinement import plan_location_answer
    from .search_policy import requires_exclusion_clarification

    if plan.search is None:
        if (parent is None or parent['version'] != engine.search_version or
                parent['context'] != current):
            return None
        result = _turn_result(engine, token, library, parent, recovered=False)
        result['reply'] = assistant_engine._restored_search_reply(result, language, reply_length)
        return result
    if requires_exclusion_clarification(plan.search):
        return None
    trip = story_trip_search(plan.search)
    words, media = trip if trip is not None else (plan.search, None)
    entities = engine.call('entities', token, library, lambda: False, {'words': words})
    stamp = datetime.fromtimestamp(now)
    if trip is not None:
        # A named trip is a location query, never a free-text or date guess.
        decision = plan_location_answer(words, now=stamp, entities=entities,
                                        previous_filters={'media': media})
    else:
        decision = plan_query(words, now=stamp, entities=entities,
                              previous_filters=None, refine=False)
    if decision is None or decision.status != 'ready' or not decision.filters:
        return None
    source = {}
    result = assistant_engine._search_reply(engine, token, library, entities['binding'],
        decision.filters, source, language, reply_length)
    result['version'] = result['context']['search_version'] = engine.search_version
    return result


@router.post('/assistant/workspace/v1/threads/{thread_id}/turns')
async def create_turn(request: Request, thread_id: str):
    body = await _body(request, {'library_id', 'request_id', 'expected_revision', 'text', 'accepts', 'memory_parent'},
                       required={'library_id', 'request_id', 'expected_revision', 'text'},
                       maximum=20 * 1024)
    scene_opt_in = _single(request, 'x-photohouse-search-version') == '4'
    if scene_opt_in and (body.get('accepts') != ['scene_search_v1'] or 'memory_parent' in body):
        raise WorkspaceInvalid()
    agent_opt_in = body.get('accepts') == ['agent_media_search_v1']
    memory_opt_in = 'accepts' in body and not scene_opt_in and not agent_opt_in
    memory_actions_opt_in = False
    library, selected = _library(body['library_id']), _thread_id(thread_id)
    ident, revision = _thread_id(body['request_id']), _revision(body['expected_revision'])
    words = _turn_text(body['text'])
    parent = None
    if 'memory_parent' in body:
        raw_parent = body['memory_parent']
        if (type(raw_parent) is not dict or
                set(raw_parent) != {'request_id', 'revision'}):
            raise WorkspaceInvalid()
        parent_id = _thread_id(raw_parent['request_id'])
        parent_revision = raw_parent['revision']
        if (type(parent_revision) is not int or not 1 <= parent_revision <= MAX_REVISION):
            raise WorkspaceInvalid()
        parent = {'request_id': parent_id, 'revision': parent_revision}
        if parent_revision != revision:
            raise WorkspaceStoreConflict()
    account = await _principal(request, library)
    token, _mode = credentials_from_request(request)
    access, engine = assistant_engine._engine(request)
    if engine is None:
        raise WorkspaceStoreUnavailable()
    header_id = _single(request, 'x-photohouse-request-id')
    if header_id is not None and header_id != ident:
        raise WorkspaceInvalid()
    journal_parent = _single(request, 'x-photohouse-parent-request-id')
    if journal_parent is not None:
        _thread_id(journal_parent)
    store = _workspace(request)
    # Negotiation changes never reinterpret a previously owned request. Keep
    # the store's original text/revision collision checks on this GET-like path.
    prior = await _call(store, 'begin_turn', account, library, selected, ident,
                        revision, words, existing_only=True)
    supervisor = getattr(request.app.state, 'assistant_agent_supervisor', None)
    identity = AgentIdentity(account, library, selected, ident, revision, words)
    operation = supervisor.lookup(identity) if supervisor is not None else None
    if operation is not None and (prior is None or prior['status'] == 'pending'):
        return await _agent_response(request, account, library, operation)
    if prior is not None:
        return await _turn_envelope(request, account, library, prior, recovered=True)
    if agent_opt_in:
        if (_single(request, 'x-photohouse-search-version') != '2' or
                'memory_parent' in body):
            raise WorkspaceInvalid()
        if supervisor is None:
            raise AgentUnavailable()
        journal = _journal(request)
        try:
            operation = supervisor.submit(identity, lambda operation: _agent_turn(operation,
                store=store, access=access, engine=engine, token=token,
                journal=journal, journal_parent=journal_parent))
        except AgentUnavailable:
            # Recheck durable ownership after the preceding asynchronous lookup.
            prior = await _call(store, 'begin_turn', account, library, selected, ident,
                                revision, words, existing_only=True)
            operation = supervisor.lookup(identity)
            if operation is not None and (prior is None or prior['status'] == 'pending'):
                return await _agent_response(request, account, library, operation)
            if prior is not None:
                return await _turn_envelope(request, account, library, prior, recovered=True)
            raise
        return await _agent_response(request, account, library, operation)
    if parent is not None and not memory_opt_in:
        raise WorkspaceInvalid()
    if memory_opt_in:
        if (type(body['accepts']) is not list or body['accepts'] not in (
                ['saved_memory_cards_v1'],
                ['saved_memory_cards_v1', 'saved_memory_actions_v1'])):
            raise WorkspaceInvalid()
        memory_actions_opt_in = body['accepts'] == ['saved_memory_cards_v1', 'saved_memory_actions_v1']
        _saved_memory_enabled(request)
    search_version = _single(request, 'x-photohouse-search-version')
    story_version = _single(request, STORY_PLAN_HEADER)
    if story_version not in (None, '1'):
        raise WorkspaceInvalid()
    story_plan = (split_story_plan(words) if story_version == '1' and
                  search_version in ('2', '3') and parent is None else None)
    story_parent = None
    story_template = None
    if story_plan is not None and story_plan.search is None and revision:
        story_parent = await run_in_threadpool(_story_plan_parent, store, account,
                                               library, selected, revision)
    begin_options = {'require_resolved_scope': True} if scene_opt_in else {}
    row = await _call(store, 'begin_turn', account, library, selected, ident, revision, words,
                      **begin_options)
    if row['replayed']:
        return await _turn_envelope(request, account, library, row, recovered=True)
    lease = row['lease_id']
    committed = False
    journal_started = False
    journal = None
    anchored_cards = []
    turn_scopes = ExitStack()
    try:
        journal = _journal(request)
        if journal is not None:
            await run_in_threadpool(journal.begin, account, library, 'turn', ident, journal_parent, words)
            journal_started = True
            await run_in_threadpool(journal.stage, ident, 'action_started')
        preferences = await _call(store, 'get_preferences', account)
        memory_access = _memory_runtime(request) if memory_opt_in else None
        followup = parse_saved_memory_followup(words) if memory_opt_in else None
        if followup is None and parent is not None:
            followup = parse_memory_continuation(words)
        if followup is None and memory_actions_opt_in:
            followup = parse_saved_memory_action(words)
        if followup is not None:
            followup_locale = _memory_language(words, preferences['locale'])
            resolved = followup
            if parent is not None:
                anchored_cards, resolved = await run_in_threadpool(_saved_memory_followup_parent,
                    store, account, library, selected, parent['request_id'], revision, followup)
            memory_outcome = await run_in_threadpool(_memory_followup,
                memory_access, token, library, followup_locale, resolved, anchored_cards)
        else:
            memory_outcome = (await run_in_threadpool(_memory_command, memory_access, token, library,
                               words, preferences['locale']) if memory_opt_in else None)
        if memory_outcome is None:
            if scene_opt_in:
                result = await run_in_threadpool(engine.search, token, library, words,
                    row['context'], language=preferences['locale'])
                pending_intent = None
            else:
                turn_scopes.enter_context(_result_read_scope(engine))
                if story_plan is None:
                    result, pending_intent = await run_in_threadpool(_workspace_search_turn,
                        engine, token, library, words, row['context'], access.clock,
                        language=preferences['locale'], pending_intent=row.get('pending_intent'),
                        prior_search=row.get('prior_search'), result_focus=row.get('result_focus'),
                        reply_length=preferences['reply_length'])
                else:
                    lang = preferences['locale'] or assistant_engine._language(words)
                    result = await run_in_threadpool(_story_plan_turn, engine, token, library,
                        story_plan, story_parent, row['context'], access.clock(),
                        language=lang, reply_length=preferences['reply_length'])
                    pending_intent = None
                    if result is None:
                        reply = ('请先查找有明确条件的照片或视频，再准备故事。' if lang == 'zh' else
                                 'First search for photos or videos with clear filters, then ask to prepare a story.')
                        result = dict(version=engine.search_version, kind='clarification', reply=reply,
                                      context=None, filters=None, items=[], total=0, has_more=False, effect=None)
                    else:
                        story_template = story_plan.template
            summary = {key: value for key, value in result.items() if key not in ('items', 'interpretation', 'semantic')}
            if pending_intent is not None:
                summary['pending_intent'] = pending_intent
            context = result['context']
            cards = ([] if context is None else [dict(type='media', id=item['id'],
                     revision=context['binding'], fingerprint=context['fingerprint'])
                     for item in result['items']])
        else:
            result = memory_outcome.fresh_result()
            summary = memory_outcome.legacy_summary()
            cards = memory_outcome.store_card_refs()
            _saved_memory_enabled(request)
            await run_in_threadpool(_validate_memory_outcome, memory_access, token, library,
                                    memory_outcome)
        if await _principal(request, library) != account:
            raise AccessDenied()
        if followup is not None and parent is not None:
            latest = await run_in_threadpool(_saved_memory_followup_parent,
                store, account, library, selected, parent['request_id'], revision, followup)
            if latest != (anchored_cards, resolved):
                raise WorkspaceStoreConflict()
        row = await _call(store, 'complete_turn', account, library, selected, ident,
                          lease, summary, cards, [ident] if journal_started else [])
        committed = row['status'] == 'completed'
        if journal_started:
            await run_in_threadpool(journal.finish, ident,
                'succeeded' if committed else 'failed', http_status=200 if committed else 409,
                error=None if committed else row['error_code'],
                kind=summary['kind'] if committed else None,
                total=summary['total'] if committed else None)
        response = await _turn_envelope(request, account, library, row, recovered=False,
            memory_outcome=memory_outcome if committed else None, turn_engine=engine,
            story_template=story_template)
        if journal is not None:
            response.headers['X-PhotoHouse-Request-Id'] = ident
        response.headers['X-PhotoHouse-Tracking'] = 'enabled' if journal is not None else 'disabled'
        if journal_started:
            response.headers['X-PhotoHouse-Receipt-Status'] = 'succeeded' if committed else 'failed'
        return response
    except BaseException as exc:
        failed = None
        if not committed:
            try:
                failed = await asyncio.shield(_call(store, 'fail_turn', account, library, selected,
                                           ident, lease, _error_code(exc)))
            except Exception:
                # A hard shutdown leaves a bounded lease, not permission to
                # regenerate the same request. Readback reconciles its expiry.
                pass
        unsupported_receipt = (scene_opt_in and isinstance(exc, discovery_engine.DiscoveryQueryUnsupported)
            and failed is not None and failed['status'] == 'failed'
            and failed['error_code'] == 'scene_query_unsupported')
        journal_failure_confirmed = False
        if journal_started and not committed:
            try:
                await asyncio.shield(run_in_threadpool(journal.finish, ident, 'failed',
                    http_status=499 if isinstance(exc, asyncio.CancelledError) else 200 if unsupported_receipt else 503,
                    error=(failed and failed.get('error_code')) or _error_code(exc)))
                journal_failure_confirmed = True
            except Exception:
                pass
        if unsupported_receipt:
            # Only the durable terminal receipt resolves this attempt. An
            # unconfirmed failure keeps the normal recovery path instead.
            response = await _turn_envelope(request, account, library, failed, recovered=False)
            if journal is not None:
                response.headers['X-PhotoHouse-Request-Id'] = ident
            response.headers['X-PhotoHouse-Tracking'] = 'enabled' if journal is not None else 'disabled'
            if journal_started:
                response.headers['X-PhotoHouse-Receipt-Status'] = 'failed' if journal_failure_confirmed else 'received'
            return response
        raise
    finally:
        turn_scopes.close()


@router.get('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}')
async def read_turn(request: Request, thread_id: str, request_id: str):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    row = await _call(_workspace(request), 'get_turn', account, library,
                      _thread_id(thread_id), _thread_id(request_id))
    return await _turn_envelope(request, account, library, row, recovered=True)


@router.post('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/discard')
async def discard_turn(request: Request, thread_id: str, request_id: str):
    body = await _body(request, {'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    account = await _principal(request, library)
    selected_thread, selected_request = _thread_id(thread_id), _thread_id(request_id)
    revision = _revision(body['expected_revision'])
    discarded = await _call(_workspace(request), 'discard_turn', account, library,
                            selected_thread, selected_request, revision)
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'version': 1, 'thread_id': selected_thread,
                         'request_id': selected_request, 'revision': revision,
                         'discarded': discarded}, headers=PRIVACY_HEADERS)


async def reply_speech(request: Request, thread_id: str, turn_id: str):
    body = await _body(request, {'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    expected_revision = _revision(body['expected_revision'])
    selected_thread = _thread_id(thread_id)
    selected_turn = _thread_id(turn_id)
    _store, _journal_value, tts = _reply_speech_dependencies(request)

    token, _mode = credentials_from_request(request)
    account = await _principal(request, library)
    speech_id = _single(request, 'x-photohouse-request-id')
    parent_id = _single(request, 'x-photohouse-parent-request-id')
    try:
        speech_id = assistant_engine.request_id(speech_id)
        parent_id = assistant_engine.request_id(parent_id)
    except ValueError:
        raise WorkspaceInvalid() from None
    if speech_id == selected_turn or parent_id != selected_turn:
        raise WorkspaceInvalid()

    turn = await _call(_store, 'get_turn', account, library, selected_thread, selected_turn)
    if turn.get('status') != 'completed' or type(turn.get('result_summary')) is not dict:
        raise WorkspaceStoreConflict()
    current = await _call(_store, 'get_thread', account, library, selected_thread)
    thread_revision = current['thread']['revision']
    if (thread_revision != expected_revision or turn.get('revision') != expected_revision):
        raise WorkspaceStoreConflict()
    exchange = next((item for item in current['exchanges']
                     if item.get('request_id') == selected_turn), None)
    if exchange is None or exchange.get('revision') != turn.get('revision'):
        raise WorkspaceStoreConflict()
    typed_memory = any(card.get('type') in {'story', 'memoir'} for card in exchange.get('cards', []))
    summary = turn['result_summary']
    if summary.get('kind') not in {'results', 'clarification', 'unsupported'} or summary.get('effect') is not None:
        raise WorkspaceInvalid()
    reply = summary.get('reply')
    try:
        reply_bytes = reply.encode('utf-8') if type(reply) is str else b''
    except UnicodeError:
        raise WorkspaceInvalid() from None
    if not reply_bytes or not reply.strip() or len(reply_bytes) > 600:
        raise WorkspaceInvalid()

    access, engine = assistant_engine._engine(request)
    if typed_memory:
        _saved_memory_enabled(request)
        await run_in_threadpool(_validate_saved_speech_references, _memory_runtime(request),
                                token, library, exchange['cards'])
    if summary.get('context') is not None:
        if engine is None:
            raise WorkspaceStoreUnavailable()
        # Re-read the currently authorized result set. The persisted summary is
        # never trusted as current source state and no client context is accepted.
        await run_in_threadpool(_turn_result, engine, token,
                                library, summary, recovered=True)

    # The shared assistant route owns durable receipt completion and privacy
    # headers. Journal.begin verifies a successful parent turn in this scope.
    await assistant_engine._begin(request, access, token, library, 'speech')
    await assistant_engine._stage(request, 'validated')
    await assistant_engine._stage(request, 'provider_started')
    language = assistant_engine._language(reply)
    audio = await run_in_threadpool(tts.synthesize, reply, language)
    if not valid_reply_wav(audio):
        raise AssistantSpeechUnavailable()
    await assistant_engine._stage(request, 'provider_completed')

    if await _principal(request, library) != account:
        raise AccessDenied()
    latest_store, latest_journal, latest_tts = _reply_speech_dependencies(request)
    if latest_store is not _store or latest_journal is not _journal_value or latest_tts is not tts:
        raise WorkspaceStoreConflict()
    latest = await _call(_store, 'get_thread', account, library, selected_thread)
    if latest['thread']['revision'] != expected_revision:
        raise WorkspaceStoreConflict()
    if typed_memory:
        _saved_memory_enabled(request)
        await run_in_threadpool(_validate_saved_speech_references, _memory_runtime(request),
                                token, library, exchange['cards'])
    if summary.get('context') is not None:
        # Close source drift that occurred while local synthesis was running.
        await run_in_threadpool(_turn_result, engine, token,
                                library, summary, recovered=True)
    return Response(content=audio, media_type='audio/wav',
                    headers=dict(PRIVACY_HEADERS, **assistant_engine._playback_headers(request)))


router.add_api_route(
    '/assistant/workspace/v1/threads/{thread_id}/requests/{turn_id}/speech',
    reply_speech, methods=['POST'], route_class_override=PrivateReplySpeechRoute)


def _saved_memory_reading_source(access, token, library, reference):
    """Resolve the authorized first story chapter or memoir introduction."""
    try:
        envelope = _saved_memory_reader(access, token, library, reference)
    except (AccessDenied, TransportError, WorkspaceInvalid, WorkspaceStoreConflict,
            WorkspaceStoreMissing, WorkspaceStoreUnavailable, AssistantSpeechUnavailable):
        raise
    except Exception:
        raise AssistantSpeechUnavailable() from None
    if (type(envelope) is not dict or set(envelope) != {'version', 'kind', 'reader'} or
            envelope.get('version') != 1 or envelope.get('kind') != reference.get('type') or
            type(envelope.get('reader')) is not dict):
        raise AssistantSpeechUnavailable()
    reader = envelope['reader']
    if reader.get('id') != reference.get('id'):
        raise AssistantSpeechUnavailable()
    if envelope['kind'] == 'story':
        chapters = reader.get('chapters')
        if type(chapters) is not list or not chapters or type(chapters[0]) is not dict:
            raise AssistantSpeechUnavailable()
        text = chapters[0].get('narration')
    elif envelope['kind'] == 'memoir':
        if reader.get('type') != 'memoir':
            raise AssistantSpeechUnavailable()
        text = reader.get('introduction')
    else:
        raise AssistantSpeechUnavailable()
    if type(text) is not str or not text.strip():
        raise AssistantSpeechUnavailable()
    try:
        text.encode('utf-8')
    except UnicodeError:
        raise AssistantSpeechUnavailable() from None
    for char in text:
        if char in '\n\t\u200c\u200d' or unicodedata.category(char) in {'Zs', 'Zl', 'Zp'}:
            continue
        if not char.isprintable():
            raise AssistantSpeechUnavailable()
    return text


def _saved_memory_reading_text(access, token, library, reference):
    """Return the bounded saved story opening or memoir introduction verbatim."""
    text = _saved_memory_reading_source(access, token, library, reference)

    clipped = []
    encoded_size = 0
    for char in text:
        if len(clipped) >= 240:
            break
        try:
            char_size = len(char.encode('utf-8'))
        except UnicodeError:
            raise AssistantSpeechUnavailable() from None
        if encoded_size + char_size > 600:
            break
        clipped.append(char)
        encoded_size += char_size
    result = ''.join(clipped)
    if not result.strip():
        raise AssistantSpeechUnavailable()
    return result


def _saved_memory_reading_segment(access, token, library, reference, segment):
    source = _saved_memory_reading_source(access, token, library, reference)
    try:
        sections = saved_reading_segments(source)
    except ValueError:
        raise AssistantSpeechUnavailable() from None
    if segment >= len(sections):
        raise WorkspaceStoreMissing()
    return sections[segment], len(sections), source.encode('utf-8')


async def _saved_memory_reading_speech(request: Request, thread_id: str,
                                      turn_id: str, ordinal: str, *, segment: str | None = None):
    body = await _body(request, {'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    expected_revision = _revision(body['expected_revision'])
    selected_thread = _thread_id(thread_id)
    selected_turn = _thread_id(turn_id)
    if (type(ordinal) is not str or
            re.fullmatch(r'(?:0|[1-9][0-9]*)', ordinal) is None or
            len(ordinal) > 2 or int(ordinal) > MAX_MEMORY_READER_ORDINAL):
        raise WorkspaceInvalid()
    selected_ordinal = int(ordinal)
    selected_segment = None
    if segment is not None:
        if (type(segment) is not str or len(segment) > 3 or
                re.fullmatch(r'(?:0|[1-9][0-9]*)', segment) is None or int(segment) >= MAX_SEGMENTS):
            raise WorkspaceInvalid()
        selected_segment = int(segment)
    store, journal, tts = _reply_speech_dependencies(request)
    _saved_memory_enabled(request)

    token, _mode = credentials_from_request(request)
    account = await _principal(request, library)
    speech_id = _single(request, 'x-photohouse-request-id')
    parent_id = _single(request, 'x-photohouse-parent-request-id')
    try:
        speech_id = assistant_engine.request_id(speech_id)
        parent_id = assistant_engine.request_id(parent_id)
    except ValueError:
        raise WorkspaceInvalid() from None
    if speech_id == selected_turn or parent_id != selected_turn:
        raise WorkspaceInvalid()

    turn = await _call(store, 'get_turn', account, library, selected_thread, selected_turn)
    if (turn.get('status') != 'completed' or type(turn.get('result_summary')) is not dict or
            turn.get('result_summary', {}).get('kind') != 'results' or
            turn.get('result_summary', {}).get('effect') is not None):
        raise WorkspaceStoreConflict()
    current = await _call(store, 'get_thread', account, library, selected_thread)
    if (current['thread']['revision'] != expected_revision or
            turn.get('revision') != expected_revision):
        raise WorkspaceStoreConflict()
    refs, _ = await run_in_threadpool(_saved_memory_followup_parent, store, account,
        library, selected_thread, selected_turn, expected_revision)
    if selected_ordinal >= len(refs):
        raise WorkspaceStoreMissing()

    access, engine = assistant_engine._engine(request)
    if engine is None:
        raise WorkspaceStoreUnavailable()
    _saved_memory_enabled(request)
    await run_in_threadpool(_validate_saved_speech_references_for_reading,
                            _memory_runtime(request), token, library, refs)
    if selected_segment is None:
        source_text = await run_in_threadpool(_saved_memory_reading_text,
            _memory_runtime(request), token, library, refs[selected_ordinal])
        source_bytes = source_text.encode('utf-8')
        segment_count = None
    else:
        source_text, segment_count, source_bytes = await run_in_threadpool(_saved_memory_reading_segment,
            _memory_runtime(request), token, library, refs[selected_ordinal], selected_segment)

    await assistant_engine._begin(request, access, token, library, 'speech')
    await assistant_engine._stage(request, 'validated')
    await assistant_engine._stage(request, 'provider_started')
    # Keep one inferred narration language across mixed-language segments,
    # including a Latin-only prefix of a Chinese section.
    language_source = source_text if selected_segment is None else source_bytes.decode('utf-8')
    audio = await run_in_threadpool(tts.synthesize, source_text,
                                    assistant_engine._language(language_source))
    if not valid_reply_wav(audio):
        raise AssistantSpeechUnavailable()
    await assistant_engine._stage(request, 'provider_completed')

    if await _principal(request, library) != account:
        raise AccessDenied()
    _saved_memory_enabled(request)
    latest_store, latest_journal, latest_tts = _reply_speech_dependencies(request)
    if latest_store is not store or latest_journal is not journal or latest_tts is not tts:
        raise WorkspaceStoreConflict()
    latest_turn = await _call(store, 'get_turn', account, library, selected_thread, selected_turn)
    latest_refs, _ = await run_in_threadpool(_saved_memory_followup_parent, store,
        account, library, selected_thread, selected_turn, expected_revision)
    if (latest_turn.get('status') != 'completed' or
            latest_turn.get('revision') != expected_revision or latest_refs != refs):
        raise WorkspaceStoreConflict()
    await run_in_threadpool(_validate_saved_speech_references_for_reading,
                            _memory_runtime(request), token, library, latest_refs)
    if selected_segment is None:
        latest_text = await run_in_threadpool(_saved_memory_reading_text,
            _memory_runtime(request), token, library, latest_refs[selected_ordinal])
        latest_source_bytes = latest_text.encode('utf-8')
        latest_count = None
    else:
        latest_text, latest_count, latest_source_bytes = await run_in_threadpool(_saved_memory_reading_segment,
            _memory_runtime(request), token, library, latest_refs[selected_ordinal], selected_segment)
    if latest_source_bytes != source_bytes or latest_text != source_text or latest_count != segment_count:
        raise WorkspaceStoreConflict()
    headers = dict(PRIVACY_HEADERS, **assistant_engine._playback_headers(request))
    if selected_segment is not None:
        headers['X-PhotoHouse-Reading-Segment'] = str(selected_segment)
        headers['X-PhotoHouse-Reading-Segment-Count'] = str(segment_count)
    return Response(content=audio, media_type='audio/wav',
                    headers=headers)


async def saved_memory_reading_speech(request: Request, thread_id: str,
                                      turn_id: str, ordinal: str):
    return await _saved_memory_reading_speech(request, thread_id, turn_id, ordinal)


router.add_api_route(
    '/assistant/workspace/v1/threads/{thread_id}/requests/{turn_id}/memory-cards/{ordinal}/speech',
    saved_memory_reading_speech, methods=['POST'], route_class_override=PrivateReplySpeechRoute)


async def saved_memory_segment_speech(request: Request, thread_id: str,
                                      turn_id: str, ordinal: str, segment: str):
    return await _saved_memory_reading_speech(request, thread_id, turn_id, ordinal, segment=segment)


router.add_api_route(
    '/assistant/workspace/v1/threads/{thread_id}/requests/{turn_id}/memory-cards/{ordinal}/segments/{segment}/speech',
    saved_memory_segment_speech, methods=['POST'], route_class_override=PrivateReplySpeechRoute)


@router.get('/assistant/workspace/v1/scene-search-capabilities')
async def scene_search_capabilities(request: Request):
    from .semantic_search import SemanticSearchRuntime
    query = _query(request, {'library_id'}, {'library_id'})
    await _principal(request, _library(query['library_id']))
    _workspace(request)
    semantic = getattr(request.app.state, 'semantic_search_runtime', None)
    available = (getattr(request.app.state, 'assistant_semantic_search_enabled', False) is True
                 and type(semantic) is SemanticSearchRuntime
                 and semantic.discovery is getattr(request.app.state, 'discovery_runtime', None))
    return JSONResponse({'version': 1, 'available': available,
                         'search_version': 4, 'media': ['image']}, headers=PRIVACY_HEADERS)


def _scene_page_runtime_ready(request, semantic, store, *, allow_query=False):
    from .semantic_search import SemanticSearchRuntime
    try:
        access = _runtime(request, allow_query=allow_query)
    except Exception:
        return False
    return (getattr(request.app.state, 'assistant_enabled', False) is True and
            getattr(request.app.state, 'assistant_workspace_healthy', False) is True and
            getattr(request.app.state, 'assistant_workspace_store', None) is store and
            type(store) is AssistantWorkspaceStore and
            getattr(request.app.state, 'assistant_semantic_search_enabled', False) is True and
            type(semantic) is SemanticSearchRuntime and
            getattr(request.app.state, 'semantic_search_runtime', None) is semantic and
            getattr(request.app.state, 'discovery_runtime', None) is semantic.discovery and
            semantic.discovery.access is access)


def _result_page_runtime_ready(request, engine, store, *, allow_query=False):
    from .assistant_search import SearchRuntime
    from .discovery_transport import DiscoveryRuntime
    try:
        access = _runtime(request, allow_query=allow_query)
    except Exception:
        return False
    discovery = getattr(request.app.state, 'discovery_runtime', None)
    engine_matches = ((type(engine) is DiscoveryRuntime and engine is discovery) or
                      (isinstance(engine, SearchRuntime) and engine.runtime is discovery))
    return (getattr(request.app.state, 'assistant_enabled', False) is True and
            getattr(request.app.state, 'assistant_workspace_healthy', False) is True and
            getattr(request.app.state, 'assistant_workspace_store', None) is store and
            type(store) is AssistantWorkspaceStore and
            type(discovery) is DiscoveryRuntime and engine_matches and
            discovery.access is access)


def _current_result_runtime_ready(request, engine, store, version, *, allow_query=True):
    if version == 4:
        from .assistant_scene_search import SceneSearchRuntime
        return (type(engine) is SceneSearchRuntime and
                _scene_page_runtime_ready(request, engine.semantic, store,
                                          allow_query=allow_query))
    from .assistant_search import SearchRuntime
    if version in (2, 3):
        return (isinstance(engine, SearchRuntime) and engine.search_version == version and
                _result_page_runtime_ready(request, engine, store, allow_query=allow_query))
    from .discovery_transport import DiscoveryRuntime
    return (type(engine) is DiscoveryRuntime and
            _result_page_runtime_ready(request, engine, store, allow_query=allow_query))


def _result_read_scope(engine, *, reuse_from=None):
    # Sequential threadpool calls inherit this request's ContextVar. Each
    # still reauthorizes and hashes fresh sources before using derived facts.
    from .assistant_search import SearchRuntime
    return engine.turn_scope(reuse_from=reuse_from) if isinstance(engine, SearchRuntime) else nullcontext()


@router.get('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/current-result')
async def current_result(request: Request, thread_id: str, request_id: str):
    query = _query(request, {'library_id', 'expected_revision'},
                   {'library_id', 'expected_revision'})
    library = _library(query['library_id'])
    revision = _canonical_revision(query['expected_revision'])
    selected_thread = _thread_id(thread_id)
    selected_request = _thread_id(request_id)
    version_header = _single(request, 'x-photohouse-search-version')
    version = 1 if version_header in (None, '1') else int(version_header)
    if version not in (1, 2, 3, 4):
        raise WorkspaceInvalid()

    account = await _principal(request, library)
    store = _workspace(request)
    access, engine = assistant_engine._engine(request)
    if not _current_result_runtime_ready(request, engine, store, version):
        raise WorkspaceStoreUnavailable()
    if access is None:
        raise WorkspaceStoreUnavailable()
    token, _mode = credentials_from_request(request, allow_query=True)
    source_reader = 'get_scene_page_source' if version == 4 else 'get_result_page_source'
    source = await _call(store, source_reader, account, library,
                         selected_thread, selected_request, revision)
    summary = source['summary']
    if (summary.get('version') != version or source['request'].get('revision') != revision or
            source['request'].get('request_id') != selected_request):
        raise WorkspaceStoreConflict()
    if await _principal(request, library) != account:
        raise AccessDenied()
    if not _current_result_runtime_ready(request, engine, store, version):
        raise discovery_engine.DiscoveryUnavailable()

    cancelled = threading.Event()

    async def watch_disconnect():
        while not cancelled.is_set():
            if await request.is_disconnected():
                cancelled.set()
                return
            await asyncio.sleep(.025)

    watcher = asyncio.create_task(watch_disconnect())
    try:
        def request_check():
            if cancelled.is_set():
                raise discovery_engine.DiscoveryCancelled()
            if not _current_result_runtime_ready(request, engine, store, version):
                raise discovery_engine.DiscoveryUnavailable()

        request_check()
        with _result_read_scope(engine):
            result = await run_in_threadpool(_turn_result, engine, token, library,
                                             summary, recovered=True,
                                             cancelled=cancelled.is_set)
            request_check()
            if version in (1, 2, 3):
                context = assistant_engine._context(summary['context'], library)
                await run_in_threadpool(engine.call, 'facets', token, library,
                    cancelled.is_set, {'facet': 'people', 'page': 1, 'page_size': 1,
                                       'binding': context['binding']})
                request_check()
        current = await _call(store, source_reader, account, library,
                              selected_thread, selected_request, revision)
        if current['source_identity'] != source['source_identity']:
            raise WorkspaceStoreConflict()
        if await _principal(request, library) != account:
            raise AccessDenied()
        request_check()
        response = JSONResponse({
            'version': 1, 'thread_id': selected_thread, 'request_id': selected_request,
            'status': 'completed', 'revision': revision, 'recovered': True,
            'error': None, 'result': result,
        }, headers=PRIVACY_HEADERS)
        if len(response.body) > MAX_RESPONSE_BYTES:
            raise WorkspaceStoreUnavailable()
        request_check()
        return response
    finally:
        cancelled.set()
        watcher.cancel()
        with suppress(asyncio.CancelledError):
            await watcher


@router.get('/assistant/workspace/v1/result-page-capabilities')
async def result_page_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    picks = _single(request, 'x-photohouse-pick-version')
    if picks not in (None, '1'):
        raise WorkspaceInvalid()
    library = _library(query['library_id'])
    account = await _principal(request, library)
    store = _workspace(request)
    from .discovery_transport import DiscoveryRuntime
    engine = getattr(request.app.state, 'discovery_runtime', None)
    available = _result_page_runtime_ready(request, engine, store, allow_query=True)
    if await _principal(request, library) != account:
        raise AccessDenied()
    available = available and _result_page_runtime_ready(request, engine, store, allow_query=True)
    if type(engine) is not DiscoveryRuntime:
        available = False
    return JSONResponse({'version': 1, 'available': bool(available), 'page_size': 20,
                         **({'earlier_picks': bool(available)} if picks else {})},
                        headers=PRIVACY_HEADERS)


@router.post('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/result-pages')
async def result_page(request: Request, thread_id: str, request_id: str):
    fields = {'version', 'library_id', 'expected_revision', 'page'}
    body = await _body(request, fields | {'pick_source'}, required=fields)
    # v1 always means the latest result. v2 checks one earlier source
    # against that same latest turn, with no client filters or asset list.
    version = body['version']
    if type(version) is not int or version != (2 if 'pick_source' in body else 1):
        raise WorkspaceInvalid()
    origin = {'pick_source': _thread_id(body['pick_source'])} if version == 2 else {}
    library = _library(body['library_id'])
    selected_thread = _thread_id(thread_id)
    selected_request = _thread_id(request_id)
    revision = _revision(body['expected_revision'])
    page = body['page']
    if type(page) is not int or not 1 <= page <= 5000:
        raise WorkspaceInvalid()

    account = await _principal(request, library)
    access, engine = assistant_engine._engine(request)
    store = _workspace(request)
    if not _result_page_runtime_ready(request, engine, store):
        raise WorkspaceStoreUnavailable()
    token, _mode = credentials_from_request(request)
    source = await _call(store, 'get_result_page_source', account, library,
                         selected_thread, selected_request, revision, **origin)
    summary = source['summary']
    context = assistant_engine._context(summary['context'], library)
    from .assistant_search import SearchRuntime
    from .discovery_transport import DiscoveryRuntime
    selected_version = engine.search_version if isinstance(engine, SearchRuntime) else 1
    if (summary['version'] != selected_version or
            source['request']['request_id'] != selected_request or
            source['request']['revision'] != revision or
            type(engine) is not DiscoveryRuntime and not isinstance(engine, SearchRuntime)):
        raise WorkspaceStoreConflict()
    total = context['total']
    page_count = (total + 19) // 20
    if (not origin and total <= 20) or page > page_count:
        raise WorkspaceStoreConflict()
    if await _principal(request, library) != account:
        raise AccessDenied()
    if not _result_page_runtime_ready(request, engine, store):
        raise discovery_engine.DiscoveryUnavailable()

    cancelled = threading.Event()

    async def watch_disconnect():
        while not cancelled.is_set():
            if await request.is_disconnected():
                cancelled.set()
                return
            await asyncio.sleep(.025)

    watcher = asyncio.create_task(watch_disconnect())
    try:
        def request_check():
            if cancelled.is_set():
                raise discovery_engine.DiscoveryCancelled()
            if not _result_page_runtime_ready(request, engine, store):
                raise discovery_engine.DiscoveryUnavailable()

        request_check()
        with _result_read_scope(engine):
            if origin and page == 1:
                # This also understands an exact-ID search and verifies
                # the first page against the stored order.
                found = await run_in_threadpool(assistant_engine._context_result,
                                               engine, token, library, context, cancelled.is_set)
            else:
                found = await run_in_threadpool(engine.call, 'search', token, library,
                    cancelled.is_set, {'binding': context['binding'], 'filters': context['filters'],
                                       'fingerprint': context['fingerprint'], 'page': page,
                                       'page_size': 20})
            request_check()
            expected_items = min(20, max(0, total - (page - 1) * 20))
            if (type(found) is not dict or found.get('binding') != context['binding'] or
                    found.get('fingerprint') != context['fingerprint'] or
                    found.get('page') != page or found.get('page_size') != 20 or
                    found.get('total') != total or type(found.get('has_more')) is not bool or
                    found.get('has_more') != (page * 20 < total) or
                    type(found.get('items')) is not list or len(found['items']) != expected_items):
                raise discovery_engine.DiscoveryChanged()
            items = assistant_engine._normalize_cards({'items': found['items']})['items']

            # Revalidate the original source binding after paging. This is a fresh
            # authorized read, not a parser/planner call or another result search.
            await run_in_threadpool(engine.call, 'facets', token, library, cancelled.is_set,
                {'facet': 'people', 'page': 1, 'page_size': 1, 'binding': context['binding']})
        current = await _call(store, 'get_result_page_source', account, library,
                              selected_thread, selected_request, revision, **origin)
        if current['source_identity'] != source['source_identity']:
            raise WorkspaceStoreConflict()
        if await _principal(request, library) != account:
            raise AccessDenied()
        request_check()
        response = JSONResponse({
            'version': version, **origin, 'library_id': library, 'thread_id': selected_thread,
            'request_id': selected_request, 'revision': revision,
            'search_version': selected_version, 'binding': context['binding'],
            'fingerprint': context['fingerprint'], 'page': page, 'page_size': 20,
            'total': total, 'has_more': found['has_more'], 'items': items,
        }, headers=PRIVACY_HEADERS)
        if len(response.body) > MAX_RESPONSE_BYTES:
            raise discovery_engine.DiscoveryUnavailable()
        request_check()
        return response
    finally:
        cancelled.set()
        watcher.cancel()
        with suppress(asyncio.CancelledError):
            await watcher


@router.get('/assistant/workspace/v1/scene-page-capabilities')
async def scene_page_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    store = _workspace(request)
    from .semantic_search import SemanticSearchRuntime
    semantic = getattr(request.app.state, 'semantic_search_runtime', None)
    available = _scene_page_runtime_ready(request, semantic, store, allow_query=True)
    if await _principal(request, library) != account:
        raise AccessDenied()
    # A replacement while authorization was being checked must not be
    # advertised as an available continuation runtime.
    available = available and _scene_page_runtime_ready(request, semantic, store, allow_query=True)
    return JSONResponse({'version': 1, 'available': bool(available), 'page_size': 20},
                        headers=PRIVACY_HEADERS)


@router.post('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/scene-pages')
async def scene_page(request: Request, thread_id: str, request_id: str):
    body = await _body(request, {'version', 'library_id', 'expected_revision', 'page',
                                 'ranking_sha256'},
                       required={'version', 'library_id', 'expected_revision', 'page'})
    if type(body['version']) is not int or body['version'] != 1:
        raise WorkspaceInvalid()
    library = _library(body['library_id'])
    selected_thread = _thread_id(thread_id)
    selected_request = _thread_id(request_id)
    revision = _revision(body['expected_revision'])
    page = body['page']
    if type(page) is not int or not 1 <= page <= 5000:
        raise WorkspaceInvalid()
    ranking_sha256 = body.get('ranking_sha256')
    if 'ranking_sha256' in body and (
            type(ranking_sha256) is not str or
            re.fullmatch(r'[0-9a-f]{64}', ranking_sha256) is None):
        raise WorkspaceInvalid()

    account = await _principal(request, library)
    access, engine = assistant_engine._engine(request)
    from .assistant_scene_search import SceneSearchRuntime
    if type(engine) is not SceneSearchRuntime or not _scene_page_runtime_ready(
            request, engine.semantic, getattr(request.app.state, 'assistant_workspace_store', None)):
        raise WorkspaceStoreUnavailable()
    token, _mode = credentials_from_request(request)
    store = _workspace(request)
    source = await _call(store, 'get_scene_page_source', account, library,
                         selected_thread, selected_request, revision)
    if await _principal(request, library) != account:
        raise AccessDenied()
    if not _scene_page_runtime_ready(request, engine.semantic, store):
        raise discovery_engine.DiscoveryUnavailable()

    cancelled = threading.Event()
    async def watch_disconnect():
        while not cancelled.is_set():
            if await request.is_disconnected():
                cancelled.set()
                return
            await asyncio.sleep(.025)

    watcher = asyncio.create_task(watch_disconnect())
    try:
        def release_check():
            if not _scene_page_runtime_ready(request, engine.semantic, store):
                raise discovery_engine.DiscoveryUnavailable()

        request_check = engine.deadline(cancelled.is_set, release_check)
        result = await run_in_threadpool(engine.page, token, library,
            selected_request, revision, page, ranking_sha256, source,
            cancelled.is_set, release_check, request_check)
        current = await _call(store, 'get_scene_page_source', account, library,
                              selected_thread, selected_request, revision)
        if current['source_identity'] != source['source_identity']:
            raise WorkspaceStoreConflict()
        if await _principal(request, library) != account:
            raise AccessDenied()
        # The scene runtime may impose a stricter pilot-owner boundary than
        # ordinary library membership. Recheck it after the final awaited
        # source read so a role change during ranking cannot release cards.
        request_check()
        await run_in_threadpool(engine.semantic.authorize, token, library)
        request_check()
        # Reuse the same deadline/cancellation closure across ranking and the
        # final awaited source/principal checks; a disconnect while either
        # await is pending must still suppress the cards.
        request_check()
        response = JSONResponse(result, headers=PRIVACY_HEADERS)
        if len(response.body) > min(MAX_RESPONSE_BYTES, engine.semantic.budget.response_bytes):
            raise discovery_engine.DiscoveryUnavailable()
        request_check()
        return response
    finally:
        cancelled.set()
        watcher.cancel()
        with suppress(asyncio.CancelledError):
            await watcher


STORY_ORDER_PROFILE = 'agent_story_order_v1'


def _story_order_available(supervisor):
    return (supervisor is not None and supervisor.healthy and not supervisor.closed
            and getattr(supervisor.runtime, 'story_order_enabled', False) is True
            and all(callable(getattr(supervisor.runtime, method, None))
                    for method in ('bind_scope', 'suggest_order', 'cleanup')))


async def _classify_story_order(operation, *, store, access, token):
    """Single ephemeral inference with the same ownership limits as agent search."""
    from .agent_decision import validate_story_order
    identity = operation.identity
    operation.start()
    operation.bind(secrets.token_urlsafe(24))

    def current_source():
        operation.check()
        if _authorize(access, token, identity.library_id) != identity.account_id:
            raise AccessDenied()
        return store.get_result_page_source(
            identity.account_id, identity.library_id, identity.thread_id,
            identity.source_request_id, identity.expected_revision)['source_identity']

    original = await operation.call(current_source)
    operation.check()
    runtime = operation.owner.runtime
    runtime.bind_scope(operation.scope)
    operation.runtime_started = True
    try:
        result = await operation.wait(operation.spawn(
            runtime.suggest_order(identity.text, operation.invalidation)))
        choice = validate_story_order(result)
    except Exception:
        raise AgentUnavailable() from None
    if original != await operation.call(current_source):
        raise WorkspaceStoreConflict()
    operation.check()
    return choice


async def _wait_for_preview(request, operation):
    # Both preview handlers have already consumed the entire POST body.
    # A zero-duration disconnect poll can miss every event on a transport
    # that yields before returning a message. Wait on the actual receive,
    # without cancelling the supervisor's work or a second order waiter.
    if operation.result.done():
        return operation.result.result()
    connection = asyncio.create_task(request.receive())
    try:
        done, _ = await asyncio.wait((connection, operation.result), return_when=asyncio.FIRST_COMPLETED)
        if connection in done:
            if connection.result().get('type') != 'http.disconnect':
                raise WorkspaceInvalid()
            raise discovery_engine.DiscoveryCancelled()
        return operation.result.result()
    finally:
        connection.cancel()
        await asyncio.gather(connection, return_exceptions=True)


@router.post('/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/story-order')
async def suggest_story_order(request: Request, thread_id: str, request_id: str):
    """Classify an instruction only. Picks, dates and the approval stay on the device."""
    from .agent_decision import validate_story_order_text
    body = await _body(request, {'library_id', 'expected_revision', 'plan_id', 'text'})
    library = _library(body['library_id'])
    selected, source = _thread_id(thread_id), _thread_id(request_id)
    plan, revision = _thread_id(body['plan_id']), _revision(body['expected_revision'])
    if plan == source:
        raise WorkspaceInvalid()
    try:
        words = validate_story_order_text(_turn_text(body['text']))
    except ValueError:
        raise WorkspaceInvalid() from None
    account = await _principal(request, library)
    store = _workspace(request)
    supervisor = getattr(request.app.state, 'assistant_agent_supervisor', None)
    if not _story_order_available(supervisor):
        raise AgentUnavailable()
    access = _runtime(request)
    token, _mode = credentials_from_request(request)
    identity = AgentIdentity(account, library, selected, plan, revision, words,
                             source_request_id=source)
    operation = supervisor.submit(identity, lambda op: _classify_story_order(
        op, store=store, access=access, token=token))
    # Unlike a durable turn, this preview serves no purpose after the last
    # waiter leaves. Signal the owned provider and let the supervisor drain it.
    operation.order_waiters += 1
    try:
        order = await _wait_for_preview(request, operation)
    finally:
        operation.order_waiters -= 1
        if not operation.order_waiters and not operation.result.done():
            operation.invalidation.set()
    # An identical concurrent request may have arrived under another session.
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse({'profile': STORY_ORDER_PROFILE, 'plan_id': plan, 'revision': revision,
                         'thread_id': selected, 'request_id': source, 'order': order},
                        headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/agent-capabilities')
async def agent_capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    store = _workspace(request)
    await _call(store, 'get_preferences', account)
    supervisor = getattr(request.app.state, 'assistant_agent_supervisor', None)
    _access, engine = assistant_engine._engine(request)
    available = bool(supervisor is not None and supervisor.healthy and not supervisor.closed
                     and engine is not None and engine.search_version == 2)
    if await _principal(request, library) != account:
        raise AccessDenied()
    headers = dict(PRIVACY_HEADERS)
    if _story_order_available(supervisor):
        headers['X-PhotoHouse-Story-Order'] = STORY_ORDER_PROFILE
    return JSONResponse({'version': 1, 'available': available,
                         'profile': 'agent_media_search_v1'}, headers=headers)


@router.get('/assistant/workspace/v1/capabilities')
async def capabilities(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    store = getattr(request.app.state, 'assistant_workspace_store', None)
    healthy = (getattr(request.app.state, 'assistant_enabled', False) and
               isinstance(store, AssistantWorkspaceStore) and
               getattr(request.app.state, 'assistant_workspace_healthy', False))
    if healthy:
        try:
            await run_in_threadpool(store.get_preferences, account)
        except WorkspaceStoreUnavailable:
            healthy = False
        except Exception:
            healthy = False
    _access, engine = assistant_engine._engine(request)
    turns = bool(healthy and engine is not None)
    value = {'version': 1, 'available': bool(healthy),
             'threads': bool(healthy), 'preferences': bool(healthy),
             'thread_labels': bool(healthy), 'history_paging': bool(healthy),
             'preferences_applied': turns,
             'applied_preferences': ['locale'] if turns else [],
             'server_owned_turns': turns}
    if getattr(request.app.state, 'assistant_reply_speech_enabled', False):
        value['reply_speech'] = await _reply_speech_available(request, account)
    if turns and _single(request, 'x-photohouse-search-version') in ('2', '3'):
        from .kinship import KinshipUnavailable
        token, _mode = credentials_from_request(request, allow_query=True)
        try:
            value['search'] = await run_in_threadpool(engine.call, 'presentation', token,
                                                    library, lambda: False, {})
        except (discovery_engine.DiscoveryUnavailable, discovery_engine.DiscoveryChanged,
                discovery_engine.DiscoveryBusy, KinshipUnavailable):
            # Search readiness must not hide the account's owned history or
            # preferences. Do not admit new turns against an unready source.
            value.update(server_owned_turns=False, preferences_applied=False,
                         applied_preferences=[])
        if await _principal(request, library) != account:
            raise AccessDenied()
    if _single(request, 'x-photohouse-pending-turn-version') == '1':
        value['discard_pending'] = bool(healthy)
    headers = dict(PRIVACY_HEADERS)
    if _single(request, 'x-photohouse-thread-search-version') == '1':
        value['thread_search'] = bool(healthy)
        if _single(request, THREAD_MATCH_HEADER) == THREAD_QUESTIONS_MATCH and healthy:
            headers[THREAD_MATCH_HEADER] = THREAD_QUESTIONS_MATCH
            supervisor = _recall_supervisor(request)
            if _single(request, THREAD_RECALL_HEADER) == RECALL_PROFILE and supervisor is not None:
                headers[THREAD_RECALL_HEADER] = RECALL_PROFILE
                if _question_vectors(request, supervisor):
                    headers[QUESTION_VECTOR_HEADER] = QUESTION_VECTOR_PROFILE
    return JSONResponse(value, headers=headers)


def _thread_list_position(value):
    if type(value) is not str:
        raise WorkspaceInvalid()
    seconds, separator, thread_id = value.partition(',')
    if (not separator or not seconds.isascii() or not seconds.isdecimal()
            or len(seconds) > 12 or int(seconds) > MAX_THREAD_TIMESTAMP):
        raise WorkspaceInvalid()
    return int(seconds), _thread_id(thread_id)


@router.get('/assistant/workspace/v1/threads')
async def list_threads(request: Request):
    query = _query(request, {'library_id', 'limit', 'include_labels', 'before'}, {'library_id'})
    library = _library(query['library_id'])
    account = await _principal(request, library)
    paged = _single(request, 'x-photohouse-thread-page-version') == '1'
    limit = 50
    if 'limit' in query:
        raw_limit = query['limit']
        if (not raw_limit.isascii() or not raw_limit.isdecimal()
                or not 1 <= int(raw_limit) <= (99 if paged else 100)):
            raise WorkspaceInvalid()
        limit = int(raw_limit)
    include_labels = False
    if 'include_labels' in query:
        if query['include_labels'] not in ('true', 'false'):
            raise WorkspaceInvalid()
        include_labels = query['include_labels'] == 'true'
    before = None
    if 'before' in query:
        if not paged:
            raise WorkspaceInvalid()
        before = _thread_list_position(query['before'])
    store = _workspace(request)
    items = await _call(store, 'list_threads', account, library, limit=limit + int(paged),
                        include_labels=include_labels, before=before)
    if await _principal(request, library) != account:
        raise AccessDenied()
    result = {'version': 1, 'threads': [_safe_thread(row) for row in items[:limit]]}
    if paged:
        result['has_more'] = len(items) > limit
    return JSONResponse(result, headers=PRIVACY_HEADERS)


def _recall_supervisor(request):
    supervisor = getattr(request.app.state, 'assistant_agent_supervisor', None)
    if (supervisor is not None and supervisor.healthy and not supervisor.closed
            and getattr(supervisor.runtime, 'thread_recall_enabled', False) is True
            and all(callable(getattr(supervisor.runtime, method, None))
                    for method in ('bind_scope', 'expand_recall', 'cleanup'))):
        return supervisor
    return None


def _question_vectors(request, supervisor):
    return (supervisor is not None and
            getattr(supervisor.runtime, 'question_memory', None) is not None and
            _single(request, QUESTION_VECTOR_HEADER) == QUESTION_VECTOR_PROFILE)


async def _expand_recall(operation, questions=None, *, allow_pair=False):
    """Only the current topic reaches the generative model, at most once."""
    operation.start()
    operation.bind(secrets.token_urlsafe(24))
    runtime = operation.owner.runtime
    try:
        operation.check()
        ranking = None
        if questions is not None:
            scope = operation.scope
            ranking = await operation.call(runtime.question_memory.rank,
                scope.account_id, scope.library_id, operation.identity.text, questions, operation.cancelled)
            operation.check()
            if allow_pair:
                # Only a fresh local ranking can offer or resolve a comparison.
                # Never run a second lookup or ask a generator to pick a winner.
                return ranking
            if not ranking.needs_terms or not runtime.question_memory.expand_ambiguous:
                return ranking.select(operation.identity.text)
        runtime.bind_scope(operation.scope)
        operation.runtime_started = True
        result = await operation.wait(operation.spawn(
            runtime.expand_recall(operation.identity.text, operation.invalidation)))
        operation.check()
        expansion = validate_recall_decision(result)
        return expansion if ranking is None else ranking.select(operation.identity.text, expansion)
    except Exception:
        raise AgentUnavailable() from None


async def _related_threads(request, store, account, library, query, *, vectors=False, pair_mode=None):
    supervisor = _recall_supervisor(request)
    if supervisor is None or supervisor.active is not None:
        return [], 'unavailable'
    questions = None
    if vectors:
        questions = await _call(store, 'recent_questions', account, library)
    elif not await _call(store, 'has_questions', account, library):
        return [], 'none'
    if await _principal(request, library) != account:
        raise AccessDenied()
    # A private preview has no persisted thread, turn, replay key or shared waiter.
    identity = AgentIdentity(account, library, 'thread-recall', str(uuid.uuid4()), 0, query)
    try:
        operation = supervisor.submit(identity, lambda op: _expand_recall(op, questions,
                                                                          allow_pair=bool(pair_mode)))
        try:
            expansion = await _wait_for_preview(request, operation)
        finally:
            if not operation.result.done():
                operation.invalidation.set()
    except AgentUnavailable:
        return [], 'unavailable'
    if await _principal(request, library) != account:
        raise AccessDenied()
    if vectors:
        if pair_mode:
            if not isinstance(expansion, Ranking):
                return [], 'unavailable'
            if pair_mode == 'compare' or not expansion.confident:
                pair = expansion.comparison(query)
                if not pair:
                    return [], 'none'
                rows = await _call(store, 'resolve_questions', account, library, pair)
                # Never promote a survivor or offer two indistinguishable previews.
                if len(rows) != 2 or len({unicodedata.normalize('NFKC', row['label']).casefold()
                                          for row in rows if row.get('label')}) != 2:
                    return [], 'none'
                if pair_mode == 'offer':
                    return [], 'offer'
                # Same newest-first order as history, including ties. Dates are ISO strings.
                rows.sort(key=lambda row: row['thread_id'])
                rows.sort(key=lambda row: row['updated_at'], reverse=True)
                return rows, 'comparison'
            expansion = expansion.select(query)
        rows = await _call(store, 'resolve_questions', account, library, expansion)
        return rows, 'related' if rows else 'none'
    if not expansion['concepts']:
        return [], 'none'
    # Resolve hits against live questions *after* generation. Never retain model
    # terms or page a suggestion set by launching another model invocation.
    rows = await _call(store, 'list_threads', account, library, limit=3,
                       include_labels=True, question_query=query, recall=expansion)
    return rows, 'related' if rows else 'none'


@router.post('/assistant/workspace/v1/thread-search')
async def search_threads(request: Request):
    body = await _body(request, {'library_id', 'query', 'before', 'compare', 'same_day'},
                       required={'library_id', 'query'})
    library = _library(body['library_id'])
    account = await _principal(request, library)
    try:
        query = _workspace_text(body['query'], MAX_THREAD_LABEL_QUERY_BYTES)
    except ValueError:
        raise WorkspaceInvalid() from None
    before = _thread_list_position(body['before']) if 'before' in body else None
    match_questions = _single(request, THREAD_MATCH_HEADER) == THREAD_QUESTIONS_MATCH
    recall = (match_questions and before is None and
              _single(request, THREAD_RECALL_HEADER) == RECALL_PROFILE)
    comparing = 'compare' in body
    supervisor = _recall_supervisor(request) if recall else None
    vectors = recall and _question_vectors(request, supervisor)
    can_compare = (vectors and _single(request, THREAD_COMPARE_HEADER) == THREAD_COMPARE_PROFILE
                   and getattr(supervisor.runtime.question_memory, 'expand_ambiguous', True) is False)
    if comparing and (body['compare'] is not True or not can_compare):
        raise WorkspaceInvalid()
    day = (question_day(query) if vectors and
           _single(request, THREAD_DAY_HEADER) == THREAD_DAY_PROFILE else None)
    if 'same_day' in body:
        if body['same_day'] is not True or day is None or comparing:
            raise WorkspaceInvalid()
        # An explicit request to browse a date is separate from topic retrieval.
        # Re-read the scoped window and validate exact exchanges before display.
        store = _workspace(request)
        questions = await _call(store, 'recent_questions', account, library)
        chosen, terms = questions_on_day(day, questions)
        rows = await _call(store, 'resolve_questions', account, library, chosen, excerpt_terms=terms)
        if await _principal(request, library) != account:
            raise AccessDenied()
        headers = {**PRIVACY_HEADERS, THREAD_MATCH_HEADER: THREAD_QUESTIONS_MATCH,
                   THREAD_RECALL_HEADER: RECALL_PROFILE, QUESTION_VECTOR_HEADER: QUESTION_VECTOR_PROFILE,
                   THREAD_DAY_HEADER: THREAD_DAY_PROFILE}
        return JSONResponse({'version': 1, 'threads': [_safe_thread(row) for row in rows],
                             'has_more': False, 'recall': 'day' if rows else 'none'}, headers=headers)
    search = {'question_query' if match_questions else 'label_query': query}
    store = _workspace(request)
    items = await _call(store, 'list_threads', account, library, limit=51,
                        include_labels=True, before=before, **search)
    headers = dict(PRIVACY_HEADERS)
    result = {'version': 1}
    if recall and (not items or comparing):
        if items:
            # An exact hit appeared since the first request. Search again to see it.
            items, outcome = [], 'none'
        else:
            mode = ('compare' if comparing else 'offer') if can_compare else None
            items, outcome = await _related_threads(request, store, account, library, query,
                                                    vectors=vectors, pair_mode=mode)
        if comparing or outcome == 'offer':
            headers[THREAD_COMPARE_HEADER] = THREAD_COMPARE_PROFILE
        if day is not None:
            headers[THREAD_DAY_HEADER] = THREAD_DAY_PROFILE
        result['recall'] = 'none' if outcome == 'offer' else outcome
        headers[THREAD_RECALL_HEADER] = RECALL_PROFILE
        if vectors:
            headers[QUESTION_VECTOR_HEADER] = QUESTION_VECTOR_PROFILE
    if await _principal(request, library) != account:
        raise AccessDenied()
    if match_questions:
        headers[THREAD_MATCH_HEADER] = THREAD_QUESTIONS_MATCH
    result.update(threads=[_safe_thread(row) for row in items[:50]], has_more=len(items) > 50)
    return JSONResponse(result, headers=headers)


@router.post('/assistant/workspace/v1/threads')
async def create_thread(request: Request):
    body = await _body(request, {'library_id', 'thread_id'}, required={'library_id'})
    library = _library(body['library_id'])
    account = await _principal(request, library)
    store = _workspace(request)
    selected = _thread_id(body['thread_id']) if 'thread_id' in body else None
    result, created = await run_in_threadpool(_create_owned_thread, store, account, library, selected)
    return JSONResponse({'version': 1, 'thread': _safe_thread(result)}, status_code=201 if created else 200,
                        headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/threads/{thread_id}')
async def read_thread(request: Request, thread_id: str):
    query = _query(request, {'library_id'}, {'library_id'})
    library = _library(query['library_id'])
    search_version = _single(request, 'x-photohouse-search-version')
    scene_reword_version = _single(request, 'x-photohouse-scene-reword-version')
    pending_turn_version = _single(request, 'x-photohouse-pending-turn-version')
    if (scene_reword_version is not None and
            (scene_reword_version != '1' or search_version not in (None, '4'))):
        raise WorkspaceInvalid()
    include_scene_reword = scene_reword_version == '1'
    if pending_turn_version not in (None, '1'):
        raise WorkspaceInvalid()
    include_pending_turn = pending_turn_version == '1'
    account = await _principal(request, library)
    store = _workspace(request)
    selected = _thread_id(thread_id)
    result = await _call(store, 'get_thread', account, library, selected,
                         include_scene_reword=include_scene_reword,
                         include_pending_turn=include_pending_turn)
    if (include_scene_reword or include_pending_turn) and await _principal(request, library) != account:
        raise AccessDenied()
    latest = result.get('latest_request_id')
    all_rows = result['exchanges']

    def response(rows, has_older):
        value = {'version': 1, 'thread': _safe_thread(result['thread']),
                 'exchanges': [_safe_exchange(row) for row in rows],
                 'has_older_exchanges': has_older,
                 'latest_request_id': latest}
        if include_scene_reword:
            value['scene_reword'] = result['scene_reword']
        if include_pending_turn:
            value['pending_turn'] = result['pending_turn']
        return value

    selected_rows = all_rows[-20:]
    bounded, has_older = _bounded_exchange_rows(
        selected_rows, response, has_older=len(all_rows) > len(selected_rows))
    return JSONResponse(response(bounded, has_older), headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/threads/{thread_id}/history')
async def read_thread_history(request: Request, thread_id: str):
    query = _query(request, {'library_id', 'snapshot_revision', 'before_revision'},
                   {'library_id', 'snapshot_revision', 'before_revision'})
    library = _library(query['library_id'])
    snapshot = _canonical_revision(query['snapshot_revision'])
    before = _canonical_revision(query['before_revision'], positive=True)
    if before > snapshot:
        raise WorkspaceInvalid()
    account = await _principal(request, library)
    selected = _thread_id(thread_id)
    result = await _call(_workspace(request), 'get_thread_history_page', account,
                         library, selected, snapshot, before)
    rows = result['exchanges']

    def response(page, has_older):
        revisions = [row['revision'] for row in page]
        next_cursor = revisions[0] if has_older and revisions else None
        return {'version': 1, 'thread_id': selected,
                'snapshot_revision': snapshot, 'before_revision': before,
                'exchanges': [_safe_exchange(row) for row in page],
                'has_older_exchanges': bool(has_older and page),
                'next_before_revision': next_cursor}

    bounded, has_older = _bounded_exchange_rows(
        rows, response, has_older=result['has_older_exchanges'])
    if await _principal(request, library) != account:
        raise AccessDenied()
    return JSONResponse(response(bounded, has_older), headers=PRIVACY_HEADERS)


@router.delete('/assistant/workspace/v1/threads/{thread_id}')
async def delete_thread(request: Request, thread_id: str):
    body = await _body(request, {'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    revision = _revision(body['expected_revision'])
    account = await _principal(request, library)
    result = await _call(_workspace(request), 'delete_thread', account, library,
                         _thread_id(thread_id), revision)
    return JSONResponse(result, headers=PRIVACY_HEADERS)


@router.get('/assistant/workspace/v1/preferences')
async def read_preferences(request: Request):
    query = _query(request, {'library_id'}, {'library_id'})
    account = await _principal(request, _library(query['library_id']))
    value = await _call(_workspace(request), 'get_preferences', account)
    return JSONResponse({'version': 1, **value}, headers=PRIVACY_HEADERS)


@router.put('/assistant/workspace/v1/preferences')
async def update_preferences(request: Request):
    fields = {'library_id', 'expected_revision', 'locale', 'reply_length', 'voice_pace'}
    body = await _body(request, fields, required={'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    revision = body['expected_revision']
    revision = _revision(revision)
    updates = {key: body[key] for key in ('locale', 'reply_length', 'voice_pace') if key in body}
    if not updates:
        raise WorkspaceInvalid()
    allowed = {'locale': {None, 'zh', 'en'},
               'reply_length': {None, 'brief', 'standard'},
               'voice_pace': {None, 'slow', 'normal'}}
    if any(type(value) not in (str, type(None)) or value not in allowed[key]
           for key, value in updates.items()):
        raise WorkspaceInvalid()
    account = await _principal(request, library)
    value = await _call(_workspace(request), 'update_preferences', account, revision, updates)
    return JSONResponse({'version': 1, **value}, headers=PRIVACY_HEADERS)


@router.post('/assistant/workspace/v1/preferences/reset')
async def reset_preferences(request: Request):
    body = await _body(request, {'library_id', 'expected_revision'})
    library = _library(body['library_id'])
    revision = body['expected_revision']
    revision = _revision(revision)
    account = await _principal(request, library)
    value = await _call(_workspace(request), 'reset_preferences', account, revision)
    return JSONResponse({'version': 1, **value}, headers=PRIVACY_HEADERS)
