"""Generated private conversations retain search context and resolve clarifications."""
from dataclasses import replace
import json
import unittest
import uuid

from app.access.assistant_workspace_store import AssistantWorkspaceStore, initialize_v2
from app.access.search_intent_view import REDACTION_MARKER
from phone_discovery_fixture import NOW, TOKEN, OTHER, SECOND, RELOGIN
import test_assistant_intent_search as intent_fixture


class AssistantPendingIntentTests(unittest.TestCase):
    connection = intent_fixture.AssistantIntentSearchTests.connection
    mutate = intent_fixture.AssistantIntentSearchTests.mutate
    install = intent_fixture.AssistantIntentSearchTests.install

    def setUp(self):
        intent_fixture.AssistantIntentSearchTests.setUp(self)
        self.now = [NOW]
        self.access = replace(self.access, clock=lambda: self.now[0])
        self.install(self.index)
        self.store = initialize_v2(self.database.parent.resolve() / 'pending-workspace.sqlite',
                                   clock=lambda: self.now[0])
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        self.base = '/assistant/workspace/v1'
        self.headers = {'Authorization': 'Bearer ' + TOKEN, 'X-PhotoHouse-Search-Version': '3'}
        self.thread = self.new_thread()

    def new_thread(self):
        response = self.client.post(self.base + '/threads', json={'library_id': 'family-a'},
                                    headers={'Authorization': self.headers['Authorization']})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()['thread']['thread_id']

    def send(self, words, revision=0, *, thread=None, rid=None, headers=None):
        return self.client.post(f'{self.base}/threads/{thread or self.thread}/turns',
            headers=headers or self.headers,
            json={'library_id': 'family-a', 'request_id': rid or str(uuid.uuid4()),
                  'expected_revision': revision, 'text': words})

    def ask(self, words='find photos of Sample Child from childhood playing in snow red coat'):
        response = self.send(words)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual((result['version'], result['kind']), (3, 'clarification'))
        self.assertIsNone(result['context'])
        self.assertNotIn('pending_intent', response.text)
        self.assertEqual(self.planner.calls, [])
        return response.json()

    def month_correction_fixture(self):
        self.mutate("UPDATE assets SET taken_at='2032-08-21' WHERE id=101")
        self.mutate("UPDATE captions SET text=text || ' Example day' WHERE id IN (1, 2)")
        with self.connection() as db:
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        self.install(index)
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True

    def saved_search_result(self, words, revision, *, thread, headers, rid=None):
        response = self.send(words, revision, thread=thread, headers=headers, rid=rid)
        self.assertEqual(response.status_code, 200, response.text)
        value = response.json()
        self.assertEqual(value['revision'], revision + 1)
        return value['result']

    def test_my_photos_accepts_a_short_scope_answer_without_dropping_date_or_guessing_identity(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            for query, answer, person in (
                    ('Could I see my photos from September 2032?', 'The whole library', None),
                    ('小贾，帮我找2032年9月我们的照片', 'Sample Adult', '302'),
                    ('找2032年9月我的照片', '就看示例儿童', '301'),
                    ("I'd like to see our photos from September 2032", '整个相册库', None)):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                request = self.send(query, 0, **options)
                self.assertEqual(request.status_code, 200)
                prompt = request.json()['result']
                self.assertEqual((prompt['kind'], prompt['items'], prompt['context']),
                                 ('clarification', [], None))
                self.assertNotIn('pending_intent', request.text)
                self.assertNotIn('matched_names', request.text)
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                unknown = self.saved_search_result('All of them', 1, **options)
                self.assertEqual((unknown['kind'], unknown['context']), ('clarification', None))
                rid = str(uuid.uuid4())
                resolved = self.saved_search_result(answer, 2, rid=rid, **options)
                expected = {'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}}
                if person:
                    expected['people'] = {'ids': [person], 'match': 'any'}
                self.assertEqual(resolved['filters'], expected)
                self.assertEqual([i['id'] for i in resolved['items']], ['103'])
                self.assertIsNone(resolved['effect'])
                replay = self.send(answer, 2, rid=rid, **options).json()
                self.assertTrue(replay['recovered'])
                self.assertEqual(replay['result'], resolved)
                follow = self.saved_search_result('只看视频', 3, **options)
                self.assertEqual(follow['filters'], {**expected, 'media': ['video']})
        self.assertEqual(self.planner.calls, [])

    def test_personal_scope_answer_expires_and_never_replaces_the_other_conditions(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        self.month_correction_fixture()
        original = 'Find my photos from September 2032 in Example region containing "Example day"'
        initial = self.send(original)
        summary = self.store.get_turn('one', 'family-a', self.thread, initial.json()['request_id'])['result_summary']
        self.assertEqual(summary['pending_intent']['question'], 'library_scope')
        for i, invalid in enumerate(('Sample Adult or Sample Child', 'Sample Adult in August', 'open item 1'), 1):
            self.now[0] += 1
            rejected = self.send(invalid, i)
            self.assertEqual(rejected.json()['result']['kind'], 'clarification')
            stored = self.store.get_turn('one', 'family-a', self.thread, rejected.json()['request_id'])
            self.assertEqual(stored['result_summary']['pending_intent'], summary['pending_intent'])
        self.now[0] = NOW + PENDING_TTL_SECONDS + 1
        expired = self.send('Sample Child', 4)
        self.assertIn('expired', expired.json()['result']['reply'])
        self.assertIsNone(expired.json()['result']['context'])
        self.send(original, 5)
        result = self.send('示例儿童', 6).json()['result']
        self.assertEqual(result['filters'], {'date': {'from': '2032-09-01', 'to': '2032-09-30'},
            'people': {'match': 'any', 'ids': ['301']}, 'media': ['image'], 'locations': ['601'],
            'text': 'Example day'})
        self.assertEqual(self.planner.calls, [])

    def test_scope_question_respects_new_search_negotiation_and_changed_sources(self):
        self.month_correction_fixture()
        original = 'Show me my photos from September 2032'
        self.assertEqual(self.send(original).json()['result']['kind'], 'clarification')
        legacy = self.send('Sample Child', 1, headers={'Authorization': self.headers['Authorization']})
        self.assertEqual(legacy.status_code, 409)
        self.assertNotIn('items', legacy.json())
        changed = self.send('Sample Child', 1,
                            headers={**self.headers, 'X-PhotoHouse-Search-Version': '2'})
        self.assertEqual(changed.status_code, 409)
        next_search = self.send('Find videos in 2032', 1).json()['result']
        self.assertEqual(next_search['filters'], {
            'date': {'from': '2032-01-01', 'to': '2032-12-31'}, 'media': ['video']})
        other = self.new_thread()
        self.send(original, thread=other)
        self.mutate("UPDATE assets SET taken_at='2032-09-20' WHERE id=103")
        response = self.send('Sample Child', 1, thread=other)
        self.assertEqual(response.status_code, 409)
        self.assertNotIn('items', response.json())
        self.assertEqual(self.planner.calls, [])

    def test_capture_question_then_that_day_survives_reopen_and_retains_other_filters(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kw):
                return self.saved_search_result(words, n, **options, **kw)

            first = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 0)
            # The quoted caption ranks the August result ahead of September.
            self.assertEqual([item['id'] for item in first['items']], ['101', '103'])
            answer = ask('When was the first photo taken?', 1)
            self.assertEqual(answer, {**first, 'reply': answer['reply']})
            self.assertIn('August 21, 2032', answer['reply'])
            rid = str(uuid.uuid4())
            second = ask('第二张呢？', 2, rid=rid)
            self.assertEqual(second, {**first, 'reply': second['reply']})
            self.assertIn('2032年9月2日', second['reply'])
            self.assertNotIn('Example day', second['reply'])
            replay = self.send('第二张呢？', 2, rid=rid, **options)
            self.assertEqual(replay.json()['result'], second)
            self.assertTrue(replay.json()['recovered'])
            self.assertNotIn('result_focus', replay.text)
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            self.assertEqual(ask('How many?', 3)['total'], 2)
            narrowed = ask('Can we see both photos and videos from that day?', 4)
            day = {'from': '2032-09-02', 'to': '2032-09-02'}
            self.assertEqual(narrowed['filters'], {**first['filters'], 'date': day, 'media': ['image', 'video']})
            self.assertEqual([item['id'] for item in narrowed['items']], ['103'])
            self.assertEqual(ask('Go back to the previous search', 5)['context'], first['context'])
            # Neither a history jump nor a repeated identical search revives the old position.
            self.assertEqual(ask('那天还有视频吗？', 6)['kind'], 'clarification')
            self.assertEqual(ask('open the second result', 7)['effect']['asset_id'], '103')
            self.assertIn('September 2, 2032', ask('When was it taken?', 8)['reply'])
            again = ask('只看那天', 9)
            self.assertEqual(again['filters'], {**first['filters'], 'date': day})
            self.assertEqual(ask('Undo that last filter', 10)['context'], first['context'])
        self.assertEqual(self.planner.calls, [])

    def test_match_explanation_grounds_the_next_date_question_until_the_referent_changes(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            query = '找示例儿童2032年在示例地区的照片，包含“Example day”'
            scope = ask(query, 0)
            self.assertEqual([item['id'] for item in scope['items']], ['101', '103'])
            self.assertEqual(ask('Why result 2?', 1)['kind'], 'results')
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            for n, (words, date) in enumerate((
                ('那这张是哪天拍的？', '2032年9月2日'),
                ('And when was that taken?', 'September 2, 2032'),
                ('What’s the date on that one?', 'September 2, 2032'),
            ), 2):
                answer = ask(words, n)
                self.assertEqual(answer['context'], scope['context'])
                self.assertIn(date, answer['reply'])
            self.assertEqual(ask('为什么是第一张照片？', 5)['kind'], 'results')
            self.assertIn('2032年8月21日', ask('拍摄日期呢？', 6)['reply'])
            self.assertEqual(ask('How many?', 7)['total'], 2)
            self.assertEqual(ask('Any videos from then?', 8)['filters'], {
                **scope['filters'], 'media': ['video'], 'date': {'from': '2032-08-21', 'to': '2032-08-21'}})
            self.assertEqual(ask(query, 9)['context'], scope['context'])
            self.assertEqual(ask('When was it taken?', 10)['kind'], 'clarification')
            self.assertEqual(ask('Why the second photo?', 11)['kind'], 'results')
            self.assertEqual(ask('Why the first video?', 12)['kind'], 'clarification')
            self.assertEqual(ask('这是哪天拍的？', 13)['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_capture_reference_expires_even_when_intervening_counts_keep_the_same_results(self):
        self.month_correction_fixture()
        for intervening in (19, 20):
            options = {'thread': self.new_thread(), 'headers': self.headers}
            first = self.saved_search_result('找示例儿童2032年在示例地区的照片，包含“Example day”', 0, **options)
            self.assertEqual(first['total'], 2)
            self.assertEqual(self.saved_search_result('Why result 2?', 1, **options)['kind'], 'results')
            for n in range(intervening):
                count = self.saved_search_result('How many?' if n % 2 else '一共多少张照片？', n + 2, **options)
                self.assertEqual(count['context'], first['context'])
            answer = self.saved_search_result('这张是哪天拍的？', intervening + 2, **options)
            self.assertEqual(answer['context'], first['context'])
            if intervening == 19:
                self.assertIn('2032年9月2日', answer['reply'])
            else:
                self.assertEqual(answer['kind'], 'clarification')
                self.assertNotIn('2032', answer['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_result_date_uses_the_recorded_day_and_does_not_cross_replies_or_threads(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-02T23:59:18-08:00' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2032-09-02T10:12:01' WHERE id=102")
        self.mutate("UPDATE assets SET taken_at='2032-09-28' WHERE id=103")
        with self.connection() as db:
            self.install(intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW)))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        for version in ('2', '3'):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}
            one, two = self.new_thread(), self.new_thread()

            def ask(words, n, thread=one):
                return self.saved_search_result(words, n, thread=thread, headers=headers)

            original = '找2032年9月的照片'
            first = ask(original, 0)
            ask(original, 0, two)
            self.assertIn('2032年9月2日', ask('第２项是什么时候拍的？', 1)['reply'])
            self.assertEqual(ask('Any videos from that day?', 1, two)['kind'], 'clarification')
            videos = ask('那天还有视频吗？', 2)
            self.assertEqual([item['id'] for item in videos['items']], ['102'])
            self.assertEqual(videos['filters'], {'media': ['video'],
                             'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
            self.assertIn('September 2, 2032', ask('When was this video taken?', 3)['reply'])
            ask(original, 4)
            ask('When was item 2 taken?', 5)
            self.assertEqual(ask(original, 6)['context'], first['context'])
            self.assertEqual(ask('Any videos from that day?', 7)['kind'], 'clarification')
            for n, query in enumerate(('When was it taken?', '第2段视频是什么时候拍的？',
                                       'When was item 21 taken?'), 8):
                refused = ask(query, n)
                self.assertEqual((refused['kind'], refused['context'], refused['effect']),
                                 ('clarification', first['context'], None))
        self.assertEqual(self.planner.calls, [])

    def test_embedded_day_answer_and_next_day_keep_the_active_people_and_text(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-03' WHERE id=101")
        self.mutate("UPDATE captions SET text=text || ' Example day' WHERE id IN (1, 2)")
        with self.connection() as db:
            self.install(intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW)))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        for version in ('2', '3'):
            for question, other, then, next_day in (
                ('Can you tell me when the second photo was taken?', 'And the first?',
                 'What about photos from then?', 'What about photos from the day after that?'),
                ('你知道第二张照片是哪天拍的吗？', '那第一张呢？', '那时候的照片呢？', '那第二天的照片呢？'),
            ):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                def ask(words, index):
                    return self.saved_search_result(words, index, **options)

                original = '找示例儿童2032年9月在示例地区的照片，包含“Example day”'
                first = ask(original, 0)
                self.assertEqual([x['id'] for x in first['items']], ['101', '103'])
                self.assertRegex(ask(question, 1)['reply'], 'September 2, 2032|2032年9月2日')
                self.assertRegex(ask(other, 2)['reply'], 'September 3, 2032|2032年9月3日')
                self.assertEqual(ask('How many?', 3)['total'], 2)
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                by_day = ask(then, 4)
                self.assertEqual(by_day['filters'], {**first['filters'], 'date': {
                    'from': '2032-09-03', 'to': '2032-09-03'}})
                self.assertEqual([x['id'] for x in by_day['items']], ['101'])
                ask(original, 5)
                ask(question, 6)
                self.assertEqual(ask(next_day, 7)['context'], by_day['context'])
                ask(original, 8)
                self.assertEqual(ask(then, 9)['context'], first['context'])
                self.assertEqual(ask(next_day, 10)['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_open_requires_the_requested_type_at_the_displayed_position(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            first = self.saved_search_result('找示例儿童2032年的照片', 0, **options)
            for n, words in enumerate(('打开第二个视频', 'Open the second video.',
                                      '请打开第 2 段视频', 'Please open the second clip'), 1):
                rejected = self.saved_search_result(words, n, **options)
                self.assertEqual((rejected['kind'], rejected['context'], rejected['effect']),
                                 ('clarification', first['context'], None))
            opened = self.saved_search_result('打开第二张照片。', 5, **options)
            self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': first['items'][1]['id']})
        self.assertEqual(self.planner.calls, [])

    def test_date_reference_cannot_use_a_stale_or_revoked_search(self):
        first = self.send('find photos in 2032').json()['result']
        self.assertEqual(first['total'], 2)
        self.assertEqual(self.send('When was item 2 taken?', 1).json()['result']['kind'], 'results')
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        changed = self.send('Any videos from that day?', 2)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotIn('items', changed.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('When was item 2 taken?', 2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

    def test_bilingual_conversation_grounds_both_then_undo_skips_count_and_survives_reopen(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-01' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            with self.subTest(version=version):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                def ask(words, n):
                    return self.saved_search_result(words, n, **options)

                photos = ask('找2032年9月的照片', 0)
                ambiguous = ask('Could we see both?', 1)
                self.assertEqual((ambiguous['kind'], ambiguous['context'], ambiguous['items']),
                                 ('clarification', photos['context'], photos['items']))
                self.assertIn('photos and videos', ambiguous['reply'])
                videos = ask('Show me the videos from that month', 2)
                self.assertEqual(videos['filters'], {**photos['filters'], 'media': ['video']})
                self.assertEqual([i['id'] for i in videos['items']], ['102'])
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                both = ask('两种都看看吧', 3)
                self.assertEqual(both['filters'], {**photos['filters'], 'media': ['image', 'video']})
                self.assertEqual([i['id'] for i in both['items']], ['103', '102'])
                self.assertIn('1 张照片和 1 段视频', both['reply'])
                self.assertNotIn('_media_counts', both)
                count = ask('How many did you find in total?', 4)
                self.assertEqual(count['context'], both['context'])
                self.assertIn('1 photo and 1 video', count['reply'])
                self.assertEqual(ask('Undo that last filter', 5)['context'], videos['context'])
                self.assertEqual(ask('撤销上一次筛选', 6)['context'], photos['context'])
                no_more = ask('Can we undo the last filter?', 7)
                self.assertEqual((no_more['kind'], no_more['context']), ('clarification', photos['context']))
                self.assertEqual(self.planner.calls, [])

    def test_comparison_and_filter_undo_require_compatible_searches(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}
            options = {'thread': self.new_thread(), 'headers': headers}
            self.saved_search_result('找2032年九月的照片', 0, **options)
            changed = self.saved_search_result('find videos in August 2032', 1, **options)
            for n, words in enumerate(('Can we see both?', '撤销刚才的筛选吧'), 2):
                reply = self.saved_search_result(words, n, **options)
                self.assertEqual((reply['kind'], reply['context'], reply['effect']),
                                 ('clarification', changed['context'], None))
            original = self.saved_search_result('能回到刚才的结果吗？', 4, **options)
            self.assertEqual([i['id'] for i in original['items']], ['103'])
            self.assertEqual(self.planner.calls, [])

    def named_correction_fixture(self):
        from app.access.discovery_provider import NamedPlace
        self.month_correction_fixture()
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=102")
        with self.connection() as db:
            index = intent_fixture.reviewed(
                intent_fixture.AccessService(db, clock=lambda: NOW),
                places=(*self.index.places, NamedPlace(
                    'family-a', '602', 'Sample lake / 示例湖', ('Sample lake', '示例湖'))),
                regions=(*self.index.regions, ('101', '602')))
        self.install(index)
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True

    def test_replace_one_reviewed_name_and_undo_a_filter_after_reopening(self):
        self.named_correction_fixture()
        for version in ('2', '3'):
            for person, place, keep, undo in (
                ('不对，我说的是示例成人。', '不是示例地区，是示例湖。',
                 '人和地点都不变，只看视频。', '把刚才那个筛选撤掉。'),
                ('Actually, I meant Sample Adult.', 'Not Example region, but Sample lake.',
                 'Same person and place, just videos.', 'Can you undo my last filter change?'),
            ):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                def ask(words, revision):
                    return self.saved_search_result(words, revision, **options)

                first = ask('找示例儿童2032年9月在示例地区的照片，包含“Example day”', 0)
                adult = ask(person, 1)
                self.assertEqual(adult['filters'], {**first['filters'], 'people': {
                    'ids': ['302'], 'match': 'any'}})
                self.assertEqual([card['id'] for card in adult['items']], ['103'])
                self.assertEqual(ask('Not Sample Adult, but Sample Child.', 2)['context'], first['context'])
                lake = ask(place, 3)
                self.assertEqual(lake['filters'], {**first['filters'], 'locations': ['602']})
                self.assertEqual((lake['kind'], lake['items']), ('results', []))
                august = ask('What about August?', 4)
                self.assertEqual([card['id'] for card in august['items']], ['101'])
                videos = ask(keep, 5)
                self.assertEqual(videos['filters'], {**august['filters'], 'media': ['video']})
                self.assertEqual((videos['kind'], videos['items']), ('results', []))
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                self.assertEqual(ask('How many?', 6)['context'], videos['context'])
                self.assertEqual(ask(undo, 7)['context'], august['context'])
        self.assertEqual(self.planner.calls, [])

    def test_name_corrections_require_matching_active_filters_and_whole_operands(self):
        self.named_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            first = self.saved_search_result('找示例儿童2032年9月的照片', 0, **options)
            for revision, words in enumerate((
                '不是示例成人，是示例儿童。', 'Not Sample Child but Sample lake.',
                'Actually, I meant Sample lake.', 'Same person and place, just videos.',
                '我说的是示例成人和示例儿童。', 'I meant Sample Adult videos.',
                'I meant Sample Adult in August.', 'Actually, I meant Sample Adult or someone else.',
            ), 1):
                with self.subTest(version=version, words=words):
                    result = self.saved_search_result(words, revision, **options)
                    self.assertEqual((result['kind'], result['effect']), ('clarification', None))
                    self.assertEqual(result['context'], first['context'])
        self.assertEqual(self.planner.calls, [])

    def test_spoken_correction_recovery_preserves_people_place_and_literal_text(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            first = ask('找示例儿童2032年9月在示例地区的照片，包含“Example day”', 0)
            wrong = ask('Sorry, I meant August, not July.', 1)
            self.assertEqual((wrong['kind'], wrong['context']), ('clarification', first['context']))
            august = ask('Sorry, I meant August, not September.', 2)
            self.assertEqual(august['filters'], {**first['filters'], 'date': {
                'from': '2032-08-01', 'to': '2032-08-31'}})
            self.assertEqual([i['id'] for i in august['items']], ['101'])
            self.assertEqual(ask('给我看刚才找到的那些', 3)['context'], august['context'])
            day = ask('有没有那天的视频？', 4)
            self.assertEqual((day['kind'], day['context']), ('clarification', august['context']))
            self.assertIn('选定一天', day['reply'])
            empty = ask('那会儿有视频吗？', 5)
            self.assertEqual(empty['filters'], {**august['filters'], 'media': ['video']})
            self.assertEqual(empty['total'], 0)
            self.assertEqual(ask('Show me what you just found', 6)['context'], august['context'])
            self.assertEqual(ask('不对，我是说九月份', 7)['context'], first['context'])
            self.assertEqual(ask('一共找到了几张照片？', 8)['context'], first['context'])
            self.assertEqual(self.planner.calls, [])

    def test_return_to_matches_after_reopen_then_step_back_and_refine(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            with self.subTest(version=version):
                thread = self.new_thread()
                headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}

                def ask(words, revision, rid=None):
                    return self.saved_search_result(words, revision, thread=thread, headers=headers, rid=rid)

                year = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 0)
                august = ask('I meant August', 1)
                self.assertEqual([item['id'] for item in august['items']], ['101'])
                self.assertEqual(ask('只看视频', 2)['total'], 0)
                self.assertEqual(ask('make it October', 3)['total'], 0)
                self.assertEqual(ask('为什么没找到', 4)['total'], 0)
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                rid = str(uuid.uuid4())
                restored = ask('回到上次有结果的搜索', 5, rid)
                self.assertEqual((restored['kind'], restored['context'], restored['items']),
                                 ('results', august['context'], august['items']))
                self.assertIn('2032 年 8 月', restored['reply'])
                self.assertNotIn('Example day', restored['reply'])
                self.assertIsNone(restored['effect'])
                replay = self.send('回到上次有结果的搜索', 5, thread=thread, headers=headers, rid=rid)
                self.assertTrue(replay.json()['recovered'])
                self.assertEqual(replay.json()['result'], restored)
                self.assertNotIn('prior_search', replay.text)
                self.assertEqual(ask('open the first result', 6)['kind'], 'open')
                self.assertEqual(ask('how many?', 7)['total'], 1)
                back = ask('Please go back to the previous search.', 8)
                self.assertEqual((back['context'], back['items'], back['effect']),
                                 (year['context'], year['items'], None))
                exhausted = ask('回到上一次搜索', 9)
                self.assertEqual((exhausted['kind'], exhausted['context']), ('clarification', year['context']))
                september = ask('改成九月份', 10)
                self.assertEqual(september['filters'], {**year['filters'],
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in september['items']], ['103'])
                self.assertEqual(self.planner.calls, [])

    def test_previous_search_can_be_empty_and_two_backs_do_not_toggle(self):
        self.month_correction_fixture()
        options = {'thread': self.thread, 'headers': self.headers}
        first = self.saved_search_result(
            'find photos of Sample Child playing in snow in Example region in September 2032', 0, **options)
        empty = self.saved_search_result('only videos', 1, **options)
        self.assertEqual(empty['total'], 0)
        self.saved_search_result('make it August', 2, **options)
        previous = self.saved_search_result('上一组结果', 3, **options)
        self.assertEqual((previous['kind'], previous['context']), ('results', empty['context']))
        original = self.saved_search_result('show me the previous results', 4, **options)
        self.assertEqual(original['context'], first['context'])
        self.assertEqual(original['filters']['descriptive']['concepts'][0]['surface'], 'playing in snow')
        self.assertEqual([item['id'] for item in original['items']], ['103'])
        self.assertEqual(len(self.planner.calls), 1)

    def test_recalled_destination_requires_its_own_fingerprint_and_card_order(self):
        first = self.send('find photos in 2032').json()
        self.assertEqual(first['result']['total'], 2)
        self.assertEqual(self.send('only videos', 1).status_code, 200)
        rid = first['request_id']
        with self.store.connection() as db:
            raw = db.execute('SELECT result_summary FROM turn_requests WHERE request_id=?', (rid,)).fetchone()[0]
        for key, value in (('fingerprint', '0' * 64),
                           ('visible_ids', first['result']['context']['visible_ids'][::-1])):
            with self.subTest(key=key):
                changed = json.loads(raw)
                changed['context'][key] = value
                with self.store.connection() as db:
                    db.execute('UPDATE turn_requests SET result_summary=? WHERE request_id=?',
                               (json.dumps(changed), rid))
                for words in ('go back one search', 'Could we see both?', '撤销上一次筛选'):
                    refused = self.send(words, 2)
                    self.assertEqual(refused.status_code, 409, refused.text)
                    self.assertNotIn('items', refused.json())

    def test_search_recall_binds_thread_session_revision_source_and_exclusions(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}
            thread = self.new_thread()
            options = {'thread': thread, 'headers': headers}
            self.saved_search_result('find photos in 2032', 0, **options)
            self.saved_search_result('only videos', 1, **options)
            words = 'show me the previous results'
            other = self.saved_search_result(words, 0, thread=self.new_thread(), headers=headers)
            self.assertEqual((other['kind'], other['context'], other['items']), ('clarification', None, []))
            self.assertEqual(self.send(words, 1, **options).status_code, 409)
            for token in (SECOND, RELOGIN):
                refused = self.send(words, 2, thread=thread,
                                    headers={**headers, 'Authorization': 'Bearer ' + token})
                self.assertIn(refused.status_code, (401, 403, 404, 409))
                self.assertNotIn('items', refused.json())
            asked = self.saved_search_result('find photos of a dog that is not on grass', 2, **options)
            self.assertIn('exclusion', asked['reply'].lower())
            blocked = self.saved_search_result(words, 3, **options)
            # V3 clears the previous scope on a fresh explicit search. V2 may
            # retain it. Neither can use history to discard an exclusion.
            self.assertEqual((blocked['kind'], blocked['context'], blocked['items']),
                             ('clarification', asked['context'], asked['items']))
            self.assertIn('exclusion', blocked['reply'].lower())
            for n, follow_up in enumerate(('Show me both', 'Undo that last filter',
                                            'Show me the videos from that month'), 4):
                held = self.saved_search_result(follow_up, n, **options)
                self.assertEqual((held['kind'], held['context'], held['items'], held['effect']),
                                 ('clarification', asked['context'], asked['items'], None))
                self.assertIn('exclusion', held['reply'].lower())

        self.send('find photos in 2032')
        self.send('only videos', 1)
        self.mutate("UPDATE captions SET text='changed source' WHERE id=1")
        stale = self.send('回到上一次搜索', 2)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('回到上一次搜索', 2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

    def test_month_only_correction_keeps_search_year_and_opens_expected_photo(self):
        self.month_correction_fixture()
        find_en = 'find photos of Sample Child in Example region in 2032 containing "Example day"'
        find_zh = '找示例儿童2032年在示例地区的照片，包含“Example day”'
        journeys = (
            (find_en, 'earlier', 'no, I meant August', 'open the first result'),
            (find_zh, '再早一点', '我说的是八月份', '打开第一个'),
            (find_zh, 'earlier一点', 'I meant八月份', 'open the first result'),
        )
        for version in (2, 3):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': str(version)}
            for find, unclear, correct, open_photo in journeys:
                with self.subTest(version=version, correction=correct):
                    thread = self.new_thread()
                    found = self.saved_search_result(find, 0, thread=thread, headers=headers)
                    self.assertEqual((found['version'], found['kind']), (version, 'results'))
                    self.assertEqual(found['filters'], {
                        'date': {'from': '2032-01-01', 'to': '2032-12-31'}, 'media': ['image'],
                        'people': {'ids': ['301'], 'match': 'any'}, 'locations': ['601'], 'text': 'Example day',
                    })
                    self.assertCountEqual([item['id'] for item in found['items']], ['101', '103'])
                    question = self.saved_search_result(unclear, 1, thread=thread, headers=headers)
                    self.assertEqual((question['kind'], question['context'], question['items'], question['effect']),
                                     ('clarification', found['context'], found['items'], None))

                    changed = self.saved_search_result(correct, 2, thread=thread, headers=headers)
                    self.assertEqual(changed['kind'], 'results', changed)
                    self.assertEqual(changed['filters'], {**found['filters'],
                        'date': {'from': '2032-08-01', 'to': '2032-08-31'}})
                    self.assertEqual([item['id'] for item in changed['items']], ['101'])
                    self.assertIsNone(changed['effect'])
                    request_id = str(uuid.uuid4())
                    opened = self.saved_search_result(open_photo, 3, thread=thread, headers=headers, rid=request_id)
                    self.assertEqual((opened['kind'], opened['effect']),
                                     ('open', {'type': 'open_asset', 'asset_id': '101'}))
                    recovered = self.client.get(f'{self.base}/threads/{thread}/requests/{request_id}',
                        params={'library_id': 'family-a'}, headers=headers)
                    self.assertEqual(recovered.status_code, 200, recovered.text)
                    self.assertTrue(recovered.json()['recovered'])
                    self.assertEqual(recovered.json()['result']['items'], changed['items'])
                    self.assertIsNone(recovered.json()['result']['effect'])
                    self.assertEqual(self.planner.calls, [])

    def test_paired_month_correction_checks_old_year_and_keeps_caption_clue(self):
        self.month_correction_fixture()
        options = {'thread': self.new_thread(), 'headers': self.headers}
        found = self.saved_search_result(
            'find photos of Sample Child playing in snow in Example region in September 2032', 0, **options)
        self.assertEqual(found['filters']['descriptive']['concepts'][0]['surface'], 'playing in snow')
        self.assertEqual([item['id'] for item in found['items']], ['103'])
        mismatch = self.saved_search_result('not September 2031, but August', 1, **options)
        self.assertEqual((mismatch['kind'], mismatch['context'], mismatch['items']),
                         ('clarification', found['context'], found['items']))
        changed = self.saved_search_result('不是九月，是八月', 2, **options)
        self.assertEqual(changed['kind'], 'results', changed)
        self.assertEqual(changed['filters'], {**found['filters'],
            'date': {'from': '2032-08-01', 'to': '2032-08-31'}})
        self.assertEqual([item['id'] for item in changed['items']], ['101'])
        self.assertEqual(len(self.planner.calls), 1)

    def test_month_correction_requires_clear_year_and_current_access(self):
        self.month_correction_fixture()
        searches = []
        for version in (2, 3):
            with self.subTest(version=version):
                headers = {**self.headers, 'X-PhotoHouse-Search-Version': str(version)}
                options = {'thread': self.new_thread(), 'headers': headers}
                found = self.saved_search_result(
                    'find photos of Sample Child in Example region from 2031 to 2032', 0, **options)
                self.assertEqual(found['filters']['date'], {'from': '2031-01-01', 'to': '2032-12-31'})
                for revision, words in enumerate(('I meant August', 'I meant August 2032 videos'), 1):
                    unclear = self.saved_search_result(words, revision, **options)
                    self.assertEqual((unclear['kind'], unclear['context'], unclear['items'], unclear['effect']),
                                     ('clarification', found['context'], found['items'], None))
                explicit = self.saved_search_result('I meant September 2032', 3, **options)
                self.assertEqual(explicit['filters'], {**found['filters'],
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in explicit['items']], ['103'])
                other_year = self.saved_search_result('I meant August 2031', 4, **options)
                self.assertEqual(other_year['filters'], {**found['filters'],
                    'date': {'from': '2031-08-01', 'to': '2031-08-31'}})
                self.assertEqual(other_year['items'], [])
                searches.append(options)

        self.mutate("UPDATE captions SET text='new generated evidence' WHERE id=1")
        for options in searches:
            stale = self.send('I meant August', 5, **options)
            self.assertEqual(stale.status_code, 409, stale.text)
            self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        for options in searches:
            denied = self.send('I meant August', 5, **options)
            self.assertIn(denied.status_code, (401, 403), denied.text)
            self.assertNotIn('items', denied.json())
        self.assertEqual(self.planner.calls, [])

    def test_short_date_answer_retains_bilingual_request_and_original_inputs(self):
        queries = ('find photos of Sample Child from childhood playing in snow red coat',
                   '找示例儿童小时候玩雪红外套的照片',
                   'find示例儿童小时候playing in snow red coat的photos')
        for query in queries:
            with self.subTest(query=query):
                self.thread = self.new_thread()
                self.planner.calls.clear()
                asked = self.ask(query)
                response = self.send('September 2032', 1)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual({item['id'] for item in result['items']}, {'101', '103'})
                self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
                self.assertEqual(result['filters']['media'], ['image'])
                self.assertEqual(result['filters']['date'], {'from': '2032-09-01', 'to': '2032-09-30'})
                self.assertEqual(len(result['filters']['descriptive']['concepts']), 2)
                self.assertEqual(len(self.planner.calls), 1)
                self.assertNotIn('September 2032', self.planner.calls[0][0])
                history = self.client.get(f'{self.base}/threads/{self.thread}?library_id=family-a',
                    headers={'Authorization': self.headers['Authorization']})
                self.assertEqual(history.status_code, 200, history.text)
                self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                                 [query, 'September 2032'])
                self.assertNotIn('pending_intent', history.text)
                readback = self.client.get(
                    f'{self.base}/threads/{self.thread}/requests/{asked["request_id"]}?library_id=family-a',
                    headers=self.headers)
                self.assertEqual(readback.status_code, 200, readback.text)
                self.assertNotIn('pending_intent', readback.text)

    def test_approximate_age_clarification_retains_the_exact_scene_without_guessing_dates(self):
        cases = (
            ('find photos of Sample Child maybe two summers ago playing in snow red coat',
             'maybe two summers ago', ['playing in snow', 'red coat']),
            ('找示例儿童大概两年前玩雪红外套的照片', '大概两年前', ['玩雪', '红外套']),
            ('find示例儿童可能是两年前playing in snow red coat的photos',
             '可能是两年前', ['playing in snow', 'red coat']),
            ('find photos of Sample Child from long ago playing in snow red coat',
             'long ago', ['playing in snow', 'red coat']),
        )
        for query, phrase, surfaces in cases:
            with self.subTest(query=query):
                self.thread = self.new_thread()
                self.planner.calls.clear()
                asked = self.ask(query)
                if phrase == 'long ago':
                    pending = self.store.get_turn('one', 'family-a', self.thread,
                        asked['request_id'])['result_summary']['pending_intent']
                    self.assertEqual(pending['version'], 3)
                    self.assertEqual('long ago', pending['query'][pending['start']:pending['end']])
                clarification = asked['result']
                self.assertTrue(
                    'year' in clarification['reply'].lower() or
                    '年份' in clarification['reply'] or '哪几个月' in clarification['reply'])
                self.assertIsNone(clarification['filters'])
                self.assertEqual(clarification['items'], [])
                self.assertNotIn('pending_intent', str(asked))
                self.assertEqual(self.planner.calls, [])

                response = self.send('September 2032', 1)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual({item['id'] for item in result['items']}, {'101', '103'})
                self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
                self.assertEqual(result['filters']['media'], ['image'])
                self.assertEqual(result['filters']['date'],
                                 {'from': '2032-09-01', 'to': '2032-09-30'})
                self.assertEqual([concept['surface'] for concept in
                                  result['filters']['descriptive']['concepts']],
                                 surfaces)
                expected = query.replace(phrase, REDACTION_MARKER * len(phrase), 1)
                command = 'find' if expected.startswith('find') else '找'
                expected = REDACTION_MARKER * len(command) + expected[len(command):]
                for protected in ('Sample Child', '示例儿童', 'photos', '照片'):
                    expected = expected.replace(protected, ''.join(
                        ' ' if char == ' ' else REDACTION_MARKER for char in protected))
                self.assertEqual(len(self.planner.calls), 1)
                self.assertEqual(self.planner.calls[0][0], expected)
                self.assertFalse(self.planner.calls[0][2])

                history = self.client.get(
                    f'{self.base}/threads/{self.thread}?library_id=family-a',
                    headers={'Authorization': self.headers['Authorization']})
                self.assertEqual(history.status_code, 200, history.text)
                self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                                 [query, 'September 2032'])

    def test_legacy_v2_pending_readback_survives_but_new_ambiguity_blocks_continuation(self):
        asked = self.ask()
        request_id = asked['request_id']
        original = 'Find photos from childhood and long ago'
        start = original.index('from childhood')
        with self.store.connection() as db:
            row = db.execute('''SELECT input_text,result_summary FROM turn_requests
                WHERE request_id=?''', (request_id,)).fetchone()
            summary = json.loads(row['result_summary'])
            summary['pending_intent'].update({
                'version': 2, 'query': original, 'start': start,
                'end': start + len('from childhood'),
            })
            db.execute('''UPDATE turn_requests SET input_text=?,result_summary=?
                WHERE request_id=?''',
                (original, json.dumps(summary, ensure_ascii=False), request_id))

        saved = self.store.get_turn('one', 'family-a', self.thread, request_id)
        self.assertEqual(saved['result_summary']['pending_intent']['version'], 2)
        self.assertEqual(saved['result_summary']['pending_intent']['query'], original)
        self.planner.calls.clear()
        readback = self.client.get(
            f'{self.base}/threads/{self.thread}/requests/{request_id}?library_id=family-a',
            headers=self.headers)
        self.assertEqual(readback.status_code, 200, readback.text)
        self.assertEqual(readback.json()['result']['kind'], 'clarification')
        self.assertNotIn('pending_intent', readback.text)
        self.assertEqual(self.planner.calls, [])

        ambiguous = self.send('September 2032', 1)
        self.assertEqual(ambiguous.status_code, 409, ambiguous.text)
        self.assertEqual(self.planner.calls, [])

    def test_invalid_answer_keeps_the_original_question_without_extending_expiry(self):
        asked = self.ask()
        original = self.store.get_turn('one', 'family-a', self.thread,
                                       asked['request_id'])['result_summary']['pending_intent']
        self.now[0] += 10
        invalid = self.send('2018 and share everything', 1)
        self.assertEqual(invalid.status_code, 200, invalid.text)
        self.assertEqual(invalid.json()['result']['kind'], 'clarification')
        carried = self.store.get_turn('one', 'family-a', self.thread,
            invalid.json()['request_id'])['result_summary']['pending_intent']
        self.assertEqual(carried, original)
        valid = self.send('2032年9月', 2)
        self.assertEqual(valid.status_code, 200, valid.text)
        self.assertEqual(valid.json()['result']['kind'], 'results')
        self.assertEqual(len(self.planner.calls), 1)

    def test_request_recovery_replays_the_resolved_search_without_planning_again(self):
        self.ask()
        rid = str(uuid.uuid4())
        first = self.send('September 2032', 1, rid=rid)
        self.assertEqual(first.status_code, 200, first.text)
        calls = len(self.planner.calls)
        self.planner.failure = True
        replay = self.send('September 2032', 1, rid=rid)
        self.assertEqual(replay.status_code, 200, replay.text)
        self.assertTrue(replay.json()['recovered'])
        self.assertEqual(replay.json()['result'], first.json()['result'])
        self.assertEqual(len(self.planner.calls), calls)

    def test_provider_outage_can_retry_the_same_answer_and_source_edit_during_planning_withholds(self):
        self.ask()
        self.planner.failure = True
        unavailable = self.send('September 2032', 1)
        self.assertEqual(unavailable.status_code, 200, unavailable.text)
        self.assertEqual(unavailable.json()['result']['kind'], 'clarification')
        saved = self.store.get_turn('one', 'family-a', self.thread,
            unavailable.json()['request_id'])['result_summary']
        self.assertIn('pending_intent', saved)
        self.planner.failure = False
        recovered = self.send('September 2032', 2)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result']['kind'], 'results')
        self.assertEqual(len(self.planner.calls), 2)

        self.thread = self.new_thread()
        self.planner.calls.clear()
        self.ask()
        self.planner.before_reply = lambda: self.mutate(
            "UPDATE captions SET text='new evidence during the generated proposal' WHERE id=1")
        changed = self.send('September 2032', 1)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotIn('items', changed.json())

    def test_expiry_explains_instead_of_reinterpreting_a_short_answer_as_a_broader_search(self):
        self.ask()
        self.now[0] += 901
        response = self.send('September 2032', 1)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['kind'], 'clarification')
        self.assertIn('expired', result['reply'])
        self.assertIsNone(result['context'])
        self.assertEqual(self.planner.calls, [])

    def test_source_session_membership_and_thread_changes_cannot_resume_old_request(self):
        self.ask()
        other = self.send('September 2032', 1,
            headers={**self.headers, 'Authorization': 'Bearer ' + OTHER})
        self.assertIn(other.status_code, (401, 403))
        other_account = self.send('September 2032', 1,
            headers={**self.headers, 'Authorization': 'Bearer ' + SECOND})
        self.assertEqual(other_account.status_code, 404, other_account.text)
        session = self.send('September 2032', 1,
            headers={**self.headers, 'Authorization': 'Bearer ' + RELOGIN})
        self.assertEqual(session.status_code, 409, session.text)
        self.assertEqual(self.planner.calls, [])
        another_thread = self.new_thread()
        fresh = self.send('September 2032', thread=another_thread)
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['result']['kind'], 'clarification')
        self.assertIsNone(fresh.json()['result']['context'])
        self.mutate("UPDATE access_stories SET text='changed synthetic evidence' WHERE id='note-101'")
        changed = self.send('September 2032', 1)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertEqual(self.planner.calls, [])
        independent = self.send('find photos of Sample Adult', 1)
        self.assertEqual(independent.status_code, 200, independent.text)
        self.assertEqual(independent.json()['result']['filters'],
                         {'media': ['image'], 'people': {'ids': ['302'], 'match': 'any'}})

    def test_quoted_time_phrase_stays_literal_and_v2_pending_date_is_versioned(self):
        quoted = self.send('find photos containing "childhood"')
        self.assertEqual(quoted.status_code, 200, quoted.text)
        self.assertEqual(quoted.json()['result']['filters']['text'], 'childhood')
        headers = {**self.headers, 'X-PhotoHouse-Search-Version': '2'}
        thread = self.new_thread()
        v2 = self.send('find photos from childhood', thread=thread, headers=headers)
        self.assertEqual(v2.status_code, 200, v2.text)
        self.assertEqual((v2.json()['result']['version'], v2.json()['result']['kind']),
                         (2, 'clarification'))
        self.assertNotIn('pending_intent', v2.text)
        pending = self.store.get_turn('one', 'family-a', thread,
            v2.json()['request_id'])['result_summary']['pending_intent']
        self.assertEqual(pending['version'], 3)  # date-slot grammar version, independent of wire v2
        self.assertEqual(self.planner.calls, [])
        answered = self.send('September 2032', 1, thread=thread, headers=headers)
        self.assertEqual(answered.status_code, 200, answered.text)
        result = answered.json()['result']
        self.assertEqual((result['version'], result['kind']), (2, 'results'))
        self.assertEqual(result['filters'], {
            'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'media': ['image']})
        self.assertEqual(self.planner.calls, [])

    def test_v2_bilingual_pending_date_retains_only_fully_compiled_filters(self):
        self.mutate("UPDATE captions SET text='A child at the beach 示范在海边玩' WHERE id=1")
        self.mutate("UPDATE captions SET text='示例儿童在海边玩 at the beach' WHERE id=2")
        with self.connection() as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        self.install(index)
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        headers = {**self.headers, 'X-PhotoHouse-Search-Version': '2'}
        queries = (
            ('find photos of Sample Child from childhood at the beach', 'beach'),
            ('找示例儿童小时候在海边的照片', '海边'),
            ('find示例儿童小时候at the beach的photos', 'beach'),
        )
        for query, literal in queries:
            with self.subTest(query=query):
                thread = self.new_thread()
                before_calls = len(self.planner.calls)
                asked = self.send(query, thread=thread, headers=headers)
                self.assertEqual(asked.status_code, 200, asked.text)
                question = asked.json()['result']
                self.assertEqual((question['version'], question['kind']), (2, 'clarification'))
                self.assertIsNone(question['context'])
                self.assertNotIn('pending_intent', asked.text)
                self.assertEqual(len(self.planner.calls), before_calls)
                readback = self.client.get(
                    f'{self.base}/threads/{thread}/requests/{asked.json()["request_id"]}?library_id=family-a',
                    headers=headers)
                self.assertEqual(readback.status_code, 200, readback.text)
                self.assertEqual(readback.json()['result'], question)

                answer_id = str(uuid.uuid4())
                answer = self.send('2032年9月', 1, thread=thread, rid=answer_id,
                                   headers=headers)
                self.assertEqual(answer.status_code, 200, answer.text)
                result = answer.json()['result']
                self.assertEqual((result['version'], result['kind']), (2, 'results'), result)
                self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
                self.assertEqual(result['filters']['media'], ['image'])
                self.assertEqual(result['filters']['text'], literal)
                self.assertEqual(result['filters']['date'],
                                 {'from': '2032-09-01', 'to': '2032-09-30'})
                self.assertEqual({item['id'] for item in result['items']}, {'101', '103'})
                self.assertEqual(len(self.planner.calls), before_calls)
                replay = self.send('2032年9月', 1, thread=thread, rid=answer_id,
                                   headers=headers)
                self.assertEqual(replay.status_code, 200, replay.text)
                self.assertTrue(replay.json()['recovered'])
                self.assertEqual(replay.json()['result'], result)
                self.assertEqual(len(self.planner.calls), before_calls)
                history = self.client.get(f'{self.base}/threads/{thread}?library_id=family-a',
                    headers={'Authorization': headers['Authorization']})
                self.assertEqual(history.status_code, 200, history.text)
                self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                                 [query, '2032年9月'])
                self.assertNotIn('pending_intent', history.text)

    def test_cued_vague_time_words_remain_literal_for_v2_and_v3(self):
        cases = (
            ('find photos containing childhood snow', 'childhood snow'),
            ('找包含小时候玩雪的照片', '小时候玩雪'),
            ('find photos about childhood red coat', 'childhood red coat'),
        )
        for version in (2, 3):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': str(version)}
            for query, literal in cases:
                with self.subTest(version=version, query=query):
                    thread = self.new_thread()
                    before_calls = len(self.planner.calls)
                    response = self.send(query, thread=thread, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()['result']
                    self.assertEqual((result['version'], result['kind']),
                                     (version, 'results'), result)
                    self.assertEqual(result['filters']['text'], literal)
                    self.assertNotIn('date', result['filters'])
                    self.assertNotIn('pending_intent', response.text)
                    self.assertEqual(len(self.planner.calls), before_calls)

    def test_about_approximate_date_still_clarifies_before_literal_retrieval(self):
        cases = ('find photos of Sample Child about two years ago containing "birthday cake"',
                 'find photos of Sample Child about a few winters ago containing "birthday cake"')
        for version in (2, 3):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': str(version)}
            for query in cases:
                with self.subTest(version=version, query=query):
                    thread = self.new_thread()
                    before_calls = len(self.planner.calls)
                    asked = self.send(query, thread=thread, headers=headers)
                    self.assertEqual(asked.status_code, 200, asked.text)
                    question = asked.json()['result']
                    self.assertEqual((question['version'], question['kind']),
                                     (version, 'clarification'), question)
                    self.assertIsNone(question['filters'])
                    self.assertEqual(len(self.planner.calls), before_calls)

                    answer = self.send('September 2032', 1, thread=thread, headers=headers)
                    self.assertEqual(answer.status_code, 200, answer.text)
                    result = answer.json()['result']
                    self.assertEqual((result['version'], result['kind']),
                                     (version, 'results'), result)
                    self.assertEqual(result['filters']['people'],
                                     {'ids': ['301'], 'match': 'any'})
                    self.assertEqual(result['filters']['media'], ['image'])
                    self.assertEqual(result['filters']['text'], 'birthday cake')
                    self.assertEqual(result['filters']['date'],
                                     {'from': '2032-09-01', 'to': '2032-09-30'})
                    self.assertNotIn('descriptive', result['filters'])
                    self.assertEqual(len(self.planner.calls), before_calls)

    def test_plain_about_approximate_date_accepts_a_short_answer_without_text_filter(self):
        for version in (2, 3):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': str(version)}
            for query in ('find photos about two years ago',
                          'find photos about a few winters ago'):
                with self.subTest(version=version, query=query):
                    thread = self.new_thread()
                    asked = self.send(query, thread=thread, headers=headers)
                    self.assertEqual(asked.status_code, 200, asked.text)
                    self.assertEqual(asked.json()['result']['kind'], 'clarification')
                    pending = self.store.get_turn('one', 'family-a', thread,
                        asked.json()['request_id'])['result_summary']['pending_intent']
                    self.assertTrue(pending['query'][pending['start']:pending['end']].startswith('about '))
                    answered = self.send('2032年9月', 1, thread=thread, headers=headers)
                    self.assertEqual(answered.status_code, 200, answered.text)
                    result = answered.json()['result']
                    self.assertEqual((result['version'], result['kind']), (version, 'results'))
                    self.assertEqual(result['filters'], {'media': ['image'],
                        'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                    self.assertEqual(self.planner.calls, [])

    def test_v2_date_question_requires_original_protocol_for_bound_continuation(self):
        v2 = {**self.headers, 'X-PhotoHouse-Search-Version': '2'}
        v3 = {**self.headers, 'X-PhotoHouse-Search-Version': '3'}
        thread = self.new_thread()
        asked = self.send('find photos of Sample Child from childhood',
                          thread=thread, headers=v2)
        self.assertEqual(asked.status_code, 200, asked.text)
        self.assertEqual((asked.json()['result']['version'], asked.json()['result']['kind']),
                         (2, 'clarification'))
        before_calls = len(self.planner.calls)

        answered = self.send('September 2032', 1, thread=thread, headers=v3)
        self.assertEqual(answered.status_code, 409, answered.text)
        self.assertEqual(len(self.planner.calls), before_calls)
        pending = self.store.get_turn('one', 'family-a', thread,
            asked.json()['request_id'])['result_summary']['pending_intent']
        self.assertEqual(pending['version'], 3)

        # The rejected negotiation change does not invalidate the pending
        # question; its original v2 binding still accepts the date answer.
        answered = self.send('September 2032', 1, thread=thread, headers=v2)
        self.assertEqual(answered.status_code, 200, answered.text)
        result = answered.json()['result']
        self.assertEqual((result['version'], result['kind']), (2, 'results'), result)
        self.assertEqual(result['filters'], {
            'date': {'from': '2032-09-01', 'to': '2032-09-30'},
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}})
        self.assertEqual(len(self.planner.calls), before_calls)

    def test_v2_pending_refuses_unsupported_residue_and_preserves_expiry_and_binding(self):
        headers = {**self.headers, 'X-PhotoHouse-Search-Version': '2'}
        unsupported = self.send('find photos of Sample Child from childhood happy trip',
                                headers=headers)
        self.assertEqual(unsupported.status_code, 200, unsupported.text)
        self.assertEqual(unsupported.json()['result']['kind'], 'clarification')
        self.assertNotIn('pending_intent', unsupported.json()['result'])
        self.assertEqual(self.planner.calls, [])

        thread = self.new_thread()
        asked = self.send('find photos from childhood', thread=thread, headers=headers)
        self.assertEqual(asked.status_code, 200, asked.text)
        self.now[0] += 901
        expired = self.send('September 2032', 1, thread=thread, headers=headers)
        self.assertEqual(expired.status_code, 200, expired.text)
        self.assertIn('expired', expired.json()['result']['reply'].lower())
        self.assertEqual(expired.json()['result']['version'], 2)
        self.assertEqual(self.planner.calls, [])

        self.now[0] = NOW
        thread = self.new_thread()
        asked = self.send('find photos from childhood', thread=thread, headers=headers)
        self.assertEqual(asked.status_code, 200, asked.text)
        wrong_session = self.send('September 2032', 1, thread=thread,
            headers={**headers, 'Authorization': 'Bearer ' + RELOGIN})
        self.assertEqual(wrong_session.status_code, 409, wrong_session.text)

        thread = self.new_thread()
        asked = self.send('find photos at the beach from childhood', thread=thread,
                          headers=headers)
        self.assertEqual(asked.status_code, 200, asked.text)
        self.mutate("UPDATE captions SET text='changed after the date question' WHERE id=1")
        changed = self.send('September 2032', 1, thread=thread, headers=headers)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertEqual(self.planner.calls, [])
