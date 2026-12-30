"""Default-deny HTTP surface. Does not import the historical API or its workers."""
import re

from fastapi.responses import JSONResponse
from starlette.routing import Match

from .transport import PRIVACY_HEADERS, router as account_router
from .media import router as media_router
from .video_moments import router as video_moments_router
from .library import router as library_router
from .photo_stack_transport import router as photo_stack_router
from .members import router as member_router
from .stories import router as story_router
from .story_workspace import router as story_workspace_router
from .selected_story_transport import router as selected_story_router
from .memory_group_transport import router as memory_group_router
from .oral_history_transport import router as oral_history_router
from .memory_stories import router as memory_router
from .story_cloud_transport import router as story_cloud_router
from .memory_transport import router as memory_community_router
from .memory_book_edition_transport import router as memory_edition_router
from .people import router as people_router
from .people_review import router as people_review_router
from .tags import router as tag_router
from .albums import router as album_router
from .discovery_transport import router as discovery_router
from .semantic_search_transport import router as semantic_search_router
from .assistant import router as assistant_router
from .assistant_workspace_transport import router as assistant_workspace_router
from .upload_transport import router as upload_router
from .upload_review import router as upload_review_router
from .annotations import router as annotation_router
from .duplicates import router as duplicate_router
from .captions import router as caption_router
from .library_organization import router as organization_router
from ..routers.ui import UI_ASSET_PATHS, VERSIONED_UI_ASSET, oral_history_ui_router, router as ui_router
from ..updates import router as updates_router


class ClosedBoundary:
    # Deliberately explicit: newly registered routes do not become reachable by
    # accident. The runtime inventory test checks both missing and extra entries.
    ACCOUNT = {
        ('POST', '/auth/login'), ('POST', '/auth/register'),
        ('GET', '/auth/session'), ('POST', '/auth/logout'),
        ('POST', '/auth/invitations/accept'),
    }
    UI = {'/ui', '/ui/search', '/ui/admin'} | UI_ASSET_PATHS

    REVIEWED = {(method, route.path, route.endpoint)
                for router in (account_router, media_router, video_moments_router, library_router, photo_stack_router, member_router, story_router, people_router, people_review_router, tag_router, album_router, story_workspace_router, selected_story_router, memory_group_router, oral_history_router, memory_router, story_cloud_router, memory_community_router, memory_edition_router, ui_router, oral_history_ui_router, discovery_router, semantic_search_router, assistant_router, assistant_workspace_router, upload_router, upload_review_router, annotation_router, duplicate_router, caption_router, organization_router, updates_router)
                for route in router.routes for method in route.methods}

    def __init__(self, app, routes):
        self.app = app
        self.routes = routes

    def reviewed_match(self, scope):
        # Bind the allowlist to the handler as well as URL/method. An accidental
        # route that shadows an account/media URL cannot bypass policy.
        for route in self.routes:
            match, _ = route.matches(scope)
            if match == Match.FULL:
                return (scope['method'], getattr(route, 'path', None),
                        getattr(route, 'endpoint', None)) in self.REVIEWED
        return False

    @classmethod
    def allowed(cls, method, path):
        if method == 'GET' and path == '/photo-stacks/gallery': return True
        if method == 'POST' and path == '/photo-stacks/preferences': return True
        if method == 'GET' and path in {'/memory-groups', '/memory-groups/capabilities'}: return True
        if method == 'POST' and path in {'/memory-groups', '/memory-groups/proposals', '/memory-groups/combine'}: return True
        if method == 'POST' and re.fullmatch(r'/memory-groups/[0-9a-f-]{36}/split', path): return True
        if method in {'GET', 'PUT'} and re.fullmatch(r'/memory-groups/[0-9a-f-]{36}', path): return True
        if method == 'GET' and re.fullmatch(r'/assets/[0-9]+/memory-groups', path): return True
        oral = r'/oral-history/v1/libraries/[A-Za-z0-9_-]{1,128}/sessions'
        if method in {'GET', 'POST'} and re.fullmatch(oral, path): return True
        if method == 'GET' and re.fullmatch(oral+r'/completed', path): return True
        session = oral+r'/[0-9a-f-]{36}'
        if method == 'GET' and re.fullmatch(session+r'(?:/timeline)?', path): return True
        if method == 'GET' and re.fullmatch(session+r'/sections/[^/]{1,12}', path): return True
        if method in {'GET', 'PUT'} and re.fullmatch(session+r'/sections/[^/]{1,12}/reviewed-text', path): return True
        if method == 'POST' and re.fullmatch(session+r'/(?:sections|complete|cancel|sections/[^/]{1,12}/transcription)', path): return True
        prefix = '/memory-community/v1'
        if method == 'GET' and path == prefix+'/capabilities': return True
        if method in {'GET','POST'} and path == prefix+'/books': return True
        if method in {'GET','PUT'} and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}',path): return True
        if method in {'GET','PUT'} and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editorial',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/plan',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/edition-capabilities',path): return True
        if method in {'GET','POST'} and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions/[0-9a-f-]{36}',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions/proposals/[0-9a-f-]{36}',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions/[0-9a-f-]{36}/sources',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions/[0-9a-f-]{36}/sources/[A-Za-z0-9][A-Za-z0-9._-]{0,127}',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/books/[0-9a-f-]{36}/editions/[0-9a-f-]{36}/sources/[A-Za-z0-9][A-Za-z0-9._-]{0,127}/audio',path): return True
        if method == 'POST' and path in (prefix+'/jobs',prefix+'/conversations'): return True
        if method == 'GET' and path == prefix+'/conversations': return True
        if method in {'GET','DELETE'} and re.fullmatch(prefix+r'/jobs/[0-9a-f-]{36}',path): return True
        if method == 'DELETE' and re.fullmatch(prefix+r'/conversations/[0-9a-f-]{36}',path): return True
        if method in {'GET','POST'} and re.fullmatch(prefix+r'/conversations/[0-9a-f-]{36}/turns',path): return True
        if method == 'GET' and re.fullmatch(prefix+r'/stories/[0-9a-f-]{36}/contribution-candidates', path):
            return True
        base = prefix+r'/stories/[0-9a-f-]{36}/contributions'
        if method == 'GET' and path and re.fullmatch(base,path): return True
        if method == 'POST' and re.fullmatch(base+r'/(?:text|audio)',path): return True
        if method in {'GET','DELETE'} and re.fullmatch(base+r'/[0-9a-f-]{36}',path): return True
        if method == 'GET' and re.fullmatch(base+r'/[0-9a-f-]{36}/audio',path): return True
        if method == 'POST' and re.fullmatch(base+r'/[0-9a-f-]{36}/review',path): return True
        if method == 'GET' and (re.fullmatch(r'/updates/v1/(?:phone|tv)', path)
                or re.fullmatch(r'/updates/v1/(?:phone|tv)/[0-9a-f]{64}\.apk', path)):
            return True
        if method == 'POST' and path == '/upload-sessions': return True
        if method in {'GET','PUT','DELETE'} and re.fullmatch(r'/upload-sessions/[0-9a-f]{32}',path): return True
        if method == 'POST' and re.fullmatch(r'/upload-sessions/[0-9a-f]{32}/complete',path): return True
        if method == 'GET' and path in ('/library-catalogue', '/admin/library-transfers'): return True
        if method == 'POST' and path in ('/admin/library-transfers/review', '/admin/library-transfers/confirm'): return True
        if method == 'GET' and (path == '/admin/uploads' or re.fullmatch(r'/admin/uploads/[0-9]+/preview', path)): return True
        if method == 'POST' and re.fullmatch(r'/admin/uploads/[0-9]+/(review|approve|reject)', path): return True
        if method == 'GET' and path == '/admin/upload-auto-approval': return True
        if method == 'GET' and path == '/admin/automatic-photo-progress': return True
        if method == 'PUT' and re.fullmatch(r'/admin/upload-auto-approval/[0-9a-f-]{36}', path): return True
        if method == 'POST' and path in ('/upload-annotations/text', '/upload-annotations/audio'): return True
        if method == 'POST' and path == '/admin/upload-annotation-tags/review': return True
        if method == 'GET' and path == '/admin/upload-annotation-tags': return True
        if method == 'POST' and path == '/admin/upload-annotations/delete': return True
        if method == 'GET' and path == '/upload-annotations': return True
        if method == 'GET' and re.fullmatch(r'/upload-annotations/[0-9a-f-]{36}/audio', path): return True
        if method == 'GET' and path == '/upload-preparation':
            # Own receipts and server-owned preparation evidence only; the handler
            # still enforces the caller's active account and own-upload scope.
            return True
        if method in {'GET', 'POST'} and path == '/uploads':
            # No library in the path: the upload is a pre-library action, so there is nothing
            # library-scoped for this pattern to bind. The capability is checked in the service.
            return True
        if method == 'POST' and path == '/uploads/story-selection': return True
        if method == 'GET' and path == '/library-albums': return True
        if method == 'POST' and path == '/admin/albums': return True
        if method == 'PUT' and re.fullmatch(r'/admin/albums/[0-9]+',path): return True
        if method == 'POST' and re.fullmatch(r'/admin/albums/[0-9]+/(archive|restore)',path): return True
        if method == 'POST' and re.fullmatch(r'/admin/faces/[0-9]+/(new-person|unassign)',path): return True
        if method == 'GET' and re.fullmatch(r'/admin/assets/[0-9]+/faces', path):
            return True
        if method == 'GET' and path == '/admin/faces':
            return True
        if method == 'POST' and re.fullmatch(r'/admin/faces/[0-9]+/assignment', path):
            return True
        if method in {'GET', 'POST'} and re.fullmatch(r'/admin/faces/[0-9]+/review', path):
            return True
        if method == 'GET' and re.fullmatch(r'/admin/people/[0-9]+/review', path):
            return True
        if method == 'GET' and (path in ('/people', '/admin/people')
                                or re.fullmatch(r'/people/[0-9]+/assets', path)
                                or re.fullmatch(r'/admin/people/[0-9]+/faces', path)):
            return True
        if method == 'PUT' and re.fullmatch(r'/admin/people/[0-9]+', path):
            return True
        if method == 'POST' and re.fullmatch(r'/assets/[0-9]+/captions', path):
            return True
        if method == 'GET' and path == '/admin/albums/archived': return True
        if method == 'GET' and path == '/duplicates':
            return True
        if method == 'GET' and (path == '/tags' or re.fullmatch(r'/tags/[0-9]+/assets', path)):
            return True
        if (method == 'GET' and path == '/family-tags') or (method == 'POST' and path == '/family-tags/assets'):
            return True
        if method in {'GET', 'POST'} and re.fullmatch(r'/assets/[0-9]+/stories', path):
            return True
        if method in {'PUT', 'DELETE'} and re.fullmatch(r'/stories/[0-9a-f-]{36}', path):
            return True
        if method == 'DELETE' and re.fullmatch(r'/stories/[0-9a-f-]{36}/original', path):
            return True
        if method == 'GET' and re.fullmatch(r'/stories/[0-9a-f-]{36}/history', path):
            return True
        if method == 'GET' and path == '/story-workspace/drafts/capabilities': return True
        if method == 'POST' and path in ('/story-workspace/drafts/prepare', '/story-workspace/drafts/cancel'): return True
        if method == 'POST' and path == '/story-workspace/preview': return True
        if method == 'POST' and path == '/story-workspace/related-media': return True
        if method == 'GET' and path == '/story-workspace/title-capabilities': return True
        if method == 'GET' and path == '/story-workspace/source-capabilities': return True
        if method == 'POST' and path == '/story-workspace/title-suggestions': return True
        if method in {'GET', 'POST'} and path == '/memory-stories': return True
        if method == 'POST' and path == '/memory-stories/search': return True
        if method in {'GET', 'PUT'} and re.fullmatch(r'/memory-stories/[0-9a-f-]{36}', path): return True
        if method == 'GET' and re.fullmatch(r'/memory-stories/[0-9a-f-]{36}/contribution-refs', path): return True
        if method == 'POST' and re.fullmatch(r'/memory-stories/[0-9a-f-]{36}/refinement', path): return True
        if method == 'POST' and re.fullmatch(r'/memory-stories/[0-9a-f-]{36}/proofreading/(?:preview|confirm)', path): return True
        if method == 'POST' and path == '/library/search':
            return True
        if (method, path) in cls.ACCOUNT or (method == 'GET' and path in cls.UI):
            return True
        if method == 'POST' and re.fullmatch(r'/libraries/[^/]+/invitations(?:/cancel)?', path):
            return True
        if method == 'GET' and re.fullmatch(r'/libraries/[^/]+/members', path):
            return True
        if method == 'POST' and re.fullmatch(r'/libraries/[^/]+/members/[^/]+/revoke', path):
            return True
        if method == 'GET' and (path == '/assets' or re.fullmatch(r'/assets/(?:detail/[0-9]+|[0-9]+/captions)', path)):
            return True
        if method == 'GET' and re.fullmatch(r'/libraries/[^/]+/discovery/v1/facets', path):
            return True
        if method == 'POST' and re.fullmatch(r'/libraries/[^/]+/semantic-search/v1/query', path):
            return True
        if method == 'POST' and re.fullmatch(r'/libraries/[^/]+/discovery/v1/search', path):
            return True
        if method == 'POST' and re.fullmatch(r'/libraries/[^/]+/video-moments/v1/search', path):
            return True
        if method == 'GET' and re.fullmatch(r'/libraries/[^/]+/video-moments/v1/capabilities', path):
            return True
        if ((method == 'GET' and re.fullmatch(r'/assistant/v1/receipts/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', path))
                or (method == 'POST' and re.fullmatch(r'/assistant/v1/receipts/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/(?:outcome|playback)', path))):
            return True
        if (method, path) in {('GET', '/assistant/v1/capabilities'), ('POST', '/assistant/v1/turns'),
                              ('POST', '/assistant/v1/transcribe'), ('POST', '/assistant/v1/speech')}:
            return True
        if (method, path) in {
                ('GET', '/assistant/workspace/v1/capabilities'),
                ('GET', '/assistant/workspace/v1/agent-capabilities'),
                ('GET', '/assistant/workspace/v1/scene-search-capabilities'),
                ('GET', '/assistant/workspace/v1/scene-page-capabilities'),
                ('GET', '/assistant/workspace/v1/result-page-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-followup-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-action-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-reader-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-speech-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-reading-capabilities'),
                ('GET', '/assistant/workspace/v1/saved-memory-segment-reading-capabilities'),
                ('GET', '/assistant/workspace/v1/threads'),
                ('POST', '/assistant/workspace/v1/threads'),
                ('POST', '/assistant/workspace/v1/thread-search'),
                ('GET', '/assistant/workspace/v1/preferences'),
                ('PUT', '/assistant/workspace/v1/preferences'),
                ('POST', '/assistant/workspace/v1/preferences/reset')}:
            return True
        if re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', path):
            return method in {'GET', 'DELETE'}
        if method == 'POST' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/turns', path):
            return True
        if method == 'POST' and re.fullmatch(
                r'/assistant/workspace/v1/threads/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
                r'/requests/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/discard', path):
            return True
        if method == 'POST' and re.fullmatch(
                r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/scene-pages', path):
            return True
        if method == 'POST' and re.fullmatch(
                r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/(?:result-pages|story-order)', path):
            return True
        if method == 'GET' and re.fullmatch(
                r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/current-result', path):
            return True
        if method == 'POST' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/speech', path):
            return True
        if method == 'POST' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/memory-cards/(?:0|[1-9][0-9]*)/speech', path):
            return True
        if method == 'POST' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}/memory-cards/(?:0|[1-9]|1[01])/segments/(?:0|[1-9][0-9]{0,2})/speech', path):
            return True
        if method == 'GET' and re.fullmatch(
                r'/assistant/workspace/v1/threads/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
                r'/requests/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
                r'/memory-cards/(?:0|[1-9]|1[01])', path):
            return True
        if method == 'GET' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/history', path):
            return True
        if method == 'GET' and re.fullmatch(r'/assistant/workspace/v1/threads/[0-9a-f-]{36}/requests/[0-9a-f-]{36}', path):
            return True
        return method in {'GET', 'HEAD'} and bool(re.fullmatch(
            r'/(?:assets/[0-9]+/(?:media|thumbnail|display|playback)|faces/[0-9]+/crop)', path))

    async def __call__(self, scope, receive, send):
        if scope['type'] == 'websocket':
            await send({'type': 'websocket.close', 'code': 1008})
            return
        if scope['type'] == 'http':
            async def private_send(message):
                if message['type'] == 'http.response.start':
                    message = dict(message)
                    privacy = {key.lower().encode(): value.encode() for key, value in PRIVACY_HEADERS.items()}
                    # The UI handler marks a public file only after verifying its
                    # content digest. Preserve that response's cache policy.
                    if (message['status'] == 200 and scope['method'] == 'GET'
                            and scope['path'] in UI_ASSET_PATHS and scope.get(VERSIONED_UI_ASSET) is True):
                        privacy.pop(b'cache-control')
                        privacy.pop(b'pragma')
                    message['headers'] = [(k, v) for k, v in message.get('headers', []) if k.lower() not in privacy]
                    message['headers'].extend(privacy.items())
                elif message['type'] == 'http.response.body' and scope['method'] == 'HEAD':
                    message = dict(message, body=b'')
                await send(message)
            if not self.allowed(scope['method'], scope['path']) or not self.reviewed_match(scope):
                response = JSONResponse({'detail': 'Access denied'}, status_code=403,
                                        headers=PRIVACY_HEADERS)
                await response(scope, receive, private_send)
                return
            await self.app(scope, receive, private_send)
            return
        await self.app(scope, receive, send)
