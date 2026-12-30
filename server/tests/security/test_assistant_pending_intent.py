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
        self.install_current_index()

    def install_current_index(self):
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
                    ('Show all my photos from September 2032', 'Sample Child', '301'),
                    ('找2032年9月我们的所有照片', '整个相册库', None),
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

    def test_capture_day_uses_only_the_immediately_preceding_scoped_answer(self):
        self.mutate("UPDATE assets SET taken_at='2032-08-28' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, revision, **kw):
                return self.saved_search_result(words, revision, **opts, **kw)

            first = ask('Find photos and videos from 2032', 0)
            self.assertIn('August 28, 2032', ask('When were these videos recorded?', 1)['reply'])
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            rid = str(uuid.uuid4())
            focused = ask('只看最早那天', 2, rid=rid)
            self.assertEqual(focused['filters'], {'media': ['video'],
                'date': {'from': '2032-08-28', 'to': '2032-08-28'}})
            self.assertEqual([item['id'] for item in focused['items']], ['102'])
            self.assertIn('1 段视频', focused['reply'])
            replay = self.send('只看最早那天', 2, rid=rid, **opts)
            self.assertTrue(replay.json()['recovered'])
            self.assertEqual(replay.json()['result'], focused)
            self.assertEqual(ask('回到上一次搜索', 3)['context'], first['context'])
            ask('这些视频是什么时候录的？', 4)
            ask('How many?', 5)
            earliest = ask('Show me the earliest day', 6)
            self.assertEqual(earliest['filters'], {**first['filters'],
                'date': {'from': '2032-08-21', 'to': '2032-08-21'}})
            self.assertEqual(ask('Go back to the previous search', 7)['context'], first['context'])
            ask('When were these videos recorded?', 8)
            explicit = ask('只看最晚那天的照片', 9)
            self.assertEqual(explicit['filters'], {'media': ['image'],
                'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
            self.assertIsNone(explicit['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_comparisons_switch_both_ways_after_reopen_with_replay_and_undo(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, revision, **kw):
                return self.saved_search_result(words, revision, **opts, **kw)

            base = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 0)
            self.assertEqual(base['total'], 2)
            ask('最早和最晚是哪天拍的？', 1)
            first = ask('Show only the earliest day', 2)
            self.assertEqual(first['context']['visible_ids'], ['101'])
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            rid = str(uuid.uuid4())
            last = ask('那最晚那天呢？', 3, rid=rid)
            self.assertEqual(last['context']['visible_ids'], ['103'])
            self.assertEqual(last['filters'], {**base['filters'],
                'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
            self.assertIsNone(last['effect'])
            replay = self.send('那最晚那天呢？', 3, rid=rid, **opts)
            self.assertTrue(replay.json()['recovered'])
            self.assertEqual(replay.json()['result'], last)
            self.assertNotIn('prior_search', replay.text)
            self.assertEqual(ask('And the earliest day?', 4)['context'], first['context'])
            self.assertEqual(ask('How about the most recent day?', 5)['context'], last['context'])
            self.assertEqual(ask('Go back to the previous search', 6)['context'], first['context'])
            # History navigation breaks the series even when the selected date is identical.
            self.assertEqual(ask('那最晚那天呢？', 7)['context'], first['context'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_comparison_keeps_media_and_stops_at_new_search_or_stale_snapshot(self):
        self.mutate("UPDATE assets SET taken_at='2032-12-31' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, revision):
                return self.saved_search_result(words, revision, **opts)

            base = ask('Find photos and videos from 2032', 0)
            self.assertEqual(base['total'], 3)
            ask('When were these photos taken?', 1)
            first = ask('只看最早那天', 2)
            self.assertEqual(first['filters']['media'], ['image'])
            last = ask('What about the latest day?', 3)
            self.assertEqual(last['filters'], {'media': ['image'],
                'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
            self.assertEqual(last['context']['visible_ids'], ['103'])
            fresh = ask('Find photos on September 2, 2032', 4)
            self.assertEqual(fresh['context'], last['context'])
            self.assertEqual(ask('And the earliest day?', 5)['context'], fresh['context'])
            ask('Find photos and videos from 2032', 6)
            ask('只看最早那天的照片', 7)
            self.assertEqual(ask('And the latest day?', 8)['context'], last['context'])
        self.mutate("UPDATE assets SET taken_at='2032-08-22' WHERE id=101")
        response = self.send('那最早那天呢？', 9, **opts)
        self.assertEqual(response.status_code, 409)
        self.assertNotIn('items', response.json())
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_replay_preserves_prior_item_focus_across_reopen(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            first = self.saved_search_result('Find photos of Sample Child in 2032', 0, **opts)
            self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
            self.saved_search_result('When was the first photo taken?', 1, **opts)
            rid = str(uuid.uuid4())
            words = 'What dates do these results cover?'
            answer = self.saved_search_result(words, 2, rid=rid, **opts)
            self.assertEqual(answer, {**first, 'reply': answer['reply']})
            self.assertIn('August 21, 2032 to September 2, 2032', answer['reply'])
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            replay = self.send(words, 2, rid=rid, **opts)
            self.assertEqual(replay.json()['result'], answer)
            self.assertTrue(replay.json()['recovered'])
            self.assertNotIn('_capture_span', replay.text)
            next_item = self.saved_search_result('下一张呢？', 3, **opts)
            self.assertIn('2032年8月21日', next_item['reply'])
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

    def test_capture_period_uses_the_discussed_item_after_reopen_and_preserves_other_filters(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kw):
                return self.saved_search_result(words, n, **options, **kw)

            first = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 0)
            self.assertEqual([item['id'] for item in first['items']], ['101', '103'])
            self.assertIn('August 21', ask('When was the first photo taken?', 1)['reply'])
            self.assertIn('9月2日', ask('第二张呢？', 2)['reply'])
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            self.assertEqual(ask('How many?', 3)['total'], 2)
            rid = str(uuid.uuid4())
            words = 'Show me photos and videos from that week'
            week = ask(words, 4, rid=rid)
            self.assertEqual(week['filters'], {**first['filters'], 'media': ['image', 'video'],
                                               'date': {'from': '2032-08-30', 'to': '2032-09-05'}})
            self.assertEqual([item['id'] for item in week['items']], ['103'])
            replay = self.send(words, 4, rid=rid, **options)
            self.assertTrue(replay.json()['recovered'])
            self.assertEqual(replay.json()['result'], week)
            self.assertNotIn('result_focus', replay.text)
            self.assertEqual(ask('下一周呢？', 5)['filters'], {**week['filters'],
                'date': {'from': '2032-09-06', 'to': '2032-09-12'}})
            self.assertEqual(ask('Go back to the previous search', 6)['context'], week['context'])
            # Two filters changed together. Only a full search return may undo both.
            self.assertEqual(ask('Undo that last filter', 7)['kind'], 'clarification')
            self.assertEqual(ask('回到上一次搜索', 8)['context'], first['context'])
            self.assertEqual(ask('那一周的照片呢？', 9)['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_capture_period_references_need_a_date_question_or_a_full_matching_period(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            for question, follow, expected in (
                    ('When was the first photo taken?', '只看那个月的照片', ('2032-09-01', '2032-09-30')),
                    ('第二张是哪天拍的？', 'What about that month?', ('2032-08-01', '2032-08-31')),
                    ('When was the first photo taken?', '那一周呢？', ('2032-08-30', '2032-09-05')),
                    ('第一张是什么时候拍的？', 'What about the following month?', ('2032-10-01', '2032-10-31')),
                    ('When was the first photo taken?', 'What about the following week?', ('2032-09-06', '2032-09-12')),
                    ('Where was the first photo taken?', 'Show photos from that week', None),
                    ('Why result 1?', '那个月的照片呢？', None),
                    ('Open the first photo', 'That month only', None)):
                with self.subTest(version=version, follow=follow):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result('Find photos of Sample Child in 2032', 0, **opts)
                    self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
                    current = self.saved_search_result(question, 1, **opts)
                    self.assertIn(current['kind'], ('open', 'results'))
                    result = self.saved_search_result(follow, 2, **opts)
                    if expected:
                        self.assertEqual(result['kind'], 'results', result['reply'])
                        self.assertEqual(result['filters'], {**first['filters'],
                            'date': {'from': expected[0], 'to': expected[1]}})
                    else:
                        self.assertEqual((result['kind'], result['context']), ('clarification', first['context']))
        self.assertEqual(self.planner.calls, [])

    def test_capture_period_uses_the_whole_year_only_when_requested(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            photos = self.saved_search_result('Find photos of Sample Child in September 2032', 0, **opts)
            self.assertEqual(photos['total'], 1)
            self.assertIn('September 2', self.saved_search_result('When was it taken?', 1, **opts)['reply'])
            year = self.saved_search_result('那一年的照片呢？', 2, **opts)
            self.assertEqual(year['filters'], {**photos['filters'], 'date': {'from': '2032-01-01', 'to': '2032-12-31'}})
            self.assertEqual([item['id'] for item in year['items']], ['103', '101'])
            self.assertEqual(self.saved_search_result('撤销上一次筛选', 3, **opts)['context'], photos['context'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_period_never_supplies_a_missing_date(self):
        self.mutate("UPDATE assets SET taken_at=NULL WHERE id=101")
        self.install_current_index()
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            item = self.saved_search_result('查找编号101', 0, **opts)
            self.assertIsNone(item['items'][0]['taken_at'])
            self.saved_search_result('When was it taken?', 1, **opts)
            missing = self.saved_search_result('Show me videos from that week', 2, **opts)
            self.assertEqual((missing['kind'], missing['context']), ('clarification', item['context']))
        self.assertEqual(self.planner.calls, [])

    def test_capture_period_rechecks_the_current_search_and_membership(self):
        self.assertEqual(self.send('find photos in 2032').json()['result']['total'], 2)
        self.assertEqual(self.send('When was item 2 taken?', 1).json()['result']['kind'], 'results')
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        changed = self.send('Any videos from that week?', 2)
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotIn('items', changed.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('看看那个月的照片', 2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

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

    def test_adjacent_date_chain_across_counts_reopen_and_match_references(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            with self.subTest(version=version):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                def ask(words, n, **kw):
                    return self.saved_search_result(words, n, **options, **kw)

                first = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 0)
                self.assertEqual([item['id'] for item in first['items']], ['101', '103'])
                for n, (words, snippet) in enumerate((
                        ('When was the first picture taken?', 'August 21, 2032'),
                        ('下一张呢？', '第 2 项的拍摄日期是 2032年9月2日'),
                        ('How about the previous one?', 'Item 1 was taken on August 21, 2032'),
                        ('Then when was the next photo taken?', 'Item 2 was taken on September 2, 2032'),
                        ('How many?', '2 photos'), ('这张为什么匹配？', '第2项的匹配说明'),
                        ('Why did that one match?', 'Match explanation for result 2'),
                        ('那前一项是什么时候拍的？', '第 1 项的拍摄日期是 2032年8月21日'),
                        ('What about the next one?', 'Item 2 was taken on September 2, 2032'),
                ), 1):
                    result = ask(words, n)
                    self.assertEqual(result, {**first, 'reply': result['reply']}, words)
                    self.assertIn(snippet, result['reply'], words)
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)
                self.assertIn('2032年9月2日', ask('这张是几号拍的？', 10)['reply'])
                rid = str(uuid.uuid4())
                opened = ask('Open that one.', 11, rid=rid)
                self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': '103'})
                replay = self.send('Open that one.', 11, rid=rid, **options)
                self.assertTrue(replay.json()['recovered'])
                self.assertIsNone(replay.json()['result']['effect'])
                self.assertNotIn('result_focus', replay.text)
                self.assertEqual(ask('打开上一张', 12)['effect']['asset_id'], '101')
                self.assertEqual(ask('Show me the next one', 13)['effect']['asset_id'], '103')
                self.assertIn('August 21, 2032', ask('When did we take the previous photo?', 14)['reply'])
                only_day = ask('只看那天', 15)
                self.assertEqual(only_day['filters'], {
                    **first['filters'], 'date': {'from': '2032-08-21', 'to': '2032-08-21'}})
                self.assertEqual([item['id'] for item in only_day['items']], ['101'])
        self.assertEqual(self.planner.calls, [])

    def test_adjacent_reference_never_wraps_or_guesses_the_type_or_thread(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            query = '找示例儿童2032年的照片'
            first = ask(query, 0)
            self.assertEqual(first['total'], 2)

            def check(words, n):
                result = ask(words, n)
                self.assertEqual((result['kind'], result['effect'], result['context']),
                                 ('clarification', None, first['context']), words)
                return result['reply']

            check('下一张呢？', 1)
            check('Show me the next one', 2)
            ask('Why result 1?', 3)
            check('What about the next one?', 4)  # no previous date question
            ask('When was item 1 taken?', 5)
            self.assertIn('第一项', check('上一张呢？', 6))
            check('Open it', 7)  # a refusal does not keep the older focus alive
            ask('Why result 2?', 8)
            self.assertIn('last item', check('Open the next photo', 9))
            ask('When was item 1 taken?', 10)
            self.assertIn('different media type', check('Open the next video', 11))
            ask('When was item 1 taken?', 12)
            self.assertIn('类型不同', check('下一段视频呢？', 13))
            ask('When was item 2 taken?', 14)
            self.assertEqual(ask(query, 15)['context'], first['context'])
            check('Why did that one match?', 16)
            check('When was the previous one taken?', 17)
            ask('When was item 1 taken?', 18)
            other = {**options, 'thread': self.new_thread()}
            self.saved_search_result(query, 0, **other)
            missing = self.saved_search_result('打开下一张照片', 1, **other)
            self.assertEqual((missing['kind'], missing['effect']), ('clarification', None))
        self.assertEqual(self.planner.calls, [])

    def test_all_media_search_uses_dates_and_keeps_context_on_short_replies(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.install_current_index()
        for version in ('2', '3'):
            for start, follow in (
                    ('Show me all the photos of Sample Child from September 2032',
                     '那个月的全部视频呢？'),
                    ('找出示例儿童2032年9月的所有照片', 'Show all videos from the same month')):
                with self.subTest(version=version, words=start):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    photos = self.saved_search_result(start, 0, **opts)
                    self.assertEqual(photos['kind'], 'results', photos['reply'])
                    self.assertEqual(photos['filters'], {'media': ['image'],
                        'people': {'ids': ['301'], 'match': 'any'},
                        'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                    self.assertEqual([i['id'] for i in photos['items']], ['103', '101'])
                    videos = self.saved_search_result(follow, 1, **opts)
                    self.assertEqual(videos['filters'], {**photos['filters'], 'media': ['video']})
                    self.assertEqual(videos['kind'], 'results')
                    self.assertIsNone(videos['effect'])
                    again = self.saved_search_result('All photos', 2, **opts)
                    self.assertEqual(again['items'], photos['items'])
                    self.assertEqual(again['filters'], photos['filters'])
                    fresh = self.saved_search_result('2032年所有照片和视频', 3, **opts)
                    self.assertEqual(fresh['filters'], {'media': ['image', 'video'],
                        'date': {'from': '2032-01-01', 'to': '2032-12-31'}})
                    self.assertEqual({item['id'] for item in fresh['items']}, {'101', '102', '103'})
        self.assertEqual(self.planner.calls, [])

    def test_joint_photo_video_search_then_filter_and_return_to_both(self):
        self.mutate("UPDATE assets SET taken_at='2032-08-28' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            for words in ('Find photos and videos from 2032', '帮我找2032年的照片和视频',
                          '找2032年拍的照片和视频', 'Show me videos and pictures from 2032'):
                with self.subTest(version=version, words=words):
                    options = {'thread': self.new_thread(),
                               'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result(words, 0, **options)
                    self.assertEqual(first['kind'], 'results', first['reply'])
                    self.assertEqual(first['filters'], {'media': ['image', 'video'],
                        'date': {'from': '2032-01-01', 'to': '2032-12-31'}})
                    self.assertEqual([item['id'] for item in first['items']], ['103', '102', '101'])
                    narrow = self.saved_search_result('只看视频', 1, **options)
                    self.assertEqual(narrow['filters'], {**first['filters'], 'media': ['video']})
                    self.assertEqual([item['id'] for item in narrow['items']], ['102'])
                    both = self.saved_search_result('Show both photos and videos', 2, **options)
                    self.assertEqual(both['filters'], first['filters'])
                    self.assertEqual(both['items'], first['items'])
        self.assertEqual(self.planner.calls, [])

    def test_adjacent_question_does_not_skip_a_video_between_two_photos(self):
        self.mutate("UPDATE assets SET taken_at='2032-08-28' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            ask('Find photos from 2032', 0)
            original = ask('Show both photos and videos', 1)
            self.assertEqual([item['kind'] for item in original['items']], ['image', 'video', 'image'])
            ask('When was item 1 taken?', 2)
            skipped = ask('下一张呢？', 3)
            self.assertEqual((skipped['kind'], skipped['effect']), ('clarification', None))
            self.assertIn('第 2 项', skipped['reply'])
            ask('为什么是第一张？', 4)
            self.assertIn('different media type', ask('Show me the next photo', 5)['reply'])
            ask('When was item 1 taken?', 6)
            self.assertIn('August 28, 2032', ask('When was the next video taken?', 7)['reply'])
            self.assertIn('第2项的匹配说明', ask('这段视频为什么匹配？', 8)['reply'])
            self.assertEqual(ask('Show me the next photo', 9)['effect']['asset_id'], '101')
            self.assertEqual(ask('打开上一段视频', 10)['effect']['asset_id'], '102')
        self.assertEqual(self.planner.calls, [])

    def test_adjacent_chain_expires_when_its_anchor_leaves_the_recall_window(self):
        self.month_correction_fixture()
        options = {'thread': self.thread, 'headers': self.headers}
        self.saved_search_result('找示例儿童2032年的照片', 0, **options)
        self.saved_search_result('When was item 1 taken?', 1, **options)
        self.saved_search_result('下一张呢？', 2, **options)
        for n in range(3, 22):
            self.saved_search_result('How many?', n, **options)
        lost = self.saved_search_result('Open that one', 22, **options)
        self.assertEqual((lost['kind'], lost['effect']), ('clarification', None))
        self.assertEqual(self.planner.calls, [])

    def test_adjacent_references_require_the_original_order_and_membership(self):
        self.month_correction_fixture()
        self.send('找示例儿童2032年的照片')
        self.assertEqual(self.send('When was item 1 taken?', 1).json()['result']['kind'], 'results')
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        for words in ('下一张呢？', 'Open the next one', 'Why did that one match?', 'Where was it taken?'):
            stale = self.send(words, 2)
            self.assertEqual(stale.status_code, 409, stale.text)
            self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        self.assertIn(self.send('打开下一张', 2).status_code, (401, 403))
        denied = self.send('这张照片是在哪儿拍的？', 2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('示例地区', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_numbered_result_presents_each_fresh_read_without_an_extra_library_scan(self):
        from unittest.mock import patch
        from app.access.assistant_search import SearchRuntime
        original = SearchRuntime.call
        reads = []

        def observe(runtime, operation, *args, **kwargs):
            reads.append(operation)
            return original(runtime, operation, *args, **kwargs)

        with patch.object(SearchRuntime, 'call', observe):
            for version in ('2', '3'):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                for n, (words, expected) in enumerate((
                        ('查找编号101', ['facets', 'assistant_asset', 'assistant_asset']),
                        ('When was it taken?', ['assistant_asset', 'assistant_asset']),
                        ('这张照片在哪里拍的？', ['search_with_region', 'assistant_asset']),
                        ('Open that one', ['assistant_asset', 'assistant_asset']))):
                    reads.clear()
                    answer = self.saved_search_result(words, n, **options)
                    self.assertEqual(reads, expected)
                    self.assertEqual(answer['interpretation'], {'date_basis': 'capture', 'perspective': None,
                        'people': [], 'tags': [], 'locations': []})
                    self.assertEqual(answer['context']['visible_ids'], ['101'])
                    self.assertEqual(answer['kind'], 'open' if n == 3 else 'results')
        self.assertEqual(self.planner.calls, [])

    def test_single_match_is_concise_and_keeps_the_people_notice_and_open_command(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            for words, opening, phrase, notice in (
                    ('找2032年9月的视频', '找到 1 段视频，记录日期为 2032年9月14日。', '打开第1项', ''),
                    ('Find videos in September 2032', 'I found 1 video dated September 14, 2032.', 'Open item 1', ''),
                    ('找示例儿童2032年9月的照片', '找到 1 张照片，记录日期为 2032年9月2日。', '打开第1项', '已确认的标注'),
                    ('Find photos of Sample Child in September 2032', 'I found 1 photo dated September 2, 2032.',
                     'Open item 1', 'confirmed assignments only')):
                opts = {'thread': self.new_thread(),
                        'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                only = self.saved_search_result(words, 0, **opts)
                self.assertTrue(only['reply'].startswith(opening), only['reply'])
                self.assertIn(phrase, only['reply'])
                if notice:
                    self.assertIn(notice, only['reply'])
                self.assertNotRegex(only['reply'], r'示例儿童|Sample Child|列表前1项|Result 1 is|Example day')
                self.assertIsNone(only['effect'])
                opened = self.saved_search_result(phrase, 1, **opts)
                self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': only['items'][0]['id']})
        self.assertEqual(self.planner.calls, [])

    def test_compared_video_can_be_discussed_then_opened_only_on_request(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14', duration_sec=72.7 WHERE id=102")
        self.mutate("UPDATE assets SET mime='video/mp4', duration_sec=3601.2 WHERE id=103")
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            initial = ask('Show videos from 2032', 0)
            for revision, (words, expected) in enumerate((
                    ('Which clip is the longest?', 'item 1'),
                    ('When was it recorded?', 'September 2, 2032'),
                    ('那下一段呢？', '2032年9月14日'),
                    ('Which clip is longest?', 'item 1'),
                    ('Where was it filmed?', 'Example region'),
                    ('哪一段最短？', '第 2 项'),
                    ('Why did that one match?', 'result 2'),
                    ('Which video is longest?', 'item 1'),
                    ('那最短的呢？', '第 2 项'),
                    ('How many videos?', '2 videos'),
                    ('它有多长？', '第 2 项的视频长约 1 分钟 13 秒')), 1):
                result = ask(words, revision)
                self.assertIn(expected, result['reply'], words)
                self.assertEqual(result, {**initial, 'reply': result['reply']})
            self.assertEqual(ask('打开它', 12)['effect'], {'type': 'open_asset', 'asset_id': '102'})
            ask('最长的视频是哪一段？', 13)
            self.assertEqual(ask('Open it', 14)['effect'], {'type': 'open_asset', 'asset_id': '103'})
            ask('Which video is shortest?', 15)
            self.assertEqual(ask('Open the previous clip', 16)['effect'], {'type': 'open_asset', 'asset_id': '103'})
            ask('Which video is longest?', 17)
            self.assertIn('2032年9月2日', ask('它是什么时候拍的？', 18)['reply'])
            self.assertEqual(ask('Open it', 19)['effect'], {'type': 'open_asset', 'asset_id': '103'})
        self.assertEqual(self.planner.calls, [])

    def test_compared_clip_refuses_ties_gaps_stale_results_and_wrong_media(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        self.mutate("UPDATE assets SET taken_at='2032-09-14', duration_sec=72.7 WHERE id=102")
        for length, expected in (('72.7', '2 videos are tied'), ('NULL', 'no recorded length'),
                                 ('14', 'different media type')):
            self.mutate(f"UPDATE assets SET mime='video/mp4', duration_sec={length} WHERE id=103")
            self.install_current_index()
            opts = dict(thread=self.new_thread(), headers=self.headers)
            self.saved_search_result('Show videos from 2032', 0, **opts)
            self.saved_search_result('How long is the second video?', 1, **opts)
            self.saved_search_result('Which video is longest?', 2, **opts)
            words = 'Open that photo' if length == '14' else 'Open it'
            refused = self.saved_search_result(words, 3, **opts)
            self.assertIsNone(refused['effect'])
            self.assertEqual(refused['kind'], 'clarification' if length == '14' else 'results')
            self.assertIn(expected, refused['reply'])
        self.saved_search_result('Which video is longest?', 4, **opts)
        self.now[0] += PENDING_TTL_SECONDS + 1
        self.assertIsNone(self.saved_search_result('Open it', 5, **opts)['effect'])
        self.saved_search_result('Which video is shortest?', 6, **opts)
        self.mutate('UPDATE assets SET duration_sec=900 WHERE id=103')
        self.assertEqual(self.send('Open it', 7, **opts).status_code, 409)
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        self.assertIn(self.send('打开它', 7, **opts).status_code, (401, 403))
        self.assertEqual(self.planner.calls, [])

    def test_discussed_video_length_keeps_position_topic_and_visible_results(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14', duration_sec=72.7 WHERE id=102")
        self.mutate("UPDATE assets SET mime='video/mp4', duration_sec=3601.2 WHERE id=103")
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kwargs):
                return self.saved_search_result(words, n, **options, **kwargs)

            self.assertIsNone(ask('How long is that video?', 0)['context'])
            initial = ask('Show videos from 2032', 1)
            self.assertEqual([i['id'] for i in initial['items']], ['103', '102'])
            self.assertEqual(ask('How long is it?', 2)['kind'], 'clarification')
            for n, (words, expected) in enumerate((
                    ('小贾，第一段视频多长？', '第 1 项的视频长约 1 小时 1 秒'),
                    ('And the second one?', 'Item 2 is about 1 minute 13 seconds long'),
                    ('How many?', '2 videos'),
                    ('上一段呢？', '第 1 项的视频长约 1 小时 1 秒'),
                    ('When was it taken?', 'September 2, 2032'),
                    ('下一段呢？', '2032年9月14日'),
                    ('How long does it last?', 'Item 2 is about 1 minute 13 seconds long'),
                    ('How about the previous clip?', 'Item 1 is about 1 hour 1 second long'),
                    ('它有多久？', '第 1 项的视频长约 1 小时 1 秒'),
                    ('Where was it filmed?', 'Example region'),
                    ('How long is that one?', 'Item 1 is about 1 hour 1 second long')), 3):
                if n == 6:
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                answer = ask(words, n)
                self.assertEqual(answer, {**initial, 'reply': answer['reply']}, words)
                self.assertIn(expected, answer['reply'], words)
            rid = str(uuid.uuid4())
            answer = ask('第二项视频多长？', 14, rid=rid)
            retry = self.send('第二项视频多长？', 14, rid=rid, **options).json()
            self.assertTrue(retry['recovered'])
            self.assertEqual(retry['result'], answer)
            self.assertIn('本页最后一项', ask('下一段呢？', 15)['reply'])
            self.assertEqual(ask('上一段呢？', 16)['kind'], 'clarification')
            ask('How long is the first video?', 17)
            self.assertEqual(ask('Open it', 18)['effect']['asset_id'], '103')
        ask('Show videos from 2032', 19)
        ask('How long is the first video?', 20)
        for n in range(21, 41):
            self.assertEqual(ask('How many?', n)['total'], 2)
        expired = ask('下一段呢？', 41)
        self.assertEqual((expired['kind'], expired['effect']), ('clarification', None))
        self.assertNotIn('秒', expired['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_duration_only_describes_a_rechecked_video_without_skipping_photos(self):
        self.mutate("UPDATE assets SET duration_sec=321 WHERE id=103")
        self.mutate("UPDATE assets SET duration_sec=-99, taken_at='2032-09-14' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            first = ask('Show photos and videos from 2032', 0)
            ids = [i['id'] for i in first['items']]
            self.assertEqual(set(ids), {'101', '102', '103'})
            video, photo = ids.index('102') + 1, ids.index('103') + 1
            self.assertIsNone(first['items'][video-1]['duration_sec'])
            wrong = ask(f'How long is item {photo}?', 1)
            self.assertEqual((wrong['kind'], wrong['effect']), ('clarification', None))
            self.assertNotIn('minute', wrong['reply'])
            unknown = ask(f'How long is item {video}?', 2)
            self.assertEqual(unknown, {**first, 'reply': f'Item {video} has no recorded video length.'})
            adjacent = ask('下一段呢？' if video < 3 else '上一段呢？', 3)
            self.assertEqual(adjacent['kind'], 'clarification')
            self.assertNotIn('拍摄日期', adjacent['reply'])
            self.assertEqual(ask('查找编号102', 4)['total'], 1)
            self.assertIn('没有记录时长', ask('这段视频多长？', 5)['reply'])
            self.assertIn('September 14, 2032', ask('When was that filmed?', 6)['reply'])
        self.mutate("UPDATE assets SET duration_sec=16 WHERE id=102")
        stale = self.send('How long is it?', 7, **options)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('时长呢？', 7, **options)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('秒', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_capture_place_uses_only_the_rechecked_item_and_preserves_order(self):
        self.month_correction_fixture()
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kw):
                return self.saved_search_result(words, n, **options, **kw)

            first = ask('Find photos of Sample Child in 2032 containing "Example day"', 0)
            self.assertEqual([item['id'] for item in first['items']], ['101', '103'])
            self.assertNotIn('Example region', str(first))
            self.assertEqual(ask('Where was it taken?', 1)['kind'], 'clarification')
            self.assertIn('第 1 项', ask('第一张是哪一天拍的？', 2)['reply'])
            rid = str(uuid.uuid4())
            place = ask('Where was that taken?', 3, rid=rid)
            self.assertEqual(place, {**first, 'reply': 'Item 1 matches the reviewed region “Example region / 示例地区”.'})
            replay = self.send('Where was that taken?', 3, rid=rid, **options)
            self.assertTrue(replay.json()['recovered'])
            self.assertEqual(replay.json()['result'], place)
            self.assertNotIn('_reviewed_region', replay.text)
            self.assertIn('第 2 项匹配的已审核地区', ask('下一张照片是在哪拍的？', 4)['reply'])
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                self.store.path, clock=self.store.clock)
            self.assertIn('Item 2 was taken on September 2', ask('When was it taken?', 5)['reply'])
            self.assertIn('第 2 项匹配的已审核地区', ask('这张照片是在哪儿拍的？', 6)['reply'])
            self.assertEqual(ask('Open that one', 7)['effect']['asset_id'], '103')
            wrong_type = ask('Where was the second video filmed?', 8)
            self.assertEqual(wrong_type['kind'], 'clarification')
            self.assertNotIn('Example region', str(wrong_type))
            single = ask('查找编号101', 9)
            self.assertEqual(single['context']['visible_ids'], ['101'])
            self.assertIn('示例地区', ask('这是在哪里拍的？', 10)['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_topic_and_item_move_independently_without_carrying_a_label(self):
        from app.access.discovery import ReviewedPlace
        self.month_correction_fixture()
        with self.connection() as db:
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        self.install(replace(index,
            places=(*index.places, ReviewedPlace('family-a', '602', 'Sample lake / 示例湖')),
            regions=(('101', '601'), ('103', '602'))))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kw):
                return self.saved_search_result(words, n, **options, **kw)

            query = 'Find photos of Sample Child in 2032 containing "Example day"'
            first = ask(query, 0)
            self.assertEqual([item['id'] for item in first['items']], ['101', '103'])
            for n, (words, snippet) in enumerate((
                    ('Where was the first photo taken?', 'Example region'),
                    ('下一张呢？', '第 2 项匹配的已审核地区是“Sample lake'),
                    ('How about the previous one?', 'Example region'),
                    ('第二张呢？', 'Sample lake'),
                    ('How many?', '2 photos'),
                    ('上一张呢？', 'Example region'),
                    ('When did I take that photo?', 'August 21, 2032'),
                    ('下一张呢？', '2032年9月2日'),
                    ('这张照片是在哪儿拍的？', '示例湖'),
                    ('And the first one?', 'Example region'),
                    ('What about the next one?', 'Sample lake'),
            ), 1):
                if n == 6:
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                answer = ask(words, n)
                self.assertEqual(answer, {**first, 'reply': answer['reply']}, words)
                self.assertIn(snippet, answer['reply'], words)
            self.assertIn('last item', ask('What about the next one?', 12)['reply'])
            self.assertEqual(ask('上一张呢？', 13)['kind'], 'clarification')
            self.assertIn('Example region', ask('Where was item 1 taken?', 14)['reply'])
            wrong = ask('What about the next video?', 15)
            self.assertEqual(wrong['kind'], 'clarification')
            self.assertIn('Where was item 2 taken?', wrong['reply'])
            self.assertNotIn('Sample lake', str(wrong))
            ask('Where was item 1 taken?', 16)
            self.assertEqual(ask(query, 17)['context'], first['context'])
            self.assertEqual(ask('下一张呢？', 18)['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_place_topic_expires_even_if_the_numbered_followup_is_still_recent(self):
        self.month_correction_fixture()
        self.send('找示例儿童2032年的照片')
        self.send('第一张是在哪儿拍的？', 1)
        self.assertIn('第 2 项匹配的已审核地区', self.send('第二张呢？', 2).json()['result']['reply'])
        for n in range(3, 22):
            self.assertEqual(self.send('How many?', n).json()['result']['total'], 2)
        lost = self.send('What about the previous one?', 22).json()['result']
        self.assertEqual((lost['kind'], lost['effect']), ('clarification', None))
        self.assertNotIn('Example region', lost['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_from_there_rechecks_discussed_region_and_keeps_people_date_and_quotes(self):
        from app.access.discovery import ReviewedPlace
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=102")
        self.month_correction_fixture()
        with self.connection() as db:
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        self.install(replace(index,
            places=(*index.places, ReviewedPlace('family-a', '602', 'Sample lake / 示例湖')),
            regions=(('101', '601'), ('103', '602'), ('102', '602'))))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n, **kwargs):
                return self.saved_search_result(words, n, **options, **kwargs)

            self.assertEqual(ask('Show me photos from there', 0)['kind'], 'clarification')
            first = ask('Find photos from 2032', 1)
            self.assertEqual([i['id'] for i in first['items']], ['103', '101'])
            no_place = ask('看看那里拍的视频', 2)
            self.assertEqual((no_place['kind'], no_place['context']), ('clarification', first['context']))
            self.assertIn('Example region', ask('Where was the second photo taken?', 3)['reply'])
            self.assertIn('示例湖', ask('上一张呢？', 4)['reply'])
            self.assertEqual(ask('How many?', 5)['total'], 2)
            self.app.state.assistant_workspace_store = AssistantWorkspaceStore(self.store.path, clock=self.store.clock)
            rid = str(uuid.uuid4())
            videos = ask('Any videos from there?', 6, rid=rid)
            self.assertEqual(videos['filters'], {**first['filters'], 'locations': ['602'], 'media': ['video']})
            self.assertEqual(videos['reply'], 'I found 1 video from that region, dated September 7, 2032.')
            self.assertEqual([i['id'] for i in videos['items']], ['102'])
            self.assertEqual(videos['interpretation']['locations'], [{'id': '602', 'label': 'Sample lake / 示例湖'}])
            retry = self.send('Any videos from there?', 6, rid=rid, **options)
            self.assertEqual(retry.json()['result'], videos)
            self.assertTrue(retry.json()['recovered'])
            self.assertNotIn('_reviewed_region', retry.text)
            both = ask('看看在同一个地方拍的照片和视频', 7)
            self.assertEqual(both['filters'], {**videos['filters'], 'media': ['image', 'video']})
            self.assertEqual([i['id'] for i in both['items']], ['103', '102'])
            self.assertEqual(ask('回到上一次搜索', 8)['context'], videos['context'])
            original = ask('Find photos of Sample Child in 2032 containing "Example day"', 9)
            self.assertEqual([i['id'] for i in original['items']], ['101', '103'])
            self.assertIn('示例湖', ask('第二张是在哪拍的？', 10)['reply'])
            # The matching video lacks the reviewed person and caption evidence.
            empty = ask('只看那个地方的视频', 11)
            self.assertEqual((empty['kind'], empty['total'], empty['items']), ('results', 0, []))
            self.assertEqual(empty['filters'], {**original['filters'], 'locations': ['602'], 'media': ['video']})
            photos = ask('那里还有哪些照片？', 12)
            self.assertEqual(photos['filters'], {**original['filters'], 'locations': ['602']})
            self.assertEqual([i['id'] for i in photos['items']], ['103'])
            self.assertIn('在那个地区找到 1 张照片', photos['reply'])
            self.assertIn('已确认的标注', photos['reply'])
            for secret in ('Sample lake', 'Example day', 'Sample Child', '602'):
                self.assertNotIn(secret, photos['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_from_there_singleton_uses_no_date_hints_and_preserves_speech_preferences(self):
        self.mutate('UPDATE assets SET taken_at=NULL WHERE id=101')
        with self.connection() as db:
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        self.install(replace(index, regions=(('101', '601'),)))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        options = {'thread': self.thread, 'headers': self.headers}

        def ask(words, n):
            return self.saved_search_result(words, n, **options)

        ask('查找编号101', 0)
        self.assertIn('示例地区', ask('这张是在哪拍的？', 1)['reply'])
        match = ask('Show me pictures from there', 2)
        self.assertEqual(match['reply'], 'I found 1 photo from that region. No date was recorded.')
        self.assertEqual(match['filters'], {'locations': ['601'], 'media': ['image']})
        self.assertEqual(ask('那里的照片', 3)['reply'], '在那个地区找到 1 张照片，没有记录日期。')
        self.store.update_preferences('one', 0, {'reply_length': 'brief', 'locale': 'en'})
        self.assertEqual(ask('那里的照片', 4)['reply'], 'Found 1 photo.')
        self.store.update_preferences('one', 1, {'reply_length': 'standard'})
        self.assertIn('date not recorded', ask('Any photos from there?', 5)['reply'])
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('Show me videos from there', 6)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('Example region', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_same_place_year_earlier_keeps_the_private_search_scope(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2031-09-07' WHERE id IN (102, 103, 201)")
        self.mutate("UPDATE captions SET text=text || ' Example day' WHERE id IN (1, 2)")
        self.install_current_index()
        for version in ('2', '3'):
            for date, followup, bounds, start_id, shifted_id in (
                    ('in September 2032', 'Show me photos from the same place a year earlier',
                     ('2031-09-01', '2031-09-30'), '101', '103'),
                    ('in September 2032', 'Any photos from a year earlier at the same place?',
                     ('2031-09-01', '2031-09-30'), '101', '103'),
                    ('in September 2032', '同一个地方，早一年的呢？',
                     ('2031-09-01', '2031-09-30'), '101', '103'),
                    ('on September 7, 2032', '往前一年，同一个地方的照片呢？',
                     ('2031-09-07', '2031-09-07'), '101', '103'),
                    ('in 2032', 'What about the same place one year earlier?',
                     ('2031-01-01', '2031-12-31'), '101', '103'),
                    ('from 2032-09-06 to 2033-01-15', '往前一年，同一个地方呢？',
                     ('2031-09-06', '2032-01-15'), '101', '103'),
                    ('in September 2031', '去年同期在同一个地方拍的照片呢？',
                     ('2032-09-01', '2032-09-30'), '103', '101'),
                    ('in September 2031', 'Any photos from the same place, same period last year?',
                     ('2032-09-01', '2032-09-30'), '103', '101')):
                with self.subTest(version=version, date=date, followup=followup):
                    options = {'thread': self.new_thread(),
                               'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    initial = self.saved_search_result(
                        f'Find photos of Sample Child {date} in Example region containing "Example day"',
                        0, **options)
                    self.assertEqual([item['id'] for item in initial['items']], [start_id])
                    result = self.saved_search_result(followup, 1, **options)
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters'], {**initial['filters'],
                                                         'date': {'from': bounds[0], 'to': bounds[1]}})
                    self.assertEqual([item['id'] for item in result['items']], [shifted_id])
                    self.assertIsNone(result['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_year_earlier_clarifies_without_a_unique_place_or_valid_date(self):
        from app.access.discovery import ReviewedPlace
        lake = ReviewedPlace('family-a', '602', 'Sample lake / 示例湖')
        self.install(replace(self.index, places=(*self.index.places, lake),
                             regions=(*self.index.regions, ('102', '602'))))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        command = 'Show me photos from the same place a year earlier'
        for initial, followup, message in (
                (None, command, 'region'),
                ('Find photos in Example region', command, 'date'),
                ('Find photos in 2032', command, 'region'),
                ('Find photos in Example region, in Sample lake in 2032', command, 'region'),
                ('Find photos on February 29, 2032 in Example region', command, 'does not occur'),
                ('Find photos in 2032 in Example region', 'Show earlier photos at the same place', 'How far back'),
                ('Find photos in 2032 in Example region', '同一地点，早一点呢？', '想往前多久'),
                ('Find photos from 2032 to 2033 in Example region',
                 '去年同期在同一个地方拍的照片呢？', '同一年'),
                ('Find photos in 2032 in Example region',
                 command + ' and share them', 'separately'),
                ('Find photos in 2032 in Example region',
                 command + '\nOpen the first item', 'separately'),
                ('Find photos in 2032 in Example region',
                 '往前一年，同一个地方的照片呢？另外还要视频', '分别')):
            with self.subTest(initial=initial, followup=followup):
                options = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result(initial, 0, **options) if initial else None
                if first:
                    self.assertEqual(first['kind'], 'results', first)
                    if 'Sample lake' in initial:
                        self.assertCountEqual(first['filters']['locations'], ['601', '602'])
                result = self.saved_search_result(followup, int(first is not None), **options)
                self.assertEqual((result['kind'], result['context'], result['effect']),
                                 ('clarification', first['context'] if first else None, None))
                self.assertIn(message, result['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_whole_month_handles_both_sides_of_leap_year(self):
        self.mutate("UPDATE assets SET taken_at='2032-02-29' WHERE id=101")
        self.install_current_index()
        opts = {'thread': self.new_thread(), 'headers': self.headers}
        current = self.saved_search_result('Find photos in February 2033 in Example region', 0, **opts)
        self.assertEqual(current['total'], 0)
        leap = self.saved_search_result('Same place, a year earlier?', 1, **opts)
        self.assertEqual(leap['filters']['date'], {'from': '2032-02-01', 'to': '2032-02-29'})
        self.assertEqual([i['id'] for i in leap['items']], ['101'])
        ordinary = self.saved_search_result('同一个地方，往前一年呢？', 2, **opts)
        self.assertEqual(ordinary['filters']['date'], {'from': '2031-02-01', 'to': '2031-02-28'})
        self.assertEqual(ordinary['total'], 0)

    def test_earlier_at_same_place_accepts_a_short_answer_after_reopen(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2031-09-13',mime='video/mp4' WHERE id=103")
        self.install_current_index()
        for version in ('2', '3'):
            for question, answer in (('Show me earlier videos at the same place', '往前一年'),
                                     ('同一个地方早一点的视频呢？', 'A year earlier.')):
                with self.subTest(version=version, question=question):
                    opts = {'thread': self.new_thread(), 'headers': {
                        **self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result('Find photos of Sample Child in September 2032', 0, **opts)
                    where = self.saved_search_result('Where was the first photo taken?', 1, **opts)
                    self.assertIn('Example region', where['reply'])
                    prompt = self.saved_search_result(question, 2, **opts)
                    self.assertEqual((prompt['kind'], prompt['context']), ('clarification', first['context']))
                    self.assertRegex(prompt['reply'], 'How far back|想往前多久')
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    rid = str(uuid.uuid4())
                    final = self.saved_search_result(answer, 3, rid=rid, **opts)
                    self.assertEqual(final['kind'], 'results', final['reply'])
                    self.assertEqual(final['filters'], {**first['filters'], 'media': ['video'],
                        'locations': ['601'], 'date': {'from': '2031-09-01', 'to': '2031-09-30'}})
                    self.assertEqual([item['id'] for item in final['items']], ['103'])
                    self.assertIsNone(final['effect'])
                    self.assertEqual(self.saved_search_result(answer, 3, rid=rid, **opts)['context'], final['context'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_split_month_asks_for_the_year_and_keeps_person_place_and_media(self):
        self.mutate("UPDATE assets SET taken_at='2026-01-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2025-11-13',mime='video/mp4' WHERE id=103")
        self.install_current_index()
        for version in ('2', '3'):
            for month, year in (('November', '2025年'), ('十一月', '2025')):
                with self.subTest(version=version, month=month):
                    opts = {'thread': self.new_thread(), 'headers': {
                        **self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result('Find photos of Sample Child in January 2026', 0, **opts)
                    where = self.saved_search_result('Where was the first photo taken?', 1, **opts)
                    self.assertIn('Example region', where['reply'])
                    earlier = self.saved_search_result('Show me earlier videos at the same place', 2, **opts)
                    self.assertRegex(earlier['reply'], 'How far back')
                    fragment = self.saved_search_result(month, 3, **opts)
                    self.assertEqual((fragment['kind'], fragment['context'], fragment['items'], fragment['effect']),
                                     ('clarification', first['context'], first['items'], None), fragment['reply'])
                    self.assertRegex(fragment['reply'], 'Which year do you mean for November|哪一年的11月')
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    rid = str(uuid.uuid4())
                    final = self.saved_search_result(year, 4, rid=rid, **opts)
                    self.assertEqual(final['kind'], 'results', final['reply'])
                    self.assertEqual(final['filters'], {**first['filters'], 'media': ['video'],
                        'locations': ['601'], 'date': {'from': '2025-11-01', 'to': '2025-11-30'}})
                    self.assertEqual([item['id'] for item in final['items']], ['103'])
                    self.assertIsNone(final['effect'])
                    self.assertEqual(self.saved_search_result(year, 4, rid=rid, **opts), final)
        self.assertEqual(self.planner.calls, [])

    def test_same_place_split_calendar_accepts_either_order_and_never_infers_the_selected_year(self):
        self.mutate("UPDATE assets SET taken_at='2025-12-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2025-11-13',mime='video/mp4' WHERE id=103")
        self.install_current_index()
        for version in ('2', '3'):
            for answers, question in (
                    (('November', '2025年'), 'Which year do you mean for November?'),
                    (('十一月份的', '二零二五年的。'), '你指的是哪一年的11月？'),
                    (('November, please.', '我指的是2025年吧。'), 'Which year do you mean for November?'),
                    (('2025', '十一月'), 'Which month in 2025?'),
                    (('2025年', 'November'), '你指的是 2025 年的哪个月？'),
                    (('2025年的', 'In November, please.'), '你指的是 2025 年的哪个月？'),
                    (('November of 2025',), None),
                    (('November 2025',), None)):
                with self.subTest(version=version, answers=answers):
                    opts = {'thread': self.new_thread(), 'headers': {
                        **self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result(
                        'Find photos of Sample Child in Example region in December 2025', 0, **opts)
                    self.saved_search_result('Show me earlier videos at the same place', 1, **opts)
                    if question:
                        partial = self.saved_search_result(answers[0], 2, **opts)
                        self.assertEqual((partial['reply'], partial['context'], partial['effect']),
                                         (question, first['context'], None))
                    finished = self.saved_search_result(answers[-1], 1 + len(answers), **opts)
                    self.assertEqual(finished['kind'], 'results', finished['reply'])
                    self.assertEqual(finished['filters'], {**first['filters'], 'media': ['video'],
                        'date': {'from': '2025-11-01', 'to': '2025-11-30'}})
                    self.assertEqual([item['id'] for item in finished['items']], ['103'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_split_calendar_keeps_original_expiry_and_stops_on_interruption(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        for scenario in ('expired', 'cancelled', 'failed', 'side_question', 'other_thread', 'changed', 'revoked'):
            with self.subTest(scenario=scenario):
                self.now[0] = NOW
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result('Find photos in Example region in 2032', 0, **opts)
                self.saved_search_result('Show me earlier videos at the same place', 1, **opts)
                self.now[0] += PENDING_TTL_SECONDS - 1
                partial = self.saved_search_result('November', 2, **opts)
                self.assertEqual((partial['kind'], partial['context']), ('clarification', first['context']))
                revision = 3
                if scenario in ('changed', 'revoked'):
                    if scenario == 'changed':
                        sql = "UPDATE access_stories SET revision=? WHERE id='note-101'"
                        original, modified, status = 1, 2, 409
                    else:
                        sql = "UPDATE access_memberships SET status=? WHERE account_id='one'"
                        original, modified, status = 'approved', 'revoked', 401
                    self.mutate(sql, (modified,))
                    try:
                        refused = self.send('2025', revision, **opts)
                        self.assertEqual(refused.status_code, status, refused.text)
                        self.assertNotIn('items', refused.text)
                    finally:
                        self.mutate(sql, (original,))
                    continue
                if scenario == 'expired':
                    self.now[0] += 2
                elif scenario in ('cancelled', 'failed'):
                    thread, rid = opts['thread'], str(uuid.uuid4())
                    attempt = self.store.begin_turn('one', 'family-a', thread, rid, revision, 'Find photos')
                    if scenario == 'cancelled':
                        self.assertTrue(self.store.discard_turn('one', 'family-a', thread, rid, revision))
                    else:
                        self.store.fail_turn('one', 'family-a', thread, rid, attempt['lease_id'], 'request_cancelled')
                elif scenario == 'side_question':
                    self.saved_search_result('How many?', revision, **opts)
                    revision += 1
                else:
                    opts['thread'] = self.new_thread()
                    revision = 0
                final = self.saved_search_result('2025', revision, **opts)
                if scenario == 'expired':
                    self.assertIn('expired', final['reply'])
                    self.assertEqual((final['context'], final['items']), (first['context'], first['items']))
                self.assertNotEqual((final['filters'] or {}).get('media'), ['video'])
                self.assertIsNone(final['effect'])

    def test_same_place_split_calendar_cannot_override_date_refusals_or_combine_extra_commands(self):
        for date, answers, reason in (
                ('', ('November 2025',), 'start and end date'),
                ('', ('November', '2025'), 'start and end date'),
                (' in January 2032', ('November', '2032'), 'earlier month'),
                (' in January 2032', ('2025年的', '0月'), '1 到 12'),
                (' in January 2032', ('2025', 'November of 2026'), 'place, year and month'),
                (' in January 2032', ('November', 'October 2031'), 'place, year and month'),
                (' in January 2032', ('November', '2031 and open the first result'), None)):
            with self.subTest(date=date, answers=answers):
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result(f'Find photos in Example region{date}', 0, **opts)
                self.saved_search_result('Show me earlier videos at the same place', 1, **opts)
                for revision, answer in enumerate(answers, 2):
                    held = self.saved_search_result(answer, revision, **opts)
                    self.assertIsNone(held['effect'])
                    self.assertNotEqual((held['filters'] or {}).get('media'), ['video'])
                if reason:
                    self.assertEqual((held['kind'], held['context'], held['items']),
                                     ('clarification', first['context'], first['items']))
                    self.assertIn(reason, held['reply'])

    def test_same_place_split_calendar_guards_each_operand_as_a_separate_name(self):
        from app.access.discovery_provider import NamedPlace
        original = 'Show me earlier videos at the same place'
        month, year = 'November', '2025'
        index = self.index
        for alias in (original, month, year):
            with self.subTest(alias=alias):
                collision = NamedPlace('family-a', '602', 'Sample lake', (alias,))
                self.install(replace(index, places=(*index.places, collision)))
                self.app.state.assistant_workspace_store = self.store
                self.app.state.assistant_workspace_healthy = True
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result('Find photos in Example region in 2032', 0, **opts)
                self.saved_search_result(original, 1, **opts)
                partial = self.saved_search_result(month, 2, **opts)
                self.assertEqual((partial['kind'], partial['context']), ('clarification', first['context']))
                self.assertEqual('Which year' in partial['reply'], alias == year)
                blocked = self.saved_search_result(year, 3, **opts)
                self.assertEqual((blocked['kind'], blocked['context'], blocked['items'], blocked['effect']),
                                 ('clarification', first['context'], first['items'], None))
                self.assertNotIn('Sample lake', blocked['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_earlier_at_same_place_calendar_answer_uses_current_year(self):
        self.mutate("UPDATE assets SET taken_at='2034-09-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2032-09-13',mime='video/mp4' WHERE id=103")
        self.install_current_index()
        for answer in ('去年同期', 'Same period last year'):
            with self.subTest(answer=answer):
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result('Find photos in Example region in September 2034', 0, **opts)
                prompt = self.saved_search_result('Show earlier clips at the same place', 1, **opts)
                self.assertIn('How far back', prompt['reply'])
                result = self.saved_search_result(answer, 2, **opts)
                self.assertEqual(result['filters'], {**first['filters'], 'media': ['video'],
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertEqual(self.planner.calls, [])

    def test_earlier_at_same_place_accepts_counted_answers_after_reopen(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=101")
        self.mutate("UPDATE assets SET mime='video/mp4' WHERE id=103")
        for answer, start, end, sample_date in (
                ('两个月前', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('两个月吧', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('往前两个月吧', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('two months, please.', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('two months ago', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('two months before that', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('two months earlier', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('July 2032', '2032-07-01', '2032-07-31', '2032-07-31'),
                ('2024年9月', '2024-09-01', '2024-09-30', '2024-09-30'),
                ('a week earlier', '2032-08-25', '2032-09-23', '2032-08-25'),
                ('a week', '2032-08-25', '2032-09-23', '2032-08-25'),
                ('一周前', '2032-08-25', '2032-09-23', '2032-08-25'),
                ('往前两年', '2030-09-01', '2030-09-30', '2030-09-30')):
            self.mutate('UPDATE assets SET taken_at=? WHERE id IN (103, 201)', (sample_date,))
            self.install_current_index()
            for version in ('2', '3'):
                with self.subTest(version=version, answer=answer):
                    opts = {'thread': self.new_thread(), 'headers': {
                        **self.headers, 'X-PhotoHouse-Search-Version': version}}
                    initial = self.saved_search_result('Find photos of Sample Child in September 2032', 0, **opts)
                    self.saved_search_result('Where was the first photo taken?', 1, **opts)
                    question = ('同一个地方早一点的视频呢？' if answer == '往前两年'
                                else 'Show me earlier videos at the same place')
                    prompt = self.saved_search_result(question, 2, **opts)
                    self.assertEqual((prompt['kind'], prompt['context']), ('clarification', initial['context']))
                    self.assertIn('想往前多久' if answer == '往前两年' else 'How far back', prompt['reply'])
                    self.assertIn('2032 年 9 月' if answer == '往前两年' else 'September 2032', prompt['reply'])
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    result = self.saved_search_result(answer, 3, **opts)
                    self.assertEqual(result['kind'], 'results', result['reply'])
                    self.assertEqual(result['filters'], {**initial['filters'], 'media': ['video'],
                        'locations': ['601'], 'date': {'from': start, 'to': end}})
                    self.assertEqual([item['id'] for item in result['items']], ['103'])
                    self.assertIsNone(result['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_counted_offsets_work_as_direct_bilingual_requests(self):
        self.mutate("UPDATE assets SET mime='video/mp4' WHERE id=103")
        for search, utterance, start, end, sample in (
                ('in April 2032', 'Show me videos from two months earlier at the same place',
                 '2032-02-01', '2032-02-29', '2032-02-29'),
                ('in April 2032', '往前两个月，同一个地方的视频呢？',
                 '2032-02-01', '2032-02-29', '2032-02-29'),
                ('from 2032-01-03 to 2032-01-05', 'Show me videos at the same place a week earlier',
                 '2031-12-27', '2031-12-29', '2031-12-29'),
                ('in February 2034', 'What about the videos at the same place two years earlier?',
                 '2032-02-01', '2032-02-29', '2032-02-29'),
                ('on May 15, 2033', '同一地点往前两年拍的视频呢？',
                 '2031-05-15', '2031-05-15', '2031-05-15')):
            self.mutate('UPDATE assets SET taken_at=? WHERE id=103', (sample,))
            self.install_current_index()
            for version in ('2', '3'):
                with self.subTest(version=version, utterance=utterance):
                    opts = {'thread': self.new_thread(), 'headers': {
                        **self.headers, 'X-PhotoHouse-Search-Version': version}}
                    initial = self.saved_search_result(
                        f'Find videos of Sample Child {search} in Example region', 0, **opts)
                    result = self.saved_search_result(utterance, 1, **opts)
                    self.assertEqual(result['kind'], 'results', result['reply'])
                    self.assertEqual(result['filters'], {**initial['filters'],
                        'date': {'from': start, 'to': end}})
                    self.assertEqual([item['id'] for item in result['items']], ['103'])
                    self.assertIsNone(result['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_counted_offset_refuses_invalid_days_and_compound_requests(self):
        for start, followup, message in (
                ('on January 31, 2032', 'Two months earlier', 'does not occur'),
                ('in September 2032', '13 months earlier', '1 to 12'),
                ('in September 2032', '13 months', '1 to 12'),
                ('in September 2032', 'thirteen months', '1 to 12'),
                ('in September 2032', '十三个月吧', '1 到 12'),
                ('in September 2032', '2032年13月', '月份'),
                ('in September 2032', 'October 2032', 'earlier'),
                ('in September 2032', '两个月并打开第一张', '分别'),
                ('in September 2032', 'Two months and share them', 'separately'),
                ('in September 2032', 'two months and a week earlier', 'separately'),
                ('in September 2032', 'two days and a week earlier', 'separately'),
                ('in September 2032', 'two months earlier\nopen the first result', 'separately'),
                ('in September 2032', '两个月前，再打开第一项', '分别')):
            with self.subTest(followup=followup):
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                initial = self.saved_search_result(f'Find photos {start} in Example region', 0, **opts)
                prompt = self.saved_search_result('Show me earlier videos at the same place', 1, **opts)
                self.assertIn('A week earlier' if 'January' in start else 'Two months earlier', prompt['reply'])
                result = self.saved_search_result(followup, 2, **opts)
                self.assertEqual((result['kind'], result['context'], result['effect']),
                                 ('clarification', initial['context'], None))
                self.assertIn(message, result['reply'])

        for utterance in ('Show me videos two months earlier at the same place and open the first result',
                          '同一个地方两个月前的视频呢？'):
            with self.subTest(utterance=utterance):
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                initial = self.saved_search_result('Find photos in 2032 in Example region', 0, **opts)
                result = self.saved_search_result(utterance, 1, **opts)
                self.assertEqual((result['kind'], result['context'], result['effect']),
                                 ('clarification', initial['context'], None))
                self.assertRegex(result['reply'], 'separately|分别')

        opts = {'thread': self.new_thread(), 'headers': self.headers}
        initial = self.saved_search_result('Find photos in Example region', 0, **opts)
        result = self.saved_search_result('Show me earlier videos at the same place', 1, **opts)
        self.assertIn('start and end date', result['reply'])
        self.assertEqual((result['kind'], result['context']), ('clarification', initial['context']))
        self.assertEqual(self.planner.calls, [])

    def test_counted_ago_uses_the_clock_without_a_same_place_date_question(self):
        for version, answer in (('2', '两个月前'), ('3', '两个月前'), ('3', 'two months ago')):
            with self.subTest(version=version, answer=answer):
                opts = {'thread': self.new_thread(), 'headers': {
                    **self.headers, 'X-PhotoHouse-Search-Version': version}}
                initial = self.saved_search_result('Find photos in Example region in September 2032', 0, **opts)
                result = self.saved_search_result(answer, 1, **opts)
                self.assertEqual((result['kind'], result['filters']), ('results', {**initial['filters'],
                    'date': {'from': '2033-03-01', 'to': '2033-03-31'}}))
        self.assertEqual(self.planner.calls, [])

    def test_earlier_at_same_place_rechecks_short_answer_before_narrowing(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        for scenario in ('expired', 'interrupted', 'changed', 'revoked', 'other_thread'):
            with self.subTest(scenario=scenario):
                self.now[0] = NOW
                opts = {'thread': self.new_thread(), 'headers': self.headers}
                initial = self.saved_search_result('Find photos in Example region in 2032', 0, **opts)
                prompt = self.saved_search_result('Show earlier videos at the same place', 1, **opts)
                self.assertEqual(prompt['kind'], 'clarification')
                answer, revision = '两个月前', 2
                if scenario == 'expired':
                    self.now[0] += PENDING_TTL_SECONDS + 1
                    expired = self.saved_search_result(answer, revision, **opts)
                    self.assertIn('过期', expired['reply'])
                    self.assertEqual(expired['context'], initial['context'])
                elif scenario in ('other_thread', 'interrupted'):
                    if scenario == 'other_thread':
                        opts['thread'] = self.new_thread()
                        revision = 0
                    else:
                        self.saved_search_result('How many?', revision, **opts)
                        revision += 1
                    reply = self.saved_search_result(answer, revision, **opts)
                    self.assertNotEqual((reply['filters'] or {}).get('media'), ['video'])
                else:
                    if scenario == 'changed':
                        sql, before, after, status = "UPDATE access_stories SET revision=? WHERE id='note-101'", 1, 2, 409
                    else:
                        sql, before, after, status = "UPDATE access_memberships SET status=? WHERE account_id='one'", 'approved', 'revoked', 401
                    self.mutate(sql, (after,))
                    try:
                        response = self.send(answer, revision, **opts)
                        self.assertEqual(response.status_code, status, response.text)
                        self.assertNotIn('items', response.text)
                    finally:
                        self.mutate(sql, (before,))

    def test_same_place_year_earlier_uses_only_a_current_unambiguous_place_focus(self):
        from app.access.assistant_workspace_store import SEARCH_RECALL_TURNS
        from app.access.discovery import ReviewedPlace
        self.mutate("UPDATE assets SET taken_at='2032-09-07' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2032-09-12' WHERE id=103")
        self.mutate("UPDATE assets SET taken_at='2031-09-07' WHERE id=102")
        with self.connection() as db:
            index = intent_fixture.reviewed(intent_fixture.AccessService(db, clock=lambda: NOW))
        lake = ReviewedPlace('family-a', '602', 'Sample lake / 示例湖')
        self.install(replace(index, places=(*index.places, lake), regions=(
            ('101', '601'), ('102', '601'), ('103', '601'), ('103', '602'))))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        query = 'Find photos in September 2032'
        command = '往前一年，同一个地方拍的视频呢？'
        for scenario in ('valid', 'unavailable', 'expired'):
            with self.subTest(scenario=scenario):
                options = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result(query, 0, **options)
                self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
                if scenario == 'unavailable':
                    prompt = self.saved_search_result('Where was the first photo taken?', 1, **options)
                    self.assertNotIn('Example region', prompt['reply'])
                    self.assertNotIn('Sample lake', prompt['reply'])
                else:
                    prompt = self.saved_search_result('Where was the second photo taken?', 1, **options)
                    self.assertIn('Example region', prompt['reply'])
                revision = 2
                if scenario == 'expired':
                    for _ in range(SEARCH_RECALL_TURNS):
                        self.assertEqual(self.saved_search_result('How many?', revision, **options)['total'], 2)
                        revision += 1
                moved = self.saved_search_result(command, revision, **options)
                self.assertIsNone(moved['effect'])
                self.assertNotIn('_reviewed_region', moved)
                if scenario == 'valid':
                    self.assertEqual(moved['kind'], 'results', moved)
                    self.assertEqual(moved['filters'], {'date': {'from': '2031-09-01', 'to': '2031-09-30'},
                                                         'locations': ['601'], 'media': ['video']})
                    self.assertEqual([item['id'] for item in moved['items']], ['102'])
                    earlier = self.saved_search_result('What about the same place a year earlier?',
                                                       revision + 1, **options)
                    self.assertEqual(earlier['filters'], {**moved['filters'],
                                                          'date': {'from': '2030-09-01', 'to': '2030-09-30'}})
                    self.assertEqual((earlier['kind'], earlier['items']), ('results', []))
                else:
                    self.assertEqual((moved['kind'], moved['context']), ('clarification', first['context']))
                    self.assertIn('哪个地区', moved['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_same_place_year_earlier_rechecks_binding_and_name_collisions(self):
        from app.access.discovery_provider import NamedPlace
        collision = NamedPlace('family-a', '602', 'Sample lake',
                               ('a year earlier', 'two months earlier', '两个月前', 'July 2031', '两个月'))
        self.install(replace(self.index, places=(*self.index.places, collision)))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        options = {'thread': self.new_thread(), 'headers': self.headers}
        first = self.saved_search_result('Find photos in Example region in 2032', 0, **options)
        command = 'Show me photos from the same place a year earlier'
        blocked = self.saved_search_result(command, 1, **options)
        self.assertEqual((blocked['kind'], blocked['context'], blocked['effect']),
                         ('clarification', first['context'], None))
        self.assertNotIn('Sample lake', blocked['reply'])
        for answer in ('two months earlier', '两个月前'):
            with self.subTest(answer=answer):
                session = {'thread': self.new_thread(), 'headers': self.headers}
                self.saved_search_result('Find photos in Example region in 2032', 0, **session)
                full = self.saved_search_result(f'Show me photos at the same place {answer}', 1, **session)
                self.assertEqual((full['kind'], full['context']), ('clarification', first['context']))
                prompt = self.saved_search_result('Show earlier videos at the same place', 2, **session)
                self.assertIn('How far back', prompt['reply'])
                blocked = self.saved_search_result(answer, 3, **session)
                self.assertEqual((blocked['kind'], blocked['context'], blocked['effect']),
                                 ('clarification', first['context'], None))
                self.assertNotIn('Sample lake', blocked['reply'])
        for answer in ('A year earlier', 'July 2031', '两个月吧'):
            with self.subTest(answer=answer):
                other = {'thread': self.new_thread(), 'headers': self.headers}
                self.saved_search_result('Find photos in Example region in 2032', 0, **other)
                prompt = self.saved_search_result('Show earlier videos at the same place', 1, **other)
                self.assertIn('How far back', prompt['reply'])
                blocked = self.saved_search_result(answer, 2, **other)
                self.assertEqual((blocked['kind'], blocked['context'], blocked['effect']),
                                 ('clarification', first['context'], None))
                self.assertNotIn('Sample lake', blocked['reply'])
        literal = self.saved_search_result('Find photos containing "the same place a year earlier"', 2, **options)
        self.assertEqual(literal['filters'], {'media': ['image'], 'text': 'the same place a year earlier'})

        self.saved_search_result('Find photos in Example region in 2032', 3, **options)
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        stale = self.send('往前一年，同一个地方的照片呢？', 4, **options)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.assertNotIn('Example region', stale.text)
        self.assertNotIn('_reviewed_region', stale.text)
        self.assertEqual(self.planner.calls, [])

    def test_from_there_refuses_a_name_collision_and_does_not_restart_after_source_change(self):
        from app.access.discovery_provider import NamedPlace
        colliding = NamedPlace('family-a', '602', 'There', ('那边',))
        self.install(replace(self.index, places=(*self.index.places, colliding)))
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        options = {'thread': self.thread, 'headers': self.headers}
        first = self.saved_search_result('Find photos from 2032', 0, **options)
        self.saved_search_result('Where was item 1 taken?', 1, **options)
        blocked = self.saved_search_result('Show me photos from there', 2, **options)
        self.assertEqual((blocked['kind'], blocked['context']), ('clarification', first['context']))
        self.saved_search_result('Where was item 1 taken?', 3, **options)
        alias = self.saved_search_result('看看那 边的照片', 4, **options)
        self.assertEqual((alias['kind'], alias['context']), ('clarification', first['context']))
        self.saved_search_result('Where was item 1 taken?', 5, **options)
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        stale = self.send('看看那里拍的视频', 6, **options)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.assertNotIn('Example region', stale.text)
        self.assertEqual(self.planner.calls, [])

    def test_capture_place_withholds_missing_overlapping_or_unsafe_labels(self):
        from app.access.discovery import ReviewedPlace
        normal = self.index.places[0]
        for places, regions in (
                ((normal,), ()),
                ((normal, ReviewedPlace('family-a', '602', 'Other region')), (('101', '601'), ('101', '602'))),
                ((replace(normal, label='37.123, -120.123'),), (('101', '601'),)),
                ((replace(normal, label='https://example.invalid/fixture'),), (('101', '601'),))):
            self.install(replace(self.index, places=places, regions=regions))
            self.app.state.assistant_workspace_store = self.store
            self.app.state.assistant_workspace_healthy = True
            options = {'thread': self.new_thread(), 'headers': self.headers}
            original = self.saved_search_result('查找编号101', 0, **options)
            result = self.saved_search_result('Where did we take this photo?', 1, **options)
            self.assertEqual(result, {**original, 'reply': 'I can’t confirm a single reviewed region for item 1.'})
            refused = self.saved_search_result('Show me videos from there', 2, **options)
            self.assertEqual((refused['kind'], refused['context']), ('clarification', original['context']))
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

    def test_open_referenced_item_then_follow_its_day_without_losing_earlier_conditions(self):
        self.month_correction_fixture()
        query = '找示例儿童2032年在示例地区的照片，包含“Example day”'
        for version in ('2', '3'):
            for command, day in (('Can you open that one?', '就要这一天'),
                                 ('请帮我打开那张照片', 'Show me more from that day.')):
                with self.subTest(version=version, command=command):
                    options = {'thread': self.new_thread(),
                               'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                    def ask(words, n):
                        return self.saved_search_result(words, n, **options)

                    first = ask(query, 0)
                    self.assertEqual([card['id'] for card in first['items']], ['101', '103'])
                    self.assertEqual(ask('Why result 2?', 1)['kind'], 'results')
                    self.assertIn('2032年9月2日', ask('这张是哪天拍的？', 2)['reply'])
                    self.assertEqual(ask('How many?', 3)['total'], 2)
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    opened = ask(command, 4)
                    self.assertEqual(opened['context'], first['context'])
                    self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': '103'})
                    narrowed = ask(day, 5)
                    self.assertEqual(narrowed['filters'], {
                        **first['filters'], 'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
                    self.assertEqual([card['id'] for card in narrowed['items']], ['103'])
                    self.assertIsNone(narrowed['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_open_reference_requires_a_current_target_and_checks_media_kind(self):
        self.month_correction_fixture()
        query = '找示例儿童2032年的照片'
        for version in ('2', '3'):
            options = {'thread': self.new_thread(),
                       'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

            def ask(words, n):
                return self.saved_search_result(words, n, **options)

            self.assertEqual(ask('Open it', 0)['kind'], 'clarification')
            first = ask(query, 1)
            self.assertEqual(first['total'], 2)

            def check_clarification(words, n):
                reply = ask(words, n)
                self.assertEqual((reply['kind'], reply['effect'], reply['context']),
                                 ('clarification', None, first['context']))

            check_clarification('打开那张', 2)
            ask('Why result 2?', 3)
            check_clarification('open that video', 4)
            ask('When was item 2 taken?', 5)
            other = {**options, 'thread': self.new_thread()}
            self.saved_search_result(query, 0, **other)
            unrelated = self.saved_search_result('Open it', 1, **other)
            self.assertEqual((unrelated['kind'], unrelated['effect']), ('clarification', None))
            ask(query, 6)
            check_clarification('show me that one', 7)
        self.assertEqual(self.planner.calls, [])

    def test_open_reference_rechecks_membership_and_order_before_opening(self):
        self.send('find photos in 2032')
        self.assertEqual(self.send('Why result 2?', 1).json()['result']['kind'], 'results')
        self.mutate("UPDATE assets SET taken_at='2032-08-20' WHERE id=101")
        stale = self.send('Open it', 2)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('打开那张', 2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

    def test_short_ordinal_open_uses_the_active_order_and_remembers_the_result(self):
        options = []
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            first = self.saved_search_result('Find photos in September 2032', 0, **opts)
            self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
            for n, words in enumerate(('请打开第二个', 'Can you open the second?', 'Open the 2nd'), 1):
                opened = self.saved_search_result(words, n, **opts)
                self.assertEqual(opened['context'], first['context'])
                self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': '101'})
                self.assertEqual(len(self.planner.calls), 0)
            followup = self.saved_search_result('When was it taken?', 4, **opts)
            self.assertIn('September 1, 2032', followup['reply'])
            self.assertIsNone(followup['effect'])
            for n, words in enumerate(('Open number two', 'open 1th', 'Open the 2nd and share it',
                                       'Open the 2nd on the 5th', '打开第2st',
                                       'Open the second photo and delete it'), 5):
                held = self.saved_search_result(words, n, **opts)
                self.assertEqual((held['kind'], held['context'], held['effect']),
                                 ('clarification', first['context'], None))
                self.assertEqual(held['items'], first['items'])
            options.append(opts)
        self.assertEqual(self.planner.calls, [])
        self.mutate("UPDATE assets SET taken_at='2032-09-30' WHERE id=101")
        for opts in options:
            stale = self.send('Open the 2nd', 11, **opts)
            self.assertEqual(stale.status_code, 409, stale.text)
            self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        for opts in options:
            denied = self.send('Could you open the second?', 11, **opts)
            self.assertIn(denied.status_code, (401, 403), denied.text)
            self.assertNotIn('items', denied.json())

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

    def test_quick_undo_reverses_only_one_immediate_search_change(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.month_correction_fixture()
        for version in ('2', '3'):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}
            for words in ('Undo that.', 'Could you undo that change?', '撤销上一步', '把刚才那步撤销吧'):
                opts = dict(thread=self.new_thread(), headers=headers)
                initial = self.saved_search_result('找2032年九月的照片', 0, **opts)
                changed = self.saved_search_result('Only videos', 1, **opts)
                self.assertEqual([c['id'] for c in changed['items']], ['102'])
                rid = str(uuid.uuid4())
                back = self.saved_search_result(words, 2, rid=rid, **opts)
                self.assertEqual(back, {**initial, 'reply': back['reply']})
                self.assertEqual(self.saved_search_result(words, 2, rid=rid, **opts), back)
                again = self.saved_search_result('Undo that', 3, **opts)
                self.assertEqual(again, {**initial, 'kind': 'clarification', 'reply': again['reply']})
            for extra in ('How many?', 'Open item 1', 'Only videos', 'elapsed', 'two filters'):
                opts = dict(thread=self.new_thread(), headers=headers)
                self.saved_search_result('Show photos from September 2032', 0, **opts)
                revised = 'find videos in August 2032' if extra == 'two filters' else 'Only videos'
                current = self.saved_search_result(revised, 1, **opts)
                if extra == 'elapsed':
                    self.now[0] += PENDING_TTL_SECONDS + 1
                elif extra != 'two filters':
                    self.saved_search_result(extra, 2, **opts)
                step = 2 if extra in ('elapsed', 'two filters') else 3
                answer = self.saved_search_result('Undo that', step, **opts)
                self.assertEqual(answer, {**current, 'kind': 'clarification', 'reply': answer['reply']})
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

    def test_bilingual_two_searches_back_and_first_restore_full_context_after_reopen(self):
        self.month_correction_fixture()
        for version, two_back, first in (
                ('2', 'Go back two searches.', 'Go back to the first search.'),
                ('3', '回到上上次搜索', '回到最初的搜索')):
            with self.subTest(version=version):
                options = {'thread': self.new_thread(),
                           'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}

                def ask(words, revision, rid=None):
                    return self.saved_search_result(words, revision, rid=rid, **options)

                self.assertIsNone(ask('How many?', 0)['context'])
                year = ask('找示例儿童2032年在示例地区的照片，包含“Example day”', 1)
                august = ask('I meant August', 2)
                self.assertEqual([item['id'] for item in august['items']], ['101'])
                self.assertEqual(ask('Only videos', 3)['total'], 0)
                current = ask('Make it October', 4)
                self.assertEqual(ask('How many?', 5)['context'], current['context'])
                self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                    self.store.path, clock=self.store.clock)

                rid = str(uuid.uuid4())
                restored = ask(two_back, 6, rid)
                self.assertEqual((restored['kind'], restored['context'], restored['items'], restored['effect']),
                                 ('results', august['context'], august['items'], None))
                replay = self.send(two_back, 6, rid=rid, **options)
                self.assertTrue(replay.json()['recovered'])
                self.assertEqual(replay.json()['result'], restored)
                self.assertNotIn('prior_search', replay.text)
                follow = ask('改成九月份', 7)
                self.assertEqual(follow['filters'], {**year['filters'],
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in follow['items']], ['103'])
                original = ask(first, 8)
                self.assertEqual((original['kind'], original['context'], original['items'], original['effect']),
                                 ('results', year['context'], year['items'], None))
                exhausted = ask('Go back one search', 9)
                self.assertEqual((exhausted['kind'], exhausted['context']), ('clarification', year['context']))
        self.assertEqual(self.planner.calls, [])

    def test_new_recall_prunes_repeated_contexts_at_the_requested_position(self):
        self.month_correction_fixture()
        original = 'Find photos in 2032'
        for words, tail in (('Go back two searches', ()),
                            ('回到最初的搜索', ('Only videos',))):
            with self.subTest(words=words):
                options = {'thread': self.new_thread(), 'headers': self.headers}
                first = self.saved_search_result(original, 0, **options)
                self.saved_search_result('I meant August', 1, **options)
                repeated = self.saved_search_result(original, 2, **options)
                self.assertEqual(repeated['context'], first['context'])
                for revision, action in enumerate(tail, 3):
                    self.saved_search_result(action, revision, **options)
                revision = 3 + len(tail)
                restored = self.saved_search_result(words, revision, **options)
                self.assertEqual((restored['kind'], restored['context']), ('results', first['context']))
                previous = self.saved_search_result('Go back one search', revision + 1, **options)
                self.assertEqual((previous['kind'], previous['context']), ('clarification', first['context']))

    def test_two_back_and_first_do_not_invent_missing_search_positions(self):
        self.month_correction_fixture()
        for case in ('short', 'expired_middle', 'over_turn_limit'):
            with self.subTest(case=case):
                options = {'thread': self.new_thread(), 'headers': self.headers}
                middle = str(uuid.uuid4())
                self.saved_search_result('Find photos in 2032', 0, **options)
                current = self.saved_search_result('I meant August', 1, rid=middle, **options)
                revision = 2
                if case != 'short':
                    current = self.saved_search_result('I meant September', 2, **options)
                    revision += 1
                if case == 'expired_middle':
                    with self.store.connection() as db:
                        db.execute('UPDATE turn_requests SET expires_at=? WHERE request_id=?',
                                   (NOW, middle))
                elif case == 'over_turn_limit':
                    for revision in range(3, 21):
                        self.saved_search_result('How many?', revision, **options)
                    revision += 1
                actions = (('Go back two searches', 'two searches ago'),) if case == 'short' else (
                    ('回到最初的搜索', '无法确认'), ('回到上上次搜索', '没能恢复上上次搜索'))
                for words, notice in actions:
                    blocked = self.saved_search_result(words, revision, **options)
                    self.assertEqual((blocked['kind'], blocked['context'], blocked['items'], blocked['effect']),
                                     ('clarification', current['context'], current['items'], None))
                    self.assertIn(notice, blocked['reply'])
                    revision += 1

    def test_new_recall_uses_the_existing_destination_access_and_pending_guards(self):
        self.month_correction_fixture()
        target = self.send('Find photos in 2032').json()
        rid = target['request_id']
        self.saved_search_result('I meant August', 1, thread=self.thread, headers=self.headers)
        self.saved_search_result('Only videos', 2, thread=self.thread, headers=self.headers)
        for words in ('回到上上次搜索', 'Go back to the first search'):
            self.assertEqual(self.send(words, 2).status_code, 409)
            other = self.saved_search_result(words, 0, thread=self.new_thread(), headers=self.headers)
            self.assertEqual((other['kind'], other['context'], other['items']), ('clarification', None, []))
            foreign = self.client.post(f'{self.base}/threads/{self.thread}/turns',
                headers={**self.headers, 'Authorization': 'Bearer ' + OTHER},
                json={'library_id': 'family-b', 'request_id': str(uuid.uuid4()),
                      'expected_revision': 3, 'text': words})
            self.assertIn(foreign.status_code, (403, 404), foreign.text)
            self.assertNotIn('items', foreign.json())
            for token in (SECOND, RELOGIN):
                response = self.send(words, 3, headers={**self.headers, 'Authorization': 'Bearer ' + token})
                self.assertIn(response.status_code, (401, 403, 404, 409), response.text)
                self.assertNotIn('items', response.json())
        with self.store.connection() as db:
            raw = db.execute('SELECT result_summary FROM turn_requests WHERE request_id=?', (rid,)).fetchone()[0]
            changed = json.loads(raw)
            changed['context']['fingerprint'] = '0' * 64
            db.execute('UPDATE turn_requests SET result_summary=? WHERE request_id=?', (json.dumps(changed), rid))
        for words in ('回到上上次搜索', 'Go back to the first search'):
            refused = self.send(words, 3)
            self.assertEqual(refused.status_code, 409, refused.text)
            self.assertNotIn('items', refused.json())
        asked = self.saved_search_result('Find photos of a dog that is not on grass', 3,
                                        thread=self.thread, headers=self.headers)
        self.assertIn('exclusion', asked['reply'].lower())
        for revision, (words, notice) in enumerate((('回到上上次搜索', '排除'),
                                                      ('Go back to the first search', 'exclusion')), 4):
            blocked = self.saved_search_result(words, revision, thread=self.thread, headers=self.headers)
            self.assertEqual((blocked['kind'], blocked['context'], blocked['items'], blocked['effect']),
                             ('clarification', asked['context'], asked['items'], None))
            self.assertIn(notice, blocked['reply'].lower())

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

    def test_day_of_month_switches_from_photo_to_video_without_a_scene_or_ordinal_guess(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.install_current_index()
        options = []
        for version in ('2', '3'):
            for month, first, correct, video in (
                    ('找2032年9月的照片', '只看一号', '不是1号，是2号', '14号的视频呢？'),
                    ('Find photos in September 2032', 'What about the 1st?',
                     'I meant the 2nd', 'Show me videos from the fourteenth')):
                with self.subTest(version=version, month=month):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    initial = self.saved_search_result(month, 0, **opts)
                    self.assertEqual([i['id'] for i in initial['items']], ['103', '101'])
                    for n, (words, num, asset, medium) in enumerate((
                            (first, 1, '101', 'image'), (correct, 2, '103', 'image'),
                            (video, 14, '102', 'video')), 1):
                        result = self.saved_search_result(words, n, **opts)
                        day = f'2032-09-{num:02d}'
                        self.assertEqual(result['filters'], {'date': {'from': day, 'to': day}, 'media': [medium]})
                        self.assertEqual([i['id'] for i in result['items']], [asset])
                        self.assertIsNone(result['effect'])
                    opened = self.saved_search_result('Open item 1', 4, **opts)
                    self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': '102'})
                    options.append(opts)
        self.mutate("UPDATE captions SET text='changed synthetic evidence' WHERE id=1")
        for opts in options:
            stale = self.send('只看2号', 5, **opts)
            self.assertEqual(stale.status_code, 409, stale.text)
            self.assertNotIn('items', stale.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        for opts in options:
            denied = self.send('On the second', 5, **opts)
            self.assertIn(denied.status_code, (401, 403), denied.text)
            self.assertNotIn('items', denied.json())
        self.assertEqual(self.planner.calls, [])

    def test_day_of_month_preserves_scene_and_does_not_infer_an_extra_condition(self):
        opts = {'thread': self.new_thread(), 'headers': self.headers}
        initial = self.saved_search_result(
            'Find photos of Sample Child playing in snow in Example region in September 2032', 0, **opts)
        self.assertIn('descriptive', initial['filters'])
        for n, words in enumerate(('只看2号和3号', 'Only the 2nd and the 5th',
                                   '只看1号在雪地玩', 'Show me videos from the 3rd with cake'), 1):
            unclear = self.saved_search_result(words, n, **opts)
            self.assertEqual((unclear['kind'], unclear['context'], unclear['items'], unclear['effect']),
                             ('clarification', initial['context'], initial['items'], None))
        first = self.saved_search_result('on the first', 5, **opts)
        self.assertEqual([x['id'] for x in first['items']], ['101'])
        second = self.saved_search_result('不是一号，是二号', 6, **opts)
        self.assertEqual(second['filters'], {**initial['filters'],
            'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
        self.assertEqual([x['id'] for x in second['items']], ['103'])
        self.assertEqual(len(self.planner.calls), 1)

    def test_day_of_month_asks_for_specific_dates_and_does_not_abandon_a_search(self):
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            initial = self.saved_search_result('Find photos of Sample Child in 2032', 0, **opts)
            for n, (words, prompt) in enumerate((('只看2号', '哪个月'), ('On the 2nd', 'Which month')), 1):
                clarify = self.saved_search_result(words, n, **opts)
                self.assertIn(prompt, clarify['reply'])
                self.assertEqual((clarify['kind'], clarify['context'], clarify['items'], clarify['effect']),
                                 ('clarification', initial['context'], initial['items'], None))
            dated = self.saved_search_result('只看9月2日', 3, **opts)
            self.assertEqual(dated['filters']['people'], initial['filters']['people'])
            self.assertEqual([i['id'] for i in dated['items']], ['103'])
        self.assertEqual(self.planner.calls, [])

    def test_month_answer_completes_the_day_and_media_after_reopening(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.install_current_index()
        for version in ('2', '3'):
            for query, day, answer, number, ident in (
                    ('Find photos of Sample Child in 2032', 'On the 2nd', 'September', 2, '103'),
                    ('找2032年示例儿童的照片', '只看二号', '是九月', 2, '103'),
                    ('找2032年示例儿童的照片', '只看二号', '我是说九月份', 2, '103'),
                    ('Find photos in 2032', 'Show me videos from the fourteenth', 'September please', 14, '102'),
                    ('找2032年的照片', '那14号的视频呢？', '９月份', 14, '102'),
                    ('Find photos in 2032', '只看一号', 'I meant September', 1, '101'),
                    ('Find photos of Sample Child', 'On the second', 'September 2032', 2, '103'),
                    ('找示例儿童的照片', '只看２号', '2032年九月', 2, '103')):
                with self.subTest(version=version, words=(query, day, answer)):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result(query, 0, **opts)
                    held = self.saved_search_result(day, 1, **opts)
                    self.assertEqual((held['kind'], held['context']), ('clarification', first['context']))
                    if 'date' in first['filters']:
                        self.assertIn('2032', held['reply'])
                    else:
                        self.assertRegex(held['reply'], 'year|哪一年')
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    rid = str(uuid.uuid4())
                    result = self.saved_search_result(answer, 2, rid=rid, **opts)
                    iso = f'2032-09-{number:02d}'
                    self.assertEqual(result['filters'], {**first['filters'],
                        'date': {'from': iso, 'to': iso}, 'media': ['video' if ident == '102' else 'image']})
                    self.assertEqual([item['id'] for item in result['items']], [ident])
                    self.assertIsNone(result['effect'])
                    replay = self.saved_search_result(answer, 2, rid=rid, **opts)
                    self.assertEqual(replay['context'], result['context'])
                    opened = self.saved_search_result('Open the first', 3, **opts)
                    self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': ident})
        self.assertEqual(self.planner.calls, [])

    def test_month_answer_does_not_guess_a_year_or_expand_a_failed_date(self):
        for version in ('2', '3'):
            for query, day, answer in (
                    ('Find photos of Sample Child', 'On the 2nd', 'September'),
                    ('找2032年示例儿童的照片', '只看31号', '九月'),
                    ('Find photos in 2032', 'On the 2nd', 'September 2031'),
                    ('Find photos in 2032', 'On the 12nd', 'September')):
                with self.subTest(version=version, day=day, answer=answer):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result(query, 0, **opts)
                    self.saved_search_result(day, 1, **opts)
                    held = self.saved_search_result(answer, 2, **opts)
                    self.assertEqual((held['kind'], held['context'], held['items'], held['effect']),
                                     ('clarification', first['context'], first['items'], None))
        self.assertEqual(self.planner.calls, [])

    def test_split_month_answer_keeps_day_and_media_in_either_order(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-14' WHERE id=102")
        self.install_current_index()
        for version in ('2', '3'):
            for day, one, two, ident in (
                    ('On the 2nd', 'September', '2032', '103'),
                    ('只看二号', '九月', '二零三二年', '103'),
                    ('只看二号', '九月份', 'In 2032', '103'),
                    ('On the second', '2032', 'September', '103'),
                    ('那14号的视频呢？', '二〇三二年', '9月', '102'),
                    ('Show me videos from the fourteenth', '九月', '2032年', '102')):
                with self.subTest(version=version, words=(day, one, two)):
                    opts = {'thread': self.new_thread(),
                            'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
                    first = self.saved_search_result('Find photos', 0, **opts)
                    for n, question in enumerate((day, one), 1):
                        asked = self.saved_search_result(question, n, **opts)
                        self.assertEqual((asked['kind'], asked['context'], asked['effect']),
                                         ('clarification', first['context'], None))
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.store.path, clock=self.store.clock)
                    result = self.saved_search_result(two, 3, **opts)
                    iso = '2032-09-02' if ident == '103' else '2032-09-14'
                    self.assertEqual(result['filters'], {'date': {'from': iso, 'to': iso},
                                                         'media': ['image' if ident == '103' else 'video']})
                    self.assertEqual([item['id'] for item in result['items']], [ident])
                    self.assertIsNone(result['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_split_month_answer_retains_original_expiry_and_accepts_a_new_request(self):
        opts = {'thread': self.thread, 'headers': self.headers}
        first = self.saved_search_result('Find photos', 0, **opts)
        self.saved_search_result('只看二号', 1, **opts)
        self.now[0] += 890
        self.saved_search_result('九月', 2, **opts)
        self.now[0] += 11
        held = self.saved_search_result('2032', 3, **opts)
        self.assertIn('expired', held['reply'])
        self.assertEqual(held['context'], first['context'])
        self.saved_search_result('On the second', 4, **opts)
        self.saved_search_result('September', 5, **opts)
        replaced = self.saved_search_result('Find photos in 2032', 6, **opts)
        self.assertEqual(replaced['filters']['date'], {'from': '2032-01-01', 'to': '2032-12-31'})
        self.assertEqual(replaced['total'], 2)
        self.assertEqual(self.planner.calls, [])

    def test_month_answer_keeps_v3_scene_and_prior_order_without_an_extra_proposal(self):
        opts = {'thread': self.new_thread(), 'headers': self.headers}
        first = self.saved_search_result(
            'Find photos of Sample Child playing in snow in Example region in 2032', 0, **opts)
        self.assertIn('descriptive', first['filters'])
        self.saved_search_result('On the second', 1, **opts)
        chosen = self.saved_search_result('九月', 2, **opts)
        self.assertEqual(chosen['filters'], {**first['filters'],
            'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
        self.assertEqual([item['id'] for item in chosen['items']], ['103'])
        self.assertEqual(len(self.planner.calls), 1)
        restored = self.saved_search_result('Undo the last filter', 3, **opts)
        self.assertEqual(restored['context'], first['context'])
        self.assertEqual(restored['items'], first['items'])

    def test_month_answer_is_thread_bound_and_stops_after_an_intervening_turn(self):
        for version in ('2', '3'):
            headers = {**self.headers, 'X-PhotoHouse-Search-Version': version}
            one, other = self.new_thread(), self.new_thread()
            for thread in (one, other):
                self.saved_search_result('Find photos in 2032', 0, thread=thread, headers=headers)
            self.saved_search_result('只看二号', 1, thread=one, headers=headers)
            unrelated = self.saved_search_result('September', 1, thread=other, headers=headers)
            self.assertEqual(unrelated['total'], 2)
            self.saved_search_result('How many photos?', 2, thread=one, headers=headers)
            ordinary = self.saved_search_result('September', 3, thread=one, headers=headers)
            self.assertEqual(ordinary['context'], unrelated['context'])
            for replacement, expected in (
                    ('September 1', {'from': '2032-09-01', 'to': '2032-09-01'}),
                    ('Find photos in October 2031', {'from': '2031-10-01', 'to': '2031-10-31'})):
                thread = self.new_thread()
                self.saved_search_result('Find photos in 2032', 0, thread=thread, headers=headers)
                self.saved_search_result('On the 2nd', 1, thread=thread, headers=headers)
                changed = self.saved_search_result(replacement, 2, thread=thread, headers=headers)
                self.assertEqual(changed['filters']['date'], expected)
        self.assertEqual(self.planner.calls, [])

    def test_month_answer_cannot_replace_a_reviewed_place_name_with_a_calendar_date(self):
        from app.access.discovery_provider import NamedPlace
        with self.connection() as db:
            index = intent_fixture.reviewed(
                intent_fixture.AccessService(db, clock=lambda: NOW),
                places=(*self.index.places, NamedPlace('family-a', '602', 'May', ('May',))),
                regions=(*self.index.regions, ('101', '602')))
        self.install(index)
        self.app.state.assistant_workspace_store = self.store
        self.app.state.assistant_workspace_healthy = True
        for version in ('2', '3'):
            opts = {'thread': self.new_thread(),
                    'headers': {**self.headers, 'X-PhotoHouse-Search-Version': version}}
            first = self.saved_search_result('Find photos in 2032', 0, **opts)
            self.saved_search_result('On the 2nd', 1, **opts)
            held = self.saved_search_result('May', 2, **opts)
            self.assertIn('reviewed name', held['reply'])
            self.assertEqual((held['kind'], held['context'], held['items'], held['effect']),
                             ('clarification', first['context'], first['items'], None))
        self.assertEqual(self.planner.calls, [])

    def test_month_answer_rejects_an_expired_prompt_or_changed_authority(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        initial = self.send('Find photos in 2032').json()['result']
        self.send('On the 2nd', 1)
        self.now[0] += PENDING_TTL_SECONDS + 1
        expired = self.send('September', 2).json()['result']
        self.assertIn('expired', expired['reply'])
        self.assertEqual(expired['context'], initial['context'])
        self.now[0] = NOW
        for token in (SECOND, RELOGIN):
            other = self.new_thread()
            self.send('Find photos in 2032', thread=other)
            self.send('On the 2nd', 1, thread=other)
            denied = self.send('September', 2, thread=other, headers={
                **self.headers, 'Authorization': 'Bearer ' + token})
            self.assertIn(denied.status_code, (401, 403, 404, 409))
            self.assertNotIn('items', denied.json())
        stale, revoked = self.new_thread(), self.new_thread()
        for thread in (stale, revoked):
            self.send('找2032年的照片', thread=thread)
            self.send('只看二号', 1, thread=thread)
        self.mutate("UPDATE assets SET taken_at='2032-09-30' WHERE id=101")
        changed = self.send('九月', 2, thread=stale)
        self.assertEqual(changed.status_code, 409)
        self.assertNotIn('items', changed.json())
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.send('九月', 2, thread=revoked)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())
        self.assertEqual(self.planner.calls, [])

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
