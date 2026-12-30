'use strict';
const assert=require('node:assert/strict');
const PrivateAssistant=require('../../backend/app/ui/access/assistant-private-workspace.js');

const threadId='11111111-1111-4111-8111-111111111111';
const firstId='22222222-2222-4222-8222-222222222222';
const secondId='33333333-3333-4333-8333-333333333333';
const library='family-a',binding='a'.repeat(64),fingerprint='b'.repeat(64);
const filters={media:['image'],text:'family picnic'};
const interpretation={date_basis:'capture',people:[],tags:[],locations:[],perspective:null};
const item={id:'101',kind:'image',width:640,height:480,duration_sec:null,
  taken_at:'2032-09-14T10:00:00Z',thumbnail_url:'/assets/101/thumbnail?library=family-a',
  match_reasons:[]};
function caps(searchVersion=3,available=true){return {version:1,available,threads:true,
  preferences:true,preferences_applied:true,server_owned_turns:true,reply_speech:false,
  search:{version:searchVersion,date_basis:'capture',perspective:null}};}
function result(version=2){
  const context={library_id:library,binding,fingerprint,filters,visible_ids:['101'],total:1,
    search_version:version};
  return {version,kind:'results',reply:'Found one photo.',context,filters,items:[item],
    total:1,has_more:false,effect:null,interpretation};
}
function envelope(id,rid,{recovered=false,revision=1,turn=result()}={}){
  return {version:1,thread_id:id,request_id:rid,status:'completed',revision,recovered,
    error:null,result:turn};
}
function thread(revision=0){return {thread_id:threadId,library_id:library,
  created_at:'2026-10-16T00:00:00Z',updated_at:'2026-10-16T00:00:00Z',
  expires_at:'2026-11-15T00:00:00Z',revision};}
function httpError(status,code){return Object.assign(new Error(code),{status,code});}
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}

function makeController({agentError=null,agentResponse=null,base=caps(),failTurn=false,dates,orderReply,
  pendingAgent=[],agentRequests=null,storyTheme,storyDates,readDates}={}){
  const calls=[],scope={account:'synthetic-account',library,generation:1,locked:false};
  let sequence=0,posts=0,probeNumber=0;
  const ids=[threadId,firstId,secondId];
  const request=async(path,options={})=>{
    const header=options.extraHeaders?.['X-PhotoHouse-Search-Version']??null;
    const call={path,method:options.method,header,body:options.body};calls.push(call);
    if(path.startsWith('/assistant/workspace/v1/result-page-capabilities?'))
      return {version:1,available:true,earlier_picks:true,page_size:20};
    if(path.startsWith('/assistant/workspace/v1/capabilities?'))return base;
    if(path.startsWith('/assistant/workspace/v1/agent-capabilities?')){
      assert.equal(options.method,'GET');
      if(orderReply)options.onResponse({headers:new Map([['X-PhotoHouse-Story-Order','agent_story_order_v1']])});
      probeNumber++;
      agentRequests?.push(call);
      const pending=pendingAgent[probeNumber-1];
      if(pending)return pending.promise;
      if(agentError)throw agentError;
      return agentResponse||{version:1,available:true,profile:'agent_media_search_v1'};
    }
    if(path.startsWith('/assistant/workspace/v1/saved-memory-capabilities?'))
      return {version:1,available:true};
    if(path==='/assistant/workspace/v1/threads'&&options.method==='POST')
      return {version:1,thread:thread(0)};
    if(path===`/assistant/workspace/v1/threads/${threadId}/turns`){
      posts++;
      if(failTurn)throw httpError(503,'unavailable');
      call.storyPlan=options.extraHeaders?.['X-PhotoHouse-Story-Plan'];
      if(storyTheme)options.onResponse?.({headers:new Map([['X-PhotoHouse-Story-Plan',storyTheme]])});
      const version=header==='2'?2:3;
      if(storyDates)return envelope(threadId,options.body.request_id,{revision:posts,turn:storyRows(version,storyDates)});
      const turn=result(version);
      if(dates){
        turn.items=dates.map((taken_at,i)=>({...item,id:String(101+i),taken_at,
          thumbnail_url:'/assets/'+(101+i)+'/thumbnail?library=family-a'}));
        turn.total=turn.context.total=turn.items.length;
        turn.context.visible_ids=turn.items.map(n=>n.id);
      }
      return envelope(threadId,options.body.request_id,{revision:1,turn});
    }
    if(path.endsWith('/story-order')){
      assert.equal(path,'/assistant/workspace/v1/threads/'+threadId+'/requests/'+firstId+'/story-order');
      assert.equal(options.method,'POST');
      assert.deepEqual(Object.keys(options.body).sort(),['expected_revision','library_id','plan_id','text']);
      return {profile:'agent_story_order_v1',plan_id:options.body.plan_id,thread_id:threadId,
        request_id:firstId,revision:1,...await orderReply()};
    }
    if(path.startsWith(`/assistant/workspace/v1/threads/${threadId}/requests/`)){
      const rid=path.split('/requests/')[1].split(/[/?]/)[0];
      if(storyDates){
        const page=options.body?.page||1;
        const turn=storyRows(Number(header),readDates||storyDates,page);
        if(path.endsWith('/result-pages'))return {
          version:1,library_id:library,thread_id:threadId,request_id:rid,revision:posts,
          search_version:Number(header),binding,fingerprint,page,page_size:20,
          total:turn.total,has_more:turn.has_more,items:turn.items};
        return envelope(threadId,rid,{recovered:true,revision:posts,turn});
      }
      return envelope(threadId,rid,{recovered:true,revision:1,turn:result(2)});
    }
    throw new Error(`Unexpected request: ${options.method} ${path}`);
  };
  const controller=PrivateAssistant.createController({scope:()=>scope,request,
    newUUID:()=>ids[sequence++]||'44444444-4444-4444-8444-444444444444'});
  return {controller,calls,scope,get posts(){return posts;}};
}

function storyRows(version,dates,page=1){
  const turn=result(version);
  turn.filters=turn.context.filters={media:['image','video']};
  turn.items=dates.map((taken_at,i)=>({...item,id:String(101+i),taken_at,
    kind:i===1?'video':'image',thumbnail_url:'/assets/'+(101+i)+'/thumbnail?library=family-a'}));
  turn.total=turn.context.total=turn.items.length;
  turn.has_more=turn.total>page*20;
  turn.items=turn.items.slice((page-1)*20,page*20);
  turn.context.visible_ids=turn.items.map(n=>n.id);
  return turn;
}

(async()=>{
  {
    const probes=[];
    const {controller,calls}=makeController({agentError:httpError(404,'unavailable'),agentRequests:probes});
    await controller.capabilities();
    assert.equal(controller.state().agentAvailable,false);
    assert.equal(await controller.agentCapabilities(),false);
    assert.equal(controller.state().agentAvailable,false);
    assert.equal(probes.length,1);
    assert.match(probes[0].path,/^\/assistant\/workspace\/v1\/agent-capabilities\?library_id=family-a$/);
    assert.equal(probes[0].header,'2');
    controller.close();
    assert.equal(controller.state().agentAvailable,false);
    assert.equal(calls.filter(call=>call.path.endsWith('/turns')).length,0);
  }
  {
    const baseCaps=caps(),{controller,calls}=makeController({base:baseCaps});
    await controller.capabilities();await controller.agentCapabilities();
    assert.equal(await controller.savedMemoryCapabilities(),true);
    await controller.create();
    const sent=await controller.send('find our picnic',{agent:true});
    assert.equal(sent.result.version,2);
    const turn=calls.find(call=>call.path.endsWith('/turns'));
    assert.equal(turn.header,'2');
    assert.deepEqual(turn.body,{library_id:library,request_id:firstId,expected_revision:0,
      text:'find our picnic',accepts:['agent_media_search_v1']});
    assert.equal(controller.state().currentResult.version,2);
    baseCaps.available=false;await controller.capabilities();
    assert.equal(controller.state().agentAvailable,false,
      'base capability refresh/unavailability invalidates the prior agent result');
    await assert.rejects(controller.send('another query',{agent:true}),error=>error.code==='unavailable');
    assert.equal(calls.filter(call=>call.path.endsWith('/turns')).length,1);
    controller.close();
  }
  {
    const {controller,calls}=makeController();
    await controller.capabilities();await controller.agentCapabilities();await controller.create();
    const sent=await controller.send('find our picnic');
    assert.equal(sent.result.version,3);
    const turn=calls.find(call=>call.path.endsWith('/turns'));
    assert.equal(turn.header,'3');
    assert.deepEqual(turn.body,{library_id:library,request_id:firstId,expected_revision:0,
      text:'find our picnic'});
    controller.close();
  }
  {
    const {controller,calls}=makeController();
    await controller.capabilities();await controller.create();
    await assert.rejects(controller.send('find our picnic',{agent:true}),
      error=>error.code==='unavailable');
    assert.equal(calls.filter(call=>call.path.endsWith('/turns')).length,0,
      'unavailable agent does not fall back to ordinary search');
    controller.close();
  }
  {
    const gate=deferred(),probes=[];
    const {controller,scope}=makeController({pendingAgent:[gate],agentRequests:probes});
    await controller.capabilities();
    const pending=controller.agentCapabilities();
    scope.library='family-b';
    gate.resolve({version:1,available:true,profile:'agent_media_search_v1'});
    await assert.rejects(pending,error=>error.code==='scope_changed');
    assert.equal(controller.state().agentAvailable,false);
    controller.close();
  }
  {
    const first=deferred(),probes=[];
    const {controller}=makeController({pendingAgent:[first],agentRequests:probes});
    await controller.capabilities();
    const older=controller.agentCapabilities();
    assert.equal(await controller.agentCapabilities(),true);
    first.resolve({version:1,available:false,profile:'agent_media_search_v1'});
    assert.equal(await older,true,'stale capability response cannot replace the latest result');
    assert.equal(controller.state().agentAvailable,true);
    assert.equal(probes.length,2);
    controller.close();
  }
  {
    const {controller,calls}=makeController({failTurn:true});
    await controller.capabilities();await controller.agentCapabilities();await controller.create();
    await assert.rejects(controller.send('find our picnic',{agent:true}),error=>error.status===503);
    const pending=controller.state().pendingTurn;
    assert.equal(pending.agent,true);assert.equal(pending.search_version,2);
    const recovered=await controller.recover(threadId,firstId);
    assert.equal(recovered.result.version,2);
    assert.equal(controller.state().pendingTurn,null);
    assert.equal(calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).length,1);
    const readback=calls.find(call=>call.method==='GET'&&call.path.includes('/requests/'));
    assert.equal(readback.header,'2');
    controller.close();
  }
  const dated=async orderReply=>{
    const dates=['2024-03-02',null,'2022-12-31T23:30:00-12:00','2023-02-29','2022-12-31','2023-04-01'];
    const fixture=makeController({dates,orderReply});
    const c=fixture.controller;
    await c.capabilities();await c.agentCapabilities();await c.create();await c.send('find our picnic');
    for(let n=0;n<dates.length;n++)c.toggleStoryItem(String(101+n));
    return fixture;
  };
  const ids=rows=>rows.map(r=>Number(r.id));
  {
    const days=Array.from({length:120},(_,i)=>new Date(Date.UTC(2026,0,120-i)).toISOString());
    const {controller:c,calls}=makeController({storyDates:days,storyTheme:'birthday'});
    await c.capabilities();await c.resultPageCapabilities();await c.create();
    await c.send('Show me photos and videos');
    c.toggleStoryItem('101');
    c.toggleStoryItem('104');
    c.setKeepPicks(true);
    const {storyPlan:plan}=await c.send('Choose the best moments and make a birthday story',{storyPlan:true});
    assert.equal(plan.kept,2);
    const review=await plan.load(new AbortController().signal);
    assert.deepEqual(calls.filter(r=>r.path.endsWith('/result-pages')).map(r=>r.body.page),[3,6]);
    assert.equal(review.considered,60);
    const extra=ids(review.items);
    assert.equal(extra.length,6);
    assert(!extra.includes(101)&&!extra.includes(104)&&extra.includes(102)&&extra.includes(220));
    assert.deepEqual(ids(await review.prepare(review.items.map(n=>n.id))),[101,104,...extra]);
    assert.deepEqual(ids(c.state().storySelection),[101,104]);
    c.close();
  }
  const tripDates=['2024-01-05','2024-01-02',null,'2024-02-30','2024-01-02','2024-01-01','2024-01-03','2024-01-04'];
  const trip=async (options={},send={storyPlan:true})=>{
    const fixture=makeController({storyTheme:'trip',storyDates:tripDates,...options});
    const c=fixture.controller;
    await c.capabilities();await c.create();
    const response=await c.send('Choose the highlights and make a trip story',send);
    return {...fixture,plan:response.storyPlan};
  };
  for(const [options,send,header] of [[{}, {},undefined],[{storyTheme:'send_now'},{storyPlan:true},'1'],
    [{storyTheme:null},{storyPlan:true},'1']]){
    const {controller:c,calls,plan}=await trip(options,send);
    assert.equal(calls.find(r=>r.path.endsWith('/turns')).storyPlan,header);
    assert.equal(plan,undefined);c.close();
  }
  {
    const {controller:c,calls,plan}=await trip();
    const signal=new AbortController();
    const review=await plan.load(signal.signal);
    assert.equal(review.considered,8);
    assert(Object.isFrozen(review.items));
    assert.deepEqual(ids(review.items),[106,102,105,107,108,101]);
    assert.deepEqual(ids((await plan.load(signal.signal)).items),ids(review.items));
    for(const invalid of [['101','101'],['103'],[101],['1']])
      await assert.rejects(review.prepare(invalid),e=>e.code==='invalid_input');
    assert(!calls.some(r=>r.path.includes('current-result')));
    assert.deepEqual(ids(await review.prepare(['101','106','102'])),[106,102,101]);
    assert.equal(c.state().storySelection.length,0);
    c.toggleStoryItem('101');
    await assert.rejects(review.prepare(['102']),e=>e.code==='scope_changed');
    assert.deepEqual(ids(c.state().storySelection),[101]);c.close();
  }
  {
    const {controller:c,plan,scope}=await trip({storyDates:tripDates.slice(0,5)});
    const signal=new AbortController(),review=await plan.load(signal.signal);
    assert.deepEqual(ids(review.items),[102,105,101,103,104]);
    signal.abort();
    await assert.rejects(review.prepare(['102']),e=>e.code==='scope_changed');
    scope.locked=true;
    await assert.rejects(plan.load(new AbortController().signal),e=>e.code==='scope_changed');
    c.close();
  }
  {
    const {controller:c,plan}=await trip({readDates:['2023-12-30',...tripDates.slice(1)]});
    const review=await plan.load(new AbortController().signal);
    await assert.rejects(review.prepare(['101']),e=>e.code==='context_changed');
    assert(!plan.current());c.close();
  }
  {
    const {controller:c,calls}=await dated();
    const session=c.reviewOrder();
    assert.equal(session.canAsk,false);
    await assert.rejects(session.ask('Start from today'),e=>e.code==='invalid_input');
    const proposal=session.preview('oldest_first');
    assert.deepEqual(ids(proposal.items),[103,102,105,104,106,101],'invalid and missing dates stay anchored, tied days retain their relative order');
    assert.deepEqual(ids(c.state().storySelection),[101,102,103,104,105,106]);
    proposal.apply();
    assert.deepEqual(ids(c.state().storySelection),[103,102,105,104,106,101]);
    assert.throws(()=>proposal.apply(),e=>e.code==='scope_changed');
    assert.equal(c.reviewOrder().preview('oldest_first').order,'unchanged');
    const reverse=c.reviewOrder().preview('newest_first');
    assert.deepEqual(ids(reverse.items),[101,102,106,104,103,105]);
    c.moveStoryItem('101',-1);
    assert.throws(()=>reverse.apply(),e=>e.code==='scope_changed');
    assert(!calls.some(r=>r.path.endsWith('/story-order')));
    c.close();
  }
  for(const forged of [{order:'save'},{order:'newest_first',ids:['102']},{order:'oldest_first',plan_id:firstId},
                       {order:'newest_first',request_id:secondId},{order:'oldest_first',thread_id:secondId},
                       {order:'as_picked',revision:2}]){
    const {controller:c}=await dated(()=>forged);
    await assert.rejects(c.reviewOrder().ask('Reverse the story'),e=>e.code==='invalid_response');
    assert.deepEqual(ids(c.state().storySelection),[101,102,103,104,105,106]);
    c.close();
  }
  for(const change of ['remove','generation','lock','capability','close','cancel']){
    const gate=deferred(),abort=new AbortController();
    const {controller:c,scope}=await dated(()=>gate.promise);
    const pending=c.reviewOrder().ask('Earliest first',abort.signal);
    if(change==='remove')c.toggleStoryItem('101');
    if(change==='generation')scope.generation++;
    if(change==='lock')scope.locked=true;
    if(change==='capability')await c.agentCapabilities();
    if(change==='close')c.close();
    if(change==='cancel')abort.abort();
    gate.resolve({order:'oldest_first'});
    await assert.rejects(pending,e=>['closed','scope_changed','invalid_response','aborted'].includes(e.code));
    c.close();
  }
  console.log('Private assistant agent checks passed, including anchored date order, explicit apply, stale plans and response ownership.');
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
