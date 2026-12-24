"""Real in-process account HTTP + SQLite tests. No app.main/runtime imports."""
from contextlib import closing, contextmanager
import importlib.util
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend/app'))
from access.admission import Admission, AdmissionDenied, STATEMENTS, apply_schema
from access.bootstrap import bootstrap_owner
from access.credentials import session_digest
from access.service import AccessDenied, AccessService
from access.transport import AccessRuntime, COOKIE, csrf_token, router
from test_access_foundation import database, OWNER, MEMBER, NEW, PASSWORD, NOW

ORIGIN = 'https://photohouse.test'


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.db = database()
        self.addCleanup(self.db.close)
        self.db.execute('BEGIN')
        apply_schema(self.db.execute)
        self.db.commit()
        self.now = NOW
        self.service = AccessService(self.db, clock=lambda: self.now)
        self.admission = Admission(self.service)

    def attempt(self, phone=MEMBER, source='192.0.2.1', fail=False):
        with self.admission.attempt(source, phone):
            if fail:
                raise AccessDenied('Access denied')

    def test_account_budget_canonicalizes_and_counts_success_and_failure(self):
        with self.assertRaises(AccessDenied):
            self.attempt(fail=True)
        for i in range(5):
            self.attempt(phone='+1 (202) 555-0102', source=f'192.0.2.{i+2}')
        with self.assertRaises(AdmissionDenied):
            self.attempt(source='198.51.100.1')
        self.assertEqual(self.db.execute('SELECT count(*) FROM access_kdf_slot').fetchone()[0], 0)
        dump = '\n'.join(self.db.iterdump())
        self.assertNotIn('192.0.2.', dump)
        self.assertNotIn(MEMBER, dump)

    def test_source_limit_collapses_ipv4_mapped_ipv6(self):
        for i in range(20):
            self.attempt(phone=f'+1202555{i:04d}', source='::ffff:192.0.2.1')
        with self.assertRaises(AdmissionDenied):
            self.attempt(phone=NEW)

    def test_global_limit_bounds_random_key_growth(self):
        for i in range(60):
            self.attempt(phone=f'+1202555{i:04d}', source=f'192.0.2.{i+1}')
        for i in range(30):
            with self.assertRaises(AdmissionDenied):
                self.attempt(phone=f'+1202556{i:04d}', source=f'198.51.100.{i+1}')
        self.assertLessEqual(self.db.execute('SELECT count(*) FROM access_attempts').fetchone()[0], 121)

    def test_window_expiry_and_backward_clock(self):
        for _ in range(6):
            self.attempt()
        self.now -= 10
        with self.assertRaises(AdmissionDenied):
            self.attempt()
        self.now = NOW + 600
        self.attempt()
        self.assertEqual(self.db.execute('SELECT max(attempts) FROM access_attempts').fetchone()[0], 1)

    def test_concurrent_connections_cannot_overlap_slot_and_restart_cannot_clear_it(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'synthetic.sqlite'
            seed = sqlite3.connect(path)
            self.db.backup(seed)
            seed.close()
            @contextmanager
            def connection():
                conn = sqlite3.connect(path)
                conn.execute('PRAGMA foreign_keys=ON')
                try:
                    yield conn
                finally:
                    conn.close()
            entered = threading.Event()
            release = threading.Event()
            outcomes = []
            def first():
                try:
                    with connection() as conn:
                        admission = Admission(AccessService(conn, clock=lambda: NOW))
                        with admission.attempt('192.0.2.1', MEMBER):
                            entered.set()
                            if not release.wait(10):
                                raise AssertionError('Test synchronization timed out')
                    outcomes.append('finished')
                except BaseException as exc:
                    outcomes.append(exc)
            worker = threading.Thread(target=first)
            worker.start()
            try:
                self.assertTrue(entered.wait(10))
                with connection() as conn:
                    other = Admission(AccessService(conn, clock=lambda: NOW + 9999))
                    with self.assertRaises(AdmissionDenied):
                        with other.attempt('192.0.2.2', NEW):
                            self.fail('Overlapping KDF slot')
            finally:
                release.set()
                worker.join(10)
            self.assertFalse(worker.is_alive())
            self.assertEqual(outcomes, ['finished'])
            with connection() as conn:
                with Admission(AccessService(conn, clock=lambda: NOW)).attempt('192.0.2.2', NEW):
                    pass
                conn.execute("INSERT INTO access_kdf_slot VALUES (1, 'synthetic-crashed-claim')")
                conn.commit()
            with connection() as conn:
                with self.assertRaises(AdmissionDenied):
                    with Admission(AccessService(conn, clock=lambda: NOW + 99999)).attempt('192.0.2.3', OWNER):
                        self.fail('Crash must leave admission closed')

    @contextmanager
    def cleanup_connections(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'synthetic.sqlite'
            with closing(sqlite3.connect(path, timeout=0)) as db, closing(sqlite3.connect(path)) as writer:
                self.db.backup(db)
                db.execute('PRAGMA foreign_keys=ON')
                yield Admission(AccessService(db, clock=lambda: NOW)), db, writer

    def test_cleanup_retries_sqlite_busy_after_the_kdf_finishes(self):
        with self.cleanup_connections() as (admission, db, writer):
            original = admission.service._transaction
            errors = []

            @contextmanager
            def release_writer_after_busy(**kwargs):
                try:
                    with original(**kwargs):
                        yield
                except sqlite3.OperationalError as error:
                    errors.append(error.sqlite_errorcode)
                    writer.rollback()
                    raise

            with patch.object(admission.service, '_transaction', side_effect=release_writer_after_busy) as tx:
                with self.assertRaises(AccessDenied):
                    with admission.attempt('192.0.2.1', MEMBER):
                        writer.execute('BEGIN IMMEDIATE')
                        raise AccessDenied('Access denied')
            self.assertEqual(errors, [sqlite3.SQLITE_BUSY])
            self.assertEqual(tx.call_count, 3)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM access_kdf_slot').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT MAX(attempts) FROM access_attempts').fetchone()[0], 1)
            self.assertFalse(db.in_transaction)

    def test_cleanup_retry_exhaustion_leaves_the_claim_closed(self):
        with self.cleanup_connections() as (admission, db, writer):
            with patch.object(admission.service, '_transaction', wraps=admission.service._transaction) as tx:
                with self.assertRaises(sqlite3.OperationalError) as failed:
                    with admission.attempt('192.0.2.1', MEMBER):
                        claim, = db.execute('SELECT claim FROM access_kdf_slot').fetchone()
                        writer.execute('BEGIN IMMEDIATE')
            self.assertEqual(failed.exception.sqlite_errorcode, sqlite3.SQLITE_BUSY)
            self.assertEqual(tx.call_count, 3)
            writer.rollback()
            self.assertEqual(db.execute('SELECT claim FROM access_kdf_slot').fetchone(), (claim,))
            with self.assertRaises(AdmissionDenied):
                with admission.attempt('192.0.2.2', NEW):
                    self.fail('An unreleased claim must deny new KDF work')

    def test_cleanup_does_not_retry_an_untagged_operational_error(self):
        with patch.object(self.service, '_transaction', wraps=self.service._transaction) as tx:
            with self.assertRaises(sqlite3.OperationalError):
                with self.admission.attempt('192.0.2.1', MEMBER):
                    tx.side_effect = sqlite3.OperationalError('database is locked')
        self.assertEqual(tx.call_count, 2)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM access_kdf_slot').fetchone()[0], 1)

    def test_cleanup_only_deletes_its_own_claim(self):
        with self.admission.attempt('192.0.2.1', MEMBER):
            self.db.execute("UPDATE access_kdf_slot SET claim='synthetic-replacement' WHERE id=1")
            self.db.commit()
        self.assertEqual(self.db.execute('SELECT claim FROM access_kdf_slot').fetchone(),
                         ('synthetic-replacement',))

    def test_missing_migration_fails_closed(self):
        self.db.execute('DROP TABLE access_admission_key')
        self.db.commit()
        with self.assertRaises(sqlite3.OperationalError):
            self.attempt()
        self.assertFalse(self.db.in_transaction)

    def test_migration_additive_and_failure_rolls_back(self):
        with database() as conn:
            before = conn.execute('SELECT * FROM assets ORDER BY id').fetchall()
            conn.execute('BEGIN')
            apply_schema(conn.execute)
            self.assertEqual(conn.execute('SELECT * FROM assets ORDER BY id').fetchall(), before)
            self.assertEqual(conn.execute('SELECT count(*) FROM access_accounts').fetchone()[0], 0)
            conn.rollback()
            self.assertEqual(conn.execute("SELECT count(*) FROM sqlite_master WHERE name='access_attempts'").fetchone()[0], 0)
            conn.execute('BEGIN')
            for statement in STATEMENTS[:2]:
                conn.execute(statement)
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute(STATEMENTS[0])
            conn.rollback()
            self.assertEqual(conn.execute("SELECT count(*) FROM sqlite_master WHERE name='access_admission_key'").fetchone()[0], 0)
        conn.close()

    def test_migration_wrapper_uses_real_sql_but_is_not_an_alembic_rehearsal(self):
        spec = importlib.util.spec_from_file_location('admission_migration', ROOT / 'backend/migrations/versions/f4c1a8d2e703_access_admission.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        conn = database()
        self.addCleanup(conn.close)
        bind = SimpleNamespace(dialect=SimpleNamespace(name='sqlite'),
                               connection=SimpleNamespace(driver_connection=conn), exec_driver_sql=conn.execute)
        with patch.dict(sys.modules, {'alembic': SimpleNamespace(op=SimpleNamespace(get_bind=lambda: bind)),
                                      'app.access.admission': sys.modules['access.admission']}):
            module.upgrade()
        self.assertTrue(conn.in_transaction)
        self.assertEqual(len(conn.execute('SELECT secret FROM access_admission_key').fetchone()[0]), 32)
        conn.rollback()
        self.assertEqual(module.down_revision, 'e3a9b1c7d402')
        with self.assertRaises(RuntimeError):
            module.downgrade()


class TransportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.template = database()
        cls.template.execute('BEGIN')
        apply_schema(cls.template.execute)
        cls.template.commit()
        cls.owner_id = bootstrap_owner(cls.template, phone=OWNER, password=PASSWORD, library_id='family-a')
        service = AccessService(cls.template, clock=lambda: NOW)
        cls.owner_token = service.login(OWNER, PASSWORD)
        cls.code = service.invite(cls.owner_token, 'family-a', MEMBER)
        cls.member_token = service.register(MEMBER, PASSWORD, cls.code, 'Synthetic Member')
        cls.member_id = service.profile(cls.member_token)['account_id']

    @classmethod
    def tearDownClass(cls):
        cls.template.close()

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / 'synthetic.sqlite'
        seed = sqlite3.connect(self.path)
        self.template.backup(seed)
        seed.close()
        self.now = NOW
        self.runtime = AccessRuntime(self.connection, ORIGIN, clock=lambda: self.now)
        app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
        app.state.access_runtime = self.runtime
        app.include_router(router)
        self.app = app
        self.client = TestClient(app, base_url=ORIGIN, client=('192.0.2.10', 12345))
        self.client.headers['Sec-Fetch-Site'] = 'same-origin'
        self.addCleanup(self.client.close)
        for target in ('socket.socket.bind', 'socket.socket.connect', 'subprocess.Popen', 'os.system'):
            guard = patch(target, side_effect=AssertionError('External I/O forbidden'))
            guard.start()
            self.addCleanup(guard.stop)

    @contextmanager
    def connection(self):
        conn = sqlite3.connect(self.path)
        conn.execute('PRAGMA foreign_keys=ON')
        try:
            yield conn
        finally:
            conn.close()

    def mutate(self, sql, args=()):
        with self.connection() as conn:
            conn.execute(sql, args)
            conn.commit()

    def bearer(self, token=None):
        return {'Authorization': 'Bearer ' + (token or self.member_token)}

    def login(self, mode='native', **kwargs):
        body = {'phone': MEMBER, 'password': PASSWORD, 'transport': mode}
        return self.client.post('/auth/login', json=body, **kwargs)

    def test_native_login_session_and_logout_use_real_session_rows(self):
        response = self.login()
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('set-cookie', response.headers)
        token = response.json()['access_token']
        self.assertEqual(response.json()['token_type'], 'Bearer')
        self.assertNotEqual(token, self.member_token)
        response = self.client.get('/auth/session', headers=self.bearer(token))
        self.assertEqual(response.json()['account_id'], self.member_id)
        self.assertNotIn('csrf_token', response.json())
        with self.connection() as conn:
            dump = '\n'.join(conn.iterdump())
            self.assertIn(session_digest(token), dump)
            self.assertNotIn(token, dump)
            self.assertNotIn(PASSWORD, dump)
        self.assertEqual(self.client.post('/auth/logout', headers=self.bearer(token)).status_code, 200)
        self.assertEqual(self.client.get('/auth/session', headers=self.bearer(token)).status_code, 401)

    def test_web_cookie_csrf_logout_and_no_session_token_in_json(self):
        response = self.login('web', headers={'Origin': ORIGIN})
        self.assertEqual(response.status_code, 200)
        cookie = response.headers['set-cookie']
        for attribute in ('Secure', 'HttpOnly', 'SameSite=strict', 'Path=/', 'Max-Age=86400'):
            self.assertIn(attribute, cookie)
        self.assertNotIn('Domain=', cookie)
        token = self.client.cookies.get(COOKIE)
        self.assertNotIn(token, response.text)
        csrf = response.json()['csrf_token']
        self.assertEqual(csrf, csrf_token(token))
        self.assertEqual(self.client.get('/auth/session').json()['csrf_token'], csrf)
        for headers in ({}, {'Origin': ORIGIN}, {'X-CSRF-Token': csrf},
                        {'Origin': 'https://evil.test', 'X-CSRF-Token': csrf},
                        {'Origin': ORIGIN, 'X-CSRF-Token': 'bad'}):
            self.assertEqual(self.client.post('/auth/logout', headers=headers).status_code, 403)
        self.assertEqual(self.client.get('/auth/session').status_code, 200)
        response = self.client.post('/auth/logout', headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf})
        self.assertEqual(response.status_code, 200)
        self.assertIn('Max-Age=0', response.headers['set-cookie'])
        self.assertEqual(self.client.get('/auth/session').status_code, 401)

    def test_cookie_reads_need_positive_same_origin_signal_but_native_does_not(self):
        self.client.cookies.set(COOKIE, self.member_token)
        del self.client.headers['Sec-Fetch-Site']
        for headers in ({}, {'Sec-Fetch-Site':'none'}, {'Sec-Fetch-Site':'same-site'},
                        {'Referer':'https://sibling.photohouse.test/'}):
            self.assertEqual(self.client.get('/auth/session',headers=headers).status_code,403)
        self.assertEqual(self.client.get('/auth/session',headers={'Origin':ORIGIN}).status_code,200)
        self.assertEqual(self.client.get('/auth/session',headers={'Sec-Fetch-Site':'same-origin'}).status_code,200)
        self.client.cookies.clear()
        self.assertEqual(self.client.get('/auth/session',headers=self.bearer()).status_code,200)

    def test_expired_web_session_clears_cookie_before_retrying_login(self):
        response = self.login('web', headers={'Origin': ORIGIN})
        self.assertEqual(response.status_code, 200)
        self.mutate('UPDATE access_sessions SET expires_at=0')
        response = self.client.get('/auth/session')
        self.assertEqual(response.status_code, 401)
        self.assertIn('Max-Age=0', response.headers['set-cookie'])
        self.assertIn('HttpOnly', response.headers['set-cookie'])
        self.assertFalse(self.client.cookies)
        self.assertEqual(self.login('web', headers={'Origin': ORIGIN}).status_code, 200)

    def test_profile_available_uses_server_time_and_library_state(self):
        def available():
            return self.client.get('/auth/session', headers=self.bearer()).json()['memberships'][0]['available']
        self.assertTrue(available())
        self.mutate("UPDATE access_libraries SET state='closed'")
        self.assertFalse(available())
        self.mutate("UPDATE access_libraries SET state='active'")
        self.mutate('UPDATE access_memberships SET expires_at=? WHERE account_id=?', (NOW,self.member_id))
        self.assertFalse(available())
        self.mutate('UPDATE access_memberships SET expires_at=NULL WHERE account_id=?', (self.member_id,))
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.member_id,))
        self.assertFalse(available())

    def test_web_login_csrf_native_origin_and_session_overwrite_rejected(self):
        self.assertEqual(self.login('web').status_code, 403)
        self.assertEqual(self.login('native', headers={'Origin': ORIGIN}).status_code, 403)
        self.assertEqual(self.login('web', headers={'Origin': 'https://evil.test'}).status_code, 403)
        self.assertEqual(self.login(headers=self.bearer()).status_code, 401)
        self.client.cookies.set(COOKIE, self.member_token)
        self.assertEqual(self.login('web', headers={'Origin': ORIGIN}).status_code, 401)

    def test_registration_invitation_and_password_flow(self):
        invite = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token), json={'phone': NEW})
        self.assertEqual(invite.status_code, 201)
        code = invite.json()['code']
        body = {'phone': NEW, 'password': PASSWORD, 'code': code, 'transport': 'native',
                'name': 'Synthetic Member'}
        response = self.client.post('/auth/register', json=body)
        self.assertEqual(response.status_code, 201)
        token = response.json()['access_token']
        profile = self.client.get('/auth/session', headers=self.bearer(token)).json()
        self.assertEqual(profile['memberships'][0]['status'], 'approved')
        self.assertEqual(profile['memberships'][0]['role'], 'viewer')
        self.assertEqual(profile['memberships'][0]['originals'], 0)
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 401)
        # Existing account cannot use registration to replace its password.
        body['password'] = 'Attacker selected passphrase'
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 401)
        signed_in = self.client.post('/auth/login', json={'phone': NEW, 'password': PASSWORD, 'transport': 'native'})
        self.assertEqual(signed_in.status_code, 200)

    def test_no_invitation_no_signup_and_weak_password_does_not_consume(self):
        body = {'phone': NEW, 'password': PASSWORD, 'code': 'a' * 32, 'transport': 'native',
                'name': 'Synthetic Member'}
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 401)
        code = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token), json={'phone': NEW}).json()['code']
        body.update(code=code, password='short')
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 401)
        body['password'] = PASSWORD
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 201)

    def test_invites_require_owner_and_cancelled_codes_fail(self):
        for headers in ({}, self.bearer()):
            self.assertEqual(self.client.post('/libraries/family-a/invitations', headers=headers, json={'phone': NEW}).status_code, 401)
        self.assertEqual(self.client.post('/libraries/family-b/invitations', headers=self.bearer(self.owner_token), json={'phone': NEW}).status_code, 401)
        response = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token), json={'phone': NEW})
        code = response.json()['code']
        self.assertEqual(self.client.post('/libraries/family-a/invitations/cancel', headers=self.bearer(), json={'code': code}).status_code, 401)
        self.assertEqual(self.client.post('/libraries/family-a/invitations/cancel', headers=self.bearer(self.owner_token), json={'code': code}).status_code, 200)
        self.assertEqual(self.client.post('/auth/register', json={'phone': NEW, 'password': PASSWORD, 'code': code, 'transport': 'native',
            'name': 'Synthetic Member'}).status_code, 401)

    def test_invitation_role_is_strict_and_only_the_owner_can_select_it(self):
        owner = self.bearer(self.owner_token)
        path = '/libraries/family-a/invitations'
        for role in ('owner', 'Contributor', 'contributor ', '', None, True, 1, ['viewer'], {'role': 'viewer'}):
            with self.subTest(role=role):
                response = self.client.post(path, headers=owner, json={'phone': NEW, 'role': role})
                self.assertEqual((response.status_code, response.json()), (400, {'detail': 'Invalid request'}))
        response = self.client.post(path, headers={**owner, 'Content-Type': 'application/json'},
            content=f'{{"phone":"{NEW}","role":"viewer","role":"contributor"}}')
        self.assertEqual(response.status_code, 400)
        contributor = {'phone': NEW, 'role': 'contributor'}
        for headers in ({}, self.bearer()):
            self.assertEqual(self.client.post(path, headers=headers, json=contributor).status_code, 401)
        other_path = '/libraries/family-b/invitations'
        self.assertEqual(self.client.post(other_path, headers=owner, json=contributor).status_code, 401)
        self.assertEqual(self.client.post(path, headers=owner, json=contributor | {'phone': MEMBER}).status_code, 409)
        with self.connection() as conn:
            self.assertIsNone(conn.execute('SELECT 1 FROM access_invitations WHERE target_phone=?', (NEW,)).fetchone())

        # Web must still use cookie plus CSRF to issue a code. The creation receipt keeps its wire shape.
        self.client.cookies.set(COOKIE, self.owner_token)
        self.assertEqual(self.client.post(path, headers={'Origin': ORIGIN}, json=contributor).status_code, 403)
        issued = self.client.post(path, headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf_token(self.owner_token)},
                                  json=contributor)
        self.assertEqual(issued.status_code, 201)
        self.assertEqual(set(issued.json()), {'code', 'expires_in'})
        self.assertEqual(issued.json()['expires_in'], 86400)
        self.assertRegex(issued.json()['code'], r'^[0-9a-f]{8}(?:-[0-9a-f]{8}){3}$')
        self.assertEqual(issued.headers['cache-control'], 'no-store')
        self.client.cookies.clear()
        body = {'phone': NEW, 'password': PASSWORD, 'code': issued.json()['code'], 'transport': 'native',
                'name': 'Synthetic Contributor'}
        denied = self.client.post('/auth/register', json=body | {'phone': '+12025550109'})
        self.assertEqual((denied.status_code, denied.json()), (401, {'detail': 'Access denied'}))
        self.assertEqual(self.client.post('/auth/register', json=body | {'role': 'contributor'}).status_code, 400)
        registered = self.client.post('/auth/register', json=body)
        self.assertEqual(registered.status_code, 201)
        headers = self.bearer(registered.json()['access_token'])
        member = self.client.get('/auth/session', headers=headers).json()['memberships'][0]
        self.assertEqual((member['role'], member['originals']), ('contributor', 0))
        self.assertEqual(self.client.post(path, headers=headers, json=contributor).status_code, 401)
        self.assertEqual(self.client.post('/auth/register', json=body).status_code, 401)

    def test_pending_invitation_cancellation_is_owner_and_phone_scoped(self):
        owner = self.bearer(self.owner_token)
        invitations = '/libraries/family-a/invitations'
        cancel = invitations + '/cancel'
        invited_other = '+12025550199'
        first = self.client.post(invitations, headers=owner, json={'phone': NEW}).json()['code']
        other = self.client.post(invitations, headers=owner, json={'phone': invited_other}).json()['code']
        self.assertEqual(self.client.post(cancel, headers=self.bearer(), json={'phone': NEW}).status_code, 401)
        self.assertEqual(self.client.post('/libraries/family-b/invitations/cancel', headers=owner,
                                          json={'phone': NEW}).status_code, 401)
        for payload in ({}, {'phone': NEW, 'code': first}):
            self.assertEqual(self.client.post(cancel, headers=owner, json=payload).status_code, 400)
        accepted = self.client.post(cancel, headers=owner, json={'phone': NEW})
        self.assertEqual(accepted.status_code, 200)
        for target in (NEW, MEMBER):
            later = self.client.post(cancel, headers=owner, json={'phone': target})
            self.assertEqual((later.status_code, later.json()), (200, {'ok': True}))
        self.assertEqual(accepted.json(), later.json())
        self.assertEqual(self.client.get('/auth/session', headers=self.bearer()).json()['memberships'][0]['status'], 'approved')
        child = {'password': PASSWORD, 'transport': 'native', 'name': 'Synthetic Member'}
        self.assertEqual(self.client.post('/auth/register', json=child | {'phone': NEW, 'code': first}).status_code, 401)
        self.assertEqual(self.client.post('/auth/register', json=child | {'phone': invited_other, 'code': other}).status_code, 201)

    def test_existing_member_accepts_fresh_invitation_only_after_login(self):
        self.mutate("UPDATE access_memberships SET status='revoked',revision=revision+1 WHERE account_id=?", (self.member_id,))
        code = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token), json={'phone': MEMBER}).json()['code']
        self.assertEqual(self.client.post('/auth/invitations/accept', json={'code': code}).status_code, 401)
        self.assertEqual(self.client.post('/auth/invitations/accept', headers=self.bearer(self.owner_token), json={'code': code}).status_code, 401)
        accepted = self.client.post('/auth/invitations/accept', headers=self.bearer(), json={'code': code})
        self.assertEqual((accepted.status_code, accepted.json()), (200, {'ok': True}))
        self.assertEqual(self.client.post('/auth/invitations/accept', headers=self.bearer(), json={'code': code}).status_code, 401)

    def test_web_invitation_view_returns_only_the_consumed_library_and_cannot_replay(self):
        for role in ('viewer', 'contributor'):
            with self.subTest(role=role):
                library_id = 'joined-' + role
                self.mutate('INSERT INTO access_libraries(id,bootstrap_operator) VALUES (?,?)',
                            (library_id, self.owner_id))
                self.mutate('''INSERT INTO access_memberships
                    (account_id,library_id,status,role,revision,approved_by)
                    VALUES (?,?,'approved','owner',1,?)''',
                    (self.owner_id, library_id, self.owner_id))
                issued = self.client.post(f'/libraries/{library_id}/invitations',
                    headers=self.bearer(self.owner_token), json={'phone': MEMBER, 'role': role})
                self.assertEqual(issued.status_code, 201)
                body = {'code': issued.json()['code']}
                self.client.cookies.set(COOKIE, self.member_token)
                headers = {'Origin': ORIGIN, 'X-CSRF-Token': csrf_token(self.member_token),
                           'X-PhotoHouse-Invitation-View': 'joined-library'}
                accepted = self.client.post('/auth/invitations/accept', headers=headers, json=body)
                self.assertEqual((accepted.status_code, accepted.json()),
                                 (200, {'ok': True, 'library_id': library_id}))
                self.assertEqual(accepted.headers['cache-control'], 'no-store')
                replay = self.client.post('/auth/invitations/accept', headers=headers, json=body)
                self.assertEqual((replay.status_code, replay.json()), (401, {'detail': 'Access denied'}))
                with self.connection() as conn:
                    self.assertEqual(conn.execute('''SELECT status,role,revision FROM access_memberships
                        WHERE account_id=? AND library_id=?''', (self.member_id, library_id)).fetchone(),
                        ('approved', role, 1))
                    self.assertEqual(conn.execute('''SELECT count(*) FROM access_audit
                        WHERE action='accept_invitation' AND library_id=?''', (library_id,)).fetchone()[0], 1)
                self.client.cookies.clear()

    def test_web_invitation_accept_without_view_preserves_original_response(self):
        self.mutate("UPDATE access_memberships SET status='revoked',revision=revision+1 WHERE account_id=?",
                    (self.member_id,))
        code = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token),
                                json={'phone': MEMBER}).json()['code']
        self.client.cookies.set(COOKIE, self.member_token)
        accepted = self.client.post('/auth/invitations/accept', json={'code': code},
            headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf_token(self.member_token)})
        self.assertEqual((accepted.status_code, accepted.json()), (200, {'ok': True}))

    def test_invitation_view_invalid_duplicate_and_native_headers_do_not_consume(self):
        self.mutate("UPDATE access_memberships SET status='revoked',revision=revision+1 WHERE account_id=?",
                    (self.member_id,))
        code = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token),
                                json={'phone': MEMBER}).json()['code']
        path, body = '/auth/invitations/accept', {'code': code}
        native = self.client.post(path, headers={**self.bearer(),
            'X-PhotoHouse-Invitation-View': 'joined-library'}, json=body)
        self.assertEqual((native.status_code, native.json()), (400, {'detail': 'Invalid request'}))
        self.client.cookies.set(COOKIE, self.member_token)
        web = [('Origin', ORIGIN), ('X-CSRF-Token', csrf_token(self.member_token))]
        invalid = [[('X-PhotoHouse-Invitation-View', value)]
                   for value in ('', 'navigation', 'Joined-Library', 'joined-library ',
                                 'joined-library, joined-library')]
        invalid += [[('X-PhotoHouse-Invitation-View', 'joined-library'),
                     ('X-PhotoHouse-Invitation-View', second)] for second in ('joined-library', 'other')]
        for headers in invalid:
            with self.subTest(headers=headers):
                denied = self.client.post(path, headers=web + headers, json=body)
                self.assertEqual((denied.status_code, denied.json()), (400, {'detail': 'Invalid request'}))
        with self.connection() as conn:
            self.assertEqual(conn.execute('''SELECT consumed FROM access_invitations
                WHERE target_phone=? AND target_revision=2 AND cancelled=0''', (MEMBER,)).fetchone(), (0,))
            self.assertEqual(conn.execute('''SELECT status,revision FROM access_memberships
                WHERE account_id=? AND library_id='family-a' ''', (self.member_id,)).fetchone(), ('revoked', 2))
        accepted = self.client.post(path, headers=web + [('X-PhotoHouse-Invitation-View', 'joined-library')],
                                    json=body)
        self.assertEqual((accepted.status_code, accepted.json()), (200, {'ok': True, 'library_id': 'family-a'}))

    def test_invitation_view_preserves_csrf_target_and_body_rejection_without_disclosure(self):
        self.mutate("UPDATE access_memberships SET status='revoked',revision=revision+1 WHERE account_id=?",
                    (self.member_id,))
        code = self.client.post('/libraries/family-a/invitations', headers=self.bearer(self.owner_token),
                                json={'phone': MEMBER, 'role': 'contributor'}).json()['code']
        path, body = '/auth/invitations/accept', {'code': code}
        view = {'X-PhotoHouse-Invitation-View': 'joined-library', 'Origin': ORIGIN}
        self.client.cookies.set(COOKIE, self.owner_token)
        wrong_target = self.client.post(path, headers={**view, 'X-CSRF-Token': csrf_token(self.owner_token)}, json=body)
        self.assertEqual((wrong_target.status_code, wrong_target.json()), (401, {'detail': 'Access denied'}))
        self.client.cookies.set(COOKIE, self.member_token)
        self.assertEqual(self.client.post(path, headers=view, json=body).status_code, 403)
        headers = {**view, 'X-CSRF-Token': csrf_token(self.member_token)}
        for payload, status in (({'code': 'a' * 32}, 401), (body | {'library_id': 'family-b'}, 400),
                                (body | {'role': 'owner'}, 400)):
            denied = self.client.post(path, headers=headers, json=payload)
            self.assertEqual(denied.status_code, status)
            self.assertNotIn('library_id', denied.json())
        with self.connection() as conn:
            self.assertEqual(conn.execute('''SELECT consumed FROM access_invitations
                WHERE target_phone=? AND target_revision=2 AND cancelled=0''', (MEMBER,)).fetchone(), (0,))
        accepted = self.client.post(path, headers=headers, json=body)
        self.assertEqual((accepted.status_code, accepted.json()), (200, {'ok': True, 'library_id': 'family-a'}))
        member = self.client.get('/auth/session').json()['memberships'][0]
        self.assertEqual((member['status'], member['role'], member['revision'], member['originals']),
                         ('approved', 'contributor', 3, 0))

    def test_existing_account_cannot_override_contributor_role_when_accepting(self):
        self.mutate("UPDATE access_memberships SET status='revoked',revision=revision+1 WHERE account_id=?",
                    (self.member_id,))
        owner = self.bearer(self.owner_token)
        issued = self.client.post('/libraries/family-a/invitations', headers=owner,
                                  json={'phone': MEMBER, 'role': 'contributor'})
        self.assertEqual(issued.status_code, 201)
        body = {'code': issued.json()['code']}
        path = '/auth/invitations/accept'
        self.assertEqual(self.client.post(path, headers=self.bearer(), json=body | {'role': 'owner'}).status_code, 400)
        self.assertEqual(self.client.post(path, headers=owner, json=body).status_code, 401)
        accepted = self.client.post(path, headers=self.bearer(), json=body)
        self.assertEqual((accepted.status_code, accepted.json()), (200, {'ok': True}))
        member = self.client.get('/auth/session', headers=self.bearer()).json()['memberships'][0]
        self.assertEqual((member['status'], member['role'], member['revision'], member['originals']),
                         ('approved', 'contributor', 3, 0))
        self.assertEqual(self.client.post(path, headers=self.bearer(), json=body).status_code, 401)

    def test_session_disable_expiry_and_revoked_membership_readback(self):
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.member_id,))
        self.assertEqual(self.client.get('/auth/session', headers=self.bearer()).json()['memberships'][0]['status'], 'revoked')
        self.mutate("UPDATE access_accounts SET state='disabled' WHERE id=?", (self.member_id,))
        self.assertEqual(self.client.get('/auth/session', headers=self.bearer()).status_code, 401)
        self.mutate("UPDATE access_accounts SET state='active' WHERE id=?", (self.member_id,))
        self.now = NOW + 86400
        self.assertEqual(self.client.get('/auth/session', headers=self.bearer()).status_code, 401)

    def test_ambiguous_malformed_and_browser_bearer_credentials_rejected(self):
        for headers in ({'Authorization': 'Basic anything'}, {'Authorization': 'Bearer bad'},
                        {**self.bearer(), 'Cookie': f'{COOKIE}={self.member_token}'},
                        {'Cookie': f'{COOKIE}={self.member_token}; {COOKIE}={self.owner_token}'},
                        {**self.bearer(), 'Origin': ORIGIN},
                        [('Authorization', 'Bearer ' + self.member_token), ('Authorization', 'Bearer ' + self.owner_token)]):
            with self.subTest(headers=headers):
                self.assertIn(self.client.get('/auth/session', headers=headers).status_code, (400, 401))

    def test_limits_persist_across_requests_and_forwarded_header_changes_before_kdf(self):
        # Counters are real SQL. Prevent actual KDF here to prove admission order.
        with patch('access.service.verify_password', return_value=False) as kdf:
            for i in range(6):
                self.assertEqual(self.login(headers={'X-Forwarded-For': f'198.51.100.{i+1}'}).status_code, 401)
            self.assertEqual(kdf.call_count, 6)
            response = self.login(headers={'X-Forwarded-For': '203.0.113.20'})
            self.assertEqual(response.status_code, 429)
            self.assertEqual(kdf.call_count, 6)
            self.app.state.access_runtime = AccessRuntime(self.connection, ORIGIN, clock=lambda: self.now)
            self.assertEqual(self.login().status_code, 429)
            # Registration shares the same account budget and must not reach hash.
            with patch('access.service.hash_password', side_effect=AssertionError('KDF bypass')):
                response = self.client.post('/auth/register', json={'phone': MEMBER, 'password': PASSWORD, 'code': 'a' * 32, 'transport': 'native',
                    'name': 'Synthetic Member'})
                self.assertEqual(response.status_code, 429)

    def test_busy_slot_denies_before_password_work_and_does_not_steal_claim(self):
        self.mutate("INSERT INTO access_kdf_slot VALUES (1,'synthetic-other-worker')")
        with patch('access.service.verify_password', side_effect=AssertionError('KDF bypass')):
            self.assertEqual(self.login().status_code, 429)
        with self.connection() as conn:
            self.assertEqual(conn.execute('SELECT claim FROM access_kdf_slot').fetchone()[0], 'synthetic-other-worker')

    def test_forwarded_headers_cannot_evade_source_budget_with_different_accounts(self):
        with patch('access.service.verify_password', return_value=False) as kdf:
            for i in range(21):
                response = self.client.post('/auth/login',
                    json={'phone': f'+1202555{i:04d}', 'password': PASSWORD, 'transport': 'native'},
                    headers={'X-Forwarded-For': f'198.51.100.{i+1}', 'Forwarded': f'for=198.51.100.{i+1}'})
                self.assertEqual(response.status_code, 401 if i < 20 else 429)
            self.assertEqual(kdf.call_count, 20)

    def test_cookie_invitation_writes_require_csrf_before_domain_changes(self):
        self.client.cookies.set(COOKIE, self.owner_token)
        with patch.object(AccessRuntime, 'call', side_effect=AssertionError('Domain call before CSRF')):
            for path, body in (('/libraries/family-a/invitations', {'phone': NEW}),
                               ('/libraries/family-a/invitations/cancel', {'code': self.code}),
                               ('/auth/invitations/accept', {'code': self.code})):
                self.assertEqual(self.client.post(path, json=body, headers={'Origin': ORIGIN}).status_code, 403)
        response = self.client.post('/libraries/family-a/invitations', json={'phone': NEW},
            headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf_token(self.owner_token)})
        self.assertEqual(response.status_code, 201)

    def test_unexpected_adapter_failure_does_not_echo_private_exception(self):
        with patch.object(AccessRuntime, 'call', side_effect=RuntimeError(PASSWORD)):
            response = self.login()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {'detail': 'Access unavailable'})
        self.assertEqual(response.headers['cache-control'], 'no-store')

    def test_uniform_login_denials(self):
        results = []
        for phone, password in ((MEMBER, 'Incorrect passphrase'), (NEW, PASSWORD), ('invalid', PASSWORD)):
            response = self.client.post('/auth/login', json={'phone': phone, 'password': password, 'transport': 'native'})
            results.append((response.status_code, response.json()))
        self.assertEqual(results, [(401, {'detail': 'Access denied'})] * 3)

    def test_size_type_duplicate_field_and_surrogate_input_denied_without_echo(self):
        bodies = ['x' * 2049, '{', '[]', '{"phone":"a","phone":"b"}',
                  '{"phone":"\\ud800","password":"p","transport":"native"}',
                  json.dumps({'phone': MEMBER, 'password': PASSWORD, 'transport': 'native', 'owner': True}),
                  json.dumps({'phone': MEMBER, 'password': [PASSWORD], 'transport': 'native'})]
        with patch('access.service.verify_password', side_effect=AssertionError('KDF bypass')):
            for body in bodies:
                response = self.client.post('/auth/login', content=body, headers={'Content-Type': 'application/json'})
                self.assertIn(response.status_code, (400, 413))
                self.assertNotIn(PASSWORD, response.text)
            response = self.client.post('/auth/login', content='{}', headers={'Content-Type': 'application/json', 'Content-Encoding': 'gzip'})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(self.client.post('/auth/login', data={'phone': MEMBER}).status_code, 400)

    def test_stream_limit_applies_without_content_length(self):
        response = self.client.post('/auth/login', content=iter([b' ' * 1024, b'x' * 1025]), headers={'Content-Type': 'application/json'})
        self.assertEqual(response.status_code, 413)

    def test_origin_host_scheme_query_and_fetch_site_fail_closed(self):
        for path, headers in (('/auth/session?token=synthetic', self.bearer()),
                              ('/auth/session', {**self.bearer(), 'Host': 'evil.test'}),
                              ('http://photohouse.test/auth/session', self.bearer()),
                              ('/auth/session', {**self.bearer(), 'Sec-Fetch-Site': 'cross-site'})):
            self.assertIn(self.client.get(path, headers=headers).status_code, (400, 403))
        with self.assertRaises(ValueError):
            AccessRuntime(self.connection, 'http://photohouse.test')

    def test_missing_runtime_and_migration_deny_without_fallback(self):
        self.app.state.access_runtime = None
        self.assertEqual(self.login().status_code, 503)
        self.app.state.access_runtime = self.runtime
        self.mutate('DROP TABLE access_attempts')
        self.assertEqual(self.login().status_code, 503)
        with self.connection() as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM sqlite_master WHERE name='access_attempts'").fetchone()[0], 0)

    def test_account_responses_never_cache_or_echo_credentials(self):
        responses = [self.client.get('/auth/session'), self.login(),
                     self.client.post('/auth/login', content='bad', headers={'Content-Type': 'application/json'}),
                     self.client.post('/libraries/family-b/invitations', headers=self.bearer(), json={'phone': NEW})]
        for response in responses:
            self.assertEqual(response.headers['cache-control'], 'no-store')
            self.assertEqual(response.headers['referrer-policy'], 'no-referrer')
            self.assertNotIn(PASSWORD, response.text)
            self.assertNotIn(self.member_token, response.text)
            self.assertNotIn('access-control-allow-origin', response.headers)

    def test_runtime_account_router_matches_inventory(self):
        inventory = json.loads((ROOT / 'docs/security/route_capabilities.json').read_text())
        expected = {(r['method'], r['path']) for r in inventory['routes'] if r['source'] == 'backend/app/access/transport.py'}
        actual = {(method, route.path) for route in self.app.routes for method in route.methods}
        self.assertEqual(actual, expected)
        self.assertEqual(len(actual), 7)


if __name__ == '__main__':
    unittest.main()
