"""Local, generated additive-index checks using the real bulk and policy readers."""
from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / 'scripts'), str(HERE.parents[1] / 'backend')]
import test_semantic_bulk_vectors as fixtures
import incremental_semantic_index as refresh
from app.access.semantic_eligibility import SemanticEligibilityStore, SemanticEligibilityUnavailable
from app.access.semantic_bulk_vectors import BulkVectorStore, write_bulk_vectors


class IncrementalSemanticTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.vectors = self.root / 'vectors'
        self.identity = fixtures.identity()
        self.old = {'10': self.record(10), '3': self.record(3)}
        self.store = write_bulk_vectors(self.root / 'old.bulk', self.vectors,
            tuple(self.old.values()), self.identity, 'family')
        self.raw = self.store.path.read_bytes()
        doc = dict(format_version=1, library_id='family', binding_sha256='1'*64,
            bulk_sha256=self.store.file_sha256, index_evidence_sha256='2'*64, operator_reviewed=True,
            eligible=[dict(asset_id=r.asset_id, source_sha256=r.source_sha256, record_id=r.record_id)
                      for r in self.old.values()],
            omitted=[dict(asset_id='7', source_sha256=f'{7:064x}', reason='source_missing')])
        self.guard = self.policy('base', doc)
        self.hashes = {str(i): f'{i:064x}' for i in [3, 7, 10]}
        self.calls = []

    def policy(self, name, doc):
        target = self.root / name
        target.write_text(json.dumps(doc))
        target.chmod(0o600)
        return SemanticEligibilityStore(target, sha256(target.read_bytes()).hexdigest(), 'family',
                                        '1'*64, doc['bulk_sha256'], HERE)

    def record(self, number):
        v = (0., 1.) if number == 5 else (1., 0.)
        raw = fixtures.npy_bytes(v)
        row = fixtures.artifact(self.identity, number, f'{number+100:064x}', raw, v)
        p = self.vectors / row.relative_path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(raw)
        return row

    def prepare(self, pending):
        self.calls.append(tuple(pending))
        return self.vectors, tuple(self.record(int(i)) for i in pending)

    def stage(self, name, prepare=None):
        folder = self.root / name
        folder.mkdir(mode=0o700)
        return refresh.stage(folder, library_id='family', guard=self.guard, store=self.store,
            current=lambda: (self.hashes.copy(), self.old.copy(), 'a'*64),
            prepare=prepare or self.prepare)

    def test_incremental_and_next_import(self):
        self.assertEqual(self.stage('nothing')['added'], 0)
        self.hashes['5'] = f'{5:064x}'
        stage = self.stage('stage')
        self.assertEqual((stage['added'], stage['retained'], stage['omitted']), (1, 2, 1))
        self.assertEqual(self.raw, self.store.path.read_bytes())
        folder = self.root / 'stage'
        self.store = BulkVectorStore(folder/'candidate.bulk', stage['bulk_sha256'], 'family', self.identity)
        self.old['5'] = self.record(5)
        fresh = self.store.snapshot(tuple(self.old.values()), library_id='family')
        self.assertEqual(fresh.rank((0., 1.), ('3', '5', '10'))[0][0], '5')
        doc = json.loads((folder/'candidate-policy.json').read_bytes())
        self.assertFalse(doc['operator_reviewed'])
        with self.assertRaises(SemanticEligibilityUnavailable):
            self.policy('unreviewed', doc).read_and_validate(self.hashes, self.old, library_id='family')
        # Simulate an independent review in the temporary test library.
        self.guard = self.policy('approved', dict(doc, operator_reviewed=True))
        self.assertEqual(self.stage('repeated')['added'], 0)
        self.hashes['12'] = f'{12:064x}'
        self.assertEqual(self.stage('later')['added'], 1)
        self.assertEqual(self.calls, [('5',), ('12',)])

    def test_removal_changed_omission_and_unexpected_artifact(self):
        del self.hashes['3']
        with self.assertRaises(refresh.RefreshRefused):
            self.stage('removed')
        self.hashes['3'] = f'{3:064x}'
        self.hashes['7'] = 'b'*64
        with self.assertRaises(SemanticEligibilityUnavailable):
            self.stage('changed')
        self.hashes['7'] = f'{7:064x}'
        self.old['5'] = self.record(5)
        with self.assertRaises(SemanticEligibilityUnavailable):
            self.stage('unexpected')
        self.assertEqual(self.calls, [])

    def test_missing_vector_and_mid_batch_removal_never_commit(self):
        self.hashes['5'] = f'{5:064x}'
        with self.assertRaises(refresh.RefreshRefused):
            self.stage('missing', lambda ids: (self.vectors, ()))

        def moved(ids):
            self.hashes.pop('3')
            return self.prepare(ids)
        with self.assertRaises(refresh.RefreshRefused):
            self.stage('moved', moved)
        self.assertFalse(any(self.root.glob('*/STAGED.json')))


if __name__ == '__main__':
    unittest.main()
