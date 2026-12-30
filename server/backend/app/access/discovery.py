"""Unmounted protected discovery service. Internal Python results, not a wire API.

All source reads share the existing AccessService authorization transaction.
No SQL writes, filesystem/index loading, models, HTTP routes or original grants.
"""
from collections import Counter, defaultdict
from contextlib import contextmanager
from copy import copy
from dataclasses import fields, replace
from datetime import date, datetime
import hashlib
import json
import math
import re
import sqlite3
import threading
from time import monotonic
from types import MappingProxyType
import unicodedata
from urllib.parse import urlencode

from .credentials import session_digest
from .discovery_provider import ProjectedIndex, RefreshingPlaceIndex, RefreshingPeopleIndex, RegionRule, ReviewedIndex, ReviewedPerson, ReviewedFace, ReviewedPlace, NamedPlace
from .library import _asset_projection
from .service import AccessService, AccessDenied

POLICY = 'protected-discovery-service-1'
FIELDS = ('people', 'date', 'caption', 'tags', 'locations', 'media')
SOURCES = {'manual':'manual', 'cap':'caption', 'img':'image', 'cap+img':'caption_image', 'rule':'rule'}
MAX_ID = 2**63-1
_MAX_ID_TEXT = str(MAX_ID)
_TEXT_CONTROLS = re.compile(r'[\x00-\x08\x0b-\x1f]')
SCOPE = " JOIN assets a ON a.id=x.asset_id JOIN access_asset_libraries m ON m.asset_id=a.id WHERE m.library_id=? AND (a.status='active' OR a.status IS NULL)"
SCOPED_TEXT_CAPTIONS_SQL = (
    'SELECT x.id,x.asset_id,CASE WHEN length(CAST(x.text AS BLOB))<=4096 THEN x.text END,'
    'length(CAST(x.text AS BLOB)),length(CAST(x.text AS BLOB)),x.user_edited,x.superseded '
    'FROM captions x WHERE x.id IN ('
    'SELECT c.id FROM access_asset_libraries m JOIN assets a ON a.id=m.asset_id '
    'CROSS JOIN captions c ON c.asset_id=a.id '
    "WHERE m.library_id=? AND (a.status='active' OR a.status IS NULL)) "
    'AND x.superseded=0 ORDER BY x.id')


class DiscoveryInvalid(ValueError):
    def __init__(self): super().__init__('Invalid discovery input')
class DiscoveryChanged(Exception):
    def __init__(self): super().__init__('Refresh discovery state')
class DiscoveryUnavailable(Exception):
    def __init__(self): super().__init__('Discovery unavailable')
class DiscoverySourceRowLimit(DiscoveryUnavailable):
    """The cumulative source-row allowance was exceeded."""
class DiscoveryQueryUnsupported(Exception):
    def __init__(self): super().__init__('Scene query unsupported')
class DiscoveryBusy(Exception):
    retry_after_seconds = 2
    def __init__(self): super().__init__('Discovery busy')
class DiscoveryCancelled(Exception):
    def __init__(self): super().__init__('Discovery cancelled')


def require(value):
    if not value: raise DiscoveryInvalid()


def packed(value):
    try: return json.dumps(value,sort_keys=True,ensure_ascii=True,separators=(',', ':'),allow_nan=False).encode()
    except (ValueError,TypeError,UnicodeError,RecursionError): raise DiscoveryInvalid() from None


_ACCOUNTING_CHUNK_ROWS = 128
_ACCOUNTING_CHUNK_CELLS = 32
_ACCOUNTING_CHUNK_BYTES = 2 * 1024**2


def _packed_chunk_size(chunk, remaining_bytes, *, parts=None):
    """Return the exact sum of packed row sizes for a safely bounded chunk.

    Unsupported values and chunks whose conservative encoded-size bound is too
    large return None so callers can preserve the original per-row path.
    """
    if (type(chunk) is not list or not 1 <= len(chunk) <= _ACCOUNTING_CHUNK_ROWS
            or type(remaining_bytes) is not int or remaining_bytes < 0):
        return None
    limit = min(remaining_bytes, _ACCOUNTING_CHUNK_BYTES)
    row_count = len(chunk)
    # A JSON list contributes two brackets and one comma between each row.
    encoded_bound = row_count + 1
    if encoded_bound > limit:
        return None
    for row in chunk:
        if type(row) is not tuple or len(row) > _ACCOUNTING_CHUNK_CELLS:
            return None
        # The common asset projection has four integers, two strings and
        # a duration. Check every cell before combining the same bounds as
        # below. Missing fields and other SQLite shapes use the general path.
        if len(row) == 7 and type(row[1]) is str and type(row[5]) is str:
            aid, kind, width, height, duration, stamp, size = row
            if (type(aid) is int and 0 <= aid < 2**63
                    and type(width) is int and 0 <= width < 2**63
                    and type(height) is int and 0 <= height < 2**63
                    and type(size) is int and 0 <= size < 2**63
                    and (duration is None or (type(duration) is float and math.isfinite(duration)))):
                # Eight framing bytes, four integer budgets, four quote bytes.
                encoded_bound += 8 + 4 * 20 + 4 + 12 * (len(kind) + len(stamp))
                encoded_bound += 4 if duration is None else 32
                if encoded_bound > limit:
                    return None
                continue
        # Two brackets and a comma between adjacent cells.
        encoded_bound += len(row) + 1 if row else 2
        for value in row:
            value_type = type(value)
            if value_type is int:
                if not -(2**63) <= value <= 2**63 - 1:
                    return None
                encoded_bound += 20
            elif value_type is str:
                # ensure_ascii can expand an astral code point to two escapes.
                encoded_bound += 12 * len(value) + 2
            elif value_type is float:
                if not math.isfinite(value):
                    return None
                encoded_bound += 32
            elif value is None:
                encoded_bound += 4
            else:
                return None
        # A row has at most 32 scalar cells. Check its bound before any encoding.
        if encoded_bound > limit:
            return None

    # For a nonempty chunk, outer-list brackets and row commas add exactly
    # row_count + 1 bytes to the individually packed row sizes.
    encoded = packed(chunk)
    if parts is not None:
        parts.append(encoded)
    return len(encoded) - (row_count + 1)


class _SourceEncoding:
    """Reuse accounting bytes only within the read that just produced them.

    The source hashes are canonical JSON. A large, fully checked SQL result
    consists of immutable tuples of scalar values. Freeze the outer sequence
    too, so only that exact object can use its accounting chunks. A different
    sequence, a partial projection or an unsupported cell uses ordinary JSON.
    """
    def __init__(self, limit):
        self.remaining = min(limit, 4 * 1024**2)
        self.rows = {}

    def retain(self, result, parts, size):
        if len(result) < _ACCOUNTING_CHUNK_ROWS:
            return result
        frozen = tuple(result)
        self.rows[id(frozen)] = (frozen, tuple(parts))
        self.remaining -= size
        return frozen

    def digest(self, document):
        if not self.rows:
            return digest(document)
        # Only the top-level keys are assembled here. Nested objects still
        # go through packed(), and each chunk loses only its outer brackets.
        result = hashlib.sha256(b'{')
        for n, key in enumerate(sorted(document)):
            if n:
                result.update(b',')
            result.update(packed(key))
            result.update(b':')
            value = document[key]
            entry = self.rows.get(id(value))
            if entry is None or entry[0] is not value:
                result.update(packed(value))
                continue
            result.update(b'[')
            for i, part in enumerate(entry[1]):
                if i:
                    result.update(b',')
                result.update(memoryview(part)[1:-1])
            result.update(b']')
        result.update(b'}')
        return result.hexdigest()


def place_fold(value):
    # Ignore case, width and combining accents, preserving Chinese characters.
    return ' '.join(''.join(c for c in unicodedata.normalize('NFKD',value).casefold()
                           if not unicodedata.combining(c)).split())


def digest(value): return hashlib.sha256(packed(value)).hexdigest()


def identifier(value):
    # Identifiers are canonical ASCII decimals. With no leading zero, length
    # and lexical order give the same bound as parsing a signed SQLite row ID.
    require(type(value) is str and 1 <= len(value) <= len(_MAX_ID_TEXT)
            and value[0] != '0' and value.isascii() and value.isdecimal()
            and (len(value) < len(_MAX_ID_TEXT) or value <= _MAX_ID_TEXT))
    return value


def text(value, maximum, nonempty=True):
    require(type(value) is str)
    try: require(len(value.encode('utf-8')) <= maximum)
    except UnicodeError: raise DiscoveryInvalid() from None
    # Scan in the regex engine rather than a Python callback per character.
    # Keep the exact existing policy: only C0 controls other than LF/TAB fail.
    require(_TEXT_CONTROLS.search(value) is None and (not nonempty or bool(value.strip())))
    return value


def hashed(value): return type(value) is str and re.fullmatch('[0-9a-f]{64}',value) is not None


def fold(value): return unicodedata.normalize('NFKC',value).casefold()


def ids(values, maximum, *, ordered=False):
    require(type(values) is tuple and len(values)<=maximum)
    previous = ''
    for value in values:
        identifier(value)
        if ordered:
            # Strict order also rejects duplicates. Do not sort a second copy
            # of the entire catalogue on each authorized read.
            require(len(previous) < len(value) or
                    (len(previous) == len(value) and previous < value))
            previous = value
    selected = set(values)
    if not ordered:
        require(len(selected) == len(values))
    return selected


class ReadBudget:
    """Share ONE budget across service instances; dedicated SQLite connection per call.

    Cooperative query/CPU checks, not a hard memory/IO deadline. It owns the
    connection progress callback during a call; no ambient callback is preserved.
    """
    def __init__(self, *, rows=100000, source_bytes=16*1024**2, index_bytes=4*1024**2,
                 response_bytes=512*1024, seconds=2.0, concurrency=2, clock=monotonic,
                 search_source_bytes=None, search_seconds=None):
        require(all(type(v) is int and v>0 for v in (rows,source_bytes,index_bytes,response_bytes,concurrency)))
        require(type(seconds) in (int,float) and math.isfinite(seconds) and seconds>0)
        self.rows,self.source_bytes,self.index_bytes,self.response_bytes=rows,source_bytes,index_bytes,response_bytes
        self.seconds,self.clock=seconds,clock
        if search_source_bytes is not None:
            require(type(search_source_bytes) is int and search_source_bytes > 0)
        self.search_source_bytes = source_bytes if search_source_bytes is None else search_source_bytes
        if search_seconds is not None:
            require(type(search_seconds) in (int, float) and math.isfinite(search_seconds) and search_seconds > 0)
        self.search_seconds = seconds if search_seconds is None else search_seconds
        self.slots=threading.BoundedSemaphore(concurrency)
        self._request_source_snapshot = None

    def with_request_source_snapshot(self, snapshot):
        """Return a budget view bound to one private synchronous request."""
        from .semantic_request_snapshot import is_request_source_snapshot
        if not is_request_source_snapshot(snapshot):
            raise ValueError('private request snapshot capability required')
        view = copy(self)
        view._request_source_snapshot = snapshot
        return view

    def search_view(self):
        """Use an explicit text allowance while retaining the SAME admission pool.

        Counters/deadlines remain per-attempt; rows, response/index limits,
        cancellation, clock and concurrency are unchanged. No request gets a new
        semaphore just because its transport wraps the runtime for search v2.
        """
        view = copy(self)
        view.source_bytes = self.search_source_bytes
        view.seconds = self.search_seconds
        return view

    @contextmanager
    def attempt(self, connection, cancelled, *, encoding=None):
        if not self.slots.acquire(blocking=False): raise DiscoveryBusy()
        snapshot = self._request_source_snapshot
        attempt = None
        try:
            start=self.clock(); count=0; size=0
            if snapshot is not None:
                try:
                    attempt = snapshot.begin_attempt(connection, rows_limit=self.rows,
                        bytes_limit=self.source_bytes)
                except sqlite3.Error:
                    raise DiscoveryUnavailable() from None
            def check():
                if cancelled(): raise DiscoveryCancelled()
                now=self.clock()
                if not math.isfinite(now) or now<start or now-start>self.seconds: raise DiscoveryUnavailable()
            def progress():
                try: check(); return 0
                except (DiscoveryUnavailable,DiscoveryCancelled): return 1
            def read(sql, args):
                nonlocal count,size
                if (snapshot is not None
                        and snapshot.owns_attempt(attempt, connection)):
                    return snapshot.read(attempt, sql, args, check=check)
                check()
                if count>self.rows: raise DiscoverySourceRowLimit()
                result=[]
                parts = [] if encoding is not None and encoding.remaining else None
                retained = 0
                cursor=connection.execute(sql,args)
                while True:
                    # Read at most one extra row to distinguish an exact fit from overflow.
                    chunk=cursor.fetchmany(min(128,self.rows-count+1))
                    if not chunk: break
                    check(); count+=len(chunk)
                    if count>self.rows: raise DiscoverySourceRowLimit()
                    chunk_size = _packed_chunk_size(chunk, self.source_bytes - size, parts=parts)
                    if chunk_size is None:
                        parts = None
                        for row in chunk:
                            size+=len(packed(row))
                            if size>self.source_bytes: raise DiscoveryUnavailable()
                            result.append(row)
                    else:
                        size+=chunk_size
                        if size>self.source_bytes: raise DiscoveryUnavailable()
                        result.extend(chunk)
                        if parts is not None:
                            retained += len(parts[-1])
                            if retained > encoding.remaining:
                                parts = None
                if parts:
                    return encoding.retain(result, parts, retained)
                return result
            check(); connection.set_progress_handler(progress,1000)
            successful = False
            try:
                yield check,read
                successful = True
            except sqlite3.Error:
                check(); raise DiscoveryUnavailable() from None
        finally:
            try:
                connection.set_progress_handler(None,0)
            finally:
                try:
                    if snapshot is not None:
                        snapshot.end_attempt(connection, attempt, success=locals().get('successful', False))
                finally:
                    self.slots.release()


def scoped_source(library, read):
    """Only called after policy. Bounded semantic projection, no paths or globals."""
    assets=read("SELECT a.id,CASE WHEN length(CAST(a.mime AS BLOB))<=256 THEN a.mime END,a.width,a.height,a.duration_sec,CASE WHEN length(CAST(a.taken_at AS BLOB))<=64 THEN a.taken_at END,length(CAST(a.taken_at AS BLOB)) FROM assets a JOIN access_asset_libraries m ON m.asset_id=a.id WHERE m.library_id=? AND (a.status='active' OR a.status IS NULL) ORDER BY a.id",(library,))
    captions=read('SELECT x.id,x.asset_id,CASE WHEN length(CAST(x.text AS BLOB))<=4096 THEN x.text END,length(CAST(x.text AS BLOB)),length(CAST(x.text AS BLOB)),x.user_edited,x.superseded FROM captions x'+SCOPE+' ORDER BY x.id',(library,))
    faces=read('SELECT x.id,x.asset_id,x.person_id,x.label_source FROM face_detections x'+SCOPE+' ORDER BY x.id',(library,))
    links=read('SELECT x.id,x.asset_id,x.tag_id,x.source FROM asset_tags x'+SCOPE+' ORDER BY x.id',(library,))
    blocks=read('SELECT x.id,x.asset_id,x.tag_id FROM asset_tag_blocks x'+SCOPE+' ORDER BY x.id',(library,))
    tags=read("SELECT DISTINCT t.id,CASE WHEN length(CAST(t.name AS BLOB))<=256 THEN t.name END,CASE WHEN length(CAST(t.type AS BLOB))<=32 THEN t.type END,length(CAST(t.name AS BLOB)) FROM tags t JOIN asset_tags x ON x.tag_id=t.id"+SCOPE+' ORDER BY t.id',(library,))
    return {'assets':assets,'captions':captions,'faces':faces,'links':links,'blocks':blocks,'tags':tags}


def projected_source(library, read, enabled):
    """Read only dependencies of enabled facets. Never relax current scope checks.

    Reviewed regions also depend on recorded coordinates. Changes to unrelated
    captions/faces/tags cannot invalidate date/media/location-only artifacts.
    All reads remain inside the existing authorization transaction and budget.
    """
    source = {key: [] for key in ('assets', 'captions', 'faces', 'links', 'blocks', 'tags')}
    source['assets'] = read("SELECT a.id,CASE WHEN length(CAST(a.mime AS BLOB))<=256 THEN a.mime END,a.width,a.height,a.duration_sec,CASE WHEN length(CAST(a.taken_at AS BLOB))<=64 THEN a.taken_at END,length(CAST(a.taken_at AS BLOB)) FROM access_asset_libraries m JOIN assets a ON a.id=m.asset_id WHERE m.library_id=? AND (a.status='active' OR a.status IS NULL) ORDER BY m.asset_id", (library,))
    if 'caption' in enabled:
        source['captions'] = read('SELECT x.id,x.asset_id,CASE WHEN length(CAST(x.text AS BLOB))<=4096 THEN x.text END,length(CAST(x.text AS BLOB)),length(CAST(x.text AS BLOB)),x.user_edited,x.superseded FROM captions x'+SCOPE+' ORDER BY x.id', (library,))
    if 'people' in enabled:
        source['faces'] = read('SELECT x.id,x.asset_id,x.person_id,x.label_source FROM face_detections x'+SCOPE+' ORDER BY x.id', (library,))
    if 'tags' in enabled:
        source['links'] = read('SELECT x.id,x.asset_id,x.tag_id,x.source FROM asset_tags x'+SCOPE+' ORDER BY x.id', (library,))
        source['blocks'] = read('SELECT x.id,x.asset_id,x.tag_id FROM asset_tag_blocks x'+SCOPE+' ORDER BY x.id', (library,))
        source['tags'] = read("SELECT DISTINCT t.id,CASE WHEN length(CAST(t.name AS BLOB))<=256 THEN t.name END,CASE WHEN length(CAST(t.type AS BLOB))<=32 THEN t.type END,length(CAST(t.name AS BLOB)) FROM tags t JOIN asset_tags x ON x.tag_id=t.id"+SCOPE+' ORDER BY t.id', (library,))
    if 'locations' in enabled:
        # Normalize invalid/missing pairs together. A zero coordinate is valid.
        valid = "typeof(a.gps_lat) IN ('integer','real') AND typeof(a.gps_lon) IN ('integer','real') AND a.gps_lat BETWEEN -90 AND 90 AND a.gps_lon BETWEEN -180 AND 180"
        source['coordinates'] = read(f"SELECT a.id,CASE WHEN {valid} THEN a.gps_lat END,CASE WHEN {valid} THEN a.gps_lon END FROM access_asset_libraries m JOIN assets a ON a.id=m.asset_id WHERE m.library_id=? AND (a.status='active' OR a.status IS NULL) ORDER BY m.asset_id", (library,))
    return source


def index_source(index, read):
    if type(index) is RefreshingPeopleIndex:
        # Only approved face rows can affect this layer. Scanning every raw
        # detection would waste the shared row budget on unadmitted identities.
        source = projected_source(index.library_id, read,
                                  tuple(field for field in index.enabled if field != 'people'))
        source['faces'] = reviewed_faces_source(index.library_id, index.assignments, read)
        source['reviewed_people'] = reviewed_people_source(index.library_id, index.people, read)
        return source
    return (projected_source(index.library_id, read, index.enabled)
            if isinstance(index, ProjectedIndex) else scoped_source(index.library_id, read))


def reviewed_faces_source(library, assignments, read):
    result = []
    selected = sorted((face.id for face in assignments), key=int)
    for start in range(0, len(selected), 256):
        batch = selected[start:start + 256]
        result.extend(read('SELECT x.id,x.asset_id,x.person_id,x.label_source FROM face_detections x'
            + SCOPE + ' AND x.id IN (' + ','.join('?' for _ in batch) + ') ORDER BY x.id',
            (library, *batch)))
    return result


def reviewed_people_source(library, people, read):
    """Only explicit reviewed IDs owned by this library, after membership.

    No global name search, orphan adoption, face propagation or inferred alias.
    Current name/ownership/revision are part of every continuation binding.
    """
    result = []
    selected = sorted((person.id for person in people), key=int)
    for start in range(0, len(selected), 256):
        batch = selected[start:start + 256]
        result.extend(read("""SELECT p.id,
            CASE WHEN length(CAST(p.display_name AS BLOB))<=256 THEN p.display_name END,
            CASE WHEN length(CAST(p.updated_at AS BLOB))<=64 THEN p.updated_at END,
            length(CAST(p.updated_at AS BLOB)),o.library_id,o.revision
            FROM access_person_libraries o JOIN persons p ON p.id=o.person_id
            WHERE o.library_id=? AND p.id IN (""" + ','.join('?' for _ in batch)
            + ') ORDER BY p.id', (library, *batch)))
    return result


def reviewed_catalog_digest(rows):
    # Review freezes identity and library ownership. Catalog bookkeeping (for
    # example face-worker revision bumps) still invalidates old bindings, but
    # cannot admit new face rows or force an unchanged name to be re-reviewed.
    return digest([(row[0], row[1], row[4]) for row in rows])


def validate_people_source(index, source):
    rows = source['reviewed_people']
    labels = {person.id: person.label for person in index.people}
    if (len(rows) != len(labels) or
            any(str(row[0]) not in labels or row[1] != labels[str(row[0])] for row in rows) or
            reviewed_catalog_digest(rows) != index.catalog_digest):
        raise DiscoveryChanged()


def validate(index, library, limit):
    require(type(index) in (ReviewedIndex, ProjectedIndex, RefreshingPlaceIndex, RefreshingPeopleIndex) and index.library_id==library)
    if isinstance(index, ProjectedIndex): require(index.projection == 'enabled-v2')
    identifier(index.revision); require(hashed(index.source_digest))
    scope = ids(index.scope_ids, limit, ordered=True)
    if index.indexed_ids is index.scope_ids:
        selected = scope
    else:
        selected = ids(index.indexed_ids, limit, ordered=True)
        require(selected <= scope)
    require(type(index.enabled) is tuple and len(set(index.enabled))==len(index.enabled) and set(index.enabled)<=set(FIELDS) and 'media' in index.enabled)
    require(type(index.people) is tuple and len(index.people)<=5000 and type(index.places) is tuple and len(index.places)<=5000)
    people={}; places={}
    for person in index.people:
        require(type(person) is ReviewedPerson and person.library_id==library and type(person.allow_zero) is bool)
        identifier(person.id); require(person.id not in people); text(person.label,256)
        require(type(person.aliases) is tuple and len(person.aliases)<=8)
        for alias in person.aliases: text(alias,128)
        require(len(set(person.aliases))==len(person.aliases)); people[person.id]=person
    for place in index.places:
        require(type(place) in (ReviewedPlace, NamedPlace) and place.library_id==library)
        identifier(place.id); require(place.id not in places);text(place.label,256);places[place.id]=place
        if type(place) is NamedPlace:
            require(type(place.aliases) is tuple and len(place.aliases)<=8)
            for alias in place.aliases: text(alias,128)
            require(len(set(place.aliases))==len(place.aliases))
    require(ids(index.pinned_ids,32)<=set(people))
    if isinstance(index, ProjectedIndex):
        require('people' in index.enabled or not (index.people or index.pinned_ids or index.assignments))
        require('locations' in index.enabled or not (index.places or index.regions))
    require(type(index.assignments) is tuple and len(index.assignments)<=limit)
    seen=set()
    for face in index.assignments:
        require(type(face) is ReviewedFace)
        for value in (face.id,face.asset_id,face.person_id):identifier(value)
        require(face.id not in seen and face.source=='manual' and face.asset_id in selected and face.person_id in people)
        seen.add(face.id)
    require(type(index.regions) is tuple and len(index.regions)<=limit)
    pairs=set()
    for pair in index.regions:
        require(type(pair) is tuple and len(pair)==2)
        for value in pair:identifier(value)
        require(pair not in pairs and pair[0] in selected and pair[1] in places);pairs.add(pair)
    if type(index) in (RefreshingPlaceIndex, RefreshingPeopleIndex):
        if type(index) is RefreshingPlaceIndex:
            require(index.refresh_policy == 'current-library-regions-v1')
            require(set(index.enabled) == {'date', 'locations', 'media'})
        else:
            require(index.refresh_policy == 'current-library-reviewed-people-v1')
            require(set(index.enabled) == {'people', 'date', 'locations', 'media'})
            require(hashed(index.catalog_digest) and bool(people))
        require(index.indexed_ids == index.scope_ids)
        require(type(index.region_rules) is tuple and (1 if type(index) is RefreshingPlaceIndex else 0) <= len(index.region_rules) <= 128)
        seen_rules = set()
        for rule in index.region_rules:
            validate_region_rule(rule)
            require(rule.place_id in places and rule.place_id not in seen_rules)
            seen_rules.add(rule.place_id)
        require(seen_rules == set(places))
    return people,places


def validate_region_rule(rule):
    require(type(rule) is RegionRule)
    identifier(rule.place_id)
    for key in ('south', 'west', 'north', 'east'):
        value = getattr(rule, key); limit = 90 if key in ('south', 'north') else 180
        require(type(value) in (int, float) and math.isfinite(value) and -limit <= value <= limit)
    require(rule.south < rule.north and rule.west != rule.east)
    require(not (rule.west == 180 and rule.east == -180))


def _index_document(index):
    """Preserve asdict's wire value after validate, without copying ID tuples.

    The accepted index types contain frozen records and validated primitive
    tuples only. Expand their nested records while retaining those immutable
    tuples; JSON bytes, byte admission and continuation bindings stay identical.
    This is per-call materialization, never a validation or authorization cache.
    """
    result = {field.name: getattr(index, field.name) for field in fields(index)}
    for name in ('people', 'assignments', 'places', 'region_rules'):
        if name in result:
            result[name] = tuple({field.name: getattr(item, field.name)
                                  for field in fields(item)} for item in result[name])
    return result


def region_contains(rule, lat, lon):
    longitude = (rule.west <= lon <= rule.east if rule.west < rule.east
                 else lon >= rule.west or lon <= rule.east)
    return rule.south <= lat <= rule.north and longitude


def refreshed_index(index, source, check, maximum):
    """No provider mutation, cache, write or cross-request state. Same transaction."""
    return _refresh_with_source_identity(index, source, check, maximum)[0]


def _refresh_with_source_identity(index, source, check, maximum, *, encoding=None):
    """Build the current index and return the independently derived identity.

    The source is local to this read transaction. Keep its ordered scope and
    canonical hash for the caller's comparison instead of encoding every row
    again. Never obtain either expected value from the replacement index.
    """
    pairs = []
    for aid, lat, lon in source['coordinates']:
        check()
        if lat is None or lon is None: continue
        for rule in index.region_rules:
            if region_contains(rule, lat, lon):
                if len(pairs) >= maximum: raise DiscoveryUnavailable()
                pairs.append((str(aid), rule.place_id))
    scope = tuple(str(row[0]) for row in source['assets'])
    source_digest = encoding.digest(source) if encoding else digest(source)
    current = replace(index, scope_ids=scope, indexed_ids=scope,
                      source_digest=source_digest, regions=tuple(pairs))
    return current, scope, source_digest


def taken_day(value):
    if value is None: return None
    try:
        text(value,64); require(len(value)>=10 and value[4]=='-' and value[7]=='-')
        result=date.fromisoformat(value[:10]).isoformat()
        if len(value)>10: require(value[10] in ('T',' '));datetime.fromisoformat(value)
        return result
    except (ValueError,TypeError): return None


def current_caption(rows):
    if not rows: return None
    eligible=[r for r in rows if r[6]==0 and r[5] in (0,1) and ((type(r[4]) is int and r[4]>4096) or (type(r[2]) is str and r[2].strip()))]
    edited=[r for r in eligible if r[5]==1];chosen=edited or eligible
    if len(chosen)!=1: return None
    row=chosen[0]
    if type(row[4]) is not int or row[4]>4096: return None
    try: return text(row[2],4096)
    except DiscoveryInvalid: return None


def assistant_asset_fingerprint(binding, asset_id):
    return digest({'binding': binding, 'asset_id': asset_id,
                   'purpose': 'assistant-asset-lookup-v1'})


class DiscoveryReads:
    _reuse_accounting_bytes = False

    def _extra_source(self, index, source, read, check):
        return {}

    def _search_fields(self, index):
        return set(index.enabled)

    def _content_match(self, row, filters):
        return True, []

    def _normalize_content_filter(self, name, value):
        """Normalize a lexical content constraint; extensions may add typed forms."""
        return fold(text(value,512).strip())

    def _page_in_source_order(self, filters):
        # Only opt in when every remaining row is already a match. Extended
        # readers can still reject or rerank it based on the full collection.
        return type(self) is DiscoveryReads

    def _rank(self, found):
        return found

    def _search_presentation(self, facets, filters):
        return {}

    def _prepared_facts(self, index, source, people, places, check, binding):
        return self._facts(index, source, people, places, check)

    def __init__(self, access: AccessService, provider, budget: ReadBudget):
        if not isinstance(access,AccessService) or not isinstance(budget,ReadBudget): raise ValueError('Explicit access and shared budget required')
        self.access,self.provider,self.budget=access,provider,budget

    def _run(self, token, library, expected, action, cancelled, *, facets_only=False):
        if type(library) is not str or not 1<=len(library)<=128 or any(ord(c)<32 for c in library):
            raise AccessDenied('Access denied')
        encoding = _SourceEncoding(self.budget.source_bytes) if self._reuse_accounting_bytes else None
        source_hash = encoding.digest if encoding else digest
        options = {'encoding': encoding} if encoding else {}
        with self.budget.attempt(self.access.db, cancelled, **options) as (check,read):
            with self.access._transaction():
                # The sole authorization decision precedes index lookup and all metadata.
                member=self.access._require(token,library,'library.read')
                check();index=self.provider.get(library)
                if index is None: raise DiscoveryUnavailable()
                try:
                    people,places=validate(index,library,self.budget.rows)
                    index_document = _index_document(index)
                    if len(packed(index_document))>self.budget.index_bytes: raise DiscoveryUnavailable()
                except (DiscoveryInvalid,TypeError,KeyError,RecursionError): raise DiscoveryUnavailable() from None
                source=index_source(index,read);check()
                if type(index) is RefreshingPeopleIndex:
                    validate_people_source(index, source)
                if type(index) in (RefreshingPlaceIndex, RefreshingPeopleIndex):
                    index, scope, source_digest = _refresh_with_source_identity(
                        index, source, check, self.budget.rows, encoding=encoding)
                    index_document = _index_document(index)
                    if len(packed(index_document))>self.budget.index_bytes: raise DiscoveryUnavailable()
                    check()
                    if scope != index.scope_ids or source_digest != index.source_digest:
                        raise DiscoveryChanged()
                elif (tuple(str(r[0]) for r in source['assets']) != index.scope_ids
                      or source_hash(source) != index.source_digest):
                    raise DiscoveryChanged()
                extra = self._extra_source(index, source, read, check)
                extension = source_hash(extra) if extra else None
                if encoding:
                    encoding.rows.clear()
                binding=digest({'policy':POLICY,'library':library,'session':session_digest(token),'account':member['account_id'],
                                'membership':member['revision'],'originals':member['originals'],'index':index_document,
                                **({'extension': extension} if extra else {})})
                if expected is not None:
                    require(hashed(expected))
                    if binding!=expected: raise DiscoveryChanged()
                if facets_only and type(self) is DiscoveryReads:
                    # The menu reads counts and dates. Extended readers may
                    # use the cards to derive additional facts and bindings.
                    facts = self._facts(index, source, people, places, check, facets_only=True)
                else:
                    facts=self._prepared_facts(index,dict(source, **extra),people,places,check,binding)
                result=action(index,facts,binding,member,check)
                check()
                if len(packed(result))>self.budget.response_bytes: raise DiscoveryUnavailable()
                return result

    def _facts(self,index,source,people,places,check, *, facets_only=False):
        # _run has verified the exact ordered scope against the fresh source.
        # Only len(assets) is needed for the menu and its coverage totals.
        assets = index.scope_ids if facets_only else {}
        captured_days = {}
        library_query = None if facets_only else urlencode({'library': index.library_id})
        for row in source['assets']:
            check()
            asset_id = str(row[0])
            day = taken_day(row[5])
            if day is not None:
                captured_days[asset_id] = day
            if facets_only:
                continue
            fields = list(row[:6])
            try:
                text(fields[1], 256)
            except DiscoveryInvalid:
                fields[1] = None
            # Never expose a truncated/invalid recorded date as valid native metadata.
            if day is None:
                fields[5] = None
            assets[asset_id] = _asset_projection(fields, library_query)
        captions=defaultdict(list);person_links=defaultdict(set);regions=defaultdict(set)
        for row in source['captions']:captions[str(row[1])].append(row)
        faces={str(r[0]):(str(r[1]),str(r[2]),r[3]) for r in source['faces']}
        for row in index.assignments:
            check()
            if faces.get(row.id)!=(row.asset_id,row.person_id,row.source): raise DiscoveryChanged()
            person_links[row.asset_id].add(row.person_id)
        approved={pid for pids in person_links.values() for pid in pids}
        if any(pid not in approved and not record.allow_zero for pid,record in people.items()): raise DiscoveryUnavailable()
        for aid,pid in index.regions:regions[aid].add(pid)
        tag_defs={str(r[0]):{'id':str(r[0]),'label':r[1],'kind':r[2] if r[2] in ('date','location','person','scene','custom') else 'unknown'} for r in source['tags']}
        blocked={(str(r[1]),str(r[2])) for r in source['blocks']}; links=defaultdict(list)
        for row in source['links']:links[(str(row[1]),str(row[2]))].append(row)
        tag_links=defaultdict(dict)
        for (aid,tid),rows in links.items():
            check()
            if (aid,tid) not in blocked and len(rows)==1 and tid in tag_defs:
                try: text(tag_defs[tid]['label'],256)
                except DiscoveryInvalid: continue
                tag_links[aid][tid]=SOURCES.get(rows[0][3],'unknown')
        rows = {}
        counts = {field: Counter() for field in ('people', 'locations', 'tags')}
        provenance = defaultdict(Counter)
        covered = dict.fromkeys((field for field in index.enabled if field != 'media'), 0)
        no_links = frozenset()
        no_tags = MappingProxyType({})
        for aid in index.indexed_ids:
            check()
            row = {'people': person_links.get(aid, no_links), 'locations': regions.get(aid, no_links),
                   'tags': tag_links.get(aid, no_tags), 'date': captured_days.get(aid),
                   'caption': current_caption(captions.get(aid, ()))}
            rows[aid] = row
            for field, count in counts.items():
                values = row[field]
                if values:
                    count.update(values.keys() if field == 'tags' else values)
            for tag, source_kind in row['tags'].items():
                provenance[tag][source_kind] += 1
            for field in covered:
                if row[field]:
                    covered[field] += 1
        total = len(assets)
        coverage = {field: {'with_values': covered.get(field, 0)} for field in FIELDS if field != 'media'}
        coverage['media']={'with_values':total}
        for value in coverage.values():value['without_values']=total-value['with_values']
        used_tags=set(counts['tags'])
        facets={'people':[{'id':p.id,'label':p.label,'aliases':list(p.aliases),'asset_count':counts['people'][p.id],'provenance':'reviewed_assignments'} for p in people.values()],
                'locations':[{'id':p.id,'label':p.label,'asset_count':counts['locations'][p.id],'provenance':'reviewed_region'} for p in places.values()],
                'tags':[dict(tag_defs[tid],asset_count=counts['tags'][tid],provenance_counts=dict(provenance[tid])) for tid in used_tags]}
        for f in facets:facets[f]=sorted(facets[f],key=lambda p:int(p['id'])) if f in index.enabled else []
        return assets,rows,facets,coverage

    def facets(self, token, library, *, facet='people', page=1, page_size=50, binding=None, q=None, cancelled=lambda:False):
        def action(index,facts,context,member,check):
            require(facet in ('people','tags','locations') and type(page) is int and 1<=page<=5000 and type(page_size) is int and 1<=page_size<=100)
            require(page==1 or binding is not None)
            assets,rows,facets,coverage=facts;items=facets[facet];offset=(page-1)*page_size
            if q is not None:
                require(facet=='locations');text(q,128,nonempty=False)
                needle=place_fold(q)
                names={p.id:(p.label,*getattr(p,'aliases',())) for p in index.places}
                # Match locally, after membership and source checks. No geocoder calls.
                items=[p for p in items if any(needle in place_fold(name) for name in names[p['id']])]
            people={p['id']:p for p in facets['people']};pins=index.pinned_ids if 'people' in index.enabled else ()
            days=[r['date'] for r in rows.values() if r['date'] is not None] if 'date' in index.enabled else []
            return {'library_id':library,'binding':context,'revision':index.revision,
                    'enabled':list(index.enabled),'unavailable':{'themes':'no_reviewed_taxonomy','topics':'no_reviewed_taxonomy'},
                    'catalog_assets':len(assets),'indexed_assets':len(rows),'index_complete':len(assets)==len(rows),
                    'metadata_completeness':'not_inferred','tag_generation_completeness':'unknown','coverage':coverage,
                    'captured_date_bounds':{'from':min(days) if days else None,'to':max(days) if days else None},
                    'pinned_person_ids':list(pins),'pinned_people':[people[pid] for pid in pins],
                    'facet':facet,'page':page,'page_size':page_size,'total':len(items),'has_more':offset+page_size<len(items),'items':items[offset:offset+page_size]}
        return self._run(token,library,binding,action,cancelled,facets_only=True)

    def assistant_asset(self, token, library, *, asset_id, binding, fingerprint=None, cancelled=lambda:False):
        """Exact ID lookup inside the same authorized, current discovery snapshot.

        This is an internal assistant operation, not a new public search facet.
        Its opaque fingerprint lets existing clients retain the ordinary context
        shape while recovery can distinguish a singleton from the first page.
        """
        action = self._assistant_asset_action(library, asset_id, binding, fingerprint)
        return self._run(token, library, binding, action, cancelled)

    def _assistant_asset_action(self, library, asset_id, binding, fingerprint):
        identifier(asset_id)
        def action(index, facts, context, member, check):
            require(binding is not None)
            expected = assistant_asset_fingerprint(context, asset_id)
            if fingerprint is not None and fingerprint != expected:
                raise DiscoveryChanged()
            assets, _, facets, _ = facts
            item = assets.get(asset_id)
            # A numbered result has no facet filters. Project its presentation
            # during each authorized read, just like an ordinary search page.
            return {'library_id': library, 'binding': context, 'fingerprint': expected,
                    'page': 1, 'page_size': 20, 'total': int(item is not None),
                    'has_more': False, 'originals_allowed': bool(member['originals']),
                    'items': [item] if item is not None else [],
                    **self._search_presentation(facets, {})}
        return action

    def _search_action(self, library, binding, filters, page=1, page_size=50, fingerprint=None,
                       *, allow_unbound_first_page=False, binding_observer=None, on_match=None):
        def action(index,facts,context,member,check):
            unbound_first_page = binding is None and allow_unbound_first_page
            require((binding is not None or
                     (unbound_first_page and type(page) is int and page == 1 and fingerprint is None))
                    and type(page) is int and 1<=page<=100000
                    and type(page_size) is int and 1<=page_size<=100)
            if binding_observer is not None:
                binding_observer(context)
            require(type(filters) is dict and set(filters)<=self._search_fields(index))
            require(len(packed(filters))<=16384)
            assets,rows,facets,coverage=facts;normalized={}
            for f,v in filters.items():
                if f in ('people','tags'):
                    require(type(v) is dict and set(v)=={'ids','match'} and type(v['ids']) is list and v['match'] in ('any','all'))
                    selection=ids(tuple(v['ids']),20);require(bool(selection) and selection<={r['id'] for r in facets[f]})
                    normalized[f]={'ids':sorted(selection,key=int),'match':v['match']}
                elif f=='locations':
                    require(type(v) is list);selection=ids(tuple(v),20);require(bool(selection) and selection<={r['id'] for r in facets[f]});normalized[f]=sorted(selection,key=int)
                elif f=='media':
                    require(type(v) is list and 1<=len(v)<=3 and all(type(x) is str and x in ('image','video','other') for x in v) and len(set(v))==len(v));normalized[f]=sorted(v)
                elif f=='date':
                    require(type(v) is dict and set(v)=={'from','to'})
                    for endpoint in v.values():
                        if endpoint is not None:
                            require(type(endpoint) is str and re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}',endpoint) is not None)
                            try:date.fromisoformat(endpoint)
                            except ValueError:raise DiscoveryInvalid() from None
                    require(any(x is not None for x in v.values()) and (v['from'] is None or v['to'] is None or v['from']<=v['to']));normalized[f]=dict(v)
                else:normalized[f]=self._normalize_content_filter(f,v)
            expected=digest({'binding':context,'filters':normalized,'page_size':page_size})
            if page>1:require(fingerprint is not None)
            if fingerprint is not None:
                require(hashed(fingerprint))
                if fingerprint!=expected:raise DiscoveryChanged()
            offset = (page - 1) * page_size
            direct_page = self._page_in_source_order(normalized)
            total = 0
            found = []
            needs_index = bool(set(normalized) - {'media'})
            selections = [(f, set(normalized[f]['ids']), normalized[f]['match'] == 'all')
                          for f in ('people', 'tags') if f in normalized]
            locations = set(normalized.get('locations', ()))
            # Both source projections read ascending integer asset IDs and
            # their derived maps keep that insertion order.
            for aid,asset in reversed(assets.items()):
                check();row=rows.get(aid)
                if 'media' in normalized and asset['kind'] not in normalized['media']:continue
                if row is None and needs_index: continue
                matches = True
                for facet, selection, match_all in selections:
                    present = row[facet]
                    if not (selection.issubset(present) if match_all else not selection.isdisjoint(present)):
                        matches = False
                        break
                if not matches: continue
                if locations and locations.isdisjoint(row['locations']): continue
                if 'date' in normalized:
                    day=row['date'];bounds=normalized['date']
                    if day is None or (bounds['from'] is not None and day<bounds['from']) or (bounds['to'] is not None and day>bounds['to']):continue
                if 'caption' in normalized and (row['caption'] is None or normalized['caption'] not in fold(row['caption'])):continue
                if direct_page:
                    # Count the complete authorized match set, but only build
                    # evidence and result cards for this page.
                    total += 1
                    if on_match is not None:
                        on_match(asset['kind'], asset['taken_at'], asset['duration_sec'])
                    if total <= offset or total > offset + page_size:
                        continue
                matches, reasons = self._content_match(row, normalized)
                if not matches: continue
                found.append(dict(asset, match_reasons=reasons) if reasons else asset)
            if not direct_page:
                found = self._rank(found)
                total = len(found)
                if on_match is not None:
                    # An ordinal must refer to the final displayed order, not
                    # the source order before text or semantic ranking.
                    for asset in found:
                        check()
                        on_match(asset['kind'], asset['taken_at'], asset['duration_sec'])
                found = found[offset:offset + page_size]
            return {'library_id':library,'binding':context,'fingerprint':expected,'page':page,'page_size':page_size,
                    'total':total,'has_more':offset+page_size<total,'originals_allowed':bool(member['originals']),
                    'items':found,
                    **self._search_presentation(facets, normalized)}
        return action

    def search(self, token, library, *, binding, filters, page=1, page_size=50, fingerprint=None, cancelled=lambda:False):
        action = self._search_action(library, binding, filters, page, page_size, fingerprint)
        return self._run(token,library,binding,action,cancelled)
