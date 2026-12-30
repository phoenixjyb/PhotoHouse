#!/usr/bin/env python3
"""Run explicit API, memoir, Windows CPU, optional Web or Android checks."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

if __package__:
    from . import check_receipt
    from . import check_windows_storage
else:
    import check_receipt
    import check_windows_storage

ROOT = Path(__file__).resolve().parents[1]
_lean_run = None
API_TESTS = (
    "test_inference_admission.py", "test_host_inference_admission.py", "test_windows_story_capacity.py",
    "test_assistant_agent_tools.py", "test_assistant_agent_workspace.py", "test_external_search.py",
    "test_agent_decision.py", "test_local_tool_agent.py", "test_household_gguf_worker.py", "test_household_agent_factory.py",
    "test_assistant_thread_memory.py",
    "test_discovery_text_validation.py", "test_discovery_chunk_accounting.py",
    "test_discovery_index_document.py", "test_assistant_caption_scope.py",
    "test_refreshing_people.py", "test_refreshing_people_http.py",
    "test_reviewed_people_readiness.py",
    "test_people_review_candidates.py", "test_people_visual_review.py",
    "test_visual_people_review_export.py",
    "test_assistant_bilingual_review_journeys.py",
    "test_reviewed_people_deletion_guard.py", "test_reviewed_family_search_journeys.py",
    "test_named_kinship_companion.py",
    "test_provisioning_deletion_guard.py", "test_operator_deletion_guard.py",
    "test_suppressed_ownership_repair.py",
    "test_assistant_capability_guidance.py",
    "test_search_readiness.py", "test_search_evaluation.py", "test_search_quality_scorecard.py", "test_private_search_cli.py",
    "test_assistant_query_plan.py", "test_search_text.py", "test_search_turn_projection.py", "test_search_refinement.py", "test_search_explanation.py",
    "test_search_description.py", "test_descriptive_search.py", "test_search_intent.py", "test_search_intent_clue_addition.py", "test_search_intent_local.py", "test_assistant_intent_search.py", "test_assistant_description_clarification.py", "test_search_intent_canary.py",
    "test_search_pending.py", "test_assistant_pending_intent.py", "test_assistant_pending_intent_store.py", "test_assistant_description_pending.py",
    "test_search_exclusions.py", "test_search_exclusion_pending.py", "test_assistant_exclusion_pending.py",
    "test_search_constraint_admission.py",
    "test_semantic_configuration.py", "test_semantic_provider_readiness.py", "test_semantic_encoder.py", "test_semantic_search.py", "test_semantic_initial_search.py", "test_assistant_scene_search.py", "test_assistant_scene_reword_recovery.py", "test_assistant_scene_pages.py", "test_semantic_provider_transport.py",
    "test_semantic_openclip.py", "test_serve_semantic_text.py", "test_semantic_provider_integration.py",
    "test_semantic_pair_cases.py", "test_semantic_pair_canary.py",
    "test_semantic_scene_cases.py", "test_semantic_exclusion_cases.py", "test_qualify_semantic_scenes.py",
    "test_semantic_scene_translation.py", "test_semantic_scene_translation_fidelity.py",
    "test_qualify_multilingual_scenes.py",
    "test_semantic_policy_separation.py",
    "test_multilingual_index_provider.py",
    "test_multilingual_library_coverage.py", "test_semantic_loopback_network.py",
    "test_multilingual_index_collection.py", "test_semantic_streaming_search.py", "test_semantic_rust_reuse.py", "test_semantic_bulk_vectors.py", "test_semantic_bulk_search.py",
    "test_semantic_artifact_field_extraction.py",
    "test_semantic_eligibility.py", "test_semantic_eligibility_search.py",
    "test_semantic_request_snapshot.py",
    "test_semantic_media_only_facts.py", "test_semantic_cached_sql_grammar.py",
    "test_semantic_coverage_qualification.py", "test_semantic_request_profile.py", "test_qualify_semantic_coverage.py",
    "test_semantic_setup_profile.py", "test_semantic_qualification_journal.py",
    "test_semantic_bilingual_clothing.py",
    "test_library_image_inputs.py", "test_library_mpo_inputs.py", "test_library_siglip.py",
    "test_library_semantic_index.py", "test_qualify_library_semantic.py",
    "test_semantic_result_observation.py",
    "test_semantic_scene_comparison.py",
    "test_semantic_reviewed_projection.py", "test_serve_reviewed_semantic_text.py",
    "test_reviewed_semantic_provider_integration.py",
    "test_reviewed_scene_measurement.py", "test_qualify_reviewed_semantic_scenes.py",
    "test_semantic_refusal_protocol.py", "test_scene_query_refusal.py",
    "test_kinship.py", "test_assistant_kinship.py", "test_prepare_kinship_revision.py",
    "test_closed_application.py", "test_access_foundation.py", "test_access_transport.py", "test_library_reads.py", "test_photo_stacks.py",
    "test_photo_stack_index.py", "test_photo_stack_rust.py", "test_library_photo_stacks.py", "test_library_photo_stacks_qualification.py", "test_photo_stack_worker_host.py", "test_apply_library_photo_stack_schema.py",
    "test_library_albums.py", "test_library_organization.py", "test_android_updates.py",
    "test_upload.py", "test_upload_socketpair_guard.py", "test_resumable_upload.py", "test_upload_annotations.py", "test_upload_auto_approval.py",
    "test_heic_upload.py",
    "test_upload_history.py", "test_upload_preparation.py", "test_upload_retry.py", "test_upload_review.py",
    "test_upload_updates.py",
    "test_upload_playback.py",
    "test_upload_caption_processing.py", "test_approved_caption_generation.py", "test_approved_caption_http.py", "test_released_caption_worker.py", "test_released_caption_package.py", "test_qualify_released_caption_worker.py",
    "test_upload_original_deletion_journal.py", "test_upload_processing_deferral.py", "test_upload_processing_release.py",
    "test_original_deletions.py", "test_original_deletion_integration.py",
    "test_asset_tombstones.py",
    "test_family_note_identity.py", "test_family_note_identity_migration.py",
    "test_family_note_deletions.py", "test_family_note_deletion_boundaries.py",
    "test_family_note_erasure_api.py", "test_upgrade_original_deletion_journal.py",
    "test_private_storage.py", "test_model_deployment.py", "test_model_binding.py", "test_model_qualification.py", "test_model_topology.py", "test_apply_memory_editorial_schema.py",
    "test_oral_history_intake.py", "test_oral_history_transport.py", "test_oral_history_withdrawal.py", "test_qualify_oral_history.py", "test_memory_contributions.py", "test_memory_contribution_refs.py", "test_memory_contribution_candidates.py", "test_memory_books.py",
    "test_memoir_quality_cases.py", "test_memoir_quality_canary.py", "test_memoir_review_page.py",
    "test_memory_book_editorial_service.py", "test_memory_book_editorial_http.py",
    "test_memory_book_editorial_migration.py", "test_model_diagnostics.py",
    "test_memory_book_edition_contract.py", "test_memory_book_edition_schema.py",
    "test_memory_book_edition_provenance.py", "test_memory_book_editions.py",
    "test_memory_book_edition_deletions.py", "test_memory_book_edition_erasure.py",
    "test_memory_book_edition_http.py", "test_memory_book_edition_migration.py",
    "test_memory_book_edition_sources.py", "test_memory_book_edition_sources_http.py",
    "test_orm_migrations.py", "test_memory_groups_qualification.py",
    "test_apply_memory_group_schema.py", "test_memory_group_workers_qualification.py", "test_runtime_adapter.py", "test_windows_tts.py",
    "test_memory_worker_launcher.py",
    "test_memory_book_editorial_contract.py", "test_memory_book_editorial_schema.py", "test_memory_book_editorial_deletions.py", "test_memory_book_editorial_erasure.py",
    "test_memory_story_auto_refinement.py", "test_story_refinement_context.py", "test_memory_refinement_editorial.py", "test_memory_auto_refinement_app.py", "test_memory_jobs.py", "test_memory_narrative.py", "test_selected_story_narrative.py", "test_selected_story_snapshot.py", "test_selected_story_operations.py", "test_selected_story_operation_auth.py", "test_selected_story_lifecycle.py", "test_selected_story_transport.py", "test_selected_story_ui_capabilities.py", "test_selected_story_local.py", "test_selected_story_local_lifecycle.py", "test_selected_story_native.py", "test_selected_story_native_processes.py", "test_qualify_selected_story.py", "test_selected_story_gguf_worker.py", "test_selected_story_grammar.py", "test_selected_story_process.py", "test_selected_story_process_lifecycle.py", "test_selected_story_exchange_root.py", "test_selected_story_windows_factory.py", "test_selected_story_runtime_binding.py", "test_selected_story_runtime_process.py", "test_story_workspace.py", "test_story_outline.py", "test_shared_memory_evidence.py", "test_chapter_source_policy.py", "test_story_related_media.py", "test_visual_candidates.py", "test_visual_vector_artifacts.py", "test_visual_vector_loader.py", "test_memory_grouping.py", "test_memory_groups.py", "test_memory_group_routes.py", "test_story_titles.py", "test_story_title_routes.py", "test_memory_processing.py",
    "test_memory_editorial_context.py", "test_memory_book_planning.py",
    "test_story_cloud_proofreading.py", "test_story_cloud_transport.py",
    "test_assistant_http.py", "test_assistant_conversational_search.py", "test_assistant_joint_search.py", "test_assistant_memory_discovery.py", "test_assistant_memory_intent.py", "test_assistant_memory_followup.py", "test_assistant_memory_reading_speech.py", "test_assistant_memory_segment_speech.py", "test_assistant_saved_memory_tool.py", "test_assistant_saved_memory_http.py", "test_assistant_saved_memory_reader.py", "test_assistant_workspace_http.py", "test_assistant_workspace_turn_http.py",
    "test_assistant_workspace_reply_speech.py", "test_assistant_result_pages.py", "test_assistant_current_result.py", "test_assistant_memory_actions.py", "test_qualify_private_assistant.py",
    "test_assistant_journal.py", "test_assistant_asr_errors.py", "test_assistant_asset_number.py",
    "test_assistant_playback_receipts.py", "test_assistant_result_overview.py", "test_assistant_workspace_store.py", "test_assistant_workspace_turn_store.py",
    "test_prepare_assistant_workspace.py", "test_memory_transport.py",
    "test_approved_face_queue.py", "test_approved_worker_package.py",
    "test_approved_worker_failure_reports.py",
    "test_image_worker_claims.py", "test_visual_vector_publication.py", "test_visual_vector_cleanup.py",
    "test_visual_vector_erasure.py", "test_visual_vector_identity_cache.py",
    "test_visual_vector_erasure_catalog.py", "test_vector_erasure_qualification.py",
    "test_image_embedding_receipts.py", "test_image_preprocessing_receipts.py",
    "test_visual_vector_worker.py", "test_immutable_image_worker.py",
    "test_approved_workers_c2_compatibility.py", "test_approved_workers_d1_compatibility.py", "test_approved_workers_e7_compatibility.py", "test_approved_workers_f2_compatibility.py",
    "test_initialize_original_deletions.py",
    "test_staging_config.py", "test_staging_launcher.py", "test_staging_package.py",
    "test_database_preparation.py", "test_fullsize_preparation.py",
    "test_bad_video_recovery.py", "test_protected_prepared_video.py", "test_prepared_gallery.py",
    "test_uploaded_video_tasks.py", "test_video_moments.py",
    "test_editorial_rehearsal_database_guard.py",
)
# The approved worker must refuse execution in a process that has loaded
# app.main or any inference provider. Exercise it in its own clean interpreter.
PHOTO_WORKER_TESTS = ("test_approved_cpu_worker.py", "test_family_thumbnail_batch.py")
MEMORY_TESTS = (
    "test_host_inference_admission.py", "test_windows_story_capacity.py",
    "test_private_storage.py", "test_oral_history_intake.py", "test_oral_history_transport.py", "test_oral_history_withdrawal.py", "test_qualify_oral_history.py", "test_memory_contributions.py", "test_memory_contribution_refs.py", "test_memory_contribution_candidates.py",
    "test_memory_books.py", "test_memory_book_editorial_service.py", "test_memory_book_editorial_http.py",
    "test_family_note_identity.py", "test_family_note_identity_migration.py",
    "test_family_note_deletions.py", "test_family_note_deletion_boundaries.py",
    "test_family_note_erasure_api.py",
    "test_memory_book_editorial_deletions.py", "test_memory_book_editorial_erasure.py",
    "test_memory_book_edition_contract.py", "test_memory_book_edition_schema.py",
    "test_memory_book_edition_provenance.py", "test_memory_book_editions.py",
    "test_memory_book_edition_deletions.py", "test_memory_book_edition_erasure.py",
    "test_memory_book_edition_http.py", "test_memory_book_edition_migration.py",
    "test_memory_book_edition_sources.py", "test_memory_book_edition_sources_http.py",
    "test_memory_editorial_context.py", "test_memory_book_planning.py",
    "test_memory_story_auto_refinement.py", "test_story_refinement_context.py", "test_memory_refinement_editorial.py", "test_memory_auto_refinement_app.py", "test_memory_jobs.py", "test_shared_memory_evidence.py", "test_chapter_source_policy.py", "test_memory_narrative.py", "test_selected_story_narrative.py", "test_selected_story_snapshot.py", "test_selected_story_operations.py", "test_selected_story_operation_auth.py", "test_selected_story_lifecycle.py", "test_selected_story_transport.py", "test_selected_story_ui_capabilities.py", "test_selected_story_local.py", "test_selected_story_local_lifecycle.py", "test_selected_story_native.py", "test_selected_story_native_processes.py", "test_qualify_selected_story.py", "test_selected_story_gguf_worker.py", "test_selected_story_grammar.py", "test_selected_story_process.py", "test_selected_story_process_lifecycle.py", "test_selected_story_exchange_root.py", "test_selected_story_windows_factory.py", "test_selected_story_runtime_binding.py", "test_selected_story_runtime_process.py", "test_memory_processing.py", "test_memory_transport.py",
)
WINDOWS_CPU_TESTS = (
    "test_inference_admission.py", "test_host_inference_admission.py", "test_windows_story_capacity.py",
    "test_selected_story_operations.py", "test_selected_story_operation_auth.py", "test_selected_story_lifecycle.py", "test_selected_story_transport.py", "test_selected_story_ui_capabilities.py", "test_selected_story_local.py", "test_selected_story_local_lifecycle.py", "test_selected_story_native.py", "test_selected_story_native_processes.py", "test_qualify_selected_story.py", "test_selected_story_gguf_worker.py", "test_selected_story_grammar.py", "test_selected_story_process.py", "test_selected_story_process_lifecycle.py", "test_selected_story_exchange_root.py", "test_selected_story_windows_factory.py", "test_selected_story_runtime_binding.py", "test_selected_story_runtime_process.py",
    "test_approved_workers_f2_compatibility.py",
    "test_photo_stack_index.py", "test_photo_stack_rust.py", "test_library_photo_stacks.py", "test_library_photo_stacks_qualification.py", "test_photo_stack_worker_host.py", "test_apply_library_photo_stack_schema.py",
    "test_upload_socketpair_guard.py", "test_resumable_upload.py",
    "test_database_preparation.py", "test_fullsize_preparation.py",
    "test_runtime_adapter.py", "test_staging_package.py",
    "test_approved_worker_package.py", "test_memory_groups_qualification.py",
    "test_apply_memory_group_schema.py", "test_memory_group_workers_qualification.py",
)
ANDROID_TASKS = (
    ":core:test", ":protocol:test", ":live-core:test", ":home-core:test",
    ":playback-core:test", ":story-fixture-core:test",
    ":connected:testDebugUnitTest", ":tv:testDebugUnitTest",
    ":connected:lintDebug", ":tv:lintDebug", ":connected:assembleDebug", ":tv:assembleDebug",
)
WEB_TESTS = (
    "server/tests/security/test_local_agent_browser.cjs",
    "server/tests/security/test_story_draft_preparation_browser.cjs",
    "server/tests/security/test_people_review_browser.cjs",
    "server/tests/ui/voice-session-control.test.mjs",
    "server/tests/ui/voice-turn-timing.test.mjs",
    "server/tests/ui/assistant-private-workspace.test.mjs",
    "server/tests/ui/assistant-scene-workspace.test.mjs",
    "server/tests/security/test_assistant_scene_browser.cjs",
    "server/tests/security/test_assistant_private_workspace_v3.cjs",
    "server/tests/security/test_private_assistant_agent.cjs",
    "server/tests/security/test_assistant_intent_browser.cjs",
    "server/tests/security/test_assistant_workspace_browser.cjs",
    "server/tests/security/test_assistant_design_browser.cjs",
    "server/tests/security/test_assistant_search_browser.cjs",
    "server/tests/security/test_assistant_story_selection.cjs",
    "server/tests/security/test_assistant_story_selection_browser.cjs",
    "server/tests/security/test_assistant_saved_memory_browser.cjs",
    "server/tests/security/test_annotation_web_wav.cjs",
    "server/tests/security/test_assistant_pending_recovery_browser.cjs",
    "server/tests/security/test_assistant_turn_trail_browser.cjs",
    "server/tests/security/test_assistant_locale_resume_browser.cjs",
    "server/tests/security/test_assistant_transcript_browser.cjs",
    "server/tests/security/test_assistant_capture_scope_browser.cjs",
    "server/tests/security/test_assistant_voice_session_browser.cjs",
    "server/tests/security/test_memory_book_editorial_browser.cjs",
    "server/tests/security/test_memory_book_editorial_reader_browser.cjs",
    "server/tests/security/test_memory_book_edition_browser.cjs",
    "server/tests/security/test_memory_book_edition_shelf_browser.cjs",
    "server/tests/security/test_memory_book_edition_sources_browser.cjs",
    "server/tests/security/test_memory_community_browser.cjs",
    "server/tests/security/test_memory_narrative_recovery_browser.cjs",
    "server/tests/security/test_story_proposal_wording_browser.cjs",
    "server/tests/security/test_memoir_review_page_browser.cjs",
    "server/tests/security/test_memory_conversation_navigation_browser.cjs",
    "server/tests/security/test_story_titles_browser.cjs",
    "server/tests/security/test_story_related_media_browser.cjs",
    "server/tests/security/test_memory_groups_dom.cjs",
    "server/tests/security/test_memory_groups_browser.cjs",
    "server/tests/security/test_story_reader_frames_browser.cjs",
    "server/tests/security/test_upload_history_browser.cjs",
    "server/tests/security/test_family_invitation_browser.cjs",
    "server/tests/security/test_upload_preparation_browser.cjs",
    "server/tests/security/test_upload_resume_browser.cjs",
    "server/tests/security/test_iphone_batch_browser.cjs",
    "server/tests/security/test_upload_review_browser.cjs",
    "server/tests/security/test_video_upload_review_browser.cjs",
    "server/tests/security/test_web_browser.cjs",
    "server/tests/security/test_photo_stacks_browser.cjs",
    "server/tests/security/test_library_photo_stacks_browser.cjs",
    "server/tests/security/test_story_workspace_browser.cjs",
    "server/tests/security/test_story_first_guide_browser.cjs",
    "server/tests/security/test_story_draft_store.cjs",
    "server/tests/security/test_story_draft_resume_browser.cjs",
)


def run(args, cwd=ROOT, env=None):
    if _lean_run is not None:
        _lean_run(args, cwd, env)
        return
    subprocess.run(args, cwd=cwd, env=env, check=True)


def cpu_environment():
    """Give generated CPU checks platform basics, not live provider settings."""
    allowed = {
        "PATH", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT",
        "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
        "USER", "USERNAME", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
    }
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    env.update(PHOTOHOUSE_NO_DOTENV="1", PYTEST_DISABLE_PLUGIN_AUTOLOAD="1",
               PYTHONNOUSERSITE="1", PYTHONDONTWRITEBYTECODE="1")
    return env


WEB_TOOLCHAIN = ("PLAYWRIGHT_MODULE", "PLAYWRIGHT_MODULE_PATH", "PLAYWRIGHT_BROWSERS_PATH",
                 "PH_BROWSER_PYTHON", "PH_BROWSER_EXECUTABLE", "PH_BROWSER_ARTIFACTS", "NODE_PATH")


def api_tests(names, include_runtime_paths=False, *, isolated=False):
    paths = [ROOT / "server" / "tests" / "security" / name for name in names]
    if include_runtime_paths:
        paths.append(ROOT / "server" / "backend" / "tests" / "test_runtime_paths.py")
    if any(not path.is_file() for path in paths):
        raise SystemExit("The supported source export is incomplete")
    interpreter = [sys.executable, "-I", "-B"] if isolated else [sys.executable]
    run([*interpreter, "-m", "pytest", "--noconftest", "-c", str(ROOT / "config" / "pytest.ini"),
        "-q", *map(str, paths)], cwd=ROOT / "server", env=cpu_environment())


def api():
    api_tests(API_TESTS, include_runtime_paths=True)
    api_tests(PHOTO_WORKER_TESTS, isolated=True)
    run([sys.executable, "examples/generated-demo/check_demo.py"], env=cpu_environment())


def windows_cpu():
    """Generated database/runtime/package contracts, without installed services."""
    api_tests(WINDOWS_CPU_TESTS)


def memory():
    api_tests(MEMORY_TESTS)


def android_command(project, platform):
    """Build the platform wrapper command without starting Gradle."""
    if platform == "win32":
        wrapper = "gradlew.bat"
        command = ["cmd.exe", "/d", "/c", wrapper]
    else:
        wrapper = "gradlew"
        command = ["sh", wrapper]
    if not (project / wrapper).is_file():
        raise SystemExit(f"The Android source export is missing {wrapper}")
    return [*command, "--no-daemon", "--console=plain", *ANDROID_TASKS]


def android():
    project = ROOT / "clients" / "android" / "android"
    # No origin, device, release signer or deployment settings are supplied.
    command = android_command(project, sys.platform)
    if sys.platform == "win32" and check_windows_storage.enabled():
        with check_windows_storage.android_environment(project) as env:
            run(command, cwd=project, env=env)
    else:
        run(command, cwd=project)


def web():
    paths = [ROOT / relative for relative in WEB_TESTS]
    missing = [relative for relative, path in zip(WEB_TESTS, paths) if not path.is_file()]
    if missing:
        raise SystemExit("Web profile unavailable; missing generated-data suite(s): " + ", ".join(missing))

    node = shutil.which("node")
    if not node:
        raise SystemExit("Web profile requires an existing Node.js executable; no install attempted")

    # Browser bridges use the same generated CPU boundary. Preserve only the
    # caller's explicit existing toolchain and artifact locations, not provider,
    # database, Python plugin or Node preload settings from an operator shell.
    env = cpu_environment()
    for key in WEB_TOOLCHAIN:
        if key in os.environ:
            env[key] = os.environ[key]
    module = env.get("PLAYWRIGHT_MODULE")
    module_path = env.get("PLAYWRIGHT_MODULE_PATH")
    if module and module_path and module != module_path:
        raise SystemExit("Web profile refused conflicting PLAYWRIGHT_MODULE and PLAYWRIGHT_MODULE_PATH")
    module = module or module_path
    if module:
        # The generated suites share both conventions; pass the caller's
        # existing module choice to each without installing or resolving one.
        env["PLAYWRIGHT_MODULE"] = module
        env["PLAYWRIGHT_MODULE_PATH"] = module
    env["PH_BROWSER_PYTHON"] = env.get("PH_BROWSER_PYTHON") or sys.executable

    for path in paths:
        suite_env = env.copy()
        if path.name == "test_web_browser.cjs":
            # Exercise both roles through the owner share sheet and sign-up.
            suite_env.update(PH_BROWSER_INVITE_LINK="1")
        if path.name == "test_assistant_scene_browser.cjs":
            # One generated scene journey includes continuation pages and
            # partial coverage; avoid silently checking only its first page.
            suite_env.update(PH_SCENE_PAGES="1", PH_SCENE_COVERAGE="1")
        if env.get("PH_BROWSER_ARTIFACTS"):
            # Suites use common result filenames. Give each its own directory
            # so a later journey cannot replace an earlier acceptance record.
            suite_env["PH_BROWSER_ARTIFACTS"] = str(
                Path(env["PH_BROWSER_ARTIFACTS"]) / path.stem
            )
        run([node, str(path)], env=suite_env)


def dispatch(profile):
    if profile == "all":
        dispatch("api")
        android()
        return
    if profile == "android":
        android()
        return
    if check_windows_storage.enabled():
        env = cpu_environment()
        if profile == "web":
            env.update({key: os.environ[key] for key in WEB_TOOLCHAIN
                        if key in os.environ and key != "PH_BROWSER_ARTIFACTS"})
        check_windows_storage.run_profile(profile, env)
        return
    generated_profile(profile)()


def generated_profile(profile):
    return {"api": api, "memory": memory, "windows-cpu": windows_cpu, "web": web}[profile]


def _exit_code(error):
    if isinstance(error, subprocess.CalledProcessError):
        return int(error.returncode)
    if isinstance(error, KeyboardInterrupt):
        return 130
    if isinstance(error, SystemExit):
        return error.code if type(error.code) is int else (0 if error.code is None else 1)
    return 1


def _with_receipt(profile, output):
    guarded_receipt = profile != "android" and check_windows_storage.enabled()
    try:
        parent_identity = check_windows_storage.require_d_receipt(output) if guarded_receipt else None
        destination = check_receipt.preflight_destination(output, ROOT)
    except check_receipt.ReceiptError as error:
        print(f"check receipt refused: {error}", file=sys.stderr)
        return 2
    profiles = check_receipt.expanded_profiles(profile)
    started = check_receipt.utc_now()
    start_identity = check_receipt.source_identity(ROOT, profiles, destination)
    failure = None
    try:
        dispatch(profile)
    except BaseException as error:
        failure = error
        if isinstance(error, SystemExit) and isinstance(error.code, str):
            print(error.code, file=sys.stderr)
    end_identity = check_receipt.source_identity(ROOT, profiles, destination)
    receipt = check_receipt.make_receipt(profile, profiles, started, check_receipt.utc_now(),
                                         start_identity, end_identity,
                                         _exit_code(failure) if failure is not None else 0)
    try:
        if guarded_receipt:
            check_windows_storage.require_d_receipt(destination, parent_identity)
        check_receipt.write_receipt(destination, receipt)
    except check_receipt.ReceiptError as error:
        print(f"check receipt write failed: {error}", file=sys.stderr)
        if isinstance(failure, (subprocess.CalledProcessError, SystemExit, KeyboardInterrupt)):
            return _exit_code(failure)
        if failure is not None:
            raise failure
        return 2
    if failure is not None and not isinstance(failure, (subprocess.CalledProcessError, SystemExit, KeyboardInterrupt)):
        raise failure
    return _exit_code(failure) if failure is not None else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=("api", "memory", "windows-cpu", "android", "web", "all"))
    parser.add_argument("--receipt", type=Path,
                        help="write a private local check-invocation receipt to a new JSON file")
    args = parser.parse_args(argv)
    if args.receipt is not None:
        return _with_receipt(args.profile, args.receipt)
    dispatch(args.profile)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
