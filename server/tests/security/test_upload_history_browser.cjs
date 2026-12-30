/* Chromium -> real protected ASGI -> synthetic migrated DB, with no listener. */
'use strict';
const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'upload-history-browser-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'upload_history_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let next=0,readyResolve,readyReject,bridgeFailure=null,stopping=false;
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;}),pending=new Map();
const readyTimer=setTimeout(()=>failBridge(new Error('Upload-history bridge startup timed out')),60000);
function failBridge(error){
  if(bridgeFailure||stopping)return;
  bridgeFailure=error;clearTimeout(readyTimer);readyReject(error);
  for(const call of pending.values()){clearTimeout(call.timer);call.reject(error);}pending.clear();
}
bridge.stderr.on('data',v=>process.stderr.write(v));
bridge.on('error',failBridge);bridge.stdin.on('error',failBridge);
bridge.on('exit',(code,signal)=>failBridge(new Error(`Upload-history bridge exited (${code??signal})`)));
createInterface({input:bridge.stdout}).on('line',line=>{
  try{const m=JSON.parse(line);if(m.ready){clearTimeout(readyTimer);readyResolve(m);}else{const call=pending.get(m.id);if(call){clearTimeout(call.timer);pending.delete(m.id);call.resolve(m);}}}
  catch(error){failBridge(error);}
});
function rpc(m){return new Promise((resolve,reject)=>{
  if(bridgeFailure)return reject(bridgeFailure);
  const id=++next,timer=setTimeout(()=>failBridge(new Error(`Upload-history bridge request ${id} timed out`)),30000);
  pending.set(id,{resolve,reject,timer});bridge.stdin.write(JSON.stringify({...m,id})+'\n',error=>{if(error)failBridge(error);});
});}
let historyUnavailable=false,holdHistory=false,releaseHistory,historyHeld,holdNoteTextSave=false,releaseNoteTextSave,noteTextSaveHeld,nextNoteTextFailure=false,holdNoteAudioSave=false,releaseNoteAudioSave,noteAudioSaveHeld,nextNoteAudioFailure=false,malformedNoteLimit=false;const errors=[],outside=[],requests=[],noteTextMutations=[],noteAudioMutations=[];
let browser,guardPage=null,releaseBootstrapCatalogue,releaseFirstGallery;
let selectionFailure=null,releaseSelection,selectionHeld;
let updatesUnavailable=false;
let bundledSession=false,legacySession=false;
const bootstrapCatalogueRelease=new Promise(resolve=>releaseBootstrapCatalogue=resolve);
const firstGalleryRelease=new Promise(resolve=>releaseFirstGallery=resolve);
function waitForRead(page,path){
  return page.waitForRequest(request=>request.method()==='GET'&&new URL(request.url()).pathname===path,{timeout:15000});
}
(async()=>{
  const seed=await ready;
  browser=await chromium.launch({headless:true,executablePath:process.env.PH_BROWSER_EXECUTABLE,
    args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:1200,height:900},serviceWorkers:'block'});
  await context.addInitScript(()=>{window.__noteMedia=[];window.__noteContexts=[];window.__noteHoldResume=false;window.__memoryAudioStartCount=0;window.addEventListener('photohouse-memory-audio-start',()=>window.__memoryAudioStartCount++);const media=navigator.mediaDevices||{};try{Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:media});}catch{}Object.defineProperty(media,'getUserMedia',{configurable:true,value:()=>new Promise(resolve=>{const track={stopped:false,stopCount:0,stop(){this.stopped=true;this.stopCount++;}};const stream={getTracks:()=>[track]};window.__noteMedia.push({resolve,track,stream,audioStartCount:window.__memoryAudioStartCount});})});Object.defineProperty(window,'AudioContext',{configurable:true,value:class{constructor(){this.sampleRate=16000;this.destination={};this.processor=null;this.resumeResolve=null;this.closed=false;window.__noteContexts.push(this);}createMediaStreamSource(){return {connect(){},disconnect(){}};}createScriptProcessor(){return this.processor={onaudioprocess:null,connect(){},disconnect(){}};}resume(){if(window.__noteHoldResume)return new Promise(resolve=>this.resumeResolve=resolve);return Promise.resolve();}close(){this.closed=true;return Promise.resolve();}}});window.__noteResolveMedia=index=>window.__noteMedia[index]?.resolve(window.__noteMedia[index].stream);window.__noteEmitFrames=(index,count)=>{const processor=window.__noteContexts[index]?.processor;for(let i=0;i<count;i++)processor?.onaudioprocess?.({inputBuffer:{getChannelData:()=>new Float32Array(4096)}});};window.__noteReleaseResume=index=>window.__noteContexts[index]?.resumeResolve?.();});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    const headers=await request.allHeaders();delete headers['content-length'];
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    if(request.method()==='POST'&&url.pathname==='/upload-annotations/text'){
      const body=request.postDataJSON();noteTextMutations.push(body.mutation_id);
      if(nextNoteTextFailure){nextNoteTextFailure=false;requests.push([request.method(),url.pathname,503]);return route.fulfill({status:503,contentType:'application/json',body:'{}'});}
    }
    if(request.method()==='POST'&&url.pathname==='/upload-annotations/audio'){
      noteAudioMutations.push(headers['x-annotation-mutation-id']);
      if(nextNoteAudioFailure){nextNoteAudioFailure=false;requests.push([request.method(),url.pathname,503]);return route.fulfill({status:503,contentType:'application/json',body:'{}'});}
    }
    const legacy=guardPage&&request.frame().page()===guardPage;
    const session=request.method()==='GET'&&url.pathname==='/auth/session';
    // Model the older server contract on the second tab only. Current
    // sessions already contain navigation and never request this catalogue.
    if(session&&legacy)delete headers['x-photohouse-session-view'];
    if(request.method()==='GET'&&legacy&&url.pathname==='/library-catalogue')await bootstrapCatalogueRelease;
    if(request.method()==='GET'&&!legacy&&url.pathname==='/photo-stacks/gallery')await firstGalleryRelease;
    const result=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    if(url.pathname==='/uploads/story-selection'&&selectionFailure&&result.status===200){
      const mode=selectionFailure;
      selectionFailure=null;
      if(mode==='stall')await new Promise(resolve=>{releaseSelection=resolve;selectionHeld();});
      if(mode==='drop')return route.abort();
      if(mode==='reorder'){
        const data=JSON.parse(Buffer.from(result.body,'base64').toString());
        data.items.reverse();
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
      }
    }
    if(session&&result.status===200){
      const profile=JSON.parse(Buffer.from(result.body,'base64').toString());
      if(legacy)legacySession=profile.navigation_catalogue===undefined;
      else bundledSession=Array.isArray(profile.navigation_catalogue?.items);
    }
    requests.push([request.method(),url.pathname,result.status]);
    if(request.method()==='POST'&&url.pathname==='/upload-annotations/text'&&holdNoteTextSave){holdNoteTextSave=false;await new Promise(resolve=>{releaseNoteTextSave=resolve;noteTextSaveHeld?.();});}
    if(request.method()==='POST'&&url.pathname==='/upload-annotations/audio'&&holdNoteAudioSave){holdNoteAudioSave=false;await new Promise(resolve=>{releaseNoteAudioSave=resolve;noteAudioSaveHeld?.();});}
    if(url.pathname==='/uploads'&&url.searchParams.has('updates_for')&&updatesUnavailable)
      return route.fulfill({status:503,contentType:'application/json',body:'{}'});
    if(url.pathname==='/uploads'&&request.method()==='GET'&&!url.searchParams.has('centre_for')&&!url.searchParams.has('updates_for')){
      if(historyUnavailable)return route.fulfill({status:503,contentType:'application/json',body:'{}'});
      if(holdHistory){holdHistory=false;await new Promise(resolve=>{releaseHistory=resolve;historyHeld?.();});}
    }
    const outputHeaders={...result.headers};delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];let outputBody=Buffer.from(result.body,'base64');
    if(malformedNoteLimit&&request.method()==='GET'&&url.pathname==='/ui/app.js'){
      const source=outputBody.toString(),valid='},60,{isCurrent:current,signal:owner.controller.signal})';
      assert(source.includes(valid),'the synthetic malformed-call fixture finds the production owner call');
      outputBody=Buffer.from(source.replace(valid,'},{isCurrent:current,signal:owner.controller.signal})'));
    }
    await route.fulfill({status:result.status,headers:outputHeaders,body:outputBody});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://photohouse.test/ui');
  await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');
  await Promise.all([waitForRead(page,'/photo-stacks/gallery'),page.locator('#auth-submit').click()]);
  assert.equal(bundledSession,true);
  assert.equal(requests.some(r=>r[1]==='/library-catalogue'),false);
  assert.equal(await page.locator('#my-uploads-open').isVisible(),false,'history stays hidden until the bundled gallery loads');
  assert.equal(await page.locator('#my-uploads-panel').evaluate(panel=>panel.hidden),true);
  releaseFirstGallery();
  await page.locator('#my-uploads-open').waitFor();
  if(await page.locator('#my-uploads-open').textContent()==='我的上传'){await page.locator('#language').click();await page.waitForFunction(()=>document.querySelector('#my-uploads-open').textContent==='My uploads');}
  await page.waitForFunction(()=>document.querySelectorAll('#grid .asset').length>0&&document.querySelector('#status').textContent==='');
  assert.equal(await page.locator('#uploads-open').isVisible(),false);
  await page.locator('#my-uploads-open').click();
  await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10).catch(async error=>{console.error(requests,errors,await page.locator('#my-uploads-status').textContent(),await page.locator('#my-uploads-panel').evaluate(e=>e.open));throw error;});
  assert.match(await page.locator('.receipt-card').first().textContent(),/awaiting owner review/);
  assert.equal(await page.locator('.receipt-card').getByRole('button',{name:'Open',exact:true}).count(),0);
  await page.locator('#my-uploads-next').click();
  await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===2);
  await page.locator('#my-uploads-previous').click();await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  assert.equal(requests.filter(r=>r[1]==='/upload-annotations').length,0);
  await rpc({command:'approve'});await page.locator('#my-uploads-refresh').click();
  await page.locator('.receipt-card').getByRole('button',{name:'Open',exact:true}).waitFor();
  malformedNoteLimit=true;
  guardPage=await context.newPage();guardPage.on('pageerror',e=>errors.push(e.message));
  await Promise.all([waitForRead(guardPage,'/library-catalogue'),guardPage.goto('https://photohouse.test/ui')]);
  await guardPage.locator('#my-uploads-open').waitFor({state:'attached'});
  assert.equal(legacySession,true);
  assert.equal(await guardPage.locator('#my-uploads-open').isVisible(),false,'upload history remains unavailable while restore is loading the library catalogue');
  assert.equal(await guardPage.locator('#my-uploads-panel').evaluate(panel=>panel.hidden),true,'history panel remains hidden during bootstrap');
  releaseBootstrapCatalogue();
  await guardPage.waitForFunction(()=>document.querySelectorAll('#grid .asset').length>0&&document.querySelector('#status').textContent==='');
  await guardPage.locator('#my-uploads-open').waitFor({state:'visible'});
  await guardPage.locator('#my-uploads-open').click();
  await guardPage.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).waitFor();
  await guardPage.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).locator('.annotation-open').click();
  await guardPage.locator('.annotation-dialog .annotation-composer').waitFor();
  await guardPage.locator('.annotation-composer button').nth(1).click();
  await guardPage.waitForFunction(()=>document.querySelector('.annotation-dialog[open] .annotation-status')?.textContent.length>0);
  assert.equal(await guardPage.evaluate(()=>window.__noteMedia.length),0,'malformed capture duration is rejected before a microphone prompt');
  assert.equal(await guardPage.evaluate(()=>window.__noteContexts.length),0,'malformed capture duration is rejected before AudioContext construction');
  assert.equal(await guardPage.evaluate(()=>window.__memoryAudioStartCount),0,'invalid capture requests do not stop current audio');
  await guardPage.close();guardPage=null;malformedNoteLimit=false;
  console.log('PASS delayed bootstrap gates upload history without losing the later receipt');
  console.log('PASS malformed note capture limit is rejected before permission or audio context setup');
  const selectedCard=page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`);
  await selectedCard.locator('.annotation-open').click();
  await selectedCard.locator('.annotation-dialog .annotation-composer').waitFor();
  assert.equal(await selectedCard.getByLabel('Where should this note appear?').inputValue(),'');
  assert.match(await selectedCard.locator('.annotation-original-help').textContent(),/original text or recording stays visible/);
  await selectedCard.getByLabel('Write a note').fill('The family walked by the lake.');
  await selectedCard.getByRole('button',{name:'Save note'}).click();
  await selectedCard.getByText('The family walked by the lake.').waitFor();
  assert.equal(await selectedCard.getByLabel('Write a note').inputValue(),'','a successful text-note receipt clears the draft it saved');
  await selectedCard.getByLabel('Where should this note appear?').selectOption(String(seed.asset_id));
  await selectedCard.getByLabel('Write a note').fill('Only this photo shows the blue kite.');
  await selectedCard.getByRole('button',{name:'Save note'}).click();
  await selectedCard.getByText('Only this photo shows the blue kite.').waitFor();
  await selectedCard.locator('.annotation-dialog').screenshot({path:path.join(artifacts,'family-note-dialog-desktop.png')});
  await selectedCard.locator('.annotation-dialog-heading button').click();
  await page.locator('#my-uploads-refresh').click();
  await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).locator('.annotation-open').click();
  await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).getByText('The family walked by the lake.').waitFor();
  await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).getByText('Only this photo shows the blue kite.').waitFor();
  const noteCard=page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`),noteText=noteCard.getByLabel('Write a note'),noteFile=noteCard.getByLabel('Add a WAV recording (up to 2 MiB)');
  await noteFile.setInputFiles({name:'synthetic.wav',mimeType:'audio/wav',buffer:Buffer.alloc(46)});assert.equal(await noteCard.getByRole('button',{name:'Save recording'}).isDisabled(),false,'a selected synthetic audio file enables audio save before the busy check');
  await noteText.fill('Submitted original; keep later words.');holdNoteTextSave=true;const heldTextSave=new Promise(resolve=>noteTextSaveHeld=resolve);await noteCard.getByRole('button',{name:'Save note'}).click();await heldTextSave;
  for(const control of [noteCard.getByLabel('Where should this note appear?'),noteCard.getByLabel('Language'),noteCard.getByLabel('I agree to local processing for a transcript and suggestions'),noteText,noteCard.getByLabel('Add a WAV recording (up to 2 MiB)'),noteCard.getByRole('button',{name:'Save note'}),noteCard.getByRole('button',{name:'Save recording'}),noteCard.getByRole('button',{name:'Record with microphone'})])assert.equal(await control.isDisabled(),true,'a pending text save freezes note and capture controls');
  await noteCard.getByRole('button',{name:'Record with microphone'}).evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));
  assert.equal(await page.evaluate(()=>window.__noteMedia.length),0,'programmatic capture during a note save does not prompt for a microphone');
  await noteText.evaluate(field=>{field.value='Newer words typed after submit';field.dispatchEvent(new Event('input',{bubbles:true}));});releaseNoteTextSave();
  await noteCard.getByText('Submitted original; keep later words.').waitFor();assert.equal(await noteText.inputValue(),'Newer words typed after submit','a success receipt clears only the exact draft sent');assert.equal(await noteText.isDisabled(),false,'successful save releases the reviewed composer');
  await noteText.fill('Retry the same note.');nextNoteTextFailure=true;await noteCard.getByRole('button',{name:'Save note'}).click();await noteCard.getByText('Save could not be confirmed. Your note is kept; retry to confirm the same save.').waitFor();assert.equal(await noteText.inputValue(),'Retry the same note.','failed save retains its original text');assert.equal(await noteText.isDisabled(),false,'failed save makes the composer editable');const failedMutation=noteTextMutations.at(-1);await noteCard.getByRole('button',{name:'Save note'}).click();await noteCard.getByText('Retry the same note.').waitFor();assert.equal(noteTextMutations.at(-1),failedMutation,'retry reuses the same mutation ID');assert.equal(await noteText.inputValue(),'','confirmed retry clears the same reviewed draft');
  console.log('PASS note save freezes edits/capture; success preserves newer words and failed retry preserves and reuses its mutation');
  const syntheticWav=Buffer.alloc(44+8000*2);syntheticWav.write('RIFF',0);syntheticWav.writeUInt32LE(syntheticWav.length-8,4);syntheticWav.write('WAVEfmt ',8);syntheticWav.writeUInt32LE(16,16);syntheticWav.writeUInt16LE(1,20);syntheticWav.writeUInt16LE(1,22);syntheticWav.writeUInt32LE(16000,24);syntheticWav.writeUInt32LE(32000,28);syntheticWav.writeUInt16LE(2,32);syntheticWav.writeUInt16LE(16,34);syntheticWav.write('data',36);syntheticWav.writeUInt32LE(syntheticWav.length-44,40);syntheticWav.writeInt16LE(120,44);
  await noteCard.getByLabel('I agree to local processing for a transcript and suggestions').check();await noteFile.setInputFiles({name:'synthetic.wav',mimeType:'audio/wav',buffer:syntheticWav});holdNoteAudioSave=true;const heldAudioSave=new Promise(resolve=>noteAudioSaveHeld=resolve);await noteCard.getByRole('button',{name:'Save recording'}).click();await heldAudioSave;
  for(const control of [noteCard.getByLabel('Where should this note appear?'),noteCard.getByLabel('Language'),noteCard.getByLabel('I agree to local processing for a transcript and suggestions'),noteText,noteFile,noteCard.getByRole('button',{name:'Save note'}),noteCard.getByRole('button',{name:'Record with microphone'}),noteCard.getByRole('button',{name:'Save recording'})])assert.equal(await control.isDisabled(),true,'a pending audio save freezes note and capture controls');
  await noteFile.evaluate((input,bytes)=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(bytes)],'newer.wav',{type:'audio/wav'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));},Array.from(syntheticWav));releaseNoteAudioSave();await noteCard.getByText('Recording saved.').waitFor();assert.equal(await noteFile.evaluate(input=>input.files[0]?.name),'newer.wav','an audio receipt clears only the exact recording it saved');assert.equal(await noteCard.getByRole('button',{name:'Save recording'}).isDisabled(),false,'successful audio receipt releases the composer with the newer recording intact');
  nextNoteAudioFailure=true;await noteCard.getByRole('button',{name:'Save recording'}).click();await noteCard.getByText('Recording could not be saved. Please check it and retry.').waitFor();assert.equal(await noteFile.evaluate(input=>input.files[0]?.name),'newer.wav','failed audio save preserves its selected original');assert.equal(await noteCard.getByRole('button',{name:'Save recording'}).isDisabled(),false,'failed audio save enables retry');const failedAudioMutation=noteAudioMutations.at(-1);await noteCard.getByRole('button',{name:'Save recording'}).click();await noteCard.getByText('Recording saved.').waitFor();assert.equal(noteAudioMutations.at(-1),failedAudioMutation,'audio retry reuses its mutation ID');assert.equal(await noteFile.evaluate(input=>input.files.length),0,'confirmed audio retry clears the exact recording');
  console.log('PASS audio save freezes fields, preserves a newer selected file, and failed retry reuses its mutation ID');
  await noteText.fill('Detached composer cannot save.');holdNoteTextSave=true;const detachedSaveHeld=new Promise(resolve=>noteTextSaveHeld=resolve);await noteCard.getByRole('button',{name:'Save note'}).click();await detachedSaveHeld;const oldSave=await noteCard.getByRole('button',{name:'Save note'}).elementHandle(),oldRecord=await noteCard.getByRole('button',{name:'Record with microphone'}).elementHandle(),requestsBeforeDetached=noteTextMutations.length;
  await noteCard.locator('.annotation-dialog-heading button').click();await noteCard.locator('.annotation-open').click();await noteCard.locator('.annotation-dialog .annotation-composer').waitFor();await oldSave.evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));await oldRecord.evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));
  assert.equal(noteTextMutations.length,requestsBeforeDetached,'a detached composer cannot start a second note save after the same dialog reopens');assert.equal(await page.evaluate(()=>window.__noteMedia.length),0,'a detached composer cannot start microphone capture after reopen');releaseNoteTextSave();console.log('PASS reopened note dialog rejects detached save and capture callbacks');
  await noteFile.setInputFiles([]);
  const noteContextsBeforePermission=await page.evaluate(()=>window.__noteContexts.length);
  const audioUploadsBeforePermission=requests.filter(r=>r[0]==='POST'&&r[1]==='/upload-annotations/audio').length;
  const pendingComposer=await noteCard.locator('.annotation-dialog .annotation-composer').elementHandle();
  await pendingComposer.evaluate(box=>{const cleanup=box._annotationCloseCleanup;box._annotationCloseCleanup=()=>{box.dataset.testCaptureDisposed='yes';cleanup();};});
  await noteCard.getByRole('button',{name:'Record with microphone'}).click();await page.waitForFunction(()=>window.__noteMedia.length===1);
  await noteCard.locator('.annotation-dialog-heading button').click();assert.equal(await pendingComposer.evaluate(box=>box.dataset.testCaptureDisposed),'yes','closing the note dialog disposes its current composer');assert.equal(await noteCard.locator('.annotation-dialog').evaluate(dialog=>dialog.open),false,'the synthetic note dialog is closed before delayed permission resolves');
  assert.equal(await page.evaluate(()=>window.__noteContexts.length),noteContextsBeforePermission,'closing a note dialog while permission is pending creates no context before the delayed stream is released');await page.evaluate(()=>window.__noteResolveMedia(0));await page.waitForFunction(()=>window.__noteMedia[0].track.stopped);
  assert.equal(await page.evaluate(previous=>window.__noteContexts.slice(previous).every(context=>context.closed),noteContextsBeforePermission),true,'a late resolved permission cannot leave an AudioContext open');
  assert.equal(await page.evaluate(()=>window.__noteMedia[0].track.stopCount),1,'closing a note dialog stops late microphone permission exactly once');
  assert.equal(requests.filter(r=>r[0]==='POST'&&r[1]==='/upload-annotations/audio').length,audioUploadsBeforePermission,'closing note capture before permission resolves cannot upload audio');
  console.log('PASS closing family-note dialog aborts pending microphone setup and discards its late stream');
  await noteCard.locator('.annotation-open').click();await noteCard.locator('.annotation-dialog .annotation-composer').waitFor();const durationContext=await page.evaluate(()=>window.__noteContexts.length),audioStartsBeforeNoteCapture=await page.evaluate(()=>window.__memoryAudioStartCount);await page.evaluate(()=>{window.__noteHoldResume=true;});await noteCard.getByRole('button',{name:'Record with microphone'}).click();await page.waitForFunction(()=>window.__noteMedia.length===2);assert.equal(await page.evaluate(()=>window.__noteMedia[1].audioStartCount),audioStartsBeforeNoteCapture+1,'valid original-note capture stops shared narration before requesting microphone permission');await page.evaluate(()=>window.__noteResolveMedia(1));await page.waitForFunction(count=>window.__noteContexts.length===count+1,durationContext);await page.waitForFunction(index=>typeof window.__noteContexts[index].resumeResolve==='function',durationContext);await page.evaluate(index=>window.__noteEmitFrames(index,235),durationContext);await noteCard.locator('.annotation-status').getByText('Recording ready. Save it to this batch or item.').waitFor();
  assert.equal(await noteCard.getByRole('button',{name:'Record with microphone'}).isDisabled(),false,'a duration-complete note is no longer stuck in startup while resume is pending');assert.equal(await noteCard.getByRole('button',{name:'Stop recording'}).isVisible(),false,'a duration-complete handle is not adopted after its callback already ran');await page.evaluate(index=>window.__noteReleaseResume(index),durationContext);await page.waitForTimeout(20);assert.equal(await noteCard.getByRole('button',{name:'Stop recording'}).isVisible(),false,'late setup return cannot reinstall a stopped capture');
  console.log('PASS maximum-duration callback before resume settles clears startup without adopting the stopped handle');await noteCard.locator('.annotation-dialog-heading button').click();
  const otherCard=page.locator(`.receipt-card[data-asset="${seed.other_asset_id}"]`);
  await otherCard.locator('.annotation-open').click();
  await otherCard.getByText('The family walked by the lake.').waitFor();
  assert.equal(await otherCard.getByText('Only this photo shows the blue kite.').count(),0);
  await otherCard.locator('.annotation-dialog-heading button').click();
  await page.locator('#my-uploads-panel').screenshot({path:path.join(artifacts,'my-uploads-desktop.png')});
  await page.locator('.receipt-card').getByRole('button',{name:'Open',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#viewer-media .viewer-surface img')?.naturalWidth>0).catch(async error=>{console.error(requests.slice(-20),errors,await page.locator('#status').textContent(),await page.locator('#viewer').evaluate(e=>e.open),await page.locator('#view-quality').textContent());throw error;});
  assert.match(await page.locator('#viewer-title').textContent(),new RegExp(String(seed.asset_id)));
  await page.locator('#close-viewer').click();
  await page.locator('#my-uploads-open').click();await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  await page.setViewportSize({width:390,height:844});const oldEnglishReceipt=await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).elementHandle();
  await page.locator('#language').click();
  await page.waitForFunction(()=>document.querySelector('#my-uploads-open').textContent==='我的上传');
  await page.waitForFunction(card=>!card.isConnected,oldEnglishReceipt);
  assert.equal(await oldEnglishReceipt.evaluate(card=>card.isConnected),false,'the authorized locale refresh clears the old receipt DOM');
  // The signed-in Chinese gallery refresh must finish before reopening history.
  await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===0&&document.querySelectorAll('#grid .asset').length>0&&document.querySelector('#status').textContent===''&&document.querySelector('#my-uploads-open').hidden===false);
  const chineseHistoryResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/uploads'&&response.request().method()==='GET');
  await page.locator('#my-uploads-open').click();
  await chineseHistoryResponse;
  await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  assert.match(await page.locator('.receipt-card').first().textContent(),/已加入相册库/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).locator('.annotation-open').click();
  await page.locator(`.receipt-card[data-asset="${seed.asset_id}"]`).locator('.annotation-dialog .annotation-composer').waitFor();
  assert.equal(await page.locator('.annotation-dialog[open]').evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  await page.locator('.annotation-dialog[open]').screenshot({path:path.join(artifacts,'family-note-dialog-phone-zh.png')});
  await page.locator('.annotation-dialog[open] .annotation-dialog-heading button').click();
  await page.locator('#my-uploads-panel').screenshot({path:path.join(artifacts,'my-uploads-phone-zh.png')});
  await page.locator('#my-uploads-panel > summary').click();
  await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===0);
  await page.locator('#my-uploads-open').click();await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  historyUnavailable=true;await page.locator('#my-uploads-refresh').click();
  await page.waitForFunction(()=>document.querySelector('#my-uploads-status').textContent.includes('暂时无法'));
  assert.equal(await page.locator('.receipt-card').count(),0);
  assert.equal(await page.locator('#library').isVisible(),true);
  historyUnavailable=false;await page.locator('#my-uploads-refresh').click();await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  holdHistory=true;const held=new Promise(resolve=>historyHeld=resolve);
  await page.locator('#my-uploads-refresh').click();await held;
  await page.locator('#my-uploads-panel > summary').click();releaseHistory();
  await page.waitForFunction(()=>!document.querySelector('#my-uploads-panel').open&&document.querySelectorAll('.receipt-card').length===0);
  await page.locator('#my-uploads-open').click();await page.waitForFunction(()=>document.querySelectorAll('.receipt-card').length===10);
  assert.equal(await page.locator('input.receipt-story-pick').count(),0,'viewers cannot start a story from a receipt');
  const pagePick=page.locator('#upload-story-page');
  assert.equal(await pagePick.isVisible(),false);
  const {first,another}=await rpc({command:'enable-story-picks'});
  await page.clock.install();
  await page.reload();
  await page.locator('#my-uploads-open').click();
  const uploadPick=id=>page.locator(`#my-uploads-list [data-asset="${id}"] input.receipt-story-pick`);
  const picked=()=>page.locator('#upload-story-list li').evaluateAll(rows=>rows.map(row=>row.dataset.asset));
  const start=page.locator('#upload-story-start');
  await pagePick.click();
  assert.deepEqual(await picked(),[seed.asset_id,another],'skip all eight unapproved receipts');
  assert.match(await pagePick.textContent(),/撤销刚选的 2 项/);
  // A keyboard user must be able to reach the last receipt and the next
  // page without losing the active control behind either sticky edge.
  await page.setViewportSize({width:320,height:568});
  await pagePick.evaluate(el=>{el.scrollIntoView({block:'center'});el.focus();});
  async function visibleStep(key){
    await page.keyboard.press(key);
    return page.evaluate(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const control=document.activeElement;
      const box=(control.closest('.receipt-story-choice')||control).getBoundingClientRect();
      const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
      return {id:control.id,visible:control.contains(hit)||hit?.closest('label')?.control===control};
    });
  }
  for(const [key,destination] of [['Tab','my-uploads-next'],['Shift+Tab','upload-story-page']]){
    let id='';
    for(let i=0;i<50&&id!==destination;i++){
      const step=await visibleStep(key);
      assert.ok(step.visible,key+' left a receipt control behind the navigation or story tray');
      id=step.id;
    }
    assert.equal(id,destination,'normal keyboard order is preserved');
  }
  await page.screenshot({path:path.join(artifacts,'story-picks-keyboard-320.png')});
  await page.setViewportSize({width:390,height:844});
  await pagePick.click();
  assert.deepEqual(await picked(),[]);
  const pickBoth=async()=>{
    await uploadPick(seed.asset_id).check();
    await page.locator('#my-uploads-next').click();
    await uploadPick(first).check();
    assert.deepEqual(await picked(),[seed.asset_id,first]);
    await page.locator('#my-uploads-previous').click();
    await uploadPick(seed.asset_id).waitFor();
    assert.ok(await uploadPick(seed.asset_id).isChecked());
    assert.deepEqual(await picked(),[seed.asset_id,first]);
  };
  await pickBoth();
  assert.equal(await start.textContent(),'讲一个故事');
  const picksBeforeSwitch=await picked();
  const switchingFile=page.locator('#web-upload-file');
  await switchingFile.setInputFiles({name:'Ready-for-family.png',mimeType:'image/png',buffer:Buffer.from('pending')});
  await page.locator('#language').click();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.deepEqual(await picked(),picksBeforeSwitch,'a language change lost the selected story order');
  assert.equal(await page.locator('.upload-queue-name').textContent(),'Ready-for-family.png');
  await page.locator('#my-uploads-refresh').filter({hasText:'Refresh'}).waitFor();
  await uploadPick(seed.asset_id).waitFor();
  assert.ok(await uploadPick(seed.asset_id).isChecked());
  assert.match(await uploadPick(seed.asset_id).getAttribute('aria-label'),/In story · 1/);
  assert.match(await page.locator('#upload-story-list li button').first().getAttribute('aria-label'),/Remove Photo/);
  assert.equal(await start.textContent(),'Tell a story');
  await page.locator('#language').click();
  await uploadPick(seed.asset_id).waitFor();
  assert.match(await uploadPick(seed.asset_id).getAttribute('aria-label'),/已选 · 第 1 项/);
  assert.equal(await page.locator('.upload-queue-name').textContent(),'Ready-for-family.png');
  assert.deepEqual(await picked(),picksBeforeSwitch);
  await page.locator('#web-upload-clear').click();
  const tiles=page.locator('#upload-story-list li button');
  await tiles.first().click();
  assert.equal(await uploadPick(seed.asset_id).isChecked(),false);
  await uploadPick(seed.asset_id).check();
  assert.deepEqual(await picked(),[first,seed.asset_id]);
  await page.locator('#my-uploads-list').evaluate(element=>element.scrollIntoView({block:'start'}));
  await page.screenshot({path:path.join(artifacts,'upload-story-cross-page-zh.png')});
  await page.locator('#my-uploads-panel > summary').click();
  await page.waitForFunction(()=>!document.querySelector('#upload-story-list').children.length);
  await page.locator('#my-uploads-open').click();
  await pickBoth();
  selectionFailure='drop';
  await start.click();
  await page.locator('#upload-story-status').filter({hasText:'重试'}).waitFor();
  assert.deepEqual(await picked(),[seed.asset_id,first],'dropped read keeps the picks');
  selectionFailure='stall';
  const waiting=new Promise(resolve=>selectionHeld=resolve);
  await start.click();
  await waiting;
  assert.ok(await start.isDisabled());
  await page.clock.fastForward(31000);
  await page.locator('#upload-story-status').filter({hasText:'重试'}).waitFor();
  assert.ok(await start.isEnabled(),'the timeout unlocks retry');
  releaseSelection();
  assert.deepEqual(await picked(),[seed.asset_id,first],'timed out validation preserves tap order');
  assert.ok(await page.locator('#story-workspace').isHidden());
  await start.click();
  await page.locator('#story-workspace[data-guide-step="frames"]').waitFor();
  assert.deepEqual(await page.locator('#story-selection input:checked').evaluateAll(inputs=>inputs.map(n=>n.value)),
    [seed.asset_id,first]);
  await page.locator('#story-workspace-close').click();
  await page.locator('#story-workspace').waitFor({state:'hidden'});
  selectionFailure='reorder';
  await start.click();
  const changed=page.locator('#my-uploads-status').filter({hasText:'重新选择'});
  await changed.waitFor();
  assert.deepEqual(await picked(),[]);
  assert.ok(await page.locator('#story-workspace').isHidden(),'unexpected order must not open the editor');
  await page.locator('#my-uploads-refresh').click();
  await pickBoth();
  assert.ok((await rpc({command:'withdraw-story-pick'})).ok);
  await start.click();
  await changed.waitFor();
  assert.ok(requests.some(([method,url,status])=>method==='POST'&&url==='/uploads/story-selection'&&status===403));
  assert.deepEqual(await picked(),[]);
  assert.ok(await page.locator('#story-workspace').isHidden());
  assert.equal(await page.locator('#my-uploads-list .receipt-card').count(),0);
  assert.equal(requests.filter(([method,url])=>method==='POST'&&['/story-workspace/preview','/memory-stories'].includes(url)).length,0);
  await page.locator('#my-uploads-refresh').click();
  await uploadPick(seed.asset_id).check();
  console.log('PASS cross-page story picks, retry, explicit opening, altered response order and real approval withdrawal');
  await page.locator('#upload-story-clear').click();
  const {order}=await rpc({command:'five-approved-pages'});
  assert.equal(new Set(order).size,50);
  await page.locator('#my-uploads-refresh').click();
  // A large approval batch pages independently of receipts and story picks.
  const inbox=page.locator('#upload-updates');
  const notices=inbox.locator('li');
  const shown=()=>notices.evaluateAll(nodes=>nodes.map(node=>node.dataset.asset));
  await inbox.locator('li[data-asset="'+order[0]+'"]').waitFor({state:'attached'});
  await inbox.locator('#upload-updates-toggle').click();
  assert.deepEqual(await shown(),order.slice(0,8));
  await inbox.locator('#upload-updates-read').click();
  assert.equal(await inbox.locator('li.unread').count(),0);
  await inbox.locator('#upload-updates-next').click();
  await inbox.locator('li[data-asset="'+order[8]+'"]').waitFor();
  assert.deepEqual(await shown(),order.slice(8,16));
  assert.equal(await inbox.locator('li.unread').count(),8);
  assert.equal(await notices.locator('button').count(),0,'approval alone cannot open a photo');
  await rpc({command:'prepare-photos'});
  await inbox.locator('#upload-updates-refresh').click();
  const openPhoto=notices.locator('button');
  await openPhoto.nth(2).waitFor();
  assert.equal(await openPhoto.count(),3);
  await openPhoto.nth(1).press('Enter');
  async function checkPhoto(index){
    const id=order[[8,10,13][index]];
    await page.waitForFunction(id=>{
      const img=document.querySelector('#viewer-media .viewer-surface img');
      return img?.naturalWidth===120&&new URL(img.src).pathname==='/assets/'+id+'/thumbnail';
    },id);
    assert.equal(await page.locator('#view-position').textContent(),`上传动态 · ${index+1} / 3`);
    assert.equal(await page.locator('#view-previous').isDisabled(),index===0);
    assert.equal(await page.locator('#view-next').isDisabled(),index===2);
  }
  await checkPhoto(1);
  const strip=page.locator('#viewer-filmstrip img');
  await strip.evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
  assert.deepEqual(await strip.evaluateAll(images=>images.map(image=>new URL(image.src).pathname)),
    [8,10,13].map(i=>'/assets/'+order[i]+'/thumbnail'),'no pending or other-page photos in the strip');
  await page.screenshot({path:path.join(artifacts,'ready-photos-phone-zh.png')});
  const previousSize=await page.evaluate(()=>{
    const root=document.documentElement,old=root.style.fontSize;
    root.style.fontSize=1.5*parseFloat(getComputedStyle(root).fontSize)+'px';
    return old;
  });
  assert.ok(await page.locator('#viewer-sequence').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.locator('#view-next').click();
  await checkPhoto(2);
  await page.evaluate(size=>{document.documentElement.style.fontSize=size;},previousSize);
  await page.setViewportSize({width:1200,height:900});
  await page.locator('#view-previous').click();
  await checkPhoto(1);
  await page.screenshot({path:path.join(artifacts,'ready-photos-desktop-zh.png')});
  await page.locator('#viewer-filmstrip button').first().click();
  await checkPhoto(0);
  await page.locator('#close-viewer').click();
  assert.ok(await openPhoto.nth(1).evaluate(button=>document.activeElement===button));
  await page.setViewportSize({width:390,height:844});
  assert.deepEqual(await shown(),order.slice(8,16));
  assert.equal(await inbox.locator('li.unread').count(),8,'browsing does not mark the whole page read');
  console.log('PASS ready photo strip, keyboard return and page-scoped navigation in upload order');
  updatesUnavailable=true;
  await inbox.locator('#upload-updates-refresh').click();
  await inbox.locator('#upload-updates-summary').filter({hasText:'暂时无法刷新'}).waitFor();
  assert.equal(await notices.count(),0,'a failed check removes stale open links');
  assert.equal(await page.locator('#my-uploads-list .receipt-card').count(),10);
  updatesUnavailable=false;
  await inbox.locator('#upload-updates-refresh').click();
  await inbox.locator('li[data-asset="'+order[0]+'"]').waitFor();
  await inbox.locator('#upload-updates-next').click();
  await inbox.locator('li[data-asset="'+order[8]+'"]').waitFor();
  assert.equal(await inbox.locator('li.unread').count(),8,'an outage does not reset read state');
  await inbox.locator('#upload-updates-prev').click();
  await inbox.locator('li[data-asset="'+order[0]+'"]').waitFor();
  assert.equal(await inbox.locator('li.unread').count(),1,'only newly ready photo gets a fresh dot');
  assert.equal(await inbox.locator('li.unread').getAttribute('data-asset'),order[0]);
  await inbox.locator('#upload-updates-read').click();
  assert.equal(await inbox.locator('li.unread').count(),0);
  await inbox.locator('#upload-updates-toggle').click();
  assert.deepEqual(await picked(),[]);
  console.log('PASS approval notices page independently and mark only displayed updates');
  for(let offset=0;offset<40;offset+=10){
    await uploadPick(order[offset]).waitFor();
    await pagePick.click();
    assert.deepEqual(await picked(),order.slice(0,offset+10));
    await page.locator('#my-uploads-next').click();
  }
  await uploadPick(order[40]).waitFor();
  assert.ok(await pagePick.isHidden(),'never take an implicit partial page');
  assert.match(await page.locator('#upload-story-note').textContent(),/8 项/);
  for(const id of order.slice(40,48))await uploadPick(id).check();
  assert.ok(await pagePick.isHidden(),'no page action when full');
  assert.ok(await uploadPick(order[48]).isDisabled());
  assert.deepEqual(await picked(),order.slice(0,48));
  await start.click();
  await page.locator('#story-workspace[data-guide-step="frames"]').waitFor();
  // The editor paginates eight frames at a time, versus ten per upload page.
  const frames=[];
  for(let index=0;index<6;index++){
    if(index)await page.locator('#story-selection-next').click();
    const visible=await page.locator('#story-selection input:checked').evaluateAll(boxes=>boxes.map(box=>box.value));
    assert.equal(visible.length,8);
    frames.push(...visible);
  }
  assert.deepEqual(frames,order.slice(0,48),'full handoff keeps all five pages in order');
  assert.ok(await page.locator('#story-selection-next').isDisabled());
  const lastPicture=page.locator('#story-selection .story-frame-choice img').last();
  await lastPicture.scrollIntoViewIfNeeded();
  await lastPicture.evaluate(img=>img.decode());
  await page.screenshot({path:path.join(artifacts,'last-eight-frames.png')});
  await page.locator('#story-workspace-close').click();
  await page.locator('#story-workspace').waitFor({state:'hidden'});
  console.log('PASS page selection, explicit final eight and 48 ordered story frames');
  await rpc({command:'revoke'});await page.locator('#my-uploads-refresh').click();
  await page.locator('#upload-story-picks').waitFor({state:'hidden'});
  assert.deepEqual(await picked(),[]);
  await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('.receipt-card').count(),0);
  assert.ok(await inbox.isHidden());
  assert.equal(await notices.count(),0);
  assert.equal(await page.locator('#my-uploads-open').isVisible(),false,'revocation clears upload-history access with the old account scope');
  assert.equal(await page.locator('#my-uploads-panel').evaluate(panel=>panel.hidden),true,'revocation keeps the history panel unavailable');
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({passed:['member history distinct from owner review','10 plus 2 pagination','pending has no open','notes load only when dialog opens','real promotion reflected after refresh','folder and item notes saved and scoped through signed-in browser','approved opens authorized viewer','Chinese narrow dialog without overflow','closing clears receipts','503 clears rows while gallery remains usable','late closed-panel response discarded','revocation clears private history'],artifacts}));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  releaseFirstGallery();releaseBootstrapCatalogue();
  stopping=true;clearTimeout(readyTimer);for(const call of pending.values())clearTimeout(call.timer);pending.clear();
  if(browser)await browser.close();
  if(bridge.exitCode===null&&bridge.signalCode===null){
    if(bridgeFailure)bridge.kill();
    else if(!bridge.stdin.destroyed&&!bridge.stdin.writableEnded)bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');
  }
});
