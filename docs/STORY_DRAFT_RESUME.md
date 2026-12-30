# Private story drafts: save and resume

This increment adds explicit **Save draft / Resume / Delete draft** for a new
story on Web and phone. It is device-local, not cross-device synchronization or
publication. It needs no server schema migration or model activation.

**Delivered October 15:** API/Web source `975968e` and phone v63
(`0.63-private-story-drafts`). See [the release record](../clients/android/docs/PHONE_V63_RELEASE_2026-10-15.md)
for artifact identity, native qualification and remaining family acceptance.

## Ownership and storage

- One bounded draft per configured origin, account and library; no other scope
  may list, decrypt, overwrite or resume it. At most twenty scope slots, each
  bounded to 128 KiB. Refuse excess capacity instead of evicting another draft.
- Saving is explicit. Store authored title/wording, ordered asset IDs, chapter
  structure, selected source IDs, original selection revision and guide mode.
  Never store tokens, recordings, pending dictation, thumbnails, source prose,
  generated suggestions or a server preview wholesale.
- Web uses IndexedDB with a non-extractable AES-GCM key, unique IV and exact
  origin/account/library authenticated data. Android uses AndroidKeyStore and
  an atomic encrypted file in no-backup storage. This protects stored bytes;
  it does not protect an unlocked device or a compromised application origin.
- Drafts remain until explicitly deleted or successfully published. Browser
  site-data clearing or app removal may also remove them. A failed read/decrypt
  must show an error, not claim that no draft exists or silently discard prose.
- Signing out or switching library removes in-memory prose and fences pending
  operations. Stored drafts remain isolated and require a fresh signed-in scope
  to resume. They do not grant access to withdrawn media or libraries.

## Explicit save and resume

Saving is unavailable during recording, transcript review, IME composition,
source refresh, uncertain publication or another operation. This first slice
does not persist edits to an already saved story. Replacing the existing slot
requires an explicit confirmation, unless continuing the same local draft.

Resume first rechecks current creation permission and requests a fresh outline
for **all** saved asset IDs. No old evidence prose, thumbnail or permission flag
is revived. Preserve authored words and grouping; retain only source IDs still
valid for the same chapter. Compare selection revisions and reset publication
review. Changed sources require renewed explicit review. Failure or scope change
leaves encrypted storage intact and does not reveal stale prose in another scope.
No recording, inference or publication starts automatically.

## Uncertain publication

For a durably saved draft, before sending Save story, atomically checkpoint its
exact frozen request and mutation ID. A persistence error stops dispatch. After
restart, resume presents explicit **Check/retry this save** using that same body
and ID, rebound to the current authorized session. It must never silently turn
an uncertain request into a fresh create. A successful response removes the
matching record; failures keep it. A changed/newer local record must not be
deleted by a late completion from an older operation.

This is an encrypted recovery journal for an explicitly saved local draft, not
automatic persistence of every editor or a separate source of story truth.

## Web recovery changes under review

An author can arrange 48 frames across 12 chapters. The same chapter text
used to occupy space twice during a save, once in the editable draft and
once in the request. A long story could fit the device draft and then fail
before reaching the library.

Web keeps the existing format for editable drafts and small requests. If a
pending request would take the record over 128 KiB, it stores the original
request once with a version 2 marker and an empty chapter slot. On resume,
the editor reconstructs the chapters from that exact request, validates the
full record, and rechecks access to every frame. The slot limit and scope
checks still apply. Older Web builds cannot resume a compact pending save.
Use the updated editor to resolve it before reverting to an older build.

If a first save cannot write its recovery record, nothing is sent. The
author can still edit or copy the wording. If another tab changed the
draft, copy any local edits first, return to Stories, choose **Check draft
again**, then resume and review the current version. If a previous request
may already have reached the library, retry it only after authorization
returns. Resume always waits for an explicit action to send it.

The local browser check uses generated media and a temporary database.
With the browser test environment from [Web development](WEB_DEVELOPMENT.md),
run the following from the repository root.

~~~sh
PH_LONG_STORY_RECOVERY=1 node server/tests/security/test_story_draft_resume_browser.cjs
PH_STORY_INTERRUPTION=conflict node server/tests/security/test_story_draft_resume_browser.cjs
PH_STORY_INTERRUPTION=source node server/tests/security/test_story_draft_resume_browser.cjs
PH_STORY_INTERRUPTION=session node server/tests/security/test_story_draft_resume_browser.cjs
~~~

## Acceptance and delivery

Qualify process/page recreation, exact wording/order, changed/revoked sources,
account/library separation, corrupt storage and quota failure, explicit deletion,
byte-identical uncertain retry, stale completion ownership, dictation/IME guards
and Chinese/English narrow/large-text controls. Tests use generated media and
fake speech. Source checks do not establish deployment, a signed APK, live model
quality or family/device acceptance.

### Focused local commands

Run the Web storage and full draft journey with the existing browser tools:

```sh
node server/tests/security/test_story_draft_store.cjs
PH_BROWSER_PYTHON="$PWD/.venv/bin/python" node server/tests/security/test_story_draft_resume_browser.cjs
python -m unittest tools.tests.test_android_emulator_test
```

Android JVM/store checks are in `StoryDraftRecordCodecTest` and
`StoryWorkspaceStoreTest`; Keystore/atomic storage checks are in
`KeystoreStoryDraftPersistenceTest`. Use the explicit QA emulator runner described
in [development](DEVELOPMENT.md#explicit-emulator-instrumentation), never a broad
connected task when a real family phone is attached.

### Qualification checkpoint

The October 15 local source checkpoint includes search PR #19 (`75125a9`).
These checks establish source and generated-fixture behavior, not a release:

- Full API profile: 1,607 tests and 1,074 subchecks pass, including package and
  closed-route checks; its generated demo loads no production data or models.
- Real IndexedDB storage: seven groups pass, including isolation, authenticated
  encryption, corruption, quota and compare-and-swap ownership.
- Web draft journeys: seven groups pass, including page recreation, changed
  access/evidence, exact uncertain-save retry, deletion and Chinese/English
  narrow layouts at 150% text. The existing guide (six checkpoints) and editor
  (thirty checkpoints) also pass. These counts are separate, overlapping suites.
- Nine explicit QA-emulator instrumentation cases pass: six Keystore/storage
  cases, the visible save action, and recreated Chinese/English editors at 150%
  text. Both restored-editor renders were inspected. Generated origins, accounts
  and prose are used throughout.
- Android full core suite passed earlier in this increment (999 tests). Focused
  store/codec checks then passed for fresh permissions and stale deletion; the
  final 33-test editor suite and QA APK build pass after fixing immediate local
  saving of reviewed dictation. QA lint passed before that final core fix.
- The emulator runner's six unit tests pass. It requires an explicit emulator
  serial, verifies the QA app/test IDs and emulator identity before writes, and
  fails on crashes or zero executed tests. No Gradle connected-task discovery
  is needed.

The later v63 delivery completed native Windows qualification, the guarded
API/Web switch, signed phone publication and Windows trusted HTTPS full APK
readback. Installed v63 and family acceptance remain open. AI story proposals,
adjustable grouping and long oral-history delivery keep their separate roadmap
and activation gates.
