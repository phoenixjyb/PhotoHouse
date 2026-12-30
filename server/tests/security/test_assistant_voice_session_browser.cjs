/* Synthetic browser coverage for opt-in assistant voice-session fencing. */
'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||process.env.PLAYWRIGHT_MODULE_PATH||'playwright-core');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-assistant-voice-'));
fs.mkdirSync(artifacts,{recursive:true,mode:0o700});fs.chmodSync(artifacts,0o700);console.log('ARTIFACTS_DIR '+artifacts);
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'assistant_pending_recovery_browser_bridge.py'),'--private-workspace'],{cwd:root,stdio:['pipe','pipe','pipe']});
let latestLegacyResult=null,pagedFixture=null,pageReturnGate=null,pageForwardGate=null,pagedTotal=21,createResponseGate=null;
let serial=0,readyResolve,readyReject,nextTurn=0,turnMode=null,privateReplyMode='results',privateSpeechGate=null,playbackTrackingEnabled=false,asrErrorCode=null,loggedPhone=null,restoreSessionGate=null,nextAsrGate=null,nextAsrText=null;const pendingRpc=new Map(),requests=[],transcriptionRequests=[],privateSpeechRequests=[],playbackRequests=[],privateTurnVersions=[],errors=[],origins=[],gates=new Set(),receiptReplies=new Map();
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});bridge.stderr.on('data',chunk=>process.stderr.write(chunk));
createInterface({input:bridge.stdout}).on('line',line=>{const value=JSON.parse(line);if(value.ready){readyResolve();return;}const call=pendingRpc.get(value.id);if(call){pendingRpc.delete(value.id);call.resolve(value);}});
bridge.on('exit',code=>{if(code){readyReject(new Error(`Fixture bridge exited (${code})`));for(const call of pendingRpc.values())call.reject(new Error('Fixture bridge exited'));}});
const rpc=message=>new Promise((resolve,reject)=>{const id=++serial;pendingRpc.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...message,id})+'\n');});
function gate(){let arrive,release,finish;const value={arrived:new Promise(resolve=>{arrive=resolve;}),released:new Promise(resolve=>{release=resolve;}),finished:new Promise(resolve=>{finish=resolve;}),arrive:()=>arrive(),release:()=>release(),finish:()=>finish()};gates.add(value);return value;}
function tracking(id,status='succeeded'){return {'X-PhotoHouse-Tracking':'enabled','X-PhotoHouse-Request-Id':id,'X-PhotoHouse-Receipt-Status':status};}
function audioWav(){const bytes=new Uint8Array(46),view=new DataView(bytes.buffer),label=(offset,value)=>{for(let i=0;i<value.length;i++)bytes[offset+i]=value.charCodeAt(i);};label(0,'RIFF');view.setUint32(4,38,true);label(8,'WAVE');label(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);label(36,'data');view.setUint32(40,2,true);return bytes;}
let browser,context,page;
(async()=>{
  await ready;browser=await chromium.launch({headless:true,...(process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}) ,args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  await context.addInitScript(require('./assistant_voice_device.cjs'));
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());if(url.origin!=='https://photohouse.test'){origins.push(url.origin);await route.abort();return;}
    const entry={method:request.method(),path:url.pathname+url.search,headers:await request.allHeaders(),body:request.postData()||''};requests.push(entry);
    if(entry.method==='POST'&&url.pathname==='/auth/login')loggedPhone=JSON.parse(entry.body).phone;
    if(entry.method==='GET'&&url.pathname==='/auth/session'&&restoreSessionGate){const held=restoreSessionGate;restoreSessionGate=null;held.arrive();try{await held.released;}finally{held.finish();gates.delete(held);}}
    if(entry.method==='GET'&&url.pathname==='/assistant/v1/capabilities'){
      await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify({version:1,enabled:true,text:true,transcribe:true,speech:true})});return;
    }
    if(entry.method==='POST'&&url.pathname==='/assistant/v1/transcribe'){
      const id=entry.headers['x-photohouse-request-id'];await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store',...tracking(id)},body:JSON.stringify({version:1,text:'找最近的照片',language:'zh'})});return;
    }
    if(entry.method==='POST'&&url.pathname==='/assistant/v1/turns'){
      const mode=turnMode;turnMode=null;if(mode?.gate){mode.gate.arrive();await mode.gate.released;}
      nextTurn++;const body=JSON.parse(entry.body),id=String(800+nextTurn),ctx={library_id:body.library_id,binding:'c'.repeat(64),fingerprint:'d'.repeat(64),filters:{},visible_ids:[id],total:1};
      const result={version:1,kind:'results',reply:`Voice reply ${nextTurn}`,context:ctx,filters:{},items:[{id,kind:'image'}],total:1,has_more:false,effect:null};latestLegacyResult=result;
      try{await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store',...tracking(entry.headers['x-photohouse-request-id'])},body:JSON.stringify(result)});}catch(error){if(!/closed|handled|cancel|abort|Invalid InterceptionId/i.test(error.message))throw error;}
      finally{mode?.gate?.finish();gates.delete(mode?.gate);}return;
    }
    if(entry.method==='POST'&&/\/libraries\/[^/]+\/discovery\/v1\/search$/.test(url.pathname)&&JSON.parse(entry.body).binding==='c'.repeat(64)){
      const body=JSON.parse(entry.body);assert.equal(body.fingerprint,latestLegacyResult.context.fingerprint);assert.equal(body.page_size,20);assert.equal(body.page,1);
      await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify({...latestLegacyResult.context,items:latestLegacyResult.items,page:1,page_size:20,has_more:false})});return;
    }
    if(entry.method==='POST'&&url.pathname==='/assistant/v1/speech'){
      const headers={'cache-control':'no-store',...tracking(entry.headers['x-photohouse-request-id']),...(playbackTrackingEnabled?{'X-PhotoHouse-Playback-Tracking':'enabled'}:{})};await route.fulfill({status:200,contentType:'audio/wav',headers,body:Buffer.from(audioWav())});return;
    }
    if(entry.method==='GET'&&url.pathname==='/assistant/workspace/v1/result-page-capabilities'){
      await route.fulfill({status:200,json:{version:1,available:true,page_size:20}});return;
    }
    if(entry.method==='POST'&&url.pathname.endsWith('/result-pages')&&pagedFixture){
      const {thread_id,request_id,revision,library_id,binding,fingerprint,item}=pagedFixture;
      const fields=url.pathname.split('/'),body=JSON.parse(entry.body);
      assert.equal(fields[5],thread_id);
      assert.equal(fields[7],request_id);
      const pageNumber=body.page,total=pagedFixture.envelope.result.total;
      assert(pageNumber===2||pageNumber===3&&total===42);
      assert.deepEqual(body,{version:1,library_id,expected_revision:revision,page:pageNumber});
      const items=total===21?[item]:Array.from({length:pageNumber===2?20:2},(_,index)=>{
        const id=String(10000+(pageNumber-1)*20+index);
        return {...item,id,thumbnail_url:`/assets/${id}/thumbnail?${new URLSearchParams({library:library_id})}`};
      });
      const held=pageForwardGate;pageForwardGate=null;
      if(held){held.arrive();await held.released;}
      try{await route.fulfill({status:200,json:{version:1,thread_id,request_id,revision,library_id,
        search_version:1,binding,fingerprint,page:pageNumber,page_size:20,total,has_more:pageNumber*20<total,items}});}
      finally{held?.finish();}
      return;
    }
    if(entry.method==='GET'&&url.pathname.endsWith('/current-result')&&pagedFixture){
      const {envelope,thread_id,request_id,revision,library_id}=pagedFixture;
      if(url.pathname===`/assistant/workspace/v1/threads/${thread_id}/requests/${request_id}/current-result`){
        assert.equal(url.searchParams.get('library_id'),library_id);
        assert.equal(url.searchParams.get('expected_revision'),String(revision));
        const held=pageReturnGate;
        pageReturnGate=null;
        if(held){held.arrive();await held.released;}
        try{await route.fulfill({status:200,json:{...envelope,recovered:true}});}
        finally{held?.finish();gates.delete(held);}
        return;
      }
    }
    if(entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(url.pathname)){
      const body=JSON.parse(entry.body),requestId=entry.headers['x-photohouse-request-id'],mode=privateReplyMode;
      const kind=mode==='unsupported'?'unsupported':mode==='clarification'?'clarification':'results';
      const reply=mode==='over-limit'?'家'.repeat(201):mode==='clarification'?'Private clarification reply':mode==='zero-results'?'Private zero-result reply':mode==='unsupported'?'Private unsupported reply':mode==='recovered'?'Private recovered reply':'Private results reply';
      const assetId=body.library_id==='family-b'?'201':'101';
      const paged=mode==='paged-results';
      const visibleIds=paged?Array.from({length:20},(_,index)=>String(10000+index)):[assetId];
      const total=paged?pagedTotal:1;
      const context=['results','clarification','unsupported','paged-results'].includes(mode)?{library_id:body.library_id,binding:'e'.repeat(64),fingerprint:'f'.repeat(64),filters:{},visible_ids:visibleIds,total}:null;
      const photo=id=>({id,kind:'image',width:640,height:480,duration_sec:null,taken_at:null,
        thumbnail_url:`/assets/${id}/thumbnail?${new URLSearchParams({library:body.library_id})}`});
      const items=context?visibleIds.map(photo):[];
      const result={version:1,kind,reply,context,filters:context?.filters??null,items,total:context?total:0,has_more:paged,effect:null};
      const envelope={version:1,thread_id:url.pathname.split('/')[5],request_id:requestId,status:'completed',revision:body.expected_revision+1,recovered:mode==='recovered',error:null,result};
      if(paged)pagedFixture={envelope,thread_id:envelope.thread_id,request_id:requestId,revision:envelope.revision,
        library_id:body.library_id,binding:context.binding,fingerprint:context.fingerprint,item:photo(assetId)};
      privateTurnVersions.push({version:result.version,searchHeader:entry.headers['x-photohouse-search-version']||null});
      try{await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store',...tracking(requestId)},body:JSON.stringify(envelope)});}catch(error){if(!/closed|handled|cancel|abort|Invalid InterceptionId/i.test(error.message))throw error;}return;
    }
    if(entry.method==='GET'&&url.pathname==='/assets/201/thumbnail'&&url.searchParams.get('library')==='family-b'){
      await route.fulfill({status:200,contentType:'image/jpeg',path:path.join(__dirname,'fixtures/home-8x8.jpg')});return;
    }
    if(entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/requests\/[^/]+\/speech$/.test(url.pathname)){
      privateSpeechRequests.push(entry);
      const speechGate=privateSpeechGate;privateSpeechGate=null;if(speechGate){speechGate.arrive();await speechGate.released;}
      const headers={'cache-control':'no-store',...tracking(entry.headers['x-photohouse-request-id']),...(playbackTrackingEnabled?{'X-PhotoHouse-Playback-Tracking':'enabled'}:{})};try{await route.fulfill({status:200,contentType:'audio/wav',headers,body:Buffer.from(audioWav())});}catch(error){if(!/closed|handled|cancel|abort|Invalid InterceptionId/i.test(error.message))throw error;}finally{speechGate?.finish();gates.delete(speechGate);}return;
    }
    // This fixture intentionally models an older server: it rejects only the
    // negotiated v2 probe, so the client must requalify voice on the v1 caps.
    if(entry.method==='GET'&&url.pathname==='/assistant/workspace/v1/capabilities'&&entry.headers['x-photohouse-search-version']==='2'){
      await route.fulfill({status:400,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify({error:'invalid_request',detail:'Search version is not supported on this endpoint'})});return;
    }
    if(entry.method==='POST'&&/^\/assistant\/v1\/receipts\/[^/]+\/playback$/.test(url.pathname)){playbackRequests.push(entry);const requestId=url.pathname.split('/')[4],body=JSON.parse(entry.body);await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify({version:1,request_id:requestId,playback_outcome:body.outcome})});return;}
    if(entry.method==='GET'&&/^\/assistant\/v1\/receipts\/[^/]+$/.test(url.pathname)){const id=decodeURIComponent(url.pathname.split('/').at(-1)),body=receiptReplies.get(id)||{version:1,request_id:id,operation:'transcribe',status:'received'};await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify(body)});return;}
    if(entry.method==='POST'&&url.pathname.endsWith('/outcome')){await route.fulfill({status:204,headers:{'cache-control':'no-store'},body:''});return;}
    const headers={...entry.headers};delete headers['content-length'];if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';const result=await rpc({method:entry.method,path:entry.path,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    let response={...result};
    if(createResponseGate&&entry.method==='POST'&&url.pathname==='/assistant/workspace/v1/threads'){
      const held=createResponseGate;createResponseGate=null;held.arrive();await held.released;
    }
    if(entry.method==='GET'&&url.pathname==='/assistant/workspace/v1/capabilities'&&response.status===200){const caps=JSON.parse(Buffer.from(response.body,'base64').toString());if(loggedPhone==='+12025550100'){caps.available=false;caps.threads=false;caps.server_owned_turns=false;caps.reply_speech=false;}else{caps.reply_speech=true;}response.body=Buffer.from(JSON.stringify(caps)).toString('base64');}
    const outputHeaders={...response.headers};delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];try{await route.fulfill({status:response.status,headers:outputHeaders,body:Buffer.from(response.body,'base64')});}catch(error){if(!/closed|handled|cancel|Invalid InterceptionId/.test(error.message))throw error;}
  });
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack||error.message));await page.goto('https://photohouse.test/ui');await page.locator('#auth').waitFor({state:'visible'});
  await page.locator('#phone').fill('+12025550100');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();
  await page.locator('#assistant-panel > summary').click();await page.locator('#assistant-voice-start').waitFor({state:'visible'});
  assert.equal(await page.locator('#assistant-panel > summary').textContent(),'小贾 · 拾光助手','the current Jude assistant label is visible');
  let desktopLayout=await page.evaluate(()=>({width:innerWidth,pageWidth:document.documentElement.scrollWidth,controls:document.querySelector('#assistant-voice-session').getBoundingClientRect().toJSON()}));assert(desktopLayout.pageWidth<=desktopLayout.width,'desktop voice controls do not cause horizontal overflow');
  await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();const desktopCapture=path.join(artifacts,'assistant-voice-session-desktop.png');await page.screenshot({path:desktopCapture,fullPage:false});fs.chmodSync(desktopCapture,0o600);
  await page.setViewportSize({width:390,height:844});let layout=await page.evaluate(()=>({width:innerWidth,pageWidth:document.documentElement.scrollWidth,controls:document.querySelector('#assistant-voice-session').getBoundingClientRect().toJSON()}));assert(layout.pageWidth<=layout.width,'phone voice controls do not cause horizontal overflow');
  await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();const enlarged=await page.locator('#assistant-voice-session').evaluate(root=>[...root.querySelectorAll('button,p')].map(node=>getComputedStyle(node).fontSize));await page.locator('#assistant-voice-session').evaluate((root,rows)=>[...root.querySelectorAll('button,p')].forEach((node,index)=>{node.dataset.phVoiceBaseFontSize=rows[index];node.style.fontSize=`${parseFloat(rows[index])*1.5}px`;node.style.lineHeight='1.4';}),enlarged);layout=await page.evaluate(()=>({width:innerWidth,pageWidth:document.documentElement.scrollWidth,controls:document.querySelector('#assistant-voice-session').getBoundingClientRect().toJSON()}));assert(layout.pageWidth<=layout.width,'phone voice controls remain within the viewport with 150% text');const phoneCapture=path.join(artifacts,'assistant-voice-session-phone-text150.png');await page.screenshot({path:phoneCapture,fullPage:false});fs.chmodSync(phoneCapture,0o600);
  const calls=()=>page.evaluate(()=>window.__phGetUserMediaCalls),feed=async(value,count)=>{assert(await page.evaluate(({value,count})=>window.__phFeed(value,count),{value,count}));};
  const makeUtterance=async()=>{await waitFor(()=>document.querySelector('#assistant-mic')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#assistant-stop')?.hidden===false&&typeof window.__phAudioProcessors.at(-1)?.onaudioprocess==='function','active capture ready before synthetic frame feed');await feed(.35,5120);await feed(0,20480);};
  const waitFor=async(fn,label,arg=undefined)=>{await page.waitForFunction(fn,arg,{timeout:8000}).catch(error=>{throw new Error(`${label}: ${error.message}`);});};
  const waitForNode=async(fn,label)=>{const deadline=Date.now()+8000;while(!fn()){if(Date.now()>deadline)throw new Error(`${label}: timed out`);await page.waitForTimeout(20);}};
  assert.equal(await page.locator('#assistant-voice-title').textContent(),'准备好了，等你开始','idle assistant explicitly waits for consent');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  await page.locator('#assistant-text').fill('Typed text stays in the composer');
  await page.evaluate(()=>{window.__phHoldMicrophone=true;});
  await page.locator('#assistant-voice-start').click();await waitFor(()=>window.__phGetUserMediaCalls===1,'session starts microphone');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'opening','permission/capture startup cannot claim to be listening');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  await page.evaluate(()=>{window.__phHoldMicrophone=false;window.__phResolveMicrophone();});
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','actual capture marks listening');
  assert.equal(await page.locator('#assistant-voice-title').textContent(),'轮到你了，我在听');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风开启');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/暂停.*结束语音/);
  const spokenControlsZhCapture=path.join(artifacts,'assistant-spoken-controls-zh-phone-text150.png');await page.screenshot({path:spokenControlsZhCapture,fullPage:false});fs.chmodSync(spokenControlsZhCapture,0o600);

  assert.equal(await page.locator('#assistant-voice-pause').isVisible(),true);assert.equal(await page.locator('#assistant-mic').isVisible(),false,'one-shot dictation is hidden during continuous session');
  assert.equal(await page.locator('#assistant-voice-draft').isVisible(),true,'the hidden composer advertises an unsent draft without repeating it');
  assert.equal(await page.locator('#assistant-text').isVisible(),false,'the locked composer leaves browsing space');
  assert.equal(await page.locator('#assistant-stop').textContent(),'说完了');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-voice-pause');
  async function checkDock(){
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const pinned=await page.evaluate(()=>{
      const session=document.querySelector('#assistant-voice-session');
      const controls=['pause','end'].map(name=>document.querySelector('#assistant-voice-'+name));
      const tappable=controls.every(node=>{
        const r=node.getBoundingClientRect();
        return r.y>=0&&r.bottom<=innerHeight+1&&r.width>=44&&r.height>=44&&
          document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===node;
      });
      const [pause,end]=controls.map(node=>node.getBoundingClientRect());
      return {tappable,aligned:Math.abs(pause.y-end.y)<1,overflow:session.scrollWidth>session.clientWidth+1,
        isBottom:Math.abs(session.getBoundingClientRect().bottom-innerHeight)<1};
    });
    assert.deepEqual(pinned,{tappable:true,aligned:true,overflow:false,isBottom:true});
  }
  await checkDock();
  await page.evaluate(()=>window.scrollTo({top:document.body.scrollHeight,behavior:'instant'}));
  await checkDock();
  await page.setViewportSize({width:670,height:320});
  await checkDock();
  await page.screenshot({path:path.join(artifacts,'assistant-voice-dock-landscape.png')});
  await page.setViewportSize({width:390,height:844});
  await checkDock();
  const heldAsr=gate();let asrGate=heldAsr;await context.route('**/assistant/v1/transcribe',async route=>{const headers=route.request().headers(),id=headers['x-photohouse-request-id'],requestGate=nextAsrGate||asrGate,requestText=nextAsrText||'找最近的照片';nextAsrGate=null;nextAsrText=null;transcriptionRequests.push({id,headers});requestGate.arrive();await requestGate.released;const code=asrErrorCode;asrErrorCode=null;const statuses={speech_no_input:422,speech_busy:503,speech_timeout:504,speech_invalid_response:502,speech_unavailable:503};try{await route.fulfill(code?{status:statuses[code],contentType:'application/json',headers:{'cache-control':'no-store'},body:JSON.stringify({error:code,detail:'safe fixture detail'})}:{status:200,contentType:'application/json',headers:{'cache-control':'no-store',...tracking(id)},body:JSON.stringify({version:1,text:requestText,language:'zh'})});}catch{}requestGate.finish();gates.delete(requestGate);});
  await makeUtterance();await heldAsr.arrived;assert.equal(await calls(),1,'the session does not open a second mic during ASR');assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'transcribing');assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  await page.locator('#assistant-voice-pause').click();assert.equal(await page.locator('#assistant-voice-resume').isVisible(),true);heldAsr.release();await heldAsr.finished;await page.waitForTimeout(80);
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,0,'pause invalidates the delayed ASR result');assert.equal(await calls(),1,'paused stale ASR cannot reopen the microphone');
  await page.locator('#assistant-voice-resume').click();await waitFor(()=>window.__phGetUserMediaCalls===2,'resume reopens microphone in same scope');const pendingTurnGate=gate();turnMode={gate:pendingTurnGate};await makeUtterance();await pendingTurnGate.arrived;
  const pendingVoiceEntry=page.locator('.assistant-turn-trail-entry--pending');
  const stripJump=page.locator('#assistant-show-thumbnails');
  assert.equal(await stripJump.isHidden(),true,'there is no previous strip to reveal during a pending turn');
  async function revealCurrentStrip(label){
    await stripJump.waitFor({state:'visible',timeout:4000});
    assert.equal(await stripJump.textContent(),label);
    const before={mic:await calls(),posts:requests.filter(entry=>entry.method==='POST'&&entry.path.endsWith('/turns')).length};
    await stripJump.focus();
    await page.keyboard.press('Enter');
    const result=await page.evaluate(()=>{
      const strip=document.querySelector('#assistant-results');
      const thumb=strip.querySelector('.assistant-thumbnail-open').getBoundingClientRect();
      const navigation=document.querySelector('#memory-navigation').getBoundingClientRect();
      const dock=document.querySelector('#assistant-voice-session').getBoundingClientRect();
      return {focused:document.activeElement===strip,within:thumb.top>=navigation.bottom-1&&thumb.bottom<=dock.top+1,
        unique:document.querySelectorAll('#assistant-results').length===1,phase:document.querySelector('#assistant-voice-session').dataset.phase};
    });
    assert.deepEqual(result,{focused:true,within:true,unique:true,phase:'speaking'});
    assert.deepEqual({mic:await calls(),posts:requests.filter(entry=>entry.method==='POST'&&entry.path.endsWith('/turns')).length},before);
  }
  await pendingVoiceEntry.waitFor({state:'visible'});assert.equal(await pendingVoiceEntry.locator('.assistant-turn-trail-text').first().textContent(),'找最近的照片','recognized speech is visible before the assistant response returns');
  assert.match(await pendingVoiceEntry.locator('.assistant-turn-trail-pending').textContent(),/正在当前相册库中查找/);assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'requesting');assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,1,'one protected turn is in flight for the recognized request');pendingTurnGate.release();
  await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Voice reply 1',undefined,{timeout:8000}).catch(async error=>{throw new Error(`turn1 timeout status=${await page.locator('#assistant-status').textContent()} session=${await page.locator('#assistant-voice-session-status').textContent()} transcribing=${await page.locator('#assistant-transcribing').count().catch(()=>-1)} requests=${JSON.stringify(requests.map(item=>item.path))}: ${error.message}`);});assert.equal(await page.locator('.assistant-turn-trail-entry--pending').count(),0,'the pending voice bubble is replaced by the completed exchange');await page.locator('#assistant-turn-trail').getByText('找最近的照片',{exact:true}).waitFor();await page.locator('#assistant-turn-trail').getByText('Voice reply 1',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报结果…',undefined,{timeout:8000}).catch(async error=>{throw new Error(`speech state=${await page.locator('#assistant-voice-session-status').textContent()} speech visible=${await page.locator('#assistant-speech').isVisible()} audio=${await page.locator('#assistant-speech-audio').evaluate(node=>({paused:node.paused,src:node.src}))} req=${JSON.stringify(requests.map(item=>item.path))}: ${error.message}`);});
  assert.equal(await page.locator('#assistant-text').inputValue(),'Typed text stays in the composer','a voice request does not overwrite text that was already typed');assert.equal(await calls(),2,'no new capture begins while count speech is playing');assert.equal(await page.locator('#assistant-text').isDisabled(),true,'text editing is locked while the voice session owns speech');assert.equal(await page.locator('#assistant-send').isDisabled(),true,'manual submission is locked during automatic speech');assert.equal(await page.locator('#assistant-play').isDisabled(),true,'manual TTS cannot overlap automatic reply speech');assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,1);assert.equal(requests.find(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').headers['x-photohouse-parent-request-id'],transcriptionRequests[1].id,'tracked voice ASR is linked as the protected turn parent');
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='speaking','current reply is speaking');
  await revealCurrentStrip('看结果');
  const unavailable=page.locator('#assistant-results .assistant-thumbnail-unavailable').first();
  await unavailable.waitFor({state:'visible',timeout:4000});
  assert.equal(await unavailable.textContent(),'预览暂不可用');
  assert.equal(await page.locator('#assistant-results .assistant-thumbnail-open').first().getAttribute('aria-describedby'),
    'assistant-thumbnail-number-0 assistant-thumbnail-unavailable-0','an unavailable thumbnail keeps the correct number and open action');
  await page.screenshot({path:path.join(artifacts,'assistant-dock-results-zh.png')});
  await page.locator('#memory-assistant-link').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();assert.equal(await page.locator('#assistant-reply').textContent(),'Voice reply 1','workspace shows the successful current reply');assert.equal(await page.locator('#assistant-results > .assistant-result').count(),1,'workspace shows its real result card');assert.match(await page.locator('#assistant-receipt-status').textContent(),/已完成/,'synthetic success screenshot carries a successful receipt');assert.equal(await page.locator('#assistant-workspace-footer').isHidden(),true,'manual composer collapses while voice speaks');const successfulTurnCount=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length;await page.setViewportSize({width:1280,height:900});const successWorkspaceDesktopCapture=path.join(artifacts,'assistant-workspace-success-desktop.png');await page.screenshot({path:successWorkspaceDesktopCapture,fullPage:false});fs.chmodSync(successWorkspaceDesktopCapture,0o600);await page.setViewportSize({width:390,height:844});const successWorkspacePhoneCapture=path.join(artifacts,'assistant-workspace-success-phone-text150.png');await page.screenshot({path:successWorkspacePhoneCapture,fullPage:false});fs.chmodSync(successWorkspacePhoneCapture,0o600);assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,successfulTurnCount,'opening and rendering the voice workspace never auto-submits a turn');
  assert.equal(await stripJump.isHidden(),true,'workspace results already live inside the reply');
  const endSpeech=async()=>{const target=await calls()+1;await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));await page.waitForFunction(expected=>window.__phGetUserMediaCalls===expected,target,{timeout:8000});};
  assert.equal(await page.evaluate(()=>window.__phVoicePlayers.at(-1).playbackRate),1,'normal reply playback is the default');
  const noHeaderPlaybackReports=playbackRequests.length;await endSpeech();assert.equal(playbackRequests.length,noHeaderPlaybackReports,'speech without the opt-in header skips playback reporting');await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Voice reply 2',undefined,{timeout:8000});await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报结果…',undefined,{timeout:8000});
  assert.equal(await calls(),3,'second turn waits for actual audio completion too');
  await page.locator('#assistant-voice-pause').click();assert.equal(await page.locator('#assistant-text').isDisabled(),true,'manual text editing remains locked while voice is paused');assert.equal(await page.locator('#assistant-send').isDisabled(),true,'manual send remains locked while voice is paused');assert.equal(await page.locator('#assistant-workspace-footer').isHidden(),true,'manual composer remains collapsed while voice is paused');await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));assert.equal(await calls(),3,'late audio-ended event cannot restart a paused session');await page.locator('#assistant-voice-resume').click();await waitFor(()=>window.__phGetUserMediaCalls===4,'resume after stale audio event');await page.locator('#assistant-voice-end').click();assert.equal(await page.locator('#assistant-text').isDisabled(),false,'ending the session restores text editing');assert.equal(await page.locator('#assistant-workspace-footer').isHidden(),false,'ending restores the manual composer');
  await page.locator('#assistant-voice-start').click();await waitFor(()=>window.__phGetUserMediaCalls===5,'new session after prior TTS');await page.evaluate(()=>window.__phVoicePlayers[1].dispatchEvent(new Event('ended')));assert.equal(await calls(),5,'audio-ended event from the prior session cannot advance the new session');playbackTrackingEnabled=true;await page.evaluate(()=>{window.__phPlayFails=true;});await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Voice reply 3',undefined,{timeout:8000});await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='语音查找已暂停。请阅读提示，准备好后再继续。',undefined,{timeout:8000});await waitForNode(()=>playbackRequests.some(entry=>JSON.parse(entry.body).outcome==='failed'),'play rejection posts failed playback outcome');assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'failed playback cannot publish a timing summary');assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0,'failed playback exposes no partial durations');assert.equal(await calls(),5,'playback failure pauses and never starts another capture');assert.equal(await page.locator('#assistant-reply').textContent(),'Voice reply 3','a private speech-state update preserves the legacy reply after playback fails');assert.equal(await page.locator('#assistant-results > .assistant-result').count(),1,'playback failure retains the result card for review and selection');assert.equal(await page.locator('#assistant-workspace-footer').isHidden(),true,'paused errors leave more space for reading results');await page.locator('#assistant-voice-end').click();const manualReportsBefore=playbackRequests.length,manualSpeechCount=requests.filter(entry=>entry.path==='/assistant/v1/speech').length,manualPlayerStart=await page.evaluate(()=>window.__phVoicePlayers.length);await page.locator('#assistant-play').click();await waitForNode(()=>requests.filter(entry=>entry.path==='/assistant/v1/speech').length===manualSpeechCount+1,'manual legacy speech A request');await page.waitForFunction(index=>window.__phVoicePlayers[index]?.__playing===true,manualPlayerStart);assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'speaking','manual playback uses the same truthful presence');assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');const manualSpeechA=requests.filter(entry=>entry.path==='/assistant/v1/speech').at(-1);await page.locator('#assistant-speech-stop').click();assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'idle','manual stop restores waiting status');await waitForNode(()=>playbackRequests.length===manualReportsBefore+1,'manual player A stop reports cancellation');assert.equal(JSON.parse(playbackRequests.at(-1).body).outcome,'cancelled');const reportsAfterManualStop=playbackRequests.length,manualPlayerBIndex=await page.evaluate(()=>window.__phVoicePlayers.length);await page.locator('#assistant-play').click();await waitForNode(()=>requests.filter(entry=>entry.path==='/assistant/v1/speech').length===manualSpeechCount+2,'manual legacy speech B request');await page.waitForFunction(index=>window.__phVoicePlayers[index]?.__playing===true,manualPlayerBIndex);const manualSpeechB=requests.filter(entry=>entry.path==='/assistant/v1/speech').at(-1);assert.notEqual(manualSpeechA.headers['x-photohouse-request-id'],manualSpeechB.headers['x-photohouse-request-id'],'each manual attempt owns a fresh synthesis receipt');await page.evaluate(index=>{window.__phVoicePlayers[index].dispatchEvent(new Event('ended'));window.__phVoicePlayers[index].dispatchEvent(new Event('error'));},manualPlayerStart);await page.waitForTimeout(80);assert.equal(playbackRequests.length,reportsAfterManualStop,'late ended and error from stopped player A cannot report for active player B');await page.evaluate(index=>window.__phVoicePlayers[index].dispatchEvent(new Event('ended')),manualPlayerBIndex);await waitForNode(()=>playbackRequests.length===reportsAfterManualStop+1,'manual player B reports after ended');assert.equal(playbackRequests.at(-1).path,'/assistant/v1/receipts/'+manualSpeechB.headers['x-photohouse-request-id']+'/playback');assert.equal(JSON.parse(playbackRequests.at(-1).body).outcome,'completed');assert.equal(await page.locator('#assistant-receipt-status').textContent(),'服务器已完成此请求。','playback completion leaves synthesis receipt status unchanged');await page.locator('#assistant-workspace-close').click();
  assert((await page.locator('#assistant-results > *').count())>0,'workspace reuses real assistant result cards');
  // Opening moves the panel into a modal, shortening the gallery. Snapshot
  // the actual click position before that move can clamp the gallery scroll.
  await page.locator('#memory-assistant-link').evaluate(link=>link.addEventListener('click',()=>{window.__phOpenScroll=scrollY;},{once:true,capture:true}));
  await page.locator('#memory-assistant-link').click();
  await page.locator('#assistant-workspace-dialog[open]').waitFor();
  const workspaceOpenScroll=await page.evaluate(()=>window.__phOpenScroll);
  assert.equal(await page.locator('#assistant-workspace-title').textContent(),'小贾 · 拾光助手','navigation opens the named Jude workspace');assert((await page.locator('#assistant-workspace-library').textContent()).trim().length>0,'workspace shows the current library context');
  await page.locator('#assistant-text').fill('Draft kept when I return');await page.locator('#assistant-workspace-close').click();
  assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return','closing preserves the existing draft');assert.equal(await page.evaluate(()=>document.activeElement.id),'memory-assistant-link','closing returns keyboard focus to the navigation trigger');await waitFor(expected=>scrollY===expected,'restores the exact pre-dialog scroll',workspaceOpenScroll);assert.equal(await page.locator('#assistant-panel').evaluate(node=>node.parentElement.id),'library','closing restores the inline panel location');
  await page.locator('#memory-assistant').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();assert.equal(await page.evaluate(()=>{const content=document.querySelector('#assistant-workspace-content'),footer=document.querySelector('#assistant-workspace-footer'),form=document.querySelector('#assistant-form');return content.contains(document.querySelector('#assistant-turn-trail'))&&content.contains(document.querySelector('#assistant-results'))&&footer.contains(form)&&(content.compareDocumentPosition(footer)&Node.DOCUMENT_POSITION_FOLLOWING)!==0;}),true,'the thread/results scroll in the middle while the existing composer follows in the footer');const footerLayout=await page.evaluate(()=>{const footer=document.querySelector('#assistant-workspace-footer').getBoundingClientRect(),form=document.querySelector('#assistant-form').getBoundingClientRect(),text=document.querySelector('#assistant-text').getBoundingClientRect();return {footer:{left:footer.left,right:footer.right,top:footer.top,bottom:footer.bottom},form:{left:form.left,right:form.right},text:{top:text.top,bottom:text.bottom},width:innerWidth,height:innerHeight};});assert(footerLayout.form.right-footerLayout.form.left>=320&&footerLayout.text.bottom<=footerLayout.height,'idle composer spans the phone footer and remains in the viewport');
  await page.locator('.assistant-story-pick').first().check();await page.locator('#assistant-shape-story').click();await page.locator('#story-workspace[open]').waitFor();assert.equal(await page.locator('#assistant-workspace-dialog').evaluate(node=>node.open),false,'the existing story handoff opens above a closed assistant workspace');assert.equal(await page.locator('#assistant-turn-trail-list > li').count(),3,'story handoff preserves the assistant thread');await page.locator('#story-workspace-close').click();await page.locator('#memory-assistant').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();assert.equal(await page.locator('#assistant-turn-trail-list > li').count(),3,'returning to the assistant restores its conversation');assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return','returning to the assistant restores its draft');
  await page.setViewportSize({width:1280,height:900});await page.locator('#assistant-workspace-content').evaluate(node=>{node.scrollTop=0;});const workspaceDesktopCapture=path.join(artifacts,'assistant-workspace-desktop.png');await page.screenshot({path:workspaceDesktopCapture,fullPage:false});fs.chmodSync(workspaceDesktopCapture,0o600);await page.setViewportSize({width:390,height:844});
  const workspaceTopCapture=path.join(artifacts,'assistant-workspace-phone-top-text150.png');await page.screenshot({path:workspaceTopCapture,fullPage:false});fs.chmodSync(workspaceTopCapture,0o600);
  assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results > .assistant-result').count(),1,'a receipt-based voice result stays inside its own reply');
  await page.locator('#assistant-results > .assistant-result').evaluateAll(items=>items.forEach(item=>{item.style.minHeight='520px';}));
  await page.locator('#assistant-voice-start').click();await waitFor(()=>window.__phGetUserMediaCalls===6,'workspace voice session starts');assert.equal(await page.locator('#assistant-workspace-footer').isHidden(),true,'starting voice hides the manual composer but keeps the draft');assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return','voice start preserves the unsent draft');
  await page.locator('#assistant-workspace-content').evaluate(node=>{node.scrollTop=node.scrollHeight;});
  const workspaceControls=await page.evaluate(()=>({scroll:{top:document.querySelector('#assistant-workspace-content').scrollTop,height:document.querySelector('#assistant-workspace-content').scrollHeight},controls:[...document.querySelectorAll('#assistant-voice-pause,#assistant-voice-end')].map(node=>{const rect=node.getBoundingClientRect();return {visible:!node.hidden&&rect.top>=0&&rect.bottom<=innerHeight,top:rect.top,bottom:rect.bottom};})}));
  assert(workspaceControls.scroll.height>workspaceControls.scroll.top,'the conversation and result cards have a scrollable workspace');assert(workspaceControls.controls.every(item=>item.visible),'Pause and End remain in the viewport while scrolling results');
  const workspaceCapture=path.join(artifacts,'assistant-workspace-phone-text150.png');await page.screenshot({path:workspaceCapture,fullPage:false});fs.chmodSync(workspaceCapture,0o600);
  const turnsBeforeEscape=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length;await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('#assistant-workspace-dialog').open);assert.equal(await page.locator('#assistant-voice-start').isVisible(),true,'Escape closes the workspace and ends continuous voice');assert.equal(await calls(),6,'Escape stops capture and does not relisten');assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return','closing during voice preserves the composer draft');assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBeforeEscape,'closing during voice never auto-submits the draft');
  await page.locator('#assistant-voice-start').click();await waitFor(()=>window.__phGetUserMediaCalls===7,'fresh start after playback failure');await feed(.9,160);await feed(0,128000);await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='这段语音太短，语音查找已暂停。',undefined,{timeout:8000});assert.equal(await calls(),7,'a short click never becomes a submitted utterance');await page.locator('#assistant-voice-end').click();
  await page.locator('#assistant-voice-start').click();await waitFor(()=>window.__phGetUserMediaCalls===8,'start after no-speech pause');await feed(0,128000);await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='没有检测到语音，语音查找已暂停。',undefined,{timeout:8000});assert.equal(await calls(),8,'eight seconds of silence pauses without ASR');await page.locator('#assistant-voice-end').click();
  const asrCases=[['speech_no_input','没有识别到内容，语音查找已暂停；已输入的文字未更改。准备好后可以重新录音。'],['speech_busy','语音识别正忙，语音查找已暂停；已输入的文字未更改。请稍后重新录音。'],['speech_timeout','语音识别超时，语音查找已暂停；已输入的文字未更改。准备好后可以重新录音。'],['speech_invalid_response','语音识别返回了无法读取的结果，语音查找已暂停；已输入的文字未更改。请重新录音。'],['speech_unavailable','语音识别暂时不可用，语音查找已暂停；已输入的文字未更改。请稍后重试。']];for(const [index,[code,message]] of asrCases.entries()){const before=await calls(),turnsBefore=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length;asrErrorCode=code;await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,`start for ${code}`,before+1);await makeUtterance();await page.waitForFunction(expected=>document.querySelector('#assistant-voice-session-status').textContent===expected,message,{timeout:8000});if(index===0){const phoneStatusLayout=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,text:getComputedStyle(document.querySelector('#assistant-voice-session-status')).fontSize}));assert(phoneStatusLayout.scrollWidth<=phoneStatusLayout.width,'localized ASR pause fits a phone viewport at enlarged text');const phoneStatusCapture=path.join(artifacts,'assistant-asr-no-input-phone-text150.png');await page.screenshot({path:phoneStatusCapture,fullPage:false});fs.chmodSync(phoneStatusCapture,0o600);await page.setViewportSize({width:1280,height:900});const desktopStatusCapture=path.join(artifacts,'assistant-asr-no-input-desktop.png');await page.screenshot({path:desktopStatusCapture,fullPage:false});fs.chmodSync(desktopStatusCapture,0o600);await page.setViewportSize({width:390,height:844});}assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBefore,`${code} does not auto-submit an empty transcript`);await page.locator('#assistant-voice-end').click();}
  // The gallery can be collapsed or covered by another dialog. Neither may
  // leave a hot microphone behind or accept late permission as a fresh start.
  const collapseBase={requests:transcriptionRequests.length,mics:await calls()};
  const summary=page.locator('#assistant-panel > summary');
  for(const mode of ['active','permission','covered']){
    const tracksBefore=await page.evaluate(()=>window.__phTracksStopped);
    const count=await calls();
    if(mode==='permission')await page.evaluate(()=>{window.__phHoldMicrophone=true;});
    await page.locator('#assistant-voice-start').focus();
    await page.keyboard.press('Enter');
    await waitFor(expected=>window.__phGetUserMediaCalls===expected,'one opted-in capture',count+1);
    if(mode==='permission')await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='opening','waiting for permission');
    else await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','active microphone');
    if(mode==='covered')await page.locator('#viewer').evaluate(dialog=>dialog.showModal());
    else await summary.click();
    await waitFor(()=>!document.querySelector('#assistant-form').hasAttribute('data-voice-dock'),'losing access to controls ends the session');
    if(mode==='permission')await page.evaluate(()=>{window.__phHoldMicrophone=false;window.__phResolveMicrophone();});
    await waitFor(before=>window.__phTracksStopped>before,'lost or delayed microphone stream released',tracksBefore);
    if(mode==='covered')await page.locator('#viewer').evaluate(dialog=>dialog.close());
    else await summary.click();
    await page.locator('#assistant-voice-start').waitFor({state:'visible'});
    assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return');
    assert.equal(await page.locator('#assistant-voice-draft').isVisible(),false);
    assert.equal(await page.locator('#assistant-text').isEnabled(),true);
    assert.equal(await page.locator('#assistant-mic').getAttribute('aria-pressed'),'false');
    assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--jude-dock-space')),'');
    assert.equal(await calls(),count+1,'reopening never starts a new capture');
  }
  assert.equal(transcriptionRequests.length,collapseBase.requests,'no abandoned recording is submitted');
  assert.equal(await calls(),collapseBase.mics+3);
  console.log('PASS dock controls at 390 and landscape, click-position restoration, panel collapse, covering dialog, and delayed microphone permission');
  const lostBase={mic:await calls(),asr:transcriptionRequests.length};
  await page.locator('#assistant-voice-start').click();
  const micPhase=phase=>waitFor(target=>document.querySelector('#assistant-voice-session').dataset.phase===target,
    'microphone loss should reach '+phase,phase);
  await micPhase('listening');
  await feed(.3,6400);
  await page.evaluate(()=>{
    const track=window.__phVoiceTracks.at(-1);
    track.readyState='ended';
    track.dispatchEvent(new Event('ended'));
    window.__phFeed(0,19200);
  });
  await micPhase('paused');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/麦克风已断开.*丢弃.*继续/);
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  assert.equal(await page.locator('#assistant-voice-resume').isEnabled(),true);
  assert.equal(await page.evaluate(()=>window.__phAudioProcessors.at(-1).onaudioprocess),null);
  const lostCapture=path.join(artifacts,'assistant-voice-disconnected.png');
  await page.screenshot({path:lostCapture});fs.chmodSync(lostCapture,0o600);
  await page.locator('#assistant-voice-resume').click();
  await micPhase('listening');
  await page.evaluate(()=>window.__phVoiceTracks.at(-2).dispatchEvent(new Event('ended')));
  await feed(.3,6400);
  // Device state can change just before the final buffer and before the event.
  await page.evaluate(()=>{window.__phVoiceTracks.at(-1).readyState='ended';window.__phFeed(0,19200);});
  await micPhase('paused');
  await page.evaluate(()=>{window.__phNextMicEnded=true;});
  await page.locator('#assistant-voice-resume').click();
  await waitFor(expected=>window.__phGetUserMediaCalls===expected,'ended stream returned',lostBase.mic+3);
  await micPhase('paused');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/麦克风已断开/);
  // The Done control can win the race against the device event too.
  await page.locator('#assistant-voice-resume').click();
  await micPhase('listening');
  await feed(.3,6400);
  await page.evaluate(()=>{window.__phVoiceTracks.at(-1).readyState='ended';document.querySelector('#assistant-stop').click();});
  await micPhase('paused');
  assert.equal(await page.locator('#assistant-voice-resume').isEnabled(),true,'Done releases the interrupted microphone');
  await page.locator('#assistant-voice-end').click();
  assert.equal(await calls(),lostBase.mic+4,'no automatic microphone retry');
  assert.equal(transcriptionRequests.length,lostBase.asr,'device loss discards the incomplete utterance');
  assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return');
  console.log('PASS microphone loss, delayed device event and ended permission stream pause without a transcript or retry');

  const mutedBase=await calls();
  await page.evaluate(()=>{window.__phNextMicMuted=true;});
  await page.locator('#assistant-voice-start').click();
  await waitFor(()=>window.__phVoiceTracks.at(-1)?.muted,'initially muted track received');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'opening');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  // Frames cannot count toward speech or silence before the device is live.
  await page.evaluate(()=>{window.__phFeed(.4,6400);window.__phVoiceTracks.at(-1).setMuted(false);});
  await micPhase('listening');
  await feed(0,19200);
  await micPhase('listening');
  await feed(.3,6400);
  await page.evaluate(()=>window.__phVoiceTracks.at(-1).setMuted(true));
  await micPhase('paused');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/麦克风.*中断.*继续/);
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  await page.evaluate(()=>window.__phVoiceTracks.at(-1).setMuted(false));
  assert.equal(await calls(),mutedBase+1,'unmute cannot restart a call');
  await page.locator('#assistant-voice-resume').click();
  await micPhase('listening');
  await page.evaluate(()=>window.__phVoiceTracks.at(-2).setMuted(true));
  await feed(.3,6400);
  await page.evaluate(()=>{window.__phVoiceTracks.at(-1).muted=true;window.__phFeed(0,19200);});
  await micPhase('paused');
  assert.equal(await page.locator('#assistant-voice-resume').isEnabled(),true);
  await page.evaluate(()=>{window.__phNextMicMuted=true;});
  await page.locator('#assistant-voice-resume').click();
  await waitFor(count=>window.__phVoiceTracks.length===count,'second muted track',mutedBase+3);
  await micPhase('opening');
  await page.locator('#assistant-voice-end').click();
  await page.evaluate(()=>window.__phVoiceTracks.at(-1).setMuted(false));
  await micPhase('idle');
  assert.equal(await calls(),mutedBase+3);
  assert.equal(transcriptionRequests.length,lostBase.asr);
  assert.equal(await page.locator('#assistant-text').inputValue(),'Draft kept when I return');
  console.log('PASS initial device silence, mid-utterance mute, stale recovery, delayed event and End during startup');
  const turnsBeforeReceipt=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,voiceReceiptMic=await calls(),voiceReceiptGate=gate();nextAsrGate=voiceReceiptGate;nextAsrText='abandoned voice transcript';
  await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'start voice receipt recovery case',voiceReceiptMic+1);await makeUtterance();await voiceReceiptGate.arrived;
  const abandonedId=transcriptionRequests.at(-1).id;receiptReplies.set(abandonedId,{version:1,request_id:abandonedId,operation:'transcribe',status:'succeeded',recognized_text:'abandoned voice transcript'});
  await page.locator('#assistant-receipt-check').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='idle'&&document.querySelector('#assistant-transcript-review').hidden===false,'successful transcript recovery safely ends the owned voice loop and exposes review');
  assert.equal(await page.locator('#assistant-transcript').inputValue(),'abandoned voice transcript','receipt recovery uses the same protected request’s recognized text');assert.match(await page.locator('#assistant-transcript-language').textContent(),/无法判断|Unknown/,'receipt recovery does not invent a language the journal does not store');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBeforeReceipt,'checking a receipt never submits its recovered transcript automatically');
  await page.locator('#assistant-use-transcript').click();const recoveredSearchText='Draft kept when I return\nabandoned voice transcript';assert.equal(await page.locator('#assistant-text').inputValue(),recoveredSearchText,'the user explicitly moves recovered text into the composer without losing the existing draft');
  await page.locator('#assistant-send').click();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Voice reply 4');
  const recoveredSearch=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').at(-1);assert.equal(JSON.parse(recoveredSearch.body).text,recoveredSearchText);assert.equal(recoveredSearch.headers['x-photohouse-parent-request-id'],abandonedId,'explicit recovery search keeps its exact ASR receipt parent');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBeforeReceipt+1,'one explicit Send creates exactly one protected search');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭','receipt recovery keeps the microphone off');
  const receiptStatusLayout=await page.evaluate(()=>({width:innerWidth,pageWidth:document.documentElement.scrollWidth}));assert.equal(receiptStatusLayout.width,390);assert(receiptStatusLayout.pageWidth<=390,'receipt recovery status fits the phone with the test’s 150% text');
  const receiptPhoneCapture=path.join(artifacts,'assistant-asr-receipt-recovered-phone-text150.png');await page.screenshot({path:receiptPhoneCapture,fullPage:false});fs.chmodSync(receiptPhoneCapture,0o600);
  await page.setViewportSize({width:1280,height:900});await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();const receiptDesktopCapture=path.join(artifacts,'assistant-asr-receipt-recovered-desktop.png');await page.screenshot({path:receiptDesktopCapture,fullPage:false});fs.chmodSync(receiptDesktopCapture,0o600);await page.setViewportSize({width:390,height:844});
  await page.locator('#memory-assistant-link').click();
  await page.locator('#assistant-workspace-dialog[open]').waitFor();
  assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('.assistant-results--strip .assistant-thumbnail-open').count(),1,'typed fallback results stay with their reply');
  await page.locator('#assistant-workspace-close').click();
  assert.equal(await calls(),voiceReceiptMic+1,'terminal receipt does not capture again automatically');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBeforeReceipt+1,'receipt check does not duplicate the one user-requested turn');
  const currentVoiceGate=gate();nextAsrGate=currentVoiceGate;nextAsrText='找最近的照片';
  await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'explicit start begins a fresh voice capture after reviewed recovery',voiceReceiptMic+2);await makeUtterance();await currentVoiceGate.arrived;
  const currentVoiceId=transcriptionRequests.at(-1).id;
  voiceReceiptGate.release();await voiceReceiptGate.finished;
  assert.equal(await page.locator('#assistant-receipt-id').inputValue(),currentVoiceId,'late response cannot replace the current receipt identity');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'transcribing','late response cannot move a newer voice attempt out of transcription');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turnsBeforeReceipt+1,'late old transcript is not submitted');
  currentVoiceGate.release();await currentVoiceGate.finished;
  await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Voice reply 5');
  const recoveredTurn=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').at(-1);
  assert.equal(recoveredTurn.headers['x-photohouse-parent-request-id'],currentVoiceId,'the newer voice turn remains linked to its own ASR receipt, not the abandoned one');
  await page.locator('#assistant-voice-end').click();receiptReplies.delete(abandonedId);
  console.log('PASS terminal transcription receipt ends the owned loop for explicit transcript review/send and fences late ASR from a newer receipt/turn');

  await page.locator('#assistant-text').fill('Unsent draft before voice request');const heldTurn=gate();turnMode={gate:heldTurn};const heldTurnMic=await calls();await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'start before held turn',heldTurnMic+1);await makeUtterance();await heldTurn.arrived;assert.equal(await page.locator('#assistant-voice-title').textContent(),'正在寻找你的回忆');assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');await page.locator('#assistant-voice-pause').click();assert.equal(await page.locator('#assistant-text').isDisabled(),true,'text editing stays locked after an uncertain turn is paused');assert.equal(await page.locator('#assistant-send').isDisabled(),true,'manual submission stays locked after an uncertain turn is paused');heldTurn.release();await heldTurn.finished;await page.locator('#assistant-pending-turn').waitFor({state:'visible'});await page.waitForTimeout(80);assert.equal(await calls(),heldTurnMic+1,'late held turn cannot restart listening after pause');assert.notEqual(await page.locator('#assistant-reply').textContent(),'Voice reply 6','late turn response is not disclosed after pause');assert.equal(await page.locator('#assistant-turn-trail-list > li:not(.assistant-turn-trail-entry--pending)').count(),5,'pause preserves all completed exchanges including receipt recovery');assert.equal(await page.locator('.assistant-turn-trail-entry--pending').count(),1,'the recognized question remains a distinct unconfirmed bubble');assert.match(await page.locator('.assistant-turn-trail-pending').textContent(),/尚不确定|尚未确认|查询/,'an uncertain turn is labeled unconfirmed instead of inviting resubmission');assert.equal(await page.locator('#assistant-text').inputValue(),'Unsent draft before voice request','pausing a pending voice request preserves a distinct unsent typed draft');assert.notEqual(await page.evaluate(()=>sessionStorage.getItem('photohouse.assistant.turn-recovery.v1')),null,'pause preserves the existing uncertain-turn recovery pointer');await page.locator('#assistant-voice-end').click();assert.equal(await page.locator('#assistant-text').isDisabled(),false,'ending restores the manual composer');
  await page.locator('#memory-assistant').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();await page.locator('#assistant-text').fill('Second account private draft');await page.locator('#assistant-workspace-lock').click();await page.locator('#auth').waitFor({state:'visible'});assert.equal(await page.locator('#assistant-workspace-dialog').evaluate(node=>node.open),false,'privacy lock closes the assistant overlay');
  await page.locator('#phone').fill('+12025550101');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'account scope change does not retain prior timing');assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0);await page.locator('#memory-assistant-link').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();assert.equal(await page.locator('#assistant-turn-trail-list > li').count(),0,'another account receives no previous voice thread');assert.equal(await page.locator('#assistant-reply').textContent(),'','another account sees no previous result');assert.equal(await page.locator('#assistant-text').inputValue(),'','another account sees no previous workspace draft');await page.locator('#assistant-workspace-close').click();
  const turns=requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns');assert.equal(turns.length,6,'sent turns remain visible in synthetic request evidence, including receipt-reviewed search');assert.equal(JSON.parse(turns[0].body).text,'找最近的照片');assert.equal(JSON.parse(turns[1].body).text,'找最近的照片');assert.equal(JSON.parse(turns[2].body).text,'找最近的照片');assert.equal(JSON.parse(turns[3].body).text,recoveredSearchText);assert.equal(JSON.parse(turns[4].body).text,'找最近的照片');assert.equal(JSON.parse(turns[5].body).text,'找最近的照片');
  // Exercise private reply speech on the same explicit foreground voice flow.
  // The thread is real fixture state; only turns and TTS bytes are synthetic.
  await page.locator('#memory-assistant').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();await page.locator('#assistant-panel').evaluate(node=>{node.open=true;});
  const privateManagement=page.locator('#assistant-private-management'),privateManagementToggle=page.locator('#assistant-private-management-toggle');
  assert.equal(await page.locator('#assistant-private-select').inputValue(),'','private voice starts with no selected conversation');
  await page.waitForFunction(()=>document.querySelector('#assistant-private-welcome')?.hidden===false);
  const noActionBefore={mic:await calls(),turns:requests.filter(item=>item.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(item.path)).length,speech:privateSpeechRequests.length};
  await privateManagementToggle.click();assert.equal(await privateManagement.evaluate(el=>el.open),true);await waitFor(()=>document.getElementById('assistant-private-management-toggle').textContent==='返回对话','management label follows details expansion');
  const preferences=privateManagement.locator('.assistant-private-preferences');
  await preferences.locator('summary').click();
  const pace=preferences.getByLabel('语音回复速度',{exact:true});
  assert.equal(await pace.inputValue(),'normal','a second account starts with its own default');
  const savedPace=page.waitForResponse(response=>response.request().method()==='PUT'&&
    new URL(response.url()).pathname==='/assistant/workspace/v1/preferences');
  await pace.selectOption('slow');
  const paceResponse=await savedPace;
  assert.equal(paceResponse.status(),200);
  assert.equal((await paceResponse.json()).voice_pace,'slow');
  await waitFor(()=>document.getElementById('assistant-private-voice-pace').value==='slow'&&
    !document.getElementById('assistant-private-voice-pace').disabled,'the confirmed slower speed is visible');
  await preferences.screenshot({path:path.join(artifacts,'assistant-reply-speed-phone-zh.png')});
  await privateManagementToggle.click();assert.equal(await privateManagement.evaluate(el=>el.open),false);await waitFor(()=>document.getElementById('assistant-private-management-toggle').textContent==='管理对话','return label follows details collapse');
  assert.deepEqual({mic:await calls(),turns:requests.filter(item=>item.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(item.path)).length,speech:privateSpeechRequests.length},noActionBefore,'management and return controls never capture, send, or start speech');
  const privateThreadCreateCount=requests.filter(entry=>entry.method==='POST'&&entry.path==='/assistant/workspace/v1/threads').length;
  const privateTurnCountBeforeFreshVoice=requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).length;
  playbackTrackingEnabled=true;const privateVoiceBase=await calls();await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'private voice starts explicitly',privateVoiceBase+1);await makeUtterance();
  await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private results reply');
  const voiceExchange=page.locator('#assistant-turn-trail-list > li').last();
  assert.equal(await voiceExchange.locator('.assistant-turn-trail-text').last().textContent(),'Private results reply');
  assert.equal(await voiceExchange.locator('#assistant-results > .assistant-result').count(),1,'the voice reply owns the live result card in the conversation');
  assert.equal(await voiceExchange.locator('#assistant-result-block').evaluate(block=>block.firstElementChild.id),'assistant-results','the matched photo comes before its selection controls');
  assert.equal(await page.locator('#assistant-result-home #assistant-results').count(),0,'the result set is moved without duplication');
  assert.equal(requests.filter(entry=>entry.method==='POST'&&entry.path==='/assistant/workspace/v1/threads').length,privateThreadCreateCount+1,'the first private voice request creates exactly one conversation');
  const freshPrivateTurn=requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).at(-1);
  assert.equal(requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).length,privateTurnCountBeforeFreshVoice+1,'foreground ASR produces one protected private search without an active thread');
  assert.equal(freshPrivateTurn.headers['x-photohouse-parent-request-id'],transcriptionRequests.at(-1).id,'the private search carries the same-account ASR receipt as its parent');
  await waitForNode(()=>privateSpeechRequests.length===1,'private reply speech request');
  await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报私密回复…');
  assert.deepEqual(await page.evaluate(()=>{const player=window.__phVoicePlayers.at(-1);return [player.playbackRate,player.preservesPitch];}),
    [0.85,true],'saved pace applies to the reply player with pitch preservation');
  assert.doesNotMatch(await page.locator('#assistant-private-current-summary').textContent(),/0 条交流|0 exchanges/,'a completed fresh turn never presents the stale zero-exchange thread summary');
  assert.equal(await calls(),privateVoiceBase+1,'private reply does not capture again before the audio ended event');
  await page.setViewportSize({width:1280,height:900});await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();
  assert.equal(await privateManagement.evaluate(el=>el.open),false,'private management remains compact during playback');
  // Isolated layout probe: current-card narration text, without sending another request.
  const originalSpeakingReply=await page.locator('#assistant-reply').textContent();
  const narrationLayoutText="找到 3 项。当前列表前3项：第1项是照片，日期记录为 2026年1月2日。第2项是视频，日期未记录。第3项是照片，日期记录为 2025年12月1日。可以说“打开第1项”查看。";
  await page.locator('#assistant-reply').evaluate((node,text)=>{node.textContent=text;},narrationLayoutText);
  const privateSpeakingDesktopCapture=path.join(artifacts,'assistant-private-reply-speaking-desktop-1280.png');await page.screenshot({path:privateSpeakingDesktopCapture,fullPage:false});fs.chmodSync(privateSpeakingDesktopCapture,0o600);
  await page.setViewportSize({width:390,height:844});await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();
  await page.locator('#assistant-voice-session').evaluate(root=>[...root.querySelectorAll('button,p')].forEach(node=>{const base=parseFloat(node.dataset.phVoiceBaseFontSize||getComputedStyle(node).fontSize);if(!node.dataset.phVoiceBaseFontSize)node.dataset.phVoiceBaseFontSize=`${base}px`;node.style.fontSize=`${base*1.5}px`;node.style.lineHeight='1.4';}));
  assert.equal(await page.locator('#assistant-voice-title').textContent(),'轮到我了，正在回答');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.assistant-voice-orb span').first().evaluate(node=>getComputedStyle(node).animationName),'none','reduced motion removes decorative movement');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const privateSpeakingStatus=await page.locator('#assistant-voice-session-status').textContent();
  assert.equal(privateSpeakingStatus,'正在播报私密回复…','fresh private reply exposes its speaking state');
  for(const selector of ['#assistant-voice-pause','#assistant-voice-end']){const button=page.locator(selector),box=await button.boundingBox();assert.equal(await button.isVisible(),true,`${selector} is visible while the private reply speaks`);assert(box&&box.y>=0&&box.y+box.height<=844,`${selector} remains inside the 390px phone viewport`);}
  const privateSpeakingCapture=path.join(artifacts,'assistant-private-reply-speaking-phone-text150.png');await page.screenshot({path:privateSpeakingCapture,fullPage:false});fs.chmodSync(privateSpeakingCapture,0o600);
  await page.locator('#assistant-reply').evaluate((node,text)=>{node.textContent=text;},originalSpeakingReply);
  const privateSpeech=privateSpeechRequests[0],privateSpeechBody=JSON.parse(privateSpeech.body),privateTurn=requests.find(item=>item.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(item.path));
  const capabilityProbe=requests.find(item=>item.method==='GET'&&item.path.startsWith('/assistant/workspace/v1/capabilities?')&&item.headers['x-photohouse-search-version']==='2');
  const legacyCapabilityRetry=requests.find(item=>item.method==='GET'&&item.path.startsWith('/assistant/workspace/v1/capabilities?')&&!item.headers['x-photohouse-search-version']);
  assert(capabilityProbe,'legacy fixture observes the explicit v2 capability probe');assert(legacyCapabilityRetry,'exact unsupported response causes a headerless v1 capability retry');
  assert.equal(privateTurnVersions[0]?.version,1,'the legacy server fixture answers the private turn with v1');assert.equal(privateTurnVersions[0]?.searchHeader,null,'the legacy private turn is sent without a v2 search header');
  assert.deepEqual(Object.keys(privateSpeechBody).sort(),['expected_revision','library_id']);assert.equal(privateSpeech.headers['x-photohouse-parent-request-id'],privateTurn.headers['x-photohouse-request-id']);assert.notEqual(privateSpeech.headers['x-photohouse-request-id'],privateTurn.headers['x-photohouse-request-id']);
  const timing=page.locator('#assistant-voice-timing');
  assert.equal(await timing.isHidden(),true,'timing remains unavailable while confirmed playback is still running');
  assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0,'no partial stage values are exposed during playback');
  const privatePlaybackReportsBefore=playbackRequests.length;await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));await waitForNode(()=>playbackRequests.length===privatePlaybackReportsBefore+1&&JSON.parse(playbackRequests.at(-1).body).outcome==='completed','completed playback receipt is posted only after ended');assert.equal(JSON.parse(playbackRequests.at(-1).body).library_id,privateSpeechBody.library_id);assert.equal(playbackRequests.at(-1).path,`/assistant/v1/receipts/${privateSpeech.headers['x-photohouse-request-id']}/playback`,'playback report is bound to the exact synthesis request');await waitFor(expected=>window.__phGetUserMediaCalls===expected,'private reply ended starts the next capture',privateVoiceBase+2);await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','capture readiness completes the measured loop');
  assert.equal(await timing.isVisible(),true,'four timings appear only after playback completion and the next microphone is ready');
  assert.equal(await timing.evaluate(node=>node.open),false,'new timing details default to collapsed');
  const zhTimingLabels=await timing.locator('dt').allTextContents(),timingValues=await timing.locator('dd').allTextContents();
  assert.deepEqual(zhTimingLabels,['语音识别','助手请求','语音准备','语音播放']);assert.equal(timingValues.length,4);
  assert(timingValues.every(value=>/^\d+\.\d 秒$/.test(value)),'all four values are numeric client-observed durations');
  assert.doesNotMatch(timingValues.join(' '),/Voice reply|找最近|family-a|800|801/,'timing values contain no utterance, source, library, or result identifiers');
  await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  const requestCountBeforeDisclosure=requests.length;await page.locator('#assistant-voice-timing summary').click();
  assert.equal(await timing.evaluate(node=>node.open),true,'the summary explicitly expands');assert.equal(requests.length,requestCountBeforeDisclosure,'expanding timing makes no network request');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'expanded Chinese 150% timing fits the 390px viewport');
  const zhTimingFont=await timing.locator('dd').first().evaluate(node=>parseFloat(getComputedStyle(node).fontSize));assert(zhTimingFont>=18,'duration text remains readable at 150% Chinese mobile scale');
  await page.locator('#assistant-voice-session').evaluate(node=>node.scrollIntoView({block:'start'}));
  for(const selector of ['#assistant-voice-pause','#assistant-voice-end']){const button=page.locator(selector),box=await button.boundingBox();assert.equal(await button.isVisible(),true,`${selector} remains visible with timing expanded`);assert(box&&box.y>=0&&box.y+box.height<=844,`${selector} stays inside the Chinese phone viewport`);}
  const timingPhoneCapture=path.join(artifacts,'assistant-voice-timing-zh-390px-text150.png');await page.screenshot({path:timingPhoneCapture,fullPage:false});fs.chmodSync(timingPhoneCapture,0o600);
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>{document.documentElement.style.fontSize='';});
  await page.locator('#assistant-voice-pause').click();await page.waitForFunction(()=>document.querySelector('#assistant-voice-timing').hidden);
  assert.equal(await timing.evaluate(node=>node.open),false,'Pause collapses and clears the completed timings');assert.equal(await timing.locator('dd').count(),0,'Pause removes all duration values');
  const resumedPrivateVoice=await calls()+1;await page.locator('#assistant-voice-resume').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'resume after timing reset',resumedPrivateVoice);
  assert.equal(await timing.isHidden(),true,'resuming does not restore timings from the previous loop');
  privateReplyMode='clarification';await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private clarification reply');await waitForNode(()=>privateSpeechRequests.length===2,'clarification reply speech request');await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报私密回复…');
  assert.equal(await timing.isHidden(),true,'a later in-progress turn clears the prior loop timing');assert.equal(await timing.locator('dd').count(),0);
  assert.equal(await page.locator('#assistant-results > .assistant-result').count(),0,'carried context does not render previous cards for a clarification');assert.equal(await calls(),privateVoiceBase+3,'clarification waits for actual playback completion');
  assert.equal(await page.locator('#assistant-turn-trail-list #assistant-result-block').count(),0,'a clarification does not inherit the previous reply’s result set');
  const clarificationSpeech=privateSpeechRequests.at(-1);await page.locator('#assistant-voice-pause').click();await page.waitForFunction(()=>document.querySelector('#assistant-voice-timing').hidden);await waitForNode(()=>playbackRequests.some(entry=>entry.path.endsWith(`/${clarificationSpeech.headers['x-photohouse-request-id']}/playback`)),'pause reports cancellation for the current playback');assert.equal(JSON.parse(playbackRequests.at(-1).body).outcome,'cancelled');await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));assert.equal(await calls(),privateVoiceBase+3,'late ended after pause cannot restart capture');assert.equal(await timing.locator('dd').count(),0,'cancelled playback cannot publish timing');await page.locator('#assistant-voice-resume').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'resume after cancelled playback',privateVoiceBase+4);
  privateReplyMode='zero-results';await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private zero-result reply');await waitForNode(()=>privateSpeechRequests.length===3,'zero-result reply speech request');await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报私密回复…');
  assert.equal(await timing.isHidden(),true,'playback preparation never republishes an earlier loop timing');assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0);
  assert.equal(await page.locator('#assistant-results > .assistant-result').count(),0,'zero-result reply has no result cards');assert.equal(await calls(),privateVoiceBase+4,'zero-result reply waits for actual playback completion');
  await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));await waitFor(expected=>window.__phGetUserMediaCalls===expected,'zero-result ended starts the next capture',privateVoiceBase+5);await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','second complete loop capture readiness');
  assert.equal(await timing.isVisible(),true,'a second complete successful loop has timing');await page.locator('#assistant-voice-end').click();await page.waitForFunction(()=>document.querySelector('#assistant-voice-timing').hidden);assert.equal(await timing.evaluate(node=>node.open),false,'End collapses timing details');assert.equal(await timing.locator('dd').count(),0,'End clears all timing values');
  await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'fresh session after timing End',privateVoiceBase+6);
  privateReplyMode='unsupported';await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private unsupported reply');await waitForNode(()=>privateSpeechRequests.length===4,'unsupported reply speech request');await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='正在播报私密回复…');
  const afterUnsupportedPlayback=await calls();await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='已暂停。请先阅读回复，准备好后再继续。');assert.equal(await calls(),afterUnsupportedPlayback,'unsupported reply pauses after audio completion instead of relistening');
  await page.locator('#assistant-voice-end').click();await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'private voice starts again for over-limit guard',afterUnsupportedPlayback+1);
  privateReplyMode='over-limit';const speechCountBeforeLimit=privateSpeechRequests.length;await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent.startsWith('家家家'));await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='已暂停。请先阅读回复，准备好后再继续。');assert.equal(privateSpeechRequests.length,speechCountBeforeLimit,'a reply above 600 UTF-8 bytes is not synthesized');
  await page.locator('#assistant-voice-end').click();const beforeRecoveredStart=await calls();await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'private voice starts for recovered-result guard',beforeRecoveredStart+1);
  privateReplyMode='recovered';const speechCountBeforeRecovery=privateSpeechRequests.length;await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private recovered reply');await page.waitForFunction(()=>document.querySelector('#assistant-voice-session-status').textContent==='已暂停。请先阅读回复，准备好后再继续。');assert.equal(privateSpeechRequests.length,speechCountBeforeRecovery,'a recovered completion cannot synthesize or autoplay');
  await page.locator('#assistant-voice-end').click();const beforeSpeechFence=await calls();await page.locator('#assistant-voice-start').click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'private voice starts for pause fence',beforeSpeechFence+1);
  privateReplyMode='results';const delayedSpeechGate=gate();privateSpeechGate=delayedSpeechGate;const playersBeforeFence=await page.evaluate(()=>window.__phVoicePlayers.length);await makeUtterance();await delayedSpeechGate.arrived;
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'preparing','TTS download never claims playback started');
  assert.equal(await page.locator('#assistant-voice-skip').isVisible(),true,'users may skip a reply while its owned audio is preparing');
  assert.equal(await page.locator('#assistant-voice-title').textContent(),'正在准备语音');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'麦克风关闭');
  assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'delayed playback preparation never publishes timings');assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0);
  const preparingCapture=path.join(artifacts,'assistant-presence-preparing-phone.png');await page.screenshot({path:preparingCapture,fullPage:false});fs.chmodSync(preparingCapture,0o600);
  await page.locator('#assistant-voice-pause').click();delayedSpeechGate.release();await delayedSpeechGate.finished;await page.waitForTimeout(50);
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'paused','late audio cannot overwrite paused status');
  assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'late speech response after Pause cannot publish timings');assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0);
  assert.equal(await calls(),beforeSpeechFence+1,'pausing during reply download blocks late relistening');assert.equal(await page.evaluate(()=>window.__phVoicePlayers.length),playersBeforeFence+1,'the pending play object is never reused by a later voice turn');assert.equal(await page.evaluate(()=>window.__phVoicePlayers.at(-1).src===''&&!window.__phVoicePlayers.at(-1).__playing),true,'the stale reply blob is never attached or played');
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/turns').length,turns.length,'private turns never fall through to the legacy endpoint');
  await page.locator('#assistant-voice-end').click();
  await page.locator('#assistant-workspace-close').click();const heldLanguageRestore=gate();restoreSessionGate=heldLanguageRestore;await page.locator('#language').click();await page.waitForFunction(()=>document.querySelector('#assistant-panel > summary')?.textContent==='Jude · PhotoHouse Assistant');await heldLanguageRestore.arrived;await page.locator('#memory-assistant-link').click();await page.locator('#assistant-workspace-dialog[open]').waitFor();
  const englishVoiceBase=await calls(),englishSpeechBase=privateSpeechRequests.length,transcriptionBase=transcriptionRequests.length,privateTurnBase=requests.filter(item=>item.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(item.path)).length;
  const voiceStart=page.locator('#assistant-voice-start');assert.equal(await voiceStart.isVisible(),true,'the current voice controls remain visible during language restore');assert.equal(await voiceStart.isDisabled(),true,'voice start stays disabled until the current restore requalifies capabilities');assert.equal(await page.locator('#assistant-voice-title').textContent(),'Checking before voice can start','pending restore has a truthful setup label');assert.equal(await page.locator('#assistant-voice-session-status').textContent(),'Checking this page and voice access. The microphone is off.','pending restore explains that the microphone remains off');assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'Microphone off','pending restore never claims microphone access');
  await voiceStart.evaluate(node=>node.dispatchEvent(new MouseEvent('click',{bubbles:true})));await page.waitForTimeout(40);
  assert.equal(await calls(),englishVoiceBase,'a dispatched Start event cannot request a microphone during restore');assert.equal(transcriptionRequests.length,transcriptionBase,'no transcription is initiated by the blocked Start event');assert.equal(requests.filter(item=>item.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(item.path)).length,privateTurnBase,'the blocked Start event submits no turn');
  heldLanguageRestore.release();await heldLanguageRestore.finished;await waitFor(()=>!document.querySelector('#assistant-voice-start').disabled,'current restore completes before voice is re-enabled');await page.locator('#assistant-text').fill('');
  privateReplyMode='results';await voiceStart.click();await waitFor(expected=>window.__phGetUserMediaCalls===expected,'English private voice starts explicitly after current restore',englishVoiceBase+1);await makeUtterance();await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent==='Private results reply');await waitForNode(()=>privateSpeechRequests.length===englishSpeechBase+1,'English timing loop requests synthetic speech');await page.waitForFunction(()=>document.querySelector('#assistant-voice-session').dataset.phase==='speaking');assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'English timings remain hidden during playback');await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));await waitFor(expected=>window.__phGetUserMediaCalls===expected,'English timing loop awaits completed playback',englishVoiceBase+2);await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','English timing loop reaches ready capture');
  assert.deepEqual(await page.locator('#assistant-voice-timing dt').allTextContents(),['Recognition','Assistant request','Prepare speech','Playback']);const englishTimingValues=await page.locator('#assistant-voice-timing dd').allTextContents();assert.equal(englishTimingValues.length,4);assert(englishTimingValues.every(value=>/^\d+\.\d+s$/.test(value)),'English timings contain four numeric client-observed durations: '+JSON.stringify(englishTimingValues));assert.doesNotMatch(englishTimingValues.join(' '),/Private results|family-a|800|801/,'English timing values contain no source, library, or result identifiers');assert.equal(await page.locator('#assistant-voice-timing').evaluate(node=>node.open),false,'English summary also defaults collapsed');
  await page.setViewportSize({width:1280,height:900});const englishRequestCount=requests.length;await page.locator('#assistant-voice-timing summary').click();assert.equal(requests.length,englishRequestCount,'expanding English timing makes no network request');for(const selector of ['#assistant-voice-pause','#assistant-voice-end'])assert.equal(await page.locator(selector).isVisible(),true,`${selector} remains visible with English timing expanded on desktop`);const timingDesktopCapture=path.join(artifacts,'assistant-voice-timing-en-desktop.png');await page.screenshot({path:timingDesktopCapture,fullPage:false});fs.chmodSync(timingDesktopCapture,0o600);await page.locator('#assistant-voice-end').click();await page.waitForFunction(()=>document.querySelector('#assistant-voice-timing').hidden);assert.equal(await page.locator('#assistant-voice-timing-values dd').count(),0,'English End clears every timing value');
  const interruptedBase={mic:await calls(),asr:transcriptionRequests.length};
  await voiceStart.click();
  await micPhase('listening');
  await feed(.3,6400);
  await page.evaluate(()=>{window.__phVoiceTracks.at(-1).muted=true;document.querySelector('#assistant-stop').click();});
  await micPhase('paused');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'Microphone off');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/Microphone.*interrupted.*Resume/);
  assert.equal(await page.locator('#assistant-voice-resume').isEnabled(),true);
  const interruptedCapture=path.join(artifacts,'assistant-voice-interrupted-en.png');
  await page.screenshot({path:interruptedCapture});fs.chmodSync(interruptedCapture,0o600);
  await page.locator('#assistant-voice-end').click();
  assert.equal(await calls(),interruptedBase.mic+1);
  assert.equal(transcriptionRequests.length,interruptedBase.asr,'Done while muted discards this recording');
  // Exact spoken controls are local session actions after protected ASR. They
  // must not become turns, TTS or the parent transcript of a future request.
  let controlText='暂停。',controlGate=null;
  await context.route('**/assistant/v1/transcribe',async route=>{
    const text=controlText,held=controlGate;controlGate=null;
    const id=route.request().headers()['x-photohouse-request-id'];
    if(held){held.arrive();await held.released;}
    try{await route.fulfill({status:200,contentType:'application/json',headers:{'cache-control':'no-store',...tracking(id)},body:JSON.stringify({version:1,text,language:'mixed'})});}
    catch(error){if(!/closed|handled|cancel|abort|Invalid InterceptionId/i.test(error.message))throw error;}
    finally{if(held){held.finish();gates.delete(held);}}
  });
  const turnCount=()=>requests.filter(entry=>entry.method==='POST'&&(entry.path==='/assistant/v1/turns'||/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path))).length;
  const beforeControls={mic:await calls(),turns:turnCount(),speech:privateSpeechRequests.length};
  await page.locator('#assistant-text').fill('Keep this unsent draft');
  await page.locator('#assistant-voice-start').click();await makeUtterance();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='paused','Chinese spoken pause');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'Microphone off');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/Paused by voice/);
  assert.equal(await calls(),beforeControls.mic+1,'spoken pause does not recapture');
  assert.equal(turnCount(),beforeControls.turns,'spoken pause submits no turn');
  assert.equal(privateSpeechRequests.length,beforeControls.speech,'spoken pause produces no reply audio');
  assert.equal(await page.locator('#assistant-text').inputValue(),'Keep this unsent draft');
  assert.equal(await page.locator('#assistant-voice-timing').isHidden(),true,'local pause clears timing');

  // A delayed recognized End cannot affect the explicitly resumed generation.
  const staleControl=gate();controlText='结束语音';controlGate=staleControl;
  await page.locator('#assistant-voice-resume').click();await makeUtterance();await staleControl.arrived;
  await page.locator('#assistant-voice-pause').click();await page.locator('#assistant-voice-resume').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','explicit resume owns a new capture');
  staleControl.release();await staleControl.finished;await page.waitForTimeout(80);
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'listening','stale spoken End cannot stop resumed session');
  controlText='STOP LISTENING!';await makeUtterance();
  await waitFor(()=>document.querySelector('#assistant-voice-start').hidden===false,'English spoken End returns to explicit Start');
  assert.equal(await page.locator('#assistant-voice-mic-state').textContent(),'Microphone off');
  assert.equal(turnCount(),beforeControls.turns);assert.equal(privateSpeechRequests.length,beforeControls.speech);
  assert.equal(await page.locator('#assistant-text').inputValue(),'Keep this unsent draft','local End preserves an unrelated draft');
  assert.equal(await calls(),beforeControls.mic+3,'neither stale nor current control reopens capture');

  // Negation remains a normal assistant request; controls have no substring rule.
  controlText='不要暂停，找最近的照片';privateReplyMode='results';
  await page.locator('#assistant-voice-start').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','new session waits for utterance');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/Say.*pause/);
  await page.setViewportSize({width:390,height:844});
  await page.locator('#assistant-voice-session').scrollIntoViewIfNeeded();
  const spokenControlsCapture=path.join(artifacts,'assistant-spoken-controls-en-phone-text150.png');await page.screenshot({path:spokenControlsCapture,fullPage:false});fs.chmodSync(spokenControlsCapture,0o600);
  await makeUtterance();await waitForNode(()=>turnCount()===beforeControls.turns+1,'negated pause is an ordinary turn');
  await waitForNode(()=>privateSpeechRequests.length===beforeControls.speech+1,'ordinary request reaches reply speech');
  const ordinaryControlTurn=requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).at(-1);
  assert.equal(JSON.parse(ordinaryControlTurn.body).text,controlText);
  await page.locator('#assistant-voice-end').click();
  assert.equal(await page.locator('#assistant-text').inputValue(),'Keep this unsent draft',
    'a successful private voice request preserves an unrelated composer draft');
  assert(!ordinaryControlTurn.body.includes('Keep this unsent draft'),'unsubmitted text stays out of the voice request');
  // Outside the opted-in session, the same words remain editable dictation.
  controlText='暂停';
  await page.locator('#assistant-mic').evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));
  await waitFor(()=>document.querySelector('#assistant-stop').hidden===false&&typeof window.__phAudioProcessors.at(-1)?.onaudioprocess==='function','manual capture ready');
  await feed(.35,5120);await page.locator('#assistant-stop').click();
  await page.locator('#assistant-transcript-review').waitFor({state:'visible'});
  assert.equal(await page.locator('#assistant-transcript').inputValue(),'暂停','manual dictation never interprets session controls');
  assert.equal(turnCount(),beforeControls.turns+1,'manual control words do not auto-submit');
  assert.equal(await page.locator('#assistant-voice-start').isVisible(),true);
  await page.locator('#assistant-discard-transcript').click();
  const skip=page.locator('#assistant-voice-skip');
  const skipBase={mic:await calls(),turns:turnCount(),speech:privateSpeechRequests.length};
  assert.equal(await skip.isHidden(),true,'the idle session cannot skip or start the microphone');
  privateReplyMode='results';controlText='Find the September photos';
  await page.locator('#assistant-voice-start').click();
  await makeUtterance();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='speaking','first reply audio actually starts');
  await skip.waitFor({state:'visible'});
  assert.equal(await skip.textContent(),'Skip reply and speak');
  assert.equal(await calls(),skipBase.mic+1,'the microphone is off while the reply plays');
  assert.equal(await page.locator('#assistant-stop').isHidden(),true,'automatic capture completion clears the recording controls while Jude replies');
  const firstSkipTurn=requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).at(-1);
  await revealCurrentStrip('Results');
  await waitFor(()=>document.querySelector('#assistant-results .assistant-thumbnail-open img')?.naturalWidth===8,'private thumbnail is decoded');
  assert.equal(await page.locator('#assistant-results .assistant-thumbnail-unavailable').count(),0);
  await skip.scrollIntoViewIfNeeded();
  const skipBounds=await skip.boundingBox();
  assert(skipBounds&&skipBounds.x>=0&&skipBounds.x+skipBounds.width<=391,'the skip control fits the phone viewport');
  await page.screenshot({path:path.join(artifacts,'assistant-skip-reply-en-phone.png')});
  await skip.click();
  await waitFor(expected=>window.__phGetUserMediaCalls===expected,'skip opens the next capture exactly once',skipBase.mic+2);
  assert.equal(await page.evaluate(()=>window.__phVoicePlayers.at(-1).paused),true,'skip stops the exact audio before recording');
  assert.equal(await skip.isHidden(),true);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-voice-pause');
  assert.equal(turnCount(),skipBase.turns+1,'skip does not submit another turn');
  assert.equal(privateSpeechRequests.length,skipBase.speech+1,'skip does not request another synthesis');
  await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));
  assert.equal(await calls(),skipBase.mic+2,'stale ended cannot reopen a second microphone');
  const skipPreparingGate=gate();
  privateSpeechGate=skipPreparingGate;
  controlText='Same dates, just videos';
  await makeUtterance();
  await skipPreparingGate.arrived;
  await waitForNode(()=>turnCount()===skipBase.turns+2,'the new utterance submits a follow-up');
  const secondSkipTurn=requests.filter(entry=>entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[^/]+\/turns$/.test(entry.path)).at(-1);
  assert.equal(secondSkipTurn.path,firstSkipTurn.path,'follow-up stays in the same protected conversation');
  assert.equal(JSON.parse(secondSkipTurn.body).text,controlText);
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'preparing');
  await skip.waitFor({state:'visible'});
  await skip.click();
  await waitFor(expected=>window.__phGetUserMediaCalls===expected,'skip while preparing begins the next capture',skipBase.mic+3);
  skipPreparingGate.release();
  await skipPreparingGate.finished;
  assert.equal(await page.evaluate(()=>window.__phVoicePlayers.at(-1).paused),true,'the delayed audio never starts');
  assert.equal(await calls(),skipBase.mic+3,'the delayed audio cannot start a duplicate capture');
  await page.locator('#assistant-voice-end').click();
  console.log('PASS skip cancels owned reply playback or preparation, relistens once and keeps the next turn in the same conversation');
  privateReplyMode='paged-results';
  await page.locator('#assistant-text').fill('Find the paged photo fixture');
  await page.locator('#assistant-send').click();
  await waitFor(()=>!document.querySelector('#assistant-result-page-next').disabled,'result pagination is available');
  await page.locator('#assistant-result-page-next').click();
  await waitFor(()=>document.querySelector('.assistant-thumbnail-number')?.textContent==='21','page two shows its global item number');
  await page.locator('#assistant-turn-trail #assistant-show-thumbnails').click({timeout:4000});
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-results');
  assert.equal(await page.locator('#assistant-results .assistant-thumbnail-number').first().textContent(),'21','jumping keeps the later page');
  const detailsForPagedItem=()=>requests.filter(entry=>entry.path.startsWith('/assets/detail/'+pagedFixture.item.id+'?')).length;
  const pageBase={turns:turnCount(),speech:privateSpeechRequests.length,details:detailsForPagedItem()};
  await page.locator('#assistant-voice-start').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','page two voice starts explicitly');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/open item 21/);
  await page.locator('#assistant-voice-session #assistant-show-thumbnails').click({timeout:4000});
  assert.equal(await page.locator('#assistant-results .assistant-thumbnail-number').first().textContent(),'21');
  assert.equal(turnCount(),pageBase.turns,'jumping never creates a new turn');
  assert.equal(detailsForPagedItem(),pageBase.details,'jumping never opens a photo');
  assert.equal(await page.locator('#assistant-prompts').isHidden(),true,'generic first-page prompts are hidden on later pages');
  for(const width of [390,1280]){
    await page.setViewportSize({width,height:844});
    const help=page.locator('#assistant-voice-session-status');
    await help.scrollIntoViewIfNeeded();
    const box=await help.boundingBox();
    assert(box&&box.x>=0&&box.x+box.width<=width+1,'numbered voice guidance fits the viewport');
    await page.screenshot({path:path.join(artifacts,`assistant-paged-voice-${width}.png`),fullPage:false});
  }
  assert.equal(await page.locator('#assistant-result-page-previous').isDisabled(),true);
  controlText='Open item 1';
  await makeUtterance();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='paused','a number from a different page pauses');
  assert.equal(detailsForPagedItem(),pageBase.details);
  assert.equal(await page.locator('#viewer').isHidden(),true);
  const delayedOpen=gate();
  controlText='Open the twenty-first result';controlGate=delayedOpen;
  await page.locator('#assistant-voice-resume').click();await makeUtterance();await delayedOpen.arrived;
  await page.locator('#assistant-voice-pause').click();
  delayedOpen.release();await delayedOpen.finished;
  assert.equal(await page.locator('#viewer').isHidden(),true,'delayed recognition cannot open media after Pause');
  await page.locator('#assistant-voice-resume').click();
  controlText='打开第二十一张。';
  const authorizedDetail=page.waitForResponse(response=>new URL(response.url()).pathname==='/assets/detail/'+pagedFixture.item.id);
  await makeUtterance();
  assert.equal((await authorizedDetail).status(),200,'voice selection uses the protected asset detail route');
  await page.locator('#viewer[open]').waitFor();
  assert.equal(turnCount(),pageBase.turns,'paged navigation does not submit an assistant turn');
  assert.equal(privateSpeechRequests.length,pageBase.speech,'paged navigation does not synthesize a reply');
  assert.equal(detailsForPagedItem(),pageBase.details+1,'only the current valid number opened a result');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'idle');
  console.log('PASS numbered voice opens the authorized page-two photo, rejects wrong-page numbers and ignores paused recognition');
  await page.locator('#close-viewer').click();
  assert.equal(await page.locator('#assistant-workspace-dialog').isVisible(),false,'an inline result stays inline');
  await page.locator('#memory-assistant').click();
  await page.locator('#assistant-workspace-dialog[open]').waitFor();
  await page.locator('#assistant-voice-start').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','voice in the dialog');
  controlText='Open item 21';
  await makeUtterance();
  await page.locator('#viewer[open]').waitFor();
  const viewerMic=await calls();
  await page.locator('#close-viewer').click();
  assert.equal(await page.locator('#assistant-workspace-dialog').isVisible(),true);
  assert.equal(await page.locator('#assistant-results .assistant-thumbnail-number').first().textContent(),'21');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'idle',
    'closing the viewer returns to the reply without restarting the microphone');
  assert.equal(await calls(),viewerMic);
  assert.equal(detailsForPagedItem(),pageBase.details+2);
  await page.locator('#assistant-workspace-close').click();
  await page.locator('#assistant-voice-start').click();
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening','start voice again on page two');
  const returnMic=await calls();
  controlText='Continue search!';
  await makeUtterance();
  await waitFor(expected=>window.__phGetUserMediaCalls===expected,'the spoken return listens once in the same session',returnMic+1);
  await waitFor(()=>document.querySelector('.assistant-thumbnail-number')?.textContent==='1','the first page was revalidated and rendered');
  assert.equal(turnCount(),pageBase.turns,'returning to the conversation is not a new search');
  assert.equal(privateSpeechRequests.length,pageBase.speech,'returning needs no reply synthesis');
  privateReplyMode='results';
  controlText='Same dates, just videos';
  await makeUtterance();
  await waitForNode(()=>turnCount()===pageBase.turns+1,'the next spoken follow-up goes through the normal turn');
  const followup=requests.filter(entry=>entry.method==='POST'&&entry.path.endsWith('/turns')).at(-1);
  assert.ok(followup.path.includes(`/threads/${pagedFixture.thread_id}/turns`));
  assert.equal(JSON.parse(followup.body).expected_revision,pagedFixture.revision);
  assert.equal(JSON.parse(followup.body).text,controlText);
  await waitFor(()=>document.querySelector('#assistant-voice-session').dataset.phase==='speaking','the same chat speaks the follow-up');
  await page.locator('#assistant-voice-end').click();
  privateReplyMode='paged-results';
  await page.locator('#assistant-text').fill('Find the paged photo fixture again');
  await page.locator('#assistant-send').click();
  await waitFor(()=>!document.querySelector('#assistant-result-page-next').disabled,'pagination is available again');
  await page.locator('#assistant-result-page-next').click();
  await waitFor(()=>document.querySelector('.assistant-thumbnail-number')?.textContent==='21','start from page two again');
  await page.locator('#assistant-voice-start').click();
  const pausedReturn=gate(),pausedReturnMic=await calls();
  pageReturnGate=pausedReturn;
  controlText='继续查找。';
  await makeUtterance();await pausedReturn.arrived;
  await page.locator('#assistant-voice-pause').click();
  pausedReturn.release();await pausedReturn.finished;
  await waitFor(()=>document.querySelector('.assistant-thumbnail-number')?.textContent==='1','the authorized read can finish after Pause');
  assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),'paused');
  assert.equal(await calls(),pausedReturnMic,'the delayed result cannot reopen the microphone after Pause');
  await page.locator('#assistant-voice-end').click();
  console.log('PASS both paged-voice return commands preserve the conversation and Pause fences the delayed read');
  pagedTotal=42;
  await page.locator('#assistant-text').fill('Find the three page fixture');
  await page.locator('#assistant-send').click();
  await waitFor(()=>!document.querySelector('#assistant-result-page-next').disabled,'three pages available');
  const readCount=()=>requests.filter(entry=>entry.path.endsWith('/result-pages')).length;
  const pagingBase={reads:readCount(),turns:turnCount(),speech:privateSpeechRequests.length};
  const voicePhase=async phase=>waitFor(value=>document.querySelector('#assistant-voice-session').dataset.phase===value,'expected voice phase '+phase,phase);
  await page.locator('#assistant-voice-start').click();
  await voicePhase('listening');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/next page/);
  for(const [phrase,first] of [['下一页。','21'],['Next page!','41'],['上一页','21'],['previous page','1']]){
    const priorMic=await calls();
    controlText=phrase;await makeUtterance();
    await waitFor(expected=>document.querySelector('.assistant-thumbnail-number')?.textContent===expected,'numbered results after '+phrase,first);
    await voicePhase('listening');
    assert.equal(await calls(),priorMic+1,'one new capture follows the protected page read');
    if(first==='41'){
      const count=readCount();
      controlText='next page';await makeUtterance();await voicePhase('paused');
      assert.match(await page.locator('#assistant-voice-session-status').textContent(),/no page/);
      assert.equal(readCount(),count,'no request beyond the last page');
      await page.locator('#assistant-voice-resume').click();await voicePhase('listening');
    }
  }
  assert.equal(readCount(),pagingBase.reads+3,'two forward reads and one backward read, then the authorized first-page return');
  controlText='previous page';await makeUtterance();await voicePhase('paused');
  assert.equal(readCount(),pagingBase.reads+3);
  await page.locator('#assistant-voice-resume').click();await voicePhase('listening');
  const heldForward=gate(),duringPageMic=await calls();
  pageForwardGate=heldForward;controlText='Next page';
  await makeUtterance();await heldForward.arrived;
  await page.locator('#assistant-voice-pause').click();
  heldForward.release();await heldForward.finished;
  await waitFor(()=>document.querySelector('.assistant-thumbnail-number')?.textContent==='21','paused page receipt');
  await voicePhase('paused');
  assert.equal(await calls(),duringPageMic,'a late page reply cannot start a microphone');
  assert.equal(await page.locator('#assistant-voice-resume').isDisabled(),true,'stale voice sessions cannot resume on different results');
  assert.match(await page.locator('#assistant-voice-session-status').textContent(),/restart voice/);
  assert.equal(turnCount(),pagingBase.turns);
  assert.equal(privateSpeechRequests.length,pagingBase.speech);
  await page.locator('#assistant-voice-end').click();
  console.log('PASS spoken paging across three pages, both boundaries, late receipt fencing and no conversational writes');

  // A fresh tab has no current conversation. Pause while the server's
  // creation acknowledgement is in flight. No turn may follow it implicitly.
  await page.reload();
  await page.locator('#grid .asset').first().waitFor({timeout:6000});
  await page.locator('#memory-assistant').click();
  await waitFor(()=>document.querySelector('#assistant-private-welcome')?.hidden===false,'fresh tab awaits private selection');
  await page.locator('#assistant-text').fill('My separate draft');
  const heldCreation=gate(),beforeCreation=turnCount();
  createResponseGate=heldCreation;
  controlText='Show me photos from September';
  await page.locator('#assistant-voice-start').click({timeout:5000});
  await makeUtterance();
  await waitForNode(()=>!createResponseGate,'fresh voice creates a thread');
  await page.locator('#assistant-voice-pause').click();
  heldCreation.release();
  await waitFor(()=>!document.querySelector('#assistant-voice-resume').disabled,'create response delivered without sending the voice request');
  assert.equal(turnCount(),beforeCreation,'pause during thread creation prevents the subsequent protected turn');
  assert.equal(await page.locator('#assistant-text').inputValue(),'My separate draft');
  await page.locator('#assistant-voice-end').click();
  console.log('PASS voice preserves typed drafts and a delayed thread creation cannot submit after Pause');
  await page.reload();
  await page.locator('#grid .asset').first().waitFor({timeout:6000});
  await page.locator('#memory-assistant').click();
  await waitFor(()=>document.querySelector('#assistant-private-welcome')?.hidden===false,'fresh tab awaits a first voice question');
  const separateDraft='Keep my unsent question';
  await page.locator('#assistant-text').fill(separateDraft);
  const stoppedCreation=gate(),priorAudio=privateSpeechRequests.length;
  createResponseGate=stoppedCreation;
  controlText='Show me photos from September';
  await page.locator('#assistant-voice-start').click({timeout:5000});
  await makeUtterance();
  await waitForNode(()=>!createResponseGate,'hold first private conversation acknowledgement');
  const micBeforeStop=await calls();
  await page.locator('#assistant-voice-end').click({timeout:5000});
  await waitFor(()=>!document.querySelector('#assistant-private-reconcile').disabled,'ending voice releases the first question before the response');
  stoppedCreation.release();
  await page.locator('#assistant-private-reconcile').click({timeout:5000});
  await waitFor(()=>document.querySelector('#assistant-private-reconcile').hidden,'checked exact conversation');
  assert.equal(await page.locator('#assistant-text').inputValue(),separateDraft);
  assert.equal(turnCount(),beforeCreation,'stopping first voice turn sends no question on late acknowledgement');
  assert.equal(await calls(),micBeforeStop,'the late acknowledgement cannot reopen the microphone');
  assert.equal(privateSpeechRequests.length,priorAudio,'no reply is spoken after Stop');
  console.log('PASS End while creating a conversation stops waiting, keeps the typed draft and never sends the question');
  console.log('PASS receipt readback review and explicit single-send recovery; first private voice ASR creates and searches a fresh protected conversation');
  console.log('PASS spoken Pause/End, explicit resume, stale ASR fence, negation, manual dictation, no control turn/TTS/recapture, preserved draft');
  assert.deepEqual(origins,[],'no external origins were contacted');assert.deepEqual(errors,[],'browser session has no uncaught errors');
  console.log('PASS explicit start, delayed ASR pause fence, same-scope resume, result turns, actual TTS ended gate, clarification and zero-result reply relisten gate, compact private management, private speaking desktop/phone captures, stale playback rejection, playback failure pause, VAD false-start/silence rejection, uncertain turn pause, workspace composer/footer, focus/draft/thread reuse, story handoff, sticky controls, Escape end, privacy/account boundary');console.log('DESKTOP_LAYOUT '+JSON.stringify(desktopLayout));console.log('PHONE_LAYOUT_TEXT150 '+JSON.stringify(layout));console.log('WORKSPACE_FOOTER '+JSON.stringify(footerLayout));console.log('WORKSPACE_CONTROLS '+JSON.stringify(workspaceControls));console.log('SUCCESS_WORKSPACE_SCREENSHOTS '+successWorkspaceDesktopCapture+' '+successWorkspacePhoneCapture);console.log('PRIVATE_REPLY_SPEAKING_SCREENSHOTS '+privateSpeakingDesktopCapture+' '+privateSpeakingCapture);console.log('SCREENSHOTS '+desktopCapture+' '+phoneCapture+' '+workspaceDesktopCapture+' '+workspaceTopCapture+' '+workspaceCapture);
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;}).finally(async()=>{for(const item of gates)item.release();if(browser)await browser.close();try{bridge.stdin.write(JSON.stringify({command:'quit'})+'\n');}catch{}bridge.kill();});
