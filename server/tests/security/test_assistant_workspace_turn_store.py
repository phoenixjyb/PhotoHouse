"""Security and lifecycle checks for durable private assistant turns."""
from pathlib import Path
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from app.access import assistant_workspace_store as module  # noqa: E402
from app.access.assistant_workspace_store import (  # noqa: E402
    AssistantWorkspaceStore,
    RETENTION_SECONDS,
    WorkspaceStoreConflict,
    WorkspaceStoreMissing,
    WorkspaceStoreUnavailable,
    initialize_v2,
    offline_upgrade_v1,
)


def new_id():
    return str(uuid.uuid4())


def context(library='family-a', ids=None, total=2, filters=None):
    return dict(library_id=library, binding='a' * 64, fingerprint='b' * 64,
                filters={'media': ['photo']} if filters is None else filters,
                visible_ids=['103', '104'] if ids is None else ids, total=total)


def summary(library='family-a', *, kind='results', ctx=None, effect=None,
            filters=None, total=2):
    ctx = context(library, total=total, filters=filters) if ctx is None else ctx
    return dict(version=1, kind=kind, reply='Found two photos.', context=ctx,
                filters=ctx['filters'] if ctx else None, total=total,
                has_more=False, effect=effect)


class AssistantWorkspaceTurnStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name).resolve() / 'turns.sqlite'
        self.now = [1_800_000_000]
        self.store = initialize_v2(self.path, clock=lambda: self.now[0])
        self.account, self.library = 'member-a', 'family-a'
        self.thread = self.store.create_thread(self.account, self.library)['thread_id']

    def begin(self, *, request=None, revision=0, text='Find photos'):
        return self.store.begin_turn(self.account, self.library, self.thread,
                                     new_id() if request is None else request,
                                     revision, text)

    def _search(self, revision, media, *, binding='a', version=2):
        row = self.begin(revision=revision, text='Find ' + media)
        ctx = dict(context(filters={'media': [media]}), binding=binding * 64, search_version=version)
        self.store.complete_turn(self.account, self.library, self.thread,
                                 row['request_id'], row['lease_id'], dict(summary(ctx=ctx), version=version))
        return ctx

    def test_recall_cannot_cross_an_expired_search_or_refresh_its_retention(self):
        self._search(0, 'image')
        self.now[0] += 10
        latest = self._search(1, 'video')
        self.now[0] += RETENTION_SECONDS - 10
        row = self.begin(revision=2, text='回到上一次搜索')
        self.assertEqual(row['context'], latest)
        self.assertIsNone(row['prior_search'])

    def test_recall_stops_at_changed_binding_or_search_protocol(self):
        self._search(0, 'image')
        self._search(1, 'video', binding='c')
        self._search(2, 'image', version=3)
        latest = self._search(3, 'video')
        row = self.begin(revision=4, text='back to the last matches')
        self.assertEqual(row['context'], latest)
        self.assertIsNone(row['prior_search'])

    def test_recall_uses_bounded_turns_and_ordinary_questions_skip_the_trail_read(self):
        self._search(0, 'image')
        with patch.object(self.store, '_prior_search_for', side_effect=AssertionError):
            self._search(1, 'video')
            latest = self._search(2, 'video')
        with patch.object(module, 'SEARCH_RECALL_TURNS', 2):
            row = self.begin(revision=3, text='回到上一组结果')
        self.assertEqual(row['context'], latest)
        self.assertIsNone(row['prior_search'])

    def _save_day(self, revision, query='Only the earliest day', **other):
        row = self.begin(revision=revision, text=query)
        filters = {'media': ['image'], 'date': {'from': '2032-08-21', 'to': '2032-08-21'}, **other}
        ctx = dict(context(filters=filters), search_version=2)
        self.store.complete_turn(self.account, self.library, self.thread, row['request_id'], row['lease_id'],
                                 dict(summary(ctx=ctx), version=2))
        return ctx

    def test_quick_undo_cannot_read_past_a_cancelled_request(self):
        original = self._search(0, 'image')
        self._search(1, 'video')
        first = self.begin(revision=2, text='Undo that')
        self.assertEqual(first['prior_search'], original)
        self.store.fail_turn(self.account, self.library, self.thread,
                             first['request_id'], first['lease_id'], 'request_cancelled')
        self.assertIsNone(self.begin(revision=2, text='撤销上一步')['prior_search'])

    def test_month_answer_cannot_read_past_a_cancelled_request(self):
        ctx = self._search(0, 'image')
        row = self.begin(revision=1, text='Only the 2nd')
        self.store.complete_turn(self.account, self.library, self.thread, row['request_id'], row['lease_id'],
                                 dict(summary(ctx=ctx, kind='clarification'), version=2))
        cancelled = self.begin(revision=2, text='September 2032')
        self.assertEqual(cancelled['result_focus']['topic'], 'month_day')
        self.assertNotIn('pending_intent', cancelled)
        self.store.fail_turn(self.account, self.library, self.thread,
                             cancelled['request_id'], cancelled['lease_id'], 'request_cancelled')
        self.assertNotIn('result_focus', self.begin(revision=2, text='September 2032'))

    def test_split_month_answer_cannot_revisit_a_day_across_a_failed_attempt(self):
        ctx = self._search(0, 'image')
        for revision, words in ((1, 'On the 2nd'), (2, 'September')):
            if revision == 2:
                failed = self.begin(revision=2, text='Find videos')
                self.store.fail_turn(self.account, self.library, self.thread,
                                     failed['request_id'], failed['lease_id'], 'request_cancelled')
            row = self.begin(revision=revision, text=words)
            self.assertNotIn('result_focus', row)
            self.store.complete_turn(self.account, self.library, self.thread, row['request_id'], row['lease_id'],
                                     dict(summary(ctx=ctx, kind='clarification'), version=2))
        self.assertNotIn('result_focus', self.begin(revision=3, text='2032'))

    def test_peak_anchor_is_not_recovered_across_a_failed_request_at_the_same_revision(self):
        ctx = self._search(0, 'image')
        request = self.begin(revision=1, text='Which day had the most photos?')
        self.store.complete_turn(self.account, self.library, self.thread, request['request_id'], request['lease_id'],
                                 dict(summary(ctx=ctx), version=2))
        before = self.begin(revision=2, text='Show me that day')
        self.assertEqual(before['result_focus'], {'topic': 'peak_day', 'scope': 'image'})
        self.store.fail_turn(self.account, self.library, self.thread,
                             before['request_id'], before['lease_id'], 'request_cancelled')
        self.assertIsNone(self.begin(revision=2, text='Show me that day')['result_focus'])

    def test_day_series_stops_at_interrupted_attempts_with_the_same_revision(self):
        self._search(0, 'image')
        self._save_day(1)
        failed = self.begin(revision=2, text='Find videos')
        self.store.fail_turn(self.account, self.library, self.thread,
                             failed['request_id'], failed['lease_id'], 'request_cancelled')
        self.assertNotIn('prior_search', self.begin(revision=2, text='And the latest day?'))

    def test_day_series_rejects_an_intermediate_filter_change_even_if_it_changes_back(self):
        self._search(0, 'image')
        self._save_day(1)
        self._save_day(2, 'Only the latest day', text='different')
        current = self._save_day(3)
        row = self.begin(revision=4, text='And the latest day?')
        self.assertEqual(row['context'], current)
        self.assertNotIn('prior_search', row)

    def test_day_series_expires_instead_of_reviving_an_older_base(self):
        self._search(0, 'image')
        self.now[0] += 10
        current = self._save_day(1)
        self.now[0] += RETENTION_SECONDS - 10
        row = self.begin(revision=2, text='那最晚那天呢？')
        self.assertEqual(row['context'], current)
        self.assertNotIn('prior_search', row)

    def test_pending_replay_context_commit_and_latest_turn(self):
        first = self.begin()
        self.assertEqual(first['status'], 'pending')
        self.assertEqual(first['revision'], 0)
        self.assertFalse(first['replayed'])
        replay = self.begin(request=first['request_id'])
        self.assertTrue(replay['replayed'])
        self.assertEqual(replay['lease_id'], first['lease_id'])
        with self.assertRaises(WorkspaceStoreConflict):
            self.begin(request=first['request_id'], text='Changed input')
        with self.assertRaises(WorkspaceStoreConflict):
            self.begin(request=first['request_id'], revision=1)
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.append_exchange(self.account, self.library, self.thread,
                                       new_id(), 0, 'legacy', 'reply', [], [])

        done = self.store.complete_turn(self.account, self.library, self.thread,
                                        first['request_id'], first['lease_id'],
                                        summary(), cards=[], receipts=[])
        self.assertEqual((done['status'], done['revision']), ('completed', 1))
        self.assertEqual(done['result_summary']['kind'], 'results')
        self.assertEqual(self.store.latest_turn_id(self.account, self.library, self.thread),
                         first['request_id'])
        fetched = self.store.get_turn(self.account, self.library, self.thread,
                                      first['request_id'])
        self.assertTrue(fetched['replayed'])
        self.assertEqual(fetched['result_summary'], done['result_summary'])

        detail = self.store.get_thread(self.account, self.library, self.thread)
        self.assertEqual(detail['exchanges'][0]['input_text'], 'Find photos')
        with self.store.connection() as db:
            row = db.execute('SELECT created_at,expires_at FROM turn_requests').fetchone()
            exchange = db.execute('SELECT created_at,expires_at FROM exchanges').fetchone()
            ctx = db.execute('SELECT created_at,expires_at FROM thread_context').fetchone()
        self.assertEqual(row['expires_at'], row['created_at'] + RETENTION_SECONDS)
        self.assertEqual(exchange['created_at'], row['created_at'])
        self.assertEqual(exchange['expires_at'], row['expires_at'])
        self.assertEqual(ctx['created_at'], row['created_at'])
        self.assertEqual(ctx['expires_at'], row['expires_at'])

    def test_existing_only_lookup_reserves_nothing_and_keeps_request_conflicts(self):
        ident = new_id()
        self.assertIsNone(self.store.begin_turn(self.account, self.library, self.thread,
            ident, 0, 'Find photos', existing_only=True))
        with self.store.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM turn_requests').fetchone()[0], 0)
        pending = self.begin(request=ident)
        replay = self.store.begin_turn(self.account, self.library, self.thread,
            ident, 0, 'Find photos', existing_only=True)
        self.assertTrue(replay['replayed'])
        self.assertEqual(replay['lease_id'], pending['lease_id'])
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.begin_turn(self.account, self.library, self.thread,
                ident, 0, 'Other words', existing_only=True)
        with self.assertRaises(WorkspaceStoreConflict):
            self.store.begin_turn(self.account, self.library, self.thread,
                ident, 1, 'Find photos', existing_only=True)

    def test_one_pending_reservation_across_store_instances(self):
        other = AssistantWorkspaceStore(self.path, clock=lambda: self.now[0])
        results, errors = [], []
        gate = threading.Barrier(3)

        def reserve(store):
            gate.wait()
            try:
                results.append(store.begin_turn(self.account, self.library, self.thread,
                                                new_id(), 0, 'Find photos'))
            except BaseException as error:
                errors.append(error)

        a = threading.Thread(target=reserve, args=(self.store,))
        b = threading.Thread(target=reserve, args=(other,))
        a.start(); b.start(); gate.wait()
        a.join(3); b.join(3)
        self.assertFalse(a.is_alive() or b.is_alive())
        self.assertEqual(len(results), 1)
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], WorkspaceStoreConflict)

    def test_open_does_not_interrupt_live_lease_and_expired_lease_is_terminal(self):
        pending = self.begin()
        reopened = AssistantWorkspaceStore(self.path, clock=lambda: self.now[0])
        with self.assertRaises(WorkspaceStoreConflict):
            reopened.begin_turn(self.account, self.library, self.thread, new_id(), 0, 'Again')
        self.now[0] += module.LEASE_SECONDS
        interrupted = reopened.get_turn(self.account, self.library, self.thread,
                                         pending['request_id'])
        self.assertEqual(interrupted['status'], 'interrupted')
        self.assertEqual(interrupted['error_code'], 'turn_interrupted')
        self.assertIsNone(interrupted['lease_id'])
        with self.assertRaises(WorkspaceStoreConflict):
            reopened.complete_turn(self.account, self.library, self.thread,
                                   pending['request_id'], pending['lease_id'], summary())

    def test_cancel_failure_keeps_revision_and_context_unchanged(self):
        pending = self.begin()
        failed = self.store.fail_turn(self.account, self.library, self.thread,
                                      pending['request_id'], pending['lease_id'],
                                      'request_cancelled')
        self.assertEqual(failed['status'], 'failed')
        self.assertEqual(failed['error_code'], 'request_cancelled')
        self.assertEqual(failed['revision'], 0)
        self.assertIsNone(self.store.latest_turn_id(self.account, self.library, self.thread))
        self.assertIsNone(self.store.begin_turn(self.account, self.library, self.thread,
                                                new_id(), 0, 'Find photos')['context'])

    def test_scope_isolation_deletion_and_invalid_saved_summaries(self):
        pending = self.begin()
        for account, library in (('member-b', self.library), (self.account, 'family-b')):
            with self.assertRaises(WorkspaceStoreMissing):
                self.store.get_turn(account, library, self.thread, pending['request_id'])
        bad = [
            dict(summary(), items=[]),
            dict(summary(), context=dict(context(), library_id='family-b')),
            dict(summary(), context=dict(context(), binding='z' * 64)),
            dict(summary(), context=dict(context(), visible_ids=['0103'])),
            dict(summary(), effect={'type': 'open_asset', 'asset_id': '999'}),
            dict(summary(), reply='x' * 8193),
        ]
        for value in bad:
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    self.store.complete_turn(self.account, self.library, self.thread,
                                             pending['request_id'], pending['lease_id'], value)
        self.store.delete_thread(self.account, self.library, self.thread, 0)
        with self.assertRaises(WorkspaceStoreMissing):
            self.store.get_turn(self.account, self.library, self.thread, pending['request_id'])

    def test_open_effect_must_reference_visible_id_and_context_must_match_filters(self):
        pending = self.begin()
        opened = summary(kind='open', effect={'type': 'open_asset', 'asset_id': '104'})
        result = self.store.complete_turn(self.account, self.library, self.thread,
                                          pending['request_id'], pending['lease_id'], opened)
        self.assertEqual(result['result_summary']['effect']['asset_id'], '104')
        pending2 = self.store.begin_turn(self.account, self.library, self.thread,
                                         new_id(), 1, 'Refine')
        mismatched = summary()
        mismatched['filters'] = {'media': ['video']}
        with self.assertRaises(ValueError):
            self.store.complete_turn(self.account, self.library, self.thread,
                                     pending2['request_id'], pending2['lease_id'], mismatched)

    def test_carried_context_keeps_original_thirty_day_expiry(self):
        first = self.begin()
        self.store.complete_turn(self.account, self.library, self.thread,
                                 first['request_id'], first['lease_id'], summary())
        with self.store.connection() as db:
            original = db.execute('SELECT created_at,expires_at,context_json FROM thread_context '
                                  'WHERE thread_id=?', (self.thread,)).fetchone()
        original_context = json.loads(original['context_json'])

        self.now[0] += 29 * 86400
        followup = self.store.begin_turn(self.account, self.library, self.thread,
                                         new_id(), 1, 'What else?')
        self.assertEqual(followup['context'], original_context)
        carried = summary(kind='unsupported', ctx=followup['context'])
        self.store.complete_turn(self.account, self.library, self.thread,
                                 followup['request_id'], followup['lease_id'], carried)
        with self.store.connection() as db:
            retained = db.execute('SELECT created_at,expires_at FROM thread_context '
                                  'WHERE thread_id=?', (self.thread,)).fetchone()
        self.assertEqual(tuple(retained), tuple(original[:2]))

        self.now[0] += 2 * 86400
        next_turn = self.store.begin_turn(self.account, self.library, self.thread,
                                          new_id(), 2, 'Find more')
        self.assertIsNone(next_turn['context'])

    def test_reads_reject_tampered_stored_context_and_summary(self):
        pending = self.begin()
        self.store.complete_turn(self.account, self.library, self.thread,
                                 pending['request_id'], pending['lease_id'], summary())
        with sqlite3.connect(self.path) as db:
            row = db.execute('SELECT result_summary FROM turn_requests').fetchone()
            db.execute('UPDATE turn_requests SET result_summary=?',
                       (row[0][:-1] + ',"unexpected":true}',))
        with self.assertRaises(WorkspaceStoreUnavailable):
            self.store.get_turn(self.account, self.library, self.thread, pending['request_id'])

        # Restore the valid summary, then corrupt the independent context record.
        with sqlite3.connect(self.path) as db:
            db.execute('UPDATE turn_requests SET result_summary=?', (row[0],))
            context_row = db.execute('SELECT context_json FROM thread_context').fetchone()
            db.execute('UPDATE thread_context SET context_json=?',
                       (context_row[0][:-1] + ',"unexpected":true}',))
        with self.assertRaises(WorkspaceStoreUnavailable):
            self.store.begin_turn(self.account, self.library, self.thread, new_id(), 1, 'Again')

    def test_stored_oversize_json_fails_as_generic_unavailable(self):
        pending = self.begin()
        self.store.complete_turn(self.account, self.library, self.thread,
                                 pending['request_id'], pending['lease_id'], summary())
        with sqlite3.connect(self.path) as db:
            db.execute('UPDATE turn_requests SET result_summary=?', (' ' * (32 * 1024 + 1),))
        with self.assertRaises(WorkspaceStoreUnavailable) as caught:
            self.store.get_turn(self.account, self.library, self.thread, pending['request_id'])
        self.assertEqual(str(caught.exception), '')

    def test_constructor_rejects_v1_and_explicit_upgrade_preserves_rows_and_mode(self):
        legacy = self.path.parent / 'v1.sqlite'
        with sqlite3.connect(legacy) as db:
            db.executescript(module._V1_SCHEMA_SQL)
            thread = new_id(); exchange = new_id(); request = new_id()
            created = self.now[0]
            db.execute('INSERT INTO threads VALUES (?,?,?,?,?,?,?)',
                       (thread, 'member-a', 'family-a', created, created,
                        created + RETENTION_SECONDS, 1))
            db.execute('''INSERT INTO exchanges VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                       (exchange, thread, 'member-a', 'family-a', request, 1,
                        created, created + RETENTION_SECONDS, 'Old input', 'Old reply',
                        '[]', '[]', 'a' * 64))
            db.execute('INSERT INTO preferences VALUES (?,?,?,?,?,?)',
                       ('member-a', 'zh', 'brief', 'slow', 4, 150))
        legacy.chmod(0o640)
        with self.assertRaises(WorkspaceStoreUnavailable):
            AssistantWorkspaceStore(legacy)
        upgraded = offline_upgrade_v1(legacy)
        self.assertEqual(legacy.stat().st_mode & 0o777, 0o640)
        self.assertEqual(upgraded.get_thread('member-a', 'family-a', thread)['exchanges'][0]['request_id'],
                         request)
        self.assertEqual(upgraded.get_preferences('member-a')['revision'], 4)
        with upgraded.connection() as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 2)
            self.assertEqual(db.execute('SELECT count(*) FROM turn_requests').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT count(*) FROM threads').fetchone()[0], 1)

    def test_malformed_v1_upgrade_is_refused_without_partial_migration(self):
        legacy = self.path.parent / 'bad-v1.sqlite'
        with sqlite3.connect(legacy) as db:
            db.executescript(module._V1_SCHEMA_SQL)
            db.execute('ALTER TABLE threads ADD COLUMN extra TEXT')
        with self.assertRaises(WorkspaceStoreUnavailable):
            offline_upgrade_v1(legacy)
        with sqlite3.connect(legacy) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 1)
            names = {row[0] for row in db.execute("SELECT name FROM sqlite_master")}
            self.assertNotIn('turn_requests', names)


if __name__ == '__main__':
    unittest.main()
