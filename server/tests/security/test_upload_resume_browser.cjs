/* Touch-size Web UI -> real ASGI sessions and generated media, without a listener.
 * --large adds a 129 MiB transfer. --webkit uses a preinstalled WebKit build.
 * --boundary hashes all 16 GiB of a generated, memory-bounded virtual file and
 * tests the final range against a simulated near-complete server receipt. */
'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createInterface}=require('node:readline');
const webkit=process.argv.includes('--webkit');
const engine=require(process.env.PLAYWRIGHT_MODULE||'playwright')[webkit?'webkit':'chromium'];
const root=path.resolve(__dirname,'../..'),origin='https://photohouse.test';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'photohouse-resume-'));
const artifacts=process.env.PH_BROWSER_ARTIFACTS;
if(artifacts)fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),
  [path.join(__dirname,'upload_preparation_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','inherit']});
const pending=new Map();
let next=0,stopped=false;
const ready=new Promise((resolve,reject)=>pending.set(0,{resolve,reject}));
createInterface({input:bridge.stdout}).on('line',line=>{
  const msg=JSON.parse(line),id=msg.ready?0:msg.id;
  pending.get(id).resolve(msg);pending.delete(id);
});
bridge.on('exit',()=>{
  stopped=true;
  for(const item of pending.values())item.reject(new Error('Bridge exited'));
});
function rpc(body){
  return new Promise((resolve,reject)=>{
    if(stopped)throw new Error('Bridge unavailable');
    const id=++next;
    pending.set(id,{resolve,reject});
    bridge.stdin.write(JSON.stringify({...body,id})+'\n');
  });
}

const MiB=1024*1024,chunk=4*MiB,limit=16*1024*MiB;
const errors=[],outside=[],creates=[],puts=[],completions=[],transferWrites=[],stopLookups=[];
let busy=false,dropPut=false,dropComplete=false,boundary=null;
let missedCreate=null,holdPut=null;
let oldLookupServer=false,dropDelete=false;
let resumedPhase=null,confirmingPhase=null;
let createLegacy=false;
let wrongCentre=false,holdTotals=null;
const expectStatus=(page,pattern)=>page.locator('#web-upload-status').filter({hasText:pattern}).waitFor();
// Isolated WebKit interception can drop Set-Cookie even on a successful
// test login. Model that context's cookie jar in the pipe, never a real token.
const testSessions=new WeakMap();
async function intercept(route){
  const req=route.request(),url=new URL(req.url()),method=req.method(),pathname=url.pathname;
  if(url.origin!==origin){outside.push(url.origin);return route.abort();}
  const headers=await req.allHeaders();
  delete headers['content-length'];
  headers['sec-fetch-site']||='same-origin';
  const context=req.frame().page().context();
  if(webkit&&!headers.cookie&&testSessions.has(context))headers.cookie=testSessions.get(context);
  const raw=req.postDataBuffer()||Buffer.alloc(0);
  const failure=status=>route.fulfill({status,contentType:'application/json',body:'{}'});
  const sessionBody=pathname==='/upload-sessions'?req.postDataJSON():null;
  const lookup=sessionBody&&Object.hasOwn(sessionBody,'find_existing_for_stop');
  if(lookup){
    stopLookups.push(sessionBody);
    if(oldLookupServer){oldLookupServer=false;return failure(400);}
  }else if(pathname.startsWith('/upload-sessions')&&['POST','PUT','DELETE'].includes(method)){
    transferWrites.push({method,pathname,create:sessionBody});
  }
  if(sessionBody&&!lookup&&missedCreate==='before-server'){
    missedCreate=null;
    return failure(503);
  }
  if(boundary&&pathname.startsWith('/upload-sessions')){
    const item={upload_id:'b'.repeat(32),offset:limit-chunk,chunk_bytes:chunk,bytes:limit,state:'uploading',asset_id:null,
      destination_library_id:'family-a'};
    if(pathname==='/upload-sessions')boundary.body=req.postDataJSON();
    else if(method==='PUT'){
      boundary.offset=headers['upload-offset'];boundary.length=raw.length;item.offset=limit;
    }else if(pathname.endsWith('/complete')){
      assert.deepEqual(req.postDataJSON(),{review_library_id:'family-a'});
      Object.assign(item,{offset:limit,state:'complete',asset_id:'99999',approval_state:'awaiting_review'});
    }
    return route.fulfill({status:200,json:item});
  }
  if(busy&&method==='PUT'){busy=false;return failure(429);}
  if(dropComplete&&method==='PUT'&&!resumedPhase){
    const page=req.frame().page();
    resumedPhase=await page.locator('#web-upload-phase').innerText();
    await screenshot(page,'confirmed-offset');
  }
  if(dropComplete&&pathname.endsWith('/complete')){
    confirmingPhase=await req.frame().page().locator('#web-upload-phase').innerText();
  }
  let input=raw;
  if(createLegacy&&sessionBody&&!lookup){
    createLegacy=false;
    const legacy=req.postDataJSON();
    delete legacy.review_library_id;
    input=Buffer.from(JSON.stringify(legacy));
  }
  const response=await rpc({method,path:pathname+url.search,headers,body:input.toString('base64')});
  if(holdTotals&&pathname==='/uploads'&&url.searchParams.has('centre_for')){
    const paused=holdTotals;
    holdTotals=null;
    await paused;
  }
  if(webkit&&response.headers['set-cookie']){
    const cookie=response.headers['set-cookie'];
    const prefix=/^(__Host-ph_session=[A-Za-z0-9_-]{43});/.exec(cookie);
    if(pathname==='/auth/login'&&response.status===200){
      assert.ok(prefix&&/; HttpOnly/i.test(cookie)&&/; Secure/i.test(cookie)&&
        /; SameSite=strict/i.test(cookie)&&/; Path=\//i.test(cookie));
      testSessions.set(context,prefix[1]);
    }else if(/Max-Age=0/i.test(cookie))testSessions.delete(context);
  }
  const output={...response.headers};
  delete output['content-length'];delete output['content-encoding'];
  const body=Buffer.from(response.body,'base64');
  if(wrongCentre&&pathname==='/uploads'&&url.searchParams.has('centre_for')){
    wrongCentre=false;
    return route.fulfill({status:200,json:{...JSON.parse(body),library_id:'other-library',approved:86753}});
  }
  if(pathname.startsWith('/upload-sessions')&&response.status<300){
    const result=JSON.parse(body.toString());
    if(sessionBody&&!lookup){
      creates.push({body:sessionBody,result});
      if(missedCreate==='after-commit'){missedCreate=null;return failure(503);}
    }
    if(method==='PUT'){
      puts.push([Number(headers['upload-offset']),raw.length]);
      if(dropPut){dropPut=false;return failure(503);}
      if(holdPut){
        const release=holdPut;
        holdPut=null;
        await release;
      }
    }
    if(pathname.endsWith('/complete')){
      completions.push(result.asset_id);
      if(dropComplete){dropComplete=false;return failure(503);}
    }
    if(method==='DELETE'&&dropDelete){dropDelete=false;return failure(503);}
  }
  return route.fulfill({status:response.status,headers:output,body});
}
async function uploadPage(context,login=false){
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/ui');
  if(login){
    await page.locator('#phone').fill('+12025550102');
    await page.locator('#password').fill('Synthetic family passphrase!');
    await page.locator('#auth-submit').click();
  }
  await page.locator('#my-uploads-open').click({timeout:9000}).catch(async error=>{
    console.error('Gallery unavailable',errors,await page.locator('#status').textContent());
    throw error;
  });
  await page.locator('#web-upload-upload').waitFor();
  return page;
}
async function choose(page,file){
  await page.locator('#web-upload-file').setInputFiles(file);
  await page.locator('#web-upload-send:enabled').waitFor();
}
async function send(page){await page.locator('#web-upload-send').click();}
async function checkUnconfirmedStop(page,photo,scenario){
  const arrived=scenario!=='never-arrived';
  const unfinished=page.locator('#upload-unfinished');
  await unfinished.waitFor();
  const baseline=Number(await unfinished.textContent());
  const transactions=creates.length;
  missedCreate=arrived?'after-commit':'before-server';
  await choose(page,{name:`stop-${scenario}.jpg`,mimeType:'image/jpeg',buffer:photo});
  await send(page);
  await expectStatus(page,/上传中断|Upload interrupted/);
  await unfinished.filter({hasText:new RegExp(`^${baseline+(arrived?1:0)}$`)}).waitFor();
  const original=transferWrites.at(-1).create;
  assert.ok(original);
  assert.equal(creates.length,transactions+(arrived?1:0));
  const pointers=()=>page.evaluate(()=>localStorage.getItem('photohouse.upload.v1'));
  const saved=await pointers();
  assert.ok(JSON.parse(saved).some(row=>row.requestId===original.request_id));

  const writes=transferWrites.length,lookups=stopLookups.length;
  const stop=page.locator('#web-upload-cancel');
  dropDelete=scenario==='lost-stop-reply';
  await stop.click();
  if(arrived){
    const expected={method:'DELETE',pathname:'/upload-sessions/'+creates[transactions].result.upload_id,create:null};
    const expectedWrites=[expected];
    if(scenario==='lost-stop-reply'){
      await expectStatus(page,/暂时无法确认是否已停止|The stop could not be confirmed/);
      assert.equal(await pointers(),saved);
      await unfinished.filter({hasText:new RegExp(`^${baseline}$`)}).waitFor();
      await stop.click();
      expectedWrites.push(expected);
    }
    await expectStatus(page,/已停止本批上传|Batch stopped/);
    assert.deepEqual(stopLookups.slice(lookups),[{find_existing_for_stop:original}]);
    assert.deepEqual(transferWrites.slice(writes),expectedWrites,'Stop must only cancel the exact recovered ID');
    assert.equal(creates.length,transactions+1);
    await unfinished.filter({hasText:new RegExp(`^${baseline}$`)}).waitFor();
    assert.ok(!JSON.parse(await pointers()||'[]').some(row=>row.requestId===original.request_id));
    if(scenario==='committed'){
      // The test restored a pointer for a different, already received movie.
      // A local pointer alone cannot establish that the server needs more bytes.
      assert.equal(baseline,0);
      const hint=page.locator('#web-upload-recovery');
      for(let lang=0;lang<2;lang++){
        const chinese=await page.locator('html').getAttribute('lang')==='zh-CN';
        await hint.filter({hasText:chinese?/此浏览器保留了上次上传的记录/:/This browser remembers an earlier upload/}).waitFor();
        assert.doesNotMatch(await hint.innerText(),/尚未完成|Unfinished/);
        assert.doesNotMatch(await page.locator('#my-uploads-open').innerText(),/待续传|Resume/);
        await screenshot(page,lang?'stop-status-alternate':'stop-recovered-session');
        // With no pending batch, the locale refresh reauthorizes the gallery
        // and discards old receipt DOM. Reopen only after the same check as
        // the upload-history fixture.
        await page.locator('#language').click();
        await page.waitForFunction(priorZh=>(document.documentElement.lang==='zh-CN')!==priorZh&&
          !document.querySelector('#my-uploads-panel').open&&
          !document.querySelector('#my-uploads-open').hidden&&
          document.querySelectorAll('#grid .asset').length>0&&document.querySelector('#status').textContent==='',chinese);
        await page.locator('#my-uploads-open').click();
        await unfinished.filter({hasText:/^0$/}).waitFor();
      }
      assert.deepEqual(transferWrites.slice(writes),expectedWrites);
    }
    return;
  }
  const chinese=/暂时无法确认这次上传是否已停止/,english=/couldn’t confirm that the upload session was stopped/;
  const unconfirmed=new RegExp(`${chinese.source}|${english.source}`);
  await expectStatus(page,unconfirmed);
  assert.deepEqual(stopLookups.slice(lookups),[{find_existing_for_stop:original}]);
  const wasEnglish=english.test(await page.locator('#web-upload-status').textContent());
  await page.locator('#language').click();
  await expectStatus(page,wasEnglish?chinese:english);
  oldLookupServer=true;
  await stop.click();
  await expectStatus(page,unconfirmed);
  assert.deepEqual(stopLookups.slice(lookups),Array(2).fill({find_existing_for_stop:original}));
  assert.equal(transferWrites.length,writes,'A miss or older server must never create, send or delete a session');
  assert.equal(await pointers(),saved);
  await screenshot(page,'stop-before-server');

  // The user may later decide to send the file after all. Stop itself
  // never uses this potentially creating request to resolve uncertainty.
  dropPut=true;
  await send(page);
  await expectStatus(page,/上传中断|Upload interrupted/);
  assert.deepEqual(transferWrites[writes].create,original,'explicit Resume must use the original request identity');
  await stop.click();
  await expectStatus(page,/已停止本批上传|Batch stopped/);
  assert.equal(transferWrites.at(-1).method,'DELETE');
  await unfinished.filter({hasText:new RegExp(`^${baseline}$`)}).waitFor();
  assert.ok(!JSON.parse(await pointers()||'[]').some(row=>row.requestId===original.request_id));
}
async function checkOpenDuringUpload(page,photo,video){
  const receipt=page.locator('#my-uploads-list .receipt-card button').filter({hasText:/^(Open|打开)$/}).first();
  await receipt.waitFor();
  const asset=await receipt.evaluate(node=>node.closest('.receipt-card').dataset.asset);
  const queue=[{name:'Keep-queued.jpg',mimeType:'image/jpeg',buffer:photo},
    {name:'Keep-queued.MOV',mimeType:'video/quicktime',buffer:video}];
  await choose(page,queue);
  const priorCreates=creates.length,priorCompletions=completions.length;
  let releasePut;
  holdPut=new Promise(resolve=>{releasePut=resolve;});
  try{
    await Promise.all([page.waitForRequest(request=>request.method()==='PUT'&&
      new URL(request.url()).pathname.startsWith('/upload-sessions/')),send(page)]);
    const [details]=await Promise.all([page.waitForResponse(response=>
      new URL(response.url()).pathname===`/assets/detail/${asset}`),receipt.click()]);
    assert.equal(details.status(),200);
    assert.equal(new URL(details.url()).searchParams.get('library'),'family-a');
    const viewer=page.locator('#viewer[open]');
    await viewer.waitFor();
    if(artifacts)await viewer.screenshot({path:path.join(artifacts,'receipt-during-upload.png')});
    await viewer.locator('#close-viewer').click();
    assert.equal(await page.locator('#web-upload-queue-files li').count(),2);
    assert.ok(await page.locator('#web-upload-pause').isVisible());
  }finally{releasePut();}
  await expectStatus(page,/已收到 2|2 received/);
  const sent=creates.slice(priorCreates);
  assert.deepEqual(sent.map(item=>item.body.filename),queue.map(file=>file.name));
  assert.ok(sent.every(item=>item.body.review_library_id==='family-a'));
  assert.equal(new Set(completions.slice(priorCompletions)).size,2);
}
async function screenshot(page,name){
  const form=page.locator('#web-upload-upload');
  await form.evaluate(el=>{
    el.scrollIntoView({block:'start'});
    window.scrollBy(0,-document.querySelector('.memory-navigation').getBoundingClientRect().bottom-12);
  });
  assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth&&document.documentElement.scrollWidth<=innerWidth));
  if(artifacts)await page.screenshot({path:path.join(artifacts,name+'.png')});
}
async function checkScreenChoice(page){
  const toggle=page.locator('#web-upload-keep-on'),help=page.locator('#web-upload-screen-help');
  assert.equal(await toggle.isChecked(),false);
  assert.deepEqual(await page.evaluate(()=>powerTest.requests),[],'user opts in every time');
  await toggle.check();
  await help.filter({hasText:/已开启|Screen stays on/}).waitFor();
  await screenshot(page,'awake');
  await toggle.uncheck();
  assert.equal(await page.evaluate(()=>powerTest.released),1);
  await toggle.check();
  await page.evaluate(()=>powerTest.last.release());
  await help.filter({hasText:/已恢复|can sleep again/}).waitFor();
  assert.ok(!await toggle.isChecked());
  await page.evaluate(()=>{
    const native=setTimeout;
    window.setTimeout=function(callback,ms,...args){
      if(ms===1800000){powerTest.expire=callback;window.setTimeout=native;}
      return native(callback,ms,...args);
    };
  });
  await toggle.check();
  await page.evaluate(()=>powerTest.expire());
  assert.ok(!await toggle.isChecked());
  assert.equal(await page.evaluate(()=>powerTest.released),3);
  await page.evaluate(()=>{powerTest.deny=true;});
  await toggle.click();
  await help.filter({hasText:/未能保持|couldn’t keep/}).waitFor();
  assert.ok(!await toggle.isChecked());
  await page.evaluate(()=>{powerTest.deny=false;});
  await toggle.check();
  await page.locator('#my-uploads-panel > summary').click();
  await page.waitForFunction(()=>powerTest.released===4);
  await page.locator('#my-uploads-open').click();
  await toggle.waitFor();
  assert.ok(!await toggle.isChecked(),'reopening never renews a screen request');
  await page.evaluate(()=>{powerTest.wait=true;});
  await toggle.check();
  await help.filter({hasText:/正在请求|Asking/}).waitFor();
}
async function virtualFile(page,size){
  await page.evaluate(size=>{
    // A stable virtual File avoids allocating or writing a multi-GiB fixture.
    const picker=document.getElementById('web-upload-file');
    const part=new Blob([new Uint8Array(1024*1024)]);
    const file={name:'boundary.mov',size,slice(start,end){
      if(!Number.isSafeInteger(end)||end>size||end-start>4*part.size)throw new Error('Unbounded slice');
      if(end-start===part.size){window.checkedBytes+=part.size;return part;}
      return new Blob([new Uint8Array(end-start)]);
    }};
    window.checkedBytes=0;
    Object.defineProperty(picker,'files',{value:[file],configurable:true});
    picker.dispatchEvent(new Event('change'));
  },size);
}
async function runBoundary(page){
  await virtualFile(page,limit+1);
  assert.ok(await page.locator('#web-upload-send').isDisabled());
  await page.locator('#web-upload-skipped').filter({hasText:/超过|size limit/}).waitFor();
  await virtualFile(page,limit);
  assert.ok(await page.locator('#web-upload-send').isEnabled());
  if(!process.argv.includes('--boundary'))return;
  boundary={};
  const expected=createHash('sha256'),zeros=Buffer.alloc(chunk);
  for(let i=0;i<limit;i+=chunk)expected.update(zeros);
  const start=Date.now();
  await send(page);
  await page.locator('#web-upload-status').filter({hasText:/已收到 1|1 received/}).waitFor({timeout:360000});
  assert.equal(await page.evaluate(()=>window.checkedBytes),limit);
  assert.equal(boundary.body.bytes,limit);
  assert.equal(boundary.body.review_library_id,'family-a');
  assert.equal(boundary.body.sha256,expected.digest('hex'));
  assert.equal(boundary.offset,String(limit-chunk));
  assert.equal(boundary.length,chunk);
  console.log('PASS 16 GiB incremental digest and simulated final range in',Date.now()-start,'ms');
}
(async()=>{
  let browser;
  try{
    const seed=await ready;
    browser=await engine.launch({headless:true,executablePath:process.env.PH_BROWSER_EXECUTABLE||undefined,
      args:webkit?[]:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
      deviceScaleFactor:1,serviceWorkers:'block'});
    await context.route('**/*',route=>intercept(route).catch(error=>{errors.push(error.message);return route.abort().catch(()=>{});}));
    await context.addInitScript(()=>{
      // Simulate the device. This suite must never keep the host display awake.
      const power=window.powerTest={requests:[],released:0};
      Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{async request(kind){
        power.requests.push(kind);
        if(power.deny)throw new DOMException('Declined','NotAllowedError');
        if(power.wait)await new Promise(resolve=>power.grant=resolve);
        const sentinel=power.last=new EventTarget();
        sentinel.released=false;
        sentinel.release=async()=>{
          if(sentinel.released)throw new Error('Double release');
          sentinel.released=true;power.released++;
          sentinel.dispatchEvent(new Event('release'));
        };
        return sentinel;
      }}});
      // Hold a single local slice, as when the phone is waiting for the
      // original to download. A pending read must not disable Pause forever.
      const read=Blob.prototype.arrayBuffer,readFile=FileReader.prototype.readAsArrayBuffer;
      const abort=FileReader.prototype.abort;
      window.maxRead=0;
      const hold=blob=>{
        window.maxRead=Math.max(window.maxRead,blob.size);
        if(blob.size>4*1024*1024)throw new Error('Whole-file buffer');
        if(!window.holdSlice||blob.size!==1024*1024)return false;
        window.holdSlice=false;
        window.waitingForSlice=true;
        return true;
      };
      Blob.prototype.arrayBuffer=function(){
        if(hold(this))return new Promise(()=>{});
        return read.call(this);
      };
      let deferred=null;
      FileReader.prototype.readAsArrayBuffer=function(blob){
        if(hold(blob)){
          deferred=this;
          window.deliverSlice=()=>{deferred=null;readFile.call(this,blob);};
          return;
        }
        return readFile.call(this,blob);
      };
      FileReader.prototype.abort=function(){
        if(this===deferred){window.sliceAborted=true;deferred=null;}
        return abort.call(this);
      };
    });
    let page=await uploadPage(context,true);
    const movie=path.join(temp,'Family-review.MOV');
    const video=fs.readFileSync(path.join(__dirname,'fixtures','home-video.mp4'));
    video.write('qt  ',8);
    const pad=(process.argv.includes('--large')?129:8)*MiB,box=Buffer.alloc(8);
    box.writeUInt32BE(pad);box.write('free',4);
    fs.writeFileSync(movie,Buffer.concat([video,box]));
    fs.truncateSync(movie,video.length+pad);
    const digest=createHash('sha256');
    for await(const bytes of fs.createReadStream(movie))digest.update(bytes);
    const expected=digest.digest('hex');
    await choose(page,movie);
    await screenshot(page,'selected-zh');
    assert.equal(creates.length,0);
    await page.evaluate(()=>{window.holdSlice=true;});
    await send(page);
    await page.waitForFunction(()=>window.waitingForSlice);
    assert.match(await page.locator('#web-upload-phase').innerText(),/本机已检查|Checked on this device/);
    assert.ok(await page.locator('#web-upload-choices').isHidden());
    assert.ok(await page.locator('#web-upload-queue-files').isHidden());
    assert.equal(await page.locator('#web-upload-upload progress:visible').count(),1);
    await screenshot(page,'checking-on-device');
    await checkScreenChoice(page);
    await page.locator('#web-upload-pause').click();
    await page.locator('#web-upload-send').waitFor({state:'visible',timeout:3000});
    await expectStatus(page,/上传已暂停|Upload paused/);
    assert.ok(await page.evaluate(()=>window.sliceAborted));
    await page.evaluate(()=>powerTest.grant());
    await page.waitForFunction(()=>powerTest.released===5);
    assert.deepEqual(await page.evaluate(()=>powerTest.requests),Array(6).fill('screen'));
    assert.ok(await page.locator('#web-upload-screen').isHidden());
    console.log('PASS explicit screen request, manual and system release, expiry, refusal, panel close and late permission after pause');
    assert.equal(creates.length,0,'a paused local check must not create a session');
    assert.equal(await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1')),null);
    busy=dropPut=true;
    await send(page);
    await expectStatus(page,/相册正忙|PhotoHouse is busy/);
    assert.equal(await page.evaluate(()=>powerTest.requests.length),6,'resuming does not opt back in');
    await expectStatus(page,/上传中断|Upload interrupted/);
    assert.equal(creates[0].body.sha256,expected);assert.equal(creates[0].body.kind,'video');
    assert.equal(creates[0].body.review_library_id,'family-a');
    assert.deepEqual(puts,[[0,chunk]]);
    const saved=await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1'));
    assert.equal(JSON.parse(saved).length,1);
    for(const secret of [seed.account_id,expected,'Family-review','family-a',creates[0].result.upload_id])assert(!saved.includes(secret));
    await page.close();
    page=await uploadPage(context);
    await page.locator('#web-upload-recovery').filter({hasText:/上次上传|earlier upload/}).waitFor();
    const centre=page.locator('#upload-centre');
    const remaining=page.locator('#upload-centre-remaining');
    await centre.locator('#upload-unfinished').filter({hasText:/^1$/}).waitFor();
    const progress=centre.locator('progress');
    assert.deepEqual(await progress.evaluate(el=>[el.value,el.max]),[chunk,video.length+pad],
      'a lost PUT reply must still show the offset held by the server after reopening');
    const left=((video.length+pad-chunk)/MiB).toFixed(1)+' MiB';
    assert.ok((await remaining.innerText()).includes(left));
    for(const secret of [expected,'Family-review',creates[0].result.upload_id])
      assert.ok(!(await centre.innerText()).includes(secret));
    if(artifacts)await centre.screenshot({path:path.join(artifacts,'centre-interrupted.png')});
    await page.evaluate(()=>{document.documentElement.style.zoom='150%';});
    assert.ok(await centre.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth));
    if(artifacts)await centre.screenshot({path:path.join(artifacts,'centre-enlarged.png')});
    await page.evaluate(()=>{document.documentElement.style.zoom='';});
    wrongCentre=true;
    await centre.locator('#my-uploads-refresh').click();
    await page.locator('#upload-centre-message').filter({hasText:/暂时无法|Can’t check/}).waitFor();
    assert.ok(await centre.locator('#upload-centre-counts').isHidden());
    assert.equal(await progress.count(),0);
    assert.doesNotMatch(await centre.textContent(),/86753|other-library/);
    await centre.locator('#my-uploads-refresh').click();
    await progress.waitFor();
    await screenshot(page,'recovery-zh');
    assert.match(await page.locator('#my-uploads-open').innerText(),/核对进度|Check status/);
    await choose(page,movie);
    assert.equal(creates.length,1,'reselecting the file must not send anything');
    dropComplete=true;
    await send(page);
    await page.locator('#web-upload-status').filter({hasText:/上传中断|Upload interrupted/}).waitFor({timeout:120000});
    assert.deepEqual(creates[0].body,creates[1].body);
    assert.equal(creates[1].result.offset,chunk);
    assert.equal(creates[1].result.upload_id,creates[0].result.upload_id);
    assert.match(resumedPhase,/(相册已收到|Received by PhotoHouse).*4\.0 MiB/);
    assert.match(confirmingPhase,/等待相册确认|Waiting for confirmation/);
    assert.equal(await page.evaluate(()=>window.maxRead),chunk);
    assert.equal(completions.length,1);
    await page.locator('#upload-unfinished').filter({hasText:/^0$/}).waitFor();
    assert.ok(await page.locator('#upload-centre-pending').isHidden());
    console.log('PASS server progress after lost PUT, wrong-library response refused, confirmed completion clears unfinished count');
    let position=0;
    for(const [offset,length] of puts){assert.equal(offset,position);assert.ok(length<=chunk);position+=length;}
    assert.equal(position,video.length+pad);
    const sent=puts.length;
    await page.close();
    page=await uploadPage(context);
    await page.evaluate(()=>{window.holdSlice=true;});
    await choose(page,movie);await send(page);
    await page.waitForFunction(()=>window.waitingForSlice);
    assert.equal(await page.evaluate(()=>powerTest.requests.length),0);
    await page.locator('#web-upload-keep-on').check();
    await page.evaluate(()=>window.deliverSlice());
    await expectStatus(page,/已收到 1|1 received/);
    assert.deepEqual(creates[0].body,creates[2].body);
    assert.equal(creates[2].result.asset_id,completions[0]);
    assert.equal(puts.length,sent);assert.equal(completions.length,1);
    assert.equal(await page.evaluate(()=>localStorage.getItem('photohouse.upload.v1')),null);
    assert.ok(await page.locator('#web-upload-phase').isHidden());
    assert.equal(await page.locator('#web-upload-phase').textContent(),'');
    assert.ok(await page.locator('#web-upload-choices').isVisible());
    assert.equal(await page.evaluate(()=>powerTest.released),1,'completed receipt releases the display');
    assert.ok(await page.locator('#web-upload-screen').isHidden());
    assert.ok(await page.evaluate(()=>window.maxRead<=4*1024*1024));
    console.log('PASS',engine.name(),position,'bytes,',sent,'PUTs, 429, reopen twice, one pending review receipt');
    await runBoundary(page);
    // A new recipient must see no other account's pending transfer. Changing
    // one byte under the same filename cannot borrow the old request or offset.
    boundary=null;
    await page.evaluate(value=>localStorage.setItem('photohouse.upload.v1',value),saved);
    await page.close();
    page=await uploadPage(context);
    await page.locator('#web-upload-recovery').filter({hasText:/上次上传|earlier upload/}).waitFor();
    const handle=fs.openSync(movie,'r+');
    try{fs.writeSync(handle,Buffer.from([1]),0,1,position-1);}finally{fs.closeSync(handle);}
    dropPut=true;
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'wakeLock',{value:undefined});
      window.holdSlice=true;
    });
    await choose(page,movie);await send(page);
    await page.waitForFunction(()=>window.waitingForSlice);
    assert.ok(await page.locator('#web-upload-screen').isHidden(),'unsupported devices still upload');
    await page.evaluate(()=>window.deliverSlice());
    await expectStatus(page,/上传中断|Upload interrupted/);
    assert.notEqual(creates.at(-1).body.request_id,creates[0].body.request_id);
    assert.equal(creates.at(-1).result.offset,0);
    await page.locator('#web-upload-cancel').click();
    await expectStatus(page,/已停止|Batch stopped/);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('photohouse.upload.v1')).length),1);
    // Recreate a pre-upgrade request on the same test server. No current
    // pointer may accept a response missing its selected library.
    const legacy={name:'Previous.mov',mimeType:'video/quicktime',buffer:video};
    const beforeLegacy=puts.length;
    createLegacy=true;
    await choose(page,legacy);await send(page);
    await expectStatus(page,/上传中断|Upload interrupted/);
    const original=creates.at(-1);
    assert.equal(original.result.destination_library_id,undefined);
    assert.equal(puts.length,beforeLegacy);
    // Model the old browser's exact opaque key, never an unscoped file name.
    const pointers=await page.evaluate(()=>JSON.parse(localStorage.getItem('photohouse.upload.v1')));
    const pointer=pointers.find(row=>row.requestId===original.body.request_id);
    assert.ok(pointer);
    pointer.key=createHash('sha256').update(JSON.stringify(
      [pointer.scope,legacy.name,'video',video.length,original.body.sha256])).digest('hex');
    await page.evaluate(rows=>localStorage.setItem('photohouse.upload.v1',JSON.stringify(rows)),pointers);
    await page.close();
    page=await uploadPage(context);
    await page.locator('#upload-centre-counts').waitFor();
    let releaseTotals;
    holdTotals=new Promise(resolve=>{releaseTotals=resolve;});
    await choose(page,legacy);await send(page);
    await expectStatus(page,/旧上传|older transfer/);
    assert.equal(puts.length,beforeLegacy);
    assert.equal(creates.at(-1).result.upload_id,original.result.upload_id);
    // Deliver a real centre response in the middle of a press. The whole
    // form used to move by 38px in narrow WebKit, losing this consent click.
    const resume=page.locator('#web-upload-send');
    await resume.evaluate(button=>button.scrollIntoView({block:'center'}));
    const rect=await resume.boundingBox(),point={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
    await page.mouse.move(point.x,point.y);
    await page.mouse.down();
    try{
      const response=page.waitForResponse(r=>new URL(r.url()).searchParams.has('centre_for'),{timeout:6000});
      releaseTotals();
      const totals=await response;
      assert.equal(totals.status(),200);
      await totals.finished();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.ok(await resume.evaluate((button,{x,y})=>button.contains(document.elementFromPoint(x,y)),point));
    }finally{await page.mouse.up();}
    await expectStatus(page,/已收到 1|1 received/);
    assert.equal(puts.length,beforeLegacy+1);
    assert.equal(creates.at(-1).result.upload_id,original.result.upload_id);
    console.log('PASS new pointer refuses unbound response, old transfer requires explicit resume, late totals preserve the press');
    const photo=fs.readFileSync(path.join(__dirname,'fixtures','home-8x8.jpg'));
    await checkUnconfirmedStop(page,photo,'committed');
    await checkUnconfirmedStop(page,photo,'lost-stop-reply');
    await checkUnconfirmedStop(page,photo,'never-arrived');
    console.log('PASS Stop recovers only an exact committed session, retries lost cancellation, and preserves uncertainty if absent or unsupported');
    await checkOpenDuringUpload(page,photo,video);
    console.log('PASS own approved receipt opens during a held upload and both queued files finish in the same library');
    await page.locator('#logout').click();
    await page.locator('#phone').fill('+12025550100');
    await page.locator('#password').fill('Synthetic family passphrase!');
    await page.locator('#auth-submit').click();
    await page.locator('#my-uploads-open').click();
    await page.locator('#my-uploads-list .receipt-card').first().waitFor();
    assert.ok(await page.locator('#web-upload-recovery').isHidden());
    await page.evaluate(()=>{
      const get=Storage.prototype.getItem;
      Storage.prototype.getItem=function(key){
        if(key==='photohouse.upload.v1')throw new DOMException('Denied','SecurityError');
        return get.call(this,key);
      };
    });
    await page.locator('#my-uploads-panel > summary').click();
    await page.locator('#my-uploads-open').click();
    await page.locator('#web-upload-recovery').filter({hasText:/无法在离开|can’t remember/}).waitFor();
    const small={name:'Portrait.png',mimeType:'image/png',buffer:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xaf0AAAAASUVORK5CYII=','base64')};
    await choose(page,small);dropPut=true;await send(page);
    await expectStatus(page,/上传中断|Upload interrupted/);
    const requestKey=creates.at(-1).body.request_id;
    await send(page);await expectStatus(page,/已收到 1|1 received/);
    assert.equal(creates.at(-1).body.request_id,requestKey);
    console.log('PASS changed content, stop, account isolation and in-tab recovery without storage');
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  }finally{
    await browser?.close();
    bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');
    fs.rmSync(temp,{force:true,recursive:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
