"""Read-only why-result behavior over current authorized card snapshots."""
import unittest
import uuid
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT / 'tests' / 'security'))

from app.access import result_explanation
import test_assistant_http as v1_fixture
import test_assistant_joint_search as v2_fixture
import test_assistant_intent_search as v3_fixture
import test_assistant_workspace_turn_http as workspace_fixture
from app.access.assistant_workspace_store import initialize_v2
from phone_discovery_fixture import TOKEN, OTHER, NOW


class OpenReferenceTests(unittest.TestCase):
    def test_duration_questions_are_closed_video_only_references(self):
        for words, ordinal, step in (
                ('Jude, how long is it?', None, None),
                ('How long is the video?', None, None),
                ('这一段有多长？', None, None),
                ('Please tell me how long this clip is', None, None),
                ('Can you tell me how long the first clip is?', 1, None),
                ('What’s the duration of the 12th video?', 12, None),
                ('How long does the next one last?', None, 1),
                ('小贾，请问第 2 项视频有多长时间？', 2, None),
                ('第二段视频的时长是多少？', 2, None),
                ('上一段有几分钟？', None, -1),
                ('它有多久？', None, None),
                ('时长呢？', None, None)):
            with self.subTest(words=words):
                question = result_explanation.parse_capture_question(words)
                self.assertEqual(question, {'ordinal': ordinal, 'kind': 'video', 'duration': True,
                                            'followup': False, **({'step': step} if step else {})})
        for words in ('How long ago was it taken?', 'How long is the first photo?', 'How long is the 11st clip?',
                      'What is the length of item 2 and item 4?', 'How long is that video and share it',
                      '"How long is it?"', '第十十段视频多长', '第三张照片几分钟', '它是多久以前拍的？',
                      '这段视频多长然后播放', '找时长几分钟的视频', '把这段视频发给爸爸', '时长呢\n'):
            with self.subTest(words=words):
                self.assertIsNone(result_explanation.parse_capture_question(words))

    def test_spoken_video_length_rounds_once_and_does_not_invent_zero(self):
        length = result_explanation.video_duration_reply
        for seconds, english, chinese in (
                (0, 'no recorded video length', '没有记录时长'),
                (None, 'no recorded video length', '没有记录时长'),
                (0.6, 'less than a second', '不到 1 秒'),
                (1, 'is 1 second long', '长 1 秒'),
                (59.5, 'about 1 minute long', '长约 1 分钟'),
                (3599.9, 'about 1 hour long', '长约 1 小时'),
                (7321, 'is 2 hours 2 minutes 1 second long', '长 2 小时 2 分钟 1 秒')):
            with self.subTest(seconds=seconds):
                self.assertIn(english, length(2, seconds, 'en'))
                self.assertIn(chinese, length(2, seconds, 'zh'))

    def test_same_region_request_requires_a_media_choice_without_extra_conditions(self):
        for words, media in (
                ('Jude, show me photos from there', ['image']),
                ('还有哪些照片？', None),
                ('看看那里拍的视频', ['video']),
                ('那里还有哪些照片？', ['image']),
                ('在那儿录制的视频', ['video']),
                ('Are there any clips filmed there?', ['video']),
                ('Can I see photos and videos from the same place?', ['image', 'video']),
                ('看看在同一个地方拍的照片和视频', ['image', 'video'])):
            with self.subTest(words=words):
                self.assertEqual(result_explanation.region_media(words), media)
        for words in ('there', 'not photos from there', 'Videos from there last year', 'photos from here',
                      'photos from there or Tokyo', 'photos from there and send to Mom', 'videos from\nthere',
                      'find "pictures from there"', '“看看那里拍的视频”', '不要那里的照片', '帮我分享那里的视频',
                      '只看那里拍的照片和去年九月的视频', '那里附近的照片', '家附近的视频'):
            with self.subTest(words=words):
                self.assertIsNone(result_explanation.region_media(words))

    def test_place_questions_require_one_visible_reference_and_no_other_action(self):
        for words in ('Where was item 21 taken?', '第 21 张在哪里拍的？'):
            with self.subTest(words=words):
                question = result_explanation.parse_capture_question(words)
                self.assertTrue(question['place'])
                self.assertIsNone(result_explanation.capture_position(question, 20, 1))
        for words in ('Where was the 11st photo shot?',
                      'Where was that taken and send it', '这张在哪拍的并分享', '"Where was it taken?"',
                      'Where is my photo?', '这张照片和第二张是在哪里拍的？'):
            with self.subTest(words=words):
                self.assertIsNone(result_explanation.parse_capture_question(words))
        self.assertEqual(result_explanation.parse_capture_question('Jude, can you tell me where the next clip was filmed?'),
                         {'ordinal': None, 'step': 1, 'kind': 'video', 'place': True, 'followup': False})

    def test_only_an_explicit_single_command_can_open_a_reference(self):
        for words in ('打开那一张', '请把它打开。', '帮我看看这段视频', 'Could you open it?',
                      'Show me that photo', 'Open this clip, please', 'open that ｖｉｄｅｏ',
                      'Could you open the next photo?', '请把上一张照片打开', '打开后一段视频'):
            with self.subTest(words=words):
                self.assertIsNotNone(result_explanation.open_reference(words))
        for words in (None, 'that one', 'Do not open it', '打开这张再分享给奶奶', '别打开它',
                      'Open it or the next one', 'Open that video and save', 'Show me these',
                      'Open that one from last year', 'Why that photo?', '"open it"', 'open\nit',
                      'Next one', '上一张呢', 'Show the next page', '打开下一张并分享',
                      'Open the next one and send it', 'Do not open the previous one'):
            with self.subTest(words=words):
                self.assertIsNone(result_explanation.open_reference(words))

    def test_relative_date_questions_are_distinct_from_calendar_and_mixed_commands(self):
        for words in ('The next day', '下一周呢？', '上个月呢', 'What about the previous month?',
                      '下两张呢？', '下一张呢，帮我发出去', 'When was the next one taken and by whom?',
                      'What about the next one or the one before it?', '第 2 张和下一张呢？'):
            with self.subTest(words=words):
                self.assertIsNone(result_explanation.parse_capture_question(words))


class V1WhyResultHttpTests(unittest.TestCase):
    setUp = v1_fixture.AssistantHttpTests.setUp
    connection = v1_fixture.AssistantHttpTests.connection
    turn = v1_fixture.AssistantHttpTests.turn

    def test_visible_ordinal_explanation_is_read_only_and_open_still_opens(self):
        initial = self.turn('找示例儿童的照片').json()
        self.assertEqual([item['id'] for item in initial['items']], ['103', '101'])
        before = initial['items']

        why = self.turn('why the first result', initial['context'])
        self.assertEqual(why.status_code, 200, why.text)
        explained = why.json()
        self.assertEqual(explained['kind'], 'results')
        self.assertEqual(explained['context'], initial['context'])
        self.assertEqual(explained['filters'], initial['filters'])
        self.assertEqual(explained['items'], before)
        self.assertIsNone(explained['effect'])
        self.assertIn('Match explanation for result 1', explained['reply'])
        self.assertLessEqual(len(explained['reply'].encode('utf-8')), 600)

        opened = self.turn('open the first result', initial['context']).json()
        self.assertEqual(opened['kind'], 'open')
        self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': '103'})

    def test_missing_singleton_and_compounds_do_not_open(self):
        self.assertEqual(self.turn('why this photo').json()['kind'], 'clarification')
        initial = self.turn('找示例儿童的照片').json()
        for words in ('why this photo', 'why the third result',
                      'why the first result then open it', '"why the first result"'):
            with self.subTest(words=words):
                response = self.turn(words, initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertIn(result['kind'], ('clarification', 'unsupported'))
                self.assertEqual(result['context'], initial['context'])
                self.assertEqual(result['items'], initial['items'])
                self.assertIsNone(result['effect'])


class V2WhyResultHttpTests(unittest.TestCase):
    setUp = v2_fixture.AssistantJointSearchTests.setUp
    connection = v2_fixture.AssistantJointSearchTests.connection
    install = v2_fixture.AssistantJointSearchTests.install
    turn = v2_fixture.AssistantJointSearchTests.turn
    mutate = v2_fixture.AssistantJointSearchTests.mutate

    def test_singleton_typed_explanation_uses_only_current_source_classes(self):
        initial = self.turn('find photos containing "secret memory phrase"').json()
        self.assertEqual([item['id'] for item in initial['items']], ['101'])
        self.assertEqual(initial['context']['search_version'], 2)

        why = self.turn('why this photo', context=initial['context'])
        self.assertEqual(why.status_code, 200, why.text)
        explained = why.json()
        self.assertEqual((explained['kind'], explained['effect']), ('results', None))
        self.assertEqual(explained['context'], initial['context'])
        self.assertEqual(explained['filters'], initial['filters'])
        self.assertEqual(explained['items'], initial['items'])
        self.assertIn('saved photo memory', explained['reply'])
        self.assertIn('secret memory phrase', explained['reply'])
        self.assertLessEqual(len(explained['reply'].encode('utf-8')), 600)
        for hidden in ('note-101', 'PRIVATE', 'Family beach visit', 'revision'):
            self.assertNotIn(hidden, explained['reply'])

    def test_typed_ordinal_questions_explain_the_current_photo_in_both_languages(self):
        initial = self.turn('find photos containing "secret memory phrase"').json()
        self.assertEqual([item['id'] for item in initial['items']], ['101'])
        for words, explanation, source in (
            ('Why the first photo?', 'Match explanation for result 1', 'saved photo memory'),
            ('为什么是第一张照片？', '第1项的匹配说明', '照片回忆'),
        ):
            with self.subTest(words=words):
                response = self.turn(words, context=initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual((result['kind'], result['effect']), ('results', None))
                self.assertIn(explanation, result['reply'])
                self.assertIn(source, result['reply'])
                for key in ('context', 'filters', 'items'):
                    self.assertEqual(result[key], initial[key])

        for words, kind in (
            ('why the first video?', 'clarification'),
            ('为什么是第一个视频？', 'clarification'),
            ('why the second photo?', 'clarification'),
            ('why the first photo then open it', 'unsupported'),
        ):
            with self.subTest(words=words):
                response = self.turn(words, context=initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], kind)
                self.assertIsNone(result['effect'])
                self.assertEqual(result['context'], initial['context'])
                self.assertEqual(result['items'], initial['items'])

    def test_typed_ordinal_questions_explain_the_current_video_in_both_languages(self):
        initial = self.turn('find videos').json()
        self.assertEqual(initial['items'][0]['kind'], 'video')
        for words, expected in (('why the first video?', 'Item type: video.'),
                                ('为什么是第一段视频？', '项目类型为视频。')):
            with self.subTest(words=words):
                response = self.turn(words, context=initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual((result['kind'], result['effect']), ('results', None))
                self.assertIn(expected, result['reply'])
                self.assertEqual(result['context'], initial['context'])
                self.assertEqual(result['items'], initial['items'])

    def test_context_binding_fingerprint_membership_library_and_source_are_revalidated(self):
        initial = self.turn('find photos in September 2032').json()
        context = initial['context']
        altered = dict(context, fingerprint='0' * 64)
        stale_fingerprint = self.turn('why the first result', context=altered)
        self.assertEqual(stale_fingerprint.status_code, 409, stale_fingerprint.text)

        foreign_member = self.turn('why the first result', context=context, token=v2_fixture.OTHER)
        self.assertIn(foreign_member.status_code, (401, 403))
        foreign_library = self.client.post('/assistant/v1/turns',
            json={'library_id': 'family-b', 'text': 'why the first result', 'context': context},
            headers=self.auth)
        self.assertIn(foreign_library.status_code, (401, 403))

        self.mutate("UPDATE captions SET text='Changed synthetic source' WHERE id=1")
        changed = self.turn('why the first result', context=context)
        self.assertEqual(changed.status_code, 409, changed.text)


class V3WhyResultHttpTests(unittest.TestCase):
    setUp = v3_fixture.AssistantIntentSearchTests.setUp
    connection = v3_fixture.AssistantIntentSearchTests.connection
    install = v3_fixture.AssistantIntentSearchTests.install
    intent = v3_fixture.AssistantIntentSearchTests.intent
    mutate = v3_fixture.AssistantIntentSearchTests.mutate

    def test_descriptive_explanation_keeps_card_order_and_never_calls_planner_again(self):
        initial = self.intent('find photos playing in snow red coat').json()
        self.assertEqual((initial['version'], initial['kind']), (3, 'results'))
        self.assertGreaterEqual(len(initial['items']), 2)
        calls = list(self.planner.calls)
        expected_items = initial['items']

        why = self.intent('why the first photo?', initial['context'])
        self.assertEqual(why.status_code, 200, why.text)
        explained = why.json()
        self.assertEqual((explained['version'], explained['kind']), (3, 'results'))
        self.assertEqual(explained['context'], initial['context'])
        self.assertEqual(explained['filters'], initial['filters'])
        self.assertEqual(explained['items'], expected_items)
        self.assertIsNone(explained['effect'])
        self.assertIn('Match explanation for result 1', explained['reply'])
        self.assertIn('playing in snow', explained['reply'])
        self.assertNotIn('红外套', explained['reply'])
        for hidden in ('caption-secret', 'note-101', 'A child playing',
                       'PRIVATE', 'source_id', 'alternative'):
            self.assertNotIn(hidden, explained['reply'])
        self.assertEqual(self.planner.calls, calls)

    def test_v3_context_and_current_membership_or_source_change_withhold_explanation(self):
        initial = self.intent('find photos playing in snow red coat').json()
        context = initial['context']
        foreign = self.intent('why the first result', context, token=OTHER)
        self.assertIn(foreign.status_code, (401, 403))
        wrong_library = self.client.post('/assistant/v1/turns',
            json={'library_id': 'family-b', 'text': 'why the first result', 'context': context},
            headers={'Authorization': 'Bearer ' + TOKEN,
                     'X-PhotoHouse-Search-Version': '3'})
        self.assertIn(wrong_library.status_code, (401, 403))

        self.mutate("UPDATE captions SET text='changed current source' WHERE id=1")
        changed = self.intent('why the first result', context)
        self.assertEqual(changed.status_code, 409, changed.text)


class DurableV3WhyResultTests(unittest.TestCase):
    setUp = v3_fixture.AssistantIntentSearchTests.setUp
    connection = v3_fixture.AssistantIntentSearchTests.connection
    install = v3_fixture.AssistantIntentSearchTests.install
    mutate = v3_fixture.AssistantIntentSearchTests.mutate

    def setUp(self):
        v3_fixture.AssistantIntentSearchTests.setUp(self)
        self.store = initialize_v2(self.database.parent.resolve() / 'why-result-workspace.sqlite',
                                   clock=lambda: NOW)
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        self.base = '/assistant/workspace/v1'
        self.workspace_headers = {
            'Authorization': 'Bearer ' + TOKEN,
            'X-PhotoHouse-Search-Version': '3',
        }
        opened = self.client.post(self.base + '/threads',
            json={'library_id': 'family-a'},
            headers={'Authorization': self.workspace_headers['Authorization']})
        self.assertEqual(opened.status_code, 201, opened.text)
        self.thread_id = opened.json()['thread']['thread_id']

    def _turn(self, text, revision, request_id):
        return self.client.post(
            '%s/threads/%s/turns' % (self.base, self.thread_id),
            headers=self.workspace_headers,
            json={'library_id': 'family-a', 'request_id': request_id,
                  'expected_revision': revision, 'text': text})

    def test_exact_recovery_preserves_reply_and_history_without_planner_replay(self):
        first_id, why_id = str(uuid.uuid4()), str(uuid.uuid4())
        first_response = self._turn('find photos playing in snow red coat', 0, first_id)
        self.assertEqual(first_response.status_code, 200, first_response.text)
        first = first_response.json()['result']
        self.assertEqual((first['version'], first['kind']), (3, 'results'))
        calls_before_why = len(self.planner.calls)

        why_response = self._turn('why the first result', 1, why_id)
        self.assertEqual(why_response.status_code, 200, why_response.text)
        why_result = why_response.json()['result']
        self.assertEqual((why_result['version'], why_result['kind']), (3, 'results'))
        self.assertEqual(why_result['items'], first['items'])
        self.assertEqual(why_result['context'], first['context'])
        self.assertIsNone(why_result['effect'])
        calls_after_why = len(self.planner.calls)
        self.assertEqual(calls_after_why, calls_before_why)

        readback = self.client.get(
            '%s/threads/%s/requests/%s?library_id=family-a' % (self.base, self.thread_id, why_id),
            headers=self.workspace_headers)
        self.assertEqual(readback.status_code, 200, readback.text)
        self.assertEqual(readback.json()['result'], why_result)
        self.assertEqual(len(self.planner.calls), calls_after_why)

        history = self.client.get(
            '%s/threads/%s?library_id=family-a' % (self.base, self.thread_id),
            headers={'Authorization': self.workspace_headers['Authorization']})
        self.assertEqual(history.status_code, 200, history.text)
        exchanges = history.json()['exchanges']
        self.assertEqual([row['input_text'] for row in exchanges],
                         ['find photos playing in snow red coat', 'why the first result'])
        self.assertEqual(len(exchanges), 2)


class ActualFormatterBudgetTests(unittest.TestCase):
    def test_all_slots_with_large_utf8_values_stay_within_reply_budget(self):
        filters = {
            'media': ['image', 'video'],
            'date': {'from': '2032-09-01', 'to': '2032-09-30'},
            'people': {'ids': ['301'], 'match': 'any'},
            'tags': {'ids': ['401'], 'match': 'all'},
            'locations': ['501'],
            'text': '家庭照片' * 250,
            'descriptive': {'version': 1, 'concepts': [
                {'surface': '雪地玩耍' * 10, 'alternatives': ['snow']},
                {'surface': '红色外套' * 10, 'alternatives': ['coat']},
            ]},
        }
        interpretation = {
            'people': [{'id': '301', 'label': '示例儿童' * 50}],
            'tags': [{'id': '401', 'label': '家庭回忆' * 50}],
            'locations': [{'id': '501', 'label': '上海公园' * 50}],
        }
        item = {'kind': 'image', 'taken_at': '2032-09-14T10:00:00Z',
                'match_reasons': [
                    {'source': 'reviewed_person', 'source_id': '301'},
                    {'source': 'capture_date', 'value': '2032-09-14'},
                    {'source': 'photo_memory', 'source_id': 'private-id'},
                ]}
        reply = result_explanation.explain_result(item, 1, filters, interpretation, 'zh')
        self.assertLessEqual(len(reply.encode('utf-8')), 600)
        self.assertIn('第1项的匹配说明', reply)
        self.assertNotIn('private-id', reply)


if __name__ == '__main__':
    unittest.main()
