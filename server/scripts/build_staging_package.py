#!/usr/bin/env python3
"""Build a source-only staging ZIP from an explicit immutable local Git commit.

Fixed file allowlist; no working-tree/config/data/venv discovery, dependency install,
network, extraction or deployment. The output hash must be reviewed separately.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
GIT_PREFIX = 'server/'
DEFAULT_MIGRATION_REVISION = 'a0c9d2e4f817'
MIGRATION_REVISIONS = (DEFAULT_MIGRATION_REVISION, 'e7c1a9d5b304', 'f2a8c5d1e640')
FILES = (
    'backend/app/work_storage.py',
    'backend/alembic.ini',
    'backend/app/__init__.py',
    'backend/app/access/__init__.py',
    'backend/app/access/admission.py',
    'backend/app/access/albums.py',
    'backend/app/access/annotation_local.py',
    'backend/app/access/annotation_processing.py',
    'backend/app/access/annotation_schema.py',
    'backend/app/access/annotations.py',
    'backend/app/access/assistant.py',
    'backend/app/access/assistant_agent.py',
    'backend/app/access/assistant_agent_tools.py',
    'backend/app/access/agent_decision.py',
    'backend/app/access/agent_process.py',
    'backend/app/access/agent_local_runtime.py',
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
    'backend/app/access/assistant_search.py',
    'backend/app/access/assistant_scene_search.py',
    'backend/app/access/assistant_query_plan.py',
    'backend/app/access/search_readiness.py',
    'backend/app/access/search_refinement.py',
    'backend/app/access/search_explanation.py',
    'backend/app/access/search_description.py',
    'backend/app/access/search_intent.py',
    'backend/app/access/search_intent_local.py',
    'backend/app/access/search_intent_view.py',
    'backend/app/access/result_explanation.py',
    'backend/app/access/search_pending.py',
    'backend/app/access/search_exclusions.py',
    'backend/app/access/search_policy.py',
    'backend/app/access/search_policy_binding.py',
    'backend/app/access/semantic_configuration.py',
    'backend/app/access/semantic_encoder.py',
    'backend/app/access/semantic_search.py',
    'backend/app/access/semantic_streaming.py',
    'backend/app/access/semantic_bulk_vectors.py',
    'backend/app/access/vector_acceleration.py',
    'backend/app/access/vector_kernel_reference/__init__.py',
    'backend/app/access/semantic_eligibility.py',
    'backend/app/access/semantic_request_snapshot.py',
    'backend/app/access/semantic_search_transport.py',
    'backend/app/access/semantic_provider_transport.py',
    'backend/app/access/search_text.py',
    'backend/app/access/search_evaluation.py',
    'backend/app/access/kinship.py',
    'backend/app/access/assistant_journal.py',
    'backend/app/access/assistant_workspace_store.py',
    'backend/app/access/assistant_thread_memory.py',
    'backend/app/access/assistant_workspace_transport.py',
    'backend/app/access/assistant_memory_discovery.py',
    'backend/app/access/assistant_memory_intent.py',
    'backend/app/access/assistant_memory_followup.py',
    'backend/app/access/assistant_saved_memory_tool.py',
    'backend/app/access/assistant_speech.py',
    'backend/app/access/assistant_reading_segments.py',
    'backend/app/access/asset_tombstones.py',
    'backend/app/access/bootstrap.py',
    'backend/app/access/boundary.py',
    'backend/app/access/captions.py',
    'backend/app/access/credentials.py',
    'backend/app/access/date_hints.py',
    'backend/app/access/data/PINYIN-DATA-LICENSE.txt',
    'backend/app/access/data/pinyin-readings.json',
    'backend/app/access/data/story-grounding-provenance.json',
    'backend/app/access/data/story-public-names.json',
    'backend/app/access/discovery.py',
    'backend/app/access/discovery_index.py',
    'backend/app/access/discovery_provider.py',
    'backend/app/access/discovery_transport.py',
    'backend/app/access/duplicates.py',
    'backend/app/access/face_jobs.py',
    'backend/app/access/family_note_deletions.py',
    'backend/app/access/family_note_identity.py',
    'backend/app/access/family_note_identity_schema.py',
    'backend/app/access/library.py',
    'backend/app/access/library_organization.py',
    'backend/app/access/photo_stacks.py',
    'backend/app/access/photo_stack_index.py',
    'backend/app/access/photo_stack_acceleration.py',
    'backend/app/access/photo_stack_reference/__init__.py',
    'backend/app/access/photo_stack_reference/algorithm.py',
    'backend/app/access/photo_stack_schema.py',
    'backend/app/access/library_photo_stacks.py',
    'backend/app/access/photo_stack_transport.py',
    'backend/app/access/photo_stack_worker.py',
    'backend/app/access/management_import.py',
    'backend/app/access/management_schema.py',
    'backend/app/access/media.py',
    'backend/app/access/members.py',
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
    'backend/app/access/memory_books.py',
    'backend/app/access/memory_collaboration_schema.py',
    'backend/app/access/memory_contributions.py',
    'backend/app/access/memory_editorial_context.py',
    'backend/app/access/memory_jobs.py',
    'backend/app/access/memory_narrative.py',
    'backend/app/access/memory_processing.py',
    'backend/app/access/memory_schema.py',
    'backend/app/access/memory_source_refs.py',
    'backend/app/access/memory_stories.py',
    'backend/app/access/memory_transport.py',
    'backend/app/access/metadata.py',
    'backend/app/access/original_deletions.py',
    'backend/app/access/oral_history_schema.py',
    'backend/app/access/oral_history_intake.py',
    'backend/app/access/oral_history_transport.py',
    'backend/app/access/oral_history_withdrawal.py',
    'backend/app/access/owner_recovery.py',
    'backend/app/access/ownership_repair.py',
    'backend/app/access/people.py',
    'backend/app/access/people_review.py',
    'backend/app/access/prepared_video.py',
    'backend/app/access/video_moments.py',
    'backend/app/access/private_storage.py',
    'backend/app/access/model_deployment.py',
    'backend/app/access/model_binding.py',
    'backend/app/access/model_qualification.py',
    'backend/app/access/promotion.py',
    'backend/app/access/provisioning.py',
    'backend/app/access/provisioning_apply.py',
    'backend/app/access/recovery.py',
    'backend/app/access/resumable.py',
    'backend/app/access/resumable_schema.py',
    'backend/app/access/runtime.py',
    'backend/app/access/schema.py',
    'backend/app/access/service.py',
    'backend/app/access/stories.py',
    'backend/app/access/story_outline.py',
    'backend/app/access/story_cloud_proofreading.py',
    'backend/app/access/story_cloud_transport.py',
    'backend/app/access/story_name_grounding.py',
    'backend/app/access/story_refinement_context.py',
    'backend/app/access/story_schema.py',
    'backend/app/access/story_titles.py',
    'backend/app/access/story_workspace.py',
    'backend/app/access/shared_memory_evidence.py',
    'backend/app/access/tags.py',
    'backend/app/access/task_recovery.py',
    'backend/app/access/transport.py',
    'backend/app/access/upload.py',
    'backend/app/access/upload_preparation.py',
    'backend/app/access/upload_review.py',
    'backend/app/access/upload_updates.py',
    'backend/app/access/upload_playback.py',
    'backend/app/access/upload_video_preview.py',
    'backend/app/access/upload_processing.py',
    'backend/app/access/upload_schema.py',
    'backend/app/access/upload_transport.py',
    'backend/app/access/visual_candidates.py',
    'backend/app/access/visual_vector_artifacts.py',
    'backend/app/access/visual_vector_cleanup.py',
    'backend/app/access/visual_vector_erasure.py',
    'backend/app/access/visual_vector_erasure_catalog.py',
    'backend/app/access/visual_vector_loader.py',
    'backend/app/access/memory_grouping.py',
    'backend/app/access/memory_group_schema.py',
    'backend/app/access/memory_groups.py',
    'backend/app/access/memory_group_transport.py',
    'backend/app/access/visual_vector_publication.py',
    'backend/app/access/visual_vector_worker.py',
    'backend/app/access/visual_vector_schema.py',
    'backend/app/access/windows_tts.py',
    'backend/app/db.py',
    'backend/app/gps_utils.py',
    'backend/app/home_catalog.py',
    'backend/app/home_feed.py',
    'backend/app/ingest.py',
    'backend/app/main.py',
    'backend/app/product_roadmap.py',
    'backend/app/product-roadmap/app.js',
    'backend/app/product-roadmap/data.js',
    'backend/app/product-roadmap/index.html',
    'backend/app/product-roadmap/roadmap.md',
    'backend/app/product-roadmap/styles.css',
    'backend/app/photo_delivery.py',
    'backend/app/routers/ui.py',
    'backend/app/scoped_face_worker.py',
    'backend/app/tasks.py',
    'backend/app/ui/access/app.js',
    'backend/app/ui/access/fast-sha256.min.js',
    'backend/app/ui/access/assistant-private-workspace.js',
    'backend/app/ui/access/oral-history.js',
    'backend/app/ui/access/voice-session-control.js',
    'backend/app/ui/access/voice-turn-timing.js',
    'backend/app/ui/access/index.html',
    'backend/app/ui/access/memory-community.js',
    'backend/app/ui/access/story-workspace.js',
    'backend/app/ui/access/story-draft-store.js',
    'backend/app/ui/access/memory-groups.js',
    'backend/app/ui/access/styles.css',
    'backend/app/ui/photohouse-icon.svg',
    'backend/app/updates.py',
    'backend/migrations/env.py',
    'backend/migrations/versions/0001_initial.py',
    'backend/migrations/versions/402a07259e4a_sqlalchemy2_typing_refactor.py',
    'backend/migrations/versions/5b6b4d1c2a3f_task_progress_cancel.py',
    'backend/migrations/versions/6f2a8c1d9b7e_embedding_metadata.py',
    'backend/migrations/versions/7c1c2d4e5f6a_task_timing_columns.py',
    'backend/migrations/versions/8a2f1c3d4b5e_captions_multi_variants.py',
    'backend/migrations/versions/9b1e7d2a5c6f_caption_status_and_variant_meta.py',
    'backend/migrations/versions/a0c9d2e4f817_saved_story_contribution_refs.py',
    'backend/migrations/versions/a1c9d4e5f8b2_face_assignment_events.py',
    'backend/migrations/versions/a5d2e8f4b610_legacy_read_schema.py',
    'backend/migrations/versions/a8d4c2e6f901_resumable_uploads.py',
    'backend/migrations/versions/b1d7e4a9c230_memory_book_editorial.py',
    'backend/migrations/versions/b6e3f9a5c721_offline_receipts.py',
    'backend/migrations/versions/c2e6b8a1d490_reviewed_memoir_editions.py',
    'backend/migrations/versions/c3f7a91d5e20_upload_auto_approval_policy.py',
    'backend/migrations/versions/c4e7a2d9f1b3_versioned_face_embeddings.py',
    'backend/migrations/versions/c7f4a9e2b610_family_stories.py',
    'backend/migrations/versions/d1f6a8c3e920_family_note_identities.py',
    'backend/migrations/versions/e7c1a9d5b304_memory_groups.py',
    'backend/migrations/versions/f2a8c5d1e640_library_photo_stacks.py',
    'backend/migrations/versions/d2b7e4f6a901_album_drafts.py',
    'backend/migrations/versions/d4a7e3c9b821_family_annotations.py',
    'backend/migrations/versions/d8e5b2f7a904_library_management.py',
    'backend/migrations/versions/e3a9b1c7d402_access_foundation.py',
    'backend/migrations/versions/e6b2f8a1c903_memory_stories.py',
    'backend/migrations/versions/f2a6d8b4c915_protected_upload.py',
    'backend/migrations/versions/f4c1a8d2e703_access_admission.py',
    'backend/migrations/versions/f7c3a9d2e614_memory_collaboration.py',
    'backend/requirements-access-test.in',
    'backend/requirements-access-test.lock',
    'backend/requirements-access.in',
    'backend/requirements-access.lock',
    'backend/requirements-home-preparation.lock',
    'docs/security/MEMOIR_EDITORIAL_SCHEMA_APPLICATION.md',
    'docs/security/MEMORY_COMMUNITY_V1.md',
    'docs/security/REVIEWED_MEMOIR_EDITIONS_V1.md',
    'docs/security/FAMILY_NOTE_IDENTITIES_V1.md',
    'docs/security/MEMORY_GROUPS_V1.md',
    'docs/security/MEMORY_GROUP_SCHEMA_APPLICATION.md',
    'docs/security/FAMILY_NOTE_ERASURE_V2.md',
    'docs/security/ORIGINAL_JOURNAL_UPGRADE_V2.md',
    'scripts/apply_access_schema.py',
    'scripts/apply_memory_collaboration_schema.py',
    'scripts/apply_memory_editorial_schema.py',
    'scripts/apply_memory_sources_schema.py',
    'scripts/home_media_worker.py',
    'scripts/home_memory_envelope.py',
    'scripts/home_preparation_resources.py',
    'scripts/bounded_windows_job.py',
    'scripts/selected_story_native_owner.py',
    'scripts/selected_story_service_recipe.py',
    'scripts/qualify_selected_story.py',
    'scripts/selected_story_gguf_worker.py',
    'scripts/household_gguf_worker.py',
    'scripts/household_agent_factory.py',
    'scripts/initialize_original_deletions.py',
    'scripts/prepare_access_database.py',
    'scripts/prepare_access_discovery_index.py',
    'scripts/export_visual_people_review.py',
    'scripts/inspect_reviewed_people_readiness.py',
    'scripts/reviewed_people_source.py',
    'scripts/prepare_assistant_workspace.py',
    'scripts/qualify_private_assistant.py',
    'scripts/qualify_search_intent.py',
    'scripts/search_intent_cases.py',
    'scripts/check_private_search.py',
    'scripts/qualify_oral_history.py',
    'scripts/provision_access.py',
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
    'scripts/publish_android_update.py',
    'scripts/rehearse_fullsize_database.py',
    'scripts/replay_original_deletions.py',
    'scripts/upgrade_original_deletion_journal.py',
    'scripts/run_memory_worker.py',
    'scripts/serve_windows_tts.py',
    'scripts/image_embedding_receipts.py',
    'scripts/semantic_openclip.py',
    'scripts/image_preprocessing_receipts.py',
    'scripts/semantic_pair_cases.py',
    'scripts/qualify_semantic_pair.py',
    'scripts/semantic_scene_cases.py',
    'scripts/semantic_exclusion_cases.py',
    'scripts/semantic_scene_translation.py',
    'scripts/semantic_scene_translation_fidelity.py',
    'scripts/qualify_multilingual_scenes.py',
    'scripts/semantic_siglip.py',
    'scripts/_semantic_siglip_encoding.py',
    'scripts/build_multilingual_image_index.py',
    'scripts/serve_multilingual_semantic_text.py',
    'scripts/serve_library_semantic_text.py',
    'scripts/qualify_multilingual_pilot.py',
    'scripts/multilingual_library_coverage.py',
            'scripts/library_image_inputs.py',
            'scripts/library_siglip.py',
            'scripts/library_semantic_index.py',
            'scripts/qualify_library_semantic.py',
            'scripts/semantic_coverage_qualification.py',
            'scripts/semantic_request_profile.py',
            'scripts/semantic_setup_profile.py',
            'scripts/semantic_qualification_journal.py',
            'scripts/semantic_provider_readiness.py',
    'scripts/multilingual_index_collection.py',
    'scripts/semantic_bilingual_clothing.py',
    'scripts/semantic_loopback_network.py',
    'scripts/semantic_scene_comparison.py',
    'scripts/semantic_reviewed_projection.py',
    'scripts/serve_reviewed_semantic_text.py',
    'scripts/qualify_semantic_scenes.py',
    'scripts/qualify_reviewed_semantic_scenes.py',
    'scripts/serve_semantic_text.py',
    'scripts/staging_app.py',
    'scripts/rust_overlay_selection.py',
)

# Keep archive paths stable while sourcing the public roadmap from its one
# maintained repository location. These five mappings are intentionally fixed.
ROADMAP_ASSET_SOURCES = {
    'backend/app/product-roadmap/app.js': 'docs/product-roadmap/app.js',
    'backend/app/product-roadmap/data.js': 'docs/product-roadmap/data.js',
    'backend/app/product-roadmap/index.html': 'docs/product-roadmap/index.html',
    'backend/app/product-roadmap/roadmap.md': 'docs/product-roadmap/roadmap.md',
    'backend/app/product-roadmap/styles.css': 'docs/product-roadmap/styles.css',
}
SOURCE_BY_PACKAGE = {name: GIT_PREFIX + name for name in FILES}
SOURCE_BY_PACKAGE.update(ROADMAP_ASSET_SOURCES)


def git(*args, input_data=None, output_limit=2_000_000):
    raw = subprocess.check_output(['git', *args], cwd=ROOT,
        input=input_data, stderr=subprocess.DEVNULL, timeout=10,
        env=dict(os.environ, GIT_NO_REPLACE_OBJECTS='1', GIT_NO_LAZY_FETCH='1'))
    if len(raw) > output_limit:
        raise ValueError('Source object output exceeded')
    return raw


def _read_blobs(entries):
    # Check every size before requesting any bodies. One immutable object may
    # occur at several allowlisted paths; charge its size for each path.
    oids = tuple(dict.fromkeys(entries.values()))
    request = ''.join(oid + '\n' for oid in oids).encode('ascii')
    metadata = git('cat-file', '--batch-check', input_data=request,
                   output_limit=80 * len(oids)).splitlines()
    if len(metadata) != len(oids):
        raise ValueError('Source object metadata invalid')
    sizes = {}
    for oid, line in zip(oids, metadata):
        match = re.fullmatch(oid.encode() + rb' blob (0|[1-9][0-9]{0,6})', line)
        if match is None:
            raise ValueError('Source object metadata invalid')
        sizes[oid] = int(match[1])
    if (any(size > 2_000_000 for size in sizes.values()) or
            sum(sizes[oid] for oid in entries.values()) > 16_000_000):
        raise ValueError('Source package size exceeded')
    raw = git('cat-file', '--batch', input_data=request,
              output_limit=sum(sizes.values()) + 80 * len(oids))
    blobs, offset = {}, 0
    for oid in oids:
        header = (oid + ' blob ' + str(sizes[oid]) + '\n').encode('ascii')
        if raw[offset:offset + len(header)] != header:
            raise ValueError('Source object header invalid')
        offset += len(header)
        body = raw[offset:offset + sizes[oid]]
        offset += sizes[oid]
        if len(body) != sizes[oid] or raw[offset:offset + 1] != b'\n':
            raise ValueError('Source object body incomplete')
        offset += 1
        digest = hashlib.sha1(b'blob ' + str(len(body)).encode() + b'\0' + body,
                              usedforsecurity=False).hexdigest()
        if digest != oid:
            raise ValueError('Source object identity invalid')
        blobs[oid] = body
    if offset != len(raw):
        raise ValueError('Source object trailing output')
    return {name: blobs[entries[name]] for name in FILES}


def source_files(commit):
    if not re.fullmatch('[0-9a-f]{40}',commit) or git('cat-file','-t',commit).strip() != b'commit':
        raise ValueError('Explicit full commit required')
    source_to_package = {source: package for package, source in SOURCE_BY_PACKAGE.items()}
    if len(source_to_package) != len(FILES) or set(SOURCE_BY_PACKAGE) != set(FILES):
        raise ValueError('Fixed source mapping invalid')
    records = git('ls-tree','-r','-z','--full-tree',commit,'--',*SOURCE_BY_PACKAGE.values()).split(b'\0')
    entries = {}
    for record in filter(None,records):
        identity,name = record.split(b'\t',1)
        mode,kind,oid = identity.decode('ascii').split()
        if mode not in ('100644','100755') or kind != 'blob' or not re.fullmatch('[0-9a-f]{40}', oid):
            raise ValueError('Only regular source blobs are allowed')
        path = name.decode('utf-8')
        package_path = source_to_package.get(path)
        if package_path is None:
            raise ValueError('Selected source path escaped fixed mapping')
        entries[package_path] = oid
    if set(entries) != set(FILES):
        raise ValueError('Selected commit lacks required source files')
    return _read_blobs(entries)


def package_bytes(commit, files, *, schema_revision=DEFAULT_MIGRATION_REVISION):
    if set(files) != set(FILES):
        raise ValueError('Exact source allowlist required')
    if type(schema_revision) is not str or schema_revision not in MIGRATION_REVISIONS:
        raise ValueError('Explicit supported migration revision required')
    # dependencies_included describes runtime installation bundles. Vendored Web
    # scripts are hashed individually as part of the closed static asset list.
    manifest = {'format_version':1,'source_commit':commit,'artifact_kind':'source_only_not_deployed',
        'migration_revision':schema_revision,'dependencies_included':False,'private_configuration_included':False,
        'files':{name:hashlib.sha256(files[name]).hexdigest() for name in FILES}}
    output=io.BytesIO()
    with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_STORED) as archive:
        for name,data in [*sorted(files.items()),('manifest.json',(json.dumps(manifest,indent=2)+'\n').encode())]:
            info=zipfile.ZipInfo(name,date_time=(1980,1,1,0,0,0))
            info.create_system=3; info.external_attr=0o100644 << 16
            archive.writestr(info,data)
    return output.getvalue()


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--commit',required=True)
    parser.add_argument('--out',type=Path)
    parser.add_argument('--schema-revision', choices=MIGRATION_REVISIONS,
                        default=DEFAULT_MIGRATION_REVISION,
                        help='Target API schema contract recorded in the source-only manifest')
    args=parser.parse_args(argv)
    try:
        sys.path.insert(0, str(ROOT / 'backend'))
        from app import work_storage as storage
        if args.out is None:
            args.out = storage.new_run() / 'api-source.zip'
        storage.target(args.out)
        if (not args.out.is_absolute() or '..' in args.out.parts
                or args.out.parent.resolve(strict=True) != args.out.parent):
            raise ValueError('Explicit direct output required')
        data=package_bytes(args.commit,source_files(args.commit),schema_revision=args.schema_revision)
        flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_BINARY',0)
        with storage.operation([args.out], [(args.out, 'API source archive', len(data))]):
            with os.fdopen(os.open(args.out,flags,0o600),'wb') as stream:
                stream.write(data); stream.flush(); os.fsync(stream.fileno())
        print(json.dumps({'source_commit':args.commit,'source_files':len(FILES),
            'zip_sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data),'output':str(args.out),'deployed':False}))
        return 0
    except (ValueError,OSError,subprocess.SubprocessError):
        print('Source packaging refused; no existing output was overwritten.')
        return 2


if __name__=='__main__':
    raise SystemExit(main())
