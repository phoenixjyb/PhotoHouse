"""Pure bilingual search-v2 query planning; no providers or live data."""
from datetime import datetime
from pathlib import Path
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from app.access.assistant_query_plan import QueryPlan, plan_query, query_mode


NOW = datetime(2032, 9, 14, 16, 20)
ENTITIES = {
    'binding': 'a' * 64,
    'enabled': ['people', 'date', 'tags', 'locations', 'media', 'text'],
    'groups': {'people': ['301', '302'], 'tags': ['501'], 'locations': ['601']},
    'labels': ['Sample Child', '示例儿童', 'Sample Adult', '示例成人', '海边', 'Park', '公园'],
    'ambiguous': False,
}


def resolved_entities(words):
    outside = re.sub(r'[“"][^“”"]+[”"]', ' ', words)
    groups = {'people': [], 'tags': [], 'locations': []}
    labels = []
    for name, ident in (('Sample Child', '301'), ('示例儿童', '301'),
                        ('Sample Adult', '302'), ('示例成人', '302')):
        if name.casefold() in outside.casefold():
            groups['people'].append(ident)
            labels.append(name)
    for name, ident, facet in (('Park', '501', 'tags'), ('公园', '501', 'tags'),
                               ('Home', '601', 'locations')):
        if name.casefold() in outside.casefold():
            groups[facet].append(ident)
            labels.append(name)
    return {**ENTITIES, 'groups': groups, 'labels': labels}


def plan(words, *, entities=None, previous=None, refine=False):
    if entities is None:
        entities = resolved_entities(words)
    return plan_query(words, now=NOW, entities=entities,
                      previous_filters=previous, refine=refine)


class AssistantQueryPlanTests(unittest.TestCase):
    def test_all_media_modifies_the_noun_and_preserves_the_people_relation(self):
        september = {'from': '2032-09-01', 'to': '2032-09-30'}
        for words, media in (
                ('Show me all the photos from September 2032', ['image']),
                ('All pictures in September 2032', ['image']),
                ('Could you show me all of the videos from September 2032?', ['video']),
                ('找所有2032年9月的相片', ['image']),
                ('请帮我找出2032年9月的所有照片', ['image']),
                ('搜出全部2032年9月的视频', ['video']),
                ('帮我找一下2032年九月的全部视频', ['video']),
                ('2032年9月所有照片和视频', ['image', 'video']),
                ('All photos and videos from September 2032', ['image', 'video'])):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'search')
                self.assert_ready(words, {'date': september, 'media': media})
        for words, relation in (
                ('Find all photos of Sample Child or Sample Adult', 'any'),
                ('找出示例儿童或示例成人的所有照片', 'any'),
                ('找示例儿童和示例成人的全部照片', 'all')):
            with self.subTest(words=words):
                self.assert_ready(words, {'people': {'ids': ['301', '302'], 'match': relation},
                                          'media': ['image']})
        self.assert_ready('Find all videos containing "all photos"',
                          {'media': ['video'], 'text': 'all photos'})
        self.assert_ready('找所有的照片包含“全部视频”', {'media': ['image'], 'text': '全部视频'})
        for words in ('All videos', 'All photos from September', '九月的全部视频呢？'):
            self.assertEqual(query_mode(words), 'media_question')

    def test_all_media_never_swallows_a_label_condition_or_action(self):
        for words, label in (('Find all photos', 'All'), ('Show all the videos', 'all the'),
                             ('找所有照片', '所有'), ('找全部照片', '全部照片')):
            with self.subTest(words=words):
                entities = {**ENTITIES, 'groups': {'people': ['301']}, 'labels': [label]}
                self.assertEqual(plan(words, entities=entities).reason, 'ambiguous_media_entity')
        for words in ('Show all photos of everyone', 'Show me all of them', 'Show me all the',
                      'Find small photos', '找所有人的照片', '找全部照片并分享', '找所有的照片不要视频',
                      'Find all photos except September', 'Find all photos from 2032 and delete them',
                      'Show all photos from September 31, 2032', 'Find all photos and only videos',
                      'Find all photos indoors', '找2032年所有照片和未知类型',
                      '找出海的照片', '找出门的视频', '查找出行的照片'):
            with self.subTest(words=words):
                self.assertEqual(plan(words).status, 'clarification')
        for words in ('Find all my photos', '找我的所有照片', '找我们的全部视频'):
            self.assertEqual(plan(words).reason, 'personal_media_scope')

    def test_media_pair_is_separate_from_the_people_relation(self):
        for words, mode in (
                ('Find photos and videos of Sample Child or Sample Adult in September 2032', 'any'),
                ('Show me both photos and videos of Sample Child or Sample Adult in September 2032', 'any'),
                ('Show videos and pictures of Sample Child and Sample Adult in September 2032', 'all'),
                ('找示例儿童或示例成人2032年9月的照片和视频', 'any'),
                ('帮我找示例儿童和示例成人2032年9月的影片与相片', 'all')):
            with self.subTest(words=words):
                ready = plan(words)
                self.assertEqual(ready.status, 'ready', ready)
                self.assertEqual(ready.filters, {'media': ['image', 'video'],
                    'people': {'ids': ['301', '302'], 'match': mode},
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        self.assertEqual(plan('Find photos and videos containing "photos and videos"').filters,
                         {'text': 'photos and videos', 'media': ['image', 'video']})
        self.assertEqual(plan('找照片包含“照片和视频”').filters,
                         {'text': '照片和视频', 'media': ['image']})

    def test_mixed_media_does_not_discard_other_conditions_or_ambiguity(self):
        for words in ('Find photos videos', 'Find photos and videos not photos',
                      '找照片和视频，不要视频', 'Find only photos and videos in September',
                      'Find photos and videos and photos', '找照片和视频并分享',
                      'Find photos and videos of Sample Child and an unknown name',
                      'Find photos in September and videos in May',
                      'Find photos, videos and pictures', 'Find my both photos and videos',
                      'Find photos and September videos', 'Find photos and "picnic" videos',
                      'Find my photos and videos', '找2032年我的照片和视频',
                      'Find photos with videos', 'Find photos and videos containing videos'):
            with self.subTest(words=words):
                self.assertEqual(plan(words).status, 'clarification')
        for label in ('and', 'photos', 'photos and videos'):
            ambiguous = {**ENTITIES, 'groups': {'people': ['301']}, 'labels': [label]}
            self.assertEqual(plan('Find photos and videos in September', entities=ambiguous).status,
                             'clarification')

    def test_conversation_about_is_distinct_from_a_caption_cue(self):
        prior = {'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                 'date': {'from': '2026-09-01', 'to': '2026-09-30'}}
        for words, update in (
                ('What about videos?', {'media': ['video']}),
                ('how   about   just the videos?', {'media': ['video']}),
                ('What about 视频呢？', {'media': ['video']}),
                ('How about October?', {'date': {'from': '2026-10-01', 'to': '2026-10-31'}}),
                ('What about last year?', {'date': {'from': '2031-01-01', 'to': '2031-12-31'}}),
                ('What about photos about the picnic?', {'text': 'the picnic'}),
                ('How about “what about October?”', {'text': 'what about October?'})):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                result = plan(words, previous=prior, refine=True)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {**prior, **update})
        self.assertEqual(plan('find photos about the picnic').filters,
                         {'media': ['image'], 'text': 'the picnic'})
        self.assertEqual(plan('find photos containing "what about videos?"').filters,
                         {'media': ['image'], 'text': 'what about videos?'})
        for words in ('What about no videos?', 'how about 2024-02-31?', 'what about videos and photos?',
                      'What about videos and share them?', 'what about "broken', 'what about?'):
            with self.subTest(refusal=words):
                self.assertEqual(plan(words, previous=prior, refine=True).status, 'clarification')
        collision = {**resolved_entities('Sample Child'), 'labels': ['About']}
        result = plan('What about videos?', entities=collision, previous=prior, refine=True)
        self.assertEqual(result.reason, 'ambiguous_entities')
        self.assertEqual(plan('What about videos?', refine=True).reason, 'refine_without_context')

    def test_explicit_weekends_are_two_calendar_days_in_each_language(self):
        for words, media, start, end in (
                ('find photos from last weekend', 'image', '2032-09-11', '2032-09-12'),
                ('找上个周末的照片', 'image', '2032-09-11', '2032-09-12'),
                ('find 上週末的photos', 'image', '2032-09-11', '2032-09-12'),
                ('show videos this weekend', 'video', '2032-09-18', '2032-09-19'),
                ('找本周末的视频', 'video', '2032-09-18', '2032-09-19')):
            with self.subTest(words=words):
                result = plan(words)
                self.assertEqual(result.status, 'ready', result)
                self.assertEqual(result.filters, {
                    'media': [media], 'date': {'from': start, 'to': end}})
        across_year = plan_query('find photos from last weekend', now=datetime(2032, 1, 1),
                                 entities=resolved_entities(''), previous_filters=None,
                                 refine=False)
        self.assertEqual(across_year.filters['date'], {'from': '2031-12-27', 'to': '2031-12-28'})
        quoted = plan('find photos containing "last weekend"')
        self.assertEqual(quoted.filters, {'media': ['image'], 'text': 'last weekend'})
        conflicting = plan('find photos from last weekend and this month')
        self.assertEqual(conflicting.status, 'clarification', conflicting)

    def test_directional_month_fragments_do_not_mean_january(self):
        prior = {'date': {'from': '2024-09-01', 'to': '2024-09-30'}}
        for words in ('下一月呢', '上一月份呢', '下一月，照片呢？', '下一月拍的照片'):
            with self.subTest(words=words):
                self.assert_clarifies(words, 'unsupported_condition', previous=prior, refine=True)
        for words in ('查一下一月的照片', '帮我查一下 一月份的照片', '找一月照片'):
            with self.subTest(words=words):
                self.assert_ready(words, {'media': ['image'], 'date': {'from': '2032-01-01', 'to': '2032-01-31'}})

    def test_month_refinement_keeps_the_prior_year_but_explicit_dates_override(self):
        prior = {'media': ['video'], 'date': {'from': '2031-09-01', 'to': '2031-09-30'}}
        for words in ('改成十月份', '换成10月', 'only October'):
            with self.subTest(words=words):
                self.assert_ready(words, {**prior, 'date': {'from': '2031-10-01', 'to': '2031-10-31'}},
                                  previous=prior, refine=True)
        for words, year in (('改成今年十月份', 2032), ('改成2030年10月', 2030)):
            self.assert_ready(words, {**prior, 'date': {'from': f'{year}-10-01', 'to': f'{year}-10-31'}},
                              previous=prior, refine=True)
        self.assert_ready('找十月份照片', {'media': ['image'], 'date': {'from': '2032-10-01', 'to': '2032-10-31'}})
        multiple = {**prior, 'date': {'from': '2030-09-01', 'to': '2031-09-30'}}
        self.assert_clarifies('改成十月份', 'conflicting_dates', previous=multiple, refine=True)
        self.assert_ready('改成今年十月份', {**prior, 'date': {'from': '2032-10-01', 'to': '2032-10-31'}},
                          previous=multiple, refine=True)

    def test_reviewed_labels_cannot_silently_become_date_or_media_conditions(self):
        for label in ('May', 'September', '今天', 'videos'):
            with self.subTest(label=label):
                entities = {**ENTITIES, 'groups': {'people': ['301'], 'tags': [], 'locations': []},
                            'labels': [label]}
                self.assert_clarifies('find photos about ' + label, entities=entities)

    def test_search_openings_cannot_consume_names_or_change_quoted_content(self):
        for name, words in (('Jude', 'Hey Jude, could you show me photos?'),
                            ('小贾', '小贾，帮我找照片'), ('Any', 'Do we have any photos?')):
            with self.subTest(name=name):
                entities = {**ENTITIES, 'groups': {'people': ['301'], 'tags': [], 'locations': []},
                            'labels': [name]}
                self.assert_clarifies(words, 'ambiguous_entities', entities=entities)
        for literal in ('Jude, find my photos', '2032年9月的照片有吗？', '我们的照片'):
            self.assert_ready(f'find photos containing "{literal}"',
                              {'media': ['image'], 'text': literal})
        self.assert_ready('Can we see photos of Sample Child?',
                          {'people': {'ids': ['301'], 'match': 'any'}, 'media': ['image']})

    def test_month_questions_do_not_pick_one_of_two_possible_years(self):
        prior = {'date': {'from': '2031-09-01', 'to': '2032-09-30'}, 'media': ['image']}
        for words in ('Any videos from August?', '八月的视频有吗？', '有没有8月份的视频？'):
            with self.subTest(words=words):
                self.assert_clarifies(words, 'conflicting_dates', previous=prior, refine=True)

    def test_quoted_content_fits_existing_discovery_text_byte_limit(self):
        for literal in ('x' * 513, '海' * 171):
            with self.subTest(length=len(literal)):
                self.assert_clarifies('find photos containing "' + literal + '"', 'text_too_long')
        literal = 'x' * 512
        self.assert_ready('find photos containing "' + literal + '"',
                          {'media': ['image'], 'text': literal})

    def test_explicit_unquoted_content_cues_compile_only_the_exact_tail(self):
        cases = (
            ('find photos containing birthday cake',
             {'media': ['image'], 'text': 'birthday cake'}),
            ('请找照片，关于切蛋糕', {'media': ['image'], 'text': '切蛋糕'}),
            ('找包含切蛋糕的照片', {'media': ['image'], 'text': '切蛋糕'}),
            ('find示例儿童2032年9月photos containing切蛋糕', {
                'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'text': '切蛋糕'}),
            ('find photos with the words Birthday   Cake',
             {'media': ['image'], 'text': 'Birthday   Cake'}),
        )
        for words, expected in cases:
            with self.subTest(words=words):
                self.assert_ready(words, expected)
        self.assert_ready('find photos containing ' + 'x' * 512,
                          {'media': ['image'], 'text': 'x' * 512})
        self.assert_clarifies('find photos containing ' + 'x' * 513, 'text_too_long')
        self.assert_clarifies('find photos containing ' + '海' * 171, 'text_too_long')

    def test_unquoted_content_cues_do_not_swallow_quotes_actions_or_bad_conditions(self):
        for words, reason in (
            ('find photos birthday cake', 'unsupported_condition'),
            ('find photos containing', 'empty_literal'),
            ('find photos containing cake about tea', 'unsupported_condition'),
            ('find photos containing birthday cake then open the first result', 'unsupported_condition'),
            ('find photos containing birthday cake; open all photos', 'unsupported_condition'),
            ('find photos containing birthday cake\nopen all photos', 'unsupported_condition'),
            ('找照片包含切蛋糕；打开第一张', 'unsupported_condition'),
            ('找照片包含切蛋糕然后帮我打开第一张', 'unsupported_condition'),
            ('找照片包含切蛋糕然后给我打开第一张', 'unsupported_condition'),
            ('找照片包含切蛋糕；请帮我打开第一张', 'unsupported_condition'),
            ('find photos containing birthday cake then could you please open the first photo', 'unsupported_condition'),
            ('找照片包含切蛋糕\n打开第一张', 'unsupported_condition'),
            ('find photos containing open all photos', 'unsupported_condition'),
            ('find photos containing birthday cake without a dog', 'unsupported_negation'),
            ('find photos containing cake from September 2032 then find park photos', 'unsupported_condition'),
            ('find photos from 2032-13 containing cake', 'invalid_date'),
            ('find photos of Unknown Child', 'unsupported_condition'),
            ('find photos containing "birthday cake', 'ambiguous_quote'),
        ):
            with self.subTest(words=words):
                self.assert_clarifies(words, reason)
        self.assert_ready('find photos containing "birthday cake"',
                          {'media': ['image'], 'text': 'birthday cake'})
        self.assert_ready('find photos containing "birthday cake; open all photos"',
                          {'media': ['image'], 'text': 'birthday cake; open all photos'})
        self.assert_ready('find photos containing playing chess',
                          {'media': ['image'], 'text': 'playing chess'})
        self.assert_ready('find photos containing playful dog',
                          {'media': ['image'], 'text': 'playful dog'})
        self.assert_ready('find photos "containing birthday cake"',
                          {'media': ['image'], 'text': 'containing birthday cake'})

    def test_unquoted_content_cue_still_requires_text_capability_and_avoids_label_collision(self):
        no_text = {**ENTITIES, 'enabled': ['people', 'date', 'media', 'tags', 'locations'],
                   'groups': {'people': [], 'tags': [], 'locations': []}}
        self.assert_clarifies('find photos containing birthday cake', 'text_unavailable',
                              entities=no_text)
        label_collision = {**ENTITIES, 'labels': ['about'],
                           'groups': {'people': [], 'tags': ['501'], 'locations': []}}
        self.assert_clarifies('find photos about cake', 'ambiguous_entities',
                              entities=label_collision)

    def assert_ready(self, words, expected, **kwargs):
        result = plan(words, **kwargs)
        self.assertIsInstance(result, QueryPlan)
        self.assertEqual(result.status, 'ready', (words, result))
        self.assertEqual(result.version, 1)
        self.assertIsNone(result.reason)
        self.assertEqual(result.filters, expected)

    def assert_clarifies(self, words, reason=None, **kwargs):
        result = plan(words, **kwargs)
        self.assertEqual(result.status, 'clarification', (words, result))
        self.assertTrue(result.reason)
        if reason:
            self.assertEqual(result.reason, reason)
        return result

    def test_chinese_and_english_search_openings_and_media_paraphrases(self):
        expected = {'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}}
        for words in ('帮忙找示例儿童的照片', '能不能找示例儿童的相片',
                      '可以帮我找示例儿童的图片', 'please find photographs of Sample Child',
                      'could you show me pictures of Sample Child'):
            with self.subTest(words=words):
                self.assert_ready(words, expected)
        self.assert_ready('帮我查一下示例儿童的视频',
                          {'media': ['video'], 'people': {'ids': ['301'], 'match': 'any'}})
        self.assert_ready('find videos of Sample Child',
                          {'media': ['video'], 'people': {'ids': ['301'], 'match': 'any'}})

    def test_natural_read_only_openings_share_the_bounded_search_grammar(self):
        expected = {'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}}
        for words in (
            "I'm looking for photos of Sample Child",
            'I am looking for photos of Sample Child',
            'I would like to see photos of Sample Child',
            'do we have photos of Sample Child?',
            'can you pull up photos of Sample Child',
            'look for photos of Sample Child',
            'please look for photos of Sample Child',
            '我想看看示例儿童的照片', '我想看示例儿童的照片', '我想找示例儿童的照片',
            '想找示例儿童的照片', '想看示例儿童的照片', '有没有示例儿童的照片',
            '还有没有示例儿童的照片',
            "I'm looking for示例儿童的photos",
            'can you pull up示例儿童的照片',
        ):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'search')
                self.assert_ready(words, expected)

        self.assert_ready("I'm looking for Sample Child photos from September 2032 containing birthday cake", {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
            'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'text': 'birthday cake'})
        self.assert_ready('还有没有示例儿童2032年9月照片包含切蛋糕', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
            'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'text': '切蛋糕'})

        for words in ('look forward to photos', 'look for photoshoot',
                      'look for Sample Child photosunknown', 'find photos of Sample Child extra'):
            with self.subTest(words=words):
                self.assert_clarifies(words, 'unsupported_condition')
        self.assertIsNone(query_mode('lookforward photos'))
        self.assertIsNone(query_mode('looking for photos'))
        self.assert_ready('I am looking for photos containing "open the first result"',
                          {'media': ['image'], 'text': 'open the first result'})
        self.assert_ready('find photos containing "do we have"',
                          {'media': ['image'], 'text': 'do we have'})

    def test_read_only_openings_cannot_consume_reviewed_labels(self):
        for label in ('look for', 'do we have', '有没有', 'find'):
            with self.subTest(label=label):
                entities = {**ENTITIES, 'groups': {'people': ['301'], 'tags': [], 'locations': []},
                            'labels': [label]}
                self.assert_clarifies(label + ' photos', 'ambiguous_entities', entities=entities)

    def test_mixed_scripts_do_not_require_spaces_at_language_boundaries(self):
        cases = {
            'find示例儿童昨天的photos': {
                'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                'date': {'from': '2032-09-13', 'to': '2032-09-13'}},
            '找last week的videos': {
                'media': ['video'], 'date': {'from': '2032-09-06', 'to': '2032-09-12'}},
            '找September 2032的photos': {
                'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
            '找yesterday的photos': {
                'media': ['image'], 'date': {'from': '2032-09-13', 'to': '2032-09-13'}},
            '找from March to June 2024的photos': {
                'media': ['image'], 'date': {'from': '2024-03-01', 'to': '2024-06-30'}},
            '找March 5, 2032的photos': {
                'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            '找5 March的photos': {
                'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            '找September的photos': {
                'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
            '找示例儿童and示例成人的photos': {
                'media': ['image'], 'people': {'ids': ['301', '302'], 'match': 'all'}},
            '找示例儿童or示例成人的videos': {
                'media': ['video'], 'people': {'ids': ['301', '302'], 'match': 'any'}},
            'find照片containing“原样 Mixed 昨天 videos”': {
                'media': ['image'], 'text': '原样 Mixed 昨天 videos'},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'search')
                self.assert_ready(words, expected)
        self.assertEqual(query_mode('only视频'), 'refine')
        self.assert_ready('only视频', {'media': ['video'], 'text': 'beach'},
                          previous={'media': ['image'], 'text': 'beach'}, refine=True)

    def test_mixed_unknown_words_and_negation_never_drop_constraints(self):
        for words, reason in (
            ('找示例儿童without示例成人的photos', 'unsupported_negation'),
            ('找from June to March 2024的photos', 'invalid_date'),
            ('找March 32, 2032的photos', 'invalid_date'),
            ('find示例儿童的photos陌生条件', 'unsupported_condition'),
            ('找示例儿童在未知方言场景的photos', 'unsupported_condition'),
            ('find示例儿童的photosUnknown', 'unsupported_condition'),
            ('找示例儿童someday的photos', 'unsupported_condition'),
        ):
            with self.subTest(words=words):
                self.assert_clarifies(words, reason)
        # English words must still have a boundary inside Latin text.
        self.assertIsNone(query_mode('findphotos'))
        self.assertIsNone(query_mode('onlyvideos'))

    def test_explicit_dates_chinese_english_and_iso_day(self):
        cases = {
            'find photos taken in 2032-09-03': {'media': ['image'], 'date': {'from': '2032-09-03', 'to': '2032-09-03'}},
            '找2032年9月3日的照片': {'media': ['image'], 'date': {'from': '2032-09-03', 'to': '2032-09-03'}},
            'find photos from March 5, 2032': {'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            'find photos during September 2032': {'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
            'find photos from 5 March 2032': {'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            'find photos on March 5': {'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            'find photos on 5 March': {'media': ['image'], 'date': {'from': '2032-03-05', 'to': '2032-03-05'}},
            '找2032年的照片': {'media': ['image'], 'date': {'from': '2032-01-01', 'to': '2032-12-31'}},
            '找2032年九月的照片': {'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assert_ready(words, expected)

    def test_spaced_capture_dates_keep_precise_units_and_unrelated_conditions(self):
        for words, start, end in (
                ('找 2024 年 9 月的照片', '2024-09-01', '2024-09-30'),
                ('帮我查一下 2024 年 1 张照片', '2024-01-01', '2024-12-31'),
                ('找2024年1张照片', '2024-01-01', '2024-12-31'),
                ('找2024年9月1张照片', '2024-09-01', '2024-09-30'),
                ('找 2024 年 1 月 1 日的 1 张照片', '2024-01-01', '2024-01-01'),
                ('找 2024年 9月份 的照片', '2024-09-01', '2024-09-30'),
                ('找 ２０２４　年 九 月的照片', '2024-09-01', '2024-09-30'),
                ('找 2024 年 2 月 29 号的照片', '2024-02-29', '2024-02-29'),
                ('找 2024 年 二 月 二十九 日的照片', '2024-02-29', '2024-02-29'),
                ('找去年 9 月的照片', '2031-09-01', '2031-09-30'),
                ('找从 2030 年 9 月到 11 月的照片', '2030-09-01', '2030-11-30'),
                ('找从 2030 年 9 月到 2031 年 2 月的照片', '2030-09-01', '2031-02-28'),
                ('找从 2030 年 9 月 5 日至 2030 年 9 月 7 日的照片', '2030-09-05', '2030-09-07')):
            with self.subTest(words=words):
                self.assert_ready(words, {'media': ['image'], 'date': {'from': start, 'to': end}})
        for words in ('找 2023 年 2 月 29 日的照片', '找 2030 年 13 月的照片',
                      '找 20 24 年 9 月的照片', '找 2032 年 9 月和 10 月的照片',
                      '找 2024 年 11 张照片', '找 2030 年 9 月的第 1 张照片',
                      '找 2032 年 9 月 31 日到 2032 年 10 月 1 日的照片'):
            with self.subTest(words=words):
                self.assertEqual(plan(words).status, 'clarification')
        words = '找 2024 年 9 月的照片'
        entities = {**resolved_entities(words), 'labels': ['9 月'],
                    'groups': {'people': ['301'], 'locations': [], 'tags': []}}
        self.assertEqual(plan(words, entities=entities).reason, 'ambiguous_date_entity')
        self.assert_ready('找包含“2024 年 9 月”的照片', {'media': ['image'], 'text': '2024 年 9 月'})

    def test_chinese_month_suffix_is_consumed_as_part_of_the_month(self):
        now = datetime(2026, 10, 30, 12, 0)
        cases = {
            '找去年九月份的照片': {'media': ['image'], 'date': {'from': '2025-09-01', 'to': '2025-09-30'}},
            '找去年9月份的照片': {'media': ['image'], 'date': {'from': '2025-09-01', 'to': '2025-09-30'}},
            '找2025年9月份的照片': {'media': ['image'], 'date': {'from': '2025-09-01', 'to': '2025-09-30'}},
            '找九月份的照片': {'media': ['image'], 'date': {'from': '2026-09-01', 'to': '2026-09-30'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                result = plan_query(words, now=now, entities=resolved_entities(words),
                                    previous_filters=None, refine=False)
                self.assertEqual((result.status, result.filters), ('ready', expected), result)
                self.assertEqual(query_mode(words.removeprefix('找').removesuffix('的照片')),
                                 'refine')
        for words in ('去年13月份', '去年 13 月份', '2025年13月份', '2025 年 13 月份'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words),
                                 'refine' if words.startswith('2025') else None)
                result = plan_query('找' + words + '的照片', now=now,
                                    entities=resolved_entities(words), previous_filters=None,
                                    refine=False)
                self.assertEqual((result.status, result.reason), ('clarification', 'invalid_date'))

        for words in ('2025年9份', '2025年9份照片'):
            with self.subTest(words=words):
                self.assertIsNone(query_mode(words))
                result = plan_query('找' + words, now=now, entities=resolved_entities(words),
                                    previous_filters=None, refine=False)
                self.assertNotEqual(result.status, 'ready', result)

        self.assert_ready('find photos containing "月份"',
                          {'media': ['image'], 'text': '月份'})
        collision = {**ENTITIES,
                     'groups': {'people': ['301'], 'tags': [], 'locations': []},
                     'labels': ['九月份']}
        self.assert_clarifies('find photos 九月份', 'ambiguous_date_entity', entities=collision)

    def test_bilingual_date_ranges_are_inclusive_and_keep_other_conditions(self):
        cases = {
            'find photos from March to June 2024': ('2024-03-01', '2024-06-30'),
            'find photos between March 2024 and June 2024': ('2024-03-01', '2024-06-30'),
            'find photos from 2024-03-05 to 2024-06-07': ('2024-03-05', '2024-06-07'),
            'find photos 2024-03-05 to 2024-06-07': ('2024-03-05', '2024-06-07'),
            'find photos 从2024年3月到2024年6月': ('2024-03-01', '2024-06-30'),
            'find photos 2024年3月至6月': ('2024-03-01', '2024-06-30'),
            'find photos from March to June 1998': ('1998-03-01', '1998-06-30'),
        }
        for words, (start, end) in cases.items():
            with self.subTest(words=words):
                self.assert_ready(words, {'media': ['image'], 'date': {'from': start, 'to': end}})
        for words in ('find photos in March 1998', 'find photos from 5 March 1998'):
            self.assertEqual(plan(words).status, 'ready', words)
        for words in ('find photos from 1899-03-01 to 1899-06-01',
                      'find photos 12024-03-01 to 2024-06-01',
                      'find photos 2024年3月至6月5日', 'find photos from March 2024 to June'):
            self.assert_clarifies(words)
        self.assert_ready('find photos in 1998', {
            'media': ['image'], 'date': {'from': '1998-01-01', 'to': '1998-12-31'}})
        self.assert_ready('find photos of Sample Child from March to June 2024 at the beach', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
            'date': {'from': '2024-03-01', 'to': '2024-06-30'}, 'text': 'beach'})

    def test_malformed_or_ambiguous_date_ranges_clarify_and_quoted_ranges_stay_opaque(self):
        for words in (
            'find photos from June to March 2024',
            'find photos from March to',
            'find photos from 2024-03-30 to 2024-02-01',
            'find photos from March to June 2024 and between March 2024 and June 2024',
            'find photos from March to June 2024 and September 2024',
            'find photos without dates from March to June 2024',
            '找不要2024年3月至6月的照片',
        ):
            with self.subTest(words=words):
                self.assert_clarifies(words)
        self.assert_ready('find photos containing "from March to June 2024"', {
            'media': ['image'], 'text': 'from March to June 2024'})

    def test_whole_year_ranges_are_inclusive_in_chinese_english_and_mixed_input(self):
        for words in (
            '查找2019年到2020年的视频',
            '找从2019年至2020年的视频',
            'find videos from 2019 to 2020',
            'find videos between 2019 and 2020',
            'find videos from 2019 through 2020.',
            '查找2019到2020的videos',
            'find 2019年 through 2020年的视频',
            '找2019-2020的视频',
            'find videos 2019–2020',
            'find videos 2019—2020',
        ):
            with self.subTest(words=words):
                self.assert_ready(words, {'media': ['video'],
                                         'date': {'from': '2019-01-01', 'to': '2020-12-31'}})
        self.assert_ready('find photos between 1999 and 2000', {
            'media': ['image'], 'date': {'from': '1999-01-01', 'to': '2000-12-31'}})
        self.assert_ready('找2020年到2020年的视频', {
            'media': ['video'], 'date': {'from': '2020-01-01', 'to': '2020-12-31'}})
        self.assert_ready('find photos of Sample Child from 2019 to 2020 at the beach', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
            'date': {'from': '2019-01-01', 'to': '2020-12-31'}, 'text': 'beach'})

    def test_year_range_refinements_preserve_other_filters(self):
        previous = {'media': ['video'], 'people': {'ids': ['301'], 'match': 'all'},
                    'date': {'from': '2018-01-01', 'to': '2018-12-31'}, 'text': 'beach'}
        for words in ('2019年到2020年', '2019-2020', 'from 2019 to 2020',
                      'between 2019 and 2020', '2019年到2020年的视频', '2019–2020 videos'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                self.assert_ready(words, {**previous,
                    'date': {'from': '2019-01-01', 'to': '2020-12-31'}},
                    previous=previous, refine=True)
        self.assert_clarifies('2019年到2020年', 'refine_without_context', refine=True)

    def test_invalid_year_ranges_do_not_drop_endpoints_or_other_conditions(self):
        for words in (
            '找2020年到2019年的视频', 'find videos between 2020 and 2019',
            'find videos from 2019 to', 'find videos between 2019 and',
            '找2019年到的视频', 'find videos from 1899 to 2020',
            'find videos from 2019 to 2100', '找12019年到2020年的视频',
            'find videos 2019-2020-2021',
            'find videos from 2019 to 2020-02-30',
            '找2019年到2020年13月的视频', '找2019年到2020年九月的视频',
            'find videos from 2019 to 2020 and 2021',
            '找2019年到2020年和2021年的视频',
            'find videos from 2019 to 2020 without dates',
            'find videos from 2019 to 2020 in unknown place',
        ):
            with self.subTest(words=words):
                self.assert_clarifies(words)
        for literal in ('2019年到2020年', 'from 2019 to 2020'):
            with self.subTest(literal=literal):
                self.assert_ready('find videos containing "' + literal + '"',
                                  {'media': ['video'], 'text': literal})
        entities = {**ENTITIES, 'groups': {'people': ['301'], 'tags': [], 'locations': []},
                    'labels': ['2019年到2020年']}
        self.assert_clarifies('查找2019年到2020年的视频', 'ambiguous_date_entity', entities=entities)
        no_date = {**ENTITIES, 'enabled': ['people', 'tags', 'locations', 'media', 'text']}
        self.assert_clarifies('find videos from 2019 to 2020', 'date_unavailable', entities=no_date)

    def test_relative_calendar_ranges_use_supplied_civil_date(self):
        cases = {
            'find photos today': {'media': ['image'], 'date': {'from': '2032-09-14', 'to': '2032-09-14'}},
            'find photos yesterday': {'media': ['image'], 'date': {'from': '2032-09-13', 'to': '2032-09-13'}},
            'find photos from the day before yesterday': {'media': ['image'], 'date': {'from': '2032-09-12', 'to': '2032-09-12'}},
            '找前天的视频': {'media': ['video'], 'date': {'from': '2032-09-12', 'to': '2032-09-12'}},
            'find photos this week': {'media': ['image'], 'date': {'from': '2032-09-13', 'to': '2032-09-19'}},
            'find photos last week': {'media': ['image'], 'date': {'from': '2032-09-06', 'to': '2032-09-12'}},
            'find photos this month': {'media': ['image'], 'date': {'from': '2032-09-01', 'to': '2032-09-30'}},
            'find photos last month': {'media': ['image'], 'date': {'from': '2032-08-01', 'to': '2032-08-31'}},
            '找今天的照片': {'media': ['image'], 'date': {'from': '2032-09-14', 'to': '2032-09-14'}},
            '找昨天照片': {'media': ['image'], 'date': {'from': '2032-09-13', 'to': '2032-09-13'}},
            '找去年九月照片': {'media': ['image'], 'date': {'from': '2031-09-01', 'to': '2031-09-30'}},
            '找今年十一月照片': {'media': ['image'], 'date': {'from': '2032-11-01', 'to': '2032-11-30'}},
            '找去年照片': {'media': ['image'], 'date': {'from': '2031-01-01', 'to': '2031-12-31'}},
            '找今年照片': {'media': ['image'], 'date': {'from': '2032-01-01', 'to': '2032-12-31'}},
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assert_ready(words, expected)

    def test_bilingual_reviewed_people_tags_locations_and_explicit_quantifiers(self):
        self.assert_ready('find photos of Sample Child and Sample Adult together at the beach', {
            'media': ['image'], 'people': {'ids': ['301', '302'], 'match': 'all'}, 'text': 'beach'})
        self.assert_ready('找示例儿童或示例成人在公园的照片', {
            'media': ['image'], 'people': {'ids': ['301', '302'], 'match': 'any'},
            'tags': {'ids': ['501'], 'match': 'any'}})
        self.assert_ready('找示例儿童在海边的照片', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}, 'text': '海边'})
        self.assert_ready('找示例儿童在动物园玩的照片', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}, 'text': '动物园'})
        self.assert_ready('找示例儿童在海边游玩的照片', {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'}, 'text': '海边'})
        self.assert_ready('find photos at the beach', {'media': ['image'], 'text': 'beach'})

    def test_quoted_literals_are_exact_and_opaque_to_date_media_identity_and_negation(self):
        cases = (
            ('找包含“示例儿童”的照片', {'media': ['image'], 'text': '示例儿童'}),
            ('find photos containing "2032-09-03 videos Sample Child"',
             {'media': ['image'], 'text': '2032-09-03 videos Sample Child'}),
            ('找包含“不要海边”的照片', {'media': ['image'], 'text': '不要海边'}),
            ('find photos containing "妈妈"', {'media': ['image'], 'text': '妈妈'}),
            ('找包含“不要改变人物条件”的照片', {'media': ['image'], 'text': '不要改变人物条件'}),
            ('find photos containing "keep the person filter"',
             {'media': ['image'], 'text': 'keep the person filter'}),
        )
        for words, expected in cases:
            with self.subTest(words=words):
                self.assert_ready(words, expected)

    def test_invalid_conflicting_or_unsupported_constraints_clarify(self):
        cases = (
            ('find photos from 2032-02-30', 'invalid_date'),
            ('找2032年99月照片', 'invalid_date'),
            ('find photos from 2032-09 and October 2032', 'conflicting_dates'),
            ('find photos on March 5 and September', 'conflicting_dates'),
            ('找今年九月和10月照片', 'conflicting_dates'),
            ('找13月照片', 'invalid_date'),
            ('find photos ﬁ at the beach', 'unsupported_condition'),
            ('find photos of Sample Child and Sample Adult or together', 'conflicting_people_mode'),
            ('find photos of Sample Child and together', 'incomplete_people_relation'),
            ('find photos without "beach"', 'unsupported_negation'),
            ('find photos of Unknown Person', 'unsupported_condition'),
            ('find photos from a mystery place', 'unsupported_condition'),
            ('找示例儿童在海边拍摄的照片', 'unsupported_condition'),
            ('找示例儿童在海边拍的照片', 'unsupported_condition'),
            ('找示例儿童在动物园玩的陌生人物', 'unsupported_condition'),
            ('找示例儿童在海边玩然后在公园的照片', 'unsupported_condition'),
            ('find photos “unfinished', 'ambiguous_quote'),
            ('find photos "one" and "two"', 'ambiguous_quote'),
            ('find photos on the beach except Sample Child', 'unsupported_negation'),
        )
        for words, reason in cases:
            with self.subTest(words=words):
                self.assert_clarifies(words, reason)

    def test_entity_ambiguity_and_id_boundary_never_produce_searchable_guess(self):
        ambiguous = dict(ENTITIES, ambiguous=True)
        self.assert_clarifies('find photos of Sample Child', 'ambiguous_entities', entities=ambiguous)
        supplied_id = dict(ENTITIES, groups={**ENTITIES['groups'], 'people': ['999999']})
        result = plan('find photos of Sample Child', entities=supplied_id)
        # The planner can only pass through an identity selected by the
        # authorized resolver; it has no user-text-to-ID conversion.
        self.assertEqual(result.status, 'ready')
        self.assertEqual(result.filters['people']['ids'], ['999999'])
        no_match = dict(ENTITIES, groups={'people': [], 'tags': [], 'locations': []}, labels=[])
        refused = plan('find photos of Sample Child id 301', entities=no_match)
        self.assertEqual(refused.status, 'clarification')
        self.assertNotIn('people', refused.filters)
        malformed = dict(ENTITIES, groups={**ENTITIES['groups'], 'people': ['0']})
        self.assert_clarifies('find photos of Sample Child', 'invalid_entities', entities=malformed)

    def test_unavailable_search_slots_clarify(self):
        no_date = dict(ENTITIES, enabled=['people', 'tags', 'locations', 'media', 'text'])
        self.assert_clarifies('find photos from 2032-09', 'date_unavailable', entities=no_date)
        no_text = dict(ENTITIES, enabled=['people', 'date', 'tags', 'locations', 'media'])
        self.assert_clarifies('find photos containing "beach"', 'text_unavailable', entities=no_text)

    def test_refinement_preserves_omitted_filters_and_requires_prior_context(self):
        previous = {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
            'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'text': 'beach',
        }
        for words in ('只看视频', '那就只看视频', 'Just videos', 'And just videos'):
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), 'refine')
                self.assert_ready(words, {**previous, 'media': ['video']}, previous=previous, refine=True)
        self.assert_clarifies('only videos', 'refine_without_context', refine=True)
        self.assert_clarifies('and just videos', 'refine_without_context', refine=True)
        self.assert_clarifies('only videos', 'invalid_previous_filters',
                              previous={'people': {'ids': ['301'], 'match': 'unknown'}}, refine=True)

    def test_keep_person_filter_directive_preserves_only_an_existing_reviewed_filter(self):
        previous = {
            'media': ['image'], 'people': {'ids': ['301'], 'match': 'all'},
            'date': {'from': '2032-09-01', 'to': '2032-09-30'},
        }
        october = {**previous, 'date': {'from': '2032-10-01', 'to': '2032-10-31'}}
        self.assertEqual(query_mode('不要改变人物条件'), 'refine')
        self.assertEqual(query_mode('keep the person filter'), 'refine')
        self.assert_ready('改成十月份，不要改变人物条件', october,
                          previous=previous, refine=True)
        self.assert_ready('make it October, keep the person filter', october,
                          previous=previous, refine=True)
        self.assert_ready('不要改变人物条件', previous, previous=previous, refine=True)
        self.assert_clarifies('不要改变人物条件', 'refine_without_context', refine=True)
        self.assert_clarifies('keep the person filter', 'people_reference_unavailable',
                              previous={'media': ['image']}, refine=True)

        other_person = {**ENTITIES, 'groups': {'people': ['302'], 'tags': [], 'locations': []},
                        'labels': ['Sample Adult']}
        self.assert_clarifies(
            'make it October, keep the person filter for Sample Adult',
            'conflicting_people_reference', entities=other_person,
            previous=previous, refine=True)

    def test_previous_filters_accept_all_current_discovery_date_shapes(self):
        previous = {
            'media': ['other'],
            'date': {'from': None, 'to': '2032-09-30'},
            'people': {'ids': ['301', '302'], 'match': 'all'},
            'tags': {'ids': ['501'], 'match': 'all'},
            'locations': ['601'],
        }
        self.assert_ready('只看照片', {
            'media': ['image'], 'date': {'from': None, 'to': '2032-09-30'},
            'people': {'ids': ['301', '302'], 'match': 'all'},
            'tags': {'ids': ['501'], 'match': 'all'}, 'locations': ['601'],
        }, previous=previous, refine=True)
        for invalid in (
            {'date': {'from': None, 'to': None}},
            {'date': {'from': '2032-09', 'to': '2032-09-30'}},
            {'people': {'ids': [['301']], 'match': 'any'}},
            {'locations': [['601']]},
        ):
            with self.subTest(invalid=invalid):
                self.assert_clarifies('only photos', 'invalid_previous_filters',
                                      previous=invalid, refine=True)

    def test_query_plan_is_frozen_and_contains_only_existing_filter_contract(self):
        result = plan('find photos containing "exact phrase"')
        self.assertEqual(set(result.__dataclass_fields__), {'version', 'status', 'filters', 'reason'})
        with self.assertRaises(Exception):
            result.status = 'results'
        self.assertEqual(set(result.filters), {'media', 'text'})

    def test_query_mode_accepts_explicit_openings_and_only_closed_bare_followups(self):
        cases = {
            '帮忙找昨天的照片': 'search',
            '麻烦你帮我找照片': 'search',
            '请你帮我找照片': 'search',
            '麻烦找照片': 'search',
            'could you find photographs from last week': 'search',
            'ＦＩＮＤ photos': 'search',
            'Ｆｉｎｄ 未知地点': 'search',
            'only this month': 'refine',
            '昨天': 'refine',
            '前天': 'refine',
            'the day before yesterday': 'refine',
            '找昨天的照片': 'search',
            '今年九月': 'refine',
            '2032年': 'refine',
            '1998': 'refine',
            'March 1998': 'refine',
            'from March to June 2024': 'refine',
            'between March 2024 and June 2024': 'refine',
            '2024年3月至6月': 'refine',
            '2032年九月的照片': 'refine',
            '9月': 'refine',
            '13月': 'refine',
            '2028-02-29': 'refine',
            'find': 'search',
            'some unrelated words': None,
            'yesterday maybe': None,
            '妈妈': None,
            '海边': None,
        }
        for words, expected in cases.items():
            with self.subTest(words=words):
                self.assertEqual(query_mode(words), expected)
        self.assert_clarifies('麻烦你帮我找未知地点的照片', 'unsupported_condition')


if __name__ == '__main__':
    unittest.main()
