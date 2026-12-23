"""Generated multi-run worker checks over an unmodified production-shaped database."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / 'scripts'), str(HERE.parents[1] / 'backend')]
import test_incremental_publication as fixture
import automatic_semantic_refresh as job
from app.access.semantic_eligibility import SemanticEligibilityUnavailable
from incremental_semantic_index import PendingGeneration, RefreshRefused


class AutomaticRefreshTests(unittest.TestCase):
    setUp = fixture.IncrementalPublicationTests.setUp
    stage = fixture.IncrementalPublicationTests.stage
    activate = fixture.IncrementalPublicationTests.activate

    def run_job(self, name, **kwargs):
        output = self.private / 'generations'
        output.mkdir(mode=0o700, exist_ok=True)
        with patch.object(job.index, '_space_available'):
            return job.refresh(output, self.private / name, database=self.database, roots=[self.originals],
                               binding=self.binding, guard=self.guard, store=self.store,
                               check=lambda: None, load_model=kwargs.pop('model', lambda: self.model),
                               **kwargs)

    def test_reuse_then_add_then_idle(self):
        stage, receipt = self.stage()
        first = self.run_job('initial', bootstrap=True, pending=PendingGeneration(stage, receipt),
                             pending_delta=stage / 'delta', model=lambda: self.fail('re-encoded'))
        self.assertEqual((first['reused'], first['encoded'], first['indexed']), (1, 0, 2))
        self.activate(4)
        unchanged = self.database.read_bytes()
        second = self.run_job('next')
        self.assertEqual((second['encoded'], second['indexed'], second['omitted']), (1, 3, 1))
        self.assertNotEqual(first['generation'], second['generation'])
        idle = self.run_job('idle', model=lambda: self.fail('unexpected inference'))
        self.assertFalse(idle['published'])
        self.assertEqual(idle['generation'], second['generation'])
        self.assertEqual(unchanged, self.database.read_bytes())

    def test_failed_switch_and_missing_marker(self):
        self.run_job('initial', bootstrap=True)
        marker = self.private / 'generations' / 'current.json'
        before = marker.read_bytes()
        self.activate(4)
        with patch.object(job.os, 'replace', side_effect=PermissionError), self.assertRaises(PermissionError):
            self.run_job('second')
        self.assertEqual(before, marker.read_bytes())
        with self.assertRaises(RefreshRefused):
            self.run_job('duplicate', bootstrap=True)
        marker.unlink()
        with self.assertRaises(SemanticEligibilityUnavailable):
            self.run_job('missing')
        self.assertFalse(marker.exists())
