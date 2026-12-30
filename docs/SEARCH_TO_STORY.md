# Select search results for a story

The December 28 changes are available for local Web/API review. Windows,
household data and model settings remain unchanged. GitHub Actions remain paused.

## Preview a themed story / 预览主题故事

In the local review build, type or say “Find our Taiyuan trip, choose the best
moments, and prepare a birthday story” in ordinary private Search. The named
place must match a reviewed location on the media. After an ordinary search,
you can also use **Suggest moments for…**. Pick a birthday, trip, growing up
or everyday story. The menu fills in a question for you to edit and send.
For a spoken follow-up, try “Choose the best moments and prepare a birthday
story”. If you have manual picks, first turn on **Keep picks across searches**
for voice. Listening ends when the suggestions appear.

Review up to six suggested shots, spread across recorded days with photo and
video variety when possible. Existing eligible kept picks come first. Suggestions
are chronological, with undated items last. The preview considers at most 60
results from the first, middle and last pages. It does not score visual quality
or need a model. Deselect any suggestions you do not want, then choose
**Prepare draft** or **Cancel**. Only after you choose **Prepare draft** does
the app recheck the sources and prepare an editable themed chapter outline. It
does not automatically write or generate prose, save or share a story, or
change media.

在本地审阅版的普通私密搜索中，输入或说“找一下我们太原旅行的照片和视频，挑几个精彩瞬间，准备一个生日故事”。
地点须与已确认的拍摄地点匹配。也可以在搜索后点 **让小贾建议故事画面…**，选择生日、旅行、成长或日常主题。
小贾只会把问题填入输入框，等你修改、发送。如果已经手动勾选画面，语音追问前请先开启 **跨搜索保留选择**。
试着说“从这些结果里挑几个精彩瞬间，做成生日故事”。出现建议后，语音会话会结束，方便你核对画面。

预览最多建议六个画面，尽可能覆盖不同的拍摄日期，并兼顾照片和视频。符合条件的
已保留画面排在前面；建议按时间排列，日期未知的放在最后。预览只考虑首页、中间页
和末页的结果，最多 60 项。筛选依据是日期和媒体类型，无需调用模型或评估画质。可以取消勾选不想要
的建议，再点 **准备草稿** 或 **取消**。只有明确点击 **准备草稿** 后，应用才会
重新核对来源，准备可编辑的主题章节大纲。小贾不会自动撰写正文、保存或分享故事，
也不会修改媒体。

Local checks use synthetic fixtures and simulated speech. Windows deployment
and family-device acceptance are pending.

## Family flow

1. Submit a typed or explicitly authorized voice search in the private assistant.
   In **Search conditions**, choose an exact date range or clear an active type
   or text filter. Review the proposed change in the composer and send it
   to apply it to the current search.
2. Select individual photos and videos. You can pick up to 24 frames at a time.
   To combine photos from one search with videos from another, turn on
   **Keep picks across searches** after the first pick. The order follows
   your clicks, and a frame can only appear once.
3. Open **Review selection order** to move a frame earlier or later, or remove
   it, including choices from earlier result pages. These buttons work with
   keyboard Enter/Space and have English/Chinese accessible labels. Use
   **Clear selection** to start over. At 24, remove a pick before adding another.

   With two or more picks, try “Sort my picks oldest first” before opening the
   editor. Speech ends for review. The date buttons give the same on-device
   preview. Check the thumbnails, then choose **Apply this order** or **Cancel**.
   Same-day picks keep their relative order. A missing or invalid date leaves
   the item in its original slot. Applying changes only your selection.

   在 **查看选择顺序** 中可以手动调整或移除画面。选好至少两项后，打开编辑器前
   可以说“把我选的从早到晚排一下”。通话会结束，方便你核对缩略图。也可以直接点
   **从早到晚** 或 **从晚到早**。同一天的画面保持原顺序，日期未知的留在原位。
   点 **确认应用此顺序** 只会调整选择，不会保存故事。

   See [Jude's guide](JUDE_ASSISTANT.md) for the optional local suggestion
   control and its privacy limits.

4. Ask Jude to “Make a story from my picks” for a final review or go straight
   to **Shape a story with selected frames**. The editor checks access to the
   current result and any earlier source pages. Existing unsaved-work guards
   still apply. You choose whether to use your wording as writing guidance.
5. Build, edit, review, and save using the existing story editor. Selecting or
   opening frames does not build, generate, save, publish, or play a story.

On the first page of a private search, **Why this match?** on a result card
prepares a question about that item. Review the question and choose **Find**.
It keeps any existing unsent draft. You can also ask “Why result 20?” or
“为什么是第20项结果？” about one of the visible results. Return to the first
page before sending a numbered follow-up. The explanation keeps the same
results and filters available for selection. When the reply confirms the same
authorized result, the question prepared by **Why this match?** also keeps
your selections in order, including picks from other pages.

By default, a new or refined search clears the selection. With the option on,
ordinary results in the same private chat can keep picks even when the new
search returns zero matches. If Jude asks for clarification with the original
search context intact, only the count remains visible. Answer in this open
chat to resume the picks. A reload at that point discards the pending choice.
Switching conversations or accounts, changing libraries, losing
access, and signing out also clear it. After a refresh in the same browser tab,
reopen the same Jude conversation to resume your ordered picks for a new story
from an ordinary search. PhotoHouse keeps the result identifiers and page numbers
in tab storage and reads the current result and selected pages again to verify
each pick. Reopening waits for any outstanding paging capability check before
restoring later-page selections. If the result expired or a picked item is no
longer available, choose the frames again. Scene results, legacy results, and
picks for an open editor stay in page memory. An uncertain search uses the
existing GET-only recovery flow.

## Ordinary result pages

The existing scene page contract remains separate. Ordinary v1/v2/v3 searches
use an optional `GET /assistant/workspace/v1/result-page-capabilities?library_id=…`.
The base response is `{version:1, available:boolean, page_size:20}`. Only
clients sending `X-PhotoHouse-Pick-Version: 1` can receive the additional
`earlier_picks` flag. Without an affirmative flag the option stays hidden.

`POST /assistant/workspace/v1/threads/{thread}/requests/{request}/result-pages`
is a read-only continuation. Its v1 body is exactly `version`, `library_id`,
`expected_revision`, and `page`. It accepts no client-supplied filters or query.
The original search version is negotiated in `X-PhotoHouse-Search-Version` for
v2/v3, with no header for v1. It returns the bound library, thread, request,
revision, search version, binding, fingerprint, page, page size, total,
`has_more`, and normalized items, with response `version:1`.

The store requires the selected turn to be the latest request of any status and
still completed, unexpired, owned by the signed-in account, and at the expected
thread revision. The server replays its saved filters using the original search
policy, rechecks authorization/source and the unchanged stored request, and
returns no cards on a conflict. Paging invokes no language planner or encoder
and creates no conversation turn. Ordinary page requests use the existing
5,000-page request bound and 20-item page size.

For an earlier pick, the same URL still names the latest completed search.
The v2 body adds just `pick_source`, an earlier completed request ID. Both
records must be unexpired and match the same account, library, thread,
search version and source binding before and after the read. The server
rechecks the earlier result page and returns its fingerprint and cards,
echoing `pick_source` and version 2. Each distinct earlier page is checked
once per handoff. A temporary refusal blocks opening and allows a retry.
Stale or unauthorized results cannot open the editor.

Use `PH_CROSS_SEARCH=1` alongside either generated journey below.
`PH_JOIN_SELECTED_STORY=1` covers ordering across searches, reload, explicit
writing guidance, chapter edits and reopening a reviewed story.
`PH_JOIN_VOICE_SEARCH=1` covers bilingual history, date clarification and
voice-to-review with simulated speech.

Pages are a temporary view of the original result. Returning to the first
results rechecks the current saved request and conversation before enabling
another typed/voice turn. This keeps commands such as “open the first result”
bound to the result list understood by the server. Selection survives a
successful return; a failed freshness check cannot hand off stale frames.

`GET /assistant/workspace/v1/threads/{thread}/requests/{request}/current-result`
requires `library_id` and `expected_revision` query parameters and the original
search-version negotiation. It returns the existing completed-turn envelope,
with `recovered:true`, after fresh source and authorization checks and identical
latest-request guards before and after the read. It creates no turn and runs no
planner or encoder. Unlike ordinary history metadata, it refuses an older
completed result when a newer pending, failed, interrupted, or expired request
exists. The established receipt-recovery endpoint keeps its original behavior.
An older server without the new readback cannot release a story selection.

The discovery source digest covers asset media type, dimensions, duration and
capture date across the bound library. Fresh readback therefore rejects changes
to a selected frame on a later page as well as changes on the first page. The
ordinary and scene metadata-mutation regressions verify this refusal.

## Grounded clarification and measurement

The typed parser recognizes natural English openings such as “the photos where
we were celebrating indoors”. Unsupported details lead to a short clarification
about the available evidence instead of silently dropping conditions. This is
not a claim of visual recognition or real-library relevance. “只看视频” retains
the earlier person and date; “earlier / 再早一点” asks for a specific date while
retaining other filters and the currently authorized context.

Generated regressions record actual search calls: a fresh query executes one
result search, a refinement revalidates the old scope and executes its new
filtered search, and an ambiguous follow-up only revalidates the old scope.
Completed-turn recovery also revalidates the old scope without a new turn.
These authorization reads are intentional.

Legacy voice playback failure now retains its visible reply and result cards.
Private-workspace updates clear only results owned by that workspace, so pausing
after a failed audio playback does not erase a legacy search result.

The browser journey records click-to-render and pending-state timings alongside
request counts. Those measurements include the local generated ASGI bridge and
browser harness. They do not satisfy the historical semantic latency target or
measure a native service, inference provider, physical phone, or household data.

## Reproduce locally

Use the existing CPU environment and optional browser tools described in
[Development](DEVELOPMENT.md) and [Web development](WEB_DEVELOPMENT.md).
Focused suites are:

- `server/tests/security/test_assistant_result_pages.py`
- `server/tests/security/test_assistant_current_result.py`
- `server/tests/security/test_assistant_story_selection.cjs`
- `server/tests/security/test_assistant_story_selection_browser.cjs`
- `server/tests/security/test_assistant_search_browser.cjs`
- `server/tests/security/test_assistant_joint_search.py`
- `server/tests/security/test_assistant_bilingual_review_journeys.py`
- `server/tests/security/test_assistant_workspace_turn_http.py`

The browser uses disposable accounts, generated media, an intercepted
`photohouse.test` origin, and a pipe to the test API. It opens no production
origin and runs no model. Real-library relevance, provider responsiveness,
Windows delivery, and family review remain separate gates.

## November 14 local verification

The source increment starts from `269abb2e2358b8dd4f5d30668113097a473e2e34`.
Focused checks passed:

- 227 Python tests across query planning, refinement, paging, current-result
  readback, workspace storage/transport, scene recovery and closed routes.
- 120 Node tests across private/scene workspace state and voice controls/timing,
  plus the standalone selection, v3 negotiation and agent controller checks.
- Generated browser journeys: selection (7 checkpoints), bilingual search (8),
  scene recovery (9), story editor (30), and the full voice-session journey.
  Selection includes keyboard Space controls and off-page removal, a mixed
  photo/video handoff in exact click order, and logout during a held readback.
  It made zero story preview or save requests.
- Desktop and 390px phone renders at 150% text were inspected. The generated
  selection journey had no horizontal overflow or browser page errors.
- JavaScript syntax and Git whitespace checks passed.

The final generated search run measured ten completed click-to-render samples
between 60 and 289 ms, with pending feedback at 41 ms. Each submission made one
turn POST; uncertain recovery made zero additional turn POSTs. These small local
fixture samples describe UI behavior only, not model speed or real relevance.

No full repository/API/Android regression, Windows delivery, native provider
benchmark, or household acceptance was performed. The existing birthday story
is left for the owner's review.

## November 24 selection-order increment

The selection toolbar now has move-earlier, move-later and remove buttons for
each selected frame. The same controls work for a choice from a previous result
page, at the 24-frame cap, and when adding frames to an existing story. The fresh
current-result check still runs before opening or appending to the editor; an
account/library change or pending handoff prevents reordering. The original
media metadata stays attached to the selected frame.

Focused local checks passed for boundary moves, invalid/unselected IDs, the
24-frame cap, pending readback, generation changes, and the exact reordered
handoff. The generated browser journey passed 20 checkpoints, including keyboard
Space/Enter, focus at the first/last boundary, cross-page photo/video ordering,
logout during readback, and explicit story revision saving. Reordering itself
made zero API requests. Desktop, 390px at 150% text and 320px at 200% text renders
were checked; ordering controls retain at least 44px touch targets. This is local
source/browser evidence; Windows delivery and household acceptance are separate.

## November 25 generated Search-to-story journey

The generated browser starts a private Jude search, narrows the reviewed person
query by date, and asks why the first photo matched. The response cites the
reviewed person and capture-date evidence. The author picks two frames across
ordinary result pages, and the editor keeps their click order. An explicit
source choice adds a family-authored note to one chapter. The local test provider
returns a proposal for review, and the author edits and saves it. Reopening
checks the frame order, chapters, adopted wording and original note.

The journey uses disposable data and the existing in-memory provider fixture.
It checks that searching, paging and arranging frames neither generate prose
nor save a story. Household prose quality, installed clients and native provider
timings remain open. Run this path with the installed Web tools:

```sh
PH_JOIN_SELECTED_STORY=1 node server/tests/security/test_assistant_story_selection_browser.cjs
```

### WebKit and voice follow-ups

With Playwright WebKit already available, run either of these local journeys.
Omit `--webkit` to use the configured Chromium browser.

```sh
PH_JOIN_SELECTED_STORY=1 node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
PH_JOIN_VOICE_SEARCH=1 node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
```

The voice journey uses generated microphone frames and simulated speech
recognition and playback. It checks Chinese and English follow-ups, which
thumbnails appear under each reply, and whether Pause protects existing
picks. Both journeys use an isolated login and synthetic media. The WebKit
test bridge keeps the fixture session in memory and forwards the generated
WAV as bytes because intercepted requests can omit cookies and Blob bodies.
Real cookie handling, microphone permission, audio playback and touch
behavior still need a physical device.
