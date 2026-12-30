"""Negotiated search-v2, request-time text projection; no persistent index/model.

The discovery artifact keeps its original policy and validation. This separate
projection reads current captions and saved photo notes after authorization,
inside the same transaction and budget. Private conversations are never sources.
"""
from collections import defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
import re

from . import discovery as d
from . import search_text
from . import search_description

_TURN_FACTS = ContextVar("search_turn_facts", default=None)

KINSHIP = frozenset(('妈妈', '妈咪', '爸爸', '母亲', '父亲', '爷爷', '奶奶', '外公', '外婆',
                     '姥姥', '姥爷', '哥哥', '姐姐', '弟弟', '妹妹', '儿子', '女儿', '老公', '老婆',
                     '丈夫', '妻子', '叔叔', '阿姨', '舅舅', '姑姑', 'mom', 'mum', 'mummy',
                     'mother', 'dad', 'daddy', 'father', 'grandma', 'grandpa', 'grandmother',
                     'grandfather', 'sister', 'brother', 'son', 'daughter', 'husband', 'wife'))


def kinship_name(name):
    from .kinship import SELECTORS
    parts = [re.sub(r'^(?:my |our |我的|我们的)', '', d.fold(part.strip()))
             for part in name.split('/')]
    return bool(parts) and all(part in KINSHIP or part in SELECTORS for part in parts)


@dataclass(frozen=True)
class SearchPlan:
    version: int
    filters: dict
    date_basis: str = 'capture'

    def __post_init__(self):
        d.require(type(self.version) is int and self.version in (2, 3) and self.date_basis == 'capture')
        allowed = set(d.FIELDS) | {'text'}
        if self.version == 3:
            allowed.add('descriptive')
        d.require(type(self.filters) is dict and set(self.filters) <= allowed)
        d.require(self.version == 3 or 'descriptive' not in self.filters)


def name_hits(words, label, aliases=(), *, person=False):
    haystack = d.fold(words)
    names = [label, *aliases]
    names += [part.strip() for name in names for part in name.split('/')]
    return [name for name in names if name.strip() and not (person and kinship_name(name)) and (
        re.search(r'(?<![a-z0-9_])' + re.escape(d.fold(name)) + r'(?![a-z0-9_])', haystack)
        if re.fullmatch(r'[\w .-]+', name, flags=re.ASCII) else d.fold(name) in haystack)]


def _speakable_region(label):
    # Some approved labels contain a translated name separated by " / ".
    return (type(label) is str and len(label) <= 80
            and all(part and part[0].isalpha() and all(c.isalpha() or c in ' ·-()（）' for c in part)
                    for part in label.split(' / ')))


class SearchTally:
    """One authorized result set. Never retain identifiers or source rows."""

    def __init__(self, date_scope=None, *, peak=False, durations=False):
        d.require(date_scope in (None, 'all', 'image', 'video'))
        d.require(type(peak) is bool and (not peak or date_scope is not None))
        d.require(type(durations) is bool)
        self.durations = durations
        self.timed = 0
        self.seconds = self.correction = 0.0
        self.longest = self.shortest = None
        self.date_scope = date_scope
        self.counts = {'image': 0, 'video': 0, 'other': 0}
        self.dated = 0
        self.first = self.last = None
        self.first_count = self.last_count = 0
        # Only this question needs per-day counts. Keep the histogram within
        # the existing bounded search and never attach it to a returned card.
        self.per_day = {} if peak else None
        self.peak = self.ties = 0
        self.peak_first = self.peak_last = None

    def observe(self, kind, taken_at, duration_sec=None):
        self.counts[kind] += 1
        if (self.durations and kind == 'video' and type(duration_sec) in (int, float)
                and 0 < duration_sec <= 1e9):
            # Match the pick summary. Sum before rounding and retain lost
            # low bits even if the next clip is longer than the running sum.
            self.timed += 1
            a, b = self.seconds, duration_sec
            self.seconds = a + b
            self.correction += (a - self.seconds) + b if a >= b else (b - self.seconds) + a
            # Use exact durations for comparisons. Round only the spoken
            # answer. Ordinals include photos and clips with no duration.
            if self.longest is None or b > self.longest[0]:
                self.longest = (b, sum(self.counts.values()), 1)
            elif b == self.longest[0]:
                self.longest = (b, self.longest[1], self.longest[2] + 1)
            if self.shortest is None or b < self.shortest[0]:
                self.shortest = (b, sum(self.counts.values()), 1)
            elif b == self.shortest[0]:
                self.shortest = (b, self.shortest[1], self.shortest[2] + 1)
        if self.date_scope is None or self.date_scope not in ('all', kind) or not taken_at:
            return
        # The discovery projection has already validated each timestamp
        # with taken_day. Preserve its recorded day even across UTC offsets.
        day = taken_at[:10]
        self.dated += 1
        if self.per_day is not None:
            count = self.per_day[day] = self.per_day.get(day, 0) + 1
            if count > self.peak:
                self.peak, self.ties = count, 1
                self.peak_first = self.peak_last = day
            elif count == self.peak:
                self.ties += 1
                self.peak_first = min(day, self.peak_first)
                self.peak_last = max(day, self.peak_last)
        if self.first is None or day < self.first:
            self.first = day
            self.first_count = 1
        elif day == self.first:
            self.first_count += 1
        if self.last is None or day > self.last:
            self.last = day
            self.last_count = 1
        elif day == self.last:
            self.last_count += 1

    def finish(self, result):
        if sum(self.counts.values()) != result['total']:
            raise d.DiscoveryChanged()
        value = {**result, '_media_counts': self.counts}
        if self.durations:
            value['_video_duration'] = (self.timed, self.seconds + self.correction)
            value['_video_extremes'] = {'longest': self.longest, 'shortest': self.shortest}
        if self.date_scope is not None:
            total = result['total'] if self.date_scope == 'all' else self.counts[self.date_scope]
            value['_capture_span'] = (total, self.dated, self.first, self.last)
            if self.per_day is not None:
                value['_capture_days'] = len(self.per_day)
                value['_capture_peak'] = (self.peak, self.ties, self.peak_first, self.peak_last)
        return value


class AssistantSearchReads(d.DiscoveryReads):
    def __init__(self, access, provider, budget, *, kinship=None, facts_cache=None,
                 description_enabled=False, text_projection_required=True,
                 allow_structured_on_text_limit=False, defer_text_sources=False):
        super().__init__(access, provider,
                         budget.search_view() if isinstance(budget, d.ReadBudget) else budget)
        d.require(type(description_enabled) is bool)
        d.require(type(text_projection_required) is bool)
        self.kinship = kinship
        self._reuse_accounting_bytes = type(self) is AssistantSearchReads and type(self.budget) is d.ReadBudget
        self._facts_cache = facts_cache
        self.description_enabled = description_enabled
        self._text_projection_required = text_projection_required
        d.require(type(defer_text_sources) is bool and (not defer_text_sources or text_projection_required))
        self._defer_text_sources = defer_text_sources
        self._allow_structured_on_text_limit = allow_structured_on_text_limit
        self._text_source_limited = False
        self._quality_by_id = {}
        self._check = lambda: None
        self._prepared_description = None
        self._prepared_description_key = None
        self._text_query_cache = search_text.TextQueryCache()

    def _extra_source(self, index, source, read, check):
        self._text_source_limited = False
        try:
            # Scope caption IDs before reading current text in primary-key order.
            captions = source['captions'] if 'caption' in index.enabled else read(
                d.SCOPED_TEXT_CAPTIONS_SQL, (index.library_id,))
            # Same child AND parent scope as Stories.search; no history or drafts.
            notes = read('''SELECT s.id,s.asset_id,s.revision,
                CASE WHEN length(CAST(s.title AS BLOB))<=512 THEN s.title END,
                CASE WHEN length(CAST(s.text AS BLOB))<=65536 THEN s.text END,
                s.author_id,s.updated_at
                FROM access_stories s JOIN assets a ON a.id=s.asset_id
                JOIN access_asset_libraries m ON m.asset_id=a.id
                WHERE m.library_id=? AND s.library_id=m.library_id AND s.deleted=0
                AND (a.status='active' OR a.status IS NULL) ORDER BY s.id''', (index.library_id,))
        except d.DiscoverySourceRowLimit:
            if self._allow_structured_on_text_limit is not True:
                raise
            # The reviewed source was fully validated before these reads.
            # Drop both text sources and bind structured results separately.
            captions, notes = [], []
            self._text_source_limited = True
        return {'text_projection_version': 3, 'ranking_policy': search_text.SEARCH_TEXT_POLICY_VERSION,
                'text_captions': captions, 'photo_notes': notes,
                **({'text_source_limited': True} if self._text_source_limited else {}),
                **({'description_policy': search_description.SEARCH_DESCRIPTION_POLICY_VERSION}
                   if self.description_enabled else {}),
                **({'kinship_digest': self.kinship.digest} if self.kinship is not None else {})}

    def _supplemental_search_fields(self):
        if self._text_source_limited:
            return ()
        return ('text', 'descriptive') if self.description_enabled else ('text',)

    def _search_fields(self, index):
        return super()._search_fields(index).union(self._supplemental_search_fields())

    def _normalize_content_filter(self, name, value):
        if name == 'descriptive':
            if not self.description_enabled:
                raise d.DiscoveryInvalid()
            try:
                normalized = search_description.normalize_description(value)
                self._prepared_description = search_description.prepare_description(normalized)
                self._prepared_description_key = normalized
                return normalized
            except ValueError:
                raise d.DiscoveryInvalid() from None
        return super()._normalize_content_filter(name, value)

    def _prepared_facts(self, index, source, people, places, check, binding):
        # Authorization, index/source validation and the complete bounded reads
        # have ALREADY run on every call. Reuse only derived facts for the exact
        # same opaque binding within one turn or one sequential result read.
        self._check = check
        check()
        projection_required = self._text_projection_required
        if type(projection_required) is not bool:
            raise d.DiscoveryUnavailable()
        cache = self._facts_cache
        if (cache is not None and cache.get('binding') == binding
                and cache.get('text_projection_required') is projection_required):
            facts = cache['facts']
            if not cache.get('deferred') or self._defer_text_sources:
                return facts
            # An entity lookup or a structured search ran first. Only now
            # derive lexical evidence from this freshly revalidated source.
            # Cancellation must never publish partially populated rows.
            cache.clear()
            self._attach_text_sources(facts[1], source, check)
        else:
            facts = self._facts(index, source, people, places, check)
        check()
        if self._text_projection_required is not projection_required:
            if cache is not None:
                cache.clear()
            raise d.DiscoveryUnavailable()
        if cache is not None:
            cache.clear()
            cache.update(binding=binding, text_projection_required=projection_required,
                         facts=facts, deferred=self._defer_text_sources)
        return facts

    def _facts(self, index, source, people, places, check):
        projection_required = self._text_projection_required
        if type(projection_required) is not bool:
            raise d.DiscoveryUnavailable()
        assets, rows, facets, coverage = super()._facts(index, source, people, places, check)
        if not projection_required:
            # Raw captions and notes still participate in every fresh source
            # read and binding. Only unused derived provenance is deferred.
            for aid, row in rows.items():
                check()
                row['_asset_id'] = aid
                row['text_sources'] = []
            check()
            return assets, rows, facets, coverage
        if not self._defer_text_sources:
            self._attach_text_sources(rows, source, check)
        return assets, rows, facets, coverage

    @classmethod
    def _attach_text_sources(cls, rows, source, check):
        captions = defaultdict(list)
        for row in source['text_captions']:
            check(); captions[str(row[1])].append(row)
        notes = defaultdict(list)
        for sid, aid, revision, title, content, author, updated in source['photo_notes']:
            check()
            if type(title) is str and type(content) is str:
                notes[str(aid)].append({'source': 'photo_memory', 'source_id': sid,
                    'revision': revision, 'content': title + '\n' + content})
        # The ordinary search action and readiness explicitly consume lazy
        # sources. Preserve eager facts for readers with their own actions.
        eager = cls is not AssistantSearchReads
        for aid, row in rows.items():
            check()
            row['_asset_id'] = aid
            row['text_sources'] = list(notes.get(aid, ()))
            asset_captions = captions.get(aid)
            if asset_captions is not None:
                row['_text_captions'] = asset_captions
                if eager:
                    cls._text_sources(row)

    @staticmethod
    def _text_sources(row):
        """Derive caption provenance only after the candidate passes hard filters."""
        sources = row['text_sources']
        asset_captions = row.get('_text_captions')
        if asset_captions is not None:
            caption = d.current_caption(asset_captions)
            if caption is not None:
                eligible = [r for r in asset_captions if r[2] == caption and r[6] == 0 and r[5] in (0, 1)]
                chosen = max(eligible, key=lambda r: r[5])
                sources.append({'source': 'edited_caption' if chosen[5] == 1 else 'generated_caption',
                    'source_id': str(chosen[0]), 'revision': d.digest(chosen), 'content': caption})
            del row['_text_captions']
        return sources

    def _content_match(self, row, filters):
        has_text_filter = 'text' in filters or 'descriptive' in filters
        if has_text_filter and (self._text_projection_required is not True or self._defer_text_sources):
            # A wrongly configured internal reader must not silently drop a
            # lexical condition or turn it into a broad semantic search.
            raise d.DiscoveryUnavailable()
        if row and has_text_filter and '_normalized_sources' not in row:
            row['_normalized_sources'] = search_text.normalize_sources(self._text_sources(row), self._check)
        text_reasons = []
        text_quality = (0, 0, 0, 0)
        if 'text' in filters:
            text_match, text_reasons, text_quality = search_text.match_text(
                {'text_sources': row.get('_normalized_sources', ())} if row else {}, filters, self._check,
                query_cache=self._text_query_cache)
            if not text_match:
                return False, []
        description_match = True
        description_reasons = []
        description_quality = (0, 0, 0)
        if 'descriptive' in filters:
            prepared = self._prepared_description
            if prepared is None or self._prepared_description_key != filters['descriptive']:
                prepared = search_description.prepare_description(filters['descriptive'])
                self._prepared_description = prepared
                self._prepared_description_key = filters['descriptive']
            description_match, description_reasons, description_quality = search_description.match_prepared_description(
                row.get('_normalized_sources', ()) if row else (), prepared, self._check)
        if not description_match:
            return False, []
        reasons = text_reasons
        if self.description_enabled:
            # Keep the shared reason cap while giving the current hard-filter
            # evidence a place before descriptive and literal text provenance.
            reasons = []
            if row:
                for person in sorted(row['people'] & set(filters.get('people', {}).get('ids', ())), key=int):
                    reasons.append({'source': 'reviewed_person', 'source_id': person})
                if 'date' in filters:
                    reasons.append({'source': 'capture_date', 'value': row['date']})
                for reason in description_reasons + text_reasons:
                    if len(reasons) >= search_description.MAX_MATCH_REASONS:
                        break
                    if reason not in reasons:
                        reasons.append(reason)
            if row and has_text_filter:
                # Literal-only searches keep the existing four-part quality key.
                self._quality_by_id[row['_asset_id']] = (
                    (*description_quality, *text_quality) if 'descriptive' in filters else text_quality)
            return True, reasons[:search_description.MAX_MATCH_REASONS]
        if row:
            if has_text_filter:
                self._quality_by_id[row['_asset_id']] = text_quality
            for person in sorted(row['people'] & set(filters.get('people', {}).get('ids', ())), key=int):
                reasons.append({'source': 'reviewed_person', 'source_id': person})
            if 'date' in filters:
                reasons.append({'source': 'capture_date', 'value': row['date']})
        return True, reasons

    def _plain_refinement(self, words, required, index, facts, context, member, check):
        """Do not treat a reviewed name in a short follow-up as syntax."""
        from .assistant_query_plan import _entity_filters
        words = ' '.join(d.fold(words).split())
        if re.search(r'[\u3400-\u9fff]', words):
            words = words.replace(' ', '')
        entities = self._entity_action(words)(index, facts, context, member, check)
        data, error = _entity_filters(entities)
        if error:
            return False
        groups, labels, enabled = data
        if labels or any(groups.values()) or not required <= enabled:
            return False
        # The public location facet intentionally omits private aliases.
        for place in index.places:
            check()
            aliases = getattr(place, 'aliases', ())
            if aliases and name_hits(words, '', aliases):
                return False
        return True

    def counted_search(self, token, library, *, binding, filters, page, page_size,
                       fingerprint, cancelled, date_scope=None, day_words=None, peak=False, entity_words=None,
                       durations=False):
        """Tally the same authorized matches as a restored context, before slicing."""
        tally = SearchTally(date_scope, peak=peak, durations=durations)
        restore = self._search_action(library, binding, filters, page, page_size, fingerprint,
                                      on_match=tally.observe)

        def action(index, facts, context, member, check):
            result = restore(index, facts, context, member, check)
            if day_words is not None:
                required = {'date'} if date_scope == 'all' else {'date', 'media'}
                # A reply to "which day?" must pass both name checks. Never
                # join operands across a turn boundary into a new alias.
                operands = day_words if type(day_words) is tuple else (day_words,)
                if type(day_words) is tuple:
                    d.require(len(day_words) == 2)
                    required.add('media')
                if all(self._plain_refinement(part, required, index, facts, context, member, check)
                       for part in operands):
                    # A media-only search can include unindexed dates. Only
                    # accept a date filter that recovers every tied match.
                    result['_day_ties'] = {'first': tally.first_count, 'last': tally.last_count}
            return result

        if entity_words is not None:
            # The collision guard above folds whitespace. The planner still
            # gets a separate resolution of the original unquoted wording.
            d.require(day_words is not None and date_scope is not None)
            result = self._run_with_entities(token, library, binding, action, cancelled, entity_words)
        else:
            result = self._run(token, library, binding, action, cancelled)
        return tally.finish(result)

    def search_with_region(self, token, library, *, binding, filters, page_size, fingerprint,
                           asset_id, position, kind, cancelled, region_words=None):
        """Resolve one reviewed region while rechecking the page and any name collisions."""
        d.require(binding is not None and fingerprint is not None and type(page_size) is int
                  and 1 <= page_size <= 20 and kind in (None, 'image', 'video'))
        d.require((type(position) is int and 1 <= position <= page_size) or
                  (position is None and region_words is not None and asset_id is None
                   and type(filters.get('locations')) is list and len(filters['locations']) == 1))
        restore = (self._assistant_asset_action(library, asset_id, binding, fingerprint)
                   if asset_id else self._search_action(library, binding, filters, 1, page_size, fingerprint))

        def action(index, facts, context, member, check):
            result = restore(index, facts, context, member, check)
            _, rows, facets, _ = facts
            if position is not None:
                if position > len(result['items']):
                    raise d.DiscoveryChanged()
                card = result['items'][position - 1]
                if card['kind'] not in ('image', 'video') or (kind and card['kind'] != kind):
                    return result
                regions = rows.get(card['id'], {}).get('locations', ())
            else:
                regions = filters['locations']
            if region_words is not None:
                from .result_explanation import region_period
                # Check the question and each answer separately. A name in
                # any of them must not become a date or form a new alias.
                followup = type(region_words) is tuple
                operands = region_words if followup else (region_words,)
                required = {'media', 'locations'}
                if followup:
                    d.require(2 <= len(operands) <= 3)
                if followup or region_period(region_words) is not None:
                    required.add('date')
                if not all(self._plain_refinement(part, required, index, facts, context, member, check)
                           for part in operands):
                    return result
            # One approved region for this item only. Don't guess between
            # overlapping regions or use captions, aliases or coordinates.
            if len(regions) == 1:
                for place in facets['locations']:
                    check()
                    if place['id'] in regions and place['provenance'] == 'reviewed_region':
                        label = place['label']
                        if _speakable_region(label):
                            result['_reviewed_region'] = {'id': place['id'], 'label': label}
                        break
            return result

        return self._run(token, library, binding, action, cancelled)

    def _page_in_source_order(self, filters):
        # Evidence for structured matches is presentational. Literal,
        # descriptive and semantic readers require global ranking.
        return type(self) is AssistantSearchReads and filters.keys() <= set(d.FIELDS)

    def _rank(self, found):
        self._check()
        # Structured matches already arrive in descending asset-ID order.
        result = search_text.rank_results(found, self._quality_by_id, self._check) if self._quality_by_id else found
        self._check()
        return result

    def _perspective(self):
        if self.kinship is None:
            return None
        person = self.kinship.people[self.kinship.perspective_id]
        return {'label': person['name_zh'] or person['name_en']}

    def _search_presentation(self, facets, filters):
        interpretation = {'date_basis': 'capture', 'perspective': self._perspective()}
        for facet in ('people', 'tags', 'locations'):
            selected = filters.get(facet, []) if facet == 'locations' else filters.get(facet, {}).get('ids', [])
            labels = {row['id']: row['label'] for row in facets[facet]}
            interpretation[facet] = [{'id': ident, 'label': labels[ident]} for ident in selected]
        return {'interpretation': interpretation}

    def presentation(self, token, library, *, binding=None, cancelled=lambda: False):
        return self._run(token, library, binding, lambda index, facts, context, member, check:
            {'version': getattr(self, 'search_version', 2), 'date_basis': 'capture',
             'perspective': self._perspective()}, cancelled)

    def readiness(self, token, library, *, binding=None, cancelled=lambda: False):
        """Aggregate diagnostics from the exact authorized search projection.

        Internal operator read, never a public capability or an identity roster.
        A current source can still have incomplete metadata or a partial index.
        """
        from .search_readiness import build_readiness

        def action(index, facts, context, member, check):
            # Readiness counts lexical evidence for every indexed asset.
            _, rows, _, _ = facts
            for row in rows.values():
                check()
                self._text_sources(row)
            return build_readiness(index, facts, context, self.kinship, check)

        return self._run(token, library, binding, action, cancelled)

    def entities(self, token, library, *, words, binding=None, cancelled=lambda: False):
        return self._run(token, library, binding, self._entity_action(words), cancelled)

    def search_and_entities(self, token, library, *, binding, filters, page, page_size,
                            fingerprint, words, cancelled):
        """Restore a page and resolve a refinement against the same authorized facts.

        Neither lookup needs the planner. Close the read before planning and
        retain the separate bound search (or v3 clarification check) afterwards.
        """
        page_action = self._search_action(library, binding, filters, page, page_size, fingerprint)
        return self._run_with_entities(token, library, binding, page_action, cancelled, words)

    def _run_with_entities(self, token, library, binding, page_action, cancelled, words):
        entity_action = self._entity_action(words)
        entities = {}

        def action(index, facts, context, member, check):
            page_result = page_action(index, facts, context, member, check)
            check()
            entities.update(entity_action(index, facts, context, member, check))
            # Each projection still has its original response budget. _run
            # checks the page independently and enforces the shared deadline.
            if len(d.packed(entities)) > self.budget.response_bytes:
                raise d.DiscoveryUnavailable()
            return page_result

        result = self._run(token, library, binding, action, cancelled)
        return {**result, '_turn_entities': entities}

    def _entity_action(self, words):
        d.text(words, 1024)
        def action(index, facts, context, member, check):
            from .kinship import KinshipUnavailable
            groups = {}; labels = []; ambiguous = False; related = set(); working_words = words
            matched_names = []
            if self.kinship is not None:
                targets, phrases, ambiguous = self.kinship.mentions(words)
                labels.extend(phrases)
                for phrase in phrases: working_words = working_words.replace(phrase, ' ')
                if targets:
                    try:
                        related = self.kinship.catalog_ids(targets, index.people)
                    except KinshipUnavailable:
                        ambiguous = True
                    if 'people' not in index.enabled: ambiguous = True
            for facet, items in facts[2].items():
                hits = []
                for item in items:
                    check()
                    names = name_hits(working_words, item['label'], item.get('aliases', ()), person=facet == 'people')
                    if names:
                        hits.append(item['id']); labels.append(max(names, key=len))
                        # Keep the actual alias-to-ID association inside this
                        # read. People IDs may be sorted or include kinship
                        # matches, so zipping groups with labels is unsafe.
                        matched_names.append((facet, item['id'], labels[-1]))
                if facet == 'people': hits = sorted(set(hits) | related, key=int)
                if len(hits) > 20:
                    ambiguous = True
                groups[facet] = hits[:20]
            # A shared/overlapping alias is never resolved to multiple identities.
            matched_people = [p for p in index.people if p.id in groups['people']]
            for pos, first in enumerate(matched_people):
                first_hits = name_hits(working_words, first.label, first.aliases, person=True)
                for second in matched_people[pos + 1:]:
                    if any(d.fold(a) in d.fold(b) or d.fold(b) in d.fold(a)
                           for a in first_hits for b in name_hits(working_words, second.label, second.aliases, person=True)):
                        ambiguous = True
            return {'binding': context, 'enabled': [*index.enabled, *self._supplemental_search_fields()],
                    'groups': groups, 'labels': labels, 'ambiguous': ambiguous,
                    'matched_names': matched_names,
                    **({'text_source_limited': True} if self._text_source_limited else {}),
                    **self._search_presentation(facts[2], {})}
        return action


class SearchRuntime:
    """Internal adapter selected only by explicit transport negotiation."""
    def __init__(self, runtime, kinship_provider=None, *, search_version=2, intent_planner=None,
                 allow_structured_on_text_limit=True):
        if type(search_version) is not int or search_version not in (2, 3):
            raise ValueError('Supported assistant search versions are 2 and 3')
        self.runtime = runtime
        self.kinship_provider = kinship_provider
        self.search_version = search_version
        self.descriptive_enabled = search_version == 3
        self.intent_planner = intent_planner
        self._allow_structured_on_text_limit = allow_structured_on_text_limit

    @contextmanager
    def turn_scope(self, *, reuse_from=None):
        # A private turn negotiates the engine again after commit. Let that
        # fresh adapter borrow only the enclosing turn's derived rows. A new
        # runtime, graph, planner or projection policy starts empty.
        current = _TURN_FACTS.get()
        borrow = (current is not None and current[0] is reuse_from
                  and type(self) is type(reuse_from) is SearchRuntime
                  and self.runtime is reuse_from.runtime
                  and self.kinship_provider is reuse_from.kinship_provider
                  and self.intent_planner is reuse_from.intent_planner
                  and self.search_version == reuse_from.search_version
                  and self.descriptive_enabled is reuse_from.descriptive_enabled
                  and self._allow_structured_on_text_limit is reuse_from._allow_structured_on_text_limit)
        cache = current[1] if borrow else {}
        marker = _TURN_FACTS.set((self, cache))
        try:
            yield
        finally:
            if not borrow:
                cache.clear()
            _TURN_FACTS.reset(marker)

    def authorize(self, token, library):
        return self.runtime.authorize(token, library)

    def call(self, operation, token, library, cancelled, values):
        from .service import AccessService
        from .kinship import KinshipGraph, KinshipUnavailable
        with self.runtime.access.connection_factory() as connection:
            access = AccessService(connection, clock=self.runtime.access.clock)
            kinship = None; account = None
            if self.kinship_provider is not None:
                # Authenticate BEFORE opening even the private graph file. A
                # provider cannot choose an account/library on a caller's behalf.
                account = access.library_principal(token, library)
                kinship = self.kinship_provider.get(account, library)
                if kinship is not None:
                    if not isinstance(kinship, KinshipGraph): raise KinshipUnavailable()
                    if not kinship.allows(account, library):
                        kinship = None
            entry = _TURN_FACTS.get()
            cache = entry[1] if entry is not None and entry[0] is self else None
            # Avoid deriving per-asset caption and note evidence for a
            # structured query. _run still reads, charges and hashes the
            # complete source before any derived facts can be reused.
            searching = operation in ('search', 'counted_search', 'search_and_entities', 'search_with_region')
            defer_text = operation in ('entities', 'facets', 'assistant_asset', 'presentation') or (
                searching and type(values.get('filters')) is dict
                and values['filters'].keys() <= set(d.FIELDS))
            reader = AssistantSearchReads(access, self.runtime.provider, self.runtime.budget,
                                          defer_text_sources=defer_text,
                                          kinship=kinship, facts_cache=cache,
                                          description_enabled=self.descriptive_enabled,
                                          allow_structured_on_text_limit=(
                                              self._allow_structured_on_text_limit is True
                                              and operation != 'readiness'))
            reader.search_version = self.search_version
            methods = {'entities': reader.entities, 'search': reader.search,
                       'search_and_entities': reader.search_and_entities,
                       'search_with_region': reader.search_with_region,
                       'counted_search': reader.counted_search,
                       'facets': reader.facets, 'assistant_asset': reader.assistant_asset,
                       'presentation': reader.presentation, 'readiness': reader.readiness}
            d.require(operation in methods)
            if searching:
                SearchPlan(self.search_version, values['filters'])
            result = methods[operation](token, library, cancelled=cancelled, **values)
            if kinship is not None:
                latest = self.kinship_provider.get(account, library)
                if not isinstance(latest, KinshipGraph) or latest.digest != kinship.digest:
                    raise d.DiscoveryChanged()
            return result
