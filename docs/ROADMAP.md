# Product roadmap

[Interactive roadmap / 交互式路线图](product-roadmap/index.html) ·
[Bilingual download / 双语下载](product-roadmap/roadmap.md) ·
[Maintenance / 维护](product-roadmap/README.md)

Updated **2026-12-24**. The bilingual roadmap tracks implementation, dated
Windows delivery and household acceptance separately. The production page is
served under `/roadmap/`. See [Project Status](PROJECT_STATUS.md) for each
installed revision and the most recent Windows results.

双语路线图分别记录源码、带日期的 Windows 交付和家庭验收。生产页面位于 `/roadmap/`。
请查阅[项目状态](PROJECT_STATUS.md)了解各层部署版本和最近的 Windows 验证结果。

## Current priorities

1. **Everyday gallery and Jude use.** Compare signed-in Windows Edge timing
   with the [local preview measurements](PROJECT_STATUS.md). Follow the
   [Jude guide](JUDE_ASSISTANT.md) on a family device. Keep the date on a
   video-only follow-up, skip a spoken reply, open a numbered result on page
   two and close it to return to the same reply.
2. **Search to story.** Use the Chapter 12 chooser in a signed-in browser,
   preserve cross-page source order and verify private save and reopen.
3. **Household relevance and grouping.** Review real bilingual queries,
   report actual semantic coverage and verify a complete grouping refresh
   after an applicable library change.
4. **Local stories and device acceptance.** Review grounded name corrections
   and prose against original material. Exercise approved Web, phone and TV
   journeys separately. Keep optional cloud proofreading off by default and
   show the proposed payload before any opt-in request.
5. **Family contributions.** Follow the [iPhone guide](FAMILY_CONTRIBUTIONS.md)
   after deployment. Invite a contributor and resume an interrupted video.
   Check for one receipt, owner approval and playback. Save a story and have
   a second account read it in the intended order.

   **家人分享。** 部署后按 [iPhone 指南](FAMILY_CONTRIBUTIONS.md)邀请协作者，
   试传视频并中断后续传。确认只有一份回执，主人审核后可以播放。保存故事后，
   请另一位家人打开并核对顺序。

## Operating decisions

- Family automatic importing runs every three minutes. A separate Windows CPU
  worker now prepares JPEG or PNG thumbnails for new Family imports.
- Jude remains on Python after mixed end-to-end Rust results. Keep existing
  qualified Rust kernels and profile the next real bottleneck before a switch.
- Eligible static Web updates use the verified restart-free delivery path.
  Use local checks while GitHub Actions is cost-paused. Keep new Windows bulk
  scratch and caches on the admitted data drive. [Storage policy](STORAGE_POLICY.md)

## Historical implementation and delivery notes

The earlier chronological notes below retain their revision and acceptance
context. Their old “next”, “pending” and “live” claims do not override the
active priorities above or current Project Status.

<details>
<summary>Expand earlier roadmap and release notes</summary>

### November 26 source and product snapshot

#### Capability and evidence

- **Web design:** the November 24 local redesign consolidates the assistant
  surface, gives the conversation its actual scroll owner, and checks native
  dialog keyboard access, contrast, touch controls and narrow/text-resized
  layouts. Explicit language changes can resume freshly authorized idle private
  conversation text and an unsent draft without replay. This is generated browser evidence, not a new Windows release
  ([design review](WEB_DESIGN_REVIEW_2026-11-24.md)).
- **Story review:** selected-source drafts let the author keep original wording
  for one chapter while continuing to review the others. Saved Stories offers
  direct access to a prepared refinement, with a choice of chapters to bring
  into the editor. Both paths require an explicit save. Generated API and
  browser checks covered these actions.
  [Selected-source editing](SELECTED_SOURCE_STORY_UI.md) ·
  [Saved-story refinement](STORY_REFINEMENT.md).
- **Find a saved story:** search by part of its title across the current
  library's readable stories, with the existing theme filter and pagination.
  The title goes in the private request body when you submit the search.
- **Search to story:** ordinary result paging and selected-frame handoff are
  integrated. After a reload in the same tab, reopening the conversation
  can restore the selection after fresh checks of the exact result and selected
  pages. [Search-to-story contract](SEARCH_TO_STORY.md).
- **Conversation and tools:** account/library-scoped assistant threads, bounded
  history and request recovery are implemented. The Web workspace can open the
  latest conversation in one step, show a pending request, and recover or discard
  the reply. The generated browser and API cases preserve completed exchanges
  when a discard races with completion. [Turn contract](PRIVATE_ASSISTANT_TURNS_V1.md).
  The PH-A1 v1 media-search tool
  profile is a versioned regression fixture, not a permanent three-tool product
  limit. Future profiles can add reviewed, task-specific domain operations;
  none grants generic shell, file, browser, network, deployment or coding-agent
  powers. See the [household AI plan](LOCAL_AGENT_DEVELOPMENT_PLAN.md) and
  [assistant architecture](ARCHITECTURE.md#conversation-and-refinement).
- **Stories:** selected-source drafting returns an unsaved proposal marked for
  review. The October 30 HTTPS run checked one authorized-source, nonempty,
  unsaved `needs_review` draft; it does not prove saved-story refinement,
  broader agent behavior, prose quality, or family acceptance. Saved-story
  refinement remains a separate source and runtime qualification path
  ([refinement contract](STORY_REFINEMENT.md)).
- **Deployment and acceptance:** source checks, a narrow dated service result,
  broader rollout, installed phone/TV clients and family review are separate
  evidence. The October 29 release and October 30 API/Web status remain dated
  records, not claims about current service state. No new Android/TV delivery or
  broad household acceptance is claimed here. The November 24 startup failure
  and rollback remain historical failures. The qualified task-query revision is
  now used by the recovered Windows API/UI, and the bilingual `/roadmap/` is
  externally browser-verified and confirmed by the owner. The final Windows
  result passed 16 existing HTTPS checks and nine roadmap checks; native Jobs,
  controller cleanup, offline audit and explicit release completed after recovery
  of a lost transport response. No service replay was needed to recover that result.

- **Windows Search:** the November 25 fix preserves structured filters when
  supplemental text exceeds the row allowance. A live HTTPS date search kept its
  date when the media type changed and kept its media type when the month changed.
  The 100,000-asset stress check used generated data.
  [Audit evidence](AUDIT_RECONCILIATION_2026-11-24.md#generated-search-request-timing).
- **Grouping and automatic importing:** existing groups were visible after the
  Search rollout. The scheduled SYSTEM refresh returned `REFRESH_DEFERRED` with
  zero updates. A complete refresh on this build remains open. A scheduled
  Family intake run succeeded after an earlier HTTP 503 with the same task
  definition.
- **Saved memory groups:** Stories can load older groups while retaining choices
  across pages. The generated browser used groups from two pages to create an
  ordered, unsaved story. The optional workflow still needs Windows release
  and family acceptance. [Memory groups](../server/docs/security/MEMORY_GROUPS_V1.md).

Installed Android and TV clients still need separate acceptance. GitHub
Actions remains cost-paused.

Search relevance on real household material, story quality, and in-home
interaction need family review. Generated fixtures establish software behavior,
not those product outcomes.

#### Active priorities

##### 1. Make an assistant conversation useful from question to follow-up

Search, supported refinements, clarification and bounded conversation history
already exist. The next gap is a family-reviewed conversation that explains
what visible, authorized evidence supports an answer, distinguishes an
observation from an inference, and says when the source cannot support a claim.
Refinements must preserve only intended filters; ambiguous or unsupported
conditions must not broaden the search. Keep domain operations versioned,
read-only unless a separate explicit action is chosen, and checked by the
application on every use. Evolve capability profiles around reviewed family
tasks; retain PH-A1 v1 as a regression fixture.

**Deliver:** a small bilingual set of realistic tasks covering find, explain,
clarify, refine and explicitly open or select a result. For example, after a
September search is refined to Jane, ask what supports a “by the river” claim:
the assistant should cite visible authorized evidence or say it cannot tell.
For each family-reviewed task, record evidence correctness, lost conditions,
user corrections and unsupported-claim refusals with relevant source references.
Generated fixtures remain software evidence, not full-library relevance; do not
invent a global pass threshold before measuring representative cases.

##### 2. Resume safely and make cancellation understandable

The generated Web journeys cover reopening a server-received request,
explicit recovery, and discard. A discarded reply cannot enter the conversation.
The existing worker lifecycle still owns its resources until cleanup completes.

**Deliver:** after Windows rollout, try an interrupted conversation on the
installed Web client. Confirm which question is shown, whether the receipt
accurately reports its outcome and whether the user can continue earlier work.
Exercise the exact scope changes and result-source rechecks on that build.

##### 3. Complete the reviewable story path

The local build carries selected frames across result pages and can recover
them after reloading the same tab and reopening the conversation. Chapter
choices in the two review workflows let the author keep original text or use
suggestions while retaining explicit control over the save.

**Deliver:** try the selected-frame and chapter review journeys on the installed
Web client. Prepare one requested story for family review using the qualified
runtime. Record which names, facts and wording the reviewer accepts or revises,
along with the original and the exact proposal. Track further quality work
against representative reviewed stories.

##### 4. Check usefulness with the household before widening scope

After the software paths above are reviewable, invite a bounded family trial of
those same tasks on the intended client and library. Capture the user's task
outcome, correction/retry, whether the cited material was the right memory, and
whether a suggested story change preserved the family's meaning and voice. Use
the findings to choose the next slice. Keep phone, TV, Web, local tests, service
delivery and physical use as separate evidence; do not infer acceptance from
another client's release or a successful API request.

Grouped browsing remains a separate capability: explain how page-local
similar-photo suggestions, library-wide stacks and activity/shared-memory
groups differ, and report source/coverage for the group actually shown. Resume
that work when a concrete import, grouping or device journey needs it. Investigate
caption work only from a current, attributable failure; historical counts are
not a current backlog.


### Superseded maintained priorities through October 25


**October 25 delivery priority:** complete the existing photo-grouping path and
its paired client experience. The [delivery checklist](PHOTO_STACK_DELIVERY.md)
separates implemented source from private-copy qualification, live schema/index
activation, recurring refresh, Web/APK delivery and family acceptance. Preserve
the current search and AI work. Search timings are advisory diagnostics for this
product milestone; older frozen thresholds/results remain unchanged, and access,
data, resource and owned-cleanup checks still apply. TV grouping and missed-pair
calibration remain explicit product work rather than assumed delivery.

**October 20 local-agent plan, source only:** the
[household AI revision](LOCAL_AGENT_DEVELOPMENT_PLAN.md) targets several
independent family conversations with bounded shared inference scheduling.
Workflow-specific capabilities replace a permanent three-tool product ceiling;
the PH-A1 v1 fixture is preserved. Evaluate selected-source story preparation
against existing drafting before committing to a general runtime. Provider
qualification, source implementation and deployment remain distinct; existing
upload/indexing priorities below are unchanged.

**October 20 search release and next work:** [Guarded bilingual search](SEARCH_RELEASE_2026-10-20.md)
is merged in PR #101 and API/Web source `b170a97` was deployed and verified.
Exclusion/strict-condition admission and clarification recovery have shipped;
**semantic search remains OFF**. Next qualify multilingual visual relevance
(including vague, contrast, absence, count and relationship cases), report refused
requests separately from ranking quality, and verify translation meaning before
any semantic activation proposal. In parallel, audit authorized reviewed-person,
capture-date/video-date and text coverage. Family/device acceptance and Shanxi/Jin
dialect/ASR quality remain separate gates. Merged Android changes require their
own later APK; this release preserved phone v74 / TV v30.

**October 20 next increment:** [Library-wide indexed stacks](LIBRARY_PHOTO_STACKS.md)
are implemented in source, including consistent collapsed pagination, private
saved covers/separations and a CPU refresh entry point. Their initial source/CI
integration is included in PR #101. PR #102 adds the [guarded migration and
one-sweep host](PHOTO_STACK_OPERATIONS.md) and is merged. Its pinned candidate passed a
Windows-private copy rehearsal and native controller qualification, but the live
rollout stopped before migration; the existing A0 services were restored. A new
guarded rollout and selected-library refresh require a separate coordinated Windows
window. The search release did not activate library-wide grouping.
Family burst-quality, Samsung acceptance and any later APK publication remain
separate gates; this source-integration checkpoint does not claim live activation.

**October 21 local Web refinement:** Expanded stacks have a bounded contact sheet,
one shared heading and collapse control, keyboard focus return and sticky-navigation
clearance. Both legacy and indexed-gallery browser journeys are the local gate.
Android and live Web delivery remain separate from this source increment. Windows
qualification/deployment waits for the other session's indexing work to clear.

**October 19 delivery:** [similar-photo stacks](SIMILAR_PHOTO_STACKS.md) add
conservative, page-local suggestions from existing perceptual hashes and capture
times, with a stricter same-upload fallback for undated photos. Web and phone
controls preserve every original and the complete viewer sequence. This is a
live API/Web release, retained in the current phone v74 HTTPS OTA release. Whole-library
indexing and saved cover/separation preferences are now a separate source
increment above; native activation and family visual calibration remain open.

The separate [upload-preparation read](UPLOAD_PREPARATION.md) is also in the live API;
Web and [phone v74](../clients/android/docs/PHONE_V74_RELEASE_2026-10-20.md) now deliver
negotiated, expandable stage labels. Native and independent HTTPS delivery passed
on October 20; physical upload and signed-in family acceptance remain outstanding.
Do not label previews or video playback ready from task completion alone.

**October 18 API/CPU qualification:** the [R5 native synthetic trial](API_CPU_OVERLAY_QUALIFICATION_2026-10-18.md)
passed its Job-proof startup, 132 API tests, three `a0` journal tests, five invitation
checks and 20 CPU tests. Independent native result readback and nine-task/fifteen-file
preservation checks passed. The candidate’s Windows contention fix returns retryable 429.
The live API was separately updated with a newer search overlay before this trial;
retain that overlay when composing the next rollout candidate. This operation did
not switch an API or worker, open family data, migrate a database or publish OTA.

**October 18 follow-through:** [the selected batch's captions are complete](CAPTION_PROVIDER_RECOVERY_2026-10-18.md):
17 generated results and completion receipts, unchanged original hashes and 34
decoded previews independently verified. Next prepare the general API/CPU fixes
for reviewed rollout, then persistent provider/scoped processing and visible
per-asset preparation evidence. Family UI and caption-quality review remain
separate from the completed backend operation.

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

Earlier delivery context after the **October 17 phone v70 and October 16 API/Web deliveries**. [Features](FEATURES.md)
lists existing capabilities, [Project Status](PROJECT_STATUS.md) records current
release and runtime evidence, and [the architecture review](ARCHITECTURE_REVIEW_2026-10-14.md)
records maintainability findings. Dated implementation and delivery history is
preserved below.

PR #47 delivered the Android chapter family-memory chooser in phone v65; PR #48
merged bilingual search clarification. At the phone v66 checkpoint, API/Web
source `f476c5e` was live. Phone v67 (`0.67-voice-reading`) was then signed and
published with its original certificate and icon. A separate API/Web cutover
deployed source `88de08e` at 16:12 Beijing time on October 16. Its stopped-writer
backup and native/HTTPS readback passed, the five writer workers were restored,
and schema `a0c9d2e4f817` and configuration bytes were unchanged. Phone v67 was
installed and launched on a Samsung phone; real voice and family acceptance
remain open. TV OTA remains v30, with v31 source unpublished. See the
[v67 release record](../clients/android/docs/PHONE_V67_RELEASE_2026-10-16.md).

Phone v68 (`0.68-voice-recovery`) was signed and published, with clearer
Chinese/English recognition/request/playback recovery guidance. The original
certificate, icon and configuration are preserved. Windows and independent Mac
full HTTPS APK verification passed. Its publication preserved API/TV bindings;
no physical v68 install or real audio trial occurred. The separate search
session deployed API/Web `54394ed` after `88de08e`; later main is still source.
See the [v68 delivery record](../clients/android/docs/PHONE_V68_RELEASE_2026-10-16.md).

Phone v69 (`0.69-upload-recovery`) is now signed and published. It preserves
folder/file selections through covered session recovery, bounds an OFFLINE
session-GET retry, explains rejected batches and keeps upload/network consent
explicit. All five CI jobs, 1,095 live-core cases, nine native synthetic cases,
configured build/lint and full Windows/independent HTTPS readback passed.
The APK input source was unchanged by a later JVM test-timing correction.
Real Samsung folder upload is unconfirmed; the user has not retried yet.
See the [v69 delivery record](../clients/android/docs/PHONE_V69_RELEASE_2026-10-16.md).

Phone v70 (`0.70-import-status`) now delivers the unified import workspace:
direct entry, compact summary, independently folded batches, committed byte
progress and truthful current receipt/review/library labels. All five final CI
jobs, configured release build/lint, original-certificate signing and full native
Windows/independent HTTPS readback passed. Preview/playback readiness remains
unconfirmed by the unchanged history API. API/TV bindings stayed unchanged;
physical Samsung use remains open. See the
[v70 release](../clients/android/docs/PHONE_V70_RELEASE_2026-10-17.md).

Phone v66 delivers [reviewed adoption of a chapter proposal](PHONE_STORY_PROPOSAL_ADOPTION.md)
into an unsaved existing story. The proposal-adoption source qualification
recorded 74 focused JVM checks, eight QA-emulator journeys and six inspected
Chinese/English 150% renders. Provider/model story generation remains off. The
synthetic 9B cold-capture sample took 80.422 seconds and has not had human
quality review; see the [story trial record](STORY_MODEL_TRIAL_2026-10-16.md).

PR #54's Android scene-search controls were following source after the fixed v66
APK and are included in phone v67 with server capability negotiation. Scene
search remains default-off; no scene provider or story-generation model was
activated by the phone or API/Web releases.

## Device acceptance alongside search qualification

Use the published phone v74 for the remaining physical upload/voice/search trials.
If a current authorized batch still needs recovery, check its receipt and resume
that batch rather than reselecting a folder whose server receipt is already
complete. Receipt, assignment, queue release,
per-stage processing and visible previews remain separate acceptance steps;
the earlier dated batch records are not a current processing inventory.

Follow the [import/folder-upload trial](../clients/android/docs/PHONE_V70_TEST_GUIDE_ZH.md)
for a genuinely new upload: picker return, bounded recovery and explicit Retry,
reviewed destination/count/size, metered-network consent and Start. Do not create
duplicate transfers to repair a processing failure.

Using v74, also run the retained v68 recovery/voice continuation trial on the physical
phone, then compare the served Web experience. Separately run owner/member acceptance journeys for
the delivered bilingual search clarification, v65 chapter-source chooser and
v66 proposal adoption. Confirm source attribution, explicit
transcript/original review, proposal and title choices, unsaved editor behavior,
save/reopen and large-text usability. Keep search relevance, physical
interaction and family acceptance separate from CI, APK and HTTPS evidence. Do
not infer family acceptance from publication or emulator journeys.

## Follow the receipt-selected caption trial

The [new caption lane](../server/docs/security/RELEASED_CAPTION_WORKER.md) has
transaction, provider and shared-policy source with generated-media/HTTP checks.
Its extracted package [passed native qualification](NATIVE_CAPTION_QUALIFICATION_2026-10-18.md),
including an explicit Job proof and ten generated-data cases. A subsequent bounded
existing-provider trial [finished all 17 selected captions](CAPTION_PROVIDER_RECOVERY_2026-10-18.md).
Prepare persistent startup and scoped processing of future released batches with
separate resource/lifecycle qualification and operation authority.
The generic legacy worker remains incompatible with the current parallel lanes.
Do not reset completed work or use downloaded comparison models implicitly.

## Delivered preparation evidence: physical acceptance remains

The [import workspace](PHONE_IMPORT_STATUS.md) reuses the existing upload queue
and account-owned history. The live [preparation endpoint](UPLOAD_PREPARATION.md)
and delivered Web/phone v74 distinguish receipt, library approval, processing
and unverified media availability. Details are folded by default and refresh
only after explicit history reads. Older-server/error fallback preserves receipts;
stale account/library/page responses cannot repopulate protected details.

Source checks, Chinese/English large-text inspection, merge and API/Web/phone v74
delivery have passed at their dated release checkpoints. **Next gate:** validate a real
Samsung upload through receipt, processing and gallery/video opening. Finished
tasks alone never establish preview or playback readiness. Do not add a second
queue or repeat an upload to recover derived processing.

## 1. Accept the delivered experience

Use the [v65 chapter-source guide](../clients/android/docs/PHONE_V65_TEST_GUIDE_ZH.md)
with owner and member accounts: choose and review an eligible source, preserve
unsaved links, save and reopen, remove a link, and confirm the original record
remains. Use the [v66 proposal-adoption guide](../clients/android/docs/PHONE_V66_TEST_GUIDE_ZH.md)
to check current suggestions, explicit chapter/title review, import into the
unsaved editor and explicit save. Also run the still-relevant [voice/reading trial](../clients/android/docs/PHONE_V60_TEST_GUIDE_ZH.md)
for saved-section playback, Pause/End, account/library change and recovery.
Complete TV v30's physical named-library and playback check when the
desktop/projector is available.

**Exit:** device version and scenario-specific observations/receipts, including
Chinese clarity and large-text/remote usability. Source/emulator results and
publication remain separate from family acceptance.

The delivered October 15 source adds a collapsed Web **Last turn timing** summary
for four client-observed stages. It appears only after confirmed playback and
the next microphone is ready, and clears on interruption or scope change. It
does not add a request or claim provider latency; the [timing note](VOICE_TURN_TIMING.md)
records the synthetic browser evidence and completed phone label checks. Web
gallery thumbnail failure now has an explicit localized fallback; protected
phone previews and optional Home TV publication retain their separate access
and delivery boundaries. Real ASR/TTS latency, physical listening and family
acceptance remain in the trial above.

## 2. Make assistant reading and conversation fluid

Phone **v67 / `0.67-voice-reading`** is delivered with the original certificate
and icon, native package/signature/alignment checks and complete Windows plus
independent Mac trusted HTTPS readback. Its [release record](../clients/android/docs/PHONE_V67_RELEASE_2026-10-16.md)
keeps the signed artifact, source and physical/family acceptance separate.

The delivered phone adds exact [spoken Pause/End](VOICE_SESSION_SPOKEN_CONTROLS.md)
and an explicit **语音继续** choice after completed saved-section playback.
One “继续朗读” requests one next segment; owned successful completion alone
can reopen listening. The final segment pauses with the microphone off. Exact
source/progress selection survives permission handling; Pause/End, lifecycle
and scope changes clear intent. Resume returns to voice search. The mode keeps
microphone and playback separate; later chapters and spoken interruption of playback
remain future work.

The paired [Web continuation](ASSISTANT_SEGMENT_READING.md#web-voice-continuation-october-16-following-source)
source is retained in API/Web `54394ed`, which passed Windows candidate-only
qualification (12 assistant, 12 oral-history and 40 planner assertions) and was
deployed at 17:20 Beijing on October 16. Optional intent and scene providers
remain off; new redaction-boundary source still needs installed-model measurement.
That synthetic qualification is not a real voice trial. Use the
[v67 test guide](../clients/android/docs/PHONE_V67_TEST_GUIDE_ZH.md) on the
installed phone and served Web. Real ASR/TTS, latency, owner/member and family
acceptance remain open ahead of broader narration or microphone/speaker overlap.

Add bounded chapter narration/continuation with explicit progress and resume,
source citations, current story/book/chapter revisions and robust cancellation.
Reuse the existing manual chapter reader's guards; do not duplicate playback
ownership or make local completion navigate without a current user intent.
Measure capture/ASR/processing/TTS/playback latency before streaming or speaking
interruption. Keep microphone consent and Pause/End visible; qualify echo and
audio-focus handling before permitting microphone/speaker overlap.

**Exit:** current-source segment identity and resumption, no replay after recovery,
Chinese/English enlarged UI checks, latency measurements and physical speech
acceptance. Scope/default behavior and legacy clients remain explicit.

The later source round compacts reading controls and follow-up labels, adds
explicit composer shortcuts, preserves user focus during delayed reload recovery
and exposes TV preview retry directly in the gallery. These phone/Web changes are
delivered in v60; TV preview retry remains an unpublished v31 source candidate. Physical acceptance remains separate.

## 3. Improve grounded family storytelling

The guided first-story Web flow is implemented in source commit `259c178`.
Native phone parity adds staged selection, wording/dictation and a literal draft
review, while keeping the full editor available. Both reuse protected outline,
source and immutable-save/retry contracts. They retain one shared narrator
statement without copying it into every photo's original memory.
See the [Web contract](STORY_FIRST_GUIDE.md) and
[phone tutorial](../clients/android/docs/PHONE_FIRST_STORY_GUIDE.md).
This guide is now delivered in Web and phone v61, with full Web and seven
final-source emulator journeys verified. Family/device acceptance remains open.
Search v2 client integration subsequently shipped in v62.

The v63 release delivers [explicit private device drafts](STORY_DRAFT_RESUME.md)
on Web and phone, with encryption, account/library binding, fresh-access checks,
explicit deletion and exact uncertain-save recovery. The API/Web switch and
original-certificate phone HTTPS publication are verified. Restart,
changed/revoked sources, quota/corruption and bilingual large-text fixture checks
pass; installed owner/member acceptance remains. Web and phone v64 now deliver
an explicit [chapter-opening title shortcut](CHAPTER_OPENING_TITLE.md) for new
stories, including reviewed dictation and private drafts. It takes literal
chapter text and preserves a manual title until adoption. The delivered
[proposal wording review summary](STORY_PROPOSAL_WORDING_REVIEW.md) compares
chapters against the current saved revision and can focus on different prose
while keeping references/questions available. Generation remains off.

The following source-only [companion contract](STORY_COMPANION_GROUNDING.md)
requires an answer to cite available evidence, or request clarification when
context is insufficient. Invalid output is sanitized and not retried. Its
focused 64 tests/70 subchecks pass; it is not in frozen v64. Then qualify grounded
source-linked title/narrative suggestions; ordinary draft saving does not activate
providers or turn original family words into generated facts.

A following source-only [offline review workspace](MEMOIR_QUALITY_REVIEW.md)
puts captured story/title/chat wording beside its original sources and current
rubric, without scoring or activating a model. The capture runner independently
validates narrative/chat output before retaining it, including the cited-answer
contract. The focused 79-test/104-subcheck cohort and five generated browser groups
pass. Next run one separately authorized bounded synthetic provider capture and
perform human source/coherence review; fixture pages are not model quality evidence.

The synthetic corpus now has eight cases, including cross-event visual
similarity and separate subject/speaker/uploader attribution. Its planner and
canary contract checks do not establish model output quality. Next add an
explicitly approved family quality corpus for titles,
attribution, multi-photo activities, essay/chronicle/memoir forms and conflicting
contributions. Preserve original words/audio, source IDs and uncertainty; suggestions
stay reviewable. Narrative, polishing and title roles keep independent contracts.
Qualify a provider/profile and a compatible schema/backup/recovery plan before
activating generation, title suggestions, editorial or editions.

**Exit:** source-faithful proposals and measurable family/editorial quality,
explicit adoption and no unsupported factual propagation. A newer/larger model
is not a substitute for those checks.

## 4. Activate adjustable memory grouping carefully

Use capture-time evidence and qualified image similarity as candidates; keep
filename/download/received dates labeled as weaker hints. A shared original note
must remain one attributed source with reviewed links across the selected cohort.
Manual adjustment, current membership, withdrawal and restore replay remain required.
Groups/vector identity need the prepared schema and native lifecycle gates.

**Exit:** source/model/preprocessing identity, stable review/edit behavior, deletion/
restore qualification and family confirmation of suggested grouping. No silent
copy of a memory into unrelated photographs.

## 5. Make the open-source stack maintainable and deployable

- Extract reviewed private release/recovery logic into generic, fail-closed public
  controllers using synthetic fixtures and selected private manifests.
- Replace scattered dated readiness claims with the maintained status/feature
  map and capability/schema acceptance profiles; preserve strict client negotiation.
- Extend typed provider wiring for face/embedding roles only with complete identity,
  resource, shadow comparison and migration/reindex evidence.
- Remove Home TV's interactive-session dependency through a separately qualified
  operator plan; preserve its publication and LAN access boundaries.
- Keep one writer per artifact, portable paths, original signer continuity, paired
  multi-store backups and no weights/secrets/household data in Git.

**Exit:** a clean-checkout synthetic release/recovery rehearsal, clear installation
and rollback instructions, reviewed provider manifests and reproducible source
checks. Live service/task changes, migrations, signing, publishing and legacy
repository retirement still need their operation authority.

October 15 source now adds a portable read-only [API package inspector](API_PACKAGE_INSPECTION.md).
It binds the entire canonical archive to reviewed local Git blobs and a fixed
hash, with generated corruption/path/race checks. It does not extract, execute,
deploy or replace native runtime qualification. Public signing and live cutover
controllers remain later work.

## 6. Build the family memory hub

The [family memory hub design](FAMILY_MEMORY_HUB.md) adds person/event-centered
oral-history projects: long accounts recorded in resumable bounded sections,
several relatives contributing with attribution, and reviewed chapters/books
that can be read alongside original voices and media. This is future work;
current short contributions do not provide a long recording transport.

Start with subject/account/speaker identity and consent boundaries, durable
section receipts, interruption recovery and complete source citations. Then
qualify a multi-speaker editorial pilot before activating automatic stitching.
Manual links and revisions remain available throughout. The separate project
introduction uses fictional examples/cartoon illustrations, never family media.

**Source progress:** the [intake foundation](ORAL_HISTORY_INTAKE_FOUNDATION.md)
implements bounded ordered WAV sections and exact receipts with generated
reopen, concurrency and rollback evidence. The explicitly enabled Web
recorder resumes unfinished sessions and plays author-owned completed sections
on demand. Standard configuration leaves it off. Withdrawal, journal replay
and the internal V3→V4 writer-fenced upgrade primitive have local tests.
Operator and native upgrade qualification, production admission, erasure and
the physical client pilot remain open.

October 15 source work implements author-only retained-source withdrawal and
V4 journal prefix replay with generated fixtures. Qualify an operator upgrade
controller, native admission and permanent erasure before exposing the long
recording transport. See [withdrawal](ORAL_HISTORY_WITHDRAWAL.md).

The source now includes the internal V3→V4 upgrade primitive with writer-fence
and final revalidation tests, plus a [five-group / twelve-case generated rehearsal](ORAL_HISTORY_QUALIFICATION.md)
covering durable section receipts, populated legacy preservation, withdrawal,
older-prefix replay and interrupted paired commits. The frozen v59 archive
retains its four-group / ten-case proposal. It does
not yet include an operator upgrade controller, native upgrade qualification or
live migration.

Reader polish now includes visible Web source-check/retry state and ephemeral
phone manual-narration segment progress. Assistant full-chapter continuation and
physical audio quality remain open; see [reader UX](READER_PROGRESS_AND_SOURCES.md).

**Exit:** accepted recording sections survive retry/restart; conflicting accounts
retain their speakers; proposed prose is faithful and adopted explicitly;
permissions and source-withdrawal/restore tests pass before family use.

## Delivery discipline

Work in bounded slices and keep one main development repository. Local source,
CI, packages, live services, installed clients and physical/family quality are
separate gates. Do not republish or activate an optional feature as a side effect
of editing documentation. Historical video errors need independent sources or a
separately reviewed salvage plan; resume only unfinished conversion work.



## October 14 delivered: conversational story actions

The [fluid assistant design](ASSISTANT_FLUID_EXPERIENCE.md) connects voice, chat,
current numbered story cards and protected readers. Local work adds negotiated
“读第二个故事” and “打开第一个故事” actions, ambiguity that retains the displayed
list, and cancellation guards. The [fixed v58 candidate](../clients/android/docs/PHONE_V58_RELEASE_CANDIDATE_2026-10-14.md)
passed Windows synthetic qualification and its API/Web source is now deployed.
[Phone v58 is signed and published](../clients/android/docs/PHONE_V58_RELEASE_2026-10-14.md);
TV OTA stays v30. Physical installation and family acceptance remain pending.

Following priorities are chapter progress/continuation, measured latency and
qualified speaking interruption, then grounded storytelling and family quality
review. New providers and live editorial/grouping activation remain separate
qualification and operation gates.

## October 14 delivered: saved-memory opening speech and followups

The earlier delivery served API/Web source 4b69844 and published phone **v57**
on Windows HTTPS OTA; it is superseded by v58 above. It includes v56 followups and explicit **朗读开篇** with
preparation/playback/Stop, fresh-source guards, microphone interruption and
enlarged-text layout fixes. Original icon/certificate and TV v30 are preserved.
Native qualification, stopped-writer backup, guarded recovery, eight running
tasks and independent complete HTTPS APK verification passed. See the
[delivery record](../clients/android/docs/PHONE_V57_RELEASE_2026-10-14.md).

Next priorities: family phone/member voice acceptance, an explicit voice intent
for reading the selected opening, then bounded full-chapter/multi-chapter
listening with progress, citations and cancellation. Evaluate grounded story
quality separately from release and service health.

## Opening-speech source and prior qualification

The [implemented source](ASSISTANT_SAVED_MEMORY_READING.md) resolves current
story openings and memoir introductions for bounded local TTS, revalidating the
full source cohort before and after synthesis. Private replies keep generic
wording. It is outside fixed v56. Web and phone now provide explicit one-shot
controls with Stop, fresh-result guards and no automatic listening restart;
phone v57 is [delivered](../clients/android/docs/PHONE_V57_RELEASE_2026-10-14.md). Local acceptance is recorded in Development.

Next: complete family acceptance for delivered v57, then add a separately reviewed
voice intent for reading the selected opening. Full-chapter/multi-chapter
listening needs bounded segments, current citations, progress and cancellation;
source-grounded conversational storytelling also needs family quality review.

## Fixed v56 candidate: saved-memory conversational followups

[Followups](ASSISTANT_SAVED_MEMORY_FOLLOWUPS.md) let current saved-memory results
answer “介绍这些回忆”, “第二段回忆讲了什么” and “有哪些章节”. Web and phone
show ordered source cards and draft-only suggestions. Typed and foreground voice
requests bind the same current completed result; old history stays inert.
Source wording is transient, generic replies retain the existing private policy,
and no model or schema change is introduced. Phone v56 is [built and qualified on Windows](../clients/android/docs/PHONE_V56_RELEASE_CANDIDATE_2026-10-13.md).

This fixed candidate followed v55 and is now included in v57. Family voice/reader
acceptance remains open. Later work: richer grounded conversational
narration and evidence-backed story quality, with separately qualified providers.

## October 13 saved-memory reader delivery

API/Web source `c65528a` was served and phone v55 was published on Windows HTTPS
OTA with the original icon and certificate. Fresh search cards explicitly open
protected story/memoir readers after stopping voice and revalidating sources.
Native qualification, backup, eight running tasks, preserved ASR/TTS/OCR and
complete APK verification passed. TV remains v30. See the
[delivery record](../clients/android/docs/PHONE_V55_RELEASE_2026-10-13.md).
Physical owner/member and phone voice acceptance remain open.

## October 13 voice presence delivery

The [voice presence UI](ASSISTANT_VOICE_PRESENCE.md) is served in API/Web source
`52c4c81` and published as phone v54 with the original icon and certificate.
Native qualification, backup, restored workers and full APK readback passed;
TV remains v30. See the [delivery record](../clients/android/docs/PHONE_V54_RELEASE_2026-10-13.md).

Next: owner phone update and actual listen → reply → listen acceptance, including
visible microphone states, Pause/End and foreground interruption. Continue
saved-story/memoir retrieval with visible evidence and portable release tooling
after this device check; fixture and publication checks remain separate evidence.

## Earlier October 13 grounded voice delivery

API/Web source `5f92b94` was live; phone v53 was published with the original icon
and certificate. Native full APK and independent Mac complete range verification
passed, five upload workers were restored, and ASR/TTS remain running. TV remains
v30. The earlier v52 package stays unpublished and preserved. See the
[delivery record](../clients/android/docs/PHONE_V53_RELEASE_2026-10-13.md) and
retain separate device acceptance evidence.

Next: verify family phone updates and actual listen → reply → listen behavior;
then improve retrieval across saved stories and memoirs with visible evidence,
and make the Windows release tooling portable with executable preflight checks.

## Earlier October 13 private conversation continuation plan

The source and runtime pins in this roadmap are dated evidence. A read-only
native snapshot at 2026-10-13 13:00 Beijing verified phone OTA v51 and API
source `7daf740`; it does not show the new local narration as deployed.
The existing phone v52 candidate remains pinned to source `7f8d92b` and pending
publication. The local narration implementation described below is outside
that immutable candidate; its delivery remains pending.

The [server-owned turn contract](PRIVATE_ASSISTANT_TURNS_V1.md) now has local
implementation for an isolated schema-v2 request ledger, revision-bound search
context, account/library ownership, idempotent request recovery, fixed retention
and response-language preferences. Web has conversation selection, complete
recent-history text, GET-only recovery, and explicit deletion. The phone SDK and
coordinator are wired behind the existing assistant capability, with a separate
private conversation panel. Explicit “继续聊天” and “在这个对话中语音聊”
continue the same private thread through central text or foreground voice;
recoveries pause without replaying audio or navigation. Installed v50 remains
the package version in the earlier delivery note; a later read-only snapshot
verified phone OTA v51. These dated package records are separate from the current
source candidate.

[Conversation labels and older-history paging](PRIVATE_ASSISTANT_HISTORY_V1.md)
now add explicit full-text page reads at a fixed thread revision, ephemeral
first-question labels, and history access while discovery is unavailable.
Concurrent updates require explicit reload without losing a draft.

Current qualification and delivery gates are recorded in Development. These
changes do not publish an APK, create a Windows conversation database, or change
the live API. In the dated native snapshot above, phone OTA v51 was verified;
TV v30 remains the last recorded TV package. Neither statement is a live check
performed by this roadmap update.
The phone management panel now starts compact, preserves readable history and
explicit text/voice continuation, and expands management locally; the generated
19-case 150% simulator cohort and a focused composer-limit rerun passed. This UI
source is outside the pinned v51 candidate at `3a56870`, and no new signed APK
has been made.

The next slices are:

1. Complete the private conversation release-package/native qualification,
   preserving account/background erasure and v1 compatibility.
2. Qualify and deliver the implemented bounded narration of current ordered
   results under the [voice reliability contract](ASSISTANT_VOICE_RELIABILITY.md).
   Local source now supports result introductions and recorded-date follow-ups,
   with source revalidation after TTS and no schema, route, provider or
   preference-negotiation change. Native listening and family feedback remain.
3. Prepare explicit Windows private-store provisioning and an exact API/phone
   release with rollback; runtime activation and publication retain their gates.
4. Add grounded story/album/memoir tools and richer spoken replies only after
   local provider qualification; then evaluate real family conversation quality.
5. Evaluate the delivered private thread experience with real family questions,
   including phone interruption/recovery and language clarity.

## October 12 central personal assistant

The owner approved [拾光助手](PERSONAL_ASSISTANT.md): a central phone/Web chat
workspace, visible media/story cards and private per-user experience. One explicit
foreground Start authorizes read-only listen → reply → listen until Pause/End;
saving or changing family material retains a separate reviewed confirmation.
The synthetic [interactive prototype](assistant-design/prototype.html) was reviewed.

Phone v48 saved memoir editing has been signed and published to phone HTTPS OTA;
Windows and independent Mac complete-download checks passed. TV OTA remains v30.
See the [v48 delivery record](../clients/android/docs/PHONE_V48_RELEASE_CANDIDATE_2026-10-12.md).
Installed-phone and family acceptance remain pending.

The first workspace/voice source slice and isolated storage foundation have
local qualification recorded in [Development](DEVELOPMENT.md#october-12-central-assistant-foundation).
Phone v49 is published on HTTPS OTA; native and independent complete downloads
passed. The Web workspace is served after its separate API-action switch; native and
independent HTTPS checks passed. Owned history/preferences APIs are now source-qualified,
default-off and not deployed.

Phone v50 is now signed and published on phone HTTPS OTA, restoring the original
user-approved artwork and distinguishing update outcomes. Native and independent
complete download checks passed; installed-phone acceptance remains open. See
the [v50 delivery record](../clients/android/docs/PHONE_V50_RELEASE_CANDIDATE_2026-10-12.md).

Remaining implementation follows these layers:

1. Complete family acceptance of the delivered phone v49/Web workspace and
   foreground voice retrieval using the existing protected v1 contract. Its
   speech capability reads result counts;
   clarification and unsupported replies pause for review.
2. Integrate server-owned turns and client continuation with the qualified private
   thread/preferences APIs; admit separate storage explicitly, keep 30-day exchange
   retention and apply only supported presentation preferences.
3. Local grounded understanding, evidence-backed archive questions and typed tools
   for stories/albums/memoirs. Model and provider qualification precedes activation.
4. Reviewed proposals and explicit personal memory; contextual story handoffs,
   richer spoken replies, cross-device continuation and opt-in TV presentation.

The design approval authorizes development, not an unqualified runtime switch.
No conversation database, new provider or autonomous writing is activated by a
source build. Continuous capture is foreground-only and always visibly stoppable.

## October 12 conversation and reading follow-up

The phone [story/memoir history](PHONE_MEMORY_CHAT_NAVIGATION.md) now has a direct
latest-message action and guards detached page controls (`7d7b1ef`). Four
bilingual large-text simulator journeys passed, preserving unsent words and
explicit voice/submission boundaries. Explicit original memoir chapter/story
selection now brings its heading into view (`1094890`); the two contents and
three affected narration journeys passed. [Assistant result compatibility](ASSISTANT_RESULT_COMPATIBILITY.md)
at `c566ded` repairs seven-field server result decoding and labels optional
filename/received dates, with parser, protected transport and bilingual emulator
checks. Signed phone and served delivery remain separate.

The [full-conversation continuation](MEMORY_CHAT_CONTINUATION.md) slice now has
backend, Web and phone source implementations. The allowlisted
`memory_conversation_full` discriminator (`e042544`) keeps other 429s distinct.
Web `54f323b` and phone generated checks preserve old history and rejected words,
reuse one uncertain creation request, verify fresh history and leave the new
draft editable until Send. The complete backend profile passed 1,210 tests and
692 subtests, and all 19 Web suites passed with unchanged source snapshots at
`a1c6e94`. Four bilingual phone continuation journeys passed at 150% text size;
served Web, signed phone and family conversation quality remain delivery gates.

[Creating a phone memoir](PHONE_MEMOIR_COMPOSITION.md) from existing saved
stories is accepted at `e157679`. It supports readable-story selection, ordering,
an optional reviewed voice introduction, exact uncertain-save retry and explicit
opening of the fresh protected result. The 161-case core cohort and four
bilingual enlarged-text composer journeys passed; six shared dictation journeys
also passed. Opening the composer starts no model work or narration.

The visual phone shelf is accepted at `61847c7`, with protected covers, opening
excerpts and accessible reading actions. Its 125-case core cohort, two bilingual
150% shelf journeys and nine affected reader/composer journeys passed. Web
`a6bae31` guards obsolete shelf cards and delayed detail/denial responses;
30 focused browser checkpoints passed, including conversation-hint retention.

[Reviewed Web memoir introduction dictation](MEMOIR_INTRODUCTION_DICTATION.md)
is integrated at `bd8f6b6`, including shared microphone ownership, current-form
story ordering and bounded introduction review. Generated Node UI and adapter
checks passed; the recording correction at `cd87ab2` passed its focused browser
journey. Final complete-profile evidence is in [Development](DEVELOPMENT.md).
[Opening narration](MEMOIR_INTRODUCTION_NARRATION.md) is accepted at Web
`a8e8b47` and phone `6f140f8`, with 30 browser checkpoint groups and nine
opening/reader emulator cases passing. Enlarged bilingual renders were inspected.
Phone `a4507e3` reserves v47 for a new signed release after its private profile
and served capabilities are qualified. Following source qualification,
the next delivery gate is the complete release closure, then approved native
qualification and publication. At `263439c`, all 19 Web suites and the complete Android JVM/lint/debug
profile passed with unchanged source; nine opening/reader simulator cases and
bilingual enlarged-text inspection also passed. The public v47 release compiled
unsigned and unconfigured. The final phone narration correction at `466ada2`
also passed 28 simulator cases and the complete unchanged Android profile at
`0548d8c`; its rebuilt unsigned APK supersedes the earlier package. Family story
quality and time/similarity group boundaries still require real feedback.

## October 11 adjustable shared-memory groups

Capture-time and qualified image-similarity proposals now have a default-off
protected API and a Web photo-viewer editor. Groups retain original note IDs,
ordered media IDs, theme and sticky exclusions. Reads preserve the latest
original wording and author; no note or audio is copied into group history.
Users explicitly save and can adjust members and linked sources. Missing dates
and unavailable vectors retain manual selection; video grouping is manual.

Additive `e7c1a9d5b304` migration and companion approved-upload worker compatibility
are prepared locally. The six-hour/0.9 similarity rule is a heuristic awaiting
family calibration. See [the contract](../server/docs/security/MEMORY_GROUPS_V1.md).
The original implementation was checked locally; the later native qualification
evidence is listed below. The live feature is not activated.

Generated e7 upgrade and pre-/post-group backup restoration passed on Windows
at source `665bed5`, with independent source/database readback. This did not
make or restore a live backup. The subsequent `18eb1cc` native full-chain and
CPU/video companion canary also passed independent readback. Next delivery gates:
prepare the stopped-writer backup/restoration and compatible worker/API switch;
approve live migration and activation. Automatic suggestions separately need exact
prepared-vector profile/coverage and protected lookup qualification on Windows. The phone has a default-off group review/edit source implementation; its release and live API availability
remain delivery gates. Shared-source integration is now implemented locally:
reviewed group notes enter story and memoir evidence with their canonical origin
and byline, deduplicated for generation and chapter references. Source changes
invalidate stale saves/jobs; no note text is copied into saved source links.
See [the shared-source contract](SHARED_MEMORY_STORY_SOURCES.md).
The local source now implements [reviewed chapter source choices](CHAPTER_SOURCE_CHOICES.md):
authors can choose which notes and observations may inform each chapter,
including none. Narrative, conversation and title context honor this explicit
policy; legacy stories retain their existing behavior. Web and phone source controls
have passed their focused browser/emulator checks. The complete backend profile
passed 1,208 tests and 687 subtests at `d0d8a34`; newer client qualification and
delivery remain separate. [Spoken chapter writing](STORY_CHAPTER_DICTATION.md)
is implemented locally in phone and Web with explicit transcript review; the
full 19-suite Web profile passed at `5991695`.
[Saved phone story editing](PHONE_SAVED_STORY_EDITING.md) is implemented at
`6e3bfc8`, preserving accepted family-memory links and unsaved words through
failed conflict reloads. [Phone reading continuity](PHONE_STORY_READING_CONTINUITY.md)
now offers an explicit resume after a fresh authorized read, with encrypted local
location metadata. [New chapter arrangement](STORY_CHAPTER_ARRANGEMENT.md) lets
authors split and merge reviewed new drafts in Web and phone, retaining media
order and original sources. Family feedback on suggested group boundaries and
longer-story composition remains a following product gate.
The [Web source-conflict recovery](WEB_STORY_SOURCE_REFRESH.md) now renews a
reviewed new draft's references without replacing its manually arranged chapters
or mounted text controls. It requires fresh source review before another save;
29 focused generated browser checkpoint groups passed at `acb9036`.
The phone source at `b3ddd57` completes [album-to-story selection](PHONE_ALBUM_TO_STORY.md),
so an existing ordered album can prepare a story without selecting every moment
again. The complete Android source profile and bilingual simulator journeys
passed; release and family acceptance remain separate from these checks.
The compact selection controls at `4ef7255` retain the visible selection limit
and fold secondary album/theme/language controls. [Memoir reading continuity](PHONE_MEMOIR_READING_CONTINUITY.md)
at `c3e2706` preserves an exact, encrypted location and offers it only after fresh
parent/child checks. [Explicit next-chapter narration](MEMOIR_NARRATION_CONTINUATION.md)
at phone `92b1285` and Web `ce2467c` extends listening within one story; finishing
alone does not advance or start another chapter. The phone complete source
profile passed with a 945-test report inventory, lint and debug builds.
These slices still require served/signed delivery and a family walkthrough.
Phone `a0fdbca` now adds collapsed original memoir contents and guarded direct
story/chapter selection, with nine generated emulator journeys and a complete
949-test Android report inventory. Web `210222b` adds scalable numbered media
captions and fences old media actions, with 27 focused checkpoint groups and
the complete 19-suite profile. The bilingual enlarged-text renders were
inspected; none of these source checks publishes an update.
Do not automatically publish private memories to Home TV.

### Guarded activation preparation

An October 11 read-only runtime query found the primary still at a0, despite
newer deployed source. The new guard therefore requires an explicit starting
revision and rehearses the complete additive a0→e7 chain, preserving every old
row and object while adding nine empty tables. Its generated interruption rolls
back the earlier editorial/edition steps as well as the partial identity step.
The companion canary exercises actual CPU and video worker CLIs on generated
media; portable tests mock native worker execution. The pinned API qualification
package contains the required worker closure. The new canary passed its approved
Windows run at `18eb1cc`; independent
readback verified all source hashes, the nine empty added tables, unchanged old
rows, exact queues and decoded previews. Live stopped-writer backup/restoration,
compatible worker/API switch and feature activation remain outstanding. See the
[guard and maintenance sequence](../server/docs/security/MEMORY_GROUP_SCHEMA_APPLICATION.md).

### Phone shared-memory review

The protected phone detail view has an explicit shared-memory entry. Users can
link current original notes, select related images, manually include videos,
change the theme, exclude suggestions and adjust existing groups. Suggestions
stay anchored to the original image; removing that anchor from an existing
group disables further suggestions until it is restored. Saves require a
review and confirmation; uncertain responses retain the same mutation for retry.
Account, library and background changes clear the editor and preview cache.
The feature is absent from anonymous Home mode and TV. See the
[phone contract](PHONE_MEMORY_GROUPS.md).

### Delivery preparation

A generated e7 upgrade/restore runner is included in the pinned API package.
It rehearses additive row/schema preservation, injected DDL interruption,
original note attribution and exact group retry, pre-/post-group backup restore,
and nonempty downgrade refusal. It has no live database/media arguments and
uses the existing bounded Windows Job controller. See the
[qualification contract](../server/docs/security/MEMORY_GROUPS_V1.md#generated-upgrade-qualification).
The generated runner passed its approved native Windows run at `665bed5`;
independent readback verified 180 source files, six generated databases and both
backup restores. See [the native result](WINDOWS_CPU_CHECKS.md#october-11-memory-group-native-result).
The subsequent native full-chain and CPU/video companion result at `18eb1cc`
is recorded in [the new native result](WINDOWS_CPU_CHECKS.md#october-11-full-chain-and-companion-native-result).
Installed model/vector qualification and live activation remain separate.
Phone version 46 is already
published from older source; the next group-enabled release needs a new version
and complete newly pinned private profile before signing or OTA publication.

## October 11 native qualification follow-up

The corrected package at `b8f103b` passed all three bounded Windows synthetic
vector cleanup/catalog cases: process interruption after quarantine linking,
older-primary restoration using the archived closure, and corrupt-quarantine
refusal. Independent readback verified 172 source files, the report digest,
private storage, database progress, expected vector names and unchanged generated
originals. See the [exact native result](WINDOWS_CPU_CHECKS.md#october-11-vector-catalog-native-result).
The earlier `1db984c` failure remains retained; its 294-character fixture path
has been replaced with a 246-character layout. The runner now checks legacy
path budgets before mutation and retains sanitized fixture failure receipts.

The next gates are additive schema/backup restore compatibility, independent
catalog backup coverage, the exact installed producer profile and interrupted
task reconciliation. Power-loss durability remains unqualified. Preserve the
capture-day story picker until the visual-discovery delivery gates pass.
No live database, model, worker or service was changed by this qualification.

## October 10 installed release and next gates

The protected API/Web release at `489460b` has passed Windows synthetic
qualification and live HTTPS asset, icon, OTA and anonymous-access checks.
A stopped-writer backup covered the main database and both journals; the schema
and existing feature settings were preserved. The five existing approved-upload
workers were restored with their task definitions unchanged. Phone v46 and TV
v30 remain the published OTA releases; the owner reports installing phone v46.
These checks do not establish a new family upload or conversational voice turn.

Home TV recovery remains pending an interactive Windows desktop session. The
small-model comparison has not produced an inference result: the GPU query
passes outside the supervised Windows job and fails inside it. Keep the existing
provider configuration until bounded native execution, exact GPU residency and
human Chinese story/voice reviews pass. Generation and title-provider activation
remain separate gates.

A read-only diagnostic confirmed the configured 24 GiB Job cap and observed
about 11.4 MiB peak Job commit, while the GPU query still returned an NVML
unknown error. This does not establish the cause: a rejected allocation can
fail without raising the recorded peak. No model inference passed, and no
resource limit or live provider was changed.

The shared-story foundation now has an optional immutable image-vector record
contract and a protected, bounded library-scoped reader. These are source-only
contracts with synthetic fixtures: there is no migration, route or picker
activation. An optional internal producer now connects the verified profile to
publication and exact task completion. It recovers prepared files before model
loading, preserves interrupted claims and skips completed profiles. Legacy
embeddings lack checkpoint and preprocessing identity and must not be promoted
by guessing those values. The V3 asset-withdrawal source contract now adds exact
content-free tombstones, atomic offline restore replay and receipt-bound
all-version cleanup planning. It preserves legacy journal digests and rejects
uncommitted primary status. No live format upgrade or physical erasure is enabled.
The optional filesystem executor now covers prepared publications and completed
artifacts with a committed manifest, checksum/identity checks and recoverable
no-overwrite quarantine claims. Original media and immutable metadata remain
retained; interrupted task reconciliation is separate. A private independent
catalog now preserves complete plans and can restore matching missing metadata
into an older primary after withdrawal replay. The generated qualification runner
checks process interruption and restoration; its bounded Windows CLI later passed
the three named synthetic cases at `b8f103b`. The next gates are additive
schema/restore compatibility, installed producer qualification and the protected reviewed
picker. See [vector erasure](VECTOR_ERASURE_LIFECYCLE.md).
Journal and actual-worker recovery pass generated
process-death tests;
installed producer recovery, power-loss qualification and actual vector coverage
remain open.
The source image worker now hashes the inspected checkpoint before and after
provider loading and after inference, and compares child receipts with the
startup probe. Receipts describe the realized supported OpenCLIP evaluation
transforms, source digests, package versions and vector dimension. These are
synthetically checked snapshots, not installed-provider qualification; they
populate the optional immutable table only through the internal opt-in producer,
which has no CLI activation switch. They do not backfill legacy rows.
The existing image worker now fences task completion and failure against the
exact claimed payload/start/retry fields. These are source changes; installed
workers still use their previously verified release. Preserve the current
capture-day picker until producer, lifecycle, native coverage and reviewed
picker gates pass.
See [activity grouping](ACTIVITY_GROUPING_DESIGN.md) and
[provider qualification](MODEL_QUALIFICATION.md).

## October 10 source delivery and reader refinement

PR #13 is merged after its pinned API, Android and Windows private-reader jobs
passed. Its conversation recovery, explicit transcript review, same-day story
picker and lifecycle fixes are reviewed source. Those changes are now included
in the installed API/Web source and published phone v46; family/device behavior
remains a separate acceptance tier.

PR #14 is also merged after four hosted jobs, including the new native Windows
CPU cohort. Its recording lifecycle, story readers and TV recovery are reviewed
source. PR #15 is merged at head `cd982a9` after all five hosted jobs passed,
including seventeen generated Web suites on the locked Ubuntu browser toolchain.
The Web job covers note-save, microphone startup, readers and story workspaces
without household credentials or media.

The reviewed reader slice adds a protected Web filmstrip and scope-bound phone frame
selection, with localized position labels, enlarged-text chapter controls and
explicit navigation. See [reader behavior](STORY_READER_NAVIGATION.md). Browser
microphone startup also rejects stale permission/context completions before
showing a recording or submitting audio. A new generated Windows CPU CI profile
checks database and source-package portability without private runtime data.

Current priorities remain: finish Home TV recovery when its desktop session is
available; evaluate real family uploads and voice turns; resolve bounded GPU
qualification; then qualify provider-backed title/story quality and persisted
visual identity before enabling similarity lookup. More source tests do not
close those installed-service or human-quality gates.

The installed `489460b` release preserves older assistant reading positions and
provides explicit localized latest-reply navigation. Memoir citation loading now
updates only its panel, preserving the focused title/intro form and composition;
revision and scope checks still fence delayed results. The portable
[video source recovery planner](VIDEO_SOURCE_RECOVERY.md) is included in ordinary
CPU checks. These changes do not start conversion, change originals, or replace
the installed-service and signed-release gates.

## October 9 development home and next slice

The [provider architecture](MODEL_PROVIDER_ARCHITECTURE.md) and offline model
catalog now identify thirteen source capabilities with isolated runtime and
versioned-output replacement rules. Actual selection still uses the existing
feature-specific configuration/worker arguments. The offline
[private deployment manifest](MODEL_DEPLOYMENT_MANIFEST.md) now validates declared
bindings, artifact/runtime identities, resource budgets and distinct rollback
targets. Its report omits private values. An explicit typed bridge now maps
assistant ASR/TTS, memory contribution/narrative and independent story-title selections into private
configuration copies, preserving feature opt-ins and existing request/item/run
limits. It refuses conflicting legacy settings and never launches a service.
An [offline qualification record checker](MODEL_QUALIFICATION.md) now binds
scoped identity observations, resource samples and human voice/story reviews to
the exact current or rollback selection. ASR uses a separate pinned private audio
inventory; optional explicit hashing verifies only named files. It does not
collect observations or establish provider/device/runtime/semantic acceptance.
Schema 2 also declares native or WSL2 placement: the application host stays
separate from a provider's execution OS. Windows assistant/memory projections
can select Linux WSL loopback services alongside native Windows services without
changing schema 1. Qualification records bind the placement and keep Linux ASR
and Windows TTS in separate scopes. This describes topology only; loopback
forwarding, installed identities and voice quality still require native checks.
Private readers now account for Windows path/handle timestamp differences,
retain replacement and modification checks, and have a separate Windows CI
cohort. This improves metadata intake; it does not qualify generated stories.
The next model-infra slice is native installed-provider/device verification and
bounded Chinese voice/story evaluation, then separately approved activation.
The [October 9 local text-model comparison](LOCAL_TEXT_MODEL_SHORTLIST_2026-10-09.md)
now identifies Qwen 3.5 9B and Gemma 4 12B as initial candidates, with Qwen 3.8
27B for an isolated larger-model comparison. Source requests explicitly disable
thinking for bounded structured text. Registry identity, download authorization,
native resource/JSON checks and human story review precede any provider switch;
newer release dates and vendor benchmarks do not close these gates.
The standalone [story canary](MODEL_QUALIFICATION.md#capture-one-synthetic-story-output)
now captures one pinned synthetic narrative or companion response without the
database-backed worker. It preserves private inputs, outputs and provider
configuration identity while leaving the quality rubric unreviewed. Native
model availability, resource supervision and human assessment remain separate.
An explicit offline cold-start profile allows a single request with at most a
90-second timeout. Ordinary requests retain the 30-second cap. It adds no warm-up,
retry or production setting change; actual startup latency and story quality
still need native evidence.
A private [human-review worksheet](MODEL_QUALIFICATION.md#enter-human-judgments-with-a-private-worksheet)
now exports existing unreviewed case entries and imports judgments into a new
qualification record. It refuses stale or changed case/source identities and
preserves missing runtime/resource evidence. Provider activation and actual
listening/story assessment remain separate operator gates.
Embedding/face bindings and independent runtime catalog packaging remain future
integration work. Metadata validation does not establish installed models or
allow automatic activation.

The [activity grouping design](ACTIVITY_GROUPING_DESIGN.md) now has a pure,
synthetic photo-vector ranker. It checks a preauthorized bounded cohort, exact
vector identity and component checksums before cosine ranking. This is a
foundation only: no lookup route, real embedding coverage or model integration
exists yet. The next visual slice must preserve checkpoint/preprocessing identity
and qualify library-filtered loading before any ranking; the global index must
not be searched first and post-filtered. Similarity will remain a reviewed
candidate, never proof of an activity or a reason to copy prose automatically.

The [public monorepo](REPOSITORY_TRANSITION.md) is now the development home.
Reviewed PR #1 and hosted API/Android CI close the initial public-source delivery
gate. The legacy application repositories remain retained references; runtime,
provider quality, supported release paths and physical-device acceptance keep
their own gates. Historical pending-CI statements below refer to older snapshots.

The Web and phone grouped-story editors now have an explicit, reviewable
[same-day moments picker](../server/docs/security/STORY_RELATED_MEDIA_V1.md).
It suggests photos/videos from recorded capture dates within the current library;
the user decides which belong in the story. A common day does not prove a common
activity. Phone candidate lookup and inclusion preserve ordered selection, keep
pages and preview bytes bounded, and reject stale scope/selection responses.
See the [phone source evidence](../clients/android/docs/ANDROID_RELATED_MOMENTS_2026-10-09.md).
Title runtime/staging wiring and the dedicated `story-titles` projection are now
implemented, default off and bounded to 30 seconds. The next storytelling slice
is provider-qualified title suggestions and reviewed activity grouping. The title
role now has three independent synthetic review cases and bounded opt-in capture;
empty-source abstention makes no provider request. Current/rollback bindings and
human title judgments remain required. Continuous conversation recovery remains
a parallel priority. This source
change does not update a live server, publish an APK or enable generation.

Source implementations and accepted installed behavior are different milestones.
Use [the feature matrix](FEATURES.md) and [development evidence](DEVELOPMENT.md)
for the implemented baseline. Each slice below should finish as a complete user
journey with generated tests and rendered UI before its installation gate.

The remaining legacy D1 family-note erasure source is now preserved in this
monorepo, including immutable identity, historical library authorization,
dependent prose cleanup and offline journal upgrade/replay. It defaults off and
does not backfill old notes. Native paired-backup/migration/journal checks and
owner acceptance precede activation; source preservation is not a live erasure
operation. See the [contract](../server/docs/security/FAMILY_NOTE_ERASURE_V2.md).

The immediate maintenance slice is exact worker startup diagnosis and recovery.
[Sanitized terminal reports](../server/docs/security/APPROVED_WORKER_DIAGNOSTICS_V1.md)
are implemented in source; installing them, capturing a bounded native run and
restoring future approved-media processing retain their separate gates. Matched
story-picker release qualification includes a real a0 migration fixture with
generation/editorial/edition features off. This supports a release without a
migration for the picker itself; exact installed configuration, native package
checks, API switch and a phone update remain to be delivered.

| Priority | User journey | Completion evidence |
|---|---|---|
| 1 — Deliver existing work | Owner arranges a memoir, saves citations and transitions, then reopens it on Web and phone | Additive b1 migration and paired deletion recovery qualification; compatible workers; exact service/source; signed phone update; owner/member and revoked-access checks |
| 2 — Reliable voice conversation | User starts a foreground session or uses reviewed dictation, receives visible results and continues in the same context | Explicit session consent with Pause/End; actual playback gates the next capture; no automatic resend; uncertain receipt recovery after interruption/reload; stale-account/library rejection |
| 3 — Read and contribute | Family reads a themed story and contributes original text or audio to a selected chapter | Reader navigation, original playback, attribution, contribution review and removal of a link without deletion of its original |
| 4 — Album to long memoir | Owner chooses related media and stories, reviews a chapter outline, then arranges the book | Ordered media and chapter provenance; chronology labels; revision conflict/rebase; clear distinctions among library, album, story and memoir |
| 5 — Assisted storytelling | A bounded local worker proposes coherent prose from reviewed family contributions | Synthetic multi-chapter evaluations; source-linked facts; no invented identities/dates/dialogue; separate original/transcript/proposal; explicit owner acceptance; timeout/retry and model-quality checks |
| 6 — Product UI across clients | Phone capture, Web organization and TV viewing form distinct, consistent experiences | Responsive layouts, accessible large text, keyboard/remote focus, media fallback, playback start/seek/end and physical-device review |
| 7 — Sustainable open source | A new contributor can run a generated demo and make a small verified change | Portable setup, dependency/asset provenance, current-source verification, complete package review and hosted CI |

The offline [memoir quality case plan](../server/docs/security/MEMOIR_QUALITY_CASES_V1.md)
provides three bounded synthetic book fixtures for later human review. It
prepares a qualification plan only. Its separate opt-in canary can capture an
output for review; source tests use fake adapters and establish no prose-quality
result. Local-model evaluation and explicit owner review remain future
gates for assisted storytelling.

AI captions are evidence about individual assets. They do not by themselves
establish family context or a coherent novel. Long-form proposals need reviewed
contributions, ordered structure and revision-bound source citations. Human
arrangement remains useful while optional generation is being qualified.

Tab-session recovery of the latest uncertain submission is now implemented in
source and passed eleven synthetic browser checkpoints. It uses an explicit
existing receipt lookup and stores no question, transcript, recording, reply or
authorization token in its pointer. Live delivery remains a separate gate.
Web and phone story selectors now label recent conversation threads with the
first retained user message through an opt-in, bounded preview. The phone client
keeps the legacy response decoder available, retries the legacy list once only
for a current reader when an older server returns HTTP 400, and does not fetch
turn history just to label the list. Public unified-layout filtered JVM runs passed
168 tests across five suites, including the distinct 46-test
MemoryCommunityStoreTest; two emulator journeys at 150% text were run and
visually reviewed in the pinned Android source workspace, not this public
candidate. The Web journey has 17 generated browser checkpoints, including
Chinese/English 390 px layouts at 150% text, and the four-suite optional Web
profile passed after its test waited for the disclosure rule to load. See the
[phone preview evidence](../clients/android/docs/ANDROID_CONVERSATION_PREVIEWS_2026-10-05.md).
Current story/memoir clarification replies now explain how to continue in Web
and phone. The cue keeps recording, draft insertion and sending explicit, and
requires valid current reply metadata. Suggested questions cannot replace an
existing draft. See [clarification behavior](CONVERSATION_CLARIFICATION.md).
The next conversational work is delivery and family evaluation of these controls,
with provider-qualified follow-up quality.

Web and Android now implement bounded process-memory selected-conversation
restoration for saved stories and memoirs. They choose only from a fresh
authorized directory, load current messages before showing the notice, and open
an empty composer. Account, library, membership and target revision bindings,
plus ordered memoir children, prevent stale selection reuse. See
[conversation navigation](CONVERSATION_NAVIGATION.md) and the revision-specific
[development evidence](DEVELOPMENT.md). Served Web files, signed phone delivery
and family acceptance remain separate; navigation does not qualify a provider
or preserve unsent text.

The public source candidate now includes memoir source inspection and explicit
chapter/reply narration in Web and Android. Its four-suite Web profile passed;
filtered Android JVM runs passed 111 source-inspection-adjacent tests and 10
narration tests. These imports have no new public-candidate emulator, release
package, signed phone, native Windows worker, live service or family acceptance.
See [development evidence](DEVELOPMENT.md) for the scoped run details.

Release changes should close existing acceptance gaps before adding another
independently gated feature. Source tests, generated browser/emulator results,
provider quality, signed packages, live services and family acceptance each
have their own record.

The contributor CPU setup now has a fresh exact-lock macOS qualification: 523
tests, 215 independently reported subtests and the generated no-listener demo.
Forty standalone tooling tests cover environment reporting and CPU child
configuration isolation. A first hosted CI run and native Windows execution
remain separate gates for the open source milestone.

Current-chapter discussion preparation is now implemented in Web source and
covered by the 22-checkpoint community journey. It fills a reviewed question
without sending or changing the whole-book thread. Current Android imports
also have a complete 684-test JVM/lint/debug-build qualification. Source-only
checks do not close signed delivery, native migration or family acceptance.

## October 12 memoir composition and discovery follow-up

The current local candidate adds the phone memoir composer, reviewed opening
dictation in both clients, protected visual phone shelves, and explicit local
opening narration. [Development evidence](DEVELOPMENT.md) records accepted
source pins, generated flows and complete-profile results, including corrected
failures. These features do not enable a Windows capability or publish an APK.

On October 12, the protected API/Web release `c6b1401` completed native and
independent HTTPS readback. The live schema remained `a0c9d2e4f817`; five upload
workers were restored and observed running. Phone v47 was signed with the
existing certificate, published to HTTPS OTA and verified by complete native and
independent downloads. TV OTA remained v30. This delivery did not activate AI
generation, editorial editions, title suggestions or memory grouping. Physical
phone/family acceptance and the deferred member/TV checks remain separate.

The next source slice extends the phone composer to **edit a saved memoir**:
add/remove/reorder readable saved stories, revise its title, language and reviewed
spoken opening, and save back to the same parent. Fresh parent/child checks,
revision conflicts, uncertain-response replay and reader scope guards preserve
manual review. See [the composer and edit contract](PHONE_MEMOIR_COMPOSITION.md).
This local slice requires a later signed release before it reaches the phone.

Next product work is reviewed related-moment suggestions and collaborative
chapter editing, using family feedback from the dictate → edit → save → reopen
journey. Qualify local narrative processing and pronunciation separately before
activating them for family material.


## October 13 assistant continuation and delivery priorities

This section records the October 13 local-source plan. The immutable phone v52
candidate is source `7f8d92b` and remains pending publication; the edits in this
working source are for a later candidate. The native state listed above is a
read-only 13:00 Beijing snapshot, not evidence that these local features are
currently deployed.

The [voice reliability slice](ASSISTANT_VOICE_RELIABILITY.md) adds protected
explicit-number retrieval, safe ASR failure categories and opt-in terminal
playback events. It preserves the v1 context and receipt envelopes. Its source
qualification and next phone/API delivery are separate from the installed v51
and already activated providers. A playback event is client evidence; human
listening remains a separate acceptance step.

1. Qualify the local private conversation, older-history and protected reply
   speech candidate across server, Web and phone. Preserve explicit session
   consent, exact request recovery and individual history ownership.
2. Package an immutable API candidate and its synthetic listener-free Windows
   qualification tool. Native staging/checks, isolated store provisioning and
   live activation remain separately authorized operations.
3. Prepare the matching unsigned phone candidate with the original icon. Sign
   and publish only after source qualification and release authority.
4. Extend the grounded assistant to stories and memoirs through typed read-only
   tools, showing evidence and reviewed suggestions. Keep uncertain narrative
   inference, family mutations and collaborative edits behind explicit review.
5. Collect family feedback on voice continuity, pronunciation, retrieval and
   history clarity before broadening agent autonomy.

The [saved-memory discovery foundation](ASSISTANT_SAVED_MEMORY_CARDS_V1.md)
passed 23 discovery tests/22 subtests and 13 parser tests. The initial combined
discovery/parser/tool run passed 44 tests/40 subtests; the corrected nine-test
projection/tool rerun passed, with overlap between cohorts. The backend now has
a default-off negotiated endpoint and optional capability probe. Same-ID replay
returns stored status before fresh opt-in negotiation; history keeps legacy
30-day summaries and typed non-actionable reference counts. Web renders scoped
plain-text cards; nine focused HTTP checks, 45 controller checks and six generated
browser checkpoints passed. No live flag or API is activated. This source is
outside pinned v51 `3a56870` and native candidate `db95b6`. Typed-source reply
speech now has a separate optional probe and revalidates the current source set
before and after synthesis. The source-only qualifier exercises eight generated
scenarios. Phone cards, reviewed reader handoff and delivery remain separate gates.

The next bounded product slices are:

1. Explicit story/memoir reader opening from a fresh assistant card, bound to
   its completed owned turn and current source digest. End foreground voice
   before reader navigation and preserve unsaved reader work.
2. Matching phone negotiation and cards, with simulator checks before a new
   signed release. Keep the immutable v51 delivery candidate separate.
3. Grounded questions about a saved story or whole memoir, showing cited source
   passages and asking about uncertainty. Current retrieval is literal saved-text
   matching; it does not yet answer free-form story questions or infer new facts.
4. Reviewed related-moment suggestions and shared memory links, retaining manual
   inclusion/exclusion and original authorship. Generation and source propagation
   remain explicit separate opt-ins.


</details>
