"""Synthetic browser -> real ASGI approval workflow; no network listener or real media."""
import base64
import hashlib
import io
import json
import os
import sys
import tempfile
from pathlib import Path
from datetime import datetime, timezone
from contextlib import closing
from dataclasses import replace

from fastapi.testclient import TestClient
from PIL import Image
from test_promotion import PromotionTests
from test_access_foundation import NOW
from app.access.runtime import RuntimeConfiguration
from app.access.original_deletions import OriginalDeletionJournal
from app.access.prepared_video import PreparedVideos, pin
from app.photo_delivery import PhotoCache

fixture = PromotionTests()
PromotionTests.setUpClass()
try:
    fixture.setUp()
    image = Image.new('RGB', (640, 480), '#b6c7b0')
    buffer = io.BytesIO(); image.save(buffer, format='JPEG')
    upload = fixture.upload(buffer.getvalue(), 'synthetic.jpg')
    uploads = [upload]
    for color in ('#d2ad89', '#8aa9c4'):
        buffer = io.BytesIO(); Image.new('RGB', (640, 480), color).save(buffer, format='JPEG')
        upload = fixture.upload(buffer.getvalue(), 'synthetic.jpg')
        uploads.append(upload)
    # Put more than one gallery page of dated existing assets ahead of the upload receipt time.
    # Their real captured dates must continue to sort chronologically, while the approved upload
    # (which has taken_at NULL) should use its access_uploads.created_at fallback.
    dated = [(1000 + i, datetime.fromtimestamp(NOW - (i + 1) * 86400, timezone.utc).isoformat())
             for i in range(25)]
    with closing(fixture.connection()) as db:
        db.executemany('''INSERT INTO assets(id,path,hash_sha256,status,mime,width,height,taken_at)
            VALUES (?,?,?,'active','image/jpeg',640,480,?)''',
            [(asset_id, f'captured/{asset_id}.jpg', f'hash-{asset_id}', taken_at)
             for asset_id, taken_at in dated])
        db.executemany('INSERT INTO access_asset_libraries(asset_id,library_id) VALUES (?,?)',
                       [(asset_id, 'family-a') for asset_id, _ in dated])
        db.commit()
    derived = fixture.root/'derived'
    (derived/'thumbnails/256').mkdir(parents=True)
    image.save(derived/'thumbnails/256/900.jpg')
    for item in uploads:
        image.save(derived/f"thumbnails/256/{item['asset_id']}.jpg")
    image.save(fixture.originals/'900.jpg')
    with closing(fixture.connection()) as db:
        db.execute('UPDATE assets SET path=? WHERE id=900', (str(fixture.originals/'900.jpg'),)); db.commit()
    # Exercise saving contributor notes through the real journal-bound runtime.
    guard = tempfile.TemporaryDirectory(prefix='family-review-journal-', dir=Path(tempfile.gettempdir()).resolve())
    fixture.addCleanup(guard.cleanup)
    journal = Path(guard.name).resolve()/'deletions.sqlite'
    namespace = 'd0000000-0000-4000-8000-000000000098'
    selected = OriginalDeletionJournal.initialize(journal, namespace)
    with closing(fixture.connection()) as db:
        selected.bind(db)
    preview_tool = os.environ.get('PHOTOHOUSE_TEST_FFMPEG')
    client = TestClient(RuntimeConfiguration(fixture.path, 'https://photohouse.test',
        (fixture.originals,), fixture.root/'derived',
        incoming_root=fixture.incoming, upload_review_enabled=True,
        upload_review_video_ffmpeg=Path(preview_tool) if preview_tool else None,
        annotation_intake_enabled=True,
        original_deletion_journal_path=journal, original_deletion_namespace=namespace,
        # Resource admission is tested separately; this tiny synthetic image uses the real decoder.
        photo_cache=PhotoCache(fixture.root/'preview-cache', guard_factory=lambda _: lambda *a, **kw: None)).build_app(clock=fixture.access.clock),
        base_url='https://photohouse.test', client=('192.0.2.20', 23456))
    print(json.dumps(dict(ready=True, asset_id=upload['asset_id'])), flush=True)
    for line in sys.stdin:
        message = json.loads(line)
        if message.get('command') == 'quit': break
        if message.get('command') == 'phone-fixtures':
            import pillow_heif
            with Image.new('RGB', (720, 480), '#ab293a') as photo:
                photo.paste('#dbc076', (0, 0, 720, 225))
                output = io.BytesIO()
                pillow_heif.from_pillow(photo).save(output, tile_size=256)
            video = (Path(__file__).parent/'fixtures/home-video.mp4').read_bytes()
            print(json.dumps(dict(id=message['id'],
                heic=base64.b64encode(output.getvalue()).decode('ascii'),
                mp4=base64.b64encode(video).decode('ascii'))), flush=True)
            continue
        if message.get('command') == 'prepare-fixture-video':
            # Install a one-entry synthetic playback index after the real
            # approval. The uploaded fixture is already H.264/AAC.
            asset = int(message['asset'])
            [(filename,)] = fixture.rows('SELECT path FROM assets WHERE id=?', (asset,))
            source = Path(filename)
            raw = (Path(__file__).parent / 'fixtures/home-video.mp4').read_bytes()
            assert source.resolve().is_relative_to(fixture.originals) and source.read_bytes() == raw
            root = fixture.root / 'prepared'
            folder = root / 'clip'
            folder.mkdir(parents=True)
            (folder / 'video.mp4').write_bytes(raw)
            digest = hashlib.sha256(raw).hexdigest()
            chunks = json.dumps([digest]).encode()
            (folder / 'video.chunks.json').write_bytes(chunks)
            video_info = dict(state='ready', mime='video/mp4', video_codec='h264', audio_codec='aac',
                              width=320, height=180, duration_ms=500, bytes=len(raw), sha256=digest,
                              chunks_sha256=hashlib.sha256(chunks).hexdigest())
            data = json.dumps(dict(version=1, assets=[dict(id=asset, source_identity=pin(source.stat()),
                              directory=folder.name, video=video_info)])).encode()
            index = fixture.root / 'prepared-index.json'
            index.write_bytes(data)
            provider = PreparedVideos(index, hashlib.sha256(data).hexdigest(), root)
            state = client.app.state
            state.media_runtime = replace(state.media_runtime, prepared_videos=provider)
            print(json.dumps(dict(id=message['id'], size=len(raw))), flush=True)
            continue
        if message.get('command') == 'revoke':
            with closing(fixture.connection()) as db:
                db.execute('UPDATE access_sessions SET revoked=1'); db.commit()
            print(json.dumps(dict(id=message['id'], ok=True)), flush=True); continue
        client.cookies.clear()
        response = client.request(message['method'], message['path'], headers=message.get('headers'),
                                  content=base64.b64decode(message.get('body', '')))
        print(json.dumps(dict(id=message['id'], status=response.status_code,
            headers=dict(response.headers), body=base64.b64encode(response.content).decode())), flush=True)
    client.close()
finally:
    fixture.doCleanups()
    PromotionTests.tearDownClass()
