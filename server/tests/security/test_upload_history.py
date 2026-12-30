"""Current-account receipt reads; no filesystem or processing side effects."""
from contextlib import closing
from datetime import datetime, timezone
import hashlib
from unittest.mock import patch
import unittest
import test_upload as fixture
from app.access.service import AccessDenied, AccessService
from app.access.transport import COOKIE, csrf_token


SELECTION = '/uploads/story-selection'
CENTRE = '/uploads?centre_for=family-a'


class UploadHistoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): fixture.UploadTests.setUpClass()

    @classmethod
    def tearDownClass(cls): fixture.UploadTests.tearDownClass()

    def setUp(self):
        self.f = fixture.UploadTests(); self.f.setUp(); self.addCleanup(self.f.doCleanups)
        self.client = self.f.client()
        self.headers = {'Authorization': 'Bearer ' + self.f.member_token}

    def get(self, path='/uploads', **kwargs):
        return self.client.get(path, headers=kwargs.pop('headers', self.headers), **kwargs)

    def mutate(self, sql, args=()):
        with closing(self.f.connection()) as db:
            db.execute(sql, args); db.commit()

    def accepted(self, pad=b'', token=None):
        return self.f.upload(fixture.png(64, 64, pad), token=token)['asset_id']

    def select(self, ids, library='family-a', **kwargs):
        return self.client.post(kwargs.pop('path', SELECTION),
                                json={'library_id': library, 'asset_ids': ids},
                                headers=kwargs.pop('headers', self.headers), **kwargs)

    def assigned(self, pad=b'', *, token=None, video=False):
        asset = self.accepted(pad, token)
        self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (asset,))
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (asset,))
        if video:
            self.mutate("UPDATE assets SET mime='video/mp4' WHERE id=?", (asset,))
            self.mutate("UPDATE access_uploads SET approval_mode='automatic' WHERE asset_id=?", (asset,))
        return asset

    def contributor(self):
        self.mutate("UPDATE access_memberships SET role='contributor' WHERE account_id=?",
                    (self.f.member_id,))

    def test_own_receipts_only_no_paths_names_hashes_or_work(self):
        aid = self.accepted(); self.accepted(b'owner', self.f.owner_token)
        before = [tuple(r) for r in self.f.rows('SELECT * FROM tasks')]
        original_stat = fixture.Path.stat
        def no_media_stat(path, *args, **kwargs):
            if path.is_relative_to(self.f.incoming) or path.is_relative_to(self.f.originals):
                raise AssertionError('No media IO')
            return original_stat(path, *args, **kwargs)
        with patch('pathlib.Path.stat', no_media_stat):
            result = self.get()
        self.assertEqual(200, result.status_code)
        self.assertEqual(result.json(), {'page': 1, 'page_size': 10, 'total': 1, 'items': [{
            'asset_id': aid, 'created_at': fixture.NOW, 'bytes': len(fixture.png(64, 64)),
            'kind': 'image', 'state': 'awaiting_review', 'library_id': None}]})
        self.assertEqual(before, [tuple(r) for r in self.f.rows('SELECT * FROM tasks')])
        self.assertIn('no-store', result.headers['cache-control'])

    def test_available_only_with_current_destination_access_and_active_asset(self):
        aid = self.accepted()
        self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (aid,))
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (aid,))
        self.assertEqual('available', self.get().json()['items'][0]['state'])
        self.assertEqual('family-a', self.get().json()['items'][0]['library_id'])
        self.mutate("UPDATE assets SET status='suppressed' WHERE id=?", (aid,))
        self.assertEqual('unavailable', self.get().json()['items'][0]['state'])
        self.assertIsNone(self.get().json()['items'][0]['library_id'])

    def test_foreign_destination_not_disclosed_even_for_own_upload(self):
        aid = self.accepted()
        self.mutate("INSERT INTO access_libraries(id,state,bootstrap_operator) SELECT 'other-private-library','active',bootstrap_operator FROM access_libraries WHERE id='family-a'")
        self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (aid,))
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'other-private-library')", (aid,))
        result = self.get()
        self.assertEqual('unavailable', result.json()['items'][0]['state'])
        self.assertNotIn('other-private-library', result.text)
        self.assertIsNone(result.json()['items'][0]['library_id'])

    def test_pagination_uses_receipt_order_and_dedup_does_not_add_history(self):
        ids = [self.accepted(str(i).encode()) for i in range(12)]
        self.accepted(b'0')
        first, second = self.get().json(), self.get('/uploads?page=2').json()
        self.assertEqual(12, first['total'])
        self.assertEqual(ids[::-1][:10], [r['asset_id'] for r in first['items']])
        self.assertEqual(ids[::-1][10:], [r['asset_id'] for r in second['items']])
        self.assertEqual([], self.get('/uploads?page=100000').json()['items'])

    def test_revocation_expiry_and_disabled_account_deny_history(self):
        self.accepted()
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
        self.assertEqual(401, self.get().status_code)
        self.mutate("UPDATE access_memberships SET status='approved',expires_at=? WHERE account_id=?", (fixture.NOW, self.f.member_id))
        self.assertEqual(401, self.get().status_code)
        self.mutate("UPDATE access_memberships SET expires_at=NULL WHERE account_id=?", (self.f.member_id,))
        self.mutate("UPDATE access_accounts SET state='disabled' WHERE id=?", (self.f.member_id,))
        self.assertEqual(401, self.get().status_code)

    def test_session_logout_and_anonymous_deny(self):
        self.accepted()
        self.assertEqual(401, self.get(headers={}).status_code)
        with closing(self.f.connection()) as db: AccessService(db, clock=lambda: fixture.NOW).logout(self.f.member_token)
        self.assertEqual(401, self.get().status_code)

    def test_browser_cookie_requires_same_origin_and_cannot_mix_credentials(self):
        self.accepted()
        cookie = {'Cookie': COOKIE + '=' + self.f.member_token}
        self.assertEqual(403, self.get(headers=cookie).status_code)
        self.assertEqual(200, self.get(headers={**cookie, 'Sec-Fetch-Site': 'same-origin'}).status_code)
        self.assertEqual(403, self.get(headers={**cookie, 'Origin': 'https://other.test'}).status_code)
        self.assertEqual(401, self.get(headers={**cookie, **self.headers}).status_code)

    def test_note_action_is_opt_in_and_requires_the_current_original_destination(self):
        unbound = self.accepted()
        asset = self.accepted(b'bound')
        self.mutate("UPDATE access_uploads SET destination_library_id='family-a' WHERE asset_id=?", (asset,))
        self.assertTrue(all('notes_available' not in i for i in self.get().json()['items']))
        def history():
            response = self.get('/uploads?page=1&notes_for=family-a')
            self.assertEqual(200, response.status_code)
            return {item['asset_id']: item for item in response.json()['items']}
        items = history()
        self.assertFalse(items[unbound]['notes_available'])
        self.assertTrue(items[asset]['notes_available'])
        self.assertIsNone(items[asset]['library_id'])
        self.assertIn(self.get('/uploads?notes_for=family-b').status_code, (401, 403))
        self.assertEqual(400, self.get('/uploads?notes_for=').status_code)
        self.assertEqual(400, self.get('/uploads?notes_for=family-a&notes_for=family-a').status_code)
        self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (asset,))
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (asset,))
        self.assertTrue(history()[asset]['notes_available'])
        self.mutate("UPDATE assets SET status='suppressed' WHERE id=?", (asset,))
        self.assertFalse(history()[asset]['notes_available'])

    def test_query_allowlist_and_upload_post_query_remain_closed(self):
        for suffix in ('?page=0', '?page=-1', '?page=100001', '?page=x', '?page=1&page=2', '?account_id=other', '?library=family-a', '?token=secret'):
            self.assertEqual(400, self.get('/uploads' + suffix).status_code, suffix)
        self.assertEqual(400, self.client.post('/uploads?page=1', headers=self.f.headers(), content=fixture.png(64,64)).status_code)
        self.assertEqual(403, self.client.head('/uploads', headers=self.headers).status_code)

    def test_disabled_runtime_returns_unavailable_without_receipts(self):
        self.accepted()
        self.assertEqual(503, self.f.client(upload_runtime=None).get('/uploads', headers=self.headers).status_code)
        self.assertEqual(503, self.f.client(upload_runtime=None).get(CENTRE, headers=self.headers).status_code)

    def add_second_library(self):
        self.mutate('''INSERT INTO access_libraries(id,state,bootstrap_operator)
            SELECT 'family-b','active',bootstrap_operator FROM access_libraries WHERE id='family-a' ''')
        self.mutate('''INSERT INTO access_memberships(account_id,library_id,status,role,revision,approved_by)
            SELECT account_id,'family-b',status,role,revision,approved_by FROM access_memberships
            WHERE account_id=? AND library_id='family-a' ''', (self.f.member_id,))

    def create_transfer(self, index, *, destination='family-a', headers=None, kind='image'):
        data = fixture.png(64, 64, b'x' * index)
        body = dict(request_id=f'{index:032x}', batch=f'{100 + index:032x}', kind=kind,
                    filename='private synthetic file', bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        if destination is not None:
            body['review_library_id'] = destination
        result = self.client.post('/upload-sessions', json=body, headers=headers or self.headers)
        self.assertEqual(201, result.status_code, result.text)
        return result.json(), body, data

    def test_centre_counts_all_eligible_transfers_but_displays_only_five(self):
        self.add_second_library()
        expected = []
        for index in range(7):
            kind = 'video' if index % 2 else 'image'
            transfer, _, data = self.create_transfer(index, kind=kind)
            created = fixture.NOW + index // 2  # Equal timestamps use ledger insertion order.
            self.mutate('UPDATE access_upload_transfers SET offset=?,created_at=? WHERE id=?',
                        (index, created, transfer['upload_id']))
            expected.append(dict(kind=kind, bytes=len(data), offset=index, created_at=(
                datetime.fromtimestamp(created, timezone.utc).isoformat().replace('+00:00', 'Z'))))
        self.create_transfer(7, destination='family-b')
        self.create_transfer(8, destination=None)
        self.create_transfer(9, headers={'Authorization': 'Bearer ' + self.f.owner_token})
        cancelled, _, _ = self.create_transfer(10)
        self.assertEqual(200, self.client.delete('/upload-sessions/' + cancelled['upload_id'],
                                                 headers=self.headers).status_code)
        for index, invalid in enumerate(('created_at=-1', 'bytes=1.5', 'offset=0.5',
                                         'bytes=17179869185'), start=11):
            row, _, _ = self.create_transfer(index)
            self.mutate(f'UPDATE access_upload_transfers SET {invalid} WHERE id=?', (row['upload_id'],))

        before = self.f.path.read_bytes()
        result = self.get(CENTRE)
        self.assertEqual(200, result.status_code, result.text)
        self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual({'library_id': 'family-a', 'unfinished': 7,
                          'remaining_bytes': sum(i['bytes'] - i['offset'] for i in expected),
                          'awaiting_review': 0, 'approved': 0, 'items': expected[::-1][:5]}, result.json())
        self.assertEqual(before, self.f.path.read_bytes())
        self.assertEqual(1, self.get('/uploads?centre_for=family-b').json()['unfinished'])

    def test_centre_receipts_require_own_active_assignment_or_explicit_pending_scope(self):
        self.add_second_library()
        self.accepted(b'legacy pending')
        pending = self.accepted(b'bound pending')
        invalid = self.accepted(b'invalid media')
        wrong_map = self.accepted(b'incoming with mapping')
        suppressed = self.accepted(b'suppressed')
        wrong_scope = self.accepted(b'other family')
        orphaned_assignment = self.accepted(b'no current mapping')
        owner_pending = self.accepted(b'another account', self.f.owner_token)
        self.assigned(b'legacy approved')
        self.assigned(b'owner approved', token=self.f.owner_token)
        automatic = self.assigned(b'automatic video', video=True)
        for asset in (pending, invalid, wrong_map, suppressed, orphaned_assignment, owner_pending):
            self.mutate("UPDATE access_uploads SET destination_library_id='family-a' WHERE asset_id=?", (asset,))
        self.mutate("UPDATE access_uploads SET destination_library_id='family-b' WHERE asset_id=?", (wrong_scope,))
        self.mutate("UPDATE assets SET mime='application/octet-stream' WHERE id=?", (invalid,))
        self.mutate("UPDATE assets SET status='suppressed' WHERE id=?", (suppressed,))
        self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (orphaned_assignment,))
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (wrong_map,))
        self.mutate("UPDATE access_uploads SET destination_library_id='family-a' WHERE asset_id=?", (automatic,))

        self.assertEqual({'library_id': 'family-a', 'unfinished': 0, 'remaining_bytes': 0,
                          'awaiting_review': 1, 'approved': 2, 'items': []}, self.get(CENTRE).json())
        self.mutate("UPDATE access_asset_libraries SET library_id='family-b' WHERE asset_id=?", (automatic,))
        self.assertEqual(1, self.get(CENTRE).json()['approved'])
        other = self.get('/uploads?centre_for=family-b').json()
        self.assertEqual((1, 1), (other['awaiting_review'], other['approved']))

    def test_centre_keeps_existing_reopen_resume_and_completion_idempotent(self):
        transfer, body, data = self.create_transfer(0)
        url = '/upload-sessions/' + transfer['upload_id']

        def append(chunk, offset):
            result = self.client.put(url, headers={**self.headers, 'Content-Type': 'application/octet-stream',
                'Upload-Offset': str(offset), 'X-Chunk-SHA256': hashlib.sha256(chunk).hexdigest()}, content=chunk)
            self.assertEqual(200, result.status_code, result.text)

        append(data[:10], 0)
        with self.f.client() as reopened:
            summary = reopened.get(CENTRE, headers=self.headers).json()
            self.assertEqual((1, len(data) - 10), (summary['unfinished'], summary['remaining_bytes']))
            self.assertEqual(10, summary['items'][0]['offset'])
            retry = reopened.post('/upload-sessions', headers=self.headers, json=body)
            self.assertEqual((201, {**transfer, 'offset': 10}), (retry.status_code, retry.json()))
        append(data[10:], 10)
        summary = self.get(CENTRE).json()
        self.assertEqual((1, 0), (summary['unfinished'], summary['remaining_bytes']))
        first = self.client.post(url + '/complete', headers=self.headers, json={'review_library_id': 'family-a'})
        retry = self.client.post(url + '/complete', headers=self.headers, json={'review_library_id': 'family-a'})
        self.assertEqual(200, first.status_code, first.text)
        self.assertEqual((200, first.json()), (retry.status_code, retry.json()))
        summary = self.get(CENTRE).json()
        self.assertEqual((0, 1, []), (summary['unfinished'], summary['awaiting_review'], summary['items']))

    def test_summary_for_jude_contains_only_counts_and_requires_the_same_browser_session(self):
        self.create_transfer(1)
        self.assigned(b'mine')
        self.assigned(b'not mine', token=self.f.owner_token)
        pending = self.accepted(b'my pending file')
        self.mutate("UPDATE access_uploads SET destination_library_id='family-a' WHERE asset_id=?", (pending,))
        path = CENTRE + '&view=counts'
        headers = {'Cookie': COOKIE + '=' + self.f.member_token, 'Sec-Fetch-Site': 'same-origin',
                   'X-CSRF-Token': csrf_token(self.f.member_token)}
        before = self.f.path.read_bytes()
        answer = self.get(path, headers=headers)
        self.assertEqual(200, answer.status_code)
        self.assertIn('no-store', answer.headers['cache-control'])
        self.assertEqual({'library_id': 'family-a', 'unfinished': 1, 'awaiting_review': 1, 'approved': 1},
                         answer.json())
        self.assertEqual(before, self.f.path.read_bytes())
        # Switching to a different permitted account in a second tab must
        # not paint its totals in the old conversation, even in family-a.
        for changed in ({**headers, 'Cookie': COOKIE + '=' + self.f.owner_token},
                        {k:v for k,v in headers.items() if k!='X-CSRF-Token'},
                        {**headers,'Sec-Fetch-Site':'cross-site'}, self.headers):
            denied = self.get(path, headers=changed)
            self.assertEqual((403, {'detail':'Access denied'}), (denied.status_code, denied.json()))
        for suffix in ('&view=counts', '&page=1', '&account_id=other'):
            self.assertEqual(400, self.get(path + suffix, headers=headers).status_code)
        self.assertEqual(400, self.get(CENTRE+'&view=unknown', headers=headers).status_code)
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
        self.assertEqual(401, self.get(path, headers=headers).status_code)

    def test_centre_requires_exact_query_proof_and_current_library_membership(self):
        self.add_second_library()
        for query in ('', '../escape', 'FAMILY-A', 'family-a&centre_for=family-a',
                      'family-a&page=1', 'family-a&notes_for=family-a', 'family-a&account_id=other'):
            with self.subTest(query=query):
                invalid = self.get('/uploads?centre_for=' + query)
                self.assertEqual((400, {'detail': 'Invalid request'}), (invalid.status_code, invalid.json()))
        self.assertEqual(401, self.get('/uploads?centre_for=unknown-family').status_code)
        self.assertEqual(401, self.get(CENTRE, headers={}).status_code)
        cookie = {'Cookie': COOKIE + '=' + self.f.member_token}
        self.assertEqual(403, self.get(CENTRE, headers=cookie).status_code)
        self.assertEqual(200, self.get(CENTRE, headers={**cookie, 'Sec-Fetch-Site': 'same-origin'}).status_code)
        self.assertEqual(401, self.get(CENTRE, headers={**cookie, **self.headers}).status_code)
        for status, expiry in (('revoked', None), ('approved', fixture.NOW)):
            self.mutate("UPDATE access_memberships SET status=?,expires_at=? WHERE account_id=? AND library_id='family-a'",
                        (status, expiry, self.f.member_id))
            self.assertEqual(401, self.get(CENTRE).status_code)
            self.assertEqual(200, self.get('/uploads?centre_for=family-b').status_code)

    def test_centre_reads_library_access_and_all_counts_in_one_snapshot(self):
        _, _, data = self.create_transfer(0)
        self.assigned(b'approved before revoke')
        with closing(self.f.connection()) as connection:
            self.assertEqual('wal', connection.execute('PRAGMA journal_mode=WAL').fetchone()[0])
        require = AccessService._require

        def revoke_after_scope_check(service, *args):
            member = require(service, *args)
            with closing(self.f.connection()) as connection:
                connection.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=?",
                                   (self.f.member_id,))
                connection.execute("UPDATE access_upload_transfers SET state='cancelled' WHERE account_id=?",
                                   (self.f.member_id,))
                connection.execute('DELETE FROM access_asset_libraries WHERE asset_id!=900')
                connection.commit()
            return member

        with patch.object(AccessService, '_require', revoke_after_scope_check):
            first = self.get(CENTRE).json()
        self.assertEqual((1, 1, len(data), 1), (first['approved'], first['unfinished'],
                                               first['remaining_bytes'], len(first['items'])))
        self.assertEqual(401, self.get(CENTRE).status_code)

    def test_inconsistent_pending_mapping_fails_closed(self):
        aid = self.accepted()
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (aid,))
        item = self.get().json()['items'][0]
        self.assertEqual('unavailable', item['state']); self.assertIsNone(item['library_id'])

    def test_story_selection_preserves_pick_order_and_reads_no_media(self):
        self.contributor()
        first, video, last = self.assigned(), self.assigned(b'video', video=True), self.assigned(b'last')
        self.assertEqual(['available'] * 3, [item['state'] for item in self.get().json()['items']])
        before = self.f.path.read_bytes()

        def no_media_io(operation):
            def guarded(path, *args, **kwargs):
                if path.is_relative_to(self.f.incoming) or path.is_relative_to(self.f.originals):
                    raise AssertionError('No media I/O')
                return operation(path, *args, **kwargs)
            return guarded

        with patch('pathlib.Path.stat', no_media_io(fixture.Path.stat)), \
             patch('pathlib.Path.lstat', no_media_io(fixture.Path.lstat)), \
             patch('pathlib.Path.open', no_media_io(fixture.Path.open)):
            result = self.select([last, video, first])
        self.assertEqual(200, result.status_code)
        self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual({'library_id': 'family-a', 'items': [
            {'id': last, 'kind': 'image'}, {'id': video, 'kind': 'video'},
            {'id': first, 'kind': 'image'}]}, result.json())
        self.assertEqual(before, self.f.path.read_bytes())

    def test_story_selection_requires_current_writer_and_transport_proof(self):
        owner_asset = self.assigned(b'owner', token=self.f.owner_token)
        owner = {'Authorization': 'Bearer ' + self.f.owner_token}
        self.assertEqual(200, self.select([owner_asset], headers=owner).status_code)
        asset = self.assigned()
        self.assertEqual(403, self.select([asset]).status_code)  # A viewer can still read history.
        self.assertEqual(200, self.get().status_code)
        self.contributor()
        self.assertEqual(401, self.select([asset], headers={}).status_code)
        cookie = {'Cookie': COOKIE + '=' + self.f.member_token}
        origin = {'Origin': 'https://photohouse.test'}
        csrf = {'X-CSRF-Token': csrf_token(self.f.member_token)}
        self.assertEqual(403, self.select([asset], headers={**cookie, **origin}).status_code)
        self.assertEqual(403, self.select([asset], headers={**cookie, **csrf}).status_code)
        self.assertEqual(403, self.select([asset], headers={**cookie, **csrf,
                                                           'Origin': 'https://other.test'}).status_code)
        self.assertEqual(401, self.select([asset], headers={**cookie, **self.headers}).status_code)
        self.assertEqual(200, self.select([asset], headers={**cookie, **origin, **csrf}).status_code)
        self.mutate("UPDATE access_memberships SET expires_at=? WHERE account_id=?",
                    (fixture.NOW, self.f.member_id))
        self.assertEqual(403, self.select([asset]).status_code)
        self.mutate("UPDATE access_memberships SET expires_at=NULL,status='revoked' WHERE account_id=?",
                    (self.f.member_id,))
        self.assertEqual(403, self.select([asset]).status_code)
        self.mutate("UPDATE access_accounts SET state='disabled' WHERE id=?", (self.f.member_id,))
        self.assertEqual(401, self.select([asset]).status_code)

    def test_story_selection_denies_ineligible_picks_without_partial_results(self):
        self.contributor()
        valid = self.assigned()
        foreign = self.assigned(b'foreign', token=self.f.owner_token)
        pending = self.accepted(b'pending')
        self.mutate("INSERT INTO access_asset_libraries VALUES (?,'family-a')", (pending,))
        suppressed = self.assigned(b'suppressed')
        self.mutate("UPDATE assets SET status='suppressed' WHERE id=?", (suppressed,))
        removed = self.assigned(b'removed')
        self.mutate("DELETE FROM access_asset_libraries WHERE asset_id=?", (removed,))
        unplayable_kind = self.assigned(b'unsupported')
        self.mutate("UPDATE assets SET mime='application/octet-stream' WHERE id=?", (unplayable_kind,))
        moved = self.assigned(b'moved')
        self.assertEqual(200, self.select([moved]).status_code)
        self.mutate("""INSERT INTO access_libraries(id,state,bootstrap_operator)
            SELECT 'family-b','active',bootstrap_operator FROM access_libraries WHERE id='family-a'""")
        self.mutate("""INSERT INTO access_memberships(account_id,library_id,status,role,revision,approved_by)
            SELECT account_id,'family-b',status,role,revision,approved_by FROM access_memberships
            WHERE account_id=? AND library_id='family-a'""", (self.f.member_id,))
        self.mutate("UPDATE access_asset_libraries SET library_id='family-b' WHERE asset_id=?", (moved,))
        for asset in (foreign, pending, suppressed, removed, unplayable_kind, moved, '900', '999999'):
            with self.subTest(asset=asset):
                result = self.select([valid, asset])
                self.assertEqual((403, {'detail': 'Access denied'}), (result.status_code, result.json()))
                self.assertIn('no-store', result.headers['cache-control'])
        self.assertEqual(200, self.select([moved], library='family-b').status_code)
        result = self.select([valid], library='unknown-family')
        self.assertEqual((403, {'detail': 'Access denied'}), (result.status_code, result.json()))
        self.mutate("UPDATE access_libraries SET state='closed' WHERE id='family-a'")
        self.assertEqual(403, self.select([valid]).status_code)

    def test_story_selection_reads_membership_and_assignment_in_one_snapshot(self):
        self.contributor()
        asset = self.assigned()
        with closing(self.f.connection()) as connection:
            self.assertEqual('wal', connection.execute('PRAGMA journal_mode=WAL').fetchone()[0])
        require = AccessService._require
        observed = []

        def revoke_after_scope_check(service, *args, **kwargs):
            member = require(service, *args, **kwargs)
            with closing(self.f.connection()) as connection:
                connection.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=?",
                                   (self.f.member_id,))
                connection.execute('DELETE FROM access_asset_libraries WHERE asset_id=?', (asset,))
                connection.commit()
            observed.append(member['role'])
            return member

        with patch.object(AccessService, '_require', revoke_after_scope_check):
            self.assertEqual(200, self.select([asset]).status_code)
        self.assertEqual(['contributor'], observed)
        self.assertEqual(403, self.select([asset]).status_code)

    def test_story_selection_validates_strict_bounded_json(self):
        self.contributor()
        ids = [self.assigned(str(index).encode()) for index in range(48)]
        result = self.select(ids[::-1])
        self.assertEqual(200, result.status_code)
        self.assertEqual(ids[::-1], [item['id'] for item in result.json()['items']])
        bad_selections = ([], ids + ['999999'], [ids[0], ids[0]], ['0'], ['09'], ['+9'], [' 9'],
                          ['９'], ['9223372036854775808'], [int(ids[0])], [True], [{}], [None], ids[0])
        for values in bad_selections:
            with self.subTest(values=values):
                result = self.select(values)
                self.assertEqual((400, {'detail': 'Invalid request'}), (result.status_code, result.json()))
        for library in ('', '\u0000', 'a' * 129, 42):
            with self.subTest(library=library):
                self.assertEqual(400, self.select(ids[:1], library=library).status_code)
        for suffix in ('?library=family-a', '?asset_ids=1'):
            self.assertEqual(400, self.select(ids[:1], path=SELECTION + suffix).status_code)
        self.assertEqual(403, self.client.get(SELECTION, headers=self.headers).status_code)
        headers = {**self.headers, 'Content-Type': 'application/json'}
        for raw in (b'[]', b'{}', b'{"library_id":"family-a","asset_ids":[],"save":true}',
                    b'{"library_id":"family-a","asset_ids":[],"asset_ids":["1"]}',
                    b'{"library_id":"family-a","asset_ids":[NaN]}',
                    b'{"library_id":"family-a","asset_ids":["\\ud800"]}',
                    '{"library_id":"family-a","asset_ids":["1"]}'.encode('utf-16')):
            with self.subTest(raw=raw):
                self.assertEqual(400, self.client.post(SELECTION, headers=headers, content=raw).status_code)
        self.assertEqual(413, self.client.post(SELECTION, headers=headers, content=b' ' * 4097).status_code)
        self.assertEqual(503, self.f.client(upload_runtime=None).post(
            SELECTION, headers=self.headers, json={'library_id': 'family-a', 'asset_ids': ids[:1]}).status_code)
