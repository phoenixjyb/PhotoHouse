# Current project status

## December 24 source update

**Merged into main.** [PR #166](https://github.com/phoenixjyb/PhotoHouse/pull/166)
keeps Jude’s bilingual Search context across reopens.
[PR #167](https://github.com/phoenixjyb/PhotoHouse/pull/167) adds contributor
invitations and resumable uploads. [PR #168](https://github.com/phoenixjyb/PhotoHouse/pull/168)
adds HEIC stills and multi-file selection. [PR #169](https://github.com/phoenixjyb/PhotoHouse/pull/169)
adds private invitation links and guides relatives through joining.

**Local tests.** A contributor uploaded a generated HEIC photo and MP4 to one
library and added a Family note. The owner reviewed the files. The contributor
saved a story using both and reopened it in the selected order. A second
account could read it without gaining edit access. A separate test selected
48 photos across five upload pages and checked all six pages in the editor.
The contributor could undo a page of picks and keep earlier choices. See the
[bilingual contributor guide](FAMILY_CONTRIBUTIONS.md).

Edge and WebKit on macOS played a prepared test clip from a shared story
and returned to the same frame. The fixture supplied the prepared file.
Chromium and WebKit each completed a generated 129 MiB transfer after
interruption, with one receipt. The 16 GiB boundary used a virtual file.
Screen-on requests used a simulated device, including refusal and release.

**Still to verify.** The Windows server was offline during this work. The next
trial needs a signed-in iPhone, a real interruption and resume, the optional
screen control where available, and playback after owner approval and Windows
video preparation. The dated Windows records below cover earlier builds.

## December 13 review

**Windows.** The last verified API and Web release was
[`dd5d2b24`](https://github.com/phoenixjyb/PhotoHouse/pull/160) on December 12.
It includes PR #159’s Chinese and English search refinements and PR #160’s
mobile reader controls and Jude reply positioning. The served UI, styles and
roadmap data matched the release. A signed-out session was refused. A scheduled
grouping refresh completed and Family intake ran with no new items. These are
observations from that release.

**Local development.** The [Jude guide](JUDE_ASSISTANT.md) shows how to
change a date or media filter, page by voice or text and recover an unsent
question. A generated browser exercise saved and reopened 48 ordered items
across 12 chapters. The current source verifier checks 2,050 files. The
earlier ledger issue described in the November record has been resolved.

**Local performance comparison.** We compared the December 12 source with
`9f813707` using generated data, a 390-pixel Edge viewport and an added 90 ms
per request. Across nine paired sessions the median time from sign-in to
the first decoded image fell from 1,166 ms to 814 ms. Jude showed its first
photo 797 ms after submission, down from 1,057 ms. The first image
on the next page took 613 ms, down from 859 ms. With no added delay, the
new conversation control took 98 ms longer to become usable after opening
Jude in this same viewport. The first Jude image still appeared sooner.

**Next checks.** Measure cold and warm loads in signed-in Windows Edge.
Use a real microphone to change a filter and open a later result. Verify the
Chapter 12 chooser with a family account and test the Android reader on an
installed device. Two isolated Windows WeMM trials used generated examples.
Household relevance and index coverage remain open. Production Search kept
its existing models. GitHub Actions remains paused.

The records below describe their respective dates.

## November 28 source and Windows delivery

| Layer | Recorded revision |
| --- | --- |
| GitHub main at review | `c8e4e43`, with Windows dependency setup and refusal diagnostics |
| Windows protected API | `87018dd` |
| Windows Web overlay | `505d052`, including Jude’s paged thumbnail and voice controls |
| Installed bilingual roadmap | `6cc6846` in the last serving record |

Family automatic importing now checks every three minutes. The scheduled
verification passed without rate limiting, and its separate replay check kept
one entry for the test photo. A new one-minute CPU task produced both prepared
JPEGs for a newly imported test photo on its natural schedule. The latest
thumbnail deployment preserved the grouping and intake task definitions.

The Windows Jude Rust text scorer passed 25 generated-data parity tests. Full
requests had mixed latency and Jude stays on Python. In an isolated Windows
six-photo gallery, prepared thumbnails reduced the median first-thumbnail
request from about 774 ms to 23 ms. Signed-in Edge page loading and household
microphone behavior still need device measurements.

The Web release also includes album editing, ordered Search-to-story handoff
and up to 48 sources across 12 chapters. A household Chapter 12 chooser check,
local story quality review and installed phone/TV acceptance remain open.
See the [updated bilingual roadmap](product-roadmap/index.html) and [audit
reconciliation](AUDIT_RECONCILIATION_2026-11-24.md). GitHub Actions stays paused.
The main branch source ledger needs reconciliation for earlier application and
client changes before a full source-integrity check can pass.

## November 25 merged source

The recent-group viewer, prepared-video startup and the Web assistant's **Any
date** control are on main at `79bcc94`. The exact candidate passed 3,885 API
tests and 4,594 subtests with six skips, plus all 47 Web suites. The generated
video comparison used fixed delays, with the median first frame going from 326
ms to 177 ms. [PR #133](https://github.com/phoenixjyb/PhotoHouse/pull/133)

The next source update adds an unsaved story draft from one or two saved
groups and verifies their selected order in Chromium. Native Windows Android
checks select a reusable cache on a fixed data volume. Storage placement is
covered by local tests, with a native Windows run pending.
[Storage policy](STORAGE_POLICY.md)

[PR #130](https://github.com/phoenixjyb/PhotoHouse/pull/130) added explicit
same-day photo and video choices and memory-group splitting, Android consent
before metered or unknown-network retries, and coverage-aware Search negatives.
Its backend passed 3,853 API tests and 4,582 subtests with six skips. All 47 Web
suites passed on the final source. The Android upload checks passed 21 focused
JVM tests and five API 36 emulator tests. This is a merged source milestone.
The Windows installation below records the delivered runtime and Web assets.

## November 25 fullscreen and local integration

Windows serves the fullscreen Web viewer from `85eb866` with the existing
`c7a28ef` API. Photos fill the available screen with touch-friendly Previous,
Next and Exit controls, pinch zoom and panning. Prepared videos can fullscreen
in the browser's player. HTTPS shell and asset checks passed, including a
direct LAN request from a Mac using the trusted hostname. Physical phone and
tablet checks remain open. [Fullscreen PR](https://github.com/phoenixjyb/PhotoHouse/pull/118)

The merged Search integration includes bilingual date and media follow-ups,
generated semantic hard-filter evaluation, stable thumbnail placeholders, and
saved-story reopening checks. The local API profile passed 3,771 tests and
4,544 subtests, with six skips. GitHub Actions remains cost-paused.
[Audit PR](https://github.com/phoenixjyb/PhotoHouse/pull/119)

Family navigation, Android cancel/retry, short-video preview processing and
account-specific relationship perspectives are also merged. The local API
profile at the reviewed head passed 3,776 tests and 4,553 subtests, with six
skips. The generated recovery demo and Android phone debug build passed.
[Family reliability PR](https://github.com/phoenixjyb/PhotoHouse/pull/120)

The source integration also includes ordered saved-group-to-story creation,
reviewed video moments and same-page Jude selection recovery. PR #122 adds
stable filmstrip thumbnails, phone-bound registration links and stronger Search
scorecard checks. [Story PR](https://github.com/phoenixjyb/PhotoHouse/pull/121) ·
[Family and relevance PR](https://github.com/phoenixjyb/PhotoHouse/pull/122)

The next reviewed source, `213ba28`, adds a default-off Web recorder,
encrypted Android upload-folder review, clearer pending video preparation
and faster structured Search on generated data. The exact candidate passed
3,824 API tests and 4,566 subtests with six skips, 68 Chromium gallery
checks and 14 Android 36 emulator tests. The debug build used no production
origin. [Recording, mobile and Search PR](https://github.com/phoenixjyb/PhotoHouse/pull/123)

The recorder can also reopen completed sessions and play individual sections
on explicit author request. The new optional local transcription preview
requires separate processing consent and keeps the draft unsaved. Generated
Web and API checks use synthetic audio and a simulated speech provider.
Windows feature activation, signed client delivery and household acceptance
are tracked in the [audit reconciliation](AUDIT_RECONCILIATION_2026-11-24.md).

## November 24 current delivery

PR #115 merged as `c7a28ef`, including Rust PR #114. The bilingual roadmap is
live and owner-confirmed. Windows also serves the four reviewed application-file
fixes: exact-place follow-up, month correction retaining the active year,
preservation of authored text under empty suggestions, and explicit Jude reopen
after transient capability failures. Existing base runtime, Rust binaries,
model/provider settings and Family importing are retained.

The corrected deployment passed the actual bounded preflight, four synthetic
Search assertions, 16 trusted HTTPS checks and nine roadmap checks. The natural
SYSTEM grouping run drained its native Job and closed handles, returning
`REFRESH_DEFERRED`, zero updates. This is continuity evidence, not a full sweep.
Cleanup, source/ownership audits and 180 seconds offline completed before the
operation was explicitly released. The earlier timeout and verified rollback
remain preserved. See [the delivery record](RELEASE_2026-11-24_FUNCTIONAL_FIXES.md).

## Historical October 29–30 snapshot


Maintained **2026-10-30** against merged source `e808e30` and the accepted
October 29 and October 30 Windows delivery records. The later deployed `daa7e14`
increment is not yet merged into main. This update reads retained operation
results; it performs no additional server probe. Earlier snapshots retain their original scope.

| Area | Last verified delivery | Still open |
| --- | --- | --- |
| Main/API/Web | PR #111 merged; new Jude UI served on Windows; four served UI hashes matched the release | Portable repeatable installation remains separate from this household rollout |
| Search | English/Chinese protected HTTPS samples returned 20 authorized cards each; clarification, privacy and recovery contracts retained | Broader family relevance and semantic/vector coverage; physical client use |
| Library photo stacks | F2 `f2a8c5d1e640`, two group pages, first SYSTEM refresh and two subsequent successful refreshes on the 15-minute cadence | Family grouping quality and installed phone/TV integration; not activity/shared-memory grouping |
| Jude agent | `agent_media_search_v1` real model/tool search returned 20 cards; owned request GET recovery and anonymous denial passed | Broader task profiles and full conversational/device journeys |
| Voice and UI | New Web conversation layout; actual local TTS → ASR → receipt → Search → reply WAV passed in 28.688 s (ASR 10.297 s) | Physical browser microphone/speaker confirmation explicitly deferred by user |
| Selected-source story | Valid authorized-source, nonempty, unsaved `needs_review` draft passed on Windows | Subjective prose quality deferred; family review and explicit adoption/save remain required |
| Android/TV | Existing published artifacts retained; PR #111/this UI rollout did not publish a replacement | Installed versions, microphones, playback and family acceptance require their own evidence |
| Caption/media processing | Existing caption tasks/configuration were preserved during the rollout | No claim that the entire caption backlog or historical media failures are resolved |
| CI | GitHub Actions cost-paused; source tests run locally | Resume GitHub CI only on explicit instruction; do not assume GitLab routing exists |

See [October 29 delivery](RELEASE_2026-10-29.md) for exact source and acceptance
scope, [Features](FEATURES.md) for contracts and [Roadmap](ROADMAP.md) for next work.
Public examples remain opt-in/default-off; one enabled installation does not
change repository defaults or grant activation to another host.

The October 29 work window closed at 22:00 Asia/Shanghai. All admitted
experimental scopes were explicitly released, cleanup was clear, production
services were intentionally retained, and the follow-up heartbeat was deleted.
Physical microphone/speaker acceptance is **pending**, not failed.

## October 30 delivery and remaining increments

The compact UI and bounded conversational context are deployed on Windows from
`daa7e14`. The root transport timed out after launch; one bounded metadata
recovery read verified the saved successful native result. The original timeout
is retained, and both operation scopes were explicitly released.

| Increment | Observed outcome | Remaining work |
| --- | --- | --- |
| Compact chat and context | Served UI hashes match; two protected model/tool turns, history, same-request recovery and anonymous denial passed | Physical microphone/speaker and family interaction remain pending |
| Chinese dates and follow-ups | HTTPS “找去年九月份的照片 → 只看视频” preserved September 2025 and changed only media type; returned authorized cards | Three-turn voice acceptance failed. A local fix makes a bare month refinement retain an unambiguous prior year; it is not deployed yet |
| Grouping continuity | New source-bound 15-minute SYSTEM refresh completed its first `REFRESH_READY` sweep | This does not establish every subsequent refresh or family grouping quality |
| Existing AI draft | Actual authorized-source, nonempty, unsaved `needs_review` draft passed in 57.172 seconds | This is the existing selected-source flow, not saved-story automatic refinement |
| Saved-story refinement | Local source adds optional revision-bound background proposals, preserving original text/audio | Not deployed; the requested household story has not been refined by this path |
| Natural bilingual speech | Candidate failed during dependency acquisition before activation | Underlying dependency error is unknown; existing speech service remains selected |

The actual voice failure returned HTTP 200 before a strict search-filter
predicate refused acceptance. Its failing turn/transcript was not retained;
the local year-inheritance reproduction is a concrete bug, not definitive
attribution of the live failure. No physical voice outcome is claimed.

See [Jude](JUDE_ASSISTANT.md#october-30-conversation-and-refinement) for the
user flow and [Architecture](ARCHITECTURE.md#conversation-and-refinement)
for context and original/proposal separation.

## Validation scope

The tested source tree later merged unchanged into `e808e30` passed **3,590 API
tests and 4,321 subtests**, with one local skip because the `llama_cpp` grammar
backend was unavailable. The generated no-listener demo, voice/workspace browser
fixtures, mobile 390px/150% layouts and source-provenance checks passed.
These checks do not replace the separate Windows or physical-device results.

## Historical source and delivery records

The following entries are historical. Their “current”, “OFF” and “pending” labels
apply to the dated revisions they describe, not the latest deployment above.

<details>
<summary>Earlier source qualifications and deployment snapshots</summary>


**October 25 functional-completion priority (local source / semantic OFF):**
current work follows the [functional acceptance matrix](SEARCH_FUNCTIONAL_ACCEPTANCE.md):
correct retrieval, privacy, clarification, recovery, API/Web integration and
reviewable delivery. Latency is diagnostic for this work. Earlier frozen
2-second qualification contracts and their failures remain unchanged; they are
not a circular prerequisite for completing these functional journeys.

The reviewed refusal-reopen source change restores a confirmed unsupported scene request's
private wording and reword guidance when a thread is reopened. Its negotiated
metadata read uses existing private storage, hides older cards and requires an
explicit fresh scope review before a corrected search. It adds no model call,
sharing permission, database migration or browser persistence. Targeted source,
API, controller and browser evidence belongs to the final reviewed head; this
entry does not claim deployment or activation.

The new [protected scene-page source increment](SCENE_RESULT_PAGING.md) adds
Next/Previous and fresh Return in the private Web conversation. It derives the
query and reviewed conditions from the latest completed server record, checks
current source/access/runtime/revision and full-rank continuity, and keeps page
cards out of conversation/voice scope. Generated checks passed 12 API tests /
14 subtests, 32 controller tests and 12 browser checkpoints over 46 eligible and
65 omitted synthetic images, including English/Chinese at 390px and 150% text.
Serving remains OFF; current-head hosted checks and delivery are separate.

Predecessor `7bdca5a` passed both hosted Windows CPU, API, Android and private-reader
jobs, plus Android fixture and security checks. One Web job passed; another
failed when Chromium exited with SIGSEGV while launching the intent fixture,
after all nine scene checkpoints passed. The failed job is retained without a
manual rerun or inferred application assertion failure. Those results do not
validate the later page source.

The later isolated Windows component on `7910852` completed two full audits,
15 protection cases and nine English/Chinese/mixed HTTPS samples. Recovered
measurement copies and the native completion component were reaccepted. Raw
warm timings were **4.718 s median / 5.094 s maximum**, with all nine above the
historical 2 s target. Full qualification remains failed: historical local
family scans were partial, and later readback hit the staged source archive's
file-size guard after the Windows query ran; no successful readback/offline
pair was returned. An explicit supplemental release covers current known owned
scopes only. It neither repairs historical receipts nor establishes Windows
inventory, global host freedom, relevance, serving or family/device acceptance.
The earlier entries below retain their dated evidence scope.

**October 25 exclusion phrase repair (source only / OFF):** policy 3 requests
clarification for additional explicit English/Chinese/mixed prohibition,
exception and omission phrases before vectors or model calls. Eight generated
endpoint misses were reproduced; 132 focused tests / 423 subtests passed after
the repair. Supported quoted literal text and positive lexical controls remain
usable. This is later source than the full API and native results below, and
is no ASR/dialect or model-negation qualification. See the
[admission repair](SEMANTIC_EXCLUSION_QUALIFICATION.md#october-25-admission-phrase-repair-policy-3-source-only).

**October 25 earlier semantic checkpoint (R94 / OFF / undeployed):**
application source `4254107` ran against the isolated synthetic-account fixture
with the reviewed frozen catalog and prepared family vectors: 23,761 catalog
entries, 23,696 vectors and 65 qualification-only omissions. Both full audits
and all 15 protection cases ran. Nine warm English/Chinese/mixed HTTPS samples
measured **5.250 s median / 5.703 s maximum**; cold latency was **12.953 s**.
Every warm sample exceeded the unchanged 2 s target. These are native/provider/
loopback-network measurements, not production, phone/WAN or family relevance
acceptance. R92 previously measured 6.469 / 7.203 s; separate shared-host runs
do not establish a causal saving from the intervening changes.

The native Job closed, but the required offline-collection pair was not completed.
Whole qualification therefore remains failed, and the second observation was not
run. A separately reviewed one-shot observer and exact native-handle cleanup
stopped only the identified reader, preserved its parent, and verified its empty
owned scope. After 192.824 s offline and a fresh local audit, the coordinator
explicitly released that limited scope. Original failures and the incomplete pair
remain; cleanup does not qualify the feature or establish that the whole shared
host is free. No replay or activation occurred.

**Current local source validation:** the exact image-only facts and immutable
SQL-cohort grammar optimizations retain all fresh SQL, authorization, source,
policy and file checks. Source `ab89fbd` passed **3,447 API tests / 4,138 subtests**
and the generated demo. Its 295 runtime payloads are byte-identical to R94's
`4254107` archive. The later `605ff8d` qualification-only
[result observer](SEMANTIC_RESULT_OBSERVATION.md) passed 66 focused checks and
then **3,475 API tests / 4,138 subtests** plus the generated demo on a clean,
unchanged checkout. It captures bounded private rankings for future bilingual
comparisons. It has no actual-family relevance result and does not change the default measurement
report or enable serving. The
[readiness checkpoint](SEMANTIC_SEARCH_READINESS_2026-10-24.md) records current
performance, coverage, omission-policy and release gates. Earlier entries below
retain their historical source and acceptance scope.

**October 25 generated full-request profile (R127 / source only / OFF):** local
source `001a039` compared the same native read-only SQLite factory with the
request-local snapshot flag off/on, using a generated 23,696-eligible-row,
768D WAL fixture, 65 qualification-only omissions and fixed 418 ms
`MockTransport`.
Nine warm English/Chinese/mixed pairs averaged **2.369 s baseline / 2.133 s
candidate** (9.99% lower); medians were 2.348 / 2.025 s. Eight of nine pairs
were faster, but the candidate maximum was **2.757 s** and only **2/9** samples
met the 2 s target. All 13 cold/warm/page-two pairs matched complete API JSON,
full ranked IDs and score bits, and charged rows/bytes. The candidate performed
nine physical source reads plus nine final-pass replays per request, versus 18
physical reads in baseline. At that checkpoint the latest actual Windows result was R94 at
**5.250 s median / 5.703 s max**, with all nine warm samples above target and
whole qualification false; R127 does not update that result. The local source
candidate is unmerged and undeployed. No native-performance, family relevance,
language-quality or activation claim follows from this generated profile. The
record confirms configured resource limits but does not serialize exact peak
RSS or separate setup/profile durations.
See the [profile detail](SEMANTIC_REQUEST_SNAPSHOT.md#generated-full-request-profile-r127).

**October 23 bounded metadata reader (R69, source only):** the read-only index
inspector now parses and canonical-checks one bounded descriptor read, then
retains a second complete digest/identity verification. Metadata is bound to its
manifest SHA; private-file checks, link/reparse/identity guards, writer/resume
behavior, source checks, vector validation and both full audits remain. All
**41 focused tests** passed, and independent code review found no blocking
regression. Exact code `c534805` passed **3,405 API tests / 4,037 subtests** and
the generated demo with a clean, unchanged checkout. This change was **not**
in the R68 Windows run below; it has no native timing or
activation acceptance. Semantic search stays **OFF**.

**October 23 complete semantic qualification (R68, isolated / undeployed):**
exact source `13a94dd` completed its bounded Windows CPU run in **1,582.750 s**.
Both independent full audits and all **15 protection checks** passed against
23,761 catalog entries, 23,696 vectors and the same 65 omissions approved for
qualification only. Nine English/Chinese/mixed loopback HTTPS/TCP samples measured
**8.000 s median / 8.438 s maximum**; cold latency was **15.594 s**. The 2-second
backend target remains unmet; semantic search stays **OFF**.

Independent readback verified all 12 staged inputs, exact source/model/index
bindings, measurement/sample profiles, Job limits and 322 closed diagnostic
checkpoints. No owned test Python process or test listener remained. The fresh
postflight baseline preserved the live API, stores, tasks, catalog, models/index,
permissions and semantic-off policy. All 83 preservation pins, 12 report trees
and 200 current furniture-report assets passed before/after checks, including
trusted HTTPS. These checks do not establish continuous uptime or phone/WAN use.
After 185.668 seconds without host access, independent local closure review
passed and the Windows window was explicitly released before expiry. No queued
dispatch or owned local SSH/SFTP process remained.

R66 did not complete staging its archive and started no model/native test. R67
staged all 12 inputs but correctly refused a native start after its time reserve
expired. Both stages were preserved and explicitly released after closure. R68
reused only the verified identical source archive through a fresh, no-overwrite
private copy; all remaining inputs, admission, both audits and native checks were fresh.
The compressed archive is 1,412,632 bytes, 73.21% smaller than the earlier
5,272,648-byte package; its 295 source payloads and manifest are identical.
See [the complete native record](SEMANTIC_PARTIAL_CATALOG_QUALIFICATION.md#latest-complete-native-result-october-23-2026).

**October 23 audit optimization (R65, source only / unmerged):** the full-index
inspector now validates complete checkpoint coverage and its exact agreement with
the manifest before one artifact-verification pass. Resume/index construction,
the protected JSON reader, vector checkpoint/hash/identity checks, canonical
components, source checks and both independent qualification audits remain.

The focused index/vector/checkpoint suites passed **54 tests / 4 subtests**.
A generated 515-image Mac comparison returned identical manifests, artifacts and
identities: vector read/decode calls fell from 1,030 to 515, JSON loads from 1,098
to 583 and checkpoint inspections from 2,128 to 1,098 per audit. Three alternating
pairs measured a median 1,453.685 ms before / 827.143 ms after. These are local
model-free audit measurements, not native query latency or qualification.
Exact code commit `13a94dd` passed **3,389 API tests / 4,037 subtests** and the
generated demo with a clean, unchanged checkout. The matching runtime archive
contains 295 verified source files. The later R68 run above completed native qualification of this exact code;
semantic search stays **OFF**. No production deployment or
activation is included.

R65 started no model run and staged no candidate. Read-only admission initially
refused a scheduled task state transition; a later host admission passed after
natural task completion. The local final gate then refused an incorrect
comparison between two different catalog digest contracts. That checker was
repaired and the refused seal/evidence retained. The later R68 result above
supersedes R65's incomplete acquisition and qualification. The last metadata read
at that time preserved the current 200-file report and all 12 retained report
trees; a later trusted-TLS check still verified all 200 public report files.
These dated observations do not prove current Windows
state or new native latency.
See [the audit optimization contract](SEMANTIC_REQUEST_LATENCY.md#r65-audit-artifact-pass).


**October 22 durable semantic diagnostics (R64, unmerged / undeployed):**
source `8fbffd8` adds opt-in setup profiling and durable private phase checkpoints.
The exact source passed **3,375 API tests / 4,037 subtests** plus the generated
demo; both hosted Source checks and Android UI qualification passed. PR
[#111](https://github.com/phoenixjyb/PhotoHouse/pull/111) remains draft.

One isolated Windows attempt reached the unchanged **1,800-second child limit**
during its final full audit. Independent readback validated **365 checkpoints**
and all 295 extracted source files. The model-load marker recorded 56.172 s;
the initial audit completed in 1,238.686 s, bulk-vector construction in 19.171 s,
and the canary phase in 193.860 s. These are setup/phase costs, not per-query
latencies. Twelve phases completed, but the journal was unclosed and no completed
measurement/report survived. This does **not** qualify the source, establish new
latency or prove the full protected result. No automatic retry occurred.

Postflight preserved the live API, 73 file pins, four stores, model/index/catalog
and ACL evidence, and the semantic-off policy. A separate authorized report
publisher replaced the site task/process pair during the attempt, adding a home
page and navigation; the original unchanged-baseline gate correctly refused.
Separate verification preserved the newer 148-file site, all retained releases
and trusted HTTPS. The original preflight was not restamped or restored.
Candidate-owned process counts were zero; recorded test ports were lost on the
hard stop, so direct per-port closure was not established.

Semantic search remains **OFF**. Next: reduce repeated immutable-artifact
verification within each full audit while retaining both independent audits,
then repeat the bounded protected qualification. Keep setup profiling, interactive
latency, relevance/coverage policy and device/WAN acceptance separate.
See [durable diagnostic contract and result](SEMANTIC_REQUEST_LATENCY.md#r64-durable-qualification-diagnostics).

**October 22 semantic latency increment (R63, unmerged / undeployed):** source
`95b7f7f` reuses only a pure proof for exact freshly copied typed metadata; full
file hashing and fresh source/policy/authorization checks remain intact. Focused
suites passed 69 tests / 53 subtests, and the full API recheck passed **3,346 tests /
4,037 subtests** plus the generated demo. Separate Mac warm-snapshot measurements
were 49.16 ms before / 21.86 ms after with identical exact ranking; these do not
establish native request latency.

The single frozen Windows attempt hit its fixed **1,800-second child timeout**.
No completed measurement or full protection result was produced, and no model
retry occurred. The latest successful native timing remains `e85c6e4`: 7.860 s
warm median / 8.328 s maximum / 14.843 s cold. Independent after-checks preserved
106 tasks, 28 runtime identities, 55 file pins, 293 live API files, model/index/
catalog/ACL state, phone v75 / TV v30 and all 125 trusted-TLS site assets. Owned
candidate processes were zero; Windows was explicitly released after 272 seconds
of offline cleanup. No production change or activation occurred.
Semantic stays **OFF**. Next: preserve aggregate progress on timeout, profile
full-index audit/setup cost, then repeat bounded qualification. Relevance,
coverage-policy/lifecycle and device/WAN acceptance remain separate gates.
See [latency contract and evidence](SEMANTIC_REQUEST_LATENCY.md).

**October 22 combined-source release:** PR [#108](https://github.com/phoenixjyb/PhotoHouse/pull/108)
merged as `a6dfe31f7df1149170a01fc5a171867b2aea0584`; the merge tree is identical to reviewed
source `c5dd85018a36e9f574acabcd9ecaf47db609e051`. Hosted functional API, browser, Windows CPU,
Windows private-reader and Android checks passed in run `39705626876`; the independent Android
fixture UI run `39705626811` passed. Exact-source local API passed 3,339 tests / 4,018 subtests
plus the generated demo; the 1,718-file source package and 635 overlays were verified, and three
generated browser journeys passed.

Native release R3 deployed the exact merged source and passed independent postflight at
**2026-10-22 11:48:33 Asia/Shanghai / 03:48:33 UTC** (observed epoch `1792640913.1490157`). The listener served the
pinned source; 293 API source files were verified and non-action settings were preserved. All nine
runtime states were restored, 80 other tracked task definitions stayed unchanged, and four stopped-writer
backups plus four disk-restore rehearsals passed (955,863,040 backup bytes total). No database was restored
to production and no schema migration occurred. R1 refused before maintenance/task changes; R2 staged
19 immutable files and retired before execution. The independent postflight passed 11 protected-name and
relationship checks plus three named parent plans; viewer kinship stayed excluded. Anonymous auth/upload
and unauthenticated session/assistant requests returned 401, while trusted-TLS WebUI, script and phone/TV
feed reads returned 200. The final public 125 after-check also returned 200 over trusted TLS, matched the
before-check asset hashes and privacy headers, and created no accounts. The independently managed
furniture static service's task XML, configuration, module and manifest were preserved. No auth session
was created. Phone v75 / `0.75-gallery-search` was published
independently as a release package/feed under PR #104 (`29f5d5d`); physical installation and family-device
experience remain unaccepted. TV v30 is unchanged, and PR #108 published no Android package.

Semantic search and local selected-story AI remain **OFF**. There is no F2 migration, index,
identity or kinship expansion, or model change. A0 schema `a0c9d2e4f817` is unchanged. Default-off
source and synthetic qualification do not prove runtime activation. The historical GitGuardian
incident `38823392` concerns a synthetic URL test fixture retained in historical commits; it
remains open because a human explicitly deferred disposition. No dismissal or security-setting
change was made.

The latest native semantic qualification remains the frozen `e85c6e4` result: 23,761 catalog
entries (23,696 vectors and 65 qualification-only omissions), 15 protection checks and both
audits passed. Median latency was 7.860 seconds, maximum 8.328 seconds, and cold latency 14.843
seconds; the 2-second backend target remains unmet. R61/R62 source cache changes have not been
native-performance-qualified. This qualification does not enable semantic search or establish
family relevance/device acceptance. See [October 22 release record](SEARCH_RELEASE_2026-10-22.md).

The dated entries below are historical milestones tied to their named source snapshots. Their
older “unmerged,” “pending merge,” and “pending deployment” statements describe those snapshots
and do not override the current PR #108 merge status above.

**October 22 bulk-cache correctness follow-up:** R62 fixes retained-reference
aliasing in the bulk store's metadata key. It now copies all 16 validated artifact
fields into immutable primitive tuples before cache comparison. Grammar-valid
changes to retained artifact objects refuse on warm and cold stores; restoring
metadata permits matrix reuse only after a fresh secure file read. Ranking
arithmetic, full file/header checks and authorization remain unchanged. The
focused bulk-vector suite passed 18 tests; independent related checks passed 33.
The full API profile passed **3,000 tests / 3,732 subtests** plus the generated
demo, with unchanged source during the receipt. This correction is source-only and
was not in the native `e85c6e4` package; its native behavior/performance still
needs qualification. All 11 hosted functional checks for the preceding R61
`7ae5d21` passed; GitGuardian's historical fixture finding remains unadjudicated.
Semantic stays **OFF**, with no merge, deployment or activation.

**October 22 latest native search qualification:** frozen source `e85c6e4`
passed all **15 protection checks** across 23,761 catalog entries (23,696 vectors
and 65 omissions approved for qualification only). Nine English/Chinese/mixed
loopback HTTPS/TCP samples measured **7.860 seconds median / 8.328 seconds maximum**;
cold latency was **14.843 seconds**. The earlier same-catalog baseline was
14.516 / 17.281 / 24.984 seconds. Both complete audits passed. Independent readback
verified input/result pins and zero test processes/listeners; live API/gateway/
site/task/feed pins and the catalog stayed unchanged. Furniture-report assets
passed 69/69 before and after. The Windows lane was explicitly released.
**Semantic remains OFF**, and the 2-second backend target remains unmet. This
is qualification evidence, not production deployment or family relevance/device
acceptance. See [native evidence](SEMANTIC_PARTIAL_CATALOG_QUALIFICATION.md) and
[remaining measured latency costs](SEMANTIC_REQUEST_LATENCY.md).

**October 22 next source increment:** R61 reuses immutable parsed primitive
metadata only within one request after exact typed current-row, library and
identity comparison; artifact instances are reconstructed afresh. SQL, policy,
source/file integrity and final authorization checks remain current. Full API
passed **2,999 tests / 3,727 subtests** plus the generated demo; independent focused
review passed 55 tests. This later increment was not in the native `e85c6e4`
package and still needs native qualification. The search branch remains unmerged
and undeployed; PR #107 remains a draft with its historical GitGuardian finding
unadjudicated. No security bypass or production activation occurred.

The dated entries below are historical source and qualification milestones;
performance-pending statements for older source are superseded by the latest
native result above.

**October 22 first-page and provider-readiness development:** new unbound semantic
first pages derive their binding inside the authorized ranking read, reducing
three complete source reads to two. A final fresh source/policy check and exact
owner authorization remain mandatory; unsupported queries compare against the
captured pre-provider binding. Ordinary discovery still requires a binding.
A separate [provider-only readiness check](SEMANTIC_PROVIDER_READINESS.md) verifies
an externally pinned private configuration and one synthetic local encode without
changing provider protocols/model recipes, opening a database or activating search.
The loader checks the actual configuration document before credential reads.
Source `265034e` passed **2,989 tests / 3,717 subtests** plus the generated demo
with an unchanged source receipt. All ten archive checks and the nine-checkpoint
coverage browser journey passed. Native optimized performance qualification is pending.
Semantic stays **OFF**, with no native speedup or production-deployment claim.

**October 22 integrated request-performance source qualification:** source
`e37c97c` integrates main `fe47cec` and preserves its grouping tooling and explicit
schema-target packaging. It removes duplicate artifact validation, reuses a
validated cohort only within the same fresh source read, bounds the pure canonical
model-identity cache, and batches exact source-byte accounting within a bounded
serialization. The fixed-source API receipt passed **2,969 tests / 3,717 subtests**
plus the generated demo; all ten archive checks passed. The semantic coverage
browser journey passed nine checkpoints, and the integrated photo-stack browser
journey passed with no page errors or outside-origin requests. Enlarged bilingual
phone disclosures were inspected. These are generated-data source checks, not
native speedup, family relevance or device acceptance. The
[latency follow-up](SEMANTIC_REQUEST_LATENCY.md) records the invariants and tests.
Native measurement of these optimizations remains pending. Semantic stays **OFF**;
no production deployment or activation occurred.

**October 22 full-catalog native qualification:** source `a46d9f5` passed the
full API profile (**2,916 tests / 3,703 subtests** plus the generated demo) and
seven archive checks. The owner approved the frozen 65 omissions for isolated
qualification only. The real Windows CPU canary retained all **23,761 catalog
entries**, with 23,696 ready vectors, and passed **all 15 protection checks**.
Nine loopback HTTPS/TCP samples measured **14.516 seconds median / 17.281 seconds
maximum**; cold latency was **24.984 seconds**. No individual NPY query reads
occurred. Repeated metadata validation and source reads are substantial costs;
the 2-second backend target remains unmet. Independent readback verified the
review, inputs, both complete audits and process/listener closure. Production
API/task/config/feed pins stayed unchanged, and the current catalog still matched
the frozen roster. Semantic remains **OFF**; no production policy, publication,
deployment or activation occurred. Broad family relevance, phone/WAN, concurrency
and refresh/retirement remain separate gates. See
[the full-catalog qualification guide](SEMANTIC_PARTIAL_CATALOG_QUALIFICATION.md).

**October 21 semantic coverage development:** local source adds optional private
configuration version 5 for an explicitly reviewed semantic-only eligibility
partition. It keeps ordinary discovery's full library scope, rechecks every
current image/source hash and ready artifact, and discloses global and filtered
omissions in Chinese/English replies. Web/Android accept the closed coverage
contract and bounded larger scene totals. A changed policy, unaccounted image,
newly ready omitted artifact or corrupt bulk payload refuses before ranking;
source/owner/policy are checked again before results escape. Versions 1–4 retain
their strict missing-vector behavior. This is local development: no household
serving policy was installed and semantic remains **OFF**. See the
[eligibility contract](SEMANTIC_ELIGIBILITY_DESIGN.md) for checks and remaining
native, refresh/retirement, latency and owner/family/device gates.
At `7be2f7b`, the complete API profile passed **2,891 tests / 3,703 subtests** plus
the generated demo, with unchanged source and revision. All seven isolated API
archive checks passed. Web wire checks passed 22 tests, and all 1,157 live-core
JVM tests passed. Coverage and legacy Web
journeys passed nine and eight checkpoints respectively; enlarged bilingual replies
were inspected.

**October 21 semantic readiness follow-up:** the frozen family roster is fully
processed: **23,696 indexed photos + 65 explicit failures = 23,761 attempts**.
This is not complete searchable coverage: 64 inputs failed preparation and one
source is missing. All failure records remain; 27 earlier preparation copies are
retained separately and 36 later copies remain in the index scratch directory.
No original was deleted, repaired or overwritten. The native completion receipt,
final manifest and process closure were independently read back; Windows
receipts establish terminal success.

A fresh read-only catalog comparison found **no added or removed photos and no
changed source hashes**; its complete catalog digest matches the frozen roster.
That is a point-in-time check, not an ongoing freshness guarantee. The new bulk
canary checks owner revocation and stale cohorts after soft deletion or library
scope removal before inference. Injecting unsafe reuse of a cached snapshot is
caught by the qualification harness. Full API at `3aa43c6` passed **2,867 tests /
3,651 subtests** plus the generated demo, with unchanged source and revision.
The native audit verified all 23,696 vector payloads/metadata and current original
stat identities, with all 65 failures accounted for; it did not rehash original
media bytes. The real-model Windows bulk canary passed **all 10 protection checks**
with **zero individual NPY query reads**: nine loopback HTTPS/TCP samples measured
**9.78 seconds median / 10.16 seconds maximum**, with an **18.30-second cold
request**. This misses the 2-second backend target. Model encoding averaged
about 145 ms; more granular request-pipeline profiling is needed. Independent
readback verified inputs/results and process/listener closure; API/config/OTA
pins stayed unchanged. These are synthetic-account loopback measurements, not
phone/WAN, concurrent-load or relevance acceptance. See the
[readiness qualification record](SEMANTIC_LIBRARY_SCALE.md#completed-index-and-lifecycle-qualification--october-21-2026).
The real benchmark uses a ready-only synthetic catalog. The existing strict path
refuses candidates that include one of the 65 missing embeddings; a
reviewed semantic-only eligibility and visible coverage policy must be qualified
and deployed before these omissions can be disclosed and skipped for ranking.
Semantic remains **OFF**. Current-roster relevance, failure disposition,
refresh/swap/retirement packaging, protected latency and owner/family/device
acceptance remain activation gates.

**October 21 bulk-serving follow-up:** local source `e4f06a5` adds an explicit
bulk vector container and immutable scoring snapshot; `f5018e4` also captures one
budget view per request. Current membership, source/cohort, file integrity,
permissions and deadline checks remain mandatory. Generated 23,761-vector checks
pass all seven protection checks at **3.93 seconds median / 3.98 seconds maximum**
across English, Chinese and mixed input, with **zero individual NPY query reads**.
The first cold request took **6.73 seconds**. These are three shared-Mac samples
with a fake encoder and index inspector, not native or device acceptance; the
2-second backend target remains unmet. Full API at `f5018e4`: **2,866 tests /
3,651 subtests** plus the generated demo, with unchanged source.

The private index now has **23,696 ready photos and 65 explicit failures** after
all 23,761 frozen-roster assets were attempted. The guarded recovery completed
with all retained evidence preserved. Native bulk-serving measurements and
operational lifecycle qualification remain open. Semantic remains **OFF**; the
serving source is local, unmerged and undeployed, and the index is unpublished.
See the [completed-index record](SEMANTIC_LIBRARY_SCALE.md#completed-index-and-lifecycle-qualification--october-21-2026).

**October 21 morning search qualification:** generated 23,761-vector checks now
pass all seven protection checks at **13.7 seconds median / 15.0 seconds p95**;
these fake-model diagnostics still leave interactive/native latency unqualified.
Request-local metadata reuse and builtin vector arithmetic preserve fresh source
and authorization checks. A separate v2 MPO primary-frame profile qualified the
blocked original on Windows in **2.5 seconds**, preserving its hash/stat and all
failure evidence; it is not integrated with the running index. The unchanged
JPEG/PNG worker resumed from 8,431 ready photos plus one failure and reached
1,218 committed batches at the latest observation; full coverage is pending.
Focused MPO/legacy input checks: **46 passed**. Full API at `a61de0d`:
**2,838 tests / 3,630 subtests** plus the generated demo, with unchanged source.
Semantic remains **OFF**, with local source unmerged/undeployed and index unpublished.
See the [morning qualification record](SEMANTIC_LIBRARY_SCALE.md#latency-and-mpo-qualification--october-21-2026).

**October 21 full-family candidate indexing:** local source now prepares bounded,
metadata-stripped image inputs and checkpoints a frozen **23,761-photo** family
roster. Six native extreme-image probes passed, including about 200 megapixels;
the long indexing job was still running at that earlier observation, with explicit
preparation failures retained.
Missing-original handling, an unsupported MPO container and final coverage remain open. Protected generated
23,761-vector checks exposed slow request latency; source removes duplicate
checksum packing and preserves canonical numeric/type checks. The full API profile
at `9eae2d7` passed **2,808 tests / 3,628 subtests** plus the generated no-listener
demo; seven packaging tests passed. Real full-library Windows performance has
not run: its runtime preflight refused during a separate service-recovery window.
Semantic remains **OFF**; these source commits are local, unmerged and undeployed,
and the private index is unpublished. See the [current scale record](SEMANTIC_LIBRARY_SCALE.md#full-family-run-and-scale-findings--october-21-2026).

**October 20 library-scale semantic preparation:** local source `20f6ddb` adds
verified multi-batch collection/staging and explicit owner-only streaming beyond
512 candidates. Generated checks cover 513 actual artifacts and 515 API results.
A narrow bilingual clothing parser fixes the known Chinese/mixed regression:
all 24 original query variants ranked a relevant photo first; a new three-query
case ranked second consistently. Semantic remains **OFF**; no deployment, account
binding or publication. Complete family indexing and native/device performance
remain open. See the [scale and qualification record](SEMANTIC_LIBRARY_SCALE.md).

**October 20 local semantic qualification:** source `3d572c3` adds complete
private coverage planning and an explicit temporary HTTPS/TCP canary. A partial
32-photo candidate produced 22/24 first-place relevance hits across English,
Chinese and mixed input; all 12 protected checks passed, with 500 ms median /
578 ms p95 host-loopback CPU latency. This is assistant-reviewed diagnostic
evidence, with a known bilingual failure, incomplete coverage and a 512-candidate
serving cap. The full API profile passed 2,713 tests / 2,786 subtests. These
changes are local, unmerged and undeployed; semantic search remains **OFF**. See
the [coverage and relevance record](FAMILY_SEMANTIC_COVERAGE.md).

**October 20 guarded-search delivery — verified 10:49 Asia/Shanghai:**
[PR #101](https://github.com/phoenixjyb/PhotoHouse/pull/101) is merged as `a4e3922`;
API/Web serves qualified source `b170a97`, whose Git tree matches that merge.
All five hosted checks passed, alongside 2,647 local API tests / 2,764 subtests,
the generated demo and eight focused browser checkpoints. Native preflight,
four stopped-writer backups, four disk restore rehearsals and independent
native/Mac HTTPS postflight passed. Existing configuration, private people/kinship scope, schema
`a0c9d2e4f817`, phone v74 and TV v30 were preserved; no new APK, model/provider,
library-wide stack refresh or schema activation occurred. **Semantic search is
OFF.** General vague visual retrieval, model relevance, broader coverage and
family/device acceptance remain open. The [search release record](SEARCH_RELEASE_2026-10-20.md)
maps delivered capabilities, exact source/CI identities and remaining gates.
This is a dated verified snapshot, not a new live probe; older delivery statements
below retain their historical scope.

**October 20 following source:** [Library-wide photo stacks](LIBRARY_PHOTO_STACKS.md)
add one stack per collapsed page position, full member viewing and persistent
per-account cover/separation choices on Web and phone. An optional CPU index
refresh entry point and additive `f2a8c5d1e640` schema are implemented; no migration,
index refresh, Windows switch or APK publication has occurred for this increment.
Its library-wide client/API source is included in PR #101, with the older-schema
page-local fallback retained. PR #102 adds the [guarded migration and cancellable
one-sweep host](PHOTO_STACK_OPERATIONS.md). On October 21, the pinned `d951b1b`
operations candidate has passed Windows-private copy migration/grouping rehearsal
and the native controller qualification (134 cases, three platform skips, plus
18 in-memory PowerShell policy cases). Live maintenance has been approved, but
has not run at this source-integration checkpoint. Phone v75 preparation/QA from
PR #104 remains a separate publication and device-acceptance scope.

**Earlier October 20 preparation-status delivery:** PR #97 merged, and Windows API/Web
then served fixed source `9e39ebd`, retaining the newer search source and private runtime
configuration. [Phone v74](../clients/android/docs/PHONE_V74_RELEASE_2026-10-20.md)
is published on HTTPS OTA with the original certificate and icon. Native Windows
and independent Mac readbacks verified all three served UI files and the complete
APK. Four stopped-writer backups and four disk restore rehearsals passed; all nine
runtime states and the other 78 task definitions were preserved. TV stays v30.
No schema migration, production database restore or physical phone installation.
The expandable processing details are delivered; Samsung and signed-in family
acceptance remain open. Earlier dated snapshots below retain their scope.

**October 19 gallery delivery:** PR #94 merged after all five CI jobs passed.
The Windows API/Web now serves immutable source `f2041c1`; native and independent
Mac HTTPS checks verified the served HTML, JavaScript and CSS. Four stopped-writer
database backups and four on-disk restore rehearsals passed, all nine runtime
states were restored, and the other 78 task definitions were preserved. No schema
migration or production database restore occurred. [Phone v73](../clients/android/docs/PHONE_V73_RELEASE_2026-10-19.md)
is published on HTTPS OTA with the original certificate and icon; complete
Windows and independent Mac APK downloads matched. Similar-photo stacks and
the background upload service are available for family testing. The TV feed
remains v30. Real-photo grouping quality and Samsung lock-screen upload acceptance
remain open; source/test/OTA delivery does not establish device installation.

**Earlier October 19 combined gallery qualification:** source `f2041c1` integrates current
main and the newer deployed visual-review source `3c2c48f`, preserving search
and upload guards alongside photo stacks. The complete API profile passed
2,508 tests / 2,510 subtests, the generated demo, seven staging-package tests
and three affected Web journeys. Its fixed 245-file API package also passed
native Windows qualification: all nine generated cases and both bounded-child
Job proofs passed. The finished temporary task was removed; all nine production
task definitions were preserved. At that checkpoint the API/Web cutover and Android
visual/release gates remained open; the delivery above closes those release gates.
Native qualification alone is not a live deployment. See the
[photo-stack qualification record](SIMILAR_PHOTO_STACKS.md#visual-review-integration-qualification--october-19).

## October 19 preparation-status qualification (delivered October 20)

The [upload-preparation endpoint](UPLOAD_PREPARATION.md) is included in the live
API above. New Web and [phone v74 source](../clients/android/docs/PHONE_V74_CANDIDATE_2026-10-19.md) now presents account-owned stage
records in expandable upload-history rows, preserving the separate receipt and
library labels. Unsupported/error responses leave receipts visible. Task completion
never claims that a preview or playback is viewable. No queue retry or worker
activation is added.

The candidate passed 1,146 core JVM tests, debug build/lint, 13 QA-emulator
import/preparation tests, the focused preparation browser journey and existing
Web upload-history regression. Chinese/English 150% renders were inspected.
The subsequent October 20 delivery above closes signing, OTA and Web serving gates; real
Samsung upload/background-transfer acceptance remains open. Similar-photo stacks
are already delivered as recorded above, and remain distinct from editorial
shared-memory groups or any model activation.

**October 18 API/CPU qualification:** the [R5 native synthetic trial](API_CPU_OVERLAY_QUALIFICATION_2026-10-18.md)
passed its Job-proof startup, 132 API tests, three `a0` journal tests, five invitation
checks and 20 CPU tests. Independent native result readback and nine-task/fifteen-file
preservation checks passed. The candidate’s Windows contention fix returns retryable 429.
The live API was separately updated with a newer search overlay before this trial;
retain that overlay when composing the next rollout candidate. This operation did
not switch an API or worker, open family data, migrate a database or publish OTA.

**October 18 caption follow-through:** the bounded
[provider recovery and released-batch trial](CAPTION_PROVIDER_RECOVERY_2026-10-18.md)
passed. All 17 selected captions were generated and committed with 17 completion
receipts and zero task retries. Independent readback verified all original hashes,
all 34 JPEG previews and the preserved earlier results/failed thumbnail record.
The temporary model process trees exited; API and OTA bindings were unchanged.
This completes this batch's captions. Persistent processing, the general API/CPU
worker rollout and family UI/quality acceptance remain outstanding. Earlier dated
pending-caption statements below describe the state before this trial.

**October 17 upload recovery update:** [Phone v72 is published](../clients/android/docs/PHONE_V72_RELEASE_2026-10-17.md)
with bounded foreground recovery, same-batch continuation and clearer receipt
confirmation. Full Windows and independent trusted HTTPS package checks passed;
physical v72 upload and emulator UI acceptance remain open. The earlier v71 owner
trial confirmed all server receipts after repeated Retry taps.

The subsequent operator recovery accepted that received batch without processing,
then released its exact held starters only after a separate user request. CPU,
face and image-vector workers were started or observed running. This is processing
start evidence, not complete media readiness. The caption lane needs a scoped,
current-schema worker; the legacy broad caption launcher is incompatible with
parallel writers. [The journal/release contract](UPLOAD_REVIEW_JOURNAL_CONTEXT.md)
records the source fix, guards and remaining delivery gates. The general API
repair remains a source candidate; the offline batch operation did not deploy it.
Earlier delivery snapshots below retain their dated scope.

The follow-through independently verified all original hashes and both preview
sizes for the received batch. One missing preview pair was repaired without
resetting its failed task. Vector and face processing finished; person identity
was not assigned automatically. Caption tasks remain pending. The
[receipt-selected caption candidate](../server/docs/security/RELEASED_CAPTION_WORKER.md)
now has generated-media, mock-HTTP and bound-journal qualification. Native package
qualification also [passed on Windows](NATIVE_CAPTION_QUALIFICATION_2026-10-18.md)
for source `d615583`, including an explicit Job-proof canary and ten synthetic
cases. Provider recovery and live caption processing remain separate gates.

## Earlier v70 delivery snapshot

Source and delivery records refreshed **2026-10-17**. Windows HTTPS phone OTA
publishes **v70 / `0.70-import-status`**. Build source is
`71de7b9df21630c3b76d81b8d0f958da4afa211a`, Android tree
`c6ef733f21d58c9b24afdbd556a6eccf85f81734`. PR #82 merged at
`590ddd7cb3b68709c7e7d24e8c93c41f4e553834`; its merged tree matches the tested
head. Signed APK: **11,733,368 bytes**, SHA-256
`b6ffb652658c2af4c90f3e24cc4c8f1d85d33ed61a312667b4a540cdc43d71a0`.
Original certificate, icon and all 17 embedded settings were retained; signing
preserved DEX/icon bytes. Native signature/alignment, Windows full HTTPS and an
independent Mac full stream at **2026-10-17 00:19:33 UTC** passed without saving
another APK copy.

All five final CI jobs passed at the exact build/review head (run `38984876123`).
The import UI passed eight focused JVM cases, six synthetic emulator scenarios
and seven inspected Chinese/English phone-density renders at 150% text.
Configured unsigned release build/lint, independent artifact audit, 20 delivery
fixture checks and native controller parsing/tool pins passed. **导入进度** now
combines the existing local queue and owned history, folds batches and retains
committed progress. Current receipt/review/library labels remain separate from
preview/playback readiness, which the unchanged history API cannot confirm.

V70 retains v69 picker/session recovery and explicit upload/network consent.
No physical phone was installed or operated; real folder-upload/provider/network,
voice and family acceptance remain open. TV OTA remains v30. See the
[v70 release record](../clients/android/docs/PHONE_V70_RELEASE_2026-10-17.md),
[Chinese import/upload trial](../clients/android/docs/PHONE_V70_TEST_GUIDE_ZH.md)
and [retained voice trial](../clients/android/docs/PHONE_V68_TEST_GUIDE_ZH.md).

This publication's pre/postflight matched the expected API task, process/listener,
configuration and TV pointer. It did not restart the API, alter workers, migrate
data, change media or enable models/providers. The latest recorded API/Web
source deployment remains `54394ed`; later merged server source is not necessarily
live. Database schema and worker processing were not rechecked by this APK-only
operation.

The **October 16 14:48 UTC read-only follow-up** retained below confirmed the then
v69 feed, TV v30 and schema `a0c9d2e4f817`. Upload receipts were 33 assigned and
transfer records 34 complete, latest asset 28239 received September 23. It found
no newer accepted or incomplete transfers, but did not rule out rejected HTTP
requests. At **October 16 14:49 UTC**, five existing upload tasks reported
Running. Those dated counts and scheduler states are not a fresh inventory or
physical processing acceptance.

## Voice controls: phone delivered; Web/API source deployed

Phone v67 delivers [exact spoken Pause/End](VOICE_SESSION_SPOKEN_CONTROLS.md)
after ASR during an opted-in foreground Listening phase, and explicit
[saved-section voice continuation](ASSISTANT_SEGMENT_READING.md#phone-voice-continuation-october-16-following-source).
After exact completed playback, **语音继续** starts reading consent; one
“继续朗读” requests one next existing segment. Actual playback and its owned
completion receipt gate relistening. The final segment pauses with the
microphone off. Resume returns to voice search; source/account/library/lifecycle
changes clear reading intent. Pause/End remain reachable on both reader surfaces.
The microphone stays off during playback. Spoken interruption of playback and
automatic later-chapter advancement remain future work.

The current API/Web source `54394ed2487ab85336b39c9ac5cb63dbe18b0d25` passed
Windows **candidate-only** synthetic qualification: 12 assistant cases, 12
oral-history cases and 40 planner assertions (26 retained and 14 visual-clue
checks). Its 238-file ZIP was pinned and source-verified. That qualification used generated stores and did not exercise
production data, models, listeners, workers or services. The synthetic oral
fixture does not enable production oral intake.

At **2026-10-16 17:20 Beijing time**, a separate API/Web cutover deployed
`54394ed`, superseding `88de08e`. The stopped-writer backup passed four
database/journal integrity checks, the API/Web readback accepted the new source, and all five writer workers
were restored. The configured schema remained `a0c9d2e4f817`; no migration or
configuration change occurred. Native and HTTPS readback verified nine UI
assets, the icon, phone v67 and TV v30; nine anonymous protected-route checks
returned 401. This is service and source evidence, not real voice or family
acceptance.

The deployed source includes explicit bilingual visual-clue addition and guarded
rewording of unsupported reviewed scene queries. The optional local intent
provider remains unconfigured and scene search remains off. These source paths
therefore do not establish live broad natural-language or visual retrieval.
Following source changes mark boundaries internally and send only visible text
fragments to the optional provider. They are not in this frozen deployment. The
[native bilingual baseline](NATIVE_BILINGUAL_INTENT_TRIAL_2026-10-16.md) at source
`23466be` met 7/12 fixed-suite expectations and retrieved 2/60 held-out positive
examples. A following fixed-suite trial at `cd20f47` met 9/12 expectations with the fragment
payload. Its broader held-out recall is unmeasured; provider activation remains
unsupported by the observed retrieval quality.

## Other retained capabilities and limits

The earlier [v66 proposal-adoption flow](PHONE_STORY_PROPOSAL_ADOPTION.md)
remains in v70: reviewed chapter/title choices enter an unsaved editor while
retaining existing source links; saving stays explicit. Provider/model story
generation remains off. The synthetic 9B cold sample still needs human quality
review; see the [story trial record](STORY_MODEL_TRIAL_2026-10-16.md).

The APK also includes PR #54's negotiated scene-search controls. Publishing
those controls does not activate a scene provider or the following API/Web scene
workspace. PR #62/#63's evaluation/provider source remains separately gated;
see the [scene-search contract](ASSISTANT_SCENE_SEARCH.md). No scene provider or
story-generation model was activated by v67 signing/publication or qualification.

## Delivery and acceptance

The earlier v67 phone OTA postflight checked its then-current API binding and
unchanged TV v30 pointer before the separate API/Web cutover. The API/Web delivery then
changed only the API task action; its non-action task fields and `PT30S` startup
trigger were preserved. Native readback accepted source `54394ed`, all five
writer workers were restored, ASR/TTS and OCR remained in place, and the TV v30
pointer remained unchanged. The stopped-writer backup verified the
primary database, assistant journal, deletion journal and assistant workspace;
the application schema and configuration bytes were unchanged and no migration
ran. These checks did not inventory model health or video progress.

| Area | Latest verified evidence | Still open |
| --- | --- | --- |
| API/Web | Source `54394ed` deployed at 17:20 Beijing time; native and HTTPS readback passed; stopped-writer backup verified; five writer workers restored | Real ASR/TTS, voice UX and owner/member/family acceptance |
| Primary database | Same configured database and schema `a0c9d2e4f817`; stopped-writer backup integrity checks passed; no migration or configuration change | Later feature/schema activation and paired recovery qualification |
| Phone | v70 original-certificate/icon APK published; native and independent full HTTPS readback passed; import workspace and retained folder/session recovery qualified | v70 installation, real folder upload, ASR/TTS recovery/voice flow and family acceptance |
| TV | v30 pointer and manifest verified unchanged; v31 source unpublished | Projector/library/playback check |
| Public source | PR #82 v70 import workspace merged; phone v70 published with [delivery record](../clients/android/docs/PHONE_V70_RELEASE_2026-10-17.md); API/Web `54394ed` deployed separately | Later server source delivery, scene/provider and story-generation model activation stay separate |
| Story generation | Provider/model path remains off; synthetic 9B cold capture was 80.422 seconds | Human source/coherence review and remaining model cases before activation |
| Introduction website | Public audience verified with cartoons/fictional examples | Family/design feedback; [delivery record](../website/RELEASE_2026-10-14.md) |

Earlier dated source, test and release records below retain their exact scope.
Their versions and pending statements do not override this summary. The
[v67 preparation record](../clients/android/docs/PHONE_V67_CANDIDATE_2026-10-16.md)
is historical candidate evidence. v59 remains an unpublished earlier proposal.

## Earlier search checkpoints (historical)

The paragraphs below retain their original revisions and observations. They do
not override the current source and delivery summary above.

The next local source round adds an internal search-readiness inventory and a
private offline relevance runner. It separates recorded metadata from searchable
coverage, runs actual protected search/refine/open interpretation and emits
content-free scores/check outcomes. It opens databases read-only and discards
partial results on source drift. New ingestion and video-probe handling accept
only a valid explicit QuickTime capture timestamp, preserve its local day and
leave unknown dates unknown; the worker fills null dates only. No historical
backfill, production write, model or permission activation occurred. The
[operator guide](SEARCH_READINESS_AND_RELEVANCE.md) records limitations and commands.
The focused search/source/storage cohort passes **132 tests / 81 subchecks**.
The video cohort passes **12 tests / 13 subchecks**, including a generated MP4
through real FFmpeg/ffprobe. Later full release profiles and native Windows,
real-library relevance and family/device acceptance remain open. The Android
emulator remains closed as requested; this round changes no client UI.

The current local integration connects negotiated search v2 to the private
workspace, Web and phone. It presents the chosen family perspective, actual
person/text/date/media/place conditions and evidence labels, including explicit
AI-caption wording. Recovery retains the original search version and revalidates
current source order; it neither resubmits the request nor replays navigation or
speech. Only the exact unsupported-version capability response allows a legacy
capability retry. See [the updated contract](ASSISTANT_JOINT_SEARCH_V2.md).
Focused checks pass: the generated joint-search suite (20 tests), workspace HTTP
suite (14), private kinship suite (29), reply-speech suite (8), Web wire suite
(75), and phone wire/HTTP/store suites (67). These overlapping cohorts are not
summed. The generated Web v2 journey passes five checkpoint groups, including
two reviewed people with a noun-only scene, a year refinement, opening the
second result, and lost-response GET recovery. Desktop and Chinese/English
phone layouts at 150% text were inspected. The corrected saved-memory journey
completes 27 checkpoints, including explicit Chinese/English Stop labels (its
headless browser needed bounded teardown after all assertions completed); the
legacy voice journey passes with an explicit unsupported-version capability
fixture and no search-v2 header on its v1 private turn.

Phone main and Android-test source compilation pass. Debug lint passes with no
errors at the pre-copy cohort `e55b954`; the later `acfc55c` changes only two
media-neutral UI labels and the synthetic screenshot helper. Full Android,
native Windows and physical family/device qualification remain separate gates.
The additional caller/voice JVM cohort passes 38 tests (5 workspace callers and
33 voice cases). Both English/Chinese emulator cases pass at 150% text, and four
retained renders were inspected. The final test-only assertion recognizes the
perspective in both the pre-submit banner and the interpreted result. An
isolated, unconfigured debug package preserved the existing higher-version
emulator installation; only the temporary test packages were removed afterward.
These fixture results do not establish a signed phone release or family relevance.

The complete API invocation at `f0c5176` is **incomplete**, stopped after 185
passes, 96 subchecks and two library-transfer failures. Both failed cases pass
alone with the same profile flags. Their relevant source and fixture blobs are
unchanged from the prior search baseline; repeated identity-schema verification
inside the existing three-second transfer transaction is a likely load-sensitive
timeout path. This is not a full API pass. The full Web invocation at that
revision also stopped at the legacy voice fixture's v2 readiness mismatch;
the corrected fixture and affected playback journey pass separately. A complete
release regression remains open. Earlier API-only passes below remain bound to
their stated revisions, and do not qualify this later client integration.


The next source increment adds an optional [private kinship provider](PRIVATE_KINSHIP_SEARCH.md)
for search v2. It binds an explicit library/account allowlist and chosen
perspective, resolves bilingual relative chains only to current reviewed
identities, and invalidates contexts on graph/perspective/access changes.
Household data and pending account approvals remain outside Git. The focused
generated graph/provider/HTTP suite passes 29 tests. The complete API profile at
`01cf409` passed **1,552 tests / 988 subchecks** plus the generated no-listener
demo, with unchanged start/end commit and source input hash. Staging/runtime
forwarding, existing joint/conversational and source-verifier checks also pass.
This source cohort uses fictional fixtures; private graph validation and the
bounded operator inventory remain separate private records. Live activation still needs
confirmed account/library/person bindings, client perspective display and the
separate server delivery gate. No account creation or live permission change is
implied by source checks or a private draft.

The next local source increment adds an explicitly negotiated search-v2 API
slice joining eligible current captions, saved photo memories and reviewed
people with existing date/media/place constraints. It uses a request-time
protected projection, separate source-bound contexts, authored-evidence-first
ordering and provenance reasons. Default v1 clients retain their wire contract.
See [the v2 contract and gates](ASSISTANT_JOINT_SEARCH_V2.md). Work is isolated on
`codex/search-redesign-20261015`; the concurrent story branch is separate.
That earlier API-only cohort was not integrated into clients. The current
local client integration above remains undeployed. Real index readiness, video
date bases, local semantic understanding and relevance qualification remain ahead.

The focused generated-data joint-search suite passes 19 tests, including short
Chinese/quoted text, current source invalidation, any/all, a roster beyond 500,
ranking/paging, current-result opening/refinement, personal-kinship alias refusal
and version isolation. The complete API profile at implementation commit
`b7d605b` passed **1,519 tests / 939 subchecks** plus the generated no-listener
demo. Its private invocation receipt records identical start/end commit and
source input hash, with exit code 0. Earlier interrupted runs are incomplete
records, not passes. Affected discovery/index suites and the check-driver/source
verifier checks also passed. No household data, GPU or live service was used.
Android/Web profiles, native Windows and real-library relevance were not run
for this API-only increment. Later documentation commits do not rebind this
profile evidence to a different source revision.

A later read-only owner-requested investigation confirmed ASR/turn intake but
weak deterministic query parsing and missing searchable fields in the inspected
library index. Its active fields are date, reviewed locations and media; stored
captions and confirmed face records are not yet part of this assistant index.
Unknown capture dates also cause date queries to omit videos. Private transcripts
and aggregate household coverage are retained outside Git.

A local, undeployed patch accepts ordinary conversational search openings,
clarifies possible ASR verb confusion and explains disabled indexes/missing dates.
Five focused tests and a 63-test shared HTTP cohort passed. See the
[search review](ASSISTANT_SEARCH_REVIEW_2026-10-15.md) for the ordered text/person,
date and language-understanding work. New story-creation UX is deferred.

## Delivered reading and assistant increment

v60 includes temporary prose-size presets, compact phone memoir navigation,
explicit current-image preview recovery, first-chapter/memoir-introduction
assistant segments with actual-completion-gated Continue/Stop, unsent assistant
draft recovery, visible manual reading progress and ephemeral voice-turn timing.
The [v60 trial](../clients/android/docs/PHONE_V60_TEST_GUIDE_ZH.md) links the
assistant scenarios. A photo memory is not automatically a saved multi-image
story; use the [first-story guide](FIRST_STORY_GUIDE_ZH.md).

## Runtime configuration observed

Public defaults remain closed or opt-in. These observations describe this
installation. This release preserved configuration bytes and enabled no provider.

| Capability/configuration | Observed state | Meaning |
| --- | --- | --- |
| Upload review | Enabled | Per-library owner/member policy and destination checks still apply; a receipt alone is not gallery or TV publication |
| Assistant, saved-memory cards, private reply speech | Enabled | Authenticated read-only voice/chat and fresh saved-story actions; no general administrative tool agent |
| Private workspace, assistant receipt journal, original-deletion journal | Present; backup integrity passed | Separate stores with distinct purposes and retention |
| Memory collaboration and original contributions | Enabled | Family contributions remain separate from transient assistant audio and 30-day troubleshooting records |
| Upload annotation intake | Off | Separate from original story/memoir contributions |
| Story generation and title suggestions | Off | Implemented adapters/contracts are not a live writing/title service |
| Memory groups and memoir editorial/editions | Off | Activation still requires compatible schema, provider quality, recovery and UI gates |
| Permanent family-note erasure | Off | Imported lifecycle contracts do not imply live migration/activation |
| Long oral-history intake | Internal default-off prototype | Five-group/twelve-case generated qualification does not create HTTP/client intake |

## Service/task verification

The API, five approved-upload workers, ASR and TTS tasks were running after the
switch. All 66 task enabled states were retained; only the API definition changed.
The enabled 30-second API startup trigger, ASR/TTS/OCR and Home TV configuration
were preserved. Home TV was Ready and still depends on an interactive desktop.
Task state does not establish a warm model, successful queue processing or audio
quality. No model inference or video-backlog recount was part of this release.

Keep original-source failure records. Resume unfinished conversions without
re-encoding completed videos; use the [recovery planner](VIDEO_SOURCE_RECOVERY.md)
for any separately scoped source repair.

## Qualification and next work

- Exact artifact source `53e3954`: complete API profile, 1,495 tests / 915
  subchecks plus generated no-listener demo; complete Android JVM/lint/debug
  profile, configured unsigned release assembly/lint and icon/profile checks.
- Complete Web profile at fixture-only review `2c7c924`: passed with unchanged
  inputs; all 201 packaged runtime files and complete Android tree match `53e3954`.
  Earlier failed fixture receipts remain recorded, not counted as passes.
- Native Windows: twelve assistant groups and five experimental oral groups /
  twelve cases with generated fixtures and bounded resources; no production
  data, provider or listener during qualification.
- Delivery: verified four-store backup, exact new Web assets/access denials,
  five-worker restoration, original-certificate signing and full native/HTTPS
  phone APK readback. Independent Mac manifest/UI check passed.

Next: install v60 and run owner/member reading and continuous-voice trials; then
implement the reviewed first-story flow. Long recording intake, model quality,
TV v31 delivery and broader narrative/grouping activation retain separate gates.

## Earlier progress notes

The notes below retain intermediate package counts and then-pending work.
The current qualification and delivery sections above supersede those dates.

<details>
<summary>Expand the earlier October 15 source increments</summary>

## Later source increment: oral-history intake

The [internal recording-section foundation](ORAL_HISTORY_INTAKE_FOUNDATION.md)
was developed after the installation snapshot above. It has source tests only,
no HTTP/client surface, migration or runtime configuration. Windows services,
model/worker activity, family data and v58/TV OTA feeds were not changed. Do not
interpret its source quota or generated-fixture installer as live admission.

## October 15 source increment: readers and withdrawal

Web memoir readers now show source-check state outside the collapsed original
source panel, with an explicit retry after failure. A checked source link is not
fact verification. Phone manual chapter narration displays its current speech
segment during preparation, playback and pause; progress is session-local and
clears on interruption/end. This does not extend assistant opening speech to a
full chapter. See [reader UX](READER_PROGRESS_AND_SOURCES.md).

The [oral-history withdrawal prototype](ORAL_HISTORY_WITHDRAWAL.md) adds
author-only retained-source withdrawal, content-free V4 journal bindings and
older-prefix replay. Raw WAV bytes remain retained; permanent erasure and live
admission are not implemented. There are no new routes, migrations, live flags,
service changes or APK/OTA publications in this increment.

Source `6795e57` passed the full API profile (1,465 tests / 886 subchecks and the
generated no-listener demo) and full Android profile, each with unchanged-input
receipts. The next source round adds gallery recovery and explicit portable
[release-profile preparation](ANDROID_RELEASE_PREPARATION.md#check-a-complete-private-profile).
The installation snapshot and OTA versions above remain dated delivery evidence.

## October 15 runtime refresh and product polish

A read-only Windows check at **01:03 Beijing (October 14 17:03 UTC)** again
observed API source `8bc60e8`, phone OTA v58 and TV OTA v30. The protected API,
five approved-upload workers, ASR and TTS tasks were enabled and running; Home TV
was enabled but Ready and still requires an interactive desktop session. This
check did not open a database, invoke a model, recount conversion queues or
change a task. These task states are not listener or listening-quality evidence.

Later local source adds explicit phone photo-preview retries, visible Web
gallery fallback frames and [last-turn voice timing](VOICE_TURN_TIMING.md).
The Web gallery journey passed 65 checks in installed Edge, including native
video decode, playback and seeking. Phone recovery checks passed in both the
protected and optional Home modes. Voice timing uses process-local observations,
not provider telemetry or retained transcripts. Bilingual enlarged simulator
and browser checks passed; timing fixtures do not measure real family latency.

The next delivery gate is a pinned source/API package and unsigned phone
candidate, followed by separately authorized Windows qualification, API switch,
original-certificate signing and OTA publication. No deployment or publication
is included in the overnight source checks above.

The next source slice now implements [saved-section narration](ASSISTANT_SEGMENT_READING.md)
on Web and phone: first story chapter or memoir introduction, one explicit
segment at a time, completion-gated Continue, visible Stop and final restart.
Generated backend, wire/controller and enlarged browser/emulator journeys pass.
The source-only API closure has 200 files and twelve disposable qualification
groups. Its new optional probe and segment route preserve old opening contracts.
The installed v58/TV v30 observations above remain separate delivery evidence.

The frozen `9a3faad` API profile passed 1,482 tests / 913 subchecks and the
generated demo. Later source corrects Edge's focused-Send native blur and keeps
one inferred voice language across mixed-language narration segments. Narrow
cross-browser and backend checks pass; the next candidate's complete release
profiles and immutable artifacts remain the delivery gate.


## October 15 integrated product-readiness round

Later source compacts saved-memory actions into wrapping 48-pixel/dp controls,
keeps complete accessible prompts behind short visible follow-up labels, and
removes redundant phone onboarding when current result cards are already present.
Late follow-up capability readiness now fills missing controls only for the
exact current rendered result. Its held-response Edge journey passed 27
checkpoints, including focus, duplicate and unchanged-submission checks.
Web Ctrl/Cmd+Enter uses the same guarded explicit Send path; ordinary Enter and
IME composition do not send. Reload recovery now retains the restore-start turn
identity and respects later composer focus and scroll intent. These changes do
not grant a new voice consent or automatically submit a suggested question.

TV source exposes current-page preview failures and retry directly above the
gallery. Only missing derived previews are retried. Recovery status and its
focused remote action persist after completion; paging discards the prior page's
status. Three emulator scenarios, debug lint/compilation and bilingual enlarged
renders passed. TV v31 / `0.31-preview-recovery` is reserved in source. This source is not
installed on a projector or published to OTA.

The synthetic story-quality corpus now includes eight cases, adding similar
photographs from different events and distinct subject/speaker/uploader roles.
No model inference or narrative quality pass follows from planner validation.
A new [generated oral-history qualifier](ORAL_HISTORY_QUALIFICATION.md) rehearses
four scenario groups and ten case assertions against disposable fixtures,
including older-prefix replay after withdrawal. It does not admit production
recordings or permanently erase retained sections. Its addition makes the next
source-only API package closure **201 files**; the prior 200-file packages remain
bound to their historical revisions.

The [read-only package inspector](API_PACKAGE_INSPECTION.md) verifies a pinned
canonical API archive against local committed Git blobs, with no extraction or
candidate execution. Its 26 generated checks passed. Final integrated full
profiles and exact release artifacts are recorded separately when complete.
The live v58/TV v30 snapshot above remains the latest runtime evidence; these
source additions have not changed Windows services, data or feeds.


### Follow-up reliability fixes before the next release

The frozen `bd21d27` source passed the full API profile (**1,495 tests / 915
subchecks**, plus the no-listener demo) and Android profile with unchanged-input
receipts. The next full Web run failed during an English voice scenario; a
held-session reproduction established a real product race, rather than merely a
fixture delay. Start was enabled while session restoration could still abort
capture/transcription. Current source now gates voice startup/resume/capture
until the owning restore completes, with visible setup and microphone-off text.
A failed restore leaves voice unavailable; an older restore cannot release a
newer restore's gate. Focused voice and conversation-recovery journeys pass.
The failed full run remains recorded and must be followed by a complete rerun.

The expanded quality corpus also required two older worksheet test expectations
to be updated. All **158 standard-library tooling tests** now pass, preserving
unreviewed status, exact case identity and separate narrative/title rubrics.
No model was run and no quality verdict was generated by these tests.


Phone draft continuity is also qualified through the actual ConnectedApp route:
three emulator cases cover typed/suggested draft round trips, active-thread
changes, same-thread revision refresh and zero turn/transcription/capture side
effects. The transient holder clears with account/library/protection scope or
assistant-host closure. This does not add persistence or silently choose a
conversation for an unsent request.

</details>

</details>
