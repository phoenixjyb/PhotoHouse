/* Exact foreground voice controls. Typed browsing shares paging and result numbers. */
((root) => {
  'use strict';
  const pause = new Set(['暂停', '暂停聆听', '暂停语音', 'pause', 'pause listening', 'pause voice chat', 'pause voice search', 'stop']);
  const reading = new Set(['继续朗读', '继续读', '读下一段', 'continue reading', 'read the next part', 'read the next segment']);
  const search = new Set(['继续查找', 'continue search']);
  const next = new Set(['下一页', '翻到下一页', 'next page', 'show the next page']);
  const previous = new Set(['上一页', '翻到上一页', 'previous page', 'show the previous page']);
  const picks = new Set([
    '查看已选', '查看已选画面', '看看我选的', '我选了哪些', '我选了哪几张', '我选了几个',
    '我选了多少张', '我选了多少项', '我选了几张', '我选了什么', '查看选择顺序',
    'show my picks', 'show me my picks', 'what did i pick', 'what have i picked',
    'what did i select', 'what have i selected', 'how many did i pick', 'how many have i selected',
    'review my selection', 'show my selection', 'show me my selection',
    '我选的这些是什么时候拍的', '我选的这些是哪天拍的', '我选的是什么时候拍的', '我选的这些是哪几天拍的',
    '已选画面的拍摄日期', '我选了几张照片和几段视频',
    'what dates do my picks cover', 'what dates do my picks span', 'what dates does my selection cover',
    'when were my picks taken', 'when were the ones i picked taken', 'how many photos and videos did i pick'
  ]);
  const mediaFilters = new Set([
    '只看视频', '只看照片', '视频呢', '照片呢', '那视频呢', '那照片呢',
    '有没有视频', '有没有照片', '有视频吗', '有照片吗',
    '换成视频', '换成照片', '换回视频', '换回照片', '再换回视频', '再换回照片',
    '切回视频', '切回照片', '改回视频', '改回照片',
    'videos instead', 'photos instead', 'show me videos instead', 'show me photos instead',
    'back to videos', 'back to photos', 'go back to videos', 'go back to photos',
    'switch to videos', 'switch to photos', 'switch back to videos', 'switch back to photos',
    'any videos', 'any photos', 'do we have any videos', 'do we have any photos',
    'are there any videos', 'are there any photos',
    'only videos', 'only photos', 'what about videos', 'what about photos',
    'how about videos', 'how about photos'
  ]);
  const end = new Set(['结束', '结束语音', '结束对话', '停止聆听', 'end voice chat', 'end voice search', 'stop listening']);
  // Navigation to review only. Do not consume a request to save or share.
  const storyEn = /^(?:please |can you |could you )?(?:(?:make|create|write|draft) a (?:family )?story (?:from|with) (?:my picks|my selection|my selected (?:photos|videos))|turn my picks into a (?:family )?story)(?: in prose)?$/u;
  const storyZh = /^(?:请)?(?:帮我)?(?:把|用)?(?:我选的|我选中的|已选的?)(?:照片和视频|照片|视频|画面|这些)?(?:做成|写成|编成|整理成|写|做)(?:一个|一篇)?(?:家庭)?故事(?:[，, ]*写得像散文一点)?$/u;
  // Only preview an order for the current picks. Never apply it by voice.
  root.PhotoHouseVoicePickOrder = text => {
    if(typeof text!=='string'||text.length>128||/[\r\n]/.test(text))return null;
    const s=text.trim().toLowerCase().replace(/[.!?。！？]+$/u,'');
    const en=/^(?:please |can you |could you )?(?:sort|arrange|order) my (?:picks|selection) (?:by date,? )?(oldest first|newest first|from oldest to newest|from newest to oldest)$/u.exec(s);
    const zh=/^(?:请)?(?:帮我)?(?:把|将)?(?:我选的|已选的?)(?:画面|照片和视频|这些)?(?:按(?:拍摄)?日期)?(从早到晚|从晚到早|从新到旧|从旧到新)(?:排序|排列|排一下|排)?$/u.exec(s);
    if(en)return en[1].includes('oldest first')||en[1].endsWith('to newest')?'oldest_first':'newest_first';
    return zh?(['从早到晚','从旧到新'].includes(zh[1])?'oldest_first':'newest_first'):null;
  };
  // This is intentionally not a natural-language intent parser. Quotes, negation,
  // internal punctuation and additional words must remain ordinary requests.
  root.PhotoHouseVoiceSessionControl = text => {
    if (typeof text !== 'string' || text.length > 1024 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text)) return null;
    const value = text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, '');
    return pause.has(value) ? 'pause' : end.has(value) ? 'end' :
      reading.has(value) ? 'continue_reading' : search.has(value) ? 'continue_search' :
      storyEn.test(value)||storyZh.test(value) ? 'review_story' :
      root.PhotoHouseVoicePickOrder(text) ? 'order_picks' :
      picks.has(value) || pickDetail(text) ? 'show_picks' :
      pickOpenTarget(text) ? 'open_pick' :
      next.has(value) ? 'next_page' : previous.has(value) ? 'previous_page' :
      pageDestination(text)!==null ? 'jump_page' : null;
  };
  // A filter still requires a normal Search turn. Never consume it locally
  // or rewrite the transcript associated with its request receipt.
  // Only let a complete switch rejoin the active search on a later page.
  const scopedType = /^(?:show me (?:the )?|do we have (?:any )?)?(?:videos|photos) from (?:then|that (?:day|month))$/u;
  const onlyType = /^(?:(?:can|could) (?:i|we) see |of those, )?(?:just|only) (?:the )?(?:videos|photos)(?:, please)?$/u;
  const scopedTypeZh = /^(?:(?:那|那就)?只(?:看|要)(?:视频|照片)(?:吧|就行了?)?|(?:当时|那时候|那会儿|那个月|那天)(?:的|有(?:没有)?拍?)?(?:视频|照片)(?:吗|呢)?)$/u;
  // "All photos" continues the current result. With a search opener,
  // require an explicit reference back to it ("from the same month").
  const allType = /^(?:(show(?: me| us)?|(?:can|could) (?:i|we) see) )?all (?:(?:of )?the )?(?:photos|pictures|images|photographs|videos|movies)( from (?:then|(?:that|the same) (?:day|week|month|year)))?$/u;
  const allTypeZh = /^(?:(?:那一?天|当天|同一天|那一?周|同一周|那一?个月|同月|同一个月|那一?年|同年|同一年|当时|那时候)的?)?(?:所有|全部)的?(?:照片|图片|相片|视频|影片)呢?$/u;
  const includeType = /^(?:(?:include )?(?:photos|videos) (?:too|as well)|also include (?:photos|videos)|(?:show (?:me )?)?both (?:photos and videos|videos and photos))$/u;
  const includeTypeZh = /^(?:(?:照片和视频|视频和照片)都(?:要|看看?)|也要(?:照片|视频)|(?:也?把)?(?:照片|视频)也(?:要|算上|加上|加进来))吧?$/u;
  root.PhotoHouseVoiceMediaFilter = text => {
    if (typeof text !== 'string' || text.length > 64) return false;
    const value = text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, '');
    const all = allType.exec(value);
    if (all) return !all[1] || Boolean(all[2]);
    return mediaFilters.has(value) || scopedType.test(value) || onlyType.test(value) || scopedTypeZh.test(value) ||
      allTypeZh.test(value) || includeType.test(value) || includeTypeZh.test(value);
  };
  // A private Search turn will reauthorize both searches. Never replay
  // cards from a past reply, and never treat a bare "back" as a command.
  const historyRequests = new Set([
    '回到上上次搜索','回到上上一次搜索','返回上上次搜索','返回上上一次搜索','回到上上次的搜索','回到上上一次的搜索',
    '回到最初的搜索','回到第一次搜索','回到最开始的搜索','返回最初的搜索','返回第一次搜索',
    'go back two searches','go back 2 searches','back two searches','back 2 searches',
    'go back to the first search','go back to my first search','back to the first search',
    'go back to the original search','take me back to the first search','take me back to the original search',
    '回到上一次搜索', '回到上次搜索', '返回上一次搜索', '回到刚才的搜索', '回到刚才的结果',
    '回到上一组结果', '返回上一组结果', '回到上次有结果的搜索', '回到上一次有结果的搜索',
    '撤销上一次筛选', '撤销上次筛选', '撤销刚才的筛选', '撤销刚才的筛选条件',
    '撤销刚刚的筛选', '撤销这个筛选', '刚刚那个筛选撤掉吧', '刚才那个筛选撤掉吧',
    'undo that filter', 'undo this filter',
    'go back one search', 'go back to my previous search', 'go back to the previous search',
    'go back to the last search', 'back to the previous search', 'back to the previous results',
    'go back to the previous results', 'show me the previous results', 'undo the last search',
    'go back to the last search with matches', 'back to the last matches',
    'undo the last filter', 'undo that last filter', 'undo my last filter', 'undo the last filter change'
  ]);
  root.PhotoHouseVoiceSearchHistory = text => {
    if (typeof text !== 'string' || text.length > 64 || /[\r\n]/u.test(text)) return false;
    return historyRequests.has(text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, ''));
  };
  // Only offer a protected return to Search for a complete day request.
  // The server resolves the dates from all matches, never the visible page.
  const dayEn = /^(?:and )?(?:(?:(?:can|could|would) you )?(?:(?:just|only) )?show (?:me |us )?|(?:what|how) about |(?:can|could) (?:i|we) (?:just )?see |let[’']s (?:just )?see )?(?:(?:only|just) )?(?:(?:the )?(?:photos|pictures|videos|results|ones) (?:from|on) )?(?:the )?(?:earliest|oldest|latest|most recent|newest) (?:recorded )?(?:day|date)(?: only)?$/u;
  const dayZh = /^(?:那就?|还是)?(?:帮我|给我|让我)?(?:只|就)?(?:看(?:看)?|显示)?(?:最早|最晚|最近|最新)(?:(?:的)?那一?天|(?<!最近)的?一天)(?:拍(?:摄)?|录(?:制)?)?(?:的(?:照片|相片|视频)?)?(?:吧|呢|好吗|可以吗)?$/u;
  const peakEn = /^(?:and )?(?:(?:(?:can|could|would) you )?(?:(?:just|only) )?show (?:me |us )?|(?:what|how) about |(?:only|just) )(?:the )?(?:busiest day|day with the most (?:photos|pictures|videos|results))$/u;
  const peakZh = /^(?:那就?|还是)?(?:帮我|给我|让我)?(?:只|就)?(?:看看?|显示)(?:拍的)?(?:照片|相片|视频|结果)最多的那一?天(?:吧|呢|好吗|可以吗)?$/u;
  const sameDayEn = /^(?:(?:please )?show (?:me|us)|(?:can|could|may) (?:i|we) see|only|just) (?:that|the same) day$/u;
  const sameDayZh = /^(?:那就?|就|请)?(?:只看|只要|看看?|要)(?:[那这]一?天|当天|同一天)(?:的)?(?:吧|就好)?$/u;
  // Recognize a conservative subset of calendar refinements on later pages.
  // No date or position is resolved here. Send the exact original transcript
  // after rechecking the search, and pause instead if it could discard picks.
  const calendarZh = /^(?:[请請那]? *(?:只看|只要|就看|看看|换成|改成)? *([0-9一二三四五六七八九十]+) *[日号號](?: *的? *(?:照片|图片|相片|视频|影片))?(?:呢|吧|吗)?|(?:我说的是|我是说|不是 *([0-9一二三四五六七八九十]+) *[日号號] *[,，]? *(?:而)?是) *([0-9一二三四五六七八九十]+) *[日号號])$/u;
  const calendarEn = /^(?:(?:what|how) about |show (?:me|us) |any )?(?:(?:just|only) )?(?:(?:the )?(?:photos?|videos?|pictures?|images?) )?(?:on|from) (.+)$/u;
  const shortDay = /^(?:(?:what|how) about|only|just|i meant) (.+)$/u;
  const numberedDay = /^(?:the )?(?:1st|2nd|3rd|[4-9]th|1[0-9]th|20th|21st|22nd|23rd|2[4-9]th|30th|31st)$/u;
  function calendarDay(value) {
    const zh = calendarZh.exec(value.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xFF10)));
    if (zh) return zh.slice(1).every(v => !v || /^(?:[1-9]|[12][0-9]|3[01]|[一二三四五六七八九]|二?十[一二三四五六七八九]?|三十一?)$/u.test(v));
    const dated = calendarEn.exec(value);
    if (!dated) return numberedDay.test(shortDay.exec(value)?.[1] || '');
    if (numberedDay.test(dated[1])) return true;
    if (!dated[1].startsWith('the ')) return false;
    const number = readEnglishOrdinal(dated[1].slice(4));
    return number > 0 && number <= 31;
  }
  root.PhotoHouseVoiceDayFilter = text => {
    if (typeof text !== 'string' || text.length > 128 || /[\r\n]/u.test(text)) return false;
    const value = text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, '');
    const spaced = value.replace(/ +/gu, ' ');
    const en = spaced.replace(/^please[, ]+|,? please$/gu, '');
    const zh = value.replace(/^请[,， ]*/u, '').replace(/ /gu, '');
    return calendarDay(spaced) || dayEn.test(en) || dayZh.test(zh) || peakEn.test(en) || peakZh.test(zh) ||
      sameDayEn.test(spaced) || sameDayZh.test(spaced);
  };
  const smallEnglish = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tensEnglish = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const englishOrdinals = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
    'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth',
    'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth'];
  const tensOrdinals = ['', '', 'twentieth', 'thirtieth', 'fortieth', 'fiftieth',
    'sixtieth', 'seventieth', 'eightieth', 'ninetieth'];
  const chineseDigits = '零一二三四五六七八九';
  function readItemNumber(value) {
    if (/^[1-9][0-9]{0,7}$/u.test(value)) return Number(value);
    const english = /^(?:([a-z]+)[ -])?([a-z]+)$/u.exec(value);
    if (english) {
      const units = smallEnglish.indexOf(english[2]), tens = tensEnglish.indexOf(english[1] || english[2]);
      if (english[1]) return tens >= 2 && units >= 1 && units <= 9 ? tens * 10 + units : null;
      return units > 0 ? units : tens >= 2 ? tens * 10 : null;
    }
    // Each place may occur once, in descending order. A zero only bridges
    // omitted places, and only bare 十 may imply a leading one.
    const chinese = /^(?=.+$)(?:([一二三四五六七八九])千)?(?:(?:零)?([一二三四五六七八九])百)?(?:(?:零)?([一二三四五六七八九]?)十)?(?:(?:零)?([一二三四五六七八九]))?$/u.exec(value);
    if (!chinese || value.startsWith('零') || (chinese[3] === '' && !value.startsWith('十'))) return null;
    const digit = character => character ? chineseDigits.indexOf(character) : 0;
    const number = digit(chinese[1]) * 1000 + digit(chinese[2]) * 100 +
      (chinese[3] === '' ? 10 : digit(chinese[3]) * 10) + digit(chinese[4]);
    // Refuse shorthand like 一百二, which could mean 102 or 120.
    let canonical = '', gap = false;
    for (const [place, unit] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
      const current = Math.floor(number / place) % 10;
      if (!current) { gap ||= !!canonical; continue; }
      if (gap) canonical += '零';
      if (place !== 10 || current !== 1 || canonical) canonical += chineseDigits[current];
      canonical += unit;
      gap = false;
    }
    return number > 0 && canonical === value ? number : null;
  }
  function readEnglishOrdinal(value) {
    const whole = /^([a-z]+)(?:[ -]([a-z]+))?$/u.exec(value);
    if (!whole) return null;
    const units = englishOrdinals.indexOf(whole[2] || whole[1]);
    if (whole[2]) {
      const tens = tensEnglish.indexOf(whole[1]);
      return tens >= 2 && units >= 1 && units <= 9 ? tens * 10 + units : null;
    }
    const tens = tensOrdinals.indexOf(whole[1]);
    return units > 0 ? units : tens >= 2 ? tens * 10 : null;
  }
  function resultOrdinal(raw) {
    const numeric = /^([1-9][0-9]{0,7})(st|nd|rd|th)$/u.exec(raw);
    if (!numeric) return readEnglishOrdinal(raw);
    const number = Number(numeric[1]);
    const suffix = number % 100 >= 11 && number % 100 <= 13 ? 'th' : ({1:'st',2:'nd',3:'rd'}[number % 10] || 'th');
    return numeric[2] === suffix ? number : null;
  }
  // Only a complete navigation request can leave the displayed page.
  // A bare "page 2" may be a search term. Keep page and item numbers separate.
  function pageDestination(text) {
    if (typeof text !== 'string' || text.length > 128 || /\p{Cc}/u.test(text)) return null;
    const value = text.trim().replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xFF10))
      .toLowerCase().replace(/[.!?。！？]+$/u, '').replace(/ +/gu, ' ');
    const zh = /^(?:(?:请|麻烦)你? *)?(?:(?:帮我|给我) *)?(?:(翻到|跳到|转到|回到|去|打开|看看?) *)?(?:最后一|第 *([零一二三四五六七八九十百千0-9]+)) *页(?:吧|好吗)?$/u.exec(value);
    if (zh) return !zh[2] ? 'last' : zh[1] || zh[2] === '一' ? readItemNumber(zh[2]) : null;
    const en = value.replace(/^(?:please,? |(?:can|could|would) you (?:please )?)/u, '').replace(/,? please$/u, '');
    const request = /^(?:go (?:back )?to|jump to|turn to|take me (?:back )?to|back to|show(?: me| us)?|open) (.+)$/u.exec(en);
    const dest = request ? request[1] : en;
    if (/^(?:the )?(?:last|final) page$/u.test(dest)) return 'last';
    if (/^(?:the )?first page$/u.test(dest)) return 1;
    if (!request) return null;
    const cardinal = /^page (?:number )?([a-z0-9 -]+)$/u.exec(dest);
    if (cardinal) return readItemNumber(cardinal[1]);
    const ordinal = /^(?:the )?([a-z0-9 -]+) page$/u.exec(dest);
    return ordinal ? resultOrdinal(ordinal[1]) : null;
  }
  root.PhotoHouseVoicePageDestination = pageDestination;
  function target(number, kind = null) {
    return number === null ? null : {number, kind};
  }
  // A pick's position belongs to the ordered list on this device. A search
  // result with the same number may be a completely different photo.
  function pickTarget(text, mode) {
    if (typeof text !== 'string' || text.length > 128 || /[\r\n]/u.test(text)) return null;
    const value = text.trim().replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xFF10))
      .toLowerCase().replace(/[.!?。！？]+$/u, '');
    if (mode === 'length') {
      const zh = /^(?:我勾?选中?的(?:这些)?|已选的?)(?:(?:视频|短片)(?:里|中)?[，,]? *哪一?[个段]|哪一?[个段](?:视频|短片))最([长短])$/u.exec(value);
      const en = /^which (?:of my (?:selected|picked) (?:videos|clips)|(?:video|clip) i (?:selected|picked)|of the (?:videos|clips) i (?:selected|picked)) is (?:the )?(longest|shortest)$/u.exec(value) ||
        /^what(?: is|['’]s) the (longest|shortest) (?:video|clip) i (?:selected|picked)$/u.exec(value);
      if (zh || en) return {all:true, compare:en ? en[1] : zh[1] === '长' ? 'longest' : 'shortest'};
    }
    if (mode === 'length' && (
      /^(?:我勾?选中?的(?:这些)?|已选的?)(?:视频|短片)(?:(?:一共|总共|加起来)(?:有)?多(?:长(?:时间)?|久)|的?总时长(?:是?多少)?|一共有几分钟)$/u.test(value) ||
      /^(?:how long are|what(?: is|['’]s) the (?:total |combined )?(?:length|duration) of) (?:my (?:selected|picked) videos|the videos i (?:selected|picked))(?: in total| altogether| combined)?$/u.test(value)
    )) return {all:true};
    const zhPhrase = (mode === 'open' ?
      /^(?:(?:请|麻烦)你?)?(?:给我|帮我)?(?:打开|查看|预览|看看) *(.+?)(?:吧|好吗)?$/u :
      mode === 'length' ? /^(.+?) *(?:有?多(?:长(?:时间)?|久)|的?时长(?:是?多少)?|有?几分钟)$/u :
      /^(.+?) *(?:是?(?:哪天|什么时候)(?:拍摄?|录制?)的|的拍摄日期)$/u).exec(value);
    const zh = zhPhrase && /^(?:我勾?选中?的|已选的?) *(?:第 *([一二三四五六七八九十百0-9]+)|最后一) *(项|张(?:照片)?|段(?:视频)?|个(?:视频)?)$/u.exec(zhPhrase[1]);
    if (zh) {
      const kind = zh[2].startsWith('张') ? 'image' : /段|视频/u.test(zh[2]) ? 'video' : null;
      return target(zh[1] ? readItemNumber(zh[1]) : 'last', kind);
    }
    const enPhrase = (mode === 'open' ?
      /^(?:(?:please|(?:can|could|would) you(?: please)?) )?(?:open|preview|show(?: me)?) (.+?)(?:,? please)?$/u :
      mode === 'length' ? /^(?:how long is|what(?: is|['’]s) the (?:length|duration) of) (.+)$/u :
      /^when was (.+) (?:taken|recorded)$/u).exec(value);
    const en = enPhrase && /^(?:my ([a-z0-9 -]+) pick|the ([a-z0-9 -]+) (one|item|photo|video) i (?:picked|selected))$/u.exec(enPhrase[1]);
    if (!en) return null;
    const ordinal = en[1] || en[2];
    const kind = en[3] === 'photo' ? 'image' : en[3] === 'video' ? 'video' : null;
    return target(ordinal === 'last' ? 'last' : resultOrdinal(ordinal), kind);
  }
  function pickDetail(text) {
    const duration = pickTarget(text, 'length');
    if (!duration) return pickDateTarget(text);
    return duration.kind === 'image' ? null : {...duration, duration:true};
  }
  const pickDateTarget = text => pickTarget(text, 'date');
  const pickOpenTarget = text => pickTarget(text, 'open');
  root.PhotoHouseVoicePickDetail = pickDetail;
  root.PhotoHouseVoicePickDate = pickDateTarget;
  root.PhotoHouseVoicePickOpen = pickOpenTarget;
  // "On this page" counts the visible cards, including a short final page.
  // A photo/video noun still checks the kind at that position. It never
  // renumbers just the photos or selects an item on a different page.
  function onPage(page, position, kind) {
    const size = page?.page_size ?? 20, index = page?.page ?? 1;
    const count = Array.isArray(page?.items) ? page.items.length : 0;
    if (!count || !Number.isSafeInteger(size) || size < count || !Number.isSafeInteger(index) || index < 1) return null;
    const slot = position === 'last' ? count : position;
    if (!Number.isSafeInteger(slot) || slot < 1 || slot > count) return null;
    const number = (index - 1) * size + slot;
    return Number.isSafeInteger(number) ? target(number, kind) : null;
  }
  root.PhotoHouseVoiceResultTarget = (text, browsing = false, page = null) => {
    if (typeof text !== 'string' || text.length > 128 || /[\r\n]/u.test(text)) return null;
    const value = text.trim().replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xFF10))
      .toLowerCase().replace(/[.!?。！？]+$/u, '');
    const chinese = /^打开第[ ]*([一二三四五六七八九十百千零0-9]+)[ ]*(?:项|张|个结果|条结果)$/u.exec(value);
    if (chinese) return target(readItemNumber(chinese[1]), value.includes('张') ? 'image' : null);
    const english = /^open (?:result|item)(?: number)? ([a-z0-9 -]+)$/u.exec(value);
    if (english) return target(readItemNumber(english[1]));
    const ordinal = /^open the ([a-z0-9 -]+) (?:result|item)$/u.exec(value);
    if (ordinal) return target(resultOrdinal(ordinal[1]));
    // A natural open normally becomes a chat turn so Jude can remember it.
    // While paging or keeping story picks, preview only the displayed number.
    if (!browsing && !page) return null;
    const zh = /^(?:(?:请|麻烦)你?)?(?:给我|帮我)?(?:打开|查看|看看?) *((?:本页|这一?页)的? *)?(?:第 *([一二三四五六七八九十百千零0-9]+)|最后一) *(项|张(?:照片|图片|相片)?|段(?:视频)?|个(?:视频|结果)?|条结果)(?:吧|好吗)?$/u.exec(value);
    if (zh) {
      const kind = zh[3].startsWith('张') ? 'image' : /段|视频/u.test(zh[3]) ? 'video' : null;
      if (zh[1]) return onPage(page, zh[2] ? readItemNumber(zh[2]) : 'last', kind);
      return browsing && zh[2] ? target(readItemNumber(zh[2]), kind) : null;
    }
    const en = /^(?:(?:please|(?:can|could|would) you(?: please)?) )?(open|show(?: me| us)?) (?:the )?([a-z0-9 -]+?)(?: (one|result|item|photo|picture|video|clip))?( on this page)?(?:,? please)?$/u.exec(value);
    if (!en || (en[1] !== 'open' && !en[3])) return null;
    const kind = ['photo','picture'].includes(en[3]) ? 'image' : ['video','clip'].includes(en[3]) ? 'video' : null;
    if (en[4]) return onPage(page, en[2] === 'last' ? 'last' : resultOrdinal(en[2]), kind);
    return browsing ? target(resultOrdinal(en[2]), kind) : null;
  };
  root.PhotoHouseVoiceResultNumber = text => root.PhotoHouseVoiceResultTarget(text)?.number ?? null;
})(typeof window === 'undefined' ? globalThis : window);
