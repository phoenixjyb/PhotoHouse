"""Slot removal is explicit, preserves other constraints and stays read-only."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'tests/security')]

from app.access.search_refinement import month_answer, plan_month_answer, plan_people_answer, plan_query, query_mode
from test_assistant_query_plan import NOW, resolved_entities
import test_assistant_joint_search as fixtures
from phone_discovery_fixture import OTHER


PREVIOUS = {
    'media': ['image'], 'people': {'ids': ['301'], 'match': 'all'},
    'date': {'from': '2032-09-01', 'to': '2032-09-30'},
    'locations': ['601'], 'tags': {'ids': ['501'], 'match': 'all'}, 'text': '海边',
}


def plan(words, previous=PREVIOUS, **kwargs):
    return plan_query(words, now=NOW, entities=resolved_entities(words),
                      previous_filters=previous, refine=True, **kwargs)


class SearchRefinementTests(unittest.TestCase):
    def test_recorded_day_reply_is_a_complete_calendar_answer_not_an_item_or_action(self):
        from app.access.search_refinement import recorded_day_answer, resolve_recorded_day
        for words in ('12', 'the first one', 'open the twelfth', '第12张', '五月十二号并分享',
                      'May 12 and May 21', 'the last day of June', 'last week', '“十二号”'):
            with self.subTest(words=words):
                self.assertIsNone(recorded_day_answer(words))
        for words, day in (('the   12th', 12), ('the twenty-first', 21), ('on the twelfth', 12),
                           ('五月十二号', 12), ('21st May 2026', 21), ('2026-05-15', 15), ('最后一天', 21),
                           ('May 12st', None), ('May 31', None), ('May 15th, 2025', None),
                           ('the 32nd', None), ('五月九号', None)):
            with self.subTest(words=words):
                answer = recorded_day_answer(words)
                self.assertEqual(resolve_recorded_day(answer, '2026-05-12', '2026-05-21'),
                                 f'2026-05-{day}' if day else None)
        for words in ('十二号', 'May 12', '五月十二日'):
            self.assertIsNone(resolve_recorded_day(recorded_day_answer(words), '2025-04-01', '2026-06-20'))

    def test_named_month_is_an_assertion_when_switching_media(self):
        for words in ('还是九月份，只看视频', '保留 9 月，只要视频吧', '还是9月只看视频',
                      'Keep September, just videos', 'Stick with Sep but only show me videos.',
                      'Still September, videos only'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual((result.status, result.filters),
                                 ('ready', {**PREVIOUS, 'media': ['video']}))
                self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')
                partial = {**PREVIOUS, 'date': {'from': '2032-09-02', 'to': '2032-09-09'}}
                self.assertEqual(plan(words, partial).reason, 'month_reference_unavailable')
        for words in ('还是十月份，只看视频', 'Keep August, videos only',
                      '还是十三月，只看视频', '还是九月，只看视频然后发给我'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertNotEqual(result.status, 'ready')
                self.assertEqual(result.filters, PREVIOUS)

    def test_month_and_year_sections_keep_every_unmentioned_filter(self):
        original = deepcopy(PREVIOUS)
        for words, first, last in (
            ('只看第一周', '09-01', '09-07'), ('How about the first week?', '09-01', '09-07'),
            ('the second week of September', '09-08', '09-14'), ('第三周呢', '09-15', '09-21'),
            ('第四周', '09-22', '09-28'), ('最后一周', '09-24', '09-30'),
            ('九月份上旬', '09-01', '09-10'), ('中旬呢', '09-11', '09-20'),
            ('九月下旬呢？', '09-21', '09-30'), ('换成二月下旬', '02-21', '02-29'),
            ('the last week of Feb', '02-23', '02-29'),
            ('the last seven days of that month', '09-24', '09-30'),
            ('just the first 7 days', '09-01', '09-07'), ('上半月', '09-01', '09-15'),
            ('the second half of that month', '09-16', '09-30'),
            ('那上半年呢', '01-01', '06-30'), ('the second half of that year', '07-01', '12-31'),
        ):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**PREVIOUS, 'date': {
                    'from': '2032-' + first, 'to': '2032-' + last}})
        self.assertEqual(PREVIOUS, original)
        # Keep the existing calendar meaning of an unqualified "last week".
        self.assertEqual(plan('last week').filters['date'], {'from': '2032-09-06', 'to': '2032-09-12'})
        self.assertEqual(plan('下旬', {**PREVIOUS, 'date': {'from': '2023-02-01', 'to': '2023-02-28'}})
                         .filters['date'], {'from': '2023-02-21', 'to': '2023-02-28'})

    def test_period_parts_require_an_anchor_and_never_mask_labels_or_compound_actions(self):
        for span in (None, {'from': '2032-01-01', 'to': None},
                     {'from': '2032-08-01', 'to': '2032-09-30'},
                     {'from': '2031-08-01', 'to': '2032-08-31'}):
            old = {'media': ['image'], **({'date': span} if span else {})}
            result = plan('只看第一周', old)
            self.assertEqual((result.status, result.filters), ('clarification', old))
        self.assertEqual(plan('上半年', None).reason, 'refine_without_context')
        self.assertEqual(plan('13月下旬').reason, 'invalid_date')
        for words in ('九月下旬呢', 'the first week'):
            entities = resolved_entities(words)
            entities['groups']['people'] = ['301']
            entities['labels'] = [words]
            result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
            self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
        for words in ('只看第一周，再全部分享', 'the first week and delete them', '上旬或下旬'):
            self.assertEqual(plan(words).status, 'clarification')
        for literal in ('the first week', '下旬'):
            result = plan(f'photos containing "{literal}"')
            self.assertEqual(result.filters['text'], literal)
            self.assertEqual(result.filters['date'], PREVIOUS['date'])

    def test_spoken_edits_reuse_only_the_selected_search(self):
        cases = [
            (('刚才的时间不变，换成视频', 'same dates but videos', 'same filters but just the videos',
              'keep that date, show videos instead', '我想看同一个月的视频', 'show the videos from that month',
              '能不能只给我看视频？', 'No, videos please'), {'media': ['video']}),
            (('还要带上视频', 'show both photos and videos'), {'media': ['image', 'video']}),
            (('早一个月', '再早一个月呢', 'the month before'),
             {'date': {'from': '2032-08-01', 'to': '2032-08-31'}}),
            (('保持其他条件不变，换成十月', '把时间改成十月', 'let’s try October instead', 'change that to October'),
             {'date': {'from': '2032-10-01', 'to': '2032-10-31'}}),
            (('再早一年', 'the same month a year earlier'),
             {'date': {'from': '2031-09-01', 'to': '2031-09-30'}}),
        ]
        for phrases, change in cases:
            for words in phrases:
                with self.subTest(words=words):
                    self.assertEqual(query_mode(words), 'refine')
                    result = plan(words)
                    self.assertEqual((result.status, result.filters), ('ready', {**PREVIOUS, **change}))
                    self.assertNotEqual(plan(words, None).status, 'ready')
        for words, key in (('去掉人物限制', 'people'), ('no people filter', 'people'), ('取消时间限制', 'date')):
            result = plan(words)
            self.assertEqual(result.status, 'ready')
            self.assertEqual(result.filters, {k: v for k, v in PREVIOUS.items() if k != key})
        leap = dict(PREVIOUS, date={'from': '2024-02-01', 'to': '2024-02-29'})
        self.assertEqual(plan('再早一年', leap).filters['date'], {'from': '2023-02-01', 'to': '2023-02-28'})
        day = dict(leap, date={'from': '2024-02-29', 'to': '2024-02-29'})
        self.assertEqual(plan('再早一年', day).reason, 'date_reference_invalid_day')
        self.assertEqual(plan('我想看同一个月的视频', day).reason, 'month_reference_unavailable')

    def test_spoken_edits_refuse_ambiguous_commands_and_keep_literal_captions(self):
        for words in ('no videos please', '取消时间限制然后删除', 'same dates but videos and share',
                      'the month before, and send them', '这些都删掉', '去掉人物限制并排除示例儿童'):
            with self.subTest(words=words):
                self.assertNotEqual(plan(words).status, 'ready')
        for words in ('刚才的时间不变，换成视频', 'the month before', 'no people filter', '再早一年'):
            with self.subTest(words=words):
                self.assertEqual(plan(f'photos containing "{words}"').filters, {**PREVIOUS, 'text': words})
                entities = {**resolved_entities(words), 'labels': [words]}
                result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))

    def test_correcting_a_month_honors_the_other_side_and_inherits_the_active_year(self):
        september = {**PREVIOUS, 'date': {'from': '2024-09-01', 'to': '2024-09-30'}}
        august = {**september, 'date': {'from': '2024-08-01', 'to': '2024-08-31'}}
        for words in ('Actually, I meant August.', 'Sorry, I meant August, not September.',
                      'No, August, not September.', 'Could we try August instead?',
                      'Make that August, please', 'Can you switch it to August?',
                      '不好意思，我说的是8月份', '不对我说的是八月不是九月', '能不能改成八月份？',
                      '我刚才说错了，是八月', '换到八月份吧', 'I meant 八月份'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                self.assertEqual(plan(words, september).filters, august)
        for words in ('August, not June', '八月不是七月', 'August, not photos',
                      'Sorry, I meant August, not September and share them', '不对，八月不是九月，发给我'):
            with self.subTest(words=words):
                result = plan(words, september)
                self.assertEqual((result.status, result.filters), ('clarification', september))
        undated = {k: v for k, v in PREVIOUS.items() if k != 'date'}
        for words in ('改成八月', '换成8月'):
            self.assertEqual(plan(words, undated).filters, {
                **undated, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}})

    def test_spoken_media_switches_and_additions_keep_the_other_filters(self):
        for words in ('小贾，只看视频就行了', '那就只看videos', '那个月有拍视频吗？', '只看视频就好啦',
                      '给我看看当时的视频', '能看看当时的视频吗', '那只看视频吧', '那时候的视频呢',
                      'Show me the videos from that month', 'Could I see just the videos?',
                      'Of those, just the videos', 'Do we have any videos from then?',
                      'What about the videos from back then?'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                self.assertEqual(plan(words).filters, {**PREVIOUS, 'media': ['video']})
        for words in ('把视频也加上', '也把视频加进来', '视频也算上吧', '照片视频都要',
                      '两种都看，照片和视频', '照片和视频都看看', 'Can you include videos as well?',
                      'Include the videos too, please', 'Also include videos.', 'Show me both photos and videos',
                      'Show me photos and videos together.', "Let's include the videos too."):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                self.assertEqual(plan(words).filters, {**PREVIOUS, 'media': ['image', 'video']})
        self.assertEqual(query_mode('Show me videos'), 'search')
        no_date = {key: val for key, val in PREVIOUS.items() if key != 'date'}
        self.assertEqual(plan('Show me videos from then', no_date).reason, 'date_context_unavailable')
        self.assertEqual(plan('有没有那天的视频').reason, 'day_reference_unavailable')
        day = {**PREVIOUS, 'date': {'from': '2024-01-01', 'to': '2024-01-01'}}
        self.assertEqual(plan('有没有那天的视频', day).filters, {**day, 'media': ['video']})
        self.assertEqual(plan('Show me the videos from that month', day).reason, 'month_reference_unavailable')

    def test_relative_steps_use_the_selected_period_and_ago_uses_the_clock(self):
        month = {**PREVIOUS, 'date': {'from': '2023-12-01', 'to': '2023-12-31'}}
        day = {**PREVIOUS, 'date': {'from': '2024-03-02', 'to': '2024-03-02'}}
        for previous, words, start, end, media in (
                (month, '那再往后两个月的视频呢？', '2024-02-01', '2024-02-29', 'video'),
                (month, 'Go forward 2 months', '2024-02-01', '2024-02-29', 'image'),
                (month, 'Three months before that', '2023-09-01', '2023-09-30', 'image'),
                (month, 'What about videos from two months earlier?', '2023-10-01', '2023-10-31', 'video'),
                (month, '再往前 ２ 个月', '2023-10-01', '2023-10-31', 'image'),
                (month, '往前十二个月', '2022-12-01', '2022-12-31', 'image'),
                (month, '两个月前', '2032-07-01', '2032-07-31', 'image'),
                (month, 'What about videos from two months ago?', '2032-07-01', '2032-07-31', 'video'),
                (day, '再往前两天', '2024-02-29', '2024-02-29', 'image'),
                (day, 'Go back 2 days', '2024-02-29', '2024-02-29', 'image'),
                (day, '那往後三天的影片呢？', '2024-03-05', '2024-03-05', 'video'),
                (day, 'Videos from three days later', '2024-03-05', '2024-03-05', 'video'),
                (day, '三天前的照片', '2032-09-11', '2032-09-11', 'image'),
                (day, 'Three days ago', '2032-09-11', '2032-09-11', 'image')):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, deepcopy(previous))
                self.assertEqual((result.status, result.filters), ('ready', {
                    **previous, 'date': {'from': start, 'to': end}, 'media': [media]}))

    def test_steps_refuse_ambiguous_anchors_conflicts_and_extra_conditions(self):
        for words in ('two months earlier', '往后2天'):
            self.assertEqual(plan(words, None).reason, 'refine_without_context')
            self.assertEqual(plan(words, {'media': ['image']}).reason, 'date_context_unavailable')
        for words in ('two days earlier', '往前两天', 'three days before yesterday',
                      '往前两个月并打开第一张', 'two months earlier and share them',
                      '2 days ago in 2024', '往前零个月', '往后13个月', '三十二天前'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
        for words in ('two months earlier', '两个月前'):
            entities = {**resolved_entities('Sample Child'), 'labels': [words]}
            result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
            self.assertEqual((result.reason, result.filters), ('ambiguous_date_entity', PREVIOUS))
            literal = plan('containing "' + words + '"')
            self.assertEqual(literal.filters, {**PREVIOUS, 'text': words})
        earliest = {**PREVIOUS, 'date': {'from': '0001-02-01', 'to': '0001-02-28'}}
        self.assertEqual(plan('go back two months', earliest).reason, 'invalid_date')

    def test_switch_media_only_replaces_the_media_slot(self):
        for media, phrases in (
                ('image', ('再换回照片', '换回照片', '那就切回相片吧。', '小贾，麻烦帮我改回照片好吗？',
                           'Back to photos', 'Please go back to pictures.', 'Can we switch back to photos?',
                           'Photos instead, please.', 'Can I see the photos instead?', 'Let’s go back to photos',
                           '那还是看照片吧', '给我换回照片吧', '我想换回照片', '能换回照片吗？',
                           'I’d like to go back to photos, please.')),
                ('video', ('再换回视频', '能不能帮我切换到视频？', '那，换成视频吧', 'Show me videos instead',
                           'Could you please show me the videos instead?', 'Change to just videos',
                           'Videos instead!', 'Switch back to movies', 'Just show me videos instead',
                           'Can you show me just the videos?', 'Please only show us videos.'))):
            prior = {**PREVIOUS, 'media': ['video' if media == 'image' else 'image']}
            expected = {**PREVIOUS, 'media': [media]}
            for words in phrases:
                with self.subTest(words=words):
                    self.assertEqual(query_mode(words), 'refine')
                    result = plan(words, deepcopy(prior))
                    self.assertEqual(result.status, 'ready', result)
                    self.assertEqual(result.filters, expected)
                    self.assertEqual(plan(words, None).reason, 'refine_without_context')
        self.assertEqual(query_mode('Show me videos'), 'search')

    def test_spoken_month_shifts_anchor_to_one_month_and_accept_an_explicit_media_change(self):
        previous = {**PREVIOUS, 'date': {'from': '2024-12-01', 'to': '2024-12-31'}}
        january = {'from': '2025-01-01', 'to': '2025-01-31'}
        for words in ('下个月呢', '下一月呢', '下一月份呢', '那下個月呢？', '再看下一个月', '下 一 个 月 呢？',
                      '下一月，照片呢？', '给我看看下一月的照片', 'What about 下一个月呢', 'And the next month?',
                      'How about next month?', 'Can we see the following month?'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous)
                self.assertEqual((result.status, result.filters), ('ready', {**previous, 'date': january}))
                self.assertEqual(plan(words, None).reason, 'refine_without_context')
                partial = {**previous, 'date': {'from': '2024-12-01', 'to': '2024-12-05'}}
                self.assertEqual(plan(words, partial).reason, 'adjacent_month_reference_unavailable')
        for words in ('那下个月的视频呢？', '下一个月只看视频', '下个月还有视频吗？', 'Just videos from the following month',
                      'What about videos in the next month?', 'Do we have videos from the next month?'):
            with self.subTest(words=words):
                result = plan(words, previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'date': january, 'media': ['video']})
        self.assertEqual(plan('上一月份呢', previous).filters['date']['from'], '2024-11-01')
        self.assertEqual(plan('一月呢', previous).filters['date']['from'], '2024-01-01')
        for literal in ('换回照片', 'Back to videos', '下一月呢'):
            self.assertEqual(plan(f'photos containing "{literal}"').filters, {**PREVIOUS, 'text': literal})

    def test_about_questions_respect_explicit_people_and_slot_removals(self):
        for words in ('How about any date?', ' What about her videos, any date?'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                expected = {k: v for k, v in PREVIOUS.items() if k != 'date'}
                if 'videos' in words:
                    expected['media'] = ['video']
                self.assertEqual(result.filters, expected)
        for words in ('What about their videos?', 'What about her photos and anyone?',
                      'How about any date and September?', 'What about any date and delete it?'):
            with self.subTest(refusal=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.filters, PREVIOUS)

    def test_month_dialogue_preserves_all_other_slots(self):
        previous = {**PREVIOUS, 'date': {'from': '2024-09-01', 'to': '2024-09-30'}}
        for words, month in (('What about the next month?', '10'), ('the previous month', '08'),
                             ('October instead, please', '10'), ('Nov instead.', '11'),
                             ('不对，是十月份。', '10'), ('把月份换成八月', '08')):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous)
                self.assertEqual(result.status, 'ready', result)
                last = '30' if month == '11' else '31'
                self.assertEqual(result.filters, {**previous, 'date': {
                    'from': f'2024-{month}-01', 'to': f'2024-{month}-{last}'}})
        for words in ('What about videos from that month?', 'only videos in the same month',
                      'Show all the videos from the same month', '那个月的全部视频呢',
                      'Are there any videos from that month?', '那个月有视频吗？',
                      '只看那个月的视频', '那个月的视频呢？', '同月只看视频'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'media': ['video']})
                for dates in (None, {'from': '2024-09-11', 'to': '2024-09-12'},
                              {'from': '2024-09-01', 'to': '2024-10-31'}):
                    scoped = {'media': ['image'], **({'date': dates} if dates else {})}
                    ambiguous = plan(words, scoped)
                    self.assertEqual((ambiguous.status, ambiguous.filters), ('clarification', scoped))

    def test_month_dialogue_refuses_colliding_names_and_unhandled_clauses(self):
        for words, label in (('October instead', 'October'), ('把月份换成八月', '八月'),
                             ('只看那个月的视频', '那个月'), ('the previous month', 'previous month'),
                             ('Keep September, just videos', 'September'), ('还是九月，只看视频', '九月'),
                             ('换回照片', '换回'), ('Back to videos', 'Back'), ('下一月呢', '下一月'),
                             ('Show me videos from then', 'then'), ('把视频也加上', '加上'),
                             ('Sorry, I meant August, not September', 'Sorry')):
            with self.subTest(words=words):
                entities = resolved_entities(words)
                entities['groups']['people'] = ['301']
                entities['labels'] = [label]
                result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
        for words in ('October instead and share them', '不对，是十月并删除', '把月份换成视频',
                      '只看那个月的视频再发给我', 'only videos in that month and clear dates',
                      'Show me videos instead and share them', '不要换回照片', '换回照片，再删除',
                      '下一月呢，发给我', '那下个月的视频呢，打开第一项',
                      'Include videos as well, then delete them', '那会儿的视频，打开第一个',
                      'Just the videos from then except June', '照片和视频都看看，然后分享'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
        literal = plan('photos containing "October instead"')
        self.assertEqual(literal.filters, {**PREVIOUS, 'text': 'October instead'})

    def test_media_questions_are_complete_utterances_with_no_extra_actions(self):
        for words in ('还有视频吗', '有视频吗？', '有没有视频', 'Any videos?',
                      'Do we have any videos?', 'Then just videos', '现在只要视频'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**PREVIOUS, 'media': ['video']})
        for words in ('Any videos? Send them', '那还有视频吗，分享给我', 'Then videos and delete',
                      'Are there any videos from that month and any year?'):
            with self.subTest(words=words):
                self.assertNotEqual(plan(words).status, 'ready')
        for words, label in (('有没有视频', '有没有'), ('Any videos?', 'Any')):
            entities = resolved_entities(words)
            entities['groups']['people'] = ['301']
            entities['labels'] = [label]
            result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
            self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
        self.assertEqual(plan('photos containing "Any videos?"').filters, {**PREVIOUS, 'text': 'Any videos?'})

    def test_same_dates_media_followup_preserves_every_other_filter(self):
        for words, media in (
                ('Same dates, just videos', 'video'),
                ('Keep the same date range, only photos.', 'image'),
                ('同样的日期，只看视频', 'video'),
                ('保留日期范围，只看照片。', 'image')):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready')
                self.assertEqual(result.filters, {**PREVIOUS, 'media': [media]})
        words = 'same dates, just videos'
        no_date = {key: value for key, value in PREVIOUS.items() if key != 'date'}
        result = plan(words, previous=no_date)
        self.assertEqual(result.reason, 'date_context_unavailable')
        self.assertEqual(result.filters, no_date)
        self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')
        self.assertNotEqual(plan(words + ' then share them').status, 'ready')
        entities = {**resolved_entities(words), 'labels': ['same dates']}
        result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.reason, 'ambiguous_entities')
        self.assertEqual(result.filters, PREVIOUS)

    def people_answer(self, words, *, previous=PREVIOUS, entities=None):
        return plan_people_answer(words, now=NOW,
                                  entities=resolved_entities(words) if entities is None else entities,
                                  previous_filters=previous)

    def test_complete_reviewed_people_answers_replace_only_people_and_preserve_scope(self):
        cases = {
            'Sample Child': {**PREVIOUS, 'people': {'ids': ['301'], 'match': 'any'}},
            '示例儿童': {**PREVIOUS, 'people': {'ids': ['301'], 'match': 'any'}},
            'Sample Child and Sample Adult': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'all'}},
            '示例儿童和示例成人': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'all'}},
            '示例儿童 and Sample Adult': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'all'}},
            'Sample Child or Sample Adult': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'any'}},
            'both Sample Child and Sample Adult': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'all'}},
            'Sample Child together Sample Adult': {
                **PREVIOUS, 'people': {'ids': ['301', '302'], 'match': 'all'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                result = self.people_answer(words)
                self.assertIsNotNone(result)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, expected)

    def test_bilingual_year_followups_keep_the_requested_calendar_precision(self):
        for words, start, end, desired in (
                ('上一年的同月呢？', '2033-02-01', '2033-02-28', ('2032-02-01', '2032-02-29')),
                ('the same month the following year', '2031-02-01', '2031-02-28', ('2032-02-01', '2032-02-29')),
                ('那下一年同期呢', '2025-07-20', '2025-08-02', ('2026-07-20', '2026-08-02')),
                ('How about the same dates the year before?', '2029-07-20', '2029-08-02', ('2028-07-20', '2028-08-02')),
                ('What about the same month last year?', '2023-02-01', '2023-02-28', ('2031-02-01', '2031-02-28')),
                ('去年同期', '2023-04-10', '2023-04-12', ('2031-04-10', '2031-04-12')),
                ('同一月份的2024年', '2025-02-01', '2025-02-28', ('2024-02-01', '2024-02-29')),
                ('上一年的同一月份', '2033-09-01', '2033-09-30', ('2032-09-01', '2032-09-30')),
                ('What about the same month in 2024?', '2023-02-08', '2023-02-20', ('2024-02-01', '2024-02-29')),
                ('换到2023年同月', '2024-02-01', '2024-02-29', ('2023-02-01', '2023-02-28')),
                ('same dates in 2031', '2032-08-24', '2032-09-02', ('2031-08-24', '2031-09-02')),
                ('2031年同期', '2032-08-24', '2032-09-02', ('2031-08-24', '2031-09-02')),
                ('same day in 2031', '2032-09-02', '2032-09-02', ('2031-09-02', '2031-09-02')),
                ('2031年同一天', '2032-09-02', '2032-09-02', ('2031-09-02', '2031-09-02'))):
            with self.subTest(words=words):
                previous = {**PREVIOUS, 'date': {'from': start, 'to': end}}
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'date': {'from': desired[0], 'to': desired[1]}})

    def test_day_of_month_uses_the_search_month_and_preserves_every_other_filter(self):
        leap = {**PREVIOUS, 'date': {'from': '2024-02-01', 'to': '2024-02-29'}}
        for words, number, medium in (
                ('只看五号', 5, 'image'), ('那二十九日呢？', 29, 'image'),
                ('换成 ２ 号', 2, 'image'), ('那14号的视频呢？', 14, 'video'),
                ('What about the 5th?', 5, 'image'), ('just the 22nd', 22, 'image'),
                ('on the twenty-ninth', 29, 'image'), ('ON THE TWENTY  FIRST', 21, 'image'),
                ('Any videos from the 23rd?', 23, 'video'),
                ('Show me videos from the fourteenth', 14, 'video')):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=leap)
                self.assertEqual(result.status, 'ready', result)
                day = f'2024-02-{number:02d}'
                self.assertEqual(result.filters, {**leap, 'media': [medium], 'date': {'from': day, 'to': day}})

    def test_month_answer_rechecks_aliases_calendar_limits_and_every_retained_filter(self):
        previous = {**PREVIOUS, 'date': {'from': '2024-01-15', 'to': '2024-06-10'}}
        snapshot = deepcopy(previous)

        def complete(words, answer, **changes):
            entities = {**resolved_entities(words + ' ' + answer), **changes}
            return plan_month_answer(words, answer, now=NOW, entities=entities, previous_filters=previous)

        for question, answer in (('On the twenty-ninth', 'Feb.'), ('二十九号', '2024年二月份'),
                                 ('只看２９日的照片', '是二月'), ('Only the 29th', 'It was February 2024')):
            with self.subTest(question=question, answer=answer):
                result = complete(question, answer)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'date': {'from': '2024-02-29', 'to': '2024-02-29'}})
        for question, answer, reason, entities in (
                ('On the second', 'May', 'ambiguous_date_entity', {'labels': ['May']}),
                ('On the second', 'May', 'ambiguous_date_entity', {'groups': {'people': ['301']}}),
                ('On the second', 'May', 'ambiguous_entities', {'ambiguous': True}),
                ('On the second', 'May', 'date_unavailable', {'enabled': ['media']}),
                ('On the second', 'January', 'month_answer_outside_range', {}),
                ('只看十一号', '六月', 'month_answer_outside_range', {}),
                ('只看二号', '13月', 'invalid_date', {}),
                ('On the 30th', 'February', 'invalid_date', {}),
                ('On the second and share it', 'May', 'invalid_date', {})):
            with self.subTest(question=question, answer=answer, reason=reason):
                held = complete(question, answer, **entities)
                self.assertEqual((held.status, held.reason, held.filters), ('clarification', reason, previous))
        self.assertEqual(previous, snapshot)
        for words in ('September and October', 'May 1', '9月2号', '“九月”', 'Find photos in May',
                      'September and share it', '上个月', '9月且发给朋友', 'Open the 9th', 'not May'):
            self.assertIsNone(month_answer(words), words)

    def test_split_month_answer_revalidates_all_pieces_without_guessing_an_impossible_date(self):
        previous = {key: value for key, value in PREVIOUS.items() if key != 'date'}
        for question, part, answer, reason in (
                ('What about the 29th?', 'February', '2023', 'invalid_date'),
                ('On the 31st', '九月', '二零三二年', 'invalid_date'),
                ('On the 2nd', 'September', 'May 2032', 'conflicting_dates'),
                ('On the 2nd', '2032', 'September 2031', 'conflicting_dates'),
                ('On the 2nd', 'May', '2032', 'ambiguous_date_entity')):
            entities = resolved_entities(question + ' ' + part + ' ' + answer)
            if part == 'May':
                entities['labels'] = ['May']
            result = plan_month_answer(question, answer, now=NOW, entities=entities,
                                       previous_filters=previous, partial=part)
            self.assertEqual((result.status, result.reason, result.filters), ('clarification', reason, previous))
        for words in ('2032 and 2033', '2032 or January', '2032年9月1日', '2032年并分享',
                      'Item 2032', '二零三二', '一八九九年', '二一〇〇年', '“2032”'):
            self.assertIsNone(month_answer(words), words)

    def test_day_of_month_correction_checks_the_old_day_and_calendar(self):
        start = {**PREVIOUS, 'date': {'from': '2024-02-14', 'to': '2024-02-14'}}
        for words in ('I meant the 29th', 'not the 14th but the 29th', 'the 29th, not the 14th',
                      '不是十四号，是二十九号', '我说的是29号', '二十九号，不是十四号'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=start)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**start, 'date': {'from': '2024-02-29', 'to': '2024-02-29'}})
        for words, reason in (('不是15号，是29号', 'correction_mismatch'),
                              ('the 29th, not the 13th', 'correction_mismatch'),
                              ('Just the 11st', 'invalid_date'), ('只看三十号', 'invalid_date'),
                              ('我说的是0号', 'invalid_date'), ('I meant the 31st', 'invalid_date')):
            with self.subTest(words=words):
                result = plan(words, previous=start)
                self.assertEqual((result.status, result.reason, result.filters), ('clarification', reason, start))

    def test_day_of_month_never_guesses_a_month_or_steals_an_ordinal_or_label(self):
        for words in ('What about the 2nd?', '只看2号', 'I meant the 2nd'):
            for span in (('2024-01-01', '2024-12-31'), (None, '2024-09-30'),
                         ('2024-08-31', '2024-09-01'), ('2024-09-08', '2024-09-14')):
                previous = {**PREVIOUS, 'date': dict(zip(('from', 'to'), span))}
                with self.subTest(words=words, span=span):
                    result = plan(words, previous=previous)
                    self.assertEqual((result.status, result.reason, result.filters),
                                     ('clarification', 'month_day_reference_unavailable', previous))
            self.assertEqual(plan(words, previous={}).reason, 'date_context_unavailable')
            self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')
            entities = resolved_entities(words)
            entities['enabled'] = [field for field in entities['enabled'] if field != 'date']
            self.assertEqual(plan_query(words, now=NOW, entities=entities,
                previous_filters=PREVIOUS, refine=True).reason, 'date_unavailable')
            entities = resolved_entities(words)
            entities['labels'] = ['2号' if '号' in words else '2nd']
            entities['groups']['locations'] = ['601']
            self.assertEqual(plan_query(words, now=NOW, entities=entities,
                previous_filters=PREVIOUS, refine=True).reason, 'ambiguous_date_entity')
        for words in ('Open the 2nd', 'the second photo', '第2张', '查找编号2', '2号线', '5日游', 'On the fırst',
                      '只看2号和3号', 'Not on the 2nd', 'Just the 2nd and delete it'):
            with self.subTest(words=words):
                self.assertNotEqual(plan(words).status, 'ready')
        quoted = plan('只看包含“2号”的照片')
        self.assertEqual(quoted.filters, {**PREVIOUS, 'text': '2号'})

    def test_yearless_day_refinements_and_corrections_keep_the_active_year(self):
        from datetime import datetime, timezone

        now = datetime(2033, 10, 1, tzinfo=timezone.utc)
        previous = {**PREVIOUS, 'date': {'from': '2032-02-01', 'to': '2032-02-29'}}
        for words in ('Only February 29', 'Actually, February 29', 'Could you narrow it to 29 February?',
                      '只看2月29日', '换成二月二十九号', '我说的是二月二十九日', '我说的是去年二月二十九日'):
            with self.subTest(words=words):
                result = plan_query(words, now=now, entities=resolved_entities(words),
                                    previous_filters=previous, refine=True)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {
                    **previous, 'date': {'from': '2032-02-29', 'to': '2032-02-29'}})

        for words, date_filter, reason in (
                ('Actually, February 29', {'from': '2031-02-01', 'to': '2031-02-28'}, 'invalid_date'),
                ('只看二月三十日', previous['date'], 'invalid_date'),
                ('只看今年二月二十九日', previous['date'], 'invalid_date'),
                ('Only February 28', {'from': '2032-12-20', 'to': '2033-02-28'}, 'conflicting_dates'),
                ('只看2月28号', {'from': None, 'to': '2032-02-29'}, 'conflicting_dates')):
            with self.subTest(words=words, previous=date_filter):
                ambiguous = {**previous, 'date': date_filter}
                result = plan_query(words, now=now, entities=resolved_entities(words),
                                    previous_filters=ambiguous, refine=True)
                self.assertEqual((result.status, result.reason), ('clarification', reason))
                self.assertEqual(result.filters, ambiguous)

        for explicit in ('Actually, February 28, 2031', '我说的是2031年二月二十八号'):
            with self.subTest(explicit=explicit):
                result = plan_query(explicit, now=now, entities=resolved_entities(explicit),
                                    previous_filters=previous, refine=True)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {
                    **previous, 'date': {'from': '2031-02-28', 'to': '2031-02-28'}})

    def test_year_followups_fail_closed_without_exact_prior_dates(self):
        for words, date_filter, reason in (
                ('上一年同月', {'from': '0001-01-01', 'to': '0001-01-31'}, 'invalid_date'),
                ('same month the following year', {'from': '9999-01-01', 'to': '9999-01-31'}, 'invalid_date'),
                ('上一年同期', {'from': '2032-02-28', 'to': '2032-02-29'}, 'date_reference_invalid_day'),
                ('same month last year', {'from': '2032-08-24', 'to': '2032-09-02'}, 'month_reference_unavailable'),
                ('same month in 2031', {'from': None, 'to': '2032-09-02'}, 'date_reference_unavailable'),
                ('2031年同期', {'from': '2031-12-28', 'to': '2032-01-04'}, 'date_reference_unavailable'),
                ('2031年同月', {'from': '2032-08-24', 'to': '2032-09-02'}, 'month_reference_unavailable'),
                ('same date in 2031', {'from': '2032-09-01', 'to': '2032-09-02'}, 'day_reference_unavailable'),
                ('same dates in 2031', {'from': '2032-02-26', 'to': '2032-02-29'}, 'date_reference_invalid_day')):
            with self.subTest(words=words):
                previous = {**PREVIOUS, 'date': date_filter}
                result = plan(words, previous=previous)
                self.assertEqual((result.status, result.reason), ('clarification', reason))
                self.assertEqual(result.filters, previous)
        self.assertEqual(plan('same month in 2031', previous=None).reason, 'refine_without_context')
        self.assertEqual(plan('same month in 2031', previous={'media': ['image']}).reason, 'date_reference_unavailable')
        quoted = plan('photos containing "same month in 2031"')
        self.assertEqual(quoted.filters, {**PREVIOUS, 'text': 'same month in 2031'})
        words = 'same month in 2031'
        entities = {**resolved_entities(words), 'groups': {'people': ['301'], 'locations': [], 'tags': []}, 'labels': ['same month']}
        ambiguous = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
        self.assertEqual((ambiguous.status, ambiguous.reason), ('clarification', 'ambiguous_date_entity'))
        self.assertEqual(ambiguous.filters, PREVIOUS)

    def test_year_comparisons_need_an_authorized_and_unambiguous_reference(self):
        for words in ('去年同期', 'same month last year', '上一年同月', '同一月份的2024年'):
            with self.subTest(words=words):
                self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')
                self.assertEqual(plan(words, previous={'media': ['video']}).reason, 'date_reference_unavailable')
                entities = resolved_entities(words)
                ambiguous = {**entities, 'labels': [words],
                             'groups': {'people': ['301'], 'locations': [], 'tags': []}}
                result = plan_query(words, now=NOW, entities=ambiguous, previous_filters=PREVIOUS, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))
                disabled = {**entities, 'enabled': [key for key in entities['enabled'] if key != 'date']}
                result = plan_query(words, now=NOW, entities=disabled, previous_filters=PREVIOUS, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', PREVIOUS))

    def test_calendar_week_dialogue_spans_years_and_leap_days_without_changing_other_filters(self):
        for words, begin, end, expected_from, expected_to, media in (
                ('What about the following week?', '2031-12-22', '2031-12-28', '2031-12-29', '2032-01-04', ['image']),
                ('上一周的视频呢？', '2032-01-05', '2032-01-11', '2031-12-29', '2032-01-04', ['video']),
                ('Show me photos from the week before that', '2032-03-01', '2032-03-07', '2032-02-23', '2032-02-29', ['image']),
                ('那下一个星期呢？', '2032-02-23', '2032-02-29', '2032-03-01', '2032-03-07', ['image']),
                ('同一个星期有视频吗？', '2032-02-23', '2032-02-29', '2032-02-23', '2032-02-29', ['video']),
                ('What about that week?', '2032-02-23', '2032-02-29', '2032-02-23', '2032-02-29', ['image']),
                ('那一年的照片和视频', '2032-01-01', '2032-12-31', '2032-01-01', '2032-12-31', ['image', 'video'])):
            with self.subTest(words=words):
                prior = {**PREVIOUS, 'date': {'from': begin, 'to': end}}
                saved = deepcopy(prior)
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, prior)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**saved, 'media': media,
                                                  'date': {'from': expected_from, 'to': expected_to}})
                self.assertEqual(prior, saved)

    def test_discussed_period_does_not_guess_or_discard_unhandled_conditions(self):
        monday = {**PREVIOUS, 'date': {'from': '2032-02-23', 'to': '2032-02-29'}}
        for words, unit, label in (
                ('Show me photos and videos from that week', 'week', 'that week'),
                ('下一周呢？', 'week', '下一周'), ('videos in the same week', 'week', 'same week'),
                ('那个月呢？', 'month', '那个月'), ('那年的照片呢？', 'year', '那年')):
            with self.subTest(words=words):
                self.assertEqual(plan(words, None).status, 'clarification')
                for start, end in ((None, '2032-03-01'), ('2032-02-24', None), ('2032-02-24', '2032-03-01')):
                    prior = {**PREVIOUS, 'date': {'from': start, 'to': end}}
                    result = plan(words, prior)
                    self.assertEqual((result.status, result.filters, result.reason),
                                     ('clarification', prior, f'{unit}_reference_unavailable'))
                for disabled in (False, True):
                    entities = resolved_entities(words)
                    if disabled:
                        entities['enabled'] = [f for f in entities['enabled'] if f != 'date']
                    else:
                        entities['groups']['people'] = ['301']
                        entities['labels'] = [label]
                    result = plan_query(words, now=NOW, entities=entities, previous_filters=monday, refine=True)
                    self.assertEqual((result.status, result.filters), ('clarification', monday))
        for words in ('那一周的视频再分享给我', 'Show photos from that week and send them',
                      'the following week with no people', '上一周的视频，然后删除'):
            with self.subTest(words=words):
                result = plan(words, monday)
                self.assertEqual((result.status, result.filters), ('clarification', monday))
        for words, start, end in (('上一周', '0001-01-01', '0001-01-07'),
                                  ('the following week', '9999-12-20', '9999-12-26')):
            self.assertEqual(plan(words, {**PREVIOUS, 'date': {'from': start, 'to': end}}).reason, 'invalid_date')
        literal = plan('photos containing "the previous week"', monday)
        self.assertEqual(literal.filters, {**monday, 'text': 'the previous week'})
        for words in ('last week', '上周'):
            self.assertEqual(plan(words, monday).filters, plan(words, PREVIOUS).filters)

    def test_day_dialogue_moves_one_capture_day_and_keeps_the_other_slots(self):
        for words, before, after, media in (
                ('那前一天呢？', '2032-03-01', '2032-02-29', 'image'),
                ('再往前一天', '2031-03-01', '2031-02-28', 'image'),
                ('那第二天呢', '2031-12-31', '2032-01-01', 'image'),
                ('What about the day before?', '2032-01-01', '2031-12-31', 'image'),
                ('and the following day?', '2032-02-29', '2032-03-01', 'image'),
                ('only videos from the next day', '2032-02-28', '2032-02-29', 'video'),
                ('后一天的视频', '2032-02-28', '2032-02-29', 'video'),
                ('那一天的视频呢', '2032-02-29', '2032-02-29', 'video'),
                ('只看当天的视频', '2032-02-29', '2032-02-29', 'video'),
                ('Any videos on the same day?', '2032-02-29', '2032-02-29', 'video')):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                previous = {**PREVIOUS, 'date': {'from': before, 'to': before}}
                saved = deepcopy(previous)
                result = plan(words, previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**saved, 'media': [media], 'date': {'from': after, 'to': after}})
                self.assertEqual(previous, saved)

    def test_day_dialogue_requires_a_unique_valid_day_and_unambiguous_words(self):
        valid = {**PREVIOUS, 'date': {'from': '2032-02-29', 'to': '2032-02-29'}}
        for words, label in (('the previous day', 'previous day'), ('后一天的视频', '后一天'),
                             ('videos that day', 'that day'), ('只看当天的视频', '当天')):
            with self.subTest(words=words):
                self.assertEqual(plan(words, None).status, 'clarification')
                for start, end in ((None, '2032-02-29'), ('2032-02-28', None),
                                   ('2032-02-28', '2032-02-29')):
                    previous = {**PREVIOUS, 'date': {'from': start, 'to': end}}
                    result = plan(words, previous)
                    self.assertEqual((result.status, result.reason, result.filters),
                                     ('clarification', 'day_reference_unavailable', previous))
                entities = resolved_entities(words)
                entities['groups']['people'] = ['301']
                entities['labels'] = [label]
                result = plan_query(words, now=NOW, entities=entities, previous_filters=valid, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', valid))
                entities = resolved_entities(words)
                entities['enabled'] = [facet for facet in entities['enabled'] if facet != 'date']
                result = plan_query(words, now=NOW, entities=entities, previous_filters=valid, refine=True)
                self.assertEqual((result.status, result.filters), ('clarification', valid))
        for words, day in (('前一天', '0001-01-01'), ('the next day', '9999-12-31')):
            previous = {**PREVIOUS, 'date': {'from': day, 'to': day}}
            result = plan(words, previous)
            self.assertEqual((result.status, result.reason, result.filters), ('clarification', 'invalid_date', previous))
        for words in ('yesterday', '昨天'):
            self.assertEqual(plan(words, valid).filters, plan(words, PREVIOUS).filters)
        for words in ('the day before yesterday', '前天'):
            expected = {**valid, 'date': {'from': '2032-09-12', 'to': '2032-09-12'}}
            self.assertEqual(plan(words, valid).filters, expected)
        for words in ('the day after tomorrow', '昨天和前天', '大前天'):
            self.assertEqual(plan(words, valid).status, 'clarification')

    def test_adjacent_month_keeps_other_filters_across_year_and_leap_boundaries(self):
        for words, before, after in (
                ('What about the month before that?', ('2032-01-01', '2032-01-31'), ('2031-12-01', '2031-12-31')),
                ('下一个月呢？', ('2031-12-01', '2031-12-31'), ('2032-01-01', '2032-01-31')),
                ('The following month', ('2032-01-01', '2032-01-31'), ('2032-02-01', '2032-02-29')),
                ('再往前一个月', ('2031-03-01', '2031-03-31'), ('2031-02-01', '2031-02-28'))):
            with self.subTest(words=words):
                previous = {**PREVIOUS, 'date': dict(zip(('from', 'to'), before))}
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'date': dict(zip(('from', 'to'), after))})

    def test_adjacent_month_requires_an_enabled_complete_single_month(self):
        words = '下一个月呢'
        result = plan(words, previous=None)
        self.assertEqual((result.status, result.reason, result.filters), ('clarification', 'refine_without_context', {}))
        no_date = {key: value for key, value in PREVIOUS.items() if key != 'date'}
        result = plan(words, previous=no_date)
        self.assertEqual((result.status, result.reason, result.filters), ('clarification', 'date_context_unavailable', no_date))
        for start, end in ((None, '2032-02-29'), ('2032-02-01', None),
                           ('2032-02-01', '2032-02-28'), ('2032-02-29', '2032-02-29'),
                           ('2031-12-01', '2032-01-31')):
            with self.subTest(start=start, end=end):
                previous = {**PREVIOUS, 'date': {'from': start, 'to': end}}
                result = plan(words, previous=previous)
                self.assertEqual((result.status, result.reason), ('clarification', 'adjacent_month_reference_unavailable'))
                self.assertEqual(result.filters, previous)
        for words, start, end in (('the month before that', '0001-01-01', '0001-01-31'),
                                  ('the following month', '9999-12-01', '9999-12-31')):
            previous = {**PREVIOUS, 'date': {'from': start, 'to': end}}
            with self.subTest(start=start, end=end):
                result = plan(words, previous=previous)
                self.assertEqual((result.status, result.reason, result.filters), ('clarification', 'invalid_date', previous))

        entities = resolved_entities(words)
        entities['enabled'] = [facet for facet in entities['enabled'] if facet != 'date']
        result = plan_query(words, now=NOW, entities=entities, previous_filters=PREVIOUS, refine=True)
        self.assertEqual((result.status, result.reason, result.filters), ('clarification', 'date_unavailable', PREVIOUS))
        invalid = plan(words, previous={'date': {'from': '2032-02-30', 'to': '2032-03-31'}})
        self.assertEqual(invalid.reason, 'invalid_previous_filters')

    def test_adjacent_month_does_not_override_clock_dates_or_colliding_entities(self):
        previous = {**PREVIOUS, 'date': {'from': '2031-12-01', 'to': '2031-12-31'}}
        for words in ('last month', '上个月', '上個月'):
            with self.subTest(words=words):
                result = plan(words, previous=previous)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**previous, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}})
        for words, label in (('the following month', 'following month'), ('下一个月呢', '下一个月')):
            with self.subTest(words=words):
                entities = resolved_entities(words)
                entities['groups']['people'] = ['301']
                entities['labels'] = [label]
                result = plan_query(words, now=NOW, entities=entities, previous_filters=previous, refine=True)
                self.assertEqual((result.status, result.reason), ('clarification', 'ambiguous_date_entity'))
                self.assertEqual(result.filters, previous)
        for words in ('next month', '下个月'):
            with self.subTest(words=words):
                self.assertIsNone(query_mode(words))
                self.assertEqual(plan(words, previous=previous).status, 'clarification')

    def test_description_search_keeps_its_reviewed_concept_when_the_year_changes(self):
        from app.access.search_intent import plan_query as plan_description

        words = 'same month in 2031'
        previous = {**PREVIOUS, 'descriptive': {'version': 1,
                    'concepts': [{'surface': 'flying a kite', 'alternatives': ['flying a kite', 'kite flying']}]}}
        result = plan_description(words, now=NOW, entities=resolved_entities(words),
                                  previous_filters=previous, planner=None)
        self.assertEqual(result.status, 'ready', result)
        self.assertEqual(result.filters, {**previous, 'date': {'from': '2031-09-01', 'to': '2031-09-30'}})

    def test_people_answer_requires_context_and_a_valid_current_filter_shape(self):
        missing = self.people_answer('Sample Child', previous=None)
        self.assertEqual(missing.status, 'clarification')
        self.assertEqual(missing.reason, 'refine_without_context')

        invalid = self.people_answer('Sample Child', previous={'date': {'from': 'not-a-date', 'to': None}})
        self.assertEqual(invalid.status, 'clarification')
        self.assertEqual(invalid.reason, 'invalid_previous_filters')

    def test_people_answer_needs_explicit_relation_for_multiple_names(self):
        for words in ('Sample Child Sample Adult', '示例儿童 示例成人'):
            with self.subTest(words=words):
                result = self.people_answer(words)
                self.assertEqual(result.status, 'clarification', result)
                self.assertEqual(result.reason, 'ambiguous_people_answer')
                self.assertEqual(result.filters, PREVIOUS)

    def test_people_answer_does_not_consume_quotes_actions_or_other_conditions(self):
        for words in ('"Sample Child"', 'find Sample Child', 'open Sample Child',
                      'delete Sample Child', 'Sample Child at Mars',
                      'Sample Child September 2032'):
            with self.subTest(words=words):
                self.assertIsNone(self.people_answer(words))

        # A non-people facet in the same phrase is an ordinary search request,
        # not an answer that should replace only the people slot.
        self.assertIsNone(self.people_answer('Sample Child and Park'))

    def test_people_answer_rejects_ambiguous_resolvers_and_operator_label_collisions(self):
        entities = resolved_entities('Sample Child')
        entities['ambiguous'] = True
        ambiguous = self.people_answer('Sample Child', entities=entities)
        self.assertEqual(ambiguous.status, 'clarification')
        self.assertEqual(ambiguous.reason, 'ambiguous_entities')

        entities = resolved_entities('Sample Child and Sample Adult')
        entities['labels'].append('and')
        collision = self.people_answer('Sample Child and Sample Adult', entities=entities)
        self.assertEqual(collision.status, 'clarification')
        self.assertEqual(collision.reason, 'ambiguous_entities')

    def test_correction_surface_whitespace_mixed_scripts_and_quoted_literals(self):
        cases = {
            '  no, I meant videos  ': {**PREVIOUS, 'media': ['video']},
            '不是photos，是videos': {**PREVIOUS, 'media': ['video']},
            'I meant视频': {**PREVIOUS, 'media': ['video']},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', (words, result))
                self.assertEqual(result.filters, expected)

        words = 'find photos containing "no, I meant videos"'
        self.assertEqual(query_mode(words), 'search')
        result = plan_query(words, now=NOW, entities=resolved_entities(words),
                            previous_filters=PREVIOUS, refine=False)
        self.assertEqual(result.status, 'ready', result)
        self.assertEqual(result.filters, {'media': ['image'], 'text': 'no, I meant videos'})

    def test_correction_keeps_original_validation_and_requires_refinement_context(self):
        for words in ('actually, February 31, 2032',
                      'not February 31, 2032 but August 2032',
                      'not September 2032 but February 31, 2032'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'invalid_date')
                self.assertEqual(result.filters, PREVIOUS)

        # A correction cannot turn a new search into a refinement or reset.
        result = plan_query('no, I meant videos', now=NOW,
                            entities=resolved_entities('no, I meant videos'),
                            previous_filters=PREVIOUS, refine=False)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'refine_without_context')

        invalid_previous = {'media': ['photos']}
        result = plan('no, I meant videos', previous=invalid_previous)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'invalid_previous_filters')

    def test_correction_rejects_colliding_resolved_labels_and_extra_body_operations(self):
        for words, label, reason in (('I meant videos', 'videos', 'ambiguous_media_entity'),
                                     ('actually, September 2032', 'September', 'ambiguous_date_entity')):
            entities = resolved_entities('')
            entities['groups']['people'] = ['301']
            entities['labels'] = [label]
            with self.subTest(words=words, label=label):
                result = plan_query(words, now=NOW, entities=entities,
                                    previous_filters=PREVIOUS, refine=True)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, reason)
                self.assertEqual(result.filters, PREVIOUS)

        for words in ('actually, videos and any date',
                      'actually, videos and same person',
                      'not photos but videos and remove the date filter'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'unsupported_correction')
                self.assertEqual(result.filters, PREVIOUS)

    def test_bilingual_media_and_date_corrections_replace_exactly_one_slot(self):
        cases = {
            # Intro forms state one positive replacement and inherit every
            # other reviewed constraint from the prior result.
            'no, I meant videos': {**PREVIOUS, 'media': ['video']},
            'I meant photos': PREVIOUS,
            'actually, August 2032': {
                **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
            '不对，我说的是视频': {**PREVIOUS, 'media': ['video']},
            '我说的是2032年8月': {
                **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
            'actually，我说的是2032年8月': {
                **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
            # Paired forms must agree with the old value in PREVIOUS and
            # resolve both sides to the same single slot.
            'not photos but videos': {**PREVIOUS, 'media': ['video']},
            'not photos, but videos': {**PREVIOUS, 'media': ['video']},
            '不是照片，是视频': {**PREVIOUS, 'media': ['video']},
            '不是2032年9月，而是2032年8月': {
                **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
            'not September 2032 but August 2032': {
                **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', (words, result))
                self.assertEqual(result.filters, expected)

    def test_correction_requires_a_prior_result_and_an_existing_target_slot(self):
        for words in ('no, I meant videos', '不对，我说的是视频',
                      'not photos but videos', '不是照片，是视频'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=None)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'refine_without_context')

        for words, slot in (('actually, videos', 'media'),
                            ('我说的是2032年8月', 'date')):
            previous = {key: value for key, value in PREVIOUS.items() if key != slot}
            with self.subTest(words=words):
                result = plan(words, previous=previous)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'correction_target_unavailable')
                self.assertEqual(result.filters, previous)

    def test_paired_corrections_fail_closed_on_mismatch_cross_slot_and_extra_operations(self):
        cases = {
            'not videos but photos': 'correction_mismatch',
            '不是视频，是照片': 'correction_mismatch',
            'not August 2032 but July 2032': 'correction_mismatch',
            'not photos but August 2032': 'unsupported_correction',
            'not photos but videos in August 2032': 'unsupported_correction',
            'not Sample Child but Sample Adult': 'unsupported_correction',
            'no, I meant videos and any date': 'unsupported_correction',
            'actually, videos, same person': 'unsupported_correction',
            'no, I meant videos on Mars': 'unsupported_condition',
            'no, I meant videos, not Sample Child': 'unsupported_negation',
        }
        for words, reason in cases.items():
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, reason)
                self.assertEqual(result.filters, PREVIOUS)

    def test_correction_validates_original_syntax_limits_and_entity_collisions(self):
        for words, expected_reason in (
                ('actually, videos containing "unfinished', 'ambiguous_quote'),
                ('no, I meant videos ' + ('x' * 1024), 'invalid_query'),
                ('我说的是视频' + ('中' * 600), 'invalid_query'),
                ('I meant videos \ud800', 'invalid_query')):
            with self.subTest(length=len(words)):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, expected_reason)

        words = 'no, I meant Sample Child videos'
        result = plan(words)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'unsupported_correction')
        self.assertEqual(result.filters, PREVIOUS)

        # Even an entity label inside the correction introducer is ambiguous;
        # it cannot be consumed as harmless framing.
        entities = resolved_entities('')
        entities['groups']['people'] = ['301']
        entities['labels'] = ['I meant']
        result = plan_query('I meant videos', now=NOW, entities=entities,
                            previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'ambiguous_entities')
        self.assertEqual(result.filters, PREVIOUS)

    def test_each_removal_changes_only_the_requested_slot(self):
        cases = {
            'date': ('any date', 'all time', 'remove the date filter', '不限日期', '取消时间筛选'),
            'people': ('anyone', 'clear people filter', '不限人物'),
            'locations': ('anywhere', 'remove location filter', '不限地点'),
            'tags': ('any tag', 'clear the tag filter', '取消标签筛选'),
            'text': ('any text', 'remove text filter', '不限内容', '取消文字筛选'),
            'media': ('any media type', 'clear media type filter', '不限类型'),
        }
        before = deepcopy(PREVIOUS)
        for slot, queries in cases.items():
            for words in queries:
                with self.subTest(words=words):
                    self.assertEqual(query_mode(words), 'refine')
                    result = plan(words)
                    self.assertEqual(result.status, 'ready', result)
                    self.assertEqual(result.filters, {k: v for k, v in PREVIOUS.items() if k != slot})
        self.assertEqual(PREVIOUS, before)

    def test_combined_removal_and_explicit_replacement_of_other_slot(self):
        for words in ('only videos, any date', '不限日期，只看视频', '只看视频，不限日期'):
            result = plan(words)
            self.assertEqual(result.status, 'ready', (words, result))
            self.assertEqual(result.filters, {**{k: v for k, v in PREVIOUS.items() if k != 'date'},
                                               'media': ['video']})
        for words in ('any date and anyone', '不限日期和不限人物'):
            result = plan(words)
            self.assertEqual(result.status, 'ready', (words, result))
            self.assertEqual(result.filters, {k: v for k, v in PREVIOUS.items() if k not in {'date', 'people'}})

    def test_closed_media_only_refinement_replaces_only_media_slot(self):
        cases = {
            'videos only': {**PREVIOUS, 'media': ['video']},
            'only videos': {**PREVIOUS, 'media': ['video']},
            'Refine the last search to videos only': {**PREVIOUS, 'media': ['video']},
            'Refine my last search to videos only': {**PREVIOUS, 'media': ['video']},
            'Refine last search to videos only': {**PREVIOUS, 'media': ['video']},
            'Refine the last search to show videos only': {**PREVIOUS, 'media': ['video']},
            'Refine my last search to show videos only': {**PREVIOUS, 'media': ['video']},
            'Could you narrow it to videos?': {**PREVIOUS, 'media': ['video']},
            'Please narrow the results to the videos': {**PREVIOUS, 'media': ['video']},
            'Narrow the search to photos': PREVIOUS,
            'only photos': PREVIOUS,
            'photos only': PREVIOUS,
            '只看视频': {**PREVIOUS, 'media': ['video']},
            '只看照片': PREVIOUS,
            '只看影片': {**PREVIOUS, 'media': ['video']},
            '只看图片': PREVIOUS,
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, expected)

        dated = {**PREVIOUS, 'media': ['image'],
                 'date': {'from': '2025-09-01', 'to': '2025-09-30'}}
        video_only = plan('Refine the last search to videos only', previous=dated)
        self.assertEqual(video_only.status, 'ready', video_only)
        self.assertEqual(video_only.filters, {**dated, 'media': ['video']})
        october = plan('October 2025', previous=video_only.filters)
        self.assertEqual(october.status, 'ready', october)
        self.assertEqual(october.filters, {
            **video_only.filters, 'date': {'from': '2025-10-01', 'to': '2025-10-31'}})
        unbound = plan('Could you narrow it to videos?', previous=None)
        self.assertEqual(unbound.status, 'clarification')
        self.assertEqual(unbound.reason, 'refine_without_context')

    def test_polite_narrowing_accepts_supported_conditions_and_keeps_unmentioned_filters(self):
        month = {'from': '2032-10-01', 'to': '2032-10-31'}
        cases = (
            ('Could you narrow it to October?', {**PREVIOUS, 'date': month}),
            ('Please narrow the results to the videos from October?',
             {**PREVIOUS, 'date': month, 'media': ['video']}),
            ('Can we narrow it to videos from October?',
             {**PREVIOUS, 'date': month, 'media': ['video']}),
            ('Narrow the search to videos of Sample Adult',
             {**PREVIOUS, 'media': ['video'], 'people': {'ids': ['302'], 'match': 'any'}}),
        )
        for words, filters in cases:
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, filters)
                self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')

    def test_spoken_chinese_video_refinement_keeps_unmentioned_filters(self):
        expected = {**PREVIOUS, 'media': ['video'],
                    'date': {'from': '2032-10-01', 'to': '2032-10-31'}}
        for words in ('请只看十月的视频', '麻烦只看十月的视频', '小贾，麻烦只看十月的视频',
                      '能不能只看十月的视频', '可以只看十月的视频吗', '那只看十月的视频'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, expected)
                self.assertEqual(plan(words, previous=None).reason, 'refine_without_context')
        negative = plan('麻烦只看十月的视频，不要屏幕截图')
        self.assertEqual(negative.status, 'clarification')
        self.assertEqual(negative.reason, 'unsupported_negation')

    def test_media_only_refinement_stays_closed_around_negation_quotes_and_residue(self):
        for words in ('videos only without a hat', 'only videos with an unknown scene',
                      'videos only at Mars',
                      'Refine the last search to videos only without a hat',
                      'Refine the last search to videos only at Mars',
                      'Refine my last search to videos only and no people',
                      'Could you narrow it to videos without a hat?',
                      'Could you narrow it to videos and delete the photos?'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification', result)
                self.assertEqual(result.filters, PREVIOUS)

        for literal in ('videos only', 'Could you narrow it to videos?'):
            with self.subTest(literal=literal):
                words = f'containing "{literal}"'
                self.assertIsNone(query_mode(words))
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**PREVIOUS, 'text': literal})

    def test_conflicting_replacement_unknown_conditions_and_negation_clarify(self):
        for words in ('any date, only September 2032', 'only September 2032, any date',
                      'anyone, only Sample Child', 'any text containing "海边"',
                      'any date except Sample Child', 'any date or anyone',
                      'any date, mysterious place', 'do not remove date filter',
                      '不要取消日期筛选', '不限日期以后', 'remove all filters'):
            result = plan(words)
            self.assertEqual(result.status, 'clarification', (words, result))
        self.assertEqual(plan('only September 2032, any date').reason, 'conflicting_refinement')

    def test_no_context_invalid_context_or_new_search_does_not_reset_filters(self):
        self.assertEqual(plan('any date', previous=None).reason, 'refine_without_context')
        self.assertEqual(plan('any date', previous={'unknown': True}).reason, 'invalid_previous_filters')
        result = plan_query('find photos any date', now=NOW, entities=resolved_entities(''),
                            previous_filters=PREVIOUS, refine=False)
        self.assertEqual(result.status, 'clarification')

    def test_quotes_remain_literal_and_syntax_looking_reviewed_labels_clarify(self):
        result = plan('only photos containing "ANY DATE", anyone')
        self.assertEqual(result.status, 'ready', result)
        self.assertEqual(result.filters['text'], 'ANY DATE')
        self.assertIn('date', result.filters)
        self.assertNotIn('people', result.filters)
        words = 'only photos containing "any date"'
        result = plan(words)
        self.assertEqual(result.filters['text'], 'any date')
        self.assertIn('date', result.filters)
        self.assertIsNone(query_mode('"any date"'))
        entities = resolved_entities('')
        entities['groups']['people'] = ['301']
        entities['labels'] = ['Anyone']
        result = plan_query('anyone', now=NOW, entities=entities,
                            previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.reason, 'ambiguous_entities')

    def test_bounded_people_references_preserve_prior_slots_and_cardinality(self):
        plural = deepcopy(PREVIOUS)
        plural['people'] = {'ids': ['301', '302'], 'match': 'all'}
        singular = deepcopy(PREVIOUS)
        singular['people'] = {'ids': ['301'], 'match': 'any'}
        plural_markers = ('same people', 'these people', 'those people', 'them', 'they', 'their',
                          '同一批人', '他们', '她们', '这些人', '那些人')
        singular_markers = ('same person', 'he', 'she', 'him', 'her', 'his',
                            '他', '她', '这个人', '那个人')

        for marker in plural_markers:
            with self.subTest(marker=marker):
                self.assertEqual(query_mode(marker), 'refine')
                result = plan(marker, previous=plural)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, plural)
        for marker in singular_markers:
            with self.subTest(marker=marker):
                self.assertEqual(query_mode(marker), 'refine')
                result = plan(marker, previous=singular)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, singular)

        # The prior people operator is an opaque resolved constraint. Reuse it
        # exactly for both supported match modes; never reconstruct IDs.
        for match in ('any', 'all'):
            previous = deepcopy(plural)
            previous['people']['match'] = match
            result = plan('same people', previous=previous)
            self.assertEqual(result.status, 'ready', result)
            self.assertEqual(result.filters['people'], previous['people'])
            self.assertEqual({key: value for key, value in result.filters.items() if key != 'people'},
                             {key: value for key, value in previous.items() if key != 'people'})

    def test_people_references_combine_with_date_and_media_without_dropping_other_slots(self):
        result = plan('same people, last month')
        self.assertEqual(result.status, 'ready', result)
        self.assertEqual(result.filters, {
            **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}})

        plural = deepcopy(PREVIOUS)
        plural['people'] = {'ids': ['301', '302'], 'match': 'all'}
        cases = {
            'show videos of them': {**plural, 'media': ['video']},
            'their videos': {**plural, 'media': ['video']},
            '他们上个月的视频': {**plural, 'media': ['video'],
                               'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=plural)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, expected)

        self.assertEqual(query_mode('his photos'), 'refine')
        singular = deepcopy(PREVIOUS)
        singular['people'] = {'ids': ['301'], 'match': 'any'}
        his_photos = plan('his photos', previous=singular)
        self.assertEqual(his_photos.status, 'ready', his_photos)
        self.assertEqual(his_photos.filters, singular)

        for words, expected in (
                ('same people and last month', {
                    **PREVIOUS, 'date': {'from': '2032-08-01', 'to': '2032-08-31'}}),
                ('同一批人和上个月的视频', {
                    **PREVIOUS, 'media': ['video'],
                    'date': {'from': '2032-08-01', 'to': '2032-08-31'}})):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, expected)

        removed = plan('same people, any date')
        self.assertEqual(removed.status, 'ready', removed)
        self.assertEqual(removed.filters, {key: value for key, value in PREVIOUS.items() if key != 'date'})

    def test_people_reference_context_and_cardinality_fail_closed(self):
        for words in ('same people', 'them', '他们', 'he', 'she', '他', '她'):
            with self.subTest(words=words):
                missing_context = plan(words, previous=None)
                self.assertEqual(missing_context.status, 'clarification')
                self.assertEqual(missing_context.reason, 'refine_without_context')
                self.assertNotIn('people', missing_context.filters)
                without_people = {key: value for key, value in PREVIOUS.items() if key != 'people'}
                missing_people = plan(words, previous=without_people)
                self.assertEqual(missing_people.status, 'clarification')
                self.assertEqual(missing_people.reason, 'people_reference_unavailable')

        for words, previous in (
                ('these people', {'people': {'ids': ['301'], 'match': 'any'}}),
                ('same person', {'people': {'ids': ['301', '302'], 'match': 'all'}}),
                ('same people', {'people': {'ids': ['301'], 'match': 'invalid'}})):
            with self.subTest(words=words, previous=previous):
                result = plan(words, previous=previous)
                self.assertEqual(result.status, 'clarification')
                expected = 'invalid_previous_filters' if previous['people']['match'] == 'invalid' else 'ambiguous_people_reference'
                self.assertEqual(result.reason, expected)

        for words in ('him and her', '他和她'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'ambiguous_people_reference')
                self.assertEqual(result.filters, PREVIOUS)

        plural = {'people': {'ids': ['301', '302'], 'match': 'all'}}
        for words in ('he', 'she'):
            with self.subTest(words=words):
                result = plan(words, previous=plural)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'ambiguous_people_reference')
                self.assertEqual(result.filters, plural)

    def test_people_reference_collisions_and_explicit_people_edits_clarify(self):
        entities = resolved_entities('same people Sample Child')
        result = plan_query('same people Sample Child', now=NOW, entities=entities,
                            previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'conflicting_people_reference')

        entities = resolved_entities('same people')
        entities['labels'] = ['them']
        result = plan_query('them', now=NOW, entities=entities,
                            previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'ambiguous_entities')

        for marker in ('he', 'she', '他', '她'):
            with self.subTest(marker=marker):
                entities = resolved_entities(marker)
                entities['labels'] = [marker]
                result = plan_query(marker, now=NOW, entities=entities,
                                    previous_filters=PREVIOUS, refine=True)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, 'ambiguous_entities')
                self.assertEqual(result.filters, PREVIOUS)

        entities = resolved_entities('')
        entities['groups']['people'] = ['301']
        entities['labels'] = ['他山']
        result = plan_query('他山', now=NOW, entities=entities,
                            previous_filters=PREVIOUS, refine=True)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'ambiguous_entities')

        for words in ('same people, anyone', 'same people, last month except Sample Child',
                      'same people 13月', 'same people, only photos and videos'):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'clarification', result)
                self.assertEqual(result.filters, PREVIOUS)
        self.assertEqual(plan('same people, anyone').reason, 'conflicting_people_reference')

    def test_people_reference_markers_inside_quotes_remain_literal_text(self):
        self.assertIsNone(query_mode('"them"'))
        self.assertIsNone(query_mode('gather'))
        self.assertIsNone(query_mode('Herbert'))
        self.assertIsNone(query_mode('other people'))
        self.assertIsNone(query_mode('containing "they"'))
        for marker in ('them', 'same people', '他们', 'he', 'she', '他', '她'):
            words = f'only photos containing "{marker}"'
            with self.subTest(marker=marker):
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters['text'], marker)
                self.assertEqual(result.filters['people'], PREVIOUS['people'])

    def test_guitar_compounds_are_not_person_references(self):
        for words in ('吉他', '吉他手', '其他', '其他人', '他人', '利他', '排他'):
            with self.subTest(words=words):
                self.assertNotEqual(query_mode(words), 'refine')
                result = plan(words)
                self.assertNotEqual(result.reason, 'people_reference_unavailable', result)
                self.assertEqual(result.reason, 'unsupported_condition', result)
        for words in ('find photos of 吉他', 'find photos of 吉他手'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'search')

        for marker in ('吉他', '吉他手'):
            words = f'only photos containing "{marker}"'
            with self.subTest(quoted=words):
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters['text'], marker)
                self.assertEqual(result.filters['people'], PREVIOUS['people'])

    def test_reference_wrapper_preserves_original_validation(self):
        cases = (
            ('him containing "unfinished', 'ambiguous_quote'),
            ('him containing ""', 'ambiguous_quote'),
            ('him ' + ('x' * 1024), 'invalid_query'),
            ('他' + ('中' * 600), 'invalid_query'),
            ('him \ud800', 'invalid_query'),
        )
        for words, expected_reason in cases:
            with self.subTest(expected_reason=expected_reason, length=len(words)):
                result = plan(words)
                self.assertEqual(result.status, 'clarification')
                self.assertEqual(result.reason, expected_reason)

        invalid_previous = {'people': {'ids': ['301'], 'match': 'unknown'}}
        result = plan('him', previous=invalid_previous)
        self.assertEqual(result.status, 'clarification')
        self.assertEqual(result.reason, 'invalid_previous_filters')


class SearchRefinementHttpTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.AssistantJointSearchTests('test_text_union_dedup_reasons_and_authored_first_order')
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)

    def test_a_weekend_followup_keeps_the_reviewed_people_media_and_text(self):
        initial = self.fixture.turn(
            'find Sample Child and Sample Adult photos in September 2032 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual([item['id'] for item in initial['items']], ['103'])
        # The fixed HTTP clock is 2033-05-18 UTC; the earlier search date is
        # deliberately different to prove the new relative date uses that clock.
        expected = {**initial['filters'], 'date': {'from': '2033-05-14', 'to': '2033-05-15'}}
        for words in ('last weekend', '上週末', '改成 last weekend'):
            with self.subTest(words=words):
                result = self.fixture.turn(words, context=initial['context']).json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(result['filters'], expected)
                self.assertEqual(result['items'], [])
                self.assertEqual(result['total'], 0)
        denied = self.fixture.turn('上週末', context=initial['context'], token=OTHER)
        self.assertNotEqual(denied.status_code, 200)

    def test_removing_date_keeps_joint_people_and_literal_over_http(self):
        initial = self.fixture.turn('找2031年9月示例儿童和示例成人包含“海边”的照片').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['total'], 0)
        result = self.fixture.turn('不限日期', context=initial['context']).json()
        self.assertEqual(result['kind'], 'results', result)
        self.assertNotIn('date', result['filters'])
        self.assertEqual(result['filters']['people'], initial['filters']['people'])
        self.assertEqual(result['filters']['text'], '海边')
        self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertNotEqual(result['context']['fingerprint'], initial['context']['fingerprint'])

    def test_corrections_replay_exact_filters_and_return_exact_synthetic_results(self):
        initial = self.fixture.turn(
            'find Sample Child and Sample Adult photos in September 2032 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual([item['id'] for item in initial['items']], ['103'])

        # One-slot date correction keeps the media, people and literal text
        # filters. The synthetic fixture has no matching August asset.
        corrected_date = self.fixture.turn(
            'not September 2032 but August 2032', context=initial['context']).json()
        self.assertEqual(corrected_date['kind'], 'results', corrected_date)
        self.assertEqual(corrected_date['filters'], {
            **initial['filters'], 'date': {'from': '2032-08-01', 'to': '2032-08-31'}})
        self.assertEqual(corrected_date['items'], [])
        self.assertEqual(corrected_date['total'], 0)

        # A media correction also changes only its slot. There are no videos
        # with the inherited September date and people assignment.
        corrected_media = self.fixture.turn(
            'not photos but videos', context=initial['context']).json()
        self.assertEqual(corrected_media['kind'], 'results', corrected_media)
        self.assertEqual(corrected_media['filters'], {
            **initial['filters'], 'media': ['video']})
        self.assertEqual(corrected_media['items'], [])
        self.assertEqual(corrected_media['total'], 0)

    def test_correction_mismatch_and_missing_context_preserve_response_state(self):
        initial = self.fixture.turn('find photos containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        mismatch = self.fixture.turn(
            'not videos but photos', context=initial['context']).json()
        self.assertEqual(mismatch['kind'], 'clarification', mismatch)
        self.assertEqual(mismatch['filters'], initial['filters'])
        self.assertEqual(mismatch['context'], initial['context'])
        self.assertEqual(mismatch['items'], initial['items'])

        no_context = self.fixture.turn('no, I meant videos').json()
        self.assertEqual(no_context['kind'], 'clarification', no_context)
        self.assertIsNone(no_context['context'])
        self.assertEqual(no_context['items'], [])

    def test_bad_removal_keeps_result_and_unprivileged_user_cannot_reuse_context(self):
        initial = self.fixture.turn('find photos containing "海边"').json()
        for words in ('any text containing "海边"', 'any date mystery'):
            result = self.fixture.turn(words, context=initial['context']).json()
            self.assertEqual(result['kind'], 'clarification', result)
            self.assertEqual(result['context'], initial['context'])
            self.assertEqual(result['items'], initial['items'])
        denied = self.fixture.turn('any date', context=initial['context'], token=OTHER)
        self.assertNotEqual(denied.status_code, 200)
        no_context = self.fixture.turn('any date').json()
        self.assertEqual(no_context['kind'], 'clarification')
        self.assertIsNone(no_context['context'])

    def test_date_range_combines_with_people_and_text_and_reversed_range_keeps_context(self):
        initial = self.fixture.turn('find photos of 示例儿童和示例成人 from 2032-08-01 to 2032-09-30 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['filters']['date'], {'from': '2032-08-01', 'to': '2032-09-30'})
        self.assertEqual([item['id'] for item in initial['items']], ['103'])
        narrowed = self.fixture.turn('from 2032-09-02 to 2032-09-02', context=initial['context']).json()
        self.assertEqual(narrowed['kind'], 'results', narrowed)
        self.assertEqual(narrowed['filters'], {**initial['filters'],
                         'date': {'from': '2032-09-02', 'to': '2032-09-02'}})
        self.assertEqual([item['id'] for item in narrowed['items']], ['103'])
        invalid = self.fixture.turn('only from 2032-10-01 to 2032-09-01', context=initial['context']).json()
        self.assertEqual(invalid['kind'], 'clarification', invalid)
        self.assertEqual(invalid['context'], initial['context'])

    def test_year_followup_reuses_authorized_people_and_text_over_http(self):
        initial = self.fixture.turn('find photos of 示例儿童和示例成人 in September 2031 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['items'], [])
        next_year = self.fixture.turn('what about the same month in 2032?', context=initial['context']).json()
        self.assertEqual(next_year['kind'], 'results', next_year)
        self.assertEqual(next_year['filters'], {**initial['filters'],
                         'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        self.assertEqual([item['id'] for item in next_year['items']], ['103'])
        previous_year = self.fixture.turn('2031年同期', context=next_year['context']).json()
        self.assertEqual(previous_year['kind'], 'results', previous_year)
        self.assertEqual(previous_year['filters'], initial['filters'])
        self.assertEqual(previous_year['items'], [])
        leap_day = self.fixture.turn('find photos on 2032-02-29').json()
        refused = self.fixture.turn('same day in 2031', context=leap_day['context']).json()
        self.assertEqual(refused['kind'], 'clarification', refused)
        self.assertIn('does not occur', refused['reply'])
        self.assertEqual(refused['context'], leap_day['context'])

    def test_previous_day_revalidates_the_day_and_items_before_shifting(self):
        self.fixture.mutate("UPDATE assets SET taken_at='2032-09-02' WHERE id=103")
        from phone_discovery_fixture import NOW, reviewed
        from app.access.service import AccessService
        with self.fixture.connection() as db:
            self.fixture.install(reviewed(AccessService(db, clock=lambda: NOW)))
        initial = self.fixture.turn('find photos of Sample Child on 2032-09-02').json()
        self.assertIn('103', [item['id'] for item in initial['items']])
        context = initial['context']
        self.assertNotEqual(self.fixture.turn('前一天', context=context, token=OTHER).status_code, 200)
        altered = deepcopy(context)
        altered['filters']['date'] = {'from': '2032-08-31', 'to': '2032-08-31'}
        self.assertNotEqual(self.fixture.turn('前一天', context=altered).status_code, 200)
        self.fixture.mutate("UPDATE assets SET status='hidden' WHERE id=103")
        stale = self.fixture.turn('前一天', context=context)
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_adjacent_month_turns_move_only_the_date_and_return_scoped_items(self):
        initial = self.fixture.turn(
            'find photos of 示例儿童 and 示例成人 in Example region in October 2032 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['filters'], {
            'media': ['image'], 'date': {'from': '2032-10-01', 'to': '2032-10-31'},
            'people': {'ids': ['301', '302'], 'match': 'all'}, 'locations': ['601'], 'text': '海边'})
        self.assertEqual(initial['items'], [])
        for before, after in (('the month before that', '下一个月呢'),
                              ('再往前一个月', 'the following month')):
            with self.subTest(before=before, after=after):
                shifted = self.fixture.turn(before, context=initial['context']).json()
                self.assertEqual(shifted['kind'], 'results', shifted)
                self.assertEqual(shifted['filters'], {
                    **initial['filters'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in shifted['items']], ['103'])
                self.assertIsNone(shifted['effect'])
                back = self.fixture.turn(after, context=shifted['context']).json()
                self.assertEqual(back['kind'], 'results', back)
                self.assertEqual(back['filters'], initial['filters'])
                self.assertEqual(back['items'], [])
                self.assertIsNone(back['effect'])
        self.assertNotEqual(self.fixture.turn('下一个月呢', context=initial['context'], token=OTHER).status_code, 200)

    def test_same_dates_media_followup_returns_only_the_authorized_video_in_range(self):
        self.fixture.mutate("UPDATE assets SET taken_at='2032-09-02' WHERE id=102")
        from phone_discovery_fixture import NOW, reviewed
        from app.access.service import AccessService
        with self.fixture.connection() as db:
            self.fixture.install(reviewed(AccessService(db, clock=lambda: NOW)))
        initial = self.fixture.turn('find photos in September 2032').json()
        self.assertEqual([item['id'] for item in initial['items']], ['103', '101'])
        refined = self.fixture.turn('同样的日期，只看视频', context=initial['context']).json()
        self.assertEqual(refined['kind'], 'results', refined)
        self.assertEqual(refined['filters'], {**initial['filters'], 'media': ['video']})
        self.assertEqual([item['id'] for item in refined['items']], ['102'])

    def test_explicit_date_removal_can_include_video_with_missing_capture_date(self):
        initial = self.fixture.turn('find videos in September 2032').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['total'], 0)
        result = self.fixture.turn('any date', context=initial['context']).json()
        self.assertEqual(result['kind'], 'results', result)
        self.assertEqual(result['filters'], {'media': ['video']})
        self.assertEqual([item['id'] for item in result['items']], ['102'])
        self.assertIsNone(result['items'][0]['taken_at'])

    def test_people_reference_replays_context_and_replaces_only_explicit_slots(self):
        initial = self.fixture.turn(
            'find Sample Child and Sample Adult photos in August 2032 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertEqual(initial['total'], 0)
        self.assertEqual(initial['filters']['people'], {'ids': ['301', '302'], 'match': 'all'})

        date_result = self.fixture.turn('these people September 2032', context=initial['context']).json()
        self.assertEqual(date_result['kind'], 'results', date_result)
        self.assertEqual(date_result['filters'], {
            **initial['filters'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        self.assertEqual([item['id'] for item in date_result['items']], ['103'])

        media_result = self.fixture.turn('show videos of them', context=date_result['context']).json()
        self.assertEqual(media_result['kind'], 'results', media_result)
        self.assertEqual(media_result['filters'], {**date_result['filters'], 'media': ['video']})
        # The video has no reviewed assignment to this person, so retaining
        # the exact people constraint correctly yields no cards.
        self.assertEqual(media_result['items'], [])
        self.assertEqual(media_result['total'], 0)

    def test_people_reference_rejects_missing_or_nonpeople_context_and_keeps_it_on_clarification(self):
        without_people = self.fixture.turn('find photos').json()
        self.assertEqual(without_people['kind'], 'results', without_people)
        self.assertTrue(without_people['items'])  # Visible faces/cards do not supply a people filter.
        no_people = self.fixture.turn('them', context=without_people['context']).json()
        self.assertEqual(no_people['kind'], 'clarification', no_people)
        self.assertEqual(no_people['context'], without_people['context'])
        self.assertEqual(no_people['items'], without_people['items'])

        no_context = self.fixture.turn('them').json()
        self.assertEqual(no_context['kind'], 'clarification', no_context)
        self.assertIsNone(no_context['context'])
        self.assertEqual(no_context['items'], [])

    def test_people_reference_rejects_denied_tampered_and_stale_context(self):
        response = self.fixture.turn('find Sample Child and Sample Adult photos in September 2032')
        self.assertEqual(response.status_code, 200, response.text)
        initial = response.json()
        self.assertEqual(initial['kind'], 'results', initial)
        context = initial['context']

        denied = self.fixture.turn('same person', context=context, token=OTHER)
        self.assertNotEqual(denied.status_code, 200)

        tampered_context = deepcopy(context)
        tampered_context['filters']['people'] = {'ids': ['302'], 'match': 'any'}
        tampered = self.fixture.turn('same person', context=tampered_context)
        self.assertNotEqual(tampered.status_code, 200)

        self.fixture.mutate("UPDATE assets SET status='hidden' WHERE id=103")
        stale = self.fixture.turn('same person', context=context)
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_corrections_reject_denied_tampered_and_stale_context(self):
        response = self.fixture.turn(
            'find Sample Child and Sample Adult photos in September 2032')
        self.assertEqual(response.status_code, 200, response.text)
        initial = response.json()
        self.assertEqual(initial['kind'], 'results', initial)
        self.assertTrue(initial['items'])
        context = initial['context']

        denied = self.fixture.turn('not photos but videos', context=context, token=OTHER)
        self.assertNotEqual(denied.status_code, 200)

        tampered_context = deepcopy(context)
        tampered_context['filters']['media'] = ['video']
        tampered = self.fixture.turn('not photos but videos', context=tampered_context)
        self.assertNotEqual(tampered.status_code, 200)

        self.fixture.mutate("UPDATE assets SET status='hidden' WHERE id=103")
        stale = self.fixture.turn('not photos but videos', context=context)
        self.assertEqual(stale.status_code, 409, stale.text)


if __name__ == '__main__':
    unittest.main()
