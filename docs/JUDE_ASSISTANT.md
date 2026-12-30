# Using Jude / 小贾

Jude is PhotoHouse's private Web assistant. Sign in and choose the family library
you want to use. Jude can help you find photos and videos in that library.

小贾是 PhotoHouse 网页里的私密助手。登录后，先选择要使用的家庭相册库，
就可以请小贾帮你查找其中的照片和视频。

**Availability / 可用情况**

Local Edge and WebKit tests used generated photos and videos and simulated
speech to check bilingual follow-ups, retained picks and story review.
These changes still need Windows rollout and a microphone test on a family device.

已在本地 Edge 和 WebKit 中用合成照片、视频和模拟语音验证中英文追问、
跨搜索保留选择和故事确认流程。仍待部署到 Windows，并用家里的设备实测麦克风。

If the microphone starts muted, Jude waits up to eight seconds for sound
input before pausing. During a voice call, if the browser reports a muted or
disconnected microphone, Jude pauses and discards the unfinished recording.
Your typed draft stays in place. Reconnect or unmute the microphone, choose
**Resume** and repeat the question. Unmuting alone won’t restart a paused call.

如果麦克风启动时处于静音状态，小贾最多等待 8 秒，仍不可用就会暂停。
通话中，如果浏览器报告麦克风已静音或断开，小贾会暂停并丢弃这段未完成的录音，
保留已输入的文字草稿。取消静音或重新连接麦克风后，点**继续**，再说一遍问题即可。
仅取消静音不会自动恢复已暂停的通话。

## Did my uploads get through? / 我的上传怎么样了？

Ask by voice or type “Where can I see what I uploaded?” in the Web app.
You can also select **My uploads** in an empty chat and send the question.
Jude checks only your totals in the current library. Choose **Done** to return
to your search or **Open my uploads** to see the individual receipts.
An approved video may still be preparing. If the check fails, **Try again**
checks the counts without sending any files again.

在网页上说或输入“我上传的内容收到了吗？”也可以在空白对话中点**我的上传**再发送。
小贾只查询你在当前相册库的上传数量。点**完成**回到刚才的搜索，
或点**打开我的上传**逐项查看。已通过审核的视频可能仍在准备播放版本。
如果查询失败，点**重试**只会重新查进度，不会重复上传文件。

## Find photos and videos / 查找照片和视频

### English

1. Ask “Hey Jude, could you show me photos from September 2024?” and choose
   **Find**. Check **Filters** to see which conditions Jude used. Choose
   **Back to results** to browse. If Jude asks what “my photos” means, answer
   with a registered name, such as “Sample Child”, to find that person, or
   answer “The whole library”. Reply within 15 minutes to reuse the other
   search conditions. After that, repeat the full request.
2. Say or type “Show me videos instead”, then “Back to photos”. Both
   turns keep September 2024 and any people or places you selected.
   Ask “Any videos in August?” to keep the year, person and place. If the
   search spans more than one year, specify the year you mean.
   If a search for one person comes up empty, try “No people filter” to
   keep the date and video selection. “Change that to October” changes
   the month. “Show both photos and videos” includes both media types.
   “Keep September, just videos” switches media only if the current dates
   cover that full September. If you name another month, Jude asks first.
   Tap a thumbnail to open it. A play symbol and time such as **1:16**
   show the recorded length of a video. If the length is unknown, the
   thumbnail says **Open video**. With just one match, try “Open item 1”.
   From a later page, say “Any videos?” or “Show only the earliest day”.
   You can also type either request and choose **Find**. Both work across
   all pages when you have no picks. Jude checks the original results
   before sending. For a question about a numbered item on the first page,
   **Return to first results and continue asking** keeps any text you typed.
3. To browse more results, say or type “next page” or “previous page”.
   For a long list, try “Go to page 10”, “Show me the last page” or
   “Back to the first page”. Jude checks just that page and keeps the
   picks you made on other pages. If a page is out of range, your
   results stay in place. Resume voice or edit the page number.
   When voice mode is off, tap the range between the arrows, enter a
   page number and tap **Go**. This keeps any question you were writing.
   Use the number shown on a thumbnail. On page two, say or type “Open
   item 21” or “请打开第二十一张照片”. If that item is a video, Jude
   tells you and keeps your place. Close the viewer to return to that reply.
   On the first page without picks, try “Open the 2nd”, then “When was
   it taken?” Jude remembers the item you opened. On later pages or with
   picks, these commands preview a visible item without adding a chat turn.
   Browsing by number and changing pages keep your picks. By default a
   new search clears them; see **Keep picks across searches** below.
   To review your picks in order, tap the count next to the results,
   type “What did I pick?” or say “Show my picks” during a voice chat.
   The list includes photos and videos you chose on other pages.
   Ask “What dates do my picks cover?” to see the earliest and latest
   recorded dates across just those picks. Jude counts undated items
   separately. Moving a pick changes its position, never its date.
   Ask “When was my second pick taken?” to highlight the second item
   in your current selection, even if you picked it on another page.
   “When was my last pick taken?” follows the current order too.
   If that slot holds a video and you asked for a photo, Jude points
   out the mismatch and leaves the selection intact.
   Ask “How long are my selected videos?” to add up the recorded clip
   lengths, or “How long is my last pick?” for one item. Jude shows
   how many videos have no recorded length. The answer uses the details
   already on your device and leaves each video paused.
   For a quick comparison, ask “Which of my selected clips is shortest?”
   Jude highlights its position in your picks. Ties show every matching
   position. If lengths are missing, the comparison covers known lengths
   only. Say “Open my second pick” to preview pick two.
   **Back to results** returns to the page you were browsing.
   Saying “Show my picks” opens the list on this
   device and keeps listening. It creates no new chat turn or spoken
   reply. End voice mode before changing the order. You can ask to make
   a story by voice; review it and use the on-screen story action.
   Tap a label in the list to preview a pick. You can also type or say
   “Open my second pick” to follow the order you chose. “Open item
   two” uses the number on a search result instead. Jude rechecks access
   to the pick on its original page before opening it. Voice mode ends
   when the viewer opens. Videos wait for you to press Play. Close the
   viewer to return to the same page with your picks in order. If the
   service is temporarily busy, try again when ready.
   From any page, ask “What did you find?” or “What filters are active?”
   To check when the matches were actually taken, ask “What dates do these
   results cover?” or “When were these videos recorded?” Jude gives the
   earliest and latest recorded dates across all matching pages and tells
   you how many items have no date. Asking about videos keeps the current
   filters. Say “Only videos” to change them.
   To plan how much time to set aside, ask “How long are these videos in
   total?” Jude adds the recorded lengths of matching videos across all
   pages, flags missing lengths and leaves the player closed. Ask “How
   long are my selected videos?” to count just your picks.
   Try “Which video is the longest?”, “How long to watch all these videos?”
   and “那哪一段最短呢？” You can ask “What filters are active?” or “How
   many?” in between. On mixed results, ask your follow-up within 15 minutes
   of the explicit video question. Asking for a count does not restart
   that timer. If you switch to photos, name videos again when you return.
   Jude uses the number on the thumbnail and tells you which
   page to visit. If several videos tie, it names the first in the displayed
   order. It only compares videos with a recorded length. For example, if
   the reply says “item 45 on page 3”, say “Go to page 3”, then “Open
   item 45”. The comparison itself never starts playback. If all lengths
   are known and one video stands out on the first page, ask “When was
   it recorded?” or “Open it”. With a tie or missing lengths, choose
   the thumbnail number instead.
   If the videos were all recorded on one day, say “Show me that day”
   to see those videos. If they span several days in one month, try
   “What about that month?” Jude asks which day or month you mean when
   the answer includes more than one. When Jude asks which day, reply
   “The first day”, “May 12th” or, within one month, “The 12th”. A
   direct reply within 15 minutes keeps the people, place and media you
   asked for.
   “On how many different days did we take photos?” counts the dates
   with photos. “How many days apart are these photos?” measures the gap
   between the earliest and latest recorded dates. For example, photos
   from January 1 and January 31 cover two dates, 30 days apart.
   Ask “When was the earliest video recorded?” and then “Show me that
   day” to see all matching videos from that date.
   Ask “Which day had the most photos?” or “When did we record the most
   videos?” Jude counts matching items across all pages by recorded day.
   If several days tie, Jude says so. Items without dates are counted
   separately. The answer keeps your filters and picks intact.
   For example, ask “Which day had the most photos?” and then “Show me
   that day.” If there was one busiest day, Jude shows its photos. You
   can instead say “Any videos from that day?” to check the same date
   for videos while keeping the people and place filters.
   Jude returns to the first page and keeps your picks in order if the
   results are unchanged. Reopening the conversation restores the results
   without opening a photo again.
   To narrow the results, try “Show just the earliest day.” Right after
   “When were these videos recorded?” that means the earliest matching
   videos. Jude keeps every match on that date, including ties on later
   pages. Follow with “And the latest day?” to compare the other end of
   the same search. “Show the busiest day” finds the day with the most
   matches in that set. If several dates tie, Jude keeps the current
   results and asks for a date. You can also start with “Show the day
   with the most photos” and follow with “And the earliest day?”
   “Go back to the previous search” takes you back one step.
   In voice mode, Jude pauses if changing the filter would clear your picks.
4. From September 2024, ask “What about the next month?” to see October.
   You can also ask “What about videos from the following month?” to
   change both filters at once. Jude needs one full month to start from.
   “The same month the previous year” then selects October 2023. “Same month
   last year” uses the calendar year before today.
   Within a month, ask “How about the first week?” for days 1–7, then
   “Only videos from the second week” for days 8–14. “The last week of
   February 2024” means February 23–29. “Last week” alone uses today.
   From September 2024, try “What about the 1st?” or “只看一号”.
   Correct the day with “I meant the 2nd” or “不是一号，是二号”.
   “Show me videos from the fourteenth” or “14号的视频呢？” then finds
   September 14 videos with the same people, place and scene filters.
   If your search covers a year, Jude asks which month you mean. Reply
   “September” or “九月” in the same chat within 15 minutes. Jude keeps
   the day and media type. If the year is unclear, answer “September 2024”
   or give the month and year in separate replies. For example, after
   “九月”, Jude asks “是哪一年？” You can say “二零二四年”.
   On a later results page with no picks, try “What about the 14th?”
   Jude checks the current search before applying the day across pages.
   With picks, voice mode pauses if the new search would clear them.
   To open a result by position, say “Open item 2” or “打开第2项”.
5. When a full month has no matches, Jude can offer the last matching month
   from the preceding reply. Selecting a suggestion fills an empty message
   box. Edit it if needed and choose **Find**. You decide when to send.
6. Try “Find photos on March 1, 2024”, then “What about the day before?”
   and “Only videos that day”. The last two turns use February 29, 2024.
   “The day before yesterday” is relative to today. If your search covers
   several days, Jude will ask which day to use.
7. From December 2023, “What about videos from two months later?” finds
   February 2024 videos. Use 1 to 12 days or months. “Two months earlier”
   counts from the selected month. In a standalone search, “two months ago”
   counts from today.
8. In a private search conversation, ask “Go back to the previous search”
   to undo one search change. Repeat to step back again. If several searches
   came up empty, say “Back to the last matches” to skip them. You can
   continue refining the restored results, even after reopening the chat.
   Try “Go back two searches” or “Go back to the first search” when those
   searches can be identified within the recent 20-turn context.
   Right after changing one filter, you can say “Undo that” or “撤销上一步”.
   This works for 15 minutes. If you asked another question or changed
   pages, say “Undo the last filter” to be specific. These commands only
   change the search. They cannot undo edits to a photo or story.
9. Try “Sorry, I meant August, not September.” Jude checks that September
   was selected before changing the month. “Show me the videos from that
   month” keeps August, the year and any people, place or caption filters.
   Or start with “Show me all the photos of Sample Child from September
   2032”. Say “Show all videos from the same month”, then “All photos”.
   Both replies keep the person and September 2032. Substitute a name
   already confirmed in your library.
10. Start with “Find photos and videos from September 2024”, then say
    “Only videos” to keep September and narrow the results. “Show both
    photos and videos” brings the photos back.
    After switching from photos to videos, ask “Could we see both?” Jude
    can combine the two searches when only the media type changed. In a
    standard reply, Jude gives separate photo and video totals across all
    pages. “Undo that last filter” goes back to videos. Asking for a count
    in between still lets you undo the filter.
    “Are any of these videos?” counts across the current results, even from
    page two. Your picks stay in order if the results are unchanged.
    To switch the filter, say “Only videos”. With picks selected, this voice
    command pauses Jude before a search that would clear them. End voice
    and use or clear your picks first, or enable **Keep picks across searches**
    where supported. Resuming alone never repeats the command.
11. Ask “When was the second photo taken?”, then “Show photos and videos
    from that day.” Jude uses its recorded capture date and keeps the other
    active filters. After a date answer you can also ask “Any videos from
    that week?”, “What about that month?” or “Photos from that year”.
    The week runs from Monday through Sunday, even across a month boundary.
    Say “the following week” to move ahead or “Go back to the previous
    search” to return to your earlier results.

    On the first page, try “Why did the second photo match?”,
    “When was it taken?” and “How about the third one?” You can ask about
    the first 20 items without losing your picks if the results are unchanged.
    After a date answer, ask “What about the next one?” or “How about the
    previous one?” Then “Why did that one match?” refers to the item you
    just discussed. Say “Open the next photo” to view the adjacent item.
    Jude stays on the same page and won't skip a video to find a photo.
    Ask “Where was that taken?” for the reviewed region of the item you
    just discussed. If Jude can’t confirm a single region, it says so.
    Jude doesn’t guess a street address or share coordinates.
    “What about the next one?” now asks about the next item’s region.
    Switch back to dates with “When was it taken?”
    For a video, ask “How long is item 2?” or “第二段视频多长？”
    Then “What about the next one?” asks for the next item’s length.
    Use the number shown in the results, even when the list also has
    photos. Jude checks the recorded length without playing the clip.
    If the length is missing, Jude says so.
    Once Jude confirms a region, try “Any videos from there?” or “Show
    photos and videos from the same place.” The search keeps your people,
    dates and other conditions. Say “Go back to the previous search” to
    return. Enable **Keep picks across searches** before changing the search
    if you want to retain supported picks.

    To revisit a place, start with a date range and one confirmed region.
    Ask “Show me earlier videos at the same place”. Jude names the dates
    it’s counting from. If it asks “How far back from January 2026?”, try
    “Two months, please”, “两个月吧” or “November 2025”. All three find
    November 2025 videos with the same people and place.

    You can also answer in two turns. Say “November” and Jude asks
    “Which year do you mean for November?” Reply “2025年” or “二零二五年的”.
    If you give the year first, Jude asks for the month. The matching thumbnails
    appear under the final answer. You can reopen the same chat between
    turns. Give both parts in consecutive replies within 15 minutes of
    the original “How far back?” question.

    Give a whole number from 1 to 12 in weeks, months or years, or name an
    earlier month and year. In this reply, “two months ago” also counts from
    the dates Jude just named. “A year earlier” moves January 2026 to
    January 2025. “Same period last year” uses the year before the current
    calendar year. Jude asks for a new date if an exact day such as
    February 29 is missing.

    If a follow-up finds nothing, try **Back to the last matches**.
    Like **Same place, a year earlier?**, it fills the message box so
    you can edit the question before choosing **Find**.

    In a first-page result preview, **Ask Jude when this was taken**
    drafts the question for the item currently shown. After the answer, tap
    **Photos and videos from that day** below the thumbnails. These actions
    fill an empty composer. Review and choose **Find** to send. An
    existing draft and your picks are preserved. A new search clears picks
    by default unless you have enabled **Keep picks across searches**.
12. To correct one selected person or place, try “Actually, I meant Sample
    Adult” or “Not Example region, but Sample lake.” Jude keeps the other
    conditions. If the name or the filter to replace is unclear, specify it
    or give a complete new search.

### 中文

1. 输入“小贾，帮我找一下 2024 年 9 月的照片”，点击 **查找**。点 **条件** 查看
   小贾实际使用的筛选条件，再点 **返回结果** 浏览。如果小贾问“我的照片”指什么，
   想找某个人出镜的照片时，可以回答已登记的姓名，例如“示例儿童”。想查整个
   相册库，就回答“整个相册库”。请在 15 分钟内回答，小贾会保留其他查找条件。
   超时后请重新说一遍完整的查找条件。
2. 继续说或输入“只看视频”，再说“换回照片”或“再换回照片”。小贾会保留
   2024 年 9 月和已选的人物、地点。问“八月的视频有吗？”会沿用年份、人物和地点。
   说“还是九月份，只看视频”时，如果当前选的是完整的九月，小贾只切换媒体类型。
   如果月份对不上，小贾会先请你确认。
   如果指定某个人后找不到视频，可以说“去掉人物限制”，保留日期和视频条件。
   说“把时间改成十月”会沿用原来的年份。“再早一个月呢”会回到九月。
   如果当前范围跨年，请明确说出年份。点缩略图即可打开。
   视频缩略图上的播放符号和 **1:16** 这样的数字表示视频时长。没有时长记录时，
   会显示 **打开视频**。只有一项结果时，也可以说“打开第1项”。
   翻页后，如果没有勾选照片或视频，可以说“有没有视频”或“只看最早那天”，
   也可以输入后点 **查找**。小贾会在所有页中查找。
   小贾会先确认原来的搜索结果仍然有效。想问第一页某一项的情况时，点
   **返回首批结果并继续提问**，已输入的文字会保留。
3. 要浏览更多结果，可以说或输入“下一页”或“上一页”。结果多时，直接说
   “跳到第十页”“翻到最后一页”或“回到第一页”。小贾只核对要去的那一页，
   保留在其他页面勾选的画面。如果没有这一页，会留在原处。
   可以点“继续”再说一次，或修改输入的页码。语音关闭时，点两个翻页箭头
   中间的数字，输入页码后点 **跳转**。正在输入的问题会保留。按缩略图上的编号打开
   画面，例如在第二页说或输入“打开第 21 项”。关闭预览会回到原来的回复。
   按编号预览和翻页都会保留已选画面。默认重新查找会清空勾选；
   想保留请参见下面的 **跨搜索保留选择**。
   想核对勾选的照片和视频，可以点结果旁的“已选”数量，输入“我选了哪些？”
   或在语音对话中说“查看已选画面”。列表会按勾选顺序显示各页选中的画面。
   问“我选的这些是什么时候拍的？”，可以查看已选画面中最早和最晚的拍摄日期。
   缺少日期的画面会单独计数。调整顺序不会改变日期。
   问“我选的第二项是哪天拍的？”或“我选的最后一项是什么时候拍的？”，
   小贾会按当前勾选顺序标出对应画面，即使它来自另一页。若你问的是照片，
   但该位置是视频，小贾会提醒你，并保留勾选顺序。
   问“我选的视频一共多长？”可以查看已选视频的总时长。想单独看某一项，
   可以问“我选的最后一项有多长？”。小贾会标明几段视频缺少时长，
   只用当前设备上已有的信息计算，不会打开视频。
   问“我选的视频里哪段最长？”，小贾会标出它在勾选列表中的位置。
   如有并列，会列出所有并列的编号。缺少时长时，只比较已知时长。
   若想预览第 2 项，可以说“打开我选的第二项”。
   点 **返回结果** 可以回到刚才浏览的那一页。说“查看已选画面”会直接打开
   列表并继续聆听，不会新增对话或播报。调整顺序前请先结束语音。
   也可以语音提出制作故事，再查看确认并点击页面上的故事操作。
   想预览时，点列表中的照片或视频名称，也可以说或输入“打开我选的第二项”。
   这里的“第二项”按当前勾选顺序计算。如果说“打开第 2 项”，则按搜索结果
   上的编号打开。小贾会在后台核对原页面的访问权限。打开预览时
   语音会话结束，视频需点播放。关闭预览后，刚才浏览的页面和勾选顺序
   都会保留。遇到服务繁忙的提示时，可以稍后重试。
   在任意一页都可以问“刚才找到了什么？”或“现在在找什么？”。
   想知道实际拍摄日期，可以问“最早和最晚是哪天拍的？”或“这些视频是什么时候录的？”
   小贾会查看所有匹配的页面，告诉你最早和最晚的拍摄日期，以及缺少日期的数量。
   询问视频日期时，原来的筛选条件不变。想切换类型，可以说“只看视频”。
   想知道全部看完要多久，可以问“这些视频一共多长？”。小贾会合计所有页面中
   匹配视频的时长，说明有几段缺少时长记录，不会播放视频。如果只想统计
   已勾选的视频，可以问“我选的视频一共多长？”。
   试试“哪段视频最长？”“看完这些视频要多久？”和“Which one’s the shortest?”。
   途中可以插问“现在筛选了哪些条件？”或“一共有多少项？”。如果结果里既有照片
   又有视频，请在明确提到视频后的 15 分钟内追问。插问数量不会重新计时。
   如果中途转而询问照片，回来时请再说一次“视频”。
   小贾只比较有时长记录的视频。如果有几段并列，会告诉你
   排在最前面那段的编号和所在页。比如回答是“第 45 项（第 3 页）”，先说
   “翻到第 3 页”，再说“打开第 45 项”。只问时长不会自动播放。如果每段视频
   都有时长记录，且最短或最长的那一段没有并列、就在第一页，可以接着问
   “这是什么时候拍的？”或说“打开它”。有并列或缺少时长时，请按编号选择。
   如果这些视频都拍于同一天，接着说“只看那天”就能看到当天的视频。
   如果视频分布在同一个月的好几天，可以问“那个月的视频呢？”
   如果对应的日期或月份不止一个，小贾会请你说得更具体些。问你是哪一天时，
   可以直接说“最早那一天”或“五月十二号”。如果都在同一个月，说“十二号”也行。
   在 15 分钟内紧接着回答，就会保留刚才指定的人物、地点和照片或视频类型。
   “这些照片拍了几天？”会统计实际拍照的天数。“这些照片相隔几天？”
   会比较最早和最晚的拍摄日期。假如只有 1 月 1 日和 1 月 31 日拍了照片，
   那就是拍了两天，前后相隔 30 天。也可以先问“最早的视频是哪天拍的？”，
   再说“只看那天”，查看那一天的所有匹配视频。
   还可以问“哪天拍的照片最多？”或“哪天录的视频最多？”。小贾会按拍摄日期
   统计所有页面的匹配结果。如果有几天并列最多，会说明并列情况，缺少日期的
   画面单独计数。原来的筛选条件和已选画面都会保留。
   例如，问完“哪天拍的照片最多？”后，如果只有一天最多，可以接着说
   “那就看看那一天”。想看同一天的视频，可以改问“那天还有视频吗？”
   人物和地点条件都会保留。
   小贾会返回第一页。只要结果没变，跨页勾选的画面和顺序都会保留。
   重新进入对话时会恢复结果，不会自动打开照片。
   想缩小范围，可以说“只看最早那天”。如果上一句问的是“这些视频是什么时候录的？”，
   小贾就会找出最早那天的所有匹配视频，即使它们分布在不同页面。
   接着问“那最晚那天呢？”，就能看到这批视频中拍得最晚的那一天。
   还可以说“只看视频最多的那天”。如果几天并列最多，小贾会保留当前结果，
   请你指定日期。找照片时，也可以先说“只看照片最多的那一天”，再问“那最早那天呢？”
   说“回到上一次搜索”可退回上一步。语音查找时，如果切换筛选条件会清空
   已选画面，小贾会先暂停。
4. 选中 2024 年 9 月整月后，说“下个月呢”或“下一月呢”，小贾会查找 10 月的照片。
   也可以直接问“那下个月的视频呢？”同时切换月份和类型。接着说“上一年的同月”，
   就是 2023 年 10 月。“去年同期”则以今天为准，查找去年相同的日期范围。
   也可以问“只看第一周”（1 到 7 日），再问“第二周的视频呢”（8 到 14 日）。
   “九月下旬”从 21 日算到月底，“上半年”指选中年份的 1 到 6 月。
5. 如果选中的整月没有结果，小贾可以建议试试上一条回复中有结果的月份。
   点选建议只会填入空白输入框。你可以先修改，再点 **查找** 发送。
6. 先说“找 2024 年 3 月 1 日的照片”，再说“前一天呢”和“只看当天的视频”。
   后两次查找都用 2024 年 2 月 29 日。“前天”则从今天往前推两天。
   如果当前范围有好几天，小贾会问你想从哪一天开始。
7. 先找 2023 年 12 月的照片，再问“那往后两个月的视频呢？”，小贾会找
   2024 年 2 月的视频。可以前后移动 1 到 12 天或 1 到 12 个月。
   “往前两个月”从选中的月份往前推。单独搜索“两个月前”时，从今天往前推。
8. 在私密对话里说“回到上一次搜索”，就能退回上次的筛选条件。再说一次可以
   再退一步。如果连续几次都没有找到，直接说“回到上次有结果的搜索”。
   重新打开同一段对话后，也可以从恢复的结果继续筛选。如果最近 20 轮对话
   中能够确定对应搜索，也可以说“回到上上次搜索”或“回到最初的搜索”。
   刚改了一个筛选条件，15 分钟内可以紧接着说“撤销上一步”或“Undo that”。
   如果中间问了别的问题或翻了页，请明确说“撤销上一次筛选”。这些说法只会
   改变查找范围，不会撤销对照片或故事的编辑。
9. 说“我说的是八月，不是九月”，小贾会先确认当前选的是九月，再改成八月。
   接着问“那会儿有视频吗？”，小贾会保留原来的年份、八月份和已选的人物、
   地点、说明文字等条件。
   也可以先说“找出示例儿童2032年9月的所有照片”，再问“那个月的全部视频呢？”
   接着说“全部照片”。两次追问都会保留人物和 2032 年 9 月。试用时把
   “示例儿童”换成相册里已确认的名字。
10. 可以直接说“帮我找 2024 年 9 月的照片和视频”，再说“只看视频”。
    日期会保留。想让照片重新显示，说“照片和视频都要”。
    从照片切换到视频后，试试“两种都看看吧”。如果前后两次查找只换了媒体
    类型，小贾会一起显示照片和视频。标准回复会告诉你总共有多少张照片、
    多少段视频。说“撤销上一次筛选”就能回到只看视频的状态，中间问过数量也可以。
    在第二页也能问“这些里面有没有视频？”。小贾会统计所有页，结果未变时保留
    已选画面的顺序。说“只看视频”可以切换筛选条件。如果新搜索会清空
    已有勾选，小贾会先暂停语音。请结束语音，使用或清空
    已选画面，或在支持时开启 **跨搜索保留选择**。点 **继续** 不会自动重发指令。
11. 问“第二张照片是什么时候拍的？”，再问“看看那天的照片和视频”。小贾会
    使用记录的拍摄日期，并保留其他已有条件。问完日期也可以接着问
    “那一周有视频吗？”“那个月呢？”或“那一年的照片呢？”。一周从周一算到
    周日，跨月也一样。说“下一周呢？”可往后查一周，说“回到上一次搜索”
    可恢复之前的结果。

    在第一页试试“为什么是第 2 项？”
    再问“那这张是哪天拍的？”“第三张呢？”前 20 项都可以这样追问。
    问完日期，还能接着问“下一张呢？”或“上一张呢？”。再问“这张为什么匹配？”
    指的就是刚聊到的那一项。想看相邻的照片，可以说“打开下一张”。
    小贾不会自动翻页，也不会跳过中间的视频。
    想知道刚才那张照片的拍摄地点，可以问“这张照片是在哪儿拍的？”
    小贾只回答已审核的地区。无法确定唯一地区时会直接说明，不猜测街道地址或透露坐标。
    这时问“下一张呢？”问的也是地点。想改问日期，直接说“这是哪天拍的？”
    想知道视频有多长，可以问“第 2 项视频多长？”再问“下一段呢？”
    照片和视频混排时，按缩略图上的编号提问。小贾只读时长记录，不会播放视频。
    没有时长记录时，小贾会直接说明。
    确认地区后，可以说“看看那里拍的视频”或“看看在同一个地方拍的照片和视频”。
    小贾会保留人物、日期等其他条件。说“回到上一次搜索”可以返回。
    想在新搜索后保留画面，可以先开启 **跨搜索保留选择**。

    选好日期范围并确认一个地区后，可以问“同一个地方早一点的视频呢？”
    小贾会说明从哪段时间往前推。比如，听到“从 2026 年 1 月算起，想往前多久？”
    可以回答“两个月吧”“Two months, please”或“2025 年 11 月”。这三种回答
    都会查找同一人物、同一地区在 2025 年 11 月的视频。

    也可以分两次回答。先说“2025 年”，小贾会问“你指的是 2025 年的哪个月？”
    再说“November”就行。先说“十一月”，小贾则会问年份，可以回答“二零二五年的”。日期补全后，
    匹配的缩略图会显示在最后一条回复下方。中途可以重新打开同一段对话。
    请从小贾问“想往前多久”算起，在 15 分钟内连续答完这两句。

    可以往前推 1 到 12 周、月或年，也可以直接说出更早的年份和月份。
    回答这句追问时，“两个月前”也从小贾刚刚说的日期算起。“往前一年”会从
    2026 年 1 月查到 2025 年 1 月。“去年同期”则以今天所在的年份为准。
    如果指定了 2 月 29 日，而目标年份没有这一天，小贾会请你重新指定日期。

    如果追问后没有找到匹配项，可以试试 **回到上次有结果的搜索**。
    和 **同一个地方，往前一年呢？** 一样，点选后还能修改问题，点 **查找** 才会发送。

    预览第一页的结果时，点 **问小贾拍摄日期**
    可为当前画面填写问题。得到回答后，可点缩略图下方的 **看当天照片和视频** 继续追问。
    这些操作只会填入空白输入框。检查后再点 **查找** 发送。已有草稿和勾选会
    保留。默认重新查找会清空勾选；开启 **跨搜索保留选择** 后可保留。
12. 想改掉一个已选人物或地点，可以说“我说的是示例成人”或“不是示例地区，
    是示例湖”。小贾会保留其他条件。如果姓名或要替换的条件不明确，请说清楚，
    或完整地重新提出查找。

### Keep picks and make a story / 保留选择并制作故事

In the local review build, ordinary private Search can suggest story frames.
Type or say “Find our Taiyuan trip, choose the best moments, and prepare
a birthday story”, or after a search, “Choose the best moments and prepare a
birthday story”. The named place must be recorded and match. You can also pick
a theme under **Suggest moments for…**. Review the proposed shots and choose
**Prepare draft** or **Cancel**. This works without a model.
See [Search to story](SEARCH_TO_STORY.md#preview-a-themed-story--预览主题故事)
for the selection limits and what the draft does.

本地审阅版的普通私密搜索可以建议故事画面。输入或说“找一下我们太原旅行的照片和视频，挑几个精彩瞬间，准备一个生日故事”，
或者搜索后说“从这些结果里挑几个精彩瞬间，做成生日故事”。指定地点必须有记录并且
匹配。也可以点 **让小贾建议故事画面…** 选择主题。核对后点 **准备草稿** 或 **取消**。这一流程无需调用模型。
选择范围和草稿说明见 [从搜索到故事](SEARCH_TO_STORY.md#preview-a-themed-story--预览主题故事)。

In a supported ordinary private search chat, pick a photo or video, then
choose **Keep picks across searches**. It is off by default. With it enabled,
up to 24 picks stay in order across successful searches, follow-ups and pages.
Reloading or reopening the same conversation in the same tab retains them with
the same authorized session. Picks do not carry to another account, library or
chat, and this option does not apply to scene search. Clearing the selection
ends the retained picks.

If Jude asks which month you mean, the held selection is shown as a count
until you answer. With the option enabled, you can reload and reopen the same
private conversation in the same signed-in tab. Jude rechecks access and the
earlier results before showing the picks again. The tab keeps IDs, order,
page references and enough information to check the result. It leaves media,
messages and credentials out of this selection record. The interface keeps
your chosen language when you reload the page.

If an earlier page is temporarily unavailable, choose **Retry picks** before
your next search. Jude checks the selection again, keeping your unsent text in
place. You can also clear the picks. A retry never resends the search.

In the local review build, pick at least two items in private Search. Before
opening the editor, type or say “Sort my picks oldest first”. A voice call ends
so you can review the thumbnails. You can also open **Review selection order**
and tap **Oldest first** or **Newest first**. The device sorts by recorded
capture day. Same-day picks keep their relative order and undated or invalid
dates leave a pick in its original slot. **Apply this order** changes the picks.
**Cancel** leaves them alone. The story stays unsaved.

If the optional local model is enabled, type a direction such as “Start with
childhood” and tap **Suggest order**. The model receives just this instruction
(up to 512 UTF-8 bytes). Photos, IDs, dates and chat history stay out of the
request to the model. Jude can also ask which end to start from or recommend
keeping your current order. The date buttons work without a model.

Type or say “Make a story from my picks” to check the order. The voice call
ends here. Choose **Shape a story with selected frames**, then **Arrange
chapters**. You can reuse your wording as a writing suggestion or edit it
first. Review the draft before choosing **Save to library**.

在支持的普通私密搜索对话中，先选择照片或视频，再开启 **跨搜索保留选择**。
该选项默认关闭。开启后，最多 24 项选择会按原顺序保留，涵盖成功的搜索、
追问和翻页。在相同授权会话中，刷新或在同一标签页重新打开同一段对话也会保留。
选择不会带到其他账号、相册库或对话，场景搜索不支持此选项。清空选择会结束保留。

如果小贾追问“哪个月”，回答前只显示已选数量。开启保留后，即使刷新页面，
也可以在同一登录标签页重新打开这段私密对话继续回答。再次显示画面前，小贾会
核对访问权限和之前的结果。标签页的会话记录只保存选择的标识、顺序、结果绑定和
页码引用，不保存媒体、消息或登录凭据。刷新后界面会保留你选择的语言。

如果之前的结果页暂时无法读取，请在下次查找前点 **重试恢复选择**。小贾会
重新核对已选画面，保留输入框里未发送的文字，也不会重发查找请求。你也可以
点 **清空选择**。

在本地审阅版中，先在私密查找中选好至少两项。打开编辑器前，可以输入或说
“把我选的从早到晚排一下”。语音通话会结束，方便你核对缩略图。也可以打开
**查看选择顺序**，点 **从早到晚** 或 **从晚到早**。设备按拍摄日期排序，
同一天的画面保持原来的先后顺序，日期缺失或无效的画面留在原位。点
**确认应用此顺序** 才会调整选择，点 **取消** 则保持原样。故事仍未保存。

如果启用了可选的本地模型，可以输入“从小时候讲起”，点 **建议顺序**。
模型只收到这段指令（最多 512 个 UTF-8 字节），不会收到照片、编号、
日期或聊天记录。小贾也可能请你选择从哪一天开始，或建议保留当前顺序。
直接按日期排序无需启用模型。

输入或说“帮我把我选的照片和视频整理成一个家庭故事，写得像散文一点。”
语音通话会结束，方便你核对顺序。点 **用所选画面编排故事**，再点 **整理章节**。
可以沿用刚才的话作为写作提示，或先改一改。核对草稿后自行决定是否 **保存到相册库**。

### A suggested next question / 建议的下一问

Jude may offer one next step under the latest private reply. Tap it to fill
the empty message box. Edit the question or choose **Find** to send it.

- With two visible clips of known length, Jude can suggest comparing them,
  then adding up the watch time across all matching videos.
- With dated photos, ask which day had the most photos, then narrow to that day.
- If your last filter left no matches, you can still return to the last matches
  after asking how many results there are or which filters are active.
- With two or more verified picks, “Make a story from my picks” opens a review.
  Nothing is sent or saved just because you tapped a suggestion.

小贾可能在最新的私密回复下方建议下一步。点一下建议，文字会填入空白输入框。
可以先修改，再点 **查找** 发送。

- 当前页面至少有两段已知时长的视频时，小贾可以先建议比较时长，再建议
  统计看完所有匹配视频需要多久。
- 照片有拍摄日期时，可以先问“哪天拍的照片最多？”，再只看那一天。
- 筛选后没有结果时，即使插问数量或当前条件，仍可返回上次有结果的搜索。
- 至少有两项已核对的选择时，发送“把已选画面编成故事”就能核对顺序。
  只点建议不会发送消息，也不会保存故事。

### Preferences and past conversations / 偏好与以往对话

**Local review only / 仅供本地审阅**

Try “I prefer short answers and slower speech” in a private chat. Type it or
say it during a voice session. Jude shows what will change. **Save preferences**
applies the change to your account across libraries. **Cancel** leaves your
settings unchanged. Voice input stops for review. A setting changed in another
tab must be reviewed again.

- “What are my preferences?” shows reply language, Search summary length and
  speech speed. “Reset my assistant preferences” asks before restoring defaults.
  You can also adjust each setting in **Manage conversations**.
- “Continue our chat about our seaside vacation” first looks for those words
  in your own recent questions in this library. With local Qwen explicitly
  enabled, a miss can also bring up questions about the same topic in
  different words or in another language. When Jude asks **Is this the
  chat?**, read the original question. **Open** continues that chat.
  If Jude offers February and you meant March, choose **Not this chat**,
  add “in March” to the topic and choose **Search**. With two or three
  suggestions you can choose **None of these**. Your current chat, results
  and unsent message stay in place while you look.

Questions expire after 30 days. Saved preferences last until you change or
reset them. Jude saves these settings only on request. If the experimental
local meaning search is enabled, a separate local model compares the topic
with recent questions from your account in this library. The model that
suggests alternate wording receives only what you just asked to look up.
Neither model receives replies, drafts, IDs or media for this lookup.
If nothing matches, try a date, a place or a phrase you remember.
If suggestions are unavailable, you can still search by the original wording.
**Stop waiting** keeps your current chat and lets you edit the topic.
With local meaning search, a topic like “videos from 2026” might fit two
conversations equally well. Choose **Compare two similar questions** to
read short excerpts. Check the question itself for the month you remember.
The date below it shows when you last used the chat. **Open** resumes it.
**Neither, try again** keeps your current chat and returns to the topic.
Editing the topic hides ordinary results. Undo the edit to bring them back
without a request. Rejected suggestions stay hidden until a new search.
Editing or leaving Jude dismisses a comparison. **All chats** leaves the filter.

Remember the date but not the words? When local meaning search is enabled,
include one complete date, such as “the kite video on January 15, 2026”.
If the search misses the exact phrase, choose **Chats mentioning that date**.
Jude shows up to three of your recent chats, with the date visible in each
question. An earlier question written as “2026年1月15日” can appear too.
Another activity on the same day can also appear. Read the excerpt before
choosing **Open**. Your current photos and unsent question stay put while
you browse. To search photos by capture date, use the ordinary Search box.

在私密对话里输入“以后用中文回答，简短一点，语速慢一点”，也可以直接说出来。
语音会话会先结束，方便你核对将要更改的偏好。点 **保存偏好** 后，设置对你账号
下的所有相册库生效。点 **取消** 可保留原设置。如果另一标签页已修改偏好，
请重新提问并核对。

- 问“我的偏好是什么”可查看回复语言、搜索摘要长度和语速。“重置我的助手偏好”
  需要你确认后才会恢复默认值。也可以打开 **管理对话**，逐项设置。
- 说“还记得我们上次聊的海边假期吗？”，小贾会先在当前相册库的提问中查找
  “海边假期”。如果没找到原话，且已启用本地 Qwen 话题推荐，小贾可以用
  不同说法或另一种语言查找。看到 **是这段对话吗？** 时，先核对提问原文，
  点 **打开** 即可接着聊。如果小贾找来的是二月，而你想找的是三月，点
  **不是这段对话**，在话题后补上“三月”，再点 **搜索**。有两三条推荐时
  可以点 **都不是**。查找期间会保留当前对话、搜索结果和未发送的消息。

提问保留 30 天，已保存的偏好会一直保留到你更改或重置为止。小贾只根据你的明确
要求保存偏好。若启用试用版语义查找，独立的本地模型会将话题与你在当前相册库中
最近的提问进行比较。负责提供近义词的模型只接收这次查找的话题。两个模型都不会
收到回复、草稿、编号或媒体。没找到时，可补充日期或地点。话题推荐暂不可用时，
仍可按当时用过的词查找。
点 **停止等待**，会保留当前对话和你输入的话题，方便修改。
启用本地语义查找后，如果“2026 年拍的视频”可能对应两段对话，可以点
**对比两条相近的提问**。从提问里核对你记得的月份。下方的日期是对话的
更新时间。点 **打开** 接着聊，或点 **都不是，换个说法** 回到输入框，
留在当前对话。
修改话题会隐藏普通结果，撤销修改即可恢复，无需再次发送请求。
主动收起的推荐在下次搜索前不会再出现。
修改话题或退出小贾会关闭对比，再次搜索才能重新对比。点 **全部对话** 退出筛选。

记得日期，想不起原话？启用本地语义查找后，可以输入完整日期，例如
“2026 年 1 月 15 日放风筝的视频”。如果没有匹配原话，可点
**提到这一天的对话**。小贾会显示最多 3 段近期对话，提问里写的是
“January 15, 2026”也能找到。同一天可能还做过别的事，先读提问片段，
再点**打开**。查看列表时，当前选中的照片和未发送的问题都会保留。
如果想按拍摄日期找照片，请用普通搜索。

### What Jude remembers / 小贾能记住什么

For search follow-ups, Jude checks up to 20 recent turns in the same private conversation.
Asking for a count or opening a result by position doesn't add a search step.
Jude checks access and result order again before showing the first page. If
you signed in again, changed libraries or the results changed, start a fresh
search. An unresolved exclusion still needs a complete revised question.
If “both” is unclear, say “include videos too” or “both photos and videos”.
If the last search changed several filters, name the one to change or
ask to go back to the previous search. A reference to an item's date belongs
to that private conversation and the current results. After a new search or
history jump, identify the item again. Only media you can access is included.

In a private search chat, try “Why result 2?”, “When was it taken?” and
“Open that one”. You can also ask “Show me more from that day” to keep
the person, place and text filters while narrowing the date. If the reference
is unclear, Jude asks you to choose a result. In the optional read-only agent
mode, tap the result to open it yourself.

搜索追问时，小贾回看同一段私密对话中最近的 20 轮。询问数量或按顺序打开某一项，
都不会多算一次搜索。恢复首页前，小贾会重新检查访问权限和结果顺序。
如果重新登录、切换了相册库或结果已经变化，请重新查找。如果小贾仍在确认
你想排除的内容，请先完整说一遍新的查找条件。
如果“两种”指代不明，可以说“把视频也加上”或“照片和视频都要”。如果上次
同时改了好几个条件，请指明要改哪一个，或说“回到上一次搜索”。画面的日期
只在当前私密对话和结果中作为追问依据。重新查找或返回历史结果后，请重新
指明画面。结果只包含你有权访问的照片和视频。

在私密查找对话里，可以连着问“为什么是第二张？”“这张是哪天拍的？”，
再说“帮我打开那张”。也可以说“就要这一天”，小贾会保留原来的人物、地点和
文字条件。指代不清时，小贾会请你选一项。使用可选的只读代理模式时，
需要自己点开结果。

### Find a saved story / 查找已保存的故事

When the private chat offers saved memories, try “Show me our saved stories
about the picnic” or “Do we have any saved memoirs about the lake?” Use
the words that appear in the saved text. “Find our saved memories about
the lake” checks both kinds. While the cards are visible, ask “What is
the second saved memory about?” to see a short excerpt. Then ask “What
chapters does it have?” and “What about the first one?” to compare both
outlines. If the second card is a story and you ask to
read a memoir at that position, Jude explains the mismatch and leaves
the cards in the same order. You can correct the request right away.

如果私密对话已启用回忆查找，可以问“请帮我找一下关于野餐的故事”或
“有没有关于海边的回忆录？”。想同时查找两类内容，就说“帮我找找关于
海边的回忆”。关键词需要和保存的文字相符。结果出现后，接着问
“第二段回忆讲了什么？”可以看到一小段原文。再问“那它有哪些章节？”，
就能看到第二项的目录。想看第一项的目录，接着问“那第一篇呢？”
即可。如果第二项是故事，误说成“读第二本回忆录”时，小贾会提醒你
核对类型，保留列表顺序，等你更正后再继续。

### Resume an unsent question / 继续编辑未发送的问题

If you choose **Stop waiting** or end voice mode while Jude is creating the conversation,
your question stays unsent. Check whether the conversation was created,
then edit your draft and choose **Find** when ready. If Jude has already
sent the question, check its status before sending it again.

小贾还在创建新对话时，点 **停止等待** 或结束语音，问题就不会发出。先点
**确认新对话是否已创建**，再编辑草稿，准备好后点 **查找**。如果问题
已经发送，请先查看请求状态，避免重复提交。

If you switch apps, this tab can hold an unsent question in memory for up to
15 minutes. Choose **Continue draft** when you return. Jude checks access and
the conversation revision before restoring the text. Reloading or closing the
tab clears it. A conversation can hold up to 200 requests. When it fills up,
start a new conversation. The old one remains readable during its retention period.

切换应用后，原标签页可在内存中暂存未发送的问题，最长 15 分钟。回来后点
**继续编辑草稿**，小贾会确认你仍有权限且原对话未改变，再恢复文字。刷新或
关闭标签页会清除暂存。每个对话最多可提交 200 次请求，达到上限时请新建对话。
原对话在保留期内仍可查看。

If a previous result is no longer current, choose **Edit last question**
when offered. Check the question and include any filters you still want.
Jude waits for you to choose **Find**.

如果原来的结果已失效，看到 **编辑上次的问题** 时可以点它，把想保留的
条件写进问题。确认后点 **查找** 才会发送。

The model-backed `agent_media_search_v1` lane has three typed read-only tools.
It cannot run shell commands, write SQL, change permissions or automatically save
or publish a story. Existing story reading, draft editing and playback actions
each have their own access checks.

## Voice interaction / 语音交流

On a phone, the top bar shows your library and microphone status.
Use **Hold to dictate** below the message box for a single recording.
You can review the text before sending. For a conversation, use
**Start voice** at the top.

在手机上，页面顶部显示当前相册库和麦克风状态。只想录一句时，
用输入框下方的 **按住说一句**，确认文字后再发送。想连续对话时，
点顶部的 **开始语音**。

Keep Jude visible during the call. Say “next page”, then use a
number shown on that page to open a result. Say “continue search” to ask a
follow-up. **Skip reply and speak** stops playback so you can take the next
turn. The microphone stays off during playback.

连续对话时，让小贾保持在前台。可以说“下一页”，再按页面上显示的编号
打开结果。说“继续查找”即可继续提问。播报时麦克风关闭。想先说话，可以点
**跳过播报，继续说**。

You can also type or say “Open the first one on this page”. On a page
numbered 21–40, this opens 21. “Open item 1” still means result 1.
“Open the last photo on this page” checks the last card. If it's a video,
Jude tells you so. Opening a preview ends the call and keeps your picks.

可以输入或说“打开本页第一项”。如果这一页的编号是 21 到 40，小贾会打开第 21 项。
“打开第 1 项”仍指编号 1。说“打开本页最后一张照片”时，如果最后一项是视频，
小贾会提醒你。打开预览会结束语音，已选画面会保留。

While browsing photos on page two, say “Include videos too”. Jude keeps
your other filters and shows the combined results from page one. Say
“Undo the last filter” to return to photos. If a new search would clear
your picks, use or clear them first, or enable **Keep picks across searches**
where supported.

看第二页照片时，说“视频也要”，小贾会保留其他条件，从第一页显示照片和视频。
说“撤销刚才的筛选”就能回到照片列表。如果新搜索会清空勾选，请先使用或清空
已选画面，或在支持时开启 **跨搜索保留选择**。

Use **Pause** or **End** at any time. Switching apps, changing accounts or
libraries, or losing confirmation of a request can interrupt the session.
Check the on-screen guidance before resuming. Outside a voice session,
recording, inserting the transcript and sending are separate actions. You
can type whenever the microphone or local speech service is unavailable.

可以随时点 **暂停** 或 **结束**。切换应用、账号或相册库，以及请求结果尚未
确认时，语音会话可能中断。请根据屏幕提示继续。语音会话以外，录音、插入
识别文字和发送是分开的操作。麦克风或本地语音服务不可用时可以用文字提问。

The [October 29 delivery](RELEASE_2026-10-29.md) recorded one server-side
speech search and audio reply. Latency and microphone behavior on a family
device still need a separate test.

## Recover a completed recognition request

If the page appears stuck after recognition, use the current request's server
receipt lookup. Do not repeatedly submit the recording or invent a new request
ID for an uncertain operation.

A successful, current-scope recognition receipt can restore its transcript into a
**review** state. Recovery leaves the microphone off and does not automatically
send a Search request. Use the transcript action to insert the wording, review
it, then Send. An existing typed draft is preserved. The submitted turn retains
the original ASR parent request ID, and reply audio has a separate linked receipt.

For an uncertain already-sent Search, recover the same request with GET instead
of starting another model action. A stale account/library/conversation receipt
cannot restore an active microphone or execute an action. Stored history and
returned cards do not bypass fresh authorization.

### Search context conflict (HTTP 409)

In the current client source, a context conflict hides stale active result cards
and reply audio while retaining the pending turn and text draft. The UI gives
guidance for the invalidated context and offers explicit Recover and Abandon
actions; it does not resend automatically. Recovery remains subject to current
server authorization and context checks. Token rotation invalidates the old
result context and receipts, so a fresh Search is required for a new context.
The focused client CJS and syntax checks and synthetic ASGI/Chromium case passed
with screenshot review. This is local source-preview evidence, not Windows
installation or family/device acceptance.

### Rolling back a release with a pending “my photos” question

The earlier reader in PR #165 rejects stored `library_scope` questions. The
15-minute window limits answers. A question can remain in history much longer.
Before deploying a writer, prepare the compatible fallback from commit
[`df4fde2f`](https://github.com/phoenixjyb/PhotoHouse/commit/df4fde2ffed7d739905c4c24c21fc005c38fc704)
or a newer reader that passes the same checks. This commit is the previous
application with a narrow reader update. It creates no new scope questions.

1. Verify both source trees with `tools/verify_current_source.py`. Run the
   pending intent, description and exclusion tests on both. Keep the reviewed
   configuration and the existing private workspace when switching readers.
2. In an isolated generated library, ask “Find my photos from September” on
   the writer. Reopen the same conversation on the fallback. Check its history
   and replay the request. A name alone must prompt for a complete search,
   with no results and no change to the original deadline.
3. Switch back within the deadline and give one registered name. Check the
   September and photo filters. Repeat after expiry and check that the old
   request still opens but its answer no longer runs a search. A fresh full
   search must work on either reader. Never delete private history to downgrade.

**回退说明**　如果小贾刚问过“查整个相册库还是找某个人？”，请使用上面的兼容版本回退。
旧版仍能打开原对话，收到简短回答时会请你重新说完整的条件。15 分钟是回答时限，
对话记录会保留。不要为了回退而删除记录。

## Search conversation context and qualification history

The October 30 release `daa7e14` introduced compact chat and a limited
conversation history. The later R10 native trial made two model calls.
The second turn asked for clarification and failed its required refinement.
The configuration, provider and cleanup checks passed. The trial missed its
rollout window. A later local parser fix handled “Refine the last search to
videos only”, which had previously returned `unsupported_negation`. The
original R10 outcome remains recorded as a failure.

In the current source, a date correction keeps the selected year when it is
unambiguous. An explicit year takes precedence. An ambiguous or unsupported
condition calls for clarification. Empty results keep the requested filters.

Search results and their recovery receipts are bound to the signed-in session.
Rotating the login token invalidates the previous result context. Reusing it
returns HTTP 409 and requires a fresh search. The 20 qualification-helper
checks cover session-rotation timing. Live authentication behavior requires
a separate test. See [Search v2](ASSISTANT_JOINT_SEARCH_V2.md#contract-and-compatibility)
for the context binding and source checks.

The app stores the authorized history for each private library conversation.
It rechecks ownership and revision on each request and passes recent exchanges
to Jude. This limits the context to the current account and library.

When optional automatic story refinement is deployed and enabled, a saved story
can queue a proposal bound to that exact revision. An existing story can also be
submitted explicitly. The reader distinguishes queued, processing, deferred,
failed and ready-for-review states. A ready proposal appears beside the original;
the owner decides whether to adopt it. Original contributions/audio remain
available. A changed story revision or access scope invalidates a stale proposal;
request retries do not create duplicate jobs.

Story refinement grounds public canonical names and authorized family context
before generation. Private names come from the current authorized library
catalog and account-scoped kinship graph. For currently selected photos, only
manual, reviewed face-to-person assignments can supply an identity spelling;
raw detections and unreviewed or ambiguous assignments do not. A mapping can
help spell a mentioned name, but it does not establish who attended an event.
Selected captions and family notes retain their provenance and access limits;
the recipe starts no new vision job and scans no unselected media.

Each proposal is tied to its story revision, access scope and name-context
fingerprint. A change to those inputs fences stale work. A busy context read
defers validation; a completed result is retained privately and revalidated
without generating again. Originals and audio remain unchanged, and every
proposal needs review before adoption.

The story and assistant model roles, shared runtime bounds, native qualification
and current rollout status are in the [technical role and privacy contract](STORY_GROUNDING_AND_CLOUD_PROOFREADING.md).
The new roles and name-grounding/cloud-preview UI are not live. Search and
grouping remain on their existing paths. Optional cloud proofreading is off and
unconfigured by default; it requires an exact preview and explicit per-send
consent, has no background send, and returns an unsaved review suggestion.

The current voice has not been replaced by this story change. Natural bilingual
voice deployment remains a separate feature.

## Privacy and review

Assistant request metadata, recognized text and private conversation exchanges
have the documented 30-day retention. Transient assistant recordings are not
saved as family memories. Original family contributions and their retained audio
use a different explicit save/consent path. Generated wording is a proposal;
selected-source story drafts remain unsaved and `needs_review` until adoption.

Broader search relevance, long oral-history intake, general agent workflows and
family/device experience remain [roadmap](ROADMAP.md) work. See
[architecture](ARCHITECTURE.md), [feature status](FEATURES.md),
[foreground voice controls](VOICE_SESSION_SPOKEN_CONTROLS.md) and
[private workspace](PRIVATE_ASSISTANT_TURNS_V1.md) for the detailed contracts.
