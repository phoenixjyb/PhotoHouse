"""Synthetic ASGI bridge for the private assistant workspace browser test."""
import base64
from dataclasses import asdict, replace
import json
import os
from pathlib import Path
import sys
import time
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT / 'tests/security'))
sys.path.insert(0, str(ROOT / 'scripts'))

from fastapi.testclient import TestClient
from test_library_reads import LibraryReadTests
from app.access.assistant_workspace_store import initialize_v2
from app.access.runtime import RuntimeConfiguration

fixture = LibraryReadTests()
LibraryReadTests.setUpClass()
fixture.setUp()
fixture.client.close()
root = fixture.path.parent.resolve()
originals, derived = root / 'originals', root / 'derived'
originals.mkdir()
derived.mkdir()

import prepare_access_discovery_index as producer
from contextlib import closing
scene_fixture = os.environ.get('PH_SCENE_FIXTURE') == '1'
scene_coverage_fixture = scene_fixture and os.environ.get('PH_SCENE_COVERAGE') == '1'
scene_pages_fixture = scene_fixture and os.environ.get('PH_SCENE_PAGES') == '1'
search_fixture = os.environ.get('PH_SEARCH_FIXTURE') == '1' or scene_fixture
scene_calls = []
scene_encoder_off = False
scene_unsupported_next = False
if scene_fixture:
    import hashlib
    import httpx
    import sqlite3
    from types import SimpleNamespace
    from test_visual_vector_loader import VisualVectorLoaderTests, IDENTITY
    from app.access.visual_vector_schema import create_visual_vector_schema
    from app.access.semantic_encoder import JointSpaceBinding, LocalSemanticEncoder
    from app.access.semantic_search import SemanticSearchRuntime
    from app.access.visual_candidates import canonical_vector_checksum
    vector_root = root / 'synthetic-vectors'
    vector_root.mkdir()
    vector_files = []
    with closing(sqlite3.connect(fixture.path)) as db, db:
        for aid, in db.execute('SELECT id FROM assets').fetchall():
            db.execute('UPDATE assets SET hash_sha256=? WHERE id=?', (hashlib.sha256(str(aid).encode()).hexdigest(), aid))
        if scene_pages_fixture:
            page_assets = range(2000, 2044)
            db.executemany('''INSERT INTO assets
                (id,path,hash_sha256,status,mime,width,height,taken_at)
                VALUES (?,?,?,'active','image/jpeg',640,480,'2026-01-01')''',
                [(aid, f'synthetic-pages/{aid}.jpg', hashlib.sha256(str(aid).encode()).hexdigest())
                 for aid in page_assets])
            db.executemany('INSERT INTO access_asset_libraries VALUES(?,?)',
                           [(aid, 'family-a') for aid in page_assets])
            if os.environ.get('PH_TRIP_STORY') == '1':
                db.execute("""UPDATE assets SET taken_at=printf('2026-01-%02d',1+((id-2000)%11))
                              WHERE id BETWEEN 2000 AND 2043""")
        if scene_coverage_fixture:
            db.executemany('''INSERT INTO assets
                (id,path,hash_sha256,status,mime,width,height,taken_at)
                VALUES(?,?,?,'active','image/jpeg',64,64,'2034-01-01')''',
                [(aid, f'synthetic/{aid}.jpg', hashlib.sha256(f'coverage-{aid}'.encode()).hexdigest())
                 for aid in range(1000, 1065)])
            db.executemany('INSERT INTO access_asset_libraries VALUES(?,?)',
                           [(aid, 'family-a') for aid in range(1000, 1065)])
            db.executemany('INSERT INTO captions(id,asset_id,text,model,user_edited,superseded) VALUES(?,?,?,\'synthetic-generated\',0,0)',
                           [(2000 + aid, aid, 'generated omitted photos') for aid in range(1000, 1065)])
        create_visual_vector_schema(db)
        holder = SimpleNamespace(db=db, root=vector_root)
        vectors = [(101, (0.0, 1.0)), (102, (1.0, 0.0))]
        if scene_pages_fixture:
            vectors.extend((aid, (1.0, 0.0) if aid % 2 == 0 else (0.0, 1.0))
                           for aid in range(2000, 2044))
        for aid, vector in vectors:
            path, _ = VisualVectorLoaderTests.add_vector(holder, aid, vector, source_hash=hashlib.sha256(str(aid).encode()).hexdigest())
            vector_files.append(path)
    pair = JointSpaceBinding(IDENTITY, replace(IDENTITY, artifact_sha256='c'*64, preprocessing_sha256='d'*64, model_version='text-v1'), 'e'*64)
    def encode(request):
        global scene_unsupported_next
        if scene_encoder_off:
            raise AssertionError('Scene recovery invoked the encoder')
        body = json.loads(request.content)
        scene_calls.append(body['query'])
        if scene_unsupported_next:
            scene_unsupported_next = False
            return httpx.Response(422, json={'version': 1, 'error': 'unsupported_query',
                'binding_sha256': pair.binding_sha256,
                'query_sha256': hashlib.sha256(body['query'].encode()).hexdigest()})
        vector = [1.0, 0.0]
        return httpx.Response(200, json={'version': 1, 'binding_sha256': pair.binding_sha256,
            'query_sha256': hashlib.sha256(body['query'].encode()).hexdigest(), 'vector': vector,
            'checksum_sha256': canonical_vector_checksum(vector)})
    scene_encoder = LocalSemanticEncoder(pair, 'http://127.0.0.1:43210/v1/encode-text', transport=httpx.MockTransport(encode))
if search_fixture:
    # Explicit synthetic identities; no face inference or household data.
    import sqlite3
    with closing(sqlite3.connect(fixture.path)) as db, db:
        db.executemany('INSERT INTO persons(id,display_name,face_count) VALUES(?,?,2)',
                       [(301, 'Sample Child / 示例儿童'), (302, 'Sample Adult / 示例成人')])
        db.executemany('''INSERT INTO face_detections
            (id,asset_id,person_id,bbox_x,bbox_y,bbox_w,bbox_h,label_source)
            VALUES(?,?,?,0,0,1,1,'manual')''',
            [(1,101,301), (2,101,302), (3,102,301), (4,102,302)])
        if scene_pages_fixture:
            db.executemany('''INSERT INTO face_detections
                (id,asset_id,person_id,bbox_x,bbox_y,bbox_w,bbox_h,label_source)
                VALUES(?,?,?,0,0,1,1,'manual')''',
                [(5000 + aid, aid, 301) for aid in range(2000, 2044)])
        if os.environ.get('PH_PLACE_RETURN') == '1':
            db.executemany("""INSERT INTO face_detections
                (id,asset_id,person_id,bbox_x,bbox_y,bbox_w,bbox_h,label_source)
                VALUES(?,?,301,0,0,1,1,'manual')""", [(8105, 3105), (8106, 3106)])
        db.execute("UPDATE captions SET text='海边 beach synthetic evidence',user_edited=0 WHERE id IN (101,102)")
        db.execute('''INSERT INTO access_stories
            (id,asset_id,library_id,author_id,revision,title,text,language,byline,created_at,updated_at,deleted)
            VALUES(?,101,'family-a',?,1,'海边回忆','Synthetic original wording kept private','zh','',?,?,0)''',
            ('11111111-1111-4111-8111-111111111111', fixture.member_id, fixture.now, fixture.now))
with closing(producer.open_read_only(fixture.path.resolve(), time.monotonic())) as db:
    index, _catalog = producer.derive(db, producer.library('family-a'), producer.revision('1'))
    if search_fixture:
        from app.access import discovery as d
        from app.access.discovery_provider import ReviewedIndex, ReviewedPerson, ReviewedFace, ReviewedPlace
        source = d.scoped_source('family-a', lambda sql, args: db.execute(sql, args).fetchall())
        scope = tuple(str(row[0]) for row in source['assets'])
        assignments = [(1,101,301), (2,101,302), (3,102,301), (4,102,302)]
        if scene_pages_fixture:
            assignments.extend((5000 + aid, aid, 301) for aid in range(2000, 2044))
        previous_visit = ()
        if os.environ.get('PH_PLACE_RETURN') == '1':
            assignments.extend(((8105, 3105, 301), (8106, 3106, 301)))
            previous_visit = (('3105', '601'), ('3106', '601'))
        trip = os.environ.get('PH_TRIP_STORY') == '1'
        search_index = ReviewedIndex('family-a', '1', scope, scope, d.digest(source),
            people=(ReviewedPerson('family-a','301','Sample Child / 示例儿童',('示例儿童','Sample Child')),
                    ReviewedPerson('family-a','302','Sample Adult / 示例成人',('示例成人','Sample Adult'))),
            assignments=tuple(ReviewedFace(str(fid),str(aid),str(pid)) for fid,aid,pid in
                assignments),
            places=(ReviewedPlace('family-a', '601', 'Taiyuan / 太原' if trip else 'Example region / 示例地区'),),
            regions=(tuple((str(i), '601') for i in (101, 102, *range(2000, 2043))) if trip
                     else (('101', '601'), ('102', '601'), ('2043', '601')) + previous_visit
                     if scene_pages_fixture and os.environ.get('PH_JOIN_VOICE_SEARCH') == '1'
                     else (('101', '601'),)))
if scene_coverage_fixture:
    with closing(sqlite3.connect(fixture.path)) as db, db:
        db.execute("UPDATE access_memberships SET role='owner' WHERE account_id=? AND library_id='family-a'",
                   (fixture.member_id,))
index_path = root / 'discovery-index.json'
producer.write_new(index_path, json.dumps(asdict(index), sort_keys=True, ensure_ascii=True,
    separators=(',', ':')).encode())

# Initialization is confined to this disposable synthetic test directory.
workspace_path = root / 'assistant-workspace-v2.sqlite'
initialize_v2(workspace_path, clock=lambda: fixture.now)
application = RuntimeConfiguration(fixture.path.resolve(), 'https://photohouse.test',
    (originals,), derived, discovery_indexes=(index_path,), assistant_enabled=True,
    assistant_workspace_path=workspace_path).build_app(clock=lambda: fixture.now)
client = TestClient(application,
    base_url='https://photohouse.test', client=('192.0.2.25', 23462))
fixture.addCleanup(client.close)
if application.state.selected_story_ui_enabled or application.state.assistant_agent_supervisor is not None:
    # The opt-in story and agent fixtures need a single application event loop.
    with patch('app.access.memory_jobs.maintenance', lambda _runtime: None):
        client.__enter__()
    fixture.addCleanup(client.__exit__, None, None, None)
fixture.client = client
fixture.client.headers['Sec-Fetch-Site'] = 'same-origin'
discovery = client.app.state.discovery_runtime
if search_fixture:
    from app.access.discovery_provider import MemoryIndexProvider
    from test_assistant_kinship import MutableKinshipProvider, assistant_graph
    discovery = replace(discovery, provider=MemoryIndexProvider((search_index,)))
    client.app.state.discovery_runtime = discovery
    graph = assistant_graph()
    graph['scope'] = {'account_id': fixture.member_id, 'library_id': 'family-a'}
    kinship = MutableKinshipProvider()
    kinship.install(graph)
    client.app.state.assistant_kinship_provider = kinship

if scene_fixture:
    if scene_coverage_fixture:
        import stat
        from app.access.semantic_bulk_vectors import write_bulk_vectors
        from app.access.semantic_eligibility import SemanticEligibilityStore
        from app.access.semantic_streaming import SemanticServingLimits
        from app.access.visual_vector_loader import _COLUMNS, _validated_rows
        with closing(sqlite3.connect(fixture.path)) as db:
            columns = ','.join('v.' + name for name in _COLUMNS.split(','))
            rows = db.execute(f'''SELECT {columns} FROM image_vector_artifacts v
                JOIN access_asset_libraries m ON m.asset_id=v.asset_id
                JOIN assets a ON a.id=v.asset_id
                WHERE m.library_id='family-a' AND v.status='ready'
                AND (a.status IS NULL OR a.status='active') AND a.mime GLOB 'image/*'
                ORDER BY v.asset_id,v.record_id''').fetchall()
            source_hashes = dict((str(aid), digest) for aid, digest in db.execute('''
                SELECT a.id,a.hash_sha256 FROM assets a
                JOIN access_asset_libraries m ON m.asset_id=a.id
                WHERE m.library_id='family-a' AND (a.status IS NULL OR a.status='active')
                AND a.mime GLOB 'image/*' ORDER BY a.id'''))
        records_by_id = _validated_rows(rows, IDENTITY)
        records = tuple(sorted(records_by_id.values(), key=lambda record: int(record.asset_id)))
        bulk_path = root / 'bulk.phbv'
        bulk_store = write_bulk_vectors(bulk_path, vector_root, records, IDENTITY, 'family-a')
        eligible = [{'asset_id': record.asset_id, 'source_sha256': record.source_sha256,
                     'record_id': record.record_id} for record in records]
        eligible_ids = {record.asset_id for record in records}
        policy_document = {
            'format_version': 1, 'operator_reviewed': True, 'library_id': 'family-a',
            'binding_sha256': pair.binding_sha256, 'bulk_sha256': bulk_store.file_sha256,
            'index_evidence_sha256': search_index.source_digest, 'eligible': eligible,
            'omitted': [{'asset_id': asset_id, 'source_sha256': digest,
                         'reason': 'preparation_unavailable'}
                        for asset_id, digest in sorted(source_hashes.items(), key=lambda item: int(item[0]))
                        if asset_id not in eligible_ids],
        }
        policy_path = root / 'eligibility.json'
        policy_bytes = json.dumps(policy_document, sort_keys=True, separators=(',', ':')).encode()
        policy_path.write_bytes(policy_bytes)
        policy_path.chmod(stat.S_IRUSR | stat.S_IWUSR)
        policy = SemanticEligibilityStore(policy_path, hashlib.sha256(policy_bytes).hexdigest(),
            'family-a', pair.binding_sha256, bulk_store.file_sha256, ROOT.parent.resolve())
        limits = SemanticServingLimits(1024, 10000, 64 * 1024**2, 30)
        client.app.state.semantic_search_runtime = SemanticSearchRuntime(discovery, vector_root, scene_encoder,
            fixture.member_id, limits, bulk_store, policy)
    else:
        bulk_path = None
        client.app.state.semantic_search_runtime = SemanticSearchRuntime(discovery, vector_root, scene_encoder)
    client.app.state.assistant_semantic_search_enabled = True

def append_synthetic_exchange(store, account_id, thread_id, revision, question, reply):
    request_id = str(uuid.uuid4())
    started = store.begin_turn(account_id, 'family-a', thread_id, request_id,
                               revision, question)
    return complete_synthetic_exchange(store, account_id, thread_id, started, reply)


def complete_synthetic_exchange(store, account_id, thread_id, started, reply):
    summary = dict(version=1, kind='clarification', reply=reply, context=None,
                   filters=None, total=0, has_more=False, effect=None)
    return store.complete_turn(account_id, 'family-a', thread_id, started['request_id'],
                               started['lease_id'], summary)

try:
    print(json.dumps({'ready': True}), flush=True)
    held_turn = None
    for line in sys.stdin:
        message = json.loads(line)
        if message.get('command') == 'quit':
            break
        if message.get('command') == 'expire-member-session':
            # Expire the disposable server session, leaving the HttpOnly
            # cookie in the browser until the normal session check clears it.
            fixture.mutate('UPDATE access_sessions SET expires_at=? WHERE account_id=?',
                           (fixture.now, fixture.member_id))
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-stats':
            print(json.dumps({'id': message['id'], 'calls': len(scene_calls)}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-encoder-off':
            scene_encoder_off = True
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-encoder-on':
            scene_encoder_off = False
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-unsupported-next':
            scene_unsupported_next = True
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-off':
            client.app.state.assistant_semantic_search_enabled = False
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if scene_fixture and message.get('command') == 'scene-corrupt':
            (bulk_path if scene_coverage_fixture else vector_files[0]).write_bytes(b'corrupt synthetic vector')
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if message.get('command') == 'discovery-off':
            client.app.state.discovery_runtime = None
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if message.get('command') == 'discovery-on':
            client.app.state.discovery_runtime = discovery
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if message.get('command') == 'workspace-unhealthy':
            client.app.state.assistant_workspace_healthy = False
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if message.get('command') == 'workspace-healthy':
            client.app.state.assistant_workspace_healthy = True
            print(json.dumps({'id': message['id'], 'ok': True}), flush=True)
            continue
        if message.get('command') == 'seed-thread-pages':
            store = client.app.state.assistant_workspace_store
            for _ in range(50):
                store.create_thread(fixture.member_id, 'family-a')
            thread = store.create_thread(fixture.member_id, 'family-a')['thread_id']
            append_synthetic_exchange(store, fixture.member_id, thread, 0,
                '较早的合成对话', '已从较早的对话恢复文字。')
            with store.connection() as db:
                db.execute('''UPDATE threads SET updated_at=updated_at-60,created_at=created_at-60
                    WHERE thread_id=? AND account_id=? AND library_id=?''',
                           (thread, fixture.member_id, 'family-a'))
                db.commit()
            print(json.dumps({'id': message['id'], 'ok': True, 'thread_id': thread}), flush=True)
            continue
        if message.get('command') == 'seed-private-history':
            store = client.app.state.assistant_workspace_store
            thread = store.create_thread(fixture.member_id, 'family-a')['thread_id']
            first_question = '  <img src=x onerror=alert(1)> 家庭 🌟  '
            for revision in range(45):
                question = (first_question if revision == 0 else
                            f'Synthetic private question {revision + 1}')
                append_synthetic_exchange(store, fixture.member_id, thread, revision, question,
                    f'Synthetic private reply {revision + 1}')
            print(json.dumps({'id': message['id'], 'ok': True,
                              'thread_id': thread, 'first_question': first_question.strip()}), flush=True)
            continue
        if message.get('command') == 'append-private-history':
            store = client.app.state.assistant_workspace_store
            thread = message.get('thread_id')
            current = store.get_thread(fixture.member_id, 'family-a', thread)
            revision = current['thread']['revision']
            append_synthetic_exchange(store, fixture.member_id, thread, revision,
                f'Synthetic concurrent question {revision + 1}',
                f'Synthetic concurrent reply {revision + 1}')
            print(json.dumps({'id': message['id'], 'ok': True,
                              'revision': revision + 1}), flush=True)
            continue
        if message.get('command') == 'hold-private-turn':
            store = client.app.state.assistant_workspace_store
            thread = message['thread_id']
            revision = store.get_thread(fixture.member_id, 'family-a', thread)['thread']['revision']
            held_turn = store.begin_turn(fixture.member_id, 'family-a', thread, str(uuid.uuid4()),
                                         revision, '只看河边的照片，再看看有哪些是傍晚拍的。')
            # The fixture clock is fixed. Give this conversation a distinct
            # update time so the last-conversation path is deterministic.
            with store.connection() as db:
                db.execute('''UPDATE threads SET updated_at=(SELECT max(updated_at)+1 FROM threads)
                    WHERE thread_id=? AND account_id=? AND library_id=?''',
                           (thread, fixture.member_id, 'family-a'))
                db.commit()
            print(json.dumps({'id': message['id'], 'ok': True,
                              'request_id': held_turn['request_id']}), flush=True)
            continue
        if message.get('command') == 'complete-held-private-turn':
            store = client.app.state.assistant_workspace_store
            terminal = complete_synthetic_exchange(store, fixture.member_id, held_turn['thread_id'],
                                                   held_turn, '合成的已完成回复。')
            held_turn = None
            print(json.dumps({'id': message['id'], 'status': terminal['status']}), flush=True)
            continue
        client.cookies.clear()
        response = client.request(message['method'], message['path'], headers=message['headers'],
            content=base64.b64decode(message.get('body', '')), follow_redirects=False)
        client.cookies.clear()
        print(json.dumps({'id': message['id'], 'status': response.status_code,
            'headers': dict(response.headers), 'body': base64.b64encode(response.content).decode()}), flush=True)
finally:
    fixture.doCleanups()
    LibraryReadTests.tearDownClass()
