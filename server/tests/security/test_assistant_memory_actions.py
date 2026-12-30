"""Negotiated voice/view actions bind the current complete saved-memory cohort."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

SECURITY = Path(__file__).resolve().parent
sys.path.insert(0, str(SECURITY))
import test_assistant_saved_memory_http as fixtures
from app.access.assistant_memory_followup import SavedMemoryFollowup, parse_saved_memory_action
from app.access import assistant_workspace_transport as transport

ACCEPTS = ['saved_memory_cards_v1', 'saved_memory_actions_v1']


class MemoryActionParserTests(unittest.TestCase):
    def test_complete_chinese_and_english_commands(self):
        for text, mode, ordinal, kind in (
            ('读第一篇回忆', 'read_opening', 1, None), ('请朗读第二个故事的开篇。', 'read_opening', 2, 'story'),
            ('帮我打开第三本回忆录', 'open', 3, 'memoir'), ('查看第12段回忆', 'open', 12, None),
            ('Read the second story!', 'read_opening', 2, 'story'), ('please open 1st memoir', 'open', 1, 'memoir'),
            ('open the 99th saved memory', 'open', 99, None), ('朗读开篇', 'read_opening', None, None),
            ('open this story', 'open', None, 'story'), ('读这本回忆录', 'read_opening', None, 'memoir'),
            ('read this saved memory', 'read_opening', None, None), ('open the 11th story', 'open', 11, 'story')):
            with self.subTest(text=text):
                self.assertEqual(parse_saved_memory_action(text), SavedMemoryFollowup(mode, ordinal, kind))

    def test_negations_suffix_mutations_and_arbitrary_text_do_not_dispatch(self):
        for text in ('不要读第一篇回忆', '读第一篇回忆然后删除', '打开第二个故事并分享',
                     'read the second story and delete it', 'do not open this story',
                     'I said open this story yesterday', 'Open the 2st story', 'read 1th memoir',
                     'open 11st story', 'read the 12nd saved memory', '介绍这个故事', '', None):
            with self.subTest(text=text):
                self.assertIsNone(parse_saved_memory_action(text))


class MemoryActionHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.AssistantSavedMemoryHttpTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.AssistantSavedMemoryHttpTests.tearDownClass()

    def setUp(self):
        self.fx = fixtures.AssistantSavedMemoryHttpTests()
        self.fx.setUp()
        self.addCleanup(self.fx.doCleanups)

    def search(self, count=2):
        for index in range(count):
            self.fx.helper._save_story(f'{index} picnic story', f'SOURCE WORDS {index}')
        self.fx.enable()
        self.thread = self.fx.thread()
        self.parent = fixtures.new_id()
        response = self.fx.turn(self.thread['thread_id'], request_id=self.parent,
            text='find saved story picnic', accepts=ACCEPTS)
        self.assertEqual(response.status_code, 200, response.text)
        self.cards = response.json()['result']['memory_cards']
        return response

    def action(self, text, *, parent=None, revision=1, accepts=ACCEPTS, request_id=None):
        return self.fx.turn(self.thread['thread_id'], request_id=request_id,
            revision=revision, text=text, accepts=accepts,
            memory_parent={'request_id': parent or self.parent, 'revision': revision})

    def test_capability_is_authenticated_exact_and_fails_closed(self):
        self.fx.enable()
        path = '/saved-memory-action-capabilities?library_id=family-a'
        response = self.fx.request('GET', path)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {'version': 1, 'available': True})
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertIn(self.fx.request('GET', path, token='invalid').status_code, (401, 403))
        self.fx.app.state.assistant_saved_memory_cards_enabled = False
        self.assertEqual(self.fx.request('GET', path).json(), {'version': 1, 'available': False})

    def test_action_preserves_order_and_new_parent_can_read_exact_source(self):
        self.search()
        request_id = fixtures.new_id()
        response = self.action('读第二个故事', request_id=request_id)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['memory_action'], {'type': 'read_opening', 'ordinal': 1})
        self.assertEqual(result['context']['references'], [{key: card[key] for key in ('kind', 'id', 'revision', 'source_revision')} for card in self.cards])
        self.assertIsNone(result['effect'])
        speech = self.fx.request('POST',
            f"/threads/{self.thread['thread_id']}/requests/{request_id}/memory-cards/1/speech",
            body={'library_id': 'family-a', 'expected_revision': 2}, headers={
                'X-PhotoHouse-Request-Id': fixtures.new_id(), 'X-PhotoHouse-Parent-Request-Id': request_id})
        self.assertEqual(speech.status_code, 200, speech.text)
        self.assertEqual(self.fx.tts.calls[-1][0], result['memory_cards'][1]['excerpt'])
        stale = self.fx.request('GET',
            f"/threads/{self.thread['thread_id']}/requests/{self.parent}/memory-cards/1?library_id=family-a&expected_revision=1")
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_actions_are_not_persisted_or_recovered_and_source_text_is_transient(self):
        self.search()
        ident = fixtures.new_id()
        response = self.action('打开第二个故事', request_id=ident)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['result']['memory_action'], {'type': 'open', 'ordinal': 1})
        recovered = self.action('打开第二个故事', request_id=ident, accepts=None)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertNotIn('memory_action', recovered.json()['result'])
        with self.fx.workspace.connection() as db:
            stored = json.dumps([dict(row) for row in db.execute('SELECT result_summary FROM turn_requests')])
        self.assertNotIn('memory_action', stored)
        self.assertNotIn('SOURCE WORDS', stored)
        self.assertNotIn('picnic story', stored)

    def test_ambiguity_retains_cohort_for_next_ordinal_and_never_selects_first(self):
        self.search()
        ident = fixtures.new_id()
        ambiguous = self.action('读这个故事', request_id=ident)
        self.assertEqual(ambiguous.status_code, 200, ambiguous.text)
        result = ambiguous.json()['result']
        self.assertEqual(result['context']['references'], [{key: card[key] for key in ('kind', 'id', 'revision', 'source_revision')} for card in self.cards])
        self.assertNotIn('memory_action', result)
        chosen = self.action('读第二个故事', parent=ident, revision=2)
        self.assertEqual(chosen.status_code, 200, chosen.text)
        self.assertEqual(chosen.json()['result']['memory_action']['ordinal'], 1)

    def test_kind_mismatch_keeps_the_full_list_and_correction_uses_display_order(self):
        self.fx._seed_story_and_memoir()
        self.fx.enable()
        self.thread, self.parent = self.fx.thread(), fixtures.new_id()
        found = self.fx.turn(self.thread['thread_id'], request_id=self.parent,
            text='Show me our saved memories about picnic', accepts=ACCEPTS)
        self.assertEqual(found.status_code, 200, found.text)
        cards = found.json()['result']['memory_cards']
        self.assertCountEqual([card['kind'] for card in cards], ['story', 'memoir'])
        wrong = cards[1]['kind']
        for revision, words in enumerate((f'Read the first {wrong}', f'Open the first {wrong}',
                                           f'What chapters does the first {wrong} have?'), 1):
            with self.subTest(words=words):
                ident = fixtures.new_id()
                response = self.action(words, request_id=ident, revision=revision)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                self.assertEqual(result['context']['references'], [
                    {key: card[key] for key in ('kind', 'id', 'revision', 'source_revision')} for card in cards])
                self.assertFalse(any('Chapters:' in card['excerpt'] for card in result['memory_cards']))
                self.assertNotIn('memory_action', result)
                self.assertIn(cards[0]['kind'], result['reply'])
                self.assertNotIn('picnic', result['reply'])
                self.assertIsNone(result['effect'])
                self.parent = ident
        self.assertEqual(self.fx.tts.calls, [])
        corrected = self.action('打开第二个故事' if wrong == 'story' else '打开第二本回忆录', revision=4)
        self.assertEqual(corrected.status_code, 200, corrected.text)
        self.assertEqual(corrected.json()['result']['memory_action'], {'type': 'open', 'ordinal': 1})

    def test_sole_story_cannot_authorize_a_memoir_action_or_skip_revalidation(self):
        self.search(1)
        ident = fixtures.new_id()
        refused = self.action('读这本回忆录', request_id=ident)
        self.assertEqual(refused.status_code, 200, refused.text)
        result = refused.json()['result']
        self.assertNotIn('memory_action', result)
        self.assertEqual([card['id'] for card in result['memory_cards']], [self.cards[0]['id']])
        self.assertIn('故事', result['reply'])
        body = self.fx.helper.fixture.body()
        body.update(revision=self.cards[0]['revision'], title='Changed after refusal')
        self.assertEqual(self.fx.helper.fixture.save(body, ident=self.cards[0]['id']).status_code, 200)
        blocked = self.action('open this memoir', parent=ident, revision=2)
        self.assertEqual(blocked.status_code, 409, blocked.text)
        self.assertEqual(self.fx.tts.calls, [])

    def test_mixed_list_must_not_be_described_as_only_stories(self):
        self.fx._seed_story_and_memoir()
        self.fx.enable()
        self.thread, self.parent = self.fx.thread(), fixtures.new_id()
        found = self.fx.turn(self.thread['thread_id'], request_id=self.parent,
            text='有没有关于picnic的回忆？', accepts=ACCEPTS)
        self.assertEqual(found.status_code, 200, found.text)
        refs = found.json()['result']['context']['references']
        self.assertCountEqual([card['kind'] for card in refs], ['story', 'memoir'])
        ident = fixtures.new_id()
        different = self.action('能不能介绍一下这些故事？', request_id=ident)
        self.assertEqual(different.status_code, 200, different.text)
        result = different.json()['result']
        self.assertIn('其他类型', result['reply'])
        self.assertNotIn('memory_action', result)
        self.assertEqual(result['context']['references'], refs)
        corrected = self.action('Introduce these memories', parent=ident, revision=2)
        self.assertEqual(corrected.status_code, 200, corrected.text)
        self.assertEqual(corrected.json()['result']['context']['references'], refs)
        self.assertIn('Overview', corrected.json()['result']['reply'])
        self.assertEqual(self.fx.tts.calls, [])

    def test_adjacent_card_questions_carry_position_or_topic_without_implying_an_action(self):
        self.search(3)
        for revision, (question, answer, chapter) in enumerate((
                ('What is the second story about?', 'Original excerpt for item 2', None),
                ('那它有哪些章节？', '第 2 条', 2),
                ('What about the first one?', 'Chapter outline for item 1', 1),
                ('那它讲了什么？', '第 1 条', None),
                ('那第三篇呢？', '第 3 条', None),
                ('What chapters does it have?', 'Chapter outline for item 3', 3),
                ('Read this story', 'Which one?', None),
                ('What’s it about?', 'Which item', None)), 1):
            with self.subTest(question=question):
                ident = fixtures.new_id()
                response = self.action(question, request_id=ident, revision=revision,
                    accepts=fixtures.ACCEPTS if revision < 7 else ACCEPTS)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                cards = result['memory_cards']
                self.assertEqual([c['id'] for c in cards], [c['id'] for c in self.cards])
                self.assertIn(answer, result['reply'])
                self.assertEqual([n for n, c in enumerate(cards, 1)
                                  if c['excerpt'].startswith(('章节目录', 'Chapters:'))],
                                 [chapter] if chapter else [])
                self.assertNotIn('memory_action', result)
                self.assertIsNone(result['effect'])
                self.parent = ident
        history = self.fx.workspace.get_thread(self.fx.account, 'family-a', self.thread['thread_id'])
        self.assertNotIn('SOURCE WORDS', json.dumps(history))
        self.assertEqual(self.fx.tts.calls, [])

    def test_wrong_kind_overview_and_action_cannot_become_a_question_focus(self):
        self.search()
        for revision, words in enumerate(('Read the first story', '那第二篇呢？',
                'What chapters does the first memoir have?', 'What is it about?',
                'Introduce these memories', '那它讲了什么？'), 1):
            ident = fixtures.new_id()
            response = self.action(words, request_id=ident, revision=revision)
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()['result']
            if revision % 2 == 0:
                self.assertNotIn('memory_action', result)
                self.assertRegex(result['reply'], '想看原文|Which item|你指的是哪')
                self.assertEqual([c['id'] for c in result['memory_cards']], [c['id'] for c in self.cards])
            self.parent = ident

    def test_focus_expires_without_expiring_explicit_numbered_questions(self):
        self.search()
        for revision, (question, seconds, answer) in enumerate((
                ('第二篇故事讲了什么', 0, '原文摘录'),
                ('What chapters are in it?', 900, 'Chapter outline for item 2'),
                ('What is it about?', 901, 'Which item'),
                ('第二篇故事讲了什么', 0, '原文摘录'),
                ('What is it about?', -1, 'Which item')), 1):
            ident = fixtures.new_id()
            self.fx.library_fixture.now += seconds
            response = self.action(question, request_id=ident, revision=revision)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIn(answer, response.json()['result']['reply'])
            self.parent = ident

    def test_question_focus_changed_before_commit_refuses_the_turn(self):
        self.search()
        parent = fixtures.new_id()
        self.assertEqual(self.action('第二篇故事讲了什么', request_id=parent).status_code, 200)
        validate = transport._validate_memory_outcome

        def change_prior_question(*args):
            validate(*args)
            with self.fx.workspace.connection() as db:
                db.execute('UPDATE exchanges SET input_text=? WHERE request_id=?',
                           ('第一篇故事讲了什么', parent))
                db.commit()

        with patch.object(transport, '_validate_memory_outcome', side_effect=change_prior_question):
            response = self.action('那它有哪些章节？', revision=2, parent=parent)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertNotIn('SOURCE WORDS', response.text)
        self.assertEqual(self.fx.workspace.get_thread(self.fx.account, 'family-a',
            self.thread['thread_id'])['thread']['revision'], 2)

    def test_carried_question_still_rechecks_unselected_story(self):
        self.search()
        parent = fixtures.new_id()
        self.assertEqual(self.action('第二篇故事讲了什么', request_id=parent).status_code, 200)
        body = self.fx.helper.fixture.body()
        body.update(revision=self.cards[0]['revision'], title='Edited while asking Jude')
        self.assertEqual(self.fx.helper.fixture.save(body, ident=self.cards[0]['id']).status_code, 200)
        response = self.action('What chapters does it have?', revision=2, parent=parent)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertNotIn('SOURCE WORDS', response.text)
        self.assertEqual(self.fx.tts.calls, [])

    def test_out_of_range_and_missing_parent_clarify_without_action(self):
        self.search()
        response = self.action('打开第99个故事')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([card['id'] for card in response.json()['result']['memory_cards']], [card['id'] for card in self.cards])
        self.assertNotIn('memory_action', response.json()['result'])
        missing = self.fx.turn(self.thread['thread_id'], revision=2,
            text='读第一个故事', accepts=ACCEPTS)
        self.assertEqual(missing.status_code, 200, missing.text)
        self.assertEqual(missing.json()['result']['kind'], 'clarification')
        self.assertNotIn('memory_action', missing.json()['result'])

    def test_old_client_never_receives_action_and_unknown_negotiation_is_invalid(self):
        self.search(1)
        old = self.action('读第一个故事', accepts=['saved_memory_cards_v1'])
        self.assertEqual(old.status_code, 200, old.text)
        self.assertNotIn('memory_action', old.json()['result'])
        invalid = self.fx.turn(self.thread['thread_id'], revision=2, text='find photos',
            accepts=['saved_memory_actions_v1', 'saved_memory_cards_v1'])
        self.assertEqual(invalid.status_code, 400, invalid.text)
        legacy = self.fx.turn(self.thread['thread_id'], revision=2, text='find photos')
        self.assertEqual(legacy.status_code, 200, legacy.text)

    def test_whole_parent_cohort_rechecked_before_commit(self):
        self.search()
        original = transport._validate_memory_outcome
        def mutate_parent(*args):
            value = original(*args)
            with self.fx.workspace.connection() as db:
                db.execute('UPDATE exchanges SET card_refs=? WHERE request_id=?', ('[]', self.parent))
                db.commit()
            return value
        with patch.object(transport, '_validate_memory_outcome', side_effect=mutate_parent):
            response = self.action('打开第一个故事')
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.fx.workspace.get_thread(self.fx.account, 'family-a',
            self.thread['thread_id'])['thread']['revision'], 1)

    def test_changed_unselected_source_blocks_the_selected_action(self):
        self.search()
        body = self.fx.helper.fixture.body()
        body.update(revision=self.cards[1]['revision'], title='Changed unselected story')
        edited = self.fx.helper.fixture.save(body, ident=self.cards[1]['id'])
        self.assertEqual(edited.status_code, 200, edited.text)
        response = self.action('读第一个故事')
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.fx.tts.calls, [])
        self.assertEqual(self.fx.workspace.get_thread(self.fx.account, 'family-a',
            self.thread['thread_id'])['thread']['revision'], 1)

    def test_reader_rechecks_unselected_source_after_action_completion(self):
        self.search()
        ident = fixtures.new_id()
        response = self.action('打开第一个故事', request_id=ident)
        self.assertEqual(response.status_code, 200, response.text)
        body = self.fx.helper.fixture.body()
        body.update(revision=self.cards[1]['revision'], title='Changed after the action')
        edited = self.fx.helper.fixture.save(body, ident=self.cards[1]['id'])
        self.assertEqual(edited.status_code, 200, edited.text)
        reader = self.fx.request('GET',
            f"/threads/{self.thread['thread_id']}/requests/{ident}/memory-cards/0?library_id=family-a&expected_revision=2")
        self.assertEqual(reader.status_code, 409, reader.text)


if __name__ == '__main__':
    unittest.main()
