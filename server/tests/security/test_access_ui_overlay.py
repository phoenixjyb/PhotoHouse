"""Closed source-only access UI overlay builder and router binding tests."""
import hashlib
import json
import os
from pathlib import Path
import sys
import subprocess
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
from access_ui_overlay import (ASSETS, MANIFEST_NAME, OverlayVerificationError,
                               bind_access_ui_overlay, bind_live_access_ui_overlays)
import build_access_ui_overlay as builder
from select_access_ui_overlay import select_overlay

SYNTHETIC_FILES = {
    'backend/app/ui/access/assistant-private-workspace.js': b'window.syntheticAssistant = true;\n',
    'backend/app/ui/access/voice-session-control.js': b'window.syntheticControl = true;\n',
    'backend/app/ui/access/voice-turn-timing.js': b'window.syntheticTiming = true;\n',
    'backend/app/ui/access/story-draft-store.js': b'window.syntheticStoryDraftStore = true;\n',
    'backend/app/ui/access/app.js': b'window.syntheticOverlay = true;\n',
    'backend/app/ui/access/fast-sha256.min.js': b'window.syntheticSha256 = true;\n',
    'backend/app/ui/access/index.html': b'<!doctype html><title>synthetic overlay</title>\n',
    'backend/app/ui/access/memory-community.js': b'window.syntheticCommunity = true;\n',
    'backend/app/ui/access/memory-groups.js': b'window.syntheticGroups = true;\n',
    'backend/app/ui/access/story-workspace.js': b'window.syntheticStoryWorkspace = true;\n',
    'backend/app/ui/access/styles.css': b'body { color: rgb(1, 2, 3); }\n',
}


def synthetic_git_repository(root, prefix=""):
    root.mkdir()
    env = dict(os.environ, GIT_AUTHOR_NAME='Overlay Test',
               GIT_AUTHOR_EMAIL='overlay-test@example.invalid',
               GIT_COMMITTER_NAME='Overlay Test',
               GIT_COMMITTER_EMAIL='overlay-test@example.invalid',
               GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
    def git(*args):
        subprocess.run(['git', *args], cwd=root, env=env, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    git('init', '--quiet')
    for name, data in SYNTHETIC_FILES.items():
        path = root / prefix / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    git('add', '--', *(prefix + name for name in SYNTHETIC_FILES))
    git('commit', '--quiet', '-m', 'synthetic overlay fixture')
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root,
                                     env=env, stderr=subprocess.DEVNULL).decode().strip()
    return commit


def materialize(directory, commit):
    files = builder.source_files(commit)
    manifest = builder.manifest_bytes(commit, files)
    for name, data in files.items():
        path = directory / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    (directory / MANIFEST_NAME).write_bytes(manifest)
    return files, manifest


class OverlayBuilderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.git_temp = tempfile.TemporaryDirectory()
        cls.git_root = Path(cls.git_temp.name).resolve() / 'source'
        cls.source = synthetic_git_repository(cls.git_root)
        cls.original_builder_root = builder.ROOT
        builder.ROOT = cls.git_root

    @classmethod
    def tearDownClass(cls):
        builder.ROOT = cls.original_builder_root
        cls.git_temp.cleanup()

    def test_current_web_sources_fit_the_real_overlay_limits(self):
        sizes = {name: (ROOT / name).stat().st_size for name in ASSETS}
        for name, size in sizes.items():
            self.assertLessEqual(size, builder.MAX_ASSET_BYTES, name)
        self.assertLessEqual(sum(sizes.values()), builder.MAX_TOTAL_BYTES)

    def test_reads_exact_pinned_blobs_and_builds_deterministic_closed_zip(self):
        self.assertEqual(builder.ASSETS, ASSETS)
        self.assertEqual(builder.MANIFEST_NAME, MANIFEST_NAME)
        files = builder.source_files(self.source)
        self.assertEqual(tuple(files), ASSETS)
        self.assertEqual(set(files), set(ASSETS))
        self.assertEqual(files, SYNTHETIC_FILES)
        artifact = builder.package_bytes(self.source, files)
        self.assertEqual(artifact, builder.package_bytes(self.source, files))
        with zipfile.ZipFile(__import__('io').BytesIO(artifact)) as archive:
            self.assertEqual(set(archive.namelist()), set(ASSETS) | {MANIFEST_NAME})
            self.assertEqual(len(archive.namelist()), len(ASSETS) + 1)
            for item in archive.infolist():
                self.assertEqual(item.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(item.external_attr >> 16, 0o100644)
            manifest = json.loads(archive.read(MANIFEST_NAME))
            self.assertEqual(manifest['format_version'], 2)
            self.assertEqual(manifest['source_commit'], self.source)
            self.assertEqual(set(manifest['files']), set(ASSETS))
            for name in ASSETS:
                self.assertEqual(archive.read(name), files[name])
                self.assertEqual(manifest['files'][name], hashlib.sha256(files[name]).hexdigest())

    def test_builder_rejects_incomplete_or_extra_source_maps(self):
        files = builder.source_files(self.source)
        with self.assertRaises(ValueError):
            builder.package_bytes(self.source, {key: val for key, val in files.items() if key != ASSETS[0]})
        with self.assertRaises(ValueError):
            builder.package_bytes(self.source, {**files, '../private': b'x'})
        with self.assertRaises(ValueError):
            builder.source_files('not-a-full-commit')

    def test_unified_server_subdirectory_reads_exact_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            repo = Path(temporary).resolve() / 'unified'
            commit = synthetic_git_repository(repo, prefix='server/')
            previous = builder.ROOT
            try:
                builder.ROOT = repo / 'server'
                files = builder.source_files(commit)
                self.assertEqual(files, SYNTHETIC_FILES)
                self.assertEqual(set(json.loads(builder.manifest_bytes(commit, files))['files']), set(ASSETS))
            finally:
                builder.ROOT = previous

    def test_output_creation_is_exclusive_and_does_not_overwrite(self):
        files = builder.source_files(self.source)
        payload = builder.package_bytes(self.source, files)
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp).resolve() / 'overlay.zip'
            builder.write_exclusive(target, payload)
            before = target.read_bytes()
            with self.assertRaises(FileExistsError):
                builder.write_exclusive(target, b'overwrite')
            self.assertEqual(target.read_bytes(), before)


class OverlayBindTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.git_temp = tempfile.TemporaryDirectory()
        cls.git_root = Path(cls.git_temp.name).resolve() / 'source'
        cls.source = synthetic_git_repository(cls.git_root)
        cls.original_builder_root = builder.ROOT
        builder.ROOT = cls.git_root

    @classmethod
    def tearDownClass(cls):
        builder.ROOT = cls.original_builder_root
        cls.git_temp.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve() / 'overlay'
        self.root.mkdir()
        self.files, self.manifest = materialize(self.root, self.source)
        self.manifest_sha = hashlib.sha256(self.manifest).hexdigest()
        sys.path.insert(0, str(ROOT / 'backend'))
        from app.routers import ui
        self.ui = ui
        self.before = {name: getattr(ui, name) for name in
                       ('UI_DIR', 'INDEX_FILE', 'APP_FILE', 'STYLE_FILE', 'ICON_FILE', 'LIVE_UI_RELEASES')}

    def tearDown(self):
        for name, value in self.before.items():
            setattr(self.ui, name, value)
        self.temp.cleanup()
        try:
            sys.path.remove(str(ROOT / 'backend'))
        except ValueError:
            pass

    def bind(self, **kwargs):
        return bind_access_ui_overlay(
            self.ui, self.root,
            expected_source_commit=kwargs.get('commit', self.source),
            expected_manifest_sha256=kwargs.get('digest', self.manifest_sha),
        )

    def assert_globals_unchanged(self):
        for name, value in self.before.items():
            self.assertEqual(getattr(self.ui, name), value)

    def test_live_selection_switches_same_api_and_serves_previous_version(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        repo = self.root.parent / 'repo'
        api = synthetic_git_repository(repo)
        releases = self.root.parent / 'releases'
        releases.mkdir()
        original_root = builder.ROOT
        builder.ROOT = repo
        asset = 'backend/app/ui/access/app.js'
        html = 'backend/app/ui/access/index.html'
        try:
            def stage(commit):
                manifest = builder.manifest_bytes(commit, builder.source_files(commit))
                digest = hashlib.sha256(manifest).hexdigest()
                files, _ = materialize(releases / digest, commit)
                return digest, files

            def change_files(files):
                for name, payload in files.items():
                    target = repo / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(payload)
                builder.git('add', '--', *files)
                builder.git('-c', 'user.name=Overlay Test', '-c', 'user.email=overlay-test@example.invalid',
                            '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture update')
                return builder.git('rev-parse', 'HEAD').decode().strip()

            def select(source, digest, previous):
                return select_overlay(releases, api_commit=api, source_commit=source,
                                      manifest_sha256=digest, expected_current=previous)

            first_digest, first = stage(api)
            select(api, first_digest, 'none')
            bind_live_access_ui_overlays(self.ui, releases, expected_api_commit=api)
            next_commit = change_files({
                asset: b'window.newUI = true;\n',
                html: b'<!doctype html><title>Next</title><script src="/ui/app.js"></script>',
            })
            next_digest, second = stage(next_commit)
            incompatible = change_files({'backend/app/server.py': b'# incompatible deployment\n'})
            incompatible_digest, _ = stage(incompatible)
            first_version = hashlib.sha256(first[asset]).hexdigest()
            second_version = hashlib.sha256(second[asset]).hexdigest()
            app = FastAPI()
            app.include_router(self.ui.router)
            old_handler = self.ui.LIVE_UI_RELEASES
            with TestClient(app) as client:
                self.assertEqual(client.get('/ui/app.js').content, first[asset])
                with self.assertRaisesRegex(ValueError, 'different API build'):
                    select(incompatible, incompatible_digest, first_digest)
                with self.assertRaisesRegex(ValueError, 'before activation'):
                    select(next_commit, next_digest, 'none')
                self.assertEqual(client.get('/ui/app.js').content, first[asset])
                self.assertEqual(select(next_commit, next_digest, first_digest)
                                 ['previous_manifest_sha256'], first_digest)
                shell = client.get('/ui')
                self.assertIn(f'/ui/app.js?v={second_version}', shell.text)
                self.assertIn('no-store', shell.headers['cache-control'])
                self.assertIn("script-src 'self'", shell.headers['content-security-policy'])
                self.assertEqual(client.get(f'/ui/app.js?v={first_version}').content, first[asset])
                current_asset = client.get(f'/ui/app.js?v={second_version}')
                self.assertEqual(current_asset.content, second[asset])
                self.assertIn('immutable', current_asset.headers['cache-control'])
                self.assertEqual(client.get('/ui/app.js?v=' + 'a' * 64).status_code, 404)
                self.assertIs(self.ui.LIVE_UI_RELEASES, old_handler)
                select(api, first_digest, next_digest)
                self.assertEqual(client.get('/ui/app.js').content, first[asset])

                # A hostile or accidentally malformed selection cannot evict an
                # already verified release. The fixture stays entirely local.
                (releases / 'current.json').write_text(json.dumps({
                    'api_commit': '0' * 40, 'source_commit': next_commit,
                    'manifest_sha256': next_digest,
                }))
                self.assertEqual(client.get('/ui/app.js').content, first[asset])
        finally:
            builder.ROOT = original_root

    def test_validates_then_binds_only_static_globals_and_preserves_icon_route(self):
        verified = self.bind()
        self.assertEqual(verified.source_commit, self.source)
        self.assertEqual(verified.manifest_sha256, self.manifest_sha)
        self.assertEqual(self.ui.UI_DIR, self.root / 'backend/app/ui/access')
        self.assertEqual(self.ui.INDEX_FILE.read_bytes(), self.files['backend/app/ui/access/index.html'])
        self.assertEqual(self.ui.APP_FILE.read_bytes(), self.files['backend/app/ui/access/app.js'])
        self.assertEqual(self.ui.STYLE_FILE.read_bytes(), self.files['backend/app/ui/access/styles.css'])
        self.assertEqual(self.ui.ICON_FILE, self.before['ICON_FILE'])

        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        app = FastAPI()
        app.include_router(self.ui.router)
        with TestClient(app, base_url='https://photohouse.test') as client:
            routes = {
                '/ui': ('backend/app/ui/access/index.html', 'text/html'),
                '/ui/app.js': ('backend/app/ui/access/app.js', 'application/javascript'),
                '/ui/fast-sha256.min.js': ('backend/app/ui/access/fast-sha256.min.js', 'application/javascript'),
                '/ui/assistant-private-workspace.js': ('backend/app/ui/access/assistant-private-workspace.js', 'application/javascript'),
                '/ui/voice-session-control.js': ('backend/app/ui/access/voice-session-control.js', 'application/javascript'),
                '/ui/voice-turn-timing.js': ('backend/app/ui/access/voice-turn-timing.js', 'application/javascript'),
                '/ui/story-draft-store.js': ('backend/app/ui/access/story-draft-store.js', 'application/javascript'),
                '/ui/story-workspace.js': ('backend/app/ui/access/story-workspace.js', 'application/javascript'),
                '/ui/memory-community.js': ('backend/app/ui/access/memory-community.js', 'application/javascript'),
                '/ui/memory-groups.js': ('backend/app/ui/access/memory-groups.js', 'application/javascript'),
                '/ui/styles.css': ('backend/app/ui/access/styles.css', 'text/css'),
            }
            for route, (asset, media_type) in routes.items():
                response = client.get(route)
                self.assertEqual(response.status_code, 200, route)
                self.assertEqual(response.content, self.files[asset], route)
                self.assertTrue(response.headers['content-type'].startswith(media_type), route)
                self.assertEqual(response.headers['cache-control'],
                                 'no-store, no-cache, must-revalidate, max-age=0')
                self.assertIn("default-src 'none'", response.headers['content-security-policy'])
                self.assertEqual(response.headers['x-frame-options'], 'DENY')
                self.assertEqual(response.headers['cross-origin-resource-policy'], 'same-origin')
            self.assertIn(self.before['ICON_FILE'].name, {'photohouse-icon.png', 'photohouse-icon.svg'})
            icon = client.get('/ui/' + self.before['ICON_FILE'].name)
            self.assertEqual(icon.status_code, 200)
            self.assertEqual(icon.content, self.before['ICON_FILE'].read_bytes())
            icon_types = {'.png': 'image/png', '.svg': 'image/svg+xml'}
            self.assertIn(self.before['ICON_FILE'].suffix.lower(), icon_types)
            self.assertEqual(icon.headers['content-type'], icon_types[self.before['ICON_FILE'].suffix.lower()])

    def test_builder_and_router_enforce_the_same_overlay_byte_limits(self):
        # The router must independently reject oversized assets even if their
        # manifest and the caller's expected digest agree.
        limit = 2 * 1024**2
        first, second, third = ASSETS[:3]
        for total, largest, allowed in ((limit, 1_000_000, True),
                                        (limit + 1, 1_000_000, False),
                                        (limit, 1_000_001, False)):
            with self.subTest(total=total, largest=largest):
                files = dict(SYNTHETIC_FILES)
                files[first] = b'a' * largest
                files[second] = b'b' * 1_000_000
                files[third] = b'c' * (total - sum(len(v) for k, v in files.items() if k != third))
                if allowed:
                    raw = builder.manifest_bytes(self.source, files)
                else:
                    with self.assertRaises(ValueError):
                        builder.manifest_bytes(self.source, files)
                    manifest = json.loads(self.manifest)
                    manifest['files'] = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
                    raw = (json.dumps(manifest, sort_keys=True, separators=(',', ':')) + '\n').encode()
                for name, payload in files.items():
                    (self.root / name).write_bytes(payload)
                (self.root / MANIFEST_NAME).write_bytes(raw)
                digest = hashlib.sha256(raw).hexdigest()
                if allowed:
                    self.bind(digest=digest)
                else:
                    with self.assertRaises(OverlayVerificationError):
                        self.bind(digest=digest)

    def test_current_index_script_routes_are_complete_in_the_bound_package(self):
        from html.parser import HTMLParser
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        class ScriptSources(HTMLParser):
            def __init__(self):
                super().__init__()
                self.sources = []

            def handle_starttag(self, tag, attrs):
                if tag == 'script' and dict(attrs).get('src'):
                    self.sources.append(dict(attrs)['src'])

        files = {name: (ROOT / name).read_bytes() for name in ASSETS}
        for name, data in files.items():
            (self.root / name).write_bytes(data)
        raw = builder.manifest_bytes(self.source, files)
        (self.root / MANIFEST_NAME).write_bytes(raw)
        self.bind(digest=hashlib.sha256(raw).hexdigest())
        parser = ScriptSources()
        app = FastAPI()
        app.include_router(self.ui.router)
        with TestClient(app, base_url='https://photohouse.test') as client:
            parser.feed(client.get('/ui').text)
            self.assertIn('/ui/memory-groups.js', {path.partition('?')[0] for path in parser.sources})
            self.assertNotIn('/ui/oral-history.js', {path.partition('?')[0] for path in parser.sources})
            for source in parser.sources:
                route = source.partition('?')[0]
                with self.subTest(route=route):
                    self.assertTrue(route.startswith('/ui/'))
                    asset = 'backend/app/ui/access/' + route.removeprefix('/ui/')
                    self.assertIn(asset, set(files))
                    response = client.get(source)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.content, files[asset])

    def test_optional_oral_history_stays_with_its_api_build(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.bind()
        app = FastAPI()
        app.include_router(self.ui.router)
        app.include_router(self.ui.oral_history_ui_router)
        with TestClient(app) as client:
            response = client.get('/ui/oral-history.js')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, (self.ui.BUNDLED_UI_DIR / 'oral-history.js').read_bytes())

    def test_shell_versions_allowlisted_refs_and_static_assets_negotiate_gzip(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.bind()
        self.ui.INDEX_FILE.write_text(
            '<script src="/ui/app.js"></script><template><script src="/ui/memory-groups.js"></script></template>'
            '<img src="https://other.test/ui/app.js"><script src="/ui/unknown.js"></script>' + (' ' * 600),
            encoding='utf-8')
        self.ui.APP_FILE.write_bytes((b'window.synthetic = "value";\n' * 100))
        app = FastAPI()
        app.include_router(self.ui.router)
        with TestClient(app, base_url='https://photohouse.test') as client:
            shell = client.get('/ui', headers={'accept-encoding': 'gzip'})
            self.assertEqual(shell.status_code, 200)
            self.assertIn('cache-control', shell.headers)
            self.assertIn('no-store', shell.headers['cache-control'])
            self.assertEqual(shell.headers.get('content-encoding'), 'gzip')
            expected_app = hashlib.sha256(self.ui.APP_FILE.read_bytes()).hexdigest()
            self.assertIn(f'/ui/app.js?v={expected_app}', shell.text)
            self.assertRegex(shell.text, r'/ui/memory-groups\.js\?v=[0-9a-f]{64}')
            self.assertIn('https://other.test/ui/app.js', shell.text)
            self.assertIn('/ui/unknown.js', shell.text)

            versioned = client.get(f'/ui/app.js?v={expected_app}')
            self.assertEqual(versioned.content, self.ui.APP_FILE.read_bytes())
            self.assertEqual(versioned.headers['cache-control'], 'public, max-age=31536000, immutable')
            self.assertEqual(versioned.headers.get('vary'), 'Accept-Encoding')
            compressed = client.get(f'/ui/app.js?v={expected_app}', headers={'accept-encoding': 'gzip'})
            self.assertEqual(compressed.headers.get('content-encoding'), 'gzip')
            self.assertEqual(compressed.content, self.ui.APP_FILE.read_bytes())
            self.assertEqual(compressed.headers.get('vary'), 'Accept-Encoding')
            identity = client.get(f'/ui/app.js?v={expected_app}',
                                  headers={'accept-encoding': 'gzip;q=0, *;q=1'})
            self.assertNotIn('content-encoding', identity.headers)
            self.assertEqual(identity.content, compressed.content)

            stale = client.get('/ui/app.js?v=' + '0' * 64)
            self.assertEqual(stale.status_code, 404)
            self.assertIn('no-store', stale.headers['cache-control'])
            legacy = client.get('/ui/app.js', headers={'accept-encoding': 'gzip'})
            self.assertEqual(legacy.content, self.ui.APP_FILE.read_bytes())
            self.assertNotIn('content-encoding', legacy.headers)

            updated = self.ui.APP_FILE.read_bytes().replace(b'value', b'fresh')
            self.ui.APP_FILE.write_bytes(updated)
            new_digest = hashlib.sha256(updated).hexdigest()
            self.assertIn(f'/ui/app.js?v={new_digest}', client.get('/ui').text)
            self.assertEqual(client.get(f'/ui/app.js?v={expected_app}').status_code, 404)
            self.assertEqual(client.get(f'/ui/app.js?v={new_digest}').content, updated)

    def legacy_manifest(self, *, shell=None):
        dependency = 'backend/app/ui/access/fast-sha256.min.js'
        (self.root / dependency).unlink()
        manifest = json.loads(self.manifest)
        manifest['files'].pop(dependency)
        if shell is not None:
            name = 'backend/app/ui/access/index.html'
            (self.root / name).write_bytes(shell)
            manifest['files'][name] = hashlib.sha256(shell).hexdigest()
        raw = json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()
        (self.root / MANIFEST_NAME).write_bytes(raw)
        return hashlib.sha256(raw).hexdigest()

    def test_exact_legacy_overlay_keeps_bundled_dependency_and_version_policy(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.bind(digest=self.legacy_manifest())
        app = FastAPI()
        app.include_router(self.ui.router)
        bundled = (self.ui.BUNDLED_UI_DIR / 'fast-sha256.min.js').read_bytes()
        digest = hashlib.sha256(bundled).hexdigest()
        with TestClient(app, base_url='https://photohouse.test') as client:
            route = '/ui/fast-sha256.min.js'
            self.assertEqual(client.get(route).content, bundled)
            versioned = client.get(route + '?v=' + digest)
            self.assertEqual(versioned.content, bundled)
            self.assertEqual(versioned.headers['cache-control'], 'public, max-age=31536000, immutable')
            self.assertEqual(client.get(route + '?v=' + '0' * 64).status_code, 404)
            self.assertEqual(client.get(route + '?v=invalid').status_code, 404)

    def test_live_dependency_version_lookup_skips_previous_legacy_snapshot(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        self.bind()
        asset = 'fast-sha256.min.js'
        data = self.files['backend/app/ui/access/' + asset]
        digest = hashlib.sha256(data).hexdigest()
        self.ui.LIVE_UI_RELEASES = lambda: ({asset: (data, digest)}, {})
        app = FastAPI()
        app.include_router(self.ui.router)
        with TestClient(app) as client:
            route = '/ui/' + asset
            self.assertEqual(client.get(route).content, data)
            self.assertEqual(client.get(route + '?v=' + digest).content, data)
            self.assertEqual(client.get(route + '?v=' + '0' * 64).status_code, 404)

    def test_legacy_overlay_cannot_reference_missing_dependency(self):
        for shell in (b'<script src="/ui/fast-sha256.min.js"></script>',
                      b'<template><script src="/ui/FAST-SHA256.min.js"></script></template>'):
            with self.subTest(shell=shell):
                # Each fixture starts from the same complete current package.
                dependency = 'backend/app/ui/access/fast-sha256.min.js'
                (self.root / dependency).write_bytes(self.files[dependency])
                with self.assertRaises(OverlayVerificationError):
                    self.bind(digest=self.legacy_manifest(shell=shell))
                self.assert_globals_unchanged()

    def test_old_five_asset_manifest_is_rejected_before_binding(self):
        missing = 'backend/app/ui/access/memory-groups.js'
        (self.root / missing).unlink()
        old = json.loads(self.manifest)
        old['format_version'] = 1
        old['files'].pop(missing)
        raw = json.dumps(old, sort_keys=True, separators=(',', ':')).encode()
        (self.root / MANIFEST_NAME).write_bytes(raw)
        with self.assertRaises(OverlayVerificationError):
            self.bind(digest=hashlib.sha256(raw).hexdigest())
        self.assert_globals_unchanged()

    def test_expected_source_and_manifest_identity_are_both_required(self):
        with self.assertRaises(OverlayVerificationError):
            self.bind(commit='0' * 40)
        self.assert_globals_unchanged()
        with self.assertRaises(OverlayVerificationError):
            self.bind(digest='0' * 64)
        self.assert_globals_unchanged()
        with self.assertRaises(OverlayVerificationError):
            bind_access_ui_overlay(self.ui, self.root, expected_source_commit=self.source,
                                    expected_manifest_sha256=None)
        self.assert_globals_unchanged()

    def test_tampered_asset_and_manifest_leave_router_unchanged(self):
        asset = self.root / ASSETS[0]
        asset.write_bytes(asset.read_bytes() + b'changed')
        with self.assertRaises(OverlayVerificationError):
            self.bind()
        self.assert_globals_unchanged()

    def test_missing_extra_and_empty_unexpected_directory_are_refused(self):
        victim = self.root / ASSETS[-1]
        backup = victim.read_bytes()
        victim.unlink()
        with self.assertRaises(OverlayVerificationError):
            self.bind()
        self.assert_globals_unchanged()
        victim.write_bytes(backup)
        (self.root / 'unlisted').write_bytes(b'x')
        with self.assertRaises(OverlayVerificationError):
            self.bind()
        (self.root / 'unlisted').unlink()
        (self.root / 'empty-extra').mkdir()
        with self.assertRaises(OverlayVerificationError):
            self.bind()
        self.assert_globals_unchanged()

    def test_symlinks_and_unsafe_or_duplicate_manifest_keys_are_refused(self):
        asset = self.root / ASSETS[0]
        moved = asset.with_suffix('.saved')
        asset.rename(moved)
        try:
            asset.symlink_to(moved.name)
            with self.assertRaises(OverlayVerificationError):
                self.bind()
            self.assert_globals_unchanged()
        finally:
            asset.unlink(missing_ok=True)
            moved.rename(asset)
        raw = self.manifest.replace(b'"files":', b'"../files":', 1)
        (self.root / MANIFEST_NAME).write_bytes(raw)
        with self.assertRaises(OverlayVerificationError):
            self.bind(digest=hashlib.sha256(raw).hexdigest())
        self.assert_globals_unchanged()
        duplicate = self.manifest[:-2] + b',"source_commit":"' + self.source.encode() + b'"}\n'
        (self.root / MANIFEST_NAME).write_bytes(duplicate)
        with self.assertRaises(OverlayVerificationError):
            self.bind(digest=hashlib.sha256(duplicate).hexdigest())
        self.assert_globals_unchanged()


if __name__ == '__main__':
    unittest.main()
