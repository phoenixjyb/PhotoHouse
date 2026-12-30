"""Protected intent-to-evidence conversations over generated records only."""
from contextlib import closing
from dataclasses import replace
import sqlite3
import unittest
import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.access.assistant_workspace_store import initialize_v2
from app.access.discovery_provider import MemoryIndexProvider
from app.access.search_intent import IntentUnavailable
from app.access import search_intent
from app.access import assistant as assistant_module, discovery as d
from app.access.assistant_search import SearchRuntime
from app.access.service import AccessDenied, AccessService
from app.main import create_app
from phone_discovery_fixture import MAXIMUM, NOW, TOKEN, OTHER, reviewed
import test_assistant_joint_search as joint_fixture

ORIGIN = joint_fixture.ORIGIN


class FixturePlanner:
    def __init__(self):
        self.calls = []
        self.before_reply = lambda: None
        self.failure = False
        self.concepts = {
            'playing in snow': ['playing in snow', '在雪地玩'],
            '玩雪': ['playing in snow', '在雪地玩'],
            'red coat': ['red coat', '红外套'],
            '红外套': ['red coat', '红外套'],
            'birthday cake': ['birthday cake', '生日蛋糕'],
            '蛋糕': ['birthday cake', '生日蛋糕'],
        }

    def propose(self, query, today, has_previous_search):
        self.calls.append((query, today, has_previous_search))
        self.before_reply()
        if self.failure:
            raise IntentUnavailable()
        concepts = []
        for surface, alternatives in self.concepts.items():
            start = query.find(surface)
            if start >= 0:
                concepts.append({'start': start, 'end': start + len(surface),
                                 'alternatives': alternatives})
        if not concepts:
            return {'version': 1, 'status': 'clarification', 'concepts': [], 'question': 'description'}
        return {'version': 1, 'status': 'ready',
                'concepts': sorted(concepts, key=lambda item: item['start']), 'question': None}


class AssistantIntentSearchTests(unittest.TestCase):
    connection = joint_fixture.AssistantJointSearchTests.connection
    mutate = joint_fixture.AssistantJointSearchTests.mutate
    turn = joint_fixture.AssistantJointSearchTests.turn

    def setUp(self):
        self.planner = FixturePlanner()
        joint_fixture.AssistantJointSearchTests.setUp(self)
        self.mutate("UPDATE captions SET text='A child playing in snow wearing a red coat' WHERE id=1")
        self.mutate("UPDATE captions SET text='示例儿童穿红外套在雪地玩' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)

    def install(self, index):
        joint_fixture.AssistantJointSearchTests.install(self, index)
        self.app.state.assistant_intent_planner = self.planner

    def intent(self, words, context=None, token=TOKEN):
        return self.client.post('/assistant/v1/turns',
            json={'library_id': 'family-a', 'text': words, 'context': context},
            headers={'Authorization': 'Bearer ' + token, 'X-PhotoHouse-Search-Version': '3'})

    def test_ready_plans_use_final_bound_search_for_revalidation_and_interpretation(self):
        original_call = SearchRuntime.call
        for words, expected in (('find photos in September 2032', ['103', '101']),
                                ('find photos playing in snow', ['101', '103'])):
            calls = []

            def counted(runtime, operation, *args, **kwargs):
                calls.append(operation)
                return original_call(runtime, operation, *args, **kwargs)

            with self.subTest(words=words), patch.object(SearchRuntime, 'call', counted):
                response = self.intent(words)
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['kind'], 'results', body)
                self.assertEqual([item['id'] for item in body['items']], expected)
                self.assertIn('interpretation', body)
                self.assertEqual(calls, ['entities', 'search'])

    def test_conversational_openers_preserve_the_date_and_media_without_scene_planning(self):
        for ask in (self.turn, self.intent):
            for words in ('请给我找2032年9月份的照片', '小贾，帮我找一下2032年9月的照片',
                          '给我找找2032年九月的照片', '我要看2032年九月份的照片',
                          '2032年9月的照片有吗？', '小贾，我想看看2032年九月的照片',
                          'Can we see the photos from September 2032?',
                          'Hey Jude, could you show me photos from September 2032?',
                          'Do we have any photos from September 2032?',
                          'Jude, find photos from September 2032, please',
                          'I want to see photos from September 2032',
                          'I’d like to see photos from September 2032',
                          "Let's see photos from September 2032"):
                with self.subTest(ask=ask.__name__, words=words):
                    result = ask(words).json()
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters'], {'date': {'from': '2032-09-01', 'to': '2032-09-30'},
                                                         'media': ['image']})
                    self.assertEqual([row['id'] for row in result['items']], ['103', '101'])
        self.assertEqual(self.planner.calls, [])

    def test_month_question_without_a_year_keeps_the_person_and_original_year(self):
        for ask in (self.turn, self.intent):
            first = ask('Find photos of Sample Child in September 2032').json()
            self.assertIn('people', first['filters'])
            for words in ('八月的视频有吗？', '有没有八月份的视频？', 'Do we have any videos from August?',
                          'Any videos in August?', 'Can we see the videos from August?'):
                with self.subTest(ask=ask.__name__, words=words):
                    reply = ask(words, context=first['context']).json()
                    self.assertEqual(reply['kind'], 'results', reply)
                    self.assertEqual(reply['filters'], {**first['filters'], 'media': ['video'],
                                     'date': {'from': '2032-08-01', 'to': '2032-08-31'}})
            for words in ('Do we have any videos from August 2031?', '2031年8月的视频有吗？'):
                explicit = ask(words, context=first['context']).json()
                self.assertEqual(explicit['filters'], {'media': ['video'],
                                 'date': {'from': '2031-08-01', 'to': '2031-08-31'}})
            refused = ask('十三月的视频有吗？', context=first['context']).json()
            self.assertEqual((refused['kind'], refused['context']), ('clarification', first['context']))
        self.assertEqual(self.planner.calls, [])

    def test_library_membership_does_not_identify_who_appears_in_a_photo(self):
        for ask in (self.turn, self.intent):
            for words, hint in (('Could I see my photos from September 2032?', 'whole library'),
                                ("I'd like to see our photos from September 2032", 'whole library'),
                                ('小贾，帮我找2032年9月我们的照片', '整个相册库')):
                with self.subTest(ask=ask.__name__, words=words):
                    result = ask(words).json()
                    self.assertEqual((result['kind'], result['items'], result['context']),
                                     ('clarification', [], None))
                    self.assertIn(hint, result['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_a_spaced_chinese_month_is_one_filter_including_bare_replies(self):
        for ask in (self.turn, self.intent):
            first = ask('找 2032 年 9 月的照片').json()
            self.assertEqual(first['kind'], 'results', first)
            self.assertEqual(first['filters'], {'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'media': ['image']})
            videos = ask('只看视频', context=first['context']).json()
            self.assertEqual(videos['filters'], {**first['filters'], 'media': ['video']})
            for words in ('2024 年 10 月', '2024年 十 月份', '２０２４　年　１０　月'):
                with self.subTest(version=first['version'], words=words):
                    changed = ask(words, context=videos['context']).json()
                    self.assertEqual(changed['filters'], {'date': {'from': '2024-10-01', 'to': '2024-10-31'}, 'media': ['video']})
                    self.assertEqual(changed['kind'], 'results', changed)
        self.assertEqual(self.planner.calls, [])

    def test_spoken_year_clears_old_month_and_video_followup_keeps_new_year(self):
        previous = self.intent('find photos in September 2032').json()
        self.assertGreater(len(previous['items']), 0)

        response = self.intent('你好,帮我查一下2024年的一张照片', previous['context'])
        self.assertEqual(response.status_code, 200, response.text)
        current = response.json()
        date = {'from': '2024-01-01', 'to': '2024-12-31'}
        self.assertEqual(current['kind'], 'results')
        self.assertEqual(current['filters'], {'media': ['image'], 'date': date})
        self.assertEqual(current['items'], [])

        for words in ('只看视频', '同样的日期，只看视频', 'Same dates, just videos',
                      'And just videos', '那就只看视频'):
            with self.subTest(words=words):
                videos = self.intent(words, current['context']).json()
                self.assertEqual(videos['kind'], 'results')
                self.assertEqual(videos['filters'], {'media': ['video'], 'date': date})
        self.assertEqual(self.planner.calls, [])

    def test_count_uses_only_eligible_ranked_results_or_the_explicit_asset(self):
        for query, total, wording in (
                ('find photos containing "red coat"', 1, '1 photo and 0 videos'),
                ('find photos playing in snow', 2, '2 photos and 0 videos'),
                ('find photos in October 2032', 0, 'no matches'),
                ('find asset number 102', 1, '0 photos and 1 video')):
            with self.subTest(query=query):
                first = self.intent(query).json()
                self.assertEqual(first['total'], total)
                self.planner.calls.clear()
                count = self.intent('How many of these are videos?', first['context']).json()
                self.assertEqual(count, {**first, 'reply': count['reply']})
                self.assertIn(wording, count['reply'])
                self.assertEqual(self.planner.calls, [])

    def test_video_time_only_counts_ranked_matches_or_one_explicit_video_in_one_read(self):
        self.mutate("UPDATE assets SET mime='video/mp4',duration_sec=65 WHERE id=101")
        self.mutate("UPDATE assets SET mime='video/mp4',duration_sec=90 WHERE id=103")
        self.mutate("UPDATE assets SET duration_sec=0.8 WHERE id=102")
        with self.connection() as db:
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        original = SearchRuntime.call
        for initial, phrase, op in (
                ('find videos containing "red coat"', '1 minute 5 seconds', 'counted_search'),
                ('find videos playing in snow', '2 minutes 35 seconds', 'counted_search'),
                ('find photos in October 2032', 'Only videos', 'counted_search'),
                ('find asset number 102', 'less than a second', 'assistant_asset')):
            with self.subTest(query=initial):
                before = self.intent(initial).json()
                self.assertEqual(before['kind'], 'results', before)
                self.planner.calls.clear()
                calls = []

                def observed(runtime, operation, *args, **kwargs):
                    calls.append(operation)
                    return original(runtime, operation, *args, **kwargs)

                with patch.object(SearchRuntime, 'call', new=observed):
                    after = self.intent('How long are these videos altogether?', before['context']).json()
                self.assertEqual(calls, [op])
                self.assertIn(phrase, after['reply'])
                self.assertEqual(after, {**before, 'reply': after['reply']})
                self.assertEqual(self.planner.calls, [])

    def test_longest_clip_uses_ranked_order_and_preserves_the_exact_search(self):
        from app.access.assistant_search import AssistantSearchReads
        self.mutate("UPDATE assets SET mime='video/mp4',duration_sec=65 WHERE id=101")
        self.mutate("UPDATE assets SET mime='video/mp4',duration_sec=90 WHERE id=103")
        self.mutate("UPDATE assets SET duration_sec=500 WHERE id=102")
        with self.connection() as db:
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        # Force the opposite of source order for the two eligible clips.
        with patch.object(AssistantSearchReads, '_rank', lambda _, cards: sorted(cards, key=lambda x: x['id'])):
            before = self.intent('find videos playing in snow').json()
            self.assertEqual([entry['id'] for entry in before['items']], ['101', '103'])
            self.planner.calls.clear()
            current = self.intent('Which clip is longest?', before['context']).json()
            self.assertEqual(current, {**before, 'reply': current['reply']})
            self.assertIn('item 2. It lasts 1 minute 30 seconds', current['reply'])
            self.assertEqual(self.planner.calls, [])
        singleton = self.intent('find asset number 102').json()
        one = self.intent('哪段视频最长？', singleton['context']).json()
        self.assertIn('只有一段视频，在第 1 项', one['reply'])
        self.assertEqual(one, {**singleton, 'reply': one['reply']})

    def test_capture_day_narrows_ranked_content_without_another_planner_call(self):
        for initial, request, expected in (
                ('Find photos playing in snow', 'Show just the earliest day', '101'),
                ('Find photos playing in snow', '只看最晚那天的照片', '103'),
                ('Find photos containing "red coat"', 'Show the day with the most photos', '101'),
                ('Find photos containing "red coat"', 'Only the latest day please', '101')):
            first = self.intent(initial).json()
            self.planner.calls.clear()
            response = self.intent(request, first['context'])
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            day = '2032-09-01' if expected == '101' else '2032-09-02'
            self.assertEqual(result['filters'], {**first['filters'], 'date': {'from': day, 'to': day}})
            self.assertEqual([item['id'] for item in result['items']], [expected])
            self.assertIsNone(result['effect'])
            self.assertNotIn('red coat', result['reply'])
            self.assertEqual(self.planner.calls, [])

    def test_capture_day_does_not_broaden_an_empty_or_excluded_media_scope_or_an_id(self):
        for ask in (self.turn, self.intent):
            missing = ask('Show me the latest day').json()
            self.assertEqual((missing['kind'], missing['context']), ('clarification', None))
            for initial, follow, phrase in (
                    ('Find photos in October 2032', 'Only the earliest day', 'no matching results'),
                    ('Find videos', '只看最早那天', '没有记录拍摄日期'),
                    ('Find videos', '只看视频最多的那天', '没有记录拍摄日期'),
                    ('Find asset number 101', 'Show the busiest day', 'September 1, 2032'),
                    ('Find photos', 'Show videos from the latest day', 'Only videos'),
                    ('Find asset number 101', 'What about the most recent day?', 'September 1, 2032')):
                with self.subTest(version=ask.__name__, initial=initial):
                    first = ask(initial).json()
                    result = ask(follow, context=first['context']).json()
                    self.assertEqual(result, {**first, 'kind': 'clarification', 'reply': result['reply']})
                    self.assertIn(phrase, result['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_leaves_unindexed_ties_visible_and_reports_missing_dates(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-01T23:30:00-03:00', mime='image/jpeg' WHERE id=102")
        self.mutate("UPDATE assets SET taken_at='2032-02-30' WHERE id=103")
        with self.connection() as db:
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(replace(index, indexed_ids=tuple(x for x in index.indexed_ids if x != '102')))
        first = self.intent('Find photos').json()
        self.assertEqual(first['total'], 3)
        for words in ('Show just the earliest day', 'Show the busiest day'):
            partial = self.intent(words, first['context']).json()
            self.assertEqual(partial, {**first, 'kind': 'clarification', 'reply': partial['reply']})
            self.assertIn('aren’t searchable by date yet', partial['reply'])
        self.install(index)
        first = self.intent('Find photos').json()
        complete = self.intent('只看最晚那天', first['context']).json()
        self.assertEqual([item['id'] for item in complete['items']], ['102', '101'])
        self.assertIn('2032年9月1日', complete['reply'])
        self.assertIn('1 项没有记录日期', complete['reply'])
        peak = self.intent('Show the busiest day', first['context']).json()
        self.assertEqual(peak['context'], complete['context'])
        self.assertIn('One has no recorded date', peak['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_preserves_results_on_name_collision_or_disabled_date_search(self):
        from app.access.discovery_provider import NamedPlace
        index = self.index
        child, adult = index.people
        for update, words in (
                (dict(people=(replace(child, aliases=(*child.aliases, 'latest')), adult)), 'Only the latest day'),
                (dict(people=(replace(child, aliases=(*child.aliases, 'busiest')), adult)), 'Show the busiest day'),
                (dict(places=(*index.places, NamedPlace('family-a', '602', 'Place', ('最早',)))), '只看最早那天'),
                (dict(enabled=tuple(x for x in index.enabled if x != 'date')), 'Show me the latest day')):
            self.install(replace(index, **update))
            first = self.intent('Find photos').json()
            result = self.intent(words, first['context']).json()
            self.assertEqual(result, {**first, 'kind': 'clarification', 'reply': result['reply']})
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_revalidates_access_between_the_tally_and_filter(self):
        first = self.intent('Find photos').json()
        original = SearchRuntime.call
        calls = []

        def revoke_after_read(runtime, operation, *args, **kwargs):
            calls.append(operation)
            result = original(runtime, operation, *args, **kwargs)
            if operation == 'counted_search':
                self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            return result

        with patch.object(SearchRuntime, 'call', new=revoke_after_read):
            denied = self.intent('Show me the earliest day', first['context'])
        self.assertEqual(calls, ['counted_search', 'search'])
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('2032', denied.text)
        self.assertNotIn('items', denied.json())
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_includes_only_eligible_ranked_matches_and_ignores_missing_dates(self):
        for initial, question, expected, absent in (
                ('find photos containing "red coat"', 'When were these photos taken?', 'September 1, 2032', 'September 2'),
                ('find photos playing in snow', 'How far back do these go?', 'September 1, 2032 to September 2, 2032', '2026'),
                ('find photos in October 2032', '这些结果从哪天到哪天？', '没有匹配的结果', '2032'),
                ('find photos in 2032', '这些视频是什么时候录的？', '只看视频', '2032'),
                ('find asset number 102', 'When were these videos taken?', 'no recorded capture date', '2032'),
                ('find asset number 101', '这些照片是哪天拍的？', '2032年9月1日', '9月2日')):
            with self.subTest(initial=initial, question=question):
                first = self.intent(initial).json()
                self.planner.calls.clear()
                outcome = self.intent(question, first['context'])
                self.assertEqual(outcome.status_code, 200, outcome.text)
                result = outcome.json()
                self.assertEqual(result, {**first, 'reply': result['reply']})
                self.assertIn(expected, result['reply'])
                self.assertNotIn(absent, result['reply'])
                self.assertEqual(self.planner.calls, [])

    def test_capture_span_keeps_the_recorded_day_and_reports_undated_items(self):
        self.mutate("UPDATE assets SET taken_at='2032-02-29T00:10:00+08:00' WHERE id=101")
        self.mutate("UPDATE assets SET taken_at='2032-02-30' WHERE id=103")
        self.mutate("UPDATE assets SET taken_at='2015-04-30' WHERE id IN (201,999)")
        with self.connection() as db:
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        for ask in (self.turn, self.intent):
            first = ask('Find photos').json()
            self.assertEqual(first['total'], 2)
            english = ask('When did we take these photos?', context=first['context']).json()
            chinese = ask('这些照片都是哪天拍的？', context=first['context']).json()
            self.assertIn('February 29, 2032', english['reply'])
            self.assertIn('One has no recorded date', english['reply'])
            self.assertIn('2032年2月29日', chinese['reply'])
            self.assertIn('1 张没有记录拍摄日期', chinese['reply'])
            for result in (english, chinese):
                self.assertEqual(result, {**first, 'reply': result['reply']})
                for excluded in ('2015', '2032-02-30', 'February 28', '2月28日', 'red coat', 'generated'):
                    self.assertNotIn(excluded, result['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_about_followups_use_explicit_filters_in_both_versions(self):
        for version in (2, 3):
            def ask(text, context=None):
                response = (self.intent(text, context) if version == 3 else
                            self.turn(text, context=context))
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['version'], version)
                self.assertIsNone(result['effect'])
                return result

            first = ask('find photos of Sample Child in September 2032')
            self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
            oct_date = {'from': '2032-10-01', 'to': '2032-10-31'}
            for question, update in (
                    ('What about videos?', {'media': ['video']}),
                    ('有没有视频', {'media': ['video']}),
                    ('那还有视频吗？', {'media': ['video']}),
                    ('有视频吗', {'media': ['video']}),
                    ('Any videos?', {'media': ['video']}),
                    ('Are there any videos?', {'media': ['video']}),
                    ('Then videos', {'media': ['video']}),
                    ('Do we have any videos?', {'media': ['video']}),
                    ('Do you have videos too?', {'media': ['video']}),
                    ('Are there any videos from that month?', {'media': ['video']}),
                    ('那个月有视频吗？', {'media': ['video']}),
                    ('只看那个月的视频', {'media': ['video']}),
                    ('What about videos from that month?', {'media': ['video']}),
                    ('How about the next month?', {'date': oct_date}),
                    ('October instead', {'date': oct_date}),
                    ('不对，是十月', {'date': oct_date}),
                    ('把月份换成十月份', {'date': oct_date}),
                    ('How about just the videos?', {'media': ['video']}),
                    ('What about her videos?', {'media': ['video']}),
                    ('How about October?', {'date': oct_date}),
                    ('那下一个月呢？', {'date': oct_date})):
                with self.subTest(version=version, question=question):
                    result = ask(question, first['context'])
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters'], {**first['filters'], **update})
                    self.assertEqual(result['items'], [])
                    if question == 'Any videos?':
                        for words in ('Do we have any photos?', '有照片吗？', 'Any pictures?'):
                            with self.subTest(words=words):
                                restored = ask(words, result['context'])
                                self.assertEqual(restored['filters'], first['filters'])
                                self.assertEqual(restored['items'], first['items'])
                    back = ask('How about September photos?', result['context'])
                    self.assertEqual(back['filters'], first['filters'])
                    self.assertEqual(back['items'], first['items'])
        self.assertEqual(self.planner.calls, [])

    def test_spoken_corrections_carry_context_across_empty_results_without_inference(self):
        self.mutate("UPDATE assets SET taken_at='2024-09-15' WHERE id=102")
        self.mutate("UPDATE assets SET taken_at='2024-09-02' WHERE id=103")
        with self.connection() as db:
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        for ask in (self.turn, self.intent):
            context = None
            for words, month, media, people, ids in (
                    ('找2024年9月示例儿童的照片', '09', ['image'], True, ['103']),
                    ('我想看同一个月的视频', '09', ['video'], True, []),
                    ('去掉人物限制', '09', ['video'], False, ['102']),
                    ('change that to October', '10', ['video'], False, []),
                    ('再早一个月呢', '09', ['video'], False, ['102']),
                    ('Show both photos and videos', '09', ['image', 'video'], False, ['103', '102']),
                    ('same dates but videos', '09', ['video'], False, ['102'])):
                with self.subTest(version=ask.__name__, words=words):
                    response = ask(words, context=context)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters']['date']['from'], f'2024-{month}-01')
                    self.assertEqual(result['filters']['media'], media)
                    self.assertEqual('people' in result['filters'], people)
                    self.assertEqual([item['id'] for item in result['items']], ids)
                    self.assertIsNone(result['effect'])
                    context = result['context']
        self.assertEqual(self.planner.calls, [])

    def test_recap_and_show_me_use_only_the_current_cards(self):
        for ask in (self.turn, self.intent):
            first = ask('找照片').json()
            context = first['context']
            self.assertGreaterEqual(len(first['items']), 2)
            for words in ('What did you find?', '刚才找到了什么？', 'Can you summarize the results?'):
                with self.subTest(version=ask.__name__, words=words):
                    summary = ask(words, context=context).json()
                    self.assertEqual(summary['kind'], 'results', summary)
                    self.assertEqual(summary['context'], context)
                    self.assertEqual(summary['items'], first['items'])
                    self.assertIsNone(summary['effect'])
            for words, position in (('show me the first one', 0), ('帮我看看第一张', 0),
                                    ('Could you show us the second photo, please?', 1),
                                    ('麻烦你打开第二张照片吧', 1)):
                with self.subTest(version=ask.__name__, words=words):
                    opened = ask(words, context=context).json()
                    self.assertEqual(opened['effect'], {'type': 'open_asset', 'asset_id': first['items'][position]['id']})
                    self.assertEqual(opened['context'], context)
            for words in ('show me the first video', '帮我看看第二段视频', 'show me the twentieth one'):
                wrong = ask(words, context=context).json()
                self.assertEqual(wrong['kind'], 'clarification')
                self.assertIsNone(wrong['effect'])
                self.assertEqual(wrong['context'], context)
            stale = {**context, 'visible_ids': list(reversed(context['visible_ids']))}
            self.assertEqual(ask('show me the first one', context=stale).status_code, 409)
            self.assertEqual(ask('帮我看看第一张').json()['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_named_month_keeps_the_person_and_year_or_clarifies_a_conflict(self):
        for ask in (self.turn, self.intent):
            first = ask('Find photos of Sample Child in September 2032').json()
            for words in ('还是九月份，只看视频', 'Keep September, videos only'):
                live = ask(words, context=first['context']).json()
                self.assertEqual(live['kind'], 'results', live)
                self.assertEqual(live['filters'], {**first['filters'], 'media': ['video']})
            for words in ('还是八月份，只看视频', 'Keep October, videos only'):
                refused = ask(words, context=first['context']).json()
                self.assertEqual((refused['kind'], refused['context'], refused['effect']),
                                 ('clarification', first['context'], None))
        self.assertEqual(self.planner.calls, [])

    def test_bilingual_turns_use_the_last_result_to_switch_media_and_move_months(self):
        self.mutate("UPDATE assets SET taken_at='2024-09-15' WHERE id=102")
        self.mutate("UPDATE assets SET taken_at='2024-09-02' WHERE id=103")
        self.mutate("UPDATE assets SET taken_at='2024-10-15' WHERE id=101")
        with self.connection() as db:
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        september = {'from': '2024-09-01', 'to': '2024-09-30'}
        october = {'from': '2024-10-01', 'to': '2024-10-31'}
        for ask in (self.turn, self.intent):
            context = None
            for words, date, media, ids in (
                    ('找2024年9月的照片', september, 'image', ['103']),
                    ('还是九月份，只看视频', september, 'video', ['102']),
                    ('Stick with September, just photos', september, 'image', ['103']),
                    ('Show me videos instead', september, 'video', ['102']),
                    ('再换回照片', september, 'image', ['103']),
                    ('只看视频', september, 'video', ['102']),
                    ('Back to photos', september, 'image', ['103']),
                    ('下个月呢', october, 'image', ['101']),
                    ('What about videos from the previous month?', september, 'video', ['102']),
                    ('换回照片', september, 'image', ['103']),
                    ('下一月呢', october, 'image', ['101']),
                    ('Can we switch to videos?', october, 'video', []),
                    ('那上一个月的照片呢？', september, 'image', ['103'])):
                with self.subTest(ask=ask.__name__, words=words):
                    response = ask(words, context=context)
                    self.assertEqual(response.status_code, 200, response.text)
                    turn = response.json()
                    self.assertEqual(turn['kind'], 'results', turn)
                    self.assertEqual(turn['filters'], {'date': date, 'media': [media]})
                    self.assertEqual([item['id'] for item in turn['items']], ids)
                    self.assertIsNone(turn['effect'])
                    context = turn['context']
        self.assertEqual(self.planner.calls, [])

    def test_stateless_history_request_preserves_verified_results_without_scene_planning(self):
        for ask in (self.turn, self.intent):
            first = ask('find photos in September 2032').json()
            self.assertEqual(first['context']['visible_ids'], ['103', '101'])
            for words, hint in (('show me the previous results', 'private conversation'),
                                ('回到上次有结果的搜索', '私密对话')):
                with self.subTest(ask=ask.__name__, words=words):
                    result = ask(words, context=first['context']).json()
                    self.assertEqual(result['kind'], 'clarification')
                    self.assertIn(hint, result['reply'])
                    for field in ('context', 'filters', 'items', 'total', 'has_more'):
                        self.assertEqual(result[field], first[field])
                    self.assertIsNone(result['effect'])
                    empty = ask(words).json()
                    self.assertIsNone(empty['context'])
                    self.assertEqual(empty['items'], [])
                    changed = dict(first['context'], visible_ids=['101', '103'])
                    self.assertEqual(ask(words, context=changed).status_code, 409)
        self.assertEqual(self.planner.calls, [])

    def test_both_requires_a_private_comparison_or_explicit_types(self):
        for ask in (self.turn, self.intent):
            self.assertIsNone(ask('Show me both').json()['context'])
            first = ask('find photos in September 2032').json()
            for words in ('Could we see both?', '两种都看看吧'):
                with self.subTest(ask=ask.__name__, words=words):
                    result = ask(words, context=first['context']).json()
                    self.assertEqual((result['kind'], result['context'], result['items']),
                                     ('clarification', first['context'], first['items']))
                    self.assertIsNone(result['effect'])
            both = ask('Can you include videos as well?', context=first['context']).json()
            self.assertEqual(both['filters'], {**first['filters'], 'media': ['image', 'video']})
            self.assertIn('2 photos and 0 videos', both['reply'])
            self.assertNotIn('_media_counts', both)
        self.assertEqual(self.planner.calls, [])

    def test_counted_steps_move_between_real_matches_without_calling_the_scene_model(self):
        self.mutate("UPDATE assets SET taken_at='2024-02-29' WHERE id=102")
        self.mutate("UPDATE assets SET taken_at='2023-12-02' WHERE id=103")
        self.mutate("UPDATE assets SET taken_at='2024-03-02' WHERE id=101")
        with self.connection() as db:
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        for ask in (self.turn, self.intent):
            context = None
            for words, start, end, ident in (
                    ('找2023年12月的照片', '2023-12-01', '2023-12-31', '103'),
                    ('那再往后两个月的视频呢？', '2024-02-01', '2024-02-29', '102'),
                    ('What about photos from two months earlier?', '2023-12-01', '2023-12-31', '103'),
                    ('Find photos on March 2, 2024', '2024-03-02', '2024-03-02', '101'),
                    ('往前两天的视频', '2024-02-29', '2024-02-29', '102'),
                    ('How about photos from two days later?', '2024-03-02', '2024-03-02', '101')):
                with self.subTest(ask=ask.__name__, words=words):
                    response = ask(words, context=context)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()
                    self.assertEqual(result['kind'], 'results', result)
                    self.assertEqual(result['filters']['date'], {'from': start, 'to': end})
                    self.assertEqual([item['id'] for item in result['items']], [ident])
                    self.assertIsNone(result['effect'])
                    context = result['context']
        self.assertEqual(self.planner.calls, [])

    def test_media_question_starts_a_search_then_only_changes_the_type(self):
        for ask in (self.intent, self.turn):
            for words in ('有没有视频', 'Any videos?', 'Do we have videos?', '有视频吗？'):
                with self.subTest(ask=ask.__name__, words=words):
                    first = ask(words).json()
                    self.assertEqual(first['kind'], 'results', first)
                    self.assertEqual(first['filters'], {'media': ['video']})
                    self.assertEqual([x['id'] for x in first['items']], ['102'])
                    photos = ask('还有照片吗？', context=first['context']).json()
                    self.assertEqual(photos['filters'], {'media': ['image']})
                    self.assertNotIn('102', [x['id'] for x in photos['items']])
        self.assertEqual(self.planner.calls, [])

    def test_year_comparisons_preserve_people_and_media_across_empty_results(self):
        for version in (2, 3):
            ask = self.intent if version == 3 else self.turn
            initial = ask('find photos of Sample Child in September 2032').json()
            for words in ('上一年的同月', 'the same month the previous year'):
                with self.subTest(version=version, words=words):
                    past = ask(words, context=initial['context']).json()
                    self.assertEqual(past['kind'], 'results', past)
                    self.assertEqual(past['filters'], {**initial['filters'],
                        'date': {'from': '2031-09-01', 'to': '2031-09-30'}})
                    self.assertEqual(past['items'], [])
                    restored = ask('那下一年同月呢？', context=past['context']).json()
                    self.assertEqual(restored['filters'], initial['filters'])
                    self.assertEqual(restored['items'], initial['items'])
                    self.assertIsNone(restored['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_single_day_dialogue_switches_media_and_keeps_the_authorized_capture_day(self):
        self.mutate("UPDATE assets SET taken_at='2032-02-29', mime='video/mp4' WHERE id IN (102, 201)")
        with self.connection() as db:
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        for turn in (self.turn, self.intent):
            with self.subTest(version=turn.__name__):
                initial = turn('find photos on 2032-03-01').json()
                leap = turn('那前一天呢？', context=initial['context']).json()
                self.assertEqual(leap['kind'], 'results', leap)
                self.assertEqual(leap['filters'], {
                    'media': ['image'], 'date': {'from': '2032-02-29', 'to': '2032-02-29'}})
                videos = turn('videos from that day', context=leap['context']).json()
                self.assertEqual(videos['filters'], {**leap['filters'], 'media': ['video']})
                self.assertEqual([item['id'] for item in videos['items']], ['102'])
                back = turn('photos on the next day', context=videos['context']).json()
                self.assertEqual(back['filters'], initial['filters'])
                month = turn('find photos in March 2032').json()
                for words, guidance in (('the day before', 'one day'), ('那后一天呢', '选定一天')):
                    refused = turn(words, context=month['context']).json()
                    self.assertEqual(refused['kind'], 'clarification', refused)
                    self.assertEqual(refused['context'], month['context'])
                    self.assertIn(guidance, refused['reply'])
                quoted = turn('find photos containing "the next day"').json()
                self.assertEqual(quoted['filters'], {'media': ['image'], 'text': 'the next day'})
        self.assertEqual(self.planner.calls, [])

    def test_day_references_cannot_discard_extra_conditions(self):
        initial = self.intent('find photos of Sample Child on 2032-03-01').json()
        for words in ('the previous day red coat', '再往前一天 红外套', 'the next day and share them'):
            with self.subTest(words=words):
                refused = self.intent(words, initial['context']).json()
                self.assertEqual(refused['kind'], 'clarification', refused)
                self.assertEqual(refused['context'], initial['context'])
                self.assertEqual(refused['filters'], initial['filters'])
                self.assertIsNone(refused['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_named_period_parts_are_one_date_before_week_and_year_parsing(self):
        for ask in (self.turn, self.intent):
            for words, year, start, end in (
                    ('Find photos in the last week of February 2024', 2024, '02-23', '02-29'),
                    ('Find photos in the first week of September 2032', 2032, '09-01', '09-07'),
                    ('找去年九月下旬的照片', 2032, '09-21', '09-30'),
                    ('找 2024 年 2 月下旬的照片', 2024, '02-21', '02-29'),
                    ('找2024年上半年的照片', 2024, '01-01', '06-30'),
                    ('Find photos from the second half of 2024', 2024, '07-01', '12-31')):
                with self.subTest(ask=ask.__name__, words=words):
                    body = ask(words).json()
                    self.assertEqual(body['kind'], 'results', body)
                    self.assertEqual(body['filters'], {'date': {'from': f'{year}-{start}',
                                                               'to': f'{year}-{end}'},
                                                       'media': ['image']})
        self.assertEqual(self.planner.calls, [])

    def test_period_parts_keep_the_search_through_empty_results_in_both_protocols(self):
        for ask in (self.turn, self.intent):
            first = ask('Find photos of Sample Child in September 2032').json()
            current = first
            for words, start, end, media, ids in (
                    ('九月下旬呢', '21', '30', 'image', []),
                    ('How about the first week?', '01', '07', 'image', ['103', '101']),
                    ('第二周的视频呢', '08', '14', 'video', []),
                    ('show me photos from the first week', '01', '07', 'image', ['103', '101'])):
                with self.subTest(ask=ask.__name__, words=words):
                    current = ask(words, context=current['context']).json()
                    self.assertEqual(current['kind'], 'results', current)
                    self.assertEqual(current['filters'], {**first['filters'], 'media': [media],
                        'date': {'from': '2032-09-' + start, 'to': '2032-09-' + end}})
                    self.assertEqual([item['id'] for item in current['items']], ids)
                    self.assertIsNone(current['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_period_parts_keep_scene_filters_and_refuse_partial_span_masking(self):
        first = self.intent('find photos in September 2032 playing in snow').json()
        self.assertIn('descriptive', first['filters'])
        self.planner.calls.clear()
        current = self.intent('只看第一周', context=first['context']).json()
        self.assertEqual(current['filters'], {**first['filters'],
                         'date': {'from': '2032-09-01', 'to': '2032-09-07'}})
        for words in ('只看第一周，再删除', 'the first week and share them', 'second week red coat'):
            refused = self.intent(words, context=current['context']).json()
            self.assertNotEqual(refused['kind'], 'results', refused)
            self.assertEqual(refused['context'], current['context'])
            self.assertIsNone(refused['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_adjacent_month_followups_keep_descriptive_search_without_provider_calls(self):
        initial = self.intent(
            'find photos of Sample Child and Sample Adult at Example region in October 2032 playing in snow').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['items'], [])
        self.assertEqual(initial['filters']['descriptive']['concepts'][0]['surface'], 'playing in snow')
        self.assertEqual(len(self.planner.calls), 1)
        self.planner.calls.clear()
        shifted = self.intent('再往前一个月', initial['context']).json()
        self.assertEqual(shifted['kind'], 'results', shifted)
        self.assertEqual(shifted['filters'], {
            **initial['filters'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        self.assertEqual([item['id'] for item in shifted['items']], ['103'])
        videos = self.intent('Do we have videos too?', shifted['context']).json()
        self.assertEqual(videos['kind'], 'results', videos)
        self.assertEqual(videos['filters'], {**shifted['filters'], 'media': ['video']})
        self.assertEqual(videos['items'], [])
        photos = self.intent('再换回照片', videos['context']).json()
        self.assertEqual(photos['filters'], shifted['filters'])
        self.assertEqual(photos['items'], shifted['items'])
        later = self.intent('Do we have videos from the following month?', photos['context']).json()
        self.assertEqual(later['filters'], {**initial['filters'], 'media': ['video']})
        self.assertEqual(later['items'], [])
        back = self.intent('The following month', shifted['context']).json()
        self.assertEqual(back['kind'], 'results', back)
        self.assertEqual(back['filters'], initial['filters'])
        self.assertEqual(back['items'], [])

        for words in ('the following month red coat', '再往前一个月 红外套', 'the following month and share them'):
            with self.subTest(words=words):
                refused = self.intent(words, shifted['context']).json()
                self.assertEqual(refused['kind'], 'clarification', refused)
                self.assertEqual(refused['context'], shifted['context'])
                self.assertEqual(refused['filters'], shifted['filters'])
                self.assertIsNone(refused['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_scene_proposals_cannot_create_a_calendar_command(self):
        initial = self.intent('find photos in October 2032').json()
        self.assertEqual(initial['kind'], 'results', initial)
        # Removing the proposed scene yields a different utterance that would
        # otherwise become a calendar command. The original cannot authorize it.
        for words in ('the month before red coat that', 'the month after\u3000red coat\u3000that',
                      'the next red coat month', 'videos from that red coat month',
                      'the previous red coat day', 'videos from that red coat day',
                      'October red coat instead', 'the same red coat month in 2024',
                      'the same red coat month the previous year', 'the same red coat month last year',
                      'ｔｈｅ month before red coat that'):
            with self.subTest(words=words):
                self.planner.calls.clear()
                refused = self.intent(words, initial['context']).json()
                self.assertEqual(len(self.planner.calls), 1)
                self.assertEqual(refused['kind'], 'clarification', refused)
                self.assertEqual(refused['context'], initial['context'])
                self.assertEqual(refused['filters'], initial['filters'])
                self.assertIsNone(refused['effect'])

    def test_adjacent_month_http_clarifies_an_ambiguous_anchor_and_keeps_quotes_literal(self):
        self.mutate("UPDATE assets SET taken_at='2032-02-29', mime='video/mp4' WHERE id IN (102, 201)")
        with self.connection() as db:
            index = reviewed(AccessService(db, clock=lambda: NOW))
        child, adult = index.people
        self.install(replace(index, people=(
            replace(child, aliases=(*child.aliases, 'following month')), adult)))
        for turn in (self.turn, self.intent):
            with self.subTest(version=turn.__name__):
                no_context = turn('the month before that').json()
                self.assertEqual(no_context['kind'], 'clarification', no_context)
                self.assertIsNone(no_context['context'])

                first = turn('find videos in January 2032').json()
                self.assertEqual(first['kind'], 'results', first)
                self.assertEqual(first['items'], [])
                february = turn('下一个月呢', context=first['context']).json()
                self.assertEqual(february['kind'], 'results', february)
                self.assertEqual(february['filters'], {
                    'media': ['video'], 'date': {'from': '2032-02-01', 'to': '2032-02-29'}})
                self.assertEqual([item['id'] for item in february['items']], ['102'])

                day = turn('find videos on 2032-02-29').json()
                self.assertEqual(day['kind'], 'results', day)
                for words, guidance in (('the month before that', 'one full'), ('下一个月呢', '完整的拍摄月份'),
                                        ('下一月呢', '完整的拍摄月份'), ('下个月呢', '完整的拍摄月份')):
                    refused = turn(words, context=day['context']).json()
                    self.assertEqual(refused['kind'], 'clarification', refused)
                    self.assertEqual(refused['context'], day['context'])
                    self.assertEqual(refused['items'], day['items'])
                    self.assertIn(guidance, refused['reply'])
                    self.assertIsNone(refused['effect'])

                ambiguous = turn('the following month', context=first['context']).json()
                self.assertEqual(ambiguous['kind'], 'clarification', ambiguous)
                self.assertEqual(ambiguous['context'], first['context'])
                self.assertIn('reviewed name', ambiguous['reply'])

                for words, literal in (('find photos containing "the following month"', 'the following month'),
                                       ('找包含“去年同期”的照片', '去年同期'),
                                       ('find photos containing "same month last year"', 'same month last year'),
                                       ('找包含“下一个月呢”的照片', '下一个月呢')):
                    quoted = turn(words, context=first['context']).json()
                    self.assertEqual(quoted['kind'], 'results', quoted)
                    self.assertEqual(quoted['filters'], {'media': ['image'], 'text': literal})
        self.assertEqual(self.planner.calls, [])

    def test_add_photos_or_videos_without_losing_the_current_date(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-01' WHERE id IN (102,201,?)", (MAXIMUM,))
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            self.install(reviewed(AccessService(db, clock=lambda: NOW)))
        for search_version, turn in ((2, self.turn), (3, self.intent)):
            first = turn('Find photos in September 2032').json()
            self.assertEqual(first['kind'], 'results', first)
            self.assertEqual([item['id'] for item in first['items']], ['103', '101'])
            date = first['filters']['date']
            videos = turn('Only videos', context=first['context']).json()
            self.assertEqual([item['id'] for item in videos['items']], ['102'])
            for words, prior in (
                ('Both photos and videos', first), ('照片和视频都要', first),
                ('Include videos too', first), ('视频也要', first),
                ('Photos too', videos), ('照片也要', videos),
            ):
                with self.subTest(search_version=search_version, words=words):
                    combined = turn(words, context=prior['context']).json()
                    self.assertEqual(combined['kind'], 'results', combined)
                    self.assertEqual(combined['filters'], {'date': date, 'media': ['image', 'video']})
                    self.assertEqual([item['id'] for item in combined['items']], ['103', '102', '101'])
                    self.assertIsNone(combined['effect'])
            no_context = turn('Both photos and videos').json()
            self.assertEqual(no_context['kind'], 'clarification')
            self.assertEqual(no_context['items'], [])
        child, adult = self.index.people
        self.install(replace(self.index, people=(replace(child, aliases=(*child.aliases, 'videos')), adult)))
        first = self.intent('Find photos in September 2032').json()
        ambiguous = self.intent('Include videos too', context=first['context']).json()
        self.assertEqual(ambiguous['kind'], 'clarification')
        self.assertEqual(ambiguous['context'], first['context'])
        self.assertEqual(ambiguous['filters'], first['filters'])
        self.assertEqual(self.planner.calls, [])

    def test_ready_and_clarifying_plans_revalidate_after_planning_before_return(self):
        original_plan = search_intent.plan_query
        original_call = SearchRuntime.call
        with self.connection() as db:
            original_caption = db.execute('SELECT text FROM captions WHERE id=1').fetchone()[0]
        for ready, words in ((True, 'find photos playing in snow'),
                             (False, 'find photos in an unknown place')):
            for changed in ('source', 'membership'):
                calls = []
                plans = []

                def counted(runtime, operation, *args, **kwargs):
                    calls.append(operation)
                    return original_call(runtime, operation, *args, **kwargs)

                def change_after_plan(*args, **kwargs):
                    plan = original_plan(*args, **kwargs)
                    plans.append(plan.status)
                    if changed == 'source':
                        self.mutate("UPDATE captions SET text='changed after completed plan' WHERE id=1")
                    else:
                        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
                    return plan

                with self.subTest(ready=ready, changed=changed):
                    try:
                        with patch.object(SearchRuntime, 'call', counted), \
                             patch.object(search_intent, 'plan_query', change_after_plan):
                            response = self.intent(words)
                        self.assertEqual(plans, ['ready' if ready else 'clarification'])
                        self.assertEqual(response.status_code, 409 if changed == 'source' else 401,
                                         response.text)
                        self.assertNotIn('items', response.json())
                        self.assertEqual(calls, ['entities', 'search' if ready else 'presentation'])
                    finally:
                        self.mutate('UPDATE captions SET text=? WHERE id=1', (original_caption,))
                        self.mutate("UPDATE access_memberships SET status='approved' WHERE account_id='one'")

    def test_refinement_rechecks_membership_and_source_after_combined_replay(self):
        current = self.intent('Find photos in September 2032').json()['context']
        original_call = SearchRuntime.call
        calls = []
        def change_after_page(runtime, operation, *args, **kwargs):
            calls.append(operation)
            result = original_call(runtime, operation, *args, **kwargs)
            if operation == 'search_and_entities':
                self.mutate(change)
            return result

        for change, undo, status in (
                ("UPDATE access_stories SET revision=2 WHERE id='note-101'",
                 "UPDATE access_stories SET revision=1 WHERE id='note-101'", 409),
                ("UPDATE access_memberships SET status='revoked' WHERE account_id='one'",
                 "UPDATE access_memberships SET status='approved' WHERE account_id='one'", 401)):
            with self.subTest(status=status), patch.object(SearchRuntime, 'call', change_after_page):
                try:
                    calls.clear()
                    response = self.intent('只看视频', current)
                    self.assertEqual(calls, ['search_and_entities', 'search'])
                    self.assertEqual(response.status_code, status, response.text)
                    self.assertNotIn('items', response.json())
                    self.assertNotIn('_turn_entities', response.text)
                finally:
                    self.mutate(undo)
        self.assertEqual(self.planner.calls, [])

    def test_conflicting_ready_continuation_revalidates_before_early_refusal(self):
        original_plan = search_intent.plan_query
        original_call = SearchRuntime.call
        with self.connection() as db:
            original_caption = db.execute('SELECT text FROM captions WHERE id=1').fetchone()[0]
        runtime = SearchRuntime(self.discovery_runtime, search_version=3, intent_planner=self.planner)
        binding = self.intent('find photos in September 2032').json()['context']['binding']
        for changed, error in (('none', assistant_module.AssistantChanged),
                               ('source', d.DiscoveryChanged), ('membership', AccessDenied)):
            calls = []

            def counted(engine, operation, *args, **kwargs):
                calls.append(operation)
                return original_call(engine, operation, *args, **kwargs)

            def change_after_plan(*args, **kwargs):
                plan = original_plan(*args, **kwargs)
                self.assertEqual(plan.status, 'ready')
                if changed == 'source':
                    self.mutate("UPDATE captions SET text='changed after continuation plan' WHERE id=1")
                elif changed == 'membership':
                    self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
                return plan

            with self.subTest(changed=changed):
                try:
                    with patch.object(SearchRuntime, 'call', counted), \
                         patch.object(search_intent, 'plan_query', change_after_plan), self.assertRaises(error):
                        assistant_module._turn(runtime, TOKEN, 'family-a',
                            'find photos in September 2032', None, lambda: NOW,
                            continuation={'binding': binding,
                                          'date': {'from': '2020-01-01', 'to': '2020-12-31'}})
                    self.assertEqual(calls, ['entities', 'presentation'])
                finally:
                    self.mutate('UPDATE captions SET text=? WHERE id=1', (original_caption,))
                    self.mutate("UPDATE access_memberships SET status='approved' WHERE account_id='one'")

    def test_bilingual_concepts_retrieve_current_evidence_under_all_hard_filters(self):
        for query in ('find photos of Sample Child playing in snow red coat in September 2032',
                      '找示例儿童2032年9月玩雪红外套的照片',
                      'find示例儿童2032年9月玩雪red coat的photos'):
            with self.subTest(query=query):
                response = self.intent(query)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual((result['version'], result['kind']), (3, 'results'), result)
                self.assertEqual(result['context']['search_version'], 3)
                self.assertEqual(result['filters']['people'], {'ids': ['301'], 'match': 'any'})
                self.assertEqual(result['filters']['media'], ['image'])
                self.assertEqual(result['filters']['date'], {'from': '2032-09-01', 'to': '2032-09-30'})
                self.assertEqual({item['id'] for item in result['items']}, {'101', '103'})
                self.assertEqual(len(result['filters']['descriptive']['concepts']), 2)
                self.assertIsNone(result['effect'])
                self.assertNotIn('Foreign', str(result))

    def test_person_led_chinese_disposal_keeps_hard_filters_and_all_scene_requirements(self):
        self.planner.concepts = {
            '绿色卡片': ['绿色卡片', 'green card'],
            'green card': ['green card', '绿色卡片'],
            '放进': ['放进', 'put into'],
            '纸盒': ['纸盒', 'paper box'],
            'paper box': ['paper box', '纸盒'],
        }
        self.mutate("UPDATE captions SET text='绿色卡片放进纸盒。 A green card put into a paper box.' WHERE id=1")
        # Same objects without the requested action must not satisfy all clues.
        self.mutate("UPDATE captions SET text='绿色卡片和纸盒。 A green card and a paper box.' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        for query in (
            '找示例儿童把绿色卡片放进纸盒的2032年9月照片包含“secret memory phrase”',
            'find Sample Child 把 green card 放进 paper box 的 photos in September 2032 containing "secret memory phrase"',
        ):
            with self.subTest(query=query):
                before = len(self.planner.calls)
                response = self.intent(query)
                self.assertEqual(200, response.status_code, response.text)
                result = response.json()
                self.assertEqual('results', result['kind'], result)
                self.assertEqual(['101'], [item['id'] for item in result['items']])
                self.assertEqual({'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                                  'date': {'from': '2032-09-01', 'to': '2032-09-30'},
                                  'text': 'secret memory phrase'},
                                 {k: v for k, v in result['filters'].items() if k != 'descriptive'})
                self.assertEqual(3, len(result['filters']['descriptive']['concepts']))
                self.assertEqual(before + 1, len(self.planner.calls))
                self.assertIsNone(result['effect'])
                unsupported = self.intent(query.replace('放进', '悄悄放进'), result['context']).json()
                self.assertEqual('clarification', unsupported['kind'], unsupported)
                self.assertEqual([], unsupported['items'])

        self.planner.calls.clear()
        denied = self.intent('找示例儿童把绿色卡片放进纸盒的照片', token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.assertEqual([], self.planner.calls)

    def test_complete_object_boundary_retrieves_actions_without_widening_scope(self):
        self.planner.concepts = {'手套': ['手套', 'gloves'],
                                 '放进': ['放进', 'put into'],
                                 '纸盒': ['纸盒', 'paper box']}
        self.mutate("UPDATE captions SET text='手套放进纸盒。 Gloves put into a paper box.' WHERE id=1")
        self.mutate("UPDATE captions SET text='手套和纸盒。 Gloves and a paper box.' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        for query in (
            '找示例儿童把手套放进纸盒的2032年9月照片',
            'find Sample Child 把手套放进纸盒的 photos in September 2032',
        ):
            with self.subTest(query=query):
                before = len(self.planner.calls)
                result = self.intent(query).json()
                self.assertEqual('results', result['kind'], result)
                self.assertEqual(['101'], [item['id'] for item in result['items']])
                self.assertEqual({'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                                  'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
                                 {k: v for k, v in result['filters'].items() if k != 'descriptive'})
                self.assertEqual(['手套', '放进', '纸盒'],
                                 [c['surface'] for c in result['filters']['descriptive']['concepts']])
                self.assertEqual(before + 1, len(self.planner.calls))
                self.assertIsNone(result['effect'])

                for unresolved in (query.replace('手套', '两副手套'),
                                   query.replace('手套', '手套筒'),
                                   query.replace('放进', '悄悄放进')):
                    # A bare follow-up refines the saved scope; an explicit
                    # find/找 opener deliberately starts a separate search.
                    followup = (unresolved[1:] if unresolved.startswith('找')
                                else unresolved.removeprefix('find '))
                    failed = self.intent(followup, result['context']).json()
                    self.assertEqual('clarification', failed['kind'], failed)
                    self.assertEqual(result['items'], failed['items'])
                    self.assertEqual(result['context'], failed['context'])
                    self.assertEqual(result['filters'], failed['filters'])

        literal = self.intent('找示例儿童把手套放进纸盒的2032年9月照片包含“secret memory phrase”').json()
        self.assertEqual('results', literal['kind'], literal)
        self.assertEqual('secret memory phrase', literal['filters']['text'])
        self.assertEqual(['101'], [item['id'] for item in literal['items']])
        self.planner.calls.clear()
        denied = self.intent('找示例儿童把手套放进纸盒的照片', token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.assertEqual([], self.planner.calls)

    def test_description_alone_is_a_readonly_search_and_quotes_remain_an_independent_literal(self):
        found = self.intent('playing in snow red coat').json()
        self.assertEqual(found['kind'], 'results', found)
        self.assertEqual({item['id'] for item in found['items']}, {'101', '103'})
        literal = self.intent('find photos playing in snow red coat containing "secret memory phrase"').json()
        self.assertEqual(literal['kind'], 'results', literal)
        self.assertEqual(literal['filters']['text'], 'secret memory phrase')
        self.assertEqual([item['id'] for item in literal['items']], ['101'])
        calls = len(self.planner.calls)
        refined = self.intent('September 2032', literal['context']).json()
        self.assertEqual(refined['kind'], 'results', refined)
        self.assertEqual(refined['filters']['text'], literal['filters']['text'])
        self.assertEqual(refined['filters']['descriptive'], literal['filters']['descriptive'])
        self.assertEqual(len(self.planner.calls), calls)

    def test_negated_scene_evidence_is_excluded_while_quoted_text_remains_literal(self):
        self.mutate("UPDATE captions SET text='Not playing in snow wearing a red coat.' WHERE id=1")
        self.mutate("UPDATE captions SET text='没有在雪地玩，也没穿红外套。' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        scene = self.intent('find photos of Sample Child playing in snow red coat in September 2032')
        self.assertEqual(scene.status_code, 200, scene.text)
        self.assertEqual(scene.json()['kind'], 'results')
        self.assertEqual(scene.json()['items'], [])
        self.assertEqual(scene.json()['total'], 0)
        literal = self.intent('find photos containing "Not playing in snow"')
        self.assertEqual(literal.status_code, 200, literal.text)
        self.assertEqual([item['id'] for item in literal.json()['items']], ['101'])
        self.assertIsNone(literal.json()['effect'])

    def test_model_cannot_consume_reviewed_names_dates_media_or_unknown_residue(self):
        for surface in ('Sample Child', 'September 2032', 'photos'):
            with self.subTest(surface=surface):
                self.planner.concepts = {surface: ['playing in snow']}
                result = self.intent('find photos of Sample Child in September 2032').json()
                # A complete deterministic query needs no model at all.
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(self.planner.calls, [])
                result = self.intent('find photos of Sample Child in September 2032 unknown clue').json()
                self.assertEqual(result['kind'], 'clarification', result)
                self.assertIsNone(result['context'])
                self.assertEqual(result['items'], [])
                self.planner.calls.clear()
        self.planner.concepts = {'playing in snow': ['playing in snow']}
        result = self.intent('find photos playing in snow unfamiliar extra condition').json()
        self.assertEqual(result['kind'], 'clarification', result)
        self.assertEqual(result['items'], [])

    def test_provider_outage_keeps_scope_and_source_changes_during_planning_withhold_results(self):
        initial = self.intent('find photos in September 2032').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.planner.failure = True
        result = self.intent('red coat', initial['context']).json()
        self.assertEqual(result['kind'], 'clarification', result)
        self.assertEqual(result['context'], initial['context'])
        self.assertEqual(result['filters'], initial['filters'])
        self.planner.failure = False
        self.planner.before_reply = lambda: self.mutate("UPDATE captions SET text='changed synthetic source' WHERE id=1")
        changed = self.intent('playing in snow')
        self.assertEqual(changed.status_code, 409, changed.text)

    def test_membership_is_checked_before_provider_and_rechecked_after_it(self):
        denied = self.intent('playing in snow', token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.assertEqual(self.planner.calls, [])
        self.planner.before_reply = lambda: self.mutate(
            "UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.intent('playing in snow')
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('playing in snow', denied.text)

    def test_v3_is_explicit_and_unconfigured_servers_keep_v2_available(self):
        self.app.state.assistant_intent_planner = None
        response = self.intent('playing in snow')
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(response.json()['error'], 'search_version_unsupported')
        legacy = self.turn('find photos').json()
        self.assertEqual(legacy['version'], 2)
        self.assertNotIn('descriptive', legacy['filters'])

    def test_conversational_openings_are_new_searches_and_do_not_require_a_model_for_hard_filters(self):
        for query in ('I am looking for photos of Sample Adult',
                      '  I’m looking for photos of Sample Adult',
                      'do we have photos of Sample Adult?', '我想看看示例成人的照片'):
            with self.subTest(query=query):
                result = self.intent(query).json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(result['filters'], {'media': ['image'],
                                                     'people': {'ids': ['302'], 'match': 'any'}})
                self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertEqual(self.planner.calls, [])

    def test_new_search_can_refresh_a_stale_snapshot_without_reusing_its_constraints(self):
        initial = self.intent('find photos of Sample Adult').json()
        self.assertEqual(initial['kind'], 'results', initial)
        # A current-text projection invalidates old result bindings, while a
        # fresh independent search can still read the authorized library.
        self.mutate("UPDATE access_stories SET text='new generated fixture note' WHERE id='note-101'")
        stale = self.intent('September 2032', initial['context'])
        self.assertEqual(stale.status_code, 409, stale.text)
        for words in ('有没有视频', 'Any videos?'):
            stale = self.intent(words, initial['context'])
            self.assertEqual(stale.status_code, 409, stale.text)
        fresh = self.intent('find photos', initial['context'])
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['filters'], {'media': ['image']})

    def test_saved_v3_turn_recovery_retains_plan_without_calling_the_model_again(self):
        store = initialize_v2(self.database.parent.resolve() / 'intent-workspace.sqlite', clock=lambda: NOW)
        self.app.state.assistant_workspace_store = store
        self.app.state.assistant_workspace_healthy = True
        headers = {'Authorization': 'Bearer ' + TOKEN, 'X-PhotoHouse-Search-Version': '3'}
        base = '/assistant/workspace/v1'
        caps = self.client.get(base + '/capabilities?library_id=family-a', headers=headers)
        self.assertEqual(caps.status_code, 200, caps.text)
        self.assertEqual(caps.json()['search']['version'], 3)
        thread = self.client.post(base + '/threads', json={'library_id': 'family-a'},
                                  headers={'Authorization': 'Bearer ' + TOKEN}).json()['thread']['thread_id']
        rid = str(uuid.uuid4())
        submitted = self.client.post(f'{base}/threads/{thread}/turns', headers=headers,
            json={'library_id': 'family-a', 'request_id': rid, 'expected_revision': 0,
                  'text': 'find photos playing in snow red coat'})
        self.assertEqual(submitted.status_code, 200, submitted.text)
        result = submitted.json()['result']
        self.assertEqual((result['version'], result['kind']), (3, 'results'), result)
        calls = len(self.planner.calls)
        self.planner.failure = True
        recovered = self.client.get(f'{base}/threads/{thread}/requests/{rid}?library_id=family-a', headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result'], result)
        self.assertEqual(len(self.planner.calls), calls)
        self.mutate("UPDATE captions SET text='changed synthetic source' WHERE id=1")
        stale = self.client.get(f'{base}/threads/{thread}/requests/{rid}?library_id=family-a', headers=headers)
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_v3_readback_keeps_saved_v2_binding_and_protocol(self):
        store = initialize_v2(self.database.parent.resolve() / 'legacy-intent-workspace.sqlite', clock=lambda: NOW)
        self.app.state.assistant_workspace_store = store
        self.app.state.assistant_workspace_healthy = True
        base = '/assistant/workspace/v1'
        auth = {'Authorization': 'Bearer ' + TOKEN}
        thread = self.client.post(base + '/threads', json={'library_id': 'family-a'},
                                  headers=auth).json()['thread']['thread_id']
        rid = str(uuid.uuid4())
        response = self.client.post(f'{base}/threads/{thread}/turns',
            headers={**auth, 'X-PhotoHouse-Search-Version': '2'},
            json={'library_id': 'family-a', 'request_id': rid, 'expected_revision': 0,
                  'text': 'find photos of Sample Child in September 2032'})
        self.assertEqual(response.status_code, 200, response.text)
        original = response.json()['result']
        recovered = self.client.get(f'{base}/threads/{thread}/requests/{rid}?library_id=family-a',
                                    headers={**auth, 'X-PhotoHouse-Search-Version': '3'})
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result'], original)
        self.assertEqual(original['context']['search_version'], 2)
        self.assertEqual(self.planner.calls, [])

    def test_paired_scene_correction_retrieves_other_evidence_and_keeps_every_hard_filter(self):
        self.planner.concepts.update({'blue coat': ['blue coat', '蓝外套'],
                                      '蓝外套': ['blue coat', '蓝外套']})
        self.mutate("UPDATE captions SET text='示例儿童穿蓝外套在雪地玩' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        for query, correction, old, new in (
            ('find photos of Sample Child in September 2032 playing in snow red coat containing "海边"',
             'not red coat, but blue coat', 'red coat', 'blue coat'),
            ('找示例儿童2032年9月玩雪红外套的照片包含"海边"',
             '不是红外套，是蓝外套', '红外套', '蓝外套'),
            ('find示例儿童2032年9月玩雪red coat的photos包含"海边"',
             '不是red coat，是蓝外套', 'red coat', '蓝外套'),
        ):
            with self.subTest(correction=correction):
                initial = self.intent(query).json()
                self.assertEqual(initial['kind'], 'results', initial)
                self.assertEqual([item['id'] for item in initial['items']], ['101'])
                calls = len(self.planner.calls)
                response = self.intent(correction, initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual([item['id'] for item in result['items']], ['103'])
                self.assertEqual({k: v for k, v in result['filters'].items() if k != 'descriptive'},
                                 {k: v for k, v in initial['filters'].items() if k != 'descriptive'})
                before = initial['filters']['descriptive']['concepts']
                after = result['filters']['descriptive']['concepts']
                self.assertEqual(len(before), len(after))
                self.assertEqual([c for c in before if c['surface'] != old],
                                 [c for c in after if c['surface'] != new])
                self.assertEqual(len(self.planner.calls), calls + 1)
                self.assertEqual(self.planner.calls[-1][0], new)
                self.assertIsNone(result['effect'])

    def test_failed_scene_correction_preserves_scope_and_revalidates_authorization(self):
        self.planner.concepts['blue coat'] = ['blue coat', '蓝外套']
        initial = self.intent('find photos of Sample Child in September 2032 playing in snow red coat').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.planner.calls.clear()
        mismatch = self.intent('not green coat, but blue coat', initial['context']).json()
        self.assertEqual(mismatch['kind'], 'clarification', mismatch)
        self.assertEqual(mismatch['context'], initial['context'])
        self.assertEqual(mismatch['filters'], initial['filters'])
        self.assertEqual(self.planner.calls, [])
        self.planner.failure = True
        unavailable = self.intent('not red coat, but blue coat', initial['context']).json()
        self.assertEqual(unavailable['kind'], 'clarification', unavailable)
        self.assertEqual(unavailable['filters'], initial['filters'])
        self.assertEqual(unavailable['items'], initial['items'])
        self.assertEqual(len(self.planner.calls), 1)
        self.planner.failure = False
        calls = len(self.planner.calls)
        denied = self.intent('not red coat, but blue coat', initial['context'], token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.assertEqual(len(self.planner.calls), calls)
        self.planner.before_reply = lambda: self.mutate("UPDATE captions SET text='changed synthetic scene' WHERE id=1")
        changed = self.intent('not red coat, but blue coat', initial['context'])
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotIn('blue coat', changed.text)

    def test_additive_scene_clue_narrows_evidence_and_preserves_bilingual_hard_filters(self):
        # Give both eligible assets the reviewed Park tag and literal text, but
        # only the first caption contains the clue added in the conversation.
        self.mutate("UPDATE captions SET text='Sample Child playing in snow wearing a red coat birthday cake 海边' WHERE id=1")
        self.mutate("UPDATE captions SET text='示例儿童穿红外套在雪地玩 海边' WHERE id=2")
        self.mutate("INSERT INTO asset_tags(id,asset_id,tag_id,source) VALUES(7,101,501,'manual')")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)

        variants = (
            ('find photos of Sample Child in September 2032 at Example region Park '
             'containing "海边" playing in snow red coat',
             'also with birthday cake', 'birthday cake'),
            ('找示例儿童2032年9月在示例地区公园包含"海边"的玩雪红外套照片',
             '请再加上蛋糕线索', '蛋糕'),
            ('find示例儿童2032年9月at Example region Park containing "海边" '
             '玩雪red coat的photos',
             'please also add 蛋糕 clue', '蛋糕'),
        )
        for original_query, addition, surface in variants:
            with self.subTest(addition=addition):
                initial_response = self.intent(original_query)
                self.assertEqual(initial_response.status_code, 200, initial_response.text)
                initial = initial_response.json()
                self.assertEqual(initial['kind'], 'results', initial)
                self.assertEqual({item['id'] for item in initial['items']}, {'101', '103'})
                filters = initial['filters']
                self.assertEqual(filters['people'], {'ids': ['301'], 'match': 'any'})
                self.assertEqual(filters['date'], {'from': '2032-09-01', 'to': '2032-09-30'})
                self.assertEqual(filters['media'], ['image'])
                self.assertEqual(filters['tags']['ids'], ['501'])
                self.assertEqual(filters['locations'], ['601'])
                self.assertEqual(filters['text'], '海边')

                response = self.intent(addition, initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual([item['id'] for item in result['items']], ['101'])
                self.assertEqual(result['filters']['descriptive']['concepts'][:-1],
                                 filters['descriptive']['concepts'])
                self.assertEqual(result['filters']['descriptive']['concepts'][-1]['surface'],
                                 surface)
                self.assertEqual({key: value for key, value in result['filters'].items()
                                  if key != 'descriptive'},
                                 {key: value for key, value in filters.items()
                                  if key != 'descriptive'})
                self.assertIsNone(result['effect'])

    def test_additive_scene_clue_accepts_hard_only_context_and_rejects_unsafe_additions(self):
        self.mutate("UPDATE captions SET text='Sample Child playing in snow birthday cake' WHERE id=1")
        self.mutate("UPDATE captions SET text='示例儿童在雪地玩' WHERE id=2")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)

        hard_only = self.intent('find photos of Sample Child in September 2032').json()
        self.assertEqual(hard_only['kind'], 'results', hard_only)
        self.assertNotIn('descriptive', hard_only['filters'])
        self.assertEqual({item['id'] for item in hard_only['items']}, {'101', '103'})
        added = self.intent('also with birthday cake', hard_only['context']).json()
        self.assertEqual(added['kind'], 'results', added)
        self.assertEqual([item['id'] for item in added['items']], ['101'])
        self.assertEqual({key: value for key, value in added['filters'].items()
                          if key != 'descriptive'}, hard_only['filters'])

        with_existing = added
        for addition in ('also with birthday cake', 'add unfamiliar clue clue',
                         'add birthday cake red coat clue', 'add September 2032 clue',
                         'add "birthday cake" clue', 'add birthday cake and delete photos clue'):
            with self.subTest(addition=addition):
                response = self.intent(addition, with_existing['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertIn(result['kind'], ('clarification', 'unsupported'), result)
                self.assertEqual(result['context'], with_existing['context'])
                self.assertEqual(result['filters'], with_existing['filters'])
                self.assertEqual(result['items'], with_existing['items'])
                self.assertIsNone(result['effect'])
                if addition == 'also with birthday cake':
                    self.assertIn('already in the current search', result['reply'])

        chinese_addition = self.intent('请再加上蛋糕线索', hard_only['context']).json()
        self.assertEqual(chinese_addition['kind'], 'results', chinese_addition)
        duplicate_zh = self.intent('请再加上蛋糕线索', chinese_addition['context']).json()
        self.assertEqual(duplicate_zh['kind'], 'clarification', duplicate_zh)
        self.assertIn('当前查找已包含', duplicate_zh['reply'])
        unsupported_zh = self.intent('请再加上未知场景线索', chinese_addition['context']).json()
        self.assertEqual(unsupported_zh['kind'], 'clarification', unsupported_zh)
        self.assertIn('请一次补充一个场景线索', unsupported_zh['reply'])

        self.planner.concepts['我的孩子们在雪地玩'] = ['我的孩子们在雪地玩']
        calls = len(self.planner.calls)
        kinship = self.intent('请再加上我的孩子们在雪地玩线索', with_existing['context'])
        self.assertEqual(kinship.status_code, 200, kinship.text)
        self.assertEqual(kinship.json()['kind'], 'clarification', kinship.json())
        self.assertEqual(kinship.json()['context'], with_existing['context'])
        self.assertEqual(kinship.json()['filters'], with_existing['filters'])
        self.assertEqual(len(self.planner.calls), calls)

        no_context = self.intent('also with birthday cake')
        self.assertEqual(no_context.status_code, 200, no_context.text)
        self.assertIn(no_context.json()['kind'], ('clarification', 'unsupported'))
        self.assertIsNone(no_context.json()['context'])
        self.assertEqual(no_context.json()['items'], [])

        self.planner.concepts.update({
            'blue hat': ['blue hat'], 'red shoes': ['red shoes'],
            'holding a balloon': ['holding a balloon'],
            'yellow umbrella': ['yellow umbrella'],
        })
        self.mutate("UPDATE captions SET text='playing in snow red coat birthday cake blue hat red shoes holding a balloon' WHERE id=1")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        six_clues = self.intent('find photos playing in snow red coat birthday cake blue hat '
                                'red shoes holding a balloon').json()
        self.assertEqual(six_clues['kind'], 'results', six_clues)
        self.assertEqual(len(six_clues['filters']['descriptive']['concepts']), 6)
        calls = len(self.planner.calls)
        over_limit = self.intent('also with yellow umbrella', six_clues['context']).json()
        self.assertEqual(over_limit['kind'], 'clarification', over_limit)
        self.assertEqual(over_limit['context'], six_clues['context'])
        self.assertEqual(over_limit['filters'], six_clues['filters'])
        self.assertEqual(over_limit['items'], six_clues['items'])
        self.assertEqual(len(self.planner.calls), calls)

    def test_additive_scene_clue_rechecks_access_and_source_before_returning_results(self):
        initial = self.intent('find photos of Sample Child in September 2032 playing in snow').json()
        self.assertEqual(initial['kind'], 'results', initial)
        calls = len(self.planner.calls)
        denied = self.intent('also with birthday cake', initial['context'], token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.assertEqual(len(self.planner.calls), calls)

        self.planner.before_reply = lambda: self.mutate(
            "UPDATE captions SET text='changed synthetic source' WHERE id=1")
        changed = self.intent('also with birthday cake', initial['context'])
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertNotIn('birthday cake', changed.text)
        self.assertEqual(len(self.planner.calls), calls + 1)

    def test_saved_scene_clue_addition_replays_without_model_or_duplicate_history(self):
        self.mutate("UPDATE captions SET text='A child playing in snow wearing a red coat birthday cake' WHERE id=1")
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        store = initialize_v2(self.database.parent.resolve() / 'clue-addition-workspace.sqlite',
                              clock=lambda: NOW)
        self.app.state.assistant_workspace_store = store
        self.app.state.assistant_workspace_healthy = True
        headers = {'Authorization': 'Bearer ' + TOKEN, 'X-PhotoHouse-Search-Version': '3'}
        base = '/assistant/workspace/v1'
        thread = self.client.post(base + '/threads', json={'library_id': 'family-a'},
            headers={'Authorization': headers['Authorization']}).json()['thread']['thread_id']

        def send(words, revision, rid):
            return self.client.post(f'{base}/threads/{thread}/turns', headers=headers,
                json={'library_id': 'family-a', 'request_id': rid,
                      'expected_revision': revision, 'text': words})

        original_query = 'find photos playing in snow red coat'
        first = send(original_query, 0, str(uuid.uuid4()))
        self.assertEqual(first.status_code, 200, first.text)
        addition, rid = 'also with birthday cake', str(uuid.uuid4())
        response = send(addition, 1, rid)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual([item['id'] for item in result['items']], ['101'])
        self.assertEqual([concept['surface'] for concept in
                          result['filters']['descriptive']['concepts']],
                         ['playing in snow', 'red coat', 'birthday cake'])
        calls = len(self.planner.calls)
        self.planner.failure = True
        replay = send(addition, 1, rid)
        self.assertEqual(replay.status_code, 200, replay.text)
        self.assertTrue(replay.json()['recovered'])
        self.assertEqual(replay.json()['result'], result)
        recovered = self.client.get(
            f'{base}/threads/{thread}/requests/{rid}?library_id=family-a', headers=headers)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertEqual(recovered.json()['result'], result)
        self.assertEqual(len(self.planner.calls), calls)
        history = self.client.get(f'{base}/threads/{thread}?library_id=family-a',
            headers={'Authorization': headers['Authorization']})
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                         [original_query, addition])

    def test_explicit_clue_removal_repairs_empty_results_without_losing_hard_filters(self):
        self.planner.concepts['green coat'] = ['green coat', '绿外套']
        for removal in ('remove the "green coat" clue', '去掉“green coat”这条线索',
                        'please remove green coat clue', '请去掉green coat这条线索'):
            with self.subTest(removal=removal):
                initial = self.intent('find photos of Sample Child in September 2032 '
                                      'playing in snow green coat containing "海边"').json()
                self.assertEqual(initial['kind'], 'results', initial)
                self.assertEqual(initial['items'], [])
                self.assertEqual(initial['total'], 0)
                calls = len(self.planner.calls)
                self.planner.failure = True
                response = self.intent(removal, initial['context'])
                self.planner.failure = False
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertTrue(result['items'])
                self.assertEqual({key: value for key, value in result['filters'].items()
                                  if key != 'descriptive'},
                                 {key: value for key, value in initial['filters'].items()
                                  if key != 'descriptive'})
                self.assertEqual([c['surface'] for c in result['filters']['descriptive']['concepts']],
                                 ['playing in snow'])
                self.assertEqual(len(self.planner.calls), calls)
                self.assertIsNone(result['effect'])

    def test_clue_removal_refuses_unknown_targets_and_rechecks_current_access_and_source(self):
        initial = self.intent('find photos of Sample Child in September 2032 playing in snow red coat').json()
        self.assertEqual(initial['kind'], 'results', initial)
        calls = len(self.planner.calls)
        mismatch = self.intent('remove the "green coat" clue', initial['context']).json()
        self.assertEqual(mismatch['kind'], 'clarification', mismatch)
        self.assertEqual(mismatch['context'], initial['context'])
        self.assertEqual(mismatch['filters'], initial['filters'])
        self.assertEqual(mismatch['items'], initial['items'])
        denied = self.intent('remove the "red coat" clue', initial['context'], token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.mutate("UPDATE captions SET text='changed synthetic scene' WHERE id=1")
        changed = self.intent('remove the "red coat" clue', initial['context'])
        self.assertEqual(changed.status_code, 409, changed.text)
        self.assertEqual(len(self.planner.calls), calls)

    def test_saved_clue_removal_replays_without_model_call_or_duplicate_history(self):
        store = initialize_v2(self.database.parent.resolve() / 'clue-removal-workspace.sqlite', clock=lambda: NOW)
        self.app.state.assistant_workspace_store = store
        self.app.state.assistant_workspace_healthy = True
        headers = {'Authorization': 'Bearer ' + TOKEN, 'X-PhotoHouse-Search-Version': '3'}
        base = '/assistant/workspace/v1'
        thread = self.client.post(base + '/threads', json={'library_id': 'family-a'},
            headers={'Authorization': headers['Authorization']}).json()['thread']['thread_id']
        def send(words, revision, rid):
            return self.client.post(f'{base}/threads/{thread}/turns', headers=headers,
                json={'library_id': 'family-a', 'request_id': rid,
                      'expected_revision': revision, 'text': words})
        original_query = 'find photos of Sample Child in September 2032 playing in snow red coat'
        first = send(original_query, 0, str(uuid.uuid4()))
        self.assertEqual(first.status_code, 200, first.text)
        calls = len(self.planner.calls)
        self.planner.failure = True
        removal, rid = 'remove the "red coat" clue', str(uuid.uuid4())
        response = send(removal, 1, rid)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual([c['surface'] for c in result['filters']['descriptive']['concepts']],
                         ['playing in snow'])
        recovered = send(removal, 1, rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result'], result)
        self.assertEqual(len(self.planner.calls), calls)
        history = self.client.get(f'{base}/threads/{thread}?library_id=family-a',
            headers={'Authorization': headers['Authorization']})
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                         [original_query, removal])

    def test_saved_scene_correction_replays_without_another_model_call(self):
        self.planner.concepts['blue coat'] = ['blue coat', '蓝外套']
        store = initialize_v2(self.database.parent.resolve() / 'correction-workspace.sqlite', clock=lambda: NOW)
        self.app.state.assistant_workspace_store = store
        self.app.state.assistant_workspace_healthy = True
        headers = {'Authorization': 'Bearer ' + TOKEN, 'X-PhotoHouse-Search-Version': '3'}
        base = '/assistant/workspace/v1'
        thread_response = self.client.post(base + '/threads', json={'library_id': 'family-a'},
            headers={'Authorization': headers['Authorization']})
        self.assertEqual(thread_response.status_code, 201, thread_response.text)
        thread = thread_response.json()['thread']['thread_id']
        def send(words, revision, rid):
            return self.client.post(f'{base}/threads/{thread}/turns', headers=headers,
                json={'library_id': 'family-a', 'request_id': rid,
                      'expected_revision': revision, 'text': words})
        original_query = 'find photos of Sample Child in September 2032 playing in snow red coat'
        first = send(original_query, 0, str(uuid.uuid4()))
        self.assertEqual(first.status_code, 200, first.text)
        correction = 'not red coat, but blue coat'
        rid = str(uuid.uuid4())
        response = send(correction, 1, rid)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()['result']
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual(result['filters']['descriptive']['concepts'][-1]['surface'], 'blue coat')
        calls = len(self.planner.calls)
        self.planner.failure = True
        recovered = send(correction, 1, rid)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertTrue(recovered.json()['recovered'])
        self.assertEqual(recovered.json()['result'], result)
        self.assertEqual(len(self.planner.calls), calls)
        history = self.client.get(f'{base}/threads/{thread}?library_id=family-a',
            headers={'Authorization': headers['Authorization']})
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual([row['input_text'] for row in history.json()['exchanges']],
                         [original_query, correction])
