# Optional synthetic Web browser checks

The November 24 [design review](WEB_DESIGN_REVIEW_2026-11-24.md) records the
Google Modern Web Guidance audit, responsive assistant redesign, measured
accessibility checks and separate Windows delivery boundary.

The owner can copy a registration link for a newly created invitation. The
link carries only the existing one-time code in a same-origin `#invite=`
fragment. Startup removes the fragment from the current history entry and
keeps the code in memory for that page only. A signed-out visitor can register with the invited
phone number as usual or choose **Sign in**. A signed-in visitor, including one
who has just signed in, sees the masked account suffix and can choose **Join
library** or **Dismiss**. Only an explicit join submits the link for that
account. For the wrong account, sign out and reopen the link. Manual code entry
remains available. After a successful join with matching active membership, the
invited library opens with the role and shortcuts to browse or add photos or
videos. Member uploads still require owner approval. Links expire with the
invitation after 24 hours and can be cancelled by the owner.

The Web uploader sends the selected `review_library_id` on session creation and
again on completion. The server persists the destination, checks it before
writing and completing the file, and skips automatic approval for this explicit
review request. Native callers that use `destination_library_id` and complete
with an empty object retain the existing owner policy. Older servers refuse
the new create request before receiving any file bytes. A matching old recovery
pointer can still resolve the original unbound transfer without redirecting it.

An upload reads one slice at a time with an abortable FileReader. Pause
cancels even a stalled local read. The file check uses 1 MiB reads for large
files and the transfer uses up to 4 MiB per chunk. Each new attempt checks the
server offset before sending more bytes. Only a confirmed completion receipt
counts as received for review. The browser test holds one local read, drops
responses after writes, reopens the page and checks the offset on screen.

The review inbox filters the requested destination before counting and paging.
Legacy unbound submissions retain their original review path. `GET /uploads`
accepts an optional `notes_for` library to return a `notes_available` flag on
each personal receipt. The original response stays unchanged if omitted. Notes
are fetched only when opened, with a fresh rights check.

**Show filenames from this batch** is off by default. The open panel can
match the first confirmed picker position and local basename to a current
receipt for that account, library, media type and byte count. Pending items
also need the matching destination flag. Older unbound transfers are excluded.
The labels use no persistent storage. Discard them on panel close, a new
selection, account or library change, or access loss. A completed batch hides
the keep-open reminder. A recovery hint for a different upload stays visible.
It describes what this browser remembers. Only the server can confirm whether
there are unfinished transfers. An old local pointer can outlive a successful
transfer when a reply is lost or another tab finishes it.

### Upload review / 上传审核

An authorized library owner can open one upload or review up to ten items in
sequence. Each decision applies to the photo or video shown in the dialog.

| Action | What happens |
| --- | --- |
| **Skip / 跳过** | Leaves the upload in the queue for later. |
| **Reject upload / 拒绝上传** | **Confirm rejection / 确认拒绝** removes this item from review. The original stays private, outside the gallery. There is no undo in the web app. |
| **Approve upload / 批准上传** | Adds the upload to the selected library and releases its staged processing jobs. |

Rejection is available only for an upload addressed to the selected library.
An older upload without a destination may be reviewable in several libraries.
The owner can still skip it. If a response is lost, retry the same decision
or close the dialog to refresh. The page summary counts each outcome separately.

The web client requests `version=3` on `POST /admin/uploads/{asset_id}/review`.
It falls back to version 2 and then the original response on an unsupported
version. Version 2 adds the destination-bound notes flag. Version 3 can also
return a separate `reject_plan`. Only an explicit confirmation sends that
plan to `POST /admin/uploads/{asset_id}/reject?library=…`. Both decisions
require an active owner with operator access and a current uploader membership.

Rejection leaves the receipt in private incoming storage, with no library
mapping. The asset status becomes `rejected` in the same transaction as the
decision receipt and audit entry. Existing files and job records stay intact.
The uploader's history shows the item as unavailable. It no longer counts as
pending or generates an approval or readiness notice. Retrying identical bytes
from the same account to the same library cannot reopen that review.

My uploads can pass up to 48 approved owner or contributor uploads from the
current library to the guided story editor in selection order. The temporary
selection spans history pages and is cleared when the panel closes, the browser
refreshes, or the account or library changes. `POST /uploads/story-selection`
rechecks access before opening the existing editor at frame selection. The
editor saves to the library only when the user explicitly chooses to save.

The web client requests `X-PhotoHouse-Invitation-View: joined-library` when
posting to `/auth/invitations/accept`. It selects the returned `library_id`
only after rechecking the same account's active memberships. Existing clients
that omit the header still receive `{"ok": true}`. If the connection drops
after a join, **Check libraries** refreshes the membership list without
resubmitting the code or inferring the intended library from its position.

The optional `web` profile runs the generated-data CommonJS browser suites
listed in `tools/check.py`. It includes:

- `server/tests/security/test_annotation_web_wav.cjs` (encoder contract, without a browser)
- `server/tests/security/test_assistant_pending_recovery_browser.cjs`
- `server/tests/security/test_assistant_turn_trail_browser.cjs`
- `server/tests/security/test_assistant_transcript_browser.cjs`
- `server/tests/security/test_assistant_capture_scope_browser.cjs`
- `server/tests/security/test_memory_book_editorial_browser.cjs`
- `server/tests/security/test_memory_book_editorial_reader_browser.cjs`
- `server/tests/security/test_memory_book_edition_browser.cjs`
- `server/tests/security/test_memory_book_edition_shelf_browser.cjs`
- `server/tests/security/test_memory_community_browser.cjs`
- `server/tests/security/test_memory_conversation_navigation_browser.cjs`
- `server/tests/security/test_memory_book_edition_sources_browser.cjs`
- `server/tests/security/test_story_titles_browser.cjs`
- `server/tests/security/test_story_related_media_browser.cjs`
- `server/tests/security/test_story_reader_frames_browser.cjs`
- `server/tests/security/test_upload_history_browser.cjs`
- `server/tests/security/test_family_invitation_browser.cjs`
- `server/tests/security/test_upload_preparation_browser.cjs`
- `server/tests/security/test_photo_stacks_browser.cjs`
- `server/tests/security/test_story_workspace_browser.cjs`

The saved-edition editor and reader suites use generated records. The separate
shelf journey checks fresh detail reads, current chapter scope, source
invalidation, reader-only access, localized speech controls and stopping
speech when the shelf refreshes. It does not activate C2 or contact a household
service.

The assistant trail journey checks eight bounded in-page turns, safe text,
current structured context, no replay of uncertain replies, scope changes and
reload clearing. Its scroll region is keyboard accessible and reveals the
latest successful reply without moving focus or scrolling the page. This
temporary client list is distinct from server troubleshooting retention; see
[the trail contract](ASSISTANT_TURN_TRAIL.md).

The [transcript review journey](ASSISTANT_TRANSCRIPT_REVIEW.md) uses synthetic
capture and ASR responses. It checks valid WAV submission, editable transcript
review, preservation of typed text, explicit insertion and receipt linking,
the UTF-8 byte limit, discard, and overlapping account changes. It uses no
microphone, household recording or inference provider.

The capture-scope journey delays generated microphone permission and audio
context startup across account changes. It checks real browser pointer hold and
release, cancellation before startup settles, active cancellation, background
cleanup, stopped stale streams and ownership of current controls. The separate
upload-history fixture checks original text/audio save fencing and retry; its
generated journal is bound to the temporary intake database. The story-reader
journey uses 24 generated media items across six
four-frame chapters, protected thumbnails, keyboard navigation, narrow displays,
failed previews and detached-control rejection. Neither journey changes a
chapter limit, saves a story or starts inference.

The conversation suite covers first-user-message previews, unchanged legacy
list responses, one-request fallback for an older server, stale-scope rejection,
draft recovery, and Chinese/English layout at 390 px and 150% text. It renders
preview text as native option text and uses generated records only.
The [conversation-preview contract](../server/docs/security/MEMORY_CONVERSATION_PREVIEWS_V1.md)
documents the opt-in wire field and compatibility behavior.

The separate [navigation journey](CONVERSATION_NAVIGATION.md) checks restoration
from fresh listed IDs and history, empty composition, changed membership/targets,
memoir child revisions and order, missing threads and failed or delayed reads.
It uses a fake request adapter and keeps navigation hints out of browser storage.

On October 5, 2026, its focused run passed 17 checkpoints and its bilingual
screenshots were reviewed. The first combined run stopped at an earlier native
disclosure-marker assertion because the test sampled computed style before the
stylesheet rule and connected summary were ready. The test now waits for that
same-origin stylesheet rule and still requires `display: list-item`. The focused
journey and the combined four-suite profile passed after this test-only fix.
See [local Web acceptance](local-web-acceptance.json).

The current profile requires every listed file. If an imported source snapshot does not
contain them, it refuses with the missing suite names before starting Node.
This profile is separate from `api`, `android`, and `all`; `all` continues to
run only API and Android checks, so ordinary development does not require
Node, Playwright, or Chromium.

## Existing local tools

The upload history test tabs through a narrow page of receipts in both directions
with the story tray open. The resumable upload test uses a simulated
[Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
to cover denial, release, expiry and permission arriving after a pause. It never
asks the test computer to stay awake. Run that test with `--large --webkit`
to check the larger generated video in a locally installed Playwright WebKit.
Check real screen sleep and the Files picker separately on an iPhone.

After a lost create reply, Stop checks for the exact existing session without
sending file bytes. The browser sends `POST /upload-sessions` with only a
`find_existing_for_stop` field containing the original create metadata. The
server checks the signed-in account, current membership in the exact review
library, and every metadata field before returning an outstanding or cancelled
session. The browser then uses the existing cancellation request. Older servers
reject the lookup envelope. A missing match leaves the upload paused and its
recovery information available because the original request could still arrive.

The gallery requests `GET /uploads?updates_for=…&page=1&version=2` for
video status. A server rejecting that version with 400 gets one read using
the previous query. The original version returns only `approved` or `ready`.
Version 2 can also return `playback_stopped` for the signed-in uploader's
approved video when its signed terminal record still matches the current
source, receipt and library. A verified playable copy takes precedence.
Checking again reads the status. It neither enqueues a worker nor resets
the failure count. The browser records stopped and ready as separate events.

The separate owner view uses the ordinary approval inbox response header
`X-PhotoHouse-Playback-Review: stopped-v1` and requires `can_review`.
Opening the section requests `GET /admin/uploads?library=…&playback=stopped&page=1`.
Reviewers see the video number and upload time. A failed read leaves the
approval queue usable and displays a retry message. Run
`server/tests/security/test_video_upload_review_browser.cjs --owner-playback`
with Node and the browser fixtures for English and Chinese, a missing capability,
an empty final page, transient busy responses and unexpected fields.

The photo-stack journey uses generated media and an authorized temporary
library. It checks collapsed/expanded cards, current-view cover/separation,
complete viewer navigation, unsupported/malformed extension fallback, scope
changes and logout. It also renders the controls at phone/desktop widths and
150% text. See [the stack contract](SIMILAR_PHOTO_STACKS.md); generated render
checks do not establish family-photo grouping quality or release delivery.

Provide an existing Node.js executable, an already provisioned Playwright
module and a Chromium executable with H.264 support. Set `PH_BROWSER_EXECUTABLE`
if the bundled headless browser cannot decode H.264. The shared-story test uses
an isolated prepared copy of the generated half-second MP4. It checks an
unavailable clip, playback after the index is ready and an explicit
[return to a bookmarked frame after reload](STORY_READER_NAVIGATION.md).
It also exercises blocked storage, an expired marker, an alternate story
revision and a separate signed-in reader. System notifications are mocked.
Set both PHOTOHOUSE_TEST_FFMPEG and PHOTOHOUSE_TEST_FFPROBE to the absolute,
resolved paths of existing executables to exercise local playback creation
and registration. The fixture uses a prepared copy when both are absent.
These checks run independently of the Windows video worker.
The check wrapper does not run a
package manager, install dependencies, download a browser, invoke a provider,
or contact a production origin. It starts each CJS suite in its own Node
process. The suites use a pipe bridge to the API test process and intercept
browser requests against synthetic origins; they do not start an HTTP listener.

Use portable paths for the tools and a private directory for generated
screenshots and reports:

```sh
export PLAYWRIGHT_MODULE="<existing Playwright module name or path>"
export PH_BROWSER_PYTHON="<existing Python executable; defaults to sys.executable>"
export PH_BROWSER_EXECUTABLE="<existing Chromium executable>"
export PH_BROWSER_ARTIFACTS="<private directory for synthetic browser artifacts>"
python tools/check.py web
```

`PH_BROWSER_EXECUTABLE` may be omitted when the selected existing Playwright
installation already knows its browser executable. The suites also support
`PLAYWRIGHT_MODULE_PATH`; when both module variables are set, they must agree.
The wrapper passes `PH_BROWSER_EXECUTABLE` through unchanged and uses the current
Python `sys.executable` for the ASGI bridge unless `PH_BROWSER_PYTHON` is supplied.
When `PH_BROWSER_ARTIFACTS` is supplied, each suite writes to a child directory
named after its test file. This keeps common result filenames from overwriting
another suite's evidence. Without that setting, suites choose their own temporary
artifact directories.

Record the Node, Python, Playwright module, and Chromium versions alongside
local results when reproducing a failure. The profile honors existing module
and executable selections instead of pinning a global “latest” version, so
browser-rendering results may differ across already provisioned toolchains.
Artifacts contain generated synthetic test output only; keep them local and do
not publish them as household or family acceptance evidence.

Passing these suites qualifies their synthetic navigation and rendering paths
for that source/toolchain combination. It does not establish a live service,
provider, production browser, real account, family data, device, or household
acceptance.

For source-only deployment preparation, see [static UI overlays](WEB_DELIVERY.md).

The recorded local result and toolchain are in [Web acceptance](local-web-acceptance.json).

## Hosted generated checks

The separate `web-browser` source job uses Ubuntu 24.04, Node 22.17.0,
Python 3.12 and Playwright Core 1.55.0. Its private
[tooling manifest](../server/tests/security/browser-tooling/package.json) and
[npm lock](../server/tests/security/browser-tooling/package-lock.json) fix the
dependency version and registry integrity. CI runs `npm ci --ignore-scripts`
and provisions the matching Chromium headless shell and Linux dependencies
only on the ephemeral hosted runner. On the native Windows workstation,
`py -3.12 tools\windows_work.py dependencies web` prepares the locked Node
dependency with a reusable cache under the PhotoHouse work root. Pass the
installed Playwright Core module and existing Chromium to the Web check.
The seventeen-suite profile includes the existing upload/note-save and full
story-workspace regressions, plus the WAV encoder contract. Earlier fourteen-
suite local passes and these separate focused results remain separate evidence.
The first complete seventeen-suite hosted run passed at PR #15 head `cd982a9`
on October 10, alongside all four existing source jobs. Its generated captures
were not uploaded; local visual inspections retain their own artifact pins.

The subsequent assistant reading-position and memoir editor slice also passed
the complete seventeen-suite local profile with Node 22.17, Playwright Core
1.55 and cached headless shell 1187. Its retry and locale-refresh fixtures wait
for the replacement authorized DOM before editing; they no longer accept old
text or old receipt counts as completion. Earlier failed runs remain separate.
Served household files and real microphone/provider checks are still distinct.

The job has a 15-minute limit. Browser binaries and separate generated suite
captures remain under the runner's temporary directory; no artifact-upload
step publishes them. The ordinary API, Android and `all` profiles keep their
existing tool requirements. A hosted browser pass is generated UI evidence,
not a check of a deployed household site or an installed client.

The wrapper now uses the generated CPU environment for Node and its Python
bridges. It preserves explicit Playwright module/browser paths, existing Python
and Chromium selections, artifact locations and `NODE_PATH`. It excludes live
provider/database settings and Python/Node preload variables. This does not
alter the caller's shell environment.


## Editing the story and memoir panel

Edit [the readable source](../server/web-src/memory-community.js). The
[served script](../server/backend/app/ui/access/memory-community.js) is
generated. Keeping this single script compact leaves room in the static
overlay for the other ten assets. Use Bun 1.3.11 only when rebuilding or
comparing this file. From the repository root, run the following locally.

```sh
python tools/build_memory_community.py --write
python tools/build_memory_community.py --check
node server/tests/security/test_memory_community_ui.cjs
node server/tests/security/test_memory_narrative_recovery_browser.cjs --late-edit
```

Review both files together. The helper uses a temporary directory, disables
automatic dependency installation, and checks the exact bytes. It leaves
edits to the generated script intact on refusal. The application serves the
checked-in script directly. No compiler is needed on the server.

The browser test uses the synthetic browser setup above. It changes the draft
while a suggestion request is in flight. A retry must send the original words
with the original request ID. The newer edit remains available after a failed
job. Only an explicit new attempt submits it with a fresh ID.

## Upload preparation journey

The preparation journey binds generated processing evidence to the real synthetic
ASGI upload-history page. It checks collapsed details, task completion with
unverified availability, failed processing without resubmission, malformed/foreign
responses, unsupported servers and stale scope. It renders Chinese/English and
150% narrow layouts. No household endpoint, original file, model or worker is used.
See [the endpoint and acceptance guide](UPLOAD_PREPARATION.md).
