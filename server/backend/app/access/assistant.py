"""Protected, bounded PhotoHouse assistant turns.

The first action set is deliberately read-only. A client-held context is never
authority: every follow-up repeats policy and discovery checks before an asset
reference can become an ``open_asset`` effect. Speech providers are separate
opt-in capabilities and never turn recognized words into credentials.
"""
import asyncio
import calendar
from datetime import datetime
import json
import math
import re
import uuid
from urllib.parse import parse_qsl

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool

from . import discovery as d
from .discovery_transport import DiscoveryRuntime
from .service import AccessDenied, AccessService
from .assistant_journal import (Journal, JournalUnavailable, JournalConflict,
                                JournalMissing, request_id)
from .assistant_query_plan import _ZH_SEARCH_GREETING, _ZH_SINGLE_PHOTO_ARTICLE
from .assistant_speech import (LocalAssistantAsr, LocalAssistantTts, valid_wav,
                               MAX_WAV_BYTES, MAX_AUDIO_SECONDS, AssistantSpeechUnavailable,
                               AssistantAsrFailure)
from .transport import (AccessRuntime, PRIVACY_HEADERS, TransportError, _runtime,
                        _single, credentials_from_request)

MAX_BODY = 20 * 1024
PAGE_SIZE = 20
MAX_REPLY_BYTES = 600
_MONTH_NAMES = ('January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December')
ORDINALS = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5,
            '六': 6, '七': 7, '八': 8, '九': 9, '十': 10}
CHINESE_MONTHS = dict(ORDINALS, 十一=11, 十二=12)

# Recognized command openings only. Unmatched details still require clarification;
# a conversational prefix never supplies a person, place or unrestricted action.
SEARCH_PREFIX = (
    rf'^(?:{_ZH_SEARCH_GREETING}(?:(?:请|麻烦)(?:你)?\s*)?'
    r'(?:(?:帮我|替我|我想)(?:找一找|搜一搜|查找|搜索|找|查|搜|看看|看)|'
    r'给我(?:看看|看)|找一找|搜一搜|查找|搜索|显示|看看|找|查|搜)(?:一下)?|'
    r'(?:(?:please|can you|could you)\s+)?(?:find|search|show)\b'
    r'(?:\s+(?:me|for)\b)?)')
REFINE_PREFIX = r'^(?:只看|只要|筛选|再找|再看看|再看|缩小|换成|改成|那么|那|refine|only|filter|just|what about|how about|same but)'
BARE_FOLLOWUP = re.compile(
    r'(?:视频|影片|照片|图片|相片|videos?|movies?|photos?|pictures?|images?|'
    r'(?:去年|今年|20\d{2}年)(?:(?:1[0-2]|0?[1-9]|十一|十二|十|[一二三四五六七八九])月(?:份)?)?(?:的)?|'
    r'(?:last year|this year))(?:呢)?[。！？.!?]*', re.IGNORECASE)


def _search_clarification_guidance(enabled, lang, *, unmatched=False):
    """Describe only capabilities in the current authorized search snapshot."""
    reason = ('这些细节无法全部匹配到可检索证据。没有执行新的结果检索' if lang == 'zh' else
              'I could not match all those details to searchable evidence. No new result search was run')
    question = ('你想用哪些条件继续查找？' if lang == 'zh' else ' Which conditions would you like to use?')
    if {'people', 'date', 'tags', 'locations', 'text'} <= set(enabled):
        intro = reason + ('。' if lang == 'zh' else '. ') if unmatched else (
            '有些细节还无法匹配。' if lang == 'zh' else 'Some details could not be matched. ')
        guidance = ('请发送完整查找句。按说明原文查找时，可以写「找包含“红风筝”的照片」。'
                    '如需限定人物、拍摄日期、标签或地点，也请在完整句中写明。未匹配的条件不会被忽略。'
                    if lang == 'zh' else
                    'Send the complete query. For exact caption words, try find photos containing "red kite". '
                    'Include any reviewed person, capture date, tag, or place you need. '
                    'Unmatched conditions are not dropped.')
        return intro + guidance + (question if unmatched else '')
    labels = (
        ('people', '已登记人物', 'reviewed people'),
        ('date', '已记录的拍摄日期', 'recorded capture dates'),
        ('locations', '已登记地点', 'reviewed places'),
        ('tags', '已登记标签', 'reviewed tags'),
        ('media', '照片或视频类型', 'photo or video type'),
        ('text', '已有说明或照片留言中的引号文字', 'quoted caption or photo-memory text'),
        ('descriptive', '场景描述线索', 'scene description clues'),
    )
    available = [zh if lang == 'zh' else en for key, zh, en in labels if key in enabled]
    if unmatched:
        reply = reason + ('，这些条件没有被忽略。' if lang == 'zh' else ', and no conditions were dropped.')
    else:
        reply = ('有些条件还未匹配，本次未执行新的查找；这些条件没有被忽略。' if lang == 'zh' else
                 'Some requested details could not be matched. No new search was run, and no conditions were dropped.')
    if 'people' not in enabled:
        reply += (' 当前相册库尚未启用人物检索。按姓名或亲属关系查找前，需要相册库主人确认人物资料并启用检索。' if lang == 'zh' else
                  ' People search is not enabled in this library. Its owner must review and enable people data before names or family relationships can filter results.')
    if available:
        reply += (' 当前可用条件：' + '、'.join(available) + '。' if lang == 'zh' else
                  ' Available search conditions: ' + ', '.join(available) + '.')
    return reply + (question if unmatched else '')


class AssistantInvalid(ValueError):
    pass


class AssistantChanged(Exception):
    pass


def failure(status, code, detail):
    return JSONResponse({'error': code, 'detail': detail}, status_code=status)


class AssistantRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def guarded(request):
            try:
                _runtime(request, allow_query=request.method == 'GET')
                response = await handler(request)
            except TransportError as error:
                code = ('search_version_unsupported' if error.status == 400 and
                        error.message == 'Search version is not supported on this endpoint' else
                        'access_denied' if error.status in (401, 403) else
                        'request_too_large' if error.status == 413 else 'invalid_request')
                response = failure(error.status, code, error.message)
            except AccessDenied:
                response = failure(401, 'access_denied', 'Access denied')
            except AssistantInvalid:
                response = failure(400, 'invalid_request', 'Invalid assistant request')
            except (AssistantChanged, d.DiscoveryChanged):
                response = failure(409, 'context_changed', 'Refresh assistant results')
            except d.DiscoveryInvalid:
                response = failure(400, 'invalid_request', 'Invalid assistant request')
            except d.DiscoveryBusy:
                response = failure(429, 'assistant_busy', 'Assistant busy')
                response.headers['Retry-After'] = '2'
            except AssistantAsrFailure as error:
                response = failure(error.status, error.code, 'Local transcription could not complete')
            except AssistantSpeechUnavailable:
                response = failure(503, 'speech_unavailable', 'Local speech service unavailable')
            except JournalUnavailable:
                response = failure(503, 'tracking_unavailable', 'Request tracking unavailable')
            except JournalConflict:
                response = failure(409, 'request_conflict', 'Check the existing receipt')
            except JournalMissing:
                response = failure(404, 'receipt_unavailable', 'Receipt unavailable')
            except asyncio.CancelledError:
                ident = getattr(request.state, 'assistant_request_id', None)
                if ident is not None:
                    try:
                        await asyncio.shield(run_in_threadpool(
                            request.app.state.assistant_journal.finish, ident, 'failed',
                            http_status=499, error='request_cancelled'))
                    except Exception:
                        # A hard shutdown leaves the original durable receipt;
                        # startup reconciliation then marks it interrupted.
                        pass
                raise
            except Exception:
                # No source paths, session labels, request words or provider details.
                response = failure(503, 'assistant_unavailable', 'Assistant unavailable')
            journal = getattr(request.app.state, 'assistant_journal', None)
            response.headers['X-PhotoHouse-Tracking'] = 'enabled' if journal is not None else 'disabled'
            ident = getattr(request.state, 'assistant_request_id', None)
            if ident is not None:
                error = None
                if response.status_code >= 400:
                    try:
                        error = json.loads(response.body)['error']
                    except (ValueError, KeyError, AttributeError):
                        error = 'assistant_unavailable'
                try:
                    await run_in_threadpool(journal.finish, ident,
                        'succeeded' if response.status_code < 400 else 'failed',
                        http_status=response.status_code, error=error,
                        **getattr(request.state, 'assistant_summary', {}))
                    response.headers['X-PhotoHouse-Request-Id'] = ident
                    response.headers['X-PhotoHouse-Receipt-Status'] = ('succeeded' if response.status_code < 400 else 'failed')
                except Exception:
                    response = failure(503, 'tracking_unavailable', 'Request tracking unavailable')
                    response.headers['X-PhotoHouse-Tracking'] = 'enabled'
                    # Begin was durable, but finalization was not acknowledged.
                    response.headers['X-PhotoHouse-Request-Id'] = ident
                    response.headers['X-PhotoHouse-Receipt-Status'] = 'received'
            for key, value in PRIVACY_HEADERS.items():
                response.headers[key] = value
            return response

        return guarded


router = APIRouter(route_class=AssistantRoute)


def _search_v2_endpoint(request):
    path = request.url.path
    return (path in ('/assistant/v1/turns', '/assistant/v1/speech', '/assistant/v1/capabilities',
                     '/assistant/workspace/v1/capabilities',
                     '/assistant/workspace/v1/agent-capabilities',
                     '/assistant/workspace/v1/result-page-capabilities') or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/turns', path) is not None or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/requests/[0-9a-f-]+/result-pages', path) is not None or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/requests/[0-9a-f-]+/current-result', path) is not None or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/requests/[0-9a-f-]+(?:/speech)?', path) is not None)


def _scene_endpoint(request):
    # The stateless assistant and speech routes never accept server-owned v4 state.
    scene_reword = _single(request, 'x-photohouse-scene-reword-version')
    if (request.method == 'GET' and
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+',
                          request.url.path) is not None):
        # Thread detail may expose the refusal cue through an explicit,
        # separately versioned metadata projection. The route validates again.
        return (_single(request, 'x-photohouse-search-version') == '4' and
                scene_reword == '1')
    if scene_reword is not None:
        return False
    return (re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/(?:turns|requests/[0-9a-f-]+)',
                         request.url.path) is not None or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/requests/[0-9a-f-]+/current-result',
                         request.url.path) is not None or
            re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]+/requests/[0-9a-f-]+/scene-pages',
                         request.url.path) is not None)


def _engine(request):
    access = _runtime(request, allow_query=request.method == 'GET')
    discovery = getattr(request.app.state, 'discovery_runtime', None)
    enabled = getattr(request.app.state, 'assistant_enabled', False)
    if (not enabled or not isinstance(access, AccessRuntime)
            or not isinstance(discovery, DiscoveryRuntime) or discovery.access is not access):
        return access, None
    version = _single(request, 'x-photohouse-search-version')
    if version == '4':
        from .assistant_scene_search import SceneSearchRuntime
        from .semantic_search import SemanticSearchRuntime
        semantic = getattr(request.app.state, 'semantic_search_runtime', None)
        if (not _scene_endpoint(request) or
                not getattr(request.app.state, 'assistant_semantic_search_enabled', False) or
                type(semantic) is not SemanticSearchRuntime or semantic.discovery is not discovery):
            raise TransportError(400, 'Search version is not supported on this endpoint')
        return access, SceneSearchRuntime(semantic, getattr(request.app.state, 'assistant_kinship_provider', None))
    if version not in (None, '1', '2', '3'):
        raise AssistantInvalid()
    if version in ('2', '3'):
        if not _search_v2_endpoint(request):
            raise TransportError(400, 'Search version is not supported on this endpoint')
        planner = getattr(request.app.state, 'assistant_intent_planner', None)
        if version == '3' and planner is None:
            raise TransportError(400, 'Search version is not supported on this endpoint')
        from .assistant_search import SearchRuntime
        discovery = SearchRuntime(discovery, getattr(request.app.state, 'assistant_kinship_provider', None),
                                  search_version=int(version), intent_planner=planner if version == '3' else None)
    return access, discovery


def _authorize(access, token, library):
    with access.connection_factory() as connection:
        return AccessService(connection, clock=access.clock).library_principal(token, library)


async def _begin(request, access, token, library, operation, text=None):
    identity = await run_in_threadpool(_authorize, access, token, library)
    header_library = _single(request, 'x-photohouse-library-id')
    if header_library is not None and header_library != library:
        raise AssistantInvalid()
    journal = getattr(request.app.state, 'assistant_journal', None)
    if journal is None:
        return
    if not isinstance(journal, Journal) or not request.app.state.assistant_journal_healthy:
        raise JournalUnavailable()
    try:
        selected = _single(request, 'x-photohouse-request-id')
        ident = request_id(str(uuid.uuid4()) if selected is None else selected)
        parent = _single(request, 'x-photohouse-parent-request-id')
        if parent is not None:
            request_id(parent)
    except ValueError:
        raise AssistantInvalid() from None
    await run_in_threadpool(journal.begin, identity, library, operation, ident, parent, text)
    request.state.assistant_request_id = ident


async def _stage(request, stage):
    ident = getattr(request.state, 'assistant_request_id', None)
    if ident is not None:
        await run_in_threadpool(request.app.state.assistant_journal.stage, ident, stage)


def _library(value):
    if (type(value) is not str or not 1 <= len(value) <= 128
            or any(ord(char) < 32 for char in value)):
        raise AssistantInvalid()
    return value


def _query_library(request):
    try:
        raw = request.scope.get('query_string', b'').decode('ascii')
        if re.search(r'%(?![0-9a-fA-F]{2})', raw):
            raise ValueError()
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True,
                          errors='strict', max_num_fields=1)
        if len(pairs) != 1 or pairs[0][0] != 'library_id':
            raise ValueError()
        return _library(pairs[0][1])
    except (UnicodeError, ValueError):
        raise AssistantInvalid() from None


def _bounded(value, depth=0, count=None, *, max_depth=5, max_count=256):
    if count is None:
        count = [0]
    count[0] += 1
    if count[0] > max_count or depth > max_depth:
        raise AssistantInvalid()
    if type(value) is str:
        if len(value.encode('utf-8')) > 4096 or any(ord(c) < 32 and c not in '\n\t' for c in value):
            raise AssistantInvalid()
    elif type(value) is dict:
        for key, item in value.items():
            _bounded(key, depth + 1, count, max_depth=max_depth, max_count=max_count)
            _bounded(item, depth + 1, count, max_depth=max_depth, max_count=max_count)
    elif type(value) is list:
        for item in value:
            _bounded(item, depth + 1, count, max_depth=max_depth, max_count=max_count)
    elif value is not None and type(value) not in (bool, int, float):
        raise AssistantInvalid()


async def _body(request, fields=frozenset({'library_id', 'text', 'context'}), *,
                outcome_values=('displayed', 'open_requested', 'failed', 'cancelled')):
    if request.scope.get('query_string') or _single(request, 'content-encoding') is not None:
        raise AssistantInvalid()
    if (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'application/json':
        raise AssistantInvalid()
    length = _single(request, 'content-length')
    if length is not None and (not length.isdecimal() or int(length) > MAX_BODY):
        raise TransportError(413, 'Request too large')
    raw = bytearray()
    try:
        async with asyncio.timeout(3):
            async for chunk in request.stream():
                if len(raw) + len(chunk) > MAX_BODY:
                    raise TransportError(413, 'Request too large')
                raw.extend(chunk)
    except TimeoutError:
        raise TransportError(408, 'Request timed out') from None
    if length is not None and len(raw) != int(length):
        raise AssistantInvalid()

    def unique(pairs):
        result = {}
        for key, item in pairs:
            if key in result:
                raise AssistantInvalid()
            result[key] = item
        return result

    try:
        result = json.loads(raw.decode('utf-8'), object_pairs_hook=unique,
                            parse_constant=lambda _: (_ for _ in ()).throw(AssistantInvalid()))
        v3 = _single(request, 'x-photohouse-search-version') == '3'
        _bounded(result, max_depth=9 if v3 else 5, max_count=512 if v3 else 256)
        if type(result) is not dict or set(result) != fields:
            raise AssistantInvalid()
        _library(result['library_id'])
        if 'context' in fields and result['context'] is not None and type(result['context']) is not dict:
            raise AssistantInvalid()
        if 'text' in fields and (type(result['text']) is not str or not result['text'].strip()
                                 or len(result['text'].encode('utf-8')) > 1024):
            raise AssistantInvalid()
        if 'language' in fields and result['language'] not in ('zh', 'en'):
            raise AssistantInvalid()
        if 'outcome' in fields and result['outcome'] not in outcome_values:
            raise AssistantInvalid()
        return result
    except (ValueError, UnicodeError, RecursionError):
        raise AssistantInvalid() from None


def _context(value, library):
    if (type(value) is not dict or set(value) - {'search_version'} !=
            {'library_id', 'binding', 'fingerprint', 'filters', 'visible_ids', 'total'} or
            ('search_version' in value and (type(value['search_version']) is not int or value['search_version'] not in (2, 3)))):
        raise AssistantInvalid()
    if value['library_id'] != library:
        raise AssistantChanged()
    if not d.hashed(value['binding']) or not d.hashed(value['fingerprint']):
        raise AssistantInvalid()
    if type(value['filters']) is not dict or type(value['visible_ids']) is not list:
        raise AssistantInvalid()
    if (len(value['visible_ids']) > PAGE_SIZE or len(set(map(str, value['visible_ids']))) != len(value['visible_ids'])
            or any(type(item) is not str for item in value['visible_ids'])
            or type(value['total']) is not int or value['total'] < 0):
        raise AssistantInvalid()
    for item in value['visible_ids']:
        d.identifier(item)
    return value


def _language(words):
    return 'zh' if re.search(r'[\u3400-\u9fff]', words) else 'en'


_PAGE_NUMBERS = {
    word: n for n, word in enumerate(
        'one two three four five six seven eight nine ten eleven twelve thirteen '
        'fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(), 1)
}
_PAGE_ORDINALS = {
    word: n for n, word in enumerate(
        'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth '
        'thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(), 1)
}
_PAGE_ZH = {**ORDINALS, **{'十' + word: 10 + n for word, n in ORDINALS.items() if n < 10}, '二十': 20}
_FULL_WIDTH_DIGITS = str.maketrans('０１２３４５６７８９', '0123456789')
_OPEN_PREFIX_EN = r'(?:(?:please|(?:can|could|would) you(?: please)?) )?'
_OPEN_PREFIX_ZH = r'(?:(?:请|麻烦)你?)?(?:给我|帮我)?'


def _ordinal(words):
    # A displayed item number is a position in the authorized result. Keep
    # explicit asset numbers and mixed commands out of this grammar.
    value = words.strip().casefold().rstrip('。.!！?？').translate(_FULL_WIDTH_DIGITS)
    if re.search(r'[0-9]\s+[0-9]', value):
        return None
    command = re.fullmatch(r'open (?:item|result)(?: number)? ([1-9][0-9]?|[a-z]+)', value)
    if command:
        raw = command[1]
        return int(raw) if raw.isdecimal() else _PAGE_NUMBERS.get(raw)
    command = re.fullmatch(
        rf'{_OPEN_PREFIX_EN}(?P<verb>open|show(?: me| us)?) '
        r'(?:the )?(?P<position>[1-9][0-9]?(?:st|nd|rd|th)|[a-z]+)'
        r'(?: (?P<noun>one|item|result|picture|photo|video|clip))?(?:,? please)?', value)
    # “Open the 2nd” is explicit. Preserve the older “show 2nd” shortcut
    # while leaving “show me the 2nd” available for date refinement.
    if command and (command['verb'] == 'open' or command['noun']
                    or re.fullmatch(r'show (?:[1-9]|10)(?:st|nd|rd|th)', value)):
        raw = command['position']
        if raw[0].isdigit():
            number = int(raw[:-2])
            suffix = 'th' if 11 <= number <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(number % 10, 'th')
            return number if raw.endswith(suffix) else None
        return _PAGE_ORDINALS.get(raw)
    command = re.fullmatch(rf'{_OPEN_PREFIX_ZH}(?:打开|查看|看看?) *第 *'
                           r'([1-9][0-9]?|[一二三四五六七八九十]+) *'
                           r'(?:项|张(?:照片|图片|相片)?|段(?:视频)?|个(?:视频|结果)?|条结果)(?:吧|好吗)?', value)
    if command:
        raw = command[1]
        return int(raw) if raw.isdecimal() else _PAGE_ZH.get(raw)
    compact = re.sub(r'\s+', '', value)
    english = re.fullmatch(r'(?:open|show)(?:the)?(first|second|third|fourth|fifth|[1-9]|10)(?:result|photo|video)?', compact)
    if english:
        raw = english.group(1)
        return {'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5}.get(raw, int(raw) if raw.isdecimal() else None)
    # A suffix must pass the checked English grammar above. The compact
    # legacy commands must never reinterpret "2st" or "1th" as a position.
    match = re.fullmatch(r'(?:请)?(?:打开|查看|看|open|show)(?:第)?([1-9]|10|[一二三四五六七八九十])(?:个|张|条|项)?(?:结果|照片|视频|photo|video)?', compact)
    if not match:
        return None
    raw = match.group(1)
    return ORDINALS.get(raw, int(raw) if raw.isdecimal() else None)


def _unclear_position(words):
    """An incomplete numbered open is not a description for the scene model."""
    value = words.strip().casefold().translate(_FULL_WIDTH_DIGITS)
    command = re.match(rf'{_OPEN_PREFIX_EN}open (?:the )?([a-z]+|[0-9]+)', value)
    if command:
        first = command[1]
        return first.isdecimal() or first in _PAGE_ORDINALS or first in {'item', 'result', 'number', 'id'}
    return bool(re.match(rf'{_OPEN_PREFIX_ZH}打开 *第 *[0-9一二三四五六七八九十]', value))


def _requested_media(words):
    """Used only after a complete position/ID command has been recognized."""
    compact = re.sub(r'\s+', '', words.casefold())
    if re.search('视频|段|video|clip', compact):
        return 'video'
    if re.search('照片|图片|相片|张|photo|picture', compact):
        return 'image'
    return None


def _asset_number(words):
    """An explicit ID marker avoids confusing asset IDs with result ordinals."""
    compact = re.sub(r'\s+', '', words.strip().casefold()).rstrip('。.!！?？')
    match = re.fullmatch(
        r'(?:(?:请)?(打开|查看|看|查找|搜索|找)(?:照片|图片|视频|素材)?(?:编号|号码)|'
        r'(open|show|find|search)(?:photo|video|asset)?(?:number|id|#))([1-9][0-9]{0,18})', compact)
    if not match or int(match.group(3)) > (1 << 63) - 1:
        return None
    return match.group(3), (match.group(1) or match.group(2)) in ('打开', '查看', '看', 'open', 'show')


def _describe_results(words):
    # Complete, read-only follow-ups only. Additional instructions are not
    # discarded, and a missing context never becomes an unrestricted search.
    normalized = re.sub(r'\s+', ' ', words.strip().casefold()).rstrip('。.!！?？')
    english = normalized.removeprefix('please ')
    if english in {'describe these results', 'tell me about these results',
                   'what did you find', 'what did you just find', 'summarize these results',
                   'can you summarize the results', 'give me a quick recap of the results',
                   'when were these photos taken', 'when were these videos taken',
                   'what date were these photos taken', 'what date were these videos taken',
                   'what dates are recorded for these results'}:
        return True
    chinese = re.sub(r'\s+', '', normalized).removeprefix('请')
    return chinese in {'介绍这些结果', '介绍一下这些结果', '介绍当前结果',
                       '找到了什么', '你找到了什么', '刚才找到了什么', '刚才找到了哪些',
                       '总结一下刚才的结果', '简单说说搜索结果',
                       '介绍这些照片', '介绍一下这些照片', '介绍这些视频', '介绍一下这些视频',
                       '讲讲这些结果', '说说这些结果', '这些照片是什么时候拍的',
                       '这些照片是哪天拍的', '这些视频是哪天拍的',
                       '这些视频是什么时候拍的', '这些照片是什么时候的', '这些结果是什么时候的'}


def _refers_to_results(words):
    """A complete recap or position command always needs the current cards.

    A search opener such as "show me" or "帮我看看" must not discard them.
    """
    from .result_explanation import open_reference, region_media, region_period
    from .search_explanation import capture_day_request, describe_count_query, result_date_scope, video_time_question
    return (_ordinal(words) is not None or _describe_results(words) or describe_count_query(words)
            or video_time_question(words)
            or result_date_scope(words) is not None or capture_day_request(words) is not None
            or open_reference(words) is not None or region_media(words) is not None
            or region_period(words) is not None)


def _capture_period_label(dates, zh):
    start, end = dates.get('from'), dates.get('to')
    if not start or not end:
        return ''
    first, last = datetime.fromisoformat(start), datetime.fromisoformat(end)
    year, month = first.year, first.month
    if start == end:
        return (f'{year} 年 {month} 月 {first.day} 日' if zh else
                f'{_MONTH_NAMES[month - 1]} {first.day}, {year}')
    if (first.day == 1 and (last.year, last.month) == (year, month) and
            last.day == calendar.monthrange(year, month)[1]):
        return f'{year} 年 {month} 月' if zh else f'{_MONTH_NAMES[month - 1]} {year}'
    if (first.month, first.day, last.year, last.month, last.day) == (1, 1, year, 12, 31):
        return f'{year} 年' if zh else str(year)
    return f'{start} 至 {end}' if zh else f'{start} to {end}'


def _restored_search_reply(result, language, reply_length):
    """Describe the revalidated set without reading names or caption text aloud."""
    from .search_explanation import people_scope_notice
    total, filters = result['total'], result['filters']
    zh = language == 'zh'
    period = '' if reply_length == 'brief' else _capture_period_label(filters.get('date') or {}, zh)
    media = filters.get('media')
    if not total:
        reply = '已回到上一次搜索，当时没有找到匹配项。' if zh else 'Back to your previous search. It had no matches.'
    elif zh:
        noun = '张照片' if media == ['image'] else '段视频' if media == ['video'] else '项结果'
        when = f'，拍摄于 {period}' if period else ''
        reply = f'这是上次找到的 {total} {noun}{when}。'
    else:
        noun = 'photo' if media == ['image'] else 'video' if media == ['video'] else 'result'
        what = f'Here’s that {noun}' if total == 1 else f'Here are those {total} {noun}s'
        when = f' from {period}' if period else ''
        reply = f'{what}{when} again.'
    return (reply + ' ' + people_scope_notice(filters, language)).rstrip()


def _capture_day_text(day, zh):
    year, month, number = map(int, day.split('-'))
    return (f'{year}年{month}月{number}日' if zh else
            f'{_MONTH_NAMES[month - 1]} {number}, {year}')


def _capture_span_reply(span, scope, filters, language):
    """Summarize recorded civil days across matching pages, including unknowns."""
    from .search_explanation import people_scope_notice
    total, dated, first, last = span
    zh = language == 'zh'
    excluded = scope != 'all' and filters.get('media') and scope not in filters['media']

    def spoken(day):
        return _capture_day_text(day, zh)

    if zh:
        unit, kind = {'image': ('张', '照片'), 'video': ('段', '视频'), 'all': ('项', '结果')}[scope]
        subject = f'这{unit}{kind}' if total == 1 else f'这 {total} {unit}{kind}'
        if not total:
            result = f'当前查找没有匹配的{kind}。'
            if excluded:
                result += f'说“只看{kind}”就能切换，其他条件不变。'
        elif not dated:
            result = subject + ('没有记录拍摄日期。' if total == 1 else '都没有记录拍摄日期。')
        elif first == last and dated == total:
            result = f'{subject}的拍摄日期{"都" if total > 1 else ""}是 {spoken(first)}。'
        else:
            period = (f'只记录了一个拍摄日期 {spoken(first)}' if first == last else
                      f'最早拍于 {spoken(first)}，最晚拍于 {spoken(last)}')
            result = f'{subject}中，{period}。'
            if dated < total:
                result += f'另有 {total - dated} {unit}没有记录拍摄日期。'
    else:
        noun = {'image': 'photo', 'video': 'video', 'all': 'result'}[scope]
        if not total:
            result = f'There are no matching {noun}s in this search.'
            if excluded:
                result += f' Say “Only {noun}s” to switch and keep the other filters.'
        elif not dated:
            result = ('This ' + noun + ' has no recorded capture date.' if total == 1 else
                      f'None of the {total} {noun}s have a recorded capture date.')
        elif total == 1:
            result = f'The recorded capture date for this {noun} is {spoken(first)}.'
        else:
            period = (f'the only recorded date is {spoken(first)}' if first == last else
                      f'recorded dates range from {spoken(first)} to {spoken(last)}')
            result = f'Across {total} {noun}s, {period}.'
            if dated < total:
                missing = total - dated
                result += ' One has no recorded date.' if missing == 1 else f' {missing} have no recorded date.'
    return (result + ' ' + people_scope_notice(filters, language)).rstrip()


def _calendar_reply(result, scope, filters, language, mode):
    """Use recorded local calendar dates, never elapsed hours or filter bounds."""
    from datetime import date
    from .search_explanation import people_scope_notice
    total, dated, first, last = result['_capture_span']
    if not dated or mode == 'span':
        return _capture_span_reply(result['_capture_span'], scope, filters, language)
    zh = language == 'zh'
    start, end = _capture_day_text(first, zh), _capture_day_text(last, zh)
    kind = {'image': '照片', 'video': '视频', 'all': '结果'}[scope]
    noun = {'image': 'photo', 'video': 'video', 'all': 'result'}[scope]
    if mode in ('first', 'last'):
        when = start if mode == 'first' else end
        if zh:
            answer = f'这些{kind}中，{"最早" if mode == "first" else "最晚"}的拍摄日期是 {when}。'
        else:
            label = 'earliest' if mode == 'first' else 'latest'
            subject = f'this {noun}' if total == 1 else f'these {noun}s'
            answer = f'The {label} recorded date for {subject} is {when}.'
    elif mode == 'days':
        n = result['_capture_days']
        if zh:
            answer = f'这些{kind}有 {n} 个不同的拍摄日期。' if n > 1 else f'只记录到一个拍摄日期，{start}。'
        else:
            subject = f'This {noun}' if total == 1 else f'These {noun}s'
            answer = (f'{subject} {"has" if total == 1 else "have"} one recorded date, {start}.'
                      if n == 1 else f'I found {noun}s on {n} different days.')
    elif mode == 'gap':
        days = (date.fromisoformat(last) - date.fromisoformat(first)).days
        if dated < 2:
            answer = (f'只有一项记录了拍摄日期 {start}，无法比较。' if zh else
                      f'I can only compare two or more dated items. I found one, from {start}.')
        elif not days:
            answer = (f'有记录的拍摄日期都是 {start}。' if zh else
                      f'All recorded dates are the same, {start}.')
        else:
            answer = (f'从 {start} 到 {end}，相隔 {days} 天。' if zh else
                      f'The earliest and latest dates are {days} day{"s" if days != 1 else ""} apart, '
                      f'from {start} to {end}.')
    else:
        raise AssistantChanged()
    missing = total - dated
    if missing:
        answer += (f'另有 {missing} 项没有记录拍摄日期。' if zh else
                   ' One has no recorded date.' if missing == 1 else f' {missing} have no recorded date.')
    return (answer + ' ' + people_scope_notice(filters, language)).rstrip()


def _capture_peak_reply(result, scope, filters, language):
    """Describe the highest daily count, including ties and missing dates."""
    from .search_explanation import people_scope_notice
    total, dated, _, _ = result['_capture_span']
    if not dated:
        return _capture_span_reply(result['_capture_span'], scope, filters, language)
    peak, ties, first, last = result['_capture_peak']
    zh = language == 'zh'
    start, end = _capture_day_text(first, zh), _capture_day_text(last, zh)
    if zh:
        noun = {'image': '张照片', 'video': '段视频', 'all': '项结果'}[scope]
        if ties == 1:
            answer = f'{start}最多，共 {peak} {noun}。'
        elif ties == 2:
            answer = f'{start}和{end}并列最多，各有 {peak} {noun}。'
        else:
            answer = f'有 {ties} 天并列最多，各有 {peak} {noun}。其中最早是{start}，最晚是{end}。'
        if dated < total:
            answer += f'另有 {total - dated} {noun}没有记录拍摄日期。'
    else:
        kind = {'image': 'photo', 'video': 'video', 'all': 'result'}[scope]
        counted = f'{peak} {kind}{"s" if peak != 1 else ""}'
        if ties == 1:
            answer = f'{start} had the most, with {counted}.'
        elif ties == 2:
            answer = f'{start} and {end} tied for the most, with {counted} each.'
        else:
            answer = f'{ties} days tied for the most, with {counted} each. The earliest was {start} and the latest was {end}.'
        if dated < total:
            missing = total - dated
            answer += ' One has no recorded date.' if missing == 1 else f' {missing} have no recorded date.'
    return (answer + ' ' + people_scope_notice(filters, language)).rstrip()


def _result_overview(result, language, *, filters=None, reply_length='standard'):
    """Speak only bounded metadata from the current authorized card order.

    Discovery cards do not contain filename/upload date hints, captions or
    stories. A recorded date is therefore never inferred from those sources,
    nor converted into the client's unspecified timezone.
    """
    total, items = result['total'], result['items']
    zh = language == 'zh'
    from .search_explanation import people_scope_notice
    scope = people_scope_notice(filters, language)
    if not items:
        if scope:
            from .search_explanation import no_results_guidance
            return no_results_guidance(filters, language)
        return ('没有找到匹配的照片或视频。可以调整查找条件。' if zh else
                'No matching photos or videos were found. Try adjusting the search.')
    if reply_length == 'brief':
        # A uniform first page says nothing about later pages. Name a media
        # type only when the whole search is constrained to that type.
        media = (filters or {}).get('media')
        if zh:
            noun = '张照片' if media == ['image'] else '段视频' if media == ['video'] else '项'
            text = f'找到 {total} {noun}。'
        else:
            noun = 'photo' if media == ['image'] else 'video' if media == ['video'] else 'result'
            text = f'Found {total} {noun}{"s" if total != 1 else ""}.'
        return (text + ' ' + scope).rstrip()
    prefix = (f'找到 {total} 项。当前列表前{min(3, len(items))}项：' if zh else
              f'Found {total} {"result" if total == 1 else "results"}. In the current list: ')
    opening = next((i for i, item in enumerate(items[:3], 1)
                    if item.get('kind') in ('image', 'video')), None)
    if opening is None:
        suffix = '可以继续补充查找条件。' if zh else 'You can refine the search.'
    else:
        suffix = (f'可以说“打开第{opening}项”查看。' if zh else
                  f'Say "open the {("first", "second", "third")[opening - 1]} result" to view it.')
    if scope:
        suffix += ' ' + scope
    clauses = []
    groups = []
    for ordinal, item in enumerate(items[:3], 1):
        media, day = item.get('kind'), d.taken_day(item.get('taken_at'))
        if (reply_length is None and groups and day and media in ('image', 'video')
                and (media, day) == groups[-1][:2]):
            groups[-1][2].append(ordinal)
        else:
            groups.append((media, day, [ordinal]))
    for media, day, positions in groups:
        ordinal = positions[0]
        kind = ({'image': '照片', 'video': '视频'}.get(media, '素材') if zh else
                {'image': 'a photo', 'video': 'a video'}.get(media, 'an item'))
        if day is None:
            dated = '日期未记录' if zh else 'date not recorded'
        else:
            year, month, date_day = map(int, day.split('-'))
            dated = (f'日期记录为 {year}年{month}月{date_day}日' if zh else
                     f'recorded date {_MONTH_NAMES[month - 1]} {date_day}, {year}')
        if len(positions) == 1:
            clause = (f'第{ordinal}项是{kind}，{dated}。' if zh else
                      f'Result {ordinal} is {kind}, {dated}. ')
        else:
            noun = 'photos' if media == 'image' else 'videos'
            if len(groups) == 1:
                prefix = f'找到 {total} 项。' if zh else f'Found {total} results. '
                lead = f'前{len(positions)}项都' if zh else f'The first {len(positions)}'
            else:
                lead = (f'第{ordinal}、{positions[-1]}项' if zh else
                        f'Results {ordinal} and {positions[-1]}')
            clause = (f'{lead}是{kind}，{dated}。' if zh else
                      f'{lead} are {noun} dated {_MONTH_NAMES[month - 1]} {date_day}, {year}. ')
        candidate = prefix + ''.join(clauses) + clause + suffix
        if len(candidate.encode('utf-8')) > MAX_REPLY_BYTES:
            break
        clauses.append(clause)
    return prefix + ''.join(clauses) + suffix


def _date_filter(words, now):
    normalized = words.casefold()
    match = re.search(r'(?<!\d)(20\d{2})[年/.-](1[0-2]|0?[1-9])(?:月)?(?!\d)', normalized)
    if match:
        year, month = int(match.group(1)), int(match.group(2))
    else:
        absolute_year = re.search(r'(?<!\d)(20\d{2})年(?!\d)', normalized)
        year = int(absolute_year.group(1)) if absolute_year else now.year - (1 if '去年' in normalized or 'last year' in normalized else 0)
        month_match = re.search(r'(?<!\d)(1[0-2]|0?[1-9])月(?:份)?', normalized)
        month = int(month_match.group(1)) if month_match else None
        if month is None:
            chinese = re.search(r'(十一|十二|十|[一二三四五六七八九])月(?:份)?', normalized)
            month = CHINESE_MONTHS[chinese.group(1)] if chinese else None
        if absolute_year is None and year == now.year and month is None and not ('今年' in normalized or 'this year' in normalized):
            return None
    if month is None:
        return {'from': f'{year:04d}-01-01', 'to': f'{year:04d}-12-31'}
    last = calendar.monthrange(year, month)[1]
    return {'from': f'{year:04d}-{month:02d}-01', 'to': f'{year:04d}-{month:02d}-{last:02d}'}


def _matches(words, items):
    haystack = words.casefold()
    found, matched = [], []
    for item in items:
        labels = [item.get('label'), *item.get('aliases', [])]
        # Reviewed bilingual display labels commonly use "English / 中文".
        labels += [part.strip() for label in labels if type(label) is str
                   for part in label.split('/')]
        hits = [label.casefold() for label in labels if type(label) is str
                and len(label.strip()) >= 2 and label.casefold() in haystack]
        if hits:
            found.append(item['id'])
            matched.append(max(hits, key=len))
    return found[:20], matched


def _unmatched(words, labels):
    remaining = d.fold(words)
    for label in sorted(labels, key=len, reverse=True):
        remaining = remaining.replace(d.fold(label), ' ')
    remaining = re.sub(r'(?<!\d)20\d{2}(?:年(?:(?:1[0-2]|0?[1-9])(?:月(?:份)?)?(?!\d))?|[/.\-](?:1[0-2]|0?[1-9])月?(?!\d))', ' ', remaining)
    remaining = re.sub(r'\b(?:last year|this year)\b|去年|今年|(?<!\d)(?:1[0-2]|0?[1-9])月(?:份)?|(?:十一|十二|十|[一二三四五六七八九])月(?:份)?', ' ', remaining)
    remaining = re.sub(SEARCH_PREFIX + '|' + REFINE_PREFIX, ' ', remaining)
    remaining = _ZH_SINGLE_PHOTO_ARTICLE.sub(' ', remaining)
    remaining = re.sub(r'视频|影片|照片|图片|相片|\b(?:videos?|movies?|photos?|pictures?|images?)\b', ' ', remaining)
    remaining = re.sub(r'\b(?:the|from|by|in|of|at|and|me|some)\b|[的、，。！？:：,.!?\s]+', '', remaining)
    # A trailing question particle is allowed only when every substantive detail
    # was consumed. Words such as 不要/删除 or unknown places remain unmatched.
    return '' if remaining == '呢' else remaining


def _facets(engine, token, library, facet, binding):
    result = []
    for page in range(1, 6):
        response = engine.call('facets', token, library, lambda: False,
                               {'facet': facet, 'page': page, 'page_size': 100,
                                'binding': binding if page > 1 else binding})
        result.extend(response['items'])
        if not response['has_more']:
            break
    return result


def _normalize_cards(result):
    # Mirror discovery_transport's external card normalization; native clients
    # must not receive invalid dimensions from old imported metadata.
    for item in result['items']:
        for field in ('width', 'height'):
            value = item[field]
            if type(value) is not int or not 1 <= value <= 1000000:
                item[field] = None
        value = item['duration_sec']
        if value is not None and (type(value) not in (int, float) or not math.isfinite(value)
                                  or not 0 <= value <= 1e9):
            item['duration_sec'] = None
    return result


def _search(engine, token, library, binding, filters, fingerprint=None, cancelled=None, *,
            count=False, entity_words=None, date_scope=None, day_words=None, peak=False, durations=False):
    action = 'counted_search' if count or date_scope or durations else 'search'
    params = {'binding': binding, 'filters': filters, 'page': 1,
              'page_size': PAGE_SIZE, 'fingerprint': fingerprint}
    if durations:
        params['durations'] = True
    if date_scope:
        params['date_scope'] = date_scope
        if peak:
            params['peak'] = True
        if day_words is not None:
            params['day_words'] = day_words
            if entity_words is not None:
                params['entity_words'] = entity_words
    elif entity_words is not None and not count and not durations:
        action = 'search_and_entities'
        params['words'] = entity_words
    return _normalize_cards(engine.call(action, token, library, cancelled or (lambda: False), params))


def _context_result(engine, token, library, context, cancelled=None, *, count=False, entity_words=None,
                    region_position=None, region_kind=None, region_words=None, date_scope=None, day_words=None,
                    peak=False, durations=False):
    from .assistant_search import SearchRuntime, SearchTally
    if context.get('search_version', 1) != (engine.search_version if isinstance(engine, SearchRuntime) else 1):
        raise AssistantChanged()
    # Singleton lookup contexts use the same bounded wire shape as search. The
    # fingerprint binds the explicit ID and current session/membership/source.
    ids = context['visible_ids']
    singleton = (context['filters'] == {} and context['total'] == 1 and len(ids) == 1
                 and context['fingerprint'] == d.assistant_asset_fingerprint(context['binding'], ids[0]))
    if region_position is not None or region_words is not None:
        result = _normalize_cards(engine.call('search_with_region', token, library, cancelled or (lambda: False),
            {'binding': context['binding'], 'filters': context['filters'], 'page_size': PAGE_SIZE,
             'fingerprint': context['fingerprint'], 'asset_id': ids[0] if singleton else None,
             'position': region_position, 'kind': region_kind, 'region_words': region_words}))
    elif singleton:
        result = _normalize_cards(engine.call('assistant_asset', token, library, cancelled or (lambda: False),
            {'asset_id': ids[0], 'binding': context['binding'], 'fingerprint': context['fingerprint']}))
        if count or date_scope or durations:
            tally = SearchTally(date_scope, peak=peak, durations=durations)
            for item in result['items']:
                tally.observe(item['kind'], item['taken_at'], item['duration_sec'])
            result = tally.finish(result)
    else:
        result = _search(engine, token, library, context['binding'], context['filters'],
                         context['fingerprint'], cancelled, count=count, entity_words=entity_words,
                         date_scope=date_scope, day_words=day_words, peak=peak, durations=durations)
    if [item['id'] for item in result['items']] != ids or result['total'] != context['total']:
        raise AssistantChanged()
    return result


def _capture_day_choice(result, edge):
    """Resolve one unambiguous recorded date and the number that must survive narrowing."""
    if edge == 'peak':
        count, days, first, _ = result['_capture_peak']
        return (first, count) if days == 1 else (None, 0)
    _, dated, first, last = result['_capture_span']
    if edge == 'same':
        return (first, dated) if first == last else (None, 0)
    return (first if edge == 'first' else last), result['_day_ties'][edge]


def _keep_date_results(current, existing, reply):
    return {'version': 1, 'kind': 'clarification', 'reply': reply, 'context': current,
            'filters': current['filters'], 'items': existing['items'], 'total': existing['total'],
            'has_more': existing['has_more'], 'effect': None}


def _capture_period_prompt(current, existing, scope, unit, lang):
    """Retain all current cards when the last answer spans more than one requested period."""
    summary = _capture_span_reply(existing['_capture_span'], scope, current['filters'], lang)
    if lang == 'zh':
        name = {'day': '哪一天', 'week': '哪一周', 'month': '哪个月', 'year': '哪一年'}[unit]
        reply = f'{summary}你指的是{name}？原来的结果已保留。'
    else:
        reply = f'{summary} Which {unit} do you mean? I kept your current results.'
    return _keep_date_results(current, existing, reply)


def _complete_recorded_day(engine, token, library, current, focus, words, source, lang, reply_length, now):
    """Recompute the dates before using a direct answer to a day clarification."""
    from .search_pending import PENDING_TTL_SECONDS
    from .search_refinement import recorded_day_answer, recorded_day_target, resolve_recorded_day
    answer = recorded_day_answer(words)
    target = recorded_day_target(focus['question'])
    scope = focus['scope']
    if not answer or not target or scope not in ('all', 'image', 'video'):
        raise AssistantChanged()
    existing = _context_result(engine, token, library, current, date_scope=scope,
                               day_words=(focus['question'], words))
    source.update(existing)
    if not 0 <= now - focus['asked_at'] <= PENDING_TTL_SECONDS:
        return _keep_date_results(current, existing,
            '这次日期提问已过期。请重新说完整日期和想看的内容。' if lang == 'zh' else
            'That date question has expired. Please repeat the full date and what to look for.')
    _, dated, start, end = existing['_capture_span']
    if not current['filters'] or not existing.get('_day_ties') or not dated or start == end:
        return _keep_date_results(current, existing,
            '我没法确定这个日期。请说出完整日期和想看的内容。' if lang == 'zh' else
            'I couldn’t confirm that day. Please give the full date and what to look for.')
    day = resolve_recorded_day(answer, start, end)
    if not day:
        return _capture_period_prompt(current, existing, scope, 'day', lang)
    chosen = {**current['filters'], 'date': {'from': day, 'to': day}}
    media = scope if target == 'keep' else target
    if media != 'all':
        chosen['media'] = ['image', 'video'] if media == 'both' else [media]
    narrowed = {}
    result = _search_reply(engine, token, library, current['binding'], chosen, narrowed, lang, reply_length)
    if media == scope and day in (start, end):
        expected = existing['_day_ties']['first' if day == start else 'last']
        if result['total'] != expected:
            return _keep_date_results(current, existing,
                '那天的部分结果还不能按日期筛选。已保留原来的结果。' if lang == 'zh' else
                'Some items from that day aren’t searchable by date yet. I kept your current results.')
    source.clear()
    source.update(narrowed)
    return result


def _narrow_capture_day(engine, token, library, current, existing, edge, scope, source, lang, reply_length,
                        *, prior_search, previous_edge, words):
    """Keep all ties on an actual recorded day. Never expand an exact ID into a library search."""
    from .search_explanation import people_scope_notice
    zh = lang == 'zh'
    span = existing['_capture_span']
    total, dated, first, last = span
    original = existing
    filters = current['filters']

    def unchanged(reply):
        return _keep_date_results(current, existing, reply)

    if not filters or not dated:
        return unchanged(_capture_span_reply(span, scope, filters, lang))
    if not existing.get('_day_ties'):
        return unchanged('我没法确定这个日期筛选条件。请说出具体日期，原来的结果仍然保留。' if zh else
                         'I couldn’t apply that date filter. Try a specific date. I kept your current results.')
    if prior_search is not None:
        # Comparing recorded days needs a fresh authorized read of the
        # whole search as well as the selected day. Never return its cards.
        parent = _context(prior_search, library)
        base = dict(parent['filters'])
        base.pop('date', None)
        media = filters.get('media')
        if media in (['image'], ['video']) and media != base.get('media'):
            if media[0] not in base.get('media', ['image', 'video']):
                raise AssistantChanged()
            scope = media[0]
            base['media'] = media
        if (parent['binding'] != current['binding'] or parent.get('search_version') != engine.search_version
                or filters != {**base, 'date': {'from': first, 'to': first}} or first != last):
            raise AssistantChanged()
        if previous_edge not in ('first', 'last', 'peak') or previous_edge == edge:
            raise AssistantChanged()
        original = _context_result(engine, token, library, parent, date_scope=scope, day_words=words,
                                   peak='peak' in (edge, previous_edge))
        total, dated, _, _ = original['_capture_span']
        if not original.get('_day_ties'):
            raise AssistantChanged()
        previous_day, previous_count = _capture_day_choice(original, previous_edge)
        if not dated or filters['date']['from'] != previous_day or current['total'] != previous_count:
            raise AssistantChanged()
    day, expected = _capture_day_choice(original, edge)
    if not day:
        if edge == 'same':
            return _capture_period_prompt(current, existing, scope, 'day', lang)
        answer = _capture_peak_reply(original, scope, filters, lang)
        return unchanged(answer + ('请说出具体日期，当前结果已保留。' if zh else
                                   ' Choose a specific date. I kept your current results.'))
    chosen = {**filters, 'date': {'from': day, 'to': day}}
    if scope != 'all':
        chosen['media'] = [scope]
    if chosen == filters:
        reply = (_capture_peak_reply(original, scope, filters, lang) if edge == 'peak' else
                 _capture_span_reply(span, scope, filters, lang))
        return {'version': 1, 'kind': 'results', 'reply': reply,
                'context': current, 'filters': filters, 'items': existing['items'],
                'total': existing['total'], 'has_more': existing['has_more'], 'effect': None}
    narrowed = {}
    answer = _search_reply(engine, token, library, current['binding'], chosen, narrowed, lang, reply_length)
    if answer['total'] != expected:
        return unchanged('那天的部分结果还不能按日期筛选。已保留原来的结果。' if zh else
                         'Some items from that day aren’t searchable by date yet. I kept your current results.')
    source.clear()
    source.update(narrowed)
    if edge == 'peak':
        answer['reply'] = _capture_peak_reply(original, scope, chosen, lang)
        return answer
    n = answer['total']
    date = _capture_day_text(day, zh)
    media = chosen.get('media')
    if edge == 'same':
        reply = _capture_span_reply((n, n, day, day), scope, {}, lang)
    elif zh:
        unit = '张照片' if media == ['image'] else '段视频' if media == ['video'] else '项结果'
        subject = '照片' if scope == 'image' else '视频' if scope == 'video' else ''
        reply = f'{subject}{"最早" if edge == "first" else "最晚"}的拍摄日期是 {date}。这天有 {n} {unit}。'
    else:
        noun = 'photo' if media == ['image'] else 'video' if media == ['video'] else 'result'
        subject = f' for matching {noun}s' if scope != 'all' else ''
        reply = (f'The {"earliest" if edge == "first" else "latest"} recorded date{subject} is {date}. '
                 f'I found {n} {noun}{"s" if n != 1 else ""} from that day.')
    if dated < total:
        reply += (f'另有 {total - dated} 项没有记录日期。' if zh else
                  f' I left out {total - dated} without dates.')
    answer['reply'] = (reply + ' ' + people_scope_notice(chosen, lang)).rstrip()
    return answer


def _same_region_reply(engine, token, library, words, current, focus, media, source, lang, reply_length,
                       *, now, period=None):
    """Use the reviewed region and update only the explicitly requested slots."""
    existing = None
    unsupported = period in ('unsupported', 'expired')
    reply = ('我还不能确定你指的是哪个地区。请说出地点，或先问“第一张照片是在哪儿拍的？”' if lang == 'zh' else
             'Which region do you mean? Name a place or ask “Where was the first photo taken?”')
    if period == 'expired':
        reply = ('这次追问已过期。请重新说出地点、日期和想看的内容。' if lang == 'zh' else
                 'That question has expired. Please repeat the place, date and what to look for.')
    elif unsupported:
        reply = ('请用 1 到 12 周、月或年，比如“同一个地方，往前一周呢？”。其他要求请分别提出。'
                 if lang == 'zh' else 'Try “Same place, a week earlier?” Use 1 to 12 weeks, months or years, '
                 'and ask for other changes separately.')
    if current is not None:
        position = focus['ordinal'] if focus and focus['topic'] == 'place' else None
        locations = current['filters'].get('locations', ())
        # An explicit question about an item takes precedence. Never substitute
        # the current filter if that item itself lacked an unambiguous answer.
        lookup = not unsupported and (position is not None or (type(locations) is list and len(locations) == 1))
        existing = _context_result(engine, token, library, current, region_position=position if lookup else None,
                                   region_words=words if lookup else None)
        region = existing.pop('_reviewed_region', None)
        if region is not None:
            if locations and region['id'] not in locations:
                raise AssistantChanged()
            filters = {**current['filters'], 'locations': [region['id']]}
            if media is not None:
                filters['media'] = media
            reason = None
            if period is not None:
                from .search_refinement import capture_period_before
                prior = filters.get('date')
                offset = ('month', 2) if period == 'ask' else period
                bounds, reason = capture_period_before(prior, offset, current_year=now.year)
                if period == 'ask':
                    if reason == 'date_reference_invalid_day':
                        offset = ('week', 1)
                        _, reason = capture_period_before(prior, offset, current_year=now.year)
                    if reason is None:
                        example_en, example_zh = (('Two months earlier', '往前两个月') if offset[0] == 'month'
                                                  else ('A week earlier', '往前一周'))
                        label = _capture_period_label(prior, lang == 'zh')
                        source.update(existing)
                        return _keep_date_results(current, existing,
                            f'从 {label} 算起，想往前多久？可以说“{example_zh}”。' if lang == 'zh' else
                            f'How far back from {label}? Try “{example_en}”.')
                elif bounds:
                    filters['date'] = bounds
            if reason is None:
                return _search_reply(engine, token, library, current['binding'], filters, source, lang, reply_length,
                                     same_region=True)
            if reason == 'date_reference_invalid_day':
                reply = ('目标时间段没有原范围中的某个日期。请明确新的拍摄日期或日期范围。' if lang == 'zh' else
                         'One of these dates does not occur in the target period. Specify a new capture date or range.')
            elif reason == 'month_answer_needs_year':
                month = period[1][1]
                reply = (f'你指的是哪一年的{month}月？' if lang == 'zh' else
                         f'Which year do you mean for {_MONTH_NAMES[month - 1]}?')
            elif reason == 'month_answer_needs_month':
                year = period[1][0]
                reply = (f'你指的是 {year} 年的哪个月？' if lang == 'zh' else f'Which month in {year}?')
            elif reason == 'conflicting_calendar_month':
                reply = ('请重新说出要搜索的地点、年份和月份。' if lang == 'zh' else
                         'Please repeat the search with the place, year and month.')
            elif reason == 'invalid_month':
                reply = ('月份应为 1 到 12。请重新指定年份和月份。' if lang == 'zh' else
                         'Choose a month from January to December and include the year.')
            elif reason == 'date_reference_not_earlier':
                reply = ('请选择比当前范围更早的月份，并写明年份。' if lang == 'zh' else
                         'Choose an earlier month and include the year.')
            elif period == ('calendar_year', 1):
                reply = ('请先把拍摄日期限定在同一年内，再查去年同期。' if lang == 'zh' else
                         'Choose a capture-date range within one year before asking for the same period last year.')
            else:
                reply = ('请先指定拍摄日期或有起止日期的范围，再查同一地点更早的照片或视频。' if lang == 'zh' else
                         'Choose a capture date or a range with a start and end date before looking earlier.')
        source.update(existing)
    return {'version': 1, 'kind': 'clarification', 'reply': reply, 'context': current,
            'filters': current['filters'] if current else None,
            'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
            'has_more': existing['has_more'] if existing else False, 'effect': None}


def _compared_media(engine, token, library, words, current, prior):
    """Resolve 'both' only when the last two searches differed solely by media."""
    from .assistant_query_plan import _entity_filters
    if not current or not prior:
        return None
    prior = _context(prior, library)
    before, after = dict(prior['filters']), dict(current['filters'])
    pair = before.pop('media', None), after.pop('media', None)
    if (prior['binding'] != current['binding'] or before != after or
            pair not in ((['image'], ['video']), (['video'], ['image']))):
        return None
    # Re-read the other side under the current principal before combining.
    _context_result(engine, token, library, prior)
    entities = engine.call('entities', token, library, lambda: False, {'words': words})
    if entities.get('binding') != current['binding']:
        raise AssistantChanged()
    data, error = _entity_filters(entities)
    if error:
        return None
    groups, labels, enabled = data
    if 'media' not in enabled or labels or any(groups.values()):
        return None
    return {**after, 'media': ['image', 'video']}


def _adjacent_unavailable(position, lang):
    if position < 1:
        return ('已经是本页第一项了。' if lang == 'zh' else
                'That’s already the first item on this page.')
    return ('已经是本页最后一项了。' if lang == 'zh' else
            'That’s already the last item on this page.')


def _compared_video_focus(focus, existing, filters, now, language):
    """Recreate a recent answer from the live result. Stored prose alone cannot select a card."""
    from .search_explanation import explain_video_time
    from .search_pending import PENDING_TTL_SECONDS
    metric = focus['comparison']
    extreme = existing['_video_extremes'][metric]
    if not extreme or not 0 <= now - focus['asked_at'] <= PENDING_TTL_SECONDS:
        return None, None
    # Old clients and ambiguous follow-ups can have a count or a different
    # answer under the same wording. Require a complete match in either locale.
    if not any(focus['answer'] == explain_video_time(existing, filters, locale, metric=metric)
               for locale in ('zh', 'en')):
        return None, None
    _, position, ties = extreme
    zh = language == 'zh'
    if existing['_video_duration'][0] != existing['_media_counts']['video']:
        return None, ('有些视频缺少时长。请按缩略图上的编号打开。' if zh else
                      'Some videos have no recorded length. Open one by its thumbnail number.')
    if ties != 1:
        return None, (f'有 {ties} 段视频并列。请按缩略图上的编号打开。' if zh else
                      f'{ties} videos are tied. Open one by its thumbnail number.')
    cards = existing['items']
    if position > len(cards) and not focus['steps']:
        page = (position - 1) // existing['page_size'] + 1
        return None, (f'这段视频在第 {page} 页。先说“翻到第 {page} 页”，再说“打开第 {position} 项”。' if zh else
                      f'That video is on page {page}. Say “Go to page {page}”, then “Open item {position}”.')
    if not 1 <= position <= len(cards) or cards[position - 1]['kind'] != 'video':
        return None, None
    for step in focus['steps']:
        position += step
        if not 1 <= position <= len(cards):
            return None, None
    return {'topic': focus['topic'], 'ordinal': position}, None


def _capture_reply(question, current, existing, focus, lang, *, region=None):
    from .result_explanation import capture_target, video_duration_reply
    items = existing['items'] if existing else []
    anchor = focus and focus['ordinal']
    position = capture_target(question, items, anchor)
    duration = question.get('duration')
    if duration and position and items[position - 1]['kind'] != 'video':
        position = None
    day = d.taken_day(items[position - 1].get('taken_at')) if position and not duration else None
    if not position and 'step' in question and anchor:
        adjacent = anchor + question['step']
        if not 1 <= adjacent <= len(items):
            reply = _adjacent_unavailable(adjacent, lang)
        elif duration:
            reply = (f'第 {adjacent} 项与所问的视频不符。请按列表编号指定视频。' if lang == 'zh' else
                     f'Item {adjacent} doesn’t match the video requested. Which video number do you mean?')
        elif question.get('place'):
            reply = (f'第 {adjacent} 项的类型不同。可以问“第 {adjacent} 项是在哪儿拍的？”'
                     if lang == 'zh' else
                     f'Item {adjacent} is a different media type. Try “Where was item {adjacent} taken?”')
        else:
            reply = (f'第 {adjacent} 项的类型不同。可以问“第 {adjacent} 项是哪天拍的？”'
                     if lang == 'zh' else
                     f'Item {adjacent} is a different media type. Try “When was item {adjacent} taken?”')
    elif duration and not position:
        reply = ('请指定当前列表中的视频，比如“第 2 项视频有多长？”'
                 if lang == 'zh' else 'Which video do you mean? Try “How long is item 2?”')
    elif duration:
        reply = video_duration_reply(position, items[position - 1]['duration_sec'], lang)
    elif not position and question.get('place'):
        reply = ('请指定当前结果的编号和类型，比如“第 2 项是在哪儿拍的？”'
                 if lang == 'zh' else 'Which item do you mean? Try “Where was item 2 taken?”')
    elif not position:
        reply = ('请指定当前结果中显示的编号和对应的类型，比如“第 2 项是什么时候拍的？”'
                 if lang == 'zh' else
                 'Use a matching number and type from the current results, like “When was item 2 taken?”')
    elif question.get('place'):
        if region:
            reply = (f'第 {position} 项匹配的已审核地区是“{region}”。' if lang == 'zh' else
                     f'Item {position} matches the reviewed region “{region}”.')
        else:
            reply = (f'目前无法确认第 {position} 项属于哪个已审核地区。' if lang == 'zh' else
                     f'I can’t confirm a single reviewed region for item {position}.')
    elif not day:
        reply = (f'第 {position} 项没有记录拍摄日期。' if lang == 'zh' else
                 f'Item {position} has no recorded capture date.')
    else:
        year, month, number = map(int, day.split('-'))
        reply = (f'第 {position} 项的拍摄日期是 {year}年{month}月{number}日。' if lang == 'zh' else
                 f'Item {position} was taken on {_MONTH_NAMES[month - 1]} {number}, {year}.')
    return {'version': 1, 'kind': 'results' if position and (day or question.get('place') or duration) else 'clarification', 'reply': reply,
            'context': current, 'filters': current['filters'] if current else None, 'items': items,
            'total': existing['total'] if existing else 0,
            'has_more': existing['has_more'] if existing else False, 'effect': None}


def _turn(engine, token, library, words, previous, clock, *, language=None, continuation=None,
          planner_outcome=None, reply_length='standard', prior_search=None, result_focus=None):
    from .assistant_search import SearchRuntime
    if isinstance(engine, SearchRuntime):
        with engine.turn_scope(reuse_from=engine):
            return _turn_scoped(engine, token, library, words, previous, clock, language=language,
                                continuation=continuation, planner_outcome=planner_outcome,
                                reply_length=reply_length, prior_search=prior_search, result_focus=result_focus)
    return _turn_scoped(engine, token, library, words, previous, clock, language=language,
                        continuation=continuation, planner_outcome=planner_outcome,
                        reply_length=reply_length)


def _turn_scoped(engine, token, library, words, previous, clock, *, language=None, continuation=None,
                 planner_outcome=None, reply_length='standard', prior_search=None, result_focus=None):
    from .assistant_search import SearchRuntime
    v2 = isinstance(engine, SearchRuntime)
    if previous is not None:
        previous = _context(previous, library)
    # A new explicit search may leave a legacy result behind. Refinements and
    # ordinal opens must retain the original protocol and source binding.
    from .search_explanation import asks_for_both, search_history_action
    from .search_refinement import query_mode
    history_request = v2 and continuation is None and search_history_action(words) is not None
    both = v2 and continuation is None and asks_for_both(words)
    planned_mode = None
    if v2 and result_focus and result_focus['topic'] in ('peak_day', 'recorded_range'):
        from .search_refinement import capture_reference_unit
        if continuation is not None or not previous or not capture_reference_unit(words):
            raise AssistantChanged()
        planned_mode = 'refine'
        new_search = False
    elif v2 and result_focus and result_focus['topic'] in ('recorded_day_reply', 'region_period_reply'):
        if continuation is not None or not previous:
            raise AssistantChanged()
        planned_mode = 'refine'
        new_search = False
    elif v2 and result_focus and result_focus['topic'] == 'month_day':
        # A short month answer can only narrow this exact private search.
        from .search_refinement import month_answer, month_question
        if (continuation is not None or not previous or not month_answer(words)
                or (result_focus.get('partial') is not None and not month_answer(result_focus['partial']))
                or not month_question(result_focus['question'], previous['filters'])):
            raise AssistantChanged()
        planned_mode = 'refine'
        new_search = False
    elif history_request or both or _refers_to_results(words):
        new_search = False
    elif v2 and engine.search_version == 3:
        from .search_intent import intent_mode
        planned_mode = intent_mode(words)
        new_search = planned_mode == 'search'
        if new_search:
            # An independent new v3 request reads the current authorized
            # library even when a previous result snapshot has gone stale.
            previous = None
    elif v2:
        planned_mode = query_mode(words)
        new_search = planned_mode == 'search'
    else:
        new_search = bool(re.match(SEARCH_PREFIX, words.strip().casefold()))
    if (previous is not None and previous.get('search_version', 1) != (engine.search_version if v2 else 1)
            and new_search):
        previous = None
    source = {}
    if history_request or both:
        # Only a private workspace can supply a comparison. Stateless
        # callers retain their verified results and get a concrete prompt.
        if previous is not None:
            source = _context_result(engine, token, library, previous)
        lang = language if language in ('zh', 'en') else _language(words)
        combined = _compared_media(engine, token, library, words, previous, prior_search) if both else None
        if combined:
            result = _search_reply(engine, token, library, previous['binding'], combined, source, lang, reply_length)
        else:
            if both and previous is None:
                reply = ('你想找哪两种内容？请先说说想找什么，比如“找九月的照片”。' if lang == 'zh' else
                         'Which two do you mean? Start with a search like “find photos in September”.')
            elif both:
                reply = ('你指的是哪两种？如果想一起看照片和视频，可以说“照片和视频都要”。' if lang == 'zh' else
                         'Which two do you mean? To include both types, say “both photos and videos”.')
            else:
                reply = ('请在原来的私密对话中回到上一次搜索。' if lang == 'zh' else
                         'Open the original private conversation to go back to an earlier search.')
            result = {'kind': 'clarification', 'reply': reply,
                      'context': previous, 'filters': previous['filters'] if previous else None,
                      'items': source.get('items', []), 'total': source.get('total', 0),
                      'has_more': source.get('has_more', False), 'effect': None}
    else:
        result = _turn_impl(engine, token, library, words, previous, clock, language=language,
                            source=source, continuation=continuation, planned_mode=planned_mode,
                            planner_outcome=planner_outcome, reply_length=reply_length, result_focus=result_focus,
                            prior_search=prior_search)
    if v2:
        result['version'] = engine.search_version
        interpretation = source.get('interpretation')
        if result['context'] is not None:
            result['context'] = dict(result['context'], search_version=engine.search_version)
        if interpretation is None:
            presentation = engine.call('presentation', token, library, lambda: False,
                {'binding': result['context']['binding']} if result['context'] else {})
            interpretation = {key: value for key, value in presentation.items() if key != 'version'}
            interpretation.update(people=[], tags=[], locations=[])
        result['interpretation'] = interpretation
    return result


def _turn_impl(engine, token, library, words, previous, clock, *, planned_mode, language=None, source=None,
               continuation=None, planner_outcome=None, reply_length='standard', result_focus=None, prior_search=None):
    from .assistant_search import SearchRuntime
    search_v2 = isinstance(engine, SearchRuntime)
    search_v3 = search_v2 and engine.search_version == 3
    if continuation is not None:
        from .assistant_query_plan import _valid_previous
        valid_date = (type(continuation) is dict and
                      set(continuation) in ({'binding', 'date'},
                                            {'binding', 'date', 'redacted_span'}) and
                      _valid_previous({'date': continuation.get('date')}))
        valid_description = (type(continuation) is dict and
                             set(continuation) == {'binding', 'context_digest'} and
                             type(continuation.get('context_digest')) is str and
                             re.fullmatch('[0-9a-f]{64}', continuation['context_digest']) is not None)
        if (not search_v2 or type(continuation) is not dict or
                (not valid_date and not valid_description) or
                (valid_description and not search_v3) or
                (valid_date and previous is not None) or
                (valid_description and previous is None) or
                type(continuation.get('binding')) is not str or
                re.fullmatch('[0-9a-f]{64}', continuation['binding']) is None):
            raise AssistantChanged()
    source = {} if source is None else source
    lang = language if language in ('zh', 'en') else _language(words)
    if search_v2 and result_focus and result_focus['topic'] == 'recorded_day_reply':
        return _complete_recorded_day(engine, token, library, _context(previous, library),
                                      result_focus, words, source, lang, reply_length, int(clock()))
    now = datetime.fromtimestamp(clock())
    existing = None
    from .search_explanation import (capture_day_request, describe_count_query, explain_count,
                                     date_summary_request, explain_video_time, video_time_request)
    from .result_explanation import capture_position, parse_capture_question, region_media, region_period
    question = parse_capture_question(words) if search_v2 and continuation is None else None
    period_reply = result_focus if search_v2 and result_focus and result_focus['topic'] == 'region_period_reply' else None
    if period_reply:
        result_focus = period_reply['focus']
    comparison_hint = None
    if search_v2 and result_focus and 'comparison' in result_focus:
        if previous is None or continuation is not None:
            raise AssistantChanged()
        if question and question['ordinal'] and not question['followup']:
            result_focus = None  # A new explicit position needs no previous clip.
        else:
            existing = _context_result(engine, token, library, previous, durations=True)
            result_focus, comparison_hint = _compared_video_focus(
                result_focus, existing, previous['filters'], int(clock()), lang)
    if search_v2 and continuation is None:
        if period_reply:
            from .result_explanation import region_period_answer
            from .search_pending import PENDING_TTL_SECONDS
            earlier = region_period(period_reply['question'])
            partial = period_reply.get('partial')
            step = region_period_answer(words, partial=partial)
            if not earlier or earlier[0] != 'ask' or not step:
                raise AssistantChanged()
            if not 0 <= int(clock()) - period_reply['asked_at'] <= PENDING_TTL_SECONDS:
                step = 'expired'
            period = step, earlier[1]
        else:
            period = region_period(words)
        same_region = period[1] if period is not None else region_media(words)
        if period is not None or same_region is not None:
            operands = (tuple(part for part in (period_reply['question'], partial, words) if part is not None)
                        if period_reply else words)
            return _same_region_reply(engine, token, library, operands, previous, result_focus, same_region,
                                      source, lang, reply_length, period=period[0] if period else None, now=now)
    topic = result_focus and result_focus['topic']
    if question and question['followup'] and topic in ('place', 'duration'):
        question = {**question, topic: True}
    where = question if question and question.get('place') else None
    region = None
    count_request = search_v2 and describe_count_query(words)
    metric, relative_length = video_time_request(words) if search_v2 and continuation is None else (None, False)
    durations = metric is not None
    date_scope, calendar_mode = date_summary_request(words) if search_v2 and continuation is None else (None, None)
    peak = calendar_mode == 'peak'
    day_request = capture_day_request(words) if search_v2 and continuation is None else None
    anchor_scope = result_focus['scope'] if topic in ('peak_day', 'recorded_range') else None
    if day_request:
        inherited = result_focus['scope'] if topic == 'date_span' else None
        date_scope = day_request[1] or inherited or 'all'
        peak = day_request[0] == 'peak' and prior_search is None
    condition_words = re.sub(r'[“"][^“”"]+[”"]', ' ', words) if search_v2 else words
    if topic == 'month_day':
        # Only the authorized name resolver receives the short operands.
        # They remain separate in the transcript and never go to a model.
        condition_words = ' '.join(filter(None, (result_focus['question'], result_focus.get('partial'), words)))
        if len(condition_words.encode('utf-8')) > 1024:
            raise AssistantChanged()
    current_entities = None
    if previous is not None:
        previous = _context(previous, library)
        # Only regular follow-ups need the same facets as the page being
        # restored. Never pass quoted text to name resolution or expose the
        # internal matches to clients or persisted conversation summaries.
        combine = (type(engine) is SearchRuntime and continuation is None
                   and planned_mode in ('refine', 'media_question') and not count_request and not durations)
        if anchor_scope:
            from .search_refinement import keeps_recorded_day
            # Only a different medium or period goes through ordinary planning.
            # Resolve its wording while revalidating the date answer.
            same_day = keeps_recorded_day(words, anchor_scope)
            combine = combine and not same_day
        if where:
            position = capture_position(where, len(previous['visible_ids']), result_focus and result_focus['ordinal'])
            existing = _context_result(engine, token, library, previous,
                                       region_position=position, region_kind=where['kind'])
            reviewed = existing.pop('_reviewed_region', None)
            region = reviewed and reviewed['label']
        elif existing is None or combine:
            existing = _context_result(engine, token, library, previous, count=count_request, durations=durations,
                                       date_scope=anchor_scope or date_scope,
                                       day_words=words if day_request or anchor_scope else None,
                                       peak=peak or topic == 'peak_day' or calendar_mode == 'days',
                                       entity_words=condition_words if combine else None)
        current_entities = existing.pop('_turn_entities', None)
        source.update(existing)
        if anchor_scope:
            from .search_refinement import capture_period, capture_reference_unit
            # A range can identify one month even if it includes several days.
            # Never choose its first day or fall back to an older card.
            edge = 'peak' if topic == 'peak_day' else result_focus.get('edge', 'same')
            anchor_day, _ = _capture_day_choice(existing, edge)
            if not existing.get('_day_ties') or same_day or (
                    anchor_day is None and (edge == 'peak' or not existing['_capture_span'][1])):
                return _narrow_capture_day(engine, token, library, previous, existing, edge, anchor_scope,
                                           source, lang, reply_length, prior_search=None, previous_edge=None,
                                           words=words)
            if anchor_day is None:
                unit = capture_reference_unit(words)
                _, _, start, end = existing['_capture_span']
                bounds = capture_period(start, unit)
                if not bounds or bounds != capture_period(end, unit):
                    return _capture_period_prompt(previous, existing, anchor_scope, unit, lang)
                anchor_day = start
    if continuation is not None and valid_description:
        from .search_pending import description_context_digest
        try:
            matches_context = description_context_digest(previous) == continuation['context_digest']
        except ValueError:
            matches_context = False
        if not matches_context:
            raise AssistantChanged()
    if search_v2:
        from .search_explanation import (describe_filter_query, explain_filters,
                                         describe_empty_query, no_results_guidance)
        explain_request = describe_filter_query(words)
        empty_request = describe_empty_query(words)
        if explain_request or empty_request or count_request or date_scope or durations:
            if existing is None:
                if durations:
                    return {'version': 1, 'kind': 'clarification',
                            'reply': ('请先查找视频，再问我时长。' if lang == 'zh' else
                                      'Search for videos first, then ask about their lengths.'),
                            'context': None, 'filters': None, 'items': [], 'total': 0,
                            'has_more': False, 'effect': None}
                if date_scope:
                    return {'version': 1, 'kind': 'clarification',
                            'reply': ('请先查找照片或视频，再问拍摄日期。' if lang == 'zh' else
                                      'Search for photos or videos first, then ask when they were taken.'),
                            'context': None, 'filters': None, 'items': [], 'total': 0,
                            'has_more': False, 'effect': None}
                if count_request:
                    return {'version': 1, 'kind': 'clarification',
                            'reply': ('请先查找照片或视频，再问我有多少项。' if lang == 'zh' else
                                      'Search for photos or videos first, then ask how many matched.'),
                            'context': None, 'filters': None, 'items': [], 'total': 0,
                            'has_more': False, 'effect': None}
                return {'version': 1, 'kind': 'clarification',
                        'reply': ('请先查找照片或视频，再询问当前筛选条件。' if lang == 'zh' else
                                  'Search for photos or videos first, then ask about the current filters.'),
                        'context': None, 'filters': None, 'items': [], 'total': 0,
                        'has_more': False, 'effect': None}
            if day_request:
                return _narrow_capture_day(engine, token, library, previous, existing, day_request[0],
                                           date_scope, source, lang, reply_length,
                                           prior_search=prior_search, words=words,
                                           previous_edge=result_focus['edge'] if topic == 'day_series' else None)
            if peak:
                reply = _capture_peak_reply(existing, date_scope, previous['filters'], lang)
            elif date_scope:
                reply = _calendar_reply(existing, date_scope, previous['filters'], lang, calendar_mode)
            elif durations:
                if (relative_length and topic != 'video_length' and previous['filters'].get('media') != ['video']
                        and existing['_media_counts']['video']):
                    # A mixed set alone cannot resolve "the shortest one".
                    # Give a true overview and leave the same cards and picks.
                    reply = explain_count(existing['total'], existing['_media_counts'], previous['filters'], lang)
                    if metric == 'total':
                        reply += (' 想知道视频总时长，可以问“看完这些视频要多久？”' if lang == 'zh' else
                                  ' For the matching videos, ask “How long to watch these videos?”')
                    else:
                        example = '哪段视频最长？' if metric == 'longest' else '哪段视频最短？'
                        reply += (f' 想比较时长，可以问“{example}”' if lang == 'zh' else
                                  f' To compare lengths, ask “Which video is the {metric}?”')
                else:
                    reply = explain_video_time(existing, previous['filters'], lang, metric=metric)
            elif count_request:
                reply = explain_count(existing['total'], existing['_media_counts'],
                                      previous['filters'], lang, question=words)
            elif explain_request:
                reply = explain_filters(previous['filters'], existing.get('interpretation', {}), lang)
            elif existing['total'] == 0:
                reply = no_results_guidance(previous['filters'], lang)
            else:
                reply = (f'当前查找有 {existing["total"]} 项结果。可以问“现在筛选了哪些条件”。' if lang == 'zh' else
                         f'The current search has {existing["total"]} results. Ask "what filters are active" to review the conditions.')
            return {'version': 1, 'kind': 'results', 'reply': reply,
                    'context': previous, 'filters': previous['filters'], 'items': existing['items'],
                    'total': existing['total'], 'has_more': existing['has_more'], 'effect': None}
    if question:
        if not question['followup'] or topic in ('date', 'place', 'duration'):
            return _capture_reply(question, previous, existing, result_focus, lang, region=region)
        if 'step' in question:
            # A bare "next one?" never authorizes a new search or an open.
            return _capture_reply(question, previous, existing, None, lang)
    from .result_explanation import parse_why_result_query, explain_result
    why_result = parse_why_result_query(words)
    if why_result is not None:
        selected = why_result['ordinal']
        if selected is None and result_focus and continuation is None:
            selected = result_focus['ordinal']
        if selected is None and existing is not None and existing['total'] == 1 and len(existing['items']) == 1:
            selected = 1
        target = (existing['items'][selected - 1]
                  if existing is not None and selected is not None and 1 <= selected <= len(existing['items'])
                  else None)
        if target is None or (why_result['kind'] is not None and target.get('kind') != why_result['kind']):
            reply = ('请按当前列表中的编号和类型提问，比如“为什么是第 2 项？”'
                     if lang == 'zh' else
                     'Use the number and type shown in the current results. Try “Why result 2?”')
            kind = 'clarification'
        else:
            reply = explain_result(target, selected, previous['filters'],
                                   existing.get('interpretation', {}), lang)
            kind = 'results'
        return {'version': 1, 'kind': kind, 'reply': reply, 'context': previous,
                'filters': previous['filters'] if previous else None,
                'items': existing['items'] if existing else [],
                'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False, 'effect': None}
    if _describe_results(words):
        if existing is None:
            return {'version': 1, 'kind': 'clarification',
                    'reply': ('请先查找照片或视频，再说“介绍这些结果”。' if lang == 'zh' else
                              'Search for photos or videos first, then say "describe these results".'),
                    'context': None, 'filters': None, 'items': [], 'total': 0,
                    'has_more': False, 'effect': None}
        return {'version': 1, 'kind': 'results', 'reply': _result_overview(
                    existing, lang, filters=previous['filters'] if search_v2 else None),
                'context': previous, 'filters': previous['filters'], 'items': existing['items'],
                'total': existing['total'], 'has_more': existing['has_more'], 'effect': None}
    numbered = _asset_number(words)
    if numbered is not None:
        asset_id, opens = numbered
        first = engine.call('facets', token, library, lambda: False,
                            {'facet': 'people', 'page': 1, 'page_size': 1})
        found = _normalize_cards(engine.call('assistant_asset', token, library, lambda: False,
            {'asset_id': asset_id, 'binding': first['binding']}))
        requested = _requested_media(words)
        if not found['items'] or (requested and requested != found['items'][0]['kind']):
            return {'version': 1, 'kind': 'clarification',
                    'reply': ('当前相册库中没有可访问的这个编号。请确认编号和相册库。' if lang == 'zh' else
                              'This number is not available in the current library. Check the number and library.'),
                    'context': previous, 'filters': previous['filters'] if previous else None,
                    'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                    'has_more': existing['has_more'] if existing else False, 'effect': None}
        source.clear()
        source.update(found)
        context = {'library_id': library, 'binding': found['binding'], 'fingerprint': found['fingerprint'],
                   'filters': {}, 'visible_ids': [asset_id], 'total': 1}
        reply = ((f'打开编号 {asset_id}。' if opens else f'找到编号 {asset_id}。') if lang == 'zh' else
                 (f'Opening asset {asset_id}.' if opens else f'Found asset {asset_id}.'))
        return {'version': 1, 'kind': 'open' if opens else 'results', 'reply': reply,
                'context': context, 'filters': {}, 'items': found['items'], 'total': 1, 'has_more': False,
                'effect': {'type': 'open_asset', 'asset_id': asset_id} if opens else None}
    from .result_explanation import open_reference, open_step
    reference = open_reference(words) if search_v2 and continuation is None else None
    ordinal = _ordinal(words)
    if reference:
        # Only the private workspace can identify a recently discussed card.
        # A single match on the current page need not be the referred item.
        ordinal = result_focus['ordinal'] + open_step(reference) if result_focus else None
    if reference or ordinal is not None:
        card = (existing['items'][ordinal - 1] if existing and ordinal is not None
                and 1 <= ordinal <= len(existing['items']) else None)
        requested = _requested_media(reference or words)
        if not card or (requested and requested != card['kind']):
            if card:
                reply = (f'第 {ordinal} 项和你说的类型不符。请按当前列表的编号选择，或先筛选照片或视频。'
                         if lang == 'zh' else
                         f'Item {ordinal} is a different media type. Choose its number in the list, or filter by photos or videos first.')
            elif reference and ordinal is not None and existing and existing['items']:
                reply = _adjacent_unavailable(ordinal, lang)
            elif reference and comparison_hint and not open_step(reference) and requested in (None, 'video'):
                # Keep the checked results browsable. A clarification has no
                # page controls and could not follow the navigation advice.
                return {'version': 1, 'kind': 'results', 'reply': comparison_hint,
                        'context': previous, 'filters': previous['filters'], 'items': existing['items'],
                        'total': existing['total'], 'has_more': existing['has_more'], 'effect': None}
            elif reference and existing and existing['items']:
                reply = ('你想看第几项？可以说“打开第一项”。' if lang == 'zh' else
                         'Which result do you mean? Try “open the first one”.')
            else:
                reply = '请先查找，再从当前结果中选择。' if lang == 'zh' else 'Search first, then choose a visible result.'
            return {'version': 1, 'kind': 'clarification', 'reply': reply,
                    'context': previous, 'filters': previous['filters'] if previous else None,
                    'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                    'has_more': existing['has_more'] if existing else False, 'effect': None}
        asset_id = card['id']
        reply = f'打开第{ordinal}项。' if lang == 'zh' else f'Opening result {ordinal}.'
        return {'version': 1, 'kind': 'open', 'reply': reply, 'context': previous,
                'filters': previous['filters'], 'items': existing['items'],
                'total': existing['total'], 'has_more': existing['has_more'],
                'effect': {'type': 'open_asset', 'asset_id': asset_id}}

    if _unclear_position(words):
        reply = ('要打开当前结果，请说“打开第2项”。如果指的是素材编号，请说“打开编号123”。'
                 if lang == 'zh' else
                 'For a result in this list, say “Open item 2”. For an asset ID, say “Open asset ID 123”.')
        return {'version': 1, 'kind': 'clarification', 'reply': reply, 'context': previous,
                'filters': previous['filters'] if previous else None,
                'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False, 'effect': None}

    lower = words.strip().casefold()
    refine = bool(re.match(REFINE_PREFIX, lower) or BARE_FOLLOWUP.fullmatch(lower))
    search = bool(re.match(SEARCH_PREFIX, lower))
    people_answer = None
    location_answer = None
    answer_entities = None
    if search_v2:
        from .search_refinement import plan_people_answer
        if planned_mode == 'media_question':
            planned_mode = 'refine' if previous is not None else 'search'
        refine = refine or planned_mode == 'refine'
        search = search or planned_mode == 'search'
        if existing is not None and not (refine or search):
            # A complete reviewed name can answer a conversational question.
            # Resolve it only after the previous scope has been revalidated;
            # the pure planner still rejects extra conditions or actions.
            answer_entities = engine.call('entities', token, library, lambda: False,
                                          {'words': words})
            people_answer = plan_people_answer(words, now=now, entities=answer_entities,
                                               previous_filters=previous['filters'])
            if people_answer is not None:
                refine = True
            elif not search_v3:
                # A single exact reviewed place can answer a bare follow-up.
                # Keep this v2 admission narrow; v3 has its own intent planner.
                from .search_refinement import plan_location_answer
                location_answer = plan_location_answer(
                    words, now=now, entities=answer_entities,
                    previous_filters=previous['filters'])
                if location_answer is not None:
                    refine = True
        if search_v3 and not (refine or search):
            # V3 accepts ordinary read-only search language. The bounded
            # intent compiler must account for all conditions before retrieval.
            # Preserve the explicit capture/search ambiguity from v2.
            if not re.match(r'^(?:请)?(?:帮我)?照一下', lower):
                refine = previous is not None
                search = not refine
    if not (refine or search):
        # Do not silently rewrite a transcript or treat a possible capture
        # request as permission to search. Ask the user to correct it instead.
        if re.match(r'^(?:请)?(?:帮我)?照一下', lower):
            reply = ('语音可能把“找一下”识别成了“照一下”。如果要查找已有照片，'
                     '请更正文字或说“帮我找一下……”。' if lang == 'zh' else
                     'The transcript may mean taking a photo rather than finding one. '
                     'Please correct it or say “find photos”.')
            return {'version': 1, 'kind': 'clarification', 'reply': reply, 'context': previous,
                    'filters': previous['filters'] if previous else None,
                    'items': existing['items'] if existing else [],
                    'total': existing['total'] if existing else 0,
                    'has_more': existing['has_more'] if existing else False, 'effect': None}
        reply = ('请说“找照片”、“找去年九月的视频”、“打开第二个”或“打开编号123”。' if lang == 'zh' else
                 'Try “find photos”, “find videos from last year”, “open the second result”, or “open asset id 123”.')
        return {'version': 1, 'kind': 'unsupported', 'reply': reply, 'context': previous,
                'filters': previous['filters'] if previous else None,
                'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False, 'effect': None}
    if refine and existing is None:
        reply = '请先查找，再缩小结果。' if lang == 'zh' else 'Search first, then refine the results.'
        return {'version': 1, 'kind': 'clarification', 'reply': reply, 'context': None,
                'filters': None, 'items': [], 'total': 0, 'has_more': False, 'effect': None}

    condition_lower = condition_words.casefold()
    first = (current_entities if current_entities is not None else
             answer_entities if people_answer is not None else
             engine.call('entities' if search_v2 else 'facets', token, library, lambda: False,
                         {'words': condition_words} if search_v2 else
                         {'facet': 'people', 'page': 1, 'page_size': 100}))
    if existing is None:
        source.update(first)
    binding, enabled = first['binding'], set(first['enabled'])
    if continuation is not None and binding != continuation['binding']:
        raise AssistantChanged()
    if search_v2:
        from .search_refinement import capture_period, capture_reference_unit, plan_query
        active = previous['filters'] if previous else None
        unit = result_focus and capture_reference_unit(words, date_question=topic == 'date' or bool(anchor_scope))
        if unit and existing:
            if first['binding'] != previous['binding']:
                raise AssistantChanged()
            if anchor_scope:
                day = anchor_day
                if anchor_scope != 'all':
                    active = {**active, 'media': [anchor_scope]}
            else:
                position = result_focus['ordinal']
                if not 1 <= position <= len(existing['items']):
                    raise AssistantChanged()
                day = d.taken_day(existing['items'][position - 1].get('taken_at'))
            if day:
                # A week can extend past date.max. Keep a partial range in
                # that case so the planner asks instead of reusing another week.
                bounds = capture_period(day, unit) or {'from': day, 'to': day}
                active = {**active, 'date': bounds}
        month_plan = None
        if topic == 'month_day':
            from .assistant_query_plan import QueryPlan
            from .search_pending import PENDING_TTL_SECONDS
            from .search_refinement import plan_month_answer
            if binding != previous['binding']:
                raise AssistantChanged()
            if not 0 <= int(clock()) - result_focus['asked_at'] <= PENDING_TTL_SECONDS:
                month_plan = QueryPlan(1, 'clarification', active, 'month_answer_expired')
            else:
                month_plan = plan_month_answer(result_focus['question'], words, now=now, entities=first,
                                               previous_filters=active, partial=result_focus.get('partial'))
        if search_v3:
            from .search_intent import plan_query as plan_intent
            plan = month_plan or plan_intent(
                words, now=now, entities=first, previous_filters=active, planner=engine.intent_planner,
                redacted_span=continuation.get('redacted_span') if continuation is not None else None)
            # Ready plans normally proceed to the bound search, which rechecks
            # current membership/source and supplies its own interpretation.
            # Clarifications have no final search, so replay their authorized
            # snapshot here before returning anything after inference.
            if planner_outcome is not None:
                planner_outcome.update(status=plan.status, reason=plan.reason,
                                       binding=binding)
            if plan.status != 'ready':
                engine.call('presentation', token, library, lambda: False, {'binding': binding})
            if continuation is not None and 'date' in continuation and plan.status == 'ready':
                from .assistant_query_plan import QueryPlan
                if plan.filters.get('date') not in (None, continuation['date']):
                    # This early refusal has no final search to revalidate it.
                    engine.call('presentation', token, library, lambda: False, {'binding': binding})
                    raise AssistantChanged()
                plan = QueryPlan(3, 'ready', dict(plan.filters, date=continuation['date']))
        else:
            plan = month_plan or people_answer or location_answer or plan_query(
                words, now=now, entities=first, previous_filters=active, refine=refine)
            if planner_outcome is not None:
                planner_outcome.update(status=plan.status, reason=plan.reason,
                                       binding=binding)
            if continuation is not None and 'date' in continuation and plan.status == 'ready':
                if plan.filters.get('date') not in (None, continuation['date']):
                    raise AssistantChanged()
                from .assistant_query_plan import QueryPlan
                plan = QueryPlan(plan.version, 'ready',
                                 dict(plan.filters, date=continuation['date']))
        if plan.status != 'ready':
            reply = _search_clarification_guidance(enabled, lang, unmatched=plan.reason == 'unsupported_condition')
            if plan.reason == 'unsupported_negation':
                from .search_policy import exclusion_reply
                reply = exclusion_reply(lang)
            elif plan.reason == 'personal_media_scope' and 'people' in enabled:
                if planner_outcome is not None and previous is None and continuation is None:
                    from .search_pending import scope_filters
                    planner_outcome['can_answer_scope'] = scope_filters(words, first, now) is not None
                reply = ('想查整个相册库，还是找某个人出镜的画面？请再说一遍查找条件。'
                         '找人时请加上已登记的姓名，查全库时可以直接说日期和类型。'
                         if lang == 'zh' else
                         'Do you mean the whole library or someone in the pictures? '
                         'Ask again with the date and media type. Add a registered name to find that person.')
            elif 'people' not in enabled and plan.reason in (
                    'ambiguous_date_entity', 'ambiguous_media_entity',
                    'ambiguous_entities', 'ambiguous_people', 'ambiguous',
                    'people_reference_unavailable', 'ambiguous_people_reference',
                    'ambiguous_people_answer', 'conflicting_people_reference'):
                # A private relationship graph can recognize a mention even
                # while its reviewed people index is unavailable. Asking for
                # another name cannot make that disabled facet usable.
                reply = _search_clarification_guidance(enabled, lang)
            elif plan.reason in ('ambiguous_date_entity', 'ambiguous_media_entity'):
                reply = ('有个词既可能是已登记的名称，也可能是日期或媒体类型。请补充完整名称，或明确日期和类型。'
                         if lang == 'zh' else
                         'A word could mean a reviewed name or a date/media type. Use the full name or specify the date and type.')
            elif plan.reason in ('ambiguous_entities', 'ambiguous_people', 'ambiguous'):
                reply = ('有些姓名或条件有歧义。请补充完整姓名，并明确哪些人需要同时出现。'
                         if lang == 'zh' else
                         'Some names or conditions are ambiguous. Use full reviewed names and specify who must appear together.')
            elif plan.reason == 'people_reference_unavailable':
                reply = ('当前查找条件还没有明确人物，无法判断指的是谁。请提供已登记的姓名。' if lang == 'zh' else
                         'The current search has no selected people to refer to. Use a reviewed name first.')
            elif plan.reason == 'ambiguous_relative_date':
                reply = ('想查哪段更早的时间？请给出年份、月份或日期，其他筛选条件会保留。' if lang == 'zh' else
                         'Which earlier year, month, or date? Your other filters will stay in place.')
            elif plan.reason == 'date_reference_unavailable':
                reply = ('请先指定同一年内有起止日期的查找范围，再切换年份。' if lang == 'zh' else
                         'Choose a capture-date range within one year before switching years.')
            elif plan.reason == 'date_context_unavailable':
                reply = ('当前查找尚未限定拍摄日期。请告诉我想查哪个日期或月份。' if lang == 'zh' else
                         'This search has no capture-date filter yet. Which date or month should I use?')
            elif plan.reason == 'month_day_reference_unavailable':
                reply = ('你指的是哪个月的哪一天？请说出完整日期，例如“只看2024年9月2日”。其他条件会保留。'
                         if lang == 'zh' else
                         'Which month and day? Try “Only September 2, 2024”. I’ll keep your other filters.')
            elif plan.reason == 'month_answer_needs_year':
                reply = '是哪一年？' if lang == 'zh' else 'Which year?'
            elif plan.reason == 'month_answer_needs_month':
                reply = '是哪个月？' if lang == 'zh' else 'Which month?'
            elif plan.reason == 'month_answer_outside_range':
                reply = ('这一天不在当前时间范围内。要换个时间，请说完整日期。' if lang == 'zh' else
                         'That day falls outside the current range. Give me a full date to switch dates.')
            elif plan.reason == 'month_answer_expired':
                reply = ('这次日期提问已过期。请重新说完整日期和想看的内容。' if lang == 'zh' else
                         'That date question has expired. Please repeat the full date and what to look for.')
            elif plan.reason == 'unsupported_month_day':
                reply = ('请先选一天，例如“只看2号”，再补充其他条件。'
                         if lang == 'zh' else 'Choose one day first, like “Just the 2nd”, then add another filter.')
            elif plan.reason == 'unsupported_period_part':
                reply = ('请先选好月份，再说“只看第一周”或“下旬的视频”。' if lang == 'zh' else
                         'Choose a month first, then try “just the first week” or “videos from the second week”.')
            elif plan.reason == 'unsupported_adjacent_day_refinement':
                reply = ('请先说“前一天”或“后一天”，再单独调整其他条件。' if lang == 'zh' else
                         'Try “the day before” or “the next day” first, then adjust the other filters.')
            elif plan.reason == 'unsupported_adjacent_week_refinement':
                reply = ('请先说“上一周”或“下一周”，再单独调整其他条件。' if lang == 'zh' else
                         'Try “the previous week” or “the following week” first, then change the other filters.')
            elif plan.reason == 'unsupported_adjacent_month_refinement':
                reply = ('请先切换到前一个月或后一个月，再单独调整其他查找条件。' if lang == 'zh' else
                         'Move to the previous or following month first, then change the other filters separately.')
            elif plan.reason == 'adjacent_month_reference_unavailable':
                reply = ('请先选定一个完整的拍摄月份，再切换到前一个月或后一个月。' if lang == 'zh' else
                         'Choose one full capture month before moving to the previous or following month.')
            elif plan.reason == 'month_reference_unavailable':
                reply = ('请先选定一个完整的拍摄月份，或先问某一项是什么时候拍的。' if lang == 'zh' else
                         'Choose one full capture month or ask when a particular item was taken first.')
            elif plan.reason == 'week_reference_unavailable':
                reply = ('你指的是哪一周？一周从周一到周日。可以先问某一项是什么时候拍的。' if lang == 'zh' else
                         'Which week do you mean? Weeks run Monday to Sunday. Try asking when an item was taken first.')
            elif plan.reason == 'year_reference_unavailable':
                reply = ('请先选定一个完整的拍摄年份，或先问某一项是什么时候拍的。' if lang == 'zh' else
                         'Choose one full capture year or ask when a particular item was taken first.')
            elif plan.reason == 'day_reference_unavailable':
                reply = ('当前范围包含多天。请选定一天，或指定沿用整个日期范围。' if lang == 'zh' else
                         'Your current range contains several days. Choose one day or ask to reuse the same dates.')
            elif plan.reason == 'date_reference_invalid_day':
                reply = ('目标年份缺少原范围中的日期。请明确新的起止日期。' if lang == 'zh' else
                         'One of these dates does not occur in the target year. Specify a new capture-date range.')
            elif plan.reason == 'ambiguous_people_reference':
                reply = ('这个人物指代与当前选定的人数不一致。请提供完整姓名，或明确要沿用哪些人物。' if lang == 'zh' else
                         'That reference does not match the number of selected people. Use full names or clarify who you mean.')
            elif plan.reason == 'ambiguous_people_answer':
                reply = ('请在姓名之间加“和”表示需要同时出现，或加“或”表示任意一位。' if lang == 'zh' else
                         'Join the names with "and" to require everyone together, or "or" to match any of them.')
            elif plan.reason == 'conflicting_people_reference':
                reply = ('不能在同一句中既沿用原来的人物，又指定或取消人物。请分别操作。' if lang == 'zh' else
                         'Keep the selected people or change the people filter in a separate request.')
            elif plan.reason == 'description_removal_mismatch':
                reply = ('要移除的线索与当前查找不一致。请使用检索条件中显示的原线索。' if lang == 'zh' else
                         'That clue does not match the current search. Use the original clue shown in the search conditions.')
            elif plan.reason == 'description_removal_ambiguous':
                reply = ('有多个线索与要移除的内容一致。请重新描述这次查找。' if lang == 'zh' else
                         'More than one clue matches the requested removal. Describe the full search again.')
            elif plan.reason == 'description_removal_target_unavailable':
                reply = ('当前查找没有可单独移除的描述线索。请先查找一个具体场景。' if lang == 'zh' else
                         'The current search has no descriptive clue to remove. Search for a specific scene first.')
            elif plan.reason == 'description_removal_unsupported':
                reply = ('请一次移除一个原描述线索，例如：去掉“红外套”线索。其他条件请分别调整。' if lang == 'zh' else
                         'Remove one original descriptive clue at a time, for example: remove the "red coat" clue. Change other conditions separately.')
            elif plan.reason == 'description_addition_target_unavailable':
                reply = ('请先开始一次查找，再补充场景线索，例如：再加上蓝帽子。' if lang == 'zh' else
                         'Start a search first, then add a visual clue, for example: also with a blue hat.')
            elif plan.reason == 'description_addition_duplicate':
                reply = ('当前查找已包含这条场景线索，原有条件已保留。请补充其他细节。' if lang == 'zh' else
                         'That visual clue is already in the current search. The existing conditions are kept; add a different detail.')
            elif plan.reason == 'description_addition_limit':
                reply = ('当前查找已有六条场景线索。请先移除一条，再补充新线索，或重新描述完整查找。' if lang == 'zh' else
                         'The current search already has six visual clues. Remove one before adding another, or describe a complete new search.')
            elif plan.reason == 'description_addition_unsupported':
                reply = ('请一次补充一个场景线索，例如：再加上蓝帽子。原有线索和条件已保留；人物、日期和类型请分别调整。' if lang == 'zh' else
                         'Add one visual clue at a time, for example: also with a blue hat. Existing clues and conditions are kept; change people, dates or media separately.')
            elif plan.reason == 'description_correction_mismatch':
                reply = ('要更正的场景线索与当前查找不一致。请使用查找摘要中显示的原线索。' if lang == 'zh' else
                         'That scene clue does not match the current search. Use the original clue shown in the search summary.')
            elif plan.reason == 'description_correction_ambiguous':
                reply = ('有多个相同的场景线索，无法确定要更正哪一个。请重新描述这次查找。' if lang == 'zh' else
                         'More than one scene clue matches. Describe the full search again so the intended change is clear.')
            elif plan.reason == 'description_correction_target_unavailable':
                reply = ('当前查找没有可更正的场景线索。请先查找一个具体场景。' if lang == 'zh' else
                         'The current search has no scene clue to correct. Search for a specific scene first.')
            elif plan.reason == 'description_correction_unsupported':
                reply = ('请一次更正一个场景线索，例如“不是红外套，是蓝外套”。人物和日期请分别调整。' if lang == 'zh' else
                         'Correct one scene clue at a time, for example “not red coat, but blue coat”. Change people and dates separately.')
            elif plan.reason == 'correction_target_unavailable':
                reply = ('当前查找还没有这个日期或媒体类型条件。请先明确要查找的日期或类型。' if lang == 'zh' else
                         'The current search has no such date or media filter to correct. Specify that filter first.')
            elif plan.reason == 'correction_mismatch':
                reply = ('要更正的原条件与当前查找不一致。请确认当前日期或媒体类型，再更正。' if lang == 'zh' else
                         'The old value does not match the current search. Check the date or media filter before correcting it.')
            elif plan.reason == 'unsupported_correction':
                reply = ('一次只能更正一个日期或媒体类型条件，例如“不是照片，是视频”。其他条件请分别调整。' if lang == 'zh' else
                         'Correct one date or media filter at a time, for example “not photos, but videos”. Change other filters separately.')
            elif plan.reason == 'conflicting_refinement':
                reply = ('同一个条件不能同时取消和重新指定。请分别操作，或保留一个条件。' if lang == 'zh' else
                         'A filter cannot be removed and replaced in the same request. Choose one change or send them separately.')
            elif plan.reason in ('invalid_date', 'conflicting_dates'):
                reply = ('日期条件无效或互相冲突，请明确一个拍摄日期范围。' if lang == 'zh' else
                         'The date conditions are invalid or conflicting. Specify one capture-date range.')
            elif plan.reason == 'date_unavailable':
                reply = ('这个相册库暂时没有可用的日期索引。' if lang == 'zh' else
                         'Date search is not available in this library yet.')
            elif plan.reason == 'text_too_long':
                reply = ('要匹配的文字太长，请缩短引号内的内容后再查找。' if lang == 'zh' else
                         'The quoted text is too long. Shorten it and search again.')
            elif plan.reason == 'text_unavailable' and first.get('text_source_limited') is True:
                reply = ('当前相册库的数据量超过本次检索上限，无法完整检查照片说明和留言。' if lang == 'zh' else
                         'This library is too large to check all captions and photo notes for this search. ') + reply
            elif plan.reason in ('people_unavailable', 'tags_unavailable', 'locations_unavailable', 'text_unavailable'):
                unavailable = {
                    'people_unavailable': ('人物', 'People'),
                    'tags_unavailable': ('标签', 'Tag'),
                    'locations_unavailable': ('地点', 'Place'),
                    'text_unavailable': ('文字', 'Text'),
                }[plan.reason]
                reply = _search_clarification_guidance(enabled, lang)
                if plan.reason != 'people_unavailable':
                    reply = (f'当前相册库尚未启用{unavailable[0]}检索。' if lang == 'zh' else
                             f'{unavailable[1]} search is not enabled in this library.') + ' ' + reply
            elif plan.reason in ('intent_date', 'intent_person', 'intent_description', 'intent_scope'):
                replies = {
                    'intent_date': ('大概是哪一年或哪几个月？请在这次查找中补充时间。',
                                    'About which year or months? Add that time to this search.'),
                    'intent_person': ('你指的是谁？请提供相册库中已登记的姓名。',
                                      'Who do you mean? Use a reviewed name from this library.'),
                    'intent_description': ('当时在做什么？有什么醒目的物品或地点？请再发送完整查找句，并写明需要的人物姓名和拍摄日期（如适用）。',
                                           'What was happening, and what distinctive object or place should I look for? Then send the complete search, including any reviewed person and capture date you want.'),
                    'intent_scope': ('这次要继续缩小当前结果，还是开始一次新的查找？',
                                     'Would you like to refine these results or start a new search?'),
                }
                if plan.reason == 'intent_description' and search_v3 and previous is not None:
                    replies['intent_description'] = (
                        '当时有什么醒目的物品或地点？请只回复一条带引号的场景或说明线索；当前人物、日期和媒体条件会保留。',
                        'What distinctive object or place should I look for? Reply with one quoted scene or caption clue; the current person, date, and media filters will stay in place.')
                if plan.reason == 'intent_person' and 'people' not in enabled:
                    reply = _search_clarification_guidance(enabled, lang)
                elif plan.reason == 'intent_date' and 'date' not in enabled:
                    reply = ('当前相册库尚未启用日期检索。' if lang == 'zh' else
                             'Date search is not enabled in this library.') + ' ' + _search_clarification_guidance(enabled, lang)
                elif plan.reason == 'intent_description' and not {'people', 'date', 'tags', 'locations'} <= enabled:
                    if 'descriptive' in enabled:
                        reply = ('当时在做什么？有什么醒目的物品？请补充场景线索。' if lang == 'zh' else
                                 'What was happening, and what distinctive object should I look for? Add a scene clue.')
                    else:
                        reply = ('请用引号提供需要匹配的说明或照片留言原文。' if lang == 'zh' else
                                 'Quote the caption or photo-memory words you want to match.')
                    reply += ' ' + _search_clarification_guidance(enabled, lang)
                else:
                    reply = replies[plan.reason][0 if lang == 'zh' else 1]
            elif plan.reason == 'intent_unavailable':
                if {'people', 'date', 'text'} <= enabled:
                    reply = ('可以按相册库已登记姓名、拍摄日期或带引号的照片说明原文查找，例如：找包含“红风筝”的照片。' if lang == 'zh' else
                             'Try searching by a reviewed person, capture date, or quoted caption text, for example: '
                             'find photos containing "red kite".')
                else:
                    reply = _search_clarification_guidance(enabled, lang)
            elif plan.reason in ('unsupported_action', 'intent_unsupported_action'):
                reply = ('这里可以查找已有照片和视频。请把修改、分享或拍摄请求分开处理。' if lang == 'zh' else
                         'This search finds existing photos and videos. Handle changes, sharing or capture separately.')
            return {'version': 1, 'kind': 'unsupported' if plan.status == 'unsupported' else 'clarification', 'reply': reply,
                    'context': previous, 'filters': previous['filters'] if previous else None,
                    'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                    'has_more': existing['has_more'] if existing else False, 'effect': None}
        return _search_reply(engine, token, library, binding, plan.filters, source, lang, reply_length)
    filters = dict(previous['filters']) if refine else {}
    if re.search(r'视频|影片|videos?\b|movies?\b', condition_lower):
        filters['media'] = ['video']
    elif re.search(r'照片|图片|相片|photos?\b|pictures?\b|images?\b', condition_lower):
        filters['media'] = ['image']
    dated = _date_filter(condition_words, now)
    if dated is not None and 'date' not in enabled:
        reply = ('这个相册库暂时没有可用的日期索引。' if lang == 'zh' else
                 'Date search is not available in this library yet.')
        return {'version': 1, 'kind': 'clarification', 'reply': reply,
                'context': previous, 'filters': previous['filters'] if previous else None,
                'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False, 'effect': None}
    if dated is not None:
        filters['date'] = dated
    labels = []
    ambiguous = False
    if 'people' in enabled:
        people, hits = _matches(words, _facets(engine, token, library, 'people', binding))
        labels.extend(hits)
        if people:
            connective_words = d.fold(condition_words)
            for label in hits:
                connective_words = connective_words.replace(d.fold(label), ' ')
            together = bool(re.search(r'一起|同时|\bboth\b|\btogether\b', connective_words))
            conjunction = bool(re.search(r'和|与|及|\band\b', connective_words))
            mode = 'all' if together or conjunction else 'any'
            filters['people'] = {'ids': people, 'match': mode}
            if len(people) >= 2:
                labels.extend(['同时出现', '一起出现', '一起', '同时', '和', '与', '及', '或者', '或',
                               'both', 'together', 'and', 'or'])
            elif together:
                ambiguous = True
    if 'tags' in enabled:
        tags, hits = _matches(words, _facets(engine, token, library, 'tags', binding))
        labels.extend(hits)
        if tags:
            filters['tags'] = {'ids': tags, 'match': 'any'}
    if 'locations' in enabled:
        places, hits = _matches(words, _facets(engine, token, library, 'locations', binding))
        labels.extend(hits)
        if places:
            filters['locations'] = places
    if ambiguous or _unmatched(words, labels):
        reply = ('有些条件还无法准确匹配。请使用相册库中已有的人名、标签、地点，或指定年月。'
                 if lang == 'zh' else
                 'Some details could not be matched. Try a library person, label, place, or month.')
        missing = [field for field in ('people', 'caption', 'tags') if field not in enabled
                   and not (field == 'caption' and 'text' in enabled)]
        if ambiguous:
            reply = ('有些姓名或条件有歧义。请补充完整姓名，并明确哪些人需要同时出现。'
                     if lang == 'zh' else
                     'Some names or conditions are ambiguous. Use full reviewed names and specify who must appear together.')
        elif missing:
            names = ({'people': '人物', 'caption': '照片说明', 'tags': '标签'} if lang == 'zh' else
                     {'people': 'people', 'caption': 'captions', 'tags': 'tags'})
            unavailable = ('、' if lang == 'zh' else ', ').join(names[field] for field in missing)
            reply = (f'有些条件还无法准确匹配。当前相册库尚未启用{unavailable}检索。'
                     '可以先按已登记地点或年月查找；未识别的条件不会被忽略。' if lang == 'zh' else
                     f'Some details could not be matched. Search for {unavailable} is not enabled '
                     'in this library. Try a recorded place or month. Unmatched details were not ignored.')
        return {'version': 1, 'kind': 'clarification', 'reply': reply,
                'context': previous, 'filters': previous['filters'] if previous else None,
                'items': existing['items'] if existing else [], 'total': existing['total'] if existing else 0,
                'has_more': existing['has_more'] if existing else False, 'effect': None}
    return _search_reply(engine, token, library, binding, filters, source, lang, reply_length)


def _search_reply(engine, token, library, binding, filters, source, lang, reply_length, *, same_region=False):
    from .assistant_search import SearchRuntime
    # A mixed result can start with a full page of just one type.
    # Count all authorized matches in the same read.
    mixed = (isinstance(engine, SearchRuntime) and filters.get('media') == ['image', 'video']
             and reply_length != 'brief')
    result = _search(engine, token, library, binding, filters, count=mixed)
    source.clear()
    source.update(result)
    context = {'library_id': library, 'binding': result['binding'],
               'fingerprint': result['fingerprint'], 'filters': filters,
               'visible_ids': [item['id'] for item in result['items']], 'total': result['total']}
    if mixed and result['total']:
        from .search_explanation import explain_count
        reply = explain_count(result['total'], result['_media_counts'], filters, lang)
    elif (isinstance(engine, SearchRuntime) and reply_length is None and result['total'] == 1
          and len(result['items']) == 1 and result['items'][0]['kind'] in ('image', 'video')):
        # The automatic voice response can identify a single hit directly.
        # Keep private filters and labels out of the spoken confirmation.
        from .search_explanation import people_scope_notice
        card = result['items'][0]
        video = card['kind'] == 'video'
        if lang == 'zh':
            reply = ('在那个地区' if same_region else '') + ('找到 1 段视频' if video else '找到 1 张照片')
        else:
            reply = ('I found 1 video' if video else 'I found 1 photo') + (' from that region' if same_region else '')
        day = d.taken_day(card.get('taken_at'))
        if day:
            year, month, number = map(int, day.split('-'))
            reply += (f'，记录日期为 {year}年{month}月{number}日。' if lang == 'zh' else
                      f'{", " if same_region else " "}dated {_MONTH_NAMES[month - 1]} {number}, {year}.')
        else:
            reply += '，没有记录日期。' if lang == 'zh' else '. No date was recorded.'
        if not same_region:
            reply += '可以说“打开第1项”。' if lang == 'zh' else ' Say “Open item 1” to view it.'
        reply = (reply + ' ' + people_scope_notice(filters, lang)).rstrip()
    elif result['total'] == 0 and isinstance(engine, SearchRuntime):
        from .search_explanation import no_results_guidance
        reply = no_results_guidance(filters, lang)
    elif result['total'] == 0 and 'date' in filters:
        reply = ('没有找到符合条件且已记录拍摄日期的照片或视频。未记录拍摄日期的素材'
                 '不包含在日期搜索中；可以先只按照片或视频查找。' if lang == 'zh' else
                 'No matching photos or videos with a recorded capture date were found. '
                 'Items without a capture date are excluded from date searches. '
                 'Try searching by media type without a date.')
    else:
        reply = _result_overview(result, lang, reply_length=reply_length,
                                 filters=filters if isinstance(engine, SearchRuntime) else None)
    return {'version': 1, 'kind': 'results', 'reply': reply, 'context': context,
            'filters': filters, 'items': result['items'], 'total': result['total'],
            'has_more': result['has_more'], 'effect': None}


@router.get('/assistant/v1/capabilities')
async def capabilities(request: Request):
    token, _ = credentials_from_request(request, allow_query=True)
    library = _query_library(request)
    access, engine = _engine(request)
    await run_in_threadpool(_authorize, access, token, library)
    asr = getattr(request.app.state, 'assistant_asr', None)
    tts = getattr(request.app.state, 'assistant_tts', None)
    transcribe = engine is not None and isinstance(asr, LocalAssistantAsr)
    result = {'version': 1, 'enabled': engine is not None, 'text': engine is not None,
            'transcribe': transcribe, 'speech': engine is not None and isinstance(tts, LocalAssistantTts),
            'max_audio_seconds': MAX_AUDIO_SECONDS if transcribe else 0}
    version = _single(request, 'x-photohouse-search-version')
    if version in ('2', '3'):
        result.update(version=int(version), search={'version': int(version), 'text_sources': ['current_caption', 'photo_memory'],
                                      'date_basis': 'capture',
                                      'ranking': ('authored_then_descriptive_and_literal_quality_then_asset_id'
                                                  if version == '3' else
                                                  'authored_then_literal_quality_then_asset_id')})
    return result


@router.post('/assistant/v1/turns')
async def turns(request: Request):
    token, _ = credentials_from_request(request)
    access, engine = _engine(request)
    payload = await _body(request)
    library = payload['library_id']
    await _begin(request, access, token, library, 'turn', payload['text'])
    if engine is None:
        return failure(503, 'assistant_unavailable', 'Assistant unavailable')
    await _stage(request, 'action_started')
    result = await run_in_threadpool(_turn, engine, token, library,
                                     payload['text'], payload['context'], access.clock)
    if _single(request, 'x-photohouse-search-version') in ('2', '3'):
        result['version'] = int(_single(request, 'x-photohouse-search-version'))
    request.state.assistant_summary = {'kind':result['kind'], 'total':result['total']}
    return JSONResponse(result)


@router.post('/assistant/v1/transcribe')
async def transcribe(request: Request):
    token, _ = credentials_from_request(request)
    access, engine = _engine(request)
    asr = getattr(request.app.state, 'assistant_asr', None)
    library = _library(_single(request, 'x-photohouse-library-id'))
    await _begin(request, access, token, library, 'transcribe')
    if engine is None or not isinstance(asr, LocalAssistantAsr):
        raise AssistantSpeechUnavailable()
    if (request.scope.get('query_string') or _single(request, 'content-encoding') is not None
            or (_single(request, 'content-type') or '').split(';')[0].strip().lower() != 'audio/wav'):
        raise AssistantInvalid()
    length = _single(request, 'content-length')
    if length is not None and (not length.isdecimal() or int(length) > MAX_WAV_BYTES):
        raise TransportError(413, 'Request too large')
    payload = bytearray()
    try:
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(payload) + len(chunk) > MAX_WAV_BYTES:
                    raise TransportError(413, 'Request too large')
                payload.extend(chunk)
    except TimeoutError:
        raise TransportError(408, 'Request timed out') from None
    if (length is not None and len(payload) != int(length)) or not valid_wav(bytes(payload)):
        raise AssistantInvalid()
    # Provider request is made only after current library policy, and never saved
    # as an authored note. The returned transcript is a draft for user review.
    await run_in_threadpool(engine.authorize, token, library)
    await _stage(request, 'validated')
    await _stage(request, 'provider_started')
    result = await run_in_threadpool(asr.transcribe, bytes(payload))
    await run_in_threadpool(engine.authorize, token, library)
    await _stage(request, 'provider_completed')
    request.state.assistant_summary = {'transcript': result['text']}
    return JSONResponse(result)


@router.post('/assistant/v1/speech')
async def speech(request: Request):
    token, _ = credentials_from_request(request)
    access, engine = _engine(request)
    tts = getattr(request.app.state, 'assistant_tts', None)
    payload = await _body(request, frozenset({'library_id', 'context', 'language'}))
    library = payload['library_id']
    await _begin(request, access, token, library, 'speech')
    if engine is None or not isinstance(tts, LocalAssistantTts):
        raise AssistantSpeechUnavailable()
    context = _context(payload['context'], library)
    result = await run_in_threadpool(_context_result, engine, token, library, context)
    language = payload['language']
    from .assistant_search import SearchRuntime
    words = _result_overview(result, language,
                             filters=context['filters'] if isinstance(engine, SearchRuntime) else None)
    await _stage(request, 'validated')
    await _stage(request, 'provider_started')
    audio = await run_in_threadpool(tts.synthesize, words, language)
    await run_in_threadpool(engine.authorize, token, library)
    await run_in_threadpool(_context_result, engine, token, library, context)
    await _stage(request, 'provider_completed')
    return Response(content=audio, media_type='audio/wav', headers=_playback_headers(request))


def _playback_headers(request):
    return {'X-PhotoHouse-Playback-Tracking': 'enabled'} if getattr(
        request.state, 'assistant_request_id', None) is not None else {}


async def _receipt_author(request, token, library, ident):
    access, engine = _engine(request)
    if engine is None:
        raise JournalMissing()
    identity = await run_in_threadpool(_authorize, access, token, library)
    journal = getattr(request.app.state, 'assistant_journal', None)
    if journal is None:
        raise JournalMissing()
    try:
        request_id(ident)
    except ValueError:
        raise AssistantInvalid() from None
    return journal, identity


@router.get('/assistant/v1/receipts/{ident}')
async def receipt(request: Request, ident: str):
    token, _ = credentials_from_request(request, allow_query=True)
    library = _query_library(request)
    journal, identity = await _receipt_author(request, token, library, ident)
    return await run_in_threadpool(journal.get, ident, identity, library)


@router.post('/assistant/v1/receipts/{ident}/outcome')
async def receipt_outcome(request: Request, ident: str):
    token, _ = credentials_from_request(request)
    payload = await _body(request, frozenset({'library_id','outcome'}))
    library = payload['library_id']
    journal, identity = await _receipt_author(request, token, library, ident)
    return await run_in_threadpool(journal.outcome, ident, identity, library, payload['outcome'])


@router.post('/assistant/v1/receipts/{ident}/playback')
async def receipt_playback(request: Request, ident: str):
    token, _ = credentials_from_request(request)
    payload = await _body(request, frozenset({'library_id', 'outcome'}),
                          outcome_values=('completed', 'failed', 'cancelled'))
    outcome = payload['outcome']
    library = payload['library_id']
    journal, identity = await _receipt_author(request, token, library, ident)
    return await run_in_threadpool(journal.playback, ident, identity, library, outcome)
