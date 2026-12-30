"""Closed, read-only explanations for a currently visible search result."""
from __future__ import annotations

import re
import unicodedata
from datetime import date

from .assistant_query_plan import _DISTANCE_ZH, _QUOTE, _distance_count, _distance_en
from .discovery import taken_day
from .search_explanation import explain_filters


_TERMINAL = frozenset('?!。？！.,;:，；：、')
_EN_ORDINALS = {word: n for n, word in enumerate((
    'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth '
    'thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'
).split(), 1)}
_ZH_ORDINALS = {word: n for n, word in enumerate('一二三四五六七八九十', 1)}
_ZH_ORDINALS.update({'十' + word: n for n, word in enumerate('一二三四五六七八九', 11)})
_ZH_ORDINALS['二十'] = 20
_MAX_REPLY_BYTES = 600
_MAX_QUERY_BYTES = 512
_MAX_ORDINAL = 20
_VISIBLE_NUMBER = r'(?:[1-9]|1[0-9]|20)'
_VISIBLE_ORDINAL = r'(?:1st|2nd|3rd|[4-9]th|1[0-9]th|20th)'


def _query_text(value, *, max_bytes=_MAX_QUERY_BYTES):
    if type(value) is not str:
        return None
    try:
        if len(value.encode('utf-8', errors='strict')) > max_bytes:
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


def open_reference(words):
    """Return the normalized open command, never an inferred asset or position."""
    value = _query_text(words)
    if not value:
        return None
    if re.fullmatch(
            r'(?:(?:please|(?:can|could|would) you(?: please)?) )?'
            r'(?:open|show(?: me| us)?) (?:it|(?:this|that|(?:the )?(?:next|previous)) '
            r'(?:one|item|result|photo|picture|video|clip))'
            r'(?:,? please)?', value):
        return value
    target = r'(?:它|(?:[这那]一?|[上下前后]一)(?:张(?:照片|图片|相片)?|个(?:视频|结果)?|段(?:视频)?|项))'
    if re.fullmatch(rf'(?:(?:请|麻烦)你?)?(?:给我|帮我)?(?:(?:打开|看看|查看){target}|把{target}打开)'
                    r'(?:吧|好吗)?', value.replace(' ', '')):
        return value
    return None


def open_step(reference):
    """Read a direction only from a complete command accepted by open_reference."""
    compact = reference.replace(' ', '')
    if 'next' in reference or '下一' in compact or '后一' in compact:
        return 1
    if 'previous' in reference or '上一' in compact or '前一' in compact:
        return -1
    return 0


_REGION_OPEN_EN = (
    r'(?:(?:please |(?:could|can|would) you (?:please )?)?(?:show(?: me| us)?|find(?: me)?) |'
    r'(?:can|could) (?:i|we) see |are there |do (?:we|i) have |(?:what|how) about )?')
_REGION_MEDIA_EN = r'(?:any |just |only |the )?(?P<media>photos and videos|videos and photos|photos|pictures|videos|clips) '
_REGION_MEDIA_ZH = r'(?P<media>照片和视频|视频和照片|照片|相片|图片|视频|影片)'
_REGION_OPEN_ZH = r'(?:(?:请|麻烦)?(?:帮我|给我)?(?:找一下|找找|找|看看|看|只看|再看看|再看|查一下))?'
_REGION_CAPTURE_EN = r'(?:taken |filmed )?(?:from |in |at )?'
_REGION_CAPTURE_ZH = r'(?:(?:拍摄?|录制?)?的|还?有(?:没有|哪些)?)?'
_THERE_EN = re.compile(
    rf'{_REGION_OPEN_EN}{_REGION_MEDIA_EN}{_REGION_CAPTURE_EN}(?:there|that place|the same place)(?:,? please)?')
_THERE_ZH = re.compile(
    rf'{_REGION_OPEN_ZH}(?:在)?(?:那里|那儿|那边|那个地方|同一个地方)'
    rf'{_REGION_CAPTURE_ZH}{_REGION_MEDIA_ZH}(?:吗|呢|吧)?')
_SAME_PLACE_EN = r'(?a:\b)(?:(?:the )?same (?:place|location)|that place)(?a:\b)'
_PLACE_REFERENCE_EN = rf'(?:{_SAME_PLACE_EN}|there)'
_SAME_PLACE_ZH = r'(?:同一个地方|同一地点|那里|那儿)'
_OFFSET_UNITS = ('week', 'month', 'year')
_DURATION_EN = r'(?:' + '|'.join(_distance_en(unit) for unit in _OFFSET_UNITS) + r'|a (?:week|month|year))'
_OFFSET_EN = _DURATION_EN + ' earlier'
_OFFSET_UNITS_ZH = r'(?:周|[个個]?星期|[个個]月|年)'
_DURATION_ZH = rf'(?:{_DISTANCE_ZH}){_OFFSET_UNITS_ZH}'
_OFFSET_ZH = rf'(?:再?往前|早){_DURATION_ZH}'
_PERIOD_EN = rf'(?:{_OFFSET_EN}|(?:the )?same period last year)'
_PERIOD_ZH = rf'(?:{_OFFSET_ZH}|上一年同期|去年同期)'
_PERIOD_MENTION_EN = (r'(?a:\b)(?:(?:[a-z]+|[0-9]+) (?:days?|weeks?|months?|years?) '
                      r'(?:earlier|ago|before that)|(?:the )?same period last year)(?a:\b)')
# A malformed duration is still a reply to the date question. Keep an
# unsupported count or a second instruction out of the scene planner.
_COUNT_MENTION_EN = (rf'(?:{_DURATION_EN}|{_distance_en("day")}|a day|'
                     r'(?:[0-9]+|zero|[a-z]+teen|[a-z]+ty(?:[- ][a-z]+)?)'
                     r' (?:days?|weeks?|months?|years?))\b')
_ZH_NUMBER = r'[0-9零〇一二两兩三四五六七八九十百千万]+'
_PERIOD_MENTION_ZH = (rf'(?:再?往前|早){_ZH_NUMBER}(?:{_OFFSET_UNITS_ZH}|天)'
                      rf'|{_ZH_NUMBER}{_OFFSET_UNITS_ZH}前|上一年同期|去年同期')
_SAME_PLACE_PERIOD_EN = re.compile(
    rf'{_REGION_OPEN_EN}(?:{_REGION_MEDIA_EN})?{_REGION_CAPTURE_EN}'
    rf'(?:{_PLACE_REFERENCE_EN},? (?P<after>{_PERIOD_EN})|(?P<before>{_PERIOD_EN}),? (?:at |in )?{_PLACE_REFERENCE_EN})'
    rf'(?:,? please)?')
_SAME_PLACE_PERIOD_ZH = re.compile(
    rf'{_REGION_OPEN_ZH}(?:(?P<before>{_PERIOD_ZH})[,、]?在?{_SAME_PLACE_ZH}'
    rf'|在?{_SAME_PLACE_ZH}[,、]?(?P<after>{_PERIOD_ZH}))'
    rf'(?:{_REGION_CAPTURE_ZH}{_REGION_MEDIA_ZH}|的)?(?:吗|呢|吧)?')
_EARLIER_HERE_EN = re.compile(
    rf'{_REGION_OPEN_EN}(?:earlier {_REGION_MEDIA_EN}{_REGION_CAPTURE_EN}{_PLACE_REFERENCE_EN}'
    rf'|{_SAME_PLACE_EN},? (?:a bit |a little )?earlier)(?:,? please)?')
_EARLIER_HERE_ZH = re.compile(
    rf'{_REGION_OPEN_ZH}(?:在)?{_SAME_PLACE_ZH}[,、]?(?:更|再)?早一?点'
    rf'(?:{_REGION_CAPTURE_ZH}{_REGION_MEDIA_ZH})?(?:吗|呢|吧)?')


def _region_text(words, *, max_bytes=_MAX_QUERY_BYTES):
    text = _query_text(words, max_bytes=max_bytes)
    return re.sub(r'^(?:(?:hey )?jude|小贾)[, ]+', '', text) if text else None


def region_media(words):
    """A complete same-place request supplies a media choice, never a region ID."""
    text = _region_text(words)
    if not text:
        return None
    match = _THERE_EN.fullmatch(text) or _THERE_ZH.fullmatch(text.replace(' ', ''))
    return _region_media_choice(match['media']) if match else None


def _period_offset(text):
    if text in ('去年同期', 'same period last year', 'the same period last year'):
        return 'calendar_year', 1
    if text == '上一年同期':
        return 'year', 1
    if re.fullmatch(_OFFSET_EN, text):
        count, unit, _ = text.split()
        return unit.removesuffix('s'), 1 if count == 'a' else _distance_count(count)
    if match := re.fullmatch(rf'(?:再?往前|早)({_DISTANCE_ZH})({_OFFSET_UNITS_ZH})', text):
        unit = {'年': 'year', '月': 'month'}.get(match[2][-1], 'week')
        return unit, _distance_count(match[1])
    return None


def region_period_answer(words, *, partial=None):
    """Read a calendar fragment or a short offset for a private 'how far back?' question."""
    from .search_refinement import combine_month_answers, month_answer
    calendar = month_answer(words)
    if partial is not None:
        previous = month_answer(partial)
        if not calendar or not previous or None not in previous:
            return None
        combined = combine_month_answers(previous, calendar)
        if combined is None or None in combined:
            return 'calendar_month_conflict', None
        return 'calendar_month', combined
    if calendar:
        return 'calendar_month', calendar
    return region_offset_answer(words)


def region_offset_answer(words):
    """Recognize a relative answer when the store has already ruled out a date."""
    if type(words) is not str:
        return None
    if not (text := _region_text(words.replace('\t', ' ').replace('\n', ' '))):
        return None
    # Only the immediate reply to an anchored question can omit the direction.
    # Standalone "two months ago" still belongs to the clock-based date parser.
    text = re.sub(r',? please$', '', text)
    compact = re.sub(r'(?:吧|呢|就行)$', '', text.replace(' ', ''))
    if match := re.fullmatch(rf'({_DURATION_EN})(?: ago| before that)?', text):
        return _period_offset(match[1] + ' earlier')
    if match := re.fullmatch(rf'({_DURATION_ZH})前?', compact):
        return _period_offset('往前' + match[1])
    if offset := _period_offset(text) or _period_offset(compact):
        return offset
    if (re.match(_PERIOD_MENTION_EN + '|' + _COUNT_MENTION_EN, text)
            or re.match(_PERIOD_MENTION_ZH, compact)
            or re.match(rf'(?![0-9]{{4}}年){_ZH_NUMBER}(?:{_OFFSET_UNITS_ZH}|天)', compact)):
        return 'unsupported'
    return None


def region_period(words):
    """Return an offset and optional media for a complete same-place request.

    A recognized pair with other wording is reserved for clarification before
    a fresh search or scene planner can interpret it.
    """
    if type(words) is not str:
        return None
    text = _region_text(words.replace('\t', ' ').replace('\n', ' '), max_bytes=1024)
    if not text:
        return None
    compact = text.replace(' ', '')
    if match := _SAME_PLACE_PERIOD_EN.fullmatch(text) or _SAME_PLACE_PERIOD_ZH.fullmatch(compact):
        offset = _period_offset(match['before'] or match['after'])
        return (offset, _region_media_choice(match['media'])) if offset else ('unsupported', None)
    if match := _EARLIER_HERE_EN.fullmatch(text) or _EARLIER_HERE_ZH.fullmatch(compact):
        return 'ask', _region_media_choice(match['media'])
    outside = _QUOTE.sub(' ', text)
    compact = outside.replace(' ', '')
    if ((re.search(_SAME_PLACE_EN, outside) or re.search(_SAME_PLACE_ZH, compact))
            and (re.search(r'(?a:\b)earlier(?a:\b)|' + _PERIOD_MENTION_EN, outside)
                 or re.search(_PERIOD_MENTION_ZH + r'|早一点|早点', compact))):
        return 'unsupported', None
    return None


def _region_media_choice(noun):
    if noun is None:
        return None
    if noun in ('photos', 'pictures', '照片', '图片', '相片'):
        return ['image']
    if noun in ('videos', 'clips', '视频', '影片'):
        return ['video']
    return ['image', 'video']


def parse_why_result_query(words):
    """Return a closed current-result selection, or None for other text."""
    normalized = _query_text(words)
    if normalized is None:
        return None
    if normalized.startswith('please '):
        normalized = normalized[len('please '):]
    elif normalized.startswith('请'):
        normalized = re.sub(r'^请问? *', '', normalized)

    # Unwrap a complete match question before parsing the entire item.
    # Spaces around an ordinal are common in typed and dictated Chinese.
    english = re.fullmatch(r'why did (.+) match', normalized)
    chinese = re.fullmatch(r'([第这那].+?) *为什么匹配', normalized)
    if english:
        normalized = 'why ' + english[1]
    elif chinese:
        normalized = '为什么' + chinese[1]

    match = re.fullmatch(rf'why result ({_VISIBLE_NUMBER})', normalized)
    if match:
        return {'ordinal': _ordinal(match.group(1)), 'kind': None}

    match = re.fullmatch(
        rf'why (?:(?:the )?({"|".join(_EN_ORDINALS)}|{_VISIBLE_NUMBER}|{_VISIBLE_ORDINAL})|this|that) (result|photo|video)',
        normalized)
    if match:
        number, media = match.groups()
        if number and re.fullmatch(_VISIBLE_ORDINAL, number):
            number = number[:-2]
        kind = {'result': None, 'photo': 'image', 'video': 'video'}[media]
        return {'ordinal': _ordinal(number) if number is not None else None, 'kind': kind}

    match = re.fullmatch(
        rf'为什么(?:是)? *第 *({_VISIBLE_NUMBER}|{"|".join(_ZH_ORDINALS)}) *'
        r'((?:项|个|张)?结果|项|个|张(?:照片)?|(?:个|段)视频)', normalized)
    if match:
        number, media = match.groups()
        kind = {'张': 'image', '张照片': 'image', '个视频': 'video', '段视频': 'video'}.get(media)
        return {'ordinal': _ordinal(number), 'kind': kind}
    if re.fullmatch(r'why (?:this|that) (?:one|item)', normalized):
        return {'ordinal': None, 'kind': None}
    match = re.fullmatch(r'为什么(?:是)?[这那]一?(张(?:照片)?|[个段]视频|个结果|项)', normalized)
    if match:
        kind = {'张': 'image', '张照片': 'image', '个视频': 'video', '段视频': 'video'}.get(match.group(1))
        return {'ordinal': None, 'kind': kind}
    return None


_EN_CAPTURE_ITEM = (
    rf'(?:(?:the )?(?P<position>{"|".join(_EN_ORDINALS)}|[1-9][0-9]?(?:st|nd|rd|th))'
    r'(?: (?P<media>one|photo|picture|video|clip|item|result))?|'
    r'(?P<kind>result|item|photo|picture|video|clip) (?:number |#)?(?P<index>[1-9][0-9]?)|'
    r'(?:(?:the )?(?P<relative>next|previous)|this|that|the(?= (?:video|clip)\b)) '
    r'(?P<which>one|photo|picture|video|clip|item|result)|it|this|that)')
_ZH_CAPTURE_ITEM = (
    r'(?:第\s*(?P<position>[1-9][0-9]?|[一二三四五六七八九十]{1,3})\s*|(?P<relative>[上下前后]) *一 *|[这那]一?)'
    r'(?P<media>张(?:照片|图片|相片)?|段(?:视频)?|个视频|项(?:结果|视频)?|个(?:结果)?|条结果)')
_EN_CAPTURE = re.compile(
    rf'(?:(?P<follow>what about|how about|and)|'
    rf'(?:(?:and|then) )?(?:(?:when|what (?:date|day)|(?P<place>where)) (?:(?P<passive>was)|did (?:we|i|you) take)|'
    r"what(?: is|[’']s) the (?:capture )?date (?:on|of|for)|"
    r"(?P<duration>how long (?:is|(?P<last>does))|what(?: is|[’']s) the (?:length|duration) of))) "
    rf'{_EN_CAPTURE_ITEM}(?(passive) (?:taken|recorded|shot|filmed|made|captured))(?(last) last)')
_ZH_LENGTH = r'(?:(?:是|有)?多(?:长(?:时间)?|久)|的?时长(?:是?多少|呢)|有?几分钟)'
_ZH_CAPTURE = re.compile(
    rf'(?:那(?=[第这上下前后]))?{_ZH_CAPTURE_ITEM}(?:(?:是)?(?:什么时候|哪一?天|几号)拍(?:摄)?的?'
    r'|(?P<place>(?:是)?在哪(?:里|儿)?拍(?:摄)?的?|拍摄于哪(?:里|儿))'
    rf'|(?P<duration>{_ZH_LENGTH})'
    r'|(?:是)?(?:哪一?天|几号)的|拍摄于(?:哪一?天|几号|什么时候)|(?P<follow>呢))吗?')
_ZH_DATE_PRONOUN = re.compile(r'(?:那?[这它]是?(?:哪一?天|什么时候|几号)(?:拍摄?|录制?)的|拍摄日期呢)')


def parse_capture_question(words):
    """Read a displayed position, never an asset ID or a guessed face."""
    text = _query_text(words)
    if not text:
        return None
    text = re.sub(r'^(?:(?:hey )?jude|小贾)[,， ]+', '', text)
    text = re.sub(r'^(?:请问|请|麻烦问一下|你知道|please (?:tell me )?|'
                  r'(?:can|could) you (?:please )?tell me |do you know )\s*', '', text)
    # Embedded questions keep the verb after the subject. Still validate the
    # entire subject against the same closed item grammar below.
    text = re.sub(r'^(when|where|what date|what day) (.+) was (\w+)$', r'\1 was \2 \3', text)
    text = re.sub(r'^how long (.+) is$', r'how long is \1', text)
    if re.fullmatch(rf'(?:它|视频){_ZH_LENGTH}吗?|时长呢', text):
        return {'ordinal': None, 'kind': 'video', 'followup': False, 'duration': True}
    if re.fullmatch(r'那?这(?:是)?在哪(?:里|儿)?拍(?:摄)?的', text):
        return {'ordinal': None, 'kind': None, 'followup': False, 'place': True}
    if _ZH_DATE_PRONOUN.fullmatch(text):
        return {'ordinal': None, 'kind': None, 'followup': False}
    match = _EN_CAPTURE.fullmatch(text)
    if match:
        if match['follow'] and not (match['index'] or match['position'] or match['relative']):
            return None
        raw, noun = match['index'] or match['position'], match['media'] or match['kind'] or match['which']
        if raw and raw[0].isdigit() and not raw.isdecimal():
            n = int(raw[:-2])
            suffix = 'th' if 11 <= n <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')
            if raw[-2:] != suffix:
                return None
            raw = raw[:-2]
        position = _EN_ORDINALS.get(raw)
        kind = {'photo': 'image', 'picture': 'image', 'clip': 'video', 'video': 'video'}.get(noun)
    else:
        match = _ZH_CAPTURE.fullmatch(text)
        if not match:
            return None
        raw, noun = match['position'], match['media']
        position = _ZH_ORDINALS.get(raw)
        kind = 'image' if noun.startswith('张') else 'video' if '视频' in noun or noun == '段' else None
    if raw:
        if raw.isdecimal():
            position = int(raw)
        if position is None:
            return None
    question = {'ordinal': position, 'kind': kind, 'followup': bool(match['follow'])}
    if match['place']:
        question['place'] = True
    elif match['duration']:
        if kind == 'image':
            return None
        question.update(duration=True, kind='video')
    if match['relative']:
        question['step'] = 1 if match['relative'] in ('next', '下', '后') else -1
    return question


def duration_label(seconds, lang):
    """Format a positive recorded length or the sum of recorded lengths."""
    zh = lang == 'zh'
    if seconds < 1:
        return '不到 1 秒' if zh else 'less than a second'
    rounded = int(seconds + 0.5)
    hours, remainder = divmod(rounded, 3600)
    minutes, seconds_part = divmod(remainder, 60)
    parts = [(hours, 'hour', '小时'), (minutes, 'minute', '分钟'), (seconds_part, 'second', '秒')]
    if zh:
        duration = ' '.join(f'{n} {unit}' for n, _, unit in parts if n)
        return ('约 ' if rounded != seconds else '') + duration
    duration = ' '.join(f'{n} {unit}{"s" if n != 1 else ""}' for n, unit, _ in parts if n)
    return ('about ' if rounded != seconds else '') + duration


def video_duration_reply(ordinal, seconds, lang):
    """Use only the normalized duration on a rechecked visible video card."""
    if not seconds:
        return (f'第 {ordinal} 项视频没有记录时长。' if lang == 'zh' else
                f'Item {ordinal} has no recorded video length.')
    length = duration_label(seconds, lang)
    if lang == 'zh':
        if seconds < 1:
            return f'第 {ordinal} 项视频{length}。'
        return f'第 {ordinal} 项的视频长{"" if length.startswith("约") else " "}{length}。'
    return f'Item {ordinal} is {length} long.'


def capture_position(question, size, focus=None):
    """A position in the current page, never a caller-selected asset ID."""
    selected = question['ordinal']
    if 'step' in question:
        if not focus or not 1 <= focus <= size:
            return None
        selected = focus + question['step']
    elif selected is None:
        selected = focus or (1 if size == 1 else None)
    return selected if selected and 1 <= selected <= size else None


def capture_target(question, items, focus=None):
    """An adjacent item is exactly one step in the checked order. Never skip a type."""
    selected = capture_position(question, len(items), focus)
    if selected is None:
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
