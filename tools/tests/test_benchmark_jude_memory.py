"""Generated projections, no model files or live history."""
import sys
from pathlib import Path
import unittest

TOOLS = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(TOOLS), str(TOOLS.parent / 'server/backend')]
from benchmark_jude_memory import DAY_SUITES, _Provider, _corpus, _day_histories, _stats, _valid_label
from app.access.assistant_thread_memory import question_day
from app.access.assistant_workspace_store import MAX_RECALL_QUESTION_BYTES, MAX_RECALL_QUESTIONS
from app.access.assistant_workspace_store import AssistantWorkspaceStore as Store


class BenchmarkLabels(unittest.TestCase):
    def test_count_attempted_batches_and_forward_stop_without_retaining_questions(self):
        class LocalEncoder:
            def encode(self, texts, *, cancelled):
                if cancelled():
                    raise InterruptedError
                return (len(texts),)

        provider = _Provider(LocalEncoder())
        self.assertEqual(provider.encode(('first', 'second'), cancelled=lambda: False), (2,))
        with self.assertRaises(InterruptedError):
            provider.encode(('third',), cancelled=lambda: True)
        self.assertEqual((provider.encoder_calls, provider.encoded_inputs, provider.calls), (2, 3, 0))
        self.assertFalse(provider.pending)

    def test_same_day_uses_identical_queries_with_and_without_the_correct_event(self):
        for name in DAY_SUITES:
            with self.subTest(suite=name):
                self._assert_day_histories(_corpus(name))

    def _assert_day_histories(self, trios):
        self.assertEqual(len(trios), 24)
        self.assertEqual(len({key for key, *_ in trios}), 24)
        self.assertEqual(len({question_day(q) for _, _, q, _, _ in trios}), 24)
        for direction in ('en-en', 'zh-zh', 'en-zh', 'zh-en'):
            self.assertEqual(sum(lang == direction for _, lang, *_ in trios), 6)
        histories = dict(_day_histories(trios))
        self.assertEqual(set(histories), {'both', 'target_only', 'foil_only'})
        for condition, corpus in histories.items():
            saved = dict(corpus['distractors'])
            self.assertLessEqual(len(saved), MAX_RECALL_QUESTIONS)
            self.assertLessEqual(sum(len(q.encode()) for qs in saved.values() for q in qs),
                                 MAX_RECALL_QUESTION_BYTES)
            self.assertEqual(len(saved), 48 if condition == 'both' else 24)
            for case, (key, lang, query, target, foil) in zip(corpus['controls'], trios, strict=True):
                day = question_day(query)
                self.assertIsNotNone(day)
                self.assertEqual({question_day(target), question_day(foil)}, {day})
                self.assertNotEqual(target, foil)
                self.assertEqual(case, (key, lang, query, None if condition == 'foil_only' else key))
                self.assertEqual(saved.get(key), None if condition == 'foil_only' else [target])
                self.assertEqual(saved.get(key + '-foil'), None if condition == 'target_only' else [foil])
                for texts in saved.values():
                    self.assertNotIn(' '.join(query.casefold().split()), ' '.join(texts[0].casefold().split()))

    def test_untested_categories_have_no_latency_and_an_outage_is_not_an_abstention(self):
        self.assertIsNone(_stats([])['p50_ms'])
        self.assertEqual(_stats([])['count'], 0)
        failure = dict(id='failed', ms=40, correct=False, wrong=False, positive=False,
                       outcome='unavailable')
        result = _stats([failure])
        self.assertEqual(result['first'], 0)
        self.assertEqual(result['unavailable'], ['failed'])

    def test_ranked_result_is_the_exact_bounded_prefix_of_a_question(self):
        original = '谁记得  ' + '那天下午的长长一段路' * 7 + '？'
        label = ' '.join(original.split())[:63] + '…'
        for text in (label, 'another question'):
            self.assertTrue(_valid_label(Store, [original, 'another question'], text, 'trip',
                                         'related', True, None))
        for bad in (original, label[:-1], '…' + label[1:], 'reply', None, ''):
            with self.subTest(label=bad):
                self.assertFalse(_valid_label(Store, [original], bad, 'trip', 'related', True, None))
        self.assertFalse(_valid_label(Store, [original], label, 'trip', 'none', True, None))

    def test_literal_search_needs_the_newest_match_window_even_in_vector_mode(self):
        prefix = 'Where did we stop ' * 5
        newest = prefix + 'on the riverside walk?'
        questions = ['another riverside walk', newest, 'another day']
        expected = '…' + newest[-63:].lstrip()
        self.assertTrue(_valid_label(Store, questions, expected, 'RiverSide  walk', None, True, None))
        for wrong in (questions[0], questions[2], Store._display_label(newest)):
            self.assertFalse(_valid_label(Store, questions, wrong, 'riverside walk', None, False, None))

    def test_generated_terms_must_ground_the_excerpt_in_the_same_question(self):
        questions = ['the seaside last summer', 'We were there ' * 6 + 'at the beach']
        expansion = {'concepts': [['coast', 'beach']]}
        label = '…' + questions[1][-63:].lstrip()
        self.assertTrue(_valid_label(Store, questions, label, 'coast', 'related', False, expansion))
        self.assertFalse(_valid_label(Store, questions, questions[0], 'coast', 'related', False, expansion))
        self.assertFalse(_valid_label(Store, questions, label, 'coast', 'related', False, None))
