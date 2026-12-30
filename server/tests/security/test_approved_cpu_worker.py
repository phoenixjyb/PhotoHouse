import hashlib
import io
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import Mock, patch
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import run_approved_cpu_worker as worker


def generate_heic(path):
    from pillow_heif import from_pillow

    image = Image.new('RGB', (1280, 960), (24, 100, 180))
    image.paste((210, 40, 30), (300, 140, 740, 610))
    from_pillow(image).save(path)


class ApprovedCpuWorkerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.originals = self.root / 'originals'; self.originals.mkdir()
        self.derived = self.root / 'derived'; self.derived.mkdir()
        self.dbpath = self.root / 'catalog.sqlite'
        self.stop = self.root / 'stop.flag'
        self.source = self.originals / 'synthetic.png'
        Image.new('RGB', (48, 32), (24, 100, 180)).save(self.source)
        self.digest = hashlib.sha256(self.source.read_bytes()).hexdigest()
        self.db = sqlite3.connect(self.dbpath)
        self.db.executescript('''
          CREATE TABLE alembic_version(version_num TEXT NOT NULL);
          INSERT INTO alembic_version VALUES ('c3f7a91d5e20');
          CREATE TABLE assets(id INTEGER PRIMARY KEY,path TEXT,file_size INTEGER,hash_sha256 TEXT,
            mime TEXT,status TEXT,perceptual_hash TEXT);
          CREATE TABLE access_uploads(asset_id INTEGER,state TEXT,sha256 TEXT,bytes INTEGER);
          CREATE TABLE access_asset_libraries(asset_id INTEGER,library_id TEXT);
          CREATE TABLE access_libraries(id TEXT,state TEXT);
          CREATE TABLE tasks(id INTEGER PRIMARY KEY,type TEXT,state TEXT,payload_json TEXT,
            retry_count INTEGER DEFAULT 0,cancel_requested INTEGER DEFAULT 0,scheduled_at TEXT,
            started_at TEXT,finished_at TEXT,last_error TEXT,priority INTEGER DEFAULT 80);
        ''')
        self.db.execute("INSERT INTO assets VALUES (1,?,?,?,?,?,NULL)",
                        (str(self.source), self.source.stat().st_size, self.digest, 'image/png', 'active'))
        self.db.execute("INSERT INTO access_uploads VALUES (1,'assigned',?,?)",
                        (self.digest, self.source.stat().st_size))
        self.db.execute("INSERT INTO access_libraries VALUES ('family','active')")
        self.db.execute("INSERT INTO access_asset_libraries VALUES (1,'family')")
        self.db.commit()

    def tearDown(self):
        self.db.close(); self.tmp.cleanup()

    def task(self, kind, state='pending', payload=None):
        self.db.execute('INSERT INTO tasks(type,state,payload_json,scheduled_at) VALUES (?,?,?,CURRENT_TIMESTAMP)',
                        (kind, state, json.dumps(payload or {'asset_id': 1}, sort_keys=True)))
        self.db.commit()
        return self.db.execute('SELECT last_insert_rowid()').fetchone()[0]

    def args(self, execute=False, once=True):
        return type('Args', (), {'database': str(self.dbpath), 'originals_root': str(self.originals),
            'derived_root': str(self.derived), 'stop_file': str(self.stop), 'execute': execute, 'once': once})()

    def run_cpu_worker(self, args):
        # The isolated CI/mac fixture may have less than the production 8 GiB
        # floor; production keeps the default. Child RSS sampling remains active.
        with patch.object(worker, 'MIN_FREE_RAM', 0):
            return worker.run(args)

    def test_default_preflight_is_read_only_and_counts_only_approved_mappable_rows(self):
        self.task('thumb')
        self.db.execute("UPDATE access_uploads SET state='incoming'"); self.db.commit()
        before = self.db.execute('SELECT state FROM tasks').fetchone()
        result = worker.run(self.args())
        self.assertEqual(result['approved_claimable'], 0)
        self.assertFalse(result['activated'])
        self.assertEqual(self.db.execute('SELECT state FROM tasks').fetchone(), before)

    def test_default_preflight_does_not_create_a_windows_job(self):
        with patch.object(worker, 'WindowsJob', side_effect=AssertionError('preflight must stay inert')):
            result = worker.run(self.args())
        self.assertEqual(result['preflight'], 'pass')

    def test_windows_children_share_one_verified_worker_job(self):
        made = []

        class FakeJob:
            def __init__(self, memory_mib):
                self.memory_mib = memory_mib
                self.closed = 0
                self.summary_calls = 0
                made.append(self)

            def summary(self):
                self.summary_calls += 1
                return {'limit_bytes': self.memory_mib * 1024**2, 'limit_flags': 0x200}

            def close(self):
                self.closed += 1

        class FakeProcess:
            returncode = 0

            def __init__(self):
                self.poll_calls = 0
                self.stdout = io.StringIO('{"ok":true}')

            def poll(self):
                self.poll_calls += 1
                return None if self.poll_calls == 1 else 0

        processes = []

        def popen(*_args, **_kwargs):
            process = FakeProcess()
            processes.append(process)
            return process

        available = worker.MIN_FREE_RAM + 1024**3
        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, 'WindowsJob', FakeJob), \
             patch.object(worker, 'observe_memory', return_value=(available, 64 * 1024**2)), \
             patch.object(worker.subprocess, 'CREATE_NO_WINDOW', 0x08000000, create=True), \
             patch.object(worker.subprocess, 'BELOW_NORMAL_PRIORITY_CLASS', 0x4000, create=True), \
             patch.object(worker.subprocess, 'Popen', side_effect=popen) as launch, \
             patch.object(worker.time, 'sleep'):
            with worker.worker_memory_envelope():
                self.assertEqual(worker.run_child(['one'], self.root, self.derived,
                    self.stop, float('inf')), {'ok': True})
                self.assertEqual(worker.run_child(['two'], self.root, self.derived,
                    self.stop, float('inf')), {'ok': True})
                self.assertEqual(len(made), 1)
                self.assertEqual(made[0].closed, 0)
            self.assertEqual(made[0].closed, 1)
        self.assertEqual(len(processes), 2)
        self.assertEqual(launch.call_count, 2)
        self.assertGreaterEqual(made[0].summary_calls, 3)

    def test_windows_child_refuses_without_active_worker_job(self):
        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM + 1, 0)), \
             patch.object(worker.subprocess, 'Popen') as launch:
            with self.assertRaisesRegex(RuntimeError, 'hard_child_memory_cap_unavailable'):
                worker.run_child(['unbounded'], self.root, self.derived, self.stop, float('inf'))
        launch.assert_not_called()

    def test_windows_child_refuses_job_bound_to_another_pid(self):
        job = Mock(summary=Mock(return_value={
            'limit_bytes': worker.MAX_CHILD_RSS, 'limit_flags': 0x200}))
        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, '_ACTIVE_WINDOWS_JOB', job), \
             patch.object(worker, '_ACTIVE_WINDOWS_JOB_PID', worker.os.getpid() + 1), \
             patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM + 1, 0)), \
             patch.object(worker.subprocess, 'Popen') as launch:
            with self.assertRaisesRegex(RuntimeError, 'hard_child_memory_cap_unavailable'):
                worker.run_child(['wrong-pid'], self.root, self.derived, self.stop, float('inf'))
        launch.assert_not_called()
        job.summary.assert_not_called()

    def test_windows_child_refuses_changed_job_summary(self):
        for summary in (
                {'limit_bytes': worker.MAX_CHILD_RSS - 1, 'limit_flags': 0x200},
                {'limit_bytes': worker.MAX_CHILD_RSS, 'limit_flags': 0}):
            with self.subTest(summary=summary):
                job = Mock(summary=Mock(return_value=summary))
                with patch.object(worker.sys, 'platform', 'win32'), \
                     patch.object(worker, '_ACTIVE_WINDOWS_JOB', job), \
                     patch.object(worker, '_ACTIVE_WINDOWS_JOB_PID', worker.os.getpid()), \
                     patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM + 1, 0)), \
                     patch.object(worker.subprocess, 'Popen') as launch:
                    with self.assertRaisesRegex(RuntimeError, 'hard_child_memory_cap_unavailable'):
                        worker.run_child(['changed-budget'], self.root, self.derived,
                            self.stop, float('inf'))
                launch.assert_not_called()

    def test_windows_worker_job_closes_when_initial_verification_fails(self):
        made = []

        class InvalidJob:
            def __init__(self, memory_mib):
                self.memory_mib = memory_mib
                self.closed = 0
                made.append(self)

            def summary(self):
                return {'limit_bytes': self.memory_mib * 1024**2 - 1, 'limit_flags': 0x200}

            def close(self):
                self.closed += 1

        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, 'WindowsJob', InvalidJob), \
             patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM + 1, 0)):
            with self.assertRaisesRegex(RuntimeError, 'hard_child_memory_cap_unavailable'):
                with worker.worker_memory_envelope():
                    self.fail('invalid job budget must prevent execution')
        self.assertEqual(len(made), 1)
        self.assertEqual(made[0].closed, 1)

    def test_windows_worker_job_fails_closed_below_ram_floor(self):
        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM - 1, 0)), \
             patch.object(worker, 'WindowsJob') as create_job:
            with self.assertRaisesRegex(RuntimeError, 'memory_floor'):
                with worker.worker_memory_envelope():
                    self.fail('low memory must prevent worker start')
        create_job.assert_not_called()

    def test_windows_worker_job_closes_after_child_launch_error(self):
        made = []

        class FakeJob:
            def __init__(self, memory_mib):
                self.memory_mib = memory_mib
                self.closed = 0
                made.append(self)

            def summary(self):
                return {'limit_bytes': self.memory_mib * 1024**2, 'limit_flags': 0x200}

            def close(self):
                self.closed += 1

        with patch.object(worker.sys, 'platform', 'win32'), \
             patch.object(worker, 'WindowsJob', FakeJob), \
             patch.object(worker, 'observe_memory', return_value=(worker.MIN_FREE_RAM + 1, 0)), \
             patch.object(worker.subprocess, 'CREATE_NO_WINDOW', 0x08000000, create=True), \
             patch.object(worker.subprocess, 'BELOW_NORMAL_PRIORITY_CLASS', 0x4000, create=True), \
             patch.object(worker.subprocess, 'Popen', side_effect=OSError('synthetic launch failure')):
            with self.assertRaisesRegex(OSError, 'synthetic launch failure'):
                with worker.worker_memory_envelope():
                    worker.run_child(['failure'], self.root, self.derived,
                        self.stop, float('inf'))
        self.assertEqual(len(made), 1)
        self.assertEqual(made[0].closed, 1)

    def test_claim_rejects_unapproved_and_bad_payload(self):
        self.task('thumb')
        self.db.execute("UPDATE access_uploads SET state='incoming'"); self.db.commit()
        self.assertIsNone(worker.claim_one(self.dbpath))
        self.db.execute("UPDATE access_uploads SET state='assigned'")
        self.db.execute('UPDATE tasks SET payload_json=?', ('{"asset_id":2}',)); self.db.commit()
        self.assertIsNone(worker.claim_one(self.dbpath))
        self.assertEqual(self.db.execute('SELECT state FROM tasks').fetchone()[0], 'pending')

    def test_heic_decoder_probe_requires_module_and_pinned_version(self):
        with patch.object(worker, 'find_spec', return_value=None), patch.object(worker, 'version') as installed:
            self.assertFalse(worker.heic_decoder_available())
        installed.assert_not_called()
        with patch.object(worker, 'find_spec', side_effect=(object(), None)), \
             patch.object(worker, 'version') as installed:
            self.assertFalse(worker.heic_decoder_available())
        installed.assert_not_called()
        with patch.object(worker, 'find_spec', return_value=object()), patch.object(worker, 'version') as installed:
            installed.side_effect = worker.PackageNotFoundError('pillow-heif')
            self.assertFalse(worker.heic_decoder_available())
            installed.side_effect = None
            installed.return_value = '1.8.0'
            self.assertFalse(worker.heic_decoder_available())
            installed.return_value = '1.9.0'
            self.assertTrue(worker.heic_decoder_available())

    def test_malformed_or_ambiguous_asset_ids_are_never_claimed(self):
        for payload in ('{"asset_id":2,"asset_id":1}', '{"asset_id":true}', '{"asset_id":1.0}',
                        '{"asset_id":9223372036854775808}', '[["asset_id",1]]', '{"asset_id":"1"}'):
            task = self.task('thumb')
            self.db.execute('UPDATE tasks SET payload_json=? WHERE id=?', (payload, task))
        valid = self.task('thumb')
        self.assertEqual([r[0] for r in worker.matching_candidates(self.db)], [valid])

    def test_heic_thumb_and_phash_remain_pending_without_decoder(self):
        self.db.execute("UPDATE assets SET mime='image/heic'")
        self.task('thumb')
        self.task('phash')
        with patch.object(worker, 'heic_decoder_available', return_value=False), \
             patch.object(worker, 'run_child') as launch:
            self.assertEqual(self.run_cpu_worker(self.args())['approved_claimable'], 0)
            self.assertEqual(self.run_cpu_worker(self.args(execute=True))['attempted'], 0)
        launch.assert_not_called()
        self.assertEqual(self.db.execute('SELECT state,retry_count FROM tasks ORDER BY id').fetchall(),
                         [('pending', 0), ('pending', 0)])

    def test_approved_heic_publishes_thumbnails_and_hash_from_intact_source(self):
        if not worker.heic_decoder_available():
            self.skipTest('Pinned HEIC decoder required for generated fixture')
        source = self.originals / 'synthetic.heic'
        generate_heic(source)
        original = source.read_bytes()
        receipt = (len(original), hashlib.sha256(original).hexdigest())
        self.db.execute("UPDATE assets SET path=?,file_size=?,hash_sha256=?,mime='image/heic' WHERE id=1",
                        (str(source), *receipt))
        self.db.execute('UPDATE access_uploads SET bytes=?,sha256=? WHERE asset_id=1', receipt)
        self.task('thumb')
        self.task('phash')
        for completed in (1, 1, 0):
            self.assertEqual(self.run_cpu_worker(self.args(execute=True))['completed'], completed)
        for edge, height in ((256, 192), (1024, 768)):
            with Image.open(self.derived / 'thumbnails' / str(edge) / '1.jpg') as image:
                image.load()
                self.assertEqual((image.format, image.size), ('JPEG', (edge, height)))
        value = self.db.execute('SELECT perceptual_hash FROM assets WHERE id=1').fetchone()[0]
        self.assertRegex(value, r'^[0-9a-f]{16}$')
        self.assertEqual(self.db.execute('SELECT state,retry_count FROM tasks ORDER BY id').fetchall(),
                         [('finished', 0), ('finished', 0)])
        self.assertEqual(source.read_bytes(), original)

    def test_thumb_runs_bounded_child_and_publishes_expected_variants(self):
        self.task('thumb')
        result = self.run_cpu_worker(self.args(execute=True))
        self.assertEqual(result['completed'], 1)
        for size in ('256', '1024'):
            target = self.derived / 'thumbnails' / size / '1.jpg'
            self.assertTrue(target.is_file())
            with Image.open(target) as image:
                self.assertEqual(image.format, 'JPEG')
                self.assertLessEqual(max(image.size), int(size))
        self.assertEqual(self.db.execute('SELECT state FROM tasks').fetchone()[0], 'finished')

    def test_phash_commits_only_after_verified_source(self):
        self.task('phash')
        result = self.run_cpu_worker(self.args(execute=True))
        self.assertEqual(result['completed'], 1)
        value = self.db.execute('SELECT perceptual_hash FROM assets WHERE id=1').fetchone()[0]
        self.assertEqual(len(value), 16)
        self.assertEqual(self.db.execute('SELECT state FROM tasks').fetchone()[0], 'finished')

    def test_source_hash_mismatch_is_visible_and_never_finished(self):
        self.task('phash')
        original = self.source.read_bytes()
        self.source.write_bytes(bytes([original[0] ^ 0xff]) + original[1:])
        result = self.run_cpu_worker(self.args(execute=True))
        self.assertEqual(result['completed'], 0)
        row = self.db.execute('SELECT state,retry_count,last_error FROM tasks').fetchone()
        self.assertEqual(row[0], 'pending')
        self.assertEqual(row[1], 1)
        self.assertEqual(row[2], 'input_or_output_validation')

    def test_failure_codes_distinguish_database_and_filesystem_without_error_details(self):
        busy = sqlite3.OperationalError('database is locked')
        busy.sqlite_errorcode = sqlite3.SQLITE_BUSY
        cases = (
            (busy, 'database_busy'),
            (sqlite3.OperationalError('database disk image is malformed'), 'database_error'),
            (OSError('private original path and details'), 'filesystem_io'),
        )
        for error, expected in cases:
            with self.subTest(expected=expected):
                task_id = self.task('thumb', state='running')
                worker.record_failure(self.dbpath, task_id, 0, error)
                row = self.db.execute('SELECT state,retry_count,last_error FROM tasks WHERE id=?',
                                      (task_id,)).fetchone()
                self.assertEqual(row, ('pending', 1, expected))

    def test_inactive_library_is_not_claimed(self):
        self.task('thumb')
        self.db.execute("UPDATE access_libraries SET state='closed'"); self.db.commit()
        self.assertIsNone(worker.claim_one(self.dbpath))

    def test_changed_upload_receipt_or_multiple_libraries_are_not_claimed(self):
        self.task('thumb')
        self.db.execute("UPDATE access_uploads SET sha256='wrong'"); self.db.commit()
        self.assertIsNone(worker.claim_one(self.dbpath))
        self.db.execute("UPDATE access_uploads SET sha256=?", (self.digest,))
        self.db.execute("INSERT INTO access_libraries VALUES ('other','active')")
        self.db.execute("INSERT INTO access_asset_libraries VALUES (1,'other')")
        self.db.commit()
        self.assertIsNone(worker.claim_one(self.dbpath))

    def test_current_live_schema_revision_is_required(self):
        self.assertEqual(worker.REVISIONS, {'a8d4c2e6f901', 'c3f7a91d5e20', 'd4a7e3c9b821', 'e6b2f8a1c903', 'f7c3a9d2e614', 'a0c9d2e4f817', 'b1d7e4a9c230', 'c2e6b8a1d490', 'd1f6a8c3e920', 'e7c1a9d5b304', 'f2a8c5d1e640'})
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'c3f7a91d5e20'))
        self.db.execute("UPDATE alembic_version SET version_num='e6b2f8a1c903'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'e6b2f8a1c903'))
        self.db.execute("UPDATE alembic_version SET version_num='f7c3a9d2e614'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'f7c3a9d2e614'))
        self.db.execute("UPDATE alembic_version SET version_num='a0c9d2e4f817'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'a0c9d2e4f817'))
        self.db.execute("UPDATE alembic_version SET version_num='b1d7e4a9c230'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'b1d7e4a9c230'))
        self.db.execute("UPDATE alembic_version SET version_num='c2e6b8a1d490'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'c2e6b8a1d490'))
        self.db.execute("UPDATE alembic_version SET version_num='d1f6a8c3e920'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual((result['preflight'], result['schema_revision']), ('pass', 'd1f6a8c3e920'))
        self.db.execute("UPDATE alembic_version SET version_num='a8d4c2e6f901'"); self.db.commit()
        result = worker.preflight(self.dbpath, self.originals, self.derived, self.stop)
        self.assertEqual(result['schema_revision'], 'a8d4c2e6f901')

    def test_execute_polls_idle_queue_until_stop_file(self):
        calls = []
        def no_job(_database):
            calls.append(1)
            if len(calls) == 2:
                self.stop.touch()
            return None
        with patch.object(worker, 'claim_one', side_effect=no_job), patch.object(worker.time, 'sleep') as pause:
            result = self.run_cpu_worker(self.args(execute=True, once=False))
        self.assertEqual(len(calls), 2)
        self.assertEqual(pause.call_count, 1)
        self.assertEqual(result['attempted'], 0)
        self.assertTrue(result['stopped_by_operator'])

    def test_once_exits_on_idle_queue(self):
        with patch.object(worker, 'claim_one', return_value=None), patch.object(worker.time, 'sleep') as pause:
            result = worker.run(self.args(execute=True))
        self.assertEqual(result['attempted'], 0)
        pause.assert_not_called()

    def test_resource_guard_enforces_free_ram_floor_and_child_rss_cap(self):
        with patch.object(worker.sys, 'platform', 'linux'), \
             patch.object(worker.shutil, 'disk_usage', return_value=SimpleNamespace(free=1024**3)), \
             patch.object(worker.Path, 'read_text', side_effect=['MemAvailable: 7000000 kB', 'VmRSS: 10 kB']):
            with self.assertRaisesRegex(RuntimeError, 'memory_budget'):
                worker._guard_resources(self.derived, self.stop, SimpleNamespace(pid=123), float('inf'))

        with patch.object(worker.sys, 'platform', 'linux'), \
             patch.object(worker.shutil, 'disk_usage', return_value=SimpleNamespace(free=1024**3)), \
             patch.object(worker.Path, 'read_text', side_effect=['MemAvailable: 9000000 kB', 'VmRSS: 2000000 kB']):
            with self.assertRaisesRegex(RuntimeError, 'memory_budget'):
                worker._guard_resources(self.derived, self.stop, SimpleNamespace(pid=123), float('inf'))


if __name__ == '__main__':
    unittest.main()
