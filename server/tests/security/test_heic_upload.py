"""An iPhone still through the real decoder, private receipt, review and gallery."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image, ImageCms
import pillow_heif

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
import test_promotion as promotion_base
from app.access.runtime import RuntimeConfiguration
from app.photo_delivery import PhotoCache


def still(*, multiple=False):
    output = BytesIO()
    with Image.new('RGB', (720, 480), '#9c1923') as image:
        exif = Image.Exif()
        exif[270] = 'Synthetic private metadata'
        image.info['exif'] = exif.tobytes()
        container = pillow_heif.from_pillow(image)
        if multiple:
            container.add_from_pillow(image)
        container.save(output, save_all=True)
    return output.getvalue()


class HeicUploadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        promotion_base.PromotionTests.setUpClass()
        cls.data = still()

    @classmethod
    def tearDownClass(cls):
        promotion_base.PromotionTests.tearDownClass()

    def setUp(self):
        f = self.f = promotion_base.PromotionTests(
            'test_promotion_moves_the_file_and_makes_the_photo_visible')
        f.setUp()
        self.addCleanup(f.doCleanups)
        (f.root / 'derived').mkdir()
        self.cache = PhotoCache(f.root / 'preview-cache',
                                guard_factory=lambda _: lambda *args, **kwargs: None)
        self.client = self.open_app(self.cache)
        self.member = {'Authorization': 'Bearer ' + f.member_token}
        self.owner = {'Authorization': 'Bearer ' + f.owner_token}

    def open_app(self, cache):
        f = self.f
        app = RuntimeConfiguration(f.path, 'https://photohouse.test', (f.originals,),
            f.root / 'derived', incoming_root=f.incoming, upload_review_enabled=True,
            photo_cache=cache).build_app(clock=f.access.clock)
        client = TestClient(app, base_url='https://photohouse.test', client=('192.0.2.24', 23456))
        self.addCleanup(client.close)
        return client

    def transfer(self, data, *, kind='image', filename='IMG_0001.HEIC'):
        digest = hashlib.sha256(data).hexdigest()
        body = dict(request_id=digest[:32], batch='2'*32, filename=filename,
                    bytes=len(data), sha256=digest, kind=kind, destination_library_id='family-a')
        response = self.client.post('/upload-sessions', headers=self.member, json=body)
        self.assertEqual(response.status_code, 201, response.text)
        path = '/upload-sessions/' + response.json()['upload_id']
        for offset, part in ((0, data[:24]), (24, data[24:])):
            chunk = self.client.put(path, content=part, headers={**self.member,
                'Content-Type': 'application/octet-stream', 'Upload-Offset': str(offset),
                'X-Chunk-SHA256': hashlib.sha256(part).hexdigest()})
            self.assertEqual(chunk.status_code, 200, chunk.text)
        return path + '/complete'

    def finish(self, endpoint):
        return self.client.post(endpoint, headers=self.member, json={})

    def check_preview(self, path, headers, max_edge):
        response = self.client.get(path, headers=headers)
        self.assertEqual(response.status_code, 200, response.content[:128])
        self.assertEqual(response.headers['content-type'], 'image/jpeg')
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertNotIn(b'Synthetic private metadata', response.content)
        with Image.open(BytesIO(response.content)) as preview:
            self.assertEqual(preview.format, 'JPEG')
            self.assertEqual(len(preview.getexif()), 0)
            self.assertLessEqual(max(preview.size), max_edge)
            self.assertGreater(preview.getpixel((10, 10))[0], 130)

    def test_resume_review_approve_and_view_without_converting_original(self):
        def reviewed_count():
            # Exercise the separate worker against the real migrated upload schema.
            command = [sys.executable, '-I', '-B', str(ROOT / 'scripts/run_family_thumbnail_batch.py'),
                       '--database', str(self.f.path), '--originals-root', str(self.f.originals),
                       '--derived-root', str(self.f.root / 'derived'), '--stop-file', str(self.f.root / 'stop'),
                       '--intake-account', 'intake', '--library', 'family-a', '--since', '0',
                       '--include-reviewed-photos']
            probe = subprocess.run(command, capture_output=True, text=True, timeout=15, check=True)
            return json.loads(probe.stdout)['reviewed']

        endpoint = self.transfer(self.data, filename='IMG_9120.HEIF')
        received = self.finish(endpoint)
        self.assertEqual(received.status_code, 200, received.text)
        self.assertEqual(received.json(), self.finish(endpoint).json())
        asset = received.json()['asset_id']
        self.assertEqual(len(self.f.rows('SELECT * FROM access_uploads')), 1)
        self.assertFalse(list(self.cache.root.glob('*.jpg')))
        self.assertFalse(list(self.cache.root.glob('render-*')))
        self.assertNotIn(asset, self.f.gallery(self.f.owner_token))
        pending = f'/admin/uploads/{asset}/preview?library=family-a'
        self.assertEqual(self.client.get(pending, headers=self.member).status_code, 401)
        self.check_preview(pending, self.owner, 512)
        jobs = 'SELECT type,state FROM tasks WHERE json_extract(payload_json, "$.asset_id")=? ORDER BY type'
        self.assertEqual([tuple(row) for row in self.f.rows(jobs, (int(asset),))],
                         [('phash', 'awaiting_review'), ('thumb', 'awaiting_review')])
        self.assertEqual(reviewed_count(), 0)
        review = self.client.post(f'/admin/uploads/{asset}/review?library=family-a',
                                  headers=self.owner, json={})
        self.assertEqual(review.status_code, 200, review.text)
        approval = self.client.post(f'/admin/uploads/{asset}/approve?library=family-a',
                                    headers=self.owner, json={'plan': review.json()['plan']})
        self.assertEqual(approval.status_code, 200, approval.text)
        self.assertIn(asset, self.f.gallery(self.f.member_token))
        self.assertEqual(self.finish(endpoint).json()['asset_id'], asset)
        self.assertEqual([tuple(row) for row in self.f.rows(jobs, (int(asset),))],
                         [('phash', 'pending'), ('thumb', 'pending')])
        path, mime, width, height = self.f.rows(
            'SELECT path,mime,width,height FROM assets WHERE id=?', (asset,))[0]
        self.assertEqual((Path(path).suffix, mime, width, height), ('.heic', 'image/heic', 720, 480))
        self.assertEqual(Path(path).read_bytes(), self.data)
        for history in ('/uploads', '/upload-preparation'):
            receipt = self.client.get(history, headers=self.member)
            self.assertEqual(receipt.status_code, 200, receipt.text)
            self.assertEqual(receipt.json()['items'][0]['kind'], 'image')
        updates = '/uploads?updates_for=family-a&version=2'
        preview = f'/assets/{asset}/thumbnail?library=family-a&size=256'
        notice = self.client.get(updates, headers=self.member)
        self.assertEqual(notice.headers.get('x-photohouse-photo-preview'), 'on-demand-v1')
        self.assertEqual(notice.json()['items'][0]['stage'], 'approved')
        with self.cache.slot:
            self.assertEqual(self.client.get(preview, headers=self.member).status_code, 429)
        self.check_preview(preview, self.member, 512)
        self.assertEqual(self.client.get(updates, headers=self.member).json(), notice.json())
        self.assertEqual(reviewed_count(), 1)
        self.assertEqual([tuple(row) for row in self.f.rows(jobs, (int(asset),))],
                         [('phash', 'pending'), ('thumb', 'pending')])
        self.assertEqual(Path(path).read_bytes(), self.data)
        self.check_preview(f'/assets/{asset}/thumbnail?library=family-a', self.member, 512)
        self.check_preview(f'/assets/{asset}/display?library=family-a', self.member, 4096)
        self.assertNotEqual(self.client.get(f'/assets/{asset}/display?library=family-b',
                                            headers=self.member).status_code, 200)

    def test_portrait_container_applies_rotation_once_and_removes_private_metadata(self):
        output = BytesIO()
        with Image.new('RGB', (800, 600), 'red') as landscape:
            landscape.paste('blue', (0, 300, 800, 600))
            exif = Image.Exif()
            exif[274] = 6
            exif[270] = 'Synthetic private metadata'
            icc = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
            # Store orientation on the encoded item so the actual decoder must rotate it.
            pillow_heif.from_pillow(landscape).save(output, exif=exif.tobytes(), icc_profile=icc)
        data = output.getvalue()
        self.assertIn(b'Synthetic private metadata', data)
        receipt = self.finish(self.transfer(data))
        self.assertEqual(receipt.status_code, 200, receipt.text)
        asset = receipt.json()['asset_id']
        row = self.f.rows('SELECT width,height FROM assets WHERE id=?', (asset,))[0]
        self.assertEqual(tuple(row), (600, 800))
        response = self.client.get(f'/admin/uploads/{asset}/preview?library=family-a',
                                   headers=self.owner)
        self.assertEqual(response.status_code, 200, response.content[:128])
        self.assertNotIn(b'Synthetic private metadata', response.content)
        with Image.open(BytesIO(response.content)) as preview:
            self.assertEqual(preview.size, (384, 512))
            self.assertGreater(preview.getpixel((30, 250))[2], 200)
            self.assertGreater(preview.getpixel((350, 250))[0], 200)
            self.assertFalse(preview.getexif())
            self.assertNotIn('icc_profile', preview.info)

    def test_single_request_uses_bytes_and_duplicate_reuses_original(self):
        headers = {**self.member, 'Content-Type': 'application/octet-stream',
                   'X-Upload-Filename': 'IMG.jpg', 'X-Upload-Batch': '4'*32}
        first = self.client.post('/uploads', headers=headers, content=self.data)
        self.assertIn(first.status_code, (200, 201), first.text)
        repeated = self.client.post('/uploads', headers=headers, content=self.data)
        self.assertEqual(first.json()['asset_id'], repeated.json()['asset_id'])
        self.assertEqual(1, len(self.f.rows("SELECT * FROM assets WHERE mime='image/heic'")))

    def test_invalid_truncated_multiframe_and_wrong_media_kind_create_no_asset(self):
        for data, kind in ((self.data[:48], 'image'), (still(multiple=True), 'image'),
                           (self.data.replace(b'heic', b'avif'), 'image'), (self.data, 'video')):
            with self.subTest(kind=kind, size=len(data)):
                response = self.finish(self.transfer(data, kind=kind))
                self.assertEqual(response.status_code, 415, response.text)
                if kind == 'image' and data[8:12] == b'heic':
                    self.assertEqual(response.json(), {'detail': 'Unsupported HEIC photo'})
        self.assertFalse(self.f.rows('SELECT * FROM access_uploads'))
        self.assertFalse(self.f.rows('SELECT * FROM tasks'))
        self.assertFalse(list(self.f.incoming.rglob('*.heic')))

    def test_no_decoder_or_busy_worker_keeps_verified_transfer_resumable(self):
        endpoint = self.transfer(self.data)
        unavailable = self.open_app(None)
        reply = unavailable.post(endpoint, headers=self.member, json={})
        self.assertEqual(reply.status_code, 503, reply.text)
        self.assertEqual(reply.json(), {'detail': 'HEIC decoder unavailable'})
        with self.cache.slot:
            self.assertEqual(self.finish(endpoint).status_code, 429)
        self.assertFalse(self.f.rows('SELECT * FROM access_uploads'))
        self.assertEqual(self.finish(endpoint).status_code, 200)

    def test_role_revoked_during_decode_prevents_publication(self):
        endpoint = self.transfer(self.data)
        original = self.cache.inspect_heic
        def revoke(*args):
            shape = original(*args)
            self.f.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id=?",
                          (self.f.member_id,))
            return shape
        with patch.object(self.cache, 'inspect_heic', side_effect=revoke):
            self.assertEqual(self.finish(endpoint).status_code, 401)
        self.assertFalse(self.f.rows('SELECT * FROM access_uploads'))
        self.assertFalse(list(self.f.incoming.rglob('*.heic')))
