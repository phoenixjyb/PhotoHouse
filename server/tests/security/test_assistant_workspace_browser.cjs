/* End-to-end private assistant workspace checks against a synthetic ASGI app. */
'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||process.env.PLAYWRIGHT_MODULE_PATH||'playwright-core');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-assistant-workspace-'));
fs.mkdirSync(artifacts,{recursive:true});console.log('ARTIFACTS_DIR '+artifacts);
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'../.venv/bin/python'),[path.join(__dirname,'assistant_workspace_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let serial=0,readyResolve,readyReject;const pendingRpc=new Map();
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
bridge.stderr.on('data',chunk=>process.stderr.write(chunk));
createInterface({input:bridge.stdout}).on('line',line=>{const result=JSON.parse(line);if(result.ready){readyResolve();return;}const call=pendingRpc.get(result.id);if(call){pendingRpc.delete(result.id);call.resolve(result);}});
bridge.on('exit',code=>{if(code){readyReject(new Error(`Browser bridge exited (${code})`));for(const call of pendingRpc.values())call.reject(new Error('Browser bridge exited'));}});
const rpc=message=>new Promise((resolve,reject)=>{const id=++serial;pendingRpc.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...message,id})+'\n');});
const browserRequests=[],pageErrors=[],checkpoints=[],blockedOrigins=[];
let loseNextTurn=false,loseNextTurnBeforeServer=false,loseNextCreationBeforeServer=false,holdNextTurn=null,releaseHeldTurn=null;
function gateTurn(creation=false){let arrive,release;const seen=new Promise(resolve=>{arrive=resolve;});const released=new Promise(resolve=>{release=resolve;});releaseHeldTurn=release;holdNextTurn={arrive,released,creation};return {seen,release:()=>{releaseHeldTurn=null;release();}};}
function checkpoint(text){checkpoints.push(text);console.log('PASS '+text);}
function body(response){return JSON.parse(Buffer.from(response.body,'base64').toString());}
let browser,context,phoneContext,page;
let releaseInitialThreads;
const initialThreads=new Promise(resolve=>{releaseInitialThreads=resolve;});
let releaseInitialScenePages;
const initialScenePages=new Promise(resolve=>{releaseInitialScenePages=resolve;});
async function installSyntheticTransport(targetContext){
  await targetContext.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){blockedOrigins.push(url.origin);await route.abort();return;}
    const entry={method:request.method(),path:url.pathname+url.search,headers:await request.allHeaders(),body:request.postData()||'',serverReached:false};browserRequests.push(entry);
    if(entry.method==='POST'&&url.pathname==='/assistant/workspace/v1/threads'&&loseNextCreationBeforeServer){
      loseNextCreationBeforeServer=false;entry.droppedBeforeServer=true;await route.abort('failed');return;
    }
    if(entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/turns$/.test(url.pathname)&&loseNextTurnBeforeServer){
      loseNextTurnBeforeServer=false;entry.droppedBeforeServer=true;await route.abort('failed');return;
    }
    const headers={...entry.headers};delete headers['content-length'];if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    entry.serverReached=true;
    const response=await rpc({method:entry.method,path:entry.path,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    entry.status=response.status;
    try{entry.response=body(response);}catch{}
    if(entry.method==='GET'&&url.pathname==='/assistant/workspace/v1/threads')await initialThreads;
    if(entry.method==='GET'&&url.pathname==='/assistant/workspace/v1/scene-page-capabilities')await initialScenePages;
    if(entry.method==='POST'&&holdNextTurn&&(holdNextTurn.creation?url.pathname==='/assistant/workspace/v1/threads':
       /^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/turns$/.test(url.pathname))){
      const gate=holdNextTurn;holdNextTurn=null;gate.arrive();await gate.released;
    }
    if(entry.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/turns$/.test(url.pathname)&&loseNextTurn){
      loseNextTurn=false;await route.abort('failed');return;
    }
    const outputHeaders={...response.headers};delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];
    try{await route.fulfill({status:response.status,headers:outputHeaders,body:Buffer.from(response.body,'base64')});}
    catch(error){if(!/closed|handled|cancel|Invalid InterceptionId/.test(error.message))throw error;}
  });
  await targetContext.addInitScript(()=>{
    window.__phSpeechCalls=0;
    try{Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speak(){window.__phSpeechCalls++;},cancel(){},get speaking(){return false;}}});}catch{}
  });
}
(async()=>{
  await ready;
  browser=await chromium.launch({headless:true,...(process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  await installSyntheticTransport(context);
  page=await context.newPage();page.on('pageerror',error=>pageErrors.push(error.stack||error.message));
  await page.goto('https://photohouse.test/ui');await page.locator('#auth').waitFor({state:'visible'});
  await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();
  await page.locator('#grid .asset').first().waitFor();
  const desktopPage=page;
  const assistantPanel=page.locator('#assistant-panel');
  const workspace='/assistant/workspace/v1';
  const startup=['threads','preferences','scene-search-capabilities'].map(name=>
    page.waitForRequest(request=>new URL(request.url()).pathname===workspace+'/'+name,{timeout:5000}));
  try{
    if(!await assistantPanel.evaluate(el=>el.open))await assistantPanel.locator(':scope > summary').click();
    await Promise.all(startup);
    const composer=page.locator('#assistant-text');
    await composer.fill('保留这段文字');
    assert.equal(await page.locator('#assistant-send').isDisabled(),true,'a pending restore cannot send an early turn');
    assert.equal(browserRequests.filter(entry=>entry.method==='POST'&&entry.path.startsWith(workspace+'/')).length,0);
    const probes=['scene-page-capabilities','result-page-capabilities'].map(name=>
      page.waitForRequest(request=>new URL(request.url()).pathname===workspace+'/'+name,{timeout:5000}));
    releaseInitialThreads();
    await Promise.all(probes);
    assert.equal(await page.locator('#assistant-send').isDisabled(),true,'both paging modes must settle before sending');
  }finally{releaseInitialThreads();releaseInitialScenePages();}
  await page.waitForFunction(()=>!document.getElementById('assistant-send').disabled);
  assert.equal(await page.locator('#assistant-text').inputValue(),'保留这段文字');
  await page.locator('#assistant-text').fill('');
  checkpoint('Private history, preferences and scene availability overlap and both page types start together while the draft waits safely for restoration');
  const requests=(method,suffix)=>browserRequests.filter(x=>x.method===method&&x.path.startsWith(suffix));
  const turns=()=>browserRequests.filter(x=>x.method==='POST'&&/^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/turns$/.test(x.path));
  const threadCreates=()=>browserRequests.filter(x=>x.method==='POST'&&x.path===workspace+'/threads');
  const callCommand=async command=>{const result=await rpc({command});assert.equal(result.ok,true);};
  const readCapabilities=()=>page.evaluate(async()=>{const response=await fetch('/assistant/workspace/v1/capabilities?library_id=family-a');return response.json();});
  const workspacePanel=page.locator('#assistant-private');
  const management=page.locator('#assistant-private-management'),managementToggle=page.locator('#assistant-private-management-toggle');
  const openManagement=async()=>{if(!await management.evaluate(el=>el.open))await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),true,'private conversation controls are expanded for an explicit management action');};
  await workspacePanel.waitFor({state:'visible',timeout:10000});
  const negotiatedWorkspaceProbes=requests('GET',workspace+'/capabilities?').filter(item=>['2','3'].includes(item.headers['x-photohouse-search-version']));
  assert.deepEqual(negotiatedWorkspaceProbes.map(item=>item.headers['x-photohouse-search-version']),['3','2'],
    'the real unconfigured server rejects v3 explicitly, then admits its supported v2 contract');
  assert.match(await page.locator('#assistant-private-new').innerText(),/开始/,'the empty conversation view offers a clear start action');
  assert.equal(await page.locator('#assistant-private-welcome').isVisible(),true,'the empty workspace explains how to begin a conversation');
  assert.equal(await page.locator('#assistant-private-continue-latest').isVisible(),false);
  assert.equal(await management.evaluate(el=>el.open),false,'conversation management stays secondary when no conversation is selected');
  const noThreadStart=page.locator('#assistant-private-new');
  assert.equal(await noThreadStart.isVisible(),true,'starting a conversation does not require opening management');
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),true,'saved-conversation management remains available on request');
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),false);
  await page.locator('#assistant-private-status').waitFor();
  checkpoint('The signed-in page exposes the private workspace in the default Chinese UI');

  // Admission is derived from both a healthy v2 store and a live discovery runtime.
  await callCommand('discovery-off');
  assert.equal((await readCapabilities()).server_owned_turns,false,'server-owned turns are false without discovery');
  await callCommand('workspace-unhealthy');
  assert.equal((await readCapabilities()).server_owned_turns,false,'server-owned turns are false when the v2 store is unhealthy');
  await callCommand('workspace-healthy');await callCommand('discovery-on');
  assert.equal((await readCapabilities()).server_owned_turns,true,'healthy v2 store and discovery enable server-owned turns');
  await page.locator('#assistant-private-new').waitFor({state:'visible'});
  checkpoint('Server-owned turn admission is false without discovery and returns when the synthetic discovery index is available');

  // The first question has two independent POSTs. Stop before the created
  // thread response arrives, even if the user has already edited the draft.
  const firstQuestionGate=gateTurn(true);
  const composer=page.locator('#assistant-text');
  const editedDraft='我想再补充一个条件';
  await composer.fill('找去年九月的照片');
  await page.locator('#assistant-send').click();
  await firstQuestionGate.seen;
  const emptyThreadId=JSON.parse(threadCreates().at(-1).body).thread_id;
  await composer.fill(editedDraft);
  await page.locator('#assistant-cancel').click({timeout:3000});
  const stopped=await page.waitForFunction(()=>document.getElementById('assistant-cancel').hidden,
    null,{timeout:1500}).then(()=>true,()=>false);
  firstQuestionGate.release();
  await page.waitForFunction(()=>document.getElementById('assistant-cancel').hidden);
  assert.equal(turns().length,0,'a late creation response must never submit a stopped question');
  assert(stopped,'Stop waiting releases the interface before the creation response arrives');
  assert.equal(await composer.inputValue(),editedDraft);
  assert.match(await page.locator('#assistant-status').textContent(),/问题未发送/);
  const firstConversationCheck=page.locator('#assistant-private-reconcile');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-private-reconcile');
  const creationHelp=page.locator('#assistant-private-creation-help');
  assert(await creationHelp.isVisible());
  assert.equal(await firstConversationCheck.getAttribute('aria-describedby'),'assistant-private-creation-help');
  assert(await page.locator('#assistant-private-welcome').isHidden());
  assert(await firstConversationCheck.evaluate(el=>{
    const box=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  }),'a fixed navigation bar must not hide the focused recovery button');
  await page.screenshot({path:path.join(artifacts,'stopped-first-question.png')});
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  await firstConversationCheck.scrollIntoViewIfNeeded();
  assert(await firstConversationCheck.evaluate(el=>{
    const box=el.getBoundingClientRect(),hint=document.getElementById('assistant-private-creation-help').getBoundingClientRect();
    return hint.top>=0&&box.bottom<=innerHeight&&box.left>=0&&box.right<=innerWidth&&hint.right<=innerWidth;
  }),'stop feedback and the check button fit an enlarged phone viewport');
  await page.screenshot({path:path.join(artifacts,'stopped-first-question-phone.png')});
  await firstConversationCheck.press('Enter');
  await page.waitForFunction(()=>document.getElementById('assistant-private-reconcile').hidden);
  assert.equal(requests('GET',workspace+'/threads/'+emptyThreadId+'?').length,1);
  assert.equal(threadCreates().length,1,'checking the exact conversation never creates a replacement');
  assert.equal(turns().length,0,'manual reconciliation must not send the first question');
  assert.equal(await composer.inputValue(),editedDraft);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text');
  assert.equal(await page.locator('#assistant-status').textContent(),'');
  assert(await creationHelp.isHidden());
  await page.evaluate(()=>{document.documentElement.style.removeProperty('font-size');});
  await page.setViewportSize({width:1280,height:900});
  await composer.fill('');
  checkpoint('Stopping during first conversation creation keeps edits and sends no question, even after a late response and a manual check');

  // Create through the keyboard, then make a grounded server-owned search.
  const firstCreateCount=threadCreates().length;
  await page.locator('#assistant-private-new').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(before=>{const id=document.querySelector('#assistant-private-select')?.value;return id&&id!==before;},emptyThreadId);
  await page.waitForFunction(()=>document.getElementById('assistant-private-new')&&!document.getElementById('assistant-private-new').disabled,
    null,{timeout:10000});
  assert.equal(threadCreates().length,firstCreateCount+1,'keyboard activation creates one scoped thread');
  assert.equal(await management.evaluate(el=>el.open),false,'an active conversation defaults to the compact view');
  assert.match(await page.locator('#assistant-private-current-summary').innerText(),/\d+ 条交流/,'compact view keeps its current-conversation summary visible');
  assert.equal(await managementToggle.innerText(),'管理对话');
  const beforeManageToggle={creates:threadCreates().length,turns:turns().length};
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),true);await page.waitForFunction(()=>document.getElementById('assistant-private-management-toggle').textContent==='返回对话');
  assert.deepEqual({creates:threadCreates().length,turns:turns().length},beforeManageToggle,'management control does not create or send');
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),false);await page.waitForFunction(()=>document.getElementById('assistant-private-management-toggle').textContent==='管理对话');
  let threadId=await page.locator('#assistant-private-select').inputValue();
  assert.match(threadId,/^[0-9a-f-]{36}$/i);
  const prompts=page.locator('#assistant-prompts');
  const askPhotos=prompts.locator('[data-assistant-prompt="photos"]');
  const askVideos=prompts.locator('[data-assistant-prompt="videos"]');
  const askOpen=prompts.locator('[data-assistant-prompt="open"]');
  assert.equal(await askOpen.isVisible(),false,'an empty conversation cannot open the first result');
  await askPhotos.focus();await page.keyboard.press('Enter');
  assert.equal(await page.locator('#assistant-text').inputValue(),'找照片');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text');
  assert.equal(await page.locator('#assistant-send').isEnabled(),true);
  assert.equal(await prompts.isVisible(),false);
  await askVideos.evaluate(element=>element.click());
  assert.equal(await page.locator('#assistant-text').inputValue(),'找照片','a delayed click cannot replace a draft');
  assert.equal(turns().length,0,'selecting a suggestion waits for explicit Send');
  await page.locator('#assistant-send').click({timeout:5000});
  await page.waitForFunction(()=>/找到|照片|项/.test(document.getElementById('assistant-reply').innerText));
  await page.waitForFunction(()=>document.querySelector('#assistant-private-status').textContent.length>0);
  assert.equal(turns().length,1);
  let submitted=JSON.parse(turns()[0].body);assert.equal(submitted.library_id,'family-a');assert.equal(submitted.text,'找照片');assert.equal(submitted.expected_revision,0);
  assert.equal(await page.locator('#assistant-reply').isVisible(),true);
  assert.match(await page.locator('#assistant-reply').innerText(),/找到|照片|项/);
  const firstReply=await page.locator('#assistant-reply').innerText();
  await askOpen.waitFor({state:'visible'});
  assert.equal(await askPhotos.isVisible(),false);
  assert.equal(await askVideos.innerText(),'只看视频');
  await askVideos.click();
  assert.equal(await page.locator('#assistant-text').inputValue(),'只看视频');
  assert.equal(turns().length,1);
  await page.locator('#assistant-text').fill('');
  checkpoint('Suggestions fill without sending, use the current result and cannot replace a draft');
  assert(await page.locator('#assistant-private-status').innerText().then(t=>t.length>0));
  checkpoint('A private thread is created by keyboard and the first query returns a grounded reply');

  // Persist and read the exact exchange; history is text-only and has no replay side effect.
  const speechBefore=await page.evaluate(()=>window.__phSpeechCalls);
  const opensBefore=browserRequests.filter(x=>/\/assets\/[^/]+(?:\/open|\/original)(?:\?|$)/.test(x.path)).length;
  await openManagement();
  await page.locator('#assistant-private-refresh').click();
  const option=page.locator('#assistant-private-select');
  await option.selectOption('');
  const historyRead=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${threadId}?`));
  await option.selectOption(threadId);await historyRead;
  await openManagement();
  await page.locator('#assistant-turn-trail').getByText('找照片',{exact:true}).waitFor();
  await page.locator('#assistant-turn-trail').getByText(firstReply,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.__phSpeechCalls),speechBefore,'opening history never starts speech');
  assert.equal(browserRequests.filter(x=>/\/assets\/[^/]+(?:\/open|\/original)(?:\?|$)/.test(x.path)).length,opensBefore,'history never opens media');
  const detailGets=requests('GET',`${workspace}/threads/${threadId}?`);
  assert(detailGets.length>=1);assert(detailGets.every(x=>x.path.includes('library_id=family-a')));
  checkpoint('Saved history shows its input and reply with no automatic speech or media open');

  // Locale is persisted per account; English and Chinese replies follow the saved preference.
  await page.locator('#assistant-private .assistant-private-preferences > summary').click();
  const chooseLength=async value=>{
    const response=page.waitForResponse(res=>res.request().method()==='PUT'&&res.url().includes(`${workspace}/preferences`));
    await page.locator('#assistant-private-reply-length').selectOption(value);
    const stored=await response;
    assert.equal(stored.request().postDataJSON().reply_length,value||null);
    assert.equal((await stored.json()).reply_length,value||null);
    await page.waitForFunction(expected=>{
      const setting=document.getElementById('assistant-private-reply-length');
      return !setting.disabled&&setting.value===expected;
    },value);
  };
  await chooseLength('brief');
  const englishPreference=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes(`${workspace}/preferences`));
  await page.locator('#assistant-private-locale').selectOption('en');
  assert.equal((await englishPreference).request().postDataJSON().locale,'en');
  await page.waitForFunction(()=>!document.getElementById('assistant-private-locale').disabled);
  const chineseBaseline=await page.locator('#assistant-reply').innerText();
  await page.locator('#assistant-text').fill('找照片');await page.locator('#assistant-send').click();
  await page.waitForFunction(baseline=>document.getElementById('assistant-reply').innerText!==baseline&&/Found|photo|item/i.test(document.getElementById('assistant-reply').innerText),chineseBaseline);
  assert.match(await page.locator('#assistant-reply').innerText(),/^Found \d+ photos?\.$/);
  const enTurn=turns().at(-1),enPayload=JSON.parse(enTurn.body);assert.equal(enPayload.expected_revision,1);
  await chooseLength('standard');
  const chinesePreference=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes(`${workspace}/preferences`));
  await page.locator('#assistant-private-locale').selectOption('zh');
  assert.equal((await chinesePreference).request().postDataJSON().locale,'zh');
  await page.waitForFunction(()=>!document.getElementById('assistant-private-locale').disabled);
  const englishBaseline=await page.locator('#assistant-reply').innerText();
  await page.locator('#assistant-text').fill('find photos');await page.locator('#assistant-send').click();
  await page.waitForFunction(baseline=>document.getElementById('assistant-reply').innerText!==baseline&&/找到|照片|项/.test(document.getElementById('assistant-reply').innerText),englishBaseline);
  const zhTurn=turns().at(-1);assert.equal(JSON.parse(zhTurn.body).expected_revision,2);
  assert.match(await page.locator('#assistant-reply').innerText(),/第1项是照片/);
  await chooseLength('');
  checkpoint('Summary preference saves count, individual dates and automatic grouping without adding a turn');
  const threadFromPath=turn=>turn.path.split('/')[5];
  assert.equal(threadFromPath(enTurn),threadId);assert.equal(threadFromPath(zhTurn),threadId);
  checkpoint('Saved locale preferences produce English and Chinese grounded replies in the same thread');

  // A context conflict on a submitted turn removes stale private cards, keeps
  // the request owned for explicit recovery/abandonment, and never retries.
  const beforeConflictTurns=turns().length,beforeConflictCreates=threadCreates().length;
  assert(await page.locator('#assistant-results .assistant-result').count()>0,'a current private result is visible before the conflict');
  const conflictAdvance=await rpc({command:'append-private-history',thread_id:threadId});assert.equal(conflictAdvance.ok,true);
  const conflictQuestion='查找照片';
  const conflictResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    response.url().includes(`${workspace}/threads/${threadId}/turns`)&&response.status()===409);
  await page.locator('#assistant-text').fill(conflictQuestion);await page.locator('#assistant-send').click();await conflictResponse;
  await page.waitForFunction(()=>document.getElementById('assistant-status').textContent.includes('检索条件已变化'));
  assert.equal(await page.locator('#assistant-results .assistant-result').count(),0,'the prior private result cards are hidden after 409');
  assert.equal(await page.locator('#assistant-reply').textContent(),'','the prior reply is hidden after 409');
  assert.equal(await page.locator('#assistant-text').inputValue(),conflictQuestion,'the submitted text remains available');
  assert.equal(await page.locator('#assistant-private-recover').isVisible(),true,'the exact request remains available for explicit recovery');
  assert.equal(await page.locator('#assistant-private-abandon').isVisible(),true,'the user can explicitly abandon the uncertain request');
  assert.equal(turns().length,beforeConflictTurns+1,'the conflict never causes a second turn POST');
  const conflictedTurn=turns().at(-1);assert.equal(conflictedTurn.status,409);assert.equal(conflictedTurn.serverReached,true,'the stale-revision POST reaches the server and is rejected');
  if(process.env.PH_BROWSER_FOCUS==='context_conflict'){
    const screenshot=path.join(artifacts,'assistant-context-conflict-desktop-1280.png');
    await page.screenshot({path:screenshot,fullPage:false});
    checkpoint('Focused context-conflict state hides stale cards and shows localized recovery controls');
    console.log('CONTEXT_CONFLICT_SCREENSHOT '+screenshot);
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),
      'context-conflict recovery fits at 390px with 150% root text');
    const recovery=page.locator('#assistant-private-recover');
    await recovery.scrollIntoViewIfNeeded();await recovery.focus();
    assert(await recovery.evaluate(element=>document.activeElement===element),
      'the explicit recovery control accepts keyboard focus');
    await page.screenshot({path:path.join(artifacts,'assistant-context-conflict-phone-390-150.png'),fullPage:false});
    assert.equal(turns().length,beforeConflictTurns+1,'rendering and focus do not replay the pending request');
    assert.deepEqual(pageErrors,[]);assert.deepEqual(blockedOrigins,[]);
    checkpoint('Phone 390px/150% recovery has no horizontal overflow, keeps keyboard focus and never resubmits');
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify({checkpoints,pageErrors,blockedOrigins,syntheticBackend:true},null,2));
    return;
  }
  await page.locator('#assistant-private-abandon').click();
  await page.locator('#assistant-private-abandon-confirm').waitFor({state:'visible'});
  await page.locator('#assistant-private-abandon-yes').click();
  await page.waitForFunction(oldId=>{const value=document.getElementById('assistant-private-select')?.value;return value&&value!==oldId;},threadId);
  threadId=await page.locator('#assistant-private-select').inputValue();
  assert.equal(threadCreates().length,beforeConflictCreates+1,'a fresh conversation follows explicit abandonment');
  assert.equal(turns().length,beforeConflictTurns+1,'the conflict request is not automatically replayed in the fresh conversation');
  assert.equal(await page.locator('#assistant-text').inputValue(),conflictQuestion,'the request remains a draft for a deliberate new search');
  assert.equal(await page.locator('#assistant-status').textContent(),'','the resolved conflict guidance clears after explicit abandonment');
  checkpoint('A POST 409 hides stale results and gives context-specific recovery guidance; the request is not retried and abandonment preserves it as an unsent draft');

  // Let the server commit a turn, drop its POST response, then recover through the exact GET identity.
  loseNextTurn=true;const beforeLost=turns().length;
  await page.locator('#assistant-text').fill('找公园照片');await page.locator('#assistant-send').click();
  await page.locator('#assistant-private-recover').waitFor({state:'visible'});
  assert.equal(await management.evaluate(el=>el.open),true,'an ambiguous turn keeps its recovery action expanded');
  assert.equal(turns().length,beforeLost+1);
  const lost=turns().at(-1),lostPayload=JSON.parse(lost.body),lostThread=lost.path.split('/')[5];
  assert.equal(lostThread,threadId);assert.equal(lostPayload.text,'找公园照片');
  const postsBeforeRecover=turns().length;
  await page.locator('#assistant-private-recover').click();
  await page.waitForFunction(()=>document.getElementById('assistant-private-recover').hidden||document.getElementById('assistant-private-recover').disabled);
  assert.equal(turns().length,postsBeforeRecover,'recovery never repeats the turn POST');
  const recoveryPath=`${workspace}/threads/${lostThread}/requests/${lostPayload.request_id}?library_id=family-a`;
  const recovered=requests('GET',recoveryPath);assert(recovered.length>=1,'recovery reads the exact thread and request ID');
  assert.equal(recovered.at(-1).method,'GET');
  assert.equal(await page.evaluate(()=>window.__phSpeechCalls),speechBefore,'recovered history does not repeat speech');
  checkpoint('A lost POST response recovers by one exact request GET and never duplicates the turn');

  // Abort the browser wait after the server has committed; the user's draft remains available.
  const cancelGate=gateTurn();await page.locator('#assistant-text').fill('draft survives cancellation');
  const beforeCancel=turns().length;await page.locator('#assistant-send').click();await cancelGate.seen;
  await page.locator('#assistant-cancel').waitFor({state:'visible'});
  await page.locator('#assistant-cancel').click();
  await page.waitForFunction(()=>document.getElementById('assistant-text').value==='draft survives cancellation');
  assert.equal(await page.locator('#assistant-text').inputValue(),'draft survives cancellation');
  cancelGate.release();await page.waitForTimeout(30);
  assert.equal(turns().length,beforeCancel+1);
  const beforeCancelRecovery=turns().length,cancelRecovery=page.locator('#assistant-private-recover');
  await cancelRecovery.focus();await cancelRecovery.press('Enter');
  await page.waitForFunction(()=>document.getElementById('assistant-private-recover').hidden&&document.activeElement===document.getElementById('assistant-text'));
  assert.equal(await management.evaluate(el=>el.open),false,'successful recovery returns from automatically expanded management to the composer');
  assert.equal(turns().length,beforeCancelRecovery,'cancellation recovery is GET-only');
  checkpoint('Cancel preserves the draft while the result is recoverable, and keyboard recovery returns focus to the composer');

  // A turn can be lost before it reaches the server. GET 404 remains an explicit
  // uncertainty gate: the question is preserved until the user acknowledges and
  // chooses to create a fresh thread, with no repeated turn POST.
  const beforeUnreceivedTurn=turns().length;
  const beforeUnreceivedCreate=threadCreates().length;
  const unreceivedQuestion='这条请求没有到达服务器';
  loseNextTurnBeforeServer=true;
  await page.locator('#assistant-text').fill(unreceivedQuestion);
  await page.locator('#assistant-send').click();
  await page.locator('#assistant-private-recover').waitFor({state:'visible'});
  assert.equal(await management.evaluate(el=>el.open),true,'an unreceived turn keeps recovery visible in the expanded management section');
  const unreceivedTurn=turns().at(-1),unreceivedPayload=JSON.parse(unreceivedTurn.body);
  assert.equal(unreceivedTurn.serverReached,false,'the simulated lost turn is aborted before the ASGI server receives it');
  assert.equal(unreceivedTurn.droppedBeforeServer,true);
  assert.equal(unreceivedPayload.text,unreceivedQuestion);
  assert.equal(await page.locator('#assistant-text').inputValue(),unreceivedQuestion,'the failed request question remains in the composer');
  const unreceivedPath=`${workspace}/threads/${threadId}/requests/${unreceivedPayload.request_id}?library_id=family-a`;
  const unreceived404=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(unreceivedPath)&&response.status()===404);
  await page.locator('#assistant-private-recover').click();await unreceived404;
  assert.equal(turns().length,beforeUnreceivedTurn+1,'GET 404 does not resend the turn');
  assert.equal(await page.locator('#assistant-text').inputValue(),unreceivedQuestion,'GET 404 preserves the question');
  await page.locator('#assistant-private-abandon').waitFor({state:'visible'});
  assert.equal(await management.evaluate(el=>el.open),true,'uncertain turn keeps its recovery controls expanded');
  await page.locator('#assistant-private-abandon').click();
  const abandonConfirmation=page.locator('#assistant-private-abandon-confirm');
  await abandonConfirmation.waitFor({state:'visible'});
  const abandonActionCounts={creates:threadCreates().length,turns:turns().length};await managementToggle.click();
  assert.equal(await management.evaluate(el=>el.open),true,'management cannot collapse while the abandon warning needs attention');
  assert.equal(await abandonConfirmation.isVisible(),true,'the explicit abandon warning cannot be hidden by its section control');
  assert.deepEqual({creates:threadCreates().length,turns:turns().length},abandonActionCounts,'return-to-conversation control has no write side effect');
  assert.match(await abandonConfirmation.innerText(),/服务器可能仍会完成之前的请求/,'the explicit abandon confirmation warns the server may still finish');
  assert.equal(threadCreates().length,beforeUnreceivedCreate,'opening the warning does not create a thread');
  assert.equal(turns().length,beforeUnreceivedTurn+1,'opening the warning does not retry the turn');
  await page.locator('#assistant-private-abandon-yes').click();
  await page.waitForFunction(oldId=>{
    const select=document.getElementById('assistant-private-select');return select?.value&&select.value!==oldId;
  },threadId,{timeout:10000});
  threadId=await page.locator('#assistant-private-select').inputValue();
  assert.equal(await management.evaluate(el=>el.open),false,'confirmed new conversation returns to compact view');
  assert.equal(await page.locator('#assistant-text').inputValue(),unreceivedQuestion,'the new thread keeps the question as an unsent draft');
  assert.equal(threadCreates().length,beforeUnreceivedCreate+1,'fresh thread creation follows only the explicit confirmation');
  assert.equal(turns().length,beforeUnreceivedTurn+1,'the unreceived turn is never resent after GET 404 and abandon');
  checkpoint('A turn lost before server receipt returns exact GET 404; explicit warning/abandon creates a fresh thread and preserves the question without resending');

  // A thread-creation POST lost before receipt retains its exact client ID and
  // draft. Reconciliation must first issue GET for that ID; only after the
  // explicit 404 does the user get a same-ID retry action.
  const creationDraft='草稿在创建恢复后仍保留';
  const beforeUnreceivedCreation=threadCreates().length;
  const beforeUnreceivedCreationTurns=turns().length;
  loseNextCreationBeforeServer=true;
  await page.locator('#assistant-text').fill(creationDraft);
  await openManagement();
  await page.locator('#assistant-private-new').click();
  await page.locator('#assistant-private-reconcile').waitFor({state:'visible'});
  assert.equal(await management.evaluate(el=>el.open),true,'pending creation keeps reconciliation visible');
  const droppedCreation=threadCreates().at(-1);
  const droppedCreationId=JSON.parse(droppedCreation.body).thread_id;
  assert.equal(droppedCreation.serverReached,false,'the simulated lost creation is aborted before the ASGI server receives it');
  assert.equal(droppedCreation.droppedBeforeServer,true);
  assert.match(droppedCreationId,/^[0-9a-f-]{36}$/i);
  assert.equal(await page.locator('#assistant-text').inputValue(),creationDraft,'failed creation preserves the visible draft');
  const exactThreadPath=`${workspace}/threads/${droppedCreationId}?library_id=family-a`;
  const creation404=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(exactThreadPath)&&response.status()===404);
  await page.locator('#assistant-private-reconcile').click();await creation404;
  assert.equal(await page.locator('#assistant-text').inputValue(),creationDraft,'exact GET 404 preserves the draft');
  await page.locator('#assistant-private-retry-creation').waitFor({state:'visible'});
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),true,'pending creation reconciliation cannot be hidden before its explicit same-ID retry');
  assert.equal(threadCreates().length,beforeUnreceivedCreation+1,'GET 404 alone never retries creation');
  const sameIdCreated=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(`${workspace}/threads`)&&response.status()===201);
  await page.locator('#assistant-private-retry-creation').click();await sameIdCreated;
  await page.waitForFunction(id=>document.getElementById('assistant-private-select')?.value===id,droppedCreationId,{timeout:10000});
  const creationAttempts=threadCreates().slice(beforeUnreceivedCreation);
  assert.equal(creationAttempts.length,2,'the second creation POST occurs only after explicit retry');
  assert.deepEqual(creationAttempts.map(request=>JSON.parse(request.body).thread_id),[droppedCreationId,droppedCreationId],
    'retry uses the exact pending creation ID');
  assert.equal(creationAttempts[0].serverReached,false);
  assert.equal(creationAttempts[1].serverReached,true);
  assert.equal(creationAttempts[1].response.thread.thread_id,droppedCreationId);
  assert.equal(await page.locator('#assistant-text').inputValue(),creationDraft,'same-ID retry preserves the draft');
  threadId=droppedCreationId;
  assert.equal(turns().length,beforeUnreceivedCreationTurns,'creation recovery does not submit a turn');
  checkpoint('A creation lost before server receipt requires exact GET 404 and explicit same-ID retry while preserving the draft');

  // Use only synthetic owned text to exercise the server-backed history window.
  // Labels and saved question/reply content remain text even when they resemble HTML.
  const seeded=await rpc({command:'seed-private-history'});assert.equal(seeded.ok,true);
  const historyThreadId=seeded.thread_id,firstHistoryQuestion=seeded.first_question;
  assert.match(historyThreadId,/^[0-9a-f-]{36}$/i);
  const seededCreates=threadCreates().length;
  await openManagement();
  await page.locator('#assistant-private-refresh').click();
  await page.locator(`#assistant-private-select option[value="${historyThreadId}"]`).waitFor({state:'attached'});
  assert.equal(threadCreates().length,seededCreates,'synthetic history seeding never creates through the browser');
  const historyDetailRead=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}?`));
  await page.locator('#assistant-private-select').selectOption(historyThreadId);await historyDetailRead;
  await page.waitForFunction(id=>{
    const select=document.querySelector('#assistant-private-select'),management=document.querySelector('#assistant-private-management');
    return select?.value===id&&management?.dataset.threadId===id&&!select.disabled&&
      document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===20;
  },historyThreadId,{timeout:10000});
  await openManagement();
  const trail=page.locator('#assistant-turn-trail-list');
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===20);
  const historyOption=page.locator(`#assistant-private-select option[value="${historyThreadId}"]`);
  assert((await historyOption.textContent()).includes(firstHistoryQuestion),'HTML-like Unicode label is rendered literally');
  assert.equal(await historyOption.locator('img').count(),0,'label content cannot create markup');
  assert.equal(await trail.locator('.assistant-turn-trail-entry').count(),20,'thread detail starts with the latest twenty complete exchanges');
  await trail.getByText('Synthetic private question 45',{exact:true}).waitFor();
  await trail.getByText('Synthetic private reply 45',{exact:true}).waitFor();
  assert.equal(await trail.getByText(firstHistoryQuestion,{exact:true}).count(),0,'older first question is not hydrated automatically');
  await page.locator('#assistant-text').fill('draft stays while paging');
  const historySpeechBefore=await page.evaluate(()=>window.__phSpeechCalls);
  const historyTurnPostsBefore=turns().length;
  const historyCreatePostsBefore=threadCreates().length;
  const historyRequestGetsBefore=browserRequests.filter(x=>x.method==='GET'&&x.path.startsWith(`${workspace}/threads/${historyThreadId}/requests/`)).length;
  const historyOpenRequestsBefore=browserRequests.filter(x=>/\/assets\/[^/]+(?:\/open|\/original)(?:\?|$)/.test(x.path)).length;
  const historyPageUrl=page.url();
  await trail.evaluate(list=>{list.scrollTop=Math.min(260,list.scrollHeight);});
  const scrollAnchorBefore=await trail.evaluate(list=>{
    const bounds=list.getBoundingClientRect();
    const row=[...list.children].find(item=>{const rect=item.getBoundingClientRect();return rect.bottom>bounds.top&&rect.top<bounds.bottom;});
    return row?{id:row.dataset.assistantTurnId,offset:row.getBoundingClientRect().top-bounds.top}:null;
  });
  assert(scrollAnchorBefore,'history trail has a visible scroll anchor');
  const firstOlder=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}/history?`));
  await openManagement();
  await page.locator('#assistant-private-load-older').click();const firstOlderResponse=await firstOlder;
  assert.equal(firstOlderResponse.status(),200);
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===40);
  const scrollAnchorAfter=await trail.evaluate((list,id)=>{
    const row=[...list.children].find(item=>item.dataset.assistantTurnId===id);
    return row?row.getBoundingClientRect().top-list.getBoundingClientRect().top:null;
  },scrollAnchorBefore.id);
  assert.notEqual(scrollAnchorAfter,null,'the same exchange remains rendered after prepending older history');
  assert(Math.abs(scrollAnchorAfter-scrollAnchorBefore.offset)<=2,`paging keeps the visible scroll anchor: ${scrollAnchorBefore.offset} -> ${scrollAnchorAfter}`);
  assert.equal(await page.locator('#assistant-text').inputValue(),'draft stays while paging');
  assert.equal(browserRequests.filter(x=>x.method==='GET'&&x.path.startsWith(`${workspace}/threads/${historyThreadId}/requests/`)).length,historyRequestGetsBefore,
    'loading older text does not hydrate prior request results');
  assert.equal(turns().length,historyTurnPostsBefore,'history paging never posts a turn');
  assert.equal(threadCreates().length,historyCreatePostsBefore,'history paging never creates a thread');
  assert.equal(await page.evaluate(()=>window.__phSpeechCalls),historySpeechBefore,'history paging never starts speech');
  assert.equal(browserRequests.filter(x=>/\/assets\/[^/]+(?:\/open|\/original)(?:\?|$)/.test(x.path)).length,historyOpenRequestsBefore,
    'history paging never opens or navigates to media');
  assert.equal(page.url(),historyPageUrl,'history paging leaves the page in place');
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),false,'active history can return to its compact conversation view');
  assert.match(await page.locator('#assistant-private-current-summary').textContent(),/\d+ 条交流/,'the compact history view keeps its selected conversation summary visible');

  // A server-side turn advances the thread while an older-page cursor is visible.
  // The stale page must be rejected as a whole, then replaced only on explicit reload.
  const beforeConcurrent=await rpc({command:'append-private-history',thread_id:historyThreadId});
  assert.equal(beforeConcurrent.ok,true);assert.equal(beforeConcurrent.revision,46);
  const staleRowsBefore=await trail.locator('.assistant-turn-trail-entry').evaluateAll(rows=>rows.map(row=>row.dataset.assistantTurnId));
  const conflictedPage=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}/history?`)&&response.status()===409);
  await openManagement();
  await page.locator('#assistant-private-load-older').click();await conflictedPage;
  await page.locator('#assistant-private-reload-history').waitFor({state:'visible'});
  const staleRowsAfter=await trail.locator('.assistant-turn-trail-entry').evaluateAll(rows=>rows.map(row=>row.dataset.assistantTurnId));
  assert.deepEqual(staleRowsAfter,staleRowsBefore,'409 never mixes rows from a second snapshot');
  assert.equal(await page.locator('#assistant-text').inputValue(),'draft stays while paging','snapshot conflict preserves the draft');
  const refreshedDetail=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}?`));
  await openManagement();
  await page.locator('#assistant-private-reload-history').click();await refreshedDetail;
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===20);
  await trail.getByText('Synthetic concurrent question 46',{exact:true}).waitFor();
  assert.equal(await trail.getByText('Synthetic private question 26',{exact:true}).count(),0,'explicit reload replaces the old snapshot with the latest twenty');
  assert.equal(await page.locator('#assistant-private-reload-history').isHidden(),true);
  assert.equal(await page.locator('#assistant-text').inputValue(),'draft stays while paging');
  const nextOlder=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}/history?`));
  await openManagement();
  await page.locator('#assistant-private-load-older').click();assert.equal((await nextOlder).status(),200);
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===40);
  const oldestPage=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}/history?`));
  await openManagement();
  await page.locator('#assistant-private-load-older').click();assert.equal((await oldestPage).status(),200);
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===46);
  await trail.getByText(firstHistoryQuestion,{exact:true}).waitFor();
  await trail.getByText('Synthetic private question 45',{exact:true}).waitFor();
  await trail.getByText('Synthetic concurrent question 46',{exact:true}).waitFor();
  assert.equal(await page.locator('#assistant-text').inputValue(),'draft stays while paging');
  await page.setViewportSize({width:390,height:844});
  await trail.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'assistant-private-history-narrow-390.png'),fullPage:false});
  await page.evaluate(()=>document.documentElement.scrollTop=0);
  checkpoint('Owned history opens at the latest twenty, explicitly prepends older text with stable scroll anchoring, and preserves the typed draft without turn, result-hydration, speech, or media-navigation side effects');
  checkpoint('A concurrent server turn makes the old page return 409; stale rows remain intact until explicit reload, which replaces them with a coherent new snapshot');

  // Reload under discovery-off capabilities to prove private history does not
  // depend on search and cannot fall through to the legacy v1 turn or voice APIs.
  await callCommand('discovery-off');
  assert.equal((await readCapabilities()).server_owned_turns,false);
  await page.reload();
  await page.locator('#grid .asset').first().waitFor();
  await page.locator('#memory-assistant').click();
  await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  await page.locator('#assistant-panel').evaluate(el=>{if(!el.open)el.open=true;});
  await page.locator('#assistant-private').waitFor({state:'visible'});
  await page.locator('#assistant-private').evaluate(el=>{el.open=true;});
  if(!await page.locator('#assistant-private-management').evaluate(el=>el.open))await page.locator('#assistant-private-management-toggle').click();
  await page.locator('#assistant-private-select').waitFor();
  await page.locator(`#assistant-private-select option[value="${historyThreadId}"]`).waitFor({state:'attached'});
  assert.match(await page.locator('#assistant-private-status').innerText(),/检索暂不可用|Search is unavailable/);
  const offlineRequestGetsBefore=browserRequests.filter(x=>x.method==='GET'&&x.path.startsWith(`${workspace}/threads/${historyThreadId}/requests/`)).length;
  const offlineV1PostsBefore=browserRequests.filter(x=>x.method==='POST'&&x.path.startsWith('/assistant/v1/')).length;
  const offlineSpeechBefore=await page.evaluate(()=>window.__phSpeechCalls);
  await page.locator('#assistant-private-select').selectOption(historyThreadId);
  await page.waitForFunction(()=>document.querySelectorAll('#assistant-turn-trail-list .assistant-turn-trail-entry').length===20);
  await trail.getByText('Synthetic concurrent question 46',{exact:true}).waitFor();
  assert.equal(browserRequests.filter(x=>x.method==='GET'&&x.path.startsWith(`${workspace}/threads/${historyThreadId}/requests/`)).length,offlineRequestGetsBefore,
    'engine-off history read skips latest-result hydration');
  // Engine-off hides/disables the search composer. Set its value in the DOM so
  // the submit guard is exercised directly without depending on a visible
  // search control in this state.
  await page.locator('#assistant-text').evaluate(el=>{el.value='must remain private while search is unavailable';el.dispatchEvent(new Event('input',{bubbles:true}));});
  const v1PostsBeforeSubmit=browserRequests.filter(x=>x.method==='POST'&&x.path.startsWith('/assistant/v1/')).length;
  await page.locator('#assistant-form').evaluate(form=>form.dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true})));
  await page.waitForFunction(()=>/检索暂不可用|Search is unavailable/.test(document.getElementById('assistant-status').textContent));
  assert.equal(browserRequests.filter(x=>x.method==='POST'&&x.path.startsWith('/assistant/v1/')).length,v1PostsBeforeSubmit,
    'engine-off private submission cannot use a legacy v1 endpoint');
  assert.equal(browserRequests.filter(x=>x.method==='POST'&&x.path.startsWith('/assistant/v1/')).length,offlineV1PostsBefore,
    'engine-off history creates no legacy requests');
  assert.equal(await page.locator('#assistant-voice-start').isDisabled(),true,'voice remains disabled without server-owned turns');
  assert.equal(await page.locator('#assistant-text').inputValue(),'must remain private while search is unavailable');
  assert.equal(await page.evaluate(()=>window.__phSpeechCalls),offlineSpeechBefore);
  checkpoint('With discovery disabled, owned history stays readable while latest request hydration, v1 submission, and voice remain unavailable');

  await callCommand('discovery-on');
  await page.reload();
  await page.locator('#grid .asset').first().waitFor();
  await page.locator('#memory-assistant').click();
  await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  await page.locator('#assistant-panel').evaluate(el=>{if(!el.open)el.open=true;});
  await page.locator('#assistant-private').waitFor({state:'visible'});
  await page.locator('#assistant-private').evaluate(el=>{el.open=true;});
  if(!await page.locator('#assistant-private-management').evaluate(el=>el.open))await page.locator('#assistant-private-management-toggle').click();
  await page.locator('#assistant-private-select').waitFor();
  await page.locator(`#assistant-private-select option[value="${threadId}"]`).waitFor({state:'attached'});
  await page.locator('#assistant-private-select').selectOption(threadId);
  await page.waitForFunction(id=>document.querySelector('#assistant-private-select')?.value===id,threadId);
  await openManagement();
  if(!await page.locator('#assistant-private .assistant-private-preferences').evaluate(el=>el.open))await page.locator('#assistant-private .assistant-private-preferences > summary').click();

  // Two-step delete keeps the thread until the explicit confirmation action.
  await page.locator('#assistant-private-delete').click();
  await page.locator('#assistant-private-delete-confirm').waitFor({state:'visible'});
  assert.equal(await page.locator('#assistant-private-select').inputValue(),threadId);
  const listBeforeDelete=browserRequests.filter(x=>x.method==='GET'&&x.path===`${workspace}/threads?library_id=family-a`).length;
  await page.locator('#assistant-private-delete-confirm').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(id=>!Array.from(document.querySelector('#assistant-private-select').options).some(o=>o.value===id),threadId);
  assert(browserRequests.some(x=>x.method==='DELETE'&&x.path===`${workspace}/threads/${threadId}`));
  assert(browserRequests.filter(x=>x.method==='GET'&&x.path===`${workspace}/threads?library_id=family-a`).length>=listBeforeDelete);
  checkpoint('Thread deletion requires a second keyboard-confirmed action');

  const compactDetail=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(`${workspace}/threads/${historyThreadId}?`));
  await page.locator('#assistant-private-select').selectOption(historyThreadId);await compactDetail;
  await page.waitForFunction(()=>!document.getElementById('assistant-private-management').open);
  assert.equal(await management.evaluate(el=>el.open),false,'selecting an active thread defaults to compact management');
  assert.match(await page.locator('#assistant-private-current-summary').textContent(),/46 条交流/,'the compact card summarizes the selected conversation history');
  await page.locator('#assistant-workspace-content').evaluate(node=>{node.scrollTop=0;});
  await page.setViewportSize({width:1280,height:900});
  const compactDesktop=path.join(artifacts,'assistant-private-management-compact-desktop-1280.png');await page.screenshot({path:compactDesktop,fullPage:false});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'compact private conversation fits at 390px with 150% text');
  const compactPhone=path.join(artifacts,'assistant-private-management-compact-phone-390-150.png');await page.screenshot({path:compactPhone,fullPage:false});
  await openManagement();
  await page.waitForFunction(()=>document.getElementById('assistant-private-management-toggle').textContent==='返回对话');
  const expandedLayout=await page.evaluate(()=>{const card=document.querySelector('.assistant-private'),details=document.querySelector('#assistant-private-management'),content=document.querySelector('.assistant-private-management-content');const box=node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};};return {card:box(card),details:box(details),content:box(content),viewport:innerWidth};});
  assert(expandedLayout.details.width>=expandedLayout.card.width-40,'expanded management uses the full private conversation card width');
  assert(expandedLayout.content.width>=expandedLayout.details.width-2,'expanded management controls occupy the full-width content column');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'expanded private management fits at 390px with 150% text');
  const expandedPhone=path.join(artifacts,'assistant-private-management-expanded-phone-390-150.png');await page.screenshot({path:expandedPhone,fullPage:false});
  console.log('PRIVATE_MANAGEMENT_SCREENSHOTS '+compactPhone+' '+expandedPhone);
  await managementToggle.click();assert.equal(await management.evaluate(el=>el.open),false,'expanded phone review can return to compact conversation view');
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});

  // Visual and keyboard checks at the requested viewports.
  await page.setViewportSize({width:1280,height:900});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'desktop UI has no horizontal overflow');
  await page.screenshot({path:path.join(artifacts,'assistant-workspace-desktop-1280.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  await openManagement();
  if(!await page.locator('#assistant-private .assistant-private-preferences').evaluate(el=>el.open))await page.locator('#assistant-private .assistant-private-preferences > summary').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'private workspace has no horizontal overflow at 390px with 150% root font size');
  assert(await workspacePanel.isVisible());
  for(const id of ['assistant-private-new','assistant-private-select','assistant-private-refresh','assistant-private-locale','assistant-private-reply-length']){
    const control=page.locator('#'+id);assert(await control.isVisible(),`${id} is reachable in the narrow viewport`);
    const role=await control.getAttribute('role'),name=await control.getAttribute('aria-label'),label=await control.getAttribute('aria-labelledby');
    assert(role||name||label||await control.evaluate(el=>!!(el.labels?.length||el.textContent.trim())),`${id} has an accessible name`);
  }
  await page.screenshot({path:path.join(artifacts,'assistant-workspace-mobile-390px-150pct.png'),fullPage:true});
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});

  // Inspect the actual centered dialog at each size. The pane controls live in
  // its scrolling content while the composer stays in the separate footer row.
  await page.setViewportSize({width:1280,height:900});
  await page.locator('#memory-assistant').scrollIntoViewIfNeeded();
  if(!await page.locator('#assistant-workspace-dialog').evaluate(el=>el.open))await page.locator('#memory-assistant').click();
  const dialog=page.locator('#assistant-workspace-dialog'),content=page.locator('#assistant-workspace-content'),footer=page.locator('#assistant-workspace-footer');
  await dialog.waitFor({state:'visible'});assert.equal(await dialog.evaluate(el=>el.open),true);
  assert.equal(await page.locator('#assistant-private').evaluate(el=>el.closest('#assistant-workspace-content')?.id),'assistant-workspace-content');
  const assertVisibleInWorkspace=async ids=>{
    for(const id of ids){
      if(['assistant-private-select','assistant-private-refresh'].includes(id)&&!await page.locator('#assistant-private-management').evaluate(el=>el.open))await page.locator('#assistant-private-management-toggle').click();
      const control=page.locator('#'+id);await control.scrollIntoViewIfNeeded();assert(await control.isVisible(),`${id} is visible after scrolling`);
      const measurement=await control.evaluate(el=>{const r=el.getBoundingClientRect(),c=document.getElementById('assistant-workspace-content').getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,contentTop:c.top,contentBottom:c.bottom,contentLeft:c.left,contentRight:c.right};});
      assert(measurement.top>=measurement.contentTop-1&&measurement.bottom<=measurement.contentBottom+1&&measurement.left>=measurement.contentLeft-1&&measurement.right<=measurement.contentRight+1,
        `${id} can be scrolled fully inside dialog content: ${JSON.stringify(measurement)}`);
    }
  };
  const assertDialogRows=async label=>{
    const geometry=await page.evaluate(()=>{
      const box=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
      return {width:innerWidth,height:innerHeight,dialog:box(document.getElementById('assistant-workspace-dialog')),
        content:box(document.getElementById('assistant-workspace-content')),footer:box(document.getElementById('assistant-workspace-footer')),
        composer:box(document.getElementById('assistant-text')),send:box(document.getElementById('assistant-send'))};
    });
    const {dialog:d,content:c,footer:f,composer:t,send:s,width,height}=geometry;
    assert(d.top>=-1&&d.left>=-1&&d.right<=width+1&&d.bottom<=height+1,`${label}: dialog fits viewport ${JSON.stringify(geometry)}`);
    assert(c.bottom<=f.top+1,`${label}: dialog content does not cover its footer ${JSON.stringify(geometry)}`);
    assert(f.top>=d.top&&f.bottom<=d.bottom+1&&t.top>=f.top&&t.bottom<=f.bottom+1&&s.top>=f.top&&s.bottom<=f.bottom+1,
      `${label}: composer and send button stay in visible footer ${JSON.stringify(geometry)}`);
    assert(await page.locator('#assistant-text').isVisible());assert(await page.locator('#assistant-send').isVisible());
  };
  await assertVisibleInWorkspace(['assistant-private-new','assistant-private-select','assistant-private-refresh']);
  const preferences=page.locator('#assistant-private .assistant-private-preferences');
  if(!await preferences.evaluate(el=>el.open))await preferences.locator(':scope > summary').click();
  await assertVisibleInWorkspace(['assistant-private-locale']);await assertDialogRows('desktop 1280px');
  await content.evaluate(el=>{el.scrollTop=0;});await page.screenshot({path:path.join(artifacts,'assistant-private-dialog-desktop.png'),fullPage:false});
  await page.setViewportSize({width:1440,height:980});await assertDialogRows('desktop 1440px');
  await content.evaluate(el=>{el.scrollTop=0;});await page.screenshot({path:path.join(artifacts,'assistant-private-dialog-desktop-1440.png'),fullPage:false});

  // A larger default font is a separate, layout-realistic stress case at the
  // 390 CSS-pixel phone width. It does not claim native browser zoom behavior.
  await page.evaluate(()=>{document.documentElement.style.zoom='';document.documentElement.style.fontSize='150%';});
  await page.setViewportSize({width:390,height:844});
  await assertVisibleInWorkspace(['assistant-private-new','assistant-private-select','assistant-private-refresh']);
  await page.locator('#assistant-text').scrollIntoViewIfNeeded();await page.locator('#assistant-send').scrollIntoViewIfNeeded();
  await assertDialogRows('390px with 150% root font size');
  await page.locator('#assistant-workspace-content').evaluate(el=>{el.scrollTop=0;});
  await page.screenshot({path:path.join(artifacts,'assistant-private-dialog-phone-390-css-150-text.png'),fullPage:false});
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});

  // Model a 390x844 physical phone view at 150% with its corresponding CSS
  // viewport and device scale factor, rather than applying CSS zoom to the app.
  phoneContext=await browser.newContext({viewport:{width:260,height:563},deviceScaleFactor:1.5,serviceWorkers:'block',storageState:await context.storageState()});
  await installSyntheticTransport(phoneContext);
  const phonePage=await phoneContext.newPage();phonePage.on('pageerror',error=>pageErrors.push(error.stack||error.message));
  await phonePage.goto('https://photohouse.test/ui');await phonePage.locator('#grid .asset').first().waitFor();
  await phonePage.locator('#memory-assistant').click();
  page=phonePage;
  const phoneDialog=page.locator('#assistant-workspace-dialog');
  await phoneDialog.waitFor({state:'visible'});assert.equal(await phoneDialog.evaluate(el=>el.open),true);
  assert.equal(await page.locator('#assistant-private').evaluate(el=>el.closest('#assistant-workspace-content')?.id),'assistant-workspace-content');
  await page.locator('#assistant-private').waitFor({state:'visible'});
  await assertVisibleInWorkspace(['assistant-private-new','assistant-private-select','assistant-private-refresh']);
  const phonePreferences=page.locator('#assistant-private .assistant-private-preferences');
  if(!await phonePreferences.evaluate(el=>el.open))await phonePreferences.locator(':scope > summary').click();
  await assertVisibleInWorkspace(['assistant-private-locale']);
  await assertVisibleInWorkspace(['assistant-private-reply-length']);
  await page.locator('#assistant-private-reply-length').evaluate(node=>node.scrollIntoView({block:'center'}));
  await page.screenshot({path:path.join(artifacts,'assistant-search-summary-length.png'),animations:'disabled'});
  await page.locator('#assistant-text').scrollIntoViewIfNeeded();await page.locator('#assistant-send').scrollIntoViewIfNeeded();
  await assertDialogRows('260x563 CSS viewport at device scale 1.5');
  await page.locator('#assistant-private-select').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'assistant-private-dialog-phone150.png'),fullPage:false,scale:'device'});
  const phoneScreenshot=fs.readFileSync(path.join(artifacts,'assistant-private-dialog-phone150.png'));
  assert.equal(phoneScreenshot.readUInt32BE(16),390,'150% phone screenshot is 390 physical pixels wide');
  assert.equal(phoneScreenshot.readUInt32BE(20),845,'Chromium device-scale screenshot captures the 563 CSS-pixel height');
  assert.deepEqual(pageErrors,[]);assert.deepEqual(blockedOrigins,[],'all browser requests use the synthetic photohouse.test origin');
  checkpoint('Centered dialog screenshots confirm scrollable workspace controls and an unobstructed composer footer at desktop and a 260x563 CSS viewport rendered at device scale 1.5');
  checkpoint('Desktop and 390px with 150% root font size render without horizontal overflow; the focused phone dialog uses 260x563 CSS pixels at device scale 1.5; controls have accessible names and no page errors');

  // A completed, real private v2 search exposes refinements that only fill a
  // draft. Keep this isolated after the existing revision/history assertions.
  page=desktopPage;await page.setViewportSize({width:1280,height:900});
  const beforeRefinementThread=await page.locator('#assistant-private-select').inputValue();
  await page.locator('#assistant-private-new').click();
  await page.waitForFunction(previous=>{const value=document.getElementById('assistant-private-select')?.value;return !!value&&value!==previous;},beforeRefinementThread);
  const refinementThreadId=await page.locator('#assistant-private-select').inputValue();
  await page.locator('#assistant-text').fill('找照片');const turnsBeforeRefinements=turns().length;
  const initialRefinementResponse=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/threads/${refinementThreadId}/turns`)&&response.status()===200);
  await page.locator('#assistant-send').click();await initialRefinementResponse;await page.waitForFunction(()=>document.querySelector('#assistant-reply').textContent.length>0);
  await page.waitForFunction(()=>document.querySelector('#assistant-private-status').textContent.length>0);
  const refinementResult=turns().at(-1).response?.result;
  assert([2,3].includes(refinementResult?.version),'the authorized private search fixture returns a negotiated v2/v3 result');
  assert.equal(refinementResult.kind,'results');assert(refinementResult.context,'refinement controls require a current search context');
  const refinementControls=page.locator('#assistant-search-refinements');await refinementControls.waitFor({state:'visible'});
  assert.deepEqual(refinementResult.filters.media,['image']);
  assert.equal(await refinementControls.getByRole('button',{name:'只看照片'}).count(),0,'the active type is already in the filter summary');
  for(const label of ['不限类型','只看视频','更改月份'])assert.equal(await refinementControls.getByRole('button',{name:label}).isVisible(),true,`${label} appears after a completed private search`);
  assert.equal(await refinementControls.getByRole('button',{name:'不限日期',exact:true}).count(),0);
  const completedTurnCount=turns().length;assert.equal(completedTurnCount,turnsBeforeRefinements+1,'the base query adds one result turn');
  await refinementControls.getByRole('button',{name:'更改月份'}).click();
  const monthInput=page.locator('#assistant-refine-month');assert.equal(await monthInput.isVisible(),true,'Change month opens the month picker');
  await monthInput.fill('2025-09');await page.locator('#assistant-text').fill('保留这段草稿');
  await refinementControls.getByRole('button',{name:'使用这个月份'}).click();
  assert.equal(await page.locator('#assistant-text').inputValue(),'保留这段草稿','month refinement never overwrites a nonempty draft');
  assert.equal(turns().length,completedTurnCount,'opening the picker and protecting a draft send no search');
  await page.locator('#assistant-text').fill('');await refinementControls.getByRole('button',{name:'使用这个月份'}).click();
  assert.equal(await page.locator('#assistant-text').inputValue(),'只看2025年9月','September 2025 is placed in the composer as an editable refinement');
  assert.equal(turns().length,completedTurnCount,'preparing the month refinement sends no search');
  await refinementControls.scrollIntoViewIfNeeded();
  const assertRefinementsUncovered=async label=>{
    const layout=await page.evaluate(()=>{const card=document.querySelector('#assistant-search-refinements').getBoundingClientRect(),content=document.querySelector('#assistant-workspace-content').getBoundingClientRect(),footer=document.querySelector('#assistant-workspace-footer').getBoundingClientRect();return {card:{top:card.top,bottom:card.bottom,left:card.left,right:card.right},content:{top:content.top,bottom:content.bottom},footer:{top:footer.top,bottom:footer.bottom},viewport:{width:innerWidth,height:innerHeight},scrollWidth:document.documentElement.scrollWidth};});
    assert(layout.card.top>=layout.content.top-1&&layout.card.bottom<=layout.footer.top+1,`${label}: refinement controls are fully above the sticky composer ${JSON.stringify(layout)}`);
    assert(layout.card.left>=0&&layout.card.right<=layout.viewport.width+1&&layout.scrollWidth<=layout.viewport.width,`${label}: refinement controls fit horizontally ${JSON.stringify(layout)}`);
  };
  await assertRefinementsUncovered('desktop 1280px');
  const refinementDesktop=path.join(artifacts,'assistant-search-refinements-desktop-1280.png');await page.screenshot({path:refinementDesktop,fullPage:false});
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'refinement controls fit at 390px with 150% text');
  await refinementControls.scrollIntoViewIfNeeded();await assertRefinementsUncovered('390px with 150% text');
  for(const label of ['不限类型','只看视频','更改月份','使用这个月份'])assert.equal(await refinementControls.getByRole('button',{name:label}).isVisible(),true,`${label} stays visible on mobile`);
  const refinementPhone=path.join(artifacts,'assistant-search-refinements-phone-390-150.png');await page.screenshot({path:refinementPhone,fullPage:false});
  await page.evaluate(()=>{document.documentElement.style.fontSize='';});await page.setViewportSize({width:1280,height:900});
  const explicitRefinementResponse=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/threads/${refinementThreadId}/turns`)&&response.status()===200);
  await page.locator('#assistant-send').click();await explicitRefinementResponse;
  await page.waitForFunction(()=>document.getElementById('assistant-private-status').textContent.length>0&&document.getElementById('assistant-text').value==='');
  assert.equal(turns().length,completedTurnCount+1,'only the explicit Send submits the prepared refinement');
  assert.equal(JSON.parse(turns().at(-1).body).text,'只看2025年9月');
  const finalRefinements=page.locator('#assistant-search-refinements');await finalRefinements.waitFor({state:'visible'});
  const dated=turns().at(-1).response.result;
  assert.deepEqual(dated.filters.date,{from:'2025-09-01',to:'2025-09-30'});
  await finalRefinements.getByRole('button',{name:'不限日期',exact:true}).press('Enter');
  assert.equal(await page.locator('#assistant-text').inputValue(),'不限日期');
  assert.equal(turns().length,completedTurnCount+1);
  const clearDateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&
    response.url().includes(`/threads/${refinementThreadId}/turns`)&&response.status()===200);
  await page.locator('#assistant-send').click();await clearDateResponse;
  await page.waitForFunction(()=>document.getElementById('assistant-text').value==='');
  assert.equal(turns().length,completedTurnCount+2);
  const {date,...otherFilters}=dated.filters;
  assert.deepEqual(turns().at(-1).response.result.filters,otherFilters);
  await finalRefinements.waitFor({state:'visible'});
  await finalRefinements.getByRole('button',{name:'不限日期',exact:true}).waitFor({state:'detached'});
  assert.equal(await finalRefinements.getByRole('button',{name:'不限日期',exact:true}).count(),0);
  checkpoint('Private Search date changes and removal preserve other filters and require explicit Send');

  const held=await rpc({command:'hold-private-turn',thread_id:refinementThreadId});
  const requestCount=browserRequests.length;
  await page.reload();
  await page.locator('#grid .asset').first().waitFor();
  await page.locator('#memory-assistant').click();
  const continueLatest=page.getByRole('button',{name:'继续上次对话',exact:true});
  await continueLatest.waitFor();
  assert.equal(requests('GET',`${workspace}/threads/${refinementThreadId}?`).filter(
    req=>browserRequests.indexOf(req)>=requestCount).length,0,'opening the assistant does not select a thread');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
  await continueLatest.scrollIntoViewIfNeeded();
  assert(await continueLatest.evaluate(el=>el.getBoundingClientRect().height>=44&&el.scrollWidth<=el.clientWidth));
  await page.screenshot({path:path.join(artifacts,'assistant-continue-latest-phone-zh-150.png')});
  await continueLatest.press('Enter');
  const submittedCard=page.locator('#assistant-private-submitted');
  await submittedCard.waitFor();
  assert.equal(await continueLatest.isVisible(),false);
  assert.equal(await page.locator('#assistant-private-select').inputValue(),refinementThreadId);
  assert.equal(await page.locator('#assistant-private-submitted-text').textContent(),'只看河边的照片，再看看有哪些是傍晚拍的。');
  assert.equal(await page.locator('#assistant-text').inputValue(),'');
  assert.equal(await page.locator('#assistant-send').isDisabled(),true);
  assert.equal(await page.locator('#assistant-search-refinements').count(),0);
  const pendingPath=`${workspace}/threads/${refinementThreadId}/requests/${held.request_id}?library_id=family-a`;
  assert.equal(requests('GET',pendingPath).length,0,'reopening does not automatically check the pending result');
  await submittedCard.scrollIntoViewIfNeeded();
  assert(await submittedCard.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.screenshot({path:path.join(artifacts,'assistant-submitted-request-phone-zh-150.png')});
  const recoverReopened=page.locator('#assistant-private-recover');
  assert.equal(await recoverReopened.evaluate(el=>el===document.activeElement),true);
  assert.equal(await recoverReopened.textContent(),'查看处理结果');
  const stillPending=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes(pendingPath));
  await recoverReopened.press('Enter');await stillPending;
  await page.waitForFunction(()=>!document.getElementById('assistant-private-recover').disabled);
  assert.equal(await submittedCard.isVisible(),true);
  assert.equal((await rpc({command:'complete-held-private-turn'})).status,'completed');
  const discardReply=page.getByRole('button',{name:'丢弃待处理回复',exact:true});
  const discardRace=`${workspace}/threads/${refinementThreadId}/requests/${held.request_id}/discard`;
  await discardReply.press('Enter');
  await page.locator('#assistant-private-status').getByText('请求已结束。请查看处理结果。',{exact:true}).waitFor();
  assert.equal(await submittedCard.isVisible(),true);
  assert.equal(requests('POST',discardRace).at(-1).response.discarded,false);
  await recoverReopened.press('Enter');
  await submittedCard.waitFor({state:'hidden'});
  await page.getByText('合成的已完成回复。',{exact:true}).first().waitFor();
  assert.equal(await page.locator('#assistant-private-submitted-text').textContent(),'');
  assert.equal(await page.locator('#assistant-text').inputValue(),'');
  assert.equal(requests('GET',pendingPath).length,2);
  assert(browserRequests.slice(requestCount).every(req=>['GET','HEAD'].includes(req.method)||req.path===discardRace));
  assert.equal(await page.evaluate(()=>window.__phSpeechCalls),0);
  assert.equal(await page.evaluate(()=>Object.values(sessionStorage).some(value=>value.includes('只看河边的照片'))),false);
  checkpoint('Continue last conversation opens the current owned request on demand; explicit checks recover the reply without replay or speech');

  const secondPending=await rpc({command:'hold-private-turn',thread_id:refinementThreadId});
  await openManagement();
  await page.locator('#assistant-private-select').selectOption('');
  await page.locator('#assistant-private-select').selectOption(refinementThreadId);
  await discardReply.waitFor();
  assert(await discardReply.evaluate(el=>el.getBoundingClientRect().height>=44&&el.scrollWidth<=el.clientWidth));
  await discardReply.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'assistant-discard-reply-phone-zh-150.png')});
  const discardPath=`${workspace}/threads/${refinementThreadId}/requests/${secondPending.request_id}/discard`;
  const beforeDiscard=turns().length;
  await discardReply.press('Enter');
  await page.locator('#assistant-private-status').getByText('已丢弃回复。此前的对话已保留。',{exact:true}).waitFor();
  assert.equal(await submittedCard.isVisible(),false);
  assert.equal(await page.locator('#assistant-private-select').inputValue(),refinementThreadId);
  assert.equal(await page.locator('#assistant-turn-trail').getByText('合成的已完成回复。',{exact:true}).count(),1);
  assert.equal(await page.locator('#assistant-text').evaluate(el=>el===document.activeElement),true);
  assert.equal(requests('POST',discardPath).at(-1).response.discarded,true);
  assert.equal((await rpc({command:'complete-held-private-turn'})).status,'interrupted');
  assert.equal(turns().length,beforeDiscard);
  checkpoint('Discarding a pending reply keeps the thread and blocks late completion; a reply that already completed is recoverable');

  const archived=await rpc({command:'seed-thread-pages'});
  await openManagement();
  await page.locator('#assistant-private-refresh').click();
  const earlier=page.locator('#assistant-private-older-threads'),newer=page.locator('#assistant-private-newer-threads');
  const picker=page.locator('#assistant-private-select'),pageLabel=page.locator('#assistant-private-thread-page');
  await earlier.waitFor({state:'visible'});
  assert.equal(await picker.locator('option').filter({hasText:'较早的合成对话'}).count(),0);
  const beforePaging=turns().length;
  const threadQuery=page.locator('#assistant-private-thread-query');
  const threadQueryStatus=page.locator('#assistant-private-thread-search-status');
  const threadSearches=()=>browserRequests.filter(item=>item.path.startsWith('/assistant/workspace/v1/thread-search'));
  await threadQuery.fill('没有匹配的合成关键词');
  assert.equal(threadSearches().length,0,'typing does not send a private conversation query');
  await threadQuery.press('Enter');
  await threadQueryStatus.getByText('没有匹配的对话',{exact:true}).waitFor();
  assert.equal(await picker.inputValue(),refinementThreadId);
  await threadQuery.fill('较早的合成');await threadQuery.press('Enter');
  await page.locator('#assistant-private-thread-search-status[data-match="exact"]').waitFor();
  assert.match(await threadQueryStatus.innerText(),/此页匹配 1 段对话/);
  assert.equal(await picker.locator(`option[value="${archived.thread_id}"]`).count(),1);
  assert.equal(await picker.inputValue(),refinementThreadId,'label search keeps the current conversation selected');
  assert.equal(turns().length,beforePaging);
  assert.deepEqual(threadSearches().map(item=>[item.method,item.path,JSON.parse(item.body).query]),[
    ['POST','/assistant/workspace/v1/thread-search','没有匹配的合成关键词'],
    ['POST','/assistant/workspace/v1/thread-search','较早的合成']]);
  const labelSearch=page.locator('#assistant-private-thread-search');
  assert(await labelSearch.evaluate(el=>el.scrollWidth<=el.clientWidth),'label search fits in the mobile conversation panel');
  await labelSearch.scrollIntoViewIfNeeded();
  await labelSearch.screenshot({path:path.join(artifacts,'assistant-find-older-conversation-mobile-zh.png')});
  await page.locator('#assistant-private-thread-clear').click();await earlier.waitFor({state:'visible'});
  assert.equal(await threadQuery.inputValue(),'');
  assert.equal(await picker.locator(`option[value="${archived.thread_id}"]`).count(),0);
  checkpoint('Private label search finds an older conversation beyond the initial page without sending a turn or changing the active thread');
  await earlier.press('Enter');
  await pageLabel.getByText('第 2 页',{exact:true}).waitFor();
  assert.equal(await picker.inputValue(),refinementThreadId,'browsing keeps the active conversation');
  await page.waitForFunction(()=>document.activeElement?.id==='assistant-private-select');
  assert((await picker.locator('option').allTextContents()).some(text=>text.includes('较早的合成对话')));
  await page.locator('#assistant-private-thread-pages').scrollIntoViewIfNeeded();
  assert(await page.locator('#assistant-private-thread-pages').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.screenshot({path:path.join(artifacts,'assistant-older-conversations-phone-zh-150.png')});
  await picker.selectOption(archived.thread_id);
  await page.locator('#assistant-turn-trail').getByText('已从较早的对话恢复文字。',{exact:true}).waitFor();
  await openManagement();
  await newer.click();
  await pageLabel.getByText('第 1 页',{exact:true}).waitFor();
  assert.equal(await picker.inputValue(),archived.thread_id,'going back keeps the reopened conversation');
  const pickerTyping=await page.evaluate(()=>{
    const picker=document.getElementById('assistant-private-select');
    const composer=document.getElementById('assistant-text');
    const options=[...picker.options],originalDraft=composer.value;
    const observer=new MutationObserver(()=>{});
    observer.observe(picker,{childList:true});
    const started=performance.now();
    for(let step=0;step<24;step++){
      composer.value='Synthetic draft '+step;
      composer.dispatchEvent(new Event('input',{bubbles:true}));
    }
    composer.value=originalDraft;
    composer.dispatchEvent(new Event('input',{bubbles:true}));
    const elapsed_ms=performance.now()-started,mutations=observer.takeRecords().length;
    observer.disconnect();
    return {options:options.length,mutations,retained:options.filter((node,index)=>picker.options[index]===node).length,elapsed_ms};
  });
  console.log('PICKER_TYPING '+JSON.stringify(pickerTyping));
  assert(pickerTyping.options>=51,'the measurement covers a full private conversation page');
  assert.equal(pickerTyping.mutations,0,'typing leaves the unchanged conversation picker intact');
  assert.equal(pickerTyping.retained,pickerTyping.options);
  assert.equal(turns().length,beforePaging,'listing and reopening older threads submits no turn');
  checkpoint('Earlier conversations remain reachable from the private picker after the first 50');

  await threadQuery.fill('合成：清理未提交的对话搜索');
  await page.locator('#assistant-workspace-lock').click();await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('#assistant-search-refinements').count(),0,'logout removes account-scoped refinement controls');
  assert.equal(await page.locator('#assistant-private-submitted-text').textContent(),'');
  assert.equal(await pageLabel.textContent(),'','logout clears the conversation page');
  assert.equal(await picker.locator('option').count(),1,'logout clears cached private conversation labels');
  assert.equal(await threadQuery.inputValue(),'','logout clears unsent private label search text');
  checkpoint('Logout clears protected recovery content and refinement controls');
  console.log('REFINEMENT_SCREENSHOTS '+refinementDesktop+' '+refinementPhone);

  fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify({checkpoints,requests:browserRequests.map(x=>({method:x.method,path:x.path})),pageErrors,syntheticBackend:true,transport:'Chromium requests intercepted and fulfilled through an in-process ASGI TestClient; only photohouse.test is allowed; no external network'},null,2));
  console.log(`Assistant private workspace browser checks: ${checkpoints.length} passed. Artifacts: ${artifacts}`);
})().catch(async error=>{
  let uiState=null;try{uiState=await page?.evaluate(()=>({privateHidden:document.getElementById('assistant-private')?.hidden,
    privateStatusLength:document.getElementById('assistant-private-status')?.textContent.length,
    privateModule:typeof window.PhotoHousePrivateAssistant,
    sendDisabled:document.getElementById('assistant-send')?.disabled,textDisabled:document.getElementById('assistant-text')?.disabled,
    newDisabled:document.getElementById('assistant-private-new')?.disabled,scopeStatusLength:document.getElementById('assistant-status')?.textContent.length,
    authenticated:!document.getElementById('auth')?.checkVisibility()}));}catch{}
  console.error('BROWSER_DIAGNOSTICS '+JSON.stringify({requests:browserRequests.map(x=>({method:x.method,path:x.path,status:x.status,
    error:x.response?.error,detail:x.response?.detail,server_owned_turns:x.response?.server_owned_turns})),uiState,pageErrors}));
  console.error(error.stack||error);process.exitCode=1;
}).finally(async()=>{
  try{releaseHeldTurn?.();}catch(_){}
  try{await phoneContext?.close();}catch(_){}try{await context?.close();}catch(_){}try{await browser?.close();}catch(_){}
  try{bridge.stdin.write(JSON.stringify({command:'quit'})+'\n');bridge.stdin.end();}catch(_){}
});
