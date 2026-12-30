"""Opt-in local retrieval of *questions*. No vectors or model terms on the wire.

The supervisor owns each call. The encoder sees text only, never credentials,
row identifiers, replies or result cards. The separate generative model only
receives the current topic, and only when the embedding scores are ambiguous.
"""
from dataclasses import dataclass
from datetime import date
import hashlib
from itertools import chain
import math
import re
import threading
import unicodedata

from .agent_decision import validate_recall_text
from .assistant_query_plan import (
    _MEDIA, _MONTHS, _MONTH_PATTERN, _ZH_EXACT_DAY, _ZH_MONTHS, _ZH_MONTH_NAME,
    _chinese_day, _strip_prefix,
)
from .assistant_workspace_store import (
    MAX_INPUT_BYTES, MAX_RECALL_QUESTIONS, MAX_RECALL_QUESTION_BYTES,
    RecallQuestion, _recall_matcher, _scope, _text,
)
from .kinship import SELECTORS
from .search_policy import requires_exclusion_clarification

PROFILE = 'local_questions_v1'
INSTRUCTION = ('Instruct: Retrieve an earlier question about the same event, activity, '
               'or family memory, even when written in another language.\nQuery: ')
_ACTION_INSTRUCTION = ('Instruct: Find the same specific action on the same object, even in another '
                       'language. Different steps are different events.\nQuery: ')
# Compare actions and purposes as symmetric phrases. Only the event and
# its date-free description need a retrieval instruction in this path.
_EVENT_INSTRUCTION = 'Instruct: Same event.\nQuery: '
# Cosine thresholds are specific to the normalized 1024-dimensional Qwen3
# embedding profile and instruction. Recalibrate before changing either.
DIMENSION = 1024
MIN_DIRECT = 0.54
MIN_MARGIN = 0.06
MIN_ASSISTED = 0.46
_BATCH = 8
_YEAR = re.compile(r'(?<!\d)(?:19|20)\d{2}(?!\d)')
_EN_DAY = re.compile(
    rf'\b(?:({_MONTH_PATTERN})\.?\s+([0-3]?\d)(?:st|nd|rd|th)?|'
    rf'([0-3]?\d)(?:st|nd|rd|th)?\s+(?:of\s+)?({_MONTH_PATTERN}))\b'
    r'(?:,?\s+((?:19|20)\d{2})\b)?', re.I | re.ASCII)
_ZH_DAY = re.compile(r'(?<!\d)' + _ZH_EXACT_DAY)
_NUMERIC_DAY = re.compile(r'(?<!\d)((?:19|20)\d{2})[-/](\d{1,2})[-/]([0-3]?\d)(?!\d)')
_DAY_ONLY = re.compile(r'(?<!\d)([0-3]?\d)\s*[日号號]')
_MONTH = re.compile(rf'(?<![a-z])({_MONTH_PATTERN})(?![a-z])|'
                    rf'(?<!\d)(0?[1-9]|1[012]|{_ZH_MONTH_NAME})\s*月|'
                    r'(?<!\d)(?:19|20)\d{2}[-/](0?[1-9]|1[012])(?!\d)', re.I | re.ASCII)
_PRIOR_YEAR = re.compile(r'(?<!\d)((?:19|20)\d{2})\s*年\s*$')
_NEXT_YEAR = re.compile(r'\.?(?:\s+of|,)?\s+((?:19|20)\d{2})(?!\d)')
_GENERIC = frozenset(('picture', 'pictures', 'photo', 'photos', 'image', 'images', 'video',
                      'videos', 'recording', 'footage', 'chat', 'conversation', 'album', 'albums',
                      '那个', '照片', '视频', '录像', '相片', '对话', '聊天', '图片', '相册', '之前的'))
_ORDERS = ('first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
           'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth')
# A numbered month can be an age or a duration. Only interpret the number
# as a month of the calendar when the question supplies the year context.
_CALENDAR_MONTH = re.compile(
    rf"\b({'|'.join(_ORDERS)})\s+month\s+of\s+(?:the\s+year|(?:19|20)\d{{2}})\b|"
    rf"(?<!\d)(?:一年[里中]|(?:19|20)\d{{2}}年[里中]?)的?第\s*"
    rf"({_ZH_MONTH_NAME}|0?[1-9]|1[012])\s*个月", re.I | re.ASCII)
_DAYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
_SEASONS = {'spring': '春', 'summer': '夏', 'autumn': '秋', 'fall': '秋', 'winter': '冬'}
_RELATIVE_YEARS = {'last': '去', 'this': '今', 'next': '明'}
# Only use temporal phrases. A spring, a fall and a person's name do not
# identify a season. Keep the year as stated, without guessing a hemisphere
# or resolving "last" against today's clock.
_SEASON = re.compile(
    r'\b(?:(this|last|next) |(?:in|during|over) (?:the )?|(?<=\d{4} )|'
    r'(?=[a-z]+ (?:of )?(?:19|20)\d{2}\b))(spring|summer|autumn|fall|winter)\b'
    r'(?![ -](?:rolls?|festival)\b)|'
    r'(?:([去今明])年)?(?:开春|([春夏秋冬])(?:天|季|日))|([去今明])([春夏秋冬])', re.ASCII)
_WEEKDAY = re.compile(
    r'\b(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs?|rsday)?|fri(?:day)?|'
    r'saturday|sunday|(?<=to )sun|(?<=from )sun|(?<=to )sat|(?<=from )sat)\b|'
    r'(?:周|星期|礼拜)[一二三四五六日天]', re.ASCII)
_DESTINATION = re.compile(
    r'\b(?:move[ds]?|reschedule[ds]?|change[ds]?|switch(?:ed)?|shift(?:ed)?)\s+'
    r'(?:(?:from\s+)?[a-z]+\.?\s+)?to\s+$|(?:改|换|調|调|挪|推迟|提前)(?:成|为|到|至)\s*$',
    re.ASCII)
_ORDER = re.compile(
    rf"\b({'|'.join(_ORDERS)})\b|\b([0-9]{{1,2}})(?:st|nd|rd|th)\b|"
    rf"第\s*({_ZH_MONTH_NAME}|[0-9]{{1,2}})\s*(?:次|回|场|届|个|天|颗|站|张|段|批|趟)|"
    r'(首次|初次|头一?回|头一[次批趟])', re.I | re.ASCII)
_BEFORE = re.compile(r'\bbefore\b|之前|以前', re.ASCII)
_AFTER = re.compile(r'\bafter\b|之后|以后', re.ASCII)
# Use only the application's public relationship vocabulary. No names,
# kinship graph, aliases from a household, or inferred identities.
_COUSINS = frozenset(prefix + suffix for prefix in '表堂' for suffix in '哥姐弟妹')
_ROLE = re.compile(
    r'(?<![a-z])(?:' + '|'.join(re.escape(word) for word in sorted(
        SELECTORS.keys() | _COUSINS | {'brother', 'cousin'}, key=lambda s: (-len(s), s))) +
    r')(?![a-z])')
_JOINT_FAMILY = re.compile(
    r'(?P<maternal>\bmaternal grandparents\b|外祖父母)|'
    r'(?P<paternal>\bpaternal grandparents\b|祖父母)|'
    r'(?P<grandparents>\bgrandparents\b)|(?P<parents>\bparents\b|爸爸妈妈|爸妈|父母)', re.ASCII)
_PARENT_ROLES = {
    word: paths for word, (paths, plural) in SELECTORS.items()
    if not plural and all(path[-1] in ('mother', 'father') for path in paths)
}
_SEND = (r'(?:(?:has |had )?(?:give[sn]?|gave|sends?|sent|(?:mail|hand|pass|gift)(?:s|ed)?)|'
         r'(?:(?:is|was) )?(?:giv|send|mail|hand|pass|gift)ing)')
_WHOSE = r'(?:(?:my|your|our|his|her|their) )?'
_OBJECT = r"(?:[a-z0-9'’-]+ ){1,8}"
_GIVER_FIRST = re.compile(
    rf'(?:(?:who )?{_SEND} (?:{_OBJECT}to )?{_WHOSE}|'
    r'(?:亲手|曾经|已|已经)?(?:[把将][\u3400-\u9fff]{1,14}?[交送寄递传还]?|[交送寄递传还])给了?)')
_RECEIVER_FIRST = re.compile(
    rf'(?:(?:receive[ds]?|got|gets?|(?:(?:is|was) )?(?:receiv|gett)ing) {_OBJECT}from |'
    rf'(?:was|is|had been|has been) (?:given|sent|mailed|handed|passed|gifted) {_OBJECT}by ){_WHOSE}')
# Only literal endpoints may establish agreement. Do not infer a route
# from unordered place names or the descriptions of two objects.
_ROUTE = re.compile(
    r'\bfrom (?:the |an? )?([a-z0-9]+(?: [a-z0-9]+){0,3}?) '
    r'(?:to|into|onto) (?:the |an? )?([a-z0-9]+(?: [a-z0-9]+){0,3})\b|'
    r'从([\u3400-\u9fff]{1,12}?)(?:出发|搬|移|转|换|拿|走|跑|飞|送|倒|放|装|带|挪)?'
    r'(?:到|进|至)([\u3400-\u9fff]{1,12})', re.ASCII)
_CONTENTS_MOVE = re.compile(
    r'[把将]([\u3400-\u9fff]{1,8}?)[里中]的[\u3400-\u9fff]{1,10}?'
    r'(?:移|搬|倒|放|转|装|挪)(?:到|进|入)([\u3400-\u9fff]{1,12})')
_APPEARANCE = dict(zip('红黄橙蓝绿紫粉黑白灰棕金银',
                       'red yellow orange blue green purple pink black white gray brown gold silver'.split()))
_AMBIGUOUS_TRANSFER = re.compile(
    r"\b(?:not|never|no|instead|or)\b|n['’]t\b|没|沒|不|别|未|还是|或者", re.ASCII)
_POST_RECIPIENT = re.compile(rf'\bpost(?:s|ed|ing)? {_WHOSE}', re.ASCII)
_BY_MAIL = re.compile(
    r'\b(?:by (?:post|mail)\b|(?<!-)(?:mailed|mailing)(?! lists?\b)\b|'
    r'(?<!-)mail (?:my|your|our|his|her|their|a|an|the|it|me|him|them)\b)|邮寄|快递寄', re.ASCII)
_BY_HAND = re.compile(
    r'\bhand[ -]deliver(?:ed|ing)?\b|'
    r'(?:当面|亲手)(?:[把将][\u3400-\u9fff]{1,10})?[交送递给还]', re.ASCII)
_LATIN = re.compile(r"[a-z]+(?:['’]s)?")
_HAN = re.compile('[\u3400-\u9fff]+')
_COMMON = _GENERIC | frozenset(('that', 'this', 'with', 'from', 'what', 'where', 'which',
    'when', 'about', 'were', 'have', 'the', 'our', 'she', 'his', 'her', 'and', 'for',
    'how', 'you', 'they', 'last', 'time', 'show', 'find', 'remember', 'again', 'earlier'))


def _orders(text):
    result = set()
    # "First recital on May 2nd" contains just one event ordinal.
    events = _CALENDAR_MONTH.sub(' ', _EN_DAY.sub(' ', text.casefold()))
    for word, number, han, first in _ORDER.findall(events):
        if word:
            result.add(_ORDERS.index(word) + 1)
        elif first:
            result.add(1)
        else:
            result.add(_ZH_MONTHS.get(han) or int(han or number))
    return result


def _relative_cues(text):
    """Keep alternatives for a broad term, e.g. either side of 'grandma'."""
    cues = set()
    for word in _ROLE.findall(text.casefold()):
        if word in _COUSINS:
            cues.add(word)
        elif word == 'cousin':
            cues.update(_COUSINS)
        elif word in ('brother', 'sister', 'daughter'):
            cues.update((age + '_' + word,) for age in ('older', 'younger', 'elder', 'eldest'))
            cues.add((word,))
        else:
            paths, plural = SELECTORS[word]
            if not plural:
                cues.update(paths)
    return cues


def _family_groups(text):
    """Explicit collective nouns or two coordinated roles in the same question."""
    text = text.casefold()
    groups = {m.lastgroup for m in _JOINT_FAMILY.finditer(text)}
    roles = list(_ROLE.finditer(text))
    for left, right in zip(roles, roles[1:]):
        join = text[left.end():right.start()].strip()
        if join not in ('', 'and', '&', '和', '跟', '与', '、'):
            continue
        if not join and (left[0].isascii() or right[0].isascii()):
            continue
        # Match only complementary terms at the same generation. A bare
        # "Grandma and Grandpa" leaves the side of the family unspecified.
        left_paths, right_paths = (_PARENT_ROLES.get(m[0], ()) for m in (left, right))
        for first in left_paths:
            for second in right_paths:
                if first[:-1] != second[:-1] or first[-1] == second[-1]:
                    continue
                if len(first) == 1:
                    groups.add('parents')
                elif len(left_paths) == len(right_paths) == 1:
                    groups.add('maternal' if first[0] == 'mother' else 'paternal')
                else:
                    groups.add('grandparents')
    if groups & {'maternal', 'paternal'}:
        groups.add('grandparents')
    return groups


def _transfer(text):
    """Return ordered giver and recipient alternatives for a single clear clause."""
    text = ' '.join(text.casefold().split())
    roles = list(_ROLE.finditer(text))
    if len(roles) != 2:
        return None
    first, second = roles
    left, right = (_relative_cues(role.group()) for role in roles)
    if not left or not right or not left.isdisjoint(right):
        return None
    middle = text[first.end():second.start()].lstrip()
    if _HAN.search(middle):
        middle = middle.replace(' ', '')
    rest = text[second.end():].lstrip()
    # "To Dad's friend" and "给爸爸的同事" do not name Dad as recipient.
    if (re.match(r"['’]s\b|to\b|的(?!吗|么|事|时候|那[次天]|[？?。！!]|$)", rest, re.ASCII) or
            re.search(r"\b(?:not|never|no)\b|n['’]t\b|没|不|别|未", middle, re.ASCII)):
        return None
    if _GIVER_FIRST.fullmatch(middle) or (middle == '给' and re.match('[送寄递传交还]', rest)):
        return left, right
    if _RECEIVER_FIRST.fullmatch(middle) or (
            re.fullmatch('收到[了过]?', middle) and re.match('[送寄递传交还给]', rest)):
        return right, left
    return None


def _ambiguous_transfer(text):
    # A yes/no question such as "是不是邮寄的" does not negate the verb.
    return _AMBIGUOUS_TRANSFER.search(re.sub(r'有[没沒]有|是不是', '', text))


def _route(text):
    text = ' '.join(text.casefold().split())
    origins = text.count('从') + len(re.findall(r'\bfrom\b', text, re.ASCII))
    if not origins and text.count('把') + text.count('将') == 1 and not _ambiguous_transfer(text):
        move = _CONTENTS_MOVE.search(text)
        if move:
            return move.groups()
    if origins != 1 or _CONTENTS_MOVE.search(text):
        return None
    match = _ROUTE.search(text)
    if match:
        if match[1]:
            return match[1], match[2]
        target = re.split(r'的(?=那|时候|吗|么|$)|了[吧吗]?$', match[4])[0]
        if target:
            return match[3], target
    return None


def _appearance(endpoint):
    """Only a single leading description, without guessing the object name."""
    if re.search(r'\b(?:and|or)\b|和|与|及|或', endpoint, re.ASCII):
        return None
    if endpoint.isascii():
        first, _, rest = endpoint.partition(' ')
        if rest and not _COLOR.search(rest):
            if first in ('clear', 'transparent'):
                return 'clear'
            if _COLOR.fullmatch(first):
                return first.replace('grey', 'gray')
    elif endpoint.startswith('透明'):
        return 'clear'
    elif endpoint[1:2] == '色' or len(endpoint.rstrip('里中')) == 2:
        return _APPEARANCE.get(endpoint[0])
    return None


def _route_order(expected, actual):
    if not actual:
        return 0

    def agrees(start, end):
        # Destinations can include trailing context ("the lake yesterday").
        # Preserve whole English words, including in "park" vs "parking lot".
        return end == start or end.startswith(start + (' ' if start.isascii() else ''))

    origin, destination = expected
    other_origin, other_destination = actual
    if origin == other_origin:
        return int(agrees(destination, other_destination) or agrees(other_destination, destination))
    if agrees(origin, other_destination) and agrees(other_origin, destination):
        return -1
    # Across scripts, two distinct reversed descriptors can rule a route
    # out. Matching descriptors alone cannot prove it is the same trip.
    if origin.isascii() != other_origin.isascii():
        pair = _appearance(origin), _appearance(destination)
        if all(pair) and pair[0] != pair[1] and pair == (_appearance(other_destination), _appearance(other_origin)):
            return -1
    return 0


def _delivery(text):
    """Distinguish explicit handoffs and postage. Merely sending is ambiguous."""
    text = ' '.join(text.casefold().split())
    if _ambiguous_transfer(text):
        return None
    post = _POST_RECIPIENT.search(text)
    recipient = post and _ROLE.match(text, post.end())
    mail = _BY_MAIL.search(text) or (
        recipient and re.match(r' (?:an?|the) ', text[recipient.end():]) and
        not re.search(r'\b(?:online|social|feed|message|comment|link|update)\b', text, re.ASCII))
    hand = _BY_HAND.search(text) or (
        re.search(r'\bin person\b', text, re.ASCII) and
        re.search(r'\b(?:give|gave|giving|hand|handing|handed|deliver|delivered)\b', text, re.ASCII))
    if bool(mail) != bool(hand):
        return 'mail' if mail else 'hand'
    return None


def _phase(text):
    text = text.casefold()
    # Mentioning both in a single question leaves the comparison ambiguous.
    return int(bool(_AFTER.search(text))) - int(bool(_BEFORE.search(text)))


def _needs_support(topic, question):
    """Detailed requests can score highly on a name or an ordinal alone.

    When both texts use the same script, require a shared content cue or
    ask for independent topic expansion. Keep short and translated lookups.
    """
    query = _ORDER.sub(' ', topic.casefold())
    text = _ORDER.sub(' ', question.casefold())
    words = {w for w in _LATIN.findall(query) if len(w) >= 3 and w not in _COMMON
             and not w.endswith(("'s", '’s'))}
    if len(words) >= 4 and len(_LATIN.findall(text)) >= 3:
        tokens = _LATIN.findall(text)
        # Compound nouns can be written with or without a space.
        parts = set(tokens) | {a+b for a, b in zip(tokens, tokens[1:])}
        return words.isdisjoint(parts)
    spans = _HAN.findall(query)
    if sum(map(len, spans)) >= 10 and sum(map(len, _HAN.findall(text))) >= 5:
        return not any(span[i:i+2] in text for span in spans for i in range(len(span) - 1)
                       if span[i:i+2] not in _GENERIC)
    return False


_LEARNER = re.compile(
    r"\b(?:(?i:teach(?:ing|es)?|taught)|(?i:show(?:s|ed|ing)?)(?=\s+[A-Z][a-z]{1,24}\s+how\b))"
    rf"\s+([A-Z][a-z]{{1,24}})(?!\s+to\s+(?i:{_MONTH_PATTERN})\b)"
    r"(?=\s+(?:how\s+)?to\s+[a-z]+\b)", re.ASCII)
_POSSESSIVE = re.compile(r"\b([A-Z][a-z]{1,24})['’]s(?=\s+[a-z])", re.ASCII)
_NOT_OWNER = _COMMON | frozenset((
    'let', 'who', 'why', 'here', 'there', 'it', 'he', 'one', 'nobody', 'nothing',
    'today', 'tomorrow', 'yesterday', 'family', 'new', 'year', 'each', 'now',
    *(prefix + noun for prefix in ('some', 'any', 'every') for noun in ('one', 'body', 'thing')),
))


def _owners(text):
    for match in _POSSESSIVE.finditer(text):
        word = match[1].casefold()
        if word not in _MONTHS and word not in _NOT_OWNER and not _ROLE.fullmatch(word):
            yield word, match.end()


def _named_words(text):
    """Keep explicit words, never resolve a person's identity or consult a directory."""
    learners = (word.casefold() for word in _LEARNER.findall(text))
    owners = {word for word, _ in _owners(text)}
    return owners | {word for word in learners
                     if word not in _NOT_OWNER and not _ROLE.fullmatch(word)}


def _missing_named_word(expected, text):
    # No literal requirement across scripts. A Latin spelling can legitimately
    # be absent in a Chinese question and no local alias list is available.
    if not expected or _HAN.search(text):
        return False
    words = set(re.findall('[a-z]+', text.casefold()))
    if not expected <= words:
        return True
    months = expected & _MONTHS.keys()
    return bool(months and not months <= _named_words(text))


def _calendar(text):
    """Require explicit calendar anchors in one question, including across languages."""
    # "Who taught May to paint in June?" contains only one calendar month.
    text = _LEARNER.sub(lambda match: match[0][:-len(match[1])] + ' ', text)
    result = {('year', y) for y in _YEAR.findall(text)}
    normalized = re.sub(r'^may (?:i|we|you) ', '', text.casefold())
    for match in _SEASON.finditer(normalized):
        relative, word, zh_relative, name, short_relative, short_name = match.groups()
        season = _SEASONS[word] if word else (name or short_name or '春')
        result.add(('season', season))
        when = _RELATIVE_YEARS.get(relative) or zh_relative or short_relative
        if when:
            result.add(('relative-season', when, season))
        elif (year := (re.search(r'(?<!\d)((?:19|20)\d{2})(?:年| )\s*的?$', normalized[:match.start()])
                       or _NEXT_YEAR.match(normalized, match.end()))):
            result.add(('year-season', year[1], season))
    for match in _CALENDAR_MONTH.finditer(normalized):
        word, han = match.groups()
        month = _ORDERS.index(word) + 1 if word else (_ZH_MONTHS.get(han) or int(han))
        result.add(('month', month))
        if year := _YEAR.search(match.group()):
            result.add(('year-month', year.group(), month))
    for match in _WEEKDAY.finditer(normalized):
        value = match.group()
        weekday = (_DAYS.index(value[:3]) if value.isascii() else
                   '一二三四五六日'.index(value[-1].replace('天', '日')))
        result.add(('weekday', weekday))
        # “Moved Thursday to Tuesday” and the reverse mention the same
        # pair. A date range by itself does not establish a correction.
        if _DESTINATION.search(normalized[:match.start()]):
            result.add(('rescheduled-to', weekday))

    def exact(year, month, day):
        # A question mentioning July 1 and June 14 cannot support July 14.
        result.add(('day', day))
        result.add(('month-day', month, day))
        if year:
            result.add(('year-month', year, month))
            result.add(('date', year, month, day))

    for a, b, c, d, year in _EN_DAY.findall(normalized):
        exact(year, _MONTHS[a or d], int(b or c))
    for match in _ZH_DAY.finditer(normalized):
        month = match['month']
        exact(match['year'], _ZH_MONTHS.get(month) or int(month), _chinese_day(match['day']))
    for year, month, day in _NUMERIC_DAY.findall(normalized):
        exact(year, int(month), int(day))
    result.update(('day', int(day)) for day in _DAY_ONLY.findall(normalized))
    for match in _MONTH.finditer(normalized):
        english, chinese, numeric = match.groups()
        if english:
            month = _MONTHS[english]
            near = _NEXT_YEAR.match(normalized, match.end())
            year = near[1] if near else None
        elif chinese:
            month = _ZH_MONTHS.get(chinese) or int(chinese)
            near = _PRIOR_YEAR.search(normalized[:match.start()])
            year = near[1] if near else None
        else:
            month, year = int(numeric), match.group()[:4]
        result.add(('month', month))
        if year:
            result.add(('year-month', year, month))
    # Preserve natural phrasing like "the 2024 trip in May" when there
    # is no second year or month the user could be referring to.
    years = [a[1] for a in result if a[0] == 'year']
    months = [a[1] for a in result if a[0] == 'month']
    if len(years) == len(months) == 1:
        result.add(('year-month', years[0], months[0]))
    return result


_DAY_RANGE_JOIN = r'(?:[-–—~～至到]|(?i:\bto\b|\bthrough\b))'
_DAY_RANGE_END = re.compile(r'\d{1,2}(?:st|nd|rd|th)?\s*' + _DAY_RANGE_JOIN + r'\s*$', re.ASCII)
_DAY_RANGE_START = re.compile(r'\s*' + _DAY_RANGE_JOIN + r'\s*(?:\d|[一二三四五六七八九十])', re.ASCII)


def _day_mention(text):
    """One complete, unambiguous written date. Never infer a year or combine fragments."""
    text = ' '.join(text.split())
    matches = [m for pattern in (_ZH_DAY, _EN_DAY, _NUMERIC_DAY)
               for m in pattern.finditer(text)]
    if len(matches) != 1:
        return None
    match = matches[0]
    before, after = text[:match.start()], text[match.end():]
    if _DAY_RANGE_END.search(before) or _DAY_RANGE_START.match(after) or _calendar(before + ' ' + after):
        return None
    days = [a[1:] for a in _calendar(match[0]) if a[0] == 'date']
    if len(days) != 1:
        return None
    year, month, day = days[0]
    try:
        return date(int(year), month, day), match[0].casefold()
    except ValueError:
        return None


def question_day(text):
    mention = _day_mention(text)
    return mention[0] if mention else None


def questions_on_day(day, questions):
    """Browse a date mentioned in a question, irrespective of the conversation timestamp."""
    if type(day) is not date:
        raise ValueError('Explicit day required')
    matches, terms = [], {}
    for row in questions:  # Already newest first and limited to the live authorized window.
        if row.thread_id in terms:
            continue
        mention = _day_mention(row.text)
        if mention and mention[0] == day:
            matches.append(row)
            terms[row.thread_id] = mention[1]
            if len(matches) == 3:
                break
    return tuple(matches), terms


# These aliases are specific to finding questions. They do not add a new
# supported file type or change the application's media Search grammar.
_QUESTION_MEDIA = _MEDIA + (
    ('video', re.compile(r'录像|錄像|視頻|\bfootage\b', re.I | re.ASCII)),
    ('image', re.compile(r'[这那]几?张图(?!片)')),
)
_WATCHING = re.compile(
    r'(\b(?:photos?|pictures?|images?)\b[^.?!;]{0,80}?\b(?:of|where|showing)\b'
    r'[^.?!;]{0,120}?\b(?:watching|(?:to|could|would) watch) (?:a |the )?)(?:movie|video)\b|'
    r'(?:观看|在看|一起看)(?:影片|视频)(?=(?:时|时候)?的(?:照片|相片))', re.I | re.ASCII)


def _media_kinds(text):
    kinds = {kind for kind, pattern in _QUESTION_MEDIA if pattern.search(text)}
    if kinds == {'image', 'video'}:
        # A movie can be the subject of a photo. Only discount it inside
        # a viewing activity, never in a list of requested media.
        scene = _WATCHING.sub(r'\1', text)
        if not any(pattern.search(scene) for kind, pattern in _QUESTION_MEDIA if kind == 'video'):
            return {'image'}
    return kinds


_DAY_PARTS = (
    re.compile(r'\bmorning\b|清晨|早晨|早上|上午', re.ASCII),
    re.compile(r'\b(?:noon|midday)\b|中午|正午', re.ASCII),
    re.compile(r'\bafternoon\b|下午', re.ASCII),
    re.compile(r'\b(?:evening|night)\b|傍晚|晚上|夜里|夜晚', re.ASCII),
)


def _day_parts(text):
    lower = text.casefold()
    return {i for i, pattern in enumerate(_DAY_PARTS) if pattern.search(lower)}


# In a remembered question, "a recording" can be a movie or sound. Only an
# explicit type may contradict another. This does not add audio to photo Search.
_AUDIO = re.compile(r'\baudio\b|\bsound[ -]recordings?\b|录音|錄音|音频|音頻', re.ASCII)
_COLOR = re.compile(
    r'\b(?:red|yellow|orange|blue|green|purple|pink|black|white|gr[ae]y|brown|gold|silver)\b|'
    r'[红紅黄黃橙蓝藍绿綠紫粉黑白灰棕金银銀]色', re.ASCII)
_MATERIAL = re.compile(
    r'\b(?:wooden|plastic|ceramic|leather|brass|copper|silver|gold|bronze|steel|glass)\b|'
    r'木制|木质|实木|塑料|陶瓷|皮革|玻璃|不锈钢|纯银|纯金', re.ASCII)
_ADJECTIVE_ALIASES = {'grey': 'gray', '木质': '木制', '实木': '木制'}
# Only an explicit compound can establish a conflict. An object in a
# photograph beside a vehicle need not belong to it.
_VEHICLES = {
    label: family for family, names in (
        ('car', 'car automobile 汽车 轿车'), ('cycle', 'bicycle 自行车 单车'),
        ('motorcycle', 'motorcycle motorbike 摩托车'), ('train', 'train 火车 列车'),
        ('bus', 'bus 公交车 巴士'), ('plane', 'plane airplane aircraft 飞机'),
    ) for label in names.split()
}
_PARTS = {
    label: part for part, names in (
        ('brake', 'brake 刹车'), ('wheel', 'wheel 车轮 轮子'), ('tire', 'tire tyre 轮胎 车胎'),
        ('lock', 'lock 车锁 锁'), ('key', 'key 钥匙 车钥匙'), ('window', 'window 车窗'),
        ('seat', 'seat 座位 车座'), ('battery', 'battery 电池'),
    ) for label in names.split()
}
_VEHICLE = re.compile('|'.join(rf'\b{name}\b' if name.isascii() else name for name in _VEHICLES), re.ASCII)
_PART_EN = re.compile(r"(?:['’]s)?[ -](" + '|'.join(k for k in _PARTS if k.isascii()) + r')s?\b', re.ASCII)
_PART_ZH = re.compile('的?(' + '|'.join(k for k in _PARTS if not k.isascii()) + ')')


def _vehicle_part(text):
    matches = list(_VEHICLE.finditer(text))
    if len(matches) != 1:  # Including lists such as “car and bicycle wheels”.
        return None
    vehicle = matches[0]
    pattern = _PART_EN if vehicle[0].isascii() else _PART_ZH
    part = pattern.match(text, vehicle.end())
    if part:
        return _PARTS[part[1]], _VEHICLES[vehicle[0]]
    return None


_EN_OBJECT_END = re.compile(
    r'\b(?:in|on|from|by|at|of|with|to|and|or|beside|next|near|behind|outside|under|'
    r'is|was|were|are|has|have|got|fell|went|missing|found|recovered|returned|'
    r'(?:turn|show|end)(?:s|ed)? up|'
    r'photos?|pictures?|videos?|clips?|footage|please)\b|[^a-z -]', re.ASCII)
_ZH_OBJECT_END = re.compile(
    r'的|和|与|在|旁|照片|相片|视频|录像|[摔碰磕打弄撞]?[坏裂碎断]|'
    r'找[到回]|又|放回|[^\u3400-\u9fff]')


def _object_phrase(tail, *, latin):
    # "Blue ski boots" says nothing about a red ski jacket. Avoid matching
    # just the first word, guessing translations or pairing distant nouns.
    if latin:
        subject = _EN_OBJECT_END.split(tail, 1)[0].strip()
        # A participle after a plural noun can describe the action, as in
        # "boots sliding on ice". Keep modifiers in "sleeping bag".
        subject = re.sub(r'(?<=s) [a-z]{2,}ing$', '', subject)
        if not re.fullmatch(r'[a-z]+(?:[ -][a-z]+){0,2}', subject):
            return None
    else:
        subject = _ZH_OBJECT_END.split(tail.removeprefix('的'), 1)[0]
        if not 2 <= len(subject) <= 6:
            return None
    return subject


def _described_objects(text, pattern):
    """Keep distinct objects separate. Coordinated adjectives can be ambiguous."""
    result = {}
    for match in pattern.finditer(text):
        adjective = match.group()
        subject = _object_phrase(text[match.end():], latin=adjective.isascii())
        # "Red and green kite" and "blue boots and red boots" do not
        # describe a single, uniquely colored item.
        if not subject or subject in result or pattern.search(subject):
            return {}
        result[subject] = _ADJECTIVE_ALIASES.get(adjective, adjective)
    return result


def _separate_media(text):
    """A different event's video cannot support a request for the first one."""
    types = (*_QUESTION_MEDIA, ('audio', _AUDIO))
    mentions = sorted((m.start(), m.end(), kind)
                      for kind, pattern in types for m in pattern.finditer(text))
    for (_, end, left), (start, _, right) in zip(mentions, mentions[1:]):
        if left != right:
            gap = text[end:start].strip()
            # Preserve simple lists like "photos and videos" or "照片和录像".
            boundary = r'\b(?:and|or|but)\b|和|或者|以及|与|还有|[，,、;；。]'
            if re.search(boundary, gap, re.ASCII) and not re.fullmatch(boundary, gap, re.ASCII):
                return True
    return False


def _attributes(text, dated):
    text = ' '.join(text.split())
    attributes = {}
    # A name can also occur as an actor. For an explicit, unique possessive
    # prefer the owner of the same object, including in a mixed-script row.
    for owner, start in _owners(text):
        subject = _object_phrase(text[start:].casefold(), latin=True)
        if subject:
            key = 'owner', subject
            attributes[key] = owner if key not in attributes else None
    attributes = {key: value for key, value in attributes.items() if value}
    text = text.casefold()
    if dated:
        kinds = _media_kinds(text)
        if _AUDIO.search(text):
            kinds.add('audio')
        if len(kinds) == 1:
            attributes['medium', None] = next(iter(kinds))
        elif len(kinds) > 1 and _separate_media(text):
            attributes['medium', None] = 'mixed'
    for kind, pattern in (('color', _COLOR), ('material', _MATERIAL)):
        for subject, adjective in _described_objects(text, pattern).items():
            attributes[kind, subject] = adjective
    component = _vehicle_part(text)
    if component:
        part, vehicle = component
        attributes['vehicle', part] = vehicle
    channel = _delivery(text)
    if channel:
        attributes['delivery', None] = channel
    return attributes


def _consistent_rows(topic, scored, *, dated):
    """Never upgrade a vague runner-up by removing a conflicting question."""
    wanted = _attributes(topic, dated)
    names = _named_words(topic)
    if not wanted and not names:
        return scored
    if wanted.get(('medium', None)) == 'mixed':
        return []
    strongest, other_conflicts, remaining = None, [], []
    for score, row in scored:
        actual = _attributes(row.text, dated)
        conflicts = {key[0] for key in wanted.keys() & actual.keys() if wanted[key] != actual[key]}
        if _missing_named_word(names, row.text):
            conflicts.add('name')
        if conflicts:
            strongest = score if strongest is None else max(score, strongest)
            if conflicts != {'color'}:
                other_conflicts.append((score, row.thread_id))
        else:
            remaining.append((score, row, actual))
    if strongest is None:
        return scored
    # Only a different color on the same named object in a dated question
    # can settle a close tie between chats. A different medium in another
    # turn of the winning chat is fine if this turn supports every cue.
    named_color = dated and any(kind == 'color' for kind, _ in wanted)
    return [(score, row) for score, row, actual in remaining
            if score - strongest >= MIN_MARGIN or
            (named_color and score >= strongest and wanted.items() <= actual.items()
             and all(row.thread_id == other or score - rival >= MIN_MARGIN
                     for rival, other in other_conflicts))]


def _excludes_media(text):
    # Mask question openers only. Keep negation in e.g. “所有没有人脸的照片”.
    text = re.sub(r'^能不能(?=帮我|替我|找|搜|看|查)', '', text)
    text = re.sub(r'(?:^|(?<=[年月日号，, ]))(?:还|也)?有[没沒]有', '有', text)
    return requires_exclusion_clarification(text)


def _conversation_subject(text, *, keep_article=False):
    """Remove an explicit lookup frame from the secondary evidence only."""
    match = re.fullmatch(
        r'(?:(?:could|can|would) you )?(?:please )?(?:find|retrieve|locate|show me) '
        r'(?:(?:the|our|my) )?(?:chat|discussion|conversation) (?:about|of|on) '
        r'(.+?)(?:,? please)?', text)
    if match:
        subject = match[1].strip()
        return subject if keep_article else subject.removeprefix('the ') or text
    if not match:
        match = re.fullmatch(r'(?:麻烦|请|想|帮我)?(?:找一下|找找|找|翻出|查找|搜一下) *'
                             r'(.+?)(?:的(?:那次|那段)?|那段|那次)(?:讨论|聊天|对话)', text)
    return (match[1].strip() or text) if match else text


def _item_detail(text):
    """Isolate one explicitly singled-out item, keeping its determiner.

    A setting can dominate the similarity score. Only split off the item
    when the words give us its boundaries, never by guessing a translation.
    """
    zh = re.search(r'的([这那][把枚支套件双盏条本顶只副辆台块面幅架串张]'
                   r'([\u3400-\u9fff]{1,5}?))(?:呢|吗)?$', text)
    if zh:
        noun = zh[2]
        if noun in ('事', '事儿', '事情') or re.search(r'[和与或跟的在了没是去]', noun):
            return None
        item = zh[1]
    else:
        en = re.fullmatch(
            r'(?:where (?:is|was) )?(the|that|my|our) (?:(?:lost|misplaced|missing|broken|forgotten) '
            r'([a-z-]+(?: [a-z-]+){0,2}?) (?:on|in|at|near|from|under|beside) .+|'
            r'([a-z-]+(?: [a-z-]+){0,2}?) (?:that )?(?:we|i) '
            r'(?:lost|misplaced|forgot|broke|left)(?: .+)?)', text)
        if not en:
            return None
        noun = en[2] or en[3]
        if _EN_OBJECT_END.search(noun) or any(word in _COMMON for word in noun.split()):
            return None
        item = en[1] + ' ' + noun
    if _media_kinds(item) or _AUDIO.search(item):
        return None
    return item


def _requested_detail(topic):
    """A matching occasion alone need not answer a question about supplies or belongings.

    Extract only a short, explicit clause for a second evidence check. Do
    not expand the topic, join answers across turns or rank by this fragment.
    """
    text = _conversation_subject(topic.casefold().strip(' ?!.。？！'), keep_article=True)
    found = re.search(
        r'(?:需要(?:带|准备)?[\u3400-\u9fff]{2,10}?)(?=吗?$)|'
        r'(?:做|制作|准备)[\u3400-\u9fff]{1,10}的(?:材料|工具|食材)(?:清单)?$|'
        r'\b(?:supplies|ingredients|materials|tools) for [a-z -]{3,48}$|'
        r'\bneed (?!to )(?:(?:a|an|the|our|some) )?[a-z-]{3,}(?: [a-z-]{3,}){0,2}?'
        r'(?= (?:for|at|during|on|when|in|with) |$)', text, re.ASCII)
    if found:
        phrase = found[0]
        if not _media_kinds(phrase) and phrase != text:
            return phrase
    # Two people can appear in many family occasions. Require support
    # for the occasion separately from a trailing list of participants.
    occasion = re.fullmatch(r'(.+?) together (?:for|with) .+? and .+', text)
    if occasion and any(w not in _COMMON and len(w) >= 3 for w in _LATIN.findall(occasion[1])):
        return occasion[1]
    return _item_detail(text)


def _dated_subject(topic, *, period=None):
    """Separate an event needing semantic evidence from a plain dated media request."""
    text = topic.casefold()
    for expression in (_SEASON, _CALENDAR_MONTH, _WEEKDAY, _EN_DAY, _ZH_DAY, _NUMERIC_DAY, _MONTH, _DAY_ONLY):
        text = expression.sub(' ', text)
    text = re.sub(r'(?<!\d)(?:19|20)\d{2}(?!\d)(?:\s*年)?', ' ', text)
    text = ' '.join(text.strip(' ,./-?，。？！').split())
    if not text or text == topic.casefold():
        return None, None
    # Only when the entire residue is request syntax and a single medium
    # can the same-turn date and media evidence replace a second embedding.
    # Do not send e.g. "帮我找找 拍的视频" as an independent event.
    request = re.sub(r'^(?:(?:can|could|would) you (?=please )|(?:能不能|可以)(?=帮我|替我))', '', text)
    if period is not None:
        # The exact period is required on each candidate. Remove it only
        # for recognizing plain requests, never from an event description.
        request = ' '.join(period.sub(' ', request).split())
    syntax = _strip_prefix(request).strip()
    for kind, pattern in _QUESTION_MEDIA:
        match = pattern.search(syntax)
        if not match:
            continue
        before = syntax[:match.start()].strip()
        after = syntax[match.end():].strip()
        if kind == 'video' and match.group() == 'video':
            after = re.sub(r'^clips?\b\s*', '', after)
        if ((re.fullmatch(r'(?:看\s*)?(?:在|于)?(?:所?(?:拍摄?|录制?))?的?|the|which|those|any', before)
             or (period is not None and before == 'our'))
                and re.fullmatch(r'呢|吗|(?:(?:(?:that )?we |were )?(?:taken|recorded|shot)\b\s*)?'
                                 r'(?:(?:from|in|on|during)\b)?(?:,?\s*please)?', after)):
            return None, kind
        # Additional details like "choir at school" are still material even
        # when there are fewer than three content words.
        return _conversation_subject(text), None
    words = {w for w in _LATIN.findall(text) if len(w) >= 3 and w not in _COMMON}
    if len(words) >= 3 or sum(map(len, _HAN.findall(text))) >= 6:
        return _conversation_subject(text), None
    return None, None


def _activity(text, day):
    """Isolate the activity in one dated question for a corroborating comparison.

    Keep the action and objects. The date, media noun, politeness and a
    shared setting can otherwise dominate two different events. Don't try
    to infer a scene from an ambiguous date or join fragments across turns.
    """
    mention = _day_mention(text)
    if not mention or mention[0] != day:
        return ''
    text = ' '.join(text.casefold().split()).replace(mention[1], ' ', 1)
    text = _conversation_subject(' '.join(text.strip(' ,，?!.。？！').split()))
    # Drop a trailing request to send or edit the picture, not a description
    # following the media noun ("the photo where ...", "视频里 ...").
    text = re.split(r'[,，。]\s*(?=能|可以|帮我|请|我想|你能)', text, maxsplit=1)[0]
    text = re.sub(
        r'^(?:(?:请|能不能|可以|能|想|麻烦|我想)?(?:帮我|替我)?'
        r'(?:翻出|看看|看|找找|调出|找一下|找|查一下|查|搜一下|冲印|整理)|'
        r'(?:please |(?:can|could|would) (?:i|you|we) )?(?:show(?: me)?|find|keep|save|copy|'
        r'pull up|bring up|send(?: me)?|make a copy of|print|trim|crop|see|share|open|get|straighten|brighten|'
        r'slow down|where[’\x27]s|i[’\x27]m (?:trying to find|looking for)|i[’\x27]d like)\b)'
        r'\s*(?:(?:the|our|my|a) )?', '', text, flags=re.ASCII)
    mentions = [match for _, pattern in _QUESTION_MEDIA for match in pattern.finditer(text)]
    if len(mentions) == 1:
        media = mentions[0]
        left, right = text[:media.start()], text[media.end():]
        if media[0].isascii():
            # Don't strip connectors elsewhere, e.g. "out of the car".
            if link := re.match(r'^\s+(?:from\s+)?(?:of|where|about|showing|when)\s+', right):
                # The left side can be a request to edit the media rather
                # than part of the event being remembered.
                if re.match(r'^(?:can|could|would) you (?:enlarge|edit|crop|print|send)\b', left):
                    left = ''
                right = right[link.end():]
        else:
            left = re.sub(r'(?:的?[那这][张段]|拍的|的)$', '', left)
            right = re.sub(r'^(?:的)?(?:那次|那段)?(?:讨论|聊天|对话)$', '', right)
            if re.fullmatch(r'(?:还在|还有|在哪[里儿]?|能.{1,12}|可以.{1,12})[嘛吗呢]?', right):
                right = ''
        text = left + ' ' + right
    text = re.sub(r'(?:\b(?:from|on|taken|please|discussion|conversation)\b|[呢吗])$',
                  '', text.strip(), flags=re.ASCII)
    text = ' '.join(text.strip(' ?!。，,的').split())
    text = re.sub(r'^(?:拍的|那张|那段)', '', text)
    # Only shorten a location frame if a substantial description survives.
    body = re.sub(r'^[\u3400-\u9fff]{2,8}?(?:里|旁|门口|窗边|门前|门边|旁边|边|上(?=把|给|用))[，, ]*', '', text)
    if sum(map(len, _HAN.findall(body))) >= 5:
        return body
    # "at" can introduce the action's object ("looking at the rising loaf").
    body = re.split(r'\b(?:beside|near|by|outside|in) (?:the|our|my|a) '
                    r'[a-z-]+(?: [a-z-]+){0,2}$', text, flags=re.ASCII)[0].strip()
    return body if len(_LATIN.findall(body)) >= 4 else text


# Sentence boundaries only. These additional public nouns are never used to
# identify a person or to satisfy a request for a particular relationship.
_PARTICIPANT = re.compile(
    r'\b(?:step(?:dad|mom|mum|father|mother|brother|sister|son|daughter)|'
    r'(?:great[- ])?grand(?:parents?|daughters?|sons?|children|kids?|ma|pa|mother|father)|'
    r'uncles?|aunts?|nieces?|'
    r'nephews?|cousins?|siblings?|brothers?|sisters?|children|kids?|boys?|girls?|'
    r'bab(?:y|ies)|toddlers?|parents?|family|twins?)\b|'
    r'(?:祖孙|父子|父女|母子|母女|兄妹|姐弟|兄弟|姐妹|姑侄|叔侄|姨甥|'
    r'[堂表](?:兄弟|姐妹)|外孙女?|孙[子女]|外甥女?|侄[子女]|姑姑|阿姨|叔叔|舅舅|'
    r'舅妈|小姨|姨妈|伯母|太奶奶|太爷爷|重孙女?|一家人|孩子们?|宝宝|小朋友|男孩|女孩|小孩|'
    r'双胞胎)(?:俩|们)?|' + _ROLE.pattern,
    re.ASCII)
_PARTICIPANT_LINK = re.compile(
    r'(?:and|with|&|helps?|helped|helping|teaches|teaching|taught)(?: (?:my|his|her|our|their|the))?'
    r'(?: (?:little|big|younger|older|elder))?'
    r'|(?:跟|和|与|还有|陪着?|带着?|教|帮|、)?')
_ACTION_START = re.compile(
    r'(?:^|[,，。！？?!] *|有(?:一|那)?[张段]|'
    r'\b(?:of|when|where|showing|shows|with|about|while|are|were|(?:can|could|may) (?:i|we) watch) +)'
    r'(?:(?:our|my|the|his|her|their) )?(?:two |both |两[个位]?)?$', re.ASCII)
# A short question about seeing the same item can interrupt a description.
# Skip only that request. Keep edits, recipients and new criteria as boundaries.
_VIEW_ASIDE = re.compile(
    r'(?<=[.?!]) (?:could|can|may) (?:i|we) (?:see|watch|view) (?:the|that) '
    r'(?:photo|picture|image|video|clip)\? (?=[a-z])|'
    r'(?<=[，。])(?:能|可以)(?:看一下|看看|找一下|找找|调出来|翻出来|放一下)吗[？?](?=[\u3400-\u9fff])')
_ACTION_END = re.compile(
    r'(?<=[.?!。！？])\s*(?:please |can |could |would |do |did |is |was |where |which |能|有|还在吗|可以|请)|'
    r'[,，。]\s*(?:有|能|可以|帮我|请|我想|你能|拍|当时|那天|还有吗)')
_MEDIA_TAIL = re.compile(
    r'(?:的?[那这一]?[张段]|拍的|的|的[\u3400-\u9fff]{1,3}(?=(?:视频|照片)能(?:找|翻|调)))'
    r'(?:照片|相片|视频|录像|影片|图片)'
    r'(?:还在|在哪[里儿]?|能(?:找|翻|调)(?:到|出来)|还?有|了)?[嘛吗呢]?$')


def _event_focus(text, day):
    """Get the action after a leading family subject, preserving its objects.

    Start with the original question. Generic location cleanup can otherwise
    discard "in the dough", "把篮子里" or the particle in "switch back on".
    If the relative could be the recipient, keep the regular comparison.
    """
    mention = _day_mention(text)
    if not mention or mention[0] != day:
        return ''
    before, _, after = ' '.join(text.casefold().split()).partition(mention[1])
    before = re.sub(r'\b(?:on|from) $', '', before, flags=re.ASCII)
    text = before + ' ' + after
    roles = _PARTICIPANT.finditer(text)
    first = next(roles, None)
    if not first:
        return ''
    start = len(before) if first.start() > len(before) else 0
    if not _ACTION_START.search(text[start:first.start()].lstrip()):
        return ''
    end = first.end()
    for role in roles:
        if not _PARTICIPANT_LINK.fullmatch(text[end:role.start()].strip()):
            break
        end = role.end()
    description = _VIEW_ASIDE.sub(' ', text[end:], count=1)
    detail = _ACTION_END.split(description, maxsplit=1)[0].strip(' ,.，。!?？！')
    if detail.startswith(('的', "'s", '’s')):
        return ''
    detail = _MEDIA_TAIL.sub('', detail).strip()
    detail = re.sub(r'^(?:俩|们|(?:are|were|is|was|tried to|trying to)\s+)', '', detail)
    detail = re.sub(r'\s+please$', '', detail)
    # Keep a surface or container unless the next words clearly introduce
    # a separate object. "在纸上写字" and "在墙上写字" are distinct.
    detail = re.sub(r'^在[\u3400-\u9fff]{1,5}?(?:里|前|边|上|旁)(?=把|给|用|对着)', '', detail)
    detail = ' '.join(detail.strip(' ,.，。!?？！').split())
    words = [w for w in _LATIN.findall(detail) if len(w) >= 3 and w not in _COMMON]
    return detail if len(words) >= 2 or sum(map(len, _HAN.findall(detail))) >= 4 else ''


def _similarity(left, right):
    return math.fsum(a * b for a, b in zip(left, right))


# Similarity alone often groups an action with its reverse. These are vetoes,
# never a way to add a candidate or supply missing evidence. Keep phrases
# narrow, e.g. a person simply holding something may have just picked it up.
_ACTION_PAIRS = tuple((re.compile(left, re.ASCII), re.compile(right, re.ASCII)) for left, right in (
    (r'\bpack(?:s|ed|ing)?\b|打包|收拾行李', r'\bunpack(?:s|ed|ing)?\b|拆包|打开行李箱'),
    (r'\b(?:tie[ds]?|tying)\b|系好|系上|绑好|绑上', r'\b(?:untie[ds]?|untying)\b|解开|松绑'),
    (r'\b(?:throw(?:s|ing|n)?|threw|toss(?:es|ed|ing)?)\b|抛出|扔出|投出',
     r'\b(?:catch(?:es|ing)?|caught)\b(?! up\b)|接住|接到球'),
    (r'\bfill(?:s|ed|ing)?\b|装满|灌满|倒满', r'\bempt(?:y(?:ing)?|ied|ies)\b|倒空|清空|倒光'),
    (r'\b(?:tilt(?:ing|ed)|tipping|tipped)\b|倾斜|斜过|斜着放',
     r'\b(?:lay(?:ing)?|put(?:ting)?|set(?:ting)?|keep(?:ing)?) [a-z ]{1,32} (?:flat|level)\b|放平|保持水平'),
    (r'\b(?:hold(?:s|ing)?|held|press(?:es|ed|ing)?) down\b|按住|压住|摁住',
     r'\b(?:pick(?:s|ed|ing)? up|lift(?:s|ed|ing)?)\b|捡起|拾起|拿起|提起|举起|抬起|叼起'),
    (r'\bcrawl(?:s|ed|ing)?\b|爬行|学爬',
     r'\b(?:walk(?:s|ed|ing)?|(?:takes?|taking|took) (?:[a-z]+ ){0,2}steps?)\b|走路|学步|迈步|迈出.{0,3}步'),
))


def _opposing_actions(request, candidate):
    for left, right in _ACTION_PAIRS:
        # A description of both steps is not an explicit reversal.
        a, b = bool(left.search(request)), bool(right.search(request))
        if a != b and (bool(left.search(candidate)), bool(right.search(candidate))) == (b, a):
            return True
    return False


# A few everyday actions have clear, short descriptions in both languages.
# Compare explicit steps and exclude common names of tools. Keep related
# paraphrases together, e.g. slicing/chopping. No scene or identity lookup.
_STEPS = tuple(re.compile(r'\b(?:' + english + r')\b|' + chinese, re.ASCII)
               for english, chinese in (
    (r'cutting(?! board)|slicing|chopping', r'(?<![一亲密急])切(?!换|实|记)|剪(?!刀|影|辑)|剁'),
    (r'baking(?! (?:sheet|tray|pan|soda|powder))|roasting', r'烘焙|烘烤|烤(?!箱|炉|盘|架)'),
    (r'stirring|mixing(?! bowl)|whisking', r'搅拌|搅匀|拌匀'),
    (r'kneading|rolling out', r'揉面|擀面|揉成'),
    (r'decorating|adorning', r'装扮|装点|布置|点缀'),
    (r'pouring(?! rain)', r'倒入|倒进|往.{1,6}倒|注入'),
    (r'eating|tasting|sampling', r'品尝|尝一口|吃着|吃了|正在吃'),
    (r'planting|sowing|transplanting', r'栽种|移栽|种植|播种|种下|(?<![各种一两几哪这那品物])种(?!子|类|种)'),
    (r'watering(?! can)|irrigating', r'浇水|浇灌|浇花|给.{1,8}浇'),
    (r'picking(?! up| out)|harvesting|plucking', r'采摘|收割|摘(?!要|录|下)'),
    (r'weighing', r'称重|上秤|放.{0,3}秤上'),
    (r'washing(?! machine)|rinsing|scrubbing', r'洗(?!衣机|手间|澡间)|冲洗|清洗|刷洗'),
    (r'folding(?! (?:chair|table|knife))', r'折叠|折成|叠好|叠起|折纸|叠衣'),
    (r'hanging(?! out with)|putting up', r'晾晒|挂起|挂到|晾(?!衣架)'),
    (r'bringing in|taking down|removing', r'取下|摘下|拆下|收衣|收回'),
    (r'knitting(?! needles?)|crocheting', r'编织|织毛|钩织'),
    (r'sewing(?! machine)|embroidering|stitching', r'缝纫(?!机)|缝制|刺绣|绣花|缝补'),
    (r'painting|drawing(?! (?:the )?(?:curtains?|drapes?|water)\b)|colouring|coloring|sketching',
     r'画画|画了|绘画|画出|上色|涂色|上颜色'),
    (r'writing(?! desk)', r'写字|写下|写了'),
    (r'reading(?! (?:room|glasses))', r'朗读|阅读|看书|读书'),
    (r'singing', r'唱歌|演唱(?!会)|唱着'),
    (r'dancing', r'跳舞|起舞|跳起了舞'),
    (r'clapping|applauding', r'鼓掌|拍手'),
    (r'throwing|tossing', r'抛出|扔出|投出'),
    (r'catching(?! up)', r'接住|接到球'),
    (r'inflating|pumping up', r'充气|打气(?!筒)'),
    (r'deflating|letting the air out', r'放气'),
))


def _single_step(text):
    """Use a step only when one pattern matches without an explicit caveat."""
    if re.search(r"\b(?:no|not|without|before|after|then)\b|n['’]t\b|没|不|之前|之后|然后|"
                 r"\b(?:a|the|this|that|my|her|his|our|their) (?:painting|drawing|sketching)\b",
                 text, re.ASCII):
        return None
    steps = (step for step in _STEPS if step.search(text))
    first = next(steps, None)
    return first if next(steps, None) is None else None


# A purpose can be expressed as a use ("as a shelter"), a consequence,
# or a plan. Retain the actual phrase. Do not invent a reason from a tool.
_OUTCOME_LINK = re.compile(
    r'\b(?:in order to|so as to|and then|so that|so (?=[a-z ]{1,32}\b(?:could|can|would)\b)|'
    r"so (?=(?:we|they|he|she|it|i|you)['’](?:d|ll) )|"
    r'to(?= [a-z]+\b)|as (?=an? )|for (?=[a-z]{2,}ing )|ready to)\s*|'
    r'为了|以便|好让|用来|用作|拿来|当作|当成|打算|准备(?!好|的)|接着|然后|'
    r'[，,、]\s*(?:想要?|好(?!看|像)|让|再|要(?=把|给|用|拿))|'
    r'(?=看[^，,。]{1,15}(?:怎么样|如何|了没|好没好|是否))', re.ASCII)
_IMPLIED_LINK = re.compile(
    r'[,，、]\s*(?:[^，。]{2,10}时)?(?=(?:把|给|用|挑|拿|取|做|腾|摆|找|收|装|免得|防止|'
    r'方便|当|从|画|写|特意|试着|提醒|省得|确认|防着|说好))|'
    r'、(?=[^，。、]{2,12}再[\u3400-\u9fff])|'
    r'(?=(?:接|挡|托|留)住|(?:接|挡|收集)[^，。]{1,12}(?:下来|落下)的|防止|免得)|'
    r'\b(?:turn(?:ed|ing)? (?:it|them) into |using (?:it|them) (?:for |as ))|'
    r'(?:\band |,\s*)(?=(?:keeping|making|leaving|letting|allowing|giving|catching|getting) )', re.ASCII)
_CONTEXT_BREAK = re.compile(
    r'(?<=[?!.])\s+|[。？！]\s*|，(?:因为|怕|这样才)|(?<=(?:视频|照片|录像))吧?，\s*|'
    r', when |\b(?:because|in case|until|while trying to)\s+')
_NEW_REQUEST = re.compile(
    r'(?:please|can|could|would|will|show|send|share|open|find|where|what|which|'
    r'also|and|then|how|why|was|were|did|do|is|are|delete|save|give|tell|i want|'
    r'look up|bring up|pull up|let me|i need)\b|'
    r'有吗|还有吗|再|然后|另外|还在|请|能|可以|我想|帮我|能否|有没有|找|给我|'
    r'发给|分享|保存|删除|打开|看看|麻烦|我还要|你能', re.ASCII)
_OUTCOME_NON_VERB = re.compile(
    r'(?:the|a|an|my|his|her|our|their|this|that|school|work|bed|town|home|us|me|him|them|'
    r'you|each|one|another|two|both|and|from|where|which|what|who)\b', re.ASCII)
# Short public glosses align common paraphrases across scripts. They belong
# only to the second comparison, never to the question or the returned label.
_OUTCOME_SENSES = (
    ('inspect / 检查', r'check(?:ing)?(?: on)? |inspect(?:ing)? |see (?:if|how(?! (?:much|many)\b)|whether) |'
                     r'(?:检查|查看|确认|看看)|看.{1,15}(?:怎么样|如何|了没|好没好|是否)'),
    ('locate / 寻找', r'find(?:ing)? |look(?:ing)? for |search(?:ing)? for |寻找|找出|找回|翻找'),
    ('repair / 修理', r'(?:fix|repair|mend)(?:ing)? |修理|修补|修好|修复'),
    ('clean / 清洁', r'(?:(?:clean|wash)(?:ing)?|rins(?:e|ing)|scrub(?:bing)?) |清洁|清洗|擦干净|洗掉'),
    ('protect / 保护', r'(?:protect|shield|shelter)(?:ing)? |保护|遮挡|挡住'),
    ('measure / 测量', r'measur(?:e|ing) |测量|量一下'),
    ('photograph / 拍照', r'photograph(?:ing)? |(?:take|taking) (?:a |the )?(?:photo|picture)|拍照|拍合影'),
)

# A final use can conflict even when the action and materials agree. Match
# explicit intentions to keep a piece intact or discard it. Recycling alone
# is compatible with keeping some parts, as is taking something apart.
_KEEP_INTACT = re.compile(
    r"\b(?:off|out) in one piece\b|\bkeep(?:ing)?\b[^,.?!]{1,48}"
    r"\b(?:intact|whole|in one piece|for reuse)\b|"
    r"原样保留|完好保存|留着(?:以后|再用)|完整地(?:揭|拆|剥|剪|取)下|"
    r"整[张块片件][^，。？！]{0,6}(?:揭|拆|剥|剪|取)下来", re.ASCII)
_DISCARD = re.compile(
    r"\b(?:discard(?:ing)?|dispos(?:e|ing) of|(?:throw|toss)(?:ing)? (?:it |them )?away)\b|"
    r"\b(?:strip(?:ping)?|scrap(?:e|ing))\b[^.?!]{1,54}\b(?:recycl(?:e|ing))\b|"
    r"扔掉|丢掉|丢弃|(?:扔|丢)进垃圾|(?:清掉|刮掉|清除)[^。？！]{1,32}(?:拿去|送去)回收",
    re.ASCII)


def _material_outcome(purpose):
    kept = bool(_KEEP_INTACT.search(purpose))
    discarded = bool(_DISCARD.search(purpose))
    return kept - discarded


def _outcome_parts(text):
    """Split an action from a result within one dated description."""
    # Different attributes (不同颜色) aren't negations. Keep negated verbs
    # such as 不同意 ("disagree") out of purpose comparisons.
    if not text or re.search(r"\b(?:no|not|without|instead|rather than)\b|n['’]t\b|"
                             r"不(?!同(?:的|颜色|大小|尺寸|方向|形状|款式|图案))|并非|别让|没有", text, re.ASCII):
        return text, ''
    if front := re.fullmatch(r'(?:为了|为的是)([^，。]{3,48})[，,] *(.{4,})', text):
        return front[2], front[1]
    # A speaker may supply the reason in the next sentence of the very
    # same question. A second request or another media item is not evidence.
    if boundary := _CONTEXT_BREAK.search(text):
        start = text[:boundary.start()].strip(' ,，.?!。？！')
        context = text[boundary.end():].strip(' ,，.!。！')
        if (not context or _NEW_REQUEST.match(context) or _media_kinds(context)
                or _AUDIO.search(context) or re.search(r'[.?!。？！]', context) or _calendar(context)):
            text = start
        else:
            # "On the previous trip it broke again": keep the setting in
            # the original and action comparisons. Here compare the problem.
            problem = re.sub(r'^(?:on|during|at|after|before) (?:our|their|the|my) '
                             r'(?:previous|last|first|next|earlier) [a-z]+ (?=(?:it|i|we|he|she|they|you) )',
                             '', context)
            if (len(_LATIN.findall(start)) >= 2 or sum(map(len, _HAN.findall(start))) >= 4) and (
                    len(_LATIN.findall(problem)) >= 4 or sum(map(len, _HAN.findall(problem))) >= 6):
                return start, problem
            text = start
    for link in chain(_OUTCOME_LINK.finditer(text), _IMPLIED_LINK.finditer(text)):
        start, result = text[:link.start()].strip(' ,，、'), text[link.end():].strip(' ,，、')
        if not result or not start:
            continue
        if link[0].strip() == 'as' and re.match(r'an? (?:child|kid|baby|adult|student|family)\b', result):
            continue
        if link[0].strip() == 'to' and (
                _OUTCOME_NON_VERB.match(result) or _PARTICIPANT.match(result) or
                re.search(r'\bfrom [a-z ]{1,48}$', start, re.ASCII) or
                re.fullmatch(r'[a-z]+ (?:park|street|square|station|road|school|beach)', result) or
                re.search(r'\b(?:going|trying|tried|wanted|want|need|used|next|close|back|way|able)$', start)):
            continue
        # Avoid interpreting a title, location or courtesy wrapper as an event.
        if not (len(_LATIN.findall(start)) >= 2 or sum(map(len, _HAN.findall(start))) >= 3):
            continue
        if not (len(_LATIN.findall(result)) >= 2 or sum(map(len, _HAN.findall(result))) >= 3):
            continue
        # "an opening for a pet to crawl through" needs the preceding noun.
        if re.fullmatch(r'[a-z]+ (?:through|in|out|on|off|back|around|up|down|over|away)', result):
            continue
        return start, result
    return text, ''


def _event_outcome(text, *, requested=False):
    result = _outcome_parts(text)[1]
    if not result:
        return ''
    if requested and ' for ' in result:
        # In "looking for a form for a school trip", the trip explains
        # the search. Keep the full activity and each saved phrase intact.
        left, _, reason = result.rpartition(' for ')
        if (len(_LATIN.findall(left)) >= 2 and re.fullmatch(r'[a-z -]{4,64}', reason)
                and not _PARTICIPANT.search(reason) and not _media_kinds(reason)
                and len([w for w in _LATIN.findall(reason) if w not in _COMMON and len(w) >= 3]) >= 2):
            return reason
    for gloss, pattern in _OUTCOME_SENSES:
        if re.match(pattern, result):
            cue = result + '. ' + gloss
            return cue if len(cue.encode()) <= MAX_INPUT_BYTES else result
    return result


def _distinct_activity(query, subject, winner, alternative):
    """Check both descriptions against the difference between two unit vectors."""
    # Shared context cancels. Limit the gain to 2x so nearly identical
    # descriptions can't become decisive through normalization of noise.
    delta = tuple(a - b for a, b in zip(winner, alternative))
    margin = MIN_MARGIN * max(.5, math.hypot(*delta))
    return _similarity(query, delta) >= margin and _similarity(subject, delta) >= margin


def _purpose_lead(index, gap, whole, subjects, actions, outcomes):
    """Check the blended leader of two independently described purposes."""
    other = 1 - index
    if (gap <= 0 or min(actions[index], outcomes[index]) < MIN_DIRECT
            or actions[other] - actions[index] >= MIN_MARGIN
            or outcomes[index] - outcomes[other] < MIN_MARGIN):
        return False
    # When the full wording is very similar, require the date-free
    # description and either the whole question or the action to agree.
    if (subjects[index] > subjects[other]
            and (whole[index] > whole[other] or actions[index] > actions[other])):
        return True
    # Alternatively a shared action can dilute the lead of the only
    # supported purpose. Keep at least half a margin on their mean.
    return outcomes[other] < MIN_DIRECT and gap >= MIN_MARGIN / 2


def _question_key(row):
    return hashlib.sha256(row.text.encode()).digest()


def _detailed_activity(text):
    words = [w for w in _LATIN.findall(text) if w not in _COMMON and len(w) >= 3]
    # A compact action like "playing the piano" has two content words.
    # A short description like "parade with the red car" may have three
    # but no distinct action. Leave these to the object/attribute checks.
    if sum(map(len, _HAN.findall(text))) >= 5:
        return True
    if len(words) >= 2 and any(w.endswith('ing') for w in words):
        return True
    return len(words) >= 3 and not (len(words) == 3 and ' with ' in text)


def _season_evidence(text, anchors):
    """A holiday or month can describe an outing without naming its season.

    Only for an unqualified season plus a detailed event. Do not map a
    month to a hemisphere or use this cue to promote a runner-up.
    """
    actual = _calendar(text)
    seasons = {v for v in actual if v[0] == 'season'}
    if seasons:
        return anchors <= seasons
    return any(v[0] == 'month' for v in actual) or bool(
        re.search(r'\b(?:holiday|festival|vacation)\b|假期|中秋|春节|寒假|暑假', text, re.I | re.ASCII))


def _unit(vector):
    if (type(vector) not in (tuple, list) or len(vector) != DIMENSION or
            any(type(x) not in (float, int) or not math.isfinite(x) for x in vector)):
        raise ValueError('Malformed question vector')
    norm = math.hypot(*vector)
    if not math.isfinite(norm) or norm < 1e-10:
        raise ValueError('Degenerate question vector')
    return tuple(x / norm for x in vector)


@dataclass(frozen=True, repr=False)
class Ranking:
    # Ordered, one entry per conversation. Only the store can resolve a hit.
    candidates: tuple
    needs_support: bool = False
    dated_media_only: bool = False

    @property
    def confident(self):
        if not self.candidates or self.needs_support:
            return False
        first = self.candidates[0][0]
        return (first >= MIN_DIRECT and (len(self.candidates) == 1 or
                first - self.candidates[1][0] >= MIN_MARGIN))

    @property
    def needs_terms(self):
        return bool(self.candidates and not self.confident and self.candidates[0][0] >= MIN_ASSISTED)

    def comparison(self, topic):
        """Offer a choice only for an isolated pair that lost on margin alone."""
        if self.confident or self.needs_support or len(self.candidates) < 2:
            return ()
        (_, first), (score, second) = self.candidates[:2]
        if (score < MIN_DIRECT or first.thread_id == second.thread_id or
                (len(self.candidates) > 2 and score - self.candidates[2][0] < MIN_MARGIN)):
            return ()
        topic = ' '.join(unicodedata.normalize('NFC', topic).split())
        relatives, route = _relative_cues(topic), _route(topic)
        delivery = _delivery(topic)
        part = _vehicle_part(topic.casefold())
        orders, phase = _orders(topic), _phase(topic)
        # rank already rejected explicit contradictions. A choice must also
        # support the distinguishing details in *each* individual question.
        for row in (first, second):
            if ((not self.dated_media_only and _needs_support(topic, row.text)) or
                    (relatives and relatives.isdisjoint(_relative_cues(row.text))) or
                    (route and _route_order(route, _route(row.text)) != 1) or
                    (delivery and _delivery(row.text) != delivery) or
                    (part and _vehicle_part(' '.join(row.text.casefold().split())) != part) or
                    (phase and phase != _phase(row.text)) or
                    (orders and not orders <= _orders(row.text))):
                return ()
        return first, second

    def select(self, topic, expansion=None):
        if self.confident:
            return (self.candidates[0][1],)
        if self.needs_terms and expansion is not None:
            matches = _recall_matcher(topic, expansion)
            if matches is not None:
                # Qwen cannot introduce a new candidate, change a date or
                # stitch a match from two different turns of the same chat.
                return tuple(row for score, row in self.candidates[:3]
                             if score >= MIN_ASSISTED and matches(row.text) is not None)
        return ()


class LocalQuestionMemory:
    """Single-scope, volatile and bounded. A trusted local CPU encoder is required.

    No indexing on startup, login or writes. Each explicit search obtains a
    fresh authorized window. Dropped/expired questions are never candidates.
    A cache hit saves computation only, not the subsequent live lookup.
    """
    def __init__(self, encode, *, expand_ambiguous=False, cancellable=False):
        if not callable(encode) or type(expand_ambiguous) is not bool or type(cancellable) is not bool:
            raise ValueError('Local question encoder required')
        self._encode = encode
        self._cancellable = cancellable
        # The optional generative pass is slower and needs its own evaluation.
        # The browser cannot promote an uncertain match or force this pass.
        self.expand_ambiguous = expand_ambiguous
        self._lock = threading.Lock()
        self._scope = None
        self._vectors = {}
        self._activities = {}

    def clear(self):
        with self._lock:
            self._scope = None
            self._vectors.clear()
            self._activities.clear()

    def _batch(self, inputs, cancelled):
        if cancelled():
            raise InterruptedError('Question lookup cancelled')
        # Opt in explicitly. A backend TypeError is a failure, never a
        # reason to repeat the same batch without its stop signal.
        encoded = (self._encode(tuple(inputs), cancelled=cancelled) if self._cancellable
                   else self._encode(tuple(inputs)))
        if cancelled():
            raise InterruptedError('Question lookup cancelled')
        if type(encoded) not in (tuple, list) or len(encoded) != len(inputs):
            raise ValueError('Unexpected question vector count')
        normalized = tuple(_unit(vector) for vector in encoded)
        if cancelled():
            raise InterruptedError('Question lookup cancelled')
        return normalized

    def _activity_scores(self, request, goal, keys, parts, outcomes, activities, cancelled):
        """Compare a stated purpose separately, without retaining purpose vectors."""
        missing = {key: part for key, part in zip(keys, parts) if key not in activities}
        inputs = [request, *missing.values()]
        clauses = dict.fromkeys(text for text in outcomes if text)
        if goal:
            inputs.extend((goal, *clauses))
        # A repeated phrase needs one embedding, even if two questions
        # contain it. Map back to the original rows before scoring.
        unique = list(dict.fromkeys(inputs))
        # Pack both comparisons together when possible. At most seven
        # contenders, hence at most two bounded batches, even on a cold cache.
        vectors = []
        for offset in range(0, len(unique), _BATCH):
            vectors.extend(self._batch(unique[offset:offset + _BATCH], cancelled))
        encoded = dict(zip(unique, vectors, strict=True))
        query = encoded[request]
        activities.update((key, encoded[text]) for key, text in missing.items())
        actions = [_similarity(query, activities[key]) for key in keys]
        if not goal:
            return query, actions, (), False
        # An earlier question may express the outcome without an explicit
        # connector. In that case check the requested goal against the whole
        # saved activity. Never borrow a clue from another exchange.
        purpose = encoded[goal]
        evidence = [_similarity(purpose, encoded[text] if text else activities[key])
                    for text, key in zip(outcomes, keys)]
        # If none of the descriptions can be split, this is a veto only.
        # Counting the same activity twice would distort a close comparison.
        return query, actions, evidence, bool(clauses)

    def _match_activity(self, day, activity, kinds, scored, *, focus, goal, supports_details, subject,
                        window, activities, cancelled):
        """Use an independent activity match to confirm a suggestion or break a tie."""
        best = scored[0][0]
        # A more distant alternative can contradict the leader, but cannot
        # replace it. Keep those comparisons even for a clear whole match.
        peers = [(score, row) for score, row in scored if score >= MIN_ASSISTED]
        # Never truncate a tie, even on a cache hit. Keep every plausible
        # competitor in the comparison, including those that cannot win.
        if len(peers) >= _BATCH:
            return ()
        supported = {row for score, row in peers
                     if score >= MIN_DIRECT and best - score < MIN_MARGIN
                     and (not kinds or _media_kinds(row.text) == kinds)
                     and not _excludes_media(row.text) and supports_details(row)}
        if not supported:
            return ()
        original = [_activity(row.text, day) for _, row in peers]
        if any(not part or len(part.encode()) > MAX_INPUT_BYTES for part in original):
            return ()
        # Use only the saved question to choose its representation. A later
        # query may describe the action without mentioning the relatives.
        parts = [_event_focus(row.text, day) or part for (_, row), part in zip(peers, original)]
        if focus:
            request = focus if goal else _ACTION_INSTRUCTION + focus
        else:
            request = INSTRUCTION + activity
        if any(len(part.encode()) > MAX_INPUT_BYTES for part in parts):
            return ()
        # Compare steps in the same clause. In "putting up a canopy for
        # drawing in the shade", drawing describes a separate step.
        def main_step(text):
            return _single_step(_outcome_parts(text)[0] if goal else text)

        requested = main_step(focus) if focus else None
        steps = [main_step(part) if requested else None for part in parts]
        if requested and all(step and step != requested for step in steps):
            # No possible winner. Otherwise keep every competitor, including
            # conflicting ones, so a veto can never promote a weaker chat.
            return ()
        keys = [_question_key(row) for _, row in peers]
        goals = [_event_outcome(part) for part in parts] if goal else []
        query, actions, outcomes, distinct = self._activity_scores(
            request, goal, keys, parts, goals, activities, cancelled)
        scores = [(a + g) / 2 for a, g in zip(actions, outcomes)] if distinct else actions
        matches = sorted(((s, i) for i, s in enumerate(scores)), key=lambda x: x[0], reverse=True)
        support, index = matches[0]
        score, row = peers[index]
        if outcomes and (outcomes[index] < MIN_DIRECT or actions[index] < MIN_ASSISTED):
            return ()
        selected_goal = goals[index] if goal else ''
        if selected_goal and _material_outcome(goal) * _material_outcome(selected_goal) == -1:
            return ()
        if selected_goal and (wanted_step := _single_step(goal)):
            actual_step = _single_step(selected_goal)
            if actual_step and actual_step != wanted_step:
                return ()
        if (row not in supported or _opposing_actions(activity, original[index]) or
                (focus and _opposing_actions(focus, parts[index]))):
            return ()
        selected = steps[index]
        if selected and selected != requested:
            return ()
        lead = len(matches) > 1 and support - matches[1][0] >= MIN_MARGIN
        if not lead and len(matches) == 2 and selected_goal and all(goals) and subject is not None:
            # The winner already passed all whole-question and detail checks.
            # Assess its margin only. Never reorder after rejecting a row.
            lead = _purpose_lead(index, support - matches[1][0], [s for s, _ in peers],
                                 [_similarity(subject, window[key]) for key in keys], actions, outcomes)
        # A different, explicit step can distinguish the existing leader.
        # Never change the order or resolve a tie on either score this way.
        contrast = (len(peers) == 2 and selected and index == 0 and best > peers[1][0] and
                    support > matches[1][0] and steps[1] not in (None, selected))
        if focus and not lead and not contrast:
            # The purpose is narrower than the date-free subject. Compare
            # the latter with the full action as well. Only a sole chat with
            # two strong, separately stated clues gets an extra margin.
            allowed_loss = MIN_MARGIN
            if (len(peers) == 1 and selected_goal and
                    min(actions[index], outcomes[index]) >= MIN_DIRECT + MIN_MARGIN):
                allowed_loss += MIN_MARGIN
            if (support < MIN_DIRECT + MIN_MARGIN / 2 or
                    (subject is not None and
                     _similarity(subject, window[keys[index]]) - max(support, actions[index]) > allowed_loss)):
                return ()
        # A lone candidate has no comparison evidence. In a close race the
        # activity must independently settle the result. Only two distinct,
        # agreeing leads can corroborate a lower-scoring short paraphrase.
        if len(matches) == 1:
            return ((score, row),) if support >= MIN_DIRECT else ()
        clear = best - peers[1][0] >= MIN_MARGIN
        if not clear and not lead:
            # Only break a close two-way split when the whole question strictly
            # agrees and both descriptions distinguish the same action.
            if (len(peers) != 2 or not kinds or subject is None or index != 0 or
                    best <= peers[1][0] or _media_kinds(peers[1][1].text) != kinds or
                    _excludes_media(peers[1][1].text)):
                return ()
            if not contrast and not _distinct_activity(query, subject, activities[keys[0]], activities[keys[1]]):
                return ()
        if support < (MIN_ASSISTED if clear and lead else MIN_DIRECT):
            return ()
        return ((score, row),)

    def rank(self, account, library, topic, questions, cancelled):
        scope = (_scope(account), _scope(library))
        topic = ' '.join(unicodedata.normalize('NFC', validate_recall_text(topic)).split())
        if (type(questions) is not tuple or len(questions) > MAX_RECALL_QUESTIONS or
                any(type(row) is not RecallQuestion for row in questions) or
                sum(len(_text(row.text, MAX_INPUT_BYTES).encode()) for row in questions)
                > MAX_RECALL_QUESTION_BYTES):
            raise ValueError('Invalid question window')
        if not self._lock.acquire(blocking=False):
            raise RuntimeError('Question encoder is occupied')
        try:
            if scope != self._scope:
                self._scope = scope
                self._vectors.clear()
                self._activities.clear()
            # Cache keys are text fingerprints scoped to this account and library.
            # Avoid persisting direct text, thread IDs, and queries in the cache.
            texts = {_question_key(row): row.text for row in questions}
            self._vectors = {k: v for k, v in self._vectors.items() if k in texts}
            self._activities = {k: v for k, v in self._activities.items() if k in texts}
            if not questions or topic.casefold().strip(' ?!.。？！') in _GENERIC:
                return Ranking(())
            anchors = _calendar(topic)
            if (anchors and _excludes_media(topic) and
                    (_media_kinds(topic) or _AUDIO.search(topic.casefold()) or _COLOR.search(topic.casefold()))):
                return Ranking(())
            day = question_day(topic) if any(k[0] == 'date' for k in anchors) else None
            period = _day_parts(topic) if day else set()
            if len(period) > 1:
                return Ranking(())
            time_filter = _DAY_PARTS[next(iter(period))] if period else None
            event, medium = _dated_subject(topic, period=time_filter) if anchors else (None, None)
            seasonal_event = bool(event and len(anchors) == 1 and next(iter(anchors))[0] == 'season')
            orders = _orders(topic)
            explicit_count = bool(orders) and (
                re.search(r'\btime\b', topic.casefold(), re.ASCII) is not None or
                any(han or first for _, _, han, first in _ORDER.findall(topic)))
            relatives = _relative_cues(topic)
            groups = _family_groups(topic)
            transfer = _transfer(topic) if relatives else None
            route = _route(topic)
            phase = _phase(topic)
            eligible = []
            roles = {}
            for row in questions:
                if anchors and not seasonal_event and not anchors <= _calendar(row.text):
                    continue
                if period and (period != _day_parts(row.text) or question_day(row.text) != day):
                    continue
                if groups and not groups <= _family_groups(row.text):
                    continue
                if medium and (_media_kinds(row.text) != {medium} or _excludes_media(row.text)):
                    continue
                # An explicit occurrence needs support. A loose adjective
                # such as "first opened" may be expressed as "the launch".
                if orders:
                    other = _orders(row.text)
                    if (explicit_count or other) and orders.isdisjoint(other):
                        continue
                if phase and phase == -_phase(row.text):
                    continue
                if transfer:
                    # Both roles need positive support in this very question.
                    # A vague runner-up cannot replace a rejected transfer.
                    pair = _transfer(row.text)
                    if not pair or any(a.isdisjoint(b) for a, b in zip(transfer, pair)):
                        continue
                if relatives:
                    roles[row] = _relative_cues(row.text)
                eligible.append(row)
            if not eligible:
                return Ranking(())
            keys_for_rows = {_question_key(row) for row in eligible}
            missing = [key for key in texts if key in keys_for_rows and key not in self._vectors]
            additions = {}
            for offset in range(0, len(missing), _BATCH):
                keys = missing[offset:offset + _BATCH]
                vectors = self._batch([texts[key] for key in keys], cancelled)
                additions.update(zip(keys, vectors))
            kinds = _media_kinds(topic) if day and event else set()
            activity = (_activity(topic, day) if day and event and len(kinds) <= 1
                        and not _AUDIO.search(topic.casefold()) else '')
            detailed = _detailed_activity(activity)
            focus = _event_focus(topic, day) if detailed else ''
            goal = _event_outcome(focus, requested=True)
            instruction = _EVENT_INSTRUCTION if goal else INSTRUCTION
            inputs = [instruction + topic]
            for clue in (event, _requested_detail(topic)):
                if clue and instruction + clue not in inputs:
                    inputs.append(instruction + clue)
            query, *detail = self._batch(inputs, cancelled)
            window = self._vectors | additions
            activities = self._activities.copy()

            def finish(result):
                # Publish only a completed ranking, including a deliberate
                # abstention. A stopped lookup must leave no partial additions.
                if cancelled():
                    raise InterruptedError('Question lookup cancelled')
                self._vectors = window
                self._activities = activities
                return result

            scored = []
            strongest_conflict = -1
            directions = {}
            for row in eligible:
                vector = window[_question_key(row)]
                similarity = _similarity(vector, query)
                direction = _route_order(route, _route(row.text)) if route else 0
                if direction < 0 or (roles.get(row) and relatives.isdisjoint(roles[row])):
                    strongest_conflict = max(strongest_conflict, similarity)
                    continue
                directions[row] = direction
                scored.append((similarity, row))
            # Check each exchange before collapsing a thread to its best row.
            scored = _consistent_rows(topic, scored, dated=bool(anchors and not medium))
            scores = {}
            for similarity, row in scored:
                if row.thread_id not in scores or similarity > scores[row.thread_id][0]:
                    scores[row.thread_id] = (similarity, row)
            top = tuple(sorted(scores.values(), key=lambda pair: pair[0], reverse=True))
            if not detailed:
                top = top[:3]
            # Contradictions still compete with vague questions, so removing
            # one cannot promote a weak runner-up on the remaining clues.
            if relatives or route:
                top = tuple((s, row) for s, row in top if s - strongest_conflict >= MIN_MARGIN or
                            ((not relatives or roles[row]) and (not route or directions[row])))
            if not top:
                return finish(Ranking(()))
            if seasonal_event and not _season_evidence(top[0][1].text, anchors):
                return finish(Ranking(()))

            def supports_details(row):
                # Require one exchange to supply every detail, even when
                # there are several exchanges from the same conversation.
                vector = window[_question_key(row)]
                return all(_similarity(vector, clue) >= MIN_DIRECT for clue in detail)

            if detailed:
                # Equivalent descriptions may share no literal words. Require
                # direct support from the event and the full exchange instead.
                if _excludes_media(topic):
                    return finish(Ranking(()))
                subject = detail[0] if detail and event not in (topic, focus or activity) else None
                top = self._match_activity(day, activity, kinds, top, focus=focus, goal=goal,
                                           supports_details=supports_details, subject=subject, window=window,
                                           activities=activities, cancelled=cancelled)
                ranking = Ranking(top, bool(top and not kinds and _needs_support(topic, top[0][1].text)))
            else:
                # Plain dated media already has both cues. A literal bigram
                # from courtesy wording would reject synonyms like 照片 and 相片.
                ranking = Ranking(top, not medium and _needs_support(topic, top[0][1].text),
                                  dated_media_only=bool(medium))
            if detail and (not ranking.confident or (not detailed and not supports_details(top[0][1]))):
                return finish(Ranking(()))
            return finish(ranking)
        finally:
            self._lock.release()
