"""Explicit slot removal and grounded date and people references in search contexts.

Removal phrases are syntax only outside quotes. They never mean excluding a
person or deleting data, and never reset another constraint implicitly.
"""
from datetime import date, timedelta
import re

from . import discovery as d
from .assistant_query_plan import (QueryPlan, plan_query as _plan_query,
                                   query_mode as _query_mode, _SEARCH_OPEN, _MEDIA, _MEDIA_ONLY_EN)
from .assistant_query_plan import (_CONTENT_INTRO, _DISTANCE_ZH, _MONTH_PATTERN, _QUOTE, _ZH_MONTH_VALUE,
                                   _MEDIA_ASK_EN, _MEDIA_ASK_ZH, _MEDIA_ZH, _MONTH_MEDIA_QUESTION,
                                   _consumed_label, _date_range, _distance_count, _distance_en,
                                   _mask_about_opener, _month_bounds, _remove_occurrences, _shift_month)


_SLOTS = {
    'date': ('date', '日期', '时间', ('any date', 'all dates', 'any time', 'all time')),
    'people': ('people', '人物', None, ('anyone', 'any person', 'all people')),
    'locations': ('location', '地点', None, ('anywhere', 'any location')),
    'tags': ('tag', '标签', None, ('any tag',)),
    'text': ('text', '内容', '文字', ('any text',)),
    'media': ('media type', '类型', None, ('any media type',)),
}


def _pattern(english, chinese, alternate, short):
    nouns = '|'.join(re.escape(value) for value in (chinese, alternate) if value)
    phrases = '|'.join(re.escape(value) for value in short)
    return re.compile(
        rf'(?<![a-z0-9_])(?:(?:remove|clear)\s+(?:the\s+)?{re.escape(english)}\s+filter|{phrases})(?![a-z0-9_])'
        rf'|(?:不限(?:{nouns})|取消(?:{nouns})筛选|清除(?:{nouns})筛选)', re.I)


_REMOVALS = {slot: _pattern(*values) for slot, values in _SLOTS.items()}
_SEPARATORS = re.compile(r'^[\s,，;；、。.!！?？]+|[\s,，;；、。.!！?？]+$')

# These words refer only to the explicit people filter of a revalidated search.
# They never select people from visible faces, gender, a roster or kinship data.
_REFERENCE_FORMS = {
    'group': (r'(?:keep\s+(?:the\s+)?)?same\s+people', r'同一批人'),
    'plural': (r'these\s+people|those\s+people|them|they|their', r'他们|她们|这些人|那些人'),
    # Chinese exclusions are lexical compounds, not a semantic guess about
    # the surrounding sentence. Keep a standalone 他 available as a reference.
    'singular': (r'he|she|same\s+person|him|her|his',
                 r'这个人|那个人|(?<![吉其利排])他(?!人)|她'),
}
_PEOPLE_REFERENCES = re.compile('|'.join(
    rf'(?P<{kind}>(?<![a-z0-9_])(?:{english})(?![a-z0-9_])|{chinese})'
    for kind, (english, chinese) in _REFERENCE_FORMS.items()), re.I)
_JOIN = r'(?:and(?![a-z0-9_])|和)'
_PEOPLE_ANSWER_RELATIONS = re.compile(
    r'(?<![a-z0-9_])(?:and|or|both|together)(?![a-z0-9_])|和|与|及|或者|或|一起|同时', re.I)
_RELATIVE_EARLIER = re.compile(
    r'^(?:再早一点|再早点|更早一点|再早一点\s*please|'
    r'(?:a\s+bit|a\s+little)\s+earlier(?:\s+please)?|'
    r'earlier(?:\s+please)?|earlier一点)[\s,，。.!！?？]*$', re.I)
_DATE_YEAR_REFERENCE = re.compile(
    r'(?:(?:(?:what|how)\s+about\s+)?(?:the\s+)?same\s+(?P<en>month|dates?|day)\s+'
    r'(?:in\s+(?P<en_year>(?:19|20)[0-9]{2})|(?P<last>last\s+year)'
    r'|the\s+(?P<earlier>previous\s+year|year\s+before)|the\s+(?P<later>following\s+year|year\s+after))'
    r'|(?:(?:换到|那)\s*)?(?:(?:(?P<zh_year>(?:19|20)[0-9]{2})\s*年|(?P<relative>上一年|下一年|去年))'
    r'\s*的?\s*(?P<zh>同月|同一个月|同一月份|同期|同一天|同一日期范围)'
    r'|同一月份的\s*(?P<trailing_year>(?:19|20)[0-9]{2})\s*年)(?:呢)?)'
    r'[\s,，。.!！?？]*$', re.I)
_POLITE_EN = r'(?:(?:please|(?:can|could|would)\s+(?:you|we)(?:\s+please)?)\s+)?'
_PLEASE_END = r'(?:(?:\s*,\s*|\s+)please)?'
_SEE_EN = rf'(?:{_POLITE_EN}show\s+(?:me|us)|(?:can|could|may)\s+(?:i|we)\s+see)'

# Move by a stated distance from a selected period. "Two months ago" and
# "两个月前" have a different anchor and must never borrow the search date.
_STEP_ZH = rf'(?:再\s*)?往\s*(?P<move_zh>前|后|後)\s*(?P<count_zh>{_DISTANCE_ZH})\s*'


def _step_en(unit):
    step = _distance_en(unit)
    return (rf'(?:(?P<distance>{step})\s+(?:(?P<before>earlier|before\s+that)|later|after\s+that)'
            rf'|go\s+(?P<move>back|forward)\s+(?P<movement>{step}))')


def _period_delta(match):
    count = match.group('count_zh') or match.group('distance') or match.group('movement') or '1'
    steps = _distance_count(count)
    earlier = (match.group('earlier') or match.group('earlier_zh') or match.group('before') or
               match.group('move') == 'back' or match.group('move_zh') == '前')
    return -steps if earlier else steps


# A relative question moves from the selected month. Keep bare 下个月 / next
# month ambiguous and leave clock-relative 上个月 / last month to the date parser.
_MONTH_EN = (
    r'(?a:\b)(?:(?P<earlier>(?:the\s+)?(?:month\s+before\s+that|preceding\s+month)'
    r'|the\s+previous\s+month)'
    r'|(?:the\s+)?(?:month\s+after\s+that|following\s+month)'
    rf'|the\s+next\s+month|{_step_en("month")})(?a:\b)')
_MONTH_MEDIA_PREFIX_ZH = rf'(?:(?:的|只看|只要|看|{_MEDIA_ASK_ZH})\s*)?'
_MONTH_ZH = (
    rf'(?:{_STEP_ZH}[个個]\s*月|(?P<earlier_zh>[上前]\s*一\s*[个個]\s*月|上\s*一\s*月份?)'
    r'|[下后後]\s*一\s*[个個]\s*月|下\s*一\s*月份?'
    rf'|下\s*[个個]\s*月(?=\s*(?:{_MONTH_MEDIA_PREFIX_ZH}{_MEDIA_ZH}\s*)?[呢吗]))')
_NEXT_MONTH_QUESTION = r'(?a:\b)(?:what|how)\s+about\s+next\s+month(?a:\b)'
_ADJACENT_MONTH_MENTION = re.compile(rf'{_MONTH_EN}|{_MONTH_ZH}|{_NEXT_MONTH_QUESTION}', re.I)
_ADJACENT_MONTH = re.compile(
    rf'(?:{_NEXT_MONTH_QUESTION}|(?:(?:what|how)\s+about\s+|and\s+|(?:can|could)\s+we\s+see\s+'
    r'|[请請那]\s*(?:[,，]\s*)?)?(?:'
    rf'(?:(?:{_MEDIA_ASK_EN}|(?:only|just)\s+)?(?P<en>{_MEDIA_ONLY_EN})\s+(?:from|in)\s+)?{_MONTH_EN}'
    rf'|(?:(?:再看|换到|只看|(?:给我|帮我)?看看)\s*)?{_MONTH_ZH}'
    rf'(?:\s*(?:[,，]\s*)?{_MONTH_MEDIA_PREFIX_ZH}(?P<zh>{_MEDIA_ZH}))?))'
    r'(?:\s*的?[呢吗])?'
    r'[\s,，。.!！?？]*', re.I)
# Use the single day in the search, never today's date or a visible photo.
# Keep all words outside the relative phrase accounted for, including media.
_DAY_EN = (
    r'(?a:\b)(?:(?P<earlier>the\s+(?:day\s+before(?!\s+yesterday(?a:\b))(?:\s+that)?|previous\s+day))'
    r'|the\s+(?:day\s+after(?:\s+that)?|next\s+day)'
    rf'|(?:the\s+)?following\s+day|{_step_en("day")})(?a:\b)')
_DAY_ZH = (
    rf'(?:{_STEP_ZH}天|(?P<earlier_zh>[上前]\s*一天)|[下后後]\s*一天|第二天)')
_ADJACENT_DAY_MENTION = re.compile(rf'{_DAY_EN}|{_DAY_ZH}', re.I)
_ADJACENT_DAY = re.compile(
    rf'(?:(?:(?:what|how)\s+about\s+|and\s+)?'
    rf'(?:(?:(?:only|just)\s+)?(?P<en>photos?|videos?|pictures?|images?)\s+(?:from\s+|on\s+)?)?{_DAY_EN}'
    rf'|[请請那]?\s*(?:只看|只要)?{_DAY_ZH}(?:\s*的?\s*(?P<zh>照片|图片|相片|视频|影片))?(?:呢)?)'
    r'[\s,，。.!！?？]*', re.I)
_KEEP_DATE_MEDIA = re.compile(
    r'(?:(?:keep\s+)?(?:the\s+)?same\s+(?:dates?|date\s+range)\s*[,，]\s*'
    r'(?:just|only)\s+(?P<en>photos?|videos?|pictures?|images?)'
    r'|(?:还是同样的日期|同样的日期|保留日期范围|日期不变)\s*[,，、]?\s*'
    r'(?:只看|只要)(?P<zh>照片|图片|相片|视频|影片))'
    r'[\s,，。.!！?？]*$', re.I)
_KEEP_PERSON_PLACE_MEDIA = re.compile(
    rf'(?:{_POLITE_EN}(?:keep\s+)?(?:the\s+)?same\s+person\s+and\s+(?:the\s+same\s+)?'
    rf'(?:place|location)\s*[,，]?\s+(?:just|only)\s+(?P<en>{_MEDIA_ONLY_EN}){_PLEASE_END}'
    rf'|(?:人|人物)(?:和|跟|、)(?:地点|地方)都?不变\s*[,，]?\s*(?:只看|只要)(?P<zh>{_MEDIA_ZH})(?:吧|就好)?)'
    r'[\s,，。.!！?？]*', re.I)
_MEDIA_QUESTION = re.compile(
    rf'(?:{_MEDIA_ASK_EN}(?P<en>photos|videos|pictures|images)(?:\s+too)?'
    rf'|(?:那\s*)?{_MEDIA_ASK_ZH}\s*(?P<zh>照片|图片|相片|视频|影片)(?:吗|呢)?)'
    r'[\s,，。.!！?？]*', re.I)
# Require an explicit switch cue. In particular "show me videos" by itself
# starts a fresh search, while "show me videos instead" keeps the other slots.
_MEDIA_TARGET_EN = rf'(?:(?:just|only)\s+)?(?:the\s+)?(?P<en>{_MEDIA_ONLY_EN})'
_SWITCH_OPEN_EN = rf'(?:{_POLITE_EN}|(?:let[\x27’]s|i(?:[\x27’]d|\s+would)\s+like\s+to)\s+)'
_SWITCH_MEDIA = re.compile(
    rf'(?:{_SWITCH_OPEN_EN}(?:then|(?:go\s+)?back\s+to|(?:switch|change)(?:\s+back)?\s+to)\s+'
    rf'{_MEDIA_TARGET_EN}{_PLEASE_END}'
    r'|(?:小贾[\s,，。!！]+)?(?:那(?:么|就)?\s*(?:[,，]\s*)?)?'
    r'(?:(?:保留|留着)(?:之前|原来)的条件\s*[,，]?\s*)?'
    r'(?:(?:(?:请|麻烦|能不能|可以)你?|我想|能)\s*)?(?:(?:帮我|给我)\s*)?'
    r'(?:(?:现在)?只[看要]|仅看?|还是看|再?(?:换回|切回|改回|换成|改成|切换到|切换成))'
    rf'\s*(?P<zh>{_MEDIA_ZH}|{_MEDIA_ONLY_EN})(?:呢|吧|吗|好吗|就(?:行|好)[了啦]?)?)'
    r'[\s,，。.!！?？]*', re.I)
_MEDIA_INSTEAD = re.compile(
    rf'(?:{_POLITE_EN}(?:(?:just\s+)?show\s+(?:me|us)\s+)?|(?:can|could|may)\s+(?:i|we)\s+see\s+)'
    rf'{_MEDIA_TARGET_EN}\s+instead{_PLEASE_END}'
    r'[\s,，。.!！?？]*', re.I)
_SHOW_ONLY_MEDIA = re.compile(
    rf'(?:{_POLITE_EN}(?:just|only)\s+show\s+(?:me|us)|'
    rf'(?:{_SEE_EN}\s+|of\s+(?:those|these)\s*,?\s+)(?:just|only))'
    rf'\s+(?:the\s+)?(?P<en>{_MEDIA_ONLY_EN}){_PLEASE_END}'
    r'[\s,，。.!！?？]*', re.I)


def _period_media(english, chinese):
    """Keep the complete time reference visible to the day/month checks."""
    return re.compile(
        rf'(?:(?:{_MEDIA_ASK_EN}|(?:(?:what|how)\s+about\s+|{_SEE_EN}\s+)?'
        rf'(?:(?:only|just)\s+)?(?:the\s+)?)(?P<en>{_MEDIA_ONLY_EN})\s+{english}{_PLEASE_END}'
        rf'|(?:(?:只看|只要|{_MEDIA_ASK_ZH}|(?:能|给我|我想)?看看)\s*{chinese}'
        rf'|{chinese}\s*(?:只看|只要|{_MEDIA_ASK_ZH}拍?)?)\s*的?\s*(?P<zh>{_MEDIA_ZH})(?:呢|吗|吧)?)'
        r'[\s,，。.!！?？]*', re.I)


_THEN_MEDIA = _period_media(r'from\s+(?:back\s+)?then', r'(?:当时|那时候|那会儿)')
_SAME_MONTH_MEDIA = _period_media(r'(?:from|in)\s+(?:that|the\s+same)\s+month', r'(?:那个月|同月)')
_DAY_REF = r'(?:that(?:\s+same)?|the\s+same)\s+day'
_DAY_REF_ZH = r'(?:那一天|那天|当天|同一天)'
_SAME_DAY_MEDIA = _period_media(rf'(?:(?:from|on)\s+)?{_DAY_REF}', _DAY_REF_ZH)
_DAY_PHRASE = re.compile(
    rf'(?:{_DAY_REF_ZH}(?:拍的|的)?(?P<zh>{_MEDIA_ZH})(?:有吗|呢)'
    rf'|{_POLITE_EN}show\s+(?P<en>{_MEDIA_ONLY_EN})\s+from\s+{_DAY_REF})'
    r'[\s,，。.!！?？]*', re.I)
_DAY_ONLY = re.compile(
    rf'(?:(?:(?:just|only)\s+{_DAY_REF}|{_DAY_REF}\s+only){_PLEASE_END}'
    rf'|(?:就|请)?(?:只看|只要|看){_DAY_REF_ZH}(?:的)?(?:吧|就好)?)'
    r'[\s,，。.!！?？]*', re.I)
_DAY_BOTH = re.compile(
    rf'(?:(?:(?:{_SEE_EN}|{_POLITE_EN}show)\s+)?(?:both\s+)?(?:photos and videos|videos and photos)'
    rf'\s+(?:from|on)\s+{_DAY_REF}{_PLEASE_END}|(?:我想)?(?:看看?|只看|找)?{_DAY_REF_ZH}'
    r'(?:拍的|的)?(?:照片和?视频|视频和?照片)(?:都看看|都要|呢|吧)?)[\s,，。.!！?？]*', re.I)
_DAY_REQUESTS = (_SAME_DAY_MEDIA, _DAY_PHRASE, _DAY_ONLY, _DAY_BOTH)
_DATED_MEDIA = (_KEEP_DATE_MEDIA, _THEN_MEDIA, _SAME_MONTH_MEDIA, *_DAY_REQUESTS)
_MEDIA_REFINEMENTS = (*_DATED_MEDIA, _KEEP_PERSON_PLACE_MEDIA, _SWITCH_MEDIA, _MEDIA_INSTEAD, _SHOW_ONLY_MEDIA)
_MONTH_REPLACEMENT = re.compile(
    rf'(?:(?:{_POLITE_EN}try\s+|sorry,?\s+)?(?P<en>{_MONTH_PATTERN})\s+instead{_PLEASE_END}'
    rf'|(?:能不能|可以|请|麻烦你?)?(?:把月份)?(?:改成|换成|换到|改到)\s*'
    rf'(?P<zh>(?:{_ZH_MONTH_VALUE})\s*月份?)(?P<particle>吧|呢|吗)?)'
    r'[\s,，。.!！?？]*', re.I)
_BOTH_EN = r'(?:photos\s+and\s+videos|videos\s+and\s+photos)'
_BOTH_ZH = r'(?:照片和?视频|视频和?照片)'
_MEDIA_EXPANSION = re.compile(
    rf'(?:(?:(?:(?:{_SEE_EN}\s+)?both\s+)?{_BOTH_EN}|{_SEE_EN}\s+{_BOTH_EN}\s+together'
    rf'|(?:{_SWITCH_OPEN_EN}include\s+)?(?:the\s+)?(?:photos|videos)\s+(?:too|as\s+well)'
    rf'|{_POLITE_EN}also\s+include\s+(?:the\s+)?(?:photos|videos)){_PLEASE_END}'
    rf'|{_BOTH_ZH}都(?:要|看看?|算上)吧?|两种都(?:要|看看?)\s*,?\s*{_BOTH_ZH}'
    rf'|(?:也要{_MEDIA_ZH}|(?:也?把)?{_MEDIA_ZH}(?:也(?:要|算上|算进去|加上|加进来)|加进来))吧?)'
    r'[\s。.!！?？]*', re.I)
_NAMED_PARENT_COMPANION = re.compile(
    r'(?P<anchor>.+?)\s*(?P<join>(?:(?a:\b)(?:with|and)(?a:\b)|和|跟|与))\s*'
    r'(?P<pronoun>(?:(?a:\b)(?:her|his)(?a:\b)|她|他))\s*(?:的\s*)?'
    r'(?P<parent>(?:(?a:\b)(?:mom|mother|dad|father)(?a:\b)|妈妈|爸爸))', re.I)

_CORRECTION_INTRO = re.compile(
    r'^(?:(?:(?:no|sorry|actually)(?:\s*[,，:：]\s*|\s+))?i\s+meant(?a:\b)|'
    rf'{_POLITE_EN}(?:change|switch)\s+it\s+to(?a:\b)|'
    r'actually(?a:\b)\s*[,，:：]?(?:\s*我说的是)?|make\s+that(?a:\b)|'
    r'(?:(?:不对|不好意思)\s*[,，:：]?\s*)?(?:我说的是|我是说)|'
    r'(?:不对|我(?:刚才)?说错了)\s*[,，:：]?\s*是)\s*', re.I)
# In "August, not September", September must match the active month.
# Restrict both operands to calendar or media values, never scene text.
_REPLACEMENT_VALUE = rf'(?:{_MONTH_PATTERN}|{_MEDIA_ONLY_EN}|(?:{_ZH_MONTH_VALUE})\s*月份?|{_MEDIA_ZH})'
_REVERSED_CORRECTION = re.compile(
    rf'(?:no\s*,?\s+)?(?P<new>{_REPLACEMENT_VALUE})(?:\s*,\s*|\s+|(?=不是))(?:not\s+|不是\s*)'
    rf'(?P<old>{_REPLACEMENT_VALUE})[\s,，。.!！?？]*', re.I)
_CORRECTION_PAIRS = (
    re.compile(r'^not(?a:\b)\s*(?P<old>.*?)\s*[,，]?\s*(?a:\b)but(?a:\b)\s*(?P<new>.*)$', re.I),
    re.compile(r'^不是\s*(?P<old>.*?)\s*(?:[,，]\s*(?:而)?是|而是|是)\s*(?P<new>.*)$'),
)


def standalone_refinement(words):
    """Context words that must be present before any scene-span masking."""
    surface = d.fold(words.strip())
    return any(pattern.fullmatch(surface) for pattern in
               (_ADJACENT_MONTH, _MONTH_REPLACEMENT, _DATE_YEAR_REFERENCE, _ADJACENT_DAY,
                _MEDIA_QUESTION, _MONTH_MEDIA_QUESTION, _MEDIA_EXPANSION, *_MEDIA_REFINEMENTS))


def asks_about_that_day(words, *, date_question=True):
    """An explicit day may reference an open. 'Then' follows a spoken date
    only when the user asked about it, otherwise it keeps the search range.
    """
    surface = d.fold(words.strip())
    return (any(pattern.fullmatch(surface) for pattern in _DAY_REQUESTS)
            or bool(date_question and (_THEN_MEDIA.fullmatch(surface) or _ADJACENT_DAY.fullmatch(surface))))


def _correction_parts(words):
    """Recognize only anchored correction forms; conditions remain untrusted."""
    surface = d.fold(words.strip())
    intro = _CORRECTION_INTRO.match(surface)
    if reverse := _REVERSED_CORRECTION.fullmatch(surface, intro.end() if intro else 0):
        spans = [reverse.span('old'), reverse.span('new')]
    elif intro:
        spans = [None, (intro.end(), len(surface))]
    elif month := _MONTH_REPLACEMENT.fullmatch(surface):
        # The ordinary planner also accepts 改成八月 as a first date filter.
        # Only the conversational wrappers need correction semantics.
        if surface.startswith(('改成', '换成')) and not month['particle']:
            return None
        spans = [None, month.span('en' if month.group('en') else 'zh')]
    else:
        pair = next((match for pattern in _CORRECTION_PAIRS
                     if (match := pattern.fullmatch(surface)) is not None), None)
        if pair is None:
            return None
        spans = [pair.span('old'), pair.span('new')]
    masked = list(' ' * len(surface))
    for span in spans:
        if span is not None:
            start, end = span
            masked[start:end] = surface[start:end]
    parts = [None if span is None else _SEPARATORS.sub('', surface[span[0]:span[1]])
             for span in spans]
    return surface, ''.join(masked), *parts


def _named_replacement(conditions, entities, previous, now):
    """Resolve each whole operand using hits from the same authorized read."""
    names = entities.get('matched_names')
    if not names:
        return None

    def refuse(reason):
        return QueryPlan(1, 'clarification', dict(previous), reason)

    # Never remap a relation, partial name, or entity inside extra conditions.
    if len(names) != len(conditions) or len(names) != len(entities['labels']):
        return refuse('ambiguous_entities')
    replacements = []
    for condition in conditions:
        hits = [(key, ident, label) for key, ident, label in names
                if d.fold(label.strip()) == condition]
        if len(hits) != 1:
            return refuse('ambiguous_entities')
        key, ident, label = hits[0]
        if (key not in ('people', 'locations') or ident not in entities['groups'].get(key, ())
                or key not in entities['enabled'] or label not in entities['labels']):
            return refuse('unsupported_correction')
        # Reparse a single known operand, so calendar and media collisions
        # still clarify. The result must name exactly this one identity.
        single = {**entities, 'groups': {key: [ident]}, 'labels': [label]}
        checked = _plan_query(condition, now=now, entities=single, previous_filters={}, refine=True)
        target = {'ids': [ident], 'match': 'any'} if key == 'people' else [ident]
        if checked.status != 'ready' or checked.filters != {key: target}:
            return refuse(checked.reason or 'unsupported_correction')
        replacements.append((key, ident))
    key, replacement = replacements[-1]
    current = previous.get(key)
    ids = current['ids'] if current and key == 'people' else current
    if not ids or len(ids) != 1:
        return refuse('correction_target_unavailable')
    if len(replacements) == 2 and replacements[0] != (key, ids[0]):
        return refuse('correction_mismatch')
    updated = {**current, 'ids': [replacement]} if key == 'people' else [replacement]
    return QueryPlan(1, 'ready', {**previous, key: updated})


def _plan_correction(words, parts, *, now, entities, previous_filters, refine):
    if not refine or previous_filters is None:
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=True)
    # Paired corrections intentionally mention two values and a negation.
    # Input/quote/entity/context/calendar failures must remain authoritative.
    syntax_errors = {'unsupported_condition', 'unsupported_negation',
                     'incomplete_people_relation', 'conflicting_media', 'conflicting_dates'}
    if original.status != 'ready' and original.reason not in syntax_errors:
        return original

    def clarify(reason):
        return QueryPlan(1, 'clarification', dict(previous_filters), reason)

    surface, masked, old, new = parts
    if _consumed_label(surface, masked, entities.get('labels', [])):
        return clarify('ambiguous_entities')
    conditions = (new,) if old is None else (old, new)
    if named := _named_replacement(conditions, entities, previous_filters, now):
        return named
    previous_date = previous_filters.get('date')
    replacements = []
    for condition in conditions:
        operations = _operations(condition)
        if operations[2] or operations[3]:
            return clarify('unsupported_correction')
        # Keep the result empty until the replacement supplies a slot of its own.
        # Use the active date only to interpret a yearless month or day.
        planned = _plan_query(condition, now=now, entities=entities, previous_filters={},
                              refine=True, date_reference=previous_date)
        if planned.status != 'ready':
            return clarify(planned.reason)
        # Unbound words may only replace a single date or media filter.
        if len(planned.filters) != 1 or not set(planned.filters) <= {'media', 'date'}:
            return clarify('unsupported_correction')
        replacements.append(planned.filters)
    update = replacements[-1]
    slot = next(iter(update))
    if old is not None and set(replacements[0]) != {slot}:
        return clarify('unsupported_correction')
    if slot not in previous_filters:
        return clarify('correction_target_unavailable')
    if old is not None and replacements[0][slot] != previous_filters[slot]:
        return clarify('correction_mismatch')
    return QueryPlan(1, 'ready', {**previous_filters, **update})


def _plan_date_year_reference(words, match, *, now, entities, previous_filters, refine):
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    if original.status != 'ready' and original.reason not in {'unsupported_condition', 'missing_conditions'}:
        return original
    if not refine or previous_filters is None:
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')

    def clarify(reason):
        return QueryPlan(1, 'clarification', dict(previous_filters), reason)

    surface = match.group(0)
    if _consumed_label(surface, ' ' * len(surface), entities.get('labels', [])):
        return clarify('ambiguous_date_entity')
    if 'date' not in entities['enabled']:
        return clarify('date_unavailable')
    prior = previous_filters.get('date')
    if not prior or not prior['from'] or not prior['to']:
        return clarify('date_reference_unavailable')
    start, end = date.fromisoformat(prior['from']), date.fromisoformat(prior['to'])
    if start.year != end.year:
        return clarify('date_reference_unavailable')
    # “Last year” uses the same calendar as a fresh search. “The previous
    # year” steps from the selected dates, even for an older family album.
    explicit = match.group('en_year') or match.group('zh_year') or match.group('trailing_year')
    if explicit:
        year = int(explicit)
    elif match.group('last') or match.group('relative') == '去年':
        year = now.year - 1
    else:
        year = start.year + (1 if match.group('later') or match.group('relative') == '下一年' else -1)
    if not date.min.year <= year <= date.max.year:
        return clarify('invalid_date')
    if (match.group('en') == 'month' or match.group('zh') in {'同月', '同一个月', '同一月份'}
            or match.group('trailing_year')):
        if start.month != end.month:
            return clarify('month_reference_unavailable')
        start, end = _month_bounds(year, start.month)
    else:
        if (match.group('en') in {'date', 'day'} or match.group('zh') == '同一天') and start != end:
            return clarify('day_reference_unavailable')
        try:
            start, end = start.replace(year=year), end.replace(year=year)
        except ValueError:
            return clarify('date_reference_invalid_day')
    return QueryPlan(1, 'ready', {**previous_filters, 'date': _date_range(start, end)})


def _plan_adjacent_period(words, match, *, unit, now, entities, previous_filters, refine):
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    unsupported_forms = {'unsupported_condition', 'missing_conditions', 'incomplete_people_relation'}
    if original.status != 'ready' and original.reason not in unsupported_forms:
        return original
    if match is None:
        # Compound requests cannot feed the date reference to the scene model.
        # Keep complete plans that already treat the words as text or a label.
        if original.status == 'ready':
            return original
        return QueryPlan(1, 'clarification', original.filters, f'unsupported_adjacent_{unit}_refinement')
    if not refine or previous_filters is None:
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')

    def clarify(reason):
        return QueryPlan(1, 'clarification', dict(previous_filters), reason)

    surface = match.group(0)
    if _consumed_label(surface, ' ' * len(surface), entities.get('labels', [])):
        return clarify('ambiguous_date_entity')
    if 'date' not in entities['enabled']:
        return clarify('date_unavailable')
    prior = previous_filters.get('date')
    if not prior:
        return clarify('date_context_unavailable')
    delta = _period_delta(match)
    if unit == 'day':
        if not prior['from'] or prior['from'] != prior['to']:
            return clarify('day_reference_unavailable')
        try:
            start = end = date.fromisoformat(prior['from']) + timedelta(days=delta)
        except OverflowError:
            return clarify('invalid_date')
    else:
        if not prior['from'] or not prior['to']:
            return clarify('adjacent_month_reference_unavailable')
        start, end = date.fromisoformat(prior['from']), date.fromisoformat(prior['to'])
        if (start, end) != _month_bounds(start.year, start.month):
            return clarify('adjacent_month_reference_unavailable')
        try:
            start, end = _shift_month(start, delta)
        except ValueError:
            return clarify('invalid_date')

    shifted = {**previous_filters, 'date': _date_range(start, end)}
    media = match.group('en') or match.group('zh')
    if not media:
        return QueryPlan(1, 'ready', shifted)
    choice = _plan_query(media, now=now, entities=entities,
                         previous_filters=shifted, refine=True)
    return choice if choice.status == 'ready' else clarify(choice.reason)


def _plan_media_choice(words, match, *, now, entities, previous_filters, refine):
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    # Here the connector joins two filter names, not two people. Only
    # the complete, anchored phrase can disambiguate this relation.
    if (original.status != 'ready' and original.reason not in {'unsupported_condition', 'unsupported_negation'}
            and not (match.re is _KEEP_PERSON_PLACE_MEDIA and original.reason == 'incomplete_people_relation')
            and not (match.re is _DAY_BOTH and original.reason == 'conflicting_media')):
        return original
    if match.re is not _MEDIA_QUESTION and (not refine or previous_filters is None):
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')
    surface = match.group(0)
    if _consumed_label(surface, ' ' * len(surface), entities.get('labels', [])):
        return QueryPlan(1, 'clarification', dict(previous_filters or {}), 'ambiguous_entities')
    if match.re is _KEEP_PERSON_PLACE_MEDIA:
        if (len(previous_filters.get('people', {}).get('ids', ())) != 1 or
                len(previous_filters.get('locations', ())) != 1 or
                not {'people', 'locations'} <= set(entities['enabled'])):
            return QueryPlan(1, 'clarification', dict(previous_filters), 'correction_target_unavailable')
    if match.re in _DATED_MEDIA:
        if 'date' not in previous_filters:
            return QueryPlan(1, 'clarification', dict(previous_filters), 'date_context_unavailable')
        if 'date' not in entities['enabled']:
            return QueryPlan(1, 'clarification', dict(previous_filters), 'date_unavailable')
    if match.re in _DAY_REQUESTS:
        prior = previous_filters['date']
        if not prior['from'] or prior['from'] != prior['to']:
            return QueryPlan(1, 'clarification', dict(previous_filters), 'day_reference_unavailable')
        if match.re is _DAY_ONLY:
            return QueryPlan(1, 'ready', dict(previous_filters))
        if match.re is _DAY_BOTH:
            if 'media' not in entities['enabled']:
                return QueryPlan(1, 'clarification', dict(previous_filters), 'media_unavailable')
            return QueryPlan(1, 'ready', {**previous_filters, 'media': ['image', 'video']})
    if match.re is _SAME_MONTH_MEDIA:
        prior = previous_filters['date']
        start = date.fromisoformat(prior['from']) if prior['from'] else None
        # "That month" cannot widen a day or pick one of several months.
        if not start or _date_range(*_month_bounds(start.year, start.month)) != prior:
            return QueryPlan(1, 'clarification', dict(previous_filters), 'month_reference_unavailable')
    media = match.group('en') or match.group('zh')
    return _plan_query(media, now=now, entities=entities,
                       previous_filters=previous_filters, refine=refine)


def _plan_media_expansion(words, match, *, now, entities, previous_filters, refine):
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    if original.status != 'ready' and original.reason not in {'unsupported_condition', 'conflicting_media'}:
        return original
    if not refine or previous_filters is None:
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')
    surface = match.group(0)
    if _consumed_label(surface, ' ' * len(surface), entities.get('labels', [])):
        return QueryPlan(1, 'clarification', dict(previous_filters), 'ambiguous_media_entity')
    if 'media' not in entities['enabled']:
        return QueryPlan(1, 'clarification', dict(previous_filters), 'media_unavailable')
    requested = {kind for kind, pattern in _MEDIA if pattern.search(surface)}
    if len(requested) == 2:
        return QueryPlan(1, 'ready', {**previous_filters, 'media': ['image', 'video']})
    if 'media' not in previous_filters:
        # An unfiltered media slot already includes the requested type.
        return QueryPlan(1, 'ready', dict(previous_filters))
    media = sorted(requested.union(previous_filters.get('media', [])))
    return QueryPlan(1, 'ready', {**previous_filters, 'media': media})


def _operations(words):
    # Replace quotes with equal-length blanks so all masks share offsets.
    surface = d.fold(words)
    surface = _QUOTE.sub(lambda match: ' ' * len(match.group(0)), surface)
    spans = sorted((match.start(), match.end(), slot)
                   for slot, pattern in _REMOVALS.items() for match in pattern.finditer(surface))
    content = _CONTENT_INTRO.search(_mask_about_opener(surface))
    syntax_end = content.start() if content else len(surface)
    references = [(match.start(), match.end(), match.lastgroup)
                  for match in _PEOPLE_REFERENCES.finditer(surface, 0, syntax_end)]
    residue = list(surface)
    for start, end, _ in spans + references:
        residue[start:end] = ' ' * (end - start)
    # An AND joins two removal commands only when it lies wholly between
    # them. Other conjunctions remain conditions for the ordinary planner.
    for (_, end, _), (start, _, _) in zip(spans, spans[1:]):
        if re.fullmatch(r'\s*(?:and|和|并且|并|且)\s*', surface[end:start], re.I):
            residue[end:start] = ' ' * (start - end)
    # AND next to a reference joins a refinement condition, not a new person.
    # Explicit new people are rejected separately; unknown residue stays intact.
    for start, end, _ in references:
        after = re.match(rf'\s*{_JOIN}\s*', surface[end:], re.I)
        if after:
            residue[end:end + after.end()] = ' ' * after.end()
        before = re.search(rf'(?<![a-z0-9_]){_JOIN}\s*$', surface[:start], re.I)
        if before:
            residue[before.start():start] = ' ' * (start - before.start())
    return surface, ''.join(residue), {slot for _, _, slot in spans}, references


def plan_people_answer(words, *, now, entities, previous_filters):
    """Accept a complete reviewed-people answer against a validated search.

    This handles only a bare people-slot replacement. A prior search is
    required, and multi-person answers must state how the people are related.
    Other query shapes remain for the ordinary planner to interpret.
    """
    if type(words) is not str or not words.strip() or type(entities) is not dict:
        return None
    groups = entities.get('groups')
    if type(groups) is not dict or not groups.get('people'):
        return None

    # Preserve the ordinary planner's input, entity, quote, date/media and
    # context checks before considering this narrow conversational shortcut.
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=True)
    if original.status != 'ready':
        if original.reason in {'unsupported_condition', 'unsupported_negation',
                               'incomplete_people_relation', 'conflicting_people_mode'}:
            return None
        return original

    # Openings and quoted literals belong to normal search/content handling,
    # even when the resolver also found a reviewed name in the text.
    if _QUOTE.search(words) or any(mark in words for mark in '“”"') or _query_mode(words):
        return None
    if groups.get('tags') or groups.get('locations'):
        return None

    surface = d.fold(words.strip())
    relation_only_mask = _PEOPLE_ANSWER_RELATIONS.sub(
        lambda match: ' ' * len(match.group(0)), surface)
    if _consumed_label(surface, relation_only_mask, entities.get('labels', [])):
        return QueryPlan(1, 'clarification', dict(previous_filters or {}), 'ambiguous_entities')
    residue = _remove_occurrences(surface, entities.get('labels', []))
    relations = list(_PEOPLE_ANSWER_RELATIONS.finditer(residue))
    relation_mask = _PEOPLE_ANSWER_RELATIONS.sub(lambda match: ' ' * len(match.group(0)), residue)
    residue = _SEPARATORS.sub('', relation_mask)
    if residue.strip():
        return None

    people = original.filters.get('people')
    if type(people) is not dict or not people.get('ids'):
        return None
    if len(people['ids']) > 1 and not relations:
        return QueryPlan(1, 'clarification', dict(previous_filters or {}),
                         'ambiguous_people_answer')

    # The exact phrase must resolve only the people slot. In particular,
    # dates, media, scenes, tags and locations cannot hitch a ride here.
    expected = dict(previous_filters or {})
    expected['people'] = people
    if original.filters != expected:
        return None
    return QueryPlan(1, 'ready', expected)


def plan_location_answer(words, *, now, entities, previous_filters):
    """Accept one exact reviewed location as a bare v2 follow-up answer.

    The answer can add or replace only the location slot. The ordinary planner
    validates the authorized resolver output and the full prior filter shape;
    any extra condition remains outside this narrow admission.
    """
    if type(words) is not str or not words.strip() or type(entities) is not dict:
        return None
    groups = entities.get('groups')
    if type(groups) is not dict:
        return None
    locations = groups.get('locations')
    if type(locations) is not list or not locations:
        return None
    if len(locations) > 1:
        return QueryPlan(1, 'clarification', dict(previous_filters or {}),
                         'ambiguous_entities')
    if groups.get('people') or groups.get('tags'):
        return None
    labels = entities.get('labels')
    if type(labels) is not list or len(labels) != 1:
        return None
    if _QUOTE.search(words) or any(mark in words for mark in '“”"') or _query_mode(words):
        return None

    # A resolver hit is not sufficient: the complete user text must consist
    # only of its one matched reviewed place label/alias.
    surface = d.fold(words.strip())
    if _remove_occurrences(surface, labels).strip(' \t\r\n,，;；、。.!！?？'):
        return None

    planned = _plan_query(words, now=now, entities=entities,
                          previous_filters=previous_filters, refine=True)
    if planned.status != 'ready':
        return planned
    expected = dict(previous_filters or {})
    expected['locations'] = locations
    if planned.filters != expected:
        return None
    return planned


def query_mode(words):
    if type(words) is not str:
        return _query_mode(words)
    surface = d.fold(words.strip())
    # "Any videos?" can start a conversation. With a current result it
    # changes only the media type, so do not discard the prior binding.
    if _MEDIA_QUESTION.fullmatch(surface):
        return 'media_question'
    if (_RELATIVE_EARLIER.fullmatch(surface) or _DATE_YEAR_REFERENCE.fullmatch(surface)
            or _ADJACENT_MONTH.fullmatch(surface) or _ADJACENT_DAY.fullmatch(surface)
            or any(pattern.fullmatch(surface) for pattern in _MEDIA_REFINEMENTS)
            or _MEDIA_EXPANSION.fullmatch(surface)):
        return 'refine'
    if _correction_parts(words) is not None:
        return 'refine'
    operations = _operations(words)
    if operations[3]:
        if _named_parent_companion_search(words, operations):
            return 'search'
        return 'refine'
    mode = _query_mode(words)
    if mode is not None:
        return mode
    if _ADJACENT_MONTH.match(surface):
        return 'refine'
    # An explicit removal is a read-only refinement. Unknown residue is still
    # validated by plan_query; detecting a command does not authorize a guess.
    return 'refine' if operations[2] else None


def _named_parent_companion_search(words, operations):
    """Classify only explicit fresh searches with named possessive parents.

    This routing exception never resolves an identity. The request-time graph
    resolver still requires one exact proper-name anchor and reviewed parent;
    query planning still validates every remaining source span.
    """
    if _query_mode(words) != 'search' or operations[2]:
        return False
    surface, _, _, references = operations
    if not references or any(kind != 'singular' for _, _, kind in references):
        return False
    outside_quotes = _QUOTE.sub(lambda match: ' ' * len(match.group(0)), surface)
    matches = list(_NAMED_PARENT_COMPANION.finditer(outside_quotes))
    if not matches:
        return False
    for start, end, kind in references:
        if not any(kind == 'singular' and match.span('pronoun') == (start, end)
                   for match in matches):
            return False
    for match in matches:
        anchor = _SEARCH_OPEN.sub(lambda opening: ' ' * len(opening.group(0)),
                                  match.group('anchor'), count=1)
        for _, media in _MEDIA:
            anchor = media.sub(lambda item: ' ' * len(item.group(0)), anchor)
        anchor = re.sub(
            r'(?a:\b)(?:the|a|an|of|in|on|at|by|from|during|taken|please|me|for)(?a:\b)|'
            r'请|麻烦|帮忙|帮我|替我|我想|一下|的|那些|一些|里面|有关|关于|在|于|呢|吗|'
            r'[\s。！？.!?、，,：:]+', ' ', anchor, flags=re.I)
        if not anchor.strip():
            return False
    return True


def plan_query(words, *, now, entities, previous_filters, refine):
    if type(words) is not str or len(words) > 1024:
        return _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    surface = d.fold(words.strip())
    if match := _DATE_YEAR_REFERENCE.fullmatch(surface):
        return _plan_date_year_reference(words, match, now=now, entities=entities,
                                         previous_filters=previous_filters, refine=refine)
    outside_quotes = d.fold(_QUOTE.sub(' ', words))
    for unit, pattern, mention in (('month', _ADJACENT_MONTH, _ADJACENT_MONTH_MENTION),
                                   ('day', _ADJACENT_DAY, _ADJACENT_DAY_MENTION)):
        match = pattern.fullmatch(surface)
        if match or mention.search(outside_quotes):
            return _plan_adjacent_period(words, match, unit=unit, now=now, entities=entities,
                                         previous_filters=previous_filters, refine=refine)
    for pattern in (_MEDIA_QUESTION, *_MEDIA_REFINEMENTS):
        if match := pattern.fullmatch(surface):
            return _plan_media_choice(words, match, now=now, entities=entities,
                                      previous_filters=previous_filters, refine=refine)
    if match := _MEDIA_EXPANSION.fullmatch(surface):
        return _plan_media_expansion(words, match, now=now, entities=entities,
                                     previous_filters=previous_filters, refine=refine)
    if _RELATIVE_EARLIER.fullmatch(surface):
        original = _plan_query(words, now=now, entities=entities,
                               previous_filters=previous_filters, refine=refine)
        if (refine and previous_filters is not None and
                original.status == 'clarification' and
                original.reason == 'unsupported_condition'):
            return QueryPlan(1, 'clarification', dict(previous_filters),
                             'ambiguous_relative_date')
        return original
    correction = _correction_parts(words)
    if correction is not None:
        return _plan_correction(words, correction, now=now, entities=entities,
                                previous_filters=previous_filters, refine=refine)
    surface, residue, removed, references = _operations(words)
    if _named_parent_companion_search(words, (surface, residue, removed, references)):
        # The pronoun is part of this explicit named-parent condition, not a
        # continuation reference. Keep the original spans intact and let the
        # ordinary hard-condition planner validate the complete query.
        return _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    if not removed and not references:
        return _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    if not refine or previous_filters is None:
        return QueryPlan(1, 'clarification', {}, 'refine_without_context')
    # Validate original input limits, quotes, resolver data and context before
    # considering any transformed string. Most expected errors remain errors;
    # unsupported syntax is precisely the case handled by this wrapper.
    original = _plan_query(words, now=now, entities=entities,
                           previous_filters=previous_filters, refine=refine)
    if original.status != 'ready' and original.reason not in {'unsupported_condition', 'unsupported_negation',
                               'incomplete_people_relation'}:
        return original
    if _consumed_label(surface, residue, entities.get('labels', [])):
        return QueryPlan(1, 'clarification', dict(previous_filters), 'ambiguous_entities')
    if references:
        if 'people' in removed or entities['groups'].get('people'):
            return QueryPlan(1, 'clarification', dict(previous_filters), 'conflicting_people_reference')
        people = previous_filters.get('people')
        if people is None:
            return QueryPlan(1, 'clarification', dict(previous_filters), 'people_reference_unavailable')
        count = len(people['ids'])
        if len(references) > 1 or any((kind == 'singular' and count != 1) or (kind == 'plural' and count < 2)
               for _, _, kind in references):
            return QueryPlan(1, 'clarification', dict(previous_filters), 'ambiguous_people_reference')
    # Apply masks to the original string to preserve literal case/bytes.
    # NFKC can change offsets, so use folded text for syntax then restore the
    # quoted literal from the validated original input after planning.
    literal = _QUOTE.search(words)
    if literal is not None:
        # Quotes were blanked by _operations. Reinsert the original literal at
        # the end with the planner's explicit content introducer.
        residue += ' containing "' + literal.group(1) + '"'
    residue = _SEPARATORS.sub('', _mask_about_opener(residue))
    planned = _plan_query(residue or 'refine', now=now, entities=entities,
                          previous_filters=previous_filters, refine=True)
    if planned.status != 'ready':
        return planned
    # A command cannot both remove and replace a slot. Build a second plan
    # without inherited slots to distinguish explicit updates from unchanged
    # previous values (including an identical replacement).
    updates = _plan_query(residue or 'refine', now=now, entities=entities,
                          previous_filters={}, refine=True)
    if updates.status != 'ready':
        return updates
    if removed.intersection(updates.filters):
        return QueryPlan(1, 'clarification', dict(previous_filters), 'conflicting_refinement')
    return QueryPlan(1, 'ready', {key: value for key, value in planned.filters.items() if key not in removed})
