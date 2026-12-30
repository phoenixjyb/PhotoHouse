"""Exact bounded parsing for saved-memory card followups."""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from app.access.assistant_memory_followup import (SavedMemoryFollowup, _clip_source,
    parse_memory_continuation, parse_saved_memory_followup)


class AssistantMemoryFollowupParserTests(unittest.TestCase):
    def test_documented_overview_phrases(self):
        for command, kind in (
                ('介绍这些回忆', None), ('介绍这些故事。', 'story'), ('介绍这些回忆录', 'memoir'),
                ('introduce these memories', None), ('Tell me about these saved memories!', None),
                ('能不能介绍一下这些故事？', 'story'), ('Tell me about these memoirs', 'memoir')):
            with self.subTest(command=command):
                self.assertEqual(parse_saved_memory_followup(command),
                                 SavedMemoryFollowup('overview', kind=kind))

    def test_documented_ordinal_preview_and_outline_phrases(self):
        self.assertEqual(parse_saved_memory_followup('第2段回忆讲了什么？'),
                         SavedMemoryFollowup('preview', 2))
        self.assertEqual(parse_saved_memory_followup('第二段回忆讲了什么'),
                         SavedMemoryFollowup('preview', 2))
        self.assertEqual(parse_saved_memory_followup('第二个故事讲了什么'),
                         SavedMemoryFollowup('preview', 2, 'story'))
        self.assertEqual(parse_saved_memory_followup('第2段回忆有哪些章节'),
                         SavedMemoryFollowup('outline', 2))
        self.assertEqual(parse_saved_memory_followup('第二段回忆有哪些章节'),
                         SavedMemoryFollowup('outline', 2))
        self.assertEqual(parse_saved_memory_followup('第2本回忆录有哪些章节'),
                         SavedMemoryFollowup('outline', 2, 'memoir'))
        self.assertEqual(parse_saved_memory_followup('what is the second saved memory about'),
                         SavedMemoryFollowup('preview', 2))
        self.assertEqual(parse_saved_memory_followup('what chapters does the 2nd saved memory have'),
                         SavedMemoryFollowup('outline', 2))

    def test_natural_questions_keep_noun_and_ordinal_without_creating_an_action(self):
        for text, mode, kind in (
                ('第二篇故事讲了什么？', 'preview', 'story'),
                ('What is the second story about?', 'preview', 'story'),
                ('What’s the 2nd saved memoir about?', 'preview', 'memoir'),
                ('第 2 个故事有哪些章节？', 'outline', 'story'),
                ('What chapters does the second story have?', 'outline', 'story'),
                ('What chapters are in the second memoir?', 'outline', 'memoir')):
            with self.subTest(text=text):
                self.assertEqual(parse_saved_memory_followup(text), SavedMemoryFollowup(mode, 2, kind))

    def test_default_outline_is_recognized_without_an_ordinal(self):
        self.assertEqual(parse_saved_memory_followup('有哪些章节。'),
                         SavedMemoryFollowup('outline'))
        self.assertEqual(parse_saved_memory_followup('what chapters does it have?'),
                         SavedMemoryFollowup('outline'))

    def test_range_is_parsed_for_safe_clarification(self):
        self.assertEqual(parse_saved_memory_followup('第99段回忆讲了什么'),
                         SavedMemoryFollowup('preview', 99))

    def test_short_questions_require_the_saved_card_path_and_complete_phrases(self):
        for text, mode, ordinal in (
                ('What’s it about?', 'preview', None), ('那它讲了什么？', 'preview', None),
                ('那它有哪些章节？', 'outline', None), ('What chapters are in it?', 'outline', None),
                ('And the second one?', 'same_question', 2), ('第十一段呢？', 'same_question', 11)):
            with self.subTest(text=text):
                self.assertIsNone(parse_saved_memory_followup(text))
                self.assertEqual(parse_memory_continuation(text), SavedMemoryFollowup(mode, ordinal))
        for text in ('What about the 1th one?', 'and the second photo', '那第二张呢？', '打开它',
                     '那它讲了什么？发给所有人', 'Read it', 'what is it about and delete it', None):
            with self.subTest(text=text):
                self.assertIsNone(parse_memory_continuation(text))

    def test_excerpt_clipping_preserves_original_codepoints_and_source_whitespace(self):
        source = 'A\tB\nFamily 👨‍👩‍👧' + 'x' * 250
        clipped = _clip_source(source)
        self.assertEqual(clipped, source[:240])
        self.assertEqual(_clip_source('Exact title fallback'), 'Exact title fallback')
        self.assertEqual(_clip_source(''), '')

    def test_non_followups_and_suffix_mutations_do_not_match(self):
        for command in ('介绍这些结果', '介绍这些回忆然后删除',
                        '第二段回忆讲了什么并删除原文',
                        'what is the second saved memory about and delete it',
                        'what chapters does this have', 'find photos', 'What is the 2st story about?',
                        'What chapters are in the 11st memoir?', 'What is the second story about and share it',
                        '能不能介绍一下这些故事并发给我', '第二篇故事讲了什么再读一遍'):
            with self.subTest(command=command):
                self.assertIsNone(parse_saved_memory_followup(command))


if __name__ == '__main__':
    unittest.main()
