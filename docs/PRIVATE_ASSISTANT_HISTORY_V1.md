# Private conversation navigation

This source slice makes owned conversations distinguishable and older text
readable. It does not activate Windows storage or providers, change retention,
accept assistant replies from a client, or replay historical actions.

## Labels

Clients opt into labels with `GET /assistant/workspace/v1/threads` and query
`library_id` plus `include_labels=true`. Without the opt-in, the existing strict
thread shape is unchanged. An opted-in thread adds nullable `label`: the first
unexpired user question, whitespace collapsed and shortened to at most 64 Unicode
code points (including an ellipsis). Empty conversations have null labels.

Labels are computed from the current account/library's unexpired exchanges.
They are plain display text, not model instructions or HTML, and add no retained
copy or database column. They disappear when their source expires or is deleted.
The default label is a localized new-conversation/date/count presentation.

Capabilities add optional `thread_labels` and `history_paging` booleans. They
reflect a healthy owned store, independently of discovery/model availability.
Clients retain compatibility when these fields are absent. History access needs
`available` and `threads`; sending/voice additionally needs `server_owned_turns`.
An unavailable search engine must not hide previously saved conversation text.

## Finding a conversation by a later question

The Web client requests `X-PhotoHouse-Thread-Search-Version: 1` and
`X-PhotoHouse-Thread-Match: questions-v1` on the existing capabilities GET.
A healthy workspace echoes the match header. A client with that echo and
`thread_search` enabled sends the same match header on
`POST /assistant/workspace/v1/thread-search` and checks the echo on every page.
Without this negotiation the picker keeps its first-question label search.
A change of mode invalidates the filtered list and its cursor.

The authenticated, CSRF-protected JSON body contains `library_id`, `query`
(up to 256 UTF-8 bytes) and an optional `before` cursor. The topic stays out
of the URL. The server checks membership again after the read. Within the
signed-in account and library, question matching compares literal substrings
after whitespace normalization and Unicode case folding. Only committed,
unexpired user questions qualify. One snippet of at most 64 code points from
the latest match per conversation occupies the existing `label` field.
Paging still follows conversation update time. This literal lookup creates no
separate index, model request or transcript copy.

The local Web review always tries literal search first. On a miss the optional
Qwen generator can propose equivalent terms once, including translations. Its
only user input is the current topic. Every required group must match within
one retained question. The matching question supplies the excerpt. The user
chooses a conversation before it opens.

Both sides must negotiate `X-PhotoHouse-Thread-Recall: agent_thread_recall_v1`
alongside question matching. Only a new explicit search sends the recall header
on POST. Literal results keep the normal response. A related lookup echoes the
recall header and adds `recall` to the response. The value `related` requires
one to three labeled rows. Both `none` and `unavailable` require zero rows.
All three outcomes set `has_more` to false. Changing accounts or libraries,
cancelling, or losing that capability invalidates outstanding suggestions.
Refreshing the list and paging use literal lookup only.

### Optional local semantic shortlist

An experimental runtime can additionally offer
`X-PhotoHouse-Question-Vectors: local_questions_v1`. Both peers must request
and acknowledge the existing question and recall profiles. The browser sends
the extra header on explicit first-page topic searches only when the server
advertised it. Literal hits still carry no recall or vector response header.
For semantic results, the server echoes both and uses the same three response
states. A mismatched reply is rejected. Changing capability clears suggestions.

On a literal miss, a dedicated local encoder may read the current topic and
up to 96 most recent committed, unexpired questions (8 KiB total, whole
questions only). Both user and library must match. The model receives plain
text, without account or thread IDs, replies, drafts, attachments or result
cards. Its in-memory cache contains text digests and vectors for one scope.
Each question can have one whole-question vector and one activity vector.
The latter is reused only when the same full text has one unambiguous date
matching the request. The search request itself is encoded afresh.
The next lookup evicts entries outside the current window and clears the
cache on an account or library change. Closing the model pair clears it.
No embeddings are saved to the database or sent to the browser.

Jude ranks individual questions and keeps one candidate per conversation.
For detailed dated topics, it compares both the full topic and a version
with the date removed to the same retained question. Neither form leaves
the local lookup. The second comparison can omit a request such as
“find our chat about” or “找一下…的聊天” while keeping the event.
For a simple date and media request, the same question must name the
date and a single matching medium. For an event, an explicit conflicting
medium can rule out a different event. A medium alone cannot settle a
close match between events. With or without dates, different colors or
materials on the same named object can also rule out a suggestion.
This check compares the noun phrase directly within a language.
These checks cover a limited set of Chinese and English expressions.
They inspect question text only and cannot verify what a photo depicts.
When the same relatives appear in similar activities, Jude can compare
the action and its object separately. A request for the sisters painting
paper flowers may have no suggested chat if only the one about folding
them remains.

Jude also checks the reason behind an action when the wording gives
enough clues. “Dad opened a box to find his keys” and “爸爸打开盒子，为了修好锁扣”
share a person and an action. Only the first mentions looking for keys.
A use can imply a purpose. “铺开毯子，准备在上面看书” can help find a
conversation about spreading a blanket for reading. Mentioning a
blanket alone cannot establish that anyone was reading.
Include the date and a clue in the same request. For example,
“2024年6月4日爸爸挪开箱子的照片呢？婴儿车终于能过去了。”
Jude can use the second sentence to distinguish that moment from
another time Dad moved a box. Each match still needs support from a
single earlier question.
The local encoder can use brief bilingual hints to compare
these phrases. Purpose vectors are temporary and never enter the history
cache. Jude can still miss a match or suggest a similar event when a
purpose is implicit. The reader can choose **Chats mentioning that date**
or **提到这一天的对话** to check the available questions. This uses the
existing private history and leaves the conversations unchanged.

Family relationship words can disqualify a conflicting
suggestion without looking anyone up in the family directory.
For example, “my parents at the lake” needs wording like “爸妈” or
“Mum and Dad” together in one question. A separate question about each
parent cannot supply that evidence. Jude also checks explicit seasonal
phrases. “Last autumn” can match “去年秋天” or “last fall”. For a detailed
event with a general season, such as “camping near the river in autumn”,
the best question may give a month or holiday instead. This can suggest
a conversation from a different season. Jude does not infer the family's
hemisphere or calculate when the speaker meant “last”.
For a request like “do we need towels for swimming with our parents?”,
the same question must also support “need towels”. This extra check only
applies to some clear phrases about an item, materials or an occasion.
For example, “落在车上的那串钥匙” requires evidence about “那串钥匙”.
Mentioning travel in one question and keys in another is insufficient.
For some descriptions of a move, Jude can also spot reversed endpoints
across languages. Two matching colors alone cannot establish that it was
the same trip. A question describing a hand delivery conflicts with a
request about mailing an item. If a nearby option has too little evidence,
Jude leaves the result empty. The optional two-question comparison needs
the requested delivery method in each question.
A clear match skips generation. The default vector profile abstains on
uncertain matches. In the optional two-model experiment the generator sees
the current topic alone and its terms can only narrow the shortlist. Before
returning up to three excerpts the server rechecks membership, ownership,
thread revision, exact exchange text and expiry. A failed lookup reports `unavailable`.
There is no automatic switch into a chat, message submission or write.

### Explicit choice between two questions

On a new first-page search with the vector profile, the Web client can send
`X-PhotoHouse-Thread-Compare: pair-v1`. A server with local embeddings and
generative expansion disabled echoes this on an eligible near tie. The first
response stays `recall: "none"` with zero rows. Older clients receive no
offer and an older server's normal empty response remains usable.

Only the user's **Compare two similar questions** action sends the same
authenticated POST with the same library and topic, all three existing
question, recall and vector headers, the compare header and the additional
field `"compare": true`. No cursor is permitted. Both questions must meet
the direct score floor, fall within the ambiguity margin and be separated
from any third candidate. The server ranks a fresh authorized snapshot and
checks both stored exchanges in a single read transaction. It sends the
compare header and `recall: "comparison"` with exactly two distinct excerpts,
newest chat first. It sends no similarity scores. If one thread changes
during ranking, the excerpts coincide, or a literal or clear match has
appeared, both rows are withheld. The user can search again. The client
rejects a missing acknowledgement, an unsolicited pair or a partial list.
Changing topic, dismissing the choice or leaving Jude clears the comparison.
No answer is read aloud and no ongoing conversation changes until **Open**.

Choosing **Not this chat**, **None of these** or **Neither, try again**
clears the suggested questions and returns the cursor to the end of the
topic. This is a local editing choice. The browser sends no feedback,
keeps no rejection history and starts no new lookup until the user asks.
Undoing an edit cannot restore the discarded questions. The local view
state `dismissed` is never a valid server response.

A spoken or typed recall command only filters the list. The user chooses
a conversation before the client reloads it and checks access to its results.

For example, “Could you pull up the chat we had earlier about the second
month of the year?” searches for “the second month of the year”. “关于秋天公园，
我们以前的聊天在哪里？” searches for “秋天公园”. The client recognizes a bounded
set of English and Chinese requests. A request for photos mentioned in a
chat or for a second action such as sharing should stay out of history
lookup. If Jude misses the phrasing, enter the topic directly in **Manage
conversations**.

For example, `Bring back our conversation about “videos from 2026”.` and
`还记得之前聊「2026年的视频」吗？把那段聊天调出来。` ask for the
conversation, leaving the current chat open. Use double quotes or Chinese
corner brackets around the whole topic to separate it from the command.
Jude also accepts an unquoted topic. Requests to share or modify content
need a separate action.

To correct a suggestion, name the conversation and give the new clue.
“Not this chat, I meant the one about video clips from March 2026” looks
for “video clips from March 2026”. “不是这段，我说的是关于三月视频的那段对话”
looks for “三月视频”. Jude uses only the new topic. It keeps the current
conversation open until you choose a match. A spoken correction leaves
an unsent typed question in place. A date alone still goes through the
ordinary conversation flow. For ambiguous wording, edit the topic in
**Manage conversations**.

The topic can use the full 256 UTF-8 bytes accepted by the server. The
64-character limit applies to the preview of a saved question. If the topic
is too long, the client keeps it editable and asks the user to shorten it.
It sends no partial search or new chat turn. Voice mode stops for the edit
and keeps any unsent message in the composer. Editing a previous search hides
its matches until the original topic is restored or a new search completes.

During a topic search Jude labels the activity as a conversation lookup.
If the request takes longer than 250 ms, the form also shows progress next
to the topic and hides old matches. **Stop waiting** returns focus to the
topic and keeps the current chat and unsent message intact. The phone can
stop waiting before local inference has finished winding down.

If a topic search misses an older conversation, try words or a short phrase
you remember using. Exact lookup covers retained questions beyond the recent
semantic window. It still respects expiration, deletion and library access.

Account preferences are separate from this 30-day history. A conversational
change requires an explicit confirmation against the displayed revision.
A stale revision causes a fresh read and never an automatic write retry.

### Browse questions mentioning a particular day

The local Web client can add `X-PhotoHouse-Thread-Day: day-v1` alongside
the question, recall and vector headers. An expanded response can echo
the day header when the topic contains one valid calendar day with an
explicit year. This offers a button even when the topic is uncertain.
The first response contains no additional questions. Clients that omit
the header and older servers keep the original behavior.

Only pressing **Chats mentioning that date** asks to broaden the search.
The client repeats the same topic and library on the protected POST with
`"same_day": true`. A cursor, comparison, incomplete date or absent profile
is invalid. Dates are read from the text of the user's questions. A chat
update timestamp, a reply or a media capture date cannot establish a hit.
No date is assembled from pieces in different questions.

This read bypasses both models. It takes the newest matching question
from up to three different chats within the same recent, authorized window.
It rechecks the exchange, revision, expiry, account and library before
showing an excerpt of up to 64 characters including the date. In a list
of choices, long questions that begin alike may show the date and the
words where they diverge. For different openings like “Where is…” and
“Can I see…”, Jude can show the date with words from the end of the
question so the reader can compare the actual events. It keeps distinct
choices if the proposed endings would look identical. An ellipsis marks
omitted text. Both parts come from the same rechecked question.
Identical questions may still look alike. The response echoes
the day profile and returns `recall` set to `"day"` or `"none"`, with
`has_more` set to false. The client only accepts a day result after its
own explicit request. A date match makes no assertion about the activity
or media type. It never opens a conversation or sends the current draft.

## Older conversations

In **Manage conversations**, use **Older conversations** and **Newer
conversations** to browse the private picker. Moving through the list keeps the
current conversation open. Choose an item explicitly to reopen its text.

The client requests this list mode with
`X-PhotoHouse-Thread-Page-Version: 1` on the existing threads GET. The response
adds `has_more` and returns at most 50 threads by default. A `before` query
position uses the last item's UTC update time in seconds and thread UUID,
separated by a comma. The server filters by the current account, library and
expiry before paging in descending update time and ascending UUID order.
The position identifies where to resume, including after its original thread
is removed. Pages request summary labels and leave the conversation unchanged.
An older server returns its ordinary list with the page controls hidden.
The Web picker keeps its current options while you type in the composer.
A generated browser check covers 24 draft edits with a full conversation page,
then verifies that signing out clears the picker.

## Older text

`GET /assistant/workspace/v1/threads/{thread_id}/history` requires exactly:

- `library_id`: current authenticated library membership;
- `before_revision`: canonical positive integer, exclusive older cursor;
- `snapshot_revision`: canonical nonnegative integer matching the owned thread's
  current revision. The cursor must be no greater than the snapshot revision.

The response is a strict object:

```json
{
  "version": 1,
  "thread_id": "11111111-1111-4111-8111-111111111111",
  "snapshot_revision": 25,
  "before_revision": 6,
  "exchanges": [],
  "has_older_exchanges": false,
  "next_before_revision": null
}
```

A page contains up to 20 complete exchange projections in increasing revision
order, all strictly older than `before_revision`. It preserves full saved text;
card entries remain non-actionable type/count placeholders. A bounded UTF-8 JSON
budget may return fewer rows rather than truncate text. If more rows exist,
`next_before_revision` equals the oldest returned revision; otherwise it is null.
No empty page can advertise another cursor. All replies fit the existing 256 KiB
client limit. The latest detail projection receives the same byte-budget guard.

Account/library/expiry ownership, thread revision and page rows are read under
one database snapshot. A revision mismatch returns 409 and requires explicit
refresh; the client must not append a mixed snapshot or resend a turn. Missing
or foreign threads return the same 404. Membership is checked again before a
response is exposed. Reading saved history invokes neither discovery nor model
inference; the optional topic expansion described above is separate.

## Client behavior

When Jude opens without a selected conversation, **Continue last conversation**
opens the most recently updated conversation authorized for the current account
and library. It uses the same fresh detail read as choosing a conversation
from the history list.

An explicit “查看更早消息” action reads one page. It prepends validated text to
the selected thread only when account/library/generation, thread, revision and
cursor still match. Duplicate/out-of-order IDs or revisions, inconsistent cursors,
unknown fields and oversized pages are rejected. At most the store's existing
200 exchanges are held. Account/background changes clear every page buffer.

History never changes trusted search context, the current result, reply receipts,
or foreground voice consent. Reading, paging and returning to a conversation
never speak, navigate or listen automatically. “继续聊天” and the separate voice
button remain explicit activation actions. After a concurrent turn, older text
requires an explicit reload at the new revision. An unsent draft is preserved.

## Acceptance

Verify owned and foreign scopes, expired source labels, Unicode/HTML labels,
multiple pages, byte-budget boundaries, revision changes and cancellation/stale
callbacks. Render Web and phone controls at narrow widths and large text. Keep
source/JVM/browser/simulator evidence separate from Windows and family use.
Exercise the optional expansion and voice path with simulated Qwen and voice;
these local checks do not establish Windows or family acceptance.
