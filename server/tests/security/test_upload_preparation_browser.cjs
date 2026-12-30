/* Chromium -> protected synthetic ASGI -> isolated receipts; prep responses are generated fixtures. */
'use strict';
const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'upload-preparation-browser-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'upload_preparation_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let next=0,readyResolve,readyReject,bridgeError=null;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;}),pending=new Map();
bridge.stderr.on('data',v=>process.stderr.write(v));bridge.on('error',e=>{bridgeError=e;readyReject(e);});
createInterface({input:bridge.stdout}).on('line',line=>{const m=JSON.parse(line);if(m.ready)readyResolve(m);else{pending.get(m.id)?.(m);pending.delete(m.id);}});
function rpc(message){return new Promise(resolve=>{const id=++next;pending.set(id,resolve);bridge.stdin.write(JSON.stringify({...message,id})+'\n');});}
let historyByPage=new Map(),prepMode='normal',historyFixtureMode='normal',holdNext=false,heldResolve,releaseHeld,prepHold=null;const requests=[],outside=[],pageErrors=[];
const uploadWrites=[];
let dropCommittedChunk=false,holdPhotoChunk=null;
const keys=(o)=>Object.keys(o).sort().join(',');
function makePreparation(page){const history=historyByPage.get(page);if(!history)return {version:1,page,page_size:10,total:0,items:[]};
  const items=history.items.map((r,index)=>({asset_id:r.asset_id,created_at:r.created_at,bytes:r.bytes,kind:r.kind,state:r.state,library_id:r.library_id,
    processing:{stages:{preview:index===0?'pending':'finished',index:index===0?'running':'pending',faces:r.kind==='video'?'not_applicable':index===0?'finished':'unknown',caption:index===0?'unknown':'running',video_probe:r.kind==='image'?'not_applicable':'failed'},records:{image_vector:false,caption:false,face_detections:true},availability:{preview:'unknown',playback:r.kind==='image'?'not_applicable':'unknown'}}}));
  if(prepMode==='running')items[0].processing.stages.index='running';
  if(prepMode==='finished'){for(const stage of ['preview','index','faces','caption'])items[0].processing.stages[stage]='finished';}
  if(prepMode==='failure'){items[0].processing.stages.caption='failed';items[0].processing.stages.index='dead';}
  if(prepMode==='unknown'){items[0].processing.stages.preview='unknown';items[0].processing.stages.index='unknown';items[0].processing.stages.caption='unknown';}
  if(prepMode==='malformed')items[0].processing.stages.index='invented';
  if(prepMode==='badavailability')items[0].processing.availability.preview='not_applicable';
  if(prepMode==='foreign')items[0].asset_id='999999999999';
  if(prepMode==='membership-revoked'){for(const item of items){item.state='unavailable';item.library_id=null;item.processing=null;}}
  if(prepMode==='tainted')items[0].processing.caption_text='CAPTION_SENTINEL';
  if(prepMode!=='nonavailableprocessing')for(const item of items)if(item.state!=='available')item.processing=null;
  const result={version:1,page,page_size:10,total:history.total,items};
  if(prepMode==='wrongpage')result.page=page+1;
  if(prepMode==='reordered')result.items.reverse();
  return result;
}
(async()=>{
 let browser,context;
 try{
  const seed=await ready;
  browser=await chromium.launch({headless:true,executablePath:process.env.PH_BROWSER_EXECUTABLE||undefined,args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  context=await browser.newContext({viewport:{width:1200,height:900},serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    if(url.pathname==='/upload-preparation'&&req.method()==='GET'&&prepMode!=='real-progress'){
      const pageNo=Number(url.searchParams.get('page')||1);requests.push([req.method(),url.pathname,pageNo]);
      if(holdNext){holdNext=false;heldResolve?.();await new Promise(resolve=>releaseHeld=resolve);}
      if(prepMode.startsWith('unsupported'))return route.fulfill({status:Number(prepMode.slice(-3)),contentType:'application/json',body:'{}'});
      if(prepMode==='temporary')return route.fulfill({status:503,contentType:'application/json',body:'{}'});
      if(prepMode==='unauthorized')return route.fulfill({status:401,contentType:'application/json',body:'{}'});
      if(prepMode==='forbidden')return route.fulfill({status:403,contentType:'application/json',body:'{}'});
      if(prepMode==='legacy-only'&&url.searchParams.has('version'))return route.fulfill({status:400,contentType:'application/json',body:'{}'});
      let data=makePreparation(pageNo);if(prepMode==='malformed')data={version:1,page:pageNo,page_size:10,total:99,items:data.items};
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    }
    const headers=await req.allHeaders();delete headers['content-length'];if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    const result=await rpc({method:req.method(),path:url.pathname+url.search,headers,body:(req.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    let body=Buffer.from(result.body,'base64');requests.push([req.method(),url.pathname,result.status]);
    if(url.pathname.startsWith('/upload-sessions')&&req.method()!=='GET'){
      uploadWrites.push({method:req.method(),url:url.pathname,status:result.status,
        payload:url.pathname==='/upload-sessions'?req.postDataJSON():null,offset:headers['upload-offset']});
      if(dropCommittedChunk&&req.method()==='PUT'&&result.status===200&&req.postDataBuffer().length===4*1024*1024){
        dropCommittedChunk=false;
        return route.fulfill({status:503,contentType:'application/json',body:'{}'});
      }
      if(holdPhotoChunk&&req.method()==='PUT'&&result.status===200){
        const hold=holdPhotoChunk;
        holdPhotoChunk=null;
        hold.reached();
        await hold.release;
        return route.abort().catch(()=>{});
      }
    }
    if(req.method()==='GET'&&url.pathname==='/uploads'&&result.status===200&&
       !url.searchParams.has('centre_for')&&!url.searchParams.has('updates_for')){
      const data=JSON.parse(body.toString());
      if(historyFixtureMode==='awaiting'&&data.items[0]){
        data.items[0].state='awaiting_review';data.items[0].library_id=null;
        body=Buffer.from(JSON.stringify(data));
      }
      historyByPage.set(data.page,data);
    }
    const output={...result.headers};delete output['content-length'];delete output['content-encoding'];
    await route.fulfill({status:result.status,headers:output,body});
  });
  const page=await context.newPage();page.on('pageerror',e=>pageErrors.push(e.message));
  const refreshPreparation=async(mode)=>{prepMode=mode;const responsePromise=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/upload-preparation'&&response.request().method()==='GET';});await page.locator('#my-uploads-refresh').click();return responsePromise;};
  await page.goto('https://photohouse.test/ui');
  await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();
  await page.locator('#my-uploads-open').waitFor({state:'visible'});const initialPreparation=page.waitForResponse(response=>new URL(response.url()).pathname==='/upload-preparation'&&response.request().method()==='GET');await page.locator('#my-uploads-open').click();await initialPreparation;
  await page.locator('.receipt-card').first().waitFor();await page.locator('.upload-preparation').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('.preparation-row'));
  assert.equal(requests.filter(r=>r[1]==='/upload-preparation').length,1,'status loads only after opening upload history');
  const first=page.locator('.receipt-card').first(),prep=first.locator('.upload-preparation');
  assert.match(await prep.textContent(),/预览|Preview/);assert.match(await prep.textContent(),/未知|unknown/);
  assert.match(await prep.textContent(),/可用情况|Availability/);assert.match(await prep.textContent(),/不适用|Not applicable/);
  assert.equal((await prep.textContent()).includes('ready'),false,'finished task never implies ready');
  await page.keyboard.press('Tab');
  // Native details remains keyboard operable and announces its summary.
  await prep.locator('summary').focus();await page.keyboard.press('Enter');assert.equal(await prep.evaluate(e=>e.open),true);
  await prep.locator('summary').click();await first.evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest'}));await first.screenshot({path:path.join(artifacts,'upload-preparation-desktop-zh.png')});
  await page.evaluate(()=>{document.documentElement.style.zoom='150%';});await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'150% phone layout has no horizontal overflow');
  const positionPhoneCard=()=>page.locator('.receipt-card').first().evaluate(e=>{const nav=document.querySelector('.memory-navigation'),target=nav?nav.getBoundingClientRect().bottom+12:80;window.scrollBy(0,e.getBoundingClientRect().top-target);});
  await positionPhoneCard();const phoneGeometry=await page.locator('.receipt-card').first().evaluate(e=>({top:e.getBoundingClientRect().top,navBottom:document.querySelector('.memory-navigation')?.getBoundingClientRect().bottom||0,summaryTop:e.querySelector('.upload-preparation summary').getBoundingClientRect().top}));assert.ok(phoneGeometry.top>=phoneGeometry.navBottom,'receipt remains below the sticky navigation');assert.ok(phoneGeometry.summaryTop>=phoneGeometry.navBottom,'preparation summary remains visible below the sticky navigation');await page.screenshot({path:path.join(artifacts,'upload-preparation-phone-150-zh.png')});
  await prep.locator('summary').click();await prep.locator('summary').evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest'}));await page.evaluate(()=>{const nav=document.querySelector('.memory-navigation'),summary=document.querySelector('.upload-preparation summary');window.scrollBy(0,summary.getBoundingClientRect().top-(nav?nav.getBoundingClientRect().bottom:0)-12);});const expandedGeometry=await prep.locator('summary').evaluate(e=>({top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,navBottom:document.querySelector('.memory-navigation')?.getBoundingClientRect().bottom||0,navHeight:document.querySelector('.memory-navigation')?.getBoundingClientRect().height||0}));assert.ok(expandedGeometry.navHeight===0||expandedGeometry.navBottom>0,'sticky navigation remains visible while inspecting details');assert.ok(expandedGeometry.top>=expandedGeometry.navBottom,'expanded preparation summary is not covered by navigation');assert.ok(expandedGeometry.bottom<=844,'expanded summary remains within the phone viewport');await page.screenshot({path:path.join(artifacts,'upload-preparation-phone-150-expanded-zh.png')});
  await page.locator('#language').click();await page.locator('#my-uploads-panel').waitFor();
  await page.waitForFunction(()=>document.querySelector('#my-uploads-panel').open===false||document.querySelector('#my-uploads-open').hidden===false);
  const reopenAfterClose=page.waitForResponse(response=>new URL(response.url()).pathname==='/upload-preparation'&&response.request().method()==='GET');await page.locator('#my-uploads-open').click();await reopenAfterClose;await page.locator('.receipt-card').first().waitFor();await page.waitForFunction(()=>document.querySelector('.preparation-row'));
  assert.match(await page.locator('.upload-preparation').first().textContent(),/Preview|Index|Records found/);

  await refreshPreparation('real-progress');
  await page.waitForFunction(()=>document.querySelector('.upload-preparation')?.textContent.includes('Hash saved for grouping'));
  assert.match(await page.locator('.upload-preparation').first().textContent(),/Photo hash task.*Finished/);
  assert.equal(await page.locator('#automatic-photo-progress').isHidden(),true,'contributors do not get owner photo progress');
  await prep.locator('summary').click();
  await first.screenshot({path:path.join(artifacts,'upload-progress-phone-en.png')});
  await refreshPreparation('legacy-only');
  await page.waitForFunction(()=>document.querySelector('.preparation-row')&&
    !document.querySelector('.upload-preparation')?.textContent.includes('Photo hash task'));

  await refreshPreparation('running');await page.waitForFunction(()=>document.querySelector('.upload-preparation')?.textContent.includes('Running'));
  await refreshPreparation('finished');await page.waitForFunction(()=>document.querySelector('.preparation-compact')?.textContent.includes('Processing tasks finished'));
  const finishedText=await page.locator('.upload-preparation').first().textContent();assert.match(finishedText,/Finished/);assert.match(finishedText,/Not verified/);assert.equal(finishedText.toLowerCase().includes('ready'),false);
  await refreshPreparation('reordered');await page.waitForFunction(()=>document.querySelector('.upload-preparation')?.textContent.includes('Running'));assert.match(await page.locator('.receipt-card').first().locator('.preparation-row').filter({hasText:'Search task'}).textContent(),/Running/,'reordered response items attach by asset ID');
  await refreshPreparation('failure');await page.waitForFunction(()=>document.querySelector('.preparation-attention'));
  const jump=page.locator('#upload-preparation-jump');
  await jump.filter({hasText:/Check processing/}).waitFor();
  await jump.focus();await page.keyboard.press('Enter');
  assert.ok(await prep.evaluate(el=>el.open&&el.querySelector('summary')===document.activeElement));
  assert.match(await page.locator('.preparation-attention').first().textContent(),/upload|重新上传/i);assert.equal(await page.locator('.upload-preparation').first().getByRole('button',{name:/retry|重试/i}).count(),0);
  for(const mode of ['unknown','malformed','badavailability','foreign','wrongpage','tainted']){await refreshPreparation(mode);await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10&&document.querySelector('.upload-preparation')?.textContent.match(/unknown|unavailable|暂时无法/i));assert.equal(await page.locator('.receipt-card').count(),10);assert.match(await page.locator('.upload-preparation').first().textContent(),/unknown|Unknown|未知|unavailable|暂时无法/i);assert.equal((await page.locator('.upload-preparation').first().textContent()).includes('CAPTION_SENTINEL'),false);}
  historyFixtureMode='awaiting';await refreshPreparation('nonavailableprocessing');await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10&&document.querySelector('.upload-preparation')?.textContent.includes('unavailable'));assert.equal(await page.locator('.receipt-card').first().locator('.preparation-row').count(),0,'nonavailable receipts cannot show processing evidence');historyFixtureMode='normal';await refreshPreparation('normal');await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10&&document.querySelector('.preparation-row'));
  for(const mode of ['unsupported404','unsupported405','unsupported501','temporary']){await refreshPreparation(mode);await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10&&document.querySelector('.upload-preparation')?.textContent.match(/unavailable|not supported|暂不支持|暂时无法/i));assert.equal(await page.locator('.receipt-card').count(),10);}
  for(const mode of ['unauthorized','forbidden']){await refreshPreparation(mode);await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===0&&document.querySelector('#my-uploads-panel').open===false);prepMode='normal';await page.locator('#my-uploads-open').waitFor({state:'visible'});const reply=page.waitForResponse(response=>new URL(response.url()).pathname==='/upload-preparation'&&response.request().method()==='GET');await page.locator('#my-uploads-open').click();await reply;await page.waitForFunction(()=>document.querySelector('.preparation-row'));}
  // A delayed response from a closed panel must not repopulate protected detail.
  prepMode='normal';holdNext=true;const wasHeld=new Promise(resolve=>heldResolve=resolve);await page.locator('#my-uploads-refresh').click();await wasHeld;await page.locator('#my-uploads-panel > summary').click();releaseHeld?.();await page.waitForTimeout(50);assert.equal(await page.locator('.receipt-card').count(),0);
  const reopenedPreparation=page.waitForResponse(response=>new URL(response.url()).pathname==='/upload-preparation'&&response.request().method()==='GET');await page.locator('#my-uploads-open').click();await reopenedPreparation;await page.locator('.receipt-card').first().waitFor();await page.waitForFunction(()=>document.querySelector('.preparation-row'));
  // Page 1 preparation is held while page 2 becomes current; its response cannot replace page 2.
  holdNext=true;const pageHold=new Promise(resolve=>heldResolve=resolve);await page.locator('#my-uploads-refresh').click();await pageHold;await page.locator('#my-uploads-next').click();await page.waitForFunction(()=>document.querySelector('#my-uploads-page-label').textContent.includes('2'));await page.waitForFunction(()=>document.querySelector('.preparation-row'));releaseHeld?.();await page.waitForTimeout(50);assert.match(await page.locator('#my-uploads-page-label').textContent(),/2/);
  await page.evaluate(()=>{document.documentElement.style.zoom='100%';});await page.setViewportSize({width:1200,height:900});
  await page.locator('.upload-preparation').first().locator('summary').click();await page.locator('.receipt-card').first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest'}));await page.locator('.receipt-card').first().screenshot({path:path.join(artifacts,'upload-preparation-desktop-en.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  // Directory selection is inert. The real ASGI transfer commits a first chunk
  // whose browser reply is then lost. Resume must use the same transfer and offset.
  const generated=fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-upload-folder-'));
  try{
    fs.mkdirSync(path.join(generated,'nested'));
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xaf0AAAAASUVORK5CYII=','base64');
    const mp4=fs.readFileSync(path.join(__dirname,'fixtures','home-video.mp4'));
    const padding=Buffer.alloc(4*1024*1024);
    padding.writeUInt32BE(padding.length);
    padding.write('free',4);
    fs.writeFileSync(path.join(generated,'large.MP4'),Buffer.concat([mp4,padding]));
    // Mark the generated ISO BMFF fixture as QuickTime to exercise the server's
    // MOV receipt path independently of decoding and playback.
    const mov=Buffer.from(mp4);
    mov.write('qt  ',8);
    fs.writeFileSync(path.join(generated,'nested','small.mov'),mov);
    fs.writeFileSync(path.join(generated,'nested','small.png'),png);
    fs.writeFileSync(path.join(generated,'nested','untitled.jpg'),Buffer.from('unsupported content'));
    fs.writeFileSync(path.join(generated,'clip.webm'),Buffer.from('synthetic unsupported video'));
    const form=page.locator('#web-upload-upload');
    await form.locator('#web-upload-folder').setInputFiles(generated);
    await form.locator('#web-upload-queue-summary').filter({hasText:'4 selected'}).waitFor();
    assert.equal(await form.locator('#web-upload-queue-files > li').count(),4);
    assert.equal(await form.locator('#web-upload-exceptions-title').textContent(),'Skipped files · 1');
    assert.equal(await form.locator('#web-upload-skipped-files bdi').textContent(),'clip.webm');
    assert.equal(uploadWrites.length,0,'selection itself does not write');
    await form.screenshot({path:path.join(artifacts,'web-folder-upload-desktop-en.png')});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{document.documentElement.style.zoom='150%';});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await form.evaluate(element=>{
      element.scrollIntoView({block:'start'});
      const bottom=document.querySelector('.memory-navigation').getBoundingClientRect().bottom;
      window.scrollBy(0,element.getBoundingClientRect().top-bottom-8);
    });
    assert.ok(await form.evaluate(element=>element.getBoundingClientRect().top>=
      document.querySelector('.memory-navigation').getBoundingClientRect().bottom));
    await form.screenshot({path:path.join(artifacts,'web-folder-upload-phone-en.png')});
    await page.evaluate(()=>{document.documentElement.style.zoom='100%';});
    await page.setViewportSize({width:1200,height:900});
    dropCommittedChunk=true;prepMode='real-progress';
    await form.getByRole('button',{name:'Send for review'}).click();
    await form.getByText('Upload interrupted. Resume in this tab or stop the batch.').waitFor();
    assert.equal(await form.locator('#web-upload-folder').isDisabled(),true);
    const interrupted=uploadWrites.at(-1);
    assert.equal(interrupted.method,'PUT');assert.equal(interrupted.offset,'0');
    await form.getByRole('button',{name:'Resume upload'}).click();
    await form.getByText('3 received for review. Check the file listed below.').waitFor();
    assert.equal(await form.locator('#web-upload-rejections bdi').textContent(),'untitled.jpg');
    const creates=uploadWrites.filter(write=>write.payload).map(write=>write.payload);
    assert.equal(new Set(creates.map(create=>create.batch)).size,1);
    const large=creates.filter(create=>create.filename==='large.MP4');
    assert.equal(large.length,2);
    assert.ok(large.every(create=>create.kind==='video'));
    assert.equal(large[0].request_id,large[1].request_id);
    assert.ok(creates.some(create=>create.filename==='small.mov'&&create.kind==='video'));
    assert.ok(creates.some(create=>create.filename==='small.png'&&create.kind==='image'));
    assert.ok(creates.every(create=>create.review_library_id==='family-a'&&
      !('destination_library_id'in create)&&!create.filename.includes('/')));
    const resumed=uploadWrites.filter(write=>write.method==='PUT'&&write.url===interrupted.url);
    assert.deepEqual(resumed.map(write=>write.offset),['0','4194304']);
    assert.equal(uploadWrites.filter(write=>write.url.endsWith('/complete')&&write.status===200).length,3);
    assert.equal(uploadWrites.filter(write=>write.method==='DELETE'&&write.status===200).length,1);
    await page.waitForFunction(()=>document.querySelectorAll('#my-uploads-list .receipt-card').length===10&&
      [...document.querySelectorAll('#my-uploads-list .receipt-card')].filter(card=>card.textContent.includes('Received · awaiting owner review')).length===3);
    const pendingItems=historyByPage.get(1).items.filter(item=>item.state==='awaiting_review');
    assert.deepEqual(pendingItems.map(item=>item.kind).sort(),['image','video','video']);
    await page.locator('#my-uploads-filenames').check();
    const labels=page.locator('#my-uploads-list .receipt-local-file bdi');
    assert.deepEqual((await labels.allTextContents()).sort(),['large.MP4','small.mov','small.png']);
    let release;
    const held={reached:null,release:new Promise(resolve=>release=resolve)};
    const chunkWritten=new Promise(resolve=>held.reached=resolve);
    holdPhotoChunk=held;
    try{
      await form.locator('#web-upload-file').setInputFiles({name:'stop.png',mimeType:'image/png',buffer:png});
      assert.ok(await page.locator('#my-uploads-filenames').isHidden());
      assert.equal(await labels.count(),0);
      await form.getByRole('button',{name:'Send for review'}).click();
      await chunkWritten;
      const pausedTransfer=uploadWrites.at(-1).url;
      await form.getByRole('button',{name:'Pause upload'}).click();
      await form.getByText('Upload paused. Resume in this tab or stop the batch.').waitFor();
      release();
      await form.getByRole('button',{name:'Stop batch'}).click();
      await form.getByText('Batch stopped. No files confirmed.').waitFor();
      assert.ok(uploadWrites.some(write=>write.url===pausedTransfer&&write.method==='DELETE'&&write.status===200));
      assert.ok(!uploadWrites.some(write=>write.url===pausedTransfer+'/complete'));
    }finally{release();holdPhotoChunk=null;}
    prepMode='normal';
  }finally{fs.rmSync(generated,{recursive:true,force:true});}
  // Sign out while a protected status reply is pending, then switch accounts.
  holdNext=true;const accountHold=new Promise(resolve=>heldResolve=resolve);await page.locator('#my-uploads-refresh').click();await accountHold;await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});releaseHeld?.();await page.locator('#phone').fill('+12025550100');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#my-uploads-open').waitFor({state:'visible'});await page.locator('#my-uploads-open').click();await page.locator(`.receipt-card[data-asset="${seed.owner_asset_id}"]`).waitFor();assert.equal(await page.locator(`.receipt-card[data-asset="${seed.owner_asset_id}"]`).count(),1);assert.equal(await page.locator(`.receipt-card[data-asset="${seed.asset_ids[0]}"]`).count(),0,'the previous account receipt does not reappear after a delayed response');
  await page.locator('#uploads-open').click();
  await page.waitForFunction(()=>document.querySelectorAll('#uploads-list .upload-card').length===3);
  const recent=page.locator('#automatic-photo-progress');
  await recent.locator('summary').click();
  const recentPhoto=page.locator('#automatic-photo-list .receipt-card');
  await recentPhoto.waitFor();
  assert.match(await recentPhoto.textContent(),/Thumbnail task.*Finished/);
  assert.match(await recentPhoto.textContent(),/Hash saved for grouping/);
  await recentPhoto.screenshot({path:path.join(artifacts,'automatic-upload-progress-desktop-en.png')});
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.documentElement.style.zoom='150%';});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await recentPhoto.screenshot({path:path.join(artifacts,'automatic-upload-progress-phone-en.png')});
  await page.evaluate(()=>{document.documentElement.style.zoom='100%';});
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#uploads-panel > summary').click();
  // Revoke the member while an authorized preparation request is in flight.
  await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#my-uploads-open').waitFor({state:'visible'});const memberPreparation=page.waitForResponse(response=>new URL(response.url()).pathname==='/upload-preparation'&&response.request().method()==='GET');await page.locator('#my-uploads-open').click();await memberPreparation;await page.waitForFunction(()=>document.querySelector('.preparation-row'));holdNext=true;const membershipHold=new Promise(resolve=>heldResolve=resolve);await page.locator('#my-uploads-refresh').click();await membershipHold;await rpc({command:'revoke-member'});prepMode='membership-revoked';releaseHeld?.();
  const revokedCard=page.locator('.receipt-card[data-asset="'+seed.asset_ids[0]+'"]');
  await revokedCard.locator('.upload-preparation').getByText(/unavailable/).first().waitFor({state:'attached'});
  assert.equal(await revokedCard.locator('.preparation-row').count(),0,'membership loss removes previously authorized processing details');
  assert.deepEqual(pageErrors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({passed:['folder selection, resumed upload, private owner review, and pause and stop','pending/running/finished with availability unknown','failure guidance without retry','unknown/malformed/foreign identity never leaks task data','unsupported and temporary responses preserve receipts','401 and 403 clear stale protected history','reordered preparation items match by asset ID','close, page, logout and account changes discard late responses','Chinese and English desktop and 150% phone layout','native keyboard-accessible disclosure'],artifacts,preparationRequests:requests.filter(r=>r[1]==='/upload-preparation').length}));
 }catch(error){console.error(error);process.exitCode=1;}
 finally{if(context)await context.close();if(browser)await browser.close();bridge.stdin.write(JSON.stringify({command:'quit'})+'\n');bridge.stdin.end();}
})();
