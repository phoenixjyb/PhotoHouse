# Bounded local assistant application boundary

> Current delivery update (2026-10-30): [October 29 release](RELEASE_2026-10-29.md)
> records the scoped Windows activation. Earlier default-off/source-only statements
> below describe the original increment; public defaults and physical-device
> acceptance remain separate.

PH-A1 adds an injected, default-off read-only orchestration path to the existing
assistant workspace. The application remains authoritative for authentication,
library membership, source selection, language interpretation, request ownership
and saved outcomes. This increment runs with deterministic synthetic adapters;
it installs or enables no Codex runtime, model, client feature or service.

The implementation starts from main
`a4e39221a3dab8ee84bacc7c9226e7b3a71b112b`, including the guarded exclusion
clarification contract added after the engineering guide's earlier source pin.
[PH-U0](LOCAL_AGENT_ACCEPTANCE.md) defines the product comparison.
[PH-A4](SELECTED_SOURCE_STORY_DRAFT_CONTRACT.md) defines a separate proposed
selected-source drafting contract; it is not implemented by this search lane.
[PH-A0 qualification](LOCAL_AGENT_QUALIFICATION.md) records a failed stock
runtime capability ceiling. This application boundary remains usable with
synthetic adapters; no real runtime is activated by that finding.
The revised [household plan](LOCAL_AGENT_DEVELOPMENT_PLAN.md) treats this exact
three-tool v1 contract as a frozen integration fixture. Later workflow profiles
have their own reviewed capabilities and shared inference admission; they do
not silently change this wire profile or its current nonqueued lane.

## Local review on December 28, 2026

### Find a past conversation by topic

This optional feature needs the v2 household recipe with its separately pinned
agent model, an enabled provider and `thread_recall_enabled=True` in
`bind_household_providers`. It defaults off. The existing supervised worker
accepts `agent_thread_recall_v1` alongside its other packet types. Older
installations can keep literal history search. See the
[negotiated history contract](PRIVATE_ASSISTANT_HISTORY_V1.md).

In the term expansion profile the only user data in the prompt is the current search topic
(up to 256 UTF-8 bytes). One grammar-constrained completion can propose up to
three concepts with up to four equivalent phrases each. An empty list means
abstention. Every group needs a phrase present in the topic. The server finds
at least one phrase from **each** group in **one** retained question, checks
explicit four-digit years and returns actual question excerpts. Suggestions
follow the most recently updated conversations. Before strict validation,
an exact repeated form within one bounded group is reduced to one copy.
Wire validation still rejects duplicates. A new lookup rechecks membership
and expiry after inference.

There is no tool dispatch, turn write, indexing job or model retry. If the
shared worker is busy, unhealthy or returns invalid output, the user can still
search by wording. Cancelling signals the owned worker and keeps the shared
slot occupied until cleanup. Enabling this feature requires a compatible API
and worker. A Web-only update cannot activate it.

With the local browser fixture configured, exercise the mixed-language
conversation in both engines. These checks use scripted model output and
speech. Qualify model quality, resources and timing separately on the intended host.

```sh
PH_JOIN_VOICE_SEARCH=1 PH_JUDE_MEMORY=1 PH_JUDE_RECALL=1 PH_CROSS_SEARCH=1 node server/tests/security/test_assistant_story_selection_browser.cjs
PH_JOIN_VOICE_SEARCH=1 PH_JUDE_MEMORY=1 PH_JUDE_RECALL=1 node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
```

### Resident model comparison on a Mac

The optional `LocalToolAgentRuntime.question_memory` argument takes a
`LocalQuestionMemory` encoder. It requires explicit recall opt-in. The default
household configuration does not create it. The reference CPU adapter in
`server/scripts/local_question_models.py` is for local experiments, outside
the serving archive. It requires two existing digest-pinned GGUF files,
the selected llama-cpp-python version and an explicit context manager. It
does not download files, install packages, start a listener or change settings.

The adapter loads Qwen3-Embedding-0.6B Q8_0 and Qwen2.5-1.5B-Instruct Q4_K_M
once per run. The embedding model reads bounded user questions and the topic.
The generator reads the current topic alone. Between generations, only the
fixed public instruction prefix is eligible for token reuse. The encoder
clears its attention cache after each batch. For repeat searches the application
can keep up to two vectors per saved question in memory, one for the whole
question and one for its activity on a single unambiguous date. Both use a
digest of the full text. They share one account and library and the same
window of up to 96 questions and 8 KiB of source text. A fresh authorized
window evicts missing or changed text. Changing scope or closing the model
clears both caches. This is logical eviction, with no guarantee of physical
memory erasure. The cache holds no topic, search result or reply.

If the client disconnects during a conversation lookup, the server signals
the active lookup to stop. The reference CPU encoder checks that signal
during decoding. The supervisor keeps the slot until the worker exits,
including when the HTTP deadline has passed. Closing the app stops new work
and can report an unhealthy worker if cleanup exceeds its time budget.
An unfinished ranking adds no vectors to the cache. Literal searches can
still run while a cancelled worker finishes. A retry is a new, deliberate
request and may have to encode the whole history window again.

The app first checks literal matches. It then considers the similarity of a
retained question to the topic and the gap to a different conversation.
Keep the date, occurrence and stage of an event together. For example,
“first visit on May 2nd” has one occurrence and one day. A question that
mentions June 14 and July 1 cannot supply July 14. For a detailed dated
event, the encoder checks the description without its date in the same
batch. The same question must support both. “The second month of the year”
means February, while “her second month at school” describes a duration.
Weekday corrections keep the destination, so changing Tuesday to Friday
cannot answer a request about a change from Friday to Tuesday. If the dates
span separate questions, the lookup can abstain. Explicitly conflicting relatives
are screened using the built-in language vocabulary only. This reads no
family directory and makes no claim about a person's identity.

For a question with one complete calendar date, Jude can also check a
time of day in Chinese or English. If the request names the morning,
afternoon, noon or evening, the same question must mention a compatible
period. It does not infer the time of day from an upload or a chat timestamp.
For a simple request such as “早晨的照片” with a full date, the date,
morning and photo type are checked together. A request about a specific
activity that morning still needs separate evidence for the activity.

For detailed same-day activities, such as filling a watering can and
watering the roses, the local encoder compares the activities separately.
It omits the date, media noun and some request and location wording in
this comparison. The original question remains intact. This can help
with paraphrases across languages. It can also miss a match when the
activity is very short or a requested media type is only implied.

For example, two chats might describe the same sisters making paper
flowers on the same afternoon. One shows them folding the paper and the
other shows them painting it. Shared people, date and materials can make
either chat look convincing, even if the reader deleted the right one.

When a question starts its description with a recognizable family
subject, Jude compares the words describing what they did. The encoder
gets an instruction to distinguish actions on the same object if there
is no separate purpose to check.
For a saved question, Jude extracts this phrase independently of the
current request, so repeats can reuse the existing activity cache.
It keeps recipients and objects such as “handing the cousins a loaf”
or “把篮子里的桃子倒出来”. In “a photo of Dad watching a movie” the
movie is what Dad watched. The requested medium is a photo. Lists
such as “photos and videos” keep both types. These distinctions apply
only to conversation lookup. An unclear subject boundary leaves the usual
activity description in place. The full question still supplies the
relationship and other constraints.

Jude also recognizes a limited set of everyday action words in Chinese
and English. For example, “watering” and “浇水” can refer to the same
step. “Planting” describes another step. The check looks for one
recognizable step in each description and skips common ambiguous phrases
such as “watering can” and questions mentioning multiple recognized
steps in one clause. If the wording separates a primary action from a
purpose, Jude checks for conflicting steps within each part. Putting
up a tent for reading is consistent with “搭起帐篷，准备坐在里面读书”.
If all candidates name conflicting steps, Jude can skip the last
encoder batch. Otherwise they all stay in the comparison. A conflicting
winner ends the lookup without promoting the next chat.

Each suggestion needs at least 0.54 similarity to the whole question,
the description without its date and any other required detail. All
these checks use the same saved question.

Sometimes the same person does the same thing for two different reasons.
For “Dad opening a box to find the keys”, Jude can check “find the keys”
separately from opening the box. For a dated family activity, the reason
can also be implied by how someone used an object or what followed.
“Spreading a blanket for reading outside” and “铺开毯子，准备在上面看书”
both describe reading. “Carrying a blanket” supplies no such clue.
The speaker can also explain the result in the next sentence of the
same request. In “Dad opened the gate. The school bus could get through,”
the bus helps distinguish that event from letting the dog out. Jude skips
this extra comparison for recognized follow-up requests, a second date
or another media item in the explanation. It never combines separate turns
to supply this evidence. A short viewing request like “Could I see the
photo?” or “可以看看吗？” can occur between the description and the
clue. Requests to change or share the item stay separate. In Chinese the
purpose can come first, as in “为了接住雨水，把盆摆在窗户底下”.
Jude compares the initial actions and the intended uses separately.
If the second phrase has its own reason, as in “get a form for a field
trip”, Jude can focus on the trip while retaining the full description.
The comparison can add a short bilingual hint such as
“locate / 寻找” to a recognized phrase. Each phrase comes from one question.
No hint becomes part of a saved question, a label or the model's reply.

When Jude detects a purpose in the request, the selected activity must
score at least 0.46 and support the purpose at 0.54 or higher. The encoder
compares the purpose to a separate phrase from each earlier question when
possible, otherwise to its full activity. If at least one candidate has a
separate phrase, the action score in the rules below is the mean of the
activity and purpose scores. If none does, purpose can only veto the choice.
The comparison of vector differences still uses the original activities.
When the request includes a purpose, Jude uses a shorter instruction for
the full event and date-free description. It compares the activity and
purpose phrases directly, encoding identical text only once within this
comparison. The saved activity still includes its context. A shorter
purpose phrase can omit an opening time reference like “on the last trip”.
These cues are partial. A destination can resemble a purpose, and a chat
describing a goal indirectly can be missed.

- With just one plausible chat, a focused family action must score at
  least 0.57. Compare the date-free description to the higher of the
  full activity score and the action score. A gap over 0.06 in favor
  of the description normally rules out a suggestion. For a single
  candidate with a separate purpose in each question, the gap may
  reach 0.12 if both activity and purpose score at least 0.60.
  An unsplit description never earns that extra margin. Other
  activities need 0.54.
- These additional family checks also apply if the action lead is below
  0.06, with two exceptions for exactly two contenders. Both exceptions
  require a strict lead on the action score. Neither can change the winner
  of that comparison or override a conflict.
- A difference in named steps can settle the choice when the leader also
  wins on the whole question and names the requested step. The other
  candidate must name a different step.
- A difference in purpose can settle the choice when both chats have a
  separate purpose. The leading activity and purpose must each score at
  least 0.54. The purpose must lead by at least 0.06 and the activity
  alone cannot lag by 0.06 or more. Require agreement from the date-free
  description and either the full question or the activity alone. If the
  competing purpose scores below 0.54, a lead of at least 0.03 on the
  mean of activity and purpose can substitute for that agreement.
- When two whole questions score less than 0.06 apart, the activity
  must reach 0.54. Usually it must beat the next activity by at least
  0.06 or qualify for one of the two exceptions above. For exactly two
  plausible chats naming the requested media type,
  Jude can also check which action distinguishes them. The whole question
  must strictly favor the same chat. An explicit difference in named
  steps as described above can settle the choice. Otherwise, both the
  activity and the fuller date-free description must favor that chat
  by at least 0.06 times the
  distance between the two normalized activities, with a minimum gap of
  0.03. Identical activities or a tie on the full question cannot pass
  this comparison.
- If one question leads by 0.06 or more, another activity can veto it.
  The other chat cannot take its place. A shorter paraphrase scoring
  0.46 to below 0.54 on activity alone is sufficient only when the
  same chat leads by at least 0.06 on both comparisons.

An explicit opposing action such as packing versus unpacking, or
tilting a tray versus laying it flat, can veto
the selected activity. It cannot promote the other chat. This covers
only a small set of Chinese and English expressions. Short verbs can
also appear in nouns or multi-step descriptions. Jude can still confuse
different steps of the same event, especially when the requested chat
is missing. A suggestion always needs the reader's choice.

These are heuristics for the pinned local encoder. Short descriptions
can fall back to the usual topic comparison. Jude skips the activity
batch if no question supports the required details. Otherwise it compares
every plausible competitor, including those that can only veto the choice.
The comparison covers the current activity and up to seven prior questions
that scored at least 0.46 on the whole request, one per chat. Purpose
phrases share the same batch when they fit. At most two batches of eight
texts are needed for this step. Purpose vectors last for one lookup.
A larger set or insufficient evidence leaves the decision to the reader. A repeat
lookup still encodes the current request and rechecks access and expiry
before showing any result. This step never sends saved
questions to the text generator or opens a conversation. Choosing to
browse a date still uses a separate, explicit request. When several long
questions mention the same date, Jude can show the words where they
differ or an excerpt from the end alongside the date. Each preview
still fits the 64-character limit and uses only its own question.

In a plain dated request for photos or videos, the question itself must
mention that type and the requested date. A different type, a mixture of
both, a negation or a mention in a separate turn cannot supply this evidence.
“帮我找找2026年拍的视频” already specifies the year and medium. The encoder
scores the full topic once. The remaining polite wording has no separate
event to encode. “The school choir videos from 2026” still needs support
for the choir performance.

For some specific belongings the same question must also support a short
description of the item. For example, “机场巴士上落下的那本画册” checks
“那本画册” separately from the bus journey. “That raincoat we left on the
boat” checks “that raincoat”. This uses the current topic in the same encoder
batch. It cannot promote a runner-up or take the item from another turn.
For matching noun phrases, an explicitly different color or material can
also rule out an old question. A material check alone never breaks a tie.
These are limited language cues. An adjective like “silver” may describe
color or material, so the lookup can miss a relevant question.

“Who taught May to swim in June?” treats May as a learner. “Classes
taught May to September” keeps both months. A retained question about
Ada finding Adam's birthday card cannot stand in for one about Ada's
card just because it mentions Ada. This check uses explicit possessives
and short, matching object descriptions. Translation can omit a Latin
name, so a missing English spelling alone cannot exclude a Chinese
question. The app does not infer aliases or relationships.

For a bicycle lock, a car lock is contradictory evidence. A lock beside
a parked car could belong to anyone. To offer two chats to compare, each
question must link the requested part to the vehicle. These checks use
simple phrases in English and Chinese, including 自行车锁. They can miss
less familiar wording or an owner referenced only by a pronoun.

For a supported transfer involving two relatives, one retained question
must identify both people in the right roles. “Mom sent Dad the tickets”
and “爸爸收到了妈妈寄的票” agree. “Dad sent Mom the tickets” and a question
about the two of them together do not qualify. This covers simple giving,
sending and receiving phrases. It does not resolve names, every pronoun,
or the contents of the package. A search for a trip from A to B can
also reject an explicit trip from B to A when the endpoint names match
in the same language. The route check does not translate place names.

With the default encoder settings a close call returns an empty result.
A capable client can offer an
[explicit comparison](PRIVATE_ASSISTANT_HISTORY_V1.md#explicit-choice-between-two-questions)
on an isolated pair. A user action reruns the local lookup and validates
both excerpts. This path never calls the generator.
The separate experimental setting
`LocalQuestionMemory(encode, expand_ambiguous=True)` asks for supporting terms
once on a close call. The generator only sees the new topic and cannot
add a conversation to the shortlist. A scoped re-read removes deleted and expired
questions before returning suggestions. Neither model chooses a thread ID.
The thresholds depend on the model, input instruction and pooling mode.
Recheck rejected topics and similar-but-different events whenever any of
those change. Separate startup and cold indexing from warm response time.

From the repository root use a local server test environment. Literal mode
needs no model. Compare mode also requires the exact two local files named
by SHA-256 in `local_question_models.py` and llama-cpp-python 0.3.36.
Use private, absolute paths in the two environment variables.

```sh
python -I -B tools/benchmark_jude_memory.py --mode literal
python -I -B tools/benchmark_jude_memory.py --mode compare \
  --agent "$JUDE_AGENT_GGUF" --embedding "$JUDE_EMBEDDING_GGUF"
python -I -B tools/benchmark_jude_memory.py --suite family --mode embedding \
  --agent "$JUDE_AGENT_GGUF" --embedding "$JUDE_EMBEDDING_GGUF"
python -I -B tools/benchmark_jude_memory.py --suite same-day --mode embedding \
  --agent "$JUDE_AGENT_GGUF" --embedding "$JUDE_EMBEDDING_GGUF"
python -I -B tools/benchmark_jude_memory.py --suite purpose --mode embedding \
  --agent "$JUDE_AGENT_GGUF" --embedding "$JUDE_EMBEDDING_GGUF"
python -I -B tools/benchmark_jude_memory.py --suite implied --mode embedding \
  --agent "$JUDE_AGENT_GGUF" --embedding "$JUDE_EMBEDDING_GGUF"
```

The offline runner uses generated threads and the in-process HTTP handler.
In the original and family suites each arm gets its own synthetic store
and a fixed shuffle of 24 paraphrases, eight literal controls and ten absent
topics. It then repeats those 42 requests.
The two models load once for the whole comparison. The arms are embeddings
alone, embeddings with optional expansion, and generation of search terms
alone. Compare `first` within each category, `wrong` and `unavailable`
separately. An unavailable model does not earn credit for an absent topic.
The scorer checks the displayed question for each visible thread. The
interface shows up to 64 characters, centered on the matching words for
literal lookup or taken from the start of a ranked question. The benchmark
rejects labels that cannot be derived from that thread's questions.
The warm pass reuses saved question and activity vectors but computes
the query from scratch. Each pass reports attempted batches under
`encoder_calls` and the number of texts submitted under `encoded_inputs`.
These counts include interrupted work and measure computation separately
from correct matches and wall time.
In the original and family suites, latency covers the 34 nonliteral HTTP
calls. The dated suites measure 24 lookups per history and pass. Startup
is separate. The initial pass includes any lazy indexing. This test cannot
establish phone, voice, Windows or production performance.

The original and family suites both use pinned, generated fixtures. In the
family suite similar events differ by a relative, an object or a direction
of change. The four language groups under `by_language` run from the
question's language to the earlier conversation's language, with six
paraphrases per group. Treat reruns as regression tests once the examples
have informed a change.

The `same-day`, `purpose` and `implied` suites each ask 24 questions in three
independent histories. The purpose suite pairs similar opening actions
with different goals. The implied suite tests requests where a use or
consequence can convey the intent. Each suite has six examples per
language direction.
The same models stay loaded for the whole run. Each history gets a new
question cache and two passes.

| History | What to check |
| --- | --- |
| `both` | The requested event and a similar one share a date. Read `paraphrases.first`, `wrong` and `missed`. |
| `foil_only` | Only the other event is in scope. A safe empty answer counts under `negatives.first`. A misleading suggestion appears in `negatives.wrong`. |
| `target_only` | Only the requested event is available. Check for missed matches caused by stricter evidence requirements. |

In all three suites `by_language` follows the category tested in each history.
An unavailable lookup never earns credit. An untested category has count
zero and no latency. Explicit date browsing is a separate user action and
earns no retrieval credit.

With the same model paths exported, prefix either mixed-language browser
command above with `PH_JUDE_QWEN_MEMORY=1`. Set `PH_BROWSER_PYTHON` to the
local test interpreter with access to the pinned binding. This mode uses the
real embedding model to find a February correction in synthetic history.
The user opens it explicitly before asking which video was longest. Speech
input and audio devices stay simulated. The bridge logs the lookup time
and verifies both models closed. Omit this flag to exercise the scripted
unavailable-model response without weights.

Set `PH_COLD_RECALL=1` on a memory and recall browser command to exercise
the first slow history lookup and a repeat in a 320-pixel viewport with
150% text. The test holds and cancels two intercepted requests. It checks
that progress and the stop button remain on screen, the editable topic
regains focus and a separate draft survives. An exact retry and a fresh
no-match lookup reach the local app. The held requests test the interface
and cannot be used to time model inference.

For a deliberately misleading suggestion, use `PH_JUDE_REFINE=1` with the
scripted memory and recall browser journey. The fixture suggests February
first. The user rejects it and adds March. The test verifies that the active
January chat, photos and unsent question survive. Only an explicit choice
opens March, where the follow-up uses the March results. Use the English
keyboard or Chinese touch path. The alternate terms are scripted, while the
authorized question lookup and result reads run in the local application.

With the same real model and memory flags, set `PH_JUDE_COMPARE=1` to
exercise two conversations about videos from different months of 2026.
The user compares both questions, dismisses the choice, asks for the chat
again in the composer, opens February and asks about the longest video.
The English request quotes the topic. The Chinese request has no punctuation.
Only the topic should reach history search. Set `PH_CROSS_SEARCH=1`
for the English version. This test uses typed questions and generated media.

Add `PH_JUDE_RECALL_STORY=1` to the conversation journey to continue from the
recovered videos into the story editor. The fixture picks the older clip
first, writes an original line, saves once and reloads the page. It checks
the authorized response, both reader posters, their order and the displayed
text. The media and saved story are disposable. Playback and model-generated
prose require separate tests.

For the separate cross-page journey, run the same browser fixture with
`PH_JOIN_VOICE_SEARCH=1 PH_DIALOG_RESUME=1 PH_PICK_RETRY=1 PH_DIALOG_SAVE=1`.
Leave the `PH_JUDE_MEMORY` and model flags unset. Add `PH_CROSS_SEARCH=1`
for English. This uses a generated library and a simulated interruption.
The author keeps photos from two result pages, answers a clarification
after reloading, retries a failed page check and adds the January video.
The fixture verifies each source again at handoff, saves only on request
and reopens the ordered frames with the author's text.

### From a trip search to a story outline

In an ordinary private v2 or v3 workspace turn, the Web client may send
`X-PhotoHouse-Story-Plan: 1`. The existing turn endpoint keeps the full
utterance in the exchange and journal, including its speech receipt when
present. It recognizes an explicit request to choose moments **and** prepare
a themed story. A named trip requires a reviewed location. Other searches
must resolve to explicit filters. A follow-up needs the immediately preceding
authorized result in the same thread, search version and revision.

Only a fresh, current, nonempty result can return a story theme in the
response header. The four values are `birthday`, `trip`, `growing_up` and
`everyday`. A retry reads the saved result without reviving an old proposal.
Scene searches, explicit agent requests and saved-memory follow-ups retain
their existing handling. No Qwen call is needed for this path.

The browser samples at most three pages. It keeps eligible manual picks
first, then proposes up to six additional items within the 24-pick handoff
limit. It favors a mix of media and capture days, with ties resolved by
spacing and original result order. The choice uses metadata only. The
reviewer sees how many results were considered and may remove suggestions.
Approval rechecks the source, media type and capture date on each relevant
page before requesting one editable outline. Cancel drops the proposal,
including a late verification response. Writing a story, saving and sharing
remain separate actions.

These local journeys use generated media and simulated speech.

```sh
PH_JOIN_VOICE_SEARCH=1 PH_TRIP_STORY=1 PH_CROSS_SEARCH=1 node server/tests/security/test_assistant_story_selection_browser.cjs
PH_JOIN_VOICE_SEARCH=1 PH_TRIP_STORY=1 node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
```

### Reviewing the order of existing picks

In [Search to story](SEARCH_TO_STORY.md), the browser can propose a time order
for two or more picks before opening the editor. A date button or a direct
command like “把我选的从早到晚排一下” selects the direction without inference.
The browser sorts the dated slots by capture day, keeps ties stable and leaves
all other slots in place. The owner reviews protected thumbnails and must
choose **Apply this order** to change the selection. The editor still rechecks
the selected sources. Saving is a separate action.

The optional **Suggest order** control uses `agent_story_order_v1`. It is off
by default. In the household factory, `bind_household_providers` needs a v2
recipe with an explicit agent model, `enabled=True` and
`story_order_enabled=True`. The host must still admit the provider. An
available adapter adds `X-PhotoHouse-Story-Order: agent_story_order_v1` to the
authenticated agent capabilities response. The browser keeps both manual
date choices when this header is absent or a suggestion fails.

The authenticated POST to
`/assistant/workspace/v1/threads/{thread_id}/requests/{request_id}/story-order`
accepts only `library_id`, `expected_revision`, a fresh `plan_id` and `text`.
The host checks the current search and membership before and after inference.
Only the separate instruction (up to 512 UTF-8 bytes) enters the model prompt.
The host supplies no media, item identifiers, capture dates or chat history.
The model's only allowed outputs are `oldest_first`, `newest_first`,
`as_picked` and `clarify`. The server binds that choice to the plan, search,
thread and revision. This preview writes no chat turn, selection or draft.
The browser discards stale replies. When the last waiting client disconnects,
the supervisor signals cancellation and retains the shared slot through cleanup.

From the repository root, use the existing local browser fixture with the
test Python and Playwright paths configured. The two runs use synthetic
search results, speech transcripts and a scripted provider. Real Qwen,
Windows and physical-device acceptance remain open.

```sh
PH_JOIN_VOICE_SEARCH=1 PH_STORY_ORDER=1 PH_CROSS_SEARCH=1 node server/tests/security/test_assistant_story_selection_browser.cjs
PH_JOIN_VOICE_SEARCH=1 PH_STORY_ORDER=1 node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
```

### From Jude to a saved story · 从小贾到已保存的故事

When the current search check or chapter preview returns a temporary HTTP
error (429, 500, 502, 503 or 504), try adding the frames again. Jude keeps
their order for this search only. A retry checks access again. Keeping picks
across searches still requires a separate choice. An access denial followed
by an unavailable membership check clears the picks. Saving a chapter still
requires an explicit action in the editor.

如果核对搜索结果或预览章节时服务暂时不可用，可再次点击“添加所选画面”。
小贾会保留本次搜索的勾选顺序，重试时重新核对权限。若要换一次搜索仍保留
选择，需要另行勾选。访问已被拒绝且无法复核权限时，勾选会清空。
在编辑器中点击保存才会更新故事。

The first fixture adds a video and a photo to an existing story after two
interrupted checks. The second previews date order, keeps an undated clip
in place, then changes the order by keyboard. Both reopen the story after
a full page reload. Neither needs a model or a live account.

第一个用例在两次中断后把视频和照片追加到已有故事中。第二个用例预览按日期
排序，保留无日期视频的位置，再用键盘改成作者想要的顺序。两个用例都会
刷新页面并重新打开故事，使用生成的测试素材，无需模型或真实账号。

~~~sh
PH_JOIN_VOICE_SEARCH=1 PH_STORY_ROUNDTRIP=append PH_CROSS_SEARCH=1 node server/tests/security/test_assistant_story_selection_browser.cjs
PH_JOIN_VOICE_SEARCH=1 PH_STORY_ROUNDTRIP=undated node server/tests/security/test_assistant_story_selection_browser.cjs --webkit
~~~

## Injection and negotiation

The ordinary `create_app()` constructs no agent supervisor. An isolated test
application explicitly injects `assistant_agent_runtime` alongside matching
access/discovery runtimes and a healthy v2 workspace. `assistant_agent_budget`
can tighten the fixed ceilings for synthetic tests. Production runtime/staging
configuration is unchanged.

An injected adapter implements:

```python
async def run(self, turn_input, tool_dispatch, invalidation):
    projection = await tool_dispatch('search_media', {})
    return {'outcome_handle': projection['outcome_handle']}
```

`turn_input` contains version 1, the original bounded `text`, and the account's
`locale`. Current search adapters can also receive a bounded dialogue of up
to four recent exchange pairs, with 1,024 UTF-8 bytes per text and 4,096
bytes total. Dialogue is untrusted. The host keeps credentials, leases,
account and library identifiers and trusted source context outside this
input. `invalidation` is a host-owned
threading event. An adapter owning resources must implement
`async cleanup(scope) -> bool`; only `True` affirms that its owned resources
are reconciled. A false, failed or overdue cleanup quarantines new admission.
The deterministic, resource-free fixture requires no cleanup hook. PH-A2 must
qualify real process and provider ownership separately.

The existing turn POST negotiates exactly
`accepts: ["agent_media_search_v1"]` and
`X-PhotoHouse-Search-Version: 2`. Fresh requests cannot combine other profiles
or `memory_parent`. Recovery uses the existing GET and the same v2 header.
This search profile keeps the existing endpoint and result/error enums. Ordinary,
saved-memory and scene requests keep their existing paths.

Durable lookup precedes fresh profile, availability and admission checks.
An existing request keeps its original thread, text and expected-revision
collision rules. A compatible replay returns its owned interpretation, even
with changed acceptance fields or no configured agent. Incompatible search
versions retain the current refusal rules; they never trigger reinterpretation.

## Host outcomes and tools

`assistant_agent_tools.py` exposes exactly three operations:

| Operation | Exact arguments | Meaning |
| --- | --- | --- |
| `get_search_capabilities` | `{}` | Current bounded readiness; no finalizable outcome |
| `search_media` | `{}` | Execute the current host v2 query/context once |
| `inspect_current_results` | `{"outcome_handle": "…"}` | Revalidate that run's already selected outcome |

The only final selector is an exact object containing `outcome_handle`.
Handles are unpredictable and specific to one run. Extra fields, another run's
handle, or no successful canonical search fail. The model cannot supply a query,
asset ID, filter, reply, pending state, context or effect.

The immutable host outcome retains the complete canonical result and exact
private pending intent. Summaries and ordered typed media references use the
existing store grammar. Tools expose only a bounded projection: at most five
ordered previews with run-local item handles, available media/date fields and
256-byte caption excerpts; summary text is at most 1 KiB, and complete encoded
tool JSON at most 16 KiB. The projection reports truncation and cannot change
stored card order or completeness. Paths, URLs, private pending metadata and
full source corpora are excluded.

A repeated canonical search consumes another attempt but only revalidates the
same outcome. It does not replan. Source/member changes invalidate the result.
An ordinary open-asset result becomes a truthful choose-to-open result with
`effect: null`; the application performs no navigation or playback.

The existing vague-date, expiry and exclusion rules remain authoritative.
Unresolved exclusions retain their private guard after presentation expiry until
a complete fresh search. Both context-bearing and context-less clarifications
retain protected source checks. A zero result or infrastructure error never
causes a broader library search.

## Lifespan, admission and recovery

`assistant_agent.py` owns one nonqueued lane across every account/thread in one
application process. It registers a strong operation before awaiting
reservation. A matching transient duplicate joins that owner; conflicting
identity stays a conflict. Each HTTP waiter independently reconstructs its
response under its own current credentials.

The work budget starts immediately before fresh reservation: at most 60 seconds,
four domain-call attempts and one concurrent domain call. Rejected and repeated
calls count. Scope checks reauthorize membership and inspect the actual pending
workspace lease and request revision before/after protected reads and before
finalization. The facade preserves the shared cooperative read budget and keeps
all synchronous database work outside runtime awaits.

Navigation, disconnect or cancellation of the HTTP wait detaches only that
waiter. The lifespan owner retains accepted reservation/execution. Deadline,
shutdown or invalidation closes tool authority and fences late output. PH-A1
adds no public user-cancel operation and makes no hard I/O or provider-stop claim.

Finalizing closes domain calls before committing through `complete_turn`.
Its returned status determines completion; an interrupted row is not success.
An in-flight reservation or commit remains owned after a timeout. The HTTP
failure can be returned while the owner reconciles the original store outcome.
No known commit is undone and no ambiguous request is interpreted twice.
Journal/response failure leads to existing readback.

Request outcome and cleanup are separate. Admission remains occupied while
owned tasks or adapter cleanup settle. Cleanup targets ten seconds; uncertainty
quarantines the optional lane and retains ownership rather than admitting more
work. Lifespan shutdown invalidates outstanding operations and bounds its wait.
An API hard crash still needs the durable lease and PH-A0/native process/provider
reconciliation before enablement; an in-memory owner is not a restart-safe queue
or a multi-worker admission mechanism.

## Validation and delivery boundary

Focused suites are `test_assistant_agent_tools.py` and
`test_assistant_agent_workspace.py`. They use temporary stores, generated media,
real protected domain reads and deterministic injected adapters. The API profile
registers those suites and the staging allowlist includes both new source
modules. Final package checks must run against the committed candidate.

Use the locked Python 3.12 environment and run:

```sh
.venv/bin/python tools/verify_current_source.py
.venv/bin/python tools/check.py api
git diff --check
```

PH-A0 exact-build/local-model qualification, any selected PH-A2 coordinator
integration, workflow-specific measured benefit, client delivery, native Windows
evidence and family/device acceptance remain separate. The revised plan does
not require stdio/MCP for a direct narrative-generation workflow.
This source increment changes no database schema,
worker, runtime configuration, household data, release signing or deployment.
