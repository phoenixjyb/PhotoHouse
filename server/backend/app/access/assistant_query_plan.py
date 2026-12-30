"""Pure, bounded deterministic planning for negotiated assistant search v2.

This module turns one already-authorized entity-resolution result plus user
text into the existing v2 filter shape. It performs no provider, database,
filesystem, or network work and never selects identities outside ``entities``.
"""
from calendar import monthrange
from dataclasses import dataclass
from datetime import date, datetime, timedelta
import re

from . import discovery as d
from .search_policy import (NEGATION as _NEGATION, explicit_media_exclusion,
                                requires_semantic_clarification)


@dataclass(frozen=True)
class QueryPlan:
    version: int
    status: str
    filters: dict
    reason: str | None = None


@dataclass(frozen=True)
class StoryPlanRequest:
    template: str
    search: str | None = None


# These are complete selection-and-preparation clauses. An ordinary mention
# of a story, a count, a save command, or text inside quotes is not consent.
_STORY_TEMPLATES = {
    'birthday': 'birthday', '生日': 'birthday',
    'trip': 'trip', 'travel': 'trip', '旅行': 'trip', '旅途': 'trip',
    'growing up': 'growing_up', 'growing-up': 'growing_up', '成长': 'growing_up',
    'everyday': 'everyday', '日常': 'everyday',
}
_STORY_SELECT_EN = (
    r'(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?'
    r'(?:choose|pick|select)\s+(?:the\s+(?:best\s+moments|highlights)|'
    r'a\s+few\s+(?:highlights|(?:of\s+the\s+)?best\s+moments))'
    r'(?:\s+from\s+(?:these|the|those|current)\s+results)?'
)
_STORY_SELECT_ZH = (
    r'(?:请)?(?:帮我)?'
    r'(?:从(?:这些|当前|刚才的)结果(?:里|中)?\s*[,，]?\s*)?'
    r'(?:挑选|挑|选出|选)(?:几个|几段|几张|一些)?(?:最好的|精彩的?|难忘的)瞬间'
)
# Speech transcripts often have no commas. Require each verb and its full
# object even when the only separator is a space (or no space in Chinese).
_STORY_JOIN_EN = r'(?<!\s)(?:\s*,\s*|\s+)(?:(?:and(?:\s+then)?|then)\s+)?'
_STORY_JOIN_ZH = r'(?<!\s)\s*(?:[,，、]\s*)?(?:(?:然后|并且|并|再)\s*)?'
_STORY_CLAUSES_EN = re.compile(
    rf'{_STORY_SELECT_EN}{_STORY_JOIN_EN}(?:prepare|make)\s+(?:an?\s+)?'
    r'(?P<template>birthday|trip|travel|growing[ -]up|everyday)\s+story[.!?]?', re.I)
_STORY_CLAUSES_ZH = re.compile(
    rf'{_STORY_SELECT_ZH}{_STORY_JOIN_ZH}(?:准备|做成|做)(?:一[个篇段])?'
    r'(?P<template>生日|旅行|旅途|成长|日常)故事[。！？.!?]?')
_STORY_REF_EN = re.compile(r'from\s+(?:these|the|those|current)\s+results\s*,?\s+', re.I)
_STORY_TRIP_EN = re.compile(
    r'(?:(?:please|can you|could you|would you)\s+)?(?:find|look\s+for|show\s+me)\s+(?:our|the)\s+'
    r'(?P<place>[^\W\d_]+(?:[ -][^\W\d_]+){0,5})\s+trip'
    r'(?:\s+(?P<media>photos(?:\s+and\s+videos)?|videos))?', re.I)
_STORY_TRIP_ZH = re.compile(
    r'(?:请)?(?:帮我)?(?:找|查找|搜索)(?:一下)?(?:我们的?)?(?:在)?'
    r'(?P<place>[\u3400-\u9fff]{1,24}?)(?:旅行|之旅)'
    r'(?:的(?P<media>照片(?:和视频)?|视频))?')


def split_story_plan(words):
    """Recognize only a complete, bilingual story-plan request surface."""
    surface = words.strip()
    if any(mark in surface for mark in '"“”‘’\'「」『』＂'):
        return None
    for clauses, join, reference in (
            (_STORY_CLAUSES_EN, _STORY_JOIN_EN, _STORY_REF_EN),
            (_STORY_CLAUSES_ZH, _STORY_JOIN_ZH, None)):
        followup = reference.sub('', surface, count=1) if reference and reference.match(surface) else surface
        if match := clauses.fullmatch(followup):
            return StoryPlanRequest(_STORY_TEMPLATES[match['template'].casefold()])
        if match := re.fullmatch(rf'(?P<search>.+?){join}{clauses.pattern}', surface, flags=clauses.flags):
            search = match['search'].strip()
            if _SEARCH_OPEN.match(search):
                return StoryPlanRequest(_STORY_TEMPLATES[match['template'].casefold()], search)
    return None


def story_trip_search(search):
    """Extract the literal place and media types of a whole named-trip clause."""
    match = _STORY_TRIP_EN.fullmatch(search) or _STORY_TRIP_ZH.fullmatch(search)
    if match is None:
        return None
    media = match['media']
    if media and media.casefold() in ('videos', '视频'):
        return match['place'], ['video']
    if media and media.casefold() in ('photos', '照片'):
        return match['place'], ['image']
    return match['place'], ['image', 'video']


_QUOTE = re.compile(r'[“"]([^“”"]+)[”"]')
_MONTHS = {
    name.casefold(): number for number, names in enumerate((
        ('january', 'jan'), ('february', 'feb'), ('march', 'mar'),
        ('april', 'apr'), ('may',), ('june', 'jun'), ('july', 'jul'),
        ('august', 'aug'), ('september', 'sep', 'sept'),
        ('october', 'oct'), ('november', 'nov'), ('december', 'dec'),
    ), 1) for name in names
}
_MONTH_PATTERN = '|'.join(sorted(_MONTHS, key=len, reverse=True))
_ZH_MONTHS = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6,
              '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12}
_ZH_DIGITS = '〇一二三四五六七八九'
# A dictation engine may insert a space before a unit or after it. Match
# that space in place so quoted text and reviewed labels keep their offsets.
_ZH_MONTH_NAME = r'十一|十二|十|[一二三四五六七八九]'
_ZH_MONTH_VALUE = r'\d{1,2}|' + _ZH_MONTH_NAME
_MONTH_PART_ZH = r'(?:第[一二三四1234]周|最后一周|[上中下]旬|[上下]半月|最后[七7]天)'
_MONTH_PART_EN = r'(?:(?:first|second|third|fourth)\s+week|(?:first|final)\s+(?:seven|7)\s+days)'
_PART_WITH_SCOPE = r'(?:last\s+(?:week|(?:seven|7)\s+days)|(?:first|second)\s+half)(?=\s+of\s+)'
_YEAR_FOR_PART_ZH = r'(?:(?:19|20)\d{2}[ \t]*年|去年|今年)'
_NAMED_PERIOD_PART = re.compile(
    rf'(?<![0-9一二三四五六七八九十])(?:(?P<year_month_zh>{_YEAR_FOR_PART_ZH})\s*)?'
    rf'(?P<month_zh>{_ZH_MONTH_VALUE})\s*月份?\s*的?\s*(?P<part_zh>{_MONTH_PART_ZH})'
    rf'|(?<!\d)(?P<year_half_zh>{_YEAR_FOR_PART_ZH})\s*(?P<year_zh>[上下]半年)'
    rf'|(?a:\b)(?:the\s+)?(?:(?P<part_en>{_MONTH_PART_EN}|{_PART_WITH_SCOPE})\s+of\s+'
    rf'(?P<month_en>{_MONTH_PATTERN})(?:\s+(?P<year_month_en>(?:19|20)\d{{2}}))?'
    rf'|(?P<year_en>first|second)\s+half\s+of\s+(?P<year_half_en>(?:19|20)\d{{2}}))(?a:\b)', re.I)
_ZH_RELATIVE_MONTH = r'1[0-2]|0?[1-9]|' + _ZH_MONTH_NAME
_DISTANCE_ZH = r'1[0-2]|[1-9]|[两兩]|' + _ZH_MONTH_NAME
_DISTANCE_WORDS = 'one two three four five six seven eight nine ten eleven twelve'.split()
_DISTANCES = {**_ZH_MONTHS, '两': 2, '兩': 2,
              **{word: n for n, word in enumerate(_DISTANCE_WORDS, 1)}}


def _distance_en(unit):
    plural = '|'.join(_DISTANCE_WORDS[1:])
    return rf'(?a:(?:one|1)\s+{unit}|(?:{plural}|1[0-2]|[2-9])\s+{unit}s)'


def _distance_count(value):
    number = value.split()[0].casefold()
    return int(number) if number.isdecimal() else _DISTANCES[number]


_COUNTED_AGO = re.compile(
    rf'(?a:\b)(?:(?P<months>{_distance_en("month")})|(?P<days>{_distance_en("day")}))\s+ago(?a:\b)'
    rf'|(?<![0-9零〇一二两兩三四五六七八九十百千万])(?P<count>{_DISTANCE_ZH})\s*'
    r'(?:(?P<month_zh>[个個]\s*月)|天)\s*前', re.I)
_ZH_EXACT_DAY = (
    r'(?:(?:(?P<year>(?:19|20)\d{2})[ \t]*年|(?P<relative_year>去年|今年))\s*)?'
    rf'(?P<month>{_ZH_MONTH_VALUE})[ \t]*月(?:份)?\s*'
    r'(?P<day>\d{1,2}|[二三]?十[一二三四五六七八九]?|[一二三四五六七八九])[ \t]*[日号號]'
)
_ZH_RANGE_START = r'(?:从\s*)?(?<!\d)(?P<y1>(?:19|20)\d{2})[ \t]*年[ \t]*(?P<m1>\d{1,2})[ \t]*月'
_ZH_RANGE_END_YEAR = r'(?P<y2>(?:19|20)\d{2})[ \t]*年[ \t]*'
_ZH_RANGE_END_MONTH = r'(?P<m2>\d{1,2})[ \t]*月'
_ZH_RANGE_JOIN = r'\s*(?:到|至)\s*'
# Scope English word boundaries to ASCII: Python's Unicode word boundary
# treats Han and Latin letters as one word ("videos的", "找September").
# Only boundary assertions use ASCII mode; the surrounding query, labels and
# quoted literals retain Unicode handling and their original text.
_MEDIA = (
    ('video', re.compile(r'影片|视频|(?a:\b)(?:videos?|movies?)(?a:\b)', re.I)),
    ('image', re.compile(r'照片|图片|相片|(?a:\b)(?:photos?|photographs?|pictures?|images?)(?a:\b)', re.I)),
)
_ZH_SEARCH_GREETING = r'(?:(?:你好|您好)[\s,，。!！]+)?'
# A spoken indefinite article immediately before a photo noun.
_ZH_SINGLE_PHOTO_ARTICLE = re.compile(
    r'(?<![0-9零〇一二三四五六七八九十百千万两])(?:一|1)\s*张\s*(?=照片|图片|相片)')
_MEDIA_ONLY_EN = r'(?:videos?|movies?|photos?|photographs?|pictures?|images?)'
_MEDIA_ASK_EN = r'(?:(?:do\s+(?:we|you)\s+have|are\s+there)\s+(?:any\s+)?|any\s+)'
_MEDIA_ASK_ZH = r'(?:还|也)?有(?:没有)?'
_MEDIA_ZH = r'(?:照片|图片|相片|视频|影片)'
# “All” can quantify a media noun. It cannot clear a filter, stand in
# for a person, or disappear from a caption or a reviewed name.
_ALL_EN = r'all\s+(?:(?:of\s+)?the\s+)?'
_ALL_ZH = r'(?:全部|所有)的?\s*'
_PLURAL_MEDIA = r'(?:photos|photographs|pictures|images|videos|movies)'
_ALL_MEDIA = re.compile(
    rf'(?a:\b){_ALL_EN}(?={_PLURAL_MEDIA}(?a:\b))|'
    rf'{_ALL_ZH}(?=(?:(?:19|20)\d{{2}}年(?:(?:{_ZH_MONTH_VALUE})月)?的?)?{_MEDIA_ZH})', re.I)
_BARE_ALL_MEDIA = re.compile(
    rf'(?:{_ALL_EN}{_PLURAL_MEDIA}(?:\s+and\s+{_PLURAL_MEDIA})?'
    rf'(?:\s+(?:in|from|during)\s+(?P<en>.+))?|'
    rf'(?P<zh>.*?){_ALL_ZH}{_MEDIA_ZH}(?:\s*[和与及]\s*{_MEDIA_ZH})?(?:呢)?)', re.I)
# A question naming only a month can continue an existing search. Keep its
# month and media spans intact for date validation and reviewed-name checks.
_MONTH_MEDIA_QUESTION = re.compile(
    rf'(?:(?:{_MEDIA_ASK_EN}|(?:can|could|may)\s+(?:we|i)\s+see\s+(?:the\s+)?)'
    rf'(?P<en>{_MEDIA_ONLY_EN}\s+(?:from|in)\s+(?:{_MONTH_PATTERN})(?:\s+(?P<year>(?:19|20)\d{{2}}))?)'
    rf'|(?P<ask>(?:那\s*)?{_MEDIA_ASK_ZH}\s*)?'
    rf'(?P<zh>(?:(?P<zh_year>(?:19|20)\d{{2}})\s*年\s*)?'
    rf'(?P<month>\d{{1,2}}|[{_ZH_DIGITS}十零]{{1,3}})\s*月份?\s*的?\s*{_MEDIA_ZH})'
    r'(?(ask)(?:吗|呢)?|有吗))[\s。.!！?？]*', re.I)
_PERSONAL_MEDIA = re.compile(
    rf'(?a:\b)(?P<en>my|our)\s+{_MEDIA_ONLY_EN}(?a:\b)|(?P<zh>我(?:们)?的)\s*(?:{_ALL_ZH})?{_MEDIA_ZH}', re.I)
_NARROW_REFINEMENT_OPEN = (
    r'(?:(?:please|(?:can|could|would)\s+(?:you|we))\s+)?'
    r'narrow\s+(?:it|the\s+(?:search|results))\s+to\s+(?:the\s+)?'
)
_ZH_ONLY_REFINEMENT_OPEN = (
    r'(?:小贾[\s,，。!！]+)?(?:那么?\s*[,，]?\s*)?'
    r'(?:(?:请|麻烦|能不能|可以)(?:你)?\s*)?只看'
)
_MEDIA_ONLY_REFINEMENT = re.compile(
    rf'^(?:'
    rf'refine(?a:\b)\s+(?:(?:my|the)(?a:\b)\s+)?last(?a:\b)\s+search(?a:\b)\s+'
    rf'to(?a:\b)\s+(?:show(?a:\b)\s+)?(?P<full>{_MEDIA_ONLY_EN})\s+only(?a:\b)|'
    rf'(?:(?:and\s+)?(?:only|just)(?a:\b)\s+|{_NARROW_REFINEMENT_OPEN})(?P<prefix>{_MEDIA_ONLY_EN})|'
    rf'(?P<suffix>{_MEDIA_ONLY_EN})\s+only(?a:\b)|'
    rf'(?:那就\s*)?只看(?P<chinese>视频|影片|照片|图片|相片)'
    rf')[。.!！?？]*$', re.I)
_HAVE_OPEN = rf'do\s+we\s+have(?:\s+any(?=\s+{_MEDIA_ONLY_EN}(?a:\b)))?'
_SEARCH_OPEN = re.compile(
    # A name on its own is never a command. Mask a greeting only alongside
    # a search verb, with the same label collision check as other syntax.
    r'^(?:(?:小贾|(?:hey\s+)?jude)\s*[,，。!！:：]\s*)?(?:'
    # Route "the photos where ..." through the closed planner while keeping
    # the stated media type as a hard filter.
    r'(?:(?:the\s+)?(?:photos?|videos?|pictures?|images?)\s+where(?a:\b))|'
    r'(?:(?:please\s+)?(?:i(?:\s+am|[\x27’]m)\s+looking\s+for|'
    rf'{_HAVE_OPEN}|can\s+you\s+pull\s+up|look\s+for|'
    r'(?:(?:can|could|may)\s+(?:we|i)|i\s+want\s+to|'
    r'i(?:\s+would|[\x27’]d)\s+like\s+to|let[\x27’]s)\s+see)(?a:\b))|'
    rf'(?:{_ZH_SEARCH_GREETING}(?:(?:请|麻烦)(?:你)?\s*)?'
    r'(?:(?:帮我|替我|我想|我要|给我|帮忙|帮我忙|能不能|可以)(?:你)?\s*)?'
    r'(?:(?:找一找|搜一搜|查找|搜索|找找|查查|找|查|搜|看看|看)|给我(?:看看|看)|显示)(?:一下)?|'
    r'(?:(?:please|can you|could you|would you)\s+)?(?:find|search|show)(?a:\b)'
    r'(?:\s+(?:me|for)(?a:\b))?)|'
    r'(?:(?:请)?(?:我想看看|我想看|我想找|想找|想看|还有没有|有没有))'
    r')', re.I)
_ABOUT_OPEN = r'(?:what|how)\s+about(?a:\b)'
_REFINE_OPEN = re.compile(
    rf'^(?:{_NARROW_REFINEMENT_OPEN}|{_ZH_ONLY_REFINEMENT_OPEN}|只要|筛选|再找|再看看|再看|缩小|换成|改成|那么|那|'
    rf'refine(?a:\b)|only(?a:\b)|filter(?a:\b)|just(?a:\b)|{_ABOUT_OPEN}|same but(?a:\b)|make it(?a:\b))', re.I)
_KEEP_PEOPLE_DIRECTIVE = re.compile(
    r'(?:不要(?:改变|更改|变更)|保留)人物(?:条件|筛选)|'
    r'(?<![a-z0-9_])keep\s+(?:(?:the\s+)?same\s+|the\s+)?'
    r'(?:person|people)\s+filter(?![a-z0-9_])', re.I)
_CONNECTORS = re.compile(r'(?a:\b)(and|or|both|together|with)(?a:\b)|和|跟|与|及|或者|或|一起|同时', re.I)
_CONNECTORS_WITHOUT_NAMED_JOIN = re.compile(
    r'(?a:\b)(and|or|both|together)(?a:\b)|和|与|及|或者|或|一起|同时', re.I)
_CONTENT_INTRO = re.compile(
    r'包含|含有|關於|关于|内容|內容|(?a:\b)(?:containing|contains|about|with the words)(?a:\b)', re.I)
_CONTENT_ACTION = re.compile(
    r'(?:^|[\s,，;；。.!！?？]|(?a:\b)(?:and|then|also)\s+)'
    r'(?:(?:please|kindly|(?:can|could|would)\s+you)\s+){0,2}'
    r'(?:open|show|share|delete|remove|play|edit|save|send|find|search)(?a:\b)|'
    r'(?:^|[\s,，;；。.!！?？]|(?:然后|接着|并且|并|再)\s*)'
    r'(?:(?:请|麻烦你?|帮我|替我|给我|能不能|能否|可以|帮忙)\s*){0,2}'
    r'(?:打开|展示|分享|删除|移除|播放|编辑|保存|发送|查找|搜索)', re.I)

_CONTENT_MEDIA_TAIL = re.compile(
    r'(?:(?:\s+of)?\s+|\s*的\s*)(?P<media>videos?|movies?|photos?|photographs?|pictures?|images?|影片|视频|照片|图片|相片)\s*$', re.I)
_THIS_WEEKEND = r'(?:(?a:\b)this\s+weekend(?a:\b)|本周末|这周末|这个周末|本週末|這週末|這個週末)'
_LAST_WEEKEND = r'(?:(?a:\b)last\s+weekend(?a:\b)|上周末|上个周末|上週末|上個週末)'
_DAY_BEFORE_YESTERDAY = r'(?:(?a:\b)(?:the\s+)?day\s+before\s+yesterday(?a:\b)|(?<!大)前天)'
_DATE_ONLY_WORD = re.compile(
    rf'^(?:today|yesterday|{_DAY_BEFORE_YESTERDAY}|this\s+week|last\s+week|{_THIS_WEEKEND}|{_LAST_WEEKEND}|'
    r'this\s+month|last\s+month|'
    r'this\s+year|last\s+year|今天|昨天|本周|这周|上周|本月|这个月|這個月|上个月|上個月|今年|去年)$', re.I)
_DATE_ONLY_SHAPE = re.compile(
    rf'^(?:(?:19|20)\d{{2}}(?:(?:[ \t]*年)?|[-/.](?:\d{{1,2}}(?:[-/.]\d{{1,2}})?))'
    rf'|(?:19|20)\d{{2}}年\d{{1,2}}(?:月(?:份)?)?(?:\d{{1,2}}日?)?'
    rf'|(?:(?:19|20)\d{{2}}[ \t]*年[ \t]*)?(?:{_ZH_MONTH_VALUE})[ \t]*月(?:份)?'
    rf'|(?:去年|今年)[ \t]*(?:(?:{_ZH_RELATIVE_MONTH})[ \t]*月(?:份)?|(?:{_MONTH_PATTERN}))'
    rf'|{_ZH_EXACT_DAY}'
    rf'|(?:{_MONTH_PATTERN})(?:\s+\d{{1,2}}(?:st|nd|rd|th)?(?:[,]?\s+(?:19|20)\d{{2}})?|\s+(?:19|20)\d{{2}})?'
    rf'|\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{_MONTH_PATTERN})(?:[,]?\s+(?:19|20)\d{{2}})?)$', re.I)
_BARE_MEDIA = re.compile(r'^(?:照片|图片|相片|视频|影片|photos?|photographs?|pictures?|images?|videos?|movies?)(?:呢)?$', re.I)
_DATE_MEDIA = re.compile(
    rf'^(?P<date>.+?)\s*(?:的\s*)?(?:照片|图片|相片|视频|影片|photos?|photographs?|pictures?|images?|videos?|movies?)(?:呢)?$', re.I)

# Deliberately closed vocabulary: these are the same bounded scene concepts
# supported by the existing turn planner, with a short bilingual extension.
_SCENES = {
    '海边': ('在海边玩', '在海边'), '海滩': ('在海滩玩', '在海滩'),
    '沙滩': ('在沙滩玩', '在沙滩'), '河边': ('在河边玩', '在河边'),
    '湖边': ('在湖边玩', '在湖边'), '公园': ('在公园玩', '在公园'),
    '草地': ('在草地玩', '在草地'), '山上': ('在山上玩', '在山上'),
    'beach': ('at the beach', 'on the beach', 'beach'),
    'seaside': ('at the seaside', 'by the sea', 'seaside'),
    'river': ('by the river', 'riverside'), 'lake': ('by the lake', 'lakeside'),
    'park': ('in the park', 'at the park'), 'grass': ('on the grass', 'in the grass'),
    'mountain': ('on the mountain', 'in the mountains'),
}


def _clarify(reason, filters=None):
    return QueryPlan(1, 'clarification', dict(filters or {}), reason)


def _mask_about_opener(words):
    """Hide only the initial question stem. Preserve every later caption cue and offset."""
    return re.sub(r'^\s*' + _ABOUT_OPEN, lambda match: ' ' * len(match.group()), words,
                  count=1, flags=re.I)


def _media_only_refinement(words):
    """Mask only a closed, media-only exclusivity refinement phrase."""
    value = words.strip()
    match = _MEDIA_ONLY_REFINEMENT.fullmatch(value)
    if match is None:
        return None
    group = next(name for name in ('full', 'prefix', 'suffix', 'chinese')
                 if match.group(name) is not None)
    start, end = match.span(group)
    return ' ' * start + value[start:end] + ' ' * (len(value) - end)


def _media_quantifier(surface):
    """Return one noun modifier in the folded syntax before any content cue."""
    match = _ALL_MEDIA.search(surface)
    if match:
        cue = _CONTENT_INTRO.search(surface)
        if not cue or match.start() < cue.start():
            return match.span()
    return None


def _bare_all_mode(value):
    """Explicit years start a new search. A short reply keeps the active scope."""
    if len(value) > 1024 or not (match := _BARE_ALL_MEDIA.fullmatch(value.rstrip(' \t。.!！?？'))):
        return None
    if not match['en'] and not match['zh']:
        return 'media_question'
    date_words = match['en'].strip() if match['en'] else match['zh'].strip().removesuffix('的').strip()
    if _DATE_ONLY_SHAPE.fullmatch(date_words) or _DATE_ONLY_WORD.fullmatch(date_words):
        return 'search' if re.search(r'(?:19|20)\d{2}', date_words) else 'media_question'
    return None


def _mask_media_join(syntax, residue, labels, *, dated, refine):
    """Consume a single media conjunction without changing the people relation."""
    # Inspect the original words. An intervening date, quote, label or a
    # trailing excluded type must never disappear into the conjunction.
    # One opaque character keeps the width of the space used for each quote.
    original = d.fold(_QUOTE.sub('\ufffc', syntax.lstrip()))
    opener = _SEARCH_OPEN.match(original)
    if len(original) != len(residue) or ((refine or not opener) and not _bare_all_mode(original)):
        return None
    spans = sorted(match.span() for _, pattern in _MEDIA for match in pattern.finditer(original))
    if len(spans) != 2:
        return None
    (start, left), (right, end) = spans
    if not re.fullmatch(r'\s+and\s+|\s*[和与及]\s*', original[left:right]):
        return None
    if opener and original[opener.end():start].strip() == 'both':
        start = opener.end()
    # Dictated dates often end in “2032年拍的照片和视频”.
    elif dated and (taken := re.search(r'(?<=[年月日号天])\s*拍(?:摄)?的\s*$', original[:start])):
        start = taken.start()
    masked = original[:start] + ' ' * (end - start) + original[end:]
    if _consumed_label(original, masked, labels):
        return None
    return residue[:start] + ' ' * (end - start) + residue[end:]


def query_mode(words):
    """Classify only explicit search/refine openings and closed bare followups."""
    if type(words) is not str or not words.strip():
        return None
    value = d.fold(words.strip())
    if _MEDIA_ONLY_REFINEMENT.fullmatch(value):
        return 'refine'
    if question := _MONTH_MEDIA_QUESTION.fullmatch(value):
        return 'search' if question['year'] or question['zh_year'] else 'media_question'
    if _SEARCH_OPEN.match(value):
        return 'search'
    if _REFINE_OPEN.match(value):
        return 'refine'
    if mode := _bare_all_mode(value):
        return mode
    value = re.sub(r'[。！？.!?]+$', '', value).strip()
    value = re.sub(r'^(?:请|please)\s*', '', value)
    value = re.sub(r'(?:呢|嗎|吗)$', '', value).strip()
    if _KEEP_PEOPLE_DIRECTIVE.fullmatch(value):
        return 'refine'
    if _DATE_ONLY_WORD.fullmatch(value) or _COUNTED_AGO.fullmatch(value) or _BARE_MEDIA.fullmatch(value):
        return 'refine'
    if _DATE_ONLY_SHAPE.fullmatch(value) or _NAMED_PERIOD_PART.fullmatch(value):
        return 'refine'
    # A complete explicit range is also a closed follow-up. A fixed civil
    # date suffices here because supported range endpoints are explicit.
    if len(value) <= 1024 and re.search(r'(?a:\b)(?:to|through|between)(?a:\b)|到|至|[-–—]', value):
        ranges, residue, error = _extract_dates(value, date(2000, 1, 1))
        if ranges and not error and not residue.strip():
            return 'refine'
    media = _DATE_MEDIA.fullmatch(value)
    if media:
        date_words = media.group('date')
        if _DATE_ONLY_WORD.fullmatch(date_words) or _DATE_ONLY_SHAPE.fullmatch(date_words):
            return 'refine'
        if len(date_words) <= 1024:
            ranges, residue, error = _extract_dates(date_words, date(2000, 1, 1))
            if ranges and not error and not residue.strip():
                return 'refine'
    return None


def _month_bounds(year, month):
    return date(year, month, 1), date(year, month, monthrange(year, month)[1])


def _calendar_part(match, year, month=None):
    """Compute a named or context-bound part of a capture month or year."""
    if half := match['year_zh'] or match['year_en']:
        if half.casefold() in ('上半年', 'first'):
            return date(year, 1, 1), date(year, 6, 30)
        return date(year, 7, 1), date(year, 12, 31)
    if name := match['month_en']:
        month = _MONTHS[name.casefold()]
    elif value := match['month_zh']:
        month = int(value) if value.isdecimal() else _ZH_MONTHS[value]
    first, last = _month_bounds(year, month)
    part = ' '.join((match['part_zh'] or match['part_en']).casefold().split())
    if part in ('最后一周', '最后七天', '最后7天', 'last week', 'last seven days',
                'last 7 days', 'final seven days', 'final 7 days'):
        return last - timedelta(days=6), last
    # Week numbers count seven-day blocks from day one, irrespective of weekday.
    for index, names in enumerate((('第一周', '第1周', 'first week', 'first seven days', 'first 7 days'),
                                   ('第二周', '第2周', 'second week'),
                                   ('第三周', '第3周', 'third week'),
                                   ('第四周', '第4周', 'fourth week'))):
        if part in names:
            day = first + timedelta(days=index * 7)
            return day, day + timedelta(days=6)
    lo, hi = {'上旬': (1, 10), '中旬': (11, 20), '下旬': (21, last.day),
              '上半月': (1, 15), '下半月': (16, last.day),
              'first half': (1, 15), 'second half': (16, last.day)}[part]
    return first.replace(day=lo), first.replace(day=hi)


def _shift_month(anchor, months):
    years, month = divmod(anchor.month - 1 + months, 12)
    return _month_bounds(anchor.year + years, month + 1)


def _date_range(start, end):
    return {'from': start.isoformat(), 'to': end.isoformat()}


def _chinese_day(value):
    if value.isdecimal():
        return int(value)
    tens, ten, ones = value.partition('十')
    if ten:
        return 10 * _ZH_DIGITS.index(tens or '一') + _ZH_DIGITS.index(ones or '〇')
    return _ZH_DIGITS.index(value)


def _extract_dates(text, today, *, month_year=None, counted_ago=True):
    """Return (ranges, residue, error); every date-like span is consumed whole."""
    # Yearless months and days inherit context. Explicit/relative dates keep
    # their calendar meaning. Zero marks an active date without one clear year.
    month_year = today.year if month_year is None else month_year
    spans = []
    candidates = []

    def add(match, start, end):
        spans.append(match.span())
        candidates.append((start, end))

    def overlaps(match):
        return any(a < match.end() and match.start() < b for a, b in spans)

    def month_bounds(year, month):
        if not 1 <= month <= 12:
            raise ValueError('invalid month')
        return _month_bounds(year, month)

    # Consume supported ranges before individual dates, so both endpoints
    # become one inclusive interval. Omitted years inherit only from an
    # explicit adjacent endpoint in the documented shortened forms.
    range_specs = (
        (re.compile(r'(?a:\b)from\s+(?P<a>(?:19|20)\d{2}-\d{2}-\d{2})\s+to\s+(?P<b>(?:19|20)\d{2}-\d{2}-\d{2})(?a:\b)', re.I), 'iso'),
        (re.compile(r'(?<![0-9a-z_])(?P<a>(?:19|20)\d{2}-\d{2}-\d{2})\s*(?:to|through|至|到|[-–—])\s*(?P<b>(?:19|20)\d{2}-\d{2}-\d{2})(?!\d)', re.I), 'iso'),
        (re.compile(r'(?a:\b)from\s+(?P<m1>' + _MONTH_PATTERN + r')\s+to\s+(?P<m2>' + _MONTH_PATTERN + r')\s+(?P<y2>(?:19|20)\d{2})(?a:\b)', re.I), 'english_shared'),
        (re.compile(r'(?a:\b)from\s+(?P<m1>' + _MONTH_PATTERN + r')\s+(?P<y1>(?:19|20)\d{2})\s+to\s+(?P<m2>' + _MONTH_PATTERN + r')\s+(?P<y2>(?:19|20)\d{2})(?a:\b)', re.I), 'english'),
        (re.compile(r'(?a:\b)between\s+(?P<m1>' + _MONTH_PATTERN + r')\s+(?P<y1>(?:19|20)\d{2})\s+and\s+(?P<m2>' + _MONTH_PATTERN + r')\s+(?P<y2>(?:19|20)\d{2})(?a:\b)', re.I), 'english'),
        (re.compile(_ZH_RANGE_START + r'[ \t]*(?P<d1>\d{1,2})(?:[ \t]*日)?' + _ZH_RANGE_JOIN
                    + _ZH_RANGE_END_YEAR + _ZH_RANGE_END_MONTH
                    + r'[ \t]*(?P<d2>\d{1,2})(?:[ \t]*日)?(?!\d)'), 'numeric_days'),
        (re.compile(_ZH_RANGE_START + _ZH_RANGE_JOIN + _ZH_RANGE_END_YEAR
                    + _ZH_RANGE_END_MONTH + r'(?!\d)'), 'numeric_months'),
        (re.compile(_ZH_RANGE_START + _ZH_RANGE_JOIN + _ZH_RANGE_END_MONTH + r'(?!\d)'), 'numeric_shared'),
        # Whole-year endpoints form one inclusive interval. Keep them after
        # the more precise ranges and refuse a partial month/day endpoint.
        (re.compile(r'(?a:\b)from\s+(?P<y1>(?:19|20)\d{2})年?\s+(?:to|through)\s+(?P<y2>(?:19|20)\d{2})年?(?![0-9a-z_]|[./-]\d|年|月|日)', re.I), 'years'),
        (re.compile(r'(?a:\b)between\s+(?P<y1>(?:19|20)\d{2})年?\s+and\s+(?P<y2>(?:19|20)\d{2})年?(?![0-9a-z_]|[./-]\d|年|月|日)', re.I), 'years'),
        (re.compile(r'(?:从\s*)?(?<![0-9a-z_./-])(?P<y1>(?:19|20)\d{2})年?\s*(?:到|至|[-–—]|(?a:\b)(?:to|through)(?a:\b))\s*(?P<y2>(?:19|20)\d{2})年?(?![0-9a-z_]|[./-]\d|年|月|日)', re.I), 'years'),
    )
    for pattern, kind in range_specs:
        for match in pattern.finditer(text):
            if overlaps(match):
                continue
            try:
                if kind == 'iso':
                    start, end = date.fromisoformat(match.group('a')), date.fromisoformat(match.group('b'))
                elif kind in ('english', 'english_shared'):
                    y1 = int(match.groupdict().get('y1') or match.group('y2'))
                    y2 = int(match.group('y2'))
                    start = month_bounds(y1, _MONTHS[match.group('m1').casefold()])[0]
                    end = month_bounds(y2, _MONTHS[match.group('m2').casefold()])[1]
                elif kind == 'numeric_days':
                    start = date(int(match.group('y1')), int(match.group('m1')), int(match.group('d1')))
                    end = date(int(match.group('y2')), int(match.group('m2')), int(match.group('d2')))
                elif kind == 'years':
                    start = date(int(match.group('y1')), 1, 1)
                    end = date(int(match.group('y2')), 12, 31)
                else:
                    y1 = int(match.group('y1'))
                    y2 = int(match.groupdict().get('y2') or y1)
                    start = month_bounds(y1, int(match.group('m1')))[0]
                    end = month_bounds(y2, int(match.group('m2')))[1]
            except (ValueError, OverflowError, KeyError):
                return [], text, 'invalid_date'
            if start > end:
                return [], text, 'invalid_date'
            add(match, start, end)

    # Do not let a truncated range fall through as one endpoint.
    for match in re.finditer(r'(?a:\b)(?:from|between)(?a:\b)|从', text, re.I):
        if overlaps(match):
            continue
        tail = text[match.start():]
        connector = r'(?a:\b)to(?a:\b)' if re.match(r'(?a:\b)from(?a:\b)', match.group(), re.I) else r'(?a:\b)and(?a:\b)' if re.match(r'(?a:\b)between(?a:\b)', match.group(), re.I) else r'到|至'
        if re.search(connector, tail, re.I) and re.search(r'(?:19|20)\d{2}|(?a:\b)(?:' + _MONTH_PATTERN + r')(?a:\b)|\d{1,2}月', tail, re.I):
            return [], text, 'invalid_date'

    # Consume the complete date before the ordinary month or relative week.
    for match in _NAMED_PERIOD_PART.finditer(text):
        if overlaps(match):
            continue
        explicit = match['year_month_zh'] or match['year_half_zh'] or match['year_month_en'] or match['year_half_en']
        if explicit in ('去年', '今年'):
            year = today.year - (explicit == '去年')
        else:
            year = int(explicit[:4]) if explicit else month_year
        if not year:
            return [], text, 'conflicting_dates'
        try:
            add(match, *_calendar_part(match, year))
        except (ValueError, OverflowError):
            return [], text, 'invalid_date'

    for match in re.finditer(rf'(?<!\d){_ZH_EXACT_DAY}', text):
        if overlaps(match):
            continue
        year = month_year
        if explicit_year := match.group('year'):
            year = int(explicit_year)
        elif relative_year := match.group('relative_year'):
            year = today.year - (relative_year == '去年')
        if not year:
            return [], text, 'conflicting_dates'
        raw_month = match.group('month')
        month = int(raw_month) if raw_month.isdecimal() else _ZH_MONTHS[raw_month]
        try:
            day = date(year, month, _chinese_day(match.group('day')))
        except (ValueError, OverflowError):
            return [], text, 'invalid_date'
        add(match, day, day)

    # ISO and Chinese numeric year/month/day forms. A date-shaped but invalid
    # calendar value is an error, never a partially consumed year/month.
    numeric = re.compile(
        r'(?<!\d)((?:19|20)\d{2})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?'
        r'|[ \t]*年[ \t]*(\d{1,2})(?:[ \t]*月(?:份)?)?(?:(\d{1,2})日?)?)(?!\d)')
    # Keep a dictated “1 张照片” out of optional numeric month/day slots.
    # Only probe the mask here. The residue still carries the original words
    # through the reviewed-label, negation and photo-article checks below.
    numeric_surface = _ZH_SINGLE_PHOTO_ARTICLE.sub(lambda m: ' ' * len(m.group()), text)
    for match in numeric.finditer(numeric_surface):
        if overlaps(match):
            continue
        year = int(match.group(1))
        month = int(match.group(2) or match.group(4) or 1)
        day_value = match.group(3) or match.group(5)
        try:
            if month < 1 or month > 12:
                return [], text, 'invalid_date'
            start, end = _month_bounds(year, month)
            if day_value is not None:
                day = date(year, month, int(day_value))
                start = end = day
        except (ValueError, OverflowError):
            return [], text, 'invalid_date'
        add(match, start, end)

    # Preserve the prior parser's Chinese year-only and Chinese numeral
    # year/month forms as complete spans (including forms such as 2032年九月).
    chinese_year_month = re.compile(rf'(?<!\d)((?:19|20)\d{{2}})[ \t]*年[ \t]*({_ZH_MONTH_NAME})[ \t]*月(?:份)?')
    for match in chinese_year_month.finditer(text):
        if overlaps(match):
            continue
        year, month = int(match.group(1)), _ZH_MONTHS[match.group(2)]
        add(match, *_month_bounds(year, month))
    year_only = re.compile(r'(?<!\d)((?:19|20)\d{2})[ \t]*年(?!\d)')
    for match in year_only.finditer(numeric_surface):
        if overlaps(match):
            continue
        year = int(match.group(1))
        add(match, date(year, 1, 1), date(year, 12, 31))

    bare_year = re.compile(r'(?<!\d)((?:19|20)\d{2})(?!\d)')
    for match in bare_year.finditer(text):
        if overlaps(match):
            continue
        before = text[max(0, match.start() - 32):match.start()]
        if re.search(r'(?:(?a:\b)(?:' + _MONTH_PATTERN + r')\s+(?:\d{1,2}(?:st|nd|rd|th)?[,]?\s+)?|(?a:\b)\d{1,2}(?:st|nd|rd|th)?\s+(?:' + _MONTH_PATTERN + r')[,]?\s+)$', before, re.I):
            continue
        year = int(match.group(1))
        add(match, date(year, 1, 1), date(year, 12, 31))

    # English month names: March 5, 2032; March 2032; 5 March 2032.
    english_date = re.compile(
        rf'(?a:\b)(?:(?P<month1>(?:{_MONTH_PATTERN}))\s+(?:(?P<day1>\d{{1,2}})(?:st|nd|rd|th)?[,]?\s+)?(?P<year1>(?:19|20)\d{{2}})|'
        rf'(?P<day2>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<month2>(?:{_MONTH_PATTERN}))[,]?\s+(?P<year2>(?:19|20)\d{{2}}))(?a:\b)', re.I)
    for match in english_date.finditer(text):
        if overlaps(match):
            continue
        month = _MONTHS[(match.group('month1') or match.group('month2')).casefold()]
        year = int(match.group('year1') or match.group('year2'))
        raw_day = match.group('day1') or match.group('day2')
        try:
            start, end = _month_bounds(year, month)
            if raw_day:
                start = end = date(year, month, int(raw_day))
        except (ValueError, OverflowError):
            return [], text, 'invalid_date'
        add(match, start, end)

    english_day_month = re.compile(
        rf'(?a:\b)(?:(?P<month1>(?:{_MONTH_PATTERN}))\s+(?P<day1>\d{{1,2}})(?:st|nd|rd|th)?|'
        rf'(?P<day2>\d{{1,2}})(?:st|nd|rd|th)?\s+(?P<month2>(?:{_MONTH_PATTERN})))(?a:\b)', re.I)
    for match in english_day_month.finditer(text):
        if overlaps(match):
            continue
        month = _MONTHS[(match.group('month1') or match.group('month2')).casefold()]
        raw_day = match.group('day1') or match.group('day2')
        if not month_year:
            return [], text, 'conflicting_dates'
        try:
            day = date(month_year, month, int(raw_day))
        except (ValueError, OverflowError):
            return [], text, 'invalid_date'
        add(match, day, day)

    relative_month = re.compile(
        rf'(?:(?P<year_zh>去年|今年)[ \t]*|'
        rf'(?P<year_en>(?a:\b(?:last|this)[ \t]+year\b))[ \t]*|'
        rf'(?a:\blast\b)[ \t]+)'
        rf'(?:(?P<month_num>{_ZH_RELATIVE_MONTH})[ \t]*月(?:份)?|'
        rf'(?P<month_name>(?:{_MONTH_PATTERN}))(?a:\b))', re.I)
    for match in relative_month.finditer(text):
        if overlaps(match):
            continue
        relative_year = match.group('year_zh') or match.group('year_en') or 'last'
        year = today.year - (1 if relative_year.casefold().split()[0] in {'去年', 'last'} else 0)
        raw_month = match.group('month_num')
        month = (_ZH_MONTHS.get(raw_month, int(raw_month) if raw_month and raw_month.isdecimal() else None)
                 if raw_month else _MONTHS[match.group('month_name').casefold()])
        if month is None or not 1 <= month <= 12:
            return [], text, 'invalid_date'
        add(match, *_month_bounds(year, month))

    # Bare months use the conversation year, or this year for a fresh search.
    month_only = re.compile(rf'(?a:\b)(?P<month>(?:{_MONTH_PATTERN}))(?a:\b)', re.I)
    for match in month_only.finditer(text):
        if overlaps(match):
            continue
        month = _MONTHS[match.group('month').casefold()]
        if not month_year:
            return [], text, 'conflicting_dates'
        start, end = _month_bounds(month_year, month)
        add(match, start, end)

    chinese_month = re.compile(rf'(?<!\d)({_ZH_MONTH_NAME})[ \t]*月(?:份)?')
    for match in chinese_month.finditer(text):
        if overlaps(match):
            continue
        # Leave the whole relative expression for the dialogue planner, even
        # when an extra clause prevents it from resolving the direction.
        # Search openings like 查一下 have already been masked, so 查一下一月
        # still names January.
        if match.group(1) == '一':
            prefix = text[:match.start()].rstrip()
            if prefix.endswith(('上', '下')) or (prefix.endswith('同') and match.group(0).endswith('月份')):
                continue
        if not month_year:
            return [], text, 'conflicting_dates'
        add(match, *_month_bounds(month_year, _ZH_MONTHS[match.group(1)]))

    # Preserve numeric month-only forms (for example, "9月") and reject an
    # invalid month as a date condition instead of consuming only its suffix.
    numeric_month = re.compile(r'(?<!\d)(\d{1,2})[ \t]*月(?:份)?')
    for match in numeric_month.finditer(text):
        if overlaps(match):
            continue
        month = int(match.group(1))
        if not 1 <= month <= 12:
            return [], text, 'invalid_date'
        if not month_year:
            return [], text, 'conflicting_dates'
        add(match, *_month_bounds(month_year, month))

    if counted_ago:
        for match in _COUNTED_AGO.finditer(text):
            if overlaps(match):
                continue
            count = _distance_count(match['count'] or match['months'] or match['days'])
            try:
                if match['months'] or match['month_zh']:
                    add(match, *_shift_month(today, -count))
                else:
                    day = today - timedelta(days=count)
                    add(match, day, day)
            except (ValueError, OverflowError):
                return [], text, 'invalid_date'

    relatives = (
        (r'(?<![a-z0-9_])today(?![a-z0-9_])|今天', lambda: (today, today)),
        (_DAY_BEFORE_YESTERDAY, lambda: (today - timedelta(days=2),) * 2),
        (r'(?<![a-z0-9_])yesterday(?![a-z0-9_])|昨天', lambda: (today - timedelta(days=1), today - timedelta(days=1))),
        (_THIS_WEEKEND, lambda: _weekend(today)),
        (_LAST_WEEKEND, lambda: _weekend(today - timedelta(days=7))),
        (r'(?a:\b)this\s+week(?a:\b)|本周|这周', lambda: _week(today)),
        (r'(?a:\b)last\s+week(?a:\b)|上周', lambda: _week(today - timedelta(days=7))),
        (r'(?a:\b)this\s+month(?a:\b)|本月|这个月|這個月', lambda: _month_bounds(today.year, today.month)),
        (r'(?a:\b)last\s+month(?a:\b)|上个月|上個月', lambda: _previous_month(today)),
        (r'(?a:\b)this\s+year(?a:\b)|今年', lambda: (date(today.year, 1, 1), date(today.year, 12, 31))),
        (r'(?a:\b)last\s+year(?a:\b)|去年', lambda: (date(today.year - 1, 1, 1), date(today.year - 1, 12, 31))),
    )
    for pattern, bounds in relatives:
        for match in re.finditer(pattern, text, re.I):
            if overlaps(match):
                continue
            add(match, *bounds())

    # Flag orphan day/month syntax and invalid numeric month fragments. This
    # prevents invalid dates from falling through as otherwise successful text.
    if re.search(r'(?<!\d)20\d{2}年\d{1,2}月\d{1,2}日?', text):
        if not any(re.search(r'20\d{2}', text[a:b]) for a, b in spans):
            return [], text, 'invalid_date'
    for orphan in re.finditer(r'(?a:\b)\d{1,2}(?:st|nd|rd|th)?\s+(?:' + _MONTH_PATTERN + r')(?a:\b)', text, re.I):
        if not any(start <= orphan.start() and end >= orphan.end() for start, end in spans):
            return [], text, 'invalid_date'

    # A second distinct date constraint is ambiguous. Identical paraphrases can
    # safely collapse to one range.
    unique = list(dict.fromkeys(candidates))
    if len(unique) > 1:
        return [], text, 'conflicting_dates'
    residue = list(text)
    for start, end in spans:
        residue[start:end] = ' ' * (end - start)
    return unique, ''.join(residue), None


def _week(day):
    start = day - timedelta(days=day.weekday())
    return start, start + timedelta(days=6)


def _weekend(day):
    _, sunday = _week(day)
    return sunday - timedelta(days=1), sunday


def _previous_month(day):
    year, month = (day.year - 1, 12) if day.month == 1 else (day.year, day.month - 1)
    return _month_bounds(year, month)


def _command_end(value, labels):
    command = _SEARCH_OPEN.match(value) or _REFINE_OPEN.match(value)
    if not command:
        return 0
    end = command.end()
    # Keep 出 in a scene such as “找出海的照片”. Only extend 找/搜 when
    # a calendar year, a media noun or a reviewed name follows the verb.
    if command.group().endswith(('找', '搜')) and value.startswith('出', end):
        tail = value[end + 1:].lstrip()
        if (_ALL_MEDIA.match(tail) or re.match(rf'(?:19|20)\d{{2}}年|{_MEDIA_ZH}', tail)
                or any(len(name := d.fold(label.strip())) >= 2 and tail.startswith(name)
                       for label in labels)):
            return end + 1
    return end


def _strip_prefix(text, labels=()):
    # Keep offsets aligned for the reviewed-label collision check.
    value = re.sub(r'^\s+', lambda match: ' ' * len(match.group(0)), text)
    leading = len(value) - len(value.lstrip())
    prefix = value[:leading]
    value = value[leading:]
    natural_visual = re.match(
        r'(?:(?P<refine>only(?a:\b))\s+)?(?:(?P<article>the)\s+)?'
        r'(?P<media>photos?|videos?|pictures?|images?)\s+(?P<where>where)(?a:\b)',
        value, re.I)
    if natural_visual:
        # Mask the article and connector in place, preserving offsets and the
        # media noun for the ordinary hard-filter parser below.
        chars = list(value)
        spans = [natural_visual.span(name) for name in ('refine', 'article', 'where')
                 if natural_visual.group(name) is not None]
        for start, end in spans:
            chars[start:end] = ' ' * (end - start)
        return prefix + ''.join(chars)
    end = _command_end(value, labels)
    return prefix + ' ' * end + value[end:]


def _remove_occurrences(text, labels):
    result = text
    for label in sorted({label for label in labels if type(label) is str and label.strip()}, key=len, reverse=True):
        folded_label = d.fold(label.strip())
        if not folded_label:
            continue
        pattern = re.escape(folded_label)
        if re.fullmatch(r'[a-z0-9_ .-]+', folded_label):
            pattern = r'(?<![a-z0-9_])' + pattern + r'(?![a-z0-9_])'
        result = re.sub(pattern, lambda match: ' ' * len(match.group(0)), result, flags=re.I)
    return result


def _consumed_label(text, residue, labels):
    """A date/media keyword cannot silently double as a reviewed identity."""
    masked = _remove_occurrences(text, labels)
    return any(original != label_mask and original != condition_mask
               for original, label_mask, condition_mask in zip(text, masked, residue))


def _grammar_residue(text):
    """Remove only the same closed syntax words used by the query parser."""
    text = re.sub(r'(?a:\b)(?:the|a|an|of|in|on|at|by|from|during|taken|take|photographed|photo|photos|picture|pictures|image|images|please|me|for|and|or)(?a:\b)', ' ', text, flags=re.I)
    text = re.sub(r'请|麻烦|帮忙|帮我|替我|我想|能不能|可以|一下|的|那些|一些|里面|中|所拍|找|搜索|查找|查|搜|看看|看|显示|照片|图片|相片|视频|影片|有关|包含|关于|在|于|年|月|日|里|上|下|呢|吗|么|？|\?|！|!|。|\.|、|，|,|：|:|\s+', ' ', text, flags=re.I)
    return re.sub(r'\s+', ' ', text).strip()


def _entity_filters(entities):
    if type(entities) is not dict or type(entities.get('groups')) is not dict:
        return None, 'invalid_entities'
    if type(entities.get('ambiguous')) is not bool:
        return None, 'invalid_entities'
    if entities['ambiguous']:
        return None, 'ambiguous_entities'
    enabled = entities.get('enabled')
    if type(enabled) is not list or any(type(value) is not str for value in enabled):
        return None, 'invalid_entities'
    groups = entities['groups']
    normalized = {}
    for facet in ('people', 'tags', 'locations'):
        values = groups.get(facet, [])
        if type(values) is not list or len(values) > 20:
            return None, 'invalid_entities'
        selected = []
        for ident in values:
            if type(ident) is not str or re.fullmatch(r'[1-9][0-9]{0,18}', ident) is None or int(ident) > d.MAX_ID:
                return None, 'invalid_entities'
            if ident not in selected:
                selected.append(ident)
        normalized[facet] = selected
    labels = entities.get('labels', [])
    if type(labels) is not list or any(type(label) is not str for label in labels):
        return None, 'invalid_entities'
    return (normalized, labels, set(enabled)), None


def _valid_previous(filters):
    if type(filters) is not dict or set(filters) - {'people', 'date', 'media', 'tags', 'locations', 'text'}:
        return False
    if 'media' in filters:
        values = filters['media']
        if (type(values) is not list or not 1 <= len(values) <= 3 or
                any(type(value) is not str or value not in ('image', 'video', 'other') for value in values) or
                len(set(values)) != len(values)):
            return False
    if 'date' in filters:
        value = filters['date']
        if type(value) is not dict or set(value) != {'from', 'to'}:
            return False
        parsed = []
        for endpoint in (value['from'], value['to']):
            if endpoint is None:
                parsed.append(None)
                continue
            if type(endpoint) is not str or re.fullmatch(r'\d{4}-\d{2}-\d{2}', endpoint) is None:
                return False
            try:
                parsed.append(date.fromisoformat(endpoint))
            except ValueError:
                return False
        start, end = parsed
        if start is None and end is None:
            return False
        if start is not None and end is not None and start > end:
            return False
    if 'people' in filters:
        value = filters['people']
        if (type(value) is not dict or set(value) != {'ids', 'match'} or type(value['ids']) is not list
                or value['match'] not in ('any', 'all') or not 1 <= len(value['ids']) <= 20):
            return False
        if any(type(ident) is not str or re.fullmatch(r'[1-9][0-9]{0,18}', ident) is None or
               int(ident) > d.MAX_ID for ident in value['ids']):
            return False
        if len(set(value['ids'])) != len(value['ids']):
            return False
    if 'tags' in filters:
        value = filters['tags']
        if (type(value) is not dict or set(value) != {'ids', 'match'} or type(value['ids']) is not list
                or value['match'] not in ('any', 'all') or not 1 <= len(value['ids']) <= 20):
            return False
        if any(type(ident) is not str or re.fullmatch(r'[1-9][0-9]{0,18}', ident) is None or
               int(ident) > d.MAX_ID for ident in value['ids']):
            return False
        if len(set(value['ids'])) != len(value['ids']):
            return False
    if 'locations' in filters:
        values = filters['locations']
        if (type(values) is not list or not 1 <= len(values) <= 20 or
                any(type(value) is not str or re.fullmatch(r'[1-9][0-9]{0,18}', value) is None
                    or int(value) > d.MAX_ID for value in values) or len(set(values)) != len(values)):
            return False
    if 'text' in filters:
        value = filters['text']
        if type(value) is not str or not value.strip():
            return False
        try:
            if len(value.encode('utf-8', errors='strict')) > 512:
                return False
        except UnicodeError:
            return False
    return True


def plan_query(words, *, now: datetime, entities: dict,
               previous_filters: dict | None, refine: bool,
               date_reference: dict | None = None) -> QueryPlan:
    """Build a ready plan or a closed clarification from one v2 user query."""
    if type(words) is not str or not words.strip() or not isinstance(now, datetime) or type(refine) is not bool:
        return _clarify('invalid_query')
    try:
        if len(words.encode('utf-8', errors='strict')) > 1024:
            return _clarify('invalid_query')
    except UnicodeError:
        return _clarify('invalid_query')
    entity_data, reason = _entity_filters(entities)
    if reason:
        return _clarify(reason)
    groups, labels, enabled = entity_data
    if refine and previous_filters is None:
        return _clarify('refine_without_context')
    if previous_filters is not None and not _valid_previous(previous_filters):
        return _clarify('invalid_previous_filters')

    if date_reference is not None and not _valid_previous({'date': date_reference}):
        return _clarify('invalid_previous_filters')

    query = words.strip()
    quoted = list(_QUOTE.finditer(query))
    syntax = _mask_about_opener(query) if refine else query
    if syntax != query:
        if _consumed_label(d.fold(query), d.fold(syntax), labels):
            return _clarify('ambiguous_entities', previous_filters)
        if not syntax.strip(' \t\r\n。.！!?？,，'):
            return _clarify('missing_conditions', previous_filters)
    quote_removed = _QUOTE.sub(' ', syntax.lstrip())
    # Any remaining quote glyph means an unmatched quote; multiple literals
    # are deliberately clarified until a multi-literal contract exists.
    if any(mark in quote_removed for mark in '“”"') or len(quoted) > 1:
        return _clarify('ambiguous_quote', previous_filters if refine else None)
    literal = quoted[0].group(1) if quoted else None
    if literal is not None and not literal.strip():
        return _clarify('empty_literal', previous_filters if refine else None)
    if literal is not None and len(literal.encode('utf-8')) > 512:
        return _clarify('text_too_long', previous_filters if refine else None)

    # Interpret the directive only in the syntax surface. A quoted phrase or
    # the tail of an explicit content search must retain the user's wording.
    content_start = _CONTENT_INTRO.search(quote_removed)
    syntax_end = content_start.start() if content_start else len(quote_removed)
    directives = list(_KEEP_PEOPLE_DIRECTIVE.finditer(quote_removed, 0, syntax_end))
    if len(directives) > 1:
        return _clarify('unsupported_condition', previous_filters if refine else None)
    keep_people = bool(directives)
    if keep_people:
        start, end = directives[0].span()
        masked = quote_removed[:start] + ' ' * (end - start) + quote_removed[end:]
        if _consumed_label(quote_removed, masked, labels):
            return _clarify('ambiguous_entities', previous_filters if refine else None)
        previous_people = previous_filters.get('people') if previous_filters is not None else None
        if not refine or previous_people is None:
            return _clarify('people_reference_unavailable', previous_filters if refine else None)
        if groups['people'] and set(groups['people']) != set(previous_people['ids']):
            return _clarify('conflicting_people_reference', previous_filters)
        quote_removed = masked

    if not quoted:
        media_only_mask = _media_only_refinement(quote_removed)
        if media_only_mask is not None and not _consumed_label(quote_removed, media_only_mask, labels):
            # Keep this as a positive media-slot replacement only. Other
            # phrases retain the ordinary grammar and exclusion checks.
            quote_removed = media_only_mask

    # Bare "content" nouns remain legacy syntax (for example 不限内容).
    # They do not independently introduce a new unquoted literal.
    content_cues = [match for match in _CONTENT_INTRO.finditer(quote_removed)
                    if match.group(0) not in {'内容', '內容'}]
    content_tail = None
    if len(content_cues) == 1 and literal is None:
        content_tail = quote_removed[content_cues[0].end():].strip()
        content_tail = re.sub(r'^[\s,，;；:：]+', '', content_tail)
        content_tail = re.sub(r'[\s,，;；。.!！?？:：]+$', '', content_tail).strip()

    # Normalize once before any span-based parsing so all later offsets refer
    # to this same string. The quoted literal remains byte-for-byte as entered.
    outside = d.fold(quote_removed)
    # A quote gets an opaque marker of the same width as its parse-space.
    # Check before dates, captions and media are masked, so removing another
    # condition cannot turn unrelated words into “all photos”.
    surface = d.fold(_QUOTE.sub('\ufffc', syntax.lstrip())) if quoted or keep_people else outside
    if span := _media_quantifier(surface):
        start, end = span
        masked = outside[:start] + ' ' * (end - start) + outside[end:]
        if _consumed_label(outside, masked, labels):
            return _clarify('ambiguous_media_entity', previous_filters if refine else None)
        outside = masked
    # Content introducers are syntax, not content. Quoted words stay opaque.
    cue_residue = _CONTENT_INTRO.sub(lambda match: ' ' * len(match.group(0)), quote_removed)
    cue_labels = [d.fold(match.group(0)) for match in content_cues]
    if (content_cues and (_consumed_label(quote_removed, cue_residue, labels) or
            any(cue and cue in d.fold(label.strip()) for cue in cue_labels
                for label in labels if label.strip()))):
        return _clarify('ambiguous_entities', previous_filters if refine else None)
    outside = _CONTENT_INTRO.sub(lambda match: ' ' * len(match.group(0)), outside)
    prefixed = outside
    if question := _MONTH_MEDIA_QUESTION.fullmatch(outside, len(outside) - len(outside.lstrip())):
        # Reject the whole malformed month instead of reading 十三月 as 三月.
        month = question['month']
        if month and not month.isdecimal() and month not in _ZH_MONTHS:
            return _clarify('invalid_date', previous_filters if refine else None)
        start, end = question.span('en' if question['en'] else 'zh')
        outside = ' ' * start + outside[start:end] + ' ' * (len(outside) - end)
    else:
        outside = _strip_prefix(outside, labels)
    if _consumed_label(prefixed, outside, labels):
        return _clarify('ambiguous_entities', previous_filters if refine else None)

    today = now.date()
    date_surface = outside
    month_year = None
    previous_date = date_reference or (previous_filters.get('date') if refine and previous_filters else None)
    if previous_date is not None:
        start_year = date.fromisoformat(previous_date['from']).year if previous_date['from'] else None
        end_year = date.fromisoformat(previous_date['to']).year if previous_date['to'] else None
        month_year = start_year if start_year is not None and start_year == end_year else 0
    dates, outside, date_error = _extract_dates(date_surface, today, month_year=month_year)
    if date_error:
        return _clarify(date_error, previous_filters if refine else None)
    if dates and _consumed_label(date_surface, outside, labels):
        return _clarify('ambiguous_date_entity', previous_filters if refine else None)
    if dates and 'date' not in enabled:
        return _clarify('date_unavailable', previous_filters if refine else None)

    media_surface = explicit_media_exclusion(outside)
    if _consumed_label(outside, media_surface, labels):
        return _clarify('ambiguous_media_entity', previous_filters if refine else None)
    outside = media_surface
    # Do this before masking media nouns or asking an intent model to select
    # spans. A model cannot turn an unresolved exclusion into a positive clue.
    unlabelled = _remove_occurrences(outside, labels)
    if requires_semantic_clarification(unlabelled):
        return _clarify('unsupported_negation', previous_filters if refine else None)
    # A signed-in account identifies a library member, not the people in a
    # photo or its photographer. Leave literal content and named people alone.
    cue = _CONTENT_INTRO.search(unlabelled)
    if _PERSONAL_MEDIA.search(unlabelled, 0, cue.start() if cue else len(unlabelled)):
        return _clarify('personal_media_scope', previous_filters if refine else None)

    without_article = _ZH_SINGLE_PHOTO_ARTICLE.sub(lambda match: ' ' * len(match.group(0)), outside)
    if _consumed_label(outside, without_article, labels):
        return _clarify('ambiguous_media_entity', previous_filters if refine else None)
    outside = without_article
    media_hits = []
    for kind, pattern in _MEDIA:
        if pattern.search(outside):
            media_hits.append(kind)
            residue = pattern.sub(lambda match: ' ' * len(match.group(0)), outside)
            if _consumed_label(outside, residue, labels):
                return _clarify('ambiguous_media_entity', previous_filters if refine else None)
            outside = residue
    if len(media_hits) > 1:
        joined = _mask_media_join(syntax, outside, labels, dated=bool(dates), refine=refine)
        if joined is None:
            return _clarify('conflicting_media', previous_filters if refine else None)
        outside = joined

    # Preserve exact ID groups returned by the authorized resolver. Do not
    # derive, guess, or accept an ID from user text or a future model.
    outside = _remove_occurrences(outside, labels)
    if _NEGATION.search(outside):
        return _clarify('unsupported_negation', previous_filters if refine else None)

    people, tags, locations = (groups[name] for name in ('people', 'tags', 'locations'))
    # Relation words are meaningful only when they connect two resolved people.
    relation_tokens = [match.group(0).casefold() for match in _CONNECTORS.finditer(outside)]
    together = any(token in {'both', 'together', '一起', '同时'} for token in relation_tokens)
    has_and = any(token in {'and', '和', '与', '及'} for token in relation_tokens)
    named_join = any(token in {'with', '跟'} for token in relation_tokens)
    has_or = any(token in {'or', '或者', '或'} for token in relation_tokens)
    if named_join and len(people) >= 2:
        has_and = True
    if has_and and has_or:
        return _clarify('conflicting_people_mode', previous_filters if refine else None)
    if (together or has_and or has_or) and len(people) < 2:
        return _clarify('incomplete_people_relation', previous_filters if refine else None)
    people_mode = 'all' if together or has_and else 'any'
    outside = (_CONNECTORS.sub(' ', outside) if len(people) >= 2
               else _CONNECTORS_WITHOUT_NAMED_JOIN.sub(' ', outside))

    # Multiple content introducers make the literal span unclear. This check
    # follows date, media, entity and negation validation, so those guards stay
    # authoritative before any unquoted phrase is accepted.
    if len(content_cues) > 1 and literal is None:
        return _clarify('unsupported_condition', previous_filters if refine else None)

    text_filter = literal
    if text_filter is None and not content_cues:
        folded = d.fold(outside)
        for scene, phrases in sorted(_SCENES.items(), key=lambda pair: max(map(len, pair[1])), reverse=True):
            for phrase in phrases:
                phrase_folded = d.fold(phrase)
                if re.fullmatch(r'[a-z ]+', phrase_folded):
                    pattern = r'(?<![a-z])' + re.escape(phrase_folded) + r'(?![a-z])'
                else:
                    pattern = re.escape(phrase_folded)
                    if re.fullmatch(r'[\u3400-\u9fff]+', phrase_folded):
                        # Chinese scene forms are complete phrases. In
                        # particular, "at the beach photographed" must not
                        # collapse to the recognized prefix "at the beach".
                        pattern = re.escape(phrase_folded) + r'(?:的)?(?![\u3400-\u9fff])'
                match = re.search(pattern, folded)
                if match:
                    text_filter = scene
                    outside = outside[:match.start()] + ' ' * (match.end() - match.start()) + outside[match.end():]
                    break
            if text_filter is not None:
                break
    if text_filter is None and not content_cues:
        # Retain the old explicit Chinese play-scene syntax, but require the
        # entire remaining condition to be exactly "在<scene>玩/游玩(的)".
        # This keeps arbitrary unknown suffixes from being consumed as a
        # recognized scene while preserving literal, bounded scene wording.
        play_surface = re.sub(r'[\s。！？.!?、，,：:]+', '', outside)
        play = re.fullmatch(r'在([^不要没有排除删除]{1,40}?)(?:游玩|玩)(?:的)?', play_surface)
        if play:
            text_filter = play.group(1)
            outside = ' '
    if text_filter is not None and 'text' not in enabled:
        return _clarify('text_unavailable', previous_filters if refine else None)

    if people and 'people' not in enabled:
        return _clarify('people_unavailable', previous_filters if refine else None)
    if tags and 'tags' not in enabled:
        return _clarify('tags_unavailable', previous_filters if refine else None)
    if locations and 'locations' not in enabled:
        return _clarify('locations_unavailable', previous_filters if refine else None)

    if len(content_cues) == 1 and literal is None:
        if not content_tail:
            return _clarify('empty_literal', previous_filters if refine else None)
        if _CONTENT_ACTION.search(content_tail):
            return _clarify('unsupported_condition', previous_filters if refine else None)
        candidate = content_tail
        folded_candidate = d.fold(candidate)
        if len(folded_candidate) != len(candidate):
            return _clarify('unsupported_condition', previous_filters if refine else None)
        dates_in_candidate, _, date_error = _extract_dates(folded_candidate, today)
        if date_error:
            return _clarify(date_error, previous_filters if refine else None)
        if dates_in_candidate or _remove_occurrences(folded_candidate, labels) != folded_candidate:
            return _clarify('unsupported_condition', previous_filters if refine else None)
        media_spans = [match.span() for _, pattern in _MEDIA for match in pattern.finditer(folded_candidate)]
        if media_spans:
            suffix = _CONTENT_MEDIA_TAIL.search(folded_candidate)
            if (suffix is None or not media_spans or
                    any(start < suffix.start('media') or end > len(folded_candidate)
                        for start, end in media_spans)):
                return _clarify('unsupported_condition', previous_filters if refine else None)
            candidate = candidate[:suffix.start()].rstrip(' \t,，;；:：')
            folded_candidate = d.fold(candidate)
            if not candidate:
                return _clarify('empty_literal', previous_filters if refine else None)
        try:
            if len(candidate.encode('utf-8', errors='strict')) > 512:
                return _clarify('text_too_long', previous_filters if refine else None)
        except UnicodeError:
            return _clarify('invalid_query', previous_filters if refine else None)
        # A content cue authorizes only the tail as literal text. Parsed
        # filters before the cue remain separate; if other unconsumed words or
        # hard-filter spans remain, do not absorb them into the literal.
        if (_grammar_residue(folded_candidate) and
                _grammar_residue(outside) == _grammar_residue(folded_candidate)):
            text_filter = candidate
            outside = ' '

    if text_filter is not None and 'text' not in enabled:
        return _clarify('text_unavailable', previous_filters if refine else None)

    # Only a small closed vocabulary of grammatical residue is accepted.
    outside = _grammar_residue(outside)
    if outside.strip():
        return _clarify('unsupported_condition', previous_filters if refine else None)

    filters = dict(previous_filters) if refine and previous_filters is not None else {}
    if media_hits:
        filters['media'] = sorted(media_hits)
    elif not refine and not people and not tags and not locations and literal is None and text_filter is None and not dates:
        # A bare “find” has no meaningful constraint and should not expose a
        # catalogue-sized result set.
        return _clarify('missing_conditions')
    if dates:
        filters['date'] = _date_range(*dates[0])
    if people and not keep_people:
        filters['people'] = {'ids': people, 'match': people_mode}
    if tags:
        filters['tags'] = {'ids': tags, 'match': 'any'}
    if locations:
        filters['locations'] = locations
    if text_filter is not None:
        filters['text'] = text_filter
    return QueryPlan(1, 'ready', filters)
