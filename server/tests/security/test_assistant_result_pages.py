"""Ordinary workspace result paging revalidates saved v1/v2/v3 turns."""
from contextlib import closing
from dataclasses import replace
import sqlite3
import unittest
import uuid
from unittest.mock import patch

from app.access import discovery as discovery_engine
from app.access.assistant_search import SearchRuntime
from app.access.discovery_provider import MemoryIndexProvider, ReviewedFace
from app.access.discovery_transport import DiscoveryRuntime
from app.access.service import AccessService
import test_assistant_workspace_turn_http as workspace_fixture
from phone_discovery_fixture import NOW, TOKEN, reviewed

BASE = '/assistant/workspace/v1'


class DormantPlanner:
    def __init__(self):
        self.calls = []

    def propose(self, *args):
        self.calls.append(args)
        raise AssertionError('ordinary paging must not invoke intent planning')


class AssistantResultPagesTests(unittest.TestCase):
    connection = workspace_fixture.AssistantWorkspaceTurnHttpTests.connection
    _make_client = workspace_fixture.AssistantWorkspaceTurnHttpTests._make_client
    request = workspace_fixture.AssistantWorkspaceTurnHttpTests.request
    thread = workspace_fixture.AssistantWorkspaceTurnHttpTests.thread
    turn = workspace_fixture.AssistantWorkspaceTurnHttpTests.turn
    enable_search = workspace_fixture.AssistantWorkspaceTurnHttpTests.enable_search
    update = workspace_fixture.AssistantWorkspaceTurnHttpTests.update

    def setUp(self):
        workspace_fixture.AssistantWorkspaceTurnHttpTests.setUp(self)
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("UPDATE assets SET taken_at='2026-01-03' WHERE id=102")
            for offset, asset_id in enumerate(range(1000, 1045)):
                mime = 'video/mp4' if offset % 2 else 'image/jpeg'
                month = offset % 12 + 1
                db.execute('''INSERT INTO assets(id,path,status,mime,width,height,duration_sec,taken_at)
                    VALUES(?,?,?,?,?,?,?,?)''',
                    (asset_id, 'generated-only', 'active', mime, 640, 480,
                     2.0 if mime.startswith('video/') else None,
                     f'2026-{month:02d}-01'))
                db.execute('INSERT INTO access_asset_libraries VALUES(?,?)',
                           (asset_id, 'family-a'))
                db.execute('INSERT INTO face_detections VALUES(?,?,?,?)',
                           (100 + offset, asset_id, 301, 'manual'))
        self.enable_search()
        self._install_current_index()

    def _install_current_index(self):
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            index = reviewed(AccessService(db, clock=lambda: self.now[0]))
        index = replace(index, assignments=index.assignments + tuple(
            ReviewedFace(str(100 + offset), str(asset_id), '301')
            for offset, asset_id in enumerate(range(1000, 1045))))
        self.discovery = DiscoveryRuntime(
            self.access, MemoryIndexProvider((index,)), discovery_engine.ReadBudget())
        self.app.state.discovery_runtime = self.discovery
        self.planner = DormantPlanner()
        self.app.state.assistant_intent_planner = self.planner
        self.auth = {'Authorization': 'Bearer ' + TOKEN}

    def _headers(self, version):
        headers = dict(self.auth)
        if version in (2, 3):
            headers['X-PhotoHouse-Search-Version'] = str(version)
        return headers

    def _turn_with_many_results(self, version=2):
        thread_id = self.thread()['thread_id']
        headers = self._headers(version)
        request_id = str(uuid.uuid4())
        query = 'find photos' if version == 1 else 'find Sample Child from 2026'
        response = self.turn(thread_id, request_id, 0, query, headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        envelope = response.json()
        self.assertEqual(envelope['result']['version'], version)
        self.assertEqual(envelope['result']['kind'], 'results', envelope)
        self.assertGreater(envelope['result']['total'], 20)
        return thread_id, request_id, envelope, headers

    def _page(self, thread_id, request_id, revision, page, *, version=2,
              library='family-a', extra=None, headers=None):
        body = {'version': 1, 'library_id': library,
                'expected_revision': revision, 'page': page}
        body.update(extra or {})
        return self.client.post(
            f'{BASE}/threads/{thread_id}/requests/{request_id}/result-pages',
            headers=headers or self._headers(version), json=body)

    def test_an_open_turn_uses_the_visible_order_and_never_jumps_to_the_next_page(self):
        for version in (2, 3):
            with self.subTest(version=version):
                tid, _, envelope, headers = self._turn_with_many_results(version)
                first = envelope['result']
                for question in ('Open item twenty', '打开第二十项。'):
                    response = self.turn(tid, revision=envelope['revision'], text=question, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    envelope = response.json()
                    result = envelope['result']
                    self.assertEqual(result['items'], first['items'])
                    self.assertEqual(result['context'], first['context'])
                    self.assertEqual(result['effect'], {'type': 'open_asset', 'asset_id': first['items'][19]['id']})
                past = self.turn(tid, revision=envelope['revision'], text='Open item 21', headers=headers)
                self.assertEqual(past.status_code, 200, past.text)
                self.assertIsNone(past.json()['result']['effect'])

    def test_count_question_keeps_all_pages_and_does_not_change_the_media_filter(self):
        for version in (2, 3):
            with self.subTest(version=version):
                tid, rid, envelope, headers = self._turn_with_many_results(version)
                first = envelope['result']
                self.assertEqual(first['total'], 46)
                self.assertEqual(len(first['items']), 20)
                last = self._page(tid, rid, envelope['revision'], 3, version=version).json()
                for question in ('How many are there?', '那一共有几张？', 'How many videos?',
                                 '这些里面有没有视频？', 'Do these include any photos?',
                                 'Are there any videos in these results?'):
                    answer = self.turn(tid, revision=envelope['revision'], text=question,
                                       headers=headers)
                    self.assertEqual(answer.status_code, 200, answer.text)
                    envelope = answer.json()
                    result = envelope['result']
                    self.assertEqual(result, {**first, 'reply': result['reply']})
                    self.assertRegex(result['reply'], r'46 (?:results|项)')
                    self.assertRegex(result['reply'], r'24 (?:photos|张照片)')
                    self.assertRegex(result['reply'], r'22 (?:videos|段视频)')
                    self.assertRegex(result['reply'], 'confirmed assignments|已确认的标注')
                    self.assertLessEqual(len(result['reply'].encode()), 600)
                    self.assertNotIn('Sample Child', result['reply'])
                    self.assertNotIn('excludes', result['reply'])
                    self.assertNotIn('当前筛选不含', result['reply'])
                final = self._page(tid, envelope['request_id'], envelope['revision'],
                                   3, version=version).json()
                self.assertEqual(final['items'], last['items'])
                self.assertEqual(final['fingerprint'], last['fingerprint'])
                self.assertEqual(self.planner.calls, [])

    def test_video_time_uses_all_pages_reports_gaps_and_retains_the_previous_item(self):
        # Both exceptions to the 2-second durations are on the last page.
        self.update('UPDATE assets SET duration_sec=3601.7 WHERE id=1001')
        self.update('UPDATE assets SET duration_sec=NULL WHERE id=1003')
        self._install_current_index()
        for version in (2, 3):
            tid, rid, envelope, headers = self._turn_with_many_results(version)
            first = envelope['result']
            last = self._page(tid, rid, envelope['revision'], 3, version=version).json()
            self.assertTrue({'1001', '1003'} <= {i['id'] for i in last['items']})
            for text, fragments in (
                    ('How long is the second video?', ('Item 2 is 2 seconds',)),
                    ('How long are all these clips combined?', ('22 matching videos', '21 total about 1 hour 42 seconds',
                                                              'One has no recorded length', 'confirmed assignments')),
                    ('这些视频一共多长？', ('22 段视频', '21 段合计约 1 小时 42 秒', '1 段没有记录时长', '已确认的标注')),
                    ('How long is it?', ('Item 2 is 2 seconds',))):
                with self.subTest(version=version, text=text):
                    response = self.turn(tid, revision=envelope['revision'], text=text, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertNotIn('_video_duration', response.text)
                    envelope = response.json()
                    reply = envelope['result']['reply']
                    for fragment in fragments:
                        self.assertIn(fragment, reply)
                    self.assertEqual(envelope['result'], {**first, 'reply': reply})
                    self.assertNotIn('Sample Child', reply)
            final = self._page(tid, envelope['request_id'], envelope['revision'], 3, version=version).json()
            self.assertEqual(final['items'], last['items'])
            self.assertEqual(self.planner.calls, [])

    def test_compare_lengths_across_pages_without_a_guess_or_unrelated_open(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        self.update('UPDATE assets SET duration_sec=3601.7 WHERE id=1001')
        self.update('UPDATE assets SET duration_sec=NULL WHERE id=1003')
        self._install_current_index()
        for version in (2, 3):
            tid, _, envelope, headers = self._turn_with_many_results(version)
            initial = envelope['result']

            def ask(text):
                nonlocal envelope
                response = self.turn(tid, revision=envelope['revision'], text=text, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertNotIn('_video_extremes', response.text)
                envelope = response.json()
                reply = envelope['result']['reply']
                self.assertEqual(envelope['result'], {**initial, 'reply': reply})
                self.assertNotIn('Sample Child', reply)
                return reply

            self.assertIn('To compare lengths', ask('And the shortest one?'))
            self.assertIn('Item 2 is 2 seconds', ask('How long is the second video?'))
            reply = ask('Which video is the longest?')
            self.assertIn('item 44 on page 3. It lasts about 1 hour 2 seconds.', reply)
            self.assertIn('One has no recorded length', reply)
            self.assertIn('confirmed assignments', reply)
            self.assertIn('20 段视频并列最短', ask('那最短的呢？'))
            self.assertIn('item 44 on page 3', ask('And the longest one?'))
            last = self._page(tid, envelope['request_id'], envelope['revision'], 3, version=version).json()
            self.assertEqual(last['items'][3]['id'], '1001')
            self.now[0] += PENDING_TTL_SECONDS + 1
            self.assertIn('To compare lengths', ask('And the shortest one?'))
            self.assertIn('合计', ask('这些视频一共多长？'))
            self.assertIn('第 44 项（第 3 页）', ask('那最长的呢？'))
            response = self.turn(tid, revision=envelope['revision'], text='Open it', headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIsNone(response.json()['result']['effect'])
            self.assertEqual(self.planner.calls, [])

    def test_unique_off_page_video_gives_page_and_thumbnail_number_instead_of_opening_an_older_item(self):
        self.update('UPDATE assets SET duration_sec=60 WHERE id=1001')
        self._install_current_index()
        for command, expected in (('Open it', '“Go to page 3”, then “Open item 44”'),
                                  ('打开它', '先说“翻到第 3 页”，再说“打开第 44 项”')):
            tid, _, envelope, headers = self._turn_with_many_results(3)
            for words in ('When was the second video taken?', '哪段视频最长？', command):
                response = self.turn(tid, revision=envelope['revision'], text=words, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                envelope = response.json()
                self.assertIsNone(envelope['result']['effect'])
            self.assertIn(expected, envelope['result']['reply'])
            self.assertEqual(envelope['result']['kind'], 'results')
            page = self._page(tid, envelope['request_id'], envelope['revision'], 3, version=3)
            self.assertEqual(page.status_code, 200, page.text)
            self.assertEqual(page.json()['items'][3]['id'], '1001')

    def test_natural_watch_time_follows_the_video_topic_across_languages_and_stops_on_expiry(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        self.update('UPDATE assets SET duration_sec=61 WHERE id=1001')
        self._install_current_index()
        tid, _, envelope, headers = self._turn_with_many_results(3)
        first = envelope['result']

        def ask(words):
            nonlocal envelope
            response = self.turn(tid, revision=envelope['revision'], text=words, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            envelope = response.json()
            answer = envelope['result']['reply']
            self.assertEqual(envelope['result'], {**first, 'reply': answer})
            return answer

        self.assertIn('For the matching videos, ask', ask('How long to watch them all?'))
        self.assertIn('1 分钟 43 秒', ask('把这些视频都看完要多久？'))
        ask('What filters are active?')
        ask('一共有多少项？')
        self.assertIn('item 44 on page 3', ask("Which one's the longest?"))
        self.assertIn('并列最短', ask('那哪一段最短呢？'))
        self.assertIn('1 minute 43 seconds', ask('How long to watch them all?'))
        ask('How many photos?')
        self.assertIn('To compare lengths', ask("Which one's the longest?"))
        self.assertIn('1 minute 43 seconds', ask('How long to watch these videos?'))
        self.now[0] += PENDING_TTL_SECONDS - 1
        ask('How many?')
        self.now[0] += 2
        answer = ask('那全看完呢？')
        self.assertNotIn('1 分钟 43 秒', answer)
        self.assertIn('看完这些视频要多久', answer)
        self.assertEqual(self.planner.calls, [])

    def test_a_mixed_list_overview_never_turns_into_permission_to_choose_the_shortest_clip(self):
        self.update('UPDATE assets SET duration_sec=1 WHERE id=1043')
        self._install_current_index()
        tid, _, envelope, headers = self._turn_with_many_results(3)
        for words in ('And the shortest one?', 'Open it'):
            response = self.turn(tid, revision=envelope['revision'], text=words, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            envelope = response.json()
            self.assertIsNone(envelope['result']['effect'])
        self.assertEqual(envelope['result']['kind'], 'clarification')
        self.assertEqual(self.planner.calls, [])

    def test_video_time_stops_on_missing_context_changed_off_page_length_and_revocation(self):
        tid = self.thread()['thread_id']
        response = self.turn(tid, text='这些视频一共多长？', headers=self._headers(3))
        result = response.json()['result']
        self.assertEqual((result['kind'], result['context'], result['items']), ('clarification', None, []))
        self.assertIn('请先查找视频', result['reply'])
        tid, _, envelope, headers = self._turn_with_many_results(3)
        self.update('UPDATE assets SET duration_sec=7254 WHERE id=1001')
        stale = self.turn(tid, revision=envelope['revision'], text='Which video is longest?', headers=headers)
        self.assertEqual(stale.status_code, 409)
        self.assertNotIn('longest', stale.text)
        changed = self.turn(tid, revision=envelope['revision'], text='How much video did we record?', headers=headers)
        self.assertEqual(changed.status_code, 409)
        self.assertNotIn('hours', changed.text)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.turn(tid, revision=envelope['revision'], text='这些视频一共多长？', headers=headers)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('时长', denied.text)
        denied = self.turn(tid, revision=envelope['revision'], text='哪段视频最长？', headers=headers)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('最长', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_covers_hidden_pages_and_preserves_media_and_current_scope(self):
        # Photos and videos have different ranges. Both final dates are on page
        # three, and both cross into the next day if converted to UTC.
        self.update("UPDATE assets SET taken_at='2026-12-30T23:45:00-08:00' WHERE id=1001")
        self.update("UPDATE assets SET taken_at='2026-11-24T23:45:00-08:00' WHERE id=1002")
        self._install_current_index()
        for version in (2, 3):
            tid, rid, envelope, headers = self._turn_with_many_results(version)
            first = envelope['result']
            self.assertEqual(len(first['items']), 20)
            last = self._page(tid, rid, envelope['revision'], 3, version=version).json()
            self.assertTrue({'1001', '1002'} <= {item['id'] for item in last['items']})
            for words, snippets in (
                    ('What dates do these results cover?', ('46 results', 'January 1, 2026', 'December 30, 2026')),
                    ('这些照片是哪天拍的？', ('24 张照片', '2026年1月1日', '2026年11月24日')),
                    ('When were these videos recorded?', ('22 videos', 'February 1, 2026', 'December 30, 2026'))):
                with self.subTest(version=version, words=words):
                    response = self.turn(tid, revision=envelope['revision'], text=words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    envelope = response.json()
                    reply = envelope['result']['reply']
                    self.assertEqual(envelope['result'], {**first, 'reply': reply})
                    for part in snippets:
                        self.assertIn(part, reply)
                    self.assertRegex(reply, 'confirmed assignments|已确认的标注')
                    self.assertNotIn('Sample Child', reply)
                    self.assertLessEqual(len(reply.encode()), 600)
                    self.assertNotIn('_capture_span', response.text)
                    self.assertNotIn('_media_counts', response.text)
            end = self._page(tid, envelope['request_id'], envelope['revision'], 3, version=version).json()
            self.assertEqual((end['items'], end['fingerprint']), (last['items'], last['fingerprint']))
            self.assertEqual(self.planner.calls, [])

    def test_distinct_dates_and_days_apart_rejoin_the_right_video_day(self):
        from app.access.assistant_workspace_store import AssistantWorkspaceStore
        self.update("UPDATE assets SET taken_at='2026-02-01' WHERE id>=1000 AND id%2=1")
        self.update("UPDATE assets SET taken_at='2026-03-01T23:45:00-06:00' WHERE id=1001")
        self._install_current_index()
        for version in (2, 3):
            for edge, snippet, day, total in (
                    ('最早的视频是哪天拍的？', '2026年2月1日', '2026-02-01', 21),
                    ('When was the latest clip recorded?', 'March 1, 2026', '2026-03-01', 1)):
                with self.subTest(version=version, edge=edge):
                    tid, _, env, headers = self._turn_with_many_results(version)
                    for step, (question, expected) in enumerate((
                            ('这些视频拍了几天？', '2 个不同的拍摄日期'),
                            ('How many days apart are these videos?', '28 days apart'),
                            ('On how many different days did we record videos?', '2 different days'),
                            ('这些视频相隔几天？', '相隔 28 天'), (edge, snippet)), 1):
                        reply = self.turn(tid, revision=step, text=question, headers=headers)
                        self.assertEqual(reply.status_code, 200, reply.text)
                        answer = reply.json()['result']
                        self.assertIn(expected, answer['reply'])
                        self.assertEqual(answer, {**env['result'], 'reply': answer['reply']})
                        self.assertRegex(answer['reply'], 'confirmed assignments|已确认的标注')
                        self.assertNotIn('_capture_days', reply.text)
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.workspace.path, clock=self.workspace.clock)
                    response = self.turn(tid, revision=6, text='Show me that day', headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()['result']
                    self.assertEqual(result['filters'], {**env['result']['filters'], 'media': ['video'],
                                     'date': {'from': day, 'to': day}})
                    self.assertEqual(result['total'], total)
                    self.assertIsNone(result['effect'])
        self.assertEqual(self.planner.calls, [])

    def test_busiest_date_uses_all_authorized_pages_and_keeps_the_current_filters(self):
        self.update("UPDATE assets SET taken_at='2026-11-24T23:45:00-08:00' "
                    "WHERE id BETWEEN 1000 AND 1011 AND id%2=0")
        self._install_current_index()
        for version in (2, 3):
            tid, _, envelope, headers = self._turn_with_many_results(version)
            first = envelope['result']
            self.assertTrue(all('2026-11-24' not in (item['taken_at'] or '') for item in first['items']))
            for words, parts in (
                    ('Which day had the most photos?', ('November 24, 2026', '6 photos', 'confirmed assignments')),
                    ('哪天拍的照片最多？', ('2026年11月24日', '6 张照片', '已确认的标注')),
                    ('Which date has the most results?', ('November 24, 2026', '6 results')),
                    ('哪一天拍的视频最多？', ('并列', '4 段视频'))):
                with self.subTest(version=version, words=words):
                    response = self.turn(tid, revision=envelope['revision'], text=words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    envelope = response.json()
                    reply = envelope['result']['reply']
                    self.assertEqual(envelope['result'], {**first, 'reply': reply})
                    for part in parts:
                        self.assertIn(part, reply)
                    self.assertNotIn('Sample Child', reply)
                    self.assertLessEqual(len(reply.encode()), 600)
                    self.assertNotIn('_capture_peak', response.text)
            self.assertEqual(self.planner.calls, [])

    def test_busiest_date_stops_on_missing_context_changed_hidden_cards_and_lost_access(self):
        tid = self.thread()['thread_id']
        reply = self.turn(tid, text='What was the busiest day?', headers=self._headers(3)).json()['result']
        self.assertEqual((reply['kind'], reply['context'], reply['items']), ('clarification', None, []))
        tid, _, envelope, headers = self._turn_with_many_results(3)
        self.update("UPDATE assets SET taken_at='2026-12-31' WHERE id=1001")
        changed = self.turn(tid, revision=envelope['revision'], text='Which day had the most videos?', headers=headers)
        self.assertEqual(changed.status_code, 409)
        self.assertNotIn('December', changed.text)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.turn(tid, revision=envelope['revision'], text='哪天拍的照片最多？', headers=headers)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('2026年', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_busiest_filters_hidden_matches_and_compares_to_both_ends(self):
        # Neither the first, last nor a currently visible day is the busiest.
        self.update("UPDATE assets SET taken_at='2026-05-12T23:00:00-06:00' WHERE id BETWEEN 1000 AND 1011")
        self._install_current_index()
        for version in (2, 3):
            tid, _, envelope, headers = self._turn_with_many_results(version)
            base = envelope['result']

            def ask(text, turn):
                response = self.turn(tid, revision=turn, text=text, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertNotIn('_capture_peak', response.text)
                self.assertNotIn('day_series', response.text)
                value = response.json()['result']
                self.assertEqual(value['kind'], 'results', value['reply'])
                self.assertIsNone(value['effect'])
                return value

            self.assertIn('6 photos', ask('Which day had the most photos?', 1)['reply'])
            focused = ask('Show the busiest day', 2)
            self.assertEqual(focused['filters'], {**base['filters'], 'media': ['image'],
                'date': {'from': '2026-05-12', 'to': '2026-05-12'}})
            self.assertEqual(focused['context']['visible_ids'], ['1010', '1008', '1006', '1004', '1002', '1000'])
            self.assertIn('May 12, 2026', focused['reply'])
            self.assertIn('6 photos', focused['reply'])
            self.assertIn('confirmed assignments', focused['reply'])
            first = ask('那最早那天呢？', 3)
            self.assertLess(first['filters']['date']['from'], '2026-05-12')
            self.assertEqual(first['filters']['media'], ['image'])
            self.assertEqual(ask('只看照片最多的那一天', 4)['context'], focused['context'])
            last = ask('And the latest day?', 5)
            self.assertGreater(last['filters']['date']['from'], '2026-05-12')
            self.assertEqual(ask('Show the day with the most photos', 6)['context'], focused['context'])
            self.assertEqual(ask('Undo the last filter', 7)['context'], last['context'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_busiest_refuses_to_choose_between_ties_or_switch_media(self):
        tid, _, envelope, headers = self._turn_with_many_results(3)
        base = envelope['result']
        tied = self.turn(tid, revision=1, text='只看视频最多的那天', headers=headers).json()['result']
        self.assertEqual(tied, {**base, 'kind': 'clarification', 'reply': tied['reply']})
        self.assertIn('并列', tied['reply'])
        self.assertIn('具体日期', tied['reply'])
        photos = self.turn(tid, revision=2, text='Only photos', headers=headers).json()['result']
        excluded = self.turn(tid, revision=3, text='Show me the day with the most videos',
                             headers=headers).json()['result']
        self.assertEqual(excluded, {**photos, 'kind': 'clarification', 'reply': excluded['reply']})
        self.assertIn('Only videos', excluded['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_that_day_uses_new_peak_over_older_item_after_reopen(self):
        from app.access.assistant_workspace_store import AssistantWorkspaceStore
        self.update("UPDATE assets SET taken_at='2026-05-12T23:00:00-06:00' WHERE id BETWEEN 1000 AND 1011")
        self._install_current_index()
        for version in (2, 3):
            for request, media in (('只看那天', ['image']), ('Show me that day', ['image']),
                                   ('那天还有视频吗？', ['video']),
                                   ('Show photos and videos from that day', ['image', 'video'])):
                with self.subTest(version=version, request=request):
                    tid, _, env, headers = self._turn_with_many_results(version)
                    previous = self.turn(tid, revision=1, text='When was the first photo taken?', headers=headers)
                    self.assertIn('September 1', previous.json()['result']['reply'])
                    peak = self.turn(tid, revision=2, text='哪天拍的照片最多？', headers=headers)
                    self.assertIn('5月12日', peak.json()['result']['reply'])
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.workspace.path, clock=self.workspace.clock)
                    rid = str(uuid.uuid4())
                    response = self.turn(tid, rid, 3, request, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    result = response.json()['result']
                    self.assertEqual(result['filters'], {**env['result']['filters'], 'media': media,
                        'date': {'from': '2026-05-12', 'to': '2026-05-12'}})
                    self.assertEqual(result['total'], 6 * len(media))
                    self.assertIsNone(result['effect'])
                    self.assertNotIn('peak_day', response.text)
                    again = self.turn(tid, rid, 3, request, headers=headers).json()
                    self.assertTrue(again['recovered'])
                    self.assertEqual(again['result'], result)
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_peak_calendar_reference_uses_the_matching_month_not_the_last_item(self):
        self.update("UPDATE assets SET taken_at='2026-05-12T23:00:00-06:00' WHERE id BETWEEN 1000 AND 1011")
        self._install_current_index()
        for version in (2, 3):
            tid, _, env, headers = self._turn_with_many_results(version)
            self.turn(tid, revision=1, text='When was the first photo taken?', headers=headers)
            self.turn(tid, revision=2, text='What was the busiest day?', headers=headers)
            self.turn(tid, revision=3, text='How many results?', headers=headers)
            month = self.turn(tid, revision=4, text='What about the same month?', headers=headers)
            self.assertEqual(month.status_code, 200, month.text)
            self.assertEqual(month.json()['result']['filters'], {**env['result']['filters'],
                'date': {'from': '2026-05-01', 'to': '2026-05-31'}})
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_that_day_does_not_use_an_old_item_to_break_a_tie(self):
        tid, _, env, headers = self._turn_with_many_results(3)
        self.turn(tid, revision=1, text='When was the first photo taken?', headers=headers)
        tied = self.turn(tid, revision=2, text='Which day had the most videos?', headers=headers)
        self.assertIn('tied', tied.json()['result']['reply'])
        answer = self.turn(tid, revision=3, text='Just that day', headers=headers).json()['result']
        self.assertEqual(answer, {**env['result'], 'kind': 'clarification', 'reply': answer['reply']})
        self.assertIn('specific date', answer['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_that_day_prefers_the_answered_media_over_an_older_card_or_peak(self):
        from app.access.assistant_workspace_store import AssistantWorkspaceStore
        self.update("UPDATE assets SET taken_at='2026-05-12T23:30:00-06:00' WHERE id>=1000 AND id%2=1")
        self.update("UPDATE assets SET taken_at='2026-05-12' WHERE id=1000")
        self._install_current_index()
        for version in (2, 3):
            for words, media, total in (('Show me that day', ['video'], 22), ('只看那天', ['video'], 22),
                                       ('Any photos from that day?', ['image'], 1),
                                       ('那天的照片和视频都看看', ['image', 'video'], 23)):
                with self.subTest(version=version, words=words):
                    tid, _, env, headers = self._turn_with_many_results(version)
                    previous = self.turn(tid, revision=1, text='When was the first photo taken?', headers=headers)
                    self.assertIn('September 1', previous.json()['result']['reply'])
                    older = self.turn(tid, revision=2, text='哪天拍的照片最多？', headers=headers)
                    self.assertNotIn('5月12日', older.json()['result']['reply'])
                    span = self.turn(tid, revision=3, text='When were these videos recorded?', headers=headers)
                    self.assertIn('May 12, 2026', span.json()['result']['reply'])
                    self.assertEqual(span.json()['result']['context'], env['result']['context'])
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.workspace.path, clock=self.workspace.clock)
                    rid = str(uuid.uuid4())
                    response = self.turn(tid, rid, 4, words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    answer = response.json()['result']
                    self.assertEqual(answer['filters'], {**env['result']['filters'], 'media': media,
                        'date': {'from': '2026-05-12', 'to': '2026-05-12'}})
                    self.assertEqual(answer['total'], total)
                    self.assertIsNone(answer['effect'])
                    self.assertNotIn('recorded_range', response.text)
                    self.assertNotIn('_capture_span', response.text)
                    replay = self.turn(tid, rid, 4, words, headers=headers).json()
                    self.assertTrue(replay['recovered'])
                    self.assertEqual(replay['result'], answer)
                    if total > 20:
                        page = self._page(tid, rid, 5, 2, version=version).json()
                        self.assertEqual(len(page['items']), total - 20)
                    restored = self.turn(tid, revision=5, text='Go back to the previous search', headers=headers)
                    self.assertEqual(restored.json()['result']['context'], env['result']['context'])
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_needs_one_period_at_the_requested_granularity(self):
        self.update("UPDATE assets SET taken_at=CASE WHEN id<1012 THEN '2026-05-12' ELSE '2026-05-21' END "
                    "WHERE id>=1000 AND id%2=1")
        self._install_current_index()
        for version in (2, 3):
            for words, month in (('只看那天', None), ('Any photos from that week?', None),
                                 ('What about the same month?', '05'), ('那个月的视频呢？', '05'),
                                 ('那下个月呢？', '06')):
                with self.subTest(version=version, words=words):
                    tid, _, env, headers = self._turn_with_many_results(version)
                    base = env['result']
                    self.turn(tid, revision=1, text='When was the first photo taken?', headers=headers)
                    span = self.turn(tid, revision=2, text='这些视频是什么时候录的？', headers=headers)
                    self.assertIn('5月21日', span.json()['result']['reply'])
                    self.turn(tid, revision=3, text='How many results?', headers=headers)
                    response = self.turn(tid, revision=4, text=words, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    answer = response.json()['result']
                    if month:
                        self.assertEqual(answer['filters'], {**base['filters'], 'media': ['video'],
                            'date': {'from': f'2026-{month}-01', 'to': '2026-05-31' if month == '05' else '2026-06-30'}})
                    else:
                        self.assertEqual(answer, {**base, 'kind': 'clarification', 'reply': answer['reply']})
                        self.assertIn('哪一天' if words == '只看那天' else 'Which week', answer['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_recorded_period_resolution_shares_the_tally_read_and_rechecks_before_returning_cards(self):
        self.update("UPDATE assets SET taken_at='2026-05-12' WHERE id>=1000 AND id%2=1")
        self._install_current_index()
        original = SearchRuntime.call
        calls = []

        def observe(runtime, operation, *args, **kwargs):
            calls.append(operation)
            value = original(runtime, operation, *args, **kwargs)
            if operation == 'counted_search' and change:
                self.update(change)
            return value

        for version in (2, 3):
            for question, words in (('When were these videos recorded?', 'Any photos from that day?'),
                                    ('哪天拍的视频最多？', '那个月的视频呢？')):
                for change, undo, status in (
                        (None, None, 200),
                        ("UPDATE assets SET taken_at='2026-05-14' WHERE id=1001",
                         "UPDATE assets SET taken_at='2026-05-12' WHERE id=1001", 409),
                        ("UPDATE access_memberships SET status='revoked' WHERE account_id='one'",
                         "UPDATE access_memberships SET status='approved' WHERE account_id='one'", 401)):
                    with self.subTest(version=version, words=words, status=status):
                        tid, _, _, headers = self._turn_with_many_results(version)
                        self.assertEqual(self.turn(tid, revision=1, text=question, headers=headers).status_code, 200)
                        calls.clear()
                        try:
                            with patch.object(SearchRuntime, 'call', observe):
                                response = self.turn(tid, revision=2, text=words, headers=headers)
                            self.assertEqual(response.status_code, status, response.text)
                            self.assertEqual(calls[:2], ['counted_search', 'search'])
                            self.assertNotIn('entities', calls)
                            self.assertNotIn('_turn_entities', response.text)
                            if status != 200:
                                self.assertNotIn('items', response.text)
                                self.assertNotIn('2026-05', response.text)
                        finally:
                            if undo:
                                self.update(undo)
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_that_day_never_reuses_an_older_card_when_no_dates_match(self):
        tid, _, _, headers = self._turn_with_many_results(3)
        photos = self.turn(tid, revision=1, text='Only photos', headers=headers).json()['result']
        self.turn(tid, revision=2, text='When was the first photo taken?', headers=headers)
        self.turn(tid, revision=3, text='When were these videos recorded?', headers=headers)
        kept = self.turn(tid, revision=4, text='Just that day', headers=headers).json()['result']
        self.assertEqual(kept, {**photos, 'kind': 'clarification', 'reply': kept['reply']})
        self.assertIn('Only videos', kept['reply'])
        self.assertEqual(self.planner.calls, [])

    def _ask_which_video_day(self, version, request='Show me that day'):
        tid, _, env, headers = self._turn_with_many_results(version)
        self.turn(tid, revision=1, text='这些视频是什么时候录的？', headers=headers)
        ask = self.turn(tid, revision=2, text=request, headers=headers).json()['result']
        self.assertEqual(ask['kind'], 'clarification')
        self.assertEqual(ask['context'], env['result']['context'])
        return tid, headers, env['result']

    def test_recorded_day_reply_keeps_the_requested_media_and_excludes_a_photo_from_the_same_day(self):
        from app.access.assistant_workspace_store import AssistantWorkspaceStore
        self.update("UPDATE assets SET taken_at=CASE WHEN id<1012 THEN '2026-05-12' ELSE '2026-05-21' END "
                    "WHERE id>=1000 AND id%2=1")
        self.update("UPDATE assets SET taken_at='2026-05-12' WHERE id=1000")
        self._install_current_index()
        for version in (2, 3):
            for request, reply, day, media, n in (
                    ('Show me that day', 'the 12th', 12, ['video'], 6),
                    ('只看那天', '十二号', 12, ['video'], 6),
                    ('Show me that day', 'May 12th', 12, ['video'], 6),
                    ('只看那天', '5月21号', 21, ['video'], 16),
                    ('只看那天', 'the first day', 12, ['video'], 6),
                    ('Show me that day', '只看最晚那天', 21, ['video'], 16),
                    ('Any photos from that day?', 'May 12', 12, ['image'], 1),
                    ('那天的照片和视频都看看', '最早那一天', 12, ['image', 'video'], 7)):
                with self.subTest(version=version, request=request, reply=reply):
                    tid, headers, base = self._ask_which_video_day(version, request)
                    self.app.state.assistant_workspace_store = AssistantWorkspaceStore(
                        self.workspace.path, clock=self.workspace.clock)
                    rid = str(uuid.uuid4())
                    response = self.turn(tid, rid, 3, reply, headers=headers)
                    self.assertEqual(response.status_code, 200, response.text)
                    answer = response.json()['result']
                    expected = f'2026-05-{day}'
                    self.assertEqual(answer['filters'], {**base['filters'], 'media': media,
                        'date': {'from': expected, 'to': expected}})
                    self.assertEqual(answer['total'], n)
                    self.assertIsNone(answer['effect'])
                    self.assertNotIn('recorded_day_reply', response.text)
                    replay = self.turn(tid, rid, 3, reply, headers=headers).json()
                    self.assertTrue(replay['recovered'])
                    self.assertEqual(replay['result'], answer)
                    back = self.turn(tid, revision=4, text='回到上一次搜索', headers=headers)
                    self.assertEqual(back.json()['result']['context'], base['context'])
        self.assertEqual(self.planner.calls, [])

    def test_recorded_day_reply_needs_an_unambiguous_date_in_range_and_a_fresh_question(self):
        from app.access.search_pending import PENDING_TTL_SECONDS
        for words, expired in (('the 12th', False), ('2026年1月3日', False),
                               ('May 32nd', False), ('the first day', True)):
            with self.subTest(words=words):
                tid, headers, base = self._ask_which_video_day(3)
                if expired:
                    self.now[0] += PENDING_TTL_SECONDS + 1
                response = self.turn(tid, revision=3, text=words, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()['result']
                self.assertEqual(result, {**base, 'kind': 'clarification', 'reply': result['reply']})
                if expired:
                    self.assertIn('expired', result['reply'])
        self.assertEqual(self.planner.calls, [])

    def test_recorded_day_reply_rechecks_reviewed_names_in_both_parts_and_hidden_changes(self):
        index = self.discovery.provider.get('family-a')
        child, *others = index.people
        for alias in ('May', 'that day'):
            with self.subTest(alias=alias):
                renamed = replace(child, aliases=(*child.aliases, alias))
                provider = MemoryIndexProvider((replace(index, people=(renamed, *others)),))
                self.app.state.discovery_runtime = replace(self.discovery, provider=provider)
                tid, headers, base = self._ask_which_video_day(3)
                blocked = self.turn(tid, revision=3, text='May 12th', headers=headers).json()['result']
                self.assertEqual(blocked, {**base, 'kind': 'clarification', 'reply': blocked['reply']})
        self.app.state.discovery_runtime = self.discovery
        tid, headers, _ = self._ask_which_video_day(3)
        self.update("UPDATE assets SET taken_at='2026-03-04' WHERE id=1001")
        response = self.turn(tid, revision=3, text='the last day', headers=headers)
        self.assertEqual(response.status_code, 409)
        self.assertNotIn('items', response.text)
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_finds_every_tie_on_hidden_pages_and_rechecks_before_undo(self):
        self.update("UPDATE assets SET taken_at='2026-12-31T23:58:00-08:00' WHERE id IN (1001,1002)")
        self._install_current_index()
        for version in (2, 3):
            tid, _, envelope, headers = self._turn_with_many_results(version)
            first = envelope['result']
            self.assertFalse({'1001', '1002'} & {item['id'] for item in first['items']})
            narrowed = self.turn(tid, revision=1, text='只看最晚那天', headers=headers)
            self.assertEqual(narrowed.status_code, 200, narrowed.text)
            result = narrowed.json()['result']
            self.assertEqual(result['filters'], {**first['filters'],
                'date': {'from': '2026-12-31', 'to': '2026-12-31'}})
            self.assertEqual([item['id'] for item in result['items']], ['1002', '1001'])
            self.assertEqual((result['total'], result['has_more'], result['effect']), (2, False, None))
            self.assertIn('2026年12月31日', result['reply'])
            self.assertIn('已确认的标注', result['reply'])
            self.assertNotIn('_day_ties', narrowed.text)
            restored = self.turn(tid, revision=2, text='Undo the last filter', headers=headers)
            self.assertEqual(restored.json()['result']['context'], first['context'])
        self.update("UPDATE assets SET taken_at='2026-12-29' WHERE id=1001")
        stale = self.turn(tid, revision=3, text='Show only the earliest day', headers=headers)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('items', stale.json())
        self.assertEqual(self.planner.calls, [])

    def test_capture_day_preserves_paging_when_more_than_twenty_matches_share_the_date(self):
        self.update("UPDATE assets SET taken_at='2026-12-31' WHERE id BETWEEN 1000 AND 1044")
        self._install_current_index()
        tid, _, envelope, headers = self._turn_with_many_results(3)
        response = self.turn(tid, revision=1, text='Show the latest day', headers=headers)
        self.assertEqual(response.status_code, 200, response.text)
        current = response.json()
        result = current['result']
        self.assertIn('45 results', result['reply'])
        self.assertEqual((result['total'], result['has_more'], len(result['items'])), (45, True, 20))
        ids = [item['id'] for item in result['items']]
        for page in (2, 3):
            later = self._page(tid, current['request_id'], 2, page, version=3).json()
            ids.extend(item['id'] for item in later['items'])
        self.assertEqual(ids, [str(i) for i in range(1044, 999, -1)])
        self.assertEqual(self.planner.calls, [])

    def test_capture_span_rejects_no_context_stale_hidden_pages_and_lost_access(self):
        tid = self.thread()['thread_id']
        reply = self.turn(tid, text='When were these photos taken?', headers=self._headers(3)).json()['result']
        self.assertEqual((reply['kind'], reply['context'], reply['items']), ('clarification', None, []))
        tid, _, envelope, headers = self._turn_with_many_results(3)
        self.update("UPDATE assets SET taken_at='2026-12-31' WHERE id=1001")
        changed = self.turn(tid, revision=envelope['revision'], text='What dates do these cover?', headers=headers)
        self.assertEqual(changed.status_code, 409)
        self.assertNotIn('December', changed.text)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.turn(tid, revision=envelope['revision'], text='最早和最晚是哪天拍的？', headers=headers)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('2026年', denied.text)
        self.assertEqual(self.planner.calls, [])

    def test_presence_question_explains_an_excluded_type_and_waits_for_a_switch(self):
        for version in (2, 3):
            tid, _, envelope, headers = self._turn_with_many_results(version)
            for switch, count, hint, media, total in (
                    ('只看照片', '这些里面有没有视频？', '只看视频', 'image', 24),
                    ('Only videos', 'Are any of these photos?', 'Only photos', 'video', 22)):
                with self.subTest(version=version, question=count):
                    filtered = self.turn(tid, revision=envelope['revision'], text=switch, headers=headers).json()
                    current = filtered['result']
                    self.assertEqual(current['filters']['media'], [media])
                    self.assertEqual(current['total'], total)
                    envelope = self.turn(tid, revision=filtered['revision'], text=count, headers=headers).json()
                    result = envelope['result']
                    self.assertIn(hint, result['reply'])
                    self.assertLessEqual(len(result['reply'].encode()), 600)
                    self.assertEqual(result, {**current, 'reply': result['reply']})
            self.assertEqual(self.planner.calls, [])

    def test_count_needs_a_current_authorized_search(self):
        empty = self.thread()['thread_id']
        response = self.turn(empty, text='How many photos?', headers=self._headers(3))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['result']['kind'], 'clarification')
        self.assertIsNone(response.json()['result']['context'])
        tid, _, envelope, headers = self._turn_with_many_results(3)
        self.update("UPDATE assets SET taken_at='2025-01-01' WHERE id=1000")
        response = self.turn(tid, revision=envelope['revision'], text='How many results?',
                             headers=headers)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['error'], 'context_changed')
        self.assertNotIn('46 results', response.text)
        self.assertNotIn('24 photos', response.text)
        self.assertNotIn('22 videos', response.text)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.turn(tid, revision=envelope['revision'], text='How many videos?',
                           headers=headers)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())
        self.assertEqual(self.planner.calls, [])

    def test_mixed_media_pages_preserve_order_and_do_not_create_turns_or_call_planner(self):
        capabilities = self.request(
            'GET', '/result-page-capabilities?library_id=family-a').json()
        self.assertEqual(capabilities, {'version': 1, 'available': True, 'page_size': 20})

        for version in (1, 2, 3):
            with self.subTest(version=version):
                thread_id, request_id, envelope, headers = self._turn_with_many_results(version)
                original = envelope['result']
                before = self.workspace.get_thread('one', 'family-a', thread_id)
                with closing(sqlite3.connect(self.workspace.path)) as db:
                    requests_before = db.execute(
                        'SELECT COUNT(*) FROM turn_requests WHERE thread_id=?',
                        (thread_id,)).fetchone()[0]
                calls_before = len(self.planner.calls)
                page2 = self._page(thread_id, request_id, envelope['revision'], 2,
                                   version=version, headers=headers)
                self.assertEqual(page2.status_code, 200, page2.text)
                value = page2.json()
                self.assertEqual(set(value), {
                    'version', 'library_id', 'thread_id', 'request_id', 'revision',
                    'search_version', 'binding', 'fingerprint', 'page', 'page_size',
                    'total', 'has_more', 'items'})
                self.assertEqual((value['version'], value['search_version'], value['page'],
                                  value['page_size'], value['total'], value['has_more']),
                                 (1, version, 2, 20, original['total'], original['total'] > 40))
                self.assertEqual(value['binding'], original['context']['binding'])
                self.assertEqual(value['fingerprint'], original['context']['fingerprint'])
                self.assertEqual(len(value['items']), min(20, original['total'] - 20))
                if original['total'] > 40:
                    page3 = self._page(thread_id, request_id, envelope['revision'], 3,
                                       version=version, headers=headers)
                    self.assertEqual(page3.status_code, 200, page3.text)
                    last_page = page3.json()
                    self.assertFalse(last_page['has_more'])
                    self.assertEqual(len(last_page['items']), original['total'] - 40)
                    third_ids = [item['id'] for item in last_page['items']]
                else:
                    self.assertFalse(value['has_more'])
                    third_ids = []
                first_ids = [item['id'] for item in original['items']]
                second_ids = [item['id'] for item in value['items']]
                combined = first_ids + second_ids + third_ids
                self.assertEqual(len(combined), len(set(combined)))
                self.assertEqual(combined, sorted(combined, key=int, reverse=True))
                media = {item['kind'] for item in original['items'] + value['items']}
                self.assertIn('image', media)
                if version > 1:
                    self.assertIn('video', media)
                after = self.workspace.get_thread('one', 'family-a', thread_id)
                self.assertEqual(after, before)
                with closing(sqlite3.connect(self.workspace.path)) as db:
                    requests_after = db.execute(
                        'SELECT COUNT(*) FROM turn_requests WHERE thread_id=?',
                        (thread_id,)).fetchone()[0]
                self.assertEqual(requests_after, requests_before)
                self.assertEqual(len(self.planner.calls), calls_before)

    def test_request_shape_version_header_and_page_bounds_fail_closed(self):
        thread_id, request_id, envelope, _headers = self._turn_with_many_results(2)
        revision = envelope['revision']
        path = f'{BASE}/threads/{thread_id}/requests/{request_id}/result-pages'
        bad = (
            {'version': True, 'library_id': 'family-a', 'expected_revision': revision, 'page': 2},
            {'version': 1.0, 'library_id': 'family-a', 'expected_revision': revision, 'page': 2},
            {'version': 1, 'library_id': 'family-a', 'expected_revision': True, 'page': 2},
            {'version': 1, 'library_id': 'family-a', 'expected_revision': revision, 'page': True},
            {'version': 1, 'library_id': 'family-a', 'expected_revision': revision, 'page': 2,
             'query': 'client query must not replace the saved filters'},
            {'version': 1, 'library_id': 'family-a', 'expected_revision': revision, 'page': 5001},
        )
        for body in bad:
            response = self.client.post(path, headers=self._headers(2), json=body)
            self.assertEqual(response.status_code, 400, response.text)
            self.assertNotIn('items', response.json())
        beyond = self._page(thread_id, request_id, revision, 4, version=2)
        self.assertEqual(beyond.status_code, 409, beyond.text)
        self.assertNotIn('items', beyond.json())
        bad_header = self._page(thread_id, request_id, revision, 2, version=2,
                                headers={**self.auth, 'X-PhotoHouse-Search-Version': '4'})
        self.assertEqual(bad_header.status_code, 400, bad_header.text)
        self.assertNotIn('items', bad_header.json())
        wrong_request = self._page(thread_id, str(uuid.uuid4()), revision, 2, version=2)
        self.assertIn(wrong_request.status_code, (404, 409), wrong_request.text)
        self.assertNotIn('items', wrong_request.json())
        wrong_revision = self._page(thread_id, request_id, 0, 2, version=2)
        self.assertIn(wrong_revision.status_code, (404, 409), wrong_revision.text)
        self.assertNotIn('items', wrong_revision.json())
        wrong_thread = self._page(str(uuid.uuid4()), request_id, revision, 2, version=2)
        self.assertIn(wrong_thread.status_code, (404, 409), wrong_thread.text)
        self.assertNotIn('items', wrong_thread.json())
        wrong_library = self._page(thread_id, request_id, revision, 2,
                                   version=2, library='family-b')
        self.assertIn(wrong_library.status_code, (401, 403, 404, 409), wrong_library.text)
        self.assertNotIn('items', wrong_library.json())

    def test_original_search_version_and_current_membership_are_required(self):
        thread_id, request_id, envelope, _headers = self._turn_with_many_results(2)
        wrong_version = self._page(thread_id, request_id, envelope['revision'], 2,
                                   version=1)
        self.assertEqual(wrong_version.status_code, 409, wrong_version.text)
        self.assertNotIn('items', wrong_version.json())

        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self._page(thread_id, request_id, envelope['revision'], 2, version=2)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

    def test_picked_pages_are_authorized_from_both_searches_without_a_new_turn(self):
        caps = self.client.get(f'{BASE}/result-page-capabilities?library_id=family-a',
                               headers={**self.auth, 'X-PhotoHouse-Pick-Version': '1'})
        self.assertTrue(caps.json()['earlier_picks'])
        for version in (2, 3):
            tid, origin, first, headers = self._turn_with_many_results(version)
            page2 = self._page(tid, origin, 1, 2, version=version).json()
            second = str(uuid.uuid4())
            narrow = self.turn(tid, second, 1, 'only videos', headers=headers).json()['result']
            self.assertNotEqual(narrow['context']['fingerprint'], first['result']['context']['fingerprint'])
            extra = {'version': 2, 'pick_source': origin}
            for number, expected in ((1, first['result']), (2, page2)):
                response = self._page(tid, second, 2, number, version=version, extra=extra)
                self.assertEqual(response.status_code, 200, response.text)
                page = response.json()
                self.assertEqual((page['version'], page['pick_source'], page['request_id'],
                                  page['revision'], page['items']),
                                 (2, origin, second, 2, expected['items']))
                self.assertEqual(page['binding'], narrow['context']['binding'])
            self.assertEqual(self.workspace.get_thread('one', 'family-a', tid)['thread']['revision'], 2)
            self.assertEqual(self._page(tid, origin, 1, 2, version=version).status_code, 409)
        self.assertEqual(self.planner.calls, [])

    def test_picked_numbered_asset_is_rechecked_and_revocation_blocks_it(self):
        for version in (1, 2, 3):
            with self.subTest(version=version):
                tid, headers = self.thread()['thread_id'], self._headers(version)
                origin, latest = str(uuid.uuid4()), str(uuid.uuid4())
                first = self.turn(tid, origin, 0, '查找编号101', headers=headers).json()['result']
                self.assertEqual([item['id'] for item in first['items']], ['101'])
                second = self.turn(tid, latest, 1, 'find videos', headers=headers).json()['result']
                self.assertEqual(second['kind'], 'results')
                extra = {'version': 2, 'pick_source': origin}
                response = self._page(tid, latest, 2, 1, version=version, extra=extra)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()['items'], first['items'])
                wrong_page = self._page(tid, latest, 2, 2, version=version, extra=extra)
                self.assertEqual(wrong_page.status_code, 409)
        self.update("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self._page(tid, latest, 2, 1, version=version, extra=extra)
        self.assertIn(denied.status_code, (401, 403))
        self.assertNotIn('items', denied.json())

    def test_picks_reject_stale_foreign_or_expired_receipts_and_client_filters(self):
        tid, origin, _, headers = self._turn_with_many_results()
        other = self._turn_with_many_results()[1]
        latest = str(uuid.uuid4())
        self.assertEqual(self.turn(tid, latest, 1, 'only photos', headers=headers).status_code, 200)
        extra = {'version': 2, 'pick_source': origin}
        for fields, code in (({'version': 2}, 400), (dict(extra, version=1), 400),
                             (dict(extra, pick_source=None), 400), (dict(extra, page=5001), 400),
                             (dict(extra, filters={}), 400), (dict(extra, pick_source=other), 409),
                             (dict(extra, pick_source=latest), 409), (dict(extra, expected_revision=1), 409)):
            result = self._page(tid, latest, 2, 1, extra=fields)
            self.assertEqual(result.status_code, code, result.text)
            self.assertNotIn('items', result.json())
        original_call = SearchRuntime.call

        def expire_after_search(runtime, operation, *args):
            found = original_call(runtime, operation, *args)
            if operation == 'search':
                with closing(sqlite3.connect(self.workspace.path)) as db, db:
                    db.execute('UPDATE turn_requests SET expires_at=? WHERE request_id=?',
                               (int(self.now[0]), origin))
            return found

        with patch.object(SearchRuntime, 'call', new=expire_after_search):
            response = self._page(tid, latest, 2, 1, extra=extra)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertNotIn('items', response.json())
        self.assertEqual(self._page(tid, latest, 2, 2, extra=extra).status_code, 409)

    def test_newer_pending_or_failed_request_blocks_old_page(self):
        thread_id, request_id, envelope, headers = self._turn_with_many_results(2)
        now = int(self.now[0])
        revision = envelope['revision']
        with closing(sqlite3.connect(self.workspace.path)) as db:
            db.row_factory = sqlite3.Row
            original = db.execute('SELECT * FROM turn_requests WHERE request_id=?',
                                  (request_id,)).fetchone()
        for status in ('pending', 'failed'):
            blocker_id = str(uuid.uuid4())
            if status == 'pending':
                row = (blocker_id, thread_id, original['account_id'], 'family-a', 'pending',
                       now + 1, now + 3600, revision, 'newer request', 'lease', now + 30,
                       revision, None, None)
            else:
                row = (blocker_id, thread_id, original['account_id'], 'family-a', 'failed',
                       now + 1, now + 3600, revision, 'newer request', None, None,
                       revision, None, 'request_cancelled')
            with closing(sqlite3.connect(self.workspace.path)) as db, db:
                db.execute('''INSERT INTO turn_requests(request_id,thread_id,account_id,library_id,
                    status,created_at,expires_at,expected_revision,input_text,lease_id,
                    lease_expires_at,revision,result_summary,error_code)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)''', row)
            response = self._page(thread_id, request_id, revision, 2, version=2,
                                  headers=headers)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertNotIn('items', response.json())
            with closing(sqlite3.connect(self.workspace.path)) as db, db:
                db.execute('DELETE FROM turn_requests WHERE request_id=?', (blocker_id,))

    def test_source_change_after_page_search_suppresses_cards(self):
        thread_id, request_id, envelope, headers = self._turn_with_many_results(2)
        original_call = SearchRuntime.call
        changed = False

        def mutate_after_search(runtime, operation, token, library, cancelled, values):
            nonlocal changed
            result = original_call(runtime, operation, token, library, cancelled, values)
            if operation == 'search' and values.get('page') == 2 and not changed:
                changed = True
                self.update("UPDATE assets SET taken_at='2026-12-31' WHERE id=1000")
            return result

        path = f'{BASE}/threads/{thread_id}/requests/{request_id}/result-pages'
        with patch.object(SearchRuntime, 'call', new=mutate_after_search):
            response = self.client.post(path, headers=headers, json={
                'version': 1, 'library_id': 'family-a',
                'expected_revision': envelope['revision'], 'page': 2})
        self.assertIn(response.status_code, (409, 503), response.text)
        self.assertNotIn('items', response.json())


if __name__ == '__main__':
    unittest.main()
