"""In-process security checks for private assistant history/preferences."""
from contextlib import closing, contextmanager
import asyncio
from datetime import datetime
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from fastapi.testclient import TestClient
from starlette.requests import Request
from app.access.transport import AccessRuntime, COOKIE, TransportError, csrf_token
from app.access.assistant_workspace_store import (AssistantWorkspaceStore, initialize,
                                                   WorkspaceStoreUnavailable)
from app.access.runtime import RuntimeConfiguration
from app.main import create_app
from phone_discovery_fixture import create, TOKEN, SECOND, NOW
from app.access import assistant_workspace_transport as workspace_transport

ORIGIN = 'https://photohouse.example.test'
BASE = '/assistant/workspace/v1'
THREAD_MATCH = 'X-PhotoHouse-Thread-Match'
THREAD_SEARCH_VERSION = 'X-PhotoHouse-Thread-Search-Version'


class AssistantWorkspaceHttpTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.database = self.root / 'synthetic.sqlite'
        with closing(sqlite3.connect(self.database)) as connection, connection:
            create(connection)
        self.now = [NOW]
        self.workspace_path = self.root / 'assistant-workspace.sqlite'
        self.store = initialize(self.workspace_path, clock=lambda: self.now[0])
        self.access = AccessRuntime(self.connection, ORIGIN, clock=lambda: self.now[0])
        self.app = create_app(access_runtime=self.access, assistant_enabled=True,
                              assistant_workspace_store=self.store)
        self.client = TestClient(self.app, base_url=ORIGIN)
        self.addCleanup(self.client.close)
        self.auth = {'Authorization': 'Bearer ' + TOKEN}

    @contextmanager
    def connection(self):
        connection = sqlite3.connect(self.database, timeout=.25)
        connection.execute('PRAGMA foreign_keys=ON')
        connection.execute('PRAGMA query_only=ON')
        try:
            yield connection
        finally:
            connection.close()

    def update(self, sql, params=()):
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(sql, params)

    def request(self, method, path, *, body=None, headers=None, raw=None):
        if headers is None:
            headers = self.auth
        if raw is not None:
            headers = dict(headers, **{'Content-Type': 'application/json'})
            return self.client.request(method, BASE + path, content=raw, headers=headers)
        return self.client.request(method, BASE + path, json=body, headers=headers)

    def test_request_body_rejects_framing_mismatch_and_times_out_without_waiting(self):
        async def request_for(body, content_length):
            messages = iter([{'type': 'http.request', 'body': body, 'more_body': False}])

            async def receive():
                try:
                    return next(messages)
                except StopIteration:
                    return {'type': 'http.disconnect'}

            return Request({'type': 'http', 'method': 'POST', 'path': '/test',
                'headers': [(b'content-type', b'application/json'),
                            (b'content-length', str(content_length).encode())],
                'query_string': b'', 'server': ('photohouse.example.test', 443),
                'client': ('127.0.0.1', 12345), 'scheme': 'https', 'http_version': '1.1'}, receive)

        mismatched = asyncio.run(request_for(b'{"library_id":"family-a"}', 100))
        with self.assertRaises(workspace_transport.WorkspaceInvalid):
            asyncio.run(workspace_transport._body(mismatched, {'library_id'}))

        class ImmediateTimeout:
            async def __aenter__(self):
                raise TimeoutError()

            async def __aexit__(self, *_args):
                return False

        stalled_body = b'{"library_id":"family-a"}'
        stalled = asyncio.run(request_for(stalled_body, len(stalled_body)))
        with patch.object(workspace_transport.asyncio, 'timeout',
                          side_effect=lambda _seconds: ImmediateTimeout()):
            with self.assertRaises(TransportError) as raised:
                asyncio.run(workspace_transport._body(stalled, {'library_id'}))
        self.assertEqual(raised.exception.status, 408)

    def test_thread_paging_is_opt_in_and_remains_private(self):
        older = self.store.create_thread('one','family-a')['thread_id']
        self.now[0] += 1
        newer = self.store.create_thread('one','family-a')['thread_id']
        self.store.create_thread('other','family-a')
        path = '/threads?library_id=family-a&limit=1'
        headers = self.auth | {'X-PhotoHouse-Thread-Page-Version':'1'}
        legacy = self.request('GET',path).json()
        self.assertEqual(set(legacy), {'version','threads'})
        page = self.request('GET',path,headers=headers)
        self.assertEqual(page.status_code,200,page.text)
        self.assertEqual(page.headers['cache-control'],'no-store')
        self.assertIs(page.json()['has_more'], True)
        anchor = page.json()['threads'][0]
        self.assertEqual(anchor['thread_id'], newer)
        updated_at = int(datetime.fromisoformat(anchor['updated_at']).timestamp())
        continuation = path + f'&before={updated_at},{newer}'
        self.assertEqual(self.request('GET',continuation).status_code,400)
        next_page = self.request('GET',continuation,headers=headers)
        self.assertEqual([row['thread_id'] for row in next_page.json()['threads']], [older])
        self.assertIs(next_page.json()['has_more'], False)
        for cursor in ('0,invalid', '1', '999999999999,'+newer):
            self.assertEqual(self.request('GET',path+'&before='+cursor,headers=headers).status_code,400)
        self.assertNotEqual(self.request('GET',continuation,headers={
            'X-PhotoHouse-Thread-Page-Version':'1'}).status_code,200)

    def test_thread_label_search_pages_only_owned_current_library_labels(self):
        def thread_with_question(account, library, question):
            ident = self.store.create_thread(account, library)['thread_id']
            self.store.append_exchange(account, library, ident, str(uuid.uuid4()), 0,
                                       question, 'Synthetic reply', [], [])
            return ident

        expected = []
        for _ in range(52):
            self.now[0] += 1
            expected.insert(0, thread_with_question('one', 'family-a', 'Family   Trip %'))
        thread_with_question('other', 'family-a', 'Family Trip %')
        thread_with_question('one', 'family-b', 'Family Trip %')
        later = thread_with_question('one', 'family-a', 'Different topic')
        self.store.append_exchange('one', 'family-a', later, str(uuid.uuid4()), 1,
                                   'Family Trip % in a later question', 'Synthetic reply', [], [])
        thread_with_question('one', 'family-a', 'Family Trip pictures')
        path = '/thread-search'
        query = {'library_id': 'family-a', 'query': '  FAMILY TRIP % '}
        first = self.request('POST', path, body=query)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.headers['cache-control'], 'no-store')
        self.assertEqual(set(first.json()), {'version', 'threads', 'has_more'})
        items = first.json()['threads']
        self.assertEqual([item['thread_id'] for item in items], expected[:50])
        self.assertTrue(all(item['label'] == 'Family Trip %' for item in items))
        self.assertIs(first.json()['has_more'], True)
        anchor = items[-1]
        before = f"{int(datetime.fromisoformat(anchor['updated_at']).timestamp())},{anchor['thread_id']}"
        tail = self.request('POST', path, body={**query, 'before': before}).json()
        self.assertEqual([item['thread_id'] for item in tail['threads']], expected[50:])
        self.assertIs(tail['has_more'], False)
        self.assertEqual(self.request('GET', path).status_code, 403)
        self.assertEqual(self.request('POST', path, body={**query, 'library_id': 'family-b'}).status_code, 401)
        self.assertEqual(self.request('POST', path, body=query, headers={}).status_code, 401)
        cookie = {'Cookie': COOKIE + '=' + TOKEN, 'Origin': ORIGIN}
        self.assertEqual(self.request('POST', path, body=query, headers=cookie).status_code, 403)
        self.assertEqual(self.request('POST', path+'?query=family', body=query).status_code, 400)
        for invalid in ({**query, 'query': ' '}, {**query, 'query': None}, {**query, 'query': 'a'*257},
                        {**query, 'before': '1,invalid'}, {**query, 'account_id': 'other'}):
            self.assertEqual(self.request('POST', path, body=invalid).status_code, 400)
        capabilities = '/capabilities?library_id=family-a'
        self.assertNotIn('thread_search', self.request('GET', capabilities).json())
        supported = self.request('GET', capabilities, headers=self.auth|{'X-PhotoHouse-Thread-Search-Version': '1'})
        self.assertIs(supported.json()['thread_search'], True)

    def test_thread_question_search_keeps_newest_thread_paging_and_negotiates_explicitly(self):
        matches = []
        for _ in range(52):
            ident = self.store.create_thread('one', 'family-a')['thread_id']
            self.store.append_exchange('one', 'family-a', ident, str(uuid.uuid4()), 0,
                                       'First topic', 'Synthetic reply', [], [])
            self.store.append_exchange('one', 'family-a', ident, str(uuid.uuid4()), 1,
                                       'A Later   Trip', 'Synthetic reply', [], [])
            matches.append(ident)
        self.now[0] += 1
        newest = self.store.create_thread('one', 'family-a')['thread_id']
        self.store.append_exchange('one', 'family-a', newest, str(uuid.uuid4()), 0,
                                   'Later Trip from yesterday', 'Synthetic reply', [], [])
        self.store.append_exchange('one', 'family-a', newest, str(uuid.uuid4()), 1,
                                   'More recent unrelated text', 'Synthetic reply', [], [])

        query = {'library_id': 'family-a', 'query': 'LATER TRIP'}
        path = '/thread-search'
        headers = self.auth | {THREAD_MATCH: 'questions-v1'}
        expected = [newest, *sorted(matches)]
        first = self.request('POST', path, body=query, headers=headers)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.headers[THREAD_MATCH], 'questions-v1')
        self.assertEqual(first.headers['cache-control'], 'no-store')
        self.assertEqual(set(first.json()), {'version', 'threads', 'has_more'})
        rows = first.json()['threads']
        self.assertEqual([row['thread_id'] for row in rows], expected[:50])
        self.assertEqual(rows[0]['label'], 'Later Trip from yesterday')
        self.assertTrue(all(row['label'] == 'A Later Trip' for row in rows[1:]))
        self.assertIs(first.json()['has_more'], True)
        anchor = rows[-1]
        before = f"{int(datetime.fromisoformat(anchor['updated_at']).timestamp())},{anchor['thread_id']}"
        tail = self.request('POST', path, body={**query, 'before': before}, headers=headers)
        self.assertEqual([row['thread_id'] for row in tail.json()['threads']], expected[50:])
        self.assertIs(tail.json()['has_more'], False)
        self.assertEqual(tail.headers[THREAD_MATCH], 'questions-v1')

        for legacy_headers in (self.auth, self.auth | {THREAD_MATCH: 'unsupported'}):
            legacy = self.request('POST', path, body=query, headers=legacy_headers)
            self.assertEqual(legacy.status_code, 200, legacy.text)
            self.assertEqual(legacy.json(), {'version': 1, 'threads': rows[:1], 'has_more': False})
            self.assertNotIn(THREAD_MATCH, legacy.headers)

        capability_path = '/capabilities?library_id=family-a'
        version_headers = self.auth | {THREAD_SEARCH_VERSION: '1'}
        version_only = self.request('GET', capability_path, headers=version_headers)
        match_only = self.request('GET', capability_path, headers=headers)
        supported = self.request('GET', capability_path, headers=headers | version_headers)
        self.assertNotIn(THREAD_MATCH, version_only.headers)
        self.assertNotIn(THREAD_MATCH, match_only.headers)
        self.assertNotIn('thread_search', match_only.json())
        self.assertEqual(supported.headers[THREAD_MATCH], 'questions-v1')
        self.assertEqual(supported.json(), version_only.json())
        self.store.path = self.root / 'absent.sqlite'
        unavailable = self.request('GET', capability_path, headers=headers | version_headers)
        self.assertIs(unavailable.json()['thread_search'], False)
        self.assertNotIn(THREAD_MATCH, unavailable.headers)

    def test_thread_question_search_requires_csrf_and_revalidates_membership_after_read(self):
        ident = self.store.create_thread('one', 'family-a')['thread_id']
        self.store.append_exchange('one', 'family-a', ident, str(uuid.uuid4()), 0,
                                   'Private question', 'Synthetic reply', [], [])
        body = {'library_id': 'family-a', 'query': 'private question'}
        cookie = {'Cookie': COOKIE + '=' + TOKEN, 'Origin': ORIGIN, THREAD_MATCH: 'questions-v1'}
        refused = self.request('POST', '/thread-search', body=body, headers=cookie)
        self.assertEqual(refused.status_code, 403)
        self.assertNotIn(THREAD_MATCH, refused.headers)
        other = self.request('POST', '/thread-search', body=body, headers={
            'Authorization': 'Bearer ' + SECOND, THREAD_MATCH: 'questions-v1'})
        self.assertEqual(other.status_code, 200, other.text)
        self.assertEqual(other.json()['threads'], [])

        list_threads = self.store.list_threads

        def revoke_during_read(*args, **kwargs):
            rows = list_threads(*args, **kwargs)
            self.assertEqual([row['thread_id'] for row in rows], [ident])
            self.update("UPDATE access_memberships SET status='requested' WHERE account_id='one' AND library_id='family-a'")
            return rows

        with patch.object(self.store, 'list_threads', side_effect=revoke_during_read):
            refused = self.request('POST', '/thread-search', body=body,
                                   headers=cookie | {'X-CSRF-Token': csrf_token(TOKEN)})
        self.assertEqual(refused.status_code, 401, refused.text)
        self.assertNotIn(THREAD_MATCH, refused.headers)
        self.assertNotIn('Private question', refused.text)

    def test_owned_threads_are_account_and_library_scoped_and_redact_bindings(self):
        self.update("INSERT INTO access_memberships VALUES('one','family-b','approved','viewer',1,NULL,0,'one')")
        thread = self.request('POST', '/threads', body={'library_id': 'family-a'}).json()['thread']
        self.assertEqual(thread['revision'], 0)
        self.store.append_exchange('one', 'family-a', thread['thread_id'], str(uuid.uuid4()), 0,
            'Find the park photos', 'I found two photos.',
            [dict(type='media', id='103', revision='a' * 64, fingerprint='b' * 64),
             dict(type='story', id='private-story', revision='c' * 64, fingerprint='d' * 64)],
            [str(uuid.uuid4())])
        listed = self.request('GET', '/threads?library_id=family-a').json()['threads']
        self.assertEqual([entry['thread_id'] for entry in listed], [thread['thread_id']])
        self.assertNotIn('label', listed[0])
        labeled = self.request('GET', '/threads?library_id=family-a&include_labels=true').json()['threads']
        self.assertEqual(labeled[0]['label'], 'Find the park photos')
        self.assertEqual(self.request('GET', '/threads?library_id=family-a&include_labels=false').status_code, 200)
        self.assertEqual(self.request('GET', '/threads?library_id=family-a&include_labels=1').status_code, 400)
        self.assertEqual(self.request('GET', '/threads?library_id=family-b').json()['threads'], [])
        for headers, library in (({'Authorization': 'Bearer ' + SECOND}, 'family-a'),
                                 (self.auth, 'family-b')):
            self.assertEqual(self.request('GET', f"/threads/{thread['thread_id']}?library_id={library}",
                                           headers=headers).status_code, 404)
        detail = self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a").json()
        exchange = detail['exchanges'][0]
        self.assertEqual(exchange['input_text'], 'Find the park photos')
        self.assertEqual(exchange['reply'], 'I found two photos.')
        self.assertEqual(exchange['cards'], [
            {'type': 'media', 'count': 1, 'actionable': False},
            {'type': 'story', 'count': 1, 'actionable': False}])
        self.assertEqual(exchange['receipt_count'], 1)
        for secret in ('private-story', '"id":"103"', 'a' * 64, 'b' * 64):
            self.assertNotIn(secret, self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a").text)
        response = self.request('GET', f"/threads/{thread['thread_id']}?library_id=family-a")
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertNotIn('trusted_context', response.text)
        self.assertNotIn('open_asset', response.text)

    def test_preferences_require_library_scope_and_are_account_owned_with_cas(self):
        self.update("INSERT INTO access_memberships VALUES('one','family-b','approved','viewer',1,NULL,0,'one')")
        self.assertEqual(self.request('GET', '/preferences?library_id=family-a').json()['revision'], 0)
        self.assertEqual(self.request('GET', '/preferences').status_code, 400)
        updated = self.request('PUT', '/preferences', body={'library_id': 'family-a',
            'expected_revision': 0, 'locale': 'zh', 'voice_pace': 'slow'})
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json(), {'version': 1, 'locale': 'zh', 'reply_length': None,
                                           'voice_pace': 'slow', 'revision': 1})
        self.assertEqual(self.request('GET', '/preferences?library_id=family-b').json()['locale'], 'zh')
        self.assertEqual(self.request('PUT', '/preferences', body={'library_id': 'family-a',
                         'expected_revision': 0, 'locale': 'en'}).status_code, 409)
        reset = self.request('POST', '/preferences/reset', body={'library_id': 'family-b',
                           'expected_revision': 1})
        self.assertEqual(reset.status_code, 200)
        self.assertEqual(reset.json()['revision'], 2)
        self.assertIsNone(self.request('GET', '/preferences?library_id=family-a').json()['locale'])

    def test_user_supplied_revisions_enums_and_identifiers_fail_as_generic_400(self):
        for revision in (True, -1, (1 << 63) - 1, '0'):
            response = self.request('POST', '/preferences/reset', body={
                'library_id': 'family-a', 'expected_revision': revision})
            self.assertEqual(response.status_code, 400, response.text)
        for value in ('unsupported', 4, [], {}):
            response = self.request('PUT', '/preferences', body={'library_id': 'family-a',
                'expected_revision': 0, 'locale': value})
            self.assertEqual(response.status_code, 400, response.text)
        empty = self.request('PUT', '/preferences', body={'library_id': 'family-a',
            'expected_revision': 0})
        self.assertEqual(empty.status_code, 400)
        bad_id = '00000000-0000-0000-0000-000000000000'
        invalid = self.request('GET', f'/threads/{bad_id}?library_id=family-a')
        self.assertEqual(invalid.status_code, 400, invalid.text)

    def test_auth_membership_revocation_csrf_origin_and_duplicate_schemas(self):
        cookie = { 'Cookie': COOKIE + '=' + TOKEN, 'Origin': ORIGIN }
        no_csrf = self.request('POST', '/threads', body={'library_id': 'family-a'}, headers=cookie)
        self.assertEqual(no_csrf.status_code, 403)
        good_cookie = dict(cookie, **{'X-CSRF-Token': csrf_token(TOKEN)})
        self.assertEqual(self.request('POST', '/threads', body={'library_id': 'family-a'},
                                      headers=good_cookie).status_code, 201)
        wrong_origin = dict(good_cookie, Origin='https://evil.example.test')
        self.assertEqual(self.request('POST', '/threads', body={'library_id': 'family-a'},
                                      headers=wrong_origin).status_code, 403)
        self.assertEqual(self.request('GET', '/threads?library_id=family-a&library_id=family-a').status_code, 400)
        duplicate = self.request('POST', '/threads', raw=b'{"library_id":"family-a","library_id":"family-a"}')
        self.assertEqual(duplicate.status_code, 400)
        unknown = self.request('POST', '/threads', body={'library_id': 'family-a', 'account_id': 'two'})
        self.assertEqual(unknown.status_code, 400)
        created = self.request('POST', '/threads', body={'library_id': 'family-a'}).json()['thread']
        self.update("UPDATE access_memberships SET status='requested' WHERE account_id='one' AND library_id='family-a'")
        self.assertEqual(self.request('GET', f"/threads/{created['thread_id']}?library_id=family-a").status_code, 401)

    def test_off_missing_or_malformed_store_is_unavailable_and_does_not_create(self):
        absent = self.root / 'absent.sqlite'
        closed = TestClient(create_app(access_runtime=self.access, assistant_enabled=True), base_url=ORIGIN)
        self.addCleanup(closed.close)
        capability = closed.get(BASE + '/capabilities?library_id=family-a', headers=self.auth)
        self.assertEqual(capability.status_code, 200)
        self.assertFalse(capability.json()['available'])
        self.assertEqual(closed.get(BASE + '/threads?library_id=family-a', headers=self.auth).status_code, 503)
        self.assertFalse(absent.exists())
        off = TestClient(create_app(access_runtime=self.access), base_url=ORIGIN)
        self.addCleanup(off.close)
        self.assertFalse(off.get(BASE + '/capabilities?library_id=family-a',
                                 headers=self.auth).json()['available'])
        self.assertEqual(off.get(BASE + '/threads?library_id=family-a',
                                 headers=self.auth).status_code, 503)
        self.store.path = absent
        response = self.client.get(BASE + '/capabilities?library_id=family-a', headers=self.auth)
        self.assertFalse(response.json()['available'])
        self.assertNotIn(str(self.workspace_path), response.text)
        self.assertEqual(self.client.get(BASE + '/threads?library_id=family-a',
                                         headers=self.auth).status_code, 503)
        self.assertFalse(absent.exists())

    def test_thread_revision_delete_expiry_and_fixed_retention(self):
        created = self.request('POST', '/threads', body={'library_id': 'family-a'}).json()['thread']
        bad = self.request('DELETE', f"/threads/{created['thread_id']}",
                           body={'library_id': 'family-a', 'expected_revision': 2})
        self.assertEqual(bad.status_code, 409)
        deleted = self.request('DELETE', f"/threads/{created['thread_id']}",
                               body={'library_id': 'family-a', 'expected_revision': 0})
        self.assertTrue(deleted.json()['deleted'])
        self.assertEqual(self.request('GET', f"/threads/{created['thread_id']}?library_id=family-a").status_code, 404)
        expiring = self.request('POST', '/threads', body={'library_id': 'family-a'}).json()['thread']
        self.store.append_exchange('one', 'family-a', expiring['thread_id'], str(uuid.uuid4()), 0,
                                   'question', 'answer', [], [])
        self.update("UPDATE access_sessions SET expires_at=? WHERE account_id='one'", (2**63 - 1,))
        self.now[0] += 30 * 86400 + 1
        self.assertEqual(self.request('GET', f"/threads/{expiring['thread_id']}?library_id=family-a").status_code, 404)
        self.store.prune()
        with self.store.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM exchanges').fetchone()[0], 0)

    def test_lifespan_prunes_expired_history_and_tracks_workspace_health(self):
        thread_id = self.store.create_thread('one', 'family-a')['thread_id']
        self.now[0] += 30 * 86400 + 1
        self.update("UPDATE access_sessions SET expires_at=? WHERE account_id='one'", (2**63 - 1,))
        with TestClient(self.app, base_url=ORIGIN) as running:
            self.assertTrue(running.get(BASE + '/capabilities?library_id=family-a',
                                        headers=self.auth).json()['available'])
            self.assertTrue(self.app.state.assistant_workspace_healthy)
            with self.store.connection() as db:
                self.assertEqual(db.execute('SELECT count(*) FROM threads WHERE thread_id=?',
                                            (thread_id,)).fetchone()[0], 0)

    def test_capability_requires_current_membership_and_v1_routes_remain_unmodified(self):
        capability = self.request('GET', '/capabilities?library_id=family-a')
        self.assertEqual(capability.json(), {'version': 1, 'available': True,
            'threads': True, 'preferences': True, 'preferences_applied': False,
            'thread_labels': True, 'history_paging': True,
            'server_owned_turns': False, 'applied_preferences': []})
        self.assertEqual(self.client.get('/assistant/v1/capabilities?library_id=family-a',
                         headers=self.auth).status_code, 200)
        self.assertEqual(self.client.post('/assistant/workspace/v1/threads/extra',
                         json={'library_id': 'family-a'}, headers=self.auth).status_code, 403)
        self.update("UPDATE access_memberships SET status='requested' WHERE account_id='one'")
        self.assertEqual(self.request('GET', '/capabilities?library_id=family-a').status_code, 401)

    def test_history_route_paginates_strictly_older_and_rejects_noncanonical_or_foreign_scopes(self):
        thread = self.store.create_thread('one', 'family-a')['thread_id']
        for revision in range(22):
            self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), revision,
                f'Question {revision + 1}', f'Reply {revision + 1}', [], [])
        path = f'/threads/{thread}/history?library_id=family-a&snapshot_revision=22&before_revision=22'
        first = self.request('GET', path)
        self.assertEqual(first.status_code, 200, first.text)
        body = first.json()
        self.assertEqual(body['snapshot_revision'], 22)
        self.assertEqual(body['before_revision'], 22)
        self.assertEqual([row['revision'] for row in body['exchanges']], list(range(2, 22)))
        self.assertTrue(body['has_older_exchanges'])
        self.assertEqual(body['next_before_revision'], 2)

        second = self.request('GET', path.replace('before_revision=22', 'before_revision=2'))
        self.assertEqual([row['revision'] for row in second.json()['exchanges']], [1])
        self.assertFalse(second.json()['has_older_exchanges'])
        self.assertIsNone(second.json()['next_before_revision'])
        empty = self.request('GET', path.replace('before_revision=22', 'before_revision=1'))
        self.assertEqual(empty.json()['exchanges'], [])
        self.assertFalse(empty.json()['has_older_exchanges'])
        self.assertIsNone(empty.json()['next_before_revision'])

        for query, expected in (
            ('snapshot_revision=022&before_revision=2', 400),
            ('snapshot_revision=+22&before_revision=2', 400),
            ('snapshot_revision=22&before_revision=0', 400),
            ('snapshot_revision=22&before_revision=23', 400),
            ('snapshot_revision=21&before_revision=2', 409),
        ):
            response = self.request('GET', f'/threads/{thread}/history?library_id=family-a&{query}')
            self.assertEqual(response.status_code, expected, response.text)
        missing = str(uuid.uuid4())
        self.assertEqual(self.request('GET', f'/threads/{missing}/history?library_id=family-a&'
            'snapshot_revision=22&before_revision=2').status_code, 404)
        self.assertEqual(self.request('GET', f'/threads/{thread}/history?library_id=family-b&'
            'snapshot_revision=22&before_revision=2').status_code, 401)
        foreign = self.request('GET', f'/threads/{thread}/history?library_id=family-a&'
            'snapshot_revision=22&before_revision=2', headers={'Authorization': 'Bearer ' + SECOND})
        self.assertEqual(foreign.status_code, 404)

    def test_detail_and_history_keep_complete_text_under_240_kibibyte_budget(self):
        thread = self.store.create_thread('one', 'family-a')['thread_id']
        full_reply = 'x\n' * 4096
        for revision in range(30):
            self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), revision,
                f'Question {revision + 1}', full_reply, [], [])

        detail = self.request('GET', f'/threads/{thread}?library_id=family-a')
        self.assertEqual(detail.status_code, 200, detail.text[:200])
        self.assertLessEqual(len(detail.content), 240 * 1024)
        self.assertTrue(detail.json()['has_older_exchanges'])
        self.assertGreater(len(detail.json()['exchanges']), 0)
        self.assertTrue(all(row['reply'] == full_reply for row in detail.json()['exchanges']))

        history = self.request('GET', f'/threads/{thread}/history?library_id=family-a&'
            'snapshot_revision=30&before_revision=30')
        self.assertEqual(history.status_code, 200, history.text[:200])
        self.assertLessEqual(len(history.content), 240 * 1024)
        page = history.json()
        self.assertTrue(page['has_older_exchanges'])
        self.assertGreater(len(page['exchanges']), 0)
        self.assertTrue(all(row['reply'] == full_reply for row in page['exchanges']))
        self.assertEqual(page['next_before_revision'], page['exchanges'][0]['revision'])

    def test_history_rechecks_membership_after_snapshot_read_before_exposing_text(self):
        thread = self.store.create_thread('one', 'family-a')['thread_id']
        self.store.append_exchange('one', 'family-a', thread, str(uuid.uuid4()), 0,
                                   'A private question', 'A private reply', [], [])
        original = workspace_transport._principal
        calls = 0

        async def revoke_after_initial_check(request, library):
            nonlocal calls
            calls += 1
            if calls == 1:
                account = await original(request, library)
                self.update("UPDATE access_memberships SET status='requested' "
                            "WHERE account_id='one' AND library_id='family-a'")
                return account
            return await original(request, library)

        with patch.object(workspace_transport, '_principal', new=revoke_after_initial_check):
            response = self.request('GET', f'/threads/{thread}/history?library_id=family-a&'
                'snapshot_revision=1&before_revision=1')
        self.assertEqual(calls, 2)
        self.assertEqual(response.status_code, 401)
        self.assertNotIn('A private question', response.text)
        self.assertNotIn('A private reply', response.text)

    def test_runtime_configuration_uses_only_explicit_separate_existing_workspace_path(self):
        with self.assertRaises(ValueError):
            RuntimeConfiguration(self.database, ORIGIN, (self.root / 'originals',),
                                 self.root / 'derived', assistant_workspace_path=self.workspace_path).build_app()
        configured = RuntimeConfiguration(self.database, ORIGIN, (self.root / 'originals',),
            self.root / 'derived', assistant_enabled=True,
            assistant_workspace_path=self.workspace_path)
        app = configured.build_app(clock=lambda: self.now[0])
        self.assertIsInstance(app.state.assistant_workspace_store, AssistantWorkspaceStore)
        missing = self.root / 'missing-workspace.sqlite'
        with self.assertRaises(WorkspaceStoreUnavailable):
            RuntimeConfiguration(self.database, ORIGIN, (self.root / 'originals',),
                self.root / 'derived', assistant_enabled=True,
                assistant_workspace_path=missing).build_app(clock=lambda: self.now[0])
        self.assertFalse(missing.exists())


if __name__ == '__main__':
    unittest.main()
