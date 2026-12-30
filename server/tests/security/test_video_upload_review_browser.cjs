/* Mobile HEIC and video review and guided story, through real ASGI and synthetic SQLite.
 * --resume-mixed expires the test session between video chunks, after the HEIC receipt.
 * --resume-before-create and --resume-reverse stop after their targeted intake checks.
 * --owner-playback follows an approved video into the separate stopped list.
 * --jude-uploads checks live counts before, during and after review in the synthetic app. */
'use strict';
const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const webkit=process.argv.includes('--webkit');
const judeUploads=process.argv.includes('--jude-uploads');
const ownerPlayback=process.argv.includes('--owner-playback');
const beforeCreate=process.argv.includes('--resume-before-create'),reverse=process.argv.includes('--resume-reverse');
const resumeMixed=beforeCreate||reverse||process.argv.includes('--resume-mixed'),chunkBytes=4*1024*1024;
const sessions=[],acceptedChunks=[],resumeChecks=[];
let interrupted=false,recoveryFault=null,videoPointer=null;
const engine=require(process.env.PLAYWRIGHT_MODULE||'playwright')[webkit?'webkit':'chromium'];
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'upload-review-browser-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'upload_review_browser_bridge.py')],{
  cwd:root,stdio:['pipe','pipe','pipe'],env:{...process.env,PH_JUDE_UPLOAD_OVERVIEW:judeUploads?'1':'0'}});
const centreReads=[];
let next=0,posts=0;
const errors=[],outside=[],requests=[],pending=new Map();
const noticeRequests=[];
let oldNoticeServer=false;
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
const storyRequests=[];
function storyCalls(method,path){
  return storyRequests.filter(call=>call.method===method&&call.path===path);
}
async function assertFits(page,container,label){
  const documentWidth=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
  const contentWidth=await container.evaluate(node=>[node.scrollWidth,node.clientWidth]);
  for(const [scrollWidth,width] of [documentWidth,contentWidth]){
    assert.ok(scrollWidth<=width+1,`${label}: ${scrollWidth}px of content fits within ${width}px`);
  }
}
async function screenshotLargeText(page,container,filename,label,check){
  const sizes=await container.evaluate(root=>[root,...root.querySelectorAll('*')]
    .map(node=>[node.style.fontSize,parseFloat(getComputedStyle(node).fontSize)]));
  await container.evaluate((root,sizes)=>{
    [root,...root.querySelectorAll('*')].forEach((node,index)=>{
      if(Number.isFinite(sizes[index][1]))node.style.fontSize=`${1.5*sizes[index][1]}px`;
    });
  },sizes);
  try{
    await assertFits(page,container,label);
    await page.screenshot({path:path.join(artifacts,filename)});
    if(check)await check();
  }finally{
    await container.evaluate((root,sizes)=>{
      [root,...root.querySelectorAll('*')].forEach((node,index)=>{
        if(sizes[index])node.style.fontSize=sizes[index][0];
      });
    },sizes);
  }
}
let browser,page,sessionCookie;
(async()=>{
  const {automatic}=await ready;
  assert.equal(automatic,Boolean(process.env.PHOTOHOUSE_TEST_FFMPEG&&process.env.PHOTOHOUSE_TEST_FFPROBE));
  browser=await engine.launch({headless:true,
    ...(!webkit&&process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),
    args:webkit?[]:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  const deliveries=[];
  const playbackReads=[];
  let playbackFault=null,oldInbox=false,lateReply=null;
  await context.exposeBinding('captureDelivery',(_,kind)=>deliveries.push(kind));
  await context.addInitScript(()=>{
    // Never allow the fixture to send system notifications or ask permission.
    Object.defineProperty(window,'Notification',{configurable:true,value:class {
      constructor(){void window.captureDelivery('system-notice');}
      static get permission(){return 'granted';}
      static async requestPermission(){await window.captureDelivery('permission');return 'denied';}
    }});
  });
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    // WebKit intercepts browser-owned blob URLs too. Never forward a local
    // file preview to the HTTP test bridge as if it were a server route.
    if(url.protocol==='blob:')return route.continue();
    const headers=await request.allHeaders();delete headers['content-length'];
    const notices=url.pathname==='/uploads'&&url.searchParams.has('updates_for');
    if(url.pathname==='/uploads'&&url.searchParams.has('centre_for'))centreReads.push(url.search);
    const noticeVersion=url.searchParams.get('version');
    if(notices&&oldNoticeServer&&noticeVersion==='2'){
      noticeRequests.push([noticeVersion,400]);
      return route.fulfill({status:400,json:{detail:'Invalid request'}});
    }
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    // Keep the synthetic session in this bridge when WebKit omits managed
    // cookies on intercepted requests. No real browser profile is opened.
    if(webkit&&!headers.cookie&&sessionCookie)headers.cookie=sessionCookie;
    const body=request.postDataBuffer();
    const submission=url.pathname==='/upload-sessions'&&body?JSON.parse(body.toString()):null;
    if(recoveryFault==='later-conflict'&&submission?.continue_batch){
      return route.fulfill({status:409,json:{detail:'Upload recovery changed'}});
    }
    if(recoveryFault&&recoveryFault!=='later-conflict'&&submission?.find_existing_for_resume){
      const headers={'X-PhotoHouse-Upload-Recovery':'web-review-v1'};
      const invalid={batch:'b'.repeat(32),request_id:'e'.repeat(32)};
      if(recoveryFault==='malformed')return route.fulfill({status:200,headers,json:{match:invalid}});
      if(recoveryFault==='old')return route.fulfill({status:400,json:{detail:'Invalid request'}});
      return route.fulfill({status:409,json:{detail:'Upload recovery changed'}});
    }
    const storyCall=/^\/(?:uploads\/story-selection|story-workspace\/preview|memory-stories(?:\/[0-9a-f-]{36})?)$/.test(url.pathname)
      ?{method:request.method(),path:url.pathname,library:url.searchParams.get('library'),body:body?JSON.parse(body.toString()):null}
      :null;
    if(storyCall)storyRequests.push(storyCall);
    const result=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(body||Buffer.alloc(0)).toString('base64')});
    if(ownerPlayback&&url.pathname==='/admin/uploads'){
      if(oldInbox)delete result.headers['x-photohouse-playback-review'];
      if(url.searchParams.get('playback')==='stopped'){
        const pageNumber=Number(url.searchParams.get('page'));
        playbackReads.push([request.method(),url.searchParams.get('library'),pageNumber,result.status]);
        if(lateReply){lateReply.arrived();await lateReply.wait;}
        if(playbackFault==='busy')return route.fulfill({status:429,json:{detail:'synthetic private detail'}});
        if(playbackFault==='malformed'){
          const data=JSON.parse(Buffer.from(result.body,'base64').toString());
          data.items[0].extra='synthetic private detail';
          return route.fulfill({status:200,json:data});
        }
        if(playbackFault==='paged'&&pageNumber===1){
          const data=JSON.parse(Buffer.from(result.body,'base64').toString());
          data.items=Array.from({length:10},(_,n)=>({...data.items[0],asset_id:String(890+n)}));
          return route.fulfill({status:200,json:{...data,has_more:true}});
        }
      }
    }
    if(notices)noticeRequests.push([noticeVersion,result.status]);
    if(storyCall){
      storyCall.status=result.status;
      if(result.status>=200&&result.status<300)storyCall.response=JSON.parse(Buffer.from(result.body,'base64').toString());
    }
    requests.push([request.method(),url.pathname,result.status]);
    if(webkit&&result.headers['set-cookie']){
      if((url.pathname==='/auth/login'&&result.status===200)||(url.pathname==='/auth/register'&&result.status===201))sessionCookie=result.headers['set-cookie'].split(';')[0];
      if(/Max-Age=0/i.test(result.headers['set-cookie']))sessionCookie=null;
    }
    if(url.pathname.endsWith('/complete')&&result.status===200){
      receipts.push(JSON.parse(Buffer.from(result.body,'base64').toString()));
      if(beforeCreate&&!interrupted){
        interrupted=true;
        await rpc({command:'revoke'});
      }
    }
    if(resumeMixed&&url.pathname.startsWith('/upload-sessions')&&[200,201].includes(result.status)){
      const item=JSON.parse(Buffer.from(result.body,'base64').toString());
      if(submission?.find_existing_for_resume){
        assert.equal(result.status,200);
        assert.equal(submission.same_batch,reverse?true:undefined);
        assert.deepEqual(Object.keys(item),['match']);
        resumeChecks.push(item.match);
      }else if(url.pathname==='/upload-sessions'&&request.method()==='POST'){
        if(submission.resume_existing){
          assert.equal(headers['x-photohouse-upload-recovery'],'web-review-v1');
          assert.equal(result.status,200);
        }else{
          if(submission.continue_batch){
            assert.equal(headers['x-photohouse-upload-recovery'],'web-review-v1');
            assert.equal(submission.after_request,resumeChecks.at(-1).request_id);
          }
          assert.equal(result.status,201);
        }
        sessions.push({request:submission.resume_existing||submission.continue_batch||submission,response:item});
      }else if(request.method()==='PUT'){
        if(resumeChecks.length)assert.equal(headers['x-photohouse-upload-recovery'],'web-review-v1');
        acceptedChunks.push([item.upload_id,Number(headers['upload-offset']),body.length]);
        if(receipts.length===1&&!interrupted){
          interrupted=true;
          if(reverse)videoPointer=await request.frame().page().evaluate(()=>
            JSON.parse(localStorage.getItem('photohouse.upload.v1')).at(-1));
          // Let the actual transport reject the next request. Do not mock
          // a login page or edit the bytes or offset stored by the server.
          await rpc({command:'revoke'});
        }
      }
    }
    if(url.pathname.endsWith('/approve'))posts++;
    const outputHeaders={...result.headers};
    if(request.method()!=='HEAD')delete outputHeaders['content-length'];
    delete outputHeaders['content-encoding'];
    await route.fulfill({status:result.status,headers:outputHeaders,body:Buffer.from(result.body,'base64')});
  });
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://photohouse.test/ui');
  await page.locator('#phone').waitFor();
  async function setLanguage(language){
    if(await page.locator('html').getAttribute('lang')!==language)await page.locator('#language').click();
    await page.waitForFunction(expected=>document.documentElement.lang===expected,language);
  }
  await setLanguage('en');
  const fixture=await rpc({command:'phone-fixtures',split_video:resumeMixed});
  async function signIn(phone,readySelector){
    await page.locator('#login-tab').click();
    await page.locator('#phone').fill(phone);
    await page.locator('#password').fill('Synthetic family passphrase!');
    await page.locator('#auth-submit').click();
    await page.locator(readySelector).waitFor();
  }
  const ownerPhone='+12025550100',contributorPhone='+12025550107';
  await signIn(ownerPhone,'#uploads-open');
  await page.locator('#owner-panel summary').click();
  await page.locator('#invite-phone').fill(contributorPhone);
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
  await page.locator('#phone').fill(contributorPhone);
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
  await page.locator('#web-upload-destination').filter({hasText:/For review in .*Family/}).waitFor();
  const centre=page.locator('#upload-centre');
  const totals=async(unfinished,waiting,approved)=>{
    await page.waitForFunction(expected=>{
      const box=document.querySelector('#upload-centre-counts');
      return !box.hidden&&[...box.querySelectorAll('dd')].map(n=>n.textContent).join(',')===expected;
    },[unfinished,waiting,approved].join(','));
  };
  async function checkJudeUploads(expected,words,open=false){
    await page.locator('[href="#assistant-panel"]').first().click({timeout:5000});
    const dialog=page.locator('#assistant-workspace-dialog');
    await dialog.waitFor({timeout:5000});
    await page.locator('#assistant-private-new.assistant-private-start--empty:enabled').waitFor({timeout:5000});
    const reads=centreReads.length,offset=requests.length;
    const prompt=page.locator('[data-assistant-prompt="uploads"]'),text=page.locator('#assistant-text');
    await prompt.waitFor({timeout:5000});
    if(words)await text.fill(words);
    else{
      await prompt.click({timeout:5000});
      assert.equal(await text.inputValue(),'My uploads');
      assert.equal(centreReads.length,reads,'a suggestion waits for an explicit request');
    }
    await page.locator('#assistant-send').click({timeout:5000});
    const summary=page.locator('#assistant-personal[open]'),action=summary.locator('#assistant-personal-uploads');
    await action.waitFor({timeout:5000});
    assert.deepEqual(centreReads.slice(reads),['?centre_for=family-a&view=counts']);
    assert.deepEqual(requests.slice(offset).filter(([method])=>method!=='GET'),[],'no chat turn, acknowledgement or other write');
    assert.deepEqual(await summary.locator('dd').allTextContents(),expected.map(String));
    assert.match(await summary.locator('#assistant-personal-note').innerText(),expected[2]?/still be processing/:
      expected[1]?/item in review/:/No uploads here yet/);
    assert.equal(await text.inputValue(),'');
    assert.equal(await summary.locator('#assistant-personal-save').isHidden(),true);
    assert.doesNotMatch(await summary.innerText(),/\.heic|\.mp4|synthetic|invited relative/i);
    if(open){
      await assertFits(page,summary,'Jude uploads');
      await summary.screenshot({path:path.join(artifacts,'jude-uploads.png')});
      await action.click();
      await page.locator('#my-uploads-panel[open]').waitFor({timeout:5000});
      assert.equal(await dialog.isVisible(),false);
    }else{
      await page.locator('#assistant-personal-cancel').click();
      assert.equal(await summary.count(),0);
      await page.locator('#assistant-workspace-close').click();
    }
    console.log('Jude scoped upload counts',expected,'open',open);
  }
  await totals(0,0,0);
  if(judeUploads)await checkJudeUploads([0,0,0]);
  await assertFits(page,centre,'New contributor upload centre');
  const picker=page.locator('#web-upload-file');
  const photoFile={name:'IMG_1188.HEIC',mimeType:'image/heic',buffer:Buffer.from(fixture.heic,'base64')};
  const movieFile={name:'IMG_1189.MP4',mimeType:'video/mp4',buffer:Buffer.from(fixture.mp4,'base64')};
  await picker.setInputFiles(photoFile);
  await picker.setInputFiles(movieFile);
  assert.deepEqual(await page.locator('.upload-queue-name').allTextContents(),['IMG_1188.HEIC','IMG_1189.MP4']);
  const preview=page.locator('#picked-preview');
  await page.locator('.upload-pick-preview').last().tap();
  const clip=preview.locator('video');
  await clip.waitFor({timeout:5000});
  assert.ok(await clip.evaluate(el=>el.controls&&el.paused&&el.playsInline&&el.src.startsWith('blob:')));
  await clip.evaluate(async el=>{el.muted=true;await el.play();});
  await page.waitForFunction(()=>document.querySelector('#picked-preview video')?.currentTime>0);
  await clip.evaluate(el=>el.pause());
  await page.screenshot({path:path.join(artifacts,'local-movie-preview.png')});
  const url=await clip.evaluate(el=>el.src);
  await preview.locator('#picked-previous').tap();
  assert.equal(await clip.count(),0);
  assert.equal(await page.evaluate(async src=>{
    const player=document.createElement('video');
    return new Promise(resolve=>{
      player.onloadedmetadata=()=>resolve(false);
      player.onerror=()=>resolve(true);
      player.src=src;
    });
  },url),true,'leaving the local video releases its URL');
  await preview.locator('#picked-close').tap();
  assert.equal(await preview.locator('video,canvas').count(),0);
  assert.deepEqual(await page.locator('.upload-queue-name').allTextContents(),['IMG_1188.HEIC','IMG_1189.MP4']);
  assert.equal(requests.filter(([,url])=>url.startsWith('/upload-sessions')).length,0);
  await page.locator('#web-upload-upload').screenshot({path:path.join(artifacts,'phone-selection.png')});
  if(resumeMixed)await page.evaluate(()=>localStorage.setItem('fixture.resume-control','present'));
  await page.locator('#web-upload-send').click();
  if(resumeMixed){
    await page.locator('#auth').waitFor({timeout:15000});
    assert(interrupted&&requests.some(([method,url,status])=>status===401&&(beforeCreate?
      method==='POST'&&url==='/upload-sessions':method==='PUT'&&url.startsWith('/upload-sessions/'))));
    assert.equal(receipts.length,1);
    assert.equal(sessions.length,beforeCreate?1:2);
    assert.equal(await page.locator('.upload-queue-name').count(),0);
    if(beforeCreate){
      // Complete owner review before the contributor returns. Incoming-only
      // deduplication can no longer hide a second submission of the first file.
      const id=receipts[0].asset_id;
      await signIn(ownerPhone,'#uploads-open');
      await page.locator('#uploads-open').click();
      await page.locator('.upload-card[data-upload-id="'+id+'"] button.primary').click();
      await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
      await page.locator('#upload-review-approve').click();
      await page.waitForFunction(asset=>document.querySelector(
        '#grid .asset[data-asset-id="'+asset+'"] .asset-open img')?.naturalWidth>0,id);
      assert.equal(posts,1);
      await page.locator('#logout').click();
      await page.locator('#auth').waitFor();
    }
    // Cover a device that loses local state regardless of whether this
    // particular WebKit version clears origin storage with its last cookie.
    if(beforeCreate||webkit&&!reverse)await page.evaluate(()=>localStorage.clear());
    // Restore precisely one genuine pointer even on browsers that purged both.
    if(reverse)await page.evaluate(pointer=>{
      localStorage.setItem('photohouse.upload.v1',JSON.stringify([pointer]));
    },videoPointer);
    const pointers=await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1'));
    const retained=reverse||await page.evaluate(()=>localStorage.getItem('fixture.resume-control')==='present');
    console.log('Storage after expiry',JSON.stringify({retained,restoredVideo:reverse,pointers:JSON.parse(pointers||'[]').length}));
    if(retained){
      assert.ok(pointers,'the interrupted transfer must keep its opaque retry keys when storage survives');
      assert.equal(JSON.parse(pointers).length,reverse?1:2);
      assert.ok(!pointers.includes('IMG_118')&&!pointers.includes('family-a'));
      for(const {request,response} of sessions){
        assert(!pointers.includes(request.sha256)&&!pointers.includes(response.upload_id));
      }
    }else{
      assert.equal(pointers,null,'the browser purged both the control and the retry keys');
    }
    await page.reload();
    await setLanguage(beforeCreate?'zh-CN':'en');
    await signIn(contributorPhone,'#my-uploads-open');
    await page.locator('#my-uploads-open').click();
    if(beforeCreate||reverse){
      if(beforeCreate)await totals(0,0,1);
      else await totals(1,1,0);
      const form=page.locator('#web-upload-upload'),status=page.locator('#web-upload-status');
      const rejoin=page.locator('#web-upload-rejoin');
      if(beforeCreate){
        // A mistaken first pick must remain editable, without canceling
        // or sending anything. Also exercise conflicting and bad server replies.
        await picker.setInputFiles(movieFile);
        await rejoin.click();
        await status.filter({hasText:/未找到|无法确定/}).waitFor({timeout:5000});
        assert.deepEqual(resumeChecks,[null]);
        assert.ok(await page.locator('#web-upload-clear').isVisible(),'allow correcting the selection immediately');
        await page.locator('#web-upload-clear').click();
      }
      await picker.setInputFiles(reverse?[movieFile,photoFile]:[photoFile,movieFile]);
      await rejoin.waitFor();
      assert.equal(resumeChecks.length,beforeCreate?1:0);
      if(reverse){
        assert.equal(JSON.parse(pointers)[0].requestId,sessions[1].request.request_id);
      }else{
        for(const kind of ['ambiguous','malformed','old']){
          recoveryFault=kind;
          await rejoin.click();
          await status.filter({hasText:/无法确定|无法核对/}).waitFor({timeout:5000});
          await rejoin.waitFor({timeout:5000});
          assert.equal(sessions.length,1);
          assert.equal(acceptedChunks.length,1);
          assert.equal(receipts.length,1);
          assert(!requests.some(([method])=>method==='DELETE'));
        }
        recoveryFault='later-conflict';
        await rejoin.click();
        await status.filter({hasText:/无法确定/}).waitFor({timeout:6000});
        await page.locator('#web-upload-cancel').click();
        await status.filter({hasText:/已停止本批/}).waitFor({timeout:5000});
        assert.equal(sessions.length,2);
        assert.deepEqual(sessions[1].request,sessions[0].request);
        assert.equal(sessions[1].response.asset_id,receipts[0].asset_id);
        assert.equal(acceptedChunks.length,1);
        assert.equal(receipts.length,1);
        assert(!requests.some(([method])=>method==='DELETE'));
        assert.equal(resumeChecks.length,2);
        recoveryFault=null;
        await totals(0,0,1);
        await picker.setInputFiles([photoFile,movieFile]);
        await rejoin.waitFor();
      }
      await assertFits(page,form,'Rejoin controls');
      await form.screenshot({path:path.join(artifacts,'rejoin-options.png')});
      await rejoin.click();
      await status.filter({hasText:/已有 1 个回执|1 already received/}).waitFor({timeout:15000});
      if(beforeCreate)await totals(0,1,1);
      else await totals(0,2,0);
      const [photo,film]=[sessions[0],beforeCreate?sessions[3]:sessions[1]];
      const first=reverse?film:photo;
      const match={batch:first.request.batch,request_id:first.request.request_id};
      assert.deepEqual(resumeChecks,beforeCreate?[null,match,match]:[match]);
      assert.equal(sessions.length,4);
      assert.equal(sessions[beforeCreate?2:3].response.asset_id,receipts[0].asset_id);
      if(reverse){
        assert.deepEqual(sessions[2].request,film.request);
        assert.equal(sessions[2].response.offset,chunkBytes);
      }
      assert.ok(sessions.every(item=>item.request.batch===photo.request.batch));
      assert.equal(receipts.length,2);
      assert.notEqual(receipts[0].asset_id,receipts[1].asset_id);
      assert.deepEqual(acceptedChunks,[[photo.response.upload_id,0,photoFile.buffer.length],
        [film.response.upload_id,0,chunkBytes],[film.response.upload_id,chunkBytes,movieFile.buffer.length-chunkBytes]]);
      assert.equal(await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1')),null);
      await form.screenshot({path:path.join(artifacts,'rejoin-finished.png')});
      assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);assert.deepEqual(deliveries,[]);
      console.log('PASS',JSON.stringify({engine:engine.name(),beforeCreate,reverse,approved:posts,
        receipts:receipts.length,accepted:acceptedChunks.map(([,offset,size])=>[offset,size]),unfinished:0,
        attemptsBlocked:beforeCreate?5:0,session401:true,deliveryCalls:deliveries.length}));
      return;
    }
    await totals(1,1,0);
    await page.locator('#upload-centre-resume').filter({hasText:/Resume earlier batch/}).waitFor();
    assert.match(await page.locator('#upload-centre-files').innerText(),/KiB left in this file/);
    if(retained)await page.locator('#web-upload-recovery').filter({hasText:/earlier upload/}).waitFor();
    assert.equal(await page.locator('.upload-queue-name').count(),0);
    await centre.screenshot({path:path.join(artifacts,'resume-mixed.png')});
    await page.locator('#web-upload-upload').screenshot({path:path.join(artifacts,'resume-instructions.png')});
    await picker.setInputFiles([photoFile,movieFile]);
    assert.equal(sessions.length,2,'the contributor must send the selection explicitly');
    assert.equal(resumeChecks.length,0,'no file lookups during login, page load or selection');
    await page.locator('#web-upload-rejoin-guide').filter({hasText:/past 7 days/}).waitFor();
    await page.locator('#web-upload-upload').screenshot({path:path.join(artifacts,'resume-choice.png')});
    await page.locator(retained?'#web-upload-send':'#web-upload-rejoin').click();
    await page.locator('#web-upload-pause').waitFor({state:'hidden',timeout:15000});
    console.log('Retry results',JSON.stringify({sessionCount:sessions.length,completed:receipts.length,
      matchingRequests:sessions.slice(2).map((s,i)=>s.request.request_id===sessions[i].request.request_id),
      confirmedOffsets:sessions.slice(2).map(s=>s.response.offset),acceptedChunks:acceptedChunks.length}));
    assert.equal(acceptedChunks.length,3,'reselecting this batch must not upload prior bytes again');
    assert.deepEqual(resumeChecks,retained?[]:sessions.slice(0,1).map(({request:{batch,request_id}})=>({batch,request_id})));
  }
  await page.locator('#web-upload-status').filter({hasText:resumeMixed?'1 already received':'2 received for review'}).waitFor();
  await totals(0,2,0);
  if(judeUploads)await checkJudeUploads([0,2,0],'我的上传都成功了吗？');
  if(resumeMixed){
    assert.equal(sessions.length,4);
    assert.deepEqual(sessions.slice(2).map(s=>s.request),sessions.slice(0,2).map(s=>s.request));
    assert.equal(sessions[2].response.asset_id,receipts[0].asset_id);
    assert.equal(sessions[3].response.offset,chunkBytes);
    const [picture,film]=sessions.map(s=>s.response.upload_id);
    assert.deepEqual(acceptedChunks,[[picture,0,photoFile.buffer.length],[film,0,chunkBytes],
      [film,chunkBytes,movieFile.buffer.length-chunkBytes]]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1')),null);
    console.log('PASS HEIC receipt reused and MP4 resumed at 4 MiB after a real 401, reload and sign-in. No repeated bytes.');
  }
  const updates=page.locator('#upload-updates');
  const bell=updates.locator('#upload-updates-toggle');
  const markPage=updates.locator('#upload-updates-read');
  const updateFor=id=>updates.locator('li[data-asset="'+id+'"]');
  assert.ok(await updates.isHidden(),'pending uploads produce no approval notification');
  await centre.screenshot({path:path.join(artifacts,'centre-review.png')});
  assert.equal(receipts.length,2);
  const [heic,video]=receipts,heicAsset=heic.asset_id;
  assert.match(heicAsset,/^[1-9][0-9]*$/);
  assert.match(video.asset_id,/^[1-9][0-9]*$/);
  assert.notEqual(heicAsset,video.asset_id);
  const receipt=id=>page.locator(`#my-uploads-list .receipt-card[data-asset="${id}"]`);
  const pick=id=>receipt(id).locator('input.receipt-story-pick');
  const uploadStoryPicks=page.locator('#upload-story-picks');
  const guide=page.locator('#story-workspace');
  const reader=page.locator('#story-reader');
  for(const id of [heicAsset,video.asset_id]){
    const pendingReceipt=receipt(id).locator('.receipt-state').filter({hasText:'awaiting owner review'});
    await pendingReceipt.waitFor();
    assert.equal(await pick(id).count(),0,`pending upload ${id} offers no story pick`);
  }
  assert.equal(await uploadStoryPicks.isVisible(),false);
  const pendingPhoto=receipt(heicAsset);
  const toggleNames=page.locator('#my-uploads-filenames');
  await toggleNames.waitFor();
  assert.ok(!await toggleNames.isChecked());
  assert.doesNotMatch(await page.locator('#my-uploads-list').textContent(),/IMG_118[89]/);
  await toggleNames.check();
  assert.equal(await pendingPhoto.locator('.receipt-local-file bdi').innerText(),'IMG_1188.HEIC');
  assert.equal(await receipt(video.asset_id).locator('.receipt-local-file bdi').innerText(),'IMG_1189.MP4');
  assert.equal(await pendingPhoto.locator('.receipt-local-file small').innerText(),'File 1 of 2');
  assert.ok(!await page.evaluate(()=>/IMG_118[89]/.test(JSON.stringify([localStorage,sessionStorage]))));
  await page.locator('#my-uploads-name-toggle').evaluate(el=>el.scrollIntoView({block:'start'}));
  await page.screenshot({path:path.join(artifacts,'named-receipts.png')});
  await toggleNames.uncheck();
  assert.doesNotMatch(await page.locator('#my-uploads-list').textContent(),/IMG_118[89]/);
  await toggleNames.check();
  const noteRead=page.waitForResponse(res=>new URL(res.url()).pathname==='/upload-annotations');
  await pendingPhoto.locator('.annotation-open').click();
  assert.equal((await noteRead).status(),200,'the browser upload belongs to this library for Family notes');
  const batchNote='The cousins met at the lakeside picnic.';
  await pendingPhoto.getByLabel('Write a note').fill(batchNote);
  await pendingPhoto.getByRole('button',{name:'Save note',exact:true}).click();
  await pendingPhoto.getByText(batchNote).waitFor();
  await pendingPhoto.locator('.annotation-dialog-heading button').click();
  for(const item of receipts){
    assert.equal(item.destination_library_id,'family-a');
    assert.equal(item.approval_state,'awaiting_review');
  }
  assert.equal(await guide.isVisible(),false);
  assert.equal(await reader.isVisible(),false);
  assert.equal(storyCalls('POST','/uploads/story-selection').length,0);
  assert.equal(storyCalls('POST','/story-workspace/preview').length,0);
  assert.equal(storyCalls('POST','/memory-stories').length,0);
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor({state:'visible'});
  assert.ok(!await toggleNames.isChecked());
  assert.deepEqual(await centre.locator('dd').allTextContents(),['','','']);
  assert.doesNotMatch(await page.locator('body').textContent(),/IMG_118[89]/);
  await signIn(ownerPhone,'#uploads-open');
  assert.equal(await page.locator('#invitation-welcome').isHidden(),true);
  await page.locator('#uploads-open').click();
  const photo=page.locator('.upload-card[data-upload-id="'+heicAsset+'"]');
  await photo.filter({hasText:'Invited relative'}).locator('button.primary').click();
  await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
  await page.screenshot({path:path.join(artifacts,'phone-heic-review.png')});
  assert.ok(await page.locator('#upload-review-notes').isVisible());
  const readsBefore=requests.filter(([,url])=>url==='/upload-annotations').length;
  assert.equal(await page.locator('#upload-review-notes-list').textContent(),'');
  await page.locator('#upload-review-notes summary').click();
  const reviewerNotes=page.locator('#upload-review-notes-list');
  await reviewerNotes.getByText(batchNote).waitFor();
  assert.equal(requests.filter(([,url])=>url==='/upload-annotations').length,readsBefore+1);
  assert.equal(await reviewerNotes.locator('button,textarea,input').count(),0,'approval view is read-only');
  const priorSize=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  const reviewDialog=page.locator('#upload-review-dialog');
  await screenshotLargeText(page,reviewDialog,'owner-review-family-note-150.png','owner review with notes at 150% text');
  await page.setViewportSize(priorSize);
  await page.locator('#upload-review-dialog').screenshot({path:path.join(artifacts,'owner-review-family-note.png')});
  await page.locator('#upload-review-notes summary').click();
  await page.waitForFunction(()=>!document.getElementById('upload-review-notes-list').childElementCount);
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
  const clipPath='/admin/uploads/'+video.asset_id+'/preview';
  const reviewStage=reviewDialog.locator('#upload-review-preview');
  const previewButton=reviewStage.getByRole('button',{name:'Preview video'});
  const reviewPlayer=reviewStage.locator('video');
  assert.equal(await reviewPlayer.count(),0);
  assert.equal(requests.filter(([,path])=>path===clipPath).length,0,'no speculative decode in list or dialog');
  assert.equal(posts,1);
  await previewButton.focus();
  await page.keyboard.press('Enter');
  if(process.env.PHOTOHOUSE_TEST_FFMPEG){
    await page.waitForFunction(()=>document.querySelector('#upload-review-preview video')?.videoWidth>0);
    assert.ok(await reviewPlayer.evaluate(v=>v.paused&&v.muted&&v.controls&&v.playsInline&&
      !v.autoplay&&v.src.startsWith('blob:')&&v.videoWidth<=640&&v.videoHeight<=640));
    assert.equal(requests.filter(([,path,status])=>path===clipPath&&status===200).length,1);
    await reviewPlayer.evaluate(v=>v.play());
    await page.waitForFunction(()=>document.querySelector('#upload-review-preview video')?.currentTime>0);
    await reviewPlayer.evaluate(v=>v.pause());
    assert.ok(await reviewPlayer.evaluate(v=>Number.isFinite(v.duration)&&v.duration>0&&v.duration<=4.1));
    await reviewStage.getByText(/^Silent preview · [0-9.]+ s$/).waitFor();
    await page.screenshot({path:path.join(artifacts,'video-review-desktop.png')});
    await page.setViewportSize({width:390,height:844});
    await assertFits(page,reviewDialog,'Private video preview');
    await page.screenshot({path:path.join(artifacts,'video-review-phone.png')});
    await screenshotLargeText(page,reviewDialog,'video-review-large.png','Large private preview',async()=>{
      await page.locator('#upload-review-cancel').focus();
      // The macOS WebKit test browser uses Option-Tab to include buttons.
      await page.keyboard.press(webkit&&process.platform==='darwin'?'Alt+Tab':'Tab');
      await page.waitForFunction(()=>{
        const approve=document.querySelector('#upload-review-approve');
        const rect=approve.getBoundingClientRect(),dialog=approve.closest('dialog').getBoundingClientRect();
        return document.activeElement===approve&&rect.top>=dialog.top&&rect.bottom<=dialog.bottom;
      });
      await page.screenshot({path:path.join(artifacts,'video-review-large-actions.png')});
      await page.keyboard.press(webkit&&process.platform==='darwin'?'Alt+Shift+Tab':'Shift+Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'upload-review-cancel');
    });
    const previewURL=await reviewPlayer.evaluate(v=>v.src);
    await page.locator('#upload-review-close').tap();
    await reviewDialog.waitFor({state:'hidden'});
    assert.equal(await reviewPlayer.count(),0);
    assert.equal(await page.evaluate(src=>new Promise(resolve=>{
      const v=document.createElement('video');
      v.onerror=()=>resolve(true);v.onloadeddata=()=>resolve(false);v.src=src;
    }),previewURL),true,'leaving review revokes playback');
    await card.locator('button.primary').click();
    await previewButton.waitFor();
    assert.equal(await reviewPlayer.count(),0);
    await previewButton.tap();
    await page.waitForFunction(()=>document.querySelector('#upload-review-preview video')?.videoWidth>0);
    await page.setViewportSize({width:1280,height:900});
  }else{
    await reviewStage.getByText(/couldn’t be previewed/).waitFor();
    assert.equal(await reviewPlayer.count(),0);
    assert.equal(requests.filter(([,path,status])=>path===clipPath&&status===503).length,1);
  }
  assert.equal(posts,1,'preview never approves the pending upload');
  assert.ok(!requests.some(([,url])=>url==='/assets/'+video.asset_id+'/media'));
  await page.locator('#upload-review-approve').click();
  await page.locator('#upload-review-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(id=>document.activeElement?.matches(
    `#grid .asset[data-asset-id="${id}"] .asset-open`),video.asset_id);
  assert.equal(posts,2);
  assert.equal(await page.locator('video').count(),0);
  assert.ok(await updates.isHidden(),'the approver cannot see another member’s updates');

  if(ownerPlayback){
    await rpc({command:'set-fixture-video-stopped',asset:video.asset_id});
    const before=requests.length;
    const stopped=page.locator('#stopped-videos'),row=stopped.locator('li'),check=stopped.locator('#stopped-videos-refresh');
    const open=stopped.locator('summary'),status=stopped.locator('#stopped-videos-status');
    const number='Video '+video.asset_id;
    const inbox=page.locator('#uploads-panel'),inboxRefresh=page.locator('#uploads-refresh');
    await page.setViewportSize({width:390,height:844});
    await page.locator('#uploads-open').click();
    await inboxRefresh.click();
    await open.waitFor();
    const inboxIDs=()=>inbox.locator('.upload-card').evaluateAll(cards=>cards.map(card=>card.dataset.uploadId));
    const pendingIDs=await inboxIDs();
    assert.ok(pendingIDs.length&&!pendingIDs.includes(String(video.asset_id)));
    assert.equal(playbackReads.length,0,'no extra request in the approval inbox');
    await open.tap();
    await row.getByText(number,{exact:true}).waitFor();
    assert.deepEqual(playbackReads,[['GET','family-a',1,200]]);
    assert.equal(await row.count(),1);
    assert.match(await row.locator('time').getAttribute('datetime'),/Z$/);
    assert.ok(await stopped.getByText(/No need to upload again/).isVisible());
    assert.equal(await stopped.locator('video,img,a').count(),0);
    assert.deepEqual(await inboxIDs(),pendingIDs,'unrelated reviews remain separate');
    assert.ok(await updates.isHidden());
    await assertFits(page,stopped,'Owner playback status in English');
    await stopped.screenshot({path:path.join(artifacts,'owner-video-en.png')});
    await page.setViewportSize({width:320,height:720});
    await stopped.evaluate(node=>node.scrollIntoView({block:'start'}));
    await screenshotLargeText(page,stopped,'owner-video-en-large.png','Owner playback status at 320px and 150%');
    for(const fault of ['busy','malformed']){
      playbackFault=fault;
      const pendingResponse=page.waitForResponse(r=>new URL(r.url()).searchParams.get('playback')==='stopped');
      await check.tap();await pendingResponse;
      await status.filter({hasText:/Couldn’t check video status/}).waitFor();
      assert.equal(await row.count(),0);
      assert.doesNotMatch(await stopped.innerText(),/synthetic private detail|No playback failures/);
      assert.ok(await inboxRefresh.isEnabled());
    }
    playbackFault='paged';
    await check.tap();
    await row.getByText('Video 899',{exact:true}).waitFor();
    assert.equal(await row.count(),10);
    await assertFits(page,stopped,'Playback failure paging on a narrow phone');
    playbackFault=null;
    await stopped.getByRole('button',{name:'Next',exact:true}).tap();
    await row.getByText(number,{exact:true}).waitFor();
    assert.deepEqual(playbackReads.slice(-2).map(r=>r[2]),[2,1],'empty last page goes back to the first');
    assert.equal(await check.textContent(),'Check playback again');
    const response=page.waitForResponse(r=>new URL(r.url()).searchParams.get('playback')==='stopped');
    let release,timer;
    const arrived=new Promise((resolve,reject)=>{
      lateReply={arrived:resolve,wait:new Promise(done=>{release=done;})};
      timer=setTimeout(()=>reject(new Error('No playback status request')),10000);
    });
    try{
      await check.tap();await arrived;
      await inbox.locator(':scope > summary').tap();
      await page.waitForFunction(()=>document.querySelector('#stopped-videos').hidden);
    }finally{clearTimeout(timer);release();lateReply=null;}
    await (await response).finished();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await row.count(),0,'a late reply cannot restore a closed review');
    assert.equal(await status.textContent(),'');
    oldInbox=true;
    const inboxResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/admin/uploads');
    await page.locator('#uploads-open').click();
    assert.equal((await inboxResponse).headers()['x-photohouse-playback-review'],undefined);
    await page.waitForFunction(count=>document.querySelectorAll('#uploads-list .upload-card').length===count,pendingIDs.length);
    assert.deepEqual(await inboxIDs(),pendingIDs);
    assert.ok(await stopped.isHidden(),'older API keeps the ordinary approval inbox');
    oldInbox=false;
    await setLanguage('zh-CN');
    await page.locator('#uploads-open').click();
    await inboxRefresh.tap();
    await open.tap();
    await row.getByText('视频 '+video.asset_id,{exact:true}).waitFor();
    await stopped.getByText(/原视频已保存/).waitFor();
    assert.equal(await check.textContent(),'重新检查播放状态');
    await assertFits(page,stopped,'Chinese owner video status');
    await stopped.screenshot({path:path.join(artifacts,'owner-video-zh.png')});
    await rpc({command:'clear-fixture-video-stopped'});
    if(automatic){
      await check.tap();
      await status.filter({hasText:'暂未发现播放准备失败的视频'}).waitFor();
      assert.equal(await row.count(),0,'cleared failure no longer displayed');
      await rpc({command:'set-fixture-video-stopped',asset:video.asset_id});
      await check.tap();
      await row.getByText('视频 '+video.asset_id,{exact:true}).waitFor();
    }
    assert.equal(posts,2);
    assert.ok(requests.slice(before).every(([method])=>method==='GET'||method==='HEAD'));
    assert.ok(playbackReads.every(([method,library,,code])=>method==='GET'&&library==='family-a'&&code===200));
    await page.locator('#logout').click();
    await page.locator('#auth').waitFor();
    assert.equal(await row.count(),0);
    assert.ok(await stopped.isHidden());
    if(automatic)await rpc({command:'clear-fixture-video-stopped'});
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);assert.deepEqual(deliveries,[]);
    console.log('PASS',JSON.stringify({engine:engine.name(),ownerPlayback,automatic,reads:playbackReads.length,
      approvals:posts,extraWrites:0,deliveryCalls:deliveries.length}));
    return;
  }

  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.clock.install();
  const fallbackStart=noticeRequests.length;
  oldNoticeServer=true;
  await signIn(contributorPhone,'#my-uploads-open');
  assert.equal(await page.locator('#owner-panel').isVisible(),false);
  await bell.filter({hasText:'2 approved'}).waitFor();
  oldNoticeServer=false;
  assert.deepEqual(noticeRequests.slice(fallbackStart,fallbackStart+2),[['2',400],[null,200]]);
  if(judeUploads)await checkJudeUploads([0,0,2],'Where can I see what I uploaded?',true);
  else await page.locator('#my-uploads-open').click();
  await page.locator('#upload-updates-jump').filter({hasText:'2 approved'}).tap();
  assert.equal(await bell.getAttribute('aria-expanded'),'true');
  const photoUpdate=updateFor(heicAsset),videoUpdate=updateFor(video.asset_id);
  await photoUpdate.filter({hasText:'Photo approved'}).waitFor();
  await videoUpdate.filter({hasText:'Video approved'}).waitFor();
  assert.equal(await updates.locator('li button').count(),0,'old server approval alone offers no media actions');
  await markPage.tap();
  await bell.filter({hasText:'All read'}).waitFor();
  assert.ok(await page.locator('#upload-updates-jump').isHidden());
  // A new session with the on-demand capability can open just this photo.
  // It does not complete its pending job, offer a video or generate a new dot.
  await page.reload();
  await bell.filter({hasText:'All read'}).waitFor();
  await bell.tap();
  const previewNow=photoUpdate.getByRole('button',{name:'Preview now · Photo '+heicAsset,exact:true});
  await previewNow.waitFor();
  assert.equal(await videoUpdate.locator('button').count(),0);
  assert.equal(await photoUpdate.getAttribute('data-stage'),'approved');
  await assertFits(page,updates,'On-demand photo at 390px');
  await updates.screenshot({path:path.join(artifacts,'updates-now-phone.png')});
  await screenshotLargeText(page,updates,'updates-now-large.png','Preview button at 150%');
  const startPreview=requests.length;
  await previewNow.tap();
  await page.waitForFunction(id=>{
    const image=document.querySelector('#viewer-media .viewer-surface img');
    return image?.naturalWidth===512&&new URL(image.src).pathname==='/assets/'+id+'/thumbnail'&&
      new URL(image.src).searchParams.get('size')==='256';
  },heicAsset);
  assert.ok(await page.locator('#viewer-sequence').isHidden());
  assert.deepEqual(requests.slice(startPreview).filter(([,url])=>url==='/assets/'+heicAsset+'/thumbnail')
    .map(([method])=>method),['GET'],'one thumbnail read with no speculative HEAD');
  assert.ok(requests.slice(startPreview).every(([method,url])=>
    ['HEAD','GET'].includes(method)&&!url.endsWith('/media')&&!url.endsWith('/playback')));
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  await setLanguage('zh-CN');
  if(await bell.getAttribute('aria-expanded')==='false')await bell.tap();
  const previewZh=photoUpdate.getByRole('button',{name:'立即预览 · 照片 '+heicAsset,exact:true});
  await previewZh.waitFor();
  await page.setViewportSize({width:1200,height:840});
  await assertFits(page,updates,'On-demand photo at 1200px');
  await updates.screenshot({path:path.join(artifacts,'updates-now-desktop-zh.png')});
  await previewZh.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#viewer-media img')?.naturalWidth===512);
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:844});
  await setLanguage('en');
  if(await bell.getAttribute('aria-expanded')==='false')await bell.tap();
  await previewNow.waitFor();
  assert.equal(await updates.locator('li.unread').count(),0);
  console.log('PASS on-demand HEIC preview from an approved update by touch and keyboard, independent of readiness');
  await rpc({command:'prepare-fixture-photo',asset:heicAsset});
  await page.clock.fastForward(61000);
  await photoUpdate.filter({hasText:'Photo ready to view'}).waitFor({timeout:8000});
  assert.equal(await updates.locator('li.unread').count(),1);
  assert.equal(await videoUpdate.locator('button').count(),0);
  await assertFits(page,updates,'Upload updates at 390px');
  await updates.screenshot({path:path.join(artifacts,'updates-photo-en.png')});
  await screenshotLargeText(page,updates,'updates-photo-large.png','Upload updates at 150%');
  await photoUpdate.getByRole('button',{name:/Open photo/}).tap();
  await page.waitForFunction(()=>{
    const image=document.querySelector('#viewer-media img');
    return image?.naturalWidth===720&&new URL(image.src).searchParams.get('size')==='1024';
  });
  assert.ok((await page.locator('#viewer-title').textContent()).includes(heicAsset));
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  await markPage.tap();
  await bell.filter({hasText:'All read'}).waitFor();
  await setLanguage('zh-CN');
  await page.reload();
  await bell.filter({hasText:'本页已读'}).waitFor();
  await bell.tap();
  await rpc({command:'set-fixture-video-stopped',asset:video.asset_id});
  await page.locator('#upload-updates-refresh').tap();
  await videoUpdate.getByText('视频已通过审核，播放准备已停止',{exact:true}).waitFor();
  assert.ok(await videoUpdate.getByText(/视频已保存/).isVisible());
  assert.equal(await videoUpdate.getByRole('button',{name:/播放视频/}).count(),0);
  assert.ok(await videoUpdate.evaluate(el=>el.classList.contains('unread')));
  await assertFits(page,updates,'Stopped playback in Chinese at 390px');
  await updates.screenshot({path:path.join(artifacts,'updates-video-stopped-zh.png')});
  await setLanguage('en');
  await bell.filter({hasText:'Playback needs attention (1)'}).waitFor();
  if(await bell.getAttribute('aria-expanded')==='false')await bell.tap();
  await videoUpdate.getByText('Video approved · Playback preparation stopped',{exact:true}).waitFor();
  assert.ok(await videoUpdate.getByText(/Your upload is saved/).isVisible());
  const checkPlayback=videoUpdate.getByRole('button',{name:/Check playback again/});
  const beforeCheck=requests.length;
  const playbackCheck=page.waitForResponse(response=>new URL(response.url()).searchParams.get('version')==='2'&&
    new URL(response.url()).searchParams.has('updates_for'));
  await checkPlayback.tap();
  assert.equal((await playbackCheck).request().method(),'GET');
  await page.waitForFunction(()=>document.querySelector('#upload-updates')?.getAttribute('aria-busy')!=='true');
  assert.ok(requests.slice(beforeCheck).every(([method])=>method==='GET'||method==='HEAD'));
  assert.equal(await videoUpdate.getByRole('button',{name:/Play video/}).count(),0);
  await screenshotLargeText(page,updates,'updates-video-stopped-en-150.png','Stopped playback in English at 150%');
  await markPage.tap();
  await bell.filter({hasText:'All read'}).waitFor();
  await rpc({command:'clear-fixture-video-stopped'});
  await page.locator('#upload-updates-refresh').tap();
  await videoUpdate.getByText('Video approved · Playback pending',{exact:true}).waitFor();
  // On some WebKit profiles expiring the last cookie clears all site storage.
  // Use an independent control to distinguish a browser purge from an app bug.
  await page.evaluate(()=>localStorage.setItem('fixture.storage-control','present'));
  console.log('PASS approval and prepared photo notification after a foreground check');
  if(judeUploads)await page.evaluate(()=>{
    // Deliver the real preparation response between pressing and releasing
    // Family notes. The progress shortcut lives above these receipts.
    const original=window.fetch;
    window.fetch=async(path,options)=>{
      if(!String(path).startsWith('/upload-preparation?'))return original(path,options);
      window.fetch=original;
      const response=await original(path,options);
      await response.clone().arrayBuffer();
      await new Promise(resolve=>{window.finishPreparation=resolve;});
      return response;
    };
  });
  await page.locator('#my-uploads-open').click();
  await totals(0,0,2);
  for(const id of [heicAsset,video.asset_id]){
    await receipt(id).locator('.receipt-state').filter({hasText:'Added to a library'}).waitFor();
    await pick(id).waitFor();
    assert.ok(await pick(id).evaluate(node=>[...node.labels].some(label=>
      label.getClientRects().length>0&&label.textContent.trim())),`approved receipt ${id} has an on-screen checkbox label`);
  }
  assert.equal(await uploadStoryPicks.isVisible(),false);
  const receiptOrder=await page.locator('#my-uploads-list .receipt-card').evaluateAll(nodes=>nodes.map(node=>node.dataset.asset));
  const videoReceipt=receipt(video.asset_id);
  const familyNotes=videoReceipt.locator('.annotation-open');
  if(judeUploads){
    await page.waitForFunction(()=>!!window.finishPreparation,null,{timeout:5000});
    await familyNotes.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
    const bounds=await familyNotes.boundingBox();
    const x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    const hit=()=>familyNotes.evaluate((n,[x,y])=>n.contains(document.elementFromPoint(x,y)),[x,y]);
    try{
      assert(await hit(),'press the Family notes button');
      await page.evaluate(()=>window.finishPreparation());
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const after=await familyNotes.boundingBox();
      console.log('Family notes position during press',bounds.y,after.y);
      assert(await hit(),'a late preparation response must leave the pressed action under the pointer');
    }finally{await page.mouse.up();}
    await videoReceipt.locator('.annotation-dialog[open]').waitFor({timeout:3000});
    await page.locator('#upload-preparation-jump:not([hidden])').waitFor({state:'attached',timeout:5000});
  }else await familyNotes.click();
  await videoReceipt.getByText(batchNote).waitFor();
  await videoReceipt.locator('.annotation-dialog').screenshot({path:path.join(artifacts,'approved-video-family-note.png')});
  await videoReceipt.locator('.annotation-dialog-heading button').click();
  assert.deepEqual(new Set(receiptOrder),new Set([heicAsset,video.asset_id]));
  // Pick in the reverse of list order so a sort by receipt order cannot pass.
  const ids=receiptOrder.toReversed();
  const expectedItems=ids.map(id=>({id,kind:id===heicAsset?'image':'video'}));
  const pickedIds=()=>page.locator('#upload-story-list li[data-asset]').evaluateAll(nodes=>nodes.map(node=>node.dataset.asset));
  const pagePick=page.locator('#upload-story-page');
  await pagePick.click();
  assert.deepEqual(await pickedIds(),receiptOrder);
  assert.equal(await toggleNames.isVisible(),false,'a new session cannot see names from the last session');
  assert.match(await pagePick.textContent(),/Undo last page selection · 2/);
  await pagePick.evaluate(button=>button.scrollIntoView({block:'center'}));
  await page.screenshot({path:path.join(artifacts,'page-picks.png')});
  await pagePick.click();
  assert.deepEqual(await pickedIds(),[]);
  await pick(ids[0]).check();
  await uploadStoryPicks.waitFor();
  assert.deepEqual(await pickedIds(),[ids[0]]);
  await pagePick.click();
  assert.deepEqual(await pickedIds(),ids,'append remaining receipts after the first manual pick');
  assert.match(await pagePick.textContent(),/Undo last page selection · 1/);
  await pagePick.click();
  assert.deepEqual(await pickedIds(),[ids[0]],'undo preserves the earlier manual pick');
  await page.locator('#upload-story-clear').click();
  await uploadStoryPicks.waitFor({state:'hidden'});
  assert.equal(await pick(ids[0]).isChecked(),false);
  await pick(ids[0]).focus();
  await page.keyboard.press('Space');
  assert.equal(await pick(ids[0]).isChecked(),true);
  await pick(ids[1]).check();
  await uploadStoryPicks.waitFor();
  assert.deepEqual(await pickedIds(),ids);
  assert.equal(storyCalls('POST','/uploads/story-selection').length,0,'picking prepares a local selection');
  assert.equal(storyCalls('POST','/story-workspace/preview').length,0);
  assert.equal(storyCalls('POST','/memory-stories').length,0);
  const myUploads=page.locator('#my-uploads-panel');
  await page.locator('#my-uploads-list').evaluate(el=>el.scrollIntoView({block:'center'}));
  for(const size of await uploadStoryPicks.locator('button').evaluateAll(nodes=>nodes.map(node=>{
    const {width,height}=node.getBoundingClientRect();return Math.min(width,height);
  })))assert.ok(size>=44,'the entire tile is a touch target');
  assert.equal(await uploadStoryPicks.locator('#upload-story-list li button').count(),2);
  await assertFits(page,myUploads,'My uploads at 390px');
  await page.screenshot({path:path.join(artifacts,'upload-story-selection-390.png')});
  await screenshotLargeText(page,myUploads,'upload-story-selection-390-150.png','My uploads at 390px and 150% text');
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#my-uploads-list').evaluate(el=>el.scrollIntoView({block:'center'}));
  await assertFits(page,myUploads,'My uploads at 1200px');
  await page.screenshot({path:path.join(artifacts,'upload-story-selection-1200.png')});
  await page.setViewportSize({width:390,height:844});

  await page.locator('#upload-story-start').click();
  await page.locator('#story-workspace[data-guide-step="frames"]').waitFor();
  const handoffs=storyCalls('POST','/uploads/story-selection');
  assert.equal(handoffs.length,1);
  assert.equal(handoffs[0].status,200);
  assert.deepEqual(handoffs[0].body,{library_id:'family-a',asset_ids:ids});
  assert.deepEqual(handoffs[0].response,{library_id:'family-a',items:expectedItems});
  const checked=page.locator('#story-selection input:checked');
  assert.deepEqual(await checked.evaluateAll(nodes=>nodes.map(node=>node.value)),ids);
  assert.equal(await reader.isVisible(),false);
  assert.equal(await page.locator('#story-save-memory').isVisible(),false);
  assert.equal(storyCalls('POST','/story-workspace/preview').length,0,'starting a story only opens frame selection');
  assert.equal(storyCalls('POST','/memory-stories').length,0);
  const frames=page.locator('#story-selection');
  await frames.locator('.story-poster-missing[data-kind="video"]').waitFor();
  await frames.locator('.story-frame-choice img:visible').first().evaluate(image=>image.decode());
  assert.equal(await frames.locator('.story-poster-missing').count(),1);
  assert.equal(await frames.locator('video').count(),0);
  await assertFits(page,guide,'guided frames at 390px');
  await page.screenshot({path:path.join(artifacts,'upload-story-frames-390.png')});

  await page.locator('#story-guide-next').click();
  await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  const outlines=storyCalls('POST','/story-workspace/preview');
  assert.equal(outlines.length,1,'explicit Next requests the outline');
  assert.equal(outlines[0].status,200);
  assert.equal(outlines[0].body.asset_ids,ids.join(','));
  const title='The paper boat test story';
  const authored='We folded a paper boat, then watched it circle the blue bowl twice.';
  await page.locator('#story-workspace-title').fill(title);
  await page.locator('#story-chapter-editor .story-poster-missing[data-kind="video"]').waitFor();
  const words=page.locator('#story-chapter-editor textarea[maxlength="6000"]').first();
  assert.equal(await words.inputValue(),'');
  await words.fill(authored);
  await page.locator('#story-guide-next').click();
  await page.locator('#story-workspace[data-guide-step="review"]').waitFor();
  const review=page.locator('#story-guide-review');
  await review.getByRole('heading',{name:title,exact:true}).waitFor();
  assert.equal(await review.locator('.story-guide-review-words').first().textContent(),authored);
  await review.locator('.story-poster-missing[data-kind="video"]').waitFor();
  assert.match(await review.locator('p.fine').first().innerText(),/2 moments · 1 chapter$/);
  assert.equal(await review.locator('img:visible').count(),1);
  assert.deepEqual(await review.locator('.story-chapter-strip img').evaluateAll(nodes=>nodes.map(node=>node.alt)),ids);
  assert.equal(await reader.isVisible(),false);
  assert.equal(storyCalls('POST','/story-workspace/preview').length,1,'review uses the explicit outline');
  assert.equal(storyCalls('POST','/memory-stories').length,0,'review does not save');
  await review.locator('.story-chapter-strip').evaluate(el=>el.scrollIntoView({block:'center'}));
  await screenshotLargeText(page,guide,'upload-story-review-390-150.png','guided review at 390px and 150% text');

  await page.locator('#story-save-memory').click();
  await page.locator('#story-workspace:not([data-guide-step])').waitFor();
  const saves=storyCalls('POST','/memory-stories');
  assert.equal(saves.length,1);
  assert.equal(saves[0].status,200);
  const saved=saves[0].response;
  assert.equal(saved.saved,true);
  assert.equal(saved.title,title);
  await page.locator('#story-workspace-close').click();
  await guide.waitFor({state:'hidden'});
  const savedCard=page.locator('.saved-memory-card').filter({hasText:title});
  await savedCard.locator('.saved-memory-cover').click();
  await reader.waitFor();
  const reopens=storyCalls('GET',`/memory-stories/${saved.id}`);
  assert.equal(reopens.length,1);
  assert.equal(reopens[0].status,200);
  assert.equal(reopens[0].library,'family-a');
  const reopened=reopens[0].response;
  assert.equal(reopened.id,saved.id);
  assert.equal(reopened.title,title);
  assert.equal(reopened.saved,true);
  assert.deepEqual(reopened.items.map(({id,kind})=>({id,kind})),expectedItems);
  assert.deepEqual(reopened.chapters.flatMap(chapter=>chapter.asset_ids),ids);
  assert.equal(reopened.chapters[0].narration,authored);
  assert.equal(await page.locator('#story-reader-text').textContent(),authored);
  assert.equal(await reader.locator('video').count(),0,'opening the saved story does not autoplay the video');
  await assertFits(page,reader,'saved story at 390px');
  await page.screenshot({path:path.join(artifacts,'upload-story-reopened-390.png')});
  // Ordinary members of this library can read the saved story, without
  // receiving authorship or any of the contributor's upload history.
  await page.locator('#story-reader-close').click();
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  assert.equal(await page.locator('#upload-story-list li').count(),0);
  await signIn('+12025550102','#my-uploads-open');
  await savedCard.locator('.saved-memory-cover').click();
  await reader.waitFor();
  const shared=storyCalls('GET',`/memory-stories/${saved.id}`).at(-1);
  assert.equal(shared.library,'family-a');
  assert.equal(shared.response.can_edit,false);
  assert.deepEqual(shared.response.chapters.flatMap(chapter=>chapter.asset_ids),ids);
  assert.equal(await page.locator('#story-reader-text').textContent(),authored);
  const clipFrame=reader.locator('#story-reader-frames button[data-kind="video"]');
  await clipFrame.click();
  const playClip=reader.locator('.story-video-open');
  const missingPoster=reader.locator('.story-reader-preview-fallback');
  await missingPoster.waitFor();
  assert.equal(await missingPoster.textContent(),'No video cover available','A missing poster does not mean playback failed.');
  assert.equal(await playClip.textContent(),'Open video');
  const probePath='/assets/'+video.asset_id+'/playback';
  const waiting=page.waitForResponse(r=>new URL(r.url()).pathname===probePath&&r.request().method()==='HEAD');
  await playClip.click();
  await page.locator('#viewer[open]').waitFor();
  const initial=await waiting;
  assert.equal(initial.status(),automatic?404:503,'no prepared copy for this family viewer yet');
  await page.locator('#viewer-media button').waitFor();
  const backToStory=page.locator('#viewer').getByRole('button',{name:'Back to story',exact:true});
  await backToStory.click();
  await page.locator('#viewer').waitFor({state:'hidden'});
  assert.ok(await reader.isVisible(),'closing a video awaiting preparation returns to the same story');
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#story-reader-text').textContent(),authored);
  assert.ok(await playClip.evaluate(el=>el===document.activeElement));
  const prepared=await rpc({command:'prepare-fixture-video',asset:video.asset_id});
  if(automatic)assert.equal(prepared.encoded,true,'real approval to protected playback with a duplicate-free retry');
  const checking=page.waitForResponse(r=>new URL(r.url()).pathname===probePath&&r.request().method()==='HEAD');
  await playClip.click();
  const readback=await checking;
  assert.equal(readback.status(),200);
  assert.equal(Number(await readback.headerValue('content-length')),prepared.size);
  const player=page.locator('#viewer-media video');
  await player.waitFor({timeout:6500});
  assert.ok(await player.evaluate(el=>el.controls&&el.paused&&!el.autoplay),'open without autoplay');
  assert.ok(await player.evaluate(el=>el.canPlayType('video/mp4; codecs="avc1.42E01E"')),
    'The generated video needs a browser with H.264 playback. Set PH_BROWSER_EXECUTABLE for Chromium.');
  await page.waitForFunction(()=>document.querySelector('#viewer-media video')?.videoWidth===320);
  await player.evaluate(async el=>{el.muted=true;await el.play();});
  await page.waitForFunction(()=>document.querySelector('#viewer-media video')?.currentTime>0);
  await player.evaluate(el=>el.pause());
  assert.ok(await backToStory.isVisible());
  assert.ok(requests.some(([m,url,status])=>m==='GET'&&url===probePath&&[200,206].includes(status)));
  assert.ok(!requests.some(([,url])=>url==='/assets/'+video.asset_id+'/media'),'never request the original');
  await page.screenshot({path:path.join(artifacts,'story-video-viewer.png')});
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  assert.ok(await reader.isVisible());
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  assert.ok(await playClip.evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('#viewer-media video').count(),0);
  assert.equal(await page.locator('#close-viewer').textContent(),'Close');
  assert.equal(storyCalls('GET','/memory-stories/'+saved.id).length,2,'the original reader remains open');
  await page.screenshot({path:path.join(artifacts,'back-to-story.png')});
  console.log('PASS back to the selected story frame after an unavailable clip and real prepared H.264 playback');
  // Reopen as the read-only relative. An explicit bookmark is independent
  // of the contributor's upload inbox and of the library's story contents.
  const key='photohouse.story.place.v1';
  const bookmark=()=>page.evaluate(key=>sessionStorage.getItem(key),key);
  const place=reader.locator('#story-reader-bookmark');
  const bookmarkButton=name=>place.locator('[data-bookmark="'+name+'"]');
  const probes=()=>requests.filter(([,url])=>url===probePath).length;
  const openedAt=probes();
  assert.equal(await bookmark(),null,'ordinary reading and playback do not persist a bookmark');
  assert.equal(ids[1],video.asset_id,'this fixture must test a non-opening frame');
  await page.evaluate(key=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,value){
      if(name===key){
        Storage.prototype.setItem=original;
        throw new DOMException('Synthetic unavailable storage','QuotaExceededError');
      }
      return original.call(this,name,value);
    };
  },key);
  await bookmarkButton('save').click();
  await place.getByRole('status').waitFor({timeout:4000});
  assert.equal(await bookmark(),null);
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  // This fixture advances the browser clock during the notification check.
  const earliestExpiry=await page.evaluate(()=>Date.now()+30*60*1000);
  await bookmarkButton('save').click();
  await bookmarkButton('forget').waitFor({timeout:4000});
  const raw=await bookmark(),row=JSON.parse(raw);
  assert.equal(row.length,4);
  const latestExpiry=await page.evaluate(()=>Date.now()+30*60*1000);
  assert.ok(Number.isSafeInteger(row[0])&&row[0]>=earliestExpiry&&row[0]<=latestExpiry);
  assert.deepEqual(row.slice(1,3),[0,1]);
  assert.match(row[3],/^[0-9a-f]{64}$/);
  assert.ok(![saved.id,authored,title,'family-a'].some(value=>raw.includes(value)));
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),null);
  const reopenReader=async(language='en')=>{
    await page.reload();
    await page.locator('#grid .asset').first().waitFor();
    await setLanguage(language);
    const prior=storyCalls('GET','/memory-stories/'+saved.id).length;
    await savedCard.locator('.saved-memory-cover').click();
    await reader.waitFor();
    const reads=storyCalls('GET','/memory-stories/'+saved.id);
    assert.equal(reads.length,prior+1);
    const reopened=reads.at(-1).response;
    assert.equal(reopened.id,saved.id);
    assert.equal(reopened.revision,saved.revision);
    assert.equal(reopened.can_edit,false);
    assert.deepEqual(reopened.chapters,saved.chapters);
    assert.deepEqual(reopened.items.map(item=>item.id),ids);
    assert.equal(await reader.locator('#story-reader-edit').isVisible(),false);
    assert.equal(await reader.locator('#story-reader-text').textContent(),authored);
    assert.equal(await clipFrame.getAttribute('aria-pressed'),'false','the bookmark is an offer');
  };
  const resume=bookmarkButton('resume');
  // A different revision must not make the same clip eligible for a
  // return. Deliver one synthetic newer revision in the test browser.
  await page.route(url=>url.origin==='https://photohouse.test'&&url.pathname==='/memory-stories/'+saved.id,route=>route.fulfill({
    status:200,json:{...shared.response,revision:String(Number(saved.revision)+1)}
  }),{times:1});
  await page.reload();
  await savedCard.locator('.saved-memory-cover').click();
  await reader.waitFor();
  await bookmarkButton('save').waitFor({timeout:4000});
  assert.equal(await resume.count(),0,'a bookmark mismatching the newly reviewed revision stays hidden');
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'false');
  assert.equal(await bookmark(),raw);
  await reopenReader('zh-CN');
  await resume.waitFor({timeout:4000});
  assert.match(await resume.innerText(),/第 1 章第 2 个画面/);
  await place.scrollIntoViewIfNeeded();
  await screenshotLargeText(page,reader,'resume-place-zh-390.png','story bookmark at 390px and enlarged text',async()=>{
    assert.ok(await place.locator('button').evaluateAll(nodes=>nodes.length===3&&nodes.every(button=>{
      const rect=button.getBoundingClientRect();
      return rect.width>=44&&rect.height>=44&&rect.left>=0&&rect.right<=innerWidth;
    })),'all three actions remain usable on a phone');
  });
  // Expiry or replacement after rendering cannot authorize a late click.
  await page.evaluate(({key,row})=>sessionStorage.setItem(key,JSON.stringify([1,...row.slice(1)])),{key,row});
  await resume.click();
  assert.equal(await bookmark(),null);
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'false');
  await page.evaluate(({key,raw})=>sessionStorage.setItem(key,raw),{key,raw});
  await reopenReader();
  await resume.waitFor({timeout:4000});
  await page.setViewportSize({width:1200,height:900});
  await assertFits(page,reader,'reader bookmark on a desktop');
  await page.screenshot({path:path.join(artifacts,'resume-place-en-1200.png')});
  await resume.press('Space');
  await bookmarkButton('forget').waitFor({timeout:4000});
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  assert.ok(await clipFrame.evaluate(el=>el===document.activeElement));
  assert.equal(await player.count(),0);
  assert.equal(probes(),openedAt,'returning to a clip does not start playback');
  await playClip.click();
  await page.waitForFunction(()=>document.querySelector('#viewer-media video')?.videoWidth===320);
  assert.ok(await player.evaluate(el=>el.paused&&!el.autoplay));
  await player.evaluate(async el=>{el.muted=true;await el.play();});
  await page.waitForFunction(()=>document.querySelector('#viewer-media video')?.currentTime>0);
  await backToStory.click();
  await page.locator('#viewer').waitFor({state:'hidden'});
  assert.ok(probes()>openedAt);
  assert.ok(!requests.some(([,url])=>url==='/assets/'+video.asset_id+'/media'));
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  assert.equal(await reader.locator('#story-reader-text').textContent(),authored);
  await reader.locator('#story-reader-frames button[data-kind="photo"]').click();
  await resume.waitFor({timeout:4000});
  assert.equal(await bookmark(),raw,'a new selection never moves the bookmark on its own');
  await bookmarkButton('save').click();
  await resume.waitFor({state:'hidden',timeout:4000});
  assert.deepEqual(JSON.parse(await bookmark()).slice(1,3),[0,0],'move replaces the single marker');
  await bookmarkButton('forget').click();
  assert.equal(await bookmark(),null);
  await bookmarkButton('save').click();
  await bookmarkButton('forget').waitFor({timeout:4000});
  assert.ok(await bookmark());
  assert.equal(storyCalls('PUT','/memory-stories/'+saved.id).length,0);
  console.log('PASS saved HEIC and video order, read-only story return, private bookmark, expiry and explicit H.264 playback after reload');
  await page.locator('#story-reader-close').click();
  await page.locator('#my-uploads-open').click();
  await page.locator('#my-uploads-list .receipt-card').first().waitFor();
  for(const id of ids)assert.equal(await receipt(id).count(),0);
  assert.equal(await page.locator('input.receipt-story-pick').count(),0);
  assert.equal(storyCalls('POST','/memory-stories').length,1);
  assert.ok(await updates.isHidden(),'another viewer has no access to the author’s inbox');
  assert.equal(await updates.locator('li').count(),0);
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  assert.equal(await bookmark(),null,'sign-out clears the tab bookmark');
  await page.setViewportSize({width:390,height:844});
  await signIn(contributorPhone,'#my-uploads-open');
  // Even a copied, unexpired marker must not transfer the reader's position
  // to a different person who can access the same story and revision.
  await page.evaluate(({key,raw})=>sessionStorage.setItem(key,raw),{key,raw});
  await savedCard.locator('.saved-memory-cover').click();
  await reader.waitFor();
  await bookmarkButton('save').waitFor({timeout:4000});
  assert.equal(storyCalls('GET','/memory-stories/'+saved.id).at(-1).response.can_edit,true);
  assert.equal(await bookmark(),raw);
  assert.equal(await resume.count(),0);
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'false');
  await page.locator('#story-reader-close').click();
  console.log('PASS other accounts and changed story revisions cannot restore the prior reader’s position');
  const retained=await page.evaluate(()=>localStorage.getItem('fixture.storage-control')==='present');
  const unread=retained?1:2;
  await bell.filter({hasText:unread+' ready to view'}).tap();
  await videoUpdate.filter({hasText:'Video ready to play'}).waitFor();
  assert.equal(await updates.locator('li.unread').count(),unread);
  assert.equal(await photoUpdate.evaluate(el=>el.classList.contains('unread')), !retained);
  assert.ok(await videoUpdate.evaluate(el=>el.classList.contains('unread')));
  assert.equal(await videoUpdate.count(),1);
  const announcement=await page.locator('#upload-updates-status').textContent();
  assert.ok(announcement.includes(unread+' ready to view'));
  const repeated=page.waitForResponse(r=>new URL(r.url()).searchParams.has('updates_for'));
  await page.locator('#upload-updates-refresh').tap();
  await repeated;
  await page.waitForFunction(()=>document.querySelector('#upload-updates')?.getAttribute('aria-busy')!=='true');
  assert.equal(await page.locator('#upload-updates-status').textContent(),announcement);
  assert.equal(await videoUpdate.count(),1);
  assert.equal(await updates.locator('li.unread').count(),unread);
  await photoUpdate.getByRole('button',{name:/Open photo/}).tap();
  await page.waitForFunction(()=>document.querySelector('#viewer-media img')?.naturalWidth===720);
  assert.ok(await page.locator('#viewer-sequence').isHidden(),'a ready video stays out of a photo slideshow');
  assert.equal(await page.locator('#viewer-filmstrip img,#viewer-media video').count(),0);
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  await videoUpdate.getByRole('button',{name:/Play video/}).tap();
  await page.waitForFunction(()=>document.querySelector('#viewer-media video')?.videoWidth===320);
  assert.ok(await page.locator('#viewer-sequence').isHidden(),'video opens independently of ready photos');
  assert.ok(await player.evaluate(el=>el.paused&&el.controls&&!el.autoplay));
  assert.ok((await page.locator('#viewer-title').textContent()).includes(video.asset_id));
  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({state:'hidden'});
  await setLanguage('zh-CN');
  await page.reload();
  await bell.filter({hasText:unread+' 项可以查看'}).tap();
  await videoUpdate.filter({hasText:'视频已可播放'}).waitFor();
  await updates.screenshot({path:path.join(artifacts,'updates-video-zh.png')});
  await markPage.tap();
  await page.reload();
  await bell.filter({hasText:'本页已读'}).waitFor();
  const read=await page.evaluate(()=>JSON.parse(localStorage.getItem('photohouse.upload.read.v1')));
  assert.equal(read.length,retained?5:4);
  assert.ok(read.every(([digest,until])=>/^[0-9a-f]{64}$/.test(digest)&&Number.isSafeInteger(until)));
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  assert.equal(await bookmark(),null,'discard the copied marker too');
  assert.ok(await updates.isHidden());
  assert.equal(await updates.locator('li').count(),0);
  console.log('PASS bilingual video ready notification, protected playback, read markers across reload and logout');
  assert.deepEqual(deliveries,[],'only in-app notices');
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({engine:engine.name(),passed:['owner invitation and new contributor registration','mixed batch from two picker selections','mobile HEIC member upload and owner preview','HEIC gallery JPEG after approval','real resumable MP4 intake','own centre counts before and after review',process.env.PHOTOHOUSE_TEST_FFMPEG?'private silent video played before approval, URL revoked on close':'safe unavailable preview without a tool','no image decoder or autoplay','explicit owner approval','library-bound batch notes before and after approval','explicit read-only owner notes','only approved receipts can be picked','ordered keyboard and touch receipt picks launch the guided frame step','phone, desktop and 150% text fit','explicitly saved and reopened ordered HEIC and MP4 story with exact contributor words','approved video placeholder across guide steps','family viewer reads the shared story without edit rights or access to the author uploads'],artifacts}));
  await context.close();
})().catch(async e=>{
  console.error(e);
  console.error('Story requests',storyRequests.map(({method,path,status})=>[method,path,status]));
  if(page&&!page.isClosed())await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();if(bridge.stdin.writable)bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');});
