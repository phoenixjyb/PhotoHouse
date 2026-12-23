"""Import-to-vector integration with synthetic images and a temporary catalog."""
import contextlib
from dataclasses import astuple
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / 'scripts'), str(HERE.parents[1] / 'backend')]
import test_library_semantic_index as sample
import incremental_library_refresh as worker
from incremental_semantic_index import PendingGeneration, RefreshRefused
from app.access.semantic_encoder import JointSpaceBinding
from app.access.semantic_eligibility import SemanticEligibilityStore
from app.access.semantic_bulk_vectors import write_bulk_vectors
from app.access.visual_vector_schema import create_visual_vector_schema


class LibraryRefreshTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name).resolve()
        snapshot, originals, self.private = sample._fixture(root, 4)
        self.assets = snapshot['assets']
        model = sample.FakeModel()
        base = self.private / 'base'
        snap = dict(snapshot, assets=self.assets[:1])
        sample.index.execute(snap, base, model=model, original_roots=[originals], free_space_floor=0)
        _, old, _ = sample.index.inspect_library_index(base, expected_snapshot=snap)
        library = snapshot['library_id']
        store = write_bulk_vectors(self.private/'bulk', base, old, model.image_identity, library)
        pair = JointSpaceBinding(model.image_identity, model.text_identity, '1'*64)
        eligible = [dict(record_id=a.record_id, source_sha256=a.source_sha256, asset_id=a.asset_id) for a in old]
        policy = self.private / 'policy'
        policy.write_text(json.dumps(dict(format_version=1, operator_reviewed=True, library_id=library,
            binding_sha256=pair.binding_sha256, bulk_sha256=store.file_sha256,
            index_evidence_sha256='2'*64, eligible=eligible, omitted=[])))
        policy.chmod(0o600)
        guard = SemanticEligibilityStore(policy, sample._digest(policy), library,
                                         pair.binding_sha256, store.file_sha256, HERE)
        self.db = self.private / 'catalog'
        with contextlib.closing(sqlite3.connect(self.db)) as c:
            c.executescript("""CREATE TABLE assets(id INTEGER PRIMARY KEY,hash_sha256 TEXT,
                file_size INTEGER,mime TEXT,path TEXT,status TEXT);
                CREATE TABLE access_libraries(id TEXT,state TEXT);
                CREATE TABLE access_asset_libraries(asset_id INTEGER,library_id TEXT);""")
            create_visual_vector_schema(c)
            c.execute('INSERT INTO access_libraries VALUES(?,?)', (library,'active'))
            for n, asset in enumerate(self.assets, 1):
                c.execute("INSERT INTO assets VALUES(?,?,?,?,?,?)",
                    (n, asset['sha256'], Path(asset['path']).stat().st_size, asset['mime'],
                     asset['path'], 'active' if n != 4 else 'deleted'))
                c.execute('INSERT INTO access_asset_libraries VALUES(?,?)',
                          (n, library if n != 3 else 'other'))
            c.execute('INSERT INTO image_vector_artifacts VALUES ('+','.join('?'*16)+')', astuple(old[0]))
            c.commit()
        self.db.chmod(0o600)
        self.model = sample.FakeModel()
        self.kw = dict(database=self.db, roots=[originals], library_id=library, binding=pair,
                       store=store, guard=guard, check=lambda: None, load_model=lambda: self.model)

    def run_import(self, name='new'):
        with patch.object(sample.index, '_space_available'):
            return worker.stage_imports(self.private/name, **self.kw)

    def test_read_only_import_and_private_reopen(self):
        before = sha256(self.db.read_bytes()).digest()
        result = self.run_import()
        self.assertEqual((result['retained'], result['added'], self.model.calls), (1, 1, 1))
        self.assertEqual(before, sha256(self.db.read_bytes()).digest())
        path = self.private/'new'
        manifest = json.loads((path/'additions.json').read_bytes())
        self.assertEqual([x['asset_id'] for x in manifest['additions']], ['2'])
        self.assertEqual(json.loads((path/'STAGED.json').read_bytes()), result)
        self.assertFalse(result['activated'])

    def test_pending_imports_reuse_without_approving_or_reencoding(self):
        self.kw['pending'] = PendingGeneration(self.private/'new', self.run_import())
        self.kw['load_model'] = lambda: self.fail("No new files should load a model")
        repeat = self.run_import('repeat')
        self.assertEqual((repeat['encoded'], repeat['reused']), (0, 1))
        self.assertFalse(any((self.private/'repeat').iterdir()))
        with contextlib.closing(sqlite3.connect(self.db)) as c:
            c.execute("UPDATE assets SET status='active' WHERE id=4")
            c.commit()
        self.kw['load_model'] = lambda: self.model
        update = self.run_import('more')
        self.assertEqual((update['added'], update['encoded'], update['reused']), (2, 1, 1))
        self.assertEqual(self.model.calls, 2)
        doc = json.loads((self.private/'more'/'candidate-policy.json').read_bytes())
        self.assertEqual([r['asset_id'] for r in doc['eligible']], ['1', '2', '4'])
        self.assertFalse(doc['operator_reviewed'])
        self.kw['pending'] = PendingGeneration(self.private/'more', update)
        self.assertEqual(self.run_import('repeat-more')['reused'], 2)
        self.assertEqual(self.model.calls, 2)

    def test_pending_batch_rejects_changed_original_and_tampered_receipt(self):
        earlier = self.run_import()
        self.kw['pending'] = PendingGeneration(self.private/'new', earlier)
        path = Path(self.assets[1]['path'])
        original = path.read_bytes()
        path.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
        with self.assertRaises(RefreshRefused):
            self.run_import('bad-file')
        path.write_bytes(original)
        (self.private/'new'/'STAGED.json').write_bytes(b'{}')
        with self.assertRaises(ValueError):
            self.run_import('bad-proof')
        self.assertEqual(self.model.calls, 1)
        self.assertEqual(len(list(self.private.glob('*/STAGED.json'))), 1)

    def test_shared_or_over_budget_stops_before_model(self):
        self.kw['max_bytes'] = 1
        with self.assertRaises(RefreshRefused):
            self.run_import()
        with contextlib.closing(sqlite3.connect(self.db)) as c:
            c.execute("INSERT INTO access_asset_libraries VALUES(2,'other')")
            c.commit()
        self.kw.pop('max_bytes')
        with self.assertRaises(RefreshRefused):
            self.run_import()
        self.assertFalse((self.private/'new'/'STAGED.json').exists())
        self.assertEqual(self.model.calls, 0)

    def test_no_query_bound_adapter_in_image_worker(self):
        self.model.binding = self.kw['binding']
        with self.assertRaises(RefreshRefused):
            self.run_import()
        self.assertEqual(self.model.calls, 0)


if __name__ == '__main__':
    unittest.main()
