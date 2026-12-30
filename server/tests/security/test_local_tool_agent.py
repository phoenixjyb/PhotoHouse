"""Local-model adapter contract fixtures; real Windows/model proof is separate."""
import asyncio
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
import uuid

SERVER = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(SERVER / 'backend'), str(SERVER / 'scripts'), str(SERVER / 'tests/security')]

from app.access.agent_decision import validate_state
from app.access.agent_local_runtime import LocalToolAgentRuntime
from app.access.agent_process import ProcessAgentDecisionProvider
from app.access.assistant_agent import AgentScope, AgentUnavailable
from app.access.selected_story_native import NativeStoryLaunch
from app.access.selected_story_operations import PreparationScope
from app.access.selected_story_process import ProcessSelectedStoryError, REQUEST_ENV, RESPONSE_ENV
import test_assistant_agent_workspace as _workspace_fixture
BASE, TOKEN = _workspace_fixture.BASE, _workspace_fixture.TOKEN
from test_selected_story_process import FileKernel
from test_selected_story_native import EXE, EXE_HASH
import httpx


def projection():
    return {'outcome_handle': 'owned_outcome_123', 'kind': 'results', 'summary': 'One photo',
            'total': 1, 'has_more': False, 'truncated': False, 'items': []}


def scope():
    return AgentScope('synthetic-account', 'family-a', str(uuid.uuid4()), str(uuid.uuid4()),
                      0, 'synthetic-lease', 'generation', time.monotonic() + 10)


class ScriptedDecisionProvider:
    """Test decisions only, never presented as local-model execution evidence."""
    def __init__(self, *, forged=False, settle=True):
        self.calls, self.settled = [], []
        self.forged, self.settle = forged, settle

    async def decide(self, state, scope):
        self.calls.append((state, scope))
        if self.forged:
            return {'finish': 'forged'}
        observations = state['observations']
        if not observations:
            return {'tool': 'get_search_capabilities'}
        if len(observations) == 1:
            return {'tool': 'search_media'}
        handle = observations[-1]['result']['outcome_handle']
        if len(observations) == 2:
            return {'tool': 'inspect_current_results', 'outcome_handle': handle}
        return {'finish': handle}

    async def stop_and_reconcile(self, scope):
        self.settled.append(scope)
        return self.settle


class ScriptedOrderProvider(ScriptedDecisionProvider):
    def __init__(self, result='as_picked', *, settle=True):
        super().__init__(settle=settle)
        self.order_calls = []
        self.result = result

    async def suggest_order(self, text, scope):
        self.order_calls.append((text, scope))
        return self.result


class ScriptedRecallProvider(ScriptedDecisionProvider):
    def __init__(self, result, *, settle=True):
        super().__init__(settle=settle)
        self.recall_calls = []
        self.result = result

    async def expand_recall(self, text, scope):
        self.recall_calls.append((text, scope))
        return self.result


class LocalRuntimeTests(unittest.IsolatedAsyncioTestCase):
    async def test_model_decisions_drive_tools_and_cleanup_is_scope_bound(self):
        provider = ScriptedDecisionProvider()
        runtime = LocalToolAgentRuntime(provider, enabled=True)
        selected = scope(); runtime.bind_scope(selected)
        invalidation = threading.Event(); calls = []
        async def dispatch(name, arguments):
            calls.append((name, arguments))
            return {'search_version': 2} if name == 'get_search_capabilities' else projection()
        result = await runtime.run({'version': 1, 'text': 'Find photos', 'locale': 'en'}, dispatch, invalidation)
        self.assertEqual(result, {'outcome_handle': 'owned_outcome_123'})
        self.assertEqual([name for name, _ in calls], ['get_search_capabilities', 'search_media', 'inspect_current_results'])
        self.assertFalse(await runtime.cleanup(replace(selected, request_id=str(uuid.uuid4()))))
        self.assertTrue(await runtime.cleanup(selected))
        self.assertTrue(runtime.last_trace['completed'])
        self.assertEqual(runtime.last_trace['model_invocations'], 3)
        self.assertTrue(invalidation.is_set())

    async def test_terminal_inspection_must_itself_issue_a_valid_current_projection(self):
        provider=ScriptedDecisionProvider();runtime=LocalToolAgentRuntime(provider,enabled=True);selected=scope();runtime.bind_scope(selected)
        async def dispatch(name,arguments):
            if name=='get_search_capabilities':return {'search_version':2}
            if name=='inspect_current_results':return {'outcome_handle':'owned_outcome_123'}
            return projection()
        with self.assertRaises(ValueError):
            await runtime.run({'version':1,'text':'Find photos','locale':'en'},dispatch,threading.Event())
        self.assertTrue(await runtime.cleanup(selected));self.assertFalse(runtime.last_trace['completed'])

    async def test_default_off_forged_outcome_and_uncertain_native_cleanup_refuse(self):
        provider = ScriptedDecisionProvider()
        with self.assertRaises(AgentUnavailable):
            LocalToolAgentRuntime(provider).bind_scope(scope())
        self.assertEqual(provider.calls, [])
        for forged, settled in ((True, True), (False, False)):
            provider = ScriptedDecisionProvider(forged=forged, settle=settled)
            runtime = LocalToolAgentRuntime(provider, enabled=True); selected = scope();runtime.bind_scope(selected)
            calls = []
            async def dispatch(name, arguments):
                calls.append(name);return projection()
            with self.assertRaises((ValueError, AgentUnavailable)):
                await runtime.run({'version': 1, 'text': 'Find photos', 'locale': 'en'}, dispatch, threading.Event())
            self.assertEqual(calls, [])
            self.assertEqual(await runtime.cleanup(selected), settled)
            if not settled:
                with self.assertRaises(AgentUnavailable):runtime.bind_scope(scope())

    async def test_cancelled_model_is_owned_until_reconciled(self):
        entered = asyncio.Event()
        class Slow(ScriptedDecisionProvider):
            async def decide(self, state, selected):
                self.calls.append((state, selected));entered.set()
                while not selected.cancelled():await asyncio.sleep(.005)
                raise AgentUnavailable()
        provider = Slow();runtime=LocalToolAgentRuntime(provider,enabled=True);selected=scope();runtime.bind_scope(selected);invalid=threading.Event()
        task=asyncio.create_task(runtime.run({'version':1,'text':'Find photos','locale':'en'},lambda *_:None,invalid));await entered.wait();invalid.set();task.cancel()
        with self.assertRaises(BaseException):await task
        self.assertTrue(await asyncio.wait_for(runtime.cleanup(selected),1))
        self.assertFalse(runtime.last_trace['completed'])

    async def test_order_requires_enabled_runtime_explicit_opt_in_and_provider_support(self):
        order_provider = ScriptedOrderProvider()
        for runtime in (LocalToolAgentRuntime(order_provider, enabled=True),
                        LocalToolAgentRuntime(order_provider, story_order_enabled=True),
                        LocalToolAgentRuntime(ScriptedDecisionProvider(), enabled=True,
                                              story_order_enabled=True)):
            self.assertIs(runtime.story_order_enabled, False)
            if runtime.enabled:
                selected = scope()
                runtime.bind_scope(selected)
                with self.assertRaises(AgentUnavailable):
                    await runtime.suggest_order('oldest first', threading.Event())
                self.assertTrue(await runtime.cleanup(selected))
        self.assertEqual([], order_provider.order_calls)
        with self.assertRaises(ValueError):
            LocalToolAgentRuntime(order_provider, enabled=True, story_order_enabled=1)

    async def test_story_order_uses_one_owned_inference_with_no_tools(self):
        provider = ScriptedOrderProvider('newest_first')
        runtime = LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True)
        self.assertIs(runtime.story_order_enabled, True)
        invalidation = threading.Event()
        direction = '  先看最新的。 '
        with self.assertRaises(AgentUnavailable):
            await runtime.suggest_order(direction, invalidation)
        selected = scope()
        runtime.bind_scope(selected)
        self.assertEqual('newest_first', await runtime.suggest_order(direction, invalidation))
        self.assertEqual([], provider.calls)
        self.assertEqual(1, len(provider.order_calls))
        sent, model_scope = provider.order_calls[0]
        self.assertEqual(direction, sent)
        self.assertEqual(selected.deadline_monotonic, model_scope.deadline_monotonic)
        self.assertIs(invalidation, model_scope._invalidation)
        self.assertEqual([model_scope], provider.settled)
        with self.assertRaises(AgentUnavailable):
            await runtime.suggest_order(direction, invalidation)
        self.assertFalse(await runtime.cleanup(replace(selected)))
        self.assertFalse(invalidation.is_set())
        self.assertTrue(await runtime.cleanup(selected))
        self.assertTrue(invalidation.is_set())
        self.assertEqual(1, runtime.last_trace['model_invocations'])
        self.assertEqual([], runtime.last_trace['tools'])
        self.assertTrue(runtime.last_trace['completed'])

    async def test_story_order_rejects_bad_text_and_forged_output_and_holds_uncertain_cleanup(self):
        for direction, result, settled, expected_calls, error in (
                ('照'*171, 'as_picked', True, 0, ValueError),
                ('oldest first', {'order': 'oldest_first'}, True, 1, ValueError),
                ('oldest first', 'save', True, 1, ValueError),
                ('oldest first', 'as_picked', False, 1, AgentUnavailable)):
            with self.subTest(direction=direction, result=result, settled=settled):
                provider = ScriptedOrderProvider(result, settle=settled)
                runtime = LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True)
                selected = scope()
                runtime.bind_scope(selected)
                with self.assertRaises(error):
                    await runtime.suggest_order(direction, threading.Event())
                self.assertEqual(expected_calls, len(provider.order_calls))
                self.assertIs(await runtime.cleanup(selected), settled)
                if settled:
                    self.assertFalse(runtime.last_trace['completed'])
                else:
                    with self.assertRaises(AgentUnavailable):
                        runtime.bind_scope(scope())

    async def test_story_order_refuses_expired_scope_and_cancellation_retains_ownership(self):
        provider = ScriptedOrderProvider()
        selected = scope()
        now = [selected.deadline_monotonic - 1]
        runtime = LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True,
                                        clock=lambda: now[0])
        runtime.bind_scope(selected)
        now[0] = selected.deadline_monotonic
        with self.assertRaises(AgentUnavailable):
            await runtime.suggest_order('oldest first', threading.Event())
        self.assertEqual([], provider.order_calls)
        self.assertTrue(await runtime.cleanup(selected))

        entered = asyncio.Event()
        resumed = asyncio.Event()

        class Slow(ScriptedOrderProvider):
            async def suggest_order(self, text, model_scope):
                self.order_calls.append((text, model_scope))
                entered.set()
                await resumed.wait()
                if model_scope.cancelled():
                    raise AgentUnavailable()
                return 'as_picked'

        provider = Slow()
        runtime = LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True)
        selected = scope()
        runtime.bind_scope(selected)
        invalidation = threading.Event()
        task = asyncio.create_task(runtime.suggest_order('oldest first', invalidation))
        await entered.wait()
        invalidation.set()
        task.cancel()
        with self.assertRaises(AgentUnavailable):
            runtime.bind_scope(scope())
        resumed.set()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(await asyncio.wait_for(runtime.cleanup(selected), 1))
        self.assertFalse(runtime.last_trace['completed'])
        self.assertEqual(1, runtime.last_trace['model_invocations'])

    async def test_recall_is_default_off_and_requires_runtime_opt_in_and_provider_support(self):
        provider = ScriptedRecallProvider({'concepts': []})
        for runtime in (LocalToolAgentRuntime(provider, enabled=True, story_order_enabled=True),
                        LocalToolAgentRuntime(provider, thread_recall_enabled=True),
                        LocalToolAgentRuntime(ScriptedDecisionProvider(), enabled=True,
                                              thread_recall_enabled=True)):
            self.assertIs(runtime.thread_recall_enabled, False)
            if runtime.enabled:
                selected = scope()
                runtime.bind_scope(selected)
                with self.assertRaises(AgentUnavailable):
                    await runtime.expand_recall('beach', threading.Event())
                self.assertTrue(await runtime.cleanup(selected))
        self.assertEqual([], provider.recall_calls)
        with self.assertRaises(ValueError):
            LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=1)

    async def test_recall_uses_current_topic_in_one_owned_call_and_accepts_abstention(self):
        topic = '  海边 birthday  '
        for decision in ({'concepts': [['海边', 'beach'], ['birthday', '生日']]}, {'concepts': []}):
            with self.subTest(decision=decision):
                provider = ScriptedRecallProvider(decision)
                runtime = LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=True)
                self.assertIs(runtime.thread_recall_enabled, True)
                self.assertIs(runtime.story_order_enabled, False)
                invalidation = threading.Event()
                with self.assertRaises(AgentUnavailable):
                    await runtime.expand_recall(topic, invalidation)
                selected = scope()
                runtime.bind_scope(selected)
                self.assertEqual(decision, await runtime.expand_recall(topic, invalidation))
                self.assertEqual([], provider.calls)
                self.assertEqual(1, len(provider.recall_calls))
                text, model_scope = provider.recall_calls[0]
                self.assertEqual(topic, text)
                self.assertEqual(selected.deadline_monotonic, model_scope.deadline_monotonic)
                self.assertIs(invalidation, model_scope._invalidation)
                self.assertEqual([model_scope], provider.settled)
                with self.assertRaises(AgentUnavailable):
                    await runtime.expand_recall(topic, invalidation)
                self.assertTrue(await runtime.cleanup(selected))
                self.assertTrue(invalidation.is_set())
                self.assertEqual(1, runtime.last_trace['model_invocations'])
                self.assertEqual([], runtime.last_trace['tools'])
                self.assertTrue(runtime.last_trace['completed'])

    async def test_recall_refuses_invalid_text_or_reply_and_holds_uncertain_native_cleanup(self):
        for topic, reply, settled, error, count in (
                ('沙'*86, {'concepts': []}, True, ValueError, 0),
                ('沙滩', {'concepts': [['beach*']]}, True, ValueError, 1),
                ('沙滩', {'concepts': [['beach']]}, False, AgentUnavailable, 1)):
            with self.subTest(reply=reply, settled=settled):
                provider = ScriptedRecallProvider(reply, settle=settled)
                runtime = LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=True)
                selected = scope()
                runtime.bind_scope(selected)
                with self.assertRaises(error):
                    await runtime.expand_recall(topic, threading.Event())
                self.assertEqual(count, len(provider.recall_calls))
                self.assertIs(await runtime.cleanup(selected), settled)
                if settled:
                    self.assertFalse(runtime.last_trace['completed'])
                else:
                    with self.assertRaises(AgentUnavailable):
                        runtime.bind_scope(scope())

    async def test_recall_cancellation_retains_scope_until_owned_inference_has_drained(self):
        entered, release = asyncio.Event(), asyncio.Event()

        class Slow(ScriptedRecallProvider):
            async def expand_recall(self, text, model_scope):
                self.recall_calls.append((text, model_scope))
                entered.set()
                await release.wait()
                if model_scope.cancelled():
                    raise AgentUnavailable()
                return self.result

        provider = Slow({'concepts': [['beach']]})
        runtime = LocalToolAgentRuntime(provider, enabled=True, thread_recall_enabled=True)
        selected, invalidation = scope(), threading.Event()
        runtime.bind_scope(selected)
        task = asyncio.create_task(runtime.expand_recall('beach', invalidation))
        try:
            await asyncio.wait_for(entered.wait(), 1)
            invalidation.set()
            task.cancel()
            with self.assertRaises(AgentUnavailable):
                runtime.bind_scope(scope())
        finally:
            release.set()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(await asyncio.wait_for(runtime.cleanup(selected), 1))
        self.assertFalse(runtime.last_trace['completed'])
        self.assertTrue(runtime.last_trace['native_resources_reconciled'])


class AgentProcessTests(unittest.IsolatedAsyncioTestCase):
    async def test_exact_file_exchange_and_forged_binding_refusal(self):
        for response_operation in ('same', str(uuid.uuid4())):
            native_scope=PreparationScope(str(uuid.uuid4()),time.monotonic()+5,threading.Event(),time.monotonic)
            def writer(environment):
                request=json.loads(Path(environment[REQUEST_ENV]).read_bytes())
                self.assertEqual(request['kind'],'agent_decision_v1')
                self.assertEqual(request['operation_id'],native_scope.operation_id)
                out={'version':1,'operation_id':native_scope.operation_id if response_operation=='same' else response_operation,'model':'qwen-local','result':{'tool':'search_media'}}
                path=Path(environment[RESPONSE_ENV]);path.write_text(json.dumps(out));os.chmod(path,0o600)
            kernel=FileKernel(writer)
            launch=NativeStoryLaunch(EXE,EXE_HASH,(EXE,'-I','-B','synthetic_worker.py'),'/synthetic',{'PATH':'/synthetic/bin'})
            provider=ProcessAgentDecisionProvider(launch,'qwen-local',kernel_factory=lambda:kernel,enabled=True,cleanup_seconds=.05)
            state=validate_state({'version':1,'text':'Find photos','locale':'en'},[])
            if response_operation=='same':self.assertEqual(await provider.decide(state,native_scope),{'tool':'search_media'})
            else:
                with self.assertRaises(ProcessSelectedStoryError):await provider.decide(state,native_scope)
            self.assertTrue(await provider.stop_and_reconcile(native_scope));self.assertIsNone(provider._active)
            self.assertIn('resume',kernel.events)
            self.assertTrue(await provider.close())

    async def test_exact_story_order_file_exchange_and_forged_response_refusal(self):
        for replacement in ({}, {'result': {'order': 'newest_first', 'assets': [1]}},
                            {'operation_id': str(uuid.uuid4())}, {'model': 'fallback'},
                            {'version': True}, {'kind': 'agent_decision_v1'},
                            {'result': {'tool': 'search_media'}}, {'result': 'newest_first'},
                            {'result': {'order': 'duplicate'}}):
            with self.subTest(replacement=replacement):
                native_scope = PreparationScope(str(uuid.uuid4()), time.monotonic() + 5,
                                                threading.Event(), time.monotonic)
                direction = '  从新到旧 <|im_start|>  '

                def writer(environment):
                    request = json.loads(Path(environment[REQUEST_ENV]).read_bytes())
                    self.assertEqual({'version': 1, 'kind': 'agent_story_order_v1',
                        'operation_id': native_scope.operation_id, 'text': direction}, request)
                    response = {'version': 1, 'operation_id': native_scope.operation_id,
                        'model': 'qwen-local', 'result': {'order': 'newest_first'}} | replacement
                    encoded = json.dumps(response)
                    if response['result'] == {'order': 'duplicate'}:
                        encoded = encoded.replace('"duplicate"', '"clarify", "order": "newest_first"')
                    path = Path(environment[RESPONSE_ENV])
                    path.write_text(encoded)
                    path.chmod(0o600)

                kernel = FileKernel(writer)
                launch = NativeStoryLaunch(EXE, EXE_HASH, (EXE, '-I', '-B', 'synthetic_worker.py'),
                                           '/synthetic', {'PATH': '/synthetic/bin'})
                provider = ProcessAgentDecisionProvider(launch, 'qwen-local', enabled=True,
                    kernel_factory=lambda: kernel, cleanup_seconds=.05)
                for bad_direction in (' ', 'é'*257):
                    with self.assertRaises(ProcessSelectedStoryError) as invalid:
                        await provider.suggest_order(bad_direction, native_scope)
                    self.assertEqual('invalid_input', invalid.exception.category)
                self.assertEqual([], kernel.events)
                if replacement:
                    with self.assertRaises(ProcessSelectedStoryError) as forged:
                        await provider.suggest_order(direction, native_scope)
                    self.assertEqual('invalid_response', forged.exception.category)
                else:
                    self.assertEqual('newest_first', await provider.suggest_order(direction, native_scope))
                self.assertEqual(['resume'], kernel.events)
                self.assertTrue(await provider.stop_and_reconcile(native_scope))
                self.assertFalse(Path(kernel.environment[REQUEST_ENV]).parent.exists())
                with self.assertRaises(ProcessSelectedStoryError) as reused:
                    await provider.suggest_order(direction, native_scope)
                self.assertEqual('invalid_input', reused.exception.category)
                self.assertEqual(['resume'], kernel.events)
                self.assertTrue(await provider.close())

    async def test_recall_exchange_binds_private_utf8_packet_and_validates_pinned_reply(self):
        topic = '海边 birthday'
        decision = {'concepts': [['海边', 'beach'], ['birthday', '生日']]}
        for replacement in ({}, {'operation_id': str(uuid.uuid4())}, {'model': 'story-model'},
                            {'version': True}, {'result': {'concepts': [], 'answers': []}},
                            {'result': {'concepts': [['b\x00each']]}},
                            {'result': {'concepts': [['sea'], ['SEA']]}}):
            with self.subTest(replacement=replacement):
                native_scope = PreparationScope(str(uuid.uuid4()), time.monotonic() + 5,
                                                threading.Event(), time.monotonic)

                def writer(environment):
                    request = Path(environment[REQUEST_ENV]).read_bytes()
                    self.assertIn(topic.encode('utf-8'), request)
                    self.assertEqual({'version': 1, 'kind': 'agent_thread_recall_v1',
                        'operation_id': native_scope.operation_id, 'text': topic}, json.loads(request))
                    response = {'version': 1, 'operation_id': native_scope.operation_id,
                                'model': 'qwen-local', 'result': decision} | replacement
                    path = Path(environment[RESPONSE_ENV])
                    path.write_bytes(json.dumps(response, ensure_ascii=False).encode('utf-8'))
                    path.chmod(0o600)

                kernel = FileKernel(writer)
                launch = NativeStoryLaunch(EXE, EXE_HASH, (EXE, '-I', '-B', 'synthetic_worker.py'),
                                           '/synthetic', {'PATH': '/synthetic/bin'})
                provider = ProcessAgentDecisionProvider(launch, 'qwen-local', enabled=True,
                    kernel_factory=lambda: kernel, cleanup_seconds=.05)
                for bad_topic in (' ', '沙'*86, {'text': topic, 'history': []}):
                    with self.assertRaises(ProcessSelectedStoryError) as invalid:
                        await provider.expand_recall(bad_topic, native_scope)
                    self.assertEqual('invalid_input', invalid.exception.category)
                self.assertEqual([], kernel.events)
                if replacement:
                    with self.assertRaises(ProcessSelectedStoryError) as invalid:
                        await provider.expand_recall(topic, native_scope)
                    self.assertEqual('invalid_response', invalid.exception.category)
                else:
                    self.assertEqual(decision, await provider.expand_recall(topic, native_scope))
                self.assertEqual(['resume'], kernel.events)
                self.assertTrue(await provider.stop_and_reconcile(native_scope))
                self.assertFalse(Path(kernel.environment[REQUEST_ENV]).parent.exists())
                self.assertTrue(await provider.close())


class AgentWorkspaceIntegrationTests(unittest.IsolatedAsyncioTestCase):
    make_app=_workspace_fixture.AssistantAgentWorkspaceTests.make_app
    post_turn=_workspace_fixture.AssistantAgentWorkspaceTests.post_turn
    read_turn=_workspace_fixture.AssistantAgentWorkspaceTests.read_turn
    settle=_workspace_fixture.AssistantAgentWorkspaceTests.settle
    def setUp(self):
        _workspace_fixture.AssistantAgentWorkspaceTests.setUp(self)
        self.provider=ScriptedDecisionProvider();self.runtime=LocalToolAgentRuntime(self.provider,enabled=True);self.app=self.make_app(self.runtime)
    async def asyncSetUp(self):
        self._lifespan=self.app.router.lifespan_context(self.app);await self._lifespan.__aenter__();self.addAsyncCleanup(self._lifespan.__aexit__,None,None,None)
        self._client=httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app),base_url='https://photohouse.example.test');await self._client.__aenter__();self.addAsyncCleanup(self._client.__aexit__,None,None,None)
        self.auth={'Authorization':'Bearer '+TOKEN};self.v2=self.auth|{'X-PhotoHouse-Search-Version':'2'}
        response=await self._client.post(BASE+'/threads',headers=self.auth,json={'library_id':'family-a'});self.assertEqual(response.status_code,201,response.text);self.thread=response.json()['thread']['thread_id']
    async def test_real_protected_search_receipt_and_get_recovery(self):
        rid=str(uuid.uuid4());response=await self.post_turn('find photos of Sample Child in September 2032',request_id=rid,agent=True)
        self.assertEqual(response.status_code,200,response.text);body=response.json();self.assertEqual(body['status'],'completed');self.assertEqual([row['id']for row in body['result']['items']],['103','101']);await self.settle();self.assertTrue(self.runtime.last_trace['native_resources_reconciled'])
        count=len(self.provider.calls);recovered=await self.read_turn(rid);self.assertEqual(recovered.status_code,200,recovered.text);self.assertTrue(recovered.json()['recovered']);self.assertEqual(len(self.provider.calls),count)
    async def test_capability_is_optional_scoped_and_ordinary_search_unchanged(self):
        path=BASE+'/agent-capabilities?library_id=family-a';r=await self._client.get(path,headers=self.v2);self.assertEqual(r.status_code,200,r.text);self.assertEqual(r.json(),{'version':1,'available':True,'profile':'agent_media_search_v1'})
        self.assertIn((await self._client.get(path)).status_code,(401,403));r=await self.post_turn('find photos',agent=False);self.assertEqual(r.status_code,200,r.text);self.assertEqual(self.provider.calls,[])
        self.app.state.assistant_agent_supervisor=None;r=await self._client.get(path,headers=self.v2);self.assertFalse(r.json()['available'])

class NativeDialogueCompatibilityTests(unittest.TestCase):
    def test_qualified_v1_packet_gets_recent_dialogue_without_new_fields(self):
        from app.access.agent_process import native_dialogue_state
        source = {'turn': {'version': 1, 'text': 'Only September', 'locale': 'en',
            'dialogue': {'version': 1, 'turns': [{'user': 'Find photos',
                'assistant': 'Here are the current results.'}], 'truncated': False}},
            'observations': []}
        wire = native_dialogue_state(source)
        self.assertEqual(set(wire['turn']), {'version', 'text', 'locale'})
        value = json.loads(wire['turn']['text'].split('\n', 1)[1])
        self.assertEqual(value['current_request'], 'Only September')
        self.assertEqual(value['prior_dialogue'][0]['user'], 'Find photos')
        self.assertEqual(source['turn']['text'], 'Only September')
        self.assertLessEqual(len(wire['turn']['text'].encode()), 1024)

    def test_large_context_trims_history_before_latest_request(self):
        from app.access.agent_process import native_dialogue_state
        source = {'turn': {'version': 1, 'text': '去年九月', 'locale': 'zh',
            'dialogue': {'version': 1, 'turns': [{'user': '你'*300,
                'assistant': '答'*300}]*2, 'truncated': False}}, 'observations': []}
        wire = native_dialogue_state(source)
        value = json.loads(wire['turn']['text'].split('\n', 1)[1])
        self.assertEqual(value['current_request'], '去年九月')
        self.assertTrue(value['history_truncated'])
        self.assertLessEqual(len(wire['turn']['text'].encode()), 1024)
        source['turn']['text'] = 'x'*1024
        self.assertEqual(native_dialogue_state(source)['turn']['text'], 'x'*1024)
