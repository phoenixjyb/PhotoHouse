import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const root = {};
vm.runInNewContext(fs.readFileSync(new URL('../../backend/app/ui/access/voice-session-control.js', import.meta.url), 'utf8'), root);
const classify = root.PhotoHouseVoiceSessionControl;
test('pick ordering is a whole-request preview, never approval, a type filter or a save', () => {
  for (const [text,direction] of [
    ['Sort my picks oldest first!', 'oldest_first'], ['安排一下',null],
    ['Please arrange my selection from newest to oldest.', 'newest_first'],
    ['Could you order my picks by date, oldest first?', 'oldest_first'],
    ['把我选的从早到晚排一下。','oldest_first'],['请把已选画面按拍摄日期从晚到早排序','newest_first'],
    ['我选的照片和视频从新到旧排','newest_first'], ['将已选的从旧到新排列','oldest_first'],
    ...['Oldest first','Sort all photos oldest first','Sort my picks oldest first and save',
      'do not sort my picks newest first','“把我选的从早到晚排一下”','把我选的照片从早到晚排一下',
      '按时间排序','请把已选画面从早到晚排一下，然后保存','把我选的从早到晚排一下\n分享',
      'Apply this order','确认应用此顺序','Sort my picks newest first\n','x'.repeat(130),null].map(text=>[text,null])
  ]){
    assert.equal(root.PhotoHouseVoicePickOrder(text),direction,text);
    assert.equal(classify(text),direction?'order_picks':null,text);
  }
});
test('recognizes only the complete Chinese and English controls', () => {
  for (const value of ['暂停', '暂停聆听', '暂停语音', 'pause', 'pause listening', 'pause voice chat', 'pause voice search', 'stop']) assert.equal(classify(value), 'pause', value);
  for (const value of ['结束', '结束语音', '结束对话', '停止聆听', 'end voice chat', 'end voice search', 'stop listening']) assert.equal(classify(value), 'end', value);
});
test('accepts terminal ASR punctuation case and surrounding whitespace', () => {
  for (const [value, expected] of [[' 暂停。 ', 'pause'], ['PAUSE!?', 'pause'], ['\nStop listening！\t', 'end'], [' 结束语音。！？', 'end']]) assert.equal(classify(value), expected, value);
});
test('negated quoted compound or near-match requests are never controls', () => {
  for (const value of ['不要暂停', '不要结束语音', '找暂停时拍的照片', 'pause the video', 'please pause', '暂停，然后找照片', '结束语音后找照片', '“暂停”', '"pause"', 'stop listening to music', 'unpause', 'pause,', 'pause\nlistening', 'pause\u200blistening', 'pause…', '暂停吧', 'end', 'resume', '继续', '.pause', '。暂停', 'pa.use', 'pause .', '暂停 。']) assert.equal(classify(value), null, value);
});
test('rejects absent oversized or malformed transcript values', () => {
  for (const value of [null, undefined, 1, {}, '', '   ', ' '.repeat(1024) + 'pause', '\ud800pause', 'pause\udfff']) assert.equal(classify(value), null);
});

test('recognizes only complete Web reading-continuation commands', () => {
  for (const value of ['继续朗读', '继续读', '读下一段', 'continue reading', 'read the next part', 'read the next segment', ' CONTINUE READING。 ']) assert.equal(classify(value), 'continue_reading', value);
  for (const value of ['继续', '不要继续朗读', '继续朗读另一章', 'continue reading about Jane', 'please continue reading', '“继续朗读”', 'read the next part of another story']) assert.equal(classify(value), null, value);
});

test('result paging recognizes only whole page commands', () => {
  for (const value of ['下一页', ' 翻到下一页。', 'Next page!', 'Show the next page']) assert.equal(classify(value), 'next_page', value);
  for (const value of ['上一页', '翻到上一页。', 'PREVIOUS PAGE', 'show the previous page']) assert.equal(classify(value), 'previous_page', value);
  for (const value of ['下一张', '别翻到下一页', '找“下一页”', '上一页的视频', '下一页，然后打开', 'next', 'page 2',
    'show photos on the next page', '“previous page”', 'no next page', 'next page or previous page']) assert.equal(classify(value), null, value);
});

test('explicit page jumps are distinct from card numbers, quoted search and extra conditions', () => {
  const destination=root.PhotoHouseVoicePageDestination;
  for(const [text,number] of [
    ['跳到第十页',10],['请帮我翻到第 ２１ 页。',21],['回到第一页',1],['第 一 页',1],['请翻到最后一页','last'],
    ['Go to page 10',10],['Can you show me the third page?',3],['Please, take me to page twenty-one',21],
    ['The last page please','last'],['Go back to the first page.',1],['Jump to the 92nd page',92],
    ['SHOW PAGE NUMBER ４３!',43],['转到第五千页',5000],['Go to page 5001',5001]
  ]){
    assert.equal(destination(text),number,text);
    assert.equal(classify(text),'jump_page',text);
    assert.equal(root.PhotoHouseVoiceResultTarget(text,true),null,text);
  }
  for(const q of ['page 2','第2页','打开第2项','Show me the second video','Open the first photo on this page',
    'go to page zero','go to page 0','Go to the 11st page','go to page 3 of videos','the page before this',
    'go to page two and open item 21','go to page 1.5','上上页','跳到第两页','不要去第三页','“翻到最后一页”',
    '找最后一页的照片','回到第2页并发给我','Go to\npage 2','請給我最後一張照片','go to page -1', ' '.repeat(128)+'last page',null]){
    assert.equal(destination(q),null,q);
    assert.notEqual(classify(q),'jump_page',q);
  }
});

test('only whole media filters may rejoin a paged search and none are local controls', () => {
  for (const text of [' 只看照片！ ', '只看视频。', 'Only photos?', 'ONLY VIDEOS',
    '视频呢？', '那照片呢', 'What about videos?', 'HOW ABOUT PHOTOS!',
    '再换回照片。', '换回照片', '改回视频', '换成视频', '切回照片', 'Show me videos instead.',
    'Back to photos!', 'Go back to videos', 'SWITCH BACK TO PHOTOS', 'Photos instead',
    'Show me the videos from that month', 'Do we have any videos from then?',
    'Could I see just the videos?', 'Of those, just the photos', '那只看视频吧', '那个月有拍视频吗？',
    '有照片吗？', '有没有视频', 'Any videos?', 'Do we have any photos?', 'Are there any videos?']) {
    assert.equal(root.PhotoHouseVoiceMediaFilter(text), true);
    assert.equal(classify(text), null);
  }
  for (const text of ['别只看视频', '只看视频和照片', '“只看照片”', '只看视频，打开第21项', '只看视频 。',
    'what about videos in May', 'How about videos and photos?', '“视频呢”', '那视频呢，发给我',
    'Any videos in July?', 'Do we have photos or videos?', '有视频吗，打开第二个', '有没有“照片”',
    '不要换回照片', '再换回照片，打开第21项', '下个月呢', '“换回照片”', 'Show me videos',
    'back to photos from May', 'show me videos instead and share them', 'Do not switch to photos',
    'not only videos', 'only photos in March', 'Show me videos from that month and share one',
    '那个月有拍视频吗？打开它', 'Could we see both?', '只看视频吧，不要昨天的',
    '"only photos"', 'videos', 'only\nvideos', ' '.repeat(65)+'only photos', null, {}])
    assert.equal(root.PhotoHouseVoiceMediaFilter(text), false);
});

test('all-media replies can refine a later page without admitting a new search or another action', () => {
  for (const text of [
    'Include videos too', 'Videos too!', 'also include photos', 'Show both photos and videos',
    'Show me both videos and photos', '照片和视频都看看', '视频也要', '也要照片', '把视频也加上吧',
    'All photos.', 'All the videos', 'All of the videos?', 'Show all the videos from the same month',
    'Show me all the photos from that month', 'Can we see all pictures from that day?',
    'ALL VIDEOS FROM THE SAME WEEK', 'All images from that year', '全部照片', '所有的图片',
    '那个月的全部视频呢？', '同一个月的所有照片', '当天的所有视频', '同一周的全部相片', '那一年的所有影片'
  ]) {
    assert.equal(root.PhotoHouseVoiceMediaFilter(text), true, text);
    assert.equal(classify(text), null, text);
  }
  for (const text of [
    'show me both', 'both people', 'include videos too and save', '视频也要，发给她', '不要把视频也加上',
    'Show all photos', 'Find all photos', '不是所有照片', '找所有照片', 'All photos from January',
    'Show all the photos from the same month and open the first', 'all videos except those',
    'all photos and videos', 'all videos in 2025', 'All videos of Sam', 'not all photos', '“全部照片”',
    '同一天的所有照片和视频', '去年全部照片', '所有视频，打开第一个', '每个月的全部照片', 'all\nphotos'
  ]) assert.equal(root.PhotoHouseVoiceMediaFilter(text), false, text);
});

test('a whole story request reviews picks without implying a save or a share', () => {
  for(const text of ['Make a story from my picks','Turn my picks into a family story.',
    '把已选画面编成故事','把我选的照片做成故事','帮我把我选的照片和视频整理成一个家庭故事，写得像散文一点。'])
    assert.equal(classify(text),'review_story',text);
  for(const text of ['“把我选的照片做成故事”','把我选的照片做成故事并分享','不要把我选的照片做成故事',
    'Make a story from my picks and save it','Show my stories','Play a family story','Make a story from all photos'])
    assert.equal(classify(text),null,text);
});

test('search history needs a complete private request, distinct from page and photo navigation', () => {
  const history = root.PhotoHouseVoiceSearchHistory;
  for (const text of [
    '回到上上次搜索', '回到最初的搜索。', 'Go back two searches', 'Take me back to the first search.',
    '回到上一次搜索。', '返回上一组结果', '回到上次有结果的搜索', '撤销刚才的筛选条件',
    'Undo the last filter.', 'UNDO THAT LAST FILTER!', 'Back to the previous results',
    '撤销刚刚的筛选。', '刚刚那个筛选撤掉吧', 'Undo that filter.',
    'Go back to my previous search', 'Go back to the last search with matches.', 'Back to the last matches?'
  ]) {
    assert.equal(history(text), true, text);
    assert.equal(classify(text), null);
    assert.equal(root.PhotoHouseVoiceMediaFilter(text), false);
    assert.equal(root.PhotoHouseVoiceDayFilter(text), false);
  }
  for (const text of [
    // On a later page a short "that" could mean the navigation, not a filter.
    'back', 'undo', 'Undo that', '撤销上一步', 'Undo my story', 'the last search', 'Previous page', 'previous photo',
    '不要撤销刚才的筛选', '上一张', '回到上一次搜索并打开第一张', '“撤销上次筛选”',
    'Undo the last filter and share', 'undo\nthe last filter', '  '.repeat(64)+'undo the last filter', null, {}
  ]) assert.equal(history(text), false, text);
});

test('later-page day filters are full Search requests and never local voice actions', () => {
  const isDay = root.PhotoHouseVoiceDayFilter;
  for (const text of [
    '请帮我看看最早那天的照片。', '只看最晚 那天', '那就看最近那一天录的视频吧',
    '那最早的一天呢？', '看看最晚一天拍的照片', '最晚那天呢？', 'And the earliest day?',
    'Show only the earliest day', 'What about videos from the latest day?',
    'Only photos on the earliest recorded date', 'Can we just see the videos from the latest day?',
    'Show the busiest day', 'Could you show me the day with the most videos, please?',
    '请给我看看拍的视频最多的那天吧', '只看照片最多的那一天',
    '那就看看那一天', '只看那天', 'Show me that day', 'Just that day', 'Can I see the same day?',
    'Could you show me the most recent day, please?', '  AND HOW ABOUT THE LATEST DATE! '
  ]) {
    assert.equal(isDay(text), true, text);
    assert.equal(classify(text), null);
    assert.equal(root.PhotoHouseVoiceMediaFilter(text), false);
  }
  for (const text of [
    '不要最早那天', '第二页最早那天', '最晚那天，打开第一张', '“只看最早那天”', '最近一天', '最近的一天',
    'Show the first day of August', 'Show only the earliest day and share it', 'Open the oldest one',
    'Not the most recent day', 'Only the latest day in July', 'And the latest day,please',
    'Find photos containing "the earliest day"', 'And the earliest day of January',
    'Which day had the most photos?', 'Show the busiest day and open the first one',
    '只看照片最多的那一天并分享', '“只看视频最多的那天”', 'Show the day with the most photos of Jane',
    'that day', 'on that day', 'Show me that day and send it', '不要只看那天', '那就看看那一天，删除照片',
    'earliest\nday', ' '.repeat(128)+'latest day', null, {}
  ]) assert.equal(isDay(text), false, text);
});

test('recognizes an exact spoken return from paged results', () => {
  for (const value of ['继续查找', ' 继续查找。 ', 'Continue search!']) assert.equal(classify(value), 'continue_search', value);
  for (const value of ['继续查找视频', '不要继续查找', '“继续查找”', 'continue search for videos', 'continue searching']) assert.equal(classify(value), null, value);
});

test('numbered calendar days rejoin Search without becoming page navigation or result numbers', () => {
  for (const text of ['What about the 31st?', 'Just the 2nd', 'On the twenty-first', '只看１号',
    '那十四号的视频呢？', '二号', '不是31号，是1号', 'I meant the 2nd', 'Show me videos from the fifteenth',
    'Any photos on the 3rd?', 'Only videos from the 21st', 'on the 11th', '只看二十九日']) {
    assert.equal(root.PhotoHouseVoiceDayFilter(text), true, text);
    assert.equal(root.PhotoHouseVoiceResultNumber(text), null, text);
    assert.equal(classify(text), null, text);
  }
  for (const text of ['Open the 31st result', '打开第2项', 'the 2nd photo', '2号线', '删除3号的照片',
    'what about the 12nd?', '只看1号和2号', 'the 5th', 'on the second page', 'on the first week',
    'on the thirty-second', 'just the 0th', 'only the 32nd', 'only the 1st and play it',
    'on the\nfirst', '不是1号，是2号，打开第1张', '“只看2号”', null, {}])
    assert.equal(root.PhotoHouseVoiceDayFilter(text), false, text);
});

test('reviewing current picks never absorbs selection edits, quoted text or sharing requests', () => {
  for (const value of ['我选了哪些？', '我选了几张', '查看选择顺序', '看看我选的。',
    'What did I pick?', 'How many have I selected?', 'SHOW MY PICKS!', 'Review my selection',
    'What dates do my picks cover?', 'When were the ones I picked taken?', 'When were my picks taken?',
    '我选的这些是什么时候拍的？', '我选的这些是哪天拍的', '已选画面的拍摄日期', '我选了几张照片和几段视频'])
    assert.equal(classify(value), 'show_picks', value);
  for (const value of ['我选了哪些视频', '不要查看已选', '“查看已选”', '查看已选，然后分享', '打开第一个已选画面',
    'Show my picks and share', 'Show someone else’s picks', 'Review my selection in May',
    'Select my picks', 'Remove my picks', 'What did I pick yesterday?', 'Show me "my picks"',
    'What dates do these results cover?', 'When were my picks taken and where?',
    'What dates do my picks cover? Share them', '我选的这些是什么时候拍的，发给我', '这些是哪天拍的'])
    assert.equal(classify(value), null, value);
});

test('pick-date questions address selection order, never a search result or an open action', () => {
  for (const [words,number,kind] of [
    ['When was my second pick taken?',2,null], ['When was the first one I picked taken?',1,null],
    ['When was the 3rd photo I selected taken?',3,'image'], ['When was my last pick taken?', 'last',null],
    ['When was the twenty-fourth video I picked recorded?',24,'video'],
    ['我选的第二项是哪天拍的？',2,null], ['我选中的第２张照片是什么时候拍的',2,'image'],
    ['我选的最后一段视频是哪天录的？','last','video'], ['已选第 12 项的拍摄日期',12,null],
  ]) {
    assert.equal(classify(words),'show_picks',words);
    const pick=root.PhotoHouseVoicePickDate(words);
    assert.equal(pick?.number,number,words);
    assert.equal(pick?.kind,kind,words);
    assert.equal(root.PhotoHouseVoiceResultTarget(words,true),null);
  }
  for (const words of ['What dates do my picks cover?', 'When was the second one taken?', '我选的这些是哪天拍的',
    'When was my 2st pick taken?', '我选的第零张是哪天拍的', 'When was the second one I picked yesterday taken?',
    '“我选的第二项是哪天拍的”','我选的第二项是哪天拍的，打开它', 'When was my first pick taken and where?',
    'Open the third one I picked', 'When was my\nlast pick taken?', null, {}, ' '.repeat(129)+'When was my last pick taken?'])
    assert.equal(root.PhotoHouseVoicePickDate(words), null, words);
});

test('duration questions distinguish selected clips from Search and use selection order', () => {
  for(const words of ['How long are the videos I picked in total?', '我勾选的视频一共多长？',
    '已选视频总时长', '我选的这些视频加起来有多久', 'How long are my selected videos?',
    'What’s the combined length of the videos I selected?']){
    assert.equal(classify(words),'show_picks',words);
    const detail=root.PhotoHouseVoicePickDetail(words);
    assert.equal(detail?.duration,true);
    assert.equal(detail?.all,true);
    assert.equal(root.PhotoHouseVoicePickDate(words),null);
    assert.equal(root.PhotoHouseVoicePickOpen(words),null);
  }
  for(const [words,number,kind] of [
    ['How long is my second pick?',2,null],['How long is the last video I picked?', 'last','video'],
    ['我选的第２段视频有多长？',2,'video'],['已选最后一项的时长是多少？','last',null]
  ]){
    assert.equal(classify(words),'show_picks',words);
    const detail=root.PhotoHouseVoicePickDetail(words);
    assert.equal(detail?.duration,true);
    assert.equal(detail.number,number);
    assert.equal(detail.kind,kind);
    assert.equal(root.PhotoHouseVoicePickOpen(words),null);
  }
  for(const words of ['视频一共多长？','这些视频的总时长','How long is the first video?',
    'How long is my 2st pick?', 'What is the length of my last pick and open it?',
    '我选的第二段视频有多长，发给家人','我不想知道我选的视频一共多长','“已选视频总时长”',
    'How long are the videos I picked last year?', 'How long is my\nfirst pick?',null,{}]){
    assert.equal(classify(words),null,words);
    assert.equal(root.PhotoHouseVoicePickDetail(words),null);
  }
});
test('only an explicit comparison of the picks can rank their video lengths locally',()=>{
  for(const [words,compare] of [
    ['Which of my selected clips is shortest?', 'shortest'],['Which video I picked is the longest?', 'longest'],
    ['What’s the shortest video I selected?', 'shortest'],['Which of the videos I picked is longest?', 'longest'],
    ['我选的视频哪个最长？','longest'],['我选的哪段视频最短？','shortest'],
    ['我勾选的这些视频里，哪一段最短？','shortest'],['已选视频中哪个最长？','longest']
  ]){
    assert.equal(classify(words),'show_picks',words);
    assert.deepEqual({...root.PhotoHouseVoicePickDetail(words)},{all:true,duration:true,compare});
    assert.equal(root.PhotoHouseVoicePickOpen(words),null);
  }
  for(const words of ['Which video is longest?', 'Which of my videos is shortest?',
    'Open the longest video I picked', 'Which of my selected clips is longest and why?',
    'Which of my selected videos is shortest in September?', '我选的视频哪个最长，发给家人',
    '已选视频中哪个最长\n', '这些视频哪个最短', '不要比较我选的视频哪个最长', '“我选的视频哪个最长”']){
    assert.equal(root.PhotoHouseVoicePickDetail(words),null,words);
    assert.notEqual(classify(words),'show_picks',words);
  }
});
test('only an explicit preview refers to the order of picks instead of the gallery', () => {
  for (const [words,number,kind] of [
    ['Open my second pick',2,null], ['Could you show me my last pick?', 'last',null],
    ['Preview the third video I picked',3,'video'],['Please open the 12th photo I selected.',12,'image'],
    ['Open the first one I picked',1,null],['打开我选的第二张照片',2,'image'],
    ['请帮我打开我选中的最后一段视频。','last','video'],['看看已选第 １２ 项',12,null],
    ['预览我选的第一项',1,null], ['打开我选中的第二十四个视频',24,'video'],
  ]) {
    assert.equal(classify(words),'open_pick',words);
    const pick=root.PhotoHouseVoicePickOpen(words);
    assert.equal(pick?.number,number,words);
    assert.equal(pick?.kind,kind,words);
    assert.equal(root.PhotoHouseVoicePickDate(words),null);
    assert.equal(root.PhotoHouseVoiceResultTarget(words,true),null);
  }
  for (const words of ['Open the second result','打开第一个结果','What did I pick?', 'Show my picks',
    'Open my 2st pick','我选的第二张照片','打开我选的第零张', '“打开我选的第一张”','不要打开我选的第一张',
    'Open my second pick and share it','打开已选第1项并删除','Open my last pick from yesterday',
    'Play the first video I selected','Show the second photo','Open my\nsecond pick','open her first pick',
    'Select my second pick',null,{},' '.repeat(129)+'Open my first pick']) {
    assert.equal(root.PhotoHouseVoicePickOpen(words),null,words);
    assert.notEqual(classify(words),'open_pick');
  }
});

test('paged results recognize complete bilingual numbered commands', () => {
  const number = root.PhotoHouseVoiceResultNumber;
  for (const [input, expected] of [
    ['打开第21项', 21], ['打开第二十一项。', 21], [' 打开第２３个结果 ', 23],
    ['打开第一百零二项', 102], ['打开第一千零一十项', 1010], ['Open item 21.', 21],
    ['open item twenty-one', 21], ['open result number eighty six', 86],
    ['open the 21st result', 21], ['open the 112th result', 112],
    ['Open the twenty-second result.', 22], ['open the forty first item', 41],
    ['open the twentieth result', 20], ['open the ninth result', 9],
    ['打开第二十二张。', 22], ['打开第２２条结果', 22],
  ]) assert.equal(number(input), expected, input);
  for (const input of [
    '打开第一百二项', '打开第一百零二十项', '打开第零项', '不要打开第21项',
    '打开第21项，然后找视频', '打开编号21', '“打开第21项”', 'open item 0',
    'open item 021', 'open item 21 or 22', 'do not open item 21', 'open the 21th result',
    'open item twenty thirteen', 'open item\n21', 'open the twenty-twelfth item', 'open the second photo',
    'open the second result and search again', '打开第二十二张和第二十三张', null,
  ]) assert.equal(number(input), null, input);
});

test('a visible ordinal preview keeps the requested media kind and a global item number', () => {
  const preview = root.PhotoHouseVoiceResultTarget;
  for (const [input, number, kind] of [
    ['Open the 2nd.', 2, null], ['Can you open the second?', 2, null],
    ['Open the twenty-first one', 21, null], ['Open the twenty first', 21, null],
    ['Could you please open the 112th picture?', 112, 'image'],
    ['Show me the twenty-first photo.', 21, 'image'],
    ['Open the 3rd video, please', 3, 'video'],
    ['Show the twenty-second clip!', 22, 'video'], ['请打开第２个。', 2, null],
    ['麻烦你帮我打开第二十一张照片吧', 21, 'image'], ['查看第3张图片', 3, 'image'],
    ['打开第二个视频', 2, 'video'], ['帮我看看第二段视频好吗？', 2, 'video'],
  ]) {
    assert.equal(preview(input), null, 'normal first-page requests stay conversational');
    const item = preview(input, true);
    assert.equal(item?.number, number, input);
    assert.equal(item?.kind, kind, input);
  }
  assert.equal(preview('打开第２张').kind, 'image');
  assert.equal(preview('打开第２项。').number, 2);
  for (const input of [
    'Show me the second', 'the 2nd', 'On the second', 'Open the 2nd on the 5th',
    'open number 2', 'open number two', '打开编号２', 'Open the 12nd', 'Open the 101th clip',
    'Show the twenty-twelfth video', 'Show me both', 'Show us the last clip', '请打开第零个', '打开第2st', '看第二号',
    'Don’t open the 2nd', '“打开第二张”', 'open the 2nd and share it', 'Open the\nsecond',
    '打开第二个和第三个', '不要打开第二段视频', '打开第二个然后删除它', null,
  ]) assert.equal(preview(input, true), null, input);
});

test('only explicit page-relative requests translate positions to the displayed labels', () => {
  const preview = root.PhotoHouseVoiceResultTarget;
  const page = {page:3,page_size:20,items:Array(5).fill({})};
  for (const [words, number, kind] of [
    ['Open the first one on this page',41,null], ['Show me the 2nd photo on this page.',42,'image'],
    ['Could you open the last video on this page?',45,'video'], ['Open the last one on this page, please',45,null],
    ['请打开这一页的第一张照片',41,'image'], ['看看本页第２个。',42,null],
    ['打开这页最后一项',45,null], ['打开本页的最后一段视频',45,'video']
  ]) {
    assert.equal(preview(words,true),null,words);
    const item=preview(words,true,page);
    assert.equal(item?.number,number,words);
    assert.equal(item?.kind,kind,words);
  }
  assert.equal(preview('Open item 1',true,page).number,1);
  assert.equal(preview('打开第一张',true,page).number,1);
  assert.equal(preview('Open the first one on this page',false,{items:[{}]}).number,1);
  for (const words of ['Open the sixth item on this page', 'Open the first item on the next page',
    'Open item 1 on this page and share it', 'Open the last one', 'Open the first page',
    '不要打开本页第一张', '打开上页的第一张', '打开本页第六项', '打开这页第一张然后删除', '本页最后一张'])
    assert.equal(preview(words,true,page),null,words);
  for (const invalid of [null,{}, {items:[]}, {...page,page:0}, {...page,page_size:3}, {...page,page:1.1}])
    assert.equal(preview('打开本页最后一张',true,invalid),null);
});
