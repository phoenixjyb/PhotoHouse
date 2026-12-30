"""Exercise dispatcher ownership and the native fallback on generated media."""
import hashlib
import json
from contextlib import closing
from pathlib import Path
import subprocess
import sys
from threading import Barrier
from unittest.mock import patch
import unittest

from PIL import Image

import test_approved_cpu_worker as baseline
import run_family_thumbnail_batch as batch


class FamilyThumbnailBatchTests(unittest.TestCase):
    tearDown = baseline.ApprovedCpuWorkerTests.tearDown
    task = baseline.ApprovedCpuWorkerTests.task

    def setUp(self):
        baseline.ApprovedCpuWorkerTests.setUp(self)
        self.db.executescript('''
            ALTER TABLE access_uploads ADD COLUMN account_id TEXT DEFAULT 'intake';
            ALTER TABLE access_uploads ADD COLUMN destination_library_id TEXT DEFAULT 'family';
            ALTER TABLE access_uploads ADD COLUMN created_at INTEGER DEFAULT 100;
            ALTER TABLE access_uploads ADD COLUMN approval_mode TEXT DEFAULT 'automatic';
        ''')
        self.scope = ('intake', 'family', 100)
        self.stage = self.derived / 'staging'
        self.stage.mkdir()
        self.renderer = self.root / 'renderer.exe'

    def add_photo(self, asset_id, *, library='family', account='intake', mime='image/png'):
        if mime == batch.cpu.HEIC_MIME:
            source = self.originals / f'{asset_id}.heic'
            baseline.generate_heic(source)
        else:
            source = self.originals / f'{asset_id}.png'
            Image.new('RGB', (64, 48), 'green').save(source)
        content = source.read_bytes()
        digest = hashlib.sha256(content).hexdigest()
        size = len(content)
        self.db.execute('INSERT INTO assets VALUES (?,?,?,?,?,?,NULL)',
                        (asset_id, str(source), size, digest, mime, 'active'))
        self.db.execute('INSERT INTO access_uploads VALUES (?,\'assigned\',?,?,?,?,100,\'automatic\')',
                        (asset_id, digest, size, account, library))
        self.db.execute('INSERT INTO access_asset_libraries VALUES (?,?)', (asset_id, library))
        return self.task('thumb', payload={'asset_id': asset_id})

    def render(self, command, _cwd, _derived, _stop, _deadline):
        source, stage = map(Path, command[1:])
        with Image.open(source) as image:
            for variant in batch.cpu.LIMITS:
                image.save(stage / f'{variant}.jpg', 'JPEG')
        return {}

    def run_dispatch(self, rows):
        return batch.dispatch(rows, database=self.dbpath, originals=(self.originals,),
                              derived=self.derived, staging=self.stage, stop_file=self.stop,
                              scope=self.scope, renderer=self.renderer)

    def test_cli_loads_in_isolated_python(self):
        result = subprocess.run([sys.executable, '-I', '-B', batch.__file__, '--help'],
                                capture_output=True, text=True, check=True, timeout=10)
        self.assertIn('--renderer-sha256', result.stdout)

    def test_reviewed_preflight_requires_an_explicit_opt_in_and_keeps_intake_scope(self):
        self.task('thumb')
        self.add_photo(2, account='relative')
        self.add_photo(3, account='another-intake')
        self.db.execute("UPDATE access_uploads SET approval_mode='manual' WHERE asset_id=2")
        self.db.commit()
        command = [sys.executable, '-I', '-B', batch.__file__, '--database', str(self.dbpath),
                   '--originals-root', str(self.originals), '--derived-root', str(self.derived),
                   '--stop-file', str(self.stop), '--intake-account', 'intake',
                   '--library', 'family', '--since', '100']

        def preflight(*args):
            return subprocess.run([*command, *args], capture_output=True, text=True, timeout=10)

        before = self.dbpath.read_bytes()
        self.assertEqual(json.loads(preflight().stdout), {'preflight': 'passed', 'claimable': 1})
        self.assertNotEqual(preflight('--include-reviewed').returncode, 0)
        both = preflight('--include-reviewed-photos')
        self.assertEqual(both.returncode, 0, both.stdout)
        self.assertEqual(json.loads(both.stdout), {'preflight': 'passed', 'claimable': 2,
                                                 'automatic': 1, 'reviewed': 1})
        self.assertEqual(self.dbpath.read_bytes(), before)
        self.assertEqual(list(self.derived.iterdir()), [self.stage])

    def test_review_backlog_shares_the_cap_and_cannot_crowd_out_intake(self):
        reviewed = [self.add_photo(i, account='relative') for i in range(2, batch.BATCH_SIZE + 3)]
        self.db.execute("UPDATE access_uploads SET approval_mode='manual' WHERE asset_id<>1")
        intake = self.task('thumb')
        self.scope = (*self.scope, True)
        first = batch.candidates(self.db, self.scope)
        self.assertEqual([row[0] for row in first], [intake, *reviewed[:batch.BATCH_SIZE - 1]])
        with patch.object(batch.cpu, 'run_child', side_effect=self.render), \
             patch.object(batch.cpu, 'sha_and_verify'):
            result = self.run_dispatch(first)
        self.assertEqual(result['completed'], batch.BATCH_SIZE)
        self.assertEqual([row[0] for row in batch.candidates(self.db, self.scope)],
                         reviewed[batch.BATCH_SIZE - 1:])

    def test_duplicate_asset_keys_cannot_redirect_a_scoped_task(self):
        task = self.task('thumb')
        self.add_photo(2, account='other')
        self.db.execute('UPDATE tasks SET payload_json=? WHERE id=?',
                        ('{"asset_id":1,"asset_id":2}', task))
        self.assertEqual(batch.candidates(self.db, self.scope), [])

    def test_reviewed_photos_need_a_current_single_library_assignment_and_receipt(self):
        self.db.execute("INSERT INTO access_libraries VALUES ('other','active')")
        self.add_photo(2, account='relative', library='other')
        for asset in range(3, 12):
            self.add_photo(asset, account='relative')
        self.db.execute("UPDATE access_uploads SET approval_mode='manual'")
        self.db.execute("UPDATE access_uploads SET state='incoming' WHERE asset_id=3")
        self.db.execute("UPDATE access_uploads SET created_at=99 WHERE asset_id=4")
        self.db.execute("UPDATE access_uploads SET sha256='stale' WHERE asset_id=5")
        self.db.execute("UPDATE access_uploads SET approval_mode=NULL WHERE asset_id=6")
        self.db.execute("UPDATE access_uploads SET destination_library_id='other' WHERE asset_id=7")
        self.db.execute("INSERT INTO access_asset_libraries VALUES (8,'other')")
        self.db.execute("UPDATE assets SET mime='video/mp4' WHERE id=9")
        self.db.execute("UPDATE tasks SET state='awaiting_review' WHERE json_extract(payload_json,'$.asset_id')=10")
        self.db.execute("UPDATE tasks SET cancel_requested=1 WHERE json_extract(payload_json,'$.asset_id')=11")
        valid = self.add_photo(12, account='relative')
        self.db.execute("UPDATE access_uploads SET approval_mode='manual' WHERE asset_id=12")
        self.assertEqual(batch.candidates(self.db, self.scope), [])
        self.scope = (*self.scope, True)
        self.assertEqual([r[0] for r in batch.candidates(self.db, self.scope)], [valid])
        self.db.execute("UPDATE access_libraries SET state='inactive' WHERE id='family'")
        self.assertEqual(batch.candidates(self.db, self.scope), [])

    def test_changed_review_receipt_blocks_both_publication_and_retry(self):
        self.scope = (*self.scope, True)
        self.db.execute("UPDATE access_uploads SET approval_mode='manual',account_id='relative'")
        self.task('thumb')
        rows = batch.candidates(self.db, self.scope)
        self.assertEqual(len(rows), 1)
        prepare = batch.prepare

        def change_during_render(row, **kwargs):
            rendered = prepare(row, **kwargs)
            with closing(batch.cpu.connect(self.dbpath, readonly=False)) as db, db:
                db.execute("UPDATE access_uploads SET account_id='different-relative'")
            return rendered

        with patch.object(batch, 'prepare', side_effect=change_during_render), \
             patch.object(batch.cpu, 'run_child', side_effect=self.render), \
             patch.object(batch.cpu, 'sha_and_verify'):
            self.assertEqual(self.run_dispatch(rows)['completed'], 0)
        with patch.object(batch, 'prepare', side_effect=ValueError('decode')):
            self.assertEqual(self.run_dispatch(rows)['completed'], 0)
        self.assertEqual(self.db.execute('SELECT state,retry_count,last_error FROM tasks').fetchall(),
                         [('pending', 0, None)])
        self.assertFalse((self.derived / 'thumbnails').exists())

    def test_parallel_render_and_scoped_publication(self):
        first = self.task('thumb')
        second = self.add_photo(2)
        outsider = self.add_photo(3, account='other')
        self.db.execute("INSERT INTO access_libraries VALUES ('other','active')")
        other_library = self.add_photo(4, library='other')
        rows = batch.candidates(self.db, self.scope)
        self.assertEqual([row[0] for row in rows], [first, second])
        rendezvous = Barrier(2)

        def render_together(*args):
            rendezvous.wait(timeout=5)
            return self.render(*args)

        with patch.object(batch.cpu, 'run_child', side_effect=render_together), \
             patch.object(batch.cpu, 'sha_and_verify') as verify:
            result = self.run_dispatch(rows)
        self.assertEqual((result['completed'], result['rust'], result['pillow']), (2, 2, 0))
        self.assertEqual(verify.call_count, 4)
        self.assertEqual(self.db.execute('SELECT id,state FROM tasks ORDER BY id').fetchall(),
                         [(first, 'finished'), (second, 'finished'), (outsider, 'pending'),
                          (other_library, 'pending')])
        self.assertEqual(batch.candidates(self.db, self.scope), [])
        self.assertEqual(len(list((self.derived / 'thumbnails').rglob('*.jpg'))), 4)

    def test_revocation_after_staging_never_claims_or_publishes(self):
        task = self.task('thumb')
        rows = batch.candidates(self.db, self.scope)
        prepare = batch.prepare

        def render_then_revoke(row, **kwargs):
            result = prepare(row, **kwargs)
            with closing(batch.cpu.connect(self.dbpath, readonly=False)) as db, db:
                db.execute("UPDATE access_uploads SET approval_mode='manual'")
            return result

        with patch.object(batch, 'prepare', side_effect=render_then_revoke), \
             patch.object(batch.cpu, 'run_child', side_effect=self.render), \
             patch.object(batch.cpu, 'sha_and_verify'):
            result = self.run_dispatch(rows)
        self.assertEqual(result['completed'], 0)
        self.assertEqual(self.db.execute('SELECT state FROM tasks WHERE id=?', (task,)).fetchone(), ('pending',))
        self.assertFalse((self.derived / 'thumbnails').exists())

    def test_ineligible_rows_do_not_consume_batch_slots(self):
        for asset_id in range(2, 2 + batch.BATCH_SIZE):
            self.add_photo(asset_id)
            self.db.execute('INSERT INTO access_asset_libraries VALUES (?,?)', (asset_id, 'other'))
        self.task('thumb', payload={'asset_id': 1, 'extra': True})
        valid = self.task('thumb')
        self.assertEqual([row[0] for row in batch.candidates(self.db, self.scope)], [valid])

    def test_heic_without_decoder_leaves_batch_slots_for_existing_photo_types(self):
        for asset_id in range(2, 2 + batch.BATCH_SIZE):
            self.add_photo(asset_id)
            self.db.execute("UPDATE assets SET mime='image/heic' WHERE id=?", (asset_id,))
        valid = self.task('thumb')
        with patch.object(batch.cpu, 'heic_decoder_available', return_value=False):
            self.assertEqual([row[0] for row in batch.candidates(self.db, self.scope)], [valid])

    def test_mixed_batch_routes_only_heic_to_bounded_pillow(self):
        if not batch.cpu.heic_decoder_available():
            self.skipTest('Pinned HEIC decoder required for generated fixture')
        png = self.task('thumb')
        heic = self.add_photo(2, mime=batch.cpu.HEIC_MIME)
        outsider = self.add_photo(3, account='other', mime=batch.cpu.HEIC_MIME)
        self.db.execute("INSERT INTO access_libraries VALUES ('other','active')")
        other_library = self.add_photo(4, library='other', mime=batch.cpu.HEIC_MIME)
        original = self.originals / '2.heic'
        content = original.read_bytes()
        rows = batch.candidates(self.db, self.scope)
        self.assertEqual([row[0] for row in rows], [png, heic])
        run_child = batch.cpu.run_child
        native_inputs = []

        def run(*args):
            command = args[0]
            if command[0] == str(self.renderer):
                native_inputs.append(Path(command[1]))
                return self.render(*args)
            return run_child(*args)

        with patch.object(batch.cpu, 'run_child', side_effect=run), \
             patch.object(batch.cpu, 'MIN_FREE_RAM', 0):
            result = self.run_dispatch(rows)
        self.assertEqual(native_inputs, [self.source])
        self.assertEqual((result['completed'], result['rust'], result['pillow'], result['failed']), (2, 1, 1, 0))
        self.assertEqual(self.db.execute('SELECT id,state FROM tasks ORDER BY id').fetchall(),
                         [(png, 'finished'), (heic, 'finished'), (outsider, 'pending'), (other_library, 'pending')])
        self.assertEqual(batch.candidates(self.db, self.scope), [])
        for edge, height in ((256, 192), (1024, 768)):
            with Image.open(self.derived / 'thumbnails' / str(edge) / '2.jpg') as image:
                image.load()
                self.assertEqual((image.format, image.size), ('JPEG', (edge, height)))
        self.assertEqual(original.read_bytes(), content)

    def test_reviewed_heic_retries_once_then_publishes_without_changing_original(self):
        if not batch.cpu.heic_decoder_available():
            self.skipTest('Pinned HEIC decoder required for generated fixture')
        task = self.add_photo(2, mime=batch.cpu.HEIC_MIME, account='relative')
        self.db.execute("UPDATE access_uploads SET approval_mode='manual' WHERE asset_id=2")
        self.db.commit()
        original = self.originals / '2.heic'
        content = original.read_bytes()
        self.scope = (*self.scope, True)
        with patch.object(batch.cpu, 'render_pillow_thumbnail', side_effect=ValueError('decoder')), \
             patch.object(batch.cpu, 'sha_and_verify'):
            failed = self.run_dispatch(batch.candidates(self.db, self.scope))
        self.assertEqual((failed['failed'], failed['completed']), (1, 0))
        self.assertEqual(self.db.execute('SELECT state,retry_count FROM tasks WHERE id=?', (task,)).fetchone(),
                         ('pending', 1))
        self.assertFalse((self.derived / 'thumbnails').exists())
        self.assertEqual(batch.candidates(self.db, self.scope), [])

        # Advance the synthetic retry time and use a fresh staging directory.
        self.db.execute('UPDATE tasks SET scheduled_at=CURRENT_TIMESTAMP WHERE id=?', (task,))
        self.db.commit()
        self.stage = self.derived / 'retry'
        self.stage.mkdir()
        with patch.object(batch.cpu, 'MIN_FREE_RAM', 0):
            retry = self.run_dispatch(batch.candidates(self.db, self.scope))
        self.assertEqual((retry['completed'], retry['pillow'], retry['failed']), (1, 1, 0))
        self.assertEqual(self.db.execute('SELECT state,last_error FROM tasks WHERE id=?', (task,)).fetchone(),
                         ('finished', None))
        self.assertEqual(self.run_dispatch(batch.candidates(self.db, self.scope))['attempted'], 0)
        self.assertEqual(len(list((self.derived / 'thumbnails').rglob('*.jpg'))), 2)
        self.assertEqual(original.read_bytes(), content)

    def test_truncated_jpegs_trigger_fallback_before_the_task_can_finish(self):
        self.task('thumb')

        def partial_output(*args):
            self.render(*args)
            large = Path(args[0][2]) / '1024.jpg'
            large.write_bytes(large.read_bytes()[:-16])
            return {}

        def fallback(path, stage, *_args):
            self.render(('pillow', path, stage), None, None, None, None)

        with patch.object(batch.cpu, 'run_child', side_effect=partial_output), \
             patch.object(batch.cpu, 'render_pillow_thumbnail', side_effect=fallback), \
             patch.object(batch.cpu, 'sha_and_verify'):
            result = self.run_dispatch(batch.candidates(self.db, self.scope))
        self.assertEqual((result['rust'], result['pillow'], result['completed']), (0, 1, 1))
        with Image.open(self.derived / 'thumbnails' / '1024' / '1.jpg') as image:
            image.load()

    def test_failed_native_output_falls_back_before_publication(self):
        self.task('thumb')
        rows = batch.candidates(self.db, self.scope)

        def bad_native(command, *_args):
            (Path(command[2]) / '256.jpg').write_bytes(b'partial')
            raise ValueError('bounded_decoder_failed')

        def pillow(path, stage, *_args):
            self.assertEqual(list(stage.iterdir()), [])
            self.render(('pillow', path, stage), None, None, None, None)

        with patch.object(batch.cpu, 'run_child', side_effect=bad_native), \
             patch.object(batch.cpu, 'render_pillow_thumbnail', side_effect=pillow), \
             patch.object(batch.cpu, 'sha_and_verify'):
            result = self.run_dispatch(rows)
        self.assertEqual((result['rust'], result['pillow'], result['completed']), (0, 1, 1))
        self.assertEqual(len(list((self.derived / 'thumbnails').rglob('*.jpg'))), 2)
