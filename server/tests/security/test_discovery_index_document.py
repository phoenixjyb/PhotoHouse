"""Canonical index bindings and admission survive immutable tuple reuse."""
from dataclasses import asdict, replace
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))
from app.access import discovery as d, discovery_index as di
from app.access.discovery_index import accepted, DiscoveryIndexRefused, shared_budget
from app.access.discovery_provider import (ReviewedIndex, ProjectedIndex,
    RefreshingPlaceIndex, RefreshingPeopleIndex, ReviewedPerson, ReviewedFace,
    ReviewedPlace, NamedPlace, RegionRule, MemoryIndexProvider)
from app.access.service import AccessService
from phone_discovery_fixture import create, reviewed, TOKEN, NOW


class DiscoveryIndexDocumentTests(unittest.TestCase):
    def test_default_search_allows_slow_reads_and_still_has_a_deadline(self):
        budget = shared_budget(None)
        view = budget.search_view()
        self.assertEqual(view.seconds, 30)
        self.assertIs(view.slots, budget.slots)
        self.assertEqual((view.rows, view.source_bytes, view.index_bytes, view.response_bytes),
                         (100000, 64*1024**2, 4*1024**2, 512*1024))
        clock = [0.0]
        view.clock = lambda: clock[0]
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        with view.attempt(db, lambda: False) as (check, read):
            clock[0] = 6.0
            self.assertEqual(read('SELECT 1', ()), [(1,)])
            clock[0] = 31.0
            with self.assertRaises(d.DiscoveryUnavailable):
                check()

    def test_explicit_search_budget_and_cancellation_are_preserved(self):
        explicit = d.ReadBudget(search_seconds=5)
        self.assertIs(shared_budget(explicit), explicit)
        self.assertEqual(explicit.search_view().seconds, 5)
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        view = shared_budget(None).search_view()
        with self.assertRaises(d.DiscoveryCancelled):
            with view.attempt(db, lambda: True):
                self.fail('cancelled read admitted')

    def indexes(self):
        common = dict(library_id='family-a', revision='1', scope_ids=('101', '102'),
            indexed_ids=('101', '102'), source_digest='a' * 64,
            people=(ReviewedPerson('family-a', '301', '示例 "person"', ('café',), True),),
            pinned_ids=('301',), assignments=(ReviewedFace('201', '101', '301'),),
            places=(ReviewedPlace('family-a', '601', '湖边'), NamedPlace('family-a', '602', 'Home', ('家',))),
            regions=(('101', '601'), ('102', '602')))
        yield ReviewedIndex(**common)
        yield ProjectedIndex(**common)
        rules = (RegionRule('601', -1.0, -1, 1, 1.0), RegionRule('602', -2, 2, 2, 3))
        yield RefreshingPlaceIndex(**(common | dict(people=(), pinned_ids=(), assignments=(),
            enabled=('date', 'locations', 'media'))), region_rules=rules)
        yield RefreshingPeopleIndex(**(common | dict(enabled=('people', 'date', 'locations', 'media'))),
            region_rules=rules, catalog_digest='b' * 64)

    def test_every_accepted_index_shape_retains_exact_canonical_bytes(self):
        for index in self.indexes():
            with self.subTest(kind=type(index).__name__):
                d.validate(index, 'family-a', 100000)
                self.assertEqual(d.packed(d._index_document(index)), d.packed(asdict(index)))

    def test_id_validation_requires_canonical_ascii_and_strict_numeric_order(self):
        class LooksLikeId(str):
            pass

        maximum = str(2**63 - 1)
        valid = ('1', '2', '9', '10', '90', '100', '1000000000000000000', maximum)
        self.assertEqual(d.ids(valid, len(valid), ordered=True), set(valid))
        self.assertEqual(d.ids(valid[::-1], len(valid)), set(valid))
        for value in ('', '0', '01', '-1', '+1', '1 ', '1\n', '１', '1٢', '1²',
                      '9' * 20, str(2**63), '9' * 19, LooksLikeId('1'), 1, True, None):
            with self.subTest(value=repr(value)), self.assertRaises(d.DiscoveryInvalid):
                d.identifier(value)
        for values in (('9', '10', '10'), ('10', '9'), ('3', '11', '10')):
            with self.subTest(values=values), self.assertRaises(d.DiscoveryInvalid):
                d.ids(values, 3, ordered=True)
        with self.assertRaises(d.DiscoveryInvalid):
            d.ids(('2', '1', '2'), 3)
        with self.assertRaises(d.DiscoveryInvalid):
            d.ids(valid, len(valid) - 1, ordered=True)

    def test_equal_but_distinct_id_lists_are_both_validated(self):
        class NonCanonical(str):
            pass

        ids = ('9', '10')
        example = ReviewedIndex('family-a', '1', ids, ids, 'a' * 64)
        self.assertEqual(d.validate(example, 'family-a', 2), ({}, {}))
        for values in ((NonCanonical('9'), '10'), ('9', '11'), ('10', '9')):
            with self.subTest(values=values), self.assertRaises(d.DiscoveryInvalid):
                d.validate(replace(example, indexed_ids=values), 'family-a', 2)

    def test_loader_shares_only_full_identical_catalogues_across_repeated_reads(self):
        for original in self.indexes():
            with self.subTest(kind=type(original).__name__):
                payload = d.packed(asdict(original))
                loaded = accepted(di.index(payload, 2), d.ReadBudget(rows=2))
                self.assertEqual(loaded, original)
                self.assertIs(loaded.indexed_ids, loaded.scope_ids)
                self.assertEqual(d.packed(d._index_document(loaded)), payload)
                # Every read validates the scope. A full catalogue needs only one pass.
                with patch.object(d, 'ids', wraps=d.ids) as checked:
                    for _ in range(2):
                        d.validate(loaded, 'family-a', 2)
                self.assertEqual(sum(c.kwargs.get('ordered', False) for c in checked.call_args_list), 2)

    def test_loaded_partial_catalogues_do_not_expand_or_mask_invalid_rows(self):
        original = ReviewedIndex('family-a', '1', ('9', '10'), ('10',), 'a' * 64)
        loaded = accepted(di.index(d.packed(asdict(original)), 2), d.ReadBudget(rows=2))
        self.assertEqual(loaded.indexed_ids, ('10',))
        self.assertIsNot(loaded.indexed_ids, loaded.scope_ids)
        for scope, selected in (
                (['9', '10'], ['9', '11']), (['9', '10'], ['10', '9']),
                (['9', '10'], ['9', '9']), (['9', '10'], ['9', 10]),
                (['9', '10'], ['9', '10', '11']), (['9', '9'], ['9', '9']),
                (['10', '9'], ['10', '9']), (['9', '010'], ['9', '010'])):
            with self.subTest(scope=scope, selected=selected), self.assertRaises(DiscoveryIndexRefused):
                payload = d.packed(dict(asdict(original), scope_ids=scope, indexed_ids=selected))
                accepted(di.index(payload, 2), d.ReadBudget(rows=2))

    def test_large_index_admission_keeps_exact_byte_threshold_and_validation(self):
        index = next(self.indexes())
        scope = tuple(str(value) for value in range(101, 28115))
        index = replace(index, scope_ids=scope, indexed_ids=scope,
                        regions=tuple((value, '601') for value in scope[:13231]))
        expected = len(d.packed(asdict(index)))
        self.assertIs(accepted(index, d.ReadBudget(index_bytes=expected)), index)
        with self.assertRaises(DiscoveryIndexRefused):
            accepted(index, d.ReadBudget(index_bytes=expected - 1))
        with self.assertRaises(DiscoveryIndexRefused):
            accepted(replace(index, scope_ids=('102', '101')), d.ReadBudget())

    def test_search_and_binding_match_the_prior_serializer_and_source_changes_still_fence(self):
        db = create(sqlite3.connect(':memory:'))
        self.addCleanup(db.close)
        access = AccessService(db, clock=lambda: NOW)
        index = reviewed(access)
        service = d.DiscoveryReads(access, MemoryIndexProvider((index,)), d.ReadBudget(seconds=30))
        with patch.object(d, '_index_document', asdict):
            before = service.facets(TOKEN, 'family-a')
            result = service.search(TOKEN, 'family-a', binding=before['binding'], filters={'media': ['image']})
        self.assertEqual(service.facets(TOKEN, 'family-a'), before)
        self.assertEqual(service.search(TOKEN, 'family-a', binding=before['binding'], filters={'media': ['image']}), result)
        db.execute("UPDATE captions SET text='Changed source' WHERE asset_id=101")
        db.commit()
        with self.assertRaises(d.DiscoveryChanged):
            service.search(TOKEN, 'family-a', binding=before['binding'], filters={'media': ['image']})


if __name__ == '__main__':
    unittest.main()
