"""Explicit pinned CPU worker for story packets and local agent decisions.

No tool execution, networking, service, installation or backend loading on
import. The unchanged native owner supplies the private file exchange and Job.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys
import json
import ctypes

sys.dont_write_bytecode = True
SERVER = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(SERVER / 'backend'), str(SERVER / 'scripts')]

import selected_story_gguf_worker as story
_STORY_RUN = story.run
_STORY_FAILURE_RECORD = story._failure_record
from app.access.agent_decision import (
    RECALL_PROFILE, generation, recall_generation, story_order_generation,
    normalize_recall_completion, validate_decision, validate_state, validate_story_order_decision,
)
from app.access.memory_narrative import (
    _generation_payload, _validate_bundle,
    grounded_editorial_bundle, validate_grounded_narrative,
    validate_generated_narrative,
)


SAVED_STORY_FAILURE_EXIT_CODES = {
    'request': 80,
    'model_pin': 81,
    'backend_load': 82,
    'generation': 83,
    'output_validation': 84,
    'unchanged_narration': 85,
    'model_close': 86,
    'tokenize': 87,
    'context': 88,
    'grammar': 89,
    'completion': 90,
    'narrative': 91,
    'source_recheck': 92,
    'response_write': 93,
    'backend_memory': 94,
    'backend_architecture': 95,
    'backend_dependency': 96,
}


class SavedStoryWorkerFailure(story.WorkerUnavailable):
    """Closed, content-free saved-story failure passed through the worker CLI."""

    def __init__(self, phase):
        self.phase = phase if type(phase) is str and phase in SAVED_STORY_FAILURE_EXIT_CODES else 'request'
        RuntimeError.__init__(self, 'Saved-story worker unavailable')


def _failure_record(error):
    if type(error) is not SavedStoryWorkerFailure:
        return _STORY_FAILURE_RECORD(error)
    record = {'status': 'failed', 'category': 'worker_unavailable', 'phase': error.phase}
    return SAVED_STORY_FAILURE_EXIT_CODES[error.phase], json.dumps(record, separators=(',', ':'))


_MEMORY_LOG_PATTERNS = (
    b'failed to allocate', b'out of memory', b'not enough memory',
    b'cannot allocate memory', b'bad_alloc', b'bad allocation',
)
_ARCHITECTURE_LOG_PATTERNS = (
    b'unknown model architecture', b'unsupported model architecture',
    b'unknown model arch', b'unsupported model arch',
    b'unknown architecture', b'unsupported architecture',
)
_ORPHANED_LOG_CALLBACK = None


class _RejectDuplicateAgentOption(argparse.Action):
    """Keep each household-only role binding single-valued on the CLI."""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            parser.error('duplicate agent model option')
        setattr(namespace, self.dest, values)


class _NativeLogCapture:
    """Temporarily classify bounded llama.cpp ERROR messages without retaining text."""

    def __init__(self, native, callback, previous_callback, previous_userdata, flags):
        self.native = native
        self.callback = callback
        self.previous_callback = previous_callback
        self.previous_userdata = previous_userdata
        self.flags = flags
        self.restored = False

    def restore(self):
        if self.restored:
            return
        self.restored = True
        try:
            self.native.llama_log_set(self.previous_callback, self.previous_userdata)
        except Exception:
            # A logging API failure must not replace the model constructor result.
            global _ORPHANED_LOG_CALLBACK
            _ORPHANED_LOG_CALLBACK = (self.native, self.callback)


def _install_native_log_capture():
    """Return a temporary callback capture, or None if optional logging setup fails."""
    flags = {'memory': False, 'architecture': False}
    native = None
    previous_callback = None
    previous_userdata = None
    callback = None
    previous_read = False

    def on_log(level, message, _userdata):
        try:
            if level != 3:
                return
            if type(message) is bytes:
                bounded = message[:8192]
            elif type(message) is str:
                bounded = message.encode('utf-8', errors='ignore')[:8192]
            else:
                return
            lowered = bounded.lower()
            if any(pattern in lowered for pattern in _MEMORY_LOG_PATTERNS):
                flags['memory'] = True
            if any(pattern in lowered for pattern in _ARCHITECTURE_LOG_PATTERNS):
                flags['architecture'] = True
        except BaseException:
            # Never let Python callback failures escape into llama.cpp.
            return

    try:
        import llama_cpp.llama_cpp as native
        callback_type = native.llama_log_callback
        previous_callback = callback_type()
        previous_userdata = ctypes.c_void_p()
        native.llama_log_get(ctypes.byref(previous_callback), ctypes.byref(previous_userdata))
        previous_read = True
        callback = callback_type(on_log)
        native.llama_log_set(callback, ctypes.c_void_p())
        return _NativeLogCapture(native, callback, previous_callback, previous_userdata, flags)
    except Exception:
        if previous_read and native is not None:
            try:
                native.llama_log_set(previous_callback, previous_userdata)
            except Exception:
                if callback is not None:
                    global _ORPHANED_LOG_CALLBACK
                    _ORPHANED_LOG_CALLBACK = (native, callback)
        return None


def _default_backend_factory(settings):
    """Call the unchanged engine constructor, with temporary closed log classification."""
    capture = _install_native_log_capture()
    flags = capture.flags if capture is not None else {'memory': False, 'architecture': False}
    try:
        return story._LlamaEngine(settings)
    except MemoryError:
        raise SavedStoryWorkerFailure('backend_memory') from None
    except ImportError:
        raise SavedStoryWorkerFailure('backend_dependency') from None
    except Exception:
        if flags['memory']:
            raise SavedStoryWorkerFailure('backend_memory') from None
        if flags['architecture']:
            raise SavedStoryWorkerFailure('backend_architecture') from None
        raise
    finally:
        if capture is not None:
            capture.restore()


def _backend_factory(backend_factory):
    return backend_factory if backend_factory is not None else _default_backend_factory


def _saved_story_narrative(settings, environment, request, response, operation,
                           raw, value, backend_factory):
    phase = 'request'
    try:
        if (type(value) is not dict or
                set(value) != {'version', 'kind', 'operation_id', 'bundle'} or
                type(value.get('version')) is not int or value['version'] != 1 or
                value.get('kind') != 'saved_story_narrative_v1' or
                value.get('operation_id') != operation):
            story._refuse(phase)
        bundle = _validate_bundle(value['bundle'])
        if (bundle['version'] not in {1, 4} or bundle['target']['type'] != 'story' or
                bundle['target']['id'] == operation):
            story._refuse(phase)
        expected = (_generation_payload(bundle, 'narrative', settings.model)
                    if bundle['version'] != 4 else None)
        phase = 'model_pin'
        model_path, model_identity = story._model_pin(settings)
        phase = 'backend_load'
        engine = backend_factory(settings)
        try:
            phase = 'generation'
            grounded = grounded_editorial_bundle(bundle) if bundle['version'] == 4 else bundle
            if bundle['version'] == 4:
                expected = _generation_payload(grounded, 'narrative', settings.model)
            output = engine.complete(expected, settings)
            phase = 'output_validation'
            if type(output) is not str or len(output.encode('utf-8')) > story.MAX_OUTPUT_BYTES:
                story._refuse(phase)
            decoded = story._strict_loads(output.encode('utf-8'))
            phase = 'narrative'
            try:
                result = (validate_grounded_narrative(decoded, bundle, grounded)
                          if bundle['version'] == 4 else validate_generated_narrative(decoded, bundle))
            except ValueError as error:
                if str(error) == 'story refinement returned unchanged narration':
                    raise SavedStoryWorkerFailure('unchanged_narration') from None
                raise
            phase = 'output_validation'
            payload = story._json_bytes({'version': 1, 'operation_id': operation,
                'model': settings.model, 'result': result}, 'response', story.MAX_PROVIDER_BYTES)
        except SavedStoryWorkerFailure:
            raise
        except story.WorkerUnavailable as error:
            failed_phase = getattr(error, 'phase', None)
            if type(failed_phase) is not str or failed_phase not in SAVED_STORY_FAILURE_EXIT_CODES:
                failed_phase = phase
            raise SavedStoryWorkerFailure(failed_phase) from None
        except Exception:
            raise SavedStoryWorkerFailure(phase) from None
        finally:
            phase = 'model_close'
            try:
                engine.close()
            except Exception:
                raise SavedStoryWorkerFailure('model_close') from None
        phase = 'source_recheck'
        if (story._local_file(settings.model_file) != model_path
                or story.stable_stat_identity(story._direct(model_path, False)) != model_identity
                or story._exchange(environment) != (request, response, operation)
                or story._private_read(request) != raw):
            story._refuse(phase)
        phase = 'response_write'
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
        with os.fdopen(os.open(response, flags, 0o600), 'wb') as stream:
            story.require_private_file(response)
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        return 0
    except SavedStoryWorkerFailure:
        raise
    except story.WorkerUnavailable as error:
        failed_phase = getattr(error, 'phase', None)
        if type(failed_phase) is not str or failed_phase not in SAVED_STORY_FAILURE_EXIT_CODES:
            failed_phase = phase
        raise SavedStoryWorkerFailure(failed_phase) from None
    except Exception:
        raise SavedStoryWorkerFailure(phase) from None


def run(settings, *, agent_settings=None, enabled=False, environment=None, backend_factory=None):
    if (enabled is not True or type(settings) is not story.WorkerSettings
            or (agent_settings is not None and type(agent_settings) is not story.WorkerSettings)):
        story._refuse()
    if agent_settings is not None and (
            settings.context_tokens != 8192 or settings.threads != 2
            or settings.gpu_layers != 0 or settings.gpu_device is not None
            or agent_settings.context_tokens != settings.context_tokens
            or agent_settings.threads != settings.threads
            or agent_settings.gpu_layers != settings.gpu_layers
            or agent_settings.gpu_device != settings.gpu_device
            or agent_settings.model == settings.model
            or agent_settings.model_sha256 == settings.model_sha256):
        story._refuse()
    factory = _backend_factory(backend_factory)
    environment = dict(os.environ if environment is None else environment)
    request, response, operation = story._exchange(environment)
    raw = story._private_read(request)
    value = story._strict_loads(raw)
    if type(value) is dict and 'kind' not in value:
        # Existing story request/response and validators remain byte-compatible.
        return _STORY_RUN(settings, enabled=True, environment=environment,
                         backend_factory=factory)
    if type(value) is dict and value.get('kind') == 'saved_story_narrative_v1':
        return _saved_story_narrative(settings, environment, request, response,
                                      operation, raw, value, factory)
    phase = 'request'
    try:
        if (type(value) is not dict or type(value.get('version')) is not int
                or value['version'] != 1 or value.get('operation_id') != operation):
            story._refuse(phase)
        kind = value.get('kind')
        if kind in ('agent_story_order_v1', RECALL_PROFILE):
            if (set(value) != {'version', 'kind', 'operation_id', 'text'}
                    or agent_settings is None):
                story._refuse(phase)
            settings = agent_settings
            prepare = story_order_generation if kind == 'agent_story_order_v1' else recall_generation
            expected = prepare(value['text'], settings.model)
        else:
            if (set(value) != {'version', 'kind', 'operation_id', 'state'}
                    or kind != 'agent_decision_v1'
                    or type(value['state']) is not dict or set(value['state']) != {'turn', 'observations'}):
                story._refuse(phase)
            state = validate_state(value['state']['turn'], value['state']['observations'])
            settings = agent_settings if agent_settings is not None else settings
            expected = generation(state, settings.model)
        phase = 'model_pin'
        model_path, model_identity = story._model_pin(settings)
        phase = 'backend_load'
        engine = factory(settings)
        try:
            phase = 'generation'
            output = engine.complete(expected, settings)
            if type(output) is not str or len(output.encode('utf-8')) > 4096:
                story._refuse(phase)
            decoded = story._strict_loads(output.encode('utf-8'))
            if kind == 'agent_story_order_v1':
                result = {'order': validate_story_order_decision(decoded)}
            elif kind == RECALL_PROFILE:
                result = normalize_recall_completion(decoded)
            else:
                result = validate_decision(decoded, state)
            payload = story._json_bytes({'version': 1, 'operation_id': operation,
                'model': settings.model, 'result': result}, 'agent response', 8192)
        finally:
            try:
                engine.close()
            except Exception:
                raise story.WorkerUnavailable('model_close') from None
        phase = 'source_recheck'
        if (story._local_file(settings.model_file) != model_path
                or story.stable_stat_identity(story._direct(model_path, False)) != model_identity
                or story._exchange(environment) != (request, response, operation)
                or story._private_read(request) != raw):
            story._refuse(phase)
        phase = 'response_write'
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
        with os.fdopen(os.open(response, flags, 0o600), 'wb') as stream:
            story.require_private_file(response)
            stream.write(payload); stream.flush(); os.fsync(stream.fileno())
        return 0
    except story.WorkerUnavailable:
        raise
    except Exception:
        raise story.WorkerUnavailable(phase) from None


def main(argv=None):
    # Reuse the exact approved parser/settings construction. The optional agent
    # role is all-or-none and is never derived from packet contents.
    parser = story.build_argument_parser()
    parser.add_argument('--agent-model-file', default=None,
                        action=_RejectDuplicateAgentOption)
    parser.add_argument('--agent-model-sha256', default=None,
                        action=_RejectDuplicateAgentOption)
    parser.add_argument('--agent-model-label', default=None,
                        action=_RejectDuplicateAgentOption)
    args = parser.parse_args(argv)
    if not args.execute:
        story._refuse()
    settings = story.worker_settings_from_args(args)
    agent_values = (args.agent_model_file, args.agent_model_sha256, args.agent_model_label)
    if all(value is None for value in agent_values):
        agent_settings = None
    elif any(value is None for value in agent_values):
        story._refuse()
    else:
        try:
            agent_settings = story.WorkerSettings(
                args.agent_model_file, args.agent_model_sha256, args.agent_model_label,
                settings.context_tokens, settings.threads, settings.gpu_layers,
                settings.gpu_device)
        except story.WorkerUnavailable:
            raise
    return run(settings, agent_settings=agent_settings, enabled=True)


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        code, record = _failure_record(error)
        print(record, file=sys.stderr)
        raise SystemExit(code) from None
