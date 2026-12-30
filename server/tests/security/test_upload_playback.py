"""A real promotion, local conversion, protected stream and mocked notice sink."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import unittest
from unittest.mock import Mock, call, patch

from fastapi.testclient import TestClient

import test_promotion as fixture
import test_staging_config
from app.access.media import MediaRuntime
from app.access.prepared_video import PreparedVideos
from app.access.resumable import Transfers
from app.access.transport import TransportError
from app.access.upload_playback import UploadPlayback
from app.access.upload_review import UploadReviewRuntime
from app.main import create_app
import run_upload_playback as work
import staging_app

LIB = 'family-a'
FIXTURE = Path(__file__).parent / 'fixtures' / 'home-video.mp4'
FFMPEG = os.environ.get('PHOTOHOUSE_TEST_FFMPEG')
FFPROBE = os.environ.get('PHOTOHOUSE_TEST_FFPROBE')
media_test = unittest.skipUnless(FFMPEG and FFPROBE, 'pass explicit local FFmpeg and FFprobe for real video tests')


class PlaybackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture.PromotionTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixture.PromotionTests.tearDownClass()

    def setUp(self):
        f = self.f = fixture.PromotionTests()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.root = f.root / 'private'
        self.root.mkdir(mode=0o700)
        self.registry = UploadPlayback(self.root, LIB)
        self.now = 100
        self.db = f.access.connection_factory
        self.player = MediaRuntime((f.originals,), f.root / 'derived', upload_playback=self.registry)
        self.player.derived_root.mkdir()
        self.app = create_app(access_runtime=f.access, media_runtime=self.player, upload_runtime=f.uploads,
                               upload_review_runtime=UploadReviewRuntime(f.uploads))
        self.client = self.enterContext(TestClient(self.app, base_url='https://photohouse.test',
                                                   client=('192.0.2.42', 23456)))
        self.send = Mock()
        self.seen = set()

    def worker(self, after=0):
        return work.UploadPlaybackWorker(self.db, UploadPlayback(self.root, LIB), self.f.originals,
            Path(FFMPEG or sys.executable).resolve(), Path(FFPROBE or sys.executable).resolve(),
            after_upload_id=after, clock=lambda: self.now)

    def get(self, url, who=None, **headers):
        return self.client.get(url, headers={'Authorization': 'Bearer ' + (who or self.f.member_token), **headers})

    def poll(self, version=1):
        response = self.get('/uploads?updates_for=family-a' + ('&version=2' if version==2 else ''))
        self.assertEqual(response.status_code, 200)
        self.assertIn('no-store', response.headers['cache-control'])
        for item in response.json()['items']:
            key = (item['asset_id'], item['stage'])
            if key not in self.seen:
                self.seen.add(key)
                self.send(*key)
        return response.json()['items']

    def submit(self, file=FIXTURE, *, approve=True, request='1'):
        tx = Transfers(self.f.uploads)
        token = self.f.member_token
        data = file.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        session = tx.create(token, dict(request_id=request * 32, batch='2' * 32, kind='video',
            filename=file.name, bytes=len(data), sha256=digest, review_library_id=LIB))['upload_id']
        tx.append(token, session, 0, data, digest)
        self.asset = tx.complete(token, session, review_library_id=LIB)['asset_id']
        self.url = f'/assets/{self.asset}/playback?library=family-a'
        if approve:
            self.approve()

    def approve(self):
        def post(action, body):
            response = self.client.post(f'/admin/uploads/{self.asset}/{action}?library=family-a',
                                        headers={'Authorization': 'Bearer ' + self.f.owner_token}, json=body)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()
        self.assertEqual(post('approve', {'plan': post('review', {})['plan']})['state'], 'assigned')
        self.original = Path(self.f.rows('SELECT path FROM assets WHERE id=?', (self.asset,))[0][0])

    def registration(self):
        with self.db() as db:
            return self.registry.load(db)[str(self.asset)]

    def failed_record(self):
        receipt, source = self.f.rows('SELECT id,sha256 FROM access_uploads WHERE asset_id=?',
                                      (self.asset,))[0]
        return dict(receipt=receipt, source=source, state='failed', due=0, failures=['probe'] * 3)

    def install_record(self, **changes):
        record = self.failed_record() | changes
        path = self.root / 'registrations'
        with self.db() as db:
            path.write_bytes(self.registry.signed(db, {str(self.asset): record}))
        return path

    def test_owner_stopped_video_list_is_read_only_and_separate_from_personal_updates(self):
        self.submit()
        url = '/admin/uploads?library=family-a'
        owner = self.f.owner_token
        inbox = self.get(url, owner)
        self.assertEqual(inbox.json()['items'], [])
        self.assertEqual(inbox.headers.get('X-PhotoHouse-Playback-Review'), 'stopped-v1')
        page = url + '&playback=stopped'
        self.assertEqual(self.get(page, owner).json()['items'], [])
        path = self.install_record()
        before = work.identity(path)
        expected = dict(library_id=LIB, page=1, has_more=False,
                        items=[dict(asset_id=str(self.asset), created_at=fixture.NOW)])
        with patch.object(work, '_encode', side_effect=AssertionError('no writes')):
            for _ in range(2):
                response = self.get(page, owner)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertIn('no-store', response.headers['cache-control'])
                self.assertEqual(response.json(), expected)
        self.assertEqual(self.get(page + '&page=2', owner).json()['items'], [])
        self.assertEqual(self.get(page + '&page=0', owner).status_code, 400)
        self.assertEqual(self.get(page + '&playback=stopped', owner).status_code, 400)
        self.assertEqual(self.get(url + '&playback=all', owner).status_code, 400)
        self.assertEqual(self.get(url, owner).json(), inbox.json())
        self.assertEqual(self.get('/uploads?updates_for=family-a&version=2', owner).json()['items'], [])
        self.assertEqual(self.get(page).status_code, 401)
        self.assertEqual(self.get(page, self.f.other_token).status_code, 401)
        self.assertEqual(self.get(page.replace('family-a', 'family-b'), self.f.other_token).status_code, 503)
        self.assertEqual(work.identity(path), before)
        self.assertEqual(self.original.read_bytes(), FIXTURE.read_bytes())
        self.send.assert_not_called()
        self.f.mutate('DELETE FROM access_operators WHERE account_id=?', (self.f.owner_id,))
        self.assertNotIn('X-PhotoHouse-Playback-Review', self.get(url, owner).headers)
        self.assertEqual(self.get(page, owner).status_code, 401)

    def test_owner_stopped_video_rechecks_current_signed_receipt_and_authority(self):
        self.submit()
        url = '/admin/uploads?library=family-a&playback=stopped'

        def check():
            return self.get(url, self.f.owner_token)

        for changes in (dict(state='running'), dict(state='retry'), dict(state='ready'),
                        dict(source='f'*64), dict(receipt=9000001)):
            self.install_record(**changes)
            self.assertEqual(check().json()['items'], [])
        self.install_record().write_bytes(b'not a signed registration')
        self.assertEqual(check().status_code, 503)
        self.install_record()
        load = self.registry.load

        def revoke(db):
            rows = load(db)
            self.f.mutate('DELETE FROM access_operators WHERE account_id=?', (self.f.owner_id,))
            return rows

        with patch.object(self.registry, 'load', side_effect=revoke):
            self.assertEqual(check().status_code, 401)

    def test_owner_stopped_video_checks_are_opt_in_and_do_not_block_inbox(self):
        self.submit(approve=False)
        inbox = '/admin/uploads?library=family-a'
        owner = self.f.owner_token
        review = inbox + '&playback=stopped'
        self.app.state.media_runtime = replace(self.player, upload_playback=None)
        self.assertNotIn('X-PhotoHouse-Playback-Review', self.get(inbox, owner).headers)
        self.assertEqual(self.get(review, owner).status_code, 503)
        self.app.state.media_runtime = self.player
        with patch.object(self.registry, 'load', side_effect=AssertionError('unexpected registry read')):
            self.assertEqual(self.get(review).status_code, 401)
            self.assertEqual(self.get(review, self.f.other_token).status_code, 401)
            self.assertEqual(self.get(inbox, owner).json()['total'], 1)
        entered, release = threading.Event(), threading.Event()
        load = self.registry.load

        def hold(db):
            entered.set()
            if not release.wait(5):
                raise TimeoutError('missing test release')
            return load(db)

        with patch.object(self.registry, 'load', side_effect=hold), ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.get, review, owner)
            try:
                self.assertTrue(entered.wait(3))
                self.assertEqual(self.get(review, owner).status_code, 429)
                self.assertEqual(self.get(inbox, owner).json()['total'], 1)
            finally:
                release.set()
            self.assertEqual(pending.result(3).json()['items'], [])

    def test_owner_stopped_video_pages_exclude_stale_or_moved_approvals_before_limit(self):
        url = '/admin/uploads?library=family-a&playback=stopped'
        rows = {}
        for index in range(1, 14):
            # A distinct, valid MP4 free box leaves the test clip unchanged.
            video = self.f.root / f'clip-{index}.mp4'
            video.write_bytes(FIXTURE.read_bytes() + (12).to_bytes(4, 'big') + b'free' + index.to_bytes(4, 'big'))
            self.submit(video, request=f'{index:x}')
            rows[str(self.asset)] = self.failed_record()
        newest, moved, *eligible = reversed(rows)
        rows[newest]['receipt'] += 100
        self.f.mutate("UPDATE access_asset_libraries SET library_id='family-b' WHERE asset_id=?", (int(moved),))
        with self.db() as db:
            (self.root / 'registrations').write_bytes(self.registry.signed(db, rows))
        first = self.get(url, self.f.owner_token).json()
        second = self.get(url + '&page=2', self.f.owner_token).json()
        self.assertTrue(first['has_more'])
        self.assertFalse(second['has_more'])
        self.assertEqual([row['asset_id'] for row in first['items']], eligible[:10])
        self.assertEqual([row['asset_id'] for row in second['items']], eligible[10:])
        self.f.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
        self.assertEqual(self.get(url, self.f.owner_token).json()['items'], [])

    @media_test
    def test_owner_stopped_video_respects_a_pinned_playable_copy(self):
        self.submit()
        self.assertEqual(self.worker().run_once()['status'], 'ready')
        ready = self.registration()
        prepared = self.f.root / 'separate-prepared'
        (self.root / ready['directory']).rename(prepared)
        base = PreparedVideos(prepared / 'index.json', ready['index'], prepared / 'media')
        self.app.state.media_runtime = replace(self.player, prepared_videos=base)
        self.install_record()
        self.assertEqual(self.get(self.url, Range='bytes=0-3').status_code, 206)
        self.assertEqual(self.poll(version=2)[0]['stage'], 'ready')
        url = '/admin/uploads?library=family-a&playback=stopped'
        self.assertEqual(self.get(url, self.f.owner_token).json()['items'], [])
        base.index.write_bytes(b'changed')
        self.assertNotEqual(self.get(url, self.f.owner_token).status_code, 200)

    @media_test
    def test_approval_to_ready_range_and_repeat(self):
        self.submit(approve=False)
        worker = self.worker()
        self.assertEqual(worker.run_once()['status'], 'idle')
        self.assertEqual(self.poll(), [])
        self.approve()
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.assertEqual(self.get(self.url).status_code, 202)
        self.assertEqual(self.worker(1000).run_once()['status'], 'idle')
        self.assertEqual(worker.run_once(), {'status': 'ready'})
        self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.get('/uploads?updates_for=family-a', self.f.owner_token).json()['items'], [])
        self.assertEqual(self.get(self.url, self.f.other_token).status_code, 401)
        self.assertEqual(self.get(self.url.replace('family-a', 'family-b'), self.f.other_token).status_code, 401)
        record = self.registration()
        clip = self.root / record['directory'] / 'media' / 'clip' / 'video.mp4'
        index = json.loads((self.root / record['directory'] / 'index.json').read_bytes())
        self.assertEqual(index['assets'][0]['video']['audio_codec'], 'aac')
        self.assertEqual(self.get(self.url).content, clip.read_bytes())
        self.assertNotEqual(clip.read_bytes(), FIXTURE.read_bytes())
        self.assertEqual(self.original.read_bytes(), FIXTURE.read_bytes())
        partial = self.get(self.url, Range='bytes=4-23')
        self.assertEqual((partial.status_code, partial.content), (206, clip.read_bytes()[4:24]))
        gallery = self.get('/assets?library=family-a&media=prepared_video')
        self.assertEqual(gallery.json()['total'], 1, gallery.text)
        receipt = self.root / 'registrations'
        before = work.identity(receipt)
        self.assertEqual(self.worker().run_once()['status'], 'idle')
        self.assertEqual(work.identity(receipt), before)
        self.assertEqual(len(list(self.root.rglob('video.mp4'))), 1)
        self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.send.call_args_list, [call(str(self.asset), 'approved'), call(str(self.asset), 'ready')])
        clip.write_bytes(b'corrupt')
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.assertNotIn(self.get(self.url).status_code, (200, 206))

    def test_inert_lock_limits_and_signed_registry(self):
        self.submit()
        flags = ['--database', str(self.f.path), '--original-root', str(self.f.originals),
                 '--upload-playback-root', str(self.root), '--upload-playback-library', LIB,
                 '--ffmpeg', 'unused', '--ffprobe', 'unused', '--after-upload-id', '0']
        with patch('builtins.print') as report:
            self.assertEqual(work.main(flags), 0)
            report.assert_called_once_with('{"status": "disabled"}')
        self.assertEqual(list(self.root.iterdir()), [])
        with work._exclusive(self.root):
            self.assertEqual(self.worker().run_once(), {'status': 'busy'})
        with patch.object(work, '_probe', side_effect=RuntimeError('sensitive detail')) as probe:
            for attempt, advance in enumerate((15, 30, 120), 1):
                result = self.worker().run_once()
                self.assertEqual(result, dict(status='failed' if attempt == 3 else 'retry',
                                              attempts=attempt, reason='probe'))
                self.assertEqual(self.worker().run_once(), {'status': 'idle'})
                self.now += advance
            self.assertEqual(self.worker().run_once(), {'status': 'idle'})
            self.assertEqual(probe.call_count, 3)
        self.assertEqual(self.registration()['failures'], ['probe'] * 3)
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        registry = self.root / 'registrations'
        self.assertNotIn(b'sensitive', registry.read_bytes())
        registry.write_bytes(registry.read_bytes() + b' ')
        with self.assertRaises(TransportError):
            self.worker().run_once()
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.assertEqual(self.send.call_count, 1)

    @media_test
    def test_reject_incomplete_then_resume_registration_without_second_encode(self):
        self.submit()
        self.poll()
        with patch.object(work, '_encode', side_effect=lambda *a: a[2].write_bytes(b'broken')):
            self.assertEqual(self.worker().run_once()['reason'], 'verify')
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.now += 15
        worker = self.worker()
        with patch.object(worker, '_publish', side_effect=OSError('interrupted')):
            self.assertEqual(worker.run_once()['reason'], 'register')
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.assertNotIn(self.get(self.url).status_code, (200, 206))
        self.assertEqual(self.get('/assets?library=family-a&media=prepared_video').json()['total'], 0)
        pin = self.registration()['output_pin']
        self.now += 30
        with patch.object(work, '_encode') as encoding:
            self.assertEqual(self.worker().run_once()['status'], 'ready')
            encoding.assert_not_called()
        self.assertEqual(self.registration()['output_pin'], pin)
        self.assertEqual(self.registration()['failures'], ['verify', 'register'])
        self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.send.call_args_list, [call(str(self.asset), 'approved'), call(str(self.asset), 'ready')])

    def test_source_mutation_and_mapping_or_task_loss_do_not_encode(self):
        self.submit()
        worker = self.worker()
        with patch.object(work, '_probe') as probe:
            self.f.mutate("UPDATE tasks SET cancel_requested=1 WHERE type='video_probe'")
            self.assertEqual(worker.run_once()['status'], 'idle')
            self.f.mutate("UPDATE tasks SET cancel_requested=0 WHERE type='video_probe'")
            self.f.mutate("UPDATE access_asset_libraries SET library_id='family-b' WHERE asset_id=?", (self.asset,))
            self.assertEqual(worker.run_once()['status'], 'idle')
            self.f.mutate("UPDATE access_asset_libraries SET library_id='family-a' WHERE asset_id=?", (self.asset,))
            self.original.write_bytes(b'x' * self.original.stat().st_size)
            self.assertEqual(worker.run_once()['reason'], 'source')
            probe.assert_not_called()

    @media_test
    def test_promotion_revoked_before_publication(self):
        self.submit()
        worker = self.worker()
        publish = worker._publish
        def withdraw(*args):
            self.f.mutate('DELETE FROM access_asset_libraries WHERE asset_id=?', (self.asset,))
            publish(*args)
        with patch.object(worker, '_publish', side_effect=withdraw):
            self.assertEqual(worker.run_once()['reason'], 'register')
        self.assertEqual(self.poll(), [])
        self.send.assert_not_called()
        self.assertEqual(self.get(self.url).status_code, 401)
        self.now += 60
        self.assertEqual(self.worker().run_once()['status'], 'idle')

    @media_test
    def test_rotated_silent_hevc_mov_to_upright_h264(self):
        source, movie = self.f.root / 'bars.mov', self.f.root / 'portrait.mov'
        def run(*args):
            subprocess.run([FFMPEG, '-v', 'error', '-nostdin', *args], check=True, timeout=25)
        run('-i', FIXTURE, '-map', '0:v:0', '-an', '-c:v', 'libx265', '-preset', 'ultrafast',
            '-x265-params', 'pools=1:frame-threads=1:log-level=error', '-tag:v', 'hvc1', source)
        run('-display_rotation', '90', '-i', source, '-c', 'copy', '-metadata', 'title=synthetic-review', movie)
        self.submit(movie)
        self.assertEqual(self.worker().run_once(), {'status': 'ready'})
        body = self.get(self.url).content
        self.assertNotIn(b'synthetic-review', body)
        self.assertEqual(self.original.read_bytes(), movie.read_bytes())
        index = json.loads((self.root / self.registration()['directory'] / 'index.json').read_text())
        info = index['assets'][0]['video']
        self.assertEqual((info['width'], info['height'], info['video_codec'], info['audio_codec']),
                         (180, 320, 'h264', None))

    def test_staging_explicit_pair_and_separation(self):
        config = staging_app.parse_configuration(test_staging_config.base())
        for directory, library in ((None, LIB), (self.root, None), (self.root, 'invalid.'),
                                   (config.derived_root / 'private', LIB), (config.database.parent, LIB)):
            with self.assertRaises(staging_app.InvalidConfiguration):
                staging_app.delivery_paths(config, upload_playback_root=directory, upload_playback_library=library)
        server = Mock()
        with patch.object(type(config), 'build_app', return_value=self.app):
            staging_app.serve(config, upload_playback_root=self.root, upload_playback_library=LIB, server_run=server)
        self.assertEqual(server.call_args.args[0].state.media_runtime.upload_playback.root, self.root)

    def test_deferred_probe_and_invalid_roots_never_create_a_copy(self):
        self.submit()
        self.f.mutate("UPDATE tasks SET scheduled_at='2999-01-01' WHERE type='video_probe'")
        self.assertEqual(self.worker().run_once()['status'], 'idle')
        self.f.mutate("UPDATE tasks SET scheduled_at=NULL, state='awaiting_review' WHERE type='video_probe'")
        self.assertEqual(self.worker().run_once()['status'], 'idle')
        self.f.mutate("UPDATE tasks SET state='pending' WHERE type='video_probe'")
        self.f.mutate("""INSERT INTO tasks(type,payload_json,state,priority,retry_count,cancel_requested)
            SELECT type,replace(payload_json,': ',':'),state,priority,retry_count,1
              FROM tasks WHERE type='video_probe'""")
        self.assertEqual(self.worker().run_once()['status'], 'idle')
        worker = self.worker()
        unsafe = self.f.originals / 'out'
        unsafe.mkdir(mode=0o700)
        worker.registry = UploadPlayback(unsafe, LIB)
        with self.assertRaises(ValueError):
            worker.run_once()
        self.assertEqual(list(unsafe.iterdir()), [])

    def test_interrupted_attempts_stop_after_three_without_releasing_partial_files(self):
        self.submit()
        self.assertEqual(self.poll()[0]['stage'], 'approved')

        def interrupt(tool, stream, movie, budget):
            movie.write_bytes(b'partial')
            self.assertEqual(self.worker().run_once(), {'status': 'busy'})
            raise SystemExit(9)  # Outside the worker's ordinary exception handler.

        with patch.object(work, '_probe'), patch.object(work, '_encode', side_effect=interrupt) as encode:
            for attempt, delay in enumerate((15, 30, 120), 1):
                with self.assertRaises(SystemExit):
                    self.worker().run_once()
                self.assertEqual(self.registration()['state'], 'running')
                self.assertEqual(self.poll(version=2)[0]['stage'], 'approved')
                self.assertEqual(self.worker().run_once(), dict(status='failed' if attempt == 3 else 'retry',
                                 attempts=attempt, reason='interrupted'))
                self.now += delay - 1
                self.assertEqual(self.worker().run_once(), {'status': 'idle'})
                self.now += 1
            self.assertEqual(self.worker().run_once(), {'status': 'idle'})
            self.assertEqual(encode.call_count, 3)
        self.assertEqual(self.registration()['failures'], ['interrupted'] * 3)
        self.assertEqual(len(list(self.root.rglob('video.mp4'))), 3)
        self.assertEqual(self.original.read_bytes(), FIXTURE.read_bytes())
        self.assertNotIn(self.get(self.url).status_code, (200, 206))
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        for _ in range(2):
            self.assertEqual(self.poll(version=2)[0]['stage'], 'playback_stopped')
        self.assertEqual(self.send.call_args_list, [call(str(self.asset), 'approved'), call(str(self.asset), 'playback_stopped')])

    @media_test
    def test_interrupted_copy_backoff_allows_another_approved_video(self):
        self.submit()
        first = self.asset
        # Refuse to encode if we could not first persist an attempt.
        worker = self.worker()
        with patch.object(worker, '_save', side_effect=OSError('registry full')), patch.object(work, '_encode') as encode:
            with self.assertRaises(OSError):
                worker.run_once()
            encode.assert_not_called()
        with patch.object(work, '_encode', side_effect=SystemExit(9)):
            with self.assertRaises(SystemExit):
                self.worker().run_once()
        other = self.f.root / 'other.mp4'
        subprocess.run([FFMPEG, '-v', 'error', '-nostdin', '-i', FIXTURE, '-c', 'copy',
                        '-an', other], check=True, timeout=25)
        self.submit(other, request='3')
        self.assertNotEqual(self.asset, first)
        self.assertEqual(self.worker().run_once()['reason'], 'interrupted')
        self.assertEqual(self.worker().run_once(), {'status': 'ready'})
        self.assertEqual(self.worker().run_once(), {'status': 'idle'})
        self.assertEqual({int(row['asset_id']): row['stage'] for row in self.poll()},
                         {int(first): 'approved', int(self.asset): 'ready'})
        self.now += 15
        self.assertEqual(self.worker().run_once(), {'status': 'ready'})
        self.assertEqual([row['stage'] for row in self.poll()], ['ready', 'ready'])
        self.assertEqual(self.worker().run_once(), {'status': 'idle'})
        self.assertCountEqual(self.send.call_args_list, [call(str(first), 'approved'), call(str(first), 'ready'),
                                                       call(str(self.asset), 'ready')])

    @media_test
    @unittest.skipIf(sys.platform == 'win32', 'Windows requires an independent Job supervisor')
    def test_process_exit_after_verification_resumes_without_reencoding(self):
        self.submit()
        self.poll()
        # Exit only this isolated worker after both tools have returned. A new
        # process must be able to take the lock and recover its signed checkpoint.
        program = """
import os, sys
sys.path.insert(0, sys.argv[1])
import run_upload_playback as work
work.UploadPlaybackWorker._publish = lambda *args: os._exit(83)
work.main(sys.argv[2:])
"""
        result = subprocess.run([sys.executable, '-I', '-B', '-c', program, Path(work.__file__).parent,
            '--database', self.f.path, '--original-root', self.f.originals, '--upload-playback-root', self.root,
            '--upload-playback-library', LIB, '--after-upload-id', '0', '--ffmpeg', FFMPEG,
            '--ffprobe', FFPROBE, '--execute'], cwd=self.f.root, env={'PHOTOHOUSE_NO_DOTENV': '1'},
            capture_output=True, timeout=25)
        self.assertEqual(result.returncode, 83, result.stdout)
        pin = self.registration()['output_pin']
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        with patch.object(work, '_encode') as encoder:
            self.assertEqual(self.worker().run_once(), dict(status='retry', reason='interrupted', attempts=1))
            self.now += 15
            self.assertEqual(self.worker().run_once(), {'status': 'ready'})
            self.assertEqual(self.worker().run_once(), {'status': 'idle'})
            encoder.assert_not_called()
        self.assertEqual(self.registration()['output_pin'], pin)
        self.assertEqual(len(list(self.root.rglob('video.mp4'))), 1)
        self.assertEqual(self.get(self.url).status_code, 200)
        for _ in range(2):
            self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.send.call_args_list, [call(str(self.asset), 'approved'), call(str(self.asset), 'ready')])

    @media_test
    def test_rename_then_interruption_does_not_duplicate(self):
        self.submit()
        self.poll()
        worker = self.worker()
        publish = worker._publish
        def finish(*args):
            publish(*args)
            raise OSError('connection closed')
        with patch.object(worker, '_publish', side_effect=finish):
            self.assertEqual(worker.run_once(), {'status': 'ready'})
        self.assertEqual(self.worker().run_once(), {'status': 'idle'})
        self.assertEqual(self.registration()['failures'], [])
        self.assertEqual(len(list(self.root.rglob('video.mp4'))), 1)
        self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.send.call_count, 2)

    @media_test
    @unittest.skipIf(sys.platform == 'win32', 'Windows requires an independent Job supervisor')
    def test_isolated_entrypoint_and_disk_failure_recovery(self):
        self.submit()
        with patch.object(work.shutil, 'disk_usage', return_value=Mock(free=work.RESERVE)):
            self.assertEqual(self.worker().run_once()['reason'], 'storage')
        self.assertEqual(self.poll()[0]['stage'], 'approved')
        self.assertEqual(list(self.root.rglob('video.mp4')), [])
        args = [sys.executable, '-I', '-B', work.__file__, '--database', self.f.path,
                '--original-root', self.f.originals, '--upload-playback-root', self.root,
                '--upload-playback-library', LIB, '--after-upload-id', '0',
                '--ffmpeg', FFMPEG, '--ffprobe', FFPROBE, '--execute']
        for status in ('ready', 'idle'):
            result = subprocess.run(args, cwd=self.f.root, env={'PHOTOHOUSE_NO_DOTENV': '1'},
                                    capture_output=True, timeout=25)
            self.assertEqual(result.returncode, 0, result.stdout)
            self.assertEqual(json.loads(result.stdout), {'status': status})
        self.assertEqual(self.registration()['failures'], ['storage'])
        self.assertEqual(self.poll()[0]['stage'], 'ready')
        self.assertEqual(self.get(self.url).status_code, 200)
