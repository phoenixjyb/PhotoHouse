'use strict';
/* First-story guide: real Web UI and closed ASGI over synthetic SQLite. */
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||process.env.PLAYWRIGHT_MODULE_PATH||'playwright-core');
const root=path.resolve(__dirname,'../..');
const longRecovery=process.env.PH_LONG_STORY_RECOVERY==='1';
const expandedStoryCheck=longRecovery||process.env.PH_EXPANDED_STORY_CHECK==='1';
const interruption=process.env.PH_STORY_INTERRUPTION||'';
assert(['','source','session','conflict'].includes(interruption)&&!(interruption&&expandedStoryCheck));
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-story-draft-resume-'));
fs.mkdirSync(artifacts,{recursive:true});console.log('ARTIFACTS_DIR '+artifacts);
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let serial=0,readyResolve,readyReject;const pending=new Map();
const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
bridge.stderr.on('data',chunk=>process.stderr.write(chunk));
createInterface({input:bridge.stdout}).on('line',line=>{const result=JSON.parse(line);if(result.ready){readyResolve();return;}const call=pending.get(result.id);if(call){pending.delete(result.id);call.resolve(result);}});
bridge.on('exit',code=>{if(code){readyReject(new Error(`Browser bridge failed (${code})`));for(const call of pending.values())call.reject(new Error('Browser bridge failed'));}});
const rpc=message=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...message,id})+'\n');});
const checkCounts=async(storyCount,revisionCount=storyCount)=>{
  const {stories,revisions}=await rpc({command:'story-counts'});
  assert.deepEqual([stories,revisions],[storyCount,revisionCount]);
};
const deviceDraft=()=>page.evaluate(async()=>{
  const store=await window.PhotoHouseStoryDraftStore.create();
  try{return (await store.load(window.__storyWorkspaceTestScope()))?.payload;}finally{store.close();}
});
const external=[],errors=[],requests=[];
let browser,context,page,shelfMode=null,shelfHold=false,releaseShelf,arriveShelf,previewHold=false,releasePreview,arrivePreview;
let firstSave=true,saveBodies=[],saveResponses=[],denyPreview=false,stripEvidence=false,saveFailures=[];
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
const ignoreClosedRoute=error=>{if(!/closed|handled|cancel|Invalid InterceptionId/.test(error.message))throw error;};
const count=(method,pattern)=>requests.filter(item=>item.method===method&&pattern.test(item.path)).length;
const pass=label=>console.log('PASS '+label);
const waitForRecorded=async(predicate,label,timeoutMs=8000)=>{const deadline=Date.now()+timeoutMs;while(Date.now()<deadline){const value=requests.find(predicate);if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}throw new Error(`Timed out waiting for ${label}`);};
const waitForShelfFailure=status=>waitForRecorded(item=>item.status===status&&item.method==='GET'&&/^\/memory-stories(?:\?|$)/.test(item.path),`${status} shelf response`);

const testRun=(async()=>{
  await ready;
  browser=await chromium.launch({headless:true,...(process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  context=await browser.newContext({viewport:{width:1200,height:900},serviceWorkers:'block',acceptDownloads:true});
  await context.addInitScript(expandedStoryCheck=>{
    let Constructor;
    Object.defineProperty(window,'PhotoHouseStoryWorkspace',{configurable:true,get:()=>Constructor,set:value=>{
      Constructor=config=>{
        let forcedAccount=null,forcedLanguage=null;const originalScope=config.scope;
        const instance=value({...config,scope:()=>({...originalScope(),...(forcedAccount?{account:forcedAccount}:{}),...(forcedLanguage?{language:forcedLanguage}:{})}),
          ...(expandedStoryCheck?{openFrameSearch:target=>{window.__storyCapacityFrameTarget=target;}}:{})});
        window.__storyWorkspaceTest=instance;window.__storyWorkspaceTestScope=config.scope;
        window.__setStoryWorkspaceTestAccount=account=>{forcedAccount=account;};
        window.__setStoryWorkspaceTestLanguage=language=>{forcedLanguage=language;instance.translate();};
        return instance;
      };
    }});
  },expandedStoryCheck);
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!=='https://photohouse.test'){external.push(url.origin);await route.abort();return;}
    const entry={method:req.method(),path:url.pathname+url.search,...(req.postDataBuffer()?{body:req.postData()}:{} )};requests.push(entry);
    if(entry.method==='GET'&&/^\/memory-stories(?:\?|$)/.test(entry.path)&&shelfMode){
      const status=shelfMode;shelfMode=null;entry.status=status;
      try{await route.fulfill({status,contentType:'application/json',body:JSON.stringify({detail:'synthetic shelf response'})});}catch(error){ignoreClosedRoute(error);}return;
    }
    if(denyPreview&&url.pathname==='/story-workspace/preview'){entry.status=403;await route.fulfill({status:403,contentType:'application/json',body:'{"detail":"synthetic revoked selection"}'});return;}
    if(req.method()==='POST'&&url.pathname==='/memory-stories'&&saveFailures.length){const status=saveFailures.shift();entry.status=status;await route.fulfill({status,contentType:'application/json',body:'{"detail":"synthetic uncommitted/rejected save"}'});return;}
    const headers=await req.allHeaders();delete headers['content-length'];
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']=new URL(req.frame().url()).origin===url.origin?'same-origin':'none';
    const result=await rpc({method:req.method(),path:entry.path,headers,body:(req.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    entry.status=result.status;
    if(stripEvidence&&url.pathname==='/story-workspace/preview'&&result.status===200){const fresh=JSON.parse(Buffer.from(result.body,'base64').toString());fresh.selection_revision='0'.repeat(64);for(const item of fresh.items)item.evidence=[];for(const chapter of fresh.chapters)chapter.evidence_ids=[];result.body=Buffer.from(JSON.stringify(fresh)).toString('base64');}
    if(entry.method==='GET'&&/^\/memory-stories(?:\?|$)/.test(entry.path)&&shelfHold){shelfHold=false;arriveShelf.resolve();await releaseShelf.promise;}
    if(entry.method==='POST'&&url.pathname==='/story-workspace/preview'&&previewHold){previewHold=false;arrivePreview.resolve();await releasePreview.promise;entry.heldSettled=true;}
    if(entry.method==='POST'&&url.pathname==='/memory-stories'){
      saveBodies.push(entry.body);
      const saved=JSON.parse(Buffer.from(result.body,'base64').toString());saveResponses.push(saved);
      if(firstSave){firstSave=false;try{await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'synthetic response lost after commit'})});}catch(error){ignoreClosedRoute(error);}return;}
    }
    const responseHeaders={...result.headers};delete responseHeaders['content-length'];delete responseHeaders['content-encoding'];
    try{await route.fulfill({status:result.status,headers:responseHeaders,body:Buffer.from(result.body,'base64')});}catch(error){ignoreClosedRoute(error);}
  });
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.stack||error.message));
  const login=async(phone='+12025550100')=>{
    await page.goto('https://photohouse.test/ui');await page.locator('#auth').waitFor({state:'visible'});
    await page.locator('#phone').fill(phone);await page.locator('#password').fill('Synthetic family passphrase!');
    await page.locator('#auth-submit').click();await page.locator('#grid .asset').first().waitFor();
  };
  if(expandedStoryCheck){
    assert.equal((await rpc({command:'mutate',scenario:'enable-story-source-detail-fixture',expanded_chapters:true})).ok,true);
  }
  await login();
  page.on('dialog',dialog=>void dialog.accept());
  await page.locator('#memory-guide').waitFor({state:'visible'});
  if (expandedStoryCheck) {
    assert.equal((await rpc({command:'mutate',scenario:'expanded-story-assets'})).ok,true);
    const expected = Array.from({length:48}, (_,index)=>String(1148-index));
    const expectedChapters = Array.from({length:12}, (_,index)=>expected.slice(index*4,index*4+4));
    await page.evaluate(ids=>window.__storyWorkspaceTest.fromResults(ids),expected.slice(0,24));
    await page.locator('#story-build').click();
    const cards=page.locator('#story-chapter-editor .story-chapter-card');
    const readChapters=()=>cards.evaluateAll(nodes=>nodes.map(card=>
      Array.from(card.querySelectorAll('.story-chapter-frame img'),image=>image.alt)));
    await cards.nth(5).waitFor();
    assert.deepEqual(await readChapters(),expectedChapters.slice(0,6));
    await page.locator('#story-find-more-frames').click();
    const appended=await page.evaluate(ids=>{
      const target=window.__storyCapacityFrameTarget;
      if (!target || target.limit!==24) return false;
      // Synthetic photos and videos use the same handoff as revalidated Jude results.
      return target.append(ids.map(id=>({id,kind:Number(id)%7===0?'video':'image'})),()=>true);
    },expected.slice(24));
    assert.ok(appended);
    await cards.nth(11).waitFor();
    assert.deepEqual(await readChapters(),expectedChapters);
    assert.match(await page.locator('#story-selection-count').textContent(),/48 \/ 48/);
    const words=expectedChapters.map((_,i)=>'第'+(i+1)+'章 · “那一天” / "Our day"\n'+
      (longRecovery?'照片里的故事。'.repeat(268):'')+'结尾 '+(i+1)+' 🌿');
    const narrations=cards.locator('textarea[maxlength="6000"]');
    const readWords=()=>narrations.evaluateAll(nodes=>nodes.map(node=>node.value));
    for(const [index,word] of words.entries()){
      assert(Buffer.byteLength(word)<=6000);
      await narrations.nth(index).fill(word);
    }
    if(longRecovery)assert(Buffer.byteLength(words.join(''))>64*1024);
    await page.locator('#story-local-save').click();
    await page.waitForFunction(()=>/草稿已保存|draft saved/i.test(document.querySelector('#story-local-editor-status').textContent));
    await page.reload();
    await page.locator('#story-local-resume').click();
    await cards.nth(11).waitFor();
    assert.deepEqual(await readChapters(),expectedChapters);
    assert.deepEqual(await readWords(),words);
    const preview = requests.filter(item=>item.method==='POST'&&item.path.startsWith('/story-workspace/preview')).at(-1);
    assert.deepEqual(JSON.parse(preview.body).asset_ids.split(','),expected);
    assert.equal(saveBodies.length,0);
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    pass('48 photos and videos keep their order across 12 chapters after reopening a private draft');
    firstSave=longRecovery;
    await page.locator('#story-local-reviewed').check({timeout:5000});
    await page.locator('#story-workspace-title').fill('十二章的合成故事');
    const save=page.locator('#story-save-memory');
    if(!await save.isVisible())await page.locator('#story-guide-next').click();
    await save.click({timeout:5000});
    if(longRecovery){
      await page.waitForFunction(()=>/尚未确认|未能完成|无法读写私密草稿/.test(document.querySelector('#story-workspace-status').textContent),null,{timeout:6000});
      assert.equal(saveResponses.length,1,await page.locator('#story-workspace-status').innerText());
      await checkCounts(1);
      const journal=await deviceDraft();
      const bytes=Buffer.byteLength(JSON.stringify(journal));
      const previousBytes=Buffer.byteLength(JSON.stringify({...journal,version:1,chapters:JSON.parse(journal.pending.body.chapters)}));
      assert(previousBytes>128*1024&&bytes<=128*1024);
      assert.equal(journal.version,2);
      assert.equal(journal.chapters,null);
      assert.equal(JSON.stringify(journal.pending.body),saveBodies[0]);
      console.log('Recovery checkpoint bytes',JSON.stringify({previousBytes,bytes}));
      // An invalid compact record must never open or send. In this disposable
      // browser only, restore the exact journal before testing a normal retry.
      await page.evaluate(async()=>{
        const store=await window.PhotoHouseStoryDraftStore.create(),scope=window.__storyWorkspaceTestScope();
        try{
          const {payload,revision}=await store.load(scope);
          await store.put(scope,{...payload,chapters:[]},{expectedRevision:revision});
        }finally{store.close();}
      });
      await page.reload();
      await page.locator('#story-local-retry').waitFor({timeout:5000});
      assert.equal(await page.locator('#story-local-resume').isVisible(),false);
      assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false);
      assert.equal(saveBodies.length,1);
      await page.evaluate(async journal=>{
        const store=await window.PhotoHouseStoryDraftStore.create(),scope=window.__storyWorkspaceTestScope();
        try{
          const {revision}=await store.load(scope);
          await store.put(scope,journal,{expectedRevision:revision});
        }finally{store.close();}
      },journal);
      await page.reload();
      await page.locator('#story-local-resume').click();
      await cards.nth(11).waitFor();
      assert.deepEqual(await readChapters(),expectedChapters);
      assert.deepEqual(await readWords(),words);
      assert(await narrations.last().isDisabled());
      assert.equal(saveBodies.length,1,'resume did not resend a request');
      await save.click({timeout:5000});
    }
    await page.waitForFunction(()=>document.querySelector('#story-workspace-status').textContent.includes('已保存到'),null,{timeout:5000});
    assert.equal(saveResponses.length,longRecovery?2:1);
    if(longRecovery){
      assert.equal(saveBodies[0],saveBodies[1],'unchanged retry including exact chapter string and mutation ID');
      assert.equal(saveResponses[0].id,saveResponses[1].id);
      console.log('PASS Recovering '+Buffer.byteLength(words.join(''))+' UTF-8 bytes of chapter prose did not create another story');
    }
    await checkCounts(1);
    const storyId=saveResponses[0].id;
    const note=await rpc({command:'mutate',scenario:'add-final-chapter-note',story_id:storyId});
    assert.equal(note.ok,true);
    const openSaved=async(reload=false)=>{
      await page.locator('#story-workspace-close').click();
      if(reload)await page.reload();
      await page.locator('#saved-memory-list .saved-memory-cover').first().click({timeout:5000});
      await page.locator('#story-reader').waitFor({state:'visible',timeout:5000});
      assert.equal(await page.locator('#story-reader-chapters button').count(),12);
      if(reload){
        assert.equal(await page.locator('#story-reader-memory-title').textContent(),'十二章的合成故事');
        assert.equal(await page.locator('#story-local-resume').isVisible(),false);
        for(const [index,word] of words.entries()){
          await page.locator('#story-reader-chapters button').nth(index).click();
          assert.equal(await page.locator('#story-reader-text').textContent(),word);
          assert.deepEqual(await page.locator('#story-reader-frames .story-reader-frame').evaluateAll(nodes=>nodes.map(n=>n.dataset.assetId)),expectedChapters[index]);
        }
        return;
      }
      await page.locator('#story-reader-chapters button').last().click();
    };
    await openSaved();
    await page.locator('#story-reader-edit').click();
    const finalCard=page.locator('.story-chapter-card[data-chapter-id="chapter-12"]');
    await finalCard.waitFor({timeout:5000});
    assert.deepEqual(await readChapters(),expectedChapters);
    const before=requests.length;
    await finalCard.locator('.story-contribution-add').click({timeout:5000});
    const chooser=finalCard.locator('.story-contribution-candidate-chooser');
    const choice=chooser.getByRole('button',{name:/测试家人/});
    await choice.waitFor({timeout:5000});
    const listing=requests.slice(before).filter(item=>item.path.includes('/contribution-candidates?'));
    assert.equal(listing.length,1);
    assert.equal(listing[0].status,200);
    assert.equal(new URL(listing[0].path,'https://photohouse.test').searchParams.get('chapter_id'),'chapter-12');
    assert(!requests.slice(before).some(item=>item.path.includes('/contributions/')||item.method==='PUT'));
    assert.doesNotMatch(await chooser.innerText(),/合成的最后一章原话/);
    for(const [width,font] of [[1280,100],[390,150]]){
      await page.setViewportSize({width,height:844});
      await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',font);
      await choice.evaluate(button=>button.scrollIntoView({block:'center',behavior:'instant'}));
      assert(await choice.evaluate(button=>{
        const box=button.getBoundingClientRect();
        return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&
          button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      }));
      await page.screenshot({path:path.join(artifacts,`chapter-12-chooser-${width}.png`)});
    }
    await choice.focus();await choice.press('Enter');
    await finalCard.locator(`[data-contribution-id="${note.contribution_id}"]`).waitFor({timeout:5000});
    assert.equal(count('PUT',/^\/memory-stories\//),0);
    await save.click({timeout:5000});
    const edit=await waitForRecorded(item=>item.method==='PUT'&&item.path.startsWith('/memory-stories/'+storyId)&&item.status===200,'saved source link');
    const body=JSON.parse(edit.body);
    assert.deepEqual(JSON.parse(body.contribution_refs),expectedChapters.map((_,index)=>({
      chapter_id:`chapter-${index+1}`,contribution_ids:index===11?[note.contribution_id]:[],
    })));
    assert.deepEqual(JSON.parse(body.chapters).map(chapter=>chapter.asset_ids),expectedChapters);
    assert.deepEqual(JSON.parse(body.chapters).map(chapter=>chapter.narration),words);
    await checkCounts(1,2);
    await openSaved(true);
    await page.locator('#story-reader .story-reader-sources summary').click({timeout:5000});
    const reference=page.locator(`#story-reader .story-reader-sources [data-contribution-id="${note.contribution_id}"]`);
    await reference.waitFor({timeout:5000});
    assert.doesNotMatch(await reference.innerText(),/合成的最后一章原话/);
    const detailReads=()=>requests.slice(before).filter(item=>item.path.includes('/contributions/'));
    assert.equal(detailReads().length,0,'a link does not automatically retrieve the original');
    await reference.locator('button').click();
    await reference.getByText('合成的最后一章原话。',{exact:true}).waitFor({timeout:5000});
    assert.equal(detailReads().length,1);
    assert.equal(detailReads()[0].status,200);
    assert(!body.chapters.includes('合成的最后一章原话'),'the source stays separate from authored prose');
    await reference.scrollIntoViewIfNeeded();
    const toggle=reference.locator('button');
    await toggle.hover();
    assert(await toggle.isEnabled());
    const contrast=await toggle.evaluate(button=>{
      function luminance(rgb){
        const [r,g,b]=rgb.match(/\d+/g).slice(0,3).map(n=>Number(n)/255)
          .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
        return .2126*r+.7152*g+.0722*b;
      }
      const style=getComputedStyle(button);
      const a=luminance(style.color),b=luminance(style.backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    assert(contrast>=4.5,'reader source toggle must remain legible on hover');
    await page.screenshot({path:path.join(artifacts,'chapter-12-reloaded.png')});
    await page.locator('#story-reader-edit').click();
    await finalCard.waitFor({timeout:5000});
    assert.deepEqual(await readChapters(),expectedChapters);
    assert.equal(count('PUT',/^\/memory-stories\//),1);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    pass('A reviewed Chapter 12 note opens through the real candidate API, saves once and reopens with all 48 frames in order');
    return;
  }
  const body=page.locator('#story-chapter-editor .story-chapter-card textarea[maxlength="6000"]').first();
  const authored='河边的那天下午，Jane 讲了一个故事。<b>这是原话</b>\n还记得风的声音。';
  const title='河边的那天下午，Jane 讲了一个故事。';
  await page.locator('#memory-guide').click();
  await page.locator('#story-selection input[value="101"]').check();
  await page.locator('#story-selection input[value="102"]').check();
  if(interruption){
    // Pick order is visible and editable in the chooser. Put the older frame first.
    await page.locator('#story-selection [data-order-id="101"][data-order-step="-1"]').click();
    assert.deepEqual(await page.locator('#story-selection input:checked').evaluateAll(nodes=>nodes.map(n=>n.value)),['101','102']);
  }
  await page.locator('#story-guide-next').click();
  await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  await page.locator('#story-workspace-title').fill('还记得那阵风');await body.fill(authored);
  assert.equal(await page.locator('#story-workspace-title').inputValue(),'还记得那阵风','chapter wording never automatically replaces a custom title');
  await page.locator('.story-opening-title-use').click();
  assert.equal(await page.locator('#story-workspace-title').inputValue(),title);
  assert.equal(await body.inputValue(),authored,'adopting the opening preserves the exact chapter wording');
  await page.locator('#story-workspace-title').dispatchEvent('compositionstart');
  assert.equal(await page.locator('#story-local-save').isDisabled(),true);
  await page.locator('#story-workspace-title').dispatchEvent('compositionend');
  await page.locator('#story-local-save').click();
  await page.waitForFunction(()=>/草稿已保存|draft saved/i.test(document.querySelector('#story-local-editor-status').textContent));
  assert.equal(saveBodies.length,0,'private draft save never publishes a story');
  if(interruption){
    firstSave=false; // Let the actual access check and the retry reach the UI.
    const sourceLoss=interruption==='source';
    const conflict=interruption==='conflict';
    const change=async scenario=>assert.equal((await rpc({command:'mutate',scenario})).ok,true);
    const updated=authored+'\n再补上回家路上的一段。';
    const olderTab=authored+'\n这一句只留在原来的编辑窗口。';
    if(conflict){
      const second=await context.newPage();
      second.on('pageerror',error=>errors.push(error.message));
      await second.goto('https://photohouse.test/ui');
      await second.locator('#story-local-resume').click();
      const otherBody=second.locator('#story-chapter-editor textarea[maxlength="6000"]').first();
      assert.equal(await otherBody.inputValue(),authored);
      await otherBody.fill(updated);
      await second.locator('#story-local-save').click();
      await second.waitForFunction(()=>/草稿已保存/.test(document.querySelector('#story-local-editor-status').textContent));
      await second.close();
      await page.setViewportSize({width:390,height:844});
      await page.evaluate(()=>{document.documentElement.style.fontSize='150%';});
    }
    await body.fill(conflict?olderTab:updated);
    await page.locator('#story-guide-next').click();
    await page.locator('#story-workspace[data-guide-step="review"]').waitFor();
    if(conflict){
      await page.locator('#story-save-memory').click();
      const status=page.locator('#story-guide-status');
      await page.locator('#story-guide-status[data-recovery]').waitFor({timeout:5000});
      await checkCounts(0);
      assert.equal(saveBodies.length,0);
      assert.equal(await body.isEnabled(),true,'no dispatch means no pending request to freeze');
      assert.equal(await body.inputValue(),olderTab);
      assert.equal((await deviceDraft()).chapters[0].narration,updated);
      assert.match(await status.innerText(),/草稿已变更/);
      assert(await status.evaluate(node=>{
        const box=node.getBoundingClientRect();
        return box.top>=0&&box.bottom<=innerHeight&&node.scrollWidth<=node.clientWidth;
      }));
      await page.screenshot({path:path.join(artifacts,'conflict.png')});
      await page.setViewportSize({width:1200,height:900});
      await page.evaluate(()=>{document.documentElement.style.fontSize='100%';window.__setStoryWorkspaceTestLanguage('en');});
      await page.locator('#story-save-memory').click();
      await page.waitForFunction(()=>document.querySelector('#story-guide-status').textContent.includes('Check draft again'),null,{timeout:5000});
      assert.equal(saveBodies.length,0);
      await page.screenshot({path:path.join(artifacts,'conflict-en.png')});
      await page.locator('#story-guide-back').click();
      assert.equal(await body.inputValue(),olderTab);
      await page.locator('#story-workspace-close').click();
      await page.locator('#story-local-retry').click();
      await page.locator('#story-local-retry').waitFor({state:'hidden'});
      await page.locator('#story-local-resume').click();
      await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
      assert.equal(await body.inputValue(),updated);
      assert.equal(await page.locator('#story-local-reviewed').isChecked(),false);
      assert.equal(await page.locator('#story-save-memory').isDisabled(),true);
      await page.locator('#story-local-reviewed').check();
      await page.locator('#story-guide-next').click();
    }else{
      await change(sourceLoss?'withdraw-story-frame':'expire-sessions');
      await page.locator('#story-save-memory').click();
      // These errors intentionally share the same public response. Do not
      // disclose whether a missing photo is in another library.
      const denied=await waitForRecorded(item=>item.method==='POST'&&item.path.startsWith('/memory-stories?')&&item.status,'story save');
      assert.equal(denied.status,401);
      await page.locator('#story-workspace').waitFor({state:'hidden'});
      assert.equal(await body.count(),0,'clear editor prose even if only one frame is revoked');
      assert.equal(await page.locator('#story-workspace-title').inputValue(),'');
      await checkCounts(0);
      if(sourceLoss){
        await page.reload();
        await page.locator('#story-local-resume').click();
        const refusal=await waitForRecorded(item=>item.status===401&&item.path.startsWith('/story-workspace/preview'),'fresh whole-story refusal');
        assert.equal(JSON.parse(refusal.body).asset_ids,'101,102');
        await page.locator('#story-local-draft').waitFor({state:'hidden'});
        assert.equal(await body.count(),0);
        assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false);
        await checkCounts(0);
        await change('restore-story-frame');
        await page.reload();
      }else{
        await page.locator('#auth').waitFor();
        await login();
      }
      await page.locator('#story-local-resume').click();
      await page.locator('#story-workspace').waitFor();
      const preview=requests.filter(item=>item.method==='POST'&&item.path.startsWith('/story-workspace/preview')).at(-1);
      assert.equal(preview.status,200);
      assert.equal(JSON.parse(preview.body).asset_ids,'101,102','both frames must be authorized together');
      assert.equal(await body.inputValue(),updated);
      assert.equal(await page.locator('#story-workspace-title').inputValue(),title);
      assert.equal(saveBodies.length,1,'restoration never sends the pending save');
      await checkCounts(0);
      assert.equal(await body.isDisabled(),true,'keep the recovery request frozen across a session reset');
    }
    const expectedRequests=conflict?1:2;
    await page.locator('#story-save-memory').click();
    await page.waitForFunction(()=>/已保存到|saved in this library/i.test(document.querySelector('#story-workspace-status').textContent),null,{timeout:6000});
    assert.equal(saveBodies.length,expectedRequests);
    if(!conflict)assert.equal(saveBodies[1],saveBodies[0],'explicit save must keep its exact identity');
    await checkCounts(1);
    await page.locator('#story-workspace-close').click();
    await page.reload();
    await page.locator('.saved-memory-cover').click();
    await page.locator('#story-reader').waitFor();
    assert.equal(await page.locator('#story-reader-memory-title').textContent(),title);
    assert.equal(await page.locator('#story-reader-text').textContent(),updated);
    assert.deepEqual(await page.locator('.story-reader-frame').evaluateAll(nodes=>nodes.map(node=>node.dataset.assetId)),['101','102']);
    assert.equal(await page.locator('#story-local-resume').isVisible(),false);
    assert.equal(saveBodies.length,expectedRequests);
    await checkCounts(1);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await page.waitForFunction(()=>document.querySelector('#story-reader-stage img')?.naturalWidth>0,null,{timeout:5000});
    await page.screenshot({path:path.join(artifacts,'recovered.png')});
    pass('Interrupted by '+interruption+'. Explicit recovery preserved author edits and both frames in one reopened revision.');
    return;
  }
  await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false,'no automatic restore');
  assert.equal((await page.locator('#story-local-draft').textContent()).includes(authored),false,'shelf never previews private prose');
  const previousPreviews=count('POST',/^\/story-workspace\/preview(?:\?|$)/);
  await page.locator('#story-local-resume').click();await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  assert.equal(await body.inputValue(),authored);assert.equal(await page.locator('#story-workspace-title').inputValue(),title);
  await page.locator('.story-opening-title-text').waitFor({state:'visible'});
  assert.equal(await page.locator('.story-opening-title-text').textContent(),title,'resumed authored wording retains the local option');
  assert.equal(count('POST',/^\/story-workspace\/preview(?:\?|$)/),previousPreviews+1,'resume obtains fresh whole-selection evidence');
  assert.equal(await page.locator('#story-save-memory').isDisabled(),true,'restored content requires renewed review');
  assert.equal(await page.locator('#story-local-reviewed').isChecked(),false);
  pass('Explicit encrypted draft survives reload with exact wording and fresh references');

  // The same browser slot cannot be restored into another account identity.
  await page.evaluate(()=>{window.__storyWorkspaceTest.clear();window.__setStoryWorkspaceTestAccount('other-account');window.__storyWorkspaceTest.setItems([]);});
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#story-local-resume').isVisible(),false,'another account has no draft affordance');
  assert.equal(await body.count(),0,'scope teardown removes private prose');
  await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});

  denyPreview=true;await page.locator('#story-local-resume').click();
  await waitForRecorded(item=>item.status===403&&item.path.startsWith('/story-workspace/preview'),'revoked preview');
  await page.locator('#story-local-draft').waitFor({state:'hidden'});
  assert.equal(await page.locator('#story-workspace').evaluate(node=>node.open),false,'revoked media cannot restore cached prose');
  denyPreview=false;await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});
  pass('Account and revoked-selection guards preserve storage without revealing stale prose');
  stripEvidence=true;await page.locator('#story-local-resume').click();
  await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  assert.equal(await body.inputValue(),authored,'changed sources keep exact original wording');
  assert.equal(await page.locator('#story-chapter-editor .story-reference-list article').count(),0,'withdrawn references are not revived');
  assert.equal(await page.locator('#story-save-memory').isDisabled(),true);
  stripEvidence=false;await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});
  pass('Changed evidence is rebuilt while wording survives and publication requires review');


  await page.locator('#story-local-resume').click();await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  const latestWords=authored+'\n保存草稿后又补充的一句话。';await body.fill(latestWords);
  assert.match(await page.locator('#story-local-editor-status').textContent(),/还有改动|Changes are not/);
  await page.locator('#story-local-reviewed').check();
  await page.locator('#story-guide-next').click();await page.locator('#story-workspace[data-guide-step="review"]').waitFor();
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/尚未确认|not confirmed|could not finish|未能完成/i.test(document.querySelector('#story-workspace-status')?.textContent||''));
  assert.equal(saveBodies.length,1);
  const frozen=saveBodies[0];
  await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});
  assert.equal(await page.locator('#story-local-delete').isDisabled(),true,'uncertain recovery cannot be silently discarded');
  await page.locator('#story-local-resume').click();await page.locator('#story-workspace').waitFor({state:'visible'});
  assert.equal(saveBodies.length,1,'resume never submits an uncertain save automatically');
  assert.equal(await body.isDisabled(),true,'frozen save cannot be edited into another request');
  assert.equal(await body.inputValue(),latestWords,'durable pending journal keeps edits made after Save draft');
  // The guide normally reveals publication only on review. Recovery must expose retry immediately.
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/已保存|saved/i.test(document.querySelector('#story-workspace-status')?.textContent||''));
  assert.equal(saveBodies.length,2);assert.equal(saveBodies[1],frozen,'recovered publication uses byte-identical body and mutation UUID');
  assert.equal(saveResponses[0].id,saveResponses[1].id,'server replay identifies the same story');
  await page.locator('#story-workspace-close').click();
  await page.reload();await page.locator('#saved-memory-list .saved-memory-card').first().waitFor();
  assert.equal(await page.locator('#story-local-resume').isVisible(),false,'confirmed publication clears matching recovery');
  await page.locator('.saved-memory-cover').click();await page.locator('#story-reader').waitFor({state:'visible'});
  assert.equal(await page.locator('#story-reader-memory-title').textContent(),title,'the published story reopens from the saved shelf');
  assert.equal(await page.locator('#story-reader-title').textContent(),saveResponses[0].chapters[0].title,'reopened chapter keeps its saved chapter title');
  assert.equal(await page.locator('#story-reader-text').textContent(),latestWords,'reopened chapter keeps the exact reviewed wording');
  assert.deepEqual(await page.locator('#story-reader-frames .story-reader-frame').evaluateAll(nodes=>nodes.map(node=>node.dataset.assetId)),saveResponses[0].chapters[0].asset_ids.map(String),'reopened story keeps its saved frame order');
  await page.locator('#story-reader-close').click();
  pass('Lost publication response survives reload and retries the exact save without duplication');

  // New unrelated draft: explicit deletion only removes the local slot.
  await page.locator('#memory-guide').click();await page.locator('#story-selection input[value="101"]').check();
  await page.locator('#story-guide-next').click();await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  await body.fill('另一段还没有分享的回忆。');await page.locator('#story-local-save').click();
  await page.waitForFunction(()=>/草稿已保存|draft saved/i.test(document.querySelector('#story-local-editor-status').textContent));
  saveFailures=[503,409];
  await page.locator('#story-guide-next').click();await page.locator('#story-workspace[data-guide-step="review"]').waitFor();
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>/尚未确认|not confirmed|could not finish|未能完成/i.test(document.querySelector('#story-workspace-status')?.textContent||''));
  await page.reload();await page.locator('#story-local-resume').waitFor({state:'visible'});
  stripEvidence=true;await page.locator('#story-local-resume').click();await page.locator('#story-workspace').waitFor({state:'visible'});stripEvidence=false;
  await page.locator('#story-save-memory').click();
  await page.waitForFunction(()=>!document.querySelector('#story-local-save').disabled&&
    !document.querySelector('#story-local-review').hidden&&!document.querySelector('#story-local-reviewed').checked);
  const rejected=await deviceDraft();
  assert.equal(rejected.pending,null,'definitive rejection releases only the frozen request');
  assert.equal(rejected.selection_revision,'0'.repeat(64),'editable recovery keeps the fresh selection revision');
  assert.equal(await page.locator('#story-save-memory').isDisabled(),true,'definitive rejection requires fresh review');
  pass('A rejected recovered save retains fresh revision and requires renewed review');
  await page.locator('#story-workspace-close').click();
  await page.locator('#story-local-delete').click();await page.locator('#story-local-draft').waitFor({state:'hidden'});
  assert.equal(await page.locator('#saved-memory-list .saved-memory-card').count(),1);
  pass('Explicit deletion removes only the private draft and keeps the published story');

  // Render the restored-wording controls at narrow width in both languages.
  await page.locator('#memory-guide').click();await page.locator('#story-selection input[value="101"]').check();
  await page.locator('#story-guide-next').click();await page.locator('#story-workspace[data-guide-step="words"]').waitFor();
  await body.fill('稍后继续。');await page.setViewportSize({width:390,height:844});
  for(const language of ['zh','en']){
    await page.evaluate(language=>window.__setStoryWorkspaceTestLanguage(language),language);
    await page.evaluate(()=>{for(const node of document.querySelectorAll('#story-workspace *')){const size=parseFloat(getComputedStyle(node).fontSize);if(!node.dataset.draftScale){node.style.fontSize=(size*1.5)+'px';node.dataset.draftScale='1';}}});
    await page.locator('#story-local-save').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(artifacts,'story-private-draft-390-'+language+'.png')});
    const overflow=await page.locator('#story-workspace').evaluate(root=>{const right=root.getBoundingClientRect().right;return [...root.querySelectorAll('*')].filter(node=>node.getBoundingClientRect().right>right+1).map(node=>({id:node.id,tag:node.tagName,cls:node.className,width:node.getBoundingClientRect().width})).slice(0,12);});
    assert.deepEqual(overflow,[],'narrow dialog fits '+language);
    const dimensions=await page.locator('#story-workspace').evaluate(node=>({scroll:node.scrollWidth,client:node.clientWidth}));
    if(dimensions.scroll>dimensions.client)console.log('OVERFLOW',await page.locator('#story-workspace').evaluate(root=>[...root.querySelectorAll('*')].filter(node=>node.scrollWidth>node.clientWidth&&node.getClientRects().length).map(node=>({tag:node.tagName,id:node.id,cls:node.className,scroll:node.scrollWidth,client:node.clientWidth,width:node.getBoundingClientRect().width,overflow:getComputedStyle(node).overflowX})).slice(0,25)));
    assert(dimensions.scroll<=dimensions.client,'dialog scroll width '+language+' '+JSON.stringify(dimensions));
    assert(await page.locator('#story-local-save').evaluate(node=>node.getBoundingClientRect().height>=48),'touch target '+language);
    await page.screenshot({path:path.join(artifacts,'story-private-draft-390-'+language+'.png')});
  }
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  pass('Chinese and English device-draft controls fit a narrow screen');
})().finally(async()=>{
  try { await context?.close(); await browser?.close(); }
  finally {
    if (bridge.exitCode===null && bridge.signalCode===null) {
      const exited=new Promise(resolve=>bridge.once('exit',resolve));
      bridge.stdin.end();
      const deadline=setTimeout(()=>bridge.kill(),7000);
      try { await exited; } finally { clearTimeout(deadline); }
    }
  }
});
const watchdog=setTimeout(()=>{console.error('FAIL story draft journey timed out');bridge.kill();process.exit(1);},150000);
testRun.then(()=>{clearTimeout(watchdog);},error=>{clearTimeout(watchdog);console.error(error);process.exitCode=1;});
