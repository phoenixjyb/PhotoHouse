"""Private per-account assistant conversations and presentation preferences.

This store is deliberately separate from shared stories and the assistant
receipt journal. It stores only bounded text, typed read-only references, and
receipt IDs supplied by a trusted backend caller. It does not authorize or
revalidate those references and it never invokes a provider or network client.
"""
from bisect import bisect_left, bisect_right
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from itertools import accumulate
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import time
import unicodedata
import uuid


RETENTION_SECONDS = 30 * 86400
MAX_THREADS = 10000
MAX_THREAD_TIMESTAMP = 253402300799  # 9999-12-31T23:59:59Z
MAX_EXCHANGES = 100000
MAX_PREFERENCES = 100000
MAX_EXCHANGES_PER_THREAD = 200
MAX_REQUESTS = 100000
MAX_REQUESTS_PER_THREAD = 200
LEASE_SECONDS = 90
MAX_CARDS = 40
MAX_RECEIPTS = 20
HISTORY_PAGE_SIZE = 20
SEARCH_RECALL_TURNS = 20
MAX_INPUT_BYTES = 1024
MAX_THREAD_LABEL_QUERY_BYTES = 256
MAX_RECALL_QUESTIONS = 96
MAX_RECALL_QUESTION_BYTES = 8192
MAX_REPLY_BYTES = 8192
MAX_SCOPE_ID_BYTES = 128
MAX_EXPECTED_REVISION = (1 << 63) - 2
APPLICATION_ID = 1346914882
SCHEMA_VERSION = 2
V1_SCHEMA_VERSION = 1

_V1_SCHEMA_SQL = '''
PRAGMA application_id=1346914882;
PRAGMA user_version=1;
CREATE TABLE threads (
 thread_id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision >= 0)
);
CREATE INDEX threads_scope ON threads(account_id,library_id,updated_at DESC,thread_id);
CREATE INDEX threads_expiry ON threads(expires_at);
CREATE TABLE exchanges (
 exchange_id TEXT PRIMARY KEY,
 thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision > 0),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 input_text TEXT NOT NULL,
 reply TEXT NOT NULL,
 card_refs TEXT NOT NULL,
 receipt_ids TEXT NOT NULL,
 payload_fingerprint TEXT NOT NULL,
 UNIQUE(account_id,library_id,request_id),
 UNIQUE(thread_id,revision)
);
CREATE INDEX exchanges_expiry ON exchanges(expires_at);
CREATE INDEX exchanges_thread ON exchanges(thread_id,revision);
CREATE TABLE preferences (
 account_id TEXT PRIMARY KEY,
 locale TEXT CHECK(locale IS NULL OR locale IN ('zh','en')),
 reply_length TEXT CHECK(reply_length IS NULL OR reply_length IN ('brief','standard')),
 voice_pace TEXT CHECK(voice_pace IS NULL OR voice_pace IN ('slow','normal')),
 revision INTEGER NOT NULL CHECK(revision > 0),
 updated_at INTEGER NOT NULL
);
'''

_SCHEMA_SQL = _V1_SCHEMA_SQL.replace('PRAGMA user_version=1;', 'PRAGMA user_version=2;') + '''
CREATE TABLE turn_requests (
 request_id TEXT NOT NULL,
 thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','completed','failed','interrupted')),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 expected_revision INTEGER NOT NULL CHECK(expected_revision >= 0),
 input_text TEXT NOT NULL,
 lease_id TEXT,
 lease_expires_at INTEGER,
 revision INTEGER NOT NULL CHECK(revision >= 0),
 result_summary TEXT,
 error_code TEXT,
 UNIQUE(account_id,library_id,request_id),
 CHECK((status='pending' AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL
        AND result_summary IS NULL AND error_code IS NULL) OR
       (status='completed' AND lease_id IS NULL AND lease_expires_at IS NULL
        AND result_summary IS NOT NULL AND error_code IS NULL) OR
       (status IN ('failed','interrupted') AND lease_id IS NULL AND lease_expires_at IS NULL
        AND result_summary IS NULL AND error_code IS NOT NULL))
);
CREATE INDEX turn_requests_thread ON turn_requests(thread_id,created_at);
CREATE INDEX turn_requests_expiry ON turn_requests(expires_at);
CREATE INDEX turn_requests_pending ON turn_requests(thread_id,status,lease_expires_at);
CREATE TABLE thread_context (
 thread_id TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 context_json TEXT NOT NULL
);
CREATE INDEX thread_context_expiry ON thread_context(expires_at);
'''


class WorkspaceStoreUnavailable(Exception):
    """The private store is absent, malformed, or cannot be safely opened."""


class WorkspaceThreadFull(WorkspaceStoreUnavailable):
    """An owned thread refused a new request before any lease was created."""


class WorkspaceStoreConflict(Exception):
    """A revision or idempotency key conflicts with committed state."""


class WorkspaceStoreMissing(Exception):
    """The requested private object is not present in this exact scope."""


def _uuid4(value, label='ID'):
    try:
        parsed = uuid.UUID(value)
        if parsed.version != 4 or str(parsed) != value:
            raise ValueError()
        return value
    except (ValueError, TypeError, AttributeError):
        raise ValueError(f'Invalid {label}') from None


def _expected_revision(value):
    if type(value) is not int or not 0 <= value <= MAX_EXPECTED_REVISION:
        raise ValueError('Invalid revision')
    return value


def _scope(value):
    if type(value) is not str or not value:
        raise ValueError('Invalid scope')
    try:
        if len(value.encode('utf-8')) > MAX_SCOPE_ID_BYTES:
            raise ValueError('Invalid scope')
    except UnicodeError:
        raise ValueError('Invalid scope') from None
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise ValueError('Invalid scope')
    return value


def _path(path, *, exists=True):
    try:
        path = Path(path)
        if not path.is_absolute() or '..' in path.parts or path == Path(path.anchor):
            raise WorkspaceStoreUnavailable()
        for parent in path.parents:
            if parent.is_symlink():
                raise WorkspaceStoreUnavailable()
        if exists and (not stat.S_ISREG(path.lstat().st_mode) or
                       path.resolve(strict=True) != path):
            raise WorkspaceStoreUnavailable()
        return path
    except (OSError, ValueError, TypeError):
        raise WorkspaceStoreUnavailable() from None


def _has_wal_sidecars(path):
    return any(os.path.lexists(str(path) + suffix) for suffix in ('-wal', '-shm'))


def _normalized_sql(value):
    return re.sub(r'\s+', ' ', value).strip().casefold()


def _iso(value):
    return datetime.fromtimestamp(value, timezone.utc).isoformat().replace('+00:00', 'Z')


def _text(value, maximum, *, empty=False):
    if type(value) is not str:
        raise ValueError('Invalid text')
    try:
        encoded = value.encode('utf-8')
    except UnicodeError:
        raise ValueError('Invalid text') from None
    if (len(encoded) > maximum or (not empty and not value.strip()) or
            any(ord(char) < 32 and char not in '\n\t' for char in value)):
        raise ValueError('Invalid text')
    return value


@dataclass(frozen=True, repr=False)
class RecallQuestion:
    """Private snapshot for an opt-in local encoder. Never put this on the wire."""
    thread_id: str
    exchange_id: str
    text: str
    expires_at: int
    thread_revision: int = 0


def _recall_matcher(topic, expansion):
    """Match model-suggested vocabulary locally, never model-supplied rows."""
    from .agent_decision import validate_recall_decision
    groups = validate_recall_decision(expansion)['concepts']
    # A media noun alone is a poor cue in a photo library. If the model
    # produced a whole group of filler, abstain rather than widen the query.
    filler = {'photo', 'photos', 'picture', 'pictures', 'video', 'videos', 'image', 'images',
              'album', 'albums', 'chat', 'conversation', 'recording', 'recordings', 'footage',
              'video recording', '录像', '录像带', '相片', '照片', '图片', '视频', '相册', '聊天', '对话'}
    terms = [sorted((term.casefold() for term in group if term.casefold() not in filler),
                    key=len, reverse=True) for group in groups]
    if not terms or not all(terms):
        return None
    # Never silently drop an explicit year even when Qwen omitted it.
    years = set(re.findall(r'(?<!\d)(?:19|20)\d{2}(?!\d)', topic))

    def position(text, term):
        # Han phrases have no space boundaries. Keep "art" out of "party"
        # and numeric matches out of longer numbers, even in mixed text.
        # In "show me the piano", show is an instruction, not a performance.
        # Keep a later occurrence in "show me the school show" eligible.
        command = re.match(r'^(?:(?:can|could|would) you )?(?:please )?show (?:me|us|the|our|all)\b',
                           text) if term == 'show' else None
        start = text.find(term, command.end() if command else 0)
        while start != -1:
            end = start + len(term)
            if ((not start or not joined(text[start-1], term[0])) and
                    (end == len(text) or not joined(term[-1], text[end]))):
                return start
            start = text.find(term, start + 1)
        return -1

    def joined(left, right):
        return (left.isdigit() and right.isdigit() or
                left.isascii() and right.isascii() and left.isalnum() and right.isalnum())

    # Each required group must be grounded in the topic. A well-formed but
    # unrelated expansion cannot turn a miss into a different conversation.
    normalized = ' '.join(unicodedata.normalize('NFC', topic).split()).casefold()
    if not all(any(position(normalized, term) >= 0 for term in group) for group in terms):
        return None

    def match(question):
        text = ' '.join(unicodedata.normalize('NFC', question).split()).casefold()
        if any(position(text, year) < 0 for year in years):
            return None
        best, offset = '', -1
        for group in terms:
            for term in group:
                start = position(text, term)
                if start >= 0:
                    if len(term) > len(best):
                        best, offset = term, start
                    break
            else:
                return None
        return best, offset

    return match


def _card_refs(value):
    if type(value) is not list or len(value) > MAX_CARDS:
        raise ValueError('Invalid card references')
    result = []
    for card in value:
        if type(card) is not dict or set(card) != {'type', 'id', 'revision', 'fingerprint'}:
            raise ValueError('Invalid card reference')
        if card['type'] not in ('media', 'album', 'story', 'memoir', 'timeline'):
            raise ValueError('Invalid card type')
        ident = card['id']
        if (type(ident) is not str or
                re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}', ident) is None):
            raise ValueError('Invalid card ID')
        for field in ('revision', 'fingerprint'):
            if type(card[field]) is not str or re.fullmatch(r'[0-9a-f]{64}', card[field]) is None:
                raise ValueError('Invalid card binding')
        result.append(dict(card))
    return result


def _receipt_ids(value):
    if type(value) is not list or len(value) > MAX_RECEIPTS:
        raise ValueError('Invalid receipt IDs')
    result = [_uuid4(item, 'receipt ID') for item in value]
    if len(set(result)) != len(result):
        raise ValueError('Invalid receipt IDs')
    return result


def _json_value(value, maximum, label):
    try:
        packed = json.dumps(value, ensure_ascii=False, sort_keys=True,
                            separators=(',', ':'), allow_nan=False).encode('utf-8')
    except (TypeError, ValueError, UnicodeError, RecursionError):
        raise ValueError(f'Invalid {label}') from None
    if len(packed) > maximum:
        raise ValueError(f'Invalid {label}')
    return packed.decode('utf-8')


def _filters(value):
    if type(value) is not dict:
        raise ValueError('Invalid filters')
    return json.loads(_json_value(value, 16 * 1024, 'filters'))


def _context_value(value, library_id):
    if value is None:
        return None
    if type(value) is dict and value.get('search_version') == 4:
        from .assistant_scene_search import context_value
        return context_value(value, library_id)
    fields = {'library_id', 'binding', 'fingerprint', 'filters', 'visible_ids', 'total'}
    if (type(value) is not dict or set(value) - {'search_version'} != fields or value['library_id'] != library_id or
            ('search_version' in value and (type(value['search_version']) is not int or value['search_version'] not in (2, 3)))):
        raise ValueError('Invalid context')
    if any(type(value[name]) is not str or re.fullmatch(r'[0-9a-f]{64}', value[name]) is None
           for name in ('binding', 'fingerprint')):
        raise ValueError('Invalid context')
    filters = _filters(value['filters'])
    ids = value['visible_ids']
    if type(ids) is not list or len(ids) > 20:
        raise ValueError('Invalid context')
    max_id = (1 << 63) - 1
    for ident in ids:
        if (type(ident) is not str or re.fullmatch(r'[1-9][0-9]{0,18}', ident) is None
                or int(ident) > max_id):
            raise ValueError('Invalid context')
    if len(set(ids)) != len(ids):
        raise ValueError('Invalid context')
    if type(value['total']) is not int or not 0 <= value['total'] <= 100000:
        raise ValueError('Invalid context')
    if len(ids) != min(20, value['total']):
        raise ValueError('Invalid context')
    return dict(library_id=library_id, binding=value['binding'],
                fingerprint=value['fingerprint'], filters=filters,
                visible_ids=list(ids), total=value['total'],
                **({'search_version': value['search_version']} if 'search_version' in value else {}))


def _result_summary(value, library_id):
    fields = {'version', 'kind', 'reply', 'context', 'filters', 'total',
              'has_more', 'effect'}
    if type(value) is not dict or set(value) - {'pending_intent'} != fields:
        raise ValueError('Invalid result summary')
    if type(value['version']) is not int or value['version'] not in (1, 2, 3, 4):
        raise ValueError('Invalid result summary')
    if value['kind'] not in ('results', 'open', 'clarification', 'unsupported'):
        raise ValueError('Invalid result summary')
    reply = _text(value['reply'], MAX_REPLY_BYTES)
    ctx = _context_value(value['context'], library_id)
    if value['version'] == 4 and (value['kind'] != 'results' or ctx is None or
                                  value['effect'] is not None or 'pending_intent' in value):
        raise ValueError('Invalid scene result summary')
    if ctx is not None and ctx.get('search_version', 1) != value['version']:
        raise ValueError('Invalid result summary')
    filters = None if value['filters'] is None else _filters(value['filters'])
    if type(value['total']) is not int or not 0 <= value['total'] <= 100000:
        raise ValueError('Invalid result summary')
    if type(value['has_more']) is not bool:
        raise ValueError('Invalid result summary')
    effect = value['effect']
    if (value['kind'] == 'open') != (effect is not None):
        raise ValueError('Invalid result summary')
    if effect is not None:
        if (type(effect) is not dict or set(effect) != {'type', 'asset_id'} or
                effect['type'] != 'open_asset' or value['kind'] != 'open' or
                ctx is None or effect['asset_id'] not in ctx['visible_ids']):
            raise ValueError('Invalid result summary')
    if ctx is not None and (filters != ctx['filters'] or value['total'] != ctx['total']):
        raise ValueError('Invalid result summary')
    if ctx is None and (filters is not None or value['total'] != 0 or value['has_more']):
        raise ValueError('Invalid result summary')
    if ctx is not None and value['has_more'] != (ctx['total'] > len(ctx['visible_ids'])):
        raise ValueError('Invalid result summary')
    result = dict(version=value['version'], kind=value['kind'], reply=reply, context=ctx,
                  filters=filters, total=value['total'], has_more=value['has_more'],
                  effect=None if effect is None else dict(effect))
    if 'pending_intent' in value:
        from .search_pending import (description_context_digest,
                                     exclusion_context_digest, validate_pending)
        pending = validate_pending(value['pending_intent'])
        description = pending['question'] == 'description'
        exclusion = pending['question'] == 'exclusion'
        invalid_pending = (value['version'] not in (2, 3) or
                           value['kind'] != 'clarification')
        if pending['question'] == 'library_scope':
            invalid_pending = invalid_pending or ctx is not None or value['version'] != pending['search_version']
        elif description:
            invalid_pending = invalid_pending or (
                value['version'] != 3 or ctx is None or
                ctx.get('search_version') != 3 or
                pending['binding'] != ctx['binding'] or
                pending['context_digest'] != description_context_digest(ctx))
        elif exclusion:
            invalid_pending = invalid_pending or (
                (ctx is not None and pending['binding'] != ctx['binding']) or
                pending['context_digest'] != exclusion_context_digest(ctx))
        else:
            invalid_pending = invalid_pending or ctx is not None
        if invalid_pending:
            raise ValueError('Invalid pending result')
        result['pending_intent'] = pending
    return json.loads(_json_value(result, 32 * 1024, 'result summary'))


def _stored_json(raw, maximum):
    try:
        if type(raw) is not str or len(raw.encode('utf-8')) > maximum:
            raise ValueError()
        return json.loads(raw)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise WorkspaceStoreUnavailable() from None


def _stored_context(raw, library_id):
    try:
        return _context_value(_stored_json(raw, 32 * 1024), library_id)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise WorkspaceStoreUnavailable() from None


def _stored_summary(raw, library_id):
    try:
        return _result_summary(_stored_json(raw, 32 * 1024), library_id)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise WorkspaceStoreUnavailable() from None


_SAFE_ERROR_CODES = frozenset({
    'assistant_unavailable', 'context_changed', 'request_cancelled',
    'access_denied', 'invalid_request', 'storage_unavailable', 'turn_interrupted',
    'scene_query_unsupported',
})


def _payload_fingerprint(payload):
    packed = json.dumps(payload, ensure_ascii=False, sort_keys=True,
                        separators=(',', ':'), allow_nan=False).encode('utf-8')
    return hashlib.sha256(packed).hexdigest()


def _schema_shape(db, schema_sql):
    objects = db.execute("SELECT type,name,sql FROM sqlite_master "
                         "WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
    schema_db = sqlite3.connect(':memory:')
    try:
        schema_db.executescript(schema_sql)
        expected_objects = schema_db.execute(
            "SELECT type,name,sql FROM sqlite_master "
            "WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
    finally:
        schema_db.close()
    actual_shape = [(row[0], row[1], _normalized_sql(row[2] or '')) for row in objects]
    expected_shape = [(row[0], row[1], _normalized_sql(row[2] or ''))
                      for row in expected_objects]
    return actual_shape == expected_shape


def _validate_v1_db(db):
    if (db.execute('PRAGMA application_id').fetchone()[0] != APPLICATION_ID or
            db.execute('PRAGMA user_version').fetchone()[0] != V1_SCHEMA_VERSION or
            db.execute('PRAGMA journal_mode').fetchone()[0] != 'delete'):
        raise WorkspaceStoreUnavailable()
    if not _schema_shape(db, _V1_SCHEMA_SQL):
        raise WorkspaceStoreUnavailable()


def initialize_v2(path, *, clock=time.time):
    """Exclusively create a new private DB; never initialize an existing file."""
    path = _path(path, exists=False)
    try:
        if _has_wal_sidecars(path):
            raise WorkspaceStoreUnavailable()
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(descriptor)
        with closing(sqlite3.connect(path)) as db, db:
            if db.execute('PRAGMA journal_mode=DELETE').fetchone()[0] != 'delete':
                raise WorkspaceStoreUnavailable()
            if db.execute('PRAGMA secure_delete=ON').fetchone()[0] != 1:
                raise WorkspaceStoreUnavailable()
            db.executescript(_SCHEMA_SQL)
    except WorkspaceStoreUnavailable:
        raise
    except (OSError, sqlite3.Error):
        raise WorkspaceStoreUnavailable() from None
    return AssistantWorkspaceStore(path, clock=clock)


def initialize(path, *, clock=time.time):
    """Compatibility name for explicit creation of a fresh v2 store."""
    return initialize_v2(path, clock=clock)


def offline_upgrade_v1(path):
    """Atomically upgrade a validated v1 file while it is offline."""
    path = _path(path)
    try:
        if _has_wal_sidecars(path):
            raise WorkspaceStoreUnavailable()
        before = path.lstat()
        db = sqlite3.connect(path.as_uri() + '?mode=rw', uri=True, timeout=2,
                             isolation_level=None)
        try:
            after = path.lstat()
            if ((before.st_dev, before.st_ino) != (after.st_dev, after.st_ino) or
                    _has_wal_sidecars(path)):
                raise WorkspaceStoreUnavailable()
            db.execute('PRAGMA trusted_schema=OFF')
            db.execute('PRAGMA foreign_keys=ON')
            if db.execute('PRAGMA secure_delete=ON').fetchone()[0] != 1:
                raise WorkspaceStoreUnavailable()
            _validate_v1_db(db)
            db.execute('BEGIN IMMEDIATE')
            migration_sql = '''
CREATE TABLE turn_requests (
 request_id TEXT NOT NULL,
 thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','completed','failed','interrupted')),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 expected_revision INTEGER NOT NULL CHECK(expected_revision >= 0),
 input_text TEXT NOT NULL,
 lease_id TEXT,
 lease_expires_at INTEGER,
 revision INTEGER NOT NULL CHECK(revision >= 0),
 result_summary TEXT,
 error_code TEXT,
 UNIQUE(account_id,library_id,request_id),
 CHECK((status='pending' AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL
        AND result_summary IS NULL AND error_code IS NULL) OR
       (status='completed' AND lease_id IS NULL AND lease_expires_at IS NULL
        AND result_summary IS NOT NULL AND error_code IS NULL) OR
       (status IN ('failed','interrupted') AND lease_id IS NULL AND lease_expires_at IS NULL
        AND result_summary IS NULL AND error_code IS NOT NULL))
);
CREATE INDEX turn_requests_thread ON turn_requests(thread_id,created_at);
CREATE INDEX turn_requests_expiry ON turn_requests(expires_at);
CREATE INDEX turn_requests_pending ON turn_requests(thread_id,status,lease_expires_at);
CREATE TABLE thread_context (
 thread_id TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 library_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 context_json TEXT NOT NULL
);
CREATE INDEX thread_context_expiry ON thread_context(expires_at);
'''
            for statement in migration_sql.split(';'):
                if statement.strip():
                    db.execute(statement)
            db.execute('PRAGMA user_version=2')
            db.commit()
        except BaseException:
            if db.in_transaction:
                db.rollback()
            raise
        finally:
            db.close()
        return AssistantWorkspaceStore(path)
    except WorkspaceStoreUnavailable:
        raise
    except (OSError, sqlite3.Error, ValueError):
        raise WorkspaceStoreUnavailable() from None


class AssistantWorkspaceStore:
    def __init__(self, path, *, clock=time.time):
        # Opening an existing path is safe only in mode=rw; __init__ does not
        # create or migrate the file. initialize() is the sole creation path.
        self.path = _path(path)
        self.clock = clock
        with self.connection():
            pass

    @contextmanager
    def connection(self):
        db = None
        try:
            path = _path(self.path)
            if _has_wal_sidecars(path):
                raise WorkspaceStoreUnavailable()
            before = path.lstat()
            db = sqlite3.connect(path.as_uri() + '?mode=rw', uri=True, timeout=2,
                                 isolation_level=None)
            after = path.lstat()
            if ((before.st_dev, before.st_ino) != (after.st_dev, after.st_ino) or
                    _has_wal_sidecars(path)):
                raise WorkspaceStoreUnavailable()
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA trusted_schema=OFF')
            db.execute('PRAGMA foreign_keys=ON')
            if db.execute('PRAGMA secure_delete=ON').fetchone()[0] != 1:
                raise WorkspaceStoreUnavailable()
            if (db.execute('PRAGMA application_id').fetchone()[0] != APPLICATION_ID or
                    db.execute('PRAGMA user_version').fetchone()[0] != SCHEMA_VERSION or
                    db.execute('PRAGMA journal_mode').fetchone()[0] != 'delete'):
                raise WorkspaceStoreUnavailable()
            if not _schema_shape(db, _SCHEMA_SQL):
                raise WorkspaceStoreUnavailable()
            yield db
        except WorkspaceStoreUnavailable:
            raise
        except (OSError, sqlite3.Error, ValueError):
            raise WorkspaceStoreUnavailable() from None
        finally:
            if db is not None:
                if db.in_transaction:
                    try:
                        db.rollback()
                    except sqlite3.Error:
                        pass
                db.close()

    def _begin(self, db):
        db.execute('BEGIN IMMEDIATE')

    def _prune(self, db, now):
        # Old exchanges expire at their original turn timestamp. Thread expiry
        # follows the latest activity, so fresh turns cannot immortalize old ones.
        db.execute('DELETE FROM turn_requests WHERE expires_at<=?', (now,))
        db.execute('DELETE FROM thread_context WHERE expires_at<=?', (now,))
        db.execute('DELETE FROM exchanges WHERE expires_at<=?', (now,))
        db.execute('DELETE FROM threads WHERE expires_at<=?', (now,))
        return db.execute('SELECT changes()').fetchone()[0]

    @staticmethod
    def _thread(row, exchange_count=None):
        value = dict(thread_id=row['thread_id'], library_id=row['library_id'],
                     created_at=_iso(row['created_at']), updated_at=_iso(row['updated_at']),
                     expires_at=_iso(row['expires_at']), revision=row['revision'])
        if exchange_count is not None:
            value['exchange_count'] = exchange_count
        return value

    @staticmethod
    def _exchange(row):
        return dict(exchange_id=row['exchange_id'], request_id=row['request_id'],
                    revision=row['revision'], created_at=_iso(row['created_at']),
                    expires_at=_iso(row['expires_at']),
                    input_text=row['input_text'], reply=row['reply'],
                    cards=json.loads(row['card_refs']), receipts=json.loads(row['receipt_ids']),
                    fingerprint=row['payload_fingerprint'])

    def create_thread(self, account_id, library_id, thread_id=None):
        account_id, library_id = _scope(account_id), _scope(library_id)
        ident = str(uuid.uuid4()) if thread_id is None else _uuid4(thread_id, 'thread ID')
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            if db.execute('SELECT count(*) FROM threads').fetchone()[0] >= MAX_THREADS:
                raise WorkspaceStoreUnavailable()
            try:
                db.execute('INSERT INTO threads VALUES (?,?,?,?,?,?,0)',
                           (ident, account_id, library_id, now, now,
                            now + RETENTION_SECONDS))
            except sqlite3.IntegrityError:
                raise WorkspaceStoreConflict() from None
            row = db.execute('SELECT * FROM threads WHERE thread_id=?', (ident,)).fetchone()
            result = self._thread(row, 0)
            db.commit()
            return result

    def has_questions(self, account_id, library_id):
        """Avoid invoking a model for an empty or entirely expired workspace."""
        account_id, library_id = _scope(account_id), _scope(library_id)
        now = int(self.clock())
        with self.connection() as db:
            return db.execute('''SELECT 1 FROM threads t WHERE t.account_id=? AND t.library_id=?
                AND t.expires_at>? AND EXISTS (SELECT 1 FROM exchanges e WHERE e.thread_id=t.thread_id
                    AND e.account_id=t.account_id AND e.library_id=t.library_id AND e.expires_at>?)
                LIMIT 1''', (account_id, library_id, now, now)).fetchone() is not None

    def recent_questions(self, account_id, library_id):
        """Bound cold encoding work without splitting a retained utterance."""
        account_id, library_id = _scope(account_id), _scope(library_id)
        now = int(self.clock())
        remaining = MAX_RECALL_QUESTION_BYTES
        questions = []
        with self.connection() as db:
            rows = db.execute('''SELECT t.thread_id, t.revision, e.exchange_id, e.input_text,
                    min(e.expires_at, t.expires_at) AS expiry
                FROM threads t JOIN exchanges e ON e.thread_id=t.thread_id
                    AND e.account_id=t.account_id AND e.library_id=t.library_id
                WHERE t.account_id=? AND t.library_id=? AND t.expires_at>? AND e.expires_at>?
                ORDER BY e.created_at DESC, t.updated_at DESC, t.thread_id, e.revision DESC
                LIMIT ?''', (account_id, library_id, now, now, MAX_RECALL_QUESTIONS))
            for row in rows:
                text = _text(row['input_text'], MAX_INPUT_BYTES)
                remaining -= len(text.encode('utf-8'))
                if remaining < 0:
                    break
                questions.append(RecallQuestion(row['thread_id'], row['exchange_id'], text,
                                                row['expiry'], row['revision']))
        return tuple(questions)

    def resolve_questions(self, account_id, library_id, matches, *, excerpt_terms=None):
        """Recheck each ranked exchange after inference. No cached label or stale ID can reopen it."""
        account_id, library_id = _scope(account_id), _scope(library_id)
        if (type(matches) is not tuple or len(matches) > 3 or
                not all(type(match) is RecallQuestion for match in matches) or
                len({match.thread_id for match in matches}) != len(matches)):
            raise ValueError('Invalid question selection')
        if excerpt_terms is not None and (
                type(excerpt_terms) is not dict or set(excerpt_terms) != {m.thread_id for m in matches} or
                any(type(value) is not str or not value for value in excerpt_terms.values())):
            raise ValueError('Invalid question excerpt')
        now = int(self.clock())
        items = []
        excerpts = {}
        with self.connection() as db:
            # Compare the entire set against a single live read snapshot.
            db.execute('BEGIN')
            for match in matches:
                row = db.execute('''SELECT t.*, e.input_text, (SELECT count(*) FROM exchanges x
                        WHERE x.thread_id=t.thread_id AND x.account_id=t.account_id
                        AND x.library_id=t.library_id AND x.expires_at>?) AS exchange_count
                    FROM threads t JOIN exchanges e ON e.thread_id=t.thread_id
                        AND e.account_id=t.account_id AND e.library_id=t.library_id
                    WHERE t.account_id=? AND t.library_id=? AND t.thread_id=?
                        AND e.exchange_id=? AND t.expires_at>? AND e.expires_at>?''',
                    (now, account_id, library_id, match.thread_id, match.exchange_id, now, now)).fetchone()
                if (row is not None and row['revision'] == match.thread_revision
                        and row['input_text'] == match.text and match.expires_at > now):
                    item = self._thread(row, row['exchange_count'])
                    # Reuse the exact-match excerpt so a date near the end of a
                    # long question is visible, without returning the full text.
                    if excerpt_terms is None:
                        item['label'] = self._display_label(row['input_text'])
                    else:
                        term = excerpt_terms[match.thread_id]
                        excerpts[match.thread_id] = row['input_text'], term
                        item['label'] = self._display_match(row['input_text'], term)
                    items.append(item)
        if len(excerpts) > 1:
            self._distinguish_day_labels(items, excerpts)
        return items

    def list_threads(self, account_id, library_id, *, limit=50, include_labels=False, before=None,
                     label_query=None, question_query=None, recall=None):
        account_id, library_id = _scope(account_id), _scope(library_id)
        if (type(limit) is not int or not 1 <= limit <= 100 or
                type(include_labels) is not bool):
            raise ValueError('Invalid limit')
        if question_query is not None:
            if not include_labels or label_query is not None:
                raise ValueError('Question search requires labeled threads and a single query')
            question_query = ' '.join(_text(question_query, MAX_THREAD_LABEL_QUERY_BYTES).split()).casefold()
        related = None
        if recall is not None:
            if question_query is None or before is not None or limit > 3:
                raise ValueError('Related conversations require a bounded first-page question search')
            related = _recall_matcher(question_query, recall)
            if related is None:
                return []
        if label_query is not None:
            if not include_labels:
                raise ValueError('Label search requires labeled threads')
            label_query = ' '.join(_text(label_query, MAX_THREAD_LABEL_QUERY_BYTES).split()).casefold()
        position_filter, position_args = '', ()
        if before is not None:
            if (type(before) is not tuple or len(before) != 2
                    or type(before[0]) is not int or not 0 <= before[0] <= MAX_THREAD_TIMESTAMP):
                raise ValueError('Invalid list position')
            updated_at, thread_id = before
            position_filter = 'AND t.updated_at<=? AND (t.updated_at<? OR t.thread_id>?)'
            position_args = (updated_at, updated_at, _uuid4(thread_id, 'thread ID'))
        # Labels are an explicit presentation opt-in. Keeping the default
        # projection unchanged preserves the original strict list contract.
        now = int(self.clock())
        first_question = '''(SELECT e.input_text FROM exchanges e WHERE e.thread_id=t.thread_id
                AND e.account_id=t.account_id AND e.library_id=t.library_id AND e.expires_at>?
                ORDER BY e.revision LIMIT 1)'''
        label_projection = f', {first_question} AS label_question' if include_labels else ''
        label_args = (now,) if include_labels else ()
        match_join, match_join_args = '', ()
        label_filter, label_filter_args = '', ()
        with self.connection() as db:
            if question_query is not None:
                # Only committed input_text participates. The indexed revision walk
                # stops at the newest live match for each scoped candidate thread.
                def matches_question(question):
                    if related is not None:
                        return int(related(question) is not None)
                    return int(question_query in ' '.join(question.split()).casefold())

                db.create_function('matches_thread_question', 1, matches_question, deterministic=True)
                label_projection, label_args = ', matched.input_text AS label_question', ()
                match_join = '''JOIN exchanges matched ON matched.thread_id=t.thread_id
                    AND matched.account_id=t.account_id AND matched.library_id=t.library_id
                    AND matched.revision=(SELECT e.revision FROM exchanges e WHERE e.thread_id=t.thread_id
                        AND e.account_id=t.account_id AND e.library_id=t.library_id AND e.expires_at>?
                        AND matches_thread_question(e.input_text) ORDER BY e.revision DESC LIMIT 1)'''
                match_join_args = (now,)
            if label_query is not None:
                def matches_label(question):
                    label = self._display_label(question) or ''
                    return int(label_query in label.casefold())

                db.create_function('matches_thread_label', 1, matches_label, deterministic=True)
                label_filter = f'AND matches_thread_label({first_question})'
                label_filter_args = (now,)
            rows = db.execute(f'''SELECT t.*, (SELECT count(*) FROM exchanges e
                WHERE e.thread_id=t.thread_id AND e.account_id=t.account_id
                AND e.library_id=t.library_id AND e.expires_at>?) AS exchange_count
                {label_projection}
                FROM threads t {match_join} WHERE t.account_id=? AND t.library_id=? AND t.expires_at>?
                {position_filter} {label_filter}
                ORDER BY t.updated_at DESC,t.thread_id LIMIT ?''',
                (now, *label_args, *match_join_args, account_id, library_id, now,
                 *position_args, *label_filter_args, limit)).fetchall()
            results = []
            for row in rows:
                item = self._thread(row, row['exchange_count'])
                if include_labels:
                    question = row['label_question']
                    if related is not None:
                        question = unicodedata.normalize('NFC', question)
                        item['label'] = self._display_match(question, *related(question))
                    elif question_query is not None:
                        item['label'] = self._display_match(question, question_query)
                    else:
                        item['label'] = self._display_label(question)
                results.append(item)
            return results

    @staticmethod
    def _display_label(value):
        if value is None:
            return None
        value = _text(value, MAX_INPUT_BYTES)
        collapsed = ' '.join(value.split())
        if len(collapsed) <= 64:
            return collapsed or None
        return collapsed[:63].rstrip() + '…'

    @staticmethod
    def _match_parts(value, query, offset=None):
        collapsed = ' '.join(_text(value, MAX_INPUT_BYTES).split())
        # Casefold can expand a character (e.g. ß -> ss). Recover the source
        # span before choosing context so the label keeps the user's spelling.
        if offset is None:
            offset = collapsed.casefold().index(query)
        offsets = list(accumulate((len(char.casefold()) for char in collapsed), initial=0))
        start = bisect_right(offsets, offset) - 1
        end = bisect_left(offsets, offset + len(query))

        def visible(text):
            return ''.join(char for char in text if char in '\u200c\u200d' or
                           unicodedata.category(char) not in ('Cc', 'Cf'))

        return visible(collapsed[:start]), visible(collapsed[start:end]), visible(collapsed[end:])

    @staticmethod
    def _display_match(value, query, offset=None):
        before, match, after = AssistantWorkspaceStore._match_parts(value, query, offset)
        text = before + match + after
        if len(text) <= 64:
            return text.strip() or '…'
        left = max(0, len(before) - max(0, (62 - len(match)) // 2))
        left = min(left, len(text) - 63)
        right = left + 64 - int(left > 0)
        if right < len(text):
            right -= 1
        return ('…' if left else '') + text[left:right].strip() + ('…' if right < len(text) else '')

    @staticmethod
    def _day_tail(day, after):
        """Show what happened, skipping a trailing request to display it."""
        suffix = re.search(
            r'(?<=[.!?。！？])\s*(?:(?:can|could|would) (?:you|i|we) (?:find|show|see|watch|play) '
            r'(?:it|(?:that|the) (?:photo|video|clip))|(?:可以|能)?(?:找出来|发给我|看看)吗)[?？]$',
            after, re.I | re.ASCII)
        text = after[:suffix.start()] if suffix else after
        width = 64 - len(day) - len(' … ') - int(bool(suffix))
        if width <= 0 or len(after.strip()) <= width:
            return None
        start = max(0, len(text) - width)
        if start and re.fullmatch(r'\w\w', text[start-1:start+1], re.ASCII):
            space = text.find(' ', start)
            if space >= 0:
                start = space + 1
        fragment = text[start:].strip()
        if len(fragment) < width // 2:
            return None
        return day + ' … ' + fragment + ('…' if suffix else '')

    @classmethod
    def _distinguish_day_labels(cls, items, excerpts):
        """Keep the date and show more than the opening of a long request.

        Only use the live, rechecked rows. No other question, even in the
        same thread, can supply words or influence the excerpt boundary.
        """
        def key(label):
            return unicodedata.normalize('NFKC', label).casefold()

        groups = {}
        for item in items:
            label = item['label']
            # A common opening filling two thirds of a clipped label can
            # leave just the first few letters of the distinguishing word.
            opening = key(label[:42]) if label.endswith('…') else key(label)
            groups.setdefault((label.endswith('…'), opening), []).append(item)
        tails = {}
        for group in groups.values():
            if len(group) < 2:
                item = group[0]
                if item['label'].endswith('…'):
                    _, day, after = cls._match_parts(*excerpts[item['thread_id']])
                    tails[item['thread_id']] = cls._day_tail(day, after)
                continue
            parts = [cls._match_parts(*excerpts[item['thread_id']]) for item in group]
            # Prefer the words following the date. If the difference comes
            # before it, measure the common suffix from the date backwards.
            for side in (2, 0):
                texts = [p[side].strip() for p in parts]
                if not all(texts) or len(set(map(key, texts))) != len(texts):
                    continue
                same = len(os.path.commonprefix(texts if side else [s[::-1] for s in texts]))
                alternatives = []
                for text, (_, day, _) in zip(texts, parts):
                    # Reserve space for the date, the gap and a continuation.
                    width = 64 - len(day) - len(' … ') - 1
                    if width < 1:
                        break
                    pivot = same if side else len(text) - same
                    start = max(0, min(pivot - width // 3, len(text) - width))
                    end = start + width
                    if start and (space := text.find(' ', start, pivot)) >= 0:
                        start = space + 1
                    # Don't cut a word in half on the far side of the
                    # difference. Keep scripts without spaces intact.
                    if end < len(text) and (space := text.rfind(' ', pivot + 1, end + 1)) > pivot:
                        end = space
                    fragment = text[start:end].strip()
                    if side:
                        choice = day + ' … ' + fragment + ('…' if end < len(text) else '')
                    else:
                        choice = ('…' if start else '') + fragment + ' … ' + day
                    alternatives.append(choice)
                keys = set(map(key, alternatives))
                others = {key(item['label']) for item in items if item not in group}
                if len(keys) == len(group) and keys.isdisjoint(others):
                    for item, choice in zip(group, alternatives):
                        item['label'] = choice
                    break

        # Two labels can differ solely in their opening ("Could you…",
        # "Where is…"). For distinct but truncated requests with an early
        # date, try the end of the question where the event is described.
        # Keep the original choices if this would collapse different chats.
        choices = [tails.get(item['thread_id']) or item['label'] for item in items]
        if len(set(map(key, choices))) == len(items):
            for item, label in zip(items, choices):
                item['label'] = label

    def get_thread(self, account_id, library_id, thread_id, *,
                   include_scene_reword=False, include_pending_turn=False):
        if type(include_scene_reword) is not bool or type(include_pending_turn) is not bool:
            raise ValueError('Invalid thread projection')
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        now = int(self.clock())
        with self.connection() as db:
            db.execute('BEGIN')
            row = db.execute('''SELECT * FROM threads WHERE thread_id=? AND account_id=?
                AND library_id=? AND expires_at>?''',
                             (thread_id, account_id, library_id, now)).fetchone()
            if row is None:
                raise WorkspaceStoreMissing()
            exchanges = db.execute('''SELECT * FROM exchanges WHERE thread_id=? AND account_id=?
                AND library_id=? AND expires_at>? ORDER BY revision''',
                                  (thread_id, account_id, library_id, now)).fetchall()
            latest = db.execute('''SELECT request_id FROM turn_requests WHERE thread_id=?
                AND account_id=? AND library_id=? AND status='completed' AND expires_at>?
                AND revision<=? ORDER BY revision DESC LIMIT 1''',
                (thread_id, account_id, library_id, now, row['revision'])).fetchone()
            result = dict(version=1, thread=self._thread(row, len(exchanges)),
                          exchanges=[self._exchange(item) for item in exchanges],
                          latest_request_id=None if latest is None else latest['request_id'])
            if include_scene_reword or include_pending_turn:
                # A later request supersedes both a refusal cue and a pending turn.
                newest = db.execute('''SELECT request_id,status,error_code,expires_at,
                    expected_revision,revision,input_text FROM turn_requests
                    WHERE thread_id=? AND account_id=? AND library_id=?
                    ORDER BY rowid DESC LIMIT 1''',
                    (thread_id, account_id, library_id)).fetchone()
            if include_pending_turn:
                pending = None
                if (newest is not None and newest['status'] == 'pending'
                        and newest['expires_at'] > now
                        and newest['revision'] == newest['expected_revision'] == row['revision']):
                    try:
                        pending = dict(version=1,
                            request_id=_uuid4(newest['request_id'], 'request ID'),
                            revision=_expected_revision(newest['revision']),
                            text=_text(newest['input_text'], MAX_INPUT_BYTES))
                    except ValueError:
                        raise WorkspaceStoreUnavailable() from None
                result['pending_turn'] = pending
            if include_scene_reword:
                cue = None
                if (newest is not None and newest['status'] == 'failed' and
                        newest['error_code'] == 'scene_query_unsupported' and
                        newest['expires_at'] > now and
                        type(newest['revision']) is int and
                        type(newest['expected_revision']) is int and
                        type(row['revision']) is int and
                        newest['revision'] == newest['expected_revision'] == row['revision']):
                    query = newest['input_text']
                    try:
                        if (type(query) is not str or len(query.encode('utf-8')) > 512 or
                                any(ord(char) < 32 or 0x7f <= ord(char) < 0xa0 for char in query)):
                            raise ValueError()
                        request_id = _uuid4(newest['request_id'], 'request ID')
                    except (ValueError, UnicodeError):
                        raise WorkspaceStoreUnavailable() from None
                    if query.replace('\ufeff', '').strip():
                        cue = dict(version=1, request_id=request_id,
                                   revision=newest['revision'], query=query)
                result['scene_reword'] = cue
            return result

    def get_scene_page_source(self, account_id, library_id, thread_id, request_id,
                              expected_revision):
        """Read the latest completed scene result without mutating its history.

        The selected request must still be the newest retained request across
        every status. A newer pending, failed, interrupted, or expired row
        therefore blocks continuation instead of reviving an older ranking.
        The opaque source tuple is for an exact post-inference reread only; it
        carries no authorization or ranking authority by itself.
        """
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        request_id = _uuid4(request_id, 'request ID')
        expected_revision = _expected_revision(expected_revision)
        now = int(self.clock())
        with self.connection() as db:
            db.execute('BEGIN')
            thread = db.execute('''SELECT *
                FROM threads WHERE thread_id=? AND account_id=? AND library_id=? AND expires_at>?''',
                (thread_id, account_id, library_id, now)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if type(thread['revision']) is not int or thread['revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            newest = db.execute('''SELECT rowid AS _request_rowid,* FROM turn_requests
                WHERE thread_id=? AND account_id=? AND library_id=?
                ORDER BY rowid DESC LIMIT 1''',
                (thread_id, account_id, library_id)).fetchone()
            if newest is None or newest['request_id'] != request_id:
                raise WorkspaceStoreConflict()
            if (newest['status'] != 'completed' or type(newest['expires_at']) is not int
                    or newest['expires_at'] <= now or type(newest['revision']) is not int
                    or type(newest['expected_revision']) is not int
                    or newest['revision'] != expected_revision
                    or newest['expected_revision'] + 1 != expected_revision
                    or newest['error_code'] is not None or newest['result_summary'] is None):
                raise WorkspaceStoreConflict()
            summary = _stored_summary(newest['result_summary'], library_id)
            if (summary['version'] != 4 or summary['kind'] != 'results'
                    or summary['context'] is None or summary['context']['search_version'] != 4
                    or summary['context']['scene']['scope']['library_id'] != library_id
                    or newest['input_text'] != summary['context']['scene']['query']):
                raise WorkspaceStoreConflict()
            identity = (
                thread['thread_id'], thread['account_id'], thread['library_id'],
                thread['revision'], thread['expires_at'],
                newest['_request_rowid'], newest['request_id'], newest['thread_id'],
                newest['account_id'], newest['library_id'], newest['status'],
                newest['created_at'], newest['expires_at'], newest['expected_revision'],
                newest['input_text'], newest['lease_id'], newest['lease_expires_at'],
                newest['revision'], newest['result_summary'], newest['error_code'])
            return {'thread': self._thread(thread, 0),
                    'request': {'request_id': newest['request_id'],
                                'status': newest['status'],
                                'expected_revision': newest['expected_revision'],
                                'revision': newest['revision'],
                                'expires_at': newest['expires_at'],
                                'input_text': newest['input_text']},
                    'summary': summary, 'source_identity': identity}

    def get_result_page_source(self, account_id, library_id, thread_id, request_id,
                               expected_revision, *, pick_source=None):
        """Read the latest completed ordinary result turn for pagination.

        A newer request of any status, an expired request, or a changed thread
        revision blocks paging. The returned identity is used for an exact
        post-search reread; it carries no authorization or filter authority.
        A picked page may refer to an earlier result, but the latest turn
        remains the authority. Read both rows in the same snapshot.
        """
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        request_id = _uuid4(request_id, 'request ID')
        expected_revision = _expected_revision(expected_revision)
        now = int(self.clock())
        with self.connection() as db:
            db.execute('BEGIN')
            thread = db.execute('''SELECT * FROM threads WHERE thread_id=?
                AND account_id=? AND library_id=? AND expires_at>?''',
                (thread_id, account_id, library_id, now)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if type(thread['revision']) is not int or thread['revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            newest = db.execute('''SELECT rowid AS _request_rowid,* FROM turn_requests
                WHERE thread_id=? AND account_id=? AND library_id=?
                ORDER BY rowid DESC LIMIT 1''',
                (thread_id, account_id, library_id)).fetchone()
            if newest is None or newest['request_id'] != request_id:
                raise WorkspaceStoreConflict()
            if (newest['status'] != 'completed' or type(newest['expires_at']) is not int
                    or newest['expires_at'] <= now or type(newest['revision']) is not int
                    or type(newest['expected_revision']) is not int
                    or newest['revision'] != expected_revision
                    or newest['expected_revision'] + 1 != expected_revision
                    or newest['error_code'] is not None or newest['result_summary'] is None):
                raise WorkspaceStoreConflict()
            summary = _stored_summary(newest['result_summary'], library_id)
            context = summary['context']
            if (summary['version'] not in (1, 2, 3) or summary['kind'] != 'results'
                    or context is None or context.get('search_version', 1) != summary['version']
                    or context['library_id'] != library_id
                    or type(summary['total']) is not int or summary['total'] != context['total']
                    or summary['effect'] is not None):
                raise WorkspaceStoreConflict()
            identity = (
                thread['thread_id'], thread['account_id'], thread['library_id'],
                thread['revision'], thread['expires_at'],
                newest['_request_rowid'], newest['request_id'], newest['thread_id'],
                newest['account_id'], newest['library_id'], newest['status'],
                newest['created_at'], newest['expires_at'], newest['expected_revision'],
                newest['input_text'], newest['lease_id'], newest['lease_expires_at'],
                newest['revision'], newest['result_summary'], newest['error_code'])
            if pick_source is not None:
                earlier = db.execute('''SELECT rowid, * FROM turn_requests WHERE thread_id=?
                    AND account_id=? AND library_id=? AND request_id=? AND rowid<?
                    AND status='completed' AND error_code IS NULL AND expires_at>?
                    AND revision=expected_revision+1 AND revision<?''',
                    (thread_id, account_id, library_id, _uuid4(pick_source, 'pick source'),
                     newest['_request_rowid'], now, expected_revision)).fetchone()
                if earlier is None:
                    raise WorkspaceStoreConflict()
                origin = _stored_summary(earlier['result_summary'], library_id)
                selected = origin['context']
                if (origin['version'] != summary['version'] or origin['kind'] != 'results'
                        or origin['effect'] is not None or not selected
                        or selected.get('search_version', 1) != summary['version']
                        or selected['library_id'] != library_id or selected['binding'] != context['binding']
                        or origin['total'] != selected['total'] or selected['total'] < 1):
                    raise WorkspaceStoreConflict()
                identity += (tuple(earlier),)
                summary = origin
            return {'thread': self._thread(thread, 0),
                    'request': {'request_id': newest['request_id'],
                                'status': newest['status'],
                                'expected_revision': newest['expected_revision'],
                                'revision': newest['revision'],
                                'expires_at': newest['expires_at'],
                                'input_text': newest['input_text']},
                    'summary': summary, 'source_identity': identity}

    def get_thread_history_page(self, account_id, library_id, thread_id,
                                snapshot_revision, before_revision):
        """Read one immutable page and its owning revision in a DB snapshot."""
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        snapshot_revision = _expected_revision(snapshot_revision)
        before_revision = _expected_revision(before_revision)
        if before_revision < 1 or before_revision > snapshot_revision:
            raise ValueError('Invalid history cursor')
        now = int(self.clock())
        with self.connection() as db:
            db.execute('BEGIN')
            thread = db.execute('''SELECT revision FROM threads WHERE thread_id=?
                AND account_id=? AND library_id=? AND expires_at>?''',
                (thread_id, account_id, library_id, now)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if thread['revision'] != snapshot_revision:
                raise WorkspaceStoreConflict()
            rows = db.execute('''SELECT * FROM exchanges WHERE thread_id=? AND account_id=?
                AND library_id=? AND expires_at>? AND revision<? ORDER BY revision DESC LIMIT ?''',
                (thread_id, account_id, library_id, now, before_revision,
                 HISTORY_PAGE_SIZE + 1)).fetchall()
            has_older = len(rows) > HISTORY_PAGE_SIZE
            page = rows[:HISTORY_PAGE_SIZE]
            page.reverse()
            return dict(version=1, thread_id=thread_id,
                        snapshot_revision=snapshot_revision,
                        before_revision=before_revision,
                        exchanges=[self._exchange(item) for item in page],
                        has_older_exchanges=has_older)

    def delete_thread(self, account_id, library_id, thread_id, expected_revision):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        expected_revision = _expected_revision(expected_revision)
        with self.connection() as db:
            self._begin(db)
            self._prune(db, int(self.clock()))
            row = db.execute('''SELECT revision FROM threads WHERE thread_id=? AND account_id=?
                AND library_id=?''', (thread_id, account_id, library_id)).fetchone()
            if row is None:
                raise WorkspaceStoreMissing()
            if row['revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            db.execute('DELETE FROM threads WHERE thread_id=? AND account_id=? AND library_id=?',
                       (thread_id, account_id, library_id))
            db.commit()
            return dict(thread_id=thread_id, deleted=True)

    def append_exchange(self, account_id, library_id, thread_id, request_id,
                        expected_revision, input_text, reply, cards, receipts):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        request_id = _uuid4(request_id, 'request ID')
        expected_revision = _expected_revision(expected_revision)
        input_text = _text(input_text, MAX_INPUT_BYTES)
        reply = _text(reply, MAX_REPLY_BYTES)
        cards = _card_refs(cards)
        receipts = _receipt_ids(receipts)
        payload = dict(expected_revision=expected_revision, input_text=input_text,
                       reply=reply, cards=cards, receipts=receipts)
        fingerprint = _payload_fingerprint(payload)
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            # Resolve a lost-response retry before testing its now-stale CAS.
            prior = db.execute('''SELECT * FROM exchanges WHERE account_id=? AND library_id=?
                AND request_id=?''', (account_id, library_id, request_id)).fetchone()
            if prior is not None:
                if prior['thread_id'] != thread_id or prior['payload_fingerprint'] != fingerprint:
                    raise WorkspaceStoreConflict()
                result = dict(thread_id=thread_id, revision=prior['revision'],
                              exchange=self._exchange(prior), replayed=True)
                db.commit()
                return result
            thread = db.execute('''SELECT * FROM threads WHERE thread_id=? AND account_id=?
                AND library_id=? AND expires_at>?''',
                                (thread_id, account_id, library_id, now)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if db.execute("SELECT 1 FROM turn_requests WHERE thread_id=? AND status='pending'",
                          (thread_id,)).fetchone() is not None:
                raise WorkspaceStoreConflict()
            if thread['revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            if db.execute('SELECT count(*) FROM exchanges').fetchone()[0] >= MAX_EXCHANGES:
                raise WorkspaceStoreUnavailable()
            if db.execute('SELECT count(*) FROM exchanges WHERE thread_id=?',
                          (thread_id,)).fetchone()[0] >= MAX_EXCHANGES_PER_THREAD:
                raise WorkspaceStoreUnavailable()
            revision = expected_revision + 1
            exchange_id = str(uuid.uuid4())
            expires_at = now + RETENTION_SECONDS
            db.execute('''INSERT INTO exchanges(exchange_id,thread_id,account_id,library_id,request_id,
                revision,created_at,expires_at,input_text,reply,card_refs,receipt_ids,payload_fingerprint)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                       (exchange_id, thread_id, account_id, library_id, request_id, revision,
                        now, expires_at, input_text, reply,
                        json.dumps(cards, ensure_ascii=False, sort_keys=True, separators=(',', ':')),
                        json.dumps(receipts, separators=(',', ':')), fingerprint))
            db.execute('UPDATE threads SET updated_at=?,expires_at=?,revision=? WHERE thread_id=?',
                       (now, expires_at, revision, thread_id))
            row = db.execute('SELECT * FROM exchanges WHERE exchange_id=?', (exchange_id,)).fetchone()
            result = dict(thread_id=thread_id, revision=revision,
                          exchange=self._exchange(row), replayed=False)
            db.commit()
            return result

    @staticmethod
    def _turn_view(row, *, replayed=False):
        result_summary = (_stored_summary(row['result_summary'], row['library_id'])
                          if row['status'] == 'completed' else None)
        return dict(request_id=row['request_id'], thread_id=row['thread_id'],
                    status=row['status'], lease_id=row['lease_id'],
                    context=(None if result_summary is None else result_summary['context']),
                    revision=row['revision'], result_summary=result_summary,
                    error_code=row['error_code'], replayed=replayed)

    @staticmethod
    def _context_for(db, thread_id, account_id, library_id, now):
        row = db.execute('''SELECT context_json FROM thread_context WHERE thread_id=?
            AND account_id=? AND library_id=? AND expires_at>?''',
                         (thread_id, account_id, library_id, now)).fetchone()
        return (None if row is None else _stored_context(row['context_json'], library_id))

    @staticmethod
    def _search_restore_position(trail, action, complete):
        if action == 'first' and complete and trail:
            return 0
        if action == 'two_back' and len(trail) >= 3:
            return len(trail) - 3
        return None

    @staticmethod
    def _prior_search_for(db, thread_id, account_id, library_id, revision, now, current, action):
        """Rebuild the short search trail inside the turn reservation transaction.

        Only return a candidate context. The protected search engine must still
        validate the current and target snapshots before projecting any cards.
        """
        from .search_explanation import search_history_action
        immediate = action == 'step'
        limit = 2 if immediate else SEARCH_RECALL_TURNS
        rows = db.execute('''SELECT status,revision,expected_revision,created_at,input_text,result_summary
            FROM turn_requests WHERE thread_id=? AND account_id=? AND library_id=?
            AND (status='completed' OR (? AND status!='pending'))
            AND expires_at>? AND revision>? AND revision<=? ORDER BY revision LIMIT ?''',
            (thread_id, account_id, library_id, immediate, now, revision - limit, revision, limit + 1))
        if immediate:
            # "Undo that" isn't a request to walk history. The last exchange
            # itself must have changed exactly one filter. Never jump past an
            # open, a question, an interrupted attempt or an earlier undo.
            from .search_pending import PENDING_TTL_SECONDS
            rows = tuple(rows)
            if (len(rows) != 2 or [row['revision'] for row in rows] != [revision - 1, revision]
                    or any(row['status'] != 'completed' or row['expected_revision'] != row['revision'] - 1
                           for row in rows)
                    or not rows[0]['created_at'] <= rows[1]['created_at'] <= now
                    or now - rows[1]['created_at'] > PENDING_TTL_SECONDS
                    or search_history_action(rows[1]['input_text'])):
                return None
        trail = []
        last = 0
        complete = True
        for row in rows:
            if row['revision'] != last + 1 or row['expected_revision'] != row['revision'] - 1:
                trail.clear()
                complete = False
            last = row['revision']
            summary = _stored_summary(row['result_summary'], library_id)
            context = summary['context']
            scope_break = summary['version'] != current['search_version'] or 'pending_intent' in summary
            if (not scope_break and complete and not trail and context is None
                    and summary['kind'] in ('clarification', 'unsupported')):
                # An opening question with no search or pending intent does
                # not obscure the first position in the conversation.
                continue
            if (scope_break or context is None or context['binding'] != current['binding']
                    or not context['filters']):
                trail.clear()
                complete = False
                continue
            history_action = search_history_action(row['input_text']) if summary['kind'] == 'results' else None
            if history_action in ('first', 'two_back'):
                # The same result can appear more than once in the trail. A
                # recorded return must prune to its position, even when the
                # destination and the result being left have identical filters.
                position = AssistantWorkspaceStore._search_restore_position(trail, history_action, complete)
                if position is not None and trail[position] == context:
                    del trail[position + 1:]
                    continue
                # The original destination can have aged out of this window.
                # Its recorded result only establishes a new available suffix.
                trail.clear()
                complete = False
            # Questions, ordinal opens and repeated identical searches are
            # transparent. A numbered asset lookup never becomes a search.
            if trail and trail[-1] == context:
                continue
            if summary['kind'] != 'results':
                trail.clear()
                complete = False
                continue
            if history_action:
                # A successful return discards the intervening branch, so two
                # consecutive requests walk backwards instead of toggling.
                while trail and trail[-1] != context:
                    trail.pop()
                if not trail:
                    complete = False
            if not trail or trail[-1] != context:
                trail.append(context)
        if last != revision or not trail or trail[-1] != current:
            return None
        if action in ('first', 'two_back'):
            position = AssistantWorkspaceStore._search_restore_position(trail, action, complete)
            return None if position is None else trail[position]
        if action in ('matches', 'recent'):
            candidates = trail if action == 'recent' else trail[:-1]
            return next((item for item in reversed(candidates) if item['total'] > 0), None)
        if len(trail) < 2:
            return None
        if action in ('filter', 'step'):
            before, after = trail[-2]['filters'], current['filters']
            if sum(before.get(k) != after.get(k) for k in before.keys() | after.keys()) != 1:
                return None
        return trail[-2]

    @classmethod
    def _month_question_for(cls, db, thread_id, account_id, library_id, revision, now, current):
        """Find a day or same-place question with at most one adjacent date fragment."""
        from .search_refinement import month_answer, month_question
        # A canceled or failed attempt shares the last completion's revision.
        # Never go past it or pick an older question from a different result.
        rows = db.execute('''SELECT status,revision,expected_revision,created_at,input_text,result_summary
            FROM turn_requests WHERE thread_id=? AND account_id=? AND library_id=?
            AND status!='pending' AND expires_at>? AND revision BETWEEN ? AND ?
            ORDER BY revision DESC,(status='completed') ASC LIMIT 2''',
            (thread_id, account_id, library_id, now, revision - 1, revision))
        partial = None
        latest = now
        for row in rows:
            if (row['status'] != 'completed' or row['revision'] != revision
                    or row['expected_revision'] != revision - 1 or row['created_at'] > latest):
                return None
            summary = _stored_summary(row['result_summary'], library_id)
            if (summary['kind'] != 'clarification' or 'pending_intent' in summary
                    or summary['context'] != current or summary['version'] != current['search_version']):
                return None
            if month_question(row['input_text'], current['filters']):
                return {'topic': 'month_day', 'question': row['input_text'],
                        'partial': partial, 'asked_at': row['created_at']}
            # Accept at most one adjacent date fragment. Recover the original
            # question's timestamp and the place reference that preceded it.
            focus = cls._region_period_prompt(db, thread_id, account_id, library_id,
                                              revision, now, current, row=row)
            if focus:
                return {**focus, 'partial': partial}
            fragment = month_answer(row['input_text'])
            if not fragment or None not in fragment:
                return None
            partial = row['input_text']
            latest = row['created_at']
            revision -= 1
        return None

    @staticmethod
    def _last_clarification(db, thread_id, account_id, library_id, revision, now, current):
        """A failed intervening attempt, changed source or different version ends the question."""
        row = db.execute('''SELECT status,expected_revision,created_at,input_text,result_summary
            FROM turn_requests WHERE thread_id=? AND account_id=? AND library_id=?
            AND status!='pending' AND expires_at>? AND revision=?
            ORDER BY (status='completed') ASC LIMIT 1''',
            (thread_id, account_id, library_id, now, revision)).fetchone()
        if not row or row['status'] != 'completed' or row['expected_revision'] != revision - 1:
            return None
        summary = _stored_summary(row['result_summary'], library_id)
        if (summary['kind'] != 'clarification' or 'pending_intent' in summary
                or summary['context'] != current or summary['version'] != current['search_version']):
            return None
        return row

    @classmethod
    def _region_period_prompt(cls, db, thread_id, account_id, library_id, revision, now, current, *, row=None):
        from .result_explanation import region_period
        if row is None:
            row = cls._last_clarification(db, thread_id, account_id, library_id, revision, now, current)
        request = row and region_period(row['input_text'])
        if not request or request[0] != 'ask':
            return None
        # Restore only the reference. The authorized reader must resolve the
        # region again from the current page, never from a saved answer.
        focus = cls._result_focus_for(db, thread_id, account_id, library_id, revision - 1, now, current)
        return {'topic': 'region_period_reply', 'question': row['input_text'],
                'asked_at': row['created_at'], 'focus': focus}

    @classmethod
    def _recorded_day_prompt(cls, db, thread_id, account_id, library_id, revision, now, current):
        """Resolve just the last clarification against the date answer that caused it."""
        from .search_refinement import recorded_day_target
        row = cls._last_clarification(db, thread_id, account_id, library_id, revision, now, current)
        if not row or not recorded_day_target(row['input_text']):
            return None
        focus = cls._result_focus_for(db, thread_id, account_id, library_id, revision - 1, now, current,
                                      temporal=True)
        if focus and focus['topic'] == 'recorded_range':
            return {'topic': 'recorded_day_reply', 'scope': focus['scope'],
                    'question': row['input_text'], 'asked_at': row['created_at']}

    @staticmethod
    def _day_reference_for(db, thread_id, account_id, library_id, revision, now, current, request):
        """Find the original search and previous choice in a series of day filters."""
        from .assistant_query_plan import _valid_previous
        from .search_explanation import capture_day_request, result_date_scope
        rows = db.execute('''SELECT status,revision,expected_revision,input_text,result_summary
            FROM turn_requests WHERE thread_id=? AND account_id=? AND library_id=?
            AND status!='pending' AND expires_at>? AND revision>? AND revision<=?
            ORDER BY revision DESC, (status='completed') ASC LIMIT ?''',
            (thread_id, account_id, library_id, now, revision - SEARCH_RECALL_TURNS,
             revision, SEARCH_RECALL_TURNS))
        days = []
        for row in rows:
            # A failed attempt has the preceding completion's revision.
            if (row['status'] != 'completed' or row['revision'] != revision
                    or row['expected_revision'] != revision - 1):
                return {}
            revision -= 1
            summary = _stored_summary(row['result_summary'], library_id)
            context = summary['context']
            if (summary['kind'] != 'results' or 'pending_intent' in summary or not context
                    or summary['version'] != current['search_version'] or not context['filters']
                    or context['binding'] != current['binding'] or (not days and context != current)):
                return {}
            prior = capture_day_request(row['input_text'])
            if prior is None:
                scope = result_date_scope(row['input_text'])
                if not days:
                    if scope and request[1] is None:
                        return {'result_focus': {'topic': 'date_span', 'scope': scope}}
                    return {}
                break
            if not days and prior[0] == request[0]:
                return {}  # Repeating the same edge needs only the current search.
            days.append((context, prior[1], prior[0]))
        else:
            return {}

        # The first day may narrow the media type, including by reference
        # to a scoped date answer. Each later comparison keeps that type.
        original = dict(context['filters'])
        bounds = original.pop('date', {})
        if 'date' in context['filters'] and not _valid_previous({'date': bounds}):
            return {}
        media = days[-1][1] or scope
        if media in ('image', 'video'):
            if media not in original.get('media', ['image', 'video']):
                return {}
            original['media'] = [media]
        for selected, _, _ in days:
            filters = dict(selected['filters'])
            date = filters.pop('date', None)
            if (filters != original or not 0 < selected['total'] <= context['total']
                    or not _valid_previous({'date': date}) or date['from'] != date['to']
                    or (bounds.get('from') and date['from'] < bounds['from'])
                    or (bounds.get('to') and date['to'] > bounds['to'])):
                return {}
        if request[1] in ('image', 'video') and original.get('media') != [request[1]]:
            return {}
        # With a busiest-day filter between the endpoints, the last
        # selection can no longer be inferred from the new request.
        return {'prior_search': context, 'result_focus': {'topic': 'day_series', 'edge': days[0][2]}}

    @staticmethod
    def _result_focus_for(db, thread_id, account_id, library_id, revision, now, current, *,
                          temporal=False, video_followup=False):
        """Recover an item focus across counts, filter explanations and date summaries."""
        from .result_explanation import parse_capture_question, parse_why_result_query
        from .search_explanation import (describe_count_query, describe_filter_query, date_summary_request,
                                         preserves_video_topic, video_time_request)
        from .search_pending import PENDING_TTL_SECONDS
        rows = db.execute('''SELECT status,revision,created_at,input_text,result_summary FROM turn_requests
            WHERE thread_id=? AND account_id=? AND library_id=? AND status!='pending'
            AND expires_at>? AND revision>? AND revision<=?
            ORDER BY revision DESC, (status='completed') ASC LIMIT ?''',
            (thread_id, account_id, library_id, now, revision - SEARCH_RECALL_TURNS,
             revision, SEARCH_RECALL_TURNS))
        # "What about item two?" sets a new position but inherits the topic.
        # "Where was it taken?" sets a new topic but inherits the position.
        # Walk back only until both are known, within the same recall window.
        position = topic = None
        steps = []

        def resolved():
            # History is newest first. Walk forward from a verified absolute
            # position and refuse an invalid intermediate step, even if a
            # later step would bring the net offset back onto the page.
            if not position or not 1 <= position <= len(current['visible_ids']):
                return None
            ordinal = position
            for step in reversed(steps):
                ordinal += step
                if not 1 <= ordinal <= len(current['visible_ids']):
                    return None
            return {'ordinal': ordinal, 'topic': topic}

        for row in rows:
            if row['status'] != 'completed' or row['revision'] != revision:
                return None
            revision -= 1
            summary = _stored_summary(row['result_summary'], library_id)
            if summary['context'] != current or 'pending_intent' in summary:
                return None
            metric, relative = video_time_request(row['input_text'])
            if video_followup:
                # Side questions can carry the topic, never refresh its age.
                # Require a specific video question in this same result set.
                if (summary['kind'] != 'results'
                        or not 0 <= now - row['created_at'] <= PENDING_TTL_SECONDS):
                    return None
                if relative or preserves_video_topic(row['input_text']):
                    continue
                return {'topic': 'video_length'} if metric else None
            if summary['kind'] == 'open':
                position = position or current['visible_ids'].index(summary['effect']['asset_id']) + 1
                return resolved()
            if summary['kind'] != 'results':
                return None
            words = row['input_text']
            scope, mode = date_summary_request(words)
            if temporal and scope and not (position or steps or topic):
                # A date reference uses the most recent date answer. Keep
                # only its scope, then recheck the dates on the actual search.
                # A new item question can still refer to the previous item.
                if mode in ('first', 'last'):
                    return {'topic': 'recorded_range', 'scope': scope, 'edge': mode}
                return {'topic': 'peak_day' if mode == 'peak' else 'recorded_range', 'scope': scope}
            if metric in ('longest', 'shortest'):
                # A comparison supersedes any older item. It identifies a
                # position only after a fresh authorized search proves the
                # same unique, visible answer. Never parse an ordinal from chat.
                if position is not None or not 0 <= now - row['created_at'] <= PENDING_TTL_SECONDS:
                    return None
                return {'topic': topic or 'duration', 'comparison': metric,
                        'answer': summary['reply'], 'asked_at': row['created_at'],
                        'steps': tuple(reversed(steps))}
            if describe_count_query(words) or describe_filter_query(words) or scope or metric == 'total':
                continue
            # A match explanation can supply a referent without inviting an
            # implicit date, place or duration answer.
            why = parse_why_result_query(words)
            if why is not None:
                topic = topic or 'match'
                position = position or why['ordinal'] or (1 if current['total'] == 1 else None)
            else:
                question = parse_capture_question(words)
                if question is None:
                    return None
                if topic is None and not question['followup']:
                    topic = ('place' if question.get('place') else
                             'duration' if question.get('duration') else 'date')
                if position is None:
                    if 'step' in question:
                        steps.append(question['step'])
                    else:
                        position = question['ordinal'] or (1 if current['total'] == 1 else None)
            if position is not None and topic is not None:
                return resolved()
        return None

    @staticmethod
    def _pending_for(db, thread_id, account_id, library_id, revision, now, *, include_expired=False):
        # Only the immediately preceding completed exchange can supply a slot.
        # An intervening exchange or expired question never revives old intent.
        row = db.execute('''SELECT result_summary FROM turn_requests
            WHERE thread_id=? AND account_id=? AND library_id=? AND revision=?
            AND status='completed' AND expires_at>?''',
            (thread_id, account_id, library_id, revision, now)).fetchone()
        if row is None:
            return None
        summary = _stored_summary(row['result_summary'], library_id)
        value = summary.get('pending_intent')
        if value is None:
            return None
        if include_expired:
            # The transport must explain expiry rather than reinterpret a short
            # answer as a new, broader search without the original conditions.
            return value
        from .search_pending import current_pending
        return current_pending(value, now)

    @staticmethod
    def _reconcile_lease(db, row, now):
        if row['status'] == 'pending' and row['lease_expires_at'] <= now:
            revision = db.execute('SELECT revision FROM threads WHERE thread_id=?',
                                  (row['thread_id'],)).fetchone()
            current = row['revision'] if revision is None else revision['revision']
            db.execute('''UPDATE turn_requests SET status='interrupted',lease_id=NULL,
                lease_expires_at=NULL,revision=?,error_code='turn_interrupted'
                WHERE request_id=? AND account_id=? AND library_id=? AND status='pending' ''',
                       (current, row['request_id'], row['account_id'], row['library_id']))
            return db.execute('''SELECT * FROM turn_requests WHERE request_id=?
                AND account_id=? AND library_id=?''',
                              (row['request_id'], row['account_id'], row['library_id'])).fetchone()
        return row

    def begin_turn(self, account_id, library_id, thread_id, request_id,
                   expected_revision, input_text, *, existing_only=False,
                   require_resolved_scope=False):
        if type(existing_only) is not bool or type(require_resolved_scope) is not bool:
            raise ValueError('Invalid existing request lookup')
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        request_id = _uuid4(request_id, 'request ID')
        expected_revision = _expected_revision(expected_revision)
        input_text = _text(input_text, MAX_INPUT_BYTES)
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            prior = db.execute('''SELECT * FROM turn_requests WHERE account_id=?
                AND library_id=? AND request_id=?''',
                               (account_id, library_id, request_id)).fetchone()
            if prior is not None:
                if (prior['thread_id'] != thread_id or prior['input_text'] != input_text or
                        prior['expected_revision'] != expected_revision):
                    raise WorkspaceStoreConflict()
                prior = self._reconcile_lease(db, prior, now)
                result = self._turn_view(prior, replayed=True)
                result['context'] = (self._context_for(db, thread_id, account_id,
                                                       library_id, now)
                                     if prior['status'] == 'pending' else None)
                db.commit()
                return result
            if existing_only:
                db.commit()
                return None
            thread = db.execute('''SELECT * FROM threads WHERE thread_id=? AND account_id=?
                AND library_id=? AND expires_at>?''',
                                (thread_id, account_id, library_id, now)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if thread['revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            if require_resolved_scope:
                # A clarification can retain an older visible result without
                # resolving the user's new hard conditions. Admit scene ranking
                # only from resolved results at this exact CAS revision. This
                # read and the lease acquisition share the same transaction;
                # failed attempts cannot masquerade as completed scope reviews.
                previous = db.execute('''SELECT result_summary FROM turn_requests
                    WHERE thread_id=? AND account_id=? AND library_id=? AND revision=?
                    AND status='completed' AND expires_at>?''',
                    (thread_id, account_id, library_id, expected_revision, now)).fetchone()
                resolved = (None if previous is None else
                            _stored_summary(previous['result_summary'], library_id))
                if (resolved is None or resolved['kind'] != 'results' or
                        resolved['version'] not in (2, 3, 4) or resolved['context'] is None or
                        'pending_intent' in resolved or resolved['context'] !=
                        self._context_for(db, thread_id, account_id, library_id, now)):
                    raise WorkspaceStoreConflict()
            pending = db.execute("SELECT * FROM turn_requests WHERE thread_id=? AND status='pending'",
                                 (thread_id,)).fetchone()
            if pending is not None:
                pending = self._reconcile_lease(db, pending, now)
                if pending['status'] == 'pending':
                    raise WorkspaceStoreConflict()
            if db.execute('SELECT count(*) FROM turn_requests').fetchone()[0] >= MAX_REQUESTS:
                raise WorkspaceStoreUnavailable()
            # Fail only this conversation, after checking ownership, revision
            # and replay. Older exchanges may predate the turn request table.
            if (db.execute('SELECT count(*) FROM turn_requests WHERE thread_id=?',
                           (thread_id,)).fetchone()[0] >= MAX_REQUESTS_PER_THREAD or
                    db.execute('SELECT count(*) FROM exchanges WHERE thread_id=?',
                               (thread_id,)).fetchone()[0] >= MAX_EXCHANGES_PER_THREAD):
                raise WorkspaceThreadFull()
            lease_id = str(uuid.uuid4())
            db.execute('''INSERT INTO turn_requests(request_id,thread_id,account_id,library_id,
                status,created_at,expires_at,expected_revision,input_text,lease_id,
                lease_expires_at,revision,result_summary,error_code)
                VALUES (?,?,?,?, 'pending',?,?,?,?,?,?,?,NULL,NULL)''',
                       (request_id, thread_id, account_id, library_id, now,
                        now + RETENTION_SECONDS, expected_revision, input_text,
                        lease_id, now + LEASE_SECONDS, expected_revision))
            row = db.execute('''SELECT * FROM turn_requests WHERE account_id=?
                AND library_id=? AND request_id=?''',
                             (account_id, library_id, request_id)).fetchone()
            result = self._turn_view(row)
            result['context'] = self._context_for(db, thread_id, account_id, library_id, now)
            pending_intent = self._pending_for(db, thread_id, account_id, library_id,
                                              expected_revision, now, include_expired=True)
            if pending_intent is not None:
                result['pending_intent'] = pending_intent
            elif (result['context'] is not None and result['context'].get('search_version') in (2, 3)
                  and not require_resolved_scope):
                from .search_explanation import (asks_for_both, capture_day_request, search_history_action,
                                                 video_time_request)
                from .result_explanation import (open_reference, parse_capture_question, parse_why_result_query,
                                                 region_media, region_period, region_offset_answer)
                from .search_refinement import capture_reference_unit, month_answer, recorded_day_answer
                action = search_history_action(input_text)
                if asks_for_both(input_text):
                    # A comparison needs the previous result but does not pop it.
                    action = 'previous'
                if action:
                    result['prior_search'] = self._prior_search_for(
                        db, thread_id, account_id, library_id, expected_revision, now,
                        result['context'], action)
                elif video_time_request(input_text)[1]:
                    result['result_focus'] = self._result_focus_for(
                        db, thread_id, account_id, library_id, expected_revision, now, result['context'],
                        video_followup=True)
                elif month_answer(input_text):
                    focus = self._month_question_for(db, thread_id, account_id, library_id,
                                                     expected_revision, now, result['context'])
                    if focus:
                        result['result_focus'] = focus
                elif region_offset_answer(input_text) and (focus := self._region_period_prompt(
                        db, thread_id, account_id, library_id, expected_revision, now, result['context'])):
                    result['result_focus'] = focus
                elif recorded_day_answer(input_text) and (focus := self._recorded_day_prompt(
                        db, thread_id, account_id, library_id, expected_revision, now, result['context'])):
                    result['result_focus'] = focus
                elif day_request := capture_day_request(input_text):
                    result.update(self._day_reference_for(
                        db, thread_id, account_id, library_id, expected_revision, now,
                        result['context'], day_request))
                elif ((unit := capture_reference_unit(input_text)) or parse_capture_question(input_text)
                      or open_reference(input_text) or region_media(input_text) or region_period(input_text)
                      or ((why := parse_why_result_query(input_text)) and why['ordinal'] is None)):
                    result['result_focus'] = self._result_focus_for(
                        db, thread_id, account_id, library_id, expected_revision, now, result['context'],
                        temporal=bool(unit))
            db.commit()
            return result

    def get_turn(self, account_id, library_id, thread_id, request_id):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id, request_id = _uuid4(thread_id, 'thread ID'), _uuid4(request_id, 'request ID')
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = db.execute('''SELECT r.* FROM turn_requests r JOIN threads t
                ON t.thread_id=r.thread_id WHERE r.account_id=? AND r.library_id=?
                AND r.thread_id=? AND r.request_id=? AND t.expires_at>?''',
                             (account_id, library_id, thread_id, request_id, now)).fetchone()
            if row is None:
                raise WorkspaceStoreMissing()
            row = self._reconcile_lease(db, row, now)
            result = self._turn_view(row, replayed=True)
            result['context'] = (self._context_for(db, thread_id, account_id,
                                                   library_id, now)
                                 if row['status'] == 'pending' else None)
            db.commit()
            return result

    def discard_turn(self, account_id, library_id, thread_id, request_id, expected_revision):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id, request_id = _uuid4(thread_id, 'thread ID'), _uuid4(request_id, 'request ID')
        expected_revision = _expected_revision(expected_revision)
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = db.execute('''SELECT r.*,t.revision AS thread_revision
                FROM turn_requests r JOIN threads t ON t.thread_id=r.thread_id
                WHERE r.account_id=? AND r.library_id=? AND r.thread_id=?
                AND r.request_id=? AND t.expires_at>?''',
                             (account_id, library_id, thread_id, request_id, now)).fetchone()
            if row is None:
                raise WorkspaceStoreMissing()
            if row['expected_revision'] != expected_revision:
                raise WorkspaceStoreConflict()
            row = self._reconcile_lease(db, row, now)
            discarded = row['status'] == 'interrupted' and row['error_code'] == 'request_cancelled'
            if row['status'] == 'pending':
                if row['thread_revision'] != expected_revision:
                    raise WorkspaceStoreConflict()
                db.execute('''UPDATE turn_requests SET status='interrupted',lease_id=NULL,
                    lease_expires_at=NULL,error_code='request_cancelled'
                    WHERE request_id=? AND account_id=? AND library_id=?''',
                           (request_id, account_id, library_id))
                discarded = True
            db.commit()
            return discarded

    def _leased_request(self, db, account_id, library_id, thread_id, request_id,
                        lease_id, now):
        lease_id = _uuid4(lease_id, 'lease ID')
        row = db.execute('''SELECT r.* FROM turn_requests r JOIN threads t
            ON t.thread_id=r.thread_id WHERE r.account_id=? AND r.library_id=?
            AND r.thread_id=? AND r.request_id=? AND t.expires_at>?''',
                         (account_id, library_id, thread_id, request_id, now)).fetchone()
        if row is None:
            raise WorkspaceStoreMissing()
        if row['status'] == 'interrupted' and row['error_code'] == 'request_cancelled':
            # A late worker sees the terminal receipt and cannot append an exchange.
            return None
        if row['status'] != 'pending' or row['lease_id'] != lease_id:
            raise WorkspaceStoreConflict()
        if row['lease_expires_at'] <= now:
            self._reconcile_lease(db, row, now)
            return None
        return row

    def complete_turn(self, account_id, library_id, thread_id, request_id,
                      lease_id, result_summary, cards=None, receipts=None):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id, request_id = _uuid4(thread_id, 'thread ID'), _uuid4(request_id, 'request ID')
        summary = _result_summary(result_summary, library_id)
        cards = _card_refs([] if cards is None else cards)
        receipts = _receipt_ids([] if receipts is None else receipts)
        summary_json = _json_value(summary, 32 * 1024, 'result summary')
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = self._leased_request(db, account_id, library_id, thread_id,
                                       request_id, lease_id, now)
            if row is None:
                row = db.execute('''SELECT * FROM turn_requests WHERE account_id=?
                    AND library_id=? AND thread_id=? AND request_id=?''',
                                 (account_id, library_id, thread_id, request_id)).fetchone()
                result = self._turn_view(row)
                result['context'] = None
                db.commit()
                return result
            thread = db.execute('SELECT * FROM threads WHERE thread_id=? AND account_id=? AND library_id=?',
                                (thread_id, account_id, library_id)).fetchone()
            if thread is None:
                raise WorkspaceStoreMissing()
            if thread['revision'] != row['expected_revision']:
                raise WorkspaceStoreConflict()
            pending_intent = summary.get('pending_intent')
            if pending_intent is not None:
                from .search_pending import current_pending, validate_pending
                if pending_intent.get('question') == 'exclusion':
                    # An expired exclusion stays guarded until the user sends a
                    # complete new search. Persisting the expired question lets
                    # the transport ask for that full request after recovery.
                    validate_pending(pending_intent)
                elif current_pending(pending_intent, now) is None:
                    raise WorkspaceStoreConflict()
                if pending_intent['query'] != row['input_text']:
                    prior_pending = self._pending_for(db, thread_id, account_id, library_id,
                        row['expected_revision'], now,
                        include_expired=pending_intent.get('question') == 'exclusion')
                    if pending_intent != prior_pending:
                        raise WorkspaceStoreConflict()
                elif pending_intent['created_at'] < row['created_at']:
                    raise WorkspaceStoreConflict()
            if (db.execute('SELECT count(*) FROM exchanges').fetchone()[0] >= MAX_EXCHANGES or
                    db.execute('SELECT count(*) FROM exchanges WHERE thread_id=?',
                               (thread_id,)).fetchone()[0] >= MAX_EXCHANGES_PER_THREAD):
                raise WorkspaceStoreUnavailable()
            revision = row['expected_revision'] + 1
            created_at = row['created_at']
            expires_at = row['expires_at']
            exchange_id = str(uuid.uuid4())
            exchange_payload = dict(expected_revision=row['expected_revision'],
                                    input_text=row['input_text'], result_summary=summary,
                                    cards=cards, receipts=receipts)
            fingerprint = _payload_fingerprint(exchange_payload)
            db.execute('''INSERT INTO exchanges(exchange_id,thread_id,account_id,library_id,
                request_id,revision,created_at,expires_at,input_text,reply,card_refs,receipt_ids,
                payload_fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                       (exchange_id, thread_id, account_id, library_id, request_id,
                        revision, created_at, expires_at, row['input_text'], summary['reply'],
                        json.dumps(cards, ensure_ascii=False, sort_keys=True, separators=(',', ':')),
                        json.dumps(receipts, separators=(',', ':')), fingerprint))
            db.execute('''UPDATE threads SET updated_at=?,expires_at=?,revision=?
                WHERE thread_id=?''', (now, now + RETENTION_SECONDS, revision, thread_id))
            if summary['context'] is not None:
                context_json = _json_value(summary['context'], 32 * 1024, 'context')
                current = db.execute('''SELECT created_at,expires_at,context_json
                    FROM thread_context WHERE thread_id=? AND account_id=? AND library_id=?
                    AND expires_at>?''', (thread_id, account_id, library_id, now)).fetchone()
                current_context = (None if current is None else
                                   _stored_context(current['context_json'], library_id))
                if current_context != summary['context']:
                    db.execute('''INSERT INTO thread_context(thread_id,account_id,library_id,
                        created_at,expires_at,context_json) VALUES (?,?,?,?,?,?)
                        ON CONFLICT(thread_id) DO UPDATE SET account_id=excluded.account_id,
                        library_id=excluded.library_id,created_at=excluded.created_at,
                        expires_at=excluded.expires_at,context_json=excluded.context_json''',
                               (thread_id, account_id, library_id, created_at, expires_at,
                                context_json))
            else:
                db.execute('DELETE FROM thread_context WHERE thread_id=?', (thread_id,))
            db.execute('''UPDATE turn_requests SET status='completed',lease_id=NULL,
                lease_expires_at=NULL,revision=?,result_summary=?,error_code=NULL
                WHERE request_id=? AND account_id=? AND library_id=?''',
                       (revision, summary_json, request_id, account_id, library_id))
            updated = db.execute('''SELECT * FROM turn_requests WHERE request_id=?
                AND account_id=? AND library_id=?''',
                                 (request_id, account_id, library_id)).fetchone()
            result = self._turn_view(updated)
            db.commit()
            return result

    def fail_turn(self, account_id, library_id, thread_id, request_id,
                  lease_id, error_code):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id, request_id = _uuid4(thread_id, 'thread ID'), _uuid4(request_id, 'request ID')
        if type(error_code) is not str or error_code not in _SAFE_ERROR_CODES:
            raise ValueError('Invalid error code')
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = self._leased_request(db, account_id, library_id, thread_id,
                                       request_id, lease_id, now)
            if row is None:
                row = db.execute('''SELECT * FROM turn_requests WHERE account_id=?
                    AND library_id=? AND thread_id=? AND request_id=?''',
                                 (account_id, library_id, thread_id, request_id)).fetchone()
                result = self._turn_view(row)
                result['context'] = None
                db.commit()
                return result
            thread = db.execute('SELECT revision FROM threads WHERE thread_id=?',
                                (thread_id,)).fetchone()
            revision = row['expected_revision'] if thread is None else thread['revision']
            db.execute('''UPDATE turn_requests SET status='failed',lease_id=NULL,
                lease_expires_at=NULL,revision=?,result_summary=NULL,error_code=?
                WHERE request_id=? AND account_id=? AND library_id=?''',
                       (revision, error_code, request_id, account_id, library_id))
            updated = db.execute('''SELECT * FROM turn_requests WHERE request_id=?
                AND account_id=? AND library_id=?''',
                                 (request_id, account_id, library_id)).fetchone()
            result = self._turn_view(updated)
            result['context'] = None
            db.commit()
            return result

    def latest_turn_id(self, account_id, library_id, thread_id):
        account_id, library_id = _scope(account_id), _scope(library_id)
        thread_id = _uuid4(thread_id, 'thread ID')
        now = int(self.clock())
        with self.connection() as db:
            row = db.execute('''SELECT r.request_id FROM turn_requests r JOIN threads t
                ON t.thread_id=r.thread_id WHERE r.account_id=? AND r.library_id=?
                AND r.thread_id=? AND r.status='completed' AND r.expires_at>? AND t.expires_at>?
                ORDER BY r.revision DESC LIMIT 1''',
                             (account_id, library_id, thread_id, now, now)).fetchone()
            if row is None:
                # Keep missing and foreign threads indistinguishable from an empty history.
                return None
            return row['request_id']

    def get_preferences(self, account_id):
        account_id = _scope(account_id)
        with self.connection() as db:
            row = db.execute('SELECT * FROM preferences WHERE account_id=?',
                             (account_id,)).fetchone()
            if row is None:
                return dict(locale=None, reply_length=None, voice_pace=None, revision=0)
            return dict(locale=row['locale'], reply_length=row['reply_length'],
                        voice_pace=row['voice_pace'], revision=row['revision'])

    def update_preferences(self, account_id, expected_revision, updates):
        account_id = _scope(account_id)
        allowed = {'locale': frozenset({'zh', 'en'}),
                   'reply_length': frozenset({'brief', 'standard'}),
                   'voice_pace': frozenset({'slow', 'normal'})}
        expected_revision = _expected_revision(expected_revision)
        if type(updates) is not dict or not updates or set(updates) - set(allowed):
            raise ValueError('Invalid preferences')
        for key, value in updates.items():
            if value is not None and (type(value) is not str or value not in allowed[key]):
                raise ValueError('Invalid preference value')
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = db.execute('SELECT * FROM preferences WHERE account_id=?',
                             (account_id,)).fetchone()
            current_revision = 0 if row is None else row['revision']
            if current_revision != expected_revision:
                raise WorkspaceStoreConflict()
            if row is None and db.execute('SELECT count(*) FROM preferences').fetchone()[0] >= MAX_PREFERENCES:
                raise WorkspaceStoreUnavailable()
            values = {key: (None if row is None else row[key]) for key in allowed}
            values.update(updates)
            revision = current_revision + 1
            db.execute('''INSERT INTO preferences(account_id,locale,reply_length,voice_pace,revision,updated_at)
                VALUES (?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET locale=excluded.locale,
                reply_length=excluded.reply_length,voice_pace=excluded.voice_pace,
                revision=excluded.revision,updated_at=excluded.updated_at''',
                       (account_id, values['locale'], values['reply_length'],
                        values['voice_pace'], revision, now))
            result = dict(**values, revision=revision)
            db.commit()
            return result

    def reset_preferences(self, account_id, expected_revision):
        account_id = _scope(account_id)
        expected_revision = _expected_revision(expected_revision)
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            self._prune(db, now)
            row = db.execute('SELECT revision FROM preferences WHERE account_id=?',
                             (account_id,)).fetchone()
            current_revision = 0 if row is None else row['revision']
            if current_revision != expected_revision:
                raise WorkspaceStoreConflict()
            if row is None and db.execute('SELECT count(*) FROM preferences').fetchone()[0] >= MAX_PREFERENCES:
                raise WorkspaceStoreUnavailable()
            revision = current_revision + 1
            db.execute('''INSERT INTO preferences(account_id,locale,reply_length,voice_pace,revision,updated_at)
                VALUES (?,NULL,NULL,NULL,?,?) ON CONFLICT(account_id) DO UPDATE SET locale=NULL,
                reply_length=NULL,voice_pace=NULL,revision=excluded.revision,updated_at=excluded.updated_at''',
                       (account_id, revision, now))
            result = dict(locale=None, reply_length=None, voice_pace=None, revision=revision)
            db.commit()
            return result

    def prune(self):
        """Explicit maintenance entry point for a future scheduled operation."""
        now = int(self.clock())
        with self.connection() as db:
            self._begin(db)
            # A still-retained lease may be reconciled only after its own deadline.
            db.execute('''UPDATE turn_requests SET status='interrupted',lease_id=NULL,
                lease_expires_at=NULL,revision=coalesce((SELECT revision FROM threads t
                WHERE t.thread_id=turn_requests.thread_id),revision),error_code='turn_interrupted'
                WHERE status='pending' AND lease_expires_at<=?''', (now,))
            db.execute('DELETE FROM turn_requests WHERE expires_at<=?', (now,))
            db.execute('DELETE FROM thread_context WHERE expires_at<=?', (now,))
            removed_exchanges = db.execute('DELETE FROM exchanges WHERE expires_at<=?', (now,)).rowcount
            removed_threads = db.execute('DELETE FROM threads WHERE expires_at<=?', (now,)).rowcount
            db.commit()
            return dict(exchanges=removed_exchanges, threads=removed_threads)
