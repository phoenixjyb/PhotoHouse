"""Synthetic security checks for the private assistant workspace store."""
from pathlib import Path
from contextlib import closing
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
import uuid
from datetime import datetime, timedelta
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from app.access.assistant_workspace_store import (  # noqa: E402
    RETENTION_SECONDS,
    AssistantWorkspaceStore,
    WorkspaceStoreConflict,
    WorkspaceStoreMissing,
    WorkspaceStoreUnavailable,
    initialize,
)
from app.access import assistant_workspace_store as workspace_store_module  # noqa: E402


def new_id():
    return str(uuid.uuid4())


def card_ref():
    return dict(type='media', id='103', revision='a' * 64, fingerprint='b' * 64)


class AssistantWorkspaceStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        # macOS may expose its temporary directory through a /var symlink;
        # the store intentionally rejects symlinked parent paths.
        self.path = Path(self.temp.name).resolve() / 'private-assistant.sqlite'
        self.now = [1_800_000_000]
        self.store = initialize(self.path, clock=lambda: self.now[0])

    def append(self, account, library, thread, request, revision, **changes):
        args = dict(input_text='Find the park photos', reply='I found two photos.',
                    cards=[card_ref()], receipts=[])
        args.update(changes)
        return self.store.append_exchange(account, library, thread, request,
                                          revision, **args)

    def test_exclusive_initialization_private_sqlite_and_absent_open(self):
        if os.name != 'nt':
            self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        with closing(sqlite3.connect(self.path)) as db, db:
            self.assertEqual(db.execute('PRAGMA application_id').fetchone()[0], 1346914882)
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 2)
            self.assertEqual(db.execute('PRAGMA journal_mode').fetchone()[0], 'delete')
        with self.store.connection() as db:
            self.assertEqual(db.execute('PRAGMA secure_delete').fetchone()[0], 1)
        with self.assertRaises(WorkspaceStoreUnavailable):
            initialize(self.path, clock=lambda: self.now[0])
        absent = Path(self.temp.name) / 'not-created.sqlite'
        with self.assertRaises(WorkspaceStoreUnavailable):
            AssistantWorkspaceStore(absent)
        self.assertFalse(absent.exists())

    def test_initialization_closes_every_connection_before_returning(self):
        opened = []
        original_connect = sqlite3.connect

        def tracked_connect(*args, **kwargs):
            connection = original_connect(*args, **kwargs)
            opened.append(connection)
            return connection

        path = self.path.with_name('closed-initializer.sqlite')
        with patch.object(workspace_store_module.sqlite3, 'connect', tracked_connect):
            initialize(path, clock=lambda: self.now[0])
        self.assertTrue(opened)
        for connection in opened:
            with self.assertRaises(sqlite3.ProgrammingError):
                connection.execute('SELECT 1')
        path.unlink()

    def test_threads_are_private_to_exact_account_and_library(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        self.append('member-a', 'family-a', thread, new_id(), 0)

        self.assertEqual(len(self.store.list_threads('member-a', 'family-a')), 1)
        self.assertEqual(self.store.list_threads('member-b', 'family-a'), [])
        self.assertEqual(self.store.list_threads('member-a', 'family-b'), [])
        for account, library in (('member-b', 'family-a'), ('member-a', 'family-b')):
            with self.assertRaises(WorkspaceStoreMissing):
                self.store.get_thread(account, library, thread)
            with self.assertRaises(WorkspaceStoreMissing):
                self.store.delete_thread(account, library, thread, 1)
        detail = self.store.get_thread('member-a', 'family-a', thread)
        self.assertEqual(detail['exchanges'][0]['input_text'], 'Find the park photos')
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.delete_thread('member-a', 'family-a', thread, 0)
        self.assertTrue(self.store.delete_thread('member-a', 'family-a', thread, 1)['deleted'])
        with self.assertRaises(WorkspaceStoreMissing):
            self.store.get_thread('member-a', 'family-a', thread)

    def test_revision_conflict_and_exact_idempotent_retry(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        request = new_id()
        first = self.append('member-a', 'family-a', thread, request, 0)
        retry = self.append('member-a', 'family-a', thread, request, 0)
        self.assertFalse(first['replayed'])
        self.assertTrue(retry['replayed'])
        self.assertEqual(first['exchange'], retry['exchange'])
        self.assertEqual(first['revision'], 1)

        with self.assertRaises(WorkspaceStoreConflict):
            self.append('member-a', 'family-a', thread, request, 0,
                        reply='Changed payload')
        with self.assertRaises(WorkspaceStoreConflict):
            self.append('member-a', 'family-a', thread, request, 1)
        with self.assertRaises(WorkspaceStoreConflict):
            self.append('member-a', 'family-a', thread, new_id(), 0)
        self.assertEqual(len(self.store.get_thread('member-a', 'family-a', thread)['exchanges']), 1)

    def test_expected_revisions_reject_bool_negative_and_sqlite_overflow(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        invalid = (True, -1, 1 << 63, 1 << 100)
        for revision in invalid:
            with self.subTest(operation='append', revision=revision):
                with self.assertRaises(ValueError):
                    self.append('member-a', 'family-a', thread, new_id(), revision)
            with self.subTest(operation='delete', revision=revision):
                with self.assertRaises(ValueError):
                    self.store.delete_thread('member-a', 'family-a', thread, revision)
            with self.subTest(operation='preference update', revision=revision):
                with self.assertRaises(ValueError):
                    self.store.update_preferences('member-a', revision, {'locale': 'en'})
            with self.subTest(operation='preference reset', revision=revision):
                with self.assertRaises(ValueError):
                    self.store.reset_preferences('member-a', revision)

    def test_payload_accepts_only_bounded_text_typed_refs_and_receipt_ids(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        opaque_ids = ('103', new_id(), 'chapter_02-v1.3')
        accepted = self.append('member-a', 'family-a', thread, new_id(), 0,
                               cards=[dict(card_ref(), id=ident) for ident in opaque_ids])
        self.assertEqual([item['id'] for item in accepted['exchange']['cards']],
                         list(opaque_ids))
        invalid_cards = [
            [dict(card_ref(), audio='data:audio/wav;base64,secret')],
            [dict(card_ref(), url='https://example.invalid/private')],
            [dict(type='provider_object', id='1', revision='a' * 64, fingerprint='b' * 64)],
        ]
        for cards in invalid_cards:
            with self.assertRaises(ValueError):
                self.append('member-a', 'family-a', thread, new_id(), 1, cards=cards)
        unsafe_ids = (
            'https://user:pass@example.invalid/media/103?token=secret',
            '/private/media/103',
            'media?id=103',
            'user:pass@example.invalid',
            '.', '..', '相册-103', 'x' * 129,
        )
        for ident in unsafe_ids:
            with self.subTest(card_id=ident):
                with self.assertRaises(ValueError):
                    self.append('member-a', 'family-a', thread, new_id(), 1,
                                cards=[dict(card_ref(), id=ident)])
        with self.assertRaises(TypeError):
            self.store.append_exchange('member-a', 'family-a', thread, new_id(), 1,
                                       input_text='x', reply='y', cards=[], receipts=[],
                                       audio=b'raw audio')
        with self.assertRaises(ValueError):
            self.append('member-a', 'family-a', thread, new_id(), 1,
                        input_text='汉' * 342)
        with self.assertRaises(ValueError):
            self.append('member-a', 'family-a', thread, 'not-a-v4-id', 1)
        with self.assertRaises(ValueError):
            self.append('member-a', 'family-a', thread, new_id(), 1,
                        receipts=['not-a-v4-id'])

    def test_turn_expiry_is_fixed_per_exchange_and_preferences_remain(self):
        prefs = self.store.update_preferences('member-a', 0,
                                              {'locale': 'zh', 'voice_pace': 'slow'})
        self.assertEqual(prefs['revision'], 1)
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        first_request = new_id()
        first = self.append('member-a', 'family-a', thread, first_request, 0)
        with closing(sqlite3.connect(self.path)) as db, db:
            first_created, first_expires = db.execute(
                'SELECT created_at,expires_at FROM exchanges WHERE request_id=?',
                (first_request,)).fetchone()
        self.assertEqual(first_expires, first_created + RETENTION_SECONDS)
        self.now[0] += 29 * 86400
        second = self.append('member-a', 'family-a', thread, new_id(), 1,
                             input_text='Only videos', reply='One video.')
        self.now[0] += 2 * 86400
        history = self.store.get_thread('member-a', 'family-a', thread)
        self.assertEqual([item['revision'] for item in history['exchanges']], [2])
        self.assertEqual(self.store.get_preferences('member-a'), prefs)
        second_created = datetime.fromisoformat(
            second['exchange']['created_at'].replace('Z', '+00:00'))
        second_expiry = (second_created + timedelta(seconds=RETENTION_SECONDS)).isoformat()
        self.assertEqual(second['exchange']['expires_at'],
                         second_expiry.replace('+00:00', 'Z'))
        self.assertEqual(self.store.prune(), dict(exchanges=1, threads=0))

    def test_preferences_are_strict_account_owned_revisioned_and_resettable(self):
        self.assertEqual(self.store.get_preferences('member-a'),
                         dict(locale=None, reply_length=None, voice_pace=None, revision=0))
        updated = self.store.update_preferences('member-a', 0,
                                                {'locale': 'en', 'reply_length': 'brief'})
        self.assertEqual(updated, dict(locale='en', reply_length='brief',
                                       voice_pace=None, revision=1))
        self.assertEqual(self.store.get_preferences('member-b')['revision'], 0)
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.update_preferences('member-a', 0, {'locale': 'zh'})
        for bad in ({'voice': 'warm'}, {'locale': 'fr'}, {'reply_length': 'long'},
                    {'voice_pace': 'fast'}, {'locale': True}, {'remembered_fact': 'x'}):
            with self.assertRaises(ValueError):
                self.store.update_preferences('member-a', 1, bad)
        cleared = self.store.reset_preferences('member-a', 1)
        self.assertEqual(cleared, dict(locale=None, reply_length=None,
                                      voice_pace=None, revision=2))
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.reset_preferences('member-a', 1)
        self.assertEqual(self.store.get_preferences('member-a'), cleared)

    def test_open_refuses_an_existing_schema_mismatch(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('ALTER TABLE threads ADD COLUMN unexpected TEXT')
        with self.assertRaises(WorkspaceStoreUnavailable):
            AssistantWorkspaceStore(self.path)

    def test_fixed_thread_expiry_and_explicit_prune(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        self.append('member-a', 'family-a', thread, new_id(), 0)
        self.now[0] += RETENTION_SECONDS + 1
        self.assertEqual(self.store.list_threads('member-a', 'family-a'), [])
        self.assertEqual(self.store.prune(), dict(exchanges=1, threads=1))

    def test_opt_in_labels_are_ephemeral_first_live_questions(self):
        empty = self.store.create_thread('member-a', 'family-a')['thread_id']
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        first = '  <b>  ' + ('界' * 70) + '  </b>  '
        self.append('member-a', 'family-a', thread, new_id(), 0, input_text=first)
        empty_label = next(item['label'] for item in
                           self.store.list_threads('member-a', 'family-a', include_labels=True)
                           if item['thread_id'] == empty)
        self.assertIsNone(empty_label)
        self.now[0] += 29 * 86400
        self.append('member-a', 'family-a', thread, new_id(), 1,
                    input_text='  Second\n   question\tfrom family  ')
        self.now[0] += 2 * 86400

        legacy = {item['thread_id']: item for item in self.store.list_threads('member-a', 'family-a')}
        self.assertNotIn('label', legacy[thread])
        self.assertNotIn(empty, legacy)  # its thread retention elapsed
        labeled = {item['thread_id']: item for item in
                   self.store.list_threads('member-a', 'family-a', include_labels=True)}
        self.assertEqual(labeled[thread]['label'], 'Second question from family')
        self.assertLessEqual(len(labeled[thread]['label']), 64)

        fresh = self.store.create_thread('member-a', 'family-a')['thread_id']
        long_question = '  <b>  ' + ('界' * 70) + '  </b>  '
        self.append('member-a', 'family-a', fresh, new_id(), 0, input_text=long_question)
        label = next(item['label'] for item in
                     self.store.list_threads('member-a', 'family-a', include_labels=True)
                     if item['thread_id'] == fresh)
        self.assertEqual(label, ('<b> ' + '界' * 59) + '…')
        self.assertEqual(len(label), 64)

    def test_conversation_pages_use_update_time_and_tie_breaker_with_owner_scope(self):
        original_time = self.now[0]
        old = self.store.create_thread('member-a', 'family-a')['thread_id']
        self.now[0] += 4
        tie = sorted(self.store.create_thread('member-a', 'family-a')['thread_id']
                     for _ in range(3))
        self.store.create_thread('member-b', 'family-a')
        self.store.create_thread('member-a', 'family-b')
        self.now[0] += 4
        new = self.store.create_thread('member-a', 'family-a')['thread_id']
        first = self.store.list_threads('member-a', 'family-a', limit=2)
        self.assertEqual([t['thread_id'] for t in first], [new, tie[0]])
        second = self.store.list_threads('member-a', 'family-a', limit=2,
                                      before=(original_time+4, tie[0]), include_labels=True)
        self.assertEqual([t['thread_id'] for t in second], tie[1:])
        self.assertTrue(all('label' in row for row in second))
        third = self.store.list_threads('member-a', 'family-a', limit=2,
                                     before=(original_time+4, tie[-1]))
        self.assertEqual([t['thread_id'] for t in third], [old])
        # Continued lists exclude expired conversations.
        self.now[0] = original_time + RETENTION_SECONDS + 1
        self.assertEqual(self.store.list_threads('member-a', 'family-a',
            before=(original_time+4, tie[-1])), [])

    def test_thread_question_search_reads_only_live_committed_questions_in_scope(self):
        account, library = 'member-a', 'family-a'

        def create(owner=account, scope=library, *, question='初始问题', reply='回复'):
            thread = self.store.create_thread(owner, scope)['thread_id']
            self.append(owner, scope, thread, new_id(), 0, input_text=question, reply=reply)
            return thread

        target = create(question='早已过期的 中秋\u3000相册%_')
        old_thread = create(question='过期对话的 中秋 相册%_')
        self.now[0] += RETENTION_SECONDS - 10
        self.append(account, library, target, new_id(), 1, input_text='依然保留的无关问题')
        self.now[0] += 10

        def search(query):
            return self.store.list_threads(account, library, include_labels=True, question_query=query)

        with self.store.connection() as db:
            # Search must enforce expiry even before the rows have been pruned.
            self.assertEqual(db.execute('SELECT count(*) FROM exchanges WHERE thread_id IN (?,?)',
                                        (target, old_thread)).fetchone()[0], 3)
        self.assertEqual(search('中秋 相册%_'), [])

        create('member-b', question='另一账号的 中秋 相册%_')
        create(scope='family-b', question='另一图库的 中秋 相册%_')
        create(reply='只有回复含有 中秋 相册%_')
        create(question='中秋 相册ab')
        deleted = create(question='已删除的 中秋 相册%_')
        self.store.delete_thread(account, library, deleted, 1)
        failed = self.store.begin_turn(account, library, target, new_id(), 2, '失败问题的 中秋 相册%_')
        self.store.fail_turn(account, library, target, failed['request_id'], failed['lease_id'], 'request_cancelled')
        pending = self.store.begin_turn(account, library, target, new_id(), 2, '待处理的 中秋\n相册%_')
        self.assertEqual(search('中秋 相册%_'), [])

        result = dict(version=1, kind='clarification', reply='Synthetic reply', context=None,
                      filters=None, total=0, has_more=False, effect=None)
        self.store.complete_turn(account, library, target, pending['request_id'], pending['lease_id'], result)
        hits = search(' 中秋\t 相册%_ ')
        self.assertEqual([(item['thread_id'], item['label'], item['exchange_count']) for item in hits],
                         [(target, '待处理的 中秋 相册%_', 2)])

    def test_related_threads_require_every_concept_in_one_current_private_question(self):
        account, library = 'member-a', 'family-a'

        def seed(*questions, owner=account, scope=library):
            thread = self.store.create_thread(owner, scope)['thread_id']
            for rev, question in enumerate(questions):
                self.append(owner, scope, thread, new_id(), rev, input_text=question, reply='海边度假')
            return thread

        def find(topic='seaside break'):
            return self.store.list_threads(account, library, limit=3, include_labels=True,
                question_query=topic, recall={'concepts': [['seaside', '海边'], ['break', 'holiday', '度假']]})

        expired = seed('海边度假')
        self.assertTrue(self.store.has_questions(account, library))
        self.now[0] += RETENTION_SECONDS
        seed('海边度假', owner='member-b')
        seed('海边度假', scope='family-b')
        self.assertFalse(self.store.has_questions(account, library))
        seed('海边', '度假')
        seed('The new seasideboat during the holiday')
        deleted = seed('海边度假')
        self.store.delete_thread(account, library, deleted, 1)
        self.assertEqual(find(), [])
        target = seed('first', '我们的海边度假', '一' * 130 + '2024年在海边度假', 'ignored')
        matches = find('our seaside break in 2024')
        self.assertEqual([row['thread_id'] for row in matches], [target])
        self.assertIn('2024年在海边度假', matches[0]['label'])
        self.assertLessEqual(len(matches[0]['label']), 64)
        self.assertEqual(find('seaside break 2023'), [])
        for _ in range(4):
            self.now[0] += 1
            seed('Seaside HOLIDAY')
        self.assertEqual([row['label'] for row in find()], ['Seaside HOLIDAY'] * 3)
        self.assertNotIn(expired, [row['thread_id'] for row in find()])

    def test_question_snapshot_and_resolution_are_owned_and_current(self):
        from dataclasses import replace
        args = 'member-a', 'family-a'
        for scope in (('member-b', 'family-a'), ('member-a', 'family-b'), args):
            thread = self.store.create_thread(*scope)['thread_id']
            self.append(*scope, thread, new_id(), 0, input_text='question', reply='private answer')
        self.append(*args, thread, new_id(), 1, input_text='later')
        self.store.begin_turn(*args, thread, new_id(), 2, 'pending')
        recent = self.store.recent_questions(*args)
        self.assertEqual([q.text for q in recent], ['later', 'question'])
        self.assertEqual({q.thread_id for q in recent}, {thread})
        self.assertNotIn('question', repr(recent))
        self.assertEqual(self.store.resolve_questions(*args, recent[:1])[0]['label'], 'later')
        for owner, library in (('member-b', 'family-a'), ('member-a', 'family-b')):
            self.assertEqual(self.store.resolve_questions(owner, library, recent[:1]), [])
        with self.assertRaises(ValueError):
            self.store.resolve_questions(*args, recent)  # two hits in one thread
        self.assertEqual([q.thread_revision for q in recent], [2, 2])
        for changed in (dict(text='forged'), dict(exchange_id=new_id()), dict(expires_at=self.now[0]),
                        dict(thread_revision=1)):
            self.assertEqual(self.store.resolve_questions(*args, (replace(recent[0], **changed),)), [])
        self.now[0] += RETENTION_SECONDS
        self.assertEqual(self.store.recent_questions(*args), ())
        self.assertEqual(self.store.resolve_questions(*args, recent[:1]), [])

    def test_matching_date_at_the_end_keeps_different_actions_and_no_other_turns(self):
        args = 'member-a', 'family-a'
        date = '2025年1月12日'
        common = '我们在' + '很长的街道旁边' * 10 + '拍的照片，' + date
        actions = ('骑自行车', '放风筝', '堆雪人')
        expected = {}
        for action in actions:
            thread = self.store.create_thread(*args)['thread_id']
            self.append(*args, thread, new_id(), 0, input_text=action + common)
            expected[thread] = action
        recent = self.store.recent_questions(*args)
        rows = self.store.resolve_questions(*args, recent, excerpt_terms=dict.fromkeys(expected, date))
        self.assertEqual(len(rows), 3)
        for item in rows:
            label = item['label']
            self.assertLessEqual(len(label), 64)
            self.assertIn(date, label)
            self.assertIn(expected[item['thread_id']], label)
            self.assertFalse(any(a in label for a in actions if a != expected[item['thread_id']]))

    def test_question_window_omits_whole_turns_beyond_the_byte_limit(self):
        args = 'member-a', 'family-a'
        thread = self.store.create_thread(*args)['thread_id']
        for i in range(10):
            self.append(*args, thread, new_id(), i, input_text='界' * 341 + str(i))
        self.assertEqual([q.text[-1] for q in self.store.recent_questions(*args)], list('98765432'))

    def test_recall_show_as_a_verb_does_not_mean_a_performance(self):
        match = workspace_store_module._recall_matcher('钢琴演出', {
            'concepts': [['钢琴', 'piano'], ['演出', 'show', 'performance']]})
        self.assertIsNone(match('Show me the piano in the shop'))
        self.assertIsNone(match('Can you please show us our piano'))
        self.assertIsNotNone(match('Show me the school piano show'))
        self.assertIsNotNone(match('Piano performance from spring'))

    def test_related_lookup_never_uses_empty_or_generic_terms_as_wildcards(self):
        args = 'member-a', 'family-a'
        thread = self.store.create_thread(*args)['thread_id']
        self.append(*args, thread, new_id(), 0, input_text="Photos of the party at our cafe\u0301")

        def find(groups, limit=3, topic='coffee shop'):
            return self.store.list_threads(*args, limit=limit, include_labels=True,
                question_query=topic, recall={'concepts': groups})

        for terms in ([], [['art']], [['photos', '照片']], [['photos', 'art']]):
            self.assertEqual(find(terms, topic='photos of art'), [])
        self.assertEqual(find([['party']]), [])  # well-formed, unrelated model output
        self.assertEqual(find([['coffee shop', 'Café']])[0]['thread_id'], thread)
        self.assertEqual(find([['咖啡馆', 'Café']], topic='咖啡馆的照片')[0]['thread_id'], thread)
        self.append(*args, thread, new_id(), 1, input_text='Party ' + 'x' * 96 + ' the Art exhibition')
        self.assertIn('Art exhibition', find([['art']], topic='art')[0]['label'])
        with self.assertRaises(ValueError):
            find([['Café']], limit=4)
        with self.assertRaises(ValueError):
            find([['%%']])
        self.append(*args, thread, new_id(), 2, input_text='教室里的录像')
        self.assertEqual(find([['录像', '录像带', 'video']], topic='婚礼上的录像'), [])

    def test_day_choices_show_actions_even_when_different_requests_hide_them(self):
        day = 'June 15, 2024'
        rows = [
            f'Where is the {day} video of us out at the lake with the grandchildren raising the sail?',
            f'Can you show the {day} video of us at the lake with the grandchildren mending the oar?',
            f'{day} picnic at the dock',
        ]
        excerpts = {str(i): (text, day.casefold()) for i, text in enumerate(rows)}
        items = [dict(thread_id=k, label=self.store._display_match(*v)) for k, v in excerpts.items()]
        self.assertNotIn('raising', items[0]['label'])
        self.assertNotIn('mending', items[1]['label'])
        self.store._distinguish_day_labels(items, excerpts)
        for item, action in zip(items, ('raising the sail', 'mending the oar', 'picnic')):
            label = item['label']
            self.assertLessEqual(len(label), 64)
            self.assertIn(day, label)
            self.assertIn(action, label)
            text = excerpts[item['thread_id']][0]
            for segment in label.split('…'):
                self.assertIn(segment.strip(), text.split(day)[-1] if day not in segment else text)
        self.assertEqual(items[2]['label'], rows[2])

    def test_day_choices_do_not_replace_different_openings_with_the_same_ending(self):
        shared = ' on 2024-06-15 during our holidays by the sea with all the grandchildren and neighbours'
        excerpts = {k: (k + shared, '2024-06-15') for k in ('Sailing', 'Fishing')}
        items = [dict(thread_id=k, label=self.store._display_match(*v)) for k, v in excerpts.items()]
        before = [item.copy() for item in items]
        self.store._distinguish_day_labels(items, excerpts)
        self.assertEqual(items, before)

    def test_day_choices_keep_distinct_chinese_endings_and_the_exact_date(self):
        day = '2024年六月十五日'
        long = '上次全家出门郊游时在湖边野餐那天大家玩得很开心，' * 3
        excerpts = {k: (lead + day + long + k, day)
                    for lead, k in (('帮我找', '升起船帆'), ('我想看', '修理船桨'))}
        items = [dict(thread_id=k, label=self.store._display_match(*v)) for k, v in excerpts.items()]
        self.store._distinguish_day_labels(items, excerpts)
        for item in items:
            self.assertIn(day, item['label'])
            self.assertTrue(item['label'].endswith(item['thread_id']))
            self.assertLessEqual(len(item['label']), 64)

    def test_thread_question_snippet_is_bounded_and_centered_on_a_literal_late_match(self):
        account, library = 'member-a', 'family-a'
        thread = self.store.create_thread(account, library)['thread_id']
        self.append(account, library, thread, new_id(), 0, input_text='First question')
        self.append(account, library, thread, new_id(), 1, input_text='Earlier STRASSE %_ match')
        self.append(account, library, thread, new_id(), 2, input_text='x' * 120 +
                    ' \u202eLatest Straße\t\u3000%_ at the end?' + '字' * 60)
        for revision in range(3, 24):
            self.append(account, library, thread, new_id(), revision,
                        input_text=f'More recent unrelated question {revision}')

        hit, = self.store.list_threads(account, library, include_labels=True, question_query='STRASSE %_')
        self.assertEqual(hit['thread_id'], thread)
        self.assertIn('Latest Straße %_', hit['label'])
        self.assertNotIn('\u202e', hit['label'])
        self.assertTrue(hit['label'].startswith('…') and hit['label'].endswith('…'))
        self.assertLessEqual(len(hit['label']), 64)
        self.assertEqual(self.store.list_threads(account, library, include_labels=True,
                                               label_query='STRASSE %_'), [])
        legacy, = self.store.list_threads(account, library, include_labels=True)
        self.assertEqual(legacy['label'], 'First question')

    def test_history_pages_are_owned_revision_checked_and_strictly_older(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        for revision in range(22):
            self.append('member-a', 'family-a', thread, new_id(), revision,
                        input_text=f'Question {revision + 1}', reply=f'Reply {revision + 1}')

        first = self.store.get_thread_history_page('member-a', 'family-a', thread, 22, 22)
        self.assertEqual([row['revision'] for row in first['exchanges']], list(range(2, 22)))
        self.assertTrue(first['has_older_exchanges'])
        second = self.store.get_thread_history_page('member-a', 'family-a', thread, 22, 2)
        self.assertEqual([row['revision'] for row in second['exchanges']], [1])
        self.assertFalse(second['has_older_exchanges'])
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.get_thread_history_page('member-a', 'family-a', thread, 21, 21)
        for account, library in (('member-b', 'family-a'), ('member-a', 'family-b')):
            with self.assertRaises(WorkspaceStoreMissing):
                self.store.get_thread_history_page(account, library, thread, 22, 2)
        with self.assertRaises(ValueError):
            self.store.get_thread_history_page('member-a', 'family-a', thread, 22, 23)

    def test_get_thread_reads_parent_and_exchanges_from_one_snapshot(self):
        thread = self.store.create_thread('member-a', 'family-a')['thread_id']
        self.append('member-a', 'family-a', thread, new_id(), 0)
        parent_read = threading.Event()
        release_reader = threading.Event()
        writer_ready = threading.Event()
        writer_committed = threading.Event()
        reader_result = []
        worker_errors = []
        original_connect = sqlite3.connect

        class PausingCursor(sqlite3.Cursor):
            def execute(self, sql, parameters=()):
                self.statement = sql
                return super().execute(sql, parameters)

            def fetchone(self):
                row = super().fetchone()
                if (row is not None and 'FROM threads WHERE thread_id=?' in self.statement
                        and not parent_read.is_set()):
                    parent_read.set()
                    if not release_reader.wait(3):
                        raise RuntimeError('test reader timed out')
                return row

        class PausingConnection(sqlite3.Connection):
            def cursor(self, factory=None):
                return super().cursor(factory or PausingCursor)

            def execute(self, sql, parameters=()):
                return self.cursor().execute(sql, parameters)

        def intercepted_connect(database, *args, **kwargs):
            if type(database) is str and '?mode=rw' in database:
                kwargs['factory'] = PausingConnection
            return original_connect(database, *args, **kwargs)

        def read_thread():
            try:
                reader_result.append(self.store.get_thread('member-a', 'family-a', thread))
            except BaseException as error:  # surfaced in the main test thread
                worker_errors.append(error)

        def append_concurrently():
            try:
                with closing(original_connect(self.path, timeout=3, isolation_level=None)) as db, db:
                    db.execute('PRAGMA foreign_keys=ON')
                    db.execute('BEGIN IMMEDIATE')
                    now = self.now[0] + 1
                    db.execute('''INSERT INTO exchanges(exchange_id,thread_id,account_id,library_id,
                        request_id,revision,created_at,expires_at,input_text,reply,card_refs,receipt_ids,
                        payload_fingerprint) VALUES (?,?,?,?,?,2,?,?,?,?,'[]','[]',?)''',
                               (new_id(), thread, 'member-a', 'family-a', new_id(), now,
                                now + RETENTION_SECONDS, 'New turn', 'New reply', 'c' * 64))
                    db.execute('UPDATE threads SET revision=2,updated_at=?,expires_at=? WHERE thread_id=?',
                               (now, now + RETENTION_SECONDS, thread))
                    writer_ready.set()
                    db.commit()
                    writer_committed.set()
            except BaseException as error:  # surfaced in the main test thread
                worker_errors.append(error)

        reader = threading.Thread(target=read_thread)
        writer = threading.Thread(target=append_concurrently)
        try:
            with patch.object(workspace_store_module.sqlite3, 'connect', intercepted_connect):
                reader.start()
                self.assertTrue(parent_read.wait(3), 'reader did not capture the thread row')
                writer.start()
                self.assertTrue(writer_ready.wait(3), 'writer did not stage its update')
                # In DELETE journal mode the active read transaction keeps the
                # writer commit pending until both reads finish.
                self.assertFalse(writer_committed.wait(.1))
                release_reader.set()
                reader.join(3)
                self.assertFalse(reader.is_alive())
                self.assertTrue(writer_committed.wait(3), 'writer did not commit after reader closed')
                writer.join(3)
            self.assertEqual(worker_errors, [])
            snapshot = reader_result[0]
            self.assertEqual(snapshot['thread']['revision'], 1)
            self.assertEqual([item['revision'] for item in snapshot['exchanges']], [1])
        finally:
            release_reader.set()
            reader.join(3)
            writer.join(3)
        current = self.store.get_thread('member-a', 'family-a', thread)
        self.assertEqual(current['thread']['revision'], 2)
        self.assertEqual([item['revision'] for item in current['exchanges']], [1, 2])


if __name__ == '__main__':
    unittest.main()
