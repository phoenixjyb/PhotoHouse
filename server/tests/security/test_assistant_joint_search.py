"""Negotiated assistant search v2 on synthetic SQLite; no runtime services."""
from contextlib import closing, contextmanager
from dataclasses import asdict, replace
import io
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import wave
from unittest.mock import Mock, patch

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
sys.path.insert(0, str(ROOT / 'tests' / 'security'))

from fastapi.testclient import TestClient
from app.access import discovery as d
from app.access.discovery_provider import MemoryIndexProvider, ProjectedIndex, ReviewedPerson
from app.access.assistant_search import SearchRuntime, name_hits
from app.access.assistant_speech import LocalAssistantAsr
from app.access.discovery_transport import DiscoveryRuntime
from app.access.transport import AccessRuntime
from app.access.service import AccessDenied, AccessService
from app.main import create_app
from phone_discovery_fixture import create, reviewed, TOKEN, SECOND, OTHER, NOW

ORIGIN = 'https://photohouse.example.test'
SEARCH_V2 = {'X-PhotoHouse-Search-Version': '2'}


class AssistantJointSearchTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='assistant-joint-search-')
        self.addCleanup(temporary.cleanup)
        self.database = Path(temporary.name) / 'synthetic.sqlite'
        self.trace = []
        with closing(sqlite3.connect(self.database)) as db, db:
            create(db)
            # Make the authored and generated text sources deliberately distinct.
            db.execute("UPDATE assets SET taken_at='2032-09-01' WHERE id=101")
            db.execute("UPDATE assets SET taken_at='2032-09-02' WHERE id=103")
            db.execute("UPDATE captions SET text='海边 Ｆａｍｉｌｙ Beach Day 示例儿童',user_edited=1 WHERE id=1")
            db.execute("UPDATE captions SET text='海边 at sunset',user_edited=0 WHERE id=2")
            db.execute("UPDATE captions SET text='海边 generated view',user_edited=0 WHERE id=3")
            db.execute('''CREATE TABLE access_stories (
                id TEXT PRIMARY KEY, asset_id INTEGER NOT NULL, library_id TEXT NOT NULL,
                author_id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL,
                text TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)''')
            db.executemany('''INSERT INTO access_stories
                (id,asset_id,library_id,author_id,revision,title,text,updated_at,deleted)
                VALUES(?,?,?,?,?,?,?,?,?)''', [
                    ('note-101', 101, 'family-a', 'one', 1, '海边回忆', 'Family beach visit secret memory phrase', NOW, 0),
                    ('note-103', 103, 'family-a', 'one', 1, '海边的一天', '在海边玩 children picnic', NOW, 0),
                ])
            db.commit()
            self.index = reviewed(AccessService(db, clock=lambda: NOW))

        self.access = AccessRuntime(self.connection, ORIGIN, clock=lambda: NOW)
        self.install(self.index)
        self.auth = {'Authorization': 'Bearer ' + TOKEN}

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.database, timeout=.25)
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA query_only=ON')
        db.set_trace_callback(self.trace.append)
        try:
            yield db
        finally:
            db.close()

    def install(self, index, *, budget=None):
        self.index = index
        provider = MemoryIndexProvider((index,))
        runtime = DiscoveryRuntime(self.access, provider, budget if budget is not None else d.ReadBudget())
        self.discovery_runtime = runtime
        app = create_app(access_runtime=self.access, discovery_runtime=runtime,
                         assistant_enabled=True)
        self.app = app
        client = TestClient(app, base_url=ORIGIN)
        old = getattr(self, 'client', None)
        if old is not None:
            old.close()
        self.client = client
        self.addCleanup(client.close)

    def mutate(self, sql, args=()):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute(sql, args)

    def turn(self, words, *, context=None, v2=True, token=TOKEN):
        headers = {'Authorization': 'Bearer ' + token}
        if v2:
            headers.update(SEARCH_V2)
        return self.client.post('/assistant/v1/turns',
            json={'library_id': 'family-a', 'text': words, 'context': context},
            headers=headers)

    def test_mixed_scripts_reach_authorized_search_without_separator_spaces(self):
        for words in ('find示例儿童去年九月的photos',
                      '找示例儿童last year九月的photos'):
            with self.subTest(words=words):
                response = self.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['version'], 2)
                self.assertEqual(body['kind'], 'results', body)
                self.assertEqual(body['filters'], {
                    'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                    'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                self.assertEqual([item['id'] for item in body['items']], ['103', '101'])
                self.assertIsNone(body['effect'])

    def test_mixed_unrecognized_wording_clarifies_without_a_broader_search(self):
        for words in ('find示例儿童的photos陌生条件',
                      '找示例儿童without示例成人的photos'):
            with self.subTest(words=words):
                response = self.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['version'], 2)
                self.assertEqual(body['kind'], 'clarification', body)
                self.assertEqual(body['items'], [])
                self.assertIsNone(body['context'])
                self.assertIsNone(body['effect'])

    def test_vague_visual_requests_explain_the_available_text_evidence_route(self):
        for words in ('the photos where we were celebrating indoors',
                      '找室内庆祝时的照片'):
            with self.subTest(words=words):
                response = self.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['kind'], 'clarification', body)
                self.assertIsNone(body['context'])
                self.assertEqual(body['items'], [])
                self.assertIsNone(body['effect'])
                if words.startswith('找'):
                    self.assertIn('可检索证据', body['reply'])
                    self.assertIn('没有执行新的结果检索', body['reply'])
                    self.assertIn('说明原文', body['reply'])
                else:
                    self.assertIn('searchable evidence', body['reply'])
                    self.assertIn('No new result search was run', body['reply'])
                    self.assertIn('exact caption words', body['reply'])

    def test_ambiguous_visual_followup_revalidates_scope_without_running_a_new_result_search(self):
        calls = []
        original_call = SearchRuntime.call

        def counted_call(runtime, operation, token, library, cancelled, values):
            calls.append(operation)
            return original_call(runtime, operation, token, library, cancelled, values)

        with patch.object(SearchRuntime, 'call', new=counted_call):
            initial = self.turn('find示例儿童2032年9月的photos').json()
            self.assertEqual(initial['kind'], 'results', initial)
            self.assertEqual(calls, ['entities', 'search'])

            calls.clear()
            refined = self.turn('只看视频', context=initial['context']).json()
            self.assertEqual(refined['kind'], 'results', refined)
            self.assertEqual(refined['filters'], {**initial['filters'], 'media': ['video']})
            self.assertEqual(calls, ['search_and_entities', 'search'])

            calls.clear()
            followup = self.turn('only the videos where we were celebrating indoors',
                                 context=refined['context']).json()
            self.assertEqual(followup['kind'], 'clarification', followup)
            self.assertEqual(followup['filters'], refined['filters'])
            self.assertEqual(followup['context'], refined['context'])
            self.assertEqual(followup['items'], refined['items'])
            self.assertIn('No new result search was run', followup['reply'])
            # One search replays the saved scope for authorization/source
            # revalidation; no second search is run for the ambiguous wording.
            self.assertEqual(calls, ['search_and_entities'])

    def test_combined_read_matches_separate_page_and_aliases_and_keeps_both_limits(self):
        first = self.turn('find photos containing "海边"').json()
        context = first['context']
        runtime = SearchRuntime(self.discovery_runtime)
        page = dict(filters=context['filters'], binding=context['binding'], page=1, page_size=20,
                    fingerprint=context['fingerprint'])
        def read(action, **kwargs):
            return runtime.call(action, TOKEN, 'family-a', lambda: False, kwargs)

        for words in ('只看示例儿童', 'only Sample Adult', 'only videos'):
            with self.subTest(words=words):
                combined = read('search_and_entities', **page, words=words)
                matches = combined.pop('_turn_entities')
                self.assertEqual(combined, read('search', **page))
                self.assertEqual(matches, read('entities', words=words, binding=context['binding']))
                counted = dict(page, date_scope='image', day_words=words, peak=True)
                dated = read('counted_search', **counted, entity_words=words)
                self.assertEqual(dated.pop('_turn_entities'), matches)
                self.assertEqual(dated, read('counted_search', **counted))
                self.assertEqual('_day_ties' in dated, words == 'only videos')
        with self.assertRaises(d.DiscoveryChanged):
            read('search_and_entities', **dict(page, fingerprint='0'*64), words='only videos')
        with self.assertRaises(d.DiscoveryCancelled):
            runtime.call('search_and_entities', TOKEN, 'family-a', lambda: True,
                         dict(page, words='only videos'))
        with self.assertRaises(d.DiscoveryCancelled):
            runtime.call('counted_search', TOKEN, 'family-a', lambda: True,
                         dict(counted, entity_words='only videos'))
        with self.assertRaises(d.DiscoveryUnavailable):
            with patch.object(self.discovery_runtime.budget, 'response_bytes', 1):
                read('search_and_entities', **page, words='only videos')
        with self.assertRaises(d.DiscoveryUnavailable):
            with patch.object(self.discovery_runtime.budget, 'response_bytes', len(d.packed(combined))-1):
                read('search_and_entities', **page, words='only videos')

    def test_mixed_refinement_preserves_people_and_date(self):
        initial = self.turn('find示例儿童2032年9月的photos').json()
        self.assertEqual(initial['kind'], 'results', initial)
        response = self.turn('only视频', context=initial['context'])
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters'], {
            **initial['filters'], 'media': ['video']})
        self.assertIsNone(body['effect'])
        unresolved = self.turn('only视频陌生条件', context=initial['context']).json()
        self.assertEqual(unresolved['kind'], 'clarification', unresolved)
        self.assertEqual(unresolved['filters'], initial['filters'])
        self.assertEqual(unresolved['context'], initial['context'])
        self.assertEqual(unresolved['items'], initial['items'])
        self.assertEqual(unresolved['total'], initial['total'])
        self.assertIsNone(unresolved['effect'])

    def test_reviewed_people_answers_retain_the_other_current_conditions(self):
        initial = self.turn('find photos of Sample Child in September 2032 containing "海边"').json()
        self.assertEqual(initial['kind'], 'results', initial)
        for words, people, expected in (
            ('Sample Adult', {'ids': ['302'], 'match': 'any'}, ['103']),
            ('示例成人', {'ids': ['302'], 'match': 'any'}, ['103']),
            ('Sample Child and 示例成人', {'ids': ['301', '302'], 'match': 'all'}, ['103']),
            ('示例儿童 or Sample Adult', {'ids': ['301', '302'], 'match': 'any'}, ['103', '101']),
        ):
            with self.subTest(words=words):
                response = self.turn(words, context=initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['kind'], 'results', body)
                self.assertEqual(body['filters'], {**initial['filters'], 'people': people})
                self.assertEqual([item['id'] for item in body['items']], expected)
                self.assertIsNone(body['effect'])

    def test_people_answers_need_a_search_and_never_ignore_extra_conditions(self):
        fresh = self.turn('Sample Adult').json()
        self.assertNotEqual(fresh['kind'], 'results', fresh)
        self.assertIsNone(fresh['context'])
        self.assertEqual(fresh['items'], [])
        initial = self.turn('find photos in September 2032 containing "海边"').json()
        for words in ('Sample Adult delete everything', '示例成人陌生条件',
                      'Sample Child Sample Adult', '"Sample Adult"'):
            with self.subTest(words=words):
                body = self.turn(words, context=initial['context']).json()
                self.assertIn(body['kind'], ('clarification', 'unsupported'), body)
                self.assertEqual(body['context'], initial['context'])
                self.assertEqual(body['filters'], initial['filters'])
                self.assertIsNone(body['effect'])

    def test_people_answer_revalidates_membership_and_source_before_resolution(self):
        initial = self.turn('find photos of Sample Child').json()
        self.assertEqual(initial['kind'], 'results', initial)
        denied = self.turn('Sample Adult', context=initial['context'], token=OTHER)
        self.assertIn(denied.status_code, (401, 403))
        self.mutate("UPDATE captions SET text='updated synthetic caption' WHERE id=1")
        stale = self.turn('Sample Adult', context=initial['context'])
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_mocked_transcript_keeps_language_and_text_before_explicit_search(self):
        # Silence plus a mocked provider verifies the transport contract only;
        # it is not an ASR accuracy or dialect qualification.
        output = io.BytesIO()
        with wave.open(output, 'wb') as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(16000)
            wav.writeframes(b'\0\0' * 160)
        headers = {**self.auth, 'Content-Type': 'audio/wav',
                   'X-PhotoHouse-Library-Id': 'family-a'}
        cases = (
            ('find photos of Sample Child from September 2032', 'en', 'results'),
            ('找示例儿童2032年9月的照片', 'zh', 'results'),
            ('find示例儿童2032年9月的photos', 'mixed', 'results'),
            ('find示例儿童的photos陌生条件', 'mixed', 'clarification'),
        )
        for words, language, kind in cases:
            with self.subTest(words=words):
                self.app.state.assistant_asr = LocalAssistantAsr(
                    url='http://127.0.0.1:7350/transcribe', model='mocked-test',
                    transport=httpx.MockTransport(lambda _: httpx.Response(
                        200, json={'success': True, 'text': words})))
                transcript = self.client.post('/assistant/v1/transcribe',
                    content=output.getvalue(), headers=headers)
                self.assertEqual(transcript.status_code, 200, transcript.text)
                self.assertEqual(transcript.json(), {
                    'version': 1, 'text': words, 'language': language})
                self.assertEqual(transcript.headers['cache-control'], 'no-store')
                # Submit the unchanged transcript as a separate explicit action.
                response = self.turn(transcript.json()['text'])
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body['kind'], kind, body)
                if kind == 'results':
                    self.assertEqual(body['filters'], {
                        'media': ['image'], 'people': {'ids': ['301'], 'match': 'any'},
                        'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
                    self.assertEqual([item['id'] for item in body['items']], ['103', '101'])
                else:
                    self.assertEqual(body['items'], [])
                    self.assertIsNone(body['context'])
                self.assertIsNone(body['effect'])

    def test_filter_explanations_keep_authorized_scope_and_use_current_labels(self):
        first = self.turn('find photos of Sample Child and Sample Adult in September 2032 containing "海边"').json()
        self.assertEqual(first['kind'], 'results', first)
        self.assertEqual([item['id'] for item in first['items']], ['103'])
        for words in ('what are we looking for?', '现在筛选了哪些条件？',
                      '当前search条件是什么', 'please explain the current search'):
            with self.subTest(words=words):
                response = self.turn(words, context=first['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['version'], 2)
                self.assertEqual(result['kind'], 'results', result)
                for key in ('context', 'filters', 'items', 'total', 'has_more', 'interpretation'):
                    self.assertEqual(result[key], first[key])
                self.assertIsNone(result['effect'])
                self.assertIn('Sample Child', result['reply'])
                self.assertIn('2032-09-01', result['reply'])
                self.assertIn('2032-09-30', result['reply'])
                self.assertIn('海边', result['reply'])
                self.assertLessEqual(len(result['reply'].encode('utf-8')), 600)
                for hidden in ('secret memory phrase', 'children picnic', 'at sunset'):
                    self.assertNotIn(hidden, result['reply'])

    def test_filter_explanations_cover_empty_results_singletons_and_missing_context(self):
        missing = self.turn('what filters are active').json()
        self.assertEqual(missing['kind'], 'clarification', missing)
        self.assertIsNone(missing['context'])
        self.assertEqual(missing['items'], [])
        empty = self.turn('find photos in 2099').json()
        explained = self.turn('what filters are active', context=empty['context']).json()
        self.assertEqual(explained['kind'], 'results', explained)
        self.assertEqual(explained['filters'], empty['filters'])
        self.assertEqual(explained['items'], [])
        self.assertIn('2099-01-01', explained['reply'])
        self.assertIn('2099-12-31', explained['reply'])
        exact = self.turn('find asset id 102').json()
        self.assertEqual(exact['kind'], 'results', exact)
        singleton = self.turn('what are we looking for', context=exact['context']).json()
        self.assertEqual(singleton['context'], exact['context'])
        self.assertEqual([item['id'] for item in singleton['items']], ['102'])
        self.assertEqual(singleton['reply'], 'No search filters are active.')
        self.assertIsNone(singleton['effect'])

    def test_filter_explanations_reject_compound_actions_and_changed_or_foreign_context(self):
        first = self.turn('find photos of Sample Child').json()
        for words in ('what filters are active and delete them', '现在筛选了哪些条件然后分享',
                      'find photos containing "what filters are active"'):
            with self.subTest(words=words):
                result = self.turn(words, context=first['context']).json()
                self.assertIsNone(result['effect'])
                if not words.startswith('find'):
                    self.assertNotEqual(result['kind'], 'results', result)
                    self.assertEqual(result['context'], first['context'])
                else:
                    self.assertEqual(result['filters'], {'media': ['image'], 'text': 'what filters are active'})
        denied = self.turn('what filters are active', context=first['context'], token=OTHER)
        self.assertNotEqual(denied.status_code, 200)
        self.mutate("UPDATE captions SET text='changed source' WHERE id=1")
        stale = self.turn('what filters are active', context=first['context'])
        self.assertEqual(stale.status_code, 409, stale.text)

    def test_zero_result_guidance_relaxes_only_an_explicitly_chosen_filter(self):
        initial = self.turn('find Sample Child and Sample Adult photos in 2099 containing "海边"').json()
        self.assertEqual(initial['total'], 0)
        self.assertIn('不限日期', initial['reply'])
        for words in ('why no results?', '为什么没有结果？', '为什么没有results'):
            with self.subTest(words=words):
                response = self.turn(words, context=initial['context'])
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], 'results', result)
                self.assertEqual(result['context'], initial['context'])
                self.assertEqual(result['filters'], initial['filters'])
                self.assertEqual(result['items'], [])
                self.assertIsNone(result['effect'])
        # The suggestion itself does not widen anything. An explicit new turn
        # removes date only and retains the exact joint people/text constraints.
        relaxed = self.turn('any date', context=initial['context']).json()
        self.assertEqual(relaxed['filters'], {key:value for key,value in initial['filters'].items() if key != 'date'})
        self.assertEqual([item['id'] for item in relaxed['items']], ['103'])
        text_only = self.turn('find Sample Child photos containing "unmatched synthetic phrase"').json()
        self.assertEqual(text_only['total'], 0)
        self.assertIn('any text', text_only['reply'])
        removed = self.turn('any text', context=text_only['context']).json()
        self.assertEqual(removed['filters'], {key:value for key,value in text_only['filters'].items() if key != 'text'})
        self.assertEqual([item['id'] for item in removed['items']], ['103','101'])

    def test_people_scope_explanations_keep_joint_results_and_refinements_strict(self):
        for words, notice, joint in (
                ('find Sample Child and Sample Adult videos', 'confirmed assignments only', 'same item'),
                ('找示例儿童和示例成人一起的视频', '已确认的标注', '同一项'),
                ('find示例儿童and示例成人的videos', '已确认的标注', '同一项')):
            with self.subTest(words=words):
                response = self.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                initial = response.json()
                self.assertEqual(initial['kind'], 'results', initial)
                self.assertEqual(initial['filters'], {'media': ['video'],
                    'people': {'ids': ['301', '302'], 'match': 'all'}})
                self.assertEqual(initial['total'], 0)
                self.assertEqual(initial['items'], [])
                self.assertIn(notice, initial['reply'])
                self.assertIn(joint, initial['reply'])
                for followup in ('why no results', '介绍这些结果'):
                    current = self.turn(followup, context=initial['context']).json()
                    for key in ('context', 'filters', 'items', 'total', 'has_more', 'interpretation'):
                        self.assertEqual(current[key], initial[key])
                    self.assertIsNone(current['effect'])
                    self.assertLessEqual(len(current['reply'].encode('utf-8')), 600)
                    self.assertIn('same item' if followup.startswith('why') else '同一项', current['reply'])
                photos = self.turn('only photos', context=initial['context']).json()
                self.assertEqual(photos['filters'], {**initial['filters'], 'media': ['image']})
                self.assertEqual([item['id'] for item in photos['items']], ['103'])
                self.assertIn('confirmed assignments only', photos['reply'])
                self.assertIn('same item', photos['reply'])

    def test_people_speech_uses_the_same_review_scope_and_retains_authorization(self):
        import io
        from urllib.parse import parse_qs
        import wave
        import httpx
        from app.access.assistant_speech import LocalAssistantTts
        raw = io.BytesIO()
        with wave.open(raw, 'wb') as audio:
            audio.setnchannels(1); audio.setsampwidth(2); audio.setframerate(16000)
            audio.writeframes(b'\0\0' * 1600)
        spoken = []
        def provider(request):
            spoken.append(parse_qs(request.content.decode())['text'][0])
            return httpx.Response(200, content=raw.getvalue(), headers={'content-type': 'audio/wav'})
        self.app.state.assistant_tts = LocalAssistantTts(url='http://127.0.0.1:7350/tts',
                                                       transport=httpx.MockTransport(provider))
        for words in ('find Sample Child and Sample Adult photos',
                      'find Sample Child and Sample Adult videos'):
            found = self.turn(words).json()
            payload = {'library_id': 'family-a', 'context': found['context'], 'language': 'en'}
            headers = {**self.auth, **SEARCH_V2}
            response = self.client.post('/assistant/v1/speech', json=payload, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(spoken[-1], found['reply'])
            self.assertIn('confirmed assignments only', spoken[-1])
            self.assertIn('same item', spoken[-1])
            denied = self.client.post('/assistant/v1/speech', json=payload,
                headers={**SEARCH_V2, 'Authorization': 'Bearer ' + OTHER})
            self.assertNotEqual(denied.status_code, 200)
        self.assertEqual(len(spoken), 2)

    def test_zero_result_questions_need_context_and_do_not_claim_a_cause(self):
        missing = self.turn('why no results').json()
        self.assertEqual(missing['kind'], 'clarification')
        self.assertIsNone(missing['context'])
        first = self.turn('find photos').json()
        answered = self.turn('why no results', context=first['context']).json()
        self.assertEqual(answered['context'], first['context'])
        self.assertEqual(answered['items'], first['items'])
        self.assertIn(str(first['total']), answered['reply'])
        self.assertNotIn('No matching', answered['reply'])
        self.assertIsNone(answered['effect'])
        compound = self.turn('why no results and delete them', context=first['context']).json()
        self.assertNotEqual(compound['kind'], 'results')
        self.assertIsNone(compound['effect'])

    def test_text_union_dedup_reasons_and_authored_first_order(self):
        response = self.turn('帮我找包含“海边”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['version'], 2)
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters'], {'media': ['image'], 'text': '海边'})
        ids = [item['id'] for item in body['items']]
        # Family notes and edited captions rank before generated captions;
        # each asset appears once even when both source types match.
        self.assertEqual(ids, ['103', '101'])
        by_id = {item['id']: item for item in body['items']}
        self.assertEqual({reason['source'] for reason in by_id['101']['match_reasons']},
                         {'photo_memory', 'edited_caption'})
        self.assertEqual(by_id['101']['match_reasons'][0]['revision'], 1)
        self.assertTrue(all({'source', 'source_id'} <= set(reason)
                            for item in body['items'] for reason in item['match_reasons']))
        self.assertNotIn('Family beach visit', response.text)
        self.assertNotIn('在海边玩', response.text)

    def test_literal_query_tokens_are_prepared_once_per_search_and_never_shared_between_turns(self):
        from app.access import search_text
        original = search_text._tokens
        for words, phrase, expected in (
                ('找包含“海边”的照片', '海边', ['103', '101']),
                ('找包含“海边”的照片', '海边', ['103', '101']),
                ('find photos containing "Family beach"', 'family beach', ['101'])):
            with patch.object(search_text, '_tokens', wraps=original) as calls:
                response = self.turn(words)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([item['id'] for item in response.json()['items']], expected)
            self.assertEqual(sum(call.args == (phrase,) for call in calls.call_args_list), 1)
            self.assertNotIn('_entry', response.text)
            self.assertNotIn('token_coverage', response.text)

    def test_two_character_unicode_text_and_quoted_mixed_language_phrase(self):
        chinese = self.turn('找包含“海边”的照片')
        self.assertEqual(chinese.status_code, 200, chinese.text)
        self.assertEqual(chinese.json()['filters']['text'], '海边')
        self.assertEqual([item['id'] for item in chinese.json()['items']], ['103', '101'])

        english = self.turn('please find photos containing "Family beach"')
        self.assertEqual(english.status_code, 200, english.text)
        self.assertEqual(english.json()['filters']['text'], 'Family beach')
        self.assertEqual([item['id'] for item in english.json()['items']], ['101'])
        self.assertEqual({reason['source'] for reason in english.json()['items'][0]['match_reasons']},
                         {'photo_memory', 'edited_caption'})

    def test_quoted_reviewed_person_name_remains_a_literal_text_filter(self):
        response = self.turn('找包含“示例儿童”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters']['text'], '示例儿童')
        # Quoted content is kept as a literal phrase and is not reinterpreted
        # as an identity constraint merely because it equals a reviewed name.
        self.assertNotIn('people', body['filters'])
        self.assertEqual([item['id'] for item in body['items']], ['101'])

    def test_noun_only_scene_keeps_both_people_and_date_without_relaxing_unknown_conditions(self):
        response = self.turn('找示例儿童和示例成人在海边的照片')
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result['kind'], 'results')
        self.assertEqual(result['filters'], {'media': ['image'], 'text': '海边',
            'people': {'ids': ['301', '302'], 'match': 'all'}})
        self.assertEqual([item['id'] for item in result['items']], ['103'])
        dated = self.turn('找2032年9月示例儿童和示例成人在海边的照片').json()
        self.assertEqual(dated['filters']['date'], {'from': '2032-09-01', 'to': '2032-09-30'})
        self.assertEqual(dated['filters']['people'], result['filters']['people'])
        self.assertEqual(dated['filters']['text'], '海边')
        known = self.turn('找示例儿童在公园的照片').json()
        self.assertEqual(known['kind'], 'results', known)
        self.assertEqual(known['filters']['tags']['ids'], ['501'])
        self.assertEqual(known['filters']['people']['ids'], ['301'])
        self.assertEqual([item['id'] for item in known['items']], ['103'])
        for words in ('找陌生人物和示例儿童在海边的照片', '找示例儿童不要在海边的照片',
                      '找示例儿童在海边拍摄的照片', '找示例儿童2032年99月在海边的照片',
                      '找示例儿童在未知场景的照片'):
            with self.subTest(words=words):
                refused = self.turn(words).json()
                self.assertEqual(refused['kind'], 'clarification', refused)
                self.assertIsNone(refused['context'])
                self.assertEqual(refused['items'], [])

    def test_ascii_identity_boundaries_allow_chinese_suffix_without_matching_longer_name(self):
        self.assertIn('Synthetic Person 500',
                      name_hits('找Synthetic Person 500的照片', 'Synthetic Person 500'))
        self.assertEqual(name_hits('Annabelle beach photos', 'Ann'), [])
        self.assertIn('Ann', name_hits('Ann beach photos', 'Ann'))

    def test_quoted_date_media_and_negation_are_content_not_silent_filters(self):
        quoted = self.turn('找包含“2032年9月视频”的照片')
        self.assertEqual(quoted.status_code, 200, quoted.text)
        body = quoted.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters'], {'media': ['image'], 'text': '2032年9月视频'})
        self.assertNotIn('date', body['filters'])

        literal_negative = self.turn('找包含“不要海边”的照片')
        self.assertEqual(literal_negative.status_code, 200, literal_negative.text)
        self.assertEqual(literal_negative.json()['kind'], 'results', literal_negative.json())
        self.assertEqual(literal_negative.json()['filters']['text'], '不要海边')

    def test_version_two_capability_and_unknown_header_are_explicit(self):
        path = '/assistant/v1/capabilities?library_id=family-a'
        capabilities = self.client.get(path, headers=self.auth | SEARCH_V2)
        self.assertEqual(capabilities.status_code, 200, capabilities.text)
        self.assertEqual(capabilities.json()['version'], 2)
        self.assertEqual(capabilities.json()['search']['version'], 2)
        self.assertEqual(capabilities.json()['search']['text_sources'],
                         ['current_caption', 'photo_memory'])

        rejected = self.client.post('/assistant/v1/turns',
            json={'library_id': 'family-a', 'text': '找照片', 'context': None},
            headers=self.auth | {'X-PhotoHouse-Search-Version': '3'})
        self.assertEqual(rejected.status_code, 400, rejected.text)

    def date_media_index(self):
        with self.connection() as db:
            source = d.projected_source('family-a', lambda sql, args: db.execute(sql, args).fetchall(),
                                        ('date', 'media'))
        record = asdict(self.index)
        record.update(enabled=('date', 'media'), people=(), pinned_ids=(), assignments=(),
                      places=(), regions=(), source_digest=d.digest(source))
        return ProjectedIndex(**record)

    def test_projected_media_date_index_still_uses_current_caption_text(self):
        self.install(self.date_media_index())
        response = self.turn('找包含“Family beach”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters'], {'media': ['image'], 'text': 'Family beach'})
        self.assertEqual([item['id'] for item in body['items']], ['101'])

    def test_lexical_provenance_follows_hard_filters_but_binding_includes_all_scoped_captions(self):
        self.install(self.date_media_index())
        caption_digests = []
        digest = d.digest

        def record_digest(value):
            if type(value) is tuple and len(value) == 7:
                caption_digests.append(value[0])
            return digest(value)

        with patch.object(d, 'digest', side_effect=record_digest):
            response = self.turn('find photos from 2032-09-02 containing "海边"')
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual([item['id'] for item in result['items']], ['103'])
        self.assertEqual(set(caption_digests), {2})
        reasons = result['items'][0]['match_reasons']
        self.assertIn({'source': 'generated_caption', 'source_id': '2',
                       'revision': digest((2, 103, '海边 at sunset', 16, 16, 0, 0))}, reasons)

        followup = self.turn('只看视频', context=result['context'])
        self.assertEqual(followup.status_code, 200, followup.text)
        self.assertEqual(followup.json()['filters'], {**result['filters'], 'media': ['video']})
        self.assertEqual(followup.json()['items'], [])

        # This caption failed the date predicate, but its edit still makes the
        # prior result stale because the reviewed scope includes the asset.
        self.mutate("UPDATE captions SET text='edited after result' WHERE id=1")
        stale = self.turn('只看视频', context=result['context'])
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertNotIn('edited after result', stale.text)

    def test_interrupted_caption_provenance_does_not_publish_or_bypass_reauthorization(self):
        engine = SearchRuntime(self.discovery_runtime)
        cancelled = False
        digest = d.digest

        def interrupt_at_caption(value):
            nonlocal cancelled
            if type(value) is tuple and len(value) == 7:
                cancelled = True
            return digest(value)

        with engine.turn_scope():
            scope = engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
            values = {'binding': scope['binding'], 'filters': {'text': '海边', 'media': ['image']}}
            with patch.object(d, 'digest', side_effect=interrupt_at_caption):
                with self.assertRaises(d.DiscoveryCancelled):
                    engine.call('search', TOKEN, 'family-a', lambda: cancelled, values)

            result = engine.call('search', TOKEN, 'family-a', lambda: False, values)
            self.assertEqual([item['id'] for item in result['items']], ['103', '101'])
            for item in result['items']:
                self.assertEqual(len(item['match_reasons']), 2)

            self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            with self.assertRaises(AccessDenied):
                engine.call('search', TOKEN, 'family-a', lambda: False, values)

    def test_projected_search_refines_at_row_limit_and_explains_unavailable_text(self):
        self.mutate("UPDATE assets SET taken_at='2032-09-03' WHERE id=102")
        index = self.date_media_index()
        self.install(index, budget=d.ReadBudget(rows=len(index.scope_ids)))
        context = None
        for words, media, ids in (('find photos in September 2032', 'image', ['103', '101']),
                                  ('only videos', 'video', ['102'])):
            response = self.turn(words, context=context)
            self.assertEqual(response.status_code, 200, response.text)
            result = response.json()
            self.assertEqual(result['kind'], 'results', result)
            self.assertEqual(result['filters'], {'media': [media],
                'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
            self.assertEqual([item['id'] for item in result['items']], ids)
            self.assertEqual(result['total'], len(ids))
            context = result['context']

        planner = Mock()
        self.app.state.assistant_intent_planner = planner
        for words, version, message in (
            ('find photos containing "Family beach"', '2', 'too large to check all captions'),
            ('找包含“Family beach”的照片', '2', '无法完整检查照片说明和留言'),
            ('find photos playing in snow', '3', 'too large to check all captions'),
        ):
            with self.subTest(version=version, words=words):
                response = self.client.post('/assistant/v1/turns',
                    json={'library_id': 'family-a', 'text': words, 'context': None},
                    headers=self.auth | {'X-PhotoHouse-Search-Version': version})
                self.assertEqual(response.status_code, 200, response.text)
                result = response.json()
                self.assertEqual(result['kind'], 'clarification', result)
                self.assertIn(message, result['reply'])
                self.assertEqual(result['items'], [])
                self.assertIsNone(result['context'])
                self.assertIsNone(result['effect'])
        planner.propose.assert_not_called()

        runtime = SearchRuntime(self.discovery_runtime)
        with self.assertRaises(d.DiscoveryInvalid):
            runtime.call('search', TOKEN, 'family-a', lambda: False,
                         {'binding': context['binding'], 'filters': {'text': 'Family beach'}})
        with self.assertRaises(d.DiscoverySourceRowLimit):
            runtime.call('readiness', TOKEN, 'family-a', lambda: False, {})

    def test_notes_exceeding_row_limit_invalidate_a_complete_text_context(self):
        index = self.date_media_index()
        # The assets, three captions and one live note fit exactly.
        self.install(index, budget=d.ReadBudget(rows=len(index.scope_ids) + 4))
        self.mutate("UPDATE access_stories SET deleted=1 WHERE id='note-103'")
        text_query = 'find photos containing "Family beach"'
        response = self.turn(text_query)
        self.assertEqual(response.status_code, 200, response.text)
        full = response.json()
        self.assertEqual([item['id'] for item in full['items']], ['101'])

        self.mutate("UPDATE access_stories SET deleted=0 WHERE id='note-103'")
        expired = self.turn('describe these results', context=full['context'])
        self.assertEqual(expired.status_code, 409, expired.text)
        self.assertEqual(self.turn(text_query).json()['kind'], 'clarification')
        reduced = self.turn('find photos in September 2032').json()
        self.assertEqual(reduced['total'], 2, reduced)

        self.mutate("UPDATE access_stories SET deleted=1 WHERE id='note-103'")
        expired = self.turn('only videos', context=reduced['context'])
        self.assertEqual(expired.status_code, 409, expired.text)
        self.assertEqual(self.turn(text_query).json()['context'], full['context'])

    def test_row_limit_in_reviewed_source_still_returns_unavailable(self):
        self.install(self.index, budget=d.ReadBudget(rows=len(self.index.scope_ids)))
        response = self.turn('find photos in September 2032')
        self.assertEqual(response.status_code, 503, response.text)

    def test_people_any_all_text_date_and_media_remain_joint_hard_filters(self):
        together = self.turn('找示例儿童和示例成人一起在海边玩的2032年9月照片')
        self.assertEqual(together.status_code, 200, together.text)
        all_body = together.json()
        self.assertEqual(all_body['kind'], 'results', all_body)
        self.assertEqual(all_body['filters'], {
            'date': {'from': '2032-09-01', 'to': '2032-09-30'},
            'media': ['image'], 'people': {'ids': ['301', '302'], 'match': 'all'},
            'text': '海边'})
        self.assertEqual([item['id'] for item in all_body['items']], ['103'])

        either = self.turn('找示例儿童或示例成人在海边玩的2032年9月照片')
        self.assertEqual(either.status_code, 200, either.text)
        any_body = either.json()
        self.assertEqual(any_body['kind'], 'results', any_body)
        self.assertEqual(any_body['filters']['people'], {'ids': ['301', '302'], 'match': 'any'})
        self.assertEqual([item['id'] for item in any_body['items']], ['103', '101'])

        # Existing v60 clients must also keep a conjunction as all, rather
        # than newly accepting Chinese 和 and executing a broader any query.
        legacy = self.turn('找示例儿童和示例成人的照片', v2=False)
        self.assertEqual(legacy.status_code, 200, legacy.text)
        self.assertEqual(legacy.json()['filters']['people'], {'ids': ['301', '302'], 'match': 'all'})
        self.assertEqual([item['id'] for item in legacy.json()['items']], ['103'])

    def test_ambiguous_unknown_and_negated_constraints_clarify_without_results(self):
        shared = ReviewedPerson('family-a', '303', 'Other Person', ('示例儿童',), True)
        self.install(replace(self.index, people=self.index.people + (shared,)))
        for words in ('找示例儿童的照片', '找不存在人物在海边玩的照片',
                      '找不要含“海边”的照片'):
            with self.subTest(words=words):
                response = self.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertIn(body['kind'], ('clarification', 'unsupported'), body)
                self.assertEqual(body['items'], [])
                self.assertIsNone(body['context'])
                self.assertIsNone(body['effect'])

    def test_library_alias_does_not_supply_a_users_personal_kinship_mapping(self):
        child, adult = self.index.people
        self.install(replace(self.index, people=(child, replace(adult, aliases=adult.aliases + ('妈妈', 'my mother')))))
        for phrase in ('找妈妈的照片', 'find photos of my mother'):
            with self.subTest(phrase=phrase):
                response = self.turn(phrase)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()['kind'], 'clarification', response.json())
                self.assertEqual(response.json()['items'], [])
        # A literal word in quoted content remains searchable without making
        # any relationship/identity assertion.
        response = self.turn('找包含“妈妈”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['kind'], 'results', response.json())
        self.assertEqual(response.json()['filters'], {'media': ['image'], 'text': '妈妈'})

    def test_roster_over_500_is_resolved_in_one_authorized_candidate_read(self):
        people = list(self.index.people)
        people.extend(ReviewedPerson('family-a', str(1000 + number),
                                     f'Synthetic Person {number}', (), True)
                      for number in range(501))
        self.install(replace(self.index, people=tuple(people)))
        self.trace.clear()
        response = self.turn('找Synthetic Person 500的照片')
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters']['people'], {'ids': ['1500'], 'match': 'any'})
        people_reads = [sql for sql in self.trace if 'FROM face_detections' in sql]
        # One whole-roster resolution read and one read for final source-digest
        # revalidation; unlike facet pagination, this count is constant-sized.
        self.assertEqual(len(people_reads), 2, people_reads)

    def test_note_edit_delete_and_scope_changes_invalidate_context(self):
        initial = self.turn('找包含“Family beach visit”的照片')
        self.assertEqual(initial.status_code, 200, initial.text)
        context = initial.json()['context']
        self.assertIsNotNone(context)

        self.mutate("UPDATE access_stories SET text='mountain trip',revision=2 WHERE id='note-101'")
        stale = self.turn('介绍这些结果', context=context)
        self.assertEqual(stale.status_code, 409, stale.text)
        current = self.turn('找包含“Family beach visit”的照片')
        self.assertEqual(current.status_code, 200, current.text)
        self.assertEqual(current.json()['items'], [])

        initial = self.turn('找包含“children picnic”的照片')
        self.assertEqual(initial.status_code, 200, initial.text)
        self.assertEqual([item['id'] for item in initial.json()['items']], ['103'])
        context = initial.json()['context']
        self.mutate("UPDATE access_stories SET deleted=1,revision=2 WHERE id='note-103'")
        stale = self.turn('介绍这些结果', context=context)
        self.assertEqual(stale.status_code, 409, stale.text)
        current = self.turn('找包含“children picnic”的照片')
        self.assertEqual(current.status_code, 200, current.text)
        self.assertEqual(current.json()['items'], [])

    def test_parent_scope_foreign_rows_and_revoked_membership_never_leak(self):
        self.mutate('''INSERT INTO access_stories
            (id,asset_id,library_id,author_id,revision,title,text,updated_at,deleted)
            VALUES('foreign-parent',101,'family-b','foreign',1,'foreign title','foreign-only-phrase',?,0)''', (NOW,))
        response = self.turn('找包含“foreign-only-phrase”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['total'], 0)
        self.assertNotIn('foreign title', response.text)
        self.assertFalse(response.json()['items'])

        self.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
        denied = self.turn('找包含“海边”的照片')
        self.assertEqual(denied.status_code, 401, denied.text)

    def test_hidden_or_moved_assets_and_stale_reviewed_index_fail_closed(self):
        first = self.turn('找包含“海边”的照片')
        self.assertEqual(first.status_code, 200, first.text)
        for sql in ("UPDATE assets SET status='hidden' WHERE id=101",
                    "UPDATE access_asset_libraries SET library_id='family-b' WHERE asset_id=101"):
            with self.subTest(sql=sql):
                self.mutate(sql)
                changed = self.turn('介绍这些结果', context=first.json()['context'])
                self.assertEqual(changed.status_code, 409, changed.text)
                self.mutate("UPDATE assets SET status='active' WHERE id=101")
                self.mutate("UPDATE access_asset_libraries SET library_id='family-a' WHERE asset_id=101")

    def test_v1_default_shape_and_v2_text_context_downgrade_are_separate(self):
        legacy = self.turn('找去年视频', v2=False)
        self.assertEqual(legacy.status_code, 200, legacy.text)
        self.assertEqual(legacy.json()['version'], 1)
        self.assertNotIn('match_reasons', legacy.text)

        modern = self.turn('找包含“海边”的照片')
        self.assertEqual(modern.status_code, 200, modern.text)
        self.assertEqual(modern.json()['version'], 2)
        downgraded = self.turn('介绍这些结果', context=modern.json()['context'], v2=False)
        # The v1 reader's binding omits the v2 text projection, so it refuses
        # the frozen v2 context before attempting the v1 query.
        self.assertEqual(downgraded.status_code, 409, downgraded.text)

    def test_search_reads_current_sources_without_private_assistant_journals(self):
        self.trace.clear()
        response = self.turn('找包含“海边”的照片')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(any('FROM access_stories' in sql for sql in self.trace))
        self.assertTrue(any('FROM captions' in sql for sql in self.trace))
        journal_tables = ('assistant_journal', 'assistant_workspace', 'assistant_turn',
                          'assistant_exchange', 'assistant_receipt')
        self.assertFalse(any(any(table in sql.casefold() for table in journal_tables)
                             for sql in self.trace))

    def test_refinement_and_open_use_the_current_ranked_text_context(self):
        found = self.turn('找包含“海边”的照片').json()
        opened = self.turn('打开第二个', context=found['context'])
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(opened.json()['effect'], {'type': 'open_asset', 'asset_id': '101'})
        refined = self.turn('只看示例成人去年九月的', context=found['context'])
        self.assertEqual(refined.status_code, 200, refined.text)
        body = refined.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters']['text'], '海边')
        self.assertEqual(body['filters']['people'], {'ids': ['302'], 'match': 'any'})
        self.assertEqual(body['filters']['date'], {'from': '2032-09-01', 'to': '2032-09-30'})
        self.assertEqual([item['id'] for item in body['items']], ['103'])
        # Even a forged client-visible order cannot redirect the open effect.
        changed = dict(found['context'], visible_ids=['101', '103'])
        refused = self.turn('打开第二个', context=changed)
        self.assertEqual(refused.status_code, 409, refused.text)

    def test_pagination_deduplicates_and_preserves_authored_first_order(self):
        from app.access.assistant_search import AssistantSearchReads
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute('PRAGMA foreign_keys=ON')
            for aid in range(401, 423):
                db.execute("INSERT INTO assets VALUES(?, 'synthetic', 'active', 'image/jpeg', 8,8,NULL,NULL)", (aid,))
                db.execute("INSERT INTO access_asset_libraries VALUES(?, 'family-a')", (aid,))
                db.execute("INSERT INTO captions VALUES(?,?, '海边',0,0)", (aid, aid))
            db.commit()
            index = reviewed(AccessService(db, clock=lambda: NOW))
        self.install(index)
        with self.connection() as db:
            reader = AssistantSearchReads(AccessService(db, clock=lambda: NOW),
                                         MemoryIndexProvider((index,)), d.ReadBudget())
            binding = reader.entities(TOKEN, 'family-a', words='找照片')['binding']
            first = reader.search(TOKEN, 'family-a', binding=binding,
                                  filters={'text': '海边', 'media': ['image']}, page_size=5)
            second = reader.search(TOKEN, 'family-a', binding=binding,
                                   filters={'text': '海边', 'media': ['image']},
                                   page=2, page_size=5, fingerprint=first['fingerprint'])
        self.assertEqual(first['total'], 24)
        self.assertTrue(first['has_more'])
        self.assertEqual([item['id'] for item in first['items']], ['103', '101', '422', '421', '420'])
        self.assertEqual([item['id'] for item in second['items']], ['419', '418', '417', '416', '415'])

    def test_unrelated_private_workspace_endpoints_do_not_accept_the_new_search_contract(self):
        for endpoint in ('saved-memory-capabilities',
                         'saved-memory-followup-capabilities', 'saved-memory-reader-capabilities'):
            with self.subTest(endpoint=endpoint):
                response = self.client.get('/assistant/workspace/v1/' + endpoint + '?library_id=family-a',
                                           headers=self.auth | SEARCH_V2)
                self.assertEqual(response.status_code, 400, response.text)


if __name__ == '__main__':
    unittest.main()
