"""Turn-scoped reuse must preserve fresh authorization and source checks."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'tests/security')]

import test_assistant_joint_search as fixtures
from app.access import discovery as d
from app.access.assistant_search import AssistantSearchReads, SearchRuntime, _TURN_FACTS
from app.access.service import AccessDenied, AccessService
from dataclasses import replace
from app.access.discovery_provider import ReviewedPerson
from phone_discovery_fixture import NOW, TOKEN


class SearchTurnProjectionTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.AssistantJointSearchTests(
            'test_text_union_dedup_reasons_and_authored_first_order')
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)

    def test_month_name_identity_collision_and_oversized_text_clarify_over_http(self):
        self.fixture.install(replace(self.fixture.index, people=(
            ReviewedPerson('family-a', '301', 'May'), self.fixture.index.people[1])))
        for words in ('find photos about May', 'find photos containing "' + 'x' * 513 + '"'):
            with self.subTest(kind='long literal' if len(words)>500 else words):
                response = self.fixture.turn(words)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()['kind'], 'clarification')
                self.assertIsNone(response.json()['context'])
                self.assertEqual(response.json()['items'], [])

    def test_http_turn_builds_facts_once_and_next_turn_rebuilds(self):
        calls = []
        original = AssistantSearchReads._facts

        def counted(reader, *args):
            calls.append(1)
            return original(reader, *args)

        with patch.object(AssistantSearchReads, '_facts', counted):
            first = self.fixture.turn('找包含“海边”的照片')
            self.assertEqual(first.status_code, 200, first.text)
            self.assertEqual(first.json()['kind'], 'results')
            self.assertEqual(len(calls), 1)
            # Entity resolution and result reads still both read fresh source.
            self.assertGreaterEqual(sum('FROM access_stories' in sql
                                        for sql in self.fixture.trace), 2)
            second = self.fixture.turn('只看2032年9月', context=first.json()['context'])
            self.assertEqual(second.status_code, 200, second.text)
            self.assertEqual(second.json()['filters']['text'], '海边')
            self.assertEqual(len(calls), 2)
        self.assertIsNone(_TURN_FACTS.get())
        for internal in ('_asset_id', '_normalized_sources', 'normalized_text', 'quality'):
            self.assertNotIn(internal, second.text)

    def test_structured_pages_count_all_matches_but_only_project_visible_evidence(self):
        engine = SearchRuntime(self.fixture.discovery_runtime, search_version=3)
        seen = []
        original = AssistantSearchReads._content_match

        def counted(reader, row, filters):
            seen.append(row['date'])
            return original(reader, row, filters)

        with engine.turn_scope():
            binding = engine.call('entities', TOKEN, 'family-a', lambda: False,
                                  {'words': 'photos'})['binding']
            args = {'binding': binding, 'page_size': 1, 'filters': {
                'date': {'from': '2032-09-01', 'to': '2032-09-30'}, 'media': ['image'],
                'people': {'ids': ['301'], 'match': 'all'}, 'locations': ['601'],
                'tags': {'ids': ['501', '502'], 'match': 'any'}}}
            with patch.object(AssistantSearchReads, '_content_match', counted):
                for number, expected in enumerate((['103'], ['101'], []), 1):
                    seen.clear()
                    page = engine.call('search', TOKEN, 'family-a', lambda: False,
                                       dict(args, page=number))
                    self.assertEqual(page['total'], 2)
                    self.assertEqual(page['has_more'], number == 1)
                    self.assertEqual([item['id'] for item in page['items']], expected)
                    self.assertEqual(seen, [item['taken_at'] for item in page['items']])
                    if expected:
                        self.assertEqual(page['items'][0]['match_reasons'], [
                            {'source': 'reviewed_person', 'source_id': '301'},
                            {'source': 'capture_date', 'value': page['items'][0]['taken_at']}])
                    args.setdefault('fingerprint', page['fingerprint'])
                    self.assertEqual(page['fingerprint'], args['fingerprint'])
            with patch.object(AssistantSearchReads, '_page_in_source_order', return_value=False):
                reference = engine.call('search', TOKEN, 'family-a', lambda: False, dict(args, page=2))
            self.assertEqual(engine.call('search', TOKEN, 'family-a', lambda: False,
                                         dict(args, page=2)), reference)

    def test_lexical_and_extended_readers_keep_global_ranking_before_paging(self):
        class RankedReader(AssistantSearchReads):
            def _rank(self, found):
                return list(reversed(found))

        runtime = self.fixture.discovery_runtime
        with self.fixture.connection() as db:
            args = (AccessService(db, clock=lambda: NOW), runtime.provider, runtime.budget)
            reader = AssistantSearchReads(*args)
            binding = reader.entities(TOKEN, 'family-a', words='photos')['binding']
            ranked = reader.search(TOKEN, 'family-a', binding=binding,
                                   filters={'text': '海边'}, page_size=1)
            # The highest ID is a generated caption. Authored evidence puts
            # asset 103 ahead of it even when fetching just one card.
            self.assertEqual(ranked['items'][0]['id'], '103')
            self.assertEqual(ranked['total'], 3)
            self.assertTrue(ranked['has_more'])
            extended = RankedReader(*args).search(TOKEN, 'family-a', binding=binding,
                                                  filters={'media': ['image']}, page_size=1)
            self.assertEqual([row['id'] for row in extended['items']], ['101'])
            self.assertEqual(extended['total'], 2)
            self.assertTrue(extended['has_more'])

    def test_turn_defers_only_derived_text_and_upgrades_once_from_fresh_rows(self):
        engine = SearchRuntime(self.fixture.discovery_runtime)
        attach = AssistantSearchReads._attach_text_sources
        with engine.turn_scope(), patch.object(AssistantSearchReads, '_attach_text_sources',
                                               wraps=attach) as project:
            binding = engine.call('entities', TOKEN, 'family-a', lambda: False,
                                  {'words': 'photos'})['binding']

            def search(filters):
                return engine.call('search', TOKEN, 'family-a', lambda: False,
                                   {'binding': binding, 'filters': filters})

            structured = search({'media': ['image']})
            self.assertEqual(structured['total'], 2)
            project.assert_not_called()
            self.assertGreaterEqual(sum('FROM access_stories' in sql for sql in self.fixture.trace), 2)
            lexical = search({'text': 'secret memory phrase'})
            self.assertEqual([item['id'] for item in lexical['items']], ['101'])
            self.assertEqual(lexical['items'][0]['match_reasons'][0]['source'], 'photo_memory')
            self.assertEqual(search({'media': ['image']}), structured)
            self.assertEqual(search({'text': 'secret memory phrase'}), lexical)
            project.assert_called_once()
        self.assertIsNone(_TURN_FACTS.get())

    def test_cancel_during_text_derivation_clears_incomplete_rows(self):
        engine = SearchRuntime(self.fixture.discovery_runtime)

        def interrupted(rows, _source, _check):
            rows['101']['text_sources'] = []
            raise d.DiscoveryCancelled()

        with engine.turn_scope():
            binding = engine.call('entities', TOKEN, 'family-a', lambda: False,
                                  {'words': 'photos'})['binding']
            query = {'binding': binding, 'filters': {'text': 'secret memory phrase'}}
            with patch.object(AssistantSearchReads, '_attach_text_sources', side_effect=interrupted):
                with self.assertRaises(d.DiscoveryCancelled):
                    engine.call('search', TOKEN, 'family-a', lambda: False, query)
            self.assertEqual(_TURN_FACTS.get()[1], {})
            result = engine.call('search', TOKEN, 'family-a', lambda: False, query)
            self.assertEqual([item['id'] for item in result['items']], ['101'])
        self.assertIsNone(_TURN_FACTS.get())

    def test_edited_note_invalidates_binding_even_with_cached_facts(self):
        engine = SearchRuntime(self.fixture.discovery_runtime)
        with engine.turn_scope():
            first = engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
            self.fixture.mutate("UPDATE access_stories SET text='new synthetic content', revision=2 WHERE id='note-101'")
            with self.assertRaises(d.DiscoveryChanged):
                engine.call('search', TOKEN, 'family-a', lambda: False,
                            {'binding': first['binding'], 'filters': {'text': '海边'}})
            current = engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
            self.assertNotEqual(current['binding'], first['binding'])
            result = engine.call('search', TOKEN, 'family-a', lambda: False,
                                 {'binding': current['binding'], 'filters': {'text': 'new synthetic content'}})
            self.assertEqual([item['id'] for item in result['items']], ['101'])
        self.assertIsNone(_TURN_FACTS.get())

    def test_large_library_reuses_only_current_accounting_bytes_and_still_reads_every_time(self):
        from contextlib import closing
        import sqlite3
        from phone_discovery_fixture import reviewed

        with closing(sqlite3.connect(self.fixture.database)) as db, db:
            db.execute('PRAGMA foreign_keys=ON')
            for aid in range(1000, 1260):
                db.execute("INSERT INTO assets VALUES (?, 'fixture', 'active', 'image/jpeg', 8, 8, NULL, '2032-07-05')", (aid,))
                db.execute("INSERT INTO access_asset_libraries VALUES (?, 'family-a')", (aid,))
                db.execute("INSERT INTO captions VALUES (?, ?, 'Panorama 海边', 0, 0)", (aid, aid))
            db.commit()
            self.fixture.install(reviewed(AccessService(db, clock=lambda: NOW)))
        engine = SearchRuntime(self.fixture.discovery_runtime)

        def lookup():
            return engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})

        def search(binding):
            return engine.call('search', TOKEN, 'family-a', lambda: False,
                               {'binding': binding, 'filters': {'text': 'Panorama'}})

        with engine.turn_scope():
            self.fixture.trace.clear()
            binding = lookup()['binding']
            actual = search(binding)
            self.assertEqual(actual['total'], 260)
            self.assertEqual(sum('FROM access_stories' in s for s in self.fixture.trace), 2)
            with patch.object(d._SourceEncoding, 'retain', lambda _, rows, *args: rows):
                self.assertEqual(search(binding), actual)
            for sql, before, after in (
                    ("UPDATE access_stories SET revision=? WHERE id='note-101'", 1, 2),
                    ("UPDATE captions SET text=? WHERE id=1259", 'Panorama 海边', 'new'),
                    ("UPDATE assets SET taken_at=? WHERE id=1001", '2032-07-05', '2032-08-06')):
                with self.subTest(change=sql):
                    self.fixture.mutate(sql, (after,))
                    with self.assertRaises(d.DiscoveryChanged):
                        search(binding)
                    self.fixture.mutate(sql, (before,))
                    self.assertEqual(search(binding), actual)
            self.fixture.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
            with self.assertRaises(AccessDenied):
                search(binding)

    def test_revocation_and_cancellation_still_apply_and_scope_clears_on_error(self):
        engine = SearchRuntime(self.fixture.discovery_runtime)
        with self.assertRaises(AccessDenied):
            with engine.turn_scope():
                engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
                self.fixture.mutate("UPDATE access_memberships SET status='revoked' WHERE account_id='one'")
                with patch.object(engine.runtime.provider, 'get', side_effect=AssertionError('index before authorization')):
                    engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
        self.assertIsNone(_TURN_FACTS.get())
        self.fixture.mutate("UPDATE access_memberships SET status='approved' WHERE account_id='one'")
        with engine.turn_scope():
            engine.call('entities', TOKEN, 'family-a', lambda: False, {'words': 'photos'})
            with self.assertRaises(d.DiscoveryCancelled):
                engine.call('entities', TOKEN, 'family-a', lambda: True, {'words': 'photos'})

    def test_new_bilingual_queries_and_refinements_reach_http_search(self):
        first = self.fixture.turn('Could you show me photographs taken in September 2032 containing "海边"')
        self.assertEqual(first.status_code, 200, first.text)
        body = first.json()
        self.assertEqual(body['kind'], 'results', body)
        self.assertEqual(body['filters'], {'media': ['image'], 'text': '海边',
                         'date': {'from': '2032-09-01', 'to': '2032-09-30'}})
        next_turn = self.fixture.turn('昨天的照片呢', context=body['context']).json()
        self.assertEqual(next_turn['kind'], 'results', next_turn)
        self.assertEqual(next_turn['filters']['text'], '海边')
        self.assertEqual(next_turn['filters']['media'], ['image'])
        self.assertEqual(next_turn['filters']['date']['from'], next_turn['filters']['date']['to'])
        legacy = self.fixture.turn('find photos', v2=False).json()
        fresh = self.fixture.turn('Could you show photographs', context=legacy['context'])
        self.assertEqual(fresh.status_code, 200, fresh.text)
        self.assertEqual(fresh.json()['kind'], 'results')


if __name__ == '__main__':
    unittest.main()
