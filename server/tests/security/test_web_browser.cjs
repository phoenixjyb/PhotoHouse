/* Actual Chromium UI -> pipe bridge -> real ASGI -> migrated synthetic SQLite.
 * No HTTP server/listener. Browser requests are intercepted; unknown hosts abort.
 * Supply PLAYWRIGHT_MODULE to an existing installation; no downloads/install step.
 */
'use strict';
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS || fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-web-proof-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON || path.join(root,'.venv/bin/python'),[path.join(__dirname,'browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let serial=0;const pending=new Map();let readyResolve,readyReject;
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
bridge.stderr.on('data',chunk=>process.stderr.write(chunk));
createInterface({input:bridge.stdout}).on('line',line=>{
  const message=JSON.parse(line);if(message.ready){readyResolve();return;}
  const request=pending.get(message.id);if(request){pending.delete(message.id);request.resolve(message);}
});
bridge.on('exit',code=>{if(code){readyReject(new Error('Bridge failed '+code));for(const item of pending.values())item.reject(new Error('Bridge failed'));}});
function rpc(message){return new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...message,id})+'\n');});}
const mutate=scenario=>rpc({command:'mutate',scenario});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const PASSWORD='Synthetic family passphrase!';
const MEMBER='+12025550102';
let hold=null,abortLogout=false,loseStorySave=false,loseStoryDelete=false;
let loseFaceSave=false;
let loseAlbumSave=false;
let loseOralSection=false;
const oralSections=[];
let failNextPath=null,rejectNextDiscoverySearch=false;
let failNextMoveRefreshPath=null;
let failNextPlaybackGet=false;
const failGalleryThumbnailIds=new Set();
const playbackOverrides=[];
let assignmentPosts=0;
let authorProfileOverride,authorSaveBodies=[];
let legacySessionOnce=false;
const external=[],errors=[],checks=[],browserRequests=[],browserResponses=[];let syntheticFetchMetadata=0;
let loseSectionReview=false;
const oralReviewReceipts=[];
function checkpoint(name){checks.push(name);console.log('PASS '+name);}
function delayNext(predicate){
  let release,arrived;
  const gate=new Promise(resolve=>{release=resolve;});
  const seen=new Promise(resolve=>{arrived=resolve;});
  hold={predicate,gate,arrived};return {release,seen};
}
async function context(browser){
  const ctx=await browser.newContext({viewport:{width:1200,height:900},serviceWorkers:'block'});
  ctx.on('response',response=>{const url=new URL(response.url());if(url.origin==='https://photohouse.test'&&(url.pathname.startsWith('/assets/105/')||url.pathname==='/assets/101/thumbnail')){const headers=response.headers();browserResponses.push({status:response.status(),method:response.request().method(),path:url.pathname+url.search,contentType:headers['content-type']||'',contentRange:headers['content-range']||'',contentLength:headers['content-length']||'',acceptRanges:headers['accept-ranges']||'',etag:headers.etag||''});}});
  await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    const observation={method:request.method(),path:url.pathname+url.search};
    if(url.pathname==='/library-catalogue')observation.catalogueView=request.headers()['x-photohouse-catalogue-view'];
    browserRequests.push(observation);
    if(url.origin!=='https://photohouse.test'){external.push(url.origin);await route.abort();return;}
    const galleryThumbnail=/^\/assets\/([1-9][0-9]*)\/thumbnail$/.exec(url.pathname);
    if(request.method()==='GET'&&galleryThumbnail&&failGalleryThumbnailIds.has(galleryThumbnail[1])){await route.fulfill({status:503,headers:{'cache-control':'no-store'},body:''});return;}
    if(abortLogout&&url.pathname==='/auth/logout'){abortLogout=false;await route.abort();return;}
    const headers=await request.allHeaders();
    if(url.pathname==='/auth/session'&&request.method()==='GET'){
      observation.sessionView=headers['x-photohouse-session-view'];
      // Exercise the compatibility path against a real unbundled response.
      if(legacySessionOnce){
        delete headers['x-photohouse-session-view'];
        legacySessionOnce=false;
      }
    }
    // DevTools request interception here omits network-generated Fetch Metadata.
    // Model it explicitly from the requesting frame for the ASGI contract. This
    // is a test assumption, not proof of actual browser/proxy header emission.
    if(!headers['sec-fetch-site']) {
      let frameOrigin='';try{frameOrigin=new URL(request.frame().url()).origin;}catch{}
      headers['sec-fetch-site']=frameOrigin===url.origin?'same-origin':'none';
      syntheticFetchMetadata++;
    }
    delete headers['content-length']; // TestClient recalculates bytes forwarded on the pipe.
    let response=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    if(url.pathname==='/auth/session'&&request.method()==='GET'&&response.status===200){
      const profile=JSON.parse(Buffer.from(response.body,'base64').toString());
      observation.bundled=Array.isArray(profile.navigation_catalogue?.items);
    }
    if(authorProfileOverride!==undefined&&request.method()==='GET'&&url.pathname==='/auth/session'&&response.status===200){
      const profile=JSON.parse(Buffer.from(response.body,'base64').toString());
      profile.display_name=authorProfileOverride;
      response.body=Buffer.from(JSON.stringify(profile)).toString('base64');
    }
    if(process.env.PH_BROWSER_STORY_AUTHOR_DEFAULTS==='1'&&request.method()==='POST'&&url.pathname.endsWith('/stories'))authorSaveBodies.push(JSON.parse(request.postData()));
    if(rejectNextDiscoverySearch&&request.method()==='POST'&&url.pathname.endsWith('/discovery/v1/search')){rejectNextDiscoverySearch=false;response={status:409,headers:{'content-type':'application/json','cache-control':'no-store'},body:Buffer.from(JSON.stringify({detail:'synthetic stale discovery binding'})).toString('base64')};}
    if(failNextMoveRefreshPath&&request.method()==='GET'&&url.pathname===failNextMoveRefreshPath){failNextMoveRefreshPath=null;response={...response,status:503,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({detail:'synthetic refresh failure'})).toString('base64')};}
    if(request.method()==='HEAD'&&url.pathname==='/assets/105/playback'&&playbackOverrides.length){const override=playbackOverrides.shift();response.status=override.status;response.headers={...response.headers,...override.headers};response.body='';}
    if(failNextPath&&url.pathname===failNextPath){failNextPath=null;await route.abort();return;}
    if(failNextPlaybackGet&&request.method()==='GET'&&url.pathname==='/assets/105/playback'){failNextPlaybackGet=false;await route.abort();return;}
    if(loseStorySave&&request.method()==='POST'&&url.pathname.endsWith('/stories')){loseStorySave=false;await route.abort();return;}
    if(loseStoryDelete&&request.method()==='DELETE'&&url.pathname.startsWith('/stories/')){loseStoryDelete=false;await route.abort();return;}
    if(request.method()==='POST'&&url.pathname.endsWith('/assignment'))assignmentPosts++;
    if(loseFaceSave&&request.method()==='POST'&&(/\/(assignment|unassign|new-person)$/.test(url.pathname))){loseFaceSave=false;await route.abort();return;}
    if(loseAlbumSave&&request.method()==='POST'&&url.pathname==='/admin/albums'){loseAlbumSave=false;await route.abort();return;}
    if(request.method()==='POST'&&url.pathname.startsWith('/oral-history/')&&url.pathname.endsWith('/sections')){
      oralSections.push({id:headers['x-photohouse-request-id'],ordinal:headers['x-photohouse-ordinal'],status:response.status});
      if(loseOralSection){loseOralSection=false;await route.abort();return;}
    }
    if(request.method()==='PUT'&&url.pathname.startsWith('/oral-history/')&&url.pathname.endsWith('/reviewed-text')){
      oralReviewReceipts.push({status:response.status,
        revision:response.status===200?JSON.parse(Buffer.from(response.body,'base64')).review_revision:null});
      if(loseSectionReview&&response.status===200){loseSectionReview=false;await route.abort();return;}
    }
    if(hold&&hold.predicate(url,request)) {const delayed=hold;hold=null;delayed.arrived();await delayed.gate;}
    const outputHeaders={...response.headers};if(request.method()!=='HEAD')delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];
    try {await route.fulfill({status:response.status,headers:outputHeaders,body:Buffer.from(response.body,'base64')});}
    catch(error){if(!/closed|handled|canceled|cancelled|Invalid InterceptionId/.test(error.message))throw error;}
  });
  ctx.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  return ctx;
}
async function auth(page,phone=MEMBER,code,{legacySession=false}={}){
  await page.goto('https://photohouse.test/ui');
  await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  await page.locator('#language').click(); // Existing English journeys opt in explicitly.
  await page.locator(code?'#register-tab':'#login-tab').click();
  await page.locator('#phone').fill(phone);await page.locator('#password').fill(PASSWORD);
  if(code){await page.locator('#code').fill(code);await page.locator('#name').fill('Synthetic joined member');}
  legacySessionOnce=legacySession;
  await page.locator('#auth-submit').click();
  await page.waitForFunction(()=>!document.getElementById('library').hidden||document.getElementById('status').textContent.includes('could not be confirmed')||document.getElementById('status').textContent.includes('unavailable'));
  assert.equal(await page.locator('#library').isVisible(),true,await page.locator('#status').textContent());
  await page.locator('.asset').first().waitFor();
}
async function videoMomentJourney(page){
  await mutate('prepared-video-moments');
  const filters=page.locator('#discovery-panel');
  if(!await filters.evaluate(element=>element.open))await filters.locator('summary').click();
  await page.locator('#discovery-media').selectOption('video');
  const form=page.locator('#video-moments-form');
  await form.waitFor();
  await form.locator('input').fill('Second half');
  await form.locator('button').click();
  const moment=page.locator('#video-moments-results button');
  await moment.waitFor();
  assert.match(await moment.textContent(),/Second half/);
  let from=browserRequests.length;
  await moment.click();
  try{
    await page.waitForFunction(()=>{
      const video=document.querySelector('#viewer-media video');
      return video?.readyState>=1&&!video.seeking&&video.paused&&Math.abs(video.currentTime-.25)<.04;
    },null,{timeout:5000});
  }catch(error){
    const player=await page.evaluate(()=>{
      const v=document.querySelector('#viewer-media video');
      return v?{time:v.currentTime,duration:v.duration,ready:v.readyState,seeking:v.seeking,paused:v.paused,error:v.error?.code}:
        {message:document.getElementById('view-quality').textContent};
    });
    throw new Error(JSON.stringify({player,responses:browserResponses.slice(-14)}),{cause:error});
  }
  const playback=browserRequests.slice(from).filter(item=>item.path.startsWith('/assets/105/playback?'));
  assert(playback.some(item=>item.method==='HEAD'));
  assert(playback.some(item=>item.method==='GET'));
  assert(playback.every(item=>/^[0-9a-f]{64}$/.test(new URL(item.path,'https://photohouse.test').searchParams.get('playback_revision'))));
  await page.locator('#close-viewer').click();

  from=browserRequests.length;playbackOverrides.push({status:409,headers:{}});
  await moment.click();
  await page.waitForFunction(()=>document.getElementById('view-quality').textContent.includes('has changed'));
  assert.equal(await page.locator('#viewer-media video').count(),0);
  assert(browserRequests.slice(from).every(item=>item.method!=='GET'||!item.path.startsWith('/assets/105/playback?')));
  await page.locator('#close-viewer').click();
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await moment.screenshot({path:path.join(artifacts,'video-moment-phone.png')});
  await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#discovery-media').selectOption('all');
  await page.locator('#video-moments-panel').waitFor({state:'hidden'});
  checkpoint('A reviewed video moment seeks to the matched time and refuses stale prepared playback');
}
async function captionDecoupling(page,{staleCaptionText='caption-101'}={}){
  const pixelsReady=async()=>page.waitForFunction(()=>{
    const image=document.querySelector('#viewer-media .viewer-surface img');
    return Boolean(image?.complete&&image.naturalWidth>0);
  },null,{timeout:1500}).then(()=>true,()=>false);
  const open=async id=>page.locator(`.asset[data-asset-id="${id}"]`).click();
  const descriptions=page.locator('.ai-descriptions > summary');
  const captionReads=id=>browserRequests.filter(request=>request.method==='GET'&&
    request.path.startsWith(`/assets/${id}/captions?`)).length;

  const readsBeforeOpen=captionReads('102');
  await open('102');
  assert.equal(await pixelsReady(),true,'photo pixels are available with the description panel collapsed');
  assert.equal(captionReads('102'),readsBeforeOpen,'a collapsed panel must not request descriptions');
  let held=delayNext(url=>url.pathname==='/assets/102/captions');
  try{
    await descriptions.click();await held.seen;
    assert.equal(await pixelsReady(),true);
    assert.deepEqual(await page.locator('#viewer-media .viewer-surface img').evaluate(img=>[img.naturalWidth,img.naturalHeight]),[400,300]);
    assert.equal(await page.locator('#captions [role="status"]').isVisible(),true);
  }finally{
    held.release();
  }
  const description102=page.locator('#captions p').filter({hasText:'caption-102'});
  await description102.waitFor();
  await descriptions.click();
  await description102.waitFor({state:'hidden'});
  await descriptions.click();
  await description102.waitFor();
  assert.equal(captionReads('102'),readsBeforeOpen+1,'reopening the same panel reuses the visible description');
  await page.locator('#close-viewer').click();

  held=delayNext(url=>url.pathname==='/assets/101/captions');
  await open('101');await descriptions.click();await held.seen;
  assert.equal(await pixelsReady(),true,'the next photo also renders while its captions are pending');
  await page.locator('#close-viewer').click();await open('102');
  await descriptions.click();await description102.waitFor();
  held.release();await pause(150);
  assert.match(await page.locator('#viewer-title').textContent(),/102/);
  assert.equal((await page.locator('#captions').textContent()).includes('caption-102'),true);
  assert.equal((await page.locator('#captions').textContent()).includes(staleCaptionText),false);
  await page.locator('#close-viewer').click();

  held=delayNext(url=>url.pathname==='/assets/101/captions');
  await open('101');await descriptions.click();await held.seen;await page.locator('#close-viewer').click();
  held.release();await pause(150);
  assert.equal(await page.locator('#viewer').isVisible(),false);
  assert.equal(await page.locator('#captions').textContent(),'');

  const readsBeforeRetry=captionReads('102');
  failNextPath='/assets/102/captions';
  await open('102');await descriptions.click();
  const retry=page.getByRole('button',{name:'Retry description',exact:true});
  await retry.waitFor();
  assert.equal(await pixelsReady(),true,'an unavailable description must not hide the photo');
  assert.equal(captionReads('102'),readsBeforeRetry+1);
  await page.locator('#captions').screenshot({path:path.join(artifacts,'description-retry.png')});
  await retry.press('Enter');await description102.waitFor();
  assert.equal(await descriptions.evaluate(summary=>summary===document.activeElement),true);
  assert.equal(captionReads('102'),readsBeforeRetry+2);
  await page.locator('#close-viewer').click();
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  checkpoint('Descriptions load on demand, retry explicitly, and stay bound to the open photo');
}
async function ids(page){return page.locator('.asset-label').allTextContents();}
async function checkFullscreenPhotoLayout(page){
  await page.waitForFunction(()=>{
    const stage=document.getElementById('viewer-media').getBoundingClientRect();
    const photo=document.querySelector('#viewer-media img').getBoundingClientRect();
    return stage.x===0&&stage.y===0&&stage.width===innerWidth&&stage.height===innerHeight&&
      photo.width<=stage.width+1&&photo.height<=stage.height+1&&
      Math.abs(Math.max(photo.width/stage.width,photo.height/stage.height)-1)<0.002;
  });
  assert.equal(await page.locator('#viewer-sequence').isHidden(),true);
  assert.equal(await page.locator('#viewer-controls').isHidden(),true);
}
async function checkFullscreenPhotoTouch(page){
  const stage=page.locator('#viewer-media'),image=stage.locator('.viewer-surface img');
  await page.locator('#photo-viewer').evaluate(frame=>Object.defineProperty(frame,'requestFullscreen',{value:undefined,configurable:true}));
  await page.locator('#view-fullscreen').click();
  assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
  await checkFullscreenPhotoLayout(page);
  const targets=await page.locator('#viewer-fullscreen-controls button:not([hidden])').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().toJSON()));
  assert.equal(targets.length,3);
  assert(targets.every(target=>target.width>=44&&target.height>=44));
  await page.screenshot({path:path.join(artifacts,'viewer-mobile-fullscreen-fit.png')});
  const touch=await page.context().newCDPSession(page);
  try{
    await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    const dispatch=(type,touchPoints)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints});
    const photoWidth=await image.evaluate(photo=>photo.getBoundingClientRect().width);
    await dispatch('touchStart',[{x:155,y:420,id:1},{x:235,y:420,id:2}]);
    await dispatch('touchMove',[{x:82,y:420,id:1},{x:308,y:420,id:2}]);
    await dispatch('touchEnd',[]);
    assert(await image.evaluate(photo=>photo.getBoundingClientRect().width)>photoWidth*2,'two touches zoom the photo');
    assert.equal(await page.evaluate(()=>visualViewport.scale),1,'pinching does not zoom the whole page');
    const beforePan=await stage.evaluate(element=>element.scrollLeft);
    await dispatch('touchStart',[{x:210,y:420,id:1}]);
    await dispatch('touchMove',[{x:155,y:420,id:1}]);
    await dispatch('touchEnd',[]);
    assert(await stage.evaluate(element=>element.scrollLeft)>beforePan,'one touch pans the zoomed photo');
    await page.screenshot({path:path.join(artifacts,'viewer-mobile-fullscreen-pinch.png')});
  }finally{
    await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await touch.detach();
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#viewer').evaluate(dialog=>dialog.open),true);
  assert.equal(await page.locator('#viewer-fullscreen-controls').isHidden(),true);
  await page.locator('#photo-viewer').evaluate(frame=>delete frame.requestFullscreen);
}
let browser;
(async()=>{
  await ready;
  browser=await chromium.launch({headless:true,
    ...(process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),
    args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  if(process.env.PH_BROWSER_INVITE_LINK==='1'){
    const ownerContext=await context(browser);await ownerContext.grantPermissions(['clipboard-read','clipboard-write'],{origin:'https://photohouse.test'});
    await ownerContext.addInitScript(()=>{
      window.inviteShareCalls=[];
      Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{
        window.inviteShareCalls.push({data,activated:navigator.userActivation.isActive});
        if(window.inviteShareError)throw new DOMException('Generated share refusal',window.inviteShareError);
      }});
    });
    const owner=await ownerContext.newPage();await auth(owner,'+12025550100');
    // Finish the fixture gallery's deferred reads before checking that copy
    // and share stay local, even when the viewport changes mid-test.
    await owner.locator('#discovery-panel').waitFor();
    await owner.locator('#grid .asset img').evaluateAll(images=>images.forEach(image=>{image.loading='eager';}));
    await owner.waitForFunction(()=>[...document.querySelectorAll('#grid .asset img')].every(image=>image.complete));
    await owner.locator('#owner-panel summary').click();await owner.locator('#invite-phone').fill('+12025550103');await owner.locator('#invite-form button[type=submit]').click();
    await owner.locator('#created-code').waitFor({state:'visible'});
    const code=await owner.locator('#created-code').inputValue();assert.match(code,/^[a-f0-9]{8}(-[a-f0-9]{8}){3}$/);
    const beforeCopy=browserRequests.length;await owner.locator('#copy-invite-link').click();
    const link=await owner.evaluate(()=>navigator.clipboard.readText());
    assert.equal(link,`https://photohouse.test/ui#invite=${code}`);
    assert.deepEqual(browserRequests.slice(beforeCopy).map(item=>item.method+' '+item.path.split('?')[0]),[],'copy action must not send a request');
    assert.equal(await owner.evaluate(()=>window.inviteShareCalls.length),0);
    await owner.setViewportSize({width:390,height:850});
    const share=owner.locator('#share-invite-link'),beforeShare=browserRequests.length;
    await share.click();
    const payloads=await owner.evaluate(()=>window.inviteShareCalls);
    assert.equal(payloads.length,1);
    assert.equal(payloads[0].activated,true);
    assert.deepEqual(Object.keys(payloads[0].data).sort(),['title','url']);
    assert.equal(payloads[0].data.url,link);
    await owner.evaluate(()=>{window.inviteShareError='AbortError';});
    const noticeBeforeCancel=await owner.locator('#status').textContent();
    await share.click();
    assert.equal(await owner.locator('#status').textContent(),noticeBeforeCancel);
    await owner.evaluate(()=>{window.inviteShareError='NotAllowedError';});
    await share.click();
    await owner.locator('#status').filter({hasText:/share menu is unavailable|暂时无法打开分享菜单/}).waitFor();
    assert.equal(await owner.locator('#copy-invite-link').isVisible(),true);
    assert.equal(await owner.evaluate(()=>navigator.clipboard.readText()),link);
    assert.equal(browserRequests.slice(beforeShare).length,0,'sharing does not contact PhotoHouse or a third-party service');
    await owner.evaluate(()=>{document.documentElement.style.fontSize='150%';});
    assert.equal(await owner.locator('.invite-actions').evaluate(actions=>
      actions.scrollWidth<=actions.clientWidth&&[...actions.querySelectorAll('button')].every(
        button=>button.getBoundingClientRect().height>=44)),true);
    await owner.locator('#invitation-result').screenshot({path:path.join(artifacts,'family-invitation-mobile.png'),
      mask:[owner.locator('#created-code')],maskColor:'#e9ece9'});
    checkpoint('Supported browsers offer an explicit native share action, preserving copy after cancellation and unavailability');
    const joinedContext=await context(browser),joined=await joinedContext.newPage();
    const beforeOpen=browserRequests.length;await joined.goto(link);await joined.locator('#auth').waitFor({state:'visible'});
    assert.equal(await joined.evaluate(()=>location.hash),'');assert.equal(await joined.evaluate(()=>location.search),'');
    assert.equal(await joined.locator('#register-tab').getAttribute('aria-pressed'),'true');
    assert.equal(await joined.locator('#code').inputValue(),code);assert.equal(await joined.locator('#password').inputValue(),'');
    assert(!browserRequests.slice(beforeOpen).some(request=>request.method==='POST'&&request.path==='/auth/register'));
    assert.deepEqual(external,[]);
    checkpoint('Owner copies a same-origin invitation link only on click; signed-out registration prefill is fragment-scoped and never automatic');
    const malformed=await joinedContext.newPage();await malformed.goto('https://photohouse.test/ui#invite=not-a-token');await malformed.locator('#auth').waitFor({state:'visible'});
    await malformed.waitForFunction(()=>location.hash==='');assert.equal(await malformed.locator('#register-tab').getAttribute('aria-pressed'),'false');assert.equal(await malformed.locator('#code').inputValue(),'');
    const signedIn=await ownerContext.newPage(),signedInStart=browserRequests.length;await signedIn.goto(link);await signedIn.locator('.asset').first().waitFor();
    assert.equal(await signedIn.evaluate(()=>location.hash),'');assert.equal(await signedIn.locator('#registration-fields').isHidden(),true);assert.equal(await signedIn.locator('#code').inputValue(),'');
    assert(!browserRequests.slice(signedInStart).some(request=>request.method==='POST'&&request.path==='/auth/register'));
    await joined.locator('#phone').fill('+12025550103');await joined.locator('#password').fill(PASSWORD);await joined.locator('#name').fill('Synthetic invited member');
    await joined.locator('#auth-submit').click();await joined.locator('.asset').first().waitFor();
    assert.equal(await joined.locator('#owner-panel').isVisible(),false);assert.equal(await joined.locator('.asset').count(),2);
    await owner.evaluate(()=>Object.defineProperty(navigator,'share',{configurable:true,value:undefined}));
    const roleOf=page=>page.evaluate(async()=> (await (await fetch('/auth/session')).json()).memberships[0].role);
    assert.equal(await roleOf(joined),'viewer');
    await joined.locator('#invitation-welcome').waitFor();
    assert.match(await joined.locator('#joined-role').textContent(), /Viewer|浏览者/);
    await joined.locator('#welcome-browse').click();
    assert.equal(await joined.locator('#invitation-welcome').isHidden(),true);
    assert.equal(await joined.evaluate(()=>document.activeElement?.id),'grid');
    assert.equal(await owner.locator('#invite-viewer').isChecked(),true);
    await owner.locator('#invite-phone').fill('+12025550104');
    await owner.locator('#invite-contributor').check();
    const roles=owner.locator('#invite-roles');
    assert.ok(await roles.evaluate(el=>el.scrollWidth<=el.clientWidth&&[...el.querySelectorAll('label')].every(
      item=>item.getBoundingClientRect().height>=44)));
    await owner.evaluate(()=>{document.documentElement.style.fontSize='100%';});
    const invitationForm=owner.locator('#invite-form');
    await invitationForm.evaluate(el=>el.scrollIntoView({block:'start'}));
    await invitationForm.screenshot({path:path.join(artifacts,'contributor-phone.png'),
      mask:[owner.locator('#invite-phone')],maskColor:'#e9ece9'});
    await owner.evaluate(()=>{document.documentElement.style.fontSize='150%';});
    const laterInvitation=owner.waitForResponse(response=>response.request().method()==='POST'&&
      new URL(response.url()).pathname.endsWith('/invitations'));
    await owner.locator('#invite-form button[type=submit]').click();
    assert.equal((await laterInvitation).status(),201);
    await share.waitFor({state:'hidden'});
    assert.equal(await owner.locator('#copy-invite-link').isVisible(),true);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    checkpoint('Malformed and signed-in invitation fragments are scrubbed without prefill; explicit phone-bound signup succeeds');
    await owner.locator('#invite-result-role').filter({hasText:/Contributor|协作者/}).waitFor();
    await owner.waitForFunction(()=>{
      const title=document.getElementById('invite-result-role');
      const rect=title.getBoundingClientRect();
      return document.activeElement===title&&rect.top>=document.getElementById('memory-navigation').getBoundingClientRect().bottom&&
        rect.bottom<=innerHeight;
    });
    await owner.locator('#invitation-result').screenshot({path:path.join(artifacts,'contributor-result.png'),
      mask:[owner.locator('#created-code')],maskColor:'#e9ece9'});
    await owner.locator('#copy-invite-link').click();
    const contributorLink=await owner.evaluate(()=>navigator.clipboard.readText());
    assert.notEqual(contributorLink,link);
    await owner.locator('#invite-phone').fill('+12025550105');
    assert.ok(await owner.locator('#invite-viewer').isChecked());
    assert.ok(await owner.locator('#invitation-result').isHidden());
    const writerContext=await context(browser),writer=await writerContext.newPage();
    await writer.goto(contributorLink);
    await writer.locator('#registration-fields').waitFor({state:'visible'});
    assert.equal(await writer.locator('#code').isHidden(),true);
    assert.ok(contributorLink.endsWith('#invite='+await writer.locator('#code').inputValue()));
    await writer.locator('#phone').fill('+12025550104');await writer.locator('#password').fill(PASSWORD);
    await writer.locator('#name').fill('Synthetic contributor');
    await writer.locator('#auth-submit').click();await writer.locator('.asset').first().waitFor();
    assert.equal(await roleOf(writer),'contributor');
    await writer.locator('#invitation-welcome').waitFor();
    assert.match(await writer.locator('#joined-role').textContent(), /Contributor|协作者/);
    assert.equal(await writer.locator('#link-invitation').isHidden(),true);
    assert.equal(await writer.locator('#owner-panel').isVisible(),false);
    assert.equal(await writer.locator('#my-uploads-open').isVisible(),true);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await writerContext.close();
    checkpoint('The owner can invite a contributor without granting owner controls or upgrading ordinary invitations');
    await ownerContext.close();await joinedContext.close();return;
  }
  if(process.env.PH_BROWSER_ORAL_HISTORY==='1'){
    const ctx=await context(browser);
    await ctx.addInitScript(()=>{
      let processor;
      window.syntheticMic={opened:0,stopped:0,emit(){
        const samples=new Float32Array(3200).fill(.03);
        processor.onaudioprocess({inputBuffer:{getChannelData:()=>samples}});
      }};
      const media=navigator.mediaDevices||{};
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:media});
      Object.defineProperty(media,'getUserMedia',{configurable:true,value:async()=>{
        window.syntheticMic.opened++;
        return {getTracks:()=>[{stop(){window.syntheticMic.stopped++;}}]};
      }});
      class SyntheticAudioContext{
        constructor(){this.sampleRate=16000;this.destination={};}
        createMediaStreamSource(){return {connect(){},disconnect(){}};}
        createScriptProcessor(){processor={onaudioprocess:null,connect(){},disconnect(){}};return processor;}
        async resume(){}
        async close(){}
      }
      Object.defineProperty(window,'AudioContext',{configurable:true,value:SyntheticAudioContext});
    });
    const page=await ctx.newPage();
    const title='Synthetic interview';
    const panel=page.locator('#oral-history-panel'), status=panel.locator('#oral-history-status');
    const create=panel.locator('#oral-history-create'), active=panel.locator('#oral-history-active');
    const start=panel.locator('#oral-history-record'), stop=panel.locator('#oral-history-stop');
    const save=panel.locator('#oral-history-save'), sections=panel.locator('#oral-history-sections');
    async function openInEnglish(){
      await page.locator('.asset').first().waitFor();
      if(await page.locator('html').getAttribute('lang')!=='en')await page.locator('#language').click();
      await panel.locator('summary').click();
      await create.waitFor({state:'visible'});
    }
    async function recordSection(){
      await start.click();
      await stop.waitFor({state:'visible'});
      await page.evaluate(()=>window.syntheticMic.emit());
      await stop.click();
      await save.waitFor({state:'visible'});
    }
    await auth(page);
    assert.equal(await panel.isHidden(),true);
    assert(!browserRequests.some(request=>request.path.startsWith('/oral-history')||request.path.startsWith('/ui/oral-history.js')));
    const optIn=await mutate('oral-history-enabled');assert.equal(optIn.ok,true);
    await page.reload();await openInEnglish();
    await create.locator('[name=title]').fill(title);
    await create.locator('[name=subject]').fill('Synthetic subject');
    await create.locator('[name=narrator]').fill('Synthetic narrator');
    const before=browserRequests.length;
    await create.locator('button').click();
    assert.equal(browserRequests.slice(before).filter(r=>r.method==='POST'&&r.path.startsWith('/oral-history')).length,0);
    await create.locator('[name=retention]').check();
    assert.equal(await create.locator('[name=processing]').isChecked(),false);
    await create.locator('[name=processing]').check();
    await create.locator('button').click();await active.waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>window.syntheticMic.opened),0);
    await recordSection();
    assert.equal(oralSections.length,0);
    const preview=panel.locator('#oral-history-preview');
    assert.match(await preview.getAttribute('src'),/^blob:https:\/\/photohouse\.test\//);
    assert.equal(await preview.evaluate(audio=>audio.paused),true);
    await page.setViewportSize({width:390,height:850});
    await panel.screenshot({path:path.join(artifacts,'oral-history-section-review.png')});
    loseOralSection=true;await save.click();
    await status.getByText('The server did not confirm this action. Try the same action again.').waitFor();
    await save.click();await sections.getByText('Saved sections · 1').waitFor();
    assert.equal(await preview.getAttribute('src'),null);
    assert.equal(oralSections.length,2);
    assert.deepEqual(oralSections[0],oralSections[1]);
    assert.equal(oralSections[1].status,200);
    assert.equal(await page.evaluate(()=>window.syntheticMic.stopped),1);
    checkpoint('Oral history requires retention consent, records only on click, and retries the exact section after a lost reply');
    await page.reload();await openInEnglish();
    await panel.getByRole('button',{name:title}).click();
    await sections.getByText('Saved sections · 1').waitFor();
    await start.click();await stop.waitFor({state:'visible'});
    await page.evaluate(()=>{
      window.syntheticMic.emit();
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(()=>window.syntheticMic.stopped===1);
    assert.equal(await active.isHidden(),true);
    assert.equal(oralSections.length,2);
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await openInEnglish();await panel.getByRole('button',{name:title}).click();
    await sections.getByText('Saved sections · 1').waitFor();
    await recordSection();await save.click();
    await sections.getByText('Saved sections · 2').waitFor();
    assert.equal(oralSections[2].ordinal,'1');
    await panel.locator('#oral-history-finish').click();
    await status.getByText('Recording finished. The saved audio stays private.').waitFor();
    assert.equal(await active.isHidden(),true);
    assert.equal(await panel.getByRole('button',{name:title}).count(),0);
    checkpoint('Reload discovers the author’s unfinished recording and finishes on the correct next section');

    await page.reload();await openInEnglish();
    const readbackStart=browserRequests.length;
    await panel.getByRole('button',{name:'Review finished recordings'}).click();
    await panel.getByRole('button',{name:title}).click();
    const review=panel.locator('#oral-history-review');
    const sectionPicker=review.getByLabel('Recorded section');
    const player=review.getByLabel('Play the saved section');
    const loadAudio=review.getByRole('button',{name:'Load audio'});
    const loadTranscript=review.getByRole('button',{name:'Transcribe locally'});
    const transcript=review.locator('#oral-history-transcript');
    const transcriptText='We saw a heron by the lake. <private draft>';
    const transcriptRead=entry=>entry.method==='POST'&&entry.path.startsWith('/oral-history/')&&entry.path.endsWith('/transcription');
    const reviewedWrite=entry=>entry.method==='PUT'&&entry.path.endsWith('/reviewed-text');
    const reviewedText=review.getByLabel('Your reviewed text');
    const reviewedWords='We spotted a heron beside the lake.';
    await review.waitFor({state:'visible'});
    assert.equal(await review.locator('#oral-history-review-attribution').textContent(),
      'Narrated by Synthetic narrator · About Synthetic subject');
    assert.deepEqual(await sectionPicker.locator('option').allTextContents(),
      ['Section 1 · 0:00','Section 2 · 0:00.200']);
    const audioRead=entry=>entry.method==='GET'&&entry.path.startsWith('/oral-history/')&&/\/sections\/\d+$/.test(entry.path);
    assert.equal(browserRequests.slice(readbackStart).filter(audioRead).length,0);
    await sectionPicker.selectOption('1');await loadAudio.click();
    await status.getByText('Audio ready to play.').waitFor();
    assert.equal(browserRequests.slice(readbackStart).filter(audioRead).length,1);
    assert.match(browserRequests.slice(readbackStart).find(audioRead).path,/\/sections\/1$/);
    assert.equal(await player.evaluate(audio=>audio.paused),true);
    assert.equal(await player.evaluate(async audio=>{audio.muted=true;await audio.play();audio.pause();return audio.duration;}),0.2);
    assert.equal(browserRequests.slice(readbackStart).filter(transcriptRead).length,0);
    await loadTranscript.click();
    await status.getByText('A draft transcript is ready to review.').waitFor();
    assert.equal(await transcript.locator('#oral-history-transcript-text').textContent(),transcriptText);
    assert.equal(await transcript.locator('private').count(),0);
    assert.equal(browserRequests.slice(readbackStart).filter(transcriptRead).length,1);
    assert.match(browserRequests.slice(readbackStart).find(transcriptRead).path,/\/sections\/1\/transcription$/);
    assert.equal(await player.evaluate(audio=>audio.paused),true);
    await review.getByRole('button',{name:'Review text',exact:true}).press('Enter');
    await reviewedText.waitFor();
    assert.equal(await reviewedText.inputValue(),transcriptText);
    assert.equal(await reviewedText.evaluate(field=>document.activeElement===field),true);
    await reviewedText.fill(reviewedWords);
    page.once('dialog',dialog=>{void dialog.dismiss();});
    await sectionPicker.selectOption('0');
    assert.equal(await sectionPicker.inputValue(),'1');
    assert.equal(await reviewedText.inputValue(),reviewedWords);
    assert.equal(browserRequests.slice(readbackStart).filter(reviewedWrite).length,0);
    const saveReviewed=review.getByRole('button',{name:'Save reviewed text privately'});
    loseSectionReview=true;
    await saveReviewed.click();
    await status.getByText('The server did not confirm this action. Try the same action again.').waitFor();
    assert.equal(browserRequests.slice(readbackStart).filter(reviewedWrite).length,1);
    assert.equal(await reviewedText.inputValue(),reviewedWords);
    await saveReviewed.click();
    await status.getByText('Reviewed text saved for this section.').waitFor();
    assert.equal(browserRequests.slice(readbackStart).filter(reviewedWrite).length,2);
    assert.deepEqual(oralReviewReceipts,[{status:200,revision:1},{status:200,revision:1}]);
    assert.match(browserRequests.slice(readbackStart).find(reviewedWrite).path,/\/sections\/1\/reviewed-text$/);
    assert.equal(await transcript.locator('#oral-history-transcript-text').textContent(),transcriptText);
    await page.setViewportSize({width:390,height:850});
    await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
    assert.equal(await reviewedText.evaluate(field=>{
      const area=field.getBoundingClientRect(), parent=field.parentElement.getBoundingClientRect();
      return area.width>parent.width-2&&area.right<=innerWidth&&
        document.querySelector('#oral-history-save-text').getBoundingClientRect().height>=44;
    }),true);
    await panel.screenshot({path:path.join(artifacts,'oral-history-completed-review.png')});
    await sectionPicker.selectOption('0');
    assert.equal(await player.getAttribute('src'),null);
    assert.equal(await transcript.isHidden(),true);
    assert.equal(await transcript.locator('#oral-history-transcript-text').textContent(),'');
    assert.equal(await reviewedText.isHidden(),true);
    const held=delayNext((url,req)=>req.method()==='GET'&&url.pathname.startsWith('/oral-history/')&&url.pathname.endsWith('/sections/0'));
    try{
      await loadAudio.click();await held.seen;
      await panel.locator('summary').click();
      await page.waitForFunction(()=>document.getElementById('oral-history-playback').getAttribute('src')===null&&
        document.getElementById('oral-history-review-title').textContent==='');
    }finally{held.release();}
    await openInEnglish();
    assert.equal(await player.getAttribute('src'),null);
    assert.equal(await review.isHidden(),true);
    await panel.getByRole('button',{name:'Review finished recordings'}).click();
    await panel.getByRole('button',{name:title}).click();
    const lateTranscript=delayNext((url,req)=>req.method()==='POST'&&url.pathname.endsWith('/sections/0/transcription'));
    try{
      await loadTranscript.click();await lateTranscript.seen;
      await panel.locator('summary').click();
      await page.waitForFunction(()=>document.getElementById('oral-history-review-title').textContent==='');
    }finally{lateTranscript.release();}
    await openInEnglish();
    assert.equal(await review.isHidden(),true);
    assert.equal(await transcript.isHidden(),true);
    assert.equal(await transcript.locator('#oral-history-transcript-text').textContent(),'');
    assert.equal(await page.evaluate(expected=>JSON.stringify({...localStorage,...sessionStorage}).includes(expected),title),false);
    assert.equal(await page.evaluate(expected=>JSON.stringify({...localStorage,...sessionStorage}).includes(expected),transcriptText),false);
    await panel.getByRole('button',{name:'Review finished recordings'}).click();
    const lateTimeline=delayNext((url,req)=>req.method()==='GET'&&url.pathname.endsWith('/timeline'));
    try{
      await panel.getByRole('button',{name:title}).click();await lateTimeline.seen;
      await panel.locator('summary').click();
    }finally{lateTimeline.release();}
    await openInEnglish();
    assert.equal(await review.isHidden(),true);
    assert.equal(await review.locator('#oral-history-review-attribution').textContent(),'');
    await page.reload();await openInEnglish();
    const reopenedReviewStart=browserRequests.length;
    await panel.getByRole('button',{name:'Review finished recordings'}).click();
    await panel.getByRole('button',{name:title}).click();
    await sectionPicker.selectOption('1');
    await review.getByRole('button',{name:'Review text',exact:true}).click();
    await reviewedText.waitFor();
    assert.equal(await reviewedText.inputValue(),reviewedWords);
    assert.equal(browserRequests.slice(reopenedReviewStart).filter(transcriptRead).length,0);
    assert.equal(browserRequests.slice(reopenedReviewStart).filter(reviewedWrite).length,0);
    assert.equal(await page.evaluate(expected=>JSON.stringify({...localStorage,...sessionStorage}).includes(expected),reviewedWords),false);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    checkpoint('Recording review identifies the narrator and subject and shows verified elapsed offsets. Late timelines are discarded after close');
    checkpoint('Finished sections survive reload, load only on click, decode without autoplay, and are cleared when review closes');
    checkpoint('Explicit local transcription shows only the chosen machine draft and clears it on section changes and late responses after close');
    checkpoint('Author separately reviews and saves text for the selected section; reload recovers it without rerunning ASR or rewriting audio');
    await ctx.close();return;
  }
  if(process.env.PH_BROWSER_VIDEO_MOMENTS==='1'){
    const ctx=await context(browser),page=await ctx.newPage();
    await auth(page);await mutate('prepared-video-unavailable');
    await videoMomentJourney(page);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await ctx.close();return;
  }
  if(process.env.PH_BROWSER_CAPTION_DECOUPLE==='1'){
    const ctx=await context(browser),page=await ctx.newPage();
    await auth(page);
    await captionDecoupling(page);
    await ctx.close();return;
  }
  if(process.env.PH_BROWSER_MEDIA_FULLSCREEN==='1'){
    const ctx=await context(browser),page=await ctx.newPage();
    await auth(page);
    const openAsset=async id=>{
      await page.locator(`.asset[data-asset-id="${id}"]`).click();
      await page.locator('#photo-viewer').waitFor({state:'visible'});
    };
    const image=page.locator('#viewer-media .viewer-surface img');
    await openAsset('102');
    await image.evaluate(element=>element.decode());
    await page.locator('#view-fullscreen').click();
    await page.waitForFunction(()=>document.fullscreenElement?.id==='photo-viewer');
    await checkFullscreenPhotoLayout(page);
    assert.equal(await page.locator('#view-full-previous').isDisabled(),true);
    await page.locator('#view-full-next').click();
    await page.waitForFunction(()=>document.getElementById('viewer-title').textContent.includes('101'));
    await image.evaluate(element=>element.decode());
    assert.equal(await page.locator('#view-full-next').isDisabled(),true);
    await checkFullscreenPhotoLayout(page);
    await page.screenshot({path:path.join(artifacts,'viewer-desktop-fullscreen.png')});
    await page.locator('#view-full-previous').click();
    await page.waitForFunction(()=>document.getElementById('viewer-title').textContent.includes('102'));
    await image.evaluate(element=>element.decode());
    await page.locator('#view-full-exit').click();
    await page.waitForFunction(()=>!document.fullscreenElement&&document.activeElement?.id==='view-fullscreen');
    checkpoint('Native photo fullscreen fills the screen, preserves image fit, and keeps bounded navigation and focus');
    await page.setViewportSize({width:390,height:844});
    await checkFullscreenPhotoTouch(page);
    await page.locator('#close-viewer').click();
    checkpoint('Phone viewport fallback fills the display; real touch events pinch the photo and pan without page zoom');
    await mutate('prepared-video-unavailable');
    await page.locator('#refresh').click();
    await openAsset('105');
    await page.locator('#viewer-media').getByRole('button',{name:'Retry video'}).waitFor();
    assert.equal(await page.locator('#view-video-fullscreen').isHidden(),true);
    await page.locator('#close-viewer').click();
    await mutate('prepared-video-ready');
    const playbackPath='/assets/105/playback';
    const detailPath='/assets/detail/105';
    const preparedFrom=browserRequests.length;
    const heldDetail=delayNext(url=>url.pathname===detailPath);
    const readiness=page.waitForResponse(response=>response.request().method()==='HEAD'&&
      new URL(response.url()).pathname===playbackPath,{timeout:2500}).then(response=>response.status(),()=>null);
    try{
      await openAsset('105');await heldDetail.seen;
      assert.equal(await readiness,200,'the protected readiness request should complete while asset detail is held');
      assert.equal(await page.locator('#viewer-media video').count(),0);
      assert(!browserRequests.slice(preparedFrom).some(request=>request.method==='GET'&&request.path.startsWith(playbackPath)));
    }finally{
      heldDetail.release();
    }
    const video=page.locator('#viewer-media video');
    await page.locator('#view-video-fullscreen').click();
    await page.waitForFunction(()=>document.fullscreenElement===document.querySelector('#viewer-media video'));
    await video.evaluate(async player=>{player.muted=true;await player.play();});
    await page.waitForFunction(()=>document.querySelector('#viewer-media video').currentTime>0);
    await page.screenshot({path:path.join(artifacts,'viewer-native-video-fullscreen.png')});
    await page.evaluate(()=>document.exitFullscreen());
    assert.equal(await page.locator('#viewer').evaluate(dialog=>dialog.open),true);
    assert(browserRequests.some(request=>request.method==='HEAD'&&request.path.startsWith('/assets/105/playback?')));
    assert(browserRequests.some(request=>request.method==='GET'&&request.path.startsWith('/assets/105/playback?')));
    assert(!browserRequests.some(request=>request.method==='GET'&&/^\/assets\/(101|102|105)\/(media|original)\b/.test(request.path)));
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    checkpoint('Prepared video readiness overlaps the exact detail read; playback waits for both checks');
    checkpoint('Prepared video plays in native fullscreen; unavailable video offers retry through the protected route');
    await ctx.close();
    return;
  }
  if(process.env.PH_BROWSER_STORY_AUTHOR_DEFAULTS==='1'){
    const ctx=await context(browser),owner=await ctx.newPage();
    await mutate('story-author-chosen-name');await auth(owner,'+12025550100');
    await owner.locator('.asset').filter({hasText:'101'}).click();
    await owner.locator('#story-add').click();
    assert.equal(await owner.locator('#story-byline').inputValue(),'爸爸 & Dad');
    assert.equal(await owner.locator('#story-title').inputValue(),'');
    await owner.locator('#story-text').fill('A shared afternoon in the garden. 合成家庭回忆。');
    await owner.locator('#story-byline').scrollIntoViewIfNeeded();
    await owner.screenshot({path:path.join(artifacts,'automatic-attribution-en.png')});
    checkpoint('New memory uses the current chosen display name without requiring title input');
    await owner.locator('#story-byline').fill('');loseStorySave=true;
    await owner.locator('#story-save').click();
    await owner.waitForFunction(()=>document.getElementById('story-text').disabled&&document.getElementById('story-status').textContent.includes('not confirmed'));
    assert.equal(await owner.locator('#story-byline').inputValue(),'');
    await owner.locator('#story-save').click();await owner.locator('#story-form').waitFor({state:'hidden'});
    assert.equal(authorSaveBodies.length,2);
    assert.equal(authorSaveBodies[0].byline,'');assert.equal(authorSaveBodies[1].byline,'');
    assert.equal(authorSaveBodies[0].mutation_id,authorSaveBodies[1].mutation_id);
    assert.deepEqual(authorSaveBodies[0],authorSaveBodies[1]);
    const saved=await owner.evaluate(async()=>{
      const profile=await (await fetch('/auth/session')).json();
      const result=await (await fetch('/assets/101/stories?library=family-a&page=1')).json();
      return {profile,story:result.items[0]};
    });
    assert.equal(saved.story.byline,'');assert.equal(saved.story.author_id,saved.profile.account_id);
    checkpoint('Manually cleared attribution survives a lost response and exact retry; server binds author');
    await owner.locator('#close-viewer').click();await mutate('story-author-renamed');
    await owner.locator('#refresh').click();await owner.locator('.asset').filter({hasText:'101'}).click();
    await owner.locator('#story-list .story-text').waitFor();
    await owner.locator('#story-list').getByRole('button',{name:'Edit',exact:true}).click();
    assert.equal(await owner.locator('#story-byline').inputValue(),'');
    await owner.locator('#story-byline').fill('奶奶');await owner.locator('#story-save').click();
    await owner.locator('#story-form').waitFor({state:'hidden'});
    await owner.locator('#story-list').getByRole('button',{name:'Edit',exact:true}).click();
    assert.equal(await owner.locator('#story-byline').inputValue(),'奶奶');
    await owner.locator('#story-cancel').click();
    await owner.locator('#story-add').click();assert.equal(await owner.locator('#story-byline').inputValue(),'New display name');
    await owner.locator('#story-cancel').click();await owner.locator('#close-viewer').click();
    checkpoint('Existing empty/custom bylines survive profile rename; new memory uses fresh profile name');
    for(const invalid of [null,42,'   ','x\u0000y','x\u0085y','\ud800','😀'.repeat(65)]){
      authorProfileOverride=invalid;await owner.locator('#refresh').click();
      await owner.locator('.asset').filter({hasText:'101'}).click();await owner.locator('#story-add').click();
      assert.equal(await owner.locator('#story-byline').inputValue(),'');
      await owner.locator('#story-cancel').click();await owner.locator('#close-viewer').click();
    }
    authorProfileOverride=undefined;
    checkpoint('Missing, invalid and oversized names produce no phone/account fallback');
    await owner.locator('#logout').click();await owner.locator('#auth').waitFor({state:'visible'});
    await auth(owner,'+12025550101');await owner.locator('.asset').filter({hasText:'201'}).click();
    await owner.locator('#story-add').click();assert.equal(await owner.locator('#story-byline').inputValue(),'');
    await owner.locator('#story-cancel').click();await owner.locator('#close-viewer').click();
    await owner.locator('#logout').click();await owner.locator('#auth').waitFor({state:'visible'});
    await auth(owner,'+12025550100');await owner.locator('#language').click();
    await owner.setViewportSize({width:390,height:844});
    await owner.evaluate(()=>{document.documentElement.style.fontSize='150%';document.body.style.fontSize='150%';});
    await owner.locator('.asset').filter({hasText:'101'}).click();await owner.locator('#story-add').click();
    assert.equal(await owner.locator('#story-byline').inputValue(),'New display name');
    await owner.locator('#story-byline').scrollIntoViewIfNeeded();
    assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await owner.screenshot({path:path.join(artifacts,'automatic-attribution-zh-phone-150.png')});
    checkpoint('Account switch clears defaults; Chinese narrow large-text editor renders current attribution');
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify({checks,pageErrors:errors,externalRequests:external,browser:browser.version(),evidence:'Synthetic ASGI/browser attribution cohort; no live service'},null,2));
    console.log(`Browser attribution checks: ${checks.length} passed. Artifacts: ${artifacts}`);return;
  }
  const memberContext=await context(browser),page=await memberContext.newPage();
  const shell=await page.goto('https://photohouse.test/ui');
  await page.locator('#auth').waitFor({state:'visible'});
  assert.match(shell.headers()['content-security-policy'],/frame-ancestors 'none'/);
  assert.equal(await page.locator('.asset').count(),0);
  const deferredPanel=/^\/ui\/(?:story-workspace|story-draft-store|memory-community|memory-groups|assistant-private-workspace)\.js(?:\?|$)/;
  assert(!browserRequests.some(row=>deferredPanel.test(row.path)),'sign-in does not download deferred panels');
  await page.screenshot({path:path.join(artifacts,'sign-in-desktop.png'),fullPage:true});
  checkpoint('Public sign-in shell has CSP and no anonymous photos');
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  assert.equal(await page.locator('#language').textContent(),'English');
  assert.match(await page.locator('.paper-stack').textContent(),/我们的日常/);
  assert.match(await page.locator('#phone-help').textContent(),/默认中国区号 \+86/);
  await page.locator('#language').click();
  assert.match(await page.locator('.paper-stack').textContent(),/OUR EVERYDAY/);
  assert.match(await page.locator('#phone-help').textContent(),/China \(\+86\)/);
  await mutate('china-login');
  const galleryStart=browserRequests.length,assistantStartup=delayNext(url=>url.pathname==='/assistant/v1/capabilities');
  try {
    await auth(page,'10000000000');
    await page.locator('#memory-home').waitFor({state:'visible'});
    const startup=browserRequests.slice(galleryStart);
    assert.equal(startup.find(row=>row.bundled===true)?.sessionView,'navigation');
    assert.equal(startup.filter(row=>row.path==='/library-catalogue').length,0,
      'a bundled sign-in needs no separate navigation catalogue');
    const galleryRequest=startup.findIndex(row=>/^\/(?:photo-stacks\/gallery|assets)\?/.test(row.path));
    assert(galleryRequest>=0);
    assert(startup.findIndex(row=>deferredPanel.test(row.path))>galleryRequest);
    assert(!startup.some(row=>/^\/(?:ui\/(?:memory-groups|assistant-private-workspace)\.js|assistant\/v1\/capabilities)/.test(row.path)));
    await page.locator('#assistant-panel > summary').click();
    await assistantStartup.seen;
    assert(await page.locator('#grid .asset button').first().isEnabled());
  } finally {assistantStartup.release();}
  await page.locator('#assistant-panel > summary').click();
  checkpoint('Gallery is ready while Assistant waits, and story code starts after the gallery');
  assert.equal(await page.locator('#account-label').textContent(),'+8610000000000');
  await page.waitForFunction(()=>!document.getElementById('auth-submit').disabled);
  const logoutResponse=page.waitForResponse(response=>response.url().endsWith('/auth/logout'));await page.locator('#logout').click();await logoutResponse;await page.locator('#auth').waitFor({state:'visible'});
  await page.locator('#language').click();
  assert.match(await page.locator('#phone-help').textContent(),/默认中国区号 \+86/);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:path.join(artifacts,'sign-in-default86-mobile-zh.png'),fullPage:true});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#language').click();await mutate('international-login');
  checkpoint('Bare phone defaults to +86; international login and bilingual help remain available');
  failGalleryThumbnailIds.add('101');const photoThumbRequestsBefore=browserRequests.length,photoThumbResponsesBefore=browserResponses.length;
  await auth(page,MEMBER,undefined,{legacySession:true});
  const legacyStartup=browserRequests.slice(photoThumbRequestsBefore);
  assert.equal(legacyStartup.find(row=>row.bundled===false)?.sessionView,'navigation');
  assert.deepEqual(legacyStartup.filter(row=>row.path==='/library-catalogue').map(row=>row.catalogueView),
    ['navigation'],'a server without the session extension requires exactly one navigation-only read');
  assert.equal(await page.locator('.asset').count(),2);
  const photoFallback=page.locator('.asset[data-asset-id="101"]'),photoThumbImage=photoFallback.locator('img');
  const photoFallbackMessage=photoFallback.locator('.asset-preview-fallback');
  await photoFallbackMessage.waitFor({state:'visible'});
  assert.equal(await photoThumbImage.isVisible(),false,'failed photo thumbnail hides the broken image');
  assert.equal(await photoFallbackMessage.textContent(),'Preview unavailable');
  assert.equal(await photoFallback.locator('.asset-label').textContent(),'Photo 101 · 2026-01-01','preview fallback preserves the photo label');
  const photoOpen=photoFallback.getByRole('button',{name:'Photo 101 · 2026-01-01',exact:true});
  assert.equal(await photoOpen.getAttribute('aria-describedby'),await photoFallbackMessage.getAttribute('id'),'photo button describes the visible fallback');
  await page.evaluate(()=>{const image=document.querySelector('.asset[data-asset-id="101"] img');window.__galleryPreviewEvents={initial:{src:image.getAttribute('src'),complete:image.complete,naturalWidth:image.naturalWidth},reassignments:[]};new MutationObserver(records=>{for(const record of records)if(record.type==='attributes')window.__galleryPreviewEvents.reassignments.push(image.getAttribute('src'));}).observe(image,{attributes:true,attributeFilter:['src']});});
  await pause(150);const photoPreviewEvents=await page.evaluate(()=>window.__galleryPreviewEvents);assert(photoPreviewEvents.initial.src.endsWith('/assets/101/thumbnail?library=family-a')&&photoPreviewEvents.initial.complete&&photoPreviewEvents.initial.naturalWidth===0,'current card image records the synthetic failure');assert.equal(photoPreviewEvents.reassignments.length,0,'failed thumbnail source is not reassigned by the product; browser-native retries do not count as app retries');
  const photoFailureResponses=browserResponses.slice(photoThumbResponsesBefore).filter(item=>item.method==='GET'&&item.path.startsWith('/assets/101/thumbnail'));assert(photoFailureResponses.length>=1,'synthetic thumbnail request reached Edge');assert(photoFailureResponses.every(item=>item.status===503),'persistent fixture rejects any stale or current thumbnail request');
  await page.waitForFunction(()=>!document.getElementById('auth-submit').disabled);
  const photoOpenStart=browserRequests.length;await photoOpen.focus();assert(await photoOpen.evaluate(node=>node===document.activeElement),'photo button receives desktop keyboard focus');await photoOpen.press('Enter');
  await page.locator('#viewer').waitFor({state:'visible'});assert((await page.locator('#viewer-title').textContent()).includes('101'),'fallback card remains keyboard-openable');
  assert(await page.locator('#viewer-story-pick').isHidden(),'the standard gallery viewer has no story-selection action');
  assert.equal(browserRequests.slice(photoOpenStart).some(item=>item.path==='/assets/101/original?library=family-a'),false,'opening a failed preview does not fetch the original');
  await page.locator('#close-viewer').click();
  await page.screenshot({path:path.join(artifacts,'gallery-preview-fallback-desktop.png'),fullPage:true});
  const oldChineseGalleryCard=await photoFallback.elementHandle();failGalleryThumbnailIds.add('101');await page.locator('#language').click();
  await page.waitForFunction(node=>!node.isConnected,oldChineseGalleryCard);
  await page.locator('.asset[data-asset-id="101"] .asset-preview-fallback').waitFor({state:'visible'});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  assert.equal(await page.locator('.asset[data-asset-id="101"] .asset-preview-fallback').textContent(),'预览暂不可用');
  assert.equal(await photoFallback.locator('.asset-open').getAttribute('aria-describedby'),await photoFallbackMessage.getAttribute('id'),'the rerendered Chinese fallback stays associated');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Chinese large-text gallery fits a narrow viewport');
  const fallbackFontSize=await page.locator('.asset[data-asset-id="101"] .asset-preview-fallback').evaluate(node=>({size:parseFloat(getComputedStyle(node).fontSize),root:parseFloat(getComputedStyle(document.documentElement).fontSize)}));assert(fallbackFontSize.size>=fallbackFontSize.root,'fallback text follows root text size: '+JSON.stringify(fallbackFontSize));
  const mobileFallbackHeight=await page.locator('.asset[data-asset-id="101"] .asset-preview-fallback').evaluate(node=>node.getBoundingClientRect().height);
  const mobileThumbnail=page.locator('.asset[data-asset-id="102"] img');await mobileThumbnail.evaluate(node=>{node.loading='eager';});await page.waitForFunction(()=>{const image=document.querySelector('.asset[data-asset-id="102"] img');return image&&image.complete&&image.naturalWidth>0;});
  const mobileThumbnailHeight=await mobileThumbnail.evaluate(node=>node.getBoundingClientRect().height);assert.equal(mobileFallbackHeight,mobileThumbnailHeight,'mobile fallback matches neighboring thumbnail height');
  await page.screenshot({path:path.join(artifacts,'gallery-preview-fallback-zh-390px-text150.png'),fullPage:true});
  failGalleryThumbnailIds.delete('101');
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});await page.setViewportSize({width:1200,height:900});
  const staleGalleryImage=await page.locator('.asset[data-asset-id="102"] img').elementHandle();
  await page.locator('#refresh').click();await page.waitForFunction(image=>!image.isConnected,staleGalleryImage);await page.locator('.asset[data-asset-id="102"]').waitFor();
  await staleGalleryImage.evaluate(image=>image.dispatchEvent(new Event('error')));
  assert.equal(await staleGalleryImage.evaluate(image=>image.parentElement.querySelector('.asset-preview-fallback').hidden),true,'detached old-gallery image errors cannot mutate stale cards');
  assert.equal(await page.locator('.asset[data-asset-id="102"] .asset-preview-fallback').isVisible(),false,'stale error leaves the replacement gallery intact');
  const photoFailureEvidence={responses:browserResponses.slice(photoThumbResponsesBefore).filter(item=>item.path.startsWith('/assets/101/thumbnail')).map(({status,method,path,contentType})=>({status,method,path,contentType})),events:await page.evaluate(()=>window.__galleryPreviewEvents)};fs.writeFileSync(path.join(artifacts,'gallery-preview-failure-events.json'),JSON.stringify(photoFailureEvidence,null,2));
  checkpoint('Failed gallery photo thumbnail shows a localized visible fallback, keeps keyboard access, and never loads originals');
  failNextMoveRefreshPath='/auth/session';
  await page.reload();
  await page.locator('#auth').waitFor({state:'visible'});
  assert.match(await page.locator('#status').textContent(),/暂时不可用/);
  await page.locator('#language').click();
  const loginPostsBeforeRecovery=browserRequests.filter(item=>item.method==='POST'&&item.path==='/auth/login').length;
  await page.locator('#phone').fill(MEMBER);await page.locator('#password').fill(PASSWORD);
  await page.locator('#auth-submit').click();
  await page.locator('.asset').first().waitFor();
  assert.equal(await page.locator('#library').isVisible(),true);
  assert.equal(browserRequests.filter(item=>item.method==='POST'&&item.path==='/auth/login').length,loginPostsBeforeRecovery);
  assert.equal(await page.locator('#password').inputValue(),'');
  checkpoint('Transient session failure recovers an existing cookie without retrying password login');
  assert(await page.evaluate(()=>Boolean(document.querySelector('#grid').compareDocumentPosition(document.querySelector('#albums-panel'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  assert(await page.evaluate(()=>Boolean(document.querySelector('#grid').compareDocumentPosition(document.querySelector('#directory-panel'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  await page.locator('.toolbar a[href="#library-tools"]').click();
  assert.equal(await page.evaluate(()=>location.hash),'#library-tools');
  assert.equal(await page.locator('#owner-panel').isVisible(),false);
  assert.equal(await page.locator('#people-panel').isVisible(),false);
  assert.equal(await page.evaluate(()=>document.cookie),'');
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  const cookies=await memberContext.cookies();assert.equal(cookies.length,1);assert(cookies[0].httpOnly&&cookies[0].secure&&cookies[0].sameSite==='Strict');
  await page.locator('.asset img').first().evaluate(img=>img.decode());
  await page.screenshot({path:path.join(artifacts,'gallery-desktop.png'),fullPage:true});
  checkpoint('Phone/password login uses HttpOnly cookie and the gallery precedes library tools');
  let legacyProbeStatus=null;
  await memberContext.route('https://sibling.photohouse.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><img id="probe" src="https://photohouse.test/assets/101/thumbnail?library=family-a">'}));
  const legacyMediaRoute=async route=>{
    const headers=await route.request().allHeaders();delete headers['sec-fetch-site'];delete headers.origin;
    const response=await rpc({method:'GET',path:'/assets/101/thumbnail?library=family-a',headers});
    legacyProbeStatus=response.status;
    const output={...response.headers};delete output['content-length'];
    await route.fulfill({status:response.status,headers:output,body:Buffer.from(response.body,'base64')});
  };
  await memberContext.route('https://photohouse.test/assets/101/thumbnail?library=family-a',legacyMediaRoute);
  const sibling=await memberContext.newPage();await sibling.goto('https://sibling.photohouse.test/');
  await sibling.waitForFunction(()=>document.getElementById('probe').complete);
  assert.equal(legacyProbeStatus,403);
  assert.equal(await sibling.locator('#probe').evaluate(img=>img.naturalWidth),0);
  await sibling.close();await memberContext.unroute('https://photohouse.test/assets/101/thumbnail?library=family-a',legacyMediaRoute);
  checkpoint('Server denies sibling cookie embedding when same-origin signals are absent');
  await mutate('caption-html');
  const importedNotesStart=browserRequests.length;
  await page.locator('.asset').filter({hasText:'101'}).click();
  const memberDescriptions=page.locator('#viewer-descriptions');
  await memberDescriptions.locator('summary').waitFor();
  assert.equal(await memberDescriptions.getAttribute('open'),null);
  assert.equal(browserRequests.slice(importedNotesStart).some(item=>item.path.startsWith('/assets/101/captions?')),false);
  await memberDescriptions.locator('summary').click();
  await page.locator('#captions p').waitFor();
  assert.equal(browserRequests.slice(importedNotesStart).some(item=>item.path==='/assets/detail/101?library=family-a&upload_notes=1'),true);
  assert.equal(browserRequests.slice(importedNotesStart).some(item=>item.path.startsWith('/upload-annotations?')),false);
  assert.match(await page.locator('#captions').textContent(),/<img src=x/);
  assert.equal(await page.locator('#captions img').count(),0);assert.equal(await page.evaluate(()=>window.syntheticXSS),undefined);
  assert.equal(await page.locator('#captions form').count(),0,'existing captions leave the one-time form unavailable');
  assert.equal(await page.locator('#original').isVisible(),false);
  assert.equal(await page.locator('#face-panel').isVisible(),false);
  await page.locator('#close-viewer').click();
  checkpoint('Captions render as text and viewer cannot download originals');
  await captionDecoupling(page,{staleCaptionText:'<img src=x'});
  await page.setViewportSize({width:390,height:844});await page.locator('#language').click();
  await page.locator('.asset').first().waitFor();assert.equal(await page.locator('#logout').textContent(),'退出登录');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(artifacts,'gallery-mobile-zh.png'),fullPage:true});
  await page.locator('#language').click();await page.setViewportSize({width:1200,height:900});
  checkpoint('English/Chinese gallery fits a narrow mobile viewport');
  const ownerContext=await context(browser),owner=await ownerContext.newPage();
  await auth(owner,'+12025550100');
  await owner.locator('#people-panel > summary').click();
  await owner.locator('.person-card').first().waitFor();
  assert.equal(await owner.locator('.person-card').count(),25);
  await owner.locator('#people-next').click();
  await owner.waitForFunction(()=>document.getElementById('people-page-label').textContent.includes('2 of 2'));
  assert.equal(await owner.locator('.person-card').count(),4);
  await owner.locator('#people-previous').click();await owner.locator('[data-person-id="1"]').waitFor();
  const alice=owner.locator('[data-person-id="1"]');
  await alice.getByRole('button',{name:'Review faces',exact:true}).click();
  await alice.locator('img').evaluate(img=>{img.loading='eager';});await alice.locator('img').evaluate(img=>img.decode());
  await alice.locator('.face-review').click();await owner.locator('#viewer').waitFor({state:'visible'});
  await owner.locator('#close-viewer').click();
  await alice.locator('input').fill('家人 Alice');await alice.getByRole('button',{name:'Save name',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('people-status').textContent==='Name saved.');
  await owner.locator('#people-query').fill('家人');await owner.locator('#people-search button').click();
  await owner.waitForFunction(()=>document.querySelectorAll('.person-card').length===1);
  assert.equal(await owner.locator('.person-card h3').textContent(),'家人 Alice');
  checkpoint('Owner searches paginated names, opens scoped faces and saves an audited name');
  await mutate('person-name-html');
  await owner.locator('.person-card input').fill('Stale edit');await owner.locator('.person-card form button').click();
  await owner.waitForFunction(()=>document.getElementById('people-status').textContent.includes('This person changed'));
  await owner.locator('#people-query').fill('');await owner.locator('#people-search button').click();
  await owner.locator('[data-person-id="1"]').waitFor();
  assert.equal(await owner.locator('[data-person-id="1"] h3 img').count(),0);
  assert.equal(await owner.evaluate(()=>window.syntheticXSS),undefined);
  await owner.locator('#people-query').fill('Shared');await owner.locator('#people-search button').click();
  await owner.waitForFunction(()=>document.querySelectorAll('.person-card').length===1);
  assert.equal(await owner.locator('.person-card input').count(),0);
  checkpoint('Stale rename conflicts safely, names render as text, shared-person rename is unavailable');
  await owner.locator('#people-query').fill('Person');await owner.locator('#people-search button').click();
  await owner.waitForFunction(()=>document.querySelectorAll('.person-card').length===25);
  await owner.locator('#people-query').fill('Person 10');await owner.locator('#people-search button').click();
  await owner.waitForFunction(()=>document.querySelectorAll('.person-card').length===1);
  await owner.locator('.person-card').getByRole('button',{name:'Review faces',exact:true}).click();
  await owner.locator('.person-card img').evaluate(img=>{img.loading='eager';});await owner.locator('.person-card img').evaluate(img=>img.decode());
  await owner.locator('#people-panel').screenshot({path:path.join(artifacts,'people-owner-desktop.png')});
  await owner.setViewportSize({width:390,height:844});await owner.locator('#language').click();
  await owner.locator('.person-card').first().waitFor();
  assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await owner.locator('#people-panel').screenshot({path:path.join(artifacts,'people-owner-mobile-zh.png')});
  await owner.locator('#language').click();await owner.setViewportSize({width:1200,height:900});
  await owner.locator('.person-card').first().waitFor();
  checkpoint('Owner people management renders in English and Chinese on desktop and narrow screens');
  const oldPeople=delayNext(url=>url.pathname==='/admin/people'&&url.searchParams.get('q')==='Person');
  await owner.locator('#people-query').fill('Person');await owner.locator('#people-search button').click();await oldPeople.seen;
  await owner.locator('#people-query').fill('Shared');await owner.locator('#people-search button').click();
  await owner.waitForFunction(()=>document.querySelector('.person-card h3')?.textContent==='Shared person');
  oldPeople.release();await pause(150);
  assert.equal(await owner.locator('.person-card').count(),1);
  assert.equal(await owner.locator('.person-card h3').textContent(),'Shared person');
  const logoutPeople=delayNext(url=>url.pathname==='/admin/people');
  await owner.locator('#people-search button').click();await logoutPeople.seen;
  await owner.locator('#logout').click();await owner.locator('#auth').waitFor({state:'visible'});
  logoutPeople.release();await pause(150);
  assert.equal(await owner.locator('.person-card').count(),0);
  assert.equal(await owner.locator('#people-panel').isVisible(),false);
  await auth(owner,'+12025550100');
  await owner.locator('#people-panel > summary').click();
  await owner.locator('.person-card').first().waitFor();
  checkpoint('Delayed people search cannot replace newer results or reappear after logout');
  await owner.locator('#people-panel > summary').click();
  await owner.locator('.asset').filter({hasText:'102'}).click();

  const photoViewer=owner.locator('#photo-viewer'),photoStage=owner.locator('#viewer-media'),photoImage=photoStage.locator('.viewer-surface img');
  await photoViewer.waitFor({state:'visible'});await photoImage.evaluate(img=>img.decode());
  assert.deepEqual(await photoImage.evaluate(img=>[img.naturalWidth,img.naturalHeight]),[400,300]);
  assert.match(await owner.locator('#view-quality').textContent(),/Thumbnail preview/);
  assert(await owner.evaluate(()=>{const s=document.getElementById('viewer-media');return s.scrollWidth===s.clientWidth&&s.scrollHeight===s.clientHeight;}));
  await owner.screenshot({path:path.join(artifacts,'viewer-desktop-fit.png')});

  await owner.locator('#view-actual').click();
  assert.equal(await owner.locator('#view-scale').textContent(),'100%');
  assert.deepEqual(await photoImage.evaluate(img=>[Math.round(img.getBoundingClientRect().width),Math.round(img.getBoundingClientRect().height)]),[400,300]);
  assert.equal(await owner.locator('#view-actual').getAttribute('aria-pressed'),'true');
  await owner.locator('#view-width').click();
  const widthFit=await owner.evaluate(()=>{const s=document.getElementById('viewer-media'),img=s.querySelector('img');return {scale:parseFloat(document.getElementById('view-scale').textContent)/100,stage:[s.clientWidth,s.clientHeight],image:[img.getBoundingClientRect().width,img.getBoundingClientRect().height]};});
  assert(Math.abs(widthFit.image[0]/widthFit.image[1]-4/3)<0.02);assert(Math.abs(widthFit.image[0]-widthFit.stage[0])<=1);
  await owner.locator('#view-height').click();
  const heightFit=await owner.evaluate(()=>{const s=document.getElementById('viewer-media'),img=s.querySelector('img');return {scale:parseFloat(document.getElementById('view-scale').textContent)/100,stage:[s.clientWidth,s.clientHeight],image:[img.getBoundingClientRect().width,img.getBoundingClientRect().height]};});
  assert(Math.abs(heightFit.image[0]/heightFit.image[1]-4/3)<0.02);assert(Math.abs(heightFit.image[1]-heightFit.stage[1])<=1);
  await owner.locator('#view-in').click({clickCount:8});
  assert(await owner.evaluate(()=>{const s=document.getElementById('viewer-media');return s.scrollWidth>s.clientWidth&&s.scrollHeight>s.clientHeight;}));
  await owner.screenshot({path:path.join(artifacts,'viewer-desktop-zoom-pan.png')});
  const beforeDrag=await photoStage.evaluate(s=>[s.scrollLeft,s.scrollTop]);const box=await photoStage.boundingBox();
  await owner.mouse.move(box.x+box.width/2,box.y+box.height/2);await owner.mouse.down();await owner.mouse.move(box.x+box.width/2-120,box.y+box.height/2-90);await owner.mouse.up();
  const afterDrag=await photoStage.evaluate(s=>[s.scrollLeft,s.scrollTop]);assert(afterDrag[0]!==beforeDrag[0]||afterDrag[1]!==beforeDrag[1]);
  await photoStage.evaluate(s=>{s.scrollLeft=(s.scrollWidth-s.clientWidth)/2;s.scrollTop=(s.scrollHeight-s.clientHeight)/2;});
  const anchor={x:box.width*.7,y:box.height*.65};const beforeAnchor=await photoStage.evaluate((s,p)=>{const i=s.querySelector('img'),r=s.getBoundingClientRect(),ir=i.getBoundingClientRect(),scale=ir.width/i.naturalWidth;return [(p.x-(ir.left-r.left))/scale,(p.y-(ir.top-r.top))/scale];},anchor);
  const beforeWheel=await owner.locator('#view-scale').textContent();await owner.mouse.move(box.x+anchor.x,box.y+anchor.y);await owner.mouse.wheel(0,-100);
  await owner.waitForFunction(before=>document.getElementById('view-scale').textContent!==before,beforeWheel);
  const afterWheel=await owner.locator('#view-scale').textContent();assert(Number.parseInt(afterWheel)>Number.parseInt(beforeWheel));assert(Number.parseInt(afterWheel)<=1600);
  const afterAnchor=await photoStage.evaluate((s,p)=>{const i=s.querySelector('img'),r=s.getBoundingClientRect(),ir=i.getBoundingClientRect(),scale=ir.width/i.naturalWidth;return [(p.x-(ir.left-r.left))/scale,(p.y-(ir.top-r.top))/scale];},anchor);assert(Math.abs(afterAnchor[0]-beforeAnchor[0])<1&&Math.abs(afterAnchor[1]-beforeAnchor[1])<1);
  await photoStage.dispatchEvent('wheel',{deltaY:100000,clientX:box.x+box.width/2,clientY:box.y+box.height/2});assert(Number.parseInt(await owner.locator('#view-scale').textContent())>=1);
  await owner.locator('#view-in').click({clickCount:30});assert.equal(await owner.locator('#view-in').isDisabled(),true);
  await photoStage.evaluate(s=>{const r=s.getBoundingClientRect();for(let i=0;i<20;i++)s.dispatchEvent(new WheelEvent('wheel',{deltaY:1000,clientX:r.left+r.width/2,clientY:r.top+r.height/2,cancelable:true}));});
  assert.equal(await owner.locator('#view-scale').textContent(),'1%');assert.equal(await owner.locator('#view-out').isDisabled(),true);
  await photoStage.focus();await photoStage.press('0');assert.equal(await owner.locator('#view-fit').getAttribute('aria-pressed'),'true');
  await owner.locator('#view-fullscreen').click();
  await owner.waitForFunction(()=>document.fullscreenElement?.id==='photo-viewer');
  await checkFullscreenPhotoLayout(owner);
  await owner.screenshot({path:path.join(artifacts,'viewer-desktop-fullscreen.png')});
  await owner.locator('#view-full-exit').click();
  await owner.waitForFunction(()=>!document.fullscreenElement&&!document.getElementById('viewer').hasAttribute('data-view-presentation'));
  await owner.waitForFunction(()=>document.getElementById('view-fullscreen')===document.activeElement);
  await owner.locator('#close-viewer').click();await owner.locator('.asset').filter({hasText:'102'}).click();await owner.locator('#photo-viewer').waitFor({state:'visible'});await photoStage.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await owner.locator('#view-fit').getAttribute('aria-pressed'),'true');assert.equal(await owner.locator('#view-scale').textContent(),`${await owner.evaluate(()=>{const s=document.getElementById('viewer-media'),i=s.querySelector('img');return Math.round(Math.min(s.clientWidth/i.naturalWidth,s.clientHeight/i.naturalHeight)*100);})}%`);
  await owner.locator('#close-viewer').click();await owner.setViewportSize({width:390,height:844});await owner.locator('#language').click();await owner.locator('.asset').filter({hasText:'102'}).click();await owner.locator('#photo-viewer').waitFor({state:'visible'});await photoStage.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert(await owner.locator('#viewer').evaluate(d=>d.scrollWidth<=d.clientWidth));
  await owner.screenshot({path:path.join(artifacts,'viewer-mobile-zh.png')});
  await checkFullscreenPhotoTouch(owner);
  assert.equal(await owner.locator('#view-full-exit').getAttribute('aria-label'),'退出全屏');
  await owner.locator('#close-viewer').click();await owner.locator('#language').click();await owner.setViewportSize({width:1200,height:900});await owner.locator('.asset').filter({hasText:'102'}).click();await owner.locator('#face-panel summary').click();
  checkpoint('Viewer fit modes preserve aspect ratio, native actual pixels, bounded zoom/pan, fullscreen, reset and narrow Chinese layout');

  const face=owner.locator('[data-face-id="200"]');await face.waitFor();
  await face.locator('img').evaluate(img=>{img.loading='eager';});await face.locator('img').evaluate(img=>img.decode());
  assert.equal(await face.locator('h4').textContent(),'Unassigned');
  await face.getByRole('button',{name:'Choose a person',exact:true}).click();
  await owner.locator('.person-choice').first().waitFor();
  assert.equal(await owner.locator('.person-choice').count(),25);
  await owner.locator('.face-picker').getByRole('button',{name:'Next',exact:true}).click();
  const sharedChoice=owner.getByRole('button',{name:'Shared person · 2',exact:true});
  const assignmentPostsBeforeRestricted=assignmentPosts;
  assert.equal(await sharedChoice.isDisabled(),true);
  assert.match(await sharedChoice.locator('xpath=..').locator('p').textContent(),/ownership needs review/i);
  await sharedChoice.click({force:true});await pause(100);assert.equal(assignmentPosts,assignmentPostsBeforeRestricted);
  await owner.getByRole('button',{name:'Person 36 · 36',exact:true}).click();
  assert.equal(await face.locator('h4').textContent(),'Unassigned');
  await owner.locator('.assignment-review img').evaluate(img=>img.decode());
  assert(await owner.locator('.assignment-review').evaluate(node=>{const r=node.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
  await owner.screenshot({path:path.join(artifacts,'face-assignment-confirm-desktop.png')});
  await owner.getByRole('button',{name:'Confirm assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('face-status').textContent.startsWith('Assignment saved'));
  assert.equal(await face.locator('h4').textContent(),'Person 36');
  checkpoint('Owner reviews a face, pages through saved people and explicitly confirms assignment');
  async function chooseTen(){
    await face.getByRole('button',{name:'Choose a person',exact:true}).click();
    await owner.locator('.face-picker input').fill('Person 10');await owner.locator('.face-picker form button').click();
    await owner.getByRole('button',{name:'Person 10 · 10',exact:true}).click();
  }
  await chooseTen();await mutate('face-assignment-changed');
  await owner.getByRole('button',{name:'Confirm assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('.face-picker')?.textContent.includes('The face or person changed'));
  await owner.locator('#face-refresh').click();await face.waitFor();
  assert.equal(await face.locator('h4').textContent(),'Person 36');
  await chooseTen();loseFaceSave=true;
  await owner.getByRole('button',{name:'Confirm assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('.face-picker')?.textContent.includes('Save not confirmed'));
  assert.equal(await owner.getByRole('button',{name:'Confirm assignment',exact:true}).count(),0);
  await owner.locator('#face-refresh').click();await face.waitFor();
  assert.equal(await face.locator('h4').textContent(),'Person 10');
  checkpoint('Stale face correction is refused; lost save response requires fresh assignment readback');
  const delayedFaces=delayNext(url=>url.pathname==='/admin/assets/102/faces');
  await owner.locator('#face-refresh').click();await delayedFaces.seen;
  await owner.locator('#close-viewer').click();await owner.locator('.asset').filter({hasText:'101'}).click();
  await owner.locator('#face-panel summary').click();await owner.locator('.face-label-card').first().waitFor();
  delayedFaces.release();await pause(150);
  assert.equal(await owner.locator('[data-face-id="200"]').count(),0);
  assert.equal(await owner.locator('.face-label-card').count(),25);
  await owner.locator('#face-next').click();await owner.locator('[data-face-id="36"]').waitFor();
  assert.equal(await owner.locator('.face-label-card').count(),4);
  await owner.locator('#close-viewer').click();
  await owner.setViewportSize({width:390,height:844});await owner.locator('#language').click();
  await owner.locator('.asset').filter({hasText:'102'}).click();await owner.locator('#face-panel summary').click();await face.waitFor();
  await face.getByRole('button',{name:'选择人物',exact:true}).click();
  await owner.locator('.face-picker input').fill('Person 36');await owner.locator('.face-picker form button').click();
  await owner.getByRole('button',{name:'Person 36 · 36',exact:true}).click();
  await owner.locator('.assignment-review img').evaluate(img=>img.decode());
  await owner.screenshot({path:path.join(artifacts,'face-assignment-confirm-mobile-zh.png')});
  assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert(await owner.locator('#viewer').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth));
  await owner.locator('#close-viewer').click();await owner.locator('#language').click();await owner.setViewportSize({width:1200,height:900});
  await owner.locator('.asset').first().waitFor();
  checkpoint('Face pages discard closed-viewer responses; Chinese narrow-screen confirmation renders');
  await owner.locator('.asset').filter({hasText:'102'}).click();await owner.locator('#face-panel summary').click();await face.waitFor();
  await face.getByRole('button',{name:'Create a new person',exact:true}).click();
  await owner.locator('.new-person-form input').fill('家人新名字');owner.once('dialog',dialog=>dialog.accept());
  await owner.getByRole('button',{name:'Create and assign',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('[data-face-id="200"] h4')?.textContent==='家人新名字');
  owner.once('dialog',dialog=>dialog.accept());loseFaceSave=true;await face.getByRole('button',{name:'Remove this assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('[data-face-id="200"] .face-action-status')?.textContent.includes('Save not confirmed'));
  assert.equal(await face.getByRole('button',{name:'Remove this assignment',exact:true}).isDisabled(),false);
  await owner.locator('#face-refresh').click();await face.waitFor();
  await owner.waitForFunction(()=>document.querySelector('[data-face-id="200"] h4')?.textContent==='Unassigned');
  await face.getByRole('button',{name:'Choose a person',exact:true}).click();
  await owner.locator('.face-picker input').fill('家人新名字');await owner.locator('.face-picker form button').click();
  await owner.locator('.person-choice').filter({hasText:'家人新名字'}).click();
  await owner.getByRole('button',{name:'Confirm assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('[data-face-id="200"] h4')?.textContent==='家人新名字');
  await owner.locator('#close-viewer').click();
  checkpoint('New named person remains selectable after removing their last face assignment');
  await owner.locator('#albums-panel > summary').click();await owner.locator('#album-create').click();
  await owner.locator('#album-title').fill('Our seaside trip');await owner.locator('#album-title_zh').fill('全家的海边旅行');
  await owner.locator('#album-description').fill('A weekend together. 一起看海。');await owner.locator('#album-theme').selectOption('trip');
  await owner.locator('#album-choices [data-asset-id="101"]').click();await owner.locator('#album-choices [data-asset-id="102"]').click();
  await owner.locator('#album-selected [data-asset-id="102"]').getByRole('button',{name:'Move earlier',exact:true}).click();
  await owner.locator('#album-selected [data-asset-id="102"]').getByRole('button',{name:'Use as cover',exact:true}).click();
  assert.deepEqual(await owner.locator('#album-selected .album-selection').evaluateAll(rows=>rows.map(row=>row.dataset.assetId)),['102','101']);
  await owner.locator('#album-save').scrollIntoViewIfNeeded();await owner.screenshot({path:path.join(artifacts,'album-editor-desktop.png')});
  loseAlbumSave=true;await owner.locator('#album-save').click();
  await owner.waitForFunction(()=>document.getElementById('album-editor-status').textContent.includes('Save not confirmed'));
  assert.equal(await owner.locator('#album-title').isDisabled(),true);
  await owner.locator('#album-save').click();await owner.locator('#album-editor').waitFor({state:'hidden'});
  await owner.locator('.album-card').waitFor();assert.equal(await owner.locator('.album-card').count(),1);
  await page.locator('#albums-panel > summary').click();await page.locator('.album-card').waitFor();
  assert.equal(await page.locator('#album-create').isVisible(),false);assert.equal(await page.getByRole('button',{name:'Edit album',exact:true}).count(),0);
  await page.locator('.album-strip button').first().click();await page.locator('#viewer').waitFor({state:'visible'});await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#view-position').textContent(),'This album · 1 / 2');
  assert.equal(await page.locator('#view-previous').isDisabled(),true);await page.locator('#view-next').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.match(await page.locator('#viewer-title').textContent(),/101/);assert.equal(await page.locator('#view-next').isDisabled(),true);await page.locator('#close-viewer').click();
  checkpoint('Owner builds a bilingual themed album with ordered photos and cover; creation retry is not duplicated; members can view');
  owner.once('dialog',dialog=>dialog.accept());
  await owner.locator('.album-card').getByRole('button',{name:'Put away',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelectorAll('#album-list .album-card').length===0);
  await owner.locator('#album-archived-panel > summary').click();
  await owner.locator('.album-archived-card').waitFor();
  assert.equal(await owner.locator('.album-archived-card h3').textContent(),'Our seaside trip');
  await owner.locator('#album-archived-panel').screenshot({path:path.join(artifacts,'archived-album.png')});
  await owner.locator('.album-archived-card').getByRole('button',{name:'Bring back',exact:true}).click();
  await owner.locator('.album-card').waitFor();
  assert.equal(await owner.locator('.album-card h3').textContent(),'Our seaside trip');
  checkpoint('Owner can put an album away and bring it back without losing its photos');
  await owner.getByRole('button',{name:'Edit album',exact:true}).click();await owner.locator('#album-title').fill('Unsaved private draft');
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  assert.equal(await owner.locator('#album-editor').isVisible(),false);assert.equal(await owner.locator('#album-title').count(),0);
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await owner.locator('#album-title').waitFor();assert.equal(await owner.locator('#album-title').inputValue(),'Unsaved private draft');
  owner.once('dialog',dialog=>dialog.accept());await owner.locator('#album-editor').getByRole('button',{name:'Cancel',exact:true}).click();
  checkpoint('Album draft clears from background DOM and returns only after same-owner revalidation');
  await owner.getByRole('button',{name:'Edit album',exact:true}).click();await owner.locator('#album-description').fill('Stale draft');
  await mutate('album-title-changed');await owner.locator('#album-save').click();
  await owner.waitForFunction(()=>document.getElementById('album-editor-status').textContent.includes('Album changed'));
  assert.equal(await owner.locator('#album-save').isDisabled(),true);
  owner.once('dialog',dialog=>dialog.accept());await owner.locator('#album-editor').getByRole('button',{name:'Cancel',exact:true}).click();
  await owner.locator('#albums-panel > summary').click();await owner.locator('#albums-panel > summary').click();
  await owner.waitForFunction(()=>document.querySelector('.album-card h3')?.textContent==='Changed elsewhere');
  await owner.getByRole('button',{name:'Edit album',exact:true}).click();
  await owner.locator('#album-selected').getByRole('button',{name:'Remove',exact:true}).first().click();
  await owner.locator('#album-selected').getByRole('button',{name:'Remove',exact:true}).first().click();
  await owner.locator('#album-save').click();await owner.locator('#album-editor').waitFor({state:'hidden'});
  // Closing the editor precedes the asynchronous album-list readback.
  await owner.locator('.album-card').waitFor();
  assert.equal(await owner.locator('.album-card').count(),1);assert.equal(await owner.locator('.album-card img').count(),0);
  await owner.setViewportSize({width:390,height:844});await owner.locator('#language').click();await owner.locator('.album-card').waitFor();
  await owner.getByRole('button',{name:'编辑相册',exact:true}).click();await owner.locator('#album-title').scrollIntoViewIfNeeded();
  await owner.screenshot({path:path.join(artifacts,'album-editor-mobile-zh.png')});
  assert(await owner.locator('#album-editor').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth));
  await owner.locator('#album-editor').getByRole('button',{name:'取消',exact:true}).click();
  await owner.locator('#language').click();await owner.setViewportSize({width:1200,height:900});await owner.locator('.asset').first().waitFor();
  checkpoint('Album stale edits are refused; empty albums retain ownership; Chinese mobile editor fits');
  await owner.locator('#owner-panel summary').click();
  await owner.locator('#invite-phone').fill('+12025550103');await owner.locator('#invite-form button[type=submit]').click();
  await owner.locator('#created-code').waitFor({state:'visible'});
  const code=await owner.locator('#created-code').inputValue();assert.match(code,/^[a-f0-9]{8}(-[a-f0-9]{8}){3}$/);
  const joinedContext=await context(browser),joined=await joinedContext.newPage();await auth(joined,'+12025550103',code);
  assert.equal(await joined.locator('#owner-panel').isVisible(),false);assert.equal(await joined.locator('.asset').count(),2);
  checkpoint('Owner manually creates phone-bound invitation; registration joins as viewer');
  await owner.locator('#owner-panel summary').click();
  await owner.locator('#members-panel summary').click();
  const joinedRow=owner.locator('.member-row').filter({hasText:'+12025550103'});
  await joinedRow.getByRole('button',{name:'Revoke access',exact:true}).click();
  await owner.screenshot({path:path.join(artifacts,'owner-revocation-review.png'),fullPage:true});
  await mutate('change-joined-membership');
  await joinedRow.getByRole('button',{name:'Confirm revocation',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('status').textContent.includes('Membership changed'));
  await joined.locator('#refresh').click();await joined.locator('.asset').first().waitFor();
  await joinedRow.getByRole('button',{name:'Revoke access',exact:true}).click();
  await joinedRow.getByRole('button',{name:'Confirm revocation',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('status').textContent==='Access revoked.');
  await joined.locator('#refresh').click();
  await joined.waitForFunction(()=>document.getElementById('library-select').options.length===0);
  assert.equal(await joined.locator('.asset').count(),0);
  checkpoint('Owner revocation requires fresh review and stops the member next read');
  await owner.locator('#owner-panel summary').click();
  await owner.locator('#invite-phone').fill('+12025550104');await owner.locator('#invite-form button[type=submit]').click();
  await owner.waitForFunction(previous=>{const current=document.getElementById('created-code').value;return current&&current!==previous;},code);
  const cancelled=await owner.locator('#created-code').inputValue();
  const returningOwner=await owner.context().newPage();
  await returningOwner.setViewportSize({width:390,height:844});
  await returningOwner.goto('https://photohouse.test/ui');
  await returningOwner.locator('#owner-panel summary').waitFor({state:'visible'});
  await returningOwner.locator('#owner-panel summary').click();
  const cancelPending=returningOwner.locator('#cancel-invite-phone');
  await cancelPending.waitFor({state:'visible'});
  assert.equal(await returningOwner.locator('#created-code').inputValue(),'');
  await returningOwner.locator('#invite-phone').fill('+1 (202) 555-0104');
  const cancellation=returningOwner.waitForResponse(response=>
    new URL(response.url()).pathname==='/libraries/family-a/invitations/cancel'&&response.request().method()==='POST');
  await cancelPending.click();
  assert.equal((await cancellation).status(),200);
  await returningOwner.waitForFunction(()=>/cancelled|已撤销/.test(document.getElementById('status').textContent));
  await returningOwner.close();
  await joined.locator('#logout').click();await joined.locator('#auth').waitFor({state:'visible'});
  await joined.setViewportSize({width:390,height:844});
  await joined.locator('#register-tab').click();await joined.locator('#phone').fill('+12025550104');await joined.locator('#password').fill(PASSWORD);await joined.locator('#name').fill('Cancelled invite member');await joined.locator('#code').fill(cancelled);await joined.locator('#auth-submit').click();
  await joined.waitForFunction(()=>document.getElementById('status').textContent.includes('could not be confirmed'));
  assert.equal(await joined.locator('#auth-feedback').isVisible(),true);
  assert.match(await joined.locator('#auth-feedback').textContent(),/could not be confirmed/);
  const authButtonBox=await joined.locator('#auth-submit').boundingBox();
  const authFeedbackBox=await joined.locator('#auth-feedback').boundingBox();
  assert(authButtonBox&&authFeedbackBox&&authFeedbackBox.y>=authButtonBox.y&&authFeedbackBox.y<844);
  await joined.screenshot({path:path.join(artifacts,'registration-error-mobile.png'),fullPage:true});
  assert.equal(await joined.locator('.asset').count(),0);
  checkpoint('An owner returning without the link can cancel it by phone; the old link cannot register or disclose photos');
  await joined.locator('#language').click();
  assert.match(await joined.locator('#auth-feedback').textContent(),/无法确认/);
  await joined.locator('#login-tab').click();
  assert.equal(await joined.locator('#auth-feedback').textContent(),'');
  await joined.locator('#register-tab').click();
  await joined.locator('#password').fill(PASSWORD);await joined.locator('#code').fill(cancelled);await joined.locator('#name').fill('');
  await joined.locator('#auth-submit').click();
  assert.match(await joined.locator('#auth-feedback').textContent(),/名字/);
  await joined.locator('#name').fill('Synthetic member');await joined.locator('#code').fill('');
  await joined.locator('#auth-submit').click();
  assert.match(await joined.locator('#auth-feedback').textContent(),/邀请码/);
  await joined.locator('#auth-feedback').scrollIntoViewIfNeeded();
  await joined.screenshot({path:path.join(artifacts,'registration-validation-mobile-zh.png'),fullPage:true});
  checkpoint('Authentication feedback translates, clears on mode switch and includes native field validation');
  await owner.locator('.asset').filter({hasText:'101'}).click();
  await owner.locator('#story-add').waitFor();await owner.locator('#story-add').click();
  const longStory='Her first visit to Grandma’s garden. 奶奶的花园，第一次浇花。\n'.repeat(90)+'<img src=x onerror="window.storyXSS=true">';
  await owner.locator('#story-title').fill('A morning in Grandma’s garden');await owner.locator('#story-byline').fill('Dad');
  await owner.locator('#story-language').selectOption('mixed');await owner.locator('#story-text').fill(longStory);
  owner.once('dialog',dialog=>dialog.dismiss());await owner.locator('#close-viewer').click();
  assert.equal(await owner.locator('#story-text').inputValue(),longStory);
  await owner.locator('#story-text').scrollIntoViewIfNeeded();
  await owner.screenshot({path:path.join(artifacts,'family-story-editor-desktop.png'),fullPage:true});
  loseStorySave=true;await owner.locator('#story-save').click();
  await owner.waitForFunction(()=>document.getElementById('story-status').textContent.includes('Save not confirmed'));
  assert.equal(await owner.locator('#story-text').isDisabled(),true);
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await owner.locator('#story-form').waitFor({state:'visible'});
  assert.equal(await owner.locator('#story-text').isDisabled(),true);
  await owner.locator('#story-save').click();await owner.locator('#story-form').waitFor({state:'hidden'});
  assert.equal(await owner.locator('#story-list .story-card').count(),1);
  assert.equal(await owner.locator('#story-list .story-text').textContent(),longStory);
  assert.equal(await owner.locator('#story-list img').count(),0);assert.equal(await owner.evaluate(()=>window.storyXSS),undefined);
  checkpoint('Long bilingual story survives a lost save response without duplication; text is not HTML');
  await owner.locator('#story-list').getByRole('button',{name:'Edit',exact:true}).click();
  await owner.locator('#story-text').fill('Our draft: 奶奶花园的快乐早晨。');
  await owner.evaluate(async()=>{
    const profile=await (await fetch('/auth/session')).json();
    const stories=await (await fetch('/assets/101/stories?library=family-a')).json();const story=stories.items[0];
    const response=await fetch(`/stories/${story.id}?library=family-a`,{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':profile.csrf_token},body:JSON.stringify({title:story.title,text:'Another tab’s story',byline:'Dad',language:'en',revision:String(story.revision),mutation_id:crypto.randomUUID()})});
    if(!response.ok)throw new Error('Synthetic concurrent save failed');
  });
  await owner.locator('#story-save').click();await owner.locator('#story-compare').waitFor();
  assert.equal(await owner.locator('#story-text').inputValue(),'Our draft: 奶奶花园的快乐早晨。');
  await owner.locator('#story-compare').click();await owner.locator('#story-conflict .story-text').waitFor();
  assert.equal(await owner.locator('#story-conflict .story-text').textContent(),'Another tab’s story');
  owner.once('dialog',dialog=>dialog.accept());await owner.locator('#story-conflict button').click();await owner.locator('#story-save').click();
  await owner.locator('#story-form').waitFor({state:'hidden'});
  await owner.locator('#story-list').getByRole('button',{name:'History',exact:true}).click();
  await owner.locator('#story-history .story-card').first().waitFor();assert.equal(await owner.locator('#story-history .story-card').count(),3);
  assert.equal(await owner.locator('#story-history .story-text').last().textContent(),longStory);
  checkpoint('Concurrent edits require explicit comparison; all three revisions survive');
  await owner.locator('#close-viewer').click();await owner.locator('#search-text').fill('奶奶');await owner.locator('#story-search button[type=submit]').click();
  await owner.locator('.search-excerpt').waitFor();assert.equal(await owner.locator('.asset').count(),1);
  assert.match(await owner.locator('.search-excerpt').textContent(),/Found in family content/);
  await owner.locator('.asset').click();await owner.locator('#story-list .story-text').waitFor();
  assert.equal(await owner.locator('#story-list .story-text').textContent(),'Our draft: 奶奶花园的快乐早晨。');
  await owner.locator('#story-list .story-text').scrollIntoViewIfNeeded();
  await owner.screenshot({path:path.join(artifacts,'family-story-saved-desktop.png'),fullPage:true});
  await owner.locator('#close-viewer').click();await owner.locator('#language').click();await owner.locator('.asset').waitFor();
  await owner.setViewportSize({width:390,height:844});await owner.locator('.asset').click();await owner.locator('#story-list .story-text').waitFor();
  assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await owner.screenshot({path:path.join(artifacts,'family-story-mobile-zh.png'),fullPage:true});
  checkpoint('Saved stories reload and are searchable in Chinese; narrow Chinese viewer renders');
  await owner.locator('#close-viewer').click();await owner.locator('#language').click();await owner.locator('.asset').waitFor();
  await owner.setViewportSize({width:1200,height:900});
  await page.locator('.asset').filter({hasText:'101'}).click();await page.locator('#story-list .story-text').waitFor();
  assert.equal(await page.locator('#story-add').isVisible(),false);assert.equal(await page.locator('#story-list button').count(),0);
  await page.locator('#close-viewer').click();
  checkpoint('Viewer can read family stories but cannot edit or read restricted history');
  await owner.locator('.asset').click();await owner.locator('#story-list .story-text').waitFor();
  await owner.locator('#story-list').getByRole('button',{name:'Edit',exact:true}).click();
  await owner.locator('#story-text').fill('Memory-only draft after background');
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  assert.equal(await owner.locator('#story-text').inputValue(),'');assert.equal(await owner.locator('#viewer').isVisible(),false);
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await owner.waitForFunction(()=>document.getElementById('story-status').textContent.includes('draft was restored'));
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  const interruptedRestore=delayNext(url=>url.pathname==='/auth/session');
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await interruptedRestore.seen;
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  interruptedRestore.release();await pause(250);
  assert.equal(await owner.locator('#viewer').isVisible(),false);
  assert.equal(await owner.locator('#story-text').inputValue(),'');
  await owner.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await owner.waitForFunction(()=>document.getElementById('story-status').textContent.includes('draft was restored'));
  assert.equal(await owner.locator('#story-text').inputValue(),'Memory-only draft after background');
  assert.equal(await owner.evaluate(()=>localStorage.length+sessionStorage.length),0);
  owner.once('dialog',dialog=>dialog.accept());await owner.locator('#story-cancel').click();
  await owner.locator('#story-list').getByRole('button',{name:'History',exact:true}).click();
  await owner.locator('#story-history .story-card').first().waitFor();
  await owner.locator('#story-history button').last().click();
  assert.equal(await owner.locator('#story-text').inputValue(),longStory);
  owner.once('dialog',dialog=>dialog.accept());await owner.locator('#story-cancel').click();
  await owner.locator('#close-viewer').click();
  checkpoint('Background clears private DOM; same-account revalidation restores draft; history can seed a new draft');
  await owner.locator('.asset').click();await owner.locator('#story-list .story-text').waitFor();
  loseStoryDelete=true;owner.once('dialog',dialog=>dialog.accept());
  await owner.locator('#story-list').getByRole('button',{name:'Remove story',exact:true}).click();
  await owner.waitForFunction(()=>!document.getElementById('story-status').textContent.includes('Loading')&&document.getElementById('story-list').children.length>0);
  await pause(100);
  owner.once('dialog',dialog=>dialog.accept());
  await owner.locator('#story-list').getByRole('button',{name:'Remove story',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('story-status').textContent==='Story removed.');
  await owner.locator('#story-history').getByRole('button',{name:'History',exact:true}).click();
  await owner.locator('#story-history .story-card').first().waitFor();
  assert.equal(await owner.locator('#story-history .story-card').count(),4);
  checkpoint('Lost delete response retries the same mutation and keeps one tombstone revision');
  await owner.locator('#close-viewer').click();await owner.locator('#clear-search').click();await owner.locator('.asset').first().waitFor();
  await owner.evaluate(async()=>{
    const profile=await (await fetch('/auth/session')).json();
    for(let i=1;i<=11;i++){
      const response=await fetch('/assets/101/stories?library=family-a',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':profile.csrf_token},body:JSON.stringify({title:'Page story '+i,text:'Paged memory '+i,byline:'Synthetic author',language:'en',mutation_id:crypto.randomUUID()})});
      if(!response.ok)throw new Error('Synthetic story page setup failed');
    }
  });
  await owner.locator('.asset').filter({hasText:'101'}).click();await owner.locator('#story-more').waitFor();
  const storyPage=delayNext(url=>url.pathname==='/assets/101/stories'&&url.searchParams.get('page')==='2');
  await owner.locator('#story-more').click();await storyPage.seen;
  await owner.evaluate(()=>document.getElementById('story-more').click());
  storyPage.release();await owner.waitForFunction(()=>document.querySelectorAll('#story-list .story-card').length===10);
  await owner.locator('#story-more').click();await owner.waitForFunction(()=>document.querySelectorAll('#story-list .story-card').length===11);
  assert.equal(new Set(await owner.locator('#story-list h4').allTextContents()).size,11);
  checkpoint('Repeated More clicks cannot skip an in-flight story page');
  const firstHistory=delayNext(url=>url.pathname.endsWith('/history'));
  await owner.locator('#story-list .story-card').nth(0).getByRole('button',{name:'History',exact:true}).click();await firstHistory.seen;
  await owner.locator('#story-list .story-card').nth(1).getByRole('button',{name:'History',exact:true}).click();
  const secondTitle=await owner.locator('#story-list .story-card').nth(1).locator('h4').textContent();
  await owner.waitForFunction(title=>document.querySelector('#story-history .story-card h4')?.textContent===title,secondTitle);
  firstHistory.release();await pause(150);
  assert.equal(await owner.locator('#story-history .story-card h4').textContent(),secondTitle);
  await owner.locator('#close-viewer').click();
  checkpoint('Delayed history for another story cannot replace the selected history');
  await owner.locator('#search-text').fill('Page story 11');await owner.locator('#story-search button[type=submit]').click();
  await owner.locator('.asset').waitFor();assert.equal(await owner.locator('.asset').count(),1);
  await owner.locator('.asset').click();await owner.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await owner.locator('#view-position').textContent(),'This page · 1 / 1');
  assert.equal(await owner.locator('#view-previous').isDisabled(),true);assert.equal(await owner.locator('#view-next').isDisabled(),true);
  await owner.locator('#close-viewer').click();await owner.locator('#clear-search').click();await owner.locator('.asset').first().waitFor();
  checkpoint('Search-result sequence is limited to the returned subset, not the entire library');
  const preparedStart=browserRequests.length;await mutate('prepare-1024-thumbnail');
  await page.locator('.asset').filter({hasText:'101'}).click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  const preparedRequests=browserRequests.slice(preparedStart);
  assert(preparedRequests.some(item=>item.method==='HEAD'&&item.path.includes('/assets/101/thumbnail?')&&item.path.includes('size=1024')));
  assert(preparedRequests.some(item=>item.method==='GET'&&item.path.includes('/assets/101/thumbnail?')&&item.path.includes('size=1024')));
  await page.locator('#close-viewer').click();await page.locator('.asset').filter({hasText:'102'}).click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  const fallbackRequests=browserRequests.slice(preparedStart).filter(item=>item.path.includes('/assets/102/thumbnail'));
  assert(fallbackRequests.some(item=>item.method==='HEAD'&&item.path.includes('size=1024')));
  // The size-less 256 URL is byte-identical to the one the gallery grid already
  // fetched, so a correct fallback is served from the HTTP cache and emits no
  // second request for interception to observe. Assert the resolved image
  // instead: the viewer must abandon size=1024 and render real pixels.
  const fallbackImage=page.locator('.viewer-surface img').last();
  assert.equal(String(await fallbackImage.getAttribute('src')).includes('size=1024'),false,
    'absent 1024 must fall back off the size=1024 URL');
  assert((await fallbackImage.evaluate(image=>image.naturalWidth))>0,
    'the fallback preview must render pixels');
  await page.locator('#close-viewer').click();checkpoint('Prepared 1024 preview uses authorized HEAD/GET; missing 1024 falls back once to 256');
  await mutate('thumbnail-head-503');await page.locator('.asset').filter({hasText:'101'}).click();await pause(150);
  assert.equal(await page.locator('.viewer-surface img').count(),0);assert.equal(await page.locator('#view-play').getAttribute('aria-pressed'),'false');
  await page.locator('#close-viewer').click();
  const stalePreview=delayNext(url=>url.pathname==='/assets/101/thumbnail'&&url.searchParams.get('size')==='1024');
  await page.locator('.asset').filter({hasText:'101'}).click();await stalePreview.seen;await page.locator('#close-viewer').click();stalePreview.release();await pause(150);
  assert.equal(await page.locator('.viewer-surface img').count(),0);assert.equal(await page.locator('#viewer').isVisible(),false);
  checkpoint('Preview HEAD 503 does not retry/fallback; stale HEAD after close cannot inject an image');
  // Synthetic sequence contract: a gallery page is the sequence boundary.
  // The protected gallery orders taken_at DESC, id DESC, and test_library_reads
  // pins items[0] to 102, so this synthetic page reads 102 then 101.
  await page.locator('.asset').first().waitFor();
  await page.locator('.asset').filter({hasText:'102'}).click();
  await page.locator('#photo-viewer').waitFor({state:'visible'});
  await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#view-position').textContent(),'This page · 1 / 2');
  assert.equal(await page.locator('#view-previous').isDisabled(),true);
  assert.equal(await page.locator('#view-next').isDisabled(),false);
  await page.locator('#view-next').click();await page.locator('#viewer-title').waitFor();
  await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.match(await page.locator('#viewer-title').textContent(),/101/);
  assert.equal(await page.locator('#view-position').textContent(),'This page · 2 / 2');
  assert.equal(await page.locator('#view-next').isDisabled(),true);
  await page.locator('#view-previous').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.match(await page.locator('#viewer-title').textContent(),/102/);
  checkpoint('Gallery sequence exposes current-page order, position, and previous/next bounds');
  await page.locator('#view-actual').click();
  await page.locator('#view-fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='photo-viewer');
  await page.locator('#view-full-next').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.evaluate(()=>document.fullscreenElement?.id),'photo-viewer');
  assert.equal(await page.locator('#view-fit').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#view-full-next').isDisabled(),true);
  await page.locator('#view-full-previous').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#view-full-previous').isDisabled(),true);
  await page.locator('#view-full-next').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  await page.locator('#view-full-exit').click();await page.waitForFunction(()=>!document.fullscreenElement);
  checkpoint('Manual navigation resets fit mode and retains fullscreen across a step');
  // The filmstrip mirrors the legacy strip over the same loaded order, and reuses the
  // gallery grid's already-authorized 256 URL rather than escalating to a larger variant.
  const filmstrip=page.locator('#viewer-filmstrip');
  assert.equal(await filmstrip.getAttribute('aria-label'),'Photos in this view');
  assert.equal(await filmstrip.locator('button').count(),2);
  assert.equal(await filmstrip.locator('button').first().locator('img').getAttribute('src'),'/assets/102/thumbnail?library=family-a');
  assert.equal(await filmstrip.locator('button[aria-current="true"]').getAttribute('data-viewer-index'),'1');
  assert.equal(await filmstrip.locator('button').first().getAttribute('aria-label'),'Photo 1 / 2');
  await filmstrip.locator('img').first().evaluate(img=>img.decode());
  assert((await filmstrip.locator('img').first().evaluate(img=>img.naturalWidth))>0);
  const displayedThumbnails=await filmstrip.locator('img').elementHandles();
  await filmstrip.locator('button').first().click();
  await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.match(await page.locator('#viewer-title').textContent(),/102/);
  assert.equal(await page.locator('#view-position').textContent(),'This page · 1 / 2');
  assert.equal(await filmstrip.locator('button[aria-current="true"]').getAttribute('data-viewer-index'),'0');
  for(const [index, thumbnail] of displayedThumbnails.entries()){
    assert.equal(await thumbnail.evaluate((node,i)=>node===document.querySelectorAll('#viewer-filmstrip img')[i],index),true);
  }
  assert.equal(await page.locator('#view-play').getAttribute('aria-pressed'),'false');
  checkpoint('Viewer filmstrip mirrors the loaded order, marks the current item, and jumps to it');
  await page.locator('#close-viewer').click();
  assert.equal(await filmstrip.locator('button').count(),0);
  await page.locator('.asset').filter({hasText:'102'}).click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  if(page.clock&&typeof page.clock.install==='function')await page.clock.install();
  await page.locator('#view-interval').selectOption('5000');await page.locator('#view-play').click();
  assert.equal(await page.locator('#view-play').getAttribute('aria-pressed'),'true');
  if(page.clock&&typeof page.clock.fastForward==='function')await page.clock.fastForward(5000);else await pause(5200);
  await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#view-position').textContent(),'This page · 2 / 2');
  if(page.clock&&typeof page.clock.fastForward==='function')await page.clock.fastForward(5000);else await pause(5200);
  assert.equal(await page.locator('#view-play').getAttribute('aria-pressed'),'false');
  assert.equal(await page.locator('#view-position').textContent(),'This page · 2 / 2');
  if(page.clock&&typeof page.clock.uninstall==='function')await page.clock.uninstall();
  // A modal <dialog> makes the rest of the page inert, so the language toggle is
  // only reachable with the viewer closed — the order used elsewhere in this file.
  await page.locator('#close-viewer').click();
  await page.setViewportSize({width:1200,height:900});await page.locator('#language').click();
  await page.locator('.asset').filter({hasText:'102'}).click();
  await page.locator('#photo-viewer').waitFor({state:'visible'});
  await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  await page.screenshot({path:path.join(artifacts,'viewer-sequence-desktop-zh.png')});
  await page.locator('#close-viewer').click();await page.locator('#language').click();
  checkpoint('Slideshow advances after image load, stops at the final item, and supports interval control');
  // A delayed next response must not repopulate a closed or changed viewer.
  await page.locator('.asset').filter({hasText:'102'}).click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  const delayedSequence=delayNext(url=>url.pathname==='/assets/detail/101');
  await page.locator('#view-next').click();await delayedSequence.seen;await page.locator('#close-viewer').click();
  delayedSequence.release();await pause(150);assert.equal(await page.locator('#viewer').isVisible(),false);
  await page.locator('.asset').filter({hasText:'102'}).click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  failNextPath='/assets/detail/101';await page.locator('#view-next').click();await pause(150);
  assert.equal(await page.locator('#view-play').getAttribute('aria-pressed'),'false');
  // A step commits to the requested item immediately: closeViewer drops the previous
  // photo before the new detail is fetched, so a failed step reports that item's
  // error instead of silently staying on the photo the user just left. What must not
  // happen is advancing *past* the requested item, retrying, or leaving a stale image.
  assert.match(await page.locator('#viewer-title').textContent(),/101/);
  assert.equal(await page.locator('#view-position').textContent(),'This page · 2 / 2');
  assert.equal(await page.locator('#view-next').isDisabled(),true);
  assert.equal(await page.locator('.viewer-surface img').count(),0);
  // The failed step stays recoverable: Previous re-opens the item the user came from.
  await page.locator('#view-previous').click();await page.locator('.viewer-surface img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#view-position').textContent(),'This page · 1 / 2');
  await page.locator('#close-viewer').click();
  checkpoint('Closed, delayed, and failed sequence steps stop without repopulating or skipping items');
  await mutate('member-second-library');await page.locator('#refresh').click();
  await page.waitForFunction(()=>document.getElementById('library-select').options.length===2);
  const oldPage=delayNext(url=>url.pathname==='/assets'&&url.searchParams.get('library')==='family-a');
  await page.locator('#refresh').click();await oldPage.seen;
  await page.locator('#library-select').selectOption('family-b');
  await page.locator('.asset').filter({hasText:'201'}).waitFor();oldPage.release();await pause(150);
  assert((await ids(page)).every(text=>text.includes('201')));
  checkpoint('Delayed gallery response cannot cross a library switch');
  const logoutPage=delayNext(url=>url.pathname==='/assets');
  await page.locator('#refresh').click();await logoutPage.seen;
  await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});
  logoutPage.release();await pause(150);assert.equal(await page.locator('.asset').count(),0);
  assert.equal((await memberContext.cookies()).length,0);
  checkpoint('Logout revokes cookie and discards delayed private responses');
  await auth(page);await page.waitForFunction(()=>!document.getElementById('auth-submit').disabled);abortLogout=true;await page.locator('#logout').click();
  await page.waitForFunction(()=>document.getElementById('status').textContent.includes('could not be completed'));
  assert.equal(await page.locator('.asset').count(),0);
  await page.locator('#refresh').click();assert.equal(await page.locator('.asset').count(),0);
  await page.evaluate(()=>{const other=new BroadcastChannel('photohouse-session');other.postMessage('session-changed');setTimeout(()=>other.close(),100);window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  await pause(150);assert.equal(await page.locator('.asset').count(),0);
  await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});
  checkpoint('Failed logout keeps photos hidden and supports explicit retry');
  await auth(page);await mutate('revoke-member');await page.locator('#refresh').click();
  await page.waitForFunction(()=>document.getElementById('library-select').options.length===0);
  assert.equal(await page.locator('.asset').count(),0);
  checkpoint('Membership revocation removes available libraries and photos');
  await mutate('restore-member');await page.locator('#refresh').click();await page.locator('.asset').first().waitFor();
  await mutate('expire-sessions');if(await page.locator('#refresh').isVisible())await page.locator('#refresh').evaluate(button=>button.click());await page.locator('#auth').waitFor({state:'visible'});
  assert.equal((await memberContext.cookies()).length,0);
  await auth(page);
  checkpoint('Expired session cookie clears and returning login succeeds');
  // Run last: this grows family-a past one gallery page, which changes how many cards
  // and which page boundaries every earlier checkpoint sees.
  await mutate('many-assets');await page.locator('#refresh').click();
  await page.locator('.asset').first().waitFor();
  assert.equal(await page.locator('.asset').count(),24);
  assert.equal(await page.locator('#page-input').inputValue(),'1');
  assert.equal(await page.locator('#page-input').getAttribute('max'),'2');
  // Two independent refusals, neither of which may move the gallery: the input's own
  // min/max stops an out-of-range page before the form submits at all, and the submit
  // handler refuses a value that is not a page number if it is reached.
  await page.locator('#page-input').fill('9');
  await page.locator('#page-jump button[type="submit"]').click();
  assert.equal(await page.locator('#page-input').evaluate(input=>input.validity.rangeOverflow),true);
  assert.equal(await page.locator('.asset').count(),24);
  await page.locator('#page-input').fill('');
  await page.locator('#page-jump button[type="submit"]').click();
  assert.match(await page.locator('#status').textContent(),/between 1 and the last page/);
  assert.equal(await page.locator('.asset').count(),24);
  await page.locator('#page-input').fill('2');
  await page.locator('#page-jump button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.asset').length===7);
  assert.equal(await page.locator('#page-input').inputValue(),'2');
  assert.equal(await page.locator('#previous').isDisabled(),false);
  assert.equal(await page.locator('#next').isDisabled(),true);
  await page.screenshot({path:path.join(artifacts,'gallery-page-jump.png')});
  checkpoint('Gallery page jump accepts an in-range page and refuses an out-of-range one');
  // Run last for the same reason: it adds an unnamed cluster and a fresh unassigned
  // face, which changes directory counts and the worklist, and the owner session was
  // expired by an earlier checkpoint, so the owner signs in again here.
  await mutate('unnamed-cluster');
  // Checked only once the unnamed cluster exists, so "the member never sees an unnamed
  // cluster" is a real assertion instead of a vacuous one. The member view is narrower
  // than the owner's: a name and one thumbnail each, and no control that changes a name.
  // Absolute page-2 counts are avoided because earlier checkpoints create people.
  await page.locator('#directory-panel > summary').click();
  await page.locator('#directory-list .directory-card').first().waitFor();
  const firstCard=page.locator('#directory-list .directory-card').first();
  assert.equal(await firstCard.getAttribute('data-person-id'),'1');
  assert.match(await firstCard.locator('img').getAttribute('src'),/^\/faces\/1\/crop\?library=family-a$/);
  await firstCard.locator('img').evaluate(img=>{img.loading='eager';img.scrollIntoView({block:'center'});});await page.waitForFunction(()=>{const img=document.querySelector('#directory-list .directory-card img');return img&&img.complete&&img.naturalWidth>0;});await firstCard.locator('img').evaluate(img=>img.decode());
  assert.equal(await page.locator('#directory-list .directory-card').count(),25);
  assert.equal(await page.locator('#directory-page-label').textContent(),'Page 1 of 2');
  const shownNames=await page.locator('#directory-list .directory-card .person-name').allTextContents();
  assert(shownNames.every(name=>name.length>0));
  assert(shownNames.some(name=>/^Person \d\d$/.test(name)));
  assert.equal(await page.locator('#directory-list .directory-card',{hasText:'Unnamed person'}).count(),0);
  // A name stored as markup stays text: the control that opens a person has no element
  // children, and no injected img[src=x] exists anywhere in the directory.
  assert.equal(await page.locator('#directory-list .person-name').evaluateAll(nodes=>nodes.every(node=>node.children.length===0)),true);
  assert.equal(await page.locator('#directory-list img[src="x"]').count(),0);
  // The owner surfaces stay hidden while a member reads the directory.
  assert.equal(await page.locator('#directory-list input').count(),0);
  assert.equal(await page.locator('#people-panel').isVisible(),false);
  assert.equal(await page.locator('#members-panel').isVisible(),false);
  await page.locator('#directory-next').click();
  await page.waitForFunction(()=>document.getElementById('directory-page-label').textContent==='Page 2 of 2');
  const lastPage=await page.locator('#directory-list .directory-card').count();
  assert(lastPage>=1&&lastPage<=24);
  assert.equal(await page.locator('#directory-next').isDisabled(),true);
  // An unnamed cluster would render as an empty heading, so a blank name on either page
  // is exactly the leak this checkpoint exists to catch.
  const lateNames=await page.locator('#directory-list .directory-card .person-name').allTextContents();
  assert(lateNames.every(name=>name.length>0));
  await page.screenshot({path:path.join(artifacts,'member-people-directory.png'),fullPage:true});
  // Opening one person's photos. The route is member-scoped and read-only, so the panel
  // gains a list and a pager and still no form and no owner control.
  await page.locator('#directory-list .directory-card .person-name').first().click();
  await page.locator('#person-assets .person-asset-card').first().waitFor();
  assert((await page.locator('#person-assets .person-asset-card').count())>=1);
  await page.locator('#person-assets .person-asset-card img').first().evaluate(img=>{img.loading='eager';});await page.locator('#person-assets .person-asset-card img').first().evaluate(img=>img.decode());
  assert.equal(await page.locator('#person-assets input').count(),0);
  assert.equal(await page.locator('#person-assets form').count(),0);
  // Closing the person leaves the directory exactly as it was.
  await page.locator('#person-assets h4 button').click();
  await page.waitForFunction(()=>document.querySelectorAll('#person-assets .person-asset-card').length===0);
  await page.locator('#directory-panel > summary').click();
  await page.locator('#directory-panel > summary').click();
  await page.waitForFunction(()=>document.querySelectorAll('#directory-list .directory-card').length>=1);
  assert((await page.locator('#directory-list .directory-card').count())>=1);
  checkpoint('Member opens the photos of a person listed in the directory');
  await page.locator('#directory-panel > summary').click();
  checkpoint('Member browses the library people directory by name with thumbnails and no owner controls');
  // Read-only tag catalog. The panel is a sibling of the owner panels, so a member can open
  // it at all; the counts are this library's own visible photos and nothing else.
  await page.locator('#tags-panel > summary').click();
  await page.locator('#tag-list .tag-card').first().waitFor();
  assert.equal(await page.locator('#tags-panel').isVisible(),true);
  assert.equal(await page.locator('#tag-list .tag-card').count(),2);
  const tags=await page.locator('#tag-list .tag-card').allTextContents();
  assert(tags.some(text=>text.includes('beach')&&text.includes('2')));
  assert(tags.some(text=>text.includes('cake')&&text.includes('1')));
  // A tag whose photos belong to another library, and a tag only on a deleted photo, are
  // neither listed nor probeable: the server refuses them rather than answering empty.
  const catalogText=await page.locator('#tag-list').textContent();
  for(const hidden of ['foreign-only','deleted-only'])assert.equal(catalogText.includes(hidden),false);
  await page.locator('#tag-list .tag-card',{hasText:'beach'}).getByRole('button').click();
  await page.locator('#tag-assets .tag-asset-card').first().waitFor();
  assert.equal(await page.locator('#tag-assets .tag-asset-card').count(),2);
  const firstTagThumbnail=page.locator('#tag-assets .tag-asset-card img').first();await firstTagThumbnail.evaluate(img=>{img.loading='eager';img.scrollIntoView({block:'center'});});await page.waitForFunction(()=>{const img=document.querySelector('#tag-assets .tag-asset-card img');return img&&img.complete&&img.naturalWidth>0;});await firstTagThumbnail.evaluate(img=>img.decode());
  // Read-only by construction: the only input and the only form in the panel are the
  // search box and its submit, so there is no control that could add or remove a tag.
  assert.equal(await page.locator('#tags-panel input').count(),1);
  assert.equal(await page.locator('#tags-panel form').count(),1);
  assert.equal(await page.locator('#tag-assets input').count(),0);
  assert.equal(await page.locator('#tag-assets form').count(),0);
  assert.equal(await page.locator('#people-panel').isVisible(),false);
  await page.screenshot({path:path.join(artifacts,'member-tag-catalog.png'),fullPage:true});
  await page.locator('#tags-panel > summary').click();
  checkpoint('Member browses the read-only tag catalog and its photos without tag controls');
  // Exact duplicate groups. Read-only: the panel has no form and no control that could
  // delete, hide or merge a copy. The fixture gives 101 and 102 the same hash; 103 is
  // deleted and 201 belongs to family-b, so the group must contain exactly the two visible
  // family-a copies and the panel must not name a path, a filename or a hash.
  await page.locator('#duplicates-panel > summary').click();
  await page.locator('#duplicate-list .duplicate-group').first().waitFor();
  assert.equal(await page.locator('#duplicate-list .duplicate-group').count(),1);
  assert.equal(await page.locator('#duplicate-list .duplicate-copy').count(),2);
  const copyIds=await page.locator('#duplicate-list .duplicate-copy').evaluateAll(nodes=>nodes.map(n=>n.dataset.assetId));
  assert.deepEqual(copyIds.slice().sort(),['101','102']);
  await page.locator('#duplicate-list .duplicate-crop').first().evaluate(img=>img.decode());
  assert.equal(await page.locator('#duplicates-panel input').count(),0);
  assert.equal(await page.locator('#duplicates-panel form').count(),0);
  const duplicateText=await page.locator('#duplicates-panel').textContent();
  for(const leaked of ['private-synthetic','private-hash','dup-shared','.jpg'])assert.equal(duplicateText.includes(leaked),false);
  await page.screenshot({path:path.join(artifacts,'member-duplicates.png'),fullPage:true});
  await page.locator('#duplicates-panel > summary').click();
  checkpoint('Member sees photos saved twice, with no way to delete or merge a copy');
  // Date/media narrowing over the reviewed discovery index. The transport is mounted in
  // the default app but the index is an operator opt-in, so the panel is offered only
  // where one exists. This harness supplies one via the real producer. The artifact is a
  // whole-library snapshot, so refresh it first: earlier scenarios changed captions and
  // faces, which the snapshot covers, and a stale one is refused rather than answered.
  await mutate('refresh-discovery-index');
  // Reload rather than re-authenticate: the member's session survives, and the reload is
  // what makes the page re-probe availability against the rebuilt app.
  await page.goto('https://photohouse.test/ui');
  await page.locator('#library').waitFor({state:'visible'});
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  await page.locator('#language').click();
  await page.locator('#discovery-panel').waitFor({state:'visible'});
  assert.equal(await page.locator('#discovery-panel').isVisible(),true);
  await page.locator('#discovery-panel > summary').click();
  // Reviewed named places are offered from the locations facet, with their server
  // counts. Selecting one is read-only and joins the existing date/media filters.
  await page.locator('#discovery-place-list .place-choice').first().waitFor();
  assert.equal(await page.locator('#discovery-place-list .place-choice').count(),1);
  assert.match(await page.locator('#discovery-place-list .place-choice').first().textContent(),/Example region/);
  await page.locator('#discovery-place-list .place-choice').first().click();
  assert.equal(await page.locator('#discovery-place-list .place-choice').first().getAttribute('aria-pressed'),'true');
  await page.locator('#discovery-place-query').fill('nowhere');
  await page.locator('#discovery-place-search button').click();
  await page.waitForFunction(()=>document.getElementById('discovery-places-status').textContent.includes('No matching place'));
  assert.equal(await page.locator('#discovery-place-selected button').count(),1);
  await page.locator('#discovery-place-query').fill('EXAMPLELAND');
  await page.locator('#discovery-place-search button').click();
  await page.locator('#discovery-place-list .place-choice').first().waitFor();
  assert.equal(await page.locator('#discovery-place-list .place-choice').first().getAttribute('aria-pressed'),'true');
  const slowPlace=delayNext(url=>url.pathname.endsWith('/discovery/v1/facets')&&url.searchParams.get('q')==='nowhere');
  await page.locator('#discovery-place-query').fill('nowhere');
  await page.locator('#discovery-place-search button').click();await slowPlace.seen;
  await page.locator('#discovery-place-query').fill('测试地区');
  await page.locator('#discovery-place-search button').click();
  await page.locator('#discovery-place-list .place-choice').first().waitFor();
  slowPlace.release();await pause(120);
  assert.equal(await page.locator('#discovery-place-list .place-choice').count(),1);
  await page.locator('#discovery-place-selected button').click();
  assert.equal(await page.locator('#discovery-place-list .place-choice').first().getAttribute('aria-pressed'),'false');
  await page.locator('#discovery-place-list .place-choice').first().click();
  await page.locator('#discovery-panel').screenshot({path:path.join(artifacts,'bilingual-place-search-desktop.png')});
  await page.setViewportSize({width:390,height:844});
  await page.locator('#discovery-panel').screenshot({path:path.join(artifacts,'bilingual-place-search-phone.png')});
  await page.setViewportSize({width:1200,height:900});

  await page.locator('#discovery-media').selectOption('image');
  await page.locator('#discovery-from').fill('2026-01-01');
  await page.locator('#discovery-to').fill('2026-01-01');
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#grid .asset').count(),1);
  await page.screenshot({path:path.join(artifacts,'member-place-filter.png'),fullPage:true});
  // Clearing filters cancels a pending result, even if its server response was
  // already computed. A late response must not repopulate the cleared panel.
  const oldDiscovery=delayNext(url=>url.pathname.endsWith('/discovery/v1/search'));
  await page.locator('#discovery-form button[type="submit"]').click();
  await oldDiscovery.seen;
  await page.locator('#discovery-clear').click();
  oldDiscovery.release();await pause(180);
  // Clear exits discovery mode and returns the primary gallery to its ordinary listing.
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),false);
  assert.equal(await page.locator('#grid .asset').count(),24);
  assert.equal(browserRequests.some(item=>item.path.startsWith('/libraries/family-a/discovery/v1/search')),true);
  // A delayed ordinary gallery request cannot overwrite a discovery result chosen
  // while that refresh is still in flight.
  const slowOrdinary=delayNext(url=>url.pathname==='/assets'&&url.searchParams.get('library')==='family-a');
  await page.locator('#refresh').click();await slowOrdinary.seen;
  await page.locator('#discovery-media').selectOption('image');
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.getElementById('gallery-filter-count').textContent.includes('matching items'));
  await page.waitForFunction(()=>document.querySelectorAll('#grid .asset').length===24);
  slowOrdinary.release();await pause(180);
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),true);
  assert.equal(await page.locator('#grid .asset').count(),24);
  // Media narrowing. Every visible family-a photo is an image, so photos match and
  // videos do not; the video case is the load-bearing one, because it can only return
  // zero if the filter actually reached the server rather than the client showing
  // everything. The library is already past one page here, because the page-jump
  // checkpoint grew it, so the photo case also exercises bounded pagination.
  await page.locator('#discovery-media').selectOption('image');
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),true);
  assert.match(await page.locator('#gallery-filter-count').textContent(),/matching items/);
  assert.equal(await page.locator('#grid .asset').count(),24);
  // A changed story-workspace draft must block opening a filtered card too. Dismissing
  // its leave prompt keeps the draft and starts no detail request.
  await page.locator('#memory-create').click();
  await page.locator('#story-workspace').waitFor({state:'visible'});
  await page.locator('#story-build').click();
  await page.locator('#story-chapter-editor textarea').first().waitFor();
  await page.locator('#story-chapter-editor textarea').first().fill('Unsaved workspace draft for the filtered gallery guard.');
  await page.locator('#story-workspace-close').click();
  const detailsBeforeBlockedClick=browserRequests.filter(item=>item.path.startsWith('/assets/detail/')).length;
  page.once('dialog',dialog=>dialog.dismiss());
  await page.locator('#grid .asset').first().click();await pause(120);
  assert.equal(browserRequests.filter(item=>item.path.startsWith('/assets/detail/')).length,detailsBeforeBlockedClick);
  assert.equal(await page.locator('#story-workspace').isVisible(),false);
  assert.equal(await page.locator('#story-chapter-editor textarea').first().inputValue(),'Unsaved workspace draft for the filtered gallery guard.');
  await page.once('dialog',dialog=>dialog.accept());
  await page.locator('#memory-create').click();
  await page.locator('#story-workspace').waitFor({state:'visible'});
  await page.locator('#story-workspace-close').click();
  await page.locator('#grid img').first().evaluate(img=>img.decode());
  await page.locator('#grid').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'discovery-grid-desktop.png')});
  await page.setViewportSize({width:390,height:844});
  await page.locator('#grid').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'discovery-grid-phone.png')});
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#grid .asset').first().click();
  await page.locator('#viewer-media img').evaluate(img=>img.decode());
  assert.match(await page.locator('#view-position').textContent(),/1 \/ 24/);
  await page.locator('#view-next').click();
  await page.waitForFunction(()=>document.getElementById('view-position').textContent.includes('2 / 24'));
  await page.locator('#viewer-media img').evaluate(img=>img.decode());
  await page.locator('#close-viewer').click();


  assert.equal(await page.locator('#pagination').isVisible(),true);
  // Editing the draft without Apply must not change the query/fingerprint
  // paginated by Next. This remains the second page of images.
  await page.locator('#discovery-media').selectOption('video');
  await page.locator('#next').click();
  await page.waitForFunction(()=>document.getElementById('page-label').textContent.includes('Page 2 of 2'));
  assert(await page.locator('#grid .asset').count()>0);
  await page.locator('#grid .asset img').first().evaluate(img=>img.decode());
  await page.locator('#discovery-media').selectOption('video');
  // Wait on the response itself, not on a DOM state: the list is cleared and the status
  // set to the loading text before the request goes out, so an empty list or a non-empty
  // status are both also true mid-flight and would pass even if the filter were ignored.
  const videoSearch=page.waitForResponse(response=>response.url().includes('/discovery/v1/search'));
  await page.locator('#discovery-form button[type="submit"]').click();
  await videoSearch;
  await pause(120);
  assert.equal(await page.locator('#grid .asset').count(),0);
  assert.equal(await page.locator('#empty').isVisible(),true);
  assert.equal(await page.locator('#gallery-filter-count').textContent(),'0 matching items');
  assert.equal(await page.locator('#pagination').isVisible(),false);
  // Date narrowing, bounded by what the facets route reported as the captured range. Only
  // asset 102 was captured on or after this date, so this is a single-row answer.
  await page.locator('#discovery-media').selectOption('all');
  await page.locator('#discovery-from').fill('2026-01-02');
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#grid .asset').count(),1);
  assert.equal(await page.locator('#grid .asset').getAttribute('data-asset-id'),'102');
  // A date outside the reported captured range is refused before any request: the native
  // bounds carry the first refusal, and the previous result set is left untouched rather
  // than replaced by an empty or unfiltered one.
  await page.locator('#discovery-from').fill('2026-01-03');
  await page.locator('#discovery-form button[type="submit"]').click();
  await pause(150);
  assert.equal(await page.locator('#grid .asset').count(),1);
  assert.equal(await page.locator('#grid .asset').getAttribute('data-asset-id'),'102');
  // A rebuilt index invalidates the old binding. The visible retry fetches a new
  // snapshot and then reapplies the unchanged filter against it.
  await page.locator('#discovery-from').fill('2026-01-02');
  rejectNextDiscoverySearch=true;
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.getElementById('gallery-filter-status').textContent.includes('library changed'));
  assert.equal(await page.locator('#grid .asset').count(),0);
  await page.locator('#gallery-filter-actions button').last().click();
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#grid .asset').getAttribute('data-asset-id'),'102');
  // Text search is a separate mode. It leaves no stale discovery summary, and the
  // shared Clear action returns to the ordinary unfiltered page.
  await page.locator('#search-text').fill('NoDiscoveryTextMatch');
  const ordinarySearch=page.waitForResponse(response=>response.url().includes('/library/search'));
  await page.locator('#story-search button[type="submit"]').click();
  await ordinarySearch;
  await page.locator('#empty').waitFor({state:'visible'});
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),false);
  assert(browserRequests.some(item=>item.method==='POST'&&item.path.startsWith('/library/search?library=family-a')));
  await page.locator('#clear-search').click();
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),false);
  assert.equal(await page.locator('#grid .asset').count(),24);
  // At phone width and 150% text zoom, the filter summary remains reachable and
  // controls wrap without hiding their labels or forcing horizontal page scrolling.
  await page.locator('#discovery-media').selectOption('image');
  await page.locator('#discovery-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.getElementById('gallery-filter-count').textContent.includes('matching items'));
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  await page.locator('#gallery-filter-summary').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#gallery-filter-summary').isVisible(),true);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(artifacts,'unified-gallery-filter-phone-150.png'),fullPage:true});
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});
  await page.setViewportSize({width:1200,height:900});
  // The ordinary filters expose two visible read-only forms. Moment search
  // stays hidden until the app confirms an enabled video catalog.
  assert.equal(await page.locator('#discovery-panel form:visible').count(),2);
  assert.equal(await page.locator('#video-moments-panel').isHidden(),true);
  assert.equal(await page.locator('#discovery-panel select').count(),1);
  assert.equal(await page.locator('#discovery-panel input[type="file"]').count(),0);
  assert.equal(await page.locator('#people-panel').isVisible(),false);
  await page.screenshot({path:path.join(artifacts,'member-discovery-filter.png'),fullPage:true});
  await page.locator('#discovery-panel > summary').click();
  checkpoint('Member combines named places/date/media; paging freezes applied filters and Clear rejects late results');
  await auth(owner,'+12025550100');
  await owner.locator('#people-panel > summary').click();
  await owner.locator('.person-card').first().waitFor();
  // 'all' is the default, so an unnamed cluster is included without asking for it.
  assert.equal(await owner.locator('.person-card h3',{hasText:'Unnamed person 50'}).count(),1);
  await owner.locator('#people-named').selectOption('unnamed');
  await owner.waitForFunction(()=>document.getElementById('people-page-label').textContent==='Page 1 of 1');
  assert.equal(await owner.locator('.person-card').count(),1);
  assert.equal(await owner.locator('.person-card h3').textContent(),'Unnamed person 50');
  await owner.locator('#people-named').selectOption('named');
  await owner.waitForFunction(()=>document.querySelectorAll('.person-card').length===25);
  assert.equal(await owner.locator('.person-card h3',{hasText:'Unnamed person'}).count(),0);
  await owner.locator('#people-next').click();
  await owner.waitForFunction(()=>document.getElementById('people-page-label').textContent==='Page 2 of 2');
  const namedLastPage=await owner.locator('.person-card').count();
  // The filter narrows, it does not mask: 'all' adds the unnamed cluster and nothing
  // else. Absolute counts are deliberately avoided because earlier checkpoints create
  // people of their own.
  await owner.locator('#people-named').selectOption('all');
  await owner.waitForFunction(()=>document.getElementById('people-page-label').textContent==='Page 1 of 2');
  await owner.locator('#people-next').click();
  await owner.waitForFunction(()=>document.getElementById('people-page-label').textContent==='Page 2 of 2');
  assert.equal(await owner.locator('.person-card').count(),namedLastPage+1);
  checkpoint('Owner directory separates named people from unnamed clusters');
  await owner.locator('#unassigned-section summary').click();
  await owner.locator('.unassigned-card').first().waitFor();
  assert.equal(await owner.locator('.unassigned-card').count(),1);
  assert.equal(await owner.locator('.unassigned-card h4').textContent(),'Unassigned · Photo 102');
  const unassignedThumbnail=owner.locator('.unassigned-card img');await unassignedThumbnail.evaluate(img=>{img.loading='eager';img.scrollIntoView({block:'center'});});await owner.waitForFunction(()=>{const img=document.querySelector('.unassigned-card img');return img&&img.complete&&img.naturalWidth>0;});await unassignedThumbnail.evaluate(img=>img.decode());
  // The nav follows the directory's own convention: it is hidden only when there is
  // nothing to page through, so a single row still reports its one page.
  assert.equal(await owner.locator('#unassigned-page-label').textContent(),'Page 1 of 1');
  // The worklist row carries a live revision, so it is actionable in place.
  await owner.locator('.unassigned-card').getByRole('button',{name:'Choose a person',exact:true}).click();
  const worklistPicker=owner.locator('#unassigned-list .face-picker');
  await worklistPicker.locator('input').fill('Person 10');
  await worklistPicker.locator('form button').click();
  await worklistPicker.locator('.person-choice').filter({hasText:'Person 10 · 10'}).click();
  await worklistPicker.getByRole('button',{name:'Confirm assignment',exact:true}).click();
  await owner.waitForFunction(()=>document.getElementById('unassigned-status').textContent.startsWith('Assignment saved'));
  await owner.waitForFunction(()=>document.querySelectorAll('.unassigned-card').length===0);
  await owner.locator('#unassigned-section summary').click();
  checkpoint('Owner works the unassigned-face list and assigns without leaving it');
  await mutate('missing-caption');
  await owner.locator('#refresh').click();
  await owner.locator('.asset').filter({hasText:'104'}).waitFor();
  await owner.locator('.asset').filter({hasText:'104'}).click();
  if(await owner.locator('.ai-descriptions').getAttribute('open')===null)
    await owner.locator('.ai-descriptions > summary').click();
  await owner.locator('#captions form').waitFor();
  await owner.locator('#caption-text').fill('Grandma at the beach');
  await owner.locator('#captions form').getByRole('button',{name:'Save description',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('#captions p[role="status"]')?.textContent==='Saved. Thank you.');
  assert.equal(await owner.locator('#captions form').count(),0);
  assert.equal(await owner.locator('#captions p').filter({hasText:'No description is available yet.'}).count(),0);
  assert.equal(await owner.locator('#captions p').filter({hasText:'Grandma at the beach'}).textContent(),'Grandma at the beach');
  await owner.locator('#captions').screenshot({path:path.join(artifacts,'saved-caption.png')});
  await owner.locator('#close-viewer').click();
  checkpoint('Member can fill an absent caption and the saved text is rendered after the write');
  await mutate('prepared-video-unavailable');
  failGalleryThumbnailIds.add('105');
  await owner.locator('#refresh').click();
  await owner.locator('.asset').filter({hasText:'105'}).waitFor();
  const videoFallback=owner.locator('.asset[data-asset-id="105"]');
  const videoFallbackMessage=videoFallback.locator('.asset-preview-fallback');
  await videoFallbackMessage.waitFor({state:'visible'});
  assert.equal(await videoFallback.locator('.asset-label').textContent(),'Video 105 · 2027-01-01','preview fallback preserves the video label');
  const videoOpen=videoFallback.getByRole('button',{name:'Video 105 · 2027-01-01',exact:true});
  assert.equal(await videoOpen.getAttribute('aria-describedby'),await videoFallbackMessage.getAttribute('id'),'video button describes the visible fallback');
  const videoRequestsStart=browserRequests.length;
  await videoOpen.click();
  await owner.waitForFunction(()=>document.getElementById('view-quality').textContent.includes('unavailable'));
  assert.equal(await owner.locator('#viewer-media video').count(),0);
  assert.equal(await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).count(),1);
  const videoRequests=browserRequests.slice(videoRequestsStart);
  assert(videoRequests.some(item=>item.method==='HEAD'&&item.path==='/assets/105/playback?library=family-a'));
  assert(!videoRequests.some(item=>item.method==='GET'&&item.path.includes('/assets/105/media')));
  assert(!videoRequests.some(item=>item.method==='GET'&&item.path.startsWith('/assets/105/original')),'opening a video fallback never fetches the original');
  await owner.screenshot({path:path.join(artifacts,'prepared-video-unavailable.png'),fullPage:true});
  await owner.locator('#close-viewer').click();
  const delayedVideo=delayNext(url=>url.pathname==='/assets/105/playback');
  await owner.locator('.asset').filter({hasText:'105'}).click();await delayedVideo.seen;
  await owner.locator('#close-viewer').click();delayedVideo.release();await pause(150);
  assert.equal(await owner.locator('#viewer-media video').count(),0);
  assert.equal(await owner.locator('#viewer').isVisible(),false);
  checkpoint('Prepared video performs protected HEAD readiness, shows unavailable without original fallback, and cannot reappear after close');
  // The same viewer path stays bounded when the readiness HEAD is offline: an
  // explicit retry can fail again without an unhandled promise or stale DOM write.
  failNextPath='/assets/105/playback';
  await owner.locator('.asset').filter({hasText:'105'}).click();
  await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).waitFor();
  failNextPath='/assets/105/playback';
  await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).click();
  await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).waitFor();
  await owner.locator('#close-viewer').click();
  checkpoint('Initial and repeated offline playback retries remain explicit, bounded, and page-error free');
  await mutate('prepared-video-ready');
  const unavailableVideoCard=await owner.locator('.asset[data-asset-id="105"]').elementHandle();await owner.locator('#refresh').click();await owner.waitForFunction(node=>!node.isConnected,unavailableVideoCard);await owner.waitForFunction(()=>!document.getElementById('auth-submit').disabled);await owner.locator('.asset[data-asset-id="105"]').waitFor();const readyPlaybackStart=browserRequests.length;await owner.locator('.asset[data-asset-id="105"]').click();
  await owner.locator('#viewer').waitFor({state:'visible'});
  const video=owner.locator('#viewer-media video');try{await owner.waitForFunction(()=>document.querySelector('#viewer-media video')||document.querySelector('#viewer-media button'),null,{timeout:10000});}catch(error){const diagnostic={viewerOpen:await owner.locator('#viewer').evaluate(node=>node.open),quality:await owner.locator('#view-quality').textContent(),retry:await owner.locator('#viewer-media button').allTextContents(),requests:browserRequests.slice(readyPlaybackStart).filter(item=>item.path.includes('/assets/105/'))};fs.writeFileSync(path.join(artifacts,'prepared-video-ready-diagnostic.json'),JSON.stringify(diagnostic,null,2));throw new Error('Synthetic prepared video produced no player or retry: '+JSON.stringify(diagnostic));}if(await video.count()!==1){const diagnostic={quality:await owner.locator('#view-quality').textContent(),retry:await owner.locator('#viewer-media button').allTextContents(),requests:browserRequests.slice(readyPlaybackStart).filter(item=>item.path.includes('/assets/105/playback'))};fs.writeFileSync(path.join(artifacts,'prepared-video-ready-diagnostic.json'),JSON.stringify(diagnostic,null,2));assert.fail('Synthetic prepared video was not accepted: '+JSON.stringify(diagnostic));}await video.waitFor();
  try{await owner.waitForFunction(()=>document.querySelector('#viewer-media video')?.readyState>=1||document.querySelector('#viewer-media button'),null,{timeout:10000});}catch(error){const diagnostic=await video.evaluate(element=>({readyState:element.readyState,networkState:element.networkState,currentSrc:element.currentSrc,error:element.error?{code:element.error.code,message:element.error.message}:null,canPlay:element.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')})).catch(()=>({removed:true}));const detail={video:diagnostic,quality:await owner.locator('#view-quality').textContent(),retry:await owner.locator('#viewer-media button').allTextContents(),requests:browserRequests.slice(readyPlaybackStart).filter(item=>item.path.includes('/assets/105/')),responses:browserResponses.filter(item=>item.path.includes('/assets/105/'))};fs.writeFileSync(path.join(artifacts,'prepared-video-ready-diagnostic.json'),JSON.stringify(detail,null,2));throw new Error('Synthetic prepared video never reached metadata readiness: '+JSON.stringify(detail));}
  if(await video.count()!==1){const detail={quality:await owner.locator('#view-quality').textContent(),retry:await owner.locator('#viewer-media button').allTextContents(),responses:browserResponses.filter(item=>item.path.includes('/assets/105/'))};fs.writeFileSync(path.join(artifacts,'prepared-video-ready-diagnostic.json'),JSON.stringify(detail,null,2));assert.fail('Synthetic prepared video failed before metadata readiness: '+JSON.stringify(detail));}
  await owner.locator('#view-video-fullscreen').click();
  await owner.waitForFunction(()=>document.fullscreenElement===document.querySelector('#viewer-media video'));
  await video.evaluate(async element=>{element.muted=true;await element.play();});
  await owner.waitForFunction(()=>document.querySelector('#viewer-media video')?.currentTime>0);
  const duration=await video.evaluate(element=>element.duration);assert(duration>0);
  const seekTarget=Math.max(0.05,duration/2);
  await video.evaluate((element,target)=>new Promise(resolve=>{const finish=()=>resolve();if(Math.abs(target-element.currentTime)<0.02)finish();else element.addEventListener('seeked',finish,{once:true});element.currentTime=target;}),seekTarget);
  assert(Math.abs(await video.evaluate(element=>element.currentTime)-seekTarget)<0.2);
  const playbackRequests=browserRequests.slice(videoRequestsStart);
  assert(playbackRequests.some(item=>item.method==='HEAD'&&item.path==='/assets/105/playback?library=family-a'));
  assert(playbackRequests.some(item=>item.method==='GET'&&item.path==='/assets/105/playback?library=family-a'));
  await owner.screenshot({path:path.join(artifacts,'prepared-video-playing.png')});
  await owner.evaluate(()=>document.exitFullscreen());
  assert.equal(await owner.locator('#viewer').evaluate(dialog=>dialog.open),true);
  await owner.locator('#close-viewer').click();
  checkpoint('Prepared video passes HEAD metadata validation, native decode/play, and seek against synthetic MP4');
  failNextPlaybackGet=true;await owner.locator('.asset').filter({hasText:'105'}).click();
  await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).waitFor();
  assert.equal(await owner.locator('#viewer-media video').count(),0);await owner.locator('#close-viewer').click();
  checkpoint('Native playback failure releases the video source and offers a fresh retry');
  const pendingPlaybackStart=browserRequests.length;
  playbackOverrides.push({status:202,headers:{'content-type':'application/json'}});
  await owner.locator('.asset').filter({hasText:'105'}).click();
  await owner.waitForFunction(()=>document.getElementById('view-quality').textContent.includes('still being prepared'));
  assert.equal(await video.count(),0);
  const pendingPlaybackPath='/assets/105/playback?library=family-a';
  assert.deepEqual(browserRequests.slice(pendingPlaybackStart).filter(item=>item.path===pendingPlaybackPath).map(item=>item.method),['HEAD']);
  await owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector('#viewer-media video')?.readyState>=1);
  await owner.locator('#close-viewer').click();
  checkpoint('Pending preparation offers manual retry without fetching playback before the user acts');
  const expectPlaybackError=async(status,headers,text)=>{
    playbackOverrides.push({status,headers});
    await owner.locator('.asset').filter({hasText:'105'}).click();
    if(status===401||status===403){await owner.locator('#viewer').waitFor({state:'hidden'});await owner.locator('#library').waitFor({state:'visible'});await owner.locator('#refresh').click();await owner.locator('.asset').first().waitFor();return;}
    await owner.waitForFunction(value=>document.getElementById('view-quality').textContent.includes(value),text);
    assert.equal(await owner.locator('#viewer-media video').count(),0);
    await owner.locator('#close-viewer').click();
  };
  await expectPlaybackError(404,{},'not prepared');
  await expectPlaybackError(409,{},'changed');
  playbackOverrides.push({status:429,headers:{'Retry-After':'1'}});await owner.locator('.asset').filter({hasText:'105'}).click();
  const retryButton=owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true});await retryButton.waitFor();assert.equal(await retryButton.isDisabled(),true);await owner.waitForTimeout(1100);assert.equal(await retryButton.isDisabled(),false);await owner.locator('#close-viewer').click();
  playbackOverrides.push({status:429,headers:{'Retry-After':new Date(Date.now()+3000).toUTCString()}});await owner.locator('.asset').filter({hasText:'105'}).click();
  const dateRetry=owner.locator('#viewer-media').getByRole('button',{name:'Retry video',exact:true});await dateRetry.waitFor();assert.equal(await dateRetry.isDisabled(),true);await owner.waitForTimeout(3100);assert.equal(await dateRetry.isDisabled(),false);await owner.locator('#close-viewer').click();
  playbackOverrides.push({status:200,headers:{'content-type':'text/plain'}});await owner.locator('.asset').filter({hasText:'105'}).click();await owner.waitForFunction(()=>document.getElementById('view-quality').textContent.includes('unavailable'));assert.equal(await owner.locator('#viewer-media video').count(),0);await owner.locator('#close-viewer').click();
  await expectPlaybackError(403,{},'');
  checkpoint('Prepared playback rejects 404, 409, 429 seconds/date waits, malformed success metadata, and 403 without fallback');
  await videoMomentJourney(owner);
  await mutate('library-organization');
  await owner.locator('#refresh').click();await owner.locator('[data-transfer-id="9501"]').waitFor();
  assert.equal(await owner.locator('#library-select option[value="documents"]').textContent(),'Documents');
  await owner.locator('[data-transfer-id="9501"]').check();await owner.locator('[data-transfer-id="9502"]').check();
  assert.equal(await owner.locator('#viewer').evaluate(el=>el.open),false);
  await owner.locator('#transfer-move').click();await owner.waitForFunction(()=>!document.getElementById('transfer-review-confirm').disabled);
  const oldReview=delayNext(url=>url.pathname==='/admin/library-transfers/review');
  await owner.locator('#transfer-destination').selectOption('scenery');await oldReview.seen;
  await owner.locator('#transfer-destination').selectOption('documents');
  await owner.waitForFunction(()=>!document.getElementById('transfer-review-confirm').disabled);
  oldReview.release();await pause(50);
  assert((await owner.locator('#transfer-review-summary').textContent()).includes('Documents'));
  await owner.screenshot({path:path.join(artifacts,'library-move-review.png'),fullPage:true});
  failNextMoveRefreshPath='/assets';
  await owner.locator('#transfer-review-confirm').click();await owner.locator('#transfer-review').waitFor({state:'hidden'});
  await owner.waitForFunction(()=>document.getElementById('transfer-status').textContent.includes('completed'));
  assert(!((await owner.locator('#transfer-status').textContent()).includes('could not be completed')));
  await owner.locator('#refresh').click();await owner.locator('.asset').first().waitFor();
  assert.equal(await owner.locator('#grid [data-asset-id="9501"]').count(),0);
  await owner.locator('#library-select').selectOption('documents');await owner.locator('#grid [data-asset-id="9501"]').waitFor();
  assert.equal(await owner.locator('#grid [data-asset-id="9502"]').count(),1);
  await owner.locator('#language').click();await owner.waitForFunction(()=>document.querySelector('#library-select option[value="documents"]').textContent==='文档');
  await owner.setViewportSize({width:390,height:844});await owner.screenshot({path:path.join(artifacts,'library-move-phone-zh.png'),fullPage:true});
  assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  checkpoint('Admin moves selected photo/video to the reviewed destination; late reviews cannot replace a newer choice; bilingual catalogue fits phone');
  await mutate('family-default');
  await owner.locator('#refresh').click();
  await owner.waitForFunction(()=>document.querySelector('#library-select option')?.value==='family');
  assert.equal(await owner.locator('#library-select').inputValue(),'documents');
  checkpoint('Family is first in the picker; refreshing keeps a manually selected library');
  await owner.reload();await owner.locator('#grid [data-asset-id="9601"]').waitFor();
  assert.equal(await owner.locator('#library-select').inputValue(),'family');
  assert.equal(await owner.locator('html').getAttribute('lang'),'zh-CN');
  await owner.screenshot({path:path.join(artifacts,'family-default-phone-zh.png'),fullPage:true});
  await owner.locator('#language').click();
  assert.equal(await owner.locator('#library-select').inputValue(),'family');
  await owner.setViewportSize({width:1200,height:900});
  await owner.screenshot({path:path.join(artifacts,'family-default-desktop-en.png'),fullPage:true});
  await owner.locator('#library-select').selectOption('documents');await owner.locator('#grid [data-asset-id="9501"]').waitFor();
  await owner.locator('#refresh').click();await owner.locator('#grid [data-asset-id="9501"]').waitFor();
  assert.equal(await owner.locator('#library-select').inputValue(),'documents');
  await owner.locator('#logout').click();await owner.locator('#auth').waitFor({state:'visible'});
  await auth(owner,'+12025550100');
  assert.equal(await owner.locator('#library-select').inputValue(),'family');
  checkpoint('Cold restore and new login load Family despite alphabetically earlier libraries; bilingual manual switching remains available');
  await mutate('family-default-unavailable');
  const fallbackStart=browserRequests.length;
  await owner.locator('#refresh').click();await owner.waitForFunction(()=>document.getElementById('library-select').value==='chuan-work');
  await owner.locator('#empty').waitFor({state:'visible'});
  assert(!browserRequests.slice(fallbackStart).some(item=>item.path.startsWith('/assets?')&&new URL(item.path,'https://photohouse.test').searchParams.get('library')==='family'));
  assert.equal(await owner.locator('#library-select option[value="family"]').count(),0);
  await mutate('family-default-no-access');
  const noAccessStart=browserRequests.length;
  await owner.locator('#refresh').click();await owner.waitForFunction(()=>document.getElementById('library-select').options.length===0);
  assert.equal(await owner.locator('#grid .asset').count(),0);
  assert(!browserRequests.slice(noAccessStart).some(item=>item.path.startsWith('/assets?')));
  checkpoint('Unavailable Family falls back to an accessible library; no memberships means no media requests');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify({checks,externalRequests:external,pageErrors:errors,browser:browser.version(),syntheticFetchMetadataRequests:syntheticFetchMetadata,transportLimitation:'DevTools interception omits Fetch Metadata here; same-origin signals are explicitly modeled from the requesting frame. Real network header emission and CORP enforcement remain unverified.',evidence:'Chromium rendered; all HTTP fulfilled via stdin/stdout ASGI bridge and explicit ExistingDatabase adapter; synthetic migrated SQLite/JPEG/MP4 only'},null,2));
  console.log(`Browser checks: ${checks.length} passed. Artifacts: ${artifacts}`);
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  if(hold){hold=null;}
  if(browser)await browser.close();bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');
});
