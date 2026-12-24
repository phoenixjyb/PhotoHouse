"""Current-card narration stays bounded, contextual and read-only."""
import io
from urllib.parse import parse_qs
import unittest
import wave

import httpx
import test_assistant_http as fixture
import test_assistant_workspace_turn_http as workspace_fixture
from app.access import assistant
from app.access.assistant_speech import LocalAssistantTts


class OverviewFormattingTests(unittest.TestCase):
    def test_restored_search_speaks_the_period_and_count_without_private_terms(self):
        filters = {'date': {'from': '2024-02-01', 'to': '2024-02-29'},
                   'media': ['video'], 'people': {'ids': ['301'], 'match': 'all'},
                   'text': 'private caption'}
        for language, noun, month, notice in (('en', '3 videos', 'February 2024', 'confirmed assignments'),
                                              ('zh', '3 段视频', '2024 年 2 月', '已确认的标注')):
            result = {'total': 3, 'filters': filters}
            for length in ('standard', 'brief'):
                with self.subTest(language=language, length=length):
                    reply = assistant._restored_search_reply(result, language, length)
                    self.assertEqual(month in reply, length == 'standard')
                    self.assertIn(noun, reply)
                    self.assertIn(notice, reply)
                    self.assertNotIn('301', reply)
                    self.assertNotIn('private caption', reply)
                    self.assertLessEqual(len(reply.encode()), assistant.MAX_REPLY_BYTES)
        single = {'total': 1, 'filters': {'media': ['image'],
                  'date': {'from': '2024-02-29', 'to': '2024-02-29'}}}
        self.assertIn('that photo from February 29, 2024',
                      assistant._restored_search_reply(single, 'en', None))

    def test_auto_summarizes_only_adjacent_cards_of_the_same_kind_and_recorded_day(self):
        photo = dict(kind='image', taken_at='2024-09-29', path='private', caption='hidden')
        video = dict(kind='video', taken_at='2024-09-29')
        first = dict(kind='image', taken_at='2024-09-30')
        result = dict(total=186, items=[first, photo, photo, video])
        auto = assistant._result_overview(result, 'zh', reply_length=None)
        self.assertIn('186', auto)
        self.assertIn('第1项是照片', auto)
        self.assertIn('第2、3项是照片', auto)
        self.assertEqual(auto.count('9月29日'), 1)
        self.assertLess(auto.index('9月30日'), auto.index('9月29日'))
        self.assertNotIn('视频', auto)
        self.assertNotIn('private', auto)
        self.assertNotIn('hidden', auto)
        explicit = assistant._result_overview(result, 'zh', reply_length='standard')
        self.assertEqual(explicit.count('9月29日'), 2)
        self.assertLess(len(auto), len(explicit))
        same = assistant._result_overview(dict(total=4, items=[photo]*3+[video]), 'en', reply_length=None)
        self.assertIn('first 3', same)
        self.assertEqual(same.count('September 29, 2024'), 1)
        self.assertIn('open the first result', same)
        for items in ([photo, video, photo], [photo, first, photo], [dict(kind='image')]*3):
            value = dict(total=3, items=items)
            self.assertEqual(assistant._result_overview(value, 'en', reply_length=None),
                             assistant._result_overview(value, 'en', reply_length='standard'))

    def test_brief_counts_do_not_extrapolate_item_kinds_or_drop_people_scope(self):
        result = dict(total=186, items=[dict(kind='image', taken_at='2024-09-29')]*20)
        for lang, count, notice in [('zh', '186 项', '已确认的标注'), ('en', '186 results', 'confirmed assignments')]:
            value = assistant._result_overview(result, lang, reply_length='brief',
                filters={'people': {'ids': ['1234'], 'match': 'any'}})
            self.assertIn(count, value)
            self.assertIn(notice, value)
            self.assertNotIn('1234', value)
            self.assertNotIn('2024', value)
        for language, media, expected in [('zh', 'image', '找到 186 张照片。'), ('en', 'video', 'Found 186 videos.')]:
            value = dict(total=186, items=[dict(kind=media)]*20)
            self.assertEqual(assistant._result_overview(value, language, filters={'media': [media]},
                                                        reply_length='brief'), expected)

    def test_people_scope_reserves_room_without_truncating_a_metadata_clause(self):
        filters = {'people': {'ids': ['PRIVATE ONE', 'PRIVATE TWO'], 'match': 'all'}}
        result = dict(total=100000, items=[dict(kind='video', taken_at='2032-09-30')] * 3)
        for language, notice, joint in (
                ('en', 'confirmed assignments only', 'same item'),
                ('zh', '已确认的标注', '同一项')):
            with self.subTest(language=language):
                reply = assistant._result_overview(result, language, filters=filters)
                self.assertIn(notice, reply)
                self.assertIn(joint, reply)
                self.assertIn('100000', reply)
                self.assertLessEqual(len(reply.encode('utf-8')), 600)
                self.assertNotIn('PRIVATE', reply)
                empty = assistant._result_overview(dict(total=0, items=[]), language, filters=filters)
                self.assertIn(notice, empty)
                self.assertIn(joint, empty)
                self.assertLessEqual(len(empty.encode('utf-8')), 600)
        self.assertNotIn('confirmed assignments', assistant._result_overview(result, 'en'))

    def test_first_three_order_kind_and_recorded_dates_only(self):
        items = [dict(id=str(i), kind=k, taken_at=d) for i, k, d in (
            (91, 'other', '2026-01-02'), (12, 'image', None),
            (85, 'video', '2024-02-29T23:30:00-05:00'), (2, 'image', '2020-03-04'))]
        for language in ('zh', 'en'):
            with self.subTest(language=language):
                reply = assistant._result_overview(dict(total=1000, items=items), language)
                self.assertLessEqual(len(reply.encode('utf-8')), 600)
                self.assertIn('1000', reply)
                self.assertNotIn('2020', reply)
                self.assertNotIn('2024-03-01', reply)
        zh = assistant._result_overview(dict(total=1000, items=items), 'zh')
        self.assertIn('第1项是素材', zh)
        self.assertIn('第2项是照片', zh)
        self.assertIn('第3项是视频', zh)
        self.assertIn('2024年2月29日', zh)
        self.assertIn('打开第2项', zh)
        self.assertNotIn('拍摄于', zh)

    def test_invalid_and_missing_dates_do_not_use_hints_captions_or_paths(self):
        for day in (None, '', '2026-02-29', '2026-01-02 delete', '\ud800', 1, True):
            item = dict(kind='image', taken_at=day, date_hint={'kind':'received', 'value':'2026-09-23'},
                        caption='UNTRUSTED_STORY', path='PRIVATE_PATH', filename='wechat_20260923.jpg')
            reply = assistant._result_overview(dict(total=1, items=[item]), 'en')
            self.assertIn('Found 1 result.', reply)
            self.assertIn('date not recorded', reply)
            for secret in ('2026-09-23', 'UNTRUSTED_STORY', 'PRIVATE_PATH', 'wechat_', 'delete'):
                self.assertNotIn(secret, reply)

    def test_empty_and_other_only_results_offer_refinement_without_opening(self):
        self.assertIn('adjusting the search', assistant._result_overview(dict(total=0, items=[]), 'en'))
        reply = assistant._result_overview(dict(total=1, items=[dict(kind='other', taken_at=None)]), 'zh')
        self.assertNotIn('打开', reply)
        self.assertIn('补充查找条件', reply)


class ContextualOverviewTests(unittest.TestCase):
    setUp = fixture.AssistantHttpTests.setUp
    connection = fixture.AssistantHttpTests.connection
    update = fixture.AssistantHttpTests.update
    turn = fixture.AssistantHttpTests.turn

    def test_search_and_followup_keep_the_same_card_order_and_context(self):
        first = self.turn('找照片').json()
        self.assertIn('日期记录', first['reply'])
        for words in ('介绍这些结果', '请介绍一下这些照片。', '这些照片是什么时候拍的', '这些照片是哪天拍的？',
                      'describe these results', 'please tell me about these results',
                      'when were these photos taken?', 'what date were these photos taken?'):
            response = self.turn(words, first['context'])
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result['kind'], 'results')
            self.assertEqual(result['context'], first['context'])
            self.assertEqual(result['items'], first['items'])
            self.assertEqual(result['filters'], first['filters'])
            self.assertIsNone(result['effect'])
            self.assertLessEqual(len(result['reply'].encode('utf-8')), 600)
        opened = self.turn('打开第二个', first['context']).json()
        self.assertEqual(opened['effect']['asset_id'], first['items'][1]['id'])

    def test_open_displayed_item_numbers_requires_an_exact_visible_position(self):
        first = self.turn('找示例儿童的照片').json()
        self.assertEqual(len(first['items']), 2)
        for words in ('Open item 2', 'open result number two.', 'Open the second item',
                      'open the 2nd result!', '打开第２项。', '打开第二张。'):
            with self.subTest(words=words):
                result = self.turn(words, first['context']).json()
                self.assertEqual(result['effect'], {'type': 'open_asset', 'asset_id': first['items'][1]['id']})
                self.assertEqual(result['context'], first['context'])
        for words in ('Open item 0', 'open item 02', 'open item 3', 'open the 2st result',
                      'do not open item 1', 'open item 2 and save', 'open item 1 or 2',
                      '打开第2项然后搜索', '打开第 2 0 项', '“打开第1项”', '不要打开第二项'):
            with self.subTest(words=words):
                self.assertIsNone(self.turn(words, first['context']).json()['effect'])
        for words in ('open item 1', '打开第二项。'):
            self.assertIsNone(self.turn(words).json()['effect'])
        for words in ('Open item twenty', 'open the twentieth result', 'open the 20th item',
                      '打开第20项', '打开第二十张。'):
            self.assertEqual(assistant._ordinal(words), 20)
        self.assertIsNone(assistant._ordinal('打开第 1 0 项'))

    def test_no_context_and_compound_actions_do_not_start_a_search_or_open(self):
        missing = self.turn('介绍这些结果').json()
        self.assertEqual((missing['kind'], missing['context'], missing['items']), ('clarification', None, []))
        first = self.turn('找照片').json()
        for words in ('介绍这些结果然后删除', 'describe these results and share them',
                      'when were these photos taken and delete them'):
            result = self.turn(words, first['context']).json()
            self.assertEqual(result['kind'], 'unsupported')
            self.assertEqual(result['context'], first['context'])
            self.assertIsNone(result['effect'])

    def test_singleton_and_empty_contexts_are_not_replaced_by_catalog_searches(self):
        exact = self.turn('查找编号102').json()
        explained = self.turn('介绍这些结果', exact['context']).json()
        self.assertEqual([item['id'] for item in explained['items']], ['102'])
        self.assertEqual(explained['context'], exact['context'])
        self.assertIn('视频', explained['reply'])
        self.assertIn('日期未记录', explained['reply'])
        empty = self.turn('找2099年照片').json()
        response = self.turn('介绍这些结果', empty['context']).json()
        self.assertEqual((response['total'], response['items']), (0, []))
        self.assertEqual(response['filters'], empty['filters'])

    def test_changed_sources_and_foreign_libraries_are_refused(self):
        context = self.turn('找照片').json()['context']
        self.assertEqual(self.turn('介绍这些结果', context, library='family-b').status_code, 401)
        self.update("UPDATE assets SET status='hidden' WHERE id=101")
        self.assertEqual(self.turn('介绍这些结果', context).status_code, 409)

    def test_speech_uses_current_metadata_and_refuses_source_change_during_synthesis(self):
        raw = io.BytesIO()
        with wave.open(raw, 'wb') as wav:
            wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(16000)
            wav.writeframes(b'\0\0' * 1600)
        requests = []
        mutate = [False]
        def provider(request):
            requests.append(parse_qs(request.content.decode())['text'][0])
            if mutate[0]:
                self.update("UPDATE assets SET status='hidden' WHERE id=101")
            return httpx.Response(200, content=raw.getvalue(), headers={'content-type':'audio/wav'})
        self.app.state.assistant_tts = LocalAssistantTts(url='http://127.0.0.1:7350/tts',
                                                       transport=httpx.MockTransport(provider))
        found = self.turn('找照片').json()
        body = {'library_id':'family-a', 'context':found['context'], 'language':'zh'}
        response = self.client.post('/assistant/v1/speech', json=body, headers=self.auth)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(requests[0], found['reply'])
        mutate[0] = True
        changed = self.client.post('/assistant/v1/speech', json=body, headers=self.auth)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotEqual(changed.headers['content-type'], 'audio/wav')


class DurableOverviewTests(unittest.TestCase):
    setUp = workspace_fixture.AssistantWorkspaceTurnHttpTests.setUp
    connection = workspace_fixture.AssistantWorkspaceTurnHttpTests.connection
    _make_client = workspace_fixture.AssistantWorkspaceTurnHttpTests._make_client
    request = workspace_fixture.AssistantWorkspaceTurnHttpTests.request
    thread = workspace_fixture.AssistantWorkspaceTurnHttpTests.thread
    turn = workspace_fixture.AssistantWorkspaceTurnHttpTests.turn
    update = workspace_fixture.AssistantWorkspaceTurnHttpTests.update

    def test_durable_followup_and_recovery_preserve_reply_without_effects(self):
        thread = self.thread()['thread_id']
        first = self.turn(thread).json()
        identifier = workspace_fixture.new_id()
        fresh = self.turn(thread, identifier, first['revision'], '介绍这些结果').json()
        self.assertIn('日期记录', fresh['result']['reply'])
        recovered = self.request('GET', f'/threads/{thread}/requests/{identifier}?library_id=family-a')
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result']['reply'], fresh['result']['reply'])
        self.assertEqual(recovered.json()['result']['items'], fresh['result']['items'])
        self.assertIsNone(recovered.json()['result']['effect'])
        self.update("UPDATE assets SET status='hidden' WHERE id=101")
        self.assertEqual(self.request('GET', f'/threads/{thread}/requests/{identifier}?library_id=family-a').status_code, 409)


if __name__ == '__main__':
    unittest.main()
