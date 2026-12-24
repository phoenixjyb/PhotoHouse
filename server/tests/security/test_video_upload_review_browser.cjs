/* Mobile HEIC and video review -> real protected ASGI -> synthetic migrated DB, with no listener. */
'use strict';
const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const webkit=process.argv.includes('--webkit');
const engine=require(process.env.PLAYWRIGHT_MODULE||'playwright')[webkit?'webkit':'chromium'];
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'upload-review-browser-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'upload_review_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let next=0,posts=0;
const errors=[],outside=[],requests=[],pending=new Map();
const ready=new Promise((resolve,reject)=>pending.set(0,{resolve,reject}));
bridge.stderr.on('data',v=>process.stderr.write(v));
createInterface({input:bridge.stdout}).on('line',line=>{
  const result=JSON.parse(line),id=result.ready?0:result.id;
  pending.get(id).resolve(result);
  pending.delete(id);
});
bridge.once('exit',()=>{
  for(const item of pending.values())item.reject(new Error('Upload review test bridge exited'));
  pending.clear();
});
function rpc(message){
  return new Promise((resolve,reject)=>{
    const id=++next;
    pending.set(id,{resolve,reject});
    bridge.stdin.write(JSON.stringify({...message,id})+'\n');
  });
}
const receipts=[];
let browser,sessionCookie;
(async()=>{
  await ready;
  browser=await engine.launch({headless:true,args:webkit?[]:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    const headers=await request.allHeaders();delete headers['content-length'];
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    // Keep the synthetic session in this bridge when WebKit omits managed
    // cookies on intercepted requests. No real browser profile is opened.
    if(webkit&&!headers.cookie&&sessionCookie)headers.cookie=sessionCookie;
    const result=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    requests.push([request.method(),url.pathname,result.status]);
    if(webkit&&result.headers['set-cookie']){
      if((url.pathname==='/auth/login'&&result.status===200)||(url.pathname==='/auth/register'&&result.status===201))sessionCookie=result.headers['set-cookie'].split(';')[0];
      if(/Max-Age=0/i.test(result.headers['set-cookie']))sessionCookie=null;
    }
    if(url.pathname.endsWith('/complete')&&result.status===200){
      receipts.push(JSON.parse(Buffer.from(result.body,'base64').toString()));
    }
    if(url.pathname.endsWith('/approve'))posts++;
    const outputHeaders={...result.headers};delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];
    await route.fulfill({status:result.status,headers:outputHeaders,body:Buffer.from(result.body,'base64')});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://photohouse.test/ui');
  await page.locator('#phone').waitFor();
  if(await page.locator('html').getAttribute('lang')!=='en')await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  const fixture=await rpc({command:'phone-fixtures'});
  async function signInOwner(){
    await page.locator('#login-tab').click();
    await page.locator('#phone').fill('+12025550100');
    await page.locator('#password').fill('Synthetic family passphrase!');
    await page.locator('#auth-submit').click();
    await page.locator('#uploads-open').waitFor();
  }
  await signInOwner();
  await page.locator('#owner-panel summary').click();
  await page.locator('#invite-phone').fill('+12025550107');
  await page.locator('#invite-contributor').check();
  await page.locator('#invite-form button[type=submit]').click();
  await page.locator('#created-code').waitFor();
  const code=await page.locator('#created-code').inputValue();
  assert.ok(/^[a-f0-9]{8}(-[a-f0-9]{8}){3}$/.test(code));
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  // Exercise the same-tab link path. The initial document remains loaded.
  await page.evaluate(value=>{location.hash='invite='+value;},code);
  await page.locator('#invitation-intro').waitFor();
  assert.equal(await page.evaluate(()=>location.hash),'');
  assert.equal(await page.locator('#code').isHidden(),true);
  assert.equal(requests.some(([,url])=>url==='/auth/register'),false);
  await page.locator('#phone').fill('+12025550107');
  await page.locator('#password').fill('Synthetic family passphrase!');
  await page.locator('#name').fill('Invited relative');
  await page.locator('#auth-submit').click();
  await page.locator('#invitation-welcome').waitFor();
  assert.equal(await page.locator('#joined-role').textContent(),'Contributor');
  assert.equal(await page.locator('#owner-panel').isVisible(),false);
  assert.equal(requests.filter(([method,url,status])=>method==='POST'&&url==='/auth/register'&&status===201).length,1);
  assert.equal(requests.some(([,url])=>url==='/auth/invitations/accept'),false);
  await page.locator('#invitation-welcome').screenshot({path:path.join(artifacts,'phone-welcome.png')});
  await page.locator('#welcome-upload').click();
  await page.locator('#my-uploads-panel[open] #web-upload-upload').waitFor();
  const picker=page.locator('#web-upload-file');
  await picker.setInputFiles({
    name:'IMG_1188.HEIC',mimeType:'image/heic',buffer:Buffer.from(fixture.heic,'base64')});
  await picker.setInputFiles({
    name:'IMG_1189.MP4',mimeType:'video/mp4',buffer:Buffer.from(fixture.mp4,'base64')});
  assert.deepEqual(await page.locator('.upload-queue-name').allTextContents(),['IMG_1188.HEIC','IMG_1189.MP4']);
  assert.equal(requests.filter(([,url])=>url.startsWith('/upload-sessions')).length,0);
  await page.locator('#web-upload-upload').screenshot({path:path.join(artifacts,'phone-selection.png')});
  await page.locator('#web-upload-send').click();
  await page.locator('#web-upload-status').filter({hasText:'2 received for review'}).waitFor();
  assert.equal(receipts.length,2);
  const [heic,video]=receipts,heicAsset=heic.asset_id;
  assert.match(heicAsset,/^[1-9][0-9]*$/);
  assert.match(video.asset_id,/^[1-9][0-9]*$/);
  assert.notEqual(heicAsset,video.asset_id);
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor({state:'visible'});
  await signInOwner();
  assert.equal(await page.locator('#invitation-welcome').isHidden(),true);
  await page.locator('#uploads-open').click();
  const photo=page.locator('.upload-card[data-upload-id="'+heicAsset+'"]');
  await photo.filter({hasText:'Invited relative'}).locator('button.primary').click();
  await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
  await page.screenshot({path:path.join(artifacts,'phone-heic-review.png')});
  await page.locator('#upload-review-approve').click();
  await page.locator('#upload-review-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(id=>document.querySelector(
    '#grid .asset[data-asset-id="'+id+'"] .asset-open img')?.naturalWidth>0,heicAsset);
  // The thumbnail can finish before approval refreshes the inbox and returns focus.
  await page.waitForFunction(id=>document.activeElement?.matches(
    `#grid .asset[data-asset-id="${id}"] .asset-open`),heicAsset);
  assert.equal(posts,1);
  await page.setViewportSize({width:1200,height:900});
  await page.reload();
  await page.locator('#uploads-panel').waitFor({state:'visible'});
  if(await page.locator('html').getAttribute('lang')!=='en')await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  await page.locator('#uploads-open').click();
  const card=page.locator(`.upload-card[data-upload-id="${video.asset_id}"]`);
  await card.waitFor();
  assert.match(await card.textContent(),/Video/);
  assert.equal(await card.locator('img').count(),0);
  assert.doesNotMatch(await card.textContent(),/null|undefined/);
  await card.locator('button.primary').click();
  await page.locator('#upload-review-dialog').waitFor({state:'visible',timeout:12000}).catch(async error=>{
    console.error('Review requests',requests.filter(([,p])=>p.endsWith('/review')).map(([method,,status])=>[method,status]),
      'Status',await page.locator('#uploads-status').textContent(),'Page errors',errors);
    throw error;
  });
  assert.match(await page.locator('#upload-review-preview').textContent(),/Video/);
  await page.screenshot({path:path.join(artifacts,'video-review-desktop.png')});
  await page.locator('#upload-review-approve').click();
  await page.locator('#upload-review-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(id=>document.activeElement?.matches(
    `#grid .asset[data-asset-id="${id}"] .asset-open`),video.asset_id);
  assert.equal(posts,2);
  assert.equal(await page.locator('video').count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({engine:engine.name(),passed:['owner invitation and new contributor registration','mixed batch from two picker selections','mobile HEIC member upload and owner preview','HEIC gallery JPEG after approval','real resumable MP4 intake','private video review placeholder','no image decoder or autoplay','explicit owner approval'],artifacts}));
  await context.close();
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();if(bridge.stdin.writable)bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');});
