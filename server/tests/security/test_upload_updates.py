"""Authenticated own-upload notices over generated media and a temporary database."""

from contextlib import closing
import builtins
import hashlib
import json
import unittest
from unittest.mock import patch

import test_upload as fixture

from app.access.media import MediaRuntime
from app.access.prepared_video import PreparedReader, PreparedVideos
from app.access.upload_updates import _PROBES, RECENT_SECONDS
from app.access.upload_playback import UploadPlayback
from app.home_catalog import identity
from app.photo_delivery import PhotoCache


LIBRARY = 'family-a'
UPDATES = f'/uploads?updates_for={LIBRARY}'
MEDIA_FIXTURES = fixture.ROOT / 'tests/security/fixtures'


class UploadUpdatesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture.UploadTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixture.UploadTests.tearDownClass()

    def setUp(self):
        self.f = fixture.UploadTests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        self.client = self.f.client()
        self.headers = {'Authorization': 'Bearer ' + self.f.member_token}
        self.derived = self.f.root / 'derived'
        self.derived.mkdir()
        self.f.originals.mkdir()
        self.configure_media()

    def configure_media(self, **kwargs):
        self.client.app.state.media_runtime = MediaRuntime((self.f.originals,), self.derived, **kwargs)

    def mutate(self, sql, args=()):
        with closing(self.f.connection()) as db:
            db.execute(sql, args)
            db.commit()

    def upload(self, label, *, assigned=True, owner=False, library=LIBRARY):
        receipt = self.f.upload(fixture.png(64, 64, label.encode()),
                                token=self.f.owner_token if owner else None,
                                batch=hashlib.sha256(label.encode()).hexdigest()[:32])
        asset = int(receipt['asset_id'])
        if assigned:
            self.mutate("UPDATE access_uploads SET state='assigned' WHERE asset_id=?", (asset,))
            self.mutate('INSERT INTO access_asset_libraries VALUES (?,?)', (asset, library))
        else:
            self.mutate('UPDATE access_uploads SET destination_library_id=? WHERE asset_id=?', (library, asset))
        return asset

    def list(self, suffix=''):
        response = self.client.get(UPDATES + suffix, headers=self.headers)
        self.assertEqual(200, response.status_code, response.text)
        self.assertEqual('no-store', response.headers['cache-control'])
        return response.json()

    def stage(self, asset, suffix=''):
        return next(item['stage'] for item in self.list(suffix)['items'] if item['asset_id'] == str(asset))

    def thumbnail(self, asset, size, raw=None):
        output = self.derived / 'thumbnails' / str(size) / f'{asset}.jpg'
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes((MEDIA_FIXTURES / 'home-8x8.jpg').read_bytes() if raw is None else raw)
        return output

    def video(self, asset):
        raw = (MEDIA_FIXTURES / 'home-video.mp4').read_bytes()
        source = self.f.originals / f'{asset}.mp4'
        source.write_bytes(raw)
        self.mutate("UPDATE assets SET path=?,mime='video/mp4' WHERE id=?", (str(source), asset))
        self.mutate('UPDATE access_uploads SET bytes=? WHERE asset_id=?', (len(raw), asset))
        return source, raw

    def prepare(self, asset, source, raw):
        root = self.f.root / 'prepared'
        folder = root / f'asset-{asset}'
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / 'video.mp4'
        output.write_bytes(raw)
        digest = hashlib.sha256(raw).hexdigest()
        chunk_roster = json.dumps([digest]).encode()
        (folder / 'video.chunks.json').write_bytes(chunk_roster)
        metadata = dict(state='ready', mime='video/mp4', video_codec='h264', audio_codec=None,
                        width=320, height=180, duration_ms=500, bytes=len(raw), sha256=digest,
                        chunks_sha256=hashlib.sha256(chunk_roster).hexdigest())
        index = self.f.root / 'index.json'
        contents = json.dumps(dict(version=1, assets=[dict(id=asset, source_identity=identity(source),
                                                          directory=folder.name, video=metadata)])).encode()
        index.write_bytes(contents)
        provider = PreparedVideos(index, hashlib.sha256(contents).hexdigest(), root)
        self.configure_media(prepared_videos=provider)
        return output, provider

    def test_own_library_receipts_only_and_pending_is_a_boolean(self):
        self.mutate("INSERT INTO access_libraries(id,bootstrap_operator) SELECT 'other-private',bootstrap_operator FROM access_libraries")
        own = self.upload('own-strong-sentinel')
        self.upload('other-person', owner=True)
        self.upload('other-library', library='other-private')
        self.upload('other-pending', assigned=False, library='other-private')
        self.upload('legacy-pending', assigned=False, library=None)
        self.upload('owner-pending', assigned=False, owner=True)
        self.assertFalse(self.list()['pending'])
        pending = self.upload('own-pending', assigned=False)
        self.assertTrue(self.list()['pending'])
        # A receipt outside the notification window should not keep polling.
        self.mutate('UPDATE access_uploads SET created_at=? WHERE asset_id=?', (fixture.NOW - RECENT_SECONDS - 1, pending))
        deleted = self.upload('deleted')
        self.mutate("UPDATE assets SET status='deleted' WHERE id=?", (deleted,))
        self.assertEqual(dict(library_id=LIBRARY, page=1, has_more=False, pending=False,
                              items=[dict(asset_id=str(own), created_at=fixture.NOW,
                                          kind='image', stage='approved')]), self.list())
        self.assertEqual(401, self.client.get('/uploads?updates_for=other-private', headers=self.headers).status_code)

    def test_pagination_checks_only_eight_recent_receipts(self):
        ids = [self.upload(f'page-{i}') for i in range(10)]
        self.mutate('UPDATE access_uploads SET created_at=? WHERE asset_id=?', (fixture.NOW - RECENT_SECONDS - 1, ids[0]))
        self.mutate('UPDATE access_uploads SET created_at=? WHERE asset_id=?', (fixture.NOW - RECENT_SECONDS, ids[1]))
        self.thumbnail(ids[-1], 1024)
        with patch('app.access.upload_updates._notice_stage', return_value='approved') as check:
            page = self.list()
        self.assertEqual(8, check.call_count)
        self.assertEqual([str(asset) for asset in ids[:1:-1]], [item['asset_id'] for item in page['items']])
        self.assertTrue(page['has_more'])
        page = self.list('&page=2')
        self.assertEqual([str(ids[1])], [item['asset_id'] for item in page['items']])
        self.assertFalse(page['has_more'])
        self.assertEqual([], self.list('&page=3')['items'])

    def test_notice_checks_cannot_claim_every_playback_slot(self):
        asset = self.upload('busy')
        self.thumbnail(asset, 1024)
        with _PROBES, _PROBES, patch.object(MediaRuntime, 'open_file') as media:
            self.assertEqual(429, self.client.get(UPDATES, headers=self.headers).status_code)
            media.assert_not_called()
        self.assertEqual('ready', self.stage(asset))

    def test_exclusive_query_mode_and_stale_membership_deny_before_media(self):
        for url in ('/uploads?updates_for=', '/uploads?updates_for=../../other', UPDATES + '&updates_for=other',
                    UPDATES + '&page=1&page=2', UPDATES + '&page=0', UPDATES + '&page=100001',
                    UPDATES + '&version=3', UPDATES + '&version=1&version=2',
                    UPDATES + '&centre_for=family-a', UPDATES + '&notes_for=family-a', UPDATES + '&account_id=else'):
            with self.subTest(url=url):
                self.assertEqual(400, self.client.get(url, headers=self.headers).status_code)
        self.thumbnail(self.upload('former-member'), 1024)
        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
        with patch.object(MediaRuntime, 'open_file', side_effect=AssertionError('media before authorization')) as media:
            self.assertEqual(401, self.client.get(UPDATES, headers=self.headers).status_code)
            self.assertEqual(401, self.client.get(UPDATES).status_code)
        media.assert_not_called()

    def test_photo_needs_real_cached_thumbnail_and_matches_viewer_precedence(self):
        asset = self.upload('photo')
        self.mutate("UPDATE tasks SET state='finished' WHERE type='thumb' AND json_extract(payload_json,'$.asset_id')=?", (asset,))
        self.assertEqual('approved', self.stage(asset))
        small = self.thumbnail(asset, 256)
        self.assertEqual('ready', self.stage(asset))
        self.assertEqual(404, self.client.head(f'/assets/{asset}/thumbnail?library={LIBRARY}&size=1024', headers=self.headers).status_code)
        self.assertEqual(small.read_bytes(), self.client.get(f'/assets/{asset}/thumbnail?library={LIBRARY}', headers=self.headers).content)
        self.thumbnail(asset, 1024, b'invalid or partial JPEG')
        self.assertEqual('approved', self.stage(asset))
        self.thumbnail(asset, 1024)
        self.assertEqual('ready', self.stage(asset))

    def test_minimal_runtime_validates_scan_framing_without_pillow(self):
        from app.home_feed import jpeg_dimensions

        asset = self.upload('minimal-profile')
        raw = (MEDIA_FIXTURES / 'home-8x8.jpg').read_bytes()
        scan = raw.rfind(b'\xff\xda') + 2
        empty = raw[:scan + int.from_bytes(raw[scan:scan + 2], 'big')] + b'\xff\xd9'
        self.assertEqual(jpeg_dimensions(raw), jpeg_dimensions(empty))
        original_import = builtins.__import__

        def minimal_import(name, *args, **kwargs):
            if name == 'PIL':
                raise ModuleNotFoundError(name='PIL')
            return original_import(name, *args, **kwargs)

        with patch('builtins.__import__', side_effect=minimal_import):
            self.thumbnail(asset, 1024, raw)
            self.assertEqual('ready', self.stage(asset))
            self.thumbnail(asset, 1024, empty)
            self.assertEqual('approved', self.stage(asset))

    def test_notification_never_decodes_or_fills_on_demand_cache(self):
        asset = self.upload('no-cache-fill')
        cache = PhotoCache(self.f.root / 'preview-cache')
        self.configure_media(photo_cache=cache)
        with patch.object(PhotoCache, 'render_opened', side_effect=AssertionError('notice triggered renderer')) as render:
            self.assertEqual('approved', self.stage(asset))
            self.thumbnail(asset, 1024)
            self.assertEqual('ready', self.stage(asset))
        render.assert_not_called()
        self.assertFalse(cache.root.exists())

    def test_on_demand_preview_is_an_optional_action_for_approved_photos_only(self):
        header = 'x-photohouse-photo-preview'
        url = UPDATES + '&version=2'
        self.upload('unapproved', assigned=False)
        self.video(self.upload('movie'))
        cache = PhotoCache(self.f.root / 'preview-cache')
        self.configure_media(photo_cache=cache)
        self.assertNotIn(header, self.client.get(url, headers=self.headers).headers)
        photo = self.upload('approved')
        self.assertNotIn(header, self.client.get(UPDATES, headers=self.headers).headers)
        with patch.object(PhotoCache, 'render_opened', side_effect=AssertionError('poll rendered a photo')):
            response = self.client.get(url, headers=self.headers)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual('on-demand-v1', response.headers.get(header))
            self.assertEqual(['approved', 'approved'], [i['stage'] for i in response.json()['items']])
            self.assertFalse(cache.root.exists())
        self.assertNotIn(header, self.client.get(url).headers)
        self.configure_media()
        self.assertNotIn(header, self.client.get(url, headers=self.headers).headers)
        self.configure_media(photo_cache=cache)
        self.thumbnail(photo, 1024)
        self.assertNotIn(header, self.client.get(url, headers=self.headers).headers)

    def test_prepared_video_really_plays_and_ready_requires_current_source_and_index(self):
        asset = self.upload('video')
        source, raw = self.video(asset)
        self.thumbnail(asset, 1024)
        self.assertEqual('approved', self.stage(asset))
        output, _ = self.prepare(asset, source, raw)
        self.assertEqual('ready', self.stage(asset))
        playback = f'/assets/{asset}/playback?library={LIBRARY}'
        self.assertEqual(200, self.client.head(playback, headers=self.headers).status_code)
        self.assertEqual(raw, self.client.get(playback, headers=self.headers).content)
        self.assertEqual(401, self.client.get(f'/assets/{asset}/media?library={LIBRARY}', headers=self.headers).status_code)
        output.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
        self.assertEqual('approved', self.stage(asset))
        output.write_bytes(raw)
        source.write_bytes(raw + b'changed')
        self.assertEqual('approved', self.stage(asset))

        # Re-pin the same fixture to isolate an index-only change from the stale source test.
        _, provider = self.prepare(asset, source, raw)
        self.assertEqual('ready', self.stage(asset))
        provider.index.write_bytes(provider.index.read_bytes() + b' ')
        self.assertEqual('approved', self.stage(asset))

    def test_busy_video_reader_degrades_to_approved_and_recovers(self):
        asset = self.upload('busy-video')
        source, raw = self.video(asset)
        _, provider = self.prepare(asset, source, raw)
        readers = [provider.open(asset, identity(source)) for _ in range(4)]
        try:
            self.assertEqual('approved', self.stage(asset))
        finally:
            for reader in readers:
                reader.close()
        for _ in range(5):
            self.assertEqual('ready', self.stage(asset))

    def test_terminal_playback_notice_requires_current_signed_receipt_and_yields_to_a_verified_copy(self):
        asset = self.upload('stopped-video')
        source, raw = self.video(asset)
        digest = hashlib.sha256(raw).hexdigest()
        self.mutate('UPDATE assets SET hash_sha256=?,file_size=? WHERE id=?', (digest, len(raw), asset))
        self.mutate("UPDATE access_uploads SET sha256=?,approval_mode='manual',destination_library_id=? WHERE asset_id=?",
                    (digest, LIBRARY, asset))
        root = self.f.root / 'playback'
        root.mkdir(mode=0o700)
        registry = UploadPlayback(root, LIBRARY)
        self.configure_media(upload_playback=registry)
        with closing(self.f.connection()) as db:
            receipt, = db.execute('SELECT id FROM access_uploads WHERE asset_id=?', (asset,)).fetchone()
            registration = {'source': digest, 'receipt': receipt, 'state': 'failed', 'failures': ['encode_timeout'] * 3}
            path = root / 'registrations'
            for mismatch in ({'source': '9' * 64}, {'receipt': receipt + 1}, {'state': 'retry'}):
                path.write_bytes(registry.signed(db, {str(asset): {**registration, **mismatch}}))
                self.assertEqual('approved', self.stage(asset, '&version=2'))
            signed = registry.signed(db, {str(asset): registration})
        path.write_bytes(bytes([signed[0] ^ 1]) + signed[1:])
        self.assertEqual('approved', self.stage(asset, '&version=2'))
        path.write_bytes(signed)
        self.assertEqual('approved', self.stage(asset))
        row, = self.list('&version=2')['items']
        self.assertEqual({'asset_id': str(asset), 'kind': 'video', 'created_at': fixture.NOW,
                          'stage': 'playback_stopped'}, row)
        owner = self.client.get(UPDATES + '&version=2', headers={'Authorization': 'Bearer ' + self.f.owner_token})
        self.assertEqual([], owner.json()['items'])
        self.assertEqual(path.read_bytes(), signed)

        _, provider = self.prepare(asset, source, raw)
        self.configure_media(prepared_videos=provider, upload_playback=registry)
        self.assertEqual('ready', self.stage(asset, '&version=2'))
        readers = [provider.open(asset, identity(source)) for _ in range(4)]
        try:
            self.assertEqual('approved', self.stage(asset, '&version=2'))
        finally:
            for reader in readers:
                reader.close()
        self.assertEqual(path.read_bytes(), signed)

    def test_losing_membership_mid_read_refuses_response_and_releases_video_reader(self):
        asset = self.upload('revoked-after-open')
        source, raw = self.video(asset)
        _, provider = self.prepare(asset, source, raw)
        chunk = PreparedReader.chunk

        def revoke(reader, index):
            data = chunk(reader, index)
            self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?", (self.f.member_id,))
            return data

        with patch.object(PreparedReader, 'chunk', revoke):
            response = self.client.get(UPDATES, headers=self.headers)
        self.assertEqual((401, {'detail': 'Access denied'}), (response.status_code, response.json()))
        readers = [provider.open(asset, identity(source)) for _ in range(4)]
        for reader in readers:
            reader.close()

    def test_mapping_change_during_photo_probe_removes_the_notice(self):
        from app.home_feed import jpeg_dimensions

        asset = self.upload('moved-during-read')
        self.thumbnail(asset, 1024)
        self.mutate("UPDATE access_uploads SET destination_library_id='family-a' WHERE asset_id=?", (asset,))
        self.mutate("INSERT INTO access_libraries(id,bootstrap_operator) SELECT 'new-library',bootstrap_operator FROM access_libraries")
        self.mutate("""INSERT INTO access_memberships SELECT account_id,'new-library',status,
            role,revision,expires_at,originals,approved_by FROM access_memberships
            WHERE account_id=? AND library_id='family-a'""", (self.f.member_id,))

        def move(raw):
            self.mutate("UPDATE access_asset_libraries SET library_id='new-library' WHERE asset_id=?", (asset,))
            return jpeg_dimensions(raw)

        with patch('app.access.upload_updates.jpeg_dimensions', move):
            self.assertEqual([], self.list()['items'])
        with patch.object(MediaRuntime, 'open_file', side_effect=AssertionError('moved asset was probed')) as media:
            response = self.client.get('/uploads?updates_for=new-library', headers=self.headers)
            self.assertEqual((200, []), (response.status_code, response.json()['items']))
            media.assert_not_called()
