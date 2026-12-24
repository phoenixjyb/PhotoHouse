/* Mobile picker and multi-file recovery against a private synthetic ASGI database. */
'use strict';
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {createInterface} = require('node:readline');

const webkit = process.argv.includes('--webkit');
const engine = require(process.env.PLAYWRIGHT_MODULE || 'playwright')[webkit ? 'webkit' : 'chromium'];
const root = path.resolve(__dirname, '../..');
const origin = 'https://photohouse.test';
const artifacts = process.env.PH_BROWSER_ARTIFACTS;
const bridge = spawn(process.env.PH_BROWSER_PYTHON || path.join(root, '.venv/bin/python'),
  [path.join(__dirname, 'upload_preparation_browser_bridge.py')], {cwd: root, stdio: ['pipe', 'pipe', 'inherit']});
const pending = new Map();
const ready = new Promise((resolve, reject) => pending.set(0, {resolve, reject}));
let sequence = 0;
createInterface({input: bridge.stdout}).on('line', line => {
  const result = JSON.parse(line), id = result.ready ? 0 : result.id;
  pending.get(id).resolve(result);
  pending.delete(id);
});
bridge.on('exit', () => {
  for (const item of pending.values()) item.reject(new Error('Bridge exited'));
});
function rpc(request) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, {resolve, reject});
    bridge.stdin.write(JSON.stringify({...request, id}) + '\n');
  });
}

const images = [
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAE0lEQVR4nGNkYPjPAAZMEAqFBQAbXQEF2cdRlAAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAE0lEQVR4nGP8z/CfAQyYIBQKCwA4QAIEbuBJkAAAAABJRU5ErkJggg==',
];
const payload = (name, mimeType) => ({name, mimeType, buffer: Buffer.from(images[0], 'base64')});
const digest = bytes => createHash('sha256').update(Buffer.from(bytes, 'base64')).digest('hex');
const writes = [], uploads = [], puts = [], errors = [], outside = [];
const heicResponses = [];
let holdPut, sessionCookie;
async function intercept(route) {
  const request = route.request(), url = new URL(request.url()), method = request.method();
  if (url.origin !== origin) {outside.push(url.origin); return route.abort();}
  const headers = await request.allHeaders();
  delete headers['content-length'];
  headers['sec-fetch-site'] ||= 'same-origin';
  if (webkit && !headers.cookie && sessionCookie) headers.cookie = sessionCookie;
  const bytes = request.postDataBuffer() || Buffer.alloc(0);
  if (method === 'POST' && url.pathname.endsWith('/complete') && heicResponses.length) {
    const [status, detail] = heicResponses.shift();
    return route.fulfill({status, json: {detail}});
  }
  const response = await rpc({method, path: url.pathname + url.search, headers, body: bytes.toString('base64')});
  const output = {...response.headers}, body = Buffer.from(response.body, 'base64');
  if (webkit && output['set-cookie']) {
    // The test transport can drop Set-Cookie in WebKit routing. Keep that
    // context's synthetic cookie in the pipe, as in the resume browser test.
    if (url.pathname === '/auth/login' && response.status === 200) sessionCookie = output['set-cookie'].split(';')[0];
    if (/Max-Age=0/i.test(output['set-cookie'])) sessionCookie = null;
  }
  delete output['content-length'];
  delete output['content-encoding'];
  if (url.pathname.startsWith('/upload-sessions')) {
    writes.push(method);
    if (url.pathname === '/upload-sessions') uploads.push(request.postDataJSON());
    if (method === 'PUT' && response.status === 200) {
      puts.push(Number(headers['upload-offset']));
      if (holdPut && puts.length === 2) {
        holdPut.reached();
        await holdPut.release;
        return route.fulfill({status: 503, contentType: 'application/json', body: '{}'});
      }
    }
  }
  return route.fulfill({status: response.status, headers: output, body});
}

async function capture(form, name, target) {
  const widths = await form.evaluate(el => ({
    form: el.clientWidth, formContent: el.scrollWidth, viewport: innerWidth,
    documentContent: document.documentElement.scrollWidth,
  }));
  // WebKit rounds the zoomed form's width and scroll width independently.
  assert.ok(widths.formContent <= widths.form + 1, JSON.stringify(widths));
  assert.ok(widths.documentContent <= widths.viewport, JSON.stringify(widths));
  if (!artifacts) return;
  fs.mkdirSync(artifacts, {recursive: true});
  const options = {path: path.join(artifacts, name + '.png')};
  if (target) {
    await target.evaluate(async el => {
      el.scrollIntoView({block: 'start'});
      const nav = document.querySelector('.memory-navigation');
      for (let i = 0; i < 8; i++) {
        const delta = el.getBoundingClientRect().top - nav.getBoundingClientRect().bottom - 12;
        if (Math.abs(delta) < 2) break;
        window.scrollBy(0, delta);
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });
    await form.page().screenshot(options);
  } else await form.screenshot(options);
}

(async () => {
  let browser, release;
  try {
    await ready;
    browser = await engine.launch({headless: true, executablePath: process.env.PH_BROWSER_EXECUTABLE || undefined,
      args: webkit ? [] : ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']});
    const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true,
      isMobile: true, deviceScaleFactor: 1, serviceWorkers: 'block'});
    await context.route('**/*', route => intercept(route).catch(error => {
      errors.push(error.message);
      return route.abort().catch(() => {});
    }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const open = () => page.locator('#my-uploads-open').click({timeout: 9000});
    const login = async phone => {
      await page.locator('#phone').fill(phone);
      await page.locator('#password').fill('Synthetic family passphrase!');
      await page.locator('#auth-submit').click();
      await open();
    };
    await page.goto(origin + '/ui');
    await login('+12025550102');
    const form = page.locator('#web-upload-upload');
    const file = form.locator('#web-upload-file'), folder = form.locator('#web-upload-folder');
    const queue = form.locator('#web-upload-queue'), rows = queue.locator('li');
    const summary = queue.locator('#web-upload-queue-summary');
    const issues = form.locator('#web-upload-skipped'), status = form.locator('#web-upload-status');
    const exceptions = form.locator('#web-upload-exceptions'), skipped = exceptions.locator('li');
    const pickMetadata = async items => file.evaluate((input, files) => {
      Object.defineProperty(input, 'files', {value: files, configurable: true});
      input.dispatchEvent(new Event('change'));
      delete input.files;
    }, items);
    const clear = queue.locator('#web-upload-clear'), send = form.locator('#web-upload-send');
    const names = () => rows.locator('.upload-queue-name').allTextContents();
    assert.equal(await file.getAttribute('multiple'), '');
    for (const token of ['.heic', '.heif', 'image/heic', 'image/heif']) {
      assert.ok((await file.getAttribute('accept')).split(',').includes(token));
    }
    await file.setInputFiles([payload('IMG_0245.HEIC', ''), payload('Still', 'image/heif')]);
    const longName = 'Holiday-'.repeat(12) + '3481.PNG';
    await file.setInputFiles([payload(longName, 'image/png'), payload('animated.gif', 'image/gif')]);
    assert.deepEqual(await names(), ['IMG_0245.HEIC', 'Still', longName]);
    assert.match(await summary.innerText(), /3 .*[ ·]228 B/);
    await issues.filter({hasText: /Unsupported format|不受支持/}).waitFor();
    await pickMetadata([
      {name: 'wedding.mov', size: 16 * 1024 ** 3 + 1},
      {name: 'empty.jpg', size: 0},
      {name: 'hidden-folder/<img src=x>.HEIC', type: 'image/heic', size: 5},
      {name: '', type: 'image/heic', size: 5},
    ]);
    await exceptions.locator('summary').click();
    assert.equal(await skipped.count(), 5, 'a new picker visit preserves earlier omissions');
    assert.match(await skipped.nth(0).innerText(), /animated.gif.*MP4/s);
    assert.match(await skipped.nth(1).innerText(), /wedding.mov.*16 GiB/s);
    assert.match(await skipped.nth(2).innerText(), /empty.jpg.*(empty|为空)/s);
    assert.match(await skipped.nth(3).innerText(), /<img src=x>.HEIC.*200/s);
    assert.doesNotMatch(await exceptions.innerText(), /hidden-folder/);
    assert.equal(await skipped.locator('img').count(), 0);
    assert.match(await skipped.nth(4).innerText(), /Unnamed file|未命名/);
    assert.ok(await exceptions.locator('ul').evaluate(list => list.scrollHeight <= list.clientHeight + 1));
    assert.equal(await rows.count(), 3);
    await capture(form, 'skipped-phone', exceptions);
    await page.evaluate(() => {document.documentElement.style.zoom = '150%';});
    await capture(form, 'skipped-phone-150', exceptions);
    await form.locator('#web-upload-dismiss').click();
    assert.ok(await exceptions.isHidden());
    assert.equal(await skipped.count(), 0);
    assert.equal(await rows.count(), 3, 'dismissing the list does not discard selected files');
    assert.ok(await queue.locator('#web-upload-queue-more').isHidden());
    assert.ok(await queue.locator('ul').evaluate(list => list.scrollHeight <= list.clientHeight + 1));
    assert.ok(await rows.nth(2).evaluate(row =>
      row.querySelector('button').getBoundingClientRect().top - row.getBoundingClientRect().top < 20));
    await capture(form, 'queue-phone-150-zh', queue);
    const preview = page.locator('#picked-preview');
    const openPick = index => rows.nth(index).locator('.upload-pick-preview');
    const suffix = openPick(2).locator('.upload-split-name bdi');
    assert.equal(await suffix.textContent(), '3481.PNG');
    assert.ok(await suffix.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok((await openPick(2).getAttribute('aria-label')).includes(longName));
    await openPick(2).tap();
    await preview.locator('canvas').waitFor({timeout: 5000});
    assert.equal(await preview.locator('#picked-preview-name').innerText(), longName);
    assert.ok(await preview.locator('#picked-preview-name').evaluate(el =>
      el.scrollHeight <= el.clientHeight + 1 || el.tabIndex === 0));
    assert.ok(await preview.locator('#picked-next').isDisabled());
    // WebKit reports document-scroll offsets for a zoomed modal's client
    // rect. Measure the rendered intersection for the dialog and its buttons.
    assert.ok(await preview.evaluate(el => new Promise(resolve => {
      const observer = new IntersectionObserver(entries => {
        observer.disconnect();
        resolve(el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
          entries.length === 5 && entries.every(entry => entry.intersectionRatio >= .999));
      });
      observer.observe(el);
      el.querySelectorAll('button').forEach(button => observer.observe(button));
    })), 'the entire preview and its controls must fit at 150%');
    if (artifacts) await page.screenshot({path: path.join(artifacts, 'preview-phone-150.png')});
    await page.keyboard.press('Escape');
    assert.ok(await preview.isHidden());
    assert.ok(await openPick(2).evaluate(el => el === document.activeElement));
    await page.evaluate(() => {document.documentElement.style.zoom = '100%';});
    await page.setViewportSize({width: 1200, height: 900});
    await capture(form, 'queue-desktop-zh');
    await openPick(2).focus();
    await page.keyboard.press('Enter');
    await preview.locator('canvas').waitFor();
    if (artifacts) await page.screenshot({path: path.join(artifacts, 'preview-desktop.png')});
    await preview.locator('#picked-close').click();
    assert.ok(await openPick(2).evaluate(el => el === document.activeElement));
    await page.setViewportSize({width: 390, height: 844});
    const remove = rows.nth(1).locator('.upload-pick-remove');
    await remove.focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await names(), ['IMG_0245.HEIC', longName]);
    assert.equal(await rows.nth(1).locator('.upload-pick-remove').evaluate(el => el === document.activeElement), true);
    await clear.click();
    assert.ok(await queue.isHidden());
    assert.ok(await send.isDisabled());
    assert.equal(await file.evaluate(el => el === document.activeElement), true);

    await pickMetadata([{name: 'oversized.heif', size: 25 * 1024 ** 2 + 1},
      ...Array.from({length: 214}, (_, i) => ({name: 'photo-' + i + '.heic', size: 1}))]);
    assert.equal(await rows.count(), 100);
    await issues.filter({hasText: /100/}).filter({hasText: /size limit|大小限制/}).waitFor();
    await exceptions.locator('summary').click();
    assert.match(await exceptions.locator('summary').innerText(), /115/);
    assert.equal(await skipped.count(), 100);
    assert.match(await skipped.first().innerText(), /oversized.heif.*25 MiB/s);
    assert.match(await skipped.nth(1).innerText(), /photo-100.heic.*(next batch|下一批)/s);
    assert.ok(await form.locator('#web-upload-unlisted').isVisible());
    assert.ok(await form.locator('#web-upload-skipped-files-more').isVisible());
    assert.ok(await exceptions.locator('ul').evaluate(list => list.scrollHeight > list.clientHeight && list.tabIndex === 0));
    assert.ok(await queue.locator('#web-upload-queue-more').isVisible());
    assert.ok(await queue.locator('ul').evaluate(list => list.scrollHeight > list.clientHeight));
    await clear.click();
    assert.equal(await skipped.count(), 0);
    await file.setInputFiles([
      {name: 'trouble.heic', mimeType: 'image/heic', buffer: Buffer.from('unreadable')},
      payload('kept.png', 'image/png'),
    ]);
    await openPick(0).tap();
    await preview.locator('#picked-preview-status').filter({hasText: /无法预览|can’t preview/}).waitFor();
    assert.equal(await rows.count(), 2, 'a failed preview never rejects a submission');
    await preview.locator('#picked-remove').tap();
    await preview.locator('canvas').waitFor();
    assert.deepEqual(await names(), ['kept.png']);
    assert.ok(await preview.locator('#picked-previous').isDisabled());
    assert.ok(await preview.locator('#picked-next').isDisabled());
    await preview.locator('#picked-remove').tap();
    assert.ok(await preview.isHidden());
    assert.ok(await queue.isHidden());
    assert.ok(await file.evaluate(el => el === document.activeElement));
    assert.equal(await preview.locator('canvas,video').count(), 0);
    assert.ok(!(await preview.textContent()).includes('kept.png'));
    assert.deepEqual(writes, [], 'adding and removing selections must make no upload requests');

    // Three native File objects have identical picker metadata. The first and
    // third bytes match each other, and the second file has different bytes.
    for (const bytes of [...images, images[0]]) {
      await file.evaluate((input, base64) => {
        const selection = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), byte => byte.charCodeAt(0));
        selection.items.add(new File([bytes], 'IMG_0001.PNG', {type: 'image/png', lastModified: 1}));
        input.files = selection.files;
        input.dispatchEvent(new Event('change'));
      }, bytes);
      assert.equal(await file.inputValue(), '');
    }
    assert.deepEqual(await names(), Array(3).fill('IMG_0001.PNG'));
    const pixel = () => preview.locator('canvas').evaluate(el =>
      [...el.getContext('2d').getImageData(0, 0, 1, 1).data]);
    // A cloud-backed file can finish decoding after the sender closes the
    // preview. Hold one real decode at the last step and then dismiss it.
    await page.evaluate(() => {
      const decode = window.createImageBitmap;
      window.createImageBitmap = async (...args) => {
        window.createImageBitmap = decode;
        const bitmap = await decode.apply(window, args);
        window.heldBitmap = bitmap;
        await new Promise(resolve => {window.finishDecode = resolve;});
        return bitmap;
      };
    });
    await openPick(1).tap();
    await page.waitForFunction(() => !!window.finishDecode);
    await preview.locator('#picked-close').tap();
    await page.evaluate(() => window.finishDecode());
    await page.waitForFunction(() => window.heldBitmap.width === 0);
    assert.ok(await preview.isHidden());
    assert.equal(await preview.locator('canvas').count(), 0);
    assert.ok(!(await preview.textContent()).includes('IMG_0001.PNG'));
    await openPick(0).tap();
    const first = await pixel();
    await preview.locator('#picked-next').tap();
    assert.notDeepEqual(await pixel(), first, 'same filename shows distinct picked bytes');
    await preview.locator('#picked-previous').tap();
    assert.deepEqual(await pixel(), first);
    await preview.locator('#picked-close').tap();
    assert.equal(await rows.count(), 3);
    await page.evaluate(() => {
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function(key) {
        if (key === 'photohouse.upload.v1') throw new DOMException('Denied', 'SecurityError');
        return get.call(this, key);
      };
    });
    assert.deepEqual(writes, []);
    const interrupted = new Promise(resolve => {
      holdPut = {reached: resolve, release: new Promise(done => {release = done;})};
    });
    await send.click();
    await interrupted;
    assert.equal(await form.locator('.upload-pick-preview').count(), 0);
    const progress = queue.locator('#web-upload-batch-progress');
    assert.equal(await progress.evaluate(el => el.value), 1);
    assert.equal(await progress.evaluate(el => el.max), 3);
    assert.match(await queue.locator('#web-upload-batch-status').innerText(), /2 remaining|剩余 2 个/);
    assert.equal(await rows.nth(0).locator('.upload-queue-result').count(), 1);
    assert.match(await rows.nth(0).innerText(), /Received for review|待审核/);
    assert.match(await rows.nth(1).innerText(), /Current file|当前文件/);
    assert.match(await rows.nth(2).innerText(), /Waiting|等待上传/);
    assert.ok(await file.isDisabled());
    assert.ok(await folder.isDisabled());
    assert.ok(await clear.isHidden());
    assert.ok(await send.isHidden());
    assert.ok(await form.locator('#web-upload-progress').isVisible());
    await capture(form, 'transfer-phone-zh');
    // Change languages while the second PUT is still waiting for its receipt.
    await page.locator('#language').click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.deepEqual(await names(), Array(3).fill('IMG_0001.PNG'));
    assert.ok(await form.locator('#web-upload-pause').isVisible());
    assert.equal(await progress.evaluate(el => el.value), 1);
    assert.match(await rows.nth(1).textContent(), /Current file/);
    assert.match(await form.locator('#web-upload-phase').innerText(), /Received by PhotoHouse/);
    await capture(form, 'transfer-phone-en', queue);
    await page.locator('#language').click();
    assert.match(await rows.nth(1).textContent(), /当前文件/);
    release();
    await status.filter({hasText: /Upload interrupted|上传中断/}).waitFor();
    assert.equal(await rows.count(), 3);
    const skip = form.locator('#web-upload-skip');
    assert.ok(await skip.isHidden(), 'never skip when the server may already have accepted bytes');
    await skip.evaluate(el => el.dispatchEvent(new MouseEvent('click')));
    assert.equal(await progress.evaluate(el => el.value), 1);
    await send.click();
    await status.filter({hasText: /2 received for review|已收到 2 个待审核文件/})
      .filter({hasText: /1 repeated selection|1 个重复选择/}).waitFor();
    assert.doesNotMatch(await status.textContent(),/0 rejected|拒绝了 0|0 个文件需要检查/);
    assert.deepEqual(uploads.map(row => row.sha256), [images[0], images[1], images[1], images[0]].map(digest));
    assert.equal(new Set(uploads.map(row => row.request_id)).size, 2);
    assert.equal(uploads[1].request_id, uploads[2].request_id);
    assert.equal(uploads[0].request_id, uploads[3].request_id);
    assert.equal(new Set(uploads.map(row => row.batch)).size, 1);
    assert.ok(uploads.every(row => row.kind === 'image' && !('destination_library_id' in row)));
    assert.deepEqual(puts, [0, 0], 'committed bytes are neither replayed nor duplicated');
    assert.ok(await queue.isHidden());
    const filenameToggle = page.locator('#my-uploads-filenames');
    await filenameToggle.check();
    assert.ok(await page.locator('#web-upload-recovery').isHidden());
    assert.ok(await page.locator('#web-upload-guide').isHidden());
    assert.ok(await send.isHidden());
    const labels = page.locator('#my-uploads-list .receipt-local-file:visible');
    assert.deepEqual(await labels.locator('bdi').allTextContents(), Array(2).fill('IMG_0001.PNG'));
    const positions = await labels.locator('small').allTextContents();
    assert.match(positions[0], /File 2 of 3|本批第 2 项，共 3 项/);
    assert.match(positions[1], /File 1 of 3|本批第 1 项，共 3 项/);
    await page.locator('#my-uploads-name-toggle').evaluate(el=>el.scrollIntoView({block:'center'}));
    await page.screenshot({path:path.join(artifacts,'same-name-receipts.png')});
    await page.locator('#my-uploads-panel > summary').click();
    await page.locator('#my-uploads-list .receipt-card').first().waitFor({state:'detached'});
    await open();
    await page.locator('#my-uploads-list .receipt-card').first().waitFor();
    assert.ok(await filenameToggle.isHidden());
    assert.equal(await labels.count(),0);

    // Exercise both future decoder responses without requiring this fixture
    // server to install or configure a HEIC decoder.
    heicResponses.push([503, 'HEIC decoder unavailable'], [415, 'Unsupported HEIC photo']);
    await file.setInputFiles([payload('IMG_0008.HEIC', 'image/heic'), payload('forgotten.gif', 'image/gif')]);
    assert.ok(await send.isVisible());
    await page.locator('#web-upload-recovery').waitFor();
    await send.click();
    await status.filter({hasText: /temporarily unavailable|暂时无法处理/}).filter({hasText: /JPEG/}).waitFor();
    assert.match(await form.locator('#web-upload-name').textContent(), /IMG_0008.HEIC/);
    assert.ok(await file.isDisabled());
    assert.deepEqual(puts, [0, 0, 0]);
    await send.click();
    const heicError = form.locator('#web-upload-rejections li');
    await heicError.filter({hasText: 'IMG_0008.HEIC'}).filter({hasText: /JPEG/}).waitFor();
    assert.match(await skipped.textContent(), /forgotten.gif/);
    assert.deepEqual(puts, [0, 0, 0], 'decoder retry reconciles the same committed offset');
    assert.equal(uploads.at(-1).request_id, uploads.at(-2).request_id);
    assert.ok(await queue.isHidden());

    // Use the real server decoder here. Failed files have their own receipt
    // after the queue closes, even if a different file was skipped locally.
    await file.setInputFiles([
      {name: 'damaged.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid image')},
      payload('other.gif', 'image/gif'),
    ]);
    await send.click();
    await form.locator('#web-upload-rejections li').filter({hasText:'damaged.jpg'}).waitFor();
    assert.match(await status.textContent(),/No files confirmed\. Check the file listed below|本批暂无上传回执。.*1 个文件需要检查/);
    assert.match(await skipped.textContent(), /other.gif/);
    assert.ok(await queue.isHidden());
    assert.ok(await send.isDisabled());
    await capture(form, 'failed-receipt', exceptions);

    // One phone original is unavailable between two readable pictures.
    // Fail only that File's local reads. The other files use the real bridge.
    const fixture = name => ({name, mimeType: 'image/jpeg',
      buffer: fs.readFileSync(path.join(__dirname, 'fixtures', name))});
    const firstPhoto = fixture('home-8x8.jpg'), lastPhoto = fixture('home-3840x2160.jpg');
    const pendingPhoto = payload('waiting-for-original.png', 'image/png');
    await page.evaluate(name => {
      const slice = File.prototype.slice, read = FileReader.prototype.readAsArrayBuffer;
      const deferred = new WeakSet();
      File.prototype.slice = function(...args) {
        const bytes = slice.apply(this, args);
        if (this.name === name) deferred.add(bytes);
        return bytes;
      };
      window.originalAvailable = 'fail';
      FileReader.prototype.readAsArrayBuffer = function(blob) {
        if (!deferred.has(blob) || window.originalAvailable === 'ready') return read.call(this, blob);
        if (window.originalAvailable === 'checksum-only') {
          window.originalAvailable = 'fail';
          return read.call(this, blob);
        }
        if (window.originalAvailable === 'hold') {
          window.pendingReader = this;
          return;
        }
        queueMicrotask(() => this.dispatchEvent(new ProgressEvent('error')));
      };
      window.resetReader = () => {
        File.prototype.slice = slice;
        FileReader.prototype.readAsArrayBuffer = read;
      };
    }, pendingPhoto.name);
    const start = uploads.length;
    await file.setInputFiles([firstPhoto, pendingPhoto, lastPhoto]);
    await send.click();
    await send.waitFor({state: 'visible'});
    assert.deepEqual(uploads.slice(start).map(row => row.filename), [firstPhoto.name]);
    assert.match(await status.innerText(), /无法读取|couldn’t read/i);
    assert.ok((await status.innerText()).includes(pendingPhoto.name));
    assert.match(await send.innerText(), /重试此文件|Retry this file/);
    assert.match(await skip.innerText(), /跳过.*继续|Skip.*continue/);
    assert.equal(await progress.evaluate(el => el.value), 1);
    await capture(form, 'local-read-zh', status);
    await page.locator('#language').click();
    assert.match(await skip.innerText(), /Skip.*continue/);
    assert.match(await status.innerText(), /couldn’t read/i);
    await page.setViewportSize({width: 1200, height: 900});
    await capture(form, 'local-read-desktop', status);
    await page.setViewportSize({width: 390, height: 844});
    await page.evaluate(() => {document.documentElement.style.zoom = '150%';});
    await capture(form, 'local-read-en-150', status);
    const searchSource = page.locator('#search-source');
    if (webkit) assert.ok(await searchSource.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await searchSource.evaluate(el => el.scrollIntoView({block: 'center'}));
    if (artifacts) await page.screenshot({path:path.join(artifacts,'search-source-en-150.png')});
    await page.evaluate(() => {document.documentElement.style.zoom = '100%';});
    await skip.tap();
    await status.filter({hasText: /2 received for review/}).waitFor();
    assert.deepEqual(uploads.slice(start).map(row => row.filename), [firstPhoto.name, lastPhoto.name]);
    assert.equal(uploads[start].batch, uploads[start + 1].batch);
    assert.equal(await heicError.count(), 1);
    assert.match(await heicError.innerText(), /waiting-for-original.png.*Skipped/s);
    await filenameToggle.check();
    assert.deepEqual(await labels.locator('small').allTextContents(), ['File 3 of 3', 'File 1 of 3']);
    await capture(form, 'local-skip-result', status);
    await page.locator('#language').click();
    assert.match(await heicError.innerText(), /已跳过/);
    assert.equal(await skip.isHidden(), true);

    // A retry uses the original selection, then carries on with the next item.
    await file.setInputFiles([pendingPhoto, payload('retry-next.png', 'image/png')]);
    await send.click();
    await skip.waitFor();
    assert.equal(uploads.length, start + 2);
    await page.evaluate(() => {window.originalAvailable = 'ready';});
    await send.click();
    await status.filter({hasText:/已收到/}).waitFor();
    assert.deepEqual(uploads.slice(start + 2).map(row => row.filename), [pendingPhoto.name, 'retry-next.png']);
    assert.equal(await heicError.count(), 0);

    // Pausing a stalled final read makes finishing without it an explicit choice.
    await page.evaluate(() => {window.originalAvailable = 'hold';});
    await file.setInputFiles([firstPhoto, pendingPhoto]);
    await send.click();
    await page.waitForFunction(() => !!window.pendingReader);
    assert.ok(await skip.isHidden());
    await form.locator('#web-upload-pause').tap();
    await skip.waitFor();
    assert.match(await skip.innerText(), /跳过.*结束/);
    assert.ok((await status.innerText()).includes(pendingPhoto.name));
    await skip.focus();
    await page.keyboard.press('Enter');
    await status.filter({hasText:/已收到 1 个/}).waitFor();
    assert.deepEqual(uploads.slice(start + 4).map(row => row.filename), [firstPhoto.name]);
    assert.match(await heicError.innerText(), /waiting-for-original.png.*已跳过/s);

    // A single unavailable photo can be retried or cancelled, never skipped.
    await page.evaluate(() => {window.originalAvailable = 'fail';});
    await file.setInputFiles(pendingPhoto);
    await send.click();
    await status.filter({hasText:/无法读取/}).waitFor();
    assert.ok(await skip.isHidden());
    assert.match(await send.innerText(), /重试此文件/);
    await form.locator('#web-upload-cancel').click();
    await status.filter({hasText:/已停止本批上传/}).waitFor();
    assert.equal(uploads.length, start + 5);

    // The phone can lose the file after the checksum, when the server has
    // already opened a session. Resume must reuse that exact request.
    const opened = uploads.length, sent = puts.length;
    await page.evaluate(() => {window.originalAvailable = 'checksum-only';});
    await file.setInputFiles([pendingPhoto, lastPhoto]);
    await send.click();
    await status.filter({hasText:/上传中断/}).waitFor();
    assert.equal(uploads.length, opened + 1);
    assert.equal(puts.length, sent);
    assert.ok(await skip.isHidden());
    assert.match(await send.innerText(), /继续上传/);
    await page.evaluate(() => {window.originalAvailable = 'ready';});
    await send.click();
    await status.filter({hasText:/已收到 2 个待审核文件/}).waitFor();
    assert.deepEqual(uploads[opened + 1], uploads[opened]);
    assert.deepEqual(uploads.slice(opened).map(row => row.filename), [pendingPhoto.name, pendingPhoto.name, lastPhoto.name]);
    assert.equal(puts.length, sent + 2);
    assert.ok(await page.evaluate(() => !JSON.stringify([localStorage,sessionStorage]).includes('waiting-for-original')));
    await page.evaluate(() => window.resetReader());
    console.log('PASS unavailable original, bilingual skip, ordered receipts, retry, stalled final file and session recovery');

    await file.setInputFiles([payload('Queue-private.heic', 'image/heic'), payload('New-private.gif', 'image/gif')]);
    assert.equal(await heicError.count(), 0);
    assert.equal(await skipped.count(), 1);
    assert.match(await skipped.textContent(), /New-private.gif/);
    assert.ok(await page.evaluate(() => !/forgotten|New-private|Queue-private|IMG_0008/i.test(
      JSON.stringify([localStorage, sessionStorage]))));
    await page.locator('#logout').click();
    await page.locator('#auth').waitFor({state: 'visible'});
    await login('+12025550100');
    assert.deepEqual(await names(), []);
    assert.equal(await skipped.count(), 0);
    assert.ok(await exceptions.isHidden());
    assert.ok(await send.isDisabled());
    assert.ok(await queue.isHidden());
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    console.log('PASS', engine.name(), 'picker, queue limits, removal, batch progress, retry, content identity, HEIC recovery and account reset');
  } finally {
    release?.();
    await browser?.close();
    bridge.stdin.end(JSON.stringify({command: 'quit'}) + '\n');
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
