"""Real migrated ASGI transfer lifecycle with synthetic media; no runtime access."""
from contextlib import closing
import errno
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import test_upload as fixture
from app.access.resumable import Transfers, CHUNK_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, _acquire_windows_byte_lock
from app.access.transport import COOKIE
from app.access.transport import TransportError


class ResumableUploadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): fixture.UploadTests.setUpClass()
    @classmethod
    def tearDownClass(cls): fixture.UploadTests.tearDownClass()
    def setUp(self):
        self.f=fixture.UploadTests();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.client=self.f.client();self.headers={'Authorization':'Bearer '+self.f.member_token}
        self.data=fixture.png(64,64,b'synthetic-media')
    def create(self,data=None,**overrides):
        data=self.data if data is None else data
        body=dict(request_id='1'*32,batch='2'*32,filename='photo.png',bytes=len(data),sha256=hashlib.sha256(data).hexdigest(),kind='image');body.update(overrides)
        response=self.client.post('/upload-sessions',headers=self.headers,json=body)
        self.assertEqual(201,response.status_code,response.text)
        return response.json(),body
    def append(self,row,data=None,offset=0,**headers):
        data=self.data if data is None else data
        return self.client.put('/upload-sessions/'+row['upload_id'],headers={**self.headers,'Content-Type':'application/octet-stream','Upload-Offset':str(offset),'X-Chunk-SHA256':hashlib.sha256(data).hexdigest(),**headers},content=data)
    def complete(self,row): return self.client.post('/upload-sessions/'+row['upload_id']+'/complete',headers=self.headers,json={})
    def find_for_stop(self, body, headers=None):
        return self.client.post('/upload-sessions', headers=self.headers if headers is None else headers,
                                json={'find_existing_for_stop': body})
    def mutate(self,sql,args=()):
        with closing(self.f.connection()) as db:db.execute(sql,args);db.commit()

    def web_file(self, batch='a'*32, data=None, **changes):
        data = self.data if data is None else data
        body = dict(review_library_id='family-a', batch=batch, filename='春天.png',
                    bytes=len(data), kind='image', sha256=hashlib.sha256(data).hexdigest())
        body.update(changes)
        [(revision,)] = self.f.rows("SELECT revision FROM access_memberships WHERE account_id=? AND library_id=?",
                                   (self.f.member_id, body['review_library_id']))
        binding = ['web-review-v1', self.f.member_id, body['review_library_id'], revision,
                   batch, body['filename'], body['kind'], body['bytes'], body['sha256']]
        raw = json.dumps(binding, ensure_ascii=False, separators=(',', ':')).encode()
        return dict(body, request_id=hashlib.sha256(raw).hexdigest()[:32])

    def find_for_resume(self, body, headers=None):
        return self.client.post('/upload-sessions', headers=self.headers if headers is None else headers,
                                json={'find_existing_for_resume': body})

    def test_web_resume_rejoins_exact_review_transfer_without_creating_or_moving_it(self):
        body = self.web_file()
        probe = self.web_file('b'*32)
        centre = self.client.get('/uploads?centre_for=family-a', headers=self.headers)
        self.assertEqual('web-review-v1', centre.headers.get('x-photohouse-upload-recovery'))
        self.assertEqual({'match': None}, self.find_for_resume(probe).json())
        self.assertEqual([], self.f.rows('SELECT id FROM access_upload_transfers'))
        original, _ = self.create(**body)
        self.assertEqual(200, self.append(original, self.data[:8]).status_code)
        before = self.f.rows('SELECT * FROM access_upload_transfers')
        for _ in range(2):
            found = self.find_for_resume(probe)
            self.assertEqual(200, found.status_code, found.text)
            self.assertEqual({'match': {'batch': body['batch'], 'request_id': body['request_id']}}, found.json())
        for diff in (dict(filename='another.png'),dict(bytes=len(self.data)+1),dict(kind='video'),dict(sha256='b'*64)):
            self.assertEqual({'match': None}, self.find_for_resume(self.web_file(**diff)).json())
        self.assertEqual(before, self.f.rows('SELECT * FROM access_upload_transfers'))
        resumed, _ = self.create(**{**probe, **found.json()['match']})
        self.assertEqual(original['upload_id'], resumed['upload_id'])
        self.assertEqual(8, resumed['offset'])
        self.assertEqual(200, self.client.delete('/upload-sessions/'+resumed['upload_id'], headers=self.headers).status_code)
        self.assertEqual({'match': None}, self.find_for_resume(probe).json())

    def test_web_resume_completed_before_next_create_requires_visible_receipt(self):
        first = self.web_file()
        row, _ = self.create(**first)
        self.assertEqual(200, self.append(row).status_code)
        completed = self.client.post('/upload-sessions/'+row['upload_id']+'/complete',
                                     headers=self.headers, json={'review_library_id': 'family-a'})
        self.assertEqual(200, completed.status_code)
        probe = self.web_file('b'*32)
        expected = {'match': {'batch': first['batch'], 'request_id': first['request_id']}}
        # A lost completion reply or expiry before the next create leaves
        # no open sibling in the centre.
        self.assertEqual(expected, self.find_for_resume(probe).json())
        second, _ = self.create(**self.web_file(filename='other.png'))
        self.assertEqual(expected, self.find_for_resume(probe).json())
        self.assertEqual(200, self.client.delete('/upload-sessions/'+second['upload_id'], headers=self.headers).status_code)
        self.assertEqual(expected, self.find_for_resume(first).json())
        self.assertEqual(completed.json()['asset_id'], self.resume_existing(first).json()['asset_id'])
        self.mutate("UPDATE assets SET status='deleted' WHERE id=?", (completed.json()['asset_id'],))
        self.assertEqual(409, self.find_for_resume(first).status_code)
        self.assertEqual(409, self.resume_existing(first).status_code)

    def resume_existing(self, identity):
        return self.client.post('/upload-sessions', headers=self.headers, json={'resume_existing':identity})

    def continue_after(self, first, next_file, **extra):
        return self.client.post('/upload-sessions', headers=self.headers,
            json={'continue_batch':next_file, 'after_request':first['request_id'], **extra})

    def test_web_resume_continuation_reuses_or_starts_once_after_verified_receipt(self):
        first = self.web_file()
        row,_ = self.create(**first)
        second = self.web_file(filename='second.png')
        self.assertEqual(409,self.continue_after(first,second).status_code)
        self.assertEqual(200,self.append(row).status_code)
        done = self.client.post('/upload-sessions/'+row['upload_id']+'/complete',
                                headers=self.headers, json={'review_library_id':'family-a'})
        self.assertEqual(200,done.status_code)
        self.assertEqual(400,self.continue_after(first,second,after_request=None).status_code)
        self.assertEqual(400,self.continue_after(first,second,resume_existing=second).status_code)
        self.assertEqual(400,self.continue_after(first,{**second,'destination_library_id':'family-a'}).status_code)
        self.assertEqual(409,self.continue_after(first,self.web_file('c'*32)).status_code)
        self.assertEqual(409,self.continue_after(first,{**second,'request_id':'9'*32}).status_code)
        new = self.continue_after(first,second)
        self.assertEqual(201,new.status_code,new.text)
        self.assertEqual(200,self.append(new.json(),self.data[:4]).status_code)
        retry = self.continue_after(first,second).json()
        self.assertEqual(new.json()['upload_id'],retry['upload_id'])
        self.assertEqual(4,retry['offset'])
        self.assertEqual(2,len(self.f.rows('SELECT id FROM access_upload_transfers')))
        self.mutate("UPDATE assets SET status='deleted' WHERE id=?", (done.json()['asset_id'],))
        self.assertEqual(409,self.continue_after(first,second).status_code)
        self.assertEqual(409,self.continue_after(first,self.web_file(filename='third.png')).status_code)
        self.assertEqual(2,len(self.f.rows('SELECT id FROM access_upload_transfers')))

    def test_web_resume_never_crosses_another_batch_or_revives_a_cancelled_sibling(self):
        first = self.web_file()
        row,_ = self.create(**first)
        self.assertEqual(200,self.append(row).status_code)
        self.assertEqual(200,self.client.post('/upload-sessions/'+row['upload_id']+'/complete',
                                             headers=self.headers,json={'review_library_id':'family-a'}).status_code)
        self.create(**self.web_file('c'*32,filename='another.png'))
        self.assertEqual(409,self.continue_after(first,self.web_file(filename='another.png')).status_code)
        second = self.web_file(filename='second.png')
        started,_ = self.create(**second)
        self.assertEqual(200,self.client.delete('/upload-sessions/'+started['upload_id'],headers=self.headers).status_code)
        self.assertEqual(409,self.continue_after(first,second).status_code)
        self.mutate('UPDATE access_memberships SET revision=revision+1 WHERE account_id=?',(self.f.member_id,))
        self.assertEqual(409,self.continue_after(first,self.web_file(filename='third.png')).status_code)
        self.assertEqual(3,len(self.f.rows('SELECT id FROM access_upload_transfers')))

    def test_web_resume_pins_one_batch_and_never_creates_a_missing_match(self):
        a, b = self.web_file(), self.web_file('b'*32)
        self.create(**b)
        def pinned(identity):
            return self.client.post('/upload-sessions', headers=self.headers,
                json={'find_existing_for_resume':identity, 'same_batch':True})
        self.assertEqual(409, pinned(a).status_code)
        self.assertEqual(409, self.resume_existing(a).status_code)
        self.assertEqual({'match':None}, pinned(self.web_file(filename='next.png')).json())
        row, _ = self.create(**a)
        self.assertEqual(409, self.find_for_resume(a).status_code)
        self.assertEqual({'match':{'batch':a['batch'],'request_id':a['request_id']}}, pinned(a).json())
        self.assertEqual(row, self.resume_existing(a).json())
        self.assertEqual(2, len(self.f.rows('SELECT id FROM access_upload_transfers')))
        for extra in ({'same_batch':1},{'same_batch':False},{'filename':'x'}):
            self.assertEqual(400, self.client.post('/upload-sessions', headers=self.headers,
                json={'find_existing_for_resume':a, **extra}).status_code)

    def test_web_resume_refreshes_membership_before_existing_only_replay_and_each_write(self):
        a = self.web_file()
        row,_ = self.create(**a)
        self.assertEqual(200, self.resume_existing(a).status_code)
        guarded = {'X-PhotoHouse-Upload-Recovery':'web-review-v1'}
        self.assertEqual(200, self.append(row,self.data[:8],**guarded).status_code)
        self.mutate('UPDATE access_memberships SET revision=revision+1 WHERE account_id=?',(self.f.member_id,))
        self.assertEqual(409, self.resume_existing(a).status_code)
        self.assertEqual(409, self.append(row,self.data[8:],8,**guarded).status_code)
        path = '/upload-sessions/'+row['upload_id']
        self.assertEqual(409,self.client.delete(path,headers={**self.headers,**guarded}).status_code)
        self.assertEqual(409,self.client.post(path+'/complete',headers={**self.headers,**guarded},
                                             json={'review_library_id':'family-a'}).status_code)
        self.assertEqual([(8,'uploading')],list(map(tuple,self.f.rows('SELECT offset,state FROM access_upload_transfers'))))

    def test_web_resume_refuses_ambiguous_expired_future_or_unmarked_matches(self):
        self.create(**self.web_file())
        self.create(**self.web_file('b'*32))
        probe = self.web_file('c'*32)
        self.assertEqual(409, self.find_for_resume(probe).status_code)
        self.mutate('UPDATE access_upload_transfers SET created_at=?', (fixture.NOW-7*86400,))
        self.assertEqual({'match': None}, self.find_for_resume(probe).json())
        self.mutate('UPDATE access_upload_transfers SET created_at=?', (fixture.NOW+1,))
        self.assertEqual({'match': None}, self.find_for_resume(probe).json())
        self.create(filename='春天.png',destination_library_id='family-a')
        self.assertEqual(409, self.find_for_resume(probe).status_code)
        self.assertEqual(3,len(self.f.rows('SELECT id FROM access_upload_transfers')))

    def test_web_resume_requires_exact_permission_and_refuses_cross_account_and_stale_revision(self):
        self.create(**self.web_file())
        probe = self.web_file('c'*32)
        self.assertEqual(401,self.find_for_resume(probe,{}).status_code)
        self.assertEqual(403,self.find_for_resume(probe,{'Cookie':COOKIE+'='+self.f.member_token}).status_code)
        self.assertEqual(409,self.find_for_resume(probe,{'Authorization':'Bearer '+self.f.owner_token}).status_code)
        self.assertEqual(401,self.find_for_resume({**probe,'review_library_id':'family-b'}).status_code)
        for change in ({'request_id':None},{'kind':'other'},{'filename':'../x'},{'bytes':True},
                       {'destination_library_id':'family-a'},{'sha256':'bad'}):
            self.assertEqual(400,self.find_for_resume({**probe,**change}).status_code)
        mixed = {**probe,'find_existing_for_resume':probe}
        self.assertEqual(400,self.client.post('/upload-sessions',headers=self.headers,json=mixed).status_code)
        self.mutate("UPDATE access_memberships SET revision=revision+1 WHERE account_id=?", (self.f.member_id,))
        self.assertEqual(409,self.find_for_resume(probe).status_code)
        self.assertEqual(409,self.find_for_resume(self.web_file('b'*32)).status_code)
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
        self.assertEqual(401,self.find_for_resume(probe).status_code)
        self.assertEqual(1,len(self.f.rows('SELECT id FROM access_upload_transfers')))

    def test_restart_resume_and_complete_retry_is_one_receipt_and_no_library(self):
        row,body=self.create();self.assertEqual(row['offset'],0)
        first=self.data[:16];self.assertEqual(self.append(row,first).json()['offset'],16)
        with self.f.client() as restarted:
            current=restarted.get('/upload-sessions/'+row['upload_id'],headers=self.headers).json();self.assertEqual(current['offset'],16)
        self.assertEqual(self.append(row,self.data[16:],16).status_code,200)
        result=self.complete(row);self.assertEqual(200,result.status_code,result.text)
        received=result.json();self.assertEqual(received['state'],'complete')
        self.assertEqual(received,self.complete(row).json())
        self.assertEqual(received,self.client.post('/upload-sessions',headers=self.headers,json=body).json())
        self.assertEqual(1,len(self.f.rows('SELECT * FROM access_uploads')))
        self.assertEqual(5,len(self.f.rows('SELECT * FROM tasks')))
        self.assertEqual([],self.f.rows('SELECT * FROM access_asset_libraries WHERE asset_id=?',(received['asset_id'],)))
        # Retrying after approval must still return the same receipt, not rely on incoming dedup.
        self.mutate("UPDATE access_uploads SET state='assigned'")
        self.assertEqual(received,self.complete(row).json())

    def test_browser_resume_recognizes_older_unbound_transfer_without_retargeting(self):
        row, body = self.create()
        self.assertEqual(200, self.append(row, self.data[:16]).status_code)
        resumed, _ = self.create(review_library_id='family-a')
        self.assertEqual(row['upload_id'], resumed['upload_id'])
        self.assertEqual(16, resumed['offset'])
        self.assertNotIn('destination_library_id', resumed)
        self.assertEqual(200, self.append(resumed, self.data[16:], 16).status_code)
        url = '/upload-sessions/' + row['upload_id'] + '/complete'
        self.assertEqual(409, self.client.post(url, headers=self.headers,
                         json={'review_library_id': 'family-a'}).status_code)
        done = self.complete(row)
        self.assertEqual(200, done.status_code)
        self.assertEqual(done.json(), self.create(review_library_id='family-a')[0])
        self.assertEqual(1, len(self.f.rows('SELECT * FROM access_uploads WHERE destination_library_id IS NULL')))
        self.assertEqual(409, self.client.post('/upload-sessions', headers=self.headers,
            json={**body, 'filename': 'different.png', 'review_library_id': 'family-a'}).status_code)

    def test_manual_destination_requires_membership_and_never_overrides_another_target(self):
        stored, body = self.create(review_library_id='family-a')
        self.assertEqual('family-a', stored['destination_library_id'])
        self.assertEqual(stored, self.create(review_library_id='family-a')[0])
        for change in ({'review_library_id': None}, {'review_library_id': '  '},
                       {'destination_library_id': 'family-a'}, {'review_library_id': 'family-b'}):
            self.assertIn(self.client.post('/upload-sessions', headers=self.headers, json={**body, **change}).status_code,
                          (400, 401, 403, 404))
        self.assertEqual(1, len(self.f.rows('SELECT * FROM access_upload_transfers')))

    def test_duplicate_chunk_conflicts_and_get_reports_confirmed_offset(self):
        row,_=self.create();self.assertEqual(self.append(row).status_code,200)
        self.assertEqual(self.append(row).status_code,409)
        result=self.client.get('/upload-sessions/'+row['upload_id'],headers=self.headers)
        self.assertEqual(len(self.data),result.json()['offset']);self.assertIn('no-store',result.headers['cache-control'])

    def test_create_retry_requires_exact_parameters(self):
        row,body=self.create();body['filename']='changed.png'
        self.assertEqual(409,self.client.post('/upload-sessions',headers=self.headers,json=body).status_code)
        self.assertEqual(1,len(self.f.rows('SELECT * FROM access_upload_transfers')))

    def test_another_account_cannot_read_append_complete_cancel_or_learn_name(self):
        row,_=self.create();self.headers={'Authorization':'Bearer '+self.f.owner_token}
        self.assertEqual(404,self.client.get('/upload-sessions/'+row['upload_id'],headers=self.headers).status_code)
        self.assertEqual(404,self.append(row).status_code)
        self.assertEqual(404,self.complete(row).status_code)
        self.assertEqual(404,self.client.delete('/upload-sessions/'+row['upload_id'],headers=self.headers).status_code)

    def test_cancel_is_durable_retriable_and_never_creates_asset(self):
        row,_=self.create();self.append(row,self.data[:10])
        path=self.f.incoming/'.transfers'/(row['upload_id']+'.part');self.assertTrue(path.exists())
        result=self.client.delete('/upload-sessions/'+row['upload_id'],headers=self.headers)
        self.assertEqual('cancelled',result.json()['state']);self.assertFalse(path.exists())
        self.assertEqual(result.json(),self.client.delete('/upload-sessions/'+row['upload_id'],headers=self.headers).json())
        self.assertEqual(409,self.complete(row).status_code);self.assertEqual([],self.f.rows('SELECT * FROM access_uploads'))

    def test_find_for_stop_only_reads_an_existing_transfer_and_supports_cancel_retry(self):
        row, body = self.create(review_library_id='family-a')
        delayed_body = {**body, 'request_id': '4' * 32}
        with patch.object(Transfers, 'create', side_effect=AssertionError('Lookup invoked create')):
            for _ in range(2):
                found = self.find_for_stop(body)
                self.assertEqual(200, found.status_code, found.text)
                self.assertEqual(row, found.json())
                self.assertIn('no-store', found.headers['cache-control'])
            missing = self.find_for_stop(delayed_body)
            self.assertEqual(404, missing.status_code, missing.text)
        self.assertEqual(1, len(self.f.rows('SELECT id FROM access_upload_transfers')))
        self.assertFalse((self.f.incoming / '.transfers').exists())

        path = '/upload-sessions/' + row['upload_id']
        stopped = self.client.delete(path, headers=self.headers)
        self.assertEqual(200, stopped.status_code, stopped.text)
        self.assertEqual('cancelled', stopped.json()['state'])
        self.assertEqual(stopped.json(), self.find_for_stop(body).json())
        self.assertEqual(stopped.json(), self.client.delete(path, headers=self.headers).json())
        self.assertEqual([], self.f.rows('SELECT asset_id FROM access_uploads'))
        self.mutate('DELETE FROM access_upload_transfers WHERE id=?', (row['upload_id'],))
        self.assertEqual(404, self.find_for_stop(body).status_code)
        self.assertEqual([], self.f.rows('SELECT id FROM access_upload_transfers'))
        delayed = self.client.post('/upload-sessions', headers=self.headers, json=delayed_body)
        self.assertEqual(201, delayed.status_code, delayed.text)
        self.assertEqual(delayed.json(), self.find_for_stop(delayed_body).json())

    def test_find_for_stop_checks_exact_identity_and_does_not_accept_legacy_transfers(self):
        row, body = self.create(review_library_id='family-a')
        _, legacy = self.create(request_id='3' * 32, batch='4' * 32)
        for changed in ({'request_id': '8' * 32}, {'batch': '8' * 32}, {'filename': 'other.png'},
                        {'bytes': body['bytes'] + 1}, {'sha256': '8' * 64}, {'kind': 'video'}):
            with self.subTest(changed=changed):
                result = self.find_for_stop({**body, **changed})
                self.assertEqual(404, result.status_code, result.text)
                self.assertNotIn(row['upload_id'], result.text)
        self.assertEqual(404, self.find_for_stop({**legacy, 'review_library_id': 'family-a'}).status_code)
        self.assertEqual(400, self.find_for_stop(legacy).status_code)
        with self.assertRaises(TransportError) as legacy_parser:
            Transfers(self.f.runtime).create(self.f.member_token, {'find_existing_for_stop': body})
        self.assertEqual(400, legacy_parser.exception.status)
        mixed = {**body, 'find_existing_for_stop': body}
        self.assertEqual(400, self.client.post('/upload-sessions', headers=self.headers, json=mixed).status_code)
        self.assertEqual(2, len(self.f.rows('SELECT id FROM access_upload_transfers')))

    def test_find_for_stop_requires_csrf_and_current_account_and_exact_library_membership(self):
        _, body = self.create(review_library_id='family-a')
        self.assertEqual(401, self.find_for_stop(body, {}).status_code)
        self.assertEqual(403, self.find_for_stop(body, {'Cookie': COOKIE + '=' + self.f.member_token}).status_code)
        other_account = {'Authorization': 'Bearer ' + self.f.owner_token}
        self.assertEqual(404, self.find_for_stop(body, other_account).status_code)
        self.assertEqual(401, self.find_for_stop({**body, 'review_library_id': 'family-b'}).status_code)
        self.mutate("INSERT INTO access_libraries(id,bootstrap_operator) SELECT 'family-b',bootstrap_operator FROM access_libraries WHERE id='family-a'")
        self.mutate("""INSERT INTO access_memberships(account_id,library_id,status,role,revision,approved_by)
            SELECT account_id,'family-b',status,role,revision,approved_by FROM access_memberships
            WHERE library_id='family-a' AND account_id=?""", (self.f.member_id,))
        self.assertEqual(404, self.find_for_stop({**body, 'review_library_id': 'family-b'}).status_code)
        self.mutate("UPDATE access_memberships SET expires_at=? WHERE account_id=? AND library_id='family-a'",
                    (fixture.NOW, self.f.member_id))
        self.assertEqual(401, self.find_for_stop(body).status_code)
        self.mutate("UPDATE access_memberships SET expires_at=NULL WHERE account_id=?", (self.f.member_id,))
        self.mutate('UPDATE access_sessions SET expires_at=? WHERE account_id=?', (fixture.NOW, self.f.member_id))
        self.assertEqual(401, self.find_for_stop(body).status_code)

    def test_find_for_stop_does_not_disclose_completed_or_deleted_receipts(self):
        row, body = self.create(review_library_id='family-a')
        self.assertEqual(200, self.append(row).status_code)
        completed = self.client.post('/upload-sessions/' + row['upload_id'] + '/complete',
                                     headers=self.headers, json={'review_library_id': 'family-a'})
        self.assertEqual(200, completed.status_code, completed.text)
        asset = completed.json()['asset_id']
        self.assertEqual(404, self.find_for_stop(body).status_code)
        self.mutate("UPDATE assets SET status='deleted' WHERE id=?", (asset,))
        self.assertEqual(404, self.find_for_stop(body).status_code)
        self.assertEqual('complete', self.f.rows('SELECT state FROM access_upload_transfers')[0][0])

    def test_revoked_membership_stops_transfer_before_reading_body(self):
        row,_=self.create();self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?",(self.f.member_id,))
        self.assertEqual(401,self.append(row).status_code);self.assertEqual(401,self.complete(row).status_code)
        self.assertFalse((self.f.incoming/'.transfers').exists())

    def test_bad_chunk_digest_and_full_digest_fail_without_receipt(self):
        row,_=self.create(sha256='0'*64)
        self.assertEqual(422,self.append(row,**{'X-Chunk-SHA256':'f'*64}).status_code)
        self.assertEqual(200,self.append(row).status_code)
        self.assertEqual(422,self.complete(row).status_code);self.assertEqual([],self.f.rows('SELECT * FROM access_uploads'))

    def test_incomplete_finish_and_overshoot_refused(self):
        row,_=self.create();self.assertEqual(409,self.complete(row).status_code)
        self.assertEqual(413,self.append(row,self.data+b'extra').status_code)
        self.assertEqual(0,self.client.get('/upload-sessions/'+row['upload_id'],headers=self.headers).json()['offset'])

    def test_crash_extra_bytes_truncate_to_committed_offset(self):
        row,_=self.create();self.append(row,self.data[:10])
        path=self.f.incoming/'.transfers'/(row['upload_id']+'.part')
        with path.open('ab') as stream:stream.write(b'crash-tail')
        self.assertEqual(200,self.append(row,self.data[10:],10).status_code)
        self.assertEqual(hashlib.sha256(self.data).hexdigest(),hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(200,self.complete(row).status_code)

    def test_commit_failure_rolls_back_offset_and_retry_repairs_tail(self):
        row,_=self.create()
        self.mutate("CREATE TRIGGER fail_offset BEFORE UPDATE OF offset ON access_upload_transfers BEGIN SELECT RAISE(ABORT,'synthetic'); END")
        self.assertEqual(503,self.append(row).status_code)
        self.mutate('DROP TRIGGER fail_offset')
        self.assertEqual(0,self.client.get('/upload-sessions/'+row['upload_id'],headers=self.headers).json()['offset'])
        self.assertEqual(200,self.append(row).status_code);self.assertEqual(200,self.complete(row).status_code)

    def test_video_uses_only_probe_job_and_history_video_kind(self):
        data=(Path(__file__).parent/'fixtures/home-video.mp4').read_bytes()
        row,_=self.create(data,kind='video',filename='movie.mp4');self.assertEqual(200,self.append(row,data).status_code)
        result=self.complete(row);self.assertEqual(200,result.status_code,result.text)
        self.assertEqual(['video_probe'],[r[0] for r in self.f.rows('SELECT type FROM tasks')])
        history=self.client.get('/uploads?page=1',headers=self.headers).json()['items'][0]
        self.assertEqual('video',history['kind']);self.assertEqual('awaiting_review',history['state'])

    def test_type_spoof_and_missing_video_boxes_refused(self):
        for i,data in enumerate((self.data,b'not a movie',b'\x00\x00\x00\x18ftypisom0000isommp42')):
            row,_=self.create(data,kind='video',filename='movie.mp4',request_id=f'{i:032x}')
            self.assertEqual(200,self.append(row,data).status_code);self.assertEqual(415,self.complete(row).status_code)
        self.assertEqual([],self.f.rows('SELECT * FROM access_uploads'))

    def test_larger_than_old_limit_uses_only_bounded_chunks(self):
        head=fixture.png(64,64);block=b'0'*(1024*1024);size=len(head)+26*len(block)
        digest=hashlib.sha256(head)
        for _ in range(26):digest.update(block)
        row,_=self.create(bytes=size,sha256=digest.hexdigest())
        offset=0
        for data in (head,*([block]*26)):
            response=self.append(row,data,offset);self.assertEqual(200,response.status_code);offset+=len(data)
        result=self.complete(row);self.assertEqual(200,result.status_code,result.text)
        self.assertEqual(size,result.json()['bytes'])

    def test_web_video_boundary_and_large_resume_offsets_use_full_width(self):
        limit = 16 * 1024 ** 3
        row, body = self.create(kind='video', filename='holiday.mov', bytes=limit)
        self.assertEqual(row['bytes'], limit)
        self.assertEqual(row['chunk_bytes'], 4 * 1024 ** 2)
        # Simulate a restored ledger only. A missing staged prefix must still
        # prevent writing a tail, even with an otherwise valid 11-digit offset.
        offset = limit - CHUNK_BYTES
        self.mutate('UPDATE access_upload_transfers SET offset=? WHERE id=?', (offset, row['upload_id']))
        replay = self.client.post('/upload-sessions', headers=self.headers, json=body)
        self.assertEqual(replay.status_code, 201)
        self.assertEqual(replay.json(), {**row, 'offset': offset})
        self.assertEqual(self.append(row, b'end', offset).status_code, 409)
        self.assertEqual(self.complete(row).status_code, 409)
        self.assertEqual(self.f.rows('SELECT count(*) FROM access_uploads')[0][0], 0)

    def test_limits_and_filename_traversal_are_rejected(self):
        _,body=self.create()
        for changes,status in [({'bytes':MAX_IMAGE_BYTES+1},413),({'kind':'video','bytes':MAX_VIDEO_BYTES+1},413),({'bytes':True},400),({'filename':'../secret'},400),({'filename':'C:\\secret'},400),({'kind':'audio'},400)]:
            self.assertEqual(status,self.client.post('/upload-sessions',headers=self.headers,json={**body,**changes}).status_code)
        self.assertEqual(400,self.client.post('/upload-sessions?page=1',headers=self.headers,json=body).status_code)

    def test_cookie_csrf_and_anonymous_denied(self):
        _,body=self.create()
        self.assertEqual(401,self.client.post('/upload-sessions',json=body).status_code)
        self.assertEqual(403,self.client.post('/upload-sessions',headers={'Cookie':COOKIE+'='+self.f.member_token},json=body).status_code)

    def test_oversized_chunk_rejected_and_slots_released(self):
        row,_=self.create(bytes=CHUNK_BYTES+1)
        self.assertEqual(413,self.append(row,b'x'*(CHUNK_BYTES+1)).status_code)
        self.assertEqual(200,self.append(row,b'x').status_code)

    def test_completion_commit_failure_can_retry_without_duplicate_asset(self):
        row,_=self.create();self.append(row)
        self.mutate("CREATE TRIGGER fail_finish BEFORE UPDATE OF state ON access_upload_transfers BEGIN SELECT RAISE(ABORT,'synthetic'); END")
        self.assertEqual(503,self.complete(row).status_code)
        self.assertEqual([],self.f.rows('SELECT * FROM access_uploads'))
        self.mutate('DROP TRIGGER fail_finish')
        result=self.complete(row);self.assertEqual(200,result.status_code,result.text)
        self.assertEqual(1,len(self.f.rows('SELECT * FROM access_uploads')))

    def test_untrusted_nested_json_is_invalid_not_an_internal_error(self):
        _,body=self.create()
        for value in ([],{},None):
            response=self.client.post('/upload-sessions',headers=self.headers,json={**body,'kind':value})
            self.assertEqual(400,response.status_code,response.text)

    def test_valid_cookie_csrf_can_create_session(self):
        from app.access.transport import csrf_token
        _,body=self.create()
        response=self.client.post('/upload-sessions',headers={'Cookie':COOKIE+'='+self.f.member_token,
            'Origin':'https://photohouse.test','X-CSRF-Token':csrf_token(self.f.member_token)},json=body)
        self.assertEqual(201,response.status_code,response.text)

    def test_same_transfer_busy_lock_refuses_without_waiting(self):
        row,_=self.create();transfers=Transfers(self.f.runtime)
        with transfers.lock(self.f.member_token,row['upload_id']):
            self.assertEqual(429,self.append(row).status_code)
        self.assertEqual(200,self.append(row).status_code)

    def test_windows_crt_busy_errno_is_normalized_only_at_lock_acquisition(self):
        class FakeMsvcrt:
            LK_NBLCK=1
            def __init__(self,error):self.error=error
            def locking(self,fd,mode,count):raise self.error

        with tempfile.TemporaryFile() as stream:
            with self.assertRaises(BlockingIOError):
                _acquire_windows_byte_lock(stream.fileno(),FakeMsvcrt(OSError(errno.EACCES,'busy')))
        with tempfile.TemporaryFile() as stream:
            with self.assertRaises(OSError) as raised:
                _acquire_windows_byte_lock(stream.fileno(),FakeMsvcrt(OSError(errno.EIO,'storage failure')))
            self.assertEqual(errno.EIO,raised.exception.errno)
        with tempfile.TemporaryFile() as stream:
            with patch('app.access.resumable.os.write',side_effect=PermissionError(errno.EACCES,'storage denied')):
                with self.assertRaises(PermissionError) as raised:
                    _acquire_windows_byte_lock(stream.fileno(),FakeMsvcrt(None))
            self.assertEqual(errno.EACCES,raised.exception.errno)

    def test_lock_body_error_propagates_closes_descriptor_and_allows_retry(self):
        row,_=self.create();transfers=Transfers(self.f.runtime);opened=[]
        original_open=os.open
        def capture_lock_descriptor(path,*args,**kwargs):
            fd=original_open(path,*args,**kwargs)
            if str(path).endswith('.lock'):opened.append(fd)
            return fd
        with patch('app.access.resumable.os.open',side_effect=capture_lock_descriptor):
            with self.assertRaisesRegex(BlockingIOError,'synthetic body failure'):
                with transfers.lock(self.f.member_token,row['upload_id']):
                    raise BlockingIOError('synthetic body failure')
        self.assertEqual(1,len(opened))
        with self.assertRaises(OSError):os.fstat(opened[0])
        self.assertEqual(200,self.append(row).status_code)

    def test_windows_eacces_lock_contention_returns_upload_busy(self):
        row,_=self.create();transfers=Transfers(self.f.runtime)
        def locked_out(*_args):
            raise OSError(errno.EACCES, 'synthetic Windows lock contention')
        msvcrt=SimpleNamespace(LK_NBLCK=1, LK_UNLCK=2, locking=locked_out)
        with patch.dict(sys.modules, {'msvcrt': msvcrt}), \
                patch('app.access.resumable._is_windows', return_value=True):
            with self.assertRaises(TransportError) as caught:
                with transfers.lock(self.f.member_token,row['upload_id']):
                    self.fail('contended lock must not be acquired')
        self.assertEqual(429,caught.exception.status)
        self.assertEqual('Upload busy',caught.exception.message)

    def test_windows_unrelated_lock_error_remains_visible(self):
        row,_=self.create();transfers=Transfers(self.f.runtime)
        def failed_lock(*_args):
            raise OSError(errno.EIO, 'synthetic Windows lock I/O failure')
        msvcrt=SimpleNamespace(LK_NBLCK=1, LK_UNLCK=2, locking=failed_lock)
        with patch.dict(sys.modules, {'msvcrt': msvcrt}), \
                patch('app.access.resumable._is_windows', return_value=True):
            with self.assertRaises(OSError) as caught:
                with transfers.lock(self.f.member_token,row['upload_id']):
                    self.fail('failed lock must not be acquired')
        self.assertEqual(errno.EIO,caught.exception.errno)

    def test_lock_body_blocking_error_is_not_rewritten_as_upload_busy(self):
        row,_=self.create();transfers=Transfers(self.f.runtime)
        msvcrt=SimpleNamespace(LK_NBLCK=1, LK_UNLCK=2, locking=lambda *_args: None)
        with patch.dict(sys.modules, {'msvcrt': msvcrt}), \
                patch('app.access.resumable._is_windows', return_value=True):
            with self.assertRaises(BlockingIOError):
                with transfers.lock(self.f.member_token,row['upload_id']):
                    raise BlockingIOError('synthetic transfer-body error')
