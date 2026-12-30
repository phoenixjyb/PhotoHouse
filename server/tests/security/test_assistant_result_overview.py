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
    def test_watch_time_names_the_set_or_requires_a_video_conversation(self):
        from app.access.search_explanation import video_time_request
        for words in ('How long would it take to watch all these videos?',
                      'How long to watch those clips?', 'How much time do I need to watch the videos?',
                      '请问，看完这些视频要多久？', '把这些短片都看完需要多长时间？', '这些视频全部看完得几分钟？'):
            self.assertEqual(video_time_request(words), ('total', False), words)
        for words, metric in (("Which one's the longest?", 'longest'), ('Which is shortest?', 'shortest'),
                              ('Which one runs the longest?', 'longest'), ('那哪一段最短呢？', 'shortest'),
                              ('How long to watch them all?', 'total'), ('那全看完呢？', 'total'),
                              ('那全部看完要多久？', 'total')):
            self.assertEqual(video_time_request(words), (metric, True), words)
        for words in ('How long to watch my selected clips?', 'How long to watch all these videos at 2x?',
                      'How long to watch them all and open the first?', 'Which is shortest in May?',
                      '把我选的这些视频都看完要多久', '看完这些视频要多久，发给妈妈', '全看完了', '播放最长的那段',
                      'How long to watch this video?', '那要多久？', '“看完这些视频要多久”'):
            self.assertEqual(video_time_request(words), (None, False), words)

    def test_calendar_questions_count_civil_dates_without_implying_unrecorded_days(self):
        from app.access.assistant_search import SearchTally
        from app.access.search_explanation import date_summary_request
        for words, expected in (
                ('请问，最早的视频是什么时候录制的？', ('video', 'first')),
                ('When was the most recent picture taken?', ('image', 'last')),
                ('请问，这些照片 一共 拍了几天？', ('image', 'days')),
                ('How far apart are the earliest and latest dates?', ('all', 'gap')),
                ('What was the latest date?', ('all', 'last'))):
            self.assertEqual(date_summary_request(words), expected, words)
        for words in ('When was the first video recorded?', 'When was my oldest pick taken?',
                      'How many days did we take photos at home?', '我选的照片拍了几天？',
                      '这些照片相隔几天，打开第一张', '最早和最晚相差几个月？',
                      '“这些视频录了几天”', 'Show the latest photo', None):
            self.assertEqual(date_summary_request(words), (None, None), words)

        def answer(tally, mode, language='en'):
            result = tally.finish({'total': sum(tally.counts.values())})
            return assistant._calendar_reply(result, 'video', {}, language, mode)
        tally = SearchTally('video', peak=True)
        tally.observe('image', '1990-01-01')
        tally.observe('video', None)
        self.assertIn('no recorded capture date', answer(tally, 'first'))
        tally.observe('video', '2024-02-28T23:50:00-04:00')
        self.assertIn('I found one', answer(tally, 'gap'))
        self.assertIn('one recorded date', answer(tally, 'days'))
        tally.observe('video', '2024-02-28')
        self.assertIn('same', answer(tally, 'gap'))
        tally.observe('video', '2024-03-01')
        self.assertIn('2 days apart', answer(tally, 'gap'))
        self.assertIn('2 个不同的拍摄日期', answer(tally, 'days', 'zh'))
        for mode in ('days', 'gap', 'first', 'last'):
            self.assertIn('One has no recorded date', answer(tally, mode))
            self.assertNotIn('1990', answer(tally, mode))

    def test_longest_shortest_use_recorded_values_before_rounding_and_exclude_unrelated_actions(self):
        from app.access.assistant_search import SearchTally
        from app.access.search_explanation import explain_video_time, video_time_request
        for words, expected in [
                ('Which of these videos is longest?', ('longest', False)),
                ('Of these videos, which is the shortest?', ('shortest', False)),
                ('请问，最长的视频是哪一段？', ('longest', False)),
                ('这些视频中，哪一个时长最短？', ('shortest', False)),
                ('最短的视频有多久？', ('shortest', False)),
                ('And the shortest one?', ('shortest', True)),
                ('那最长的呢？', ('longest', True))]:
            self.assertEqual(video_time_request(words), expected, words)
        for words in ('Which of my selected clips is shortest?', 'Which video is longest in April?',
                      '我选的视频哪个最长？', '哪段视频最长？给我分享一下', 'Play the shortest clip',
                      'Which story is longest?', 'How long is my second pick?', '"Which clip is longest?"'):
            self.assertEqual(video_time_request(words), (None, False), words)
        tally = SearchTally(durations=True)
        tally.observe('image', None, 500)
        for seconds in (0, 3.12, None, 3.13, 3.13, 0.8):
            tally.observe('video', None, seconds)
        result = tally.finish({'total': 7, 'page_size': 20})
        reply = explain_video_time(result, {}, 'en', metric='longest')
        self.assertIn('2 videos tie for longest at about 3 seconds. The first is item 5', reply)
        self.assertIn('2 have no recorded length', reply)
        self.assertIn('最短的是第 7 项，时长不到 1 秒', explain_video_time(result, {}, 'zh', metric='shortest'))

    def test_video_totals_sum_only_valid_lengths_once_and_distinguish_picks(self):
        from app.access.assistant_search import SearchTally
        from app.access.search_explanation import explain_video_time, video_time_question
        for q in ('How long are all these clips combined?', 'Please, how long are these videos in total?',
                  'What’s the total duration of those videos?', '这些视频一共多长？', '这些视频的总时长是多少？',
                  '请问，所有 视频 加起来 有多久？', '这些视频总共多长时间？', 'How much video did we record?',
                  '这些视频一共多少分钟？', 'How long are these videos altogether?'):
            self.assertTrue(video_time_question(q), q)
        for q in ('How long are my selected videos?', 'How long is the second video?', '我选的视频一共多长？',
                  'How long are these videos in July?', '这些视频总共多长，打开第一段', '这些照片一共多长？',
                  '“这些视频多长？”', 'All videos', 'How long are these videos and share them', '第2段视频有多久？',
                  None, False):
            self.assertFalse(video_time_question(q), q)
        self.assertNotIn('_video_duration', SearchTally().finish({'total': 0}))
        invalid = [None, '', '3', 0, -1, True, 1e9 + 1, float('inf'), float('nan')]
        for lengths in ((.2, .6, .7), (.7, .6, .2)):
            tally = SearchTally(durations=True)
            tally.observe('image', None, 999)
            photos = tally.finish({'total': 1})
            self.assertIn('No videos matched', explain_video_time(photos, {}, 'en'))
            for value in invalid:
                tally.observe('video', None, value)
            unknown = tally.finish({'total': 1 + len(invalid)})
            self.assertIn('没有记录时长', explain_video_time(unknown, {}, 'zh'))
            for value in lengths:
                tally.observe('video', None, value)
            result = tally.finish({'total': 4 + len(invalid)})
            self.assertEqual(result['_video_duration'], (3, 1.5))
            self.assertIn('3 total about 2 seconds', explain_video_time(result, {}, 'en'))
            self.assertIn('9 段没有记录时长', explain_video_time(result, {}, 'zh'))

    def test_busiest_day_counts_only_declared_scope_and_names_ties_without_guessing(self):
        from app.access.assistant_search import SearchTally
        from app.access.search_explanation import result_date_request
        for words, scope in (('Which day had the most photos?', 'image'),
                             ('请问，哪天录的视频最多？', 'video'),
                             ('When did we take the most pictures?', 'image'),
                             ('On what day did I record the most videos?', 'video'),
                             ('这些视频哪天录得最多？', 'video'),
                             ('这些里面哪一天拍得最多？', 'all'),
                             ('What was the busiest day?', 'all')):
            self.assertEqual(result_date_request(words), (scope, True))
        for text in ('Which day had the most photos in August?', 'Which day had the most photos and share them',
                     'Which day had the most photos of me?', '这些照片哪天录得最多？', '哪天录的最多',
                     '“哪天拍的照片最多”', '找包含“哪天拍的照片最多”的照片', '哪天拍的照片最多，打开第一张'):
            self.assertEqual(result_date_request(text), (None, False))
        self.assertIsNone(SearchTally('image').per_day)
        tally = SearchTally('image', peak=True)
        for day in ('2024-03-31', '2024-02-29', '2024-01-01', '2024-03-31', None, '2024-02-29'):
            tally.observe('image', day)
        for _ in range(5):
            tally.observe('video', '2024-01-01')
        result = tally.finish({'total': 11})
        self.assertEqual(result['_capture_peak'], (2, 2, '2024-02-29', '2024-03-31'))
        en = assistant._capture_peak_reply(result, 'image', {}, 'en')
        self.assertIn('February 29, 2024 and March 31, 2024 tied', en)
        self.assertIn('2 photos each', en)
        self.assertIn('One has no recorded date', en)
        self.assertNotIn('January', en)
        tally.observe('image', '2024-01-01')
        self.assertIn('3 天并列', assistant._capture_peak_reply(tally.finish({'total': 12}), 'image', {}, 'zh'))
        tally.observe('image', '2024-01-01')
        self.assertEqual(tally.finish({'total': 13})['_capture_peak'], (3, 1, '2024-01-01', '2024-01-01'))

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
                      'open the 2nd result!', '打开第２项。', '打开第二张。',
                      'Open the 2nd', 'Please open the second', 'Could you open the second?',
                      'Open 2nd, please.', '麻烦帮我打开第二个吧', 'show 2nd'):
            with self.subTest(words=words):
                result = self.turn(words, first['context']).json()
                self.assertEqual(result['effect'], {'type': 'open_asset', 'asset_id': first['items'][1]['id']})
                self.assertEqual(result['context'], first['context'])
        for words in ('Open item 0', 'open item 02', 'open item 3', 'open the 2st result',
                      'the second', 'Open the 2nd on the 5th', 'open 2st', 'open 1th', '打开第2st', 'show 2st',
                      'open the 2th', 'open the 02nd', 'Open the 2nd and share it', 'Open the 2 1st',
                      'show me the first one and save it', 'do not show me the first one',
                      '帮我看看第一张并分享', '“帮我看看第一张”', '别给我看第一张', 'open number two',
                      'do not open item 1', 'open item 2 and save', 'open item 1 or 2',
                      '打开第2项然后搜索', '打开第 2 0 项', '“打开第1项”', '不要打开第二项'):
            with self.subTest(words=words):
                self.assertIsNone(self.turn(words, first['context']).json()['effect'])
        for words in ('open item 1', '打开第二项。', 'Open the 2nd', 'please open the second'):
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

    def test_natural_private_recap_reopens_same_cards_without_replaying_open(self):
        headers = workspace_fixture.AssistantWorkspaceTurnHttpTests.enable_search(self)
        thread = self.thread()['thread_id']
        first = self.turn(thread, text='找照片', headers=headers).json()
        recap = self.turn(thread, revision=first['revision'], text='What did you find?', headers=headers).json()
        self.assertEqual(recap['result']['context'], first['result']['context'])
        self.assertEqual(recap['result']['items'], first['result']['items'])
        self.assertIsNone(recap['result']['effect'])
        request = workspace_fixture.new_id()
        opened = self.turn(thread, request, recap['revision'], '帮我看看第二张', headers=headers).json()
        self.assertEqual(opened['result']['effect'], {'type': 'open_asset', 'asset_id':first['result']['items'][1]['id']})
        reply = self.request('GET', f'/threads/{thread}/requests/{request}?library_id=family-a', headers=headers).json()
        self.assertTrue(reply['recovered'])
        self.assertIsNone(reply['result']['effect'])
        self.assertEqual(reply['result']['context'], first['result']['context'])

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
