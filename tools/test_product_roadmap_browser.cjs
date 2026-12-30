const { chromium } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname, '../docs/product-roadmap');
const screenshots=process.env.PH_ROADMAP_SCREENSHOTS;
if(screenshots) fs.mkdirSync(screenshots,{recursive:true});
const screenshot=async(page,name)=>{ if(screenshots) await page.screenshot({path:path.join(screenshots,name)}); };
async function checkHistory(page, url) {
 const card=page.locator('#assistant-history-and-recovery');
 const toggle=card.locator('.evidence-toggle');
 const visible=card.locator('.evidence-record:visible');
 await page.goto(url+'?lang=en');
 await page.waitForSelector('.feature-card');
 const history=await page.evaluate(()=>window.PHOTOHOUSE_ROADMAP.features.map(({id,evidence})=>({id,evidence})));
 for(const {id,evidence} of history){
   const item=page.locator('#'+id);
   const sorted=evidence.slice().reverse().sort((a,b)=>String(b.at).localeCompare(a.at));
   assert.deepEqual(await item.locator('.evidence-text').allTextContents(),sorted.map(e=>e.label.en),id);
   assert.equal(await item.locator('.evidence-toggle').count(),Number(evidence.length>3),id);
   assert.equal(await item.locator('.evidence-list:not([hidden]) li').count(),Math.min(3,evidence.length),id);
 }
 assert.equal(await page.locator('#automatic-intake .evidence-state').first().textContent(),'Status unrecorded');
 const length=history.find(item=>item.id==='assistant-history-and-recovery').evidence.length;
 const query=page.locator('#search-input');
 await query.fill('找回二月视频对话');
 assert.equal(await card.locator('details').getAttribute('open'),'');
 assert.equal(await visible.count(),1);
 assert.match(await visible.innerText(),/February video recall by paraphrase/);
 assert.equal(await visible.locator('time').getAttribute('datetime'),'2026-12-28');
 assert.equal(await visible.locator('.evidence-state').textContent(),'Verified');
 assert.equal(await toggle.textContent(),'Show other records ('+(length-1)+')');
 await page.locator('[data-language=zh]').click();
 assert.match(await visible.innerText(),/找回二月视频对话/);
 await query.fill('weekday fix');
 assert.equal(await visible.count(),1);
 assert.match(await visible.innerText(),/修正星期识别/);
 assert.equal(await visible.locator('.evidence-state').textContent(),'部分核实');
 await page.locator('#clear-filters').click();
 await card.locator('summary').click();
 assert.equal(await visible.count(),3);
 assert.equal(await toggle.getAttribute('aria-expanded'),'false');
 assert.equal(await toggle.textContent(),'查看更早记录（'+(length-3)+'）');
 assert.ok(await toggle.evaluate(el=>document.getElementById(el.getAttribute('aria-controls'))?.hidden));
 await toggle.focus();
 await page.keyboard.press('Enter');
 assert.ok(await toggle.evaluate(el=>document.activeElement===el));
 assert.equal(await visible.count(),length);
 await page.locator('[data-language=en]').click();
 assert.equal(await toggle.getAttribute('aria-expanded'),'true');
 assert.equal(await toggle.textContent(),'Show fewer');
 assert.equal(await visible.count(),length);
 await toggle.focus();
 await page.keyboard.press('Space');
 assert.equal(await visible.count(),3);
 assert.equal(await toggle.textContent(),'Show older records ('+(length-3)+')');
 for(const [lang,width,font] of [['en',1280,16],['zh',390,16],['zh',320,32],['en',320,32]]){
   await page.setViewportSize({width,height:920});
   await page.evaluate(size=>document.documentElement.style.fontSize=size+'px',font);
   await page.locator('[data-language='+lang+']').click();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && scrollX===0),
     'language switch must stay in view at '+width+'px and '+font+'px text');
   if(font===32){
     await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
     await screenshot(page,'header-large-'+lang+'-'+width+'.png');
   }
   assert.equal(await visible.count(),3);
   assert.match(await visible.first().innerText(),lang==='en'?/held back 16 times/:/16 次没有直接推荐/);
   assert.match(await visible.nth(1).innerText(),/21\/24/);
   assert.match(await visible.nth(2).innerText(),lang==='en'?/A car question still brought up a bicycle/:/问汽车时仍误荐了自行车对话/);
   assert.ok((await toggle.boundingBox()).height>=44);
   const overflow=await card.locator('.evidence-meta, .evidence-meta time, .evidence-text, .evidence-toggle').evaluateAll(els=>
     els.filter(e=>e.clientWidth && (e.scrollWidth>e.clientWidth+1 || e.getBoundingClientRect().left<0 || e.getBoundingClientRect().right>innerWidth+1)).map(e=>e.className||e.tagName));
   assert.deepEqual(overflow,[],lang+' '+width+'px at '+font+'px text');
   await card.locator('.evidence-heading').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
   await screenshot(page,'records-'+lang+'-'+width+'.png');
 }
 await page.evaluate(()=>document.documentElement.style.fontSize='');
 await page.setViewportSize({width:1440,height:1100});
 console.log('PASS record chronology, scope, missing status, keyboard, language, bilingual search and 320px at 200%');
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PH_BROWSER_EXECUTABLE?{executablePath:process.env.PH_BROWSER_EXECUTABLE}:{}),args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND']});
 try {
 const page=await browser.newPage({viewport:{width:1440,height:1100}});let errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 let url=pathToFileURL(root+'/index.html').href;
 await checkHistory(page,url);
 await page.goto(url+'?lang=en');
 await page.waitForSelector('.feature-card'); assert.equal(await page.locator('.feature-card').count(),27);
 await page.locator('#area-nav button[data-area=operations]').click();
 assert.equal(await page.locator('.feature-card').count(),1);
 assert.match(await page.locator('#installation-and-recovery').innerText(),/Installation and recovery/);
 await page.locator('#clear-filters').click();
 await page.locator('#literal-search details').evaluate(e=>e.open=true);
 await page.locator('[data-language=zh]').click();
 assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
 assert.equal(await page.locator('#literal-search details').getAttribute('open'),'');
 assert.match(await page.locator('#literal-search').innerText(),/结构化照片搜索/);
 await page.locator('#stage-filter').selectOption('source_ready');
 assert.equal(await page.locator('.feature-card').count(),3);
 assert.equal(await page.locator('#family-contributions').count(),0);
 await page.locator('#search-input').fill('cloud');assert.equal(await page.locator('.feature-card').count(),1);
 await page.locator('[data-language=en]').click();assert.equal(await page.locator('#search-input').inputValue(),'cloud');assert.equal(await page.locator('.feature-card').count(),1);
 await page.locator('#clear-filters').click();
 await screenshot(page,'ph-roadmap-desktop-en.png');
 await page.locator('[data-language=zh]').click();await screenshot(page,'ph-roadmap-desktop-zh.png');
 for (const width of [320,390]) {
  await page.setViewportSize({width,height:900});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`overflow ${width}`);
  await screenshot(page,`ph-roadmap-phone-${width}-zh.png`);
 }
 await page.setViewportSize({width:1280,height:960});await page.evaluate(()=>document.documentElement.style.fontSize='32px');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'200% text overflow');
 await screenshot(page,'ph-roadmap-large-zh.png');
 await page.evaluate(()=>document.documentElement.style.fontSize='');await page.goto(url+'?lang=en#automatic-intake');
 assert.equal(await page.locator('#automatic-intake details').getAttribute('open'),'');
 assert.equal(await page.locator('html').getAttribute('lang'),'en');
 await page.locator('#search-input').fill('no-such-feature-qx');assert.equal(await page.locator('.feature-card').count(),0);assert.ok(await page.locator('#empty-state').isVisible());
 await page.locator('#empty-state button').click();assert.equal(await page.locator('.feature-card').count(),27);
 await page.goto(url+'?lang=en#family-contributions');
 const sharing=page.locator('#family-contributions');
 assert.equal(await sharing.getAttribute('data-stage'),'delivered');
 assert.equal(await sharing.locator('details').getAttribute('open'),'');
 assert.match(await sharing.innerText(),/A real iPhone trial is pending/);
 assert.match(await sharing.innerText(),/did not enable automatic video preparation/);
 await page.locator('#search-input').fill('HEIC');
 assert.equal(await page.locator('.feature-card').count(),1);
 // Keep the local worker check distinct from the Windows upload and browser tests.
 const matching=sharing.locator('.evidence-record:visible');
 assert.equal(await matching.count(),3);
 assert.match(await matching.first().innerText(),/Mac.*HEIC.*Photo approved.*Photo ready to view/);
 assert.match(await matching.nth(1).innerText(),/#174.*HEIC/);
 assert.match(await matching.last().innerText(),/Chromium and WebKit.*HEIC/);
 await sharing.locator('.evidence-toggle[aria-expanded=false]').click();
 for(const [language,width,title] of [['en',1280,'Invite relatives'],['zh',390,'邀请亲友'],['en',320,'Invite relatives']]){
   await page.setViewportSize({width,height:950});
   await page.locator('[data-language='+language+']').click();
   const text=await sharing.innerText();
   assert.ok(text.includes(language==='en'?'Did my uploads get through?':'我的上传怎么样了？'));
   assert.equal(await matching.count(),7);
   assert.ok((await matching.first().innerText()).includes(language==='en'?'Photo ready to view':'照片已可查看'));
   assert.ok(text.includes(language==='en'?'two files waiting for review':'2 项待审核'));
   const updates=language==='en'?['Upload centre','silent video preview','4 seconds','“Preview now” and background previews for manually approved photos are in local review','two queued files','video preparation has stopped','video number and upload date']:
     ['上传中心','预览视频','4 秒','「立即预览」和手动审核后的后台缩略图生成功能仍在本地评审中','队列中的两个文件','视频播放准备已停止','视频编号和上传时间'];
   for(const word of [title,'HEIC','16 GiB','25 MiB','48','#167–172','129 MiB','2026-12-29','2026-12-30','#174',...updates])assert.ok(text.includes(word),word);
   assert.equal(await page.locator('#search-input').inputValue(),'HEIC');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   // A native select can silently clip its label without widening the page.
   const clipped=await page.locator('.filter-select select').evaluateAll(selects=>{
     const ctx=document.createElement('canvas').getContext('2d');
     return selects.flatMap(select=>{
       const style=getComputedStyle(select);
       ctx.font=style.font;
       const available=select.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-18;
       return Array.from(select.options,option=>option.textContent)
         .filter(label=>ctx.measureText(label).width>available);
     });
   });
   assert.deepEqual(clipped,[],'filter options must fit at '+width+'px');
   if(screenshots&&width<=390){
     await page.locator('.filters').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     await page.locator('.filters').screenshot({path:path.join(screenshots,'filters-'+width+'.png')});
   }
   await sharing.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
   const box=await sharing.boundingBox();
   assert.ok(box.y>=0&&box.y+Math.min(box.height,850)<=950,'family card in view at '+width+'px '+JSON.stringify(box));
   await screenshot(page,'ph-sharing-'+language+'-'+width+'.png');
   if(screenshots){
     await matching.first().evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     await screenshot(page,'ph-sharing-ready-'+language+'-'+width+'.png');
   }
   if(width<=390){
     await sharing.getByText(updates.at(-1)).first().evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     await screenshot(page,'ph-playback-review-'+language+'.png');
   }
 }
 for(const [id,english,chinese] of [
   ['assistant-followups','Go back two searches','回到上上次搜索'],
   ['assistant-history-and-recovery','Continue our conversation about Taiyuan','接着上次关于太原的对话'],
   ['search-result-handoff','Make a story from my picks','把我选的照片做成故事']
 ]){
   await page.goto(url+'?lang=en#'+id);
   const card=page.locator('#'+id);
   for(const [language,word,width] of [['en',english,1280],['zh',chinese,390]]){
     await page.setViewportSize({width,height:950});
     await page.locator('[data-language='+language+']').click();
     assert.equal(await card.locator('details').getAttribute('open'),'');
     const expand=card.locator('.evidence-toggle[aria-expanded=false]');
     if(await expand.count())await expand.click();
     const content=await card.innerText();
     assert(content.includes(word));
     if(id==='assistant-history-and-recovery'){
       const terms=language==='en'?['last 30 days','I prefer short answers','two tabs','across devices','Qwen topic suggestions','simulated voice and model']:
         ['近 30 天','语速慢一点','双标签页','跨设备','Qwen 话题推荐','模拟语音和模型'];
       const goal=language==='en'?'20/24 correct first choices':'24 个新的改述问题中至少 20 个首选正确';
       for(const term of [...terms,'2026-12-28','2026-12-29','22/24','19/24','20/24','9/10','0.94','8.69',
         '16/24','8/10','15.14',language==='en'?'Undo the edit':'撤销修改',
         goal,'Mac',language==='en'?'local Qwen with simulated speech':'本机 Qwen 和模拟语音',
         language==='en'?'Compare two similar questions':'对比两条相近的提问',
         language==='en'?'Chats mentioning that date':'提到这一天的对话',
         language==='en'?'held back 16 times':'16 次没有直接推荐','21/24',
         language==='en'?'Not this chat':'不是这段对话','10/24','14/24','7/10','10/10',
         language==='en'?'A car question still brought up a bicycle':'问汽车时仍误荐了自行车对话',
         language==='en'?'Eight absent topics':'8 个不存在的话题','15/24','356'])assert(content.includes(term),term);
     }else assert(content.includes('2026-12-27'));
     if(id==='search-result-handoff'){
       assert(content.includes('2026-12-28'));
       const terms=language==='en'?['Sort my picks oldest first','Review the thumbnails','simulated speech and model reply',
         'Find our Taiyuan trip','unsaved outline','45 synthetic matches']:
         ['把我选的从早到晚排一下','看过缩略图','模拟语音与模型回复','准备一个生日故事','未保存的大纲','45 项合成结果'];
       for(const term of terms)assert(content.includes(term),term);
     }
     if(id==='assistant-followups'){
       assert(content.includes('2026-12-28'));
       const terms=language==='en'?['watch time','retry a busy page','17 turns with language changes',
         '26 turns, including 13 simulated voice turns','November 2025','Jude asks which year','last matches']:
         ['总时长','页面暂时繁忙','17 轮中英文对话','26 轮对话，其中 13 轮为模拟语音','2025 年 11 月','小贾会问月份','回到上次有结果的搜索'];
       for(const term of terms)assert(content.includes(term),term);
     }
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     await card.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
     await screenshot(page,id+'-'+language+'.png');
     if(id==='assistant-history-and-recovery'){
       await card.getByText(language==='en'?'Compare two similar questions':'对比两条相近的提问').first()
         .evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
       await screenshot(page,id+'-comparison-'+language+'.png');
       await card.getByText(language==='en'?'A car question still brought up a bicycle':'问汽车时仍误荐了自行车对话').first()
         .evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
       await screenshot(page,id+'-items-'+language+'.png');
       await card.getByText(language==='en'?'held back 16 times':'16 次没有直接推荐').first()
         .evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
       await screenshot(page,id+'-day-'+language+'.png');
     }
     if(id==='assistant-followups'){
       await card.getByText(language==='en'?'Jude can suggest adding up':'建议统计总时长').first()
         .evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
       await screenshot(page,id+'-video-'+language+'.png');
       await card.getByText(language==='en'?'Show me earlier videos at the same place':'同一个地方早一点的视频呢').first()
         .evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
       await screenshot(page,id+'-place-'+language+'.png');
     }
   }
 }
 await page.goto(url+'?lang=zh');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.className),'skip-link');
 assert.deepEqual(errors,[]);
 console.log('PASS bilingual content, URL override, filter/search/detail preservation, empty state, deep link, keyboard, 320/390/1440 and 200% layout');
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
