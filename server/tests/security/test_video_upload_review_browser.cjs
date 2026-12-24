/* Mobile HEIC and video review and guided story, through real ASGI and synthetic SQLite. */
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
  await ready;
  browser=await engine.launch({headless:true,
    ...(!webkit&&process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),
    args:webkit?[]:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    // WebKit intercepts browser-owned blob URLs too. Never forward a local
    // file preview to the HTTP test bridge as if it were a server route.
    if(url.protocol==='blob:')return route.continue();
    const headers=await request.allHeaders();delete headers['content-length'];
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    // Keep the synthetic session in this bridge when WebKit omits managed
    // cookies on intercepted requests. No real browser profile is opened.
    if(webkit&&!headers.cookie&&sessionCookie)headers.cookie=sessionCookie;
    const body=request.postDataBuffer();
    const storyCall=/^\/(?:uploads\/story-selection|story-workspace\/preview|memory-stories(?:\/[0-9a-f-]{36})?)$/.test(url.pathname)
      ?{method:request.method(),path:url.pathname,library:url.searchParams.get('library'),body:body?JSON.parse(body.toString()):null}
      :null;
    if(storyCall)storyRequests.push(storyCall);
    const result=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(body||Buffer.alloc(0)).toString('base64')});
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
  if(await page.locator('html').getAttribute('lang')!=='en')await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  const fixture=await rpc({command:'phone-fixtures'});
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
  await totals(0,0,0);
  await assertFits(page,centre,'New contributor upload centre');
  const picker=page.locator('#web-upload-file');
  await picker.setInputFiles({
    name:'IMG_1188.HEIC',mimeType:'image/heic',buffer:Buffer.from(fixture.heic,'base64')});
  await picker.setInputFiles({
    name:'IMG_1189.MP4',mimeType:'video/mp4',buffer:Buffer.from(fixture.mp4,'base64')});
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
  await page.locator('#web-upload-send').click();
  await page.locator('#web-upload-status').filter({hasText:'2 received for review'}).waitFor();
  await totals(0,2,0);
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

  await page.locator('#logout').click();
  await page.locator('#auth').waitFor();
  await page.setViewportSize({width:390,height:844});
  await signIn(contributorPhone,'#my-uploads-open');
  assert.equal(await page.locator('#owner-panel').isVisible(),false);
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
  await videoReceipt.locator('.annotation-open').click();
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
  assert.equal(initial.status(),503,'the test starts without a prepared video provider');
  await page.locator('#viewer-media button').waitFor();
  const backToStory=page.locator('#viewer').getByRole('button',{name:'Back to story',exact:true});
  await backToStory.click();
  await page.locator('#viewer').waitFor({state:'hidden'});
  assert.ok(await reader.isVisible(),'closing a video awaiting preparation returns to the same story');
  assert.equal(await clipFrame.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#story-reader-text').textContent(),authored);
  assert.ok(await playClip.evaluate(el=>el===document.activeElement));
  const prepared=await rpc({command:'prepare-fixture-video',asset:video.asset_id});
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
  await page.locator('#story-reader-close').click();
  await page.locator('#my-uploads-open').click();
  await page.locator('#my-uploads-list .receipt-card').first().waitFor();
  for(const id of ids)assert.equal(await receipt(id).count(),0);
  assert.equal(await page.locator('input.receipt-story-pick').count(),0);
  assert.equal(storyCalls('POST','/memory-stories').length,1);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({engine:engine.name(),passed:['owner invitation and new contributor registration','mixed batch from two picker selections','mobile HEIC member upload and owner preview','HEIC gallery JPEG after approval','real resumable MP4 intake','own centre counts before and after review',process.env.PHOTOHOUSE_TEST_FFMPEG?'private silent video played before approval, URL revoked on close':'safe unavailable preview without a tool','no image decoder or autoplay','explicit owner approval','library-bound batch notes before and after approval','explicit read-only owner notes','only approved receipts can be picked','ordered keyboard and touch receipt picks launch the guided frame step','phone, desktop and 150% text fit','explicitly saved and reopened ordered HEIC and MP4 story with exact contributor words','approved video placeholder across guide steps','family viewer reads the shared story without edit rights or access to the author uploads'],artifacts}));
  await context.close();
})().catch(async e=>{
  console.error(e);
  console.error('Story requests',storyRequests.map(({method,path,status})=>[method,path,status]));
  if(page&&!page.isClosed())await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();if(bridge.stdin.writable)bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');});
