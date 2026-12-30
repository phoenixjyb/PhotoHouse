"""Fixed source-selection and deterministic archive tests; no Git/network needed."""
import hashlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'scripts'))
import build_staging_package as package


def working_tree_package_files():
    repository = package.ROOT.parent
    return {name: (repository / package.SOURCE_BY_PACKAGE[name]).read_bytes()
            for name in package.FILES}


def committed_package_builder(commit):
    """Load the package allowlist that belongs to the exact source commit under test."""
    source = package.git('show', f'{commit}:server/scripts/build_staging_package.py')
    module = types.ModuleType('photohouse_committed_staging_package')
    module.__file__ = str(package.ROOT / 'scripts' / 'build_staging_package.py')
    exec(compile(source, module.__file__, 'exec'), module.__dict__)
    # The checked-out test harness supplies Git access, while every selected source
    # blob and its fixed allowlist come from the immutable committed builder above.
    module.ROOT = package.ROOT
    return module


class StagingPackageTests(unittest.TestCase):
    def test_local_upload_hash_dependency_is_packaged_unmodified(self):
        name = 'backend/app/ui/access/fast-sha256.min.js'
        self.assertIn(name, package.FILES)
        self.assertEqual(package.SOURCE_BY_PACKAGE[name], 'server/' + name)
        files = working_tree_package_files()
        expected = 'ba93f4e2e21d8908a1306d49c0d90056f43d2b1f5eb45ec0a1d0371ea849a050'
        self.assertEqual(hashlib.sha256(files[name]).hexdigest(), expected)
        license_text = (package.ROOT.parent / 'third_party/licenses/fast-sha256-UNLICENSE.txt').read_bytes()
        self.assertEqual(hashlib.sha256(license_text).hexdigest(),
                         '88d9b4eb60579c191ec391ca04c16130572d7eedc4a86daa58bf28c6e14c9bcd')
        with zipfile.ZipFile(io.BytesIO(package.package_bytes('a' * 40, files))) as archive:
            self.assertEqual(archive.read(name), files[name])
            self.assertEqual(json.loads(archive.read('manifest.json'))['files'][name], expected)

    def test_packaged_roadmap_download_matches_bilingual_source(self):
        repository = package.ROOT.parent
        exporter = runpy.run_path(str(repository / 'tools/export_product_roadmap.py'))
        download = repository / package.SOURCE_BY_PACKAGE['backend/app/product-roadmap/roadmap.md']
        self.assertEqual(download.read_bytes(), exporter['export']().encode('utf-8'))

    def test_packaged_optional_kernels_import_and_keep_python_fallback(self):
        """A release archive must contain transitive adapter/reference packages."""
        files = working_tree_package_files()
        raw = package.package_bytes('a' * 40, files)
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary).resolve()
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                archive.extractall(destination)
            program = '''import json, os, struct, sys
sys.path.insert(0, sys.argv[1])
from app.access.photo_stack_index import build_library_photo_stacks
from app.access.vector_kernel_reference import run_batch
from app.access.vector_acceleration import backend
from app.access.search_text import TextQueryCache
rows = [(i, 'image/jpeg', 'generated', 1, 1, '2026-10-22T08:00:00Z',
         '0000000000000000', None, None) for i in (1, 2)]
assert build_library_photo_stacks(rows)[0]['asset_ids'] == ['1', '2']
assert backend() is None
assert TextQueryCache()._native is None
assert 'photohouse_literal_kernel' not in sys.modules
try:
    TextQueryCache(engine='rust')
except RuntimeError as error:
    assert str(error) == 'literal_text_kernel_unavailable'
else:
    raise AssertionError('source-only archive silently enabled literal native code')
one = struct.pack('<dd', 1, 0).hex()
assert bytes.fromhex(run_batch(json.dumps({'op':'score', 'dimension':2,
    'byteorder':'little', 'data':one, 'query':one}))) == struct.pack('<d', 1)
os.environ['PHOTOHOUSE_PHOTO_STACK_ENGINE'] = 'rust'
try:
    build_library_photo_stacks(rows)
except RuntimeError as error:
    assert 'selected but unavailable' in str(error)
else:
    raise AssertionError('source-only archive silently enabled a native dependency')
print('packaged-adapters-and-fallback-pass')
'''
            result = subprocess.run(
                [sys.executable, '-I', '-S', '-B', '-c', program,
                 str(destination / 'backend')],
                capture_output=True, text=True, timeout=20, check=True)
            self.assertEqual(result.stdout.strip(), 'packaged-adapters-and-fallback-pass')

    def test_curated_runtime_dependency_and_contract_closure_is_allowlisted(self):
        required = {
            'backend/app/work_storage.py',
            'backend/app/access/assistant_search.py',
            'backend/app/access/assistant_query_plan.py',
            'backend/app/access/search_explanation.py',
            'backend/app/access/search_readiness.py',
            'backend/app/access/search_text.py',
            'backend/app/access/search_description.py',
            'backend/app/access/search_intent.py',
            'backend/app/access/search_intent_local.py',
            'backend/app/access/search_pending.py',
            'backend/app/access/search_exclusions.py',
            'backend/app/access/search_policy.py',
            'backend/app/access/search_policy_binding.py',
            'backend/app/access/search_evaluation.py',
            'backend/app/access/kinship.py',
            'backend/app/access/photo_stacks.py',
            'backend/app/access/photo_stack_acceleration.py',
            'backend/app/access/photo_stack_reference/__init__.py',
            'backend/app/access/photo_stack_reference/algorithm.py',
            'backend/app/access/upload_preparation.py',
            'backend/app/access/upload_updates.py',
            'backend/app/access/upload_playback.py',
            'backend/app/access/upload_video_preview.py',
            'backend/app/access/assistant_journal.py',
            'backend/app/access/assistant_workspace_store.py',
            'backend/app/access/assistant_thread_memory.py',
            'backend/app/access/assistant_workspace_transport.py',
            'backend/app/access/assistant_reading_segments.py',
            'backend/app/access/assistant_memory_discovery.py',
            'backend/app/access/assistant_memory_intent.py',
            'backend/app/access/assistant_saved_memory_tool.py',
            'backend/app/access/assistant_memory_followup.py',
            'backend/app/ui/access/assistant-private-workspace.js',
            'backend/app/ui/access/voice-session-control.js',
    'backend/app/ui/access/voice-turn-timing.js',
            'scripts/prepare_assistant_workspace.py',
            'scripts/qualify_private_assistant.py',
            'scripts/qualify_search_intent.py',
            'scripts/search_intent_cases.py',
            'scripts/check_private_search.py',
            'scripts/semantic_scene_cases.py',
            'scripts/semantic_exclusion_cases.py',
            'scripts/semantic_scene_translation.py',
            'scripts/semantic_scene_translation_fidelity.py',
            'scripts/qualify_multilingual_scenes.py',
            'scripts/semantic_siglip.py',
            'scripts/_semantic_siglip_encoding.py',
            'scripts/build_multilingual_image_index.py',
            'scripts/serve_multilingual_semantic_text.py',
            'scripts/qualify_multilingual_pilot.py',
            'scripts/multilingual_library_coverage.py',
            'scripts/library_image_inputs.py',
            'scripts/library_siglip.py',
            'scripts/library_semantic_index.py',
            'scripts/qualify_library_semantic.py',
            'scripts/semantic_coverage_qualification.py',
            'scripts/semantic_request_profile.py',
            'scripts/semantic_provider_readiness.py',
            'scripts/semantic_loopback_network.py',
            'scripts/semantic_scene_comparison.py',
            'scripts/semantic_reviewed_projection.py',
            'scripts/serve_reviewed_semantic_text.py',
            'scripts/qualify_semantic_scenes.py',
            'scripts/qualify_reviewed_semantic_scenes.py',
            'scripts/qualify_oral_history.py',
            'backend/app/access/assistant_agent.py',
            'backend/app/access/assistant_agent_tools.py',
            'backend/app/access/inference_admission.py',
            'backend/app/access/host_inference_admission.py',
            'backend/app/access/windows_story_capacity.py',
            'backend/app/access/windows_story_service_capacity.py',
            'backend/app/access/selected_story_snapshot.py',
            'backend/app/access/selected_story_operations.py',
            'backend/app/access/selected_story_lifecycle.py',
            'backend/app/access/selected_story_transport.py',
            'backend/app/access/selected_story_local.py',
            'backend/app/access/selected_story_native.py',
            'backend/app/access/selected_story_process.py',
            'backend/app/access/selected_story_grammar.py',
            'scripts/selected_story_native_owner.py',
            'scripts/selected_story_service_recipe.py',
            'scripts/serve_library_semantic_text.py',
            'scripts/qualify_selected_story.py',
            'scripts/selected_story_gguf_worker.py',
            'backend/app/access/captions.py',
            'backend/app/access/duplicates.py',
            'backend/app/access/family_note_deletions.py',
            'backend/app/access/family_note_identity.py',
            'backend/app/access/family_note_identity_schema.py',
            'backend/app/access/library_organization.py',
            'backend/app/access/memory_book_edition_contract.py',
            'backend/app/access/memory_book_edition_deletions.py',
            'backend/app/access/memory_book_edition_provenance.py',
            'backend/app/access/memory_book_edition_schema.py',
            'backend/app/access/memory_book_edition_sources.py',
            'backend/app/access/memory_book_edition_transport.py',
            'backend/app/access/memory_book_editions.py',
            'backend/app/access/memory_book_editorial.py',
            'backend/app/access/memory_book_editorial_contract.py',
            'backend/app/access/memory_book_editorial_deletions.py',
            'backend/app/access/memory_book_editorial_schema.py',
            'backend/app/access/memory_book_planning.py',
            'backend/app/access/memory_editorial_context.py',
            'backend/app/access/memory_processing.py',
            'backend/app/access/memory_schema.py',
            'backend/app/access/memory_source_refs.py',
            'backend/app/access/memory_stories.py',
            'backend/app/access/memory_transport.py',
            'backend/app/access/original_deletions.py',
            'backend/app/access/oral_history_schema.py',
            'backend/app/access/oral_history_intake.py',
            'backend/app/access/oral_history_withdrawal.py',
            'backend/app/access/prepared_video.py',
            'backend/app/access/private_storage.py',
            'backend/app/access/model_deployment.py',
            'backend/app/access/model_binding.py',
            'backend/app/access/model_qualification.py',
            'backend/app/access/promotion.py',
            'backend/app/access/story_outline.py',
            'backend/app/access/story_titles.py',
            'backend/app/access/story_workspace.py',
            'backend/app/access/task_recovery.py',
            'backend/app/access/upload.py',
            'backend/app/access/upload_schema.py',
            'backend/app/access/upload_transport.py',
            'backend/app/access/visual_candidates.py',
            'backend/app/access/visual_vector_artifacts.py',
            'backend/app/access/visual_vector_cleanup.py',
            'backend/app/access/visual_vector_erasure.py',
            'backend/app/access/visual_vector_erasure_catalog.py',
            'backend/app/access/asset_tombstones.py',
            'backend/app/access/visual_vector_loader.py',
            'backend/app/access/visual_vector_publication.py',
            'backend/app/access/visual_vector_worker.py',
            'backend/app/access/visual_vector_schema.py',
            'backend/app/access/windows_tts.py',
            'backend/app/home_catalog.py',
            'backend/app/ui/access/memory-community.js',
            'backend/app/ui/access/story-workspace.js',
            'backend/app/ui/access/story-draft-store.js',
            'backend/app/ui/access/memory-groups.js',
            'backend/app/access/memory_groups.py',
            'backend/app/access/memory_group_transport.py',
            'backend/app/access/memory_grouping.py',
            'backend/app/access/memory_group_schema.py',
            'backend/migrations/versions/e7c1a9d5b304_memory_groups.py',
            'backend/migrations/versions/a0c9d2e4f817_saved_story_contribution_refs.py',
            'backend/migrations/versions/b1d7e4a9c230_memory_book_editorial.py',
            'backend/migrations/versions/c2e6b8a1d490_reviewed_memoir_editions.py',
            'backend/migrations/versions/d1f6a8c3e920_family_note_identities.py',
            'backend/migrations/versions/c3f7a91d5e20_upload_auto_approval_policy.py',
            'backend/migrations/versions/d4a7e3c9b821_family_annotations.py',
            'backend/migrations/versions/e6b2f8a1c903_memory_stories.py',
            'backend/migrations/versions/f2a6d8b4c915_protected_upload.py',
            'backend/migrations/versions/f7c3a9d2e614_memory_collaboration.py',
            'docs/security/MEMOIR_EDITORIAL_SCHEMA_APPLICATION.md',
            'docs/security/REVIEWED_MEMOIR_EDITIONS_V1.md',
            'docs/security/FAMILY_NOTE_IDENTITIES_V1.md',
            'docs/security/FAMILY_NOTE_ERASURE_V2.md',
            'docs/security/ORIGINAL_JOURNAL_UPGRADE_V2.md',
            'scripts/apply_memory_collaboration_schema.py',
            'scripts/apply_memory_editorial_schema.py',
            'scripts/apply_memory_sources_schema.py',
            'scripts/home_memory_envelope.py',
            'scripts/bounded_windows_job.py',
            'scripts/qualify_vector_erasure.py',
            'scripts/qualify_memory_groups.py',
            'scripts/qualify_library_photo_stacks.py',
            'scripts/apply_library_photo_stack_schema.py',
            'scripts/run_photo_stack_worker.py',
            'scripts/qualify_memory_group_workers.py',
            'scripts/apply_memory_group_schema.py',
            'scripts/run_approved_cpu_worker.py',
            'scripts/run_approved_video_worker.py',
            'scripts/run_upload_playback.py',
            'scripts/initialize_original_deletions.py',
            'scripts/prepare_access_discovery_index.py',
            'scripts/replay_original_deletions.py',
            'scripts/upgrade_original_deletion_journal.py',
            'scripts/run_memory_worker.py',
            'scripts/serve_windows_tts.py',
            'backend/app/main.py',
            'backend/app/db.py',
            'backend/app/ui/photohouse-icon.svg',
            'backend/requirements-access.in',
            'backend/requirements-access.lock',
            'backend/requirements-access-test.in',
            'backend/requirements-access-test.lock',
            'backend/migrations/env.py',
            'backend/alembic.ini',
            'scripts/staging_app.py',
        }
        required.update({'backend/app/access/photo_stack_index.py',
                         'backend/app/access/photo_stack_schema.py',
                         'backend/app/access/library_photo_stacks.py',
                         'backend/app/access/photo_stack_worker.py',
                         'backend/app/access/photo_stack_transport.py',
                         'backend/migrations/versions/f2a8c5d1e640_library_photo_stacks.py',
                         'backend/app/access/semantic_configuration.py',
                         'backend/app/access/semantic_streaming.py',
                         'backend/app/access/semantic_eligibility.py',
                         'backend/app/access/semantic_request_snapshot.py',
                         'scripts/multilingual_index_collection.py',
                         'scripts/semantic_bilingual_clothing.py',
                         'backend/app/access/people_review.py',
                         'scripts/export_visual_people_review.py',
                         'scripts/inspect_reviewed_people_readiness.py',
                         'scripts/reviewed_people_source.py'})
        required.update({'backend/app/access/' + name for name in (
            'story_cloud_proofreading.py', 'story_cloud_transport.py',
            'story_name_grounding.py', 'story_refinement_context.py',
            'data/PINYIN-DATA-LICENSE.txt', 'data/pinyin-readings.json',
            'data/story-grounding-provenance.json', 'data/story-public-names.json')})
        required.update({
            'backend/app/product_roadmap.py',
            'backend/app/product-roadmap/index.html',
            'backend/app/product-roadmap/styles.css',
            'backend/app/product-roadmap/app.js',
            'backend/app/product-roadmap/data.js',
            'backend/app/product-roadmap/roadmap.md',
        })
        self.assertTrue(required <= set(package.FILES), required - set(package.FILES))
        self.assertEqual({name: package.SOURCE_BY_PACKAGE[name]
                          for name in package.ROADMAP_ASSET_SOURCES},
                         package.ROADMAP_ASSET_SOURCES)

    def test_extracted_actual_api_imports_without_checkout_fallback(self):
        commit = package.git('rev-parse', 'HEAD').decode().strip()
        files = package.source_files(commit)
        with tempfile.TemporaryDirectory() as selected:
            root = Path(selected).resolve()
            with zipfile.ZipFile(io.BytesIO(package.package_bytes(commit, files))) as archive:
                archive.extractall(root)
            program = (
                "import os; os.environ.pop('PHOTOHOUSE_PHOTO_STACK_ENGINE', None)\n"
                'import sys\nfrom pathlib import Path\n'
                f'root=Path({str(root)!r})\n'
                "sys.path[:0]=[str(root/'scripts'),str(root/'backend')]\n"
                'from staging_app import load_configuration\n'
                'from rust_overlay_selection import validate_rust_overlay_selection\n'
                'from app.access.runtime import RuntimeConfiguration\n'
                'from app.access.model_binding import project_configuration\n'
                'from app.access.model_deployment import validate_deployment\n'
                'from app.access.model_qualification import validate_qualification\n'
                'from app.main import create_app\n'
                'from app.product_roadmap import FILES as roadmap_files\n'
                'from app.access.photo_stack_index import build_library_photo_stacks\n'
                "rows=[(i,'image/jpeg','generated',1,1,'2026-10-22T08:00:00Z','0'*16,None,None) for i in (1,2)]\n"
                "assert build_library_photo_stacks(rows)[0]['asset_ids']==['1','2']\n"
                "assert 'photohouse_photo_stack' not in sys.modules\n"
                'from app.access.selected_story_lifecycle import SelectedStoryLifecycle\n'
                'from app.access.selected_story_local import LocalSelectedStoryProvider\n'
                'from app.access.selected_story_native import NativeStoryLaunch\n'
                'from app.access.selected_story_grammar import bounded_schema_to_gbnf\n'
                'from selected_story_native_owner import windows_story_process_owner, windows_story_process_provider, windows_story_service_provider\n'
                'from selected_story_service_recipe import strict_recipe, build_recipe_provider\n'
                'from serve_library_semantic_text import run as library_provider_run\n'
                'import qualify_selected_story, selected_story_gguf_worker, json\n'
                'from app import work_storage\nimport rehearse_fullsize_database\n'
                "assert 'llama_cpp' not in sys.modules\n"
                "manifest=json.loads((root/'manifest.json').read_text())\nassert qualify_selected_story._source_identity(manifest['source_commit'])==manifest['source_commit']\n"
                "assert not hasattr(qualify_selected_story, 'WindowsAPI')\n"
                "exe=r'C:\\synthetic\\worker.exe'\n"
                "spec=NativeStoryLaunch(exe, '0'*64, (exe,), r'C:\\synthetic', {'PATH':r'C:\\synthetic'})\n"
                "owner=windows_story_process_owner(spec)\nassert owner.enabled is False\nassert owner._active is None\n"
                "bound=windows_story_process_provider(spec, 'synthetic-local-model')\nassert bound.enabled is False\nassert bound._active is None\n"
                "try: windows_story_process_owner(NativeStoryLaunch('/synthetic/worker', '0'*64, ('/synthetic/worker',), '/synthetic', {'PATH':'/synthetic'}))\n"
                "except ValueError: pass\nelse: raise AssertionError('non-Windows path accepted')\n"
                "provider=LocalSelectedStoryProvider('http://127.0.0.1:11434', 'synthetic-local-model')\nassert provider.enabled is False\n"
                'from app.access.story_titles import validate_bundle, validate_suggestions\n'
                'from app.access import story_cloud_proofreading, story_cloud_transport, story_refinement_context\n'
                'from app.access.story_name_grounding import _packaged_data, _validate_catalog, _validate_readings\n'
                'catalog,readings=_packaged_data()\n'
                'assert _validate_catalog(catalog) and _validate_readings(readings)\n'
                "assert (root/'backend/app/access/data/PINYIN-DATA-LICENSE.txt').is_file()\n"
                "assert (root/'backend/app/access/data/story-grounding-provenance.json').is_file()\n"
                'from app.access.visual_vector_loader import VisualVectorReads\n'
                'from app.access.visual_vector_artifacts import ImmutableVectorArtifact, identity_sha256\n'
                'from app.access.visual_vector_schema import sqlite_visual_vector_contract\n'
                'from app.access.visual_vector_publication import VectorPublicationStore, verify_visual_publication_schema\n'
                'from app.access.visual_vector_worker import ApprovedImageClaim, approved_vector_store\n'
                'from app.access.visual_vector_cleanup import plan_asset_vector_cleanup\n'
                'from app.access.visual_vector_erasure import VectorErasureStore, verify_visual_erasure_schema\n'
                'from app.access.visual_vector_erasure_catalog import VectorErasureCatalog\n'
                'from app.access.asset_tombstones import prepare_asset_tombstone, plan_durable_asset_vector_cleanup\n'
                'import qualify_oral_history\n'
                'import apply_library_photo_stack_schema, run_photo_stack_worker\n'
                'assert callable(apply_library_photo_stack_schema.apply) and callable(run_photo_stack_worker.preflight)\n'
                'import check_private_search\n'
                'import export_visual_people_review, inspect_reviewed_people_readiness, reviewed_people_source\n'
                'from app.access.search_evaluation import evaluate_cases\n'
                'from app.access.search_policy import requires_exclusion_clarification\n'
                "assert requires_exclusion_clarification('不在grass上的dog')\n"
                'from app.access.search_policy_binding import capture_current_query_policy_binding\n'
                'assert capture_current_query_policy_binding()["policy_version"] == 3\n'
                'from app.access.semantic_configuration import load_semantic_runtime\n'
                'from app.access.semantic_streaming import SemanticServingLimits\n'
                'from app.access.semantic_eligibility import SemanticEligibilityStore\n'
                'from app.access.semantic_request_snapshot import RequestSourceSnapshot\n'
                'import multilingual_index_collection, semantic_bilingual_clothing\n'
                'import semantic_coverage_qualification, semantic_request_profile\n'
                'from app.access.oral_history_intake import OralHistoryIntake\n'
                'from app.access.oral_history_withdrawal import verify_recording_record\n'
                'from app.access.photo_stacks import build_photo_stacks\n'
                'from app.access.upload_preparation import UploadPreparation\n'
                'assert len(sqlite_visual_vector_contract()) == 5\n'
                'assert callable(build_photo_stacks) and callable(UploadPreparation)\n'
                'app=create_app()\nassert app.state.access_runtime is None\n'
                "assert set(roadmap_files)=={'index.html','styles.css','app.js','data.js','roadmap.md'}\n"
                "assert (root/'backend/app/product-roadmap/index.html').is_file()\n"
                "for name,module in tuple(sys.modules.items()):\n"
                " if name=='app' or name.startswith('app.') or name in ('staging_app', 'qualify_oral_history', 'check_private_search', 'export_visual_people_review', 'inspect_reviewed_people_readiness', 'reviewed_people_source', 'selected_story_native_owner', 'selected_story_service_recipe', 'serve_library_semantic_text', 'bounded_windows_job', 'apply_library_photo_stack_schema', 'run_photo_stack_worker', 'qualify_selected_story', 'selected_story_gguf_worker'):\n"
                "  origin=getattr(module,'__file__',None)\n"
                "  if origin: assert Path(origin).resolve().is_relative_to(root),(name,origin)\n"
                "  else:\n"
                "   paths=tuple(module.__path__);assert paths\n"
                "   assert all(Path(p).resolve().is_relative_to(root) for p in paths),(name,paths)\n"
                "print('isolated_extracted_api_import_passed')\n"
            )
            result = subprocess.run([sys.executable, '-I', '-B', '-c', program],
                                    cwd=root, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), 'isolated_extracted_api_import_passed')

    def test_extracted_scene_evaluator_plans_without_optional_ml_or_checkout_fallback(self):
        commit = package.git('rev-parse', 'HEAD').decode().strip()
        files = package.source_files(commit)
        with tempfile.TemporaryDirectory() as selected:
            root = Path(selected).resolve()
            with zipfile.ZipFile(io.BytesIO(package.package_bytes(commit, files))) as archive:
                archive.extractall(root)
            program = (
                'import sys\nfrom pathlib import Path\n'
                f'root=Path({str(root)!r})\n'
                "sys.path.insert(0,str(root/'scripts'))\n"
                'import qualify_multilingual_scenes,semantic_scene_translation_fidelity,qualify_semantic_scenes,semantic_scene_cases,semantic_exclusion_cases,semantic_scene_translation,semantic_scene_comparison,semantic_reviewed_projection,serve_reviewed_semantic_text,qualify_reviewed_semantic_scenes\n'
                'for module in (qualify_multilingual_scenes,semantic_scene_translation_fidelity,qualify_semantic_scenes,semantic_scene_cases,semantic_exclusion_cases,semantic_scene_translation,semantic_scene_comparison,semantic_reviewed_projection,serve_reviewed_semantic_text,qualify_reviewed_semantic_scenes):\n'
                ' assert Path(module.__file__).resolve().is_relative_to(root)\n'
                "assert not {'torch','torchvision','open_clip','transformers','numpy','PIL'} & set(sys.modules)\n"
                'import io,json\nfrom contextlib import redirect_stdout\n'
                'import semantic_siglip,_semantic_siglip_encoding,build_multilingual_image_index,serve_multilingual_semantic_text,qualify_multilingual_pilot,multilingual_library_coverage,semantic_loopback_network,semantic_provider_readiness\n'
                'for module in (semantic_siglip,build_multilingual_image_index,serve_multilingual_semantic_text,qualify_multilingual_pilot,multilingual_library_coverage,semantic_loopback_network,semantic_provider_readiness):\n'
                ' assert Path(module.__file__).resolve().is_relative_to(root)\n'
                'for module in (build_multilingual_image_index,serve_multilingual_semantic_text,qualify_multilingual_pilot):\n'
                ' captured=io.StringIO()\n'
                ' with redirect_stdout(captured): assert module.run([])==0\n'
                " assert json.loads(captured.getvalue())['private_files_read'] is False\n"
                'captured=io.StringIO()\n'
                'with redirect_stdout(captured): assert serve_reviewed_semantic_text.run([])==0\n'
                "assert json.loads(captured.getvalue())['execution_performed'] is False\n"
                'captured=io.StringIO()\n'
                'with redirect_stdout(captured): assert qualify_reviewed_semantic_scenes.run([])==0\n'
                "assert json.loads(captured.getvalue())['private_files_read'] is False\n"
                'captured=io.StringIO()\n'
                'with redirect_stdout(captured): assert qualify_multilingual_scenes.run([])==0\n'
                "assert json.loads(captured.getvalue())['private_files_read'] is False\n"
                "assert not {'torch','torchvision','open_clip','transformers','numpy','PIL'} & set(sys.modules)\n"
                'captured=io.StringIO()\n'
                'with redirect_stdout(captured): assert semantic_provider_readiness.main([])==0\n'
                "assert json.loads(captured.getvalue())['status']=='plan_only'\n"
                "assert json.loads(captured.getvalue())['private_file_reads'] is False\n"
                'raise SystemExit(qualify_semantic_scenes.run([]))\n'
            )
            result = subprocess.run([sys.executable, '-I', '-B', '-c', program],
                                    cwd=root, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            plan = json.loads(result.stdout)
            self.assertEqual(plan['status'], 'scene_pair_plan')
            self.assertFalse(plan['private_files_read'])
            self.assertFalse(plan['models_loaded'])

    def test_extracted_api_prepares_and_serves_synthetic_a0_without_migration_to_package_head(self):
        commit = package.git('rev-parse', 'HEAD').decode().strip()
        selected_package = committed_package_builder(commit)
        files = selected_package.source_files(commit)
        with tempfile.TemporaryDirectory() as selected:
            root = Path(selected).resolve()
            with zipfile.ZipFile(io.BytesIO(selected_package.package_bytes(commit, files))) as archive:
                archive.extractall(root)
            fixture = Path(__file__).resolve().with_name('package_smoke.py')
            result = subprocess.run([sys.executable, '-I', '-B', str(fixture), str(root)],
                                    cwd=root, capture_output=True, text=True, timeout=180)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual(report['package_smoke'], 'pass')
            self.assertEqual(report['synthetic_migration_revision'], 'a0c9d2e4f817')
            self.assertFalse(report['application_listeners_opened'])
            self.assertFalse(report['child_processes_started'])
            self.assertFalse(report['live_data_accessed'])
            self.assertEqual(report['database_preparation_commands'], 9)
            self.assertEqual(report['saved_story_checks'], 7)
            self.assertEqual(report['owner_upload_checks'], 10)

    def test_archive_is_deterministic_complete_and_contains_no_private_discovery(self):
        files={name:('synthetic source '+name).encode() for name in package.FILES}
        first=package.package_bytes('a'*40,files)
        self.assertEqual(first,package.package_bytes('a'*40,files,
                                                     schema_revision=package.DEFAULT_MIGRATION_REVISION))
        self.assertEqual(first,package.package_bytes('a'*40,dict(reversed(list(files.items())))))
        with zipfile.ZipFile(io.BytesIO(first)) as archive:
            self.assertEqual(set(archive.namelist()),set(package.FILES)|{'manifest.json'})
            manifest=json.loads(archive.read('manifest.json'))
            self.assertFalse(manifest['dependencies_included'] or manifest['private_configuration_included'])
            for name in package.FILES:
                self.assertEqual(hashlib.sha256(archive.read(name)).hexdigest(),manifest['files'][name])
            self.assertIn('backend/app/ui/photohouse-icon.svg',archive.namelist())
            self.assertEqual(manifest['migration_revision'], 'a0c9d2e4f817')
            self.assertIn('backend/migrations/versions/c3f7a91d5e20_upload_auto_approval_policy.py',
                          archive.namelist())
            for name in ('backend/app/tasks.py', 'backend/app/gps_utils.py',
                         'backend/app/ingest.py'):
                self.assertIn(name, archive.namelist())
            for name in ('backend/app/access/stories.py', 'backend/app/access/story_schema.py',
                         'backend/migrations/versions/c7f4a9e2b610_family_stories.py'):
                self.assertIn(name, archive.namelist())
            self.assertNotIn('backend/app/config.py',archive.namelist())
            self.assertNotIn('backend/app/legacy_main.py',archive.namelist())
            self.assertFalse(any(name.endswith(('.sqlite','.pem','.env','.pt')) for name in archive.namelist()))

    def test_explicit_supported_schema_targets_are_bound_in_manifest(self):
        files={name:('synthetic source '+name).encode() for name in package.FILES}
        for revision in ('e7c1a9d5b304','f2a8c5d1e640'):
            with self.subTest(revision=revision):
                archive_bytes=package.package_bytes('a'*40,files,schema_revision=revision)
                with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
                    manifest=json.loads(archive.read('manifest.json'))
                self.assertEqual(manifest['migration_revision'],revision)
                self.assertFalse(manifest['dependencies_included'] or
                                 manifest['private_configuration_included'])

    def test_unknown_schema_target_is_refused(self):
        files={name:b'synthetic' for name in package.FILES}
        for revision in ('unknown','a0c9d2e4f817x',None):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                package.package_bytes('a'*40,files,schema_revision=revision)

    def test_cli_schema_revision_is_recorded_in_archive_manifest(self):
        files={name:('synthetic source '+name).encode() for name in package.FILES}
        with tempfile.TemporaryDirectory() as directory:
            output=Path(directory).resolve()/'f2-source.zip'
            with patch.object(package,'source_files',return_value=files):
                self.assertEqual(package.main(['--commit','a'*40,'--out',str(output),
                    '--schema-revision','f2a8c5d1e640']),0)
            with zipfile.ZipFile(output) as archive:
                manifest=json.loads(archive.read('manifest.json'))
            self.assertEqual(manifest['migration_revision'],'f2a8c5d1e640')

    def test_extra_missing_or_traversal_files_are_refused(self):
        files={name:b'synthetic' for name in package.FILES}
        for changed in (files|{'../private.env':b'secret'}, files|{'.env':b'secret'}, {}):
            with self.assertRaises(ValueError): package.package_bytes('a'*40,changed)

    def test_moving_refs_missing_source_and_symlink_git_objects_are_refused(self):
        with patch.object(package,'git') as git:
            with self.assertRaises(ValueError): package.source_files('HEAD')
            git.assert_not_called()
        with patch.object(package,'git',side_effect=[b'commit\n',b'']):
            with self.assertRaises(ValueError): package.source_files('a'*40)
        with patch.object(package,'git',side_effect=[b'commit\n',
                b'120000 blob '+b'b'*40+b'\tserver/backend/app/main.py\0']):
            with self.assertRaises(ValueError): package.source_files('a'*40)

    def test_batch_source_checks_sizes_before_bodies_and_verifies_blob_identity(self):
        body = b'one\0source\n'
        oid = hashlib.sha1(b'blob ' + str(len(body)).encode() + b'\0' + body).hexdigest()
        entries = {'one': oid, 'same': oid}
        metadata = (oid + ' blob ' + str(len(body)) + '\n').encode()
        with patch.object(package, 'FILES', tuple(entries)), patch.object(package, 'git',
                side_effect=[metadata, metadata + body + b'\n']) as git:
            self.assertEqual(package._read_blobs(entries), {'one': body, 'same': body})
            self.assertEqual(git.call_count, 2)
            self.assertEqual(git.call_args_list[0].kwargs['input_data'], (oid + '\n').encode())
        for invalid in (b'', metadata + metadata, metadata.replace(b'blob', b'tree'),
                        metadata.replace(oid.encode(), b'0' * 40),
                        (oid + ' missing\n').encode(),
                        (oid + ' blob -1\n').encode(),
                        (oid + ' blob 2000001\n').encode()):
            with self.subTest(metadata=invalid), patch.object(package, 'git', return_value=invalid) as git:
                with self.assertRaises(ValueError):
                    package._read_blobs(entries)
                self.assertEqual(git.call_count, 1)
        for invalid in (metadata + body, metadata + body[:-1] + b'\n',
                        metadata + b'X' * len(body) + b'\n',
                        metadata + body + b'\nextra', metadata.replace(b'blob', b'tree') + body + b'\n'):
            with self.subTest(body=invalid), patch.object(package, 'FILES', tuple(entries)), \
                    patch.object(package, 'git', side_effect=[metadata, invalid]):
                with self.assertRaises(ValueError):
                    package._read_blobs(entries)

    def test_duplicate_blob_paths_still_charge_total_expanded_budget(self):
        oid = 'a' * 40
        entries = {str(i): oid for i in range(9)}
        with patch.object(package, 'git', return_value=(oid + ' blob 2000000\n').encode()) as git:
            with self.assertRaises(ValueError):
                package._read_blobs(entries)
            self.assertEqual(git.call_count, 1)


if __name__=='__main__': unittest.main()
