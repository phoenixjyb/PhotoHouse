# Conversational followups over saved memories

Status: followups are delivered in API/Web source `4b69844` and phone v57.
Family acceptance remains separate. The later local
[contextual voice actions](ASSISTANT_FLUID_EXPERIENCE.md) extend this contract
with explicit action negotiation; they are not part of delivered v57.

## User experience

First search current saved text, such as “找故事 野餐” or “找回忆录 夏天”.
While those fresh results remain displayed, type or say one of these requests:

| Request | Result |
|---|---|
| 介绍这些回忆 / introduce these memories | Original excerpts for the displayed cohort |
| 第二段回忆讲了什么 / what is the second saved memory about | Original excerpt for the selected displayed item |
| 第2段回忆有哪些章节 / what chapters does the second saved memory have | Current chapter titles for that item |
| 有哪些章节 / what chapters does it have | Outline for a single result or the item just discussed |
| 那它讲了什么 / what’s it about | Excerpt for that item |
| 那第一篇呢 / what about the first one | Repeat the last excerpt or outline question for another item |

The local source also understands “第二篇故事讲了什么？” and “What chapters
does the second story have?” You can switch languages between turns. A
number always refers to the position among **all displayed cards**. If the
second item is a memoir and you ask for the second story, Jude explains
the mismatch and keeps the cards in place. Use “第二段回忆讲了什么？” to
ask about the second card of either kind. To include both kinds in an
overview, say “介绍这些回忆” or “Introduce these memories”.

In the local version, ask “What is the second story about?”, then “那它有哪些章节？”
to see the second card's chapters. “What about the first one?” moves the
outline to the first card. The order stays the same. An ambiguous “Read this
story” still asks you to choose. Only questions about excerpts and outlines
carry over.

Chinese spoken ordinals 一 through 十二 and numerical ordinals are accepted;
English first through twelfth and matching numerical ordinal suffixes are
accepted. A malformed number such as “2st” cannot start a reader action.
Commands match the complete documented phrase after trailing spoken punctuation
is removed. Extra mutation instructions do not match a read-only followup.
Ambiguous requests and out-of-range numbers ask the user to refine or search again.

Cards show their ordinals, the saved-source cue, and localized suggested questions.
Suggestions insert a draft after ending foreground voice. The user explicitly
sends the draft. Ordinary typed and foreground voice turns also use the fresh
result anchor; tapping a suggestion is not required. Start/Pause/End and scope or
foreground interruption keep their existing behavior. Reader opening is explicit.

This is a bounded source-grounded reading feature. It does not generate new story
prose. Excerpts preserve original code points and are clipped at the existing
240-code-point card limit. Chapter outlines may also be clipped; the explicit
reader contains the complete source. TTS speaks the generic reply, not titles,
excerpts or chapter text automatically.

## Wire and authorization

A separate optional probe returns exactly `{version: 1, available: <boolean>}`:
`GET /assistant/workspace/v1/saved-memory-followup-capabilities?library_id=...`.
It requires existing saved-card, workspace and current authorized reader health;
base/card/reader/speech capability response shapes remain unchanged.

A new opted-in turn may include this exact optional field:

```json
{
  "library_id": "example-library",
  "request_id": "11111111-1111-4111-8111-111111111111",
  "expected_revision": 3,
  "text": "第二段回忆讲了什么",
  "accepts": ["saved_memory_cards_v1"],
  "memory_parent": {
    "request_id": "22222222-2222-4222-8222-222222222222",
    "revision": 3
  }
}
```

The parent revision must equal `expected_revision` and be positive. The client
sends only the latest fresh, completed, non-recovered displayed card result from
the current account/library/thread and foreground generation. History, recovery,
media results and clarification do not supply a parent. Client card IDs,
excerpts, digests and result context are never sent as authority.

The server loads the owned latest completed parent and its canonical typed
references, resolves current authorized readers, validates source digests,
checks database commit drift, then rechecks the parent before completing the
new turn. Missing/foreign sources stay hidden (404), stale sources or parents
conflict (409), and unavailable or malformed current storage fails closed (503).
A fresh unrelated search ignores a well-formed parent semantically. Existing
owned request recovery occurs before new negotiation and never rehydrates cards;
changing negotiation or a parent on replay cannot create fresh actions.

For an implicit reference in a list, Jude checks the immediately preceding
question and its exact generic server reply against the displayed references.
It applies the existing 15-minute follow-up window between questions, rejects
future timestamps and rechecks the resolved question alongside the references
before completing the turn. An overview, correction prompt or reader proposal
cannot supply this context. No extra history search or stored focus is needed.

The response uses the existing `memory_cards_v1` grammar. All displayed IDs stay
in their original order, including when only one item's excerpt changes to its
outline. `total` is this displayed cohort's count and `has_more` is false. It is
not a new complete-corpus count; there is no followup paging or hidden expansion.
Explicit reader GETs revalidate the new completed request and current source.

Older closed APIs can return 403 for this unknown optional route. For this probe
alone, clients recheck the existing base capability using the same authenticated
scope. A strictly parsed base 200 means followups are unavailable; actual base
401/403 still clears private state. No blanket access-denial fallback applies.
Missing, disabled or malformed optional probes do not add `memory_parent`.

## Persistence and qualification

Original saved text/audio retains its existing ownership and retention. Source
wording is transient in fresh cards. Private replies persist only generic
mode/count/ordinal text and existing reference digests, with the existing 30-day
assistant retention. No source text is copied into private reply/context, no
new schema or retention is introduced, and no model/provider is invoked.

Tests cover exact commands, parent ownership/latest revision, invalid references,
source changes, hidden access, storage failure, generic-only recovery, no source
mutation, typed/voice chaining and older-server fallback. Generated Web and
Chinese/English 150% phone renders are separate from physical microphone/speaker
and family acceptance. Portable synthetic qualification also exercises search →
overview → outline → explicit reader → inert recovery, without live data or providers.

## October 15 compact controls

Phone and Web now show short visible labels for these followups: **Summary**,
**Chapters**, and **All memories** (localized as 讲了什么、章节、全部回忆).
Each accessible name begins with its visible label and retains the complete
scoped prompt. Selecting
one still inserts the exact prior request wording into the editable draft—for
example, “what is the first saved memory about”—and the user still sends it
explicitly. The displayed shortening changes neither the request grammar nor
the server's source/revision contract.

This is current source work only. It does not change the separate October 14
v58/TV v30 runtime snapshot or establish a new device/family acceptance result.

When the capability response arrives after a card renders, missing followups
are now added only to the exact current rendered turn and matching card objects.
The deterministic delayed-response Edge journey passed 27 checkpoints, including
focus preservation, no auto-submission/duplicates and enlarged narrow geometry.
The complete integrated Web profile and release delivery are separate checks.
