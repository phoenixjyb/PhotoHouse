/* Family invitation continuity through the real ASGI app and a disposable database. */
'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createInterface} = require('node:readline');

const webkit = process.argv.includes('--webkit');
const engine = require(process.env.PLAYWRIGHT_MODULE || 'playwright')[webkit ? 'webkit' : 'chromium'];
const server = path.resolve(__dirname, '../..');
const artifacts = process.env.PH_BROWSER_ARTIFACTS || fs.mkdtempSync(path.join(os.tmpdir(), 'family-invitation-browser-'));
fs.mkdirSync(artifacts, {recursive: true});

const origin = 'https://photohouse.test';
const acceptPath = '/auth/invitations/accept';
const member = '+12025550102';
const familyAOwner = '+12025550100';
const familyBOwner = '+12025550101';
const password = 'Synthetic family passphrase!';
const phoneViewport = {width: 390, height: 844};
const desktopViewport = {width: 1200, height: 900};
const bridge = spawn(process.env.PH_BROWSER_PYTHON || path.join(server, '.venv/bin/python'),
  [path.join(__dirname, 'browser_bridge.py')], {cwd: server, stdio: ['pipe', 'pipe', 'pipe']});
const pending = new Map();
const requests = [];
const outside = [];
const pageErrors = [];
const transportErrors = [];
const openingLinks = new Map();
let serial = 0;
let code, otherCode;
let loseNextJoin = false;
let browser;

function waitForReply(id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Timed out waiting for the local ASGI fixture'));
    }, 20_000);
    pending.set(id, {
      resolve: result => { clearTimeout(timer); resolve(result); },
      reject: error => { clearTimeout(timer); reject(error); },
    });
  });
}

function rejectPending(error) {
  for (const reply of pending.values()) reply.reject(error);
  pending.clear();
}

const ready = waitForReply(0);
const bridgeClosed = new Promise(resolve => bridge.once('close', resolve));
bridge.stderr.on('data', chunk => process.stderr.write(chunk));
bridge.once('error', rejectPending);
bridge.stdin.on('error', rejectPending);
bridge.once('close', () => rejectPending(new Error('The local ASGI fixture exited')));
createInterface({input: bridge.stdout}).on('line', line => {
  const result = JSON.parse(line);
  const id = result.ready ? 0 : result.id;
  pending.get(id)?.resolve(result);
  pending.delete(id);
});

function rpc(message) {
  const id = ++serial;
  const reply = waitForReply(id);
  bridge.stdin.write(JSON.stringify({...message, id}) + '\n');
  return reply;
}

async function context(viewport) {
  const ctx = await browser.newContext({viewport, serviceWorkers: 'block'});
  ctx.setDefaultTimeout(10_000);
  ctx.on('page', page => page.on('pageerror', error => pageErrors.push(error.name)));
  let webkitCookie;
  await ctx.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      outside.push(url.origin);
      await route.abort();
      return;
    }

    const method = request.method();
    const acceptance = method === 'POST' && url.pathname === acceptPath;
    const record = {method, pathname: url.pathname};
    requests.push(record);
    try {
      if (url.pathname === '/auth/session' && method === 'GET') {
        const page = request.frame().page();
        const opening = openingLinks.get(page);
        if (opening && opening.scrubbed === undefined) {
          opening.scrubbed = await page.evaluate(() => location.hash === '' && location.search === '');
        }
      }
      const headers = await request.allHeaders();
      const body = request.postDataBuffer() || Buffer.alloc(0);
      record.leakedCode = [code, otherCode].some(secret => secret &&
        (url.href.includes(secret) || JSON.stringify(headers).includes(secret) ||
        (!acceptance && body.includes(secret))));
      if (acceptance) {
        record.view = headers['x-photohouse-invitation-view'];
        const payload = JSON.parse(body.toString());
        record.exactCodeBody = Object.keys(payload).length === 1 && payload.code === code;
      }

      // Model Fetch Metadata omitted by interception. WebKit can also omit the
      // managed cookie, so mirror it inside this synthetic context only.
      headers['sec-fetch-site'] ||= request.isNavigationRequest() ? 'none' : 'same-origin';
      if (webkit && webkitCookie && !headers.cookie) headers.cookie = webkitCookie;
      delete headers['content-length'];
      const response = await rpc({method, path: url.pathname + url.search, headers, body: body.toString('base64')});
      record.status = response.status;
      if (acceptance && response.status === 200) {
        record.joinedLibrary = JSON.parse(Buffer.from(response.body, 'base64').toString()).library_id;
        if (loseNextJoin) {
          loseNextJoin = false;
          await route.abort();
          return;
        }
      }
      if (webkit && response.headers['set-cookie']) {
        if (url.pathname === '/auth/login' && response.status === 200) {
          webkitCookie = response.headers['set-cookie'].split(';')[0];
        }
        if (/Max-Age=0/i.test(response.headers['set-cookie'])) webkitCookie = undefined;
      }
      const outputHeaders = {...response.headers};
      if (method !== 'HEAD') delete outputHeaders['content-length'];
      delete outputHeaders['content-encoding'];
      await route.fulfill({status: response.status, headers: outputHeaders, body: Buffer.from(response.body, 'base64')});
    } catch (error) {
      if (!/closed|handled|canceled|cancelled|Invalid InterceptionId/i.test(error.message)) {
        transportErrors.push({method, pathname: url.pathname, error: error.name});
        await route.abort().catch(() => {});
      }
    }
  });
  return ctx;
}

async function openInvitation(page) {
  const opening = {};
  openingLinks.set(page, opening);
  try {
    await page.goto(`${origin}/ui#invite=${code}`);
  } catch {
    throw new Error('Could not open the synthetic invitation link');
  }
  return opening;
}

function checkOpening(opening) {
  assert.equal(opening.scrubbed, true, 'the first session lookup must start after the address was scrubbed');
}

async function login(page, phone) {
  await page.locator('#login-tab').click();
  await page.locator('#phone').fill(phone);
  await page.locator('#password').fill(password);
  await page.locator('#auth-submit').click();
  await page.locator('#library').waitFor();
}

async function expectLibrary(page, library, asset) {
  await page.waitForFunction(({library, asset}) => document.getElementById('library-select')?.value === library &&
    document.querySelector(`#grid .asset[data-asset-id="${asset}"]`), {library, asset});
}

async function checkPrivate(page) {
  const leaked = await page.evaluate(inviteCode => {
    const surfaces = [location.href, document.documentElement.outerHTML, document.body.innerText,
      JSON.stringify(history.state), window.name, document.cookie,
      JSON.stringify(Object.entries(localStorage)), JSON.stringify(Object.entries(sessionStorage))];
    return surfaces.some(value => value?.includes(inviteCode));
  }, code);
  assert.equal(leaked, false, 'the invitation code escaped the in-memory flow');
  const cookies = await page.context().cookies();
  assert.equal(JSON.stringify(cookies).includes(code), false, 'the invitation code appeared in a cookie');
}

async function expectJoinCard(page) {
  await page.locator('#link-invitation').waitFor();
  await page.locator('#link-join').waitFor();
  await page.locator('#link-dismiss').waitFor();
  assert.equal(await page.locator('#accept-code').inputValue(), '', 'the manual invitation form must stay empty');
  assert.equal(await page.locator('#code').inputValue(), '', 'the signed-in flow must clear the registration prefill');
  await checkPrivate(page);
}

async function capture(page, selector, name) {
  const region = page.locator(selector);
  const mask = ['#phone', '#code', '#accept-code', '#created-code', '#invite-phone', '#account-label', '#link-account']
    .map(id => page.locator(id));
  for (const layout of [
    {label: 'phone', viewport: phoneViewport, fontSize: ''},
    {label: 'desktop', viewport: desktopViewport, fontSize: ''},
    {label: 'phone-zh-150', viewport: phoneViewport, fontSize: '150%'},
  ]) {
    await page.setViewportSize(layout.viewport);
    await page.evaluate(fontSize => { document.documentElement.style.fontSize = fontSize; }, layout.fontSize);
    assert.equal(await region.evaluate(element => element.scrollWidth <= element.clientWidth + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1), true, `${name} overflows at ${layout.label}`);
    await region.screenshot({path: path.join(artifacts, `${name}-${layout.label}.png`), mask, maskColor: '#ddd'});
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
}

function acceptancePosts() {
  return requests.filter(request => request.method === 'POST' && request.pathname === acceptPath);
}

async function memberships(page) {
  return page.evaluate(async () => {
    const response = await fetch('/auth/session');
    return response.ok ? (await response.json()).memberships.map(({library_id, role, status}) => ({library_id, role, status})) : [];
  });
}

async function main() {
  await ready;
  browser = await engine.launch({headless: true, executablePath: process.env.PH_BROWSER_EXECUTABLE || undefined,
    args: webkit ? [] : ['--disable-background-networking', '--disable-component-update', '--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND']});

  const ownerContext = await context(desktopViewport);
  const owner = await ownerContext.newPage();
  await owner.goto(`${origin}/ui`);
  await login(owner, familyBOwner);
  await expectLibrary(owner, 'family-b', '201');
  await owner.locator('#owner-panel summary').click();
  await owner.locator('#invite-phone').fill(member);
  await owner.locator('#invite-contributor').check();
  await owner.locator('#invite-form button[type=submit]').click();
  await owner.locator('#created-code').waitFor();
  code = await owner.locator('#created-code').inputValue();
  assert.equal(/^[a-f0-9]{8}(?:-[a-f0-9]{8}){3}$/.test(code), true, 'the family-b owner issued a synthetic code');
  assert.equal(requests.some(request => request.pathname === '/libraries/family-b/invitations' &&
    request.method === 'POST' && request.status === 201), true);
  await owner.locator('#invite-phone').fill(familyAOwner);
  await owner.locator('#invite-viewer').check();
  await owner.locator('#invite-form button[type=submit]').click();
  await owner.locator('#created-code').waitFor();
  otherCode = await owner.locator('#created-code').inputValue();
  assert.ok(otherCode && otherCode !== code);
  await ownerContext.close();

  const memberContext = await context(phoneViewport);
  const signedOut = await memberContext.newPage();
  const beforeOpening = requests.length;
  const signedOutOpening = await openInvitation(signedOut);
  await signedOut.locator('#auth').waitFor();
  checkOpening(signedOutOpening);
  assert.equal(await signedOut.locator('#register-tab').getAttribute('aria-pressed'), 'true');
  assert.equal(await signedOut.locator('#code').inputValue() === code, true, 'registration receives the tab-local prefill');
  assert.equal(requests.slice(beforeOpening).some(request => request.method === 'POST'), false);
  await checkPrivate(signedOut);
  assert.equal(await signedOut.locator('html').getAttribute('lang'), 'zh-CN');
  await capture(signedOut, '#auth', 'invitation-auth');
  await signedOut.locator('#login-tab').click();
  assert.equal(await signedOut.locator('#login-tab').getAttribute('aria-pressed'), 'true');
  await signedOut.locator('#register-tab').click();
  assert.equal(await signedOut.locator('#code').inputValue() === code, true, 'switching tabs retains the invitation');
  await login(signedOut, member);
  await expectLibrary(signedOut, 'family-a', '102');
  await expectJoinCard(signedOut);
  assert.equal(acceptancePosts().length, 0, 'login must not accept the invitation');
  assert.equal(requests.some(request => request.pathname === '/auth/register' && request.method === 'POST'), false);
  await signedOut.locator('#link-dismiss').click();
  await signedOut.locator('#link-invitation').waitFor({state: 'hidden'});
  await signedOut.reload();
  await expectLibrary(signedOut, 'family-a', '102');
  assert.equal(await signedOut.locator('#link-invitation').isHidden(), true, 'dismissed invitation must stay cleared');
  assert.equal(await signedOut.locator('#accept-code').inputValue(), '');
  assert.equal(acceptancePosts().length, 0);
  await checkPrivate(signedOut);
  await signedOut.close();

  const wrongContext = await context(phoneViewport);
  const wrongAccount = await wrongContext.newPage();
  await wrongAccount.goto(`${origin}/ui`);
  await login(wrongAccount, familyAOwner);
  await expectLibrary(wrongAccount, 'family-a', '102');
  await wrongAccount.close();
  const wrongLink = await wrongContext.newPage();
  const wrongOpening = await openInvitation(wrongLink);
  await expectJoinCard(wrongLink);
  checkOpening(wrongOpening);
  assert.equal(acceptancePosts().length, 0);
  await wrongLink.locator('#link-join').click();
  await wrongLink.locator('#link-message').filter({hasText: /\S/}).waitFor();
  assert.deepEqual(acceptancePosts().map(({status, view, exactCodeBody}) => [status, view, exactCodeBody]),
    [[401, 'joined-library', true]], 'the server refuses a claim by the wrong account');
  await expectLibrary(wrongLink, 'family-a', '102');
  assert.deepEqual(await memberships(wrongLink), [{library_id: 'family-a', role: 'owner', status: 'approved'}]);
  assert.equal(await wrongLink.locator('#invitation-welcome').isHidden(), true);
  await checkPrivate(wrongLink);
  await wrongLink.locator('#logout').click();
  await wrongLink.locator('#auth').waitFor();
  assert.ok(await wrongLink.locator('#invitation-intro').isHidden());
  assert.equal(await wrongLink.locator('#code').inputValue(), '');
  await wrongLink.close();

  const signedIn = await memberContext.newPage();
  const signedInOpening = await openInvitation(signedIn);
  await expectLibrary(signedIn, 'family-a', '102');
  await expectJoinCard(signedIn);
  checkOpening(signedInOpening);
  await capture(signedIn, '#link-invitation', 'invitation-signed-in');
  assert.equal(acceptancePosts().length, 1, 'opening a link with an existing session must not post a claim');
  // A second tap while the first POST is in flight must be a no-op.
  await signedIn.locator('#link-join').evaluate(button => { button.click(); button.click(); });
  const welcome = signedIn.locator('#invitation-welcome');
  await welcome.waitFor();
  await expectLibrary(signedIn, 'family-b', '201');
  assert.match(await welcome.locator('#joined-role').innerText(), /Contributor|协作者/i);
  assert.equal(await signedIn.locator('#link-invitation').isHidden(), true);
  assert.equal(await signedIn.locator('#accept-code').inputValue(), '');
  assert.equal((await memberships(signedIn)).some(({library_id, role, status}) =>
    library_id === 'family-b' && role === 'contributor' && status === 'approved'), true);
  await checkPrivate(signedIn);
  await capture(signedIn, '#invitation-welcome', 'invitation-welcome');
  await signedIn.locator('#welcome-upload').click();
  await signedIn.locator('#my-uploads-panel[open] #web-upload-upload label[for="web-upload-file"]').waitFor();
  assert.equal(await signedIn.locator('#library-select').inputValue(), 'family-b');
  assert.deepEqual(acceptancePosts().map(({status, view, exactCodeBody, joinedLibrary}) =>
    [status, view, exactCodeBody, joinedLibrary]),
  [[401, 'joined-library', true, undefined], [200, 'joined-library', true, 'family-b']]);
  assert.equal(requests.some(request => request.pathname === '/auth/register' && request.method === 'POST'), false);
  // Lose only the response after the server has committed the membership.
  // The next action must re-read memberships instead of spending the link twice.
  code = otherCode;
  const recovered = await wrongContext.newPage();
  await openInvitation(recovered);
  await recovered.locator('#auth').waitFor();
  await recovered.locator('#language').click();
  await recovered.waitForFunction(() => document.documentElement.lang === 'en');
  await login(recovered, familyAOwner);
  await expectJoinCard(recovered);
  assert.match(await recovered.locator('#link-account').innerText(), /0100/);
  assert.equal((await recovered.locator('#link-account').innerText()).includes(familyAOwner), false);
  assert.equal(acceptancePosts().length, 2);
  loseNextJoin = true;
  await recovered.locator('#link-join').click();
  await recovered.locator('#link-join').filter({hasText: 'Check libraries'}).waitFor();
  assert.equal(acceptancePosts().length, 3);
  assert.equal(acceptancePosts()[2].status, 200);
  assert.equal(acceptancePosts()[2].exactCodeBody, true);
  await recovered.locator('#link-join').click();
  await recovered.waitForFunction(() => document.querySelector('#library-select option[value="family-b"]'));
  await expectLibrary(recovered, 'family-a', '102');
  assert.equal(acceptancePosts().length, 3);
  assert.ok(await recovered.locator('#invitation-welcome').isHidden());
  assert.ok(await recovered.locator('#link-invitation').isHidden());
  await checkPrivate(recovered);
  await wrongContext.close();
  assert.equal(requests.some(request => request.leakedCode), false, 'only explicit accept bodies may contain the code');
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(outside, []);
  assert.deepEqual(transportErrors, []);
  await memberContext.close();
  console.log(JSON.stringify({engine: engine.name(), artifacts, passed: [
    'fragment scrub and registration prefill', 'existing member sign-in and dismissal',
    'sign-out forgets invitation', 'lost reply recovery without duplicate POST',
    'wrong-account claim refusal', 'explicit signed-in acceptance', 'contributor welcome and upload entry',
  ]}));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (browser) await browser.close();
  if (bridge.stdin.writable) bridge.stdin.end('{"command":"quit"}\n');
  await bridgeClosed;
});
