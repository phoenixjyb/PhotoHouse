"""Check the shipped script and regeneration safeguards without requiring Bun."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools import build_memory_community as web


class CommunityAssetTests(unittest.TestCase):
    def test_both_checked_in_files_match_the_stamp(self):
        raw = web.SOURCE.read_bytes()
        asset = web.ASSET.read_bytes()
        self.assertTrue(web.intact(asset))
        script = asset.partition(b' */\n')[2]
        self.assertEqual(web.stamp(raw, script), asset)
        self.assertTrue(script.startswith(web.START))
        self.assertTrue(script.endswith(web.END))
        self.assertIn(b'window.PhotoHouseMemoryCommunity=', script)
        self.assertNotIn(b'sourceMappingURL=', script)
        self.assertLess(len(asset), len(raw))

    def test_stale_or_hand_edited_files_do_not_get_silently_replaced(self):
        with tempfile.TemporaryDirectory() as temp:
            source, asset = Path(temp) / 'input.js', Path(temp) / 'out.js'
            source.write_bytes(b'new')
            original = web.stamp(b'old', b'old code')
            replacement = web.stamp(b'new', b'new code')
            asset.write_bytes(original)
            with patch.object(web, 'SOURCE', source), patch.object(web, 'ASSET', asset), \
                    patch.object(web, 'generate', return_value=replacement):
                with self.assertRaisesRegex(ValueError, 'Stale'):
                    web.build(write=False)
                self.assertEqual(asset.read_bytes(), original)
                web.build(write=True)
                self.assertEqual(asset.read_bytes(), replacement)
                web.build(write=False)
                for edit in (replacement + b'changed', b'unrecognized'):
                    asset.write_bytes(edit)
                    with self.assertRaisesRegex(ValueError, 'manually changed'):
                        web.build(write=True)
                    self.assertEqual(asset.read_bytes(), edit)

    def test_unexpected_compiler_is_rejected_before_render(self):
        with patch.object(web.shutil, 'which', return_value=__file__), \
                patch.object(web.subprocess, 'run') as run:
            run.return_value.stdout = b'0.1.0\n'
            with self.assertRaisesRegex(ValueError, 'Use exactly Bun'):
                web.generate(b"'use strict';\n")
            self.assertEqual(run.call_count, 1)

    def test_nonstandalone_compiler_output_is_rejected(self):
        with patch.object(web.shutil, 'which', return_value=__file__), \
                patch.object(web.subprocess, 'run') as run:
            for extra in (b'export {helper}', b'import("extra")', b'require("pkg")', b'//# sourceMappingURL=x'):
                with self.subTest(extra=extra):
                    run.side_effect = [web.subprocess.CompletedProcess([], 0, web.BUN_VERSION.encode()),
                                       web.subprocess.CompletedProcess([], 0, b'window.PhotoHouseMemoryCommunity=f;' + extra)]
                    with self.assertRaisesRegex(ValueError, 'standalone'):
                        web.generate(b"'use strict';\n")
