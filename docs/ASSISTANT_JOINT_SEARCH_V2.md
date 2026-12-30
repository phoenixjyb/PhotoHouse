# Protected text and reviewed-person search, first slice

**Current delivery reference:** the [October 20 search release](SEARCH_RELEASE_2026-10-20.md)
records the merged and verified API/Web source `b170a97`, its supported search
layers and remaining gates. Semantic search remains OFF. The first-slice
preparation statements below retain their October 15 scope and do not describe
the later release's deployment state.

The release preparation adds an explicit production search-v2 source allowance
of 64 MiB, with legacy discovery still at 16 MiB. Both share the original
admission pool and retain the existing row/index/response limits. Search v2 uses
a fixed five-second per-read deadline; legacy discovery retains two seconds.
Superseded captions are excluded from the independent current-text fallback
before loading it. See [readiness and resource limits](SEARCH_READINESS_AND_RELEVANCE.md).

October 15 source increment, following the [search handoff](NEXT_SESSION_SEARCH_REDESIGN_2026-10-15.md).
This is a locally runnable API path, not a Windows deployment or a Web/phone
feature activation. New story creation remains deferred.

## Contract and compatibility

Send `X-PhotoHouse-Search-Version: 2` to the existing
`GET /assistant/v1/capabilities`, `POST /assistant/v1/turns` and
`POST /assistant/v1/speech` endpoints. Turns/capabilities then identify their
response as version 2. Other header values except absent/1 are refused.
The private workspace now negotiates the same search contract on capabilities,
turn creation, request recovery and reply speech. Its outer envelope remains
version 1. Existing clients send no new header and retain the version-1 shape.

The internal `SearchPlan(version=2)` accepts existing discovery hard filters
(`media`, `date`, reviewed `people` with `any`/`all`, `locations`, `tags`, and
literal `caption`) plus a separate literal `text` phrase. Date basis is still
`capture`; neither filenames nor receipt times become capture dates. The current
context shape is retained, with a separate source-bound opaque binding and
fingerprint. That binding includes the authenticated login-token/session identity
in digest form; the credential itself is not put in the context. A token rotation
intentionally invalidates prior result context and associated receipt recovery:
reusing it under the new token is refused with HTTP 409, and the user must start
a fresh search. There is no cross-session result-context carryover. Downgrading
a v2 context or using it in another session/library requires refresh; context
never grants access.

The 20 focused source tests exercise qualification-helper session-rotation
timing. They do not test application authentication behavior. This is
source-level evidence; it does not qualify normal native same-session follow-up
or establish live behavior.

Examples using fictional reviewed names:

- `找包含“海边”的照片`: literal text in current captions or saved photo memories.
- `找示例儿童在海边玩的照片`: reviewed person AND literal 海边 AND image.
- `找示例儿童和示例成人一起的照片`: both reviewed identities on the same asset.
- `find photos containing "family at park"`: preserve the complete quoted phrase.
- `只看去年九月的`: refine the current query after source/context revalidation.
- `Could you show photographs taken in September 2032 containing "海边"`:
  explicit English calendar month plus the exact quoted content.
- `昨天的照片呢`: replace the date/media conditions of the previous search,
  retaining its person and content conditions.
- “All photos from September 2032” and “2032年9月的所有照片” start a
  dated image search. A short “All photos” or “全部视频” changes just the
  media type when a search is active. “Show all videos from the same month”
  requires one full month in context and retains the other filters.

The quantifier applies to the media noun. Result pages, reviewed identities
and library access checks still apply. “Find all photos of A or B” keeps the
choice of either person. A scene proposal cannot remove the words between
“all” and “photos” to create a different request.

Quoted text is content, not an identity hint. Two-character Chinese and NFKC /
case-folded mixed-language matching work without an FTS tokenizer. Unquoted
scene parsing supports `在…玩/游玩` and a short explicit noun-scene list,
including `在海边的照片`; the scene remains a literal text condition. Arbitrary
unmatched details, unknown/ambiguous names, unconfigured personal kinship mappings and
unsupported negation require clarification; there is no model or cloud fallback.
This is a lexical baseline, not general semantic understanding.

An optional [private kinship provider](PRIVATE_KINSHIP_SEARCH.md) now adds
selected-account, library and explicit-perspective relationship resolution.
It joins only current reviewed identities; household graph data stays outside
source and a local draft does not enable the running service.

An optional [refreshing reviewed-people index](REFRESHING_REVIEWED_PEOPLE_SEARCH.md)
keeps that explicit identity layer while refreshing authorized uploads, dates and
approved location rules. It reads only the exact reviewed manual face IDs;
unreviewed detections cannot enter results or exhaust their shared read budget.
The two-pass operator tool prepares an artifact and never activates it.

When a library lacks search facets, unmatched-query guidance lists only its
current authorized capabilities. A disabled people index is explained directly;
repeating a name or providing a complete sentence cannot enable it. Quoted text
search over current captions/photo memories remains available independently of
the metadata caption facet. Clarification keeps prior results and filters, and
never silently runs a date-only search for an unresolved person condition.
The same guidance is stored and recovered in private workspace conversations.

## Source adapters and lifecycle

`AssistantSearchReads` extends the protected discovery reader. It first validates
membership, current source/index scope and reviewed assignments with the original
policy. It then reads a separate request-time projection in that same SQLite
transaction and shared row/byte/time/concurrency budget:

| Source | Admission | Revision binding |
| --- | --- | --- |
| Current caption | Existing `current_caption` unique/edited precedence; superseded and ambiguous captions excluded | Current row digest, including text/edit flags |
| Saved photo memory | `access_stories.deleted=0`, matching child library AND current active parent mapping | ID, revision, current title/text, author, updated time |
| Person | Explicit reviewed names/aliases plus reviewed manual face assignments | Existing validated index and current scoped source digest |

The adapter includes only the original index's `indexed_ids` in text matches.
No media, database, embeddings or persistent full-text cache is copied. Reusing
`Stories.search`'s child/parent scope is deliberate; calling that separate paged
endpoint and intersecting results outside its transaction would break freshness
and ranking. Upload annotation/transcript sources and saved multi-image
stories/memoirs are deferred rather than conflated with photo notes.
Private assistant conversations/journals, revisions, withdrawn notes and raw
face clusters are never retrieval sources.

The original `RefreshingPlaceIndex` remains strictly date/locations/media. The
independent text adapter does not alter that artifact or make any person usable
without a reviewed roster/assignment. Static reviewed artifacts still reject
changed dependencies until rebuilt; refreshing location artifacts keep their
original scope/region refresh and independently bind current text. Source changes
invalidate a previous context even when its result order would stay unchanged.
New queries can use current photo-note text; withdrawn/deleted sources disappear.
Permission, source movement and asset state checks remain mandatory.

An oversized/slow projection fails closed through the shared budget. There is
no claim that scanning an actual household library fits that budget; bounded
private readiness/latency qualification precedes any activation. A rebuildable
incremental projection remains an option after measuring this baseline.

## Ordering and explanation

Assets are deduplicated before pagination. A matching photo memory or edited
caption sorts before generated-caption-only matches. Within that tier, literal
token coverage, complete phrase boundaries and shorter matching source text
provide deterministic quality ordering, followed by descending asset ID for
ties. Eligibility remains NFKC/case-folded literal substring matching. These
quality signals do not expand the candidate set or establish family relevance.
This is an explicit policy baseline without semantic or visual ranking claims.
All hard filters remain conjunctive. The ranking policy participates in source
bindings so old contexts cannot silently adopt a different result order.

## Planning and turn-local reuse

The negotiated v2 path uses `search_refinement.plan_query` around
`assistant_query_plan.plan_query`, a pure local
planner supplied with the authorized entity resolver's exact ID groups and the
server clock. Its internal versioned plan contains only existing filters or a
clarification reason. It cannot read databases, open providers, infer IDs, change
access, or execute mutations. V1 parsing and wire contracts remain independent.
Quoted content remains opaque; unknown modifiers, unsupported negation and
conflicting dates/media require clarification. Today/yesterday, Monday-based
weeks, calendar months/years and explicit Chinese/English dates use the supplied
server civil date. “This weekend” or “本周末” selects Saturday through Sunday of
that week. “Last weekend” or “上周末” selects those two days of the previous week.
A weekend follow-up changes the date and retains the current search's other
conditions. After a dated result, the Web assistant's **Any date** control
puts that instruction in the composer for review and explicit Send. It keeps
the existing media, person, place and text conditions.
A result with a place filter offers **Any place** (**不限地点**). The control
prepares the instruction for review in an empty composer and preserves an
existing draft. Sending it removes the place filter and keeps the other
conditions.
Resolved names that overlap a date or media keyword (for example, `May`) also
require clarification instead of silently adding that condition. Quoted text
must fit the existing 512-byte text filter limit; a longer literal asks for a
shorter phrase without sending an invalid plan to retrieval.

Explicit ranges include `from March to June 2024`, `between March 2024 and
June 2024`, `from 2024-03-05 to 2024-06-07`, `从2024年3月到2024年6月` and
`2024年3月至6月`. Month endpoints include their entire calendar month; day
endpoints are inclusive. In the shortened month forms the explicit endpoint's
year is shared; a reversed interval does not imply a year rollover. Explicit
years from 1900 through 2099 also cover older family photos. Unsupported date
shorthand, invalid dates and conflicting conditions require clarification.
A complete range can refine an existing search without repeating “only”.

Day numbers in a follow-up use the active search month and year. For example,
“只看2号” and “What about the 2nd?” select one date. “On the second” uses
the same date grammar, while “Open item 2” selects a result by position.
“14号的视频呢？” also sets the media filter. An existing day can be
corrected within its month. “Not the 2nd but the 3rd” requires the current
filter to be exactly the 2nd.

In a private v2 or v3 conversation, “Find photos in 2024”, “14号的视频呢？”
and “September” find videos from September 14. Jude can inherit the year
only when both ends of the active range share that year. Otherwise, give
the month and year together or in two consecutive replies in either order.
The entire exchange has 15 minutes from the day question. A full date
or a new search can replace it. The server rechecks the current results
and resolves the phrases against reviewed names before applying the date.
It reads the existing turn records without adding a stored field. An invalid date,
out-of-range day or ambiguous name leaves the prior results in place.

Whole-year ranges also accept `查找2019年到2020年的视频`, `find videos from
2019 to 2020`, `find videos between 2019 and 2020`, `2019–2020` and mixed
forms such as `find 2019年到2020年的videos`. These include January 1 of the
first year through December 31 of the last year. A bare range, with an optional
media type, replaces only those filters in a current authorized search. Reversed
or incomplete ranges, partial month/day endpoints and unmatched conditions
still require clarification. Quoted ranges remain literal content. The shared
deterministic planner handles these forms for negotiated v2 and v3 without an
inference request; this source support does not establish live deployment.

For a ready v3 plan, the final bound search also supplies its interpretation;
the turn does not perform a separate pre-search presentation read. That final
search still rechecks current membership, index/source validity and the initial
binding before exposing results. Non-ready plans retain a bound presentation
read because they return without searching; a conflicting continuation date
also retains revalidation before its early refusal. No authorization/source projection
is reused across requests, and existing budgets and workspace response
revalidation remain unchanged. One fewer discovery pass is a structural saving,
not a claim about production end-to-end latency.

Existing searches also accept explicit removal of one constraint, for example
`any date` / `不限日期`, `anyone` / `不限人物`, `anywhere` / `不限地点`,
`any tag` / `取消标签筛选`, `any text` / `不限内容`, and
`any media type` / `不限类型`. `Only videos, any date` changes the media type
and removes the date while preserving people, text, tags and locations. These
commands require a current, authorized result context. Removing a date can
include items with no capture date; it does not assign a date to those items.
Quoted command-like text stays literal. A removal phrase that collides with a
reviewed name or a request that removes and replaces the same condition asks
for clarification and preserves the current results. Removal is read-only and
never means deleting memories, excluding a person or changing account access.

Within a synchronous v2 turn, `SearchRuntime.turn_scope` reuses derived facts and
lazy text normalization only for an identical current binding. Every operation
still authenticates, reads the bounded current source/index and recomputes its
binding before using those facts. An edit, membership change or changed private
graph therefore refuses an old context. The cache is cleared on success/error
and is never reused across turns. This reduces projection work, not SQL scans;
the existing per-read budgets remain, rather than one aggregate turn deadline.
Matching and ranking check the read deadline and any supplied cancellation
callback. Existing turn transports do not supply a disconnect cancellation
callback, so disconnect cancellation is not claimed. Built-in sorting remains
cooperative with checks before/after it and within Python preparation/output
loops; it is not forcibly preempted.

The legacy text embedding helper's placeholder-vector fallback is not connected
to this path. General paraphrase understanding, cross-language semantic recall
and text-to-image retrieval still need a qualified local planner/compatible real
query encoder and measured relevance. This source increment activates none of
those models. A separate [opt-in semantic API pilot](SEMANTIC_SEARCH_PILOT.md)
provides source integration for a qualified encoder and immutable image-vector
cohort; it does not change assistant v2 filters or activate a model.
See [readiness and relevance](SEARCH_READINESS_AND_RELEVANCE.md)
for the separate reviewed data and evaluation gates.

Version-2 cards with text/person/date evidence add `match_reasons`; media-only
cards may omit it. Text reasons identify `photo_memory`,
`edited_caption` or `generated_caption`, `source_id` and current `revision`;
reviewed-person reasons identify the confirmed person ID, and capture-date reasons
identify the recorded day. No original prose is copied into context or the reply.
Clients label generated evidence as generated; no semantic confidence or truth
judgment is implied.

## Private workspace and client experience

Web and phone probe `/assistant/workspace/v1/capabilities` with the v2 header.
Only an explicit unsupported HTTP 400 permits a legacy capability retry. A
submitted turn is never retried or silently downgraded. A healthy negotiated
response retains the normal version-1 workspace fields and adds:

```json
{"search":{"version":2,"date_basis":"capture","perspective":null}}
```

An unavailable, stale or busy search source withholds turn admission while
leaving owned conversation history and preferences available. It does not force
the whole private workspace offline or silently retry a legacy search.

For a currently allowed private graph, `perspective` is instead a bounded object
with one `label`. This authenticated, library-scoped presentation does not expose
the graph, its relationships, aliases, allowlist or file location. The chosen
center appears before submission; results also identify their own perspective.

Header 2 is admitted only on workspace capabilities, `POST threads/{id}/turns`,
`GET threads/{id}/requests/{id}`, and `POST .../requests/{id}/speech`. Thread
management, preferences and saved-memory endpoints keep their existing contracts.
Negotiating saved-memory cards alongside search does not change media results
into saved-memory results: saved-memory cards remain their separate version-1
contract.

Every nested version-2 result adds `interpretation`: `date_basis: "capture"`,
`perspective`, and `people`, `tags`, `locations` arrays of `{id,label}` exactly
matching the selected filter IDs in order. Initial clarifications have null
filters and empty selections. Version-2 contexts carry `search_version: 2`;
labels and reasons are never stored in context. Cards carry at most 64 reasons.
Clients validate the whole result before presenting any of it, render labels as
plain text, show whether all or any people are required, and distinguish saved
photo memories, edited captions and AI-generated captions.

Durable summaries retain the original search version, filters and opaque source
binding, without interpretation labels or card evidence. Recovery rehydrates
those from current authorized sources using the original engine. A v2 client
can recover a legacy result as version 1; a legacy client cannot read or speak a
version-2 result. A fresh explicit search may leave a different-version context,
while refinements and ordinal opens require refresh rather than reinterpretation.
Recovered requests never replay an open effect or become fresh speech sources.
Source, membership and private graph changes still invalidate the result set;
reply synthesis checks those dependencies before and after generation.

This JSON extension requires the matching server for v2-created conversation
state. A rollback to older code must account for those threads; no production
workspace upgrade or rollback has been exercised by local fixtures.

## Checks and remaining gates

The generated joint-search suite is in `tools/check.py api`. Run it directly:

```sh
.venv/bin/python -m unittest discover -s server/tests/security -p 'test_assistant_joint_search.py'
```

Also run the conversational/HTTP/workspace suites and affected discovery/index
suites, source-ledger verification and the API profile. The new runtime module
is in the fixed API source allowlist. Record final observed results in the
[project status](PROJECT_STATUS.md); source checks do not qualify native Windows,
models, hosted CI, installed clients or family relevance.

Implementation `b7d605b` passes the 19-test focused suite and the complete local
API profile: 1,519 tests / 939 subchecks, including isolated source-package
imports, plus the generated no-listener demo. The private receipt binds the
same start/end commit and source input hash. Two earlier intentionally stopped
profiles remain incomplete records. Source-ledger verification, 119 local
documentation link targets and the affected discovery/index suites also passed.
No Web/Android profile or native/model/runtime/real-family acceptance is claimed.

The integrated source slice connects Web/phone/private workspace, visible
interpretations and evidence, and recovery. Its current validation is recorded in
the project status. Next are real-library identity/index admission and relevance
measurement, explicit video date-basis handling, and local understanding/ranking.
No real date backfill, reviewed-index preparation, deployment, signing or
publication is part of this source increment.


## Reviewed-place answers in an ongoing search — 24 November 2026

A v2 follow-up containing only one exact reviewed place name or alias can add or
replace the place filter while retaining the current person, capture date,
media type and literal text filters. For example, search for photos of a reviewed
person, then answer with a reviewed region name. This is a scoped resolver/planner
path, not a new model inference or location guessed from captions.

Unknown, mixed-condition, quoted, action-bearing and ambiguous answers retain
the existing unsupported/clarification behavior. Existing scope revalidation
still runs: a changed source or revoked access cannot reuse stale results.
Generated English/Chinese API cases demonstrate real result narrowing, text
retention and stale-context refusal. This change is v2 source/test evidence;
v3 remains on its separate intent planner and Windows activation is tracked
separately. No schema, access policy, model/provider or save behavior changes.

## Video length across search results

In v2 and v3, “How long are these videos in total?” and “这些视频一共多长？”
sum the recorded lengths of the videos in the current authorized search.
The same pass that checks the filters and content tallies matches before
pagination. Jude rounds once and reports how many videos have no usable
length. A photos-only search stays on photos until the user asks to switch.

The question preserves filters, ordered picks and the last numbered item.
It reads no original media, requires no scene planner and adds no fields to
the public response. “How long is item 2?” still refers to the numbered
result. “How long are my selected videos?” uses only the current web picks.

## Capture dates across search results

In v2 and v3, “What dates do these results cover?” and “最早和最晚是哪天拍的？”
use the capture dates recorded on current matches. A September filter might
return photos taken only on September 4 and 9. In that case the answer spans
those two days. “When were these videos recorded?” limits the answer to
matching videos without changing the search.

The authorized search counts dated matches and keeps the minimum and maximum
calendar days in the same pass, after content matching and before pagination.
Each timestamp keeps its recorded day even when it carries a UTC offset.
Missing dates are counted explicitly. No filename, caption, upload time or
requested filter boundary supplies a missing date.

The reply reuses the ordinary result shape and speech path. No private tally
is sent to the client. The web view returns to the first page and retains
ordered picks for unchanged results. The question preserves any existing
item focus without selecting a new item. Stale results or revoked access
must pass a fresh search before Jude can answer again.

### Narrowing to one of those days

“Show just the earliest day” and “只看最晚那天” apply a date filter to the
current search. If the immediately preceding private conversation turn
asked about matching videos, the shorter request refers to the videos.
The same applies to photos. An explicit media choice in the new request
takes precedence within the active search. A later independent turn or
another thread cannot borrow that scope.

In the same private conversation, “And the latest day?” after the earliest
day compares dates in the original search. Jude follows only consecutive
day filters within the last 20 turns and keeps the selected media type.
An independent search, even for the same date, ends that comparison.
Jude rechecks both the displayed day and the original matches before
switching. The earlier search stays on the server. A failed attempt,
expired turn or change to another filter breaks the link.

The server recomputes the first or last recorded date and the number of
matches on it. It runs the narrowed search under the same binding and
checks the count again. A partial date index cannot silently hide tied
matches. Jude reports how many items lacked dates. The search stays
intact if none have dates, date filtering is disabled, a name is ambiguous,
the requested type was excluded or the context identifies one exact asset.
An access change invalidates the operation. Nothing opens or saves automatically.

## Asking where one result was taken

In v2 and v3, “Where was that taken?” and “第二张照片是在哪儿拍的？” ask for
one item’s reviewed region. The server checks the current membership, search
and ordered first page again. A single-item lookup uses the same checks as
opening that numbered item. The reply can name one reviewed region if its
label is suitable for speech. Missing, overlapping or unsafe labels yield
an explicit unknown answer. Jude never derives an address from captions or
returns coordinates, aliases or a list of locations.

The answer follows the existing private conversation and speech settings.
The label goes only in the reply. The cards, filters, story picks and search
context stay unchanged. A new or ambiguous reference needs clarification.

The private thread can resolve “What about the second one?” or “下一张呢？”
from a date, place or video length question within its last 20 completed turns.
The position and topic can change independently. The server reads the
requested item again, even if the previous answer was unknown. A new search,
missing turn, stale result or revoked access breaks the reference. The web
day shortcut also needs a date question in the visible conversation.

After a capture-date question, “Any videos from that week?” or “那个月的照片呢？”
uses the date of that specific item in the refreshed result. A week runs
Monday through Sunday and can cross a month or year boundary. “The following
week” moves forward seven days. “Last week” is still relative to today.
Month and year requests use the complete calendar month or year.
Unless the user explicitly changes media type, all other filters stay in
place. A count can intervene. An open, place, duration or match explanation
alone cannot supply the date for a week, month or year. Without a date
answer, the current filter must already cover exactly the requested period.
Jude asks for clarification if it would have to pick a date from a range.

“How long is the second clip?” and “这段视频有多长？” use the
normalized `duration_sec` on a freshly authorized video card. The number
refers to its position in the full visible list. An adjacent question never
skips intervening photos. Missing, invalid or zero lengths get an explicit
unknown answer. Positive durations below a second get a short description.
Longer durations round to whole seconds with an approximation cue when needed.
No media is opened, and neither the stored position nor the card is passed
to the planner. The existing access, language and speech rules still apply.

## Using the region in a search

“Any videos from there?” and “看看那里拍的视频” request a new search
within the same reviewed region. The server rechecks the discussed item
against its authorized page. Without a recent place question, it can use
one active region filter. It never substitutes that filter for an unknown
or ambiguous answer about a specific item. A collision with a reviewed name
or alias asks for clarification. Extra conditions and quoted text stay out
of the shortcut.

Only the region and media type change. Dates, people, literal text and other
filters remain in force even if that yields no matches. Like an explicitly
named location, the selected region appears in the normal search filters
and interpretation. A single match gets a short confirmation in automatic
reply mode. The confirmation does not recite the region name or text filter.
