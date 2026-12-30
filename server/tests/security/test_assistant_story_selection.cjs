'use strict';
const assert=require('node:assert/strict');
const PrivateAssistant=require('../../backend/app/ui/access/assistant-private-workspace.js');
for(const words of ['Please, what filters are active?', '一共有多少项？', 'How many videos?', '现在筛选了哪些条件？']){
  assert.equal(PrivateAssistant.sideQuestion(words),true,words);
}
for(const words of ['How many photos?', '有几张？', '只看视频', 'How many? Send them.', '回到上次有结果的搜索']){
  assert.equal(PrivateAssistant.sideQuestion(words),false,words);
}
for(const words of ['看完这些视频要多久？','把这些短片都看完需要多长时间？','请问，这些视频全部看完得几分钟？',
                    'How much time do I need to watch the videos?', 'How long would it take to watch all these videos?',
                    'How long to watch them all?', '那全看完呢？', '那全部看完要多久？', 'Which one runs the longest?',
                    'Which one’s the shortest?', 'Which is shortest?', '那哪一段最短呢？']){
  assert.equal(PrivateAssistant.resultSetQuestion(words),'overview',words);
}
for(const words of ['How long to watch my selected clips?', 'How long to watch all these videos at 2x?',
                    'Which is longest in May?', '看完这些视频要多久，发给妈妈', '播放最长的那段', '“看完这些视频要多久”']){
  assert.equal(PrivateAssistant.resultSetQuestion(words),null,words);
}
for(const words of ['这些里面有照片吗？','刚才的结果里有没有视频','Do these results contain videos?',
                    'Are there any photos in these results?','Are any of them videos?']){
  assert.equal(PrivateAssistant.isResultCountQuestion(words),true,words);
}
for(const words of ['只看视频','有没有照片','这些里面有没有视频，再打开第一段','Any videos?',
                    'Are there videos in these results for May?', 'Do these include photos? Send them.']){
  assert.equal(PrivateAssistant.isResultCountQuestion(words),false,words);
}
for(const words of ['What did you just find?', '请 总结一下刚才的结果。','介绍 这些 视频',
                    'What dates do these results cover?', '请问，最早和最晚 是哪天拍的？',
                    'When were these videos recorded?', '这些照片 从哪天到哪天？',
                    'Which day had the most photos?', 'When did I record the most videos?',
                    '请问，哪一天拍的照片最多？', '这些 视频 哪天录得最多？','What was the busiest day?',
                    'Please, what filters are active?', '现在筛选了哪些条件？']){
  assert.equal(PrivateAssistant.resultSetQuestion(words),'overview',words);
}
for(const words of ['只看视频','打开第二张','为什么是第二张','What about the next photo?',
                    '这些照片是什么时候拍的，发给我', 'when were these taken in July',
                    'Which day had the most photos in August?', 'What was the busiest day and share it',
                    '只看照片最多的那一天','哪天拍的照片最多，打开第一张','这些照片哪天录得最多？','“哪天拍的照片最多”',
                    'What dates do these results cover? Open the first.', '第二页最早和最晚是哪天拍的',
                    'What did you find in May?', '介绍这些结果然后删除', 'Please 介绍一下这些视频',
                    'what filters are active and share them', '"what did you find?"']){
  assert.equal(PrivateAssistant.resultSetQuestion(words),null,words);
}
for(const [words,total,position] of [
  ['Why result 2',20,2],['Why the second photo?',4,2],['请为什么第十个结果。',13,10],
  ['为什么是第 2 项？',3,2],['请问第 12 张为什么匹配？',20,12],['第十一段视频为什么匹配',20,11],
  ['Why did the twentieth result match?',45,20],['Why did result 2 match?',2,2],
  ['Why did the 12nd photo match?',20,null],['为什么是第二十一项结果',45,null],
  ['Why did result 02 match?',20,null],['第十十项为什么匹配',20,null],
  ['ＰＬＥＡＳＥ WHY THE ３ RESULT？',3,3],['为什么是这个视频？',1,1],
  ['Why this photo?',2,null],['Why the third result?',2,null],['为什么是第21项结果',25,null],
  ['Why did that one match?',2,null],['这张为什么匹配？',1,1],['那张照片为什么匹配？',2,null],
  ['Why result 2 then open it',20,null],['why\nthis photo',1,null],['Why result 1'+' '.repeat(512),2,null],
]){
  assert.equal(PrivateAssistant.matchResultNumber(words,total),position,words);
}
for(const words of ['And the fifth one?', 'Jude, can you tell me when the 12th photo was taken?',
                    'Then when was the next photo taken?', '上一张呢？', 'How about the previous one?',
                    '那第三张呢', '小贾，麻烦问一下第十一张照片拍摄于几号？', 'When did I take that picture?']){
  assert.equal(PrivateAssistant.isResultDateQuestion(words),true,words);
}
for(const words of ['那第三张呢，发给我','When did I take that picture and share it?','And that?',
                    'Where was that taken?', '这张照片是在哪儿拍的？',
                    'What about the next month?', '下一张呢，请发出去', 'show the next video',
                    'What about the 11st item?', '第21项是哪天拍的？','What about September?']){
  assert.equal(PrivateAssistant.isResultDateQuestion(words),false,words);
}
{
  const trail=(...items)=>items.map((question,index)=>({threadId:'synthetic',revision:index+1,question}));
  const date='When was the first photo taken?',place='第一张照片是在哪儿拍的？',next='下一张呢？';
  const day=PrivateAssistant.hasDateAnswer;
  assert(day(trail(date,next,'How many?', 'What about the previous one?')));
  assert(day(trail(place,next,'拍摄日期呢？','And the first item?')));
  for(const items of [[place,next],[date,place,'How many?',next],[next],[date,'Find photos',next],
                      [date,'How long is the second video?','And the next one?'],[date,'时长呢？','上一段呢？'],
                      [date,'Why the first photo?',next],[date,'How many?'],[date,...Array(19).fill('How many?'),next]]){
    assert.equal(day(trail(...items)),false,items.join(' / '));
  }
  const changed=trail(date,next);
  changed[0].threadId='another';
  assert.equal(day(changed),false);
  const missing=trail(date,next);
  missing[1].revision++;
  assert.equal(day(missing),false);
}

for(const [duration_sec,clock] of [[.4,'<0:01'],[1,'0:01'],[59.5,'1:00'],[76.4,'1:16'],[3599.6,'1:00:00'],
                                    [7823,'2:10:23'],[null,''],[0,''],[-1,''],['76',''],[Infinity,''],[1e9+1,'']]){
  assert.equal(PrivateAssistant.resultVideoTime({kind:'video',duration_sec}),clock);
  assert.equal(PrivateAssistant.resultVideoTime({kind:'image',duration_sec}),'');
}

const library='family-a',threadId='11111111-1111-4111-8111-111111111111';
const ids=Array.from({length:26},(_,index)=>String(101+index));
const binding='a'.repeat(64),fingerprint='b'.repeat(64);
const interpretation={date_basis:'capture',people:[],tags:[],locations:[],perspective:null};
const media=ids.map((id,index)=>({id,kind:index===2?'other':index%2?'video':'image',width:640,height:480,
  duration_sec:index%2?12:null,taken_at:'2032-09-14T10:00:00Z',thumbnail_url:`/assets/${id}/thumbnail?library=${library}`}));
function result(){
  const filters={media:['image','video','other']};
  return {version:3,kind:'results',reply:'Found items.',context:{library_id:library,binding,fingerprint,
    filters,visible_ids:ids.slice(0,20),total:ids.length,search_version:3},filters,items:media.slice(0,20),total:ids.length,has_more:true,effect:null,interpretation};
}
function sceneResult(){
  const value=imageResult();value.version=4;value.items=value.items.map(item=>({...item,semantic_score:0.75}));
  const scope={...value.context};value.context.search_version=4;value.context.scene={version:1,query:'孩子 flying a kite 蓝桥旁',scope,scores:value.items.map(()=>0.75)};
  value.semantic={mode:'text_to_image',score_kind:'cosine',candidate_count:value.total,coverage:'complete_eligible_images',needs_review:true};
  return value;
}
function imageResult(){const value=result();value.filters.media=['image'];value.context.filters.media=['image'];value.items=value.items.map(item=>({...item,kind:'image'}));return value;}
function thread(revision){return {thread_id:threadId,library_id:library,created_at:'2026-10-16T00:00:00Z',
  updated_at:'2026-10-16T00:00:00Z',expires_at:'2026-11-15T00:00:00Z',revision};}
function envelope(requestId,revision,turn=result()){
  return {version:1,thread_id:threadId,request_id:requestId,status:'completed',revision,recovered:false,error:null,result:turn};
}
function caps(){return {version:1,available:true,threads:true,preferences:true,preferences_applied:true,
  server_owned_turns:true,search:{version:3,date_basis:'capture',perspective:null}};}
function error(status,code){return Object.assign(new Error(code),{status,code});}
function makeController({holdResult=false,denyResult=false,latestMismatch=false,denyCurrent=false,denyBaseCapabilities=false,resultPageCapabilityAvailable=true,sceneSetup=false,storyResumeStore=null,changeTurn=(value)=>value,carry=false}={}){
  const scope={account:'synthetic-account',library,generation:1,locked:false},calls=[];
  let counter=0,latestRequestId=null,latestRevision=0,holdResolve=null,held=null,capabilityCalls=0,pageCapabilityDenied=false,pageCapabilityAvailable=resultPageCapabilityAvailable;
  let currentConflict=false,resultPageError=null,currentRefusal=null;
  let latestTurn;
  const uuid=()=>counter++===0?threadId:`22222222-2222-4222-8222-${String(counter).padStart(12,'0')}`;
  const request=async(path,options={})=>{
    calls.push({path,method:options.method,body:options.body});
    if(path.includes('/capabilities?')){capabilityCalls++;if(denyBaseCapabilities&&capabilityCalls>1)throw error(denyBaseCapabilities===true?403:denyBaseCapabilities,'access_denied');return caps();}
    if(path.includes('/scene-search-capabilities?'))return {version:1,available:true,search_version:4,media:['image']};
    if(path.includes('/scene-page-capabilities?'))return {version:1,available:true,page_size:20};
    if(path.includes('/result-page-capabilities?')){if(pageCapabilityDenied)throw error(403,'access_denied');return {version:1,available:pageCapabilityAvailable,page_size:20,...(carry?{earlier_picks:true}:{})};}
    if(path==='/assistant/workspace/v1/threads'&&options.method==='POST')
      return {version:1,thread:{...thread(0),thread_id:options.body.thread_id}};
    if(path===`/assistant/workspace/v1/threads/${threadId}/turns`){
      latestRequestId=options.body.request_id;latestRevision=options.body.expected_revision+1;
      const turn=options.body.accepts?.includes('scene_search_v1')?sceneResult():sceneSetup?imageResult():result();
      latestTurn=changeTurn(turn,options.body.text);
      return envelope(latestRequestId,latestRevision,latestTurn);
    }
    if(path.endsWith('/scene-pages')){
      const page=options.body.page,offset=(page-1)*20,items=media.slice(offset,offset+20).map(item=>({...item,kind:'image',semantic_score:0.75}));
      return {version:1,thread_id:threadId,request_id:latestRequestId,revision:latestRevision,page,page_size:20,total:ids.length,has_more:offset+20<ids.length,binding,fingerprint,ranking_sha256:'c'.repeat(64),items,semantic:{mode:'text_to_image',score_kind:'cosine',candidate_count:ids.length,coverage:'complete_eligible_images',needs_review:true}};
    }
    if(path.endsWith('/result-pages')){
      if(resultPageError)throw error(resultPageError,'page_refused');
      const page=options.body.page,offset=(page-1)*20;
      return {version:options.body.version,...(options.body.pick_source?{pick_source:options.body.pick_source}:{}),
        library_id:library,thread_id:threadId,request_id:latestRequestId,revision:latestRevision,
        search_version:3,binding,fingerprint,page,page_size:20,total:ids.length,has_more:offset+20<ids.length,items:media.slice(offset,offset+20)};
    }
    if(path.includes(`/requests/${latestRequestId}/current-result?`)){
      const requestedId=path.split('/requests/')[1].split('/')[0];
      if(denyCurrent)throw error(403,'access_denied');
      if(currentRefusal)throw error(currentRefusal,'result_unavailable');
      if(latestMismatch||currentConflict)throw error(409,'context_changed');
      if(denyResult)throw error(403,'access_denied');
      if(holdResult){holdResult=false;held=new Promise(resolve=>{holdResolve=resolve;});await held;}
      if(requestedId!==latestRequestId)throw error(409,'context_changed');
      return {...envelope(requestedId,latestRevision,carry?latestTurn:result()),recovered:true};
    }
    if(path.includes('/current-result?'))throw error(409,'context_changed');
    if(path.includes(`/requests/${latestRequestId}`)){
      if(denyResult)throw error(403,'access_denied');
      if(holdResult){holdResult=false;held=new Promise(resolve=>{holdResolve=resolve;});await held;}
      return {...envelope(path.split('/requests/')[1].split('?')[0],latestRevision,carry?latestTurn:result()),recovered:true};
    }
    if(path.startsWith(`/assistant/workspace/v1/threads/${threadId}?`)){
      return {version:1,thread:thread(latestRevision),exchanges:[],latest_request_id:latestMismatch?'33333333-3333-4333-8333-333333333333':latestRequestId};
    }
    throw new Error(`Unexpected synthetic request: ${options.method} ${path}`);
  };
  const instantiate=(view=scope)=>PrivateAssistant.createController({scope:()=>view,request,newUUID:uuid,storyResumeStore});
  const controller=instantiate();
  return {controller,scope,calls,instantiate,release(){holdResolve?.();},setLatestMismatch(value){latestMismatch=value;},
    deny(){denyResult=true;},denyPageCapability(){pageCapabilityDenied=true;},disablePageCapability(){pageCapabilityAvailable=false;},
    setCurrentRefusal(value){currentRefusal=value;},setCurrentConflict(value){currentConflict=value;},setPageError(status){resultPageError=status;}};
}

(async()=>{
  async function previewFixture(options){
    const fixture=makeController(options),{controller}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();
    await controller.send('Find family photos and videos');
    controller.toggleStoryItem('102');await controller.resultPage(2);
    controller.toggleStoryItem('121');controller.moveStoryItem('121',-1);
    controller.setDraft('Keep this private note');
    return fixture;
  }
  {
    const {controller,calls}=await previewFixture();
    const {storySelection:picks,resultPageResult:page}=controller.state();
    const before=calls.length;
    await assert.rejects(controller.previewStoryPick(1,picks[1]),e=>e.code==='conflict');
    await assert.rejects(controller.previewStoryPick(3,picks[0]),e=>e.code==='conflict');
    await assert.rejects(controller.previewStoryPick('1',picks[0]),e=>e.code==='conflict');
    assert.equal(calls.length,before,'a missing or moved pick never becomes another lookup');
    const second=await controller.previewStoryPick(2,picks[1]);
    assert.equal(second.id,'102');assert.equal(second.kind,'video');
    assert.equal(calls.length,before+1);
    assert.match(calls.at(-1).path,/\/current-result\?/);
    assert.strictEqual(controller.state().resultPageResult,page);
    assert.equal(controller.state().resultPageActive,true);
    await controller.returnResults();
    const saved=controller.state(),reads=calls.length;
    const first=await controller.previewStoryPick(1,saved.storySelection[0]);
    assert.equal(first.id,'121');assert.equal(first.kind,'image');
    assert.equal(calls.length,reads+1);
    assert.match(calls.at(-1).path,/\/result-pages$/);
    assert.deepEqual(calls.at(-1).body,{version:1,library_id:library,expected_revision:1,page:2});
    assert.equal(controller.state().resultPageActive,false);
    assert.strictEqual(controller.state().currentResult,saved.currentResult);
    assert.deepEqual(controller.state().storySelection.map(i=>i.id),['121','102']);
    assert.equal(controller.state().draft,'Keep this private note');
    controller.close();
  }
  for(const change of ['account','library','generation','locked','selection']){
    const fixture=await previewFixture({holdResult:true}),{controller,scope}=fixture;
    const pending=controller.previewStoryPick(2,controller.state().storySelection[1]);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(controller.state().storySelectionBusy,true);
    if(change==='selection')controller.toggleStoryItem('102');
    else scope[change]=change==='locked'?true:change==='generation'?2:'other';
    fixture.release();
    await assert.rejects(pending,change);
    if(change==='selection')assert.deepEqual(controller.state().storySelection.map(i=>i.id),['121']);
    controller.close();
  }
  for(const status of [429,503]){
    const fixture=await previewFixture(),{controller,calls}=fixture;
    const {storySelection:picks}=controller.state(),before=calls.length;
    fixture.setPageError(status);
    await assert.rejects(controller.previewStoryPick(1,picks[0]),error=>error.status===status);
    assert.equal(calls.length,before+1,'no automatic retry or cached media');
    assert.deepEqual(controller.state().storySelection,picks,'a temporary service refusal retains the checked order');
    assert.equal(controller.state().storySelectionReady,true);
    fixture.setPageError(null);
    assert.equal((await controller.previewStoryPick(1,picks[0])).id,'121');
    assert.equal(calls.length,before+2,'asking again always checks authorization again');
    controller.close();
  }
  for(const mode of ['stale','denied','page-conflict']){
    const fixture=await previewFixture(),{controller}=fixture;
    const n=mode==='page-conflict'?1:2;
    if(mode==='stale')fixture.setCurrentConflict(true);
    if(mode==='denied')fixture.deny();
    if(mode==='page-conflict')fixture.setPageError(409);
    await assert.rejects(controller.previewStoryPick(n,controller.state().storySelection[n-1]),mode);
    assert.equal(controller.state().storySelectionReady,false);
    assert.deepEqual(controller.state().storySelection,[]);
    assert.equal(controller.state().draft,'Keep this private note');
    controller.close();
  }
  for(const sceneArrivesFirst of [true,false]){
    const scope={account:'synthetic-account',library,generation:1,locked:false};
    let deliverScene,reads=0;
    const scene=new Promise(resolve=>{deliverScene=resolve;});
    const request=async path=>{
      if(path.includes('/capabilities?'))return ++reads===1?caps():{...caps(),available:false,server_owned_turns:false};
      if(path.includes('/scene-page-capabilities?'))return scene;
      if(path.includes('/result-page-capabilities?'))throw error(403,'access_denied');
      throw new Error('Unexpected capability read');
    };
    const controller=PrivateAssistant.createController({scope:()=>scope,request,newUUID:()=>threadId});
    await controller.capabilities();
    const pending=controller.scenePageCapabilities();
    if(sceneArrivesFirst){
      deliverScene({version:1,available:true,page_size:20});
      assert.equal(await pending,true);
    }
    assert.equal(await controller.resultPageCapabilities(),false);
    assert.equal(reads,2);
    if(!sceneArrivesFirst){
      deliverScene({version:1,available:true,page_size:20});
      assert.equal(await pending,false,'a late paging reply cannot override lost workspace access');
    }
    assert.equal(controller.state().capabilities.available,false);
    assert.equal(controller.state().scenePageAvailable,false,'a disabled workspace clears both paging modes');
    assert.equal(controller.state().resultPageAvailable,false);
    controller.close();
  }
  {
    const {controller,calls}=makeController();
    await controller.capabilities();await controller.create();await controller.send('Find family photos and videos');
    assert.equal(controller.state().storySelectionReady,true,'a current result permits selection before anything is selected');
    controller.toggleStoryItem('101');controller.toggleStoryItem('102');
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['101','102'],'selection preserves user order');
    assert.throws(()=>controller.toggleStoryItem('103'),error=>error.code==='invalid_input','unsupported media cannot be selected');
    controller.toggleStoryItem('101');controller.toggleStoryItem('101');
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['102','101'],'duplicate toggles do not duplicate IDs');
    const prepared=await controller.prepareStorySelection();
    assert.deepEqual(prepared.map(item=>item.id),['102','101']);
    assert.equal(Object.isFrozen(prepared),true);assert.equal(Object.isFrozen(prepared[0]),true);
    assert.equal(calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).length,1,
      'preparation only reads the existing result; it does not create a turn');
    assert.equal(calls.some(call=>call.method==='GET'&&call.path.includes('/current-result?')),true,
      'preparation uses the latest-any-status current-result guard');
    assert.equal(calls.some(call=>call.method==='GET'&&call.path.includes(`/threads/${threadId}?`)),false,
      'freshness comes from one guarded read, not latest-completed thread metadata');
    controller.close();
  }
  {
    const {controller}=makeController();await controller.capabilities();await controller.create();await controller.send('First search');
    controller.toggleStoryItem('101');await controller.send('Refined search');
    assert.deepEqual(controller.state().storySelection,[],'a new/refined turn invalidates the prior selection');
    assert.equal(controller.state().storySelectionReady,true);
    controller.close();
  }
  for(const {question,changed=false,cleared=false,refinement=false} of [
    {question:'Why result 1?'},
    {question:'为什么是第1项结果？'},
    {question:'Why the second video'},
    {question:'为什么是第一张照片？'},
    {question:'Why did the 12th video match?'},
    {question:'第十一项为什么匹配？'},
    {question:'第二项呢？'},
    {question:'下一张呢？'},
    {question:'Where was that taken?'},
    {question:'这张照片是在哪儿拍的？'},
    {question:'Where was item 2 taken?',changed:true},
    {question:'Where was that taken and send it',refinement:true},
    {question:'How long is the second clip?'},
    {question:'How long is the video?'},
    {question:'这一段有多久？'},
    {question:'Please tell me how long this video is.'},
    {question:'How long does the next one last?'},
    {question:'What’s the duration of item 2?'},
    {question:'第二段视频有多长时间？'},
    {question:'小贾，第 2 项视频的时长是多少？'},
    {question:'它有多久？'},
    {question:'时长呢？',changed:true},
    {question:'这一段视频有多长，发出去',refinement:true},
    {question:'What is the duration of item 2 then delete it',refinement:true},
    {question:'How long is the first photo?',refinement:true},
    {question:'Why did that one match?'},
    {question:'这张为什么匹配？',cleared:true},
    {question:'What about the previous one?',changed:true},
    {question:'How about the second one?'},
    {question:'When did we take this photo?'},
    {question:'What did you find?'},
    {question:'当前筛选条件是什么？'},
    {question:'Please describe these results',changed:true},
    {question:'What are we looking for?',cleared:true},
    {question:'第一张拍摄于哪一天',cleared:true},
    {question:'Why the second result?',changed:true},
    {question:'What did you find last year?',refinement:true},
    {question:'只看最早那天',refinement:true},
    {question:'Show me the videos from the latest day',refinement:true},
    {question:'What about the next month?',refinement:true},
    {question:'只看九月，发给我',refinement:true},
    {question:'这些视频是什么时候录的？'},
    {question:'现在只看照片',refinement:true},
    {question:'Find the family photos',refinement:true},
    {question:'How many photos are there?'},
    {question:'那一共有几张？'},
    {question:'这些里面有没有视频？'},
    {question:'Are any of these photos?'},
    {question:'Do these include any videos?',changed:true},
    {question:'这些里面有视频吗？',cleared:true},
    {question:'how many results?',changed:true},
    {question:'一共多少张',cleared:true},
    {question:'Why result 1?',changed:true},
    {question:'Why result 1?',cleared:true},
  ]){
    const original='Find the family photos';
    const {controller,calls}=makeController({changeTurn:(turn,text)=>{
      if(changed&&text===question)turn.context.fingerprint='c'.repeat(64);
      return turn;
    }});
    await controller.capabilities();await controller.create();await controller.send(original);
    controller.toggleStoryItem('102');controller.toggleStoryItem('101');
    const before=calls.length;
    assert.equal(controller.canAskWithPicks(question),!refinement,question);
    assert.equal(calls.length,before,'checking a spoken question stays local');
    const pending=controller.send(question);
    if(cleared)controller.clearStorySelection();
    const reply=await pending;
    const kept=!changed&&!cleared&&!refinement;
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),kept?['102','101']:[],
      'only a read-only question with the same authorized result and no intervening clear can keep picks: '+question);
    assert.equal(calls.length,before+1,'answering the question needs only its own turn request');
    if(kept){
      assert.equal(controller.storyDirectionCandidate().text,original);
      const prepared=await controller.prepareStorySelection();
      assert.deepEqual(prepared.map(item=>item.id),['102','101']);
      assert(calls.at(-1).path.includes(`/requests/${reply.request_id}/current-result?`),
        'handoff freshly checks the result bound to the explanation receipt');
    }
    controller.close();
  }
  {
    const fixture=makeController(),{controller,calls}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();
    await controller.send('Choose frames for a story');
    controller.toggleStoryItem('102');await controller.resultPage(2);controller.toggleStoryItem('121');
    controller.moveStoryItem('121',-1);
    const started=calls.length;
    await controller.read(threadId,{preserveStorySelection:true});
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['121','102'],
      'reloading the same current conversation retains the exact ordered selection');
    assert.equal(calls.slice(started).filter(call=>call.path.includes('/current-result?')).length,1);
    assert(calls.slice(started).every(call=>call.method==='GET'),'restoring the selection only reads the existing result');
    fixture.deny();
    await controller.read(threadId,{preserveStorySelection:true});
    assert.deepEqual(controller.state().storySelection,[],'unconfirmed result authority clears the old selection');
    controller.close();
  }
  {
    let stored=null;
    const storyResumeStore={read:()=>JSON.parse(stored),write:value=>{stored=JSON.stringify(value);}};
    const fixture=makeController({storyResumeStore}),{controller,calls}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();
    await controller.send('Find photos to use in a story');
    controller.toggleStoryItem('101');await controller.resultPage(2);controller.toggleStoryItem('121');
    controller.moveStoryItem('121',-1);
    const saved=storyResumeStore.read();
    assert.deepEqual(saved.picks,[{id:'121',page:2},{id:'101',page:1}]);
    assert.deepEqual(Object.keys(saved).sort(),['account','binding','fingerprint','format','library','picks','request_id','revision','thread_id','total','version']);
    assert(!stored.includes('thumbnail')&&!stored.includes('Find photos'));

    const reopened=fixture.instantiate();
    await reopened.capabilities();await reopened.resultPageCapabilities();
    const started=calls.length;
    await reopened.read(threadId);
    assert.deepEqual(reopened.state().storySelection.map(item=>item.id),['121','101']);
    assert.deepEqual(calls.slice(started).map(call=>[call.method,call.path.split('?')[0].split('/').at(-1)]),
      [['GET',threadId],['GET','current-result'],['POST','result-pages']],
      'a fresh controller reads the bound receipt and only the off-page picks it needs');
    assert.deepEqual((await reopened.prepareStorySelection()).map(item=>item.id),['121','101']);
    reopened.close();

    storyResumeStore.write(saved);
    const retry=fixture.instantiate();
    await retry.capabilities();await retry.resultPageCapabilities();
    fixture.setPageError(503);
    await retry.read(threadId);
    assert.deepEqual(retry.state().storySelection,[],'a failed page read cannot partially recover the selection');
    assert.deepEqual(storyResumeStore.read(),saved,'a temporary page failure leaves the selection available to retry');
    assert.equal(retry.state().retryPicks,true);
    assert.equal(retry.state().heldPicks,2);
    assert.equal(retry.state().storySelectionReady,false);
    assert.throws(()=>retry.toggleStoryItem('101'));
    retry.setDraft('a draft in progress');
    await retry.retryPicks();
    assert.equal(retry.state().retryPicks,true);
    fixture.setPageError(null);
    const beforeRetry=fixture.calls.length;
    await retry.retryPicks();
    assert.equal(retry.state().retryPicks,false);
    assert.equal(retry.state().draft,'a draft in progress');
    assert.equal(fixture.calls.slice(beforeRetry).filter(c=>c.path.includes('/current-result?')).length,1);
    await assert.rejects(retry.retryPicks());
    assert.deepEqual(retry.state().storySelection.map(item=>item.id),['121','101']);
    retry.clearStorySelection();
    assert.equal(storyResumeStore.read(),null);
    retry.close();

    const refusedCases=[
      {record:{...saved,account:'someone-else'},receiptReads:0,pageReads:0},
      {record:{...saved,library:'another-library'},receiptReads:0,pageReads:0},
      {record:{...saved,picks:[{id:'121',page:2},{id:'121',page:1}]},receiptReads:0,pageReads:0},
      {record:{...saved,fingerprint:'d'.repeat(64)},receiptReads:1,pageReads:0},
      {record:{...saved,picks:[{id:'126',page:1},{id:'101',page:1}]},receiptReads:1,pageReads:0},
      {record:{...saved,picks:[{id:'999',page:2},{id:'101',page:1}]},receiptReads:1,pageReads:1},
      {record:saved,expired:true,receiptReads:1,pageReads:0},
    ];
    for(const {record,expired,receiptReads,pageReads} of refusedCases){
      storyResumeStore.write(record);
      fixture.setCurrentConflict(!!expired);
      const refused=fixture.instantiate();
      await refused.capabilities();await refused.resultPageCapabilities();
      const start=calls.length;
      await refused.read(threadId);
      assert.deepEqual(refused.state().storySelection,[]);
      assert.equal(storyResumeStore.read(),null);
      assert.equal(calls.slice(start).filter(call=>call.path.includes('/current-result?')).length,receiptReads);
      assert.equal(calls.slice(start).filter(call=>call.path.endsWith('/result-pages')).length,pageReads);
      refused.close();
    }
    fixture.setCurrentConflict(false);
    await controller.returnResults();
    assert.deepEqual(storyResumeStore.read(),saved);
    await controller.send('Only photos from this year');
    assert.equal(storyResumeStore.read(),null,'a new search drops the saved picks');
    controller.close();
  }
  {
    const {controller,calls}=makeController();await controller.capabilities();await controller.resultPageCapabilities();await controller.create();await controller.send('Choose story frames');
    controller.toggleStoryItem('101');controller.toggleStoryItem('102');await controller.resultPage(2);controller.toggleStoryItem('121');
    const before=controller.state().storySelection.slice(),callCount=calls.length;
    const moved=controller.moveStoryItem('121',-1);assert.equal(Object.isFrozen(moved),true);
    assert.deepEqual(moved.map(item=>item.id),['101','121','102']);
    controller.moveStoryItem('121',-1);controller.moveStoryItem('101',1);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['121','102','101'],'off-page frames can move in both directions');
    for(const item of before)assert.strictEqual(controller.state().storySelection.find(frame=>frame.id===item.id),item,'movement preserves authorized media metadata');
    controller.moveStoryItem('121',-1);controller.moveStoryItem('101',1);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['121','102','101'],'first and last boundaries are no-ops');
    assert.throws(()=>controller.moveStoryItem('126',-1),error=>error.code==='invalid_input','unselected media cannot be introduced by moving');
    for(const direction of [0,2,'1',null])assert.throws(()=>controller.moveStoryItem('121',direction),error=>error.code==='invalid_input');
    assert.equal(calls.length,callCount,'movement does not read, search, generate, or save');
    await controller.returnResults();
    assert.deepEqual((await controller.prepareStorySelection()).map(item=>item.id),['121','102','101'],'fresh handoff retains the deliberate cross-page order');
    controller.close();
  }
  {
    const fixture=makeController({holdResult:true}),{controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Choose frames');controller.toggleStoryItem('101');controller.toggleStoryItem('102');
    const pending=controller.prepareStorySelection();await new Promise(resolve=>setImmediate(resolve));
    assert.throws(()=>controller.moveStoryItem('102',-1),error=>error.code==='conflict','movement cannot race the fresh editor handoff');
    fixture.release();assert.deepEqual((await pending).map(item=>item.id),['101','102']);controller.close();
  }
  {
    const fixture=makeController(),{controller,calls}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();
    await controller.send('Find a long result set');await controller.resultPage(2);
    controller.setDraft('Any videos?');fixture.setCurrentConflict(true);
    await assert.rejects(controller.returnResults(),error=>error.status===409);
    assert.equal(controller.state().resultReturnFailed,true);
    assert.equal(controller.state().draft,'Any videos?');
    assert.equal(controller.state().currentResult,null);
    const before=calls.length;
    await assert.rejects(controller.send(),error=>error.code==='context_changed');
    await assert.rejects(controller.sendScene('beach'),error=>error.code==='context_changed');
    assert.equal(calls.length,before,'never run a follow-up without the revalidated filters');
    controller.close();
  }
  {
    const {controller,calls}=makeController();await controller.capabilities();await controller.resultPageCapabilities();await controller.create();await controller.send('Find a long result set');
    for(const id of ids.slice(0,20))if(id!=='103')controller.toggleStoryItem(id);
    assert.equal(controller.state().storySelection.length,19);
    const page=await controller.resultPage(2);assert.equal(page.items.length,6);assert.equal(page.has_more,false);
    for(const item of page.items.slice(0,5))controller.toggleStoryItem(item.id);
    assert.equal(controller.state().storySelection.length,24);
    assert.throws(()=>controller.toggleStoryItem(page.items[5].id),error=>error.code==='invalid_input','the handoff remains capped at 24 unique media');
    controller.moveStoryItem(page.items[4].id,-1);
    assert.equal(controller.state().storySelection.length,24,'reordering does not change the selection cap');
    assert.throws(()=>controller.toggleStoryItem(page.items[5].id),error=>error.code==='invalid_input');
    controller.clearStorySelection();await controller.returnResults();
    for(const id of ids.slice(0,20))if(id!=='103')controller.toggleStoryItem(id);
    await controller.resultPage(2);for(const item of media.slice(20,25))controller.toggleStoryItem(item.id);
    assert.equal(controller.state().storySelection.length,24);
    await assert.rejects(controller.send('Refine while on page two'),error=>error.code==='conflict','a non-first page must be returned before refining');
    const selectedBeforeReturn=controller.state().storySelection.map(item=>item.id);
    const returned=await controller.returnResults();assert.equal(returned.current_result.items.length,20);
    assert.equal(controller.state().resultPageActive,false);assert.deepEqual(controller.state().storySelection.map(item=>item.id),selectedBeforeReturn,
      'returning to the first page preserves ordered choices from all pages');
    const prepared=await controller.prepareStorySelection();assert.equal(prepared.length,24);
    assert.equal(calls.filter(call=>call.method==='POST'&&call.path.endsWith('/turns')).length,1,
      'paging, return and preparation do not create assistant turns');
    assert.equal(calls.filter(call=>call.method==='POST'&&call.path.endsWith('/result-pages')).length,2);
    controller.close();
  }
  {
    const fixture=makeController(),{controller}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();await controller.send('Find a long result set');
    await controller.resultPage(2);assert.equal(controller.state().storySelection.length,0);
    fixture.denyPageCapability();
    assert.equal(await controller.resultPageCapabilities(),false);
    assert.equal(controller.state().resultPageActive,false,'an old-route optional 403 exits page mode');
    assert.equal(controller.state().currentResult,null,'stale page/result content is cleared when Return cannot be trusted');
    assert.equal(controller.state().storySelectionReady,false);
    controller.close();
  }
  {
    const fixture=makeController({sceneSetup:true,resultPageCapabilityAvailable:false}),{controller}=fixture;
    await controller.capabilities();await controller.sceneCapabilities();await controller.scenePageCapabilities();
    await controller.create();await controller.send('Find images');await controller.sendScene('孩子 flying a kite 蓝桥旁');await controller.scenePage(2);controller.toggleStoryItem(ids[20]);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),[ids[20]]);
    assert.equal(await controller.resultPageCapabilities(),false);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),[ids[20]],
      'ordinary paging capability loss does not prune a selection from semantic scene pages');
    assert.equal(controller.state().scenePageActive,true);
    controller.close();
  }
  {
    const fixture=makeController(),{controller}=fixture;
    await controller.capabilities();await controller.resultPageCapabilities();await controller.create();await controller.send('Find a long result set');
    controller.toggleStoryItem(ids[0]);await controller.resultPage(2);controller.toggleStoryItem(ids[20]);
    await controller.returnResults();assert.deepEqual(controller.state().storySelection.map(item=>item.id),[ids[0],ids[20]]);
    fixture.disablePageCapability();assert.equal(await controller.resultPageCapabilities(),false);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),[ids[0]],
      'loss of paging removes off-page choices while preserving valid first-page choices');
    controller.close();
  }
  {
    const {controller,setLatestMismatch}=makeController();await controller.capabilities();await controller.create();await controller.send('Find a photo');
    controller.toggleStoryItem('101');setLatestMismatch(true);
    await assert.rejects(controller.prepareStorySelection(),error=>error.code==='context_changed');
    assert.deepEqual(controller.state().storySelection,[],'a latest-request conflict clears the selection');
    assert.equal(controller.state().storySelectionReady,false,'a failed freshness check also revokes its result source');
    controller.close();
  }
  {
    const fixture=makeController({holdResult:true});const {controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    const pending=controller.prepareStorySelection();
    await new Promise(resolve=>setImmediate(resolve));
    controller.toggleStoryItem('101');fixture.release();
    await assert.rejects(pending,error=>error.code==='scope_changed','a selection change during readback suppresses the handoff');
    assert.deepEqual(controller.state().storySelection,[]);
    controller.close();
  }
  {
    const fixture=makeController({holdResult:true});const {controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Original search');controller.toggleStoryItem('101');
    const pending=controller.prepareStorySelection();await new Promise(resolve=>setImmediate(resolve));
    await controller.send('New search');controller.toggleStoryItem('102');fixture.release();
    await assert.rejects(pending,error=>error.code==='context_changed');
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['102'],
      'an old readback cannot clear a newer search selection');
    controller.close();
  }
  {
    const fixture=makeController({denyResult:true,denyBaseCapabilities:true});const {controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    await assert.rejects(controller.prepareStorySelection(),error=>error.code==='access_denied');
    assert.deepEqual(controller.state().storySelection,[],'permission revocation clears selected media');
    assert.equal(controller.state().locked,true);
    controller.close();
  }
  {
    const fixture=makeController({denyCurrent:true,denyBaseCapabilities:503});const {controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    await assert.rejects(controller.prepareStorySelection());
    assert.deepEqual(controller.state().storySelection,[],'a failed membership probe cannot turn a refusal into a retry');
    controller.close();
  }
  for(const status of [429,500,502,503,504]){
    const fixture=makeController();const {controller,calls}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find our family photos and clips');
    controller.toggleStoryItem('102');controller.toggleStoryItem('101');
    const reads=()=>calls.filter(row=>row.path.includes('/current-result?')).length;
    assert.equal(controller.state().keepPicks,false);
    fixture.setCurrentRefusal(status);
    await assert.rejects(controller.prepareStorySelection(),e=>e.code==='request_failed'&&e.status===status);
    assert.deepEqual(controller.state().storySelection.map(item=>item.id),['102','101']);
    assert.equal(reads(),1,'no automatic retry');
    fixture.setCurrentRefusal(null);
    assert.deepEqual((await controller.prepareStorySelection()).map(item=>item.id),['102','101']);
    assert.equal(reads(),2,'a new check is required before handoff');
    await controller.send('Show videos instead');
    assert.deepEqual(controller.state().storySelection,[],'a different search still requires opting in to carry picks');
    controller.close();
  }
  {
    const fixture=makeController({denyCurrent:true});const {controller,calls}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    await assert.rejects(controller.prepareStorySelection(),error=>error.code==='unavailable',
      'an older API boundary 403 disables this optional handoff without treating membership as revoked');
    assert.equal(controller.state().locked,false);
    assert.deepEqual(controller.state().storySelection,[]);
    assert.equal(calls.filter(call=>call.path.includes('/capabilities?')).length,2,'the base capability route distinguishes old-route 403 from revoked membership');
    controller.close();
  }
  {
    const fixture=makeController({denyCurrent:true,denyBaseCapabilities:true});const {controller}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    await assert.rejects(controller.prepareStorySelection(),error=>error.code==='access_denied');
    assert.equal(controller.state().locked,true,'a real base capability 403 still revokes membership');
    controller.close();
  }
  {
    const fixture=makeController();const {controller,scope}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    scope.generation++;
    assert.deepEqual(controller.state().storySelection,[],'account/library generation changes clear selection');
    assert.equal(controller.state().storySelectionReady,false);
    controller.close();
  }
  {
    const fixture=makeController();const {controller,scope}=fixture;
    await controller.capabilities();await controller.create();await controller.send('Find a photo');controller.toggleStoryItem('101');
    scope.library='family-b';
    assert.throws(()=>controller.toggleStoryItem('101'),error=>error.code==='conflict',
      'a direct deselection synchronizes scope before returning any older-library selection');
    assert.deepEqual(controller.state().storySelection,[]);
    controller.close();
  }
  {
    const {controller,scope}=makeController();await controller.capabilities();await controller.create();await controller.send('Choose frames');controller.toggleStoryItem('101');controller.toggleStoryItem('102');
    scope.generation++;
    assert.throws(()=>controller.moveStoryItem('102',-1),error=>error.code==='conflict','movement rechecks account/library generation');
    assert.deepEqual(controller.state().storySelection,[]);controller.close();
  }
  for(const scenario of ['answer','clear','binding','scope','new thread','without opt-in']){
    const fixture=makeController({carry:true,changeTurn:(value,text)=>{
      if(text==='which month?')return {...value,kind:'clarification'};
      if(text==='January'&&scenario==='binding')value.context.binding='d'.repeat(64);
      return value;
    }});
    const c=fixture.controller;
    await c.capabilities();await c.resultPageCapabilities();await c.create();await c.send('photos');
    c.toggleStoryItem('101');
    if(scenario!=='without opt-in')c.setKeepPicks(true);
    await c.send('which month?');
    assert.equal(c.state().heldPicks,scenario==='without opt-in'?0:1);
    assert.deepEqual(c.state().storySelection,[]);
    await assert.rejects(c.prepareStorySelection());
    if(scenario==='scope'){
      fixture.scope.generation++;assert.equal(c.state().heldPicks,0);continue;
    }
    if(scenario==='clear')c.clearStorySelection();
    if(scenario==='new thread'){
      await c.create();assert.notEqual(c.state().activeThread.thread_id,threadId);
    }else await c.send('January');
    assert.equal(c.state().heldPicks,0);
    assert.deepEqual(c.state().storySelection.map(item=>item.id),scenario==='answer'?['101']:[]);
    c.close();
  }
  for(const scenario of ['resume','two questions','clear','no consent','stale','wrong scope','changed binding',
                          'changed revision','capability lost','access lost','tamper','temporary failure',
                          'clear retry','denied retry','stale retry','reopen retry','late retry']){
    let stored=null;
    const store={read:()=>JSON.parse(stored),write:v=>{stored=JSON.stringify(v);}};
    const fixture=makeController({carry:true,storyResumeStore:store,changeTurn:(res,text)=>{
      if(text==='which month?'||text==='which year?')return {...res,kind:'clarification'};
      if(text==='January'&&scenario==='changed binding')res.context.binding='d'.repeat(64);
      return res;
    }});
    const c=fixture.controller;
    await c.capabilities();await c.resultPageCapabilities();await c.create();
    const first=await c.send('family trip');
    c.toggleStoryItem('101');await c.resultPage(2);c.toggleStoryItem('121');await c.returnResults();
    c.moveStoryItem('121',-1);
    if(scenario!=='no consent')c.setKeepPicks(true);
    await c.send('which month?');
    if(scenario==='no consent'){assert.equal(store.read(),null);continue;}
    const record=store.read();
    assert(record?.waiting&&record.keep,'a pending clarification survives reload only with consent');
    assert(!/month|trip|thumbnail|duration|taken_at|text|reply/.test(stored));
    assert.deepEqual(record.picks,[{id:'121',page:2,origin:first.request_id},{id:'101',page:1,origin:first.request_id}]);
    if(scenario==='changed revision')store.write({...record,revision:record.revision+1});
    if(scenario==='stale')store.write({...record,fingerprint:'e'.repeat(64)});
    if(scenario==='wrong scope')store.write({...record,account:'other'});
    if(scenario==='tamper')store.write({...record,picks:[{...record.picks[0],page:1}]});
    if(scenario==='capability lost')fixture.disablePageCapability();
    const back=fixture.instantiate(),start=fixture.calls.length;
    await back.capabilities();await back.read(threadId);
    assert(!fixture.calls.slice(start).some(c=>c.path.endsWith('/result-pages')||c.path.includes('/current-result?')),
      'a question is not an authorized results page');
    assert.deepEqual(back.state().storySelection,[]);
    assert.equal(back.state().storySelectionReady,false);
    await assert.rejects(back.prepareStorySelection());
    if(['stale','wrong scope','changed revision','capability lost'].includes(scenario)){
      assert.equal(back.state().heldPicks,0,scenario);assert.equal(store.read(),null,scenario);continue;
    }
    assert.equal(back.state().heldPicks,scenario==='tamper'?1:2,scenario);
    if(scenario==='clear'){back.clearStorySelection();assert.equal(store.read(),null);}
    if(scenario==='two questions'){await back.send('which year?');assert.equal(back.state().heldPicks,2);}
    if(scenario==='access lost')fixture.setPageError(409);
    const retry=scenario==='temporary failure'||scenario.endsWith(' retry');
    if(retry)fixture.setPageError(503);
    const reply=await back.send('January');
    assert.equal(reply.status,'completed');
    assert.equal(back.state().pendingTurn,null);
    const selected=controller=>controller.state().storySelection.map(i=>i.id);
    if(retry){
      assert.deepEqual(selected(back),[]);assert(store.read()?.keep);
      assert.equal(back.state().retryPicks,true);
      assert.equal(back.state().heldPicks,2);
      fixture.setPageError(null);
      if(scenario==='clear retry'){
        back.clearStorySelection();assert.equal(store.read(),null);
        await assert.rejects(back.retryPicks());continue;
      }
      if(scenario==='reopen retry'){
        await back.read(threadId);assert.deepEqual(selected(back),['121','101']);continue;
      }
      if(scenario==='denied retry'||scenario==='stale retry'){
        fixture.setPageError(scenario==='denied retry'?403:409);
        await assert.rejects(back.retryPicks());
        assert.equal(store.read(),null);assert.deepEqual(selected(back),[]);
        assert.equal(back.state().retryPicks,false);continue;
      }
      const start=fixture.calls.length,recovery=back.retryPicks();
      assert.equal(back.state().storySelectionBusy,true);
      if(scenario==='late retry'){
        back.clearStorySelection();await assert.rejects(recovery);
        assert.equal(store.read(),null);assert.deepEqual(selected(back),[]);continue;
      }
      await recovery;
      assert.equal(back.state().retryPicks,false);
      assert(fixture.calls.slice(start).every(c=>c.path.endsWith('/result-pages')));
    }
    if(['resume','two questions','temporary failure'].includes(scenario)){
      assert.deepEqual(selected(back),['121','101'],scenario);
      assert.equal(back.state().keepPicks,true);
      assert.deepEqual((await back.prepareStorySelection()).map(i=>i.id),selected(back));
      assert.equal(store.read().waiting,undefined);
    }else{assert.deepEqual(selected(back),[],scenario);assert.equal(store.read(),null,scenario);}
    back.close();
  }
  for(const scenario of ['reload','denied','expired','retry','tamper','old server','binding','clear','disable','scope','zero']){
    let stored=null;
    const storyResumeStore={read:()=>JSON.parse(stored),write:value=>{stored=JSON.stringify(value);}};
    const changeTurn=(value,text)=>{
      if(text==='first')return value;
      const chosen=scenario==='zero'?[]:[media[1]];
      const filters={media:['video']};
      return {...value,items:chosen,total:chosen.length,has_more:false,filters,context:{...value.context,filters,
        binding:scenario==='binding'?'d'.repeat(64):binding,visible_ids:chosen.map(item=>item.id),total:chosen.length,fingerprint:'e'.repeat(64)}};
    };
    const fixture=makeController({storyResumeStore,changeTurn,carry:scenario!=='old server'});
    const {controller:c,calls}=fixture;
    await c.capabilities();await c.resultPageCapabilities();await c.create();
    const first=await c.send('first');
    c.toggleStoryItem('101');c.toggleStoryItem('104');
    if(scenario==='old server'){
      assert.equal(c.state().canKeepPicks,false);assert.throws(()=>c.setKeepPicks(true));
      continue;
    }
    await c.resultPage(2);c.toggleStoryItem('121');c.setKeepPicks(true);
    await c.returnResults();
    assert.equal(c.canAskWithPicks('only videos'),true);
    const second=await c.send('only videos');
    const order=controller=>controller.state().storySelection.map(item=>item.id);
    if(scenario==='binding'){
      assert.deepEqual(order(c),[]);assert.equal(storyResumeStore.read(),null);continue;
    }
    assert.deepEqual(order(c),['101','104','121']);
    if(scenario!=='zero')c.toggleStoryItem('102');
    if(scenario==='scope'){
      fixture.scope.account='another';assert.deepEqual(order(c),[]);assert.equal(storyResumeStore.read(),null);continue;
    }
    if(scenario==='disable'){
      c.setKeepPicks(false);await c.send('only videos');assert.deepEqual(order(c),[]);continue;
    }
    if(scenario==='clear'){
      c.clearStorySelection();assert.deepEqual(order(c),[]);assert.equal(c.state().keepPicks,false);
      assert.equal(storyResumeStore.read(),null);continue;
    }
    const record=storyResumeStore.read();
    assert(record.keep&&record.picks.slice(0,3).every(p=>p.origin===first.request_id));
    assert(!/videos|thumbnail|duration|taken_at|text|first/.test(stored));
    if(scenario==='tamper')storyResumeStore.write({...record,picks:[{id:'121',origin:first.request_id,page:1}]});
    const reopened=fixture.instantiate();
    await reopened.capabilities();await reopened.read(threadId);
    if(scenario==='tamper'){
      assert.deepEqual(order(reopened),[]);assert.equal(storyResumeStore.read(),null);continue;
    }
    assert.deepEqual(order(reopened),order(c));
    const pick=reopened.state().storySelection[0];
    assert.equal((await reopened.previewStoryPick(1,pick)).id,'101');
    assert.equal(calls.at(-1).body.pick_source,first.request_id);
    if(['denied','expired','retry'].includes(scenario)){
      fixture.setPageError({denied:403,expired:409,retry:503}[scenario]);
      await assert.rejects(reopened.prepareStorySelection());
      if(scenario!=='retry'){assert.deepEqual(order(reopened),[]);assert.equal(storyResumeStore.read(),null);continue;}
      assert.deepEqual(order(reopened),order(c));fixture.setPageError(null);
    }
    const before=calls.length;
    assert.deepEqual((await reopened.prepareStorySelection()).map(i=>i.id),order(c));
    assert.equal(calls.length,before+3,'latest read and one read per unique earlier page');
    for(const call of calls.slice(before)){
      assert(call.path.includes(second.request_id));
      if(call.method==='POST')assert.deepEqual(Object.keys(call.body).sort(),['expected_revision','library_id','page','pick_source','version']);
    }
    reopened.close();
  }
  console.log('Private assistant story selection checks: ordered items, eligibility, de-duplication, refinement, fresh latest-request readback, conflict, permission revocation and stale selection passed.');
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
