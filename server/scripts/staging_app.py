#!/usr/bin/env python3
"""Explicit protected staging entry point; no discovery, provisioning or migration.

--check-config reads only the selected JSON configuration and validates its syntax.
--serve is a separate, deliberate operation that opens the selected TLS listener.
Importing this module never imports the application, opens storage or starts serving.
"""
import argparse
from dataclasses import dataclass
from inspect import signature
import ipaddress
import json
import math
from pathlib import Path
import re
import stat
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
FIELDS = {'format_version', 'database', 'web_origin', 'original_roots', 'derived_root',
          'bind_host', 'port', 'tls_certificate', 'tls_private_key'}
# Optional on purpose. A configuration written before member upload existed must keep loading,
# and an operator who has not created an incoming area must not be forced to invent one: absent
# means the upload route answers 503 and no deployment gains a write surface by accident.
OPTIONAL_FIELDS = {'incoming_root', 'discovery_indexes', 'upload_review_enabled', 'upload_review_video_ffmpeg',
                   'annotation_intake_enabled', 'assistant_enabled', 'memory_collaboration_enabled',
                   'memory_originals_enabled', 'memory_generation_enabled', 'memory_editorial_enabled',
                   'memory_editions_enabled', 'family_note_erasure_enabled', 'assistant_asr_url',
                   'assistant_asr_model', 'assistant_asr_token', 'assistant_tts_url',
                   'assistant_tts_token', 'assistant_journal_path', 'update_root',
                   'assistant_workspace_path',
                   'assistant_kinship_path',
                   'assistant_intent_url', 'assistant_intent_model',
                   'assistant_intent_timeout_seconds',
                   'semantic_configuration_path', 'assistant_semantic_search_enabled',
                   'assistant_reply_speech_enabled',
                   'assistant_saved_memory_cards_enabled',
                   'assistant_asr_timeout_seconds', 'assistant_tts_timeout_seconds',
                   'original_deletion_journal_path', 'original_deletion_namespace',
                   'story_title_suggestions_enabled', 'story_title_url', 'story_title_model',
                   'story_title_timeout_seconds', 'memory_groups_enabled',
                   'memory_group_vector_root', 'memory_group_vector_identity'}
PRIVATE_NETWORKS = tuple(map(ipaddress.ip_network,
    ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10',
     '127.0.0.0/8', 'fc00::/7', '::1/128')))


class InvalidConfiguration(ValueError):
    def __init__(self):
        super().__init__('Invalid staging configuration')


def _path(value):
    if (type(value) is not str or not value or len(value) > 4096
            or any(ord(c) < 32 for c in value) or value.startswith(('//', '\\\\'))):
        raise InvalidConfiguration()
    path = Path(value)
    if (not path.is_absolute() or '..' in path.parts or str(path) != value
            or path == Path(path.anchor)):
        raise InvalidConfiguration()
    return path


@dataclass(frozen=True, repr=False)
class StagingConfiguration:
    database: Path
    web_origin: str
    original_roots: tuple[Path, ...]
    derived_root: Path
    bind_host: str
    port: int
    tls_certificate: Path
    tls_private_key: Path
    incoming_root: Path | None = None
    discovery_indexes: tuple[Path, ...] = ()
    upload_review_enabled: bool = False
    annotation_intake_enabled: bool = False
    assistant_enabled: bool = False
    memory_collaboration_enabled: bool = False
    memory_originals_enabled: bool = False
    memory_generation_enabled: bool = False
    memory_editorial_enabled: bool = False
    memory_editions_enabled: bool = False
    family_note_erasure_enabled: bool = False
    story_title_suggestions_enabled: bool = False
    story_title_url: str | None = None
    story_title_model: str | None = None
    story_title_timeout_seconds: float = 30
    original_deletion_journal_path: Path | None = None
    original_deletion_namespace: str | None = None
    assistant_journal_path: Path | None = None
    assistant_workspace_path: Path | None = None
    assistant_kinship_path: Path | None = None
    assistant_asr_url: str | None = None
    assistant_asr_model: str | None = None
    assistant_asr_token: str | None = None
    assistant_tts_url: str | None = None
    assistant_tts_token: str | None = None
    update_root: Path | None = None
    assistant_asr_timeout_seconds: float = 45
    assistant_tts_timeout_seconds: float = 45
    assistant_reply_speech_enabled: bool = False
    assistant_saved_memory_cards_enabled: bool = False
    memory_groups_enabled: bool = False
    memory_group_vector_root: Path | None = None
    # An immutable tuple copied from the private JSON object.  The JSON mapping is never retained.
    memory_group_vector_identity: tuple | None = None
    assistant_intent_url: str | None = None
    assistant_intent_model: str | None = None
    assistant_intent_timeout_seconds: float = 20
    semantic_configuration_path: Path | None = None
    assistant_semantic_search_enabled: bool = False
    upload_review_video_ffmpeg: Path | None = None

    def with_model_deployment(self, deployment, *, platform, credential_values=None, rollback=False):
        """Project private provider settings explicitly without constructing the app."""
        from dataclasses import replace
        sys.path.insert(0, str(ROOT/'backend'))
        from app.access.model_binding import project_configuration
        projection = project_configuration(deployment, target='assistant', platform=platform,
            feature_enabled=self.assistant_enabled, rollback=rollback)
        return replace(self, **projection.bind_fields(vars(self), credential_values=credential_values))

    def __post_init__(self):
        try:
            if type(self.port) is not int or not 1 <= self.port <= 65535:
                raise InvalidConfiguration()
            if type(self.bind_host) is not str or '%' in self.bind_host:
                raise InvalidConfiguration()
            address = ipaddress.ip_address(self.bind_host)
            if str(address) != self.bind_host or not any(address in net for net in PRIVATE_NETWORKS):
                raise InvalidConfiguration()
            if type(self.web_origin) is not str or len(self.web_origin) > 512:
                raise InvalidConfiguration()
            origin = urlsplit(self.web_origin)
            host = origin.hostname or ''
            labels = host.split('.')
            if (len(host) > 253 or len(labels) < 2 or any(not re.fullmatch(
                    r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels)
                    or re.fullmatch(r'[0-9.]+', host)):
                raise InvalidConfiguration()
            canonical = 'https://' + host + (f':{self.port}' if self.port != 443 else '')
            if self.web_origin != canonical:
                raise InvalidConfiguration()
            if type(self.original_roots) is not tuple or not 1 <= len(self.original_roots) <= 8:
                raise InvalidConfiguration()
            media = (*self.original_roots, self.derived_root)
            files = (self.database, self.tls_certificate, self.tls_private_key)
            if self.upload_review_video_ffmpeg is not None:
                tool = self.upload_review_video_ffmpeg
                if (not self.upload_review_enabled or not isinstance(tool, Path)
                        or tool.name.lower() not in ('ffmpeg', 'ffmpeg.exe')):
                    raise InvalidConfiguration()
                files += (tool,)
            for path in (*media, *files):
                if not isinstance(path, Path) or _path(str(path)) != path:
                    raise InvalidConfiguration()
            if len(set(files)) != len(files):
                raise InvalidConfiguration()
            if any(left.is_relative_to(right) or right.is_relative_to(left)
                   for i, left in enumerate(media) for right in media[i+1:]):
                raise InvalidConfiguration()
            if any(file.is_relative_to(root) or root.is_relative_to(file)
                   for file in files for root in media):
                raise InvalidConfiguration()
            if self.incoming_root is not None:
                if (not isinstance(self.incoming_root, Path)
                        or _path(str(self.incoming_root)) != self.incoming_root):
                    raise InvalidConfiguration()
                # The incoming area must not overlap anything else the service already owns.
                # Overlapping a media root would put unaccepted bytes inside the tree the media
                # routes serve from; overlapping a file would nest the database inside it.
                if any(self.incoming_root.is_relative_to(other) or other.is_relative_to(self.incoming_root)
                       for other in (*media, *files)):
                    raise InvalidConfiguration()
            if (type(self.discovery_indexes) is not tuple or len(self.discovery_indexes) > 8
                    or len(set(self.discovery_indexes)) != len(self.discovery_indexes)):
                raise InvalidConfiguration()
            if (type(self.upload_review_enabled) is not bool or
                    (self.upload_review_enabled and (self.incoming_root is None or len(self.original_roots) != 1))):
                raise InvalidConfiguration()
            if any(type(flag) is not bool for flag in (self.memory_collaboration_enabled,
                    self.memory_originals_enabled, self.memory_generation_enabled, self.memory_editorial_enabled,
                    self.memory_editions_enabled, self.family_note_erasure_enabled)):
                raise InvalidConfiguration()
            if (self.memory_originals_enabled or self.memory_generation_enabled or self.memory_editorial_enabled or self.memory_editions_enabled) and not self.memory_collaboration_enabled:
                raise InvalidConfiguration()
            if type(self.annotation_intake_enabled) is not bool:
                raise InvalidConfiguration()
            if type(self.memory_groups_enabled) is not bool:
                raise InvalidConfiguration()
            if (self.memory_group_vector_root is None) != (self.memory_group_vector_identity is None):
                raise InvalidConfiguration()
            if self.memory_group_vector_root is not None:
                vector_root = self.memory_group_vector_root
                if (not self.memory_groups_enabled or not isinstance(vector_root, Path)
                        or _path(str(vector_root)) != vector_root):
                    raise InvalidConfiguration()
                if any(vector_root.is_relative_to(other) or other.is_relative_to(vector_root)
                       for other in (*self.original_roots, *files, *self.discovery_indexes,
                                     *((self.incoming_root,) if self.incoming_root else ()),
                                     *((self.update_root,) if self.update_root else ()),
                                     *((self.assistant_journal_path,) if self.assistant_journal_path else ()),
                                     *((self.original_deletion_journal_path,) if self.original_deletion_journal_path else ()))):
                    raise InvalidConfiguration()
                if (self.derived_root.is_relative_to(vector_root)
                        and not vector_root.is_relative_to(self.derived_root)):
                    raise InvalidConfiguration()
                if (type(self.memory_group_vector_identity) is not tuple
                        or len(self.memory_group_vector_identity) != 6):
                    raise InvalidConfiguration()
                artifact, preprocessing, vector_space, model_version, dimension, normalization = self.memory_group_vector_identity
                digest = re.compile(r'[0-9a-f]{64}\Z', re.ASCII)
                identifier = re.compile(r'[a-z0-9][a-z0-9._-]{0,63}\Z', re.ASCII)
                if (type(artifact) is not str or not digest.fullmatch(artifact)
                        or type(preprocessing) is not str or not digest.fullmatch(preprocessing)
                        or type(vector_space) is not str or not identifier.fullmatch(vector_space)
                        or type(model_version) is not str or not identifier.fullmatch(model_version)
                        or type(dimension) is not int or not 1 <= dimension <= 4096
                        or type(normalization) is not str or normalization != 'unit_l2'):
                    raise InvalidConfiguration()
            if (self.original_deletion_journal_path is None) != (self.original_deletion_namespace is None):
                raise InvalidConfiguration()
            if (self.annotation_intake_enabled or self.memory_originals_enabled or self.memory_generation_enabled or self.memory_editorial_enabled or self.memory_editions_enabled or self.family_note_erasure_enabled) and self.original_deletion_journal_path is None:
                raise InvalidConfiguration()
            if self.original_deletion_journal_path is not None:
                import uuid
                journal = self.original_deletion_journal_path
                namespace = self.original_deletion_namespace
                if (not isinstance(journal, Path) or _path(str(journal)) != journal
                        or type(namespace) is not str or str(uuid.UUID(namespace)) != namespace):
                    raise InvalidConfiguration()
                if any(journal.is_relative_to(other) or other.is_relative_to(journal)
                       for other in (*media,*files,*self.discovery_indexes,
                                     *((self.incoming_root,) if self.incoming_root else ()),
                                     *((self.update_root,) if self.update_root else ()),
                                     *((self.assistant_journal_path,) if self.assistant_journal_path else ()))):
                    raise InvalidConfiguration()
            if type(self.story_title_suggestions_enabled) is not bool:
                raise InvalidConfiguration()
            if type(self.story_title_timeout_seconds) not in (int, float) or not 0 < self.story_title_timeout_seconds <= 30:
                raise InvalidConfiguration()
            if (self.story_title_url is None) != (self.story_title_model is None):
                raise InvalidConfiguration()
            if self.story_title_url is not None:
                import unicodedata
                if type(self.story_title_url) is not str or not self.story_title_suggestions_enabled:
                    raise InvalidConfiguration()
                title = urlsplit(self.story_title_url)
                if (title.scheme != 'http' or title.hostname not in {'127.0.0.1', 'localhost'}
                        or not title.port or title.username or title.password or title.query or title.fragment
                        or title.path.rstrip('/') not in {'', '/api/generate'}
                        or type(self.story_title_model) is not str or not self.story_title_model
                        or self.story_title_model != self.story_title_model.strip() or len(self.story_title_model) > 120
                        or any(unicodedata.category(ch) == 'Cc' for ch in self.story_title_model)):
                    raise InvalidConfiguration()
            if type(self.assistant_enabled) is not bool:
                raise InvalidConfiguration()
            if (type(self.assistant_intent_timeout_seconds) not in (int, float)
                    or not 0 < self.assistant_intent_timeout_seconds <= 45
                    or not math.isfinite(self.assistant_intent_timeout_seconds)):
                raise InvalidConfiguration()
            if (self.assistant_intent_url is None) != (self.assistant_intent_model is None):
                raise InvalidConfiguration()
            if self.assistant_intent_url is not None:
                import unicodedata
                if (type(self.assistant_intent_url) is not str or not self.assistant_enabled
                        or '?' in self.assistant_intent_url or '#' in self.assistant_intent_url
                        or any(ord(ch) <= 32 or ord(ch) == 127 for ch in self.assistant_intent_url)):
                    raise InvalidConfiguration()
                intent = urlsplit(self.assistant_intent_url)
                if (intent.scheme != 'http' or intent.hostname not in {'127.0.0.1', 'localhost'}
                        or not intent.port or intent.username is not None or intent.password is not None
                        or intent.query or intent.fragment
                        or intent.path.rstrip('/') not in {'', '/api/generate', '/api/chat'}
                        or type(self.assistant_intent_model) is not str or not self.assistant_intent_model
                        or self.assistant_intent_model != self.assistant_intent_model.strip()
                        or len(self.assistant_intent_model.encode('utf-8', errors='strict')) > 120
                        or any(unicodedata.category(ch) == 'Cc' for ch in self.assistant_intent_model)):
                    raise InvalidConfiguration()
            if type(self.assistant_reply_speech_enabled) is not bool:
                raise InvalidConfiguration()
            if type(self.assistant_saved_memory_cards_enabled) is not bool:
                raise InvalidConfiguration()
            if type(self.assistant_semantic_search_enabled) is not bool:
                raise InvalidConfiguration()
            if (self.semantic_configuration_path is not None and
                    not self.assistant_semantic_search_enabled):
                raise InvalidConfiguration()
            if self.assistant_semantic_search_enabled and (
                    not self.assistant_enabled or self.assistant_workspace_path is None or
                    not self.discovery_indexes or self.semantic_configuration_path is None):
                raise InvalidConfiguration()
            for timeout in (self.assistant_asr_timeout_seconds, self.assistant_tts_timeout_seconds):
                if type(timeout) not in (int, float) or not 0 < timeout <= 60:
                    raise InvalidConfiguration()
            if (self.assistant_asr_url is None) != (self.assistant_asr_model is None):
                raise InvalidConfiguration()
            if self.assistant_asr_url is not None:
                if not self.assistant_enabled:
                    raise InvalidConfiguration()
                asr = urlsplit(self.assistant_asr_url)
                if (asr.scheme != 'http' or asr.hostname not in {'127.0.0.1', 'localhost'}
                        or not asr.port or not asr.path.startswith('/') or asr.query or asr.fragment
                        or asr.username or asr.password or type(self.assistant_asr_model) is not str
                        or not self.assistant_asr_model.strip() or len(self.assistant_asr_model) > 120
                        or (self.assistant_asr_token is not None and
                            (type(self.assistant_asr_token) is not str or not self.assistant_asr_token))):
                    raise InvalidConfiguration()
            elif self.assistant_asr_token is not None:
                raise InvalidConfiguration()
            if self.assistant_tts_url is not None:
                tts = urlsplit(self.assistant_tts_url)
                if (not self.assistant_enabled or tts.scheme != 'http'
                        or tts.hostname not in {'127.0.0.1', 'localhost'} or not tts.port
                        or not tts.path.startswith('/') or tts.query or tts.fragment
                        or tts.username or tts.password
                        or (self.assistant_tts_token is not None and
                            (type(self.assistant_tts_token) is not str or not self.assistant_tts_token))):
                    raise InvalidConfiguration()
            elif self.assistant_tts_token is not None:
                raise InvalidConfiguration()
            if self.update_root is not None:
                if not isinstance(self.update_root, Path) or _path(str(self.update_root)) != self.update_root:
                    raise InvalidConfiguration()
                if any(self.update_root.is_relative_to(other) or other.is_relative_to(self.update_root)
                       for other in (*media, *files, *((self.incoming_root,) if self.incoming_root else ()), *self.discovery_indexes)):
                    raise InvalidConfiguration()
            if self.assistant_journal_path is not None:
                journal = self.assistant_journal_path
                if not self.assistant_enabled or not isinstance(journal, Path) or _path(str(journal)) != journal:
                    raise InvalidConfiguration()
                if any(journal.is_relative_to(other) or other.is_relative_to(journal)
                       for other in (*media,*files,*self.discovery_indexes,
                                     *((self.incoming_root,) if self.incoming_root else ()),
                                     *((self.update_root,) if self.update_root else ()))):
                    raise InvalidConfiguration()
            if self.assistant_workspace_path is not None:
                workspace = self.assistant_workspace_path
                if (not self.assistant_enabled or not isinstance(workspace, Path)
                        or _path(str(workspace)) != workspace):
                    raise InvalidConfiguration()
                if any(workspace.is_relative_to(other) or other.is_relative_to(workspace)
                       for other in (*media, *files, *self.discovery_indexes,
                                     *((self.incoming_root,) if self.incoming_root else ()),
                                     *((self.update_root,) if self.update_root else ()),
                                     *((self.assistant_journal_path,) if self.assistant_journal_path else ()),
                                     *((self.original_deletion_journal_path,)
                                       if self.original_deletion_journal_path else ()))):
                    raise InvalidConfiguration()
            if self.assistant_kinship_path is not None:
                catalog = self.assistant_kinship_path
                if (not self.assistant_enabled or not isinstance(catalog, Path)
                        or _path(str(catalog)) != catalog):
                    raise InvalidConfiguration()
                if any(catalog.is_relative_to(other) or other.is_relative_to(catalog)
                       for other in (*media, *files, *self.discovery_indexes,
                                     *((self.incoming_root,) if self.incoming_root else ()),
                                     *((self.update_root,) if self.update_root else ()),
                                     *((self.assistant_journal_path,) if self.assistant_journal_path else ()),
                                     *((self.assistant_workspace_path,) if self.assistant_workspace_path else ()),
                                     *((self.original_deletion_journal_path,)
                                       if self.original_deletion_journal_path else ()))):
                    raise InvalidConfiguration()
            if (self.assistant_reply_speech_enabled and
                    (not self.assistant_enabled or self.assistant_tts_url is None or
                     self.assistant_journal_path is None or self.assistant_workspace_path is None)):
                raise InvalidConfiguration()
            if (self.assistant_saved_memory_cards_enabled and
                    (not self.assistant_enabled or not self.memory_collaboration_enabled
                     or self.assistant_workspace_path is None)):
                raise InvalidConfiguration()
            protected = (*media, *files, *((self.incoming_root,) if self.incoming_root else ()))
            for index in self.discovery_indexes:
                if not isinstance(index, Path) or _path(str(index)) != index:
                    raise InvalidConfiguration()
                if any(index.is_relative_to(other) or other.is_relative_to(index)
                       for other in protected):
                    raise InvalidConfiguration()
        except (TypeError, ValueError):
            raise InvalidConfiguration() from None

    def with_story_title_model_deployment(self, deployment, *, platform, rollback=False):
        """Select only the explicit title role; never enable it or invoke a model."""
        from dataclasses import replace
        sys.path.insert(0, str(ROOT / "backend"))
        from app.access.model_binding import project_configuration
        projection = project_configuration(deployment, target='story-titles', platform=platform,
            feature_enabled=self.story_title_suggestions_enabled, rollback=rollback)
        return replace(self, **projection.bind_fields(vars(self)))

    def build_app(self, *, photo_cache=None, prepared_index=None, prepared_root=None, prepared_sha256=None,
                  video_moment_catalog=None, video_moment_sha256=None):
        # Deliberate source root; no .env, legacy config or model entry point.
        sys.path.insert(0, str(ROOT/'backend'))
        from app.access.runtime import RuntimeConfiguration
        from app.photo_delivery import PhotoCache
        from app.access.assistant_workspace_store import WorkspaceStoreUnavailable
        memory_group_vectors = None
        if self.memory_group_vector_identity is not None:
            from app.access.memory_group_transport import GroupVectorConfiguration
            from app.access.visual_candidates import VectorSpaceIdentity
            artifact, preprocessing, vector_space, model_version, dimension, normalization = self.memory_group_vector_identity
            identity = VectorSpaceIdentity(artifact_sha256=artifact,
                preprocessing_sha256=preprocessing, vector_space_id=vector_space,
                model_version=model_version, dimension=dimension, normalization=normalization)
            memory_group_vectors = GroupVectorConfiguration(self.memory_group_vector_root, identity)
        runtime = RuntimeConfiguration(database=self.database, web_origin=self.web_origin,
            original_roots=self.original_roots, derived_root=self.derived_root,
            incoming_root=self.incoming_root, discovery_indexes=self.discovery_indexes,
            photo_cache=PhotoCache(photo_cache) if photo_cache is not None else None,
            upload_review_enabled=self.upload_review_enabled,
            upload_review_video_ffmpeg=self.upload_review_video_ffmpeg,
            annotation_intake_enabled=self.annotation_intake_enabled,
            assistant_enabled=self.assistant_enabled,
            memory_collaboration_enabled=self.memory_collaboration_enabled,
            memory_originals_enabled=self.memory_originals_enabled,
            memory_generation_enabled=self.memory_generation_enabled,
            memory_editorial_enabled=self.memory_editorial_enabled,
            memory_editions_enabled=self.memory_editions_enabled,
            family_note_erasure_enabled=self.family_note_erasure_enabled,
            story_title_suggestions_enabled=self.story_title_suggestions_enabled,
            story_title_url=self.story_title_url, story_title_model=self.story_title_model,
            story_title_timeout_seconds=self.story_title_timeout_seconds,
            original_deletion_journal_path=self.original_deletion_journal_path,
            original_deletion_namespace=self.original_deletion_namespace,
            assistant_journal_path=self.assistant_journal_path,
            assistant_workspace_path=self.assistant_workspace_path,
            assistant_kinship_path=self.assistant_kinship_path,
            assistant_asr_url=self.assistant_asr_url,
            assistant_asr_model=self.assistant_asr_model,
            assistant_asr_token=self.assistant_asr_token,
            assistant_tts_url=self.assistant_tts_url,
            assistant_tts_token=self.assistant_tts_token,
            assistant_asr_timeout_seconds=self.assistant_asr_timeout_seconds,
            assistant_tts_timeout_seconds=self.assistant_tts_timeout_seconds,
            assistant_reply_speech_enabled=self.assistant_reply_speech_enabled,
            assistant_saved_memory_cards_enabled=self.assistant_saved_memory_cards_enabled,
            assistant_intent_url=self.assistant_intent_url,
            assistant_intent_model=self.assistant_intent_model,
            assistant_intent_timeout_seconds=self.assistant_intent_timeout_seconds,
            semantic_configuration_path=self.semantic_configuration_path,
            assistant_semantic_search_enabled=self.assistant_semantic_search_enabled,
            update_root=self.update_root,
            memory_groups_enabled=self.memory_groups_enabled,
            memory_group_vectors=memory_group_vectors)
        try:
            if video_moment_catalog is not None or video_moment_sha256 is not None:
                delivery_paths(self, prepared_index=prepared_index, prepared_root=prepared_root,
                               prepared_sha256=prepared_sha256, video_moment_catalog=video_moment_catalog,
                               video_moment_sha256=video_moment_sha256)
                from app.access.prepared_video import PreparedVideos
                from app.access.video_moments import load_reviewed_catalog
                from app.home_feed import Refused
                try:
                    provider = PreparedVideos(prepared_index, prepared_sha256, prepared_root)
                    catalog = load_reviewed_catalog(video_moment_catalog, video_moment_sha256, provider)
                except (OSError, Refused, ValueError, TypeError, RecursionError):
                    raise InvalidConfiguration() from None
                return runtime.build_app(prepared_videos=provider, video_moment_catalog=catalog)
            return runtime.build_app()
        except WorkspaceStoreUnavailable:
            raise InvalidConfiguration() from None

    def server_options(self):
        return dict(host=self.bind_host, port=self.port, ssl_certfile=str(self.tls_certificate),
            ssl_keyfile=str(self.tls_private_key), workers=1, loop='asyncio', http='h11',
            ws='none', reload=False, proxy_headers=False, forwarded_allow_ips='',
            access_log=False, server_header=False, env_file=None, root_path='',
            limit_concurrency=16, timeout_keep_alive=5, timeout_graceful_shutdown=10,
            h11_max_incomplete_event_size=8192, log_level='warning')


def parse_configuration(value):
    try:
        if (type(value) is not dict or not FIELDS <= set(value)
                or set(value) - FIELDS - OPTIONAL_FIELDS
                or type(value['format_version']) is not int or value['format_version'] != 1
                or type(value['original_roots']) is not list):
            raise InvalidConfiguration()
        incoming = value.get('incoming_root')
        indexes = value.get('discovery_indexes', [])
        if type(indexes) is not list:
            raise InvalidConfiguration()
        vector_root_value = value.get('memory_group_vector_root')
        vector_identity_value = value.get('memory_group_vector_identity')
        vector_identity = None
        if vector_identity_value is not None:
            required_identity = {'artifact_sha256', 'preprocessing_sha256', 'vector_space_id',
                                 'model_version', 'dimension', 'normalization'}
            if type(vector_identity_value) is not dict or set(vector_identity_value) != required_identity:
                raise InvalidConfiguration()
            vector_identity = tuple(vector_identity_value[key] for key in (
                'artifact_sha256', 'preprocessing_sha256', 'vector_space_id',
                'model_version', 'dimension', 'normalization'))
        return StagingConfiguration(database=_path(value['database']), web_origin=value['web_origin'],
            original_roots=tuple(_path(p) for p in value['original_roots']),
            derived_root=_path(value['derived_root']), bind_host=value['bind_host'], port=value['port'],
            tls_certificate=_path(value['tls_certificate']), tls_private_key=_path(value['tls_private_key']),
            incoming_root=None if incoming is None else _path(incoming),
            discovery_indexes=tuple(_path(p) for p in indexes),
            upload_review_enabled=value.get('upload_review_enabled', False),
            upload_review_video_ffmpeg=(_path(value['upload_review_video_ffmpeg'])
                                        if 'upload_review_video_ffmpeg' in value else None),
            annotation_intake_enabled=value.get('annotation_intake_enabled', False),
            assistant_enabled=value.get('assistant_enabled', False),
            memory_collaboration_enabled=value.get('memory_collaboration_enabled', False),
            memory_originals_enabled=value.get('memory_originals_enabled', False),
            memory_generation_enabled=value.get('memory_generation_enabled', False),
            memory_editorial_enabled=value.get('memory_editorial_enabled', False),
            memory_editions_enabled=value.get('memory_editions_enabled', False),
            family_note_erasure_enabled=value.get('family_note_erasure_enabled', False),
            story_title_suggestions_enabled=value.get('story_title_suggestions_enabled', False),
            story_title_url=value.get('story_title_url'), story_title_model=value.get('story_title_model'),
            story_title_timeout_seconds=value.get('story_title_timeout_seconds', 30),
            original_deletion_journal_path=_path(value['original_deletion_journal_path']) if value.get('original_deletion_journal_path') is not None else None,
            original_deletion_namespace=value.get('original_deletion_namespace'),
            assistant_journal_path=_path(value['assistant_journal_path']) if value.get('assistant_journal_path') is not None else None,
            assistant_workspace_path=_path(value['assistant_workspace_path']) if value.get('assistant_workspace_path') is not None else None,
            assistant_kinship_path=_path(value['assistant_kinship_path']) if value.get('assistant_kinship_path') is not None else None,
            assistant_asr_url=value.get('assistant_asr_url'),
            assistant_asr_model=value.get('assistant_asr_model'),
            assistant_asr_token=value.get('assistant_asr_token'),
            assistant_tts_url=value.get('assistant_tts_url'),
            assistant_tts_token=value.get('assistant_tts_token'),
            assistant_asr_timeout_seconds=value.get('assistant_asr_timeout_seconds', 45),
            assistant_tts_timeout_seconds=value.get('assistant_tts_timeout_seconds', 45),
            assistant_reply_speech_enabled=value.get('assistant_reply_speech_enabled', False),
            assistant_saved_memory_cards_enabled=value.get('assistant_saved_memory_cards_enabled', False),
            assistant_intent_url=value.get('assistant_intent_url'),
            assistant_intent_model=value.get('assistant_intent_model'),
            assistant_intent_timeout_seconds=value.get('assistant_intent_timeout_seconds', 20),
            semantic_configuration_path=_path(value['semantic_configuration_path']) if value.get('semantic_configuration_path') is not None else None,
            assistant_semantic_search_enabled=value.get('assistant_semantic_search_enabled', False),
            update_root=None if value.get('update_root') is None else _path(value['update_root']),
            memory_groups_enabled=value.get('memory_groups_enabled', False),
            memory_group_vector_root=None if vector_root_value is None else _path(vector_root_value),
            memory_group_vector_identity=vector_identity)
    except (TypeError, ValueError, KeyError):
        raise InvalidConfiguration() from None


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InvalidConfiguration()
        result[key] = value
    return result


def load_configuration(path):
    try:
        path = _path(str(path))
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or path.resolve(strict=True) != path:
            raise InvalidConfiguration()
        with path.open('rb') as stream:
            data = stream.read(65537)
        if len(data) > 65536:
            raise InvalidConfiguration()
        config = parse_configuration(json.loads(data.decode('utf-8'), object_pairs_hook=_unique_object))
        # A config file must not be reachable as an original or cached image.
        if any(path.is_relative_to(root) for root in (*config.original_roots, config.derived_root)):
            raise InvalidConfiguration()
        if path in (config.database, config.tls_certificate, config.tls_private_key,
                    *config.discovery_indexes, *((config.assistant_workspace_path,)
                                                   if config.assistant_workspace_path else ()),
                    *((config.assistant_kinship_path,)
                      if config.assistant_kinship_path else ()),
                    *((config.semantic_configuration_path,)
                      if config.semantic_configuration_path else ())):
            raise InvalidConfiguration()
        if config.update_root is not None and path.is_relative_to(config.update_root):
            raise InvalidConfiguration()
        if (config.assistant_workspace_path is not None and
                (path.is_relative_to(config.assistant_workspace_path) or
                 config.assistant_workspace_path.is_relative_to(path))):
            raise InvalidConfiguration()
        if (config.semantic_configuration_path is not None and config.assistant_workspace_path is not None and
                (config.semantic_configuration_path.is_relative_to(config.assistant_workspace_path)
                 or config.assistant_workspace_path.is_relative_to(config.semantic_configuration_path))):
            raise InvalidConfiguration()
        if (config.assistant_kinship_path is not None and
                (path.is_relative_to(config.assistant_kinship_path) or
                 config.assistant_kinship_path.is_relative_to(path))):
            raise InvalidConfiguration()
        return config
    except (OSError, ValueError, UnicodeError, RecursionError):
        raise InvalidConfiguration() from None


def delivery_paths(config, photo_cache=None, prepared_index=None, prepared_root=None, prepared_sha256=None,
                   video_moment_catalog=None, video_moment_sha256=None,
                   upload_playback_root=None, upload_playback_library=None):
    selected = [p for p in (photo_cache, prepared_index, prepared_root, video_moment_catalog,
                            upload_playback_root) if p is not None]
    if any(_path(str(p)) != p for p in selected): raise InvalidConfiguration()
    if upload_playback_root is not None or upload_playback_library is not None:
        if (upload_playback_root is None or type(upload_playback_library) is not str
                or not re.fullmatch('[a-z0-9][a-z0-9_-]{2,63}', upload_playback_library)):
            raise InvalidConfiguration()
        for other in (config.assistant_journal_path, config.assistant_workspace_path,
                      config.assistant_kinship_path, config.semantic_configuration_path,
                      config.original_deletion_journal_path):
            if other and (upload_playback_root.is_relative_to(other) or other.is_relative_to(upload_playback_root)):
                raise InvalidConfiguration()
    if any(v is not None for v in (prepared_index, prepared_root, prepared_sha256)):
        if (prepared_index is None or prepared_root is None or type(prepared_sha256) is not str
                or not re.fullmatch('[0-9a-f]{64}', prepared_sha256)):
            raise InvalidConfiguration()
    if video_moment_catalog is not None or video_moment_sha256 is not None:
        if (video_moment_catalog is None or prepared_index is None or type(video_moment_sha256) is not str
                or not re.fullmatch('[0-9a-f]{64}', video_moment_sha256)):
            raise InvalidConfiguration()
        private = (config.assistant_journal_path, config.assistant_workspace_path,
                   config.assistant_kinship_path, config.semantic_configuration_path,
                   config.original_deletion_journal_path)
        if any(video_moment_catalog.is_relative_to(other) or other.is_relative_to(video_moment_catalog)
               for other in private if other is not None):
            raise InvalidConfiguration()
    protected = (*config.original_roots, config.derived_root, config.database,
        config.tls_certificate, config.tls_private_key, *config.discovery_indexes,
        *((config.incoming_root,) if config.incoming_root else ()))
    if config.update_root is not None:
        protected = (*protected, config.update_root)
    for i, path in enumerate(selected):
        if any(path.is_relative_to(other) or other.is_relative_to(path)
               for other in (*protected, *selected[i+1:])):
            raise InvalidConfiguration()


def serve(config, *, server_run=None, photo_cache=None, prepared_index=None,
          prepared_root=None, prepared_sha256=None, video_moment_catalog=None, video_moment_sha256=None,
          upload_playback_root=None, upload_playback_library=None):
    delivery_paths(config, photo_cache, prepared_index, prepared_root, prepared_sha256,
                   video_moment_catalog, video_moment_sha256, upload_playback_root, upload_playback_library)
    # Legacy wrappers bind their own media and expose a zero-argument factory.
    # Inspect before construction: retrying a failed factory could start it twice.
    build = config.build_app
    if not signature(build).parameters:
        if photo_cache is not None or video_moment_catalog is not None:
            raise InvalidConfiguration()
        app = build()
    elif video_moment_catalog is None:
        app = build(photo_cache=photo_cache)
    else:
        app = build(photo_cache=photo_cache, prepared_index=prepared_index, prepared_root=prepared_root,
                    prepared_sha256=prepared_sha256, video_moment_catalog=video_moment_catalog,
                    video_moment_sha256=video_moment_sha256)
    if prepared_index is not None and video_moment_catalog is None:
        from dataclasses import replace
        from app.access.prepared_video import PreparedVideos
        provider = PreparedVideos(prepared_index, prepared_sha256, prepared_root)
        app.state.media_runtime = replace(app.state.media_runtime, prepared_videos=provider)
    if upload_playback_root is not None:
        from dataclasses import replace
        from app.access.upload_playback import UploadPlayback
        try:
            registry = UploadPlayback(upload_playback_root, upload_playback_library)
            with app.state.access_runtime.connection_factory() as db:
                registry.load(db)
        except Exception:
            raise InvalidConfiguration() from None
        app.state.media_runtime = replace(app.state.media_runtime, upload_playback=registry)
    if server_run is None:
        import uvicorn
        server_run = uvicorn.run
    server_run(app, **config.server_options())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    parser.add_argument('--photo-cache', type=Path, help='Opt-in bounded on-demand JPEG cache; separate from originals')
    parser.add_argument('--prepared-index', type=Path)
    parser.add_argument('--prepared-root', type=Path)
    parser.add_argument('--prepared-sha256')
    parser.add_argument('--video-moment-catalog', type=Path)
    parser.add_argument('--video-moment-sha256')
    parser.add_argument('--upload-playback-root', type=Path)
    parser.add_argument('--upload-playback-library')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check-config', action='store_true')
    mode.add_argument('--serve', action='store_true')
    args = parser.parse_args(argv)
    try:
        config = load_configuration(args.config)
        delivery_paths(config, args.photo_cache, args.prepared_index, args.prepared_root, args.prepared_sha256,
                       args.video_moment_catalog, args.video_moment_sha256,
                       args.upload_playback_root, args.upload_playback_library)
        if any(args.config.is_relative_to(p) or p.is_relative_to(args.config)
               for p in (args.photo_cache, args.prepared_index, args.prepared_root,
                         args.video_moment_catalog, args.upload_playback_root) if p is not None):
            raise InvalidConfiguration()
        if args.check_config:
            print(json.dumps({'configuration_syntax': 'valid', 'storage_checked': False,
                'certificate_checked': False, 'network_checked': False, 'listener_started': False}))
        else:
            serve(config, photo_cache=args.photo_cache, prepared_index=args.prepared_index,
                  prepared_root=args.prepared_root, prepared_sha256=args.prepared_sha256,
                  video_moment_catalog=args.video_moment_catalog, video_moment_sha256=args.video_moment_sha256,
                  upload_playback_root=args.upload_playback_root, upload_playback_library=args.upload_playback_library)
        return 0
    except InvalidConfiguration:
        print('Invalid staging configuration', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
