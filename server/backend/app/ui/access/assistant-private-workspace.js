'use strict';
/* Private assistant conversation client. The Web UI can supply tab-local storage for story selections. */
(function install(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PhotoHousePrivateAssistant = api;
})(typeof globalThis === 'object' ? globalThis : this, function createPrivateAssistantModule() {
  const {freeze,hasOwn}=Object;
  const BASE = '/assistant/workspace/v1';
  const MATCH_HEADER='X-PhotoHouse-Thread-Match',QUESTIONS='questions-v1';
  const RECALL_HEADER='X-PhotoHouse-Thread-Recall',RECALL_PROFILE='agent_thread_recall_v1';
  const hasQuestionSearch=response=>response?.headers?.get?.(MATCH_HEADER)===QUESTIONS;
  const VECTORS_HEADER='X-PhotoHouse-Question-Vectors',VECTORS_PROFILE='local_questions_v1';
  const COMPARE_HEADER='X-PhotoHouse-Thread-Compare',COMPARE_PROFILE='pair-v1';
  const DAY_HEADER='X-PhotoHouse-Thread-Day',DAY_PROFILE='day-v1';
  const hasVectors=response=>response?.headers?.get?.(VECTORS_HEADER)===VECTORS_PROFILE;
  const hasRecall=response=>response?.headers?.get?.(RECALL_HEADER)===RECALL_PROFILE;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CANONICAL_MEMORY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const PREFS = freeze({locale:[null,'zh','en'], reply_length:[null,'brief','standard'], voice_pace:[null,'slow','normal']});
  const CARD_TYPES = new Set(['media','album','story','memoir','timeline','unavailable']);
  const SAFE_CODES = new Set(['unavailable','invalid_response','conflict','request_failed','aborted','scope_changed','closed','invalid_input','search_version_unsupported','scene_query_unsupported','assistant_thread_full']);
  const STORE_ERRORS = new Set(['assistant_unavailable','context_changed','request_cancelled','access_denied','invalid_request','storage_unavailable','turn_interrupted']);
  const MAX_ASSET_ID = 9223372036854775807n;
  const MAX_MEMORY_REVISION = 9223372036854775806n;
  const MAX_MEMORY_CARDS = 12;
  const MAX_MEMORY_RESULTS = 256;
  const MAX_STORY_FRAMES = 24;

  const preferenceClauses = [
	['locale','zh',/^(?:(?:reply|respond|answer) in |use )(?:chinese|mandarin)/u,
	  /^(?:改?用)?(?:中文|普通话|汉语)(?:回答|回复|作答)/u],
	['locale','en',/^(?:(?:reply|respond|answer) in |use )english/u,
	  /^(?:改?用)?(?:英文|英语)(?:回答|回复|作答)/u],
	['locale',null,/^(?:use (?:the )?(?:automatic|auto|default) (?:reply )?language|set (?:the )?(?:reply )?language to (?:automatic|auto|default))/u,
	  /^(?:用(?:自动|默认)语言(?:回答|回复|作答)|(?:回复|回答)?语言(?:设为|设置为|改成)(?:自动|默认)|自动选择(?:回复|回答)?语言)/u],
	['reply_length','brief',/^(?:keep (?:your |the )?(?:search )?(?:replies|answers|responses) (?:short(?:er)?|brief|concise)|(?:reply|respond|answer) (?:briefly|concisely)|give (?:me )?(?:brief|short|concise) (?:search )?(?:replies|answers)|set (?:the )?(?:search )?reply length to (?:brief|short))/u,
	  /^(?:(?:搜索)?(?:回答|回复)?再?(?:简短|简洁|简明)(?:一些|一点)|(?:简短|简洁)地?(?:回答|回复))/u],
	['reply_length','standard',/^(?:keep (?:your |the )?(?:search )?(?:replies|answers|responses) (?:standard|normal)(?: length)?|give (?:me )?(?:standard|normal)(?: length)? (?:search )?(?:replies|answers)|use (?:the )?standard (?:search )?reply length|set (?:the )?(?:search )?reply length to (?:standard|normal))/u,
	  /^(?:(?:搜索)?(?:回答|回复)长度(?:设为|设置为|改成)(?:标准|正常)|用(?:标准|正常)(?:的)?(?:长度|回复长度)(?:回答|回复)?|(?:回复|回答)用(?:标准|正常)长度)/u],
	['reply_length',null,/^(?:use (?:the )?(?:automatic|auto|default) (?:search )?reply length|set (?:the )?(?:search )?reply length to (?:automatic|auto|default))/u,
	  /^(?:(?:搜索)?(?:回答|回复)长度(?:设为|设置为|改成)(?:自动|默认)|用(?:自动|默认)(?:搜索)?回复长度|自动选择(?:搜索)?回复长度)/u],
	['voice_pace','slow',/^(?:(?:speak|talk|read) (?:a little )?(?:more slowly|slower|slowly)|(?:speak|talk|read) at a slower (?:pace|speed)|slow down (?:your )?(?:speech|reading)|set (?:the )?(?:voice|reading) pace to slow)/u,
	  /^(?:语速再?(?:慢一点|慢一些|放慢)|放慢语速|把语速调慢(?:一点|一些)?|(?:说话|朗读)再?慢(?:一点|一些)|(?:说|读)慢(?:一点|一些)|慢(?:一点|一些)(?:说|读))/u],
	['voice_pace','normal',/^(?:(?:speak|talk|read) (?:normally|at (?:(?:your|a) )?(?:normal|regular) (?:pace|speed))|use (?:a )?normal (?:speaking|reading) (?:pace|speed))/u,
	  /^(?:用正常语速(?:说话|朗读|回答)?|(?:说话|朗读)(?:恢复|用)正常语速|语速(?:恢复|设为|设置为|改成)正常)/u],
  ];
  // Only the returned snippet is 64 characters. The submitted topic has a
  // separate byte limit shared by literal and semantic question searches.
  function topicTooLong(text){return text.length>256||byteLength(text)>256;}
  const datedComma=/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?,\s*(?:19|20)\d{2}\b/iu;
  // Remove framing only. Keep the original topic (including script, case,
  // names and dates) for both literal search and review in the input.
  function englishRecallTopic(words){
	const request=words.replace(/^(?:please[, ]+)?(?:(?:can|could|would|will) (?:we|you)|let['’]s|i(?:['’]d| would) like to|i want to)\s+/iu,'')
	  .replace(/^please[, ]+/iu,'').replace(/,?\s+(?:please|thanks|thank you)$/iu,'');
	const action=/^(?:resume|continue|reopen|open|find|show me|look up|pull up|bring (?:up|back)|(?:go|get|take me) back to|return to|pick up|(?:do you )?remember|where(?:['’]s| is))\s+/iu.exec(request);
	if(!action)return null;
	const subject=request.slice(action[0].length);
	const reference=/^(?:(?:our|my|the|that)\s+)?(?:(?:past|last|previous|earlier|old)\s+)?(?:conversation|chat|discussion|thread)\s+/iu.exec(subject)||
	  /^(?:where we left off|what we (?:discussed|talked about)(?: last time)?)\s+/iu.exec(subject);
	if(!reference)return null;
	const rest=subject.slice(reference[0].length)
	  .replace(/^(?:we had(?: earlier| before| last time)?|from (?:last time|before))\s+/iu,'');
	let topic=/^(?:about|on|regarding|where we (?:discussed|talked about|chatted about))\s+(.+)$/iu.exec(rest)?.[1];
	if(!topic)return null;
	if(/^pick up /iu.test(action[0]))topic=topic.replace(/\s+again$/iu,'');
	if(/^(?:find|pull up|look up) /iu.test(action[0]))topic=topic.replace(/\s+for me$/iu,'');
	return topic;
  }
  const pastChat=/^(?:我们)?(?:上次|上回|之前|先前|刚才|以前|过去|那次)(?:那[次段个])?/u;
  // A single initial character is not enough to identify a verb in
  // 提醒 (remind), 谈心 (heart-to-heart) or 聊城 (a city).
  const discussionVerb=/^(?:我们)?(?:(?:聊|讨论|说|谈|提)(?:到|起|过(?!去|山车))的?|(?:聊|讨论|说|谈)的|讨论(?!会|班)|聊(?!天|城|斋|聊))/u;
  function namedConversation(description,repeated=false){
	const label=/^(.*?)(?:的(?:那[次段个])?|那[次段个])((?:对话|聊天|会话|讨论)(?:记录)?|记录)$/u.exec(description);
	if(!label)return null;
	const prefix=label[1].trim(),body=prefix.replace(pastChat,'');
	// A "record" might be a photo or an event. Only look up history
	// for that wording if it specifically describes an earlier discussion.
	if(label[2]==='记录'&&(body===prefix||!discussionVerb.test(body)))return null;
	if(/^(?:我们)?关于/u.test(body))return body.replace(/^(?:我们)?关于/u,'');
	if(body!==prefix&&label[2]!=='记录'){
	  if(/^(?:谈(?!心|判|到|起|过|的)|说(?=["“「『]))/u.test(body))return body.slice(1);
	  // Dictation often drops quotation marks. Require a repeated request
	  // for the named chat before interpreting a bare 说 as a speech verb.
	  if(repeated&&/^说(?!话|唱|明|书|法|教|笑|服|到|起|过|的)/u.test(body))return body.slice(1);
	}
	return body.replace(discussionVerb,'');
  }
  function chineseRecallTopic(words){
	const spoken=words.replace(/^(?:麻烦你?|请你?)?(?:我们能不能|我们能|我们可以|能不能|能否|能|可以|我想|我们想|我们)?(?:帮我|给我)?\s*/u,'')
	  .replace(/(?:可以吗|好吗|吧|吗|呢|[，,]?谢谢)$/u,'');
	const request=spoken.replace(/(聊天|对话|会话|讨论)(?:[，,]\s*(?:请)?(?:帮我|给我)?|\s*(?:请)?(?:帮我|给我))(?:找回来|找出来|调出来)$/u,'$1');
	// Accept a second clause only when it points back to that very chat.
	// Requests to retrieve its photos, share it or change it are different.
	const repeat=/^(?:你)?还记得(.+?)吗[？?，,。]?\s*(?:请)?(?:帮我|给我)?把那[次段个](?:聊天|对话|会话|讨论)(?:调出来|找回来|找出来)$/u.exec(request);
	if(repeat&&pastChat.test(repeat[1])){
	  const clause=repeat[1].replace(pastChat,'');
	  if(discussionVerb.test(clause))return clause.replace(discussionVerb,'');
	}
	// A discussion mentioned inside an ordinary photo request is not a
	// request to switch context. Require a chat noun or explicit continuation.
	const front=/^关于([^，,]+)[，,]\s*(.+?)的(?:对话|聊天|讨论)(?:在哪儿|在哪里|在哪)$/u.exec(request);
	if(front&&front[2].replace(pastChat,'')==='')return front[1];
	const more=/^(?:继续|接着)聊聊?(.+)$/u.exec(request)||
	  /^(?:继续|接着)?(.+?)[，,]?\s*(?:我们)?(?:接着|继续)聊$/u.exec(request);
	if(more&&pastChat.test(more[1])){
	  const clause=more[1].replace(pastChat,'');
	  if(discussionVerb.test(clause))return clause.replace(discussionVerb,'')
		.replace(/(?:(?:继续|接着)聊|[，,]\s*帮我找[到回]那[次段](?:聊天|对话))$/u,'');
	}
	const named=/^(?:(?:继续|接着)[聊看]?|翻[回出]|找回|打开|回到|返回|找一下|找到|找找|找|调出|看看|看)(.+)$/u.exec(request)||
	  /^把(.+)(?:找出来|找回来|打开|调出来)$/u.exec(request)||
	  /^(.+)(?:在哪儿|在哪里|在哪)$/u.exec(request);
	if(named)return namedConversation(named[1].trim(),request!==spoken);
	const remember=/^(?:你)?还记得(?:我们)?(?:上次|之前|先前|上回)?(?:聊过?|讨论过?)的(.+)$/u.exec(request);
	return remember?.[1];
  }
  // Only a named conversation can give “the one” a meaning here. Never
  // infer it from an open picker, a previous answer or a photo selection.
  function englishCorrection(words){
	const reject=/^not (?:the|this|that) (chat|conversation|discussion|thread) about [^,;.!?]{1,96}[,;.!?]\s*(?=i mean(?:t)? )/iu.exec(words)||
	  /^(?:no|((?:not (?:this|that)|that['’]s the wrong|wrong|you found a different) (?:chat|conversation|discussion|thread)|that (?:isn['’]t|is not) the (?:chat|conversation|discussion|thread) i remember))(?:[.,;:!?]\s*|\s+)/iu.exec(words);
	const rest=words.slice(reject?.[0].length||0);
	const mean=/^i (?:mean|meant|was referring to|was looking for)\s+/iu.exec(rest);
	if(!reject&&!mean)return null;
	// A final request may only refer back to this very chat. Leave any
	// other clause intact so it cannot be silently removed as framing.
	let named=rest.slice(mean?.[0].length||0)
	  .replace(/[,.!?]\s*(?:(?:can|could|would) you )?(?:please )?(?:find (?:it|that one)|pull it up|bring it back)$/iu,'')
	  .replace(/,\s*rather than the one you suggested$/iu,'');
	if(/\.\s+/u.test(named.replace(datedComma,'')))return null;
	const other=/^(?:(?:another|a different) (?:chat|conversation|discussion|thread)[, ]+|(?:the )?(?:chat|conversation|discussion|thread) i (?:need|want) is )/iu.exec(named);
	if(other)named=named.slice(other[0].length);
	if(reject?.[1]||other)named=named.replace(/^(?:the|that) one (?=about |on |regarding )/iu,'the chat ');
	if(/^(?:(?:the|that|our|my) )?(?:(?:previous|earlier|old|last) )?(?:chat|conversation|discussion|thread)\s+/iu.test(named))
	  return englishRecallTopic('resume '+named);
	if(!mean&&!other)return englishRecallTopic(named.replace(/^((?:(?:can|could|would) you )?(?:please )?)(?:locate|look for) /iu,'$1find '));
	return null;
  }
  function chineseCorrection(words){
	const reject=/^不是(?:之前|上次)?关于[^,，。！；]{1,96}的(聊天|对话|讨论|会话)[，,。]\s*(?=我(?:是说|指的是|说的是))/u.exec(words)||
	  /^(?:不对|你(?:推荐|找)错了|(?:我要找的)?不是(?:刚才)?[这那][段次个条](对话|聊天|会话|讨论)?(?:记录)?|[这那][段次个](对话|聊天|会话|讨论)找错了)[，,。]?\s*/u.exec(words);
	const rest=words.slice(reject?.[0].length||0);
	const ask=/^(?:我(?:是说|说的是|指的是|的意思是|(?:想|要)找的是)|(?:我)?(?:想|要)(?:翻到|找)|(?:请|麻烦)?(?:帮我)?(?:找一下|找回|找)|是)\s*/u.exec(rest);
	if(!reject&&!/^我(?:是说|说的是|指的是|的意思是|(?:想|要)找的是)/u.test(rest))return null;
	let named=rest.slice(ask?.[0].length||0)
	  .replace(/[，,。]\s*(?:请|麻烦|能)?(?:帮我)?(?:找出来|调出来|找一下|(?:打开|找)那一?段)吗?$/u,'');
	const other=/^(?:我记得)?另一个(?:对话|聊天|会话|讨论)(?:[，,]\s*就是|是说)/u.exec(named);
	if(!ask&&!other)return null;
	if(other){
	  named=named.slice(other[0].length);
	  if(other[0].endsWith('是说')&&named.endsWith('的')&&/找那一?段$/u.test(words))return named.slice(0,-1);
	}
	if(/^(?:请|帮我|麻烦)?(?:删除|清除|分享|转发|发送|导出|播放|打开|重新|不要|别)/u.test(named))return null;
	if((reject?.[1]||reject?.[2]||other)&&/那一?[次段个]$/u.test(named))named=named.replace(/那一(?=[次段个]$)/u,'那')+'对话';
	if(!/(?:对话|聊天|会话|讨论)(?:记录)?$/u.test(named))return null;
	// Only the extra framing around an explicit re-selection permits a
	// bare speech verb. Do not strip a second verb from the topic itself.
	if((reject||other)&&!discussionVerb.test(named))
	  named=named.replace(/^(?:我们)?(?:商量|谈(?!心|判|话)|讲(?!座|台|义|堂|师|解)|说(?!话|唱|明|书|法|教|笑|服))/u,'关于');
	return namedConversation(named);
  }
  function ambiguousCorrection(query){
	// Corrections are a fresh lookup. Decline a conflicting action, a
	// reference inside another medium or an unresolved earlier subject.
	return /\b(?:not|never|don['’]t|do not|wasn['’]t|isn['’]t|instead of|rather than|delete|remove|share|send|export|screenshot)\b/iu.test(query)||
	  /^(?:(?:the|that|this) )?(?:other|another|different)(?: one)?$/iu.test(query)||
	  /(?:不是|而非|不要|别找|删除|清除|分享|转发|发给|发送|导出|截[图屏]|(?:录像|相片|照片|视频|图片|录音)(?:里|中|上))/u.test(query)||
	  /^(?:另外|另一|别的|[这那]一?[个次段条]?)$/u.test(query);
  }
  function ambiguousRecall(query){
	// Reject incomplete references and never drop a second instruction.
	if(!query||/[!?;,，。！？；]/u.test(query.replace(datedComma,'')))return true;
	if(/^(?:it|this|that|(?:this|that|the last) (?:one|topic|chat|conversation))(?:\s+again)?$/iu.test(query)||
	   /^(?:我们|上次|之前|关于|我们上次|上次关于|[这那](?:个|次|件事|件事情|个话题))$/u.test(query))return true;
	return /\b(?:open|delete|share|send|save|play)\s+it\b/iu.test(query)||
	  /(?:\b(?:and|then)|&|\.)\s+(?:please\s+)?(?:open|delete|share|send|save|publish|add|remove|show|play|export|make|create|edit|sort|only|then)\b/iu.test(query)||
	  /然后|并且|[并再](?:分享|打开|发送|发给|删除|保存|转发|播放|导出|添加|新建|排序)/u.test(query);
  }
  // Require a conversation reference. A place or date alone is a photo search.
  function recallIntent(text) {
	if(typeof text!=='string'||text.length>1024||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text))return null;
	const words=text.trim().replace(/[.!?。！？]+$/u,'').trim();
	const direct=englishRecallTopic(words)||chineseRecallTopic(words);
	let query=(direct||englishCorrection(words)||chineseCorrection(words))?.trim();
	// Quotes around the entire topic are framing. Keep quotes within a
	// longer topic and refuse mismatched or multiple quoted alternatives.
	if(query&&/^["“「『]/u.test(query)){
	  const quoted=/^(?:"([^"]+)"|“([^“”]+)”|「([^「」]+)」|『([^『』]+)』)$/u.exec(query);
	  if(!quoted)return null;
	  query=quoted.slice(1).find(Boolean).trim();
	}
	if(ambiguousRecall(query)||(!direct&&ambiguousCorrection(query)))return null;
	// Keep an explicit long request local for correction. Falling through to
	// the ordinary turn handler would save it in the active conversation.
	return freeze({kind:topicTooLong(query)?'edit_recall':'recall',query});
  }
  // “My uploads” refers to the signed-in contributor’s receipt overview.
  // Match the entire request. Never turn someone else's uploads, a dated
  // search, quoted words or a request to send files into a personal read.
  function uploadOverviewIntent(text) {
	if(typeof text!=='string'||text.length>160||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text))return null;
	let q=text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!?。]+$/u,'').trimEnd();
	let match;
	if(/\p{Script=Han}/u.test(q)){
	  q=q.replace(/ /gu,'').replace(/^(?:小贾,?)?(?:请(?:问|你)?,?)?(?:能否|可以|能不能|能|我想)?(?:帮我|给我)?/u,'')
		.replace(/(?:可以吗|好吗|吧|,?谢谢|吗)$/u,'');
	  const subject=q.replace(/^(?:打开|查看|看看|看一下|看|查一下|查查|找一下|显示|带我去看?)/u,'');
	  const item=subject.replace(/(?:在哪里看|在哪[里儿]?|(?:都)?(?:怎么样了|如何了)|(?:都)?(?:传好|收到|成功|上传成功|审核通过|通过审核)了)$/u,'');
	  match=/^我的上传(?:记录|历史|进度|状态|中心|列表|回执|情况)?$/u.test(item)||
		(item!==q&&/^我(?:刚刚?)?上传(?:过)?的(?:内容|文件|东西|照片和视频|相片和视频|视频和照片)(?:列表)?$/u.test(item));
	}else{
	  q=q.replace(/’/gu,"'").replace(/^(?:jude[, ]+)?(?:please[, ]+)?(?:(?:could|would|can) (?:you|i) |where can i |let me )?(?:please[, ]+)?/u,'')
		.replace(/(?:,? please|,? thank you|,? thanks)$/u,'');
	  const subject=q.replace(/^(?:open|show(?: me)?|see|view|check(?: on)?|find|take me to|where (?:are|is)|what is|what's) /u,'');
	  match=/^(?:(?:the )?(?:(?:status|progress|list) of |receipts for ))?my uploads$/u.test(subject)||
		/^my (?:upload (?:status|progress|history|cent(?:er|re)|receipts|list)|uploaded (?:files|items|photos and videos))$/u.test(subject)||
		(subject!==q&&/^(?:the list of )?(?:what|(?:the )?(?:photos and videos|videos and photos|files|things)) i(?:'ve| have)? (?:just )?uploaded$/u.test(subject))||
		/^(?:how are my uploads(?: doing| going)?|did my uploads (?:finish|(?:go|get) through)|are my uploads (?:ready|done|complete|approved)|have my uploads (?:finished|been (?:approved|received)))$/u.test(q);
	}
	return match?freeze({kind:'uploads'}):null;
  }
  const preferenceStatements = [
	['locale','zh',/^(?:chinese|mandarin)(?: replies| responses| answers)?/u,/^(?:中文|汉语)(?:回复|回答)/u],
	['locale','en',/^english(?: replies| responses| answers)?/u,/^英文(?:回复|回答)/u],
	['reply_length','brief',/^(?:short|brief|concise) (?:replies|answers|responses)/u,/^简(?:短|洁)的?(?:回答|回复)/u],
	['voice_pace','slow',/^(?:slower speech|a slower (?:voice|reading) pace)/u,/^慢一(?:点|些)的语速/u]
  ];
  function preferenceIntent(text) {
	if(typeof text!=='string'||text.length>240||/[\p{Cc}\p{Cf}]/u.test(text))return null;
	let words=text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!?。]+$/u,'').trimEnd();
	const chinese=/\p{Script=Han}/u.test(words);
	if(chinese){
	  words=words.replace(/ /gu,'')
		.replace(/^(?:请(?:问|你)?,?|能否|可以|能不能)/u,'')
		.replace(/(?:可以吗|好吗|吧|吗|,?谢谢)$/u,'');
	}else{
	  words=words.replace(/^(?:please[, ]+)?(?:(?:could|would|can) you )?(?:please[, ]+)?/u,'')
		.replace(/(?:,? please|,? thank you|,? thanks)$/u,'');
	}
	if((chinese?/^(?:我的(?:助手)?偏好(?:设置)?是什么|(?:查看|告诉我)我的(?:助手)?偏好(?:设置)?)$/u:
	  /^(?:what are my (?:current )?(?:assistant )?preferences|(?:show (?:me )?|tell me )my (?:assistant )?preferences)$/u).test(words))return freeze({kind:'show'});
	if((chinese?/^(?:重置我的助手偏好(?:设置)?|把我的助手偏好(?:设置)?恢复默认)$/u:
	  /^reset my assistant preferences$/u).test(words))return freeze({kind:'reset'});
	words=words.replace(chinese?/^(?:记住,?)?(?:(?:以后|今后|从现在起),?(?:请你?)?)?/u:
	  /^(?:remember to )?(?:(?:from now on|going forward)[, ]+(?:please[, ]+)?)?/u,'');
	const statement=(chinese?/^我(?:更)?(?:喜欢|偏好)/u:/^(?:remember (?:that )?)?i prefer /u).exec(words);
	if(statement)words=words.slice(statement[0].length);
	// Every clause must be an exact preference; the remainder must be completely consumed.
	const changes={};
	while(words){
	  let match=null;
	  for(const [key,value,en,zh] of statement?preferenceStatements:preferenceClauses){
		const phrase=(chinese?zh:en).exec(words)?.[0];
		if(phrase&&(chinese||/^(?:$|[ ,])/u.test(words.slice(phrase.length)))){
		  if(hasOwn(changes,key))return null;
		  changes[key]=value;
		  match=phrase;
		  break;
		}
	  }
	  if(!match)return null;
	  const rest=words.slice(match.length);
	  words=rest.replace(chinese?/^(?:[,、](?:和|并且?)?|和|并且?)/u:/^ *(?:, *(?:and )?|and )?/u,'');
	  if(rest&&!words)return null;
	}
	return Object.keys(changes).length?freeze({kind:'set',changes:freeze(changes)}):null;
  }

  // A page can rejoin only for a complete question about the current set.
  // The server independently validates the request and the authorized results.
  const RESULT_COUNT_QUESTIONS = new Set([
	'how many', 'how many are there', 'how many did you find', 'how many in total',
	'how many results', 'how many results are there', 'how many matches',
	'how many photos', 'how many videos', 'how many photos are there',
	'how many videos are there', 'how many photos and videos',
	'how many of these are photos', 'how many of these are videos',
	'how many photos did you find', 'how many videos did you find',
	'多少项', '有多少项', '多少张', '有几张', '有多少张', '有多少结果',
	'有多少个结果', '找到了多少项', '一共多少', '一共有多少', '一共多少项',
	'一共有多少项', '一共有几项', '一共几张', '一共有几张', '那一共有几张',
	'一共多少张', '一共有多少张', '有几张照片', '有多少张照片', '一共有几张照片',
	'有几个视频', '有多少个视频', '有几段视频', '有多少段视频', '照片和视频各有多少',
	'其中有多少照片', '其中有多少视频', '有多少照片', '有多少视频', '一共几张照片',
  ]);
  // Keep the complete spoken count forms in step with search_explanation.py.
  const spokenCountEn = /^(?:and )?how many(?: (?:photos|videos|results|matches))?(?: (?:are there|did you find|is that))?(?: in total| altogether)?$/u;
  const spokenCountZh = /^那?(?:一共|总共)?(?:有|找到(?:了)?)?(?:几|多少)(?:张(?:照片)?|(?:个|段)视频|项(?:结果)?|个结果)(?:啊|呢|呀)?$/u;
  const inResultsEn = /^(?:(?:are (?:any|some) of (?:these|those|them)|do (?:these|those)(?: results)? (?:include|contain)(?: any)?) (?:photos|videos)|are there (?:any )?(?:photos|videos) in (?:these|those|the current) results)$/u;
  const inResultsZh = /^那?(?:(?:[这那]些(?:结果)?|刚才的结果)(?:里(?:面)?|中)?|[这那]里面?|其中)(?:有没有|有)(?:照片|视频)(?:吗|呢)?$/u;
  function questionText(text) {
	if (typeof text!=='string'||text.length>1024) return '';
	return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[?!。.,;:、]+$/u,'').trimEnd();
  }
  function itemQuestionText(text) {
	if(typeof text!=='string'||text.length>512||/\p{Cc}/u.test(text)||byteLength(text)>512)return '';
	return questionText(text);
  }
  function isResultCountQuestion(text) {
	const value=questionText(text);
	return RESULT_COUNT_QUESTIONS.has(value)||spokenCountEn.test(value)||spokenCountZh.test(value)||
	  inResultsEn.test(value)||inResultsZh.test(value);
  }
  // Only whole-set questions can leave a later page. An ordinal on that
  // page must never be silently interpreted against the first 20 matches.
  const FILTER_QUESTIONS=new Set([
	'what are we looking for','what are we searching for','what filters are active',
	'describe the current search','explain the current search','当前筛选条件是什么',
	'现在筛选了哪些条件','现在在找什么','解释当前查找条件','当前search条件是什么',
	'what are the 当前筛选条件',
  ]);
  // Dates refer to the actual matches across pages. Never interpret an
  // ordinal or an extra condition here when leaving a later page.
  const RESULT_DATE_QUESTIONS=new Set([
	'what dates do these results cover','what dates do these cover','what dates are recorded for these results',
	'what is the date range of these results','when were these taken','when were they taken','when did we take these',
	'how far back do these go','what are the earliest and latest dates','what are the first and last dates',
	'这些结果是什么时候的','这些是什么时候拍的','这些是哪天拍的','最早和最晚是哪天拍的',
	'最早和最晚是什么时候','这些结果从哪天到哪天','这些结果的拍摄时间范围','这些是从哪天到哪天拍的',
	'when were these photos taken','what date were these photos taken','when were these pictures taken',
	'what dates do these photos cover','when did we take these photos','这些照片是什么时候拍的','这些照片是哪天拍的','这些照片是什么时候的',
	'这些照片最早和最晚是哪天拍的','这些照片从哪天到哪天','这些照片都是哪天拍的',
	'when were these videos taken','what date were these videos taken','when were these videos recorded',
	'what dates do these videos cover','when did we take these videos','这些视频是哪天拍的','这些视频是什么时候拍的',
	'这些视频是什么时候录的','这些视频最早和最晚是哪天拍的','这些视频从哪天到哪天',
  ]);
  const busiestDayEn=/^(?:(?:which|what) (?:day|date) (?:had|has) the most (?:photos|pictures|videos|results|matches)|(?:(?:on )?(?:which|what) day|when) did (?:we|i) (?:(?:take|shoot) the most (?:photos|pictures|videos)|record the most videos)|(?:which|what) (?:is|was) the busiest day)$/u;
  const busiestDayZh=/^(?:(?:这些结果中|这些里面)?哪一?天(?:(?:拍的|拍了)?(?:照片|相片|视频)|录[的了]视频|结果|拍得)?最多|(?:这些)?(?:照片|相片|视频)哪一?天拍得最多|(?:这些)?视频哪一?天录得最多)$/u;
  const calendarEn=/^(?:how (?:many days|far) apart are (?:these (?:photos|pictures|videos|results)|the earliest and latest dates)|(?:on )?how many (?:different |distinct )?days did (?:we|i) (?:take (?:photos|pictures|videos)|record videos)|when was the (?:earliest|oldest|latest|newest|most recent) (?:(?:photo|picture) taken|(?:video|clip) (?:recorded|taken))|what (?:was|is) the (?:earliest|latest|most recent) (?:recorded )?date)$/u;
  const calendarZh=/^(?:(?:这些(?:照片|相片|视频|结果)|最早和最晚)(?:相隔|相差|隔了|差了)(?:几|多少)天|(?:这些(?:照片|相片|视频))?(?:一共|总共)?拍了(?:几|多少)天|这些视频(?:一共)?录了(?:几|多少)天|(?:最早|最晚|最新)的(?:照片|相片|视频)是?(?:哪天|哪一天|什么时候)(?:拍摄?|录制?)的)$/u;
  // Mirror search_explanation.video_time_request. These refer to every
  // matching video, never the current page, a position or the local picks.
  const videoSet='(?:all (?:of )?)?(?:these|those|the|our) (?:videos|clips)';
  const watchTimeEn=new RegExp('^(?:how long(?:(?: would| does| will) it take)?|how much time (?:do i|do we) need) to watch (?:'+videoSet+'|them all|all of them)$','u');
  const watchTimeZh=/^(?:(?:看完(?:这些|那些)(?:视频|短片)|(?:把)?(?:这些|那些)(?:视频|短片)(?:全部?|都)?看完|(?:那|那么)?(?:全部?|都)看完)(?:需要|要|得)(?:多久|多长时间|几分钟|多少分钟)|(?:那|那么)?(?:全部?|都)看完呢)$/u;
  const videoTimeEn=new RegExp('^(?:how long are '+videoSet+'(?: in total| altogether| combined| together)?'+
	"|what(?: is|['’]s) the (?:total|combined) (?:length|duration|running time) of "+videoSet+
	'|how (?:much video|many minutes of video) did (?:we|i) record)$','u');
  const videoTimeZh=/^(?:这些|那些|所有|这些结果里的?|找到的)(?:视频|短片)(?:(?:加起来|合起来)?(?:一共|总共)?有?(?:多长(?:时间)?|多久|(?:几|多少)分钟)|的?总时长(?:是?多少|呢)?)$/u;
  const compareVideoEn=/^(?:(?:which (?:video|clip)|of these (?:videos|clips),? which|which of (?:these|those|the) (?:videos|clips)) is (?:the )?(?:longest|shortest)|(?:which is|what(?: is|['’]s)|how long is|what about|how about) the (?:longest|shortest) (?:video|clip)|(?:(?:what|how) about |and )the (?:longest|shortest)(?: one)?|which(?: one)?(?: is|['’]s| runs) (?:the )?(?:longest|shortest))$/u;
  const compareVideoZh=/^(?:(?:那|这些里面|这里面|这些结果[里中])?,?(?:哪一?[段个条](?:视频|短片)(?:的?时长)?最[长短]|(?:这些|那些)(?:视频|短片)[里中]?,?哪一?[段个条](?:时长)?最[长短]|最[长短]的(?:视频|短片)(?:是哪一?[段个条]|有?多长(?:时间)?|有?多久|呢))|(?:那|那么)?(?:最[长短]的(?:一?[段个条])?呢|哪一?[段条]最[长短]呢?))$/u;
  const RECAP_QUESTIONS=new Set([
	'describe these results','tell me about these results','what did you find','what did you just find',
	'summarize these results','can you summarize the results','give me a quick recap of the results',
	'介绍这些结果','介绍一下这些结果','介绍当前结果','找到了什么','你找到了什么','刚才找到了什么',
	'刚才找到了哪些','总结一下刚才的结果','简单说说搜索结果','介绍这些照片','介绍一下这些照片',
	'介绍这些视频','介绍一下这些视频','讲讲这些结果','说说这些结果',
  ]);
  function videoTopic(en,zh){
	if(videoTimeEn.test(en)||videoTimeZh.test(zh)||watchTimeEn.test(en)||watchTimeZh.test(zh))return 'total';
	if(compareVideoEn.test(en)||compareVideoZh.test(zh))return 'compare';
  }
  function overviewWords(text){
	const normalized=questionText(text);
	const filters=normalized.replace(/^(?:please[ ,]+|请[ ,]*)/u,'').replace(/,? (?:please|请)$/u,'');
	const dates=normalized.startsWith('请问')?filters.replace(/^问[ ,]*/u,''):filters;
	const normalizedDates=dates.replace(/ (?=[\u3400-\u9fff])/gu,'');
	return {filters,dates,normalizedDates};
  }
  function videoQuestion(text){
	const {dates,normalizedDates}=overviewWords(text);
	return videoTopic(dates,normalizedDates);
  }
  function sideQuestion(text){
	const {filters}=overviewWords(text);
	return FILTER_QUESTIONS.has(filters)||isResultCountQuestion(text)&&!/photo|照片|张/u.test(filters);
  }
  function resultSetQuestion(text) {
	if(typeof text!=='string'||text.length>1024)return null;
	if(isResultCountQuestion(text))return 'count';
	const {filters,dates,normalizedDates}=overviewWords(text);
	if(FILTER_QUESTIONS.has(filters))return 'overview';
	if(RESULT_DATE_QUESTIONS.has(normalizedDates)||busiestDayEn.test(dates)||busiestDayZh.test(normalizedDates)||
	   calendarEn.test(dates)||calendarZh.test(normalizedDates)||videoTopic(dates,normalizedDates))return 'overview';
	// Recaps have a narrower punctuation grammar in assistant._describe_results.
	const recap=text.trim().toLowerCase().replace(/\s+/gu,' ').replace(/[。.!！?？]+$/u,'');
	const words=/^[a-z]/u.test(recap)?recap.replace(/^please (?=[a-z])/u,''):recap.replace(/ /gu,'').replace(/^请/u,'');
	return RECAP_QUESTIONS.has(words)?'overview':null;
  }
  // Hints for keeping picks and offering a question, never authorization
  // to open a photo. The server binds the actual question to visible items.
  const englishPositions=('first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth '+
	'thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth').split(' ');
  const chinesePositions='一 二 三 四 五 六 七 八 九 十 十一 十二 十三 十四 十五 十六 十七 十八 十九 二十'.split(' ');
  // These patterns contain only fixed vocabulary. Never interpolate a transcript.
  const visibleNumber='[1-9]|1[0-9]|20';
  const ordinalEn=englishPositions.join('|')+'|1st|2nd|3rd|[4-9]th|1[0-9]th|20th';
  const positionZh=chinesePositions.join('|')+'|'+visibleNumber;
  const whyEn=new RegExp('^why (?:result ('+visibleNumber+')|(?:the )?('+ordinalEn+'|'+visibleNumber+') (?:result|photo|video))$','u');
  const whyZh=new RegExp('^为什么是? *第 *('+positionZh+') *(?:[项个张]?结果|项|个|张(?:照片)?|[个段]视频)$','u');
  function matchQuestion(text,total) {
	const value=itemQuestionText(text).replace(/^(?:please |请问? *)/u,'')
	  .replace(/^why did (.+) match$/u,'why $1').replace(/^([第这那].+?) *为什么匹配$/u,'为什么$1');
	// A private thread can answer a pronoun. Only a singleton lets the
	// browser suggest an actual number without guessing the server's focus.
	if(/^(?:why (?:this|that) (?:one|item|result|photo|video)|为什么是?[这那]一?(?:张(?:照片)?|[个段]视频|个结果|项))$/u.test(value))
	  return {number:total===1?1:null};
	const en=whyEn.exec(value),zh=whyZh.exec(value);
	const token=en?.[1]||en?.[2]||zh?.[1];
	if(!token)return null;
	const positions=en?englishPositions:chinesePositions;
	const n=Number.parseInt(token,10)||positions.indexOf(token)+1;
	return n>=1&&n<=total?{number:n}:null;
  }
  function matchResultNumber(text,total) {return matchQuestion(text,total)?.number??null;}
  // Keep the day as recorded on each card. Parsing the timestamp as an
  // instant could move a late-night photo to another day on a relative's phone.
  const captureDate = /^((?!0000-)\d{4}-\d\d-\d\d)(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,]\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/u;
  function selectionDates(items) {
	if(!Array.isArray(items)||!items.length||items.length>MAX_STORY_FRAMES)return null;
	let first=null,last=null,missing=0;
	for(const item of items){
	  const value=item?.taken_at;
	  const day=typeof value==='string'&&value.length<=64&&captureDate.exec(value)?.[1];
	  if(!day||!validDay(day)){missing++;continue;}
	  if(!first||day<first)first=day;
	  if(!last||day>last)last=day;
	}
	return {first,last,missing};
  }
  // Display only metadata already authorized on this result. Never load a
  // player or the source file to fill in an unknown duration.
  function videoSeconds(item) {
	const value=item?.duration_sec;
	return item?.kind==='video'&&Number.isFinite(value)&&value>0&&value<=1e9?value:0;
  }
  function videoClock(seconds) {
	if(!seconds)return '';
	if(seconds<1)return '<0:01';
	const n=Math.round(seconds),hours=Math.floor(n/3600),minutes=Math.floor(n/60)%60;
	const padded=v=>String(v).padStart(2,'0');
	return (hours?hours+':'+padded(minutes):minutes)+':'+padded(n%60);
  }
  function resultVideoTime(item) {return videoClock(videoSeconds(item));}
  function selectionVideoTime(items,compare=null) {
	if(!Array.isArray(items)||!items.length||items.length>MAX_STORY_FRAMES)return null;
	if(compare!==null&&compare!=='longest'&&compare!=='shortest')return null;
	let videos=0,missing=0,seconds=0,correction=0;
	const positions=[];
	for(let i=0;i<items.length;i++){
	  const item=items[i];
	  if(item?.kind!=='video')continue;
	  videos++;
	  const value=videoSeconds(item);
	  if(!value){missing++;continue;}
	  if(compare){
		// Compare unrounded lengths, retaining ties and the original pick numbers.
		if(!positions.length||(compare==='longest'?value>seconds:value<seconds)){
		  seconds=value;
		  positions.length=0;
		}
		if(seconds===value)positions.push(i+1);
		continue;
	  }
	  // Keep the rounding error so 0.7 + 0.6 + 0.2 still shows 2s
	  // regardless of the order in which the clips were picked.
	  const sum=seconds+value;
	  correction+=seconds>=value?(seconds-sum)+value:(value-sum)+seconds;
	  seconds=sum;
	}
	if(compare)return {videos,missing,time:videoClock(seconds),positions};
	// Add the actual clip lengths before rounding for display.
	return {videos,missing,time:videoClock(seconds+correction)};
  }
  const datedPosition=new RegExp('^(?:(?:the )?(?:'+ordinalEn+')(?: (?:one|item|result|photo|picture|video|clip))?'+
	'|(?:the )?(?:next|previous) (?:one|item|result|photo|picture|video|clip)'+
	'|(?:item|result|photo|picture|video|clip) (?:number |#)?(?:'+visibleNumber+'))$','u');
  const datePronoun=/^(?:it|this|that|the (?:video|clip)|(?:this|that) (?:one|item|result|photo|picture|video|clip))$/u;
  const captureItemZh='^(?:那(?=[第这上下前后]))?(?:[这那]一?|[上下前后] *一 *|第 *(?:'+positionZh+') *)'+
	'(?:张(?:照片|图片|相片)?|段(?:视频)?|个视频|项(?:结果|视频)?|个(?:结果)?|条结果)';
  const captureDateZh=new RegExp(captureItemZh+
	'(?:是?(?:什么时候|哪一?天|几号)拍(?:摄)?的?|是?(?:哪一?天|几号)的|拍摄于(?:哪一?天|几号|什么时候))吗?$','u');
  const captureFollowupZh=new RegExp(captureItemZh+'呢吗?$','u');
  const capturePlaceZh=new RegExp(captureItemZh+'(?:是?在哪(?:里|儿)?拍(?:摄)?的?|拍摄于哪(?:里|儿))吗?$','u');
  const durationZh='(?:(?:是|有)?多(?:长(?:时间)?|久)|的?时长(?:是?多少|呢)|有?几分钟)吗?$';
  const videoLengthZh=new RegExp(captureItemZh+durationZh,'u');
  const currentLengthZh=new RegExp('^(?:它|视频)'+durationZh,'u');
  function captureText(text) {
	return itemQuestionText(text).replace(/^(?:(?:hey )?jude|小贾)[, ]+/u,'')
	  .replace(/^(?:请问|请|麻烦问一下|你知道|please (?:tell me )?|(?:can|could) you (?:please )?tell me |do you know ) */u,'')
	  .replace(/^(when|where|what date|what day) (.+) was (\w+)$/u,'$1 was $2 $3');
  }
  function isResultPlaceQuestion(text) {
	const value=captureText(text);
	const match=/^(?:(?:and|then) )?where was (.+) (?:taken|recorded|shot|filmed|made|captured)$/u.exec(value)
	  ||/^(?:(?:and|then) )?where did (?:i|we|you) take (.+)$/u.exec(value);
	if(match)return datedPosition.test(match[1])||datePronoun.test(match[1]);
	return capturePlaceZh.test(value)||/^那?这是?在哪(?:里|儿)?拍(?:摄)?的$/u.test(value);
  }
  function isVideoLengthQuestion(text) {
	const value=captureText(text).replace(/^how long (.+) is$/u,'how long is $1');
	const match=/^(?:(?:and|then) )?(?:how long is|what(?: is|[’']s) the (?:length|duration) of) (.+)$/u.exec(value)
	  ||/^(?:(?:and|then) )?how long does (.+) last$/u.exec(value);
	if(match)return !/\b(?:photo|picture)\b/u.test(match[1])&&(datedPosition.test(match[1])||datePronoun.test(match[1]));
	return value==='时长呢'||currentLengthZh.test(value)||(!value.includes('张')&&videoLengthZh.test(value));
  }
  function captureFollowup(value) {
	const follow=/^(?:and|what about|how about) (.+)$/u.exec(value);
	return (follow&&datedPosition.test(follow[1]))||captureFollowupZh.test(value);
  }
  function isResultDateQuestion(text) {
	const value=captureText(text);
	if(captureFollowup(value))return true;
	const match=/^(?:(?:and|then) )?(?:when|what (?:date|day)) was (.+) (?:taken|recorded|shot|filmed|made|captured)$/u.exec(value)
	  ||/^(?:(?:and|then) )?(?:when|what (?:date|day)) did (?:i|we|you) take (.+)$/u.exec(value)
	  ||/^(?:(?:and|then) )?what(?: is|[’']s) the (?:capture )?date (?:on|of|for) (.+)$/u.exec(value);
	if(match)return datedPosition.test(match[1])||datePronoun.test(match[1]);
	return captureDateZh.test(value)||/^(?:那?[这它]是?(?:哪一?天|什么时候|几号)(?:拍摄?|录制?)的|拍摄日期呢)$/u.test(value);
  }
  // "Next one?" can mean a place, duration or date. Offer a day shortcut only
  // when this visible thread still contains the question that set the topic.
  function hasDateAnswer(trail) {
	const last=trail.at(-1);
	if(!last?.threadId||!safeInt(last.revision))return false;
	let revision=last.revision;
	for(let i=trail.length-1;i>=Math.max(0,trail.length-20);--i){
	  const item=trail[i];
	  if(item.threadId!==last.threadId||item.revision!==revision--)return false;
	  if(item!==last&&resultSetQuestion(item.question)){
		if(/longest|shortest|最\s*[长短]/iu.test(item.question))return false;
		continue;
	  }
	  if(captureFollowup(captureText(item.question)))continue;
	  return isResultDateQuestion(item.question);
	}
	return false;
  }

  class PrivateAssistantError extends Error {
	constructor(code,status=null) { super(SAFE_CODES.has(code)||STORE_ERRORS.has(code)?code:'request_failed'); this.name='PrivateAssistantError'; this.code=SAFE_CODES.has(code)||STORE_ERRORS.has(code)?code:'request_failed';this.status=status; }
  }
  const fail = code => { throw new PrivateAssistantError(code); };
  const badReply = () => fail('invalid_response');
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const safeInt = v => Number.isSafeInteger(v) && v >= 0;
  const uuid = v => typeof v === 'string' && UUID.test(v);
  const byteLength = value => new TextEncoder().encode(value).length;
  async function validateSpeechBlob(value) {
	const maxBytes=2*1024*1024;
	if(typeof Blob!=='function'||!(value instanceof Blob)||value.size<44||value.size>maxBytes||value.type.split(';')[0].trim().toLowerCase()!=='audio/wav')badReply();
	// The server accepts bounded PCM RIFF/WAVE files rather than one encoder's
	// exact 44-byte header. Parse every chunk against both the RIFF and Blob bounds.
	const bytes=new Uint8Array(await value.arrayBuffer());
	try {
	if(bytes.length!==value.size)badReply();
	const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
	const label=(at,want)=>at>=0&&at+want.length<=bytes.length&&Array.from({length:want.length},(_,i)=>String.fromCharCode(bytes[at+i])).join('')===want;
	if(!label(0,'RIFF')||!label(8,'WAVE'))badReply();
	const end=8+view.getUint32(4,true);if(end!==bytes.length||end<12)badReply();
	let offset=12,format=null,dataBytes=null;
	while(offset<end){
	  if(offset+8>end)badReply();
	  const name=String.fromCharCode(...bytes.subarray(offset,offset+4)),size=view.getUint32(offset+4,true),start=offset+8,chunkEnd=start+size,paddedEnd=chunkEnd+(size&1);
	  if(chunkEnd> end||paddedEnd>end)badReply();
	  if(name==='fmt '){
		if(format||size<16)badReply();
		const code=view.getUint16(start,true),channels=view.getUint16(start+2,true),rate=view.getUint32(start+4,true),byteRate=view.getUint32(start+8,true),align=view.getUint16(start+12,true),bits=view.getUint16(start+14,true);
		const expectedAlign=channels*(bits/8);
		if(code!==1||![1,2].includes(channels)||![8,16,24,32].includes(bits)||bits%8!==0||rate<8000||rate>48000||align!==expectedAlign||byteRate!==rate*align)badReply();
		format={channels,rate,align};
	  }else if(name==='data'){
		if(dataBytes!==null)badReply();dataBytes=size;
	  }
	  offset=paddedEnd;
	}
	if(offset!==end||!format||!dataBytes||dataBytes%format.align!==0||dataBytes/format.align>format.rate*30)badReply();
	return value;
	} finally { bytes.fill(0); }
  }
  function exactKeys(value, required, optional=[]) {
	if (!isObject(value)) return false;
	const allowed = new Set([...required,...optional]);
	return required.every(key=>hasOwn(value,key)) && Object.keys(value).every(key=>allowed.has(key));
  }
  function validUtc(value) {
	if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value)) return false;
	const n=Date.parse(value); return Number.isFinite(n) && new Date(n).toISOString().startsWith(value.slice(0,19));
  }
  function safeJson(raw,maxBytes=262144) {
	if (typeof raw !== 'string') return raw;
	if (!Number.isSafeInteger(maxBytes)||maxBytes<1||byteLength(raw)>maxBytes) badReply();
	// Parse while checking each object's keys; JSON.parse alone silently accepts duplicates.
	let i=0;
	const ws=()=>{while(/[\t\n\r ]/.test(raw[i]||''))i++;};
	const string=()=>{const start=i;if(raw[i++]!=='"')badReply();while(i<raw.length){const c=raw[i++];if(c==='"'){try{return JSON.parse(raw.slice(start,i));}catch(_){badReply();}}if(c==='\\'){i++;}else if(c<' ')badReply();}badReply();};
	const value=()=>{ws();const c=raw[i];if(c==='{'){i++;ws();const keys=new Set();if(raw[i]==='}'){i++;return;}while(true){ws();const key=string();if(keys.has(key))badReply();keys.add(key);ws();if(raw[i++]!==':')badReply();value();ws();if(raw[i]==='}'){i++;return;}if(raw[i++]!==',')badReply();}}
	  if(c==='['){i++;ws();if(raw[i]===']'){i++;return;}while(true){value();ws();if(raw[i]===']'){i++;return;}if(raw[i++]!==',')badReply();}}
	  if(c==='"'){string();return;}const tail=raw.slice(i);const m=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(tail);if(!m)badReply();if(/^-?(?:0|[1-9]\d*)$/.test(m[0])&&!Number.isSafeInteger(Number(m[0])))badReply();i+=m[0].length;};
	value();ws();if(i!==raw.length)badReply();
	try{return JSON.parse(raw);}catch(_){badReply();}
  }
  function validateThread(row, library, includeLabel=false) {
	const required=['thread_id','library_id','created_at','updated_at','expires_at','revision'];
	if(includeLabel)required.push('label');
	if(!exactKeys(row,required,['exchange_count']) ||
	  !uuid(row.thread_id) || row.library_id!==library || !validUtc(row.created_at) || !validUtc(row.updated_at) ||
	  !validUtc(row.expires_at) || !safeInt(row.revision) || (hasOwn(row,'exchange_count')&&!safeInt(row.exchange_count))) badReply();
	if(includeLabel&&row.label!==null&&(typeof row.label!=='string'||!row.label.trim()||[...row.label].length>64||/\p{Cc}/u.test(row.label)))badReply();
	return freeze({...row});
  }
  function validateExchange(row) {
	if(!exactKeys(row,['exchange_id','revision','created_at','expires_at','input_text','reply','cards','receipt_count'],['request_id']) ||
	  !uuid(row.exchange_id) || !safeInt(row.revision) || !validUtc(row.created_at) || !validUtc(row.expires_at) ||
	  typeof row.input_text!=='string'||byteLength(row.input_text)>1024 || typeof row.reply!=='string'||byteLength(row.reply)>262144 ||
	  !Array.isArray(row.cards)||row.cards.length>6||!safeInt(row.receipt_count)||row.receipt_count>20||(hasOwn(row,'request_id')&&!uuid(row.request_id))) badReply();
	const cards=row.cards.map(card=>{if(!exactKeys(card,['type','count','actionable'])||!CARD_TYPES.has(card.type)||!safeInt(card.count)||card.count<1||card.count>40||card.actionable!==false)badReply();return freeze({type:card.type,count:card.count,actionable:false});});
	return freeze({exchange_id:row.exchange_id,revision:row.revision,created_at:row.created_at,expires_at:row.expires_at,input_text:row.input_text,reply:row.reply,cards:freeze(cards),receipt_count:row.receipt_count,...(row.request_id?{request_id:row.request_id}:{})});
  }
  function validateCapabilities(v) {
	if(!exactKeys(v,['version','available','threads','preferences','preferences_applied','server_owned_turns'],['applied_preferences','thread_labels','history_paging','reply_speech','search','discard_pending','thread_search'])||v.version!==1||
	  ['available','threads','preferences','preferences_applied','server_owned_turns'].some(k=>typeof v[k]!=='boolean')||
	  ['thread_labels','history_paging','reply_speech','discard_pending','thread_search'].some(k=>hasOwn(v,k)&&typeof v[k]!=='boolean')||
	  (hasOwn(v,'applied_preferences')&&(!Array.isArray(v.applied_preferences)||v.applied_preferences.some(x=>x!=='locale')||new Set(v.applied_preferences).size!==v.applied_preferences.length)))badReply();
	let search=null;
	if(hasOwn(v,'search')){
	  const raw=v.search;
	  if(!exactKeys(raw,['version','date_basis','perspective'])||![2,3].includes(raw.version)||raw.date_basis!=='capture'||
		!(raw.perspective===null||(isObject(raw.perspective)&&exactKeys(raw.perspective,['label'])&&validInterpretationLabel(raw.perspective.label))))badReply();
	  search=freeze({version:raw.version,date_basis:'capture',perspective:raw.perspective===null?null:freeze({label:raw.perspective.label})});
	}
	return freeze({...v,thread_labels:v.thread_labels===true,history_paging:v.history_paging===true,reply_speech:v.reply_speech===true,search,
	  ...(v.applied_preferences?{applied_preferences:freeze([...v.applied_preferences])}:{})});
  }
  function validateSavedMemoryFollowupCapabilities(v) {
	if(!exactKeys(v,['version','available'])||v.version!==1||typeof v.available!=='boolean')badReply();
	return freeze({version:1,available:v.available});
  }
  function validateSavedMemoryActionCapabilities(v) { return validateSavedMemoryFollowupCapabilities(v); }
  function validatePrefs(v) {
	if(!exactKeys(v,['version','locale','reply_length','voice_pace','revision'])||v.version!==1||!safeInt(v.revision)||
	  Object.keys(PREFS).some(k=>!PREFS[k].includes(v[k])))badReply();
	return freeze({locale:v.locale,reply_length:v.reply_length,voice_pace:v.voice_pace,revision:v.revision});
  }
  function assetId(value) { return typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=MAX_ASSET_ID; }
  function safeDisplayText(value,maxBytes) { return typeof value==='string'&&!!value.trim()&&byteLength(value)<=maxBytes&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value); }
  function validInterpretationLabel(value) { return safeDisplayText(value,512); }
  function descriptiveText(value) { return typeof value==='string'&&!!value.trim()&&value===value.trim()&&byteLength(value)<=128&&!/\p{Cc}/u.test(value); }
  function descriptiveKey(value) { return value.normalize('NFKC').toLowerCase(); }
  function validateDescriptive(value) {
	if(!exactKeys(value,['version','concepts'])||value.version!==1||!Array.isArray(value.concepts)||value.concepts.length<1||value.concepts.length>6)badReply();
	const surfaces=new Set();for(const concept of value.concepts){
	  if(!isObject(concept)||typeof concept.surface!=='string'||!descriptiveText(concept.surface))badReply();
	  const key=descriptiveKey(concept.surface);if(surfaces.has(key))badReply();surfaces.add(key);
	}
	const concepts=value.concepts.map(concept=>{
	  if(!exactKeys(concept,['surface','alternatives'])||!descriptiveText(concept.surface)||!Array.isArray(concept.alternatives)||concept.alternatives.length<1||concept.alternatives.length>4)badReply();
	  const alternatives=new Set();
	  for(const alternative of concept.alternatives){
		if(!descriptiveText(alternative))badReply();
		const key=descriptiveKey(alternative);if(alternatives.has(key))badReply();alternatives.add(key);
	  }
	  return freeze({surface:concept.surface,alternatives:freeze([...concept.alternatives])});
	});
	let bytes;try{bytes=byteLength(JSON.stringify(value));}catch(_){badReply();}
	if(bytes>4096)badReply();
	return freeze({version:1,concepts:freeze(concepts)});
  }
  function validateFilters(value,searchVersion=1) {
	if(!isObject(value)||Object.keys(value).some(k=>!['people','date','caption','tags','locations','media',...(searchVersion>=2?['text']:[]),...(searchVersion===3?['descriptive']:[])].includes(k)))badReply();
	const idsOk=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=20&&new Set(ids).size===ids.length&&ids.every(assetId);
	if(hasOwn(value,'people')||hasOwn(value,'tags'))for(const key of ['people','tags'])if(hasOwn(value,key)){
	  const item=value[key];if(!exactKeys(item,['ids','match'])||!idsOk(item.ids)||!['any','all'].includes(item.match))badReply();
	}
	if(hasOwn(value,'locations')&&(!idsOk(value.locations)))badReply();
	if(hasOwn(value,'media')){const vals=value.media;if(!Array.isArray(vals)||vals.length<1||vals.length>3||new Set(vals).size!==vals.length||vals.some(x=>!['image','video','other'].includes(x)))badReply();}
	if(hasOwn(value,'date')){const d=value.date;if(!exactKeys(d,['from','to'])||!(d.from===null||validDay(d.from))||!(d.to===null||validDay(d.to))||(d.from===null&&d.to===null)||(d.from&&d.to&&d.from>d.to))badReply();}
	if(hasOwn(value,'caption')&&(typeof value.caption!=='string'||!value.caption.trim()||byteLength(value.caption)>512||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value.caption)))badReply();
	if(hasOwn(value,'text')&&!safeDisplayText(value.text,512))badReply();
	return freeze({...value,...(hasOwn(value,'descriptive')?{descriptive:validateDescriptive(value.descriptive)}:{})});
  }
  function validDay(value) { if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(`${value}T00:00:00Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value; }
  function canonical(value) { if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;if(isObject(value))return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;return JSON.stringify(value); }
  function validateContext(value, library, searchVersion=1) {
	if(value===null)return null;
	const version=hasOwn(value,'search_version')?value.search_version:1;
	if(!exactKeys(value,['library_id','binding','fingerprint','filters','visible_ids','total'],['search_version'])||value.library_id!==library||!/^([0-9a-f]{64})$/.test(value.binding)||!/^([0-9a-f]{64})$/.test(value.fingerprint)||!Array.isArray(value.visible_ids)||value.visible_ids.length>20||
	  new Set(value.visible_ids).size!==value.visible_ids.length||!value.visible_ids.every(assetId)||!safeInt(value.total)||value.total>100000||value.visible_ids.length!==Math.min(20,value.total)||!isObject(value.filters))badReply();
	if(hasOwn(value,'search_version')&&![2,3].includes(version))badReply();
	if(hasOwn(value.filters,'text')&&version<2||hasOwn(value.filters,'descriptive')&&version!==3)badReply();
	return freeze({library_id:value.library_id,binding:value.binding,fingerprint:value.fingerprint,filters:validateFilters(value.filters,version),visible_ids:freeze([...value.visible_ids]),total:value.total,...(version>=2?{search_version:version}:{})});
  }
  function validateMatchReason(reason) {
	if(!isObject(reason)||typeof reason.source!=='string')badReply();
	if(reason.source==='photo_memory'){
	  if(!exactKeys(reason,['source','source_id','revision'])||!safeDisplayText(reason.source_id,128)||!Number.isSafeInteger(reason.revision)||reason.revision<1)badReply();
	}else if(reason.source==='edited_caption'||reason.source==='generated_caption'){
	  if(!exactKeys(reason,['source','source_id','revision'])||!assetId(reason.source_id)||!/^([0-9a-f]{64})$/.test(reason.revision))badReply();
	}else if(reason.source==='reviewed_person'){
	  if(!exactKeys(reason,['source','source_id'])||!assetId(reason.source_id))badReply();
	}else if(reason.source==='capture_date'){
	  if(!exactKeys(reason,['source','value'])||!validDay(reason.value))badReply();
	}else badReply();
	return freeze({...reason});
  }
  function validateItem(item, library, searchVersion=1) {
	if(!exactKeys(item,['id','kind','width','height','duration_sec','taken_at','thumbnail_url'],searchVersion>=2?['match_reasons']:[])||!assetId(item.id)||!['image','video','other'].includes(item.kind)||
	  ![item.width,item.height].every(x=>x===null||(Number.isSafeInteger(x)&&x>=1&&x<=1000000))||
	  !(item.duration_sec===null||(typeof item.duration_sec==='number'&&Number.isFinite(item.duration_sec)&&item.duration_sec>=0&&item.duration_sec<=1e9))||
	  !(item.taken_at===null||(typeof item.taken_at==='string'&&byteLength(item.taken_at)<=64&&!/[\u0000-\u001f\u007f]/.test(item.taken_at)))||typeof item.thumbnail_url!=='string')badReply();
	if(!item.thumbnail_url.startsWith('/')||item.thumbnail_url.startsWith('//')||item.thumbnail_url.includes('\\'))badReply();
	let parsed;try{parsed=new URL(item.thumbnail_url,'https://photohouse.invalid/');}catch(_){badReply();}
	if(parsed.origin!=='https://photohouse.invalid'||parsed.pathname!==`/assets/${item.id}/thumbnail`||parsed.hash||parsed.searchParams.getAll('library').length!==1||parsed.searchParams.get('library')!==library||[...parsed.searchParams.keys()].some(k=>k!=='library'))badReply();
	if(hasOwn(item,'match_reasons')&&(!Array.isArray(item.match_reasons)||item.match_reasons.length>64))badReply();
	return freeze({...item,...(hasOwn(item,'match_reasons')?{match_reasons:freeze(item.match_reasons.map(validateMatchReason))}:{})});
  }
  function validMemoryText(value,maxPoints,maxBytes,{allowNewlines=false}={}) {
	if(typeof value!=='string'||!value.trim()||[...value].length>maxPoints||byteLength(value)>maxBytes)return false;
	for(const char of value){
	  const cp=char.codePointAt(0);
	  if(cp>=0xd800&&cp<=0xdfff)return false;
	  if(allowNewlines&&(char==='\n'||char==='\t'))continue;
	  if(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u.test(char)&&char!=='\u200c'&&char!=='\u200d')return false;
	}
	return true;
  }
  function validateMemoryBinding(value) {
	if(!exactKeys(value,['kind','id','revision','source_revision'])||
	  !['story','memoir'].includes(value.kind)||typeof value.id!=='string'||!CANONICAL_MEMORY_UUID.test(value.id)||
	  typeof value.revision!=='string'||!/^[1-9][0-9]{0,18}$/.test(value.revision)||
	  BigInt(value.revision)>MAX_MEMORY_REVISION||typeof value.source_revision!=='string'||
	  !/^[0-9a-f]{64}$/.test(value.source_revision))badReply();
	return freeze({kind:value.kind,id:value.id,revision:value.revision,source_revision:value.source_revision});
  }
  function validateSavedMemoryResult(v,library,allowActions=false) {
	const keys=['version','kind','reply','context','filters','items','total','has_more','effect','memory_cards'];
	if(hasOwn(v,'memory_action'))keys.push('memory_action');
	if(!exactKeys(v,keys)||v.version!==1||typeof v.reply!=='string'||v.reply.length>4000||byteLength(v.reply)>8192||
	  !Array.isArray(v.items)||v.items.length!==0||v.filters!==null||v.effect!==null||
	  !Array.isArray(v.memory_cards)||v.memory_cards.length>MAX_MEMORY_CARDS||!safeInt(v.total)||v.total>MAX_MEMORY_RESULTS||
	  typeof v.has_more!=='boolean')badReply();
	if(v.kind==='clarification'){
	  if(v.context!==null||v.total!==0||v.has_more||v.memory_cards.length!==0||hasOwn(v,'memory_action'))badReply();
	  return freeze({...v,context:null,filters:null,items:freeze([]),effect:null,memory_cards:freeze([])});
	}
	if(v.kind!=='memory_cards'||!isObject(v.context)||
	  !exactKeys(v.context,['kind','library_id','source_revision','references'])||
	  v.context.kind!=='saved_memory'||v.context.library_id!==library||
	  typeof v.context.source_revision!=='string'||!/^[0-9a-f]{64}$/.test(v.context.source_revision)||
	  !Array.isArray(v.context.references)||v.context.references.length!==v.memory_cards.length||
	  v.memory_cards.length!==Math.min(v.total,MAX_MEMORY_CARDS)||v.has_more!==(v.total>v.memory_cards.length))badReply();
	const cards=[],references=[],seen=new Set();
	for(let index=0;index<v.memory_cards.length;index++){
	  const card=v.memory_cards[index];
	  if(!exactKeys(card,['kind','id','revision','source_revision','title','excerpt'])||
		!validMemoryText(card.title,640,640)||!validMemoryText(card.excerpt,240,960,{allowNewlines:true}))badReply();
	  const binding=validateMemoryBinding({kind:card.kind,id:card.id,revision:card.revision,source_revision:card.source_revision});
	  const identity=`${binding.kind}:${binding.id}`;if(seen.has(identity))badReply();seen.add(identity);
	  const contextBinding=validateMemoryBinding(v.context.references[index]);
	  if(canonical(contextBinding)!==canonical(binding))badReply();
	  references.push(contextBinding);
	  cards.push(freeze({...binding,title:card.title,excerpt:card.excerpt}));
	}
	let memoryAction;
	if(hasOwn(v,'memory_action')){
	  const action=v.memory_action;
	  if(!allowActions||!exactKeys(action,['type','ordinal'])||!['open','read_opening'].includes(action.type)||
		!Number.isSafeInteger(action.ordinal)||action.ordinal<0||action.ordinal>=cards.length)badReply();
	  memoryAction=freeze({type:action.type,ordinal:action.ordinal});
	}
	return freeze({...v,context:freeze({kind:'saved_memory',library_id:library,source_revision:v.context.source_revision,references:freeze(references)}),
	  filters:null,items:freeze([]),effect:null,memory_cards:freeze(cards),...(memoryAction?{memory_action:memoryAction}:{})});
  }
  function validateInterpretation(value,filters) {
	if(!exactKeys(value,['date_basis','people','tags','locations','perspective'])||value.date_basis!=='capture'||
	  !Array.isArray(value.people)||!Array.isArray(value.tags)||!Array.isArray(value.locations)||
	  !(value.perspective===null||(isObject(value.perspective)&&exactKeys(value.perspective,['label'])&&validInterpretationLabel(value.perspective.label))))badReply();
	const labels=(rows,key)=>{
	  if(rows.length>20)badReply();
	  return freeze(rows.map(row=>{if(!exactKeys(row,['id','label'])||!assetId(row.id)||!validInterpretationLabel(row.label))badReply();return freeze({id:row.id,label:row.label});}));
	};
	const people=labels(value.people,'people'),tags=labels(value.tags,'tags'),locations=labels(value.locations,'locations');
	const selectedPeople=filters.people?.ids||[],selectedTags=filters.tags?.ids||[],selectedLocations=filters.locations||[];
	const ids=rows=>rows.map(row=>row.id);
	if(canonical(ids(people))!==canonical(selectedPeople)||canonical(ids(tags))!==canonical(selectedTags)||canonical(ids(locations))!==canonical(selectedLocations))badReply();
	return freeze({date_basis:'capture',people,tags,locations,perspective:value.perspective===null?null:freeze({label:value.perspective.label})});
  }
  function validateResult(v, library, recovered=false, allowMemory=false, allowMemoryActions=false, searchVersion=1) {
	if(v?.version===4){if(searchVersion!==4)badReply();return validateSceneResult(v,library);}
	if(searchVersion===4&&!recovered)badReply();
	if(isObject(v)&&(v.kind==='memory_cards'||hasOwn(v,'memory_cards'))){
	  if(!allowMemory||recovered)badReply();
	  return validateSavedMemoryResult(v,library,allowMemoryActions);
	}
	const v2=v?.version===2,v3=v?.version===3,searchV2Plus=v2||v3;
	if(searchVersion===1&&searchV2Plus||searchVersion===2&&v3||searchVersion===3&&!v3&&!recovered)badReply();
	if(searchVersion===2&&!v2&&!recovered)badReply();
	if(!exactKeys(v,['version','kind','reply','context','filters','items','total','has_more','effect'],searchV2Plus?['interpretation']:[])||(!searchV2Plus&&v.version!==1)||!['results','open','clarification','unsupported'].includes(v.kind)||typeof v.reply!=='string'||v.reply.length>4000||byteLength(v.reply)>8192||
	  !Array.isArray(v.items)||v.items.length>20||!safeInt(v.total)||v.total>100000||typeof v.has_more!=='boolean') badReply();
	if(searchV2Plus&&!hasOwn(v,'interpretation'))badReply();
	const resultVersion=searchV2Plus?v.version:1;
	const context=validateContext(v.context,library,resultVersion),filters=v.filters===null?null:validateFilters(v.filters,resultVersion),items=v.items.map(item=>validateItem(item,library,resultVersion));
	if(context===null){if(items.length!==0||v.total!==0||filters!==null||v.has_more||v.effect!==null)badReply();}
	else if(context.library_id!==library||canonical(filters)!==canonical(context.filters)||v.total!==context.total||items.length!==context.visible_ids.length||items.some((item,i)=>item.id!==context.visible_ids[i])||v.has_more!==(context.total>context.visible_ids.length)||searchV2Plus&&context.search_version!==resultVersion||!searchV2Plus&&context.search_version!==undefined)badReply();
	const interpretation=searchV2Plus&&hasOwn(v,'interpretation')?validateInterpretation(v.interpretation,filters||{}):undefined;
	if(v.effect!==null&&(!exactKeys(v.effect,['type','asset_id'])||v.effect.type!=='open_asset'||!assetId(v.effect.asset_id)||!items.some(x=>x.id===v.effect.asset_id)))badReply();
	if((v.kind==='open')!==(v.effect!==null))badReply();
	if(recovered&&(v.kind==='open'||v.effect!==null))badReply();
	return freeze({...v,context,filters,items:freeze(items),...(interpretation?{interpretation}:{}),effect:v.effect===null?null:freeze({...v.effect})});
  }
  function validateSceneCapabilities(v){
	if(!exactKeys(v,['version','available','search_version','media'])||v.version!==1||typeof v.available!=='boolean'||v.search_version!==4||canonical(v.media)!=='["image"]')badReply();
	return freeze({...v,media:freeze(['image'])});
  }
  function validateResultPage(v,library,threadId,requestId,revision,searchVersion,page,origin){
	if(!exactKeys(v,['version','library_id','thread_id','request_id','revision','search_version','binding','fingerprint','page','page_size','total','has_more','items',...(origin?['pick_source']:[])])||
	  v.version!==(origin?2:1)||v.pick_source!==origin||v.library_id!==library||v.thread_id!==threadId||v.request_id!==requestId||v.revision!==revision||v.search_version!==searchVersion||
	  ![1,2,3].includes(v.search_version)||typeof v.binding!=='string'||!/^[0-9a-f]{64}$/.test(v.binding)||typeof v.fingerprint!=='string'||!/^[0-9a-f]{64}$/.test(v.fingerprint)||
	  v.page!==page||v.page_size!==20||!safeInt(v.total)||v.total<=(origin?(page-1)*20:20)||v.total>100000||typeof v.has_more!=='boolean'||!Array.isArray(v.items)||v.items.length>20)badReply();
	const offset=(page-1)*20,expected=Math.min(20,Math.max(0,v.total-offset));
	if(v.items.length!==expected||v.has_more!==(offset+20<v.total))badReply();
	const items=v.items.map(item=>validateItem(item,library,searchVersion));
	if(new Set(items.map(item=>item.id)).size!==items.length)badReply();
	return freeze({...v,items:freeze(items)});
  }
  function validStoryResume(value) {
	return exactKeys(value,['format','account','library','thread_id','request_id','revision',
	  'version','binding','fingerprint','total','picks'],['keep','waiting'])&&value.format===1&&
	  (!hasOwn(value,'keep')||value.keep===true)&&
	  (!hasOwn(value,'waiting')||value.waiting===true&&value.keep===true)&&
	  safeDisplayText(value.account,128)&&safeDisplayText(value.library,128)&&
	  uuid(value.thread_id)&&uuid(value.request_id)&&safeInt(value.revision)&&
	  [1,2,3].includes(value.version)&&typeof value.binding==='string'&&/^[0-9a-f]{64}$/.test(value.binding)&&
	  typeof value.fingerprint==='string'&&/^[0-9a-f]{64}$/.test(value.fingerprint)&&
	  safeInt(value.total)&&value.total<=100000&&
	  Array.isArray(value.picks)&&value.picks.length>0&&value.picks.length<=MAX_STORY_FRAMES&&
	  value.picks.every(pick=>exactKeys(pick,['id','page'],['origin'])&&assetId(pick.id)&&
		safeInt(pick.page)&&pick.page>=1&&(hasOwn(pick,'origin')
		  ?uuid(pick.origin)&&pick.origin!==value.request_id&&pick.page<=5000
		  :!value.waiting&&pick.page<=Math.ceil(value.total/20)))&&
	  new Set(value.picks.map(pick=>pick.id)).size===value.picks.length;
  }
  function sameStoryResult(source, other) {
	return source.thread_id===other.thread_id&&source.request_id===other.request_id&&
	  source.revision===other.revision&&source.version===other.version&&source.binding===other.binding&&
	  source.fingerprint===other.fingerprint&&source.total===other.total;
  }
  function validateAgentCapabilities(v){
	if(!exactKeys(v,['version','available','profile'])||v.version!==1||typeof v.available!=='boolean'||v.profile!=='agent_media_search_v1')badReply();
	return freeze({...v});
  }
  function validateScenePage(v,library,threadId,requestId,revision,page){
	if(!exactKeys(v,['version','thread_id','request_id','revision','page','page_size','total','has_more','binding','fingerprint','ranking_sha256','items','semantic'])||v.version!==1||v.thread_id!==threadId||v.request_id!==requestId||v.revision!==revision||v.page!==page||v.page_size!==20||!safeInt(v.total)||v.total<=20||v.total>100000||typeof v.has_more!=='boolean'||typeof v.binding!=='string'||!/^[0-9a-f]{64}$/.test(v.binding)||typeof v.fingerprint!=='string'||!/^[0-9a-f]{64}$/.test(v.fingerprint)||typeof v.ranking_sha256!=='string'||!/^[0-9a-f]{64}$/.test(v.ranking_sha256)||!Array.isArray(v.items)||v.items.length>20||!exactKeys(v.semantic,['mode','score_kind','candidate_count','coverage','needs_review'],['coverage_details'])||v.semantic.mode!=='text_to_image'||v.semantic.score_kind!=='cosine'||v.semantic.candidate_count!==v.total||!safeInt(v.semantic.candidate_count)||v.semantic.coverage!=='complete_eligible_images'||v.semantic.needs_review!==true)badReply();
	const offset=(page-1)*20,expected=Math.min(20,Math.max(0,v.total-offset));
	if(v.items.length!==expected||v.has_more!==(offset+20<v.total))badReply();
	const items=v.items.map(item=>{if(!isObject(item)||!hasOwn(item,'semantic_score')||typeof item.semantic_score!=='number'||!Number.isFinite(item.semantic_score)||item.semantic_score < -1||item.semantic_score>1)badReply();const {semantic_score,...base}=item;return freeze({...validateItem(base,library,2),semantic_score});});
	if(items.some(item=>item.kind!=='image')||new Set(items.map(item=>item.id)).size!==items.length||items.some((item,i)=>i>0&&item.semantic_score>items[i-1].semantic_score))badReply();
	let coverageDetails;
	if(hasOwn(v.semantic,'coverage_details')){const d=v.semantic.coverage_details;if(!exactKeys(d,['version','policy_sha256','state','catalog_images','searchable_images','omitted_images','matched_omitted_images'])||d.version!==1||typeof d.policy_sha256!=='string'||!/^[0-9a-f]{64}$/.test(d.policy_sha256)||!['complete','partial'].includes(d.state)||!safeInt(d.catalog_images)||!safeInt(d.searchable_images)||!safeInt(d.omitted_images)||!safeInt(d.matched_omitted_images)||d.catalog_images<1||d.catalog_images>100000||d.searchable_images<1||d.searchable_images>d.catalog_images||d.omitted_images>d.catalog_images||d.matched_omitted_images>d.omitted_images||d.searchable_images+d.omitted_images!==d.catalog_images||(d.state==='partial')!==(d.omitted_images>0)||v.total>d.searchable_images||v.total+d.matched_omitted_images>d.catalog_images)badReply();coverageDetails=freeze({...d});}
	const semantic=freeze({...v.semantic,...(coverageDetails?{coverage_details:coverageDetails}:{})});
	return freeze({...v,items:freeze(items),semantic});
  }
  function validSceneQuery(value){return typeof value==='string'&&!!value.trim()&&byteLength(value)<=512&&!/\p{Cc}/u.test(value);}
  function validateSceneResult(v,library){
	if(!exactKeys(v,['version','kind','reply','context','filters','items','total','has_more','effect','interpretation','semantic'])||v.version!==4||v.kind!=='results'||v.effect!==null||!safeDisplayText(v.reply,8192)||v.reply.length>4000||!Array.isArray(v.items)||v.items.length>20||!safeInt(v.total)||v.total>100000||typeof v.has_more!=='boolean')badReply();
	const c=v.context;
	if(!exactKeys(c,['library_id','binding','fingerprint','filters','visible_ids','total','search_version','scene'])||c.search_version!==4||!exactKeys(c.scene,['version','query','scope','scores'])||c.scene.version!==1||!validSceneQuery(c.scene.query)||![2,3].includes(c.scene.scope?.search_version))badReply();
	const scope=validateContext(c.scene.scope,library,c.scene.scope.search_version);
	if(!scope||hasOwn(scope.filters,'descriptive')||scope.filters.media&&canonical(scope.filters.media)!=='["image"]')badReply();
	const {scene,...base}=c, context=validateContext({...base,search_version:2},library,2),filters=validateFilters(v.filters,2);
	if(canonical(filters)!==canonical(context.filters)||canonical(filters)!==canonical({...scope.filters,media:['image']})||v.total!==context.total||v.total>scope.total||!Array.isArray(scene.scores)||scene.scores.length!==context.visible_ids.length||scene.scores.some((score,i)=>typeof score!=='number'||!Number.isFinite(score)||score < -1||score>1||i>0&&score>scene.scores[i-1]))badReply();
	const items=v.items.map((item,i)=>{
	  if(!isObject(item)||!hasOwn(item,'semantic_score')||item.semantic_score!==scene.scores[i])badReply();
	  const {semantic_score,...baseItem}=item,checked=validateItem(baseItem,library,2);
	  if(checked.kind!=='image'||checked.id!==context.visible_ids[i])badReply();
	  return freeze({...checked,semantic_score});
	});
	if(items.length!==context.visible_ids.length||v.has_more!==(v.total>items.length)||!exactKeys(v.semantic,['mode','score_kind','candidate_count','coverage','needs_review'],['coverage_details'])||v.semantic.mode!=='text_to_image'||v.semantic.score_kind!=='cosine'||!safeInt(v.semantic.candidate_count)||v.semantic.candidate_count!==v.total||v.semantic.coverage!=='complete_eligible_images'||v.semantic.needs_review!==true)badReply();
	let coverageDetails;
	if(hasOwn(v.semantic,'coverage_details')){
	  const details=v.semantic.coverage_details;
	  if(!exactKeys(details,['version','policy_sha256','state','catalog_images','searchable_images','omitted_images','matched_omitted_images'])||details.version!==1||typeof details.policy_sha256!=='string'||!/^[0-9a-f]{64}$/.test(details.policy_sha256)||!['complete','partial'].includes(details.state)||!Number.isSafeInteger(details.catalog_images)||details.catalog_images<1||details.catalog_images>100000||!Number.isSafeInteger(details.searchable_images)||details.searchable_images<1||details.searchable_images>details.catalog_images||!Number.isSafeInteger(details.omitted_images)||details.omitted_images<0||details.omitted_images>details.catalog_images||!Number.isSafeInteger(details.matched_omitted_images)||details.matched_omitted_images<0||details.matched_omitted_images>details.omitted_images||details.searchable_images+details.omitted_images!==details.catalog_images||(details.state==='partial')!==(details.omitted_images>0)||v.semantic.candidate_count>details.searchable_images||v.semantic.candidate_count+details.matched_omitted_images>details.catalog_images)badReply();
	  coverageDetails=freeze({version:1,policy_sha256:details.policy_sha256,state:details.state,catalog_images:details.catalog_images,searchable_images:details.searchable_images,omitted_images:details.omitted_images,matched_omitted_images:details.matched_omitted_images});
	}
	const semantic=freeze({mode:v.semantic.mode,score_kind:v.semantic.score_kind,candidate_count:v.semantic.candidate_count,coverage:v.semantic.coverage,needs_review:true,...(coverageDetails?{coverage_details:coverageDetails}:{})});
	return freeze({...v,context:freeze({...context,search_version:4,scene:freeze({version:1,query:scene.query,scope,scores:freeze([...scene.scores])})}),filters,items:freeze(items),interpretation:validateInterpretation(v.interpretation,filters),semantic});
  }
  function validateEnvelope(v, threadId, requestId, library, mode, allowMemory=false, allowMemoryActions=false, searchVersion=1) {
	if(!exactKeys(v,['version','thread_id','request_id','status','revision','recovered','error','result'])||v.version!==1||v.thread_id!==threadId||v.request_id!==requestId||
	  !['pending','completed','failed','interrupted'].includes(v.status)||!safeInt(v.revision)||typeof v.recovered!=='boolean'||(mode==='GET'&&!v.recovered)||
	  !(v.error===null||(typeof v.error==='string'&&(STORE_ERRORS.has(v.error)||searchVersion===4&&v.status==='failed'&&v.error==='scene_query_unsupported')))||
	  !(v.result===null||(v.status==='completed'&&validateResult(v.result,library,v.recovered,allowMemory&&mode==='POST'&&!v.recovered,allowMemoryActions&&mode==='POST'&&!v.recovered,searchVersion)))) badReply();
	if((v.status==='completed')!==!!v.result || (v.status==='failed'||v.status==='interrupted')!==(v.error!==null))badReply();
	if((v.status==='pending'||v.status==='completed')&&v.error!==null)badReply();
	return freeze({...v,result:v.result?validateResult(v.result,library,v.recovered,allowMemory&&mode==='POST'&&!v.recovered,allowMemoryActions&&mode==='POST'&&!v.recovered,searchVersion):null});
  }
  function validateThreadDetail(v, library, expectedId, sceneRewordOptIn=false, pendingTurnOptIn=false) {
	const optional=['latest_request_id','has_older_exchanges'];
	if(sceneRewordOptIn)optional.push('scene_reword');
	if(pendingTurnOptIn)optional.push('pending_turn');
	if(!exactKeys(v,['version','thread','exchanges'],optional)||v.version!==1||!Array.isArray(v.exchanges)||
	  v.exchanges.length>20||
	  (hasOwn(v,'latest_request_id')&&v.latest_request_id!==null&&!uuid(v.latest_request_id))||
	  (hasOwn(v,'has_older_exchanges')&&typeof v.has_older_exchanges!=='boolean'))badReply();
	const thread=validateThread(v.thread,library);if(thread.thread_id!==expectedId)badReply();
	let sceneReword;
	if(hasOwn(v,'scene_reword')){
	  const cue=v.scene_reword;
	  if(cue!==null&&(!exactKeys(cue,['version','request_id','revision','query'])||cue.version!==1||!uuid(cue.request_id)||!safeInt(cue.revision)||cue.revision!==thread.revision||!validSceneQuery(cue.query)))badReply();
	  sceneReword=cue===null?null:freeze({...cue});
	}
	let pendingTurn;
	if(hasOwn(v,'pending_turn')){
	  const turn=v.pending_turn;
	  if(turn!==null&&(!exactKeys(turn,['version','request_id','revision','text'])||turn.version!==1||
		!uuid(turn.request_id)||turn.request_id===v.latest_request_id||turn.revision!==thread.revision||
		typeof turn.text!=='string'||!turn.text||byteLength(turn.text)>1024||sceneReword))badReply();
	  pendingTurn=turn===null?null:freeze({...turn});
	}
	const exchanges=v.exchanges.map(validateExchange);let previous=0;const ids=new Set();for(const e of exchanges){if(e.revision<=previous||ids.has(e.exchange_id))badReply();previous=e.revision;ids.add(e.exchange_id);}
	if(v.has_older_exchanges===true&&exchanges.length===0)badReply();
	return freeze({version:1,thread,exchanges:freeze(exchanges),...(hasOwn(v,'latest_request_id')?{latest_request_id:v.latest_request_id}:{}),...(hasOwn(v,'has_older_exchanges')?{has_older_exchanges:v.has_older_exchanges}:{}),...(hasOwn(v,'scene_reword')?{scene_reword:sceneReword}:{}),...(hasOwn(v,'pending_turn')?{pending_turn:pendingTurn}:{})});
  }
  function validateHistoryPage(v, threadId, library, snapshotRevision, beforeRevision) {
	if(!exactKeys(v,['version','thread_id','snapshot_revision','before_revision','exchanges','has_older_exchanges','next_before_revision'])||
	  v.version!==1||v.thread_id!==threadId||!safeInt(v.snapshot_revision)||v.snapshot_revision!==snapshotRevision||
	  !safeInt(v.before_revision)||v.before_revision<1||v.before_revision!==beforeRevision||snapshotRevision<beforeRevision||
	  !Array.isArray(v.exchanges)||v.exchanges.length>20||typeof v.has_older_exchanges!=='boolean'||
	  !(v.next_before_revision===null||(safeInt(v.next_before_revision)&&v.next_before_revision>0)))badReply();
	const exchanges=v.exchanges.map(validateExchange);let previous=0;const ids=new Set();
	for(const exchange of exchanges){
	  if(exchange.revision<=previous||exchange.revision>=beforeRevision||exchange.revision>snapshotRevision||ids.has(exchange.exchange_id))badReply();
	  previous=exchange.revision;ids.add(exchange.exchange_id);
	}
	if(v.has_older_exchanges){
	  if(exchanges.length===0||v.next_before_revision!==exchanges[0].revision||v.next_before_revision>=beforeRevision)badReply();
	}else if(v.next_before_revision!==null)badReply();
	return freeze({...v,exchanges:freeze(exchanges)});
  }
  function validateCreation(v, library, id) {
	if(!exactKeys(v,['version','thread'])||v.version!==1)badReply();const thread=validateThread(v.thread,library);if(thread.thread_id!==id)badReply();return freeze({version:1,thread});
  }
  function safeFailure(error) {
	if(error instanceof PrivateAssistantError)return error;
	if(error?.name==='AbortError')return new PrivateAssistantError('aborted');
	const status=Number(error?.status);
	if(error?.code==='search_version_unsupported'&&status===400)return new PrivateAssistantError('search_version_unsupported',400);
	if(status===429&&error?.code==='assistant_thread_full')return new PrivateAssistantError('assistant_thread_full',429);
	if(status===401||status===403)return new PrivateAssistantError('access_denied',status);
	if(status===404)return new PrivateAssistantError('unavailable',404);
	if(status===409)return new PrivateAssistantError('context_changed',409);
	return new PrivateAssistantError('request_failed',Number.isInteger(status)&&status>=400?status:null);
  }

  function createController({scope,request,newUUID,onChange=()=>{},hydrateResults=async result=>result,storyResumeStore=null}={}) {
	if(typeof scope!=='function'||typeof request!=='function')throw new TypeError('scope and request are required');
	let closed=false,instance=1,scopeStamp='',revokedStamp=null,revision=0,activeThread=null,draft='',sceneDraft='',sceneRewordRequired=false,sceneAvailable=false,sceneProbeNonce=0,scenePageProbeNonce=0,scenePageAvailable=false,scenePageActive=false,scenePageResult=null,scenePageLoading=false,resultPageProbeNonce=0,resultPageAvailable=false,resultPageActive=false,resultPageResult=null,resultPageLoading=false,sceneRequestId=null,storyResultSource=null,storySelection=[],storySelectionNonce=0,storySelectionBusy=false,storySelectionBusyToken=0,storyPrepareNonce=0,storyDirectionInput=null,pendingTurn=null,pendingCreation=null,capabilities=null,questionSearch=false,capabilitiesProbeNonce=0,agentAvailable=false,agentProbeNonce=0,savedMemoryAvailable=false,savedMemorySpeechAvailable=false,savedMemoryReaderAvailable=false,savedMemoryFollowupAvailable=false,savedMemoryReadingAvailable=false,savedMemorySegmentReadingAvailable=false,savedMemoryActionsAvailable=false,savedMemoryProbeNonce=0,savedMemorySpeechProbeNonce=0,savedMemoryReaderProbeNonce=0,savedMemoryFollowupProbeNonce=0,savedMemoryReadingProbeNonce=0,savedMemorySegmentReadingProbeNonce=0,savedMemoryActionsProbeNonce=0,threads=[],preferences=null,currentResult=null,contextState='unavailable',historyDetail=null,historyLoading=false,historyRefreshRequired=false,historyNonce=0,controllers=new Set(),hydrationControllers=new Set(),speechControllers=new Set(),readGeneration=0,speechSource=null,savedMemoryReaderSource=null,openingMemoryCard=false,openingMemorySpeechOrdinal=null,openingMemorySpeechEntry=null,segmentMemorySpeechOrdinal=null,segmentMemorySpeechIndex=null,segmentMemorySpeechEntry=null;
	const snapshot=()=>{const s=scope()||{};return {account:s.account??null,library:s.library==null?null:String(s.library),generation:s.generation??s.membershipGeneration??s.epoch??null,locked:!!s.locked};};
	// Bound to this view, so reopening a thread after retention pruning
	// permits another attempt without persisting identifiers across scopes.
	const fullThreads=new WeakSet();
	// Bound to the opened thread instance. Reopening will check it afresh.
	const failedResultReturns=new WeakSet();
	let threadListNonce=0, threadPageStarts=[null], hasOlderThreads=false, threadQuery=null;
	let recallAvailable=false,vectorRecall=false,recallOutcome=null,dayAvailable=false;
	function resetThreadPages(){threadListNonce++;threadPageStarts=[null];hasOlderThreads=false;threadQuery=null;recallOutcome=null;dayAvailable=false;}
	const stamp=s=>JSON.stringify([s.account,s.library,s.generation,s.locked]);
	const canUseTurns=()=>capabilities?.available===true&&capabilities?.server_owned_turns===true;
	const lostScope=safe=>safe.code==='scope_changed'||safe.code==='closed';
	function resetReader(){
	  clearSpeechSource();savedMemoryReaderSource=null;openingMemoryCard=false;
	}
	function assertRead(t,ticket){
	  assertScope(t);if(ticket!==readGeneration)fail('scope_changed');
	}
	function cancelMemoryProbes(){
	  savedMemoryProbeNonce++;savedMemorySpeechProbeNonce++;savedMemoryReaderProbeNonce++;
	  savedMemoryFollowupProbeNonce++;savedMemoryReadingProbeNonce++;
	}
	function disableSegmentReading(){
	  savedMemorySegmentReadingProbeNonce++;savedMemorySegmentReadingAvailable=false;resetMemorySegmentSpeech();
	}
	const stateValue=()=>{const s=snapshot(),memorySpeechReady=!speechSource?.savedMemory||(savedMemoryAvailable&&savedMemorySpeechAvailable),readerReady=!!savedMemoryReaderSource&&savedMemoryReaderAvailable&&savedMemoryAvailable&&savedMemoryReaderSource.thread_id===activeThread?.thread_id&&savedMemoryReaderSource.revision===revision&&savedMemoryReaderSource.result===currentResult&&savedMemoryReaderSource.account===s.account&&savedMemoryReaderSource.library===s.library&&savedMemoryReaderSource.generation===s.generation&&!pendingTurn&&!pendingCreation&&!s.locked&&revokedStamp!==stamp(s),freshMemorySource=!!savedMemoryReaderSource&&savedMemoryReaderSource.result===currentResult&&savedMemoryReaderSource.thread_id===activeThread?.thread_id&&savedMemoryReaderSource.revision===revision&&activeThread?.revision===revision&&savedMemoryReaderSource.account===s.account&&savedMemoryReaderSource.library===s.library&&savedMemoryReaderSource.generation===s.generation&&currentResult?.kind==='memory_cards'&&currentResult.memory_cards.length>0&&!pendingTurn&&!pendingCreation&&!s.locked&&revokedStamp!==stamp(s),followupReady=freshMemorySource&&savedMemoryFollowupAvailable&&savedMemoryAvailable,savedMemoryReadingReady=freshMemorySource&&savedMemoryReadingAvailable&&savedMemoryAvailable,savedMemorySegmentReadingReady=freshMemorySource&&savedMemorySegmentReadingAvailable&&savedMemoryAvailable&&savedMemorySpeechAvailable&&canUseTurns()&&capabilities?.reply_speech===true,savedMemoryActionReady=freshMemorySource&&savedMemoryActionsAvailable&&savedMemoryAvailable,speechReady=!!speechSource&&speechSource.kind!=='open'&&capabilities?.reply_speech===true&&memorySpeechReady&&speechSource.thread_id===activeThread?.thread_id&&speechSource.revision===revision&&speechSource.account===s.account&&speechSource.library===s.library&&speechSource.generation===s.generation&&!pendingTurn&&!pendingCreation&&!scenePageActive&&!scenePageLoading&&!resultPageActive&&!resultPageLoading&&!s.locked&&revokedStamp!==stamp(s),storySelectionReady=storySelectionEligible(s);return freeze({closed,locked:s.locked||revokedStamp===stamp(s),account:s.account,library:s.library,capabilities,questionSearch,recallAvailable,recallOutcome,dayAvailable,agentAvailable,savedMemoryAvailable,savedMemorySpeechAvailable,savedMemoryReaderAvailable,savedMemoryFollowupAvailable,savedMemoryReadingAvailable,savedMemorySegmentReadingAvailable,savedMemorySegmentReadingReady,savedMemoryActionsAvailable,savedMemoryActionReady,savedMemoryFollowupReady:followupReady,savedMemoryReaderReady:readerReady,savedMemoryReadingReady,openingMemoryCard,openingMemorySpeechOrdinal,segmentMemorySpeechOrdinal,segmentMemorySpeechIndex,threads:freeze(threads.slice()),threadPage:threadPageStarts.length,hasOlderThreads,filteringThreads:threadQuery!==null,activeThread,threadFull:fullThreads.has(activeThread),resultReturnFailed:failedResultReturns.has(activeThread),draft,sceneDraft,sceneRewordRequired,sceneAvailable,sceneReady:sceneReady(),scenePageAvailable,scenePageActive,scenePageResult,scenePageLoading,resultPageAvailable,resultPageActive,resultPageResult,resultPageLoading,sceneRequestId,storySelection:freeze(storySelection.map(entry=>entry.item)),storySelectionReady,storySelectionBusy,canKeepPicks:canKeepPicks(),keepPicks,retryPicks:!!waitingPicks&&!waitingPicks.record.waiting,heldPicks:waitingPicks?.record.picks.length||0,pendingTurn:pendingTurn&&freeze({...pendingTurn}),pendingCreation:pendingCreation&&freeze({...pendingCreation}),preferences,revision,currentResult,contextState,historyDetail,historyLoading,historyRefreshRequired,speechReady,speechReplyBytes:speechReady?speechSource.replyBytes:null,speechKind:speechReady?speechSource.kind:null});};
	const sceneReady=()=>sceneAvailable&&!scenePageActive&&!scenePageLoading&&!resultPageActive&&!resultPageLoading&&!sceneRewordRequired&&canUseTurns()&&activeThread?.revision===revision&&contextState==='ready'&&currentResult?.kind==='results'&&[2,3,4].includes(currentResult.version)&&!!currentResult.context&&!hasOwn(currentResult.filters,'descriptive')&&(!currentResult.filters.media||canonical(currentResult.filters.media)==='["image"]')&&!pendingTurn&&!pendingCreation&&!snapshot().locked&&!closed;
	const resultContextState=value=>value?.context?'ready':'requires_search';
	const negotiatedSearchVersion=()=>capabilities?.search?.version===3?3:capabilities?.search?.version===2?2:1;
	const ownHistory=detail=>freeze({...detail,snapshot_revision:detail.thread.revision,
	  before_revision:detail.exchanges[0]?.revision??null,history_stale:false,history_limit_reached:false});
	const staleHistory=detail=>freeze({...detail,before_revision:null,has_older_exchanges:false,history_stale:true,history_limit_reached:false});
	function clearHistory(){historyNonce++;historyLoading=false;historyDetail=null;historyRefreshRequired=false;}
	function abortSpeechCalls(predicate=()=>true){for(const entry of speechControllers)if(predicate(entry.source))entry.controller.abort();}
	function clearSpeechSource(){speechSource=null;abortSpeechCalls();}
	function clearMemorySpeechSource(){if(speechSource?.savedMemory)speechSource=null;abortSpeechCalls(source=>source?.savedMemory===true);}
	function resetMemorySegmentSpeech(){segmentMemorySpeechOrdinal=null;segmentMemorySpeechIndex=null;segmentMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemorySegment===true);}
	function invalidateHistory(){historyNonce++;historyLoading=false;historyRefreshRequired=true;if(historyDetail)historyDetail=staleHistory(historyDetail);}
	const publish=()=>{try{onChange(stateValue());}catch(_){}};
	const state=()=>{sync();return stateValue();};
	const abortHydrations=()=>{for(const c of hydrationControllers)c.abort();hydrationControllers.clear();};
	let sceneRankingDigest=null,earlierPicks=false,keepPicks=false,waitingPicks=null;
	function clearScenePage(){scenePageActive=false;scenePageResult=null;scenePageLoading=false;}
	function clearResultPage(){resultPageActive=false;resultPageResult=null;resultPageLoading=false;}
	function writeStoryResume(value){try{storyResumeStore?.write(value);}catch{}}
	function pickRecord(source,picks,options){
	  const {account,library,thread_id,request_id,revision,version,binding,fingerprint,total}=source;
	  const record={format:1,account,library,thread_id,request_id,revision,version,binding,fingerprint,total,picks,...options};
	  return validStoryResume(record)?record:null;
	}
	function rememberStorySelection(){
	  if(!storySelection.length)keepPicks=false;
	  writeStoryResume(storyResultSource&&storySelection.length?pickRecord(storyResultSource,
		storySelection.map(({item,page,origin})=>({id:item.id,page,...(origin?{origin}:{})})),
		keepPicks?{keep:true}:{}):null);
	}
	function readStoryResume(base,threadId,keepCurrent=false){
	  let record;
	  try{record=storyResumeStore?.read();}catch{return null;}
	  if(record==null)return null;
	  if(validStoryResume(record)&&record.account===base.account&&record.library===base.library){
		if(record.thread_id===threadId)return record;
		if(keepCurrent&&record.thread_id===activeThread?.thread_id)return null;
	  }
	  writeStoryResume(null);
	  return null;
	}
	function invalidateStorySelection({source=true}={}){
	  if(storySelection.length||waitingPicks)writeStoryResume(null);
	  keepPicks=false;waitingPicks=null;
	  if(storyDirectionInput?.review)storyDirectionInput=null;
	  storySelectionNonce++;storyPrepareNonce++;storySelectionBusyToken=storyPrepareNonce;
	  storySelection=[];storySelectionBusy=false;if(source)storyResultSource=null;
	}
	function invalidateSceneStorySelection(){if(storyResultSource?.version===4)invalidateStorySelection();}
	function storySelectionSourceCurrent(s=snapshot()){
	  const source=storyResultSource;
	  return !!source&&!closed&&!s.locked&&revokedStamp!==stamp(s)&&!!s.account&&!!s.library&&
		source.account===s.account&&source.library===s.library&&source.generation===s.generation&&
		source.thread_id===activeThread?.thread_id&&source.revision===revision&&activeThread?.revision===revision&&
		source.result===currentResult&&source.result?.kind==='results'&&
		contextState==='ready'&&
		canUseTurns()&&!pendingTurn&&!pendingCreation&&
		(!scenePageActive||!!scenePageResult&&!scenePageLoading)&&(!resultPageActive||!!resultPageResult&&!resultPageLoading)&&
		(source.version!==4||sceneAvailable&&(!storySelection.some(entry=>entry.page>1)||scenePageAvailable))&&
		(source.version===4||!storySelection.some(entry=>entry.page>1)||resultPageAvailable)&&
		(!storySelection.some(entry=>entry.origin)||earlierPicks&&resultPageAvailable);
	}
	function storySelectionEligible(s=snapshot()){return storySelectionSourceCurrent(s)&&!storySelectionBusy&&!waitingPicks;}
	function canKeepPicks(){
	  return earlierPicks&&resultPageAvailable&&[1,2,3].includes(storyResultSource?.version)&&storySelection.length>0;
	}
	function setKeepPicks(value){
	  if(typeof value!=='boolean'||!storySelectionEligible(begin().base)||!canKeepPicks())fail('conflict');
	  keepPicks=value;storySelectionNonce++;rememberStorySelection();publish();
	}
	function pickSource(t,threadId,requestId,resultRevision,result){
	  return {account:t.base.account,library:t.base.library,generation:t.base.generation,
		thread_id:threadId,request_id:requestId,revision:resultRevision,version:result.version,
		binding:result.context.binding,fingerprint:result.context.fingerprint,total:result.total,result,
		sceneQuery:result.version===4?result.context.scene.query:null,
		sceneScope:result.version===4?canonical(result.context.scene.scope):null,ranking_sha256:null};
	}
	function bindStoryResult(t,threadId,requestId,resultRevision,result){
	  invalidateStorySelection();
	  if(!result||result.kind!=='results'||!result.context||!Array.isArray(result.items))return null;
	  storyResultSource=pickSource(t,threadId,requestId,resultRevision,result);
	  return storyResultSource;
	}
	// A clarification may retain context, but cannot authorize a preview.
	// Keep only the earlier page references until an answer supplies a new search.
	function holdPicks(record){
	  waitingPicks=record&&{thread:activeThread,record};
	  writeStoryResume(record);
	}
	function temporary(error){
	  return error?.code==='request_failed'&&[null,429,500,502,503,504].includes(error.status);
	}
	async function retryPicks(){
	  const t=begin(),source=storyResultSource,record=waitingPicks?.record;
	  if(!record||record.waiting||storySelectionBusy||waitingPicks.thread!==activeThread||
		 !storySelectionSourceCurrent(t.base)||!sameStoryResult(record,source))fail('conflict');
	  const token=++storyPrepareNonce;
	  storySelectionBusyToken=token;storySelectionBusy=true;publish();
	  try{
		await restoreStoryPicks(record,source,t,readGeneration,true);
	  }catch(error){
		if(temporary(error)&&storySelectionBusyToken===token)return;
		if(storySelectionBusyToken===token)invalidateStorySelection({source:false});
		throw error;
	  }finally{
		if(storySelectionBusyToken===token){storySelectionBusy=false;publish();}
	  }
	}
	function rebindStoryPicks(picks,source,keep=false){
	  const firstPage=new Map(source.result.items.map(item=>[item.id,item]));
	  if(picks.some(entry=>!entry.origin&&entry.page===1&&firstPage.get(entry.item.id)?.kind!==entry.item.kind))return;
	  storySelection=picks.map(entry=>({...entry,source,item:!entry.origin&&entry.page===1?firstPage.get(entry.item.id):entry.item}));
	  keepPicks=keep;
	  storySelectionNonce++;
	  rememberStorySelection();
	}
	function storySelectionPage(){
	  if(scenePageActive){
		const page=scenePageResult;
		return page?{items:page.items,page:page.page,ranking_sha256:page.ranking_sha256}:null;
	  }
	  if(resultPageActive){const page=resultPageResult;return page?{items:page.items,page:page.page,ranking_sha256:null}:null;}
	  if(!currentResult||!Array.isArray(currentResult.items))return null;
	  return {items:currentResult.items,page:1,ranking_sha256:null};
	}
	function toggleStoryItem(id){
	  const t=begin();if(typeof id!=='string'||!assetId(id))fail('invalid_input');
	  const selectedIndex=storySelection.findIndex(entry=>entry.item.id===id);
	  if(selectedIndex>=0){storySelection.splice(selectedIndex,1);storySelectionNonce++;rememberStorySelection();publish();return freeze(storySelection.map(entry=>entry.item));}
	  if(!storySelectionEligible(t.base))fail('conflict');
	  const page=storySelectionPage(),item=page?.items.find(value=>value.id===id);
	  if(!item||!['image','video'].includes(item.kind))fail('invalid_input');
	  if(storySelection.some(entry=>entry.item.id===id))fail('conflict');
	  if(storySelection.length>=MAX_STORY_FRAMES)fail('invalid_input');
	  const source=storyResultSource;
	  if(page.ranking_sha256&&source.ranking_sha256&&page.ranking_sha256!==source.ranking_sha256)fail('conflict');
	  if(page.ranking_sha256)source.ranking_sha256=page.ranking_sha256;
	  storySelection.push({item,page:page.page,ranking_sha256:page.ranking_sha256,source});
	  storySelectionNonce++;rememberStorySelection();publish();return freeze(storySelection.map(entry=>entry.item));
	}
	function clearStorySelection({keepResumeIfEmpty=false}={}){
	  if(!keepResumeIfEmpty&&!storySelection.length)writeStoryResume(null);
	  invalidateStorySelection({source:false});publish();return freeze([]);
	}
	function moveStoryItem(id,direction){
	  const t=begin();
	  if(typeof id!=='string'||!assetId(id)||![-1,1].includes(direction))fail('invalid_input');
	  if(!storySelectionEligible(t.base))fail('conflict');
	  const index=storySelection.findIndex(entry=>entry.item.id===id);
	  if(index<0)fail('invalid_input');
	  const next=index+direction;
	  if(next>=0&&next<storySelection.length){
		const [entry]=storySelection.splice(index,1);storySelection.splice(next,0,entry);
		storySelectionNonce++;rememberStorySelection();publish();
	  }
	  return freeze(storySelection.map(entry=>entry.item));
	}
	// A plan lives only as long as these picks and the search that authorized
	// them. Keep whole entries so each earlier page is rechecked at handoff.
	let orderProbe=-1;
	function reviewOrder(){
	  const t=begin(),source=storyResultSource,ticket=storySelectionNonce,read=readGeneration,probe=agentProbeNonce;
	  const canAsk=orderProbe===probe;
	  const current=()=>!closed&&instance===t.token&&source===storyResultSource&&ticket===storySelectionNonce&&
		read===readGeneration&&probe===agentProbeNonce&&canAsk===(orderProbe===probe)&&storySelectionEligible()&&storySelection.length>=2&&
		[1,2,3].includes(source?.version);
	  const check=()=>{assertScope(t);if(!current())fail('scope_changed');};
	  check();
	  async function ask(text,signal){
		check();
		if(!canAsk||!safeDisplayText(text,512))fail('invalid_input');
		const plan_id=newUUID(),{thread_id,request_id,revision}=source;
		if(!uuid(plan_id)||plan_id===request_id)fail('invalid_input');
		const reply=await call(`${threadPath(thread_id)}/requests/${request_id}/story-order`,'POST',
		  {library_id:t.base.library,expected_revision:revision,plan_id,text},t.base,t.token,{signal,maxJsonBytes:1024});
		check();
		if(signal?.aborted||!exactKeys(reply,['profile','plan_id','thread_id','request_id','revision','order'])||
		   reply.profile!=='agent_story_order_v1'||reply.plan_id!==plan_id||reply.thread_id!==thread_id||
		   reply.request_id!==request_id||reply.revision!==revision)badReply();
		return preview(reply.order);
	  }
	  function preview(order){
		check();
		if(order==='clarify'||order==='as_picked')return freeze({order});
		if(order!=='oldest_first'&&order!=='newest_first')badReply();
		const rows=storySelection.map(entry=>({entry,day:selectionDates([entry.item]).first}));
		const dated=rows.filter(row=>row.day);
		const direction=order==='oldest_first'?1:-1;
		dated.sort((a,b)=>a.day===b.day?0:a.day<b.day?-direction:direction);
		let i=0;
		const next=rows.map(row=>(row.day?dated[i++]:row).entry);
		if(next.every((e,n)=>storySelection[n]===e))return freeze({order:'unchanged'});
		return freeze({order,items:freeze(next.map(e=>e.item)),apply(){
		  check();
		  storySelection=next;storySelectionNonce++;rememberStorySelection();publish();
		}});
	  }
	  return freeze({current,canAsk,preview,ask});
	}
	// A suggestion belongs to this response only. Paging here never navigates
	// the chat, writes the user's picks, or downloads the original media.
	function storyPlan(t,source,theme){
	  const ticket=storySelectionNonce,read=readGeneration,probe=resultPageProbeNonce;
	  const kept=storySelection.length;
	  const current=()=>!closed&&instance===t.token&&storyResultSource===source&&
		ticket===storySelectionNonce&&read===readGeneration&&probe===resultPageProbeNonce&&
		!resultPageActive&&!scenePageActive&&!waitingPicks&&storySelectionSourceCurrent();
	  async function load(signal){
		const check=()=>{if(signal.aborted||!current())fail('scope_changed');};
		check();
		const last=Math.ceil(source.total/20);
		const pages=resultPageAvailable?[1,Math.ceil(last/2),last]:[1];
		const seen=new Set(storySelection.map(p=>p.item.id)),pool=[];
		let considered=0;
		for(const page of new Set(pages)){
		  const result=page===1?source.result:await getResultPage(source,t,page,check,undefined,signal);
		  check();
		  for(const item of result.items){
			considered++;
			if(!['image','video'].includes(item.kind)||seen.has(item.id))continue;
			seen.add(item.id);
			pool.push({source,page,item,day:selectionDates([item]).first});
		  }
		}
		// Start with the earliest known date. Cover both media types, then
		// distinct days. Prefer dated items when tied on variety, then the
		// largest remaining gap. There are at most 60 candidates.
		pool.sort((a,b)=>a.day===b.day?0:!a.day?1:!b.day?-1:a.day<b.day?-1:1);
		const indices=[],days=new Set(),kinds=new Set();
		while(indices.length<Math.min(pool.length,6,MAX_STORY_FRAMES-kept)){
		  let best=-1,score=-1;
		  pool.forEach(({item,day},i)=>{
			if(indices.includes(i))return;
			const gap=indices.length?Math.min(...indices.map(j=>Math.abs(i-j))):0;
			const rank=gap+(day?64:0)+(day&&!days.has(day)?128:0)+(kinds.has(item.kind)?0:256);
			if(rank>score){best=i;score=rank;}
		  });
		  indices.push(best);days.add(pool[best].day);kinds.add(pool[best].item.kind);
		}
		const chosen=indices.sort((a,b)=>a-b).map(i=>pool[i]);
		return freeze({considered,items:freeze(chosen.map(p=>p.item)),async prepare(ids){
		  check();
		  if(!Array.isArray(ids)||new Set(ids).size!==ids.length)fail('invalid_input');
		  const entries=chosen.filter(p=>ids.includes(p.item.id));
		  if(entries.length!==ids.length)fail('invalid_input');
		  const fresh=await checkStorySelection(null,entries,signal);
		  check();
		  return fresh;
		}});
	  }
	  return freeze({theme,kept,total:source.total,current,load});
	}
	function prepareStorySelection(){return checkStorySelection(null);}
	function previewStoryPick(number,item){return checkStorySelection({number,item});}
	async function checkStorySelection(preview,extra=null,signal=null){
	  const t=begin(),source=storyResultSource,selected=storySelection.concat(extra||[]),selectionTicket=storySelectionNonce,readTicket=readGeneration;
	  if(!storySelectionEligible(t.base)||!source||selected.length<1||selected.length>MAX_STORY_FRAMES||new Set(selected.map(entry=>entry.item.id)).size!==selected.length)fail('invalid_input');
	  if(selected.some(entry=>entry.source!==source||entry.ranking_sha256&&source.ranking_sha256&&entry.ranking_sha256!==source.ranking_sha256))fail('conflict');
	  if(preview&&(!Number.isSafeInteger(preview.number)||preview.number<1||preview.number>selected.length))fail('conflict');
	  const pick=preview&&selected[preview.number-1],capabilityTicket=resultPageProbeNonce;
	  if(preview&&(!pick||pick.item!==preview.item||!resultPageAvailable||
		  ![1,2,3].includes(source.version)||scenePageActive||scenePageLoading||speechControllers.size||
		  openingMemoryCard||openingMemorySpeechOrdinal!==null))fail('conflict');
	  const busyToken=++storyPrepareNonce;storySelectionBusyToken=busyToken;storySelectionBusy=true;publish();
	  const current=()=>{
		assertScope(t);
		if(signal?.aborted||readTicket!==readGeneration||selectionTicket!==storySelectionNonce||storyResultSource!==source||
			!storySelectionSourceCurrent(t.base)||storySelection.length+(extra?.length||0)!==selected.length||
			storySelection.some((entry,index)=>entry!==selected[index])||
			preview&&(!resultPageAvailable||resultPageProbeNonce!==capabilityTicket))fail('scope_changed');
	  };
	  const checkedPick=items=>{
		current();
		const item=items.find(value=>value.id===pick.item.id);
		if(!item||item.kind!==pick.item.kind||!['image','video'].includes(item.kind))fail('context_changed');
		return freeze({...item});
	  };
	  try{
		// Only the pick's source page is needed. Never move the current
		// page, send the selection, or rely on cached off-page metadata.
		if(pick&&(pick.origin||pick.page>1)){
		  const page=await getResultPage(source,t,pick.page,current,pick.origin);
		  return checkedPick(page.items);
		}
		const fresh=await getCurrentResult(source,t);
		current();
		if(fresh.status!=='completed'||fresh.revision!==source.revision||fresh.result?.kind!=='results'||fresh.result.version!==source.version||
			fresh.result.context?.library_id!==source.library||fresh.result.context?.binding!==source.binding||
			fresh.result.context?.fingerprint!==source.fingerprint||fresh.result.total!==source.total||
			source.version===4&&(fresh.result.context.scene.query!==source.sceneQuery||canonical(fresh.result.context.scene.scope)!==source.sceneScope))fail('context_changed');
		current();
		if(pick)return checkedPick(fresh.result.items);
		const freshById=new Map(fresh.result.items.map(item=>[item.id,item]));
		const prepared=[],pages=new Map();
		for(const entry of selected){
		  const item=entry.item;
		  if(entry.origin||extra&&entry.page>1){
			const items=await pickedPage(pages,entry,source,t,current);
			const checked=items.find(i=>i.id===item.id);
			if(!checked||checked.kind!==item.kind||extra&&checked.taken_at!==item.taken_at)fail('context_changed');
			prepared.push(checked);continue;
		  }
		  if(!assetId(item.id)||!['image','video'].includes(item.kind)||
			  (entry.page===1&&(!freshById.has(item.id)||freshById.get(item.id).kind!==item.kind||
				extra&&freshById.get(item.id).taken_at!==item.taken_at))||
			  source.version===4&&item.kind!=='image')fail('context_changed');
		  prepared.push(freeze({...((entry.page===1)?freshById.get(item.id):item)}));
		}
		current();
		return freeze(prepared);
	  }catch(error){
		// Keep picks applies to changing searches. A temporary refusal on
		// this same search also preserves the order, but grants no handoff.
		// A manual retry must check the current result all over again.
		if(error?.code==='request_failed'&&[429,500,502,503,504].includes(error.status)){
		  current();
		  throw error;
		}
		const localSelectionChange=error?.code==='scope_changed'&&(signal?.aborted||selectionTicket!==storySelectionNonce)&&storyResultSource===source&&currentResult===source.result;
		if(storySelectionBusyToken===busyToken&&!localSelectionChange){invalidateStorySelection();publish();}
		throw error;
	  }finally{if(storySelectionBusyToken===busyToken){storySelectionBusy=false;publish();}}
	}
	// Offer the user's wording to the editor only on request. The local
	// review command never becomes a Search turn or a stored transcript.
	function reviewStory(text){
	  const {base}=begin();
	  if(!storySelection.length||!storySelectionEligible(base)||typeof text!=='string'||
		  !text.trim()||byteLength(text)>1024)fail('invalid_input');
	  const {thread_id,request_id,revision}=storyResultSource;
	  storyDirectionInput={text,thread_id,request_id,revision,account:base.account,
		library:base.library,generation:base.generation,review:true};
	}
	function storyDirectionCandidate(){
	  const t=begin(),source=storyResultSource,detail=historyDetail;
	  if(!storySelectionEligible(t.base)||!storySelection.length||!source||
		 source.account!==t.base.account||
		 source.library!==t.base.library||source.generation!==t.base.generation||
		 source.thread_id!==activeThread?.thread_id||source.revision!==revision||
		 activeThread?.revision!==revision)return null;
	  let raw=storyDirectionInput?.thread_id===source.thread_id&&
		storyDirectionInput.request_id===source.request_id&&storyDirectionInput.revision===source.revision&&
		storyDirectionInput.account===t.base.account&&storyDirectionInput.library===t.base.library&&
		storyDirectionInput.generation===t.base.generation?storyDirectionInput.text:null;
	  if(raw===null&&detail&&!detail.history_stale&&!historyRefreshRequired&&
		 detail.snapshot_revision===revision&&detail.thread?.thread_id===source.thread_id&&
		 detail.thread?.revision===source.revision&&detail.latest_request_id===source.request_id){
		const exchange=detail.exchanges.at(-1);
		if(exchange?.request_id===source.request_id&&exchange.revision===source.revision&&
		   typeof exchange.input_text==='string')raw=exchange.input_text;
	  }
	  if(typeof raw!=='string')return null;
	  const text=raw.trim();
	  if(!text||byteLength(text)>1024||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text))return null;
	  return freeze({version:1,text,account:t.base.account,library:t.base.library,
		generation:t.base.generation,thread_id:source.thread_id,revision:source.revision});
	}
	function clearScopeData(){resetThreadPages();invalidateStorySelection();sceneProbeNonce++;scenePageProbeNonce++;resultPageProbeNonce++;sceneAvailable=false;scenePageAvailable=false;resultPageAvailable=false;sceneRequestId=null;sceneRankingDigest=null;clearScenePage();clearResultPage();sceneDraft='';sceneRewordRequired=false;instance++;capabilitiesProbeNonce++;agentProbeNonce++;agentAvailable=false;for(const c of controllers)c.abort();controllers.clear();abortHydrations();readGeneration++;historyNonce++;cancelMemoryProbes();savedMemorySegmentReadingProbeNonce++;savedMemoryActionsProbeNonce++;savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemorySegmentReadingAvailable=false;savedMemoryActionsAvailable=false;savedMemoryReaderSource=null;openingMemoryCard=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;resetMemorySegmentSpeech();historyDetail=null;historyLoading=false;historyRefreshRequired=false;capabilities=null;questionSearch=false;recallAvailable=false;vectorRecall=false;threads=[];activeThread=null;draft='';pendingTurn=null;pendingCreation=null;preferences=null;revision=0;currentResult=null;contextState='unavailable';storyDirectionInput=null;clearSpeechSource();}
	function sync(){const s=snapshot(),key=stamp(s);if(key!==scopeStamp){scopeStamp=key;revokedStamp=null;clearScopeData();publish();}return s;}
	const assertCurrent=(base,token)=>{if(closed)fail('closed');const now=snapshot();if(stamp(now)!==scopeStamp)sync();if(stamp(now)!==stamp(base)||token!==instance||base.locked||!base.account||!base.library||revokedStamp===stamp(now))fail('scope_changed');};
	const assertScope=t=>assertCurrent(t.base,t.token);
	function revoke(base){revokedStamp=stamp(base);writeStoryResume(null);clearScopeData();publish();}
	async function call(path,method,body,base,token,extra={}){
	  assertCurrent(base,token);
	  const c=new AbortController(),upstream=extra.signal,abort=()=>c.abort(),{maxJsonBytes,...requestOptions}=extra;
	  if(upstream?.aborted)c.abort();else upstream?.addEventListener('abort',abort,{once:true});
	  controllers.add(c);
	  try{
		const raw=await request(path,{...requestOptions,method,body,signal:c.signal});
		assertCurrent(base,token);
		return safeJson(raw,maxJsonBytes??262144);
	  }catch(e){
		const safe=safeFailure(e);
		if(safe.status===401||safe.status===403){
		  // Aborting an old read can race with a denial already in flight.
		  assertCurrent(base,token);
		  revoke(base);
		}
		throw safe;
	  }finally{
		upstream?.removeEventListener('abort',abort);
		controllers.delete(c);
	  }
	}
	// Optional feature routes on older APIs can return a boundary 403. Keep that
	// denial local until the base workspace capability route is rechecked.
	async function callOptionalCapability(path,base,token,extraHeaders,onResponse){assertCurrent(base,token);const c=new AbortController();controllers.add(c);try{const raw=await request(path,{method:'GET',signal:c.signal,onResponse,...(extraHeaders?{extraHeaders}:{})});assertCurrent(base,token);return safeJson(raw);}catch(e){const safe=safeFailure(e);if(safe.status===401){assertCurrent(base,token);revoke(base);}throw safe;}finally{controllers.delete(c);}}
	function begin(){if(closed)fail('closed');const s=sync();if(s.locked||!s.account||!s.library||revokedStamp===stamp(s))fail('scope_changed');return {base:s,token:instance};}
	async function hydrateResult(value,t,metadata={}){assertScope(t);if(metadata.readTicket!==undefined&&metadata.readTicket!==readGeneration)fail('scope_changed');const c=new AbortController();hydrationControllers.add(c);try{const hydrated=await hydrateResults(value,{...metadata,signal:c.signal});assertScope(t);if(metadata.readTicket!==undefined&&metadata.readTicket!==readGeneration)fail('scope_changed');return hydrated;}catch(e){throw safeFailure(e);}finally{hydrationControllers.delete(c);}}
	function setDraft(value,{notify=true}={}){
	  begin();
	  if(typeof value!=='string'||byteLength(value)>1024)fail('invalid_input');
	  draft=value;
	  if(notify)publish();
	  return draft;
	}
	async function capabilitiesRead(){
	  const t=begin();sceneProbeNonce++;sceneAvailable=false;agentProbeNonce++;agentAvailable=false;publish();
	  const nonce=++capabilitiesProbeNonce,path=`${BASE}/capabilities?${new URLSearchParams({library_id:t.base.library})}`;
	  let questions=false,recall=false,vectors=false;
	  const options=version=>({onResponse:response=>{
		questions=response?.ok===true&&hasQuestionSearch(response);
		recall=questions&&hasRecall(response);vectors=recall&&hasVectors(response);
	  },extraHeaders:{[MATCH_HEADER]:QUESTIONS,[RECALL_HEADER]:RECALL_PROFILE,[VECTORS_HEADER]:VECTORS_PROFILE,'X-PhotoHouse-Pending-Turn-Version':'1','X-PhotoHouse-Thread-Search-Version':'1',
		...(version?{'X-PhotoHouse-Search-Version':version}:{})}});
	  let raw;
	  try{raw=await call(path,'GET',undefined,t.base,t.token,options('3'));}
	  catch(error){if(error.status!==400||error.code!=='search_version_unsupported')throw error;if(nonce!==capabilitiesProbeNonce){assertScope(t);fail('conflict');}
		try{raw=await call(path,'GET',undefined,t.base,t.token,options('2'));}
		catch(olderError){if(olderError.status!==400||olderError.code!=='search_version_unsupported')throw olderError;if(nonce!==capabilitiesProbeNonce){assertScope(t);fail('conflict');}raw=await call(path,'GET',undefined,t.base,t.token,options());}}
	  assertScope(t);if(nonce!==capabilitiesProbeNonce)fail('conflict');
	  const v=validateCapabilities(raw);
	  const next=questions&&v.available&&v.thread_search===true;
	  // A page cursor and its snippets only apply to one matching mode.
	  if(threadQuery!==null&&(!v.thread_search||next!==questionSearch||(recallOutcome&&(!recall||vectors!==vectorRecall)))){resetThreadPages();threads=[];}
	  capabilities=v;questionSearch=next;recallAvailable=next&&recall;vectorRecall=recallAvailable&&vectors;
	  if(!v.available||!v.server_owned_turns){
		writeStoryResume(null);invalidateStorySelection();
		scenePageProbeNonce++;scenePageAvailable=false;clearScenePage();
		resultPageProbeNonce++;resultPageAvailable=false;clearResultPage();
		agentProbeNonce++;agentAvailable=false;cancelMemoryProbes();savedMemorySegmentReadingProbeNonce++;savedMemoryActionsProbeNonce++;savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemorySegmentReadingAvailable=false;savedMemoryActionsAvailable=false;savedMemoryReaderSource=null;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;resetMemorySegmentSpeech();clearMemorySpeechSource();abortSpeechCalls(source=>source?.savedMemoryOpening===true);}else if(v.reply_speech!==true){savedMemorySpeechProbeNonce++;savedMemoryReadingProbeNonce++;savedMemorySegmentReadingProbeNonce++;savedMemorySpeechAvailable=false;savedMemoryReadingAvailable=false;savedMemorySegmentReadingAvailable=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;resetMemorySegmentSpeech();clearMemorySpeechSource();abortSpeechCalls(source=>source?.savedMemoryOpening===true);}publish();return v;
	}
	// Older servers can refuse multiple optional memory routes together.
	// Each refusal still needs a fresh authenticated check. Only the base
	// negotiation is serial, and a replacement scope never joins its tail.
	let memoryAccessTail=null;
	async function recheckMemoryAccess(t){
	  const prior=memoryAccessTail;
	  async function verify(){
		if(prior?.token===t.token)await prior.read;
		assertScope(t);
		if(!savedMemoryAvailable)return capabilities;
		return capabilitiesRead();
	  }
	  const entry={token:t.token,read:verify()};
	  memoryAccessTail=entry;
	  try{return await entry.read;}
	  finally{if(memoryAccessTail===entry)memoryAccessTail=null;}
	}
	async function agentCapabilitiesRead(){
	  const t=begin(),nonce=++agentProbeNonce;agentAvailable=false;publish();
	  if(!canUseTurns())return false;
	  const path=`${BASE}/agent-capabilities?${new URLSearchParams({library_id:t.base.library})}`;
	  try{
		let order=false;
		const raw=await callOptionalCapability(path,t.base,t.token,{'X-PhotoHouse-Search-Version':'2'},
		  response=>{order=response.headers.get('X-PhotoHouse-Story-Order')==='agent_story_order_v1';});
		const value=validateAgentCapabilities(raw);assertScope(t);
		if(nonce!==agentProbeNonce)return agentAvailable;
		if(order&&canUseTurns())orderProbe=nonce;
		agentAvailable=value.available&&canUseTurns();
		publish();return agentAvailable;
	  }catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.status===401)throw safe;assertScope(t);if(nonce!==agentProbeNonce)return agentAvailable;if(safe.status===403){await capabilitiesRead();assertScope(t);return false;}agentAvailable=false;publish();return false;}
	}
	async function sceneCapabilitiesRead(){
	  const t=begin(),nonce=++sceneProbeNonce;sceneAvailable=false;publish();
	  if(!canUseTurns())return false;
	  try{const raw=await callOptionalCapability(`${BASE}/scene-search-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
		const value=validateSceneCapabilities(raw);assertScope(t);if(nonce!==sceneProbeNonce)return sceneAvailable;sceneAvailable=value.available;if(!value.available)invalidateSceneStorySelection();publish();return sceneAvailable;
	  }catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.status===401)throw safe;assertScope(t);if(nonce!==sceneProbeNonce)return sceneAvailable;if(safe.status===403){await capabilitiesRead();assertScope(t);return false;}sceneAvailable=false;invalidateSceneStorySelection();publish();return false;}
	}
	async function scenePageCapabilitiesRead(){
	  const t=begin(),nonce=++scenePageProbeNonce;scenePageAvailable=false;scenePageResult=null;publish();
	  if(!canUseTurns()){invalidateSceneStorySelection();publish();return false;}
	  try{const value=await callOptionalCapability(`${BASE}/scene-page-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
	  if(!exactKeys(value,['version','available','page_size'])||value.version!==1||typeof value.available!=='boolean'||value.page_size!==20)badReply();
		assertScope(t);if(nonce!==scenePageProbeNonce)return scenePageAvailable;scenePageAvailable=value.available;if(!value.available){scenePageResult=null;scenePageLoading=false;invalidateSceneStorySelection();}publish();return scenePageAvailable;
	  }catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.status===401)throw safe;assertScope(t);if(nonce!==scenePageProbeNonce)return scenePageAvailable;scenePageAvailable=false;scenePageResult=null;scenePageLoading=false;invalidateSceneStorySelection();publish();return false;}
	}
	let activeResultPageProbe=null;
	async function resultPageCapabilitiesRead({reuse=false}={}){
	  const t=begin();
	  if(activeResultPageProbe?.token===t.token&&activeResultPageProbe.capabilities===capabilities&&
		  (activeResultPageProbe.pending||reuse))
		return activeResultPageProbe.promise;
	  // Workspace initialization and a reopened selection can ask together.
	  const probe={token:t.token,capabilities,pending:true,promise:probeResultPageCapabilities(t)};
	  activeResultPageProbe=probe;
	  try{
		if(await probe.promise)return true;
		if(activeResultPageProbe===probe)activeResultPageProbe=null;
		return false;
	  }catch(error){
		if(activeResultPageProbe===probe)activeResultPageProbe=null;
		throw error;
	  }finally{probe.pending=false;}
	}
	async function probeResultPageCapabilities(t){
	  const nonce=++resultPageProbeNonce;resultPageAvailable=false;publish();
	  const disablePageMode=()=>{
		earlierPicks=false;
		if(resultPageActive){invalidateStorySelection();clearResultPage();currentResult=null;contextState='requires_search';}
		else if(keepPicks||waitingPicks||storySelection.some(p=>p.origin))invalidateStorySelection({source:false});
		else if(storyResultSource?.version!==4&&storySelection.some(entry=>entry.page>1)){storySelection=storySelection.filter(entry=>entry.page===1);storySelectionNonce++;}
		publish();
	  };
	  if(!canUseTurns()){disablePageMode();return false;}
	  try{
		const value=await callOptionalCapability(`${BASE}/result-page-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token,{'X-PhotoHouse-Pick-Version':'1'});
		if(!exactKeys(value,['version','available','page_size'],['earlier_picks'])||value.version!==1||typeof value.available!=='boolean'||value.page_size!==20||
		  hasOwn(value,'earlier_picks')&&typeof value.earlier_picks!=='boolean')badReply();
		assertScope(t);if(nonce!==resultPageProbeNonce)return resultPageAvailable;resultPageAvailable=value.available;
		earlierPicks=value.earlier_picks===true&&resultPageAvailable;
		if(!earlierPicks&&(keepPicks||waitingPicks||storySelection.some(p=>p.origin)))invalidateStorySelection({source:false});
		if(!value.available)disablePageMode();
		publish();return resultPageAvailable;
	  }catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.status===401)throw safe;assertScope(t);if(nonce!==resultPageProbeNonce)return resultPageAvailable;
		if(safe.status===403){await capabilitiesRead();assertScope(t);resultPageAvailable=false;disablePageMode();return false;}
		resultPageAvailable=false;disablePageMode();return false;
	  }
	}
	async function getResultPage(source,t,page,checkCurrent,origin,signal){
	  const {thread_id:threadId,request_id:requestId,revision:expectedRevision,version}=source;
	  if(origin&&(!earlierPicks||!resultPageAvailable||origin===requestId))fail('context_changed');
	  const body={version:origin?2:1,library_id:t.base.library,expected_revision:expectedRevision,page,...(origin?{pick_source:origin}:{})};
	  const options=version>=2?{extraHeaders:{'X-PhotoHouse-Search-Version':String(version)}}:{};
	  if(signal)options.signal=signal;
	  const raw=await call(`${threadPath(threadId)}/requests/${encodeURIComponent(requestId)}/result-pages`,
		'POST',body,t.base,t.token,options);
	  checkCurrent();
	  const pageResult=validateResultPage(raw,t.base.library,threadId,requestId,expectedRevision,version,page,origin);
	  if(pageResult.binding!==source.binding||!origin&&(pageResult.fingerprint!==source.fingerprint||pageResult.total!==source.total))badReply();
	  return pageResult;
	}
	async function pickedPage(pages,{origin,page},source,t,check){
	  check();
	  const key=(origin||'')+':'+page;
	  if(!pages.has(key))pages.set(key,(await getResultPage(source,t,page,check,origin)).items);
	  check();
	  return pages.get(key);
	}
	async function restoreStoryPicks(record,source,t,readTicket,retry=false){
	  const pages=new Map([[':1',source.result.items]]);
	  const requiresPage=record.keep||record.picks.some(p=>p.page>1||p.origin);
	  const selectionTicket=storySelectionNonce;
	  if(requiresPage&&!resultPageAvailable)await resultPageCapabilitiesRead({reuse:true});
	  const capabilityNonce=resultPageProbeNonce;
	  const checkCurrent=()=>{
		assertScope(t);
		if(readTicket!==readGeneration||selectionTicket!==storySelectionNonce||storyResultSource!==source||
		  !storySelectionSourceCurrent(t.base)||
		  requiresPage&&(!resultPageAvailable||resultPageProbeNonce!==capabilityNonce))fail('scope_changed');
	  };
	  if(requiresPage&&!resultPageAvailable||!earlierPicks&&(record.keep||record.picks.some(p=>p.origin))){
		if(readTicket===readGeneration&&selectionTicket===storySelectionNonce)holdPicks(null);
		return;
	  }
	  checkCurrent();
	  // A retry reauthorizes any first-page items too. Earlier pages
	  // already check the active request and revision on every read.
	  if(retry&&record.picks.some(p=>!p.origin&&p.page===1)){
		const v=await getCurrentResult(source,t,{readTicket});
		checkCurrent();
		if(v.status!=='completed'||v.result?.kind!=='results'||!v.result.context||
			!sameStoryResult(source,pickSource(t,v.thread_id,v.request_id,v.revision,v.result)))fail('context_changed');
		pages.set(':1',v.result.items);
	  }
	  const entries=[];
	  for(const pick of record.picks){
		const items=await pickedPage(pages,pick,source,t,checkCurrent);
		entries.push({item:items.find(item=>item.id===pick.id),page:pick.page,origin:pick.origin,ranking_sha256:null,source});
	  }
	  if(entries.some(entry=>!entry.item||!['image','video'].includes(entry.item.kind)))fail('context_changed');
	  checkCurrent();
	  storySelection=entries;
	  keepPicks=record.keep===true;
	  waitingPicks=null;
	  writeStoryResume(record);
	  storySelectionNonce++;
	}
	async function resultPageRead(page){
	  const t=begin(),source=storyResultSource,savedResult=currentResult;
	  if(!resultPageAvailable||!source||!savedResult||source.version===4||![1,2,3].includes(source.version)||savedResult.version!==source.version||
		  savedResult.kind!=='results'||!savedResult.context||savedResult.total<=20||!Number.isSafeInteger(page)||page<2||page>Math.ceil(savedResult.total/20)||
		  source.result!==savedResult||source.thread_id!==activeThread?.thread_id||source.revision!==revision||activeThread?.revision!==revision||
		  pendingTurn||pendingCreation||scenePageActive||scenePageLoading||resultPageLoading||storySelectionBusy||speechControllers.size||openingMemoryCard||openingMemorySpeechOrdinal!==null)fail('conflict');
	  const threadId=source.thread_id,expectedRevision=source.revision,capabilityNonce=resultPageProbeNonce,ticket=++readGeneration;
	  resultPageActive=true;resultPageLoading=true;resultPageResult=null;publish();
	  const checkCurrent=()=>{
		assertScope(t);
		if(ticket!==readGeneration||storyResultSource!==source||currentResult!==savedResult||activeThread?.thread_id!==threadId||revision!==expectedRevision||resultPageProbeNonce!==capabilityNonce||!resultPageAvailable)fail('scope_changed');
	  };
	  try{
		const checked=await getResultPage(source,t,page,checkCurrent);
		checkCurrent();
		resultPageResult=checked;resultPageLoading=false;publish();return checked;
	  }catch(error){
		if(ticket===readGeneration&&storyResultSource===source&&activeThread?.thread_id===threadId&&revision===expectedRevision){resultPageLoading=false;resultPageResult=null;invalidateStorySelection({source:false});publish();}
		throw safeFailure(error);
	  }
	}
	async function returnResults({preview=null}={}){
	  // Check a numbered preview against the saved first page without
	  // replacing its cards, creating a new turn or discarding ordered picks.
	  if(preview!==null){
		if(resultPageActive||!resultPageAvailable||currentResult!==preview||preview.version===4||
		   !storySelectionEligible())fail('conflict');
	  }else if(!resultPageActive)fail('conflict');
	  if(!storyResultSource||resultPageLoading||storySelectionBusy||scenePageActive||speechControllers.size||openingMemoryCard||openingMemorySpeechOrdinal!==null)fail('conflict');
	  const t=begin(),source=storyResultSource,savedResult=currentResult,savedSelection=storySelection.slice(),selectionTicket=storySelectionNonce,scopeInstance=t.token,ticket=++readGeneration;
	  resultPageLoading=true;resultPageResult=null;publish();
	  try{
		const fresh=await getCurrentResult(source,t,{readTicket:ticket});
		assertScope(t);if(ticket!==readGeneration||storyResultSource!==source||currentResult!==savedResult||selectionTicket!==storySelectionNonce)fail('scope_changed');
		if(fresh.status!=='completed'||fresh.revision!==source.revision||fresh.result?.kind!=='results'||fresh.result.version!==source.version||
			fresh.result.context?.library_id!==source.library||fresh.result.context?.binding!==source.binding||fresh.result.context?.fingerprint!==source.fingerprint||fresh.result.total!==source.total)fail('context_changed');
		assertScope(t);if(ticket!==readGeneration||instance!==scopeInstance||fresh.revision!==source.revision||storyResultSource!==source||currentResult!==savedResult||selectionTicket!==storySelectionNonce)fail('context_changed');
		const freshById=new Map(fresh.result.items.map(item=>[item.id,item]));
		for(const entry of savedSelection)if(!entry.origin&&entry.page===1&&freshById.get(entry.item.id)?.kind!==entry.item.kind)fail('context_changed');
		if(preview!==null){
		  if(fresh.result.items.length!==preview.items.length||fresh.result.items.some(
			(item,i)=>item.id!==preview.items[i].id||item.kind!==preview.items[i].kind))fail('context_changed');
		  return freeze({current_result:preview});
		}
		currentResult=fresh.result;contextState=resultContextState(currentResult);
		const keep=keepPicks,nextSource=bindStoryResult(t,source.thread_id,source.request_id,source.revision,currentResult);
		if(nextSource)rebindStoryPicks(savedSelection,nextSource,keep);
		clearResultPage();publish();return freeze({current_result:currentResult});
	  }catch(error){
		if(ticket===readGeneration&&storyResultSource===source){
		  // A short follow-up would lose its original filters if submitted
		  // again after this failed check. Leave its text for the user.
		  if(activeThread)failedResultReturns.add(activeThread);
		  invalidateStorySelection();currentResult=null;contextState='requires_search';clearResultPage();publish();
		}
		throw safeFailure(error);
	  }finally{if(ticket===readGeneration&&resultPageLoading){resultPageLoading=false;publish();}}
	}
	async function scenePageRead(page){
	  const t=begin();
	  if(!scenePageAvailable||!sceneAvailable||resultPageActive||resultPageLoading||!canUseTurns()||!activeThread||!sceneRequestId||currentResult?.version!==4||
		  currentResult.context?.scene?.scope?.library_id!==t.base.library||!safeInt(currentResult.total)||currentResult.total<=20||currentResult.total>100000||
		  !Number.isSafeInteger(page)||page<1||page>Math.ceil(currentResult.total/20)||
		  pendingTurn||pendingCreation||scenePageLoading||storySelectionBusy||speechControllers.size||openingMemoryCard||openingMemorySpeechOrdinal!==null)fail('conflict');
	  const threadId=activeThread.thread_id,requestId=sceneRequestId,expectedRevision=revision,savedResult=currentResult,capabilityNonce=scenePageProbeNonce,ticket=++readGeneration;
	  if(typeof savedResult.context?.binding!=='string'||typeof savedResult.context?.fingerprint!=='string'||!Array.isArray(savedResult.context?.visible_ids)||savedResult.context.visible_ids.length!==savedResult.items.length||savedResult.items.length<1||savedResult.items.length>20)fail('conflict');
	  const digest=sceneRankingDigest;
	  scenePageActive=true;scenePageLoading=true;scenePageResult=null;publish();
	  const controller=new AbortController();controllers.add(controller);
	  try{
		const body={version:1,library_id:t.base.library,expected_revision:expectedRevision,page};
		if(digest)body.ranking_sha256=digest;
		const raw=await call(`${threadPath(threadId)}/requests/${encodeURIComponent(requestId)}/scene-pages`,'POST',body,t.base,t.token,
		  {signal:controller.signal,extraHeaders:{'X-PhotoHouse-Search-Version':'4'}});
		assertScope(t);if(ticket!==readGeneration||sceneRequestId!==requestId||activeThread?.thread_id!==threadId||revision!==expectedRevision||currentResult!==savedResult||scenePageProbeNonce!==capabilityNonce||!scenePageAvailable||!sceneAvailable||!canUseTurns())fail('scope_changed');
		const checked=validateScenePage(raw,t.base.library,threadId,requestId,expectedRevision,page);
		if(checked.binding!==savedResult.context.binding||checked.fingerprint!==savedResult.context.fingerprint||checked.total!==savedResult.total||digest&&checked.ranking_sha256!==digest)badReply();
		sceneRankingDigest=checked.ranking_sha256;if(storyResultSource?.request_id===requestId)storyResultSource.ranking_sha256=checked.ranking_sha256;scenePageResult=checked;scenePageLoading=false;publish();return checked;
	  }catch(error){if(ticket===readGeneration&&sceneRequestId===requestId&&activeThread?.thread_id===threadId&&revision===expectedRevision){scenePageLoading=false;scenePageResult=null;invalidateStorySelection({source:false});publish();}throw safeFailure(error);}
	  finally{controllers.delete(controller);}
	}
	async function returnSceneResults(){
	  if(!scenePageActive||resultPageActive||!activeThread||!sceneRequestId)fail('conflict');
	  if(scenePageLoading||speechControllers.size||openingMemoryCard||openingMemorySpeechOrdinal!==null)fail('conflict');
	  const t=begin(),scopeInstance=t.token,threadId=activeThread.thread_id,requestId=sceneRequestId,expectedRevision=revision,savedResult=currentResult;
	  scenePageLoading=true;scenePageResult=null;sceneRankingDigest=null;publish();
	  try{
		const pending=read(threadId,{sceneReturn:true}),ticket=readGeneration;
		const detail=await pending;
		if(instance!==scopeInstance||readGeneration!==ticket||activeThread?.thread_id!==threadId||sceneRequestId!==requestId||revision!==expectedRevision)fail('scope_changed');
		if(detail.latest_request_id!==requestId||detail.thread.revision!==expectedRevision||currentResult?.version!==4||currentResult.total!==savedResult?.total||currentResult.context?.binding!==savedResult?.context?.binding||currentResult.context?.fingerprint!==savedResult?.context?.fingerprint){
		  currentResult=null;contextState='requires_search';scenePageLoading=false;scenePageResult=null;invalidateStorySelection();publish();fail('conflict');
		}
		clearScenePage();sceneRankingDigest=null;publish();return detail;
	  }catch(error){
		if(instance===scopeInstance&&activeThread?.thread_id===threadId&&sceneRequestId===requestId&&revision===expectedRevision){scenePageLoading=false;scenePageActive=true;scenePageResult=null;invalidateStorySelection();publish();}
		throw safeFailure(error);
	  }
	}
	function setSceneDraft(value){begin();if(typeof value!=='string'||byteLength(value)>4096)fail('invalid_input');sceneDraft=value;publish();}
	async function savedMemoryCapabilitiesRead(){const t=begin(),nonce=++savedMemoryProbeNonce;savedMemoryAvailable=false;savedMemorySpeechProbeNonce++;savedMemoryReaderProbeNonce++;savedMemoryFollowupProbeNonce++;savedMemoryReadingProbeNonce++;savedMemorySegmentReadingProbeNonce++;savedMemoryActionsProbeNonce++;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemorySegmentReadingAvailable=false;savedMemoryActionsAvailable=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;resetMemorySegmentSpeech();abortSpeechCalls(source=>source?.savedMemoryOpening===true);clearMemorySpeechSource();publish();if(!canUseTurns())return false;try{
	  const raw=await call(`${BASE}/saved-memory-capabilities?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemoryProbeNonce)return savedMemoryAvailable;
	  savedMemoryAvailable=exactKeys(raw,['version','available'])&&raw.version===1&&typeof raw.available==='boolean'&&raw.available&&canUseTurns();
	  if(!savedMemoryAvailable){savedMemoryReadingProbeNonce++;savedMemoryReadingAvailable=false;disableSegmentReading();openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);}
	  publish();if(savedMemoryAvailable&&nonce===savedMemoryProbeNonce&&capabilities?.reply_speech===true)await savedMemorySpeechCapabilitiesRead();return savedMemoryAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.code==='access_denied')throw safe;
	  assertScope(t);if(nonce===savedMemoryProbeNonce){savedMemoryAvailable=false;savedMemoryReadingAvailable=false;disableSegmentReading();openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;publish();}return false;}}
	async function savedMemoryActionsCapabilitiesRead(){const t=begin(),nonce=++savedMemoryActionsProbeNonce;savedMemoryActionsAvailable=false;publish();if(!savedMemoryAvailable||!canUseTurns())return false;try{
	  const raw=await callOptionalCapability(`${BASE}/saved-memory-action-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemoryActionsProbeNonce)return savedMemoryActionsAvailable;
	  savedMemoryActionsAvailable=validateSavedMemoryActionCapabilities(raw).available&&savedMemoryAvailable&&canUseTurns();
	  publish();return savedMemoryActionsAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe))throw safe;assertScope(t);
	  if(safe.status===403){
		const base=await recheckMemoryAccess(t);
		assertScope(t);if(nonce!==savedMemoryActionsProbeNonce)return savedMemoryActionsAvailable;
		capabilities=base;
		if(!base.available||!base.server_owned_turns){cancelMemoryProbes();savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemoryReaderSource=null;clearMemorySpeechSource();}
		savedMemoryActionsAvailable=false;publish();return false;
	  }
	  if(safe.status===401)throw safe;
	  if(nonce===savedMemoryActionsProbeNonce){savedMemoryActionsAvailable=false;publish();}return false;}}
	async function savedMemorySpeechCapabilitiesRead(){const t=begin(),nonce=++savedMemorySpeechProbeNonce;savedMemorySpeechAvailable=false;savedMemoryReadingProbeNonce++;savedMemoryReadingAvailable=false;disableSegmentReading();openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);clearMemorySpeechSource();publish();if(!savedMemoryAvailable||!canUseTurns()||capabilities?.reply_speech!==true)return false;try{
	  const raw=await call(`${BASE}/saved-memory-speech-capabilities?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemorySpeechProbeNonce)return savedMemorySpeechAvailable;
	  savedMemorySpeechAvailable=exactKeys(raw,['version','available'])&&raw.version===1&&typeof raw.available==='boolean'&&raw.available&&savedMemoryAvailable&&canUseTurns()&&capabilities?.reply_speech===true;
	  publish();return savedMemorySpeechAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.code==='access_denied')throw safe;
	  assertScope(t);if(nonce===savedMemorySpeechProbeNonce){savedMemorySpeechAvailable=false;savedMemoryReadingProbeNonce++;savedMemoryReadingAvailable=false;disableSegmentReading();openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);clearMemorySpeechSource();publish();}return false;}}
	async function savedMemoryReadingCapabilitiesRead(){const t=begin(),nonce=++savedMemoryReadingProbeNonce;savedMemoryReadingAvailable=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);publish();if(!savedMemoryAvailable||!canUseTurns()||capabilities?.reply_speech!==true||!savedMemorySpeechAvailable)return false;try{
	  const raw=await callOptionalCapability(`${BASE}/saved-memory-reading-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemoryReadingProbeNonce)return savedMemoryReadingAvailable;
	  savedMemoryReadingAvailable=validateSavedMemoryFollowupCapabilities(raw).available&&savedMemoryAvailable&&savedMemorySpeechAvailable&&canUseTurns()&&capabilities?.reply_speech===true;
	  publish();return savedMemoryReadingAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe))throw safe;assertScope(t);
	  if(safe.status===403){
		try{
		  const base=await recheckMemoryAccess(t);
		  assertScope(t);if(nonce!==savedMemoryReadingProbeNonce)return savedMemoryReadingAvailable;
		  capabilities=base;
		  if(!base.available||!base.server_owned_turns){savedMemoryProbeNonce++;savedMemorySpeechProbeNonce++;savedMemoryReaderProbeNonce++;savedMemoryFollowupProbeNonce++;savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReaderSource=null;clearMemorySpeechSource();}
		  else if(base.reply_speech!==true){savedMemorySpeechProbeNonce++;savedMemorySpeechAvailable=false;clearMemorySpeechSource();}
		  savedMemoryReadingAvailable=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);publish();return false;
		}catch(recheckError){throw safeFailure(recheckError);}
	  }
	  if(safe.status===401)throw safe;
	  if(nonce===savedMemoryReadingProbeNonce){savedMemoryReadingAvailable=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;abortSpeechCalls(source=>source?.savedMemoryOpening===true);publish();}return false;}}
	async function savedMemorySegmentReadingCapabilitiesRead(){const t=begin(),nonce=++savedMemorySegmentReadingProbeNonce;savedMemorySegmentReadingAvailable=false;resetMemorySegmentSpeech();publish();if(!savedMemoryAvailable||!savedMemorySpeechAvailable||!canUseTurns()||capabilities?.reply_speech!==true)return false;try{
	  const raw=await callOptionalCapability(`${BASE}/saved-memory-segment-reading-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemorySegmentReadingProbeNonce)return savedMemorySegmentReadingAvailable;
	  savedMemorySegmentReadingAvailable=exactKeys(raw,['version','available'])&&raw.version===1&&typeof raw.available==='boolean'&&raw.available&&savedMemoryAvailable&&savedMemorySpeechAvailable&&canUseTurns()&&capabilities?.reply_speech===true;
	  publish();return savedMemorySegmentReadingAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe))throw safe;assertScope(t);
	  if(safe.status===403){
		try{
		  const base=await recheckMemoryAccess(t);
		  assertScope(t);if(nonce!==savedMemorySegmentReadingProbeNonce)return savedMemorySegmentReadingAvailable;
		  capabilities=base;
		  if(!base.available||!base.server_owned_turns){cancelMemoryProbes();savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemoryReaderSource=null;clearMemorySpeechSource();}
		  else if(base.reply_speech!==true){savedMemorySpeechProbeNonce++;savedMemorySpeechAvailable=false;clearMemorySpeechSource();}
		  disableSegmentReading();publish();return false;
		}catch(recheckError){throw safeFailure(recheckError);}
	  }
	  if(safe.status===401)throw safe;
	  if(nonce===savedMemorySegmentReadingProbeNonce){savedMemorySegmentReadingAvailable=false;resetMemorySegmentSpeech();publish();}return false;}}
	async function savedMemoryReaderCapabilitiesRead(){const t=begin(),nonce=++savedMemoryReaderProbeNonce;savedMemoryReaderAvailable=false;publish();if(!savedMemoryAvailable||!canUseTurns())return false;try{
	  const raw=await call(`${BASE}/saved-memory-reader-capabilities?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemoryReaderProbeNonce)return savedMemoryReaderAvailable;
	  savedMemoryReaderAvailable=exactKeys(raw,['version','available'])&&raw.version===1&&typeof raw.available==='boolean'&&raw.available&&savedMemoryAvailable&&canUseTurns();
	  publish();return savedMemoryReaderAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.code==='access_denied')throw safe;
	  assertScope(t);if(nonce===savedMemoryReaderProbeNonce){savedMemoryReaderAvailable=false;publish();}return false;}}
	async function savedMemoryFollowupCapabilitiesRead(){const t=begin(),nonce=++savedMemoryFollowupProbeNonce;savedMemoryFollowupAvailable=false;publish();if(!savedMemoryAvailable||!canUseTurns())return false;try{
	  const raw=await callOptionalCapability(`${BASE}/saved-memory-followup-capabilities?${new URLSearchParams({library_id:t.base.library})}`,t.base,t.token);
	  assertScope(t);if(nonce!==savedMemoryFollowupProbeNonce)return savedMemoryFollowupAvailable;
	  savedMemoryFollowupAvailable=validateSavedMemoryFollowupCapabilities(raw).available&&savedMemoryAvailable&&canUseTurns();
	  publish();return savedMemoryFollowupAvailable;
	}catch(error){const safe=safeFailure(error);if(lostScope(safe))throw safe;
	  assertScope(t);
	  if(safe.status===403){
		try{
		  const base=await recheckMemoryAccess(t);
		  assertScope(t);if(nonce!==savedMemoryFollowupProbeNonce)return savedMemoryFollowupAvailable;
		  capabilities=base;
		  if(!base.available||!base.server_owned_turns){savedMemoryProbeNonce++;savedMemorySpeechProbeNonce++;savedMemoryReaderProbeNonce++;savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryReaderSource=null;clearMemorySpeechSource();}
		  else if(base.reply_speech!==true){savedMemorySpeechProbeNonce++;savedMemorySpeechAvailable=false;clearMemorySpeechSource();}
		  savedMemoryFollowupAvailable=false;publish();return false;
		}catch(recheckError){const rechecked=safeFailure(recheckError);if(rechecked.code==='scope_changed'||rechecked.code==='closed'||rechecked.status===401||rechecked.status===403)throw rechecked;throw rechecked;}
	  }
	  if(safe.status===401)throw safe;
	  if(nonce===savedMemoryFollowupProbeNonce){savedMemoryFollowupAvailable=false;publish();}return false;}}
	// Compare an edit with the last successful search without copying a
	// private topic into published snapshots, markup or browser storage.
	function matchesThreadQuery(value){
	  if(closed||threadQuery===null||typeof value!=='string')return false;
	  const s=snapshot();
	  return !s.locked&&scopeStamp===stamp(s)&&revokedStamp!==scopeStamp&&threadQuery===value.trim();
	}
	function dismissSuggestions({rejected=false}={}){
	  // Editing a topic may be undone. Only a deliberate rejection should
	  // discard a related suggestion, and that choice stays in this tab.
	  const eligible=rejected?['related','comparison']:['offer','comparison'];
	  if(closed||sync().locked||!eligible.includes(recallOutcome))return;
	  threadListNonce++;threads=[];recallOutcome=rejected?'dismissed':'none';publish();
	}
	async function list({direction='first',query,signal,compare=false,sameDay=false}={}){
	  const t=begin(),ticket=++threadListNonce;
	  const filter=query===undefined?threadQuery:query;
	  if(typeof compare!=='boolean'||(compare&&(direction!=='first'||query!==threadQuery||
		   recallOutcome!=='offer'||!questionSearch||!recallAvailable||!vectorRecall)))fail('invalid_input');
	  if(typeof sameDay!=='boolean'||(sameDay&&(compare||!dayAvailable||direction!=='first'||
		   query!==threadQuery||!questionSearch||!recallAvailable||!vectorRecall)))fail('invalid_input');
	  if((direction!=='first'&&filter!==threadQuery)||
		 (filter!==null&&(capabilities?.thread_search!==true||typeof filter!=='string'||!filter.trim()||topicTooLong(filter))))fail('invalid_input');
	  let starts=[null];
	  if(direction==='older'){
		if(!hasOlderThreads||!threads.length)fail('invalid_input');
		const last=threads.at(-1),seconds=Date.parse(last.updated_at)/1000;
		if(!safeInt(seconds))badReply();
		starts=[...threadPageStarts,`${seconds},${last.thread_id}`];
	  }else if(direction==='newer'){
		if(threadPageStarts.length<2)fail('invalid_input');
		starts=threadPageStarts.slice(0,-1);
	  }else if(direction!=='first')fail('invalid_input');
	  const before=starts.at(-1),parameters=new URLSearchParams({library_id:t.base.library});
	  const includeLabels=filter!==null||capabilities?.thread_labels===true;
	  if(includeLabels)parameters.set('include_labels','true');
	  if(before!==null)parameters.set('before',before);
	  const questions=filter!==null&&questionSearch;
	  // Missing literal matches may use the local model only on an explicit
	  // new search. Never run it again to refresh a picker or follow a cursor.
	  const expand=questions&&recallAvailable&&query!==undefined&&direction==='first';
	  const useVectors=expand&&vectorRecall;
	  let acknowledged=false,expanded=false,vectorReply=false,pairReply=false,dayReply=false,hasPairHeader=false;
	  const raw=filter===null?
		await call(`${BASE}/threads?${parameters}`,'GET',undefined,t.base,t.token,
		  {extraHeaders:{'X-PhotoHouse-Thread-Page-Version':'1'}}):
		await call(`${BASE}/thread-search`,'POST',{library_id:t.base.library,query:filter,...(before===null?{}:{before}),
		  ...(compare?{compare:true}:{}),...(sameDay?{same_day:true}:{})},t.base,t.token,
		  questions?{signal,extraHeaders:{[MATCH_HEADER]:QUESTIONS,...(expand?{[RECALL_HEADER]:RECALL_PROFILE}:{}),
			...(useVectors?{[VECTORS_HEADER]:VECTORS_PROFILE,[COMPARE_HEADER]:COMPARE_PROFILE,[DAY_HEADER]:DAY_PROFILE}:{})},
			onResponse:response=>{acknowledged=hasQuestionSearch(response);expanded=hasRecall(response);vectorReply=hasVectors(response);
			  dayReply=response?.headers?.get?.(DAY_HEADER)===DAY_PROFILE;
			  hasPairHeader=response?.headers?.get?.(COMPARE_HEADER)!=null;
			  pairReply=response?.headers?.get?.(COMPARE_HEADER)===COMPARE_PROFILE;}}:{signal});
	  if(signal?.aborted)fail('aborted');
	  if(filter!==null&&(!capabilities?.thread_search||questions!==questionSearch))fail('scope_changed');
	  if(expand&&(!recallAvailable||useVectors!==vectorRecall))fail('scope_changed');
	  if(questions&&!acknowledged)badReply();
	  if(ticket!==threadListNonce)fail('scope_changed');
	  if(vectorReply!==(expanded&&useVectors)||(expanded&&!expand)||!exactKeys(raw,['version','threads',...(expanded?['recall']:[])],['has_more'])||raw.version!==1||
		  !Array.isArray(raw.threads)||raw.threads.length>50||
		  (hasOwn(raw,'has_more')?typeof raw.has_more!=='boolean':filter!==null||starts.length>1)||
		  (raw.has_more&&raw.threads.length!==50))badReply();
	  const values=raw.threads.map(row=>validateThread(row,t.base.library,includeLabels));
	  if(new Set(values.map(row=>row.thread_id)).size!==values.length)badReply();
	  if(compare&&!pairReply)badReply();
	  if((dayReply&&!vectorReply)||(sameDay&&(!dayReply||hasPairHeader||raw.recall==='unavailable')))badReply();
	  if(pairReply&&(!vectorReply||(!compare&&raw.recall!=='none')))badReply();
	  if(expanded){
		const hit=sameDay?'day':compare?'comparison':'related';
		if(raw.has_more!==false||![hit,'none','unavailable'].includes(raw.recall)||
			values.length>3||(raw.recall===hit)!==(values.length>0)||values.some(row=>!row.label))badReply();
		if(compare&&values.length&&(values.length!==2||
			new Set(values.map(row=>row.label.normalize('NFKC').toLowerCase())).size!==2))badReply();
	  }
	  dayAvailable=dayReply&&!sameDay;
	  recallOutcome=sameDay&&!values.length?'day_empty':pairReply&&!compare?'offer':expanded?raw.recall:null;
	  threads=values;threadPageStarts=starts;hasOlderThreads=raw.has_more===true;threadQuery=filter;publish();return values;
	}
	const threadPath=id=>`${BASE}/threads/${encodeURIComponent(id)}`;
	function beginHistoryRead(id){historyNonce++;historyLoading=false;const sameThread=historyDetail?.thread.thread_id===id;historyDetail=sameThread?staleHistory(historyDetail):null;historyRefreshRequired=!!sameThread;}
	async function read(id,{hydrate=true,sceneReloadGuard=false,sceneReturn=false,preserveStorySelection=false,beforeSwitch}={}){
	  if(!uuid(id))fail('invalid_input');
	  const t=begin();if(pendingTurn)fail('conflict');
	  // Loading another conversation can require two reads. Keep the open
	  // thread intact until both succeed. Refreshes of the same thread must
	  // still invalidate stale history and picks immediately.
	  const switching=!!activeThread&&id!==activeThread.thread_id&&hydrate&&!sceneReloadGuard&&!sceneReturn;
	  if(pendingCreation||(switching&&(historyLoading||scenePageLoading||resultPageLoading||storySelectionBusy)))fail('conflict');
	  const origin=activeThread,selection=storySelectionNonce;
	  const resumeStory=preserveStorySelection&&hydrate&&!sceneReloadGuard&&!sceneReturn&&
		id===activeThread?.thread_id&&storyResultSource?.version!==4&&storySelection.length>0&&storySelectionEligible(t.base);
	  const storedStory=!resumeStory&&hydrate&&!sceneReloadGuard&&!sceneReturn?readStoryResume(t.base,id,switching):null;
	  const preservedStorySource=(sceneReturn||resumeStory)?storyResultSource:null;
	  const preservedStorySelection=preservedStorySource?storySelection.slice():[],keep=keepPicks;
	  const expectedStoryNonce=storySelectionNonce+(sceneReturn?1:2);
	  function releasePrevious(){
		resetReader();storyDirectionInput=null;
		if(sceneReturn){scenePageLoading=true;scenePageResult=null;sceneRankingDigest=null;publish();}
		else{invalidateStorySelection();clearScenePage();clearResultPage();sceneRankingDigest=null;sceneRequestId=null;}
		if(activeThread?.thread_id!==id)sceneRewordRequired=false;
		beginHistoryRead(id);
	  }
	  if(!switching)releasePrevious();
	  const reloadBase=sceneReloadGuard?{threadId:activeThread?.thread_id,revision}:null;
	  if(reloadBase&&(!sceneRewordRequired||reloadBase.threadId!==id||!safeInt(reloadBase.revision)))fail('conflict');
	  const hadRewordHint=!switching&&sceneRewordRequired;
	  const ticket=++readGeneration;
	  // Stop ongoing playback, retaining the source of the current reply
	  // until a different chat can actually replace it.
	  if(switching)abortSpeechCalls();
	  abortHydrations();publish();
	  const readVersion=sceneAvailable?4:negotiatedSearchVersion();
	  // This is private input metadata, independent of whether v4 ranking is
	  // currently available. Older servers ignore the unknown header and keep
	  // their legacy response shape.
	  const sceneProjection=true;
	  const detailHeaders={extraHeaders:{'X-PhotoHouse-Scene-Reword-Version':'1','X-PhotoHouse-Pending-Turn-Version':'1'}};
	  const raw=await call(`${threadPath(id)}?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token,detailHeaders);
	  assertRead(t,ticket);
	  const detail=validateThreadDetail(raw,t.base.library,id,sceneProjection,true);
	  if(reloadBase&&(detail.thread.revision!==reloadBase.revision||detail.thread.thread_id!==reloadBase.threadId))fail('conflict');
	  const rewordCue=hasOwn(detail,'scene_reword')?detail.scene_reword:null;
	  if(rewordCue&&!reloadBase){
		const confirm=validateThreadDetail(await call(`${threadPath(id)}?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token,detailHeaders),t.base.library,id,sceneProjection,true);
		assertRead(t,ticket);
		if(confirm.thread.revision!==detail.thread.revision||confirm.latest_request_id!==detail.latest_request_id||confirm.pending_turn||canonical(confirm.scene_reword??null)!==canonical(detail.scene_reword??null)){
		  if(!switching){currentResult=null;contextState='requires_search';publish();}
		  fail('conflict');
		}
	  }
	  let nextHistory=ownHistory(detail),latest=null,nextResult=null,checkedStoryResult=false;
	  const suppressOldResult=!!(!reloadBase&&(rewordCue||(hadRewordHint&&!hasOwn(detail,'scene_reword'))));
	  function acceptHistory(){
		historyDetail=nextHistory;historyRefreshRequired=false;
		if(sceneProjection&&!reloadBase&&hasOwn(detail,'scene_reword')){
		  sceneRewordRequired=!!rewordCue;
		  if(rewordCue&&!sceneDraft)sceneDraft=rewordCue.query;
		}
	  }
	  const reopenedTurn=detail.pending_turn;
	  let nextContext=reopenedTurn?'pending':suppressOldResult?'requires_search':detail.latest_request_id?'unloaded':'requires_search';
	  if(!switching){acceptHistory();currentResult=null;contextState=nextContext;publish();}
	  if(!reopenedTurn&&!suppressOldResult&&detail.latest_request_id&&hydrate&&capabilities?.server_owned_turns!==false){try{
		  const resumeSource=resumeStory?preservedStorySource:storedStory;
		  const sameStoryTurn=resumeSource&&detail.latest_request_id===resumeSource.request_id&&
			detail.thread.revision===resumeSource.revision;
		  if(sameStoryTurn&&!storedStory?.waiting){
			latest=await getCurrentResult(resumeSource,t,{readTicket:ticket});
			checkedStoryResult=true;
		  }else{
			latest=await getRequest(id,detail.latest_request_id,{_ticket:{base:t.base,token:t.token,readTicket:ticket},hydrate:false,searchVersion:readVersion});
		  }
		  if(latest.status==='completed'&&latest.revision===detail.thread.revision){
			nextResult=checkedStoryResult?latest.result:await hydrateResult(latest.result,t,{readTicket:ticket,threadId:id,revision:latest.revision});
			nextContext=resultContextState(nextResult);
		  }else if(latest.status==='completed')nextContext='stale';
		  else nextContext=latest.status==='pending'?'pending':'requires_search';
		}catch(e){const safe=safeFailure(e);if(safe.status===409||safe.status===404){
		  assertRead(t,ticket);
		  latest=null;nextResult=null;nextContext='requires_search';
		  // Only the current detail's failed result read carries this
		  // notice. A conflict submitting a turn still needs recovery.
		  if(safe.status===409&&!reloadBase)
			nextHistory=freeze({...nextHistory,result_changed:true});
		}else throw safe;}}
	  if(reloadBase&&!reopenedTurn){const confirm=validateThreadDetail(await call(`${threadPath(id)}?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token,detailHeaders),t.base.library,id,sceneProjection,true);assertRead(t,ticket);if(confirm.thread.revision!==reloadBase.revision||confirm.latest_request_id!==detail.latest_request_id||confirm.pending_turn||canonical(confirm.scene_reword??null)!==canonical(detail.scene_reword??null)||activeThread?.thread_id!==reloadBase.threadId||revision!==reloadBase.revision){currentResult=null;contextState='requires_search';publish();fail('conflict');}}
	  assertRead(t,ticket);
	  if(switching){
		if(origin!==activeThread||selection!==storySelectionNonce||pendingTurn||pendingCreation)fail('conflict');
		if(beforeSwitch?.()===false)fail('scope_changed');
		assertRead(t,ticket);
		releasePrevious();
		acceptHistory();
	  }
	  if(!switching&&nextHistory.result_changed)historyDetail=nextHistory;
	  currentResult=nextResult;contextState=nextContext;
	  if(!reloadBase&&currentResult?.version===4)sceneRequestId=latest.request_id;
	  activeThread=latest?.status==='completed'?freeze({...detail.thread,revision:latest.revision}):detail.thread;
	  revision=activeThread.revision;
	  if(latest?.status==='pending'){
		const saved=detail.exchanges.find(x=>x.request_id===latest.request_id);
		pendingTurn={thread_id:id,request_id:latest.request_id,expected_revision:latest.revision,text:saved?.input_text||'',status:'pending',search_version:readVersion};
	  }
	  if(reopenedTurn){
		// Older server rows do not record the composer mode. Show the submitted
		// text read-only until the receipt establishes the outcome.
		pendingTurn={thread_id:id,request_id:reopenedTurn.request_id,expected_revision:reopenedTurn.revision,
		  text:reopenedTurn.text,status:'pending',search_version:readVersion,mode:'reopened'};
	  }
	  if(!reloadBase&&currentResult&&latest?.status==='completed'&&latest.revision===revision){
		const nextSource=bindStoryResult(t,id,latest.request_id,latest.revision,currentResult);
		const sameSelection=nextSource&&expectedStoryNonce===storySelectionNonce;
		if(storedStory?.waiting&&expectedStoryNonce===storySelectionNonce&&
			currentResult.kind==='clarification'&&currentResult.context&&
			sameStoryResult(storedStory,pickSource(t,id,latest.request_id,revision,currentResult))){
		  if(!resultPageAvailable)await resultPageCapabilitiesRead({reuse:true});
		  assertScope(t);
		  if(ticket!==readGeneration||expectedStoryNonce!==storySelectionNonce)fail('scope_changed');
		  holdPicks(earlierPicks&&resultPageAvailable?storedStory:null);
		}else if(storedStory&&sameSelection&&checkedStoryResult&&sameStoryResult(storedStory,nextSource)){
		  try{await restoreStoryPicks(storedStory,nextSource,t,ticket);}
		  catch(error){
			const safe=safeFailure(error);
			if(['scope_changed','closed','access_denied'].includes(safe.code))throw safe;
			assertScope(t);
			if(ticket!==readGeneration||expectedStoryNonce!==storySelectionNonce||storyResultSource!==nextSource)fail('scope_changed');
			holdPicks(temporary(safe)?storedStory:null);
		  }
		  assertRead(t,ticket);
		}else if((sceneReturn||checkedStoryResult)&&preservedStorySource&&sameSelection&&sameStoryResult(preservedStorySource,nextSource)){
		  rebindStoryPicks(preservedStorySelection,nextSource,keep);
		}else if(storedStory)writeStoryResume(null);
	  }else{if(storedStory)writeStoryResume(null);invalidateStorySelection();}
	  if(sceneAvailable&&activeThread.thread_id===id&&activeThread.revision===revision&&contextState==='ready'&&currentResult?.context)sceneRewordRequired=false;publish();
	  const latestSummary=latest?freeze({request_id:latest.request_id,status:latest.status,revision:latest.revision,error:latest.error}):null;
	  return freeze({...historyDetail,current_result:currentResult,context_state:contextState,...(latestSummary?{latest_request:latestSummary}:{})});}
	async function create({retry=false,signal}={}){
	  const t=begin();
	  if(signal?.aborted)fail('aborted');
	  if(pendingTurn)fail('conflict');
	  storyDirectionInput=null;writeStoryResume(null);invalidateStorySelection();
	  clearScenePage();clearResultPage();sceneRewordRequired=false;
	  resetReader();
	  let id;
	  if(pendingCreation){
		if(!retry)fail('conflict');
		id=pendingCreation.thread_id;
	  }else{
		id=typeof newUUID==='function'?newUUID():null;
		if(!uuid(id))fail('invalid_input');
		pendingCreation={thread_id:id,library_id:t.base.library,account:t.base.account};
	  }
	  clearHistory();publish();abortHydrations();
	  const ticket=++readGeneration;
	  try{const raw=await call(`${BASE}/threads`,'POST',{library_id:t.base.library,thread_id:id},t.base,t.token,{signal});
		// Even a transport that finishes after cancellation must leave this
		// exact thread for reconciliation. Never advance to sending a turn.
		if(signal?.aborted)fail('aborted');
		const created=validateCreation(raw,t.base.library,id);
		assertScope(t);pendingCreation=null;
		if(ticket!==readGeneration){
		  threads=[created.thread,...threads.filter(x=>x.thread_id!==id)];
		}else{
		  activeThread=created.thread;revision=created.thread.revision;
		  currentResult=null;contextState='requires_search';
		}
		publish();return created;
	  }catch(e){throw safeFailure(e);}
	}
	async function recover(id,rid){
	  if(!uuid(id)||!uuid(rid))fail('invalid_input');
	  const t=begin(),submitted=pendingTurn;
	  if(!submitted||submitted.thread_id!==id||submitted.request_id!==rid)fail('conflict');
	  resetReader();
	  const searchVersion=[2,3,4].includes(submitted.search_version)?submitted.search_version:1;
	  const env=await getRequest(id,rid,{_ticket:t,hydrate:true,searchVersion});
	  assertScope(t);
	  if(pendingTurn!==submitted)fail('conflict');
	  const sceneRefusal=env.status==='failed'&&env.error==='scene_query_unsupported'&&searchVersion===4;
	  if(sceneRefusal&&submitted.mode&&env.revision!==submitted.expected_revision)badReply();
	  if(env.status==='pending'){
		pendingTurn={...submitted,status:'pending'};publish();return env;
	  }
	  readGeneration++;abortHydrations();invalidateHistory();
	  const sentText=submitted.text;
	  if(env.status==='completed'){
		pendingTurn=null;
		activeThread=freeze({...activeThread,revision:env.revision});revision=env.revision;
		if(submitted.mode==='scene'||env.result.version===4){
		  if(sceneDraft===sentText)sceneDraft='';
		}else if(submitted.mode!=='reopened'&&!submitted.preserveDraft&&draft===sentText)draft='';
		currentResult=env.result;contextState=resultContextState(env.result);
		sceneRequestId=env.result.version===4?rid:null;
		bindStoryResult(t,id,rid,env.revision,env.result);
		storyDirectionInput={text:sentText,account:t.base.account,library:t.base.library,
		  generation:t.base.generation,thread_id:id,request_id:rid,revision:env.revision};
	  }else retirePendingReply(submitted,sceneRefusal);
	  publish();return env;
	}
	function retirePendingReply(submitted,sceneRefusal=false){
	  if(submitted.mode==='scene'||(submitted.mode==='reopened'&&sceneRefusal&&validSceneQuery(submitted.text))){
		if(!sceneDraft)sceneDraft=submitted.text;
		sceneRewordRequired=sceneRefusal;
	  }else if(submitted.mode!=='reopened'&&!draft)draft=submitted.text;
	  pendingTurn=null;currentResult=null;contextState='requires_search';sceneRequestId=null;invalidateStorySelection();
	}
	async function discardPendingReply(){
	  const t=begin(),submitted=pendingTurn;
	  if(capabilities?.discard_pending!==true||submitted?.status!=='pending'||
		  activeThread?.thread_id!==submitted.thread_id)fail('conflict');
	  const {thread_id,request_id,expected_revision}=submitted;
	  const path=`${threadPath(thread_id)}/requests/${encodeURIComponent(request_id)}/discard`;
	  const value=await call(path,'POST',{library_id:t.base.library,expected_revision},t.base,t.token);
	  assertScope(t);
	  if(pendingTurn!==submitted)fail('conflict');
	  if(!exactKeys(value,['version','thread_id','request_id','revision','discarded'])||
		  value.version!==1||value.thread_id!==thread_id||value.request_id!==request_id||
		  value.revision!==expected_revision||typeof value.discarded!=='boolean')badReply();
	  if(value.discarded){
		resetReader();
		readGeneration++;abortHydrations();invalidateHistory();retirePendingReply(submitted);publish();
	  }
	  return value.discarded;
	}
	function abandonPending(){
	  begin();if(!pendingTurn)fail('invalid_input');clearSpeechSource();
	  if(pendingTurn.mode==='scene'){if(!sceneDraft)sceneDraft=pendingTurn.text;}
	  else if(pendingTurn.mode!=='reopened'&&!draft)draft=pendingTurn.text;
	  pendingTurn=null;publish();return draft;
	}
	function discardSpeechSource(){
	  // This is a local revocation path (Pause/End), so it must still wipe the
	  // reference after a library lock, account switch, or controller close.
	  clearSpeechSource();
	  try{sync();}catch(_){}
	  try{publish();}catch(_){}
	}
	async function reconcileCreation(){const t=begin();if(!pendingCreation||pendingTurn)fail('invalid_input');clearSpeechSource();const id=pendingCreation.thread_id;clearHistory();abortHydrations();const ticket=++readGeneration;const raw=await call(`${threadPath(id)}?${new URLSearchParams({library_id:t.base.library})}`,'GET',undefined,t.base,t.token);assertRead(t,ticket);const detail=validateThreadDetail(raw,t.base.library,id);pendingCreation=null;activeThread=detail.thread;revision=detail.thread.revision;currentResult=null;contextState='requires_search';historyDetail=ownHistory(detail);publish();return detail;}
	async function older(){
	  const t=begin(),owned=historyDetail,threadId=activeThread?.thread_id;
	  if(!capabilities?.history_paging||!owned||!threadId||owned.thread.thread_id!==threadId||owned.history_stale||!owned.has_older_exchanges||
		!safeInt(owned.snapshot_revision)||!safeInt(owned.before_revision)||owned.before_revision<1||historyLoading||pendingTurn)fail(historyLoading?'conflict':'invalid_input');
	  const snapshotRevision=owned.snapshot_revision,beforeRevision=owned.before_revision,ticket=readGeneration,nonce=++historyNonce;
	  const query=new URLSearchParams({library_id:t.base.library,before_revision:String(beforeRevision),snapshot_revision:String(snapshotRevision)});
	  historyLoading=true;publish();
	  try{
		const raw=await call(`${threadPath(threadId)}/history?${query}`,'GET',undefined,t.base,t.token);
		assertScope(t);
		if(ticket!==readGeneration||nonce!==historyNonce||historyDetail!==owned||activeThread?.thread_id!==threadId)fail('scope_changed');
		const page=validateHistoryPage(raw,threadId,t.base.library,snapshotRevision,beforeRevision);
		const ids=new Set(owned.exchanges.map(exchange=>exchange.exchange_id)),revisions=new Set(owned.exchanges.map(exchange=>exchange.revision));
		for(const exchange of page.exchanges){if(ids.has(exchange.exchange_id)||revisions.has(exchange.revision))badReply();ids.add(exchange.exchange_id);revisions.add(exchange.revision);}
		const merged=[...page.exchanges,...owned.exchanges];
		for(let i=1;i<merged.length;i++)if(merged[i-1].revision>=merged[i].revision)badReply();
		if(merged.length>200||(page.has_older_exchanges&&merged.length>=200))badReply();
		const limitReached=false;
		const exchanges=freeze(merged);
		historyDetail=freeze({...owned,exchanges,has_older_exchanges:page.has_older_exchanges&&!limitReached,
		  before_revision:page.has_older_exchanges&&!limitReached?page.next_before_revision:null,history_stale:false,history_limit_reached:limitReached});
		historyLoading=false;publish();return historyDetail;
	  }catch(error){
		if(nonce===historyNonce&&ticket===readGeneration&&historyDetail===owned){
		  historyLoading=false;
		  if(error?.status===404||error?.status===409){historyDetail=staleHistory(owned);historyRefreshRequired=true;}
		  publish();
		}
		throw error;
	  }
	}
	async function getCurrentResult(source,t,{readTicket}={}){
	  const query=new URLSearchParams({library_id:t.base.library,expected_revision:String(source.revision)});
	  const path=`${threadPath(source.thread_id)}/requests/${encodeURIComponent(source.request_id)}/current-result?${query}`;
	  const options=source.version>=2?{extraHeaders:{'X-PhotoHouse-Search-Version':String(source.version)}}:{};
	  let raw;
	  try{raw=await callOptionalCapability(path,t.base,t.token,options.extraHeaders);}
	  catch(error){
		const safe=safeFailure(error);
		if(safe.status===403){
		  // A secondary outage cannot make the original denial retryable.
		  // The base probe can still revoke the session on a real 401/403.
		  try{await capabilitiesRead();}
		  catch(probe){if(probe?.code!=='request_failed')throw probe;}
		  assertScope(t);
		  throw new PrivateAssistantError('unavailable',404);
		}
		throw safe;
	  }
	  const env=validateEnvelope(raw,source.thread_id,source.request_id,t.base.library,'GET',false,false,source.version);
	  if(env.status==='completed'&&env.result){
		const hydrated=await hydrateResult(env.result,t,{readTicket,threadId:source.thread_id,revision:env.revision});
		return freeze({...env,result:hydrated});
	  }
	  return env;
	}
	async function getRequest(id,rid,{_ticket,hydrate=true,searchVersion=negotiatedSearchVersion()}={}){const t=_ticket||begin();const path=`${threadPath(id)}/requests/${encodeURIComponent(rid)}?${new URLSearchParams({library_id:t.base.library})}`;const options=searchVersion>=2?{extraHeaders:{'X-PhotoHouse-Search-Version':String(searchVersion)}}:{};const env=validateEnvelope(await call(path,'GET',undefined,t.base,t.token,options),id,rid,t.base.library,'GET',false,false,searchVersion);
	  if(env.status==='completed'&&hydrate){const hydrated=await hydrateResult(env.result,t,{readTicket:t.readTicket,threadId:id,revision:env.revision});return freeze({...env,result:hydrated});}return env;}
	function handleFullThread(error,ticket,sent){
	  if(error.code!=='assistant_thread_full'||error.status!==429)return;
	  assertCurrent(ticket.base,ticket.token);
	  if(pendingTurn?.request_id===sent.request_id&&activeThread?.thread_id===sent.thread_id&&
		 revision===sent.expected_revision){
		// Admission refused before a receipt could exist. Keep the current
		// result and composer available until an explicit conversation change.
		fullThreads.add(activeThread);
		pendingTurn=null;
		publish();
	  }
	  throw error;
	}
	async function sendScene(text=sceneDraft){
	  const t=begin();if(fullThreads.has(activeThread))throw new PrivateAssistantError('assistant_thread_full',429);
	  if(failedResultReturns.has(activeThread))fail('context_changed');
	  if(scenePageActive||resultPageActive||!sceneReady()||!validSceneQuery(text))fail('invalid_input');storyDirectionInput=null;writeStoryResume(null);invalidateStorySelection();clearResultPage();sceneRewordRequired=false;clearScenePage();sceneRankingDigest=null;
	  const rid=typeof newUUID==='function'?newUUID():null;if(!uuid(rid))fail('invalid_input');
	  resetReader();readGeneration++;abortHydrations();invalidateHistory();
	  const scopeAtSend=currentResult.version===4?currentResult.context.scene.scope:currentResult.context;
	  const sent={thread_id:activeThread.thread_id,request_id:rid,expected_revision:revision,text,search_version:4,mode:'scene'};pendingTurn={...sent,status:'sending'};publish();
	  try{const body={library_id:t.base.library,request_id:rid,expected_revision:sent.expected_revision,text,accepts:['scene_search_v1']};
		const v=validateEnvelope(await call(`${threadPath(sent.thread_id)}/turns`,'POST',body,t.base,t.token,{extraHeaders:{'X-PhotoHouse-Search-Version':'4'}}),sent.thread_id,rid,t.base.library,'POST',false,false,4);
		if(v.status==='completed'){if(v.revision!==sent.expected_revision+1||v.result.context.scene.query!==text||canonical(v.result.context.scene.scope)!==canonical(scopeAtSend))badReply();const result=await hydrateResult(v.result,t,{threadId:sent.thread_id,revision:v.revision});assertScope(t);activeThread=freeze({...activeThread,revision:v.revision});revision=v.revision;pendingTurn=null;currentResult=result;sceneRequestId=rid;contextState=resultContextState(result);bindStoryResult(t,sent.thread_id,rid,v.revision,result);storyDirectionInput={text,account:t.base.account,library:t.base.library,generation:t.base.generation,thread_id:sent.thread_id,request_id:rid,revision:v.revision};if(sceneDraft===text)sceneDraft='';publish();return freeze({...v,result});}
		if(v.status==='failed'||v.status==='interrupted'){if(v.status==='failed'&&v.error==='scene_query_unsupported'&&v.revision!==sent.expected_revision)badReply();pendingTurn=null;currentResult=null;contextState='requires_search';sceneRewordRequired=v.status==='failed'&&v.error==='scene_query_unsupported';publish();return v;}
		pendingTurn={...sent,status:'uncertain'};publish();return v;
	  }catch(error){const safe=safeFailure(error);if(lostScope(safe)||safe.status===401||safe.status===403)throw safe;
		handleFullThread(safe,t,sent);
		if(safe.status===400||safe.status===409){pendingTurn=null;currentResult=null;contextState='requires_search';invalidateStorySelection();if(safe.code==='search_version_unsupported'){sceneProbeNonce++;sceneAvailable=false;}invalidateHistory();publish();throw safe;}pendingTurn={...sent,status:'uncertain'};currentResult=null;contextState='requires_search';invalidateStorySelection();publish();throw safe;}
	}
	// A spoken follow-up must not discard picks, including ones on a different
	// page. Use the same question check before dispatch and before restoring
	// the picks. Authorization and the completed result still have to match.
	function canAskWithPicks(text,s=snapshot(),version=negotiatedSearchVersion()){
	  return [2,3].includes(version)&&currentResult?.version===version&&
		storySelection.length>0&&storySelectionEligible(s)&&Boolean(
		  keepPicks&&canKeepPicks()||matchQuestion(text,currentResult.total)||isResultDateQuestion(text)||isResultPlaceQuestion(text)||
		  isVideoLengthQuestion(text)||resultSetQuestion(text));
	}
	async function send(text=draft,options={}){
	  const optionKeys=isObject(options)?Reflect.ownKeys(options):[];
	  if(!isObject(options)||optionKeys.some(key=>!['agent','parentRequestId','preserveDraft','storyPlan'].includes(key))||
		 ['agent','preserveDraft','storyPlan'].some(key=>hasOwn(options,key)&&typeof options[key]!=='boolean'))fail('invalid_input');
	  const agentRequested=hasOwn(options,'agent')&&options.agent===true;
	  const parentRequestId=hasOwn(options,'parentRequestId')?options.parentRequestId:null;
	  if(parentRequestId!==null&&!uuid(parentRequestId))fail('invalid_input');
	  // Local UI ownership only. A spoken turn can equal the typed draft
	  // verbatim, so comparing text alone cannot decide who may clear it.
	  const preserveDraft=hasOwn(options,'preserveDraft')&&options.preserveDraft;
	  const t=begin();if(fullThreads.has(activeThread))throw new PrivateAssistantError('assistant_thread_full',429);
	  if(failedResultReturns.has(activeThread))fail('context_changed');
	  if(agentRequested&&(!agentAvailable||!canUseTurns()))fail('unavailable');if(scenePageActive||resultPageActive||resultPageLoading)fail('conflict');if(!activeThread||activeThread.library_id!==t.base.library)fail('invalid_input');if(typeof text!=='string'||!text.trim()||byteLength(text)>1024)fail('invalid_input');if(pendingTurn)fail('conflict');sceneRewordRequired=false;const rid=typeof newUUID==='function'?newUUID():null;if(!uuid(rid)||rid===parentRequestId)fail('invalid_input');const searchVersion=agentRequested?2:negotiatedSearchVersion();const memoryOptIn=!agentRequested&&savedMemoryAvailable===true&&canUseTurns(),memoryProbeNonce=savedMemoryProbeNonce,memorySpeechProbeNonce=savedMemorySpeechProbeNonce,memorySpeechAllowedAtSend=memoryOptIn&&savedMemorySpeechAvailable&&capabilities?.reply_speech===true;
	  // Capture the current fresh display cohort before the send clears the result
	  // and reader source. This anchor is independent of reply speech and survives
	  // the voice End action until an explicit new turn or history/scope change.
	  const source=savedMemoryReaderSource,memoryParentReady=stateValue().savedMemoryFollowupReady||stateValue().savedMemoryActionReady;
	  const memoryParent=memoryParentReady&&memoryOptIn&&(savedMemoryFollowupAvailable||savedMemoryActionsAvailable)&&source&&source.result===currentResult&&source.thread_id===activeThread.thread_id&&activeThread.revision===revision&&source.revision===revision&&source.account===t.base.account&&source.library===t.base.library&&source.generation===t.base.generation&&CANONICAL_MEMORY_UUID.test(source.request_id)&&safeInt(source.revision)?{request_id:source.request_id,revision:source.revision}:null;
	  // Keep only explicitly pinned picks across different results. An
	  // ordinary question still needs to confirm the exact same result.
	  const waiting=waitingPicks?.thread===activeThread&&waitingPicks.record.waiting&&earlierPicks&&resultPageAvailable&&
		waitingPicks.record.version===searchVersion?waitingPicks.record:null;
	  const pinned=!!waiting||keepPicks&&canKeepPicks()&&storySelectionEligible(t.base)&&currentResult.version===searchVersion;
	  const planAllowed=hasOwn(options,'storyPlan')&&options.storyPlan&&!agentRequested&&!memoryParent&&searchVersion>=2;
	  const keepSame=pinned||!agentRequested&&canAskWithPicks(text,t.base,searchVersion);
	  const before=waiting?{result:currentResult}:((keepSame||planAllowed&&storySelection.length&&storySelectionEligible(t.base))
		?{result:currentResult,picks:storySelection.slice(),direction:storyDirectionCandidate()?.text??null}:null);
	  storyDirectionInput=null;writeStoryResume(null);invalidateStorySelection();sceneRequestId=null;sceneRankingDigest=null;clearScenePage();clearResultPage();resetReader();readGeneration++;abortHydrations();invalidateHistory();
	  const selectionNonceAtSend=storySelectionNonce;
	  const sent={thread_id:activeThread.thread_id,request_id:rid,expected_revision:revision,text,search_version:searchVersion,...(agentRequested?{agent:true}:{}),...(preserveDraft?{preserveDraft:true}:{})};
	  pendingTurn={...sent,status:'sending'};publish();
	  const memoryActionsOptIn=memoryOptIn&&savedMemoryActionsAvailable===true,memoryActionsProbeNonce=savedMemoryActionsProbeNonce;
	  try{const body={library_id:t.base.library,request_id:rid,expected_revision:sent.expected_revision,text};if(agentRequested)body.accepts=['agent_media_search_v1'];else if(memoryOptIn)body.accepts=memoryActionsOptIn?['saved_memory_cards_v1','saved_memory_actions_v1']:['saved_memory_cards_v1'];if(memoryParent&&memoryOptIn&&(savedMemoryFollowupAvailable||savedMemoryActionsAvailable))body.memory_parent=memoryParent;
		const extraHeaders={};if(searchVersion>=2)extraHeaders['X-PhotoHouse-Search-Version']=String(searchVersion);if(parentRequestId)extraHeaders['X-PhotoHouse-Parent-Request-Id']=parentRequestId;const turnOptions=Object.keys(extraHeaders).length?{extraHeaders}:{};
		let theme;
		if(planAllowed){
		  const key='X-PhotoHouse-Story-Plan';
		  extraHeaders[key]='1';
		  turnOptions.onResponse=response=>{
			const value=response.headers.get(key);
			if(['birthday','trip','growing_up','everyday'].includes(value))theme=value;
		  };
		}
		const v=validateEnvelope(await call(`${threadPath(sent.thread_id)}/turns`,'POST',body,t.base,t.token,turnOptions),sent.thread_id,rid,t.base.library,'POST',memoryOptIn,memoryActionsOptIn,searchVersion);
		if(memoryOptIn&&v.status==='completed'&&!v.recovered&&hasOwn(v.result,'memory_cards')&&memoryProbeNonce!==savedMemoryProbeNonce){pendingTurn={...sent,status:'uncertain'};publish();fail('context_changed');}
		if(memoryActionsOptIn&&v.status==='completed'&&!v.recovered&&hasOwn(v.result,'memory_action')&&memoryActionsProbeNonce!==savedMemoryActionsProbeNonce){pendingTurn={...sent,status:'uncertain'};publish();fail('context_changed');}
		if(v.status==='completed'){
		  const memoryResult=hasOwn(v.result,'memory_cards');
		  const result=memoryResult?v.result:await hydrateResult(v.result,t,{threadId:sent.thread_id,revision:v.revision});
		  assertScope(t);
		  const retain=before&&(keepSame||theme)&&!v.recovered&&pendingTurn?.request_id===rid&&
			activeThread?.thread_id===sent.thread_id&&revision===sent.expected_revision&&v.revision===revision+1&&
			selectionNonceAtSend===storySelectionNonce&&
			result.version===before.result.version&&result.context?.binding===before.result.context.binding&&
			(pinned?earlierPicks&&resultPageAvailable:
			  (resultPageAvailable||before.picks.every(entry=>!entry.origin&&entry.page===1)));
		  activeThread=freeze({...activeThread,revision:v.revision});
		  revision=v.revision;pendingTurn=null;currentResult=result;
		  contextState=memoryResult?'requires_search':resultContextState(result);
		  const nextSource=bindStoryResult(t,sent.thread_id,rid,v.revision,result);
		  let direction=text;
		  // While Jude asks a question, no old item is a match or an
		  // editable pick. Only resume after a reply in this same thread.
		  if(retain&&pinned&&result.kind==='clarification'){
			const refs=waiting?.picks||before.picks.map(p=>({id:p.item.id,page:p.page,origin:p.origin||p.source.request_id}));
			holdPicks(pickRecord(pickSource(t,sent.thread_id,rid,revision,result),refs,{keep:true,waiting:true}));
		  }else if(retain&&waiting&&nextSource&&storySelectionSourceCurrent(t.base)){
			const ticket=readGeneration,nonce=storySelectionNonce;
			const record=pickRecord(nextSource,waiting.picks,{keep:true});
			if(record){
			  writeStoryResume(record);
			  try{await restoreStoryPicks(record,nextSource,t,ticket);}
			  catch(error){
				// The answer already completed. A missing earlier page must
				// never make us retry the search or revive stale metadata.
				assertScope(t);
				if(ticket!==readGeneration||nextSource!==storyResultSource)fail('scope_changed');
				if(nonce===storySelectionNonce)holdPicks(temporary(error)?record:null);
			  }
			}
		  }else if(retain&&result.kind==='results'&&storySelectionSourceCurrent(t.base)){
			const same=canonical(result.context)===canonical(before.result.context)&&canonical(result.items)===canonical(before.result.items);
			if(same||pinned){
			  const picks=same?before.picks:before.picks.map(p=>({...p,origin:p.origin||p.source.request_id}));
			  rebindStoryPicks(picks,nextSource,pinned);
			  if(same)direction=before.direction;
			}
		  }
		  storyDirectionInput=direction===null?null:{text:direction,account:t.base.account,library:t.base.library,
			generation:t.base.generation,thread_id:sent.thread_id,request_id:rid,revision:v.revision};
		  if(!preserveDraft&&draft===text)draft='';
		  if(!v.recovered&&memoryResult)savedMemoryReaderSource={thread_id:sent.thread_id,request_id:rid,revision:v.revision,account:t.base.account,library:t.base.library,generation:t.base.generation,result};
		  if(!v.recovered&&memoryResult&&memorySpeechAllowedAtSend&&memorySpeechProbeNonce===savedMemorySpeechProbeNonce&&savedMemoryAvailable&&savedMemorySpeechAvailable&&capabilities?.reply_speech===true)speechSource={thread_id:sent.thread_id,request_id:rid,revision:v.revision,account:t.base.account,library:t.base.library,generation:t.base.generation,replyBytes:byteLength(result.reply),kind:result.kind,savedMemory:true,search_version:1};
		  else if(!v.recovered&&!memoryResult)speechSource={thread_id:sent.thread_id,request_id:rid,revision:v.revision,account:t.base.account,library:t.base.library,generation:t.base.generation,replyBytes:byteLength(result.reply),kind:result.kind,search_version:result.version>=2?result.version:1};
		  const plan=theme&&nextSource&&result.items.length&&!v.recovered&&storySelectionEligible(t.base)
			?storyPlan(t,nextSource,theme):null;
		  publish();return freeze({...v,result,...(plan?{storyPlan:plan}:{})});
		}
		if(v.status==='failed'||v.status==='interrupted'){if(!draft)draft=text;pendingTurn=null;contextState='requires_search';invalidateStorySelection();publish();return v;}
		pendingTurn={...sent,status:'uncertain'};publish();return v;
	  }catch(e){const safe=safeFailure(e);if(lostScope(safe)||safe.status===401||safe.status===403)throw safe;
		handleFullThread(safe,t,sent);
		if(safe.status===409){pendingTurn={...sent,status:'uncertain'};currentResult=null;contextState='requires_search';invalidateStorySelection();invalidateHistory();publish();throw safe;}pendingTurn={...sent,status:'uncertain'};invalidateStorySelection();publish();throw safe;}}
	async function openMemoryCard(ordinal,validateReader){
	  const t=begin(),source=savedMemoryReaderSource,ready=stateValue(),ticket=readGeneration;
	  if(!Number.isSafeInteger(ordinal)||ordinal<0||typeof validateReader!=='function'||openingMemoryCard||!ready.savedMemoryReaderReady||!source||source.result!==currentResult||!Array.isArray(source.result.memory_cards)||ordinal>=source.result.memory_cards.length)fail('invalid_input');
	  if(pendingTurn||pendingCreation)fail('conflict');
	  const card=source.result.memory_cards[ordinal];if(!card||!['story','memoir'].includes(card.kind)||!uuid(card.id)||!(/^[1-9][0-9]{0,18}$/.test(card.revision)))badReply();
	  openingMemoryCard=true;publish();
	  try{
		const query=new URLSearchParams({library_id:t.base.library,expected_revision:String(source.revision)});
		const raw=await call(`${threadPath(source.thread_id)}/requests/${encodeURIComponent(source.request_id)}/memory-cards/${ordinal}?${query}`,'GET',undefined,t.base,t.token,{maxJsonBytes:1024*1024});
		assertRead(t,ticket);
		if(savedMemoryReaderSource!==source||currentResult!==source.result||activeThread?.thread_id!==source.thread_id||revision!==source.revision||source.account!==t.base.account||source.library!==t.base.library||source.generation!==t.base.generation||!savedMemoryReaderAvailable||!savedMemoryAvailable)fail('scope_changed');
		if(!exactKeys(raw,['version','kind','reader'])||raw.version!==1||raw.kind!==card.kind||!isObject(raw.reader)||raw.reader.id!==card.id||raw.reader.revision!==card.revision)badReply();
		let size;try{size=new TextEncoder().encode(JSON.stringify(raw.reader)).length;}catch(_){badReply();}
		if(size>1024*1024||validateReader(card.kind,raw.reader)!==true)badReply();
		return freeze({kind:card.kind,reader:raw.reader,ordinal,card});
	  }finally{openingMemoryCard=false;publish();}
	}
	async function speakReply({signal}={}){
	  const t=begin(),source=speechSource;
	  if(scenePageActive||scenePageLoading||capabilities?.reply_speech!==true||!source||source.kind==='open'||!activeThread||source.thread_id!==activeThread.thread_id||source.revision!==revision||source.account!==t.base.account||source.library!==t.base.library||source.generation!==t.base.generation||pendingTurn||pendingCreation||
		(source.savedMemory&&(!savedMemoryAvailable||!savedMemorySpeechAvailable)))fail('invalid_input');
	  if(source.replyBytes>600)fail('invalid_input');
	  const speechId=typeof newUUID==='function'?newUUID():null;if(!uuid(speechId)||speechId===source.request_id)fail('invalid_input');
	  const audioController=new AbortController(),entry={controller:audioController,source},abort=()=>audioController.abort();
	  if(signal?.aborted)audioController.abort();else signal?.addEventListener('abort',abort,{once:true});
	  speechControllers.add(entry);
	  try{
		if(audioController.signal.aborted)fail('aborted');
		let responseValidated=false;
		const raw=await call(`${threadPath(source.thread_id)}/requests/${encodeURIComponent(source.request_id)}/speech`, 'POST',
		  {library_id:t.base.library,expected_revision:source.revision},t.base,t.token,{
			responseType:'blob',signal:audioController.signal,
			extraHeaders:{'X-PhotoHouse-Request-Id':speechId,'X-PhotoHouse-Parent-Request-Id':source.request_id,...(source.search_version>=2&&!source.savedMemory?{'X-PhotoHouse-Search-Version':String(source.search_version)}:{})},
			onResponse:response=>{
			  const headers=response?.headers;
			  if(!headers||typeof headers.get!=='function')return;
			  const cache=(headers.get('Cache-Control')||'').split(',').map(x=>x.trim().toLowerCase());
			  const encoding=headers.get('Content-Encoding');
			  const mime=(headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
			  responseValidated=response.ok===true&&response.status===200&&headers.get('X-PhotoHouse-Request-Id')===speechId&&
				headers.get('X-PhotoHouse-Tracking')==='enabled'&&headers.get('X-PhotoHouse-Receipt-Status')==='succeeded'&&
				mime==='audio/wav'&&cache.includes('no-store')&&(!encoding||encoding.trim().toLowerCase()==='identity');
			}
		  });
		assertScope(t);
		if(audioController.signal.aborted)fail('aborted');
		if(speechSource!==source||activeThread?.thread_id!==source.thread_id||revision!==source.revision||
		  (source.savedMemory&&(!savedMemoryAvailable||!savedMemorySpeechAvailable)))fail('scope_changed');
		if(!responseValidated)badReply();
		const audio=await validateSpeechBlob(raw);
		// Blob parsing is asynchronous; revoke bytes if Pause, scope change, or a
		// newer turn/capability probe occurred while the response was validated.
		assertScope(t);
		if(audioController.signal.aborted)fail('aborted');
		if(speechSource!==source||activeThread?.thread_id!==source.thread_id||revision!==source.revision||
		  (source.savedMemory&&(!savedMemoryAvailable||!savedMemorySpeechAvailable)))fail('scope_changed');
		return audio;
	  }finally{signal?.removeEventListener('abort',abort);speechControllers.delete(entry);}
	}
	async function speakMemoryOpening(ordinal,{signal}={}){
	  const t=begin(),source=savedMemoryReaderSource,ready=stateValue();
	  if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>=MAX_MEMORY_CARDS||!ready.savedMemoryReadingReady||!source||source.result!==currentResult||!Array.isArray(source.result.memory_cards)||ordinal>=source.result.memory_cards.length||openingMemorySpeechOrdinal!==null||segmentMemorySpeechOrdinal!==null)fail('invalid_input');
	  if(pendingTurn||pendingCreation||openingMemoryCard)fail('conflict');
	  const card=source.result.memory_cards[ordinal];if(!card||!['story','memoir'].includes(card.kind)||!CANONICAL_MEMORY_UUID.test(card.id))badReply();
	  const probeNonce=savedMemoryReadingProbeNonce, speechId=typeof newUUID==='function'?newUUID():null;
	  if(!uuid(speechId)||speechId===source.request_id)fail('invalid_input');
	  const audioController=new AbortController(),entry={controller:audioController,source:{...source,savedMemory:true,savedMemoryOpening:true}},abort=()=>audioController.abort();
	  if(signal?.aborted)audioController.abort();else signal?.addEventListener('abort',abort,{once:true});
	  openingMemorySpeechOrdinal=ordinal;openingMemorySpeechEntry=entry;speechControllers.add(entry);publish();
	  const current=()=>savedMemoryReaderSource===source&&currentResult===source.result&&activeThread?.thread_id===source.thread_id&&activeThread?.revision===source.revision&&revision===source.revision&&source.account===t.base.account&&source.library===t.base.library&&source.generation===t.base.generation&&savedMemoryAvailable&&savedMemorySpeechAvailable&&savedMemoryReadingAvailable&&probeNonce===savedMemoryReadingProbeNonce&&!pendingTurn&&!pendingCreation&&!openingMemoryCard;
	  try{
		if(audioController.signal.aborted)fail('aborted');
		let responseValidated=false;
		const raw=await call(`${threadPath(source.thread_id)}/requests/${encodeURIComponent(source.request_id)}/memory-cards/${ordinal}/speech`,'POST',
		  {library_id:t.base.library,expected_revision:source.revision},t.base,t.token,{
			responseType:'blob',signal:audioController.signal,
			extraHeaders:{'X-PhotoHouse-Request-Id':speechId,'X-PhotoHouse-Parent-Request-Id':source.request_id},
			onResponse:response=>{
			  const headers=response?.headers;if(!headers||typeof headers.get!=='function')return;
			  const cache=(headers.get('Cache-Control')||'').split(',').map(x=>x.trim().toLowerCase()),encoding=headers.get('Content-Encoding'),mime=(headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
			  responseValidated=response.ok===true&&response.status===200&&headers.get('X-PhotoHouse-Request-Id')===speechId&&headers.get('X-PhotoHouse-Tracking')==='enabled'&&headers.get('X-PhotoHouse-Receipt-Status')==='succeeded'&&mime==='audio/wav'&&cache.includes('no-store')&&(!encoding||encoding.trim().toLowerCase()==='identity');
			}
		  });
		assertScope(t);if(audioController.signal.aborted)fail('aborted');if(!current())fail('scope_changed');if(!responseValidated)badReply();
		const audio=await validateSpeechBlob(raw);
		assertScope(t);if(audioController.signal.aborted)fail('aborted');if(!current())fail('scope_changed');return audio;
	  }finally{signal?.removeEventListener('abort',abort);speechControllers.delete(entry);if(openingMemorySpeechEntry===entry){openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;publish();}}
	}
	async function speakMemorySegment(ordinal,segment,{signal,expectedSegmentCount=null}={}){
	  const t=begin(),source=savedMemoryReaderSource,ready=stateValue();
	  if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>=MAX_MEMORY_CARDS||!Number.isSafeInteger(segment)||segment<0||segment>127||
		!ready.savedMemorySegmentReadingReady||!source||source.result!==currentResult||!Array.isArray(source.result.memory_cards)||ordinal>=source.result.memory_cards.length||
		openingMemorySpeechOrdinal!==null||segmentMemorySpeechOrdinal!==null||openingMemoryCard||pendingTurn||pendingCreation)fail('invalid_input');
	  if(segment===0){if(expectedSegmentCount!==null)fail('invalid_input');}
	  else if(!Number.isSafeInteger(expectedSegmentCount)||expectedSegmentCount<1||expectedSegmentCount>128||expectedSegmentCount<=segment)fail('invalid_input');
	  const card=source.result.memory_cards[ordinal];if(!card||!['story','memoir'].includes(card.kind)||!CANONICAL_MEMORY_UUID.test(card.id))badReply();
	  const probeNonce=savedMemorySegmentReadingProbeNonce,speechId=typeof newUUID==='function'?newUUID():null;
	  if(!uuid(speechId)||speechId===source.request_id)fail('invalid_input');
	  const audioController=new AbortController(),entry={controller:audioController,source:{...source,savedMemory:true,savedMemorySegment:true,segment}},abort=()=>audioController.abort();
	  if(signal?.aborted)audioController.abort();else signal?.addEventListener('abort',abort,{once:true});
	  segmentMemorySpeechOrdinal=ordinal;segmentMemorySpeechIndex=segment;segmentMemorySpeechEntry=entry;speechControllers.add(entry);publish();
	  const current=()=>savedMemoryReaderSource===source&&currentResult===source.result&&activeThread?.thread_id===source.thread_id&&activeThread?.revision===source.revision&&revision===source.revision&&source.account===t.base.account&&source.library===t.base.library&&source.generation===t.base.generation&&savedMemoryAvailable&&savedMemorySpeechAvailable&&savedMemorySegmentReadingAvailable&&probeNonce===savedMemorySegmentReadingProbeNonce&&!pendingTurn&&!pendingCreation&&!openingMemoryCard;
	  try{
		if(audioController.signal.aborted)fail('aborted');
		let responseValidated=false,responseCount=null;
		const raw=await call(`${threadPath(source.thread_id)}/requests/${encodeURIComponent(source.request_id)}/memory-cards/${ordinal}/segments/${segment}/speech`,'POST',
		  {library_id:t.base.library,expected_revision:source.revision},t.base,t.token,{
			responseType:'blob',signal:audioController.signal,
			extraHeaders:{'X-PhotoHouse-Request-Id':speechId,'X-PhotoHouse-Parent-Request-Id':source.request_id},
			onResponse:response=>{
			  const headers=response?.headers;if(!headers||typeof headers.get!=='function')return;
			  const cache=(headers.get('Cache-Control')||'').split(',').map(x=>x.trim().toLowerCase()),encoding=headers.get('Content-Encoding'),mime=(headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();
			  const segmentHeader=headers.get('X-PhotoHouse-Reading-Segment'),countHeader=headers.get('X-PhotoHouse-Reading-Segment-Count');
			  const canonical=(value,min,max)=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)>=min&&Number(value)<=max&&String(Number(value))===value;
			  if(canonical(segmentHeader,0,127)&&Number(segmentHeader)===segment&&canonical(countHeader,1,128)&&Number(countHeader)>segment){responseCount=Number(countHeader);responseValidated=true;}
			  responseValidated=responseValidated&&response.ok===true&&response.status===200&&headers.get('X-PhotoHouse-Request-Id')===speechId&&headers.get('X-PhotoHouse-Tracking')==='enabled'&&headers.get('X-PhotoHouse-Playback-Tracking')==='enabled'&&headers.get('X-PhotoHouse-Receipt-Status')==='succeeded'&&mime==='audio/wav'&&cache.includes('no-store')&&(!encoding||encoding.trim().toLowerCase()==='identity');
			}
		  });
		assertScope(t);if(audioController.signal.aborted)fail('aborted');if(!current())fail('scope_changed');if(!responseValidated||responseCount===null||expectedSegmentCount!==null&&responseCount!==expectedSegmentCount)badReply();
		const audio=await validateSpeechBlob(raw);
		assertScope(t);if(audioController.signal.aborted)fail('aborted');if(!current())fail('scope_changed');return freeze({audio,segmentCount:responseCount});
	  }finally{signal?.removeEventListener('abort',abort);speechControllers.delete(entry);if(segmentMemorySpeechEntry===entry){segmentMemorySpeechEntry=null;segmentMemorySpeechOrdinal=null;segmentMemorySpeechIndex=null;publish();}}
	}
	async function deleteThread(id=activeThread?.thread_id){if(!uuid(id))fail('invalid_input');const t=begin();const item=id===activeThread?.thread_id?activeThread:threads.find(x=>x.thread_id===id);if(!item)fail('invalid_input');if(pendingTurn?.thread_id===id)fail('conflict');if(activeThread?.thread_id===id){storyDirectionInput=null;resetReader();}const raw=await call(threadPath(id),'DELETE',{library_id:t.base.library,expected_revision:item.revision},t.base,t.token);if(!isObject(raw)||raw.deleted!==true||raw.thread_id!==id)badReply();readGeneration++;historyNonce++;historyLoading=false;if(activeThread?.thread_id===id){writeStoryResume(null);invalidateStorySelection();clearScenePage();clearResultPage();abortHydrations();clearHistory();activeThread=null;revision=0;currentResult=null;contextState='unavailable';sceneRewordRequired=false;}threads=threads.filter(x=>x.thread_id!==id);publish();return freeze({thread_id:id,deleted:true});}
	function acceptPreferences(t,next){
	  assertScope(t);
	  if(preferences&&next.revision<=preferences.revision){
		if(next.revision<preferences.revision)fail('conflict');
		if(Object.keys(PREFS).some(key=>next[key]!==preferences[key]))badReply();
		return preferences;
	  }
	  preferences=next;
	  publish();
	  return next;
	}
	async function readPreferences(){
	  const t=begin(),path=`${BASE}/preferences?${new URLSearchParams({library_id:t.base.library})}`;
	  return acceptPreferences(t,validatePrefs(await call(path,'GET',undefined,t.base,t.token)));
	}
	async function writePreferences(changes,expectedRevision){
	  const t=begin(),reset=changes===null;
	  if(expectedRevision!==undefined&&!safeInt(expectedRevision))fail('invalid_input');
	  if(!preferences)await readPreferences();
	  assertScope(t);
	  const current=preferences;
	  if(expectedRevision!==undefined&&current.revision!==expectedRevision)fail('conflict');
	  const body={library_id:t.base.library,expected_revision:current.revision,...changes};
	  const path=`${BASE}/preferences${reset?'/reset':''}`;
	  const next=validatePrefs(await call(path,reset?'POST':'PUT',body,t.base,t.token));
	  const expected=reset?{locale:null,reply_length:null,voice_pace:null}:{...current,...changes};
	  if(next.revision!==current.revision+1||Object.keys(PREFS).some(key=>next[key]!==expected[key]))badReply();
	  return acceptPreferences(t,next);
	}
	async function updatePreferences(changes,{expectedRevision}={}){
	  if(!isObject(changes))fail('invalid_input');
	  const updates={...changes},keys=Reflect.ownKeys(updates);
	  if(!keys.length||keys.some(key=>!hasOwn(PREFS,key)||!PREFS[key].includes(updates[key])))fail('invalid_input');
	  return writePreferences(updates,expectedRevision);
	}
	async function resetPreferences({expectedRevision}={}){
	  return writePreferences(null,expectedRevision);
	}
	function close(){if(closed)return;closed=true;resetThreadPages();invalidateStorySelection();sceneProbeNonce++;scenePageProbeNonce++;resultPageProbeNonce++;sceneAvailable=false;scenePageAvailable=false;resultPageAvailable=false;agentProbeNonce++;agentAvailable=false;sceneRequestId=null;sceneRankingDigest=null;clearScenePage();clearResultPage();sceneDraft='';sceneRewordRequired=false;instance++;for(const c of controllers)c.abort();controllers.clear();abortHydrations();readGeneration++;cancelMemoryProbes();savedMemorySegmentReadingProbeNonce++;savedMemoryActionsProbeNonce++;savedMemoryAvailable=false;savedMemorySpeechAvailable=false;savedMemoryReaderAvailable=false;savedMemoryFollowupAvailable=false;savedMemoryReadingAvailable=false;savedMemorySegmentReadingAvailable=false;savedMemoryActionsAvailable=false;savedMemoryReaderSource=null;openingMemoryCard=false;openingMemorySpeechOrdinal=null;openingMemorySpeechEntry=null;resetMemorySegmentSpeech();clearHistory();clearSpeechSource();capabilities=null;questionSearch=false;recallAvailable=false;vectorRecall=false;threads=[];activeThread=null;draft='';pendingTurn=null;pendingCreation=null;preferences=null;revision=0;currentResult=null;contextState='unavailable';storyDirectionInput=null;publish();}
	return freeze({state,matchesThreadQuery,dismissSuggestions,retryPicks,canAskWithPicks,setKeepPicks,reviewStory,setDraft,setSceneDraft,sendScene,sceneCapabilities:sceneCapabilitiesRead,scenePageCapabilities:scenePageCapabilitiesRead,scenePage:scenePageRead,returnSceneResults,resultPageCapabilities:resultPageCapabilitiesRead,resultPage:resultPageRead,returnResults,capabilities:capabilitiesRead,agentCapabilities:agentCapabilitiesRead,savedMemoryCapabilities:savedMemoryCapabilitiesRead,savedMemoryActionsCapabilities:savedMemoryActionsCapabilitiesRead,savedMemorySpeechCapabilities:savedMemorySpeechCapabilitiesRead,savedMemoryReaderCapabilities:savedMemoryReaderCapabilitiesRead,savedMemoryFollowupCapabilities:savedMemoryFollowupCapabilitiesRead,savedMemoryReadingCapabilities:savedMemoryReadingCapabilitiesRead,savedMemorySegmentReadingCapabilities:savedMemorySegmentReadingCapabilitiesRead,toggleStoryItem,moveStoryItem,reviewOrder,clearStorySelection,prepareStorySelection,previewStoryPick,storyDirectionCandidate,openMemoryCard,list,create,reconcileCreation,read,older,send,speakReply,speakMemoryOpening,speakMemorySegment,discardSpeechSource,recover,discardPendingReply,abandonPending,delete:deleteThread,readPreferences,updatePreferences,resetPreferences,close});
  }
  return freeze({createController,recallIntent,uploadOverviewIntent,topicTooLong,PrivateAssistantError,validateThread,validateExchange,validateCapabilities,validateSavedMemoryFollowupCapabilities,validateSavedMemoryActionCapabilities,validateHistoryPage,validatePrefs,validateEnvelope,validateResult,validateSceneCapabilities,safeJson,uuid,validUtc,isResultCountQuestion,resultSetQuestion,videoQuestion,sideQuestion,matchResultNumber,isResultDateQuestion,hasDateAnswer,resultVideoTime,selectionDates,selectionVideoTime,preferenceIntent});
});
