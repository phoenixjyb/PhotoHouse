"""Generated endpoint coverage for authorized additive SigLIP2 generations."""
from contextlib import closing
from dataclasses import asdict, replace
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'tests/security')]

import test_semantic_eligibility_search as eligibility_fixture
from phone_discovery_fixture import NOW, OTHER, SECOND, TOKEN, reviewed
from test_visual_vector_loader import npy_bytes
from app.access.semantic_bulk_vectors import write_bulk_vectors
from app.access import semantic_search, semantic_bulk_vectors
from app.access.service import AccessService


class IncrementalSemanticServingTests(unittest.TestCase):
    query = eligibility_fixture.SemanticEligibilityEndpointTests.query
    _client = eligibility_fixture.SemanticEligibilityEndpointTests._client
    _install_runtime = eligibility_fixture.SemanticEligibilityEndpointTests._install_runtime
    select_policy = eligibility_fixture.SemanticEligibilityEndpointTests.select_policy

    def setUp(self):
        eligibility_fixture.SemanticEligibilityEndpointTests.setUp(self)
        directory = tempfile.TemporaryDirectory(prefix='semantic-generation-serving-')
        self.addCleanup(directory.cleanup)
        self.generation_root = Path(directory.name).resolve(strict=True)
        self.marker = self.generation_root / 'current.json'
        self.hot_records = {aid: self.add_photo(aid) for aid in (1401, 1402)}
        with closing(sqlite3.connect(self.fixture.database)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            self.fixture.install(reviewed(AccessService(db, clock=lambda: NOW)))
        self.runtime = replace(self.runtime, discovery=self.fixture.discovery_runtime)
        with patch.dict('os.environ', {'PHOTOHOUSE_SEMANTIC_REFRESH_ROOT': str(self.generation_root)}):
            self.runtime = type(self.runtime)(
                self.runtime.discovery, self.runtime.vector_root, self.runtime.encoder,
                self.runtime.pilot_owner_account_id, self.runtime.serving_limits,
                self.runtime.bulk_vectors, self.runtime.eligibility)
        self.client = self._client(self.runtime)

    @staticmethod
    def private_json(path, value):
        path.write_text(json.dumps(value, sort_keys=True), encoding='ascii')
        path.chmod(0o600)
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def add_photo(self, aid):
        source = hashlib.sha256(str(aid).encode()).hexdigest()
        with closing(sqlite3.connect(self.fixture.database)) as db, db:
            db.execute('''INSERT INTO assets(id,path,status,mime,width,height,duration_sec,taken_at,hash_sha256)
                VALUES(?,?,'active','image/jpeg',64,64,NULL,'2034-02-01',?)''',
                (aid, f'synthetic/{aid}.jpg', source))
            db.execute('INSERT INTO access_asset_libraries VALUES(?,?)', (aid, 'family-a'))
            db.execute('INSERT INTO captions VALUES(?,?,?,0,0)',
                       (3000 + aid, aid, 'generated new photos'))
        base = self.records[0]
        record_id = hashlib.sha256(f'record-{aid}'.encode()).hexdigest()
        raw = npy_bytes((1.0, 0.0))
        record = replace(base, record_id=record_id, asset_id=str(aid), source_sha256=source,
                         relative_path=f'image-vectors/{base.identity_sha256}/{record_id}.npy',
                         file_sha256=hashlib.sha256(raw).hexdigest(),
                         component_sha256=self.files['103'][1].component_sha256)
        (self.root / record.relative_path).write_bytes(raw)
        return record

    def publish(self, number, ids, *, omissions=None):
        generation = f'{number:032x}'
        directory = self.generation_root / generation
        directory.mkdir(mode=0o700)
        extras = tuple(self.hot_records[aid] for aid in sorted(ids))
        rows = self.records + extras
        bulk = write_bulk_vectors(directory / 'vectors.bulk', self.root, rows,
                                  self.store.identity, 'family-a')
        policy = {**self.document, 'bulk_sha256': bulk.file_sha256,
                  'eligible': [{'asset_id': row.asset_id, 'source_sha256': row.source_sha256,
                                'record_id': row.record_id} for row in rows]}
        if omissions is not None:
            policy['omitted'] = omissions
        policy_sha = self.private_json(directory / 'eligibility.json', policy)
        records_sha = self.private_json(directory / 'records.json', [asdict(row) for row in extras])
        self.private_json(self.marker, dict(version=1, base=self.policy.descriptor,
            generation=generation, bulk_sha256=bulk.file_sha256, policy_sha256=policy_sha,
            records_sha256=records_sha))
        return directory, policy_sha

    def test_hot_rank_and_pending_coverage_with_same_running_app(self):
        directory, policy_sha = self.publish(1, (1401,))
        initial = self.query(page_size=1)
        self.assertEqual(initial.status_code, 200, initial.text)
        body = initial.json()
        self.assertEqual(body['semantic']['coverage_details'], {
            'version': 1, 'policy_sha256': policy_sha, 'state': 'partial',
            'catalog_images': 69, 'searchable_images': 3, 'omitted_images': 66,
            'matched_omitted_images': 66})
        page = self.query(page_size=1, page=2, binding=body['binding'],
                          fingerprint=body['fingerprint'])
        self.assertEqual(page.status_code, 200, page.text)
        self.assertNotEqual(page.json()['items'][0]['id'], body['items'][0]['id'])
        hard = self.query(filters={'date': {'from': '2034-02-01', 'to': '2034-02-01'}})
        self.assertEqual(hard.status_code, 200, hard.text)
        self.assertEqual([item['id'] for item in hard.json()['items']], ['1401'])
        self.assertEqual(hard.json()['semantic']['coverage_details']['matched_omitted_images'], 1)
        self.assertNotIn(str(directory), hard.text)
        self.assertEqual(self.query().status_code, 200)

        self.publish(2, (1401, 1402))
        stale = self.query(page_size=1, page=2, binding=body['binding'],
                           fingerprint=body['fingerprint'])
        self.assertEqual(stale.status_code, 409, stale.text)
        after = self.query()
        self.assertEqual(after.status_code, 200, after.text)
        self.assertEqual(after.json()['semantic']['coverage_details']['searchable_images'], 4)
        self.assertIn('1402', {item['id'] for item in after.json()['items']})
        with closing(sqlite3.connect(self.fixture.database)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM image_vector_artifacts '
                'WHERE asset_id IN (1401, 1402)').fetchone(), (0,))

    def test_denial_precedes_selector_and_missing_or_tampered_selector_refuses(self):
        with patch.object(semantic_bulk_vectors, '_read_incremental_selection',
                          side_effect=AssertionError('unauthorized selector read')):
            for token in (TOKEN, OTHER, 'invalid'):
                with self.subTest(token=token):
                    self.assertIn(self.query(token=token).status_code, (401, 403))
        self.assertEqual(self.query(token=SECOND).status_code, 503)
        self.assertEqual(self.calls, [])
        directory, _ = self.publish(1, (1401,))
        self.assertEqual(self.query().status_code, 200)
        (directory / 'records.json').write_text('[]', encoding='ascii')
        self.assertEqual(self.query().status_code, 503)
        self.assertEqual(len(self.calls), 1)

    def test_warm_matrix_revalidates_file_pin_and_admission_precedes_open(self):
        directory, _ = self.publish(1, (1401,))
        self.assertEqual(self.query().status_code, 200)
        self.assertEqual(self.query().status_code, 200)
        self.assertIsNotNone(semantic_bulk_vectors.load_incremental_generation(
            self.generation_root, self.policy, self.store, lambda: None)[1]._cache)
        bulk_file = directory / 'vectors.bulk'
        payload = bulk_file.read_bytes()
        bulk_file.write_bytes(payload[:-1] + bytes([payload[-1] ^ 1]))
        self.assertEqual(self.query().status_code, 503)
        self.assertEqual(len(self.calls), 2)
        slots = self.runtime.budget.slots
        occupied = 0
        while slots.acquire(blocking=False):
            occupied += 1
        try:
            with patch.object(semantic_bulk_vectors, '_read_incremental_selection',
                              side_effect=AssertionError('selector read without admission')):
                self.assertEqual(self.query().status_code, 429)
        finally:
            for _ in range(occupied):
                slots.release()

    def test_changed_reviewed_source_or_omission_refuses_before_provider(self):
        self.publish(1, (1401,), omissions=self.document['omitted'][:-1])
        self.assertEqual(self.query().status_code, 503)
        self.assertEqual(self.calls, [])
        self.publish(2, (1401,))
        self.fixture.mutate('UPDATE assets SET hash_sha256=? WHERE id=?', ('f' * 64, 1401))
        self.assertEqual(self.query().status_code, 503)
        self.assertEqual(self.calls, [])

    def test_selector_change_during_inference_invalidates_response(self):
        self.publish(1, (1401,))
        self.during_encode = lambda: self.publish(2, (1401, 1402))
        failed = self.query()
        self.during_encode = None
        self.assertEqual(failed.status_code, 409, failed.text)
        self.assertNotIn('items', failed.json())
        self.assertEqual(self.query().status_code, 200)


if __name__ == '__main__':
    unittest.main()
