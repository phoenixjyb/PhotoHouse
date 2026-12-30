"""Offline CPU experiment for Jude topic retrieval. No listener or implicit activation.

Open one pair per evaluation, outside the application event loop. The host
supplies two dedicated private model paths and closes the context after all
lookups settle. This does not change the Windows household service recipe.
"""
from concurrent.futures import ThreadPoolExecutor
import threading

import household_gguf_worker as worker

from app.access.agent_decision import normalize_recall_completion, recall_generation
from app.access.assistant_thread_memory import DIMENSION, LocalQuestionMemory


AGENT = 'qwen2.5-1.5b-instruct-q4-k-m-trial'
AGENT_SHA256 = '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e'
EMBEDDING_SHA256 = '06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439'


class LocalQuestionModels:
    """One model owner, one serialized native lane, no downloads or persistent index."""

    def __init__(self, *, agent_file, embedding_file):
        self._agent = worker.story.WorkerSettings(str(agent_file), AGENT_SHA256, AGENT)
        self._embedding = worker.story.WorkerSettings(
            str(embedding_file), EMBEDDING_SHA256, 'qwen3-embedding-0.6b-q8')
        self._executor = self._generator = self._encoder = None
        self._prefix = ()
        self._lock = threading.Lock()
        self._abort_hook = self._cancelled = None
        self._interrupted = False
        self.memory = LocalQuestionMemory(self.encode, cancellable=True)

    def _stop_embedding(self, _):
        # Called by native code during CPU decode. Retain a stop even if
        # the engine returns normally. No Python exception may escape here.
        try:
            if not self._interrupted and self._cancelled is not None:
                self._interrupted = bool(self._cancelled())
        except BaseException:
            self._interrupted = True
        return self._interrupted

    def _open(self):
        import llama_cpp
        if llama_cpp.__version__ != '0.3.36':
            raise RuntimeError('Unqualified local inference binding')
        pins = [worker.story._model_pin(settings) for settings in (self._agent, self._embedding)]
        self._encoder = llama_cpp.Llama(
            model_path=self._embedding.model_file, n_ctx=2048, n_batch=2048, n_ubatch=2048,
            embedding=True, pooling_type=llama_cpp.LLAMA_POOLING_TYPE_LAST,
            n_threads=2, n_threads_batch=2, n_gpu_layers=0, offload_kqv=False, op_offload=False,
            split_mode=llama_cpp.LLAMA_SPLIT_MODE_NONE, use_mmap=False, verbose=False)
        if (self._encoder.n_embd() != DIMENSION or
                self._encoder.tokenize(b'example', special=False)[-1] != self._encoder.token_eos()):
            raise RuntimeError('Invalid embedding profile')
        # The C context borrows the function pointer until close. The
        # callback is fixed, but holds a request only during its own batch.
        from llama_cpp import llama_cpp as api
        self._abort_hook = api.ggml_abort_callback(self._stop_embedding)
        api.llama_set_abort_callback(self._encoder._ctx.ctx, self._abort_hook, None)
        self._generator = worker._default_backend_factory(self._agent)
        # Derive the reusable framing from two fixed, unrelated inputs.
        # No part of a private topic can influence this prefix or its length.
        left, right = (self._generator._chat_prompt_tokens(
            recall_generation(sample, AGENT)['prompt'])[0] for sample in ('a', '山'))
        end = next(i for i, pair in enumerate(zip(left, right)) if pair[0] != pair[1])
        self._prefix = tuple(left[:end])
        for path, identity in pins:
            if (worker.story._local_file(str(path)) != path or
                    worker.story.stable_stat_identity(worker.story._direct(path, False)) != identity):
                raise RuntimeError('Local model changed during initialization')

    def _close(self):
        try:
            if self._generator is not None:
                self._generator.close()
        finally:
            self._generator = None
            self._prefix = ()
            encoder, self._encoder = self._encoder, None
            if encoder is not None:
                encoder.close()
            self._abort_hook = None

    def __enter__(self):
        if not self._lock.acquire(blocking=False):
            raise RuntimeError('Model pair busy')
        try:
            if self._executor is not None:
                raise RuntimeError('Model pair already active')
            pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='jude-local')
            try:
                pool.submit(self._open).result()
            except BaseException:
                try:
                    pool.submit(self._close).result()
                finally:
                    pool.shutdown(wait=True)
                raise
            self._executor = pool
        finally:
            self._lock.release()
        return self

    def __exit__(self, *args):
        # A second open must not replace the native handles being closed or
        # inherit vectors from the previous session. _run never waits on
        # this lock, so a concurrent rank can unwind before memory.clear().
        with self._lock:
            pool, self._executor = self._executor, None
            try:
                if pool is not None:
                    pool.submit(self._close).result()
            finally:
                if pool is not None:
                    pool.shutdown(wait=True)
                self.memory.clear()

    def _run(self, function, value):
        if not self._lock.acquire(blocking=False):
            raise RuntimeError('Model pair busy')
        try:
            if self._executor is None:
                raise RuntimeError('Model pair not open')
            return self._executor.submit(function, value).result()
        finally:
            self._lock.release()

    def _encode(self, texts):
        from llama_cpp import llama_cpp as api
        try:
            return self._encoder.embed(list(texts), normalize=True, truncate=False)
        finally:
            # A stopped decode can leave the current input batch populated.
            api.llama_synchronize(self._encoder._ctx.ctx)
            self._encoder._batch.reset()
            self._encoder.reset()
            self._encoder._ctx.kv_cache_clear()

    def _encode_request(self, request):
        texts, self._cancelled = request
        try:
            if self._stop_embedding(None):
                raise InterruptedError('Question lookup cancelled')
            try:
                result = self._encode(texts)
            except RuntimeError:
                if self._interrupted:
                    raise InterruptedError('Question lookup cancelled') from None
                raise
            if self._stop_embedding(None):
                raise InterruptedError('Question lookup cancelled')
            return result
        finally:
            self._cancelled = None
            self._interrupted = False

    def encode(self, texts, *, cancelled=None):
        if (type(texts) is not tuple or not 1 <= len(texts) <= 8 or
                (cancelled is not None and not callable(cancelled)) or
                any(type(t) is not str or not t.strip() or len(t.encode()) > 1024 for t in texts)):
            raise ValueError('Invalid embedding batch')
        return self._run(self._encode_request, (texts, cancelled))

    def _discard_topic(self, model):
        # Pinned llama-cpp-python will evaluate the suffix on its next call.
        # Never leave previous user tokens eligible for reuse across requests.
        prefix = self._prefix
        keep = len(prefix)
        if (keep and model.n_tokens >= keep and tuple(model.input_ids[:keep]) == prefix
                and model._ctx.kv_cache_seq_rm(-1, keep, -1)):
            model.input_ids[keep:] = 0
            model.n_tokens = keep
            model._requires_eval = True
        else:
            model.reset()
            model.input_ids[:] = 0
            model._ctx.kv_cache_clear()

    def _expand(self, topic):
        # Keep weights, not a conversational session. The generator receives
        # no history, rankings, candidate identifiers or conversation excerpts.
        model = self._generator.model
        try:
            raw = self._generator.complete(recall_generation(topic, AGENT), self._agent)
            if type(raw) is not str or len(raw.encode()) > 4096:
                raise ValueError('Invalid recall output')
            return normalize_recall_completion(worker.story._strict_loads(raw.encode()))
        finally:
            self._discard_topic(model)

    def expand(self, topic):
        return self._run(self._expand, topic)
