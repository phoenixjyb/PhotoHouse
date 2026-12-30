import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
test('a Mandarin pronoun can ask about the discussed clip without starting a new search',()=>{
  const {isResultDateQuestion}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  assert.equal(isResultDateQuestion('它是什么时候拍的？'),true);
  assert.equal(isResultDateQuestion('那它是哪天录制的？'),true);
  assert.equal(isResultDateQuestion('它是什么时候拍的，发给我'),false);
});
test('calendar questions keep picks while leaving numbered items and new conditions alone',()=>{
  const {resultSetQuestion}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  for(const words of ['When was the earliest video recorded?', 'When was the most recent picture taken?',
    '这些视频录了几天？','请问，最早的视频是哪天拍的？','What was the latest date?',
    'On how many different days did we take photos?', 'How far apart are the earliest and latest dates?',
    '最早和最晚相差几天？','一共拍了几天？','这些照片相隔几天？'])
    assert.equal(resultSetQuestion(words),'overview',words);
  for(const words of ['When was the first video recorded?', 'When was my oldest pick taken?',
    'How many days did we take photos at home?', '我选的照片拍了几天？','这些照片相隔几天，打开第一张',
    '最早和最晚相差几个月？','“这些视频录了几天”','Show the latest photo'])
    assert.equal(resultSetQuestion(words),null,words);
});
test('a whole-search video length question can rejoin from a later page without treating picks as matches',()=>{
  const {resultSetQuestion,isResultDateQuestion}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  for(const q of ['How long are these videos in total?', 'Please, how long are all of these clips combined?',
    'What’s the total duration of those clips?', '这些视频一共多长？', '请问，所有 视频 加起来 有多久？',
    'How much video did we record?', '这些视频的总时长是多少？', '这些视频一共多少分钟？',
    'Which video is the longest?', 'How long is the shortest clip?', 'Of these videos, which is longest?',
    'And the shortest one?', '请问，最长的视频是哪一段？', '这些视频中，哪一个时长最短？', '那最短的呢？', '哪一段最短？']){
    assert.equal(resultSetQuestion(q),'overview',q);
    assert.equal(isResultDateQuestion(q),false,q);
  }
  for(const q of ['How long is the next clip?', 'How long are my selected videos?', '我选的视频一共多长？',
    'How long are these videos from July?', '这些视频总共多长，打开第一段', '这些照片一共多长？',
    '“这些视频多长？”', 'All videos', 'How long are these videos and share them', '第2段视频有多久？',
    'Which of my selected clips is shortest?', 'Which video is longest in April?', '我选的视频哪个最长？',
    '哪段视频最长？给我分享一下', 'Play the shortest clip', 'Which story is longest?']){
    assert.equal(resultSetQuestion(q),null,q);
  }
});
test('video totals count only selected videos and round the known sum once',()=>{
  const {selectionVideoTime}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  const video=duration_sec=>Object.freeze({kind:'video',duration_sec});
  const photo=Object.freeze({kind:'image',duration_sec:55});
  const picks=Object.freeze([video(3598.4),photo,video(1.4),video(null)]);
  const expected={videos:3,missing:1,time:'1:00:00'};
  assert.deepEqual(selectionVideoTime(picks),expected);
  assert.deepEqual(selectionVideoTime([...picks].reverse()),expected);
  const fractional=[video(.2),video(.6),video(.7)];
  assert.equal(selectionVideoTime(fractional).time,'0:02');
  assert.equal(selectionVideoTime([...fractional].reverse()).time,'0:02');
  assert.deepEqual(selectionVideoTime([video(.4),video(.3)]),{videos:2,missing:0,time:'<0:01'});
  assert.deepEqual(selectionVideoTime([photo]),{videos:0,missing:0,time:''});
  const unknown=[0,null,undefined,-5,'3',NaN,Infinity,1e9+1];
  assert.deepEqual(selectionVideoTime(unknown.map(video)),{videos:unknown.length,missing:unknown.length,time:''});
  for(const bad of [[],Array(25).fill(video(1)),null,{}])assert.equal(selectionVideoTime(bad),null);
});
test('clip comparisons use raw durations and keep all tied pick positions in the current order',()=>{
  const {selectionVideoTime}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  const video=duration_sec=>Object.freeze({kind:'video',duration_sec});
  const photo=Object.freeze({kind:'image',duration_sec:99});
  const picks=Object.freeze([photo,video(5.13),video(5.12),photo,video(null),video(5.13)]);
  assert.deepEqual(selectionVideoTime(picks,'longest'),{videos:4,missing:1,time:'0:05',positions:[2,6]});
  assert.deepEqual(selectionVideoTime(picks,'shortest'),{videos:4,missing:1,time:'0:05',positions:[3]});
  assert.deepEqual(selectionVideoTime([...picks].reverse(),'longest').positions,[1,5]);
  assert.deepEqual(selectionVideoTime([video(.4),photo],'shortest'),{videos:1,missing:0,time:'<0:01',positions:[1]});
  assert.deepEqual(selectionVideoTime([photo],'longest'),{videos:0,missing:0,time:'',positions:[]});
  assert.deepEqual(selectionVideoTime([video(0),video(NaN)],'shortest'),{videos:2,missing:2,time:'',positions:[]});
  assert.equal(selectionVideoTime(picks,'latest'),null);
  assert.equal(selectionVideoTime(Array(25).fill(video(1)),'longest'),null);
});
test('pick dates use only the selected recorded days, without sorting the picks or converting time zones',()=>{
  const {selectionDates}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  const picks=Object.freeze([
    Object.freeze({id:'4',kind:'video',taken_at:'2026-01-01T00:13:31+08:00'}),
    Object.freeze({id:'2',kind:'image',taken_at:'2024-02-29 23:59:59.123456-0700'}),
    Object.freeze({id:'8',kind:'image',taken_at:'2026-01-01'}),
    Object.freeze({id:'1',kind:'video',taken_at:null}),
  ]);
  assert.deepEqual(selectionDates(picks),{first:'2024-02-29',last:'2026-01-01',missing:1});
  assert.deepEqual(selectionDates([picks[2],picks[0]]),{first:'2026-01-01',last:'2026-01-01',missing:0});
  assert.deepEqual(picks.map(p=>p.id),['4','2','8','1']);
  const bad=['2026-02-29','0000-01-01','2024-01-01 T','2024-01-01T24:00','2024-01-01T00:30:00+24:00',
    '2024-01-01Z','2024-11','2024-11-15 or 16','',null,0];
  assert.deepEqual(selectionDates(bad.map(taken_at=>({taken_at}))),{first:null,last:null,missing:bad.length});
  assert.equal(selectionDates([]),null);
  assert.equal(selectionDates(null),null);
  assert.equal(selectionDates(Array(25).fill(picks[0])),null);
});
test('capture-date questions keep their meaning across languages without swallowing new searches or mixed commands',()=>{
  const {isResultDateQuestion}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  for(const text of ['And when was it taken?', '那这张是哪天拍的？', 'When was item 20 taken?',
    '第 2 项是什么时候拍的？', '第２张照片什么时候拍的', '这是哪天拍的？', '拍摄日期呢？',
    'When was the second photo taken?', 'What’s the date on that one?', 'What day was that video filmed?']){
    assert.equal(isResultDateQuestion(text),true,text);
  }
  for(const text of [undefined,{},'','When was item 21 taken?', 'When was the photo of Tom taken?',
    'When was it taken? Show more videos.', 'Show photos from that day', '第2项是什么时候拍的，分享一下',
    '第22张照片是哪天拍的', '找说明里包含“这张照片是哪天拍的”的照片', '那天拍的视频呢？']){
    assert.equal(isResultDateQuestion(text),false,String(text));
  }
});
test('result counts match only complete questions about the current search',()=>{
  const {isResultCountQuestion}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  for(const text of ['How MANY  Photos？','  那一共有几张？','HOW MANY RESULTS ARE THERE?!','其中有多少视频。',
    'How many did you find in total?', 'How many photos is that?', 'How many are there altogether?',
    '一共找到了多少张照片？','那一共找到了几张？','一共有几张啊？']){
    assert.equal(isResultCountQuestion(text),true,text);
  }
  for(const text of [null,{},42,'','How many photos from 2026?', '有几张照片和去年一样','"how many"', 'How many, then open one',
    'How many photos is that in June?', '一共找到了几张，然后分享','有几张照片是上个月的？']){
    assert.equal(isResultCountQuestion(text),false,String(text));
  }
});
const {createController,PrivateAssistantError,safeJson,validateExchange,validateResult,validateEnvelope,validateCapabilities,validateSavedMemoryActionCapabilities,validateThread,validateHistoryPage,preferenceIntent,recallIntent}=require('../../backend/app/ui/access/assistant-private-workspace.js');
const threadId='22222222-2222-4222-8222-222222222222';
const requestId='11111111-1111-4111-8111-111111111111';
const library='library-a';
const stamp='2026-10-12T00:00:00Z';
const thread=(revision=0,id=threadId)=>({thread_id:id,library_id:library,created_at:stamp,updated_at:stamp,expires_at:'2026-11-11T00:00:00Z',revision,exchange_count:0});
const result={version:1,kind:'results',reply:'Found 1 photo.',context:null,filters:null,items:[],total:0,has_more:false,effect:null};
const envelope=(status='completed',recovered=false,revision=1)=>({version:1,thread_id:threadId,request_id:requestId,status,revision,recovered,error:null,result:status==='completed'?result:null});
const workspaceCaps=(overrides={})=>({version:1,available:true,threads:true,preferences:true,preferences_applied:false,server_owned_turns:true,...overrides});
const savedMemoryCapabilities=available=>({version:1,available});
const savedMemorySpeechCapabilities=available=>({version:1,available});
const savedMemoryReaderCapabilities=available=>({version:1,available});
const savedMemoryFollowupCapabilities=available=>({version:1,available});
const savedMemoryReadingCapabilities=available=>({version:1,available});
const savedMemoryActionCapabilities=available=>({version:1,available});
const memoryBinding={kind:'story',id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',revision:'2',source_revision:'b'.repeat(64)};
const memoryResult=(overrides={})=>({version:1,kind:'memory_cards',reply:'Found 1 saved memory.',context:{kind:'saved_memory',library_id:library,source_revision:'c'.repeat(64),references:[{...memoryBinding}]},filters:null,items:[],total:1,has_more:false,effect:null,memory_cards:[{...memoryBinding,title:'A family day 👨‍👩‍👧‍👦',excerpt:'We walked beside the water.'}],...overrides});
const memoryClarification=(overrides={})=>({version:1,kind:'clarification',reply:'Say a phrase to search saved memories.',context:null,filters:null,items:[],total:0,has_more:false,effect:null,memory_cards:[],...overrides});

test('saved-memory action capability and action proposals are exact, fresh, and ordinal-bound',async()=>{
  const action={type:'read_opening',ordinal:0},fresh=memoryResult({memory_action:action});
  assert.deepEqual(validateResult(fresh,library,false,true,true).memory_action,action);
  for(const bad of [
    {...fresh,memory_action:{type:'read_opening',ordinal:12}},
    {...fresh,memory_action:{type:'open',ordinal:0,asset_id:'42'}},
    {...fresh,memory_action:{type:'delete',ordinal:0}},
    {...memoryClarification(),memory_action:action}
  ])assert.throws(()=>validateResult(bad,library,false,true,true),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(fresh,library,false,true,false),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(fresh,library,true,true,true),e=>e.code==='invalid_response','recovery cannot restore a navigable action');
  assert.deepEqual(validateSavedMemoryActionCapabilities({version:1,available:false}),{version:1,available:false});
  assert.throws(()=>validateSavedMemoryActionCapabilities({version:1,available:true,extra:false}),e=>e.code==='invalid_response');

  let turnCount=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-action-capabilities'))return savedMemoryActionCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turnCount++;return {...envelope('completed',false,turnCount),request_id:options.body.request_id,result:turnCount===1?memoryResult():fresh};}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();
  assert.equal(await h.controller.savedMemoryActionsCapabilities(),true);
  await h.controller.create();await h.controller.send('find saved memories');
  const completed=await h.controller.send('read the first saved memory');
  const actionTurn=h.calls.filter(call=>call.path.endsWith('/turns')).at(-1);
  assert.deepEqual(actionTurn.body.accepts,['saved_memory_cards_v1','saved_memory_actions_v1']);
  assert.deepEqual(actionTurn.body.memory_parent,{request_id:requestId,revision:1},'action parent binding works independently of the followup probe');
  assert.equal(completed.recovered,false);assert.deepEqual(h.controller.state().currentResult.memory_action,action);
  assert.equal(h.controller.state().savedMemoryActionReady,true,'the action requires the current visible source cohort');
});

test('saved-memory action probe preserves old-route fallback and revokes on true base denial',async()=>{
  let baseReads=0;
  const fallback=harness(async(path)=>{
    if(path.includes('/capabilities?')){baseReads++;return workspaceCaps();}
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-action-capabilities'))throw Object.assign(new Error('old optional route'),{status:403});
    throw Error(`unexpected ${path}`);
  });
  await fallback.controller.capabilities();await fallback.controller.savedMemoryCapabilities();
  assert.equal(await fallback.controller.savedMemoryActionsCapabilities(),false);
  assert.equal(baseReads,2,'an optional route 403 is disambiguated by the same authenticated base probe');
  assert.equal(fallback.controller.state().locked,false,'a legacy route boundary does not revoke the authorized workspace');

  let deniedBaseReads=0;
  const denied=harness(async(path)=>{
    if(path.includes('/capabilities?')){deniedBaseReads++;if(deniedBaseReads===1)return workspaceCaps();throw Object.assign(new Error('authorization revoked'),{status:403});}
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-action-capabilities'))throw Object.assign(new Error('old optional route'),{status:403});
    throw Error(`unexpected ${path}`);
  });
  await denied.controller.capabilities();await denied.controller.savedMemoryCapabilities();
  await assert.rejects(denied.controller.savedMemoryActionsCapabilities(),e=>e.status===403);
  assert.equal(denied.controller.state().locked,true,'a real authorization denial clears the local scope');
});
const exchange=(revision,id=`${String(revision).padStart(8,'0')}-4444-4444-8444-${String(revision).padStart(12,'0')}`)=>({exchange_id:id,revision,created_at:stamp,expires_at:'2026-11-11T00:00:00Z',input_text:`Question ${revision}`,reply:`Reply ${revision}`,cards:[],receipt_count:0});
const detail=(from,to,hasOlder=false,overrides={})=>({version:1,thread:thread(to),exchanges:Array.from({length:to-from+1},(_,i)=>exchange(from+i)),has_older_exchanges:hasOlder,...overrides});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function harness(handler=async()=>{throw new Error('unexpected request')},opts={}){
  let current={account:'account-a',library,generation:1,locked:false},next=0;const calls=[],changes=[];
  const controller=createController({scope:()=>current,request:async(path,options)=>{calls.push({path,...options});const value=await handler(path,options,calls);if(path.includes('/speech')&&opts.autoSpeechResponse!==false){const segment=path.match(/\/segments\/(0|[1-9][0-9]*)\/speech$/),headers=new Headers({
      'X-PhotoHouse-Request-Id':options.extraHeaders?.['X-PhotoHouse-Request-Id']||'',
      'X-PhotoHouse-Tracking':'enabled','X-PhotoHouse-Receipt-Status':'succeeded',
      'Content-Type':'audio/wav','Cache-Control':'private, no-store','Content-Encoding':'identity',
      ...(segment?{'X-PhotoHouse-Playback-Tracking':'enabled','X-PhotoHouse-Reading-Segment':segment[1],'X-PhotoHouse-Reading-Segment-Count':'3'}:{})
    });const custom=typeof opts.speechHeaders==='function'?opts.speechHeaders(path,options):opts.speechHeaders;for(const [key,val] of Object.entries(custom||{})){if(val===null)headers.delete(key);else headers.set(key,String(val));}options.onResponse?.({ok:true,status:opts.speechStatus??200,headers});}return value;},
    newUUID:()=>opts.ids?.[next++]||requestId,onChange:s=>changes.push(s),hydrateResults:opts.hydrateResults||(async v=>v)});
  return {controller,calls,changes,setScope:v=>{current={...current,...v};},getScope:()=>current};
}
test('overlapping optional 403s recheck the same scope one at a time, without overwriting a denial',async()=>{
  for(const outcome of ['legacy','deny','disable','switch']){
    const first=deferred(),entered=deferred();
    let reads=0,active=0,peak=0;
    const h=harness(async path=>{
      if(path.includes('/capabilities?')){
        reads++;
        if(reads===1)return workspaceCaps({reply_speech:true});
        active++;peak=Math.max(active,peak);
        try{
          if(reads===2){entered.resolve();await first.promise;}
          if(outcome==='deny'&&reads===3)throw Object.assign(Error('denied'),{status:403});
          if(outcome==='disable')return workspaceCaps({server_owned_turns:false,reply_speech:false});
          return workspaceCaps({reply_speech:true});
        }finally{active--;}
      }
      if(/\/saved-memory-(?:action|reading|segment-reading)-capabilities\?/.test(path))
        throw Object.assign(Error('optional route disabled'),{status:403});
      return savedMemoryCapabilities(true);
    });
    const c=h.controller;
    await c.capabilities();await c.savedMemoryCapabilities();c.setDraft('Private question');
    const replies=Promise.allSettled([c.savedMemoryActionsCapabilities(),c.savedMemoryReadingCapabilities(),
      c.savedMemorySegmentReadingCapabilities(),c.savedMemoryReaderCapabilities()]);
    await entered.promise;
    if(outcome==='switch'){h.setScope({account:'account-b',generation:2});c.state();}
    first.resolve();
    const finished=await replies,s=c.state();
    assert.equal(peak,1,outcome);
    assert.equal(reads,{legacy:4,deny:3,disable:2,switch:2}[outcome],outcome);
    assert.equal(s.savedMemoryActionsAvailable,false);
    assert.equal(s.savedMemoryReadingAvailable,false);
    assert.equal(s.savedMemorySegmentReadingAvailable,false);
    assert.equal(s.savedMemoryReaderAvailable,outcome==='legacy');
    if(outcome==='legacy'){
      assert.deepEqual(finished.map(item=>item.value),[false,false,false,true]);
      assert(finished.every(item=>item.status==='fulfilled'));
      assert.equal(s.draft,'Private question');
    }else if(outcome==='disable')assert.equal(s.capabilities.server_owned_turns,false);
    else{
      assert(finished.some(item=>item.status==='rejected'));
      assert.equal(s.draft,'');
      assert.equal(s.locked,outcome==='deny');
      assert.equal(s.capabilities,null);
    }
    c.close();
  }
});

test('a reader denial cancels a concurrent recheck and late successes cannot repopulate the workspace',async()=>{
  for(const status of [401,403]){
    const recheck=deferred(),started=deferred(),reader=deferred();
    let reads=0;
    const h=harness(async path=>{
      if(path.includes('/capabilities?')){
        if(++reads>1){started.resolve();await recheck.promise;}
        return workspaceCaps({reply_speech:true});
      }
      if(path.includes('/saved-memory-action-capabilities')||path.includes('/saved-memory-reading-capabilities'))
        throw Object.assign(Error('optional route unavailable'),{status:403});
      if(path.includes('/saved-memory-reader-capabilities')){
        await reader.promise;
        throw Object.assign(Error('reader denied'),{status});
      }
      if(path.includes('/saved-memory-segment-reading-capabilities'))await recheck.promise;
      return savedMemoryCapabilities(true);
    });
    const c=h.controller;
    await c.capabilities();await c.savedMemoryCapabilities();c.setDraft('Private question');
    const check=Promise.allSettled([c.savedMemoryActionsCapabilities(),c.savedMemoryReadingCapabilities(),
      c.savedMemorySegmentReadingCapabilities()]);
    const read=c.savedMemoryReaderCapabilities();
    await started.promise;
    reader.resolve();
    await assert.rejects(read);
    assert.equal(h.calls.filter(call=>call.path.includes('/capabilities?')).at(-1).signal.aborted,true);
    recheck.resolve();
    assert((await check).every(item=>item.status==='rejected'));
    assert.equal(reads,2);
    assert.equal(c.state().locked,true);
    assert.equal(c.state().draft,'');
    assert.equal(c.state().savedMemorySegmentReadingAvailable,false);
    assert.equal(c.state().capabilities,null);
    c.close();
  }
});

test('ambiguous turn keeps the draft and exact identity; recovery is GET-only',async()=>{
  let postCount=0;
  // Seed the controller using its public creation operation.
  // Use stable ID for creation and a second ID for the turn in this independent instance.
  const h2=harness(async(path,options)=>{if(path.endsWith('/threads'))return {version:1,thread:thread()};
    if(path.endsWith('/turns')){postCount++;throw Error('lost');}
    if(path.includes('/requests/'))return envelope('completed',true,1);throw Error('unexpected');},{ids:[threadId,requestId]});
  await h2.controller.create();h2.controller.setDraft('find family photos');
  await assert.rejects(h2.controller.send(),e=>e instanceof PrivateAssistantError&&e.code==='request_failed');
  const pending=h2.controller.state().pendingTurn;
  assert.deepEqual({request_id:pending.request_id,expected_revision:pending.expected_revision,text:pending.text,status:pending.status},
    {request_id:requestId,expected_revision:0,text:'find family photos',status:'uncertain'});
  assert.equal(h2.controller.state().draft,'find family photos');
  const recovered=await h2.controller.recover(threadId,requestId);
  assert.equal(recovered.recovered,true);assert.equal(recovered.result.effect,null);
  assert.equal(postCount,1);assert.equal(h2.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/turns')).length,1);
  assert.equal(h2.calls.at(-1).method,'GET');assert.equal(h2.controller.state().pendingTurn,null);
});

test('a full conversation accepts an explicit fresh start without resending or losing the draft',async()=>{
  const nextId='33333333-3333-4333-8333-333333333333';
  const h=harness(async(path,options)=>{
    if(path.endsWith('/threads'))return {version:1,thread:thread(0,options.body.thread_id)};
    if(path.endsWith('/turns'))throw Object.assign(new Error('private'),{status:429,code:'assistant_thread_full'});
    throw Error('unexpected request');
  },{ids:[threadId,requestId,nextId]});
  const c=h.controller;
  await c.create();
  c.setDraft('My search');
  await assert.rejects(c.send(),e=>e.code==='assistant_thread_full'&&e.status===429);
  assert.equal(c.state().pendingTurn,null);
  assert.equal(c.state().activeThread.thread_id,threadId);
  assert.equal(c.state().threadFull,true);
  await assert.rejects(c.send(),e=>e.code==='assistant_thread_full');
  assert.equal(h.calls.length,2);
  await c.create();
  assert.equal(c.state().activeThread.thread_id,nextId);
  assert.equal(c.state().threadFull,false);
  assert.equal(c.state().draft,'My search');
  assert.equal(c.state().currentResult,null);
  assert.equal(h.calls.filter(r=>r.path.endsWith('/turns')).length,1);
  c.close();
});
test('other 429s and unrecognized capacity responses still require receipt recovery',async()=>{
  for(const failure of [{status:429,code:'assistant_busy'},{status:503,code:'assistant_thread_full'},{status:429}]){
    const h=harness(async path=>{
      if(path.endsWith('/threads'))return {version:1,thread:thread()};
      throw Object.assign(new Error('private'),failure);
    },{ids:[threadId,requestId]});
    await h.controller.create();
    await assert.rejects(h.controller.send('Question'),e=>e.code==='request_failed');
    assert.equal(h.controller.state().pendingTurn.request_id,requestId);
    await assert.rejects(h.controller.create(),e=>e.code==='conflict');
    h.controller.close();
  }
});
test('spoken turns never consume a composer draft, even on an identical transcript or receipt recovery',async()=>{
  for(const draft of ['unrelated private notes','find September photos'])for(const lost of [false,true]){
    const h=harness(async(path,options)=>{
      if(path.endsWith('/threads'))return {version:1,thread:thread()};
      if(path.endsWith('/turns')){
        assert.deepEqual(options.body,{library_id:library,request_id:requestId,expected_revision:0,text:'find September photos'});
        if(lost)throw Error('lost');
        return envelope();
      }
      if(path.includes('/requests/'))return envelope('completed',true);
      throw Error('unexpected route');
    },{ids:[threadId,requestId]});
    await h.controller.create();h.controller.setDraft(draft);
    const send=h.controller.send('find September photos',{preserveDraft:true});
    if(lost){
      await assert.rejects(send,error=>error.code==='request_failed');
      assert.equal(h.controller.state().draft,draft);
      assert.equal(h.controller.state().pendingTurn.text,'find September photos');
      await h.controller.recover(threadId,requestId);
      assert.equal(h.calls.at(-1).method,'GET');
    }else await send;
    assert.equal(h.controller.state().draft,draft);
    assert.equal(h.controller.state().pendingTurn,null);
    assert.equal(h.calls.filter(call=>call.path.endsWith('/turns')).length,1);
    h.setScope({generation:2,library:'library-b'});
    assert.equal(h.controller.state().draft,'','changing scope clears the preserved draft');
  }
});
test('the composer still clears its own submitted draft and rejects invalid input ownership',async()=>{
  const h=harness(async path=>path.endsWith('/threads')?{version:1,thread:thread()}:envelope(),{ids:[threadId,requestId]});
  await h.controller.create();h.controller.setDraft('find videos');
  await assert.rejects(h.controller.send('find videos',{preserveDraft:'yes'}),error=>error.code==='invalid_input');
  assert.equal(h.calls.length,1);
  await h.controller.send();
  assert.equal(h.controller.state().draft,'');
});

test('scope change aborts requests and discards their completions and drafts',async()=>{
  const gate=deferred(),started=deferred();
  const h=harness(async(_path,{signal})=>{started.resolve();await gate.promise;if(signal.aborted){const e=new Error('aborted');e.name='AbortError';throw e;}return {version:1,threads:[]};});
  h.controller.setDraft('private draft');const read=h.controller.list();await started.promise;
  h.setScope({account:'account-b',library:'library-b',generation:2});
  gate.resolve();await assert.rejects(read);
  const state=h.controller.state();assert.equal(state.account,'account-b');assert.equal(state.library,'library-b');assert.equal(state.draft,'');assert.deepEqual(state.threads,[]);
  assert.equal(h.calls[0].signal.aborted,true);
});

test('closing aborts outstanding requests and makes late results inert',async()=>{
  const gate=deferred(),started=deferred();const h=harness(async(_p,{signal})=>{started.resolve();await gate.promise;return {version:1,threads:[]};});
  const request=h.controller.list();await started.promise;h.controller.close();gate.resolve();await assert.rejects(request);
  assert.equal(h.controller.state().closed,true);assert.equal(h.controller.state().threads.length,0);assert.equal(h.calls[0].signal.aborted,true);
});

test('creation ambiguity keeps its UUID and can be reconciled only by GET',async()=>{
  const ids=[threadId,'33333333-3333-4333-8333-333333333333'];
  const h=harness(async(path,options)=>{if(options.method==='POST')throw Error('lost response');
    if(path.includes(`/threads/${threadId}?`))return {version:1,thread:thread(),exchanges:[]};throw Error('unexpected');},{ids});
  await assert.rejects(h.controller.create());assert.equal(h.controller.state().pendingCreation.thread_id,threadId);
  const adopted=await h.controller.reconcileCreation();assert.equal(adopted.thread.thread_id,threadId);
  assert.deepEqual(h.calls.map(c=>c.method),['POST','GET']);assert.equal(h.calls[0].body.thread_id,threadId);
  assert.equal(h.controller.state().pendingCreation,null);
});

test('opening history performs request GETs and never restores saved cards as actions',async()=>{
  const exchange={exchange_id:'44444444-4444-4444-8444-444444444444',request_id:requestId,revision:1,created_at:stamp,expires_at:'2026-11-11T00:00:00Z',input_text:'find',reply:'Found.',cards:[{type:'media',count:1,actionable:false}],receipt_count:0};
  const h=harness(async(path,options)=>{
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=${library}`)return {version:1,thread:thread(1),exchanges:[exchange],latest_request_id:requestId};
    if(path.includes('/requests/'))return envelope('completed',true,1);
    throw Error('unexpected request');
  });
  const detail=await h.controller.read(threadId);
  assert.equal(detail.exchanges[0].cards[0].actionable,false);
  assert.equal(Object.hasOwn(detail.exchanges[0].cards[0],'id'),false);
  assert.equal(h.calls.length,2);
  assert(h.calls.every(x=>x.method==='GET'));
  assert.equal(detail.current_result.kind,'results');
  assert.equal(detail.context_state,'requires_search');
});

test('malformed turn response keeps its submitted text and request identity pending',async()=>{
  const h=harness(async(path,options)=>{
    if(path.endsWith('/threads'))return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {version:1,thread_id:threadId,request_id:'33333333-3333-4333-8333-333333333333',status:'completed',revision:1,recovered:false,error:null,result};
    throw Error('unexpected request');
  },{ids:[threadId,requestId]});
  await h.controller.create();h.controller.setDraft('preserve this text');
  await assert.rejects(h.controller.send(),e=>e.code==='invalid_response');
  assert.equal(h.controller.state().draft,'preserve this text');
  assert.equal(h.controller.state().pendingTurn.request_id,requestId);
  assert.equal(h.controller.state().pendingTurn.text,'preserve this text');
  assert.equal(h.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/turns')).length,1);
});

test('history cards expose only safe type/count data and never an action',()=>{
  const card=validateExchange({exchange_id:threadId,request_id:requestId,revision:1,created_at:stamp,expires_at:'2026-11-11T00:00:00Z',input_text:'find',reply:'Found.',cards:[{type:'media',count:2,actionable:false}],receipt_count:1});
  assert.deepEqual(card.cards,[{type:'media',count:2,actionable:false}]);
  assert.equal(JSON.stringify(card).includes('asset_id'),false);
  assert.throws(()=>validateExchange({exchange_id:threadId,revision:1,created_at:stamp,expires_at:stamp,input_text:'x',reply:'y',cards:[{type:'media',count:1,actionable:true}],receipt_count:0}),/invalid_response/);
});

test('wire validators reject unsafe revisions, cross-library rows, duplicate keys and invalid turn results',async()=>{
  assert.throws(()=>safeJson('{"version":1,"version":1}'),/invalid_response/);
  assert.throws(()=>safeJson('{"revision":9007199254740992}'),/invalid_response/); // caller schema also rejects unsafe values
  assert.throws(()=>validateExchange({exchange_id:threadId,revision:9007199254740992,created_at:stamp,expires_at:stamp,input_text:'x',reply:'y',cards:[],receipt_count:0}),/invalid_response/);
  const h=harness(async()=>({version:1,threads:[{...thread(),library_id:'library-b'}]}));
  await assert.rejects(h.controller.list(),e=>e.code==='invalid_response');
});

test('search v2 validation binds interpretations and match reasons to exact selected filters',()=>{
  const fresh=validateResult(searchResult(),library,false,false,false,2);
  assert.equal(fresh.context.search_version,2);
  assert.equal(fresh.interpretation.people[0].label,'示例人物');
  assert.equal(fresh.items[0].match_reasons.length,5);
  for(const bad of [
    searchResult({unexpected:true}),
    searchResult({interpretation:undefined}),
    searchResult({interpretation:{...searchResult().interpretation,people:[]}}),
    searchResult({interpretation:{...searchResult().interpretation,people:[{id:'7',label:'x'},{id:'7',label:'duplicate'}]}}),
    searchResult({context:{...searchContext(searchResult().filters),search_version:1}}),
    searchResult({filters:{...searchResult().filters,text:'x'.repeat(513)}}),
    searchResult({interpretation:{...searchResult().interpretation,tags:[{id:'8',label:'x'.repeat(513)}]}}),
    searchResult({items:[{...asset(),match_reasons:Array.from({length:65},()=>({source:'reviewed_person',source_id:'7'}))}]}),
    searchResult({items:[{...asset(),match_reasons:[{source:'reviewed_person',source_id:'person-7'}]}]}),
    searchResult({items:[{...asset(),match_reasons:[{source:'generated_caption',source_id:'secret',revision:'d'.repeat(64)}]}]})
  ])assert.throws(()=>validateResult(bad,library,false,false,false,2),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(searchResult(),library),e=>e.code==='invalid_response','legacy mode refuses v2 result shape');
  const legacyContext={...context(),filters:{text:'literal'}};
  assert.throws(()=>validateResult(contextualResult({context:legacyContext,filters:legacyContext.filters}),library),e=>e.code==='invalid_response','text filters require v2 context');
  const recoveredLegacy=validateResult(contextualResult(),library,true,false,false,2);
  assert.equal(recoveredLegacy.version,1,'a negotiated client can read an older stored v1 row');
  const clarification={version:2,kind:'clarification',reply:'Please clarify.',context:null,filters:null,items:[],total:0,has_more:false,effect:null,interpretation:{date_basis:'capture',people:[],tags:[],locations:[],perspective:null}};
  assert.equal(validateResult(clarification,library,false,false,false,2).interpretation.date_basis,'capture');
  const unsupported={...clarification,kind:'unsupported',reply:'Unsupported search.'};
  assert.equal(validateResult(unsupported,library,false,false,false,2).kind,'unsupported');
  assert.throws(()=>validateResult({...unsupported,interpretation:undefined},library,false,false,false,2),e=>e.code==='invalid_response','every v2 result carries interpretation, including unsupported');
  const retainedClarification=searchResult({kind:'clarification',reply:'Could you clarify the date range?'});
  assert.equal(validateResult(retainedClarification,library,false,false,false,2).context.search_version,2,'clarification may preserve a tagged v2 context');
  assert.throws(()=>validateResult({...retainedClarification,context:{...retainedClarification.context,search_version:undefined}},library,false,false,false,2),e=>e.code==='invalid_response','every nonnull v2 context keeps its version tag');
});

test('pre-v4 Web client rejects scene-search negotiation and payload extensions it cannot preserve',()=>{
  const current=searchResult();
  const v3={...current,version:3,context:{...current.context,search_version:3}};
  assert.equal(validateResult(v3,library,false,false,false,3).version,3,'existing v3 payloads remain readable');
  assert.throws(()=>validateCapabilities(workspaceCaps({search:{version:4,date_basis:'capture',perspective:null}})),
    e=>e.code==='invalid_response','the v3 client cannot negotiate a v4 turn through the old capability grammar');
  assert.throws(()=>validateCapabilities(workspaceCaps({scene_search:{version:1,available:true}})),
    e=>e.code==='invalid_response','the old base capability grammar rejects unsolicited scene-search capability fields');
  assert.throws(()=>validateResult({...v3,version:4,context:{...v3.context,search_version:4}},library,false,false,false,3),
    e=>e.code==='invalid_response','an unsolicited v4 result is rejected');
  assert.throws(()=>validateResult({...v3,context:{...v3.context,scene_search:{version:1,mode:'semantic_scene'}}},library,false,false,false,3),
    e=>e.code==='invalid_response','v3 context cannot silently discard semantic source and ranking state');
  assert.throws(()=>validateResult({...v3,items:[{...v3.items[0],semantic_score:0.91}]},library,false,false,false,3),
    e=>e.code==='invalid_response','v3 item validation rejects an unmodeled ranking score');
});

test('search v2 is probed explicitly, sent once, and retained on GET recovery',async()=>{
  const calls=[];let capReads=0,turnPosts=0;
  const h=harness(async(path,options)=>{
    calls.push({path,...options});
    if(path.includes('/capabilities?')){capReads++;if(options.extraHeaders?.['X-PhotoHouse-Search-Version']==='3')throw Object.assign(new Error('unsupported'),{status:400,code:'search_version_unsupported'});return workspaceCaps({search:{version:2,date_basis:'capture',perspective:{label:'示例家庭视角'}}});}
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turnPosts++;throw Error('connection lost after submit');}
    if(path.includes('/requests/'))return {...envelope('completed',true,1),result:searchResult()};
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId]});
  const caps=await h.controller.capabilities();assert.equal(caps.search.version,2);assert.equal(caps.search.perspective.label,'示例家庭视角');
  assert.deepEqual(calls.slice(0,2).map(call=>call.extraHeaders['X-PhotoHouse-Search-Version']),['3','2'],'a v2 server is discovered by explicit 3→2 negotiation');
  await h.controller.create();h.controller.setDraft('find a beach photo');
  await assert.rejects(h.controller.send(),e=>e.code==='request_failed');
  assert.equal(turnPosts,1,'a lost v2 turn is never silently retried');
  const sent=calls.find(call=>call.path.endsWith('/turns')&&call.method==='POST');
  assert.equal(sent.extraHeaders['X-PhotoHouse-Search-Version'],'2');
  const recovered=await h.controller.recover(threadId,requestId);
  const read=calls.find(call=>call.path.includes('/requests/')&&call.method==='GET');
  assert.equal(read.extraHeaders['X-PhotoHouse-Search-Version'],'2');
  assert.equal(recovered.result.version,2);assert.equal(recovered.recovered,true);
  assert.equal(h.controller.state().speechReady,false,'recovery does not seed reply speech');
  assert.equal(capReads,2,'v3 unsupported is followed by one v2 capability read');
});

test('fresh v2 reply speech keeps its negotiated header on the speech route',async()=>{
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true,search:{version:2,date_basis:'capture',perspective:null}});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:searchResult()};
    if(path.includes('/speech'))return fakeWav();
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.capabilities();await h.controller.create();await h.controller.send('find photos');
  await h.controller.speakReply();
  const speech=h.calls.find(call=>call.path.endsWith(`/requests/${requestId}/speech`));
  assert.equal(speech.extraHeaders['X-PhotoHouse-Search-Version'],'2');
  assert.equal(speech.extraHeaders['X-PhotoHouse-Parent-Request-Id'],requestId);
});

test('only explicit unsupported capability responses fall back through v3, v2, then legacy',async()=>{
  const calls=[];const h=harness(async(path,options)=>{calls.push({path,...options});if(path.includes('/capabilities?')){if(options.extraHeaders?.['X-PhotoHouse-Search-Version'])throw Object.assign(new Error('unsupported'),{status:400,code:'search_version_unsupported'});return workspaceCaps();}throw Error('unexpected');});
  const caps=await h.controller.capabilities();assert.equal(caps.search,null);assert.equal(calls.length,3);
  assert.deepEqual(calls.map(call=>call.extraHeaders?.['X-PhotoHouse-Search-Version']??null),['3','2',null]);
  const generic400=harness(async(path,options)=>{if(path.includes('/capabilities?'))throw Object.assign(new Error('bad request'),{status:400});});
  await assert.rejects(generic400.controller.capabilities(),e=>e.status===400&&e.code==='request_failed');
  assert.equal(generic400.calls.length,1,'generic 400 responses do not trigger a version downgrade');
  assert.equal(generic400.calls[0].extraHeaders['X-PhotoHouse-Search-Version'],'3');
  const denied=harness(async(path,options)=>{if(path.includes('/capabilities?'))throw Object.assign(new Error('denied'),{status:403});});
  await assert.rejects(denied.controller.capabilities(),e=>e.status===403);
  assert.equal(denied.calls.length,1,'authorization failures do not trigger version retry');
  assert.equal(denied.calls[0].extraHeaders['X-PhotoHouse-Search-Version'],'3');
});

test('an older capability probe cannot overwrite a newer negotiated search version',async()=>{
  const first=deferred(),second=deferred();let count=0;
  const h=harness(async(path)=>{if(path.includes('/capabilities?'))return (++count===1?first:second).promise;throw Error('unexpected');});
  const older=h.controller.capabilities(),newer=h.controller.capabilities();
  second.resolve(workspaceCaps({search:{version:2,date_basis:'capture',perspective:null}}));
  await newer;
  first.resolve(workspaceCaps());
  await assert.rejects(older,e=>e.code==='conflict','a stale probe cannot return a cached legacy capability snapshot');
  assert.equal(h.controller.state().capabilities.search.version,2,'late legacy-looking data cannot drop search negotiation');
});

test('invalid draft and preferences fail before network requests',async()=>{
  const h=harness(async()=>({version:1,locale:null,reply_length:null,voice_pace:null,revision:0}));
  assert.throws(()=>h.controller.setDraft('x'.repeat(1025)),e=>e.code==='invalid_input');
  await assert.rejects(h.controller.updatePreferences({voice_pace:'fast'}),e=>e.code==='invalid_input');
  assert.equal(h.calls.length,0);
});

test('an explicit request for my upload totals stays separate from history and preference edits',()=>{
  const {uploadOverviewIntent}=require('../../backend/app/ui/access/assistant-private-workspace.js');
  for(const prompt of [
    'My uploads','My upload centre','Can I check the status of my uploads?',
    'Did my uploads get through?', 'Jude, where can I see what I uploaded?',
    'Show me the photos and videos I uploaded.', 'Could you show me my upload receipts, please?',
    '我的上传','帮我看看我的上传进度。','请打开我的上传记录。','我的上传怎么样了？',
    '我上传的内容收到了吗？','小贾，能帮我查一下我刚刚上传的文件吗？','我的上传都审核通过了吗？',
  ]){
    assert.equal(preferenceIntent(prompt),null,prompt);
    assert.equal(recallIntent(prompt),null,prompt);
    assert.deepEqual(uploadOverviewIntent(prompt),{kind:'uploads'},prompt);
  }
  for(const other of [
    'Show me my uploads from March','Find my uploaded photos of Mom','My uploaded video',
    'Can I upload?', 'Upload these files', 'Delete my uploads','Where are our uploads?',
    'Show me Dad’s uploads','Do not open my uploads','"my uploads"', 'Find my chat about my uploads',
    'Open my uploads and approve them','Did my video finish processing?', 'My\u200buploads', 'My\nuploads',
    '找我上传的照片','我上传的那段视频怎么还不能看？','别打开我的上传记录','我妈的上传进度','我们的上传记录',
    '请帮我上传','删除我的上传记录','查看我的上传记录然后分享','找出“我的上传”这句话','打开我上次聊的我的上传',
    ' '.repeat(160)+'my uploads',null,{},[]
  ])assert.equal(uploadOverviewIntent(other),null,String(other));
});

test('conversation recall needs an explicit topic and never treats an ordinary photo search as history',()=>{
  for(const [words,query] of [
    ['Please continue our conversation about Taiyuan.', 'Taiyuan'],
    ['Can we pick up where we left off about that seaside holiday?', 'that seaside holiday'],
    ['Could we get back to our discussion on the February videos?', 'the February videos'],
    ['还记得我们上次聊的海边度假吗？','海边度假'],
    ['Go back to our earlier chat about 二月', '二月'],
    ['接着上次关于太原的对话。','太原'],['请找回我们之前关于Jane 生日的聊天','Jane 生日'],
    ['Continue our chat about the radio before we fixed it.', 'the radio before we fixed it'],
    ['Find my chat about the party on April 7, 2024.', 'the party on April 7, 2024'],
    ['Can we continue our chat about the plane that made it home?', 'the plane that made it home']
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query});
  for(const words of [
    null,'Find photos of Taiyuan','Continue our conversation','Show me that chat','打开太原的照片','接着上次的对话',
    'Find my chat about it','Find my chat about that','Find that beach','还记得我的生日吗',
    'Open the first photo','Continue our chat about Taiyuan and delete it',
    '找回上次关于太原的对话，然后分享','find my chat about a\nb',
    'Find our chat about delete it','Reopen our conversation about it again',
    'Continue our chat about April 7, 2024, delete the pictures',
    'Find my conversation about April 7, 2024 and  send it',
    'Continue our chat about that vacation, then open the first photo'
  ])assert.equal(recallIntent(words),null,words);
});

test('conversation recall keeps the speaker’s topic across polite requests, questions and restarts',()=>{
  for(const [words,query] of [
    ['Could you pull up that conversation we had about the winter fair, please?', 'the winter fair'],
    ['Let’s get back to our old chat about Grandad’s first flight.', 'Grandad’s first flight'],
    ['Do you remember our discussion about the snow on Sept. 1, 2025?', 'the snow on Sept. 1, 2025'],
    ['Where’s the thread about our picnic?', 'our picnic'],
    ['Can we pick up our chat about the lanterns again?', 'the lanterns'],
    ['Please bring back our conversation about the trail we hiked again.', 'the trail we hiked again'],
    ['I would like to go back to what we talked about last time about the new kitten.', 'the new kitten'],
    ['Can you find the chat about 姑姑的新家 for me?', '姑姑的新家'],
    ['麻烦帮我找一下我们聊过的音乐节那段聊天。','音乐节'],
    ['我们能继续之前关于暑假旅行的对话吗？','暑假旅行'],
    ['之前关于年夜饭的那段对话在哪儿？','年夜饭'],
    ['我们接着上次聊的运动会继续聊吧。','运动会'],
    ['上次聊到爷爷的风筝，我们接着聊吧。','爷爷的风筝'],
    ['继续聊上次说的补自行车吧。','补自行车'],
    ['回到刚才关于 Fun Run 的聊天吧。','Fun Run'],
  ]){
    assert.equal(preferenceIntent(words),null,words);
    assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  }
});

test('conversation recall refuses vague references, content actions and new topics',()=>{
  for(const words of [
    'Do you remember the lanterns?', 'Let’s chat about March', 'Find photos we talked about last time',
    'Show the photo from our conversation about the pier', 'Can you open the earlier one?',
    'Can you find the thread about it again?', 'Pull up our chat about the fair and save it',
    'Go back to the discussion about the twins and publish the album',
    'Please find our conversation about Monday. Send it to me', 'Open our chat about birds & share the photo',
    '接着上次的聊天吧','帮我找一下那段对话','还记得我们的野餐吗','上次聊到的毕业照片有几张',
    '打开我们上次聊过的照片','帮我把上次的对话分享给家人','我们继续聊旅行吧',
    '之前关于海边的对话在哪儿？然后打开照片','请继续关于公园并分享照片的对话',
    'Could you find the chat about \u2066music?', '继续之前关于春天\n照片的聊天',
  ])assert.equal(recallIntent(words),null,words);
});

test('conversation recall separates past-tense markers from details inside the topic',()=>{
  for(const [words,query] of [
    ['Where is our conversation from before about the lake?', 'the lake'],
    ['Find the thread we had earlier about the day before the wedding.', 'the day before the wedding'],
    ['Show me the past discussion where we talked about the evening we met.', 'the evening we met'],
    ['Reopen our old chat where we discussed 清明假期.', '清明假期'],
    ['请把我们以前聊过的表演那次对话找出来。','表演'],
    ['能找到上次谈过学校运动会的记录吗？','学校运动会'],
    ['帮我找找我们上回说到爷爷学琴的那次聊天。','爷爷学琴'],
    ['我想看看之前讨论过的周五晚上那段对话。','周五晚上'],
    ['接着聊之前说过的手工课，帮我找回那次聊天。','手工课'],
    ['我们接着聊上回谈到的端午活动吧。','端午活动'],
    ['打开上次关于我们以前聊过的天气的对话。','我们以前聊过的天气'],
    ['找回关于过去一年的对话','过去一年'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    'Show me the photos where we discussed the rehearsal', 'Open our past discussion about this one',
    'Show me the picture we had earlier about the lake','Where is the thread we had earlier?',
    '打开上次聚餐的记录','帮我看看相册里的聊天截图','找一下以前讨论过的那段聊天',
    '能找到我们那次聊天吗','帮我找找谈心的记录','把以前说过的照片找出来',
    '接着聊之前说过的手工课，帮我删除那次聊天','看上次的聊天记录',
    '继续上次聊天的照片','帮我看看以前谈心的记录','接着聊之前提醒我的事情',
    '打开上次聊城的记录','能找到之前说话的记录吗','继续上次聊天的照片搜索',
    '打开我们关于这件事的聊天','上次聊过的那些照片，我们重新排序吧',
    '找回之前关于学校并发给奶奶的聊天','调出我们之前关于月亮的聊天并播放视频',
    'Find my chat about the school and export the notes', 'Find my chat about this topic',
    'Show me the thread about the bus and only show the videos',
    'Open our discussion about the twins and make a new album','Reopen our chat about sports and play it',
  ])assert.equal(recallIntent(words),null,words);
});

test('conversation recall accepts a fronted topic and preserves qualifiers in a longer question',()=>{
  for(const [words,query] of [
    ['关于夏令营，我们以前的聊天在哪里？','夏令营'],
    ['关于后山的小路，上次的对话在哪儿？','后山的小路'],
    ['接着聊之前那次关于毕业晚会的对话吧。','毕业晚会'],
    ['能不能找回我们聊花园的那次聊天？','花园'],
    ['打开上次我们在球场的聊天','我们在球场'],
    ['打开上次我们说过的球场那段对话','球场'],
    ['继续上次关于我们聊过的小船的对话','我们聊过的小船'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    '关于夏令营，帮我把以前聊天里的照片下载下来','关于夜景，上次的照片在哪儿？',
    '我们讨论毕业晚会的那次对话，你能把照片发给他们吗','接着聊之前那次关于毕业晚会的对话，再建一个相册',
    'Can you bring back our conversation about our wedding and share just the videos?',
    'I want to save our chat about first grade as a story',
  ])assert.equal(recallIntent(words),null,words);
});

test('conversation recall removes enclosing quotes and accepts a request to bring the same chat back',()=>{
  for(const [words,query] of [
    ['帮我翻回之前聊过“小鸟做窝”的那段对话。','小鸟做窝'],
    ['我想接着看上次说「学校义卖」的聊天，帮我找回来好吗？','学校义卖'],
    ['还记得之前聊“第一次下雪”吗？把那段聊天调出来。','第一次下雪'],
    ['还记得我们上回说的周末郊游吗，帮我把那次对话找回来','周末郊游'],
    ['找回我们以前谈“九月拍的视频”的对话吧。','九月拍的视频'],
    ['翻出之前关于"第 3 天"的对话','第 3 天'],
    ['我想继续看上次说的生日会的聊天，帮我找出来','生日会'],
    ['Bring back our conversation about “the winter market”.','the winter market'],
    ['Find our old chat about "Nana’s summer visit".','Nana’s summer visit'],
    ['Show me our chat about “May 5, 2024”.','May 5, 2024'],
    ['找回关于我在“北门”拍的合照的聊天','我在“北门”拍的合照'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    '请把上次说的照片调出来','帮我翻回之前聊过的相册','接着看视频，帮我找回来',
    '还记得上次的合照吗？把照片调出来','还记得之前聊过的学校吗？把那段聊天发给妹妹',
    '还记得之前聊过的学校吗？把照片里的那段聊天调出来','找回关于“这件事”的对话',
    '翻回关于“周末野餐”的聊天，帮我转发','继续看上回的聊天，帮我找回来',
    'Find the pictures in “my old chat”.','Open my chat about “that”.',
    'Find my chat about “the fair” and send it','Find my chat about “the fair".',
    'Find my chat about "the fair" and "the beach".','找回之前说“学校”的聊天并打开照片',
  ])assert.equal(recallIntent(words),null,words);
});

test('a correction must name the chat and preserve the new clue without carrying the rejected topic',()=>{
  for(const [words,query] of [
    ['No, I meant the chat about March videos.','March videos'],
    ['I mean our conversation about “the school gate”.','the school gate'],
    ['Not this chat, the one about the concert in March!','the concert in March'],
    ['Not that discussion. I meant the one about May 5, 2024.','May 5, 2024'],
    ['No, the conversation where we discussed Grandma’s garden.','Grandma’s garden'],
    ['不是这段，我说的是三月视频那次对话。','三月视频'],
    ['不是这段对话，是三月视频那次。','三月视频'],
    ['不对，我指的是关于「那趟轮渡」的对话。','那趟轮渡'],
    ['我说的是之前聊到的 Spring Fair 那段聊天','Spring Fair'],
    ['不是那段聊天我指的是关于学校演出的那次','学校演出'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  const long='夏'.repeat(86);
  assert.deepEqual(recallIntent('I meant the chat about '+long),{kind:'edit_recall',query:long});
  for(const words of [
    'No, March videos', 'No, I meant the one about the picnic', 'Not this chat',
    'Not that photo, the one about the snow', 'I mean the videos from the chat about tents',
    'I meant the discussion about that one', 'Not that chat, the one about lunch and share it',
    'I meant the chat about Friday, send the album', 'No, open the first photo',
    '不是二月，我说的是三月','不是这段，是三月视频那次','不对，我是说那段视频',
    '不是这段对话，是三月的视频','我说的是那次旅行的记录','我指的是上次聊天的照片',
    '我说的是关于春节的那段对话，然后播放视频','不是这段聊天，是关于学校并发给奶奶的那次',
    'I meant the chat about \u2066June', '不是这段，我指的是「五月的对话',
  ])assert.equal(recallIntent(words),null,words);
});

test('a chat correction can end with a request for the same conversation, never a different action',()=>{
  for(const [words,query] of [
    ['No, I meant our chat about the old mill. Could you find that one?','the old mill'],
    ['Wrong chat. Please look for the discussion about the garden.','the garden'],
    ['Not that thread. Can you bring back the conversation about windmills?','windmills'],
    ['I meant a different thread, the one about May 5, 2024. Please pull it up.','May 5, 2024'],
    ['I meant the discussion about gifts for me.','gifts for me'],
    ['不是这段，我想找之前关于春游的讨论。','春游'],
    ['不是这个会话，帮我找一下聊老房子翻修的那个会话。','老房子翻修'],
    ['不对，我要找的是讨论书柜尺寸的那段聊天，请帮我找出来。','书柜尺寸'],
    ['不是那段聊天，想找说唱表演那次对话。','说唱表演'],
    ['那段讨论找错了，帮我找讨论车票的那一段。','车票'],
    ['你推荐错了，我记得另一个聊天是说小船怎么折的，找那一段。','小船怎么折'],
    ['我指的是关于讨论班的对话','讨论班'],
    ['不是这段，我想找讲座那次对话','讲座'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    'No, I meant the chat about the mill. Please send that one.',
    'Not this chat. The one about the wedding. Can you delete that one?',
    'Wrong chat. Find a video about the birthday party.',
    'No, cancel the chat about the gate', 'I meant a different chat, the one about this',
    '不是这段，请把关于花园的聊天发给外婆','我说的是关于花园的对话，帮我找照片',
    '不对，我想找聊天里春游的照片','不是这段对话，我想找照片里的那一张',
    '不是这段聊天，请删除讨论书柜的那次','不是这个会话，重新分享上次的对话',
  ])assert.equal(recallIntent(words),null,words);
});

test('a conversation correction respects refusals, rejected clues and words that look like verbs',()=>{
  for(const [words,query] of [
    ['Not the chat about March, I meant the chat about April','April'],
    ['不是之前关于三月的聊天，我是说关于四月的那次对话','四月'],
    ['我说的是谈话技巧那次对话','谈话技巧'], ['我说的是讨论会那次对话','讨论会'],
    ['不是这段聊天，找聊过山车那次','过山车'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    'I meant the chat about birthdays but please don’t search my history',
    'No, the chat about March videos was not what I meant',
    'No, the chat about the garden is the one I want to delete',
    'I meant the old chat about April instead of March',
    'I meant the chat about the other one', 'I meant the chat about “the other one”',
    'Not the chat about May, delete the chat about June',
    '我说的是之前关于四月而不是三月的对话','不对，我想请你删除关于春节的聊天',
    '不对，我想分享关于春节的聊天','不对，我指的不是关于三月视频的那次对话',
    '不是这段对话，是另外那段','不是这段对话，是照片里的那一段','我指的是截屏里的那段聊天',
    '不是那段聊天里关于七月的对话','不是这段视频里关于春节的聊天','不对，我指的是照片上这两个人的对话',
    'Not the chat about April, I meant the photos', 'I meant the chat about the garden in the screenshot',
    '你推荐错了，我记得另一个聊天是说那一个的，找那一段。',
    '你推荐错了，我记得另一个聊天是说删除照片的，找那一段。',
  ])assert.equal(recallIntent(words),null,words);
});

test('conversation recall keeps the full topic and routes oversized topics to editing',()=>{
  for(const query of ['a'.repeat(65),'a'.repeat(256),'夏'.repeat(85)+'A','🏕'.repeat(64)]){
    assert.deepEqual(recallIntent('Continue our conversation about '+query),{kind:'recall',query});
    assert.deepEqual(recallIntent('接着上次关于'+query+'的对话'),{kind:'recall',query});
  }
  for(const query of ['a'.repeat(257),'夏'.repeat(86),'🏕'.repeat(64)+'A']){
    assert.deepEqual(recallIntent('Continue our conversation about '+query),{kind:'edit_recall',query});
    assert.deepEqual(recallIntent('找回关于'+query+'的聊天'),{kind:'edit_recall',query});
  }
});

test('conversation recall handles missing dictation punctuation without turning a new task into a lookup',()=>{
  for(const [words,query] of [
    ['我想接着看上次说学校义卖的聊天帮我找回来好吗','学校义卖'],
    ['还记得之前聊第一次下雪吗把那段聊天调出来','第一次下雪'],
    ['还记得我们以前聊过的夏季运动会吗 帮我把那次对话找出来','夏季运动会'],
    ['我想接着看上次说唱比赛的聊天帮我找回来','说唱比赛'],
    ['翻回之前说话训练的那段对话','说话训练'],
    ['找回上回说到外公的对话','外公'],
  ])assert.deepEqual(recallIntent(words),{kind:'recall',query},words);
  for(const words of [
    '接着看上次说的照片帮我找回来','还记得那年下雪吗把视频调出来',
    '还记得之前聊第一次下雪吗把那段聊天发给爸爸','帮我翻回之前的聊天帮我打开视频',
    '我们继续说下雪吧','还记得之前聊上学吗把那段聊天调出来并删除',
  ])assert.equal(recallIntent(words),null,words);
});

test('topic length guard checks UTF-8 bytes before any request and allows an exact retry',async()=>{
  const sent=[];
  const {controller:c}=harness(async(path,{body,method})=>{
    if(path.includes('/capabilities?'))return workspaceCaps({thread_search:true,thread_labels:true});
    assert(path.endsWith('/thread-search'));assert.equal(method,'POST');
    sent.push(body.query);
    return {version:1,threads:[],has_more:false};
  });
  await c.capabilities();
  const topic='茶'.repeat(84)+'🌱';
  await c.list({query:topic});
  await assert.rejects(c.list({query:topic+'x'}),e=>e.code==='invalid_input');
  assert.equal(c.matchesThreadQuery(topic),true);
  await c.list({query:'a'.repeat(256)});
  assert.deepEqual(sent,[topic,'a'.repeat(256)]);
});

test('question matching is opt-in, checked for each result and discarded on capability rollback',async()=>{
  const key='X-PhotoHouse-Thread-Match',version='questions-v1',topic='September';
  let supported=false,echo=true;
  const h=harness(async(path,{method,body,onResponse,extraHeaders})=>{
    const answer=enabled=>onResponse?.({ok:true,headers:new Headers(enabled?{[key]:version}:{})});
    if(path.includes('/capabilities?')){
      assert.equal(extraHeaders[key],version);assert.equal(extraHeaders['X-PhotoHouse-Thread-Search-Version'],'1');
      answer(supported);
      return workspaceCaps({thread_search:true,thread_labels:true});
    }
    assert(path.endsWith('/thread-search'));
    assert.equal(method,'POST');
    assert.deepEqual(body,{library_id:library,query:topic});
    assert.equal(extraHeaders?.[key],supported?version:undefined);
    answer(echo&&supported);
    return {version:1,has_more:false,threads:[{...thread(2),label:supported?'Later September':'September'}]};
  });
  const c=h.controller;
  await c.capabilities();assert.equal(c.state().questionSearch,false);
  assert.equal((await c.list({query:topic}))[0].label,'September');
  supported=true;await c.capabilities();
  assert.equal(c.state().questionSearch,true);assert.equal(c.state().filteringThreads,false);
  echo=false;await assert.rejects(c.list({query:topic}),e=>e.code==='invalid_response');
  assert.equal(c.state().threads.length,0);
  echo=true;assert.equal((await c.list({query:topic}))[0].label,'Later September');
  supported=false;await c.capabilities();
  assert.equal(c.state().questionSearch,false);assert.deepEqual(c.state().threads,[]);
});

test('related threads require topic lookup, an explicit new query and validated suggestions',async()=>{
  const key='X-PhotoHouse-Thread-Recall',profile='agent_thread_recall_v1',wording='seaside trip';
  const threadHeader={'X-PhotoHouse-Thread-Match':'questions-v1'};
  const row={...thread(2),label:'海边度假'};
  const suggestion={version:1,threads:[row],has_more:false,recall:'related'};
  let available=true,echo=true,reply=suggestion;
  const h=harness(async(path,{method,onResponse,extraHeaders})=>{
    const caps=path.includes('/capabilities?');
    const enabled=caps?available:echo;
    onResponse({ok:true,headers:new Headers({...threadHeader,...(enabled?{[key]:profile}:{})})});
    if(caps){
      assert.equal(extraHeaders[key],profile);
      return workspaceCaps({thread_search:true,thread_labels:true});
    }
    assert.equal(path,'/assistant/workspace/v1/thread-search');
    assert.equal(method,'POST');
    return reply;
  });
  const c=h.controller;
  await c.capabilities();
  assert(c.state().recallAvailable);
  assert.deepEqual(await c.list({query:wording}),[row]);
  assert.equal(c.state().recallOutcome,'related');
  assert.equal(c.matchesThreadQuery('  '+wording+' '),true);
  assert.equal(c.matchesThreadQuery('a different holiday'),false);
  assert.equal(c.matchesThreadQuery(null),false);
  assert(!JSON.stringify(c.state()).includes(wording),'search text stays out of the public snapshot');
  assert.equal(c.state().activeThread,null);
  assert.equal(h.calls.at(-1).extraHeaders[key],profile);
  assert.deepEqual(h.calls.at(-1).body,{library_id:library,query:wording});
  for(const invalid of [{recall:'unknown'},{recall:'none'},{recall:'unavailable'},
      {threads:[]},{threads:[{...row,label:null}]},{has_more:true},{concepts:[['sea']]},
      {threads:[row,{...row,thread_id:requestId},{...row,thread_id:'00000003-4444-4444-8444-000000000003'},
        {...row,thread_id:'00000004-4444-4444-8444-000000000004'}]}]){
    reply={...suggestion,...invalid};
    await assert.rejects(c.list({query:wording}),e=>e.code==='invalid_response');
  }
  echo=false;reply=suggestion;
  await assert.rejects(c.list({query:wording}),e=>e.code==='invalid_response');
  for(const recall of ['none','unavailable']){
    echo=true;reply={...suggestion,recall,threads:[]};
    await c.list({query:wording});
    assert.equal(c.state().recallOutcome,recall);
  }
  echo=false;reply={version:1,threads:[],has_more:false};
  await c.list();
  assert.equal(h.calls.at(-1).extraHeaders[key],undefined);
  assert.equal(c.state().recallOutcome,null);
  echo=true;reply=suggestion;await c.list({query:wording});
  available=false;await c.capabilities();
  assert.equal(c.state().recallAvailable,false);
  assert.equal(c.matchesThreadQuery(wording),false);
  assert.equal(c.state().recallOutcome,null);
  assert.deepEqual(c.state().threads,[]);
  echo=false;reply={version:1,threads:[row],has_more:false};
  await c.list({query:'海边'});
  assert.equal(h.calls.at(-1).extraHeaders[key],undefined);
  assert.equal(c.matchesThreadQuery('海边'),true);
  h.setScope({library:'other'});
  assert.equal(c.matchesThreadQuery('海边'),false);
  c.close();
  assert.equal(c.matchesThreadQuery('海边'),false);
});

test('local question vectors require opt-in, bound responses and current capabilities',async()=>{
  const match={'X-PhotoHouse-Thread-Match':'questions-v1'};
  const recall={...match,'X-PhotoHouse-Thread-Recall':'agent_thread_recall_v1'};
  const key='X-PhotoHouse-Question-Vectors',profile='local_questions_v1';
  const opted={...recall,[key]:profile};
  const row={...thread(2),label:'海边度假'};
  let allowed=opted,reply=opted,literal=false;
  const h=harness(async(path,{onResponse,extraHeaders})=>{
    const caps=path.includes('/capabilities?');
    onResponse({ok:true,headers:new Headers(caps?allowed:reply)});
    if(caps){
      assert.equal(extraHeaders[key],profile);
      return workspaceCaps({thread_search:true,thread_labels:true});
    }
    return {version:1,threads:[row],has_more:false,...(literal?{}:{recall:'related'})};
  });
  const c=h.controller;
  await c.capabilities();
  assert.deepEqual(await c.list({query:'trip'}),[row]);
  assert.equal(h.calls.at(-1).extraHeaders[key],profile);
  reply=recall;
  await assert.rejects(c.list({query:'trip'}),e=>e.code==='invalid_response');
  reply=match;literal=true;
  assert.deepEqual(await c.list({query:'海边'}),[row]);
  c.dismissSuggestions({rejected:true});
  assert.deepEqual(c.state().threads,[row],'a suggestion action cannot remove a literal match');
  assert.equal(c.state().recallOutcome,null);
  literal=false;reply=opted;await c.list({query:'trip'});
  allowed=recall;await c.capabilities();
  assert.deepEqual(c.state().threads,[]);
  await assert.rejects(c.list({query:'trip'}),e=>e.code==='invalid_response');
  assert.equal(h.calls.at(-1).extraHeaders[key],undefined);
  reply=recall;await c.list({query:'trip'});
  assert.equal(c.state().recallOutcome,'related');
});

function comparisonHarness(){
  const key='X-PhotoHouse-Thread-Compare';
  const standard={'X-PhotoHouse-Thread-Match':'questions-v1','X-PhotoHouse-Thread-Recall':'agent_thread_recall_v1',
    'X-PhotoHouse-Question-Vectors':'local_questions_v1'};
  const pair=[{...thread(2),label:'海边拾贝那天'},{...thread(1,requestId),label:'Camping by the shore'}];
  const scenario={pair,echo:true,answer:{recall:'comparison',threads:pair}};
  const h=harness(async(path,{body,extraHeaders,onResponse})=>{
    if(path.includes('/capabilities?')){
      onResponse({ok:true,headers:new Headers(standard)});
      return workspaceCaps({thread_search:true,thread_labels:true});
    }
    assert(path.endsWith('/thread-search'));
    assert.equal(extraHeaders[key],'pair-v1');
    if(body.compare&&scenario.gate)await scenario.gate.promise;
    onResponse({ok:true,headers:new Headers(scenario.echo?{...standard,[key]:'pair-v1'}:standard)});
    return {version:1,has_more:false,...(body.compare?scenario.answer:scenario.offer||{recall:'none',threads:[]})};
  });
  return {...h,scenario};
}
test('rejecting suggestions clears only the previews and never sends feedback or retries',async()=>{
  const {controller:c,calls,scenario,setScope}=comparisonHarness(),query='our family outing';
  scenario.echo=false;
  await c.capabilities();
  c.setDraft('Unsent message');
  for(const rows of [scenario.pair.slice(0,1),scenario.pair]){
    scenario.offer={recall:'related',threads:rows};
    await c.list({query});
    c.dismissSuggestions();
    assert.deepEqual(c.state().threads,rows,'typing and undo can restore a related result');
    const count=calls.length;
    c.dismissSuggestions({rejected:true});
    assert.equal(c.state().recallOutcome,'dismissed');
    assert.deepEqual(c.state().threads,[]);
    assert.equal(c.state().draft,'Unsent message');
    assert.equal(c.state().activeThread,null);
    assert(c.matchesThreadQuery(query));
    assert(!JSON.stringify(c.state()).includes(query));
    assert(!JSON.stringify(c.state()).includes(rows[0].label));
    assert.equal(calls.length,count);
  }
  for(const recall of ['none','unavailable']){
    scenario.offer={recall,threads:[]};
    await c.list({query});
    c.dismissSuggestions({rejected:true});
    assert.equal(c.state().recallOutcome,recall);
  }
  scenario.offer={recall:'dismissed',threads:[]};
  await assert.rejects(c.list({query}),e=>e.code==='invalid_response','dismissal is browser-only');
  scenario.offer={recall:'related',threads:scenario.pair};
  await c.list({query});
  c.dismissSuggestions({rejected:true});
  setScope({library:'other',generation:2});
  assert(!c.matchesThreadQuery(query));
  assert.equal(c.state().recallOutcome,null);
  assert.equal(c.state().draft,'');
});
test('comparison is a separate action on the unchanged topic, never an automatic conversation',async()=>{
  const {controller:c,calls,scenario}=comparisonHarness();
  const query='our seaside vacation',compare={query,compare:true};
  await c.capabilities();
  await assert.rejects(c.list(compare),e=>e.code==='invalid_input');
  assert.deepEqual(await c.list({query}),[]);
  assert.equal(c.state().recallOutcome,'offer');
  assert.equal(JSON.stringify(c.state()).includes(query),false);
  assert.deepEqual(calls.at(-1).body,{library_id:library,query});
  const count=calls.length;
  for(const ask of [{query:'new place',compare:true},{compare:true},{...compare,direction:'older'},{query,compare:1}]){
    await assert.rejects(c.list(ask),e=>e.code==='invalid_input');
  }
  assert.equal(calls.length,count);
  assert.deepEqual(await c.list(compare),scenario.pair);
  assert.deepEqual(calls.at(-1).body,{library_id:library,...compare});
  assert.equal(c.state().recallOutcome,'comparison');
  assert.equal(c.state().activeThread,null);
  c.dismissSuggestions({rejected:true});
  assert.equal(c.state().recallOutcome,'dismissed');
  assert.deepEqual(c.state().threads,[]);
  assert(c.matchesThreadQuery(query));
  await assert.rejects(c.list(compare),e=>e.code==='invalid_input');
  assert.equal(calls.length,count+1);
  scenario.echo=false;await c.list({query});
  assert.equal(c.state().recallOutcome,'none');
  await assert.rejects(c.list(compare),e=>e.code==='invalid_input');
});

test('comparison verifies the acknowledgement, both distinct previews and an empty response on drift',async()=>{
  const {controller:c,scenario}=comparisonHarness(),query='海边假期';
  const [a,b]=scenario.pair;
  await c.capabilities();
  for(const offer of [scenario.answer,{recall:'related',threads:[a]},{recall:'unavailable',threads:[]}]){
    scenario.offer=offer;
    await assert.rejects(c.list({query}),e=>e.code==='invalid_response');
  }
  scenario.offer=null;await c.list({query});
  for(const bad of [{threads:[a]},{threads:[a,a]},{threads:[a,{...b,label:a.label}]},{threads:[a,{...b,label:null}]},
    {recall:'related'},{has_more:true},{score:0.7},{threads:[a,{...b,library_id:'other'}]}]){
    scenario.answer={recall:'comparison',threads:scenario.pair,...bad};
    await assert.rejects(c.list({query,compare:true}),e=>e.code==='invalid_response');
    assert.deepEqual(c.state().threads,[]);
  }
  scenario.echo=false;scenario.answer={recall:'none',threads:[]};
  await assert.rejects(c.list({query,compare:true}),e=>e.code==='invalid_response');
  scenario.echo=true;await c.list({query,compare:true});
  assert.equal(c.state().recallOutcome,'none');
  assert.deepEqual(c.state().threads,[]);
});

test('late comparison cannot reopen either chat after cancellation, dismissal, scope or query change',async()=>{
  for(const event of ['query','cancel','switch','dismiss']){
    const {controller:c,scenario,setScope}=comparisonHarness(),query='our trip',abort=new AbortController();
    await c.capabilities();
    await c.list({query});scenario.gate=deferred();
    const pending=c.list({query,compare:true,signal:abort.signal});
    if(event==='query')await c.list({query:'a new question'});
    if(event==='cancel')abort.abort();
    if(event==='switch')setScope({account:'other',generation:2});
    if(event==='dismiss')c.dismissSuggestions();
    scenario.gate.resolve();
    await assert.rejects(pending,e=>e.code===(event==='cancel'?'aborted':'scope_changed'));
    assert.deepEqual(c.state().threads,[]);
    assert.notEqual(c.state().recallOutcome,'comparison');
  }
});

const dayHeader='X-PhotoHouse-Thread-Day';
const dayProfile='day-v1';
const daySearchHeaders={'X-PhotoHouse-Thread-Match':'questions-v1',
  'X-PhotoHouse-Thread-Recall':'agent_thread_recall_v1','X-PhotoHouse-Question-Vectors':'local_questions_v1'};
function daySearchHarness(){
  const empty={version:1,has_more:false,recall:'none',threads:[]};
  const rows=[{...thread(2),label:'海边拾贝那天'},{...thread(1,requestId),label:'Camping by the shore'},
    {...thread(1,'33333333-3333-4333-8333-333333333333'),label:'The evening walk'}];
  const acknowledged={...daySearchHeaders,[dayHeader]:dayProfile};
  const scenario={capabilityHeaders:daySearchHeaders,searchHeaders:acknowledged,dayHeaders:acknowledged,
    search:{...empty},day:{...empty,recall:'day',threads:rows},rows};
  const h=harness(async(path,{body,onResponse})=>{
    if(path.includes('/capabilities?')){
      onResponse({ok:true,headers:new Headers(scenario.capabilityHeaders)});
      return workspaceCaps({thread_search:true,thread_labels:true});
    }
    if(path.startsWith('/assistant/workspace/v1/threads?'))return {version:1,threads:[],has_more:false};
    assert.equal(path,'/assistant/workspace/v1/thread-search');
    if(body.same_day&&scenario.pending){
      scenario.pending.started.resolve();
      await scenario.pending.gate.promise;
    }
    onResponse?.({ok:true,headers:new Headers(body.same_day?scenario.dayHeaders:scenario.searchHeaders)});
    return body.same_day?scenario.day:scenario.search;
  });
  return {...h,scenario};
}

test('explicit day browse is offered by an acknowledged expansion and keeps the original topic',async()=>{
  const query='our seaside vacation';
  const {controller:c,calls,scenario}=daySearchHarness();
  await c.capabilities();
  c.setDraft('Keep this unsent');
  assert.equal(c.state().dayAvailable,false);
  for(const recall of ['related','none','unavailable','offer']){
    scenario.search={version:1,has_more:false,recall:recall==='offer'?'none':recall,
      threads:recall==='related'?scenario.rows.slice(0,1):[]};
    scenario.searchHeaders={...daySearchHeaders,[dayHeader]:dayProfile,
      ...(recall==='offer'?{'X-PhotoHouse-Thread-Compare':'pair-v1'}:{})};
    await c.list({query});
    assert.equal(c.state().recallOutcome,recall);
    assert.equal(c.state().dayAvailable,true);
    assert.deepEqual(calls.at(-1).body,{library_id:library,query});
    assert.equal(calls.at(-1).extraHeaders[dayHeader],dayProfile);
  }
  for(const rows of [scenario.rows.slice(0,1),scenario.rows,[]]){
    await c.list({query});
    const recall=rows.length?'day':'none';
    scenario.day={version:1,has_more:false,recall,threads:rows};
    assert.deepEqual(await c.list({query,sameDay:true}),rows);
    const request=calls.at(-1);
    assert.equal(request.path,'/assistant/workspace/v1/thread-search');
    assert.equal(request.method,'POST');
    assert.deepEqual(request.body,{library_id:library,query,same_day:true});
    for(const [header,value] of Object.entries({...daySearchHeaders,[dayHeader]:dayProfile})){
      assert.equal(request.extraHeaders[header],value);
    }
    assert.equal(c.state().recallOutcome,rows.length?'day':'day_empty');
    assert.equal(c.state().dayAvailable,false);
    assert.equal(c.state().activeThread,null);
    assert.equal(c.state().draft,'Keep this unsent');
    assert.equal(JSON.stringify(c.state()).includes(query),false);
    const count=calls.length;
    await assert.rejects(c.list({query,sameDay:true}),{code:'invalid_input'});
    assert.equal(calls.length,count);
  }
  await c.list({query});
  const pair=scenario.rows.slice(0,2);
  scenario.search={version:1,has_more:false,recall:'comparison',threads:pair};
  assert.deepEqual(await c.list({query,compare:true}),pair);
  assert.equal(c.state().recallOutcome,'comparison');
  assert.equal(c.state().dayAvailable,true);
  scenario.day={version:1,has_more:false,recall:'day',threads:scenario.rows};
  assert.deepEqual(await c.list({query,sameDay:true}),scenario.rows);
  assert.equal(c.state().dayAvailable,false);
});

test('explicit day browse requires the current opted-in first page and cannot combine with comparison',async()=>{
  const query='seaside';
  const {controller:c,calls,scenario,setScope}=daySearchHarness();
  const day={query,sameDay:true};
  await c.capabilities();
  await assert.rejects(c.list(day),{code:'invalid_input'});
  for(const headers of [daySearchHeaders,{...daySearchHeaders,[dayHeader]:'old-version'}]){
    scenario.searchHeaders=headers;
    await c.list({query});
    assert.equal(c.state().dayAvailable,false);
    const count=calls.length;
    await assert.rejects(c.list(day),{code:'invalid_input'});
    assert.equal(calls.length,count);
  }
  scenario.searchHeaders={...daySearchHeaders,[dayHeader]:dayProfile,'X-PhotoHouse-Thread-Compare':'pair-v1'};
  await c.list({query});
  assert.equal(c.state().dayAvailable,true);
  const count=calls.length;
  for(const invalid of [{sameDay:true},{query:'a different topic',sameDay:true},{query,sameDay:1},
    {...day,direction:'older'},{...day,direction:'newer'},{...day,compare:true}]){
    await assert.rejects(c.list(invalid),{code:'invalid_input'});
  }
  assert.equal(calls.length,count);
  for(const header of Object.keys(daySearchHeaders)){
    const downgraded={...daySearchHeaders};delete downgraded[header];
    scenario.capabilityHeaders=downgraded;
    await c.capabilities();
    assert.equal(c.state().dayAvailable,false,header);
    const before=calls.length;
    await assert.rejects(c.list(day),{code:'invalid_input'});
    assert.equal(calls.length,before);
    const preview=scenario.search,headers=scenario.searchHeaders;
    const match=downgraded['X-PhotoHouse-Thread-Match'];
    const recall=match&&downgraded['X-PhotoHouse-Thread-Recall'];
    const expands=Boolean(recall);
    scenario.search={version:1,has_more:false,threads:[],...(expands?{recall:'none'}:{})};
    scenario.searchHeaders={...(match?{'X-PhotoHouse-Thread-Match':match}:{}),
      ...(recall?{'X-PhotoHouse-Thread-Recall':recall}:{})};
    await c.list({query});
    assert.equal(calls.at(-1).extraHeaders?.[dayHeader],undefined,header);
    assert.equal(c.state().dayAvailable,false,header);
    scenario.search=preview;scenario.searchHeaders=headers;
    scenario.capabilityHeaders=daySearchHeaders;
    await c.capabilities();await c.list({query});
  }
  setScope({library:'other',generation:2});
  await assert.rejects(c.list(day),{code:'invalid_input'});
  assert.equal(c.state().dayAvailable,false);
  assert.deepEqual(c.state().threads,[]);
});

test('explicit day browse refuses unsolicited results and invalid day response bodies',async()=>{
  const query='seaside';
  const {controller:c,scenario}=daySearchHarness();
  const goodSearch=scenario.search,goodDay=scenario.day,[a,b,d]=scenario.rows;
  await c.capabilities();
  scenario.search=goodDay;
  await assert.rejects(c.list({query}),{code:'invalid_response'});
  assert.deepEqual(c.state().threads,[]);
  scenario.search=goodSearch;
  for(const invalid of [{threads:[]},{threads:[a,a]},{threads:[a,{...b,label:null}]},
    {threads:[a,{...b,library_id:'other'}]},
    {threads:[a,b,d,{...thread(1,'44444444-4444-4444-8444-444444444444'),label:'After dinner'}]},
    {recall:'none'},{recall:'related'},{recall:'unavailable',threads:[]},{recall:'day_empty',threads:[]},
    {has_more:true},{score:0.7}]){
    await c.list({query});
    scenario.day={...goodDay,...invalid};
    await assert.rejects(c.list({query,sameDay:true}),{code:'invalid_response'});
    assert.deepEqual(c.state().threads,[]);
  }
});

test('explicit day browse requires exact response acknowledgments and rejects a comparison acknowledgment',async()=>{
  const query='seaside';
  const {controller:c,scenario}=daySearchHarness();
  await c.capabilities();
  const acknowledged=scenario.dayHeaders;
  const missingHeaders=Object.keys(acknowledged).map(header=>{
    const headers={...acknowledged};delete headers[header];return headers;
  });
  for(const headers of [...missingHeaders,{...acknowledged,[dayHeader]:'DAY-V1'},
    ...['pair-v1','pair-v2',''].map(value=>({...acknowledged,'X-PhotoHouse-Thread-Compare':value}))]){
    await c.list({query});
    scenario.dayHeaders=headers;
    await assert.rejects(c.list({query,sameDay:true}),{code:'invalid_response'});
    assert.deepEqual(c.state().threads,[]);
  }
  await c.list({query});
  scenario.day={version:1,has_more:false,recall:'none',threads:[]};
  scenario.dayHeaders=daySearchHeaders;
  await assert.rejects(c.list({query,sameDay:true}),{code:'invalid_response'});
});

test('late explicit day browse cannot overwrite a new query, cancellation, library or capability change',async()=>{
  for(const event of ['query','cancel','switch','disable']){
    const query='seaside',abort=new AbortController();
    const {controller:c,scenario,setScope}=daySearchHarness();
    await c.capabilities();await c.list({query});
    const started=deferred(),gate=deferred();scenario.pending={started,gate};
    const pending=c.list({query,sameDay:true,signal:abort.signal});
    await Promise.race([started.promise,pending.then(()=>assert.fail('day browse never reached the request gate'))]);
    if(event==='query'){
      scenario.search={version:1,has_more:false,threads:[scenario.rows[0]]};
      scenario.searchHeaders={'X-PhotoHouse-Thread-Match':'questions-v1'};
      await c.list({query:'today'});
    }else if(event==='cancel')abort.abort();
    else if(event==='switch')setScope({library:'other',generation:2});
    else {
      scenario.capabilityHeaders={'X-PhotoHouse-Thread-Match':'questions-v1'};
      await c.capabilities();
    }
    gate.resolve();
    await assert.rejects(pending,{code:event==='cancel'?'aborted':'scope_changed'});
    assert.deepEqual(c.state().threads,event==='query'?[scenario.rows[0]]:[]);
    assert.notEqual(c.state().recallOutcome,'day');
  }
});

test('late suggestions cannot change a new search, cancelled request or different library',async()=>{
  const headers=new Headers({'X-PhotoHouse-Thread-Match':'questions-v1','X-PhotoHouse-Thread-Recall':'agent_thread_recall_v1'});
  for(const event of ['query','cancel','switch','disable','reject']){
    const gate=deferred(),abort=new AbortController();
    let available=true;
    const h=harness(async(path,{onResponse,body})=>{
      if(path.includes('/capabilities?')){
        onResponse({ok:true,headers:available?headers:new Headers({'X-PhotoHouse-Thread-Match':'questions-v1'})});
        return workspaceCaps({thread_search:true,thread_labels:true});
      }
      if(body.query==='today'){
        onResponse({ok:true,headers:new Headers({'X-PhotoHouse-Thread-Match':'questions-v1'})});
        return {version:1,threads:[{...thread(1),label:'today'}],has_more:false};
      }
      if(body.query==='seaside')await gate.promise;
      onResponse({ok:true,headers});
      return {version:1,threads:[{...thread(2),label:'海边'}],has_more:false,recall:'related'};
    });
    const c=h.controller;await c.capabilities();
    if(event==='reject')await c.list({query:'holiday'});
    const late=c.list({query:'seaside',signal:abort.signal});
    if(event==='reject')c.dismissSuggestions({rejected:true});
    if(event==='switch')h.setScope({library:'other',generation:2});
    if(event==='cancel')abort.abort();
    if(event==='query')await c.list({query:'today'});
    if(event==='disable'){available=false;await c.capabilities();}
    gate.resolve();
    await assert.rejects(late,e=>e.code===(event==='cancel'?'aborted':'scope_changed'));
    assert.equal(c.state().recallOutcome,event==='reject'?'dismissed':null);
    assert.deepEqual(c.state().threads.map(r=>r.label),event==='query'?['today']:[]);
  }
});

test('complete natural preference requests use only the existing setting values',()=>{
  const examples=[
    ['I prefer short answers and slower speech.',{reply_length:'brief',voice_pace:'slow'}],
    ['Please remember that I prefer English replies, short answers and slower speech.',{locale:'en',reply_length:'brief',voice_pace:'slow'}],
    ['我更喜欢中文回复、简短的回答和慢一点的语速。',{locale:'zh',reply_length:'brief',voice_pace:'slow'}],
    ['Please remember to keep replies short and speak more slowly',{reply_length:'brief',voice_pace:'slow'}],
    ['以后用中文回答，简短一点，语速慢一点',{locale:'zh',reply_length:'brief',voice_pace:'slow'}],
    ['以后 用中文回答 简短一点 语速慢一点',{locale:'zh',reply_length:'brief',voice_pace:'slow'}],
    ['Please reply in English keep replies short speak slowly',{locale:'en',reply_length:'brief',voice_pace:'slow'}],
    ['Reply in English, keep replies short, and speak slowly',{locale:'en',reply_length:'brief',voice_pace:'slow'}],
    ['用英文回答',{locale:'en'}],
    ['Please reply in English',{locale:'en'}],
    ['Could you please answer in Mandarin?',{locale:'zh'}],
    ['Speak more slowly',{voice_pace:'slow'}],
    ['请把语速调慢一点，谢谢。',{voice_pace:'slow'}],
    ['以后简短一点',{reply_length:'brief'}],
    ['Can you speak at your normal pace and use standard search reply length, please?',{voice_pace:'normal',reply_length:'standard'}],
    ['请用正常语速说话，回复用标准长度。',{voice_pace:'normal',reply_length:'standard'}],
    ['Use automatic language and set search reply length to automatic',{locale:null,reply_length:null}],
    ['用默认语言回答，搜索回复长度设为自动',{locale:null,reply_length:null}]
  ];
  for(const [words,changes] of examples){
    const intent=preferenceIntent(words);
    assert.deepEqual(intent,{kind:'set',changes},words);
    assert.ok(Object.isFrozen(intent)&&Object.isFrozen(intent.changes),words);
  }
  for(const words of ['What are my preferences?','Show me my assistant preferences please','我的偏好是什么','请问，我的助手偏好是什么？']){
    assert.deepEqual(preferenceIntent(words),{kind:'show'},words);
  }
  for(const words of ['Reset my assistant preferences','Could you reset my assistant preferences, please?','重置我的助手偏好','请把我的助手偏好恢复默认。']){
    assert.deepEqual(preferenceIntent(words),{kind:'reset'},words);
  }
});

test('preference recognition leaves mixed, ambiguous, quoted and conditional requests alone',()=>{
  for(const words of [
    null,{},'', 'x'.repeat(241),'“用英文回答”','"Speak more slowly"','Please reply in "English"',
    'Reply in English or Chinese','Reply in English and reply in Chinese','用中文回答并用英文回答',
    '请简短一点或者按标准长度回复','Speak more slowly and speak normally','慢一点','Use my language',
    'I prefer photos from September', 'I prefer English and Chinese', 'I prefer shorter videos', '短一点', '我喜欢中文电影',
    'Please reply in English and find my photos','用英文回答，播放第一个视频','Speak more slowly in the next video',
    'Keep replies shorter for this result','用英文回答这条','What are my preferences? Show me the video.',
    'If I ask, reply in English','Could you speak more slowly if I start playback?','以后不要用英文回答',
    "Don't reset my assistant preferences",'Remember to reset my assistant preferences','以后重置我的助手偏好',
    'Please remember my password is example and use English','请记住门锁密码是1234','Speak slowly\nReply in English',
    'Speak slowly and','Speak slowly, and','请用英文回答和','Reset my preferences','Delete my private data',
  ])assert.equal(preferenceIntent(words),null,String(words));
});

const prefReply=(revision,values={})=>({version:1,locale:null,reply_length:null,voice_pace:null,revision,...values});

test('late preference reads cannot overwrite or return settings from before an accepted update',async()=>{
  const delayed=deferred();
  let reads=0;
  const h=harness(async(_,options)=>{
    if(options.method==='GET')return ++reads===1?prefReply(4,{locale:'zh'}):delayed.promise;
    assert.equal(options.method,'PUT');
    assert.deepEqual(options.body,{library_id:library,expected_revision:4,reply_length:'brief',voice_pace:'slow'});
    return prefReply(5,{locale:'zh',reply_length:'brief',voice_pace:'slow'});
  });
  await h.controller.readPreferences();
  const oldRead=h.controller.readPreferences();
  const updated=await h.controller.updatePreferences({reply_length:'brief',voice_pace:'slow'},{expectedRevision:4});
  delayed.resolve(prefReply(4,{locale:'zh'}));
  await assert.rejects(oldRead,e=>e.code==='conflict');
  assert.equal(h.controller.state().preferences,updated);
  assert.deepEqual(h.changes.filter(snapshot=>snapshot.preferences).map(snapshot=>snapshot.preferences.revision),[4,5]);
});

test('equal preference revisions must describe the same settings and late writes cannot regress them',async()=>{
  const delayed=deferred();
  let current=prefReply(4,{locale:'zh'});
  const h=harness(async(_,options)=>options.method==='GET'?current:delayed.promise);
  const initial=await h.controller.readPreferences();
  assert.equal(await h.controller.readPreferences(),initial);
  current=prefReply(4,{locale:'en'});
  await assert.rejects(h.controller.readPreferences(),e=>e.code==='invalid_response');
  assert.equal(h.controller.state().preferences,initial);
  const oldWrite=h.controller.updatePreferences({voice_pace:'slow'});
  current=prefReply(6,{locale:'en',voice_pace:'normal'});
  const latest=await h.controller.readPreferences();
  delayed.resolve(prefReply(5,{locale:'zh',voice_pace:'slow'}));
  await assert.rejects(oldWrite,e=>e.code==='conflict');
  assert.equal(h.controller.state().preferences,latest);
});

test('preference writes acknowledge one revision and exactly the confirmed values',async()=>{
  for(const wrong of [
    prefReply(8,{locale:'zh',voice_pace:'slow'}),prefReply(10,{locale:'zh',voice_pace:'slow'}),
    prefReply(9,{locale:'zh',voice_pace:'normal'}),prefReply(9,{locale:'en',voice_pace:'slow'}),
  ]){
    const h=harness(async(_,options)=>options.method==='GET'?prefReply(8,{locale:'zh'}):wrong);
    const before=await h.controller.readPreferences();
    await assert.rejects(h.controller.updatePreferences({voice_pace:'slow'}),e=>e.code==='invalid_response');
    assert.equal(h.controller.state().preferences,before);
  }
  let reply=prefReply(9,{locale:'zh'});
  const h=harness(async(path,options)=>{
    if(options.method==='GET')return prefReply(8,{locale:'zh'});
    assert.ok(path.endsWith('/preferences/reset'));
    assert.equal(options.method,'POST');
    assert.deepEqual(options.body,{library_id:library,expected_revision:8});
    return reply;
  });
  const before=await h.controller.readPreferences();
  await assert.rejects(h.controller.resetPreferences({expectedRevision:7}),e=>e.code==='conflict');
  await assert.rejects(h.controller.updatePreferences({locale:'en'},{expectedRevision:7}),e=>e.code==='conflict');
  assert.equal(h.calls.length,1);
  await assert.rejects(h.controller.resetPreferences({expectedRevision:8}),e=>e.code==='invalid_response');
  assert.equal(h.controller.state().preferences,before);
  reply=prefReply(9);
  assert.deepEqual(await h.controller.resetPreferences({expectedRevision:8}),{locale:null,reply_length:null,voice_pace:null,revision:9});
});

test('preference mutations copy the requested settings before awaiting initialization and fence scope changes',async()=>{
  const delayed=deferred(),put=deferred();
  const h=harness(async(_,options)=>options.method==='GET'?delayed.promise:put.promise);
  const changes={locale:'en'};
  const update=h.controller.updatePreferences(changes,{expectedRevision:2});
  changes.locale='zh';
  delayed.resolve(prefReply(2));
  put.resolve(prefReply(3,{locale:'en'}));
  assert.equal((await update).locale,'en');
  assert.deepEqual(h.calls[1].body,{library_id:library,expected_revision:2,locale:'en'});

  const old=deferred();
  const next=harness(async(_,options)=>options.method==='GET'?prefReply(2):old.promise);
  await next.controller.readPreferences();
  const pending=next.controller.updatePreferences({locale:'en'});
  next.setScope({library:'library-b',generation:2});
  old.resolve(prefReply(3,{locale:'en'}));
  await assert.rejects(pending,e=>e.code==='scope_changed');
  assert.equal(next.controller.state().preferences,null);
  assert.equal(next.calls[1].signal.aborted,true);
});

const asset=(id='42',lib=library)=>({id,kind:'image',width:640,height:480,duration_sec:null,taken_at:'2024-04-05 12:13:14',thumbnail_url:`/assets/${id}/thumbnail?library=${encodeURIComponent(lib)}`});
const context=(lib=library)=>({library_id:lib,binding:'a'.repeat(64),fingerprint:'b'.repeat(64),filters:{},visible_ids:['42'],total:1});
const contextualResult=(overrides={})=>({version:1,kind:'results',reply:'Found 1 photo.',context:context(),filters:{},items:[asset()],total:1,has_more:false,effect:null,...overrides});
const searchContext=filters=>({library_id:library,binding:'a'.repeat(64),fingerprint:'b'.repeat(64),filters,visible_ids:['42'],total:1,search_version:2});
const searchResult=(overrides={})=>{const filters={people:{ids:['7'],match:'all'},text:'海边',date:{from:'2024-04-01',to:'2024-04-30'},media:['image'],tags:{ids:['8'],match:'any'},locations:['9']};return {version:2,kind:'results',reply:'Found 1 photo.',context:searchContext(filters),filters,items:[{...asset(),match_reasons:[{source:'photo_memory',source_id:'note-101',revision:2},{source:'edited_caption',source_id:'12',revision:'c'.repeat(64)},{source:'generated_caption',source_id:'13',revision:'d'.repeat(64)},{source:'reviewed_person',source_id:'7'},{source:'capture_date',value:'2024-04-05'}]}],total:1,has_more:false,effect:null,interpretation:{date_basis:'capture',people:[{id:'7',label:'示例人物'}],tags:[{id:'8',label:'海边'}],locations:[{id:'9',label:'示例地点'}],perspective:{label:'示例家庭视角'}},...overrides};};

function wavChunk(name,payload){const part=new Uint8Array(8+payload.length+(payload.length&1)),view=new DataView(part.buffer);for(let i=0;i<4;i++)part[i]=name.charCodeAt(i);view.setUint32(4,payload.length,true);part.set(payload,8);return part;}
function pcmWav({channels=1,rate=16000,bits=16,dataBytes=320,ancillary=false,badByteRate=false}={}){
  const align=channels*(bits/8),format=new Uint8Array(16),fv=new DataView(format.buffer);fv.setUint16(0,1,true);fv.setUint16(2,channels,true);fv.setUint32(4,rate,true);fv.setUint32(8,rate*align+(badByteRate?1:0),true);fv.setUint16(12,align,true);fv.setUint16(14,bits,true);
  const data=new Uint8Array(dataBytes),chunks=[];if(ancillary)chunks.push(wavChunk('JUNK',new Uint8Array([1,2,3])));chunks.push(wavChunk('fmt ',format),wavChunk('data',data));if(ancillary)chunks.push(wavChunk('LIST',new Uint8Array([4,5])));
  const length=12+chunks.reduce((sum,chunk)=>sum+chunk.length,0),bytes=new Uint8Array(length),view=new DataView(bytes.buffer),label=(at,value)=>[...value].forEach((c,i)=>bytes[at+i]=c.charCodeAt(0));
  label(0,'RIFF');view.setUint32(4,length-8,true);label(8,'WAVE');let offset=12;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return new Blob([bytes],{type:'audio/wav'});
}
function fakeWav(){return pcmWav();}
async function preparedSpeech({headers,autoSpeechResponse=true,audio=fakeWav(),reply='Question reply.'}={}){
  const ids=[threadId,requestId,'33333333-3333-4333-8333-333333333333'];
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:contextualResult({reply})};
    if(path.includes('/speech'))return audio;throw Error(`unexpected ${path}`);
  },{ids,autoSpeechResponse,speechHeaders:headers});
  await h.controller.capabilities();await h.controller.create();await h.controller.send('question');return h;
}

test('reply speech capability is optional and must be boolean',()=>{
  assert.equal(validateCapabilities(workspaceCaps()).reply_speech,false);
  assert.equal(validateCapabilities(workspaceCaps({reply_speech:true})).reply_speech,true);
  assert.throws(()=>validateCapabilities(workspaceCaps({reply_speech:'yes'})),e=>e.code==='invalid_response');
});

test('only a fresh private completion can request scoped reply audio',async()=>{
  const speechId='33333333-3333-4333-8333-333333333333';let wav=fakeWav();
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:contextualResult({reply:'家'.repeat(200)})};
    if(path.endsWith(`/requests/${requestId}/speech`)){assert.equal(options.method,'POST');return wav;}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,speechId]});
  await h.controller.capabilities();await h.controller.create();h.controller.setDraft('find photos');
  const completed=await h.controller.send();assert.equal(completed.recovered,false);assert.equal(h.controller.state().speechReady,true);assert.equal(h.controller.state().speechReplyBytes,600);
  const audio=await h.controller.speakReply();assert.equal(audio,wav);
  const call=h.calls.at(-1);assert.equal(call.path,`/assistant/workspace/v1/threads/${threadId}/requests/${requestId}/speech`);
  assert.deepEqual(call.body,{library_id:library,expected_revision:1});
  assert.deepEqual(call.extraHeaders,{'X-PhotoHouse-Request-Id':speechId,'X-PhotoHouse-Parent-Request-Id':requestId});
  assert.equal(call.responseType,'blob');assert.equal(Object.hasOwn(call.body,'text'),false);assert.equal(Object.hasOwn(call.body,'context'),false);assert.equal(Object.hasOwn(call.body,'language'),false);
});

test('reply speech accepts bounded PCM WAV variants and ancillary RIFF chunks',async()=>{
  for(const audio of [
    pcmWav({channels:2,rate:44100,bits:24,dataBytes:600,ancillary:true}),
    pcmWav({channels:2,rate:48000,bits:32,dataBytes:384000}),
    pcmWav({channels:1,rate:8000,bits:8,dataBytes:240000,ancillary:true})
  ]){const h=await preparedSpeech({audio});assert.equal(await h.controller.speakReply(),audio);}
});

test('reply speech rejects overlong or internally inconsistent PCM WAV',async()=>{
  for(const audio of [pcmWav({rate:8000,bits:8,dataBytes:240001}),pcmWav({channels:2,rate:44100,bits:24,badByteRate:true})]){
    const h=await preparedSpeech({audio});await assert.rejects(h.controller.speakReply(),e=>e.code==='invalid_response');
  }
});

test('reply speech requires genuine successful no-store audio response metadata',async()=>{
  const badHeaders=[
    {'X-PhotoHouse-Tracking':'disabled'},
    {'X-PhotoHouse-Receipt-Status':'failed'},
    {'X-PhotoHouse-Request-Id':'44444444-4444-4444-8444-444444444444'},
    {'Content-Type':'application/json'},
    {'Cache-Control':'private, no-cache'},
    {'Content-Encoding':'gzip'}
  ];
  for(const headers of badHeaders){const h=await preparedSpeech({headers});await assert.rejects(h.controller.speakReply(),e=>e.code==='invalid_response');}
  const missing=await preparedSpeech({autoSpeechResponse:false});await assert.rejects(missing.controller.speakReply(),e=>e.code==='invalid_response');
});

test('local speech source wipe is safe after lock or close',async()=>{
  const locked=await preparedSpeech();locked.setScope({locked:true});assert.doesNotThrow(()=>locked.controller.discardSpeechSource());assert.equal(locked.controller.state().speechReady,false);
  const closed=await preparedSpeech();closed.controller.close();assert.doesNotThrow(()=>closed.controller.discardSpeechSource());
});

test('scope and source are rechecked after asynchronous WAV validation',async()=>{
  const gate=deferred(),started=deferred(),audio=fakeWav(),original=audio.arrayBuffer.bind(audio);Object.defineProperty(audio,'arrayBuffer',{value:()=>{started.resolve();return gate.promise;}});
  const h=await preparedSpeech({audio});const speech=h.controller.speakReply();await started.promise;await h.controller.send('newer question');gate.resolve(await original());
  await assert.rejects(speech,e=>e.code==='aborted');
});

test('recovered completions and over-limit replies never request speech',async()=>{
  const speechId='33333333-3333-4333-8333-333333333333';let recovered=true,reply='x',speechPosts=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,options.body.thread_id)};
    if(path.endsWith('/turns'))return {...envelope('completed',recovered,1),request_id:options.body.request_id,result:contextualResult({reply})};
    if(path.includes('/speech')){speechPosts++;return fakeWav();}throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,speechId]});
  await h.controller.capabilities();await h.controller.create();await h.controller.send('question');
  assert.equal(h.controller.state().speechReady,false);await assert.rejects(h.controller.speakReply(),e=>e.code==='invalid_input');
  recovered=false;reply='家'.repeat(201);await h.controller.send('second question');assert.equal(h.controller.state().speechReady,true);assert.equal(h.controller.state().speechReplyBytes,603);
  await assert.rejects(h.controller.speakReply(),e=>e.code==='invalid_input');assert.equal(speechPosts,0);
});

test('late reply audio is fenced when a newer turn invalidates its source',async()=>{
  const speechId='33333333-3333-4333-8333-333333333333',gate=deferred(),started=deferred();let turn=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns')){turn++;return {...envelope('completed',false,turn),request_id:options.body.request_id};}
    if(path.includes('/speech')){started.resolve();await gate.promise;return fakeWav();}throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,speechId,'44444444-4444-4444-8444-444444444444']});
  await h.controller.capabilities();await h.controller.create();await h.controller.send('first');
  const speech=h.controller.speakReply();await started.promise;await h.controller.send('new turn');gate.resolve();
  await assert.rejects(speech,e=>e.code==='aborted');assert.equal(h.controller.state().speechReady,true);assert.equal(h.controller.state().speechReplyBytes,new TextEncoder().encode('Found 1 photo.').length);
});

test('strict result grammar accepts clarification and unsupported, and binds result to this library',()=>{
  for(const kind of ['clarification','unsupported'])assert.equal(validateResult(contextualResult({kind}),library).kind,kind);
  assert.throws(()=>validateResult(contextualResult({context:context('library-b')}),library),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(contextualResult({items:[asset('43')]}),library),e=>e.code==='invalid_response');
  assert.equal(validateResult(contextualResult({context:null,filters:null,items:[],total:0,has_more:false}),library).context,null);
});

test('open effects are allowed only on fresh POSTs and point to a visible item',()=>{
  const opened=contextualResult({kind:'open',reply:'Opening result.',effect:{type:'open_asset',asset_id:'42'}});
  assert.equal(validateResult(opened,library,false).effect.asset_id,'42');
  assert.throws(()=>validateResult(opened,library,true),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult({...opened,effect:{type:'open_asset',asset_id:'43'}},library,false),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult({...opened,kind:'results'},library,false),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(contextualResult({items:[{...asset(),thumbnail_url:'https://photohouse.invalid/assets/42/thumbnail?library=library-a'}]}),library,false),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(contextualResult({items:[{...asset(),width:true}]}),library),e=>e.code==='invalid_response');
  assert.throws(()=>validateResult(contextualResult({items:[{...asset(),unexpected:'source binding'}]}),library),e=>e.code==='invalid_response');
});

test('POST replay may be recovered, GET requires recovered and both enforce fixed error codes',()=>{
  const post={...envelope('completed',true,1),result:contextualResult()};
  assert.equal(validateEnvelope(post,threadId,requestId,library,'POST').recovered,true);
  const recoveredOpen={...post,result:contextualResult({kind:'open',effect:{type:'open_asset',asset_id:'42'}})};
  assert.throws(()=>validateEnvelope(recoveredOpen,threadId,requestId,library,'POST'),e=>e.code==='invalid_response');
  assert.throws(()=>validateEnvelope({...post,recovered:false},threadId,requestId,library,'GET'),e=>e.code==='invalid_response');
  assert.throws(()=>validateEnvelope({...post,error:'raw provider failure'},threadId,requestId,library,'POST'),e=>e.code==='invalid_response');
  const failed={version:1,thread_id:threadId,request_id:requestId,status:'failed',revision:0,recovered:true,error:'assistant_unavailable',result:null};
  assert.equal(validateEnvelope(failed,threadId,requestId,library,'GET').error,'assistant_unavailable');
  assert.throws(()=>validateEnvelope({...failed,error:'raw provider failure'},threadId,requestId,library,'GET'),e=>e.code==='invalid_response');
});

test('thread read hydrates only one latest request, honors hydrate false, and never promotes stale result revision',async()=>{
  const detail={version:1,thread:thread(4),exchanges:[exchange(4)],latest_request_id:requestId,has_older_exchanges:true};
  const h=harness(async(path)=>path.includes('/requests/')?{...envelope('completed',true,3),result:contextualResult()}:detail);
  const read=await h.controller.read(threadId);
  assert.equal(h.calls.length,2);assert.equal(h.calls.at(-1).method,'GET');
  assert.equal(read.has_older_exchanges,true);assert.equal(read.current_result,null);assert.equal(read.context_state,'stale');
  assert.equal(Object.hasOwn(read.latest_request,'result'),false);
  assert.equal(h.controller.state().activeThread.revision,3);assert.equal(h.controller.state().revision,3);
  const other=harness(async()=>detail);await other.controller.read(threadId,{hydrate:false});
  assert.equal(other.calls.length,1);assert.equal(other.controller.state().contextState,'unloaded');
});

test('opening a different chat commits its history and result together, only after a successful read',async t=>{
  const other='33333333-3333-4333-8333-333333333333';
  for(const fault of ['detail','receipt','hydration','invalid','closed panel','late read','library change','denied']){
    await t.test(fault,async()=>{
      const ready=deferred(),resume=deferred(),releases=[];
      const fail=()=>{throw Object.assign(new Error('synthetic service fault'),{status:fault==='denied'?403:503});};
      let attempt=0;
      const h=harness(async path=>{
        const target=path.includes('/threads/'+other),id=target?other:threadId;
        const receipt=path.includes('/requests/');
        if(target&&!receipt)attempt++;
        if(target&&attempt===1){
          if(fault==='detail'&&!receipt)fail();
          if(receipt){
            if(fault==='invalid')return {version:42};
            if(fault==='receipt'||fault==='denied')fail();
            if(fault==='late read'||fault==='library change'){ready.resolve();await resume.promise;}
          }
        }
        if(!receipt)return detail(1,1,false,{thread:thread(1,id),latest_request_id:requestId});
        return {...envelope('completed',true),thread_id:id,result:contextualResult({reply:target?'Earlier question':'Current question'})};
      },{hydrateResults:async(v,{threadId:id})=>{
        if(id===other&&attempt===1&&fault==='hydration')fail();
        return v;
      }});
      const c=h.controller;
      await c.read(threadId);c.setDraft('Unsent question');
      h.changes.length=0;
      const open=()=>c.read(other,{beforeSwitch:()=>{
        if(attempt===1&&fault==='closed panel')return false;
        releases.push(c.state().activeThread.thread_id);
      }});
      const blocked=open();
      if(fault==='late read'||fault==='library change'){
        await ready.promise;
        assert.equal(c.state().historyDetail.thread.thread_id,threadId);
        assert.equal(c.state().currentResult.reply,'Current question');
        if(fault==='library change')h.setScope({library:'library-b',generation:2});
        else await c.read(threadId);
        resume.resolve();
      }
      const code=({'denied':'access_denied','invalid':'invalid_response','late read':'scope_changed',
        'library change':'scope_changed','closed panel':'scope_changed'})[fault]||'request_failed';
      await assert.rejects(blocked,e=>e.code===code);
      assert.deepEqual(releases,[]);
      assert(!h.changes.some(s=>s.historyDetail?.thread.thread_id===other));
      const state=c.state();
      if(fault==='denied'||fault==='library change'){
        assert.equal(state.locked,fault==='denied');
        assert.equal(state.activeThread,null);assert.equal(state.currentResult,null);
        assert.equal(state.draft,'');assert.equal(state.historyDetail,null);
        return;
      }
      assert.equal(state.draft,'Unsent question');
      assert.equal(state.historyDetail.thread.thread_id,threadId);
      assert.equal(state.currentResult.reply,'Current question');
      assert.equal(state.activeThread.thread_id,threadId);
      assert.equal(attempt,1,'no automatic retry');
      await open();
      assert.deepEqual(releases,[threadId]);
      assert.equal(c.state().currentResult.reply,'Earlier question');
      assert.equal(c.state().historyDetail.thread.thread_id,other);
      assert.equal(c.state().activeThread.thread_id,other);
      assert.equal(c.state().draft,'Unsent question');
      assert(h.calls.every(r=>r.method==='GET'));
    });
  }
});

test('a busy page cannot be orphaned by a failed switch and an earlier pending question still requires recovery',async()=>{
  const other='33333333-3333-4333-8333-333333333333',started=deferred(),resume=deferred();
  let available=false;
  const h=harness(async path=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path.includes('/history?')){
      started.resolve();await resume.promise;
      return {version:1,thread_id:threadId,snapshot_revision:2,before_revision:2,
        exchanges:[exchange(1)],has_older_exchanges:false,next_before_revision:null};
    }
    if(path.includes('/threads/'+threadId+'?'))return detail(2,2,true);
    if(!available)throw Object.assign(new Error('interrupted'),{status:503});
    return detail(1,1,false,{thread:thread(1,other),
      pending_turn:{version:1,revision:1,request_id:requestId,text:'Previous question'}});
  });
  const c=h.controller;await c.capabilities();await c.read(threadId);
  const loading=c.older();await started.promise;
  const during=h.calls.length;
  try{await assert.rejects(c.read(other),e=>e.code==='conflict');}
  finally{resume.resolve();await loading;}
  assert.equal(h.calls.length,during);
  assert.equal(c.state().historyLoading,false);
  assert.equal(c.state().historyDetail.exchanges.length,2);
  await assert.rejects(c.read(other),e=>e.status===503);
  assert.equal(c.state().historyDetail.exchanges.length,2);
  available=true;await c.read(other);
  assert.equal(c.state().pendingTurn.thread_id,other);
  assert.equal(c.state().pendingTurn.mode,'reopened');
  const prior=h.calls.length;
  await assert.rejects(c.read(threadId),e=>e.code==='conflict');
  await assert.rejects(c.send('new question'),e=>e.code==='conflict');
  assert.equal(h.calls.length,prior);
});

test('history remains readable when its latest committed result is expired or its context changed',async()=>{
  const exchange={exchange_id:'44444444-4444-4444-8444-444444444444',request_id:requestId,revision:4,created_at:stamp,expires_at:'2026-11-11T00:00:00Z',input_text:'find old photos',reply:'Saved reply.',cards:[{type:'media',count:1,actionable:false}],receipt_count:0};
  for(const status of [404,409]){
    const detail={version:1,thread:thread(4),exchanges:[exchange],latest_request_id:requestId,has_older_exchanges:true};
    const h=harness(async(path)=>{if(path.includes('/requests/'))throw Object.assign(new Error('secret provider/body detail'),{status});return detail;});
    const read=await h.controller.read(threadId);
    assert.equal(read.exchanges[0].reply,'Saved reply.');
    assert.equal(read.has_older_exchanges,true);
    assert.equal(read.context_state,'requires_search');
    assert.equal(read.current_result,null);
    assert.equal(Object.hasOwn(read,'latest_request'),false);
    assert.equal(h.controller.state().revision,4);
    assert.equal(h.controller.state().currentResult,null);
    assert.deepEqual(h.calls.map(x=>x.method),['GET','GET']);
  }
});

test('authorization denial locks and clears client state until scope generation changes',async()=>{
  const h=harness(async()=>{throw Object.assign(new Error('secret details'),{status:401});});
  h.controller.setDraft('private text');
  await assert.rejects(h.controller.list(),e=>e.code==='access_denied'&&e.status===401);
  assert.equal(h.controller.state().locked,true);
  assert.equal(h.controller.state().draft,'');
  assert.deepEqual(h.controller.state().threads,[]);
  await assert.rejects(h.controller.list(),e=>e.code==='scope_changed');
  assert.equal(h.calls.length,1);
  h.setScope({generation:2});
  assert.equal(h.controller.state().locked,false);
});

test('pending turn blocks read and create until recovery or explicit abandonment',async()=>{
  const h=harness(async(path,options)=>{if(path.endsWith('/threads'))return {version:1,thread:thread(0,options.body.thread_id)};if(path.endsWith('/turns'))throw Error('ambiguous');if(path.includes('/requests/'))return {version:1,thread_id:threadId,request_id:requestId,status:'pending',revision:0,recovered:true,error:null,result:null};throw Error('unexpected');},{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.create();h.controller.setDraft('preserve me');await assert.rejects(h.controller.send());
  await assert.rejects(h.controller.read(threadId),e=>e.code==='conflict');
  await assert.rejects(h.controller.create(),e=>e.code==='conflict');
  await h.controller.recover(threadId,requestId);assert.equal(h.controller.state().pendingTurn.status,'pending');
  assert.equal(h.controller.abandonPending(),'preserve me');assert.equal(h.controller.state().pendingTurn,null);
  const created=await h.controller.create();assert.equal(created.thread.thread_id,'33333333-3333-4333-8333-333333333333');
  assert.equal(h.controller.state().draft,'preserve me');
});

test('failed recovery clears the blocker and preserves the original draft for a new explicit turn',async()=>{
  const h=harness(async(path)=>{if(path.endsWith('/threads'))return {version:1,thread:thread()};if(path.endsWith('/turns'))throw Error('ambiguous');if(path.includes('/requests/'))return {version:1,thread_id:threadId,request_id:requestId,status:'interrupted',revision:0,recovered:true,error:'turn_interrupted',result:null};throw Error('unexpected');},{ids:[threadId,requestId]});
  await h.controller.create();h.controller.setDraft('find this');await assert.rejects(h.controller.send());
  const recovered=await h.controller.recover(threadId,requestId);
  assert.equal(recovered.status,'interrupted');assert.equal(h.controller.state().pendingTurn,null);
  assert.equal(h.controller.state().draft,'find this');
});

test('safe JSON rejects duplicate keys and raw responses over 256 KiB',()=>{
  assert.throws(()=>safeJson('{"x":1,"x":2}'),e=>e.code==='invalid_response');
  assert.throws(()=>safeJson(`{"text":"${'x'.repeat(262145)}"}`),e=>e.code==='invalid_response');
});

test('late completion cannot hydrate or publish after a different thread read takes ownership',async()=>{
  const otherId='33333333-3333-4333-8333-333333333333',gate=deferred(),started=deferred();let hydrated=0;
  const detail1={version:1,thread:thread(1),exchanges:[],latest_request_id:requestId};
  const detail2={version:1,thread:thread(0,otherId),exchanges:[]};
  const h=harness(async(path)=>{if(path.includes(`/threads/${threadId}/requests/`)){started.resolve();await gate.promise;return {...envelope('completed',true,1),result:contextualResult()};}
    return path.startsWith(`/assistant/workspace/v1/threads/${threadId}?`)?detail1:detail2;},{hydrateResults:async value=>{hydrated++;return value;}});
  const first=h.controller.read(threadId);await started.promise;const second=await h.controller.read(otherId,{hydrate:false});gate.resolve();await assert.rejects(first);
  assert.equal(second.thread.thread_id,otherId);assert.equal(h.controller.state().activeThread.thread_id,otherId);assert.equal(hydrated,0);
});

test('changing threads aborts an already running result hydration',async()=>{
  const otherId='33333333-3333-4333-8333-333333333333',gate=deferred(),hydrating=deferred();let aborted=false;
  const detail1={version:1,thread:thread(1),exchanges:[],latest_request_id:requestId};
  const detail2={version:1,thread:thread(0,otherId),exchanges:[]};
  const h=harness(async(path)=>path.includes('/requests/')?{...envelope('completed',true,1),result:contextualResult()}:
    path.startsWith(`/assistant/workspace/v1/threads/${threadId}?`)?detail1:detail2,
  {hydrateResults:async(value,{signal})=>{hydrating.resolve();signal.addEventListener('abort',()=>{aborted=true;});await gate.promise;return value;}});
  const first=h.controller.read(threadId);await hydrating.promise;
  const second=await h.controller.read(otherId,{hydrate:false});
  gate.resolve();await assert.rejects(first);
  assert.equal(aborted,true);
  assert.equal(second.thread.thread_id,otherId);
  assert.equal(h.controller.state().activeThread.thread_id,otherId);
  assert.equal(h.controller.state().currentResult,null);
});

test('history capabilities default off, labels are strictly opted in, and safe Unicode plain text is accepted',async()=>{
  const base=workspaceCaps();
  assert.equal(validateCapabilities(base).thread_labels,false);
  assert.equal(validateCapabilities(base).history_paging,false);
  assert.throws(()=>validateCapabilities({...base,history_paging:'true'}),e=>e.code==='invalid_response');
  const label='家庭 📷 <b>夏天</b>';
  assert.equal(validateThread({...thread(),label},library,true).label,label);
  assert.equal(validateThread({...thread(),label:null},library,true).label,null);
  for(const invalid of ['',`😀`.repeat(65),'  ', 'bad\u0001label'])
    assert.throws(()=>validateThread({...thread(),label:invalid},library,true),e=>e.code==='invalid_response');
  assert.throws(()=>validateThread({...thread(),label:'unexpected'},library),e=>e.code==='invalid_response');
  assert.throws(()=>validateThread(thread(),library,true),e=>e.code==='invalid_response');

  const off=harness(async()=>({version:1,threads:[thread()]}));
  await off.controller.list();
  assert.equal(off.calls[0].path,`/assistant/workspace/v1/threads?library_id=${library}`);
  const on=harness(async(path)=>path.includes('/capabilities?')?workspaceCaps({thread_labels:true}):
    {version:1,threads:[{...thread(),label}]});
  await on.controller.capabilities();
  const optedIn=await on.controller.list();
  assert.equal(optedIn[0].label,label);
  assert.match(on.calls[1].path,/include_labels=true/);
});

test('explicit older pages are validated, merged once, and preserve draft and grounded context',async()=>{
  const detail45={...detail(26,45,true,{latest_request_id:requestId})};
  const page6to25={version:1,thread_id:threadId,snapshot_revision:45,before_revision:26,
    exchanges:Array.from({length:20},(_,i)=>exchange(i+6)),has_older_exchanges:true,next_before_revision:6};
  const page1to5={version:1,thread_id:threadId,snapshot_revision:45,before_revision:6,
    exchanges:Array.from({length:5},(_,i)=>exchange(i+1)),has_older_exchanges:false,next_before_revision:null};
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=${library}`)return detail45;
    if(path.includes('/requests/'))return {...envelope('completed',true,45),result:contextualResult()};
    if(path.includes('/history?')&&path.includes('before_revision=26'))return page6to25;
    if(path.includes('/history?')&&path.includes('before_revision=6'))return page1to5;
    throw Error(`unexpected request ${options.method} ${path}`);
  });
  await h.controller.capabilities();
  const initial=await h.controller.read(threadId);
  assert.equal(initial.exchanges.length,20);
  assert.equal(h.controller.state().historyDetail.snapshot_revision,45);
  assert.equal(h.controller.state().historyDetail.before_revision,26);
  assert.equal(h.controller.state().currentResult.kind,'results');
  h.controller.setDraft('keep this draft');
  assert.equal(h.calls.filter(c=>c.path.includes('/history?')).length,0);
  const first=await h.controller.older();
  assert.equal(first.exchanges.length,40);
  assert.deepEqual(first.exchanges.map(x=>x.revision),Array.from({length:40},(_,i)=>i+6));
  assert.equal(first.before_revision,6);assert.equal(first.has_older_exchanges,true);
  const second=await h.controller.older();
  assert.equal(second.exchanges.length,45);
  assert.deepEqual(second.exchanges.map(x=>x.revision),Array.from({length:45},(_,i)=>i+1));
  assert.equal(second.has_older_exchanges,false);assert.equal(second.before_revision,null);
  assert.equal(h.controller.state().draft,'keep this draft');
  assert.equal(h.controller.state().currentResult.kind,'results');
  assert.equal(h.controller.state().contextState,'ready');
  assert.equal(h.controller.state().historyRefreshRequired,false);
  assert.deepEqual(h.calls.filter(c=>c.path.includes('/history?')).map(c=>c.method),['GET','GET']);
});

test('history page validator rejects envelope, cursor, ordering and size mismatches',()=>{
  const valid={version:1,thread_id:threadId,snapshot_revision:45,before_revision:26,
    exchanges:[exchange(6),exchange(25)],has_older_exchanges:true,next_before_revision:6};
  assert.equal(validateHistoryPage(valid,threadId,library,45,26).exchanges.length,2);
  const malformed=[
    {...valid,extra:true},
    {...valid,thread_id:'33333333-3333-4333-8333-333333333333'},
    {...valid,snapshot_revision:44},
    {...valid,before_revision:25},
    {...valid,exchanges:[exchange(25),exchange(6)]},
    {...valid,exchanges:[exchange(6),exchange(6,'33333333-3333-4333-8333-333333333333')]},
    {...valid,exchanges:[exchange(6),exchange(25)],next_before_revision:25},
    {...valid,exchanges:[],has_older_exchanges:true,next_before_revision:1},
    {...valid,exchanges:Array.from({length:21},(_,i)=>exchange(i+1)),has_older_exchanges:false,next_before_revision:null},
    {...valid,exchanges:[exchange(26)]},
  ];
  for(const value of malformed)assert.throws(()=>validateHistoryPage(value,threadId,library,45,26),e=>e.code==='invalid_response');
});

test('an expired history snapshot requires an explicit detail refresh and never merges the page',async()=>{
  const h=harness(async(path)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path.includes('/history?'))throw Object.assign(new Error('revision changed'),{status:409});
    return detail(26,45,true);
  });
  await h.controller.capabilities();await h.controller.read(threadId,{hydrate:false});
  const before=h.controller.state().historyDetail.exchanges.map(x=>x.exchange_id);
  await assert.rejects(h.controller.older(),e=>e.status===409);
  assert.equal(h.controller.state().historyRefreshRequired,true);
  assert.equal(h.controller.state().historyDetail.history_stale,true);
  assert.deepEqual(h.controller.state().historyDetail.exchanges.map(x=>x.exchange_id),before);
  assert.equal(h.calls.filter(c=>c.path.includes('/history?')).length,1);
});

test('starting a new thread and deleting the active thread clear owned history',async()=>{
  const newId='33333333-3333-4333-8333-333333333333';
  const h=harness(async(path,options)=>{
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,options.body.thread_id)};
    if(path.includes('/history?'))return {version:1,thread_id:threadId,snapshot_revision:1,before_revision:1,exchanges:[],has_older_exchanges:false,next_before_revision:null};
    if(path.includes(`/threads/${threadId}?`))return detail(1,1,true);
    if(path.includes(`/threads/${newId}?`))return {version:1,thread:thread(0,newId),exchanges:[]};
    if(path===`/assistant/workspace/v1/threads/${newId}`&&options.method==='DELETE')return {deleted:true,thread_id:newId};
    throw Error(`unexpected ${options.method} ${path}`);
  },{ids:[newId]});
  await h.controller.read(threadId,{hydrate:false});
  assert.ok(h.controller.state().historyDetail);
  await h.controller.create();
  assert.equal(h.controller.state().historyDetail,null);
  await h.controller.read(newId,{hydrate:false});
  assert.ok(h.controller.state().historyDetail);
  await h.controller.delete(newId);
  assert.equal(h.controller.state().historyDetail,null);
});

test('engine-off reads retain history without request hydration and server labels are requested only when advertised',async()=>{
  const label='Summer photos';
  const h=harness(async(path)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({available:false,server_owned_turns:false,thread_labels:true});
    if(path.includes('/threads?'))return {version:1,threads:[{...thread(),label}]};
    if(path.includes('/threads/')&&path.includes('?'))return detail(1,1,false,{latest_request_id:requestId});
    throw Error('unexpected request');
  });
  await h.controller.capabilities();
  const rows=await h.controller.list();
  assert.equal(rows[0].label,label);
  assert.match(h.calls[1].path,/include_labels=true/);
  const read=await h.controller.read(threadId);
  assert.equal(read.exchanges.length,1);
  assert.equal(read.context_state,'unloaded');
  assert.deepEqual(h.calls.map(c=>c.method),['GET','GET','GET']);
  assert.equal(h.calls.some(c=>c.path.includes('/requests/')),false);
});

test('turn and recovery invalidate paging until an explicit latest detail reload',async()=>{
  let revisionNow=2;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path.endsWith('/threads'))return {version:1,thread:thread()};
    if(path.includes('/history?'))return {version:1,thread_id:threadId,snapshot_revision:revisionNow,before_revision:1,exchanges:[],has_older_exchanges:false,next_before_revision:null};
    if(path.includes(`/threads/${threadId}?`))return detail(1,2,true,{thread:thread(revisionNow)});
    if(path.endsWith('/turns')){revisionNow=3;throw Error('ambiguous');}
    if(path.includes('/requests/'))return envelope('completed',true,3);
    throw Error(`unexpected ${options.method} ${path}`);
  },{ids:[threadId,requestId]});
  await h.controller.capabilities();await h.controller.create();
  await h.controller.read(threadId,{hydrate:false});h.controller.setDraft('keep after uncertainty');
  await assert.rejects(h.controller.send());
  assert.equal(h.controller.state().historyRefreshRequired,true);
  assert.equal(h.controller.state().historyDetail.history_stale,true);
  assert.equal(h.controller.state().draft,'keep after uncertainty');
  h.controller.setDraft('separate unsent draft');
  await h.controller.recover(threadId,requestId);
  assert.equal(h.controller.state().historyRefreshRequired,true);
  assert.equal(h.controller.state().draft,'separate unsent draft');
  const refreshed=await h.controller.read(threadId,{hydrate:false});
  assert.equal(refreshed.snapshot_revision,3);
  assert.equal(h.controller.state().historyRefreshRequired,false);
});

test('history paging is stale fenced by scope changes and the 200 exchange cap',async()=>{
  const gate=deferred(),started=deferred();
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path.includes(`/threads/${threadId}?`))return detail(181,200,true);
    if(path.includes('/history?')){started.resolve();await gate.promise;if(options.signal.aborted){const e=new Error('aborted');e.name='AbortError';throw e;}return {version:1,thread_id:threadId,snapshot_revision:200,before_revision:181,exchanges:Array.from({length:20},(_,i)=>exchange(i+161)),has_older_exchanges:true,next_before_revision:161};}
    throw Error('unexpected request');
  });
  await h.controller.capabilities();await h.controller.read(threadId,{hydrate:false});
  const pending=h.controller.older();await started.promise;h.setScope({account:'account-b',library:'library-b',generation:2});gate.resolve();
  await assert.rejects(pending);assert.equal(h.controller.state().historyDetail,null);
  assert.equal(h.calls.at(-1).signal.aborted,true);

  // Rebuild a full 200-row buffer and verify a page cannot push it beyond the cap.
  let pageNo=0;
  const capped=harness(async(path)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({history_paging:true});
    if(path.includes(`/threads/${threadId}?`))return detail(221,240,true);
    if(path.includes('/history?')){pageNo++;const before=Number(new URLSearchParams(path.split('?')[1]).get('before_revision'));const values=Array.from({length:20},(_,i)=>exchange(before-20+i));const hasOlder=before>21;return {version:1,thread_id:threadId,snapshot_revision:240,before_revision:before,exchanges:values,has_older_exchanges:hasOlder,next_before_revision:hasOlder?before-20:null};}
    throw Error('unexpected request');
  });
  await capped.controller.capabilities();await capped.controller.read(threadId,{hydrate:false});
  while(capped.controller.state().historyDetail.exchanges.length<180)await capped.controller.older();
  const before=capped.controller.state().historyDetail;
  await assert.rejects(capped.controller.older(),error=>error.code==='invalid_response');
  assert.equal(capped.controller.state().historyDetail,before);
  assert.equal(before.exchanges.length,180);
});

test('saved-memory capability probe is explicit, exact, and fail closed',async()=>{
  let answer=savedMemoryCapabilities(true);
  const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();assert(path.endsWith('/saved-memory-capabilities?library_id=library-a'));return answer;});
  assert.equal(h.controller.state().savedMemoryAvailable,false);assert.equal(h.calls.length,0,'reading state performs no probe');
  assert.equal(await h.controller.savedMemoryCapabilities(),false);assert.equal(h.calls.length,0,'saved-memory probe requires known base capabilities');
  await h.controller.capabilities();assert.equal(await h.controller.savedMemoryCapabilities(),true);assert.equal(h.calls.length,2);assert.equal(h.calls[1].method,'GET');
  assert.equal(h.controller.state().savedMemoryAvailable,true);
  const disabled=harness(async(path)=>path.includes('/capabilities?')?workspaceCaps():savedMemoryCapabilities(false));await disabled.controller.capabilities();assert.equal(await disabled.controller.savedMemoryCapabilities(),false);assert.equal(disabled.controller.state().savedMemoryAvailable,false);
  for(answer of [undefined,{version:1,available:'yes'},{version:1,available:true,extra:true}]){
    const malformed=harness(async(path)=>path.includes('/capabilities?')?workspaceCaps():answer);await malformed.controller.capabilities();assert.equal(await malformed.controller.savedMemoryCapabilities(),false);assert.equal(malformed.controller.state().savedMemoryAvailable,false);
  }
  for(const status of [404,503]){
    const unavailable=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();throw Object.assign(new Error('private detail'),{status});});await unavailable.controller.capabilities();
    assert.equal(await unavailable.controller.savedMemoryCapabilities(),false);assert.equal(unavailable.controller.state().savedMemoryAvailable,false);
  }
  for(const status of [401,403]){
    const denied=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();throw Object.assign(new Error('private detail'),{status});});await denied.controller.capabilities();
    await assert.rejects(denied.controller.savedMemoryCapabilities(),error=>error.code==='access_denied'&&error.status===status);
    assert.equal(denied.controller.state().savedMemoryAvailable,false);assert.equal(denied.controller.state().locked,true);
  }
});

test('saved-memory probe is scope fenced and stale capability is cleared on base capability loss, scope and close',async()=>{
  const gate=deferred(),started=deferred();
  const h=harness(async(path)=>{if(path.includes('/saved-memory-capabilities')){started.resolve();await gate.promise;return savedMemoryCapabilities(true);}if(path.includes('/capabilities?'))return workspaceCaps();return workspaceCaps({server_owned_turns:false});});
  await h.controller.capabilities();
  const pending=h.controller.savedMemoryCapabilities();await started.promise;h.setScope({account:'account-b',library:'library-b',generation:2});gate.resolve();
  await assert.rejects(pending,error=>error.code==='scope_changed');assert.equal(h.controller.state().savedMemoryAvailable,false);

  let baseAvailable=false;const current=harness(async(path)=>path.includes('/saved-memory-capabilities')?savedMemoryCapabilities(true):workspaceCaps({server_owned_turns:baseAvailable}));
  await current.controller.capabilities();assert.equal(await current.controller.savedMemoryCapabilities(),false);
  assert.equal(await current.controller.savedMemoryCapabilities(),false,'a feature probe cannot override known base capability loss');
  baseAvailable=true;await current.controller.capabilities();assert.equal(await current.controller.savedMemoryCapabilities(),true);current.controller.close();assert.equal(current.controller.state().savedMemoryAvailable,false);
});

test('saved-memory followup probe is independent, exact, and optional',async()=>{
  for(const status of [404,503]){
    const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);throw Object.assign(new Error('optional route unavailable'),{status});});
    await h.controller.capabilities();await h.controller.savedMemoryCapabilities();
    assert.equal(await h.controller.savedMemoryFollowupCapabilities(),false);assert.equal(h.controller.state().savedMemoryAvailable,true);
    assert.equal(h.controller.state().savedMemoryFollowupAvailable,false);
  }
  for(const answer of [undefined,{version:1,available:'yes'},{version:1,available:true,extra:true}]){
    const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);return answer;});
    await h.controller.capabilities();await h.controller.savedMemoryCapabilities();assert.equal(await h.controller.savedMemoryFollowupCapabilities(),false);
  }
  const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);return savedMemoryFollowupCapabilities(true);});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();assert.equal(await h.controller.savedMemoryFollowupCapabilities(),true);
  assert.equal(h.calls.at(-1).method,'GET');assert.match(h.calls.at(-1).path,/saved-memory-followup-capabilities\?library_id=library-a$/);
});

test('an optional followup 403 is rechecked against base capabilities before preserving private state',async()=>{
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-reader-capabilities'))return savedMemoryReaderCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))throw Object.assign(new Error('unknown optional route'),{status:403});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),request_id:options.body.request_id,result:memoryResult()};
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReaderCapabilities();
  await h.controller.create();await h.controller.send('find saved memories');const result=h.controller.state().currentResult;
  assert.equal(h.controller.state().savedMemoryReaderReady,true);assert.equal(h.controller.state().speechReady,true);
  assert.equal(await h.controller.savedMemoryFollowupCapabilities(),false);
  assert.equal(h.calls.filter(call=>call.path.includes('/capabilities?')).length,2,'403 revalidates the existing base route');
  assert.equal(h.controller.state().locked,false);assert.equal(h.controller.state().currentResult,result);
  assert.equal(h.controller.state().savedMemoryAvailable,true);assert.equal(h.controller.state().savedMemoryReaderReady,true);
  assert.equal(h.controller.state().speechReady,true,'optional route denial preserves explicit reply speech');
});

test('an optional followup 403 revokes private state when base capability revalidation is denied',async()=>{
  let baseReads=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?')){baseReads++;if(baseReads===1)return workspaceCaps();throw Object.assign(new Error('authorization lost'),{status:401});}
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))throw Object.assign(new Error('unknown optional route'),{status:403});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    throw Error(`unexpected ${path}`);
  },{ids:[threadId]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();
  await assert.rejects(h.controller.savedMemoryFollowupCapabilities(),error=>error.code==='access_denied');
  assert.equal(baseReads,2);assert.equal(h.controller.state().locked,true);assert.equal(h.controller.state().activeThread,null);
});

test('a late 403 base recheck cannot bind followup support across a scope change',async()=>{
  const gate=deferred(),started=deferred();let baseReads=0;
  const h=harness(async(path)=>{
    if(path.includes('/capabilities?')){baseReads++;if(baseReads===1)return workspaceCaps();started.resolve();await gate.promise;return workspaceCaps();}
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))throw Object.assign(new Error('unknown optional route'),{status:403});
    throw Error(`unexpected ${path}`);
  });
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();
  const probe=h.controller.savedMemoryFollowupCapabilities();await started.promise;
  h.setScope({account:'account-b',library:'library-b',generation:2});gate.resolve();
  await assert.rejects(probe,error=>error.code==='scope_changed');
  assert.equal(h.controller.state().account,'account-b');assert.equal(h.controller.state().savedMemoryFollowupAvailable,false);
});

test('fresh saved-memory followup sends exact parent after End and refreshes the current anchor',async()=>{
  let turns=0;
  const second='33333333-3333-4333-8333-333333333333';
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))return savedMemoryFollowupCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turns++;return {...envelope('completed',false,turns),request_id:options.body.request_id,result:memoryResult()};}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,second]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryFollowupCapabilities();
  await h.controller.create();await h.controller.send('find saved memories');
  assert.equal(h.controller.state().savedMemoryFollowupReady,true);
  h.controller.discardSpeechSource();assert.equal(h.controller.state().savedMemoryFollowupReady,true,'End only revokes speech, not the explicit text followup anchor');
  await h.controller.send('what is the first saved memory about');
  const followup=h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1);
  assert.deepEqual(followup.body,{library_id:library,request_id:second,expected_revision:1,text:'what is the first saved memory about',accepts:['saved_memory_cards_v1'],memory_parent:{request_id:requestId,revision:1}});
  assert.equal(h.controller.state().savedMemoryFollowupReady,true,'a fresh cards result owns a new followup anchor');
});

test('saved-memory parent is omitted after media result or history reload',async()=>{
  let turns=0;const ids=[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555'];
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))return savedMemoryFollowupCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turns++;return {...envelope('completed',false,turns),request_id:options.body.request_id,result:turns===1?memoryResult():result};}
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=${library}`)return detail(1,3);
    throw Error(`unexpected ${path}`);
  },{ids});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();assert.equal(await h.controller.savedMemoryFollowupCapabilities(),true);
  await h.controller.create();await h.controller.send('find saved memories');assert.equal(h.controller.state().savedMemoryFollowupReady,true);
  await h.controller.send('show photos');assert.deepEqual(h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1).body.memory_parent,{request_id:requestId,revision:1});
  assert.equal(h.controller.state().currentResult.kind,'results');assert.equal(h.controller.state().savedMemoryFollowupReady,false);
  await h.controller.send('show another photo');assert.equal(Object.hasOwn(h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1).body,'memory_parent'),false,'a media result cannot seed a memory parent');
  await h.controller.read(threadId,{hydrate:false});assert.equal(h.controller.state().currentResult,null);
  await h.controller.send('continue search');assert.equal(Object.hasOwn(h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1).body,'memory_parent'),false,'history reload cannot seed a memory parent');
});

test('clarification and recovered completions never seed saved-memory parents',async()=>{
  let turns=0;const ids=[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-followup-capabilities'))return savedMemoryFollowupCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turns++;if(turns===1)return {...envelope('completed',false,1),request_id:options.body.request_id,result:memoryClarification()};throw Error('lost response');}
    if(path.includes(`/requests/${ids[2]}`))return {...envelope('completed',true,2),request_id:ids[2],result};
    throw Error(`unexpected ${path}`);
  },{ids});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryFollowupCapabilities();await h.controller.create();
  await h.controller.send('find a saved memory');assert.equal(h.controller.state().savedMemoryFollowupReady,false);
  await assert.rejects(h.controller.send('introduce these memories'));
  assert.equal(Object.hasOwn(h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1).body,'memory_parent'),false,'clarification has no source cohort');
  await h.controller.recover(threadId,ids[2]);assert.equal(h.controller.state().currentResult.kind,'results');
  await assert.rejects(h.controller.send('what is the first saved memory about'));
  assert.equal(Object.hasOwn(h.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).at(-1).body,'memory_parent'),false,'a recovered completion has no fresh display anchor');
});

test('saved-memory reader probe is optional and preserves fresh cards when unavailable',async()=>{
  const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);if(path.includes('/saved-memory-reader-capabilities'))throw Object.assign(new Error('old server'),{status:404});if(path.endsWith('/threads')&&h.controller.state().pendingCreation)return {version:1,thread:thread()};if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};throw Error(`unexpected ${path}`);},{ids:[threadId,requestId]});
  await h.controller.capabilities();assert.equal(await h.controller.savedMemoryCapabilities(),true);assert.equal(await h.controller.savedMemoryReaderCapabilities(),false);
  await h.controller.create();await h.controller.send('find saved memories');
  assert.equal(h.controller.state().currentResult.kind,'memory_cards');assert.equal(h.controller.state().savedMemoryReaderAvailable,false);
  assert.equal(h.calls.some(call=>call.path.includes('/memory-cards/')),false);
});

test('a failed switch cancels an old reader request without disabling the current story or its speech',async()=>{
  const other='33333333-3333-4333-8333-333333333333',started=deferred(),gate=deferred();
  let retry=false;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-reader-capabilities'))return savedMemoryReaderCapabilities(true);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path.includes('/memory-cards/0?')){
      started.resolve();await gate.promise;
      return {version:1,kind:'story',reader:{id:memoryBinding.id,revision:memoryBinding.revision,type:'story'}};
    }
    if(path.includes('/threads/'+other+'?')){
      if(!retry)throw Object.assign(new Error('temporarily unavailable'),{status:503});
      return detail(1,1,false,{thread:thread(1,other)});
    }
    throw Error('unexpected request');
  },{ids:[threadId,requestId]});
  const c=h.controller;
  await c.capabilities();await c.savedMemoryCapabilities();await c.savedMemoryReaderCapabilities();
  await c.savedMemorySpeechCapabilities();await c.create();await c.send('find saved memories');
  assert(c.state().speechReady&&c.state().savedMemoryReaderReady);
  const card=c.openMemoryCard(0,()=>true);await started.promise;
  await assert.rejects(c.read(other),e=>e.status===503);
  gate.resolve();await assert.rejects(card,e=>e.code==='scope_changed');
  assert(c.state().speechReady&&c.state().savedMemoryReaderReady,'earlier actions should still be available');
  assert.equal((await c.openMemoryCard(0,()=>true)).kind,'story');
  retry=true;await c.read(other);
  assert.equal(c.state().speechReady,false);assert.equal(c.state().savedMemoryReaderReady,false);
});

test('saved-memory reader GET is bound to a fresh card, exact revision and current scope',async()=>{
  const reader={version:1,id:memoryBinding.id,revision:memoryBinding.revision,type:'story',title:'Saved story'};
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);if(path.includes('/saved-memory-reader-capabilities'))return savedMemoryReaderCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=library-a`)return detail(1,1);
    if(path.includes('/memory-cards/0?'))return {version:1,kind:'story',reader};throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();assert.equal(await h.controller.savedMemoryReaderCapabilities(),true);await h.controller.create();await h.controller.send('find saved memories');
  const result=h.controller.state().currentResult,postCount=h.calls.filter(call=>call.method==='POST').length;
  const handoff=await h.controller.openMemoryCard(0,(kind,value)=>kind==='story'&&value.id===memoryBinding.id);
  assert.equal(handoff.kind,'story');assert.equal(handoff.reader,reader);assert.equal(handoff.card.id,memoryBinding.id);
  assert.equal(h.calls.at(-1).method,'GET');assert.match(h.calls.at(-1).path,new RegExp(`/threads/${threadId}/requests/${requestId}/memory-cards/0\\?library_id=library-a&expected_revision=1`));
  assert.equal(h.calls.filter(call=>call.method==='POST').length,postCount);assert.equal(h.controller.state().currentResult,result);
  await assert.rejects(h.controller.openMemoryCard(1,()=>true),error=>error.code==='invalid_input');
  h.controller.setDraft('keep typed draft');
  await h.controller.read(threadId,{hydrate:false});assert.equal(h.controller.state().currentResult,null);
  await assert.rejects(h.controller.openMemoryCard(0,()=>true),error=>error.code==='invalid_input');
  assert.equal(h.controller.state().draft,'keep typed draft');
});

test('late reader handoffs cannot outlive a new turn or account and library scope',async()=>{
  const gate=deferred(),started=deferred();let turns=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);if(path.includes('/saved-memory-reader-capabilities'))return savedMemoryReaderCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){turns++;return turns===1?{...envelope('completed',false,1),result:memoryResult()}:{...envelope('completed',false,2),request_id:options.body.request_id,result};}
    if(path.includes('/memory-cards/0?')){started.resolve();await gate.promise;return {version:1,kind:'story',reader:{id:memoryBinding.id,revision:memoryBinding.revision,type:'story'}};}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'44444444-4444-4444-8444-444444444444']});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReaderCapabilities();await h.controller.create();await h.controller.send('find saved memories');
  const opening=h.controller.openMemoryCard(0,()=>true);await started.promise;await h.controller.send('show photos');gate.resolve();
  await assert.rejects(opening,error=>error.code==='scope_changed');assert.equal(h.controller.state().currentResult.kind,'results');
  assert.equal(h.controller.state().openingMemoryCard,false);
  const delayed=deferred(),arrived=deferred();
  const scoped=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);if(path.includes('/saved-memory-reader-capabilities'))return savedMemoryReaderCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path.includes('/memory-cards/0?')){arrived.resolve();await delayed.promise;return {version:1,kind:'story',reader:{id:memoryBinding.id,revision:memoryBinding.revision,type:'story'}};}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId]});
  await scoped.controller.capabilities();await scoped.controller.savedMemoryCapabilities();await scoped.controller.savedMemoryReaderCapabilities();await scoped.controller.create();await scoped.controller.send('find saved memories');
  const stale=scoped.controller.openMemoryCard(0,()=>true);await arrived.promise;scoped.setScope({account:'account-b',library:'library-b',generation:2});delayed.resolve();
  await assert.rejects(stale,error=>error.code==='scope_changed');assert.equal(scoped.controller.state().currentResult,null);assert.equal(scoped.controller.state().savedMemoryReaderReady,false);
});

test('legacy requests remain byte-shape unchanged and no capability probe is implicit',async()=>{
  const h=harness(async(path,options)=>{if(options.method==='POST'&&path.endsWith('/threads'))return {version:1,thread:thread()};if(path.endsWith('/turns'))return envelope('completed',false,1);throw Error('unexpected');},{ids:[threadId,requestId]});
  await h.controller.create();h.controller.setDraft('find photos');await h.controller.send();
  assert.equal(h.calls.length,2);assert.deepEqual(Object.keys(h.calls.at(-1).body).sort(),['expected_revision','library_id','request_id','text']);
  assert.equal(h.controller.state().savedMemoryAvailable,false);
});

test('explicitly negotiated send adds only the fixed accepts token and skips media hydration',async()=>{
  let hydrated=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId],hydrateResults:async value=>{hydrated++;return value;}});
  await h.controller.capabilities();assert.equal(await h.controller.savedMemoryCapabilities(),true);await h.controller.create();h.controller.setDraft('find saved memories');
  const completed=await h.controller.send();const request=h.calls.at(-1);
  assert.deepEqual(request.body,{library_id:library,request_id:requestId,expected_revision:0,text:'find saved memories',accepts:['saved_memory_cards_v1']});
  assert.equal(hydrated,0);assert.equal(completed.result.kind,'memory_cards');assert.equal(h.controller.state().contextState,'requires_search');
  assert.equal(h.controller.state().speechReady,false);assert.equal(h.controller.state().savedMemoryAvailable,true);
  assert.equal(Object.isFrozen(completed.result),true);assert.equal(Object.isFrozen(completed.result.context),true);
  assert.equal(Object.isFrozen(completed.result.memory_cards),true);assert.equal(Object.isFrozen(completed.result.memory_cards[0]),true);
  assert.equal(Object.isFrozen(completed.result.context.references[0]),true);
  await assert.rejects(h.controller.speakReply(),error=>error.code==='invalid_input');
  assert.equal(h.calls.some(x=>x.path.includes('/speech')),false,'memory result creates no speech source or request');
});

test('late memory completion is hidden and left uncertain after base capability loss',async()=>{
  const gate=deferred(),started=deferred();let baseAvailable=true,hydrated=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps({available:baseAvailable,server_owned_turns:baseAvailable});
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns')){started.resolve();await gate.promise;return {...envelope('completed',false,1),result:memoryResult()};}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId],hydrateResults:async value=>{hydrated++;return value;}});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();h.controller.setDraft('find memories');
  const sent=h.controller.send();await started.promise;baseAvailable=false;await h.controller.capabilities();gate.resolve();
  await assert.rejects(sent,error=>error.code==='context_changed');
  assert.equal(h.controller.state().pendingTurn.status,'uncertain');assert.equal(h.controller.state().draft,'find memories');
  assert.equal(h.controller.state().currentResult,null);assert.equal(h.controller.state().speechReady,false);assert.equal(hydrated,0);
  assert.equal(h.controller.state().savedMemoryAvailable,false);assert.equal(h.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/turns')).length,1);
});

test('recovery never accepts or hydrates negotiated memory cards',async()=>{
  const h=harness(async(path,options)=>{
    if(path.includes('/capabilities?'))return workspaceCaps();
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))throw Error('ambiguous');
    if(path.includes('/requests/'))return {...envelope('completed',true,1),result:memoryResult()};
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();h.controller.setDraft('find memories');
  await assert.rejects(h.controller.send());
  await assert.rejects(h.controller.recover(threadId,requestId),error=>error.code==='invalid_response');
  assert.equal(h.controller.state().draft,'find memories');assert.equal(h.controller.state().currentResult,null);
  assert.deepEqual(h.calls.map(x=>x.method),['GET','GET','POST','POST','GET']);
  assert.equal(h.calls.some(x=>x.method==='GET'&&x.path.includes('/saved-memory-capabilities')),true);
});

test('saved-memory clarification is negotiated, has no source refs, and may use existing reply speech',async()=>{
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryClarification()};
    if(path.includes('/speech'))return fakeWav();
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();
  const done=await h.controller.send('找回忆');assert.equal(done.result.kind,'clarification');assert.deepEqual(done.result.memory_cards,[]);
  assert.equal(h.controller.state().speechReady,true);assert.equal(await h.controller.speakReply() instanceof Blob,true);
});

test('fresh memory cards seed reply speech only after both exact capability probes',async()=>{
  const speechId='33333333-3333-4333-8333-333333333333';let speechPosts=0;
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path.includes('/speech')){speechPosts++;assert.deepEqual(options.body,{library_id:library,expected_revision:1});return fakeWav();}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,speechId]});
  await h.controller.capabilities();assert.equal(await h.controller.savedMemoryCapabilities(),true);
  assert.deepEqual(h.calls.slice(0,3).map(x=>x.path.split('?')[0]),[
    '/assistant/workspace/v1/capabilities','/assistant/workspace/v1/saved-memory-capabilities',
    '/assistant/workspace/v1/saved-memory-speech-capabilities']);
  assert.equal(h.controller.state().savedMemorySpeechAvailable,true);await h.controller.create();await h.controller.send('find memory');
  assert.equal(h.controller.state().speechReady,true);assert.equal(h.controller.state().savedMemoryAvailable,true);
  assert.equal(await h.controller.speakReply() instanceof Blob,true);assert.equal(speechPosts,1);
});

test('missing or unavailable memory speech capability keeps cards available and never seeds speech',async()=>{
  for(const unavailable of [404,503,'malformed']){
    const h=harness(async(path,options)=>{
      if(path.includes('/saved-memory-speech-capabilities')){if(unavailable==='malformed')return {version:1,available:true,unexpected:true};throw Object.assign(new Error('private detail'),{status:unavailable});}
      if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
      if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
      if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
      if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
      if(path.includes('/speech'))throw Error('speech must remain disabled');
      throw Error(`unexpected ${path}`);
    },{ids:[threadId,requestId]});
    await h.controller.capabilities();assert.equal(await h.controller.savedMemoryCapabilities(),true);
    assert.equal(h.controller.state().savedMemoryAvailable,true);assert.equal(h.controller.state().savedMemorySpeechAvailable,false);
    await h.controller.create();await h.controller.send('find memory');assert.equal(h.controller.state().speechReady,false);
    await assert.rejects(h.controller.speakReply(),error=>error.code==='invalid_input');assert.equal(h.calls.some(x=>x.path.includes('/speech')),false);
  }
});

test('new speech probe aborts active memory audio and late bytes are refused',async()=>{
  const gate=deferred(),started=deferred(),speechId='33333333-3333-4333-8333-333333333333';
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path.includes('/speech')){started.resolve();await gate.promise;return fakeWav();}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,speechId]});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();await h.controller.send('find memory');
  const pending=h.controller.speakReply();await started.promise;assert.equal(h.calls.at(-1).signal.aborted,false);
  // A fresh optional recheck revokes the memory source before its new result arrives.
  const recheck=h.controller.savedMemorySpeechCapabilities();assert.equal(h.calls.at(-1).path.includes('/saved-memory-speech-capabilities'),true);
  assert.equal(h.calls.find(x=>x.path.includes('/speech')).signal.aborted,true);
  gate.resolve();await recheck;await assert.rejects(pending,error=>error.code==='aborted');
});

test('recovered memory turn never seeds reply speech after safe GET summary recovery',async()=>{
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))throw Error('ambiguous POST');
    if(path.includes('/requests/'))return {...envelope('completed',true,1),result};
    if(path.includes('/speech'))throw Error('recovered memory replies cannot request speech');
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.create();h.controller.setDraft('find memories');
  await assert.rejects(h.controller.send());const recovered=await h.controller.recover(threadId,requestId);
  assert.equal(recovered.recovered,true);assert.equal(recovered.result.kind,'results');
  assert.equal(h.controller.state().speechReady,false);await assert.rejects(h.controller.speakReply(),error=>error.code==='invalid_input');
  assert.equal(h.calls.some(x=>x.path.includes('/speech')),false);
});

test('memory result grammar is exact, bounded and accepted only for negotiated fresh POST',()=>{
  const fresh={...envelope('completed',false,1),result:memoryResult()};
  assert.throws(()=>validateResult(fresh.result,library),error=>error.code==='invalid_response');
  assert.throws(()=>validateEnvelope(fresh,threadId,requestId,library,'POST'),error=>error.code==='invalid_response');
  const allowed=validateEnvelope(fresh,threadId,requestId,library,'POST',true);assert.equal(allowed.result.memory_cards.length,1);
  const clarification={...fresh,result:memoryClarification()};assert.equal(validateEnvelope(clarification,threadId,requestId,library,'POST',true).result.kind,'clarification');
  assert.throws(()=>validateEnvelope({...fresh,recovered:true},threadId,requestId,library,'POST',true),error=>error.code==='invalid_response');
  assert.throws(()=>validateEnvelope({...fresh,recovered:true},threadId,requestId,library,'GET',true),error=>error.code==='invalid_response');

  const invalid=[
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],id:memoryBinding.id.toUpperCase()}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],revision:'02'}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],source_revision:'B'.repeat(64)}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],title:'x'.repeat(641)}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],title:'x'.repeat(321)+'😀'.repeat(321)}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],excerpt:'😀'.repeat(241)}]}),
    memoryResult({memory_cards:[{...memoryResult().memory_cards[0],excerpt:'x'.repeat(961)}]}),
    memoryResult({context:{...memoryResult().context,references:[]}}),
    memoryResult({total:257,has_more:true}),
    memoryResult({items:[asset()]}),
    memoryResult({effect:{type:'open_asset',asset_id:'42'}}),
    memoryResult({memory_cards:[memoryResult().memory_cards[0],memoryResult().memory_cards[0]],total:2,has_more:false,context:{...memoryResult().context,references:[{...memoryBinding},{...memoryBinding}]}})
  ];
  for(const value of invalid)assert.throws(()=>validateResult(value,library,false,true),error=>error.code==='invalid_response');
});

test('saved-memory opening probe uses the exact optional capability grammar and scoped fallback',async()=>{
  const h=harness(async(path)=>{if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);if(path.includes('/saved-memory-reading-capabilities'))return savedMemoryReadingCapabilities(true);throw Error(`unexpected ${path}`);});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();assert.equal(h.controller.state().savedMemoryReadingAvailable,false);
  assert.equal(await h.controller.savedMemoryReadingCapabilities(),true);
  const probe=h.calls.at(-1);assert.equal(probe.method,'GET');assert.match(probe.path,/^\/assistant\/workspace\/v1\/saved-memory-reading-capabilities\?library_id=library-a$/);
  for(const response of [{version:1,available:true,extra:false},{version:'1',available:true},{version:1,available:'yes'}]){
    const malformed=harness(async(path)=>path.includes('/saved-memory-reading-capabilities')?response:path.includes('/saved-memory-speech-capabilities')?savedMemorySpeechCapabilities(true):path.includes('/saved-memory-capabilities')?savedMemoryCapabilities(true):workspaceCaps({reply_speech:true}));
    await malformed.controller.capabilities();await malformed.controller.savedMemoryCapabilities();assert.equal(await malformed.controller.savedMemoryReadingCapabilities(),false);
  }
  let baseReads=0;const fallback=harness(async(path)=>{if(path.includes('/capabilities?')){baseReads++;return workspaceCaps({reply_speech:true});}if(path.includes('/saved-memory-reading-capabilities'))throw Object.assign(new Error('unknown optional route'),{status:403});if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);throw Error(`unexpected ${path}`);});
  await fallback.controller.capabilities();await fallback.controller.savedMemoryCapabilities();assert.equal(await fallback.controller.savedMemoryReadingCapabilities(),false);
  assert.equal(baseReads,2);assert.equal(fallback.controller.state().locked,false);assert.equal(fallback.controller.state().savedMemoryAvailable,true);
});

async function preparedMemoryOpening({handler,ids=[threadId,requestId,'33333333-3333-4333-8333-333333333333'],speechHeaders,autoSpeechResponse=true}={}){
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-reading-capabilities'))return savedMemoryReadingCapabilities(true);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),request_id:options.body.request_id,result:memoryResult()};
    if(path.includes('/memory-cards/0/speech'))return handler?handler(path,options):fakeWav();
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=${library}`)return detail(1,1);
    throw Error(`unexpected ${path}`);
  },{ids,speechHeaders,autoSpeechResponse});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReadingCapabilities();await h.controller.create();await h.controller.send('search saved memories');
  return h;
}

async function preparedMemorySegments({handler,ids=[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'],speechHeaders}={}){
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-segment-reading-capabilities'))return {version:1,available:true};
    if(path.includes('/saved-memory-reading-capabilities'))return savedMemoryReadingCapabilities(true);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread(0,threadId)};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),request_id:options.body.request_id,result:memoryResult()};
    if(path.includes('/segments/')&&path.endsWith('/speech'))return handler?handler(path,options):fakeWav();
    if(path===`/assistant/workspace/v1/threads/${threadId}?library_id=${library}`)return detail(1,1);
    throw Error(`unexpected ${path}`);
  },{ids,speechHeaders});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReadingCapabilities();
  await h.controller.savedMemorySpeechCapabilities();await h.controller.savedMemorySegmentReadingCapabilities();await h.controller.create();
  await h.controller.send('search saved memories');return h;
}

test('saved-memory section speech is route-bound and requires playback outcome tracking',async()=>{
  const h=await preparedMemorySegments();assert.equal(h.controller.state().savedMemorySegmentReadingReady,true);
  const first=await h.controller.speakMemorySegment(0,0);assert.equal(first.audio instanceof Blob,true);assert.equal(first.segmentCount,3);
  const call=h.calls.at(-1);assert.equal(call.path,`/assistant/workspace/v1/threads/${threadId}/requests/${requestId}/memory-cards/0/segments/0/speech`);
  assert.deepEqual(call.body,{library_id:library,expected_revision:1});
  assert.deepEqual(call.extraHeaders,{'X-PhotoHouse-Request-Id':'33333333-3333-4333-8333-333333333333','X-PhotoHouse-Parent-Request-Id':requestId});
  assert.equal(call.responseType,'blob','the section transport returns audio bytes only');
  const next=await h.controller.speakMemorySegment(0,1,{expectedSegmentCount:first.segmentCount});assert.equal(next.segmentCount,3);
  assert.match(h.calls.at(-1).path,/\/segments\/1\/speech$/);
  for(const headers of [
    {'X-PhotoHouse-Playback-Tracking':null},
    {'X-PhotoHouse-Playback-Tracking':'disabled'},
    {'X-PhotoHouse-Playback-Tracking':'enabled, enabled'},
    {'X-PhotoHouse-Reading-Segment':null},
    {'X-PhotoHouse-Reading-Segment':'0, 0'},
    {'X-PhotoHouse-Reading-Segment':'00'},
    {'X-PhotoHouse-Reading-Segment':'1'},
    {'X-PhotoHouse-Reading-Segment-Count':null},
    {'X-PhotoHouse-Reading-Segment-Count':'03'},
    {'X-PhotoHouse-Reading-Segment-Count':'3, 3'},
    {'X-PhotoHouse-Reading-Segment-Count':'0'}
  ]){
    const bad=await preparedMemorySegments({speechHeaders:headers});
    await assert.rejects(bad.controller.speakMemorySegment(0,0),error=>error.code==='invalid_response');
  }
  const changed=await preparedMemorySegments({speechHeaders:path=>path.includes('/segments/1/')?{'X-PhotoHouse-Reading-Segment-Count':'4'}:{}});
  const initial=await changed.controller.speakMemorySegment(0,0);
  await assert.rejects(changed.controller.speakMemorySegment(0,1,{expectedSegmentCount:initial.segmentCount}),error=>error.code==='invalid_response',
    'continuation refuses a changed server count');
});

test('section speech optional 403 rechecks the existing base capability route',async()=>{
  let baseReads=0;
  const h=harness(async(path)=>{
    if(path.includes('/capabilities?')){baseReads++;return workspaceCaps({reply_speech:true});}
    if(path.includes('/saved-memory-segment-reading-capabilities'))throw Object.assign(new Error('old optional route'),{status:403});
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/saved-memory-reading-capabilities'))return savedMemoryReadingCapabilities(true);
    throw Error(`unexpected ${path}`);
  });
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReadingCapabilities();
  await h.controller.savedMemorySpeechCapabilities();assert.equal(await h.controller.savedMemorySegmentReadingCapabilities(),false);
  assert.equal(baseReads,2,'unknown optional route gets one exact base recheck');
  assert.equal(h.controller.state().locked,false,'legacy route 403 does not revoke current workspace authorization');
  assert.equal(h.controller.state().savedMemoryAvailable,true);
});

test('section response bytes are discarded after result, scope, or capability refresh changes',async()=>{
  for(const interrupt of ['result','scope','refresh']){
    const gate=deferred(),started=deferred();
    const h=await preparedMemorySegments({handler:async(_path,{signal})=>{started.resolve();await gate.promise;if(signal.aborted){const error=new Error('aborted');error.name='AbortError';throw error;}return fakeWav();},ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444']});
    const pending=h.controller.speakMemorySegment(0,0);await started.promise;
    if(interrupt==='result')await h.controller.send('replace saved-memory result');
    else if(interrupt==='scope')h.setScope({account:'account-b',library:'library-b',generation:2});
    else await h.controller.savedMemorySegmentReadingCapabilities();
    h.controller.state();const call=h.calls.find(item=>item.path.includes('/segments/0/speech'));
    assert.equal(call.signal.aborted,true,`${interrupt} fences the in-flight segment response`);
    gate.resolve();await assert.rejects(pending);
    assert.equal(h.controller.state().segmentMemorySpeechIndex,null,`${interrupt} clears section progress`);
  }
});

test('late finally from an aborted segment cannot clear a requalified same-index request marker',async()=>{
  const firstGate=deferred(),firstStarted=deferred(),replacementGate=deferred(),replacementStarted=deferred();let speechRequestCount=0;
  const h=await preparedMemorySegments({handler:async(_path,{signal})=>{
    speechRequestCount++;
    if(speechRequestCount===1){firstStarted.resolve();await firstGate.promise;if(signal.aborted){const error=new Error('aborted');error.name='AbortError';throw error;}}
    if(speechRequestCount===2){replacementStarted.resolve();await replacementGate.promise;}
    return fakeWav();
  },ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555']});
  const oldRequest=h.controller.speakMemorySegment(0,0);await firstStarted.promise;
  assert.equal(await h.controller.savedMemorySegmentReadingCapabilities(),true,'refresh resets and then requalifies the current segment capability');
  const replacement=h.controller.speakMemorySegment(0,0);await replacementStarted.promise;
  assert.equal(h.calls.find(item=>item.path.endsWith('/segments/0/speech')).signal.aborted,true,'the old segment request was aborted by refresh');
  firstGate.resolve();await assert.rejects(oldRequest);
  assert.equal(h.controller.state().segmentMemorySpeechOrdinal,0,'old finally preserves the replacement request ordinal');
  assert.equal(h.controller.state().segmentMemorySpeechIndex,0,'old finally preserves the replacement request index');
  await assert.rejects(h.controller.speakMemorySegment(0,0),error=>error.code==='invalid_input','a third direct request stays blocked while replacement playback is unresolved');
  replacementGate.resolve();const ready=await replacement;assert.equal(ready.segmentCount,3);
  assert.equal(h.controller.state().segmentMemorySpeechIndex,null,'the owning completion clears its marker');
});

test('explicit fresh card opening speech posts only bound identities and validates private audio',async()=>{
  const h=await preparedMemoryOpening();assert.equal(h.controller.state().savedMemoryReadingReady,true);
  const audio=await h.controller.speakMemoryOpening(0);assert.equal(audio instanceof Blob,true);
  const call=h.calls.at(-1);assert.equal(call.path,`/assistant/workspace/v1/threads/${threadId}/requests/${requestId}/memory-cards/0/speech`);
  assert.deepEqual(call.body,{library_id:library,expected_revision:1});
  assert.deepEqual(call.extraHeaders,{'X-PhotoHouse-Request-Id':'33333333-3333-4333-8333-333333333333','X-PhotoHouse-Parent-Request-Id':requestId});
  assert.equal(call.responseType,'blob');assert.equal(Object.hasOwn(call.body,'text'),false);assert.equal(Object.hasOwn(call.body,'title'),false);
  assert.equal(h.controller.state().openingMemorySpeechOrdinal,null);
  for(const headers of [{'X-PhotoHouse-Tracking':'disabled'},{'X-PhotoHouse-Receipt-Status':'failed'},{'Cache-Control':'private, no-cache'},{'Content-Type':'application/json'}]){
    const bad=await preparedMemoryOpening({speechHeaders:headers});
    await assert.rejects(bad.controller.speakMemoryOpening(0),error=>error.code==='invalid_response');
  }
  const missing=await preparedMemoryOpening({autoSpeechResponse:false});await assert.rejects(missing.controller.speakMemoryOpening(0),error=>error.code==='invalid_response');
});

test('opening speech loses late bytes after a new turn, Stop, history read, or scope change',async()=>{
  for(const interrupt of ['turn','stop','history','scope']){
    const gate=deferred(),started=deferred();
    const h=await preparedMemoryOpening({handler:async()=>{started.resolve();await gate.promise;return fakeWav();},ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444']});
    const opening=h.controller.speakMemoryOpening(0);await started.promise;
    if(interrupt==='turn')await h.controller.send('another search');
    else if(interrupt==='stop')h.controller.discardSpeechSource();
    else if(interrupt==='history')await h.controller.read(threadId,{hydrate:false});
    else h.setScope({account:'account-b',library:'library-b',generation:2});
    gate.resolve();await assert.rejects(opening);
    if(interrupt==='turn')assert.equal(h.controller.state().currentResult.kind,'memory_cards');
    if(interrupt==='scope')assert.equal(h.controller.state().currentResult,null);
  }
});

test('late opening finally from a refreshed probe cannot clear a same-card retry marker',async()=>{
  const firstGate=deferred(),firstStarted=deferred(),retryGate=deferred(),retryStarted=deferred();let speechRequestCount=0;
  const h=await preparedMemoryOpening({handler:async(_path,{signal})=>{
    speechRequestCount++;
    if(speechRequestCount===1){firstStarted.resolve();await firstGate.promise;if(signal.aborted){const error=new Error('aborted');error.name='AbortError';throw error;}}
    if(speechRequestCount===2){retryStarted.resolve();await retryGate.promise;}
    return fakeWav();
  },ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555']});
  const oldRequest=h.controller.speakMemoryOpening(0);await firstStarted.promise;
  assert.equal(await h.controller.savedMemoryReadingCapabilities(),true,'reader capability refresh requalifies the current source');
  const retry=h.controller.speakMemoryOpening(0);await retryStarted.promise;
  assert.equal(h.calls.find(item=>item.path.endsWith('/memory-cards/0/speech')).signal.aborted,true,'refresh aborted the earlier opening request');
  firstGate.resolve();await assert.rejects(oldRequest);
  assert.equal(h.controller.state().openingMemorySpeechOrdinal,0,'old finally preserves the replacement opening marker');
  await assert.rejects(h.controller.speakMemoryOpening(0),error=>error.code==='invalid_input','a third opening request stays blocked while retry is unresolved');
  retryGate.resolve();assert.equal(await retry instanceof Blob,true);
  assert.equal(h.controller.state().openingMemorySpeechOrdinal,null,'the owning opening completion clears its marker');
});

test('reading probe revocation and authorization denial clear active opening capability',async()=>{
  const gate=deferred(),started=deferred();let readingAvailable=true;
  const h=harness(async(path,options)=>{
    if(path.includes('/saved-memory-reading-capabilities'))return savedMemoryReadingCapabilities(readingAvailable);
    if(path.includes('/saved-memory-speech-capabilities'))return savedMemorySpeechCapabilities(true);
    if(path.includes('/saved-memory-capabilities'))return savedMemoryCapabilities(true);
    if(path.includes('/capabilities?'))return workspaceCaps({reply_speech:true});
    if(path.endsWith('/threads')&&options.method==='POST')return {version:1,thread:thread()};
    if(path.endsWith('/turns'))return {...envelope('completed',false,1),result:memoryResult()};
    if(path.includes('/memory-cards/0/speech')){started.resolve();await gate.promise;return fakeWav();}
    throw Error(`unexpected ${path}`);
  },{ids:[threadId,requestId,'33333333-3333-4333-8333-333333333333']});
  await h.controller.capabilities();await h.controller.savedMemoryCapabilities();await h.controller.savedMemoryReadingCapabilities();await h.controller.create();await h.controller.send('search saved memories');
  const pending=h.controller.speakMemoryOpening(0);await started.promise;readingAvailable=false;
  assert.equal(await h.controller.savedMemoryReadingCapabilities(),false);assert.equal(h.calls.find(call=>call.path.includes('/memory-cards/0/speech')).signal.aborted,true);
  gate.resolve();await assert.rejects(pending);assert.equal(h.controller.state().savedMemoryReadingReady,false);
  const denied=await preparedMemoryOpening({handler:async()=>{throw Object.assign(new Error('authorization lost'),{status:403});}});
  await assert.rejects(denied.controller.speakMemoryOpening(0),error=>error.code==='access_denied');assert.equal(denied.controller.state().locked,true);
});
