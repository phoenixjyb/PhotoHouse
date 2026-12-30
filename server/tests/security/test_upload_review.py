"""Protected HTTP review of member uploads.

These tests compose ``PromotionTests`` for its migrated synthetic database and file roots.  They
deliberately do not subclass it: importing this module must not discover and rerun the promotion
or operator-command suites.
"""
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys
import unittest
import json
from unittest.mock import patch

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
import test_promotion as promotion_base
from app.access.transport import csrf_token, COOKIE, TransportError
from app.access.media import MediaRuntime
from app.photo_delivery import PhotoCache


class UploadReviewTests(unittest.TestCase):
    """The review route is a library-scoped, owner/operator-only capability."""

    @classmethod
    def setUpClass(cls):
        promotion_base.PromotionTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        promotion_base.PromotionTests.tearDownClass()

    def setUp(self):
        self.fixture = promotion_base.PromotionTests(
            'test_promotion_moves_the_file_and_makes_the_photo_visible')
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)

        # Import the new runtime lazily so this file remains a pure composition test while the
        # backend feature is being developed in parallel.
        from app.access.upload_review import UploadReviewRuntime
        self.UploadReviewRuntime = UploadReviewRuntime
        self.runtime = UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=None)
        self.client = TestClient(
            self._app(self.runtime), base_url='https://photohouse.test',
            client=('192.0.2.41', 23457))
        self.addCleanup(self.client.close)

    def _app(self, runtime=None, *, cache=None):
        from app.main import create_app
        if runtime is None:
            runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=cache)
        return create_app(access_runtime=self.fixture.access,
                          upload_review_runtime=runtime)

    def _headers(self, token, **extra):
        values = {'Authorization': 'Bearer ' + token}
        values.update(extra)
        return values

    def _upload(self, data=None, filename='photo.png'):
        return self.fixture.upload(data or promotion_base.png(640, 480), filename=filename)

    def _upload_video(self, data=None):
        from app.access.resumable import Transfers
        if data is None:
            data = (ROOT / 'tests/security/fixtures/home-video.mp4').read_bytes()
        transfers = Transfers(self.fixture.uploads)
        digest = sha256(data).hexdigest()
        row = transfers.create(self.fixture.member_token, dict(
            request_id='1'*32, batch='2'*32, filename='synthetic.mp4',
            bytes=len(data), sha256=digest, kind='video'))
        transfers.append(self.fixture.member_token, row['upload_id'], 0, data, digest)
        return data, transfers, row['upload_id'], transfers.complete(
            self.fixture.member_token, row['upload_id'])

    def _rows(self, sql, args=()):
        return self.fixture.rows(sql, args)

    def _review(self, asset_id, token=None, library='family-a'):
        token = token or self.fixture.owner_token
        return self.client.post(
            f'/admin/uploads/{asset_id}/review?library={library}',
            headers=self._headers(token), json={})

    def _approve(self, asset_id, plan, token=None, library='family-a', **headers):
        token = token or self.fixture.owner_token
        values = self._headers(token, **headers)
        return self.client.post(
            f'/admin/uploads/{asset_id}/approve?library={library}',
            headers=values, json={'plan': plan})

    def test_owner_review_approve_moves_one_photo_and_makes_it_visible(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        self.assertNotIn(str(asset_id), self.fixture.gallery(self.fixture.owner_token))

        reviewed = self._review(asset_id)
        self.assertEqual(reviewed.status_code, 200, reviewed.text)
        body = reviewed.json()
        self.assertEqual(set(body), {
            'plan', 'asset_id', 'library_id', 'current_readers', 'current_original_readers'})
        self.assertIsInstance(body['plan'], str)
        self.assertEqual(body['asset_id'], str(asset_id))
        self.assertEqual(body['library_id'], 'family-a')
        self.assertNotIn('path', reviewed.text.lower())

        approved = self._approve(asset_id, body['plan'])
        self.assertEqual(approved.status_code, 200, approved.text)
        self.assertEqual(approved.json(), {
            'asset_id': str(asset_id), 'library_id': 'family-a', 'state': 'assigned'})
        self.assertIn(str(asset_id), self.fixture.gallery(self.fixture.owner_token))
        self.assertEqual(self._rows(
            'SELECT count(*) FROM access_provisioning_receipts')[0][0], 1)
        self.assertEqual(self._rows(
            'SELECT state FROM access_uploads WHERE asset_id=?', (asset_id,))[0][0], 'assigned')

    def test_upload_review_and_approval_reuse_the_primary_deletion_guard(self):
        from dataclasses import replace
        from app.access.runtime import ExistingDatabase

        class Guard:
            calls = 0
            def assert_current(self, connection):
                if tuple(connection.execute('''SELECT namespace,applied_seq,applied_digest
                        FROM access_original_deletion_state WHERE id=1''').fetchone()) != marker:
                    raise RuntimeError('synthetic deletion marker mismatch')
                self.calls += 1

        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        marker = ('00000000-0000-4000-8000-000000000001', 0, '0' * 64)
        self.fixture.mutate('INSERT INTO access_original_deletion_state VALUES (1,?,?,?)', marker)
        guard = Guard()
        access = replace(self.fixture.access, connection_factory=ExistingDatabase(
            self.fixture.path.resolve(), original_deletions=guard))
        self.fixture.access = access
        self.fixture.uploads = replace(self.fixture.uploads, access=access)
        self.runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=None)
        self.client.close()
        self.client = TestClient(
            self._app(self.runtime), base_url='https://photohouse.test',
            client=('192.0.2.41', 23457))

        reviewed = self._review(asset_id)
        self.assertEqual(reviewed.status_code, 200, reviewed.text)
        after_review = guard.calls
        self.assertGreater(after_review, 0)

        approved = self._approve(asset_id, reviewed.json()['plan'])
        self.assertEqual(approved.status_code, 200, approved.text)
        self.assertGreater(guard.calls, after_review)

    def test_video_review_approval_preserves_original_without_photo_preview(self):
        data, transfers, upload_id, receipt = self._upload_video()
        asset_id=receipt['asset_id']
        listing=self.client.get('/admin/uploads?library=family-a&page=1',headers=self._headers(self.fixture.owner_token))
        self.assertEqual(200,listing.status_code,listing.text)
        self.assertEqual('video',listing.json()['items'][0]['kind'])
        preview=self.client.get(f'/admin/uploads/{asset_id}/preview?library=family-a',headers=self._headers(self.fixture.owner_token))
        self.assertEqual(404,preview.status_code)
        reviewed=self._review(asset_id);self.assertEqual(200,reviewed.status_code,reviewed.text)
        approved=self._approve(asset_id,reviewed.json()['plan']);self.assertEqual(200,approved.status_code,approved.text)
        self.assertIn(asset_id,self.fixture.gallery(self.fixture.owner_token))
        stored=self._rows('SELECT path,mime FROM assets WHERE id=?',(asset_id,))[0]
        self.assertEqual('video/mp4',stored[1]);self.assertEqual(data,Path(stored[0]).read_bytes())
        self.assertEqual(receipt,transfers.complete(self.fixture.member_token,upload_id))

    def test_video_preview_requires_explicit_selector_and_current_owner_operator(self):
        _, _, _, receipt = self._upload_video()
        path = f"/admin/uploads/{receipt['asset_id']}/preview?library=family-a"
        url = path + '&video=1'
        owner = self._headers(self.fixture.owner_token)
        unavailable = self.client.get(url, headers=owner)
        self.assertEqual(unavailable.status_code, 503, unavailable.text)
        self.assertEqual(unavailable.json(), {'detail': 'Video preview unavailable'})

        with patch('app.access.upload_review.render_video_preview', return_value=b'derived') as render:
            for rejected, headers, status in (
                (path, owner, 404),
                (path + '&video=0', owner, 400),
                (url + '&video=1', owner, 400),
                (url, {}, 401),
                (url, self._headers(self.fixture.member_token), 401),
                (url, self._headers(self.fixture.other_token), 401),
                (url, {**owner, 'Cookie': f'{COOKIE}={self.fixture.owner_token}'}, 401),
            ):
                with self.subTest(status=status, url=rejected):
                    response = self.client.get(rejected, headers=headers)
                    self.assertEqual(response.status_code, status, response.text)
            cookie = {'Cookie': f'{COOKIE}={self.fixture.owner_token}'}
            self.assertEqual(self.client.get(url, headers=cookie).status_code, 403)
            self.assertEqual(self.client.get(
                url, headers={**cookie, 'Sec-Fetch-Site': 'cross-site'}).status_code, 403)
            photo = self._upload()
            self.assertEqual(self.client.get(
                f"/admin/uploads/{photo['asset_id']}/preview?library=family-a&video=1",
                headers=owner).status_code, 404)
            render.assert_not_called()
            for headers in (owner, {**cookie, 'Sec-Fetch-Site': 'same-origin'}):
                response = self.client.get(url, headers=headers)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.content, b'derived')
                self.assertEqual(response.headers['content-type'], 'video/mp4')
                self.assertEqual(response.headers['cache-control'], 'no-store')
                self.assertEqual(response.headers['cross-origin-resource-policy'], 'same-origin')
            self.assertEqual(render.call_count, 2)

    def test_video_preview_rechecks_authority_and_source_after_decode(self):
        data, _, _, receipt = self._upload_video()
        asset_id = receipt['asset_id']
        url = f'/admin/uploads/{asset_id}/preview?library=family-a&video=1'
        headers = self._headers(self.fixture.owner_token)
        member_args = (self.fixture.member_id, 'family-a')
        operator_args = (self.fixture.owner_id,)
        path = Path(self._rows('SELECT path FROM assets WHERE id=?', (asset_id,))[0][0])

        def replace_pending_source():
            sibling = path.with_name('substitution')
            sibling.write_bytes(data)
            sibling.replace(path)

        for action, restore, status in (
            (lambda: self.fixture.mutate('DELETE FROM access_operators WHERE account_id=?', operator_args),
             lambda: self.fixture.mutate('INSERT INTO access_operators VALUES (?)', operator_args), 401),
            (lambda: self.fixture.mutate(
                "UPDATE access_memberships SET status='revoked' WHERE account_id=? AND library_id=?",
                member_args), lambda: self.fixture.mutate(
                "UPDATE access_memberships SET status='approved' WHERE account_id=? AND library_id=?",
                member_args), 401),
            (replace_pending_source, lambda: None, 409),
        ):
            def render(*_args):
                action()
                return b'private derivative'

            with self.subTest(action=action), patch(
                    'app.access.upload_review.render_video_preview', side_effect=render) as worker:
                try:
                    response = self.client.get(url, headers=headers)
                    self.assertEqual(response.status_code, status, response.text)
                    self.assertNotIn(b'private derivative', response.content)
                    worker.assert_called_once()
                finally:
                    restore()

        reviewed = self._review(asset_id)
        self.assertEqual(reviewed.status_code, 200, reviewed.text)
        approved = self._approve(asset_id, reviewed.json()['plan'])
        self.assertEqual(approved.status_code, 200, approved.text)
        with patch('app.access.upload_review.render_video_preview') as render:
            self.assertEqual(self.client.get(url, headers=headers).status_code, 401)
            render.assert_not_called()

    def test_video_preview_refuses_a_redirected_decoder_before_opening_media(self):
        from app.access import upload_video_preview

        tool = ROOT / 'tools' / 'ffmpeg'
        with (patch.object(Path, 'resolve', return_value=ROOT / 'incoming' / 'ffmpeg'),
              patch.object(upload_video_preview.os, 'open') as opened,
              patch.object(upload_video_preview.subprocess, 'Popen') as spawn):
            with self.assertRaises(TransportError) as refusal:
                upload_video_preview.render_video_preview(tool, ROOT / 'unused', ())
            self.assertEqual(refusal.exception.status, 503)
            opened.assert_not_called()
            spawn.assert_not_called()

    def test_video_preview_caps_worker_output_and_reaps_a_timed_out_worker(self):
        from app.access import upload_video_preview

        spawn = subprocess.Popen
        executable = Path(sys.executable).resolve()
        source = ROOT / 'tests/security/fixtures/home-video.mp4'
        for code, expected in (
            ("import time; time.sleep(30)", 503),
            ("import sys; sys.stdout.buffer.write(b'x' * 65); sys.stdout.flush(); "
             "import time; time.sleep(30)", 415),
        ):
            spawned = []

            def mock_ffmpeg(command, **kwargs):
                self.assertEqual(command[command.index('-protocol_whitelist') + 1], 'fd')
                self.assertEqual(command[command.index('-i') + 1], 'fd:')
                self.assertNotIn(str(source), command)
                process = spawn([str(executable), '-I', '-c', code], **kwargs)
                spawned.append(process)
                return process

            with (self.subTest(status=expected), source.open('rb') as opened,
                  patch.object(upload_video_preview.subprocess, 'Popen', side_effect=mock_ffmpeg),
                  patch.object(upload_video_preview, 'MAX_OUTPUT_BYTES', 64),
                  patch.object(upload_video_preview, 'RENDER_SECONDS', 0.5)):
                with self.assertRaises(TransportError) as refusal:
                    upload_video_preview._transcode(executable, opened)
                self.assertEqual(refusal.exception.status, expected)
                self.assertEqual(len(spawned), 1)
                self.assertIsNotNone(spawned[0].returncode)
                self.assertTrue(spawned[0].stdout.closed)

    @unittest.skipUnless(os.environ.get('PHOTOHOUSE_TEST_FFMPEG') and
                         os.environ.get('PHOTOHOUSE_TEST_FFPROBE'), 'Explicit FFmpeg tools required')
    def test_real_video_preview_is_silent_playable_and_keeps_trailing_moov_original(self):
        from app.access.upload_video_preview import MAX_OUTPUT_BYTES

        ffmpeg = Path(os.environ['PHOTOHOUSE_TEST_FFMPEG'])
        ffprobe = Path(os.environ['PHOTOHOUSE_TEST_FFPROBE'])
        self.assertTrue(ffmpeg.is_absolute() and ffprobe.is_absolute())
        source = ROOT / 'tests/security/fixtures/home-video.mp4'
        # Deliberately create a non-faststart video with source metadata and audio.
        # Reuse the repository's generated streams instead of household media.
        fixture = self.fixture.root / 'source.mp4'
        subprocess.run(
            [str(ffmpeg), '-nostdin', '-loglevel', 'error', '-stream_loop', '11',
             '-i', str(source), '-map', '0', '-c', 'copy', '-metadata',
             'title=private-synthetic-tag', str(fixture)], check=True, timeout=10)
        data, _, _, receipt = self._upload_video(fixture.read_bytes())
        self.assertGreater(data.find(b'moov'), data.find(b'mdat'))
        asset = receipt['asset_id']
        incoming = Path(self._rows('SELECT path FROM assets WHERE id=?', (asset,))[0][0])
        runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, video_preview_ffmpeg=ffmpeg)
        with TestClient(self._app(runtime), base_url='https://photohouse.test') as client:
            response = client.get(f'/admin/uploads/{asset}/preview?library=family-a&video=1',
                                  headers=self._headers(self.fixture.owner_token))
        self.assertEqual(response.status_code, 200, response.text[:300])
        derivative = response.content
        self.assertLessEqual(len(derivative), MAX_OUTPUT_BYTES)
        self.assertNotIn(b'private-synthetic-tag', derivative)
        self.assertNotEqual(sha256(data).digest(), sha256(derivative).digest())
        info = subprocess.run(
            [str(ffprobe), '-v', 'error', '-count_frames', '-protocol_whitelist', 'pipe',
             '-show_entries', 'stream=codec_name,codec_type,width,height,duration,nb_read_frames',
             '-of', 'json', 'pipe:0'], input=derivative, capture_output=True,
            check=True, timeout=10)
        probed = json.loads(info.stdout)
        self.assertEqual(probed['streams'], [
            {'codec_name': 'h264', 'codec_type': 'video', 'width': 320, 'height': 180,
             'duration': '4.000000', 'nb_read_frames': '60'}])
        self.assertEqual(incoming.read_bytes(), data)
        self.assertEqual(list(self.fixture.originals.iterdir()), [])
        self.assertEqual(self._rows(
            'SELECT state FROM access_uploads WHERE asset_id=?', (asset,))[0][0], 'incoming')

    def test_gallery_orders_approved_null_date_upload_before_dated_assets_and_filters_scope(self):
        # Keep every captured date strictly before the synthetic upload receipt time.  The
        # approved upload has no captured date, so the gallery must use its received-at fallback.
        dated = [(1000 + i, datetime.fromtimestamp(
            promotion_base.NOW - (i + 1) * 86400, timezone.utc).isoformat())
                 for i in range(26)]
        deleted = 1100
        foreign = 1101
        with closing(self.fixture.connection()) as db:
            db.executemany('''INSERT INTO assets(id,path,hash_sha256,status,mime,width,height,taken_at)
                VALUES (?,?,?,'active','image/jpeg',640,480,?)''',
                [(asset_id, f'captured/{asset_id}.jpg', f'hash-{asset_id}', taken_at)
                 for asset_id, taken_at in dated])
            db.execute('''INSERT INTO assets(id,path,hash_sha256,status,mime,width,height,taken_at)
                VALUES (?,?,?,'deleted','image/jpeg',640,480,?)''',
                       (deleted, 'deleted/1100.jpg', 'hash-1100', dated[0][1]))
            db.execute('''INSERT INTO assets(id,path,hash_sha256,status,mime,width,height,taken_at)
                VALUES (?,?,?,'active','image/jpeg',640,480,?)''',
                       (foreign, 'foreign/1101.jpg', 'hash-1101', dated[0][1]))
            db.executemany('INSERT INTO access_asset_libraries(asset_id,library_id) VALUES (?,?)',
                           [(asset_id, 'family-a') for asset_id, _ in dated] +
                           [(deleted, 'family-a'), (foreign, 'family-b')])
            db.commit()

        pending = int(self._upload(data=promotion_base.png(641, 480), filename='pending.png')['asset_id'])
        uploaded = self._upload(data=promotion_base.png(642, 480), filename='approved.png')
        approved_id = int(uploaded['asset_id'])
        plan = self._review(approved_id).json()['plan']
        response = self._approve(approved_id, plan)
        self.assertEqual(response.status_code, 200, response.text)

        response = self.client.get('/assets?library=family-a&page=1&page_size=24',
                                   headers=self._headers(self.fixture.owner_token))
        self.assertEqual(response.status_code, 200, response.text)
        items = response.json()['items']
        ids = [int(item['id']) for item in items]
        self.assertEqual(ids[0], approved_id)
        self.assertIsNone(items[0]['taken_at'])
        self.assertEqual(ids[1:], [asset_id for asset_id, _ in dated[:23]])

        # A real captured date remains authoritative over the upload receipt fallback.  Make the
        # approved upload's capture date older than the newest seeded asset and verify its place.
        captured = self._upload(data=promotion_base.png(643, 480), filename='captured.png')
        captured_id = int(captured['asset_id'])
        with closing(self.fixture.connection()) as db:
            db.execute('UPDATE assets SET taken_at=? WHERE id=?',
                       (dated[10][1], captured_id))
            db.commit()
        captured_plan = self._review(captured_id).json()['plan']
        self.assertEqual(self._approve(captured_id, captured_plan).status_code, 200)
        all_items = self.client.get('/assets?library=family-a&page=1&page_size=100',
                                    headers=self._headers(self.fixture.owner_token)).json()['items']
        all_ids = [int(item['id']) for item in all_items]
        self.assertEqual(all_ids.index(captured_id), 11)
        self.assertEqual(all_items[all_ids.index(captured_id)]['taken_at'], dated[10][1])

        # The full scope snapshot confirms that pending, deleted, and foreign rows stay hidden.
        ids = all_ids
        self.assertNotIn(pending, ids)
        self.assertNotIn(deleted, ids)
        self.assertNotIn(foreign, ids)

    def test_list_is_paginated_and_reveals_only_reviewable_member_uploads(self):
        uploaded = [self._upload(data=promotion_base.png(320 + i, 240), filename=f'{i}.png')
                    for i in range(11)]
        response = self.client.get('/admin/uploads?library=family-a&page=1',
                                   headers=self._headers(self.fixture.owner_token))
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['library_id'], 'family-a')
        self.assertEqual(body['page'], 1)
        self.assertEqual(body['page_size'], 10)
        self.assertEqual(body['total'], 11)
        self.assertTrue(body['can_review'])
        self.assertEqual(len(body['items']), 10)
        self.assertEqual(set(body['items'][0]),
                         {'id', 'uploader', 'created_at', 'bytes', 'width', 'height', 'preview_url', 'kind'})
        self.assertNotIn(str(self.fixture.incoming), response.text)
        second_page = self.client.get('/admin/uploads?library=family-a&page=2',
                                      headers=self._headers(self.fixture.owner_token))
        self.assertEqual(second_page.status_code, 200, second_page.text)
        self.assertEqual(len(second_page.json()['items']), 1)
        self.assertEqual({item['id'] for item in body['items']} |
                         {item['id'] for item in second_page.json()['items']},
                         {str(item['asset_id']) for item in uploaded})

    def test_review_note_availability_is_opt_in_destination_bound_and_read_only(self):
        f = self.fixture
        scoped = f.uploads.store(f.member_token, promotion_base.png(643, 481),
                                 'one.png', 'a' * 32, 'family-a')['asset_id']
        legacy = self._upload()['asset_id']
        for asset, enabled in ((scoped, True), (legacy, False)):
            base = f'/admin/uploads/{asset}/review?library=family-a'
            prior = self._review(asset).json()
            self.assertNotIn('notes_available', prior)
            for version in ('0', '4', '2&version=2'):
                invalid = self.client.post(base + '&version=' + version,
                                           headers=self._headers(f.owner_token), json={})
                self.assertEqual(400, invalid.status_code)
            response = self.client.post(base + '&version=2',
                                        headers=self._headers(f.owner_token), json={})
            self.assertEqual(200, response.status_code)
            current = response.json()
            self.assertEqual(set(prior) | {'notes_available'}, set(current))
            self.assertIs(current['notes_available'], enabled)
            self.assertEqual(str(asset), current['asset_id'])
            denied = self.client.post(base + '&version=2',
                                      headers=self._headers(f.member_token), json={})
            self.assertIn(denied.status_code, (401, 403))
            self.assertNotIn('notes_available', denied.text)
            self.assertEqual([], self._rows('SELECT * FROM access_asset_libraries WHERE asset_id=?', (asset,)))

    def _addressed_photo(self, width=640):
        f = self.fixture
        return f.uploads.store(f.member_token, promotion_base.png(width, 480),
                               'one.png', 'a' * 32, 'family-a')['asset_id']

    def _decision(self, asset):
        response = self.client.post(f'/admin/uploads/{asset}/review?library=family-a&version=3',
                                    headers=self._headers(self.fixture.owner_token), json={})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def _reject(self, asset, plan, *, token=None, library='family-a'):
        return self.client.post(f'/admin/uploads/{asset}/reject?library={library}',
                                headers=self._headers(token or self.fixture.owner_token),
                                json={'plan': plan})

    def test_reject_keeps_original_and_jobs_private_across_retry_and_old_approval(self):
        from app.access.service import Conflict
        from app.access.upload_updates import upload_updates
        f = self.fixture
        aid = self._addressed_photo()
        # Old unassignments can still have a historical approval mode.
        f.mutate("UPDATE access_uploads SET approval_mode='automatic' WHERE asset_id=?", (aid,))
        source = Path(self._rows('SELECT path FROM assets WHERE id=?', (aid,))[0][0])
        keep = source.read_bytes()
        before = self._rows('SELECT * FROM tasks ORDER BY id')
        first, stale = self._decision(aid), self._decision(aid)
        self.assertNotIn(str(f.incoming), first['reject_plan'])
        self.assertEqual(self._reject(aid, first['plan']).status_code, 400)
        self.assertEqual(self._approve(aid, first['reject_plan']).status_code, 400)
        for _ in range(2):
            response = self._reject(aid, first['reject_plan'])
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), dict(asset_id=aid, library_id='family-a', state='rejected'))
            self.assertIn('no-store', response.headers['cache-control'])
        self.assertEqual(self._reject(aid, stale['reject_plan']).status_code, 409)
        self.assertEqual(self._approve(aid, stale['plan']).status_code, 409)
        self.assertEqual(self.runtime.list(f.owner_token, 'family-a', 1)['total'], 0)
        self.assertEqual(f.uploads.centre(f.member_token, 'family-a')['awaiting_review'], 0)
        self.assertEqual(f.uploads.history(f.member_token)['items'][0]['state'], 'unavailable')
        updates = upload_updates(f.uploads, f.member_token, 'family-a', 1, None)
        self.assertEqual((updates['items'], updates['pending']), ([], False))
        self.assertNotIn(aid, f.gallery(f.owner_token))
        self.assertEqual(self._rows('SELECT * FROM access_asset_libraries WHERE asset_id=?',(aid,)), [])
        self.assertEqual(len(self._rows("SELECT 1 FROM access_audit WHERE action='web.reject_upload'")), 1)
        self.assertEqual(len(self._rows("SELECT 1 FROM access_provisioning_receipts")), 1)
        self.assertEqual(self._review(aid).status_code, 401)
        self.assertEqual(self.client.get(f'/admin/uploads/{aid}/preview?library=family-a',
                         headers=self._headers(f.owner_token)).status_code, 401)
        self.runtime.set_policy(f.owner_token, 'family-a', f.member_id, 'on')
        with self.assertRaises(Conflict):
            f.uploads.store(f.member_token, keep, 'again.png', 'c'*32, 'family-a')
        self.assertEqual(self._rows('SELECT * FROM tasks ORDER BY id'), before)
        self.assertEqual(source.read_bytes(), keep)
        self.assertEqual(list(f.originals.iterdir()), [])

    def test_rejected_video_completion_retry_is_unavailable_and_never_mapped(self):
        from app.access.resumable import Transfers
        f = self.fixture
        data = (ROOT / 'tests/security/fixtures/home-video.mp4').read_bytes()
        transfers = Transfers(f.uploads)
        digest = sha256(data).hexdigest()
        row = transfers.create(f.member_token, dict(request_id='a'*32, batch='b'*32,
            filename='private.mp4', bytes=len(data), sha256=digest, kind='video',
            destination_library_id='family-a'))
        uid = row['upload_id']
        transfers.append(f.member_token, uid, 0, data, digest)
        aid = transfers.complete(f.member_token, uid)['asset_id']
        path = Path(self._rows('SELECT path FROM assets WHERE id=?', (aid,))[0][0])
        decision = self._decision(aid)
        self.assertEqual(self._reject(aid, decision['reject_plan']).status_code, 200)
        self.assertEqual(transfers.complete(f.member_token, uid)['approval_state'], 'unavailable')
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(self.runtime.list(f.owner_token, 'family-a', 1)['items'], [])
        self.assertNotIn(aid, f.gallery(f.member_token))

    def test_rejection_blocks_late_auto_approval_and_notes_but_not_new_media(self):
        from app.access.annotations import Annotations
        f = self.fixture
        aid = self._addressed_photo()
        plan = self._decision(aid)['reject_plan']
        self.assertEqual(self._reject(aid, plan).status_code, 200)
        self.runtime.set_policy(f.owner_token, 'family-a', f.member_id, 'on')
        self.assertFalse(self.runtime.auto_approve(f.member_token, 'family-a', int(aid)))
        with f.access.connection_factory() as db:
            notes = Annotations(promotion_base.AccessService(db, clock=f.access.clock))
            with self.assertRaises(promotion_base.AccessDenied):
                notes.list(f.owner_token, 'family-a', int(aid), 1)
        newer = self._addressed_photo(659)
        self.assertTrue(self.runtime.auto_approve(f.member_token, 'family-a', int(newer)))
        gallery = f.gallery(f.owner_token)
        self.assertNotIn(aid, gallery)
        self.assertIn(newer, gallery)

    def test_rejection_cannot_cross_owners_targets_or_an_approval(self):
        f = self.fixture
        legacy = self._upload(promotion_base.png(643, 480))['asset_id']
        self.assertNotIn('reject_plan', self._decision(legacy))
        aid = self._addressed_photo()
        decision = self._decision(aid)
        plan = decision['reject_plan']
        changed = json.loads(plan)
        changed['seal'] = '0' * 64
        self.assertEqual(self._reject(legacy, plan).status_code, 400)
        self.assertEqual(self._reject(aid, json.dumps(changed)).status_code, 409)
        self.assertEqual(self._reject(aid, plan, token=f.member_token).status_code, 401)
        self.assertEqual(self._reject(aid, plan, token=f.other_token, library='family-b').status_code, 400)
        self.client.cookies.set(COOKIE, f.owner_token)
        self.assertEqual(self.client.post(f'/admin/uploads/{aid}/reject?library=family-a',
                                        json={'plan':plan}).status_code, 403)
        self.client.cookies.clear()
        self.assertEqual(self._approve(aid, decision['plan']).status_code, 200)
        self.assertEqual(self._reject(aid, plan).status_code, 409)
        self.assertIn(aid, f.gallery(f.owner_token))
        self.assertEqual(self._rows("SELECT 1 FROM access_audit WHERE action='web.reject_upload'"), [])

    def test_rejection_preserves_authority_and_rolls_back_on_receipt_failure(self):
        f = self.fixture
        aid = self._addressed_photo()
        plan = self._decision(aid)['reject_plan']
        f.mutate("""CREATE TRIGGER refuse_audit BEFORE INSERT ON access_audit
                    BEGIN SELECT RAISE(ABORT,'synthetic failure'); END""")
        self.assertEqual(self._reject(aid, plan).status_code, 503)
        self.assertEqual(self._rows("SELECT 1 FROM access_provisioning_receipts"), [])
        self.assertEqual(self.runtime.list(f.owner_token, 'family-a', 1)['total'], 1)
        f.mutate("DROP TRIGGER refuse_audit")
        f.mutate('UPDATE access_memberships SET revision=revision+1 WHERE account_id=?', (f.member_id,))
        self.assertEqual(self._reject(aid, plan).status_code, 409)
        plan = self._decision(aid)['reject_plan']
        f.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (f.member_id,))
        self.assertEqual(self._reject(aid, plan).status_code, 409)
        f.mutate("DELETE FROM access_operators WHERE account_id=?", (f.owner_id,))
        self.assertEqual(self._reject(aid, plan).status_code, 401)
        self.assertEqual(self._rows('SELECT status FROM assets WHERE id=?', (aid,))[0][0], 'active')

    def test_shared_member_inbox_counts_and_rows_exclude_other_destinations(self):
        f = self.fixture
        f.mutate("""INSERT INTO access_memberships
            (account_id,library_id,status,role,revision,expires_at,originals,approved_by)
            VALUES (?,'family-b','approved','viewer',1,NULL,0,?)""",
            (f.member_id, f.other_id))
        a = f.uploads.store(f.member_token, promotion_base.png(641, 480),
                            'one.png', '1' * 32, 'family-a')['asset_id']
        b = f.uploads.store(f.member_token, promotion_base.png(642, 480),
                            'two.png', '2' * 32, 'family-b')['asset_id']
        legacy = self._upload()['asset_id']
        for library, token, expected, hidden in (
                ('family-a', f.owner_token, a, b), ('family-b', f.other_token, b, a)):
            with self.subTest(library=library):
                response = self.client.get('/admin/uploads?library=' + library,
                                           headers=self._headers(token))
                self.assertEqual(200, response.status_code)
                data = response.json()
                self.assertTrue(data['can_review'])
                self.assertEqual(2, data['total'])
                self.assertEqual({str(expected), str(legacy)}, {row['id'] for row in data['items']})
                self.assertIn(self._review(hidden, token, library).status_code, (401, 403, 404))

    def test_member_nonoperator_sees_empty_list_and_cannot_review_or_approve(self):
        uploaded = self._upload()
        listing = self.client.get('/admin/uploads?library=family-a&page=1',
                                  headers=self._headers(self.fixture.member_token))
        self.assertEqual(listing.status_code, 401, listing.text)
        self.assertIn(self._review(int(uploaded['asset_id']), self.fixture.member_token).status_code,
                      (401, 403, 404))

    def test_owner_role_without_operator_registration_sees_no_review_records(self):
        uploaded = self._upload()
        with closing(self.fixture.connection()) as db:
            db.execute("UPDATE access_memberships SET role='owner' WHERE account_id=? AND library_id=?",
                       (self.fixture.member_id, 'family-a'))
            db.commit()
        listing = self.client.get('/admin/uploads?library=family-a&page=1',
                                  headers=self._headers(self.fixture.member_token))
        self.assertEqual(listing.status_code, 200, listing.text)
        self.assertFalse(listing.json()['can_review'])
        self.assertEqual(listing.json()['items'], [])
        self.assertNotIn(str(uploaded['asset_id']), listing.text)

    def test_foreign_library_and_foreign_upload_are_denied_without_metadata(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        for token, library in ((self.fixture.other_token, 'family-b'),
                               (self.fixture.owner_token, 'family-b')):
            with self.subTest(token=token, library=library):
                response = self.client.get(f'/admin/uploads?library={library}&page=1',
                                           headers=self._headers(token))
                self.assertIn(response.status_code, (200, 401, 403, 404))
                self.assertNotIn(str(asset_id), response.text)
                detail = self._review(asset_id, token=token, library=library)
                self.assertIn(detail.status_code, (401, 403, 404))
                self.assertNotIn(str(asset_id), detail.text)

    def test_revoked_uploader_cannot_be_reviewed_or_approved(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        with closing(self.fixture.connection()) as db:
            db.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=?",
                       (self.fixture.member_id,))
            db.commit()
        response = self.client.get('/admin/uploads?library=family-a&page=1',
                                   headers=self._headers(self.fixture.owner_token))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['items'], [])
        self.assertIn(self._review(asset_id).status_code, (401, 403, 404))

    def test_plan_is_bound_to_actor_library_asset_and_current_revisions(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        envelope = json.loads(plan)
        tampered_seal = dict(envelope)
        tampered_seal['seal'] = '0' * len(tampered_seal['seal'])
        tampered_target = json.loads(plan)
        tampered_target['plan']['target']['library_id'] = 'family-b'
        tampered_expected = json.loads(plan)
        tampered_expected['plan']['expected']['current_readers'] += 1
        cases = [
            ('tampered-seal', json.dumps(tampered_seal), self.fixture.owner_token, 'family-a'),
            ('tampered-target', json.dumps(tampered_target), self.fixture.owner_token, 'family-a'),
            ('tampered-expected', json.dumps(tampered_expected), self.fixture.owner_token, 'family-a'),
            ('foreign-library', plan, self.fixture.owner_token, 'family-b'),
            ('foreign-actor', plan, self.fixture.other_token, 'family-a'),
        ]
        for name, candidate, token, library in cases:
            with self.subTest(name=name):
                response = self._approve(asset_id, candidate, token=token, library=library)
                self.assertIn(response.status_code, (400, 401, 403, 404, 409))
        with closing(self.fixture.connection()) as db:
            db.execute('UPDATE access_memberships SET revision=revision+1 WHERE account_id=?',
                       (self.fixture.owner_id,))
            db.commit()
        stale = self._approve(asset_id, plan)
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_uploader_revocation_and_expiry_between_review_and_approval_are_rejected(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        with closing(self.fixture.connection()) as db:
            db.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=?",
                       (self.fixture.member_id,))
            db.commit()
        self.assertIn(self._approve(asset_id, plan).status_code, (401, 409))

        with closing(self.fixture.connection()) as db:
            db.execute("UPDATE access_memberships SET status='approved' WHERE account_id=?",
                       (self.fixture.member_id,))
            db.commit()
        uploaded = self._upload(data=promotion_base.png(641, 480), filename='expiry.png')
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        object.__setattr__(self.fixture.access, 'clock', lambda: promotion_base.NOW + 901)
        self.assertEqual(self._approve(asset_id, plan).status_code, 409)

    def test_actor_revocation_invalidates_a_plan(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        with closing(self.fixture.connection()) as db:
            db.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=? AND library_id=?",
                       (self.fixture.owner_id, 'family-a'))
            db.commit()
        revoked = self._approve(asset_id, plan)
        self.assertIn(revoked.status_code, (401, 403, 404, 409))

    def test_logout_invalidates_a_plan(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        logout = self.client.post('/auth/logout', headers=self._headers(self.fixture.owner_token))
        self.assertEqual(logout.status_code, 200, logout.text)
        after_logout = self._approve(asset_id, plan)
        self.assertIn(after_logout.status_code, (401, 403, 404, 409))

    def test_exact_retry_is_idempotent_and_emits_one_receipt(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        first = self._approve(asset_id, plan)
        retry = self._approve(asset_id, plan)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(retry.status_code, 200, retry.text)
        self.assertEqual(retry.json()['state'], 'assigned')
        self.assertEqual(self._rows('SELECT count(*) FROM access_provisioning_receipts')[0][0], 1)
        self.assertEqual(self._rows("SELECT count(*) FROM tasks WHERE state='pending'")[0][0], 5)
        self.assertEqual(self._rows("SELECT count(*) FROM tasks WHERE state='awaiting_review'")[0][0], 0)
        self.assertEqual([p for p in self.fixture.incoming.rglob('*') if p.is_file()], [])

    def test_replay_after_offline_unassignment_is_rejected(self):
        uploaded = self._upload()
        asset_id = int(uploaded['asset_id'])
        plan = self._review(asset_id).json()['plan']
        approved = self._approve(asset_id, plan)
        self.assertEqual(approved.status_code, 200, approved.text)

        # Simulate the reviewed offline inverse operation that removes the current mapping and
        # returns the bytes to the incoming root. The original web plan must remain unusable.
        unassign = self.fixture.planned('unassign', library_id='family-a',
                                         operator_account_id=self.fixture.owner_id,
                                         asset_ids=[asset_id])
        promotion_base.unassign_assets(unassign, review=self.fixture.review(unassign),
                                       clock=lambda: promotion_base.NOW)
        replay = self._approve(asset_id, plan)
        self.assertEqual(replay.status_code, 409, replay.text)

    def test_disabled_default_is_503_and_preview_requires_configured_cache(self):
        from app.main import create_app
        disabled = TestClient(create_app(access_runtime=self.fixture.access),
                              base_url='https://photohouse.test')
        self.addCleanup(disabled.close)
        response = disabled.get('/admin/uploads?library=family-a&page=1',
                                headers=self._headers(self.fixture.owner_token))
        self.assertEqual(response.status_code, 503)
        uploaded = self._upload()
        preview = self.client.get(f"/admin/uploads/{uploaded['asset_id']}/preview?library=family-a",
                                  headers=self._headers(self.fixture.owner_token))
        self.assertIn(preview.status_code, (403, 404, 503))
        ordinary = self.client.get(f"/assets/{uploaded['asset_id']}/thumbnail?library=family-a",
                                   headers=self._headers(self.fixture.owner_token))
        self.assertIn(ordinary.status_code, (403, 404, 503))

    def test_configured_media_runtime_still_denies_incoming_thumbnail(self):
        from app.main import create_app
        from app.access.media import MediaRuntime
        runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=None)
        app = create_app(access_runtime=self.fixture.access,
                          media_runtime=MediaRuntime((self.fixture.originals,), self.fixture.root / 'derived'),
                          upload_review_runtime=runtime)
        client = TestClient(app, base_url='https://photohouse.test')
        self.addCleanup(client.close)
        uploaded = self._upload()
        response = client.get(f"/assets/{uploaded['asset_id']}/thumbnail?library=family-a",
                              headers=self._headers(self.fixture.owner_token))
        self.assertIn(response.status_code, (401, 403, 404))

    def test_runtime_configuration_requires_explicit_review_opt_in(self):
        from app.access.runtime import RuntimeConfiguration
        disabled = RuntimeConfiguration(
            self.fixture.path.resolve(), 'https://photohouse.test',
            (self.fixture.originals,), self.fixture.root / 'derived',
            incoming_root=self.fixture.incoming).build_app()
        self.assertIsNone(getattr(disabled.state, 'upload_review_runtime', None))
        enabled = RuntimeConfiguration(
            self.fixture.path.resolve(), 'https://photohouse.test',
            (self.fixture.originals,), self.fixture.root / 'derived',
            incoming_root=self.fixture.incoming, upload_review_enabled=True).build_app()
        self.assertIsInstance(enabled.state.upload_review_runtime, self.UploadReviewRuntime)

    def test_cookie_writes_require_standard_csrf_and_preview_is_jpeg(self):
        uploaded = self._upload()
        cache = PhotoCache(self.fixture.root / 'photo-cache')
        runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=cache)
        client = TestClient(self._app(runtime), base_url='https://photohouse.test')
        self.addCleanup(client.close)
        client.cookies.set(COOKIE, self.fixture.owner_token)
        no_csrf = client.post(
            f"/admin/uploads/{uploaded['asset_id']}/review?library=family-a")
        self.assertEqual(no_csrf.status_code, 403)
        csrf = csrf_token(self.fixture.owner_token)
        with patch.object(PhotoCache, 'render_opened', return_value=b'\xff\xd8\xff\xd9'):
            reviewed = client.post(
                f"/admin/uploads/{uploaded['asset_id']}/review?library=family-a",
                headers={'Origin': 'https://photohouse.test', 'X-CSRF-Token': csrf}, json={})
            self.assertEqual(reviewed.status_code, 200, reviewed.text)
            preview = client.get(
                f"/admin/uploads/{uploaded['asset_id']}/preview?library=family-a",
                headers={'Origin': 'https://photohouse.test'})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.headers['content-type'].split(';')[0], 'image/jpeg')
        self.assertNotIn(str(self.fixture.incoming), preview.text)

    def test_preview_rechecks_actor_and_uploader_after_decode(self):
        cache = PhotoCache(self.fixture.root / 'photo-cache')
        runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=cache)
        client = TestClient(self._app(runtime), base_url='https://photohouse.test')
        self.addCleanup(client.close)
        uploaded = self._upload()

        def revoke_actor(*_args):
            with closing(self.fixture.connection()) as db:
                db.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=? AND library_id=?",
                           (self.fixture.owner_id, 'family-a'))
                db.commit()
            return b'\xff\xd8\xff\xd9'

        with patch.object(PhotoCache, 'render_opened', side_effect=revoke_actor):
            response = client.get(f"/admin/uploads/{uploaded['asset_id']}/preview?library=family-a",
                                  headers=self._headers(self.fixture.owner_token))
        self.assertIn(response.status_code, (401, 403, 409))
        self.assertNotEqual(response.headers.get('content-type'), 'image/jpeg')

    def test_preview_rechecks_uploader_after_decode(self):
        cache = PhotoCache(self.fixture.root / 'photo-cache')
        runtime = self.UploadReviewRuntime(upload=self.fixture.uploads, photo_cache=cache)
        client = TestClient(self._app(runtime), base_url='https://photohouse.test')
        self.addCleanup(client.close)
        uploaded = self._upload()

        def revoke_uploader(*_args):
            with closing(self.fixture.connection()) as db:
                db.execute("UPDATE access_memberships SET status='revoked' WHERE account_id=? AND library_id=?",
                           (self.fixture.member_id, 'family-a'))
                db.commit()
            return b'\xff\xd8\xff\xd9'

        with patch.object(PhotoCache, 'render_opened', side_effect=revoke_uploader):
            response = client.get(f"/admin/uploads/{uploaded['asset_id']}/preview?library=family-a",
                                  headers=self._headers(self.fixture.owner_token))
        self.assertIn(response.status_code, (401, 403, 409))
        self.assertNotEqual(response.headers.get('content-type'), 'image/jpeg')


if __name__ == '__main__':
    unittest.main()
