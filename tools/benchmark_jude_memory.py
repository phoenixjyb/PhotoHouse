"""Offline comparison on fixed, generated topics through Jude's actual HTTP handler.

No network, live configuration, external history, user-supplied cases or model
download. Use the existing server test environment. See docs/LOCAL_AGENT_RUNTIME.md.
"""
import argparse
import asyncio
from contextlib import AsyncExitStack, nullcontext
import hashlib
import json
import math
import os
from pathlib import Path
import random
import statistics
import sys
import time
import unicodedata
import uuid

TOOLS = Path(__file__).resolve().parent
SERVER = TOOLS.parent / 'server'
SUITES = {
    'original': ('jude_topics.json', 'a7966adb6e63f08e67d5f7b7f619264ce6922c869695f543abe4e95fc214bc66'),
    'family': ('jude_family_topics.json', '448ae7b1b0b94dd8d224e5a1c5e451d32e410c9a46e0d7b61b92e6d74348b8e1'),
    'same-day': ('jude_same_day.json', '868a03a2065a9d733da7b08a0899f3961324986fe86adea7bb8302cf228eedb2'),
    'purpose': ('jude_purpose.json', 'a1f08813fb36a05533827c88f7deb93ce8f233e36f8d9b725fdd14dec8b6c9f3'),
    'implied': ('jude_implied.json', 'bcc7be3c9597f6e5fe3b5ce1801a2af79df8dcff315721fc9b22a5c0bb405b5d'),
}
DAY_SUITES = ('same-day', 'purpose', 'implied')
RECALL = 'X-PhotoHouse-Thread-Recall'
VECTORS = 'X-PhotoHouse-Question-Vectors'


def _offline(event, args):
    if event in {'socket.connect', 'socket.bind', 'socket.getaddrinfo', 'socket.sendto', 'socket.sendmsg'}:
        raise PermissionError('Jude benchmark is offline')


def _ms(start):
    return round(1000 * (time.perf_counter() - start), 3)


def _corpus(suite):
    name, digest = SUITES[suite]
    raw = (TOOLS / 'fixtures' / name).read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError('Unexpected topic fixture')
    return json.loads(raw)


def _day_histories(trios):
    """Ask the same questions with both events, the foil alone and the target alone."""
    for condition in ('both', 'foil_only', 'target_only'):
        saved, cases = [], []
        for index, (key, language, query, right, foil) in enumerate(trios):
            pair = [(key, [right]), (key + '-foil', [foil])]
            if condition == 'both':
                # The right answer must not always be the most recent thread.
                saved.extend(reversed(pair) if index % 2 else pair)
            else:
                saved.append(pair[1 if condition == 'foil_only' else 0])
            cases.append((key, language, query, None if condition == 'foil_only' else key))
        yield condition, dict(excluded=[], positives=[], distractors=saved, controls=cases)


def _seed(fixture, corpus):
    from app.access.assistant_workspace_store import RETENTION_SECONDS
    from test_assistant_agent_workspace import NOW
    visible = {}

    def add(questions, owner='one', library='family-a'):
        fixture.now[0] += 1
        thread = fixture.store.create_thread(owner, library)['thread_id']
        for index, question in enumerate(questions):
            fixture.store.append_exchange(owner, library, thread, str(uuid.uuid4()), index,
                                          question, 'Synthetic answer only', [], [])
        return thread

    for name, owner, library, text in corpus['excluded']:
        fixture.now[0] = NOW - RETENTION_SECONDS - 50 if name == 'expired' else NOW - 55
        thread = add([text], owner, library)
        if name == 'deleted':
            fixture.store.delete_thread(owner, library, thread, 1)
    fixture.now[0] = NOW - 52
    for name, _, _, questions in corpus['positives']:
        visible[add(questions)] = (name, questions)
    for name, questions in corpus['distractors']:
        visible[add(questions)] = (name, questions)
    fixture.now[0] = NOW
    cases = [(key, language, text, key) for key, language, text, _ in corpus['positives']]
    cases.extend(corpus['controls'])
    random.Random(4826).shuffle(cases)
    return visible, cases


class _Provider:
    """Keep one CPU pair for both passes, with no answer cache or tools."""

    def __init__(self, models):
        self.models = models
        self.calls = 0
        self.encoder_calls = 0
        self.encoded_inputs = 0
        self.pending = {}
        self.expansion = None

    def encode(self, texts, *, cancelled):
        # Count attempted work without retaining any inputs or vectors.
        self.encoder_calls += 1
        self.encoded_inputs += len(texts)
        return self.models.encode(texts, cancelled=cancelled)

    async def decide(self, *_):
        raise RuntimeError('No tools in topic lookup')

    async def expand_recall(self, topic, scope):
        if self.models is None or scope.cancelled():
            raise RuntimeError('Generation unavailable')
        self.calls += 1
        task = asyncio.create_task(asyncio.to_thread(self.models.expand, topic))
        self.pending[scope.operation_id] = task
        self.expansion = await asyncio.shield(task)
        return self.expansion

    async def stop_and_reconcile(self, scope):
        task = self.pending.get(scope.operation_id)
        if task is None:
            return True
        try:
            await asyncio.shield(task)
        except Exception:
            pass
        if not task.done() or task.cancelled():
            return False
        self.pending.pop(scope.operation_id)
        return True


def _valid_label(store, questions, label, query, recall, vectors, expansion):
    """Validate the exact 64-character projection of a question in this thread."""
    if not isinstance(label, str) or not 1 <= len(label) <= 64:
        return False
    if recall is None:
        # Literal search returns a window around the newest occurrence.
        term = ' '.join(query.split()).casefold()
        for question in reversed(questions):
            if term in ' '.join(question.split()).casefold():
                return label == store._display_match(question, term)
        return False
    if recall != 'related':
        return False
    if vectors:
        # A ranked exchange can be older than the latest matching turn.
        return any(label == store._display_label(question) for question in questions)
    from app.access.assistant_workspace_store import _recall_matcher
    match = _recall_matcher(query, expansion) if expansion else None
    if match:
        for question in reversed(questions):
            text = unicodedata.normalize('NFC', question)
            if span := match(text):
                return label == store._display_match(text, *span)
    return False


def _stats(rows):
    if not rows:
        return dict(count=0, first=0, wrong=[], missed=[], unavailable=[],
                    p50_ms=None, p95_ms=None, max_ms=None)
    times = sorted(row['ms'] for row in rows)
    return dict(count=len(rows), first=sum(r['correct'] for r in rows),
                wrong=[r['id'] for r in rows if r['wrong']],
                missed=[r['id'] for r in rows if r['positive'] and r['outcome'] == 'none'],
                unavailable=[r['id'] for r in rows if r['outcome'] == 'unavailable'],
                p50_ms=round(statistics.median(times), 3),
                p95_ms=times[math.ceil(.95 * len(times)) - 1], max_ms=times[-1])


async def _measure(mode, models, corpus):
    from test_assistant_agent_workspace import AssistantAgentWorkspaceTests, BASE, LocalToolAgentRuntime
    from app.access.assistant_thread_memory import LocalQuestionMemory
    fixture = AssistantAgentWorkspaceTests()
    async with AsyncExitStack() as resources:
        resources.callback(fixture.doCleanups)
        fixture.setUp()
        fixture.addAsyncCleanup = resources.push_async_callback
        await fixture.asyncSetUp()
        visible, cases = _seed(fixture, corpus)
        if not corpus['positives'] and len(fixture.store.recent_questions('one', 'family-a')) != len(visible):
            raise RuntimeError('Incomplete same-day history')
        provider = _Provider(models)
        supervisor = fixture.app.state.assistant_agent_supervisor
        memory = None
        if mode in ('embedding', 'hybrid'):
            memory = LocalQuestionMemory(provider.encode, expand_ambiguous=mode == 'hybrid', cancellable=True)
            resources.callback(memory.clear)
        if models is not None:
            supervisor.runtime = LocalToolAgentRuntime(
                provider, enabled=True, thread_recall_enabled=True,
                question_memory=memory)
        headers = fixture.auth | {'X-PhotoHouse-Thread-Match': 'questions-v1'}
        if models is not None:
            headers[RECALL] = 'agent_thread_recall_v1'
        if memory is not None:
            headers[VECTORS] = 'local_questions_v1'
        capability = await fixture._client.get(
            BASE + '/capabilities?library_id=family-a',
            headers=headers | {'X-PhotoHouse-Thread-Search-Version': '1'})
        if capability.status_code != 200 or any(
                capability.headers.get(key) != headers[key] for key in (RECALL, VECTORS) if key in headers):
            raise RuntimeError('Requested capabilities unavailable')

        def snapshot():
            return [fixture.store.get_thread('one', 'family-a', thread) for thread in visible]

        original = snapshot()
        reports = {}
        for phase in ('initial', 'warm'):
            rows = []
            start_calls = provider.calls
            start_batches, start_inputs = provider.encoder_calls, provider.encoded_inputs
            for key, kind, query, expected in cases:
                before = provider.calls
                provider.expansion = None
                start = time.perf_counter()
                reply = await fixture._client.post(BASE + '/thread-search', headers=headers,
                                                   json={'library_id': 'family-a', 'query': query})
                elapsed = _ms(start)
                await fixture.settle()
                if (reply.status_code != 200 or supervisor.active is not None
                        or not supervisor.healthy or provider.pending):
                    raise RuntimeError('Unexpected lookup or unresolved operation')
                value = reply.json()
                hits = []
                for item in value['threads']:
                    if item['thread_id'] not in visible:
                        raise RuntimeError('Out-of-scope result')
                    name, questions = visible[item['thread_id']]
                    if name in hits:
                        raise RuntimeError('Duplicate conversation')
                    if not _valid_label(fixture.store, questions, item.get('label'), query,
                                        value.get('recall'), memory is not None, provider.expansion):
                        raise RuntimeError('Unexpected question label')
                    hits.append(name)
                if kind == 'literal':
                    if provider.calls != before or 'recall' in value:
                        raise RuntimeError('Literal bypass failed')
                elif memory is not None and reply.headers.get(VECTORS) != headers[VECTORS]:
                    raise RuntimeError('Vector lookup was not negotiated')
                if provider.calls > before + int(mode in ('terms', 'hybrid')):
                    raise RuntimeError('Unexpected generation')
                outcome = value.get('recall', 'literal' if hits else 'none')
                correct = hits[0] == expected if hits else expected is None and outcome == 'none'
                rows.append(dict(id=key, kind=kind, positive=bool(expected), outcome=outcome,
                                 correct=correct, wrong=bool(hits) and not correct, ms=elapsed))
            if original != snapshot():
                raise RuntimeError('Changed history')
            semantic = [r for r in rows if r['kind'] != 'literal']
            positive = [r for r in semantic if r['positive']]
            directions = positive or semantic
            reports[phase] = dict(
                literal=_stats([r for r in rows if r['kind'] == 'literal']),
                paraphrases=_stats(positive),
                by_language={direction: _stats([r for r in directions if r['kind'] == direction])
                             for direction in sorted({r['kind'] for r in directions})},
                negatives=_stats([r for r in semantic if not r['positive']]),
                nonliteral_latency_ms={k: v for k, v in _stats(semantic).items() if k.endswith('_ms')},
                encoder_calls=provider.encoder_calls - start_batches,
                encoded_inputs=provider.encoded_inputs - start_inputs,
                generation_calls=provider.calls - start_calls)
        return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=('literal', 'terms', 'embedding', 'hybrid', 'compare'),
                        default='literal')
    parser.add_argument('--suite', choices=tuple(SUITES), default='original',
                        help='Use a fixed 42-query suite or 24 same-day queries across three histories')
    parser.add_argument('--agent', type=Path)
    parser.add_argument('--embedding', type=Path)
    args = parser.parse_args()
    if (args.mode == 'literal' and (args.agent or args.embedding)
            or args.mode != 'literal' and not (args.agent and args.embedding)):
        parser.error('Supply both pinned model files for any mode other than literal')
    os.environ.update(PHOTOHOUSE_NO_DOTENV='1', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1')
    sys.addaudithook(_offline)
    corpus = _corpus(args.suite)
    sys.path[:0] = [str(SERVER / name) for name in ('backend', 'scripts', 'tests/security')]
    pair = nullcontext()
    if args.mode != 'literal':
        from local_question_models import LocalQuestionModels
        pair = LocalQuestionModels(agent_file=args.agent, embedding_file=args.embedding)
    start = time.perf_counter()
    with pair as models:
        init_ms = _ms(start)
        modes = ('embedding', 'hybrid', 'terms') if args.mode == 'compare' else (args.mode,)
        if args.suite in DAY_SUITES:
            results = {mode: {name: asyncio.run(_measure(mode, models, history))
                              for name, history in _day_histories(corpus)} for mode in modes}
        else:
            results = {mode: asyncio.run(_measure(mode, models, corpus)) for mode in modes}
    print(json.dumps(dict(mode=args.mode, suite=args.suite, fixture=SUITES[args.suite][1], startup_ms=init_ms,
                          phases=results, synthetic=True, unchanged=True), indent=2))


if __name__ == '__main__':
    main()
