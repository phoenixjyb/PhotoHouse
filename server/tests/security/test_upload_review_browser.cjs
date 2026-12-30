/* Chromium -> real protected ASGI -> synthetic migrated DB, with no listener. */
'use strict';
const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../..');
const artifacts=process.env.PH_BROWSER_ARTIFACTS||fs.mkdtempSync(path.join(os.tmpdir(),'upload-review-browser-'));
fs.mkdirSync(artifacts,{recursive:true});
const bridge=spawn(process.env.PH_BROWSER_PYTHON||path.join(root,'.venv/bin/python'),[path.join(__dirname,'upload_review_browser_bridge.py')],{cwd:root,stdio:['pipe','pipe','pipe']});
let next=0;const pending=new Map(),ready=new Promise((resolve,reject)=>pending.set(0,{resolve,reject}));
bridge.stderr.on('data',v=>process.stderr.write(v));
createInterface({input:bridge.stdout}).on('line',line=>{
  const m=JSON.parse(line),id=m.ready?0:m.id;
  pending.get(id)?.resolve(m);pending.delete(id);
});
bridge.once('exit',()=>{
  for(const item of pending.values())item.reject(new Error('Review fixture exited'));
  pending.clear();
});
function rpc(m){return new Promise((resolve,reject)=>{
  if(bridge.exitCode!==null||bridge.signalCode)return reject(new Error('Review fixture offline'));
  const id=++next;pending.set(id,{resolve,reject});bridge.stdin.write(JSON.stringify({...m,id})+'\n');
});}
let loseApproval=false,posts=0;const approvals=[];const errors=[],outside=[],requests=[];
let loseRejection=false;const rejections=[];
let browser;
(async()=>{
  const seed=await ready;
  browser=await chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:1200,height:900},serviceWorkers:'block'});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!=='https://photohouse.test'){outside.push(url.origin);return route.abort();}
    const headers=await request.allHeaders();delete headers['content-length'];
    if(!headers['sec-fetch-site'])headers['sec-fetch-site']='same-origin';
    const result=await rpc({method:request.method(),path:url.pathname+url.search,headers,body:(request.postDataBuffer()||Buffer.alloc(0)).toString('base64')});
    requests.push([request.method(),url.pathname,result.status]);
    if(url.pathname.endsWith('/approve')){approvals.push({url:url.pathname,body:request.postDataJSON()});posts++;if(loseApproval){loseApproval=false;return route.abort();}}
    if(url.pathname.endsWith('/reject')){
      rejections.push({url:url.pathname,body:request.postDataJSON(),status:result.status});
      if(loseRejection){loseRejection=false;return route.abort();}
    }
    const outputHeaders={...result.headers};delete outputHeaders['content-length'];delete outputHeaders['content-encoding'];
    await route.fulfill({status:result.status,headers:outputHeaders,body:Buffer.from(result.body,'base64')});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://photohouse.test/ui');
  // Select the locale before sign-in so the restored catalogue and review
  // dialog refer to the same library name, even if the default changes.
  await page.locator('#phone').waitFor();
  if(await page.locator('html').getAttribute('lang')!=='en')await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en');
  await page.locator('#phone').fill('+12025550100');await page.locator('#password').fill('Synthetic family passphrase!');await page.locator('#auth-submit').click();
  await page.locator('#uploads-panel').waitFor({state:'visible'}).catch(async e=>{console.error(requests,await page.locator('#status').textContent());throw e;});
  await page.locator('#grid .asset').first().waitFor();
  assert.equal(await page.locator('#library-select').inputValue(),'family-a');
  assert.equal(await page.locator('#library-select option:checked').textContent(),'Family');
  // Leave the owner on a filtered, potentially non-first gallery page before approval. A
  // successful approval must return to normal page 1 so the newly assigned upload is visible.
  await page.locator('#search-text').fill('no matching synthetic memory');
  await page.locator('#story-search button.primary').click();
  await page.waitForFunction(()=>document.querySelectorAll('#grid .asset').length===0);
  await page.locator('#uploads-open').click();
  await page.locator('.upload-card').first().waitFor();assert.equal(await page.locator('.upload-card').count(),3);
  await page.waitForFunction(()=>[...document.querySelectorAll('.upload-card img')].filter(img=>img.naturalWidth>0).length===3);
  await page.locator('#uploads-panel').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(artifacts,'upload-inbox-desktop.png'),fullPage:true});
  await page.locator('.upload-card button.primary').first().click();await page.locator('#upload-review-dialog').waitFor({state:'visible'});
  assert.match(await page.locator('#upload-review-copy').textContent(),/Family/);
  await page.screenshot({path:path.join(artifacts,'upload-confirm-desktop.png')});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(artifacts,'upload-confirm-phone.png')});
  assert.equal(await page.evaluate(()=>{const r=document.querySelector('#upload-review-dialog').getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth;}),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  loseApproval=true;await page.locator('#upload-review-approve').click();
  await page.waitForFunction(()=>!document.querySelector('#upload-review-approve').disabled);
  assert.equal(await page.locator('#upload-review-dialog').isVisible(),true);
  await page.locator('#upload-review-approve').click();
  await page.locator('#upload-review-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelectorAll('.upload-card').length===2);
  assert.equal(posts,2);
  const approved=page.locator(`#grid .asset[data-asset-id="${seed.asset_id}"] .asset-open`);
  await approved.waitFor();
  assert.equal(await page.locator('#search-text').inputValue(),'');
  assert.equal(await page.locator('#page-input').inputValue(),'1');
  assert.match((await page.locator('.asset').first().textContent()).trim(),new RegExp(`\\b${String(seed.asset_id)}\\b`));
  assert.match(await page.locator('#uploads-status').textContent(),/approved/i);
  // Approval itself must return the owner to the correct photo. Scrolling
  // from the test would hide a missing focus target and lazy-load the image.
  assert.ok(await approved.evaluate(el=>el===document.activeElement),'approval focuses the new gallery item');
  assert.ok(await approved.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return rect.bottom>document.getElementById('memory-navigation').getBoundingClientRect().bottom&&rect.top<innerHeight;
  }),'approval brings the new item into view');
  await page.waitForFunction(id=>document.querySelector(
    `#grid .asset[data-asset-id="${id}"] .asset-open img`)?.naturalWidth>0,seed.asset_id);
  assert.ok(await approved.locator('img').evaluate(img=>!img.hidden&&img.naturalWidth>0));
  await page.keyboard.press('Enter');
  await page.locator('#photo-viewer').waitFor({state:'visible'});
  await page.locator('#view-fit').waitFor({state:'attached'});
  await page.waitForFunction(()=>document.querySelector('#viewer-media .viewer-surface img')?.naturalWidth>0);
  await page.screenshot({path:path.join(artifacts,'approved-gallery-phone.png')});
  assert.equal(await page.evaluate(()=>{const image=document.querySelector('#viewer-media .viewer-surface img');return image&&image.naturalWidth>0&&image.naturalHeight>0;}),true);
  await page.locator('#close-viewer').click();
  await page.locator('#viewer').waitFor({state:'hidden'});
  await page.locator('#language').click();
  await page.waitForFunction(()=>document.querySelector('#uploads-open').textContent==='上传审核'&&document.querySelectorAll('.upload-card').length===2);
  // Review one fixed page without navigating away or approving other items.
  const pageReview=page.locator('#uploads-review-page');
  const heading=page.locator('#upload-review-title');
  const skip=page.locator('#upload-review-cancel');
  const approve=page.locator('#upload-review-approve');
  const itemIds=await page.locator('.upload-card').evaluateAll(list=>list.map(item=>item.dataset.uploadId));
  const galleryReads=()=>requests.filter(([method,url])=>method==='GET'&&
    ['/assets','/photo-stacks/gallery'].includes(url)).map(([,url,status])=>[url,status]);
  const beforeGallery=galleryReads(),beforePosts=posts;
  await pageReview.click();
  await page.locator('#upload-review-progress').filter({hasText:'第 1 项'}).waitFor();
  assert.ok((await heading.textContent()).includes(itemIds[0]));
  assert.ok(await heading.evaluate(el=>document.activeElement===el),'focus must not trigger the next approval');
  assert.ok(await page.locator('#upload-review-notes').isHidden(),'legacy receipts have no cross-library notes');
  assert.ok(await page.locator('#upload-review-reject').isHidden(),'unaddressed uploads stay reviewable elsewhere');
  assert.equal(await skip.textContent(),'跳过');
  await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
  await page.screenshot({path:path.join(artifacts,'owner-review-sequence-zh.png')});
  loseApproval=true;
  await approve.click();
  await approve.filter({hasText:'重试批准'}).waitFor();
  assert.ok(await skip.isDisabled(),'uncertain outcome must not advance to a different item');
  assert.ok((await heading.textContent()).includes(itemIds[0]));
  await approve.click();
  await page.locator('#upload-review-progress').filter({hasText:'第 2 项'}).waitFor();
  assert.ok((await heading.textContent()).includes(itemIds[1]));
  assert.ok(await heading.evaluate(el=>document.activeElement===el));
  await page.keyboard.press('Enter');
  assert.equal(posts,beforePosts+2);
  await skip.click();
  await page.locator('#uploads-status').filter({hasText:'已批准 1 项，跳过 1 项'}).waitFor();
  assert.equal(posts,beforePosts+2);
  assert.deepEqual(approvals.at(-1),approvals.at(-2),'a lost receipt retries the same single-item plan');
  assert.equal(approvals.at(-1).url,'/admin/uploads/'+itemIds[0]+'/approve');
  assert.equal(await page.locator('.upload-card').count(),1);
  assert.equal(await page.locator('.upload-card').getAttribute('data-upload-id'),itemIds[1]);
  assert.deepEqual(galleryReads(),beforeGallery,'reviewing a page does not reload the gallery');
  assert.ok(await pageReview.isHidden());
  assert.ok(await page.locator('#uploads-status').evaluate(el=>el===document.activeElement));
  await page.screenshot({path:path.join(artifacts,'owner-review-summary-zh.png')});
  // Returning to the gallery would clear an in-progress family upload.
  await page.locator('#my-uploads-open').click();
  await page.locator('#web-upload-file').setInputFiles({name:'selected.png',mimeType:'image/png',buffer:Buffer.from([1])});
  await page.locator('#uploads-view-approved').click();
  await page.locator('#uploads-status').filter({hasText:'请先完成当前上传'}).waitFor();
  assert.deepEqual(galleryReads(),beforeGallery);
  assert.equal(await page.locator('.upload-queue-name').textContent(),'selected.png');
  await page.locator('#web-upload-clear').click();
  await page.locator('#uploads-view-approved').click();
  await page.waitForFunction(id=>document.activeElement?.closest('.asset')?.dataset.assetId===id,itemIds[0]);
  await page.waitForFunction(()=>document.querySelectorAll('.upload-card').length===1);
  // This generated installation has no grouping endpoint. The existing
  // gallery first asks for groups and only falls back to assets on a 404.
  assert.deepEqual(galleryReads().slice(beforeGallery.length),[['/photo-stacks/gallery',404],['/assets',200]]);
  console.log('PASS explicit page review, keyboard focus, skip, exact retry, one on-demand gallery read');
  const pair=await rpc({command:'addressed-pair'});
  await page.locator('#uploads-refresh').click();
  await page.waitForFunction(()=>document.querySelectorAll('.upload-card').length===3);
  const reject=page.locator('#upload-review-reject'),confirmReject=page.locator('#upload-review-confirm-reject');
  const oldPosts=posts,previousReads=galleryReads();
  const dialog=page.locator('#upload-review-dialog');
  const fits=()=>dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&
    [...el.querySelectorAll('.upload-review-actions button')].filter(b=>!b.hidden).every(b=>
      b.offsetHeight>=44&&b.scrollWidth<=b.clientWidth+1));
  await pageReview.click();
  await heading.filter({hasText:pair.video}).waitFor();
  await reject.click();
  assert.ok(await approve.isHidden());
  assert.match(await page.locator('#upload-reject-copy').textContent(),/私密保留/);
  await skip.click();
  assert.ok(await reject.evaluate(el=>document.activeElement===el));
  assert.equal(rejections.length,0);
  await page.keyboard.press('Enter');
  await confirmReject.waitFor();
  assert.ok(await fits());
  await page.screenshot({path:path.join(artifacts,'reject-video-zh.png')});
  loseRejection=true;
  await confirmReject.click();
  await confirmReject.filter({hasText:'重试拒绝'}).waitFor();
  assert.ok(await approve.isHidden());
  assert.ok(await skip.isDisabled());
  assert.ok((await heading.textContent()).includes(pair.video));
  await confirmReject.click();
  await heading.filter({hasText:pair.photo}).waitFor();
  assert.equal(rejections.length,2);
  assert.equal(rejections[0].status,200);
  assert.deepEqual(rejections[0],rejections[1]);
  await skip.click();
  await heading.filter({hasText:itemIds[1]}).waitFor();
  await skip.click();
  await page.locator('#uploads-status').filter({hasText:'已批准 0 项，拒绝 1 项，跳过 2 项'}).waitFor();
  assert.equal(await page.locator('.upload-card').count(),2);
  assert.equal(await page.locator('[data-upload-id="'+pair.video+'"]').count(),0);
  assert.equal(posts,oldPosts);
  assert.deepEqual(galleryReads(),previousReads);
  await page.setViewportSize({width:1200,height:860});
  await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.querySelectorAll('.upload-card').length===2);
  await page.locator('[data-upload-id="'+pair.photo+'"] button.primary').click();
  await reject.waitFor();
  await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
  assert.ok(await fits());
  await page.screenshot({path:path.join(artifacts,'review-addressed-en.png')});
  await page.setViewportSize({width:360,height:760});
  await page.evaluate(()=>document.documentElement.style.fontSize='150%');
  assert.ok(await fits());
  await reject.click();
  await confirmReject.scrollIntoViewIfNeeded();
  assert.ok(await fits());
  await page.screenshot({path:path.join(artifacts,'reject-photo-en-large.png')});
  await confirmReject.click();
  await page.locator('#uploads-status').filter({hasText:'Upload rejected'}).waitFor();
  assert.equal(posts,oldPosts);
  assert.equal(rejections.length,3);
  assert.equal(await page.locator('[data-upload-id="'+pair.photo+'"]').count(),0);
  await page.evaluate(()=>document.documentElement.style.removeProperty('font-size'));
  await page.setViewportSize({width:390,height:844});
  await page.locator('#language').click();
  await page.waitForFunction(()=>document.documentElement.lang==='zh-CN'&&document.querySelectorAll('.upload-card').length===1);
  console.log('PASS explicit rejection, cancel, exact retry, skipped photos retained, single and batch review');
  // Revocation while the final confirmation is open must clear all private UI.
  await page.locator('.upload-card button.primary').first().click();
  await page.locator('#upload-review-dialog').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#upload-review-preview img')?.naturalWidth>0);
  await page.screenshot({path:path.join(artifacts,'upload-confirm-phone-zh.png')});
  assert.match(await page.locator('#upload-review-copy').textContent(),/家庭/);
  await rpc({command:'revoke'});
  await page.locator('#upload-review-approve').click();
  await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('#upload-review-dialog').isVisible(),false);
  assert.equal(await page.locator('.upload-card').count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  console.log(JSON.stringify({passed:['private inbox preview','target confirmation','desktop and phone layout','lost approval response then idempotent retry','approved photo appears in gallery','revoked session clears private inbox and dialog'],artifacts}));
  await context.close();
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  if(browser)await browser.close();
  if(bridge.stdin.writable)bridge.stdin.end(JSON.stringify({command:'quit'})+'\n');
});
