"""Bounded, server-owned followups over the latest displayed memory cards."""
from dataclasses import dataclass
from datetime import datetime
import re
import sqlite3
import uuid

from .assistant_memory_discovery import MAX_RESULTS
from .assistant_saved_memory_tool import (AssistantSavedMemoryOutcome,
                                         _context_revision,
                                         _reference_payload)
from .service import AccessDenied
from .transport import TransportError


_ZH_NUMBER = {
    '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6,
    '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12,
}
_EN_NUMBER = {
    'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5,
    'sixth': 6, 'seventh': 7, 'eighth': 8, 'ninth': 9, 'tenth': 10,
    'eleventh': 11, 'twelfth': 12,
}
_TERMINAL = '。！？!?.,，；;：:、…'
_ZH_POSITION = r'第 *(?P<number>[0-9]+|' + '|'.join(_ZH_NUMBER) + r') *(?:个|篇|段|本)'
_ZH_KIND = r'(?P<noun>回忆录|回忆|故事)'
_EN_POSITION = r'(?P<number>[0-9]+(?:st|nd|rd|th)|' + '|'.join(_EN_NUMBER) + r')'
_EN_ACTION_POSITION = r'(?P<number>[0-9]+(?:st|nd|rd|th)?|' + '|'.join(_EN_NUMBER) + r')'
_EN_KIND = r'(?P<noun>saved memory|story|memoir)'


@dataclass(frozen=True, slots=True)
class SavedMemoryFollowup:
    mode: str
    ordinal: int | None = None
    kind: str | None = None


def _trim(text):
    return text.strip().rstrip(_TERMINAL).rstrip()


def _ordinal(raw):
    ordinal_match = re.fullmatch(r'([0-9]+)(?:st|nd|rd|th)', raw)
    if ordinal_match is not None:
        digits = ordinal_match.group(1)
        end = int(digits[-2:])
        suffix = 'th' if 11 <= end <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(end % 10, 'th')
        if not raw.endswith(suffix):
            return None
        raw = digits
    if raw.isascii() and raw.isdecimal():
        try:
            return int(raw)
        except ValueError:
            return 13
    return _ZH_NUMBER.get(raw, _EN_NUMBER.get(raw, 13))


def _kind(noun):
    noun = noun.removeprefix('saved ')
    if noun in ('故事', 'story', 'stories'):
        return 'story'
    if noun in ('回忆录', 'memoir', 'memoirs'):
        return 'memoir'
    return None


def _numbered(value, patterns):
    for pattern, mode in patterns:
        match = re.fullmatch(pattern, value)
        if match:
            ordinal = _ordinal(match['number'])
            if ordinal is not None:
                return SavedMemoryFollowup(mode, ordinal, _kind(match['noun']))
            return None
    return None


def parse_saved_memory_followup(text):
    """Recognize only the documented read-only followup utterances."""
    if type(text) is not str:
        return None
    value = _trim(text.casefold())
    overview = (re.fullmatch(rf'(?:请|能不能|可以)?介绍(?:一下)?这些{_ZH_KIND}(?:吗)?', value)
                or re.fullmatch(r'(?:introduce|tell me about) these (?:saved )?(?P<noun>memories|stories|memoirs)', value))
    if overview:
        return SavedMemoryFollowup('overview', kind=_kind(overview['noun']))
    if value in {'有哪些章节', 'what chapters does it have'}:
        return SavedMemoryFollowup('outline')
    zh_item = _ZH_POSITION + _ZH_KIND
    en_item = rf'the {_EN_POSITION} (?P<noun>saved memory|(?:saved )?(?:story|memoir))'
    return _numbered(value, (
        (rf'{zh_item}(?:讲|说)了什么', 'preview'),
        (rf'{zh_item}有哪些章节', 'outline'),
        (rf"what(?: is|['’]s) {en_item} about", 'preview'),
        (rf'what chapters does {en_item} have', 'outline'),
        (rf'what chapters are in {en_item}', 'outline'),
    ))


def parse_memory_continuation(text):
    """Only for a request carrying the current saved-card parent."""
    if type(text) is not str:
        return None
    value = _trim(text.casefold())
    if (re.fullmatch(r'(?:那|那么)?它(?:讲|说)了什么', value)
            or re.fullmatch(r"(?:and )?what(?: is|['’]s) it about", value)):
        return SavedMemoryFollowup('preview')
    if value in {'它有哪些章节', '那它有哪些章节', '那有哪些章节', 'what chapters are in it',
                 'and what chapters does it have'}:
        return SavedMemoryFollowup('outline')
    position = (re.fullmatch(rf'(?:那|那么)?{_ZH_POSITION}呢', value)
                or re.fullmatch(rf'(?:what about|how about|and) the {_EN_POSITION} one', value))
    if position:
        ordinal = _ordinal(position['number'])
        if ordinal is not None:
            return SavedMemoryFollowup('same_question', ordinal)
    return None


def parse_saved_memory_action(text):
    """Recognize a complete read-only request; never extract a command substring."""
    if type(text) is not str:
        return None
    value = _trim(text.casefold())
    if value == '朗读开篇':
        return SavedMemoryFollowup('read_opening')
    single = re.fullmatch(r'(打开|读)这(个故事|篇回忆|本回忆录)', value)
    if single:
        mode = 'open' if single[1] == '打开' else 'read_opening'
        return SavedMemoryFollowup(mode, kind=_kind(single[2][1:]))
    single = re.fullmatch(rf'(open|read) this {_EN_KIND}', value)
    if single:
        mode = 'open' if single[1] == 'open' else 'read_opening'
        return SavedMemoryFollowup(mode, kind=_kind(single['noun']))
    zh_item = _ZH_POSITION + _ZH_KIND
    en_item = rf'(?:the )?{_EN_ACTION_POSITION} {_EN_KIND}'
    return _numbered(value, (
        (rf'(?:请|帮我)?(?:打开|查看){zh_item}', 'open'),
        (rf'(?:请|帮我)?(?:读|朗读|读一下|读一读){zh_item}(?:的开篇|开篇)?', 'read_opening'),
        (rf'(?:please )?open {en_item}', 'open'),
        (rf'(?:please )?read {en_item}(?: opening)?', 'read_opening'),
    ))


def _reply(mode, count, ordinal, locale):
    if locale == 'zh':
        if mode in {'open', 'read_opening'}:
            return (f'已选中第 {ordinal} 条回忆，可以打开阅读。' if mode == 'open' else
                    f'可以朗读第 {ordinal} 条回忆的开篇。')
        if mode == 'overview':
            return f'已按当前显示的 {count} 条已保存回忆整理概览；内容仅对应当前显示列表。'
        if mode == 'preview':
            return f'已根据当前显示列表第 {ordinal} 条已保存回忆提供原文摘录。'
        return f'已根据当前显示列表第 {ordinal} 条已保存回忆整理章节目录。'
    if mode == 'overview':
        return f'Overview of the {count} currently displayed saved memories; this uses only the displayed list.'
    if mode in {'open', 'read_opening'}:
        return (f'Item {ordinal} is ready to open.' if mode == 'open' else
                f'The opening of item {ordinal} is ready to read aloud.')
    if mode == 'preview':
        return f'Original excerpt for item {ordinal} in the currently displayed saved memory list.'
    return f'Chapter outline for item {ordinal} in the currently displayed saved memory list.'


def resolve_memory_question(question, exchange, summary, now):
    """Carry only a successful excerpt/outline between adjacent fresh questions."""
    from .search_pending import PENDING_TTL_SECONDS

    if question.mode != 'same_question' and (
            question.mode not in ('preview', 'outline') or question.ordinal is not None):
        return question
    cards = exchange['cards']
    if (not cards or summary.get('kind') != 'results' or
            summary.get('reply') != exchange.get('reply') or summary.get('effect') is not None):
        return question
    stamp = datetime.fromisoformat(exchange['created_at']).timestamp()
    if not 0 <= now - stamp <= PENDING_TTL_SECONDS:
        return question
    prior = (parse_saved_memory_followup(exchange['input_text'])
             or parse_memory_continuation(exchange['input_text']))
    if not prior or prior.mode not in ('preview', 'outline', 'same_question'):
        return question
    # v1 retains a generic server reply and opaque refs, never a new focus
    # field. Match the complete known reply, never numbers in free text.
    # Corrections, refusals and action proposals cannot supply a focus.
    for pos, card in enumerate(cards, 1):
        if prior.ordinal not in (None, pos) or prior.kind not in (None, card['type']):
            continue
        for mode in ('preview', 'outline'):
            if prior.mode not in (mode, 'same_question'):
                continue
            if any(summary['reply'] == _reply(mode, len(cards), pos, lang) for lang in ('zh', 'en')):
                if question.mode == 'same_question':
                    return SavedMemoryFollowup(mode, question.ordinal)
                return SavedMemoryFollowup(question.mode, pos, card['type'])
    return question


def _clarification(library, locale, reply):
    return AssistantSavedMemoryOutcome(library_id=library, locale=locale,
        clarification=True, reply=reply, references=(), total=0,
        has_more=False, context_revision=None)


def _clip_source(value, limit=240):
    if type(value) is not str:
        raise TransportError(503, 'Saved memory unavailable')
    # Python slices code points, so clipping cannot split a UTF-8 sequence.
    return value[:limit]


class AssistantMemoryFollowupTool:
    """Hydrate and project one exact, currently authorized card cohort."""

    def run(self, access, token, library, locale, mode, references, ordinal=None, *, expected_kind=None):
        from .assistant_memory_discovery import AssistantMemoryDiscovery, MemoryReference
        from .service import AccessService

        if (type(mode) is not str or mode not in {'overview', 'preview', 'outline', 'open', 'read_opening', 'same_question'}
                or expected_kind not in (None, 'story', 'memoir')):
            raise TransportError(400, 'Invalid saved-memory followup')
        if type(references) is not list or len(references) > MAX_RESULTS:
            return _clarification(library, locale, '请先搜索并显示要查看的已保存回忆。'
                if locale == 'zh' else 'Search for saved memories first and show the results.')
        if not references:
            return _clarification(library, locale, '请先搜索并显示要查看的已保存回忆。'
                if locale == 'zh' else 'Search for saved memories first and show the results.')

        payloads = []
        identities = set()
        for reference in references:
            if (type(reference) is not dict or set(reference) !=
                    {'type', 'id', 'revision', 'fingerprint'} or
                    type(reference.get('type')) is not str or
                    reference.get('type') not in {'story', 'memoir'} or
                    type(reference.get('id')) is not str or
                    type(reference.get('revision')) is not str or
                    reference.get('revision') != reference.get('fingerprint') or
                    re.fullmatch(r'[0-9a-f]{64}', reference['revision']) is None):
                raise TransportError(404, 'Saved memory unavailable')
            try:
                ident = uuid.UUID(reference['id'])
                if ident.version != 4 or str(ident) != reference['id']:
                    raise ValueError()
            except (ValueError, TypeError, AttributeError):
                raise TransportError(404, 'Saved memory unavailable') from None
            identity = (reference['type'], reference['id'])
            if identity in identities:
                raise TransportError(404, 'Saved memory unavailable')
            identities.add(identity)
            payloads.append(reference)

        action = mode in {'open', 'read_opening'}
        choice_reply = None
        if ordinal is None:
            if mode == 'outline' and len(payloads) != 1:
                return _clarification(library, locale,
                    '请先搜索并只显示一条已保存回忆，再询问章节。' if locale == 'zh' else
                    'Search again and display one saved memory before asking for its chapters.')
            selected = 0 if len(payloads) == 1 else None
            if action and selected is None:
                choice_reply = (f'你想选择哪一条？当前有 {len(payloads)} 条回忆，可以说“读第二段回忆”或“打开第一段回忆”。'
                    if locale == 'zh' else
                    f'Which one? There are {len(payloads)} memories. Say “read the second saved memory” or “open the first saved memory”.')
        else:
            if type(ordinal) is not int or not 1 <= ordinal <= 12 or ordinal > len(payloads):
                if not action:
                    return _clarification(library, locale,
                        '这个序号不在当前显示列表中；请先重新搜索。' if locale == 'zh' else
                        'That number is outside the displayed list. Search again first.')
                selected = None
                choice_reply = (f'当前只有 {len(payloads)} 条回忆，请选择列表中的序号。' if locale == 'zh' else
                    f'There are {len(payloads)} memories. Choose a number from this list.')
            else:
                selected = ordinal - 1

        try:
            with access.connection_factory() as connection:
                domain = AccessService(connection, clock=access.clock,
                    memory_groups_enabled=access.memory_groups_enabled)
                domain.library_principal(token, library)
                version = connection.execute('PRAGMA data_version').fetchone()[0]
                reader = AssistantMemoryDiscovery(domain)
                projected = []
                selected_detail = None
                selected_child_titles = None
                for index, reference in enumerate(payloads):
                    kind = reference['type']
                    detail_reader = reader.stories if kind == 'story' else reader.books
                    detail = detail_reader.get(token, library, reference['id'])
                    numeric_revision = detail.get('revision')
                    payload = reader.read_reference(token, library, kind,
                        reference['id'], numeric_revision, reference['revision'])
                    title = payload.get('title')
                    if kind == 'story':
                        chapters = payload.get('chapters')
                        if type(chapters) is not list:
                            raise ValueError('invalid current story')
                        first_text = (chapters[0].get('narration', '')
                            if chapters and type(chapters[0]) is dict else '')
                        children = None
                    else:
                        introduction = payload.get('introduction')
                        child_refs = payload.get('stories')
                        if type(child_refs) is not list:
                            raise ValueError('invalid current memoir')
                        first_text = introduction if type(introduction) is str else ''
                        children = []
                        for child in child_refs:
                            current = reader.stories.get(token, library, child['id'])
                            if current.get('revision') != child.get('revision'):
                                raise TransportError(409, 'Saved memory changed; refresh before reading')
                            children.append(current['title'])
                    if type(title) is not str or not title.strip():
                        raise ValueError('invalid current memory title')
                    excerpt = _clip_source(first_text or title)
                    ref = MemoryReference(kind, reference['id'], numeric_revision,
                        reference['revision'], title, excerpt)
                    projected.append(ref)
                    if index == selected:
                        selected_detail = payload
                        selected_child_titles = children
                if connection.execute('PRAGMA data_version').fetchone()[0] != version:
                    raise TransportError(409, 'Saved memory changed; refresh before reading')
        except TransportError as exc:
            if exc.status in (401, 403, 404):
                raise TransportError(404, 'Saved memory unavailable') from None
            raise
        except AccessDenied:
            raise TransportError(404, 'Saved memory unavailable') from None
        except (sqlite3.Error, AttributeError, IndexError, KeyError,
                TypeError, ValueError):
            raise TransportError(503, 'Saved memory unavailable') from None

        count = len(projected)
        # Positions always refer to the complete visible order. Never filter
        # and renumber a mixed list to satisfy a mismatched noun. Revalidate
        # the whole cohort even when asking for a correction.
        if mode == 'same_question':
            choice_reply = (f'想看原文还是目录？可以说“第{ordinal}段回忆讲了什么”或“第{ordinal}段回忆有哪些章节”。'
                if locale == 'zh' else
                f'Would you like an excerpt or a chapter list for item {ordinal}? Please include the number.')
        elif expected_kind and mode == 'overview' and any(ref.kind != expected_kind for ref in projected):
            choice_reply = ('列表里还有其他类型的回忆。请按显示的编号选择，或说“介绍这些回忆”。'
                if locale == 'zh' else
                'The list includes another kind of memory. Choose a number or say “introduce these memories”.')
        elif expected_kind and selected is not None and projected[selected].kind != expected_kind:
            actual = projected[selected].kind
            label = '故事' if actual == 'story' else '回忆录'
            choice_reply = (f'第 {selected + 1} 项是{label}。请核对编号和类型后再试。'
                if locale == 'zh' else
                f'Item {selected + 1} is a {actual}. Check the number and type, then try again.')
            selected = None
        elif mode == 'preview' and selected_detail is None:
            choice_reply = ('你指的是哪一条？可以说“第二段回忆讲了什么”。' if locale == 'zh' else
                'Which item do you mean? Try “What is the second saved memory about?”')
        elif mode == 'preview':
            source = (selected_detail['introduction'] if projected[selected].kind == 'memoir'
                      else selected_detail['chapters'][0]['narration'])
            excerpt = _clip_source(source or projected[selected].title)
            projected[selected] = MemoryReference(projected[selected].kind,
                projected[selected].id, projected[selected].revision,
                projected[selected].source_revision, projected[selected].title, excerpt)
        elif mode == 'outline':
            if selected_detail is None:
                return _clarification(library, locale, '请先搜索并显示要查看的已保存回忆。'
                    if locale == 'zh' else 'Search for saved memories first and show the results.')
            titles = (selected_child_titles if projected[selected].kind == 'memoir' else
                      [item['title'] for item in selected_detail['chapters']])
            lines = ['章节目录：'] if locale == 'zh' else ['Chapters:']
            lines.extend(f'{index}. {title}' for index, title in enumerate(titles, 1))
            excerpt = _clip_source('\n'.join(lines))
            projected[selected] = MemoryReference(projected[selected].kind,
                projected[selected].id, projected[selected].revision,
                projected[selected].source_revision, projected[selected].title, excerpt)

        immutable = tuple(projected)
        return AssistantSavedMemoryOutcome(library_id=library, locale=locale,
            clarification=False, reply=choice_reply or _reply(mode, count,
                None if selected is None else selected + 1, locale),
            references=immutable, total=count, has_more=False,
            context_revision=_context_revision(library, count,
                [_reference_payload(item) for item in immutable]),
            action_type=mode if action and selected is not None else None,
            action_ordinal=selected if action and selected is not None else None)
