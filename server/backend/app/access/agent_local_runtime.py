"""Explicit local-model PH-A1 runtime; host tools and outcomes remain authoritative."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import hashlib
import time
import uuid

from .agent_decision import (
    validate_decision, validate_recall_decision, validate_recall_text, validate_state,
    validate_story_order, validate_story_order_text,
)
from .assistant_agent import AgentScope, AgentUnavailable
from .selected_story_operations import PreparationScope


@dataclass(repr=False)
class _Run:
    scope: AgentScope
    invalidation: object = None
    calls: list = field(default_factory=list)
    tools: list = field(default_factory=list)
    cleaning: list = field(default_factory=list)
    inference_count: int = 0
    finished: bool = False


class LocalToolAgentRuntime:
    """One bounded model-directed turn; no default provider or automatic retries."""
    def __init__(self, provider, *, enabled=False, story_order_enabled=False,
                 thread_recall_enabled=False, question_memory=None, clock=time.monotonic):
        if (not callable(getattr(provider, 'decide', None)) or
                not callable(getattr(provider, 'stop_and_reconcile', None)) or
                type(enabled) is not bool or type(story_order_enabled) is not bool
                or type(thread_recall_enabled) is not bool or not callable(clock)):
            raise ValueError('Explicit owned agent decision provider required')
        self.provider, self.enabled, self.clock = provider, enabled, clock
        self._story_order_opt_in = story_order_enabled
        self._thread_recall_opt_in = thread_recall_enabled
        if question_memory is not None:
            from .assistant_thread_memory import LocalQuestionMemory
            if type(question_memory) is not LocalQuestionMemory or not self.thread_recall_enabled:
                raise ValueError('Local question memory requires enabled thread recall')
        self.question_memory = question_memory
        self._active = None
        self._last_trace = None

    @property
    def story_order_enabled(self):
        return (self.enabled and self._story_order_opt_in
                and callable(getattr(self.provider, 'suggest_order', None)))

    @property
    def thread_recall_enabled(self):
        return (self.enabled and self._thread_recall_opt_in
                and callable(getattr(self.provider, 'expand_recall', None)))

    @property
    def last_trace(self):
        return None if self._last_trace is None else dict(self._last_trace,
            tools=list(self._last_trace['tools']))

    def bind_scope(self, scope):
        if (not self.enabled or type(scope) is not AgentScope or self._active is not None
                or self.clock() >= scope.deadline_monotonic):
            raise AgentUnavailable()
        self._active = _Run(scope)

    def _check(self, run):
        if (self._active is not run or run.invalidation.is_set()
                or self.clock() >= run.scope.deadline_monotonic):
            raise AgentUnavailable()

    async def _settle(self, task, scope):
        # Coroutine cancellation or model response alone is not native closure.
        try:
            await asyncio.shield(task)
        except BaseException:
            pass
        return await self.provider.stop_and_reconcile(scope) is True

    async def _infer(self, run, infer, value):
        self._check(run)
        scope = PreparationScope(str(uuid.uuid4()), run.scope.deadline_monotonic,
                                 run.invalidation, self.clock)
        task = asyncio.create_task(infer(value, scope))
        run.calls.append((task, scope))
        run.inference_count += 1
        try:
            return await asyncio.shield(task)
        finally:
            cleanup = asyncio.create_task(self._settle(task, scope))
            run.cleaning.append(cleanup)
            if await asyncio.shield(cleanup) is not True:
                raise AgentUnavailable()

    async def suggest_order(self, text, invalidation):
        run = self._active
        if not self.story_order_enabled or run is None or run.invalidation is not None:
            raise AgentUnavailable()
        run.invalidation = invalidation
        direction = validate_story_order_text(text)
        result = validate_story_order(
            await self._infer(run, self.provider.suggest_order, direction))
        self._check(run)
        run.finished = True
        return result

    async def expand_recall(self, text, invalidation):
        run = self._active
        if not self.thread_recall_enabled or run is None or run.invalidation is not None:
            raise AgentUnavailable()
        run.invalidation = invalidation
        topic = validate_recall_text(text)
        result = validate_recall_decision(
            await self._infer(run, self.provider.expand_recall, topic))
        self._check(run)
        run.finished = True
        return result

    async def run(self, turn_input, tool_dispatch, invalidation):
        run = self._active
        if run is None or run.invalidation is not None or not callable(tool_dispatch):
            raise AgentUnavailable()
        run.invalidation = invalidation
        observations = []
        # Match the host's existing default locale when no preference is saved.
        turn_input = dict(turn_input, locale=turn_input.get('locale') or 'en')
        state = validate_state(turn_input, observations)
        for _ in range(5):  # Four domain attempts plus an outcome decision.
            decision = validate_decision(await self._infer(run, self.provider.decide, state), state)
            self._check(run)
            if 'finish' in decision:
                run.finished = True
                return {'outcome_handle': decision['finish']}
            if len(observations) >= 4:
                raise AgentUnavailable()
            name = decision['tool']
            arguments = ({'outcome_handle': decision['outcome_handle']}
                         if name == 'inspect_current_results' else {})
            run.tools.append(name)
            value = await tool_dispatch(name, arguments)
            self._check(run)
            observations.append({'tool': name, 'result': value})
            state = validate_state(turn_input, observations)
            if name == 'inspect_current_results':
                # Inspection is the terminal domain tool for this read-only
                # search profile. Its current host projection is authoritative;
                # another model call cannot add facts or approve access.
                inspected = validate_state(turn_input, [observations[-1]])
                terminal = validate_decision({'finish': value.get('outcome_handle')}, inspected)
                run.finished = True
                return {'outcome_handle': terminal['finish']}
        raise AgentUnavailable()

    async def cleanup(self, scope):
        run = self._active
        if run is None or run.scope is not scope:
            return False
        if run.invalidation is not None:
            run.invalidation.set()
        for task in run.cleaning:
            if await asyncio.shield(task) is not True:
                return False
        # Covers cancellation during task creation/settlement bookkeeping too.
        for task, model_scope in run.calls:
            if await self._settle(task, model_scope) is not True:
                return False
        self._last_trace = dict(model_invocations=run.inference_count,
            tools=list(run.tools), completed=run.finished, native_resources_reconciled=True,
            request_id_sha256=hashlib.sha256(scope.request_id.encode()).hexdigest())
        self._active = None
        return True
