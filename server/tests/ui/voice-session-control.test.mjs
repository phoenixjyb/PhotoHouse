import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const root = {};
vm.runInNewContext(fs.readFileSync(new URL('../../backend/app/ui/access/voice-session-control.js', import.meta.url), 'utf8'), root);
const classify = root.PhotoHouseVoiceSessionControl;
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

test('recognizes an exact spoken return from paged results', () => {
  for (const value of ['继续查找', ' 继续查找。 ', 'Continue search!']) assert.equal(classify(value), 'continue_search', value);
  for (const value of ['继续查找视频', '不要继续查找', '“继续查找”', 'continue search for videos', 'continue searching']) assert.equal(classify(value), null, value);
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
