"""Private per-account assistant conversations and presentation preferences.

This store is deliberately separate from shared stories and the assistant
receipt journal. It stores only bounded text, typed read-only references, and
receipt IDs supplied by a trusted backend caller. It does not authorize or
revalidate those references and it never invokes a provider or network client.
"""
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import time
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

    def list_threads(self, account_id, library_id, *, limit=50, include_labels=False, before=None, label_query=None):
        account_id, library_id = _scope(account_id), _scope(library_id)
        if (type(limit) is not int or not 1 <= limit <= 100 or
                type(include_labels) is not bool):
            raise ValueError('Invalid limit')
        label_filter, label_filter_args = '', ()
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
        label_projection = f', {first_question} AS first_question' if include_labels else ''
        label_args = (now,) if include_labels else ()
        with self.connection() as db:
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
                FROM threads t WHERE t.account_id=? AND t.library_id=? AND t.expires_at>?
                {position_filter} {label_filter}
                ORDER BY t.updated_at DESC,t.thread_id LIMIT ?''',
                (now, *label_args, account_id, library_id, now, *position_args, *label_filter_args, limit)).fetchall()
            results = []
            for row in rows:
                item = self._thread(row, row['exchange_count'])
                if include_labels:
                    item['label'] = self._display_label(row['first_question'])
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
                               expected_revision):
        """Read the latest completed ordinary result turn for pagination.

        A newer request of any status, an expired request, or a changed thread
        revision blocks paging. The returned identity is used for an exact
        post-search reread; it carries no authorization or filter authority.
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
    def _prior_search_for(db, thread_id, account_id, library_id, revision, now, current, action):
        """Rebuild the short search trail inside the turn reservation transaction.

        Only return a candidate context. The protected search engine must still
        validate the current and target snapshots before projecting any cards.
        """
        from .search_explanation import search_history_action
        rows = db.execute('''SELECT revision,input_text,result_summary FROM turn_requests
            WHERE thread_id=? AND account_id=? AND library_id=? AND status='completed'
            AND expires_at>? AND revision>? AND revision<=? ORDER BY revision''',
            (thread_id, account_id, library_id, now, revision - SEARCH_RECALL_TURNS, revision))
        trail = []
        last = 0
        for row in rows:
            if row['revision'] != last + 1:
                trail.clear()
            last = row['revision']
            summary = _stored_summary(row['result_summary'], library_id)
            context = summary['context']
            if (summary['version'] != current['search_version'] or context is None or
                    context['binding'] != current['binding'] or not context['filters'] or
                    'pending_intent' in summary):
                trail.clear()
                continue
            # Questions, ordinal opens and repeated identical searches are
            # transparent. A numbered asset lookup never becomes a search.
            if trail and trail[-1] == context:
                continue
            if summary['kind'] != 'results':
                trail.clear()
                continue
            if search_history_action(row['input_text']):
                # A successful return discards the intervening branch, so two
                # consecutive requests walk backwards instead of toggling.
                while trail and trail[-1] != context:
                    trail.pop()
            if not trail or trail[-1] != context:
                trail.append(context)
        if last != revision or not trail or trail[-1] != current:
            return None
        if action in ('matches', 'recent'):
            candidates = trail if action == 'recent' else trail[:-1]
            return next((item for item in reversed(candidates) if item['total'] > 0), None)
        if len(trail) < 2:
            return None
        if action == 'filter':
            before, after = trail[-2]['filters'], current['filters']
            if sum(before.get(k) != after.get(k) for k in before.keys() | after.keys()) != 1:
                return None
        return trail[-2]

    @staticmethod
    def _result_focus_for(db, thread_id, account_id, library_id, revision, now, current):
        """Recover a position from the last exchange, never a cached capture date.

        Only counts and requests to explain the active filters can intervene.
        A new search, even with the same filters, ends this reference.
        """
        from .result_explanation import parse_capture_question, parse_why_result_query
        from .search_explanation import describe_count_query, describe_filter_query
        rows = db.execute('''SELECT revision,input_text,result_summary FROM turn_requests
            WHERE thread_id=? AND account_id=? AND library_id=? AND status='completed'
            AND expires_at>? AND revision>? AND revision<=? ORDER BY revision DESC''',
            (thread_id, account_id, library_id, now, revision - SEARCH_RECALL_TURNS, revision))
        date_question = False
        for row in rows:
            if row['revision'] != revision:
                return None
            revision -= 1
            summary = _stored_summary(row['result_summary'], library_id)
            if summary['context'] != current or 'pending_intent' in summary:
                return None
            if summary['kind'] == 'open':
                position = current['visible_ids'].index(summary['effect']['asset_id']) + 1
                return {'ordinal': position, 'date_question': date_question}
            if summary['kind'] != 'results':
                return None
            words = row['input_text']
            if describe_count_query(words) or describe_filter_query(words):
                continue
            # A successful "Why this match?" already checked position and
            # media type. It supplies a referent for "it", not a date claim.
            why = parse_why_result_query(words)
            if why is not None:
                position = why['ordinal'] or (1 if current['total'] == 1 else None)
                if not position or position > len(current['visible_ids']):
                    return None
                return {'ordinal': position, 'date_question': date_question}
            question = parse_capture_question(words)
            if question is None:
                return None
            date_question = True
            position = question['ordinal'] or (1 if current['total'] == 1 else None)
            if position is not None:
                return {'ordinal': position, 'date_question': True}
            # "When was it taken?" can refer to an open or a match explanation.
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
                from .search_explanation import asks_for_both, search_history_action
                from .result_explanation import parse_capture_question
                from .search_refinement import asks_about_that_day
                action = search_history_action(input_text)
                if asks_for_both(input_text):
                    # A comparison needs the previous result but does not pop it.
                    action = 'previous'
                if action:
                    result['prior_search'] = self._prior_search_for(
                        db, thread_id, account_id, library_id, expected_revision, now,
                        result['context'], action)
                elif asks_about_that_day(input_text) or parse_capture_question(input_text):
                    result['result_focus'] = self._result_focus_for(
                        db, thread_id, account_id, library_id, expected_revision, now, result['context'])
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
