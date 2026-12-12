"""HTTP contract and security checks for durable private assistant turns."""
from contextlib import closing, contextmanager
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import uuid
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from fastapi.testclient import TestClient
from app.access import discovery as d
from app.access import assistant as assistant_module
from app.access.assistant_search import SearchRuntime
from app.access.discovery_provider import MemoryIndexProvider
from app.access.discovery_transport import DiscoveryRuntime
from app.access.assistant_journal import initialize as initialize_journal
from app.access.assistant_workspace_store import LEASE_SECONDS, initialize_v2
from app.access.service import AccessService
from app.access.transport import AccessRuntime
from app.main import create_app
from phone_discovery_fixture import create, reviewed, TOKEN, SECOND, NOW

ORIGIN = 'https://photohouse.example.test'
BASE = '/assistant/workspace/v1'


def new_id():
    return str(uuid.uuid4())


class AssistantWorkspaceTurnHttpTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.database = self.root / 'synthetic.sqlite'
        with closing(sqlite3.connect(self.database)) as connection, connection:
            create(connection)
            index = reviewed(AccessService(connection, clock=lambda: NOW))
        self.now = [NOW]
        self.access = AccessRuntime(self.connection, ORIGIN, clock=lambda: self.now[0])
        self.discovery = DiscoveryRuntime(self.access, MemoryIndexProvider((index,)), d.ReadBudget())
        self.workspace = initialize_v2(self.root / 'workspace-v2.sqlite',
                                       clock=lambda: self.now[0])
        self.journal = None
        self._make_client()
        self.auth = {'Authorization': 'Bearer ' + TOKEN}

    def _make_client(self):
        self.app = create_app(access_runtime=self.access, discovery_runtime=self.discovery,
                              assistant_enabled=True,
                              assistant_workspace_store=self.workspace,
                              assistant_journal=self.journal)
        self.client = TestClient(self.app, base_url=ORIGIN)
        self.addCleanup(self.client.close)

    @contextmanager
    def connection(self):
        connection = sqlite3.connect(self.database, timeout=.25)
        connection.execute('PRAGMA foreign_keys=ON')
        connection.execute('PRAGMA query_only=ON')
        try:
            yield connection
        finally:
            connection.close()

    def update(self, sql, params=()):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(sql, params)

    def request(self, method, path, *, body=None, headers=None, raw=None):
        selected = self.auth if headers is None else headers
        if raw is not None:
            selected = dict(selected, **{'Content-Type': 'application/json'})
            return self.client.request(method, BASE + path, content=raw, headers=selected)
        return self.client.request(method, BASE + path, json=body, headers=selected)

    def thread(self, *, client_id=None, headers=None):
        body = {'library_id': 'family-a'}
        if client_id is not None:
            body['thread_id'] = client_id
        response = self.request('POST', '/threads', body=body, headers=headers)
        self.assertIn(response.status_code, (200, 201), response.text)
        return response.json()['thread']

    def turn(self, thread_id, request_id=None, revision=0, text='找照片', *,
             library='family-a', headers=None, raw=None):
        body = {'library_id': library, 'request_id': request_id or new_id(),
                'expected_revision': revision, 'text': text}
        if raw is not None:
            return self.request('POST', f'/threads/{thread_id}/turns', headers=headers, raw=raw)
        return self.request('POST', f'/threads/{thread_id}/turns', body=body, headers=headers)

    def test_full_conversation_refuses_only_new_requests_before_creating_a_receipt(self):
        self.enable_search()
        tid, rid = self.thread()['thread_id'], new_id()
        original = self.turn(tid, rid)
        self.assertEqual(original.status_code, 200, original.text)
        before = self.workspace.get_thread('one', 'family-a', tid)
        with patch('app.access.assistant_workspace_store.MAX_REQUESTS_PER_THREAD', 1):
            refused_id = new_id()
            refused = self.turn(tid, refused_id, 1, 'only videos')
            self.assertEqual(refused.status_code, 429, refused.text)
            self.assertEqual(refused.json(), {'error': 'assistant_thread_full',
                                               'detail': 'Start a new conversation'})
            self.assertNotIn('retry-after', refused.headers)
            self.assertIn('no-store', refused.headers['cache-control'])
            lookup = self.request('GET', f'/threads/{tid}/requests/{refused_id}?library_id=family-a')
            self.assertEqual(lookup.status_code, 404)
            self.assertEqual(self.workspace.get_thread('one', 'family-a', tid), before)
            self.assertEqual(self.turn(tid, revision=0).status_code, 409)
            other = self.turn(tid, revision=1, headers={'Authorization': 'Bearer ' + SECOND})
            self.assertIn(other.status_code, (403, 404))
            self.assertNotIn('assistant_thread_full', other.text)
            recovered = self.turn(tid, rid)
            self.assertEqual(recovered.status_code, 200, recovered.text)
            self.assertTrue(recovered.json()['recovered'])
            new_thread = self.thread()['thread_id']
            self.assertEqual(self.turn(new_thread).status_code, 200)
        with patch('app.access.assistant_workspace_store.MAX_EXCHANGES_PER_THREAD', 1):
            legacy_full = self.turn(tid, revision=1)
            self.assertEqual(legacy_full.status_code, 429)
            self.assertEqual(legacy_full.json()['error'], 'assistant_thread_full')
        with patch('app.access.assistant_workspace_store.MAX_REQUESTS', 1):
            unavailable = self.turn(tid, revision=1)
            self.assertEqual(unavailable.status_code, 503)
            self.assertEqual(unavailable.json()['error'], 'workspace_unavailable')

    def test_capabilities_admit_server_owned_turns_only_with_discovery_and_healthy_v2_store(self):
        capabilities = self.request('GET', '/capabilities?library_id=family-a').json()
        self.assertTrue(capabilities['server_owned_turns'])
        self.assertEqual(capabilities['applied_preferences'], ['locale'])

        unavailable = TestClient(create_app(access_runtime=self.access,
            assistant_enabled=True, assistant_workspace_store=self.workspace), base_url=ORIGIN)
        self.addCleanup(unavailable.close)
        response = unavailable.get(BASE + '/capabilities?library_id=family-a', headers=self.auth)
        self.assertFalse(response.json()['server_owned_turns'])
        self.assertEqual(response.json().get('applied_preferences', []), [])

        self.app.state.assistant_workspace_healthy = False
        response = self.request('GET', '/capabilities?library_id=family-a')
        self.assertFalse(response.json()['server_owned_turns'])

    def enable_search(self):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute('''CREATE TABLE access_stories (
                id TEXT PRIMARY KEY, asset_id INTEGER, library_id TEXT, author_id TEXT,
                revision INTEGER, title TEXT, text TEXT, updated_at INTEGER, deleted INTEGER)''')
        return self.auth | {'X-PhotoHouse-Search-Version': '2'}

    def test_three_turn_month_refinement_preserves_context_and_is_recoverable(self):
        from datetime import datetime, timezone
        self.now[0] = datetime(2026, 10, 30, 12, tzinfo=timezone.utc).timestamp()
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        cases = (
            ('找去年九月份的照片', 'image', '2025-09-01', '2025-09-30'),
            ('只看视频', 'video', '2025-09-01', '2025-09-30'),
            ('改成十月份', 'video', '2025-10-01', '2025-10-31'),
        )
        for revision, (words, media, start, end) in enumerate(cases):
            rid = new_id()
            response = self.turn(tid, rid, revision, words, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            value = response.json()
            self.assertEqual(value['revision'], revision + 1)
            self.assertEqual(value['result']['kind'], 'results')
            self.assertEqual(value['result']['filters'], {'media': [media], 'date': {'from': start, 'to': end}})
            recovered = self.request('GET', f'/threads/{tid}/requests/{rid}?library_id=family-a', headers=headers)
            self.assertEqual(recovered.status_code, 200, recovered.text)
            self.assertEqual(recovered.json()['result'], value['result'])

    def test_english_and_mixed_last_month_journeys_keep_refinements_in_owned_turns(self):
        from datetime import datetime, timezone
        self.now[0] = datetime(2026, 10, 30, 12, tzinfo=timezone.utc).timestamp()
        headers = self.enable_search()
        journeys = (
            ('Find photos from last September', 'only videos', 'make it October'),
            ('Find photos from last  year September', 'only videos', 'make it October'),
            ('find去年September的photos', '只看 videos', 'October'),
        )
        expected = (
            {'media': ['image'], 'date': {'from': '2025-09-01', 'to': '2025-09-30'}},
            {'media': ['video'], 'date': {'from': '2025-09-01', 'to': '2025-09-30'}},
            {'media': ['video'], 'date': {'from': '2025-10-01', 'to': '2025-10-31'}},
        )
        for journey in journeys:
            with self.subTest(journey=journey):
                tid = self.thread()['thread_id']
                for revision, (words, filters) in enumerate(zip(journey, expected)):
                    response = self.turn(tid, revision=revision, text=words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()
                    self.assertEqual(result['revision'], revision + 1)
                    self.assertEqual(result['result']['kind'], 'results')
                    self.assertEqual(result['result']['filters'], filters)

        for words in ('Find photos from lastSeptember', 'Find photos from last九月'):
            with self.subTest(words=words):
                malformed = self.turn(self.thread()['thread_id'], text=words, headers=headers)
                self.assertEqual(malformed.status_code, 200, malformed.text)
                self.assertEqual(malformed.json()['result']['kind'], 'clarification')

    def test_polite_video_refinement_keeps_the_corrected_month(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        cases = (
            ('Show me photos from February 2026', 'image', '2026-02-01', '2026-02-28', []),
            ('Actually, January', 'image', '2026-01-01', '2026-01-31', ['101']),
            ('有没有视频', 'video', '2026-01-01', '2026-01-31', []),
            ('Any photos?', 'image', '2026-01-01', '2026-01-31', ['101']),
            ('Could you narrow it to videos?', 'video', '2026-01-01', '2026-01-31', []),
            ('Could you narrow the results to photos from January?', 'image', '2026-01-01', '2026-01-31', ['101']),
            ('小贾，麻烦只看一月的视频', 'video', '2026-01-01', '2026-01-31', []),
            ('可以只看一月二日的照片吗', 'image', '2026-01-02', '2026-01-02', ['101']),
            ('只看一月二日', 'image', '2026-01-02', '2026-01-02', ['101']),
        )
        for revision, (words, media, start, end, ids) in enumerate(cases):
            with self.subTest(words=words):
                response = self.turn(tid, revision=revision, text=words, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                value = response.json()
                result = value['result']
                self.assertEqual(value['revision'], revision + 1)
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(result['filters'], {'media': [media], 'date': {'from': start, 'to': end}})
                self.assertEqual([item['id'] for item in result['items']], ids)
                self.assertIsNone(result['effect'])
                if media == 'video' and words.isascii():
                    self.assertTrue(result['reply'].startswith(
                        'No matching videos with a recorded capture date'), result['reply'])

    def test_bilingual_year_ranges_use_capture_dates_in_owned_recoverable_turns(self):
        self.enable_search()
        self.update("UPDATE assets SET mime='video/mp4',taken_at='2019-01-01 00:00:00.000000' WHERE id=101")
        self.update("UPDATE assets SET mime='video/mp4',taken_at='2020-12-31 23:59:59.999999' WHERE id=103")
        self.update("UPDATE assets SET mime='video/mp4',taken_at='2019-06-01' WHERE id IN (201,999)")
        self.update("UPDATE assets SET status='active',taken_at=NULL WHERE id=102")
        with closing(sqlite3.connect(self.database)) as connection:
            connection.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(connection, clock=lambda: NOW))
        self.discovery = DiscoveryRuntime(self.access, MemoryIndexProvider((index,)), d.ReadBudget())
        self._make_client()
        planner = Mock()
        planner.propose.side_effect = AssertionError('Explicit date ranges need no inference')
        self.app.state.assistant_intent_planner = planner
        for version in ('2', '3'):
            headers = self.auth | {'X-PhotoHouse-Search-Version': version}
            for words in ('查找2019年到2020年的视频', 'find videos from 2019 to 2020',
                          'find 2019年到2020年的videos'):
                with self.subTest(version=version, words=words):
                    tid = self.thread()['thread_id']
                    rid = new_id()
                    response = self.turn(tid, rid, text=words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()['result']
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters'], {'media': ['video'],
                        'date': {'from': '2019-01-01', 'to': '2020-12-31'}})
                    self.assertEqual([item['id'] for item in result['items']], ['103', '101'])
                    self.assertEqual([item['match_reasons'] for item in result['items']], [
                        [{'source': 'capture_date', 'value': '2020-12-31'}],
                        [{'source': 'capture_date', 'value': '2019-01-01'}]])
                    self.assertIsNone(result['effect'])
                    recovered = self.request('GET',
                        f'/threads/{tid}/requests/{rid}?library_id=family-a', headers=headers)
                    self.assertEqual(recovered.status_code, 200, recovered.text)
                    self.assertEqual(recovered.json()['result'], result)
                    refined = self.turn(tid, revision=1, text='2019年到2019年', headers=headers)
                    self.assertEqual(refined.status_code, 200, refined.text)
                    self.assertEqual(refined.json()['result']['filters'], {'media': ['video'],
                        'date': {'from': '2019-01-01', 'to': '2019-12-31'}})
                    self.assertEqual([item['id'] for item in refined.json()['result']['items']], ['101'])
        planner.propose.assert_not_called()

    def test_bare_reviewed_people_answer_is_saved_recoverable_and_thread_scoped(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        initial = self.turn(tid, text='find photos in 2025', headers=headers).json()['result']
        self.assertEqual(initial['kind'], 'results', initial)
        rid = new_id()
        response = self.turn(tid, rid, 1, 'Sample Adult', headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['filters'], {**initial['filters'],
                                            'people': {'ids': ['302'], 'match': 'any'}})
        self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertIsNone(result['effect'])
        recovered = self.request('GET', f'/threads/{tid}/requests/{rid}?library_id=family-a',
                                 headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result'], result)
        other = self.thread()['thread_id']
        unrelated = self.turn(other, text='Sample Adult', headers=headers).json()['result']
        self.assertNotEqual(unrelated['kind'], 'results', unrelated)
        self.assertIsNone(unrelated['context'])
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.request('GET', f'/threads/{tid}/requests/{rid}?library_id=family-a',
                              headers=headers)
        self.assertIn(denied.status_code, (401, 403))

    def test_search_v2_capability_is_negotiated_and_other_workspace_routes_stay_legacy(self):
        headers = self.enable_search()
        legacy = self.request('GET', '/capabilities?library_id=family-a')
        self.assertNotIn('search', legacy.json())
        current = self.request('GET', '/capabilities?library_id=family-a', headers=headers)
        self.assertEqual(current.status_code, 200, current.text)
        self.assertEqual(current.json()['version'], 1)
        self.assertEqual(current.json()['search'],
                         {'version': 2, 'date_basis': 'capture', 'perspective': None})
        for path in ('/threads?library_id=family-a', '/preferences?library_id=family-a',
                     '/saved-memory-capabilities?library_id=family-a'):
            self.assertEqual(self.request('GET', path, headers=headers).status_code, 400)
        denied = self.request('GET', '/capabilities?library_id=family-a',
                              headers={'X-PhotoHouse-Search-Version': '2'})
        self.assertEqual(denied.status_code, 401)

    def test_search_v2_text_refinement_open_recovery_and_original_version_are_preserved(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        first_id = new_id()
        found = self.turn(tid, first_id, text='找照片', headers=headers)
        self.assertEqual(found.status_code, 200, found.text)
        result = found.json()['result']
        self.assertEqual((found.json()['version'], result['version']), (1, 2))
        self.assertEqual(result['context']['search_version'], 2)
        self.assertEqual([item['id'] for item in result['items']], ['103', '101'])
        self.assertEqual(result['interpretation'], {'date_basis': 'capture',
            'people': [], 'tags': [], 'locations': [], 'perspective': None})

        opened_id = new_id()
        opened = self.turn(tid, opened_id, revision=1, text='打开第二个', headers=headers)
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(opened.json()['result']['effect'], {'type': 'open_asset', 'asset_id': '101'})
        engine_calls = []
        original_call = SearchRuntime.call

        def counted_call(runtime, operation, token, library, cancelled, values):
            engine_calls.append(operation)
            return original_call(runtime, operation, token, library, cancelled, values)

        with patch.object(SearchRuntime, 'call', new=counted_call):
            restored = self.request(
                'GET', f'/threads/{tid}/requests/{opened_id}?library_id=family-a', headers=headers)
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(engine_calls, ['search'])  # Current source/scope revalidation only.
        self.assertTrue(restored.json()['recovered'])
        self.assertEqual(restored.json()['result']['version'], 2)
        self.assertEqual(restored.json()['result']['kind'], 'results')
        self.assertIsNone(restored.json()['result']['effect'])
        self.assertEqual([item['id'] for item in restored.json()['result']['items']], ['103', '101'])
        downgrade = self.request('GET', f'/threads/{tid}/requests/{opened_id}?library_id=family-a')
        self.assertEqual(downgrade.status_code, 409)
        replay = self.turn(tid, first_id, text='找照片')
        self.assertEqual(replay.status_code, 409)

        narrowed = self.turn(tid, revision=2, text='只看2026年的', headers=headers)
        self.assertEqual(narrowed.status_code, 200, narrowed.text)
        self.assertEqual([item['id'] for item in narrowed.json()['result']['items']], ['101'])
        self.assertEqual(narrowed.json()['result']['items'][0]['match_reasons'],
                         [{'source': 'capture_date', 'value': '2026-01-02'}])
        text = self.turn(tid, revision=3, text='找包含“Portrait”的照片', headers=headers)
        self.assertEqual(text.status_code, 200, text.text)
        self.assertEqual(text.json()['result']['filters'], {'media': ['image'], 'text': 'Portrait'})
        self.assertEqual(text.json()['result']['items'][0]['match_reasons'][0]['source'], 'generated_caption')
        row = self.workspace.get_turn('one', 'family-a', tid, text.json()['request_id'])
        self.assertNotIn('interpretation', row['result_summary'])
        self.assertNotIn('items', row['result_summary'])

    def test_people_followups_use_owned_context_and_survive_clarification_and_recovery(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        first = self.turn(tid, text='找示例儿童和示例成人一起的照片', headers=headers)
        self.assertEqual(first.status_code, 200, first.text)
        initial = first.json()['result']
        self.assertEqual(initial['filters'], {
            'media': ['image'], 'people': {'ids': ['301', '302'], 'match': 'all'}})
        self.assertEqual([item['id'] for item in initial['items']], ['103'])

        changed_id = new_id()
        changed = self.turn(tid, changed_id, revision=1,
                            text='他们2026年的photos', headers=headers)
        self.assertEqual(changed.status_code, 200, changed.text)
        result = changed.json()['result']
        self.assertEqual(result['version'], 2)
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual(result['filters'], {**initial['filters'],
            'date': {'from': '2026-01-01', 'to': '2026-12-31'}})
        self.assertEqual(result['items'], [])
        self.assertIsNone(result['effect'])

        # The wrong singular reference preserves the server-owned search scope.
        unclear = self.turn(tid, revision=2, text='her videos', headers=headers)
        self.assertEqual(unclear.status_code, 200, unclear.text)
        clarification = unclear.json()['result']
        self.assertEqual(clarification['kind'], 'clarification', clarification)
        self.assertEqual(clarification['context'], result['context'])
        self.assertEqual(clarification['filters'], result['filters'])
        self.assertIsNone(clarification['effect'])
        resumed = self.turn(tid, revision=3, text='same people, any date', headers=headers)
        self.assertEqual(resumed.status_code, 200, resumed.text)
        self.assertEqual(resumed.json()['result']['filters'], initial['filters'])
        self.assertEqual([item['id'] for item in resumed.json()['result']['items']], ['103'])

        recovered = self.request('GET',
            f'/threads/{tid}/requests/{changed_id}?library_id=family-a', headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result']['filters'], result['filters'])
        self.assertIsNone(recovered.json()['result']['effect'])
        # A different thread has no selected people to borrow from this one.
        other_tid = self.thread()['thread_id']
        unrelated = self.turn(other_tid, text='same people', headers=headers)
        self.assertEqual(unrelated.status_code, 200, unrelated.text)
        self.assertEqual(unrelated.json()['result']['kind'], 'clarification')
        self.assertIsNone(unrelated.json()['result']['context'])

    def test_bilingual_keep_people_followups_apply_other_slots_without_guessing(self):
        headers = self.enable_search()
        thread = self.thread()['thread_id']
        first = self.turn(thread, text='find photos of Sample Child in September 2025', headers=headers)
        self.assertEqual(first.status_code, 200, first.text)
        initial = first.json()['result']
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['filters']['people'], {'ids': ['301'], 'match': 'any'})
        media = {**initial['filters'], 'media': ['video']}
        october = {**media, 'date': {'from': '2025-10-01', 'to': '2025-10-31'}}
        for revision, words, expected in (
                (1, 'only videos and keep the same people', media),
                (2, '改成十月份，保留人物条件', october),
                (3, '保留人物条件。', october)):
            with self.subTest(words=words):
                response = self.turn(thread, revision=revision, text=words, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(result['filters'], expected)
                self.assertEqual(result['context']['filters'], expected)
                self.assertIsNone(result['effect'])

        conflict = self.turn(thread, revision=4, text='keep the same people and Sample Adult',
                             headers=headers).json()['result']
        self.assertEqual(conflict['kind'], 'clarification', conflict)
        self.assertEqual(conflict['filters'], october)

        other_thread = self.thread()['thread_id']
        without_people = self.turn(other_thread, text='find photos in September 2025',
                                   headers=headers).json()['result']
        no_person = self.turn(other_thread, revision=1, text='keep the same people',
                              headers=headers).json()['result']
        self.assertEqual(no_person['kind'], 'clarification', no_person)
        self.assertEqual(no_person['filters'], without_people['filters'])
        self.assertNotIn('people', no_person['filters'])

    def test_bilingual_corrections_keep_owned_scope_and_recover_exact_request(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        first = self.turn(tid, text='find Sample Child photos in 2025', headers=headers)
        self.assertEqual(first.status_code, 200, first.text)
        initial = first.json()['result']
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual([item['id'] for item in initial['items']], ['103'])

        correction_id = new_id()
        corrected = self.turn(tid, correction_id, revision=1,
                              text='不是2025年，是2026年', headers=headers)
        self.assertEqual(corrected.status_code, 200, corrected.text)
        result = corrected.json()['result']
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual(result['filters'], {**initial['filters'],
            'date': {'from': '2026-01-01', 'to': '2026-12-31'}})
        self.assertEqual([item['id'] for item in result['items']], ['101'])
        self.assertIsNone(result['effect'])

        mismatch = self.turn(tid, revision=2,
                             text='not 2025 but 2024', headers=headers)
        self.assertEqual(mismatch.status_code, 200, mismatch.text)
        unclear = mismatch.json()['result']
        self.assertEqual(unclear['kind'], 'clarification', unclear)
        self.assertEqual(unclear['context'], result['context'])
        self.assertEqual(unclear['items'], result['items'])
        self.assertIn('current search', unclear['reply'])

        changed = self.turn(tid, revision=3, text='no, I meant videos', headers=headers)
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json()['result']['filters'], {
            **result['filters'], 'media': ['video']})
        self.assertEqual(changed.json()['result']['items'], [])
        self.assertIsNone(changed.json()['result']['effect'])
        recovered = self.request('GET',
            f'/threads/{tid}/requests/{correction_id}?library_id=family-a', headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result']['filters'], result['filters'])
        self.assertEqual(recovered.json()['result']['items'], result['items'])
        self.assertIsNone(recovered.json()['result']['effect'])
        isolated = self.turn(self.thread()['thread_id'], text='I meant photos', headers=headers)
        self.assertEqual(isolated.status_code, 200, isolated.text)
        self.assertEqual(isolated.json()['result']['kind'], 'clarification')
        self.assertIsNone(isolated.json()['result']['context'])

    def test_filter_explanation_uses_owned_context_and_recovers_without_changes(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        found = self.turn(tid, text='find Sample Child photos in 2026', headers=headers)
        self.assertEqual(found.status_code, 200, found.text)
        initial = found.json()['result']
        explained_id = new_id()
        explained = self.turn(tid, explained_id, revision=1,
                              text='现在筛选了哪些条件？', headers=headers)
        self.assertEqual(explained.status_code, 200, explained.text)
        result = explained.json()['result']
        self.assertEqual(result['kind'], 'results', result)
        for key in ('context', 'filters', 'items', 'total', 'interpretation'):
            self.assertEqual(result[key], initial[key])
        self.assertIn('Sample Child', result['reply'])
        self.assertIn('2026-01-01', result['reply'])
        self.assertIsNone(result['effect'])
        recovered = self.request('GET',
            f'/threads/{tid}/requests/{explained_id}?library_id=family-a', headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result']['reply'], result['reply'])
        self.assertEqual(recovered.json()['result']['filters'], initial['filters'])
        self.assertIsNone(recovered.json()['result']['effect'])
        corrected = self.turn(tid, revision=2, text='I meant videos', headers=headers)
        self.assertEqual(corrected.status_code, 200, corrected.text)
        self.assertEqual(corrected.json()['result']['filters'], {
            **initial['filters'], 'media': ['video']})
        other = self.turn(self.thread()['thread_id'], text='what filters are active', headers=headers)
        self.assertEqual(other.status_code, 200, other.text)
        self.assertEqual(other.json()['result']['kind'], 'clarification')
        self.assertIsNone(other.json()['result']['context'])
        self.update("UPDATE captions SET text='Changed source' WHERE id=1")
        stale = self.request('GET',
            f'/threads/{tid}/requests/{explained_id}?library_id=family-a', headers=headers)
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_search_readiness_failure_preserves_owned_history_and_preferences(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        self.turn(tid)
        self.app.state.discovery_runtime = DiscoveryRuntime(self.access, MemoryIndexProvider(()), d.ReadBudget())
        capabilities = self.request('GET', '/capabilities?library_id=family-a', headers=headers)
        self.assertEqual(capabilities.status_code, 200, capabilities.text)
        value = capabilities.json()
        self.assertTrue(value['available'])
        self.assertTrue(value['threads'])
        self.assertTrue(value['preferences'])
        self.assertFalse(value['server_owned_turns'])
        self.assertNotIn('search', value)
        history = self.request('GET', f'/threads/{tid}?library_id=family-a')
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual(len(history.json()['exchanges']), 1)
        self.assertEqual(self.request('GET', '/preferences?library_id=family-a').status_code, 200)

    def test_search_v2_rehydrates_reviewed_labels_and_checks_current_source_and_membership(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        response = self.turn(tid, text='找示例儿童和示例成人一起的照片', headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['filters']['people'], {'ids': ['301', '302'], 'match': 'all'})
        self.assertEqual(result['interpretation']['people'], [
            {'id': '301', 'label': 'Sample Child / 示例儿童'},
            {'id': '302', 'label': 'Sample Adult / 示例成人'}])
        request_id = response.json()['request_id']
        path = f'/threads/{tid}/requests/{request_id}?library_id=family-a'
        fresh = self.request('GET', path, headers=headers)
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['result']['interpretation'], result['interpretation'])
        self.update('UPDATE captions SET text=? WHERE id=2', ('Changed source',))
        self.assertEqual(self.request('GET', path, headers=headers).status_code, 409)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        self.assertIn(self.request('GET', path, headers=headers).status_code, (401, 403))

    def test_search_v2_client_reads_legacy_without_reinterpreting_and_can_start_new_search(self):
        headers = self.enable_search()
        tid = self.thread()['thread_id']
        legacy = self.turn(tid)
        rid = legacy.json()['request_id']
        read = self.request('GET', f'/threads/{tid}/requests/{rid}?library_id=family-a', headers=headers)
        self.assertEqual(read.status_code, 200, read.text)
        self.assertEqual(read.json()['result']['version'], 1)
        self.assertNotIn('interpretation', read.json()['result'])
        refine = self.turn(tid, revision=1, text='只看2026年的', headers=headers)
        self.assertEqual(refine.status_code, 409)
        fresh = self.turn(tid, revision=1, text='找包含“Portrait”的照片', headers=headers)
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['result']['version'], 2)

    def test_server_owned_context_preference_effect_recovery_and_exchange_ids(self):
        saved = self.request('PUT', '/preferences', body={
            'library_id': 'family-a', 'expected_revision': 0, 'locale': 'en'})
        self.assertEqual(saved.status_code, 200, saved.text)
        thread = self.thread()

        found = self.turn(thread['thread_id'], text='找照片')
        self.assertEqual(found.status_code, 200, found.text)
        envelope = found.json()
        self.assertEqual(set(envelope), {'version', 'thread_id', 'request_id', 'status',
                                         'revision', 'recovered', 'error', 'result'})
        self.assertEqual((envelope['version'], envelope['status'], envelope['revision']),
                         (1, 'completed', 1))
        self.assertFalse(envelope['recovered'])
        self.assertEqual(envelope['result']['kind'], 'results')
        self.assertIn('Found', envelope['result']['reply'])
        self.assertIsNone(envelope['result']['effect'])

        opened_id = new_id()
        opened = self.turn(thread['thread_id'], opened_id, 1, 'open the first result')
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(opened.json()['result']['kind'], 'open')
        self.assertEqual(opened.json()['result']['effect']['type'], 'open_asset')
        self.assertFalse(opened.json()['recovered'])

        recovered_path = f"/threads/{thread['thread_id']}/requests/{opened_id}?library_id=family-a"
        recovered = self.request('GET', recovered_path)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result']['kind'], 'results')
        self.assertIsNone(recovered.json()['result']['effect'])

        repeated = self.turn(thread['thread_id'], opened_id, 1, 'open the first result')
        self.assertEqual(repeated.status_code, 200, repeated.text)
        self.assertTrue(repeated.json()['recovered'])
        self.assertEqual(repeated.json()['result']['kind'], 'results')
        self.assertIsNone(repeated.json()['result']['effect'])

        detail = self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a").json()
        self.assertEqual(detail['latest_request_id'], opened_id)
        self.assertEqual([exchange['request_id'] for exchange in detail['exchanges']],
                         [envelope['request_id'], opened_id])

    def test_duplicate_request_id_does_not_call_engine_and_stale_revision_conflicts(self):
        thread = self.thread()
        request_id = new_id()
        with patch('app.access.assistant._turn', wraps=assistant_module._turn) as engine_turn:
            first = self.turn(thread['thread_id'], request_id, 0, '找照片')
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(engine_turn.call_count, 1)
            replay = self.turn(thread['thread_id'], request_id, 0, '找照片')
            self.assertEqual(replay.status_code, 200, replay.text)
            self.assertTrue(replay.json()['recovered'])
            self.assertEqual(engine_turn.call_count, 1)

        stale = self.turn(thread['thread_id'], new_id(), 0, '找视频')
        self.assertEqual(stale.status_code, 409, stale.text)
        detail = self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a").json()
        self.assertEqual(detail['thread']['revision'], 1)
        self.assertEqual(len(detail['exchanges']), 1)

    def test_thread_creation_is_idempotent_and_never_adopts_foreign_threads(self):
        client_id = new_id()
        first = self.thread(client_id=client_id)
        again = self.thread(client_id=client_id)
        self.assertEqual(first['thread_id'], client_id)
        self.assertEqual(again['thread_id'], client_id)

        for owner_token in (SECOND,):
            owner = {'Authorization': 'Bearer ' + owner_token}
            conflict = self.request('POST', '/threads', headers=owner,
                                    body={'library_id': 'family-a', 'thread_id': client_id})
            self.assertIn(conflict.status_code, (404, 409), conflict.text)

    def test_exact_body_uuid_revision_utf8_size_and_client_supplied_context_are_rejected(self):
        thread = self.thread()
        invalid = [
            {'library_id': 'family-a', 'request_id': 'not-a-uuid',
             'expected_revision': 0, 'text': 'find photos'},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': True, 'text': 'find photos'},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': 0, 'text': 'find photos', 'context': {}},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': 0, 'text': 'find photos', 'reply': 'forged'},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': 0, 'text': 'find photos', 'effect': {'type': 'open_asset'}},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': 0, 'text': 'find\u0000photos'},
            {'library_id': 'family-a', 'request_id': new_id(),
             'expected_revision': 0, 'text': 'find\u007fphotos'},
        ]
        for body in invalid:
            with self.subTest(body=body):
                response = self.request('POST', f"/threads/{thread['thread_id']}/turns", body=body)
                self.assertEqual(response.status_code, 400, response.text)
        duplicate = self.turn(thread['thread_id'], raw=(
            '{"library_id":"family-a","request_id":"%s","expected_revision":0,'
            '"text":"find photos","text":"find videos"}' % new_id()))
        self.assertEqual(duplicate.status_code, 400, duplicate.text)
        over_limit = self.turn(thread['thread_id'], text='找' * 342)
        self.assertEqual(over_limit.status_code, 400, over_limit.text)
        boundary = self.turn(thread['thread_id'], text='找' * 341)
        self.assertEqual(boundary.status_code, 200, boundary.text)
        too_large = self.turn(thread['thread_id'], raw=b' ' * (20 * 1024 + 1))
        self.assertEqual(too_large.status_code, 413, too_large.text)

    def test_expired_compute_lease_cannot_commit_and_get_reports_interrupted(self):
        thread = self.thread()
        request_id = new_id()
        original = assistant_module._turn

        def late_result(*args, **kwargs):
            result = original(*args, **kwargs)
            self.now[0] += LEASE_SECONDS
            return result

        with patch('app.access.assistant._turn', side_effect=late_result):
            late = self.turn(thread['thread_id'], request_id, 0, '找照片')
        self.assertEqual(late.status_code, 200, late.text)
        self.assertEqual(late.json()['status'], 'interrupted')
        self.assertFalse(late.json()['recovered'])
        recovered = self.request('GET',
            f"/threads/{thread['thread_id']}/requests/{request_id}?library_id=family-a")
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['status'], 'interrupted')
        self.assertTrue(recovered.json()['recovered'])
        self.assertIsNone(recovered.json()['result'])
        self.assertEqual(self.workspace.get_thread('one', 'family-a', thread['thread_id'])['thread']['revision'], 0)

    def test_recovery_revalidates_current_source_binding(self):
        thread = self.thread()
        created = self.turn(thread['thread_id'], text='找照片')
        self.assertEqual(created.status_code, 200, created.text)
        request_id = created.json()['request_id']
        # A source change invalidates the discovery fingerprint saved with this result.
        self.update("UPDATE captions SET text='Changed after search' WHERE asset_id=103")
        recovered = self.request('GET',
            f"/threads/{thread['thread_id']}/requests/{request_id}?library_id=family-a")
        self.assertIn(recovered.status_code, (404, 409), recovered.text)

    def test_opted_in_thread_read_exposes_only_its_current_pending_request(self):
        thread_id = self.thread()['thread_id']
        ready = self.turn(thread_id)
        self.assertEqual(ready.status_code, 200, ready.text)
        request_id = new_id()
        question = 'Find the latest photos I was looking for'
        self.workspace.begin_turn('one', 'family-a', thread_id, request_id, 1, question)
        path = f'/threads/{thread_id}?library_id=family-a'
        requested = {**self.auth, 'X-PhotoHouse-Pending-Turn-Version': '1'}

        legacy = self.request('GET', path)
        self.assertNotIn('pending_turn', legacy.json())
        self.assertNotIn(question, legacy.text)
        detail = self.request('GET', path, headers=requested)
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual(detail.headers['cache-control'], 'no-store')
        self.assertEqual(detail.json()['latest_request_id'], ready.json()['request_id'])
        self.assertEqual(detail.json()['pending_turn'], {'version': 1, 'request_id': request_id,
                                                       'revision': 1, 'text': question})
        other = self.request('GET', path, headers={**requested, 'Authorization': 'Bearer ' + SECOND})
        self.assertEqual(other.status_code, 404)
        self.assertNotIn(question, other.text)
        self.assertEqual(self.request('GET', path,
            headers={**requested, 'X-PhotoHouse-Pending-Turn-Version': '2'}).status_code, 400)

        self.now[0] += LEASE_SECONDS
        expired = self.request('GET', f'/threads/{thread_id}/requests/{request_id}?library_id=family-a')
        self.assertEqual(expired.json()['status'], 'interrupted')
        self.assertIsNone(self.request('GET', path, headers=requested).json()['pending_turn'])
        self.update("UPDATE access_memberships SET status='requested' "
                    "WHERE account_id='one' AND library_id='family-a'")
        denied = self.request('GET', path, headers=requested)
        self.assertEqual(denied.status_code, 401)
        self.assertNotIn(question, denied.text)

    def test_discard_is_scoped_idempotent_and_preserves_completed_turns(self):
        thread_id = self.thread()['thread_id']
        ready = self.turn(thread_id).json()
        self.assertEqual(ready['status'], 'completed')
        request_id = new_id()
        question = 'Find videos'
        self.workspace.begin_turn('one', 'family-a', thread_id, request_id, 1, question)
        path = f'/threads/{thread_id}/requests/{request_id}'
        body = {'library_id': 'family-a', 'expected_revision': 1}
        self.assertEqual(self.request('POST', path + '/discard', body=body,
            headers={'Authorization': 'Bearer ' + SECOND}).status_code, 404)
        self.assertEqual(self.request('POST', path + '/discard',
            body={**body, 'expected_revision': 0}).status_code, 409)

        first = self.request('POST', path + '/discard', body=body)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.headers['cache-control'], 'no-store')
        receipt = {'version': 1, 'thread_id': thread_id, 'request_id': request_id,
                   'revision': 1, 'discarded': True}
        self.assertEqual(first.json(), receipt)
        self.assertEqual(self.request('POST', path + '/discard', body=body).json(), receipt)
        recovered = self.request('GET', path + '?library_id=family-a').json()
        self.assertEqual((recovered['status'], recovered['error'], recovered['result']),
                         ('interrupted', 'request_cancelled', None))
        self.assertEqual(self.turn(thread_id, request_id, 1, question).json(), recovered)

        completed = self.request('POST',
            f"/threads/{thread_id}/requests/{ready['request_id']}/discard",
            body={**body, 'expected_revision': 0})
        self.assertEqual(completed.status_code, 200)
        self.assertIs(completed.json()['discarded'], False)
        detail = self.request('GET', f'/threads/{thread_id}?library_id=family-a').json()
        self.assertEqual(detail['latest_request_id'], ready['request_id'])
        self.assertEqual(detail['thread']['revision'], 1)
        self.assertEqual(len(detail['exchanges']), 1)

    def test_foreign_account_library_and_revoked_membership_are_unavailable(self):
        thread = self.thread()
        self.update("INSERT INTO access_memberships VALUES('one','family-b','approved','viewer',1,NULL,0,'one')")
        for headers, library in (({'Authorization': 'Bearer ' + SECOND}, 'family-a'),
                                 (self.auth, 'family-b')):
            self.assertEqual(self.request('GET',
                f"/threads/{thread['thread_id']}?library_id={library}", headers=headers).status_code,
                404)
            self.assertEqual(self.request('GET',
                f"/threads/{thread['thread_id']}/requests/{new_id()}?library_id={library}",
                headers=headers).status_code, 404)
        self.update("UPDATE access_memberships SET status='requested' "
                    "WHERE account_id='one' AND library_id='family-a'")
        denied = self.turn(thread['thread_id'])
        self.assertEqual(denied.status_code, 401, denied.text)

    def test_journal_finalize_failure_keeps_committed_workspace_request_recoverable(self):
        self.journal = initialize_journal(self.root / 'journal.sqlite')
        self.journal.clock = lambda: self.now[0]
        self.client.close()
        self._make_client()
        self.auth = {'Authorization': 'Bearer ' + TOKEN}
        thread = self.thread()
        request_id = new_id()
        with patch.object(self.journal, 'finish', side_effect=RuntimeError('synthetic journal fault')):
            uncertain = self.turn(thread['thread_id'], request_id, 0, '找照片')
        self.assertEqual(uncertain.status_code, 503, uncertain.text)
        self.assertEqual(self.workspace.get_thread('one', 'family-a', thread['thread_id'])['thread']['revision'], 1)

        with patch('app.access.assistant._turn', side_effect=AssertionError('must not rerun')):
            recovered = self.request('GET',
                f"/threads/{thread['thread_id']}/requests/{request_id}?library_id=family-a")
            self.assertEqual(recovered.status_code, 200, recovered.text)
            self.assertTrue(recovered.json()['recovered'])
            replay = self.turn(thread['thread_id'], request_id, 0, '找照片')
            self.assertEqual(replay.status_code, 200, replay.text)
            self.assertTrue(replay.json()['recovered'])


if __name__ == '__main__':
    unittest.main()
