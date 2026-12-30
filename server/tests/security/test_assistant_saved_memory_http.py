"""Opt-in saved-memory assistant transport keeps recovery and scope safe."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import uuid
from unittest.mock import patch

SECURITY = Path(__file__).resolve().parent
ROOT = SECURITY.parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(SECURITY))

from fastapi.testclient import TestClient
from app.access import assistant_workspace_transport as workspace_transport
from app.access.assistant_memory_discovery import AssistantMemoryDiscovery
from app.access import discovery as discovery_module
from app.access.assistant_journal import initialize as initialize_journal
from app.access.assistant_workspace_store import RETENTION_SECONDS, initialize_v2
from app.access.assistant_speech import LocalAssistantTts
from app.access.discovery_provider import MemoryIndexProvider
from app.access.discovery_transport import DiscoveryRuntime
from app.access.service import AccessService
from app.access.transport import AccessRuntime
from app.main import create_app
import prepare_access_discovery_index as index_producer
import test_assistant_saved_memory_tool as tool_fixture
from test_assistant_workspace_reply_speech import valid_audio

ORIGIN = 'https://photohouse.example.test'
BASE = '/assistant/workspace/v1'
ACCEPTS = ['saved_memory_cards_v1']


def new_id():
    return str(uuid.uuid4())


class FakeTts(LocalAssistantTts):
    def __init__(self):
        self.calls = []
        self.audio = valid_audio()

    def synthesize(self, words, language):
        self.calls.append((words, language))
        return self.audio


class AssistantSavedMemoryHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tool_fixture.AssistantSavedMemoryToolTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        tool_fixture.AssistantSavedMemoryToolTests.tearDownClass()

    def setUp(self):
        self.helper = tool_fixture.AssistantSavedMemoryToolTests()
        self.helper.setUp()
        self.addCleanup(self.helper.doCleanups)
        self.library_fixture = self.helper.library_fixture
        self.token = self.helper.owner
        self.temp = tempfile.TemporaryDirectory(prefix='saved-memory-http-')
        self.addCleanup(self.temp.cleanup)
        private_root = Path(self.temp.name).resolve()
        self.workspace = initialize_v2(private_root / 'workspace.sqlite',
                                       clock=lambda: self.library_fixture.now)
        self.journal = initialize_journal(private_root / 'journal.sqlite')
        self.tts = FakeTts()
        self.access = AccessRuntime(self.connection, ORIGIN,
                                    clock=lambda: self.library_fixture.now)
        with self.library_fixture.connection() as db:
            domain = AccessService(db, clock=lambda: self.library_fixture.now)
            self.account = domain.profile(self.token)['account_id']
            index, _catalog = index_producer.derive(db, 'family-a', '1')
        self.discovery = DiscoveryRuntime(
            self.access, MemoryIndexProvider((index,)), discovery_module.ReadBudget())
        self._make_client(enabled=False)

    @contextmanager
    def connection(self):
        with self.library_fixture.connection() as db:
            db.execute('PRAGMA query_only=ON')
            yield db

    def _make_client(self, *, enabled):
        self.app = create_app(
            access_runtime=self.access, discovery_runtime=self.discovery,
            assistant_enabled=True, memory_collaboration_enabled=True,
            assistant_saved_memory_cards_enabled=enabled,
            assistant_workspace_store=self.workspace, assistant_journal=self.journal,
            assistant_tts=self.tts, assistant_reply_speech_enabled=True)
        self.client = TestClient(self.app, base_url=ORIGIN)
        self.addCleanup(self.client.close)

    def enable(self):
        self.client.close()
        self._make_client(enabled=True)

    def request(self, method, path, *, body=None, token=None, headers=None):
        selected = {'Authorization': 'Bearer ' + (token or self.token)}
        if headers:
            selected.update(headers)
        return self.client.request(method, BASE + path, json=body, headers=selected)

    def thread(self):
        response = self.request('POST', '/threads', body={'library_id': 'family-a'})
        self.assertIn(response.status_code, (200, 201), response.text)
        return response.json()['thread']

    def turn(self, thread_id, *, request_id=None, revision=0, text='find photos',
             accepts=None, token=None, memory_parent=None):
        body = {'library_id': 'family-a', 'request_id': request_id or new_id(),
                'expected_revision': revision, 'text': text}
        if accepts is not None:
            body['accepts'] = accepts
        if memory_parent is not None:
            body['memory_parent'] = memory_parent
        return self.request('POST', f'/threads/{thread_id}/turns', body=body, token=token)

    def capabilities(self, *, token=None, path='/saved-memory-capabilities?library_id=family-a'):
        return self.request('GET', path, token=token)

    def _seed_story_and_memoir(self):
        story = self.helper._save_story('Lake picnic story', 'We packed picnic food.')
        memoir = self.helper._save_memoir('Lake picnic memoir', 'A quiet picnic opening.', story['id'])
        return story, memoir

    def test_flag_dependencies_and_exact_separate_capability_shape(self):
        self.assertEqual(self.capabilities().json(), {'version': 1, 'available': False})
        with self.assertRaisesRegex(ValueError, 'Saved-memory cards require'):
            create_app(access_runtime=self.access, assistant_enabled=True,
                       assistant_saved_memory_cards_enabled=True,
                       assistant_workspace_store=self.workspace)
        with self.assertRaisesRegex(ValueError, 'Saved-memory cards require'):
            create_app(access_runtime=self.access, assistant_enabled=True,
                       memory_collaboration_enabled=True,
                       assistant_saved_memory_cards_enabled=True)

        self.enable()
        response = self.capabilities()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(set(response.json()), {'version', 'available'})
        self.assertEqual(response.json(), {'version': 1, 'available': True})
        followup = self.capabilities(path='/saved-memory-followup-capabilities?library_id=family-a')
        self.assertEqual(followup.status_code, 200, followup.text)
        self.assertEqual(followup.json(), {'version': 1, 'available': True})
        speech = self.request('GET', '/saved-memory-speech-capabilities?library_id=family-a')
        self.assertEqual(speech.json(), {'version': 1, 'available': True})
        self.app.state.assistant_reply_speech_enabled = False
        self.assertEqual(self.request('GET', '/saved-memory-speech-capabilities?library_id=family-a').json(),
                         {'version': 1, 'available': False})
        self.assertEqual(self.capabilities().json(), {'version': 1, 'available': True})
        self.app.state.memory_retention_healthy = False
        self.assertEqual(self.capabilities().json(), {'version': 1, 'available': False})

    def test_capability_probe_requires_authorized_current_library(self):
        self.enable()
        unauthenticated = self.client.get(BASE + '/saved-memory-capabilities?library_id=family-a')
        self.assertEqual(unauthenticated.status_code, 401)
        foreign = self.capabilities(token=self.library_fixture.other_token)
        self.assertIn(foreign.status_code, (401, 404))
        self.assertEqual(self.client.get(BASE + '/saved-memory-capabilities?library_id=family-a&extra=1',
                         headers={'Authorization': 'Bearer ' + self.token}).status_code, 400)

    def test_old_turn_body_stays_media_only_and_malformed_or_disabled_opt_in_fails_before_ledger(self):
        thread = self.thread()
        old = self.turn(thread['thread_id'], text='find photos')
        self.assertEqual(old.status_code, 200, old.text)
        self.assertEqual(old.json()['result']['kind'], 'results')
        self.assertNotIn('memory_cards', old.json()['result'])

        malformed = self.turn(thread['thread_id'], request_id=new_id(), revision=1,
                              accepts=['saved_memory_cards_v1', 'unknown'])
        self.assertEqual(malformed.status_code, 400, malformed.text)
        malformed_type = self.turn(thread['thread_id'], request_id=new_id(), revision=1,
                                   accepts='saved_memory_cards_v1')
        self.assertEqual(malformed_type.status_code, 400, malformed_type.text)
        before = self.workspace.get_thread(self.account, 'family-a', thread['thread_id'])
        self.assertEqual(before['thread']['revision'], 1)
        self.assertEqual(len(before['exchanges']), 1)

        refused = self.turn(thread['thread_id'], request_id=new_id(), revision=1,
                            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(refused.status_code, 503, refused.text)
        after = self.workspace.get_thread(self.account, 'family-a', thread['thread_id'])
        self.assertEqual(after['thread']['revision'], 1)
        self.assertEqual(len(after['exchanges']), 1)

    def test_enabled_story_and_memoir_return_cards_once_then_only_legacy_recovery(self):
        story, memoir = self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        validator = workspace_transport._validate_memory_outcome
        with patch.object(workspace_transport, '_validate_memory_outcome', wraps=validator) as validate:
            story_id = new_id()
            story_turn = self.turn(thread['thread_id'], request_id=story_id,
                                   text='find saved story picnic', accepts=ACCEPTS)
            self.assertEqual(story_turn.status_code, 200, story_turn.text)
            story_result = story_turn.json()['result']
            self.assertEqual(story_result['kind'], 'memory_cards')
            self.assertEqual([card['id'] for card in story_result['memory_cards']], [story['id']])
            self.assertEqual(story_result['effect'], None)
            self.assertEqual(story_result['items'], [])
            self.assertGreaterEqual(validate.call_count, 2)

        recovered = self.request('GET',
            f"/threads/{thread['thread_id']}/requests/{story_id}?library_id=family-a")
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result']['kind'], 'results')
        self.assertNotIn('memory_cards', recovered.json()['result'])
        self.assertEqual(recovered.json()['result']['reply'], story_result['reply'])

        with patch('app.access.assistant_saved_memory_tool.AssistantSavedMemoryTool.run',
                   side_effect=AssertionError('same request ID must not search again')) as no_recompute:
            # Existing-only replay never re-runs search even when the fresh
            # response was lost or the same request is submitted again.
            replay = self.turn(thread['thread_id'], request_id=story_id,
                               text='find saved story picnic', accepts=ACCEPTS)
            self.assertEqual(replay.status_code, 200, replay.text)
            self.assertTrue(replay.json()['recovered'])
            self.assertNotIn('memory_cards', replay.json()['result'])
            no_recompute.assert_not_called()

        memoir_id = new_id()
        memoir_turn = self.turn(thread['thread_id'], request_id=memoir_id, revision=1,
                                text='find memoir picnic', accepts=ACCEPTS)
        self.assertEqual(memoir_turn.status_code, 200, memoir_turn.text)
        self.assertEqual(memoir_turn.json()['result']['kind'], 'memory_cards')
        self.assertEqual([card['id'] for card in memoir_turn.json()['result']['memory_cards']],
                         [memoir['id']])
        self.assertIsNone(memoir_turn.json()['result']['effect'])

        history = self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a")
        self.assertEqual(history.status_code, 200, history.text)
        self.assertNotIn(story['id'], history.text)
        self.assertNotIn(memoir['id'], history.text)
        kinds = {item['type'] for exchange in history.json()['exchanges'] for item in exchange['cards']}
        self.assertTrue({'story', 'memoir'} <= kinds)

    def test_spoken_topic_search_needs_opt_in_and_supports_cross_language_followup(self):
        story, memoir = self._seed_story_and_memoir()
        self.enable()
        phrase = '请帮我找一下关于picnic的故事。'
        plain = self.turn(self.thread()['thread_id'], text=phrase)
        self.assertEqual(plain.status_code, 200, plain.text)
        self.assertNotIn('memory_cards', plain.json()['result'])
        for words, expected in (
            (phrase, [story['id']]),
            ('Do we have any saved stories about picnic?', [story['id']]),
            ('Show me my saved memoirs about picnic.', [memoir['id']]),
            ('有没有关于picnic的回忆录？', [memoir['id']]),
            ('Can you find our saved memories about picnic?', [story['id'], memoir['id']]),
        ):
            with self.subTest(words=words):
                thread, search = self.thread()['thread_id'], new_id()
                found = self.turn(thread, request_id=search, text=words, accepts=ACCEPTS)
                self.assertEqual(found.status_code, 200, found.text)
                result = found.json()['result']
                self.assertEqual(result['kind'], 'memory_cards')
                ids = [card['id'] for card in result['memory_cards']]
                self.assertCountEqual(ids, expected)
                self.assertIsNone(result['effect'])
                follow = self.turn(thread, revision=1, accepts=ACCEPTS,
                    text='Introduce these memories' if words.endswith(('？', '。')) else '介绍这些回忆',
                    memory_parent={'request_id': search, 'revision': 1})
                self.assertEqual(follow.status_code, 200, follow.text)
                overview = follow.json()['result']
                self.assertEqual([card['id'] for card in overview['memory_cards']], ids)
                self.assertIsNone(overview['effect'])
                self.assertNotIn('picnic', overview['reply'])

    def test_followups_reuse_latest_ordered_cards_and_keep_source_text_transient(self):
        stories = [
            self.helper._save_story('A picnic memory', 'FIRST SOURCE NARRATION'),
            self.helper._save_story('B picnic memory', 'SECOND SOURCE NARRATION'),
            self.helper._save_story('C picnic memory', 'THIRD SOURCE NARRATION'),
        ]
        self.enable()
        thread = self.thread()
        search_id = new_id()
        searched = self.turn(thread['thread_id'], request_id=search_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(searched.status_code, 200, searched.text)
        initial = searched.json()['result']
        ids = [card['id'] for card in initial['memory_cards']]
        self.assertEqual(len(ids), 3)

        overview_id = new_id()
        overview = self.turn(thread['thread_id'], request_id=overview_id, revision=1,
            text='introduce these memories', accepts=ACCEPTS,
            memory_parent={'request_id': search_id, 'revision': 1})
        self.assertEqual(overview.status_code, 200, overview.text)
        overview_result = overview.json()['result']
        self.assertEqual([card['id'] for card in overview_result['memory_cards']], ids)
        self.assertEqual(overview_result['total'], len(ids))
        self.assertFalse(overview_result['has_more'])
        self.assertNotIn(stories[0]['title'], overview_result['reply'])

        preview_id = new_id()
        preview = self.turn(thread['thread_id'], request_id=preview_id, revision=2,
            text='what is the second saved memory about', accepts=ACCEPTS,
            memory_parent={'request_id': overview_id, 'revision': 2})
        self.assertEqual(preview.status_code, 200, preview.text)
        preview_result = preview.json()['result']
        self.assertEqual([card['id'] for card in preview_result['memory_cards']], ids)
        selected = preview_result['memory_cards'][1]
        self.assertIn('SECOND SOURCE NARRATION', selected['excerpt'])
        self.assertEqual(preview_result['memory_cards'][0]['id'], ids[0])
        self.assertEqual(preview_result['memory_cards'][2]['id'], ids[2])

        outline_id = new_id()
        outline = self.turn(thread['thread_id'], request_id=outline_id, revision=3,
            text='第二段回忆有哪些章节', accepts=ACCEPTS,
            memory_parent={'request_id': preview_id, 'revision': 3})
        self.assertEqual(outline.status_code, 200, outline.text)
        outline_result = outline.json()['result']
        self.assertEqual([card['id'] for card in outline_result['memory_cards']], ids)
        self.assertIn('章节目录', outline_result['memory_cards'][1]['excerpt'])

        with self.workspace.connection() as db:
            summaries = db.execute('SELECT result_summary FROM turn_requests').fetchall()
            replies = db.execute('SELECT reply FROM exchanges').fetchall()
            contexts = db.execute('SELECT context_json FROM thread_context').fetchall()
        persisted = json.dumps({
            'summaries': [row['result_summary'] for row in summaries],
            'replies': [row['reply'] for row in replies],
            'contexts': [row['context_json'] for row in contexts],
        }, ensure_ascii=False)
        for source in ('A picnic memory', 'B picnic memory', 'C picnic memory',
                       'FIRST SOURCE NARRATION', 'SECOND SOURCE NARRATION',
                       'THIRD SOURCE NARRATION'):
            self.assertNotIn(source, persisted)

    def test_followup_requires_well_formed_parent_and_latest_exact_revision(self):
        self.helper._save_story('One picnic memory', 'A source narration.')
        self.enable()
        thread = self.thread()
        malformed = self.turn(thread['thread_id'], revision=0,
            text='introduce these memories', accepts=ACCEPTS,
            memory_parent={'request_id': new_id(), 'revision': True})
        self.assertEqual(malformed.status_code, 400, malformed.text)
        searched_id = new_id()
        searched = self.turn(thread['thread_id'], request_id=searched_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(searched.status_code, 200, searched.text)
        missing_negotiation = self.turn(thread['thread_id'], revision=1,
            text='introduce these memories',
            memory_parent={'request_id': searched_id, 'revision': 1})
        self.assertEqual(missing_negotiation.status_code, 400, missing_negotiation.text)
        self.assertEqual(self.workspace.get_thread(self.account, 'family-a',
            thread['thread_id'])['thread']['revision'], 1)
        followup_id = new_id()
        followup_text = 'introduce these memories'
        completed = self.turn(thread['thread_id'], request_id=followup_id, revision=1,
            text=followup_text, accepts=ACCEPTS,
            memory_parent={'request_id': searched_id, 'revision': 1})
        self.assertEqual(completed.status_code, 200, completed.text)
        recovered = self.turn(thread['thread_id'], request_id=followup_id, revision=1,
            text=followup_text, memory_parent={'request_id': searched_id, 'revision': 1})
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertNotIn('memory_cards', recovered.json()['result'])
        stale = self.turn(thread['thread_id'], revision=1,
            text='introduce these memories', accepts=ACCEPTS,
            memory_parent={'request_id': searched_id, 'revision': 2})
        self.assertEqual(stale.status_code, 409, stale.text)
        history = self.workspace.get_thread(self.account, 'family-a', thread['thread_id'])
        self.assertEqual(history['thread']['revision'], 2)
        self.assertEqual(len(history['exchanges']), 2)

    def test_followup_locale_autodetects_chinese_and_honors_saved_override(self):
        self.helper._save_story('One picnic memory', 'The original first chapter.')
        self.enable()
        self.assertIsNone(self.workspace.get_preferences(self.account)['locale'])
        thread = self.thread()
        search_id = new_id()
        search = self.turn(thread['thread_id'], request_id=search_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(search.status_code, 200, search.text)
        chinese_id = new_id()
        chinese = self.turn(thread['thread_id'], request_id=chinese_id, revision=1,
            text='第一段回忆讲了什么', accepts=ACCEPTS,
            memory_parent={'request_id': search_id, 'revision': 1})
        self.assertEqual(chinese.status_code, 200, chinese.text)
        self.assertIn('原文摘录', chinese.json()['result']['reply'])

        self.workspace.update_preferences(self.account, 0, {'locale': 'en'})
        english_id = new_id()
        english = self.turn(thread['thread_id'], request_id=english_id, revision=2,
            text='有哪些章节', accepts=ACCEPTS,
            memory_parent={'request_id': chinese_id, 'revision': 2})
        self.assertEqual(english.status_code, 200, english.text)
        self.assertIn('Chapter outline', english.json()['result']['reply'])

    def test_parent_cohort_is_rechecked_after_source_validation_before_commit(self):
        self.helper._save_story('One picnic memory', 'Original source narration.')
        self.enable()
        thread = self.thread()
        parent_id = new_id()
        search = self.turn(thread['thread_id'], request_id=parent_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(search.status_code, 200, search.text)
        validator = workspace_transport._validate_memory_outcome

        def mutate_parent_after_validation(*args):
            result = validator(*args)
            with self.workspace.connection() as db:
                db.execute('UPDATE exchanges SET card_refs=? WHERE request_id=?',
                           ('[]', parent_id))
                db.commit()
            return result

        with patch.object(workspace_transport, '_validate_memory_outcome',
                          side_effect=mutate_parent_after_validation):
            followup = self.turn(thread['thread_id'], revision=1,
                text='introduce these memories', accepts=ACCEPTS,
                memory_parent={'request_id': parent_id, 'revision': 1})
        self.assertEqual(followup.status_code, 409, followup.text)
        state = self.workspace.get_thread(self.account, 'family-a', thread['thread_id'])
        self.assertEqual(state['thread']['revision'], 1)
        self.assertEqual(len(state['exchanges']), 1)

    def test_unanchored_ambiguous_and_out_of_range_followups_clarify_without_borrowing(self):
        for index in range(3):
            self.helper._save_story(f'{index} picnic memory', f'Source narration {index}.')
        self.enable()
        thread = self.thread()
        unanchored = self.turn(thread['thread_id'], text='introduce these memories',
            accepts=ACCEPTS)
        self.assertEqual(unanchored.status_code, 200, unanchored.text)
        self.assertEqual(unanchored.json()['result']['kind'], 'clarification')
        self.assertEqual(unanchored.json()['result']['memory_cards'], [])
        self.assertIn('Search', unanchored.json()['result']['reply'])

        search_id = new_id()
        search = self.turn(thread['thread_id'], request_id=search_id, revision=1,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(search.status_code, 200, search.text)
        self.assertEqual(len(search.json()['result']['memory_cards']), 3)
        ambiguous = self.turn(thread['thread_id'], revision=2,
            text='有哪些章节', accepts=ACCEPTS,
            memory_parent={'request_id': search_id, 'revision': 2})
        self.assertEqual(ambiguous.status_code, 200, ambiguous.text)
        self.assertEqual(ambiguous.json()['result']['kind'], 'clarification')
        self.assertEqual(ambiguous.json()['result']['memory_cards'], [])
        self.assertNotIn('Source narration', ambiguous.text)

        other_thread = self.thread()
        other_search_id = new_id()
        other_search = self.turn(other_thread['thread_id'], request_id=other_search_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(other_search.status_code, 200, other_search.text)
        out_of_range = self.turn(other_thread['thread_id'], revision=1,
            text='第4段回忆讲了什么', accepts=ACCEPTS,
            memory_parent={'request_id': other_search_id, 'revision': 1})
        self.assertEqual(out_of_range.status_code, 200, out_of_range.text)
        self.assertEqual(out_of_range.json()['result']['kind'], 'clarification')
        self.assertEqual(out_of_range.json()['result']['memory_cards'], [])
        self.assertNotIn('Source narration', out_of_range.text)

    def test_followup_tts_speaks_only_persisted_generic_reply(self):
        self.helper._save_story('Private picnic source title', 'PRIVATE SOURCE NARRATION')
        self.enable()
        thread = self.thread()
        source_id = new_id()
        source = self.turn(thread['thread_id'], request_id=source_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(source.status_code, 200, source.text)
        followup_id = new_id()
        followup = self.turn(thread['thread_id'], request_id=followup_id, revision=1,
            text='introduce these memories', accepts=ACCEPTS,
            memory_parent={'request_id': source_id, 'revision': 1})
        self.assertEqual(followup.status_code, 200, followup.text)
        self.tts.calls.clear()
        speech = self.request('POST',
            f"/threads/{thread['thread_id']}/requests/{followup_id}/speech",
            body={'library_id': 'family-a', 'expected_revision': 2},
            headers={'X-PhotoHouse-Request-Id': new_id(),
                     'X-PhotoHouse-Parent-Request-Id': followup_id})
        self.assertEqual(speech.status_code, 200, speech.text)
        self.assertEqual(self.tts.calls, [(followup.json()['result']['reply'], 'en')])
        self.assertNotIn('PRIVATE SOURCE NARRATION', self.tts.calls[0][0])
        self.assertNotIn('Private picnic source title', self.tts.calls[0][0])

    def test_followup_source_change_is_rejected_and_old_anchor_is_ignored_by_fresh_search(self):
        story = self.helper._save_story('Current picnic memory', 'Original source narration.')
        self.enable()
        thread = self.thread()
        parent_id = new_id()
        search = self.turn(thread['thread_id'], request_id=parent_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(search.status_code, 200, search.text)
        body = self.helper.fixture.body()
        body.update(revision='1', title='Edited picnic memory')
        changed = self.helper.fixture.save(body, story['id'])
        self.assertEqual(changed.status_code, 200, changed.text)
        stale_followup = self.turn(thread['thread_id'], revision=1,
            text='introduce these memories', accepts=ACCEPTS,
            memory_parent={'request_id': parent_id, 'revision': 1})
        self.assertEqual(stale_followup.status_code, 409, stale_followup.text)

        refreshed_id = new_id()
        refreshed = self.turn(thread['thread_id'], request_id=refreshed_id, revision=1,
            text='find saved story edited', accepts=ACCEPTS,
            memory_parent={'request_id': parent_id, 'revision': 1})
        self.assertEqual(refreshed.status_code, 200, refreshed.text)
        self.assertEqual(refreshed.json()['result']['memory_cards'][0]['title'],
                         'Edited picnic memory')

    def test_unexpected_reader_schema_failure_is_unavailable_not_hidden_as_missing(self):
        self.helper._save_story('One picnic memory', 'Original source narration.')
        self.enable()
        thread = self.thread()
        parent_id = new_id()
        search = self.turn(thread['thread_id'], request_id=parent_id,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(search.status_code, 200, search.text)
        with patch.object(AssistantMemoryDiscovery, 'read_reference',
                          side_effect=ValueError('unexpected reader shape')):
            followup = self.turn(thread['thread_id'], revision=1,
                text='introduce these memories', accepts=ACCEPTS,
                memory_parent={'request_id': parent_id, 'revision': 1})
        self.assertEqual(followup.status_code, 503, followup.text)
        self.assertNotIn('unexpected reader shape', followup.text)
        state = self.workspace.get_thread(self.account, 'family-a', thread['thread_id'])
        self.assertEqual(state['thread']['revision'], 1)

    def test_same_id_negotiation_replay_is_readback_even_when_feature_is_disabled(self):
        self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        request_id = new_id()
        fresh = self.turn(thread['thread_id'], request_id=request_id,
                          text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.app.state.assistant_saved_memory_cards_enabled = False
        for accepts in (None, ACCEPTS, ['unknown'], 'changed'):
            replay = self.turn(thread['thread_id'], request_id=request_id,
                               text='find saved story picnic', accepts=accepts)
            self.assertEqual(replay.status_code, 200, replay.text)
            self.assertTrue(replay.json()['recovered'])
            self.assertNotIn('memory_cards', replay.json()['result'])
        changed_text = self.turn(thread['thread_id'], request_id=request_id,
                                 text='find saved story changed', revision=0, accepts=ACCEPTS)
        self.assertEqual(changed_text.status_code, 409, changed_text.text)
        changed_revision = self.turn(thread['thread_id'], request_id=request_id,
                                     text='find saved story picnic', revision=1, accepts=ACCEPTS)
        self.assertEqual(changed_revision.status_code, 409, changed_revision.text)

    def test_expired_thread_and_foreign_scope_cannot_submit_or_read_memory(self):
        self.enable()
        thread = self.thread()
        refused = self.turn(thread['thread_id'], text='find saved story picnic',
                            accepts=ACCEPTS, token=self.library_fixture.other_token)
        self.assertEqual(refused.status_code, 401, refused.text)
        self.workspace.clock = lambda: self.library_fixture.now + RETENTION_SECONDS + 1
        expired = self.turn(thread['thread_id'], text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(expired.status_code, 404, expired.text)
        self.assertEqual(self.capabilities().status_code, 200)

    def test_memory_completion_clears_previous_media_context_and_speaks_only_generic_reply(self):
        story, _memoir = self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        media = self.turn(thread['thread_id'], text='find photos')
        self.assertEqual(media.status_code, 200, media.text)
        self.assertIsNotNone(media.json()['result']['context'])
        with self.workspace.connection() as db:
            before = db.execute('SELECT context_json FROM thread_context WHERE thread_id=?',
                                (thread['thread_id'],)).fetchone()
        self.assertIsNotNone(before)

        memory_id = new_id()
        memory = self.turn(thread['thread_id'], request_id=memory_id, revision=1,
                           text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(memory.status_code, 200, memory.text)
        with self.workspace.connection() as db:
            after = db.execute('SELECT context_json FROM thread_context WHERE thread_id=?',
                               (thread['thread_id'],)).fetchone()
        self.assertIsNone(after)

        speech = self.request('POST',
            f"/threads/{thread['thread_id']}/requests/{memory_id}/speech",
            body={'library_id': 'family-a', 'expected_revision': 2},
            headers={'X-PhotoHouse-Request-Id': new_id(),
                     'X-PhotoHouse-Parent-Request-Id': memory_id})
        self.assertEqual(speech.status_code, 200)
        self.assertEqual(speech.content, self.tts.audio)
        self.assertEqual(self.tts.calls, [(memory.json()['result']['reply'], 'en')])
        self.assertNotIn(story['title'], self.tts.calls[0][0])

    def _fresh_memory_for_speech(self, *, memoir=False):
        story, book = self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        ident = new_id()
        turn = self.turn(thread['thread_id'], request_id=ident,
                         text='find memoir picnic' if memoir else 'find saved story picnic',
                         accepts=ACCEPTS)
        self.assertEqual(turn.status_code, 200, turn.text)
        return thread, ident, story, book

    def _speech(self, thread, ident):
        return self.request('POST', f"/threads/{thread['thread_id']}/requests/{ident}/speech",
            body={'library_id': 'family-a', 'expected_revision': 1},
            headers={'X-PhotoHouse-Request-Id': new_id(), 'X-PhotoHouse-Parent-Request-Id': ident})

    def test_saved_source_changed_before_synthesis_is_refused_without_tts(self):
        thread, ident, _story, _book = self._fresh_memory_for_speech()
        self.library_fixture.mutate("UPDATE captions SET text='different synthetic evidence' WHERE id=101")
        speech = self._speech(thread, ident)
        self.assertEqual(speech.status_code, 409, speech.text)
        self.assertEqual(self.tts.calls, [])
        self.assertNotEqual(speech.headers.get('content-type'), 'audio/wav')

    def test_saved_source_or_feature_change_during_synthesis_withholds_audio(self):
        for mutation in ('caption', 'withdrawal', 'flag', 'speech_flag'):
            with self.subTest(mutation=mutation):
                # Each branch uses its own completed owned turn and receipt.
                self.library_fixture.mutate("UPDATE assets SET status='active' WHERE id=101")
                thread, ident, _story, _book = self._fresh_memory_for_speech()
                original = self.tts.synthesize
                def changed_synthesis(words, language):
                    audio = original(words, language)
                    if mutation == 'caption':
                        self.library_fixture.mutate("UPDATE captions SET text='source changed while speaking' WHERE id=101")
                    elif mutation == 'withdrawal':
                        self.library_fixture.mutate("UPDATE assets SET status='deleted' WHERE id=101")
                    elif mutation == 'flag':
                        self.app.state.assistant_saved_memory_cards_enabled = False
                    else:
                        self.app.state.assistant_reply_speech_enabled = False
                    return audio
                with patch.object(self.tts, 'synthesize', side_effect=changed_synthesis):
                    speech = self._speech(thread, ident)
                self.assertEqual(speech.status_code, {'caption':409, 'withdrawal':401, 'flag':503, 'speech_flag':503}[mutation], speech.text)
                self.assertNotEqual(speech.headers.get('content-type'), 'audio/wav')
                self.assertNotIn(self.tts.audio, speech.content)

    def test_memoir_child_revision_changed_during_synthesis_withholds_audio(self):
        thread, ident, story, _book = self._fresh_memory_for_speech(memoir=True)
        original = self.tts.synthesize
        def edit_child(words, language):
            audio = original(words, language)
            body = self.helper.fixture.body()
            body.update(revision='1', title='Changed child story')
            edited = self.helper.fixture.save(body, story['id'])
            self.assertEqual(edited.status_code, 200, edited.text)
            return audio
        with patch.object(self.tts, 'synthesize', side_effect=edit_child):
            speech = self._speech(thread, ident)
        self.assertEqual(speech.status_code, 409, speech.text)
        self.assertNotEqual(speech.headers.get('content-type'), 'audio/wav')

    def test_mixed_typed_refs_or_exchange_revision_mismatch_never_start_tts(self):
        for corruption in ('mixed', 'revision'):
            with self.subTest(corruption=corruption):
                thread, ident, _story, _book = self._fresh_memory_for_speech()
                with self.workspace.connection() as db:
                    if corruption == 'mixed':
                        row = db.execute('SELECT card_refs FROM exchanges WHERE request_id=?', (ident,)).fetchone()
                        refs = json.loads(row[0])
                        refs.append(dict(type='media', id='101', revision='a'*64, fingerprint='b'*64))
                        db.execute('UPDATE exchanges SET card_refs=? WHERE request_id=?', (json.dumps(refs), ident))
                    else:
                        db.execute('UPDATE exchanges SET revision=2 WHERE request_id=?', (ident,))
                    db.commit()
                speech = self._speech(thread, ident)
                self.assertEqual(speech.status_code, 400 if corruption=='mixed' else 409, speech.text)
                self.assertEqual(self.tts.calls, [])

    def test_multi_reference_pass_refuses_commit_drift_after_an_earlier_reference(self):
        self.helper._save_story('A picnic', 'picnic first')
        self.helper._save_story('B picnic', 'picnic second')
        self.enable()
        thread = self.thread()
        ident = new_id()
        turn = self.turn(thread['thread_id'], request_id=ident,
                         text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(turn.status_code, 200, turn.text)
        self.assertEqual(len(turn.json()['result']['memory_cards']), 2)
        first = turn.json()['result']['memory_cards'][0]
        original = AssistantMemoryDiscovery.read_reference
        seen = []
        def edit_already_checked(reader, *args):
            result = original(reader, *args)
            seen.append(True)
            if len(seen) == 1:
                body = self.helper.fixture.body()
                body.update(revision='1', title='Changed first source')
                edited = self.helper.fixture.save(body, first['id'])
                self.assertEqual(edited.status_code, 200, edited.text)
            return result
        with patch.object(AssistantMemoryDiscovery, 'read_reference', new=edit_already_checked):
            speech = self._speech(thread, ident)
        self.assertEqual(speech.status_code, 409, speech.text)
        self.assertEqual(len(seen), 2)
        self.assertEqual(self.tts.calls, [])

    def test_saved_memory_readers_use_the_apps_current_memory_group_setting(self):
        self._seed_story_and_memoir()
        self.enable()
        self.app.state.memory_groups_enabled = True
        original = AssistantMemoryDiscovery.read_reference
        observed = []
        def record_setting(reader, *args):
            observed.append(reader.access.memory_groups_enabled)
            return original(reader, *args)
        thread = self.thread()
        ident = new_id()
        with patch.object(AssistantMemoryDiscovery, 'read_reference', new=record_setting):
            turn = self.turn(thread['thread_id'], request_id=ident,
                             text='find saved story picnic', accepts=ACCEPTS)
            self.assertEqual(turn.status_code, 200, turn.text)
            speech = self._speech(thread, ident)
            self.assertEqual(speech.status_code, 200)
        self.assertGreaterEqual(len(observed), 4)
        self.assertTrue(all(observed))

    def test_source_change_after_completion_withholds_cards_and_recovers_only_safe_summary(self):
        story, _memoir = self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        ident = new_id()
        validator = workspace_transport._validate_memory_outcome
        calls = []
        def change_before_response(*args):
            calls.append(True)
            if len(calls) == 2:
                self.library_fixture.mutate("UPDATE captions SET text='changed synthetic evidence' WHERE id=101")
            return validator(*args)
        with patch.object(workspace_transport, '_validate_memory_outcome', side_effect=change_before_response):
            fresh = self.turn(thread['thread_id'], request_id=ident,
                              text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(fresh.status_code, 409, fresh.text)
        self.assertNotIn(story['id'], fresh.text)
        recovered = self.request('GET', f"/threads/{thread['thread_id']}/requests/{ident}?library_id=family-a")
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertNotIn('memory_cards', recovered.json()['result'])
        self.assertNotIn(story['id'], recovered.text)

    def test_source_withdrawal_before_completion_fails_without_storing_family_card_text(self):
        story, _memoir = self._seed_story_and_memoir()
        self.enable()
        thread = self.thread()
        ident = new_id()
        validator = workspace_transport._validate_memory_outcome
        def withdraw_before_completion(*args):
            self.library_fixture.mutate("UPDATE assets SET status='deleted' WHERE id=101")
            return validator(*args)
        with patch.object(workspace_transport, '_validate_memory_outcome', side_effect=withdraw_before_completion):
            fresh = self.turn(thread['thread_id'], request_id=ident,
                              text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(fresh.status_code, 401, fresh.text)
        recovered = self.request('GET', f"/threads/{thread['thread_id']}/requests/{ident}?library_id=family-a")
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['status'], 'failed')
        self.assertEqual(recovered.json()['error'], 'access_denied')
        self.assertIsNone(recovered.json()['result'])
        self.assertNotIn(story['id'], recovered.text)


if __name__ == '__main__':
    unittest.main()
