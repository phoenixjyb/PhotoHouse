"""Closed, read-only explanations for a currently visible search result."""
from __future__ import annotations

import re
import unicodedata
from datetime import date

from .discovery import taken_day
from .search_explanation import explain_filters


_TERMINAL = frozenset('?!。？！.,;:，；：、')
_EN_ORDINALS = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5}
_ZH_ORDINALS = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5,
                '六': 6, '七': 7, '八': 8, '九': 9, '十': 10}
_MAX_REPLY_BYTES = 600
_MAX_QUERY_BYTES = 512
_MAX_ORDINAL = 20
_VISIBLE_NUMBER = r'(?:[1-9]|1[0-9]|20)'


def _query_text(value):
    if type(value) is not str:
        return None
    try:
        if len(value.encode('utf-8', errors='strict')) > _MAX_QUERY_BYTES:
            return None
    except UnicodeError:
        return None
    if any(unicodedata.category(char) == 'Cc' for char in value):
        return None
    normalized = unicodedata.normalize('NFKC', value).casefold()
    normalized = ' '.join(normalized.split())
    return normalized.rstrip(''.join(_TERMINAL)).strip()


def _ordinal(value):
    if value.isascii() and value.isdecimal():
        number = int(value)
        return number if 1 <= number <= _MAX_ORDINAL else None
    return _ZH_ORDINALS.get(value, _EN_ORDINALS.get(value))


def parse_why_result_query(words):
    """Return a closed current-result selection, or None for other text."""
    normalized = _query_text(words)
    if normalized is None:
        return None
    if normalized.startswith('please '):
        normalized = normalized[len('please '):]
    elif normalized.startswith('请'):
        normalized = normalized[len('请'):].strip()

    match = re.fullmatch(rf'why result ({_VISIBLE_NUMBER})', normalized)
    if match:
        return {'ordinal': _ordinal(match.group(1)), 'kind': None}

    match = re.fullmatch(
        rf'why (?:(?:the )?(first|second|third|fourth|fifth|{_VISIBLE_NUMBER})|this) (result|photo|video)',
        normalized)
    if match:
        number, media = match.groups()
        kind = {'result': None, 'photo': 'image', 'video': 'video'}[media]
        return {'ordinal': _ordinal(number) if number is not None else None, 'kind': kind}

    match = re.fullmatch(
        rf'为什么(?:是)?第({_VISIBLE_NUMBER}|十|[一二三四五六七八九])'
        r'((?:项|个|张)?结果|项|个|张(?:照片)?|(?:个|段)视频)', normalized)
    if match:
        number, media = match.groups()
        kind = {'张': 'image', '张照片': 'image', '个视频': 'video', '段视频': 'video'}.get(media)
        return {'ordinal': _ordinal(number), 'kind': kind}
    match = re.fullmatch(r'为什么(?:是)?这(张照片|个视频|个结果)', normalized)
    if match:
        kind = {'张照片': 'image', '个视频': 'video', '个结果': None}[match.group(1)]
        return {'ordinal': None, 'kind': kind}
    return None


_EN_DATE_POSITIONS = {**_EN_ORDINALS, **dict(zip(
    'sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth '
    'sixteenth seventeenth eighteenth nineteenth twentieth'.split(), range(6, 21)))}
_ZH_DATE_POSITIONS = {**_ZH_ORDINALS, **{'十' + n: 10 + i for n, i in _ZH_ORDINALS.items()
                                        if i < 10}, '二十': 20}
_EN_DATE_ITEM = (
    rf'(?:(?:the )?(?P<position>{"|".join(_EN_DATE_POSITIONS)}|[1-9][0-9]?(?:st|nd|rd|th))'
    r'(?: (?P<media>one|photo|picture|video|clip|item|result))?|'
    r'(?P<kind>result|item|photo|picture|video|clip) (?:number |#)?(?P<index>[1-9][0-9]?)|'
    r'(?:this|that) (?P<which>one|photo|picture|video|clip|item|result)|it|this|that)')
_ZH_DATE_ITEM = (
    r'(?:第\s*(?P<position>[1-9][0-9]?|[一二三四五六七八九十]{1,3})\s*|[这那])'
    r'(?P<media>张(?:照片|图片|相片)?|段(?:视频)?|个视频|项(?:结果)?|个(?:结果)?|条结果)')
_EN_DATE = re.compile(
    rf'(?:(?P<follow>what about|how about|and)|'
    rf'(?:and )?(?:(?:when|what (?:date|day)) (?:(?P<passive>was)|did (?:we|i|you) take)|'
    rf"what(?: is|[’']s) the (?:capture )?date (?:on|of|for))) {_EN_DATE_ITEM}"
    r'(?(passive) (?:taken|recorded|shot|filmed|made|captured))')
_ZH_DATE = re.compile(
    rf'(?:那(?=[第这]))?{_ZH_DATE_ITEM}(?:(?:是)?(?:什么时候|哪一?天|几号)拍(?:摄)?的?'
    r'|(?:是)?(?:哪一?天|几号)的|拍摄于(?:哪一?天|几号|什么时候)|(?P<follow>呢))吗?')
_ZH_DATE_PRONOUN = re.compile(r'(?:(?:那)?这(?:是)?(?:哪一?天|什么时候|几号)拍(?:摄)?的|拍摄日期呢)')


def parse_capture_question(words):
    """Read a displayed position, never an asset ID or a guessed face."""
    text = _query_text(words)
    if not text:
        return None
    text = re.sub(r'^(?:(?:hey )?jude|小贾)[,， ]+', '', text)
    text = re.sub(r'^(?:请问|请|麻烦问一下|你知道|please |(?:can|could) you tell me |do you know )\s*', '', text)
    # Embedded questions keep the verb after the subject. Still validate the
    # entire subject against the same closed item grammar below.
    text = re.sub(r'^(when|what date|what day) (.+) was (\w+)$', r'\1 was \2 \3', text)
    if _ZH_DATE_PRONOUN.fullmatch(text):
        return {'ordinal': None, 'kind': None, 'followup': False}
    match = _EN_DATE.fullmatch(text)
    if match:
        if match['follow'] and not (match['index'] or match['position']):
            return None
        raw, noun = match['index'] or match['position'], match['media'] or match['kind'] or match['which']
        if raw and raw[0].isdigit() and not raw.isdecimal():
            n = int(raw[:-2])
            suffix = 'th' if 11 <= n <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')
            if raw[-2:] != suffix:
                return None
            raw = raw[:-2]
        position = _EN_DATE_POSITIONS.get(raw)
        kind = {'photo': 'image', 'picture': 'image', 'clip': 'video', 'video': 'video'}.get(noun)
    else:
        match = _ZH_DATE.fullmatch(text)
        if not match:
            return None
        raw, noun = match['position'], match['media']
        position = _ZH_DATE_POSITIONS.get(raw)
        kind = 'image' if noun.startswith('张') else 'video' if '视频' in noun or noun == '段' else None
    if raw:
        if raw.isdecimal():
            position = int(raw)
        if position is None:
            return None
    return {'ordinal': position, 'kind': kind, 'followup': bool(match['follow'])}


def capture_target(question, items, focus=None):
    """Resolve only an explicit result, the last referenced item or a singleton."""
    selected = question['ordinal']
    if selected is None:
        selected = focus or (1 if len(items) == 1 else None)
    if not selected or selected > len(items):
        return None
    card = items[selected - 1]
    if question['kind'] and question['kind'] != card.get('kind'):
        return None
    return selected


def _date_reason_matches(reason, item, filters):
    if type(reason) is not dict or reason.get('source') != 'capture_date':
        return False
    if type(filters) is not dict or 'date' not in filters:
        return False
    date_filter = filters.get('date')
    value = reason.get('value')
    if (type(date_filter) is not dict or set(date_filter) != {'from', 'to'}
            or type(value) is not str):
        return False
    try:
        day = date.fromisoformat(value)
        if day.isoformat() != value or taken_day(item.get('taken_at')) != value:
            return False
        lower, upper = date_filter.get('from'), date_filter.get('to')
        parsed_lower = date.fromisoformat(lower) if type(lower) is str else None
        parsed_upper = date.fromisoformat(upper) if type(upper) is str else None
        if ((lower is not None and (type(lower) is not str or parsed_lower.isoformat() != lower)) or
                (upper is not None and (type(upper) is not str or parsed_upper.isoformat() != upper)) or
                (parsed_lower is None and parsed_upper is None)):
            return False
        return ((parsed_lower is None or day >= parsed_lower) and
                (parsed_upper is None or day <= parsed_upper))
    except (TypeError, ValueError):
        return False


def _selected_person_reason(reason, filters):
    if type(reason) is not dict or reason.get('source') != 'reviewed_person':
        return False
    if type(filters) is not dict or 'people' not in filters:
        return False
    people = filters.get('people')
    if type(people) is not dict or set(people) != {'ids', 'match'} or people.get('match') not in ('any', 'all'):
        return False
    ids = people.get('ids')
    ident = reason.get('source_id')
    return (type(ids) is list and bool(ids) and all(type(value) is str for value in ids)
            and type(ident) is str and ident in ids)


def _text_reason_source(reason, zh):
    if type(reason) is not dict or type(reason.get('source')) is not str:
        return None
    labels = {
        'photo_memory': ('照片回忆', 'saved photo memory'),
        'edited_caption': ('编辑说明', 'edited caption'),
        'generated_caption': ('自动生成的说明', 'generated caption'),
    }.get(reason.get('source'))
    return labels[0 if zh else 1] if labels else None


def _safe_utf8_prefix(value, budget):
    encoded = value.encode('utf-8', errors='replace')
    if len(encoded) <= budget:
        return encoded.decode('utf-8')
    suffix = '…'
    room = max(0, budget - len(suffix.encode('utf-8')))
    return encoded[:room].decode('utf-8', errors='ignore') + suffix


def explain_result(item, ordinal, filters, interpretation, language):
    """Explain one item from its current bounded match-reason snapshot only."""
    zh = language == 'zh'
    if type(item) is not dict:
        item = {}
    if type(ordinal) is not int or not 1 <= ordinal <= _MAX_ORDINAL:
        ordinal = 1
    filters = filters if type(filters) is dict else {}
    interpretation = interpretation if type(interpretation) is dict else {}

    kind = item.get('kind')
    if kind not in ('image', 'video', 'other'):
        kind = None
    reasons = item.get('match_reasons')
    if type(reasons) is not list:
        reasons = []
    text_sources = []
    person_match = False
    date_match = False
    for reason in reasons[:43]:
        source = (_text_reason_source(reason, zh)
                  if 'text' in filters or 'descriptive' in filters else None)
        if source and source not in text_sources:
            text_sources.append(source)
        person_match = person_match or _selected_person_reason(reason, filters)
        date_match = date_match or _date_reason_matches(reason, item, filters)

    # The shared formatter owns selected labels and bounds filter previews.
    summary = _safe_utf8_prefix(
        explain_filters(filters, interpretation, language, max_bytes=300), 300)
    pieces = [
        ('第%d项的匹配说明：' % ordinal if zh else
         'Match explanation for result %d: ' % ordinal),
        ('这是当前筛选条件下的匹配项。' if zh else
         'This item matched the current search filters.'),
    ]
    kind_label = ({
        'image': '照片', 'video': '视频', 'other': '其他媒体'
    }.get(kind) if zh else {
        'image': 'photo', 'video': 'video', 'other': 'other media'
    }.get(kind))
    if kind_label:
        pieces.append((' 项目类型为%s。' % kind_label) if zh else
                      (' Item type: %s.' % kind_label))
    if person_match:
        pieces.append(' 人物筛选有已审核匹配记录。' if zh else
                      ' A reviewed-person filter match is recorded.')
    if date_match:
        pieces.append(' 拍摄日期筛选有匹配记录。' if zh else
                      ' A capture-date filter match is recorded.')
    if text_sources:
        names = '、'.join(text_sources) if zh else ', '.join(text_sources)
        pieces.append(('文字匹配证据来源包括：%s。' % names) if zh else
                      (' Text-match evidence includes: %s.' % names))
    elif 'text' in filters or 'descriptive' in filters:
        pieces.append(' 当前项目没有可展示的文字来源详情。' if zh else
                      ' No text-source detail is available for this item.')
    summary = (' ' if not zh else '') + summary
    prefix = ''.join(pieces)
    if len((prefix + summary).encode('utf-8')) > _MAX_REPLY_BYTES:
        # The filter summary already states this generic clause. Preserve all
        # active slots before spending the reply budget on repeated wording.
        del pieces[1]
        prefix = ''.join(pieces)
    room = _MAX_REPLY_BYTES - len(summary.encode('utf-8'))
    return _safe_utf8_prefix(prefix, room) + summary
