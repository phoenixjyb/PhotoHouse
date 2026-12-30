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
from app.access.upload_playback import APPROVED, UploadPlayback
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
    options = {}
    if os.environ.get('PH_JUDE_UPLOAD_OVERVIEW') == '1':
        import time
        from dataclasses import asdict
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
        import prepare_access_discovery_index as producer
        from app.access.assistant_workspace_store import initialize_v2
        with closing(producer.open_read_only(fixture.path.resolve(), time.monotonic())) as db:
            index, _ = producer.derive(db, producer.library('family-a'), producer.revision('1'))
        index_path = fixture.root / 'discovery-index.json'
        producer.write_new(index_path, json.dumps(asdict(index), sort_keys=True, ensure_ascii=True,
            separators=(',', ':')).encode())
        workspace_path = fixture.root / 'assistant-workspace.sqlite'
        initialize_v2(workspace_path, clock=fixture.access.clock)
        options.update(assistant_enabled=True, assistant_workspace_path=workspace_path,
                       discovery_indexes=(index_path,))
    client = TestClient(RuntimeConfiguration(fixture.path, 'https://photohouse.test',
        (fixture.originals,), fixture.root/'derived',
        incoming_root=fixture.incoming, upload_review_enabled=True,
        upload_review_video_ffmpeg=Path(preview_tool) if preview_tool else None,
        annotation_intake_enabled=True, **options,
        original_deletion_journal_path=journal, original_deletion_namespace=namespace,
        # Resource admission is tested separately; this tiny synthetic image uses the real decoder.
        photo_cache=PhotoCache(fixture.root/'preview-cache', guard_factory=lambda _: lambda *a, **kw: None)).build_app(clock=fixture.access.clock),
        base_url='https://photohouse.test', client=('192.0.2.20', 23456))
    worker = None
    private = fixture.root / 'playback'
    private.mkdir(mode=0o700)
    registry = UploadPlayback(private, 'family-a')
    terminal_fixture = None
    if preview_tool and os.environ.get('PHOTOHOUSE_TEST_FFPROBE'):
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
        from run_upload_playback import UploadPlaybackWorker
        state = client.app.state
        state.media_runtime = replace(state.media_runtime, upload_playback=registry)
        worker = UploadPlaybackWorker(state.access_runtime.connection_factory, registry, fixture.originals,
                                      Path(preview_tool), Path(os.environ['PHOTOHOUSE_TEST_FFPROBE']),
                                      after_upload_id=0)
    short_clip = (Path(__file__).parent / 'fixtures/home-video.mp4').read_bytes()
    selected_clip = short_clip
    print(json.dumps(dict(ready=True, asset_id=upload['asset_id'], automatic=bool(worker))), flush=True)
    for line in sys.stdin:
        message = json.loads(line)
        if message.get('command') == 'quit': break
        if message.get('command') == 'addressed-pair':
            from app.access.resumable import Transfers
            output = io.BytesIO()
            with Image.new('RGB', (640, 480), '#9bb8c4') as photo:
                photo.paste('#d1ded9', (0, 280, 640, 480))
                photo.save(output, 'JPEG')
            uploads_runtime = client.app.state.upload_runtime
            photo_id = uploads_runtime.store(fixture.member_token, output.getvalue(),
                'synthetic.jpg', '1'*32, 'family-a')['asset_id']
            transfer = Transfers(uploads_runtime)
            digest = hashlib.sha256(short_clip).hexdigest()
            uid = transfer.create(fixture.member_token, dict(request_id='3'*32, batch='2'*32,
                filename='clip.mp4', bytes=len(short_clip), sha256=digest, kind='video',
                destination_library_id='family-a'))['upload_id']
            transfer.append(fixture.member_token, uid, 0, short_clip, digest)
            clip_id = transfer.complete(fixture.member_token, uid)['asset_id']
            print(json.dumps(dict(id=message['id'], photo=photo_id, video=clip_id)), flush=True)
            continue
        if message.get('command') == 'phone-fixtures':
            import pillow_heif
            with Image.new('RGB', (720, 480), '#ab293a') as photo:
                photo.paste('#dbc076', (0, 0, 720, 225))
                output = io.BytesIO()
                pillow_heif.from_pillow(photo).save(output, tile_size=256)
            selected_clip = short_clip
            if message.get('split_video') is True:
                # Cross the real chunk boundary with an inert MP4 free box.
                size = 4 * 1024 * 1024
                selected_clip += size.to_bytes(4, 'big') + b'free' + bytes(size - 8)
            print(json.dumps(dict(id=message['id'],
                heic=base64.b64encode(output.getvalue()).decode('ascii'),
                mp4=base64.b64encode(selected_clip).decode('ascii'))), flush=True)
            continue
        if message.get('command') == 'prepare-fixture-photo':
            # A cache hit in the gallery must not count as a prepared thumbnail.
            # Materialize it separately, using the approved synthetic HEIC.
            asset = int(message['asset'])
            [(filename,)] = fixture.rows('SELECT path FROM assets WHERE id=?', (asset,))
            source = Path(filename)
            assert source.resolve().is_relative_to(fixture.originals) and source.read_bytes() == output.getvalue()
            target = derived / 'thumbnails' / '1024'
            target.mkdir(parents=True, exist_ok=True)
            with pillow_heif.open_heif(source).to_pillow() as preview:
                preview.save(target / f'{asset}.jpg', format='JPEG')
            print(json.dumps(dict(id=message['id'])), flush=True)
            continue
        if message.get('command') == 'set-fixture-video-stopped':
            assert terminal_fixture is None
            state = client.app.state
            path = registry.root / 'registrations'
            terminal_fixture = (state.media_runtime, path.read_bytes() if path.exists() else None)
            asset = int(message['asset'])
            with closing(fixture.connection()) as db:
                receipt, source = db.execute('SELECT u.id,u.sha256' + APPROVED + ' AND a.id=:asset',
                                             {'library': 'family-a', 'asset': asset}).fetchone()
                rows = registry.load(db)
                assert str(asset) not in rows
                rows[str(asset)] = dict(receipt=receipt, source=source, state='failed',
                                        due=0, failures=['interrupted'] * 3)
                path.write_bytes(registry.signed(db, rows))
            state.media_runtime = replace(state.media_runtime, upload_playback=registry)
            print(json.dumps(dict(id=message['id'])), flush=True)
            continue
        if message.get('command') == 'clear-fixture-video-stopped':
            media, previous = terminal_fixture
            path = registry.root / 'registrations'
            if previous is None:
                path.unlink()
            else:
                path.write_bytes(previous)
            client.app.state.media_runtime = media
            terminal_fixture = None
            print(json.dumps(dict(id=message['id'])), flush=True)
            continue
        if message.get('command') == 'prepare-fixture-video':
            asset = int(message['asset'])
            [(filename,)] = fixture.rows('SELECT path FROM assets WHERE id=?', (asset,))
            source = Path(filename)
            assert source.resolve().is_relative_to(fixture.originals) and source.read_bytes() == selected_clip
            if worker:
                result = worker.run_once()
                assert result == {'status': 'ready'}, result
                assert worker.run_once() == {'status': 'idle'}
                with worker.database() as db:
                    row = worker.registry.load(db)[str(asset)]
                assert row['state'] == 'ready' and source.read_bytes() == selected_clip
                print(json.dumps(dict(id=message['id'], size=row['output_pin'][2], encoded=True)), flush=True)
                continue
            # Retain the immutable fixture provider for browser runs without media tools.
            raw = short_clip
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
