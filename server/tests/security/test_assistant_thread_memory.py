"""CPU-only question retrieval checks. No model files, listeners or family history."""
from concurrent.futures import ThreadPoolExecutor
import sys
import threading
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'scripts')]
from app.access import assistant_thread_memory as recall
from app.access.assistant_thread_memory import (
    DIMENSION, INSTRUCTION, LocalQuestionMemory, Ranking, _route, _route_order,
)
from app.access.assistant_workspace_store import RecallQuestion
from app.access.agent_local_runtime import LocalToolAgentRuntime
from local_question_models import LocalQuestionModels


def question(text, thread='t', exchange='e'):
    return RecallQuestion(thread, exchange, text, 100)


def active():
    return False


def embed(texts):
    return [[1.] + [0.] * (DIMENSION-1) for _ in texts]


class QuestionMemoryTests(TestCase):
    def test_no_encoder_without_local_provider_and_opt_in(self):
        memory = LocalQuestionMemory(embed)
        for flags in ({}, {'enabled': True}, {'thread_recall_enabled': True}):
            with self.assertRaises(ValueError):
                LocalToolAgentRuntime(Mock(), question_memory=memory, **flags)
        with self.assertRaises(ValueError):
            LocalToolAgentRuntime(Mock(), enabled=True, thread_recall_enabled=True, question_memory=Mock())

    def test_cache_is_bounded_to_current_text_window_and_principal(self):
        batches = []

        def encode(texts):
            batches.append(texts)
            return embed(texts)

        memory = LocalQuestionMemory(encode)
        rows = tuple(question('ride '+str(i), str(i)) for i in range(9))
        scope = ('a', 'family')
        memory.rank(*scope, 'bicycle', rows, active)
        self.assertEqual(list(map(len, batches)), [8, 1, 1])
        memory.rank(*scope, 'bicycle', rows[-1:], active)
        self.assertEqual(batches[2:], [(INSTRUCTION+'bicycle',)] * 2)
        for changed in (scope, ('b', 'family'), ('b', 'other')):
            batches.clear()
            memory.rank(*changed, 'bicycle', rows[:1], active)
            self.assertEqual(batches, [('ride 0',), (INSTRUCTION+'bicycle',)])
        memory.rank('b', 'other', 'bicycle', (), active)
        self.assertEqual(memory._vectors, {})
        memory.clear()
        self.assertIsNone(memory._scope)

    def test_abstain_on_generic_queries_or_missing_calendar_anchors(self):
        encoder = Mock(side_effect=embed)
        memory = LocalQuestionMemory(encoder)
        rows = (question('二〇二二年一月'), question('Camping on 2024-10-05'))
        for topic in ('2024 年九月露营', 'September 2024', 'camping 2025', '录像？', 'Photos!'):
            self.assertEqual(memory.rank('a', 'b', topic, rows, active).candidates, ())
        encoder.assert_not_called()
        for query, text in [('2024 年十月露营', 'Camping on 2024-10-05'),
                            ('May I see September 2024?', '找 2024 年九月的照片'),
                            ('camping in 2024/09', 'Sept 2024 camping')]:
            item = question(text)
            ranked = memory.rank('a', 'b', query, (item,), active)
            self.assertEqual(ranked.select(query), (item,))

    def test_empty_weak_ambiguous_and_grounded_responses(self):
        topic = 'seaside vacation'
        correct = question('Our beach holiday')
        other = question('Our mountain holiday', 't2')
        expansion = {'concepts': [['seaside', 'beach'], ['vacation', 'holiday']]}
        for weak in (Ranking(()), Ranking(((.25, correct),))):
            self.assertFalse(weak.needs_terms)
            self.assertEqual(weak.select(topic, expansion), ())
        ambiguous = Ranking(((.75, other), (.73, correct)))
        self.assertTrue(ambiguous.needs_terms)
        self.assertEqual(ambiguous.select(topic), ())
        self.assertEqual(ambiguous.select(topic, expansion), (correct,))
        self.assertEqual(ambiguous.select(topic, {'concepts': [['mountain']]}), ())
        self.assertNotIn(correct.text, repr(ambiguous))

    def test_comparison_requires_two_individually_supported_chats_and_no_third_tie(self):
        topic = 'seaside vacation'
        beach, camp, third = question('海边拾贝'), question('海边露营', 'u'), question('沙滩', 'v')
        close = ((.78, beach), (.76, camp))
        for ranking in (Ranking(close), Ranking(close + ((.60, third),))):
            self.assertEqual(ranking.select(topic), ())
            self.assertEqual(ranking.comparison(topic), (beach, camp))
        for ranking in (Ranking(()), Ranking(close[:1]), Ranking(close, True),
                        Ranking(((.71, beach), (.62, camp))), Ranking(((.55, beach), (.53, camp))),
                        Ranking(close + ((.73, third),)), Ranking(((.78, beach), (.76, beach)))):
            self.assertEqual(ranking.comparison(topic), ())

    def test_comparison_cannot_combine_clues_or_disregard_a_conflict(self):
        memory = LocalQuestionMemory(embed)
        for topic, first, second in (
                ('Photos!', '照片一', '照片二'),
                ('September 2024', '2024年九月', '2023年九月'),
                ('Mum at graduation', '妈妈毕业那天', '毕业典礼'),
                ('Mom mailed tickets to my sister', '妈妈把票寄给妹妹', '妹妹把票寄给妈妈'),
                ('from Paris to Lyon', 'from Paris to Lyon by train', 'travel plans for Paris'),
                ('after the repair', '修好之后', 'The repair'),
                ('first visit', 'first visit by train', 'travel plans for Paris'),
                ('summer picnic beneath flowering cherry trees', 'A picnic in the park',
                 'Winter walk in the forest')):
            with self.subTest(topic=topic):
                rows = (question(first), question(second, 'u'))
                self.assertEqual(memory.rank('a', 'b', topic, rows, active).comparison(topic), ())

    def test_distinguish_repeated_events_without_imputing_missing_dates(self):
        memory = LocalQuestionMemory(embed)
        for query, wanted, distractor in (
                ('my first trip to Rome', '第一次去罗马', 'My second trip to Rome'),
                ('第二次滑雪', 'Second ski trip', '头一次滑雪'),
                ('our first visit on May 2nd', '5月2日初次来访', '2 May was our second visit'),
                ('第二回在九月二十四日登台', 'Second recital on Sep 24', '第二次登台是九月二十三日'),
                ('7月14日', '14th of July', '14 June and 1 July'),
                ('4月2日', 'April 2, 2024', '2024-04-12 and 2024-05-02'),
                ('十一月三十号', '30 Nov', '十二月三十日和十一月二十日'),
                ('May 18th 2024', '2024年5月18日', '2024-05-17'),
                ('2024年5月17日', '17 May 2024', '2024-05-18'),
                ('5月18号', '2024-05-18', 'May 2024')):
            with self.subTest(query=query):
                item = question(wanted)
                rows = (question(distractor, 'other'), item)
                self.assertEqual(memory.rank('a', 'b', query, rows, active).select(query), (item,))

    def test_specific_request_needs_its_own_evidence_in_the_winning_question(self):
        for topic, detail in (
                ('露营需要睡袋吗', '需要睡袋'),
                ('参加六月的聚会需要带证件吗？', '需要带证件'),
                ('全家一起做蛋糕的材料清单', '做蛋糕的材料清单'),
                ('夏令营制作手工的工具', '制作手工的工具'),
                ('do we need towels for swimming with our parents?', 'need towels'),
                ('the supplies for painting the shed', 'supplies for painting the shed'),
                ('落在车上的那串钥匙', '那串钥匙'),
                ('旅行时弄坏的这台相机呢？', '这台相机'),
                ('the missing red notebook on the bench', 'the red notebook'),
                ('that raincoat we left on the boat', 'that raincoat'),
                ('the raincoat we left on the boat', 'the raincoat'),
                ('Can you find our chat about the raincoat we left on the boat?', 'the raincoat'),
                ('Where is the raincoat we left on the boat?', 'the raincoat'),
                ('a picnic together with my aunt and uncle', 'a picnic')):
            with self.subTest(topic=topic):
                axis = embed([''])[0]
                other = [0., 1.] + [0.] * (DIMENSION-2)
                # Keep a shared content word so the unrelated-word guard
                # cannot decide the test before the detail check.
                saved = question('June picnic and swimming, shed painting, bench by the boat with Dad and Mum')
                # The answer to the sub-question is only in a *different*
                # turn, although the full topic is close to this conversation.
                later = question('June with my parents', exchange='later')
                def encode(texts):
                    return [other if s in (later.text, INSTRUCTION + detail) else axis for s in texts]
                encoder = Mock(side_effect=encode)
                memory = LocalQuestionMemory(encoder, expand_ambiguous=True)
                result = memory.rank('a', 'b', topic, (saved, later), active)
                self.assertIn(INSTRUCTION + detail, encoder.call_args.args[0])
                self.assertFalse(result.candidates)
                self.assertFalse(result.needs_terms)
                self.assertEqual(LocalQuestionMemory(embed).rank(
                    'a', 'b', topic, (saved,), active).select(topic), (saved,))

    def test_plain_media_request_has_no_speculative_item_requirement(self):
        for topic in ('I need the video', 'I need to find this chat', '需要照片吗',
                      '我需要找照片', 'photos together with Mom and Dad', 'we need it'):
            encoder = Mock(side_effect=embed)
            LocalQuestionMemory(encoder).rank('a', 'b', topic, (question('Mom and Dad'),), active)
            self.assertEqual(encoder.call_args.args[0], (INSTRUCTION + topic,))

    def test_single_item_check_avoids_times_actions_lists_and_generic_media(self):
        for topic in ('那把钥匙', '那件事', '记得那个下午吗', '那台风很强',
                      '生日的那张照片', '开学的那支笔和书', '失物箱的那件衣服去哪了',
                      'we lost track of time', 'the lost and found at school',
                      'the missing photos on the train', 'the lost film and camera',
                      'the missing video of our hike', 'that time we left for school'):
            with self.subTest(topic=topic):
                self.assertIsNone(recall._requested_detail(topic))

    def test_a_month_cannot_borrow_a_different_visits_year(self):
        memory = LocalQuestionMemory(embed)
        for topic, wanted, different in (
                ('September 2024', '2024年9月17号的照片', 'September 2023 and October 2024'),
                ('2024 年 9 月', 'September 20, 2024', '2023年九月、2024年十月'),
                ('2024-09', 'Sept. 2024', '2023-09-01 or 2024-10-01'),
                ('2024年的第二个月', '2024/02', 'February 2023 or January 2024'),
                ('March 2025 and June 2024', '2024年6月、2025年3月', '2025年6月、2024年3月')):
            with self.subTest(topic=topic):
                row = question(wanted)
                result = memory.rank('owner', 'family', topic, (question(different, 'other'), row), active)
                self.assertEqual(result.select(topic), (row,))

    def test_detailed_topic_needs_more_than_shared_person_or_ordinal(self):
        memory = LocalQuestionMemory(embed)
        for topic, question_text in (
                ("Rumi's notebook for tracking daily chores", 'Where did Rumi buy the pencils?'),
                ('奶奶第一次带我们去博物馆的事情', '第一次看到星星是在哪里')):
            ranked = memory.rank('a', 'b', topic, (question(question_text),), active)
            self.assertTrue(ranked.needs_terms)
            self.assertEqual(ranked.select(topic), ())
        # Cross-script translations are not expected to share literal words.
        row = question('我们第一次去逛博物馆')
        query = 'our first visit to the maritime history museum'
        self.assertEqual(memory.rank('a', 'b', query, (row,), active).select(query), (row,))

    def test_relative_and_occurrence_clues_prevent_similar_event_substitutions(self):
        # Both rows get the exact same vector. Select only on explicit evidence.
        memory = LocalQuestionMemory(embed)
        for topic, wanted, conflicting in (
                ("Mum's graduation", '妈妈毕业那天', 'Dad graduated'),
                ('小女儿第一次骑车', 'When did my younger daughter first ride?', '大女儿第一次骑车'),
                ('外婆的围巾', 'Grandma and her scarf', '奶奶的围巾'),
                ("my brother's birthday", '哥哥的生日', "my sister's birthday"),
                ('表妹的奖牌', "My cousin's medal", '表哥的奖牌'),
                ('our first time on skis', '初次滑雪', 'When did we buy skis?'),
                ('第三次去看海', 'Third trip to the sea', '我们喜欢去海边'),
                ('取车之前', 'before picking the car up', '取车以后'),
                ('after the repair', '修好之后', 'Before the repair')):
            with self.subTest(topic=topic):
                row = question(wanted)
                rows = (question(conflicting, 'other'), row)
                self.assertEqual(memory.rank('a', 'b', topic, rows, active).select(topic), (row,))

    def test_relatives_do_not_require_a_directory_or_turn_substrings_into_people(self):
        memory = LocalQuestionMemory(embed)
        for topic, match in (("Grandpa's garden", '种菜的那一小块地'),
                             ("Grandma's visit", 'Grandma and Dad in the garden'),
                             ('the song from the concert', "Mum's favourite song"),
                             ('family photo', 'a portrait of my older brother')):
            with self.subTest(topic=topic):
                row = question(match)
                self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))

    def test_joint_family_questions_require_the_group_in_one_turn(self):
        memory = LocalQuestionMemory(embed, expand_ambiguous=True)
        for topic, together, single in (
                ('camping with my parents', '爸妈露营的照片', 'Dad went camping'),
                ('父母去划船', 'Mum and Dad in a canoe', 'Mum or Dad in a canoe?'),
                ('爸爸妈妈到车站', 'our parents at the station', 'my grandparents at the station'),
                ('a walk with our grandparents', '外公外婆散步', 'the walk with Grandma'),
                ('our grandparents visiting', 'Grandfather & Grandmother visiting', '来访的奶奶'),
                ('maternal grandparents on stage', '姥姥和姥爷登台', '爷爷奶奶上台'),
                ('外祖父母的婚礼', 'maternal grandparents at their wedding', '祖父母的结婚照'),
                ('爷爷奶奶唱歌', 'my paternal grandparents singing', 'Grandma or Grandpa singing'),
                ('parents and grandparents together', '爸妈和爷爷奶奶聚会', 'our parents together')):
            with self.subTest(topic=topic):
                saved, other = question(together), question(single, 'other')
                rank = memory.rank('a', 'b', topic, (saved, other), active)
                self.assertEqual(rank.select(topic), (saved,))
                self.assertFalse(memory.rank('a', 'b', topic, (other,), active).candidates)
        halves = (question('Dad at the fair'), question('Mom at the fair', exchange='e2'))
        self.assertFalse(memory.rank('a', 'b', 'parents at the fair', halves, active).candidates)
        for words in ('Mum and Grandpa', 'Dad sent a letter to Mum', 'Dad and my father',
                      'Mum or Dad', '妈妈的爸', '爸爸和妹妹', 'grandparents', 'godparents'):
            self.assertFalse(memory.rank('a', 'b', 'our parents', (question(words),), active).candidates)

    def test_an_ambiguous_pair_must_support_the_whole_family_group_and_season(self):
        memory = LocalQuestionMemory(embed)
        topic = 'last summer with our parents'
        both = (question('去年夏天和爸爸妈妈去看海', 'first'), question('Mum and Dad last summer', 'second'))
        single = question('last summer with Dad', 'third')
        later = question('Mom and Dad this summer', 'fourth')
        rank = memory.rank('a', 'b', topic, (single, later, *both), active)
        self.assertEqual(rank.comparison(topic), both)
        self.assertEqual(rank.select(topic), ())
        self.assertFalse(memory.rank('a', 'b', topic, (single, later), active).candidates)

    def test_season_and_relative_year_have_to_agree_in_the_same_question(self):
        memory = LocalQuestionMemory(embed)
        for topic, wanted, conflicting in (
                ('last winter at the cottage', '去年冬天的小屋', 'this winter at the cottage'),
                ('our hike this spring', '今年开春爬山', 'this summer we hiked'),
                ('dance last autumn', 'dance last fall', 'dance in the fall'),
                ('今夏的海边', 'at the beach this summer', '海边的去年夏天'),
                ('明年秋天去露营', 'camping next autumn', '上次秋季露营'),
                ('in spring', '春季', 'spring rolls'),
                ('summer 2024', '2024年的夏天', '2024年秋天和2025年夏天')):
            with self.subTest(topic=topic):
                saved = question(wanted)
                other = question(conflicting, 'other')
                result = memory.rank('a', 'b', topic, (saved, other), active)
                self.assertEqual(result.select(topic), (saved,))
                self.assertFalse(memory.rank('a', 'b', topic, (other,), active).candidates)
        rows = (question('last summer'), question('this winter', exchange='e2'))
        self.assertFalse(memory.rank('a', 'b', 'last winter', rows, active).candidates)

    def test_incidental_season_words_leave_other_topics_eligible(self):
        memory = LocalQuestionMemory(embed)
        for topic in ('did he fall over', 'the new spring on the gate', 'spring rolls',
                      'making spring rolls last night', 'during the spring festival', '春节的烟花',
                      'summerhouse', 'the fall of the wall', 'this spring roll recipe'):
            saved = question('unrelated wording')
            self.assertEqual(memory.rank('a', 'b', topic, (saved,), active).select(topic), (saved,))

    def test_generic_season_in_a_detailed_event_can_use_a_calendar_description(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved in (('夏天一起去郊外游泳', '七月大家一起去郊外游泳'),
                             ('camping near the river in autumn', 'October camping by the river'),
                             ('秋天家人一起去赏月', '中秋家人一起去赏月')):
            row = question(saved)
            self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))
        for topic, saved in (('今年夏天一起去郊外游泳', '七月大家一起去郊外游泳'),
                             ('夏天一起去郊外游泳', '大家一起去郊外游泳的冬日'),
                             ('夏天一起去郊外游泳', '曾经一起去郊外游泳'),
                             ('pictures in autumn', 'October photos')):
            self.assertFalse(memory.rank('a', 'b', topic, (question(saved),), active).candidates)

    def test_removing_conflicting_relative_cannot_promote_a_vague_winner(self):
        memory = LocalQuestionMemory(embed)
        query = '爸爸的退休聚会'
        known = question('妈妈的退休派对')
        related = question('还有谁来了', 'other')
        self.assertEqual(memory.rank('a', 'b', query, (known, related), active).select(query), ())

    def test_transfers_keep_the_two_family_roles_in_order_across_languages(self):
        # No help from the vectors. The wrong direction must also fail alone,
        # even if every generated expansion term occurs in that question.
        memory = LocalQuestionMemory(embed, expand_ambiguous=True)
        for topic, saved, wrong in (
                ('Did Grandpa give a watch to my sister?', '爷爷把手表送给妹妹', '姐姐给外公送了手表'),
                ('外婆给弟弟寄了一本书', 'My younger brother received a book from Grandma',
                 'Grandmother received a book from my brother'),
                ('My son mailed Mum a postcard', '妈妈收到了儿子寄的明信片', '儿子收到妈妈寄的明信片'),
                ('妈妈收到了哥哥送的生日礼物', 'My brother gave Mom a birthday gift',
                 'My younger brother gave Mom a birthday gift'),
                ('My older sister passed the keys to Dad', 'Dad was handed the keys by my older sister',
                 'My older sister passed the keys to Grandpa'),
                ('奶奶把照片交给爸爸', 'Grandma handed my father the pictures', '外婆给爸爸寄了照片'),
                ('还记不记得爸爸把票给了妈妈的事', 'Did Dad hand the tickets to Mom?', 'Did Mom hand them to Dad?'),
                ('Did Mom send the card to Dad?', '妈妈把卡片寄给爸爸的吗？', '爸爸送给妈妈的卡片'),
                ('儿子 把 蓝花瓶 送给 妈妈', 'Mom getting the vase from our son',
                 'Mom was giving the vase to her son'),
                ('Mum sent a drawing to my daughter', 'Did Mom send the drawing to her daughter?',
                 'Mom sent a drawing to her son')):
            with self.subTest(topic=topic):
                row, other = question(saved), question(wrong, 'other')
                self.assertEqual(memory.rank('a', 'b', topic, (other, row), active).select(topic), (row,))
                self.assertFalse(memory.rank('a', 'b', topic, (other,), active).candidates)

    def test_no_guessing_at_role_order_from_proximity_or_different_turns(self):
        memory = LocalQuestionMemory(embed)
        query = 'Did my father give his watch to my mother?'
        for unsupported in ('Mom and Dad with his watch', "Dad mailed Mum's watch to the jeweler",
                            'Mom gave her watch to Dad', 'Dad did not give a watch to Mom',
                            'Dad gave a watch to his sister and Mom', 'Dad was given a watch by Mom',
                            '爸爸没有把手表给妈妈', '爸爸和妈妈收到了一块表', '爸爸把表交给妈妈的同事',
                            '爸爸让小陈把手表送给妈妈', 'Dad gave Mum to understand she could keep it'):
            with self.subTest(unsupported=unsupported):
                rows = (question(unsupported), question('He gave a watch', exchange='2'),
                        question('It was a present for Mum', exchange='3'))
                self.assertFalse(memory.rank('a', 'b', query, rows, active).candidates)

    def test_opposite_endpoints_do_not_support_a_move_or_promote_a_vague_match(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved, wrong in (
                ('the walk from the lake to the market', 'We walked from the lake to the market yesterday',
                 'We walked from the market to the lake'),
                ('Moved the pictures from a red box into a blue bag', 'pictures from red box to blue bag',
                 'Moving the pictures from the blue bag into the red box'),
                ('那次从苏州出发到杭州', '我们从苏州到杭州的路上', '从杭州到苏州'),
                ('从南门到西门的那条小路', '小路是不是从南门走到西门的？', '从西门到南门'),
                ('小狗从草坪跑到门口', '从草坪到门口的小狗', '小狗从门口跑到草坪上'),
                ('把茶从茶壶倒进杯子', '从茶壶到杯子的茶水', '把茶从杯子倒进茶壶里')):
            with self.subTest(topic=topic):
                row, other = question(saved), question(wrong, 'other')
                self.assertEqual(memory.rank('a', 'b', topic, (other, row), active).select(topic), (row,))
                self.assertFalse(memory.rank('a', 'b', topic, (other,), active).candidates)
                vague = question('the trip', 'third')
                self.assertFalse(memory.rank('a', 'b', topic, (other, vague), active).select(topic))

    def test_do_not_assume_direction_from_substrings_or_multiple_routes(self):
        for topic, other in (
                ('walk from the park to the station', 'from the station to the parking lot'),
                ('from Paris to London', 'from London to Paris and back from Paris to London'),
                ('回忆从码头坐车到车站', 'from the wharf to the train station')):
            with self.subTest(topic=topic):
                self.assertEqual(_route_order(_route(topic), _route(other)), 0)

    def test_reversed_descriptions_can_veto_but_cannot_prove_a_route(self):
        memory = LocalQuestionMemory(embed)
        for topic, other, aligned in (
                ('Moving seeds from the blue box back into the clear one',
                 '把透明盒里的种子移到蓝盒里', '把蓝盒里的种子移到透明盒里'),
                ('Moving beads from the clear bag to the yellow bag',
                 '把黄袋里的珠子装到透明袋里时，有没有用手套？', '把透明袋里的珠子装到黄袋里'),
                ('从蓝盒转到透明袋', 'from the transparent pouch into the blue box',
                 'from the blue box to the transparent bag'),
                ('将红色袋中的布料放进绿色袋里', 'cloth from the green bag into the red bag',
                 'cloth from the red bag into the green bag'),
                ('从白杯倒进黑杯', 'from the black mug to the white cup',
                 'from a white mug to a black cup')):
            with self.subTest(topic=topic):
                wrong, right = question(other), question(aligned, 'other')
                self.assertFalse(memory.rank('a', 'b', topic, (wrong,), active).candidates)
                self.assertEqual(memory.rank('a', 'b', topic, (right,), active).select(topic), (right,))
                # Two descriptors cannot establish the identity of the event.
                self.assertFalse(memory.rank('a', 'b', topic, (wrong, right), active).candidates)
                self.assertEqual(_route_order(_route(topic), _route(aligned)), 0)

    def test_an_unspecified_endpoint_or_compound_move_is_not_a_reversal(self):
        topic = 'from the yellow bag to the black purse'
        for saved in ('从黑包移到大包里', '把黑包中的线移到黄包里再从黄包移到黑包里',
                      '把黑包里的线移到黄包里，又把黄包里的线移到黑包里',
                      '从黑色和白色的背包移到黄色口袋', '从黑龙江到黄河'):
            with self.subTest(saved=saved):
                self.assertEqual(_route_order(_route(topic), _route(saved)), 0)

    def test_mail_and_hand_delivery_do_not_replace_each_other_or_promote_a_neighbour(self):
        memory = LocalQuestionMemory(embed, expand_ambiguous=True)
        for topic, other, aligned in (
                ('Tess posting her sister the parcel', 'Tess gave her sister the parcel in person',
                 'Did Tess mail the parcel to her sister?'),
                ('Did Tess give the gift in person?', '礼物是不是邮寄的？',
                 'Did Tess deliver the gift in person?'),
                ('弟弟亲手交给妈妈的邀请函', 'Was the invitation sent by post to Mum?',
                 '弟弟当面交给妈妈的邀请函'),
                ('Did we hand the card over in person?', '我们邮寄了卡片吗？',
                 'Was the card handed over in person?')):
            with self.subTest(topic=topic):
                wrong, right = question(other), question(aligned, 'other')
                self.assertEqual(memory.rank('a', 'b', topic, (right,), active).select(topic), (right,))
                for rows in ((wrong,), (wrong, right), (wrong, question('the parcel', 'vague'))):
                    ranked = memory.rank('a', 'b', topic, rows, active)
                    self.assertFalse(ranked.candidates)
                    self.assertFalse(ranked.needs_terms)
                    self.assertFalse(ranked.comparison(topic))

    def test_no_delivery_method_implied_by_a_social_post_or_a_visit(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved in (('posting pictures of my sister online', 'my sister gave me pictures in person'),
                             ('posting my sister a message', 'my sister gave me pictures in person'),
                             ('the mailing list', 'my sister gave me the list in person'),
                             ('collecting the mail', 'my sister gave me the mail in person'),
                             ('the card by mail', 'we saw the card in person'),
                             ('the card by mail', 'did we hand over the card in person or mail it?'),
                             ('卡片是邮寄的吗', '没有当面交给她的卡片'),
                             ('I mailed photos to Mum', 'Mum sent the photos yesterday')):
            with self.subTest(topic=topic):
                self.assertTrue(memory.rank('a', 'b', topic, (question(saved),), active).candidates)

    def test_comparison_needs_explicit_delivery_in_each_chat(self):
        memory = LocalQuestionMemory(embed)
        topic = 'the package by post'
        first = question('Was the package sent by mail?')
        other = question('Was the package large?', 'other')
        second = question('Was the package already mailed?', 'other')
        self.assertEqual(memory.rank('a', 'b', topic, (first, other), active).comparison(topic), ())
        self.assertEqual(memory.rank('a', 'b', topic, (first, second), active).comparison(topic), (first, second))

    def test_month_in_a_calendar_year_is_not_an_event_counter(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved, other in (
                ('the second month of the year', '改成二月', 'March movies'),
                ('一年里的第二个月', '改成二月', '找第三个月的照片'),
                ('一年中的第十二个月', 'Back to December', 'November'),
                ('third month of 2024', '2024 年 3 月拍的', '2025 March'),
                ('2026年的第六个月', 'June 2026', 'July 2026')):
            with self.subTest(topic=topic):
                row = question(saved)
                rows = (question(other, 'other'), row)
                self.assertEqual(memory.rank('a', 'b', topic, rows, active).select(topic), (row,))
        # Age and course duration are not calendar months.
        for topic in ('her second month at school', '实习的第二个月'):
            row = question(topic + ' 见面会')
            self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))

    def test_weekday_corrections_must_not_swap_from_and_to(self):
        memory = LocalQuestionMemory(embed)
        for topic, wanted, different in (
                ('星期一去动物园', 'zoo on Monday', 'Sunday at the zoo'),
                ("Saturday's lunch", '礼拜六吃午饭', '周五的午饭'),
                ('rescheduled from Thursday to Tuesday', '从周四改到周二', 'changed Thursday to Wednesday'),
                ('从周二换到周日', 'moved from Tue to Sun', 'Moved from Sunday to Tuesday'),
                ('改到周二', 'moved from Friday to Tuesday', 'changed Tuesday to Thursday'),
                ('Sunday', '星期天', '星期一')):
            with self.subTest(topic=topic):
                row = question(wanted)
                rows = (question(different, 'other'), row)
                self.assertEqual(memory.rank('a', 'b', topic, rows, active).select(topic), (row,))
        unrelated = (question('The theater on Friday'), question('Wednesday instead', exchange='later'))
        self.assertEqual(memory.rank('a', 'b', 'moved from Friday to Wednesday', unrelated, active).candidates, ())

    def test_ranges_and_ordinary_words_are_not_schedule_changes(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved in (
                ('从周五改到周二', 'open Friday to Tuesday'),
                ('moved from Thursday to Monday', '周一到周四在家休息')):
            self.assertFalse(memory.rank('a', 'b', topic, (question(saved),), active).candidates)
        for topic, saved in (('we sat in the sun', '在外面晒太阳'), ('the first Monday', '第一个星期一')):
            row = question(saved)
            self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))

    def test_dated_media_embeds_the_whole_request_without_treating_courtesy_as_an_event(self):
        for topic, first, second in (
                ('帮我找找2026年拍的视频', '找2026年2月的视频', '找2026年3月的视频'),
                ('麻烦帮我查一下2025年拍的相片', '2025年6月的照片', 'Pictures in May 2025'),
                ('想看看2023年的照片', '2023年图片', '2023 photos'),
                ('搜一搜十月录制的视频', '十月三号的视频', 'Movies from October'),
                ('能不能帮我找找2025年的照片？', '有没有2025年的照片？', '2025年有没有照片？'),
                ('Could you please find the June videos?', 'Any videos from June?', '6月的视频'),
                ('Any footage from 2024?', '2024年有没有录像？', 'My videos in 2024'),
                ('Show me videos that we recorded in June 2024', '2024年6月的视频', 'June 2024 movie'),
                ('Please find the videos we recorded in 2025', '2025年6月拍的视频', '2025年7月拍的视频'),
                ('Could you show me the pictures taken in 2024?', 'Photos from May 2024', '2024年照片'),
                ('Show me video clips from 2026', 'Videos from February 2026', '2026 年三月影片')):
            with self.subTest(topic=topic):
                encoder = Mock(side_effect=embed)
                memory = LocalQuestionMemory(encoder)
                rows = (question(first), question(second, 'other'))
                result = memory.rank('a', 'b', topic, rows, active)
                self.assertEqual(result.select(topic), ())
                self.assertEqual(result.comparison(topic), rows)
                self.assertEqual(encoder.call_args.args[0], (INSTRUCTION + topic,))
                self.assertEqual(memory.rank('a', 'b', topic, rows[:1], active).select(topic), rows[:1])

    def test_dated_media_requires_affirmative_evidence_in_the_same_question(self):
        for topic, other in (
                ('帮我找找2026年拍的视频', '2026年3月的照片'),
                ('2026年的视频', '找2025年2月的视频'),
                ('2026年的视频', '2026年的所有内容'),
                ('2026年的照片', 'No pictures in 2026'),
                ('2026年的照片', '给我2026年的视频，不要照片'),
                ('Show me video clips from 2026', "Don't show videos from 2026"),
                ('Could you show me the pictures taken in 2024?', '2024年九月的视频'),
                ('videos from 2024', 'Videos from 2025 and pictures from 2024'),
                ('pictures from September', 'September video'),
                ('No photos from September', 'September photos'),
                ('2026年不要视频', '2026年3月的视频'),
                ('2026年的照片', '找2026年所有没有人脸的照片'),
                ('2026年的视频', '2026年不能播放的视频'),
                ('帮我找一下2026年拍的录像', '2026年2月照片'),
                ('Any footage from 2025?', '2025年三月的相片'),
                ('2024年的相片', '2024年的录像和2025年的照片'),
                ('麻烦帮我查一下2025年拍的相片', 'Videos in 2025')):
            with self.subTest(topic=topic):
                encoder = Mock(side_effect=embed)
                rows = (question(other), question('Photo and video', exchange='later'))
                result = LocalQuestionMemory(encoder).rank('a', 'b', topic, rows, active)
                self.assertEqual(result.candidates, ())
                encoder.assert_not_called()

    def test_dated_media_does_not_erase_an_event_or_kinship_detail(self):
        for query, first, second in (
                ('帮我找找2026年运动会开幕式的视频', '2026年二月的视频', '2026年三月的视频'),
                ('爸爸在2026年拍的视频', '妈妈2026年二月的视频', '妈妈2026年三月的视频'),
                ('Find videos of the choir at school in 2026', 'Videos in May 2026', 'Videos in June 2026')):
            with self.subTest(query=query):
                rows = (question(first), question(second, 'other'))
                result = LocalQuestionMemory(embed).rank('a', 'b', query, rows, active)
                self.assertEqual(result.comparison(query), ())
                self.assertEqual(result.select(query), ())

    def test_dated_events_keep_explicit_media_and_color_with_their_subject(self):
        # Even identical embeddings cannot overrule an incompatible detail.
        memory = LocalQuestionMemory(embed, expand_ambiguous=True)
        for topic, good, bad in (
                ('2024年乐队排练录像', 'Our 2024 rehearsal video', 'Our 2024 rehearsal audio recording'),
                ('the July parade audio', '七月游行的录音', '七月游行的照片'),
                ('the market picture in May', 'May market photo', 'May market footage'),
                ('十月森林的录音', 'October forest sound recording', 'October forest video'),
                ('March video of red ski boots', 'Red ski boots sliding outside in March on video',
                 'Yellow ski boots outside in March on video'),
                ('the silver bell clip from 2025', 'the silver bell beside the door in 2025',
                 'the blue bell by the door in 2025'),
                ('2024年蓝色的书包照片', '2024年蓝色书包的照片', '2024年黄色书包的照片')):
            with self.subTest(topic=topic):
                target, other = question(good), question(bad, 'other')
                conflict = memory.rank('a', 'b', topic, (other,), active)
                self.assertEqual(conflict.candidates, ())
                self.assertFalse(conflict.needs_terms)
                self.assertEqual(conflict.comparison(topic), ())
                self.assertEqual(memory.rank('a', 'b', topic, (target,), active).select(topic), (target,))

    def test_undated_belongings_require_consistent_attributes_on_the_same_object(self):
        for topic, wrong, other in (
                ('红色的饭盒摔坏了吗？', '蓝色饭盒坏了以后怎么处理的？', '蓝色书包里有个饭盒'),
                ('想找木制托盘的聊天', '陶瓷托盘又放回原处了吗？', '塑料花盆旁边的托盘'),
                ('did the missing gold locket turn up?', 'was the wooden locket recovered?',
                 'did the wooden box with a locket turn up?'),
                ('my green hiking boots', 'the brown hiking boots from the trip',
                 'the brown hiking bag beside my boots'),
                ('the missing plastic card holder', 'the leather card holder',
                 'my blue card holder')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed, expand_ambiguous=True)
                match = question(other, 'other')
                conflict = question(wrong)
                self.assertEqual(memory.rank('one', 'lib', topic, (conflict,), active).candidates, ())
                self.assertEqual(memory.rank('one', 'lib', topic, (match,), active).select(topic), (match,))
                # Withholding a contradiction must not upgrade a vague neighbour.
                result = memory.rank('one', 'lib', topic, (match, conflict), active)
                self.assertFalse(result.candidates)
                self.assertFalse(result.needs_terms)
                self.assertFalse(result.comparison(topic))

    def test_a_shared_part_does_not_identify_a_different_vehicle(self):
        for topic, mistaken, possible in (
                ('checking the car tyres', 'bicycle tire-pressure gauge', 'the automobile tyre pump'),
                ('photos of the bicycle lock', 'the car lock in our photo', 'the bicycle lock by our car'),
                ('汽车钥匙后来在哪儿找到的', 'did we find the motorcycle key?', 'where did that car key go?'),
                ('火车座位的照片', '飞机座位的照片', '那张火车的座位照片'),
                ('train window', 'our bus windows', 'the railway station beside a bus stop'),
                ('car lock', '修自行车锁的那天', '那天我们换了汽车锁'),
                ('car wheel', '新买的自行车轮子', '换汽车轮子'),
                ('the bicycle wheels', '汽车的车轮', 'changing a car battery beside the wheels')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed, expand_ambiguous=True)
                wrong = question(mistaken)
                other = question(possible, 'other')
                self.assertEqual(memory.rank('one', 'lib', topic, (wrong,), active).candidates, ())
                result = memory.rank('one', 'lib', topic, (wrong, other), active)
                self.assertFalse(result.candidates, 'a conflicting row cannot promote a runner-up')
                self.assertFalse(result.needs_terms)
                self.assertFalse(result.comparison(topic))
                self.assertEqual(memory.rank('one', 'lib', topic, (other,), active).select(topic), (other,))

    def test_a_vehicle_is_not_assigned_to_an_unrelated_part_or_a_list(self):
        for topic, possible in (
                ('bicycle lock', 'a car by the door with a broken lock'),
                ('train window', 'car and train windows'),
                ('car wheels', 'bicycle wheels and car wheels'),
                ('car wheels', 'car and bicycle wheels'),
                ('汽车轮胎', '汽车和自行车的轮胎'),
                ('汽车轮胎', '自行车和汽车的轮胎'),
                ('motorcycle brakes', 'the brakes repaired near a bicycle')):
            with self.subTest(topic=topic):
                row = question(possible)
                result = LocalQuestionMemory(embed).rank('one', 'lib', topic, (row,), active)
                self.assertEqual(result.select(topic), (row,))

    def test_each_vehicle_in_a_comparison_has_to_match_the_requested_part(self):
        topic = 'bicycle lock'
        memory = LocalQuestionMemory(embed)
        right, also = question('our bicycle lock'), question('修自行车锁的那天', 'second')
        vague, other = question('a car by the door with a broken lock'), question('a lock by the back door', 'second')
        for rows in ((vague, other), (right, other), (vague, also)):
            self.assertFalse(memory.rank('one', 'lib', topic, rows, active).comparison(topic))
        self.assertEqual(memory.rank('one', 'lib', topic, (right, also), active).comparison(topic), (right, also))

    def test_a_named_possessor_is_not_supported_by_a_different_english_question(self):
        for topic, wrong, possible in (
                ("Where is Ada's birthday card?", "Who found Adam's birthday card?", 'Did Ada find her birthday card?'),
                ('Where is Ada’s birthday card?', 'Did Ada find Adam’s birthday card?', 'Did Adam find Ada’s birthday card?'),
                ('Where is Ada’s birthday card?', 'Who found Adam’s birthday card? 生日贺卡', '谁找到 Ada’s birthday card?'),
                ("Mira's jacket", "Could Mira find Jin's jacket?", "Mira's jacket and Jin's shoes"),
                ('Who repaired Ollie’s boots?', 'Who repaired the boots for school?', 'Where were Ollie’s boots repaired?'),
                ("Rosa's music lessons", "Lena's music lessons", 'Did Rosa enjoy her music lessons?')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed, expand_ambiguous=True)
                other = question(wrong)
                right = question(possible, 'right')
                self.assertFalse(memory.rank('one', 'lib', topic, (other,), active).candidates)
                self.assertFalse(memory.rank('one', 'lib', topic, (right, other), active).candidates)
                self.assertEqual(memory.rank('one', 'lib', topic, (right,), active).select(topic), (right,))

    def test_possessive_checks_leave_relationships_contractions_dates_and_translation_alone(self):
        for topic, earlier in (
                ("Who’s holding the puppy?", 'Who held the puppy?'),
                ("What's on the boat?", 'What was on our boat?'),
                ("Something’s wrong with the dishwasher", 'Is the dishwasher broken?'),
                ("Everything's in the backpack", 'What was in my backpack?'),
                ("Grandma's diary", 'The diary kept by my grandmother'),
                ("April's flowers", 'Flowers from April'),
                ("Lina's flowers", '小琳的那束鲜花是什么颜色的？')):
            with self.subTest(topic=topic):
                row = question(earlier)
                result = LocalQuestionMemory(embed).rank('one', 'lib', topic, (row,), active)
                self.assertEqual(result.select(topic), (row,))

    def test_teaching_a_child_named_like_a_month_is_not_a_calendar_filter(self):
        memory = LocalQuestionMemory(embed)
        topic = 'Who taught April to swim without armbands at the blue pool?'
        row = question('Who showed April how to swim at the blue pool?')
        self.assertNotIn(('month', 4), recall._calendar(row.text))
        self.assertEqual(memory.rank('one', 'lib', topic, (row,), active).select(topic), (row,))
        self.assertFalse(memory.rank('one', 'lib', topic, (question('Who taught us to swim in April at the blue pool?'),), active).candidates)
        self.assertFalse(memory.rank('one', 'lib', 'swimming in April', (row,), active).candidates)
        self.assertEqual(recall._calendar('Who taught May to paint in June?'), {('month', 6)})
        self.assertEqual(recall._calendar('Show May to June'), {('month', 5), ('month', 6)})
        self.assertEqual(recall._calendar('Show May to june photos'), {('month', 5), ('month', 6)})
        for end in ('September', 'september'):
            request = f'Which classes were taught May to {end}?'
            self.assertEqual(recall._calendar(request), {('month', 5), ('month', 9)})
            earlier = question('What classes were held in September?')
            self.assertFalse(memory.rank('one', 'lib', request, (earlier,), active).candidates)
        self.assertIn(('date','2026',5,12), recall._calendar('Show May 12, 2026 videos'))

    def test_a_matching_color_cannot_promote_a_different_named_or_vehicle_conflict(self):
        for topic, other in (
                ("May video of Ali's red hat", "May video of Lin's blue hat"),
                ('June photo of a red coat and car wheels', 'June photo of a blue coat and bicycle wheels')):
            with self.subTest(topic=topic):
                rows = (question(topic), question(other, 'other'))
                self.assertFalse(LocalQuestionMemory(embed).rank('one', 'lib', topic, rows, active).candidates)

    def test_material_alone_never_breaks_a_tie_even_with_a_date_and_color(self):
        topic = 'the red ceramic bowl from May'
        rows = (question('the red ceramic bowl on display in May'),
                question('the red wooden bowl on display in May', 'other'))
        result = LocalQuestionMemory(embed).rank('one', 'lib', topic, rows, active)
        self.assertEqual(result.candidates, ())

    def test_medium_cannot_break_a_tie_between_identically_described_objects(self):
        topic = 'March video of red ski boots at home'
        rows = (question('March video of red ski boots at the store'),
                question('March photo of red ski boots at home', 'other'))
        self.assertFalse(LocalQuestionMemory(embed).rank('one', 'lib', topic, rows, active).candidates)

    def test_different_objects_keep_their_own_colors_in_a_single_question(self):
        for topic, other, right in (
                ('March video of red ski boots', 'March video of blue ski boots and red mittens',
                 'March video of red ski boots and blue mittens'),
                ('蓝色的书包', '红色书包和蓝色水壶', '红色水壶和蓝色书包')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed)
                self.assertFalse(memory.rank('a', 'b', topic, (question(other),), active).candidates)
                keep = question(right)
                self.assertEqual(memory.rank('a', 'b', topic, (keep,), active).select(topic), (keep,))

    def test_medium_attached_to_a_separate_occasion_is_not_evidence(self):
        for topic, wrong, right in (
                ('July parade video', 'Can I see the July parade photos and the graduation video?',
                 'Can I see the July parade photos and videos?'),
                ('七月游行的视频', '七月游行的照片和毕业典礼的视频', '七月游行的照片和视频')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed, expand_ambiguous=True)
                self.assertFalse(memory.rank('a', 'b', topic, (question(wrong),), active).candidates)
                keep = question(right)
                self.assertEqual(memory.rank('a', 'b', topic, (keep,), active).select(topic), (keep,))

    def test_a_media_type_alone_is_not_a_tie_breaker_for_different_events(self):
        # In the same place on the same day there may be many similar scenes.
        memory = LocalQuestionMemory(embed)
        topic = '2025年动物园的小鹿照片'
        near = question('2025年动物园的长颈鹿照片')
        wrong = question('2025年动物园的企鹅录像', 'other')
        self.assertEqual(memory.rank('a', 'b', topic, (near, wrong), active).candidates, ())
        # A repeated, explicitly colored object can disambiguate two clips.
        for query, matching, other in (
                ('March red ski boots clip', 'Red ski boots sliding outside in March',
                 'Yellow ski boots outside in March'),
                ('2025年动物园的蓝色雨伞', '2025年动物园的蓝色的雨伞', '2025年动物园的紫色雨伞')):
            with self.subTest(query=query):
                good = question(matching)
                pair = (question(other, 'other'), good)
                self.assertEqual(memory.rank('a', 'b', query, pair, active).select(query), (good,))

    def test_dated_chat_wrapper_leaves_the_full_topic_and_complete_scene(self):
        for topic, event in (
                ('Could you locate our chat on the October boat trip at sunset?', 'boat trip at sunset'),
                ('Please retrieve my discussion about the 2025 tent with a blue zipper', 'tent with a blue zipper'),
                ('请找2025年夜市铜铃响三声的聊天。', '夜市铜铃响三声'),
                ('找2024年大风筝卡住的那次对话', '大风筝卡住'),
                ('Find the school debate rehearsal in 2025', 'find the school debate rehearsal in'),
                ('2025年拍的对话场景视频', '拍的对话场景视频')):
            with self.subTest(topic=topic):
                encoder = Mock(side_effect=embed)
                rows = (question('October 2024 and October 2025, outdoor events'),)
                LocalQuestionMemory(encoder).rank('a', 'b', topic, rows, active)
                self.assertEqual(encoder.call_args.args[0], (INSTRUCTION + topic, INSTRUCTION + event))

    def test_dated_detail_does_not_invent_a_type_or_reassign_a_color(self):
        memory = LocalQuestionMemory(embed)
        for topic, saved in (
                ('woodland recording in 2025', '2025 woodland video'),
                ('2025年森林里的录像', '2025年森林里观察啄木鸟'),
                ('the parade clip in July', 'July parade audio recording'),
                ('July parade video', 'Can I improve the audio in our July parade video?'),
                ('2025年湖边的录音', '能提取2025年湖边视频里的录音吗？'),
                ('March photo of a grey bicycle', 'gray bicycle in March'),
                ('June red kite photo', 'a red and green kite in the June photo'),
                ('June red kite photo', 'the blue tent beside that kite in June'),
                ('June red silk scarf photo', 'a blue silk shirt and a scarf in June'),
                ('2025年紫色手套照片', '2025年拍的那张手套和橙色外套的照片')):
            with self.subTest(topic=topic):
                row = question(saved)
                self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))

    def test_dated_conflict_cannot_turn_a_vague_neighbour_into_a_match(self):
        for topic, conflict, vague in (
                ('2025年海边风筝照片', '2025年海边风筝录像', '2025年海边风筝'),
                ('the white kite in July', 'blue kite in July', 'kite in July')):
            with self.subTest(topic=topic):
                memory = LocalQuestionMemory(embed)
                for thread in ('t', 'other'):
                    rows = (question(conflict), question(vague, thread, 'second'))
                    self.assertEqual(memory.rank('a', 'b', topic, rows, active).candidates, ())

    def test_dated_detail_cannot_rescue_a_weaker_neighbour_or_a_negated_request(self):
        topic = 'the village choir movie in May'
        first = question('May village choir photograph')
        weaker = question('May village choir rehearsal video', 'other')

        def encode(batch):
            return [[.8, .6] + [0.] * (DIMENSION - 2) if text == weaker.text else embed([text])[0]
                    for text in batch]

        memory = LocalQuestionMemory(encode)
        self.assertEqual(memory.rank('a', 'b', topic, (first, weaker), active).candidates, ())
        self.assertEqual(memory.rank('a', 'b', topic, (weaker,), active).select(topic), (weaker,))
        for query, text in (('No audio from the May rehearsal', 'May rehearsal audio recording'),
                            ('2024年不要红色书包', '2024年红色书包'),
                            ('2024年森林里不要录音', '2024年森林录音')):
            with self.subTest(topic=query):
                self.assertEqual(memory.rank('a', 'b', query, (question(text),), active).candidates, ())

    def test_same_day_alone_cannot_prove_an_event_even_when_another_turn_matches(self):
        for topic, plain, dated, undated in (
                ('在五月三号参加学校音乐会', '在 参加学校音乐会', '5月3日和同学吃饭', '校乐队演出'),
                ('our school band concert on May 3rd', 'our school band concert on',
                 'May 3rd at school for lunch', 'a band concert')):
            with self.subTest(topic=topic):
                batches = []

                def encode(texts):
                    batches.append(texts)
                    return [[0., 1.] + [0.] * (DIMENSION-2) if t in (INSTRUCTION + plain, undated)
                            else [1.] + [0.] * (DIMENSION-1) for t in texts]

                memory = LocalQuestionMemory(encode, expand_ambiguous=True)
                rows = (question(dated), question(undated, exchange='another'))
                result = memory.rank('a', 'b', topic, rows, active)
                self.assertEqual(batches, [(dated,), (INSTRUCTION + topic, INSTRUCTION + plain)])
                self.assertFalse(result.needs_terms)
                self.assertEqual(result.select(topic), ())
                # Short, date-only questions require no extra encoder pass.
                memory.rank('a', 'b', 'May 3', rows, active)
                self.assertEqual(batches[-1], (INSTRUCTION + 'May 3',))

    def test_same_day_retrieval_needs_the_activity_even_when_there_is_no_runner_up(self):
        topic = '请找2024年8月12日花园里拿喷壶浇花的视频。'
        right = question('2024年八月十二号花园里把水洒在玫瑰上的录像，能给我一份吗？')
        wrong = question('Find the August 12, 2024 video of filling the watering can in the garden.', 'other')
        calls = []

        def encode(texts):
            calls.append(texts)
            return [[0., 1.] + [0.] * (DIMENSION - 2) if t == 'filling the watering can'
                    else embed([t])[0] for t in texts]

        memory = LocalQuestionMemory(encode, expand_ambiguous=True)
        for turn, rows in enumerate(((right, wrong), (wrong, right), (right,))):
            with self.subTest(rows=len(rows)):
                ranked = memory.rank('a', 'b', topic, rows, active)
                self.assertEqual(ranked.select(topic), (right,))
                self.assertEqual(calls[-1][0], INSTRUCTION + '拿喷壶浇花')
                if turn == 0:
                    self.assertIn('把水洒在玫瑰上', calls[-1])
                else:
                    self.assertEqual(len(calls[-1]), 1)  # Only the new query.
                self.assertEqual(len(memory._vectors), len(rows))
                self.assertEqual(set(memory._activities), set(memory._vectors))
        absent = memory.rank('a', 'b', topic, (wrong,), active)
        self.assertFalse(absent.candidates)
        self.assertFalse(absent.needs_terms)
        self.assertEqual(absent.comparison(topic), ())
        # Even a strong activity cannot supply the date from another exchange.
        later = question('花园里拿喷壶浇花的视频', 'other', 'next')
        self.assertFalse(memory.rank('a', 'b', topic, (wrong, later), active).candidates)

    def test_dated_family_action_preserves_object_recipient_and_direction(self):
        for text, expected in (
                ('请找2023年7月8日妈妈和女儿把篮子里的桃子倒出来的视频。', '把篮子里的桃子倒出来'),
                ('2023年7月8日，母女俩在餐桌旁给奶奶切蛋糕，有照片吗？', '给奶奶切蛋糕'),
                ('2023年7月8日爸爸在墙上写名字的照片', '在墙上写名字'),
                ('Find the July 8, 2023 photo of Dad and his daughter handing the cousins a loaf.',
                 'handing the cousins a loaf'),
                ('Where is the video of the two sisters switching the lights back on on July 8, 2023?',
                 'switching the lights back on'),
                ('Can I see the photo from July 8, 2023, where the brothers stamp shapes in the dough?',
                 'stamp shapes in the dough')):
            with self.subTest(text=text):
                self.assertEqual(recall._event_focus(text, recall.question_day(text)), expected)
        day = recall.question_day('2023-07-08')
        for text in ('Dad and his daughter picking pears', '2023-07-08 or 2023-07-09 Mom picking pears',
                     '2023-07-09 Mom picking pears', 'Photo of the sisters on July 8, 2023',
                     'Photo of handing my daughter a bowl of peaches on July 8, 2023',
                     '2023年7月8日给奶奶递一碗水果的照片', '2023年7月8日姐姐的生日照片',
                     'Find the July 8, 2023 video of my brother’s piano recital'):
            with self.subTest(text=text):
                self.assertFalse(recall._event_focus(text, day))

    def test_same_people_can_do_different_things_on_the_same_day(self):
        topic = 'Find the video of Mom and her daughter cutting a loaf of bread on March 6, 2024'
        right = question('2024年3月6日母女俩把面包切成片的视频')
        other = question('2024年3月6日母女俩把面包放进烤箱的视频', 'other')
        calls = []

        def encode(texts):
            calls.append(texts)
            # Date, family, location and bread are equally strong in both
            # chats. Only the focused comparison distinguishes these steps.
            return [[0., 1.] + [0.] * (DIMENSION - 2) if t == '把面包放进烤箱'
                    else embed([t])[0] for t in texts]

        memory = LocalQuestionMemory(encode, expand_ambiguous=True)
        for i, rows in enumerate(((other, right), (right, other), (right,), (other,))):
            ranked = memory.rank('a', 'b', topic, rows, active)
            self.assertEqual(ranked.select(topic), (right,) if right in rows else ())
            self.assertIn('cutting a loaf of bread', calls[-1][0])
            if i == 0:
                self.assertEqual(set(calls[-1][1:]), {'把面包切成片', '把面包放进烤箱'})
            if i in (1, 2):
                self.assertEqual(len(calls[-1]), 1)
            self.assertEqual(set(memory._activities), set(memory._vectors))
        self.assertFalse(ranked.needs_terms)
        self.assertFalse(ranked.comparison(topic))

    def test_uncontested_family_action_must_still_support_the_description(self):
        topic = '2024年3月6日，母女俩给围巾绣花，有照片吗？'
        saved = question('Photo of Mom and her daughter embroidering a scarf on March 6, 2024')
        subject = INSTRUCTION + recall._dated_subject(topic)[0]
        for general, action, pick in ((.58, .56, False), (.72, .61, False), (.64, .61, True)):
            with self.subTest(general=general, action=action):
                def encode(texts):
                    values = {subject: general, recall._ACTION_INSTRUCTION + '给围巾绣花': action}
                    return [[v, (1. - v * v) ** .5] + [0.] * (DIMENSION - 2)
                            for v in (values.get(t, 1.) for t in texts)]

                ranking = LocalQuestionMemory(encode).rank('a', 'b', topic, (saved,), active)
                self.assertEqual(ranking.select(topic), (saved,) if pick else ())

    def test_outcome_requires_a_separate_stated_action(self):
        for phrase, expected in (
                ('raising the lid to check the soup', 'check the soup. inspect / 检查'),
                ('揭开盖子看看汤炖得怎么样', '看看汤炖得怎么样. inspect / 检查'),
                ('passing it to grandma to read aloud', 'read aloud'),
                ('opening the gate so the dogs could run', 'the dogs could run'),
                ('打开盒子，然后把卡片放进去', '把卡片放进去'),
                ('bringing the book to her aunt', ''), ('walking to the park', ''),
                ('on a train from london to new york', ''),
                ('going back to school with friends', ''), ('giving directions to grandma', ''),
                ('helping a cat to crawl through', ''), ('trying to find a photo', ''),
                ('not lifting the lid to check the soup', ''), ('没有为了检查而打开箱子', ''),
                ('盒子里的钥匙', ''), ('carrying a box', '')):
            with self.subTest(phrase=phrase):
                self.assertEqual(recall._event_outcome(phrase), expected)
        result = 'check ' + 'x' * 1003
        self.assertEqual(recall._event_outcome('open it to ' + result), result)

    def test_intended_use_and_consequence_keep_the_words_of_one_question(self):
        for text, purpose in (
                ('用树叶当作小船帆', '小船帆'),
                ('围好毯子，准备在地上打盹', '在地上打盹'),
                ('摆好折叠椅、拿起画笔', '拿起画笔'),
                ('在花盆底放上托盘接住水滴', '接住水滴'),
                ('spreading out a blanket as a picnic mat', 'a picnic mat'),
                ('laying down a mat for stretching outside', 'stretching outside'),
                ('closing the gate, keeping the dogs inside', 'keeping the dogs inside'),
                ('running to central park', ''), ('playing at the lake as a child', ''),
                ('carrying a camera bag', ''), ('sitting with a book', ''),
                ('拎着准备好的袋子', ''), ('收到礼物，好像很开心', ''),
                ('打开箱子，没有准备出门', ''), ('not using a stick as a paddle', '')):
            with self.subTest(text=text):
                self.assertEqual(recall._event_outcome(text), purpose)
        focus = 'opening a drawer to get a form for a field trip'
        self.assertEqual(recall._event_outcome(focus, requested=True), 'a field trip')
        self.assertEqual(recall._event_outcome(focus), 'get a form for a field trip')
        self.assertEqual(recall._event_outcome('opening a bag to get a scarf for my little sister',
                                              requested=True), 'get a scarf for my little sister')

    def test_same_question_context_does_not_borrow_another_request(self):
        for text, cue in (
                ('moving a box. the stroller finally got through', 'the stroller finally got through'),
                ('moving a box because the door was jammed', 'the door was jammed'),
                ('moving a box so we’d have room', 'we’d have room'),
                ('testing the brakes? on the last trip they kept getting stuck', 'they kept getting stuck'),
                ('stacking coins to see how many were left', 'see how many were left'),
                ('挪开箱子的照片呢？婴儿车终于能过去了', '婴儿车终于能过去了'),
                ('戴上手套的视频，因为屋里的暖气坏了', '屋里的暖气坏了'),
                ('moving a box. please send it to my cousin', ''),
                ('moving a box? could you open the other one', ''),
                ('moving a box. our trip was in july', ''),
                ('moving a box. the video was in the car', ''),
                ('moving a box. someone said to send it?', ''),
                ('搬箱子的照片。把另一个视频发给我', ''),
                ('搬箱子的照片？帮我找一下昨天的', ''),
                ('搬箱子的照片。那天没有出门', '')):
            with self.subTest(text=text):
                self.assertEqual(recall._event_outcome(text), cue)

    def test_different_colors_can_be_part_of_the_description_before_a_problem(self):
        self.assertEqual(recall._outcome_parts('在两个纸袋上画不同颜色的线。老师总是把这两袋发反了'),
                         ('在两个纸袋上画不同颜色的线', '老师总是把这两袋发反了'))
        self.assertFalse(recall._event_outcome('不在纸袋上画线。老师总是把这两袋发反了'))
        self.assertFalse(recall._event_outcome('老师不同意在纸袋上画线。她总是把这两袋发反了'))
        self.assertFalse(recall._event_outcome('在纸袋上画线。能看一下另一袋吗'))

    def test_explicitly_conflicting_material_outcomes_veto_the_leader(self):
        qtext = 'Find the June 4, 2024 photo of Dad using a scraper to get the decals off in one piece.'
        right = question('2024年6月4日爸爸用刮板处理彩色贴纸，为了把贴纸整张揭下来留着再用的照片')
        foil = question('2024年6月4日爸爸用刮板处理彩色贴纸，为了清掉贴纸，把旧盒子送去回收的照片', 'other')
        memory = LocalQuestionMemory(embed)
        for request, wanted, conflicting in ((qtext, right, foil), (
                'Find the June 4, 2024 photo of Dad using a scraper to discard the decals.', foil, right)):
            with self.subTest(request=request):
                self.assertEqual(memory.rank('a', 'b', request, (wanted,), active).select(request), (wanted,))
                self.assertFalse(memory.rank('a', 'b', request, (conflicting,), active).select(request))
                self.assertFalse(memory.rank('a', 'b', request, (conflicting, wanted), active).select(request))

    def test_material_outcome_cues_do_not_assign_a_fate_to_each_part(self):
        for purpose in ('take the clasp off the bag to recycle it', '把扣子拆下来，把空盒送去回收',
                        'keep the panels intact and discard the cracked frame',
                        '清掉脏纸送去回收，几张完整的照片留着再用',
                        'get home in one piece', 'the pieces came apart'):
            with self.subTest(purpose=purpose):
                self.assertEqual(recall._material_outcome(purpose), 0)

    def test_a_viewing_request_can_interrupt_an_explanation(self):
        for text, cue in (
                ('On May 3, 2025 Dad held up a sign. Could I see the photo? The driver needed our address.',
                 'the driver needed our address'),
                ('2025年5月3日父女俩搬开凳子的视频，可以看看吗？门口需要空出一条路。', '门口需要空出一条路'),
                ('2025年5月3日姐妹俩为了接住雨水，把盆摆在窗户底下的照片', '接住雨水'),
                ('May 3, 2025 video of Dad dropping sugar into the glass, when the bubbles started to rise',
                 'the bubbles started to rise'),
                ('2025年5月3日姐姐在院里摆好木板，防着小车滑下去的照片', '防着小车滑下去'),
                ('On May 3, 2025 Dad held up a sign. Could I share the photo? The driver needed it.', ''),
                ('On May 3, 2025 Dad held up a sign. Can I see another video? The car was there.', ''),
                ('2025年5月3日父女俩搬开凳子的视频，可以删掉吗？你能帮我再找一张吗？', '')):
            with self.subTest(text=text):
                action = recall._event_focus(text, recall.question_day(text))
                self.assertTrue(action)
                self.assertEqual(recall._event_outcome(action, requested=True), cue)

    def test_tilting_and_laying_flat_are_different_actions(self):
        self.assertTrue(recall._opposing_actions('tilting the tray', '把托盘放平'))
        self.assertTrue(recall._opposing_actions('把托盘倾斜', 'laying the tray flat'))
        self.assertFalse(recall._opposing_actions('tilting the tray', '斜着放在桌上'))
        self.assertFalse(recall._opposing_actions('tilting it then laying it flat', '把托盘放平'))
        self.assertFalse(recall._opposing_actions('the tip of the mountain', '保持水平'))

    def test_purpose_vectors_are_deduplicated_per_lookup_and_not_cached(self):
        topic = 'Find the June 4, 2024 photo of Dad opening the gate. The school bus could get through.'
        row = question('June 4, 2024 photo of Dad opening the gate so the school bus could get through')
        repeated = question('June 4, 2024 picture of Dad opening the gate so the school bus could get through', 'other')
        batches = []

        def encode(texts):
            batches.append(texts)
            return embed(texts)

        memory = LocalQuestionMemory(encode)
        for turn in range(2):
            batches.clear()
            self.assertFalse(memory.rank('a', 'b', topic, (row, repeated), active).select(topic))
            self.assertEqual(batches[-1].count('the school bus could get through'), 1)
            self.assertEqual(batches[-1].count('opening the gate so the school bus could get through'), 1 - turn)
            self.assertEqual(len(memory._activities), 2)
        self.assertEqual(memory.rank('a', 'b', topic, (row,), active).select(topic), (row,))

    def test_two_separate_ends_can_distinguish_close_actions_only_with_agreement(self):
        topic = 'Find the June 4, 2024 photo of Dad opening the gate to welcome guests'
        right = question('2024年6月4日爸爸打开大门，为了迎接客人的照片')
        other = question('2024年6月4日爸爸打开大门，为了推出小车的照片', 'other')
        for full, detail, action, purpose, wins in (
                (.78, .73, .70, .62, True), (.80, .73, .70, .62, False),
                (.78, .75, .70, .62, False), (.78, .76, .70, .62, False),
                (.78, .73, .70, .66, False), (.78, .73, .77, .62, False)):
            with self.subTest(full=full, detail=detail, action=action, purpose=purpose):
                def encode(texts):
                    values = {right.text: (.8, .75), other.text: (full, detail)}
                    scores = {'打开大门，为了迎接客人': .7, '打开大门，为了推出小车': action,
                              '迎接客人': .7, '推出小车': purpose}
                    def vector(text):
                        # The full event is axis 0 and the subject is
                        # (0.8, 0.6). Encode the questions with both scores.
                        if text in values:
                            x, y = values[text]
                            y = (y - .8 * x) / .6
                        elif text == recall._EVENT_INSTRUCTION + recall._dated_subject(topic)[0]:
                            x, y = .8, .6
                        else:
                            x, y = scores.get(text, 1.), 0.
                        return [x, y, max(0., 1. - x*x - y*y) ** .5] + [0.] * (DIMENSION - 3)
                    return [vector(text) for text in texts]

                for rows in ((right, other), (other, right)):
                    result = LocalQuestionMemory(encode).rank('a', 'b', topic, rows, active)
                    self.assertEqual(result.select(topic), (right,) if wins else ())

    def test_independent_purpose_evidence_cannot_name_a_new_winner(self):
        for subject, action, purpose, rival, wins in (
                (.76, .71, .65, .58, True),   # subject and action agree
                (.76, .69, .65, .58, False),  # only the subject agrees
                (.72, .69, .60, .52, True),   # the other goal is unsupported
                (.72, .67, .60, .52, False),  # too little combined support
                (.72, .69, .53, .42, False),  # both goals unsupported
                (.76, .50, .82, .52, False),  # action below its floor
                (.76, .71, .57, .52, False),  # insufficient purpose margin
                (.76, .63, .65, .58, False)): # tied combined score
            gap = ((action + purpose) - (.7 + rival)) / 2
            with self.subTest(gap=gap, subject=subject, action=action, purpose=purpose):
                self.assertEqual(recall._purpose_lead(
                    1, gap, [.83, .81], [.74, subject], [.7, action], [rival, purpose]), wins)

    def test_watching_a_movie_in_a_photo_is_not_a_request_for_two_media_types(self):
        for text in ('Photo of Dad and Mum watching a movie', '爸爸和妈妈一起看视频时的照片',
                     'Picture where the children sat down to watch a video'):
            with self.subTest(text=text):
                self.assertEqual(recall._media_kinds(text), {'image'})
        for text in ('a photo and a movie', 'a photo of Dad watching a movie and a video of Mum',
                     'photos of the trip and videos of the hotel', '照片和视频', '照片和录像'):
            with self.subTest(text=text):
                self.assertEqual(recall._media_kinds(text), {'image', 'video'})
        self.assertEqual(recall._media_kinds('watching a movie'), {'video'})
        self.assertIsNone(recall._single_step('drawing the curtains'))
        self.assertIsNotNone(recall._single_step('drawing a bird'))
        topic = 'Find the June 4, 2024 photo of Dad watching a movie'
        wrong = question('2024年6月4日爸爸坐在客厅看电影的视频')
        self.assertFalse(LocalQuestionMemory(embed).rank('a', 'b', topic, (wrong,), active).select(topic))

    def test_purpose_and_action_are_distinct_steps_and_cannot_swap_roles(self):
        topic = 'Find the June 4, 2024 photo of Dad putting up a tent for reading a book'
        right = question('2024年6月4日爸爸搭起帐篷，准备坐在里面读书的照片')
        wrong = question('2024年6月4日爸爸搭起帐篷，准备在里面跳舞的照片')
        memory = LocalQuestionMemory(embed)
        # Even perfect similarities cannot override a different stated purpose.
        self.assertEqual(memory.rank('a', 'b', topic, (right,), active).select(topic), (right,))
        self.assertFalse(memory.rank('a', 'b', topic, (wrong,), active).select(topic))

    def test_lone_outcome_corroboration_needs_two_independent_strong_clues(self):
        topic = 'Find the June 4, 2024 photo of Dad opening the door to let the dog outside'
        saved = question('2024年6月4日爸爸把门打开，让小狗走出去的照片')
        implicit = question('2024年6月4日爸爸打开门送小狗出去的照片')
        subject = recall._EVENT_INSTRUCTION + recall._dated_subject(topic)[0]
        for row, general, action, purpose, matches in (
                (saved, .74, .65, .63, True), (saved, .81, .65, .63, False),
                (saved, .74, .65, .59, False), (saved, .74, .59, .65, False),
                (saved, .71, .70, .56, True), (saved, .71, .70, .53, False),
                (implicit, .74, .65, .63, False)):
            with self.subTest(explicit=row == saved, general=general, action=action, purpose=purpose):
                def encode(texts):
                    values = {subject: general,
                              'opening the door to let the dog outside': action,
                              'let the dog outside': purpose}
                    return [[v, (1. - v * v) ** .5] + [0.] * (DIMENSION - 2)
                            for v in (values.get(text, 1.) for text in texts)]

                result = LocalQuestionMemory(encode).rank('a', 'b', topic, (row,), active)
                self.assertEqual(result.select(topic), (row,) if matches else ())

    def test_purpose_must_agree_with_the_same_action_even_when_only_one_chat_remains(self):
        topic = 'Find the June 4, 2024 photo of Dad opening a box to find the keys'
        match = question('2024年6月4日爸爸打开盒子，为了寻找钥匙的照片')
        foil = question('2024年6月4日爸爸打开盒子，为了修好锁扣的照片', 'other')
        calls = []

        def encode(texts):
            calls.append(texts)
            return [[0., 1.] + [0.] * (DIMENSION - 2) if text == '修好锁扣. repair / 修理'
                    else embed([text])[0] for text in texts]

        memory = LocalQuestionMemory(encode, expand_ambiguous=True)
        for rows in ((match, foil), (foil, match), (match,), (foil,)):
            ranking = memory.rank('a', 'b', topic, rows, active)
            self.assertEqual(ranking.select(topic), (match,) if match in rows else ())
            self.assertFalse(ranking.needs_terms)
            self.assertEqual(len(memory._activities), len(rows))
        self.assertIn('find the keys. locate / 寻找', calls[-1])
        self.assertNotIn('寻找钥匙. locate / 寻找', calls[-1])

        def missing_action(texts):
            return [[.4, .84 ** .5] + [0.] * (DIMENSION - 2) if text == '打开盒子，为了寻找钥匙'
                    else embed([text])[0] for text in texts]

        # A perfect purpose match cannot by itself supply the action.
        ranking = LocalQuestionMemory(missing_action).rank('a', 'b', topic, (match,), active)
        self.assertFalse(ranking.select(topic))

    def test_unsplit_descriptions_can_veto_but_cannot_break_an_action_tie(self):
        topic = 'Find the June 4, 2024 photo of Dad opening a box to find the keys'
        match = question('2024年6月4日爸爸打开盒子找钥匙的照片')
        other = question('2024年6月4日爸爸打开盒子找剪刀的照片', 'other')

        def encode(texts):
            scores = {'打开盒子找钥匙': .3, '打开盒子找剪刀': -.3,
                      'find the keys. locate / 寻找': .8}
            return [[(1. - v * v) ** .5, v] + [0.] * (DIMENSION - 2)
                    for v in (scores.get(text, 0.) for text in texts)]

        memory = LocalQuestionMemory(encode)
        self.assertFalse(memory.rank('a', 'b', topic, (match, other), active).select(topic))
        self.assertEqual(memory.rank('a', 'b', topic, (match,), active).select(topic), (match,))
        self.assertFalse(memory.rank('a', 'b', topic, (other,), active).select(topic))

    def test_stopping_the_second_purpose_batch_leaves_no_partial_cache(self):
        topic = 'Find the June 4, 2024 photo of Dad opening a box to find the keys'
        rows = tuple(question(f'2024年6月4日爸爸打开盒子，为了寻找第{n}把钥匙的照片', str(n))
                     for n in '一二三四五六七')
        calls = []

        def encode(texts):
            calls.append(texts)
            return embed(texts)

        memory = LocalQuestionMemory(encode)
        with self.assertRaises(InterruptedError):
            memory.rank('a', 'b', topic, rows, lambda: len(calls) == 4)
        self.assertEqual([len(batch) for batch in calls[-2:]], [8, 8])
        self.assertTrue(calls[-1][0].endswith('find the keys. locate / 寻找'))
        self.assertFalse(memory._vectors)
        self.assertFalse(memory._activities)

    def test_step_evidence_does_not_guess_from_a_tool_or_ambiguous_phrase(self):
        for first, second in (
                ('chopping carrots', '把萝卜切成片'), ('reading the story', '朗读童话'),
                ('applauding in the front row', '在第一排鼓掌'), ('缝补书包', 'stitching a bag')):
            with self.subTest(first=first, second=second):
                self.assertIsNotNone(recall._single_step(first))
                self.assertEqual(recall._single_step(first), recall._single_step(second))
        for phrase in ('holding a watering can', 'the painting on the wall', 'sewing machine',
                       'on a cutting board', 'a folding chair', 'picking up a bag', 'baking tray',
                       'cutting and stirring', 'not dancing', 'after planting a tree',
                       '从烤箱里拿出来', '两种颜色的剪刀', '在演唱会上', '只看着没拍手',
                       '浇水然后采摘', '读书和写字'):
            with self.subTest(phrase=phrase):
                self.assertIsNone(recall._single_step(phrase))

    def test_explicit_step_can_distinguish_a_leader_but_cannot_promote_a_runner_up(self):
        topic = 'Find the July 6, 2024 photo of Dad watering a rose bush'
        match = question('2024年7月6日爸爸给月季浇水的照片')
        foil = question('2024年7月6日爸爸种下月季的照片', 'other')

        def search(rows, *, whole=.8, action=.8):
            def encode(texts):
                scores = {match.text: whole, foil.text: .79, '给月季浇水': action, '种下月季': .79}
                return [[v, (1. - v * v) ** .5] + [0.] * (DIMENSION - 2)
                        for v in (scores.get(t, 1.) for t in texts)]

            return LocalQuestionMemory(encode).rank('a', 'b', topic, rows, active).select(topic)

        for order in ((match, foil), (foil, match)):
            self.assertEqual(search(order), (match,))
            for tied_or_weaker in (.79, .78):
                self.assertFalse(search(order, whole=tied_or_weaker))
                self.assertFalse(search(order, action=tied_or_weaker))
        self.assertFalse(search((foil,)))
        self.assertEqual(search((match,)), (match,))

    def test_activity_reuse_requires_the_same_question_and_live_scope(self):
        saved = question('Photo of getting a picnic ready on 5 May 2024')
        changed = question('Photo of slicing a melon on 5 May 2024')
        topic = 'Find the photo of preparing the picnic on May 5, 2024'
        encoder = Mock(side_effect=embed)
        memory = LocalQuestionMemory(encoder)
        for owner, library, row, count in (
                ('one', 'alpha', saved, 2), ('one', 'alpha', saved, 1), ('one', 'alpha', changed, 2),
                ('two', 'alpha', changed, 2), ('two', 'beta', changed, 2)):
            with self.subTest(owner=owner, library=library, count=count):
                memory.rank(owner, library, topic, (row,), active)
                self.assertEqual(len(encoder.call_args.args[0]), count)
                self.assertEqual(set(memory._activities), set(memory._vectors))
                self.assertTrue(all(type(k) is bytes and len(k) == 32 for k in memory._activities))
        memory.rank('two', 'beta', topic, (), active)
        self.assertFalse(memory._activities)
        memory.rank('two', 'beta', topic, (changed,), active)
        self.assertEqual(len(encoder.call_args.args[0]), 2)
        memory.clear()
        self.assertFalse(memory._activities)

    def test_no_activity_encoding_when_no_exchange_can_meet_description_floor(self):
        topic = 'Find the photo of preparing a picnic on May 5, 2024'
        row = question('Photo of the lake on 5 May 2024')
        clue = INSTRUCTION + recall._dated_subject(topic)[0]

        def encode(batch):
            return [[0., 1.] + [0.] * (DIMENSION - 2) if text == clue else embed([text])[0]
                    for text in batch]

        encoder = Mock(side_effect=encode)
        memory = LocalQuestionMemory(encoder)
        self.assertFalse(memory.rank('a', 'b', topic, (row,), active).candidates)
        self.assertEqual(encoder.call_count, 2)
        self.assertFalse(memory._activities)

    def test_opposite_actions_can_veto_but_never_promote_a_weaker_chat(self):
        for request, opponent in (
                ('packing the suitcase', 'unpacking that suitcase'),
                ('untying the ribbon on the package', '把礼物的丝带系好'),
                ('catching the baseball', 'throwing the baseball'),
                ('把气球按住', 'picking up the balloon'),
                ('宝宝在地上爬行', 'taking her first steps'),
                ('往水壶里装满水', 'emptying the water bottle')):
            with self.subTest(request=request, opponent=opponent):
                topic = f'Find the photo of {request} on April 15, 2024'
                a = question(f'Photo of {opponent} on 2024-04-15')
                b = question('Photo of the garden on 2024-04-15', 'other')
                memory = LocalQuestionMemory(embed, expand_ambiguous=True)
                for rows in ((a,), (a, b)):
                    result = memory.rank('a', 'b', topic, rows, active)
                    self.assertFalse(result.candidates)
                    self.assertFalse(result.needs_terms)
                    self.assertFalse(result.comparison(topic))

    def test_action_veto_works_in_both_directions_without_matching_inside_words(self):
        for first, second in (('unpacking', 'packing'), ('绑上丝带', '解开丝带'),
                              ('picking up', '按住'), ('接住', 'tossed')):
            with self.subTest(first=first):
                self.assertTrue(recall._opposing_actions(first, second))
                self.assertTrue(recall._opposing_actions(second, first))
                self.assertFalse(recall._opposing_actions(first, first))
                self.assertFalse(recall._opposing_actions(first, first + ' and ' + second))
        self.assertFalse(recall._opposing_actions('throwing the ball', 'catching up with friends'))
        self.assertFalse(recall._opposing_actions('holding a toy', 'lifting a toy'))

    def test_day_activity_does_not_erase_details_or_overrule_a_whole_question(self):
        topic = 'Find the June 4, 2024 photo of taking the cake out of the car.'
        self.assertEqual(recall._activity(topic, recall.question_day(topic)), 'taking the cake out of the car')
        looking = 'Find the picture from June 4, 2024 of us looking through the window at the passing train.'
        self.assertEqual(recall._activity(looking, recall.question_day(looking)),
                         'us looking through the window at the passing train')
        other = question('June 4, 2024 photo of packing the picnic baskets')
        weak = question('June 4, 2024 photo of bringing the cake outside', 'two')
        missing = question('On June 4, 2024 we unpacked the cake')

        def encode(batch):
            return [[0., 1.] + [0.] * (DIMENSION-2) if text in
                    ('packing the picnic baskets', weak.text) else embed([text])[0] for text in batch]

        memory = LocalQuestionMemory(encode)
        for rows in ((other, weak), (weak,), (missing,), (question('June 4, 2024 video of taking the cake out'),),
                     (question('No pictures of the cake on June 4, 2024'),)):
            with self.subTest(rows=len(rows)):
                self.assertFalse(memory.rank('a', 'b', topic, rows, active).candidates)

    def test_exact_day_requires_the_stated_time_of_day_in_the_same_exchange(self):
        for query, good, bad in (
                ('2026年3月4日上午的照片', 'Morning photos on 4 March 2026', 'Afternoon photos on March 4, 2026'),
                ('August 2, 2025 evening video', '2025年8月2日傍晚的视频', '2025年8月2日中午的视频')):
            keep = question(good)
            memory = LocalQuestionMemory(embed)
            rows = (question(bad, 'two'), keep)
            self.assertEqual(memory.rank('a', 'b', query, rows, active).select(query), (keep,))
            self.assertFalse(memory.rank('a', 'b', query, rows[:1], active).candidates)
        different = (question('Morning photos of the canal'),
                     question('May 20, 2024 canal photos', exchange='e2'))
        self.assertFalse(LocalQuestionMemory(embed).rank(
            'a', 'b', 'Morning photos from May 20, 2024', different, active).candidates)
        split_dates = question('May 20, 2024 canal photos and May 21, 2024 morning photos')
        self.assertFalse(LocalQuestionMemory(embed).rank(
            'a', 'b', 'Morning photos from May 20, 2024', (split_dates,), active).candidates)

    def test_date_period_and_medium_are_checked_together_without_losing_extra_conditions(self):
        for query, correct, other in (
                ('找一下2024年5月20日早晨的照片', '2024-05-20 早上拍的相片', '2024-05-20 上午的视频'),
                ('Can you find our midday photos from May 20, 2024?', '2024年5月20日中午的照片',
                 'Noon video on May 20, 2024')):
            with self.subTest(query=query):
                selected = question(correct)
                encoder = Mock(side_effect=embed)
                memory = LocalQuestionMemory(encoder)
                result = memory.rank('a', 'b', query, (question(other, 'other'), selected), active)
                self.assertEqual(result.select(query), (selected,))
                self.assertEqual([call.args[0] for call in encoder.call_args_list],
                                 [(correct,), (INSTRUCTION + query,)])
        # The requested action still requires independent evidence.
        query = 'Morning pictures of playing the guitar on May 20, 2024'
        def different(batch):
            return [[0., 1.] + [0.] * (DIMENSION-2) if 'piano' in t and '2024' not in t
                    else embed([t])[0] for t in batch]
        other = question('Morning pictures of playing the piano on May 20, 2024')
        self.assertFalse(LocalQuestionMemory(different).rank('a', 'b', query, (other,), active).candidates)

    def test_two_activities_without_media_nouns_still_require_a_clear_winner(self):
        topic = 'Find our chat about sending the wedding invitations on 2023-03-15'
        correct = question('March 15, 2023 mailing the wedding invitations')
        other = question('2023年3月15日设计婚礼请柬', 'second')
        def encode(texts):
            return [[0., 1.] + [0.] * (DIMENSION-2) if t == '设计婚礼请柬'
                    else embed([t])[0] for t in texts]
        result = LocalQuestionMemory(encode).rank('a', 'b', topic, (other, correct), active)
        self.assertEqual(result.select(topic), (correct,))
        self.assertFalse(LocalQuestionMemory(embed).rank('a', 'b', topic, (other, correct), active).candidates)

    def test_competing_activity_can_only_break_a_tie_with_full_exchange_support(self):
        topic = 'Find the June 4, 2024 photo of cutting the wedding cake'
        good = question('June 4, 2024 photo of slicing the cake')
        foil = question('June 4, 2024 photo of decorating the cake', 'foil')

        def score(sim):
            return [sim, (1-sim**2)**.5] + [0.] * (DIMENSION-2)

        def compare(whole, support):
            def encode(texts):
                scores = {good.text: whole, foil.text: .75, 'slicing the cake': support,
                          'decorating the cake': .56}
                return [score(scores.get(t, 1.)) for t in texts]
            return LocalQuestionMemory(encode).rank('a', 'b', topic, (foil, good), active).select(topic)

        self.assertEqual(compare(.71, .81), (good,))
        self.assertEqual(compare(.71, .61), ())  # Too close on the action.
        self.assertEqual(compare(.62, .93), ())  # Different whole-question winner.

    def test_shared_scene_needs_agreement_on_the_difference_between_two_events(self):
        topic = 'Find the photo of painting the stage on April 15, 2024'
        clue = INSTRUCTION + recall._dated_subject(topic)[0]
        good = question('Photo of painting the backdrop on April 15, 2024')
        near = question('Photo of removing the backdrop on April 15, 2024', 'other')
        third = question('Photo of making the scenery on April 15, 2024', 'third')

        def pick(rows, *, disagree=False, lead=.75):
            def vec(a, b=0.):
                return [a, b, max(0., 1 - a*a - b*b)**.5] + [0.] * (DIMENSION - 3)

            def encode(texts):
                scores = {good.text: vec(lead), near.text: vec(.73), third.text: vec(.72),
                          'painting the backdrop': vec(.64, (1-.64**2)**.5),
                          'removing the backdrop': vec(.60, .60), 'making the scenery': vec(.55)}
                if disagree:
                    scores[clue] = vec(.9)
                return [scores.get(t, vec(1.)) for t in texts]

            return LocalQuestionMemory(encode).rank('a', 'b', topic, rows, active).select(topic)

        for rows in ((good, near), (near, good)):
            self.assertEqual(pick(rows), (good,))
            self.assertFalse(pick(rows, disagree=True))
            self.assertFalse(pick(rows, lead=.73))  # A recency tie is not evidence.
            self.assertFalse(pick(rows, lead=.71))
        self.assertFalse(pick((good, near, third)))

    def test_small_differences_cannot_be_amplified_into_a_decision(self):
        query = (1., 0.)
        similar = (.01, (1 - .01**2)**.5)
        almost_identical = (-.01, similar[1])
        self.assertFalse(recall._distinct_activity(query, query, similar, almost_identical))
        self.assertFalse(recall._distinct_activity(query, query, similar, similar))

    def test_short_same_day_paraphrase_needs_agreeing_leads_or_direct_evidence(self):
        query = '找2025年3月4日把风筝放上天的照片'
        target = question('2025年3月4日让纸鸢飞起来的那张图')
        other = question('2025年3月4日做风筝的照片', 'other')

        def select(support, *rows):
            def encode(texts):
                scores = {target.text: .78, other.text: .63, '让纸鸢飞起来': support, '做风筝': .41}
                return [[s, (1-s**2)**.5] + [0.] * (DIMENSION-2) for s in
                        (scores.get(t, 1.) for t in texts)]
            return LocalQuestionMemory(encode).rank('a', 'b', query, rows, active).select(query)

        self.assertEqual(select(.51, target, other), (target,))
        self.assertEqual(select(.51, target), ())
        self.assertEqual(select(.55, target), (target,))
        self.assertEqual(select(.45, target, other), ())

    def test_activity_ties_are_not_truncated_or_resolved_by_recency(self):
        topic = 'Find the 2023-01-10 photo of feeding the birds in the garden'
        rows = tuple(question(f'Photo of feeding the birds on 10 January 2023 in garden {i}', str(i))
                     for i in range(8))
        for size in (2, 4, 8):
            encoder = Mock(side_effect=embed)
            memory = LocalQuestionMemory(encoder, expand_ambiguous=True)
            result = memory.rank('one', 'lib', topic, rows[:size], active)
            self.assertEqual(result.candidates, ())
            self.assertFalse(result.needs_terms)
            self.assertEqual(encoder.call_count, 2 if size == 8 else 3)
            self.assertTrue(all(len(call.args[0]) <= 8 for call in encoder.call_args_list))

    def test_activity_cancellation_and_invalid_output_do_not_publish_partial_vectors(self):
        topic = 'Find the January 2, 2024 video of playing the piano'
        row = question('Piano playing video on January 2, 2024')
        for cancel in (True, False):
            stop = threading.Event()

            def encode(texts, *, cancelled):
                if texts[0] == INSTRUCTION + 'playing the piano':
                    if not cancel:
                        return []
                    stop.set()
                return embed(texts)

            memory = LocalQuestionMemory(encode, cancellable=True)
            with self.assertRaises(InterruptedError if cancel else ValueError):
                memory.rank('a', 'b', topic, (row,), stop.is_set)
            self.assertFalse(memory._vectors)
            self.assertFalse(memory._activities)

    def test_late_cancel_evicts_removed_activity_without_keeping_new_one(self):
        topic = 'Find the January 2, 2024 video of playing the piano'
        saved = question('Piano playing video on January 2, 2024')
        other = question('January 2, 2024 video of practising scales', 'two')
        memory = LocalQuestionMemory(embed)
        memory.rank('one', 'lib', topic, (saved,), active)
        self.assertTrue(memory._activities)
        stop = threading.Event()

        def stop_after_scoring(*args):
            stop.set()
            return False

        with patch.object(recall, '_opposing_actions', side_effect=stop_after_scoring):
            with self.assertRaises(InterruptedError):
                memory.rank('one', 'lib', topic, (other,), stop.is_set)
        self.assertFalse(memory._activities)
        self.assertFalse(memory._vectors)
        self.assertEqual(memory.rank('one', 'lib', topic, (other,), active).select(topic), (other,))

    def test_malformed_and_cancelled_batches_never_publish(self):
        for result in (None, [], [[]], [[1.]], [[True]*DIMENSION], [[0]*DIMENSION],
                       [[float('inf')]*DIMENSION], [[float('nan')]*DIMENSION]):
            memory = LocalQuestionMemory(lambda _: result)
            with self.assertRaises(ValueError):
                memory.rank('a', 'b', 'vows', (question('wedding'),), active)
            self.assertEqual(memory._vectors, {})
        for abort_at in range(1, 5):
            calls = iter(n == abort_at for n in range(1, 5))
            memory = LocalQuestionMemory(embed)
            with self.assertRaises(InterruptedError):
                memory.rank('a', 'b', 'vows', (question('wedding'),), lambda: next(calls))
            self.assertEqual(memory._vectors, {})

    def test_late_stop_does_not_publish_an_unfinished_window(self):
        for step in ('normalizing_topic', 'scoring'):
            with self.subTest(step=step):
                memory = LocalQuestionMemory(embed)
                old = question('previously indexed')
                memory.rank('a', 'b', 'seed', (old,), active)
                original = memory._vectors.copy()
                stop = threading.Event()
                rows = (old, question('fresh', 'other'))
                calls = 0
                hook = '_unit' if step == 'normalizing_topic' else '_consistent_rows'
                original_fn = getattr(recall, hook)

                def interrupt(*args, **kwargs):
                    nonlocal calls
                    result = original_fn(*args, **kwargs)
                    calls += 1
                    if step == 'scoring' or calls == 2:
                        stop.set()
                    return result

                with patch.object(recall, hook, interrupt), self.assertRaises(InterruptedError):
                    memory.rank('a', 'b', 'again', rows, stop.is_set)
                self.assertTrue(stop.is_set())
                self.assertEqual(memory._vectors, original)
                memory.rank('a', 'b', 'retry', rows, active)
                self.assertEqual(len(memory._vectors), 2)

    def test_overlapping_encoder_or_unbounded_input_refused(self):
        memory = LocalQuestionMemory(embed)
        for rows in ([question('text')], (question('x'),)*97,
                     (question('界'*341),)*9, (question('a'*1025),)):
            with self.assertRaises(ValueError):
                memory.rank('a', 'b', 'vows', rows, active)
        with memory._lock, self.assertRaises(RuntimeError):
            memory.rank('a', 'b', 'vows', (question('wedding'),), active)


class ModelLifecycleTests(TestCase):
    def test_encoder_stop_is_scoped_to_one_batch_and_late_vectors_are_discarded(self):
        pair = LocalQuestionModels(agent_file='agent.gguf', embedding_file='vector.gguf')
        pair._open, pair._close = Mock(), Mock()
        stopping = threading.Event()
        checks = []

        def decode(texts):
            checks.append(pair._stop_embedding(None))
            if len(checks) == 1:
                stopping.set()
                checks.append(pair._stop_embedding(None))
                stopping.clear()  # A cancellation observed by native code stays latched.
                checks.append(pair._stop_embedding(None))
            return embed(texts)

        pair._encode = decode
        with pair:
            rows = (question('family vacation'),)
            with self.assertRaises(InterruptedError):
                pair.memory.rank('one', 'a', 'summer holiday', rows, stopping.is_set)
            self.assertEqual(checks, [False, True, True])
            self.assertFalse(pair.memory._vectors)
            self.assertIsNone(pair._cancelled)
            self.assertFalse(pair._stop_embedding(None))
            result = pair.memory.rank('two', 'b', 'trip', rows, active)
            self.assertEqual(result.select('trip'), rows)
            self.assertEqual(checks[3:], [False, False])
            self.assertIsNone(pair._cancelled)
        self.assertFalse(pair.memory._vectors)

    def test_stop_callback_never_raises_across_the_native_boundary(self):
        pair = LocalQuestionModels(agent_file='agent.gguf', embedding_file='vector.gguf')
        pair._open, pair._close = Mock(), Mock()
        def fail_in_native(texts):
            self.assertTrue(pair._stop_embedding(None))
            raise RuntimeError('llama_decode returned 2')
        pair._encode = fail_in_native
        cancel = Mock(side_effect=[False, RuntimeError('closed')])
        with pair:
            with self.assertRaises(InterruptedError):
                pair.encode(('new topic',), cancelled=cancel)
            self.assertIsNone(pair._cancelled)
            self.assertFalse(pair._stop_embedding(None))
            with self.assertRaises(ValueError):
                pair.encode(('new topic',), cancelled=True)
            pair._encode = Mock(side_effect=RuntimeError('encoder failure'))
            with self.assertRaisesRegex(RuntimeError, 'encoder failure'):
                pair.encode(('hello',), cancelled=active)
            pair._encode.assert_called_once()
            with self.assertRaises(InterruptedError):
                pair.encode(('later',), cancelled=lambda: True)
            pair._encode.assert_called_once()
            self.assertIsNone(pair._cancelled)

    def test_reopen_cannot_replace_models_during_shutdown_or_cache_cleanup(self):
        for step in ('native_close', 'clear_history'):
            with self.subTest(step=step):
                pair = LocalQuestionModels(agent_file='agent.gguf', embedding_file='vector.gguf')
                started, resume = threading.Event(), threading.Event()
                pair._open = Mock()
                pair._encode = Mock(side_effect=embed)
                pair._close = Mock()
                clear = pair.memory.clear

                def pause():
                    started.set()
                    self.assertTrue(resume.wait(5))
                    if step == 'clear_history':
                        clear()

                if step == 'native_close':
                    pair._close = Mock(side_effect=pause)
                else:
                    pair.memory.clear = pause
                with ThreadPoolExecutor(max_workers=1) as runner:
                    pair.__enter__()
                    pair.memory.rank('one', 'a', 'winter', (question('ski'),), active)
                    closing = runner.submit(pair.__exit__, None, None, None)
                    try:
                        self.assertTrue(started.wait(5))
                        with self.assertRaises(RuntimeError):
                            pair.encode(('another topic',))
                        with self.assertRaises(RuntimeError):
                            pair.__enter__()
                        self.assertEqual(pair._open.call_count, 1)
                    finally:
                        resume.set()
                        closing.result(timeout=5)
                        if pair._executor is not None:
                            pair.__exit__(None, None, None)
                self.assertFalse(pair.memory._vectors)
                with pair:
                    self.assertEqual(pair._open.call_count, 2)
                self.assertEqual(pair._close.call_count, 2)

    def test_model_lifetime_and_failed_startup_do_not_need_real_weights(self):
        pair = LocalQuestionModels(agent_file='agent.gguf', embedding_file='vector.gguf')
        self.assertFalse(pair.memory.expand_ambiguous)
        with self.assertRaises(RuntimeError):
            pair.encode(('hello',))
        pair._open = Mock(side_effect=ValueError('invalid pin'))
        pair._close = Mock()
        with self.assertRaises(ValueError):
            with pair:
                self.fail('startup must refuse')
        pair._close.assert_called_once()
        self.assertIsNone(pair._executor)
        pair._open = Mock()
        pair._encode = Mock(side_effect=embed)
        with pair:
            with self.assertRaises(RuntimeError):
                pair.__enter__()
            pair.memory.rank('one', 'a', 'winter', (question('ski'),), active)
            self.assertEqual(len(pair.memory._vectors), 1)
            with self.assertRaises(ValueError):
                pair.encode(('hello',)*9)
        self.assertEqual(pair.memory._vectors, {})
        self.assertIsNone(pair._executor)
        pair._open.assert_called_once()
        self.assertEqual(pair._close.call_count, 2)
