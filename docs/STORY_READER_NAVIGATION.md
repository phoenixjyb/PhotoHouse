# Story reader navigation

The Web and phone readers keep a selected media frame inside a selected story
chapter. Selection changes the current preview; it does not start video,
narration, microphone capture, story saving or a model request.

## Web filmstrip

Each chapter shows protected preview thumbnails with visible frame numbers and
a video marker. Controls have at least 44 px targets, localized position labels,
selected semantics and a live current-frame notice. A failed thumbnail leaves
its frame selectable. An outline can contain up to 48 selected photos or videos in 12 chapters, with
up to four frames per chapter.

Clicking or using arrow keys reveals the selected control inside the horizontal
strip. It does not scroll the page or reader dialog. Language changes preserve
focus and strip position. Detached controls are bound to their rendered draft,
chapter and access generation, so they cannot act on a replacement reader.
Late preview errors and detached video controls likewise recheck the current
reader and DOM attachment before changing the stage or opening media.
Signing out clears the controls and live position notice.

Selecting a chapter or using Previous or Next reveals the new opening frame
inside the reader when it would otherwise be out of view. Focus stays on
the chapter control when it remains visible and enabled. On a short screen
it can move to the selected thumbnail. This behavior does not run during
playback, image retries or language changes.

### Return after a reload · 刷新后继续阅读

In a saved story with at least two frames, select a photo or video and
choose **Save my place in this tab for 30 min**. The tab holds one bookmark.
Saving a new one replaces the previous one. After a reload, open the story
again and select **Return to chapter …, frame …**. Video playback requires
another tap. The bookmark records which frame you chose. Video playback
starts from the beginning.

在至少有两个画面的已保存故事里，选中照片或视频，点 **在此标签页记住这里 30 分钟**。
每个标签页只保留一个书签，新书签会覆盖旧书签。刷新后重新打开
同一则故事，点 **回到第 … 章第 … 个画面**。视频需要另外点开播放。书签
只记录选中的画面。视频从头播放。可以随时移动或移除书签。

Opening or playing a story alone writes no bookmark. Ordinary reading
positions stay in memory. The optional tab entry contains an expiry, two
zero-based positions and a SHA-256 digest that binds them to the account,
library, story revision, chapter and asset. It contains no raw identifiers,
titles, prose, media, URLs or credentials. The digest is a consistency
check. Access still requires a fresh authorized story detail read after a
reload. The entry cannot request a story, change rights or save an edit.

The tab ignores expired bookmarks and discards malformed entries on read.
Signing out or switching libraries clears the marker. Browsers may copy
session storage when duplicating a tab. The same scope and time checks
still apply. Removing the bookmark leaves the story untouched.

## Phone reader

The selected frame is bound to current account, library, access generation,
story revision, chapter identity and ordered eligible media. A changed scope or
media cohort resets selection to the first current frame. Preview bytes are
shown only for a current story item. Explicit frame, chapter and open-media
callbacks recheck the current reader before acting.

The strip exposes selected semantics and a localized position label. Chapter
count has its own line; equally sized Previous/Next buttons retain 48 dp
minimum targets at enlarged text. This avoids placing three competing labels
in one narrow row.

The phone can now offer [Continue reading](PHONE_STORY_READING_CONTINUITY.md)
after a process restart and a fresh authorized detail read. Its encrypted record
contains only location identifiers and revision metadata. The matching location
is an offer; restoring it and opening its original media remain separate actions.

## Explicit memoir narration continuation

After local Web speech finishes a chapter, a memoir reader can offer **Read next
chapter aloud / 继续朗读下一章** when that same story has another chapter. The
button advances and starts speech only on an explicit click. It does not cross
to a different story, fetch source audio, invoke a provider or start recording.
Manual navigation, replay, stopping, reader replacement and scope changes
invalidate the old action. Active capture or an unfinished dictation helper
refuses continuation. The current reader, book revision, ordered child list and
exact story/chapter snapshot must still match.

Source `ce2467c` passed 24 generated memoir browser checkpoint groups and the
complete 19-suite Web profile. Chinese and English 390 px/150% renders were
visually inspected. Browser speech uses an installed local voice; the synthetic
speech adapter does not qualify a household device's voice or audio quality.

The phone also has separate [memoir reading continuity](PHONE_MEMOIR_READING_CONTINUITY.md),
with fresh parent/child authorization before a location is offered and explicit
Continue or Start over. Story and memoir records have separate encryption domains.

## Manual memoir story boundaries

Web source `074d096` labels a cross-story step **Next story / 下一则故事** or
**Previous story / 上一则故事**. Within a story, the chapter labels remain.
Moving to another story freshly reauthorizes the book before the child; the
new heading receives focus. Previous, Next and Contents callbacks check their
attached controls and rendered account/library/book/ordered-child/story/chapter
snapshot before stopping speech or changing the reading pane. An old close
event cannot stop a replacement reader's narration.

The 24-checkpoint memoir journey and final complete 19-suite profile passed.
The first full profile timed out opening the workspace after a saved story's
Edit action. Two isolated workspace runs and the final full run passed without
source or test changes; that first failure's cause remains unknown. Both
English/Chinese 390 px/150% story-boundary controls were inspected.

## Original memoir contents and media cards

The phone original reader has a collapsed **Contents / 目录** panel. Opening it
uses the book's already loaded story summaries and the current story's chapters;
it does not fetch every child or original media. An explicit story choice uses
the normal fresh parent/child read. A chapter choice uses the loaded current
story. Current rows are marked and disabled so tapping them does not reset the
reading position. Previous/Next controls remain available.

Manual phone controls retain the exact rendered account, generation, library,
reader instance, book revision, ordered child revisions, chapter, page and
selected moment. A detached control cannot move the replacement reader or write
its bookmark. Opening media checks this scope both before and after the leave
confirmation. Numbered media cards expose their selected state to accessibility
services; a dedicated current-label line keeps failed-preview text readable at
150% text size. Choosing a card changes only the preview selection.

The Web original memoir reader numbers photos and videos within each chapter,
using those positions in alternative text, open controls and visible captions.
Date captions still identify the recorded capture-date source. Captions scale
with text size; two-item mobile chapters give both captions a full-width row.
Late preview errors and old open-media callbacks check their attached control
and exact rendered story/chapter before fetching a fallback, changing the DOM,
closing the reader or stopping replacement speech.

## Evidence and delivery

Generated browser journeys cover keyboard navigation, narrow bilingual renders,
one/two-frame chapters, failed thumbnails, detached controls and logout. Phone
instrumentation uses generated adapters on an API 36 emulator; its source and
render results remain separate from a signed APK, OTA, installed phone or TV.
See [development evidence](DEVELOPMENT.md) for the exact checks.

This reader work does not change the TV application or its anonymous LAN access
policy. Original playback, contribution review and story/memoir conversation
controls retain their existing explicit actions.
