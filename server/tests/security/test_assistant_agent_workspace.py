"""Integrated default-off local-agent turns over generated PhotoHouse data."""
import asyncio
import sys
import tempfile
import threading
import time
import unittest
import uuid
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'tests' / 'security')]

from app.main import create_app
from app.access.assistant_agent import AgentBudget, AgentIdentity, AgentUnavailable
from app.access.assistant_thread_memory import DIMENSION, INSTRUCTION, LocalQuestionMemory
from app.access.agent_local_runtime import LocalToolAgentRuntime
from app.access.discovery_provider import MemoryIndexProvider, ReviewedPlace
from app.access.service import AccessService
from app.access.transport import COOKIE, csrf_token
from app.access.assistant_workspace_store import initialize_v2, LEASE_SECONDS
from app.access.assistant_workspace_transport import _agent_dialogue
from app.access.assistant_journal import initialize as initialize_journal
from app.access.search_pending import PENDING_TTL_SECONDS
import test_semantic_search as generated
from phone_discovery_fixture import NOW, OTHER, SECOND, TOKEN, reviewed

BASE = '/assistant/workspace/v1'
PROFILE = 'agent_media_search_v1'
STORY_HEADER = 'X-PhotoHouse-Story-Plan'
EN_TRIP = 'Find our Taiyuan trip, choose the best moments, and prepare a birthday story'
ZH_TRIP = '找一下我们太原旅行的照片和视频，挑几个精彩瞬间，准备一个生日故事'


class SyntheticRuntime:
    """Deterministic adapter that can only return a host-issued result handle."""

    def __init__(self, *, entered=None, release=None, after_search=None,
                 capability_attempts=1):
        self.entered = entered
        self.release = release
        self.after_search = after_search
        self.capability_attempts = capability_attempts
        self.calls = []
        self.tools = []
        self.inputs = []

    async def run(self, turn_input, tool_dispatch, invalidation):
        self.calls.append(turn_input)
        self.inputs.append(turn_input)
        if self.entered is not None:
            self.entered.set()
        if self.release is not None:
            await asyncio.to_thread(self.release.wait)
        for _ in range(self.capability_attempts):
            value = await tool_dispatch('get_search_capabilities', {})
            self.tools.append(('get_search_capabilities', value))
        projection = await tool_dispatch('search_media', {})
        self.tools.append(('search_media', projection))
        if self.after_search is not None:
            self.after_search()
        await tool_dispatch('inspect_current_results', {
            'outcome_handle': projection['outcome_handle']})
        self.tools.append(('inspect_current_results', projection['outcome_handle']))
        return {'outcome_handle': projection['outcome_handle']}


class OrderProvider:
    def __init__(self, choice='oldest_first', *, pause=False):
        self.entered, self.resume = asyncio.Event(), asyncio.Event()
        self.calls, self.stops, self.choice = [], [], choice
        if not pause:
            self.resume.set()

    async def decide(self, *_):
        raise AssertionError('The order profile cannot dispatch Search')

    async def suggest_order(self, direction, scope):
        self.calls.append(direction)
        self.entered.set()
        await self.resume.wait()
        return self.choice

    async def stop_and_reconcile(self, scope):
        self.stops.append(scope)
        return True


class RecallProvider(OrderProvider):
    async def expand_recall(self, topic, scope):
        self.calls.append(topic)
        self.entered.set()
        await self.resume.wait()
        return self.choice


class AssistantAgentWorkspaceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # Reuse only the generated reviewed SQLite/provider fixture; requests in
        # this module use their own context-managed ASGI client and lifespan.
        self.data = generated.SemanticSearchTests(
            'test_semantic_scores_replace_literal_eligibility_only_on_the_explicit_api')
        self.data.setUp()
        self.addCleanup(self.data.doCleanups)
        self.source = self.data.fixture
        self.now = [NOW]
        self.source.access = replace(self.source.access, clock=lambda: self.now[0])
        self.source.discovery_runtime = replace(self.source.discovery_runtime,
                                                access=self.source.access)
        self.temp = tempfile.TemporaryDirectory(prefix='agent-workspace-')
        self.addCleanup(self.temp.cleanup)
        self.store = initialize_v2(Path(self.temp.name).resolve() / 'workspace.sqlite',
                                    clock=lambda: self.now[0])
        self.runtime = SyntheticRuntime()
        self.app = self.make_app(self.runtime)
        self._client = None

    def make_app(self, runtime=None, **kwargs):
        return create_app(access_runtime=self.source.access,
            discovery_runtime=self.source.discovery_runtime,
            assistant_enabled=True, assistant_workspace_store=self.store,
            assistant_agent_runtime=runtime, **kwargs)

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self._lifespan = self.app.router.lifespan_context(self.app)
        await self._lifespan.__aenter__()
        self.addAsyncCleanup(self._lifespan.__aexit__, None, None, None)
        self._client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app),
            base_url='https://photohouse.example.test')
        await self._client.__aenter__()
        self.addAsyncCleanup(self._client.__aexit__, None, None, None)
        self.auth = {'Authorization': 'Bearer ' + TOKEN}
        self.v2 = self.auth | {'X-PhotoHouse-Search-Version': '2'}
        self.story_v2 = self.v2 | {STORY_HEADER: '1'}
        response = await self._client.post(BASE + '/threads', headers=self.auth,
                                           json={'library_id': 'family-a'})
        self.assertEqual(response.status_code, 201, response.text)
        self.thread = response.json()['thread']['thread_id']

    async def post_turn(self, text, revision=0, *, request_id=None, agent=False,
                        accepts=None, headers=None, memory_parent=None):
        body = {'library_id': 'family-a', 'request_id': request_id or str(uuid.uuid4()),
                'expected_revision': revision, 'text': text}
        if agent or accepts is not None:
            body['accepts'] = [PROFILE] if accepts is None else accepts
        if memory_parent is not None:
            body['memory_parent'] = memory_parent
        return await self._client.post(
            f'{BASE}/threads/{self.thread}/turns',
            headers=headers or self.v2, json=body)

    async def read_turn(self, request_id, *, headers=None):
        return await self._client.get(
            f'{BASE}/threads/{self.thread}/requests/{request_id}?library_id=family-a',
            headers=headers or self.v2)

    async def settle(self):
        operation = self.app.state.assistant_agent_supervisor.active
        if operation is not None:
            await asyncio.wait_for(asyncio.shield(operation.task), 5)

    async def disconnect_preview(self, path, headers, body, started):
        """Disconnect through ASGI while real work is still owned."""
        request = self._client.build_request('POST', path, headers=headers, json=body)
        messages = [{'type': 'http.request', 'body': request.content, 'more_body': False}]
        statuses = []

        async def receive():
            # A transport can yield before returning a queued event.
            await asyncio.sleep(0)
            if messages:
                return messages.pop()
            await started.wait()
            return {'type': 'http.disconnect'}

        async def send(message):
            if message['type'] == 'http.response.start':
                statuses.append(message['status'])

        scope = dict(type='http', asgi={'version': '3.0'}, scheme='https', http_version='1.1',
                     method='POST', path=path, raw_path=path.encode(), query_string=b'', root_path='',
                     headers=[(k.lower(), v) for k, v in request.headers.raw],
                     server=('photohouse.example.test', 443), client=('127.0.0.1', 13579))
        await asyncio.wait_for(self.app(scope, receive, send), 3)
        self.assertEqual(statuses, [499])

    def story_places(self):
        self.source.mutate("UPDATE assets SET mime='video/mp4',duration_sec=3 WHERE id=103")
        with self.source.connection() as db:
            index = reviewed(AccessService(db, clock=lambda: self.now[0]),
                places=(ReviewedPlace('family-a', '601', 'Taiyuan / 太原'),
                        ReviewedPlace('family-a', '602', 'Nowhere / 空港')),
                regions=(('101', '601'), ('103', '601')))
        self.app.state.discovery_runtime = replace(self.source.discovery_runtime,
                                                   provider=MemoryIndexProvider((index,)))

    async def test_story_plan_full_bilingual_turn_runs_authorized_search_and_keeps_input(self):
        from test_assistant_workspace_reply_speech import FakeTts

        self.story_places()
        journal = initialize_journal(Path(self.temp.name).resolve() / 'story-journal.sqlite')
        journal.clock = lambda: self.now[0]
        self.app.state.assistant_journal = journal
        self.app.state.assistant_tts = tts = FakeTts()
        self.app.state.assistant_reply_speech_enabled = True
        v3 = self.story_v2 | {'X-PhotoHouse-Search-Version': '3'}

        class UnusedPlanner:
            def propose(self, *_):
                raise AssertionError('Story-plan Search must use the deterministic parser')

        self.app.state.assistant_intent_planner = UnusedPlanner()
        for revision, (words, headers, lang) in enumerate(
                [(EN_TRIP, self.story_v2, 'en'), (ZH_TRIP, v3, 'zh')]):
            with self.subTest(lang=lang):
                rid, voice_id = str(uuid.uuid4()), str(uuid.uuid4())
                journal.begin('one', 'family-a', 'transcribe', voice_id)
                journal.finish(voice_id, 'succeeded', http_status=200, transcript=words)
                response = await self.post_turn(words, revision, request_id=rid,
                    headers=headers | {'X-PhotoHouse-Parent-Request-Id': voice_id})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.headers[STORY_HEADER], 'birthday')
                body = response.json()
                self.assertEqual(set(body), {'version', 'thread_id', 'request_id', 'status',
                                             'revision', 'recovered', 'error', 'result'})
                self.assertFalse(body['recovered'])
                result = body['result']
                self.assertEqual(set(result), {'version', 'kind', 'reply', 'context', 'filters',
                                               'total', 'has_more', 'effect', 'interpretation', 'items'})
                self.assertEqual(result['kind'], 'results')
                self.assertEqual(result['filters'], {'locations': ['601'], 'media': ['image', 'video']})
                self.assertEqual({(item['id'], item['kind']) for item in result['items']},
                                 {('101', 'image'), ('103', 'video')})
                self.assertIsNone(result['effect'])
                self.assertEqual(journal.get(rid, 'one', 'family-a')['input_text'], words)
                self.assertEqual(journal.get(rid, 'one', 'family-a')['parent_request_id'], voice_id)
                exchange = self.store.get_thread('one', 'family-a', self.thread)['exchanges'][-1]
                self.assertEqual(exchange['input_text'], words)

                speech_headers = headers | {'X-PhotoHouse-Request-Id': str(uuid.uuid4()),
                                            'X-PhotoHouse-Parent-Request-Id': rid}
                speech = await self._client.post(f'{BASE}/threads/{self.thread}/requests/{rid}/speech',
                    headers=speech_headers, json={'library_id': 'family-a', 'expected_revision': revision + 1})
                self.assertEqual(speech.status_code, 200, speech.text)
                self.assertNotIn(STORY_HEADER, speech.headers)
                self.assertEqual(tts.calls[-1], (result['reply'], lang))

                for replay in (await self.post_turn(words, revision, request_id=rid, headers=headers),
                               await self.read_turn(rid, headers=headers)):
                    self.assertEqual(replay.status_code, 200, replay.text)
                    self.assertTrue(replay.json()['recovered'])
                    self.assertNotIn(STORY_HEADER, replay.headers)
                    self.assertEqual(replay.json()['result'], result)
        self.assertFalse(self.runtime.calls)

    async def test_story_plan_header_only_applies_to_fresh_opted_in_private_search(self):
        self.story_places()
        rid = str(uuid.uuid4())
        without_header = await self.post_turn(EN_TRIP, request_id=rid)
        self.assertEqual(without_header.status_code, 200, without_header.text)
        self.assertNotIn(STORY_HEADER, without_header.headers)
        self.assertNotEqual(without_header.json()['result']['kind'], 'results')
        self.assertNotIn(STORY_HEADER, (await self.post_turn(
            EN_TRIP, request_id=rid, headers=self.story_v2)).headers)
        for token, status in [(OTHER, 401), (SECOND, 404)]:
            denied = await self.post_turn(EN_TRIP, 1, headers=self.story_v2 |
                                          {'Authorization': 'Bearer ' + token})
            self.assertEqual(denied.status_code, status, denied.text)
            self.assertNotIn(STORY_HEADER, denied.headers)
            self.assertNotIn('items', denied.text)
        # The active client may negotiate read-only saved memories on every
        # ordinary turn. This media request is not a memory command.
        for key in ('assistant_saved_memory_cards_enabled', 'memory_collaboration_enabled',
                    'memory_retention_healthy'):
            setattr(self.app.state, key, True)
        fresh = await self.post_turn(EN_TRIP, 1, headers=self.story_v2,
            accepts=['saved_memory_cards_v1', 'saved_memory_actions_v1'])
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.headers[STORY_HEADER], 'birthday')
        self.assertEqual(fresh.json()['result']['total'], 2)

        ordinary = await self.post_turn('Find photos in September 2032', 2,
                                        headers=self.story_v2, agent=True)
        self.assertEqual(ordinary.status_code, 200, ordinary.text)
        self.assertNotIn(STORY_HEADER, ordinary.headers)
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_story_plan_split_search_retains_deterministic_person_date_and_media_filters(self):
        self.story_places()
        words = ('Find photos of Sample Child in September 2032, choose the best moments, '
                 'and prepare an everyday story')
        result = await self.post_turn(words, headers=self.story_v2)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.headers[STORY_HEADER], 'everyday')
        filters = result.json()['result']['filters']
        self.assertEqual(filters, {'people': {'ids': ['301'], 'match': 'any'}, 'media': ['image'],
                                   'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        self.assertEqual([item['id'] for item in result.json()['result']['items']], ['101'])

    async def test_story_plan_spoken_forms_without_punctuation_still_require_the_whole_command(self):
        self.story_places()
        cases = [
            ('帮我找一下我们太原旅行的照片和视频挑几个精彩瞬间做成一个生日故事', 'birthday'),
            ('Could you find our Taiyuan trip pick a few highlights and make a travel story', 'trip'),
            ('请帮我从这些结果里挑几个难忘的瞬间做成成长故事', 'growing_up'),
            ('Can you pick the best moments from those results and make a birthday story?', 'birthday'),
            ('帮我找太原旅行的照片和视频不要挑几个精彩瞬间做成生日故事', None),
            ('Do not pick the best moments and make a birthday story', None),
            ('请从这些结果里挑几个精彩瞬间做成生日故事再保存', None),
        ]
        for revision, (words, expected) in enumerate(cases):
            with self.subTest(words=words):
                response = await self.post_turn(words, revision, headers=self.story_v2)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.headers.get(STORY_HEADER), expected)
                if expected:
                    self.assertEqual(response.json()['result']['filters'],
                                     {'locations': ['601'], 'media': ['image', 'video']})

    async def test_story_followup_revalidates_without_changing_filters(self):
        words = 'Find photos of Sample Child in September 2032'
        requests = [
            ('Choose the best moments and prepare a birthday story', 'birthday'),
            ('从这些结果里挑几个精彩瞬间，做成生日故事', 'birthday'),
            ('Pick the highlights and prepare a trip story', 'trip'),
            ('挑几个精彩瞬间，准备一个成长故事', 'growing_up'),
            ('From these results, select a few highlights and make an everyday story', 'everyday'),
        ]
        for index, (request, template) in enumerate(requests):
            with self.subTest(template=template, request=request):
                previous = await self.post_turn(words, index * 2)
                self.assertEqual(previous.status_code, 200, previous.text)
                followup = await self.post_turn(request, index * 2 + 1, headers=self.story_v2)
                self.assertEqual(followup.status_code, 200, followup.text)
                self.assertEqual(followup.headers[STORY_HEADER], template)
                for key in ('filters', 'context', 'items', 'total'):
                    self.assertEqual(followup.json()['result'][key], previous.json()['result'][key])
                self.assertIsNone(followup.json()['result']['effect'])

    async def test_story_plan_unknown_negative_and_compound_wording_never_broadens(self):
        self.story_places()
        requests = [
            EN_TRIP.replace('Taiyuan', 'New Taiyuan'),
            EN_TRIP.replace('Taiyuan', 'Nowhere'),
            EN_TRIP.replace('Taiyuan trip', 'Taiyuan trip excluding videos'),
            EN_TRIP.replace('Taiyuan trip', 'Taiyuan trip while the sky was purple'),
            EN_TRIP.replace('Taiyuan trip', 'Taiyuan trip and delete it'),
            EN_TRIP + ' and send it',
            'Find photos containing "choose the best moments, and prepare a birthday story"',
            'Choose the best moments and prepare a birthday story',
        ]
        for revision, words in enumerate(requests):
            with self.subTest(words=words):
                response = await self.post_turn(words, revision, headers=self.story_v2)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertNotIn(STORY_HEADER, response.headers)
                self.assertEqual(response.json()['result']['total'], 0)
                self.assertEqual(response.json()['result']['items'], [])
                exchange = self.store.get_thread('one', 'family-a', self.thread)['exchanges'][-1]
                self.assertEqual(exchange['input_text'], words)

    async def test_story_followup_does_not_revive_stale_or_ambiguous_results(self):
        first = await self.post_turn('Find photos in September 2032')
        self.assertGreater(first.json()['result']['total'], 0)
        ambiguous = await self.post_turn('Which ones from childhood?', 1)
        self.assertEqual(ambiguous.status_code, 200, ambiguous.text)
        self.assertNotEqual(ambiguous.json()['result']['kind'], 'results')
        words = 'Choose the best moments and prepare a birthday story'
        skipped = await self.post_turn(words, 2, headers=self.story_v2)
        self.assertEqual(skipped.status_code, 200, skipped.text)
        self.assertNotIn(STORY_HEADER, skipped.headers)
        self.assertEqual(skipped.json()['result']['total'], 0)
        first = await self.post_turn('Find photos in September 2032', 3)
        self.assertGreater(first.json()['result']['total'], 0)
        self.source.mutate("UPDATE access_stories SET revision=2,text='changed source' WHERE id='note-101'")
        stale = await self.post_turn(words, 4, headers=self.story_v2)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn(STORY_HEADER, stale.headers)
        self.assertNotIn('items', stale.text)

    async def test_story_plan_header_is_withheld_for_a_result_already_superseded_in_the_thread(self):
        self.story_places()
        complete = self.store.complete_turn

        def complete_then_supersede(account, library, thread, rid, *args):
            row = complete(account, library, thread, rid, *args)
            newer = str(uuid.uuid4())
            lease = self.store.begin_turn(account, library, thread, newer, row['revision'],
                                          'Start a new search')
            self.store.fail_turn(account, library, thread, newer, lease['lease_id'], 'turn_interrupted')
            return row

        with patch.object(self.store, 'complete_turn', side_effect=complete_then_supersede):
            response = await self.post_turn(EN_TRIP, headers=self.story_v2)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['result']['total'], 2)
        self.assertNotIn(STORY_HEADER, response.headers)

    async def test_story_plan_does_not_offer_after_membership_revocation(self):
        self.story_places()
        complete = self.store.complete_turn

        def complete_then_revoke(*args, **kwargs):
            result = complete(*args, **kwargs)
            self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            return result

        with patch.object(self.store, 'complete_turn', side_effect=complete_then_revoke):
            response = await self.post_turn(EN_TRIP, headers=self.story_v2)
        self.assertEqual(response.status_code, 401, response.text)
        self.assertNotIn(STORY_HEADER, response.headers)
        self.assertNotIn('items', response.text)

    async def order_fixture(self, provider=None):
        rid = str(uuid.uuid4())
        result = await self.post_turn('find photos of Sample Child in September 2032',
                                      request_id=rid)
        self.assertEqual(result.status_code, 200, result.text)
        if provider:
            self.app.state.assistant_agent_supervisor.runtime = LocalToolAgentRuntime(
                provider, enabled=True, story_order_enabled=True)
        return (f'{BASE}/threads/{self.thread}/requests/{rid}/story-order',
                dict(library_id='family-a', expected_revision=1,
                     plan_id=str(uuid.uuid4()), text='从小时候开始，讲她长大的故事'))

    async def test_order_is_separately_opted_in_private_and_read_only(self):
        path, data = await self.order_fixture()
        capability = BASE + '/agent-capabilities?library_id=family-a'
        first = await self._client.get(capability, headers=self.v2)
        self.assertNotIn('x-photohouse-story-order', first.headers)
        self.assertEqual((await self._client.post(path, json=data, headers=self.auth)).status_code, 503)
        provider = OrderProvider()
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True)
        after = await self._client.get(capability, headers=self.v2)
        self.assertEqual(after.json(), first.json())
        self.assertEqual(after.headers['x-photohouse-story-order'], 'agent_story_order_v1')
        before = self.store.get_thread('one', 'family-a', self.thread)
        browser = {'Cookie': f'{COOKIE}={TOKEN}', 'Origin': 'https://photohouse.example.test'}
        self.assertEqual((await self._client.post(path, json=data, headers=browser)).status_code, 403)
        browser['X-CSRF-Token'] = csrf_token(TOKEN)
        response = await self._client.post(path, json=data, headers=browser)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertEqual(response.json(), dict(profile='agent_story_order_v1', thread_id=self.thread,
            request_id=before['latest_request_id'], revision=1, plan_id=data['plan_id'],
            order='oldest_first'))
        await self.settle()
        self.assertEqual(provider.calls, [data['text']])
        self.assertTrue(provider.stops)
        self.assertTrue(supervisor.healthy)
        self.assertEqual(supervisor.runtime.last_trace['tools'], [])
        self.assertEqual(before, self.store.get_thread('one', 'family-a', self.thread))

    async def test_order_refuses_unbound_or_injected_data_and_model_actions(self):
        provider = OrderProvider({'order': 'oldest_first', 'save': True})
        path, data = await self.order_fixture(provider)
        for change, status in [({'text': '好'*171}, 400), ({'text': ' '}, 400),
                ({'text': 'test\x00'}, 400), ({'asset_ids': [103]}, 400),
                ({'expected_revision': True}, 400), ({'expected_revision': 0}, 409),
                ({'plan_id': 'bad'}, 400), ({'library_id': 'other'}, 401)]:
            r = await self._client.post(path, json=data | change, headers=self.auth)
            self.assertEqual(r.status_code, status, r.text)
            await self.settle()
        self.assertFalse(provider.calls)
        bad = await self._client.post(path, json=data, headers=self.auth)
        self.assertEqual(bad.status_code, 503)
        self.assertNotIn('save', bad.text)
        await self.settle()
        self.assertTrue(provider.stops)
        self.assertIsNone(self.app.state.assistant_agent_supervisor.active)

    async def test_order_in_flight_cannot_collide_with_chat_or_outlive_new_results(self):
        provider = OrderProvider(pause=True)
        path, data = await self.order_fixture(provider)
        async def submit(body):
            return await self._client.post(path, json=body, headers=self.auth)
        first = asyncio.create_task(submit(data))
        self.addCleanup(provider.resume.set)
        await asyncio.wait_for(provider.entered.wait(), 3)
        try:
            other = await submit(data | {'plan_id': str(uuid.uuid4())})
            self.assertEqual(other.status_code, 503)
            collision = await self.post_turn(data['text'], 1, request_id=data['plan_id'])
            self.assertEqual(collision.status_code, 409)
            newer = await self.post_turn('show only videos', 1)
            self.assertEqual(newer.status_code, 200, newer.text)
        finally:
            provider.resume.set()
        self.assertEqual((await first).status_code, 409)
        await self.settle()
        self.assertEqual((await submit(data)).status_code, 409)
        self.assertEqual(provider.calls, [data['text']])

    def recall_fixture(self, *, pause=False):
        provider = RecallProvider({'concepts': [['seaside', 'beach', '海边'],
                                                 ['vacation', 'holiday', '度假']]}, pause=pause)
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=True)
        headers = self.auth | {'X-PhotoHouse-Thread-Match': 'questions-v1',
                               'X-PhotoHouse-Thread-Recall': 'agent_thread_recall_v1'}
        return provider, headers, {'library_id': 'family-a', 'query': 'our seaside vacation'}

    def seed_recall(self):
        for i, text in enumerate(('找上次旅行的照片', '找找海边度假的照片', '只看视频')):
            self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), i,
                                       text, 'Reply must stay private', [], [])

    def vector_fixture(self, encode, *, pause=False, expand=False, cancellable=False):
        provider, headers, body = self.recall_fixture(pause=pause)
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=True,
            question_memory=LocalQuestionMemory(encode, expand_ambiguous=expand, cancellable=cancellable))
        return provider, headers | {'X-PhotoHouse-Question-Vectors': 'local_questions_v1'}, body

    async def test_vectors_require_both_opt_ins_and_bypass_model_on_literal_hit(self):
        batches = []

        def encode(batch):
            batches.append(batch)
            return [[1 if text == '找找海边度假的照片' or text.startswith(INSTRUCTION) else 0,
                     1] + [0] * (DIMENSION - 2) for text in batch]

        provider, headers, body = self.vector_fixture(encode)
        flag = 'X-PhotoHouse-Question-Vectors'
        path = BASE + '/thread-search'
        caps = BASE + '/capabilities?library_id=family-a'
        for missing in (None, flag, 'X-PhotoHouse-Thread-Match', 'X-PhotoHouse-Thread-Recall'):
            subset = {k: v for k, v in headers.items() if k != missing}
            result = await self._client.get(caps, headers=subset | {'X-PhotoHouse-Thread-Search-Version': '1'})
            self.assertEqual(result.headers.get(flag), None if missing else headers[flag])
        self.seed_recall()
        saved = self.store.get_thread('one', 'family-a', self.thread)
        exact = await self._client.post(path, headers=headers, json=body | {'query': '海边'})
        self.assertNotIn(flag, exact.headers)
        self.assertNotIn('recall', exact.json())
        self.assertEqual(batches, [])
        for _ in range(2):
            response = await self._client.post(path, headers=headers, json=body)
            await self.settle()
            self.assertEqual(response.headers[flag], headers[flag])
            self.assertEqual(response.json(), exact.json() | {'recall': 'related'})
            self.assertIn('no-store', response.headers['cache-control'])
        self.assertEqual(provider.calls, [])
        self.assertEqual(len(batches), 3)
        self.assertEqual(set(batches[0]), {'找上次旅行的照片', '找找海边度假的照片', '只看视频'})
        self.assertEqual(batches[1:], [(INSTRUCTION + body['query'],)] * 2)
        self.assertEqual(self.store.get_thread('one', 'family-a', self.thread), saved)
        legacy = await self._client.post(path, headers=headers | {flag: 'unknown'}, json=body)
        await self.settle()
        self.assertNotIn(flag, legacy.headers)
        self.assertEqual(len(batches), 3)
        self.assertEqual(provider.calls, [body['query']])

    def seed_comparison(self, left='海滩拾贝那天', right='海边搭帐篷那天'):
        other = self.store.create_thread('one', 'family-a')['thread_id']
        for thread, text in ((self.thread, left), (other, right)):
            self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), 0,
                                       text, 'secret answer', [], [])
        return other

    async def test_same_day_activity_cannot_be_borrowed_after_the_right_chat_disappears(self):
        batches = []

        def encode(texts):
            batches.append(texts)
            return [[0., 1.] + [0.] * (DIMENSION-2) if t == 'filling the watering can'
                    else [1.] + [0.] * (DIMENSION-1) for t in texts]

        provider, headers, body = self.vector_fixture(encode)
        headers.update({'X-PhotoHouse-Thread-Day': 'day-v1', 'X-PhotoHouse-Thread-Compare': 'pair-v1'})
        path = BASE + '/thread-search'
        body['query'] = '请找2024年8月12日花园里拿喷壶浇花的视频。'
        right = '2024年八月十二号花园里把水洒在玫瑰上的录像，能给我一份吗？'
        foil = 'Find the August 12, 2024 video of filling the watering can in the garden.'
        other = self.seed_comparison(right, foil)
        # A third chat outside this library must never reach the encoder.
        outside = self.store.create_thread('one', 'family-b')['thread_id']
        self.store.append_exchange('one', 'family-b', outside, str(uuid.uuid4()), 0,
                                   '2024年8月12日花园里浇花的录像，private', 'private', [], [])

        async def search(**extra):
            response = await self._client.post(path, headers=headers, json=body | extra)
            await self.settle()
            self.assertEqual(response.status_code, 200)
            self.assertNotIn('secret answer', response.text)
            self.assertNotIn('private', response.text)
            result = response.json()
            return result['recall'], [row['thread_id'] for row in result['threads']]

        self.assertEqual(await search(), ('related', [self.thread]))
        self.assertIn('filling the watering can', batches[-1])
        # Repeating the lookup encodes only the current question and clues.
        cold = len(batches)
        self.assertEqual(await search(), ('related', [self.thread]))
        warm = [text for batch in batches[cold:] for text in batch]
        self.assertIn(INSTRUCTION + '拿喷壶浇花', warm)
        self.assertTrue(all(text.startswith(INSTRUCTION) for text in warm))
        self.store.delete_thread('one', 'family-a', self.thread, 1)
        self.assertEqual(await search(), ('none', []))
        self.assertEqual(await search(compare=True), ('none', []))
        requests = len(batches)
        self.assertEqual(await search(same_day=True), ('day', [other]))
        self.assertEqual(len(batches), requests)
        self.assertFalse(any('private' in q for batch in batches for q in batch))
        self.assertEqual(provider.calls, [])

    async def test_purpose_comparison_stays_private_and_respects_chat_removal(self):
        batches = []

        def encode(texts):
            batches.append(texts)
            return [[0., 1.] + [0.] * (DIMENSION - 2) if t == '修好锁扣. repair / 修理'
                    else [1.] + [0.] * (DIMENSION - 1) for t in texts]

        provider, headers, body = self.vector_fixture(encode)
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        body['query'] = 'Find the June 4, 2024 photo of Dad opening a box to find the keys'
        other = self.seed_comparison('2024年6月4日爸爸打开盒子，为了寻找钥匙的照片',
                                     '2024年6月4日爸爸打开盒子，为了修好锁扣的照片')
        saved = self.store.get_thread('one', 'family-a', other)

        async def search(**extra):
            response = await self._client.post(BASE + '/thread-search', headers=headers, json=body | extra)
            await self.settle()
            self.assertEqual(response.status_code, 200)
            for hidden in ('secret answer', 'locate /', 'repair /'):
                self.assertNotIn(hidden, response.text)
            result = response.json()
            return result['recall'], [row['thread_id'] for row in result['threads']]

        self.assertEqual(await search(), ('related', [self.thread]))
        self.assertIn('寻找钥匙. locate / 寻找', batches[-1])
        self.store.delete_thread('one', 'family-a', self.thread, 1)
        self.assertEqual(await search(), ('none', []))
        count = len(batches)
        self.assertEqual(await search(same_day=True), ('day', [other]))
        self.assertEqual(len(batches), count)
        self.assertEqual(self.store.get_thread('one', 'family-a', other), saved)
        self.assertFalse(any('secret answer' in t for batch in batches for t in batch))
        self.assertEqual(provider.calls, [])

    async def test_implied_use_is_private_and_an_unrelated_use_cannot_replace_it(self):
        batches = []

        def encode(texts):
            batches.append(texts)
            return [[0., 1.] + [0.] * (DIMENSION - 2) if t == 'eating lunch'
                    else [1.] + [0.] * (DIMENSION - 1) for t in texts]

        provider, headers, body = self.vector_fixture(encode)
        body['query'] = '2024年6月4日爸爸铺开毯子，准备在上面看书的照片'
        right = 'June 4, 2024 photo of Dad spreading a blanket for reading outside'
        other = self.seed_comparison(right, 'June 4, 2024 photo of Dad spreading a blanket for eating lunch')
        saved = self.store.get_thread('one', 'family-a', other)
        for index in range(3):
            batches.clear()
            if index == 1:
                # Same request, phrased as a consequence in a second sentence.
                body['query'] = 'June 4, 2024 photo of Dad spreading a blanket. He could finally read outside.'
            if index == 2:
                self.store.delete_thread('one', 'family-a', self.thread, 1)
            response = await self._client.post(BASE + '/thread-search', headers=headers, json=body)
            await self.settle()
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertEqual(data['recall'], 'related' if index < 2 else 'none')
            self.assertEqual([item['thread_id'] for item in data['threads']],
                             [self.thread] if index < 2 else [])
            self.assertNotIn('Instruct:', response.text)
            self.assertNotIn('secret answer', response.text)
            self.assertEqual('reading outside' in batches[-1], index < 2)
            self.assertIn('eating lunch', batches[-1])
            if index:
                self.assertIn('he could finally read outside', batches[-1])
                self.assertNotIn(right, [text for batch in batches for text in batch])
        self.assertEqual(self.store.get_thread('one', 'family-a', other), saved)
        self.assertEqual(provider.calls, [])

    async def test_same_day_family_and_object_do_not_supply_a_missing_action(self):
        batches = []

        def encode(texts):
            batches.append(texts)
            # Even a perfect vector score must not override conflicting steps.
            return [[1.] + [0.] * (DIMENSION - 1) for t in texts]

        provider, headers, body = self.vector_fixture(encode)
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        path = BASE + '/thread-search'
        body['query'] = '2024年5月1日，姐妹俩给纸花上颜色，有照片吗？'
        self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), 0,
                                   'May 1, 2024 photo of the sisters folding the paper flowers',
                                   'secret answer', [], [])
        saved = self.store.get_thread('one', 'family-a', self.thread)
        for browse in (False, True):
            count = len(batches)
            response = await self._client.post(path, headers=headers,
                                               json=body | ({'same_day': True} if browse else {}))
            await self.settle()
            self.assertEqual(response.status_code, 200)
            self.assertNotIn('secret answer', response.text)
            result = response.json()
            self.assertEqual(result['recall'], 'day' if browse else 'none')
            self.assertEqual([row['thread_id'] for row in result['threads']], [self.thread] if browse else [])
            if browse:
                self.assertEqual(len(batches), count)
            else:
                self.assertEqual(len(batches), 2)
                self.assertFalse(any('folding the paper flowers' in batch for batch in batches))
        self.assertEqual(self.store.get_thread('one', 'family-a', self.thread), saved)
        self.assertEqual(provider.calls, [])

    async def test_recall_same_day_is_an_explicit_private_browse_without_model_or_write(self):
        batches = []
        def encode(batch):
            batches.append(batch)
            return [[1.] * DIMENSION for _ in batch]
        provider, headers, body = self.vector_fixture(encode)
        flag, path = 'X-PhotoHouse-Thread-Day', BASE + '/thread-search'
        opted = headers | {flag: 'day-v1', 'X-PhotoHouse-Thread-Compare': 'pair-v1'}
        body['query'] = 'Show that kite video from April 6, 2024'
        first = '2024年四月六号的相片'
        other = self.seed_comparison(first, 'Where did we go on 2024-04-06?')
        self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), 1,
                                   'Another question on 6 April 2024', 'secret answer', [], [])
        for scope, label in ((('two', 'family-a'), 'April 6, 2024 other member'),
                             (('one', 'family-b'), '2024年4月6日 other library'),
                             (('one', 'family-a'), 'April 7, 2024 different day')):
            thread = self.store.create_thread(*scope)['thread_id']
            self.store.append_exchange(*scope, thread, str(uuid.uuid4()), 0, label, 'hidden', [], [])
        for current in (headers, opted):
            reply = await self._client.post(path, headers=current, json=body)
            await self.settle()
            self.assertEqual(reply.headers.get(flag), current.get(flag))
            self.assertNotEqual(reply.json()['recall'], 'day')
        present = self.store.recent_questions('one', 'family-a')
        batches.clear()
        ask = body | {'same_day': True}
        reply = await self._client.post(path, headers=opted, json=ask)
        self.assertEqual(reply.headers[flag], 'day-v1')
        self.assertNotIn('X-PhotoHouse-Thread-Compare', reply.headers)
        self.assertIn('no-store', reply.headers['cache-control'])
        rows = reply.json()['threads']
        self.assertEqual(reply.json(), {'version': 1, 'threads': rows, 'has_more': False, 'recall': 'day'})
        self.assertEqual({row['thread_id']: row['label'] for row in rows},
                         {self.thread: 'Another question on 6 April 2024', other: 'Where did we go on 2024-04-06?'})
        self.assertNotIn('secret answer', reply.text)
        self.assertEqual(present, self.store.recent_questions('one', 'family-a'))
        # Re-read on every request, including after the account has emptied its history.
        self.store.delete_thread('one', 'family-a', self.thread, 2)
        self.store.delete_thread('one', 'family-a', other, 1)
        empty = await self._client.post(path, headers=opted, json=ask)
        self.assertEqual(empty.json(), {'version': 1, 'threads': [], 'has_more': False, 'recall': 'none'})
        self.assertEqual(empty.headers[flag], 'day-v1')
        self.assertFalse(batches)

    async def test_recall_same_day_refuses_unnegotiated_ambiguous_or_invalid_requests(self):
        _, headers, body = self.vector_fixture(lambda batch: self.fail('no model'))
        path, flag = BASE + '/thread-search', 'X-PhotoHouse-Thread-Day'
        opted = headers | {flag: 'day-v1'}
        ask = body | {'query': '2024年二月二十九日的故事', 'same_day': True}
        for drop in (flag, 'X-PhotoHouse-Question-Vectors', 'X-PhotoHouse-Thread-Match',
                     'X-PhotoHouse-Thread-Recall'):
            subset = {k: v for k, v in opted.items() if k != drop}
            self.assertEqual((await self._client.post(path, headers=subset, json=ask)).status_code, 400)
        for extra in ({'same_day': 1}, {'same_day': False}, {'compare': True}, {'before': '1,' + self.thread},
                      {'query': 'March 2024'}, {'query': '2025-02-29'}, {'query': '2024年2月30日'},
                      {'query': 'June 8'}, {'query': 'February 29, 2024 or February 28, 2024'},
                      {'query': '2024-02-20 to 23'}, {'query': '2024年2月20日到23日'},
                      {'query': '20–23 February 2024'}, {'query': '2024/2/20-23'},
                      {'query': '2024年2月29日到三月十日'}, {'query': 'June 8, 2024 and July'}):
            with self.subTest(extra=extra):
                self.assertEqual((await self._client.post(path, headers=opted, json=ask | extra)).status_code, 400)
        self.assertEqual((await self._client.post(path, headers=opted, json=ask)).status_code, 200)

    async def test_recall_same_day_limits_results_and_shows_the_actual_date_in_long_questions(self):
        _, headers, body = self.vector_fixture(lambda batch: self.fail('no model'))
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        body.update(query='photos from February 29, 2024', same_day=True)
        dates = ('29 February 2024', '2024年二月二十九号', '2024-02-29', 'Feb 29th, 2024')
        eligible = {}
        for day in dates:
            thread = self.store.create_thread('one', 'family-a')['thread_id']
            text = 'Straße ' * 13 + day + ' seaside ' * 8
            self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), 0, text, 'hidden', [], [])
            eligible[thread] = day
        path = BASE + '/thread-search'
        result = (await self._client.post(path, headers=headers, json=body)).json()
        self.assertEqual(result['recall'], 'day')
        self.assertFalse(result['has_more'])
        self.assertEqual(len(result['threads']), 3)
        for row in result['threads']:
            self.assertLessEqual(len(row['label']), 64)
            self.assertIn(eligible[row['thread_id']], row['label'])

    async def test_day_lookup_distinguishes_questions_that_share_a_long_date_excerpt(self):
        provider, headers, body = self.vector_fixture(lambda batch: self.fail('no model'))
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        body.update(query='photos from April 26, 2024', same_day=True)
        shared = 'Show the April 26, 2024 picture of us at the very end of the long pier '
        left = shared + 'launching the little boat.'
        right = shared + 'putting the boat away.'
        other = self.seed_comparison(left, right)
        path = BASE + '/thread-search'
        reply = await self._client.post(path, headers=headers, json=body)
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json()['recall'], 'day')
        labels = {r['thread_id']: r['label'] for r in reply.json()['threads']}
        self.assertIn('launching', labels[self.thread])
        self.assertIn('putting', labels[other])
        for thread, text in ((self.thread, left), (other, right)):
            self.assertLessEqual(len(labels[thread]), 64)
            self.assertIn('April 26, 2024', labels[thread])
            for excerpt in labels[thread].split('…'):
                self.assertIn(excerpt.strip(), text)
        self.assertNotIn('secret answer', reply.text)
        self.assertFalse(provider.calls)
        # A removed question must not influence where the survivor is clipped.
        self.store.delete_thread('one', 'family-a', other, 1)
        reply = await self._client.post(path, headers=headers, json=body)
        self.assertEqual([row['label'] for row in reply.json()['threads']],
                         [self.store._display_match(left, 'april 26, 2024')])

    async def test_explicit_date_browse_uses_actions_instead_of_polite_request_endings(self):
        provider, headers, body = self.vector_fixture(lambda batch: self.fail('no model'))
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        body.update(query='videos from April 26, 2024', same_day=True)
        left = ('Where is the April 26, 2024 video of our grandparents by the old wooden bridge '
                'unwrapping the present?')
        right = ('On April 26, 2024 we took a video of our grandparents by the old wooden bridge '
                 'tying the ribbon. Could you show the video?')
        other = self.seed_comparison(left, right)
        default = [self.store._display_match(text, 'april 26, 2024') for text in (left, right)]
        self.assertNotEqual(*default)
        self.assertNotIn('unwrapping', default[0])
        self.assertNotIn('tying', default[1])
        result = await self._client.post(BASE + '/thread-search', headers=headers, json=body)
        self.assertEqual(result.status_code, 200)
        self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual(result.json()['recall'], 'day')
        labels = {r['thread_id']: r['label'] for r in result.json()['threads']}
        self.assertEqual(set(labels), {self.thread, other})
        self.assertIn('unwrapping the present', labels[self.thread])
        self.assertIn('tying the ribbon', labels[other])
        self.assertNotIn('Could you', labels[other])
        self.assertTrue(labels[other].endswith('…'))
        for thread, text in ((self.thread, left), (other, right)):
            self.assertLessEqual(len(labels[thread]), 64)
            self.assertIn('April 26, 2024', labels[thread])
            for part in labels[thread].split('…'):
                self.assertIn(part.strip(), text)
        self.assertNotIn('secret answer', result.text)
        self.assertFalse(provider.calls)

    async def test_recall_same_day_rechecks_the_exact_exchange_and_membership_before_reply(self):
        provider, headers, body = self.vector_fixture(lambda batch: self.fail('no model'))
        headers['X-PhotoHouse-Thread-Day'] = 'day-v1'
        body.update(query='Trip on 2024-03-12', same_day=True)
        path = BASE + '/thread-search'
        other = self.seed_comparison('March 12, 2024 at the lake', '2024年3月12日山顶合照')
        store_type = type(self.store)
        resolve = store_type.resolve_questions

        def change_after_scan(store, *args, **kwargs):
            store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), 1,
                                  'A later revision', 'private', [], [])
            return resolve(store, *args, **kwargs)

        with patch.object(store_type, 'resolve_questions', change_after_scan):
            response = await self._client.post(path, headers=headers, json=body)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row['thread_id'] for row in response.json()['threads']], [other])
        self.assertNotIn('lake', response.text)

        def revoke_after_resolution(store, *args, **kwargs):
            rows = resolve(store, *args, **kwargs)
            self.assertEqual(len(rows), 2)
            self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            return rows

        with patch.object(store_type, 'resolve_questions', revoke_after_resolution):
            response = await self._client.post(path, headers=headers, json=body)
        self.assertEqual(response.status_code, 401)
        for private in (other, self.thread, 'lake', '山顶', '2024'):
            self.assertNotIn(private, response.text)
        self.assertEqual(provider.calls, [])

    async def test_comparison_is_optional_unranked_private_and_only_on_an_empty_first_page(self):
        encoded = []

        def encode(batch):
            encoded.extend(batch)
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        path = BASE + '/thread-search'
        flag = 'X-PhotoHouse-Thread-Compare'
        opted = headers | {flag: 'pair-v1'}
        compare = body | {'compare': True}
        other = self.seed_comparison()
        for scope in (('two', 'family-a'), ('one', 'family-b')):
            thread = self.store.create_thread(*scope)['thread_id']
            self.store.append_exchange(*scope, thread, str(uuid.uuid4()), 0, 'private outsider', 'hidden', [], [])
        empty = {'version': 1, 'threads': [], 'has_more': False, 'recall': 'none'}
        for client in (headers, opted):
            response = await self._client.post(path, headers=client, json=body)
            await self.settle()
            self.assertEqual(response.json(), empty)
            self.assertEqual(response.headers.get(flag), client.get(flag))
        response = await self._client.post(path, headers=opted, json=compare)
        await self.settle()
        self.assertEqual(response.headers[flag], opted[flag])
        self.assertIn('no-store', response.headers['cache-control'])
        rows = response.json()['threads']
        self.assertEqual(response.json(), empty | {'recall': 'comparison', 'threads': rows})
        self.assertEqual({r['thread_id']: r['label'] for r in rows},
                         {self.thread: '海滩拾贝那天', other: '海边搭帐篷那天'})
        self.assertEqual(len(rows), 2)
        self.assertEqual([r['thread_id'] for r in rows], sorted((self.thread, other)))
        self.assertTrue(all(set(r) == {'thread_id', 'library_id', 'created_at', 'updated_at',
                                       'expires_at', 'revision', 'exchange_count', 'label'} for r in rows))
        self.assertNotIn('secret answer', response.text)
        self.assertNotIn('private outsider', encoded)
        self.assertEqual(encoded.count(INSTRUCTION + body['query']), 3)
        for missing in (flag, 'X-PhotoHouse-Question-Vectors', 'X-PhotoHouse-Thread-Match',
                        'X-PhotoHouse-Thread-Recall'):
            subset = {k: v for k, v in opted.items() if k != missing}
            self.assertEqual((await self._client.post(path, headers=subset, json=compare)).status_code, 400)
        for extra in ({'compare': 1}, {'compare': False}, {'before': '1,' + other}):
            self.assertEqual((await self._client.post(path, headers=opted, json=compare | extra)).status_code, 400)
        exact = await self._client.post(path, headers=opted, json=compare | {'query': '拾贝'})
        self.assertEqual(exact.json(), empty)
        self.store.delete_thread('one', 'family-a', other, 1)
        single = await self._client.post(path, headers=opted, json=compare)
        await self.settle()
        self.assertEqual(single.json(), empty)
        confident = await self._client.post(path, headers=opted, json=body)
        await self.settle()
        self.assertEqual(confident.json()['recall'], 'related')
        self.assertNotIn(flag, confident.headers)
        self.assertEqual([r['thread_id'] for r in confident.json()['threads']], [self.thread])
        self.assertEqual(provider.calls, [])

    async def test_comparison_withholds_ambiguous_display_labels_and_never_expands(self):
        self.seed_comparison('海' * 65 + '一', '海' * 65 + '二')
        for expand in (False, True):
            provider, headers, body = self.vector_fixture(lambda batch: [[1.] * DIMENSION for _ in batch],
                                                           expand=expand)
            flag = 'X-PhotoHouse-Thread-Compare'
            request = await self._client.post(BASE + '/thread-search', headers=headers | {flag: 'pair-v1'},
                                              json=body | {'compare': True})
            await self.settle()
            self.assertEqual(request.status_code, 400 if expand else 200)
            if not expand:
                self.assertEqual(request.json()['recall'], 'none')
                self.assertEqual(request.json()['threads'], [])
            self.assertEqual(provider.calls, [])

    async def test_comparison_drops_both_if_one_thread_changes_while_ranking(self):
        other = self.seed_comparison()

        def encode(batch):
            if batch[0].startswith(INSTRUCTION):
                self.store.append_exchange('one', 'family-a', other, str(uuid.uuid4()), 1,
                                           'a new question', 'private', [], [])
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        response = await self._client.post(BASE + '/thread-search',
            headers=headers | {'X-PhotoHouse-Thread-Compare': 'pair-v1'}, json=body | {'compare': True})
        await self.settle()
        self.assertEqual(response.json(), {'version': 1, 'threads': [], 'has_more': False, 'recall': 'none'})
        self.assertEqual(self.store.get_thread('one', 'family-a', other)['thread']['revision'], 2)
        self.assertEqual(provider.calls, [])

    async def test_comparison_checks_membership_again_after_encoding(self):
        other = self.seed_comparison()

        def encode(batch):
            if batch[0].startswith(INSTRUCTION):
                self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        response = await self._client.post(BASE + '/thread-search',
            headers=headers | {'X-PhotoHouse-Thread-Compare': 'pair-v1'}, json=body | {'compare': True})
        await self.settle()
        self.assertEqual(response.status_code, 401)
        self.assertNotIn(other, response.text)
        self.assertNotIn(self.thread, response.text)
        self.assertNotIn('海', response.text)
        self.assertEqual(provider.calls, [])

    async def test_vector_recall_requires_the_right_transfer_in_a_live_question(self):
        batches = []

        def encode(batch):
            batches.append(batch)
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode, expand=True)
        body['query'] = 'Mom mailing the tickets to my younger sister'

        async def ask(expected=None):
            response = await self._client.post(BASE + '/thread-search', headers=headers, json=body)
            await self.settle()
            self.assertEqual(response.status_code, 200)
            self.assertNotIn('private reply', response.text)
            self.assertEqual(response.json()['recall'], 'related' if expected else 'none')
            self.assertEqual([t['thread_id'] for t in response.json()['threads']],
                             [expected] if expected else [])
            self.assertEqual(provider.calls, [])

        for i, text in enumerate(('妹妹把票寄给妈妈', '妈妈和妹妹买票了吗')):
            self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), i,
                                       text, 'private reply', [], [])
        await ask()
        self.assertEqual(batches, [])
        saved = self.store.create_thread('one', 'family-a')['thread_id']
        self.store.append_exchange('one', 'family-a', saved, str(uuid.uuid4()), 0,
                                   '妹妹收到了妈妈寄的票', 'private reply', [], [])
        await ask(saved)
        self.store.delete_thread('one', 'family-a', saved, 1)
        await ask()
        self.assertEqual(batches, [('妹妹收到了妈妈寄的票',), (INSTRUCTION + body['query'],)])

    async def test_vector_dated_details_cannot_be_borrowed_or_revived_by_comparison(self):
        def encode(batch):
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        flag = 'X-PhotoHouse-Thread-Compare'
        headers[flag] = 'pair-v1'
        body['query'] = 'video of the red kite in June'
        other = self.seed_comparison('blue kite in June on video', 'red kite in June photo')

        async def ask(expected=None, **extra):
            result = await self._client.post(BASE + '/thread-search', headers=headers, json=body | extra)
            await self.settle()
            self.assertEqual(result.status_code, 200)
            self.assertNotIn('secret answer', result.text)
            self.assertEqual(result.headers.get(flag), 'pair-v1' if extra else None)
            self.assertEqual(result.json()['recall'], 'related' if expected else 'none')
            self.assertEqual([r['thread_id'] for r in result.json()['threads']], [expected] if expected else [])
            self.assertFalse(provider.calls)

        await ask()
        await ask(compare=True)
        self.store.append_exchange('one', 'family-a', other, str(uuid.uuid4()), 1,
                                   'red kite in June on video', 'secret answer', [], [])
        await ask(other)
        await ask(compare=True)
        self.store.delete_thread('one', 'family-a', other, 2)
        await ask()

    async def test_vector_lost_item_requires_support_besides_shared_location(self):
        encoded = []
        focus = '那本画册'
        location = 'Which gloves did we leave on the airport bus?'
        unrelated = 'Where is the picture book from school?'

        def encode(batch):
            encoded.append(batch)
            return [[0., 1.] + [0.] * (DIMENSION - 2)
                    if text in (INSTRUCTION + focus, unrelated)
                    else [1., 0.] + [0.] * (DIMENSION - 2) for text in batch]

        provider, headers, body = self.vector_fixture(encode)
        headers['X-PhotoHouse-Thread-Compare'] = 'pair-v1'
        body['query'] = '机场巴士上落下的那本画册'
        for index, text in enumerate((location, unrelated)):
            self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), index,
                                       text, 'private answer', [], [])
        for extra in ({}, {'compare': True}):
            response = await self._client.post(BASE + '/thread-search', headers=headers, json=body | extra)
            await self.settle()
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()['recall'], 'none')
            self.assertEqual(response.json()['threads'], [])
            self.assertNotIn('private answer', response.text)
        self.assertEqual(provider.calls, [])
        self.assertEqual(len(encoded), 3)
        self.assertCountEqual(encoded[0], (location, unrelated))
        self.assertEqual(encoded[1:], [(INSTRUCTION + body['query'], INSTRUCTION + focus)] * 2)

    async def test_vector_delivery_and_direction_cannot_revive_a_contradictory_chat(self):
        def encode(batch):
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        headers['X-PhotoHouse-Thread-Compare'] = 'pair-v1'
        self.seed_comparison('把透明盒里的明信片移到红盒里', 'The postcards were handed over in person')
        for query in ('postcards from the red box to the clear box', 'our postcards by mail'):
            for compare in (False, True):
                data = dict(body, query=query)
                if compare:
                    data['compare'] = True
                response = await self._client.post(BASE + '/thread-search', headers=headers, json=data)
                await self.settle()
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['recall'], 'none')
                self.assertEqual(response.json()['threads'], [])
                self.assertNotIn('secret answer', response.text)
                self.assertFalse(provider.calls)

    async def test_vector_disconnect_holds_slot_discards_batch_and_can_retry(self):
        entered, release = threading.Event(), threading.Event()
        batches = []

        def encode(batch):
            batches.append(batch)
            entered.set()
            if not release.wait(5):
                raise TimeoutError('test did not release encoder')
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        self.seed_recall()
        supervisor = self.app.state.assistant_agent_supervisor
        path = BASE + '/thread-search'
        waiter = asyncio.create_task(self._client.post(path, headers=headers, json=body))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 3))
            operation = supervisor.active
            waiter.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await waiter
            self.assertTrue(operation.invalidation.is_set())
            busy = await self._client.post(path, headers=headers, json=body)
            self.assertEqual(busy.json()['recall'], 'unavailable')
            self.assertIs(supervisor.active, operation)
            self.assertEqual(len(batches), 1)
        finally:
            release.set()
        await self.settle()
        self.assertTrue(supervisor.healthy)
        self.assertEqual(supervisor.runtime.question_memory._vectors, {})
        again = await self._client.post(path, headers=headers, json=body)
        await self.settle()
        self.assertEqual(again.json()['recall'], 'related')
        self.assertEqual(batches[0], batches[1])
        self.assertEqual(len(batches), 3)
        self.assertEqual(provider.calls, [])

    async def test_vector_http_disconnect_signals_active_decode_and_allows_literal_search(self):
        entered, stopping, release = asyncio.Event(), threading.Event(), threading.Event()
        loop = asyncio.get_running_loop()
        batches = []

        def encode(batch, *, cancelled):
            batches.append(batch)
            if len(batches) == 1:
                loop.call_soon_threadsafe(entered.set)
                deadline = time.monotonic() + 5
                while not cancelled():
                    if release.wait(.01) or time.monotonic() >= deadline:
                        raise TimeoutError('no stop signal')
                stopping.set()
                if not release.wait(5):
                    raise TimeoutError('no release')
                raise InterruptedError('decode interrupted')
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode, cancellable=True)
        self.seed_recall()
        supervisor = self.app.state.assistant_agent_supervisor
        path = BASE + '/thread-search'
        before = self.store.get_thread('one', 'family-a', self.thread)
        try:
            await self.disconnect_preview(path, headers, body, entered)
            operation = supervisor.active
            self.assertIsNotNone(operation)
            self.assertTrue(operation.invalidation.is_set())
            self.assertTrue(await asyncio.to_thread(stopping.wait, 2))
            literal = await self._client.post(path, headers=headers, json=body | {'query': '海边'})
            self.assertEqual(literal.json()['threads'][0]['thread_id'], self.thread)
            self.assertNotIn('recall', literal.json())
            self.assertIs(supervisor.active, operation)
            self.assertEqual(len(batches), 1)
        finally:
            release.set()
        await self.settle()
        self.assertFalse(supervisor.operations)
        self.assertFalse(supervisor.runtime.question_memory._vectors)
        response = await self._client.post(path, headers=headers, json=body)
        await self.settle()
        self.assertEqual(response.json()['recall'], 'related')
        self.assertEqual(batches[0], batches[1])
        self.assertEqual(provider.calls, [])
        self.assertTrue(supervisor.healthy)
        self.assertEqual(before, self.store.get_thread('one', 'family-a', self.thread))

    async def test_vector_hit_withheld_when_access_changes_during_encoding(self):
        entered, release = threading.Event(), threading.Event()

        def encode(batch):
            if batch[0].startswith(INSTRUCTION):
                entered.set()
                if not release.wait(5):
                    raise TimeoutError('test did not release encoder')
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        self.seed_recall()
        task = asyncio.create_task(self._client.post(BASE + '/thread-search', headers=headers, json=body))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 3))
            self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        finally:
            release.set()
        response = await task
        await self.settle()
        self.assertEqual(response.status_code, 401)
        self.assertNotIn(self.thread, response.text)
        self.assertNotIn('照片', response.text)
        self.assertEqual(provider.calls, [])

    async def test_tied_vector_candidates_only_send_topic_to_generator_and_recheck_deleted_rows(self):
        provider, headers, body = self.vector_fixture(lambda batch: [[1.] * DIMENSION for _ in batch],
                                                       pause=True, expand=True)
        self.store.append_exchange('one', 'family-a', self.thread, str(uuid.uuid4()), 0,
                                   'Our holiday in the mountains', 'unrelated', [], [])
        other = self.store.create_thread('one', 'family-a')['thread_id']
        self.store.append_exchange('one', 'family-a', other, str(uuid.uuid4()), 0,
                                   'Our holiday on the beach', 'hidden answer', [], [])
        request = asyncio.create_task(self._client.post(BASE + '/thread-search', headers=headers, json=body))
        try:
            await asyncio.wait_for(provider.entered.wait(), 3)
            self.store.delete_thread('one', 'family-a', other, 1)
        finally:
            provider.resume.set()
        response = await request
        await self.settle()
        self.assertNotIn(other, response.text)
        self.assertNotIn('hidden answer', response.text)
        self.assertEqual(provider.calls, [body['query']])
        self.assertEqual(response.json()['recall'], 'none')

    async def test_ambiguous_vectors_abstain_without_explicit_generator_opt_in(self):
        provider, headers, body = self.vector_fixture(lambda batch: [[1.] * DIMENSION for _ in batch])
        for thread in (self.thread, self.store.create_thread('one', 'family-a')['thread_id']):
            self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), 0,
                                       'A holiday on the beach', 'hidden answer', [], [])
        response = await self._client.post(BASE + '/thread-search', headers=headers, json=body)
        await self.settle()
        self.assertEqual(response.json(), {'version': 1, 'threads': [], 'has_more': False, 'recall': 'none'})
        self.assertEqual(provider.calls, [])

    async def test_broken_encoding_does_not_fall_through_to_a_second_lookup(self):
        provider, headers, body = self.vector_fixture(lambda batch: [[float('nan')] * DIMENSION for _ in batch])
        self.seed_recall()
        response = await self._client.post(BASE + '/thread-search', headers=headers, json=body)
        await self.settle()
        self.assertEqual(response.json(), {'version': 1, 'threads': [], 'has_more': False, 'recall': 'unavailable'})
        self.assertEqual(provider.calls, [])
        supervisor = self.app.state.assistant_agent_supervisor
        self.assertTrue(supervisor.healthy)
        self.assertIsNone(supervisor.active)

    async def test_recall_is_opt_in_literal_first_and_one_topic_only_call_on_miss(self):
        path = BASE + '/thread-search'
        caps = BASE + '/capabilities?library_id=family-a'
        flag = 'X-PhotoHouse-Thread-Recall'
        provider, headers, body = self.recall_fixture()
        version = {'X-PhotoHouse-Thread-Search-Version': '1'}
        old = {k: v for k, v in headers.items() if k != flag}
        self.assertNotIn(flag, (await self._client.get(caps, headers=old | version)).headers)
        self.assertEqual((await self._client.get(caps, headers=headers | version)).headers[flag], headers[flag])
        empty = await self._client.post(path, headers=headers, json=body)
        self.assertEqual(empty.json()['recall'], 'none')
        self.seed_recall()
        before = self.store.get_thread('one', 'family-a', self.thread)
        legacy = await self._client.post(path, headers=old, json=body)
        self.assertEqual(legacy.json(), dict(version=1, threads=[], has_more=False))
        literal = await self._client.post(path, headers=headers, json=body | {'query': '海边'})
        self.assertEqual(literal.json()['threads'][0]['thread_id'], self.thread)
        self.assertNotIn('recall', literal.json())
        page = await self._client.post(path, headers=headers, json=body | {'before': f'{NOW},{self.thread}'})
        self.assertNotIn('recall', page.json())
        cookie = {'Cookie': COOKIE+'='+TOKEN, 'Origin': 'https://photohouse.example.test'}
        cookie.update({k: v for k, v in headers.items() if k != 'Authorization'})
        self.assertEqual((await self._client.post(path, headers=cookie, json=body)).status_code, 403)
        injected = await self._client.post(path, headers=headers, json=body | provider.choice)
        self.assertEqual(injected.status_code, 400)
        self.assertEqual(provider.calls, [])
        response = await self._client.post(path, headers=cookie | {'X-CSRF-Token': csrf_token(TOKEN)}, json=body)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers[flag], headers[flag])
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertEqual(response.json(), dict(version=1, threads=literal.json()['threads'],
                                               has_more=False, recall='related'))
        self.assertEqual(response.json()['threads'][0]['label'], '找找海边度假的照片')
        self.assertNotIn('holiday', response.text)
        self.assertNotIn('Reply', response.text)
        await self.settle()
        self.assertEqual(provider.calls, [body['query']])
        self.assertEqual(len({scope.operation_id for scope in provider.stops}), 1)
        trace = self.app.state.assistant_agent_supervisor.runtime.last_trace
        self.assertEqual(trace['tools'], [])
        self.assertEqual(trace['model_invocations'], 1)
        self.assertTrue(trace['native_resources_reconciled'])
        self.assertEqual(self.store.get_thread('one', 'family-a', self.thread), before)

    async def test_recall_resolves_only_live_questions_after_inference(self):
        provider, headers, body = self.recall_fixture(pause=True)
        self.seed_recall()
        task = asyncio.create_task(self._client.post(BASE + '/thread-search', json=body, headers=headers))
        try:
            await asyncio.wait_for(provider.entered.wait(), 3)
            self.store.delete_thread('one', 'family-a', self.thread, 3)
        finally:
            provider.resume.set()
        self.assertEqual((await task).json(), dict(version=1, threads=[], has_more=False, recall='none'))
        await self.settle()

    async def test_recall_drops_result_when_membership_is_revoked(self):
        provider, headers, body = self.recall_fixture(pause=True)
        self.seed_recall()
        task = asyncio.create_task(self._client.post(BASE + '/thread-search', json=body, headers=headers))
        try:
            await asyncio.wait_for(provider.entered.wait(), 3)
            self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        finally:
            provider.resume.set()
        response = await task
        self.assertEqual(response.status_code, 401)
        self.assertNotIn(self.thread, response.text)
        await self.settle()

    async def test_recall_disconnect_keeps_worker_owned_busy_and_invalid_output_is_refused(self):
        provider, headers, body = self.recall_fixture(pause=True)
        supervisor = self.app.state.assistant_agent_supervisor
        self.seed_recall()
        path = BASE + '/thread-search'
        try:
            await self.disconnect_preview(path, headers, body, provider.entered)
            self.assertTrue(supervisor.active.invalidation.is_set())
            busy = await self._client.post(path, json=body, headers=headers)
            self.assertEqual(busy.json()['recall'], 'unavailable')
            self.assertEqual(provider.calls, [body['query']])
        finally:
            provider.resume.set()
        await self.settle()
        for choice, outcome in [({'concepts': []}, 'none'),
                                ({'concepts': [['海边']], 'thread_id': self.thread}, 'unavailable')]:
            provider.choice = choice
            result = await self._client.post(path, json=body, headers=headers)
            self.assertEqual(result.json(), dict(version=1, threads=[], has_more=False, recall=outcome))
            await self.settle()
        self.assertEqual(provider.calls, [body['query']] * 3)
        self.assertEqual(len({scope.operation_id for scope in provider.stops}), 3)
        self.assertTrue(supervisor.healthy)

    async def test_order_rechecks_membership_before_returning_a_suggestion(self):
        provider = OrderProvider(pause=True)
        path, data = await self.order_fixture(provider)
        task = asyncio.create_task(self._client.post(path, json=data, headers=self.auth))
        try:
            await asyncio.wait_for(provider.entered.wait(), 3)
            self.source.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        finally:
            provider.resume.set()
        reply = await task
        self.assertEqual(reply.status_code, 401)
        self.assertNotIn('oldest_first', reply.text)
        await self.settle()
        self.assertTrue(provider.stops)

    async def test_order_last_disconnect_interrupts_provider_without_releasing_a_busy_lane(self):
        provider = OrderProvider(pause=True)
        path, data = await self.order_fixture(provider)
        supervisor = self.app.state.assistant_agent_supervisor
        try:
            await self.disconnect_preview(path, self.auth, data, provider.entered)
            self.assertTrue(provider.entered.is_set())
            self.assertTrue(supervisor.active.invalidation.is_set())
            busy = await self._client.post(path, json=data | {'plan_id': str(uuid.uuid4())},
                                           headers=self.auth)
            self.assertEqual(busy.status_code, 503)
        finally:
            provider.resume.set()
        await self.settle()
        self.assertTrue(provider.stops)
        self.assertIsNone(supervisor.active)
        self.assertTrue(supervisor.healthy)

    async def test_concurrent_order_waiters_share_one_inference_until_both_leave(self):
        provider = OrderProvider(pause=True)
        path, data = await self.order_fixture(provider)
        supervisor = self.app.state.assistant_agent_supervisor
        first = asyncio.create_task(self._client.post(path, json=data, headers=self.auth))
        try:
            await asyncio.wait_for(provider.entered.wait(), 3)
            second = asyncio.create_task(self._client.post(path, json=data, headers=self.auth))
            async with asyncio.timeout(3):
                while supervisor.active.order_waiters != 2:
                    await asyncio.sleep(.01)
            first.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await first
            self.assertFalse(supervisor.active.invalidation.is_set())
        finally:
            provider.resume.set()
        response = await second
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(provider.calls, [data['text']])
        await self.settle()
        self.assertTrue(supervisor.healthy)

    async def test_exact_profile_runs_real_protected_search_and_returns_domain_exchange(self):
        response = await self.post_turn(
            'find photos of Sample Child in September 2032', agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['status'], 'completed')
        self.assertFalse(body['recovered'])
        result = body['result']
        self.assertEqual(result['kind'], 'results')
        self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
        self.assertEqual(result['filters']['date'], {
            'from': '2032-09-01', 'to': '2032-09-30'})
        self.assertEqual([item['id'] for item in result['items']], ['103', '101'])
        self.assertEqual(len(self.runtime.calls), 1)
        self.assertEqual(self.runtime.inputs[0], {
            'version': 1, 'text': 'find photos of Sample Child in September 2032',
            'locale': None,
            'dialogue': {'version': 1, 'turns': [], 'truncated': False}})
        self.assertEqual([name for name, _ in self.runtime.tools], [
            'get_search_capabilities', 'search_media', 'inspect_current_results'])
        self.assertNotIn('outcome_handle', response.text)
        self.assertNotIn('item_handle', response.text)

    async def test_full_thread_does_not_disable_agent_for_other_conversations(self):
        first = await self.post_turn('find photos of Sample Child in September 2032')
        self.assertEqual(first.status_code, 200, first.text)
        rid = str(uuid.uuid4())
        owner = self.app.state.assistant_agent_supervisor
        with patch('app.access.assistant_workspace_store.MAX_REQUESTS_PER_THREAD', 1):
            refused = await self.post_turn('only videos', 1, request_id=rid, agent=True)
            await self.settle()
            self.assertTrue(owner.healthy)
            self.assertIsNone(owner.active)
            self.assertEqual(refused.status_code, 429, refused.text)
            self.assertEqual(refused.json()['error'], 'assistant_thread_full')
            self.assertEqual((await self.read_turn(rid)).status_code, 404)
            self.assertEqual(self.runtime.calls, [])
            created = await self._client.post(BASE + '/threads', headers=self.auth,
                                              json={'library_id': 'family-a'})
            self.thread = created.json()['thread']['thread_id']
            response = await self.post_turn('find photos in September 2032', agent=True)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()['status'], 'completed')
            self.assertEqual(len(self.runtime.calls), 1)

    async def test_brief_search_preference_survives_agent_dispatch(self):
        self.store.update_preferences('one', 0, {'reply_length': 'brief', 'locale': 'en'})
        response = await self.post_turn('find photos of Sample Child in September 2032', agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertGreater(result['total'], 0)
        self.assertRegex(result['reply'], r'^Found \d+ photos?\.')
        self.assertIn('confirmed assignments', result['reply'])
        self.assertNotIn('Result 1', result['reply'])
        self.assertNotIn('reply_length', self.runtime.calls[0])

    async def test_media_only_followup_changes_media_and_keeps_results(self):
        first = await self.post_turn(
            'Find photos of Sample Child in September 2032 containing "海边"', agent=True)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['status'], 'completed')
        self.assertEqual(first.json()['result']['kind'], 'results')
        first_filters = first.json()['result']['filters']
        self.assertEqual(first_filters['media'], ['image'])
        self.assertEqual(first_filters['people'], {'ids': ['301'], 'match': 'any'})
        self.assertEqual(first_filters['date'], {
            'from': '2032-09-01', 'to': '2032-09-30'})
        self.assertEqual(first_filters['text'], '海边')

        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        followup = await self.post_turn(
            'Refine the last search to videos only', revision=1, agent=True)
        self.assertEqual(followup.status_code, 200, followup.text)
        body = followup.json()
        self.assertEqual(body['status'], 'completed')
        self.assertEqual(body['revision'], 2)
        self.assertEqual(body['result']['kind'], 'results')
        self.assertEqual(body['result']['filters'], {**first_filters, 'media': ['video']})
        self.assertTrue(all(item['kind'] == 'video' for item in body['result']['items']))
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_video_only_followup_preserves_then_replaces_date(self):
        first = await self.post_turn('Find photos in September 2025', agent=True)
        self.assertEqual(first.status_code, 200, first.text)
        first_result = first.json()['result']
        self.assertEqual(first_result['kind'], 'results')
        self.assertEqual(first_result['filters']['media'], ['image'])
        self.assertEqual(first_result['filters']['date'], {
            'from': '2025-09-01', 'to': '2025-09-30'})

        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        videos = await self.post_turn(
            'Refine my last search to show videos only', revision=1, agent=True)
        self.assertEqual(videos.status_code, 200, videos.text)
        video_result = videos.json()['result']
        self.assertEqual(video_result['kind'], 'results')
        self.assertEqual(video_result['filters']['media'], ['video'])
        self.assertEqual(video_result['filters']['date'], {
            'from': '2025-09-01', 'to': '2025-09-30'})

        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        october = await self.post_turn('October 2025', revision=2, agent=True)
        self.assertEqual(october.status_code, 200, october.text)
        october_result = october.json()['result']
        self.assertEqual(october_result['kind'], 'results')
        self.assertEqual(october_result['filters']['media'], ['video'])
        self.assertEqual(october_result['filters']['date'], {
            'from': '2025-10-01', 'to': '2025-10-31'})

    async def test_agent_can_step_back_without_exposing_private_search_context_to_runtime(self):
        first = await self.post_turn('Find photos in 2032')
        self.assertEqual(first.status_code, 200, first.text)
        videos = await self.post_turn('只看视频', revision=1)
        self.assertEqual(videos.json()['result']['filters']['media'], ['video'])
        restored = await self.post_turn('回到上一次搜索', revision=2, agent=True)
        self.assertEqual(restored.status_code, 200, restored.text)
        result = restored.json()['result']
        self.assertEqual(result['context'], first.json()['result']['context'])
        self.assertEqual(result['items'], first.json()['result']['items'])
        self.assertIsNone(result['effect'])
        self.assertEqual(set(self.runtime.inputs[0]), {'version', 'locale', 'text', 'dialogue'})
        for secret in ('prior_search', 'visible_ids', result['context']['fingerprint']):
            self.assertNotIn(secret, str((self.runtime.inputs, self.runtime.tools)))

    async def test_agent_month_answer_keeps_the_day_private_and_returns_one_card(self):
        first = (await self.post_turn('Find photos of Sample Child in 2032')).json()['result']
        question = await self.post_turn('只看2号', revision=1, agent=True)
        self.assertEqual(question.status_code, 200, question.text)
        self.assertIn('哪个月', question.json()['result']['reply'])
        answer = await self.post_turn('September', revision=2, agent=True)
        self.assertEqual(answer.status_code, 200, answer.text)
        result = answer.json()['result']
        self.assertEqual(result['filters'], {**first['filters'],
            'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
        self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertIsNone(result['effect'])
        self.assertEqual(self.runtime.inputs[-1]['text'], 'September')
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('month_day', 'asked_at', 'result_focus', 'visible_ids',
                       first['context']['fingerprint'], result['context']['binding']):
            self.assertNotIn(secret, observed)

    async def test_agent_capture_span_keeps_tallies_and_binding_out_of_runtime(self):
        first = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        answer = await self.post_turn('What dates do these results cover?', revision=1, agent=True)
        self.assertEqual(answer.status_code, 200, answer.text)
        result = answer.json()['result']
        self.assertEqual(result, {**first, 'reply': result['reply']})
        self.assertIn('September 1, 2032 to September 2, 2032', result['reply'])
        self.assertTrue(self.runtime.tools)
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('_capture_span', '_media_counts', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, observed)

    async def test_agent_capture_day_narrows_the_prior_answer_without_opening_an_asset(self):
        first = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        answer = await self.post_turn('这些照片从哪天到哪天？', revision=1, agent=True)
        self.assertEqual(answer.status_code, 200, answer.text)
        last = await self.post_turn('Show me the latest day', revision=2, agent=True)
        self.assertEqual(last.status_code, 200, last.text)
        result = last.json()['result']
        self.assertEqual(result['filters'], {**first['filters'],
            'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
        self.assertIsNone(result['effect'])
        self.assertTrue(result['items'])
        other = await self.post_turn('And the earliest day?', revision=3, agent=True)
        self.assertEqual(other.status_code, 200, other.text)
        day = other.json()['result']
        self.assertEqual(day['filters'], {**first['filters'],
            'date': {'from': '2032-09-01', 'to': '2032-09-01'}})
        self.assertIsNone(day['effect'])
        tied = await self.post_turn('Show the busiest day', revision=4, agent=True)
        self.assertEqual(tied.status_code, 200, tied.text)
        refused = tied.json()['result']
        self.assertEqual(refused['kind'], 'clarification')
        self.assertIn('tied', refused['reply'])
        self.assertEqual(refused['context'], day['context'])
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('_day_ties', '_capture_peak', 'day_series', 'date_span', '_capture_span', 'visible_ids', 'prior_search',
                       first['context']['fingerprint'], result['context']['fingerprint']):
            self.assertNotIn(secret, observed)

    async def test_agent_continues_a_capture_date_without_receiving_private_position_state(self):
        first = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        self.assertGreaterEqual(len(first['items']), 2)
        day = first['items'][1]['taken_at'][:10]
        asked = await self.post_turn('第 2 项是什么时候拍的？', revision=1, agent=True)
        self.assertEqual(asked.status_code, 200, asked.text)
        self.assertEqual(asked.json()['result']['context'], first['context'])
        response = await self.post_turn('Only that day please', revision=2, agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['filters'], {**first['filters'], 'date': {'from': day, 'to': day}})
        self.assertIsNone(result['effect'])
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('result_focus', 'matched_names', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, observed)

    async def test_agent_uses_the_capture_week_without_exposing_the_private_position(self):
        first = (await self.post_turn('Find photos of Sample Child in 2032')).json()['result']
        self.assertTrue(first['items'][0]['taken_at'].startswith('2032-09-'))
        dated = await self.post_turn('When was item 1 taken?', revision=1, agent=True)
        self.assertEqual(dated.json()['result']['context'], first['context'])
        response = await self.post_turn('看看那一周的照片', revision=2, agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['filters'], {**first['filters'],
            'date': {'from': '2032-08-30', 'to': '2032-09-05'}})
        self.assertIsNone(result['effect'])
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('result_focus', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, observed)

    async def test_agent_combines_the_pair_without_receiving_private_snapshots(self):
        photos = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        videos = (await self.post_turn('那会儿有视频吗？', revision=1)).json()['result']
        self.assertEqual(videos['filters'], {**photos['filters'], 'media': ['video']})
        response = await self.post_turn('Could we see both?', revision=2, agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['filters'], {**photos['filters'], 'media': ['image', 'video']})
        self.assertIsNone(result['effect'])
        self.assertEqual(self.runtime.inputs[0]['text'], 'Could we see both?')
        observed = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('prior_search', 'visible_ids', '_media_counts', photos['context']['fingerprint'],
                       videos['context']['fingerprint'], result['context']['fingerprint']):
            self.assertNotIn(secret, observed)

    async def test_ordinary_turn_is_default_and_never_calls_injected_runtime(self):
        response = await self.post_turn('find photos in 2032')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['status'], 'completed')
        self.assertEqual(self.runtime.calls, [])

        # A separate app with no injected adapter stays closed to a fresh agent
        # profile while preserving the ordinary request path.
        disabled = self.make_app(None)
        async with disabled.router.lifespan_context(disabled):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=disabled),
                                         base_url='https://photohouse.example.test') as client:
                ordinary = await client.post(
                    f'{BASE}/threads/{self.thread}/turns', headers=self.v2,
                    json={'library_id': 'family-a', 'request_id': str(uuid.uuid4()),
                          'expected_revision': 1, 'text': 'find photos in 2032'})
                self.assertEqual(ordinary.status_code, 200, ordinary.text)
                unavailable = await client.post(
                    f'{BASE}/threads/{self.thread}/turns', headers=self.v2,
                    json={'library_id': 'family-a', 'request_id': str(uuid.uuid4()),
                          'expected_revision': 2, 'text': 'find photos in 2032',
                          'accepts': [PROFILE]})
                self.assertEqual(unavailable.status_code, 503, unavailable.text)
                self.assertNotIn('items', unavailable.text)
        self.assertEqual(self.runtime.calls, [])

    async def test_negotiation_is_exact_and_rejected_profiles_do_not_call_runtime(self):
        rid = str(uuid.uuid4())
        for headers, accepts, extra in (
                (self.auth | {'X-PhotoHouse-Search-Version': '1'}, [PROFILE], {}),
                (self.auth | {'X-PhotoHouse-Search-Version': '3'}, [PROFILE], {}),
                (self.auth | {'X-PhotoHouse-Search-Version': '4'}, [PROFILE], {}),
                (self.v2, ['other_profile'], {}),
                (self.v2, [PROFILE, 'other_profile'], {}),
                (self.v2, [PROFILE], {'memory_parent': {
                    'request_id': str(uuid.uuid4()), 'revision': 0}})):
            response = await self.post_turn('find photos in 2032', request_id=rid,
                                            agent=True, accepts=accepts,
                                            headers=headers, **extra)
            self.assertIn(response.status_code, (400, 409), response.text)
            self.assertEqual(self.runtime.calls, [])

    async def test_replay_ignores_changed_accepts_and_adapter_loss_and_collision_stays_conflict(self):
        rid = str(uuid.uuid4())
        first = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(len(self.runtime.calls), 1)
        result = first.json()['result']

        replay = await self.post_turn('find photos in 2032', revision=0,
            request_id=rid, agent=True, accepts=['unsupported_profile'])
        self.assertEqual(replay.status_code, 200, replay.text)
        self.assertTrue(replay.json()['recovered'])
        self.assertEqual(replay.json()['result'], result)
        self.app.state.assistant_agent_supervisor = None
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result'], result)
        conflict = await self.post_turn('find videos in 2032', request_id=rid,
                                        agent=True)
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_changed_source_between_search_and_final_selection_withholds_result(self):
        def mutate_source():
            self.source.mutate(
                "UPDATE access_stories SET revision=2,text='changed source' WHERE id='note-101'")
        self.runtime.after_search = mutate_source
        response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertNotIn('items', response.text)
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_membership_revocation_during_runtime_withholds_final_result(self):
        def revoke_membership():
            self.source.mutate(
                "UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        self.runtime.after_search = revoke_membership
        response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 401, response.text)
        self.assertNotIn('items', response.text)
        self.assertEqual(len(self.runtime.calls), 1)
        request_id = response.json().get('request_id')
        # Durable recovery can report the terminal failure without executing a
        # second interpretation, even if the optional runtime is removed.
        if request_id:
            self.app.state.assistant_agent_supervisor = None
            recovered = await self.read_turn(request_id)
            self.assertEqual(recovered.status_code, 200, recovered.text)
            self.assertNotEqual(recovered.json()['status'], 'completed')
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_fourth_call_budget_counts_rejected_attempts_and_prevents_completion(self):
        self.runtime.capability_attempts = 5
        response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 503, response.text)
        self.assertEqual(len(self.runtime.calls), 1)
        self.assertEqual(len(self.runtime.tools), 4)
        self.assertNotIn('items', response.text)

    async def test_detached_waiter_keeps_supervised_reservation_and_allows_get_recovery(self):
        entered, release = threading.Event(), threading.Event()
        self.runtime = SyntheticRuntime(entered=entered, release=release)
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        rid = str(uuid.uuid4())

        async def request():
            return await self.post_turn('find photos in 2032', request_id=rid, agent=True)

        # Cancellation of the ASGI waiter models disconnect/stop-waiting. A
        # synchronous barrier proves the supervisor still owns accepted work.
        task = asyncio.create_task(request())
        try:
            reached = await asyncio.to_thread(entered.wait, 5)
            self.assertTrue(reached, 'runtime did not reach its deterministic barrier')
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertIsNotNone(self.app.state.assistant_agent_supervisor.active)
            operation = self.app.state.assistant_agent_supervisor.active
            self.assertIsNotNone(operation)
            release.set()
            await asyncio.wait_for(operation.task, 5)
            self.assertIsNone(self.app.state.assistant_agent_supervisor.active)
        finally:
            release.set()
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['status'], 'completed')
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_discarded_agent_reply_cannot_commit_and_keeps_lane_owned_until_exit(self):
        journal = initialize_journal(Path(self.temp.name).resolve() / 'discard-journal.sqlite')
        journal.clock = lambda: self.now[0]
        self.app.state.assistant_journal = journal
        entered, release = threading.Event(), threading.Event()
        self.runtime = SyntheticRuntime(entered=entered, release=release)
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = self.runtime
        rid = str(uuid.uuid4())
        task = asyncio.create_task(self.post_turn('find photos in 2032',
                                                  request_id=rid, agent=True))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 5))
            operation = supervisor.active
            self.assertIsNotNone(operation)
            discarded = await self._client.post(
                f'{BASE}/threads/{self.thread}/requests/{rid}/discard',
                headers=self.auth, json={'library_id': 'family-a', 'expected_revision': 0})
            self.assertEqual(discarded.status_code, 200, discarded.text)
            self.assertIs(discarded.json()['discarded'], True)
            self.assertIs(supervisor.active, operation)
        finally:
            release.set()
        await asyncio.wait_for(task, 5)
        await asyncio.wait_for(operation.task, 5)
        self.assertIsNone(supervisor.active)
        self.assertTrue(supervisor.healthy)
        self.assertEqual(self.runtime.tools, [])
        recovered = (await self.read_turn(rid)).json()
        self.assertEqual((recovered['status'], recovered['error'], recovered['result']),
                         ('interrupted', 'request_cancelled', None))
        history = self.store.get_thread('one', 'family-a', self.thread)
        self.assertEqual(history['exchanges'], [])
        receipt = journal.get(rid, 'one', 'family-a')
        self.assertEqual((receipt['status'], receipt['error_code']),
                         ('failed', 'request_cancelled'))

    async def test_agent_discussed_item_stays_a_choice_without_revealing_its_position(self):
        first = (await self.post_turn('find photos in 2032')).json()['result']
        self.assertEqual((await self.post_turn('Why result 2?', revision=1)).status_code, 200)
        response = await self.post_turn('Open that one', revision=2, agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['context'], first['context'])
        self.assertIsNone(result['effect'])
        self.assertEqual(result['reply'], 'Select a result to open it.')
        self.assertNotIn('result_focus', str((self.runtime.inputs, self.runtime.tools)))

    async def test_agent_adjacent_question_keeps_position_private_and_open_manual(self):
        first = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
        await self.post_turn('When was item 1 taken?', revision=1)
        reply = (await self.post_turn('下一张呢？', revision=2, agent=True)).json()['result']
        self.assertEqual(reply['context'], first['context'])
        self.assertIn('第 2 项的拍摄日期', reply['reply'])
        self.assertIsNone(reply['effect'])
        choice = (await self.post_turn('Open the previous photo', revision=3, agent=True)).json()['result']
        self.assertEqual(choice['reply'], 'Select a result to open it.')
        self.assertIsNone(choice['effect'])
        self.store.update_preferences('one', 0, {'locale': 'en'})
        preferred = (await self.post_turn('第二张是哪天拍的？', revision=4, agent=True)).json()['result']
        self.assertIn('Item 2 was taken on September 1, 2032', preferred['reply'])
        self.assertEqual(self.runtime.inputs[-1]['locale'], 'en')
        seen = str((self.runtime.inputs, self.runtime.tools))
        for secret in ('result_focus', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, seen)

    async def test_agent_bare_adjacent_followup_uses_the_discussed_place_topic(self):
        first = (await self.post_turn('Find photos of Sample Child in September 2032')).json()['result']
        await self.post_turn('Where was item 1 taken?', revision=1)
        next_item = (await self.post_turn('下一张呢？', revision=2, agent=True)).json()['result']
        self.assertIn('第 2 项匹配的已审核地区', next_item['reply'])
        self.assertEqual(next_item['context'], first['context'])
        self.assertIsNone(next_item['effect'])
        narrowed = (await self.post_turn('Photos from there', revision=3, agent=True)).json()['result']
        self.assertEqual(narrowed['filters'], {**first['filters'], 'locations': ['601']})
        self.assertIsNone(narrowed['effect'])
        for secret in ('result_focus', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, str((self.runtime.inputs, self.runtime.tools)))

    async def test_agent_video_length_does_not_expose_card_metadata_to_runtime(self):
        first = (await self.post_turn('Find asset number 102')).json()['result']
        self.assertEqual([item['kind'] for item in first['items']], ['video'])
        answer = (await self.post_turn('这段视频有多长？', revision=1, agent=True)).json()['result']
        self.assertIn('没有记录时长', answer['reply'])
        self.assertEqual(answer['context'], first['context'])
        self.assertIsNone(answer['effect'])
        for secret in ('duration_sec', 'result_focus', 'visible_ids', first['context']['fingerprint']):
            self.assertNotIn(secret, str((self.runtime.inputs, self.runtime.tools)))

    async def test_agent_ordinal_open_is_projected_as_a_read_only_choice(self):
        first = await self.post_turn('find photos in 2032')
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['status'], 'completed')
        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        opened = await self.post_turn('open the first result', revision=1, agent=True)
        self.assertEqual(opened.status_code, 200, opened.text)
        result = opened.json()['result']
        self.assertEqual(result['kind'], 'results')
        self.assertIsNone(result['effect'])
        self.assertEqual(result['reply'], 'Select a result to open it.')
        self.assertEqual([item['id'] for item in result['items']], ['103', '101'])
        self.assertEqual(self.runtime.calls[0]['text'], 'open the first result')

    async def test_busy_lane_is_global_and_matching_duplicate_joins_without_a_second_run(self):
        entered, release = threading.Event(), threading.Event()
        self.runtime = SyntheticRuntime(entered=entered, release=release)
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        rid = str(uuid.uuid4())
        first_task = asyncio.create_task(self.post_turn(
            'find photos in 2032', request_id=rid, agent=True))
        try:
            reached = await asyncio.to_thread(entered.wait, 5)
            self.assertTrue(reached, 'runtime did not reach its deterministic barrier')
            duplicate_task = asyncio.create_task(self.post_turn(
                'find photos in 2032', request_id=rid, agent=True,
                accepts=['changed_profile']))
            second_thread = await self._client.post(BASE + '/threads', headers=self.auth,
                                                     json={'library_id': 'family-a'})
            self.assertEqual(second_thread.status_code, 201, second_thread.text)
            second_id = second_thread.json()['thread']['thread_id']
            busy = await self._client.post(
                f'{BASE}/threads/{second_id}/turns', headers=self.v2,
                json={'library_id': 'family-a', 'request_id': str(uuid.uuid4()),
                      'expected_revision': 0, 'text': 'find photos in 2032',
                      'accepts': [PROFILE]})
            self.assertEqual(busy.status_code, 503, busy.text)
            release.set()
            first, duplicate = await asyncio.gather(first_task, duplicate_task)
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(duplicate.status_code, 200, duplicate.text)
            self.assertEqual(duplicate.json()['result'], first.json()['result'])
            self.assertEqual(len(self.runtime.calls), 1)
            self.assertIsNone(self.app.state.assistant_agent_supervisor.active)
        finally:
            release.set()
            if not first_task.done():
                await asyncio.gather(first_task, return_exceptions=True)

    async def test_duplicate_joins_at_reservation_barrier_before_runtime_and_changed_accepts(self):
        entered, release, joined = threading.Event(), threading.Event(), threading.Event()
        original_begin = self.store.begin_turn
        original_response = __import__(
            'app.access.assistant_workspace_transport', fromlist=['_agent_response'])._agent_response

        def gated_begin(*args, **kwargs):
            if not kwargs.get('existing_only', False):
                entered.set()
                release.wait(5)
            return original_begin(*args, **kwargs)

        response_count = 0
        async def observe_join(*args, **kwargs):
            nonlocal response_count
            response_count += 1
            if response_count == 2:
                joined.set()
            return await original_response(*args, **kwargs)

        rid = str(uuid.uuid4())
        with patch.object(self.store, 'begin_turn', side_effect=gated_begin), \
             patch('app.access.assistant_workspace_transport._agent_response',
                   side_effect=observe_join):
            first_task = asyncio.create_task(self.post_turn(
                'find photos in 2032', request_id=rid, agent=True))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 5),
                                'reservation did not reach its barrier')
                duplicate_task = asyncio.create_task(self.post_turn(
                    'find photos in 2032', request_id=rid, agent=True,
                    accepts=['changed_profile']))
                self.assertTrue(await asyncio.to_thread(joined.wait, 5),
                                'duplicate did not join the registered operation')
                release.set()
                first, duplicate = await asyncio.gather(first_task, duplicate_task)
            finally:
                release.set()
                if not first_task.done():
                    await asyncio.gather(first_task, return_exceptions=True)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(duplicate.status_code, 200, duplicate.text)
        self.assertEqual(first.json()['result'], duplicate.json()['result'])
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_lost_complete_reply_recovers_committed_result_without_rerun(self):
        complete = self.store.complete_turn
        def commit_then_lose_reply(*args, **kwargs):
            complete(*args, **kwargs)
            raise OSError('simulated lost completion reply')
        rid = str(uuid.uuid4())
        with patch.object(self.store, 'complete_turn', side_effect=commit_then_lose_reply):
            response = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
        self.assertEqual(response.status_code, 503, response.text)
        await self.settle()
        self.app.state.assistant_agent_supervisor = None
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['status'], 'completed')
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_deadline_fences_a_late_selector_and_recovers_failed_request(self):
        entered, release = threading.Event(), threading.Event()

        class LateRuntime:
            def __init__(self):
                self.calls = 0

            async def run(inner, turn_input, tool_dispatch, invalidation):
                inner.calls += 1
                projection = await tool_dispatch('search_media', {})
                entered.set()
                try:
                    await asyncio.to_thread(release.wait)
                except asyncio.CancelledError:
                    # Simulate an adapter that returns a valid result after its
                    # host deadline; the supervisor must keep it from committing.
                    await asyncio.to_thread(release.wait)
                return {'outcome_handle': projection['outcome_handle']}

        runtime = LateRuntime()
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = runtime
        supervisor.budget = AgentBudget(max_wall_seconds=0.5)
        rid = str(uuid.uuid4())
        request_task = asyncio.create_task(self.post_turn(
            'find photos in 2032', request_id=rid, agent=True))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 5),
                            'runtime did not reach its deterministic barrier')
            response = await asyncio.wait_for(request_task, 2)
            self.assertEqual(response.status_code, 503, response.text)
            self.assertNotIn('items', response.text)
            operation = supervisor.active
            self.assertIsNotNone(operation)
            release.set()
            await asyncio.wait_for(operation.task, 5)
        finally:
            release.set()
            if not request_task.done():
                await asyncio.gather(request_task, return_exceptions=True)
        self.app.state.assistant_agent_supervisor = None
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertIn(recovered.json()['status'], ('failed', 'interrupted'))
        self.assertIsNone(recovered.json()['result'])
        self.assertEqual(runtime.calls, 1)

    async def test_ordinary_vague_date_clarification_continues_through_agent_without_losing_person(self):
        first = await self.post_turn('Find photos of Sample Child from childhood')
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['result']['kind'], 'clarification')
        self.assertIsNone(first.json()['result']['context'])
        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        followup = await self.post_turn('in 2032', revision=1, agent=True)
        self.assertEqual(followup.status_code, 200, followup.text)
        result = followup.json()['result']
        self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
        self.assertEqual(result['filters']['date'], {
            'from': '2032-01-01', 'to': '2032-12-31'})
        self.assertEqual(self.runtime.calls[0]['text'], 'in 2032')

    async def test_followup_agent_turn_receives_latest_persisted_exchange(self):
        first = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(first.status_code, 200, first.text)
        first_reply = first.json()['result']['reply']
        self.assertTrue(first_reply)

        # A new adapter instance models a reloaded local assistant. History is
        # fetched from the durable thread store, not retained by the client.
        self.runtime = SyntheticRuntime()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        followup = await self.post_turn('show me videos too', revision=1, agent=True)
        self.assertEqual(followup.status_code, 200, followup.text)
        self.assertEqual(self.runtime.inputs[0]['dialogue'], {
            'version': 1,
            'turns': [{'user': 'find photos in 2032', 'assistant': first_reply}],
            'truncated': False,
        })
        self.assertNotIn('cards', str(self.runtime.inputs[0]['dialogue']))
        self.assertNotIn('receipts', str(self.runtime.inputs[0]['dialogue']))

    async def test_dialogue_revision_mismatch_refuses_runtime_before_model_call(self):
        original = self.store.get_thread

        def stale_history(account, library, thread):
            history = original(account, library, thread)
            history['thread']['revision'] += 1
            return history

        with patch.object(self.store, 'get_thread', side_effect=stale_history):
            response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.runtime.calls, [])

        # The HTTP refusal can arrive before its owned lease cleanup finishes.
        # Wait for that cleanup before testing another independently bad history.
        await self.settle()

        for field, value in (('thread_id', str(uuid.uuid4())),
                             ('library_id', 'another-library')):
            def foreign_history(account, library, thread, field=field, value=value):
                history = original(account, library, thread)
                history['thread'][field] = value
                return history

            with patch.object(self.store, 'get_thread', side_effect=foreign_history):
                response = await self.post_turn('find photos in 2032', agent=True)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertEqual(self.runtime.calls, [])
            await self.settle()

    async def test_dialogue_projection_caps_utf8_and_keeps_newest_complete_pairs(self):
        exchanges = [
            {'input_text': f'user-{i}', 'reply': f'assistant-{i}',
             'cards': [{'id': 'must-not-pass'}], 'receipts': ['must-not-pass']}
            for i in range(6)
        ]
        projection = _agent_dialogue(exchanges)
        self.assertEqual(len(projection['turns']), 4)
        self.assertEqual(projection['turns'][0]['user'], 'user-2')
        self.assertEqual(projection['turns'][-1]['assistant'], 'assistant-5')
        self.assertTrue(projection['truncated'])
        self.assertEqual(set(projection), {'version', 'turns', 'truncated'})

        clipped = _agent_dialogue([{'input_text': '你' * 500,
                                    'reply': 'é' * 700}])
        self.assertTrue(clipped['truncated'])
        self.assertLessEqual(len(clipped['turns'][0]['user'].encode('utf-8')), 1024)
        self.assertLessEqual(len(clipped['turns'][0]['assistant'].encode('utf-8')), 1024)
        self.assertLessEqual(sum(len(pair[key].encode('utf-8'))
                                 for pair in clipped['turns']
                                 for key in ('user', 'assistant')), 4096)

    async def test_stale_reservation_conflict_does_not_disable_future_valid_work(self):
        class ScopedCleanup(SyntheticRuntime):
            def __init__(inner):
                super().__init__()
                inner.scopes = []

            async def cleanup(inner, scope):
                self.assertIsNotNone(scope)
                inner.scopes.append(scope)
                return True

        self.runtime = ScopedCleanup()
        self.app.state.assistant_agent_supervisor.runtime = self.runtime
        ordinary = await self.post_turn('find photos in 2032')
        self.assertEqual(ordinary.status_code, 200, ordinary.text)
        conflict = await self.post_turn('find photos in 2032', revision=0, agent=True)
        self.assertEqual(conflict.status_code, 409, conflict.text)
        await self.settle()
        self.assertTrue(self.app.state.assistant_agent_supervisor.healthy)
        self.assertEqual(self.runtime.scopes, [])
        accepted = await self.post_turn('find photos in 2032', revision=1, agent=True)
        self.assertEqual(accepted.status_code, 200, accepted.text)
        self.assertEqual(accepted.json()['status'], 'completed')
        await self.settle()
        self.assertEqual(len(self.runtime.calls), 1)
        self.assertEqual(len(self.runtime.scopes), 1)

    async def test_journal_finish_commit_then_lost_reply_is_read_back_without_second_finish(self):
        journal = initialize_journal(Path(self.temp.name).resolve() / 'journal.sqlite')
        journal.clock = lambda: self.now[0]
        self.app.state.assistant_journal = journal
        original = journal.finish
        finishes = []

        def committed_reply_lost(*args, **kwargs):
            finishes.append(args)
            original(*args, **kwargs)
            raise OSError('synthetic terminal receipt reply loss')

        rid = str(uuid.uuid4())
        with patch.object(journal, 'finish', side_effect=committed_reply_lost):
            response = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
            await self.settle()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers['X-PhotoHouse-Receipt-Status'], 'succeeded')
        self.assertEqual(len(finishes), 1)
        self.assertEqual(journal.get(rid, 'one', 'family-a')['status'], 'succeeded')
        self.assertTrue(self.app.state.assistant_agent_supervisor.healthy)
        replay = await self.read_turn(rid)
        self.assertEqual(replay.json()['status'], 'completed')
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_lost_journal_begin_reply_reconciles_owned_receipt_without_model_execution(self):
        journal = initialize_journal(Path(self.temp.name).resolve() / 'journal.sqlite')
        journal.clock = lambda: self.now[0]
        self.app.state.assistant_journal = journal
        original = journal.begin

        def begin_then_lose_reply(*args, **kwargs):
            original(*args, **kwargs)
            raise OSError('synthetic initial receipt reply loss')

        rid = str(uuid.uuid4())
        with patch.object(journal, 'begin', side_effect=begin_then_lose_reply):
            response = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
            await self.settle()
        self.assertEqual(response.status_code, 503, response.text)
        self.assertEqual(journal.get(rid, 'one', 'family-a')['status'], 'failed')
        self.assertEqual((await self.read_turn(rid)).json()['status'], 'failed')
        self.assertEqual(self.runtime.calls, [])
        self.assertTrue(self.app.state.assistant_agent_supervisor.healthy)

    async def test_detachment_after_reservation_commit_keeps_lease_and_operation_owned(self):
        entered, release = threading.Event(), threading.Event()
        original = self.store.begin_turn

        def commit_then_gate(*args, **kwargs):
            row = original(*args, **kwargs)
            if not kwargs.get('existing_only', False):
                entered.set()
                release.wait(5)
            return row

        rid = str(uuid.uuid4())
        with patch.object(self.store, 'begin_turn', side_effect=commit_then_gate):
            waiter = asyncio.create_task(self.post_turn('find photos in 2032',
                                                       request_id=rid, agent=True))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 5))
                operation = self.app.state.assistant_agent_supervisor.active
                waiter.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await waiter
                pending = await self.read_turn(rid)
                self.assertEqual(pending.json()['status'], 'pending')
                self.assertIs(self.app.state.assistant_agent_supervisor.active, operation)
                release.set()
                await asyncio.wait_for(operation.task, 5)
            finally:
                release.set()
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.json()['status'], 'completed')
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_lease_expiry_during_runtime_cannot_disclose_or_complete(self):
        self.runtime.after_search = lambda: self.now.__setitem__(0, self.now[0] + LEASE_SECONDS + 1)
        rid = str(uuid.uuid4())
        response = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
        self.assertEqual(response.status_code, 409, response.text)
        await self.settle()
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.json()['status'], 'interrupted')
        self.assertIsNone(recovered.json()['result'])
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_expiry_inside_complete_returns_interrupted_instead_of_claiming_success(self):
        original = self.store.complete_turn

        def expire_before_commit(*args, **kwargs):
            self.now[0] += LEASE_SECONDS + 1
            return original(*args, **kwargs)

        with patch.object(self.store, 'complete_turn', side_effect=expire_before_commit):
            response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['status'], 'interrupted')
        self.assertEqual(response.json()['error'], 'turn_interrupted')
        self.assertIsNone(response.json()['result'])

    async def test_cleanup_retains_admission_and_false_ack_quarantines_only_optional_lane(self):
        entered, release = threading.Event(), threading.Event()

        class UncertainCleanup(SyntheticRuntime):
            async def cleanup(inner, scope):
                self.assertIsNotNone(scope.lease_id)
                entered.set()
                await asyncio.to_thread(release.wait)
                return False

        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = UncertainCleanup()
        try:
            response = await self.post_turn('find photos in 2032', agent=True)
            self.assertEqual(response.json()['status'], 'completed')
            self.assertTrue(await asyncio.to_thread(entered.wait, 5))
            operation = supervisor.active
            busy = await self.post_turn('find photos in 2032', revision=1, agent=True)
            self.assertEqual(busy.status_code, 503, busy.text)
            release.set()
            await asyncio.wait_for(operation.task, 5)
            self.assertFalse(supervisor.healthy)
            disabled = await self.post_turn('find photos in 2032', revision=1, agent=True)
            self.assertEqual(disabled.status_code, 503, disabled.text)
            ordinary = await self.post_turn('find photos in 2032', revision=1)
            self.assertEqual(ordinary.status_code, 200, ordinary.text)
            self.assertEqual(ordinary.json()['status'], 'completed')
        finally:
            release.set()

    async def test_exclusion_pending_crosses_agent_ordinary_and_expiry_without_broadening(self):
        first = await self.post_turn('find photos of a dog that is not on grass', agent=True)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['result']['kind'], 'clarification')
        pending = self.store.get_turn('one', 'family-a', self.thread,
            first.json()['request_id'])['result_summary']['pending_intent']
        self.assertEqual(pending['question'], 'exclusion')
        self.assertNotIn('pending_intent', first.text)
        self.now[0] += PENDING_TTL_SECONDS + 1
        short = await self.post_turn('red coats', revision=1)
        self.assertEqual(short.status_code, 200, short.text)
        self.assertEqual(short.json()['result']['kind'], 'clarification')
        guarded = await self.post_turn('September', revision=2, agent=True)
        self.assertEqual(guarded.status_code, 200, guarded.text)
        self.assertEqual(guarded.json()['result']['kind'], 'clarification')
        carried = self.store.get_turn('one', 'family-a', self.thread,
            guarded.json()['request_id'])['result_summary']['pending_intent']
        self.assertEqual(carried, pending)
        fresh = await self.post_turn('find photos of Sample Child in September 2032',
                                     revision=3, agent=True)
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['result']['kind'], 'results')
        summary = self.store.get_turn('one', 'family-a', self.thread,
            fresh.json()['request_id'])['result_summary']
        self.assertNotIn('pending_intent', summary)

    async def test_parallel_tool_attempt_invalidates_run_instead_of_queuing_a_second_read(self):
        class ParallelRuntime:
            async def run(inner, turn_input, tool_dispatch, invalidation):
                await asyncio.gather(tool_dispatch('search_media', {}),
                                     tool_dispatch('get_search_capabilities', {}))

        self.app.state.assistant_agent_supervisor.runtime = ParallelRuntime()
        rid = str(uuid.uuid4())
        response = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
        self.assertEqual(response.status_code, 503, response.text)
        await self.settle()
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.json()['status'], 'failed')
        self.assertIsNone(recovered.json()['result'])

    async def test_rejected_tool_attempts_consume_budget_even_when_adapter_catches_errors(self):
        class RejectedAttempts:
            async def run(inner, turn_input, tool_dispatch, invalidation):
                for _ in range(4):
                    try:
                        await tool_dispatch('search_media', {'query': 'find everything'})
                    except ValueError:
                        pass
                projection = await tool_dispatch('search_media', {})
                return {'outcome_handle': projection['outcome_handle']}

        self.app.state.assistant_agent_supervisor.runtime = RejectedAttempts()
        response = await self.post_turn('find photos in 2032', agent=True)
        self.assertEqual(response.status_code, 503, response.text)
        self.assertNotIn('items', response.text)
        await self.settle()
        thread = self.store.get_thread('one', 'family-a', self.thread)
        self.assertEqual(thread['thread']['revision'], 0)
        self.assertEqual(thread['exchanges'], [])

    async def test_commit_crossing_deadline_is_reconciled_without_rollback_or_reinterpretation(self):
        entered, release = threading.Event(), threading.Event()
        original = self.store.complete_turn
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.budget = AgentBudget(max_wall_seconds=0.5)
        # Start the short real-time window at the commit barrier, so native
        # fixture reads do not consume the interval this case is testing.
        commit_started = [None]
        supervisor.clock = lambda: (0 if commit_started[0] is None else
                                    time.monotonic() - commit_started[0])

        def commit_then_gate(*args, **kwargs):
            result = original(*args, **kwargs)
            commit_started[0] = time.monotonic()
            entered.set()
            release.wait(5)
            return result

        rid = str(uuid.uuid4())
        with patch.object(self.store, 'complete_turn', side_effect=commit_then_gate):
            waiter = asyncio.create_task(self.post_turn('find photos in 2032',
                                                       request_id=rid, agent=True))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 5))
                operation = supervisor.active
                response = await asyncio.wait_for(waiter, 2)
                self.assertEqual(response.status_code, 503, response.text)
                recovered = await self.read_turn(rid)
                self.assertEqual(recovered.json()['status'], 'completed')
                self.assertTrue(recovered.json()['result']['items'])
                self.assertIs(supervisor.active, operation)
                release.set()
                await asyncio.wait_for(operation.task, 5)
            finally:
                release.set()
        self.assertTrue(supervisor.healthy)
        replay = await self.post_turn('find photos in 2032', request_id=rid, agent=True)
        self.assertEqual(replay.json()['status'], 'completed')
        self.assertEqual(len(self.runtime.calls), 1)

    async def test_shutdown_before_first_step_settles_the_waiter_without_starting(self):
        supervisor = self.app.state.assistant_agent_supervisor
        ident = AgentIdentity('one', 'family-a', self.thread, str(uuid.uuid4()), 0, 'test')
        started = []

        async def execute(operation):
            started.append(operation.identity)

        operation = supervisor.submit(ident, execute)
        await supervisor.close()
        self.assertTrue(operation.result.done())
        with self.assertRaises(AgentUnavailable):
            operation.result.result()
        self.assertEqual(started, [])
        self.assertIsNone(supervisor.active)
        self.assertFalse(supervisor.operations)

    async def test_shutdown_during_vector_timeout_keeps_the_encoder_owned_until_exit(self):
        entered, release = threading.Event(), threading.Event()

        def encode(batch):
            entered.set()
            if not release.wait(5):
                raise TimeoutError('test did not release encoder')
            return [[1.] * DIMENSION for _ in batch]

        provider, headers, body = self.vector_fixture(encode)
        self.seed_recall()
        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.budget = AgentBudget(max_wall_seconds=.5)
        waiter = asyncio.create_task(self._client.post(BASE + '/thread-search', headers=headers, json=body))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 3))
            operation = supervisor.active
            response = await asyncio.wait_for(waiter, 2)
            self.assertEqual(response.json()['recall'], 'unavailable')
            self.assertTrue(operation.result.done())
            self.assertTrue(operation.invalidation.is_set())
            # The HTTP timeout already handed the worker to reconciliation.
            # A second close must not interrupt that drain either.
            supervisor.cleanup_seconds = .05
            await supervisor.close()
            await supervisor.close()
            self.assertFalse(supervisor.healthy)
            self.assertIs(supervisor.active, operation)
            self.assertIs(supervisor.lookup(operation.identity), operation)
            self.assertFalse(operation.task.done())
        finally:
            release.set()
            await asyncio.gather(waiter, return_exceptions=True)
            await self.settle()
        self.assertFalse(supervisor.operations)
        self.assertIsNone(supervisor.active)
        self.assertFalse(supervisor.runtime.question_memory._vectors)
        self.assertEqual(provider.calls, [])

    async def test_lifespan_shutdown_owns_runtime_invalidation_and_durable_failure(self):
        entered = asyncio.Event()
        cleaned = []

        class WaitingRuntime:
            async def run(inner, turn_input, tool_dispatch, invalidation):
                entered.set()
                await asyncio.Event().wait()

            async def cleanup(inner, scope):
                cleaned.append(scope)
                return True

        supervisor = self.app.state.assistant_agent_supervisor
        supervisor.runtime = WaitingRuntime()
        rid = str(uuid.uuid4())
        waiter = asyncio.create_task(self.post_turn('find photos in 2032',
                                                   request_id=rid, agent=True))
        await asyncio.wait_for(entered.wait(), 5)
        operation = supervisor.active
        await supervisor.close()
        response = await asyncio.wait_for(waiter, 5)
        self.assertEqual(response.status_code, 503, response.text)
        self.assertTrue(operation.invalidation.is_set())
        self.assertIsNone(supervisor.active)
        self.assertEqual(cleaned, [operation.scope])
        recovered = await self.read_turn(rid)
        self.assertEqual(recovered.json()['status'], 'failed')
        self.assertIsNone(recovered.json()['result'])


if __name__ == '__main__':
    unittest.main()
