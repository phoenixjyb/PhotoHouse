"""Exercise dispatcher ownership and the native fallback on generated media."""
import hashlib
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
