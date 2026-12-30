"""Pure, bounded explanations of the current search filters."""
from __future__ import annotations

import json
import re
import unicodedata


_FILTER_QUERY_PHRASES = frozenset((
    'what are we looking for',
    'what are we searching for',
    'what filters are active',
    'describe the current search',
    'explain the current search',
    '当前筛选条件是什么',
    '现在筛选了哪些条件',
    '现在在找什么',
    '解释当前查找条件',
    '当前search条件是什么',
    'what are the 当前筛选条件',
))
_COUNT_QUERY_PHRASES = frozenset((
    'how many', 'how many are there', 'how many did you find', 'how many in total',
    'how many results', 'how many results are there', 'how many matches',
    'how many photos', 'how many videos', 'how many photos are there',
    'how many videos are there', 'how many photos and videos',
    'how many of these are photos', 'how many of these are videos',
    'how many photos did you find', 'how many videos did you find',
    '多少项', '有多少项', '多少张', '有几张', '有多少张', '有多少结果',
    '有多少个结果', '找到了多少项', '一共多少', '一共有多少', '一共多少项',
    '一共有多少项', '一共有几项', '一共几张', '一共有几张', '那一共有几张',
    '一共多少张', '一共有多少张', '有几张照片', '有多少张照片', '一共有几张照片',
    '有几个视频', '有多少个视频', '有几段视频', '有多少段视频', '照片和视频各有多少',
    '其中有多少照片', '其中有多少视频', '有多少照片', '有多少视频', '一共几张照片',
))
# The Web client uses the same complete count questions when rejoining
# from a later page. Never strip an unrecognized condition from the tail.
_SPOKEN_COUNT = re.compile(
    r'(?:and )?how many(?: (?:photos|videos|results|matches))?(?: (?:are there|did you find|is that))?'
    r'(?: in total| altogether)?'
    r'|那?(?:一共|总共)?(?:有|找到(?:了)?)?(?:几|多少)'
    r'(?:张(?:照片)?|(?:个|段)视频|项(?:结果)?|个结果)(?:啊|呢|呀)?')
# "Are any of these videos?" asks about this set. "Any videos?" instead
# switches the media filter. Never consume an additional search condition.
_IN_RESULTS = re.compile(
    r'(?:are (?:any|some) of (?:these|those|them)|do (?:these|those)(?: results)? (?:include|contain)(?: any)?) '
    r'(?P<kind>photos|videos)'
    r'|are there (?:any )?(?P<within>photos|videos) in (?:these|those|the current) results'
    r'|那?(?:(?:[这那]些(?:结果)?|刚才的结果)(?:里(?:面)?|中)?|[这那]里面?|其中)'
    r'(?:有没有|有)(?P<zh>照片|视频)(?:吗|呢)?')
_EMPTY_QUERY_PHRASES = frozenset((
    'why no results',
    'why did you find nothing',
    'why are there no results',
    '为什么没找到',
    '怎么没有结果',
    '为什么没有结果',
    '为什么没有results',
))
_PREVIOUS_SEARCH = frozenset((
    'go back one search', 'go back to my previous search', 'go back to the previous search',
    'go back to the last search', 'back to the previous search', 'back to my previous search',
    'back to the previous results', 'go back to the previous results',
    'show the previous results', 'show me the previous results', 'undo the last search',
    '回到上一次搜索', '回到上次搜索', '返回上一次搜索', '回到上一次查找',
    '回到刚才的搜索', '回到刚才的结果', '回到上一组结果', '返回上一组结果', '上一组结果',
    '回到刚才的搜索结果', '还是刚才那组吧', '还是看刚才那组吧', '还是刚才那组',
    'go back to those results', 'take me back to the previous results',
    'take me back to my previous search', 'take me back to those results',
))
_TWO_SEARCHES_BACK = frozenset((
    'go back two searches', 'go back 2 searches', 'back two searches', 'back 2 searches',
    '回到上上次搜索', '回到上上一次搜索', '返回上上次搜索', '返回上上一次搜索',
    '回到上上次的搜索', '回到上上一次的搜索',
))
_FIRST_SEARCH = frozenset((
    'go back to the first search', 'go back to my first search', 'back to the first search',
    'go back to the original search', 'take me back to the first search', 'take me back to the original search',
    '回到最初的搜索', '回到第一次搜索', '回到最开始的搜索', '返回最初的搜索', '返回第一次搜索',
))
_LAST_MATCHES = frozenset((
    'go back to the last search with matches', 'go back to the last results with matches',
    'go back to the last search that worked', 'show me the last search with results',
    'show the last search with matches', 'back to the last matches',
    '回到上次有结果的搜索', '回到上一次有结果的搜索', '回到上次有结果的查找',
    '回到上次找到的结果', '回到上次有匹配的搜索', '回到刚才有结果的那次',
    'go back to the last search with results', 'show me the last search that had results',
    'show me the last search with matches', '还是看上次有结果的那组吧',
))
_UNDO_FILTER = frozenset((
    'undo the last filter', 'undo that last filter', 'undo my last filter',
    'undo the last filter change', 'undo my last filter change', 'undo that filter change',
    'undo that filter', 'undo this filter',
    '撤销上一次筛选', '撤销上次筛选', '撤销刚才的筛选', '撤销刚才的筛选条件',
    '把刚才那个筛选撤掉', '把刚才的筛选撤掉', '把上一个筛选撤掉',
    '刚刚那个筛选撤掉', '刚才那个筛选撤掉', '撤销这个筛选', '撤销刚刚的筛选',
))
_UNDO_STEP = frozenset((
    'undo that', 'undo that change', 'actually, undo that', 'actually undo that',
    'undo my last change', 'undo the last change',
    '撤销刚才那一步', '撤销刚才那步', '撤销上一步', '撤销刚才的操作', '撤销刚刚的操作',
    '把刚才那步撤销', '把刚才那一步撤销',
))
_RECENT_RESULTS = frozenset((
    '给我看刚才找到的那些', '再看看刚才找到的那些', 'show me what you just found',
))
_BOTH_REQUEST = re.compile(
    r'(?:(?:can|could|may) (?:i|we) see|(?:(?:can|could|would) you )?show (?:me|us)) both'
    r'|(?:那就?|还是)?(?:两种|两个)都(?:看(?:看)?|要)(?:吧|呢)?')
_TERMINAL_PUNCTUATION = frozenset('?!。？！.,;:，；：、')
_MAX_BYTES = 600


def _normalize_query(value: str) -> str:
    value = unicodedata.normalize('NFKC', value).casefold()
    value = ' '.join(value.split())
    return value.rstrip(''.join(_TERMINAL_PUNCTUATION)).strip()


def describe_count_query(words) -> bool:
    """Only a complete question about the current set can request a count."""
    if type(words) is not str:
        return False
    query = _normalize_query(words)
    return (query in _COUNT_QUERY_PHRASES or _SPOKEN_COUNT.fullmatch(query) is not None
            or _IN_RESULTS.fullmatch(query) is not None)


def explain_count(total, counts, filters, language, *, question=None):
    photos, videos, other = (counts.get(kind, 0) for kind in ('image', 'video', 'other'))
    if not total:
        result = '当前查找没有匹配项。' if language == 'zh' else 'This search has no matches.'
    elif language == 'zh':
        parts = [f'{photos} 张照片', f'{videos} 段视频']
        if other:
            parts.append(f'{other} 项其他素材')
        result = f'当前查找共 {total} 项，' + '、'.join(parts[:-1]) + '和 ' + parts[-1] + '。'
    else:
        def number(n, noun):
            return f'{n} {noun}' + ('' if n == 1 else 's')
        parts = [number(photos, 'photo'), number(videos, 'video')]
        if other:
            parts.append(number(other, 'other item'))
        result = ('This search has ' + number(total, 'result') + ', including ' +
                  ', '.join(parts[:-1]) + ' and ' + parts[-1] + '.')
    if question and (match := _IN_RESULTS.fullmatch(_normalize_query(question))):
        target = 'video' if (match['kind'] or match['within'] or match['zh']) in ('videos', '视频') else 'image'
        # Do not imply the library has none when the current media filter
        # excluded them. Wait for a separate request before changing scope.
        if filters.get('media') and target not in filters['media']:
            if language == 'zh':
                noun = '视频' if target == 'video' else '照片'
                result = f'当前筛选不含{noun}，共找到 {total} 项。'
                if filters['media'] in (['image'], ['video']):
                    chosen, unit = ('照片', '张') if target == 'video' else ('视频', '段')
                    result = f'现在只查{chosen}，找到 {total} {unit}。'
                result += f'说“只看{noun}”就能切换，其他条件不变。'
            else:
                noun = 'videos' if target == 'video' else 'photos'
                result = (f'The current filter excludes {noun}. '
                          f'Say “Only {noun}” to switch and keep your other filters.')
    return (result + ' ' + people_scope_notice(filters, language)).rstrip()


def _polite_query(words):
    if type(words) is not str:
        return ''
    normalized = _normalize_query(words)
    # Politeness is a complete optional token at either edge, never an
    # allowance for a request embedded in a larger action.
    for token in ('please', '请'):
        if normalized.startswith((token + ' ', token + ',')):
            normalized = normalized[len(token):].lstrip(', ')
        elif token == '请' and normalized.startswith(token):
            normalized = normalized[len(token):].strip()
        if normalized.endswith(' ' + token):
            normalized = normalized[:-len(token)].rstrip(', ')
    return normalized


_RESULT_DATE_QUESTIONS = {
    'all': frozenset((
        'what dates do these results cover', 'what dates do these cover',
        'what dates are recorded for these results', 'what is the date range of these results',
        'when were these taken', 'when were they taken', 'when did we take these', 'how far back do these go',
        'what are the earliest and latest dates', 'what are the first and last dates',
        '这些结果是什么时候的', '这些是什么时候拍的', '这些是哪天拍的',
        '最早和最晚是哪天拍的', '最早和最晚是什么时候', '这些结果从哪天到哪天',
        '这些结果的拍摄时间范围', '这些是从哪天到哪天拍的',
    )),
    'image': frozenset((
        'when were these photos taken', 'what date were these photos taken',
        'when were these pictures taken', 'what dates do these photos cover', 'when did we take these photos',
        '这些照片是什么时候拍的', '这些照片是哪天拍的', '这些照片是什么时候的',
        '这些照片最早和最晚是哪天拍的', '这些照片从哪天到哪天', '这些照片都是哪天拍的',
    )),
    'video': frozenset((
        'when were these videos taken', 'what date were these videos taken',
        'when were these videos recorded', 'what dates do these videos cover', 'when did we take these videos',
        '这些视频是哪天拍的', '这些视频是什么时候拍的', '这些视频是什么时候录的',
        '这些视频最早和最晚是哪天拍的', '这些视频从哪天到哪天',
    )),
}


_PEAK_EN = re.compile(
    r'(?:which|what) (?:day|date) (?:had|has) the most (photos|pictures|videos|results|matches)'
    r'|(?:(?:on )?(?:which|what) day|when) did (?:we|i) (?:take|shoot) the most (photos|pictures|videos)'
    r'|(?:(?:on )?(?:which|what) day|when) did (?:we|i) record the most (videos)'
    r'|(?:which|what) (?:is|was) the busiest day')
_PEAK_ZH = re.compile(
    r'(?:这些结果中|这些里面)?哪一?天(?:(?:拍的|拍了)?(照片|相片|视频)|录[的了](视频)|结果|拍得)?最多'
    r'|(?:这些)?(照片|相片|视频)哪一?天拍得最多|(?:这些)?(视频)哪一?天录得最多')


def _overview_question(words):
    query = _polite_query(words)
    if query.startswith('问') and _normalize_query(words).startswith('请问'):
        query = query[1:].lstrip(', ')
    if query and '\u3400' <= query[0] <= '\u9fff':
        query = query.replace(' ', '')
    return query


_VIDEO_SET = r'(?:all (?:of )?)?(?:these|those|the|our) (?:videos|clips)'
_WATCH_EN = r'(?:how long(?:(?: would| does| will) it take)?|how much time (?:do i|do we) need) to watch '
_WATCH_ZH = r'(?:需要|要|得)(?:多久|多长时间|几分钟|多少分钟)'
_VIDEO_TIME_EN = re.compile(
    rf'how long are {_VIDEO_SET}(?: in total| altogether| combined| together)?'
    rf'|{_WATCH_EN}{_VIDEO_SET}'
    rf"|what(?: is|['’]s) the (?:total|combined) (?:length|duration|running time) of {_VIDEO_SET}"
    r'|how (?:much video|many minutes of video) did (?:we|i) record')
_VIDEO_TIME_ZH = re.compile(
    rf'(?:看完(?:这些|那些)(?:视频|短片)|(?:把)?(?:这些|那些)(?:视频|短片)(?:全部?|都)?看完){_WATCH_ZH}'
    r'|(?:这些|那些|所有|这些结果里的?|找到的)(?:视频|短片)'
    r'(?:(?:加起来|合起来)?(?:一共|总共)?有?(?:多长(?:时间)?|多久|(?:几|多少)分钟)|的?总时长(?:是?多少|呢)?)')
_WATCH_FOLLOW = re.compile(
    rf'{_WATCH_EN}(?:them all|all of them)|(?:那|那么)?(?:全部?|都)看完(?:{_WATCH_ZH}|呢)')
_VIDEO_EDGE_EN = re.compile(
    r'(?:which (?:video|clip)|of these (?:videos|clips),? which|which of (?:these|those|the) (?:videos|clips))'
    r' is (?:the )?(?:longest|shortest)'
    r"|(?:which is|what(?: is|['’]s)|how long is|what about|how about) the (?:longest|shortest) (?:video|clip)")
_VIDEO_EDGE_ZH = re.compile(
    r'(?:那|这些里面|这里面|这些结果[里中])?,?(?:哪一?[段个条](?:视频|短片)(?:的?时长)?最[长短]'
    r'|(?:这些|那些)(?:视频|短片)[里中]?,?哪一?[段个条](?:时长)?最[长短]'
    r'|最[长短]的(?:视频|短片)(?:是哪一?[段个条]|有?多长(?:时间)?|有?多久|呢))')
_VIDEO_EDGE_FOLLOW = re.compile(
    r'(?:(?:what|how) about |and )the (?:longest|shortest)(?: one)?'
    r"|which(?: one)?(?: is|['’]s| runs) (?:the )?(?:longest|shortest)"
    r'|(?:那|那么)?(?:最[长短]的(?:一?[段个条])?呢|哪一?[段条]最[长短]呢?)')


def video_time_request(words):
    """Return the metric and whether the question needs a recent video topic."""
    query = _overview_question(words)
    if _VIDEO_TIME_EN.fullmatch(query) or _VIDEO_TIME_ZH.fullmatch(query):
        return 'total', False
    if _WATCH_FOLLOW.fullmatch(query):
        return 'total', True
    relative = bool(_VIDEO_EDGE_FOLLOW.fullmatch(query))
    if relative or _VIDEO_EDGE_EN.fullmatch(query) or _VIDEO_EDGE_ZH.fullmatch(query):
        return ('longest' if 'longest' in query or '最长' in query else 'shortest'), relative
    return None, False


def video_time_question(words):
    """Only the current results. Picks, positions and additional filters stay separate."""
    return video_time_request(words)[0] is not None


def preserves_video_topic(words):
    """A filter explanation or count can interrupt a comparison without replacing it."""
    if describe_filter_query(words):
        return True
    if not describe_count_query(words):
        return False
    # These are complete, closed count questions. A count about photos
    # (including the Chinese classifier 张) changes the subject.
    return not re.search(r'photo|照片|张', _normalize_query(words))


def explain_video_time(result, filters, language, *, metric='total'):
    from .result_explanation import duration_label
    videos = result['_media_counts']['video']
    known, seconds = result['_video_duration']
    missing = videos - known
    zh = language == 'zh'
    if filters.get('media') and 'video' not in filters['media']:
        reply = ('当前筛选不含视频。说“只看视频”就能切换，其他条件不变。' if zh else
                 'The current filter excludes videos. Say “Only videos” to switch and keep your other filters.')
    elif not videos:
        reply = '这次查找没有匹配的视频。' if zh else 'No videos matched this search.'
    elif not known:
        if zh:
            reply = f'本次找到的 {videos} 段视频没有记录时长。'
        elif videos == 1:
            reply = 'The matching video has no recorded length.'
        else:
            reply = f'None of the {videos} matching videos have a recorded length.'
    elif metric in ('longest', 'shortest'):
        seconds, ordinal, ties = result['_video_extremes'][metric]
        length = duration_label(seconds, language)
        page = (ordinal - 1) // result['page_size'] + 1
        if zh:
            position = f'第 {ordinal} 项' + (f'（第 {page} 页）' if page > 1 else '')
            label = '最长' if metric == 'longest' else '最短'
            amount = length if length.startswith(('约', '不到')) else ' ' + length
            if known == 1:
                fact = '只有一段视频' if videos == 1 else '只有一段视频记录了时长'
                reply = f'{fact}，在{position}，时长{amount}。'
            elif ties > 1:
                reply = f'有 {ties} 段视频并列{label}，每段{amount}。排在最前的是{position}。'
            else:
                reply = f'{label}的是{position}，时长{amount}。'
            if missing and known > 1:
                reply = f'只比较了有时长记录的 {known} 段视频。{reply}另有 {missing} 段没有记录时长。'
        else:
            position = f'item {ordinal}' + (f' on page {page}' if page > 1 else '')
            if known == 1:
                fact = 'only video' if videos == 1 else 'only video with a recorded length'
                reply = f'The {fact} is {position}. It lasts {length}.'
            elif ties > 1:
                reply = f'{ties} videos tie for {metric} at {length}. The first is {position}.'
            else:
                reply = f'The {metric} video is {position}. It lasts {length}.'
            if missing and known > 1:
                reply = ('I compared only videos with recorded lengths. ' + reply +
                         (' One has no recorded length.' if missing == 1 else f' {missing} have no recorded length.'))
    else:
        length = duration_label(seconds, language)
        if zh:
            amount = length if length.startswith(('约', '不到')) else ' ' + length
            if missing:
                reply = f'本次找到 {videos} 段视频，其中 {known} 段合计{amount}。另有 {missing} 段没有记录时长。'
            else:
                reply = f'本次找到 {videos} 段视频，{"总" if videos > 1 else ""}时长{amount}。'
        elif missing:
            reply = (f'Of the {videos} matching videos, {known} '
                     f'{"lasts" if known == 1 else "total"} {length}. '
                     + ('One has no recorded length.' if missing == 1 else f'{missing} have no recorded length.'))
        elif known == 1:
            reply = f'The matching video lasts {length}.'
        else:
            reply = f'The {known} matching videos total {length}.'
    return (reply + ' ' + people_scope_notice(filters, language)).rstrip()


_DATE_GAP = re.compile(
    r'how (?:many days|far) apart are (?:these (photos|pictures|videos|results)|the earliest and latest dates)'
    r'|(?:这些(照片|相片|视频|结果)|最早和最晚)(?:相隔|相差|隔了|差了)(?:几|多少)天')
_DATE_COUNT = re.compile(
    r'(?:on )?how many (?:different |distinct )?days did (?:we|i) (?:take (photos|pictures|videos)|record (videos))'
    r'|(?:这些(照片|相片|视频))?(?:一共|总共)?拍了(?:几|多少)天|这些(视频)(?:一共)?录了(?:几|多少)天')
_DATE_EDGE = re.compile(
    r'when was the (earliest|oldest|latest|newest|most recent) (?:(photo|picture) taken|(video|clip) (?:recorded|taken))'
    r'|what (?:was|is) the (earliest|latest|most recent) (?:recorded )?date'
    r'|(最早|最晚|最新)的(照片|相片|视频)是?(?:哪天|哪一天|什么时候)(?:拍摄?|录制?)的')


def date_summary_request(words):
    """Describe matching days without applying a filter or choosing a card."""
    query = _overview_question(words)
    scope = next((scope for scope, phrases in _RESULT_DATE_QUESTIONS.items() if query in phrases), None)
    if scope:
        return scope, 'span'
    if match := _PEAK_EN.fullmatch(query) or _PEAK_ZH.fullmatch(query):
        mode = 'peak'
    elif match := _DATE_GAP.fullmatch(query):
        mode = 'gap'
    elif match := _DATE_COUNT.fullmatch(query):
        mode = 'days'
    elif match := _DATE_EDGE.fullmatch(query):
        mode = 'first' if any(x in ('earliest', 'oldest', '最早') for x in match.groups()) else 'last'
    else:
        return None, None
    if any(x in ('photos', 'pictures', 'photo', 'picture', '照片', '相片') for x in match.groups()):
        return 'image', mode
    if any(x in ('videos', 'video', 'clip', '视频') for x in match.groups()):
        return 'video', mode
    return 'all', mode


def result_date_request(words):
    """Return the media scope and whether the question asks for the peak."""
    scope, mode = date_summary_request(words)
    return scope, mode == 'peak'


def result_date_scope(words):
    """Request recorded capture dates, never the requested filter bounds."""
    return result_date_request(words)[0]


# "First day of September" is a calendar expression and "the oldest one"
# needs an item choice. Neither is a request for all matches on a recorded day.
_DAY_EN = re.compile(
    r'(?:and )?(?:(?:(?:can|could|would) you )?(?:(?:just|only) )?show (?:me |us )?|(?:what|how) about |'
    r"(?:can|could) (?:i|we) (?:just )?see |let[’']s (?:just )?see )?"
    r'(?:(?:only|just) )?(?:(?:the )?(photos|pictures|videos|results|ones) (?:from|on) )?'
    r'(?:the )?(earliest|oldest|latest|most recent|newest) (?:recorded )?(?:day|date)(?: only)?')
_DAY_ZH = re.compile(
    r'(?:那就?|还是)?(?:帮我|给我|让我)?(?:只|就)?(?:看(?:看)?|显示)?'
    # 最近一天 can mean the past 24 hours. Require an explicit 那 for 最近.
    r'(最早|最晚|最近|最新)(?:(?:的)?那一?天|(?<!最近)的?一天)'
    r'(?:拍(?:摄)?|录(?:制)?)?(?:的(照片|相片|视频)?)?(?:吧|呢|好吗|可以吗)?')
_SHOW_PEAK_EN = re.compile(
    r'(?:and )?(?:(?:(?:can|could|would) you )?(?:(?:just|only) )?show (?:me |us )?|(?:what|how) about |'
    r'(?:only|just) )(?:the )?(?:busiest day|day with the most (photos|pictures|videos|results))')
_SHOW_PEAK_ZH = re.compile(
    r'(?:那就?|还是)?(?:帮我|给我|让我)?(?:只|就)?(?:看看?|显示)(?:拍的)?(照片|相片|视频|结果)最多的那一?天(?:吧|呢|好吗|可以吗)?')


def capture_day_request(words):
    """Return (edge, optional media) only for a complete result-day filter."""
    query = _polite_query(words)
    if match := _DAY_EN.fullmatch(query):
        media, edge = match.groups()
    elif match := _DAY_ZH.fullmatch(query.replace(' ', '')):
        edge, media = match.groups()
    elif match := _SHOW_PEAK_EN.fullmatch(query) or _SHOW_PEAK_ZH.fullmatch(query.replace(' ', '')):
        edge, media = 'peak', match[1]
    else:
        return None
    kind = {'photos': 'image', 'pictures': 'image', '照片': 'image', '相片': 'image',
            'videos': 'video', '视频': 'video', 'results': 'all', '结果': 'all'}.get(media)
    if edge != 'peak':
        edge = 'first' if edge in ('earliest', 'oldest', '最早') else 'last'
    return edge, kind


def describe_filter_query(words) -> bool:
    """Recognize only a complete, closed request to explain active filters."""
    return _polite_query(words) in _FILTER_QUERY_PHRASES


def search_history_action(words):
    """Only an explicit whole utterance can replace all current search filters."""
    query = _polite_query(words)
    query = re.sub(r'^(?:can|could|would) (?:we|you|i) (?:please )?', '', query)
    query = re.sub(r'^(?:能不能|能|可以)(?=回到|返回|撤销|给我看|把)', '', query)
    if query.startswith(('回到', '返回', '撤销', '给我看', '把', '刚刚那个筛选', '刚才那个筛选')):
        query = query.removesuffix('吗').removesuffix('吧')
    if query in _PREVIOUS_SEARCH:
        return 'previous'
    if query in _TWO_SEARCHES_BACK:
        return 'two_back'
    if query in _FIRST_SEARCH:
        return 'first'
    if query in _LAST_MATCHES:
        return 'matches'
    if query in _UNDO_FILTER:
        return 'filter'
    if query in _UNDO_STEP:
        return 'step'
    if query in _RECENT_RESULTS:
        return 'recent'
    return None


def asks_for_both(words):
    """The caller still needs two comparable searches to resolve 'both'."""
    return _BOTH_REQUEST.fullmatch(_polite_query(words)) is not None


def describe_empty_query(words) -> bool:
    """Recognize only a complete, closed question about an empty result set."""
    if type(words) is not str:
        return False
    normalized = _normalize_query(words)
    for token in ('please', '请'):
        if normalized.startswith(token + ' '):
            normalized = normalized[len(token):].strip()
        elif token == '请' and normalized.startswith(token):
            normalized = normalized[len(token):].strip()
        if normalized.endswith(' ' + token):
            normalized = normalized[:-len(token)].strip()
        elif token == '请' and normalized.endswith(token):
            normalized = normalized[:-len(token)].strip()
    return normalized in _EMPTY_QUERY_PHRASES


def _safe_text(value) -> str:
    if type(value) is not str:
        return ''
    # Replace lone surrogates so the final value always encodes as valid UTF-8.
    return value.encode('utf-8', 'replace').decode('utf-8')


def _quoted(value: str, budget: int) -> str:
    """JSON-quote a value within a UTF-8 byte budget, marking any excerpt."""
    value = _safe_text(value)
    full = json.dumps(value, ensure_ascii=False)
    if len(full.encode('utf-8')) <= budget:
        return full
    suffix = '…'
    room = max(2, budget - len(suffix.encode('utf-8')))
    # Work in code points, testing the encoded JSON because controls expand to
    # six bytes and non-ASCII characters have different UTF-8 widths.
    low, high = 0, len(value)
    while low < high:
        middle = (low + high + 1) // 2
        candidate = json.dumps(value[:middle], ensure_ascii=False)
        if len(candidate.encode('utf-8')) <= room:
            low = middle
        else:
            high = middle - 1
    quoted = json.dumps(value[:low], ensure_ascii=False)
    # budget is chosen large enough for the two quote marks and excerpt mark.
    return quoted + suffix


def _ids(value, *, nested=False):
    if nested:
        value = value.get('ids', []) if type(value) is dict else []
    return value if type(value) is list else []


def _labels(filters, interpretation, facet):
    selected = _ids(filters.get(facet, []), nested=facet in ('people', 'tags'))
    rows = interpretation.get(facet, []) if type(interpretation) is dict else []
    if type(rows) is not list:
        rows = []
    found = []
    seen = []
    for row in rows:
        if type(row) is not dict or row.get('id') not in selected:
            continue
        ident = row.get('id')
        if ident in seen:
            continue
        label = row.get('label')
        if type(label) is not str:
            continue
        seen.append(ident)
        found.append(label)
    return selected, found


def _preview(selected, labels, *, zh, label_budget):
    pieces = [_quoted(label, label_budget) for label in labels[:2]]
    if not pieces:
        pieces.append('名称不可用' if zh else 'names unavailable')
    remaining = max(0, len(selected) - len(labels[:2]))
    if remaining:
        pieces.append(('另' if zh else '+') + str(remaining) + ('项' if zh else ' more'))
    return ', '.join(pieces)


def _text_clause(value, *, zh, text_budget):
    label = '匹配文字' if zh else 'Text phrase'
    if type(value) is not str:
        return (f'{label}: active (value unavailable)' if not zh else
                f'{label}：已启用（内容不可用）')
    quoted = _quoted(value, text_budget)
    excerpt = len(json.dumps(_safe_text(value), ensure_ascii=False).encode('utf-8')) > text_budget
    if zh:
        return f'{label}：{"摘录" if excerpt else ""}{quoted}'
    return f'{label}: {"excerpt " if excerpt else ""}{quoted}'


def _render(filters, interpretation, *, zh, label_budget=96, text_budget=128):
    clauses = []
    if 'media' in filters:
        media = filters.get('media')
        kinds = [x for x in media if x in ('image', 'video', 'other')] if type(media) is list else []
        names = ({'image': '照片', 'video': '视频', 'other': '其他媒体'} if zh else
                 {'image': 'images', 'video': 'videos', 'other': 'other media'})
        value = ', '.join(names[item] for item in kinds) if kinds else ('未指定' if zh else 'unspecified')
        clauses.append(f'媒体类型：{value}' if zh else f'Media kind: {value}')
    if 'date' in filters:
        date = filters.get('date')
        start = _safe_text(date.get('from')) if type(date) is dict and date.get('from') is not None else None
        end = _safe_text(date.get('to')) if type(date) is dict and date.get('to') is not None else None
        lower = start or ('无下界' if zh else 'no lower bound')
        upper = end or ('无上界' if zh else 'no upper bound')
        clauses.append((f'拍摄日期（含边界）：{lower} 至 {upper}' if zh else
                        f'Capture dates (inclusive): {lower} through {upper}'))
    for facet, label_en, label_zh in (
            ('people', 'People', '人物'),
            ('tags', 'Tags', '标签')):
        if facet not in filters:
            continue
        raw = filters.get(facet)
        selected = _ids(raw, nested=True)
        mode = raw.get('match') if type(raw) is dict else None
        mode_en = 'all' if mode == 'all' else 'any'
        mode_zh = '全部匹配' if mode == 'all' else '任一匹配'
        names = _preview(*_labels(filters, interpretation, facet), zh=zh,
                         label_budget=label_budget)
        count = len(selected)
        clauses.append((f'{label_zh}：{mode_zh}，{count}项（{names}）' if zh else
                        f'{label_en}: {mode_en} of {count} ({names})'))
    if 'locations' in filters:
        selected, labels = _labels(filters, interpretation, 'locations')
        names = _preview(selected, labels, zh=zh, label_budget=label_budget)
        clauses.append((f'地点：{len(selected)}项（{names}）' if zh else
                        f'Locations: {len(selected)} ({names})'))
    if 'text' in filters:
        clauses.append(_text_clause(filters.get('text'), zh=zh, text_budget=text_budget))
    if 'descriptive' in filters:
        raw = filters.get('descriptive')
        concepts = raw.get('concepts', []) if type(raw) is dict else []
        concepts = concepts[:6] if type(concepts) is list else []
        surfaces = [item['surface'] for item in concepts
                    if type(item) is dict and type(item.get('surface')) is str]
        preview = _preview([None] * len(concepts), surfaces, zh=zh, label_budget=label_budget)
        clauses.append((f'描述线索：全部{len(concepts)}项，查找说明或回忆（{preview}）' if zh else
                        f'Descriptive clues: all {len(concepts)}, requiring captions or notes ({preview})'))
    if not clauses:
        return '当前没有查找筛选条件。' if zh else 'No search filters are active.'
    return ('当前筛选条件：' if zh else 'Active search filters: ') + '; '.join(clauses)


def explain_filters(filters, interpretation, language, *, max_bytes=_MAX_BYTES) -> str:
    """Explain active filter slots using only the supplied current snapshot.

    The formatter does not change either input, infer identities, or inspect
    results. Its fixed clauses survive even when previews need truncation.
    """
    if type(max_bytes) is not int or not 300 <= max_bytes <= _MAX_BYTES:
        raise ValueError('Invalid explanation budget')
    filters = filters if type(filters) is dict else {}
    interpretation = interpretation if type(interpretation) is dict else {}
    zh = language == 'zh'
    # Keep ordinary reviewed names intact when the whole summary permits it.
    # Reduce only variable previews, each of which marks truncation, while
    # preserving every fixed filter clause.
    for label_budget, text_budget in (
            (96, 128), (72, 96), (48, 64), (32, 48), (22, 32), (12, 16), (8, 8)):
        result = _render(filters, interpretation, zh=zh,
                         label_budget=label_budget, text_budget=text_budget)
        if len(result.encode('utf-8')) <= max_bytes:
            return result

    # For malformed oversized fixed fields, discard values rather than shorten
    # them and accidentally describe a different exact filter.
    fields = ('media', 'date', 'people', 'tags', 'locations', 'text', 'descriptive')
    if zh:
        labels = {'media': '媒体类型', 'date': '拍摄日期（含边界）', 'people': '人物',
                  'tags': '标签', 'locations': '地点', 'text': '匹配文字', 'descriptive': '描述线索'}
        clauses = [f'{labels[key]}：已启用' for key in fields if key in filters]
        result = '当前筛选条件：' + '；'.join(clauses)
    else:
        labels = {'media': 'Media kind', 'date': 'Capture dates (inclusive)', 'people': 'People',
                  'tags': 'Tags', 'locations': 'Locations', 'text': 'Text phrase', 'descriptive': 'Descriptive clues'}
        clauses = [f'{labels[key]}: active' for key in fields if key in filters]
        result = 'Active search filters: ' + '; '.join(clauses)
    return result


def people_scope_notice(filters, language) -> str:
    """Describe identity evidence, without claiming measured review coverage."""
    people = filters.get('people') if type(filters) is dict else None
    if type(people) is not dict or type(people.get('ids')) is not list or not people['ids']:
        return ''
    zh = language == 'zh'
    result = ('人物检索只使用已确认的标注；尚未确认的照片或视频可能遗漏。' if zh else
              'People search uses confirmed assignments only; unreviewed photos or videos may be missing.')
    if people.get('match') == 'all' and len(people['ids']) > 1:
        result += (' 所选人物须在同一项中均有确认标注。' if zh else
                   ' All selected people must be confirmed in the same item.')
    return result


def no_results_guidance(filters, language) -> str:
    """Give bounded, non-speculative guidance for the current empty search."""
    filters = filters if type(filters) is dict else {}
    zh = language == 'zh'
    media = filters.get('media')
    if media == ['video']:
        english_kind, chinese_kind = 'videos', '视频'
    elif media == ['image']:
        english_kind, chinese_kind = 'photos', '照片'
    else:
        english_kind, chinese_kind = 'photos or videos', '照片或视频'
    if 'date' in filters:
        if zh:
            result = (f'没有找到符合条件且已记录拍摄日期的{chinese_kind}。日期搜索会排除未记录拍摄日期的项目。'
                      '说“不限日期”可仅移除日期筛选并保留其他条件。')
        else:
            result = (f'No matching {english_kind} with a recorded capture date were found. '
                      'Items without a capture date are excluded from date searches. '
                      'Say "any date" to remove only the date filter and keep the other conditions.')
    elif 'text' in filters:
        if zh:
            result = (f'没有找到符合条件的{chinese_kind}。'
                      '说“不限内容”可仅移除内容筛选并保留其他条件。')
        else:
            result = (f'No matching {english_kind} were found. '
                      'Say "any text" to remove only the text filter and keep the other conditions.')
    elif 'descriptive' in filters:
        result = ('没有找到符合全部描述线索的说明或回忆。可以补充线索，或说“不限描述”仅移除描述条件。'
                  if zh else 'No captions or notes matched all descriptive clues. Add another clue, '
                  'or say "any description" to remove only the descriptive conditions.')
    elif zh:
        result = f'没有找到符合条件的{chinese_kind}。可以问“现在筛选了哪些条件”查看当前筛选条件。'
    else:
        result = f'No matching {english_kind} were found. Ask "what filters are active" to review the current filters.'
    scope = people_scope_notice(filters, language)
    if scope:
        result += ' ' + scope
    if 'descriptive' in filters:
        clue = (' 可按检索条件中的原文说：去掉“某条线索”线索。其余条件会保留。'
                if zh else ' To drop one descriptive clue, use its exact wording from the search conditions: '
                'remove the "clue wording" clue. Other conditions stay active.')
        if len((result + clue).encode('utf-8')) <= _MAX_BYTES:
            result += clue
    # Fixed strings are already small, but preserve the same hard reply bound
    # if future wording changes exceed the transport limit.
    if len(result.encode('utf-8')) <= _MAX_BYTES:
        return result
    return (f'没有找到符合条件的{chinese_kind}。' if zh else
            f'No matching {english_kind} were found.') + (' ' + scope if scope else '')
