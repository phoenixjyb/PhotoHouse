"""Bounded, private relevance evaluation for the local assistant search CLI.

This module accepts expected behavior and private queries from its caller, runs
the ordinary read-only assistant turn against a bound SearchRuntime, and returns
only aggregate metrics and per-case check outcomes. It has no persistence or
media/speech path.
"""
import json
import math
import re
import statistics
import time

from . import discovery as d

_CASE_ID = re.compile(r'[A-Za-z0-9_-]{1,64}', re.ASCII)
_EXPECT_FIELDS = frozenset(('kind', 'filters', 'top_ids', 'relevant_ids',
                            'eligible_ids', 'absent_ids', 'total', 'effect'))
_KINDS = frozenset(('results', 'open', 'clarification', 'unsupported'))
_REPORT_FIELDS = ('kind', 'filters', 'top_ids', 'relevant_ids', 'eligible_ids',
                  'absent_ids', 'total', 'effect')
_LANGUAGES = frozenset(('en', 'zh', 'mixed', 'unassigned'))
_CATEGORIES = frozenset(('person', 'date', 'text', 'scene', 'followup', 'no_match'))


def _invalid():
    raise d.DiscoveryInvalid()


def _json_value(value, *, depth=0, budget=None):
    """Bound expected filter/effect JSON without interpreting its authority."""
    if budget is None:
        budget = [512]
    budget[0] -= 1
    if budget[0] < 0 or depth > 8:
        _invalid()
    if value is None or type(value) in (bool, int):
        return
    if type(value) is float:
        if not math.isfinite(value):
            _invalid()
        return
    if type(value) is str:
        try:
            if len(value.encode('utf-8')) > 4096:
                _invalid()
        except UnicodeError:
            _invalid()
        return
    if type(value) is list:
        if len(value) > 128:
            _invalid()
        for item in value:
            _json_value(item, depth=depth + 1, budget=budget)
        return
    if type(value) is dict:
        if len(value) > 64:
            _invalid()
        for key, item in value.items():
            if type(key) is not str:
                _invalid()
            _json_value(key, depth=depth + 1, budget=budget)
            _json_value(item, depth=depth + 1, budget=budget)
        return
    _invalid()


def _bounded_object(value, *, allow_none=False):
    if value is None and allow_none:
        return
    if type(value) is not dict:
        _invalid()
    _json_value(value)
    try:
        packed = json.dumps(value, ensure_ascii=True, separators=(',', ':'), allow_nan=False).encode('ascii')
    except (ValueError, TypeError, UnicodeError, RecursionError):
        _invalid()
    if len(packed) > 16384:
        _invalid()


def _expected_ids(value, *, required=False, maximum=100):
    if type(value) is not list or (required and not value) or len(value) > maximum:
        _invalid()
    for ident in value:
        d.identifier(ident)
    if len(set(value)) != len(value):
        _invalid()


def _validate_envelope(document):
    if type(document) is not dict or set(document) != {'version', 'cases'}:
        _invalid()
    if type(document['version']) is not int or document['version'] not in (1, 2):
        _invalid()
    version = document['version']
    cases = document['cases']
    if type(cases) is not list or not 1 <= len(cases) <= 100:
        _invalid()

    validated = []
    seen = set()
    for raw in cases:
        allowed_case_fields = {'id', 'text', 'expect', 'after'}
        if version == 2:
            allowed_case_fields |= {'language', 'category'}
        if type(raw) is not dict or set(raw) - allowed_case_fields or not {'id', 'text', 'expect'} <= set(raw):
            _invalid()
        ident = raw['id']
        if type(ident) is not str or _CASE_ID.fullmatch(ident) is None or ident in seen:
            _invalid()
        seen.add(ident)
        try:
            words = d.text(raw['text'], 1024)
        except d.DiscoveryInvalid:
            raise
        expected = raw['expect']
        if type(expected) is not dict or 'kind' not in expected or set(expected) - _EXPECT_FIELDS:
            _invalid()
        if type(expected['kind']) is not str or expected['kind'] not in _KINDS:
            _invalid()
        if 'filters' in expected:
            _bounded_object(expected['filters'], allow_none=True)
        if 'effect' in expected:
            _bounded_object(expected['effect'], allow_none=True)
        if 'top_ids' in expected:
            _expected_ids(expected['top_ids'], maximum=20)
            if not expected['top_ids'] and 'total' in expected and expected['total'] != 0:
                _invalid()
        if 'relevant_ids' in expected:
            _expected_ids(expected['relevant_ids'], required=True, maximum=20)
        if 'eligible_ids' in expected:
            _expected_ids(expected['eligible_ids'], maximum=100)
        if 'absent_ids' in expected:
            _expected_ids(expected['absent_ids'], maximum=100)
        if 'total' in expected:
            if type(expected['total']) is not int or not 0 <= expected['total'] <= d.MAX_ID:
                _invalid()
        if version == 2 and raw.get('category') == 'no_match':
            if expected['kind'] != 'results' or expected.get('total') != 0:
                _invalid()
        after = raw.get('after')
        if 'after' in raw:
            if type(after) is not str or after not in seen - {ident}:
                _invalid()
        case = {'id': ident, 'text': words, 'expect': expected,
                **({'after': after} if 'after' in raw else {})}
        if version == 2:
            if 'language' in raw:
                if type(raw['language']) is not str or raw['language'] not in _LANGUAGES:
                    _invalid()
                case['language'] = raw['language']
            if 'category' in raw:
                if type(raw['category']) is not str or raw['category'] not in _CATEGORIES:
                    _invalid()
                case['category'] = raw['category']
        validated.append(case)
    return version, validated


def _percentile(values, fraction):
    """Nearest-rank percentile over bounded, finite local elapsed values."""
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]


def _cohort_metrics(pairs):
    elapsed = [report['elapsed_ms'] for _, report in pairs
               if not report.get('dependency_failed', False)]
    relevant = [report for _, report in pairs if 'hit_at_5' in report]
    hits = sum(report['hit_at_5'] for report in relevant)
    denominator = len(relevant)
    filter_checks = [report['checks']['filters'] for _, report in pairs
                     if 'filters' in report['checks']]
    absence_checks = [report['checks']['absent_ids'] for _, report in pairs
                      if 'absent_ids' in report['checks']]
    eligibility_checks = [report['checks']['eligible_ids'] for _, report in pairs
                          if 'eligible_ids' in report['checks']]
    no_match = [report for case, report in pairs if case.get('category') == 'no_match']
    return {
        'denominator': len(pairs),
        'passed_count': sum(report['passed'] for _, report in pairs),
        'failed_count': sum(not report['passed'] for _, report in pairs),
        'no_match_count': len(no_match),
        'confirmed_no_match_count': sum(report['passed'] for report in no_match),
        'no_match_false_positive_count': sum(report.get('no_match_false_positive', False)
                                             for report in no_match),
        'no_match_inconclusive_count': sum(report.get('no_match_inconclusive', False)
                                           for report in no_match),
        'clarification_count': sum(report.get('clarified', False) for _, report in pairs),
        'failed_dependency_count': sum(report.get('dependency_failed', False) for _, report in pairs),
        'hard_filter_checked_count': len(filter_checks),
        'hard_filter_failed_count': sum(not passed for passed in filter_checks),
        'absence_checked_count': len(absence_checks),
        'absence_failed_count': sum(not passed for passed in absence_checks),
        'hard_filter_eligibility_checked_count': len(eligibility_checks),
        'hard_filter_violation_count': sum(not passed for passed in eligibility_checks),
        'relevance_denominator': denominator,
        'hit_at_5_count': hits,
        'hit_at_5': hits / denominator if denominator else None,
        'labeled_recall_at_5': (sum(report['labeled_recall_at_5'] for report in relevant) / denominator
                                if denominator else None),
        'mrr_at_20': (sum(report['reciprocal_rank_at_20'] for report in relevant) / denominator
                      if denominator else None),
        'executed_count': len(elapsed),
        'latency_sample_count': len(elapsed),
        'elapsed_ms_median': statistics.median(elapsed) if elapsed else None,
        'elapsed_ms_p95': _percentile(elapsed, .95),
    }


def _dialogue_metrics(cases, reports):
    """Measure linked turns, even when the optional category label is absent."""
    parents = {case['after'] for case in cases if 'after' in case}
    turns = {'initial': [], 'followup': []}
    prefixes = {}
    endings = []
    for case, report in zip(cases, reports):
        parent = case.get('after')
        turns['initial' if parent is None else 'followup'].append((case, report))
        # Validation requires every dependency to precede its children.
        depth, passed_before = (0, True) if parent is None else prefixes[parent]
        passed = passed_before and report['passed']
        prefixes[case['id']] = depth + 1, passed
        if parent is not None and case['id'] not in parents:
            endings.append((depth + 1, passed, report['passed']))

    metrics = {}
    for name, pairs in turns.items():
        current = _cohort_metrics(pairs)
        metrics[name] = {key: current[key] for key in (
            'denominator', 'passed_count', 'failed_count', 'failed_dependency_count',
            'hard_filter_checked_count', 'hard_filter_failed_count',
            'latency_sample_count', 'elapsed_ms_median', 'elapsed_ms_p95')}
    passed_paths = sum(passed for _, passed, _ in endings)
    metrics['paths'] = {
        'denominator': len(endings),
        'passed_count': passed_paths,
        'failed_count': len(endings) - passed_paths,
        'passed_last_only_count': sum(last and not passed for _, passed, last in endings),
        'longest_turn_count': max((length for length, _, _ in endings), default=0),
    }
    return metrics


def _scorecard(cases, reports):
    """Build fixed-label, content-free cohorts without a pooled score."""
    cohorts = {name: [] for name in ('en', 'zh', 'mixed', 'unassigned')}
    categories = {name: [] for name in (*sorted(_CATEGORIES), 'unassigned')}
    for case, report in zip(cases, reports):
        cohorts[case.get('language', 'unassigned')].append((case, report))
        categories[case.get('category', 'unassigned')].append((case, report))

    result = {name: _cohort_metrics(pairs) for name, pairs in cohorts.items()}
    category_result = {}
    for name, pairs in categories.items():
        metrics = _cohort_metrics(pairs)
        category_result[name] = {key: metrics[key] for key in ('denominator', 'passed_count', 'failed_count')}
    return {
        'cohorts': result,
        'categories': category_result,
        'dialogue': _dialogue_metrics(cases, reports),
        'recall_at_5_note': 'Fraction of supplied relevant IDs retrieved; incomplete labels do not measure population recall.',
    }


def _bound_snapshot(engine, token, library, binding):
    # Calling presentation with the initial readiness binding forces SearchRuntime
    # to recheck membership, source digest and session binding on each boundary.
    result = engine.call('presentation', token, library, lambda: False, {'binding': binding})
    if type(result) is not dict or result.get('version') != 2:
        raise d.DiscoveryUnavailable()


def _readiness_binding(engine, token, library):
    state = engine.call('readiness', token, library, lambda: False, {})
    if (type(state) is not dict or not {'version', 'search_version', 'binding'} <= set(state)
            or type(state['version']) is not int or state['version'] != 1
            or type(state['search_version']) is not int or state['search_version'] != 2
            or not d.hashed(state['binding'])):
        raise d.DiscoveryUnavailable()
    return state['binding']


def _scope_covers_query(result):
    # Current v4 strict ranking verifies every eligible image. With an omission
    # policy, the count is scoped to the same hard filters as this response.
    if 'semantic' not in result:
        return result.get('version') != 4
    semantic = result['semantic']
    if type(semantic) is not dict or semantic.get('coverage') != 'complete_eligible_images':
        return False
    if 'coverage_details' not in semantic:
        return True
    coverage = semantic['coverage_details']
    if type(coverage) is not dict or coverage.get('state') not in ('complete', 'partial'):
        return False
    omitted = coverage.get('matched_omitted_images')
    return type(omitted) is int and omitted == 0


def evaluate_cases(engine, token, library, document, *, clock, monotonic=time.monotonic):
    """Run validated cases through ``assistant._turn`` and emit private-safe metrics.

    A relevance request on a clarification or empty page is a measured miss.
    ``absent_ids`` needs a complete result page and coverage of the query scope.
    Access denial and discovery change/unavailability/busy exceptions intentionally
    pass through unchanged. In those cases no report is returned.
    """
    version, cases = _validate_envelope(document)
    from .assistant import _turn

    binding = _readiness_binding(engine, token, library)
    contexts = {}
    reports = []
    relevant_case_count = 0
    relevant_hit_count = 0
    reciprocal_ranks = []

    for ordinal, case in enumerate(cases, 1):
        previous = None
        dependency_failed = False
        if 'after' in case:
            previous = contexts[case['after']]
            if previous is None:
                dependency_failed = True
            elif type(previous) is not dict:
                _invalid()

        if dependency_failed:
            started = monotonic()
            _bound_snapshot(engine, token, library, binding)
            _bound_snapshot(engine, token, library, binding)
            ended = monotonic()
            if (type(started) not in (int, float) or type(ended) not in (int, float)
                    or not math.isfinite(started) or not math.isfinite(ended) or ended < started):
                _invalid()
            elapsed_ms = (ended - started) * 1000.0
            if not math.isfinite(elapsed_ms):
                _invalid()
            expected = case['expect']
            checks = {'kind': False, 'context_missing': True}
            skipped_case = {'ordinal': ordinal, 'checks': checks, 'passed': False,
                            'elapsed_ms': elapsed_ms, 'result_count': 0}
            if version == 2:
                skipped_case['dependency_failed'] = True
            if 'relevant_ids' in expected:
                checks['relevant_ids'] = False
                relevant_case_count += 1
                reciprocal_ranks.append(0.0)
                skipped_case['hit_at_20'] = False
                skipped_case['reciprocal_rank_at_20'] = 0.0
                if version == 2:
                    skipped_case['hit_at_5'] = False
                    skipped_case['labeled_recall_at_5'] = 0.0
            reports.append(skipped_case)
            contexts[case['id']] = None
            continue

        _bound_snapshot(engine, token, library, binding)
        started = monotonic()
        result = None
        try:
            result = _turn(engine, token, library, case['text'], previous, clock)
        finally:
            _bound_snapshot(engine, token, library, binding)
        ended = monotonic()
        if (type(started) not in (int, float) or type(ended) not in (int, float)
                or not math.isfinite(started) or not math.isfinite(ended) or ended < started):
            _invalid()

        if type(result) is not dict or result.get('kind') not in _KINDS:
            raise d.DiscoveryUnavailable()
        items = result.get('items')
        total = result.get('total')
        if type(items) is not list or type(total) is not int or total < 0:
            raise d.DiscoveryUnavailable()
        item_ids = []
        for item in items[:20]:
            if type(item) is not dict:
                raise d.DiscoveryUnavailable()
            item_ids.append(d.identifier(item.get('id')))
        context = result.get('context')
        contexts[case['id']] = context

        expected = case['expect']
        no_match_case = case.get('category') == 'no_match'
        complete_page = (result['kind'] == 'results' and result.get('has_more') is False
                         and total == len(items) == len(set(item_ids)))
        scope_covered = _scope_covers_query(result) if no_match_case or 'absent_ids' in expected else True
        checks = {}
        checks['kind'] = result['kind'] == expected['kind']
        for field in _REPORT_FIELDS[1:]:
            if field not in expected:
                continue
            if field == 'filters':
                actual = result.get('filters')
                checks[field] = actual == expected[field]
            elif field == 'top_ids':
                wanted = expected[field]
                checks[field] = (not item_ids and total == 0) if not wanted else item_ids[:len(wanted)] == wanted
            elif field == 'relevant_ids':
                relevant_case_count += 1
                # A clarification or empty page is a measured miss, never a
                # vacuous hit and never a reason to discard the rest of the batch.
                first_rank = (next((rank for rank, ident in enumerate(item_ids, 1)
                                    if ident in expected[field]), None)
                              if result['kind'] in ('results', 'open') else None)
                hit = first_rank is not None
                relevant_hit_count += int(hit)
                reciprocal = (1.0 / first_rank) if first_rank is not None else 0.0
                reciprocal_ranks.append(reciprocal)
                checks[field] = hit
            elif field == 'eligible_ids':
                # Similarity ranking must not add an ID outside the supplied
                # complete set permitted by this case's hard constraints.
                eligible = set(expected[field])
                checks[field] = total <= len(eligible) and eligible.issuperset(item_ids)
            elif field == 'absent_ids':
                checks[field] = (complete_page and scope_covered and
                                 all(ident not in item_ids for ident in expected[field]))
            elif field == 'total':
                checks[field] = total == expected[field]
            else:
                checks[field] = result.get('effect') == expected[field]

        if no_match_case:
            checks['complete_empty_page'] = complete_page and total == 0
            checks['complete_search_scope'] = scope_covered
        elapsed_ms = (ended - started) * 1000.0
        if not math.isfinite(elapsed_ms):
            _invalid()
        report_case = {'ordinal': ordinal, 'checks': checks,
                       'passed': all(checks.values()), 'elapsed_ms': elapsed_ms,
                       'result_count': len(item_ids)}
        if 'relevant_ids' in expected:
            report_case['hit_at_20'] = hit
            report_case['reciprocal_rank_at_20'] = reciprocal
            if version == 2:
                hit_at_5 = any(ident in expected['relevant_ids'] for ident in item_ids[:5]) and result['kind'] in ('results', 'open')
                report_case['hit_at_5'] = hit_at_5
                report_case['labeled_recall_at_5'] = (
                    len(set(item_ids[:5]) & set(expected['relevant_ids'])) / len(expected['relevant_ids'])
                    if result['kind'] in ('results', 'open') else 0.0)
        if version == 2:
            report_case['dependency_failed'] = False
            report_case['clarified'] = result['kind'] == 'clarification'
            if no_match_case:
                report_case['no_match_false_positive'] = total > 0 or bool(item_ids)
                report_case['no_match_inconclusive'] = (result['kind'] == 'results' and total == 0
                    and not items and not (complete_page and scope_covered))
        reports.append(report_case)

    passed = sum(case['passed'] for case in reports)
    report = {'version': version, 'case_count': len(reports), 'passed_count': passed,
              'failed_count': len(reports) - passed, 'cases': reports}
    if relevant_case_count:
        report['relevance'] = {
            'evaluated_case_count': relevant_case_count,
            'hit_count': relevant_hit_count,
            'mrr_at_20': sum(reciprocal_ranks) / relevant_case_count,
        }
    if version == 2:
        report['scorecard'] = _scorecard(cases, reports)
    return report
