/* Generated browser journey for assistant result selection and story handoff. */
'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const webkit=process.argv.includes('--webkit');
const engine=require(process.env.PLAYWRIGHT_MODULE||process.env.PLAYWRIGHT_MODULE_PATH||'playwright-core')[webkit?'webkit':'chromium'];
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-story-selection-'));
fs.mkdirSync(artifacts,{recursive:true});console.log('ARTIFACTS_DIR '+artifacts);
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'../.venv/bin/python'),[path.join(__dirname,'assistant_story_selection_browser_bridge.py')],{
  cwd:root,env:{...process.env,PH_SCENE_FIXTURE:'1',PH_SCENE_PAGES:'1',PH_JOIN_SELECTED_STORY:process.env.PH_JOIN_SELECTED_STORY||'0'},stdio:['pipe','pipe','pipe']});
const joinedStory=process.env.PH_JOIN_SELECTED_STORY==='1';
const voiceSearch=process.env.PH_JOIN_VOICE_SEARCH==='1';
const resident=process.env.PH_JUDE_QWEN_MEMORY==='1';
const crossSearch=process.env.PH_CROSS_SEARCH==='1';
const threadCapacity=process.env.PH_THREAD_CAP_CHECK==='1';
assert([joinedStory,voiceSearch,threadCapacity].filter(Boolean).length<=1,'select one generated journey per run');
const bridgeClosed=new Promise(resolve=>bridge.once('close',resolve));
let serial=0,readyResolve,readyReject;const pending=new Map();
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
bridge.stderr.on('data',chunk=>process.stderr.write(chunk));
createInterface({input:bridge.stdout}).on('line',line=>{const value=JSON.parse(line);if(value.ready){readyResolve();return;}const call=pending.get(value.id);if(call){pending.delete(value.id);call.resolve(value);}});
bridge.on('exit',code=>{if(code){readyReject(new Error(`Synthetic bridge exited (${code})`));for(const call of pending.values())call.reject(new Error('Synthetic bridge exited'));}});
const rpc=message=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...message,id})+'\n');});
const requests=[],blocked=[],errors=[],checks=[];
const startedAt=Date.now();
let failNextFreshCheck=null,holdFreshCheck=null,arriveFreshCheck=null,releaseFreshCheck=null,settleHeldFreshCheck=null;
let holdStoryPreview=null,arriveStoryPreview=null,releaseStoryPreview=null,settleHeldStoryPreview=null;
let holdResultAvailability=null;
let failNextFrameEdit=false;
const pass=name=>{checks.push(name);console.log('PASS '+name);};
const responseBody=response=>JSON.parse(Buffer.from(response.body,'base64').toString());
const freshReadPath=value=>/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/current-result(?:\?|$)/.test(value);
const storyPreviewPath=value=>/\/story-workspace\/preview(?:\?|$)/.test(value);
const memoryStoryPath=value=>/\/memory-stories(?:\?|$)/.test(value);
let browser,context,page;
function phoneChatMetrics(){
  const get=key=>document.getElementById('assistant-'+key);
  const box=el=>el.getBoundingClientRect();
  const dialog=get('workspace-dialog'),pane=get('workspace-content');
  const actions=['workspace-lock','workspace-close','voice-start','text','mic','clear','send'];
  const unreachable=actions.filter(key=>{
    const el=get(key),r=box(el);
    return r.width<44||r.height<44||r.left < -1||r.right>innerWidth+1||r.top < -1||r.bottom>innerHeight+1||
      !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  });
  const unreadable=['workspace-title','workspace-library','voice-session-status','voice-mic-state'].filter(key=>{
    const el=get(key),r=box(el);
    return !el.innerText.trim()||!r.height||el.clientWidth+1<el.scrollWidth||r.left < -1||r.right>innerWidth+1;
  });
  const height=key=>Math.round(box(dialog.querySelector('.assistant-workspace-'+key)).height);
  return {width:innerWidth,font:getComputedStyle(document.documentElement).fontSize,
    header:height('header'),voice:height('voice'),conversation:height('content'),composer:height('footer'),
    overflows:[dialog,pane,get('form')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.id),
    outerScroll:dialog.scrollHeight-dialog.clientHeight,unreachable,unreadable};
}
async function checkStripTargets(width,withDate,withPicks=false){
  const expected=['assistant-filter-jump'];
  if(withDate)expected.push('assistant-date-followup');
  if(withPicks)expected.push('assistant-picks-jump');
  expected.push('assistant-strip-back','assistant-strip-forward');
  // The date shortcut is conditional. Check exactly which targets are
  // visible before measuring them, so a missing button cannot pass.
  const tools=await page.locator('#assistant-strip-tools button:visible').evaluateAll(items=>items.map(el=>{
    const r=el.getBoundingClientRect();
    return {id:el.id,left:r.left,right:r.right,width:r.width,height:r.height};
  }));
  assert.deepEqual(tools.map(r=>r.id),expected);
  assert(tools.every(r=>r.left>=0&&r.right<=width+1&&r.width>=44&&r.height>=44),JSON.stringify({width,tools}));
}
(async()=>{
  await ready;
  browser=await engine.launch({headless:true,
    ...(!webkit&&process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),
    args:webkit?[]:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});context.setDefaultTimeout(15000);
  if(voiceSearch)await context.addInitScript(require('./assistant_voice_device.cjs'));
  // WebKit's intercepted request omits Blob POST data. Forward the exact
  // generated WAV bytes with the original headers, abort signal and parent.
  if(webkit&&voiceSearch)await context.addInitScript(()=>{
    const send=window.fetch.bind(window);
    window.fetch=async(path,options)=>{
      if(path==='/assistant/v1/transcribe'&&options?.method==='POST'&&options.body instanceof Blob)
        return send(path,{...options,body:await options.body.arrayBuffer()});
      return send(path,options);
    };
  });
  let sessionCookie,refuseNextPick=false,holdChatResult;
  let releaseHeader;
  const headerReady=new Promise(resolve=>{releaseHeader=resolve;});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!=='https://photohouse.test'){blocked.push(url.origin);await route.abort();return;}
    // WebKit also intercepts the browser's own preview and reply audio URLs.
    if(url.protocol==='blob:')return route.continue();
    const entry={method:req.method(),path:url.pathname+url.search,body:req.postData()||''};requests.push(entry);
    if(url.pathname==='/assistant/v1/capabilities')await headerReady;
    if(holdResultAvailability&&req.method()==='GET'&&url.pathname==='/assistant/workspace/v1/result-page-capabilities'){
      const gate=holdResultAvailability;holdResultAvailability=null;gate.arrive?.();await gate.wait;
    }
    const isFreshReceipt=req.method()==='GET'&&freshReadPath(url.pathname+url.search);
    if(isFreshReceipt&&failNextFreshCheck){
      const status=failNextFreshCheck;failNextFreshCheck=null;await route.fulfill({status,contentType:'application/json',body:'{"detail":"synthetic fresh authorization denied"}'});return;
    }
    if(isFreshReceipt&&holdFreshCheck){
      const gate=holdFreshCheck;holdFreshCheck=null;arriveFreshCheck();await gate;
    }
    const isStoryPreview=req.method()==='POST'&&url.pathname==='/story-workspace/preview';
    if(refuseNextPick&&url.pathname.endsWith('/result-pages')){
      refuseNextPick=false;entry.status=503;
      await route.fulfill({status:503,contentType:'application/json',body:'{"detail":"synthetic busy page"}'});return;
    }
    if(isStoryPreview&&failNextFrameEdit){
      failNextFrameEdit=false;entry.status=503;await route.fulfill({status:503,contentType:'application/json',body:'{"detail":"synthetic frame preview failure"}'});return;
    }
    if(isStoryPreview&&holdStoryPreview){
      const gate=holdStoryPreview;holdStoryPreview=null;arriveStoryPreview();await gate;
    }
    const headers={...await req.allHeaders()};delete headers['content-length'];if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    // Keep this disposable login inside the bridge when WebKit omits
    // managed cookies. The ASGI app still authenticates every request.
    if(webkit&&!headers.cookie&&sessionCookie)headers.cookie=sessionCookie;
    if(voiceSearch){
      entry.id=headers['x-photohouse-request-id'];
      entry.parent=headers['x-photohouse-parent-request-id'];
    }
    const sentAt=performance.now();
    const response=await rpc({method:req.method(),path:entry.path,headers,body:(req.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    entry.status=response.status;try{entry.response=responseBody(response);}catch{}
    if(holdChatResult?.path.test(entry.path)){
      const gate=holdChatResult;holdChatResult=null;gate.arrive(response.status);await gate.wait;
    }
    if(resident&&entry.path.endsWith('/thread-search')){
      entry.vectorRequest=headers['x-photohouse-question-vectors'];
      entry.vectorReply=response.headers['x-photohouse-question-vectors'];
      entry.lookupMs=Math.round(performance.now()-sentAt);
      console.log('Local recall',response.status,entry.response?.recall,
        entry.vectorRequest,entry.vectorReply,entry.lookupMs,'ms');
    }
    if(webkit&&response.headers['set-cookie']){
      if(url.pathname==='/auth/login'&&response.status===200)sessionCookie=response.headers['set-cookie'].split(';')[0];
      if(/Max-Age=0/i.test(response.headers['set-cookie']))sessionCookie=null;
    }
    const out={...response.headers};delete out['content-length'];delete out['content-encoding'];
    try{await route.fulfill({status:response.status,headers:out,body:Buffer.from(response.body,'base64')});}
    catch(error){if(!/closed|handled|cancel|Invalid InterceptionId/.test(error.message))throw error;}
    finally{
      if(isFreshReceipt&&settleHeldFreshCheck){const settle=settleHeldFreshCheck;settleHeldFreshCheck=null;settle();}
      if(isStoryPreview&&settleHeldStoryPreview){const settle=settleHeldStoryPreview;settleHeldStoryPreview=null;settle();}
    }
  });
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack||error.message));
  await page.goto('https://photohouse.test/ui');
  if(process.env.PH_JUDE_MEMORY==='1')assert(!requests.some(r=>/\/ui\/voice-(?:session-control|turn-timing)\.js/.test(r.path)));
  if(voiceSearch&&crossSearch)await page.locator('#language').click();
  await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();
  await page.locator('[href="#assistant-panel"]').first().click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  // The optional voice row can arrive after the private controls. The
  // button used to move out from under a finger while it was pressed.
  const start=page.locator('#assistant-private-new.assistant-private-start--empty');
  try{
    await start.waitFor({state:'visible'});
    assert(await start.isDisabled(),'wait for the header to settle before making New conversation tappable');
    assert(!await page.locator('#assistant-private-management-toggle').isVisible(),
      'the conversation picker must not be a moving tap target while the voice header loads');
  }finally{releaseHeader();}
  await page.locator('#assistant-private-new.assistant-private-start--empty:enabled').click();
  await page.waitForFunction(()=>document.querySelector('#assistant-private-select')?.value&&!document.querySelector('#assistant-private-new').disabled);
  assert.equal(requests.filter(item=>item.method==='POST'&&item.path.split('?')[0]==='/assistant/workspace/v1/threads').length,1);
  const turnPosts=()=>requests.filter(item=>item.method==='POST'&&/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/turns$/.test(item.path));
  const search=async text=>{const before=turnPosts().length;if(await page.locator('#assistant-scene').evaluate(node=>node.open)&&await page.locator('#assistant-scene-back').isVisible())await page.locator('#assistant-scene-back').click();await page.locator('#assistant-text').fill(text);await page.locator('#assistant-send').click();await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);assert.equal(turnPosts().length,before+1);};
  const picks=()=>page.locator('.assistant-result .assistant-story-pick');
  const pickIds=()=>picks().evaluateAll(nodes=>nodes.map(node=>node.value));
  const selectedIds=()=>page.locator('#assistant-story-selected-list [data-asset-id]').evaluateAll(nodes=>nodes.map(node=>node.dataset.assetId));
  const count=()=>page.locator('#assistant-story-selection-count').innerText();
  const resultCards=page.locator('#assistant-results .assistant-result');
  const settleLayout=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const hideExisting=page.locator('#assistant-story-hide-existing');
  const keepSearching=page.locator('#assistant-add-keep-searching');
  const saveAndReopen=async({order,kinds,title,note,name})=>{
    const saves=()=>requests.filter(r=>r.method==='POST'&&memoryStoryPath(r.path));
    const ids=await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(n=>n.value));
    assert.deepEqual(ids,order);
    await page.locator('#story-workspace-title').fill(title);
    const arrange=page.locator('#story-build'),advance=page.locator('#story-guide-next');
    await (await arrange.isVisible()?arrange:advance).click();
    await page.locator('.story-chapter-card textarea[maxlength="6000"]').first().fill(note);
    assert.equal(saves().length,0,'no save until the author chooses to save');
    const save=page.locator('#story-save-memory');
    if(!await save.isVisible())await advance.click();
    assert.equal(saves().length,0);
    await save.click();
    await page.waitForFunction(()=>/Saved in this library|已保存/.test(document.querySelector('#story-workspace-status')?.textContent||''));
    assert.equal(saves().length,1);
    const saved=saves()[0].response;
    assert(saved.id);
    assert.deepEqual(saved.items.map(i=>i.id),order);
    assert.deepEqual(saved.chapters.flatMap(c=>c.asset_ids),order);
    assert.equal(saved.chapters[0].narration,note);
    await reopenSaved(saved,{order,kinds,title,note,name});
    assert.equal(saves().length,1);
    return saved;
  };
  const checkReaderChoice=async()=>{
    await settleLayout();
    const positions=await page.locator('#story-reader').evaluate(reader=>{
      const box=reader.getBoundingClientRect(),media=reader.querySelector('#story-reader-stage').getBoundingClientRect();
      const focused=document.activeElement.getBoundingClientRect();
      return {visible:media.top>=box.top-1&&media.bottom<=box.bottom+1,
        focus:reader.contains(document.activeElement)&&focused.top>=box.top-1&&focused.bottom<=box.bottom+1};
    });
    assert.deepEqual(positions,{visible:true,focus:true},'chapter navigation reveals the new frame and keeps focus visible');
  };
  const reopenSaved=async(saved,{order,kinds,title,note,name,chapter=0})=>{
    await page.locator('#story-workspace-close').click();
    const from=requests.length;
    await page.reload();
    await page.locator('#grid .asset').first().waitFor();
    if(await page.locator('#assistant-workspace-dialog').isVisible())await page.locator('#assistant-workspace-close').click();
    const card=page.locator('#saved-memory-list .saved-memory-card').filter({hasText:title});
    await card.locator('button').first().click();
    const reader=page.locator('#story-reader');
    await reader.waitFor({state:'visible'});
    const reopened=requests.slice(from).find(r=>{
      const url=new URL(r.path,'https://photohouse.test');
      return r.method==='GET'&&r.status===200&&url.pathname==='/memory-stories/'+saved.id&&url.searchParams.get('source_review')==='1';
    });
    assert(reopened,'reader fetches the saved story again after a full reload');
    assert.equal(reopened.response.id,saved.id);
    assert.equal(reopened.response.revision,saved.revision);
    assert.equal(reopened.response.title,title);
    assert.deepEqual(reopened.response.items.map(i=>i.id),saved.items.map(i=>i.id));
    assert.deepEqual(reopened.response.chapters,saved.chapters);
    assert.deepEqual(reopened.response.chapters[chapter].asset_ids,order);
    assert.equal(reopened.response.chapters[chapter].narration,note);
    if(chapter)await reader.locator('#story-reader-chapters button').nth(chapter).click();
    assert((await reader.innerText()).includes(note),'the reader shows the authored text');
    const frames=reader.locator('#story-reader-frames button');
    assert.deepEqual(await frames.evaluateAll(nodes=>nodes.map(n=>n.dataset.assetId)),order);
    assert.deepEqual(await frames.evaluateAll(nodes=>nodes.map(n=>n.dataset.kind)),kinds);
    for(const [index,id] of order.entries()){
      if(index)await frames.nth(index).click();
      assert.equal(await frames.nth(index).getAttribute('aria-pressed'),'true');
      await page.waitForFunction(value=>{
        const image=document.querySelector('#story-reader-stage img');
        return image?.alt.endsWith(' '+value)&&image.complete&&image.naturalWidth>0;
      },id);
      assert.equal(await reader.locator('.story-video-open').isVisible(),kinds[index]==='video');
      assert.equal(await reader.locator('#story-reader-text').textContent(),note);
      if(chapter)await checkReaderChoice();
      const suffix=index===0?'':index===1?'-next':'-'+(index+1);
      await page.screenshot({path:path.join(artifacts,name+suffix+'.png')});
    }
  };
  const lastMixedPage=async()=>{
    assert.equal(turnPosts().at(-1).status,200);
    assert.equal(turnPosts().at(-1).response.result.total,46);
    for(let index=0;index<2;index++){
      const first=(await pickIds())[0];
      await page.locator('#assistant-result-page-next').click();
      await page.waitForFunction(id=>{const n=document.querySelector('.assistant-result');return n&&n.dataset.assetId!==id;},first);
    }
    const picksOnPage=await pickIds();
    assert(picksOnPage.includes('102')&&picksOnPage.includes('101'),JSON.stringify(picksOnPage));
  };
  if(process.env.PH_STORY_ROUNDTRIP==='append'){
    assert(voiceSearch);
    const en=crossSearch;
    const title=en?'Beyond the first four pictures':'四张照片之后';
    const note=en?'We waited for the last bus together.':'我们一起等最后一班车。';
    const ending=en?'The video comes first in this chapter.':'这一章先放视频。';
    const shape=page.locator('#assistant-shape-story'),dialog=page.locator('#assistant-workspace-dialog');
    const editor=page.locator('#story-workspace'),words=editor.locator('.story-chapter-card textarea[maxlength="6000"]');
    const writes=()=>requests.filter(r=>['POST','PUT'].includes(r.method)&&/^\/memory-stories(?:\/[a-f0-9-]+)?(?:\?|$)/.test(r.path));
    await search(en?'Show photos from January 2026':'找2026年1月的照片');
    const order=(await pickIds()).slice(2,6);
    assert.equal(order.length,4);
    const choose=async id=>page.locator('.assistant-story-pick[value="'+id+'"]').check();
    for(const id of order)await choose(id);
    await shape.click();
    await editor.waitFor();
    const saved=await saveAndReopen({order,kinds:order.map(()=>'photo'),title,note,name:'opening'});
    assert.equal(saved.revision,'1');
    await page.locator('#story-reader-edit').click();
    await editor.waitFor();
    await page.locator('#story-find-more-frames').click();
    await dialog.waitFor();
    await search(en?'Show photos and videos from January 2026':'找2026年1月的照片和视频');
    await lastMixedPage();
    const additions=['102','101'];
    for(const id of additions)await choose(id);
    assert.deepEqual(await selectedIds(),additions);
    assert.equal(await page.locator('#assistant-keep-picks').isChecked(),false);
    if(!en){
      await page.setViewportSize({width:390,height:844});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    }
    const beforeAdd=requests.length;
    const turns=turnPosts().length;
    // Losing a temporary access check or the new outline should never cost
    // the author their order or send an update to the library.
    for(const stage of ['outline','authorization']){
      if(stage==='outline')failNextFrameEdit=true;
      else failNextFreshCheck=503;
      const interrupted=page.waitForResponse(r=>r.status()===503&&
        (stage==='outline'?storyPreviewPath:freshReadPath)(new URL(r.url()).pathname));
      await shape.click();await interrupted;
      await page.waitForFunction(()=>/try again|重试/i.test(document.querySelector('#assistant-story-selection-status').textContent));
      assert.deepEqual(await selectedIds(),additions,stage+' failure lost the new picks');
      assert.equal(await words.count(),1);
      assert.equal(await words.first().inputValue(),note);
      assert.equal(writes().length,1);
      assert.equal(await dialog.isVisible(),true);
      assert.equal(await shape.isEnabled(),true);
      const notice=page.locator('#assistant-story-selection-status');
      assert.match(await notice.innerText(),/still in order|保留勾选顺序/);
      await settleLayout();
      await page.screenshot({path:path.join(artifacts,'retry-'+stage+'.png')});
    }
    await shape.click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(requests.slice(beforeAdd).filter(r=>r.method==='GET'&&freshReadPath(r.path)).length,3);
    assert.equal(requests.slice(beforeAdd).filter(r=>storyPreviewPath(r.path)).length,2);
    assert.equal(await words.count(),2);
    assert.equal(await words.first().inputValue(),note);
    await words.last().fill(ending);
    assert.equal(writes().length,1);
    await page.locator('#story-save-memory').click();
    await page.waitForFunction(()=>/Saved in this library|已保存到/.test(document.querySelector('#story-workspace-status').textContent));
    assert.equal(writes().length,2);
    const edit=writes()[1];
    assert.equal(edit.method,'PUT');assert.equal(edit.status,200);
    assert.equal(edit.response.id,saved.id);
    assert.equal(edit.response.revision,'2');
    assert.deepEqual(edit.response.chapters[0],saved.chapters[0]);
    assert.deepEqual(edit.response.items.map(i=>i.id),[...order,...additions]);
    await reopenSaved(edit.response,{order:additions,kinds:['video','photo'],title,note:ending,name:'added',chapter:1});
    await page.locator('#story-reader-previous').click();
    await checkReaderChoice();
    assert.equal(await page.locator('#story-reader-text').textContent(),note);
    await page.locator('#story-reader-next').click();
    await checkReaderChoice();
    assert.equal(await page.locator('#story-reader-text').textContent(),ending);
    assert.equal(await page.locator('#story-reader-frames [aria-pressed="true"]').getAttribute('data-asset-id'),additions[0]);
    assert.equal(turnPosts().length,turns);
    assert.equal(writes().length,2);
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    pass('A saved story gains a second chapter after two interrupted checks, one explicit update and a full reload');
    const result={checks,order,additions,turns,revisions:writes().map(r=>r.response.revision),blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(result,null,2));return;
  }
  if(process.env.PH_STORY_ROUNDTRIP==='undated'){
    assert(voiceSearch);
    const en=crossSearch,find=suffix=>page.locator('#assistant-'+suffix);
    const title=en?'A story in reverse':'倒着讲的故事';
    const note=en?'We left the undated movie in the middle.':'没有日期的录像就留在中间吧。';
    const original=['101','102','2000'],chronological=['2000','102','101'];
    await search(en?'Find Sample Child':'找示例儿童');
    await lastMixedPage();
    for(const id of original)await page.locator('.assistant-story-pick[value="'+id+'"]').check();
    assert.deepEqual(await selectedIds(),original);
    if(!await find('story-selected').evaluate(n=>n.open))await page.locator('#assistant-story-selected > summary').click();
    await find('order-old').waitFor({state:'visible',timeout:3500});
    await find('order-old').press('Space');
    const preview=find('order-preview').locator('li');
    assert(await find('order-apply').isVisible(),await find('order').innerText());
    assert.deepEqual(await preview.evaluateAll(nodes=>nodes.map(n=>n.textContent.match(/\d+/)[0])),chronological);
    assert.match(await preview.nth(1).innerText(),/Undated|日期未知/);
    assert.deepEqual(await selectedIds(),original);
    assert(await find('shape-story').isDisabled());
    await find('order').evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await settleLayout();
    await page.screenshot({path:path.join(artifacts,'preview.png')});
    await find('order-apply').click();
    assert.deepEqual(await selectedIds(),chronological);
    for(const id of ['101','101','102']){
      await find('story-selected-list').locator('[data-selection-id="'+id+'"][data-selection-action="earlier"]').press('Space');
    }
    assert.deepEqual(await selectedIds(),original);
    assert.equal(requests.filter(r=>r.path.endsWith('/story-order')).length,0,'no model needed to sort by date');
    await find('shape-story').click();
    await page.locator('#story-workspace').waitFor();
    const saved=await saveAndReopen({order:original,kinds:['photo','video','photo'],title,note,name:'reverse'});
    assert.equal(saved.items[1].taken_at,null);
    const frames=page.locator('#story-reader-frames button');
    await frames.nth(1).click();
    assert.match(await page.locator('#story-reader-date').innerText(),/Capture date to add|拍摄时间待补充/);
    assert.equal(turnPosts().length,1);
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    pass('Date preview leaves the undated clip in place. The author’s final order survives save and a full reload.');
    const result={checks,original,chronological,saved:saved.items.map(i=>i.id),blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(result,null,2));return;
  }
  if(process.env.PH_JUDE_MEMORY==='1'){
    assert(voiceSearch);
    const semantic=process.env.PH_JUDE_RECALL==='1';
    const en=crossSearch,find=s=>page.locator('#assistant-'+s);
    const historyLayouts=[];
    const review=find('personal'),choose=find('private-select'),composer=find('text');
    const writes=()=>requests.filter(item=>item.method!=='GET'&&item.path.includes('/preferences'));
    const recall=()=>requests.filter(item=>item.path.endsWith('/thread-search'));
    const ready=()=>page.locator('#assistant-private-new:enabled').waitFor({state:'attached'});
    const voice=async()=>{
      await find('voice-start').click();
      await page.waitForFunction(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening');
      assert(await page.evaluate(()=>window.__phFeed(.35,5120)&&window.__phFeed(0,20480)));
    };
    const command=async text=>{await composer.fill(text);await find('send').click();};
    const oversized=(en?'a lighthouse on the cliffs '.repeat(10):'那个周末我们一起去海边'.repeat(8)).trim();
    const assertNeedsEdit=async()=>{
      assert.equal(await topic.inputValue(),oversized,'do not clip a long topic or send a partial request');
      assert.equal(await topic.getAttribute('aria-invalid'),'true');
      assert.equal(await topic.getAttribute('aria-describedby'),'assistant-private-thread-search-status');
      assert(await find('private-thread-submit').isDisabled());
      assert(!await match.first().isVisible()&&!await choose.isVisible());
      assert.match(await hint.innerText(),en?/Shorten your topic/:/话题太长/);
    };
    const picture=async(name,target)=>{
      await target.scrollIntoViewIfNeeded();
      await settleLayout();
      assert(await target.evaluate(n=>{
        const r=n.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1&&r.height>=44&&
          n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),name);
      await page.screenshot({path:path.join(artifacts,name+'.png')});
    };
    assert.equal(requests.filter(r=>/\/ui\/voice-(?:session-control|turn-timing)\.js/.test(r.path)).length,2);
    pass('The gallery skips both voice modules until Jude opens.');
    const original=await choose.inputValue();
    if(process.env.PH_JUDE_UPLOADS==='1'){
      assert(semantic&&!resident,'use generated speech and the scripted account fixture');
      await search(en?'Show me videos from March 2026':'找2026年3月的视频');
      for(const id of ['3104','3103'])await page.locator('.assistant-result .assistant-story-pick[value="'+id+'"]').check();
      const draft=en?'When was the first one taken?':'第一段是什么时候拍的？';
      const words=en?'Did my uploads get through?':'我上传的内容收到了吗？';
      const action=find('personal-uploads'),rows=review.locator('dd'),note=find('personal-note');
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
      await composer.fill(draft);
      const received=[];
      const reply={library_id:'family-a',unfinished:0,awaiting_review:2,approved:1};
      const respond=(status=200,message=reply)=>page.route(/\/uploads\?centre_for=/,async route=>{
        const url=new URL(route.request().url());
        received.push([route.request().method(),url.search]);
        await route.fulfill({status,contentType:'application/json',body:JSON.stringify(message)});
      },{times:1});
      await respond();
      await voice();await action.waitFor();
      assert.equal(await find('voice-session').getAttribute('data-phase'),'idle');
      assert.deepEqual(await rows.allTextContents(),['0','2','1']);
      assert.match(await note.innerText(),en?/still be processing/:/仍在处理中/);
      assert.equal(await composer.inputValue(),draft);
      assert(await find('personal-save').isHidden());
      await picture('uploads-150',action);
      assert(await review.evaluate(n=>{
        const title=n.querySelector('h2').getBoundingClientRect(),bounds=n.getBoundingClientRect();
        return title.top>=bounds.top-1&&n.scrollWidth<=n.clientWidth+1;
      }),'the heading and upload action fit together at 320px with large text');
      await page.keyboard.press('Escape');
      await review.waitFor({state:'hidden'});
      assert.equal(await rows.count(),0);
      pass('Spoken upload progress stops the microphone and preserves the unsent question and picked videos.');
      await respond(503,{});
      await command(words);await action.waitFor();
      assert.equal(await rows.count(),0);
      assert.equal(await composer.inputValue(),words);
      assert.match(await action.innerText(),en?/Try again/:/重试/);
      for(const invalid of [{library_id:'other',approved:238},{unfinished:-1},{approved:'238'},{items:[]}]){
        await respond(200,{...reply,...invalid});
        await action.click();await action.waitFor();
        assert.equal(await rows.count(),0);
        assert.doesNotMatch(await review.innerText(),/238/);
        assert.equal(await composer.inputValue(),words);
      }
      await respond();await action.click();await action.waitFor();
      assert.deepEqual(await rows.allTextContents(),['0','2','1']);
      assert.equal(await composer.inputValue(),'');
      await find('personal-cancel').click();
      pass('The same query survives 503 and wrong-library responses until an explicit successful retry.');
      assert.deepEqual(received,Array.from({length:7},()=>['GET','?centre_for=family-a&view=counts']));
      // Simulate transport completion even after the dialog was dismissed.
      await page.evaluate(data=>{
        const original=window.fetch;
        window.fetch=(path,options)=>{
          if(path!=='/uploads?centre_for=family-a&view=counts')return original(path,options);
          window.fetch=original;
          window.heldUploadSignal=options.signal;
          return new Promise(resolve=>{window.finishHeldUpload=()=>resolve(new Response(JSON.stringify(data),
            {status:200,headers:{'Content-Type':'application/json'}}));});
        };
      },{...reply,approved:271});
      await command(words);await review.waitFor();
      await page.waitForFunction(()=>!!window.finishHeldUpload);
      await find('personal-cancel').click();
      assert(await page.evaluate(()=>window.heldUploadSignal.aborted));
      await command(en?'Speak more slowly.':'以后语速慢一点。');
      await find('personal-save').waitFor();
      const preview=await review.innerText();
      await page.evaluate(()=>window.finishHeldUpload());await settleLayout();
      assert.equal(await review.innerText(),preview);
      assert(await action.isHidden());
      await find('personal-cancel').click();
      assert.equal(writes().length,0);
      assert.equal(recall().length,0);
      assert.equal(turnPosts().length,1);
      assert.equal(await choose.inputValue(),original);
      assert.deepEqual(await selectedIds(),['3104','3103']);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Cancellation aborted the read. A late response cannot repaint preferences or change the active search.');
      fs.writeFileSync(path.join(artifacts,'uploads.json'),JSON.stringify({checks,received,turns:turnPosts().length,
        language:en?'en':'zh',blockedOrigins:blocked,pageErrors:errors},null,2));
      return;
    }
    if(process.env.PH_JUDE_DAY==='1'){
      assert(resident&&semantic);
      const earlier=en?'找2026年1月15日的照片':'Show me photos from January 15, 2026';
      const query=en?'Where is the kite video from January 15, 2026?':'找2026年1月15日放风筝的视频';
      const draft=en?'Was this in the afternoon?':'这是下午拍的吗？';
      const field=find('private-thread-query'),hint=find('private-thread-search-status');
      const browse=find('private-thread-day'),matches=find('private-matches').locator('button');
      await search(earlier);
      await find('private-new').click();await ready();
      const current=await choose.inputValue();
      await search(en?'Show me videos from March 2026':'找2026年3月的视频');
      for(const id of ['3104','3103'])await page.locator('.assistant-result .assistant-story-pick[value="'+id+'"]').check();
      await composer.fill(draft);
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      if(!await field.isVisible())await find('private-management-toggle').click();
      await field.fill(query);await field.press('Enter');await browse.waitFor();await ready();await settleLayout();
      assert.equal(await hint.getAttribute('data-match'),'none');
      assert.equal(await matches.count(),0);
      assert.equal(recall().length,1);
      await picture('date-offer',browse);
      await field.fill(query+' x');
      assert(await browse.isHidden()&&await browse.isDisabled());
      await field.fill(query);await browse.click();await ready();await settleLayout();
      assert.equal(await hint.getAttribute('data-match'),'day');
      assert.match(await hint.innerText(),en?/Other details may differ/:/其他细节可能不同/);
      assert.equal(await matches.count(),1);
      assert((await matches.first().innerText()).includes(earlier));
      assert.equal(await matches.locator('time').count(),0,'avoid confusing chat activity with date in the question');
      assert.equal(await choose.inputValue(),current);
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await selectedIds(),['3104','3103']);
      assert.equal(recall().length,2);
      assert.equal(turnPosts().length,2);
      assert(await browse.isHidden()&&!await choose.isVisible());
      await picture('date-questions',matches.first());
      if(en)await matches.first().press('Enter');else await matches.first().click();
      await ready();
      assert.equal(await choose.inputValue(),original);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(turnPosts().length,2);
      assert.equal(writes().length,0);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Only an explicit day request showed the differently worded photo question. Browsing kept the unsent question and reverse-order picks until Open.');
      fs.writeFileSync(path.join(artifacts,'day.json'),JSON.stringify({checks,turns:turnPosts().length,
        language:en?'en':'zh',blockedOrigins:blocked,pageErrors:errors},null,2));
      return;
    }
    if(process.env.PH_JUDE_BROWSE==='1'){
      assert(semantic);
      const field=find('private-thread-query'),hint=find('private-thread-search-status');
      const browse=find('private-thread-clear'),matches=find('private-matches').locator('button');
      const draft=en?'Which video is the longest?':'哪段视频最长？';
      const absent=en?'Tasmania':'塔斯马尼亚';
      const first=en?'Show me videos from February 2026':'找2026年2月的视频';
      await search(first);
      const feb=turnPosts().at(-1).response.result;
      const openPanel=async()=>{if(!await field.isVisible())await find('private-management-toggle').click();};
      const failList=()=>page.route(/\/assistant\/workspace\/v1\/threads\?/,route=>route.fulfill({
        status:503,contentType:'application/json',body:'{"error":"assistant_unavailable"}'
      }),{times:1});
      if(!resident){
        await openPanel();
        await field.fill(absent);await field.press('Enter');await ready();
        await browse.click();await ready();await settleLayout();
        assert.match(await hint.innerText(),en?/No other recent chats/:/没有其他近期对话/);
        assert.equal(await matches.count(),0);
        assert(!await choose.isVisible());
        await find('private-thread-back').click();await settleLayout();
        assert.equal(await choose.inputValue(),original);
        assert.equal(turnPosts().length,1);
        pass('A single chat never offers to reopen itself as a different chat.');
      }
      const priorLookups=recall().length;
      await find('private-new').click();await ready();
      const active=await choose.inputValue();
      const march=en?'Show me videos from March 2026':'找2026年3月的视频';
      await search(march);
      const trail=()=>find('turn-trail-list').innerText();
      assert((await trail()).includes(march));
      const picked=['3103','3104'];
      for(const id of picked)await page.locator('.assistant-result .assistant-story-pick[value="'+id+'"]').check();
      assert.deepEqual(await selectedIds(),picked);
      const savedPicks=()=>page.evaluate(()=>sessionStorage.getItem('photohouse.assistant.story-selection.v1'));
      const saved=await savedPicks();
      assert(saved,'the tab can recover this selection');
      await composer.fill(draft);
      await composer.evaluate(n=>n.setSelectionRange(1,4));
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      if(!await field.isVisible())await find('private-management-toggle').click();
      assert.equal(await matches.count(),0,'no unsolicited previews when opening management');
      const miss=async()=>{
        await field.fill(absent);await field.press('Enter');
        await page.locator('#assistant-private-thread-search-status[data-match=none]').waitFor({timeout:7000});
        await ready();await settleLayout();
        assert.equal(await matches.count(),0);
        assert.equal(await choose.inputValue(),active);
        assert.equal(await composer.inputValue(),draft);
        assert.equal(turnPosts().length,2);
      };
      await miss();
      await page.screenshot({path:path.join(artifacts,'no-match.png')});
      assert(!await choose.isVisible(),'the empty dropdown is not an alternative to a missed topic');
      const back=find('private-thread-back');
      const inPane=async loc=>loc.evaluate(n=>{
        const r=n.getBoundingClientRect(),frame=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
        return r.top>=frame.top-1&&r.bottom<=frame.bottom+1&&n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      });
      for(const control of [find('private-thread-query-label'),field,hint,browse,back])assert(await inPane(control),await control.getAttribute('id'));
      for(const control of [browse,back])assert((await control.boundingBox()).height>=44);
      const prior=requests.length;
      await back.press('Enter');await settleLayout();
      assert(await composer.evaluate(n=>n===document.activeElement));
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await composer.evaluate(n=>[n.selectionStart,n.selectionEnd]),[1,4]);
      assert.deepEqual(await pickIds(),['3104','3103']);
      assert.equal(requests.length,prior,'Back needs no network or new search');
      await find('private-management-toggle').click();
      assert.equal(await field.inputValue(),absent);
      const lists=()=>requests.filter(r=>r.method==='GET'&&r.path.startsWith('/assistant/workspace/v1/threads?'));
      const before=lists().length;
      await failList();
      await browse.press('Enter');await ready();await settleLayout();
      assert.equal(await hint.getAttribute('data-match'),'retry');
      assert.equal(await matches.count(),0);
      assert.equal(await field.inputValue(),absent);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(await choose.inputValue(),active);
      assert(await inPane(browse)&&await inPane(hint));
      assert(await browse.evaluate(e=>document.activeElement===e));
      await page.screenshot({path:path.join(artifacts,'retry.png')});
      pass('A failed list read keeps the clue and draft. A manual retry is available beside the error.');
      await browse.press('Enter');await ready();await settleLayout();
      await page.screenshot({path:path.join(artifacts,'browsing.png')});
      assert.equal(lists().length,before+1);
      assert.equal(await matches.count(),1,'All chats offers a visible way back to February without opening the picker');
      assert.equal(await hint.getAttribute('data-match'),'recent');
      assert.equal(await field.inputValue(),'');
      assert(!await choose.isVisible());
      assert(await find('private-refresh').isVisible());
      assert.equal(await choose.inputValue(),active);
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await pickIds(),['3104','3103']);
      assert.equal(recall().length,priorLookups+1);
      assert((await matches.first().innerText()).includes(first));
      assert(await hint.evaluate(e=>document.activeElement===e));
      await page.keyboard.press(webkit&&process.platform==='darwin'?'Alt+Tab':'Tab');
      assert(await matches.first().evaluate(e=>document.activeElement===e));
      await picture('recent-large',matches.first());
      await field.fill(en?'new clue':'另一个线索');
      assert(!await matches.first().isVisible(),'new input hides earlier suggestions');
      assert(!await choose.isVisible());
      await field.fill('');
      assert(await matches.first().isVisible());
      assert.equal(lists().length,before+1);
      assert.equal(recall().length,priorLookups+1);
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:1280,height:950});
      await field.evaluate(e=>e.scrollIntoView({block:'center'}));
      await picture('recent-desktop',matches.first());
      await page.setViewportSize({width:390,height:844});
      await picture('recent-phone',matches.first());
      const detail=new RegExp('/assistant/workspace/v1/threads/'+original+'\\?');
      let attempts=0;
      await page.route(detail,route=>{
        attempts++;
        return route.fulfill({status:503,contentType:'application/json',body:'{"error":"assistant_unavailable"}'});
      },{times:1});
      const beforeOpen=requests.length;
      await matches.first().press('Enter');await ready();await settleLayout();
      assert.equal(attempts,1);
      assert.equal(await choose.inputValue(),active,'failed Open leaves March selected');
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await pickIds(),['3104','3103'],'a failed switch must leave the current videos accessible');
      assert.deepEqual(await selectedIds(),picked,'a failed switch must preserve pick order');
      assert.equal(await savedPicks(),saved,'the pick record survives an interrupted Open');
      assert((await trail()).includes(march)&&!(await trail()).includes(first));
      assert.equal(requests.length,beforeOpen,'no extra read or turn on a transient failure');
      assert.match(await matches.first().innerText(),en?/try again/i:/重试/);
      assert(await matches.first().evaluate(e=>e===document.activeElement));
      assert(await inPane(matches.first()));
      await page.screenshot({path:path.join(artifacts,'open-retry.png')});
      pass('A temporary failure opening a different chat keeps the visible results, ordered picks, draft and a focused retry.');
      const receipt=new RegExp('/assistant/workspace/v1/threads/'+original+'/requests/');
      await page.route(receipt,route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}),{times:1});
      await matches.first().press('Enter');await ready();await settleLayout();
      assert.equal(await choose.inputValue(),active);
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await pickIds(),['3104','3103']);
      assert.equal(await savedPicks(),saved);
      assert.deepEqual(await selectedIds(),picked);
      assert((await trail()).includes(march)&&!(await trail()).includes(first));
      assert.equal(requests.length,beforeOpen+1,'the retry only read the chosen thread before its result fetch failed');
      assert.equal(await matches.first().evaluate(e=>e===document.activeElement),true);
      pass('Even after receiving the new history, a failed result read leaves March and the tab selection intact.');
      if(!resident){
        await page.route(detail,route=>route.fulfill({status:404,contentType:'application/json',body:'{}'}),{times:1});
        await matches.first().press('Enter');await ready();
        assert.doesNotMatch(await matches.first().innerText(),en?/try again/i:/重试/);
        let release,started,timer;
        const waiting=new Promise(resolve=>{release=resolve;});
        const waitingForReceipt=new Promise(resolve=>{started=resolve;});
        holdChatResult={path:receipt,wait:waiting,arrive:started};
        try{
          await matches.first().press('Enter');
          const expired=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8000);});
          assert.equal(await Promise.race([waitingForReceipt,expired]),200,'the late response really did contain the requested result');
          await find('private-management-toggle').press('Enter');await settleLayout();
          assert(!await field.isVisible());
          await find('private-management-toggle').press('Enter');await settleLayout();
          assert(await field.isVisible());
        }finally{clearTimeout(timer);release();}
        await ready();await settleLayout();
        assert.equal(await choose.inputValue(),active,'closing and reopening the panel cancels a delayed switch');
        assert.equal(await savedPicks(),saved);
        assert((await trail()).includes(march)&&!(await trail()).includes(first));
        assert.equal(turnPosts().length,2);
        pass('A stale read cannot replace a reopened panel and permanent errors do not offer the last retry.');
        await field.fill(en?'February':'2月');await field.press('Enter');await ready();
        assert.equal(await matches.count(),1);
      }
      if(en)await matches.first().press('Enter');else await matches.first().click();
      await ready();
      assert.equal(await choose.inputValue(),original);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(turnPosts().length,2);
      assert.deepEqual(await pickIds(),['3102','3101']);
      assert.deepEqual(await selectedIds(),[],'March picks cannot silently carry into February');
      assert.equal(await savedPicks(),null);
      await find('send').click();await ready();
      assert.equal(turnPosts().length,3);
      assert.deepEqual(turnPosts().at(-1).response.result.context,feb.context);
      assert.equal(writes().length,0);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('A missed lookup can return to a recent question. The composer stays intact and only Send uses the selected chat.');
      if(!resident){
        for(const month of [4,5,6]){
          await find('private-new').click();await ready();
          await search(en?'Find videos from '+['April','May','June'][month-4]+' 2026':'找2026年'+month+'月的视频');
        }
        const selected=await choose.inputValue();
        await openPanel();
        await field.fill(en?'February':'2月');await field.press('Enter');await ready();
        assert.equal(await hint.getAttribute('data-match'),'exact');
        await failList();await browse.click();await ready();
        assert.match(await hint.innerText(),en?/Couldn’t load chats/:/没能加载对话/);
        assert.equal(await hint.getAttribute('data-match'),'exact','existing matches retain their evidence when All chats fails');
        assert.equal(await matches.count(),1);
        await browse.click();await ready();
        assert.equal(await matches.count(),3,'never render a long wall of questions');
        assert(await choose.isVisible(),'all other chats must remain reachable');
        assert.equal(await choose.locator('option[value="'+original+'"]').count(),1);
        assert.equal(await choose.inputValue(),selected);
        await find('private-thread-back').click();await settleLayout();await openPanel();
        assert.equal(await matches.count(),0,'previews are session-view only');
        assert.equal(await choose.inputValue(),selected);
        assert.equal(turnPosts().length,6);
        assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
        pass('A fresh lookup survives a list failure. Larger lists keep every option, and closing the panel removes recent previews.');
      }
      fs.writeFileSync(path.join(artifacts,'browse.json'),JSON.stringify({checks,language:en?'en':'zh',
        lookups:recall().length,turns:turnPosts().length,blockedOrigins:blocked,pageErrors:errors},null,2));
      return;
    }
    if(process.env.PH_JUDE_REFINE==='1'){
      assert(semantic&&!resident,'use the scripted ambiguous month fixture');
      const field=find('private-thread-query'),hint=find('private-thread-search-status');
      const dismiss=find('private-thread-neither'),rows=find('private-matches').locator('button');
      const query=en?'that month we discussed':'之前聊到的那个月',extra=en?' in March':'，三月';
      const draft=en?'How long are these videos?':'这些视频有多长？';
      const visibleTogether=async elements=>page.evaluate(ids=>{
        const frame=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
        for(const id of ids){
          const node=document.querySelector('#assistant-'+id),r=node.getBoundingClientRect();
          // Long topics scroll inside a native input. Its full border, the
          // status and all actions must still fit and be reachable together.
          if(!(r.top>=frame.top-1&&r.bottom<=frame.bottom+1&&r.left>=frame.left-1&&r.right<=frame.right+1&&
              (node.matches('input')||node.scrollWidth<=node.clientWidth+1)&&
              node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))){
            throw Error(JSON.stringify({id,r,frame,width:node.scrollWidth,room:node.clientWidth}));
          }
        }
        return true;
      },elements);
      const ask=async()=>{
        await field.press('Enter');
        await page.locator('#assistant-private-thread-search-status[data-match=related]').waitFor({timeout:5000});
        await ready();await settleLayout();
        assert.equal(await rows.count(),1);
        assert(await dismiss.isVisible()&&await choose.isHidden());
        assert.equal(await hint.innerText(),en?'Is this the chat?':'是这段对话吗？');
        assert.equal(await dismiss.innerText(),en?'Not this chat':'不是这段对话');
        assert.equal(await composer.inputValue(),draft);
        assert(await visibleTogether(['private-thread-search-status','private-matches button','private-thread-neither']),
          'the question and both ways forward should fit in the chat pane');
      };
      await search(en?'Show me videos from March 2026':'找2026年3月的视频');
      const march=turnPosts().at(-1).response.result;
      await find('private-new').click();await ready();
      const feb=await choose.inputValue();
      await search(en?'Show me videos from February 2026':'找2026年2月的视频');
      await find('private-new').click();await ready();
      const active=await choose.inputValue();
      await search(en?'Show me photos from January 2026':'找2026年1月的照片');
      const visible=await pickIds();
      assert(visible.length);
      await composer.fill(draft);
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      if(!await field.isVisible())await find('private-management-toggle').click();
      await field.fill(query);await ask();
      assert.equal(recall()[0].response.threads[0].thread_id,feb);
      assert.match(await rows.first().innerText(),/February|2月/);
      await page.screenshot({path:path.join(artifacts,'first-choice.png')});
      await picture('reject',dismiss);
      const count=requests.length;
      if(en)await dismiss.press('Enter');else await dismiss.click();
      await settleLayout();
      assert.equal(await hint.getAttribute('data-match'),'dismissed');
      assert.match(await hint.innerText(),en?/Try another clue.*search again/:/换个线索.*再点搜索/);
      await page.screenshot({path:path.join(artifacts,'refine.png')});
      assert(await visibleTogether(['private-thread-query','private-thread-submit','private-thread-search-status']));
      assert.equal(await field.getAttribute('aria-describedby'),await hint.getAttribute('id'));
      assert(await field.evaluate(n=>n===document.activeElement&&n.selectionStart===n.value.length&&n.selectionEnd===n.value.length));
      assert.equal(await rows.count(),0);
      assert(await dismiss.isHidden()&&await choose.isHidden());
      assert(!(await choose.locator('option').allTextContents()).some(text=>/February|2月/.test(text)));
      assert.equal(await choose.inputValue(),active);
      assert.equal(await composer.inputValue(),draft);
      assert.deepEqual(await pickIds(),visible);
      assert.equal(await field.inputValue(),query);
      assert.equal(requests.length,count,'no request on dismissal');
      await page.keyboard.insertText(extra);
      assert.equal(await field.inputValue(),query+extra);
      assert.equal(await hint.getAttribute('data-match'),'edited');
      await field.fill(query);
      assert.equal(await hint.getAttribute('data-match'),'dismissed');
      assert.equal(await rows.count(),0,'undo cannot bring back a rejected suggestion');
      await field.fill(query+extra);
      assert.equal(recall().length,1);
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:390,height:844});
      await ask();
      assert.equal(recall().length,2);
      assert.deepEqual(JSON.parse(recall()[1].body),{library_id:'family-a',query:query+extra});
      assert.equal(recall()[1].response.threads[0].thread_id,original);
      assert(await visibleTogether(['private-thread-query-label','private-thread-query','private-thread-submit']));
      assert.equal(await choose.inputValue(),active);
      assert.equal(turnPosts().length,3);
      assert.equal(writes().length,0);
      await picture('corrected',rows.first());
      await rows.first().click();await ready();
      assert.equal(await choose.inputValue(),original);
      assert.deepEqual(await pickIds(),['3104','3103']);
      assert.equal(await composer.inputValue(),draft);
      await find('send').click();await ready();
      assert.equal(turnPosts().length,4);
      assert.deepEqual(turnPosts().at(-1).response.result.context,march.context);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Rejecting February kept the open chat, photos and draft. Adding March opened nothing until chosen. The draft then used March.');
      fs.writeFileSync(path.join(artifacts,'refined.json'),JSON.stringify({checks,language:en?'en':'zh',
        lookups:recall().length,turns:turnPosts().length,blockedOrigins:blocked,pageErrors:errors},null,2));
      return;
    }
    if(process.env.PH_COLD_RECALL==='1'){
      assert(semantic);
      const field=find('private-thread-query'),hint=find('private-thread-search-status');
      const submit=find('private-thread-submit'),stop=find('cancel'),rows=find('private-matches').locator('button');
      const topic=en?'February':'2月',draft=en?'Keep this thought':'先保留这句话';
      await search(en?'Show me videos from February 2026':'找2026年2月的视频');
      const current=await choose.inputValue(),postCount=turnPosts().length;
      await composer.fill(draft);
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      if(!await field.isVisible())await find('private-management-toggle').click();
      await field.fill(topic);
      const readable=async node=>node.evaluate(n=>{
        const r=n.getBoundingClientRect(),frame=document.getElementById('assistant-workspace-content').getBoundingClientRect();
        return r.top>=Math.max(0,frame.top)-1&&r.bottom<=Math.min(innerHeight,frame.bottom)+1&&
          n.scrollWidth<=n.clientWidth+1&&n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      });
      const held=async name=>{
        let release;
        const pending=new Promise(resolve=>{release=resolve;});
        await page.route('**/thread-search',async route=>{await pending;await route.abort().catch(()=>{});},{times:1});
        try{
          await submit.click();
          await page.locator('#assistant-private-thread-search-status[data-match=checking]').waitFor({timeout:4000});
          await settleLayout();
          await page.screenshot({path:path.join(artifacts,name+'.png')});
          assert.match(await hint.innerText(),en?/Looking for past conversations/:/正在查找以往的对话/);
          assert.match(await find('voice-title').innerText(),en?/chat/i:/对话/);
          assert.doesNotMatch(await find('voice-session-status').innerText(),/Searching this library|当前相册库/);
          assert(await readable(field)&&await readable(hint)&&await readable(find('private-thread-query-label')),
            'topic, label and progress must fit together');
          assert(!await rows.first().isVisible()&&!await choose.isVisible());
          assert.equal(await field.getAttribute('aria-describedby'),await hint.getAttribute('id'));
          assert(await stop.evaluate(n=>{
            const r=n.getBoundingClientRect();
            return r.height>=44&&r.width>=44&&n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
          }));
          await stop.click();await ready();await settleLayout();
          assert.equal(await page.evaluate(()=>document.activeElement?.id),'assistant-private-thread-query',
            'Stop returns to the editable topic');
          assert.equal(await field.inputValue(),topic);
          assert.equal(await composer.inputValue(),draft);
          assert.equal(await choose.inputValue(),current);
          assert.equal(turnPosts().length,postCount);
          assert.match(await find('status').innerText(),en?/Stopped waiting/:/停止等待/);
        }finally{release();}
      };
      await held('first-lookup');
      assert(!await hint.isVisible());
      await field.press('Enter');await ready();
      await page.locator('#assistant-private-thread-search-status[data-match=exact]').waitFor();
      assert(await rows.first().isVisible());
      assert.doesNotMatch(await find('status').innerText(),/Stopped waiting|停止等待/);
      await held('repeat-lookup');
      assert.equal(await hint.getAttribute('data-match'),'exact');
      assert(await rows.first().isVisible()&&await rows.first().isEnabled());
      await field.fill(en?'Tasmania':'塔斯马尼亚');await field.press('Enter');await ready();
      await page.locator('#assistant-private-thread-search-status[data-match=none]').waitFor();
      await settleLayout();
      await page.screenshot({path:path.join(artifacts,'empty.png')});
      assert.match(await hint.innerText(),en?/older chat.*words|words.*older chat/i:/较早.*原话/);
      assert(await readable(field)&&await readable(hint)&&await readable(find('private-thread-query-label')),
        'the topic label and the way to recover an older chat must both be readable');
      assert.equal(await composer.inputValue(),draft);
      assert.equal(turnPosts().length,postCount);
      assert.equal(recall().length,2);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('First and repeat chat search keep progress visible, stop without a write and allow a literal retry.');
      return;
    }
    if(process.env.PH_JUDE_COMPARE==='1'){
      assert(semantic&&resident,'explicit resident local question encoder required');
      const field=find('private-thread-query'),hint=find('private-thread-search-status');
      const compare=find('private-thread-compare'),neither=find('private-thread-neither');
      const rows=find('private-matches').locator('button');
      const first=en?'Show me videos from February 2026':'找2026年2月的视频';
      await search(first);
      assert.deepEqual(await pickIds(),['3102','3101']);
      const february=turnPosts().at(-1).response.result;
      await find('private-new').click();
      await ready();
      const second=await choose.inputValue();
      assert.notEqual(second,original);
      await search(en?'Show me videos from March 2026':'找2026年3月的视频');
      const march=turnPosts().at(-1).response.result;
      assert.deepEqual(await pickIds(),['3104','3103']);
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      if(!await field.isVisible())await find('private-management-toggle').click();
      const ask=async(prompt,phrase)=>{
        const before=recall().length;
        if(phrase)await command(phrase);
        else{await field.fill(prompt);await field.press('Enter');}
        await ready();
        assert.equal(recall().length,before+1);
        assert.equal(await field.inputValue(),prompt);
        assert.equal(JSON.parse(recall().at(-1).body).query,prompt);
        assert.deepEqual(recall().at(-1).response,{version:1,threads:[],has_more:false,recall:'none'});
        assert.equal(JSON.parse(recall().at(-1).body).compare,undefined);
        assert.equal(await rows.count(),0);
        assert.equal(await hint.getAttribute('data-match'),'offer');
        assert.equal(await choose.inputValue(),second);
        await picture('offer',compare);
        await compare.click();await ready();
        assert.equal(recall().length,before+2);
        assert.deepEqual(JSON.parse(recall().at(-1).body),{query:prompt,library_id:'family-a',compare:true});
        assert.equal(recall().at(-1).response.recall,'comparison');
        assert.equal(await hint.getAttribute('data-match'),'comparison');
        assert.match(await hint.innerText(),en?/Two possible chats\. Choose one/:/两段可能相关的对话。选一段/);
        assert.equal(await rows.count(),2);
        assert(await rows.first().evaluate(node=>document.activeElement===node),
          await rows.first().evaluate(node=>JSON.stringify({focus:document.activeElement?.id,
            tag:document.activeElement?.tagName,visible:!!node.getClientRects().length,disabled:node.disabled})));
        assert.equal(await choose.inputValue(),second);
        assert.equal(turnPosts().length,2);
      };
      const originalQuery=en?'Could you please show me the videos from 2026?':'帮我找找2026年拍的视频';
      await ask(originalQuery);
      await picture('comparison',rows.first());
      await picture('neither',neither);
      await neither.click();await ready();
      assert.equal(await rows.count(),0);
      assert(!await compare.isVisible());
      assert.equal(await hint.getAttribute('data-match'),'dismissed');
      assert.equal(await field.getAttribute('aria-describedby'),await hint.getAttribute('id'));
      assert(await field.evaluate(node=>document.activeElement===node));
      assert.equal(await field.inputValue(),originalQuery);
      assert.equal(recall().length,2);
      assert.equal(await choose.inputValue(),second);
      pass('A near tie opens nothing. Comparing is explicit and Neither returns to editing without a request.');
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:390,height:844});
      await ask(en?'videos from 2026':'2026年的视频',en?
        'Wrong chat. Please look for the discussion about “videos from 2026”.':
        '不是这段，我想找之前关于2026年的视频的讨论。');
      pass('Returning by a chat request sent only the topic, with no new message or automatic switch.');
      assert(await neither.evaluate(n=>{
        const rect=n.getBoundingClientRect(),pane=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
        return rect.bottom<=pane.bottom&&rect.top>=pane.top;
      }),'keep Neither on screen with both previews at phone size');
      await picture('pair-phone',rows.first());
      await rows.filter({hasText:first}).click();await ready();
      assert.equal(await choose.inputValue(),original);
      assert.equal(await rows.count(),0);
      assert.deepEqual(await pickIds(),['3102','3101']);
      await search(en?'Which video is the longest?':'哪段视频最长？');
      const answer=turnPosts().at(-1).response.result;
      assert.deepEqual(answer.context,february.context);
      assert.match(answer.reply,/1 minute 43 seconds|1 分钟 43 秒/);
      assert.equal(recall().length,4);
      assert.equal(turnPosts().length,3);
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
      pass('Choosing February restores those videos and the duration follow-up uses February, not March.');
      const draft=en?'Which video is the longest?':'哪段视频最长？';
      await composer.fill(draft);
      await voice();
      await page.locator('#assistant-private-thread-search-status[data-match=related]').waitFor({timeout:12000});
      await ready();await settleLayout();
      const correction=en?'video clips from March 2026':'2026年三月拍的视频';
      assert.equal(await field.inputValue(),correction);
      assert.equal(recall().length,5);
      const latest=recall().at(-1);
      assert.deepEqual(JSON.parse(latest.body),{library_id:'family-a',query:correction});
      assert.equal(latest.vectorRequest,'local_questions_v1');
      assert.equal(latest.vectorReply,latest.vectorRequest);
      assert.equal(latest.response.recall,'related');
      assert.deepEqual(latest.response.threads.map(t=>t.thread_id),[second]);
      assert.equal(await rows.count(),1);
      assert.equal(await choose.inputValue(),original);
      assert.equal(await composer.inputValue(),draft);
      assert.equal(turnPosts().length,3);
      assert.deepEqual(await pickIds(),['3102','3101']);
      await picture('correction-phone',rows.first());
      await rows.first().click();await ready();
      assert.equal(await choose.inputValue(),second);
      assert.deepEqual(await pickIds(),['3104','3103']);
      assert.equal(await composer.inputValue(),draft);
      await find('send').click();await ready();
      assert.equal(turnPosts().length,4);
      assert.deepEqual(turnPosts().at(-1).response.result.context,march.context);
      assert.notDeepEqual(march.context,february.context);
      assert.equal(writes().length,0);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Spoken correction suggested March. February and the unsent question stayed intact until the user chose March and sent the follow-up.');
      fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify({checks,language:en?'en':'zh',
        lookup_ms:recall().map(r=>r.lookupMs),turns:turnPosts().length,blockedOrigins:blocked,pageErrors:errors},null,2));
      return;
    }
    if(semantic){
      assert.equal(new URL(page.url()).hash,'#assistant-panel');
      await find('workspace-close').click();
      await find('workspace-dialog').waitFor({state:'hidden'});
      assert.equal(new URL(page.url()).hash,'','Return restores the gallery address');
      await page.locator('[href="#assistant-panel"]').first().click();
      await ready();
      assert.equal(await choose.inputValue(),original);
    }
    await page.setViewportSize({width:390,height:844});
    await search('Show me videos from March 2026');
    await search('改成二月');
    assert.deepEqual(await pickIds(),['3102','3101']);
    const february=turnPosts().at(-1).response.result;
    await composer.fill('Keep this unsent draft');
    await voice();
    await review.waitFor();
    assert.equal(await find('voice-session').getAttribute('data-phase'),'idle');
    assert.equal(writes().length,0);
    assert.equal(await composer.inputValue(),'Keep this unsent draft');
    await picture('voice-settings',find('personal-save'));
    await find('personal-cancel').click();
    assert.equal(writes().length,0);
    assert.equal(await composer.inputValue(),'Keep this unsent draft');
    assert.deepEqual(await pickIds(),['3102','3101']);
    pass('A spoken preference previews, ends recording and cancels without replacing the draft, results or settings.');
    const change=en?'Please remember to keep replies short and speak more slowly':'以后用中文回答，简短一点，语速慢一点';
    await command(change);
    await review.waitFor();
    assert.equal(writes().length,0);
    await page.setViewportSize({width:320,height:720});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await settleLayout();
    assert(await find('personal-title').evaluate(n=>n.getBoundingClientRect().top>=n.closest('dialog').getBoundingClientRect().top));
    await find('personal-save').evaluate(n=>n.scrollIntoView({block:'center'}));
    await picture('review-large',find('personal-save'));
    assert(await review.evaluate(d=>{
      const frame=d.getBoundingClientRect();
      return Array.from(d.querySelectorAll('button')).every(b=>{
        const r=b.getBoundingClientRect();
        return r.top>=frame.top+4&&r.bottom<=frame.bottom-4&&r.left>=frame.left+4&&r.right<=frame.right-4;
      });
    }),'both preference buttons have room for focus outlines');
    await find('personal-save').click();
    await review.waitFor({state:'hidden'});
    assert.equal(writes().length,1);
    assert.equal(writes()[0].status,200);
    assert.equal(await find('private-voice-pace').inputValue(),'slow');
    assert.equal(await find('private-reply-length').inputValue(),'brief');
    assert.equal(await find('private-locale').inputValue(),en?'':'zh');
    assert.equal(turnPosts().length,2);
    assert.deepEqual(await pickIds(),['3102','3101']);
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:390,height:844});
    await find('private-new').click();
    await ready();
    assert.notEqual(await choose.inputValue(),original);
    const uiLanguage=en?'en':'zh-CN';
    assert.equal(await page.locator('html').getAttribute('lang'),uiLanguage);
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('lang'),uiLanguage,'reload with Jude open keeps the selected interface language');
    await page.locator('[href="#assistant-panel"]').first().click();
    await find('workspace-dialog').waitFor();
    await ready();
    await command(en?'What are my preferences?':'我的偏好是什么？');
    await review.waitFor();
    assert.equal(await find('personal-save').isVisible(),false);
    assert.match(await find('personal-values').innerText(),/0.85/);
    await page.keyboard.press('Escape');
    await review.waitFor({state:'hidden'});
    assert.equal(writes().length,1);
    await search('Show me videos from March 2026');
    assert.equal(turnPosts().at(-1).response.result.reply,en?'Found 2 videos.':'找到 2 段视频。');
    assert.deepEqual(await pickIds(),['3104','3103']);
    pass('Reload keeps the chosen interface language and the confirmed settings for a fresh Search reply.');
    if(semantic){
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    }
    const match=find('private-matches').locator('button'),topic=find('private-thread-query'),hint=find('private-thread-search-status');
    if(semantic&&!resident){
      const toggle=find('private-management-toggle');
      if(!await topic.isVisible())await toggle.click();
      await topic.fill(oversized);
      await assertNeedsEdit();
      await topic.press('Enter');
      assert.equal(recall().length,0,'no accidental first search on a clipped prefix');
      await topic.fill('');
      assert(await hint.isHidden()&&await choose.isVisible());
      await toggle.click();
    }
    await voice();
    const checkRecallFocus=async(target,mode,size)=>{
      await page.locator(`#assistant-private-thread-search-status[data-match=${mode}]`).waitFor();
      await ready();
      await settleLayout();
      const layout=await page.evaluate(selector=>{
        const status=document.querySelector('#assistant-private-thread-search-status');
        const control=document.querySelector(selector),pane=document.querySelector('#assistant-workspace-content');
        const frame=pane.getBoundingClientRect(),r=control.getBoundingClientRect(),s=status.getBoundingClientRect();
        const readable=box=>box.top>=Math.max(frame.top,0)-1&&box.bottom<=Math.min(frame.bottom,innerHeight)+1&&
          box.left>=frame.left&&box.right<=Math.min(frame.right,innerWidth)+1;
        const narrow=innerWidth===320;
        const historyRoom=!narrow||frame.height>=300;
        const headerControls=!narrow||['workspace-lock','workspace-close','voice-start'].every(id=>{
          const button=document.getElementById('assistant-'+id),box=button.getBoundingClientRect();
          return !button.disabled&&box.width>=44&&box.height>=44&&box.top>=0&&box.bottom<=innerHeight&&
            button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
        });
        const scope=document.getElementById('assistant-workspace-library');
        const scopeVisible=!narrow||(scope.innerText.trim()&&scope.getBoundingClientRect().height>0&&scope.scrollWidth<=scope.clientWidth+1);
        return {focused:document.activeElement===control,touchTarget:r.width>=44&&r.height>=44,
          controlVisible:readable(r)&&control.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),
          statusVisible:readable(s),noOverflow:status.scrollWidth<=status.clientWidth+1&&pane.scrollWidth<=pane.clientWidth+1,
          historyRoom,headerControls,scopeVisible,
          detail:{active:document.activeElement?.id,frame:frame.toJSON(),control:r.toJSON(),status:s.toJSON()}};
      },target);
      const {detail,...layoutChecks}=layout;
      if(!Object.values(layoutChecks).every(Boolean))await page.screenshot({path:path.join(artifacts,`recall-${mode}-focus-failure.png`)});
      assert(Object.values(layoutChecks).every(Boolean),JSON.stringify({mode,...layoutChecks,...detail}));
      historyLayouts.push({mode,size,conversation_height_px:Math.floor(detail.frame.height)});
      await page.screenshot({path:path.join(artifacts,`recall-${mode}-${size}.png`)});
    };
    await match.first().waitFor();
    assert.equal(await match.count(),1);
    assert.match(await match.first().innerText(),/改成二月/);
    assert.equal(recall().length,1);
    assert(!recall()[0].path.includes('?'));
    const query=semantic?(en?'the second month of the year':'一年里的第二个月'):'二月';
    assert.equal(JSON.parse(recall()[0].body).query,query);
    assert.notEqual(await choose.inputValue(),original);
    assert.equal(turnPosts().length,3);
    if(semantic){
      assert.equal(recall()[0].response.recall,'related');
      if(resident){
        assert.equal(recall()[0].vectorRequest,'local_questions_v1');
        assert.equal(recall()[0].vectorReply,recall()[0].vectorRequest);
        pass('Resident Qwen embedding retrieved a real synthetic correction in '+recall()[0].lookupMs+' ms (bridge round trip, simulated speech).');
      }
      assert.equal(await hint.innerText(),en?'Is this the chat?':'是这段对话吗？');
      assert.match(await match.first().innerText(),/“改成二月”|「改成二月」/);
      assert.equal(await match.first().getByText(en?'Open':'打开',{exact:true}).isVisible(),true);
      assert.equal(await topic.inputValue(),query);
      assert.equal(await match.first().getAttribute('aria-describedby'),'assistant-private-thread-search-status');
      await checkRecallFocus('#assistant-private-matches button','related','large');
      // Typing is not a new search. Never present the February suggestion
      // as an answer to the new topic, even while using a phone keyboard.
      const beforeEditing=await choose.inputValue();
      await topic.fill(oversized);
      await assertNeedsEdit();
      const submit=find('private-thread-submit');
      const disabledColor=await submit.evaluate(n=>getComputedStyle(n).backgroundColor);
      await topic.press('Enter');
      await checkRecallFocus('#assistant-private-thread-query','over-limit','large');
      assert.equal(recall().length,1);
      await topic.fill(en?'The wedding in June':'六月那场婚礼');
      assert.equal(await topic.getAttribute('aria-invalid'),null);
      assert.notEqual(await submit.evaluate(n=>getComputedStyle(n).backgroundColor),disabledColor);
      assert(!await match.first().isVisible(),'a previous suggested conversation is stale as soon as the topic changes');
      assert(await match.first().isDisabled());
      assert(await choose.isDisabled());
      assert(!await choose.isVisible());
      assert(await find('private-refresh').isDisabled());
      assert(await find('private-thread-clear').isEnabled());
      assert(await find('private-thread-submit').isEnabled());
      assert.match(await hint.innerText(),en?/Search.*new topic/:/「搜索」.*新话题/);
      assert.equal(await topic.getAttribute('aria-describedby'),'assistant-private-thread-search-status');
      assert.equal(await topic.evaluate(el=>el===document.activeElement),true);
      const editingBox=await topic.evaluate(n=>{
        const r=n.getBoundingClientRect(),pane=document.querySelector('#assistant-workspace-content');
        const label=document.querySelector('#assistant-private-thread-query-label').getBoundingClientRect();
        const hint=document.querySelector('#assistant-private-thread-search-status').getBoundingClientRect();
        const view=pane.getBoundingClientRect();
        return {box:r.toJSON(),width:innerWidth,height:innerHeight,contentWidth:n.scrollWidth,fieldWidth:n.clientWidth,
          labelVisible:hint.bottom-label.top>pane.clientHeight-12||label.top>=view.top-1,
          controlsVisible:r.top>=view.top-1&&hint.bottom<=view.bottom+1,
          paneWidth:pane.clientWidth,paneContent:pane.scrollWidth,hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.id};
      });
      await page.screenshot({path:path.join(artifacts,'recall-editing-large.png')});
      assert(editingBox.labelVisible&&editingBox.controlsVisible&&editingBox.box.left>=0&&editingBox.box.right<=editingBox.width+1&&editingBox.box.height>=44&&
        editingBox.paneContent<=editingBox.paneWidth+1&&editingBox.hit==='assistant-private-thread-query',JSON.stringify(editingBox));
      await topic.fill('');
      assert(!await match.first().isVisible());
      assert.match(await hint.innerText(),en?/All chats/:/全部对话/);
      await topic.fill(' '+query+' ');
      assert(await match.first().isVisible()&&await match.first().isEnabled());
      assert.equal(await choose.inputValue(),beforeEditing);
      assert.equal(recall().length,1,'editing and undo do not resubmit');
      assert.equal(turnPosts().length,3);
      await topic.fill(query);
      pass('Editing a topic hides stale suggestions. Undo restores them without sending or switching conversations.');
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:1280,height:820});
      await picture('recall-related-desktop',match.first());
      assert(await topic.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&n.clientWidth>=256),'the desktop field shows the full topic');
      await page.setViewportSize({width:390,height:844});
      pass('A paraphrased voice topic produces a labeled suggestion from a real retained correction, without switching conversations.');
    }
    await picture('recall',match.first());
    if(semantic&&en)await match.first().press('Enter');
    else if(semantic)await match.first().getByText(en?'Open':'打开',{exact:true}).click();
    else await match.first().click();
    await ready();
    assert.equal(await choose.inputValue(),original);
    if(semantic&&en)assert(await composer.evaluate(node=>node===document.activeElement));
    assert.deepEqual(await pickIds(),['3102','3101']);
    await search(en?'Which video is the longest?':'哪段视频最长？');
    const answer=turnPosts().at(-1);
    assert.equal(answer.parent,undefined);
    assert.deepEqual(answer.response.result.context,february.context);
    assert.match(answer.response.result.reply,/1 minute 43 seconds|1 分钟 43 秒/);
    pass('Spoken recall finds a later correction after reload, waits for a choice and resumes the February videos with a grounded follow-up.');
    if(process.env.PH_JUDE_RECALL_STORY==='1'){
      assert(semantic,'requires the topic lookup journey');
      const order=['3101','3102']; // choose the older clip first, reversing the result order
      const saves=()=>requests.filter(r=>r.method==='POST'&&memoryStoryPath(r.path));
      const title=en?'Back to February':'回到二月';
      const note=en?'The first clip is the shorter one.':'第一段视频更短。';
      assert.deepEqual(await pickIds(),['3102','3101']);
      for(const id of order)await page.locator('.assistant-result .assistant-story-pick[value="'+id+'"]').check();
      assert.deepEqual(await selectedIds(),order);
      const handoff=requests.length;
      await find('shape-story').click();
      await page.locator('#story-workspace').waitFor({state:'visible'});
      assert(requests.slice(handoff).some(r=>r.method==='GET'&&freshReadPath(r.path)&&r.status===200),
        'recheck the actual result before opening a story');
      await saveAndReopen({order,kinds:['video','video'],title,note,name:'recalled-story'});
      assert.equal(turnPosts().length,4,'no duplicate search on story save or reopen');
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Two February clips from the reopened conversation kept author order and text after one explicit save and a full reload.');
      const summary={checks,turns:turnPosts().length,matched:recall().length,storySaves:saves().length,
        order,historyLayouts,blocked,errors};
      fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));
      console.log('RESULT '+JSON.stringify(summary));return;
    }
    if(semantic){
      await page.setViewportSize({width:320,height:720});
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    }
    await command(en?'Where’s our chat from before about Tasmania?':'关于塔斯马尼亚，我们以前的聊天在哪里？');
    await find('private-thread-search-status').waitFor();
    await ready();
    assert.equal(await match.count(),0);
    assert.equal(await choose.inputValue(),original);
    assert.equal(turnPosts().length,4);
    assert.equal(recall().length,2);
    assert.equal(JSON.parse(recall()[1].body).query,en?'Tasmania':'塔斯马尼亚');
    pass('Spoken and typed lookups send the topic alone. A miss leaves the open conversation and its turns intact.');
    if(semantic){
      assert.equal(recall()[1].response.recall,'none');
      assert.match(await hint.innerText(),en?/No matches.*different detail/:/没有匹配的对话.*换个细节/);
      await checkRecallFocus('#assistant-private-thread-query','none','large');
      if(resident){
        assert.equal(recall()[1].vectorReply,'local_questions_v1');
      }else{
        // Only the scripted provider simulates an unavailable model.
        await topic.fill(en?'The sea':'大海');
        await topic.press('Enter');
        await checkRecallFocus('#assistant-private-thread-query','unavailable','large');
        assert.equal(recall()[2].status,200);
        assert.equal(recall()[2].response.recall,'unavailable');
        assert.equal(await topic.getAttribute('aria-describedby'),'assistant-private-thread-search-status');
        assert.match(await hint.innerText(),en?/Topic suggestions unavailable.*word you used/:/话题推荐暂不可用.*当时用过的词/);
        assert.equal(await choose.inputValue(),original);
        assert.equal(await match.count(),0);
      }
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:1280,height:820});
      await topic.fill('二月');
      await topic.press('Enter');
      await checkRecallFocus('#assistant-private-matches button','exact','desktop');
      assert.match(await hint.innerText(),en?/Exact wording.*Choose one to continue/:/原词匹配.*选一段继续聊/);
      assert.equal(recall().length,resident?3:4);
      assert.equal(recall().at(-1).response.recall,undefined);
      assert.equal(recall().at(-1).vectorReply,undefined);
      assert.equal(recall().at(-1).response.threads.length,1);
      assert.equal(await choose.inputValue(),original);
      assert.equal(await turnPosts().length,4);
      await choose.focus();
      await picture('recall-selector-desktop',choose);
      historyLayouts.push({mode:'selector',size:'desktop',height_px:Math.floor((await choose.boundingBox()).height)});
      await page.setViewportSize({width:390,height:844});
      pass(resident?'Resident search abstains on an absent topic and bypasses embeddings on an exact retry.':
        'A no-match topic and unavailable suggestions both return focus to the editable topic. Literal retry still finds exact wording.');
      // Hold the transport once to exercise Stop waiting even on a fast fixture.
      let release;
      const pending=new Promise(resolve=>{release=resolve;});
      await page.route('**/thread-search',async route=>{await pending;await route.abort().catch(()=>{});},{times:1});
      try{
        await find('private-thread-query').fill('The sea');
        await find('private-thread-submit').click();
        await page.locator('#assistant-private-thread-search-status[data-match=checking]').waitFor({timeout:5000});
        assert(!await match.first().isVisible());
        assert.match(await hint.innerText(),en?/Looking for past conversations/:/正在查找以往的对话/);
        await find('cancel').click({timeout:5000});
        await ready();
        assert.equal(await choose.inputValue(),original);
        assert.equal(await find('private-thread-query').inputValue(),'The sea');
        assert.equal(await match.count(),1,'Stop waiting retains the prior result');
        assert(!await match.first().isVisible()&&await match.first().isDisabled(),'cancelled search must not offer a result from February');
        assert.equal(await hint.getAttribute('data-match'),'edited');
        const priorCount=recall().length;
        await topic.fill('二月');
        assert.equal(await hint.getAttribute('data-match'),'exact');
        assert(await match.first().isVisible()&&await match.first().isEnabled());
        assert.equal(recall().length,priorCount);
        assert.equal(turnPosts().length,4);
        pass('Stop waiting keeps the current conversation and the editable topic.');
      }finally{release();}
      if(!resident){
        const priorCount=recall().length;
        const prefix=en?'Continue our conversation about ':'接着上次关于',suffix=en?'':'的对话';
        await command(prefix+oversized+suffix);
        await assertNeedsEdit();
        assert.equal(await topic.evaluate(n=>document.activeElement===n),true);
        assert.equal(recall().length,priorCount);
        assert.equal(turnPosts().length,4,'oversized recall commands stay out of saved messages');
        const detail=en?'Tasmania on April 7, 2024 after the shower and the long walk before it got dark':
          '塔斯马尼亚那次和家人一起去海边散步时大家看到了很特别的海鸟后来我们又走回了山坡上的小木屋一起整理当天拍的照片和视频还做了晚饭的那个周末';
        assert(detail.length>64&&Buffer.byteLength(detail)<=256);
        await topic.fill(detail);
        assert.equal(await topic.getAttribute('aria-invalid'),null);
        await topic.press('Enter');
        await checkRecallFocus('#assistant-private-thread-query','none','corrected');
        assert.equal(JSON.parse(recall().at(-1).body).query,detail);
        await command(prefix+detail+suffix);
        await ready();
        assert.equal(recall().length,priorCount+2);
        assert.equal(JSON.parse(recall().at(-1).body).query,detail);
        assert.equal(await topic.inputValue(),detail);
        assert.equal(await choose.inputValue(),original);
        assert.equal(turnPosts().length,4);
        pass('Long topics stay editable. Rejected input sends nothing. Form and conversation retries send the entire topic.');
        const draft=en?'I am still writing this':'这段话还没写完';
        await composer.fill(draft);
        await voice();
        await page.locator('#assistant-private-thread-search-status[data-match=over-limit]').waitFor();
        await assertNeedsEdit();
        assert.equal(await find('voice-session').getAttribute('data-phase'),'idle');
        assert.equal(await composer.inputValue(),draft);
        assert.equal(recall().length,priorCount+2);
        assert.equal(turnPosts().length,4);
        assert.equal(await choose.inputValue(),original);
        await checkRecallFocus('#assistant-private-thread-query','over-limit','voice');
        pass('A long spoken recall request ends voice mode and offers an edit without posting a turn or overwriting a typed draft.');
      }
    }
    await find('private-management-toggle').click();
    await command(en?'Reset my assistant preferences':'重置我的助手偏好');
    await review.waitFor();
    assert.equal(writes().length,1);
    await find('personal-save').click();
    await review.waitFor({state:'hidden'});
    assert.equal(writes().length,2);
    assert(writes()[1].path.endsWith('/preferences/reset'));
    assert.equal(await find('private-voice-pace').inputValue(),'normal');
    assert.equal(await find('private-reply-length').inputValue(),'');
    assert.equal(await find('private-locale').inputValue(),'');
    pass('No match preserves the active conversation. Reset requires its own confirmation.');
    await command(change);
    await review.waitFor();
    const other=await context.newPage();
    try{
      await other.route(/\/ui\/voice-(?:session-control|turn-timing)\.js/,r=>r.abort());
      await other.goto('https://photohouse.test/ui');
      await other.locator('[href="#assistant-panel"]').first().click();
      await other.locator('#assistant-private-new:enabled').waitFor();
      assert(await other.locator('#assistant-voice-start').isDisabled());
      await other.locator('#assistant-text').fill('Show me videos from March 2026');
      await other.locator('#assistant-send').click();
      await other.locator('#assistant-results .assistant-result').first().waitFor();
      assert.equal(turnPosts().at(-1).response.result.total,2);
      assert(await other.locator('#assistant-voice-start').isDisabled());
      pass('With both voice scripts blocked, typed Search still returns two videos and voice stays off.');
      await other.locator('#assistant-private-management-toggle').click();
      await other.locator('.assistant-private-preferences summary').click();
      await other.locator('#assistant-private-locale').selectOption('en');
      await other.locator('#assistant-private-locale:enabled').waitFor();
      assert.equal(writes().length,3);
      assert.equal(writes().at(-1).status,200);
    }finally{await other.close();}
    await find('personal-save').click();
    await find('personal-save').waitFor({state:'hidden'});
    assert.equal(writes().length,4);
    assert.equal(writes().at(-1).status,409);
    assert.match(await find('personal-note').innerText(),/changed elsewhere|其他地方更改/);
    await find('personal-cancel').click();
    assert.equal(await find('private-locale').inputValue(),'en');
    assert.equal(await find('private-voice-pace').inputValue(),'normal');
    assert.equal(turnPosts().length,5);
    pass('A second tab changes the language between review and Save. The stale preview cannot overwrite it or submit again.');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,turns:turnPosts().length,writes:writes().length,matched:recall().length,historyLayouts,blocked,errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(process.env.PH_TRIP_STORY==='1'){
    assert(voiceSearch);
    const en=crossSearch,find=s=>page.locator('#assistant-'+s),panel=find('plan'),use=find('plan-use');
    const boxes=find('moments').locator('input'),ids=()=>boxes.evaluateAll(nodes=>nodes.filter(n=>n.checked).map(n=>n.value));
    const drafts=()=>requests.filter(r=>r.method==='POST'&&/\/(?:story-workspace|memory-stories)\b/.test(r.path));
    const ask=en?'Find our Taiyuan trip, choose the best moments, and prepare a birthday story':
      '找一下我们太原旅行的照片和视频，挑几个精彩瞬间，准备一个生日故事';
    const ready=async()=>{
      try{await page.waitForFunction(()=>document.querySelectorAll('#assistant-moments input').length===6,null,{timeout:6000});}
      catch(error){
        console.error('Plan readiness',await panel.isVisible(),await panel.textContent(),errors,
          requests.filter(r=>r.path.endsWith('/result-pages')).map(r=>[JSON.parse(r.body).page,r.status]));
        throw error;
      }
    };
    refuseNextPick=true;
    await search(ask);
    assert.equal(turnPosts().length,1);
    assert.equal(JSON.parse(turnPosts()[0].body).text,ask);
    assert.equal(turnPosts()[0].response.result.total,45);
    await find('plan-use:enabled').waitFor({timeout:5000});
    assert(!refuseNextPick);
    assert.equal(await boxes.count(),0);
    await use.click();await ready();
    assert.equal(turnPosts().length,1);
    const initial=await ids();
    assert.equal(new Set(initial).size,6);
    assert(initial.includes('102')&&!initial.includes('2043'));
    const dates=await find('moments').locator('label span').allTextContents();
    assert.equal(new Set(dates).size,6);
    assert.deepEqual(dates,[...dates].sort());
    assert((await find('plan-note').innerText()).includes('45'));
    assert.deepEqual(await selectedIds(),[]);
    assert.equal(await find('story-selection-count').isVisible(),false);
    // Cancel between the explicit click and the fresh authorization receipt.
    const arrived=new Promise(resolve=>arriveFreshCheck=resolve);
    const settled=new Promise(resolve=>settleHeldFreshCheck=resolve);
    holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
    const beforeCancel=requests.length;
    await use.click();
    await arrived;
    await find('plan-cancel').click();
    releaseFreshCheck();await settled;
    await find('private-new:enabled').waitFor();await settleLayout();
    assert(!requests.slice(beforeCancel).some(r=>r.path.endsWith('/result-pages')));
    assert(!await panel.isVisible());
    assert.deepEqual(await selectedIds(),[]);
    assert.equal(drafts().length,0);
    pass('A named trip stays in the reviewed place. Retry uses the same result. Cancel during verification discards the late receipt.');
    const prompt=find('plan-prompt');
    await prompt.waitFor({timeout:4000});
    await page.setViewportSize({width:390,height:844});
    await prompt.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await settleLayout();
    const rect=await prompt.boundingBox();
    assert(rect.height>=44&&rect.x>=0&&rect.x+rect.width<=390);
    await page.screenshot({path:path.join(artifacts,'suggest.png')});
    await prompt.selectOption('birthday');
    assert.equal(await find('text').inputValue(),en?'Choose the best moments and prepare a birthday story':
      '从这些结果里挑几个精彩瞬间，做成生日故事');
    assert(!await prompt.isVisible());
    assert.equal(turnPosts().length,1);
    assert.equal(drafts().length,0);
    await find('text').fill('');
    pass('The suggestion chooser fills a bilingual follow-up for review. Nothing is sent by the chooser.');
    await find('voice-start').click();
    await page.waitForFunction(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening');
    assert(await page.evaluate(()=>window.__phFeed(.35,5120)&&window.__phFeed(0,20480)));
    await ready();
    assert.equal(turnPosts().length,2);
    const voice=turnPosts()[1];
    assert(voice.parent);
    assert.equal(voice.response.result.total,45);
    assert.equal(JSON.parse(voice.body).text,en?'Choose the best moments and prepare a birthday story.':'从这些结果里挑几个精彩瞬间，做成生日故事。');
    assert.deepEqual(await ids(),initial);
    assert.equal(await find('voice-session').getAttribute('data-phase'),'idle');
    assert(!await prompt.isVisible());
    assert.equal(drafts().length,0);
    pass('Simulated speech reuses the trip and returns an identical six-frame proposal in date order, with photo and video.');
    for(const [name,width,height,font] of [['trip-desktop',1280,900,100],['trip-large',320,740,150],['trip-phone',390,844,100]]){
      await page.setViewportSize({width,height});
      await page.evaluate(f=>document.documentElement.style.fontSize=f+'%',font);
      await panel.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await settleLayout();
      const layout=await panel.evaluate(n=>({
        overflow:n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>innerWidth+1,
        reachable:[...n.querySelectorAll('label,button')].every(el=>{
          const r=el.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1;
        })
      }));
      await page.screenshot({path:path.join(artifacts,name+'.png')});
      assert(!layout.overflow&&layout.reachable,JSON.stringify(layout));
      await use.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await settleLayout();
      assert(await use.evaluate(n=>{
        const r=n.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===n;
      }));
    }
    await boxes.nth(initial.findIndex(id=>id!=='102')).focus();
    await page.keyboard.press('Space');
    const approved=await ids();
    assert.equal(approved.length,5);
    assert.match(await use.innerText(),/5$/);
    failNextFreshCheck=503;
    await use.click();
    await find('plan-use:enabled').waitFor({timeout:5000});
    assert(!failNextFreshCheck);
    assert.deepEqual(await ids(),approved);
    await panel.evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));await settleLayout();
    await page.screenshot({path:path.join(artifacts,'retry.png')});
    assert.equal(drafts().length,0);
    const startAt=requests.length;
    await use.focus();
    await page.keyboard.press('Enter');
    await page.locator('#story-workspace').waitFor({state:'visible',timeout:6000});
    await page.locator('#story-chapter-editor .story-chapter-card').first().waitFor({timeout:6000});
    assert.equal(await page.locator('#story-workspace-theme').inputValue(),'birthday');
    const editor=await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(n=>n.value));
    assert.deepEqual(editor,approved);
    assert(requests.slice(startAt).some(r=>freshReadPath(r.path)&&r.status===200));
    assert(requests.slice(startAt).some(r=>r.path.endsWith('/result-pages')&&r.status===200));
    assert.equal(turnPosts().length,2);
    assert.deepEqual(drafts().map(r=>[r.path,r.status]),[['/story-workspace/preview?library=family-a',200]]);
    const outline=JSON.parse(drafts()[0].body);
    assert.equal(outline.theme,'birthday');
    assert.deepEqual(outline.asset_ids.split(','),approved);
    await settleLayout();
    const chapter=page.locator('#story-chapter-editor .story-chapter-card').first();
    await page.screenshot({path:path.join(artifacts,'outline.png')});
    const position=await chapter.evaluate(n=>({focused:n===document.activeElement,
      top:n.getBoundingClientRect().top,header:document.querySelector('.story-workspace-heading').getBoundingClientRect().bottom,
      height:innerHeight}));
    assert(position.focused&&position.top>=position.header-1&&position.top<position.height,JSON.stringify(position));
    await page.locator('#story-selection').evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await settleLayout();
    await page.screenshot({path:path.join(artifacts,'editor.png')});
    pass('Approval rechecks the current result and extra pages. A temporary refusal retains edits. Exactly one unsaved birthday preview opens in the approved order.');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,initial,approved,editor,blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(process.env.PH_STORY_ORDER==='1'){
    assert(voiceSearch);
    const en=crossSearch,dir=en?'Start with childhood':'从小时候讲起';
    const find=suffix=>page.locator('#assistant-'+suffix);
    const selector=find('private-select'),id=await selector.inputValue();
    const panel=find('order'),old=find('order-old'),recent=find('order-new');
    const input=find('order-text'),apply=find('order-apply'),cancel=find('order-cancel');
    const note=find('order-note'),preview=find('order-preview'),current=find('story-selected-list');
    const plans=()=>requests.filter(row=>row.path.endsWith('/story-order'));
    const screenshot=async(name,width,height,font='100%')=>{
      await page.setViewportSize({width,height});
      await page.evaluate(font=>document.documentElement.style.fontSize=font,font);
      await panel.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
      await settleLayout();
      const layout=await panel.evaluate(n=>{
        const hits=[...n.querySelectorAll('button,input')].filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect());
        return {count:hits.length,wide:n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>innerWidth+1,
          small:hits.some(r=>r.height<44||r.width<44),off:hits.some(r=>r.left<0||r.right>innerWidth+1)};
      });
      await page.screenshot({path:path.join(artifacts,name+'.png')});
      assert(layout.count>=2&&!layout.wide&&!layout.small&&!layout.off,JSON.stringify(layout));
    };
    await search('找示例儿童2026年1月的照片');
    assert.equal((await pickIds()).length,20);
    await picks().nth(2).check();
    await find('keep-picks').check();
    await find('result-page-next').click();
    await page.waitForFunction(()=>!document.querySelector('#assistant-result-page-previous').disabled);
    await picks().first().check();
    await find('result-page-next').click();
    await page.locator('.assistant-story-pick[value="101"]').check();
    await find('result-page-return').click();
    await find('result-page-return').waitFor({state:'hidden'});
    await search('只看视频');
    assert.deepEqual(await pickIds(),['102']);
    await picks().first().check();
    const original=await selectedIds();
    assert.equal(original.length,4);
    assert.deepEqual(original.slice(2),['101','102']);
    const chronological=[original[0],original[1],'102','101'];
    const turns=turnPosts().length;
    await page.locator('#assistant-story-selected > summary').click();
    await input.waitFor({timeout:3500});
    await screenshot('order-controls',390,844);
    const previewIds=()=>preview.locator('li').evaluateAll(nodes=>nodes.map(n=>n.textContent.match(/\d+/)[0]));
    await old.focus();await old.press('Space');
    assert.deepEqual(await previewIds(),chronological);
    assert.deepEqual(await selectedIds(),original);
    assert(await find('shape-story').isDisabled());
    await cancel.click();
    assert.deepEqual(await selectedIds(),original);
    assert.equal(plans().length,0);
    pass('Instant date sort is local. Preview and cancel preserve every pick and do not call the planner.');
    await page.locator('#assistant-story-selected > summary').click();
    await find('text').fill(en?'Sort my picks newest first':'把已选画面从晚到早排列');
    await find('send').click();
    assert.deepEqual(await previewIds(),['101','102',original[0],original[1]]);
    await cancel.click();
    await find('voice-start').click();
    await page.waitForFunction(()=>document.querySelector('#assistant-voice-session').dataset.phase==='listening');
    assert(await page.evaluate(()=>window.__phFeed(.35,5120)&&window.__phFeed(0,20480)));
    await apply.waitFor({timeout:5000});
    assert.deepEqual(await previewIds(),chronological);
    assert.deepEqual(await selectedIds(),original);
    assert.equal(await find('voice-session').getAttribute('data-phase'),'idle');
    assert.equal(requests.filter(r=>r.path==='/assistant/v1/transcribe'&&r.status===200).length,1);
    assert.equal(plans().length,0);
    assert.equal(turnPosts().length,turns);
    await cancel.click();
    pass('An explicit typed or simulated voice ordering command opens a preview. Listening ends and the order still needs a click.');
    const form=find('order-form');
    const ask=async text=>{await input.fill(text);await form.locator('button').click();};
    await ask('问'.repeat(171));
    await page.waitForFunction(()=>document.querySelector('#assistant-order-note').textContent.includes('512'));
    assert.equal(plans().length,0);
    await ask('some other theme');
    await page.waitForFunction(()=>/[?？]/.test(document.querySelector('#assistant-order-note').textContent));
    assert.deepEqual(await selectedIds(),original);
    assert.equal(await apply.isVisible(),false);
    await ask(dir);
    await apply.waitFor({timeout:3500});
    assert.equal(plans().length,2);
    assert.equal(plans()[1].status,200);
    const body=JSON.parse(plans()[1].body);
    assert.deepEqual(Object.keys(body).sort(),['expected_revision','library_id','plan_id','text']);
    assert.equal(body.text,dir);
    assert.equal(plans()[1].response.order,'oldest_first');
    assert.deepEqual(await previewIds(),chronological);
    assert.deepEqual(await selectedIds(),original);
    assert(await current.isHidden());
    await page.waitForFunction(()=>{
      const images=[...document.querySelectorAll('#assistant-order-preview img')];
      return images.length===4&&images.every(n=>n.complete&&n.naturalWidth>0);
    },null,{timeout:4000});
    assert.deepEqual(await preview.locator('img').evaluateAll(nodes=>nodes.map(n=>n.src.match(/assets\/(\d+)\//)[1])),chronological);
    await screenshot('order-phone',390,844);
    assert(await preview.evaluate(n=>n.scrollHeight<=n.clientHeight+1),'all four rows fit the ordinary preview');
    await screenshot('order-large',320,740,'150%');
    for(const row of await preview.locator('li').all()){
      await row.scrollIntoViewIfNeeded();
      assert(await row.evaluate(n=>{
        const rect=n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
      }),'each row can be reached at 150% text');
    }
    for(const button of [apply,cancel]){
      await button.scrollIntoViewIfNeeded();
      assert(await button.evaluate(n=>{
        const box=n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
      }));
    }
    await page.screenshot({path:path.join(artifacts,'order-large-confirm.png')});
    await screenshot('order-desktop',1280,900);
    await apply.click();
    assert.deepEqual(await selectedIds(),chronological);
    assert.match(await note.textContent(),en?/Order applied/:/已调整/);
    assert.equal(await input.inputValue(),'');
    assert.equal(turnPosts().length,turns);
    pass('Scripted direction in a real protected route proposes the four dated picks. Only Apply reorders them, including a video between two days and a stable tie across pages.');
    await recent.click();
    assert.deepEqual(await previewIds(),['101','102',original[0],original[1]]);
    await cancel.click();
    // Deliver a real response late, after a user has left Jude. Even a
    // transport that finishes after abort must never revive the old preview.
    await page.evaluate(()=>{
      const send=window.fetch;
      window.fetch=async function(path,options){
        const response=await send.call(window,path,options);
        if(String(path).endsWith('/story-order')){
          window.fetch=send;
          window.__orderSignal=options.signal;
          await new Promise(resolve=>{window.__releaseOrder=resolve;});
        }
        return response;
      };
    });
    await ask(en?'Start from today':'从最近的讲起');
    await page.waitForFunction(()=>!!window.__releaseOrder);
    assert.equal(plans()[2].response.order,'newest_first');
    assert(await find('shape-story').isDisabled());
    await find('workspace-close').click();
    await find('workspace-dialog').waitFor({state:'hidden'});
    const aborted=await page.evaluate(()=>{window.__releaseOrder();return window.__orderSignal.aborted;});
    assert(aborted,'closing Jude cancels the suggestion request');
    await page.locator('[href="#assistant-panel"]').first().click();
    await find('workspace-dialog').waitFor({state:'visible'});
    await settleLayout();
    assert(await preview.isHidden());
    assert.equal(await input.inputValue(),'');
    assert.deepEqual(await selectedIds(),chronological);
    pass('Closing Jude cancels a pending suggestion. A late reply cannot change the approved order or reopen a preview.');
    const resume=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('photohouse.assistant.story-selection.v1')));
    assert.deepEqual(resume.picks.map(p=>p.id),chronological);
    assert(!JSON.stringify(resume).includes(dir));
    await page.reload();await page.locator('#grid .asset').first().waitFor();
    if(!await find('workspace-dialog').isVisible())await page.locator('[href="#assistant-panel"]').first().click();
    if(!await selector.isVisible())await find('private-management-toggle').click();
    await selector.selectOption(id);
    await page.waitForFunction(()=>document.querySelectorAll('#assistant-story-selected-list [data-asset-id]').length===4);
    assert.deepEqual(await selectedIds(),chronological);
    assert.equal(await input.inputValue(),'');
    assert.equal(plans().length,3);
    const startAt=requests.length;
    await find('shape-story').click();
    await page.locator('#story-workspace').waitFor({state:'visible'});
    const editor=await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(n=>n.value));
    assert.deepEqual(editor,chronological);
    assert(requests.slice(startAt).some(r=>freshReadPath(r.path)&&r.status===200));
    assert(requests.slice(startAt).some(r=>r.path.endsWith('/result-pages')&&r.status===200));
    assert(!requests.some(r=>r.method==='POST'&&/\/(?:story-workspace|memory-stories)\b/.test(r.path)));
    assert.equal(turnPosts().length,turns);
    await page.locator('#story-selection').scrollIntoViewIfNeeded();await settleLayout();
    await page.screenshot({path:path.join(artifacts,'editor.png')});
    pass('Reload keeps the approved order only. Fresh Search and earlier page checks open the editor in order with no save or draft generation.');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,original,editor,turns,plans:plans().length,blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(process.env.PH_DIALOG_RESUME==='1'){
    assert(voiceSearch,'use the generated January library');
    const en=crossSearch,composer=page.locator('#assistant-text'),go=page.locator('#assistant-send');
    const next=page.locator('#assistant-turn-trail-list > li:last-child #assistant-next-question');
    const selection=page.locator('#assistant-private-select');
    const id=await selection.inputValue();
    const threadStart=turnPosts().length;
    const draftSuggestion=async words=>{
      const count=turnPosts().length;
      await next.waitFor({timeout:3500});
      assert.equal(await next.textContent(),words);
      assert.equal(await page.locator('#assistant-next-question').count(),1);
      await next.press('Enter');
      assert.equal(await composer.inputValue(),words);
      assert.equal(turnPosts().length,count);
    };
    const submitDraft=async()=>{
      const before=turnPosts().length;
      await go.click();
      await page.locator('#assistant-private-new:enabled').waitFor({state:'attached'});
      assert.equal(turnPosts().length,before+1);
      return turnPosts().at(-1).response.result;
    };
    const capture=async(name,target)=>{
      await target.evaluate(node=>node.scrollIntoView({block:'center'}));
      await settleLayout();
      assert(await target.evaluate(n=>{
        const r=n.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1&&r.height>=44&&
          n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),name);
      await page.screenshot({path:path.join(artifacts,name+'.png')});
    };
    await page.setViewportSize({width:390,height:844});
    await search('Show me videos from March 2026');
    assert.deepEqual(await pickIds(),['3104','3103']);
    assert.equal(await next.count(),0,'one measured length does not justify offering a comparison');
    await search('改成二月');
    assert.deepEqual(await pickIds(),['3102','3101']);
    const february=turnPosts().at(-1).response.result;
    assert.deepEqual(february.filters,{date:{from:'2026-02-01',to:'2026-02-28'},media:['video']});
    await capture('video-offer',next);
    await draftSuggestion(en?'Which video is the longest?':'哪段视频最长？');
    const comparison=await submitDraft();
    assert.deepEqual(comparison.context,february.context);
    assert.match(comparison.reply,/1 minute 43 seconds|1 分钟 43 秒/);
    await draftSuggestion(en?'How long to watch all these videos?':'看完这些视频要多久？');
    const runtime=await submitDraft();
    assert.deepEqual(runtime.context,february.context);
    assert.match(runtime.reply,/2 minutes|2 分钟/);
    assert.equal(await next.count(),0,'avoid bouncing between the same two suggestions');
    for(const aside of ['What filters are active?','一共有多少项？']){
      await search(aside);
      const answer=turnPosts().at(-1).response.result;
      assert.deepEqual(answer.context,february.context);
      assert.equal(answer.total,2);
      assert.equal(await next.count(),0,'a side question must not restart the same suggestions');
    }
    await search(en?'那哪一段最短呢？':"Which one’s the shortest?");
    const opposite=turnPosts().at(-1).response.result;
    assert.deepEqual(opposite.context,february.context);
    assert.match(opposite.reply,/17 秒|17 seconds/);
    assert.equal(opposite.effect,null);
    pass('After a month correction, video comparisons survive filter and count questions across languages without launching playback.');
    await search('找示例儿童2026年1月的照片');
    const first=turnPosts().at(-1).response.result;
    assert.equal(first.kind,'results');
    assert(first.total>20);
    const peak=en?'Which day had the most photos?':'哪天拍的照片最多？';
    await next.waitFor({timeout:4000});
    assert.equal(await next.textContent(),peak);
    await capture('next-question',next);
    const stale=await next.elementHandle();
    await composer.fill('Unsent draft');
    await composer.evaluate(n=>{
      window.cardChanges=[];
      window.cardObserver=new MutationObserver(events=>window.cardChanges.push(...events));
      for(const id of ['assistant-results','assistant-story-selected-list']){
        window.cardObserver.observe(document.getElementById(id),{attributes:true,childList:true,subtree:true,characterData:true});
      }
    });
    await composer.press('Space');
    await composer.press('Backspace');
    assert.equal(await composer.evaluate(()=>{
      window.cardObserver.disconnect();
      return window.cardChanges.length;
    }),0,'typing must leave existing results and picks alone');
    await stale.evaluate(n=>n.click());
    assert.equal(await composer.inputValue(),'Unsent draft');
    assert.equal(await next.count(),0);
    await composer.fill('');
    await draftSuggestion(peak);
    assert.deepEqual((await submitDraft()).context,first.context);
    await draftSuggestion(en?'Only the day with the most photos':'只看照片最多的那一天');
    const narrowed=await submitDraft();
    assert.deepEqual(narrowed.filters.date,{from:'2026-01-01',to:'2026-01-01'});
    assert.deepEqual(narrowed.filters.people,first.filters.people);
    assert.equal(await next.count(),0);
    pass('A suggestion uses dated photos across the visible cards. The answer counts every page, then offers a day filter. Only explicit Send searches.');
    await search('找示例儿童2026年的照片');
    const original=turnPosts().at(-1).response;
    await picks().first().check();
    await page.locator('#assistant-keep-picks').check();
    await page.locator('#assistant-result-page-next').click();
    await page.waitForFunction(()=>!document.querySelector('#assistant-result-page-previous').disabled);
    await picks().first().check();
    const kept=await selectedIds();
    assert.equal(kept.length,2);
    await page.locator('#assistant-result-page-return').click();
    await page.locator('#assistant-result-page-return').waitFor({state:'hidden'});
    await search('Show me videos from the fifteenth');
    const ask=turnPosts().at(-1).response;
    assert.equal(ask.result.kind,'clarification');assert.match(ask.result.reply,/Which month in 2026/);
    const resumeKey='photohouse.assistant.story-selection.v1';
    const held=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),resumeKey);
    assert.equal(held.request_id,ask.request_id);
    assert(held.waiting&&held.picks.every(p=>p.origin===original.request_id));
    assert(!/fifteenth|month|thumbnail|duration|taken_at|example|示例/.test(JSON.stringify(held)));
    const reopenAt=requests.length;
    // Releasing the optional paging check between pointer down and up
    // changes the voice prompt. The picker must still receive this tap.
    let release;
    const late=page.waitForRequest(req=>new URL(req.url()).pathname==='/assistant/workspace/v1/result-page-capabilities');
    holdResultAvailability={wait:new Promise(resolve=>{release=resolve;})};
    await page.reload();await page.locator('#grid .asset').first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.lang),en?'en':'zh-CN');
    if(!await page.locator('#assistant-workspace-dialog').isVisible())await page.locator('[href="#assistant-panel"]').first().click();
    const menu=page.locator('#assistant-private-management-toggle');
    try{
      await late;
      await menu.scrollIntoViewIfNeeded();
      const bounds=await menu.boundingBox(),x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2;
      await page.mouse.move(x,y);await page.mouse.down();
      release();
      await page.waitForFunction(()=>!document.querySelector('#assistant-voice-start').disabled);
      await settleLayout();
      const after=await menu.boundingBox();
      await page.mouse.up();
      assert(Math.abs(after.y-bounds.y)<1,'the voice prompt changed the picker position');
    }finally{release();}
    await selection.selectOption(id);
    await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
    await page.locator('#assistant-story-selection-count').waitFor({timeout:5000});
    assert.match(await count(),/2 *\/ *24/);
    assert.equal(await resultCards.count(),0);
    assert.deepEqual(await selectedIds(),[]);
    assert(!requests.slice(reopenAt).some(r=>r.path.endsWith('/result-pages')||r.method==='POST'&&r.path.endsWith('/turns')));
    assert(await page.locator('#assistant-shape-story').isDisabled());
    refuseNextPick=process.env.PH_PICK_RETRY==='1';
    await search('一月');
    const answer=turnPosts().at(-1).response.result;
    assert.deepEqual(answer.filters,{...original.result.filters,date:{from:'2026-01-15',to:'2026-01-15'},media:['video']});
    assert.deepEqual(await pickIds(),['102']);
    if(process.env.PH_PICK_RETRY==='1'){
      const retry=page.locator('#assistant-retry-picks');
      await retry.waitFor({timeout:3500});
      assert.deepEqual(await selectedIds(),[]);
      assert(await page.locator('#assistant-shape-story').isDisabled());
      assert.match(await page.locator('#assistant-story-selection-status').innerText(),en?/Couldn’t verify/:/暂时无法核对/);
      await capture('retry',retry);
      const before=turnPosts().length;
      await composer.fill('keep this draft');
      await retry.click();
      await retry.waitFor({state:'hidden',timeout:3500});
      assert.equal(await composer.inputValue(),'keep this draft');
      assert.equal(turnPosts().length,before);
      await composer.fill('');
      pass('A 503 on the prior page offers an explicit retry. No picks leak, no search is repeated and the draft survives.');
    }
    assert.deepEqual(await selectedIds(),kept);
    const reads=requests.slice(reopenAt).filter(r=>r.path.endsWith('/result-pages')&&r.status===200);
    assert.deepEqual(reads.map(r=>r.response.page).sort(),[1,2]);
    assert(reads.every(r=>r.response.pick_source===original.request_id));
    pass('After a reload, Jude holds only the count. A Chinese answer to an English question restores both pages of picks and the January video separately.');
    await search('只看31号');
    assert.equal(turnPosts().at(-1).response.result.total,0);
    assert.deepEqual(await selectedIds(),kept);
    const empty=turnPosts().at(-1).response.result.context;
    for(const aside of ['How many?', '现在筛选了哪些条件？']){
      await search(aside);
      assert.deepEqual(turnPosts().at(-1).response.result.context,empty);
      assert.equal(await next.textContent(),en?'Back to the last matches':'回到上次有结果的搜索');
    }
    await draftSuggestion(en?'Back to the last matches':'回到上次有结果的搜索');
    assert.deepEqual((await submitDraft()).context,answer.context);
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await capture('story-offer',next);
    await draftSuggestion(en?'Make a story from my picks':'把已选画面编成故事');
    await settleLayout();
    const controls=await page.evaluate(()=>['workspace-title','voice-start','text','send','workspace-close'].map(id=>{
      const n=document.getElementById('assistant-'+id),r=n.getBoundingClientRect();
      return {id,top:Math.round(r.top),bottom:Math.round(r.bottom),
        reachable:r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1&&
          (id==='workspace-title'||r.height>=44)&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    }));
    await page.screenshot({path:path.join(artifacts,'large-composer.png')});
    assert(controls.every(c=>c.reachable),JSON.stringify(controls));
    const beforeReview=turnPosts().length;
    await go.click();
    await page.locator('#assistant-story-selected[open]').waitFor({state:'visible'});
    assert.equal(turnPosts().length,beforeReview);
    assert.deepEqual(await selectedIds(),kept);
    assert.equal(requests.some(r=>r.method==='POST'&&/\/(?:story-workspace|memory-stories)\b/.test(r.path)),false);
    pass('Only a prior match offers a way back. The follow-up for two picks opens an ordered review without a story write.');
    if(process.env.PH_DIALOG_SAVE==='1'){
      // The two photos originate from separate pages of the earlier
      // result. Include the video from the corrected search only by hand.
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      assert.deepEqual(await pickIds(),['102']);
      await picks().first().check();
      const order=[...kept,'102'];
      assert.deepEqual(await selectedIds(),order);
      const handoff=requests.length;
      await page.locator('#assistant-shape-story').click();
      await page.locator('#story-workspace').waitFor({state:'visible'});
      const checks=requests.slice(handoff);
      assert(checks.some(r=>r.method==='GET'&&freshReadPath(r.path)&&r.status===200));
      const verified=checks.filter(r=>r.path.endsWith('/result-pages')&&r.status===200);
      assert.deepEqual(verified.map(r=>r.response.page).sort(),[1,2]);
      assert(verified.every(r=>r.response.pick_source===original.request_id));
      await saveAndReopen({order,kinds:['photo','photo','video'],name:'recovered-mixed',
        title:en?'Two pictures and a January clip':'两张照片和一月的视频',
        note:en?'I kept the clip for last.':'我把视频留在了最后。'});
      assert.equal(turnPosts().length,beforeReview,'editing and reading never issue another turn');
      pass('Two earlier Search pages and the corrected January video survive one save and reload in the chosen order.');
    }
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,turns:turnPosts().length-threadStart,requests:requests.length,blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(threadCapacity){
    const composer=page.locator('#assistant-text'),selector=page.locator('#assistant-private-select');
    const thread=await selector.inputValue();
    await search('找示例儿童的照片');
    assert.equal(turnPosts().at(-1).status,200);
    const cards=await pickIds();
    assert.equal(cards.length,20);
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await search('只看2026年的');
    assert.equal(turnPosts().at(-1).status,429);
    assert.equal(turnPosts().at(-1).response.error,'assistant_thread_full');
    const status=page.locator('#assistant-status');
    assert.match(await status.innerText(),/对话已满.*新对话/);
    const visibleHint=page.locator('#assistant-send-shortcut');
    assert.match(await visibleHint.innerText(),/对话已满.*新对话/);
    assert(await visibleHint.evaluate(node=>{
      const rect=node.getBoundingClientRect();
      return rect.top>=0&&rect.bottom<=innerHeight&&node.scrollWidth<=node.clientWidth;
    }));
    assert.equal(await page.locator('#assistant-send').isHidden(),true);
    assert.equal(await composer.inputValue(),'只看2026年的');
    assert.equal(await selector.inputValue(),thread);
    assert.deepEqual(await pickIds(),cards);
    assert.equal(turnPosts().length,2);
    assert.equal(await page.locator('#assistant-clear').isEnabled(),true);
    await page.screenshot({path:path.join(artifacts,'thread-full-phone.png'),animations:'disabled'});
    await page.locator('#assistant-clear').click();
    await page.waitForFunction(old=>{
      const selected=document.querySelector('#assistant-private-select');
      return selected.value&&selected.value!==old&&!document.querySelector('#assistant-private-new').disabled;
    },thread);
    assert.equal(await composer.inputValue(),'只看2026年的');
    assert.equal(turnPosts().length,2);
    assert.deepEqual(await pickIds(),[]);
    assert.doesNotMatch(await visibleHint.innerText(),/对话已满/);
    assert.doesNotMatch(await status.innerText(),/对话已满/);
    assert.equal(await page.locator('#assistant-send').isVisible(),true);
    await search('找2026年的照片');
    assert.equal(turnPosts().at(-1).status,200);
    assert.deepEqual(turnPosts().at(-1).response.result.filters,{date:{from:'2026-01-01',to:'2026-12-31'},media:['image']});
    assert.equal(turnPosts().length,3);
    pass('Full conversation keeps the question and current photos until an explicit fresh start with independent filters');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,turns:turnPosts().length,requests:requests.length,blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(voiceSearch){
    const waitPhase=async phase=>{
      await page.waitForFunction(p=>[p,'paused'].includes(document.querySelector('#assistant-voice-session').dataset.phase),phase);
      assert.equal(await page.locator('#assistant-voice-session').getAttribute('data-phase'),phase,
        await page.locator('#assistant-voice-session-status').innerText());
    };
    const speak=async()=>{
      await waitPhase('listening');
      assert(await page.evaluate(()=>window.__phFeed(.35,5120)&&window.__phFeed(0,20480)));
    };
    const finishPlayback=async()=>{
      await page.evaluate(()=>window.__phVoicePlayers.at(-1).dispatchEvent(new Event('ended')));
      await waitPhase('listening');
    };
    const transcripts=()=>requests.filter(item=>item.method==='POST'&&item.path==='/assistant/v1/transcribe');
    const freshReads=()=>requests.filter(item=>item.method==='GET'&&freshReadPath(item.path));
    const speech=()=>requests.filter(item=>item.method==='POST'&&/\/requests\/[^/]+\/speech$/.test(item.path));
    const speakNextPage=async(target=2)=>{
      const next=page.waitForResponse(response=>response.request().method()==='POST'&&
        new URL(response.url()).pathname.endsWith('/result-pages'));
      await speak();
      const response=await next;
      assert.equal(response.status(),200);
      assert.equal((await response.json()).page,target);
      await waitPhase('listening');
      assert.match(await page.locator('#assistant-voice-session-status').innerText(),new RegExp(String((target-1)*20+1)));
    };
    const composer=page.locator('#assistant-text');
    const filterJump=page.locator('#assistant-filter-jump');
    const checkFilters=async(phase,kind)=>{
      const before=[transcripts().length,turnPosts().length,speech().length,freshReads().length];
      await filterJump.waitFor({state:'visible',timeout:3000});
      const label=await filterJump.innerText();
      assert.match(label,/2026年1月|Jan 2026/);
      assert.match(label,kind==='video'?/视频|Video/:/照片|Photo/);
      assert.doesNotMatch(label,/Sample|示例|301/);
      const x=await page.locator('#assistant-results').evaluate(el=>el.scrollLeft);
      await filterJump.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-search-summary-title');
      const summary=await page.locator('#assistant-search-summary-items').innerText();
      assert.match(summary,/2026-01-01.*2026-01-31/);
      assert.match(summary,/Sample|示例/);
      await checkPhoneControls();
      assert(await page.locator('#assistant-search-summary-title').evaluate(el=>{
        const r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }));
      await page.locator('#assistant-filter-return').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-results');
      assert.equal(await page.locator('#assistant-results').evaluate(el=>el.scrollLeft),x);
      assert.equal(await composer.inputValue(),'A separate unsent question');
      assert.deepEqual([transcripts().length,turnPosts().length,speech().length,freshReads().length],before);
      await waitPhase(phase);
    };
    const checkPhoneControls=async()=>{
      const metrics=await page.evaluate(()=>{
        const dialog=document.getElementById('assistant-workspace-dialog');
        const visible=['assistant-voice-pause','assistant-voice-end'].every(id=>{
          const button=document.getElementById(id),box=button.getBoundingClientRect();
          return box.top>=0&&box.bottom<=innerHeight&&box.height>=44&&
            button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
        });
        return {visible,extraDialogHeight:dialog.scrollHeight-dialog.clientHeight};
      });
      assert.deepEqual(metrics,{visible:true,extraDialogHeight:0},'only the conversation should scroll on a normal phone');
    };
    await page.setViewportSize({width:390,height:844});
    await composer.fill('A separate unsent question');
    await page.locator('#assistant-voice-start').click();
    await speak();
    await waitPhase('speaking');
    const first=turnPosts().at(-1);
    assert(first.parent&&first.parent===transcripts().at(-1).id);
    assert.deepEqual(first.response.result.filters.date,{from:'2026-01-01',to:'2026-01-31'});
    assert.deepEqual(first.response.result.filters.people,{ids:['301'],match:'any'});
    assert.deepEqual(first.response.result.filters.media,['image']);
    assert(first.response.result.total>=44);
    assert.equal(await page.locator('#assistant-results .assistant-thumbnail-time').count(),0);
    if(process.env.PH_PLACE_RETURN==='1'){
      const next=page.locator('#assistant-turn-trail-list > li:last-child #assistant-next-question');
      const samePlace=async (words,kind='results')=>{
        await finishPlayback();
        await speak();
        await waitPhase('speaking');
        const current=turnPosts().at(-1);
        assert.equal(JSON.parse(current.body).text,words);
        assert.equal(current.path,first.path);
        assert.equal(current.parent,transcripts().at(-1).id);
        assert.equal(speech().at(-1).parent,current.id);
        assert.equal(current.response.result.kind,kind,current.response.result.reply);
        assert.equal(current.response.result.effect,null);
        assert.equal(await composer.inputValue(),'A separate unsent question');
        assert.equal(await next.count(),0);
        await checkPhoneControls();
        return current.response.result;
      };
      const place=await samePlace('第一张照片是在哪儿拍的？');
      assert.match(place.reply,/示例地区/);
      const recent=await samePlace('Any videos from there?');
      assert.deepEqual(recent.filters,{...first.response.result.filters,locations:['601'],media:['video']});
      assert.deepEqual(await pickIds(),['102']);
      const earlier=await samePlace('Show me earlier videos at the same place','clarification');
      assert.match(earlier.reply,/How far back/);
      assert.deepEqual(earlier.context,recent.context);
      const past=await samePlace('往前一年');
      assert.deepEqual(past.filters,{...recent.filters,date:{from:'2025-01-01',to:'2025-01-31'}});
      assert.deepEqual(await pickIds(),['3105']);
      const video=page.locator('#assistant-turn-trail-list > li:last-child #assistant-results [data-asset-id="3105"]');
      await video.waitFor({state:'visible'});
      assert.match(past.reply,/2025年1月20日/);
      assert.doesNotMatch(past.reply,/301|601|Sample Child|Example region/);
      await page.screenshot({path:path.join(artifacts,'voice-year.png')});
      assert.deepEqual((await samePlace('Go back to the previous search.')).context,recent.context);
      const monthQuestion=await samePlace('同一地点早一点的视频呢？','clarification');
      assert.match(monthQuestion.reply,/2026 年 1 月/);
      assert.deepEqual(monthQuestion.context,recent.context);
      const november=await samePlace('Two months, please.');
      assert.deepEqual(november.filters,{...recent.filters,date:{from:'2025-11-01',to:'2025-11-30'}});
      assert.deepEqual(await pickIds(),['3106']);
      const clip=page.locator('#assistant-turn-trail-list > li:last-child #assistant-results [data-asset-id="3106"]');
      await clip.waitFor({state:'visible'});
      await clip.evaluate(el=>el.scrollIntoView({block:'center'}));await settleLayout();
      await page.screenshot({path:path.join(artifacts,'voice-month.png')});
      assert.deepEqual((await samePlace('Go back to the previous search.')).context,recent.context);
      const checkQuestion=async (result,previous,file)=>{
        assert.equal(result.kind,'clarification');
        assert.deepEqual(result.context,previous.context);
        assert.deepEqual(result.items,previous.items);
        assert.equal(result.effect,null);
        assert.deepEqual(await pickIds(),[],'prior matches must not appear as answers to the clarification');
        assert.equal(await page.locator('#assistant-turn-trail-list #assistant-result-block').count(),0);
        const question=page.locator('#assistant-turn-trail-list > li:last-child > .assistant-turn-trail-text').last();
        await question.waitFor({state:'visible'});await settleLayout();
        assert.equal(await question.innerText(),result.reply);
        assert(await question.evaluate(el=>{
          const pane=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
          const r=el.getBoundingClientRect();
          return r.top>=pane.top-1&&r.bottom<=pane.bottom+1&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }),'the missing date question should be visible without manual scrolling');
        await page.screenshot({path:path.join(artifacts,file)});
      };
      await samePlace('Show me earlier videos at the same place','clarification');
      const needsYear=await samePlace('November','clarification');
      assert.equal(needsYear.reply,'Which year do you mean for November?');
      await checkQuestion(needsYear,recent,'clarify-year.png');
      assert.deepEqual((await samePlace(crossSearch?'2025年':'二零二五年的。')).context,november.context);
      await clip.waitFor({state:'visible'});
      assert.deepEqual(await pickIds(),['3106']);
      await settleLayout();
      assert(await clip.locator('.assistant-thumbnail-open').evaluate(el=>{
        const r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }),'the November preview belongs under the final reply and is on screen');
      await page.screenshot({path:path.join(artifacts,'spoken-answer.png')});
      assert.deepEqual((await samePlace('Go back to the previous search.')).context,recent.context);
      pass('A spoken month asks for the year, then a Chinese year restores the exact November clip.');
      await page.locator('#assistant-voice-end').click();
      await waitPhase('idle');
      assert.deepEqual(await pickIds(),['102']);
      assert.equal(await composer.inputValue(),'A separate unsent question');
      assert.equal(await next.count(),0);
      pass('A spoken place, media change, clarification, short answer and undo retain the person, show the right clip and protect a typed draft.');
      await composer.fill('');
      const prompt=crossSearch?'Same place, a year earlier?':'同一个地方，往前一年呢？';
      await next.waitFor({state:'visible'});
      assert.equal(await next.innerText(),prompt);
      const old=await next.elementHandle();
      await picks().first().check();
      assert.equal(await next.count(),0,'a suggestion must not discard a picked video');
      await old.evaluate(button=>button.click());
      assert.equal(await composer.inputValue(),'');
      await picks().first().uncheck();
      await next.waitFor({state:'visible'});
      const layouts=[];
      for(const [width,height,size,suffix] of [[320,720,'','-narrow'],[390,844,'',''],[390,844,'125%','-large'],[1280,900,'','-desktop']]){
        await page.setViewportSize({width,height});
        await page.evaluate(font=>document.documentElement.style.fontSize=font,size);
        await settleLayout();
        const dialog=page.getByRole('dialog',{name:crossSearch?'Jude · PhotoHouse Assistant':'小贾 · 拾光助手',exact:true});
        assert(await dialog.getByRole('textbox',{name:crossSearch?'What would you like to find?':'你想找什么？',exact:true}).isVisible(),
          'compact layout keeps the full dialog and input names at '+width+'px '+size);
        if(width<=390)layouts.push(await page.evaluate(phoneChatMetrics));
        await next.evaluate(n=>n.scrollIntoView({block:'center'}));await settleLayout();
        assert(await next.evaluate(el=>{
          const r=el.getBoundingClientRect();
          return r.left>=0&&r.right<=innerWidth+1&&r.height>=44&&el.scrollWidth<=el.clientWidth+1&&
            el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }),'the place suggestion fits and can be reached at '+width+'px '+size);
        await page.screenshot({path:path.join(artifacts,'place-offer'+suffix+'.png')});
      }
      fs.writeFileSync(path.join(artifacts,'layouts.json'),JSON.stringify(layouts,null,2));
      for(const layout of layouts){
        assert.deepEqual([...layout.unreachable,...layout.unreadable,...layout.overflows],[],JSON.stringify(layout));
        assert(layout.outerScroll<=1,JSON.stringify(layout));
        assert(layout.conversation>=(layout.width===320?360:layout.font==='16px'?505:430),
          'Leave room for a reply, its follow-up and the matching clip '+JSON.stringify(layout));
      }
      if(crossSearch)await next.press('Enter');
      else await next.click();
      assert.equal(await composer.inputValue(),prompt);
      assert.equal(turnPosts().length,13);
      await page.locator('#assistant-send').click();
      await page.locator('#assistant-private-new:enabled').waitFor({state:'attached'});
      assert.equal(turnPosts().length,14);
      assert.deepEqual(turnPosts().at(-1).response.result.context,past.context);
      await video.waitFor({state:'visible'});
      assert.equal(await next.count(),0);
      assert.deepEqual(await pickIds(),['3105']);
      pass('The editable previous-year suggestion waits for Send, protects picks and shows the same result as speech.');
      await page.setViewportSize({width:390,height:844});
      await search('Show me earlier videos at the same place');
      assert.match(turnPosts().at(-1).response.result.reply,/January 2025/);
      await search('两个月吧');
      const empty=turnPosts().at(-1).response.result;
      assert.deepEqual(empty.filters,{...past.filters,date:{from:'2024-11-01',to:'2024-11-30'}});
      assert.equal(empty.total,0);
      assert.deepEqual(await pickIds(),[]);
      const back=crossSearch?'Back to the last matches':'回到上次有结果的搜索';
      assert.equal(await next.count(),1,'an intervening clarification must not hide recovery after an empty month');
      assert.equal(await next.innerText(),back);
      await next.evaluate(el=>el.scrollIntoView({block:'center'}));await settleLayout();
      await page.screenshot({path:path.join(artifacts,'recover-month.png')});
      await next.click();
      assert.equal(await composer.inputValue(),back);
      assert.equal(turnPosts().length,16);
      await page.locator('#assistant-send').click();
      await page.locator('#assistant-private-new:enabled').waitFor({state:'attached'});
      assert.equal(turnPosts().length,17);
      assert.deepEqual(turnPosts().at(-1).response.result.context,past.context);
      await video.waitFor({state:'visible'});
      assert.deepEqual(await pickIds(),['3105']);
      pass('An empty month after a clarification offers an editable return to the last matching clip.');
      await search('找示例儿童2026年1月的照片');
      assert.deepEqual(turnPosts().at(-1).response.result.context,first.response.result.context);
      await search('Where was the first photo taken?');
      assert.match(turnPosts().at(-1).response.result.reply,/Example region/);
      await search('Show me earlier videos at the same place');
      assert.match(turnPosts().at(-1).response.result.reply,/January 2026/);
      await search('2025年11月');
      assert.equal(turnPosts().length,21);
      assert.deepEqual(turnPosts().at(-1).response.result.context,november.context);
      assert.deepEqual(await pickIds(),['3106']);
      await clip.waitFor({state:'visible'});
      await clip.evaluate(el=>el.scrollIntoView({block:'center'}));await settleLayout();
      await page.screenshot({path:path.join(artifacts,'explicit-month.png')});
      pass('An explicit month keeps the place from a photo answer and finds the same clip as the spoken offset.');
      await search('找示例儿童2026年1月的照片');
      const photos=turnPosts().at(-1).response.result;
      await search('第一张照片是在哪儿拍的？');
      await search('同一地点早一点的视频呢？');
      await search('2025年');
      const needsMonth=turnPosts().at(-1).response.result;
      assert.match(needsMonth.reply,/2025.*哪个月/);
      await checkQuestion(needsMonth,photos,'clarify-month.png');
      await search('November');
      assert.equal(turnPosts().length,26);
      assert.deepEqual(turnPosts().at(-1).response.result.context,november.context);
      assert.deepEqual(await pickIds(),['3106']);
      await clip.waitFor({state:'visible'});
      pass('A typed year asks for the month and keeps the reviewed place, person and requested videos.');
      assert(!requests.some(r=>r.path.startsWith('/assets/detail/')));
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      const summary={checks,turns:turnPosts().length,spoken:transcripts().length,replies:speech().length,
        blockedOrigins:blocked,pageErrors:errors};
      fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));
      console.log('RESULT '+JSON.stringify(summary));return;
    }
    if(crossSearch){
      await page.locator('#assistant-voice-end').click();
      await waitPhase('idle');
      await page.locator('#assistant-result-page-next').click();
      await page.waitForFunction(()=>!document.querySelector('#assistant-result-page-previous').disabled);
      const kept=(await pickIds())[0];
      assert(!first.response.result.items.some(item=>item.id===kept));
      await picks().first().check();
      await page.locator('#assistant-keep-picks').check();
      assert.match(await page.locator('[data-i18n="assistantStoryHelp"]').innerText(),/Make a story from my picks/);
      await page.locator('#assistant-voice-start').click();
      await speak();
      await waitPhase('speaking');
      const second=turnPosts().at(-1);
      assert.equal(second.parent,transcripts().at(-1).id);
      assert.deepEqual(second.response.result.filters,{...first.response.result.filters,media:['video']});
      assert.deepEqual(await selectedIds(),[kept]);
      assert.deepEqual(await pickIds(),['102']);
      const nextSpoken=async()=>{
        await finishPlayback();
        await speak();
        await waitPhase('speaking');
        const next=turnPosts().at(-1);
        assert.equal(next.parent,transcripts().at(-1).id);
        return next.response.result;
      };
      const year=await nextSpoken();
      assert.deepEqual(year.filters.date,{from:'2026-01-01',to:'2026-12-31'});
      assert.deepEqual((await nextSpoken()).context,first.response.result.context);
      assert.deepEqual(await selectedIds(),[kept]);
      assert.deepEqual((await nextSpoken()).context,year.context);
      const ask=await nextSpoken();
      assert.equal(ask.kind,'clarification');
      assert.match(ask.reply,/Which month in 2026/);
      assert.equal(await resultCards.count(),0);
      assert.deepEqual(await selectedIds(),[]);
      assert.match(await page.locator('#assistant-story-selection-status').innerText(),/on hold/);
      assert(await page.locator('#assistant-shape-story').isDisabled());
      const reply=await nextSpoken();
      assert.deepEqual(reply.filters,{...second.response.result.filters,date:{from:'2026-01-15',to:'2026-01-15'}});
      assert.deepEqual(await selectedIds(),[kept]);
      assert.deepEqual(await pickIds(),['102']);
      pass('Two searches back restores the month. An English question and Chinese answer keep the original photo separate from video matches.');
      const empty=await nextSpoken();
      assert.equal(empty.kind,'results');
      assert.equal(empty.total,0);
      assert.deepEqual(await pickIds(),[]);
      assert.deepEqual(await selectedIds(),[kept]);
      await finishPlayback();
      await speak();
      await waitPhase('idle');
      await page.locator('#assistant-story-selected[open]').waitFor({state:'visible'});
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-shape-story');
      assert.equal(await page.evaluate(()=>window.__phTracksStopped===window.__phGetUserMediaCalls),true);
      await settleLayout();
      await page.screenshot({path:path.join(artifacts,'voice-review-en.png')});
      const opening=requests.length;
      await page.locator('#assistant-story-selected-list [data-selection-action="preview"]').click();
      await page.locator('#viewer[open]').waitFor();
      const pages=requests.slice(opening).filter(r=>r.path.endsWith('/result-pages'));
      assert.deepEqual(pages.map(r=>[r.response.pick_source,r.response.page]),[[first.response.request_id,2]]);
      assert.deepEqual(requests.slice(opening).filter(r=>r.path.startsWith('/assets/detail/'))
        .map(r=>r.path.split('?')[0]),['/assets/detail/'+kept]);
      await page.locator('#close-viewer').click();
      await page.locator('#assistant-workspace-dialog[open]').waitFor();
      assert.deepEqual(await pickIds(),[]);
      pass('An empty reply keeps the photo from page two available for review. Preview rechecks that exact earlier page and returns to zero matches.');
      assert.equal(await composer.inputValue(),'A separate unsent question');
      assert.deepEqual(await selectedIds(),[kept]);
      assert.deepEqual([transcripts().length,turnPosts().length,speech().length],[9,8,8]);
      assert.equal(requests.some(r=>r.method==='POST'&&/\/(?:story-workspace|memory-stories)\b/.test(r.path)),false);
      assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
      pass('Spoken video refinement keeps the photo and filters. Asking for a story ends the call in review without sending or saving a story.');
      const summary={checks,transcripts:transcripts().length,turns:turnPosts().length,requests:requests.length,blockedOrigins:blocked,pageErrors:errors};
      fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
    }
    await finishPlayback();
    await speakNextPage();
    assert.equal(turnPosts().length,1);
    assert.equal(transcripts().length,2);
    await page.setViewportSize({width:390,height:844});
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/只看视频|only videos/);
    await checkPhoneControls();
    await page.screenshot({path:path.join(artifacts,'voice-filter-page.png')});
    await checkFilters('listening','image');
    const before=freshReads().length;
    await speak();
    await waitPhase('speaking');
    assert.equal(freshReads().length,before+1);
    assert.equal(turnPosts().length,2);
    const latest=turnPosts().at(-1);
    assert.equal(latest.path,first.path);
    assert.equal(latest.parent,transcripts().at(-1).id);
    assert.equal(JSON.parse(latest.body).text,'只看视频。');
    const result=latest.response.result;
    assert.deepEqual(result.filters,{...first.response.result.filters,media:['video']});
    assert.match(result.reply,/^找到 1 段视频，记录日期为 2026年1月15日。可以说“打开第1项”。/);
    assert.match(result.reply,/已确认的标注/);
    assert.doesNotMatch(result.reply,/当前列表前1项|示例儿童/);
    assert.deepEqual(result.items.map(item=>item.id),['102']);
    assert.deepEqual(await pickIds(),['102']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="102"]').count(),1);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal(speech().at(-1)?.parent,latest.id);
    await page.locator('#assistant-results').scrollIntoViewIfNeeded();
    await checkPhoneControls();
    const checkClock=async()=>{
      const button=page.locator('#assistant-results').getByRole('button',{name:'打开视频',exact:true});
      assert.equal(await button.locator('.assistant-thumbnail-time').innerText(),'1:16');
      assert.equal(await button.getAttribute('aria-describedby'),'assistant-thumbnail-number-0 assistant-thumbnail-time-0');
      assert.equal(await button.locator('#assistant-thumbnail-time-0').textContent(),'视频时长 1:16');
      assert(await button.evaluate(node=>{
        const bounds=node.getBoundingClientRect(),badge=node.querySelector('.assistant-thumbnail-time').getBoundingClientRect();
        const ordinal=node.querySelector('.assistant-thumbnail-number').getBoundingClientRect();
        return badge.left>=bounds.left&&badge.right<=bounds.right&&badge.bottom<=bounds.bottom&&
          badge.top>ordinal.bottom&&badge.width>0&&badge.height>0;
      }));
    };
    await checkClock();
    await page.screenshot({path:path.join(artifacts,'voice-filter-video.png')});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await page.locator('#assistant-results .assistant-thumbnail-open').scrollIntoViewIfNeeded();
    await checkClock();
    await page.screenshot({path:path.join(artifacts,'voice-length-large.png')});
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await checkFilters('speaking','video');
    pass('The applied month is visible under the right reply and keyboard navigation keeps voice, scroll position and an unrelated draft');
    await page.setViewportSize({width:1280,height:900});
    pass('A voice follow-up from a later page preserves dates, people, the draft and the current ASR parent');
    await finishPlayback();
    await speak();
    await waitPhase('speaking');
    assert.deepEqual(turnPosts().at(-1).response.result.filters,first.response.result.filters);
    await finishPlayback();
    await speakNextPage();
    const beforeCount=freshReads().length;
    await speak();
    await waitPhase('speaking');
    const countTurn=turnPosts().at(-1);
    assert.equal(turnPosts().length,4);
    assert.equal(freshReads().length,beforeCount+1);
    assert.equal(JSON.parse(countTurn.body).text,'How many photos?');
    assert.equal(countTurn.parent,transcripts().at(-1).id);
    assert.equal(speech().at(-1)?.parent,countTurn.id);
    const countResult=countTurn.response.result;
    assert.deepEqual(countResult,{...first.response.result,reply:countResult.reply});
    assert.match(countResult.reply,new RegExp(countResult.total+' (?:张照片|photos)'));
    assert.equal(await composer.inputValue(),'A separate unsent question');
    pass('A spoken count from the second page answers for the entire current set, keeping filters and draft');
    await finishPlayback();
    await speakNextPage();
    await speak();
    await waitPhase('speaking');
    assert.equal(turnPosts().length,5);
    assert.equal(turnPosts().at(-1).parent,transcripts().at(-1).id);
    assert.equal(JSON.parse(turnPosts().at(-1).body).text,'What about videos?');
    assert.deepEqual(turnPosts().at(-1).response.result.filters,result.filters);
    assert.deepEqual(await pickIds(),['102']);
    pass('An English voice follow-up reuses the same conversation and January scope');
    await finishPlayback();
    await speak();
    await waitPhase('speaking');
    await finishPlayback();
    await speakNextPage();
    const readsBeforeSwitch=freshReads().length;
    for(const [words,expected] of [['Show me videos instead.',result],['再换回照片。',first.response.result]]){
      await speak();
      await waitPhase('speaking');
      const current=turnPosts().at(-1);
      assert.equal(current.path,first.path);
      assert.equal(JSON.parse(current.body).text,words);
      assert.equal(current.parent,transcripts().at(-1).id);
      assert.equal(speech().at(-1).parent,current.id);
      assert.deepEqual(current.response.result.filters,expected.filters);
      assert.deepEqual(await pickIds(),expected.items.map(item=>item.id));
      assert.equal(await composer.inputValue(),'A separate unsent question');
      await finishPlayback();
    }
    assert.equal(freshReads().length,readsBeforeSwitch+1);
    assert.equal(turnPosts().length,8);
    pass('A page-two English switch and a Chinese switch back keep the month, person, cards and transcript links');
    const spokenResult=async(words, media, total, date=first.response.result.filters.date,extraFilters={})=>{
      const before=turnPosts().length;
      await speak();
      await waitPhase('speaking');
      assert.equal(turnPosts().length,before+1);
      const current=turnPosts().at(-1);
      assert.equal(current.path,first.path);
      assert.equal(current.parent,transcripts().at(-1).id);
      assert.equal(JSON.parse(current.body).text,words);
      assert.equal(speech().at(-1).parent,current.id);
      const answer=current.response.result;
      assert.equal(answer.kind,'results',answer.reply);
      assert.deepEqual(answer.filters,{...first.response.result.filters,media,date,...extraFilters});
      assert.equal(answer.total,total);
      assert.equal(answer.effect,null);
      assert.deepEqual(await pickIds(),answer.items.map(item=>item.id));
      assert.equal(await composer.inputValue(),'A separate unsent question');
      await finishPlayback();
      const shown=await page.evaluate(()=>{
        const pane=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
        const last=document.querySelector('#assistant-turn-trail-list>li:last-child');
        const tile=last.querySelector('#assistant-results .assistant-thumbnail-open');
        if(!tile)return false;
        const box=tile.getBoundingClientRect();
        const reply=last.querySelector('.assistant-turn-trail-text:last-of-type').getBoundingClientRect();
        return box.top>=pane.top&&box.bottom<=pane.bottom&&
          (box.bottom-reply.top+16>pane.height||reply.top>=pane.top)&&
          tile.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      });
      assert(shown,'the new reply and preview should stay in view after '+words);
      return answer;
    };
    await speakNextPage();
    await spokenResult('Show me the videos from that month.',['video'],1);
    const bothMedia=['image','video'];
    const combined=await spokenResult('两种都看看吧。',bothMedia,first.response.result.total+1);
    assert.match(combined.reply,/45 张照片和 1 段视频/);
    assert(!('_media_counts' in combined));
    await page.locator('#assistant-results').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(artifacts,'voice-combined.png')});
    await speakNextPage();
    const counted=await spokenResult('How many did you find in total?',bothMedia,combined.total);
    assert.match(counted.reply,new RegExp(combined.total+' (?:项|results)'));
    assert.deepEqual(counted.context,combined.context);
    await speakNextPage();
    const beforeUndo=freshReads().length;
    const videosAgain=await spokenResult('Undo that last filter.',['video'],1);
    assert.equal(freshReads().length,beforeUndo+1);
    assert.deepEqual(videosAgain.context,result.context);
    const beforeWrongKind=turnPosts().length,viewerRequests=()=>requests.filter(r=>r.path.startsWith('/assets/detail/')).length;
    const beforePreview=viewerRequests();
    await speak();await waitPhase('paused');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/这一项是视频|result is a video/);
    assert.equal(viewerRequests(),beforePreview);
    assert.equal(turnPosts().length,beforeWrongKind);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    await page.locator('#assistant-voice-resume').click();
    const dated=await spokenResult('这段视频是什么时候拍的？',['video'],1);
    assert.match(dated.reply,/2026年1月15日|January 15, 2026/);
    assert.deepEqual(dated.context,result.context);
    const sameDay=await spokenResult('Show photos and videos from that day.',bothMedia,1,
      {from:'2026-01-15',to:'2026-01-15'});
    assert.deepEqual(sameDay.items.map(i=>i.id),['102']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="102"]').count(),1);
    await page.screenshot({path:path.join(artifacts,'voice-capture-day.png')});
    const priorMonth=await spokenResult('回到上一次搜索。',['video'],1);
    assert.deepEqual(priorMonth.context,result.context);
    pass('Voice refuses a photo command on a video, answers its date, narrows to the day and restores the month');
    const when=await spokenResult('When was that video taken?',['video'],1);
    assert.match(when.reply,/2026年1月15日|January 15, 2026/);
    const week=await spokenResult('那一周的视频呢？',['video'],1,{from:'2026-01-12',to:'2026-01-18'});
    assert.deepEqual(week.items.map(item=>item.id),['102']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="102"]').count(),1);
    const monthAgain=await spokenResult('Go back to the previous search.',['video'],1);
    assert.deepEqual(monthAgain.context,result.context);
    pass('A spoken date answer anchors a Monday–Sunday video search under its own reply and returns to the month');
    const photosAgain=await spokenResult('撤销上一次筛选。',['image'],first.response.result.total);
    assert.deepEqual(photosAgain.context,first.response.result.context);
    pass('A month reference, both types, a paged count and two undo requests preserve scope and reply order');
    await speak();
    await waitPhase('speaking');
    const empty=turnPosts().at(-1);
    assert.equal(empty.parent,transcripts().at(-1).id);
    assert.equal(speech().at(-1).parent,empty.id);
    assert.deepEqual(empty.response.result.filters,{...first.response.result.filters,
      date:{from:'2025-11-01',to:'2025-11-30'}});
    assert.equal(empty.response.result.total,0);
    assert.match(empty.response.result.reply,/回到上次有结果的搜索|back to the last matches/i);
    assert.deepEqual(await pickIds(),[]);
    await finishPlayback();
    await speak();
    await waitPhase('speaking');
    const back=turnPosts().at(-1);
    assert.equal(back.path,first.path);
    assert.equal(back.parent,transcripts().at(-1).id);
    assert.equal(speech().at(-1).parent,back.id);
    assert.deepEqual(back.response.result.context,first.response.result.context);
    assert.deepEqual(await pickIds(),first.response.result.items.map(item=>item.id));
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results .assistant-thumbnail-open').count(),20);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal(turnPosts().length,21);
    await finishPlayback();
    pass('A two-month spoken shift finds no matches and the next spoken request restores the same photos under the newest reply');
    const place=await spokenResult('第一张照片是在哪儿拍的？',['image'],photosAgain.total);
    assert.match(place.reply,/示例地区/);
    const there=await spokenResult('Any videos from there?',['video'],1,photosAgain.filters.date,{locations:['601']});
    assert.match(there.reply,/I found 1 video from that region, dated January 15, 2026/);
    assert.match(there.reply,/confirmed assignments/);
    assert.doesNotMatch(there.reply,/Sample Child|Example region|601/);
    assert.deepEqual(there.items.map(item=>item.id),['102']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="102"]').count(),1);
    await page.screenshot({path:path.join(artifacts,'voice-same-region.png')});
    const length=await spokenResult('这段视频有多长？',['video'],1,photosAgain.filters.date,{locations:['601']});
    assert.equal(length.reply,'第 1 项的视频长约 1 分钟 16 秒。');
    assert.deepEqual(length.context,there.context);
    assert.deepEqual(length.items,there.items);
    assert.equal(length.effect,null);
    assert.equal(viewerRequests(),beforePreview);
    await checkClock();
    await page.screenshot({path:path.join(artifacts,'voice-length.png')});
    pass('Asking for the video length uses only the current card and leaves the video closed');
    const backFromRegion=await spokenResult('回到上一次搜索。',['image'],photosAgain.total);
    assert.deepEqual(backFromRegion.context,photosAgain.context);
    pass('Asking for videos from the place just discussed keeps the person and month and restores the prior photos on request');
    const photoDates=await spokenResult('What dates do these photos cover?',['image'],photosAgain.total);
    assert.match(photoDates.reply,/January 1, 2026 to January 31, 2026/);
    await speakNextPage();
    const beforeDayRead=freshReads().length;
    const latestDay=await spokenResult('只看最晚那天',['image'],1,{from:'2026-01-31',to:'2026-01-31'});
    assert.equal(freshReads().length,beforeDayRead+1,'a spoken day filter must recheck the active result before submitting');
    assert.match(latestDay.reply,/2026年1月31日.*1 张照片/);
    assert.deepEqual(latestDay.items.map(item=>item.id),['101']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="101"]').count(),1);
    assert.equal(viewerRequests(),beforePreview);
    await page.screenshot({path:path.join(artifacts,'voice-latest-day.png')});
    const earliestDay=await spokenResult('And the earliest day?',['image'],44,{from:'2026-01-01',to:'2026-01-01'});
    assert.match(earliestDay.reply,/January 1, 2026.*44 photos/);
    assert.equal(earliestDay.has_more,true);
    assert.equal(earliestDay.items.some(item=>item.id==='101'),false);
    assert.equal(viewerRequests(),beforePreview);
    await page.screenshot({path:path.join(artifacts,'voice-compare-days.png')});
    await speakNextPage();
    const beforeBack=freshReads().length;
    const restoredDay=await spokenResult('回到上一次搜索。',['image'],1,latestDay.filters.date);
    assert.equal(freshReads().length,beforeBack+1);
    assert.deepEqual(restoredDay.context,latestDay.context);
    const backToPhotos=await spokenResult('Undo the last filter.',['image'],photosAgain.total);
    assert.deepEqual(backToPhotos.context,photosAgain.context);
    pass('From a later page a spoken return to the previous search restores the other end of the month, then undo restores the full set');
    await speakNextPage();
    const beforeBusiest=freshReads().length;
    const mostPhotos=await spokenResult('只看照片最多的那一天',['image'],44,earliestDay.filters.date);
    assert.deepEqual(mostPhotos.context,earliestDay.context);
    assert.match(mostPhotos.reply,/2026年1月1日.*44 张照片/);
    await speakNextPage();
    const backFromBusiest=await spokenResult('Go back to the previous search.',['image'],photosAgain.total);
    assert.deepEqual(backFromBusiest.context,photosAgain.context);
    assert.equal(freshReads().length,beforeBusiest+2);
    assert.equal(viewerRequests(),beforePreview);
    pass('From page two, show the busiest day with all 44 photos, then restore the 45-photo month');
    await speakNextPage();
    const peakAnswer=await spokenResult('Which day had the most photos?',['image'],photosAgain.total);
    assert.match(peakAnswer.reply,/January 1, 2026.*44 photos/);
    await speakNextPage();
    const justThatDay=await spokenResult('那就看看那一天',['image'],44,mostPhotos.filters.date);
    assert.deepEqual(justThatDay.context,mostPhotos.context);
    const monthRestored=await spokenResult('Undo that.',['image'],photosAgain.total);
    assert.deepEqual(monthRestored.context,photosAgain.context);
    pass('A spoken reference to that day from page two uses the date Jude just answered, then undo restores the month');
    await speakNextPage();
    const beforeCalendar=freshReads().length;
    const endOfMonth=await spokenResult('What about the 31st?',['image'],1,latestDay.filters.date);
    assert.deepEqual(endOfMonth.items.map(item=>item.id),['101']);
    const correctedDay=await spokenResult('不是31号，是1号',['image'],44,earliestDay.filters.date);
    assert.deepEqual(correctedDay.items,earliestDay.items);
    await speakNextPage();
    const midMonth=await spokenResult('Show me videos from the fifteenth',['video'],1,
      {from:'2026-01-15',to:'2026-01-15'});
    assert.deepEqual(midMonth.items.map(item=>item.id),['102']);
    assert.equal(freshReads().length,beforeCalendar+2);
    assert.equal(viewerRequests(),beforePreview);
    await page.screenshot({path:path.join(artifacts,'voice-month-day.png')});
    for(const [words,prior] of [['回到上一次搜索。',correctedDay],['Undo the last filter.',endOfMonth],
                               ['回到上一次搜索。',photosAgain]]){
      const restored=await spokenResult(words,['image'],prior.total,prior.filters.date);
      assert.deepEqual(restored.context,prior.context);
    }
    pass('A spoken date from page two, a correction and a video request keep the month and person, with undo at each step');
    const yearPhotos=await spokenResult('找示例儿童2026年的照片',['image'],first.response.result.total,
      {from:'2026-01-01',to:'2026-12-31'});
    await speak();
    await waitPhase('speaking');
    const missingMonth=turnPosts().at(-1);
    assert.equal(missingMonth.parent,transcripts().at(-1).id);
    assert.equal(speech().at(-1).parent,missingMonth.id);
    assert.equal(missingMonth.response.result.kind,'clarification');
    assert.match(missingMonth.response.result.reply,/Which month in 2026/);
    assert.deepEqual(missingMonth.response.result.context,yearPhotos.context);
    assert.deepEqual(missingMonth.response.result.items,yearPhotos.items);
    assert.equal(await resultCards.count(),0,'a clarification must not present the prior photos as matching videos');
    await finishPlayback();
    const calendarReply=await spokenResult('一月',['video'],1,midMonth.filters.date);
    assert.deepEqual(calendarReply.context,midMonth.context);
    assert.deepEqual(calendarReply.items.map(item=>item.id),['102']);
    assert.equal(viewerRequests(),beforePreview);
    await page.screenshot({path:path.join(artifacts,'voice-month-answer.png')});
    await page.setViewportSize({width:390,height:844});
    await speak();await waitPhase('speaking');
    const withoutYear=turnPosts().at(-1).response.result;
    assert.deepEqual(withoutYear.filters,{people:first.response.result.filters.people,media:['image']});
    await finishPlayback();
    for(const prompt of [/Which month and year/,/哪一年/]){
      await speak();await waitPhase('speaking');
      const ask=turnPosts().at(-1);
      assert.equal(ask.parent,transcripts().at(-1).id);
      assert.equal(speech().at(-1).parent,ask.id);
      assert.equal(ask.response.result.kind,'clarification');
      assert.match(ask.response.result.reply,prompt);
      assert.deepEqual(ask.response.result.context,withoutYear.context);
      assert.equal(await resultCards.count(),0);
      await finishPlayback();
    }
    const splitDate=await spokenResult('二〇二六年',['video'],1,midMonth.filters.date);
    assert.deepEqual(splitDate.context,midMonth.context);
    assert.equal(viewerRequests(),beforePreview);
    await checkPhoneControls();
    await page.screenshot({path:path.join(artifacts,'voice-split-date.png')});
    await page.setViewportSize({width:1280,height:900});
    pass('Answering month and year separately on a phone preserves the video, day, person and independent draft');
    const resetMonth=await spokenResult('找示例儿童2026年1月的所有照片',['image'],first.response.result.total);
    assert.deepEqual(resetMonth.context,first.response.result.context);
    pass('A spoken month completes the day and video request without removing the person or editing the draft');
    await speakNextPage();
    const beforeAllMedia=freshReads().length;
    const allVideos=await spokenResult('Show all the videos from the same month',['video'],1);
    assert.equal(freshReads().length,beforeAllMedia+1);
    assert.deepEqual(allVideos.items.map(item=>item.id),['102']);
    const allPhotos=await spokenResult('全部照片',['image'],resetMonth.total);
    assert.deepEqual(allPhotos.context,resetMonth.context);
    assert.equal(viewerRequests(),beforePreview);
    pass('From page two all videos from the same month and a short reply in Chinese retain the person and month');
    await speakNextPage();
    const beforeInclude=freshReads().length;
    const included=await spokenResult('Include videos too',bothMedia,allPhotos.total+1);
    assert.match(included.reply,/45 photos and 1 video/);
    const photoDate=await spokenResult('When was the first photo taken?',bothMedia,included.total);
    assert.match(photoDate.reply,/January (?:31|1), 2026/);
    await speakNextPage();
    const runtime=await spokenResult('这些视频一共多长？',bothMedia,included.total);
    assert.deepEqual(runtime,{...included,reply:runtime.reply});
    assert.match(runtime.reply,/1 段视频，时长约 1 分钟 16 秒/);
    assert.equal(viewerRequests(),beforePreview);
    pass('A spoken video total on page two includes a clip beyond the first page without loading media');
    await speakNextPage();
    const longest=await spokenResult('Which video is the longest?',bothMedia,included.total);
    assert.match(longest.reply,/only video is item 45 on page 3\. It lasts about 1 minute 16 seconds/);
    for(const aside of ['What filters are active?', '一共有多少项？']){
      const side=await spokenResult(aside,bothMedia,included.total);
      assert.deepEqual(side.context,included.context);
    }
    const allClips=await spokenResult('How long to watch them all?',bothMedia,included.total);
    assert.deepEqual(allClips,{...included,reply:allClips.reply});
    assert.match(allClips.reply,/1 minute 16 seconds/);
    assert.equal(viewerRequests(),beforePreview);
    pass('In a mixed list, spoken count and filter questions keep the video topic, independent draft and reply links');
    const shortest=await spokenResult('那最短的呢？',bothMedia,included.total);
    assert.match(shortest.reply,/只有一段视频，在第 45 项（第 3 页），时长约 1 分钟 16 秒/);
    assert.deepEqual(shortest,{...included,reply:shortest.reply});
    const offPage=await spokenResult('Open it',bothMedia,included.total);
    assert.match(offPage.reply,/“Go to page 3”, then “Open item 45”/);
    assert.deepEqual(offPage,{...included,reply:offPage.reply});
    await speakNextPage(3);
    assert.deepEqual((await pickIds()).slice(4),['102','101']);
    assert.equal(viewerRequests(),beforePreview);
    pass('Spoken comparisons point to the video off page without opening it or changing the search');
    const videoDates=await spokenResult('这些视频是什么时候录的？',bothMedia,included.total);
    assert.match(videoDates.reply,/2026年1月15日/);
    await speakNextPage();
    const byReportedDay=await spokenResult('Show me that day',['video'],1,midMonth.filters.date);
    assert.deepEqual(byReportedDay.items.map(item=>item.id),['102']);
    const restoredMedia=await spokenResult('Go back to the previous search.',bothMedia,included.total);
    assert.deepEqual(restoredMedia.context,included.context);
    pass('A date answer for videos on page two takes precedence over an older photo in the next spoken search');
    const mixedPhotoDates=await spokenResult('When were these photos taken?',bothMedia,included.total);
    assert.match(mixedPhotoDates.reply,/January 1, 2026 to January 31, 2026/);
    await speak();await waitPhase('speaking');
    const whichDay=turnPosts().at(-1);
    assert.equal(whichDay.parent,transcripts().at(-1).id);
    assert.equal(speech().at(-1).parent,whichDay.id);
    assert.equal(whichDay.response.result.kind,'clarification');
    assert.match(whichDay.response.result.reply,/哪一天/);
    assert.deepEqual(whichDay.response.result.context,included.context);
    assert.equal(await resultCards.count(),0);
    await finishPlayback();
    const choice=await spokenResult('the 31st',['image'],1,latestDay.filters.date);
    assert.deepEqual(choice.items.map(item=>item.id),['101']);
    // The choice narrows both media and date. Undoing one filter is ambiguous.
    const undoChoice=await spokenResult('Go back to the previous search.',bothMedia,included.total);
    assert.deepEqual(undoChoice.context,included.context);
    pass('Clarifying a spoken day in English after a Chinese question keeps just the requested photos');
    await speakNextPage();
    const withoutVideo=await spokenResult('撤销刚刚的筛选。',['image'],allPhotos.total);
    assert.deepEqual(withoutVideo.context,allPhotos.context);
    assert.equal(freshReads().length,beforeInclude+6);
    assert.equal(viewerRequests(),beforePreview);
    pass('Include videos adds the video to all January photos and undo restores those photos from page two');
    await speakNextPage();
    await page.locator('#assistant-voice-end').click();
    const firstOnSecondPage=(await pickIds())[0];
    const pick=page.locator(`.assistant-story-pick[value="${firstOnSecondPage}"]`);
    await pick.check();
    await page.locator('#assistant-voice-start').click();
    const checkSpokenPicks=async(targeted=false,answer=null)=>{
      const before=[turnPosts().length,speech().length,freshReads().length,viewerRequests()];
      const shown=await pickIds(),asr=transcripts().length;
      const selection=page.locator('#assistant-story-selected');
      if(await selection.evaluate(node=>node.open))await selection.locator('summary').click();
      await speak();
      await page.waitForFunction(()=>document.getElementById('assistant-story-selected').open,{},{timeout:4000});
      await waitPhase('listening');
      assert.equal(transcripts().length,asr+1);
      assert.equal(await page.locator('#assistant-picks-breakdown').innerText(),'1 张照片');
      assert.equal(await page.locator('#assistant-picks-dates').innerText(),
        answer??(targeted?'已选第 1 项 · 照片 · 2026-01-01':'拍摄日期 2026-01-01'));
      assert.equal(await selection.locator('li[aria-current="true"]').count(),targeted?1:0);
      assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
      assert.deepEqual(await pickIds(),shown);
      assert.equal(await composer.inputValue(),'A separate unsent question');
      assert.equal(await page.locator('#assistant-story-selected-list button:enabled').count(),0);
      assert.equal(await page.locator('#assistant-shape-story').isDisabled(),true);
      assert.deepEqual([turnPosts().length,speech().length,freshReads().length,viewerRequests()],before);
      await page.locator('#assistant-picks-return').click();
      await waitPhase('listening');
    };
    await checkSpokenPicks();
    await checkSpokenPicks();
    const presence=await spokenResult('这些里面有没有视频？',['image'],first.response.result.total);
    assert.match(presence.reply,/只看视频|Only videos/);
    assert.deepEqual(presence.context,back.response.result.context);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    await page.screenshot({path:path.join(artifacts,'voice-page-count.png')});
    await checkSpokenPicks();
    await checkSpokenPicks();
    pass('Chinese and English pick-date questions show only the picked day while the full search spans January');
    await checkSpokenPicks(true);
    pass('A question about the first pick refers to the photo picked on page two even while viewing page one');
    await checkSpokenPicks(false,'没有选中视频');
    await checkSpokenPicks(true,'已选第 1 项是照片，没有视频时长。');
    await checkSpokenPicks(false,'没有选中视频');
    pass('Spoken video length questions distinguish a photo-only selection from videos elsewhere in Search');
    pass('Spoken pick reviews on two pages keep listening without sending the selection, replacing the draft or opening a viewer');
    const beforeJumps=requests.length;
    const jumpReads=()=>requests.slice(beforeJumps).filter(r=>r.path.endsWith('/result-pages')).map(r=>r.response.page);
    const beforeJump=[turnPosts().length,speech().length,viewerRequests(),freshReads().length];
    await speak();await waitPhase('paused');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/没有这一页|outside these results/);
    assert.deepEqual(jumpReads(),[]);
    await page.locator('#assistant-voice-resume').click();
    const lastPage=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/result-pages'));
    await speak();
    assert.equal((await (await lastPage).json()).page,3);
    await waitPhase('listening');
    assert.equal((await pickIds()).length,5);
    assert.deepEqual(jumpReads(),[3]);
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/41/);
    assert.equal(await page.locator('#assistant-result-page-position').isDisabled(),true);
    assert.equal(await page.locator('#assistant-result-jump').isVisible(),false);
    assert.deepEqual([turnPosts().length,speech().length,viewerRequests(),freshReads().length],beforeJump);
    await page.screenshot({path:path.join(artifacts,'voice-last-page.png')});
    const jumpingBack=page.waitForResponse(r=>freshReadPath(r.url()));
    await speak();assert.equal((await jumpingBack).status(),200);
    await waitPhase('listening');
    assert.deepEqual(await pickIds(),presence.items.map(i=>i.id));
    assert.deepEqual(jumpReads(),[3]);
    assert.equal(freshReads().length,beforeJump[3]+1);
    await speakNextPage();
    assert.deepEqual(jumpReads(),[3,2]);
    assert.deepEqual([turnPosts().length,speech().length,viewerRequests()],beforeJump.slice(0,3));
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    pass('Spoken page jumps check only the destination, preserve the unsent draft and pick, and pause beyond the last page');
    const beforeSpan=freshReads().length;
    const span=await spokenResult('最早和最晚是哪天拍的？',['image'],first.response.result.total);
    assert.deepEqual(span,{...presence,reply:span.reply});
    assert.match(span.reply,/45 项结果.*2026年1月1日.*2026年1月31日/);
    assert(!span.items.some(item=>item.id==='101'),'the last recorded day comes from a later page');
    assert.equal(freshReads().length,beforeSpan+1);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    await page.screenshot({path:path.join(artifacts,'voice-date-span.png')});
    pass('A date question from page two includes a date on page three and keeps the pick under the correct reply');
    await speakNextPage();
    const distinctDays=await spokenResult('这些照片拍了几天？',['image'],first.response.result.total);
    assert.match(distinctDays.reply,/2 个不同的拍摄日期/);
    assert.deepEqual(distinctDays,{...span,reply:distinctDays.reply});
    await speakNextPage();
    const gap=await spokenResult('How many days apart are these photos?',['image'],first.response.result.total);
    assert.match(gap.reply,/30 days apart.*January 1, 2026.*January 31, 2026/);
    assert.deepEqual(gap,{...span,reply:gap.reply});
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    pass('Jude distinguishes two capture days from thirty days apart and keeps the cross-page pick');
    await speakNextPage();
    const beforePeak=freshReads().length;
    const busiest=await spokenResult('Which day had the most photos?',['image'],first.response.result.total);
    assert.deepEqual(busiest,{...span,reply:busiest.reply});
    assert.match(busiest.reply,/January 1, 2026.*44 photos.*confirmed assignments/);
    assert.equal(freshReads().length,beforePeak+1);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    pass('A spoken question from page two counts photos across every page without changing the search or the pick');
    await speakNextPage();
    const beforeRecap=freshReads().length;
    const overview=await spokenResult('What did you find?',['image'],first.response.result.total);
    assert.deepEqual(overview,{...presence,reply:overview.reply});
    assert.match(overview.reply,/Found 45 results/);
    assert.equal(freshReads().length,beforeRecap+1);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    const whySecond=await spokenResult('为什么是第二张',['image'],first.response.result.total);
    assert.match(whySecond.reply,/第2项的匹配说明/);
    const dateSecond=await spokenResult('When was it taken?',['image'],first.response.result.total);
    assert.match(dateSecond.reply,/Item 2 was taken on January/);
    const nextDate=await spokenResult('下一张呢？',['image'],first.response.result.total);
    assert.match(nextDate.reply,/第 3 项的拍摄日期是/);
    const whyNext=await spokenResult('Why did that one match?',['image'],first.response.result.total);
    assert.match(whyNext.reply,/Match explanation for result 3/);
    const placeThird=await spokenResult('Where was that taken?',['image'],first.response.result.total);
    assert.match(placeThird.reply,/single reviewed region for item 3/);
    const placeSecond=await spokenResult('上一张呢？',['image'],first.response.result.total);
    assert.match(placeSecond.reply,/第 2 项.*已审核地区/);
    const sameTopic=await spokenResult('What about the next one?',['image'],first.response.result.total);
    assert.match(sameTopic.reply,/single reviewed region for item 3/);
    assert(await page.locator('#assistant-date-followup').isHidden());
    const prevDate=await spokenResult('那前一项是什么时候拍的？',['image'],first.response.result.total);
    assert.match(prevDate.reply,/第 2 项的拍摄日期是/);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    pass('Spoken questions move from result two to three and back without losing the pick from page two');
    const beforeRotate=[transcripts().length,turnPosts().length,speech().length,freshReads().length];
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await checkPhoneControls();
    assert(await page.locator('#assistant-results .assistant-thumbnail-open').first().evaluate(tile=>{
      const rect=tile.getBoundingClientRect(),pane=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
      return rect.top>=pane.top&&rect.bottom<=pane.bottom&&tile.contains(document.elementFromPoint(rect.left+12,rect.bottom-8));
    }),'resizing a live call keeps the same result reachable');
    await page.screenshot({path:path.join(artifacts,'voice-after-resize.png')});
    await page.setViewportSize({width:1280,height:900});
    await waitPhase('listening');
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.deepEqual([transcripts().length,turnPosts().length,speech().length,freshReads().length],beforeRotate);
    pass('Resizing a call preserves listening, visible results, Pause and End without another request');
    const completedTurns=turnPosts().length;
    assert.equal(completedTurns,82);
    await speak();
    await page.waitForFunction(()=>['paused','speaking'].includes(document.querySelector('#assistant-voice-session').dataset.phase));
    assert.equal(turnPosts().length,completedTurns,'a first-page voice switch must not silently clear a pick from another page');
    await waitPhase('paused');
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal(speech().length,completedTurns);
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/已选|picks/);
    await page.screenshot({path:path.join(artifacts,'voice-keep-cross-page-pick.png')});
    await page.locator('#assistant-voice-resume').click();
    await speak();
    await page.waitForFunction(()=>['paused','speaking'].includes(document.querySelector('#assistant-voice-session').dataset.phase));
    assert.equal(turnPosts().length,completedTurns,'a spoken date change must not discard the pick');
    await waitPhase('paused');
    assert.equal(speech().length,completedTurns);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/已选|picks/);
    pass('Narrowing to the earliest day pauses for an existing pick without sending or changing the draft');
    await page.locator('#assistant-voice-resume').click();
    await speak();
    await waitPhase('paused');
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/已选|picks/);
    const visibleBeforePick=await pickIds(),beforeOpeningPick=requests.length;
    assert(!visibleBeforePick.includes(firstOnSecondPage));
    for(const hint of [/这一项是照片|pick is a photo/,/没有这一项|position/]){
      await page.locator('#assistant-voice-resume').click();
      await speak();await waitPhase('paused');
      assert.match(await page.locator('#assistant-voice-session-status').innerText(),hint);
      assert.equal(await page.locator('#viewer').evaluate(node=>node.open),false);
    }
    assert(!requests.slice(beforeOpeningPick).some(req=>req.path.endsWith('/result-pages')||
      req.path.startsWith('/assets/detail/')||freshReadPath(req.path)));
    await page.locator('#assistant-voice-resume').click();
    const pickDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+firstOnSecondPage,{timeout:8000});
    await speak();
    assert.equal((await pickDetail).status(),200);
    await page.locator('#viewer[open]').waitFor({timeout:6000});
    assert.deepEqual(requests.slice(beforeOpeningPick).filter(req=>req.path.endsWith('/result-pages')).map(req=>req.response.page),[2]);
    assert.deepEqual(requests.slice(beforeOpeningPick).filter(req=>req.path.startsWith('/assets/detail/'))
      .map(req=>req.path.split('?')[0]),['/assets/detail/'+firstOnSecondPage]);
    assert.equal(await page.locator('#viewer-ask-date').isVisible(),false);
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    await waitPhase('idle');
    assert.deepEqual(await pickIds(),visibleBeforePick);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    pass('Spoken pick previews refuse missing or wrong media and verify the off-page pick without losing page one');
    await page.locator('#assistant-voice-start').click();
    await speakNextPage();
    await page.locator('#assistant-voice-end').click();
    assert(await pick.isChecked());
    pass('A spoken presence question preserves the second-page pick and explains the media filter');
    const beforePicks=freshReads().length;
    await page.locator('#assistant-voice-start').click();
    await speak();
    await waitPhase('paused');
    await page.locator('#assistant-voice-resume').click();
    await speak();
    await waitPhase('paused');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/已选|picks/);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    assert.equal(freshReads().length,beforePicks);
    assert.equal(turnPosts().length,completedTurns);
    pass('Later-page media and day filters with picked frames pause and preserve their order');
    await page.locator('#assistant-voice-resume').click();
    const pageDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+firstOnSecondPage,{timeout:6000});
    await speak();
    assert.equal((await pageDetail).status(),200);
    await page.locator('#viewer[open]').waitFor();
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    await waitPhase('idle');
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal((await pickIds())[0],firstOnSecondPage);
    assert.deepEqual(await selectedIds(),[firstOnSecondPage]);
    await pick.uncheck();
    pass('Open the first photo on this page opens result 21 through the protected viewer and keeps the draft and pick');
    await page.locator('#assistant-voice-start').click();
    const held=page.waitForRequest(request=>freshReadPath(request.url()));
    const returned=page.waitForResponse(response=>freshReadPath(response.url()));
    arriveFreshCheck=()=>{};
    holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
    await speak();
    try{
      await held;
      await page.locator('#assistant-voice-pause').click();
      await waitPhase('paused');
    }finally{releaseFreshCheck();}
    await returned;
    await page.waitForFunction(()=>document.querySelectorAll('#assistant-results > .assistant-result').length===20&&
      document.querySelector('#assistant-result-page-return').hidden);
    await waitPhase('paused');
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    pass('Pausing during the current-result read prevents any late turn, audio or capture');
    await page.locator('#assistant-voice-end').click();
    const previewIds=await pickIds();
    await picks().first().check();
    const previewStart=freshReads().length;
    const detailCount=()=>requests.filter(item=>item.path.startsWith('/assets/detail/')).length;
    const previewDetails=detailCount();
    await page.locator('#assistant-voice-start').click();
    await speak();
    await waitPhase('paused');
    assert.match(await page.locator('#assistant-voice-session-status').innerText(),/这一项是照片|result is a photo/);
    assert.equal(detailCount(),previewDetails);
    assert.equal(freshReads().length,previewStart);
    assert.equal(turnPosts().length,completedTurns);
    assert.deepEqual(await selectedIds(),previewIds.slice(0,1));
    for(const source of ['ordered pick','ordinal']){
      await page.locator('#assistant-voice-resume').click();
      const verifying=page.waitForRequest(request=>freshReadPath(request.url()),{timeout:6000});
      const verified=page.waitForResponse(response=>freshReadPath(response.url()),{timeout:8000});
      holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
      try{
        await speak();await verifying;
        await page.locator('#assistant-voice-pause').click();
      }finally{releaseFreshCheck();}
      await verified;
      await page.locator('#assistant-voice-resume:enabled').waitFor();
      assert.equal(detailCount(),previewDetails,'a paused '+source+' cannot open a viewer');
      assert.deepEqual(await selectedIds(),previewIds.slice(0,1));
    }
    await page.locator('#assistant-voice-resume').click();
    const detail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+previewIds[1],{timeout:6000});
    await speak();
    assert.equal((await detail).status(),200);
    await page.locator('#viewer[open]').waitFor();
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    await waitPhase('idle');
    assert.equal(detailCount(),previewDetails+1);
    assert.equal(freshReads().length,previewStart+3);
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.deepEqual(await selectedIds(),previewIds.slice(0,1));
    assert.deepEqual(await pickIds(),previewIds);
    await picks().first().uncheck();
    pass('Numbered voice preview on the first page checks authorization, honors Pause and keeps the draft and picks');
    await page.locator('#assistant-result-page-next').click();
    await page.waitForFunction(()=>!document.querySelector('#assistant-result-page-previous').disabled);
    failNextFreshCheck=409;
    await page.locator('#assistant-voice-start').click();
    await speak();
    await waitPhase('paused');
    assert.equal(failNextFreshCheck,null);
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.equal(await composer.inputValue(),'A separate unsent question');
    assert.equal(await page.evaluate(()=>window.__phTracksStopped===window.__phGetUserMediaCalls),true);
    pass('Changed results refuse the follow-up without a broader search');
    await page.locator('#assistant-voice-end').click();
    const threadId=await page.locator('#assistant-private-select').inputValue();
    await page.setViewportSize({width:390,height:844});
    // Restore the thread before the paging capability read finishes. On a
    // phone the ready prompt can take up an extra line above the results.
    let releaseStartup;
    const startup=new Promise(resolve=>{releaseStartup=resolve;});
    const pagingRequested=page.waitForRequest(req=>new URL(req.url()).pathname==='/assistant/workspace/v1/result-page-capabilities');
    holdResultAvailability={wait:startup};
    await page.reload();await page.locator('#grid .asset').first().waitFor();
    if(!await page.locator('#assistant-workspace-dialog').isVisible()){
      await page.locator('[href="#assistant-panel"]').first().click();
    }
    const selector=page.locator('#assistant-private-select');
    if(!await selector.isVisible())await page.locator('#assistant-private-management-toggle').click();
    try{
      await pagingRequested;
      await selector.selectOption(threadId);
      await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled&&
        document.querySelector('#assistant-turn-trail-list>li:last-child #assistant-results .assistant-thumbnail-open'));
      assert.equal(await page.locator('#assistant-voice-start').isDisabled(),true);
    }finally{releaseStartup();}
    await page.waitForFunction(()=>!document.querySelector('#assistant-voice-start').disabled);
    await waitPhase('idle');
    assert.equal(turnPosts().length,completedTurns);
    assert.equal(speech().length,completedTurns);
    assert.deepEqual(await pickIds(),previewIds);
    const restoredPreview=await page.evaluate(()=>{
      const tile=document.querySelector('#assistant-results .assistant-thumbnail-open');
      const rect=tile.getBoundingClientRect();
      const pane=document.querySelector('#assistant-workspace-content').getBoundingClientRect();
      return {
        fits:rect.top>=pane.top&&rect.bottom<=pane.bottom,
        reachable:tile.contains(document.elementFromPoint(rect.left+12,rect.bottom-8))
      };
    });
    assert.deepEqual(restoredPreview,{fits:true,reachable:true},'the restored thumbnail and its open button fit above the composer');
    await page.screenshot({path:path.join(artifacts,'voice-restored-preview.png')});
    pass('Reopening a voice search keeps its first thumbnail reachable above the composer without replay');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const summary={checks,turns:turnPosts().length,transcripts:transcripts().length,
      fresh_reads:freshReads().length,replies:speech().length,requests:requests.length,blockedOrigins:blocked,pageErrors:errors};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify(summary));return;
  }
  if(joinedStory){
    const storyTheme=page.locator('#story-workspace-theme');
    const resultPagePath=/^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages$/;
    const waitForCards=ids=>page.waitForFunction(expected=>{
      const cards=[...document.querySelectorAll('#assistant-results .assistant-result')];
      return cards.length===expected.length&&cards.every((card,index)=>card.dataset.assetId===expected[index]);
    },ids);
    const advanceResultPage=async(pageNumber)=>{
      const resultResponse=page.waitForResponse(response=>
        response.request().method()==='POST'&&resultPagePath.test(new URL(response.url()).pathname));
      await page.locator('#assistant-result-page-next').click();
      const response=await resultResponse;
      assert.equal(response.status(),200);
      const result=await response.json();
      assert.equal(result.version,1);
      assert.equal(result.page,pageNumber);
      const ids=result.items.map(item=>item.id);
      assert(ids.length>0&&ids.length<=20,'ordinary next page returns a bounded result page');
      await waitForCards(ids);
      return ids;
    };
    const prepareRows=()=>requests.filter(item=>item.method==='POST'&&item.path.startsWith('/story-workspace/drafts/prepare'));
    const saves=()=>requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path));
    const beforeJoinedStart={prepares:prepareRows().length,saves:saves().length,outlines:requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length};
    await search('找示例儿童的照片');
    const initial=turnPosts().at(-1).response.result;
    assert.deepEqual(initial.filters.people,{ids:['301'],match:'any'});
    assert.deepEqual(initial.filters.media,['image']);
    await search('只看2026年1月');
    const january=turnPosts().at(-1).response.result;
    assert.equal(january.total,45);
    const januaryIds=await pickIds();
    await advanceResultPage(2);
    const dateQuestion=page.locator('#assistant-text');
    const beforeReview=turnPosts().length;
    await dateQuestion.fill('查看已选');
    await page.locator('#assistant-send').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-story-selection-count');
    assert.match(await count(),/0\s*\/\s*24/);
    assert.equal(turnPosts().length,beforeReview);
    assert.equal(await page.locator('#assistant-picks-jump').isHidden(),true);
    await dateQuestion.fill('Show only the earliest day');
    assert.equal(await page.locator('#assistant-send').isVisible(),true,'a day filter can be sent directly from page two');
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/所有页|all pages/);
    const beforeDay=turnPosts().length;
    const pickedDay=await pickIds();
    await picks().first().check();
    assert.equal(await page.locator('#assistant-send').isHidden(),true);
    await dateQuestion.press('Control+Enter');
    assert.equal(turnPosts().length,beforeDay);
    assert.deepEqual(await selectedIds(),[pickedDay[0]]);
    await picks().first().uncheck();
    await page.screenshot({path:path.join(artifacts,'typed-day-filter.png')});
    await search('Show only the earliest day');
    const filteredDay=turnPosts().at(-1).response.result;
    assert.equal(filteredDay.kind,'results');
    assert.deepEqual(filteredDay.filters,{...january.filters,date:{from:'2026-01-01',to:'2026-01-01'}});
    assert.deepEqual(await pickIds(),filteredDay.items.map(item=>item.id));
    const historyPage=await advanceResultPage(2);
    const beforeBack=turnPosts().length;
    await dateQuestion.fill('回到上一次搜索');
    assert.equal(await page.locator('#assistant-send').isVisible(),true,'go back from page two');
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/此前|previous/i);
    await picks().first().check();
    assert.equal(await page.locator('#assistant-send').isHidden(),true);
    await dateQuestion.press('Control+Enter');
    assert.equal(turnPosts().length,beforeBack);
    assert.deepEqual(await selectedIds(),[historyPage[0]]);
    await picks().first().uncheck();
    await page.screenshot({path:path.join(artifacts,'typed-page-history.png')});
    await search('回到上一次搜索');
    assert.deepEqual(turnPosts().at(-1).response.result.context,january.context);
    assert.equal(turnPosts().length,beforeBack+1);
    pass('A typed day filter and a return to the previous search both work on page two and protect picks');
    const beforeAllMedia=turnPosts().length;
    const mediaPage=await advanceResultPage(2);
    const allInMonth='那个月的全部视频呢？';
    await dateQuestion.fill(allInMonth);
    assert.equal(await page.locator('#assistant-send').isVisible(),true,'scoped all-media request on page two');
    await picks().first().check();
    assert.equal(await page.locator('#assistant-send').isHidden(),true);
    await dateQuestion.press('Control+Enter');
    assert.equal(turnPosts().length,beforeAllMedia);
    assert.deepEqual(await selectedIds(),[mediaPage[0]]);
    await picks().first().uncheck();
    await search(allInMonth);
    const allMedia=turnPosts().at(-1).response.result;
    assert.deepEqual(allMedia.filters,{...january.filters,media:['video']});
    assert.equal(allMedia.effect,null);
    assert.deepEqual(await pickIds(),allMedia.items.map(item=>item.id));
    await search('全部照片');
    assert.deepEqual(turnPosts().at(-1).response.result.context,january.context);
    assert.deepEqual(await pickIds(),januaryIds);
    pass('Typed all-media refinements on a later page keep the person and date and protect active picks');
    await advanceResultPage(2);
    await dateQuestion.fill('视频也要');
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/所有页|all pages/);
    await page.screenshot({path:path.join(artifacts,'typed-page-include.png')});
    await search('视频也要');
    const addedMedia=turnPosts().at(-1).response.result;
    assert.deepEqual(addedMedia.filters,{...january.filters,media:['image','video']});
    assert.equal(addedMedia.total,january.total+allMedia.total);
    await advanceResultPage(2);
    await search('Undo the last filter');
    assert.deepEqual(turnPosts().at(-1).response.result.context,january.context);
    assert.deepEqual(await pickIds(),januaryIds);
    pass('A Chinese request to include videos preserves photos and an English undo restores the previous filters');
    await advanceResultPage(2);
    await dateQuestion.fill('只看31号');
    assert.equal(await page.locator('#assistant-send').isVisible(),true);
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/所有页|all pages/);
    await search('只看31号');
    const lastOfMonth=turnPosts().at(-1).response.result;
    assert.deepEqual(lastOfMonth.filters,{...january.filters,date:{from:'2026-01-31',to:'2026-01-31'}});
    // The typed fixture has all 45 photos on Jan 1. A correction must
    // still work from an empty Jan 31 result with no stale thumbnails.
    assert.equal(lastOfMonth.total,0);
    assert.deepEqual(await pickIds(),[]);
    await search('I meant the 1st');
    const corrected=turnPosts().at(-1).response.result;
    assert.equal(corrected.total,45);
    assert.deepEqual(corrected.filters,filteredDay.filters);
    assert.deepEqual(await pickIds(),filteredDay.items.map(item=>item.id));
    await search('回到上一次搜索');
    assert.deepEqual(turnPosts().at(-1).response.result.context,lastOfMonth.context);
    await search('回到上一次搜索');
    assert.deepEqual(turnPosts().at(-1).response.result.context,january.context);
    pass('A numbered day on page two can be corrected in another language and both changes can be undone');
    await search('上一年的同月呢？');
    const empty=turnPosts().at(-1).response.result;
    assert.equal(empty.total,0);
    assert.deepEqual(empty.filters.date,{from:'2025-01-01',to:'2025-01-31'});
    assert.deepEqual(await pickIds(),[]);
    const backToMonth=page.locator('#assistant-refine-prior-month');
    const textBox=page.locator('#assistant-text');
    const emptyTurnCount=turnPosts().length;
    assert.equal(await backToMonth.isVisible(),true,'offer the immediately preceding successful month after an empty result');
    assert.match(await backToMonth.innerText(),/2026年1月/);
    assert.equal(await page.locator('#assistant-search-refinements').getByRole('button',{name:'只看照片'}).count(),0);
    await textBox.fill('保留我的问题');
    await backToMonth.click();
    assert.equal(await textBox.inputValue(),'保留我的问题');
    await textBox.fill('');
    await backToMonth.press('Enter');
    assert.equal(await textBox.inputValue(),'只看2026年1月');
    assert.equal(turnPosts().length,emptyTurnCount,'month recovery waits for explicit Send');
    await page.locator('#assistant-send').click();
    await waitForCards(januaryIds);
    assert.equal(turnPosts().length,emptyTurnCount+1);
    assert.deepEqual(turnPosts().at(-1).response.result.filters,january.filters);
    assert.equal(await backToMonth.count(),0,'recovery is replaced by the new answer');
    await search('只看2026年的');
    const refined=turnPosts().at(-1).response.result;
    assert.deepEqual(refined.filters.people,{ids:['301'],match:'any'});
    assert.deepEqual(refined.filters.date,{from:'2026-01-01',to:'2026-12-31'});
    assert.equal(refined.total,45);
    const firstPage=await pickIds();
    assert.equal(firstPage.length,20);
    const firstPick=firstPage.includes('101')?'101':firstPage[0];
    await page.locator(`.assistant-story-pick[value="${firstPick}"]`).check();
    let laterPick;
    for(let pageNumber=2;pageNumber<=3&&!laterPick;pageNumber++){
      const ids=await advanceResultPage(pageNumber);
      assert.equal(await page.locator('.assistant-result-why').count(),0);
      laterPick=firstPick==='101'?ids[0]:ids.find(id=>id==='101');
    }
    assert(laterPick,'a later page provides the second pick, including the family-note photo');
    await page.locator(`.assistant-story-pick[value="${laterPick}"]`).check();
    const joinedOrder=[firstPick,laterPick];
    const selection=page.locator('#assistant-story-selected'),picksJump=page.locator('#assistant-picks-jump');
    const pageBeforeCheck=await pickIds(),turnsBeforeCheck=turnPosts().length;
    const resultReads=()=>requests.filter(item=>freshReadPath(item.path)||resultPagePath.test(item.path)).length;
    const readsBeforeCheck=resultReads();
    await textBox.fill('What did I pick?');
    assert.equal(await page.locator('#assistant-send').isVisible(),true,'review picks directly from a later page');
    assert.equal(await page.locator('#assistant-send').innerText(),'查看已选');
    await textBox.press('Control+Enter');
    assert.equal(await selection.evaluate(el=>el.open),true);
    assert.equal(await selection.locator('summary').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator('#assistant-picks-breakdown').innerText(),'2 张照片');
    assert.equal(await page.locator('#assistant-picks-dates').innerText(),'拍摄日期 2026-01-01');
    assert.deepEqual(await selectedIds(),joinedOrder);
    assert.equal(await textBox.inputValue(),'');
    await textBox.fill('Another unsent question');
    await page.locator('#assistant-picks-return').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-results');
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await picksJump.scrollIntoViewIfNeeded();
    assert.match(await picksJump.innerText(),/已选.*2/);
    await checkStripTargets(390,false,true);
    await page.screenshot({path:path.join(artifacts,'review-picks-shortcut.png')});
    await picksJump.click();
    assert.equal(await textBox.inputValue(),'Another unsent question');
    assert.deepEqual(await selectedIds(),joinedOrder);
    assert.deepEqual(await pickIds(),pageBeforeCheck);
    assert.equal(turnPosts().length,turnsBeforeCheck);
    assert.equal(resultReads(),readsBeforeCheck);
    await page.screenshot({path:path.join(artifacts,'review-picks-order.png')});
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:900});
    await page.locator('#assistant-picks-return').click();
    pass('Checking the pick order locally preserves the page, selected frames and a separate draft without a Search turn');
    await textBox.fill('Are any of these videos?');
    await page.locator('#assistant-send-shortcut').filter({hasText:/所有页|all pages/}).waitFor();
    await page.screenshot({path:path.join(artifacts,'typed-page-count.png')});
    await search('Are any of these videos?');
    await waitForCards(firstPage);
    const presence=turnPosts().at(-1).response.result;
    assert.deepEqual(presence,{...refined,reply:presence.reply});
    assert.match(presence.reply,/只看视频|Only videos/);
    assert.deepEqual(await selectedIds(),joinedOrder);
    pass('A typed question from a later page counts all matches and preserves the cross-page order');
    await search('那一共有几张？');
    const counted=turnPosts().at(-1).response.result;
    assert.match(counted.reply,/45 张照片和 0 段视频/);
    assert.deepEqual(counted,{...refined,reply:counted.reply});
    assert.deepEqual(await selectedIds(),joinedOrder,'counting all matches must keep the ordered picks from both pages');
    pass('Asking for a count keeps the current results and ordered story picks');
    const askAboutPicks=async(words,expectedReply)=>{
      await search(words);
      const answer=turnPosts().at(-1).response.result;
      assert.match(answer.reply,expectedReply);
      assert.deepEqual(answer,{...refined,reply:answer.reply});
      assert.deepEqual(await selectedIds(),joinedOrder,'preserve the ordered picks after '+words);
    };
    await advanceResultPage(2);
    await askAboutPicks('When were these photos taken?',/45 photos.*January 1, 2026/);
    await waitForCards(firstPage);
    pass('A typed date question on a later page preserves both picks and the current filters');
    await advanceResultPage(2);
    await askAboutPicks('When was the earliest photo taken?',/earliest recorded date.*January 1, 2026/);
    await waitForCards(firstPage);
    await askAboutPicks('这些照片相隔几天？',/有记录的拍摄日期都是 2026年1月1日/);
    pass('The earliest date and a same-day answer leave the selected story sequence unchanged');
    await advanceResultPage(2);
    await askAboutPicks('哪天拍的照片最多？',/2026年1月1日.*45 张照片.*已确认的标注/);
    await waitForCards(firstPage);
    pass('A question about the busiest day counts the whole result set and preserves ordered picks');
    await askAboutPicks('Why result 2',/Match explanation for result 2/);
    const suggestion=page.locator('#assistant-turn-trail-list > li:last-child #assistant-date-followup');
    assert.equal(await suggestion.innerText(),'第 2 项是什么时候拍的？');
    await askAboutPicks('为什么是第 2 项？',/第2项的匹配说明/);
    await askAboutPicks('Why did the twelfth photo match?',/Match explanation for result 12/);
    assert.equal(await suggestion.innerText(),'第 12 项是什么时候拍的？');
    await askAboutPicks('第十二张为什么匹配？',/第12项的匹配说明/);
    await askAboutPicks('为什么是第二张？',/第2项的匹配说明/);
    await askAboutPicks('When did we take that photo?',/Item 2 was taken on January/);
    await askAboutPicks('那第三张呢？',/第 3 项的拍摄日期是/);
    await askAboutPicks('How about the previous one?',/Item 2 was taken on January/);
    assert.equal(await suggestion.innerText(),'看当天照片和视频');
    await askAboutPicks('这张照片是在哪儿拍的？',/第 2 项.*审核地区/);
    assert(await suggestion.isHidden());
    await askAboutPicks('Where was that taken?',/single reviewed region for item 2/);
    await askAboutPicks('下一张呢？',/第 3 项.*审核地区/);
    assert(await suggestion.isHidden(),'a short place follow-up must not suggest a date');
    await askAboutPicks('What about the second one?',/single reviewed region for item 2/);
    assert(await suggestion.isHidden());
    pass('A follow-up carries the date or location topic across languages, with a day shortcut only after a date');
    await askAboutPicks('这张为什么匹配？',/第2项的匹配说明/);
    await askAboutPicks('Then when was the next photo taken?',/Item 3 was taken on January/);
    assert.equal(await suggestion.innerText(),'看当天照片和视频');
    await askAboutPicks('What did you find?',/45/);
    await advanceResultPage(2);
    await textBox.fill('Why result 2');
    assert(await page.locator('#assistant-send').isHidden(),'a numbered question must not silently jump to page one');
    await textBox.fill('现在在找什么');
    const overviewHint=page.locator('#assistant-send-shortcut').filter({hasText:/第一页|first page/});
    await overviewHint.waitFor();
    const pagePreview=async label=>{
      await settleLayout();
      const metrics=await page.evaluate(()=>{
        const pane=document.getElementById('assistant-workspace-content').getBoundingClientRect();
        const tile=document.querySelector('#assistant-turn-trail-list>li:last-child #assistant-results .assistant-thumbnail-open');
        const preview=tile.getBoundingClientRect(),pager=document.getElementById('assistant-result-pages').getBoundingClientRect();
        return {number:tile.querySelector('.assistant-thumbnail-number').textContent,
          top:Math.round(preview.top-pane.top),bottom:Math.round(pane.bottom-preview.bottom),
          pager:Math.round(pager.top-pane.top),reachable:tile.contains(document.elementFromPoint(
            preview.left+preview.width/2,preview.top+preview.height/2))};
      });
      console.log('LAYOUT '+label+' '+JSON.stringify(metrics));
      assert.equal(metrics.number,'21');
      assert(metrics.top>=0&&metrics.bottom>=0&&metrics.pager>=0&&metrics.reachable,
        label+' should keep the page range and the thumbnail above the composer');
      assert(await textBox.evaluate(el=>document.activeElement===el));
      assert.equal(await textBox.inputValue(),'现在在找什么');
      assert.deepEqual(await selectedIds(),joinedOrder);
    };
    const beforeResize=turnPosts().length;
    await pagePreview('desktop');
    await page.screenshot({path:path.join(artifacts,'typed-page-filter-recap.png')});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await settleLayout();
    await overviewHint.scrollIntoViewIfNeeded();
    assert(await overviewHint.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().right<=innerWidth));
    await page.screenshot({path:path.join(artifacts,'typed-page-filter-recap-phone.png')});
    await pagePreview('phone at 150%');
    // A user deliberately reading older replies must not be pulled to the strip.
    const older=page.locator('#assistant-turn-trail-list>li').nth(2).locator('p').last();
    const position=()=>older.evaluate(el=>Math.round(el.getBoundingClientRect().top-
      document.getElementById('assistant-workspace-content').getBoundingClientRect().top));
    await older.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
    await settleLayout();
    const olderTop=await position();
    assert(olderTop>=0&&olderTop<60);
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:900});
    await settleLayout();
    const newTop=await position();
    console.log('READING '+JSON.stringify({olderTop,newTop}));
    assert(Math.abs(olderTop-newTop)<=2,'resizing should keep the older reply at the reading position');
    assert.equal(turnPosts().length,beforeResize);
    await page.locator('#assistant-results .assistant-thumbnail-open').first().evaluate(el=>el.scrollIntoView({block:'center'}));
    await settleLayout();
    await page.setViewportSize({width:390,height:844});
    await pagePreview('phone at 100%');
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await pagePreview('phone after text enlargement');
    const focusedTile=page.locator('#assistant-results .assistant-thumbnail-open').nth(8);
    await focusedTile.evaluate(el=>{
      el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
      el.focus({preventScroll:true});
    });
    const tab=webkit&&process.platform==='darwin'?'Alt+':'';
    await page.keyboard.press(tab+'Shift+Tab');
    await page.keyboard.press(tab+'Tab');
    const tileInView=async()=>{
      await settleLayout();
      return focusedTile.evaluate(el=>{
        const rect=el.getBoundingClientRect(),pane=document.getElementById('assistant-workspace-content').getBoundingClientRect();
        return el===document.activeElement&&el.matches(':focus-visible')&&rect.top>=pane.top&&rect.bottom<=pane.bottom&&
          el.contains(document.elementFromPoint(rect.left+12,rect.top+12))&&
          el.contains(document.elementFromPoint(rect.right-12,rect.bottom-12));
      });
    };
    assert(await tileInView(),'start on a later thumbnail');
    await page.setViewportSize({width:844,height:390});
    assert(await tileInView(),'rotation should keep the keyboard-focused thumbnail in view');
    await page.screenshot({path:path.join(artifacts,'typed-focused-landscape.png')});
    await page.setViewportSize({width:390,height:844});
    assert(await tileInView(),'returning to portrait keeps the same thumbnail reachable');
    assert.equal(await textBox.inputValue(),'现在在找什么');
    assert.deepEqual(await selectedIds(),joinedOrder);
    assert.equal(turnPosts().length,beforeResize);
    pass('Resizing keeps the visible thumbnails or the earlier reply being read, with focus, picks and draft intact');
    await askAboutPicks('现在在找什么',/照片/);
    await waitForCards(firstPage);
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:960});
    pass('Natural explanations and recaps in both languages keep the ordered picks across pages');
    const previewFirst=page.locator('#assistant-results .assistant-thumbnail-open').first();
    const askDate=page.locator('#viewer-ask-date');
    const beforeDate=turnPosts().length;
    await textBox.fill('保留这条未发送的草稿。');
    await previewFirst.click();
    await page.locator('#viewer[open] #view-next:enabled').waitFor();
    assert(await askDate.isHidden(),'an unsent question prevents replacement');
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(await textBox.inputValue(),'保留这条未发送的草稿。');
    await textBox.fill('');
    await previewFirst.click();
    await page.locator('#viewer[open] #viewer-ask-date:enabled').waitFor();
    await page.screenshot({path:path.join(artifacts,'ask-date-zh-desktop.png')});
    await page.locator('#view-next').click();
    await page.locator('#viewer #view-previous:enabled').waitFor();
    await page.setViewportSize({width:390,height:845});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    assert(await askDate.evaluate(el=>el.getBoundingClientRect().height>=44&&el.scrollWidth<=el.clientWidth));
    await page.screenshot({path:path.join(artifacts,'ask-date-phone-zh-150.png')});
    await askDate.press('Enter');
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(await textBox.inputValue(),'第 2 项是什么时候拍的？','the current preview supplies the ordinal');
    assert.equal(await textBox.evaluate(el=>el===document.activeElement),true);
    assert.equal(turnPosts().length,beforeDate,'previewing and drafting do not send any turn');
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:960});
    await search(await textBox.inputValue());
    const dated=turnPosts().at(-1).response.result;
    assert.match(dated.reply,/第 2 项的拍摄日期是 2026年1月/);
    assert.deepEqual(dated,{...refined,reply:dated.reply});
    assert.deepEqual(await selectedIds(),joinedOrder);
    const followup=page.locator('#assistant-turn-trail-list > li:last-child #assistant-strip-tools #assistant-date-followup');
    await followup.waitFor({timeout:4000});
    assert.equal(await followup.innerText(),'看当天照片和视频');
    await followup.scrollIntoViewIfNeeded();
    await checkStripTargets(1280,true,true);
    await page.screenshot({path:path.join(artifacts,'same-day-strip-desktop.png')});
    await followup.click();
    assert.equal(await textBox.inputValue(),'看看那天的照片和视频');
    assert.equal(turnPosts().length,beforeDate+1);
    await textBox.fill('');
    pass('The preview drafts a date question for the viewed result and offers a same-day follow-up without sending it');
    const why=page.getByRole('button',{name:'第 20 项结果的匹配说明',exact:true});
    await why.waitFor();
    const beforeWhy=turnPosts().length,composer=page.locator('#assistant-text');
    await composer.fill('保留这条未发送的草稿。');
    await why.press('Enter');
    assert.equal(await composer.inputValue(),'保留这条未发送的草稿。');
    await composer.fill('');
    await page.setViewportSize({width:390,height:845});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await why.scrollIntoViewIfNeeded();
    assert(await why.evaluate(el=>el.getBoundingClientRect().height>=44&&el.scrollWidth<=el.clientWidth));
    await page.screenshot({path:path.join(artifacts,'why-result-action-phone-zh-150.png')});
    await why.press('Enter');
    const question=await composer.inputValue();
    assert.equal(question,'为什么是第20项结果？');
    assert.equal(await composer.evaluate(el=>el===document.activeElement),true);
    assert.equal(turnPosts().length,beforeWhy);
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:960});
    await search(question);
    const explained=turnPosts().at(-1).response.result;
    assert.equal(explained.kind,'results');
    assert.equal(explained.effect,null);
    assert.deepEqual(explained.filters,refined.filters);
    assert.deepEqual(explained.context,refined.context);
    assert.deepEqual(explained.items,refined.items);
    assert.match(explained.reply,/第20项的匹配说明/);
    assert.match(explained.reply,/人物筛选有已审核匹配记录/);
    assert.match(explained.reply,/拍摄日期筛选有匹配记录/);
    await page.waitForFunction(reply=>document.querySelector('#assistant-reply')?.textContent===reply,explained.reply);
    assert.deepEqual(await selectedIds(),joinedOrder,'an unchanged match explanation keeps picks from both pages in order');
    await followup.waitFor({timeout:4000});
    assert.equal(await followup.innerText(),'第 20 项是什么时候拍的？');
    await page.setViewportSize({width:390,height:845});
    await page.evaluate(()=>document.documentElement.style.fontSize='150%');
    await followup.scrollIntoViewIfNeeded();
    assert(await followup.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.height>=44&&el.scrollWidth<=el.clientWidth&&box.left>=0&&box.right<=innerWidth&&
        el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
    }));
    await page.screenshot({path:path.join(artifacts,'ask-after-match-phone-zh-150.png')});
    await composer.fill('保留这条未发送的草稿。');
    await followup.click();
    assert.equal(await composer.inputValue(),'保留这条未发送的草稿。');
    await composer.fill('');
    await followup.press('Enter');
    assert.equal(await composer.inputValue(),'第 20 项是什么时候拍的？');
    assert.equal(turnPosts().length,beforeWhy+1,'a date shortcut only drafts the question');
    await composer.fill('');
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    pass('A grounded match explanation requires explicit Send and retains the existing results and ordered picks');
    await search('And when was it taken?');
    const followupDate=turnPosts().at(-1).response.result;
    assert.match(followupDate.reply,/Item 20 was taken on January/);
    assert.deepEqual(followupDate,{...refined,reply:followupDate.reply});
    assert.deepEqual(await selectedIds(),joinedOrder,'a spoken-style question about that match keeps both picks');
    assert.equal(await followup.innerText(),'看当天照片和视频');
    pass('An English date question refers to the last explained item in Chinese and keeps both picks');
    const threadId=await page.locator('#assistant-private-select').inputValue();
    const resumeKey='photohouse.assistant.story-selection.v1';
    const stored=await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),resumeKey);
    assert.equal(stored.thread_id,threadId);
    assert.equal(stored.request_id,turnPosts().at(-1).response.request_id);
    assert.equal(stored.revision,turnPosts().at(-1).response.revision);
    assert.deepEqual(stored.picks.map(pick=>pick.id),joinedOrder);
    const reloadStart=requests.length;
    const turnsBeforeReload=turnPosts().length;
    let arriveAvailability,releaseAvailability;
    const availabilityRequested=new Promise(resolve=>{arriveAvailability=resolve;});
    const availabilityHeld=new Promise(resolve=>{releaseAvailability=resolve;});
    holdResultAvailability={arrive:arriveAvailability,wait:availabilityHeld};
    await page.setViewportSize({width:390,height:845});
    await page.reload();await page.locator('#grid .asset').first().waitFor();
    assert.equal(await page.evaluate(key=>sessionStorage.getItem(key)!==null,resumeKey),true,'the signed-in same-library refresh keeps the tab record');
    if(!await page.locator('#assistant-workspace-dialog').isVisible()){
      await page.locator('[href="#assistant-panel"]').first().click();
    }
    await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
    const conversation=page.locator('#assistant-private-select');
    if(!await conversation.isVisible())await page.locator('#assistant-private-management-toggle').click();
    assert.deepEqual(await selectedIds(),[],'reload keeps the selection private until the conversation is opened');
    try{
      const [read]=await Promise.all([
        page.waitForResponse(response=>response.request().method()==='GET'&&freshReadPath(response.url())),
        availabilityRequested,conversation.selectOption(threadId)
      ]);
      assert.equal(read.status(),200);
      assert.deepEqual(await selectedIds(),[],'picks stay hidden while the paging capability read is outstanding');
    }catch(error){
      console.log('Resume',requests.slice(reloadStart).map(r=>[r.path.split('?')[0].split('/').pop(),r.status]),errors);
      throw error;
    }finally{releaseAvailability();}
    await page.waitForFunction(order=>{
      const listed=[...document.querySelectorAll('#assistant-story-selected-list [data-asset-id]')];
      return listed.length===order.length&&listed.every((item,index)=>item.dataset.assetId===order[index]);
    },joinedOrder);
    const reopenedReads=requests.slice(reloadStart);
    assert.equal(reopenedReads.filter(item=>item.method==='GET'&&freshReadPath(item.path)).length,1);
    assert.equal(reopenedReads.filter(item=>item.method==='GET'&&item.path.startsWith('/assistant/workspace/v1/result-page-capabilities')).length,1);
    assert.equal(reopenedReads.filter(item=>item.method==='POST'&&resultPagePath.test(new URL(item.path,'https://photohouse.test').pathname)).length,1);
    assert.equal(turnPosts().length,turnsBeforeReload,'resuming picks keeps the existing search turn');
    pass('Reopening after a phone-size tab refresh restores both picks in order even when the paging capability response is delayed');
    const direction='帮我把我选的照片和视频整理成一个家庭故事，写得像散文一点。';
    const continuity=crossSearch;
    if(continuity){
      const keep=page.locator('#assistant-keep-picks');
      await keep.focus();await page.keyboard.press('Space');
      assert(await keep.isChecked());
      assert.match(await page.locator('[data-i18n="assistantStoryHelp"]').innerText(),/把已选画面编成故事/);
      await keep.evaluate(el=>el.scrollIntoView({block:'center'}));
      await page.screenshot({path:path.join(artifacts,'keep-picks.png')});
      await advanceResultPage(2);
      await search('只看视频');
      assert.deepEqual(turnPosts().at(-1).response.result.filters.media,['video']);
      assert.deepEqual(await selectedIds(),joinedOrder);
      await search('find videos');
      assert.deepEqual(await pickIds(),['102']);
      await picks().first().check();
      assert.deepEqual(await selectedIds(),[...joinedOrder,'102']);
      await page.locator('#assistant-picks-jump').click();
      const list=page.locator('#assistant-story-selected-list');
      await list.locator('[data-asset-id="'+joinedOrder.find(id=>id!=='101')+'"]').click();
      await list.locator('[data-selection-id="102"][data-selection-action="earlier"]').click();
      joinedOrder.splice(0,2,'102','101');
      assert.deepEqual(await selectedIds(),joinedOrder);
      const stored=await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),resumeKey);
      assert.equal(stored.keep,true);
      assert.equal(stored.picks[1].origin,turnPosts().at(-3).response.request_id);
      assert.deepEqual(Object.keys(stored.picks[1]).sort(),['id','origin','page']);
      const before=turnPosts().length;
      await page.reload();await page.locator('#grid .asset').first().waitFor();
      if(!await page.locator('#assistant-workspace-dialog').isVisible())await page.locator('[href="#assistant-panel"]').first().click();
      if(!await conversation.isVisible())await page.locator('#assistant-private-management-toggle').click();
      await conversation.selectOption(threadId);
      await page.locator('#assistant-keep-picks:checked:enabled').waitFor({state:'attached'});
      assert.deepEqual(await selectedIds(),joinedOrder);
      await page.evaluate(()=>document.documentElement.style.fontSize='150%');
      await textBox.fill(direction);await page.locator('#assistant-send').click();
      const open=page.locator('#assistant-shape-story');
      await page.waitForFunction(()=>document.activeElement.id==='assistant-shape-story');
      assert.equal(await page.locator('#story-workspace').isVisible(),false);
      assert.equal(turnPosts().length,before);
      assert.deepEqual(await selectedIds(),joinedOrder);
      for(const [width,height] of [[390,844],[1280,900]]){
        await page.setViewportSize({width,height});
        if(width===1280)await page.evaluate(()=>document.documentElement.style.fontSize='');
        if(width===1280)await open.evaluate(button=>button.scrollIntoView({block:'center'}));
        await settleLayout();
        assert(await open.evaluate(button=>{
          const r=button.getBoundingClientRect(),panel=button.closest('section');
          return r.height>=44&&panel.scrollWidth<=panel.clientWidth+1&&
            button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }),'the story action fits and remains reachable');
        await page.screenshot({path:path.join(artifacts,'cross-search-'+width+'.png')});
      }
      pass('Two searches, a video and a later-page photo, explicit reordering, same-tab reload and local story review keep both picks');
    }
    assert.equal(prepareRows().length,beforeJoinedStart.prepares);assert.equal(saves().length,beforeJoinedStart.saves);
    assert.equal(requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length,beforeJoinedStart.outlines,
      'search, refinement, paging and selecting do not generate a story before the editor action');
    const handoffStart=requests.length;
    await page.locator('#assistant-shape-story').click();
    await page.locator('#story-workspace').waitFor({state:'visible'});
    const freshCheck=requests.slice(handoffStart).find(item=>item.method==='GET'&&freshReadPath(item.path));
    assert(freshCheck,'the ordinary handoff rereads the exact current result');
    if(continuity){
      const earlier=requests.slice(handoffStart).filter(item=>resultPagePath.test(item.path));
      assert.equal(earlier.length,1);
      assert.equal(earlier[0].response.version,2);
      assert(earlier[0].response.items.some(item=>item.id==='101'));
    }
    assert.deepEqual(await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(node=>node.value)),joinedOrder);
    assert.equal(prepareRows().length,beforeJoinedStart.prepares);assert.equal(saves().length,beforeJoinedStart.saves);
    assert.equal(requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length,beforeJoinedStart.outlines,
      'opening the editor performs neither outline generation nor proposal generation');
    const joinedTitle='家人的海边片段';await page.locator('#story-workspace-title').fill(joinedTitle);await storyTheme.selectOption('trip');
    const capabilitiesResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/story-workspace/drafts/capabilities');
    await page.locator('#story-build').click();
    const capabilities=await capabilitiesResponse.then(response=>response.json());
    assert.equal(capabilities.enabled,true,`synthetic provider capability enabled: ${JSON.stringify(capabilities)}`);
    assert.equal(capabilities.can_prepare,true,`joined member may prepare: ${JSON.stringify(capabilities)}`);
    await page.locator('.story-chapter-card textarea[maxlength="6000"]').first().waitFor();
    const chapters=page.locator('.story-chapter-card');
    if(continuity){
      const input=page.locator('.story-draft-direction');
      assert.equal(await input.inputValue(),'');
      await page.locator('.story-draft-use-direction').click();
      assert.equal(await input.inputValue(),direction);
      assert.equal(prepareRows().length,beforeJoinedStart.prepares);
    }
    await chapters.first().locator('.story-source-opt-in').click();
    await chapters.first().locator('.story-chapter-split').click();assert.equal(await chapters.count(),2);
    const expectedChapters=joinedOrder.map(id=>[id]),familyChapterIndex=joinedOrder.indexOf('101');
    assert.deepEqual(await chapters.evaluateAll(cards=>cards.map(card=>[...card.querySelectorAll('.story-chapter-strip img')].map(img=>img.alt))),expectedChapters);
    const familyNoteId='family-11111111-1111-4111-8111-111111111111';
    const familyChapter=chapters.nth(familyChapterIndex);
    const selectedSource=familyChapter.locator(`.story-source-choice input[value="${familyNoteId}"]`);
    await selectedSource.waitFor({state:'visible'});
    const familyChapterSources=familyChapter.locator('.story-source-choice input[type="checkbox"]');
    for(let index=0;index<await familyChapterSources.count();index++)await familyChapterSources.nth(index).uncheck();
    if(continuity){
      // The video has its own synthetic caption. Explicitly leave it out.
      const clip=chapters.nth(1-familyChapterIndex).locator('.story-source-choice input:checked');
      assert.equal(await clip.count(),1);
      await clip.uncheck();
    }
    await selectedSource.check();
    assert.deepEqual(await familyChapter.locator('.story-source-choice input:checked').evaluateAll(nodes=>nodes.map(node=>node.value)),[familyNoteId]);
    assert.equal(await chapters.nth(1-familyChapterIndex).locator('.story-source-choice input:checked').count(),0);
    assert.equal(prepareRows().length,beforeJoinedStart.prepares);assert.equal(saves().length,beforeJoinedStart.saves,
      'chapter arrangement and explicit family-source selection do not generate or save');
    const prepareBefore=prepareRows().length;
    const proposalResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/story-workspace/drafts/prepare');
    await page.locator('.story-draft-prepare').click();await proposalResponse;
    assert.equal(prepareRows().length,prepareBefore+1);assert.equal(saves().length,beforeJoinedStart.saves);
    const proposalCall=prepareRows().at(-1);assert.equal(proposalCall.status,200);
    const generated=proposalCall.response;assert.equal(generated.state,'needs_review');
    assert.equal(generated.chapters[familyChapterIndex].narration,'合成整理文字，仅供家人核对。');
    assert.deepEqual(generated.chapters[familyChapterIndex].citations.map(citation=>citation.source_id),[familyNoteId]);
    const proposal=JSON.parse(proposalCall.body);
    if(continuity)assert.equal(proposal.author_direction,direction,'changing the theme and splitting chapters preserve the reviewed instruction');
    assert.deepEqual(proposal.selection.asset_ids,joinedOrder);
    assert.deepEqual(proposal.selection.chapters.map(chapter=>chapter.asset_ids),expectedChapters);
    assert.deepEqual(proposal.selection.chapters.map(chapter=>chapter.evidence_ids),expectedChapters.map((_chapter,index)=>index===familyChapterIndex?[familyNoteId]:[]));
    await page.waitForFunction(({chapter,narration})=>
      document.querySelectorAll('.story-chapter-card textarea[maxlength="6000"]')[chapter]?.value===narration,
      {chapter:familyChapterIndex,narration:generated.chapters[familyChapterIndex].narration});
    const reviewedNarration='家人核对后的海边回忆。';
    await familyChapter.locator('textarea[maxlength="6000"]').fill(reviewedNarration);
    await page.locator('.story-draft-reviewed').check();
    assert.equal(await page.locator('#story-save-memory').isDisabled(),false);
    assert.equal(saves().length,beforeJoinedStart.saves,'a prepared and reviewed proposal is still unsaved');
    const saveStart=requests.length;await page.locator('#story-save-memory').click();
    await page.waitForFunction(()=>/Saved in this library|已保存/.test(document.querySelector('#story-workspace-status')?.textContent||''));
    const saved=saves().at(-1);assert(saved&&requests.indexOf(saved)>=saveStart);
    const savedBody=JSON.parse(saved.body),savedChapters=JSON.parse(savedBody.chapters);
    assert.equal(savedBody.title,joinedTitle);assert.equal(savedBody.theme,'trip');assert.equal(savedBody.asset_ids,joinedOrder.join(','));
    assert.deepEqual(savedChapters.map(chapter=>chapter.asset_ids),expectedChapters);
    assert.deepEqual(savedChapters.map(chapter=>chapter.evidence_ids),expectedChapters.map((_chapter,index)=>index===familyChapterIndex?[familyNoteId]:[]));
    const storyId=saved.response.id;assert(storyId);
    const saveCount=saves().length,prepareCount=prepareRows().length;
    await page.locator('#story-workspace-close').click();
    const shelfCard=page.locator('#saved-memory-list .saved-memory-card').filter({hasText:joinedTitle});
    const reopenStart=requests.length;
    await shelfCard.locator('button').first().click();await page.locator('#story-reader').waitFor({state:'visible'});
    const reopenedCall=requests.slice(reopenStart).find(item=>{
      const url=new URL(item.path,'https://photohouse.test');
      return item.method==='GET'&&url.pathname===`/memory-stories/${storyId}`&&url.searchParams.get('source_review')==='1';
    });
    assert(reopenedCall,'reopening uses the current authorized source-review projection');
    const reopened=reopenedCall.response;
    assert.equal(reopened.saved,true);assert.equal(reopened.id,storyId);assert.equal(reopened.title,joinedTitle);
    assert.deepEqual(reopened.items.map(item=>item.id),joinedOrder);
    assert.deepEqual(reopened.chapters.map(chapter=>chapter.asset_ids),expectedChapters);
    assert.deepEqual(reopened.chapters.map(chapter=>chapter.evidence_ids),expectedChapters.map((_chapter,index)=>index===familyChapterIndex?[familyNoteId]:[]));
    assert.equal(reopened.chapters[familyChapterIndex].narration,reviewedNarration);
    const reopenedFamilyNote=reopened.items.find(item=>item.id==='101')?.evidence.find(evidence=>evidence.id===familyNoteId);
    assert.equal(reopenedFamilyNote?.source,'family');assert.equal(reopenedFamilyNote?.text,'Synthetic original wording kept private');
    assert.equal(saves().length,saveCount);assert.equal(prepareRows().length,prepareCount);
    pass('Joined Jude Search/refinement, paged ordered selection, chapters, explicit family evidence, reviewed proposal, save and reopen uses one ordinary UI/API journey');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const pageCalls=requests.filter(item=>resultPagePath.test(item.path));
    const receiptCalls=requests.filter(item=>item.method==='GET'&&freshReadPath(item.path));
    const summary={checks,elapsed_ms:Date.now()-startedAt,assistant_turn_posts:turnPosts().length,result_page_posts:pageCalls.filter(item=>item.method==='POST').length,fresh_current_result_gets:receiptCalls.length,story_outline_posts:requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length,story_saves:requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,requests:requests.length,blockedOrigins:blocked,pageErrors:errors,syntheticBackend:true};
    fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));console.log('RESULT '+JSON.stringify({...summary,artifacts}));return;
  }
  {
    const composer=page.locator('#assistant-text');
    const videoFilter=page.locator('#assistant-search-refinements').getByRole('button',{name:'只看视频',exact:true});
    const freshCount=()=>requests.filter(item=>item.method==='GET'&&freshReadPath(item.path)).length;
    const checkThumbnails=async()=>{
      const shown=await page.evaluate(()=>{
        const viewport=document.getElementById('assistant-workspace-content').getBoundingClientRect();
        const first=document.querySelector('#assistant-results .assistant-thumbnail-open').getBoundingClientRect();
        const nav=document.getElementById('assistant-result-pages'),row=nav.getBoundingClientRect();
        return {top:Math.round(first.top-viewport.top),bottom:Math.round(viewport.bottom-first.bottom),
          pagerTop:Math.round(row.top-viewport.top),before:row.bottom<=first.top,overflow:nav.scrollWidth-nav.clientWidth};
      });
      if(shown.top<0||shown.bottom<0)await page.screenshot({path:path.join(artifacts,'thumbnail-out-of-view.png')});
      assert(shown.top>=0&&shown.bottom>=0,`paging must reveal the first thumbnail ${JSON.stringify(shown)}`);
      assert(shown.before&&shown.pagerTop>=0&&shown.overflow<=1,`show the current range immediately above the photos ${JSON.stringify(shown)}`);
    };
    const secondPage=async(keyboard=false)=>{
      const next=page.locator('#assistant-result-page-next');
      if(keyboard){await next.focus();await page.keyboard.press('Enter');}
      else await next.click();
      await page.waitForFunction(()=>!document.getElementById('assistant-result-page-previous').disabled);
      await checkThumbnails();
      if(keyboard)assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-results');
    };
    await page.setViewportSize({width:390,height:844});
    await search('找2026年1月示例儿童的照片');
    await checkThumbnails();
    const firstAnswer=await pickIds();
    const openedByServer=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+firstAnswer[0]);
    await search('Open the first photo');
    assert.equal((await openedByServer).status(),200);
    assert.equal(turnPosts().at(-1).response.result.kind,'open');
    await page.locator('#viewer[open]').waitFor();
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    const latest=page.locator('#assistant-turn-trail-list > li').last();
    assert.deepEqual(await latest.locator('#assistant-results .assistant-result').evaluateAll(nodes=>nodes.map(n=>n.dataset.assetId)),firstAnswer);
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.assistant-result')?.dataset.assetId),firstAnswer[0]);
    pass('A server-authorized open returns to the exact private reply and its ordered thumbnails');
    await search('找2026年1月示例儿童的照片');
    const pagerSend=page.locator('#assistant-send');
    const beforePaging=turnPosts().length,firstId=(await pickIds())[0];
    await picks().first().check();
    const beforePreview=freshCount();
    await composer.fill('Open item 2');
    const preview=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+firstAnswer[1],{timeout:6000});
    await pagerSend.click();
    assert.equal((await preview).status(),200);
    await page.locator('#viewer[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.deepEqual(await selectedIds(),[firstId],'preview by number on page one keeps picks');
    assert.equal(freshCount(),beforePreview+1,'an ordinal rechecks the saved result before opening it');
    assert.equal(turnPosts().length,beforePaging);
    assert.deepEqual(await pickIds(),firstAnswer);
    pass('Opening a visible number on page one preserves the result and selected story frames');
    await composer.fill('Open item 21');
    assert.equal(await pagerSend.isDisabled(),true);
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/打开第1项/);
    const priorDetailCount=requests.filter(row=>row.path.startsWith('/assets/detail/')).length;
    for(const change of ['edit','reopen']){
      await composer.fill('打开第3项');
      const checking=page.waitForRequest(request=>freshReadPath(request.url()),{timeout:6000});
      const returned=page.waitForResponse(response=>freshReadPath(response.url()),{timeout:8000});
      arriveFreshCheck=()=>{};
      holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
      try{
        await pagerSend.click();await checking;
        if(change==='edit')await composer.fill('A newer question');
        else{
          await page.locator('#assistant-workspace-close').click();
          await page.locator('#memory-assistant').click();
        }
      }finally{releaseFreshCheck();}
      assert.equal((await returned).status(),200);
      await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
      assert.equal(await page.locator('#viewer').isVisible(),false);
      assert.equal(await composer.inputValue(),change==='edit'?'A newer question':'打开第3项');
      assert.deepEqual(await selectedIds(),[firstId]);
    }
    assert.equal(requests.filter(row=>row.path.startsWith('/assets/detail/')).length,priorDetailCount);
    pass('Editing the preview command or leaving Jude cancels a late first-page open');
    await composer.fill('Previous page');
    assert.equal(await pagerSend.isDisabled(),true);
    await composer.press('Control+Enter');
    assert.deepEqual(await selectedIds(),[firstId]);
    await composer.fill('“下一页”');
    assert.equal(await pagerSend.innerText(),'查找','quoted words are still a search');
    await composer.fill('Next page, only videos');
    assert.equal(await pagerSend.innerText(),'查找','mixed text must not page');
    const startJump=requests.length;
    await composer.fill('Go to page 4');
    assert.equal(await pagerSend.isDisabled(),true);
    await composer.press('Control+Enter');
    assert.equal(await composer.inputValue(),'Go to page 4');
    await composer.fill('请跳到第三页');
    assert.equal(await pagerSend.innerText(),'跳转');
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/第 3 页/);
    await composer.press('Control+Enter');
    await page.waitForFunction(()=>document.querySelectorAll('.assistant-story-pick').length===5&&
      !document.getElementById('assistant-result-page-previous').disabled);
    await checkThumbnails();
    assert.deepEqual(requests.slice(startJump).filter(r=>r.path.endsWith('/result-pages')).map(r=>r.response.page),[3]);
    await composer.fill('Go to the last page');
    assert.equal(await pagerSend.isDisabled(),true);
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),/已经在这一页/);
    await composer.fill('Go back to the first page');
    const jumpedBack=page.waitForRequest(r=>freshReadPath(r.url()));
    await pagerSend.click();await jumpedBack;
    await page.waitForFunction(()=>document.getElementById('assistant-result-page-return').hidden&&
      !document.getElementById('assistant-result-page-next').disabled);
    assert.deepEqual(await selectedIds(),[firstId]);
    assert.equal(await composer.inputValue(),'');
    assert.equal(turnPosts().length,beforePaging);
    pass('Typing a page number skips the intermediate read, checks a return and never submits an invalid destination');
    const pageChooser=page.locator('#assistant-result-page-position');
    const pageNumber=page.locator('#assistant-jump-number'),goToPage=page.locator('#assistant-jump-go');
    await composer.fill('Keep this draft');
    const beforeChooser=requests.length;
    await pageChooser.click();
    assert.equal(await pageNumber.inputValue(),'1');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-jump-number');
    assert.equal(await goToPage.isDisabled(),true);
    for(const bad of ['0','3.1','-2','4','0003','30000']){
      await pageNumber.fill(bad);
      assert.equal(await pageNumber.getAttribute('aria-invalid'),'true',bad);
      assert.equal(await goToPage.isDisabled(),true);
      await pageNumber.press('Enter');
    }
    await pageNumber.fill('３');
    assert.equal(await goToPage.isEnabled(),true);
    await page.screenshot({path:path.join(artifacts,'page-chooser-phone.png')});
    await goToPage.click();
    await page.waitForFunction(()=>document.querySelectorAll('.assistant-story-pick').length===5&&
      !document.getElementById('assistant-result-page-previous').disabled);
    await checkThumbnails();
    assert.equal(await pageNumber.isVisible(),false);
    assert.deepEqual(requests.slice(beforeChooser).filter(r=>r.path.endsWith('/result-pages')).map(r=>r.response.page),[3]);
    assert.equal(await composer.inputValue(),'Keep this draft');
    await pageChooser.press('Enter');
    await pageNumber.fill('1');
    await pageNumber.press('Enter');
    await page.waitForFunction(()=>document.getElementById('assistant-result-page-return').hidden&&
      !document.getElementById('assistant-result-page-next').disabled);
    await checkThumbnails();
    assert.equal(await composer.inputValue(),'Keep this draft');
    assert.deepEqual(await selectedIds(),[firstId]);
    assert.equal(turnPosts().length,beforePaging);
    pass('Page chooser accepts a fullwidth number, rejects invalid destinations and keeps the draft and selection');
    await composer.fill('下一页');
    assert.equal(await pagerSend.innerText(),'下一页');
    await composer.press('Control+Enter');
    await page.waitForFunction(()=>!document.getElementById('assistant-result-page-previous').disabled);
    await checkThumbnails();
    assert.match(await page.locator('#assistant-result-page-position').innerText(),/21–40/);
    assert.equal(await composer.inputValue(),'');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text');
    const secondId=(await pickIds())[0];
    const pageHint=page.locator('#assistant-send-shortcut');
    assert.match(await pageHint.innerText(),/打开第21项/);
    const detailReads=()=>requests.filter(r=>r.path.startsWith('/assets/detail/')).length;
    const beforeNatural=detailReads();
    await composer.fill('Can you open the 21st video?');
    assert.equal(await pagerSend.isDisabled(),true);
    assert.match(await pageHint.innerText(),/这一项是照片/);
    await page.screenshot({path:path.join(artifacts,'preview-kind-guidance.png')});
    await composer.press('Control+Enter');
    assert.equal(detailReads(),beforeNatural);
    await composer.fill('Could you open the twenty-first photo?');
    const naturalPreview=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+secondId);
    await pagerSend.click();
    assert.equal((await naturalPreview).status(),200);
    await page.locator('#viewer[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(turnPosts().length,beforePaging);
    assert.equal(detailReads(),beforeNatural+1);
    assert.deepEqual(await selectedIds(),[firstId]);
    const initialReads=detailReads();
    await composer.fill('Open item 1');
    assert.equal(await pagerSend.isDisabled(),true);
    await composer.press('Control+Enter');
    assert.equal(detailReads(),initialReads,'never treat item 1 as the first card of the later page');
    await composer.fill('Open item 21, then send it');
    assert.equal(await pagerSend.isHidden(),true);
    await composer.fill('打开第二十一张。');
    const authorizedDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+secondId);
    await pagerSend.click();
    assert.equal((await authorizedDetail).status(),200);
    await page.locator('#viewer[open]').waitFor();
    assert.equal(detailReads(),initialReads+1);
    assert.equal(turnPosts().length,beforePaging);
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(await composer.inputValue(),'');
    assert.equal((await pickIds())[0],secondId);
    assert.deepEqual(await selectedIds(),[firstId]);
    await composer.fill('Open item 22');
    const another=(await pickIds())[1],thirdId=(await pickIds())[2];
    const englishDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+another);
    await composer.press('Control+Enter');
    assert.equal((await englishDetail).status(),200);
    await page.locator('#viewer[open]').waitFor();
    const nextDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+thirdId);
    await page.locator('#view-next').click();
    assert.equal((await nextDetail).status(),200);
    await page.keyboard.press('Escape');
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.assistant-result')?.dataset.assetId),another);
    const afterViewing=detailReads();
    assert.equal(afterViewing,initialReads+3,'two opens and one step in the viewer');
    assert.equal(turnPosts().length,beforePaging);
    pass('A typed item number opens only its authorized card on the visible later page');
    await picks().first().check();
    await composer.fill('Show the next page.');
    await pagerSend.click();
    await page.waitForFunction(()=>document.querySelectorAll('#assistant-results .assistant-result').length===5);
    assert.match(await pageHint.innerText(),/打开第41项/);
    await composer.fill('Open item 21');
    assert.equal(await pagerSend.isDisabled(),true);
    assert.equal(detailReads(),afterViewing);
    const lastOnThirdPage=(await pickIds()).at(-1);
    await composer.fill('Open the sixth item on this page');
    assert(await pagerSend.isHidden()||await pagerSend.isDisabled());
    await composer.press('Control+Enter');
    assert.equal(detailReads(),afterViewing);
    await composer.fill('打开本页最后一张照片');
    const lastDetail=page.waitForResponse(r=>new URL(r.url()).pathname==='/assets/detail/'+lastOnThirdPage);
    await pagerSend.click();
    assert.equal((await lastDetail).status(),200);
    await page.locator('#viewer[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.equal(detailReads(),afterViewing+1);
    assert.deepEqual(await selectedIds(),[firstId,secondId]);
    assert.equal(turnPosts().length,beforePaging);
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.assistant-result')?.dataset.assetId),lastOnThirdPage);
    pass('Explicit last on this page opens card 45 on a five-card page and out-of-range requests do not open anything');
    await composer.fill('下一页');
    assert.equal(await pagerSend.isDisabled(),true);
    await composer.fill('上一页');
    await pagerSend.click();
    await page.waitForFunction(id=>document.querySelector('.assistant-story-pick')?.value===id,secondId);
    await composer.fill('Previous page!');
    const firstResultRead=page.waitForRequest(r=>freshReadPath(r.url()));
    arriveFreshCheck=()=>{};
    holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
    try{
      await pagerSend.click();await firstResultRead;
      await composer.fill('My next question');
    }finally{releaseFreshCheck();}
    await page.waitForFunction(()=>document.getElementById('assistant-result-page-return').hidden&&
      !document.getElementById('assistant-result-page-next').disabled);
    assert.equal(await composer.inputValue(),'My next question');
    assert.deepEqual(await selectedIds(),[firstId,secondId]);
    assert.equal(turnPosts().length,beforePaging,'typed page changes must not create turns or clear picks');
    await page.locator('#assistant-story-selection-clear').click();
    assert.equal(await page.locator('#assistant-picks-jump').isHidden(),true);
    assert.equal(await page.locator('#assistant-picks-breakdown').textContent(),'');
    assert.equal(await page.locator('#assistant-picks-dates').textContent(),'');
    pass('Typed page commands keep the current result, draft edits and ordered picks across three pages');
    await page.setViewportSize({width:1280,height:900});
    await search('找示例儿童的照片');
    await secondPage(true);
    await page.locator('#assistant-result-page-previous').click();
    await page.waitForFunction(()=>document.getElementById('assistant-result-page-return').hidden&&
      !document.getElementById('assistant-result-page-next').disabled);
    await checkThumbnails();
    await secondPage();
    const before=turnPosts().length,reads=freshCount();
    const resumeQuestion=page.locator('#assistant-resume-question');
    await composer.fill('My unfinished question');
    await videoFilter.click();
    assert.equal(await composer.inputValue(),'My unfinished question');
    assert.equal(freshCount(),reads,'existing draft prevents an unrequested page reset');
    assert.equal(await page.locator('#assistant-send').isHidden(),true);
    assert.equal(await composer.getAttribute('aria-keyshortcuts'),null);
    const jump=page.locator('#assistant-filter-jump');
    for(const [width,height,font] of [[1280,900,100],[670,320,100],[320,844,200],[390,844,150]]){
      await page.setViewportSize({width,height});
      await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',font);
      const pages=page.locator('#assistant-result-pages');
      const row=await pages.evaluate(nav=>({
        width:nav.clientWidth,scroll:nav.scrollWidth,height:nav.clientHeight,
        targets:[...nav.querySelectorAll('button')].filter(el=>!el.closest('[hidden]')).map(el=>[el.offsetWidth,el.offsetHeight])
      }));
      assert(row.scroll<=row.width+1&&row.height<=90&&row.targets.every(([w,h])=>w>=44&&h>=44),
        JSON.stringify({width,font,row}));
      assert.equal(await pages.getByRole('button',{name:'上一页'}).count(),1);
      assert.equal(await pages.getByRole('button',{name:'下一页'}).count(),1);
      assert.equal(row.targets.length,3);
      await pageChooser.click();
      assert.equal(await pageNumber.inputValue(),'2');
      await pageNumber.fill('1');
      const control=await pages.evaluate(nav=>{
        const pane=document.getElementById('assistant-workspace-content').getBoundingClientRect();
        const input=document.getElementById('assistant-jump-number').getBoundingClientRect();
        const submit=document.getElementById('assistant-jump-go').getBoundingClientRect(),box=nav.getBoundingClientRect();
        return {overflow:nav.scrollWidth-nav.clientWidth,
          centered:Math.abs(input.left+submit.right-box.left-box.right)<3&&Math.abs(input.top-submit.top)<2,
          visible:input.top>=pane.top-1&&input.bottom<=pane.bottom+1&&input.left>=pane.left+6,
          targets:[...nav.querySelectorAll('input,button')].map(el=>[el.offsetWidth,el.offsetHeight])};
      });
      assert(control.centered&&control.visible&&control.overflow<=1&&control.targets.every(([w,h])=>w>=44&&h>=44),
        JSON.stringify({width,font,control}));
      await page.screenshot({path:path.join(artifacts,'jump-'+width+'.png')});
      await pageNumber.press('Escape');
      assert.equal(await pageChooser.getAttribute('aria-expanded'),'false');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-result-page-position');
      assert.equal(await page.locator('#assistant-workspace-dialog').isVisible(),true);
      if(width===1280)continue;
      await page.locator('#assistant-results').evaluate(el=>{el.scrollLeft=el.scrollWidth;});
      const x=await page.locator('#assistant-results').evaluate(el=>el.scrollLeft);
      assert(x>0);
      await jump.scrollIntoViewIfNeeded();
      await checkStripTargets(width,false);
      await page.screenshot({path:path.join(artifacts,'applied-filters-'+width+'.png')});
      const atFinalCard=await page.locator('#assistant-results').evaluate(strip=>{
        const last=strip.querySelector('.assistant-result:last-child .assistant-thumbnail-open').getBoundingClientRect();
        const bounds=strip.getBoundingClientRect();
        return last.left>=bounds.left-1&&last.right<=bounds.right+1&&
          Math.abs(strip.scrollWidth-strip.clientWidth-strip.scrollLeft)<=1;
      });
      assert(atFinalCard,'the final thumbnail stays reachable after resizing to '+width+'px at '+font+'%');
      await jump.click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-search-summary-title');
      const space=await page.locator('#assistant-workspace-content').evaluate(el=>{
        const r=el.getBoundingClientRect();
        return Math.min(r.bottom,innerHeight)-Math.max(r.top,0);
      });
      assert(space>=Math.min(200,height*.5),'the conversation needs room to read conditions at '+width+'px, got '+space);
      await page.screenshot({path:path.join(artifacts,'review-filters-'+width+'.png')});
      await page.locator('#assistant-filter-return').click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-results');
      assert.equal(await page.locator('#assistant-results').evaluate(el=>el.scrollLeft),x);
    }
    assert.equal(freshCount(),reads);
    assert.equal(await composer.inputValue(),'My unfinished question');
    await resumeQuestion.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(artifacts,'later-page-compose-mobile.png')});
    const box=await resumeQuestion.boundingBox();
    assert(box.x>=0&&box.x+box.width<=390&&box.y>=0&&box.y+box.height<=844&&box.height>=44);
    await resumeQuestion.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>!document.getElementById('assistant-send').disabled);
    assert.equal(await composer.inputValue(),'My unfinished question');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text');
    assert.equal(await composer.getAttribute('aria-keyshortcuts'),'Control+Enter Meta+Enter');
    assert.equal(freshCount(),reads+1);
    assert.equal(turnPosts().length,before);
    await page.evaluate(()=>document.documentElement.style.fontSize='');
    await page.setViewportSize({width:1280,height:900});
    await composer.fill('');
    await secondPage();
    const held=page.waitForRequest(request=>freshReadPath(request.url()));
    arriveFreshCheck=()=>{};
    holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
    try{
      await videoFilter.click();await held;
      await composer.fill('An edit during revalidation');
    }finally{releaseFreshCheck();}
    await page.waitForFunction(()=>!document.getElementById('assistant-send').disabled);
    assert.equal(await composer.inputValue(),'An edit during revalidation');
    assert.equal(turnPosts().length,before);
    pass('Existing text and edits during a protected return survive without submission');
    await composer.fill('');
    await secondPage();
    await page.screenshot({path:path.join(artifacts,'later-page-compose-desktop.png')});
    await videoFilter.click();
    await page.waitForFunction(()=>document.getElementById('assistant-text').value==='只看视频');
    assert.equal(await page.locator('#assistant-send').isEnabled(),true,'a later-page filter leaves an actionable draft');
    assert.equal(freshCount(),reads+3);
    assert.equal(turnPosts().length,before,'a filter prepares a question without submitting it');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text');
    await page.locator('#assistant-send').click();
    await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
    assert.equal(turnPosts().length,before+1);
    assert.deepEqual(turnPosts().at(-1).response.result.filters.people,{ids:['301'],match:'any'});
    assert.deepEqual(await pickIds(),['102']);
    pass('A later-page filter prepares an editable follow-up in the same private search');
    const send=page.locator('#assistant-send');
    await search('找示例儿童的照片');
    await secondPage();
    const beforeDirect=turnPosts().length,directReads=freshCount();
    await composer.fill('只看视频');
    assert.equal(await send.isVisible(),true,'a complete media filter can be sent once from page two');
    assert.equal(await composer.getAttribute('aria-keyshortcuts'),'Control+Enter Meta+Enter');
    await picks().first().check();
    assert.equal(await send.isHidden(),true,'do not replace picked photos with a new filter');
    await composer.press('Control+Enter');
    assert.equal(freshCount(),directReads);
    assert.equal(turnPosts().length,beforeDirect);
    assert.deepEqual(await selectedIds(),['2023']);
    await picks().first().uncheck();
    const heldDirect=page.waitForRequest(request=>freshReadPath(request.url()));
    holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
    try{
      await send.click();await heldDirect;
      assert.equal(await send.isDisabled(),true);
      await composer.fill('A separate question');
      await composer.fill('只看视频');
    }finally{releaseFreshCheck();}
    await page.waitForFunction(()=>!document.getElementById('assistant-send').disabled);
    assert.equal(turnPosts().length,beforeDirect,'editing then restoring the text cancels the old Send');
    assert.equal(await composer.inputValue(),'只看视频');
    await composer.fill('');
    await secondPage();
    await composer.fill('只看视频，打开第21项');
    assert.equal(await send.isHidden(),true,'a compound command must not target an item on the wrong page');
    await composer.fill('只看视频');
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(artifacts,'later-page-media-filter.png')});
    const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/turns'));
    await composer.press('Control+Enter');
    assert.equal((await submitted).status(),200);
    await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
    assert.equal(turnPosts().length,beforeDirect+1);
    assert.equal(freshCount(),directReads+2);
    assert.equal(JSON.parse(turnPosts().at(-1).body).text,'只看视频');
    assert.deepEqual(turnPosts().at(-1).response.result.filters.people,{ids:['301'],match:'any'});
    assert.deepEqual(await pickIds(),['102']);
    assert.equal(await page.locator('#assistant-turn-trail-list > li').last().locator('#assistant-results [data-asset-id="102"]').count(),1);
    assert.equal(await composer.inputValue(),'');
    await page.setViewportSize({width:1280,height:900});
    pass('Explicit page-two media filters recheck the current result, preserve picks and cancel on edits');
    const january='find photos of Sample Child in January 2026';
    await search(january);
    const januaryPhotos=turnPosts().at(-1).response.result;
    await secondPage();
    const beforeEnglish=turnPosts().length;
    await composer.fill('Any videos?');
    await send.click();
    await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
    assert.equal(turnPosts().length,beforeEnglish+1);
    assert.deepEqual(turnPosts().at(-1).response.result.filters,{
      date:{from:'2026-01-01',to:'2026-01-31'},people:{ids:['301'],match:'any'},media:['video']
    });
    await search('Back to photos');
    assert.deepEqual(turnPosts().at(-1).response.result.filters,januaryPhotos.filters);
    assert.deepEqual(await pickIds(),januaryPhotos.items.map(item=>item.id));
    await secondPage();
    await composer.fill('有照片吗？');
    const rejected=page.waitForResponse(r=>freshReadPath(r.url()));
    failNextFreshCheck=409;
    await send.click();
    assert.equal((await rejected).status(),409);
    await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
    assert.equal(await composer.inputValue(),'有照片吗？');
    assert.equal(turnPosts().length,beforeEnglish+2,'changed results cannot silently start a wider search');
    assert.equal(await send.isHidden(),true);
    const old=await page.locator('#assistant-private-select').inputValue();
    await page.locator('#assistant-private-new').click();
    await page.waitForFunction(id=>document.querySelector('#assistant-private-select').value!==id&&
      !document.querySelector('#assistant-private-new').disabled,old);
    pass('Later-page follow-ups retain the month and person and stop on a changed result');
  }
  await search('找示例儿童的视频');
  assert.deepEqual(turnPosts().at(-1).response.result.items.map(item=>item.kind),['video']);
  assert.equal(await picks().count(),1,'a video result also has an asset-bound selection control');
  await picks().first().check();
  const videoPrompt=page.locator('#assistant-text');
  await videoPrompt.fill('麻烦你帮我打开第一张照片吧');
  assert.equal(await page.locator('#assistant-send').isDisabled(),true);
  assert.match(await page.locator('#assistant-send-shortcut').innerText(),/这一项是视频/);
  await videoPrompt.fill('Open the first clip.');
  assert.equal(await page.locator('#assistant-send').isEnabled(),true);
  await videoPrompt.fill('');
  await picks().first().uncheck();
  for(const [width,font] of [[1280,100],[390,150]]){
    await page.setViewportSize({width,height:844});
    await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',font);
    await page.locator('#assistant-results .assistant-thumbnail-open').scrollIntoViewIfNeeded();
    const metrics=await page.locator('#assistant-results').evaluate(strip=>{
      const first=strip.querySelector('.assistant-thumbnail-open').getBoundingClientRect();
      return {width:first.width,overflow:strip.scrollWidth-strip.clientWidth};
    });
    assert(metrics.width>220&&metrics.overflow<=1,`single match at ${width}px: ${JSON.stringify(metrics)}`);
    await page.screenshot({path:path.join(artifacts,`single-match-${width}.png`)});
  }
  await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.setViewportSize({width:1280,height:900});
  await search('找示例儿童');
  assert.equal(await page.locator('.assistant-result').evaluateAll(cards=>cards.length>0),true);
  assert.equal(await page.locator('#assistant-story-selection').isVisible(),true);
  assert.equal(await page.locator('#assistant-shape-album').isHidden(),true,'contributors cannot start an album');
  assert.equal(await hideExisting.isHidden(),true,'plain search-to-story has no existing frames to hide');
  assert.equal(await keepSearching.isHidden(),true,'the continuation action is chapter-scoped');
  assert.match(await count(),/0\s*\/\s*24/);
  assert.equal(await picks().count(),await resultCards.count());
  assert.deepEqual(await resultCards.evaluateAll(cards=>cards.map(card=>card.dataset.assetId)),await pickIds());
  await resultCards.first().getByRole('button',{name:'打开照片',exact:true}).click();
  await page.locator('#viewer').waitFor({state:'visible'});
  assert.equal(await page.locator('#viewer-story-pick').isVisible(),false,'ordinary viewer has no story-selection action');
  await page.locator('#close-viewer').click();await page.locator('#viewer').waitFor({state:'hidden'});
  await page.locator('#assistant-workspace-dialog[open]').waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement.closest('.assistant-result')?.dataset.assetId),(await pickIds())[0],
    'closing the result returns focus to its thumbnail');
  pass('Result cards expose asset-bound selection controls and an empty, visible selection toolbar');

  // A normal search result uses image fixtures; the separate video-filtered
  // turn above proved video controls, and scene pages below exercise persistence.
  const firstId=(await pickIds())[0],keyboardPick=page.locator(`.assistant-story-pick[value="${firstId}"]`);
  await keyboardPick.focus();await page.keyboard.press('Space');assert.equal(await keyboardPick.isChecked(),true);
  assert.deepEqual(await selectedIds(),[firstId]);assert.equal(new Set(await selectedIds()).size,1);assert.match(await count(),/1\s*\/\s*24/);
  await page.keyboard.press('Space');assert.equal(await keyboardPick.isChecked(),false);assert.match(await count(),/0\s*\/\s*24/);
  await keyboardPick.check();
  const beforeHistoryReload=turnPosts().length;
  await page.locator('#assistant-private-management-toggle').click();
  await page.locator('#assistant-private-reload-history').click();
  await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
  assert.deepEqual(await selectedIds(),[firstId],'reloading the current conversation retains the selected authorized frame');
  assert.equal(turnPosts().length,beforeHistoryReload,'loading the result again does not submit a new turn');
  await page.locator('#assistant-story-selection-clear').click();assert.match(await count(),/0\s*\/\s*24/);
  await search('找示例儿童');
  assert.match(await count(),/0\s*\/\s*24/,'a new result turn starts with an empty selection');
  pass('Selection identities stay unique, Clear empties the choice, and a new result turn resets it');

  // The scene fixture has 46 synthetic images on three 20-item pages.
  if(!await page.locator('#assistant-scene').evaluate(node=>node.open))await page.locator('#assistant-scene > summary').click();
  await page.locator('#assistant-scene-text').fill('孩子 flying a kite 蓝桥旁');await page.locator('#assistant-scene-confirm').check();await page.locator('#assistant-scene-send').click();
  await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);assert.equal(await resultCards.count(),20);
  assert.equal(await page.locator('#assistant-scene-page-next').isEnabled(),true);
  const firstPage=await pickIds();assert.equal(new Set(firstPage).size,20);
  for(const id of firstPage.slice(0,20))await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  await page.locator('#assistant-scene-page-next').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId!==expected,firstPage[0]);
  const secondPage=await pickIds();assert.equal(secondPage.length,20);
  for(const id of secondPage.slice(0,4))await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  assert.match(await count(),/24\s*\/\s*24/);assert.equal(await page.locator('#assistant-shape-story').isDisabled(),false);
  assert.deepEqual(await selectedIds(),[...firstPage,...secondPage.slice(0,4)]);
  if(!await page.locator('#assistant-story-selected').evaluate(node=>node.open))await page.locator('#assistant-story-selected > summary').click();
  const lastAtCap=secondPage[3];
  await page.locator(`#assistant-story-selected-list [data-selection-id="${lastAtCap}"][data-selection-action="earlier"]`).click();
  assert.match(await count(),/24\s*\/\s*24/,'moving a frame preserves the full selection');
  assert.equal(await page.locator(`.assistant-story-pick[value="${secondPage[4]}"]`).isDisabled(),true);
  await page.locator(`#assistant-story-selected-list [data-selection-id="${lastAtCap}"][data-selection-action="later"]`).click();
  assert.deepEqual(await selectedIds(),[...firstPage,...secondPage.slice(0,4)]);
  const overflow=secondPage[4];assert.equal(await page.locator(`.assistant-story-pick[value="${overflow}"]`).isDisabled(),true);
  await page.locator('#assistant-scene-page-return').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,firstPage[0]);
  assert.equal(await page.locator('.assistant-story-pick:checked').count(),20,'returning to page one retains its checked controls');
  assert.match(await count(),/24\s*\/\s*24/,'the cross-page count remains stable');
  assert.deepEqual(await selectedIds(),[...firstPage,...secondPage.slice(0,4)]);
  await page.setViewportSize({width:1280,height:900});
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'assistant-selection-toolbar-desktop.png'),fullPage:false});
  await page.locator('#assistant-results .assistant-result').first().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'assistant-selection-cards-desktop.png'),fullPage:false});
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'assistant selection fits 390px at 150% text');
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'assistant-selection-toolbar-phone-390-150.png'),fullPage:false});
  await page.locator('#assistant-results .assistant-result').first().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'assistant-selection-cards-phone-390-150.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  pass('Paging preserves deliberate selection order, deduplicates identities, and enforces the 24-item cap');

  // Remove an off-page item from the toolbar, then choose a 24th item again.
  const remote=secondPage[0];if(!await page.locator('#assistant-story-selected').evaluate(node=>node.open))await page.locator('#assistant-story-selected > summary').click();
  const removeRemote=page.locator(`#assistant-story-selected-list [data-asset-id="${remote}"]`);await removeRemote.focus();await page.keyboard.press('Space');
  assert.equal((await selectedIds()).includes(remote),false);assert.match(await count(),/23\s*\/\s*24/);
  await page.locator('#assistant-scene-page-next').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId!==expected,firstPage[0]);
  await page.locator(`.assistant-story-pick[value="${overflow}"]`).check();
  assert.match(await count(),/24\s*\/\s*24/);

  // Hold the exact receipt read, then change scope by logging out before the
  // late result can open the editor.
  const lateArrival=new Promise(resolve=>arriveFreshCheck=resolve);holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
  const beforeLate=requests.length;
  await page.locator('#assistant-shape-story').click();await lateArrival;
  assert.equal(await page.locator('#assistant-shape-story').isDisabled(),true,'the action stays disabled while its fresh receipt is pending');
  assert.match(await page.locator('#assistant-story-selection-status').innerText(),/核对|checking/i);
  await page.locator('#assistant-workspace-lock').click();await page.locator('#auth').waitFor({state:'visible'});
  releaseFreshCheck();holdFreshCheck=null;await page.waitForTimeout(100);
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false,'late receipt after logout cannot open the editor');
  assert.equal(requests.slice(beforeLate).some(item=>item.method==='POST'&&storyPreviewPath(item.path)),false);
  assert.equal(requests.slice(beforeLate).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('Logout invalidates a pending handoff; its late fresh receipt cannot prepare or save a story');

  // Reauthenticate, start a new private search and prepare its selected IDs.
  await page.locator('#phone').fill('+12025550102');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();
  await page.locator('[href="#assistant-panel"]').first().click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});await page.locator('#assistant-private-new').click();
  await page.waitForFunction(()=>document.querySelector('#assistant-private-select')?.value&&!document.querySelector('#assistant-private-new').disabled);
  await search('找示例儿童');assert.match(await count(),/0\s*\/\s*24/);
  const broadTurn=turnPosts().at(-1).response.result;assert.equal(broadTurn.total,46);assert.equal(await picks().count(),20);
  const pageOne=await pickIds();await page.locator(`.assistant-story-pick[value="${pageOne[0]}"]`).check();
  for(let pageNumber=0;pageNumber<2;pageNumber++){
    const first=(await pickIds())[0];await page.locator('#assistant-result-page-next').click();
    await page.waitForFunction(expected=>{const card=document.querySelector('.assistant-result');return card&&card.dataset.assetId!==expected;},first);
  }
  const finalPage=await pickIds();assert(finalPage.includes('102')&&finalPage.includes('101'),'last ordinary result page contains the synthetic video and photo');
  const finalPageResult=requests.filter(item=>item.method==='POST'&&/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages(?:\?|$)/.test(item.path)).at(-1).response;
  assert.equal(finalPageResult.items.find(item=>item.id==='102').kind,'video');assert.equal(finalPageResult.items.find(item=>item.id==='101').kind,'image');
  await page.locator('.assistant-story-pick[value="102"]').check();await page.locator('.assistant-story-pick[value="101"]').check();
  let expectedOrder=[pageOne[0],'102','101'];assert.deepEqual(await selectedIds(),expectedOrder);
  await page.locator('#assistant-picks-jump').click();
  assert.equal(await page.locator('#assistant-picks-breakdown').innerText(),'2 张照片 · 1 段视频');
  const pickDates=page.locator('#assistant-picks-dates');
  assert.equal(await pickDates.innerText(),'拍摄日期 2026-01-01 至 2026-01-02');
  const pickDateReads=requests.length;
  await page.locator('#assistant-text').fill('我选的这些是哪天拍的？');
  assert.equal(await page.locator('#assistant-send').innerText(),'查看已选');
  await page.locator('#assistant-send').click();
  assert.deepEqual(await selectedIds(),expectedOrder);
  assert.equal(requests.length,pickDateReads);
  const askedPick=async(words,answer,asset)=>{
    const before=requests.length;
    await page.locator('#assistant-text').fill(words);
    assert.equal(await page.locator('#assistant-send').innerText(),'查看已选');
    await page.locator('#assistant-text').press('Control+Enter');
    assert.equal(await pickDates.innerText(),answer);
    const marked=page.locator('#assistant-story-selected-list li[aria-current="true"] [data-asset-id]');
    assert.deepEqual(await marked.evaluateAll(nodes=>nodes.map(node=>node.dataset.assetId)),asset?[asset]:[]);
    assert.deepEqual(await selectedIds(),expectedOrder);
    assert.equal(requests.length,before);
  };
  await askedPick('When was my second pick taken?', '已选第 2 项 · 视频 · 2026-01-02','102');
  assert.match(await page.locator('#assistant-story-selected-list li[aria-current] .assistant-story-selected-label').innerText(),/1:16/);
  await askedPick('How long is my second pick?', '已选第 2 项 · 视频 · 1:16','102');
  await askedPick('我选的视频一共多长？', '已选视频总时长 1:16',null);
  await askedPick('Which of my selected clips is shortest?', '唯一的视频 · 已选第 2 项 · 1:16','102');
  await askedPick('我选的第二张照片是哪天拍的？', '已选第 2 项是视频，请按勾选顺序指定编号。','102');
  await askedPick('我选的第七项是哪天拍的？','目前只选了 3 项。',null);
  await askedPick('我选的最后一项是什么时候拍的？','已选第 3 项 · 照片 · 2026-01-01','101');
  await page.locator('#assistant-picks-return').click();
  assert.deepEqual(await selectedIds(),expectedOrder);
  await page.locator('#assistant-result-page-return').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,pageOne[0]);
  assert.equal(await page.locator(`.assistant-story-pick[value="${pageOne[0]}"]`).isChecked(),true);
  assert.deepEqual(await selectedIds(),expectedOrder,'ordinary page return preserves mixed media and deliberate order');
  if(!await page.locator('#assistant-story-selected').evaluate(node=>node.open))await page.locator('#assistant-story-selected > summary').click();
  const moveButton=(id,action)=>page.locator(`#assistant-story-selected-list [data-selection-id="${id}"][data-selection-action="${action}"]`);
  const beforeMove=requests.length;
  await moveButton('101','earlier').focus();await page.keyboard.press('Space');
  assert.deepEqual(await selectedIds(),[pageOne[0],'101','102']);
  assert.equal(await moveButton('101','earlier').evaluate(node=>node===document.activeElement),true,'keyboard focus follows the moved frame');
  await page.keyboard.press('Enter');expectedOrder=['101',pageOne[0],'102'];
  assert.deepEqual(await selectedIds(),expectedOrder,'an off-page photo can be moved to the start using the keyboard');
  assert.equal(await pickDates.innerText(),'拍摄日期 2026-01-01 至 2026-01-02');
  assert.equal(await moveButton('101','earlier').isDisabled(),true);assert.equal(await moveButton('102','later').isDisabled(),true);
  assert.equal(await moveButton('101','later').evaluate(node=>node===document.activeElement),true,'focus moves to an enabled control at the boundary');
  assert.match(await moveButton('101','later').getAttribute('aria-label'),/101/);
  await page.keyboard.press('Space');expectedOrder=[pageOne[0],'101','102'];
  assert.deepEqual(await selectedIds(),expectedOrder,'moving later also preserves every selected frame');
  assert.equal(requests.length,beforeMove,'reordering creates no API requests');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  await askedPick('When was my second pick taken?', '已选第 2 项 · 照片 · 2026-01-01','101');
  await page.screenshot({path:path.join(artifacts,'selected-date-detail.png')});
  await askedPick('我选的第二段视频有多长？','已选第 2 项是照片，请按勾选顺序指定编号。','101');
  await askedPick('我选的最后一项有多长？','已选第 3 项 · 视频 · 1:16','102');
  await askedPick('How long are my selected videos?', '已选视频总时长 1:16',null);
  await askedPick('我选的视频里哪段最长？','唯一的视频 · 已选第 3 项 · 1:16','102');
  await page.screenshot({path:path.join(artifacts,'selected-video-time.png')});
  const visiblePick=await page.locator('#assistant-story-selected-list li[aria-current]').evaluate(item=>{
    const bounds=item.getBoundingClientRect(),list=item.parentElement.getBoundingClientRect();
    const panel=document.getElementById('assistant-workspace-content').getBoundingClientRect();
    const label=item.querySelector('.assistant-story-selected-label'),box=label.getBoundingClientRect();
    return {top:bounds.top,bottom:bounds.bottom,clipTop:Math.max(list.top,panel.top),
      clipBottom:Math.min(list.bottom,panel.bottom),reachable:label.contains(
        document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))};
  });
  assert(visiblePick.reachable&&visiblePick.top>=visiblePick.clipTop-1&&visiblePick.bottom<=visiblePick.clipBottom+1,
    'The pick and its actions must be visible above the composer at 150% text: '+JSON.stringify(visiblePick));
  assert(visiblePick.top-visiblePick.clipTop<=2,'avoid leaving the previous pick’s controls above the named video');
  pass('Selected video times use the current order, skip photos and never load a player or send a search');
  await askedPick('What dates do my picks cover?', '拍摄日期 2026-01-01 至 2026-01-02',null);
  pass('The local pick date follows deliberate reordering and never substitutes a search result for a missing pick');
  for(const [width,scale] of [[1280,100],[390,150],[320,200]]){
    await page.setViewportSize({width,height:900});await page.evaluate(value=>document.documentElement.style.fontSize=`${value}%`,scale);
    await page.locator('#assistant-story-selected').scrollIntoViewIfNeeded();
    assert.deepEqual(await pickDates.locator('time').evaluateAll(nodes=>nodes.map(time=>
      [time.dateTime,time.getClientRects().length])),[['2026-01-01',1],['2026-01-02',1]]);
    await page.screenshot({path:path.join(artifacts,`assistant-order-${width}-${scale}.png`),fullPage:false});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`ordering fits ${width}px at ${scale}% text`);
    const targets=await page.locator('#assistant-story-selected-list button').evaluateAll(buttons=>buttons.map(button=>{const box=button.getBoundingClientRect();return {action:button.dataset.selectionAction,width:box.width,height:box.height,left:box.left,right:box.right,viewport:innerWidth};}));
    assert.equal(targets.every(box=>box.width>=44&&box.height>=44&&box.left>=0&&box.right<=box.viewport),true,`ordering targets at ${width}px/${scale}%: ${JSON.stringify(targets)}`);
  }
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  pass('Keyboard reordering keeps off-page media, accessible focus and touch targets without another API request');
  const pickPrompt=page.locator('#assistant-text'),previewStart=requests.length,previewTurns=turnPosts().length;
  for(const [words,hint] of [['打开我选的第二段视频',/这一项是照片/],['Open my fourth pick',/没有这一项/]]){
    await pickPrompt.fill(words);
    assert.equal(await page.locator('#assistant-send').isDisabled(),true);
    assert.match(await page.locator('#assistant-send-shortcut').innerText(),hint);
    await pickPrompt.press('Control+Enter');
    assert.equal(await pickPrompt.inputValue(),words);
  }
  assert.equal(requests.length,previewStart,'a missing or wrong-kind pick never opens an ordinary result or starts a turn');
  failNextFreshCheck=503;
  await pickPrompt.fill('请打开我选的第一项');
  await pickPrompt.press('Control+Enter');
  await page.locator('#assistant-story-selection-status').filter({hasText:'暂时无法预览'}).waitFor();
  assert.equal(failNextFreshCheck,null);
  assert.equal(await pickPrompt.inputValue(),'请打开我选的第一项');
  assert.deepEqual(await selectedIds(),expectedOrder);
  assert.equal(turnPosts().length,previewTurns);
  assert(!requests.slice(previewStart).some(req=>req.path.startsWith('/assets/detail/')));
  const retryCheck=page.waitForResponse(response=>freshReadPath(response.url()));
  await pickPrompt.press('Control+Enter');
  assert.equal((await retryCheck).status(),200);
  await page.locator('#viewer[open]').waitFor();
  await page.locator('#close-viewer').click();
  await page.locator('#assistant-workspace-dialog[open]').waitFor();
  assert.deepEqual(await selectedIds(),expectedOrder);
  assert.equal(await pickPrompt.inputValue(),'');
  assert.doesNotMatch(await page.locator('#assistant-story-selection-status').innerText(),/暂时无法预览/);
  pass('A temporary preview failure preserves the picks and command until a fresh manual retry succeeds');
  const inspectPick=async(id,draft,open)=>{
    const before=requests.length;
    const detail=page.waitForResponse(response=>new URL(response.url()).pathname==='/assets/detail/'+id);
    await open();
    await detail;
    await page.locator('#viewer[open]').waitFor();
    assert.equal(await page.locator('#viewer-ask-date').isVisible(),false);
    assert.equal(await page.locator('#viewer video').evaluateAll(nodes=>nodes.some(n=>n.autoplay||!n.paused)),false);
    assert.deepEqual(requests.slice(before).filter(req=>req.path.endsWith('/result-pages')).map(req=>req.response.page),[3]);
    assert.equal(requests.slice(before).some(req=>freshReadPath(req.path)||memoryStoryPath(req.path)||storyPreviewPath(req.path)),false);
    await page.locator('#close-viewer').click();
    await page.locator('#assistant-workspace-dialog[open]').waitFor();
    assert.deepEqual(await pickIds(),pageOne);
    assert.deepEqual(await selectedIds(),expectedOrder);
    assert.equal(await pickPrompt.inputValue(),draft);
    assert.equal(await moveButton(id,'preview').evaluate(node=>node===document.activeElement),true,'return focus to the ordered pick');
    assert.equal(turnPosts().length,previewTurns);
  };
  await pickPrompt.fill('Open my second pick');
  assert.equal(await page.locator('#assistant-send').innerText(),'预览已选画面');
  await inspectPick('101','',()=>page.locator('#assistant-send').click());
  await pickPrompt.fill('A question for later');
  await inspectPick('102','A question for later',()=>moveButton('102','preview').press('Enter'));
  await pickPrompt.fill('');
  pass('Typed and keyboard previews recheck only the selected source page and return to the same order, draft and search');
  const ordinaryPageGets=requests.filter(item=>item.method==='GET'&&/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages(?:\?|$)/.test(item.path)).length;
  const ordinaryPagePosts=requests.filter(item=>item.method==='POST'&&/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages(?:\?|$)/.test(item.path)).length;
  assert(ordinaryPageGets+ordinaryPagePosts>=2,'later ordinary result pages were fetched without another search turn');
  const beforeSuccess=requests.length;await page.locator('#assistant-shape-story').click();
  await page.locator('#story-workspace').waitFor({state:'visible'});
  const check=requests.slice(beforeSuccess).find(item=>item.method==='GET'&&freshReadPath(item.path));assert(check,'story handoff reads the exact fresh current result');
  const editorIds=await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(node=>node.value));
  assert.equal(await page.locator('#story-selection input:checked').count(),editorIds.length);
  assert.deepEqual(editorIds,expectedOrder);
  assert.equal(await page.locator('#story-reader').isVisible(),false);
  assert.equal(requests.slice(beforeSuccess).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false,'opening the editor never saves');
  assert.equal(requests.slice(beforeSuccess).some(item=>item.method==='POST'&&storyPreviewPath(item.path)),false,'opening the editor does not generate a story preview');
  await page.waitForFunction(expected=>{const images=[...document.querySelectorAll('#story-selection img')];return images.length===expected&&images.every(image=>image.complete&&image.naturalWidth>0);},expectedOrder.length);
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.locator('#story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'story-editor-selection-desktop.png'),fullPage:false});
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'phone layout has no horizontal overflow at 150% text');
  await page.locator('#story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'story-editor-selection-phone-390-150.png'),fullPage:false});
  assert.equal(requests.slice(beforeSuccess).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('Fresh current-result check opens the editor with only the ordered selected IDs, all checked, without saving or previewing');

  // Keep one image in the story selection so the video and photo from the
  // final result page remain eligible as new frames in the append journey.
  for(const id of editorIds.slice(1))await page.locator(`#story-selection input[value="${id}"]`).uncheck();
  const initialStoryTitle='周末沿着河边散步';
  const storyTheme=page.locator('#story-workspace-theme');
  await page.locator('#story-workspace-title').fill(initialStoryTitle);await storyTheme.selectOption('trip');
  let initialStoryIds=[editorIds[0]];
  const preArrangeTurns=turnPosts().length;
  await page.locator('#story-find-more-frames').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),true,'Find more frames keeps the unarranged story open underneath Assistant');
  assert.match(await page.locator('#assistant-shape-story').innerText(),/添加所选画面|Add selected frames/i);
  assert.equal(await keepSearching.isHidden(),true,'whole-story additions still use the standard add action');
  assert.match(await page.locator('#assistant-workspace-close').innerText(),/返回故事|Return to story/i);
  assert.equal(turnPosts().length,preArrangeTurns,'opening Assistant does not submit a search turn');
  assert.match(await page.locator('#assistant-story-selection-count').innerText(),/0\s*\/\s*24\b/,'the nested counter shows the 24-frame Jude batch limit');
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'nested Assistant fits a 390px viewport at 150% text');
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'story-append-assistant-phone-390-150.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  await search('找示例儿童');
  const preArrangeTurn=turnPosts().at(-1).response.result,preArrangeItems=preArrangeTurn.items;
  const preArrangePhoto=preArrangeItems.find(item=>item.kind==='image'&&!initialStoryIds.includes(item.id));assert(preArrangePhoto);
  const preArrangePick=page.locator(`.assistant-story-pick[value="${preArrangePhoto.id}"]`);await preArrangePick.check();
  const beforePreArrangeAppend=requests.length;
  await page.locator('#assistant-shape-story').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  const twoFrameStoryIds=[...initialStoryIds,preArrangePhoto.id];
  await page.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll('#story-selection input:checked')].map(node=>node.value))===JSON.stringify(expected),twoFrameStoryIds);
  initialStoryIds=twoFrameStoryIds;
  assert.equal(await page.locator('#story-workspace-title').inputValue(),initialStoryTitle,'pre-Arrange append keeps the authored title');
  assert.equal(await storyTheme.inputValue(),'trip','pre-Arrange append keeps the selected theme');
  assert.equal(requests.slice(beforePreArrangeAppend).filter(item=>item.method==='GET'&&freshReadPath(item.path)).length,1,'pre-Arrange append revalidates current results');
  assert.equal(requests.slice(beforePreArrangeAppend).some(item=>item.method==='POST'&&storyPreviewPath(item.path)),false,'pre-Arrange append does not create a story preview');
  assert.equal(requests.slice(beforePreArrangeAppend).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false,'pre-Arrange append does not save');
  pass('Pre-Arrange Find more frames appends a second photo while preserving title and theme without preview or save');

  await page.locator('#story-build').click();await page.locator('.story-chapter-card').first().waitFor();
  const firstChapter=page.locator('.story-chapter-card').first(),chapterTitleInput=firstChapter.locator('label input').first(),chapterNarrationInput=firstChapter.locator('textarea[maxlength="6000"]');
  const initialChapterTitle='沿河出发',initialNarration='先在桥边停一停，等大家都跟上，再继续往前走。';
  await chapterTitleInput.fill(initialChapterTitle);await chapterNarrationInput.fill(initialNarration);
  const storyValues=async()=>({title:await page.locator('#story-workspace-title').inputValue(),theme:await storyTheme.inputValue(),chapterTitle:await page.locator('.story-chapter-card').first().locator('label input').first().inputValue(),narration:await page.locator('.story-chapter-card').first().locator('textarea[maxlength="6000"]').inputValue(),ids:await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(node=>node.value))});
  const beforeNestedValues=await storyValues();assert.deepEqual(beforeNestedValues,{title:initialStoryTitle,theme:'trip',chapterTitle:initialChapterTitle,narration:initialNarration,ids:twoFrameStoryIds});
  const beforeNestedTurns=turnPosts().length,beforeNestedSaves=requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length;
  await page.locator('#story-find-more-frames').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),true,'Find more frames keeps the arranged draft open underneath Assistant');
  assert.equal(turnPosts().length,beforeNestedTurns,'opening nested Assistant does not submit a search turn');
  assert.equal(requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,beforeNestedSaves,'opening nested Assistant does not save the draft');
  assert.match(await page.locator('#assistant-story-selection-count').innerText(),/0\s*\/\s*24\b/,'the nested counter shows the 24-frame Jude batch limit');
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'story-append-assistant-desktop.png'),fullPage:false});
  pass('Opening nested Assistant leaves the arranged authored draft visible without another search or save');

  // A delayed current-result recheck is cancelled by Return to story. Its
  // eventual response must not append the tentative pick or disturb prose.
  await search('找示例儿童');
  const appendTurn=turnPosts().at(-1).response.result;assert.equal(appendTurn.total,46);
  const nestedPageOne=await pickIds();assert.equal(nestedPageOne.length,20);
  const duplicateId=initialStoryIds[0],duplicatePick=page.locator(`.assistant-story-pick[value="${duplicateId}"]`);
  assert.equal(await duplicatePick.isDisabled(),true,'a frame already in the story cannot be selected twice');
  const duplicateCopy=await duplicatePick.evaluate(node=>node.closest('.assistant-result')?.innerText||'');
  assert.match(duplicateCopy,/已在.*故事|已加入|already in (the )?story/i,'duplicate choice has localized Already in story guidance');
  const beforeFilter=turnPosts().length;
  await hideExisting.check();
  assert.equal(await duplicatePick.isHidden(),true,'the filter removes duplicate cards from this result page');
  assert.equal(turnPosts().length,beforeFilter,'the filter uses the displayed result and does not trigger another search');
  const appendPhoto=nestedPageOne.find(id=>!initialStoryIds.includes(id));assert(appendPhoto,'page one has an additional synthetic photo');
  const appendPhotoItem=appendTurn.items.find(item=>item.id===appendPhoto);assert.equal(appendPhotoItem.kind,'image');
  for(const id of nestedPageOne.filter(id=>!initialStoryIds.includes(id)))await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  const firstPageId=nestedPageOne[0];
  await page.locator('#assistant-text').fill('Next page');
  assert.equal(await page.locator('#assistant-send').innerText(),'下一页');
  await page.locator('#assistant-send').click();
  await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId!==expected,firstPageId);
  assert.equal(turnPosts().length,beforeFilter,'typing next page while adding to a story keeps all the picks');
  assert.deepEqual(await selectedIds(),nestedPageOne.filter(id=>!initialStoryIds.includes(id)));
  const nestedPageTwo=await pickIds();for(const id of nestedPageTwo.slice(0,6))await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  assert.match(await page.locator('#assistant-story-selection-count').innerText(),/24\s*\/\s*24\b/,'the nested picker reaches the exact batch limit');
  assert.match(await page.locator('#assistant-story-selection-status').innerText(),/已选完|available new frames/i);
  const cappedCandidate=nestedPageTwo[6];assert(cappedCandidate);assert.equal(await page.locator(`.assistant-story-pick[value="${cappedCandidate}"]`).isDisabled(),true,'the next unchecked frame is disabled at the nested limit');
  await page.locator('#assistant-story-selection-clear').click();assert.match(await page.locator('#assistant-story-selection-count').innerText(),/0\s*\/\s*24\b/);
  await page.locator('#assistant-result-page-return').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,nestedPageOne[0]);
  assert.equal(await hideExisting.isChecked(),true,'the filter survives paging while adding to this story');
  assert.equal(await duplicatePick.isHidden(),true,'the returned first page still hides existing frames');
  const tentative=page.locator(`.assistant-story-pick[value="${appendPhoto}"]`);await tentative.focus();await page.keyboard.press('Space');assert.equal(await tentative.isChecked(),true,'keyboard Space selects the additional photo');
  const lateReturn=new Promise(resolve=>arriveFreshCheck=resolve),freshReturned=new Promise(resolve=>settleHeldFreshCheck=resolve);
  holdFreshCheck=new Promise(resolve=>releaseFreshCheck=resolve);
  await page.locator('#assistant-shape-story').click();await lateReturn;
  assert.equal(await page.locator('#assistant-shape-story').isDisabled(),true,'nested append disables while the fresh receipt is pending');
  await page.locator('#assistant-workspace-close').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  releaseFreshCheck();holdFreshCheck=null;await freshReturned;
  await page.waitForTimeout(100);
  assert.deepEqual(await storyValues(),beforeNestedValues,'Return to story discards the stale append and preserves all authored draft fields');
  assert.equal(requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,beforeNestedSaves);
  pass('Return to story cancels a delayed append and preserves frame order, title, theme and chapter prose');

  // Reopen and deliberately append one new photo followed by a video and a
  // photo from the final page. Existing story frames remain unavailable.
  const beforeReopenTurns=turnPosts().length;
  await page.locator('#story-find-more-frames').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(await hideExisting.isChecked(),false,'starting another add resets the optional filter');
  assert.equal(beforeReopenTurns,turnPosts().length,'reopening nested Assistant does not submit a search turn');
  assert.match(await page.locator('#assistant-story-selection-count').innerText(),/0\s*\/\s*24\b/,'reopening starts with no newly selected frames');
  await search('找示例儿童');
  const pageOneAppend=await pickIds(),pageOneItems=turnPosts().at(-1).response.result.items;
  const appendPhotoPick=page.locator(`.assistant-story-pick[value="${appendPhoto}"]`);await appendPhotoPick.focus();await page.keyboard.press('Space');
  assert.equal(await appendPhotoPick.isChecked(),true);assert.equal(pageOneItems.find(item=>item.id===appendPhoto).kind,'image');
  for(let pageNumber=0;pageNumber<2;pageNumber++){
    const first=(await pickIds())[0];await page.locator('#assistant-result-page-next').click();
    await page.waitForFunction(expected=>{const card=document.querySelector('.assistant-result');return card&&card.dataset.assetId!==expected;},first);
  }
  const appendFinalPage=await pickIds();assert(appendFinalPage.includes('102')&&appendFinalPage.includes('101'));
  const appendFinalResult=requests.filter(item=>item.method==='POST'&&/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages(?:\?|$)/.test(item.path)).at(-1).response;
  assert.equal(appendFinalResult.items.find(item=>item.id==='102').kind,'video');assert.equal(appendFinalResult.items.find(item=>item.id==='101').kind,'image');
  await page.locator('.assistant-result[data-asset-id="102"]').getByRole('button',{name:'打开视频',exact:true}).click();
  await page.locator('#viewer').waitFor({state:'visible'});
  const viewerPick=page.locator('#viewer-story-pick');assert.equal(await viewerPick.isVisible(),true,'nested Assistant result viewer exposes the selection action');
  assert.match(await viewerPick.innerText(),/选入故事|Select for story/i);
  await viewerPick.click();assert.deepEqual(await selectedIds(),[appendPhoto,'102'],'viewed video is added to the pending selection without closing the viewer');
  assert.match(await viewerPick.innerText(),/从选择中移除|Remove .* from selection/i);
  await viewerPick.click();assert.deepEqual(await selectedIds(),[appendPhoto],'the viewer action removes its selected result without closing the viewer');
  assert.match(await viewerPick.innerText(),/选入故事|Select for story/i);await viewerPick.click();
  assert.deepEqual(await selectedIds(),[appendPhoto,'102']);
  await page.screenshot({path:path.join(artifacts,'nested-video-viewer-selection.png'),fullPage:false});
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await viewerPick.evaluate(button=>{
    const choice=button.getBoundingClientRect(),viewer=document.querySelector('#viewer').getBoundingClientRect();
    return choice.height>=48&&choice.left>=viewer.left&&choice.right<=viewer.right&&choice.top>=viewer.top&&choice.bottom<innerHeight;
  }),true,'the story selection action fits the phone viewer at enlarged text');
  await page.screenshot({path:path.join(artifacts,'nested-video-viewer-phone-390-150.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.locator(`#viewer-filmstrip button[data-viewer-index="${appendFinalPage.indexOf('101')}"]`).click();
  await page.waitForFunction(()=>document.querySelector('#viewer-title')?.textContent.includes('101'));
  await viewerPick.click();
  assert.deepEqual(await selectedIds(),[appendPhoto,'102','101'],'filmstrip navigation keeps the picker and selects the viewed photo');
  await page.keyboard.press('Escape');await page.locator('#viewer').waitFor({state:'hidden'});
  await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.deepEqual(await selectedIds(),[appendPhoto,'102','101'],'viewer choices remain pending when Escape returns to Assistant');
  const appendedIds=[appendPhoto,'102','101'];assert.deepEqual(await selectedIds(),appendedIds,'new photo/video choices retain deliberate click order');
  assert.match(await page.locator('#assistant-story-selection-count').innerText(),/3\s*\/\s*24\b/);
  await page.locator('#assistant-result-page-return').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,pageOneAppend[0]);
  // After Arrange, Add selected frames fetches fresh metadata via the story
  // preview endpoint. Hold that request and return to the draft while pending;
  // the late response must not overwrite or append into the authored draft.
  const heldPreviewArrival=new Promise(resolve=>arriveStoryPreview=resolve),heldPreviewSettled=new Promise(resolve=>settleHeldStoryPreview=resolve);
  holdStoryPreview=new Promise(resolve=>releaseStoryPreview=resolve);
  const beforeHeldPreview=requests.length,beforeHeldTurns=turnPosts().length;
  await page.locator('#assistant-shape-story').click();await heldPreviewArrival;
  const heldPreviewCall=requests.slice(beforeHeldPreview).find(item=>item.method==='POST'&&storyPreviewPath(item.path));
  assert(heldPreviewCall,'append with an arranged draft requests fresh story metadata');
  const heldPreviewBody=JSON.parse(heldPreviewCall.body);assert.deepEqual(heldPreviewBody.asset_ids.split(','),[...initialStoryIds,...appendedIds]);assert.equal(heldPreviewBody.title,'');
  await page.locator('#assistant-workspace-close').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  releaseStoryPreview();holdStoryPreview=null;await heldPreviewSettled;
  await page.waitForTimeout(100);
  assert.deepEqual(await storyValues(),beforeNestedValues,'Return to story discards the late preview and retains all authored draft fields');
  assert.equal(requests.slice(beforeHeldPreview).filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,0);
  assert.equal(turnPosts().length,beforeHeldTurns,'the held append and return do not start a new search turn');
  pass('Returning during a held append preview preserves the existing authored draft');

  const beforeAppendReopenTurns=turnPosts().length;
  await page.locator('#story-find-more-frames').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(turnPosts().length,beforeAppendReopenTurns,'reopening after a cancelled preview does not submit a search turn');
  await search('找示例儿童');
  const retryPageOne=await pickIds();assert(retryPageOne.includes(appendPhoto));
  await page.locator(`.assistant-story-pick[value="${appendPhoto}"]`).check();
  for(let pageNumber=0;pageNumber<2;pageNumber++){
    const first=(await pickIds())[0];await page.locator('#assistant-result-page-next').click();
    await page.waitForFunction(expected=>{const card=document.querySelector('.assistant-result');return card&&card.dataset.assetId!==expected;},first);
  }
  await page.locator('.assistant-story-pick[value="102"]').check();await page.locator('.assistant-story-pick[value="101"]').check();
  assert.deepEqual(await selectedIds(),appendedIds,'reselected append order remains photo, video, photo');
  await page.locator('#assistant-result-page-return').click();await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,retryPageOne[0]);
  const beforeAppend=requests.length,beforeAppendTurns=turnPosts().length,beforeAppendOutlines=requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length;
  await page.locator('#assistant-shape-story').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),true,'Add selected frames returns to the existing story editor');
  const appendedStoryIds=[...initialStoryIds,...appendedIds];
  await page.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll('#story-selection input:checked')].map(node=>node.value))===JSON.stringify(expected),appendedStoryIds);
  assert.deepEqual(await storyValues(),{title:initialStoryTitle,theme:'trip',chapterTitle:initialChapterTitle,narration:initialNarration,ids:appendedStoryIds});
  assert.equal(turnPosts().length,beforeAppendTurns,'fresh revalidation and append do not submit another search turn');
  assert.equal(requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length,beforeAppendOutlines+1,'append fetches one fresh metadata preview without rebuilding chapter text');
  const appendPreview=requests.slice(beforeAppend).find(item=>item.method==='POST'&&storyPreviewPath(item.path));
  assert(appendPreview,'append performs a fresh metadata preview');
  const appendPreviewBody=JSON.parse(appendPreview.body);assert.deepEqual(appendPreviewBody.asset_ids.split(','),appendedStoryIds);assert.equal(appendPreviewBody.title,'');
  assert.equal(requests.slice(beforeAppend).filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,0,'append never saves automatically');
  const appendedFreshReads=requests.slice(beforeAppend).filter(item=>item.method==='GET'&&freshReadPath(item.path));assert.equal(appendedFreshReads.length,1,'append revalidates the latest current result exactly once');

  // Explicitly save only after inspecting the preserved draft. This synthetic
  // save proves both the selection revision and chapter flattening order.
  const beforeExplicitSave=requests.length;await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/Saved in this library|已保存/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  const saveCall=requests.slice(beforeExplicitSave).find(item=>item.method==='POST'&&memoryStoryPath(item.path));assert(saveCall,'the explicit save action submits one synthetic story');
  const savedBody=JSON.parse(saveCall.body),savedChapters=JSON.parse(savedBody.chapters);
  assert.equal(savedBody.asset_ids,appendedStoryIds.join(','));assert.deepEqual(savedChapters.flatMap(chapter=>chapter.asset_ids),appendedStoryIds);
  assert.deepEqual(savedChapters.map(chapter=>chapter.asset_ids.length),[4,1],'combined selection fills the first chapter and creates the next chapter in order');
  assert.equal(savedChapters[0].title,initialChapterTitle);assert.equal(savedChapters[0].narration,initialNarration);
  assert.equal(savedBody.title,initialStoryTitle);assert.equal(savedBody.theme,'trip');assert.match(savedBody.selection_revision,/^[0-9a-f]{64}$/);
  assert.equal(saveCall.response.selection_revision,savedBody.selection_revision);assert.deepEqual(saveCall.response.items.map(item=>item.id),appendedStoryIds);
  assert.equal(requests.slice(beforeExplicitSave).filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,1);
  pass('Nested Assistant appends ordered photo/video frames, preserves authored draft text, and explicit synthetic save stores the exact selection revision and order');

  const lastPhoto=retryPageOne.find(id=>!appendedStoryIds.includes(id));assert(lastPhoto);
  const updatePath=`/memory-stories/${saveCall.response.id}`;
  const isStoryUpdate=item=>item.method==='PUT'&&item.path.split('?')[0]===updatePath;
  await page.locator('#story-find-more-frames').click();
  await search('找示例儿童的视频');
  assert.deepEqual(await pickIds(),['102'],'the video-only search returns a frame that is already in the story');
  await hideExisting.check();
  assert.equal(await resultCards.first().isHidden(),true);
  assert.match(await page.locator('#assistant-story-page-empty').textContent(),/这一页.*已在故事中|All frames.*already in your story/i);
  await hideExisting.uncheck();
  assert.equal(await resultCards.first().isVisible(),true);
  assert.equal(await picks().first().isDisabled(),true);
  assert.equal(await page.locator('#assistant-story-page-empty').textContent(),'');
  await search('找示例儿童');
  await page.locator(`.assistant-story-pick[value="${lastPhoto}"]`).check();
  await page.locator('#assistant-shape-story').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  const updatedStoryIds=[...appendedStoryIds,lastPhoto];
  assert.deepEqual(await storyValues(),{title:initialStoryTitle,theme:'trip',chapterTitle:initialChapterTitle,narration:initialNarration,ids:updatedStoryIds});
  assert.equal(requests.some(isStoryUpdate),false,'appending to a saved story still requires explicit Save');
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/Saved in this library|已保存/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  const update=requests.find(isStoryUpdate);assert.equal(update?.status,200);
  assert.equal(update.response.id,saveCall.response.id);
  assert.equal(update.response.revision,(BigInt(saveCall.response.revision)+1n).toString());
  assert.deepEqual(update.response.items.map(item=>item.id),updatedStoryIds);
  pass('Appending to an editable saved story preserves the same story ID and saves a new revision only on request');
  const remove=page.locator(`.story-chapter-remove-frame[data-asset-id="${lastPhoto}"]`),undoRemoval=page.locator('#story-undo-frames');
  const beforeRemoval=await storyValues();
  const beforeRemovalWrites=requests.filter(isStoryUpdate).length;
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  await remove.scrollIntoViewIfNeeded();
  assert.equal(await remove.evaluate(button=>button.getBoundingClientRect().height>=44),true);
  assert.equal(await page.locator('#story-workspace').evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1),true,'saved story editor fits the phone horizontally');
  await page.screenshot({path:path.join(artifacts,'chapter-remove-phone-390-150.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  failNextFrameEdit=true;await remove.click();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.story-chapter-frame-status')).some(node=>/暂时无法移除|Could not remove/.test(node.textContent)));
  assert.deepEqual(await storyValues(),beforeRemoval,'failed removal keeps all fields and frames');
  await remove.click();
  await page.waitForFunction(()=>/已从草稿中移除|Frame removed/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  assert.deepEqual(await storyValues(),{...beforeRemoval,ids:appendedStoryIds});
  assert.match(await undoRemoval.textContent(),/撤销刚移除|Undo last removal/);
  assert.equal(requests.filter(isStoryUpdate).length,beforeRemovalWrites,'draft removal waits for explicit Save');
  const beforeUndoRemoval=requests.filter(r=>storyPreviewPath(r.path)).length;
  await undoRemoval.click();
  assert.deepEqual(await storyValues(),beforeRemoval,'undo restores the exact verified order and writing');
  assert.equal(requests.filter(r=>storyPreviewPath(r.path)).length,beforeUndoRemoval);
  await remove.click();await undoRemoval.waitFor({state:'visible'});
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/Saved in this library|已保存/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  const savedRemoval=requests.filter(isStoryUpdate).at(-1);
  assert.equal(savedRemoval.status,200);
  assert.equal(savedRemoval.response.id,saveCall.response.id);
  assert.equal(savedRemoval.response.revision,(BigInt(update.response.revision)+1n).toString());
  assert.deepEqual(savedRemoval.response.items.map(item=>item.id),appendedStoryIds);
  pass('Removing a chapter frame preserves writing and order through a failed attempt, undo and explicit revision save');

  // A chapter-scoped add inserts before later chapters and retains their prose.
  await page.locator('#story-workspace-close').click();
  await page.locator('[href="#assistant-panel"]').first().click();
  await search('找示例儿童');
  const [chapterOpening,chapterFollowing,chapterAddition]=await pickIds();
  for(const id of [chapterOpening,chapterFollowing])await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  await page.locator('#assistant-shape-story').click();await page.locator('#story-workspace').waitFor({state:'visible'});
  const chapterStoryTitle='桥边散步的两个片段';
  await page.locator('#story-workspace-title').fill(chapterStoryTitle);await storyTheme.selectOption('trip');
  await page.locator('#story-build').click();await page.locator('.story-source-opt-in').first().click();
  await page.locator('.story-chapter-split').first().click();
  const chapters=page.locator('.story-chapter-card');
  const chapterLayout=()=>chapters.evaluateAll(cards=>cards.map(card=>[...card.querySelectorAll('.story-chapter-strip img')].map(img=>img.alt)));
  assert.equal(await chapters.locator('.story-chapter-remove-frame').count(),0,'each chapter keeps at least one frame');
  await chapters.nth(0).locator('label input').first().fill('走到桥边');
  await chapters.nth(1).locator('label input').first().fill('准备回家');
  await chapters.nth(0).locator('textarea[maxlength="6000"]').fill('第一章的家人原话');
  await chapters.nth(1).locator('textarea[maxlength="6000"]').fill('后面一章的家人原话');
  const chapterFind=chapters.nth(0).locator('.story-chapter-find-frames');
  await page.setViewportSize({width:390,height:845});await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.equal(await chapterFind.evaluate(button=>button.scrollWidth<=button.clientWidth+1),true);
  await chapterFind.click();
  assert.match(await page.locator('#assistant-story-selection-title').innerText(),/第\s*1\s*章|chapter 1/i);
  assert.match(await count(),/0\s*\/\s*3\b/,'one frame in the chapter leaves three chapter slots');
  assert.match(await keepSearching.innerText(),/添加并继续查找|Add and keep searching/);
  assert.equal(await keepSearching.isDisabled(),true,'choose a new frame before adding');
  assert.equal(await keepSearching.evaluate(button=>button.scrollWidth<=button.clientWidth+1),true,'the continuation action wraps at enlarged phone text');
  await hideExisting.check();
  assert.equal(await hideExisting.evaluate(input=>input.closest('label').scrollWidth<=input.closest('label').clientWidth),true,'the filter fits at enlarged phone text');
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'chapter-frame-picker-phone-390-150.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.locator(`.assistant-result[data-asset-id="${chapterAddition}"]`)
    .getByRole('button',{name:'打开照片',exact:true}).click();
  await page.locator('#viewer').waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.querySelector('#viewer-story-pick').disabled);
  assert.match(await page.locator('#view-position').textContent(),/1\s*\/\s*18\b/,'viewer navigation excludes the two hidden story frames');
  await page.locator('#viewer-story-pick').click();
  await page.keyboard.press('Escape');
  await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(await hideExisting.isChecked(),true,'the view returns to the same filtered picker');
  assert.deepEqual(await selectedIds(),[chapterAddition]);
  pass('An optional duplicate filter survives paging and preview, explains an all-duplicate page, and leaves search results and picks intact');
  const beforeChapterAdd=requests.length;
  const chapterAddedStatus=()=>page.waitForFunction(()=>/已将所选画面添加到本章|Frames added to this chapter/.test(document.querySelector('#assistant-story-selection-status')?.textContent||''));
  await page.locator('#assistant-story-selection').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'chapter-frame-picker-desktop.png'),fullPage:false});
  await keepSearching.focus();await page.keyboard.press('Enter');await chapterAddedStatus();
  assert.deepEqual(await chapterLayout(),[[chapterOpening,chapterAddition],[chapterFollowing]]);
  assert.equal(await page.locator('#assistant-workspace-dialog').isVisible(),true,'a successful batch keeps the chapter picker open');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-text','keyboard focus continues at the search input');
  assert.match(await count(),/0\s*\/\s*2\b/);
  assert.deepEqual(await selectedIds(),[]);
  assert.equal(await hideExisting.isChecked(),true);
  const additionCard=resultCards.locator(`input[value="${chapterAddition}"]`);
  assert.equal(await additionCard.isHidden(),true,'the newly added frame is hidden by the duplicate filter');
  await hideExisting.uncheck();assert.equal(await additionCard.isDisabled(),true,'showing a newly added frame does not let it be picked again');
  assert.equal(await page.locator('#assistant-workspace-dialog').evaluate(node=>node.open),true);
  assert.equal(requests.slice(beforeChapterAdd).some(item=>item.method==='POST'&&/\/turns$/.test(item.path)),false,'adding frames does not send another search');

  await search('找示例儿童的照片');
  const firstPhotoPage=await pickIds();
  const strip=page.locator('#assistant-results.assistant-results--strip');
  await page.setViewportSize({width:390,height:845});
  await strip.scrollIntoViewIfNeeded();
  assert.equal(await strip.evaluate(node=>node.scrollWidth>node.clientWidth),true,'dated results overflow within the strip');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'the strip does not widen the phone layout');
  assert.equal(await strip.locator('.assistant-thumbnail-number').first().textContent(),'1');
  const stripBack=page.locator('#assistant-strip-back'),stripForward=page.locator('#assistant-strip-forward');
  await stripForward.waitFor({state:'visible'});
  assert.equal(await stripBack.isDisabled(),true,'there are no earlier cards at the start');
  assert.equal(await stripForward.isEnabled(),true,'the overflowing strip has more cards');
  await strip.focus();await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>!document.querySelector('#assistant-strip-back').disabled);
  await stripBack.click();
  await page.waitForFunction(()=>document.querySelector('#assistant-results').scrollLeft===0&&document.querySelector('#assistant-strip-back').disabled);
  await strip.evaluate(node=>{node.scrollLeft=node.scrollWidth;});
  await page.waitForFunction(()=>document.querySelector('#assistant-strip-forward').disabled);
  assert.equal(await stripBack.isEnabled(),true,'the end keeps a path back to earlier cards');
  await strip.evaluate(node=>{node.scrollLeft=0;});
  await strip.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'jude-thumbnail-strip-phone.png'),fullPage:false});
  await page.setViewportSize({width:1280,height:900});
  await strip.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'jude-thumbnail-strip-desktop.png'),fullPage:false});

  await page.locator('#assistant-result-page-next').click();
  await page.waitForFunction(expected=>{const card=document.querySelector('.assistant-result');return card&&card.dataset.assetId!==expected;},firstPhotoPage[0]);
  const laterPhoto=(await pickIds())[0],laterPick=page.locator(`.assistant-story-pick[value="${laterPhoto}"]`);
  await laterPick.check();
  failNextFrameEdit=true;await keepSearching.click();
  await page.waitForFunction(()=>/暂时无法添加|could not be added/i.test(document.querySelector('#assistant-story-selection-status')?.textContent||''));
  assert.deepEqual(await chapterLayout(),[[chapterOpening,chapterAddition],[chapterFollowing]],'a failed later batch keeps the first addition and both chapters');
  await laterPick.check();await keepSearching.click();await chapterAddedStatus();
  assert.match(await count(),/0\s*\/\s*1\b/);
  assert.equal((await pickIds())[0],laterPhoto,'the picker stays on the same result page');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-result-page-return','later pages focus the action that enables the next search');
  await page.keyboard.press('Enter');
  await page.waitForFunction(expected=>document.querySelector('.assistant-result')?.dataset.assetId===expected,firstPhotoPage[0]);
  await hideExisting.check();

  await search('找示例儿童的视频');
  assert.equal(await hideExisting.isChecked(),true,'the duplicate filter stays set across new searches in this picker');
  assert.deepEqual(await pickIds(),['102']);
  await page.locator('#assistant-strip-controls').waitFor({state:'hidden'});
  await picks().first().check();await keepSearching.click();await chapterAddedStatus();
  assert.match(await count(),/0\s*\/\s*0\b/);
  assert.match(await page.locator('[data-i18n="assistantStoryHelp"]').innerText(),/本章已满|This chapter is full/);
  assert.equal(await keepSearching.isDisabled(),true,'a full chapter cannot add more frames');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'assistant-workspace-close');
  await page.keyboard.press('Enter');await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  const chapterOrder=[[chapterOpening,chapterAddition,laterPhoto,'102'],[chapterFollowing]];
  assert.deepEqual(await chapterLayout(),chapterOrder);
  assert.equal(await page.locator('#story-workspace-title').inputValue(),chapterStoryTitle);
  assert.equal(await storyTheme.inputValue(),'trip');
  assert.deepEqual(await chapters.evaluateAll(cards=>cards.map(card=>card.querySelector('label input').value)),['走到桥边','准备回家']);
  assert.deepEqual(await chapters.locator('textarea[maxlength="6000"]').evaluateAll(nodes=>nodes.map(node=>node.value)),['第一章的家人原话','后面一章的家人原话']);
  assert.equal(requests.slice(beforeChapterAdd).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('One chapter picker accepts ordered photos and a video across three searches, refreshes the duplicate filter and capacity, and preserves draft edits on retry');
  const chapterThumbnail=await chapters.nth(0).locator(`.story-chapter-strip img[alt="${chapterOpening}"]`).elementHandle();
  const selectionThumbnail=await page.locator(`.story-frame-choice:has(input[value="${chapterOpening}"]) img`).elementHandle();
  const loadedThumbnails=[chapterThumbnail,selectionThumbnail];
  await Promise.all(loadedThumbnails.map(handle=>handle.evaluate(async img=>{img.loading='eager';await img.decode();})));
  const thumbnailReads=()=>requests.filter(item=>item.method==='GET'&&item.path.startsWith(`/assets/${chapterOpening}/thumbnail?`)).length;
  const beforeMoveThumbnails=thumbnailReads();
  const openingMove=page.locator(`[data-order-id="${chapterAddition}"][data-order-step="-1"]`);
  const laterChapterMove=page.locator(`[data-order-id="${chapterFollowing}"][data-order-step="-1"]`);
  assert.equal(await laterChapterMove.isDisabled(),true,'the order controls preserve chapter boundaries');
  assert.equal(await page.locator(`[data-start-id="${chapterFollowing}"]`).isDisabled(),true,'opening choices stay in the first chapter');
  failNextFrameEdit=true;await openingMove.click();
  await page.waitForFunction(()=>/暂时无法调整顺序|Could not move/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  assert.deepEqual(await chapterLayout(),chapterOrder,'a failed reorder does not change chapter membership or frame order');
  await openingMove.click();
  await page.waitForFunction(()=>/已更新本章|Updated the frame order/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  const reorderedChapter=[[chapterAddition,chapterOpening,laterPhoto,'102'],[chapterFollowing]];
  assert.deepEqual(await chapterLayout(),reorderedChapter);
  assert.equal(JSON.parse(requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).at(-1).body).asset_ids,reorderedChapter.flat().join(','));
  assert.deepEqual(await chapters.locator('textarea[maxlength="6000"]').evaluateAll(nodes=>nodes.map(node=>node.value)),['第一章的家人原话','后面一章的家人原话']);
  assert.match(await page.locator('#story-undo-frames').textContent(),/撤销刚调整|Undo last move/);
  await page.locator('#story-undo-frames').click();
  assert.deepEqual(await chapterLayout(),chapterOrder,'undo restores the authored chapter order');
  for(const handle of loadedThumbnails){
    assert.equal(await handle.evaluate(img=>img.isConnected&&img.naturalWidth>0),true,'loaded frame thumbnail survives the edit and undo');
    await handle.dispose();
  }
  assert.equal(thumbnailReads(),beforeMoveThumbnails,'reorder and undo make no repeat thumbnail request for the loaded frame');
  pass('Reordering and undo keep loaded chapter and selection thumbnails without another download');
  await page.locator(`[data-start-id="${chapterAddition}"]`).click();
  await page.waitForFunction(()=>/已更新本章|Updated the frame order/.test(document.querySelector('#story-workspace-status')?.textContent||''));
  assert.deepEqual(await chapterLayout(),reorderedChapter);
  assert.equal(requests.slice(beforeChapterAdd).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('The order controls move frames within their chapter, keep both narrations and let the author undo or choose the opener');

  // Continue from a 23-frame draft, using the last available slot in chapter six.
  await page.locator('#story-workspace-close').click();
  await page.locator('[href="#assistant-panel"]').first().click();await search('找示例儿童');
  const almostFull=await pickIds();assert.equal(almostFull.length,20);
  for(const id of almostFull)await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  await page.locator('#assistant-result-page-next').click();
  await page.waitForFunction(expected=>{const card=document.querySelector('.assistant-result');return card&&card.dataset.assetId!==expected;},almostFull[0]);
  const finalSlots=await pickIds();
  for(const id of finalSlots.slice(0,3))await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog=>{assert.equal(dialog.type(),'confirm');await dialog.accept();}),
    page.locator('#assistant-shape-story').click(),
  ]);
  await page.locator('#story-workspace').waitFor({state:'visible'});
  await page.locator('#story-build').click();await chapters.nth(5).waitFor();
  assert.deepEqual((await chapterLayout()).map(ids=>ids.length),[4,4,4,4,4,3]);
  await chapters.nth(5).locator('.story-chapter-find-frames').click();
  assert.match(await count(),/0\s*\/\s*1\b/);
  await page.locator(`.assistant-story-pick[value="${finalSlots[3]}"]`).check();
  assert.equal(await page.locator(`.assistant-story-pick[value="${finalSlots[4]}"]`).isDisabled(),true,'the active selection cannot exceed the remaining slot in this chapter');
  const beforeCapAdd=requests.length;
  await keepSearching.click();await chapterAddedStatus();
  assert.equal(await page.locator(`.assistant-story-pick[value="${finalSlots[4]}"]`).isDisabled(),true,'filling this chapter leaves no slots in its picker');
  await page.locator('#assistant-workspace-close').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'hidden'});
  assert.deepEqual((await chapterLayout()).flat(),[...almostFull,...finalSlots.slice(0,4)]);
  assert.match(await page.locator('#story-selection-count').innerText(),/24\s*\/\s*48\b/);
  assert.equal(await page.locator('#story-find-more-frames').isEnabled(),true);
  assert.equal(requests.slice(beforeCapAdd).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('Filling the sixth chapter keeps earlier frames in order and leaves the editor open for more chapters');

  // Refinement starts a new query turn and must clear the previous selection.
  await page.locator('#story-workspace-close').click();await page.waitForFunction(()=>!document.querySelector('#story-workspace').open);
  await page.locator('[href="#assistant-panel"]').first().click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  await page.locator('#assistant-private-new').click();await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
  await search('找示例儿童');await picks().first().check();assert.match(await count(),/1\s*\/\s*24/);
  await search('找示例儿童的照片');assert.match(await count(),/0\s*\/\s*24/);
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false);
  pass('A later refined/new assistant turn clears story selection');
  await picks().first().check();
  failNextFreshCheck=403;const beforeDenied=requests.length;
  const deniedReceipt=page.waitForResponse(response=>response.request().method()==='GET'&&freshReadPath(new URL(response.url()).pathname+new URL(response.url()).search)&&response.status()===403);
  await page.locator('#assistant-shape-story').click();await deniedReceipt;
  await page.waitForFunction(()=>/暂时|无法|unavailable/i.test(document.querySelector('#assistant-status')?.textContent||'')&&
    /0\s*\/\s*24/.test(document.querySelector('#assistant-story-selection-count')?.textContent||''));
  assert.equal(await page.locator('.assistant-story-pick:checked').count(),0,'a denied fresh check clears stale result selections');
  assert.equal(await page.locator('#assistant-shape-story').isDisabled(),true,'the handoff action remains disabled after permission denial');
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false);
  assert.equal(await page.locator('#auth').isVisible(),false,'a failed fresh result check does not sign out an otherwise authorized page');
  assert.equal(requests.slice(beforeDenied).some(item=>item.method==='POST'&&storyPreviewPath(item.path)),false);
  assert.equal(requests.slice(beforeDenied).some(item=>item.method==='POST'&&memoryStoryPath(item.path)),false);
  pass('A fresh permission denial blocks story preparation and saving');

  await page.locator('#assistant-workspace-close').click();
  const discardGeneratedDraft=dialog=>dialog.accept();
  page.once('dialog',discardGeneratedDraft);
  try{await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});}
  finally{page.off('dialog',discardGeneratedDraft);}
  await page.locator('#phone').fill('+12025550100');await page.locator('#password').fill('Synthetic family passphrase!');
  await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();
  // Leave the album list on page two in the disposable library before creating from Search.
  const seeded=await page.evaluate(async()=>{
    const session=await fetch('/auth/session');
    const {csrf_token}=await session.json();
    const library=document.querySelector('#library-select').value;
    const statuses=[];
    for(let number=1;number<=11;number++){
      const response=await fetch('/admin/albums?'+new URLSearchParams({library}),{
        method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf_token},
        body:JSON.stringify({title:`Synthetic older album ${number}`,title_zh:'',description:'',
          theme:'custom',asset_ids:'',cover_asset_id:'',mutation_id:crypto.randomUUID()}),
      });
      statuses.push(response.status);
    }
    return statuses;
  });
  assert.deepEqual(seeded,Array(11).fill(200));
  const albumsPanel=page.locator('#albums-panel');
  if(!await albumsPanel.evaluate(node=>node.open))await albumsPanel.locator('summary').first().click();
  await page.locator('#album-next').click();
  await page.locator('#album-list').getByRole('heading',{name:'Synthetic older album 1',exact:true}).waitFor();
  await page.locator('#memory-assistant-link').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  await page.locator('#assistant-private-new').click();await page.waitForFunction(()=>!document.querySelector('#assistant-private-new').disabled);
  await search('找示例儿童');
  const draftAlbum=page.locator('#assistant-shape-album');
  assert.equal(await draftAlbum.isDisabled(),true,'the owner must explicitly choose at least one result');
  const albumIds=(await pickIds()).slice(0,2).reverse();assert.equal(albumIds.length,2);
  for(const id of albumIds)await page.locator(`.assistant-story-pick[value="${id}"]`).check();
  const albumWrites=()=>requests.filter(item=>item.method==='POST'&&item.path.startsWith('/admin/albums?'));
  const beforeAlbums=albumWrites().length;
  const albumReceiptArrived=new Promise(resolve=>{arriveFreshCheck=resolve;});
  const albumReceiptSettled=new Promise(resolve=>{settleHeldFreshCheck=resolve;});
  holdFreshCheck=new Promise(resolve=>{releaseFreshCheck=resolve;});
  await draftAlbum.click();await albumReceiptArrived;
  try{await page.locator('#assistant-workspace-close').click();}
  finally{releaseFreshCheck();}
  await albumReceiptSettled;
  await page.locator('#memory-assistant-link').click();await page.locator('#assistant-workspace-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#album-editor').isHidden(),true);
  assert.equal(albumWrites().length,beforeAlbums);
  assert.deepEqual(await selectedIds(),albumIds,'closing a late album handoff keeps the current search selection');

  await page.setViewportSize({width:390,height:844});
  await draftAlbum.click();await page.locator('#album-editor').waitFor({state:'visible'});
  await page.evaluate(()=>{document.documentElement.style.zoom='150%';});
  assert.equal(await page.locator('#assistant-workspace-dialog').isHidden(),true);
  assert.equal(await page.locator('#album-title').inputValue(),'');
  assert.deepEqual(await page.locator('#album-selected .album-selection').evaluateAll(rows=>rows.map(row=>row.dataset.assetId)),albumIds);
  assert.equal(albumWrites().length,beforeAlbums,'preparing the album writes nothing');
  assert.equal(await page.locator('#album-choices button').count(),0,'the draft loads extra choices only on request');
  assert(await page.locator('#album-editor').evaluate(el=>el.scrollWidth<=el.clientWidth),'album draft fits at 390px and 150%');
  await page.locator('#album-editor').screenshot({path:path.join(artifacts,'search-album-draft-mobile-150-zh.png')});
  await page.locator('.album-picker > summary').click();await page.locator('#album-choices button').first().waitFor();
  const extra=page.locator('#album-choices button[aria-disabled="false"]').first();
  const extraId=await extra.getAttribute('data-asset-id');
  const extraChoice=page.locator(`#album-choices button[data-asset-id="${extraId}"]`);
  const albumRow=id=>page.locator(`#album-selected .album-selection[data-asset-id="${id}"]`);
  const albumOrder=()=>page.locator('#album-selected .album-selection').evaluateAll(rows=>rows.map(row=>row.dataset.assetId));
  await extraChoice.press('Enter');
  assert.deepEqual(await albumOrder(),[...albumIds,extraId]);
  assert.equal(await extraChoice.getAttribute('aria-disabled'),'true');
  assert.match(await extraChoice.locator('.album-choice-position').textContent(),/第 3 项/);
  await extraChoice.press('Enter');
  assert.deepEqual(await albumOrder(),[...albumIds,extraId],'a selected picker item cannot be added twice');
  const earlier=albumRow(extraId).locator('[data-action="moveUp"]');
  await earlier.press('Enter');
  assert.deepEqual(await albumOrder(),[albumIds[0],extraId,albumIds[1]]);
  assert.equal(await earlier.evaluate(node=>document.activeElement===node),true);
  await earlier.press('Enter');
  assert.equal(await albumRow(extraId).evaluate(node=>document.activeElement===node),true);
  assert.match(await extraChoice.locator('.album-choice-position').textContent(),/第 1 项/);
  await page.setViewportSize({width:1280,height:900});
  await page.evaluate(()=>{document.documentElement.style.zoom='';});
  await page.locator('#album-editor').screenshot({path:path.join(artifacts,'search-album-picker-desktop-zh.png')});
  await albumRow(extraId).locator('[data-action="remove"]').press('Enter');
  assert.equal(await albumRow(albumIds[0]).evaluate(node=>document.activeElement===node),true);
  assert.equal(await extraChoice.getAttribute('aria-disabled'),'false');
  assert.equal(await extraChoice.locator('.album-choice-position').isHidden(),true);
  assert.deepEqual(await albumOrder(),albumIds);
  assert.equal(albumWrites().length,beforeAlbums,'ordering and marking choices never save by themselves');
  await page.locator('.album-picker > summary').click();
  await page.locator('#album-title').fill('合成：从搜索创建的相册');
  await page.locator('#album-save').click();await page.locator('#album-editor').waitFor({state:'hidden'});
  const savedHeading=page.locator('#album-list').getByRole('heading',{name:'合成：从搜索创建的相册',exact:true});
  await savedHeading.waitFor();
  assert.equal(await page.locator('#album-previous').isDisabled(),true);
  assert.equal(await savedHeading.evaluate(node=>document.activeElement===node),true);
  assert.equal(albumWrites().length,beforeAlbums+1);
  const savedAlbum=albumWrites().at(-1);
  assert.equal(savedAlbum.status,200);
  assert.deepEqual(JSON.parse(savedAlbum.body).asset_ids.split(','),albumIds);
  assert.deepEqual(savedAlbum.response.asset_ids,albumIds);
  assert.equal(savedAlbum.response.cover_asset_id,albumIds[0]);
  await page.evaluate(()=>{document.documentElement.style.zoom='';});
  pass('Owners can save the current Search selection as an ordered family album after review; closing a pending handoff creates nothing');
  assert.deepEqual(blocked,[],'all external origins are blocked without a successful outside request');assert.deepEqual(errors,[]);
  const pageCalls=requests.filter(item=>/\/assistant\/workspace\/v1\/threads\/[0-9a-f-]+\/requests\/[0-9a-f-]+\/result-pages(?:\?|$)/.test(item.path));
  const receiptCalls=requests.filter(item=>item.method==='GET'&&freshReadPath(item.path));
  const summary={checks,elapsed_ms:Date.now()-startedAt,assistant_turn_posts:turnPosts().length,result_page_posts:pageCalls.filter(item=>item.method==='POST').length,
    fresh_current_result_gets:receiptCalls.length,story_outline_posts:requests.filter(item=>item.method==='POST'&&storyPreviewPath(item.path)).length,
    story_saves:requests.filter(item=>item.method==='POST'&&memoryStoryPath(item.path)).length,requests:requests.length,
    blockedOrigins:blocked,pageErrors:errors,syntheticBackend:true};
  fs.writeFileSync(path.join(artifacts,'result.json'),JSON.stringify(summary,null,2));
  console.log('RESULT '+JSON.stringify({...summary,artifacts}));
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;}).finally(async()=>{
  try{
    if(holdFreshCheck)releaseFreshCheck();
    if(holdStoryPreview)releaseStoryPreview();
    // Disconnect the intercepted audio and preview requests before
    // closing their browser. Leave the bridge available to settle them.
    try{if(context)await context.close();}
    finally{if(browser)await browser.close();}
  }finally{
    if(bridge.exitCode===null&&!bridge.stdin.destroyed)bridge.stdin.end('{"command":"quit"}\n');
    let timer;
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);});
    const exitCode=await Promise.race([bridgeClosed,timeout]);
    clearTimeout(timer);
    if(exitCode!==0){
      if(exitCode===null)bridge.kill();
      console.error('The generated story fixture did not close cleanly');
      process.exitCode=1;
    }else{
      console.log('CLOSED browser context, browser and synthetic bridge');
    }
  }
});
