/* Exact foreground voice controls. Typed browsing shares paging and result numbers. */
((root) => {
  'use strict';
  const pause = new Set(['暂停', '暂停聆听', '暂停语音', 'pause', 'pause listening', 'pause voice chat', 'pause voice search', 'stop']);
  const reading = new Set(['继续朗读', '继续读', '读下一段', 'continue reading', 'read the next part', 'read the next segment']);
  const search = new Set(['继续查找', 'continue search']);
  const next = new Set(['下一页', '翻到下一页', 'next page', 'show the next page']);
  const previous = new Set(['上一页', '翻到上一页', 'previous page', 'show the previous page']);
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
  // This is intentionally not a natural-language intent parser. Quotes, negation,
  // internal punctuation and additional words must remain ordinary requests.
  root.PhotoHouseVoiceSessionControl = text => {
    if (typeof text !== 'string' || text.length > 1024 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text)) return null;
    const value = text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, '');
    return pause.has(value) ? 'pause' : end.has(value) ? 'end' :
      reading.has(value) ? 'continue_reading' : search.has(value) ? 'continue_search' :
      next.has(value) ? 'next_page' : previous.has(value) ? 'previous_page' : null;
  };
  // A filter still requires a normal Search turn. Never consume it locally
  // or rewrite the transcript associated with its request receipt.
  // Only let a complete switch rejoin the active search on a later page.
  const scopedType = /^(?:show me (?:the )?|do we have (?:any )?)?(?:videos|photos) from (?:then|that (?:day|month))$/u;
  const onlyType = /^(?:(?:can|could) (?:i|we) see |of those, )?(?:just|only) (?:the )?(?:videos|photos)(?:, please)?$/u;
  const scopedTypeZh = /^(?:(?:那|那就)?只(?:看|要)(?:视频|照片)(?:吧|就行了?)?|(?:当时|那时候|那会儿|那个月|那天)(?:的|有(?:没有)?拍?)?(?:视频|照片)(?:吗|呢)?)$/u;
  root.PhotoHouseVoiceMediaFilter = text => {
    if (typeof text !== 'string' || text.length > 64) return false;
    const value = text.trim().replace(/[A-Z]/g, c => c.toLowerCase()).replace(/[.!?。！？]+$/u, '');
    return mediaFilters.has(value) || scopedType.test(value) || onlyType.test(value) || scopedTypeZh.test(value);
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
  root.PhotoHouseVoiceResultNumber = text => {
    if (typeof text !== 'string' || text.length > 128) return null;
    const value = text.trim().replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xFF10))
      .toLowerCase().replace(/[.!?。！？]+$/u, '');
    const chinese = /^打开第[ ]*([一二三四五六七八九十百千零0-9]+)[ ]*(?:项|张|个结果|条结果)$/u.exec(value);
    if (chinese) return readItemNumber(chinese[1]);
    const english = /^open (?:result|item)(?: number)? ([a-z0-9 -]+)$/u.exec(value);
    if (english) return readItemNumber(english[1]);
    const ordinal = /^open the ([1-9][0-9]{0,7})(st|nd|rd|th) (?:result|item)$/u.exec(value);
    if (!ordinal) {
      const spoken = /^open the ([a-z]+(?:[ -][a-z]+)?) (?:result|item)$/u.exec(value);
      return spoken ? readEnglishOrdinal(spoken[1]) : null;
    }
    const number = Number(ordinal[1]);
    const suffix = number % 100 >= 11 && number % 100 <= 13 ? 'th' : ({1:'st',2:'nd',3:'rd'}[number % 10] || 'th');
    return ordinal[2] === suffix ? number : null;
  };
})(typeof window === 'undefined' ? globalThis : window);
