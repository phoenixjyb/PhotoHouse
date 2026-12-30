'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const $jude = suffix => $('assistant-' + suffix);
  const onClick = (target, callback) => target.addEventListener('click', callback);
  const el = tag => document.createElement(tag);
  // A link is held only for this page. Once a session is known, bind it to that account.
  let receivedInvite=readRegistrationInvite(),familyWelcome=null,acceptingInvitation=false;
  function readRegistrationInvite() {
	const fragment=location.hash;
	if(!fragment.startsWith('#invite'))return null;
	history.replaceState(history.state,'',location.pathname+location.search);
	const match=/^#invite=([a-f0-9]{8}(?:-[a-f0-9]{8}){3})$/.exec(fragment);
	return match?{code:match[1],account:null,notice:''}:null;
  }
  const state = {language:history.state?.phLanguage==='en'?'en':'zh', mode:'login', generation:0, controllers:new Set(), profile:null,
	csrf:null, library:null, catalogue:null, sessionCheckFailed:false, viewerGeneration:0, page:1, busy:false, locked:false, invite:null, memberPage:1, memberGeneration:0, memberTotal:0, total:0, videoRetryTimer:null, videoController:null,captionController:null};
  let storyWorkspace, memoryCommunity, memoryGroups, oralHistory;
  let privateCreationWait=null,recallWait=null;
  let chat=null,chatBusy=false,privateAssistantOperation=0,privateCreationRetryId=null,assistantMemoryActionTarget=null,privateSceneRenderedPage=null,privateResultRenderedPage=null;
  let privateMemorySpeechScope='',privateMemorySpeechEnabled=false;
  let galleryItems=[];
  let videoMomentsScope=null;
  const deferredScripts=new Map();

  function afterGalleryPaint(callback){
	requestAnimationFrame(()=>requestAnimationFrame(callback));
  }
  function loadPanelScript(name){
	if(deferredScripts.has(name))return deferredScripts.get(name);
	const source=$('deferred-ui-scripts')?.content.querySelector(`script[data-module="${name}"]`);
	if(!source)return Promise.reject(new Error('Missing panel script'));
	const script=el('script');
	const loading=new Promise((resolve,reject)=>{
	  script.addEventListener('load',resolve,{once:true});
	  script.addEventListener('error',()=>{
		script.remove();deferredScripts.delete(name);reject(new Error('Panel script unavailable'));
	  },{once:true});
	  script.src=source.getAttribute('src');
	  document.head.append(script);
	});
	deferredScripts.set(name,loading);
	return loading;
  }
  let assistantRestoreGate=null,assistantNeedsRestore=false,assistantPendingFocus=null;
  let assistantHeaderEpoch=null;
  let localeAssistantResume=null,localeAssistantResumeOwner=null,assistantTextEditRevision=0;
  let suspendedQuestion=null,questionTimer=null;
  let assistantStoryLegacy=null,assistantStoryHandoff=null,assistantStoryTarget=null,assistantStorySerial=0,assistantStoryNotice='';
  const assistantAsrErrorStatuses=Object.freeze({speech_no_input:422,speech_busy:503,speech_timeout:504,speech_invalid_response:502,speech_unavailable:503});
  const jude={context:null,binding:null,busy:false,items:[],turnTrail:[],turnTrailSerial:0,turnTrailHasNewer:false,voicePendingText:null,voicePendingStatusKey:'assistantVoiceWorking',controller:null,transcriptionController:null,transcriptionAttempt:null,speechController:null,speechPlaybackReceipt:null,manualPlayback:null,voicePlayback:null,activePlayback:null,memoryOpeningPlayback:null,memorySegmentPlayback:null,voiceReading:null,speech:false,transcribe:false,capture:null,captureAttempt:null,captureStarting:false,releaseRequested:false,cancelRequested:false,pressPointerId:null,ignoreMicClick:false,transcribing:false,transcriptRequestId:null,pendingTranscriptRequestId:null,transcriptReviewBinding:null,transcriptReviewPending:false,transcriptLanguage:null,turnRequestId:null,turnReceipt:null,receipt:null,pendingTurn:null,turnAttempt:null,voiceSession:{generation:0,phase:'idle',binding:null,reason:null,resultPage:null}};
  let assistantFocusRevision=0;
  let assistantVoiceTiming=null;
  let assistantVoiceTimingPhase=null,assistantVoiceTimingOperation=0,assistantVoiceTimingGeneration=-1,assistantVoiceTimingRendered=null;
  const assistantRecoveryKey='photohouse.assistant.turn-recovery.v1',assistantRecoveryMaxChars=512;
  const assistantStoryResumeKey='photohouse.assistant.story-selection.v1',assistantStoryResumeMaxChars=4096;
  // Only an explicit reader action can write the one short-lived marker.
  // Logout and library changes must clear it even before the reader loads.
  const bookmarkKey='photohouse.story.place.v1';
  const readerBookmark={
    read(){try{return sessionStorage.getItem(bookmarkKey);}catch{return null;}},
    write:value=>sessionStorage.setItem(bookmarkKey,value),
    clear(){try{sessionStorage.removeItem(bookmarkKey);}catch{}}
  };
  // Each message keeps the English and Chinese wording together.
  const words = {
	"accept":["Accept invitation","接受邀请"],
	"accepted":["Invitation accepted.","已接受邀请。"],
	"addStory":["Add your memory","写下这段回忆"],
	"aiAndLegacy":["AI descriptions and earlier caption edits","AI 描述与早期编辑的描述"],
	"aiDescriptions":["AI descriptions","AI 描述"],
	"albumChanged":["Album changed. Close this editor and reopen the current version before editing.","相册已更改，请关闭编辑器并打开最新版本后再编辑。"],
	"albumChooseMore":["Choose more photos and videos","选择更多照片或视频"],
	"albumDescription":["Description","描述"],
	"albumEmpty":["Empty album","空相册"],
	"albumNeedsReview":["Some earlier selections are no longer available. Saving will remove unavailable entries.","部分原选项已不可访问，保存将移除这些选项。"],
	"albumPrivacy":["Saved in this library, not automatically published to TV.","保存在本家庭库，不会自动发布到电视。"],
	"albumSaved":["Album saved.","相册已保存。"],
	"albumSelectedMedia":["Selected photos and videos","已选照片和视频"],
	"albumTheme":["Theme","主题"],
	"albumTitle":["Album title","相册标题"],
	"albumTitleZh":["Chinese title (optional)","中文标题（可选）"],
	"albumUncertain":["Save not confirmed. Retry this same save or close and review the saved albums.","尚未确认保存成功。请重试同一次保存，或关闭并核对已保存相册。"],
	"albums":["Family albums","家庭主题相册"],
	"albumsCount":["album links","个相册关联"],
	"allDescriptions":["Stories, accepted tags and AI descriptions","故事、已接受标签与 AI 描述"],
	"anniversaryEmpty":["No photos or videos with this recorded capture date in earlier years.","没有记录为往年这一天拍摄的照片或视频。"],
	"anniversaryEmptyPage":["No memories on this page.","此页暂无回忆。"],
	"anniversarySummary":["Captured on this date in earlier years · Page {page} of {pages}","往年这一天拍摄 · 第 {page} / {pages} 页"],
	"anniversaryTitle":["On this day","往年今日"],
	"anniversaryUnavailable":["These memories couldn’t load. Close and reopen this section to try again.","暂时无法加载这些回忆。请收起后重新打开。"],
	"annotationAcceptedTags":["Accepted tags","已接受标签"],
	"annotationAddTitle":["Add a note","添加留言"],
	"annotationAudio":["Add a WAV recording (up to 2 MiB)","添加 WAV 录音（最大 2 MiB）"],
	"annotationAudioError":["Recording could not be saved. Please check it and retry.","录音未能保存，请检查后重试。"],
	"annotationAudioSave":["Save recording","保存录音"],
	"annotationAudioSuccess":["Recording saved.","录音已保存。"],
	"annotationAudioTooLarge":["Choose a WAV file no larger than 2 MiB.","请选择不超过 2 MiB 的 WAV 文件。"],
	"annotationCaptureError":["Microphone recording is unavailable. You can choose a WAV file instead.","无法使用麦克风录音，可以选择 WAV 文件。"],
	"annotationConsent":["I agree to local processing for a transcript and suggestions","我同意在本地处理，以生成转录和建议"],
	"annotationConsentRequired":["Agree to local processing to save a recording.","保存录音前请同意本地处理。"],
	"annotationConsentShort":["Local processing consent","同意本地处理"],
	"annotationDelete":["Delete note","删除留言"],
	"annotationDeleteConfirm":["Delete this original note or recording and its suggestions from the active library? Existing backups may still contain a copy.","从当前相册库删除这条原始留言或录音及其建议？现有备份中可能仍有副本。"],
	"annotationDeleteError":["Deletion could not be confirmed. Refresh this photo before trying again.","暂时无法确认删除结果，请刷新此照片后重试。"],
	"annotationDeleted":["Note deleted.","留言已删除。"],
	"annotationDerivationFailed":["Original saved. Local processing did not finish.","原始内容已保存，本地处理未完成。"],
	"annotationEmpty":["No notes yet.","暂无留言。"],
	"annotationFolder":["This upload · all items","此上传中的所有项目"],
	"annotationHeld":["Original saved. Local processing was not requested.","原始内容已保存，未申请本地处理。"],
	"annotationIntakeClosed":["New family notes are not available yet.","暂时无法添加新的家庭留言。"],
	"annotationItem":["This item only","仅此项目"],
	"annotationLanguage":["Language","语言"],
	"annotationLanguageEn":["English","英语"],
	"annotationLanguageMixed":["Mixed","中英混合"],
	"annotationLanguageUnknown":["Unknown","未知"],
	"annotationLanguageZh":["Chinese","中文"],
	"annotationListTitle":["Saved notes","已保存的留言"],
	"annotationMore":["More notes","更多留言"],
	"annotationNoRecordings":["No recording selected.","未选择录音。"],
	"annotationOriginal":["Original note","原始留言"],
	"annotationOriginalAudio":["Original recording","原始录音"],
	"annotationOriginalHelp":["Your original text or recording stays visible with any transcript or polished suggestion.","原始文字或录音会保留，并与转录文本或润色建议一同显示。"],
	"annotationPolished":["Polished suggestion","润色建议"],
	"annotationProcessing":["Original saved. Local processing is underway.","原始内容已保存，正在本地处理。"],
	"annotationQueued":["Original saved. Local processing is pending.","原始内容已保存，等待本地处理。"],
	"annotationReady":["Recording ready. Save it to this batch or item.","录音已就绪，可以保存到此批次或项目。"],
	"annotationRecord":["Record with microphone","使用麦克风录音"],
	"annotationRecording":["Recording… up to 60 seconds","正在录音，最长 60 秒"],
	"annotationSave":["Save note","保存留言"],
	"annotationSaveUncertain":["Save could not be confirmed. Your note is kept; retry to confirm the same save.","暂时无法确认保存结果。留言已保留；重试将确认同一次保存。"],
	"annotationSaved":["Note saved.","留言已保存。"],
	"annotationSaving":["Saving…","正在保存…"],
	"annotationScope":["Where should this note appear?","这条留言显示在哪里？"],
	"annotationScopeHelp":["Choose all items in this upload or only the item shown here.","选择应用于此次上传的所有项目，或仅应用于当前项目。"],
	"annotationStop":["Stop recording","结束录音"],
	"annotationTextLabel":["Write a note","写一条留言"],
	"annotationTextTooLarge":["Keep the note within 16 KiB of text.","留言文字请勿超过 16 KiB。"],
	"annotationTitle":["Family notes","家庭留言"],
	"annotationTranscript":["Transcript","转录文本"],
	"annotationUnavailable":["Notes are unavailable for this upload.","暂时无法查看此上传的留言。"],
	"anotherInvite":["Have an invitation to another library?","收到另一个相册库的邀请码？"],
	"applyFilter":["Apply","应用"],
	"approveUpload":["Approve upload","批准上传"],
	"approveUploadHelp":["Approving will assign this upload to","批准后，这一项将加入"],
	"approveVisibility":["It will become visible to this library’s members according to their existing access.","按照现有权限，它将对本家庭库成员可见。"],
	"approved":["Approved","已批准"],
	"archiveAlbum":["Put away","收起"],
	"archivedAlbums":["Albums put away","已收起的相册"],
	"archivedHelp":["Albums this library has put away. Nothing was deleted, so any of them can be brought back.","本家庭库收起的相册。照片和相册都没有删除，随时可以恢复。"],
	"assetsCount":["photos","张照片"],
	"assignFaces":["Review face assignments · Owner","查看人脸归属 · 主人"],
	"assignHelp":["Choose an existing person for one face. No automatic propagation or new person is created.","为一张人脸选择已保存的人物。不会自动传播标签或创建新人物。"],
	"assignmentChooseHelp":["Select a person, then review the face and press Confirm assignment.","选择人物后，请核对人脸并点击“确认归属”。"],
	"assignmentConflict":["The face or person changed, or face processing is active. Refresh and review before trying again.","人脸或人物已更改，或人脸处理正在进行。请刷新并重新确认。"],
	"assignmentFailed":["Save not confirmed. Refresh and review this face before trying again.","尚未确认保存成功，请刷新并核对此人脸后再试。"],
	"assignmentRestricted":["This saved person cannot be assigned yet: their library ownership needs review. No changes were made.","此人物暂不能分配：需先确认其家庭库归属。未作任何更改。"],
	"assignmentReview":["Assign this face to","将这张人脸分配给"],
	"assignmentSaved":["Assignment saved. Other faces were not changed.","已保存归属，其他人脸未更改。"],
	"assignmentUnavailable":["This assignment needs a separate ownership review.","此归属需要另行确认权限。"],
	"assistantAgentSend":["Ask Jude","小贾查找"],
	"assistantAlbumOpen":["Make an album from selection","用所选画面创建相册"],
	"assistantAlbumUnavailable":["The album editor could not open. Check your library access and try again.","暂时无法打开相册编辑器。请检查相册库权限后重试。"],
	"assistantAsrAwaitingReceipt":["Sending the recording and waiting for recognition. You can check its server receipt.","正在发送录音并等待识别结果；可查询服务器回执。"],
	"assistantAsrBusy":["Speech recognition is busy. Voice search is paused; your typed text is unchanged. Try recording again shortly.","语音识别正忙，语音查找已暂停；已输入的文字未更改。请稍后重新录音。"],
	"assistantAsrBusyManual":["Speech recognition is busy. Nothing was added to your request. Try recording again shortly.","语音识别正忙，未添加任何请求文字。请稍后重新录音。"],
	"assistantAsrInvalid":["Speech recognition returned an unreadable result. Voice search is paused; your typed text is unchanged. Record again when ready.","语音识别返回了无法读取的结果，语音查找已暂停；已输入的文字未更改。请重新录音。"],
	"assistantAsrInvalidManual":["Speech recognition returned an unreadable result. Nothing was added to your request. Record again when ready.","语音识别返回了无法读取的结果，未添加任何请求文字。请重新录音。"],
	"assistantAsrNoInput":["No words were recognized. Voice search is paused; your typed text is unchanged. Record again when ready.","没有识别到内容，语音查找已暂停；已输入的文字未更改。准备好后可以重新录音。"],
	"assistantAsrNoInputManual":["No words were recognized. Nothing was added to your request. Record again when ready.","没有识别到内容，未添加任何请求文字。准备好后可以重新录音。"],
	"assistantAsrReceiptRecovered":["Receipt confirmed. Stopped waiting for the original response; microphone off. Record again or type your request. Nothing was resent.","已确认这次录音的处理状态；已停止等待原响应，麦克风已关闭。请重新录音或输入文字，不会自动重发。"],
	"assistantAsrReceiptTranscriptReady":["Recovered the recognized text from the server receipt. Review it, choose “Use transcript,” then send it yourself.","已从服务器回执恢复识别文本。请检查后选择“放入搜索框”，再手动发送。"],
	"assistantAsrTimeout":["Speech recognition took too long. Voice search is paused; your typed text is unchanged. Record again when ready.","语音识别超时，语音查找已暂停；已输入的文字未更改。准备好后可以重新录音。"],
	"assistantAsrTimeoutManual":["Speech recognition took too long. Nothing was added to your request. Record again when ready.","语音识别超时，未添加任何请求文字。准备好后可以重新录音。"],
	"assistantAsrUnavailable":["Speech recognition is unavailable. Voice search is paused; your typed text is unchanged. Try again later.","语音识别暂时不可用，语音查找已暂停；已输入的文字未更改。请稍后重试。"],
	"assistantAsrUnavailableManual":["Speech recognition is unavailable. Nothing was added to your request. Try again later.","语音识别暂时不可用，未添加任何请求文字。请稍后重试。"],
	"assistantCancel":["Stop waiting","停止等待"],
	"assistantCancelled":["Request canceled.","已取消请求。"],
	"assistantCapabilitiesRetry":["Jude couldn’t load. Return and reopen Jude to try again.","暂时无法打开小贾。请返回，再打开小贾重试。"],
	"assistantCaptureError":["The microphone could not be started. Check permission and try again.","无法启动麦克风，请检查权限后重试。"],
	"assistantCaptureNotStarted":["Recording has not started. Hold to talk again.","录音尚未开始，请再次按住说话。"],
	"assistantCaptureStarting":["Opening the microphone…","正在打开麦克风…"],
	"assistantClear":["Clear","清空"],
	"assistantComposerPlaceholder":["Tell Jude what you’re looking for…","告诉小贾，你想找什么…"],
	"assistantConflict":["The library changed. Clear this search and try again.","相册库信息已更新，请清空后重新查找。"],
	"assistantContinueDraft":["Continue draft","继续编辑草稿"],
	"assistantContinueMemorySegment":["Continue segment {segment}/{count}","继续第 {segment}/{count} 段"],
	"assistantConversationWelcomeText":["Start a private conversation, then type a request or start voice. Voice runs only in this foreground page; Pause or End turns the microphone off.","开始一个私密对话，然后输入问题或开启语音。语音只在本页前台运行；暂停或结束后麦克风关闭。"],
	"assistantConversationWelcomeTitle":["Talk with Jude","和小贾开始对话"],
	"assistantDenied":["Your access could not be confirmed. Sign in again or contact the library owner.","无法确认你的访问权限，请重新登录或联系相册主人。"],
	"assistantDiscardTranscript":["Discard transcript","丢弃识别文本"],
	"assistantDraftHint":["This tab keeps your draft for up to 15 minutes. Reopen the conversation to keep editing.","草稿仅在此标签页暂存 15 分钟。打开原对话后，你可以继续编辑。"],
	"assistantDraftTitle":["You have an unsent question","上次的问题还没发出"],
	"assistantEditSaved":["Edit last question","编辑上次的问题"],
	"assistantError":["The assistant could not complete that request. Try again.","暂时无法完成查找，请重试。"],
	"assistantExpectedVideo":["That result is a photo. Choose a video or open the photo by its item number.","这一项是照片。请选择视频，或按列表中的编号打开照片。"],
	"assistantFilterJump":["Filters","条件"],
	"assistantFilterReturn":["Back to results","返回结果"],
	"assistantFindPhotos":["Find photos","找照片"],
	"assistantFindVideos":["Find videos","找视频"],
	"assistantFirstQuestionStopped":["Your question was not sent. Check whether the conversation was created. Your draft is still here.","问题未发送。请先确认新对话是否已创建，草稿会保留。"],
	"assistantFollowupDraftReady":["Review the question in the composer, then send it.","请检查输入框中的问题，再发送。"],
	"assistantHelp":["Search this library only. Add details to refine; matching photos are shown before you open one. After a search, ask “describe these results” for a brief overview. To request a specific item, say “open asset ID 123”. Recognized text, submitted commands, and processing status are kept for 30 days. Recordings are transient. This is separate from saved family notes.","仅在当前相册库中查找。你可以继续补充条件；打开照片前会显示匹配结果。搜索后，可以问“介绍这些结果”来听简要概览。需要指定项目时，可以说“打开编号 123”。识别文本、发送的命令和处理状态将保留 30 天。录音仅临时使用，与保存的家人故事分开。"],
	"assistantInvalid":["The reply could not be safely displayed. Please try again.","无法安全显示这条回复，请重试。"],
	"assistantKeepPicks":["Keep picks across searches","跨搜索保留选择"],
	"assistantKeptHelp":["Picks stay in this chat in this tab. Try “Make a story from my picks”.","勾选的画面会留在本标签页的这段对话中。试试说“把已选画面编成故事”。"],
	"assistantLangEn":["English","英文"],
	"assistantLangMixed":["Chinese and English","中英混合"],
	"assistantLangUnknown":["Unknown","无法判断"],
	"assistantLangZh":["Chinese","中文"],
	"assistantLengthAuto":["Group repeated dates","自动合并重复日期"],
	"assistantLengthBrief":["Brief count","简短报数"],
	"assistantLengthHelp":["Applies to text and voice. You can always ask “Tell me about these results.”","同时调整文字和语音。随时可以问“介绍这些结果”。"],
	"assistantLengthStandard":["Describe the first 3","逐项介绍前 3 项"],
	"assistantLimited":["Too many requests. Please wait and try again.","请求过于频繁，请稍后再试。"],
	"assistantLocalPicks":["Review your picks here without sending a message.","只查看当前勾选的画面，不发送新消息。"],
	"assistantMediaPick":["Select this item","选取此项目"],
	"assistantMemoryActionCueOpen":["Opening this saved memory.","正在打开这条已保存的回忆。"],
	"assistantMemoryActionCueRead":["Reading the opening of this saved memory.","正在朗读这条已保存回忆的开篇。"],
	"assistantMemoryActionOpen":["Open this memory","打开这条回忆"],
	"assistantMemoryActionRead":["Read this memory’s opening","朗读这条回忆的开篇"],
	"assistantMemoryActionUnavailable":["This action is unavailable right now.","这项操作暂时不可用。"],
	"assistantMemoryFollowupAllLabel":["All memories","全部回忆"],
	"assistantMemoryFollowupChaptersLabel":["Chapters","章节"],
	"assistantMemoryFollowupOutline":["what chapters does the {ordinal} saved memory have","第{ordinal}段回忆有哪些章节"],
	"assistantMemoryFollowupOverview":["introduce these memories","介绍这些回忆"],
	"assistantMemoryFollowupPreview":["what is the {ordinal} saved memory about","第{ordinal}段回忆讲了什么"],
	"assistantMemoryFollowupSummaryLabel":["Summary","讲了什么"],
	"assistantMemoryMemoir":["Saved memoir","已保存的回忆录"],
	"assistantMemoryOpeningUnavailable":["The opening is unavailable right now. Please try again.","开篇暂时无法朗读，请稍后重试。"],
	"assistantMemorySegmentCompletedStatus":["Finished segment {segment}/{count}. Continue when ready.","已读完第 {segment}/{count} 段，可以继续。"],
	"assistantMemorySegmentHelp":["Reads one section at a time. Choose Continue after playback; the microphone stays off.","每次朗读一段；播放结束后可选择继续。朗读时麦克风保持关闭。"],
	"assistantMemorySegmentPlayingStatus":["The section audio is playing.","正在播放这一段。"],
	"assistantMemorySegmentUnavailable":["This section is unavailable right now. Please try again.","这段暂时无法朗读，请重试。"],
	"assistantMemorySegmentsComplete":["This memory section is finished","这段回忆已读完"],
	"assistantMemorySource":["From saved family content. Search does not rewrite the original.","来自家人保存的内容，检索不会改写原文。"],
	"assistantMemoryStory":["Saved story","已保存的故事"],
	"assistantMemoryVoiceContinue":["Continue by voice","语音继续"],
	"assistantMemoryVoiceHelp":["Say “continue reading”, “pause” or “stop listening”. The microphone is off during playback.","说“继续朗读”可听下一段，也可说“暂停”或“结束语音”。播报时麦克风关闭。"],
	"assistantMemoryVoiceOptInHelp":["Continue by voice turns on the microphone. Say “continue reading” for one next segment; listening resumes after it finishes.","语音继续会开启麦克风。说“继续朗读”可听下一段；每段读完后再次聆听。"],
	"assistantMic":["Hold to dictate","按住说一句"],
	"assistantMicOff":["Microphone off","麦克风关闭"],
	"assistantMicOn":["Microphone on","麦克风开启"],
	"assistantNoResults":["No matching photos were found.","没有找到匹配的照片。"],
	"assistantOpen":["Open photo","打开照片"],
	"assistantOpenFirst":["Open the first result","打开第一个"],
	"assistantOpenInPlace":["Open this item and keep your place in the results.","打开这项，返回时继续浏览当前页。"],
	"assistantOpenMemoir":["Open memoir","打开回忆录"],
	"assistantOpenNumber":["Open","打开"],
	"assistantOpenSavedStory":["Open saved story","打开已保存的故事"],
	"assistantOpenVideo":["Open video","打开视频"],
	"assistantOutcomeDisplayed":["The result was shown in this tab.","此标签页已显示结果。"],
	"assistantOutcomeFailed":["The result could not be shown in this tab.","此标签页未能显示结果。"],
	"assistantPageCountHint":["Count matches across all pages with the current filters.","统计所有页的结果，保留当前筛选条件。"],
	"assistantPageDayHint":["Find matches from that day across all pages.","在所有页中查找当天拍摄的照片或视频。"],
	"assistantPageHistoryHint":["Search again with the previous filters and show the first page.","用此前的条件重新查找，从第一页显示结果。"],
	"assistantPageNumber":["Use the numbers on this page. Try “Open item {number}”.","请用本页的编号，例如“打开第{number}项”。"],
	"assistantPageOverviewHint":["Return to the first page to review this search with the same filters.","回到第一页，回顾本次查找。筛选条件不变。"],
	"assistantPageSendHint":["Update photo and video matches across all pages. Keep your other filters.","在所有页中调整照片和视频的筛选，保留其他条件。"],
	"assistantPagingChoose":["Choose a page from 1 to {pages}","输入页码（1–{pages}）"],
	"assistantPagingFirst":["You’re on the first page. Your picks are unchanged.","已是第一页，已选画面不变。"],
	"assistantPagingGo":["Go to page","跳转"],
	"assistantPagingHere":["You’re already on that page.","已经在这一页了。"],
	"assistantPagingHint":["Change pages and keep your picks. This won’t send a new question.","翻页会保留已选画面，不会发送新问题。"],
	"assistantPagingLast":["You’re on the last page. Your picks are unchanged.","已是最后一页，已选画面不变。"],
	"assistantPagingMissing":["That page is outside these results. Your picks are unchanged.","没有这一页，已选画面不变。"],
	"assistantPagingSubmit":["Go","跳转"],
	"assistantPagingTo":["Go to page {page} and keep your picks.","跳到第 {page} 页，保留已选画面。"],
	"assistantPanelLoadFailed":["The Assistant could not load. Reopen this panel or reload PhotoHouse.","助手暂时无法加载，请重新打开此面板或重新加载 PhotoHouse。"],
	"assistantPastReply":["Saved conversation. The previous results are unavailable.","这是之前的对话，原来的结果已不可用。"],
	"assistantPendingAcknowledge":["Acknowledge and start fresh","确认并重新开始"],
	"assistantPendingCancelled":["Stopped waiting. The server may still process this request.","已停止等待；服务器仍可能处理这条请求。"],
	"assistantPendingCheckUnavailable":["The receipt could not be checked. The last known status is unchanged; this does not mean the request was not processed.","暂时无法查询回执；上次状态未改变。这不表示请求没有被处理。"],
	"assistantPendingDisabled":["Request tracking is unavailable. This does not show whether the server processed the request.","此服务未提供请求跟踪；这不能说明服务器是否已经处理请求。"],
	"assistantPendingFailed":["The server recorded a failure. Its reply is unavailable.","服务器记录这条请求失败，回复不可用。"],
	"assistantPendingHelp":["Checking a receipt only reads its status; it never resends this request. Acknowledge to clear this conversation and start fresh. The server may still finish the original request.","查询回执只读取状态，不会重新发送这条请求。确认后可清空此对话并重新开始。服务器仍可能完成原请求。"],
	"assistantPendingInterrupted":["Server processing was interrupted. Its reply is unavailable.","服务器处理中断，回复不可用。"],
	"assistantPendingQuestion":["Submitted question","已提交的问题"],
	"assistantPendingReceived":["The server received this request and may still be processing it.","服务器已收到请求，可能仍在处理中。"],
	"assistantPendingRestore":["Close and restore question","关闭并恢复问题"],
	"assistantPendingRestoreHelp":["The server recorded a failed or interrupted request. Restore its question as a draft only if the composer is empty; sending still requires your action.","服务器记录请求失败或中断。只有输入框为空时才可将原问题恢复为草稿；是否发送仍由你决定。"],
	"assistantPendingSending":["Sending this request…","正在提交这条请求…"],
	"assistantPendingSucceeded":["The server completed this request, but its reply and updated context were not recovered.","服务器已完成请求，但回复和更新后的上下文没有取回。"],
	"assistantPendingTitle":["Request awaiting confirmation","待确认的请求"],
	"assistantPendingUnknown":["The outcome is unknown. The server may already have processed this request.","结果尚不确定；服务器可能已经处理了这条请求。"],
	"assistantPickFirst":["Pick a photo or video first.","请先选一张照片或一段视频。"],
	"assistantPickIsPhoto":["That pick is a photo. Use its number in your selection.","这一项是照片，请按勾选顺序指定编号。"],
	"assistantPickIsVideo":["That pick is a video. Use its number in your selection.","这一项是视频，请按勾选顺序指定编号。"],
	"assistantPickMissing":["That position isn’t in your picks. Check the order in Review picks.","已选画面中没有这一项。请查看勾选顺序。"],
	"assistantPickPreview":["Preview pick","预览已选画面"],
	"assistantPickPreviewHint":["Preview this pick and return to the same results.","预览这项已选画面，关闭后回到当前结果。"],
	"assistantPickPreviewLabel":["Preview pick {number} · {label}","预览已选第 {number} 项 · {label}"],
	"assistantPickRetry":["Preview is temporarily unavailable. Your picks are still in order. Try again shortly.","暂时无法预览，已保留勾选顺序。请稍后重试。"],
	"assistantPicksJump":["{count} picked","已选 {count} 项"],
	"assistantPicksNeedResults":["Open a set of search results first.","请先打开一组查找结果。"],
	"assistantPicksWaiting":["Your picks are on hold while Jude asks a question. Reply here to continue.","已暂留勾选的画面。请在这里回答小贾的问题，继续查找。"],
	"assistantPlay":["Play spoken results","播报结果"],
	"assistantPlayReply":["Play spoken reply","播放语音回复"],
	"assistantPlayingMemoryOpening":["Reading opening","正在朗读开篇"],
	"assistantPlayingMemorySegment":["Reading segment {segment}/{count}","正在朗读第 {segment}/{count} 段"],
	"assistantPreparingMemoryOpening":["Preparing opening…","正在准备开篇…"],
	"assistantPreparingMemorySegment":["Preparing segment 1…","正在准备第 1 段…"],
	"assistantPreparingVoiceMemorySegment":["Preparing segment {segment}/{count}. Microphone off.","正在准备第 {segment}/{count} 段；麦克风关闭。"],
	"assistantPresenceChecking":["Checking before voice can start","正在检查语音使用条件"],
	"assistantPresenceFinding":["Finding your moments","正在寻找你的回忆"],
	"assistantPresenceIdle":["Ready when you are","准备好了，等你开始"],
	"assistantPresenceListening":["Your turn — I’m listening","轮到你了，我在听"],
	"assistantPresenceOpening":["Opening your microphone","正在开启麦克风"],
	"assistantPresencePaused":["Conversation paused","对话已暂停"],
	"assistantPresencePreparing":["Preparing my voice","正在准备语音"],
	"assistantPresenceRecognizing":["Recognizing your words","正在识别你的话"],
	"assistantPresenceSpeaking":["My turn — replying","轮到我了，正在回答"],
	"assistantPresenceUnavailable":["Voice is unavailable","语音暂不可用"],
	"assistantPrivacyDetails":["Privacy and voice","隐私与使用说明"],
	"assistantPrivateAbandon":["Stop waiting and start a new conversation","结束等待，开始新对话"],
	"assistantPrivateAbandonHelp":["The server may still complete the earlier request. Its conversation remains saved and your question stays in the composer. A new conversation will not send it automatically.","服务器可能仍会完成之前的请求。原对话不会被删除，问题会留在输入框；新对话不会自动发送它。"],
	"assistantPrivateAbandonReopened":["The server may still complete this request. You can find it in the original conversation.","服务器仍可能完成此请求。你可以在原对话中查看。"],
	"assistantPrivateAbandonYes":["I understand; start a new conversation","我了解，开始新对话"],
	"assistantPrivateAllThreads":["All chats","全部对话"],
	"assistantPrivateAlreadyFinished":["This request has finished. Check its result.","请求已结束。请查看处理结果。"],
	"assistantPrivateAuto":["Follow request language","跟随请求语言"],
	"assistantPrivateCheckRequest":["Check request status","查看处理结果"],
	"assistantPrivateChoose":["Continue a conversation","继续之前的对话"],
	"assistantPrivateContextChanged":["The search context changed, so old results are hidden. Check the sent request or abandon it before starting a new search.","检索条件已变化，旧结果已隐藏。请先查看已发送的请求，或放弃该请求后再开始新查找。"],
	"assistantPrivateContinue":["Ready to add details","可以继续补充条件"],
	"assistantPrivateContinueLatest":["Continue last conversation","继续上次对话"],
	"assistantPrivateCurrentLabel":["Current conversation","当前对话"],
	"assistantPrivateDelete":["Delete this conversation","删除这段对话"],
	"assistantPrivateDeleteConfirm":["Confirm deletion","确认删除对话"],
	"assistantPrivateDiscardReply":["Discard pending reply","丢弃待处理回复"],
	"assistantPrivateDiscarded":["Reply discarded. Your earlier conversation is still available.","已丢弃回复。此前的对话已保留。"],
	"assistantPrivateEmpty":["A new conversation is ready. What would you like to find?","新对话已准备好，说说你想找什么。"],
	"assistantPrivateExchangeCount":["{count} exchanges","{count} 条交流"],
	"assistantPrivateFailed":["This operation could not finish. Your input remains; check the earlier request first.","暂时无法完成操作。输入仍保留，请先确认之前的请求。"],
	"assistantPrivateHelp":["Visible only to you, kept for 30 days. Recordings are not saved in conversations.","只对你可见，保留 30 天。录音不保存在对话中。"],
	"assistantPrivateLibrary":["Current private library","当前私密相册库"],
	"assistantPrivateLoadOlder":["Read earlier messages","查看更早消息"],
	"assistantPrivateLocale":["Reply language","回复语言"],
	"assistantPrivateManage":["Manage conversations","管理对话"],
	"assistantPrivateNew":["New conversation","新对话"],
	"assistantPrivateNewChat":["New chat","新对话"],
	"assistantPrivateNewerThreads":["Newer conversations","较新的对话"],
	"assistantPrivateNoCurrent":["No conversation selected","尚未选择对话"],
	"assistantPrivateNoThreadMatches":["No matches","没有匹配的对话"],
	"assistantPrivateOlder":["Showing recent complete messages.","显示最近的完整消息。"],
	"assistantPrivateOlderThreads":["Older conversations","较早的对话"],
	"personalQuery":["Find in my questions · last 30 days","搜索近 30 天的提问"],
	"recallTopic":["Find a chat · last 30 days","按话题找回近 30 天的对话"],
	"recallHeading":["Finding a chat","正在找对话"],
	"recallScope":["Your questions · 30 days","你近 30 天的提问"],
	"recallChecking":["Looking for past conversations…","正在查找以往的对话…"],
	"recallRecent":["Recent chats","最近的对话"],
	"recallNoOthers":["No other recent chats","没有其他近期对话"],
	"recallListFailed":["Couldn’t load chats. Try All chats again.","没能加载对话，请再点「全部对话」。"],
	"recallBack":["Back to current chat","返回当前对话"],
	"recallStopped":["Stopped waiting for chat results.","已停止等待对话搜索结果。"],
	"recallOlderHint":["Try a different detail or an older chat’s words.","换个细节，或用较早对话的原话。"],
	"recallExact":["Exact wording","原词匹配"],
	"recallRelated":["Possibly related","可能相关"],
	"recallOne":["Is this the chat?","是这段对话吗？"],
	"recallUnsure":["No clear match","还没找到明确匹配的对话"],
	"recallCompare":["Compare two similar questions","对比两条相近的提问"],
	"recallBrowseDay":["Chats mentioning that date","提到这一天的对话"],
	"recallChatUpdated":["Chat updated {time}","对话更新于 {time}"],
	"recallDay":["Questions mentioning that date","提到这一天的提问"],
	"recallDayHint":["Up to 3 chats. Other details may differ.","最多显示 3 段对话，其他细节可能不同。"],
	"recallDayEmpty":["No recent questions mention that date","最近的提问都没有提到这一天"],
	"recallPair":["Two possible chats","两段可能相关的对话"],
	"recallPairHint":["Choose one or try another detail.","选一段继续聊，或换个细节再找。"],
	"recallNeither":["Neither, try again","都不是，换个说法"],
	"recallNotThis":["Not this chat","不是这段对话"],
	"recallNoneOfThese":["None of these","都不是"],
	"recallDismissed":["Try another clue","换个线索"],
	"recallRefine":["Add a name or date, then search again.","加个人名或日期，再点搜索。"],
	"recallContinue":["Choose one to continue.","选一段继续聊。"],
	"recallOpen":["Open","打开"],
	"recallOpenAgain":["Try again","重试"],
	"recallOpenFailed":["Couldn’t open that chat. Your current chat is still open. Try again when you’re ready.","暂时无法打开那段对话。当前对话已保留，你可以重试。"],
	"recallQuestion":["“{question}”","「{question}」"],
	"recallOffline":["Topic suggestions unavailable","话题推荐暂不可用"],
	"recallTryDetail":["Try a different detail, like a name or date.","试试换个细节，比如人名或日期。"],
	"recallShorten":["Shorten your topic. Try a name, place or date.","话题太长，试试只留人名、地点或日期。"],
	"recallEdited":["Choose {button} to find your new topic.","点「{button}」查找新话题。"],
	"recallEmpty":["Enter a topic or choose {button}.","输入话题或选择「{button}」。"],
	"recallTryWord":["Try a word you used.","试试当时用过的词。"],
	"personalScope":["These settings apply to your account across all libraries.","这些偏好适用于你账号下的所有相册库。"],
	"personalDefault":["Normal (default)","正常（默认）"],
	"personalSaving":["Saving preferences…","正在保存偏好…"],
	"personalReview":["Review changes","核对偏好更改"],
	"personalReset":["Restore defaults?","恢复默认偏好？"],
	"personalSave":["Save preferences","保存偏好"],
	"personalResetAction":["Restore defaults","恢复默认"],
	"personalDone":["Done","完成"],
	"personalUploadsHint":["Approved videos may still be processing. Check playback status for each video in My uploads.","已通过的视频可能仍在处理中。打开“我的上传”查看每个视频的播放状态。"],
	"personalUploadsEmpty":["No uploads here yet. Choose a photo or video in My uploads to get started.","这里还没有上传记录。打开“我的上传”就能选择照片或视频。"],
	"personalUploadsPending":["Open My uploads to resume a transfer or check an item in review.","打开“我的上传”可继续上传或查看审核进度。"],
	"personalUploadsFailed":["I couldn’t check your uploads. You can try again.","暂时查不到你的上传进度，可以重试。"],
	"personalUploadsOpen":["Open my uploads","打开我的上传"],
	"personalSame":["Your preferences already match.","当前偏好已符合你的要求。"],
	"personalSaved":["Preferences saved for future conversations.","偏好已保存，以后的对话也会使用。"],
	"personalConflict":["Your preferences changed elsewhere. Ask again to review the latest settings.","偏好已在其他地方更改。请重新提问，核对最新设置。"],
	"personalUnconfirmed":["Couldn’t confirm the change. Check your preferences before trying again.","无法确认是否保存成功。请先查看当前偏好，再决定是否重试。"],
	"personalUnavailable":["This private request is unavailable. Try again later.","这项私密请求暂时无法处理。请稍后再试。"],
	"assistantPrivatePreferences":["My assistant preferences","我的助手偏好"],
	"assistantPrivateReady":["Conversation saved. Add details to continue.","对话已保存，可以继续补充条件。"],
	"assistantPrivateReceived":["The server received this request. Check whether it has finished.","服务器已收到此请求。请查看处理结果。"],
	"assistantPrivateReconcile":["Check whether the conversation was created","确认新对话是否已创建"],
	"assistantPrivateRecover":["Recover the sent request","恢复已发送的请求"],
	"assistantPrivateReloadHistory":["Reload this chat’s history","重新加载当前对话记录"],
	"assistantPrivateRetryCreation":["Retry creating the same conversation","重试创建同一个对话"],
	"assistantPrivateReturn":["Return to conversation","返回对话"],
	"assistantPrivateSearchOffline":["Search is unavailable. Saved conversations are still readable.","检索暂不可用，仍可查看已保存的对话。"],
	"assistantPrivateSelect":["Choose a conversation","选择对话"],
	"assistantPrivateStart":["Start a conversation","开始新对话"],
	"assistantPrivateSubmitted":["Submitted request","已提交的请求"],
	"assistantPrivateThreadMatches":["{count} found on this page","此页匹配 {count} 段对话"],
	"assistantPrivateThreadPage":["Page {page}","第 {page} 页"],
	"assistantPrivateThreadQuery":["Find by first question","按对话首问查找"],
	"assistantPrivateThreadsEmpty":["No conversations on this page","这一页没有对话"],
	"assistantPrivateTitle":["My private conversations","我的私密对话"],
	"assistantPrivateUnknown":["The reply is unconfirmed. Check the sent request; it will not be resent automatically.","回复尚未确认。请查询已发送的请求，不会自动重发。"],
	"assistantPrivateVoiceNormal":["Normal","正常"],
	"assistantPrivateVoicePace":["Spoken reply speed","语音回复速度"],
	"assistantPrivateVoiceSlow":["Slower (0.85×)","稍慢（0.85 倍）"],
	"assistantPrompt":["What would you like to find?","你想找什么？"],
	"assistantPromptHint":["Choose a suggestion, then edit or send it.","点选填入，确认后再发送。"],
	"assistantReadMemoryMemoirSections":["Read the memoir introduction in sections","分段朗读回忆录序言"],
	"assistantReadMemoryOpening":["Read opening","朗读开篇"],
	"assistantReadMemoryStorySections":["Read the first chapter in sections","分段朗读故事第一章"],
	"assistantReaderUnavailable":["The full reader is unavailable. Please try again.","完整阅读暂不可用，请稍后重试。"],
	"assistantReasonDate":["Capture date match: {date}","拍摄日期匹配：{date}"],
	"assistantReasonEdited":["Edited caption match","匹配已编辑的照片说明"],
	"assistantReasonGenerated":["AI-generated caption match","匹配 AI 生成的照片说明"],
	"assistantReasonMemory":["Saved photo memory match","匹配已保存的照片回忆"],
	"assistantReasonPerson":["Person: {label}","人物：{label}"],
	"assistantReceiptCheck":["Check server receipt","查询服务器回执"],
	"assistantReceiptChecking":["Checking the server receipt…","正在查询服务器回执…"],
	"assistantReceiptDetails":["Request tracking details","请求跟踪详情"],
	"assistantReceiptDisabled":["Request tracking is disabled for this service.","此服务未启用请求跟踪。"],
	"assistantReceiptFailed":["The server could not complete this request.","服务器未能完成此请求。"],
	"assistantReceiptInterrupted":["Processing stopped before completion.","请求在完成前中断。"],
	"assistantReceiptReceived":["Received by the server; still processing.","服务器已收到，仍在处理中。"],
	"assistantReceiptSucceeded":["The server completed this request.","服务器已完成此请求。"],
	"assistantReceiptTrackingOff":["Tracking disabled","未启用跟踪"],
	"assistantReceiptUnavailable":["The receipt could not be checked.","暂时无法查询服务器回执。"],
	"assistantReceiptUnconfirmed":["The request was sent, but the server receipt is not confirmed.","请求已发送，但尚未确认服务器回执。"],
	"assistantReceiptUnknown":["The server receipt is unknown. Check again when the connection is available.","服务器是否收到请求尚未确认。网络恢复后可以再次查询。"],
	"assistantRecording":["Recording. Up to 30 seconds.","正在录音，最长 30 秒。"],
	"assistantRecordingCancel":["Cancel recording","取消录音"],
	"assistantRecoveryAcknowledge":["Acknowledge and start fresh","确认并重新开始"],
	"assistantRecoveryChecking":["Checking the earlier request…","正在查询之前的请求…"],
	"assistantRecoveryFailed":["The server recorded a failure. The original reply is unavailable. Acknowledge before starting fresh.","服务器记录了失败，原回复无法恢复。确认后可以重新开始。"],
	"assistantRecoveryInterrupted":["Server processing was interrupted. The reply is unavailable. Acknowledge before starting fresh.","服务器处理中断，回复无法恢复。确认后可以重新开始。"],
	"assistantRecoveryOffer":["A previous request may have reached the server. Check its receipt before starting again. Its reply and search context are not stored for recovery.","之前的请求可能已到达服务器。开始新请求前，请先查询回执。回复和搜索上下文不会保存在此处供恢复。"],
	"assistantRecoveryReceived":["The server received this request and may still be processing it. Check again or acknowledge to start fresh.","服务器已收到请求，可能仍在处理中。可以再次查询，或确认后重新开始。"],
	"assistantRecoverySucceeded":["The server completed this request, but its reply and search context are unavailable. Start a new search if you still need one.","服务器已完成请求，但无法恢复其回复和搜索上下文。如仍需查找，请开始新的搜索。"],
	"assistantRecoveryUnknown":["The earlier request outcome is still unknown. Do not resend it automatically; check again or acknowledge to start fresh.","之前请求的结果仍不确定。系统不会自动重发；请再次查询，或确认后重新开始。"],
	"assistantRefineAnyDate":["Any date","不限日期"],
	"assistantRefineAnyMedia":["Any media type","不限类型"],
	"assistantRefineAnyPerson":["Any person","不限人物"],
	"assistantRefineAnyPlace":["Any place","不限地点"],
	"assistantRefineAnyText":["Clear text filter","清除文字条件"],
	"assistantRefineDraftFirst":["Your composer already has a draft. Send or keep it before changing conditions.","输入框里已有草稿，请先发送或保留它，再调整条件。"],
	"assistantRefineHint":["Keep refining this search. Your other conditions stay in place.","继续补充条件，我会保留当前查找的其他条件。"],
	"assistantRefineMonth":["Change month","更改月份"],
	"assistantRefineMonthLabel":["Capture month","拍摄月份"],
	"assistantRefinePhotos":["Photos only","只看照片"],
	"assistantRefineRange":["Change date range","更改日期范围"],
	"assistantRefineRangeInvalid":["The end date must be on or after the start date.","结束日期必须与开始日期相同或更晚。"],
	"assistantRefineReady":["The condition is in the composer. Review it, then send.","条件已放入输入框，请检查后发送。"],
	"assistantRefineUseMonth":["Use this month","使用这个月份"],
	"assistantRefineUseRange":["Use these dates","使用此日期范围"],
	"assistantRefineVideos":["Videos only","只看视频"],
	"assistantReplyTooLong":["This reply is too long for speech. Read it before continuing.","回复太长，无法语音播放。请阅读后再继续。"],
	"assistantRequestIdLabel":["Request ID","请求编号"],
	"assistantResultNext":["Next page","下一页"],
	"assistantResultPage":["{start}–{end} of {total} · page {page} of {pages}","第 {start}–{end} 项，共 {total} 项 · 第 {page}/{pages} 页"],
	"assistantResultPageBusy":["Checking this result page…","正在核对这一页结果…"],
	"assistantResultPrevious":["Previous page","上一页"],
	"assistantResultReturn":["Return to first results and continue asking","返回首批结果并继续提问"],
	"assistantResumeHint":["Return to the first results with your draft. Review it before sending.","回到首批结果，保留已输入的文字。确认后再发送。"],
	"assistantResumeQuestion":["Continue asking","继续提问"],
	"assistantReviewPicks":["Review picks","查看已选"],
	"assistantSceneBack":["Return to full search","返回完整查找"],
	"assistantSceneConfirm":["Keep the conditions above; I am only adding a scene description.","保留上面的条件，我只补充画面描述。"],
	"assistantSceneFailed":["The result is unconfirmed. Recover the sent request; it will not be resent automatically.","尚未确认结果。请恢复已发送的请求，不会自动重发。"],
	"assistantSceneHelp":["Describe actions, colors or surroundings, such as “flying a kite beside a blue bridge”. People, dates and other conditions below stay in place. To change them, first enter a complete search in the main composer.","描述动作、颜色或环境，例如“在蓝桥旁放风筝”。人物、日期和其他条件保持如下；要更改这些条件，请先在主输入框完整查找。"],
	"assistantSceneLabel":["What does the scene look like?","想找什么样的画面？"],
	"assistantSceneLimit":["{count}/512 UTF-8 bytes; use a single line.","{count}/512 UTF-8 字节；请使用单行描述。"],
	"assistantSceneMore":["Only the first 20 are available here. Narrow your search to see other photos.","当前只提供前 20 张。请缩小查找条件以查看其他照片。"],
	"assistantSceneNewSearch":["To change people, dates or other conditions, enter a complete new search in the main composer.","要更改人物、日期或其他条件，请在主输入框输入完整的新查找。"],
	"assistantSceneNext":["Next 20","下一页 20 张"],
	"assistantScenePage":["Showing {start}–{end} of {total} · page {page} of {pages}","显示第 {start}–{end} 张，共 {total} 张 · 第 {page}/{pages} 页"],
	"assistantScenePageBusy":["Refreshing the full scene ranking…","正在重新核对完整画面排序…"],
	"assistantScenePrevious":["Previous 20","上一页 20 张"],
	"assistantSceneQuery":["Scene description: {query}","画面描述：{query}"],
	"assistantSceneRank":["Scene similarity rank #{rank}","画面相似度排序 #{rank}"],
	"assistantSceneRankingHelp":["Similarity is an approximate ranking, not a match probability or text evidence. Showing {shown}/{total} candidate photos. Return to the first results before changing your search.","相似度是近似排序，不是匹配概率或文字证据。已显示 {shown}/{total} 张候选照片。更改查找条件前，请先返回首批结果。"],
	"assistantSceneRankingTitle":["Ranked by scene similarity · Check the photos","按画面相似度排列 · 请查看确认"],
	"assistantSceneRejected":["This scene search could not finish. Reload the conversation to check its current conditions, or enter a complete new search. Your scene description is kept.","这次画面查找未能完成。请重新加载对话以确认当前条件，或输入完整的新查找；画面描述已保留。"],
	"assistantSceneReload":["Reload current conditions","重新加载当前条件"],
	"assistantSceneReturn":["Return to first results","返回首批结果"],
	"assistantSceneRewordHelp":["Some scene descriptions, exclusions, or claims that an item is absent cannot be verified from photos. No scene search was applied, and your original request, including its exclusions, remains visible. Reload and review the current people, date, and media conditions. Which visible feature should I look for? Submit the complete revised scene request; only on submission will it replace the original. To change people, dates, or media, submit a complete search in the main composer.","有些画面描述、排除条件或“画面中没有某物”的要求无法核实。这次没有执行画面查找，原请求（含排除条件）仍保留在输入框中。请重新加载并核对当前人物、日期及媒体条件。你希望查找哪些可见特征？请提交完整修订后的画面请求；只有提交后，新描述才会替换原请求。要更改人物、日期或媒体条件，请在主输入框提交完整查找。"],
	"assistantSceneSend":["Rank photos by scene similarity","按画面相似度排列照片"],
	"assistantSceneTitle":["Find a scene within these conditions","在当前条件内按画面查找"],
	"assistantSceneUnready":["First complete a photo search with resolved conditions. Resolve any unanswered person or other condition first.","请先完成一次条件明确的照片查找。待确认的人物或其他条件需要先处理。"],
	"assistantSearchAgain":["Edit or start fresh in a new chat. Include the filters you want to keep.","在新对话中编辑或重新提问。请写明要保留的条件。"],
	"assistantSearchDate":["Capture date: {range}","拍摄日期：{range}"],
	"assistantSearchDescriptive":["Scene: {surface}","画面描述：{surface}"],
	"assistantSearchLength":["Search summaries","查找结果播报"],
	"assistantSearchLocations":["Places: {labels}","地点：{labels}"],
	"assistantSearchMedia":["Media: {media}","媒体类型：{media}"],
	"assistantSearchPeopleAll":["Together in the photo: {labels}","同时出现：{labels}"],
	"assistantSearchPeopleAny":["Any of: {labels}","任一人物：{labels}"],
	"assistantSearchPerspective":["Search perspective: {label}","检索视角：{label}"],
	"assistantSearchPerspectiveDefault":["Search perspective: current library","检索视角：当前相册库"],
	"assistantSearchSummaryTitle":["Search conditions","检索条件"],
	"assistantSearchTags":["Tags: {labels}","标签：{labels}"],
	"assistantSearchText":["Text: {text}","文字内容：{text}"],
	"assistantSend":["Find","查找"],
	"assistantSendShortcut":["Ctrl or ⌘ + Enter sends; Enter adds a new line.","Ctrl/⌘ + Enter 发送；Enter 换行。"],
	"assistantSpeechError":["Spoken results are unavailable. Try again.","暂时无法播报结果，请重试。"],
	"assistantSpeechStop":["Stop playback","停止播放"],
	"assistantStop":["Stop recording","结束录音"],
	"assistantStopMemoryOpening":["Stop reading","停止朗读"],
	"assistantStopMemorySegment":["Stop this section","停止朗读这一段"],
	"assistantStoryAdd":["Add selected frames","添加所选画面"],
	"assistantStoryAddChapterTitle":["Add frames to chapter {number}","为第 {number} 章添加画面"],
	"assistantStoryAddCount":["{count} / {limit} new frames selected","已选 {count} / {limit} 张新画面"],
	"assistantStoryAddFailed":["These frames could not be added. Your story remains open.","暂时无法添加这些画面，故事仍保持打开。"],
	"assistantStoryAddRetry":["These frames could not be added yet. Your picks are still in order. Try again when you’re ready.","暂时无法添加这些画面，已保留勾选顺序。可以稍后重试。"],
	"assistantStoryAddHelp":["Choose up to {limit} more photos or videos. Frames already in this story can’t be selected.","还可选择 {limit} 张照片或视频。已在故事中的画面不能重复添加。"],
	"assistantStoryAddKeepSearching":["Add and keep searching","添加并继续查找"],
	"assistantStoryAddLimit":["You have selected the available new frames.","已选完可添加的新画面。"],
	"assistantStoryAddTitle":["Add frames to this story","为这个故事添加画面"],
	"assistantStoryAlreadyInStory":["Already in this story","已在这个故事中"],
	"assistantStoryChapterAdded":["Frames added to this chapter.","已将所选画面添加到本章。"],
	"assistantStoryChapterFull":["This chapter is full. Return to the story to edit its frames.","本章已满。可以返回故事调整画面。"],
	"assistantStoryChecking":["Checking these results and your access…","正在核对这些结果和访问权限…"],
	"assistantStoryClear":["Clear selection","清空选择"],
	"assistantStoryCount":["{count} / 24 selected","已选 {count} / 24 项"],
	"assistantStoryEarlier":["Move {label} earlier","将{label}提前"],
	"assistantStoryHelp":["Pick up to 24 photos or videos. Picks stay across pages. A new search clears them unless you choose to keep them.","最多 24 项，可调整顺序。翻页保留选择，默认重新查找会清空。"],
	"assistantStoryHideExisting":["Hide frames already in this story","隐藏已在故事中的画面"],
	"assistantStoryLater":["Move {label} later","将{label}后移"],
	"assistantStoryLimit":["24 frames selected. Remove a frame to choose another.","已选满 24 项，请先移除一项再选。"],
	"assistantStoryNotOpened":["Your existing story needs attention before opening another selection.","请先处理现有故事，再打开新的选择。"],
	"assistantStoryOpen":["Shape a story with selected frames","用所选画面编排故事"],
	"assistantStoryPageEmpty":["All frames on this page are already in your story. Try another page or change your search.","这一页的画面都已在故事中。可以翻页或换个关键词。"],
	"assistantStoryPick":["Select for story","选入故事"],
	"assistantStoryPicked":["Selected · {order}","已选 · 第 {order} 项"],
	"assistantStoryRemove":["Remove {label}","移除{label}"],
	"assistantStoryReordered":["Frame order updated.","画面顺序已更新。"],
	"assistantStoryReturn":["Return to story","返回故事"],
	"assistantStoryReview":["Review selection order","查看选择顺序"],
	"orderPreview":["Preview order","预览顺序"],
	"orderOld":["Oldest first","从早到晚"],
	"orderNew":["Newest first","从晚到早"],
	"orderHint":["Or tell Jude where to begin","也可以告诉小贾想从哪儿讲起"],
	"orderAsk":["Suggest order","建议顺序"],
	"orderApply":["Apply this order","确认应用此顺序"],
	"orderNeed":["Pick at least two items first.","请先选两项或更多画面。"],
	"orderRule":["Same-day picks keep their order. Undated picks stay in place.","同一天的画面按原顺序排列，日期未知的留在原位。"],
	"orderKeep":["Jude suggests keeping your current order.","小贾建议保留当前顺序。"],
	"orderWhich":["Start with the earliest day or the most recent?","想从最早的一天讲起，还是从最近的一天讲起？"],
	"orderSame":["No picks would move.","当前顺序无需调整。"],
	"orderError":["Jude couldn’t suggest an order. Try the date buttons.","小贾暂时无法建议顺序，请用上方按钮按日期预览。"],
	"orderSize":["Try a shorter direction (up to 512 UTF-8 bytes).","请简短描述，最多 512 个 UTF-8 字节。"],
	"orderWait":["Jude is considering the order…","小贾正在考虑顺序…"],
	"orderDone":["Order applied to your picks. Story still unsaved.","已调整所选画面的顺序，尚未保存故事。"],
	"planUse":["Prepare draft","准备草稿"],
	"planPrompt":["Suggest moments for…","让小贾建议故事画面…"],
	"planWait":["Choosing moments across dates…","正在挑选不同日期的画面…"],
	"planFailed":["Couldn’t verify the suggestions. Try again or pick your own.","暂时无法核对建议画面。可以重试或手动选择。"],
	"planRetry":["Try again","重试"],
	"planSource":["Reviewed {n} of {total} matches, mixing dates, photos and videos where possible. Uncheck suggestions to leave them out. Nothing is saved.","已查看 {total} 项结果中的 {n} 项，尽量兼顾不同日期、照片和视频。可取消勾选，草稿不会自动保存。"],
	"planKept":["Your {n} picks come first. ","先保留你已选的 {n} 项。"],
	"plan_birthday":["Birthday story","生日故事"],
	"plan_trip":["Trip story","旅行故事"],
	"plan_growing_up":["Growing up","成长故事"],
	"plan_everyday":["Family story","家庭故事"],
	"assistantStoryReviewHint":["Check the order, then open the story editor. Nothing is saved yet.","确认顺序后，点“用所选画面编排故事”打开编辑器。尚未保存。"],
	"assistantStoryTargetChanged":["This story changed. Return to it and try again.","这个故事已更改。请返回故事后重试。"],
	"assistantStoryTitle":["Choose photos and videos","挑选照片和视频"],
	"assistantStoryUnavailable":["These results could not be confirmed. Refresh the search and select again.","暂时无法确认这些结果。请重新查找后选择。"],
	"assistantStoryViewerRemove":["Remove {label} from selection","从选择中移除{label}"],
	"assistantStripBack":["Scroll to earlier thumbnails","向前浏览缩略图"],
	"assistantStripForward":["Scroll to more thumbnails","向后浏览缩略图"],
	"assistantStripJump":["Results","看结果"],
	"assistantStripLabel":["Search thumbnails","搜索结果缩略图"],
	"assistantSubsecond":["less than one second","不到 1 秒"],
	"assistantTextTooLong":["Keep the request under 1,024 UTF-8 bytes.","请输入不超过 1,024 个 UTF-8 字节的内容。"],
	"assistantThatDay":["Photos and videos from that day","看当天照片和视频"],
	"assistantThreadFull":["This conversation is full. Choose “New conversation” and include the search filters you want to keep.","这段对话已满。请选择“新对话”，重新说明要保留的查找条件。"],
	"assistantTitleDetail":["PhotoHouse Assistant","拾光助手"],
	"assistantTrailAssistant":["Jude","小贾"],
	"assistantTrailLatest":["Jump to latest","跳到最新"],
	"assistantTrailTitle":["Conversation","对话"],
	"assistantTrailYou":["You","你"],
	"assistantTranscribing":["Transcribing your recording…","正在识别录音…"],
	"assistantTranscriptError":["Transcription failed. Try again.","语音识别失败，请重试。"],
	"assistantTranscriptLanguage":["Detected language","识别语言"],
	"assistantTranscriptReady":["Transcript ready. Review it, then choose Use transcript.","识别完成。请检查文本，再选择放入搜索框。"],
	"assistantTranscriptTitle":["Review the transcript before using it","请先检查识别文本，再使用"],
	"assistantTranscriptTooLong":["The transcript and your typed text exceed 1,024 UTF-8 bytes. Edit either field; nothing was removed.","识别文本与已输入内容合计超过 1,024 个 UTF-8 字节。请编辑任一文本；内容均未删除。"],
	"assistantTryMonth":["Try {month}","试试{month}"],
	"assistantUnavailable":["The assistant is temporarily unavailable. Please try again later.","助手暂时不可用，请稍后重试。"],
	"assistantUnsupported":["This request is not supported yet.","暂不支持这个请求。"],
	"assistantUseTranscript":["Use transcript","放入搜索框"],
	"assistantVideoLength":["Video length {time}","视频时长 {time}"],
	"assistantVoiceChecking":["Checking this page and voice access. The microphone is off.","正在检查此页面和语音权限。麦克风已关闭。"],
	"assistantVoiceDraft":["Unsent text · End voice to edit","有未发送的文字，结束语音后可编辑。"],
	"assistantVoiceEnd":["End","结束"],
	"assistantVoiceError":["Voice search paused. Read the message and resume when ready.","语音查找已暂停。请阅读提示，准备好后再继续。"],
	"assistantVoiceFilterLast":["Try “only videos”, “open item {number}” or “previous page”.","可以说“只看视频”“打开第{number}项”或“上一页”。"],
	"assistantVoiceFilterPage":["Try “only videos”, “open item {number}”, “next page” or “previous page”.","可以说“只看视频”“打开第{number}项”“下一页”或“上一页”。"],
	"assistantVoiceFinishTurn":["Send now","说完了"],
	"assistantVoiceFirstPrompt":["Try “next page”, “go to the last page”, “pause” or “stop listening”.","可以说“下一页”“跳到最后一页”“暂停”或“结束语音”。"],
	"assistantVoiceKeepPicks":["Your picks are safe. End voice to use or clear them before switching filters.","已保留勾选。请先结束语音，使用或清空已选画面后再切换筛选条件。"],
	"assistantVoiceLastPrompt":["Say “open item {number}”, “previous page” or “continue search”.","可以说“打开第{number}项”“上一页”或“继续查找”。"],
	"assistantVoiceLimit":["The 30-second recording limit was reached. Voice search paused.","录音已达到 30 秒上限，语音查找已暂停。"],
	"assistantVoiceListening":["Listening. Say “pause” or “stop listening”. During replies, use Pause or End.","正在聆听。可以说“暂停”或“结束语音”；播报时请点击暂停或结束。"],
	"assistantVoiceMicInterrupted":["Microphone input was interrupted. This recording wasn’t sent. Tap Resume to try again.","麦克风输入中断，未发送这段录音。点“继续”后请再说一遍。"],
	"assistantVoiceMicLost":["Microphone disconnected. This recording was discarded. Reconnect and tap Resume.","麦克风已断开，这段录音已丢弃。请重新连接后点“继续”。"],
	"assistantVoiceNeedsReview":["I kept your recognized request below. Review it, then send it when ready.","已保留识别文本。请检查后再发送。"],
	"assistantVoiceNoSpeech":["No speech was detected. Voice search paused.","没有检测到语音，语音查找已暂停。"],
	"assistantVoiceOpening":["Allow microphone access if asked. Listening begins once it is ready.","如有提示，请允许使用麦克风。准备好后才会开始聆听。"],
	"assistantVoicePageChanged":["Voice paused because the results changed. End and restart voice on the current page.","结果已更改，语音已暂停。请结束语音，再在当前页重新开始。"],
	"assistantVoicePageEdge":["There’s no page in that direction. Resume to keep browsing.","这个方向没有更多结果。点“继续”可接着浏览。"],
	"assistantVoicePageHelp":["Start the microphone to open a result or continue your search.","开启麦克风，按编号打开结果或继续查找。"],
	"assistantVoicePageInvalid":["Voice paused. Resume and say a number on this page, or say “continue search.”","语音已暂停。请继续语音，然后说当前页的编号或“继续查找”。"],
	"assistantVoicePagePrompt":["Say “open item {number}”, “next page”, “previous page” or “continue search”.","可以说“打开第{number}项”“下一页”“上一页”或“继续查找”。"],
	"assistantVoicePageReturnFailed":["Voice paused. Go back to the conversation to check your results.","语音已暂停。请返回对话查看查找结果。"],
	"assistantVoicePageUnavailable":["Voice paused. Choose a search with more results to turn pages.","语音已暂停。当前查找没有可翻阅的结果页。"],
	"assistantVoicePause":["Pause","暂停"],
	"assistantVoicePreparing":["Your reply is ready. Preparing the audio; the microphone is off.","回复已准备好，正在准备播放；麦克风已关闭。"],
	"assistantVoiceReadingFinished":["Section finished. Microphone off. Open the story for later chapters; Resume returns to voice search.","本章或序言已读完，麦克风已关闭。后续章节请打开故事；继续可回到语音查找。"],
	"assistantVoiceReadingListening":["Listening. Say “continue reading” for the next segment of this memory, “pause” or “stop listening”.","正在聆听。说“继续朗读”可听当前回忆的下一段；也可说“暂停”或“结束语音”。"],
	"assistantVoiceReadingNeedsSelection":["Read a memory segment first, then choose Continue by voice. Microphone off.","请先分段朗读一段回忆，再选择“语音继续”。麦克风已关闭。"],
	"assistantVoiceReadingUnavailable":["Reading paused. Microphone off. Select the current memory’s section reading again.","朗读已暂停，麦克风已关闭。请重新选择当前回忆的分段朗读。"],
	"assistantVoiceReady":["Start voice to keep listening on this page.","开始后，小贾会在本页持续聆听。"],
	"assistantVoiceReply":["Speaking the private reply…","正在播报私密回复…"],
	"assistantVoiceResume":["Resume","继续"],
	"assistantVoiceReview":["Paused. Read the reply, then resume when ready.","已暂停。请先阅读回复，准备好后再继续。"],
	"assistantVoiceScope":["Voice search ended because this page context changed.","页面上下文已改变，语音查找已结束。"],
	"assistantVoiceSkip":["Skip reply and speak","跳过播报，继续说"],
	"assistantVoiceSpeaking":["Speaking the results…","正在播报结果…"],
	"assistantVoiceSpokenEnd":["Voice conversation ended. The microphone is off.","语音对话已结束，麦克风已关闭。"],
	"assistantVoiceSpokenPause":["Paused by voice. Tap Resume when ready; the microphone is off.","已按语音要求暂停，麦克风已关闭。准备好后请点击继续。"],
	"assistantVoiceStart":["Start voice","开始语音"],
	"assistantVoiceTiming":["Last turn timing","上轮用时"],
	"assistantVoiceTimingNote":["Client-observed; includes network wait and local startup, not provider timing.","客户端观测，包含网络等待和本地启动，不代表服务提供方耗时。"],
	"assistantVoiceTimingPlayback":["Playback","语音播放"],
	"assistantVoiceTimingPrepare":["Prepare speech","语音准备"],
	"assistantVoiceTimingRecognition":["Recognition","语音识别"],
	"assistantVoiceTimingRequest":["Assistant request","助手请求"],
	"assistantVoiceTooShort":["That utterance was too short. Voice search paused.","这段语音太短，语音查找已暂停。"],
	"assistantVoiceTranscribing":["Recognizing your request…","正在识别你的请求…"],
	"assistantVoiceUnavailable":["You can type a message while voice is unavailable.","你可以先输入文字，继续和助手聊聊。"],
	"assistantVoiceWorking":["Searching this library…","正在当前相册库中查找…"],
	"assistantWhyMatch":["Why this match?","为什么匹配？"],
	"assistantWhyMatchLabel":["Why did result {n} match?","第 {n} 项结果的匹配说明"],
	"assistantWorking":["Looking in this library…","正在这个相册库中查找…"],
	"assistantWorkspaceClose":["Return","返回"],
	"assistantWorkspaceKicker":["PHOTOHOUSE · PRIVATE ASSISTANT","PHOTOHOUSE · 私密助手"],
	"assistantWrongMedia":["That result is a video. Choose a photo or open the video by its item number.","这一项是视频。请选择照片，或按列表中的编号打开视频。"],
	"autoApprovalActionOff":["Require owner review for","为以下成员改为由主人审核："],
	"autoApprovalActionOn":["Allow automatic approval for","为以下成员允许自动批准："],
	"autoApprovalConflict":["The member or setting changed. Review the refreshed list before trying again.","成员或设置已更改，请查看刷新后的列表再操作。"],
	"autoApprovalDisable":["Require owner review","改为由主人审核"],
	"autoApprovalEnable":["Allow automatic approval","允许自动批准"],
	"autoApprovalHelp":["Automatic approval applies only to future uploads from a member you select here, and only when their phone sends the upload to this library. Existing uploads still need review.","自动批准仅适用于你在此选择的成员今后上传的内容，并且对方必须在手机上将上传目标选为此相册库。此前收到的上传仍需主人审核。"],
	"autoApprovalOff":["New uploads need owner review.","新上传仍需主人审核。"],
	"autoApprovalOn":["Automatic approval is on for future uploads.","已为今后的上传开启自动批准。"],
	"autoApprovalSavedOff":["Future uploads will need owner review.","今后的上传将由主人审核。"],
	"autoApprovalSavedOn":["Automatic approval enabled for future uploads.","已为今后上传开启自动批准。"],
	"autoApprovalUnavailable":["Approval settings are temporarily unavailable.","暂时无法读取自动批准设置。"],
	"autoApprovalUncertain":["The setting could not be confirmed. Check the member row before trying again.","暂时无法确认此设置，请查看成员行中的当前状态后再操作。"],
	"automaticPhotoEmpty":["No automatically approved photos in this library yet.","此相册库暂无自动通过的照片。"],
	"automaticPhotoProgress":["Recent automatic photo approvals","最近自动通过的照片"],
	"automaticPhotoUnavailable":["Automatic photo progress is unavailable.","暂时无法查看自动通过照片的处理进度。"],
	"stoppedVideos":["Videos that couldn’t be prepared for playback","播放准备失败的视频"],
	"stoppedVideoHelp":["The originals are saved. Give the video number to your PhotoHouse administrator. No need to upload again.","原视频已保存，无需重新上传。请把视频编号告诉相册系统管理员，方便排查。"],
	"stoppedVideoEmpty":["No playback failures to show.","暂未发现播放准备失败的视频。"],
	"stoppedVideoUnavailable":["Couldn’t check video status. Try again in a moment.","暂时无法查看视频状态，请稍后重试。"],
	"stoppedVideoUploaded":["Uploaded","上传于"],
	"cancel":["Cancel","取消"],
	"cancelInvite":["Cancel this invitation","取消此邀请"],
	"cancelPendingInvite":["Cancel unused links for this number","撤销此号码的未使用邀请"],
	"cancelled":["Invitation cancelled.","已取消邀请。"],
	"captionConflict":["This photo already has a description.","这张照片已经有描述了。"],
	"captionNote":["Generated descriptions may be inaccurate. Original downloads require separate permission.","自动生成的描述可能不准确。下载原文件需要单独授权。"],
	"captionSaved":["Saved. Thank you.","已保存，谢谢。"],
	"captionsRetry":["Retry description","重试读取描述"],
	"captionsUnavailable":["Description unavailable.","暂时无法读取描述。"],
	"centreActive":["This batch is in progress. See the current file below.","正在上传本批文件，可在下方查看当前进度。"],
	"centreBuffered":["Waiting for a receipt","等待确认回执"],
	"centreConfirm":["All bytes received. Finish to get a receipt.","已收齐文件，请继续提交以获取回执。"],
	"centreLatest":["Showing the 5 most recent transfers.","这里只显示最近 5 项。"],
	"centreNeeds":["Check processing on this page · {count}","本页有 {count} 项处理异常，查看详情"],
	"centrePreparing":["Preparing on this page · {count}","本页有 {count} 项正在处理，查看详情"],
	"centreRemaining":["{size} left to send","还需上传 {size}"],
	"centreResume":["Choose the same original in the browser you used to start the upload. PhotoHouse will check where to resume.","请在开始上传时使用的浏览器中重新选择同一份原件，相册会核对续传位置。"],
	"centreRejoin":["For recent web uploads, select the same originals and choose Resume earlier batch.","最近通过网页上传的文件，可以重新选择原件，点「续传之前的一批」。"],
	"centreAlmost":["{size} left in this file","此文件还需上传 {size}"],
	"centreStored":["{size} of {total} received","已收到 {size}，共 {total}"],
	"centreUnavailable":["Can’t check progress right now. Refresh to try again. Your receipts are separate.","暂时无法查看上传进度，请刷新重试。你仍可单独查看回执。"],
	"changed":["Your access changed. Refresh or contact your library owner.","访问权限已发生变化，请刷新或联系相册主人。"],
	"checkLibrarySession":["Please sign in again to check your access to this library.","请重新登录，确认能否访问这个相册库。"],
	"checking":["Checking your session…","正在检查登录状态…"],
	"chooseDestination":["Choose a destination","选择目标相册库"],
	"choosePerson":["Choose a person","选择人物"],
	"clearFamilyTag":["Close","关闭"],
	"clearFilter":["Clear","清除"],
	"clearPerson":["Close","关闭"],
	"clearSearch":["Show all","显示全部"],
	"clearSelection":["Clear selection","清除选择"],
	"clearTag":["Close","关闭"],
	"close":["Close","关闭"],
	"closeSelection":["Close selection","关闭选择面板"],
	"compareLatest":["Compare latest version","对比最新版本"],
	"confirmArchive":["Put this album away? Nothing is deleted and you can bring it back.","确定收起这个相册吗？不会删除任何内容，之后可以恢复。"],
	"confirmAssignment":["Confirm assignment","确认归属"],
	"confirmDelete":["Remove this story from the library and search? Owner/author history is retained; this is not permanent erasure.","从相册和搜索中移除此故事？作者和主人仍可查看历史记录，此操作并非永久删除。"],
	"confirmDraft":["Save your draft over this latest version? Both versions will remain in history.","确认用你的草稿更新此最新版本？两个版本都会保存在历史记录中。"],
	"confirmFor":["Revoke library access for","撤销以下成员的相册库访问权限："],
	"confirmMove":["Confirm move","确认移动"],
	"confirmRevoke":["Confirm revocation","确认撤销"],
	"confirmUnassign":["Remove this face assignment? The saved person and photo will be kept.","取消此人脸归属？已保存的人物和照片将保留。"],
	"conflict":["Membership changed. Review the refreshed list before trying again.","成员信息已更新，请查看刷新后的列表再操作。"],
	"contributor":["Contributor","协作者"],
	"copyInviteLink":["Copy registration link","复制注册链接"],
	"cover":["Cover","封面"],
	"createAssign":["Create and assign","创建并分配"],
	"createInvite":["Create invitation","生成邀请码"],
	"dateFrom":["From","从"],
	"dateTo":["To","到"],
	"deleteStory":["Remove story","移除故事"],
	"denied":["Access could not be confirmed. Check your details or contact your library owner.","暂时无法确认访问权限。请检查信息或联系相册主人。"],
	"describePhoto":["Describe this photo","为这张照片写一句描述"],
	"destinationLibrary":["To","目标"],
	"discardAlbum":["Discard this unsaved album edit?","放弃尚未保存的相册修改？"],
	"discoveryChanged":["The library changed after this filter was prepared. Refresh the filter snapshot, then retry.","筛选准备完成后，相册库内容已发生变化。请刷新筛选依据后重试。"],
	"discoveryError":["Filtered items could not load. Try again.","暂时无法加载筛选结果，请重试。"],
	"discoveryFilters":["Active filters","当前筛选条件"],
	"discoveryHelp":["Narrow this library by when a photo was taken, a reviewed place, and whether it is a photo or a video. Read-only: nothing here changes or hides a photo.","按拍摄时间、已审核的地点和媒体类型缩小本资料库范围。此处为只读：不会更改或隐藏任何照片。"],
	"discoveryHint":["Choose a date range, named place or media kind, then apply.","请选择日期范围、命名地点或媒体类型，然后应用。"],
	"discoveryNone":["No item in this library matches that filter.","本资料库中没有符合该筛选的内容。"],
	"discoveryRange":["Enter a range whose first date is not after the second.","请输入起始日期不晚于结束日期的范围。"],
	"discoveryResult":["Filtered item","筛选出的内容"],
	"discoveryResults":["{count} matching items","{count} 个符合条件的画面"],
	"discoveryRetry":["Retry filters","重试筛选"],
	"discoveryUpdated":["The library changed. Refresh the filter snapshot, then retry.","相册库内容已变化。请刷新筛选依据后重试。"],
	"discoveryWorking":["Applying filters…","正在应用筛选…"],
	"displayName":["Your name","您的名字"],
	"displayNameHelp":["How your family will see you, up to 64 characters.","家人将以此称呼您，最多 64 个字符。"],
	"download":["Download original","下载原文件"],
	"draftRecovered":["Your unsaved draft was restored in this tab.","已在此标签页恢复未保存的草稿。"],
	"duplicatesHelp":["Photos this library holds more than once, because the same picture was imported twice. Read-only: nothing here deletes, hides or merges a copy.","本家庭库中保存了不止一次的相同照片，通常是因为同一批照片被导入过两次。只读：这里不会删除、隐藏或合并任何一份。"],
	"duplicatesInLibrary":["Photos saved twice","保存了两次的照片"],
	"editAlbum":["Edit album","编辑相册"],
	"editStory":["Edit","编辑"],
	"edited":["Family description","家人描述"],
	"endBrowserSession":["Sign out of this browser","退出当前账号"],
	"enterPassword":["Enter your password.","请输入密码。"],
	"existingSession":["This browser is already signed in. Sign out before switching accounts or joining with an invitation.","此浏览器已有账号登录。要切换账号或使用邀请码注册，请先退出。"],
	"eyebrow":["YOUR FAMILY, TOGETHER","属于我们一家人的回忆"],
	"facesCount":["faces in this library","张本库人脸"],
	"familyMember":["Family member","家人"],
	"familySearchSources":["Family entries","家人提供的内容"],
	"familyStories":["Family stories","家人的故事"],
	"familyTagAssets":["Photos with this family tag","带有此家庭标签的照片"],
	"familyTagsEmpty":["No accepted family note tags in this library yet.","此相册库还没有已接受的家庭留言标签。"],
	"familyTagsHelp":["Labels suggested from family notes and accepted by the library owner. Only photos in this library appear here.","从家庭留言生成、经相册库主人接受的标签。这里只显示此相册库的照片。"],
	"familyTagsTitle":["Family note tags","家庭留言标签"],
	"filterByDate":["Filter by date, places and media","按日期、地点和媒体筛选"],
	"findFamilyTag":["Find a family tag","查找家庭标签"],
	"findPerson":["Find a saved name","查找已保存的人名"],
	"findPersonInLibrary":["Find a person","查找人物"],
	"findTag":["Find a tag","查找标签"],
	"footer":["PhotoHouse · Shared by invitation","PhotoHouse · 受邀共享的家庭相册"],
	"forgetLink":["Use a different invitation","使用其他邀请码"],
	"gallery":["Little moments. Lasting memories.","小小瞬间，长长回忆。"],
	"generated":["Generated description","自动生成的描述"],
	"go":["Go","前往"],
	"goToPage":["Go to page","跳转到页码"],
	"help":["Need an invitation or help signing in? Contact your library owner.","需要邀请码或登录帮助？请联系相册主人。"],
	"history":["History","历史版本"],
	"historyTitle":["Story history","故事的历史版本"],
	"intro":["A private home for family photos. Sign in, or join with the invitation your library owner sent you.","一个私密的家庭相册。登录，或使用相册主人发给你的邀请码加入。"],
	"invalidCode":["Enter the invitation code sent by your library owner.","请输入相册主人发给你的邀请码。"],
	"invalidName":["Enter your name to join.","请输入您的名字后再加入。"],
	"invalidPassword":["Choose a passphrase of 8–128 characters.","请设置 8–128 个字符的密码或短语。"],
	"invalidPhone":["Enter an 11-digit number, or a full international number starting with +.","请输入 11 位号码，或以 + 和国家区号开头的完整号码。"],
	"invitation":["Invitation code","邀请码"],
	"invitationEyebrow":["Family invitation","家庭邀请"],
	"invitationLoginHint":["Sign in with the invited number. You can review the invitation before joining.","请用收到邀请的手机号登录。登录后，由你确认是否加入。"],
	"invitationNewHint":["Use the phone number your family invited. Already have an account? Choose Sign in.","请用受邀手机号注册。已有账号？点“登录”。"],
	"invitationTitle":["Join your family library","加入家人的相册库"],
	"inviteContributorHelp":["Browse, send uploads for review, and create and edit their own stories.","浏览相册、提交照片和视频供审核，还能创建和编辑自己的故事。"],
	"inviteHelp":["Use the code sent for this phone number. An accepted invitation opens that library.","请使用为此手机号码生成的邀请码。验证成功后即可访问对应相册。"],
	"inviteLinkCopied":["Registration link copied. It expires in 24 hours and works only for the invited phone number.","注册链接已复制。有效期为 24 小时，且仅适用于受邀的手机号码。"],
	"inviteLinkCopyFailed":["Could not copy the registration link. You can still send the invitation code privately.","无法复制注册链接。你仍可以私下发送邀请码。"],
	"inviteResultRole":["{role} invitation · {phone}","{role}邀请 · {phone}"],
	"inviteRole":["Choose their access","选择加入身份"],
	"inviteShareFailed":["The share menu is unavailable. You can copy the registration link.","暂时无法打开分享菜单。你可以复制注册链接。"],
	"inviteShareTitle":["PhotoHouse library invitation","PhotoHouse 相册库邀请"],
	"inviteSomeone":["Invite someone to this library","邀请家人加入这个相册库"],
	"inviteViewerHelp":["Browse this library and send uploads for review.","浏览这个相册库，上传照片和视频供主人审核。"],
	"join":["Join with an invitation","使用邀请码加入"],
	"joinedContributorHelp":["You can send photos and videos for review and write your own stories.","你可以提交照片和视频供主人审核，还可以编写自己的故事。"],
	"joinedViewerHelp":["You can browse and send photos and videos for review.","你可以浏览相册，也可以提交照片和视频供主人审核。"],
	"keepDraft":["Keep my draft as the next version","将我的草稿作为下一版本"],
	"libraryLabel":["Library","相册库"],
	"libraryTools":["Explore this library","浏览相册库"],
	"limited":["Too many attempts. Please wait before trying again.","尝试次数过多，请稍后再试。"],
	"linkAccount":["Signed in as {digits}. Wrong number? Sign out and reopen the link. Only join if you know the sender.","当前账号 {digits}。账号不对？请退出登录后重新打开链接。确认是家人发来的邀请再加入。"],
	"linkCheck":["Check libraries","查看相册库"],
	"linkChecked":["Libraries refreshed. If the new library is missing, reopen the invitation link.","已刷新相册库列表。如果没有看到新的相册库，请重新打开邀请链接。"],
	"linkDenied":["This invitation didn’t work. If the number is wrong, sign out and reopen the link. Otherwise, ask the owner for a fresh invitation.","暂时无法使用这份邀请。如果手机号不对，请退出登录后重新打开链接。否则，请相册主人重新邀请你。"],
	"linkDismiss":["Dismiss","暂不加入"],
	"linkInProgress":["Finish your current upload or edit before joining another library.","请先完成当前上传或编辑，再加入其他相册库。"],
	"linkJoin":["Join library","加入相册库"],
	"linkUnconfirmed":["The reply was interrupted. Check your libraries to see if you joined.","连接中断，请查看相册库列表，确认是否已加入。"],
	"loading":["Loading your library…","正在加载相册…"],
	"logoutFailed":["Sign out could not be completed. Your photos are hidden; try Sign out again.","暂时未能完成退出。照片已隐藏，请再次点击退出登录。"],
	"manageMembers":["Review library members","查看相册库成员"],
	"managePeople":["Manage people · Owner","管理人物 · 主人"],
	"matchedAI":["Found in an AI description","来自 AI 描述"],
	"matchedFamily":["Found in family content","来自家人的内容"],
	"matchedLegacy":["Found in an earlier caption edit","来自早期编辑的描述"],
	"mediaAll":["Photos and videos","照片和视频"],
	"mediaImage":["Photos only","仅照片"],
	"mediaKind":["Media","媒体"],
	"mediaVideo":["Videos only","仅视频"],
	"memberRevoked":["Revoked","已撤销"],
	"memoryFamilyHeading":["Family library","家庭相册库"],
	"memoryGroupsRetry":["Retry memory groups","重试回忆组"],
	"memoryMediaRegion":["Photos and videos","照片与视频"],
	"memoryNavFamily":["Family","家庭"],
	"memoryNavHome":["Home","首页"],
	"memoryNavJude":["Jude","小贾"],
	"memoryNavMemoirs":["Memoirs","回忆集"],
	"memoryNavPhotos":["Photos","照片"],
	"memoryNavStories":["Stories","故事"],
	"memoryNavigation":["Memory navigation","回忆导航"],
	"moreCaptions":["Only the first 20 descriptions are shown.","仅显示前 20 条描述。"],
	"moreFaces":["More faces","更多人脸"],
	"moreStories":["More stories","更多故事"],
	"moveAlbums":["Album links stay hidden in the source library.","来源相册库中的相册关联会保留为隐藏状态。"],
	"moveDown":["Move later","向后移动"],
	"moveFaces":["People names from the source library are not shared with the destination.","来源库中的人物姓名不会共享到目标库。"],
	"moveFailed":["The move could not be completed. Refresh and try again.","移动未完成，请刷新后重试。"],
	"moveLimit":["Choose up to 50 memories.","最多选择 50 段回忆。"],
	"moveMemories":["Move memories","移动回忆"],
	"moveMemoriesHelp":["Move up to 50 photos or videos to another family library. Stories move with them.","最多将 50 张照片或视频移动到另一个家庭相册库，故事也会一起移动。"],
	"moveNone":["Choose at least one memory.","请至少选择一段回忆。"],
	"moveReaders":["Only members of the destination library can access the moved items. Existing TV publications are managed separately.","移动后，仅目标库成员可访问这些内容。已发布到电视的内容需单独管理。"],
	"moveRefreshFailed":["The move was completed. Refresh to see the latest library.","移动已完成，请刷新以查看最新相册库。"],
	"moveSelected":["Move selected","移动所选内容"],
	"moveStories":["Stories move with these memories.","这些回忆里的故事会一起移动。"],
	"moveSuccess":["Memories moved. This library has been refreshed.","回忆已移动，当前相册库已刷新。"],
	"moveSummary":["Move summary","移动内容"],
	"moveThisMemory":["Move this memory","移动这段回忆"],
	"moveUnavailable":["Moving is not available for this library.","此相册库暂时不能移动回忆。"],
	"moveUncertain":["Move not confirmed. Retry this confirmation to check its result.","尚未确认移动结果。请重试此次确认以核对结果。"],
	"moveUp":["Move earlier","向前移动"],
	"myUploads":["My uploads","我的上传"],
	"myUploadsEmpty":["No uploads yet. Send photos or videos here or from the PhotoHouse phone app.","暂无上传记录。可在此处或通过 PhotoHouse 手机应用发送照片和视频。"],
	"myUploadsHelp":["Only you can see your upload history. Refresh to check for an update.","只有你能查看自己的上传记录，点击刷新查看最新状态。"],
	"myUploadsUnavailable":["Upload history is unavailable. Please refresh later.","暂时无法查看上传记录，请稍后刷新。"],
	"nameConflict":["This person changed. Review the refreshed record before editing again.","该人物已更改，请查看刷新后的记录再编辑。"],
	"nameSaveFailed":["Save not confirmed. Refresh the record before trying again.","尚未确认保存成功，请刷新记录后再试。"],
	"nameSaved":["Name saved.","姓名已保存。"],
	"nameShortened":["Long existing name: preview shortened.","原姓名较长，此处缩短显示。"],
	"nameUnavailable":["Name editing needs a separate ownership review for this record.","此记录需另行确认归属后才能修改姓名。"],
	"newAlbum":["Create album","创建相册"],
	"newMember":["New account","注册新账号"],
	"newPerson":["Create a new person","创建新人物"],
	"newPersonHelp":["Use an existing saved person when possible. Creating a name does not merge duplicates.","请优先选择已有的人物。创建姓名不会自动合并重名人物。"],
	"next":["Next","下一页"],
	"noAlbums":["No library-owned albums yet. Earlier unowned albums need a reviewed import.","暂无属于本库的相册。旧的未归属相册需经确认后导入。"],
	"noArchivedAlbums":["No album has been put away.","还没有收起任何相册。"],
	"noCaptions":["No description is available yet.","暂时没有描述。"],
	"noDuplicatesInLibrary":["No photo in this library is saved twice.","本家庭库中没有重复保存的照片。"],
	"noFaces":["No detected faces on this asset.","此照片暂无已检测的人脸。"],
	"noLibrary":["No library is currently available. Ask your owner for an invitation.","目前没有可访问的相册库，请向相册主人索取邀请。"],
	"noMatches":["No matching memories. Try another word.","没有找到匹配的回忆，请换个词试试。"],
	"noPeopleInLibrary":["No saved person names in this library yet.","本家庭库还没有保存的人名。"],
	"noPersonPhotos":["No photo in this library is labelled with this person yet.","本家庭库中还没有标记为此人的照片。"],
	"noPhotos":["No photos are available in this library yet.","这个相册库暂时没有可浏览的照片。"],
	"noTaggedAssets":["No photo in this library carries this tag.","本家庭库没有照片带此标签。"],
	"noTagsInLibrary":["No tags in this library yet.","本家庭库还没有标签。"],
	"noUnassignedFaces":["No unassigned faces in this library.","本家庭库中没有未分配的人脸。"],
	"of":["of","/"],
	"openIdentityReview":["Review suggested faces","复核系统建议的人脸"],
	"openPhoto":["Open this photo","打开这张照片"],
	"oralHistory":["Oral history","口述历史"],
	"oralHistoryUnavailable":["Your recordings are unavailable. Reopen this panel to try again.","暂时无法打开你的录音。请重新打开此面板重试。"],
	"originalReadersCount":["with original downloads","位可下载原文件"],
	"other":["Media","媒体"],
	"otherLanguage":["Other / unspecified","其他 / 未指定"],
	"owner":["Owner","主人"],
	"ownerHelp":["Neither role includes original downloads or owner controls.","两种身份都不包含原文件下载或相册库管理权限。"],
	"page":["Page","第"],
	"pageRange":["Enter a page number between 1 and the last page.","请输入有效范围内的页码。"],
	"paperEveryday":["OUR EVERYDAY","我们的日常"],
	"paperMemories":["memories","回忆"],
	"password":["Password","密码"],
	"passwordHelp":["Choose a passphrase of 8–128 characters.","请设置 8–128 个字符的密码或短语。"],
	"pendingInviteCancelled":["Any unused invitation for that number in this library has been cancelled.","此相册库内该号码尚未使用的邀请已撤销。"],
	"peopleAll":["Named and unnamed","已命名与未命名"],
	"peopleDirectoryHelp":["Names saved in this library, with one face photo each. Only the owner can change a name.","本家庭库中已保存的人名，每位配一张人脸照片。只有主人可以修改姓名。"],
	"peopleEmpty":["No matching saved names. Unassigned faces and names not linked to this library are not included yet.","没有匹配的人名。暂不包含未分配的人脸或尚未关联到本家庭库的人名。"],
	"peopleFilter":["Show","显示"],
	"peopleHelp":["Review saved names and faces in this library. Renaming does not merge people or change face assignments.","查看本家庭库中已保存的人名和人脸。修改姓名不会合并人物或更改人脸归属。"],
	"peopleInLibrary":["People in this library","本家庭库的人物"],
	"peopleNamed":["Named only","仅已命名"],
	"peopleUnnamed":["Unnamed only","仅未命名"],
	"personName":["Display name","显示姓名"],
	"personPhotos":["Photos of this person","此人的照片"],
	"personPhotosHelp":["Read-only. A face label is a guess the library made; it can be wrong.","只读。人脸标记是系统自动判断的结果，可能不准确。"],
	"phone":["Phone number","手机号码"],
	"phoneHelp":["China (+86) is the default. For another country, enter + and its country code.","默认中国区号 +86，无需输入。其他国家请填写以 + 和国家区号开头的完整号码。"],
	"photo":["Photo","照片"],
	"photoGrouping":["Grouping","相似照片分组"],
	"photoHashMissing":["No usable hash saved","暂无可用的指纹"],
	"photoHashReady":["Hash saved for grouping","指纹已保存，可供分组使用"],
	"photoHashTask":["Photo hash task","照片指纹任务"],
	"photoHashWaiting":["Waiting on this photo’s hash","正在等这张照片的指纹"],
	"photoStackChooseCover":["Choose cover","设为封面"],
	"photoStackCollapse":["Hide photos","收起照片"],
	"photoStackConflict":["The saved choices changed. The gallery has been refreshed.","已保存的显示方式发生变化，相册已刷新。"],
	"photoStackCount":["{count} photos","{count} 张照片"],
	"photoStackExpand":["Show photos","展开照片"],
	"photoStackFallback":["This server does not provide stack suggestions. Showing all photos.","此服务器暂不支持分组建议，已显示全部照片。"],
	"photoStackHelp":["Suggested groups from this page only. Every photo stays in the gallery.","这是本页照片的建议分组；原照片都会保留。"],
	"photoStackLibraryHelp":["Library-wide photo stacks. These display choices are saved only for you.","全相册分组。此显示方式只保存在你的个人设置中。"],
	"photoStackNearCapture":["Close capture time · similar appearance","拍摄时间接近 · 画面相似"],
	"photoStackPrivate":["Saved display choice · only you can see it","只保存我的显示方式"],
	"photoStackReset":["Reset saved choices","重置已保存的显示方式"],
	"photoStackSameUpload":["Same upload batch · similar appearance","同批上传 · 画面相似"],
	"photoStackSaved":["Your display choice was saved.","已保存你的显示方式。"],
	"photoStackSaving":["Saving your display choice…","正在保存显示方式…"],
	"photoStackShowAll":["Show all photos","显示全部照片"],
	"photoStackShowSeparately":["Show separately","单独显示"],
	"photoStackStack":["Stack similar photos","堆叠相似照片"],
	"photoStackUnavailable":["Stack suggestions are unavailable. Showing all photos.","暂时无法提供分组建议，已显示全部照片。"],
	"photos":["items","项"],
	"pickedLoading":["Opening on this device…","正在本机打开…"],
	"pickedNext":["Next","下一项"],
	"pickedPreview":["Preview","预览"],
	"pickedPreviewFile":["Preview {name}","预览{name}"],
	"pickedPreviewTitle":["Preview on this device","本机预览"],
	"pickedPrevious":["Previous","上一项"],
	"pickedRemove":["Remove {name} from this selection","从本次选择中移除{name}"],
	"pickedUnavailable":["This device can’t preview the file. You can still send it for review.","这台设备无法预览该文件，仍可提交审核。"],
	"picksOffline":["Couldn’t verify your picks. Retry or clear before searching again.","暂时无法核对已选画面。再次搜索前请重试或清空选择。"],
	"placeRemove":["Remove place","移除地点"],
	"placeSearch":["Search","搜索"],
	"placeSearchHelp":["Search the local place catalogue in Chinese or English. Choose a result, then apply your filters.","支持中文、英文及常用别名。请先从本地地点目录选择结果，再应用筛选。"],
	"placeSearchLabel":["Search places","搜索地点"],
	"placeSearchNone":["No matching place in this library’s local catalogue. Try another name.","本库的本地地点目录暂无匹配结果，请尝试其他名称。"],
	"placeSearchTooLong":["Keep the place name within 128 UTF-8 bytes.","地点名称请勿超过 128 个 UTF-8 字节。"],
	"placeSelected":["Selected","已选择"],
	"places":["Places","地点"],
	"placesCount":["items","项"],
	"placesHelp":["Choose a named place from reviewed library metadata. Places are shown only when this library has them.","选择本家庭库已审核元数据中的命名地点。只有本库存在地点信息时才会显示。"],
	"placesLimit":["Choose up to 20 places at a time.","一次最多选择 20 个地点。"],
	"placesLoading":["Loading named places…","正在加载命名地点…"],
	"placesNone":["No named places are available in this library.","本家庭库暂无可用的命名地点。"],
	"placesRetry":["Retry places","重试地点"],
	"placesUnavailable":["Named places are not available for this library.","本家庭库暂不提供命名地点。"],
	"preparationAbsent":["No record yet","尚无记录"],
	"preparationAvailability":["Availability","可用情况"],
	"preparationAwaiting":["Awaiting review","等待审核"],
	"preparationCaptionRecord":["Image description record","影像描述记录"],
	"preparationDead":["Stopped · needs attention","已停止 · 需要关注"],
	"preparationDoNotRetry":["The server has received this upload. A failed or stopped task needs attention; do not upload it again.","服务器已收到此上传。失败或停止的任务需要关注，请勿重复上传。"],
	"preparationFacesRecord":["Face detections","人脸检测记录"],
	"preparationFailed":["Failed · needs attention","失败 · 需要关注"],
	"preparationFinished":["Finished","已完成"],
	"preparationHelp":["Processing details are checked only while this panel is open. A finished task does not mean a preview or playback is available.","仅在此面板打开时查询处理详情。任务显示“已完成”并不代表预览或播放已经可用。"],
	"preparationLoading":["Checking processing details…","正在查询处理详情…"],
	"preparationNA":["Not applicable","不适用"],
	"preparationPending":["Pending","等待处理"],
	"preparationPlaybackAvailability":["Playback","播放"],
	"preparationPresent":["Record present","已有记录"],
	"preparationPreviewAvailability":["Preview","预览"],
	"preparationRecords":["Records","记录情况"],
	"preparationRunning":["Running","正在处理"],
	"preparationStageCaption":["Image description","影像描述"],
	"preparationStageFaces":["Faces","人脸"],
	"preparationStageIndex":["Search task","检索任务"],
	"preparationStagePreview":["Preview","预览"],
	"preparationStageVideoProbe":["Video check","视频检测"],
	"preparationTasksFinished":["Processing tasks finished · availability not verified","处理任务已结束 · 可用情况尚未验证"],
	"preparationTitle":["Processing details","处理详情"],
	"preparationUnavailable":["Processing details are unavailable. Your upload history is still shown.","暂时无法查看处理详情，上传记录仍会显示。"],
	"preparationUnknown":["Status unknown","状态未知"],
	"preparationUnsupported":["Processing details are not supported here. Your upload history is still shown.","此服务暂不支持处理详情，上传记录仍会显示。"],
	"preparationUnverified":["Not verified","尚未验证"],
	"preparationVector":["Search record","检索记录"],
	"preparedPlayback":["Prepared video","已准备的视频"],
	"previewMissing":["Preview unavailable","预览暂不可用"],
	"previous":["Previous","上一页"],
	"readersCount":["destination members","位目标库成员"],
	"receiptAvailable":["Added to a library","已加入相册库"],
	"receiptAwaiting":["Received · awaiting owner review","已收到 · 等待主人审核"],
	"receiptFileNumber":["File {index} of {count}","本批第 {index} 项，共 {count} 项"],
	"receiptHelp":["Approval makes the upload available in its library. Previews and descriptions may take longer.","审核通过后可在相册库查看，预览和描述可能需要更长时间。"],
	"receiptNameHelp":["Only in this tab until you close My uploads or pick more files.","仅本页可见。关闭“我的上传”或重新选文件后清除。"],
	"receiptOpen":["Open","打开"],
	"receiptOpenAfterUpload":["Finish or clear your upload queue before opening a receipt from another library.","请先完成上传或清空上传队列，再打开其他相册库的上传记录。"],
	"receiptShowNames":["Show filenames from this batch","在回执上显示本批文件名"],
	"receiptUnavailable":["Currently unavailable","当前不可用"],
	"recentMemoryGroups":["Saved memory groups","已保存的回忆组"],
	"refresh":["Refresh","刷新"],
	"registerAndJoin":["Create account and join","注册并加入"],
	"rejected":["Rejected","已拒绝"],
	"remove":["Remove","移除"],
	"removedStory":["Story removed.","故事已移除。"],
	"requested":["Requested","待批准"],
	"restoreAlbum":["Bring back","恢复"],
	"restoreDraft":["Use this version as a draft","将此版本用作草稿"],
	"retryPicks":["Retry picks","重试恢复选择"],
	"reviewCancel":["Back to selection","返回选择"],
	"reviewCatalogNotice":["Catalog suggestions can be wrong. Review each face yourself; confirmation records only the faces you select and does not assign or enable search.","目录建议可能有误。请亲自查看每张人脸；确认只记录你选中的人脸，不会更改归属或启用搜索。"],
	"reviewChoose":["Choose the correct saved person, then confirm the correction.","选择正确的已保存人物，并确认更正。"],
	"reviewClip":["Preview video","预览视频"],
	"reviewClipError":["This video couldn’t be previewed. You can leave it pending.","暂时无法预览这个视频。你可以先保留待审核状态。"],
	"reviewClipInfo":["Up to 4 seconds, without sound. Only for review.","仅供审核，最多预览 4 秒，无声。"],
	"reviewClipLabel":["Private video preview, up to 4 seconds without sound","审核专用视频预览，最多 4 秒，无声"],
	"reviewClipLoading":["Preparing your preview…","正在准备预览…"],
	"reviewClipReady":["Silent preview","无声预览"],
	"reviewClipTime":["Silent preview · {time} s","无声预览 · {time} 秒"],
	"reviewConfirmationRequired":["Confirm that each selected face shows this person.","请确认每张已选人脸都显示此人。"],
	"reviewConflict":["The face or person changed. This batch and its selections were cleared. Refresh the review queue before continuing.","人脸或人物信息已变化。本批次和选择已清除，请刷新复核队列后继续。"],
	"reviewContinue":["Review selected faces","复核已选人脸"],
	"reviewCorrectionSaved":["Correction saved. Review the refreshed faces and confirm any again yourself.","更正已保存。请查看刷新后的人脸，并由你重新确认。"],
	"reviewFaces":["Review faces","查看人脸"],
	"reviewLoadFailed":["Could not load this review batch. Refresh the people list and try again.","无法读取复核批次。请刷新人物列表后重试。"],
	"reviewMore":["Load more faces","读取更多人脸"],
	"reviewMove":["Review move","确认移动"],
	"reviewNoSelection":["Select at least one face to continue.","请至少选择一张人脸。"],
	"reviewOpenPhoto":["Open parent photo","打开原照片"],
	"reviewPartial":["Some confirmations may have been recorded, or the result is unknown. This batch and its selections were cleared. Refresh the review queue before continuing; nothing was retried.","部分确认可能已保存，或结果暂不明确。本批次和选择已清除，请刷新复核队列后继续；系统没有自动重试。"],
	"reviewPermission":["Owner permission changed. The batch and its selections were cleared.","主人权限已变化。本批次和选择已清除。"],
	"reviewPhotoUnavailable":["Could not open the parent photo.","无法打开原照片。"],
	"reviewQueueEmpty":["No faces are available in this batch. Load more to continue.","此批次没有可复核的人脸。可继续读取后续批次。"],
	"reviewQueueLoading":["Loading a bounded batch of faces…","正在读取有限批次的人脸…"],
	"reviewQueueTitle":["Review faces suggested for {name}","复核建议属于「{name}」的人脸"],
	"reviewRefresh":["Refresh review queue","刷新复核队列"],
	"reviewSave":["Save visual confirmation","保存目视确认"],
	"reviewSaved":["Visual confirmation recorded for the selected faces.","已记录所选人脸的目视确认。"],
	"reviewSelectFace":["I recognize this person in this face","我确认这张人脸是此人"],
	"reviewSelected":["Selected faces: {count}","已选人脸：{count} 张"],
	"reviewStepCopy":["You are recording that you visually recognized {count} selected face(s) as {name}. This will not change assignments or activate search.","你将记录自己已亲自确认所选 {count} 张人脸是「{name}」。此操作不会更改归属或启用搜索。"],
	"reviewStepTitle":["Confirm visual review","确认目视复核"],
	"reviewWrongPerson":["Wrong person","人物不对"],
	"revision":["Version","版本"],
	"revoke":["Revoke access","撤销访问权限"],
	"revokeHelp":["Revoking access stops future requests to this library. Files already downloaded cannot be recalled.","撤销权限后，对方的新请求将无法访问此相册库。已下载的文件无法收回。"],
	"revoked":["Access revoked.","已撤销访问权限。"],
	"saveAlbum":["Save album","保存相册"],
	"saveCaption":["Save description","保存描述"],
	"saveName":["Save name","保存姓名"],
	"saveStory":["Save story","保存故事"],
	"savedStory":["Story saved.","故事已保存。"],
	"savedTimes":["Saved","保存份数"],
	"search":["Search","搜索"],
	"searchIn":["Search in","搜索范围"],
	"searchMemories":["Find a memory","寻找一段回忆"],
	"selectPerson":["Select this person","选择此人"],
	"selectPhotos":["Choose photos/videos (up to 60)","选择照片或视频（最多 60 项）"],
	"selectedPhotos":["Selected order","已选顺序"],
	"sendCode":["Share the link or code privately. It works for the invited phone number for 24 hours.","请私下分享链接或邀请码，仅限受邀手机号在 24 小时内使用。"],
	"setCover":["Use as cover","设为封面"],
	"shareInviteLink":["Share invitation","分享邀请"],
	"signIn":["Sign in","登录"],
	"signOut":["Sign out","退出登录"],
	"signedOut":["You are signed out.","已退出登录。"],
	"sourceLibrary":["From","来源"],
	"sourcePhoto":["Photo","照片"],
	"storiesCount":["stories","个故事"],
	"storyByline":["Written by (display name)","署名（显示名称）"],
	"storyConflict":["This story changed elsewhere. Your draft is still here. Compare the latest version before saving.","故事已被其他人修改。你的草稿仍在，请先对比最新版本。"],
	"storyCurrent":["Your earlier save was confirmed. A newer version is now shown.","已确认此前的保存。当前显示的是更新的版本。"],
	"storyDeleteError":["Removal not confirmed. Retry Remove story to confirm the same request.","尚未确认移除成功。请再次点击“移除故事”，确认同一次请求。"],
	"storyEmpty":["Every moment has a story. Add yours when you are ready.","每个瞬间都有故事，准备好时，写下你的回忆。"],
	"storyError":["Stories could not load. Reopen this moment to try again.","暂时无法加载故事，请重新打开此照片重试。"],
	"storyEyebrow":["THE STORY BEHIND THE MOMENT","照片背后的故事"],
	"storyInvalid":["Nothing was saved. Check the language, title/byline length and the 64 KiB text limit.","未保存。请检查语言、标题和署名长度，以及 64 KiB 文本限制。"],
	"storyLanguage":["Language of your story","故事的语言"],
	"storyLimit":["No word-count limit. Up to 64 KiB of text; longer entries are rejected, never shortened.","不限制字数。文本最多 64 KiB，超出时明确提示，不会截断。"],
	"storyLoading":["Loading family stories…","正在加载家人的故事…"],
	"storyPanelLoadFailed":["Stories could not load. Try refreshing this panel or reloading PhotoHouse.","故事暂时无法加载，请刷新此面板或重新加载 PhotoHouse。"],
	"storyPanelLoading":["Loading stories…","正在加载故事…"],
	"storyPrivacy":["Shared with this library, not automatically published to TV.","与此相册库的成员共享，不会自动发布到电视。"],
	"storySaveError":["Save not confirmed. Your draft is still here; retry the same save before changing it.","尚未确认保存成功。草稿仍在，请先重试同一次保存，再修改内容。"],
	"storyText":["What would you like to remember?","这一刻，有什么值得记住？"],
	"storyTitle":["Title (optional)","标题（可选）"],
	"storyWorkspaceAlbum":["Shape a story from these frames","用这些画面编排故事"],
	"storyWorkspaceResults":["Shape a story from these results","把这些结果编排成故事"],
	"tagAssets":["Photos with this tag","带此标签的照片"],
	"tagReviewAccept":["Accept tag","接受标签"],
	"tagReviewConflict":["This suggestion changed. Review the refreshed list.","此建议已更新，请查看刷新的列表。"],
	"tagReviewEmpty":["No tags are waiting for review in this library.","此相册库没有待审核的标签。"],
	"tagReviewHelp":["Review suggestions for uploads already added to this library. The original and polished words stay visible; accepted tags can be found in memory search.","审核已加入此相册库的上传内容所生成的标签建议。原文和润色文字仍可查看；接受的标签可在回忆搜索中找到。"],
	"tagReviewReject":["Reject tag","拒绝标签"],
	"tagReviewSaved":["Tag decision saved.","标签审核结果已保存。"],
	"tagReviewSuggested":["Suggested tag","建议标签"],
	"tagReviewTitle":["Review suggested tags","审核建议标签"],
	"tagReviewUnavailable":["Suggested tags could not load. Try Refresh.","暂时无法加载建议标签，请点击刷新。"],
	"tagReviewUncertain":["The decision could not be confirmed. Refresh before trying again.","暂时无法确认审核结果，请先刷新再重试。"],
	"tagline":["A place for our memories","珍藏一家人的时光"],
	"tagsHelp":["Tags already attached to photos in this library. Read-only: no tag can be added or removed here.","本家庭库中照片已附带的标签，仅供查看：此页面不能添加或删除标签。"],
	"tagsInLibrary":["Tags in this library","本家庭库的标签"],
	"thumbnailTask":["Thumbnail task","缩略图任务"],
	"truncated":["Description shortened.","描述已缩短。"],
	"unassignFace":["Remove this assignment","取消此人脸归属"],
	"unassigned":["Unassigned","未分配"],
	"unassignedFaces":["Unassigned faces · Owner worklist","未分配人脸 · 主人工作清单"],
	"unassignedHelp":["Faces that no saved person claims yet, across this library. Assigning one keeps the rest of the list.","本家庭库中尚未归属任何人的人脸。分配其中一张后，清单其余项保持不变。"],
	"unavailable":["PhotoHouse is unavailable. Please try again later.","PhotoHouse 暂时不可用，请稍后重试。"],
	"unavailableMember":["Currently unavailable","当前不可访问"],
	"unnamedPerson":["Unnamed person","未命名人物"],
	"unsavedStory":["Discard your unsaved story?","放弃尚未保存的故事？"],
	"unverifiedByline":["Display name supplied by the author","作者自行填写的显示名称"],
	"updatesApproved":["{count} approved, awaiting a preview","{count} 项已通过，等待预览"],
	"updatesCheckPlayback":["Check playback again","重新检查播放状态"],
	"updatesEarlier":["More on other pages","还有其他页"],
	"updatesError":["Couldn’t refresh updates. Try again.","暂时无法刷新动态，请重试。"],
	"updatesNew":["New","新动态"],
	"updatesOpen":["Open photo","打开照片"],
	"updatesPhoto":["Photo ready to view","照片已可查看"],
	"updatesPhotoApproved":["Photo approved","照片已通过审核"],
	"updatesPreviewNow":["Preview now","立即预览"],
	"updatesPlay":["Play video","播放视频"],
	"updatesPlaybackStopped":["Video approved · Playback preparation stopped","视频已通过审核，播放准备已停止"],
	"updatesPlaybackStoppedHelp":["Your upload is saved. Ask the library owner to check video preparation.","视频已保存，请联系相册库主人检查播放准备情况。"],
	"updatesPlaybackStoppedCount":["Playback needs attention ({count})","{count} 项播放准备已停止"],
	"updatesPrivacy":["A dot marks an unread update. Read marks stay in this browser.","圆点表示未读。已读标记仅保存在此浏览器中。"],
	"updatesRead":["Mark page as read","本页标为已读"],
	"updatesReady":["{count} ready to view","{count} 项可以查看"],
	"updatesScope":["{library} · Uploaded in the last 30 days","{library} · 近 30 天内上传"],
	"updatesSeen":["All read on this page","本页已读"],
	"updatesTitle":["Upload updates","上传动态"],
	"updatesVideo":["Video ready to play","视频已可播放"],
	"updatesWaitPhoto":["Photo approved · Preview pending","照片已通过审核，预览尚未就绪"],
	"updatesWaitVideo":["Video approved · Playback pending","视频已通过审核，暂时还不能播放"],
	"uploadAllReceipts":["My receipts across libraries","我在各相册库的上传回执"],
	"uploadApproved":["Upload approved.","上传已批准。"],
	"uploadApprovedCount":["Approved","已通过"],
	"uploadAwaiting":["In review","待审核"],
	"uploadBy":["Uploaded by","上传者"],
	"uploadBytes":["bytes","字节"],
	"uploadCentre":["Upload centre","上传中心"],
	"uploadCheckInbox":["Approval unconfirmed. Check the refreshed list.","暂时无法确认批准结果，请查看刷新后的列表。"],
	"uploadConflict":["This upload changed. Refresh the list before reviewing it again.","上传内容已变化，请刷新列表后重新审核。"],
	"uploadReject":["Reject upload","拒绝上传"],
	"uploadRejectPrompt":["Reject {item}? It will leave this queue and stay out of the gallery. The original stays private. You can’t undo this here.","拒绝{item}？此项将从审核列表移除，不会加入家庭相册。原文件将私密保留。此操作无法在这里撤销。"],
	"uploadConfirmReject":["Confirm rejection","确认拒绝"],
	"uploadBackToReview":["Back to review","返回审核"],
	"uploadRejected":["Upload rejected. The original stays private.","已拒绝上传，原文件已私密保留。"],
	"uploadRetryReject":["Retry rejection","重试拒绝"],
	"uploadRejectUncertain":["Rejection unconfirmed. Retry this decision or close to refresh the list.","尚未确认拒绝结果。请重试，或关闭以刷新列表。"],
	"uploadRejectCheck":["Rejection unconfirmed. Check the refreshed list.","暂时无法确认拒绝结果，请查看刷新后的列表。"],
	"uploadDecisions":["Approved {approved} · Rejected {rejected} · Skipped {skipped}. Skipped items stay in review.","已批准 {approved} 项，拒绝 {rejected} 项，跳过 {skipped} 项。跳过的内容仍待审核。"],
	"uploadDimensions":["dimensions","尺寸"],
	"uploadEmpty":["No uploads are waiting for review.","暂无等待审核的上传。"],
	"uploadKeepWork":["Finish your uploads or story before going to the gallery.","请先完成当前上传或故事编辑，再前往相册。"],
	"uploadLoading":["Loading upload inbox…","正在加载上传审核…"],
	"uploadOriginalReaders":["Current original readers","当前原文件可读者"],
	"uploadPreviewFailed":["Private preview unavailable. Retry the preview.","私密预览暂不可用，请重试预览。"],
	"uploadReaders":["Current readers","当前可读者"],
	"uploadRestricted":["Upload review is unavailable for this account.","此账号暂不能进行上传审核。"],
	"uploadRetry":["Retry review","重新审核"],
	"uploadRetryApproval":["Retry approval","重试批准"],
	"uploadReview":["Upload review","上传审核"],
	"uploadReviewError":["Uploads could not load. Try again.","暂时无法加载上传，请重试。"],
	"uploadReviewHelp":["Review private uploads before assigning them to this library. Only the library owner with admin authorization can approve an upload.","在将私密上传分配到本家庭库前先进行审核。只有拥有管理员授权的相册库主人可以批准上传。"],
	"uploadReviewPage":["Review this page one at a time","逐条审核本页"],
	"uploadReviewPosition":["Upload review · {number} of {total}","上传审核 · 第 {number} 项，共 {total} 项"],
	"uploadReviewSummary":["Approved {approved} · Skipped {skipped}. Skipped items stay in review.","已批准 {approved} 项，跳过 {skipped} 项。跳过的内容仍待审核。"],
	"uploadSkip":["Skip","跳过"],
	"uploadStoryBusy":["Finish your current edit or resolve the pending save first.","请先完成当前编辑，或确认上次保存的结果。"],
	"uploadStoryChanged":["Access or availability changed. Refresh My uploads and choose again.","权限或画面状态已变化，请刷新“我的上传”后重新选择。"],
	"uploadStoryChecking":["Checking that these items are still available…","正在确认这些画面是否仍可用…"],
	"uploadStoryClear":["Clear","清空"],
	"uploadStoryFull":["Story full. Remove a pick to add a different one.","画面已选满，移除一项后可换选其他画面。"],
	"uploadStoryHint":["Pick up to {limit} approved items across pages. You can change the order in your story.","可以翻页选择，最多选 {limit} 项已通过审核的照片和视频。编写故事时还可以调整顺序。"],
	"uploadStoryPage":["Add to story in page order · {count}","按本页顺序再选 {count} 项"],
	"uploadStoryPick":["Add to story","选入故事"],
	"uploadStoryPicked":["In story · {order}","已选 · 第 {order} 项"],
	"uploadStoryRemove":["Remove {asset} from story picks","从故事选材中移除{asset}"],
	"uploadStoryRetry":["Couldn’t check these items. Your picks are here. Try again.","暂时无法核对画面。已保留选择，请重试。"],
	"uploadStoryRoom":["This page has more items than will fit. Pick up to {count} more individually.","本页画面较多，还可以逐项选择 {count} 项。"],
	"uploadStoryStart":["Tell a story","讲一个故事"],
	"uploadStoryTitle":["Story picks","故事选材"],
	"uploadStoryUndo":["Undo last page selection · {count}","撤销刚选的 {count} 项"],
	"uploadUncertain":["Approval was not confirmed. The same approval can be retried.","尚未确认批准结果。可以使用同一确认再次重试。"],
	"uploadUnfinished":["Unfinished","未完成"],
	"uploadViewApproved":["View in gallery","在相册中查看"],
	"video":["Video","视频"],
	"videoBusy":["The prepared video is busy. Wait before retrying.","准备好的视频当前繁忙，请稍后再试。"],
	"videoChanged":["This video changed. Close it and refresh the library.","此视频已发生变化。请关闭后刷新相册库。"],
	"videoChecking":["Checking protected video…","正在检查受保护的视频…"],
	"videoInterrupted":["Playback was interrupted. Retry the video.","播放已中断，请重试视频。"],
	"videoMomentChanged":["This moment has changed. Search for it again.","这个片段已有变化。请重新查找。"],
	"videoMomentsEmpty":["No matching moments.","没有匹配的片段。"],
	"videoMomentsHeading":["Find a moment in a video","查找视频片段"],
	"videoMomentsLabel":["Moment label","片段关键词"],
	"videoMomentsUnavailable":["Moment search is unavailable.","暂时无法查找片段。"],
	"videoNotPrepared":["This video is not prepared yet.","此视频尚未准备好。"],
	"videoPreparing":["This approved video is still being prepared. Retry when it is ready.","此已批准视频仍在准备中，准备完成后请重试。"],
	"videoRetry":["Retry video","重试视频"],
	"videoRetryLater":["Retry later","稍后重试"],
	"videoUnauthorized":["Your access changed. The video was closed.","访问权限已变化，视频已关闭。"],
	"videoUnavailable":["This prepared video is unavailable.","此准备好的视频暂不可用。"],
	"viewActual":["Actual size","实际大小"],
	"viewAlbum":["This album","当前相册"],
	"viewEditing":["Close the story editor or face review before playing a slideshow.","请先关闭故事编辑或人脸核对面板，再播放幻灯片。"],
	"viewExitFullscreen":["Exit fullscreen","退出全屏"],
	"viewFilmstrip":["Photos in this view","当前视图中的照片"],
	"viewFilmstripItem":["Photo","照片"],
	"viewFit":["Fit","适合窗口"],
	"viewFullscreen":["Fullscreen","全屏"],
	"viewFullscreenControls":["Fullscreen controls","全屏浏览控件"],
	"viewFullscreenFailed":["Fullscreen is unavailable in this browser.","此浏览器暂不支持全屏。"],
	"viewHeight":["Fit height","适合高度"],
	"viewHelp":["Pinch or scroll to zoom. Drag to pan. Keyboard: + / − zoom, arrows pan, 0 fits.","双指捏合或滚轮缩放，拖动平移。键盘：+ / − 缩放，方向键平移，0 适合窗口。"],
	"viewIn":["Zoom in","放大"],
	"viewInterval":["Each preview","每张预览"],
	"viewMemoryGroup":["Memory group","回忆组"],
	"viewNext":["Next photo","下一张"],
	"viewOut":["Zoom out","缩小"],
	"viewPage":["This page","当前页"],
	"viewPause":["Pause slideshow","暂停幻灯片"],
	"viewPlay":["Play slideshow","播放幻灯片"],
	"viewPrevious":["Previous photo","上一张"],
	"viewQuality":["Thumbnail preview. Actual size means preview pixels, not the original photo.","当前为缩略预览。“实际大小”指预览图像素，并非原始照片。"],
	"viewSequenceHelp":["Slideshow uses these previews only; videos are shown as still previews.","幻灯片仅播放此组预览，视频显示为静态预览。"],
	"viewVideoFullscreen":["Fullscreen video","视频全屏"],
	"viewWidth":["Fit width","适合宽度"],
	"viewer":["Viewer","浏览者"],
	"viewerAskDate":["Ask Jude when this was taken","问小贾拍摄日期"],
	"viewerBackToStory":["Back to story","返回故事"],
	"webScreenDenied":["This device couldn’t keep the screen on. Stay on this page to continue uploading.","设备未能保持亮屏。请保持此页面打开，继续上传。"],
	"webScreenHelp":["Up to 30 minutes. Uses more battery and leaves your library visible.","最长 30 分钟。亮屏更耗电，旁人也可能看到相册。"],
	"webScreenOff":["The screen can sleep again. You can turn this back on while uploading.","已恢复自动息屏。如有需要，上传期间可以再次开启。"],
	"webScreenOn":["Screen stays on for up to 30 minutes. Uncheck to turn off early.","已开启，最长 30 分钟。取消勾选即可提前关闭。"],
	"webScreenPending":["Asking this device to keep the screen on…","正在请求保持亮屏…"],
	"webUploadBadFormat":["Choose HEIC, HEIF, JPEG, PNG, MOV or MP4.","请选择 HEIC、HEIF、JPEG、PNG、MOV 或 MP4 文件。"],
	"webUploadBadName":["Rename this file and select it again. Use up to 200 characters.","请重命名后重新选择，文件名最多 200 个字符。"],
	"webUploadBatchProgress":["{done} of {total} finished · {left} remaining","已处理 {done}/{total} 个 · 剩余 {left} 个"],
	"webUploadCancel":["Stop batch","停止本批上传"],
	"webUploadCheckMany":["Check the {rejected} files listed below.","有 {rejected} 个文件需要检查，请查看下方说明。"],
	"webUploadCheckOne":["Check the file listed below.","有 1 个文件需要检查，请查看下方说明。"],
	"webUploadChecking":["Checking file {number} of {total} on this device. Large videos can take several minutes.","正在本机检查第 {number} 个文件，共 {total} 个。长视频可能需要几分钟。"],
	"webUploadClear":["Clear selection","清空所选文件"],
	"webUploadConfirming":["All bytes received · Waiting for confirmation","文件已传完，等待相册确认"],
	"webUploadContacting":["Checking for saved progress on file {number} of {total}…","正在核对第 {number} 个文件的续传位置，共 {total} 个…"],
	"webUploadCountLimit":["Skipped {count} beyond the 100-file limit. Remove files before adding more.","最多可选择 100 个文件，已跳过超出的 {count} 个。请移除部分文件后再添加。"],
	"webUploadCurrent":["Current file","当前文件"],
	"webUploadDestination":["For review in {library}","提交至「{library}」审核"],
	"webUploadDismiss":["Dismiss list","收起并清空此列表"],
	"webUploadDone":["{received} received for review.","已收到 {received} 个待审核文件。"],
	"webUploadKept":["{received} received in total. {count} already received before you resumed.","已收到 {received} 个文件，其中已有 {count} 个回执，未重复发送。"],
	"webUploadPrevious":["Already received","之前已收到"],
	"webUploadDuplicate":["Already received","已收到此文件"],
	"webUploadDuplicates":["{count} repeated selections skipped.","已跳过 {count} 个重复选择。"],
	"webUploadEmpty":["This file is empty. Select a copy that opens on your device.","文件为空。请选择能在本机打开的副本。"],
	"webUploadExceptions":["Skipped files · {count}","选择时跳过了 {count} 个文件"],
	"webUploadFinishing":["Verifying file {number} of {total} on the server…","服务器正在核对第 {number} 个文件，共 {total} 个…"],
	"webUploadFolderLabel":["Add a folder","添加文件夹"],
	"webUploadFormat":["Unsupported format, name or empty file ({count}).","有 {count} 个文件为空，或格式、名称不受支持。"],
	"webUploadGuide":["Keep this page open. If interrupted, sign in to the same library and check My uploads before sending again.","上传时请保持页面打开。中断后请登录同一相册库，先到「我的上传」核对进度。"],
	"webUploadAmbiguous":["No single earlier batch matched this file. Check your receipts. To send a new batch, stop here and select the files again.","无法确定此文件属于之前的哪一批，请先核对回执。如需新上传，请停止本批后重新选择文件。"],
	"webUploadRejoinMismatch":["We couldn’t match the first file to one earlier upload. Nothing sent. Choose an original you already started uploading.","无法确定首个文件属于哪次上传，未发送文件。请先选择之前已开始上传的原件。"],
	"webUploadRejoinUnavailable":["We couldn’t check your earlier upload. Nothing sent. Check My uploads before trying again.","暂时无法核对之前的上传，未发送文件。请先查看「我的上传」再试。"],
	"webUploadRejoin":["Resume earlier batch","续传之前的一批"],
	"webUploadRejoinGuide":["Interrupted in the past 7 days? To resume a web upload, start with a file you already sent. We’ll check the batch and send the rest for review.","过去 7 天内的网页上传中断了？请把已开始上传的原文件放在首位，再点「续传之前的一批」。核对后会继续提交其余文件。"],
	"webUploadHeicRejected":["This HEIC/HEIF photo could not be read. Try a JPEG copy.","无法读取这张 HEIC/HEIF 照片。请尝试上传 JPEG 副本。"],
	"webUploadHeicUnavailable":["HEIC/HEIF processing is temporarily unavailable. Resume later, or stop the batch and add a JPEG copy.","暂时无法处理 HEIC/HEIF 照片。请稍后续传，或停止本批上传后添加 JPEG 副本。"],
	"webUploadHelp":["Choose up to 100 items. Photos (HEIC, HEIF, JPEG, PNG) up to 25 MiB each. Videos (MOV, MP4) up to 16 GiB each. An owner reviews them before sharing.","一次最多选 100 项。照片（HEIC、HEIF、JPEG、PNG）每张不超过 25 MiB，视频（MOV、MP4）每个不超过 16 GiB。相册主人审核后，家人才能看到。"],
	"webUploadInterrupted":["Upload interrupted. Resume in this tab or stop the batch.","上传中断。请在当前标签页继续上传，或停止本批上传。"],
	"webUploadLabel":["Add photos or videos","添加照片或视频"],
	"webUploadLargePhoto":["Choose a photo up to 25 MiB.","请选择不超过 25 MiB 的照片。"],
	"webUploadLargeVideo":["Choose a video up to 16 GiB.","请选择不超过 16 GiB 的视频。"],
	"webUploadLegacy":["This older transfer has no selected library. Resume to finish under the original review rules, or stop the batch.","这份旧上传没有指定相册库。点“继续上传”沿用原审核方式，或停止本批上传。"],
	"webUploadLocalError":["This device couldn’t read file {number} of {total}. If it’s in the cloud, download the original and try again.","本机无法读取第 {number} 个文件，共 {total} 个。如果原件在云端，请下载到本机后重试。"],
	"webUploadNextBatch":["The batch is full. Select this file again in the next batch.","本批已满，请在下一批重新选择此文件。"],
	"webUploadNone":["No files confirmed.","本批暂无上传回执。"],
	"webUploadPause":["Pause upload","暂停上传"],
	"webUploadPaused":["Upload paused. Resume in this tab or stop the batch.","上传已暂停。请在当前标签页继续上传，或停止本批上传。"],
	"webUploadPausedLocal":["File check paused. Resume this file or skip it for now.","本机检查已暂停。你可以继续上传，也可以先跳过此文件。"],
	"webUploadPending":["My uploads · Check status","我的上传 · 核对进度"],
	"webUploadQueue":["{count} selected · {size} total","已选 {count} 个文件 · 共 {size}"],
	"webUploadQueueMore":["Scroll the list to review more files.","滚动列表可查看其余文件。"],
	"webUploadRead":["Checked on this device · {size} · {percent}%","本机已检查 {size} · {percent}%"],
	"webUploadReceived":["Received for review","已收到，待审核"],
	"webUploadRecovery":["This browser remembers an earlier upload. To continue, choose the same files and tap Send for review. We’ll check progress first.","此浏览器保留了上次上传的记录。若要继续，请重新选择原文件，轻点「提交审核」。系统会先核对进度。"],
	"webUploadRejected":["Rejected by the server","服务器拒绝了此文件"],
	"webUploadRemove":["Remove","移除"],
	"webUploadRemoveFile":["Remove {name}","移除 {name}"],
	"webUploadRepeatOne":["1 repeated selection skipped.","已跳过 1 个重复选择。"],
	"webUploadResume":["Resume upload","继续上传"],
	"webUploadRetry":["PhotoHouse is busy. Trying again in {seconds} seconds…","相册正忙，{seconds} 秒后自动重试…"],
	"webUploadRetryFile":["Retry this file","重试此文件"],
	"webUploadScreen":["Keep screen on for this upload","上传期间保持亮屏"],
	"webUploadSend":["Send for review","提交审核"],
	"webUploadSize":["Over the size limit ({count}). Choose a smaller copy.","有 {count} 个文件超过大小限制。请选择较小的副本。"],
	"webUploadSkip":["Skip this file and continue","跳过此文件并继续"],
	"webUploadSkipLast":["Skip this file and finish","跳过此文件并结束"],
	"webUploadSkippedHint":["Skipped on this device. Select this file again to send it later.","已跳过，稍后可重新选择此文件上传。"],
	"webUploadSkippedLocal":["Skipped","已跳过"],
	"webUploadStopUnknown":["The stop could not be confirmed. Try stopping again.","暂时无法确认是否已停止。请稍后重试停止操作。"],
	"webUploadStopBeforeReceipt":["Upload paused. PhotoHouse couldn’t confirm that the upload session was stopped.","上传已暂停。相册暂时无法确认这次上传是否已停止。"],
	"webUploadCheckingStop":["Checking this upload before stopping…","正在核对这次上传，以确认是否可以停止…"],
	"webUploadStopped":["Batch stopped.","已停止本批上传。"],
	"webUploadStored":["Received by PhotoHouse · {size} · {percent}%","相册已收到 {size} · {percent}%"],
	"webUploadTemporary":["This browser can’t remember your progress after you leave. Keep this tab open to resume.","当前浏览器无法在离开页面后保留进度。若要续传，请保持本页面打开。"],
	"webUploadUnlisted":["Showing the first {count} skipped files. Try a smaller selection to check the others.","这里只列出前 {count} 个跳过的文件。请分批选择以查看其余文件。"],
	"webUploadUnnamed":["Unnamed file","未命名文件"],
	"webUploadUnreadable":["PhotoHouse couldn’t read this file. Try a fresh copy that opens on your device.","相册无法读取这个文件。请换一份能在本机打开的副本。"],
	"webUploadWaiting":["Waiting","等待上传"],
	"webUploadWorking":["Sending file {number} of {total}. Keep this page open.","正在上传第 {number} 个文件，共 {total} 个。请保持页面打开。"],
	"welcome":["The moments we keep close.","把美好时光，留在身边。"],
	"welcomeBrowse":["Browse photos","浏览照片"],
	"welcomeJoined":["Welcome to {library}","欢迎加入「{library}」"],
	"working":["Please wait…","请稍候…"],
	"writtenBy":["Written by","作者"],
	"you":["You","你"],
	"yourLibrary":["YOUR FAMILY LIBRARY","我们的家庭相册"]
  };
  const t = key => Object.hasOwn(words,key) ? words[key][state.language==='en'?0:1] : key;
  const myUploadsState={page:1,total:0,load:0,busy:false,preparationController:null,preparationLoad:0,labels:null};
  const webUploadState={plan:null,operation:null,status:null,progress:null,skipped:null,recovery:null,rejections:[]};
  const WEB_UPLOAD_PHOTO_LIMIT=25*1024*1024, WEB_UPLOAD_VIDEO_LIMIT=16*1024**3;
  const WEB_UPLOAD_FILE_COUNT=100, WEB_UPLOAD_CHUNK=4*1024*1024;
  const annotationState={pending:new Map(),capture:null};
  function canReserveRecording(){
	return !annotationState.capture&&!jude.capture&&!jude.captureStarting&&
	  !jude.transcribing&&!memoryCommunity?.isCapturing?.();
  }
  function reserveRecording(){
	if(!canReserveRecording())return null;
	const token={dictationReservation:true,stop:async()=>null};
	annotationState.capture=token;
	return token;
  }
  function claimRecording(token,handle){
	if(annotationState.capture!==token)return false;
	annotationState.capture=handle;
	return true;
  }
  function releaseRecording(token){
	if(annotationState.capture===token)annotationState.capture=null;
  }
  const viewerAnnotationState={page:1,total:0,load:0,batch:null};
  function annotationWav(chunks,total,rate){
	const outputRate=16000,frames=Math.min(60*outputRate,Math.floor(total*outputRate/rate));
	if(frames<1)return null;
	const samples=new Float32Array(total);let offset=0;for(const chunk of chunks){samples.set(chunk,offset);offset+=chunk.length;}
	const wav=new ArrayBuffer(44+frames*2),view=new DataView(wav);const label=(at,value)=>{for(let i=0;i<value.length;i++)view.setUint8(at+i,value.charCodeAt(i));};
	label(0,'RIFF');view.setUint32(4,36+frames*2,true);label(8,'WAVE');label(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,outputRate,true);view.setUint32(28,outputRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);label(36,'data');view.setUint32(40,frames*2,true);
	for(let i=0;i<frames;i++){const position=i*rate/outputRate,left=Math.floor(position),fraction=position-left;const value=Math.max(-1,Math.min(1,(samples[left]||0)*(1-fraction)+(samples[Math.min(left+1,total-1)]||0)*fraction));view.setInt16(44+i*2,value<0?value*32768:value*32767,true);}
	try{return new File([wav],'photohouse-memory.wav',{type:'audio/wav'});}
	finally{samples.fill(0);new Uint8Array(wav).fill(0);}
  }
  function assistantEndpointDetector(sampleRate,{threshold=1200/32768,minVoicedMs=300,trailingSilenceMs=1100,noSpeechMs=8000,maxMs=30000}={}){
	if(!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>192000)throw new RangeError('Invalid sample rate');
	const frameSamples=Math.max(1,Math.round(sampleRate*.01)),minVoiced=Math.ceil(sampleRate*minVoicedMs/1000),tail=Math.ceil(sampleRate*trailingSilenceMs/1000),noSpeech=Math.ceil(sampleRate*noSpeechMs/1000),maximum=Math.ceil(sampleRate*Math.min(maxMs,30000)/1000);
	let total=0,voiced=0,hasSpeech=false,voiceRun=0,silentAfterVoice=0,frameEnergy=0,frameCount=0,finished=null;
	return {push(samples){if(finished)return {status:finished,used:0};if(!(samples instanceof Float32Array))throw new TypeError('Expected Float32Array');let used=0;
	  for(let i=0;i<samples.length&&total<maximum;i++){const value=samples[i];frameEnergy+=value*value;frameCount++;used++;total++;
		if(frameCount>=frameSamples||i===samples.length-1||total===maximum){const rms=Math.sqrt(frameEnergy/frameCount);if(rms>=threshold){voiced+=frameCount;voiceRun+=frameCount;}else voiceRun=0;
		  if(!hasSpeech&&voiced>=minVoiced){hasSpeech=true;silentAfterVoice=0;}
		  else if(hasSpeech){if(voiceRun>=Math.max(1,Math.round(sampleRate*.05)))silentAfterVoice=0;else silentAfterVoice+=frameCount;}
		  frameEnergy=0;frameCount=0;
		  if(hasSpeech&&silentAfterVoice>=tail){finished='UTTERANCE_FINISHED';break;}
		}
	  }
	  if(!finished&&total>=maximum)finished=hasSpeech?'UTTERANCE_FINISHED':(voiced>0?'TOO_SHORT':'LIMIT');
	  else if(!finished&&total>=noSpeech&&!hasSpeech)finished=voiced>0?'TOO_SHORT':'NO_SPEECH';
	  return {status:finished||'CONTINUE',used};
	},get totalSamples(){return total;}};
  }
  async function annotationCapture(onReady,maxSeconds=60,{isCurrent=()=>true,signal,endpointDetector,endpointDetectorFactory,onEndpoint,completedReadingOwner=null}={}){
	if(!Number.isInteger(maxSeconds)||maxSeconds<1||maxSeconds>60)throw new RangeError('Invalid capture duration');
	if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone unavailable');
	const aborted=()=>new DOMException('Capture cancelled','AbortError');
	const current=()=>{try{return !signal?.aborted&&isCurrent()===true;}catch{return false;}};
	if(!current())throw aborted();
	// A foreground continuation may retain only an already completed/released
	// section source. Every active or unrelated audio owner is still stopped.
	const retainCompletedReading=completedReadingOwner&&voiceMemorySourceCurrent(completedReadingOwner)&&
	  completedMemorySegment(completedReadingOwner.operation)&&jude.voiceSession.phase==='listening'&&
	  !jude.activePlayback&&!jude.speechController&&!jude.manualPlayback&&!jude.voicePlayback;
	if(!retainCompletedReading)stopAssistantSpeech();
	memoryCommunity?.stopPlayback?.();window.dispatchEvent(new CustomEvent('photohouse-memory-audio-start'));
	const raceAbort=(promise)=>{
	  if(!signal)return Promise.resolve(promise);
	  if(signal.aborted)return Promise.reject(aborted());
	  return new Promise((resolve,reject)=>{const cancel=()=>reject(aborted());signal.addEventListener('abort',cancel,{once:true});Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));});
	};
	if(signal?.aborted)throw aborted();
	const mediaPromise=Promise.resolve().then(()=>navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}}));
	let stream;
	try{stream=await raceAbort(mediaPromise);}catch(error){if(signal?.aborted)void mediaPromise.then(late=>{for(const track of late.getTracks())try{track.stop();}catch{}}).catch(()=>{});throw error;}
	let context,capture,source,processor,chunks=[],total=0,stopped=false,tracksStopped=false,contextClosed=false,contextClosePromise=Promise.resolve(),captureStopPromise=null;
	// Only foreground calls can submit when silence is detected. Losing the
	// microphone is an interruption, even if Web Audio keeps sending silence.
	const voiceTracks=onEndpoint?stream.getTracks():[];
	const inputProblem=()=>{
	  if(!onEndpoint)return null;
	  if(!voiceTracks.length||voiceTracks.some(track=>track.readyState==='ended'))return 'TRACK_ENDED';
	  return voiceTracks.some(track=>track.muted)?'TRACK_MUTED':null;
	};
	let releaseStartup=null;
	const interrupt=status=>{
	  if(stopped||tracksStopped)return;
	  const notify=current();
	  cancelStartup();
	  if(notify)onEndpoint(status);
	};
	const lostMicrophone=()=>interrupt('TRACK_ENDED');
	const mutedMicrophone=()=>{if(!releaseStartup)interrupt('TRACK_MUTED');};
	const inputAvailable=()=>{if(!inputProblem())releaseStartup?.();};
	const stopTracks=()=>{
	  if(tracksStopped)return;
	  tracksStopped=true;
	  releaseStartup?.();
	  for(const track of voiceTracks){
		track.removeEventListener?.('ended',lostMicrophone);
		track.removeEventListener?.('mute',mutedMicrophone);
		track.removeEventListener?.('unmute',inputAvailable);
	  }
	  for(const track of stream.getTracks())try{track.stop();}catch{}
	};
	const closeContext=()=>{if(contextClosed)return contextClosePromise;contextClosed=true;if(context)try{contextClosePromise=Promise.resolve(context.close()).catch(()=>{});}catch{}return contextClosePromise;};
	const cleanup=()=>{if(processor)processor.onaudioprocess=null;try{source?.disconnect();}catch{}try{processor?.disconnect();}catch{}stopTracks();return closeContext();};
	const clearChunks=()=>{for(const chunk of chunks)chunk.fill(0);chunks=[];total=0;};
	if(!current()){cleanup();throw aborted();}
	const cancelStartup=()=>{if(capture)void capture.stop(false);else void cleanup();};
	signal?.addEventListener('abort',cancelStartup,{once:true});
	try{
	  const initial=inputProblem();
	  if(initial==='TRACK_ENDED'){lostMicrophone();throw aborted();}
	  // Some devices start muted. Keep the original Start pending for up to
	  // the no-speech interval. An unmute after a pause never restarts it.
	  const ready=initial==='TRACK_MUTED'?new Promise(resolve=>{
		const timer=window.setTimeout(()=>interrupt('TRACK_MUTED'),8000);
		releaseStartup=()=>{window.clearTimeout(timer);releaseStartup=null;resolve();};
	  }):null;
	  for(const track of voiceTracks){
		track.addEventListener?.('ended',lostMicrophone);
		track.addEventListener?.('mute',mutedMicrophone);
		if(ready)track.addEventListener?.('unmute',inputAvailable);
	  }
	  const AudioContextType=window.AudioContext||window.webkitAudioContext;context=new AudioContextType();if(endpointDetectorFactory)endpointDetector=endpointDetectorFactory(context.sampleRate);source=context.createMediaStreamSource(stream);processor=context.createScriptProcessor(4096,1,1);
	  capture={get stopped(){return stopped;},stop:keep=>{
		if(captureStopPromise)return captureStopPromise;
		// A final buffer or Done can arrive before the queued track event.
		const interrupted=keep&&inputProblem();
		stopped=true;signal?.removeEventListener('abort',cancelStartup);
		captureStopPromise=(async()=>{
		  await cleanup();
		  if(annotationState.capture===capture)annotationState.capture=null;
		  try{
			if(keep&&!interrupted&&current()){
			  const file=annotationWav(chunks,total,context.sampleRate);onReady(file,capture);return file;
			}
			return null;
		  }finally{clearChunks();}
		})();
		if(interrupted&&current())onEndpoint(interrupted);
		return captureStopPromise;
	  }};
	  processor.onaudioprocess=event=>{
		if(stopped||releaseStartup)return;
		const issue=inputProblem();
		if(issue){interrupt(issue);return;}
		const limit=Math.ceil(context.sampleRate*maxSeconds),remaining=limit-total;
		if(remaining<=0){void capture.stop(true);return;}
		const input=event.inputBuffer.getChannelData(0),slice=input.subarray(0,Math.min(input.length,remaining));
		let accepted=slice.length,status=null;
		if(endpointDetector){const endpoint=endpointDetector.push(slice);accepted=endpoint.used;status=endpoint.status;}
		if(accepted>0){chunks.push(new Float32Array(slice.subarray(0,accepted)));total+=accepted;}
		if(endpointDetector&&status&&status!=='CONTINUE'){void capture.stop(status==='UTTERANCE_FINISHED');try{onEndpoint?.(status);}catch{}}
		else if(total>=limit)void capture.stop(true);
	  };
	  source.connect(processor);processor.connect(context.destination);
	  const resume=Promise.resolve().then(()=>context.resume());
	  await raceAbort(ready?Promise.all([resume,ready]):resume);
	  const issue=inputProblem();
	  if(!stopped&&issue){interrupt(issue);throw aborted();}
	  if(!current()){await capture.stop(false);throw aborted();}
	  return capture;
	}catch(error){if(capture)await capture.stop(false);else{signal?.removeEventListener('abort',cancelStartup);await cleanup();clearChunks();}throw error;}
  }
  async function memoryCommunityCapture(onReady,maxSeconds=60,options={}){
	const signal=options.signal,isCurrent=typeof options.isCurrent==='function'?options.isCurrent:()=>true;
	const current=()=>{try{return !signal?.aborted&&isCurrent()===true;}catch{return false;}};
	if(!current())throw new DOMException('Capture cancelled','AbortError');
	if(annotationState.capture||jude.captureAttempt||jude.captureStarting||jude.capture||
	  jude.transcribing||jude.transcriptionController||jude.transcriptReviewPending)throw new Error('Microphone already in use');
	const controller=new AbortController();
	const relayAbort=()=>{if(!controller.signal.aborted)controller.abort();};
	const detach=()=>signal?.removeEventListener('abort',relayAbort);
	signal?.addEventListener('abort',relayAbort,{once:true});
	const reservation={memoryCommunityCapture:true,stopped:false,stop:async()=>{
	  if(reservation.stopped)return null;
	  reservation.stopped=true;detach();if(!controller.signal.aborted)controller.abort();
	  if(annotationState.capture===reservation)annotationState.capture=null;
	  return null;
	}};
	annotationState.capture=reservation;
	try{
	  const handle=await annotationCapture(onReady,maxSeconds,{...options,signal:controller.signal,
		isCurrent:()=>!reservation.stopped&&!controller.signal.aborted&&current()});
	  if(annotationState.capture!==reservation||reservation.stopped||!current()){
		try{await handle?.stop(false);}finally{if(annotationState.capture===reservation)annotationState.capture=null;detach();}
		throw new DOMException('Capture cancelled','AbortError');
	  }
	  if(!handle||typeof handle.stop!=='function')throw new Error('Capture unavailable');
	  if(handle.stopped){
		if(annotationState.capture===reservation)annotationState.capture=null;
		reservation.stopped=true;detach();throw new Error('Capture already stopped');
	  }
	  const rawStop=handle.stop;
	  handle.stop=async keep=>{detach();return rawStop.call(handle,keep);};
	  annotationState.capture=handle;
	  return handle;
	}catch(error){
	  reservation.stopped=true;detach();if(!controller.signal.aborted)controller.abort();
	  if(annotationState.capture===reservation)annotationState.capture=null;
	  throw error;
	}
  }
  function clearMyUploads(){
	pickedPreview.close();
	uploadCentre.clear();
	$('upload-preparation-jump').hidden=true;
	if(webUploadState.plan?.batch)webUploadState.plan.forgetNames=true;
	clearReceiptNames();
	uploadStory.beginPage();
	uploadStory.reset();
	if(annotationState.capture)void annotationState.capture.stop(false);
	$('my-uploads-list').querySelector('.annotation-dialog[open]')?.close();
	myUploadsState.load++;myUploadsState.page=1;myUploadsState.total=0;myUploadsState.busy=false;
	cancelUploadPreparation();$('my-uploads-panel').open=false;$('my-uploads-list').replaceChildren();$('my-uploads-status').textContent='';$('my-uploads-pages').hidden=true;$('my-uploads-refresh').disabled=false;annotationState.pending.clear();
  }
  function uploadSize(bytes){
	if(bytes<1024)return bytes+' B';
	const unit=bytes>=1024**4?4:bytes>=1024**3?3:bytes>=1024**2?2:1;
	return (bytes/1024**unit).toFixed(1)+' '+['B','KiB','MiB','GiB','TiB'][unit];
  }
  function webUploadText(key,values){
	return t(key).replace(/\{([a-z]+)\}/g,(_,name)=>String(values[name]));
  }
  // The server owns the offset. Never reconstruct transfer state from the
  // local pointer count or from this page of completed receipts.
  const webRecoveryProfile='web-review-v1',webRecoveryHeader='X-PhotoHouse-Upload-Recovery';
  const uploadCentre=(()=>{
	const panel=$('upload-centre'),message=$('upload-centre-message'),files=$('upload-centre-files');
	const counts=$('upload-centre-counts'),pending=$('upload-centre-pending');
	const jump=$('upload-preparation-jump');
	let controller=null,recovery=null;
	function clear(){
	  recovery=null;
	  controller?.abort();controller=null;
	  counts.hidden=pending.hidden=panel.hidden=true;
	  for(const node of counts.querySelectorAll('dd'))node.textContent='';
	  for(const id of ['library','remaining','resume','message'])$('upload-centre-'+id).textContent='';
	  files.replaceChildren();
	}
	function valid(data,library){
	  const count=n=>Number.isSafeInteger(n)&&n>=0;
	  if(!preparationKeys(data,'library_id,unfinished,remaining_bytes,awaiting_review,approved,items')||
		 data.library_id!==library||![data.unfinished,data.remaining_bytes,data.awaiting_review,data.approved].every(count)||
		 !Array.isArray(data.items)||data.items.length!==Math.min(5,data.unfinished))return false;
	  let left=0;
	  for(const row of data.items){
		if(!preparationKeys(row,'kind,bytes,offset,created_at')||!['image','video'].includes(row.kind)||
		   !count(row.bytes)||!row.bytes||row.bytes>(row.kind==='video'?WEB_UPLOAD_VIDEO_LIMIT:256*1024**2)||
		   !count(row.offset)||row.offset>row.bytes||
		   typeof row.created_at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.created_at)||
		   !Number.isFinite(Date.parse(row.created_at)))return false;
		left+=row.bytes-row.offset;
	  }
	  return data.remaining_bytes>=left&&data.remaining_bytes<=left+(data.unfinished-data.items.length)*WEB_UPLOAD_VIDEO_LIMIT;
	}
	function render(data){
	  $('upload-unfinished').textContent=data.unfinished;
	  $('upload-awaiting').textContent=data.awaiting_review;
	  $('upload-approved-count').textContent=data.approved;
	  counts.hidden=false;message.textContent='';
	  if(!data.unfinished)return;
	  $('upload-centre-remaining').textContent=data.remaining_bytes?
		webUploadText('centreRemaining',{size:uploadSize(data.remaining_bytes)}):t('centreBuffered');
	  for(const item of data.items){
		const row=el('li'),label=el('span');
		const stored=el('span'),meter=el('progress');
		const kind=item.kind==='image'?'photo':'video';
		const date=new Date(item.created_at).toLocaleString(state.language==='zh'?'zh-CN':'en',
		  {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
		label.textContent=t(kind)+' · '+date;
		const size=uploadSize(item.offset),total=uploadSize(item.bytes);
		stored.textContent=item.offset===item.bytes?t('centreConfirm'):size===total?
		  webUploadText('centreAlmost',{size:uploadSize(item.bytes-item.offset)}):webUploadText('centreStored',{size,total});
		meter.max=item.bytes;meter.value=item.offset;
		meter.setAttribute('aria-label',label.textContent+' · '+stored.textContent);
		row.append(label,stored,meter);files.append(row);
	  }
	  $('upload-centre-resume').textContent=[data.unfinished>5?t('centreLatest'):'',
		!webUploadState.plan?.batch?t(recovery?'centreRejoin':'centreResume'):''].filter(Boolean).join(' ');
	  pending.hidden=false;
	}
	async function read(library,epoch,signal){
	  let supported=false;
	  const data=await request('/uploads?centre_for='+encodeURIComponent(library),{epoch,signal,
		onResponse:response=>{supported=response.headers.get(webRecoveryHeader)===webRecoveryProfile;}});
	  if(!valid(data,library))throw new Error('Invalid upload totals');
	  return {data,recover:supported&&Boolean(data.unfinished||data.awaiting_review||data.approved)};
	}
	function begin(){
	  clear();
	  panel.hidden=false;$('upload-centre-library').textContent=currentLibraryName();
	  message.textContent=t(webUploadState.operation?'centreActive':'loading');
	}
	// Counts and processing shortcuts sit above the receipt controls. A late
	// update must not move a button between press and release. Keep native
	// click and drag-away cancellation, deferring only the layout change.
	function afterUploadPress(signal){
	  if(signal.aborted||!$('my-uploads-panel').querySelector(':active'))return;
	  return new Promise(resolve=>{
		const events=['pointerup','pointercancel','keyup','blur','pagehide'];
		const finish=()=>{
		  for(const name of events)window.removeEventListener(name,finish,true);
		  signal.removeEventListener('abort',finish);
		  setTimeout(resolve,0);
		};
		for(const name of events)window.addEventListener(name,finish,true);
		signal.addEventListener('abort',finish,{once:true});
	  });
	}
	async function refresh(){
	  if(state.locked||!state.profile||!state.library||!$('my-uploads-panel').open){clear();return;}
	  begin();
	  if(webUploadState.operation)return;
	  const library=state.library,epoch=state.generation,account=state.profile.account_id;
	  const task=controller=new AbortController();
	  const current=()=>controller===task&&!stale(epoch)&&account===state.profile?.account_id&&
		state.library===library&&!state.locked&&$('my-uploads-panel').open;
	  const timeout=setTimeout(()=>task.abort(),12000);
	  try{
		const {data,recover}=await read(library,epoch,task.signal);
		await afterUploadPress(task.signal);
		if(!current())return;
		recovery=recover;
		render(data);
		renderWebUpload();
	  }catch(error){
		if(!current())return;
		if(error.status===401||error.status===403){clear();await failure(error,epoch);return;}
		message.textContent=t('centreUnavailable');
	  }finally{
		clearTimeout(timeout);
		if(controller===task)controller=null;
	  }
	}
	// The processing endpoint reports one receipt page, not library totals.
	function processing(){
	  const cards=$('my-uploads-list');
	  const urgent=cards.querySelectorAll('[data-processing="attention"]');
	  const group=urgent.length?urgent:cards.querySelectorAll('[data-processing="active"]');
	  jump.hidden=!group.length;
	  jump.textContent=group.length?webUploadText(urgent.length?'centreNeeds':'centrePreparing',{count:group.length}):'';
	}
	onClick(jump,()=>{
	  const box=$('my-uploads-list').querySelector('[data-processing="attention"]')||
		$('my-uploads-list').querySelector('[data-processing="active"]');
	  if(box){box.open=true;box.querySelector('summary').focus();box.scrollIntoView({block:'center'});}
	});
	async function totals(library,epoch,signal){
	  const result=await request('/uploads?centre_for='+encodeURIComponent(library)+'&view=counts',
		{epoch,signal,extraHeaders:{'X-CSRF-Token':state.csrf}});
	  if(!preparationKeys(result,'library_id,unfinished,awaiting_review,approved')||result.library_id!==library||
		![result.unfinished,result.awaiting_review,result.approved].every(n=>Number.isSafeInteger(n)&&n>=0)){
		throw new Error('Invalid upload counts');
	  }
	  return result;
	}
	return {clear,refresh,processing,totals,afterUploadPress,get recovery(){return recovery;}};
  })();
  // Approval, playback preparation stopping, and readiness are distinct events.
  // Persist only opaque acknowledgements. Server responses always own the list.
  const uploadUpdates=(()=>{
	const box=$('upload-updates'),toggle=$('upload-updates-toggle'),panel=$('upload-updates-panel');
	const summary=$('upload-updates-summary'),list=$('upload-updates-list'),status=$('upload-updates-status');
	const mark=$('upload-updates-read'),prev=$('upload-updates-prev'),next=$('upload-updates-next');
	const jump=$('upload-updates-jump');
	const storage='photohouse.upload.read.v1',ttl=30*86400000;
	let task=null,timer=null,snapshot=null,memory=[],delay=60000,noticeVersion=2;
	function markers(){
	  let entries=memory;
	  try{
		const raw=localStorage.getItem(storage);
		if(raw&&raw.length<65536){
		  const stored=JSON.parse(raw);
		  if(Array.isArray(stored))entries=stored.concat(memory);
		}
	  }catch{/* Private browsing can disable storage. */}
	  const now=Date.now();
	  return new Map(entries.filter(row=>Array.isArray(row)&&row.length===2&&
		typeof row[0]==='string'&&/^[0-9a-f]{64}$/.test(row[0])&&
		Number.isSafeInteger(row[1])&&row[1]>now&&row[1]<=now+ttl));
	}
	function acknowledge(){
	  if(!snapshot||!enabled())return;
	  const seen=markers(),until=Date.now()+ttl;
	  for(const row of snapshot.items){
		seen.set(row.approval,until);
		seen.set(row.key,until);
	  }
	  memory=Array.from(seen).slice(-512);
	  try{localStorage.setItem(storage,JSON.stringify(memory));memory=[];}catch{}
	  render();
	  toggle.focus({preventScroll:true});
	}
	function enabled(){
	  return !!state.profile&&!!state.library&&!state.locked&&!document.hidden&&!$('my-uploads-open').hidden;
	}
	function clear(){
	  clearTimeout(timer);task?.abort();task=null;snapshot=null;delay=60000;
	  box.hidden=panel.hidden=jump.hidden=true;jump.textContent='';box.classList.remove('has-updates');
	  toggle.setAttribute('aria-expanded','false');
	  box.removeAttribute('aria-busy');list.replaceChildren();
	  $('upload-updates-scope').textContent=$('upload-updates-page').textContent=summary.textContent=status.textContent='';
	}
	function valid(data,library,page,version){
	  const ids=new Set();
	  return preparationKeys(data,'library_id,page,has_more,pending,items')&&data.library_id===library&&data.page===page&&
		typeof data.has_more==='boolean'&&typeof data.pending==='boolean'&&Array.isArray(data.items)&&
		data.items.length<=8&&(!data.has_more||data.items.length===8)&&data.items.every(item=>{
		  if(!preparationKeys(item,'asset_id,kind,created_at,stage')||typeof item.asset_id!=='string'||
			!/^[1-9][0-9]{0,18}$/.test(item.asset_id)||BigInt(item.asset_id)>9223372036854775807n||
			ids.has(item.asset_id)||!['image','video'].includes(item.kind)||
			(!['approved','ready'].includes(item.stage)&&!(version===2&&item.kind==='video'&&item.stage==='playback_stopped'))||
			!Number.isSafeInteger(item.created_at)||item.created_at<0||item.created_at>253402300799)return false;
		  ids.add(item.asset_id);return true;
		});
	}
	function render(){
	  if(!enabled()||!snapshot)return;
	  const {page,items,has_more,onDemand}=snapshot,seen=markers(),content=document.createDocumentFragment();
	  // Keep the viewer on this page's ready photos, in the contributor's
	  // receipt order. Videos always open separately and wait for Play.
	  const photos=items.filter(item=>item.kind==='image'&&item.stage==='ready')
		.map(item=>({id:item.asset_id,kind:item.kind}));
	  const date=new Intl.DateTimeFormat(state.language==='zh'?'zh-CN':'en',
		{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
	  let approvals=0,previews=0,stopped=0;
	  for(const item of items){
		const video=item.kind==='video',ready=item.stage==='ready',isNew=!seen.has(item.key);
		const playbackStopped=item.stage==='playback_stopped';
		const canPreview=onDemand&&!video&&item.stage==='approved';
		const row=el('li'),copy=el('div');
		const title=el('strong'),detail=el('span');
		const name=assetLabel({id:item.asset_id,kind:item.kind});
		const pendingPhoto=canPreview?'updatesPhotoApproved':'updatesWaitPhoto';
		title.textContent=t(playbackStopped?'updatesPlaybackStopped':ready?(video?'updatesVideo':'updatesPhoto'):(video?'updatesWaitVideo':pendingPhoto));
		detail.textContent=name+' · '+date.format(item.created_at*1000);
		if(isNew){
		  row.className='unread';
		  row.setAttribute('aria-label',t('updatesNew')+' · '+name);
		  if(ready)previews++;else if(playbackStopped)stopped++;else approvals++;
		}
		copy.append(title,detail);row.append(copy);row.dataset.asset=item.asset_id;row.dataset.stage=item.stage;
		if(ready||canPreview){
		  const open=el('button');open.className=canPreview?'quiet':'primary';open.type='button';
		  open.textContent=t(canPreview?'updatesPreviewNow':video?'updatesPlay':'updatesOpen');
		  open.setAttribute('aria-label',open.textContent+' · '+name);
		  onClick(open,()=>{
			if(!row.isConnected||!enabled()||state.busy||$('viewer').open||!abandonStory())return;
			const asset={id:item.asset_id,kind:item.kind};
			// A temporary preview is a single, explicit viewer request. Keep
			// both the prepared sequence and the later ready dot independent.
			if(canPreview)void openAsset(asset,{origin:'uploadPreview'});
			else if(video)void openAsset(asset);
			else void openAsset(asset,{sequence:photos,origin:'uploadUpdates'});
		  });
		  row.append(open);
		}else if(playbackStopped){
		  const help=el('span'),check=el('button');
		  help.textContent=t('updatesPlaybackStoppedHelp');copy.append(help);
		  check.type='button';check.className='quiet';check.textContent=t('updatesCheckPlayback');
		  check.setAttribute('aria-label',check.textContent+' · '+name);
		  onClick(check,()=>{if(row.isConnected&&enabled()&&!task)void refresh(page);});
		  row.append(check);
		}
		content.append(row);
	  }
	  const counts=[stopped?webUploadText('updatesPlaybackStoppedCount',{count:stopped}):'',
		previews?webUploadText('updatesReady',{count:previews}):'',
		approvals?webUploadText('updatesApproved',{count:approvals}):''].filter(Boolean);
	  const message=counts.length?counts.join(' · '):t('updatesSeen');
	  const focus=list.contains(document.activeElement)?document.activeElement.closest('li')?.dataset.asset:null;
	  list.replaceChildren(content);
	  box.hidden=false;box.classList.toggle('has-updates',!!counts.length);
	  summary.textContent=message+(has_more||page>1?' · '+t('updatesEarlier'):'');
	  $('upload-updates-scope').textContent=webUploadText('updatesScope',{library:currentLibraryName()});
	  $('upload-updates-pages').hidden=!has_more&&page===1;
	  $('upload-updates-page').textContent=t('page')+' '+page;
	  prev.disabled=page===1;next.disabled=!has_more;mark.disabled=!counts.length;
	  const announcement=t('updatesTitle')+' · '+message;
	  jump.hidden=!counts.length;jump.textContent=counts.length?announcement:'';
	  if(status.textContent!==announcement&&(counts.length||status.textContent))status.textContent=announcement;
	  if(focus)(list.querySelector('[data-asset="'+focus+'"] button')||toggle).focus({preventScroll:true});
	}
	function schedule(){
	  clearTimeout(timer);
	  timer=setTimeout(()=>{
		if(!enabled())return;
		if(webUploadState.operation||state.busy||$('viewer').open){schedule();return;}
		void refresh(panel.hidden?1:snapshot?.page||1,true);
	  },delay);
	}
	async function refresh(page=1,automatic=false){
	  if(!enabled())return;
	  clearTimeout(timer);
	  task?.abort();
	  const controller=task=new AbortController(),epoch=state.generation,profile=state.profile,library=state.library;
	  const current=()=>task===controller&&!stale(epoch)&&enabled()&&profile===state.profile&&library===state.library;
	  box.setAttribute('aria-busy','true');
	  const timeout=setTimeout(()=>controller.abort(),15000);
	  try{
		const path='/uploads?'+new URLSearchParams({updates_for:library,page:String(page)});
		let version=noticeVersion,data,onDemand=false;
		const options={epoch,signal:controller.signal,onResponse:response=>{
		  onDemand=version===2&&response.ok&&response.headers.get('X-PhotoHouse-Photo-Preview')==='on-demand-v1';
		}};
		try{data=await request(path+(version===2?'&version=2':''),options);}
		catch(error){
		  if(version!==2||error.status!==400||!current())throw error;
		  version=1;
		  data=await request(path,options);
		}
		if(!current())return;
		if(!valid(data,library,page,version))throw new Error('Invalid updates');
		noticeVersion=version;
		if(!data.items.length&&page>1)return refresh(1);
		const scope=await uploadScope();
		const items=await Promise.all(data.items.map(async item=>{
		  const fields=[storage,scope,item.asset_id,item.kind,item.created_at];
		  const approval=await uploadFingerprint([...fields,'approved']);
		  const key=item.stage==='approved'?approval:await uploadFingerprint([...fields,item.stage]);
		  return {...item,approval,key};
		}));
		if(!current())return;
		const same=snapshot?.page===page&&snapshot.onDemand===onDemand&&snapshot.has_more===data.has_more&&
		  items.length===snapshot?.items.length&&items.every((item,i)=>snapshot.items[i].key===item.key);
		if(!items.length)clear();
		else{
		  snapshot={...data,items,onDemand};
		  if(!same||!automatic)render();
		}
		delay=same&&automatic?Math.min(300000,delay*2):60000;
		if(data.pending||items.some(item=>item.stage==='approved'))schedule();
	  }catch(error){
		if(!current())return;
		if(error.status===401||error.status===403){
		  clear();
		  if(error.status===401)await failure(error,epoch);
		  return;
		}
		// Never display stale links after a failed check. A missing feature
		// on older servers must not block the gallery or receipt list.
		const retry=![400,404,405].includes(error.status);
		const wasOpen=!panel.hidden,hadFocus=box.contains(document.activeElement);
		const hadUpdates=wasOpen||snapshot||automatic;
		clear();
		if(wasOpen&&retry){
		  box.hidden=panel.hidden=false;
		  toggle.setAttribute('aria-expanded','true');
		  $('upload-updates-pages').hidden=mark.disabled=true;
		  status.textContent=summary.textContent=t('updatesError');
		  if(hadFocus)toggle.focus({preventScroll:true});
		}
		if(retry&&(hadUpdates||error.status===429)){delay=300000;schedule();}
	  }finally{
		clearTimeout(timeout);
		if(task===controller){task=null;box.removeAttribute('aria-busy');}
	  }
	}
	onClick(toggle,()=>{
	  panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));
	  if(panel.hidden&&snapshot?.page>1)void refresh(1);
	});
	onClick(jump,()=>{
	  if(!enabled()||!snapshot)return;
	  if(panel.hidden)toggle.click();
	  toggle.focus({preventScroll:true});box.scrollIntoView({block:'start'});
	});
	onClick(prev,()=>{if(snapshot?.page>1)void refresh(snapshot.page-1);});
	onClick(next,()=>{if(snapshot?.has_more)void refresh(snapshot.page+1);});
	onClick(mark,acknowledge);
	onClick($('upload-updates-refresh'),()=>void refresh(snapshot?.page||1));
	window.addEventListener('storage',event=>{if(event.key===storage)render();});
	function onGalleryChange(){
	  // Gallery paging aborts shared requests, but keeps the same signed-in scope.
	  if(task){task.abort();task=null;box.removeAttribute('aria-busy');schedule();}
	}
	return {clear,refresh,render,onGalleryChange};
  })();
  function uploadDisplayName(file){
	return file.name.replace(/[\u202a-\u202e\u2066-\u2069]/g,'')||t('webUploadUnnamed');
  }
  function renderWebUploadQueue(){
	const plan=webUploadState.plan;
	const files=plan?.files||[];
	const list=$('web-upload-queue-files'),scroll=list.scrollTop;
	const rows=document.createDocumentFragment();
	for(const [index,entry] of files.entries()){
	  const row=el('li');
	  const info=el(plan.batch?'div':'button');
	  const name=el('strong');
	  const label=uploadDisplayName(entry.file);
	  name.dir='auto';name.className='upload-queue-name';name.textContent=label;
	  const meta=el('small');
	  meta.textContent=uploadSize(entry.file.size);
	  if(!plan.batch){
		info.type='button';info.className='upload-pick-preview';
		info.setAttribute('aria-label',webUploadText('pickedPreviewFile',{name:label}));
		onClick(info,()=>pickedPreview.open(entry));
		// Keep the camera number and extension visible even in a long batch.
		const suffix=label.match(/\d{0,4}\.(?:jpe?g|png|heic|heif|mp4|mov)$/i)?.[0];
		if(suffix&&label.length>16){
		  const stem=el('span'),ending=el('bdi');
		  stem.textContent=label.slice(0,-suffix.length);
		  ending.dir='ltr';ending.textContent=suffix;
		  name.classList.add('upload-split-name');name.replaceChildren(stem,ending);
		}else if(suffix){
		  const dot=label.lastIndexOf('.');
		  name.replaceChildren(label.slice(0,dot),el('wbr'),label.slice(dot));
		}
		const icon=$(entry.kind==='video'?'media-video-icon':'media-photo-icon');
		meta.prepend(icon.content.cloneNode(true),t('pickedPreview')+' · ');
	  }
	  info.append(name,meta);row.append(info);
	  if(plan.batch){
		const result=el('span');
		result.className='upload-queue-result';
		const key=entry.result||(index===plan.index?'webUploadCurrent':'webUploadWaiting');
		result.classList.toggle('upload-queue-heic-rejection',key==='webUploadHeicRejected');
		result.textContent=t(key);
		row.append(result);
	  }else{
		const remove=el('button');
		remove.type='button';remove.className='quiet upload-pick-remove';
		remove.textContent=t('webUploadRemove');
		remove.setAttribute('aria-label',webUploadText('webUploadRemoveFile',{name:label}));
		onClick(remove,()=>removeWebUploadSelection(entry));
		row.append(remove);
	  }
	  rows.append(row);
	}
	list.replaceChildren(rows);list.scrollTop=scroll;
	list.classList.toggle('upload-queue-scroll',files.length>3);
	$('web-upload-queue-more').hidden=files.length<=3;
	const bytes=files.reduce((total,{file})=>total+file.size,0);
	$('web-upload-queue-summary').textContent=files.length?
	  webUploadText('webUploadQueue',{count:files.length,size:uploadSize(bytes)}):'';
	renderUploadIssues();
  }
  function renderUploadIssues(){
	const {skipped,rejections}=webUploadState;
	const section=$('web-upload-exceptions'),limit=$('web-upload-unlisted');
	section.hidden=!skipped;
	if(!skipped)section.open=false;
	$('web-upload-exceptions-title').textContent=skipped?webUploadText('webUploadExceptions',
	  {count:skipped.format+skipped.size+skipped.count}):'';
	$('web-upload-skipped').textContent=skipped?[
	  skipped.format?webUploadText('webUploadFormat',{count:skipped.format}):'',
	  skipped.size?webUploadText('webUploadSize',{count:skipped.size}):'',
	  skipped.count?webUploadText('webUploadCountLimit',{count:skipped.count}):'',
	].filter(Boolean).join(' '):'';
	limit.hidden=!skipped||skipped.format+skipped.size+skipped.count<=skipped.files.length;
	limit.textContent=limit.hidden?'':webUploadText('webUploadUnlisted',{count:skipped.files.length});
	for(const [id,items] of [['web-upload-skipped-files',skipped?.files||[]],['web-upload-rejections',rejections]]){
	  const list=$(id);
	  list.replaceChildren();
	  list.hidden=!items.length;
	  if(items.length>5)list.tabIndex=0;
	  else list.removeAttribute('tabindex');
	  $(id+'-more').hidden=items.length<=5;
	  for(const {name,reason} of items){
		const item=el('li'),label=el('bdi');
		label.textContent=name||t('webUploadUnnamed');
		item.append(label,t(reason));
		list.append(item);
	  }
	}
  }
  function removeWebUploadSelection(entry,{focus=true}={}){
	const {plan,operation}=webUploadState;
	if(!plan||operation||plan.batch)return;
	const index=entry?plan.files.indexOf(entry):0;
	if(index<0)return;
	plan.files.splice(index,entry?1:plan.files.length);
	if(!plan.files.length){
	  webUploadState.plan=null;
	  webUploadState.skipped=null;
	}
	renderWebUploadQueue();
	webUploadStatus(null);
	if(!focus)return;
	const rows=$('web-upload-queue-files').children;
	(rows[Math.min(index,rows.length-1)]?.querySelector('.upload-pick-remove')||$('web-upload-file')).focus();
  }
  // Preview only the File the sender tapped. No upload, digest, persisted name
  // or gallery permission is involved. Navigation cancels outstanding reads.
  const pickedPreview=(()=>{
	const dialog=$('picked-preview'),stage=$('picked-preview-stage'),status=$('picked-preview-status');
	const previous=$('picked-previous'),next=$('picked-next'),remove=$('picked-remove');
	const name=$('picked-preview-name'),position=$('picked-preview-position'),done=$('picked-close');
	let active=null,decoding=null;

	function discardVideo(ticket){
	  const {video,url}=ticket;
	  if(!video)return;
	  ticket.video=ticket.url=null;
	  video.pause();video.removeAttribute('src');video.load();video.remove();
	  URL.revokeObjectURL(url);
	}
	function release(){
	  if(!active)return;
	  const ticket=active;
	  active=null;ticket.controller.abort();
	  discardVideo(ticket);
	  const canvas=stage.querySelector('canvas');
	  if(canvas)canvas.width=canvas.height=0;
	  stage.replaceChildren(status);
	  status.textContent=name.textContent=position.textContent='';
	  remove.removeAttribute('aria-label');
	}
	function close(restore=false){
	  const index=active?.index;
	  release();
	  if(dialog.open)dialog.close();
	  if(restore&&index!==undefined){
		const row=$('web-upload-queue-files').children[index];
		(row?.querySelector('.upload-pick-preview')||$('web-upload-file')).focus();
	  }
	}
	async function load(ticket,entry){
	  const {file,kind}=entry,signal=ticket.controller.signal;
	  const check=()=>{
		if(signal.aborted||active!==ticket||!dialog.open)throw new DOMException('Closed','AbortError');
	  };
	  const header=await readUploadSlice(file,0,12,check,signal);
	  check();
	  const atom=String.fromCharCode(...header.slice(4,8));
	  if(kind==='video'){
		// A playlist or a renamed text file must never select a remote source.
		if(!['ftyp','moov','wide','free','mdat'].includes(atom))throw new Error('Unsupported video');
		const video=el('video');
		video.controls=true;video.playsInline=true;video.preload='metadata';
		video.setAttribute('aria-label',name.textContent);
		video.addEventListener('loadedmetadata',()=>{
		  if(active===ticket)status.hidden=true;
		},{once:true});
		video.addEventListener('error',()=>{
		  if(active===ticket){
			discardVideo(ticket);status.textContent=t('pickedUnavailable');status.hidden=false;
		  }
		},{once:true});
		const type=/\.mov$/i.test(file.name)?'video/quicktime':'video/mp4';
		ticket.url=URL.createObjectURL(file.slice(0,file.size,type));
		ticket.video=video;
		video.src=ticket.url;
		stage.append(video);
		return;
	  }
	  const jpeg=header[0]===255&&header[1]===216&&header[2]===255;
	  const png=header[0]===137&&String.fromCharCode(...header.slice(1,4))==='PNG';
	  if(!jpeg&&!png&&atom!=='ftyp')throw new Error('Unsupported image');
	  // Keep image CSP unchanged. Decode one local still at a time, discard a
	  // late bitmap on navigation and retain only a screen-sized canvas.
	  if(decoding)await decoding.catch(()=>{});
	  check();
	  decoding=createImageBitmap(file);
	  let bitmap;
	  try{
		bitmap=await decoding;
		check();
		const canvas=el('canvas');
		const scale=Math.min(1,1440/Math.max(bitmap.width,bitmap.height));
		canvas.width=Math.max(1,Math.round(bitmap.width*scale));
		canvas.height=Math.max(1,Math.round(bitmap.height*scale));
		canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
		canvas.setAttribute('role','img');canvas.setAttribute('aria-label',name.textContent);
		status.hidden=true;stage.append(canvas);
	  }finally{bitmap?.close();decoding=null;}
	}
	function show(index){
	  const {plan,operation}=webUploadState;
	  if(state.locked||!state.profile||!$('my-uploads-panel').open||operation||plan?.batch||!plan?.files[index])return;
	  release();
	  const entry=plan.files[index],file=entry.file;
	  const ticket=active={index,controller:new AbortController()};
	  name.textContent=uploadDisplayName(file);
	  position.textContent=webUploadText('receiptFileNumber',{index:index+1,count:plan.files.length})+' · '+uploadSize(file.size);
	  remove.setAttribute('aria-label',webUploadText('pickedRemove',{name:name.textContent}));
	  previous.disabled=index===0;next.disabled=index===plan.files.length-1;
	  status.hidden=false;status.textContent=t('pickedLoading');
	  if(!dialog.open)dialog.showModal();
	  name.scrollTop=0;
	  name.tabIndex=name.scrollHeight>name.clientHeight+1?0:-1;
	  dialog.scrollTop=0;
	  load(ticket,entry).catch(()=>{
		if(active===ticket){status.textContent=t('pickedUnavailable');status.hidden=false;}
	  });
	}
	onClick(previous,()=>{if(active)show(active.index-1);});
	onClick(next,()=>{if(active)show(active.index+1);});
	onClick(remove,()=>{
	  if(!active)return;
	  const {index}=active,plan=webUploadState.plan;
	  removeWebUploadSelection(plan.files[index],{focus:false});
	  if(!plan.files.length){close(true);return;}
	  show(Math.min(index,plan.files.length-1));done.focus();
	});
	onClick(done,()=>close(true));
	dialog.addEventListener('cancel',event=>{event.preventDefault();close(true);});
	dialog.addEventListener('close',()=>{if(!dialog.open)close();});
	onClick(dialog,event=>{
	  if(event.target!==dialog)return;
	  const box=dialog.getBoundingClientRect();
	  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)close(true);
	});
	return {open:entry=>show(webUploadState.plan?.files.indexOf(entry)),close};
  })();
  // A relative can opt in during one foreground transfer. Never restore this
  // choice on resume or keep a late grant after the user leaves the panel.
  const uploadScreen=(()=>{
	const field=$('web-upload-screen'),toggle=$('web-upload-keep-on'),help=$('web-upload-screen-help');
	let request=null,hint='webScreenHelp';
	const eligible=()=>{
	  const op=webUploadState.operation;
	  return Boolean(op&&!op.cancel&&!op.controller.signal.aborted&&!state.locked&&!document.hidden&&
		$('my-uploads-panel').open&&typeof navigator.wakeLock?.request==='function');
	};
	function release(lock){
	  if(lock&&!lock.released)void lock.release().catch(()=>{});
	}
	function end(next='webScreenHelp'){
	  const prior=request;
	  request=null;hint=next;
	  if(prior){clearTimeout(prior.timer);release(prior.lock);}
	}
	function render(){
	  const show=eligible();
	  if(!show)end();
	  field.hidden=!show;
	  toggle.checked=!!request;
	  const message=show?t(hint):'';
	  if(help.textContent!==message)help.textContent=message;
	}
	function finish(ticket,key){
	  if(request!==ticket)return;
	  end(key);render();
	}
	toggle.addEventListener('change',async event=>{
	  if(!event.isTrusted||!toggle.checked||!eligible()){
		end();render();return;
	  }
	  if(request)return;
	  const ticket={};
	  request=ticket;
	  ticket.timer=setTimeout(()=>finish(ticket,'webScreenOff'),30*60*1000);
	  hint='webScreenPending';render();
	  try{
		const lock=await navigator.wakeLock.request('screen');
		if(request!==ticket||!eligible()){
		  release(lock);finish(ticket,'webScreenOff');return;
		}
		ticket.lock=lock;
		if(lock.released){finish(ticket,'webScreenOff');return;}
		lock.addEventListener('release',()=>finish(ticket,'webScreenOff'),{once:true});
		hint='webScreenOn';render();
	  }catch{finish(ticket,'webScreenDenied');}
	});
	return {render};
  })();
  function beforeUploadSession(plan){
	const attempt=plan?.current;
	return attempt?.digest===null&&!attempt.pinned&&attempt.id===null;
  }
  function canSkipLocalFile(plan){
	const key=webUploadState.status?.key;
	return beforeUploadSession(plan)&&plan.files.length>1&&
	  (key==='webUploadLocalError'||key==='webUploadPaused');
  }
  function renderWebUpload(){
	uploadScreen.render();
	const {plan,operation,status:message,progress,recovery}=webUploadState;
	const file=$('web-upload-file'),folder=$('web-upload-folder');
	$('web-upload-upload').hidden=!window.crypto?.subtle;
	const destination=$('web-upload-destination');
	destination.hidden=!state.library||!state.profile||state.locked||plan?.current?.legacy===true;
	destination.textContent=destination.hidden?'':webUploadText('webUploadDestination',{library:currentLibraryName()});
	$('web-upload-folder-field').hidden=!('webkitdirectory' in folder);
	file.disabled=folder.disabled=Boolean(operation||plan?.batch);
	$('web-upload-choices').hidden=$('web-upload-help').hidden=Boolean(plan?.batch);
	const send=$('web-upload-send');
	const finished=message?.key==='webUploadDone'||message?.key==='webUploadStopped';
	send.hidden=Boolean(operation)||finished;
	send.disabled=!plan||Boolean(operation);
	$('web-upload-rejoin').hidden=$('web-upload-rejoin-guide').hidden=
	  !plan||Boolean(operation||plan.batch)||!uploadCentre.recovery;
	send.textContent=t(message?.key==='webUploadLocalError'?'webUploadRetryFile':
	  plan?.batch?'webUploadResume':'webUploadSend');
	const skip=$('web-upload-skip');
	skip.hidden=Boolean(operation)||!canSkipLocalFile(plan);
	skip.disabled=skip.hidden;
	if(!skip.hidden)skip.textContent=t(plan.index+1===plan.files.length?'webUploadSkipLast':'webUploadSkip');
	$('web-upload-pause').hidden=!operation||operation.cancel;
	$('web-upload-pause').disabled=Boolean(operation?.controller.signal.aborted);
	$('web-upload-cancel').hidden=!plan?.batch||Boolean(operation);
	$('web-upload-queue').hidden=!plan;
	$('web-upload-clear').hidden=Boolean(plan?.batch);
	$('web-upload-batch').hidden=!plan?.batch;
	const batchStatus=$('web-upload-batch-status'),batch=$('web-upload-batch-progress');
	const single=Boolean(plan?.batch)&&plan.files.length===1;
	$('web-upload-queue').setAttribute('aria-labelledby',single?'web-upload-name':'web-upload-queue-summary');
	$('web-upload-queue-summary').hidden=$('web-upload-queue-files').hidden=single;
	batch.hidden=batchStatus.hidden=single;
	if(plan?.batch){
	  const total=plan.files.length,done=plan.index;
	  batch.max=total;batch.value=done;
	  batchStatus.textContent=webUploadText('webUploadBatchProgress',{done,total,left:total-done});
	}else{
	  batchStatus.textContent='';
	  batch.removeAttribute('value');
	}
	const selected=plan?.batch&&plan.files[plan.index]?.file;
	$('web-upload-details').hidden=!selected;
	$('web-upload-name').textContent=selected?uploadDisplayName(selected):'';
	$('web-upload-size').textContent=selected?uploadSize(selected.size):'';
	$('my-uploads-open').textContent=t(recovery==='webUploadRecovery'?'webUploadPending':'myUploads');
	$('web-upload-guide').hidden=Boolean(recovery)||finished;
	const meter=$('web-upload-progress'),phase=$('web-upload-phase');
	phase.hidden=progress===null;
	meter.hidden=progress===null;
	if(progress===null){
	  meter.removeAttribute('value');phase.textContent='';
	}else{
	  meter.value=progress.percent;
	  phase.textContent=webUploadText(progress.label,{size:uploadSize(progress.offset),percent:progress.percent});
	}
	const hint=$('web-upload-recovery');
	// A different unfinished transfer can still need attention. Do not tell
	// someone to keep this page open for a batch that already finished.
	hint.hidden=!recovery||(finished&&recovery==='webUploadTemporary');
	hint.textContent=hint.hidden?'':t(recovery);
	const status=$('web-upload-status');
	let text='';
	if(finished){
	  const {received,rejected,duplicates,reused}=message.values;
	  const lines=message.key==='webUploadStopped'?[t('webUploadStopped')]:[];
	  lines.push(reused?webUploadText('webUploadKept',{received,count:reused}):
		received?webUploadText('webUploadDone',{received}):t('webUploadNone'));
	  if(rejected)lines.push(webUploadText(rejected===1?'webUploadCheckOne':'webUploadCheckMany',{rejected}));
	  if(duplicates)lines.push(webUploadText(duplicates===1?'webUploadRepeatOne':'webUploadDuplicates',{count:duplicates}));
	  text=lines.join(state.language==='zh'?'':' ');
	}else if(message){
	  const localPause=message.key==='webUploadPaused'&&canSkipLocalFile(plan);
	  text=webUploadText(localPause?'webUploadPausedLocal':message.key,message.values);
	  if(selected&&(localPause||message.key==='webUploadLocalError')){
		text='\u2068'+uploadDisplayName(selected)+'\u2069\n'+text;
	  }
	}
	// Announce phase changes, not each one-percent update to the meter.
	if(status.textContent!==text)status.textContent=text;
  }
  function webUploadStatus(key,values={}){
	webUploadState.status=key?{key,values}:null;
	renderWebUpload();
  }
  // Keep the connection between a local picker position and a receipt out
  // of storage and URLs. Never retain a File or an object URL for this.
  function rememberReceiptNames(plan,account,library){
	if(plan.forgetNames||!$('my-uploads-panel').open)return;
	const rows=new Map();
	plan.files.forEach(({file,kind,receipt},i)=>{
	  if(!receipt)return;
	  const name=uploadDisplayName(file);
	  rows.set(receipt,{name,kind,bytes:file.size,index:i+1,count:plan.files.length});
	});
	if(rows.size)myUploadsState.labels={account,library,rows};
  }
  function receiptName(item){
	const batch=myUploadsState.labels;
	if(!batch||state.locked||batch.account!==state.profile?.account_id||batch.library!==state.library||
	   !$('my-uploads-panel').open)return null;
	const entry=batch.rows.get(item.asset_id);
	if(!entry||entry.kind!==item.kind||entry.bytes!==item.bytes)return null;
	if(item.state==='available')return item.library_id===batch.library?entry:null;
	return item.state==='awaiting_review'&&item.notes_available===true?entry:null;
  }
  function clearReceiptNames(){
	myUploadsState.labels=null;
	$('my-uploads-filenames').checked=false;
	$('my-uploads-name-toggle').hidden=true;
	for(const node of $('my-uploads-list').querySelectorAll('.receipt-local-file'))node.remove();
  }
  function renderReceiptNames(){
	const holders=$('my-uploads-list').querySelectorAll('.receipt-local-file');
	$('my-uploads-name-toggle').hidden=!holders.length;
	for(const holder of holders){
	  holder.replaceChildren();
	  const entry=$('my-uploads-filenames').checked&&receiptName(holder.receipt);
	  holder.hidden=!entry;
	  if(!entry)continue;
	  const position=el('small'),name=el('bdi');
	  position.textContent=webUploadText('receiptFileNumber',entry);
	  name.textContent=entry.name;
	  holder.append(position,name);
	}
  }
  function clearWebUpload({skipped=null,rejections=[]}={}){
	pickedPreview.close();
	clearReceiptNames();
	webUploadState.operation?.controller.abort();
	Object.assign(webUploadState,{operation:null,plan:null,progress:null,skipped,recovery:null,rejections});
	$('web-upload-file').value='';
	$('web-upload-folder').value='';
	renderWebUploadQueue();
	webUploadStatus(null);
  }
  function selectWebMedia(input){
	if(webUploadState.operation||webUploadState.plan?.batch||!input.files.length)return;
	pickedPreview.close();
	clearReceiptNames();
	const files=webUploadState.plan?.files||[];
	if(['webUploadDone','webUploadStopped'].includes(webUploadState.status?.key)){
	  webUploadState.skipped=null;
	  $('web-upload-exceptions').open=false;
	}
	// Keep reasons across picker visits, but never keep a skipped File object
	// or a folder path. A large folder can exceed the batch limit many times.
	const skip=(file,category,reason)=>{
	  const skipped=webUploadState.skipped??={format:0,size:0,count:0,files:[]};
	  skipped[category]++;
	  if(skipped.files.length===WEB_UPLOAD_FILE_COUNT)return;
	  const name=String(file.name||'').split(/[/\\]/).at(-1)
		.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim();
	  const points=Array.from(name);
	  skipped.files.push({name:points.length>200?points.slice(0,160).join('')+'…'+points.slice(-36).join(''):name,reason});
	};
	for(const file of input.files){
	  const still=/\.(?:jpe?g|png|heic|heif)$/i.test(file.name)||/^image\/(?:heic|heif)$/i.test(file.type);
	  const kind=/\.(?:mp4|mov)$/i.test(file.name)?'video':still?'image':null;
	  const limit=kind==='video'?WEB_UPLOAD_VIDEO_LIMIT:WEB_UPLOAD_PHOTO_LIMIT;
	  if(!file.name||file.name==='.'||file.name==='..'||Array.from(file.name).length>200||/[\x00-\x1f/\\]/.test(file.name)){
		skip(file,'format','webUploadBadName');
		continue;
	  }
	  if(!Number.isSafeInteger(file.size)||file.size<1){skip(file,'format','webUploadEmpty');continue;}
	  if(!kind){skip(file,'format','webUploadBadFormat');continue;}
	  if(file.size>limit){skip(file,'size',kind==='video'?'webUploadLargeVideo':'webUploadLargePhoto');continue;}
	  if(files.length===WEB_UPLOAD_FILE_COUNT){skip(file,'count','webUploadNextBatch');continue;}
	  // Picker metadata alone cannot identify a file. Check the digest when sending.
	  files.push({file,kind});
	}
	input.value='';
	webUploadState.rejections=[];
	if(files.length&&!webUploadState.plan){
	  webUploadState.plan={files,batch:null,index:0,current:null,receipts:new Set(),duplicates:0,pointers:[]};
	}
	renderWebUploadQueue();
	webUploadStatus(null);
  }
  function webUploadRequestId(){return crypto.randomUUID().replaceAll('-','');}
  function webUploadHex(bytes){
	return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  async function webUploadDigest(bytes){
	return webUploadHex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
  }
  class LocalUploadReadError extends Error {}
  async function readUploadSlice(file,start,length,check,signal){
	check();
	const end=Math.min(start+length,file.size);
	// Blob.arrayBuffer() cannot be cancelled while a cloud-backed file is
	// waiting on the device. Release the current reader on Pause or sign-out.
	let chunk;
	try{chunk=file.slice(start,end);}
	catch{throw new LocalUploadReadError();}
	const buffer=await new Promise((resolve,reject)=>{
	  const reader=new FileReader();
	  const release=()=>{
		signal.removeEventListener('abort',cancel);
		reader.onload=reader.onerror=reader.onabort=null;
	  };
	  const cancel=()=>{
		release();
		reader.abort();
		reject(new DOMException('Upload paused','AbortError'));
	  };
	  reader.onload=()=>{release();resolve(reader.result);};
	  reader.onerror=reader.onabort=()=>{release();reject(new LocalUploadReadError());};
	  signal.addEventListener('abort',cancel,{once:true});
	  if(signal.aborted){cancel();return;}
	  try{reader.readAsArrayBuffer(chunk);}
	  catch{release();reject(new LocalUploadReadError());}
	});
	check();
	const bytes=new Uint8Array(buffer);
	if(bytes.length!==end-start)throw new LocalUploadReadError();
	return bytes;
  }
  async function checkUploadFile(file,check,progress,signal){
	// The existing API pins the entire content before accepting the first PUT.
	// Yield between bounded reads, including when Safari has to fetch an iCloud file.
	if(file.size<=WEB_UPLOAD_CHUNK){
	  return webUploadDigest(await readUploadSlice(file,0,file.size,check,signal));
	}
	await loadPanelScript('upload-hash');
	check();
	const hash=new window.sha256.Hash();
	let lastYield=performance.now();
	try{
	  for(let start=0;start<file.size;){
		const bytes=await readUploadSlice(file,start,1024*1024,check,signal);
		hash.update(bytes);
		start+=bytes.length;
		progress(start);
		// A cached slice can resolve immediately. Give touch events and Pause
		// a turn even when successive reads do not yield to the browser.
		if(performance.now()-lastYield>=40){
		  await new Promise(resolve=>setTimeout(resolve,0));
		  check();
		  lastYield=performance.now();
		}
	  }
	  return webUploadHex(hash.digest());
	}finally{hash.clean();}
  }

  // Preserve only opaque idempotency pointers. A picker grant, name, file digest,
  // content, account, library and credentials must never be saved to Web Storage.
  // The server authenticates every request and is the only authority for offsets.
  const UPLOAD_POINTERS='photohouse.upload.v1',UPLOAD_TTL=7*86400000;
  const uploadFingerprint=fields=>webUploadDigest(new TextEncoder().encode(JSON.stringify(fields)));
  function uploadScope(){
	const membership=state.profile.memberships.find(item=>item.library_id===state.library&&item.available);
	return uploadFingerprint([UPLOAD_POINTERS,location.origin,state.profile.account_id,state.library,membership?.revision]);
  }
  function readUploadPointers(){
	const raw=localStorage.getItem(UPLOAD_POINTERS);
	if(!raw||raw.length>65536)return [];
	let data;
	try{data=JSON.parse(raw);}catch{return [];}
	if(!Array.isArray(data))return [];
	const now=Date.now();
	return data.filter(row=>row&&['scope','key'].every(k=>typeof row[k]==='string'&&/^[0-9a-f]{64}$/.test(row[k]))&&
	  ['batch','requestId'].every(k=>typeof row[k]==='string'&&/^[0-9a-f]{32}$/.test(row[k]))&&
	  Number.isSafeInteger(row.until)&&row.until>now&&row.until<=now+UPLOAD_TTL)
	  .map(({scope,key,batch,requestId,until})=>({scope,key,batch,requestId,until}));
  }
  function writeUploadPointers(rows){
	if(rows.length)localStorage.setItem(UPLOAD_POINTERS,JSON.stringify(rows.slice(-WEB_UPLOAD_FILE_COUNT)));
	else localStorage.removeItem(UPLOAD_POINTERS);
  }
  async function webUploadHint(){
	const epoch=state.generation;
	if(!state.profile||!state.library||!window.crypto?.subtle)return;
	let hint=null;
	try{
	  const rows=readUploadPointers();
	  if(rows.length){
		const scope=await uploadScope();
		if(rows.some(row=>row.scope===scope))hint='webUploadRecovery';
	  }else localStorage.removeItem(UPLOAD_POINTERS);
	}catch{hint='webUploadTemporary';}
	if(stale(epoch)||webUploadState.plan?.batch)return;
	webUploadState.recovery=hint;
	renderWebUpload();
  }
  async function recoverWebUpload(plan,attempt,file,kind,check,epoch,controller,prior){
	const library=attempt.library,account=state.profile.account_id;
	const revision=state.profile.memberships.find(item=>item.library_id===library&&item.available)?.revision;
	// A random batch keeps fresh submissions distinct. The server can only
	// recover an exact file for the same account and membership revision.
	const identity=async batch=>(await uploadFingerprint([webRecoveryProfile,account,library,revision,
	  batch,file.name,kind,file.size,attempt.digest])).slice(0,32);
	attempt.requestId=await identity(attempt.batch);
	check();
	if(!plan.rejoin)return;
	const ambiguous=()=>Object.assign(new Error('Upload recovery changed'),{code:'ambiguous_upload'});
	const signal=controller.signal,timer=setTimeout(()=>controller.abort(),12000);
	try{
	  const known=plan.recoveredBatch||prior?.batch;
	  if(known&&prior&&prior.batch!==known)throw ambiguous();
	  const batch=known||attempt.batch;
	  const request_id=batch===attempt.batch?attempt.requestId:await identity(batch);
	  check();
	  if(prior&&prior.requestId!==request_id)throw ambiguous();
	  if(plan.afterRequest){
		// Every later file is matched or created under the first receipt in
		// one server transaction. Never fall through to ordinary submission.
		attempt.batch=batch;
		attempt.requestId=request_id;
		attempt.recovered=true;
		attempt.afterRequest=plan.afterRequest;
		return;
	  }
	  const probe={request_id,batch,filename:file.name,kind,bytes:file.size,sha256:attempt.digest,review_library_id:library};
	  const body={find_existing_for_resume:probe};
	  if(known)body.same_batch=true;
	  const reply=await request('/upload-sessions',{method:'POST',body,
		epoch,signal,onResponse:response=>{
		  if(response.ok&&(response.status!==200||response.headers.get(webRecoveryHeader)!==webRecoveryProfile))
			throw new Error('Invalid recovery version');
		}});
	  check();
	  if(!preparationKeys(reply,'match'))throw new Error('Invalid recovery reply');
	  const match=reply.match;
	  if(match===null)throw ambiguous();
	  if(!preparationKeys(match,'batch,request_id')||typeof match.batch!=='string'||
		 !/^[a-f0-9]{32}$/.test(match.batch)||(known&&match.batch!==known)||match.request_id!==await identity(match.batch))
		throw new Error('Mismatched upload recovery');
	  check();
	  plan.recoveredBatch=attempt.batch=match.batch;
	  attempt.requestId=match.request_id;
	  attempt.recovered=true;
	}catch(error){
	  if(error.status===409)error.code='ambiguous_upload';
	  throw error;
	}finally{clearTimeout(timer);}
  }
  async function pinWebUpload(plan,attempt,file,kind,check,epoch,controller){
	const scope=await uploadScope();
	const identity=[scope,file.name,kind,file.size,attempt.digest];
	const key=await uploadFingerprint([...identity,'library-review']);
	const legacyKey=await uploadFingerprint(identity);
	check();
	let rows;
	try{rows=readUploadPointers();}catch{ /* In-tab recovery still works. */ }
	const find=fingerprint=>{
	  const matches=row=>row.scope===scope&&row.key===fingerprint;
	  return plan.pointers.find(matches)??rows?.find(matches);
	};
	const prior=find(key)??find(legacyKey);
	if(prior&&!plan.rejoin){attempt.requestId=prior.requestId;attempt.batch=prior.batch;}
	else{
	  await recoverWebUpload(plan,attempt,file,kind,check,epoch,controller,prior);
	  check();
	  // Another tab might have added unrelated pointers during the lookup.
	  if(rows)try{rows=readUploadPointers();}catch{rows=null;}
	}
	attempt.allowLegacy=prior?.key===legacyKey;
	const row={scope,key:prior?.key??key,batch:attempt.batch,requestId:attempt.requestId,until:Date.now()+UPLOAD_TTL};
	// Explicit recovery already has a server-side batch. Don't turn a
	// rejected lookup into an ordinary create pointer on the next reload.
	if(plan.rejoin){attempt.prior=prior;return;}
	plan.pointers.push(row);
	webUploadState.recovery='webUploadTemporary';
	if(rows)try{
	  writeUploadPointers([...rows.filter(item=>item.key!==row.key),row]);
	  webUploadState.recovery=null;
	}catch{ /* The pointer remains available while this tab holds the batch. */ }
  }
  function forgetWebUploads(pointers){
	try{
	  const rows=readUploadPointers().filter(item=>!pointers.some(p=>
		p.key===item.key&&p.scope===item.scope&&p.requestId===item.requestId&&p.batch===item.batch));
	  writeUploadPointers(rows);
	}catch{ /* Transfers and cancellation remain usable without persistent storage. */ }
  }
  function forgetWebUploadAttempt(plan,attempt){
	forgetWebUploads(plan.pointers.filter(row=>row.requestId===attempt.requestId));
	plan.pointers=plan.pointers.filter(row=>row.requestId!==attempt.requestId);
  }
  function waitForUploadRetry(seconds,signal){
	webUploadStatus('webUploadRetry',{seconds});
	return new Promise((resolve,reject)=>{
	  const cancel=()=>{clearTimeout(timer);reject(new DOMException('Upload paused','AbortError'));};
	  const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},seconds*1000);
	  signal.addEventListener('abort',cancel,{once:true});
	});
  }
  function readWebUploadReceipt(data,attempt,file,path,{allowLegacyReply=true}={}){
	// Only a matching pre-existing pointer can resume a legacy unbound upload.
	// A new submission must echo this exact library on every response.
	const legacy=allowLegacyReply&&(attempt.legacy===true||(attempt.legacy===undefined&&attempt.allowLegacy&&
	  path==='/upload-sessions'&&data&&!Object.hasOwn(data,'destination_library_id')));
	let keys='upload_id,bytes,offset,chunk_bytes,state,asset_id';
	if(!legacy){
	  keys+=',destination_library_id';
	  if(data?.destination_library_id!==attempt.library)throw new Error('Unexpected upload library');
	  if(path.endsWith('/complete')){
		keys+=',approval_state';
		if(data.approval_state==='manual'){
		  keys+=',library_id';
		  if(data.library_id!==attempt.library)throw new Error('Unexpected approved library');
		}else if(data.approval_state!=='awaiting_review')throw new Error('Unexpected review state');
	  }
	}
	if(!preparationKeys(data,keys)||
		typeof data.upload_id!=='string'||!/^[0-9a-f]{32}$/.test(data.upload_id)||
		(attempt.id&&data.upload_id!==attempt.id)||data.bytes!==file.size||
		data.chunk_bytes!==WEB_UPLOAD_CHUNK||!Number.isInteger(data.offset)||
		data.offset<0||data.offset>file.size||!['uploading','complete','cancelled'].includes(data.state)||
		(data.state==='complete'?(data.offset!==file.size||typeof data.asset_id!=='string'||
		  !/^[1-9][0-9]{0,18}$/.test(data.asset_id)):data.asset_id!==null)){
	  throw new Error('Invalid upload receipt');
	}
	attempt.legacy=Boolean(legacy);
	attempt.id=data.upload_id;
	if(data.state==='complete')attempt.assetId=data.asset_id;
	return data;
  }
  async function runWebUpload(action='send'){
	const plan=webUploadState.plan;
	if(!plan||$('picked-preview').open||webUploadState.operation||state.locked||state.busy||!state.library||
		!state.csrf||!state.profile||!$('my-uploads-panel').open)return;
	const cancel=action==='cancel';
	if(action==='skip'){
	  // A missing receipt after a network error does not mean the server
	  // received nothing. Only skip while still checking the file locally.
	  if(!canSkipLocalFile(plan))return;
	  plan.files[plan.index].result='webUploadSkippedLocal';
	  plan.index++;
	  plan.current=null;
	  webUploadState.status=null;
	  webUploadState.progress=null;
	}
	if(!plan.batch){
	  plan.batch=webUploadRequestId();
	  plan.rejoin=action==='rejoin';
	}
	const controller=new AbortController(),operation={controller,cancel};
	const epoch=state.generation,library=state.library,account=state.profile.account_id;
	webUploadState.operation=operation;
	void uploadCentre.refresh();
	const current=()=>!stale(epoch)&&!state.locked&&state.library===library&&
	  state.profile?.account_id===account&&webUploadState.operation===operation;
	const check=()=>{if(!current()||controller.signal.aborted)throw new DOMException('Upload paused','AbortError');};
	const transfer=async(path,options,attempt,file)=>{
	  if(attempt.recovered){
		options.extraHeaders={...options.extraHeaders,[webRecoveryHeader]:webRecoveryProfile};
		if(path==='/upload-sessions')options.onResponse=response=>{
		  if(response.ok&&(response.status!==(attempt.afterRequest?201:200)||
			 response.headers.get(webRecoveryHeader)!==webRecoveryProfile))throw new Error('Invalid recovery receipt');
		};
	  }
	  for(let retry=0;;retry++){
		check();
		try{
		  const data=await request(path,{...options,epoch,signal:controller.signal});
		  check();
		  return readWebUploadReceipt(data,attempt,file,path);
		}catch(error){
		  check();
		  // The server refuses a busy slot before a write. Other failures
		  // require an explicit resume that first reconciles the server offset.
		  if(error.status!==429||retry>=2)throw error;
		  await waitForUploadRetry(2**(retry+1),controller.signal);
		}
	  }
	};
	const cancelFile=async(attempt,file)=>{
	  const path='/upload-sessions/'+attempt.id;
	  try{
		const result=await transfer(path,{method:'DELETE'},attempt,file);
		if(result.state!=='cancelled')throw new Error('Invalid cancellation receipt');
		return false;
	  }catch(error){
		if(error.status!==409)throw error;
		const result=await transfer(path,{},attempt,file);
		if(result.state!=='complete')throw error;
		return true;
	  }
	};
	const progress=(key,offset)=>{
	  const percent=Math.floor(100*offset/plan.files[plan.index].file.size);
	  const previous=webUploadState.status;
	  if(previous?.key===key&&previous.values.percent===percent&&previous.values.number===plan.index+1)return;
	  // Only the server session receipt determines the uploaded byte count.
	  // A completed local check cannot tell us whether any bytes arrived.
	  const label=key==='webUploadChecking'?'webUploadRead':
		key==='webUploadWorking'?'webUploadStored':'webUploadConfirming';
	  webUploadState.progress=key==='webUploadContacting'?null:{label,percent,offset};
	  webUploadStatus(key,{number:plan.index+1,total:plan.files.length,percent});
	};
	const rowStatus=(index,key)=>{
	  const result=$('web-upload-queue-files').children[index].querySelector('.upload-queue-result');
	  result.classList.toggle('upload-queue-heic-rejection',key==='webUploadHeicRejected');
	  result.textContent=t(key);
	};
	renderWebUploadQueue();
	renderWebUpload();
	try{
	  if(cancel){
		const attempt=plan.current,file=plan.files[plan.index]?.file;
		if(attempt?.createBody&&!attempt.id&&(!attempt.recovered||attempt.afterRequest)){
		  webUploadStatus('webUploadCheckingStop');
		  const timeout=setTimeout(()=>controller.abort(),15000);
		  try{
			const path='/upload-sessions';
			const data=await request(path,{method:'POST',body:{find_existing_for_stop:attempt.createBody},
			  epoch,signal:controller.signal,onResponse:response=>{
				if(response.ok&&response.status!==200)throw new Error('Unexpected upload lookup response');
			  }});
			check();
			if(!['uploading','cancelled'].includes(data?.state))throw new Error('Unexpected upload lookup state');
			readWebUploadReceipt(data,attempt,file,path,{allowLegacyReply:false});
		  }catch(error){
			if(error.status===401||error.status===403)throw error;
			// A lookup miss or an older server cannot prove the create never arrived.
			if(current())webUploadStatus('webUploadStopBeforeReceipt');
			return;
		  }finally{clearTimeout(timeout);}
		}
		if(attempt?.id&&await cancelFile(attempt,file))plan.receipts.add(attempt.assetId);
	  }else{
		for(;plan.index<plan.files.length;plan.index++,plan.current=null){
		  check();
		  const entry=plan.files[plan.index],{file,kind}=entry;
		  rowStatus(plan.index,'webUploadCurrent');
		  const attempt=plan.current??={requestId:webUploadRequestId(),batch:plan.batch,id:null,digest:null,rejected:false,library};
		  if(!attempt.rejected){
			if(!attempt.digest){
			  const report=offset=>progress('webUploadChecking',offset);
			  report(0);
			  const digest=await checkUploadFile(file,check,report,controller.signal);
			  check();
			  attempt.digest=digest;
			}
			progress('webUploadContacting',0);
			if(!attempt.pinned){
			  await pinWebUpload(plan,attempt,file,kind,check,epoch,controller);
			  check();
			  attempt.pinned=true;
			}
			// Reposting this exact identity returns the server's committed
			// offset or its original completion receipt, including after reload.
			// Keep uploads unassigned until the existing owner review.
			const firstSubmission=!attempt.createBody;
			const body=attempt.createBody??={request_id:attempt.requestId,batch:attempt.batch,filename:file.name,review_library_id:library,
			  bytes:file.size,sha256:attempt.digest,kind};
			const submission=attempt.afterRequest?{continue_batch:body,after_request:attempt.afterRequest}:
			  attempt.recovered?{resume_existing:body}:body;
			let result;
			try{
			  result=await transfer('/upload-sessions',{method:'POST',body:submission},attempt,file);
			}catch(error){
			  if(firstSubmission&&attempt.afterRequest&&[400,409].includes(error.status)){
				// A refused first continuation created nothing. On a retry
				// after a lost reply the original outcome remains uncertain.
				attempt.createBody=null;
				error.code='ambiguous_upload';
			  }
			  throw error;
			}
			if(attempt.prior){plan.pointers.push(attempt.prior);attempt.prior=null;}
			attempt.reused=result.state==='complete';
			const path='/upload-sessions/'+attempt.id;
			if(result.state==='cancelled'){
			  forgetWebUploadAttempt(plan,attempt);
			  plan.current=null;
			  throw new Error('Transfer cancelled');
			}
			if(attempt.legacy&&result.state==='uploading'&&!attempt.legacyOffered){
			  attempt.legacyOffered=true;
			  webUploadStatus('webUploadLegacy');
			  return;
			}
			while(result.state==='uploading'&&result.offset<file.size){
			  progress('webUploadWorking',result.offset);
			  const offset=result.offset,part=await readUploadSlice(file,offset,WEB_UPLOAD_CHUNK,check,controller.signal);
			  const digest=await webUploadDigest(part);
			  result=await transfer(path,{method:'PUT',rawBody:part,extraHeaders:{
				'Content-Type':'application/octet-stream','Upload-Offset':String(offset),'X-Chunk-SHA256':digest,
			  }},attempt,file);
			  if(result.state!=='uploading'||result.offset!==offset+part.length)throw new Error('Invalid upload offset');
			}
			if(result.state!=='complete'){
			  progress('webUploadFinishing',file.size);
			  try{
				const finish=attempt.legacy?{}:{review_library_id:library};
				const completed=await transfer(path+'/complete',{method:'POST',body:finish},attempt,file);
				if(completed.state!=='complete')throw new Error('Invalid completion receipt');
			  }catch(error){
				if(error.status!==415)throw error;
				attempt.rejected=true;
				attempt.heicRejected=error.code==='heic_unsupported';
			  }
			}
		  }
		  if(attempt.rejected&&!(await cancelFile(attempt,file))){
			entry.result=attempt.heicRejected?'webUploadHeicRejected':'webUploadRejected';
			forgetWebUploadAttempt(plan,attempt);
		  }else if(plan.receipts.has(attempt.assetId)){
			plan.duplicates++;
			entry.result='webUploadDuplicate';
		  }else{
			plan.receipts.add(attempt.assetId);
			if(attempt.recovered)plan.afterRequest??=attempt.requestId;
			if(!attempt.legacy)entry.receipt=attempt.assetId;
			entry.result=attempt.reused?'webUploadPrevious':'webUploadReceived';
		  }
		  rowStatus(plan.index,entry.result);
		}
	  }
	  check();
	  forgetWebUploads(plan.pointers);
	  const reasons={webUploadSkippedLocal:'webUploadSkippedHint',webUploadRejected:'webUploadUnreadable',
		webUploadHeicRejected:'webUploadHeicRejected'};
	  const rejections=plan.files.filter(entry=>reasons[entry.result])
		.map(({file,result})=>({name:uploadDisplayName(file),reason:reasons[result]}));
	  clearWebUpload({skipped:webUploadState.skipped,rejections});
	  rememberReceiptNames(plan,account,library);
	  webUploadStatus(cancel?'webUploadStopped':'webUploadDone',{
		received:plan.receipts.size,rejected:rejections.length,duplicates:plan.duplicates,
		reused:plan.files.filter(entry=>entry.result==='webUploadPrevious').length,
	  });
	  myUploadsState.page=1;
	  void webUploadHint();
	  void loadMyUploads();
	  if(plan.receipts.size)void uploadUpdates.refresh();
	}catch(error){
	  if(!current())return;
	  if(error.status===401||error.status===403)await failure(error,epoch);
	  else if(!cancel&&!controller.signal.aborted&&error instanceof LocalUploadReadError&&beforeUploadSession(plan)){
		webUploadState.progress=null;
		webUploadStatus('webUploadLocalError',{number:plan.index+1,total:plan.files.length});
	  }
	  else if(plan.rejoin&&!plan.index&&!plan.current?.id&&!cancel&&!controller.signal.aborted){
		// The first two recovery requests are read-only. No server session
		// needs cancelling when the selection cannot be identified.
		plan.batch=plan.current=plan.recoveredBatch=null;
		plan.pointers=[];
		webUploadState.progress=null;
		renderWebUploadQueue();
		webUploadStatus(error.code==='ambiguous_upload'||error.status===409?'webUploadRejoinMismatch':'webUploadRejoinUnavailable');
	  }
	  else if(error.code==='ambiguous_upload')webUploadStatus('webUploadAmbiguous');
	  else if(error.code==='heic_decoder_unavailable')webUploadStatus('webUploadHeicUnavailable');
	  else webUploadStatus(controller.signal.aborted?'webUploadPaused':cancel?'webUploadStopUnknown':'webUploadInterrupted');
	}finally{
	  if(current()){
		webUploadState.operation=null;
		renderWebUpload();
		void uploadCentre.refresh();
	  }
	}
  }
  function receiptPageValid(data,page,withNotes){
	const keys=(value,names)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===names.split(',').sort().join(',');
	if(!keys(data,'page,page_size,total,items')||data.page!==page||data.page_size!==10||!Number.isInteger(data.total)||data.total<0||data.total>2147483647||!Array.isArray(data.items)||data.items.length!==Math.min(10,Math.max(0,data.total-(page-1)*10)))return false;
	const fields='asset_id,created_at,bytes,kind,state,library_id'+(withNotes?',notes_available':'');
	const ids=new Set();return data.items.every(item=>{
	  if(!keys(item,fields)||(withNotes&&typeof item.notes_available!=='boolean')||typeof item.asset_id!=='string'||!/^[1-9][0-9]{0,18}$/.test(item.asset_id)||BigInt(item.asset_id)>9223372036854775807n||ids.has(item.asset_id)||!['image','video'].includes(item.kind)||!Number.isInteger(item.created_at)||item.created_at<0||item.created_at>253402300799||!Number.isInteger(item.bytes)||item.bytes<1||item.bytes>(item.kind==='video'?17179869184:268435456))return false;
	  ids.add(item.asset_id);return item.state==='available'?typeof item.library_id==='string'&&item.library_id.trim().length>0&&[...item.library_id].length<=128&&!/[\x00-\x1f\x7f]/.test(item.library_id)&&!['.','..'].includes(item.library_id):['awaiting_review','unavailable'].includes(item.state)&&item.library_id===null;
	});
  }
  const annotationLanguages=['en','zh','mixed','und'];
  function annotationNotesValid(data,item,page=1){
	if(!data||data.library_id!==item.library_id||data.asset_id!==item.asset_id||typeof data.batch!=='string'||!/^[0-9a-f]{32}$/.test(data.batch)||data.page!==page||data.page_size!==20||!Number.isInteger(data.total)||data.total<0||!Array.isArray(data.items)||data.items.length>20)return false;
	return data.items.every(note=>note&&typeof note.id==='string'&&/^[0-9a-f-]{36}$/.test(note.id)&&note.library_id===item.library_id&&note.batch===data.batch&&['text','audio'].includes(note.kind)&&['folder','item'].includes(note.scope)&&(note.scope==='folder'?note.asset_id===null:note.asset_id===item.asset_id)&&typeof note.created_at==='number'&&note.derivation!==null&&typeof note.derivation==='object');
  }
  function annotationMutationKey(batch,asset){return `${batch}\u0000${asset}`;}
  function addAnnotationText(host,value){const p=el('p');p.className='annotation-text';p.textContent=typeof value==='string'&&value?value:'—';host.append(p);}
  function renderAnnotationNote(list,note,selectedAsset,{readOnly=false}={}){
	const entry=el('article');entry.className='annotation-note';
	const heading=el('h4');heading.textContent=`${t(note.kind==='audio'?'annotationOriginalAudio':'annotationOriginal')} · ${note.scope==='folder'?t('annotationFolder'):t('annotationItem')}`;entry.append(heading);
	if(note.kind==='text'){addAnnotationText(entry,note.original_text);}
	else if(typeof note.audio_url==='string'){const url=new URL(note.audio_url,location.origin);if(url.origin===location.origin&&url.pathname===`/upload-annotations/${note.id}/audio`&&url.searchParams.get('library')===state.library&&url.searchParams.get('asset_id')===selectedAsset){const player=el('audio');player.controls=true;player.preload='none';player.src=url.pathname+url.search;player.setAttribute('aria-label',t('annotationOriginalAudio'));entry.append(player);}}
	if(note.derivation){const d=note.derivation;if(d.transcript){const label=el('strong');label.textContent=t('annotationTranscript');entry.append(label);addAnnotationText(entry,d.transcript);}if(d.polished_text){const label=el('strong');label.textContent=t('annotationPolished');entry.append(label);addAnnotationText(entry,d.polished_text);}}
	if(note.derivation&&note.derivation.state!=='completed'){const stateLabel={held:'annotationHeld',waiting:'annotationQueued',running:'annotationProcessing',failed:'annotationDerivationFailed',dead:'annotationDerivationFailed'}[note.derivation.state];if(stateLabel){const status=el('p');status.className='fine';status.textContent=t(stateLabel);entry.append(status);}}
	const accepted=Array.isArray(note.tags)?note.tags.filter(tag=>tag&&tag.status==='accepted'&&typeof tag.tag==='string').map(tag=>tag.tag):[];
	if(accepted.length){const labels=el('p');labels.className='fine';labels.textContent=`${t('annotationAcceptedTags')}: ${accepted.join(' · ')}`;entry.append(labels);}
	if(!readOnly&&state.profile?.memberships?.some(member=>member.library_id===state.library&&member.available&&member.role==='owner')&&/^[0-9a-f]{64}$/.test(note.sha256||'')){
	  const remove=el('button');remove.type='button';remove.className='quiet';remove.textContent=t('annotationDelete');
	  onClick(remove,async()=>{if(!window.confirm(t('annotationDeleteConfirm')))return;remove.disabled=true;try{
		const result=await request(`/admin/upload-annotations/delete?library=${encodeURIComponent(state.library)}`,{method:'POST',body:{asset_id:selectedAsset,annotation_id:note.id,sha256:note.sha256},epoch:state.generation});
		if(result.annotation_id!==note.id||result.deleted!==true)throw new Error('Invalid deletion receipt');
		entry.remove();if($('viewer').open&&String(storyState.asset?.id)===selectedAsset)void loadViewerAnnotations();
	  }catch(error){if(error.name!=='AbortError')window.alert(t('annotationDeleteError'));}finally{remove.disabled=false;}});
	  entry.append(remove);
	}
	list.append(entry);
  }
  function annotationComposer(host,item,batch,epoch,account){
	const box=el('section');box.className='annotation-composer';
	const heading=el('h4');heading.textContent=t('annotationAddTitle');box.append(heading);
	const scopeLabel=el('label');scopeLabel.textContent=t('annotationScope');
	const selector=el('select');selector.setAttribute('aria-describedby',`annotation-scope-help-${item.asset_id}`);
	for(const [value,key] of [['', 'annotationFolder'],[item.asset_id,'annotationItem']]){const option=el('option');option.value=value;option.textContent=t(key);selector.append(option);}
	scopeLabel.append(selector);box.append(scopeLabel);
	const scopeHelp=el('p');scopeHelp.className='fine annotation-help';scopeHelp.id=`annotation-scope-help-${item.asset_id}`;scopeHelp.textContent=t('annotationScopeHelp');box.append(scopeHelp);
	const originalHelp=el('p');originalHelp.className='fine annotation-help annotation-original-help';originalHelp.textContent=t('annotationOriginalHelp');box.append(originalHelp);
	const languageLabel=el('label');languageLabel.textContent=t('annotationLanguage');const language=el('select');
	for(const value of annotationLanguages){const option=el('option');option.value=value;option.textContent=t(({en:'annotationLanguageEn',zh:'annotationLanguageZh',mixed:'annotationLanguageMixed',und:'annotationLanguageUnknown'})[value]);language.append(option);}languageLabel.append(language);box.append(languageLabel);
	const consentLabel=el('label');const consent=el('input');consent.type='checkbox';consentLabel.append(consent,document.createTextNode(` ${t('annotationConsent')}`));box.append(consentLabel);
	const textLabel=el('label');textLabel.textContent=t('annotationTextLabel');const textarea=el('textarea');textarea.maxLength=16384;textarea.rows=3;textLabel.append(textarea);box.append(textLabel);
	const status=el('p');status.className='annotation-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');box.append(status);
	const save=el('button');save.type='button';save.className='quiet';save.textContent=t('annotationSave');box.append(save);
	const audioLabel=el('label');audioLabel.textContent=t('annotationAudio');const file=el('input');file.type='file';file.accept='.wav,audio/wav,audio/x-wav';audioLabel.append(file);box.append(audioLabel);
	let capturedRecording=null,captureStarting=false,captureOwner=null,captureHandle=null,noteSaveOwner=null;
	const record=el('button');record.type='button';record.className='quiet';record.textContent=t('annotationRecord');box.append(record);
	const stop=el('button');stop.type='button';stop.className='quiet';stop.textContent=t('annotationStop');stop.hidden=true;box.append(stop);
	const audioSave=el('button');audioSave.type='button';audioSave.className='quiet';audioSave.textContent=t('annotationAudioSave');box.append(audioSave);
	const current=()=>box.isConnected&&host.contains(box)&&!stale(epoch)&&state.profile?.account_id===account&&state.library===item.library_id&&$('my-uploads-panel').open&&host.closest('dialog')?.open;
	const syncComposerControls=()=>{const saving=Boolean(noteSaveOwner),captured=Boolean(file.files?.length||capturedRecording),recording=captureStarting||Boolean(captureHandle);selector.disabled=saving;language.disabled=saving;consent.disabled=saving;textarea.disabled=saving;file.disabled=saving;save.disabled=saving||recording||!textarea.value.trim();audioSave.disabled=saving||recording||!captured;record.disabled=saving||recording||Boolean(annotationState.capture);stop.disabled=saving;stop.hidden=!captureHandle;};
	textarea.addEventListener('input',syncComposerControls);file.addEventListener('change',syncComposerControls);selector.addEventListener('change',syncComposerControls);language.addEventListener('change',syncComposerControls);consent.addEventListener('change',syncComposerControls);
	onClick(record,async()=>{if(!current()||noteSaveOwner||captureStarting||captureHandle||annotationState.capture||jude.captureAttempt||jude.captureStarting||jude.capture||jude.transcribing)return;const owner={controller:new AbortController(),stop:async()=>{owner.controller.abort();if(annotationState.capture===owner)annotationState.capture=null;return null;}};captureOwner=owner;captureStarting=true;annotationState.capture=owner;syncComposerControls();try{const capture=await annotationCapture((recording,finishedCapture)=>{if(!current()||captureOwner!==owner)return;capturedRecording=recording;file.value='';status.textContent=t('annotationReady');if(captureHandle===finishedCapture)captureHandle=null;captureStarting=false;if(annotationState.capture===owner||annotationState.capture===finishedCapture)annotationState.capture=null;captureOwner=null;syncComposerControls();},60,{isCurrent:current,signal:owner.controller.signal});if(captureOwner!==owner||annotationState.capture!==owner||!current()){void capture.stop(false);return;}if(capture.stopped){if(annotationState.capture===owner)annotationState.capture=null;captureOwner=null;captureStarting=false;syncComposerControls();return;}captureHandle=capture;annotationState.capture=capture;stop.hidden=false;status.textContent=t('annotationRecording');}catch(error){if(annotationState.capture===owner)annotationState.capture=null;if(current()&&captureOwner===owner&&error.name!=='AbortError')status.textContent=t('annotationCaptureError');}finally{if(annotationState.capture===owner)annotationState.capture=null;if(captureOwner===owner){captureStarting=false;syncComposerControls();}}});
	onClick(stop,()=>{if(!current()||noteSaveOwner||!captureHandle)return;const handle=captureHandle,owner=captureOwner;void handle.stop(true).finally(()=>{if(captureHandle===handle)captureHandle=null;if(captureOwner===owner)captureOwner=null;if(current())syncComposerControls();});});
	let captureDisposed=false;const disposeCapture=()=>{if(captureDisposed)return;captureDisposed=true;const owner=captureOwner,handle=captureHandle;captureOwner=null;captureHandle=null;captureStarting=false;capturedRecording=null;file.value='';if(annotationState.capture===owner||annotationState.capture===handle)annotationState.capture=null;owner?.controller.abort();if(handle)void handle.stop(false);};
	box._annotationCloseCleanup=disposeCapture;host.closest('dialog')?.addEventListener('close',disposeCapture,{once:true});
	const mutationFor=()=>{const target=selector.value,key=annotationMutationKey(batch,target),old=annotationState.pending.get(key);if(old&&old.text===textarea.value&&old.language===language.value&&old.consent===(consent.checked?'yes':'no'))return old;const next={id:crypto.randomUUID(),text:textarea.value,language:language.value,consent:consent.checked?'yes':'no'};annotationState.pending.set(key,next);return next;};
	onClick(save,async()=>{if(!current()||noteSaveOwner||captureStarting||captureHandle||annotationState.capture||!textarea.value.trim())return;if(new TextEncoder().encode(textarea.value).length>16384){status.textContent=t('annotationTextTooLarge');return;}const targetAsset=selector.value,pending=mutationFor(),owner={kind:'text',pending};noteSaveOwner=owner;syncComposerControls();status.textContent=t('annotationSaving');try{const result=await request(`/upload-annotations/text?library=${encodeURIComponent(item.library_id)}`,{method:'POST',body:{batch,asset_id:targetAsset,language:pending.language,consent:pending.consent,mutation_id:pending.id,text:pending.text},epoch});if(!current())return;if(!annotationNotesValid({library_id:item.library_id,asset_id:item.asset_id,batch,page:1,page_size:20,total:1,items:[result]},item)||result.kind!=='text'||result.original_text!==pending.text||result.asset_id!==(targetAsset||null))throw new Error('Invalid note receipt');const notes=host.querySelector('.annotation-notes');if(notes){notes.querySelector('.annotation-empty')?.remove();renderAnnotationNote(notes,result,item.asset_id);}const unchanged=textarea.value===pending.text&&selector.value===targetAsset&&language.value===pending.language&&consent.checked===(pending.consent==='yes');if(unchanged){textarea.value='';annotationState.pending.delete(annotationMutationKey(batch,targetAsset));}status.textContent=t('annotationSaved');}catch(error){if(!current()||error.name==='AbortError')return;status.textContent=t('annotationSaveUncertain');}finally{if(noteSaveOwner===owner)noteSaveOwner=null;if(current())syncComposerControls();}});
	onClick(audioSave,async()=>{if(!current()||noteSaveOwner||captureStarting||captureHandle||annotationState.capture)return;const recording=file.files?.[0]||capturedRecording;if(!recording){status.textContent=t('annotationNoRecordings');return;}if(!/\.wav$/i.test(recording.name)||recording.size>2*1024*1024){status.textContent=t('annotationAudioTooLarge');return;}const targetAsset=selector.value,key=`audio:${annotationMutationKey(batch,targetAsset)}`,old=annotationState.pending.get(key),choice=consent.checked?'yes':'no',pending=old&&old.file===recording&&old.language===language.value&&old.consent===choice?old:{id:crypto.randomUUID(),file:recording,language:language.value,consent:choice},owner={kind:'audio',pending,recording,targetAsset};annotationState.pending.set(key,pending);noteSaveOwner=owner;syncComposerControls();status.textContent=t('annotationSaving');const controller=new AbortController();state.controllers.add(controller);try{const headers={'Content-Type':'audio/wav','X-Annotation-Batch':batch,'X-Annotation-Language':pending.language,'X-Local-Processing-Consent':pending.consent,'X-Annotation-Mutation-Id':pending.id};if(targetAsset)headers['X-Annotation-Asset-Id']=targetAsset;if(state.csrf)headers['X-CSRF-Token']=state.csrf;const response=await fetch(`/upload-annotations/audio?library=${encodeURIComponent(item.library_id)}`,{method:'POST',headers,body:recording,credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});if(!current())return;if(!response.ok)throw new Error('Recording save failed');const result=await response.json();if(!current())return;if(!annotationNotesValid({library_id:item.library_id,asset_id:item.asset_id,batch,page:1,page_size:20,total:1,items:[result]},item)||result.kind!=='audio'||result.asset_id!==(targetAsset||null))throw new Error('Invalid recording receipt');const notes=host.querySelector('.annotation-notes');if(notes){notes.querySelector('.annotation-empty')?.remove();renderAnnotationNote(notes,result,item.asset_id);}const unchanged=(file.files?.[0]||capturedRecording)===recording&&selector.value===targetAsset&&language.value===pending.language&&consent.checked===(pending.consent==='yes');if(unchanged){file.value='';capturedRecording=null;annotationState.pending.delete(key);}status.textContent=t('annotationAudioSuccess');}catch(error){if(!current()||error.name==='AbortError')return;status.textContent=t('annotationAudioError');}finally{state.controllers.delete(controller);if(noteSaveOwner===owner)noteSaveOwner=null;if(current())syncComposerControls();}});
	syncComposerControls();
	host.append(box);return box;
  }
  async function loadAnnotations(host,item,epoch,account,current){
	const section=el('section');section.className='annotation-list';const heading=el('h4');heading.textContent=t('annotationListTitle');const notes=el('div');notes.className='annotation-notes';section.append(heading,notes);host.append(section);
	try{const data=await request(`/upload-annotations?library=${encodeURIComponent(item.library_id)}&asset_id=${encodeURIComponent(item.asset_id)}`,{epoch});if(!current())return;if(!annotationNotesValid(data,item))throw new Error('Invalid annotations');
	  for(const note of data.items)renderAnnotationNote(notes,note,item.asset_id);
	  if(!notes.childElementCount){const empty=el('p');empty.className='fine annotation-empty';empty.textContent=t('annotationEmpty');notes.append(empty);}
	  if(data.intake_enabled===true)annotationComposer(host,item,data.batch,epoch,account);
	  else{const unavailable=el('p');unavailable.className='fine';unavailable.textContent=t('annotationIntakeClosed');host.append(unavailable);}
	}catch(error){if(!current())return;section.remove();const unavailable=el('p');unavailable.className='fine';unavailable.textContent=t('annotationUnavailable');host.append(unavailable);}
  }
  function attachAnnotationDialog(card,item,epoch,account){
	const open=el('button');open.type='button';open.className='annotation-open quiet';open.textContent=t('annotationTitle');
	const dialog=el('dialog');dialog.className='annotation-dialog';
	const header=el('div');header.className='annotation-dialog-heading';
	const title=el('h3');title.id=`annotation-dialog-title-${item.asset_id}`;title.textContent=`${t('annotationTitle')} · ${t(item.kind==='image'?'photo':'video')} ${item.asset_id}`;dialog.setAttribute('aria-labelledby',title.id);
	const close=el('button');close.type='button';close.className='quiet';close.textContent=t('close');onClick(close,()=>{content.querySelectorAll('.annotation-composer').forEach(box=>box._annotationCloseCleanup?.());dialog.close();});
	const content=el('div');content.className='annotation-dialog-content';header.append(title,close);dialog.append(header,content);card.append(open,dialog);
	let load=0;
	onClick(open,()=>{
	  if(stale(epoch)||account!==state.profile?.account_id||state.library!==item.library_id)return;
	  dialog.showModal();const currentLoad=++load;content.replaceChildren();
	  const current=()=>dialog.open&&load===currentLoad&&!stale(epoch)&&account===state.profile?.account_id&&state.library===item.library_id;
	  void loadAnnotations(content,item,epoch,account,current);
	});
	dialog.addEventListener('close',()=>{load++;content.querySelectorAll('.annotation-composer').forEach(box=>box._annotationCloseCleanup?.());if(annotationState.capture)void annotationState.capture.stop(false);content.replaceChildren();});
  }
  async function loadViewerAnnotations(append=false){
	const asset=storyState.asset;if(!asset||!$('viewer').open)return;
	const epoch=state.generation,viewer=state.viewerGeneration,library=state.library;
	const selected={library_id:library,asset_id:String(asset.id)};
	const page=append?viewerAnnotationState.page+1:1,load=++viewerAnnotationState.load;
	const current=()=>!stale(epoch)&&viewer===state.viewerGeneration&&load===viewerAnnotationState.load&&library===state.library&&$('viewer').open;
	const section=$('viewer-annotations'),list=$('viewer-annotations-list'),more=$('viewer-annotations-more');
	more.disabled=true;
	if(!append){viewerAnnotationState.page=1;viewerAnnotationState.total=0;viewerAnnotationState.batch=null;list.replaceChildren();section.hidden=true;}
	try{
	  const data=await request(`/upload-annotations?library=${encodeURIComponent(library)}&asset_id=${encodeURIComponent(selected.asset_id)}&page=${page}`,{epoch});
	  if(!current())return;
	  if(!annotationNotesValid(data,selected,page)||(append&&data.batch!==viewerAnnotationState.batch))throw new Error('Invalid annotations');
	  viewerAnnotationState.page=page;viewerAnnotationState.total=data.total;viewerAnnotationState.batch=data.batch;
	  if(data.total){section.hidden=false;for(const note of data.items)renderAnnotationNote(list,note,selected.asset_id);}
	  $('viewer-annotations-status').textContent='';more.hidden=page*20>=data.total;
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  if(error.status===401){section.hidden=true;more.hidden=true;return;}
	  if(!append)section.hidden=false;
	  $('viewer-annotations-status').textContent=t('annotationUnavailable');
	}finally{if(current())more.disabled=false;}
  }
  const preparationStages=['preview','index','faces','caption','video_probe'];
  const preparationStates=new Set(['awaiting_review','pending','running','finished','failed','dead','unknown','not_applicable']);
  const photoProgressKeys='thumbnail,hash_task,hash_recorded,waiting_for_hash';
  function preparationKeys(value,names){
	return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===names.split(',').sort().join(',');
  }
  function photoProgressValid(value,names=photoProgressKeys){
	return preparationKeys(value,names)&&[value.thumbnail,value.hash_task].every(status=>
	  status!=='not_applicable'&&preparationStates.has(status))&&typeof value.hash_recorded==='boolean'&&typeof value.waiting_for_hash==='boolean';
  }
  function preparationStateLabel(value){return ({awaiting_review:'preparationAwaiting',pending:'preparationPending',running:'preparationRunning',finished:'preparationFinished',failed:'preparationFailed',dead:'preparationDead',unknown:'preparationUnknown',not_applicable:'preparationNA'})[value]||'preparationUnknown';}
  function preparationPageValid(data,page,history,profile){
	const keys=preparationKeys;
	if(!keys(data,'version,page,page_size,total,items')||![1,2].includes(data.version)||data.page!==page||data.page_size!==10||data.total!==history.total||!Array.isArray(data.items)||data.items.length!==history.items.length)return false;
	const receipts=new Map(history.items.map(item=>[item.asset_id,item]));
	if(receipts.size!==history.items.length)return false;
	const preparations=new Map();
	for(const item of data.items){
	  if(!keys(item,'asset_id,created_at,bytes,kind,state,library_id,processing')||typeof item.asset_id!=='string'||preparations.has(item.asset_id))return false;
	  const receipt=receipts.get(item.asset_id);
	  if(!receipt||item.created_at!==receipt.created_at||item.bytes!==receipt.bytes||item.kind!==receipt.kind||item.state!==receipt.state||item.library_id!==receipt.library_id)return false;
	  if(item.processing===null){if(item.state==='available')return false;preparations.set(item.asset_id,item);continue;}
	  if(item.state!=='available'||!availableLibraries(profile).some(member=>member.library_id===item.library_id))return false;
	  const prep=item.processing;
	  const photoProgress=data.version===2&&item.kind==='image';
	  if(!keys(prep,photoProgress?'stages,records,availability,photo_progress':'stages,records,availability')||!keys(prep.stages,'preview,index,faces,caption,video_probe')||!keys(prep.records,'image_vector,caption,face_detections')||!keys(prep.availability,'preview,playback'))return false;
	  if(photoProgress&&(!photoProgressValid(prep.photo_progress)||prep.photo_progress.thumbnail!==prep.stages.preview))return false;
	  if(!preparationStages.every(stage=>preparationStates.has(prep.stages[stage])))return false;
	  // v1 has only two kind-specific NA stages. Availability is deliberately
	  // conservative: this endpoint never verifies that preview/playback works.
	  const expectedNotApplicable=item.kind==='image'?['video_probe']:item.kind==='video'?['faces']:[];
	  if(!['image','video'].includes(item.kind)||!preparationStages.every(stage=>expectedNotApplicable.includes(stage)?prep.stages[stage]==='not_applicable':prep.stages[stage]!=='not_applicable'))return false;
	  if(prep.availability.preview!=='unknown'||prep.availability.playback!==(item.kind==='image'?'not_applicable':'unknown'))return false;
	  if(!Object.values(prep.records).every(value=>typeof value==='boolean'))return false;
	  preparations.set(item.asset_id,item);
	}
	return preparations.size===receipts.size;
  }
  function preparationRow(label,value){const row=el('div');row.className='preparation-row';const name=el('span');name.textContent=t(label);const status=el('span');status.textContent=t(value);row.append(name,status);return row;}
  function appendPhotoProgress(rows,progress){
	rows.append(preparationRow('photoHashTask',preparationStateLabel(progress.hash_task)));
	const grouping=progress.waiting_for_hash?'photoHashWaiting':progress.hash_recorded?'photoHashReady':'photoHashMissing';
	rows.append(preparationRow('photoGrouping',grouping));
  }
  function setPreparation(card,item,processing,unavailable=false,unsupported=false,loading=false){
	const box=card.querySelector('.upload-preparation');if(!box)return;
	const summary=box.querySelector('summary');summary.replaceChildren();const title=el('span');title.textContent=t('preparationTitle');const compact=el('span');compact.className='preparation-compact';
	const stages=processing?.stages;const values=stages?preparationStages.map(key=>stages[key]):[];
	if(processing?.photo_progress)values.push(processing.photo_progress.hash_task);
	const needs=values.some(value=>value==='failed'||value==='dead');const running=values.includes('running');const pending=values.includes('pending');const applicable=values.filter(value=>value!=='not_applicable');const finished=applicable.length>0&&applicable.every(value=>value==='finished');
	compact.textContent=loading?t('preparationLoading'):unsupported?t('preparationUnsupported'):unavailable?t('preparationUnavailable'):needs?t('preparationFailed'):running?t('preparationRunning'):pending?t('preparationPending'):finished?t('preparationTasksFinished'):t('preparationUnknown');summary.append(title,compact);
	if(needs||running||pending)box.dataset.processing=needs?'attention':'active';
	else delete box.dataset.processing;
	const body=box.querySelector('.preparation-body');body.replaceChildren();
	if(unavailable||unsupported||!processing){const status=el('p');status.className='fine';status.textContent=loading?t('preparationLoading'):unsupported?t('preparationUnsupported'):unavailable?t('preparationUnavailable'):t('preparationUnknown');body.append(status);return;}
	const rows=el('div');rows.className='preparation-rows';
	const names={preview:'preparationStagePreview',index:'preparationStageIndex',faces:'preparationStageFaces',caption:'preparationStageCaption',video_probe:'preparationStageVideoProbe'};
	for(const stage of preparationStages)rows.append(preparationRow(names[stage],preparationStateLabel(stages[stage])));
	if(processing.photo_progress)appendPhotoProgress(rows,processing.photo_progress);
	const heading=el('h4');heading.textContent=t('preparationRecords');rows.append(heading);
	for(const [key,label] of [['image_vector','preparationVector'],['caption','preparationCaptionRecord'],['face_detections','preparationFacesRecord']])rows.append(preparationRow(label,processing.records[key]?'preparationPresent':'preparationAbsent'));
	const avail=el('h4');avail.textContent=t('preparationAvailability');rows.append(avail);
	rows.append(preparationRow('preparationPreviewAvailability',processing.availability.preview==='not_applicable'?'preparationNA':'preparationUnverified'));
	rows.append(preparationRow('preparationPlaybackAvailability',processing.availability.playback==='not_applicable'?'preparationNA':'preparationUnverified'));
	body.append(rows);
	if(needs){const note=el('p');note.className='fine preparation-attention';note.textContent=t('preparationDoNotRetry');body.append(note);}
  }
  function cancelUploadPreparation(){myUploadsState.preparationLoad++;if(myUploadsState.preparationController){myUploadsState.preparationController.abort();myUploadsState.preparationController=null;}}
  async function loadUploadPreparation(page,history,{epoch,account,load}={}){
	cancelUploadPreparation();const controller=new AbortController();myUploadsState.preparationController=controller;const operation=myUploadsState.preparationLoad;
	const library=state.library;const current=()=>!stale(epoch)&&account===state.profile?.account_id&&library===state.library&&load===myUploadsState.load&&operation===myUploadsState.preparationLoad&&$('my-uploads-panel').open&&!controller.signal.aborted;
	const cards=[...$('my-uploads-list').querySelectorAll('.receipt-card')];for(const card of cards)setPreparation(card,history.items.find(item=>item.asset_id===card.dataset.asset),null,false,false,true);
	try{
	  const options={epoch,signal:controller.signal};
	  const path=`/upload-preparation?page=${page}`;
	  let data;
	  try{data=await request(path+'&version=2',options);}
	  catch(error){
		if(error.status!==400||!current())throw error;
		data=await request(path,options);
	  }
	  await uploadCentre.afterUploadPress(controller.signal);
	  if(!current())return;
	  if(!preparationPageValid(data,page,history,state.profile)){for(const card of cards)setPreparation(card,null,null,true);return;}
	  const receipts=new Map(history.items.map(item=>[item.asset_id,item]));
	  for(const item of data.items){const card=cards.find(candidate=>candidate.dataset.asset===item.asset_id);setPreparation(card,receipts.get(item.asset_id),item.processing);}
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  if(error.status===401){for(const card of cards)setPreparation(card,null,null,true);await failure(error,epoch);return;}
	  if(error.status===403){for(const card of cards)setPreparation(card,null,null,true);await failure(error,epoch);return;}
	  await uploadCentre.afterUploadPress(controller.signal);
	  if(!current())return;
	  const unsupported=[404,405,501].includes(error.status);
	  for(const card of cards)setPreparation(card,null,null,!unsupported,unsupported);
	}finally{
	  if(current())uploadCentre.processing();
	  if(myUploadsState.preparationController===controller)myUploadsState.preparationController=null;
	}
  }

  function uploadThumbnail(id,kind){
	const wrap=el('span');
	wrap.className='upload-thumb';
	wrap.setAttribute('aria-hidden','true');
	const fallback=$(kind==='video'?'media-video-icon':'media-photo-icon');
	wrap.append(fallback.content.cloneNode(true));
	const image=el('img');
	image.alt='';image.loading='lazy';image.decoding='async';
	image.addEventListener('error',()=>image.remove(),{once:true});
	image.src=safeMediaURL(id,'thumbnail');
	wrap.append(image);
	if(kind==='video')wrap.classList.add('is-video');
	return wrap;
  }

  // Receipt history spans libraries. Picks are local to this open panel,
  // in tap order, and must all be reauthorized together before editing.
  const uploadStory=(()=>{
	const chosen=new Map(),list=$('upload-story-list'),tray=$('upload-story-picks');
	const start=$('upload-story-start'),clear=$('upload-story-clear'),notice=$('upload-story-status');
	const addPage=$('upload-story-page');
	// Native tab navigation can land behind either sticky edge of My uploads.
	// Check the label after the browser has scrolled and when a pick opens the tray.
	const panel=$('my-uploads-panel');
	function revealKeyboardFocus(control){
	  if(!panel.contains(control)||tray.contains(control)||!control.matches(':focus-visible'))return;
	  requestAnimationFrame(()=>{
		if(!panel.open||document.activeElement!==control||!control.matches(':focus-visible'))return;
		const rect=(control.closest('.receipt-story-choice')||control).getBoundingClientRect();
		const top=Math.max(0,$('memory-navigation').getBoundingClientRect().bottom)+8;
		const bottom=(tray.hidden?innerHeight:Math.min(innerHeight,tray.getBoundingClientRect().top))-8;
		if(!rect.height||bottom<=top)return;
		if(rect.top<top||rect.height>bottom-top)window.scrollBy(0,rect.top-top);
		else if(rect.bottom>bottom)window.scrollBy(0,rect.bottom-bottom);
	  });
	}
	panel.addEventListener('focusin',event=>revealKeyboardFocus(event.target));
	let pageItems=[],added=[];
	let limit=null,operation=null,feedback=null;
	function message(key=null){
	  feedback=key;
	  notice.textContent=key?t(key):'';
	}
	function sourceTitle(id,kind){
	  return t(kind==='image'?'photo':'video')+' '+id;
	}
	function author(){
	  return !state.locked&&state.profile?.memberships.some(m=>m.available===true&&
		m.library_id===state.library&&['owner','contributor'].includes(m.role));
	}
	function eligible(item){
	  return item.state==='available'&&item.library_id===state.library&&author();
	}
	function beginPage(){
	  pageItems=[];added=[];addPage.hidden=true;
	}
	function unpicked(){
	  return pageItems.filter(item=>eligible(item)&&!chosen.has(item.asset_id));
	}
	function sync(){
	  const enabled=limit>0&&author(),full=enabled&&chosen.size>=limit;
	  let order=0;
	  for(const [id,item] of chosen){
		item.position.textContent=String(++order);
		item.remove.disabled=!!operation;
		const label=t('uploadStoryRemove').replace('{asset}',sourceTitle(id,item.kind));
		item.remove.title=label;
		item.remove.setAttribute('aria-label',label);
	  }
	  for(const input of $('my-uploads-list').querySelectorAll('.receipt-story-pick')){
		const pick=chosen.get(input.value);
		input.checked=!!pick;
		input.disabled=!!operation||!enabled||(full&&!pick);
		input.parentElement.hidden=!enabled;
		const copy=pick?t('uploadStoryPicked').replace('{order}',pick.position.textContent):t('uploadStoryPick');
		input.nextElementSibling.textContent=copy;
		input.setAttribute('aria-label',copy+' · '+sourceTitle(input.value,input.dataset.kind));
	  }
	  tray.hidden=!chosen.size;
	  $('upload-story-count').textContent=String(chosen.size);
	  start.disabled=!!operation||!enabled||myUploadsState.busy;
	  clear.disabled=!!operation;
	  const remaining=limit-chosen.size,missing=unpicked().length;
	  const overflow=enabled&&missing>remaining;
	  addPage.hidden=!enabled||pageItems.length<2||(!added.length&&(!missing||overflow));
	  addPage.disabled=!!operation||myUploadsState.busy;
	  addPage.textContent=addPage.hidden?'':webUploadText(added.length?'uploadStoryUndo':'uploadStoryPage',
		{count:added.length||missing});
	  $('upload-story-note').hidden=!(full||overflow);
	  $('upload-story-note').textContent=full?t('uploadStoryFull'):
		overflow?webUploadText('uploadStoryRoom',{count:remaining}):'';
	  if(enabled&&$('my-uploads-list').querySelector('.receipt-story-pick')&&
		 $('my-uploads-status').textContent===t('receiptHelp')){
		$('my-uploads-status').textContent=t('uploadStoryHint').replace('{limit}',String(limit));
	  }
	}
	function reset(){
	  operation?.abort();operation=null;
	  added=[];chosen.clear();list.replaceChildren();message();sync();
	}
	function removePick(id){
	  const item=chosen.get(id);
	  if(!item)return;
	  item.row.remove();chosen.delete(id);
	}
	function drop(id){
	  added=[];removePick(id);message();sync();
	}
	function focusChoice(id){
	  const box=[...$('my-uploads-list').querySelectorAll('.receipt-story-pick')].find(input=>input.value===id&&!input.disabled);
	  (box||$('my-uploads-refresh')).focus();
	}
	function appendPick(id,kind){
	  const row=el('li'),remove=el('button'),position=el('span');
	  row.dataset.asset=id;
	  remove.type='button';
	  onClick(remove,()=>{
		if(operation||chosen.get(id)?.row!==row)return;
		const neighbor=row.nextElementSibling||row.previousElementSibling;
		drop(id);
		if(neighbor)neighbor.firstElementChild.focus();else focusChoice(id);
	  });
	  position.className='upload-story-position';
	  remove.append(uploadThumbnail(id,kind),position);
	  row.append(remove);list.append(row);
	  chosen.set(id,{kind,row,remove,position});
	}
	function showPicks(){
	  message();sync();
	  list.scrollLeft=list.scrollWidth;
	  revealKeyboardFocus(document.activeElement);
	}
	// Batch only the local selection. Preserve earlier taps, including ones
	// from this page. The single story handoff still checks every source.
	onClick(addPage,()=>{
	  if(addPage.hidden||operation||myUploadsState.busy||!author()||!limit||!$('my-uploads-panel').open)return;
	  if(added.length){
		for(const id of added)removePick(id);
		added=[];message();sync();
		return;
	  }
	  const items=unpicked();
	  if(!items.length||items.length>limit-chosen.size)return;
	  added=items.map(item=>item.asset_id);
	  for(const item of items)appendPick(item.asset_id,item.kind);
	  showPicks();
	});
	function offer(card,item,current){
	  const id=item.asset_id;
	  if(!eligible(item))return;
	  const label=el('label'),input=el('input'),copy=el('span');
	  label.className='receipt-story-choice';label.hidden=true;
	  input.type='checkbox';input.className='receipt-story-pick';input.value=id;
	  input.dataset.kind=item.kind;
	  input.addEventListener('change',()=>{
		if(!current()||!card.isConnected||!eligible(item)||!limit||operation){sync();return;}
		if(!input.checked)drop(id);
		else if(!chosen.has(id)&&chosen.size<limit){added=[];appendPick(id,item.kind);showPicks();}
		else sync();
	  });
	  label.append(input,copy);card.append(label);
	}
	function invalidatePicks(){
	  clearReceiptNames();
	  beginPage();
	  reset();cancelUploadPreparation();
	  myUploadsState.load++;myUploadsState.busy=false;
	  $('my-uploads-list').querySelector('.annotation-dialog[open]')?.close();
	  $('my-uploads-list').replaceChildren();
	  $('my-uploads-pages').hidden=true;
	  $('my-uploads-refresh').disabled=false;
	  $('my-uploads-status').textContent=t('uploadStoryChanged');
	  $('my-uploads-refresh').focus();
	}
	function checkPage(items){
	  pageItems=items.filter(eligible);
	  if(items.some(item=>chosen.has(item.asset_id)&&
		(!eligible(item)||chosen.get(item.asset_id).kind!==item.kind)))invalidatePicks();
	}
	async function open(){
	  if(!chosen.size||!limit||!author()||operation||state.busy||myUploadsState.busy||!$('my-uploads-panel').open)return;
	  const epoch=state.generation,account=state.profile.account_id,library=state.library;
	  const controller=new AbortController(),ids=[...chosen.keys()];
	  operation=controller;
	  const current=()=>operation===controller&&!stale(epoch)&&state.profile?.account_id===account&&
		state.library===library&&!state.locked&&$('my-uploads-panel').open;
	  message('uploadStoryChecking');sync();
	  const timeout=setTimeout(()=>controller.abort(),30000);
	  try{
		const response=await request('/uploads/story-selection',{method:'POST',epoch,signal:controller.signal,
		  body:{library_id:library,asset_ids:ids}});
		if(!current())return;
		if(controller.signal.aborted){message('uploadStoryRetry');return;}
		if(response?.library_id!==library||!Array.isArray(response.items)||response.items.length!==ids.length||
		  !response.items.every((item,index)=>item?.id===ids[index]&&item.kind===chosen.get(item.id)?.kind)){
		  invalidatePicks();return;
		}
		const frames=response.items.map(({id,kind})=>({id,kind}));
		const opened=limit&&author()&&storyWorkspace?.fromUploads(frames);
		message(opened?null:'uploadStoryBusy');
	  }catch(error){
		if(!current())return;
		if(error.status===401)await failure(error,epoch);
		else if(error.status===403)invalidatePicks();
		else message('uploadStoryRetry');
	  }finally{
		clearTimeout(timeout);
		if(operation===controller){operation=null;sync();}
	  }
	}
	onClick(clear,()=>{
	  if(operation)return;
	  const first=chosen.keys().next().value;
	  reset();focusChoice(first);
	});
	onClick(start,()=>void open());
	return {offer,reset,beginPage,checkPage,sync,
	  get active(){return chosen.size>0;},
	  translate(){
		message(feedback);
		sync();
		if(!operation&&!annotationState.capture&&$('my-uploads-panel').open)void loadMyUploads();
	  },
	  access(next){
		if(limit===next)return;
		limit=next;
		if(next===0&&chosen.size)invalidatePicks();else sync();
	  }
	};
  })();

  async function loadMyUploads(){
	if(state.locked||!state.profile||!$('my-uploads-panel').open)return;
	$('upload-preparation-jump').hidden=true;
	void uploadCentre.refresh();
	$('my-uploads-name-toggle').hidden=true;
	uploadStory.beginPage();
	cancelUploadPreparation();const epoch=state.generation,account=state.profile.account_id,load=++myUploadsState.load,page=myUploadsState.page;
	const current=()=>!stale(epoch)&&account===state.profile?.account_id&&load===myUploadsState.load&&$('my-uploads-panel').open;
	myUploadsState.busy=true;uploadStory.sync();$('my-uploads-refresh').disabled=true;$('my-uploads-list').querySelector('.annotation-dialog[open]')?.close();$('my-uploads-list').replaceChildren();$('my-uploads-pages').hidden=true;$('my-uploads-status').textContent=t('loading');
	try{
	  const path=`/uploads?page=${page}`;
	  let data,withNotes=Boolean(state.library);
	  try{data=await request(withNotes?path+'&notes_for='+encodeURIComponent(state.library):path,{epoch});}
	  catch(error){
		if(!current()||!withNotes||error.status!==400)throw error;
		withNotes=false;
		data=await request(path,{epoch});
	  }
	  if(!current())return;
	  if(!receiptPageValid(data,page,withNotes))throw new Error('Invalid upload history');
	  myUploadsState.total=data.total;
	  for(const item of data.items){
		const card=el('article');card.className='receipt-card';card.dataset.asset=item.asset_id;
		const title=el('h3');title.textContent=`${t(item.kind==='image'?'photo':'video')} ${item.asset_id}`;
		const meta=el('p');meta.className='fine';meta.textContent=`${new Date(item.created_at*1000).toLocaleString(state.language==='zh'?'zh-CN':'en')} · ${uploadSize(item.bytes)}`;
		const label=el('p');label.className='receipt-state';label.textContent=t(item.state==='available'?'receiptAvailable':item.state==='awaiting_review'?'receiptAwaiting':'receiptUnavailable');card.append(title,meta,label);
		const preparation=el('details');preparation.className='upload-preparation';preparation.dataset.asset=item.asset_id;const summary=el('summary');const summaryTitle=el('span');summaryTitle.textContent=t('preparationTitle');const compact=el('span');compact.className='preparation-compact';compact.textContent=t('preparationUnknown');summary.append(summaryTitle,compact);const body=el('div');body.className='preparation-body';preparation.append(summary,body);card.append(preparation);
		const available=item.state==='available'&&availableLibraries(state.profile).some(m=>m.library_id===item.library_id);
		if(available){
		  const button=el('button');button.type='button';button.className='quiet';button.textContent=t('receiptOpen');onClick(button,async()=>{
			if(!current()||state.busy||$('viewer').open)return;
			const asset={id:item.asset_id,kind:item.kind};
			if(webUploadState.plan){
			  if(item.library_id!==state.library){
				$('my-uploads-status').textContent=t('receiptOpenAfterUpload');
			  }else if(abandonStory())await openAsset(asset);
			  return;
			}
			if(!abandonStory())return;
			button.disabled=true;state.library=item.library_id;state.page=1;
			const openingEpoch=state.generation+1;await restore(false);
			if(stale(openingEpoch)||state.locked||state.profile?.account_id!==account||state.library!==item.library_id)return;
			const gallery=loadGallery(),galleryEpoch=state.generation;await gallery;
			if(stale(galleryEpoch)||state.locked||state.profile?.account_id!==account||state.library!==item.library_id)return;
			await openAsset(asset);
		  });card.append(button);
		}
		if(item.notes_available===true&&state.library&&((item.state==='available'&&state.library===item.library_id)||item.state==='awaiting_review'))
		  attachAnnotationDialog(card,{...item,library_id:state.library},epoch,account);
		if(available&&item.library_id===state.library){
		  const heading=el('div'),body=el('div');
		  heading.className='receipt-summary';
		  body.append(title,meta,label);
		  heading.append(uploadThumbnail(item.asset_id,item.kind),body);
		  card.prepend(heading);
		  uploadStory.offer(card,item,current);
		}
		if(receiptName(item)){
		  const holder=el('p');
		  holder.className='receipt-local-file';holder.hidden=true;holder.receipt=item;
		  title.after(holder);
		}
		$('my-uploads-list').append(card);
	  }
	  $('my-uploads-status').textContent=t(data.total?'receiptHelp':'myUploadsEmpty');$('my-uploads-pages').hidden=data.total===0;
	  $('my-uploads-page-label').textContent=`${t('page')} ${page} ${t('of')} ${Math.max(1,Math.ceil(data.total/10))}`;
	  $('my-uploads-previous').disabled=page<=1;$('my-uploads-next').disabled=page*10>=data.total;
	  uploadStory.checkPage(data.items);
	  renderReceiptNames();
	  if(current())void loadUploadPreparation(page,data,{epoch,account,load});
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  $('my-uploads-list').replaceChildren();$('my-uploads-status').textContent=t('myUploadsUnavailable');
	  if(error.status===401||error.status===403)await failure(error,epoch);
	}
	finally{if(current()){myUploadsState.busy=false;$('my-uploads-refresh').disabled=false;uploadStory.sync();}}
  }
  const storyState={asset:null,editing:null,dirty:false,busy:false,page:1,load:0,loading:false,history:0,deletes:new Map(),pending:null,search:null,suspended:null,notes:[]};
  const peopleState={page:1,total:0,load:0,query:'',named:'all'};
  const peopleReviewState={load:0,person:null,items:[],selected:new Set(),nextBefore:null,step:false,library:null,account:null,busy:false,statusKey:'',statusValues:null};
  const directoryState={page:1,total:0,load:0,query:'',person:null,assetLoad:0,assetPage:1,assetTotal:0};
  const tagState={page:1,total:0,load:0,query:'',tag:null,tagLoad:0,tagPage:1,tagTotal:0,open:null};
  const familyTagState={page:1,total:0,load:0,query:'',tag:null,tagLoad:0,assetPage:1,assetTotal:0};
  const duplicateState={page:1,total:0,load:0};
  // Date/media narrowing. `binding` is issued by the facets route and must be echoed to
  // the search route; `fingerprint` chains a later page to the exact filter it paginates.
  const discoveryState={binding:null,owner:null,active:false,modeToken:0,page:1,total:0,facetLoad:0,searchLoad:0,fingerprint:null,applied:false,appliedFilters:null,appliedLocationLabels:new Map(),placePage:1,placeTotal:0,places:[],selectedPlaces:new Set(),selectedPlaceLabels:new Map(),placeQuery:'',placesAvailable:false};
  let galleryLoad=0;
  const photoStackState={identity:null,groups:[],items:[],supported:false,scope:'page',indexRevision:null,preferenceRevision:0,pageSize:24,mode:'stacked',preferenceBusy:false,expanded:new Set(),covers:new Map(),excluded:new Map(),isCurrent:null};
  const unassignedState={page:1,total:0,load:0};
  const faceState={page:1,total:0,load:0};
  const albumState={page:1,total:0,load:0,draft:null,archivedLoad:0};
  const photoState={
	image:null,surface:null,mode:'fit',scale:1,presentation:null,pointers:new Map()
  };
  const sequenceState={items:[],index:0,origin:'single',playing:false,timer:null,busy:false,frameSearch:null,relatedPreview:null,assistantReturn:null};
  const transferState={selected:new Map(),source:null,destinations:[],review:null,busy:false,load:0,canMove:null};
  const uploadState={page:1,total:0,load:0,items:[],previewQueue:{token:0,pending:[],active:false}};
  let automaticPhotoProgressLoad=0;
  const tagReviewState={page:1,total:0,load:0,busy:false};
  function storyStatus(key){$('story-status').textContent=key?t(key):'';}
  function abandonStory(){return !storyState.busy&&(!storyState.dirty||window.confirm(t('unsavedStory')))&&(storyWorkspace?.canLeave()??true)&&(memoryGroups?.canLeave()??true);}
  function canLeaveViewer(){
	if(!sequenceState.relatedPreview?.isCurrent()&&!assistantFrameSearchItemCurrent(sequenceState.frameSearch,storyState.asset))return abandonStory();
	return !storyState.busy&&(!storyState.dirty||window.confirm(t('unsavedStory')))&&(memoryGroups?.canLeave()??true);
  }
  function closeViewerFromUI({askDate=false}={}){
	const context=sequenceState.frameSearch,returnToSearch=assistantFrameSearchItemCurrent(context,storyState.asset);
	const related=sequenceState.relatedPreview,returnToJude=sequenceState.assistantReturn;
	const question=askDate?returnToJude?.dateQuestion(storyState.asset):null;
	if(askDate&&(!question||sequenceState.busy||sequenceState.playing))return;
	if(!canLeaveViewer())return;
	closeViewer();
	if(returnToSearch&&assistantStoryAddTargetCurrent(context.entry)){
	  openAssistantWorkspace(context.entry.trigger);
	  $jude('workspace-content').scrollTop=context.scrollTop;
	  if(context.returnFocus?.isConnected)context.returnFocus.focus({preventScroll:true});
	}else if(context&&assistantStoryTarget===context.entry)closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	else if(related?.isCurrent()&&related.trigger.isConnected)related.trigger.focus({preventScroll:true});
	else if(returnToJude)returnToJude.restore(question);
  }
  function resetStoryEditor(){
	storyState.editing=null;storyState.dirty=false;storyState.pending=null;
	$('story-form').reset();$('story-form').hidden=true;$('story-compare').hidden=true;$('story-conflict').replaceChildren();
	lockStoryInputs(false);
  }
  function lockStoryInputs(locked){for(const id of ['story-title','story-byline','story-language','story-text'])$(id).disabled=locked;}
  function suspendDraft(){
	if(storyState.dirty&&state.profile&&storyState.asset)storyState.suspended={account:state.profile.account_id,library:state.library,asset:storyState.asset,editing:storyState.editing,pending:storyState.pending,locked:$('story-text').disabled,content:Object.fromEntries(['title','byline','text','language'].map(key=>[key,$('story-'+key).value]))};
  }
  async function restoreWithDraft(question=null){
	const restored=await restore();
	if(!restored||document.hidden)return;
	if(question&&question.account===String(state.profile?.account_id)&&question.library===state.library&&
	   !state.locked&&question.editRevision===assistantTextEditRevision&&!$jude('text').value){
	  holdQuestion(question);
	}
	const draft=storyState.suspended;storyState.suspended=null;
	if(draft&&draft.account===state.profile?.account_id&&draft.library===state.library){
	  const role=state.profile.memberships.find(member=>member.library_id===draft.library&&member.available)?.role;
	  if(role!=='owner'&&(role!=='contributor'||(draft.editing&&draft.editing.author_id!==draft.account)))return;
	  const authorized=await openAsset(draft.asset);
	  if(authorized&&!document.hidden&&storyState.asset?.id===draft.asset.id&&state.profile?.account_id===draft.account&&state.library===draft.library){editStory(draft.editing,draft.content);storyState.pending=draft.pending;lockStoryInputs(draft.locked);storyStatus(draft.locked?'storySaveError':'draftRecovered');}
	}
  }
  let statusKey = '';
  function status(key) {
	statusKey = key;
	const recheck=key==='checkLibrarySession';
	$('auth-session-note').hidden=!recheck;
	$('auth-session-note').textContent=recheck?t(key):'';
	for (const id of ['status','auth-feedback']) $(id).textContent = key&&!recheck ? t(key) : '';
  }
  function renderInvitation(){
	const profile=state.profile,fromLink=Boolean(receivedInvite&&!profile);
	$('auth').classList.toggle('with-invitation',fromLink);
	$('usual-welcome').hidden=fromLink;
	$('invitation-intro').hidden=$('forget-link').hidden=!fromLink;
	$('invitation-hint').textContent=fromLink?t(state.mode==='login'?'invitationLoginHint':'invitationNewHint'):'';
	$('register-tab').textContent=t(fromLink?'newMember':'join');
	$('manual-invitation').hidden=fromLink;
	$('code').disabled=fromLink;
	if(fromLink&&state.mode==='register'&&!state.busy)$('auth-submit').textContent=t('registerAndJoin');

	const pending=receivedInvite&&profile&&!state.locked&&receivedInvite.account===profile.account_id;
	$('link-invitation').hidden=!pending;
	$('link-account').textContent=pending?t('linkAccount').replace('{digits}','•••• '+profile.phone_login.slice(-4)):'';
	$('link-message').textContent=pending&&receivedInvite.notice?t(receivedInvite.notice):'';
	$('link-join').disabled=$('link-dismiss').disabled=acceptingInvitation;
	const uncertain=receivedInvite?.notice==='linkUnconfirmed';
	$('link-join').textContent=t(acceptingInvitation?'working':uncertain?'linkCheck':'linkJoin');

	const member=familyWelcome&&profile&&!state.locked&&familyWelcome.account===profile.account_id&&
	  familyWelcome.library===state.library&&availableLibraries(profile).find(item=>item.library_id===state.library);
	const joined=member&&['viewer','contributor'].includes(member.role);
	$('invitation-welcome').hidden=!joined;
	$('joined-title').textContent=joined?t('welcomeJoined').replace('{library}',()=>libraryTitle(state.library)):'';
	$('joined-role').textContent=joined?t(member.role):'';
	$('joined-help').textContent=joined?t(member.role==='contributor'?'joinedContributorHelp':'joinedViewerHelp'):'';
	$('welcome-upload').hidden=!joined||$('web-upload-upload').hidden||$('my-uploads-open').hidden;
  }
  function forgetInvitation(){
	receivedInvite=null;familyWelcome=null;
	$('code').value='';$('accept-code').value='';
	renderInvitation();
  }
  function focusInvitation(id){
	const heading=$(id);
	heading.focus({preventScroll:true});
	heading.closest('section').scrollIntoView({block:'nearest'});
  }
  function translate() {
	document.documentElement.lang = state.language === 'zh' ? 'zh-CN' : 'en';
	document.querySelectorAll('[data-i18n]').forEach(node => {node.textContent=t(node.dataset.i18n);});
	uploadUpdates.render();
	renderWebUploadQueue();
	renderWebUpload();
	renderInviteRole();
	$jude('text').placeholder=t('assistantComposerPlaceholder');
	$jude('strip-back').setAttribute('aria-label',t('assistantStripBack'));
	$jude('strip-forward').setAttribute('aria-label',t('assistantStripForward'));
	if($jude('results').classList.contains('assistant-results--strip'))$jude('results').setAttribute('aria-label',t('assistantStripLabel'));
	try{syncPrivateManagement(chat?.state());}catch{syncPrivateManagement(null);}
	$('language').textContent = state.language === 'en' ? '中文' : 'English';
	$('auth-submit').textContent=t(state.busy?'working':state.mode==='login'?'signIn':'join');
	renderInvitation();
	status(statusKey);
	$('gallery-filter-chips').setAttribute('aria-label',t('discoveryFilters'));
	$('memory-navigation').setAttribute('aria-label',t('memoryNavigation'));
	$('grid').setAttribute('aria-label',t('memoryMediaRegion'));
	updatePhotoStackControls();
	storyWorkspace?.translate();
	oralHistory?.translate();
	if(peopleReviewState.person)renderPeopleReview();
	if(peopleReviewState.statusKey)reviewStatus(peopleReviewState.statusKey,peopleReviewState.statusValues);
	renderAssistantTrail();
	const sceneTurn=$jude('results').__assistantRenderedTurn;if(sceneTurn?.version===4){renderAssistantSceneRanking(sceneTurn);const rows=$jude('search-summary-items');rows.replaceChildren();for(const line of assistantSearchLines(sceneTurn)){const li=el('li');li.textContent=line;rows.append(li);}for(const [i,rank] of Array.from($jude('results').querySelectorAll('.assistant-scene-rank')).entries())rank.textContent=t('assistantSceneRank').replace('{rank}',String((sceneTurn.scene_rank_start||1)+i));}
	if(jude.transcriptReviewPending){renderAssistantTranscriptLanguage();$jude('status').textContent=t('assistantTranscriptReady');}
	syncJude();
  }
  function closeViewer({keepFrame=false}={}) {
	memoryGroups?.clear();$('memory-groups').replaceChildren();storyState.notes=[];
	if(state.videoRetryTimer){clearTimeout(state.videoRetryTimer);state.videoRetryTimer=null;}
	if(state.videoController){state.videoController.abort();state.videoController=null;}
	if(state.captionController){state.captionController.abort();state.captionController=null;}
	const descriptions=$('viewer-descriptions');
	descriptions.ontoggle=null;
	descriptions.open=false;
	clearTimeout(sequenceState.timer);sequenceState.timer=null;sequenceState.playing=false;
	if(!keepFrame){
	  sequenceState.items=[];sequenceState.index=0;sequenceState.busy=false;
	  sequenceState.frameSearch=null;sequenceState.relatedPreview=null;sequenceState.assistantReturn=null;updateSequence();
	}
	resetPhotoView(keepFrame);
	faceState.load++;faceState.page=1;$('face-list').replaceChildren();$('face-panel').hidden=true;$('face-panel').open=false;$('face-status').textContent='';$('face-pages').hidden=true;
	storyState.asset=null;storyState.load++;storyState.history++;storyState.loading=false;storyState.deletes.clear();resetStoryEditor();
	viewerAnnotationState.load++;viewerAnnotationState.page=1;viewerAnnotationState.total=0;viewerAnnotationState.batch=null;
	$('viewer-annotations').hidden=true;$('viewer-annotations-list').replaceChildren();$('viewer-annotations-status').textContent='';$('viewer-annotations-more').hidden=true;
	$('story-list').replaceChildren();$('story-history').replaceChildren();$('story-history').hidden=true;$('story-add').hidden=true;$('story-more').hidden=true;storyStatus('');
	state.viewerGeneration++;
	if (!keepFrame&&$('viewer').open) $('viewer').close();
	$('viewer-media').querySelectorAll('video').forEach(video => {video.pause();video.removeAttribute('src');video.load();});
	$('viewer-media').replaceChildren(); $('captions').replaceChildren(); $('viewer-title').textContent='';syncViewerStoryChoice();
	$('viewer-controls').hidden=false;$('viewer-sequence').hidden=true;$('view-help').hidden=false;$('viewer-move').hidden=true;
	$('original').removeAttribute('href'); $('original').hidden=true;
  }
  function clearPhotos({cancelMemoryJobs=true}={}) {
	clearAnniversaries();
	$jude('private-thread-query').value='';
	resetPhotoStacks();
	resetVideoMoments();
	clearPeopleReview({hide:true});
	galleryItems=[];
	memoryGroups?.clearRecent?.();
	$('recent-memory-groups').open=false;
	$('recent-group-list').replaceChildren();
	$('recent-groups-story').replaceChildren();
	$('recent-groups-status').textContent='';
	$('recent-groups-refresh').hidden=true;
	oralHistory?.clear();
	$('oral-history-panel').open=false;
	if(storyWorkspace)storyWorkspace.clear({cancelCommunityJobs:cancelMemoryJobs});
	else $('saved-memory-status').textContent='';
	transferState.selected.clear();transferState.review=null;transferState.source=null;transferState.destinations=[];transferState.busy=false;transferState.canMove=null;
	transferState.load++;if($('transfer-review').open)$('transfer-review').close();
	if($('transfer-status'))$('transfer-status').textContent='';
	albumState.load++;$('album-list').replaceChildren();$('album-pages').hidden=true;$('album-status').textContent='';$('album-create').hidden=true;
	if($('album-editor').open)$('album-editor').close();$('album-editor').replaceChildren();
	closeViewer(); $('grid').replaceChildren(); $('pagination').hidden=true; $('empty').hidden=true;
	$('created-code').value=''; $('invitation-result').hidden=true; state.invite=null;
	$('accept-code').value=''; $('invite-phone').value='';
	$('invite-viewer').checked=true;renderInviteRole();
	state.memberGeneration++;$('member-list').replaceChildren();$('member-pages').hidden=true;
	$('member-policy-status').textContent='';
	peopleState.load++;$('people-list').replaceChildren();$('people-pages').hidden=true;$('people-status').textContent='';
	clearUploadReview();clearMyUploads();
  }
  function clearUploadReview(){
	uploadState.load++;uploadState.page=1;uploadState.items=[];uploadState.total=0;uploadReview.reset();uploadState.previewQueue.token++;uploadState.previewQueue.pending=[];uploadState.previewQueue.cancel?.();
	$('uploads-count').textContent='';$('uploads-count').removeAttribute('aria-label');$('uploads-status').textContent='';$('uploads-list').replaceChildren();$('uploads-pages').hidden=true;
	clearAutomaticPhotoProgress();stoppedVideos.clear();
	clearProposedTags();
  }
  function invalidate({cancelMemoryJobs=true,preserveLocaleResume=false,preserveStoryResume=false,keepUpdates=false,restoreLocation=true}={}) {
	if(keepUpdates)uploadUpdates.onGalleryChange();else uploadUpdates.clear();
	takeQuestion();
	const storyResume=preserveStoryResume&&!state.locked?readAssistantStoryResume():null;
	if(!preserveLocaleResume){if(localeAssistantResume)discardLocaleAssistantResume(localeAssistantResume,{clearDraft:true});else localeAssistantResumeOwner=null;}
	clearAssistantStorySelection();
	closeAssistantWorkspace({restoreFocus:false,restoreScroll:false,restoreLocation});
	stopAssistantSpeech();
	state.generation++;
	clearWebUpload();
	privateAssistantOperation++;
	chatBusy=false;
	privateCreationRetryId=null;
	chat?.state();
	if(jude.pendingTurn||jude.busy)resetAssistant();
	else if(jude.captureAttempt||jude.captureStarting||jude.capture||jude.transcribing||jude.transcriptionController||jude.transcriptReviewPending)resetAssistant({clearText:false});
	for (const controller of state.controllers) controller.abort();
	state.controllers.clear(); clearPhotos({cancelMemoryJobs});
	if(storyResume&&storyResume.account===state.profile?.account_id&&storyResume.library===state.library){
	  writeAssistantStoryResume(storyResume);
	}
	return state.generation;
  }
  function stale(epoch) {return epoch !== state.generation;}
  async function request(path, {method='GET',body,rawBody,responseType='json',epoch=state.generation,signal,extraHeaders,onResponse}={}) {
	if(body!==undefined&&rawBody!==undefined)throw new Error('Invalid request body');
	const controller=new AbortController(); state.controllers.add(controller);
	const abort=()=>controller.abort();if(signal){if(signal.aborted)controller.abort();else signal.addEventListener('abort',abort,{once:true});}
	const headers={Accept:responseType==='blob'?'audio/wav':'application/json'};
	if (body !== undefined) headers['Content-Type']='application/json';
	if (method!=='GET' && state.csrf) headers['X-CSRF-Token']=state.csrf;
	if(extraHeaders)Object.assign(headers,extraHeaders);
	try {
	  const response=await fetch(path,{method,headers,body:rawBody!==undefined?rawBody:body===undefined?undefined:JSON.stringify(body),
		credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
	  if(onResponse)onResponse(response);
	  if(stale(epoch)) throw new DOMException('Stale request','AbortError');
	  if(!response.ok) {
		const error=new Error('Request failed');error.status=response.status;
		// Keep only recognized public recovery codes. Error bodies may contain
		// private details, so never expose them.
		const requestedSearchVersion=extraHeaders?.['X-PhotoHouse-Search-Version'];
		const unsupportedSearchCapability=response.status===400&&/^\/assistant\/workspace\/v1\/capabilities\?/.test(path)&&['2','3'].includes(requestedSearchVersion);
		const uploadCompletion=method==='POST'&&/^\/upload-sessions\/[0-9a-f]{32}\/complete$/.test(path);
		if(([422,429,502,503,504].includes(response.status)||unsupportedSearchCapability||response.status===409&&/^\/story-workspace\/drafts\//.test(path)||uploadCompletion&&response.status===415)&&response.body){
		  const contentType=response.headers.get('content-type')||'';
		  const reader=response.body.getReader(),parts=[];let size=0;
		  try{
			while(true){const part=await reader.read();if(stale(epoch)){part.value?.fill?.(0);throw new DOMException('Stale request','AbortError');}if(part.done)break;size+=part.value.byteLength;if(size>4096){part.value.fill(0);for(const chunk of parts)chunk.fill(0);parts.length=0;break;}parts.push(part.value);}
			if(size<=4096&&/^application\/json(?:\s*;|$)/i.test(contentType)){const bytes=new Uint8Array(size);try{let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&typeof payload.detail==='string'&&payload.detail.trim()){const keys=Object.keys(payload).sort().join(',');if(keys==='code,detail'&&response.status===429&&payload.code==='memory_conversation_full')error.code='memory_conversation_full';if(keys==='code,detail'&&/^\/story-workspace\/drafts\//.test(path)&&({draft_busy:429,draft_capacity:429,draft_unavailable:503,draft_timed_out:504,draft_conflict:409,draft_scope_changed:409,draft_cancelled:409})[payload.code]===response.status)error.code=payload.code;if(keys==='detail,error'&&assistantAsrErrorStatuses[payload.error]===response.status)error.code=payload.error;
			  if(keys==='detail,error'&&response.status===429&&method==='POST'&&
				 /^\/assistant\/workspace\/v1\/threads\/[0-9a-f-]{36}\/turns$/.test(path)&&
				 payload.error==='assistant_thread_full'&&payload.detail==='Start a new conversation'){
				error.code='assistant_thread_full';
			  }
			  if(keys==='detail'&&uploadCompletion){
				if(response.status===415&&payload.detail==='Unsupported HEIC photo')error.code='heic_unsupported';
				if(response.status===503&&payload.detail==='HEIC decoder unavailable')error.code='heic_decoder_unavailable';
			  }
			  if(keys==='detail,error'&&unsupportedSearchCapability&&payload.detail==='Search version is not supported on this endpoint'&&['invalid_request','search_version_unsupported'].includes(payload.error))error.code='search_version_unsupported';}}finally{bytes.fill(0);}}
		  }catch(parseError){if(parseError?.name==='AbortError')throw parseError;}
		  finally{for(const part of parts)part.fill(0);try{await reader.cancel();}catch(_){}}
		  if(stale(epoch))throw new DOMException('Stale request','AbortError');
		}
		throw error;
	  }
	  let result;
	  if(responseType==='blob'){
		const reader=response.body.getReader(),parts=[];let size=0;
		try{while(true){const part=await reader.read();if(stale(epoch)){part.value?.fill?.(0);throw new DOMException('Stale request','AbortError');}if(part.done)break;size+=part.value.byteLength;if(size>2*1024*1024){part.value.fill(0);throw new Error('Audio response too large');}parts.push(part.value);}result=new Blob(parts,{type:(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()});}
		finally{try{await reader.cancel();}catch(_){}for(const part of parts)part.fill(0);}
	  }else if(responseType==='private-json'){
		if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw new Error('Invalid response');
		const reader=response.body.getReader(),parts=[];let size=0;
		try{while(true){const part=await reader.read();if(stale(epoch))throw new DOMException('Stale request','AbortError');if(part.done)break;size+=part.value.byteLength;if(size>262144){part.value.fill(0);throw new Error('Response too large');}parts.push(part.value);}const bytes=new Uint8Array(size);try{let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}result=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}finally{bytes.fill(0);}}
		finally{await reader.cancel();for(const part of parts)part.fill(0);}
	  }else result=await response.json();
	  if(stale(epoch)) throw new DOMException('Stale request','AbortError');
	  return result;
	} finally {state.controllers.delete(controller);if(signal)signal.removeEventListener('abort',abort);}
  }
  function resetAssistant({clearText=true}={}) {
	clearPersonalReview();
	privateCreationWait?.abort();
	privateCreationWait=null;
	clearAssistantStorySelection();
	closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	jude.captureAttempt?.controller?.abort();
	jude.captureAttempt=null;
	jude.controller?.abort();jude.transcriptionController?.abort();stopAssistantSpeech();
	if(jude.capture)void jude.capture.stop(false);
	jude.capture=null;jude.captureStarting=false;jude.releaseRequested=false;jude.cancelRequested=false;jude.pressPointerId=null;jude.transcribing=false;
	jude.context=null;jude.binding=null;jude.items=[];jude.turnTrail=[];jude.turnTrailHasNewer=false;jude.voicePendingText=null;jude.voicePendingStatusKey='assistantVoiceWorking';jude.pendingTurn=null;jude.turnAttempt=null;jude.controller=null;jude.busy=false;
	jude.transcriptionAttempt=null;jude.transcriptionController=null;jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;jude.transcriptReviewBinding=null;jude.transcriptReviewPending=false;jude.transcriptLanguage=null;jude.turnRequestId=null;jude.turnReceipt=null;jude.receipt=null;
	if($jude('receipt')){$jude('receipt').hidden=true;$jude('pending-turn').hidden=true;$jude('generic-receipt').hidden=false;$jude('pending-status').textContent='';$jude('pending-question').textContent='';$jude('pending-help').textContent='';$jude('receipt-status').textContent='';$jude('receipt-id').value='';$jude('receipt-check').disabled=false;$jude('pending-check').disabled=false;}
	if($jude('results'))$jude('results').replaceChildren();clearAssistantSearchSummary();
	if($jude('reply'))$jude('reply').textContent='';
	renderAssistantTrail();
	if($jude('status'))$jude('status').textContent='';
	if(clearText&&$jude('text'))$jude('text').value='';
	if($jude('transcript'))$jude('transcript').value='';
	if($jude('transcript-review'))$jude('transcript-review').hidden=true;
	if($jude('voice'))$jude('voice').hidden=!jude.transcribe;
	if($jude('speech'))$jude('speech').hidden=true;
	if($jude('stop'))$jude('stop').hidden=true;
	if($jude('recording-cancel'))$jude('recording-cancel').hidden=true;
	if($jude('mic'))$jude('mic').setAttribute('aria-pressed','false');
	syncJude();
  }
  function assistantRequestId(){
	if(!globalThis.crypto?.randomUUID)throw new Error('Secure request IDs are unavailable');
	return crypto.randomUUID().toLowerCase();
  }
  function validAssistantRecoveryString(value){return typeof value==='string'&&value.length>0&&value.length<=128&&!/[\u0000-\u001f\u007f]/.test(value);}
  function clearAssistantRecoveryPointer(requestId=null){
	try{
	  if(requestId!==null){const current=readAssistantRecoveryPointer();if(current?.request_id!==requestId)return;}
	  sessionStorage.removeItem(assistantRecoveryKey);
	}catch{}
  }
  function readAssistantRecoveryPointer(){
	let raw;
	try{raw=sessionStorage.getItem(assistantRecoveryKey);}catch{return null;}
	if(raw===null)return null;
	if(typeof raw!=='string'||raw.length>assistantRecoveryMaxChars){clearAssistantRecoveryPointer();return null;}
	try{
	  const value=JSON.parse(raw),keys=['account_id','library_id','request_id','version'];
	  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==keys.join(','))throw new Error();
	  if(value.version!==1||typeof value.request_id!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.request_id)
		  ||!validAssistantRecoveryString(value.account_id)||!validAssistantRecoveryString(value.library_id))throw new Error();
	  return value;
	}catch{clearAssistantRecoveryPointer();return null;}
  }
  function writeAssistantRecoveryPointer(requestId,binding){
	if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
		||!validAssistantRecoveryString(binding?.account)||!validAssistantRecoveryString(binding?.library))return false;
	const value={version:1,request_id:requestId,account_id:binding.account,library_id:binding.library};
	try{const raw=JSON.stringify(value);if(raw.length>assistantRecoveryMaxChars)return false;sessionStorage.setItem(assistantRecoveryKey,raw);return true;}catch{return false;}
  }
  function writeAssistantStoryResume(value){
	try{
	  const raw=value===null?null:JSON.stringify(value);
	  if(raw!==null&&raw.length<=assistantStoryResumeMaxChars)sessionStorage.setItem(assistantStoryResumeKey,raw);
	  else sessionStorage.removeItem(assistantStoryResumeKey);
	}catch{try{sessionStorage.removeItem(assistantStoryResumeKey);}catch{}}
  }
  function readAssistantStoryResume(){
	try{
	  const raw=sessionStorage.getItem(assistantStoryResumeKey);
	  if(raw===null)return null;
	  if(raw.length<=assistantStoryResumeMaxChars){
		const value=JSON.parse(raw);
		if(value?.format===1&&validAssistantRecoveryString(value.account)&&validAssistantRecoveryString(value.library))return value;
	  }
	}catch{}
	writeAssistantStoryResume(null);
	return null;
  }
  function recoveryStatusKey(status){return ({received:'assistantRecoveryReceived',succeeded:'assistantRecoverySucceeded',failed:'assistantRecoveryFailed',interrupted:'assistantRecoveryInterrupted'})[status]||'assistantRecoveryUnknown';}
  function presentAssistantRecovery(epoch,available,saved,restoreFocusRevision,restoreScrollY){
	if(stale(epoch)||state.locked||!state.profile||!state.library||jude.busy||jude.pendingTurn)return;
	if(!saved)return;
	const current=readAssistantRecoveryPointer();if(!current||current.request_id!==saved.request_id||current.account_id!==saved.account_id||current.library_id!==saved.library_id)return;
	if(saved.account_id!==state.profile.account_id||!available.some(item=>item.library_id===saved.library_id)||saved.library_id!==state.library){clearAssistantRecoveryPointer();return;}
	const binding={library:saved.library_id,account:saved.account_id,generation:epoch};
	const reveal=assistantFocusRevision===restoreFocusRevision&&window.scrollY===restoreScrollY;
	const receipt={id:saved.request_id,operation:'turn',tracking:'unknown',status:null,binding,recovered:true,recoveryCleared:false};
	jude.context=null;jude.items=[];jude.turnTrail=[];jude.turnTrailHasNewer=false;jude.turnRequestId=null;jude.transcriptRequestId=null;
	jude.binding=binding;jude.receipt=receipt;jude.turnReceipt=null;
	$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();renderAssistantTrail();
	showAssistantReceipt(receipt,'assistantRecoveryOffer');
	$jude('panel').open=true;if(reveal)$jude('panel').scrollIntoView({block:'start'});
	if(reveal)$jude('receipt-check').focus({preventScroll:true});syncJude();
  }
  function assistantReceiptLabel(status){return ({received:'assistantReceiptReceived',succeeded:'assistantReceiptSucceeded',failed:'assistantReceiptFailed',interrupted:'assistantReceiptInterrupted'})[status]||'assistantReceiptUnknown';}
  function showAssistantReceipt(receipt,status){
	jude.receipt=receipt;
	const panel=$jude('receipt');if(!panel)return;
	const pending=jude.pendingTurn?.receipt===receipt?jude.pendingTurn:null;
	panel.hidden=false;$jude('pending-turn').hidden=!pending;$jude('generic-receipt').hidden=!!pending;
	$jude('receipt-id').value=receipt?.id||'';$jude('receipt-status').textContent=t(status);
	$jude('receipt-check').disabled=!receipt?.id||receipt.tracking==='disabled'||(receipt.recovered&&receipt.recoveryCleared);
	if(pending)renderAssistantPending(pending);
  }
  function assistantBindingCurrent(binding){return !!binding&&!state.locked&&!stale(binding.generation)&&state.library===binding.library&&state.profile?.account_id===binding.account;}
  function assistantTranscriptBindingCurrent(binding){return !!binding&&!state.locked&&state.library===binding.library&&state.profile?.account_id===binding.account;}
  function assistantRecoveryPending(){return jude.receipt?.recovered===true&&!jude.receipt.recoveryCleared;}
  function currentAssistantPending(pending=jude.pendingTurn){return !!pending&&jude.pendingTurn===pending&&assistantBindingCurrent(pending.binding);}
  function renderAssistantPending(pending=jude.pendingTurn){
	if(!pending||jude.pendingTurn!==pending)return;
	const receipt=pending.receipt,status=receipt.status;
	let key=jude.busy&&!receipt.cancelled?'assistantPendingSending':status==='received'?'assistantPendingReceived':status==='succeeded'?'assistantPendingSucceeded':status==='failed'?'assistantPendingFailed':status==='interrupted'?'assistantPendingInterrupted':receipt.cancelled?'assistantPendingCancelled':receipt.tracking==='disabled'?'assistantPendingDisabled':'assistantPendingUnknown';
	$jude('receipt').hidden=false;$jude('pending-turn').hidden=false;$jude('generic-receipt').hidden=true;
	$jude('pending-status').textContent=t(key);$jude('pending-question').textContent=pending.text;
	$jude('pending-help').textContent=receipt.checkFailed?t('assistantPendingCheckUnavailable'):
	  (status==='failed'||status==='interrupted'?t('assistantPendingRestoreHelp'):t('assistantPendingHelp'));
	$jude('pending-check').disabled=jude.busy||receipt.checking===true||receipt.tracking==='disabled';
	$jude('pending-restore').hidden=jude.busy||!['failed','interrupted'].includes(status);
	$jude('pending-restore').disabled=!!$jude('text').value.trim();
	$jude('pending-ack').disabled=false;
  }
  function syncAssistantVoiceTiming(session,microphoneReady,playbackReady){
	const host=$jude('voice-timing');if(!host)return;
	if(!assistantVoiceTiming||session.phase==='idle'||!session.binding||!assistantVoiceBindingCurrent()){
	  assistantVoiceTiming?.reset();assistantVoiceTimingPhase=null;assistantVoiceTimingOperation=0;
	  assistantVoiceTimingGeneration=-1;assistantVoiceTimingRendered=null;host.hidden=true;host.open=false;$jude('voice-timing-values').replaceChildren();return;
	}
	if(session.generation!==assistantVoiceTimingGeneration){assistantVoiceTimingGeneration=session.generation;assistantVoiceTimingOperation=0;assistantVoiceTimingPhase=null;}
	if(session.phase!==assistantVoiceTimingPhase){assistantVoiceTimingPhase=session.phase;assistantVoiceTimingOperation++;}
	const values=assistantVoiceTiming.observe({scopeKey:JSON.stringify([session.binding.account,session.binding.library,session.binding.generation]),
	  appGeneration:session.binding.generation,sessionGeneration:session.generation,operationGeneration:assistantVoiceTimingOperation,phase:session.phase,
	  captureStarted:session.phase==='listening'&&microphoneReady,playbackStarted:session.phase==='speaking'&&playbackReady});
	host.hidden=!values;if(!values){host.open=false;assistantVoiceTimingRendered=null;$jude('voice-timing-values').replaceChildren();return;}
	const fingerprint=JSON.stringify([state.language,values]);if(fingerprint===assistantVoiceTimingRendered)return;
	assistantVoiceTimingRendered=fingerprint;host.open=false;const list=$jude('voice-timing-values');list.replaceChildren();
	for(const [key,label] of [['transcriptionMillis','assistantVoiceTimingRecognition'],['requestMillis','assistantVoiceTimingRequest'],
	  ['speechPreparationMillis','assistantVoiceTimingPrepare'],['playbackMillis','assistantVoiceTimingPlayback']]){
	  const term=el('dt'),value=el('dd');term.textContent=t(label);
	  value.textContent=`${Math.floor(values[key]/1000)}.${Math.floor(values[key]%1000/100)}${state.language==='zh'?' 秒':'s'}`;list.append(term,value);
	}
  }
  // Only continuous voice owns the dock. Dictation and ordinary text turns use
  // the same presence indicator but keep the composer and its existing controls.
  function syncAssistantVoiceDock(ownsVoice){
	const form=$jude('form'),session=$jude('voice-session'),stop=$jude('stop');
	const inline=ownsVoice&&!$jude('workspace-dialog').open;
	$jude('voice-draft').hidden=!ownsVoice||!$jude('text').value.trim();
	if(inline===form.hasAttribute('data-voice-dock'))return;
	form.toggleAttribute('data-voice-dock',inline);
	if(inline){
	  session.querySelector('.assistant-voice-presence').append($jude('show-thumbnails'));
	  $jude('voice-timing').before(stop);
	}else{
	  $jude('turn-trail-title').after($jude('show-thumbnails'));
	  $jude('mic').after(stop);
	}
	stop.textContent=t(inline?'assistantVoiceFinishTurn':'assistantStop');
	if(inline)voiceDockSize.observe(session);
	else{
	  voiceDockSize.disconnect();
	  document.documentElement.style.removeProperty('--jude-dock-space');
	}
  }
  const voiceDockSize=new ResizeObserver(()=>{
	if(!$jude('form').hasAttribute('data-voice-dock'))return;
	const height=Math.ceil($jude('voice-session').getBoundingClientRect().height);
	document.documentElement.style.setProperty('--jude-dock-space',height+'px');
  });
  function changedAssistantResult(snapshot){
	if(snapshot?.resultReturnFailed)return true;
	const history=snapshot?.historyDetail;
	return history?.result_changed===true&&history.thread.thread_id===snapshot.activeThread?.thread_id&&
	  history.thread.revision===snapshot.revision&&!snapshot.currentResult&&!snapshot.pendingTurn&&!snapshot.pendingCreation;
  }
  function savedAssistantQuestion(snapshot){
	if(!changedAssistantResult(snapshot)||snapshot.locked||snapshot.historyLoading||
	   snapshot.draft||$jude('text').value)return null;
	const history=snapshot.historyDetail,last=history?.exchanges.at(-1);
	if(!last?.request_id||last.request_id!==history.latest_request_id||last.revision!==snapshot.revision)return null;
	return last.input_text.trim()||null;
  }
  function syncJude({typing=false}={}){
	if(!$jude('send'))return;
	const recoveryPending=assistantRecoveryPending();
	const session=jude.voiceSession,active=session.phase==='listening'||session.phase==='transcribing'||session.phase==='requesting'||session.phase==='speaking',paused=session.phase==='paused';
	const sessionOwnsVoice=active||paused;
	const privateSnapshot=chat?.state();
	// Typing changes the proposed command, never the current cards or picks.
	if(!typing){
	  renderAssistantStoryControls(privateSnapshot);
	  renderAssistantResultPages(privateSnapshot);
	}
	const privatePending=privateSnapshot?.pendingTurn||privateSnapshot?.pendingCreation;
	const privateUnavailable=!!privateSnapshot?.activeThread&&privateSnapshot?.capabilities?.server_owned_turns!==true;
	const restorePending=assistantRestoreGate!==null||assistantNeedsRestore;
	const blocked=restorePending||!!assistantStoryHandoff||privateSnapshot?.storySelectionBusy===true||privateUnavailable||privateSnapshot?.scenePageActive===true||privateSnapshot?.scenePageLoading===true||privateSnapshot?.resultPageLoading===true||chatBusy||!!privatePending||jude.busy||!!jude.pendingTurn||!!recoveryPending||state.locked||jude.captureStarting||!!jude.capture||jude.transcribing||jude.transcriptReviewPending;
	const paged=privateSnapshot?.resultPageActive===true;
	const voicePage=paged?boundAssistantResultPage(privateSnapshot):null;
	const pageFollowup=voicePage&&typedPageFollowup(privateSnapshot);
	const paging=typedAssistantPageAction(privateSnapshot);
	const resumeOnly=paged&&!pageFollowup&&!paging;
	const threadFull=privateSnapshot?.threadFull===true;
	const changed=changedAssistantResult(privateSnapshot),restart=threadFull||changed;
	const blockedForVoice=!window.PhotoHouseVoiceSessionControl||restart||blocked||(paged&&!voicePage)||(sessionOwnsVoice&&session.resultPage!==voicePage);
	if(!typing){
	  syncAssistantVoiceDock(sessionOwnsVoice);
	  syncAssistantStripJump(privateSnapshot);
	}
	syncAssistantPrompts(privateSnapshot,blocked||paged||sessionOwnsVoice||restart);
	$jude('text').toggleAttribute('disabled',!!sessionOwnsVoice);
	$jude('form').toggleAttribute('data-thread-full',threadFull);
	$jude('form').toggleAttribute('data-result-changed',changed);
	$jude('edit-saved').toggleAttribute('hidden',!savedAssistantQuestion(privateSnapshot));
	$jude('edit-saved').toggleAttribute('disabled',!!(blocked||sessionOwnsVoice||!changed));
	const send=$jude('send'),label=paging?.label||'assistantSend';
	if(send.dataset.i18n!==label){send.dataset.i18n=label;send.textContent=t(label);}
	send.toggleAttribute('hidden',!!(resumeOnly||restart));
	send.toggleAttribute('disabled',!!(restart||blocked||resumeOnly||sessionOwnsVoice||paging?.disabled||!$jude('text').value.trim()));
	$jude('resume-question').toggleAttribute('hidden',!resumeOnly);
	$jude('resume-question').toggleAttribute('disabled',!!(blocked||sessionOwnsVoice||!resultPageActionAllowed(privateSnapshot)));
	const pageExample=voicePage&&!$jude('text').value.trim();
	const hint=$jude('send-shortcut'),hintKey=threadFull?'assistantThreadFull':changed?'assistantSearchAgain':
	  paging?paging.hint:pageExample?'assistantPageNumber':resumeOnly?'assistantResumeHint':
	  pageFollowup==='count'?'assistantPageCountHint':pageFollowup==='overview'?'assistantPageOverviewHint':
	  pageFollowup==='history'?'assistantPageHistoryHint':
	  pageFollowup==='day'?'assistantPageDayHint':
	  pageFollowup?'assistantPageSendHint':'assistantSendShortcut';
	const hintText=t(hintKey).replace('{number}',voicePage?String((voicePage.page-1)*voicePage.page_size+1):'1')
	  .replace('{page}',String(paging?.target??''));
	if(hint.dataset.i18n!==hintKey||hint.textContent!==hintText){
	  hint.dataset.i18n=hintKey;hint.textContent=hintText;
	  if(resumeOnly||restart||paging?.disabled)$jude('text').removeAttribute('aria-keyshortcuts');
	  else $jude('text').setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
	}
	const agentSend=$jude('agent-send');
	if(agentSend){
	  agentSend.toggleAttribute('hidden',!!(restart||paging||paged||privateSnapshot?.agentAvailable!==true));
	  agentSend.toggleAttribute('disabled',!!(agentSend.hidden||blocked||sessionOwnsVoice||!$jude('text').value.trim()));
	}
	if(typing)return;
	$jude('mic').disabled=restart||blocked||paged||sessionOwnsVoice;
	$jude('voice-session').hidden=!jude.transcribe;
	$jude('workspace-footer').hidden=$jude('workspace-dialog').open&&(sessionOwnsVoice||$jude('form').hidden||$jude('scene').open&&!$jude('scene').hidden);
	$jude('voice-start').hidden=session.phase!=='idle'||!!recallWait;
	$jude('voice-pause').hidden=!active;$jude('voice-resume').hidden=!paused;$jude('voice-end').hidden=!(active||paused);
	$jude('voice-skip').hidden=!skippableAssistantReply();
	$jude('voice-start').disabled=blockedForVoice||!jude.transcribe||!jude.speech||document.hidden||sessionCaptureBusy()||state.locked;$jude('voice-pause').disabled=state.locked;$jude('voice-resume').disabled=blockedForVoice||!jude.transcribe||!jude.speech||document.hidden||!assistantVoiceBindingCurrent()||sessionCaptureBusy()||!!jude.pendingTurn||assistantRecoveryPending();$jude('voice-end').disabled=false;
	if(voicePage)$jude('voice-start').setAttribute('aria-description',t('assistantVoicePageHelp'));
	else $jude('voice-start').removeAttribute('aria-description');
	$jude('mic').hidden=active||paused;
	$jude('play').disabled=sessionOwnsVoice;
	const managementBlocked=!!assistantStoryHandoff||privateSnapshot?.storySelectionBusy===true||chatBusy||!!privatePending||sessionOwnsVoice||state.locked||privateSnapshot?.locked===true;
	syncPrivateThreadControls(privateSnapshot,managementBlocked);
	const presentationPhase=session.phase!=='idle'?session.phase:jude.capture||jude.captureStarting?'listening':jude.transcribing?'transcribing':jude.busy||chatBusy?'requesting':jude.activePlayback||jude.speechController?'speaking':'idle';
	const microphoneReady=presentationPhase==='listening'&&!!jude.capture&&!jude.captureStarting;
	const playbackReady=presentationPhase==='speaking'&&jude.activePlayback?.playConfirmed===true;
	syncAssistantVoiceTiming(session,microphoneReady,playbackReady);
	const presence=presentationPhase==='listening'?(microphoneReady?'listening':'opening'):presentationPhase==='speaking'?(playbackReady?'speaking':'preparing'):presentationPhase==='idle'&&!jude.speech?'unavailable':presentationPhase;
	const voiceStatus={idle:'assistantVoiceReady',opening:'assistantVoiceOpening',listening:'assistantVoiceListening',transcribing:'assistantVoiceTranscribing',requesting:'assistantVoiceWorking',preparing:'assistantVoicePreparing',speaking:privateSnapshot?.speechReady&&privateSnapshot?.capabilities?.reply_speech?'assistantVoiceReply':'assistantVoiceSpeaking',paused:session.reason||'assistantVoiceReview',unavailable:'assistantVoiceUnavailable'};
	const presenceTitle={idle:'assistantPresenceIdle',opening:'assistantPresenceOpening',listening:'assistantPresenceListening',transcribing:'assistantPresenceRecognizing',requesting:'assistantPresenceFinding',preparing:'assistantPresencePreparing',speaking:'assistantPresenceSpeaking',paused:'assistantPresencePaused',unavailable:'assistantPresenceUnavailable'};
	$jude('voice-session').dataset.phase=presence;
	const findingChat=presence==='requesting'&&recallWait&&!restorePending;
	$jude('voice-title').textContent=t(findingChat?'recallHeading':restorePending?'assistantPresenceChecking':presenceTitle[presence]||'assistantPresenceIdle');
	$jude('voice-mic-state').textContent=t(microphoneReady?'assistantMicOn':'assistantMicOff');
	let message=t(restorePending?'assistantVoiceChecking':session.phase==='idle'&&presence==='listening'?'assistantRecording':voiceStatus[presence]||'assistantVoiceReady');
	if(findingChat)message=t('recallScope');
	if(voicePage&&(presence==='listening'||presence==='idle')){
	  const number=(voicePage.page-1)*voicePage.page_size+1;
	  const refine=canRefineResultPage(privateSnapshot)&&(!privateSnapshot.storySelection.length||privateSnapshot.keepPicks);
	  const prompt=refine?(voicePage.has_more?'assistantVoiceFilterPage':'assistantVoiceFilterLast'):
		(voicePage.has_more?'assistantVoicePagePrompt':'assistantVoiceLastPrompt');
	  message=t(prompt).replace('{number}',String(number));
	}else if(presence==='listening'&&active&&boundAssistantFirstPage(privateSnapshot)&&privateSnapshot.currentResult.has_more){
	  message=t('assistantVoiceFirstPrompt');
	}
	if(paused&&session.resultPage!==voicePage)message=t('assistantVoicePageChanged');
	const reading=jude.voiceReading;
	if(reading&&presence==='listening')message=t('assistantVoiceReadingListening');
	if(reading&&['preparing','speaking'].includes(presence))message=t(presence==='speaking'?'assistantPlayingMemorySegment':'assistantPreparingVoiceMemorySegment').replace('{segment}',String(reading.operation.segment+1)).replace('{count}',String(reading.operation.segmentCount));
	const notice=$jude('voice-session-status');
	if(notice.dataset.checking!==t('assistantVoiceChecking'))notice.dataset.checking=t('assistantVoiceChecking');
	if(notice.firstElementChild.textContent!==message)notice.firstElementChild.textContent=message;
	syncMemorySegmentControls();
	const privateMode=privateSnapshot?.capabilities?.available===true&&privateSnapshot?.capabilities?.threads===true;
	$jude('clear').disabled=state.locked||(privateMode&&(chatBusy||!!privatePending||sessionOwnsVoice));
	$jude('clear').textContent=privateMode?t('assistantPrivateNewChat'):recoveryPending?t('assistantRecoveryAcknowledge'):jude.pendingTurn?(state.language==='en'?'Clear draft':'清空输入'):t('assistantClear');
	const cancel=$jude('cancel');
	if(!jude.busy&&!recallWait&&document.activeElement===cancel&&!state.locked&&!sessionOwnsVoice){
	  const check=$jude('private-reconcile');
	  if(privateSnapshot?.pendingCreation&&!check.hidden&&!check.disabled){
		check.focus({preventScroll:true});
		check.scrollIntoView({block:'center',behavior:'instant'});
	  }else $jude('text').focus({preventScroll:true});
	}
	cancel.hidden=!jude.busy&&!recallWait;
	renderAssistantSceneControls(chat?.state());
	if(jude.pendingTurn)renderAssistantPending();
	// A thread can finish loading while the voice prompt still says "checking".
	// The ready prompt can wrap and move the first thumbnail under the composer.
	const results=$jude('results');
	if(!chatBusy&&!assistantRestoreGate&&results?.__assistantRevealPending){
	  results.__assistantRevealPending=false;
	  const first=results.querySelector('.assistant-thumbnail-open');
	  if(first&&$jude('workspace-dialog').open&&!jude.turnTrailHasNewer&&
		  $jude('turn-trail-list').contains(first)&&assistantStripExchange(privateSnapshot)){
		revealAssistantPreview($jude('workspace-content'),first);
	  }
	}
  }
  function assistantVoiceBinding(){if(!state.profile||!state.library)return null;return Object.freeze({account:String(state.profile.account_id),library:String(state.library),generation:state.generation});}
  function sameAssistantVoiceBinding(left,right){return !!left&&!!right&&left.account===right.account&&left.library===right.library&&left.generation===right.generation;}
  function assistantVoiceBindingCurrent(){const session=jude.voiceSession;return !!session.binding&&assistantBindingCurrent(session.binding)&&sameAssistantVoiceBinding(session.binding,assistantVoiceBinding());}
  function voiceCurrent(token,binding=jude.voiceSession.binding){const session=jude.voiceSession;return session.generation===token&&session.phase!=='idle'&&assistantBindingCurrent(binding)&&sameAssistantVoiceBinding(binding,session.binding);}
  function skippableAssistantReply(){
	const voice=jude.voicePlayback,playback=jude.activePlayback;
	const preparing=!!voice?.controller&&voice.controller===jude.speechController;
	const speaking=playback?.owner===voice&&playback?.playConfirmed===true;
	return voice&&(preparing||speaking)&&
	  jude.voiceSession.phase==='speaking'&&!document.hidden&&
	  voiceCurrent(voice.token,voice.binding)&&
	  (!voice.privateReply||['results','clarification'].includes(voice.privateKind))?voice:null;
  }
  function skipAssistantReply(){
	const voice=skippableAssistantReply();
	if(!voice)return;
	const restoreFocus=document.activeElement===$jude('voice-skip');
	const session=jude.voiceSession,token=++session.generation;
	stopAssistantSpeech();
	if(!voiceCurrent(token,voice.binding))return;
	session.phase='listening';syncJude();
	if(restoreFocus)$jude('voice-pause').focus({preventScroll:true});
	void captureAssistantVoice(token,voice.binding);
  }
  function pauseAssistantVoice(reason='assistantVoiceReview'){
	const session=jude.voiceSession;if(session.phase==='idle'||session.phase==='paused')return;
	if(jude.voicePendingText!==null&&assistantBindingCurrent(session.binding)&&sameAssistantVoiceBinding(session.binding,assistantVoiceBinding())&&jude.voicePendingStatusKey==='assistantVoiceWorking'){
	  const uncertain=!privateCreationWait&&(jude.pendingTurn||chat?.state().pendingTurn||jude.busy||chatBusy);
	  jude.voicePendingStatusKey=uncertain?(chat?.state().pendingTurn?'assistantPrivateUnknown':'assistantPendingUnknown'):'assistantVoiceNeedsReview';
	  if(!$jude('text').value.trim()||$jude('text').value===jude.voicePendingText)$jude('text').value=jude.voicePendingText;
	  renderAssistantTrail({followLatest:true});
	}
	session.generation++;session.phase='paused';session.reason=reason;
	const attempt=jude.captureAttempt;jude.captureAttempt=null;attempt?.controller?.abort();
	if(jude.capture){const capture=jude.capture;jude.capture=null;if(annotationState.capture===capture)annotationState.capture=null;void capture.stop(false);}
	jude.captureStarting=false;jude.transcriptionController?.abort();jude.controller?.abort();stopAssistantSpeech();
	chat?.discardSpeechSource?.();
	$jude('mic').setAttribute('aria-pressed','false');$jude('stop').hidden=true;$jude('recording-cancel').hidden=true;syncJude();
  }
  function endAssistantVoice(){
	const session=jude.voiceSession;
	if(session.phase==='idle')return;
	pauseAssistantVoice('assistantVoiceScope');
	privateCreationWait?.abort();
	session.generation++;session.phase='idle';session.binding=null;session.reason=null;session.resultPage=null;
	syncJude();
  }
  function stopMemoryOpeningBeforeCapture(){if(jude.memoryOpeningPlayback||jude.memorySegmentPlayback)stopAssistantSpeech();}
  function assistantVoiceStartBinding(){
	if(!window.PhotoHouseVoiceSessionControl||assistantRestoreGate||jude.voiceSession.phase!=='idle'||!jude.transcribe||!jude.speech||document.hidden||sessionCaptureBusy()||jude.pendingTurn||chatBusy||chat?.state().scenePageActive||chat?.state().scenePageLoading||chat?.state().pendingTurn||chat?.state().pendingCreation||assistantRecoveryPending()||jude.transcriptReviewPending||state.locked)return null;
	return assistantVoiceBinding();
  }
  function boundAssistantResultPage(snapshot=chat?.state(),{inPicker=false}={}){
	const page=snapshot?.resultPageResult,root=$jude('results'),rendered=root.__assistantRenderedTurn;
	if(!snapshot?.resultPageActive||!snapshot.resultPageAvailable||snapshot.resultPageLoading||
	   snapshot.scenePageActive||snapshot.scenePageLoading||snapshot.pendingTurn||snapshot.pendingCreation||
	   snapshot.locked||!snapshot.activeThread||snapshot.activeThread.revision!==snapshot.revision||
	   !page?.items.length||(assistantStoryTarget&&!inPicker)||!assistantBindingCurrent(jude.binding)||
	   root.__assistantRenderedOwner!=='private'||root.__assistantRenderedEpoch!==state.generation||
	   !rendered?.result_page||rendered.items!==page.items)return null;
	return page;
  }
  function boundAssistantFirstPage(snapshot,{inPicker=false,forPicks=false}={}){
	return snapshot?.resultPageAvailable===true&&!snapshot.resultPageActive&&!snapshot.resultPageLoading&&
	  !snapshot.scenePageActive&&!snapshot.scenePageLoading&&(!assistantStoryTarget||inPicker)&&
	  snapshot.currentResult?.kind==='results'&&[1,2,3].includes(snapshot.currentResult.version)&&
	  $jude('results').__assistantRenderedOwner==='private'&&
	  $jude('results').__assistantRenderedTurn===snapshot.currentResult&&!!assistantStripExchange(snapshot,forPicks);
  }
  function canRefineResultPage(snapshot){
	return [2,3].includes(snapshot?.currentResult?.version)&&snapshot.capabilities?.server_owned_turns===true&&
	  [2,3].includes(snapshot.capabilities.search?.version);
  }
  function assistantPreviewTarget(snapshot,text){
	const browsing=!!(snapshot?.resultPageActive||snapshot?.storySelection.length);
	const page=snapshot?.resultPageActive?snapshot.resultPageResult:snapshot?.currentResult;
	return window.PhotoHouseVoiceResultTarget?.(text,browsing,page);
  }
  function assistantPageTypeHint(page,target){
	// The number is the label on the card, even in mixed photo/video results.
	if(!target?.kind)return null;
	const index=target.number-1-(page.page?(page.page-1)*page.page_size:0);
	const kind=page.items[index]?.kind;
	if(!kind||kind===target.kind)return null;
	return kind==='video'?'assistantWrongMedia':'assistantExpectedVideo';
  }
  function assistantPageThumbnail(page,number){
	if(!Number.isSafeInteger(number))return null;
	const index=number-1-(page.page?(page.page-1)*page.page_size:0);
	const item=page.items[index],card=$jude('results').children[index];
	const button=card?.querySelector('.assistant-thumbnail-open');
	return item&&card?.dataset.assetId===item.id&&!card.hidden&&button?.isConnected&&
	  !button.hidden&&!button.disabled?button:null;
  }
  async function previewAssistantFirstItem(result,number,voiceToken=null){
	const workspace=chat,binding=jude.binding,session=jude.voiceSession;
	const voice=voiceToken!==null,visit=assistantWorkspaceVisit;
	const edit=assistantTextEditRevision,viewer=state.viewerGeneration;
	const button=assistantPageThumbnail(result,number);
	function current(){
	  if(!workspace||workspace!==chat||!assistantBindingCurrent(binding)||document.hidden||
		 visit!==assistantWorkspaceVisit||state.viewerGeneration!==viewer||edit!==assistantTextEditRevision)return false;
	  const snapshot=workspace.state();
	  return (voice?voiceCurrent(voiceToken,binding):session.phase==='idle')&&
		snapshot.currentResult===result&&boundAssistantFirstPage(snapshot)&&
		button&&button===assistantPageThumbnail(result,number);
	}
	if(!current()||chatBusy){
	  if(voice&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoicePageChanged');
	  return;
	}
	if(voice)session.phase='requesting';
	const operation=++privateAssistantOperation;
	chatBusy=true;syncJude();
	let checked=false;
	try{
	  const read=await workspace.returnResults({preview:result});
	  checked=read.current_result===result;
	}catch{
	  if(!voice&&assistantBindingCurrent(binding))$jude('private-status').textContent=t('assistantPrivateFailed');
	}finally{
	  if(operation===privateAssistantOperation){
		chatBusy=false;
		renderPrivateAssistant(workspace.state());syncJude();
	  }
	}
	if(!checked||operation!==privateAssistantOperation||!current()){
	  if(voice&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoicePageChanged');
	  return;
	}
	if(voice)endAssistantVoice();
	else{workspace.setDraft('');$jude('text').value='';syncJude();}
	button.click();
  }
  function assistantPickPreview(snapshot,target){
	if(!target||!canReviewAssistantPicks(snapshot))return {error:'assistantPicksNeedResults'};
	const number=target.number==='last'?snapshot.storySelection.length:target.number;
	const item=snapshot.storySelection[number-1];
	if(!item)return {error:'assistantPickMissing'};
	if(target.kind&&target.kind!==item.kind)
	  return {error:item.kind==='video'?'assistantPickIsVideo':'assistantPickIsPhoto'};
	const button=$jude('story-selected-list').children[number-1]?.querySelector('[data-selection-action="preview"]');
	if(!button||button.dataset.selectionId!==item.id)return {error:'assistantPicksNeedResults'};
	return {item,number,button};
  }
  async function previewAssistantPick(pick,{typed=false,voiceToken=null}={}){
	const workspace=chat,binding=jude.binding,session=jude.voiceSession;
	const voice=voiceToken!==null,visit=assistantWorkspaceVisit,edit=assistantTextEditRevision,viewer=state.viewerGeneration;
	const turn=$jude('results').__assistantRenderedTurn;
	const current=()=>{
	  if(!workspace||workspace!==chat||!assistantBindingCurrent(binding)||document.hidden||
		 visit!==assistantWorkspaceVisit||viewer!==state.viewerGeneration||edit!==assistantTextEditRevision||
		 $jude('results').__assistantRenderedTurn!==turn||
		 !(voice?voiceCurrent(voiceToken,binding):session.phase==='idle'))return false;
	  const snapshot=workspace.state(),expected=assistantPickPreview(snapshot,pick);
	  return !pageInteractionBusy(snapshot)&&expected.item===pick.item&&expected.button===pick.button;
	};
	const pause=reason=>{if(voice&&voiceCurrent(voiceToken,binding))pauseAssistantVoice(reason);};
	if(pick.error||!current()){pause(pick.error||'assistantVoicePageChanged');return;}
	if(voice)session.phase='requesting';
	const operation=++privateAssistantOperation;
	assistantStoryNotice='';
	chatBusy=true;syncJude();
	let item,failure;
	try{
	  item=await workspace.previewStoryPick(pick.number,pick.item);
	}catch(error){failure=error;}
	finally{
	  if(operation===privateAssistantOperation){
		chatBusy=false;
		renderPrivateAssistant(workspace.state());syncJude();
	  }
	}
	if(failure&&operation===privateAssistantOperation&&assistantBindingCurrent(binding)){
	  if(failure.code==='request_failed'&&current()){
		assistantStoryNotice='assistantPickRetry';renderAssistantStoryControls();
		pause('assistantPickRetry');return;
	  }
	  if(!voice&&visit===assistantWorkspaceVisit&&edit===assistantTextEditRevision)
		$jude('private-status').textContent=t('assistantPrivateFailed');
	}
	if(!item||operation!==privateAssistantOperation||!current()){pause('assistantVoicePageChanged');return;}
	if(voice)endAssistantVoice();
	const back=assistantThumbnailReturn(turn,pick.button,pick);
	if(!back)return;
	if(typed){workspace.setDraft('');$jude('text').value='';syncJude();}
	// A different page can be visible. Only this item was rechecked.
	void openAsset(item,{origin:'assistant',assistantReturn:back});
  }
  function assistantPageJump(snapshot,dest){
	const current=snapshot.resultPageResult?.page||1,last=Math.ceil(snapshot.currentResult.total/20);
	const target=dest==='last'?last:dest;
	if(!Number.isSafeInteger(target)||target<1||target>last||target>5000)return {error:'assistantPagingMissing'};
	if(current===target)return {error:'assistantPagingHere'};
	return {target,step:target-current};
  }
  function typedAssistantPageAction(snapshot){
	// Only a complete typed command can reuse the visible page buttons.
	// Keep recorded submissions bound to their transcript receipts.
	const text=$jude('text').value;
	if(!text||text!==snapshot?.draft||jude.transcriptRequestId)return null;
	const action=window.PhotoHouseVoiceSessionControl?.(text);
	if(action==='order_picks'){
	  const ready=canReviewAssistantPicks(snapshot)&&snapshot.storySelection.length>=2;
	  return {order:window.PhotoHouseVoicePickOrder(text),disabled:!ready,label:'orderPreview',hint:ready?'orderRule':'orderNeed'};
	}
	if(action==='review_story'){
	  const ready=canReviewAssistantPicks(snapshot)&&snapshot.storySelection.length;
	  return {story:true,disabled:!ready,label:'assistantStoryReview',hint:ready?'assistantStoryReviewHint':'assistantPickFirst'};
	}
	if(action==='open_pick'){
	  const pick=assistantPickPreview(snapshot,window.PhotoHouseVoicePickOpen(text));
	  return {pick,disabled:!!pick.error,label:'assistantPickPreview',hint:pick.error||'assistantPickPreviewHint'};
	}
	if(action==='show_picks'){
	  const ready=canReviewAssistantPicks(snapshot);
	  return {picks:true,pickDetail:window.PhotoHouseVoicePickDetail?.(text),disabled:!ready,label:'assistantReviewPicks',
		hint:ready?'assistantLocalPicks':'assistantPicksNeedResults'};
	}
	if(action==='jump_page'){
	  if(!boundAssistantResultPage(snapshot,{inPicker:true})&&!boundAssistantFirstPage(snapshot,{inPicker:true}))
		return {disabled:true,label:'assistantPagingGo',hint:'assistantPicksNeedResults'};
	  const jump=assistantPageJump(snapshot,window.PhotoHouseVoicePageDestination(text));
	  return {...jump,disabled:!!jump.error,label:'assistantPagingGo',hint:jump.error||'assistantPagingTo'};
	}
	if(action!=='next_page'&&action!=='previous_page'){
	  const target=assistantPreviewTarget(snapshot,text),number=target?.number;
	  if(number==null)return null;
	  const page=boundAssistantResultPage(snapshot)||(boundAssistantFirstPage(snapshot)&&snapshot.currentResult);
	  if(!page)return null;
	  const mismatch=assistantPageTypeHint(page,target);
	  if(mismatch)return {number,disabled:true,label:'assistantOpenNumber',hint:mismatch};
	  const thumbnail=assistantPageThumbnail(page,number);
	  return {thumbnail,number,disabled:!thumbnail,label:'assistantOpenNumber',
		hint:thumbnail?'assistantOpenInPlace':'assistantPageNumber'};
	}
	const page=boundAssistantResultPage(snapshot,{inPicker:true});
	if(!page&&!boundAssistantFirstPage(snapshot,{inPicker:true}))return null;
	const forward=action==='next_page',disabled=forward?!(page||snapshot.currentResult).has_more:!page;
	return {step:forward?1:-1,disabled,label:forward?'assistantResultNext':'assistantResultPrevious',
	  hint:!disabled?'assistantPagingHint':forward?'assistantPagingLast':'assistantPagingFirst'};
  }
  function searchChangeKind(text){
	if(window.PhotoHouseVoiceSearchHistory?.(text))return 'history';
	if(window.PhotoHouseVoiceDayFilter?.(text))return 'day';
	return window.PhotoHouseVoiceMediaFilter?.(text)===true?'filter':null;
  }
  function pageFollowupKind(snapshot,text){
	if(!canRefineResultPage(snapshot))return null;
	const currentVersion=snapshot.currentResult.version===snapshot.capabilities.search.version;
	const question=window.PhotoHousePrivateAssistant?.resultSetQuestion?.(text);
	if(question&&currentVersion)return question;
	if(snapshot.storySelection.length&&!snapshot.keepPicks)return null;
	const change=searchChangeKind(text);
	return currentVersion||change==='filter'?change:null;
  }
  function typedPageFollowup(snapshot){
	const text=$jude('text').value;
	return !jude.transcriptRequestId&&text===snapshot.draft?pageFollowupKind(snapshot,text):null;
  }
  async function navigateAssistantVoicePage(voiceToken,binding,action,firstResult,text,followup=null){
	const session=jude.voiceSession,workspace=chat,snapshot=workspace?.state();
	const page=session.resultPage;
	if(!voiceCurrent(voiceToken,binding)||session.phase!=='transcribing')return;
	if(!snapshot||pageInteractionBusy(snapshot)||jude.voiceReading||
	   (page?boundAssistantResultPage(snapshot)!==page:
		!firstResult||snapshot.currentResult!==firstResult||!boundAssistantFirstPage(snapshot))){
	  pauseAssistantVoice('assistantVoicePageUnavailable');return;
	}
	if(followup){
	  const kind=pageFollowupKind(snapshot,followup.text);
	  if(snapshot.storySelection.length&&!snapshot.keepPicks&&kind!=='count'&&kind!=='overview'){pauseAssistantVoice('assistantVoiceKeepPicks');return;}
	  if(!page||action!=='continue_search'||!kind||!checkedTranscriptParent(followup.parent)){
		pauseAssistantVoice('assistantVoicePageInvalid');return;
	  }
	}
	const jump=action==='jump_page'?assistantPageJump(snapshot,window.PhotoHouseVoicePageDestination(text)):null;
	if(jump?.error){pauseAssistantVoice(jump.error);return;}
	const target=jump?.target??(action==='continue_search'?1:(page?.page||1)+(action==='next_page'?1:-1));
	if(target<1||target>5000||target>Math.ceil(snapshot.currentResult.total/20)){
	  pauseAssistantVoice('assistantVoicePageEdge');return;
	}
	// Release the old ordinal binding before the protected reader publishes
	// its loading state. Only its checked response can own the next capture.
	session.resultPage=null;
	session.phase='requesting';
	const operation=++privateAssistantOperation;
	chatBusy=true;
	syncJude();
	let checkedPage=null;
	try{
	  const read=target===1?await workspace.returnResults():await workspace.resultPage(target);
	  if(operation!==privateAssistantOperation||workspace!==chat||!assistantBindingCurrent(binding))return;
	  const latest=workspace.state();
	  const samePage=target===1?!latest.resultPageActive&&latest.currentResult===read.current_result:
		latest.currentResult===snapshot.currentResult&&latest.resultPageResult===read&&read.page===target;
	  if(latest.activeThread?.thread_id!==snapshot.activeThread.thread_id||
		 latest.revision!==snapshot.revision||!samePage||latest.resultPageLoading||latest.locked){
		if(voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoicePageChanged');
		return;
	  }
	  if(target===1)showPrivateAssistantResult({status:'completed',result:read.current_result,recovered:true},'',{historical:true});
	  else checkedPage=read;
	}catch{
	  if(voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoicePageReturnFailed');
	  return;
	}finally{
	  if(operation===privateAssistantOperation){
		chatBusy=false;
		renderPrivateAssistant(workspace.state());
		syncJude();
	  }
	}
	if(!voiceCurrent(voiceToken,binding)||session.phase!=='requesting'||document.hidden)return;
	if(checkedPage?boundAssistantResultPage()!==checkedPage:!boundAssistantFirstPage(workspace.state())){
	  pauseAssistantVoice('assistantVoicePageChanged');return;
	}
	session.resultPage=checkedPage;
	if(followup){
	  const checked=workspace.state();
	  if(!pageFollowupKind(checked,followup.text)||!checkedTranscriptParent(followup.parent)){
		pauseAssistantVoice('assistantVoicePageChanged');return;
	  }
	  submitVoiceTranscript(voiceToken,followup.text,followup.parent);return;
	}
	session.phase='listening';
	syncJude();
	if(action!=='continue_search'){
	  const strip=$jude('results'),first=strip.querySelector('.assistant-result:not([hidden]) .assistant-thumbnail-open');
	  if(first&&$jude('workspace-dialog').open)revealAssistantPreview($jude('workspace-content'),first);
	  else strip.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
	}
	void captureAssistantVoice(voiceToken,binding);
  }
  function beginAssistantVoice(binding,readingOperation=null,resultPage=null){
	const session=jude.voiceSession;
	session.generation++;session.phase='listening';session.binding=binding;session.reason=null;session.resultPage=resultPage;
	jude.voiceReading=readingOperation?{token:session.generation,binding:{...binding},turn:readingOperation.turn,
	  card:readingOperation.card,ordinal:readingOperation.ordinal,threadId:readingOperation.threadId,
	  revision:readingOperation.revision,operation:readingOperation}:null;
	syncMemorySegmentControls();syncJude();void captureAssistantVoice(session.generation,binding);
  }
  function startAssistantVoice(){
	const binding=assistantVoiceStartBinding();if(!binding||$jude('voice-start').disabled)return;
	const snapshot=chat?.state();
	const resultPage=boundAssistantResultPage(snapshot);
	if(snapshot?.resultPageActive&&!resultPage)return;
	stopMemoryOpeningBeforeCapture();beginAssistantVoice(binding,null,resultPage);
  }
  function memorySegmentSourceCurrent(operation,snapshot=chat?.state()){
	const binding=operation?.binding;
	return !!operation&&assistantBindingCurrent(binding)&&!state.locked&&!document.hidden&&
	  snapshot?.savedMemorySegmentReadingReady===true&&snapshot.currentResult===operation.turn&&
	  operation.turn?.kind==='memory_cards'&&operation.turn.memory_cards?.[operation.ordinal]===operation.card&&
	  snapshot.activeThread?.thread_id===operation.threadId&&snapshot.activeThread?.revision===operation.revision&&
	  snapshot.revision===operation.revision&&snapshot.pendingTurn==null&&snapshot.pendingCreation==null;
  }
  function completedMemorySegment(operation,snapshot=chat?.state()){
	return jude.memorySegmentPlayback===operation&&memorySegmentSourceCurrent(operation,snapshot)&&
	  operation.phase==='complete'&&operation.playConfirmed===true&&Number.isSafeInteger(operation.segment)&&operation.segment>=0&&
	  Number.isSafeInteger(operation.segmentCount)&&operation.segmentCount>=1&&operation.segmentCount<=128&&
	  operation.segment+1<operation.segmentCount;
  }
  function voiceMemorySourceCurrent(anchor,snapshot=chat?.state()){
	return !!anchor&&jude.voiceReading===anchor&&voiceCurrent(anchor.token,anchor.binding)&&
	  jude.transcribe&&jude.speech&&memorySegmentSourceCurrent(anchor.operation,snapshot)&&
	  anchor.operation===jude.memorySegmentPlayback&&anchor.turn===anchor.operation.turn&&anchor.card===anchor.operation.card&&
	  anchor.ordinal===anchor.operation.ordinal&&anchor.threadId===anchor.operation.threadId&&anchor.revision===anchor.operation.revision;
  }
  function startAssistantMemoryReadingVoice(memory,turn,epoch,ordinal){
	const binding=assistantVoiceStartBinding(),operation=jude.memorySegmentPlayback;
	if(!binding||stale(epoch)||operation?.card!==memory||operation.turn!==turn||operation.ordinal!==ordinal||!completedMemorySegment(operation))return;
	// This distinct foreground action grants the microphone loop for exactly
	// the already-completed section source. Ordinary Start discards progress.
	beginAssistantVoice(binding,operation);
	if(jude.voiceReading?.operation===operation&&jude.voiceSession.phase==='listening'){
	  $jude('voice-pause').focus({preventScroll:true});
	  // The inline view has sticky navigation; centering keeps the listening
	  // instruction above the controls visible instead of underneath it.
	  if(!$jude('workspace-dialog').open)$jude('voice-session').scrollIntoView({block:'center'});
	}
  }
  function ensureMemoryVoiceButton(card,memory,turn,epoch,ordinal){
	let button=card.querySelector('.assistant-memory-segment-voice');
	if(!button){button=el('button');button.type='button';button.className='quiet assistant-memory-segment-voice';
	  onClick(button,()=>startAssistantMemoryReadingVoice(memory,turn,epoch,ordinal));ensureAssistantMemoryPrimaryActions(card).append(button);}
	button.textContent=t('assistantMemoryVoiceContinue');button.setAttribute('aria-description',t('assistantMemoryVoiceOptInHelp'));button.hidden=true;button.disabled=true;
	return button;
  }
  function resumeAssistantVoice(){const session=jude.voiceSession;if(assistantRestoreGate||session.phase!=='paused'||$jude('voice-resume').disabled||!jude.transcribe||!jude.speech||!assistantVoiceBindingCurrent()||state.locked||document.hidden||sessionCaptureBusy()||chatBusy||chat?.state().pendingTurn||chat?.state().pendingCreation||jude.pendingTurn||assistantRecoveryPending())return;stopMemoryOpeningBeforeCapture();session.generation++;session.phase='listening';session.reason=null;syncJude();void captureAssistantVoice(session.generation,session.binding);}
  async function captureAssistantVoice(token,binding){
	if(assistantRestoreGate||!voiceCurrent(token,binding)||!jude.transcribe||!jude.speech||document.hidden||sessionCaptureBusy())return;
	const snapshot=chat?.state();
	const firstResult=boundAssistantFirstPage(snapshot,{forPicks:true})?snapshot.currentResult:null;
	const attempt={binding,completed:false,controller:new AbortController(),voiceToken:token};jude.captureAttempt=attempt;jude.captureStarting=true;syncJude();
	try{
	  const capture=await annotationCapture((file,finishedCapture)=>{
		if(!currentAssistantCapture(attempt)||!voiceCurrent(token,binding)){void finishedCapture.stop(false);return;}
		attempt.completed=true;
		if(jude.capture===finishedCapture)jude.capture=null;
		if(annotationState.capture===finishedCapture)annotationState.capture=null;
		jude.captureAttempt=null;jude.captureStarting=false;
		$jude('mic').setAttribute('aria-pressed','false');$jude('stop').hidden=true;
		jude.voiceSession.phase='transcribing';syncJude();
		void transcribeAssistantRecording(file,binding,token,null,firstResult);
	  },30,{isCurrent:()=>currentAssistantCapture(attempt)&&voiceCurrent(token,binding),signal:attempt.controller.signal,completedReadingOwner:jude.voiceReading,endpointDetectorFactory:rate=>assistantEndpointDetector(rate),onEndpoint:status=>{
		if(!voiceCurrent(token,binding))return;
		if(status==='TRACK_ENDED')pauseAssistantVoice('assistantVoiceMicLost');
		else if(status==='TRACK_MUTED')pauseAssistantVoice('assistantVoiceMicInterrupted');
		else if(status==='NO_SPEECH')pauseAssistantVoice('assistantVoiceNoSpeech');
		else if(status==='TOO_SHORT')pauseAssistantVoice('assistantVoiceTooShort');
		else if(status==='LIMIT')pauseAssistantVoice('assistantVoiceLimit');
	  }});
	  if(!currentAssistantCapture(attempt)||!voiceCurrent(token,binding)){void capture.stop(false);return;}if(capture.stopped)return;jude.capture=capture;annotationState.capture=capture;$jude('mic').setAttribute('aria-pressed','true');$jude('stop').hidden=false;$jude('recording-cancel').hidden=true;
	}catch(error){if(voiceCurrent(token,binding)&&error.name!=='AbortError')pauseAssistantVoice('assistantVoiceError');}
	finally{if(jude.captureAttempt===attempt){jude.captureStarting=false;if(!jude.capture)jude.captureAttempt=null;syncJude();}}
  }
  function sessionCaptureBusy(){return annotationState.capture||jude.captureAttempt||jude.captureStarting||jude.capture||jude.transcribing||jude.busy;}
  function acknowledgeAssistantPending(restoreQuestion=false){
	const pending=jude.pendingTurn;if(!currentAssistantPending(pending))return;
	const textarea=$jude('text'),newerDraft=textarea.value;
	if(restoreQuestion&&newerDraft.trim()){syncJude();return;}
	const mayRestore=restoreQuestion&&!newerDraft.trim()&&!jude.busy&&['failed','interrupted'].includes(pending.receipt.status);
	clearAssistantRecoveryPointer(pending.receipt.id);
	resetAssistant({clearText:false});
	if(mayRestore)textarea.value=pending.text;
	syncJude();textarea.focus();
  }
  function acknowledgeAssistantRecovery(){
	const receipt=jude.receipt;if(!receipt?.recovered||receipt.recoveryCleared)return;
	clearAssistantRecoveryPointer(receipt.id);receipt.recoveryCleared=true;jude.receipt=null;
	$jude('receipt').hidden=true;$jude('receipt-status').textContent='';$jude('receipt-id').value='';
	syncJude();$jude('text').focus();
  }
  function releaseAssistantTranscriptionReceipt(receipt){
	const attempt=jude.transcriptionAttempt;
	if(receipt.operation!=='transcribe'||!['succeeded','failed','interrupted'].includes(receipt.status)||
	  !attempt||attempt.receipt!==receipt||!assistantBindingCurrent(attempt.binding))return;
	// Fence before aborting: even a response that ignores cancellation cannot
	// restore a transcript, submit a turn, or clear a newer recording's state.
	jude.transcriptionAttempt=null;jude.transcribing=false;jude.pendingTranscriptRequestId=null;
	if(jude.transcriptionController===attempt.controller)jude.transcriptionController=null;
	state.controllers.delete(attempt.controller);attempt.controller?.abort();
	const session=jude.voiceSession;
	if(Number.isSafeInteger(attempt.voiceToken)&&sameAssistantVoiceBinding(session.binding,attempt.binding)){
	  pauseAssistantVoice('assistantAsrReceiptRecovered');
	  if(session.phase==='paused')session.reason='assistantAsrReceiptRecovered';
	}
	$jude('status').textContent=t('assistantAsrReceiptRecovered');
  }
  function validRecoveredAssistantTranscript(value){
	if(typeof value!=='string'||!value.trim()||value.length>1024)return false;
	try{const bytes=new TextEncoder().encode(value);return bytes.length<=1024&&new TextDecoder('utf-8',{fatal:true}).decode(bytes)===value;}catch{return false;}
  }
  async function checkAssistantReceipt(){
	if(chat?.state().pendingTurn){await recoverPrivateAssistant();return;}
	const receipt=jude.receipt;
	if(!receipt?.id||receipt.tracking==='disabled'||!receipt.binding||stale(receipt.binding.generation)||state.library!==receipt.binding.library||state.profile?.account_id!==receipt.binding.account)return;
	const pending=jude.pendingTurn?.receipt===receipt?jude.pendingTurn:null;
	if(pending&&!currentAssistantPending(pending))return;
	receipt.checking=true;receipt.checkFailed=false;
	if(pending)renderAssistantPending(pending);else{$jude('receipt-check').disabled=true;$jude('receipt-status').textContent=t('assistantReceiptChecking');}
	try{
	  const data=await request(`/assistant/v1/receipts/${encodeURIComponent(receipt.id)}?${new URLSearchParams({library_id:receipt.binding.library})}`,{epoch:receipt.binding.generation});
	  if(!data||data.version!==1||data.request_id!==receipt.id||!['turn','transcribe','speech'].includes(data.operation)||data.operation!==receipt.operation||!['received','succeeded','failed','interrupted'].includes(data.status))throw new Error('Invalid assistant receipt');
	  if(jude.receipt!==receipt)return;
	  receipt.tracking='enabled';receipt.status=data.status;receipt.checkFailed=false;
	  releaseAssistantTranscriptionReceipt(receipt);
	  if(data.operation==='transcribe'&&data.status==='succeeded'&&validRecoveredAssistantTranscript(data.recognized_text)&&
		assistantBindingCurrent(receipt.binding)&&jude.receipt===receipt&&!document.hidden){
		const session=jude.voiceSession;
		if(session.phase!=='idle'&&sameAssistantVoiceBinding(session.binding,receipt.binding))endAssistantVoice();
		jude.pendingTranscriptRequestId=receipt.id;jude.transcriptReviewBinding={...receipt.binding};
		jude.transcriptReviewPending=true;jude.transcriptLanguage='unknown';
		$jude('transcript').value=data.recognized_text;$jude('transcript-review').hidden=false;
		renderAssistantTranscriptLanguage();$jude('status').textContent=t('assistantAsrReceiptTranscriptReady');
		reportAssistantOutcome(receipt,'displayed');syncJude();
	  }
	  if(data.status!=='received')clearAssistantRecoveryPointer(receipt.id);
	  if(receipt.recovered&&data.status!=='received')receipt.recoveryCleared=true;
	  showAssistantReceipt(receipt,receipt.recovered?recoveryStatusKey(data.status):assistantReceiptLabel(data.status));syncJude();
	}catch(error){if(error.name!=='AbortError'&&jude.receipt===receipt){receipt.checkFailed=true;if(pending&&currentAssistantPending(pending))renderAssistantPending(pending);else $jude('receipt-status').textContent=t(receipt.recovered?'assistantRecoveryUnknown':'assistantReceiptUnavailable');}}
	finally{receipt.checking=false;if(jude.receipt===receipt){if(jude.pendingTurn?.receipt===receipt)renderAssistantPending(jude.pendingTurn);else $jude('receipt-check').disabled=receipt.tracking==='disabled'||(receipt.recovered&&receipt.recoveryCleared);}}
  }
  function recordAssistantResponse(response,receipt){
	const metadata=assistantResponseMetadata(response,receipt);receipt.tracking=metadata.tracking;receipt.status=metadata.status;
	if(receipt.operation==='speech')receipt.playbackTracking=metadata.playbackTracking;
	if(jude.receipt!==receipt||stale(receipt.binding.generation)||state.library!==receipt.binding.library||state.profile?.account_id!==receipt.binding.account)return;
	if(jude.pendingTurn?.receipt===receipt)renderAssistantPending(jude.pendingTurn);
	else showAssistantReceipt(receipt,receipt.status?assistantReceiptLabel(receipt.status):receipt.tracking==='disabled'?'assistantReceiptDisabled':'assistantReceiptUnconfirmed');
  }
  function assistantResponseMetadata(response,receipt){
	const tracking=response.headers.get('X-PhotoHouse-Tracking');const responseId=response.headers.get('X-PhotoHouse-Request-Id');const status=response.headers.get('X-PhotoHouse-Receipt-Status');
	const mode=tracking==='enabled'?'enabled':tracking==='disabled'?'disabled':'unknown';
	return {tracking:mode,status:mode==='enabled'&&responseId===receipt.id&&['received','succeeded','failed','interrupted'].includes(status)?status:null,
	  playbackTracking:receipt.operation==='speech'&&mode==='enabled'&&responseId===receipt.id&&response.headers.get('X-PhotoHouse-Playback-Tracking')==='enabled'};
  }
  function reportAssistantPlaybackOutcome(playback,outcome){
	const receipt=playback?.receipt,binding=playback?.binding;
	if(!playback?.started||playback.outcomeSent||jude.activePlayback!==playback||jude.receipt!==receipt||
	  !receipt||receipt.playbackOutcomeReported||receipt.operation!=='speech'||receipt.playbackTracking!==true||!binding||receipt.id!==playback.requestId||
	  receipt.binding?.account!==binding.account||receipt.binding?.library!==binding.library||receipt.binding?.generation!==binding.generation||
	  !['completed','failed','cancelled'].includes(outcome)||!assistantBindingCurrent(binding)||state.profile?.account_id!==binding.account||state.library!==binding.library)return;
	playback.outcomeSent=true;receipt.playbackOutcomeReported=true;
	const headers={'Content-Type':'application/json'};if(state.csrf)headers['X-CSRF-Token']=state.csrf;
	void fetch(`/assistant/v1/receipts/${encodeURIComponent(receipt.id)}/playback`,{method:'POST',headers,
	  body:JSON.stringify({library_id:binding.library,outcome}),credentials:'same-origin',cache:'no-store',redirect:'error',keepalive:true}).catch(()=>{});
  }
  function reportAssistantOutcome(receipt,outcome){
	if(!receipt?.id||receipt.tracking!=='enabled'||!receipt.status||!['succeeded','failed','interrupted'].includes(receipt.status)||!receipt.binding||stale(receipt.binding.generation)||state.library!==receipt.binding.library||state.profile?.account_id!==receipt.binding.account)return;
	const send=()=>{if(stale(receipt.binding.generation)||state.library!==receipt.binding.library||state.profile?.account_id!==receipt.binding.account)return Promise.resolve();return request(`/assistant/v1/receipts/${encodeURIComponent(receipt.id)}/outcome`,{method:'POST',epoch:receipt.binding.generation,body:{library_id:receipt.binding.library,outcome}}).catch(()=>{});};
	receipt.outcomePromise=(receipt.outcomePromise||Promise.resolve()).then(send);
  }
  function syncMemoryOpeningControls(){
	const opening=jude.memoryOpeningPlayback,privateState=chat?.state(),ready=privateState?.savedMemoryReadingReady===true,segmentBusy=!!jude.memorySegmentPlayback&&['preparing','playing'].includes(jude.memorySegmentPlayback.phase);
	for(const button of $jude('results')?.querySelectorAll('.assistant-memory-opening')||[]){
	  const ordinal=Number(button.dataset.ordinal),current=opening?.ordinal===ordinal;
	  button.disabled=segmentBusy||current&&opening.phase==='preparing'||!current&&!ready||chatBusy;
	  button.textContent=t(current?(opening.phase==='preparing'?'assistantPreparingMemoryOpening':'assistantStopMemoryOpening'):'assistantReadMemoryOpening');
	  button.setAttribute('aria-pressed',String(current&&opening.phase==='playing'));
	}
  }
  function syncMemorySegmentControls(){
	const operation=jude.memorySegmentPlayback,privateState=chat?.state(),segmentBusy=!!operation&&['preparing','playing'].includes(operation.phase);
	for(const button of $jude('results')?.querySelectorAll('.assistant-memory-segment-reading')||[]){
	  const ordinal=Number(button.dataset.ordinal),card=button.closest('.assistant-memory-card');
	  const current=operation?.ordinal===ordinal&&operation.turn===privateState?.currentResult&&operation.card===privateState?.currentResult?.memory_cards?.[ordinal];
	  const status=card?.querySelector('.assistant-memory-segment-status'),help=card?.querySelector('.assistant-memory-segment-help'),stop=card?.querySelector('.assistant-memory-segment-stop');
	  button.disabled=privateState?.savedMemorySegmentReadingReady!==true||chatBusy||segmentBusy||jude.voiceSession.phase!=='idle';
	  if(current&&operation.phase==='preparing')button.textContent=t('assistantPreparingMemorySegment');
	  else if(current&&operation.phase==='playing')button.textContent=t('assistantPlayingMemorySegment').replace('{segment}',String(operation.segment+1)).replace('{count}',String(operation.segmentCount));
	  else if(current&&operation.phase==='complete'&&operation.segment+1<operation.segmentCount)button.textContent=t('assistantContinueMemorySegment').replace('{segment}',String(operation.segment+2)).replace('{count}',String(operation.segmentCount));
	  else button.textContent=t(card?.dataset.memoryKind==='story'?'assistantReadMemoryStorySections':'assistantReadMemoryMemoirSections');
	  if(status){const value=current&&operation.phase==='playing'?t('assistantMemorySegmentPlayingStatus'):current&&operation.phase==='complete'?operation.segment+1<operation.segmentCount?t('assistantMemorySegmentCompletedStatus').replace('{segment}',String(operation.segment+1)).replace('{count}',String(operation.segmentCount)):t('assistantMemorySegmentsComplete'):'';status.textContent=value;status.hidden=!value;}
	  const voiceButton=card?.querySelector('.assistant-memory-segment-voice');
	  if(voiceButton){voiceButton.textContent=t('assistantMemoryVoiceContinue');voiceButton.hidden=!current||!completedMemorySegment(operation,privateState)||jude.voiceSession.phase!=='idle'||!jude.transcribe||!jude.speech;
		voiceButton.disabled=voiceButton.hidden||!assistantVoiceStartBinding();}
	  if(help){help.textContent=t(jude.voiceReading?.operation===operation&&current?'assistantMemoryVoiceHelp':current&&completedMemorySegment(operation,privateState)?'assistantMemoryVoiceOptInHelp':'assistantMemorySegmentHelp');help.hidden=privateState?.savedMemorySegmentReadingReady!==true;}
	  if(stop){stop.textContent=t('assistantStopMemorySegment');stop.hidden=!current||!['preparing','playing'].includes(operation.phase);stop.disabled=stop.hidden;}
	}
  }
  function stopAssistantSpeech(revoke=true) {
	// Stopping an owned section also revokes its listening loop. Pause changes
	// phase first, so the nested cleanup cannot recursively pause itself.
	if(jude.voiceReading&&!['idle','paused'].includes(jude.voiceSession.phase)){
	  pauseAssistantVoice('assistantVoiceReadingUnavailable');return;
	}
	jude.voiceReading=null;
	jude.speechController?.abort();jude.speechController=null;
	const playback=jude.activePlayback;if(playback)reportAssistantPlaybackOutcome(playback,'cancelled');jude.activePlayback=null;
	const manual=jude.manualPlayback;jude.manualPlayback=null;if(manual){manual.player.removeEventListener('ended',manual.onEnded);manual.player.removeEventListener('error',manual.onError);manual.player.pause();manual.player.removeAttribute('src');manual.player.load();if(manual.url)URL.revokeObjectURL(manual.url);}
	const owned=jude.voicePlayback;jude.voicePlayback=null;if(owned){owned.player.removeEventListener('ended',owned.onEnded);owned.player.removeEventListener('error',owned.onError);owned.player.pause();owned.player.removeAttribute('src');owned.player.load();if(owned.url)URL.revokeObjectURL(owned.url);}
	const audio=$jude('speech-audio');audio.pause();try{audio.currentTime=0;}catch{}
	if(revoke){audio.removeAttribute('src');audio.load();jude.speechPlaybackReceipt=null;}
	jude.memoryOpeningPlayback=null;
	jude.memorySegmentPlayback=null;
	$jude('play').disabled=false;$jude('speech-stop').hidden=true;syncMemoryOpeningControls();syncMemorySegmentControls();syncJude();
  }
  function assistantErrorKey(error) {
	return error.status===401||error.status===403?'assistantDenied':error.status===409?'assistantConflict':error.status===429?'assistantLimited':error.status===404||error.status===503||!error.status||error.status>=500?'assistantUnavailable':'assistantError';
  }
  function assistantAsrErrorKey(error){return ({speech_no_input:'assistantAsrNoInput',speech_busy:'assistantAsrBusy',speech_timeout:'assistantAsrTimeout',speech_invalid_response:'assistantAsrInvalid',speech_unavailable:'assistantAsrUnavailable'})[error?.code]||null;}
  function validAssistantTurn(value) {
	if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||!['results','open','clarification','unsupported'].includes(value.kind)||typeof value.reply!=='string'||value.reply.length>4000||!(value.context===null||(value.context&&typeof value.context==='object'&&!Array.isArray(value.context)))||!(value.filters===null||(value.filters&&typeof value.filters==='object'&&!Array.isArray(value.filters)))||!Array.isArray(value.items)||value.items.length>100||!Number.isInteger(value.total)||value.total<0||typeof value.has_more!=='boolean')return false;
	const ids=new Set();for(const item of value.items){if(!item||typeof item!=='object'||Array.isArray(item)||typeof item.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(item.id)||ids.has(item.id)||typeof item.kind!=='string'||item.kind.length>32)return false;ids.add(item.id);}
	if(value.effect!==null&&(!value.effect||typeof value.effect!=='object'||Array.isArray(value.effect)||value.effect.type!=='open_asset'||typeof value.effect.asset_id!=='string'||!/^[1-9][0-9]{0,18}$/.test(value.effect.asset_id)||!ids.has(value.effect.asset_id)))return false;
	return true;
  }
  function prepareAssistantRestore(epoch,{clearTrail=false}={}) {
	assistantNeedsRestore=true;
	const account=state.profile?.account_id,library=state.library;
	const preserveTrail=!clearTrail&&!!account&&!!library&&jude.binding?.account===String(account)&&jude.binding?.library===String(library);
	const trail=preserveTrail?jude.turnTrail.slice():[],trailHasNewer=preserveTrail&&jude.turnTrailHasNewer;
	const trailPosition=preserveTrail?captureAssistantTrailPosition($jude('turn-trail-list')):[];
	jude.transcribe=false;jude.speech=false;
	resetAssistant();$jude('form').hidden=true;$jude('status').textContent=t('assistantWorking');
	if(preserveTrail){jude.turnTrail=trail;jude.turnTrailHasNewer=trailHasNewer;jude.binding=Object.freeze({account:String(account),library:String(library),generation:epoch});renderAssistantTrail({position:trailPosition});}
  }
  async function loadAssistantCapabilities(epoch) {
	assistantHeaderEpoch=epoch;
	try {
	  const result=await request(`/assistant/v1/capabilities?${new URLSearchParams({library_id:state.library||''})}`,{epoch});
	  if(stale(epoch))return false;
	  if(!result||result.version!==1||result.enabled!==true||result.text!==true){$jude('status').textContent=t('assistantUnavailable');return false;}
	  jude.transcribe=result.transcribe===true;jude.speech=result.speech===true;$jude('voice').hidden=!jude.transcribe;
	  $jude('form').hidden=false;$jude('status').textContent='';
	  return false;
	} catch(error) {
	  if(error.name==='AbortError'||stale(epoch))return false;
	  const retryOnReopen=error instanceof TypeError||error.status>=500;
	  $jude('form').hidden=true;
	  $jude('status').textContent=t(retryOnReopen?'assistantCapabilitiesRetry':assistantErrorKey(error));
	  return retryOnReopen;
	} finally {
	  if(assistantHeaderEpoch===epoch){
		assistantHeaderEpoch=null;
		if(!stale(epoch))syncJude();
	  }
	}
  }
  function canonicalSpeechWav(file) {
	if(!file||file.size<44||file.size>960044||file.type!=='audio/wav')return false;
	return file.slice(0,44).arrayBuffer().then(buffer=>{const view=new DataView(buffer),label=(at,value)=>Array.from({length:value.length},(_,index)=>String.fromCharCode(view.getUint8(at+index))).join('')===value;return label(0,'RIFF')&&label(8,'WAVE')&&label(12,'fmt ')&&view.getUint32(16,true)===16&&view.getUint16(20,true)===1&&view.getUint16(22,true)===1&&view.getUint32(24,true)===16000&&view.getUint32(28,true)===32000&&view.getUint16(32,true)===2&&view.getUint16(34,true)===16&&label(36,'data')&&view.getUint32(40,true)===file.size-44;});
  }
  async function assistantAsrResponseError(response,attempt){
	const contentType=response.headers.get('content-type')||'';if(!/^application\/json(?:\s*;|$)/i.test(contentType)||!response.body?.getReader)return null;
	const reader=response.body.getReader(),parts=[];let size=0,overflow=false;
	try{
	  while(true){const part=await reader.read();if(!currentAssistantTranscription(attempt)){part.value?.fill?.(0);throw new DOMException('Stale transcription','AbortError');}if(part.done)break;size+=part.value.byteLength;if(size>4096){part.value.fill(0);overflow=true;for(const chunk of parts)chunk.fill(0);parts.length=0;break;}parts.push(part.value);}
	  if(overflow||!currentAssistantTranscription(attempt))return null;
	  const bytes=new Uint8Array(size);try{let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).sort().join(',')!=='detail,error'||typeof payload.detail!=='string'||!payload.detail.trim()||!Object.hasOwn(assistantAsrErrorStatuses,payload.error)||assistantAsrErrorStatuses[payload.error]!==response.status)return null;return payload.error;}finally{bytes.fill(0);}
	}catch(error){if(error?.name==='AbortError')throw error;return null;}
	finally{for(const part of parts)part.fill(0);try{await reader.cancel();}catch{}}
  }
  function currentAssistantTranscription(attempt){return jude.transcriptionAttempt===attempt&&assistantBindingCurrent(attempt?.binding)&&(!Number.isSafeInteger(attempt?.voiceToken)||voiceCurrent(attempt.voiceToken,attempt.binding));}
  function recoverAssistantTranscriptionFocus(attempt,target){if(attempt.focusRecovery&&assistantFocusRevision===attempt.focusRevision&&currentAssistantTranscription(attempt))$(target).focus();}
  function currentAssistantCapture(attempt){return jude.captureAttempt===attempt&&assistantBindingCurrent(attempt?.binding);}
  function renderAssistantTranscriptLanguage(){
	const key=jude.transcriptLanguage==='zh'?'Zh':jude.transcriptLanguage==='en'?'En':jude.transcriptLanguage==='mixed'?'Mixed':'Unknown';
	$jude('transcript-language').textContent=`${t('assistantTranscriptLanguage')}: ${t(`assistantLang${key}`)}`;
  }
  function checkedTranscriptParent(id){
	const receipt=jude.receipt,binding=receipt?.binding;
	return id&&id===receipt?.id&&receipt.operation==='transcribe'&&receipt.status==='succeeded'&&
	  assistantBindingCurrent(binding)&&binding.account===String(state.profile.account_id)&&
	  binding.library===String(state.library)&&binding.generation===state.generation?id:null;
  }
  function submitVoiceTranscript(voiceToken,text,parent){
	jude.pendingTranscriptRequestId=null;
	jude.transcribing=false;jude.transcriptionAttempt=null;
	if(personalCommand(text,true))return;
	// Paging and numbered previews are already handled locally. For a new
	// turn, allow only questions whose answers can retain the current picks.
	if(chat?.state().storySelection.length&&!chat.canAskWithPicks?.(text)){
	  jude.transcriptRequestId=null;
	  pauseAssistantVoice('assistantVoiceKeepPicks');return;
	}
	jude.transcriptRequestId=parent;
	jude.voicePendingText=text;jude.voicePendingStatusKey='assistantVoiceWorking';
	renderAssistantTrail({followLatest:true});
	jude.voiceSession.phase='requesting';
	$jude('status').textContent=t('assistantVoiceWorking');
	syncJude();
	void submitAssistant(null,text,voiceToken);
  }
  async function requestAssistantTranscription(file,binding,attempt) {
	if(jude.pendingTurn||assistantRecoveryPending()||jude.busy||!currentAssistantTranscription(attempt))throw new DOMException('Assistant turn is pending','AbortError');
	if(!await canonicalSpeechWav(file))throw new Error('Invalid assistant recording');
	if(jude.pendingTurn||assistantRecoveryPending()||jude.busy||!currentAssistantTranscription(attempt))throw new DOMException('Assistant turn is pending','AbortError');
	const requestId=assistantRequestId();const receipt={id:requestId,operation:'transcribe',tracking:'unknown',status:null,binding:{...binding}};jude.pendingTranscriptRequestId=null;jude.transcriptReviewBinding=null;jude.transcriptReviewPending=false;jude.transcriptLanguage=null;jude.receipt=receipt;attempt.receipt=receipt;showAssistantReceipt(receipt,'assistantAsrAwaitingReceipt');
	const controller=new AbortController();attempt.controller=controller;jude.transcriptionController=controller;state.controllers.add(controller);
	const headers={'Content-Type':'audio/wav','X-PhotoHouse-Library-Id':binding.library,'X-PhotoHouse-Request-Id':requestId};if(state.csrf)headers['X-CSRF-Token']=state.csrf;
	try {
	  const response=await fetch('/assistant/v1/transcribe',{method:'POST',headers,body:file,credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
	  if(!currentAssistantTranscription(attempt))throw new DOMException('Stale request','AbortError');
	  recordAssistantResponse(response,receipt);
	  if(!response.ok){const error=new Error('Transcription request failed');error.status=response.status;error.code=await assistantAsrResponseError(response,attempt);if(!currentAssistantTranscription(attempt))throw new DOMException('Stale request','AbortError');throw error;}
	  const result=await response.json();
	  if(!currentAssistantTranscription(attempt))throw new DOMException('Stale request','AbortError');
	  if(!result||result.version!==1||typeof result.text!=='string'||result.text.length>1024||!['zh','en','mixed','unknown'].includes(result.language))throw new Error('Invalid transcription response');
	  if(!result.text.trim()){const error=new Error('No transcription input');error.code='speech_no_input';error.status=422;throw error;}
	  jude.pendingTranscriptRequestId=receipt.tracking==='enabled'&&receipt.status==='succeeded'?requestId:null;
	  return result;
	} catch(error){
	  if(error.name!=='AbortError'&&!receipt.status&&jude.receipt===receipt)showAssistantReceipt(receipt,receipt.tracking==='disabled'?'assistantReceiptDisabled':'assistantReceiptUnknown');
	  throw error;
	} finally {state.controllers.delete(controller);if(jude.transcriptionController===controller)jude.transcriptionController=null;}
  }
  async function transcribeAssistantRecording(file,binding,voiceToken=null,focusRecovery=null,firstResult=null) {
	if(jude.pendingTurn||assistantRecoveryPending()||jude.busy||jude.transcriptReviewPending||!assistantBindingCurrent(binding))return;
	if(Number.isSafeInteger(voiceToken)&&!voiceCurrent(voiceToken,binding))return;
	const attempt={binding,voiceToken,focusRecovery:Boolean(focusRecovery),focusRevision:focusRecovery?.focusRevision};jude.transcriptionAttempt=attempt;jude.transcribing=true;syncJude();$jude('status').textContent=t('assistantTranscribing');
	try {
	  const result=await requestAssistantTranscription(file,binding,attempt);
	  if(!currentAssistantTranscription(attempt)||jude.pendingTurn||assistantRecoveryPending()||jude.busy)return;
	  if(Number.isSafeInteger(voiceToken)){
		const text=result.text.trim();if(!text||new TextEncoder().encode(text).length>1024){jude.pendingTranscriptRequestId=null;pauseAssistantVoice('assistantVoiceError');return;}
		if($jude('status').textContent===t('assistantTranscribing'))$jude('status').textContent='';
		const control=window.PhotoHouseVoiceSessionControl?.(text);
		if(control==='pause'||control==='end'){
		  // ASR keeps its existing protected receipt. A local control is never a
		  // search/chat turn or a parent transcript for the next request.
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  if(control==='pause')pauseAssistantVoice('assistantVoiceSpokenPause');else endAssistantVoice();
		  $jude('status').textContent=t(control==='pause'?'assistantVoiceSpokenPause':'assistantVoiceSpokenEnd');
		  return;
		}
		const resultPage=jude.voiceSession.resultPage;
		if(control==='show_picks'||control==='open_pick'||control==='review_story'||control==='order_picks'){
		  // Like paging, this stays on the device after ASR. Never forward
		  // the selection or attach this transcript to the next turn.
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  const snapshot=chat?.state();
		  if(!snapshot||pageInteractionBusy(snapshot)||!canReviewAssistantPicks(snapshot)||
			 (resultPage?boundAssistantResultPage(snapshot)!==resultPage:
			  !firstResult||snapshot.currentResult!==firstResult||snapshot.resultPageActive)){
			pauseAssistantVoice('assistantVoicePageUnavailable');return;
		  }
		  if(control==='open_pick'){
			const target=assistantPickPreview(snapshot,window.PhotoHouseVoicePickOpen(text));
			await previewAssistantPick(target,{voiceToken});return;
		  }
		  if(control==='order_picks'){
			if(snapshot.storySelection.length<2){pauseAssistantVoice('orderNeed');return;}
			endAssistantVoice();
			return reviewPickDates(window.PhotoHouseVoicePickOrder(text));
		  }
		  if(control==='review_story'){
			endAssistantVoice();
			reviewStoryPicks(snapshot,text);return;
		  }
		  jude.voiceSession.phase='listening';
		  syncJude();
		  revealAssistantPicks(snapshot,false,window.PhotoHouseVoicePickDetail?.(text));
		  void captureAssistantVoice(voiceToken,binding);return;
		}
		// The first page can still own story picks made on later pages.
		// Leave the recognized switch unsent, just as on a paged result.
		const filterChange=searchChangeKind(text);
		const selection=chat?.state();
		if(filterChange&&selection?.storySelection.length&&!selection.keepPicks){
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  pauseAssistantVoice('assistantVoiceKeepPicks');return;
		}
		const followup=resultPage&&(filterChange||
		  window.PhotoHousePrivateAssistant?.resultSetQuestion?.(text))?
		  {text,parent:jude.pendingTranscriptRequestId}:null;
		if(control==='next_page'||control==='previous_page'||control==='jump_page'||(resultPage&&control==='continue_search')||followup){
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  await navigateAssistantVoicePage(voiceToken,binding,followup?'continue_search':control,firstResult,text,followup);return;
		}
		const target=assistantPreviewTarget(chat?.state(),text),number=target?.number;
		if(resultPage||(firstResult&&number!=null)){
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  const mismatch=assistantPageTypeHint(resultPage||firstResult,target);
		  if(mismatch){pauseAssistantVoice(mismatch);return;}
		  if(!resultPage){
			await previewAssistantFirstItem(firstResult,number,voiceToken);return;
		  }
		  if(boundAssistantResultPage()!==resultPage){
			pauseAssistantVoice('assistantVoicePageChanged');return;
		  }
		  const button=assistantPageThumbnail(resultPage,number);
		  if(!button){
			pauseAssistantVoice('assistantVoicePageInvalid');return;
		  }
		  // Use the identical protected open path as a tap on this thumbnail.
		  // The viewer will reauthorize the asset before displaying it.
		  endAssistantVoice();button.click();return;
		}
		if(control==='continue_reading'){
		  jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;
		  jude.transcribing=false;jude.transcriptionAttempt=null;
		  const anchor=jude.voiceReading,operation=anchor?.operation;
		  if(!voiceMemorySourceCurrent(anchor)||!completedMemorySegment(operation)){
			pauseAssistantVoice('assistantVoiceReadingNeedsSelection');return;
		  }
		  jude.voiceSession.phase='speaking';syncJude();
		  await playAssistantMemorySegment(anchor.card,anchor.turn,binding.generation,anchor.ordinal,operation.button,
			operation.segment+1,operation.segmentCount,voiceToken);return;
		}
		if(jude.voiceReading){jude.voiceReading=null;stopAssistantSpeech(false);}
		submitVoiceTranscript(voiceToken,text,jude.pendingTranscriptRequestId);return;
	  }
	  jude.transcriptReviewBinding={...binding};jude.transcriptReviewPending=true;jude.transcriptLanguage=result.language;
	  $jude('transcript').value=result.text;$jude('transcript-review').hidden=false;renderAssistantTranscriptLanguage();$jude('status').textContent=t('assistantTranscriptReady');reportAssistantOutcome(jude.receipt,'displayed');recoverAssistantTranscriptionFocus(attempt,'assistant-transcript');
	} catch(error) {
	  if(error.name==='AbortError'||!currentAssistantTranscription(attempt))return;
	  const asrKey=assistantAsrErrorKey(error),statusKey=asrKey&&!Number.isSafeInteger(voiceToken)?`${asrKey}Manual`:asrKey;
	  $jude('status').textContent=statusKey?t(statusKey):error.message==='Invalid assistant recording'||error.message==='Invalid transcription response'?t('assistantTranscriptError'):t(assistantErrorKey(error));
	  if(!Number.isSafeInteger(voiceToken)&&attempt.focusRecovery)attempt.focusTarget='assistant-mic';
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice(asrKey||'assistantVoiceError');
	} finally {if(jude.transcriptionAttempt===attempt){jude.transcribing=false;syncJude();if(attempt.focusTarget)recoverAssistantTranscriptionFocus(attempt,attempt.focusTarget);jude.transcriptionAttempt=null;}}
  }
  function acceptAssistantTranscript(){
	const binding=jude.transcriptReviewBinding;
	if(!jude.transcriptReviewPending||!assistantTranscriptBindingCurrent(binding)||assistantRecoveryPending()||jude.pendingTurn||jude.busy)return;
	const composer=$jude('text'),transcript=$jude('transcript').value,current=composer.value;
	if(!transcript.trim())return;
	const combined=current?`${current}${current.endsWith('\n')?'':'\n'}${transcript}`:transcript;
	if(new TextEncoder().encode(combined.trim()).length>1024){$jude('status').textContent=t('assistantTranscriptTooLong');return;}
	composer.value=combined;jude.transcriptRequestId=jude.pendingTranscriptRequestId;
	jude.pendingTranscriptRequestId=null;jude.transcriptReviewBinding=null;jude.transcriptReviewPending=false;jude.transcriptLanguage=null;
	$jude('transcript').value='';$jude('transcript-review').hidden=true;$jude('status').textContent='';syncJude();composer.focus();
  }
  function discardAssistantTranscript(){
	jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;jude.transcriptReviewBinding=null;jude.transcriptReviewPending=false;jude.transcriptLanguage=null;
	$jude('transcript').value='';$jude('transcript-review').hidden=true;$jude('status').textContent='';syncJude();
  }
  async function playAssistantSpeech(voiceToken=null) {
	const binding=jude.binding,context=jude.context,privateState=chat?.state(),privateReply=privateState?.capabilities?.reply_speech===true&&privateState.speechReady===true,privateKind=privateReply?privateState.speechKind:null;
	if(privateState?.scenePageActive===true||privateState?.scenePageLoading===true)return;
	const owned=Number.isSafeInteger(voiceToken)?{token:voiceToken,binding,context,privateReply,privateKind,player:new Audio(),url:null,onEnded:null,onError:null}:null;
	const manual=owned?null:{binding,player:new Audio(),onEnded:null,onError:null},audio=owned?.player||manual.player;
	if(Number.isSafeInteger(voiceToken)&&!voiceCurrent(voiceToken,binding))return;
	if(owned&&jude.voicePlayback||manual&&jude.manualPlayback)return;
	if(!jude.speech||jude.pendingTurn||jude.busy||jude.transcribing||jude.capture||!binding||(!privateReply&&!context)||jude.speechController||!audio.paused||stale(binding.generation)||state.library!==binding.library||state.profile?.account_id!==binding.account)return;
	if(privateReply&&privateState.speechReplyBytes>600){$jude('status').textContent=t('assistantReplyTooLong');if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceReview');return;}
	if(owned)jude.voicePlayback=owned;
	if(manual){jude.manualPlayback=manual;$jude('play').disabled=true;$jude('speech-stop').hidden=false;}
	let requestController=null,playback=null;
	const currentSpeech=()=>requestController!==null&&!requestController.signal.aborted&&assistantBindingCurrent(binding)&&
	  (owned?jude.voicePlayback===owned&&voiceCurrent(owned.token,binding):jude.manualPlayback===manual);
	const releaseManual=()=>{if(!manual||jude.manualPlayback!==manual)return;manual.player.removeEventListener('ended',manual.onEnded);manual.player.removeEventListener('error',manual.onError);manual.player.pause();manual.player.removeAttribute('src');manual.player.load();if(manual.url)URL.revokeObjectURL(manual.url);jude.manualPlayback=null;$jude('speech-stop').hidden=true;$jude('play').disabled=false;syncJude();};
	try {
	  // Manual playback gets a fresh synthesis receipt and player for every attempt.
	  if(privateReply||owned||manual){
		const controller=requestController=new AbortController();
		if(owned)owned.controller=controller;
		jude.speechController=controller;state.controllers.add(controller);syncJude();
		if(privateReply){
		  const blob=await chat.speakReply({signal:controller.signal});
		  if(!currentSpeech()||!chat.state().speechReady)throw new DOMException('Stale speech','AbortError');
		  const speechReceipt=jude.receipt?.operation==='speech'?jude.receipt:null;
		  if(owned)owned.receipt=speechReceipt;else jude.speechPlaybackReceipt=speechReceipt;
		  const url=URL.createObjectURL(blob);if(owned){owned.url=url;audio.src=url;}else{manual.url=url;audio.src=url;}
		}else{
		  const requestId=assistantRequestId();const receipt={id:requestId,operation:'speech',tracking:'unknown',status:null,binding:{...binding}};jude.receipt=receipt;showAssistantReceipt(receipt,'assistantReceiptUnknown');
		  const headers={'Accept':'audio/wav','Content-Type':'application/json','X-PhotoHouse-Request-Id':requestId};if(jude.turnRequestId)headers['X-PhotoHouse-Parent-Request-Id']=jude.turnRequestId;if(state.csrf)headers['X-CSRF-Token']=state.csrf;
		  const response=await fetch('/assistant/v1/speech',{method:'POST',headers,body:JSON.stringify({library_id:binding.library,context,language:state.language==='zh'?'zh':'en'}),credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
		  if(!currentSpeech())throw new DOMException('Stale request','AbortError');
		  recordAssistantResponse(response,receipt);
		  if(owned)owned.receipt=receipt;else jude.speechPlaybackReceipt=receipt;
		  if(!response.ok){const error=new Error('Speech request failed');error.status=response.status;throw error;}
		  if((response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase()!=='audio/wav')throw new Error('Invalid speech audio');
		  const blob=await response.blob();if(blob.size<44||blob.size>2*1024*1024)throw new Error('Invalid speech audio');
		  const signature=new Uint8Array(await blob.slice(0,12).arrayBuffer());
		  if(String.fromCharCode(...signature.slice(0,4))!=='RIFF'||String.fromCharCode(...signature.slice(8,12))!=='WAVE')throw new Error('Invalid speech audio');
		  if(!currentSpeech())throw new DOMException('Stale request','AbortError');
		  const url=URL.createObjectURL(blob);if(owned){owned.url=url;audio.src=url;}else{manual.url=url;audio.src=url;}
		}
		state.controllers.delete(controller);if(jude.speechController===controller)jude.speechController=null;
	  }
	  playback={receipt:owned?.receipt||jude.speechPlaybackReceipt||jude.receipt,binding:{...binding},requestId:(owned?.receipt||jude.speechPlaybackReceipt||jude.receipt)?.id,player:audio,started:false,outcomeSent:false,owner:owned||manual};
	  if(owned){owned.playback=playback;owned.onEnded=()=>{if(jude.voicePlayback!==owned||jude.activePlayback!==playback)return;reportAssistantPlaybackOutcome(playback,'completed');jude.activePlayback=null;jude.voicePlayback=null;owned.player.removeEventListener('ended',owned.onEnded);owned.player.removeEventListener('error',owned.onError);owned.player.pause();owned.player.removeAttribute('src');owned.player.load();if(owned.url)URL.revokeObjectURL(owned.url);const session=jude.voiceSession;if(session.generation===owned.token&&sameAssistantVoiceBinding(session.binding,owned.binding)&&session.phase==='speaking'&&voiceCurrent(owned.token,owned.binding)){if(owned.privateReply&&owned.privateKind==='unsupported')pauseAssistantVoice('assistantVoiceReview');else{session.phase='listening';syncJude();void captureAssistantVoice(owned.token,owned.binding);}}};
		owned.onError=()=>{if(jude.voicePlayback===owned&&jude.activePlayback===playback&&voiceCurrent(owned.token,owned.binding)){reportAssistantPlaybackOutcome(playback,'failed');pauseAssistantVoice('assistantVoiceError');}};
		audio.addEventListener('ended',owned.onEnded);audio.addEventListener('error',owned.onError);
	  }else{manual.playback=playback;manual.onEnded=()=>{if(jude.manualPlayback!==manual||jude.activePlayback!==playback)return;reportAssistantPlaybackOutcome(playback,'completed');jude.activePlayback=null;releaseManual();};manual.onError=()=>{if(jude.manualPlayback!==manual||jude.activePlayback!==playback)return;reportAssistantPlaybackOutcome(playback,'failed');jude.activePlayback=null;releaseManual();};audio.addEventListener('ended',manual.onEnded);audio.addEventListener('error',manual.onError);}
	  playback.started=true;jude.activePlayback=playback;
	  audio.playbackRate=privateState?.preferences?.voice_pace==='slow' ? 0.85 : 1;
	  if('preservesPitch' in audio)audio.preservesPitch=true;
	  await audio.play();
	  if(jude.activePlayback===playback&&(owned?jude.voicePlayback===owned&&voiceCurrent(owned.token,owned.binding):jude.manualPlayback===manual&&assistantBindingCurrent(binding))){
		playback.playConfirmed=true;syncJude();
	  }
	} catch(error) {
	  if(jude.activePlayback===playback){reportAssistantPlaybackOutcome(playback,'failed');jude.activePlayback=null;}
	  const manualAttemptCurrent=!manual||jude.manualPlayback===manual&&assistantBindingCurrent(binding);
	  if(manual)releaseManual();
	  if(!manualAttemptCurrent)return;
	  if(owned&&!voiceCurrent(owned.token,owned.binding))return;
	  if(error.name==='AbortError'){if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceError');return;}
	  if(jude.receipt?.operation==='speech'&&!jude.receipt.status)showAssistantReceipt(jude.receipt,jude.receipt.tracking==='disabled'?'assistantReceiptDisabled':'assistantReceiptUnknown');
	  $jude('status').textContent=error.status?t(assistantErrorKey(error)):t('assistantSpeechError');
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceError');
	} finally {if(requestController){state.controllers.delete(requestController);if(jude.speechController===requestController)jude.speechController=null;}syncJude();}
  }
  async function playAssistantMemoryOpening(memory,turn,epoch,ordinal,button,voiceToken=null,actionBound=false){
	const binding=jude.binding,valid=()=>{
	  const latest=chat?.state();
	  return !stale(epoch)&&!state.locked&&state.profile?.account_id===binding?.account&&state.library===binding?.library&&binding?.generation===epoch&&
		latest?.savedMemoryReadingReady===true&&latest.currentResult===turn&&turn?.kind==='memory_cards'&&turn.memory_cards?.[ordinal]===memory&&
		latest.activeThread?.revision===latest.revision&&latest.pendingTurn==null&&latest.pendingCreation==null&&
		(!actionBound||latest.savedMemoryActionsAvailable===true)&&
		(!Number.isSafeInteger(voiceToken)||voiceCurrent(voiceToken,binding));
	};
	if(!valid()||jude.busy||chatBusy)return;
	const previous=jude.memoryOpeningPlayback;
	if(previous?.ordinal===ordinal&&previous.phase==='preparing')return;
	if(previous?.ordinal===ordinal&&previous.phase==='playing'){stopAssistantSpeech(false);return;}
	if(Number.isSafeInteger(voiceToken)){
	  if(!voiceCurrent(voiceToken,binding))return;
	  jude.voiceSession.phase='speaking';syncJude();
	}else if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	stopAssistantSpeech(false);
	if(!valid())return;
	const operation={ordinal,phase:'preparing',turn,memory,binding:{...binding},button,player:new Audio(),url:null,onEnded:null,onError:null,playback:null,voiceToken,actionBound};
	const controller=new AbortController();jude.speechController=controller;state.controllers.add(controller);jude.memoryOpeningPlayback=operation;
	$jude('speech-stop').hidden=false;syncMemoryOpeningControls();syncJude();
	const release=()=>{
	  operation.player.removeEventListener('ended',operation.onEnded);operation.player.removeEventListener('error',operation.onError);
	  const ownsOperation=jude.memoryOpeningPlayback===operation||jude.manualPlayback===operation;
	  const ownsPlayback=operation.playback!==null&&jude.activePlayback===operation.playback;
	  if(ownsOperation||ownsPlayback){operation.player.pause();operation.player.removeAttribute('src');operation.player.load();}
	  if(operation.url)URL.revokeObjectURL(operation.url);
	  if(ownsPlayback)jude.activePlayback=null;
	  if(jude.manualPlayback===operation)jude.manualPlayback=null;
	  if(jude.memoryOpeningPlayback===operation)jude.memoryOpeningPlayback=null;
	  const ownsStopControl=ownsOperation||ownsPlayback||jude.speechController===controller;
	  if(ownsStopControl)$jude('speech-stop').hidden=true;
	  if(jude.speechController===controller)jude.speechController=null;
	  state.controllers.delete(controller);syncMemoryOpeningControls();syncJude();
	};
	jude.manualPlayback=operation;
	try{
	  if(jude.captureStarting||jude.capture||jude.captureAttempt){
		await finishAssistantCapture(false);
		if(controller.signal.aborted||jude.memoryOpeningPlayback!==operation||!valid()||jude.captureStarting||jude.capture||jude.captureAttempt)throw new DOMException('Stale opening capture','AbortError');
	  }
	  const blob=await chat.speakMemoryOpening(ordinal,{signal:controller.signal});
	  if(controller.signal.aborted||jude.memoryOpeningPlayback!==operation||!valid()||chat.state().openingMemorySpeechOrdinal!==null)throw new DOMException('Stale opening','AbortError');
	  const receipt=jude.receipt?.operation==='speech'?jude.receipt:null;
	  jude.speechPlaybackReceipt=receipt;operation.url=URL.createObjectURL(blob);operation.player.src=operation.url;
	  operation.playback={receipt,binding:{...binding},requestId:receipt?.id,player:operation.player,started:false,outcomeSent:false,owner:operation};
	  operation.onEnded=()=>{if(jude.memoryOpeningPlayback!==operation||jude.activePlayback!==operation.playback)return;reportAssistantPlaybackOutcome(operation.playback,'completed');operation.playback.started=false;release();if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)){const session=jude.voiceSession;if(session.phase==='speaking'){session.phase='listening';syncJude();void captureAssistantVoice(voiceToken,binding);}}};
	  operation.onError=()=>{if(jude.memoryOpeningPlayback!==operation||jude.activePlayback!==operation.playback)return;reportAssistantPlaybackOutcome(operation.playback,'failed');jude.activePlayback=null;release();if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceError');};
	  operation.player.addEventListener('ended',operation.onEnded);operation.player.addEventListener('error',operation.onError);
	  jude.activePlayback=operation.playback;
	  syncMemoryOpeningControls();syncJude();await operation.player.play();
	  if(controller.signal.aborted||jude.memoryOpeningPlayback!==operation||jude.activePlayback!==operation.playback||!valid())throw new DOMException('Stale opening playback','AbortError');
	  operation.phase='playing';operation.playback.started=true;operation.playback.playConfirmed=true;
	  if(jude.speechController===controller)jude.speechController=null;state.controllers.delete(controller);
	  syncMemoryOpeningControls();syncJude();
	}catch(error){
	  if(operation.playback&&jude.activePlayback===operation.playback){reportAssistantPlaybackOutcome(operation.playback,'failed');jude.activePlayback=null;}
	  const current=jude.memoryOpeningPlayback===operation;
	  release();
	  if(current&&error?.name!=='AbortError'&&valid())$jude('status').textContent=t(error.status?assistantErrorKey(error):'assistantMemoryOpeningUnavailable');
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)&&error?.name!=='AbortError')pauseAssistantVoice('assistantVoiceReview');
	}finally{if(jude.speechController===controller)jude.speechController=null;state.controllers.delete(controller);syncJude();}
  }
  async function playAssistantMemorySegment(memory,turn,epoch,ordinal,button,segment=0,expectedSegmentCount=null,voiceToken=null){
	const voiceAnchor=Number.isSafeInteger(voiceToken)?jude.voiceReading:null;
	const refuseVoice=()=>{if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken))pauseAssistantVoice('assistantVoiceReadingUnavailable');};
	const binding=jude.binding,valid=()=>{
	  const latest=chat?.state();
	  return !stale(epoch)&&!state.locked&&state.profile?.account_id===binding?.account&&state.library===binding?.library&&binding?.generation===epoch&&
		latest?.savedMemorySegmentReadingReady===true&&latest.currentResult===turn&&turn?.kind==='memory_cards'&&turn.memory_cards?.[ordinal]===memory&&
		latest.activeThread?.revision===latest.revision&&latest.pendingTurn==null&&latest.pendingCreation==null&&
		(Number.isSafeInteger(voiceToken)?voiceMemorySourceCurrent(voiceAnchor,latest)&&jude.voiceSession.phase==='speaking':jude.voiceSession.phase==='idle');
	};
	if(!valid()||jude.busy||chatBusy||jude.captureStarting||jude.capture||jude.captureAttempt){refuseVoice();return;}
	const previous=jude.memorySegmentPlayback;
	if(previous?.ordinal===ordinal&&previous.turn===turn&&['preparing','playing'].includes(previous.phase)){refuseVoice();return;}
	if(Number.isSafeInteger(voiceToken)){
	  if(!voiceMemorySourceCurrent(voiceAnchor)||!completedMemorySegment(previous)||segment!==previous.segment+1||expectedSegmentCount!==previous.segmentCount){refuseVoice();return;}
	  // The previous player is already released. Retain only its source-bound
	  // anchor; do not invoke general Stop, which revokes microphone consent.
	  jude.memorySegmentPlayback=null;
	}else stopAssistantSpeech(false);
	const snapshot=chat.state();
	const operation={ordinal,segment,segmentCount:expectedSegmentCount,phase:'preparing',turn,card:memory,binding:{...binding},
	  threadId:snapshot.activeThread.thread_id,revision:snapshot.revision,button,player:new Audio(),url:null,onEnded:null,onError:null,playback:null,playConfirmed:false};
	const controller=new AbortController();jude.speechController=controller;state.controllers.add(controller);jude.memorySegmentPlayback=operation;
	if(voiceAnchor)voiceAnchor.operation=operation;
	$jude('speech-stop').hidden=false;syncMemorySegmentControls();syncJude();
	const release=({preserveProgress=false}={})=>{
	  operation.player.removeEventListener('ended',operation.onEnded);operation.player.removeEventListener('error',operation.onError);
	  const ownsOperation=jude.memorySegmentPlayback===operation||jude.manualPlayback===operation;
	  const ownsPlayback=operation.playback!==null&&jude.activePlayback===operation.playback;
	  if(ownsOperation||ownsPlayback){operation.player.pause();operation.player.removeAttribute('src');operation.player.load();}
	  if(operation.url)URL.revokeObjectURL(operation.url);
	  if(ownsPlayback)jude.activePlayback=null;
	  if(jude.manualPlayback===operation)jude.manualPlayback=null;
	  const ownsStopControl=ownsOperation||ownsPlayback||jude.speechController===controller;
	  if(ownsStopControl)$jude('speech-stop').hidden=true;
	  if(jude.speechController===controller)jude.speechController=null;
	  state.controllers.delete(controller);
	  if(!preserveProgress&&jude.memorySegmentPlayback===operation)jude.memorySegmentPlayback=null;
	  syncMemorySegmentControls();syncJude();
	};
	jude.manualPlayback=operation;
	try{
	  const result=await chat.speakMemorySegment(ordinal,segment,{signal:controller.signal,expectedSegmentCount});
	  if(controller.signal.aborted||jude.memorySegmentPlayback!==operation||!valid())throw new DOMException('Stale saved-memory segment','AbortError');
	  operation.segmentCount=result.segmentCount;
	  const receipt=jude.receipt?.operation==='speech'?jude.receipt:null;
	  jude.speechPlaybackReceipt=receipt;operation.url=URL.createObjectURL(result.audio);operation.player.src=operation.url;
	  operation.playback={receipt,binding:{...binding},requestId:receipt?.id,player:operation.player,started:false,outcomeSent:false,owner:operation};
	  operation.onEnded=()=>{
		if(jude.memorySegmentPlayback!==operation||jude.activePlayback!==operation.playback||!operation.playConfirmed)return;
		if(!valid()){operation.phase='cancelled';release();if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceReadingUnavailable');return;}
		reportAssistantPlaybackOutcome(operation.playback,'completed');operation.playback.started=false;operation.phase='complete';release({preserveProgress:true});
		if(Number.isSafeInteger(voiceToken)&&voiceMemorySourceCurrent(voiceAnchor)){
		  if(operation.segment+1>=operation.segmentCount)pauseAssistantVoice('assistantVoiceReadingFinished');
		  else{jude.voiceSession.phase='listening';syncJude();void captureAssistantVoice(voiceToken,binding);}
		}
	  };
	  operation.onError=()=>{
		if(jude.memorySegmentPlayback!==operation||jude.activePlayback!==operation.playback)return;
		reportAssistantPlaybackOutcome(operation.playback,'failed');jude.activePlayback=null;release();if(valid())$jude('status').textContent=t('assistantMemorySegmentUnavailable');
		if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceReadingUnavailable');
	  };
	  operation.player.addEventListener('ended',operation.onEnded);operation.player.addEventListener('error',operation.onError);
	  jude.activePlayback=operation.playback;syncMemorySegmentControls();syncJude();await operation.player.play();
	  if(controller.signal.aborted||jude.memorySegmentPlayback!==operation||jude.activePlayback!==operation.playback||!valid())throw new DOMException('Stale saved-memory playback','AbortError');
	  operation.phase='playing';operation.playback.started=true;operation.playback.playConfirmed=true;operation.playConfirmed=true;
	  if(jude.speechController===controller)jude.speechController=null;state.controllers.delete(controller);syncMemorySegmentControls();syncJude();
	}catch(error){
	  if(operation.playback&&jude.activePlayback===operation.playback){reportAssistantPlaybackOutcome(operation.playback,'failed');jude.activePlayback=null;}
	  const current=jude.memorySegmentPlayback===operation;release();if(current&&error?.name!=='AbortError'&&valid())$jude('status').textContent=t('assistantMemorySegmentUnavailable');
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceReadingUnavailable');
	}finally{if(jude.speechController===controller)jude.speechController=null;state.controllers.delete(controller);syncJude();}
  }
  async function startAssistantCapture() {
	if(assistantRestoreGate||chat?.state().scenePageActive||chat?.state().scenePageLoading||chat?.state().resultPageActive||chat?.state().resultPageLoading||!jude.transcribe||jude.pendingTurn||assistantRecoveryPending()||jude.transcriptReviewPending||jude.captureStarting||jude.capture||annotationState.capture||jude.transcribing||jude.busy||state.locked||!state.profile||!state.library)return;
	stopMemoryOpeningBeforeCapture();
	let settleAttempt;
	const binding={library:String(state.library),account:String(state.profile.account_id),generation:state.generation},attempt={binding,completed:false,manual:true,controller:new AbortController(),done:new Promise(resolve=>{settleAttempt=resolve;})};
	jude.captureAttempt=attempt;
	jude.transcriptRequestId=null;jude.pendingTranscriptRequestId=null;jude.transcriptReviewBinding=null;jude.transcriptReviewPending=false;jude.transcriptLanguage=null;jude.turnRequestId=null;jude.turnReceipt=null;jude.receipt=null;$jude('transcript').value='';$jude('transcript-review').hidden=true;$jude('receipt').hidden=true;$jude('receipt-id').value='';$jude('receipt-status').textContent='';
	jude.captureStarting=true;jude.releaseRequested=false;jude.cancelRequested=false;$jude('status').textContent=t('assistantCaptureStarting');syncJude();
	try {
	  const capture=await annotationCapture((file,finishedCapture)=>{
		if(!currentAssistantCapture(attempt)){void finishedCapture.stop(false);return;}
		attempt.completed=true;
		if(jude.capture===finishedCapture)jude.capture=null;
		if(annotationState.capture===finishedCapture)annotationState.capture=null;
		$jude('mic').setAttribute('aria-pressed','false');$jude('stop').hidden=true;$jude('recording-cancel').hidden=true;
		void transcribeAssistantRecording(file,binding,null,attempt.focusRecovery);
		if(!jude.captureStarting&&jude.captureAttempt===attempt)jude.captureAttempt=null;
	  },30,{isCurrent:()=>currentAssistantCapture(attempt),signal:attempt.controller.signal});
	  if(!currentAssistantCapture(attempt)){void capture.stop(false);return;}
	  if(capture.stopped)return;
	  jude.capture=capture;annotationState.capture=capture;$jude('mic').setAttribute('aria-pressed','true');$jude('stop').hidden=false;$jude('recording-cancel').hidden=false;$jude('status').textContent=t('assistantRecording');
	  if(jude.cancelRequested)finishAssistantCapture(false);else if(jude.releaseRequested)finishAssistantCapture(true);
	} catch(error) {if(currentAssistantCapture(attempt)&&error.name!=='AbortError')$jude('status').textContent=t('assistantCaptureError');}
	finally {if(currentAssistantCapture(attempt)){jude.captureStarting=false;if(!jude.capture||attempt.completed)jude.captureAttempt=null;syncJude();}settleAttempt();}
  }
  function finishAssistantCapture(keep) {
	if(!jude.capture){const attempt=jude.captureAttempt;if(jude.captureStarting||attempt){jude.releaseRequested=keep;jude.cancelRequested=!keep;attempt?.controller?.abort();$jude('status').textContent=t(keep?'assistantCaptureNotStarted':'assistantCancelled');syncJude();return attempt?.done||Promise.resolve();}return Promise.resolve();}
	const capture=jude.capture,attempt=jude.captureAttempt;
	if(keep&&document.activeElement===$jude('stop'))attempt.focusRecovery={focusRevision:assistantFocusRevision};
	$jude('mic').setAttribute('aria-pressed','false');$jude('stop').hidden=true;$jude('recording-cancel').hidden=true;
	if(!keep)$jude('status').textContent=t('assistantCancelled');
	// A device loss detected by Done pauses synchronously. Let Pause release
	// this exact shared microphone reservation before rendering Resume.
	const stopped=capture.stop(keep);
	if(jude.capture===capture)jude.capture=null;
	if(!keep&&jude.captureAttempt===attempt)jude.captureAttempt=null;
	syncJude();
	return stopped;
  }
  function assistantTrailScroller(list){
	const workspace=$jude('workspace-content');
	return $jude('workspace-dialog').open&&workspace.contains(list)?workspace:list;
  }
  function assistantTrailAtTail(list){
	const scroller=assistantTrailScroller(list);
	if(scroller===list)return list.scrollHeight-list.clientHeight-list.scrollTop<=2;
	const bounds=scroller.getBoundingClientRect(),tail=list.getBoundingClientRect();
	// The pick and story controls can extend well below the current reply.
	const pending=list.lastElementChild;
	// Removing the previous strip can pull the pending bubble entirely
	// above the pane. Continue following it unless the reader scrolled
	// up into earlier messages while waiting for the reply.
	if(pending?.dataset.assistantTurnId==='voice-pending')
	  return pending.getBoundingClientRect().top<bounds.bottom;
	const preview=list.lastElementChild?.querySelector('#assistant-results .assistant-thumbnail-open');
	if(preview&&tail.bottom>bounds.top&&preview.getBoundingClientRect().top<bounds.bottom)return true;
	return tail.bottom>bounds.top&&tail.bottom<=bounds.bottom+2;
  }
  function captureAssistantTrailPosition(list){
	const scroller=assistantTrailScroller(list),bounds=scroller.getBoundingClientRect();
	return {scrollerId:scroller.id,scrollTop:scroller.scrollTop,entries:[...list.children].map(item=>({id:item.dataset.assistantTurnId,offset:item.getBoundingClientRect().top-bounds.top,
	  visible:item.getBoundingClientRect().bottom>bounds.top&&item.getBoundingClientRect().top<bounds.bottom})).filter(item=>item.visible)};
  }
  function restoreAssistantTrailPosition(list,positions){
	const scroller=assistantTrailScroller(list),saved=Array.isArray(positions)?{scrollerId:list.id,scrollTop:0,entries:positions}:positions;
	if(!saved||saved.scrollerId!==scroller.id)return;
	for(const position of saved.entries){
	  const item=[...list.children].find(entry=>entry.dataset.assistantTurnId===position.id);
	  if(!item)continue;
	  const bounds=scroller.getBoundingClientRect(),offset=item.getBoundingClientRect().top-bounds.top;
	  scroller.scrollTop+=offset-position.offset;return;
	}
	scroller.scrollTop=saved.entries.length?0:saved.scrollTop;
  }
  function revealAssistantPreview(scroller,thumbnail){
	const bounds=scroller.getBoundingClientRect(),image=thumbnail.getBoundingClientRect();
	const pages=$jude('result-pages');
	const top=pages.hidden?image.top:pages.getBoundingClientRect().top;
	// Keep the range beside the first preview whenever both fit. With large
	// type or a very short viewport, give the preview the available space.
	const start=image.bottom-top+16<=bounds.height?top:image.top;
	const available=start-bounds.top-Math.max(0,Math.min(8,bounds.height-image.height));
	const offset=Math.min(available,Math.max(0,image.bottom-bounds.bottom+8));
	if(offset)scroller.scrollTop+=offset;
  }
  function trackAssistantReflow(){
	const pane=$jude('workspace-content'),list=$jude('turn-trail-list');
	let previous=null;
	// Keep geometry only. Weak keys let a replaced thread, page or pending
	// turn disappear without carrying an old reply into its replacement.
	const observer=new ResizeObserver(()=>{
	  const saved=previous;
	  previous=null;
	  if(!$jude('workspace-dialog').open||!pane.contains(list)||!list.offsetHeight)return;
	  const width=pane.clientWidth,height=pane.clientHeight,flow=list.offsetWidth;
	  const preview=list.lastElementChild?.querySelector('#assistant-results .assistant-result:not([hidden]) .assistant-thumbnail-open');
	  const paragraphs=list.querySelectorAll(':scope > li > .assistant-turn-trail-text');
	  const boxes=new WeakMap(),origin=pane.getBoundingClientRect().top-pane.scrollTop;
	  function measure(node){
		const box=node.getBoundingClientRect();
		boxes.set(node,{top:box.top-origin,height:box.height});
	  }
	  if(preview)measure(preview);
	  paragraphs.forEach(measure);
	  const resized=saved&&(width!==saved.width||height!==saved.height||flow!==saved.flow);
	  const focus=document.activeElement,strip=$jude('results');
	  const focusedTile=focus?.matches('.assistant-thumbnail-open')&&strip.contains(focus);
	  if(resized&&height&&!document.hidden&&!state.locked&&
		  (!pane.contains(focus)||focus===pane||focus===list||focus===strip||focusedTile)){
		const before=node=>saved.boxes.get(node);
		const visible=node=>{
		  const box=before(node);
		  if(!box||!box.height)return false;
		  const y=box.top-saved.scroll;
		  return Math.min(y+box.height,saved.height)-Math.max(y,0)>=Math.min(box.height,saved.height)/2;
		};
		if(preview&&visible(preview)&&!jude.turnTrailHasNewer){
		  revealAssistantPreview(pane,focusedTile?focus:preview);
		  if(focusedTile){
			const row=strip.getBoundingClientRect(),tile=focus.getBoundingClientRect();
			if(tile.left<row.left||tile.right>row.right)strip.scrollLeft+=tile.left-row.left-6;
		  }
		}else{
		  // A reader who scrolled away from the results keeps the same
		  // message. Preserve their progress even inside a long paragraph.
		  for(const text of paragraphs){
			if(!visible(text))continue;
			const old=before(text),current=boxes.get(text),offset=old.top-saved.scroll;
			pane.scrollTop=current.top-(offset<0?offset*current.height/old.height:offset);
			break;
		  }
		}
	  }
	  previous={width,height,flow,boxes,scroll:pane.scrollTop};
	});
	// Scroll anchoring may fire before the resize callback. Only remember a
	// scroll within the measured viewport, without walking history on scroll.
	pane.addEventListener('scroll',()=>{
	  if(previous&&pane.clientWidth===previous.width&&pane.clientHeight===previous.height&&list.offsetWidth===previous.flow)
		previous.scroll=pane.scrollTop;
	},{passive:true});
	observer.observe(pane);
	observer.observe(list);
  }
  function revealAssistantTrailTail(list,{explicit=false}={}){
	const scroller=assistantTrailScroller(list);
	if(scroller===list){list.scrollTop=list.scrollHeight;return;}
	const latest=list.lastElementChild,preview=latest?.querySelector('#assistant-results .assistant-thumbnail-open');
	if(preview){
	  // Trimming old exchanges or replacing a tall result block can leave
	  // the new preview above the pane. Follow in either direction. Keep the
	  // question and reply with it when they fit, ahead of the pick controls.
	  const bounds=scroller.getBoundingClientRect(),image=preview.getBoundingClientRect();
	  const pages=$jude('result-pages'),first=pages.hidden?image:pages.getBoundingClientRect();
	  const end=list.getBoundingClientRect().bottom;
	  // Outside a call, preserve the end of the row and its actions when
	  // they can fit alongside the preview. Explicit jumps do the same.
	  if((explicit||jude.voiceSession.phase==='idle')&&end-first.top+16<=bounds.height){
		scroller.scrollTop+=Math.min(first.top-bounds.top-8,Math.max(0,end-bounds.bottom+8));
		return;
	  }
	  const reply=latest.querySelector('.assistant-turn-trail-text:last-of-type');
	  const start=[latest,reply].find(node=>node&&image.bottom-node.getBoundingClientRect().top+16<=bounds.height);
	  if(!start)return revealAssistantPreview(scroller,preview);
	  const top=start.getBoundingClientRect().top-bounds.top-8;
	  const bottom=image.bottom-bounds.bottom+8;
	  scroller.scrollTop+=Math.min(top,Math.max(0,bottom));
	  return;
	}
	const distance=list.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom+8;
	// Change only the owned pane; scrollIntoView could scroll the page or move
	// the sticky voice controls. A short row can show all of its actions.
	if(explicit||distance>0)scroller.scrollTop+=distance;
  }
  function updateAssistantTrailLatest(){
	const button=$jude('turn-trail-latest');
	if(button)button.hidden=!jude.turnTrailHasNewer||jude.turnTrail.length===0;
  }
  let assistantStripFrame=0;
  function scheduleAssistantStripControls(){
	if(assistantStripFrame)return;
	assistantStripFrame=requestAnimationFrame(()=>{
	  assistantStripFrame=0;
	  const strip=$jude('results'),back=$jude('strip-back'),forward=$jude('strip-forward');
	  const limit=strip.scrollWidth-strip.clientWidth;
	  const canScroll=strip.classList.contains('assistant-results--strip')&&strip.clientWidth>0&&limit>1;
	  back.disabled=!canScroll||strip.scrollLeft<=1;
	  forward.disabled=!canScroll||strip.scrollLeft>=limit-1;
	  $jude('strip-controls').hidden=!canScroll;
	  if(canScroll&&(document.activeElement===back&&back.disabled||document.activeElement===forward&&forward.disabled)){
		strip.focus({preventScroll:true});
	  }
	});
  }
  function scrollAssistantStrip(direction){
	const strip=$jude('results');
	const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
	strip.scrollBy({left:direction*Math.max(1,Math.floor(strip.clientWidth*.8)),behavior});
  }
  // Both entry points address one authorized result set. Never reconstruct
  // thumbnails or keep a previous thread's node or response in a click handler.
  function assistantStripExchange(snapshot,forPicks=false){
	const root=$jude('results');
	const latest=jude.turnTrail.at(-1),result=snapshot?.currentResult,rendered=root.__assistantRenderedTurn;
	const currentCards=rendered===result||(rendered?.result_page===true&&rendered.items===snapshot?.resultPageResult?.items);
	const privateReply=root.__assistantRenderedOwner==='private'&&currentCards&&
	  latest?.threadId&&latest.threadId===snapshot?.activeThread?.thread_id&&
	  latest.revision===snapshot.revision&&latest.revision===snapshot.activeThread.revision;
	const legacyReply=root.__assistantRenderedOwner==='legacy'&&Number.isSafeInteger(root.__assistantRenderedTrailId)&&
	  latest?.id===root.__assistantRenderedTrailId;
	// A fresh, server-authorized open returns the same checked cards. Keep
	// them with the reply even when the viewer takes focus immediately.
	const hasResults=rendered?.kind==='results'||(privateReply&&rendered?.kind==='open'&&rendered.effect?.type==='open_asset');
	// A zero-match reply can own earlier picks, but it has no current
	// thumbnails. Only a pick action can use that reply as its anchor.
	const picked=forPicks&&privateReply&&rendered?.total===0&&snapshot.storySelection.length;
	return !snapshot?.locked&&assistantBindingCurrent(jude.binding)&&hasResults&&
	  rendered.version!==4&&(root.childElementCount||picked)&&root.__assistantRenderedEpoch===state.generation&&
	  (privateReply||legacyReply)?latest:null;
  }
  // Keep people, places and private text in the detailed section. Only
  // summarize filters from this reply, never the date of a displayed item.
  function assistantFullMonth(range){
	const {from,to}=range||{};
	if(!from||!to||!from.endsWith('-01')||from.slice(0,7)!==to.slice(0,7))return null;
	const end=new Date(to+'T00:00:00Z');
	return end.getUTCDate()>=28&&new Date(+end+86400000).getUTCDate()===1?from.slice(0,7):null;
  }
  function assistantMonthLabel(month){
	return new Date(month+'-01T00:00:00Z').toLocaleDateString(state.language==='zh'?'zh-CN':'en',
	  {timeZone:'UTC',month:'short',year:'numeric'});
  }
  function assistantFilterPreview(filters){
	const parts=[t('assistantFilterJump')];
	const {from,to}=filters.date||{};
	if(from&&to){
	  const month=assistantFullMonth(filters.date);
	  if(from===to)parts.push(from);
	  else if(month)parts.push(assistantMonthLabel(month));
	  else if(from.endsWith('-01-01')&&to===from.slice(0,4)+'-12-31')parts.push(from.slice(0,4));
	}
	if(filters.media?.length===1)parts.push(t(filters.media[0]==='image'?'photo':filters.media[0]==='video'?'video':'other'));
	return parts.join(' · ');
  }
  function canReviewAssistantPicks(snapshot){
	return snapshot?.storySelectionReady===true&&!assistantStoryHandoff&&!jude.voiceReading&&
	  !assistantRestoreGate&&!assistantNeedsRestore&&!state.locked&&!document.hidden&&
	  $jude('workspace-dialog').open&&!$jude('story-selection').hidden&&
	  !!(boundAssistantResultPage(snapshot)||boundAssistantFirstPage(snapshot,{forPicks:true}));
  }
  function renderPickDetails(items,pick=null){
	const node=$jude('picks-dates');
	node.replaceChildren();
	const zh=state.language==='zh';
	function dateLabel(day){
	  const time=el('time');
	  time.dateTime=day;time.textContent=day;return time;
	}
	const list=$jude('story-selected-list');
	list.style.maxHeight='';
	list.querySelector('[aria-current]')?.removeAttribute('aria-current');
	if(pick?.duration&&pick.all){
	  const summary=window.PhotoHousePrivateAssistant.selectionVideoTime(items,pick.compare);
	  if(!summary)return;
	  const {videos,missing,time,positions}=summary;
	  if(!videos)node.textContent=zh?'没有选中视频':'No videos selected';
	  else if(!time)node.textContent=zh?'已选视频时长未知':'No video lengths recorded';
	  else if(positions){
		const [n]=positions,tie=positions.length>1;
		if(!tie){
		  const row=list.children[n-1];
		  if(row?.querySelector('[data-asset-id]')?.dataset.assetId!==items[n-1].id)return;
		  row.setAttribute('aria-current','true');
		}
		const longest=pick.compare==='longest';
		const label=zh?(videos===1?'唯一的视频':(tie?'并列':'')+(longest?'最长':'最短')):
		  videos===1?'Only video':(longest?'Longest':'Shortest')+(tie?' (tie)':'');
		const numbers=zh?'已选第 '+positions.join('、')+' 项':(tie?'Picks ':'Pick ')+positions.join(', ');
		node.textContent=(missing?(zh?'仅比较已知时长 · ':'Recorded lengths only · '):'')+
		  label+' · '+numbers+' · '+time+(missing?(zh?' · '+missing+' 段时长未知':' · '+missing+' unknown'):'');
	  }
	  else if(missing)node.textContent=zh?'已知时长 '+time+' · '+missing+' 段时长未知':
		'Known length '+time+' · '+missing+' with no recorded length';
	  else node.textContent=zh?'已选视频总时长 '+time:'Total video length '+time;
	  return;
	}
	if(pick&&items.length){
	  const n=pick.number==='last'?items.length:pick.number;
	  const item=items[n-1],row=list.children[n-1];
	  if(!item){
		node.textContent=zh?'目前只选了 '+items.length+' 项。':
		  items.length===1?'You have one pick.':'You have only '+items.length+' picks.';
		return;
	  }
	  if(row?.querySelector('[data-asset-id]')?.dataset.assetId!==item.id)return;
	  row.setAttribute('aria-current','true');
	  const photo=item.kind==='image',name=t(photo?'photo':'video');
	  if(pick.kind&&pick.kind!==item.kind){
		node.textContent=zh?'已选第 '+n+' 项是'+name+'，请按勾选顺序指定编号。':
		  'Pick '+n+' is a '+(photo?'photo':'video')+'. Use the number in your selection.';
		return;
	  }
	  if(pick.duration){
		const clock=window.PhotoHousePrivateAssistant.resultVideoTime(item);
		if(photo)node.textContent=zh?'已选第 '+n+' 项是照片，没有视频时长。':'Pick '+n+' is a photo.';
		else node.textContent=(zh?'已选第 '+n+' 项':'Pick '+n)+' · '+name+' · '+(clock||(zh?'时长未知':'Length unknown'));
		return;
	  }
	  const day=window.PhotoHousePrivateAssistant.selectionDates([item]).first;
	  node.append((zh?'已选第 '+n+' 项':'Pick '+n)+' · '+name+' · ',day?dateLabel(day):zh?'日期未知':'Date unknown');
	  return;
	}
	const dates=window.PhotoHousePrivateAssistant?.selectionDates?.(items);
	if(!dates)return;
	const {first,last,missing}=dates;
	if(!first){node.textContent=zh?'没有可用的拍摄日期':'No recorded dates';return;}
	node.append(zh?'拍摄日期 ':first===last?'Recorded on ':'Recorded dates ',dateLabel(first));
	if(first!==last)node.append(zh?' 至 ':' to ',dateLabel(last));
	if(missing)node.append(zh?' · '+missing+' 项日期未知':' · '+missing+' undated');
  }
  function reviewStoryPicks(snapshot,text){
	if(!snapshot.storySelection.length){$jude('status').textContent=t('assistantPickFirst');return;}
	chat.reviewStory(text);
	assistantStoryNotice='assistantStoryReviewHint';
	syncJude();
	revealAssistantPicks(snapshot,false);
	const button=$jude('shape-story');
	button.focus({preventScroll:true});
	button.scrollIntoView({block:'end',behavior:'instant'});
  }
  function revealAssistantPicks(snapshot,focus,pick=null){
	const details=$jude('story-selected'),list=$jude('story-selected-list');
	if(snapshot.storySelection.length){
	  details.open=true;
	  renderPickDetails(snapshot.storySelection,pick);
	}
	const target=snapshot.storySelection.length?details.querySelector('summary'):$jude('story-selection-count');
	if(focus)target.focus({preventScroll:true});
	target.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
	const row=list.querySelector('li[aria-current]');
	if(!row){list.scrollTop=0;return;}
	// At large text sizes the composer can hide the end of the inner list.
	// If space is tight, show a complete row instead of leaving another
	// pick's move/remove buttons next to this answer without its label.
	const panel=$jude('workspace-content'),top=list.getBoundingClientRect().top;
	if(panel.contains(list)){
	  const room=Math.floor(panel.getBoundingClientRect().bottom-top)-6;
	  if(room<list.clientHeight)list.style.maxHeight=(row.offsetHeight+1)+'px';
	}
	list.scrollTop+=row.getBoundingClientRect().top-top;
  }
  function syncAssistantStripJump(snapshot){
	const workspace=$jude('workspace-dialog').open;
	const current=!state.locked&&!jude.busy&&!chatBusy&&
	  !jude.pendingTurn&&!snapshot?.pendingTurn&&!snapshot?.pendingCreation&&!snapshot?.resultPageLoading&&
	  jude.voicePendingText===null&&!!assistantStripExchange(snapshot)&&
	  !!$jude('results').querySelector('.assistant-result:not([hidden]) .assistant-thumbnail-open');
	const jump=$jude('filter-jump');
	const canInspect=workspace&&current&&!$jude('search-summary').hidden;
	jump.hidden=$jude('filter-return').hidden=!canInspect;
	const label=canInspect?assistantFilterPreview($jude('results').__assistantRenderedTurn.filters):'';
	if(jump.textContent!==label)jump.textContent=label;
	const next=$jude('date-followup'),question=canInspect?assistantDateFollowup(snapshot):null;
	next.hidden=!question;
	if(next.textContent!==(question?.label||''))next.textContent=question?.label||'';
	const picks=$jude('picks-jump'),show=current&&canReviewAssistantPicks(snapshot)&&snapshot.storySelection.length>0;
	picks.hidden=$jude('picks-return').hidden=!show;
	const count=show?t('assistantPicksJump').replace('{count}',String(snapshot.storySelection.length)):'';
	if(picks.textContent!==count)picks.textContent=count;
	$jude('show-thumbnails').hidden=workspace||!current;
	return !workspace&&current;
  }
  function navigateAssistantFilters(toFilters){
	syncAssistantStripJump(chat?.state());
	if($jude('filter-jump').hidden)return;
	const target=$(toFilters?'assistant-search-summary-title':'assistant-results');
	target.focus({preventScroll:true});
	target.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
  }
  function revealAssistantStrip(){
	if(!syncAssistantStripJump(chat?.state()))return;
	const strip=$jude('results');
	strip.focus({preventScroll:true});
	strip.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
  }
  function placeAssistantResults(snapshot=chat?.state(),{revealThumbnails=false}={}){
	const block=$jude('result-block'),root=$jude('results'),home=$jude('result-home'),controls=$jude('strip-tools');
	let target=home;
	const latest=assistantStripExchange(snapshot);
	if($jude('workspace-dialog').open&&latest){
	  const list=$jude('turn-trail-list');
	  target=Array.from(list.children).find(entry=>entry.dataset.assistantTurnId===String(latest.id))||home;
	}
	if(block.parentElement!==target){
	  const focused=block.contains(document.activeElement)?document.activeElement:null;
	  const scrollLeft=root.scrollLeft;
	  if(target===home)block.append(root,controls);
	  else block.prepend(root,controls);
	  target.append(block);
	  root.scrollLeft=scrollLeft;
	  focused?.focus({preventScroll:true});
	}
	// Keep the page numbers between the initial spoken summary and the
	// current thumbnails. The return action stays below the strip.
	const pages=$jude('result-pages');
	if(target!==home&&!pages.hidden&&block.firstElementChild!==pages)block.prepend(pages);
	if(revealThumbnails&&target!==home&&!jude.turnTrailHasNewer){
	  const thumbnail=root.querySelector('.assistant-thumbnail-open');
	  if(thumbnail)revealAssistantPreview(assistantTrailScroller($jude('turn-trail-list')),thumbnail);
	}
	syncAssistantStripJump(snapshot);
	scheduleAssistantStripControls();
  }
  function privateAssistantTrail(detail){
	return detail.exchanges.map(exchange=>({id:exchange.exchange_id,question:exchange.input_text,reply:exchange.reply,
	  threadId:detail.thread.thread_id,revision:exchange.revision}));
  }
  function renderAssistantTrail({followLatest=false,position=null}={}){
	const section=$jude('turn-trail'),list=$jude('turn-trail-list');
	if(!section||!list)return;
	const previousPosition=position||captureAssistantTrailPosition(list);
	list.tabIndex=0;list.setAttribute('aria-labelledby','assistant-turn-trail-title');
	if(list.dataset.keyboardScrollBound!=='true'){
	  list.dataset.keyboardScrollBound='true';
	  const observe=event=>{if(event.currentTarget===assistantTrailScroller(list)&&jude.turnTrailHasNewer&&assistantTrailAtTail(list)){jude.turnTrailHasNewer=false;updateAssistantTrailLatest();}};
	  list.addEventListener('scroll',observe,{passive:true});
	  $jude('workspace-content').addEventListener('scroll',observe,{passive:true});
	  list.addEventListener('keydown',event=>{
		if(event.target!==list)return;
		const scroller=assistantTrailScroller(list),step=Math.max(48,Math.floor(scroller.clientHeight*.8));
		if(event.key==='Home'){scroller.scrollTop=0;event.preventDefault();}
		else if(event.key==='End'){scroller.scrollTop=scroller.scrollHeight;event.preventDefault();}
		else if(event.key==='PageDown'||event.key==='ArrowDown'){scroller.scrollTop+=event.key==='PageDown'?step:48;event.preventDefault();}
		else if(event.key==='PageUp'||event.key==='ArrowUp'){scroller.scrollTop-=event.key==='PageUp'?step:48;event.preventDefault();}
	  });
	}
	const jump=$jude('turn-trail-latest');
	if(jump&&jump.dataset.bound!=='true'){
	  jump.dataset.bound='true';
	  onClick(jump,()=>{revealAssistantTrailTail(list,{explicit:true});jude.turnTrailHasNewer=false;updateAssistantTrailLatest();list.focus({preventScroll:true});});
	}
	const block=$jude('result-block');
	const focused=block.contains(document.activeElement)?document.activeElement:null;
	const strip=$jude('results'),scrollLeft=strip.scrollLeft;
	if(list.contains(block)){
	  $jude('result-home').append(block);
	  block.append(strip,$jude('strip-tools'));
	}
	list.replaceChildren();
	for(const exchange of jude.turnTrail){
	  const item=el('li');item.className='assistant-turn-trail-entry';item.dataset.assistantTurnId=String(exchange.id);
	  const questionLabel=el('strong');questionLabel.className='assistant-turn-trail-role';questionLabel.textContent=t('assistantTrailYou');
	  const question=el('p');question.className='assistant-turn-trail-text';question.textContent=exchange.question;
	  const replyLabel=el('strong');replyLabel.className='assistant-turn-trail-role';replyLabel.textContent=t('assistantTrailAssistant');
	  const reply=el('p');reply.className='assistant-turn-trail-text';reply.textContent=exchange.reply;
	  item.append(questionLabel,question,replyLabel,reply);list.append(item);
	}
	if(jude.voicePendingText!==null){
	  const item=el('li');item.className='assistant-turn-trail-entry assistant-turn-trail-entry--pending';item.dataset.assistantTurnId='voice-pending';
	  const questionLabel=el('strong');questionLabel.className='assistant-turn-trail-role';questionLabel.textContent=t('assistantTrailYou');
	  const question=el('p');question.className='assistant-turn-trail-text';question.textContent=jude.voicePendingText;
	  const replyLabel=el('strong');replyLabel.className='assistant-turn-trail-role';replyLabel.textContent=t('assistantTrailAssistant');
	  const reply=el('p');reply.className='assistant-turn-trail-text assistant-turn-trail-pending';reply.setAttribute('role','status');reply.setAttribute('aria-live','polite');reply.textContent=t(jude.voicePendingStatusKey);
	  item.append(questionLabel,question,replyLabel,reply);list.append(item);
	}
	const hasTurns=jude.turnTrail.length>0||jude.voicePendingText!==null;
	section.hidden=!hasTurns;
	placeAssistantResults();
	strip.scrollLeft=scrollLeft;
	focused?.focus({preventScroll:true});
	if(!hasTurns)jude.turnTrailHasNewer=false;
	updateAssistantTrailLatest();
	if(!hasTurns)list.scrollTop=0;
	else if(followLatest)revealAssistantTrailTail(list);
	else restoreAssistantTrailPosition(list,previousPosition);
  }
  function rememberAssistantTurn(question,turn,envelope=null,previous=null){
	const list=$jude('turn-trail-list'),followLatest=jude.turnTrail.length===0||assistantTrailAtTail(list),position=captureAssistantTrailPosition(list);
	const id=++jude.turnTrailSerial;
	jude.voicePendingText=null;jude.voicePendingStatusKey='assistantVoiceWorking';
	// A clarification can retain the last match flag only if the server
	// returned the same checked results. Never carry cards or permissions.
	const prior=jude.turnTrail.at(-1);
	const results=turn.kind==='results';
	const current=envelope&&(results||turn.kind==='clarification')&&[2,3].includes(turn.version)&&turn.context;
	const linked=current&&prior?.threadId===envelope.thread_id&&prior.revision+1===envelope.revision&&
	  previous?.binding===current.binding&&previous.search_version===current.search_version;
	const unchanged=linked&&previous.fingerprint===current.fingerprint;
	const matched=!!(current&&turn.items.length&&(results||unchanged&&prior.matched));
	const back=!!(results&&linked&&!matched&&prior.matched);
	const aside=!!(results&&unchanged&&window.PhotoHousePrivateAssistant.sideQuestion(question));
	const matchedMonth=results&&matched?assistantFullMonth(turn.filters?.date):null;
	jude.turnTrail.push({id,question,reply:turn.reply,matchedMonth,matched,back,aside,
	  threadId:envelope?.thread_id,revision:envelope?.revision});
	if(jude.turnTrail.length>8)jude.turnTrail.shift();
	jude.turnTrailHasNewer=!followLatest;
	renderAssistantTrail({followLatest,position});
	return {id,followLatest};
  }
  function makeAssistantMemoryFollowup(text,label,turn,epoch,currentPrivate){
	const followupThreadId=currentPrivate?.activeThread?.thread_id,followupRevision=currentPrivate?.revision,
	  followupAccount=currentPrivate?.account,followupLibrary=currentPrivate?.library;
	const button=el('button');button.type='button';button.className='quiet assistant-memory-followup';button.textContent=label;button.setAttribute('aria-label',`${label}. ${text}`);
	button.disabled=currentPrivate?.savedMemoryFollowupReady!==true||currentPrivate.currentResult!==turn||
	  currentPrivate.revision!==currentPrivate.activeThread?.revision||jude.binding?.account!==currentPrivate.account||
	  jude.binding?.library!==currentPrivate.library||jude.binding?.generation!==epoch||state.locked||
	  !!currentPrivate.pendingTurn||!!currentPrivate.pendingCreation||currentPrivate.openingMemoryCard===true||chatBusy;
	onClick(button,()=>{
	  const latest=chat?.state();
	  if(stale(epoch)||state.locked||latest?.currentResult!==turn||latest?.savedMemoryFollowupReady!==true||latest.pendingTurn||latest.pendingCreation||latest.openingMemoryCard||chatBusy||
		latest.account!==followupAccount||latest.library!==followupLibrary||latest.activeThread?.thread_id!==followupThreadId||latest.revision!==followupRevision||
		jude.binding?.account!==followupAccount||jude.binding?.library!==followupLibrary||jude.binding?.generation!==epoch)return;
	  if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	  const active=chat?.state();
	  if(stale(epoch)||state.locked||active?.currentResult!==turn||active.activeThread?.thread_id!==followupThreadId||active.revision!==followupRevision||
		active.account!==followupAccount||active.library!==followupLibrary)return;
	  chat.setDraft(text);$jude('text').value=text;$jude('text').focus();syncJude();
	});
	return button;
  }

  function ensureAssistantMemoryPrimaryActions(card){
	let actions=card.querySelector(':scope > .assistant-memory-primary-actions');
	if(!actions){actions=el('div');actions.className='assistant-memory-primary-actions';card.append(actions);}
	return actions;
  }

  function ensureAssistantMemoryFollowups(snapshot){
	const root=$jude('results'),turn=snapshot?.currentResult,epoch=state.generation;
	if(!root||snapshot?.savedMemoryFollowupReady!==true||snapshot.currentResult?.kind!=='memory_cards'||
	  root.__assistantRenderedTurn!==turn||root.__assistantRenderedEpoch!==epoch||snapshot.revision!==snapshot.activeThread?.revision||
	  jude.binding?.account!==snapshot.account||jude.binding?.library!==snapshot.library||jude.binding?.generation!==epoch||
	  state.locked||snapshot.pendingTurn||snapshot.pendingCreation||snapshot.openingMemoryCard===true||chatBusy)return;
	const current=chat?.state();
	if(current?.currentResult!==turn||current.savedMemoryFollowupReady!==true||current.activeThread?.thread_id!==snapshot.activeThread?.thread_id||
	  current.revision!==snapshot.revision||current.account!==snapshot.account||current.library!==snapshot.library)return;
	const cards=Array.from(root.querySelectorAll('.assistant-memory-card'));
	if(cards.length!==turn.memory_cards.length||cards.some(card=>{
	  const ordinal=Number(card.dataset.memoryOrdinal);return !Number.isSafeInteger(ordinal)||!turn.memory_cards[ordinal]||card.__assistantMemorySource!==turn.memory_cards[ordinal]||card.dataset.memoryKind!==turn.memory_cards[ordinal].kind;
	}))return;
	const makeOverview=()=>{
	  const actions=el('div');actions.className='assistant-memory-followups';
	  actions.setAttribute('aria-label',state.language==='zh'?'继续询问已保存的回忆':'Ask about these saved memories');
	  actions.dataset.followupKind='overview';actions.append(makeAssistantMemoryFollowup(t('assistantMemoryFollowupOverview'),t('assistantMemoryFollowupAllLabel'),turn,epoch,snapshot));
	  root.prepend(actions);
	};
	if(!root.querySelector(':scope > .assistant-memory-followups[data-followup-kind="overview"]'))makeOverview();
	for(const card of root.querySelectorAll('.assistant-memory-card')){
	  const ordinal=Number(card.dataset.memoryOrdinal),memory=turn.memory_cards[ordinal];
	  if(!Number.isSafeInteger(ordinal)||!memory||card.__assistantMemorySource!==memory||card.dataset.memoryKind!==memory.kind||
		card.querySelector(':scope > .assistant-memory-followups[data-followup-kind="card"]'))continue;
	  const ordinalNumber=ordinal+1,number=state.language==='en'?['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'][ordinal]:String(ordinalNumber);
	  if(!number)continue;
	  const actions=el('div');actions.className='assistant-memory-followups';
	  actions.setAttribute('aria-label',state.language==='zh'?'关于这条回忆':'Ask about this memory');actions.dataset.followupKind='card';
	  actions.append(makeAssistantMemoryFollowup(t('assistantMemoryFollowupPreview').replace('{ordinal}',number),t('assistantMemoryFollowupSummaryLabel'),turn,epoch,snapshot),
		makeAssistantMemoryFollowup(t('assistantMemoryFollowupOutline').replace('{ordinal}',number),t('assistantMemoryFollowupChaptersLabel'),turn,epoch,snapshot));
	  const primaryActions=card.querySelector('.assistant-memory-primary-actions');
	  if(primaryActions)card.insertBefore(actions,primaryActions);else card.append(actions);
	}
  }

  function assistantSuggestionText(key){
	if(state.language==='en'){
	  if(key==='assistantRefinePhotos')return 'only photos';
	  if(key==='assistantRefineVideos')return 'only videos';
	}
	return t(key);
  }
  function fillAssistantSearchDraft(text,readyKey='assistantRefineReady'){
	const composer=$jude('text');
	if(composer.value.trim()||chat?.state().draft?.trim()){
	  $jude('status').textContent=t('assistantRefineDraftFirst');composer.focus();return;
	}
	if(chat?.state().resultPageActive){
	  void returnToAssistantResults({compose:true,text,readyKey});return;
	}
	endAssistantVoice();composer.value=text;
	composer.dispatchEvent(new Event('input',{bubbles:true}));composer.focus();
	$jude('status').textContent=t(readyKey);
  }
  function assistantDateQuestion(n,language=state.language){
	return language==='zh'?`第 ${n} 项是什么时候拍的？`:`When was item ${n} taken?`;
  }
  function assistantMatchQuestion(n,language=state.language){
	return language==='zh'?`为什么是第${n}项结果？`:`Why result ${n}?`;
  }
  function assistantDateFollowup(snapshot){
	const turn=snapshot?.currentResult;
	if(turn?.kind!=='results'||![2,3].includes(turn.version)||!turn.context||assistantStoryTarget||
		scenePageBusy(snapshot)||snapshot.resultPageActive||snapshot.scenePageActive)return null;
	const last=assistantStripExchange(snapshot);
	if(!last?.threadId)return null;
	// Never derive a date, item or command from the assistant's prose.
	if(window.PhotoHousePrivateAssistant?.hasDateAnswer?.(jude.turnTrail))
	  return {label:t('assistantThatDay'),text:state.language==='zh'?'看看那天的照片和视频':'Show photos and videos from that day'};
	const number=window.PhotoHousePrivateAssistant?.matchResultNumber?.(last.question,turn.total);
	const item=number&&turn.items[number-1];
	if(item?.taken_at&&turn.context.visible_ids[number-1]===item.id){
	  const text=assistantDateQuestion(number);
	  return {label:text,text};
	}
	return null;
  }
  function renderAssistantRefinements(turn,epoch,completion){
	$jude('search-refinements')?.remove();
	const summary=$jude('search-summary');
	if(!summary||turn.kind!=='results'||![2,3].includes(turn.version)||!turn.context||turn.scene_page)return;
	const box=el('div');box.id='assistant-search-refinements';box.className='assistant-refinements';
	const hint=el('p');hint.className='fine';hint.dataset.i18n='assistantRefineHint';hint.textContent=t('assistantRefineHint');box.append(hint);
	const actions=el('div');actions.className='assistant-actions';box.append(actions);
	const current=()=>!stale(epoch)&&!state.locked&&!jude.busy&&!chatBusy&&
	  $jude('results').__assistantRenderedTurn===turn&&(!chat||(!chat.state().pendingTurn&&!chat.state().pendingCreation));
	const fill=text=>{if(current())fillAssistantSearchDraft(text);};
	const button=(key,action,label)=>{
	  const control=el('button');
	  control.type='button';control.className='quiet';
	  if(!label)control.dataset.i18n=key;
	  control.textContent=label||t(key);
	  onClick(control,action);actions.append(control);return control;
	};
	const fillMonth=value=>{
	  if(!/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(value))return;
	  const [year,m]=value.split('-');
	  fill(state.language==='zh'?`只看${year}年${Number(m)}月`:`only ${year}-${m}`);
	};
	const last=jude.turnTrail.at(-1),prior=jude.turnTrail.at(-2);
	const selectedMonth=assistantFullMonth(turn.filters?.date);
	if(turn.total===0&&selectedMonth&&prior?.matchedMonth&&prior.matchedMonth!==selectedMonth&&
	   /^(?:19|20)/.test(prior.matchedMonth)&&last.threadId&&last.threadId===prior.threadId&&
	   completion?.id===last.id&&last.revision===prior.revision+1){
	  const value=prior.matchedMonth;
	  const retry=button('assistantTryMonth',()=>fillMonth(value),
		t('assistantTryMonth').replace('{month}',assistantMonthLabel(value)));
	  retry.id='assistant-refine-prior-month';
	}
	const selectedMedia=turn.filters?.media?.length===1?turn.filters.media[0]:null;
	for(const [kind,key] of [['image','assistantRefinePhotos'],['video','assistantRefineVideos']]){
	  if(kind!==selectedMedia)button(key,()=>fill(assistantSuggestionText(key)));
	}
	if(turn.filters?.media?.length)button('assistantRefineAnyMedia',()=>fill(state.language==='zh'?'不限类型':'any media type'));
	const monthRow=el('div');monthRow.className='assistant-actions';monthRow.hidden=true;
	monthRow.id='assistant-refine-month-picker';
	const rangeRow=el('form');rangeRow.id='assistant-refine-range';rangeRow.className='assistant-refine-range';rangeRow.hidden=true;
	const togglePicker=(key,row,other,focus)=>{
	  const control=button(key,()=>{
		if(!current())return;
		const reveal=row.hidden;
		if(reveal){other.hidden=true;actions.querySelector('[aria-controls="'+other.id+'"]').setAttribute('aria-expanded','false');}
		row.hidden=!reveal;
		control.setAttribute('aria-expanded',String(reveal));
		if(reveal)focus().focus();
	  });
	  control.setAttribute('aria-controls',row.id);
	  control.setAttribute('aria-expanded','false');
	};
	togglePicker('assistantRefineMonth',monthRow,rangeRow,()=>month);
	togglePicker('assistantRefineRange',rangeRow,monthRow,()=>rangeStart);
	if(turn.filters?.date)button('assistantRefineAnyDate',()=>fill(state.language==='zh'?'不限日期':'any date'));
	if(turn.filters?.people?.ids?.length)button('assistantRefineAnyPerson',()=>fill(state.language==='zh'?'不限人物':'anyone'));
	if(turn.filters?.locations?.length)button('assistantRefineAnyPlace',()=>fill(state.language==='zh'?'不限地点':'anywhere'));
	if(turn.filters?.text)button('assistantRefineAnyText',()=>fill(state.language==='zh'?'清除文字筛选':'clear text filter'));
	const month=el('input');month.type='month';month.id='assistant-refine-month';month.min='1900-01';month.max='2099-12';month.setAttribute('aria-label',t('assistantRefineMonthLabel'));
	const from=turn.filters?.date?.from;if(typeof from==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(from))month.value=from.slice(0,7);
	const use=el('button');use.type='button';use.className='quiet';use.dataset.i18n='assistantRefineUseMonth';use.textContent=t('assistantRefineUseMonth');
	onClick(use,()=>fillMonth(month.value));
	monthRow.append(month,use);box.append(monthRow);summary.append(box);
	const dateField=(key,value)=>{
	  const label=el('label');
	  const name=el('span');name.dataset.i18n=key;name.textContent=t(key);
	  const field=el('input');field.type='date';field.required=true;field.min='1900-01-01';field.max='2099-12-31';
	  if(typeof value==='string')field.value=value;
	  label.append(name,field);rangeRow.append(label);
	  return field;
	};
	const rangeStart=dateField('dateFrom',from),rangeEnd=dateField('dateTo',turn.filters?.date?.to);
	const useRange=el('button');useRange.type='submit';useRange.className='quiet';useRange.dataset.i18n='assistantRefineUseRange';useRange.textContent=t('assistantRefineUseRange');
	const rangeError=el('p');rangeError.className='fine';rangeError.setAttribute('role','status');rangeError.hidden=true;
	rangeRow.addEventListener('input',()=>{rangeError.hidden=true;rangeEnd.removeAttribute('aria-invalid');});
	rangeRow.addEventListener('submit',event=>{
	  event.preventDefault();
	  if(!current())return;
	  const start=rangeStart.value,end=rangeEnd.value,iso=/^(?:19|20)\d{2}-\d{2}-\d{2}$/;
	  if(!iso.test(start)||!iso.test(end))return;
	  if(start>end){rangeError.textContent=t('assistantRefineRangeInvalid');rangeError.hidden=false;rangeEnd.setAttribute('aria-invalid','true');rangeEnd.focus();return;}
	  const display=date=>{const [y,m,d]=date.split('-');return y+'年'+Number(m)+'月'+Number(d)+'日';};
	  fill(state.language==='zh'?'从'+display(start)+'到'+display(end):'from '+start+' to '+end);
	});
	rangeRow.append(useRange,rangeError);box.append(rangeRow);
  }

  function clearAssistantSearchSummary(){
	$jude('search-refinements')?.remove();
	const summary=$jude('search-summary'),items=$jude('search-summary-items');
	if(items)items.replaceChildren();
	if(summary)summary.hidden=true;
	const jump=$jude('filter-jump');
	jump.hidden=$jude('filter-return').hidden=true;
	jump.textContent='';
	$jude('date-followup').hidden=true;
	$jude('date-followup').textContent='';
	const ranking=$jude('scene-ranking');if(ranking)ranking.hidden=true;
  }
  function assistantSearchLines(turn){
	if(![2,3,4].includes(turn?.version)||!turn.interpretation||!turn.filters)return [];
	const lines=[],labels=rows=>rows.map(row=>row.label).join('、');
	const fill=(key,values)=>Object.entries(values).reduce((text,[name,value])=>text.replace(`{${name}}`,value),t(key));
	if(turn.filters.people?.ids?.length){const key=turn.filters.people.match==='all'?'assistantSearchPeopleAll':'assistantSearchPeopleAny';lines.push(fill(key,{labels:labels(turn.interpretation.people)}));}
	if(turn.filters.text||turn.filters.caption)lines.push(fill('assistantSearchText',{text:turn.filters.text||turn.filters.caption}));
	if(turn.version===3)for(const concept of turn.filters.descriptive?.concepts||[])lines.push(fill('assistantSearchDescriptive',{surface:concept.surface}));
	if(turn.filters.date){const from=turn.filters.date.from||'…',to=turn.filters.date.to||'…';lines.push(fill('assistantSearchDate',{range:from===to?from:`${from} – ${to}`}));}
	if(turn.filters.media?.length){const names=turn.filters.media.map(kind=>t(kind==='image'?'photo':kind==='video'?'video':'other')).join('、');lines.push(fill('assistantSearchMedia',{media:names}));}
	if(turn.filters.tags?.ids?.length)lines.push(fill('assistantSearchTags',{labels:labels(turn.interpretation.tags)}));
	if(turn.filters.locations?.length)lines.push(fill('assistantSearchLocations',{labels:labels(turn.interpretation.locations)}));
	if(turn.interpretation.perspective?.label)lines.push(fill('assistantSearchPerspective',{label:turn.interpretation.perspective.label}));
	return lines;
  }
  function scenePageBusy(snapshot,duringAction=false){
	return jude.voiceSession.phase!=='idle'||pageInteractionBusy(snapshot,duringAction);
  }
  function pageInteractionBusy(snapshot,duringAction=false){
	return (!duringAction&&chatBusy)||jude.busy||snapshot?.scenePageLoading===true||snapshot?.resultPageLoading===true||snapshot?.storySelectionBusy===true||!!assistantStoryHandoff||jude.captureStarting||!!jude.capture||jude.transcribing||jude.transcriptReviewPending||!!jude.activePlayback||!!jude.manualPlayback||!!jude.voicePlayback||!!jude.speechController||!!jude.memoryOpeningPlayback||!!jude.memorySegmentPlayback||state.locked||snapshot?.locked||!!snapshot?.pendingTurn||!!snapshot?.pendingCreation;
  }
  function resultPageActionAllowed(snapshot=chat?.state(),duringAction=false){
	return snapshot?.resultPageAvailable===true&&[1,2,3].includes(snapshot?.currentResult?.version)&&snapshot.currentResult.kind==='results'&&!scenePageBusy(snapshot,duringAction);
  }
  async function returnToAssistantResults({compose=false,text=null,readyKey}={}){
	const workspace=chat,before=workspace?.state(),epoch=state.generation;
	if(!before?.resultPageActive||!resultPageActionAllowed(before))return;
	const edit=assistantTextEditRevision,modal=$jude('workspace-dialog').open;
	let restored=null;
	await privateAssistantAction(async()=>{
	  const detail=await workspace.returnResults(),latest=workspace.state();
	  if(stale(epoch)||state.locked||workspace!==chat||!detail.current_result||
		 latest.resultPageActive||latest.currentResult!==detail.current_result||
		 latest.activeThread?.thread_id!==before.activeThread?.thread_id||latest.revision!==before.revision)return;
	  showPrivateAssistantResult({status:'completed',result:detail.current_result,recovered:true},'',{historical:true});
	  restored=detail.current_result;
	  // Only an explicit Send submits. Don't replace even an edit that was
	  // made and then cleared while the protected return was in flight.
	  if(!compose||modal!==$jude('workspace-dialog').open||edit!==assistantTextEditRevision)return;
	  if(text!==null)fillAssistantSearchDraft(text,readyKey);
	  else $jude('text').focus();
	});
	return restored;
  }
  async function submitPageFollowup(event,snapshot){
	const send=$jude('send'),composer=$jude('text'),workspace=chat;
	if(event?.submitter!==send||send.hidden||send.disabled||document.hidden||
	   !boundAssistantResultPage(snapshot)||!typedPageFollowup(snapshot)||!resultPageActionAllowed(snapshot))return;
	if(document.activeElement===send)composer.focus({preventScroll:true});
	const edit=assistantTextEditRevision,focus=assistantFocusRevision,binding=jude.binding;
	const modal=$jude('workspace-dialog').open,text=composer.value;
	const restored=await returnToAssistantResults(),current=workspace.state();
	if(!restored||workspace!==chat||!assistantBindingCurrent(binding)||
	   current.currentResult!==restored||!boundAssistantFirstPage(current)||!typedPageFollowup(current)||
	   current.activeThread?.thread_id!==snapshot.activeThread.thread_id||current.revision!==snapshot.revision||
	   document.hidden||modal!==$jude('workspace-dialog').open||focus!==assistantFocusRevision||
	   edit!==assistantTextEditRevision||composer.value!==text||send.disabled||send.hidden)return;
	// Use the ordinary send path only for the same uninterrupted submission.
	return submitAssistant(null);
  }
  function closeAssistantPageJump(){
	const form=$jude('result-jump');
	form.hidden=true;form.__result=null;
	$jude('result-page-position').setAttribute('aria-expanded','false');
	$jude('jump-number').value='';
	$jude('jump-number').removeAttribute('aria-invalid');
	$jude('jump-go').disabled=true;
  }
  function checkAssistantPageJump(){
	const snapshot=chat?.state(),form=$jude('result-jump'),input=$jude('jump-number');
	if(form.hidden||!form.__result||!resultPageActionAllowed(snapshot)||document.hidden||
	   form.__result!==(snapshot.resultPageResult||snapshot.currentResult)){
	  closeAssistantPageJump();return null;
	}
	// Never truncate a pasted value into a different page number.
	const number=input.value.trim().replace(/[０-９]/gu,c=>String(c.charCodeAt(0)-0xFF10));
	const jump=assistantPageJump(snapshot,/^[1-9][0-9]{0,3}$/u.test(number)?Number(number):null);
	const bad=!!number&&jump.error==='assistantPagingMissing';
	input.setAttribute('aria-invalid',String(bad));
	$jude('jump-go').disabled=!!jump.error;
	return jump.error?null:jump;
  }
  function renderAssistantResultPages(snapshot){
	const nav=$jude('result-pages');if(!nav)return;
	nav.setAttribute('aria-label',state.language==='zh'?'查找结果分页':'Search result pages');
	const result=snapshot?.currentResult,page=snapshot?.resultPageResult,active=snapshot?.resultPageActive===true;
	nav.hidden=!(result?.kind==='results'&&[1,2,3].includes(result.version)&&snapshot?.resultPageAvailable&&result.total>20)&&!active;
	const total=result?.total||0,current=page?.page||1,shown=page?.items.length??Math.min(total,20),start=total?(current-1)*20+1:0;
	const end=start+shown-1,loading=snapshot?.resultPageLoading;
	const description=loading?t('assistantResultPageBusy'):t('assistantResultPage')
	  .replace('{start}',String(start)).replace('{end}',String(end)).replace('{total}',String(total))
	  .replace('{page}',String(current)).replace('{pages}',String(Math.ceil(total/20)));
	// Avoid announcing the same range again on every keystroke.
	const label=$jude('result-page-description');
	if(label.textContent!==description){
	  label.textContent=description;
	  $jude('result-page-range').textContent=loading?'…':`${start}–${end} / ${total}`;
	}
	const blocked=!resultPageActionAllowed(snapshot);
	const chooser=$jude('result-page-position'),form=$jude('result-jump');
	chooser.disabled=blocked||nav.hidden||(active&&!page);
	const choose=t('assistantPagingChoose').replace('{pages}',String(Math.min(5000,Math.ceil(total/20))));
	chooser.setAttribute('aria-label',description+(chooser.disabled?'':' · '+choose));
	if(!form.hidden&&(chooser.disabled||form.__result!==(page||result)))closeAssistantPageJump();
	$jude('jump-label').textContent=choose;
	$jude('result-page-previous').disabled=blocked||current<=1;
	$jude('result-page-next').disabled=blocked||(active&&!page)||!(page?.has_more??total>20);
	$jude('result-page-return').hidden=!active;$jude('result-page-return').disabled=blocked;
  }
  function scenePageActionAllowed(snapshot=chat?.state(),duringAction=false){
	return snapshot?.scenePageAvailable===true&&snapshot?.sceneAvailable===true&&snapshot?.currentResult?.version===4&&scenePageBusy(snapshot,duringAction)===false;
  }
  function scenePageReturnAllowed(snapshot=chat?.state(),duringAction=false){
	return snapshot?.scenePageActive===true&&scenePageBusy(snapshot,duringAction)===false;
  }
  function renderAssistantSceneControls(snapshot){
	const panel=$jude('scene');if(!panel)return;
	panel.hidden=(!snapshot?.sceneAvailable&&!snapshot?.sceneRewordRequired)||snapshot.locked||!snapshot.activeThread;
	$jude('scene-new-search').hidden=snapshot?.currentResult?.version!==4;
	if(snapshot?.locked||!snapshot?.currentResult)renderAssistantSceneRanking(null);
	const key=JSON.stringify([snapshot?.account,snapshot?.library,snapshot?.activeThread?.thread_id,snapshot?.revision]);
	if(panel.dataset.scope!==key){panel.dataset.scope=key;$jude('scene-confirm').checked=false;$jude('scene-status').textContent='';}
	const input=$jude('scene-text');if(input.value!==(snapshot?.sceneDraft||''))input.value=snapshot?.sceneDraft||'';
	const text=input.value,bytes=new TextEncoder().encode(text).length;
	$jude('scene-limit').textContent=t('assistantSceneLimit').replace('{count}',String(bytes));
	const scope=$jude('scene-scope');scope.replaceChildren();
	if(snapshot?.currentResult?.kind==='results'){
	  const lines=assistantSearchLines(snapshot.currentResult);
	  if(!snapshot.currentResult.filters?.media)lines.push(t('assistantSearchMedia').replace('{media}',t('photo')));
	  for(const line of lines){const li=el('li');li.textContent=line;scope.append(li);}
	}
	$jude('scene-unready').hidden=snapshot?.sceneReady===true||snapshot?.sceneRewordRequired===true;
	$jude('scene-reword').hidden=snapshot?.sceneRewordRequired!==true;
	$jude('scene-reload').disabled=chatBusy||state.locked||!snapshot?.activeThread?.thread_id;
	const blocked=!snapshot?.sceneReady||!!snapshot?.scenePageActive===true||snapshot?.scenePageLoading===true||chatBusy||jude.busy||jude.captureStarting||!!jude.capture||jude.transcribing||jude.transcriptReviewPending||jude.voiceSession.phase!=='idle'||state.locked;
	input.disabled=blocked;$jude('scene-confirm').disabled=blocked;
	$jude('scene-send').disabled=snapshot?.threadFull===true||changedAssistantResult(snapshot)||blocked||!text.trim()||bytes>512||/\p{Cc}/u.test(text)||!$jude('scene-confirm').checked;
	const pages=$jude('scene-pages'),pageResult=snapshot?.scenePageResult,pageActive=snapshot?.scenePageActive===true,available=(snapshot?.scenePageAvailable===true&&snapshot?.sceneAvailable===true&&snapshot?.currentResult?.version===4&&snapshot.currentResult.total>20)||pageActive;
	if(pages){pages.hidden=!available;const current=pageResult?.page||1,total=snapshot?.currentResult?.total||0,pageCount=Math.ceil(total/20),shown=pageResult?.items?.length||Math.min(20,total),start=pageResult?(current-1)*20+1:total?1:0,end=pageResult?(current-1)*20+shown:shown;
	  $jude('scene-page-position').textContent=pageResult?t('assistantScenePage').replace('{start}',String(start)).replace('{end}',String(end)).replace('{total}',String(total)).replace('{page}',String(current)).replace('{pages}',String(pageCount)):snapshot?.scenePageLoading?t('assistantScenePageBusy'):t('assistantScenePage').replace('{start}','1').replace('{end}',String(shown)).replace('{total}',String(total)).replace('{page}','1').replace('{pages}',String(pageCount));
	  const pageActionBlocked=!scenePageActionAllowed(snapshot),returnBlocked=!scenePageReturnAllowed(snapshot);
	  $jude('scene-page-previous').disabled=pageActionBlocked||!pageResult||current<=1;
	  $jude('scene-page-next').disabled=pageActionBlocked||pageActive&&!pageResult||!(pageResult?pageResult.has_more:total>20);
	  $jude('scene-page-return').hidden=!pageActive;$jude('scene-page-return').disabled=returnBlocked;
	}
  }
  function renderAssistantSceneRanking(turn){
	const panel=$jude('scene-ranking');panel.hidden=turn?.version!==4;
	if(panel.hidden){$jude('scene-query').textContent='';return;}
	$jude('scene-query').textContent=t('assistantSceneQuery').replace('{query}',turn.context.scene.query);
	const paged=chat?.state().scenePageAvailable===true&&turn.total>20;
	$jude('scene-ranking-help').textContent=t('assistantSceneRankingHelp').replace('{shown}',String(turn.items.length)).replace('{total}',String(turn.total))+((turn.has_more&&!paged)?' '+t('assistantSceneMore'):'');
  }
  async function submitAssistantScene(){
	const snapshot=chat?.state();
	renderAssistantSceneControls(snapshot);if($jude('scene-send').disabled)return;
	clearAssistantStorySelection();
	const text=$jude('scene-text').value,epoch=state.generation;
	chatBusy=true;stopAssistantSpeech();jude.busy=true;
	// Retain the reviewed conditions while withholding old result cards.
	$jude('results').replaceChildren();$jude('scene-ranking').hidden=true;$jude('reply').textContent='';
	$jude('scene-status').textContent=t('assistantWorking');syncJude();renderAssistantSceneControls(snapshot);
	try{const envelope=await chat.sendScene(text);if(stale(epoch))return;
	  if(envelope.status==='completed'){showPrivateAssistantResult(envelope,text);$jude('scene-status').textContent='';}
	  else $jude('scene-status').textContent=envelope.status==='failed'&&envelope.error==='scene_query_unsupported'?'':t('assistantSceneFailed');
	}catch(error){if(!stale(epoch)){const key=error?.code==='assistant_thread_full'?'assistantThreadFull':error.status===400||error.status===409?'assistantSceneRejected':'assistantSceneFailed';$jude('scene-status').textContent=t(key);$jude('status').textContent=t(key);}}
	finally{if(!stale(epoch)){chatBusy=false;jude.busy=false;renderPrivateAssistant(chat.state());syncJude();}}
  }
  function assistantMatchReason(reason,turn){
	if(reason.source==='photo_memory')return t('assistantReasonMemory');
	if(reason.source==='edited_caption')return t('assistantReasonEdited');
	if(reason.source==='generated_caption')return t('assistantReasonGenerated');
	if(reason.source==='reviewed_person'){const person=turn.interpretation?.people.find(row=>row.id===reason.source_id);return person?t('assistantReasonPerson').replace('{label}',person.label):'';}
	if(reason.source==='capture_date')return t('assistantReasonDate').replace('{date}',reason.value);
	return '';
  }
  function assistantStoryAddTargetCurrent(entry=assistantStoryTarget){
	return !!entry&&entry===assistantStoryTarget&&assistantBindingCurrent(entry.owner)&&entry.target.isCurrent();
  }
  function assistantThumbnailReturn(turn,button,pick=null){
	if(assistantStoryTarget||!$jude('workspace-dialog').open)return null;
	const root=$jude('results'),workspace=chat,binding=jude.binding;
	const current=()=>workspace===chat&&assistantBindingCurrent(binding)&&
	  root.__assistantRenderedTurn===turn&&root.__assistantRenderedOwner==='private'&&
	  (pick?$jude('story-selected-list').contains(button)&&workspace?.state().storySelection[pick.number-1]===pick.item:
		root.contains(button))&&!button.disabled&&assistantStripExchange(workspace?.state(),!!pick);
	const exchange=current();
	if(!exchange)return null;
	const trigger=assistantWorkspaceReturnFocus,setHash=location.hash==='#assistant-panel';
	const top=$jude('workspace-content').scrollTop,left=root.scrollLeft;
	function dateQuestion(item){
	  const snapshot=workspace.state();
	  if(pick||!item||document.hidden||assistantStoryTarget||current()!==exchange||scenePageBusy(snapshot)||
		  snapshot.currentResult!==turn||![2,3].includes(turn.version)||!turn.context||
		  snapshot.resultPageActive||snapshot.scenePageActive||snapshot.draft?.trim()||$jude('text').value.trim())return null;
	  // Navigation in the viewer may have changed the item since the click.
	  // Compose only a position from the same authorized first page.
	  const index=turn.items.findIndex(card=>card.id===String(item.id)&&card.kind===item.kind);
	  if(index<0||turn.context.visible_ids[index]!==String(item.id)||!turn.items[index].taken_at)return null;
	  return assistantDateQuestion(index+1);
	}
	// Only a user closing this viewer can return to this exact reply.
	// Authorization changes clear the sequence and invalidate the binding.
	function restore(question){
	  if(document.hidden||assistantStoryTarget||current()!==exchange)return;
	  openAssistantWorkspace(trigger,{setHash});
	  if(!$jude('workspace-dialog').open||current()!==exchange)return;
	  $jude('workspace-content').scrollTop=top;
	  root.scrollLeft=left;
	  if(question){
		fillAssistantSearchDraft(question,'assistantFollowupDraftReady');return;
	  }
	  const target=pick&&!$jude('story-selected').open?$jude('picks-jump'):button;
	  target.focus({preventScroll:true});
	  target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
	}
	return {dateQuestion,restore};
  }
  function assistantFrameSearchContext(turn,epoch,items,returnFocus){
	const entry=assistantStoryTarget,root=$jude('results');
	if(!entry)return null;
	if(stale(epoch)||root.__assistantRenderedTurn!==turn||!Array.isArray(items))return null;
	const snapshot=chat?.state(),privateRoute=!!(snapshot?.activeThread||snapshot?.capabilities?.server_owned_turns);
	const sourcePage=privateRoute?(snapshot.scenePageActive?snapshot.scenePageResult:snapshot.resultPageActive?snapshot.resultPageResult:snapshot.currentResult):null;
	if(privateRoute&&(!snapshot.storySelectionReady||!sourcePage||!Array.isArray(sourcePage.items)))return null;
	const visibleItems=entry.hideExisting?items.filter(item=>!entry.existingIds.has(item.id)):items.slice();
	return {entry,turn,epoch,root,items:visibleItems,privateRoute,sourceResult:snapshot?.currentResult,sourcePage,
	  returnFocus,scrollTop:$jude('workspace-content').scrollTop};
  }
  function assistantFrameSearchItemCurrent(context,item){
	if(!context||!item||!['image','video'].includes(item.kind)||context.entry!==assistantStoryTarget||
	  !assistantStoryAddTargetCurrent(context.entry)||stale(context.epoch)||state.locked||state.library!==context.entry.owner.library||
	  context.root.__assistantRenderedTurn!==context.turn||context.root.__assistantRenderedEpoch!==context.epoch||
	  !context.items.some(value=>value.id===item.id&&value.kind===item.kind))return false;
	if(context.privateRoute){
	  const snapshot=chat?.state(),sourcePage=snapshot?.scenePageActive?snapshot.scenePageResult:snapshot?.resultPageActive?snapshot.resultPageResult:snapshot?.currentResult;
	  return snapshot?.storySelectionReady===true&&snapshot.currentResult===context.sourceResult&&sourcePage===context.sourcePage&&
		Array.isArray(sourcePage?.items)&&sourcePage.items.some(value=>value.id===item.id&&value.kind===item.kind);
	}
	const legacy=assistantStoryLegacy;
	return legacy?.turn===context.turn&&legacy.binding?.generation===context.epoch&&assistantBindingCurrent(legacy.binding);
  }
  function syncViewerStoryChoice(){
	const button=$('viewer-story-pick');if(!button)return;
	const context=sequenceState.frameSearch,item=storyState.asset;
	const available=assistantFrameSearchItemCurrent(context,item);
	$('viewer').toggleAttribute('data-story-frame-search',available);
	if(!available){button.hidden=true;button.disabled=true;return;}
	const view=assistantStoryView(),selected=view.selected.some(value=>value.id===item.id),already=!!view.existingIds?.has(item.id);
	button.hidden=false;button.disabled=!view.ready||view.blocked||already||!selected&&view.selected.length>=view.limit;
	button.textContent=already?t('assistantStoryAlreadyInStory'):selected?t('assistantStoryViewerRemove').replace('{label}',assetLabel(item)):t('assistantStoryPick');
	button.setAttribute('aria-pressed',String(selected));
  }
  function syncAssistantStoryModeLabels(){
	const entry=assistantStoryTarget,addMode=!!entry,panel=$jude('story-selection');
	$jude('workspace-dialog').toggleAttribute('data-story-frame-search',addMode);
	const title=$jude('story-selection-title'),help=panel?.querySelector('[data-i18n="assistantStoryHelp"]');
	const chapter=entry?.target.chapterNumber;
	if(title)title.textContent=chapter?t('assistantStoryAddChapterTitle').replace('{number}',String(chapter)):t(addMode?'assistantStoryAddTitle':'assistantStoryTitle');
	if(help)help.textContent=chapter&&entry.limit===0?t('assistantStoryChapterFull'):
	  addMode?t('assistantStoryAddHelp').replace('{limit}',String(entry.limit)):
	  t($jude('keep-picks').checked?'assistantKeptHelp':'assistantStoryHelp');
	const open=$jude('shape-story');if(open)open.textContent=t(addMode?'assistantStoryAdd':'assistantStoryOpen');
	const close=$jude('workspace-close');if(close)close.textContent=t(addMode?'assistantStoryReturn':'assistantWorkspaceClose');
  }
  function openAssistantFrameSearch(target,trigger){
	if(state.locked||$jude('workspace-dialog').open||!target.isCurrent())return;
	assistantStoryTarget={target,trigger,existingIds:new Set(target.assetIds),limit:target.limit,hideExisting:false,
	  owner:{account:state.profile?.account_id,library:state.library,generation:state.generation}};
	clearAssistantStorySelection({keepResult:true});
	openAssistantWorkspace(trigger);
	if(!$jude('workspace-dialog').open){
	  assistantStoryTarget=null;
	  renderAssistantStoryControls();
	}
  }
  function clearAssistantStorySelection({keepResult=false,preservePrivate=false}={}){
	dismissPlan();
	resetPickOrder();
	assistantStorySerial++;if(keepResult)assistantStoryLegacy?.selected.clear();else assistantStoryLegacy=null;assistantStoryHandoff=null;assistantStoryNotice='';
	const snapshot=chat?.state();
	if(!preservePrivate&&(snapshot?.activeThread||snapshot?.capabilities?.server_owned_turns))chat?.clearStorySelection?.({keepResumeIfEmpty:true});
	if($jude('story-selection')){
	  $jude('story-selection').hidden=true;
	  $jude('story-selected-list').replaceChildren();
	  delete $jude('story-selected-list').dataset.selection;
	  $jude('story-selected').open=false;
	  $jude('picks-jump').hidden=$jude('picks-return').hidden=true;
	  $jude('picks-jump').textContent=$jude('picks-breakdown').textContent=$jude('picks-dates').textContent='';
	  $jude('story-selection-status').textContent='';
	  $jude('story-page-empty').textContent='';
	}
  }
  function assistantStoryView(snapshot=chat?.state()){
	const privateRoute=!!(snapshot?.activeThread||snapshot?.capabilities?.server_owned_turns);
	const legacy=assistantStoryLegacy,root=$jude('results');
	const selected=privateRoute?(snapshot.storySelection||[]):Array.from(legacy?.selected.values()||[]),addMode=!!assistantStoryTarget;
	const targetCurrent=!addMode||assistantStoryAddTargetCurrent();
	const ready=(privateRoute?snapshot.storySelectionReady===true:!!legacy&&root?.__assistantRenderedTurn===legacy.turn&&
	  root.__assistantRenderedEpoch===state.generation&&assistantBindingCurrent(legacy.binding))&&targetCurrent;
	const blocked=!!assistantStoryHandoff||snapshot?.storySelectionBusy===true||chatBusy||jude.busy||
	  !!jude.pendingTurn||!!snapshot?.pendingTurn||!!snapshot?.pendingCreation||snapshot?.scenePageLoading===true||snapshot?.resultPageLoading===true||
	  state.locked||snapshot?.locked===true||jude.voiceSession.phase!=='idle'||jude.captureStarting||
	  !!jude.capture||jude.transcribing||jude.transcriptReviewPending;
	const turn=root?.__assistantRenderedTurn;
	return {privateRoute,selected,ready,blocked,visible:!!selected.length||!!turn&&turn.kind==='results'&&turn.items.some(item=>['image','video'].includes(item.kind))&&
	  (privateRoute?!!snapshot?.currentResult:ready),addMode,targetCurrent,existingIds:assistantStoryTarget?.existingIds,limit:assistantStoryTarget?.limit??24};
  }
  let storyOffer=null;
  function dismissPlan(){
	if(!storyOffer)return;
	storyOffer.abort.abort();storyOffer=null;
	$jude('plan').hidden=true;
	$jude('moments').replaceChildren();
  }
  function planCurrent(offer){
	return storyOffer===offer&&offer.plan.current()&&offer.lang===state.language&&
	  $jude('workspace-dialog').open&&!document.hidden&&!assistantStoryTarget&&jude.voiceSession.phase==='idle';
  }
  function planIds(){
	return Array.from($jude('moments').querySelectorAll(':checked'),box=>box.value);
  }
  function syncPlan(){
	const offer=storyOffer;if(!offer)return;
	if(!planCurrent(offer)||pickOrder?.proposal||pickOrder?.pending){dismissPlan();return;}
	const busy=!!assistantStoryHandoff,total=offer.plan.kept+planIds().length;
	$jude('plan-use').disabled=busy||!offer.failed&&(!offer.review||!total);
	if(offer.review)$jude('plan-use').textContent=t('planUse')+' · '+total;
	for(const box of $jude('moments').querySelectorAll('input'))box.disabled=busy;
  }
  async function suggestMoments(plan){
	dismissPlan();
	const offer=storyOffer={plan,lang:state.language,abort:new AbortController()};
	if(!planCurrent(offer)){dismissPlan();return;}
	const panel=$jude('plan'),note=$jude('plan-note'),title=$jude('plan-title');
	title.textContent=t('plan_'+plan.theme);panel.hidden=false;
	note.textContent=t('planWait');$jude('plan-use').textContent=t('planUse');
	syncPlan();
	title.focus({preventScroll:true});panel.scrollIntoView({block:'nearest'});
	try{
	  const review=await plan.load(offer.abort.signal);
	  if(!planCurrent(offer))return;
	  offer.review=review;
	  note.textContent=(plan.kept?t('planKept').replace('{n}',plan.kept):'')+
		t('planSource').replace('{n}',review.considered).replace('{total}',plan.total);
	  for(const item of review.items){
		const tile=el('label'),box=el('input'),img=el('img'),date=el('span');
		box.type='checkbox';box.checked=true;box.value=item.id;
		img.alt='';img.onerror=()=>img.style.visibility='hidden';img.src=safeMediaURL(item.id,'thumbnail');
		date.textContent=PhotoHousePrivateAssistant.selectionDates([item]).first||(offer.lang==='zh'?'日期未知':'Undated');
		tile.append(box,img,assetLabel({id:item.id,kind:item.kind}),date);$jude('moments').append(tile);
	  }
	}catch{
	  if(!planCurrent(offer))return;
	  offer.failed=true;note.textContent=t('planFailed');
	  $jude('plan-use').textContent=t('planRetry');
	}finally{
	  syncPlan();
	  if(planCurrent(offer)&&document.activeElement===title)panel.scrollIntoView({block:'start'});
	}
  }
  let pickOrder=null;
  function resetPickOrder(){
	pickOrder?.pending?.abort();pickOrder=null;
	$jude('order').hidden=true;
	$jude('order-text').value=$jude('order-note').textContent='';
	$jude('order-preview').replaceChildren();
	$jude('story-selected-list').hidden=false;
  }
  function renderPickOrder(view,snapshot){
	const eligible=view.privateRoute&&!view.addMode&&view.ready&&!view.blocked&&view.selected.length>1&&
	  [1,2,3].includes(snapshot.currentResult?.version)&&$jude('story-selected').open&&
	  $jude('workspace-dialog').open&&!document.hidden&&!assistantRestoreGate&&!assistantNeedsRestore;
	if(pickOrder&&(!eligible||!pickOrder.session.current()||pickOrder.lang!==state.language))resetPickOrder();
	if(!eligible)return;
	if(!pickOrder){
	  try{pickOrder={session:chat.reviewOrder(),lang:state.language};}catch{return;}
	}
	const {session,pending,proposal}=pickOrder;
	$jude('order').hidden=false;
	$jude('order-controls').hidden=!!(proposal||pending);
	$jude('order-form').hidden=!session.canAsk;
	$jude('order-text').placeholder=state.language==='zh'?'从小时候讲起':'Start with childhood';
	$jude('order-confirm').hidden=!(proposal||pending);
	$jude('order-apply').hidden=!proposal;
	$jude('order-preview').hidden=!proposal;
	$jude('story-selected-list').hidden=!!proposal;
	if(proposal||pending)$jude('shape-story').disabled=$jude('shape-album').disabled=true;
  }
  function reviewPickDates(order){
	resetPickOrder();
	$jude('story-selected').open=true;
	return previewPickOrder(order);
  }
  function orderNote(text,title){
	const note=$jude('order-note');
	note.textContent=text;
	if(title){const b=el('strong');b.textContent=title;note.prepend(b);}
	note.focus({preventScroll:true});
	$jude('order').scrollIntoView({block:'nearest',behavior:'instant'});
  }
  async function previewPickOrder(order){
	renderAssistantStoryControls();
	const panel=pickOrder;
	if(!panel||panel.proposal||panel.pending)return;
	const text=$jude('order-text').value;
	let plan;
	try{
	  if(order)plan=panel.session.preview(order);
	  else{
		if(!panel.session.canAsk)return;
		panel.pending=new AbortController();
		renderAssistantStoryControls();orderNote(t('orderWait'));
		plan=await panel.session.ask(text,panel.pending.signal);
	  }
	}catch(error){
	  if(panel===pickOrder){
		panel.pending=null;renderAssistantStoryControls();
		if(panel===pickOrder)orderNote(t(error.code==='invalid_input'?'orderSize':'orderError'));
	  }
	  return;
	}
	if(panel!==pickOrder)return;
	panel.pending=null;
	if(plan.items)panel.proposal=plan;
	renderAssistantStoryControls();
	if(panel!==pickOrder)return;
	if(!plan.items){
	  orderNote(plan.order==='unchanged'?t('orderSame')+' '+t('orderRule'):t(plan.order==='clarify'?'orderWhich':'orderKeep'));
	  return;
	}
	$jude('order-preview').replaceChildren(...plan.items.map(item=>{
	  const row=el('li'),card=el('div'),img=el('img'),label=el('span'),date=el('span');
	  img.alt='';img.loading='lazy';img.onerror=()=>img.remove();img.src=safeMediaURL(item.id,'thumbnail');
	  label.textContent=assetLabel({id:item.id,kind:item.kind});
	  date.textContent=PhotoHousePrivateAssistant.selectionDates([item]).first||(panel.lang==='zh'?'日期未知':'Undated');
	  label.append(' ',date);card.append(img,label);row.append(card);return row;
	}));
	orderNote(t('orderRule'),t('orderPreview')+' · '+t(plan.order==='oldest_first'?'orderOld':'orderNew'));
  }
  function finishPickOrder(apply){
	renderAssistantStoryControls();
	const proposal=pickOrder?.proposal;
	if(!pickOrder||apply&&!proposal)return;
	resetPickOrder();
	if(apply){
	  assistantStorySerial++;assistantStoryNotice='';
	  try{proposal.apply();}catch{renderAssistantStoryControls();return;}
	}
	renderAssistantStoryControls();
	if(apply)orderNote(t('orderDone'));
	else $jude('order-old').focus();
  }
  function canStartAssistantAlbum(view){
	return !view.addMode&&!state.busy&&!albumState.draft&&!$('album-create').hidden;
  }
  function renderAssistantStoryControls(snapshot=chat?.state()){
	const panel=$jude('story-selection');if(!panel)return;
	const view=assistantStoryView(snapshot),order=new Map(view.selected.map((item,index)=>[item.id,index+1]));
	const held=snapshot?.heldPicks||0;
	const retry=$jude('retry-picks');
	retry.hidden=!snapshot?.retryPicks;
	retry.disabled=view.blocked;
	panel.hidden=!view.visible&&!held;
	const keep=$jude('keep-picks');
	keep.parentElement.hidden=view.addMode||!snapshot?.canKeepPicks;
	keep.disabled=keep.parentElement.hidden||view.blocked||!view.ready;
	keep.checked=snapshot?.keepPicks===true;
	panel.querySelector('[data-i18n="assistantStoryHelp"]').hidden=!!held;
	panel.toggleAttribute('data-review',assistantStoryNotice==='assistantStoryReviewHint'&&view.visible);
	$jude('story-selection-count').textContent=t(view.addMode?'assistantStoryAddCount':'assistantStoryCount')
	  .replace('{count}',String(held||view.selected.length)).replace('{limit}',String(view.limit));
	$jude('shape-story').disabled=!view.ready||view.blocked||!view.selected.length;
	const album=$jude('shape-album');
	album.hidden=!canStartAssistantAlbum(view);
	album.disabled=album.hidden||$jude('shape-story').disabled;
	const keepSearching=$jude('add-keep-searching');
	keepSearching.hidden=!assistantStoryTarget?.target.chapterNumber;
	keepSearching.disabled=keepSearching.hidden||$jude('shape-story').disabled;
	$jude('story-selection-clear').disabled=view.blocked||(!view.selected.length&&!held);
	$jude('story-selected').hidden=!view.selected.length;
	if(!view.selected.length)$jude('story-selected').open=false;
	renderPickOrder(view,snapshot);
	syncPlan();
	const list=$jude('story-selected-list');
	const preview=view.privateRoute&&!view.addMode&&snapshot.resultPageAvailable&&[1,2,3].includes(snapshot.currentResult?.version);
	const key=JSON.stringify([state.language,preview,view.selected.map(item=>[item.id,item.kind,item.taken_at,item.duration_sec])]);
	let restoreSelectionFocus=null;
	if(list.dataset.selection!==key){
	  const photos=view.selected.filter(item=>item.kind==='image').length,videos=view.selected.length-photos;
	  const counts=state.language==='zh'?[photos&&photos+' 张照片',videos&&videos+' 段视频']:
		[photos&&photos+(photos===1?' photo':' photos'),videos&&videos+(videos===1?' video':' videos')];
	  $jude('picks-breakdown').textContent=counts.filter(Boolean).join(' · ');
	  renderPickDetails(view.selected);
	  const active=document.activeElement,oldButtons=Array.from(list.querySelectorAll('button'));
	  if(oldButtons.includes(active))restoreSelectionFocus={id:active.dataset.selectionId,action:active.dataset.selectionAction,index:oldButtons.indexOf(active)};
	  list.dataset.selection=key;list.replaceChildren();
	  view.selected.forEach((item,index)=>{
		const li=el('li'),row=el('div'),label=el(preview?'button':'span'),actions=el('div');
		const time=window.PhotoHousePrivateAssistant?.resultVideoTime?.(item);
		const caption=assetLabel(item)+(time?' · '+time:'');
		row.className='assistant-story-selected-row';label.className='assistant-story-selected-label';label.textContent=caption;actions.className='assistant-story-selected-actions';
		if(preview){
		  const number=index+1;
		  label.type='button';label.dataset.selectionId=item.id;label.dataset.selectionAction='preview';
		  label.setAttribute('aria-label',t('assistantPickPreviewLabel').replace('{number}',String(number)).replace('{label}',caption));
		  onClick(label,()=>{
			if(!label.isConnected||list.dataset.selection!==key||label.disabled)return;
			const pick=assistantPickPreview(chat?.state(),{number});
			if(pick.button===label)void previewAssistantPick(pick);
		  });
		}
		for(const [action,icon,keyName] of [['earlier','↑','assistantStoryEarlier'],['later','↓','assistantStoryLater'],['remove','×','assistantStoryRemove']]){
		  const button=el('button');button.type='button';button.className='quiet';button.dataset.selectionId=item.id;button.dataset.selectionAction=action;
		  if(action==='remove')button.dataset.assetId=item.id;
		  const name=t(keyName).replace('{label}',assetLabel(item));button.textContent=icon;button.setAttribute('aria-label',name);button.title=name;
		  onClick(button,()=>{if(!button.isConnected||list.dataset.selection!==key)return;if(action==='remove')toggleAssistantStoryItem(item.id);else moveAssistantStoryItem(item.id,action==='earlier'?-1:1);});
		  actions.append(button);
		}
		row.append(label,actions);li.append(row);list.append(li);
	  });
	}
	for(const button of list.querySelectorAll('button')){
	  const index=view.selected.findIndex(item=>item.id===button.dataset.selectionId),action=button.dataset.selectionAction;
	  button.disabled=view.blocked||!view.ready||action==='earlier'&&index===0||action==='later'&&index===view.selected.length-1;
	}
	if(restoreSelectionFocus&&!view.blocked){
	  const buttons=Array.from(list.querySelectorAll('button')),same=buttons.filter(button=>button.dataset.selectionId===restoreSelectionFocus.id&&!button.disabled);
	  const nearby=buttons.slice(restoreSelectionFocus.index).find(button=>!button.disabled)||buttons.slice(0,restoreSelectionFocus.index).reverse().find(button=>!button.disabled);
	  const target=same.find(button=>button.dataset.selectionAction===restoreSelectionFocus.action)||
		same.find(button=>button.dataset.selectionAction!=='preview')||same[0]||nearby||$jude('results').querySelector('.assistant-story-pick:not(:disabled)');
	  target?.focus({preventScroll:true});
	}
	const filter=$jude('story-hide-existing'),hideExisting=assistantStoryTarget?.hideExisting===true;
	$jude('story-filter').hidden=!view.existingIds?.size;
	filter.checked=hideExisting;filter.disabled=view.blocked||!view.ready;
	const choices=$jude('results').querySelectorAll('.assistant-story-pick');let hidden=0;
	for(const input of choices){
	  const position=order.get(input.value),already=!!view.existingIds?.has(input.value);input.checked=!!position;input.disabled=view.blocked||!view.ready||already||!position&&view.selected.length>=view.limit;
	  const card=input.closest('.assistant-result');card.classList.toggle('assistant-result--selected',!!position);
	  card.hidden=hideExisting&&already;if(card.hidden)hidden++;
	  input.nextElementSibling.textContent=already?t('assistantStoryAlreadyInStory'):position?t('assistantStoryPicked').replace('{order}',String(position)):t(view.addMode?'assistantStoryPick':'assistantMediaPick');
	}
	const empty=$jude('story-page-empty'),notice=hidden>0&&hidden===choices.length?t('assistantStoryPageEmpty'):'';
	if(empty.textContent!==notice)empty.textContent=notice;
	syncViewerStoryChoice();
	syncAssistantStoryModeLabels();
	$jude('story-selection-status').textContent=held?t(retry.hidden?'assistantPicksWaiting':snapshot.storySelectionBusy?'assistantStoryChecking':'picksOffline'):!view.targetCurrent?t('assistantStoryTargetChanged'):assistantStoryHandoff?t('assistantStoryChecking'):assistantStoryNotice?t(assistantStoryNotice):view.limit>0&&view.selected.length>=view.limit?(view.addMode?t('assistantStoryAddLimit'):t('assistantStoryLimit')):'';
  }
  function moveAssistantStoryItem(id,direction){
	const view=assistantStoryView();if(!view.ready||view.blocked||![-1,1].includes(direction))return;
	const index=view.selected.findIndex(item=>item.id===id),next=index+direction;
	if(index<0||next<0||next>=view.selected.length)return;
	try{
	  if(view.privateRoute)chat.moveStoryItem(id,direction);
	  else{
		const entries=Array.from(assistantStoryLegacy.selected.entries()),[entry]=entries.splice(index,1);
		entries.splice(next,0,entry);assistantStoryLegacy.selected=new Map(entries);
	  }
	  assistantStorySerial++;assistantStoryNotice='assistantStoryReordered';renderAssistantStoryControls();
	}catch{clearAssistantStorySelection();$jude('story-selection-status').textContent=t('assistantStoryUnavailable');}
  }
  function toggleAssistantStoryItem(id){
	const view=assistantStoryView();if(!view.ready||view.blocked)return;
	const alreadySelected=view.selected.some(item=>item.id===id);
	if(view.existingIds?.has(id)||!alreadySelected&&view.selected.length>=view.limit)return;
	try{
	  if(view.privateRoute)chat.toggleStoryItem(id);
	  else if(assistantStoryLegacy.selected.has(id))assistantStoryLegacy.selected.delete(id);
	  else{const item=assistantStoryLegacy.turn.items.find(item=>item.id===id&&['image','video'].includes(item.kind));if(!item)return;assistantStoryLegacy.selected.set(id,item);}
	  assistantStorySerial++;assistantStoryNotice='';syncJude();
	}catch{clearAssistantStorySelection();$jude('story-selection-status').textContent=t('assistantStoryUnavailable');}
  }
  async function openAssistantStorySelection({keepSearching=false,asAlbum=false,offer=null}={}){
	if(pickOrder?.proposal||pickOrder?.pending)return;
	if(offer&&(!planCurrent(offer)||!offer.review))return;
	const view=assistantStoryView();if(!view.ready||view.blocked||!offer&&!view.selected.length)return;
	if(asAlbum&&!canStartAssistantAlbum(view))return;
	const addTarget=assistantStoryTarget;
	if(keepSearching&&!addTarget?.target.chapterNumber)return;
	if(addTarget&&view.selected.length>addTarget.limit){
	  assistantStoryNotice='assistantStoryAddFailed';
	  renderAssistantStoryControls();return;
	}
	const owner={account:state.profile?.account_id,library:state.library,generation:state.generation},serial=++assistantStorySerial;
	const operation={serial,owner,asAlbum,offer};assistantStoryHandoff=operation;
	const operationCurrent=()=>assistantStoryHandoff===operation&&assistantStorySerial===serial&&assistantBindingCurrent(owner)&&
	  (!offer||planCurrent(offer))&&
	  (!addTarget||assistantStoryTarget===addTarget);
	const current=()=>operationCurrent()&&(!addTarget||assistantStoryAddTargetCurrent(addTarget));
	$jude('story-selection-status').textContent=t('assistantStoryChecking');syncJude();
	try{
	  const workspace=addTarget||asAlbum?null:await loadStoryWorkspace(owner.generation);
	  if((!addTarget&&!asAlbum&&!workspace)||!current())return;
	  let chosen,profile;
	  if(offer)chosen=await offer.review.prepare(planIds());
	  else if(view.privateRoute)chosen=await chat.prepareStorySelection();
	  else{
		// Legacy assistant results use discovery v1. Recheck their exact source
		// fingerprint instead of silently rerunning the natural-language turn.
		const legacy=assistantStoryLegacy,context=legacy?.turn.context;
		if(!context||legacy.turn.version!==1)throw new Error('Unbound results');
		profile=await request('/auth/session',{epoch:owner.generation});
		if(!current()||profile.account_id!==owner.account||!profile.memberships?.some(member=>member.library_id===owner.library&&member.available===true))throw new Error('Changed access');
		const result=await request(`/libraries/${encodeURIComponent(owner.library)}/discovery/v1/search`,{method:'POST',epoch:owner.generation,
		  body:{binding:context.binding,fingerprint:context.fingerprint,filters:context.filters,page:1,page_size:20}});
		if(!current()||assistantStoryLegacy!==legacy||result.binding!==context.binding||result.fingerprint!==context.fingerprint||result.total!==context.total||!Array.isArray(result.items))throw new Error('Changed results');
		chosen=view.selected.map(selected=>{const item=result.items.find(item=>item.id===selected.id&&item.kind===selected.kind);if(!item)throw new Error('Changed item');return item;});
	  }
	  if(!current()||!Array.isArray(chosen)||!chosen.length||chosen.length>24||new Set(chosen.map(item=>item.id)).size!==chosen.length)return;
	  if(asAlbum){
		profile??=await request('/auth/session',{epoch:owner.generation});
		if(!current())return;
		if(!canStartAssistantAlbum(view)||profile.account_id!==owner.account||
		   !profile.memberships?.some(member=>member.library_id===owner.library&&member.available===true&&member.role==='owner')){
		  assistantStoryNotice='assistantAlbumUnavailable';
		  return;
		}
		closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
		const albums=$('albums-panel');
		albums.open=true;
		albums.querySelector('summary').focus({preventScroll:true});
		editAlbum(null,null,chosen.map(item=>item.id));
		return;
	  }
	  if(addTarget){
		const appended=await addTarget.target.append(chosen,current);
		if(!operationCurrent())return;
		if(!appended){assistantStoryNotice='assistantStoryAddFailed';return;}
		const nextTarget=appended.nextTarget;
		if(!keepSearching||!nextTarget){closeAssistantWorkspace({restoreFocus:true,restoreScroll:false});return;}
		assistantStoryTarget={...addTarget,target:nextTarget,existingIds:new Set(nextTarget.assetIds),limit:nextTarget.limit};
		clearAssistantStorySelection({keepResult:true});
		assistantStoryNotice='assistantStoryChapterAdded';
		syncJude();
		focusAfterChapterAdd(nextTarget.limit);
		return;
	  }
	  // Only the reviewed plan requests an outline. Saving stays explicit.
	  let direction=null;
	  if(view.privateRoute){try{direction=chat.storyDirectionCandidate?.()||null;}catch{direction=null;}}
	  const opened=workspace.fromResults(chosen,direction,offer?.plan.theme);
	  if(opened===true)closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	  else assistantStoryNotice='assistantStoryNotOpened';
	}catch(error){
	  if(current()){
		if(offer&&[429,500,502,503,504].includes(error.status)){
		  $jude('plan-note').textContent=t('planFailed');return;
		}
		if(view.privateRoute&&[429,500,502,503,504].includes(error.status)){
		  const latest=chat?.state(),picks=latest?.storySelection;
		  if(latest?.storySelectionReady&&picks?.length===view.selected.length&&
		      picks.every((item,index)=>item.id===view.selected[index].id&&item.kind===view.selected[index].kind)){
			assistantStoryNotice=addTarget?'assistantStoryAddRetry':'assistantPickRetry';
			return;
		  }
		}
		clearAssistantStorySelection();
		if(asAlbum)assistantStoryNotice='assistantAlbumUnavailable';
		else if(addTarget)assistantStoryNotice='assistantStoryAddFailed';
		else $jude('status').textContent=t('assistantStoryUnavailable');
		renderAssistantStoryControls();
		if(error.status===401||error.status===403)await failure(error,owner.generation);
	  }
	}finally{if(assistantStoryHandoff===operation)assistantStoryHandoff=null;syncJude();}
  }
  function focusAfterChapterAdd(limit){
	const snapshot=chat?.state(),sceneOpen=$jude('scene').open&&!$jude('scene').hidden;
	let focus=$jude('workspace-close');
	if(limit>0){
	  if(snapshot?.scenePageActive)focus=$jude('scene-page-return');
	  else if(snapshot?.resultPageActive)focus=$jude('result-page-return');
	  else if(sceneOpen)focus=$jude('scene-text').disabled?$jude('scene-back'):$jude('scene-text');
	  else if(!$jude('workspace-footer').hidden)focus=$jude('text');
	}
	focus.focus();
  }
  function renderAssistantTurn(turn,epoch,owner='legacy',completion=null) {
	if(!turn.result_page)privateResultRenderedPage=null;
	if(!turn.scene_page)privateSceneRenderedPage=null;
	stopAssistantSpeech();
	const hasSearchResults=turn.kind==='results'||turn.kind==='open';
	const items=hasSearchResults?turn.items:[];
	const root=$jude('results');root.replaceChildren();root.__assistantRenderedTurn=turn;root.__assistantRenderedEpoch=epoch;root.__assistantRenderedOwner=owner;root.__assistantRenderedTrailId=owner==='legacy'?(completion?.id??null):null;jude.items=items;
	const useStrip=(turn.kind==='results'||(owner==='private'&&turn.kind==='open'))&&turn.version!==4&&items.length>0;
	root.classList.toggle('assistant-results--strip',useStrip);
	root.removeAttribute('tabindex');root.removeAttribute('role');root.removeAttribute('aria-label');
	if(useStrip){root.tabIndex=0;root.setAttribute('role','region');root.setAttribute('aria-label',t('assistantStripLabel'));}
	root.scrollLeft=0;
	const privateSelection=chat?.state();
	if(!privateSelection?.activeThread&&!privateSelection?.capabilities?.server_owned_turns){
	  if(assistantStoryLegacy?.turn!==turn){assistantStorySerial++;assistantStoryLegacy=turn.kind==='results'?{turn,binding:{account:state.profile?.account_id,library:state.library,generation:epoch},selected:new Map()}:null;}
	}
	const summary=$jude('search-summary'),summaryItems=$jude('search-summary-items');
	if(summary&&summaryItems){summaryItems.replaceChildren();for(const line of hasSearchResults?assistantSearchLines(turn):[]){const item=el('li');item.textContent=line;summaryItems.append(item);}summary.hidden=summaryItems.childElementCount===0;}
	renderAssistantRefinements(turn,epoch,completion);
	renderAssistantSceneRanking(turn);
	$jude('reply').textContent=turn.reply;
	const privateSpeech=chat?.state(),privateReplyReady=jude.speech&&privateSpeech?.speechReady===true;
	const privateSpeechEnabled=privateSpeech?.capabilities?.reply_speech===true;
	$jude('speech').hidden=turn.version===4||!(privateSpeechEnabled?privateReplyReady&&privateSpeech.speechReplyBytes<=600:jude.speech&&turn.kind==='results'&&turn.context);
	$jude('play').dataset.i18n=privateReplyReady?'assistantPlayReply':'assistantPlay';$jude('play').textContent=t(privateReplyReady?'assistantPlayReply':'assistantPlay');
	if(turn.kind==='unsupported'&&!turn.reply)$jude('reply').textContent=t('assistantUnsupported');
	if(!turn.items.length&&turn.kind==='results'&&!turn.reply)$jude('reply').textContent=t('assistantNoResults');
	if(turn.kind==='memory_cards'){
	  // These are already validated, transient, scoped results. Render plain
	  // text only; reader actions require a separate protected handoff.
	  const currentPrivate=chat?.state();
	  const followupsReady=currentPrivate?.savedMemoryFollowupReady===true&&currentPrivate.currentResult===turn&&
		currentPrivate.activeThread?.thread_id&&currentPrivate.revision===currentPrivate.activeThread.revision&&
		jude.binding?.account===currentPrivate.account&&jude.binding?.library===currentPrivate.library&&
		jude.binding?.generation===epoch&&!state.locked;
	  const makeFollowup=(text,label)=>makeAssistantMemoryFollowup(text,label,turn,epoch,currentPrivate);
	  if(followupsReady){
		const actions=el('div');actions.className='assistant-memory-followups';actions.setAttribute('aria-label',state.language==='zh'?'继续询问已保存的回忆':'Ask about these saved memories');
		actions.dataset.followupKind='overview';actions.append(makeFollowup(t('assistantMemoryFollowupOverview'),t('assistantMemoryFollowupAllLabel')));root.append(actions);
	  }
	  for(const memory of turn.memory_cards){
		const card=el('article');card.className='assistant-result assistant-memory-card';
		card.dataset.memoryOrdinal=String(Array.from(turn.memory_cards).indexOf(memory));
		card.dataset.memoryKind=memory.kind;
		card.__assistantMemorySource=memory;
		const badge=el('p');badge.className='assistant-memory-kind';badge.textContent=t(memory.kind==='story'?'assistantMemoryStory':'assistantMemoryMemoir');
		const title=el('h3');title.textContent=memory.title;
		const excerpt=el('p');excerpt.className='assistant-memory-excerpt';excerpt.textContent=memory.excerpt;
		const source=el('p');source.className='fine assistant-memory-source';source.textContent=t('assistantMemorySource');
		card.append(badge,title,excerpt,source);
		const primaryActions=el('div');primaryActions.className='assistant-memory-primary-actions';
		const memoryOrdinal=Array.from(turn.memory_cards).indexOf(memory),memoryAction=turn.memory_action;
		const actionReady=currentPrivate?.savedMemoryActionReady===true&&currentPrivate.currentResult===turn&&
		  currentPrivate.activeThread?.revision===currentPrivate.revision&&currentPrivate.account===jude.binding?.account&&
		  currentPrivate.library===jude.binding?.library&&jude.binding?.generation===epoch&&!state.locked;
		if(actionReady&&memoryAction?.ordinal===memoryOrdinal&&['open','read_opening'].includes(memoryAction.type)){
		  const action=el('button');action.type='button';action.className='quiet assistant-memory-action';
		  action.textContent=t(memoryAction.type==='open'?'assistantMemoryActionOpen':'assistantMemoryActionRead');
		  action.dataset.actionType=memoryAction.type;action.dataset.ordinal=String(memoryOrdinal);
		  action.disabled=memoryAction.type==='open'?!!assistantStoryTarget||currentPrivate.savedMemoryReaderReady!==true:currentPrivate.savedMemoryReadingReady!==true;
		  onClick(action,()=>runAssistantMemoryAction(memory,turn,epoch,memoryAction,null,action));primaryActions.append(action);
		  if(action.disabled){const guidance=el('p');guidance.className='fine assistant-memory-action-guidance';guidance.textContent=t('assistantMemoryActionUnavailable');card.append(guidance);}
		}
		if(followupsReady){const actions=el('div');actions.className='assistant-memory-followups';actions.setAttribute('aria-label',state.language==='zh'?'关于这条回忆':'Ask about this memory');actions.dataset.followupKind='card';
		  const ordinal=Array.from(turn.memory_cards).indexOf(memory)+1;
		  const number=state.language==='en'?['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth'][ordinal-1]:String(ordinal);
		  if(number)actions.append(makeFollowup(t('assistantMemoryFollowupPreview').replace('{ordinal}',number),t('assistantMemoryFollowupSummaryLabel')),
			makeFollowup(t('assistantMemoryFollowupOutline').replace('{ordinal}',number),t('assistantMemoryFollowupChaptersLabel')));
		  card.append(actions);
		}
		if(privateSpeech?.savedMemoryReaderReady===true){const open=el('button');open.type='button';open.className='quiet assistant-memory-open';open.textContent=t(memory.kind==='story'?'assistantOpenSavedStory':'assistantOpenMemoir');open.disabled=!!assistantStoryTarget||privateSpeech.openingMemoryCard===true;onClick(open,()=>{void openPrivateMemoryCard(memory,turn,epoch,Array.from(turn.memory_cards).indexOf(memory),open);});primaryActions.append(open);}
		if(privateSpeech?.savedMemoryReadingReady===true){const read=el('button');read.type='button';read.className='quiet assistant-memory-opening';read.dataset.ordinal=String(Array.from(turn.memory_cards).indexOf(memory));read.textContent=t('assistantReadMemoryOpening');onClick(read,()=>{if(jude.memoryOpeningPlayback?.ordinal===Number(read.dataset.ordinal))stopAssistantSpeech(false);else void playAssistantMemoryOpening(memory,turn,epoch,Number(read.dataset.ordinal),read);});primaryActions.append(read);}
		if(privateSpeech?.savedMemorySegmentReadingAvailable===true){const help=el('p');help.className='fine assistant-memory-segment-help';help.textContent=t('assistantMemorySegmentHelp');help.hidden=privateSpeech.savedMemorySegmentReadingReady!==true;card.append(help);const status=el('p');status.className='fine assistant-memory-segment-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;card.append(status);const read=el('button');read.type='button';read.className='quiet assistant-memory-segment-reading';read.dataset.ordinal=String(Array.from(turn.memory_cards).indexOf(memory));read.textContent=t(memory.kind==='story'?'assistantReadMemoryStorySections':'assistantReadMemoryMemoirSections');onClick(read,()=>{const ordinal=Number(read.dataset.ordinal),current=jude.memorySegmentPlayback;if(current?.ordinal===ordinal&&current.turn===turn&&current.phase==='complete'&&current.segment+1<current.segmentCount)void playAssistantMemorySegment(memory,turn,epoch,ordinal,read,current.segment+1,current.segmentCount);else void playAssistantMemorySegment(memory,turn,epoch,ordinal,read);});primaryActions.append(read);const stop=el('button');stop.type='button';stop.className='quiet assistant-memory-segment-stop';stop.textContent=t('assistantStopMemorySegment');stop.hidden=true;stop.disabled=true;onClick(stop,()=>{if(jude.memorySegmentPlayback?.card===memory)stopAssistantSpeech(false);});primaryActions.append(stop);}
		if(primaryActions.childElementCount)card.append(primaryActions);
		root.append(card);
	  }
	}
	for(const [index,item] of items.entries()) {
	  const card=el('article');card.className='assistant-result';card.dataset.assetId=item.id;
	  const image=el('img');image.className='assistant-thumbnail';image.loading='lazy';image.alt=assetLabel(item);
	  const title=el('p');title.textContent=assetLabel(item);
	  if(!useStrip)card.append(image,title);
	  if(turn.version===4){const rank=el('p');rank.className='assistant-scene-rank';rank.textContent=t('assistantSceneRank').replace('{rank}',String((turn.scene_rank_start||1)+turn.items.indexOf(item)));card.append(rank);}
	  if(item.match&&typeof item.match.excerpt==='string'){const excerpt=el('p');excerpt.className='fine';excerpt.textContent=item.match.excerpt.slice(0,1200);card.append(excerpt);}
	  if(Array.isArray(item.match_reasons)&&item.match_reasons.length){const reasons=el('ul');reasons.className='assistant-match-reasons';for(const reason of item.match_reasons){const label=assistantMatchReason(reason,turn);if(label){const entry=el('li');entry.textContent=label;reasons.append(entry);}}if(reasons.childElementCount)card.append(reasons);}
	  const button=el('button');button.type='button';button.className='quiet';
	  const openLabel=t(item.kind==='video'?'assistantOpenVideo':'assistantOpen');
	  if(useStrip){
		button.classList.add('assistant-thumbnail-open');
		button.setAttribute('aria-label',openLabel);
		const ordinal=el('span');ordinal.className='assistant-thumbnail-number';
		ordinal.textContent=String((turn.result_page?((privateSelection?.resultPageResult?.page??1)-1)*20:0)+index+1);
		ordinal.id='assistant-thumbnail-number-'+index;button.setAttribute('aria-describedby',ordinal.id);
		const clock=window.PhotoHousePrivateAssistant?.resultVideoTime?.(item);
		const badge=el('span');badge.className='assistant-thumbnail-kind';badge.textContent=clock||openLabel;
		badge.setAttribute('aria-hidden','true');
		if(clock){
		  badge.classList.add('assistant-thumbnail-time');
		  const description=el('span');description.className='preview-status-sr-only';
		  description.id='assistant-thumbnail-time-'+index;
		  description.textContent=t('assistantVideoLength').replace('{time}',clock==='<0:01'?t('assistantSubsecond'):clock);
		  button.setAttribute('aria-describedby',ordinal.id+' '+description.id);
		  button.append(description);
		}
		button.append(image,ordinal,badge);card.prepend(button,title);
	  }else button.textContent=openLabel;
	  image.addEventListener('error',()=>{
		if(!card.isConnected||root.__assistantRenderedTurn!==turn||stale(epoch)||state.locked)return;
		const fallback=el('span');
		fallback.className='assistant-thumbnail assistant-thumbnail-unavailable';
		fallback.id='assistant-thumbnail-unavailable-'+index;
		fallback.dataset.i18n='previewMissing';fallback.textContent=t('previewMissing');
		image.replaceWith(fallback);
		const descriptions=[button.getAttribute('aria-describedby'),fallback.id].filter(Boolean);
		button.setAttribute('aria-describedby',descriptions.join(' '));
	  },{once:true});
	  image.src=safeMediaURL(item.id,'thumbnail');
	  onClick(button,()=>{
		if(!button.isConnected||root.__assistantRenderedTurn!==turn||stale(epoch)||state.locked||state.library!==jude.binding?.library)return;
		const frameSearch=assistantStoryTarget?assistantFrameSearchContext(turn,epoch,jude.items,button):null;
		if(assistantStoryTarget&&!assistantFrameSearchItemCurrent(frameSearch,item))return;
		reportAssistantOutcome(jude.turnReceipt,'open_requested');
		void openAsset(item,{sequence:frameSearch?.items||jude.items,origin:'assistant',frameSearch,
		  assistantReturn:assistantThumbnailReturn(turn,button)});
	  });
	  const actions=el('div');actions.className='assistant-actions assistant-result-actions';if(!useStrip)actions.append(button);
	  if(owner==='private'&&turn.kind==='results'&&[2,3].includes(turn.version)&&
		  privateSelection?.currentResult===turn&&turn.context&&item.match_reasons?.length){
		const ordinal=index+1;
		const why=el('button');why.type='button';why.className='quiet assistant-result-why';
		why.textContent=t('assistantWhyMatch');why.setAttribute('aria-label',t('assistantWhyMatchLabel').replace('{n}',String(ordinal)));
		onClick(why,()=>{
		  const snapshot=chat?.state();
		  if(!why.isConnected||stale(epoch)||state.locked||scenePageBusy(snapshot)||
			  root.__assistantRenderedTurn!==turn||snapshot?.currentResult!==turn||
			  snapshot.account!==state.profile?.account_id||snapshot.library!==state.library)return;
		  fillAssistantSearchDraft(assistantMatchQuestion(ordinal),'assistantFollowupDraftReady');
		});
		actions.append(why);
	  }
	  if(actions.childElementCount)card.append(actions);root.append(card);
	  if(turn.kind==='results'&&['image','video'].includes(item.kind)){
		const label=el('label');label.className='assistant-story-choice';
		const input=el('input');input.type='checkbox';input.className='assistant-story-pick';input.value=item.id;
		const text=el('span');text.textContent=t(assistantStoryTarget?'assistantStoryPick':'assistantMediaPick');
		input.addEventListener('change',()=>{if(!input.isConnected||stale(epoch)||root.__assistantRenderedTurn!==turn)return;toggleAssistantStoryItem(item.id);});
		label.append(input,text);card.append(label);
	  }
	}
	renderAssistantStoryControls(chat?.state());
	const reveal=useStrip&&!turn.result_page;
	root.__assistantRevealPending=reveal&&owner==='private'&&chatBusy&&
	  $jude('workspace-dialog').open&&(assistantRestoreGate!==null||!$jude('voice-session').hidden);
	placeAssistantResults(privateSelection,{revealThumbnails:reveal&&!root.__assistantRevealPending});
	// Measure the completed row after its results have moved into the modal.
	if(completion?.followLatest&&!stale(epoch)&&assistantBindingCurrent(jude.binding)&&
	  jude.turnTrail.at(-1)?.id===completion.id){
	  const list=$jude('turn-trail-list');
	  if(assistantTrailScroller(list)!==list&&list.lastElementChild?.dataset.assistantTurnId===String(completion.id)){
		revealAssistantTrailTail(list);
	  }
	}
	if(turn.effect?.type==='open_asset') {
	  const index=turn.items.findIndex(candidate=>candidate.id===turn.effect.asset_id);
	  if(index>=0&&turn.kind==='open'&&!stale(epoch)&&!state.locked){
		if(jude.voiceSession.phase!=='idle')endAssistantVoice();
		const button=root.children[index]?.querySelector('.assistant-thumbnail-open');
		reportAssistantOutcome(jude.turnReceipt,'open_requested');
		void openAsset(turn.items[index],{sequence:turn.items,origin:'assistant',
		  assistantReturn:button?assistantThumbnailReturn(turn,button):null});
	  }
	}
  }
  function retainVoiceRequestForReview(text,voiceToken,statusKey='assistantVoiceNeedsReview'){
	const binding=jude.voiceSession.binding;
	if(!Number.isSafeInteger(voiceToken)||!voiceCurrent(voiceToken,binding))return;
	const recognized=typeof text==='string'?text.trim():'';
	if(recognized){
	  jude.voicePendingText=recognized;jude.voicePendingStatusKey=statusKey;
	  if(!$jude('text').value.trim()||$jude('text').value===recognized)$jude('text').value=recognized;
	  renderAssistantTrail({followLatest:true});
	}
	$jude('status').textContent=t(statusKey);
	pauseAssistantVoice(statusKey==='assistantThreadFull'?statusKey:'assistantVoiceReview');
  }
  async function submitAssistant(event,overrideText=null,voiceToken=null,agent=false) {
	event?.preventDefault();
	if(changedAssistantResult(chat?.state()))return;
	if(assistantRestoreGate||assistantNeedsRestore){retainVoiceRequestForReview(overrideText,voiceToken);return;}
	if(Number.isSafeInteger(voiceToken)&&!voiceCurrent(voiceToken))return;
	if(jude.busy||jude.pendingTurn||assistantRecoveryPending()||jude.transcriptReviewPending||jude.capture||jude.captureStarting||jude.transcribing||state.locked||!state.profile||!state.library){retainVoiceRequestForReview(overrideText,voiceToken);return;}
	const pageState=chat?.state();
	if(overrideText===null&&voiceToken===null&&personalCommand($jude('text').value,false))return;
	if(event&&overrideText===null&&voiceToken===null&&!agent){
	  const paging=typedAssistantPageAction(pageState);
	  if(paging){
		const send=$jude('send');
		if(paging.disabled||event.submitter!==send||send.disabled||send.hidden||document.hidden)return;
		if(paging.pick)return previewAssistantPick(paging.pick,{typed:true});
		if(paging.picks||paging.story||paging.order){
		  if(scenePageBusy(pageState)||!canReviewAssistantPicks(pageState))return;
		  chat.setDraft('');$jude('text').value='';syncJude();
		  if(paging.order)return reviewPickDates(paging.order);
		  if(paging.story)return reviewStoryPicks(pageState,pageState.draft);
		  revealAssistantPicks(pageState,true,paging.pickDetail);return;
		}
		if(paging.thumbnail){
		  if(!resultPageActionAllowed(pageState))return;
		  if(!pageState.resultPageActive)return previewAssistantFirstItem(pageState.currentResult,paging.number);
		  chat.setDraft('');$jude('text').value='';syncJude();
		  paging.thumbnail.click();return;
		}
		return moveAssistantResultPage(event,paging.step);
	  }
	  if(pageState?.resultPageActive)return submitPageFollowup(event,pageState);
	}
	if(pageState?.scenePageActive||pageState?.scenePageLoading||pageState?.resultPageActive||pageState?.resultPageLoading){retainVoiceRequestForReview(overrideText,voiceToken);return;}
	const text=(typeof overrideText==='string'?overrideText:$jude('text').value).trim();if(!text){retainVoiceRequestForReview(overrideText,voiceToken);return;}
	if(new TextEncoder().encode(text).length>1024){retainVoiceRequestForReview(text,voiceToken,'assistantTextTooLong');$jude('status').textContent=t('assistantTextTooLong');return;}
	const privateScope=chat?.state(),privateRoute=!!(privateScope?.activeThread||privateScope?.capabilities?.server_owned_turns);
	if(privateScope?.threadFull){retainVoiceRequestForReview(overrideText,voiceToken,'assistantThreadFull');return;}
	if(privateRoute&&privateScope?.capabilities?.server_owned_turns!==true){$jude('status').textContent=t('assistantPrivateSearchOffline');retainVoiceRequestForReview(text,voiceToken,'assistantPrivateSearchOffline');return;}
	if(agent&&(!privateRoute||privateScope?.agentAvailable!==true)){$jude('status').textContent=t('assistantPrivateSearchOffline');retainVoiceRequestForReview(text,voiceToken,'assistantPrivateSearchOffline');return;}
	clearAssistantStorySelection({preservePrivate:privateRoute});
	const send=$jude('send'),composer=$jude('text');
	if(event?.submitter===send&&document.activeElement===send)composer.focus({preventScroll:true});
	if(privateRoute){
	  const parentRequestId=checkedTranscriptParent(jude.transcriptRequestId);
	  await submitPrivateAssistant(text,voiceToken,agent,parentRequestId);return;
	}
	stopAssistantSpeech();
	const epoch=state.generation,binding=Object.freeze({library:String(state.library),account:String(state.profile.account_id),generation:epoch});
	const bindingKey=JSON.stringify(binding);
	if(JSON.stringify(jude.binding)!==bindingKey){
	  const sameTrailScope=jude.binding?.account===binding.account&&jude.binding?.library===binding.library;
	  jude.context=null;jude.items=[];
	  if(!sameTrailScope){jude.turnTrail=[];jude.turnTrailHasNewer=false;}
	  jude.binding=binding;$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();renderAssistantTrail();
	}
	const requestId=assistantRequestId(),receipt={id:requestId,operation:'turn',tracking:'unknown',status:null,binding};
	writeAssistantRecoveryPointer(requestId,binding);
	const context=jude.context===null?null:JSON.parse(JSON.stringify(jude.context));
	if(context){const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value;};freeze(context);}
	const pending=Object.freeze({text,context,parentRequestId:jude.transcriptRequestId,requestId,binding,receipt});
	const attempt={pending,controller:new AbortController()};
	jude.pendingTurn=pending;jude.receipt=receipt;jude.turnReceipt=receipt;jude.turnRequestId=null;
	jude.items=[];$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();
	jude.turnAttempt=attempt;jude.controller=attempt.controller;jude.busy=true;$jude('speech').hidden=true;$jude('status').textContent=t('assistantWorking');
	showAssistantReceipt(receipt,'assistantReceiptUnknown');syncJude();
	const parentRequestId=pending.parentRequestId,extraHeaders={'X-PhotoHouse-Request-Id':requestId};if(parentRequestId)extraHeaders['X-PhotoHouse-Parent-Request-Id']=parentRequestId;
	try {
	  const turnPromise=request('/assistant/v1/turns',{method:'POST',body:{library_id:binding.library,text:pending.text,context:pending.context},epoch,signal:attempt.controller.signal,extraHeaders,onResponse:response=>recordAssistantResponse(response,receipt)});
	  if(!Number.isSafeInteger(voiceToken)&&$jude('text').value.trim()===text)$jude('text').value='';
	  syncJude();
	  const turn=await turnPromise;
	  if(jude.turnAttempt!==attempt||!currentAssistantPending(pending))return;
	  if(!validAssistantTurn(turn))throw new Error('Invalid assistant response');
	  jude.pendingTurn=null;jude.context=turn.context;jude.binding=binding;
	  const completion=rememberAssistantTurn(pending.text,turn);
	  if(receipt.tracking==='enabled'&&receipt.status==='succeeded')jude.turnRequestId=requestId;
	  jude.transcriptRequestId=null;
	  showAssistantReceipt(receipt,receipt.status?assistantReceiptLabel(receipt.status):'assistantReceiptSucceeded');
	  reportAssistantOutcome(receipt,'displayed');renderAssistantTurn(turn,epoch,'legacy',completion);clearAssistantRecoveryPointer(requestId);$jude('status').textContent='';
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)){
		if(turn.kind==='results'&&turn.items.length>0&&turn.context&&jude.speech){jude.voiceSession.phase='speaking';syncJude();}
		else pauseAssistantVoice('assistantVoiceReview');
	  }
	} catch(error) {
	  if(jude.turnAttempt!==attempt||!currentAssistantPending(pending))return;
	  if(error.name==='AbortError'){$jude('status').textContent=t('assistantPendingUnknown');if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))retainVoiceRequestForReview(text,voiceToken,'assistantPendingUnknown');return;}
	  if(receipt.status==='failed')reportAssistantOutcome(receipt,'failed');
	  const statusKey=error.message==='Invalid assistant response'?'assistantInvalid':assistantErrorKey(error);$jude('status').textContent=t(statusKey);
	  renderAssistantPending(pending);
	  if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))retainVoiceRequestForReview(text,voiceToken,statusKey);
	} finally {
	  if(jude.turnAttempt===attempt){jude.busy=false;jude.controller=null;jude.turnAttempt=null;syncJude();if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)&&jude.voiceSession.phase==='speaking')void playAssistantSpeech(voiceToken);}
	}
  }

  let renderedConversationPicker=null,recentChatList=null,privatePanelVisit=0;
  // Only the explicit All chats action may surface recent questions. The
  // listing comes from the same authorized read as the regular picker.
  function chatListView(snapshot){
	if(!recentChatList||recentChatList.visit!==assistantWorkspaceVisit||recentChatList.epoch!==state.generation||
	   !$jude('private-management').open||state.locked||!snapshot||snapshot.locked||!snapshot.capabilities?.thread_search)return '';
	if(recentChatList.failed)return snapshot.filteringThreads?'retry':'';
	return snapshot.capabilities.thread_labels&&snapshot.questionSearch&&!snapshot.filteringThreads&&snapshot.threadPage===1?'recent':'';
  }
  function renderConversationPicker(snapshot,selected){
	const select=$jude('private-select');
	const current=!state.locked&&!snapshot.locked&&snapshot.account===state.profile?.account_id&&
	  snapshot.library===state.library;
	const rows=current?snapshot.threads:[];
	if(!current)selected='';
	const fallback=selected&&!rows.some(thread=>thread.thread_id===selected)?selected:'';
	const prior=renderedConversationPicker;
	const browse=current&&chatListView(snapshot);
	const recent=browse==='recent';
	if(!browse)recentChatList=null;
	const preview=current&&snapshot.questionSearch&&(snapshot.filteringThreads||recent);
	const unchanged=prior?.generation===state.generation&&prior.language===state.language&&
	  prior.recent===recent&&(!recent||prior.selected===selected)&&
	  prior.preview===preview&&prior.fallback===fallback&&prior.rows.length===rows.length&&rows.every((row,index)=>row===prior.rows[index]);
	if(!unchanged){
	  const option=new Option(t('assistantPrivateSelect'),'');
	  const dates=new Intl.DateTimeFormat(state.language==='zh'?'zh-CN':'en',{
		month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
	  const labels=rows.map(thread=>{
		const label=['related','comparison','day'].includes(snapshot.recallOutcome)&&thread.label?
		  t('recallQuestion').replace('{question}',()=>thread.label):thread.label;
		return {label,updated:dates.format(new Date(thread.updated_at))};
	  });
	  const options=rows.map(({thread_id},index)=>{
		const {label,updated}=labels[index];
		return new Option(label?`${label} · ${updated}`:updated,thread_id);
	  });
	  if(fallback)options.push(new Option(t('assistantPrivateCurrentLabel'),fallback));
	  select.replaceChildren(option,...options);
	  const matches=$jude('private-matches');
	  matches.replaceChildren();
	  if(preview)for(const [index,option] of options.entries()){
		if(index===rows.length||matches.childElementCount===3)break;
		if(recent&&option.value===selected)continue;
		const button=el('button');button.type='button';button.className='quiet';
		button.setAttribute('aria-describedby','assistant-private-thread-search-status');
		const {label,updated}=labels[index];
		const copy=el('span');copy.className='assistant-private-match-copy';
		if(label){const question=el('span');question.dir='auto';question.textContent=label;copy.append(question);}
		// A chat's update time can be years away from the day the user
		// remembers. Only show it here to distinguish identical excerpts.
		const byDay=snapshot.recallOutcome==='day';
		if(!byDay||labels.some((row,i)=>i!==index&&row.label===label)){
		  const time=el('time');time.dateTime=rows[index].updated_at;
		  time.textContent=byDay?t('recallChatUpdated').replace('{time}',updated):updated;
		  copy.append(time);
		}
		const action=el('span');action.className='assistant-private-match-action';action.textContent=t('recallOpen');
		button.append(copy,action);
		onClick(button,async()=>{
		  if(!button.disabled&&button.isConnected&&!select.disabled&&option.isConnected){
			if(option.value===select.value){chat.dismissSuggestions();$jude('private-management').open=false;$jude('text').focus();}
			else{
			  const epoch=state.generation,visit=assistantWorkspaceVisit,restoreFocus=document.activeElement===button;
			  action.textContent=t('recallOpen');
			  const retry=await readPrivateAssistant(option.value);
			  if(retry&&button.isConnected&&!button.disabled&&!stale(epoch)&&visit===assistantWorkspaceVisit&&
				 !document.hidden&&privateManagement.open){
				action.textContent=t('recallOpenAgain');
				if(restoreFocus&&[button,document.body,$jude('workspace-content'),$jude('workspace-dialog')].includes(document.activeElement)){
				  button.focus({preventScroll:true});revealThreadSearch(button);
				}
				return;
			  }
			  if(restoreFocus&&!stale(epoch)&&visit===assistantWorkspaceVisit&&
				 chat?.state().activeThread?.thread_id===option.value&&
				 (document.activeElement===button||document.activeElement===document.body)){
				const target=$jude(chat.state().pendingTurn?'private-recover':'text');
				if(!target.disabled&&target.getClientRects().length)target.focus();
			  }
			}
		  }
		});
		matches.append(button);
	  }
	  renderedConversationPicker={generation:state.generation,language:state.language,rows,fallback,preview,recent,selected};
	}
	if(select.value!==selected)select.value=selected;
  }
  function renderPrivateAssistant(snapshot){
	if(snapshot?.locked&&personalReview)clearPersonalReview();
	if(suspendedQuestion&&(snapshot?.locked||snapshot?.activeThread||snapshot?.pendingCreation))takeQuestion();
	if(!snapshot?.currentResult&&!snapshot?.scenePageResult){
	  const results=$jude('results');
	  if(results?.__assistantRenderedTurn&&results.__assistantRenderedOwner==='private'){
		stopAssistantSpeech();jude.context=null;jude.items=[];
		results.replaceChildren();results.__assistantRenderedTurn=null;results.__assistantRenderedEpoch=null;
		$jude('reply').textContent='';$jude('speech').hidden=true;clearAssistantSearchSummary();
	  }
	}
	if(snapshot?.scenePageResult){
	  if(privateSceneRenderedPage!==snapshot.scenePageResult){const saved=snapshot.currentResult,page=snapshot.scenePageResult;
		const turn={...saved,items:page.items,total:page.total,has_more:page.has_more,scene_page:true,scene_rank_start:(page.page-1)*20+1};
		renderAssistantTurn(turn,state.generation,'private');privateSceneRenderedPage=page;
	  }
	}else if(privateSceneRenderedPage){privateSceneRenderedPage=null;$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();}
	if(snapshot?.resultPageResult){
	  if(privateResultRenderedPage!==snapshot.resultPageResult){const page=snapshot.resultPageResult;
		renderAssistantTurn({...snapshot.currentResult,items:page.items,total:page.total,has_more:page.has_more,result_page:true},state.generation,'private');privateResultRenderedPage=page;
	  }
	}else if(privateResultRenderedPage){privateResultRenderedPage=null;$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();}
	renderAssistantSceneControls(snapshot);
	renderAssistantResultPages(snapshot);
	renderAssistantStoryControls(snapshot);
	placeAssistantResults(snapshot);
	const voice=jude.voiceSession;
	if(voice.resultPage&&voice.phase!=='paused'&&voice.phase!=='idle'&&boundAssistantResultPage(snapshot)!==voice.resultPage)
	  pauseAssistantVoice('assistantVoicePageChanged');
	if(!$jude('private'))return;
	const searchPerspective=$jude('search-perspective'),perspective=snapshot.capabilities?.search?.perspective;
	if(searchPerspective){searchPerspective.hidden=![2,3].includes(snapshot.capabilities?.search?.version);searchPerspective.textContent=searchPerspective.hidden?'':perspective?.label?t('assistantSearchPerspective').replace('{label}',perspective.label):t('assistantSearchPerspectiveDefault');}
	if(assistantMemoryActionTarget&&snapshot.currentResult!==assistantMemoryActionTarget.turn){
	  const oldTarget=$jude('results')?.querySelector('.assistant-memory-card--action-target');
	  oldTarget?.classList.remove('assistant-memory-card--action-target');oldTarget?.removeAttribute('aria-current');assistantMemoryActionTarget=null;
	}
	const followupBlocked=!snapshot.savedMemoryFollowupReady||!!snapshot.pendingTurn||!!snapshot.pendingCreation||snapshot.openingMemoryCard===true||chatBusy;
	for(const button of $jude('results').querySelectorAll('.assistant-memory-followup'))button.disabled=followupBlocked;
	const memoryScope=JSON.stringify([snapshot.account,snapshot.library,state.generation]);
	const memorySpeech=snapshot.savedMemoryAvailable===true&&snapshot.savedMemorySpeechAvailable===true;
	const memorySpeechLost=privateMemorySpeechScope===memoryScope&&privateMemorySpeechEnabled&&!memorySpeech;
	privateMemorySpeechScope=memoryScope;privateMemorySpeechEnabled=memorySpeech;
	if(memorySpeechLost&&snapshot.currentResult?.kind==='memory_cards')queueMicrotask(()=>{
	  const current=chat?.state();
	  if(current&&JSON.stringify([current.account,current.library,state.generation])===memoryScope&&
		  current.currentResult?.kind==='memory_cards'&&
		  !(current.savedMemoryAvailable&&current.savedMemorySpeechAvailable)){
		endAssistantVoice();stopAssistantSpeech();$jude('speech').hidden=true;syncJude();
	  }
	});
	if(jude.memoryOpeningPlayback&&(!snapshot.savedMemoryReadingReady||snapshot.currentResult!==jude.memoryOpeningPlayback.turn||jude.memoryOpeningPlayback.actionBound&&snapshot.savedMemoryActionsAvailable!==true))stopAssistantSpeech();
	if(jude.voiceReading&&!voiceMemorySourceCurrent(jude.voiceReading,snapshot))pauseAssistantVoice('assistantVoiceReadingUnavailable');
	if(jude.memorySegmentPlayback&&(!snapshot.savedMemorySegmentReadingReady||snapshot.currentResult!==jude.memorySegmentPlayback.turn||snapshot.activeThread?.revision!==snapshot.revision))stopAssistantSpeech();
	if(snapshot.currentResult?.kind==='memory_cards'){
	  const turn=snapshot.currentResult,epoch=state.generation;
	  for(const card of $jude('results').querySelectorAll('.assistant-memory-card')){
		const ordinal=Number(card.dataset.memoryOrdinal);if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>=turn.memory_cards.length)continue;
		const memory=turn.memory_cards[ordinal];let reader=card.querySelector('.assistant-memory-open');
		if(snapshot.savedMemoryReaderReady){
		  if(!reader){reader=el('button');reader.type='button';reader.className='quiet assistant-memory-open';onClick(reader,()=>{void openPrivateMemoryCard(memory,turn,epoch,ordinal,reader);});ensureAssistantMemoryPrimaryActions(card).append(reader);}
		  reader.textContent=t(memory.kind==='story'?'assistantOpenSavedStory':'assistantOpenMemoir');reader.hidden=false;reader.disabled=!!assistantStoryTarget||snapshot.openingMemoryCard===true;
		}else if(reader)reader.hidden=true;
		let button=card.querySelector('.assistant-memory-opening');
		if(snapshot.savedMemoryReadingReady){
		  if(!button){button=el('button');button.type='button';button.className='quiet assistant-memory-opening';button.dataset.ordinal=String(ordinal);onClick(button,()=>{if(jude.memoryOpeningPlayback?.ordinal===ordinal)stopAssistantSpeech(false);else void playAssistantMemoryOpening(memory,turn,epoch,ordinal,button);});ensureAssistantMemoryPrimaryActions(card).append(button);}
		  button.hidden=false;
		}else if(button)button.hidden=true;
		let segmentHelp=card.querySelector('.assistant-memory-segment-help'),segmentStatus=card.querySelector('.assistant-memory-segment-status'),segmentButton=card.querySelector('.assistant-memory-segment-reading'),segmentStop=card.querySelector('.assistant-memory-segment-stop');
		if(snapshot.savedMemorySegmentReadingAvailable){
		  if(!segmentHelp){segmentHelp=el('p');segmentHelp.className='fine assistant-memory-segment-help';card.append(segmentHelp);}
		  segmentHelp.textContent=t('assistantMemorySegmentHelp');segmentHelp.hidden=snapshot.savedMemorySegmentReadingReady!==true;
		  if(!segmentStatus){segmentStatus=el('p');segmentStatus.className='fine assistant-memory-segment-status';segmentStatus.setAttribute('role','status');segmentStatus.setAttribute('aria-live','polite');segmentStatus.hidden=true;card.append(segmentStatus);}
		  if(!segmentButton){segmentButton=el('button');segmentButton.type='button';segmentButton.className='quiet assistant-memory-segment-reading';segmentButton.dataset.ordinal=String(ordinal);onClick(segmentButton,()=>{const current=jude.memorySegmentPlayback;if(current?.ordinal===ordinal&&current.turn===turn&&current.phase==='complete'&&current.segment+1<current.segmentCount)void playAssistantMemorySegment(memory,turn,epoch,ordinal,segmentButton,current.segment+1,current.segmentCount);else void playAssistantMemorySegment(memory,turn,epoch,ordinal,segmentButton);});ensureAssistantMemoryPrimaryActions(card).append(segmentButton);}
		  segmentButton.hidden=false;
		  if(!segmentStop){segmentStop=el('button');segmentStop.type='button';segmentStop.className='quiet assistant-memory-segment-stop';onClick(segmentStop,()=>{if(jude.memorySegmentPlayback?.card===memory)stopAssistantSpeech(false);});ensureAssistantMemoryPrimaryActions(card).append(segmentStop);}
		  segmentStop.hidden=true;segmentStop.disabled=true;
		}else{if(segmentHelp)segmentHelp.hidden=true;if(segmentStatus)segmentStatus.hidden=true;if(segmentButton)segmentButton.hidden=true;if(segmentStop){segmentStop.hidden=true;segmentStop.disabled=true;}}
	  }
	}
	for(const card of $jude('results').querySelectorAll('.assistant-memory-card')){
	  const ordinal=Number(card.dataset.memoryOrdinal),turn=snapshot.currentResult,memory=turn?.memory_cards?.[ordinal];
	  if(memory&&snapshot.savedMemorySegmentReadingAvailable)ensureMemoryVoiceButton(card,memory,turn,state.generation,ordinal);
	}
	ensureAssistantMemoryFollowups(snapshot);syncMemoryOpeningControls();syncMemorySegmentControls();
	for(const button of $jude('results')?.querySelectorAll('.assistant-memory-action')||[]){
	  const open=button.dataset.actionType==='open';
	  button.disabled=chatBusy||!snapshot.savedMemoryActionReady||
		(open?snapshot.savedMemoryReaderReady!==true:snapshot.savedMemoryReadingReady!==true)||jude.voiceSession.phase!=='idle'||assistantStoryTarget&&open;
	}
	if(snapshot.locked&&!state.locked&&state.profile){
	  const epoch=state.generation;
	  queueMicrotask(()=>{
		if(stale(epoch)||!chat?.state().locked)return;
		// A workspace denial clears this view but cannot clear an expired
		// HttpOnly cookie. Reuse the session check on the next explicit
		// sign-in. Never replay the denied request or resubmit credentials.
		invalidate();
		showAuth();
		state.sessionCheckFailed=true;
		status('checkLibrarySession');
	  });
	}
	const available=snapshot.capabilities?.available===true&&snapshot.capabilities?.threads===true;
	const turnAvailable=snapshot.capabilities?.server_owned_turns===true;
	if(snapshot.activeThread&&!turnAvailable&&jude.voiceSession.phase!=='idle')queueMicrotask(()=>{if(chat?.state().activeThread&&chat.state().capabilities?.server_owned_turns!==true)endAssistantVoice();});
	$jude('private').hidden=!available;
	const selected=snapshot.activeThread?.thread_id||'';
	syncPrivateManagement(snapshot);
	renderConversationPicker(snapshot,selected);
	const voiceActive=jude.voiceSession.phase!=='idle';
	const blocked=!!assistantStoryHandoff||snapshot.storySelectionBusy===true||chatBusy||!!snapshot.pendingTurn||!!snapshot.pendingCreation||voiceActive||state.locked||snapshot.locked;
	syncPrivateThreadControls(snapshot,blocked);
	const latest=$jude('private-continue-latest');
	latest.hidden=!available||state.locked||snapshot.locked||Boolean(selected)||snapshot.filteringThreads||snapshot.threadPage>1||!snapshot.threads.length||Boolean(assistantStoryTarget);
	latest.disabled=blocked||jude.busy;
	labelContinueQuestion(!latest.hidden&&!!listedQuestionThread(snapshot));
	const reopened=available&&!state.locked&&!snapshot.locked&&snapshot.pendingTurn?.mode==='reopened';
	const recover=$jude('private-recover');
	recover.hidden=!snapshot.pendingTurn;
	recover.dataset.i18n=reopened?'assistantPrivateCheckRequest':'assistantPrivateRecover';
	recover.textContent=t(recover.dataset.i18n);
	const discard=$jude('private-discard-reply');
	discard.hidden=!available||snapshot.locked||state.locked||snapshot.pendingTurn?.status!=='pending'||snapshot.capabilities?.discard_pending!==true;
	discard.disabled=chatBusy;
	$jude('private-submitted').hidden=!reopened;
	const submittedText=$jude('private-submitted-text');
	const sentQuestion=reopened?snapshot.pendingTurn.text:'';
	if(submittedText.textContent!==sentQuestion)submittedText.textContent=sentQuestion;
	const abandonHelp=$jude('private-abandon-help');
	abandonHelp.dataset.i18n=reopened?'assistantPrivateAbandonReopened':'assistantPrivateAbandonHelp';
	abandonHelp.textContent=t(abandonHelp.dataset.i18n);
	$jude('private-reconcile').hidden=!snapshot.pendingCreation;
	const creationHelp=$jude('private-creation-help');
	creationHelp.hidden=!snapshot.pendingCreation||chatBusy||!!snapshot.activeThread||
	  !snapshot.draft&&!jude.voicePendingText;
	if(creationHelp.hidden)$jude('private-reconcile').removeAttribute('aria-describedby');
	else $jude('private-reconcile').setAttribute('aria-describedby',creationHelp.id);
	$jude('private-abandon').hidden=!snapshot.pendingTurn;
	$jude('private-abandon').disabled=chatBusy;
	if(!snapshot.pendingTurn||$jude('private-abandon-confirm').dataset.requestId!==snapshot.pendingTurn.request_id)$jude('private-abandon-confirm').hidden=true;
	$jude('private-abandon-yes').disabled=chatBusy;
	if(snapshot.pendingCreation?.thread_id!==privateCreationRetryId)privateCreationRetryId=null;
	$jude('private-retry-creation').hidden=!privateCreationRetryId;
	$jude('private-retry-creation').disabled=chatBusy;
	$jude('private-recover').disabled=chatBusy;
	$jude('private-reconcile').disabled=chatBusy;
	$jude('private-delete').hidden=!selected;
	if(!selected)$jude('private-delete-confirm').hidden=true;
	$jude('private-locale').value=snapshot.preferences?.locale||'';
	$jude('private-reply-length').value=snapshot.preferences?.reply_length||'';
	$jude('private-voice-pace').value=snapshot.preferences?.voice_pace||'normal';
	const history=snapshot.historyDetail,refresh=snapshot.historyRefreshRequired===true;
	$jude('private-load-older').hidden=!available||!snapshot.capabilities?.history_paging||!history?.has_older_exchanges||refresh;
	$jude('private-load-older').disabled=blocked||snapshot.historyLoading===true;
	$jude('private-reload-history').hidden=!available||!refresh;
	$jude('private-reload-history').disabled=blocked;
	$jude('private-older').hidden=!history?.has_older_exchanges||!!snapshot.capabilities?.history_paging;
	if(available&&!turnAvailable)$jude('private-status').textContent=t('assistantPrivateSearchOffline');
	if(!available){$jude('private-status').textContent='';$jude('private-older').hidden=true;}
  }

  function syncPrivateThreadControls(snapshot,blocked){
	// A delayed voice header moves the first row by a full tap target.
	// The optional reading controls may still load after this row is ready.
	const headerPending=assistantHeaderEpoch===state.generation;
	// A summary has no disabled state. Show it once it is safe to tap.
	$jude('private-management').hidden=headerPending;
	blocked=blocked||headerPending;
	for(const id of ['assistant-private-new','assistant-private-locale','assistant-private-reply-length','assistant-private-voice-pace','assistant-private-delete','assistant-private-delete-confirm'])$(id).disabled=blocked;
	const form=$jude('private-thread-search'),clear=$jude('private-thread-clear');
	const matches=$jude('private-thread-search-status'),filtering=snapshot?.filteringThreads===true;
	form.hidden=snapshot?.capabilities?.thread_search!==true||snapshot.locked||state.locked;
	const label=$jude('private-thread-query-label'),labelKey=snapshot?.recallAvailable?'recallTopic':
	  snapshot?.questionSearch?'personalQuery':'assistantPrivateThreadQuery';
	if(label.dataset.i18n!==labelKey){label.dataset.i18n=labelKey;label.textContent=t(labelKey);}
	const input=$jude('private-thread-query'),previews=$jude('private-matches'),select=$jude('private-select');
	const browse=chatListView(snapshot),recent=browse==='recent';
	if(!recent&&renderedConversationPicker?.recent){
	  previews.replaceChildren();
	  renderedConversationPicker=null;
	}
	// Keep a cancelled search recoverable by undo, but never attach the
	// previous conversation or its page links to a different topic.
	const tooLong=!form.hidden&&window.PhotoHousePrivateAssistant?.topicTooLong?.(input.value.trim());
	const edited=tooLong||(filtering&&!form.hidden&&chat?.matchesThreadQuery?.(input.value)===false)||
	  (recent&&!!input.value.trim());
	const checking=recallWait?.inline&&recallWait.checking;
	const hideResults=edited||!!checking;
	previews.hidden=hideResults;
	for(const button of previews.children)button.disabled=form.hidden||blocked||hideResults;
	// All suggestions already have an Open button. No duplicate picker
	// or empty list to navigate when returning to the search field.
	select.parentElement.hidden=hideResults||(filtering&&!snapshot.threads.length)||
	  ['offer','comparison','related','dismissed','day'].includes(snapshot?.recallOutcome);
	const listed=recent&&snapshot.threads.filter(row=>row.thread_id!==snapshot.activeThread?.thread_id).length===previews.childElementCount;
	select.hidden=select.labels[0].hidden=listed;
	select.disabled=$jude('private-refresh').disabled=blocked||hideResults;
	input.disabled=form.hidden||blocked;
	if(tooLong)input.setAttribute('aria-invalid','true');
	else input.removeAttribute('aria-invalid');
	$jude('private-thread-submit').disabled=form.hidden||blocked||tooLong;
	clear.hidden=form.hidden||!filtering;clear.disabled=clear.hidden||blocked;
	matches.hidden=form.hidden||(!filtering&&!tooLong&&!checking&&!recent);
	const count=filtering?snapshot.threads.length:0;
	// The list read is separate from the search. Keep the evidence and
	// consent controls on an existing result, even if All chats fails.
	const keepEvidence=browse==='retry'&&(count>0||snapshot.recallOutcome==='offer');
	const view=keepEvidence?'':browse;
	const outcome=matches.hidden?'':tooLong?'over-limit':checking?'checking':edited?'edited':view||snapshot.recallOutcome||(count?'exact':'none');
	const back=$jude('private-thread-back');
	back.hidden=!snapshot?.activeThread||!['none','unavailable','dismissed','recent','retry','day','day_empty'].includes(outcome);
	back.disabled=back.hidden||blocked;
	const compare=$jude('private-thread-compare'),neither=$jude('private-thread-neither');
	compare.hidden=outcome!=='offer';compare.disabled=compare.hidden||blocked;
	const day=$jude('private-thread-day');
	day.hidden=!snapshot?.dayAvailable||!['none','unavailable','dismissed','related','comparison','offer'].includes(outcome);
	day.disabled=day.hidden||blocked;
	const rejectKey=outcome==='related'?(count===1?'recallNotThis':'recallNoneOfThese'):'recallNeither';
	if(neither.dataset.i18n!==rejectKey){neither.dataset.i18n=rejectKey;neither.textContent=t(rejectKey);}
	neither.hidden=outcome!=='comparison'&&outcome!=='related';neither.disabled=neither.hidden||blocked;
	const titleKey={exact:'recallExact',related:count===1?'recallOne':'recallRelated',none:day.hidden?'assistantPrivateNoThreadMatches':'recallUnsure',unavailable:'recallOffline',
	  recent:previews.childElementCount?'recallRecent':'recallNoOthers',retry:'recallListFailed',
	  offer:'recallUnsure',comparison:'recallPair',dismissed:'recallDismissed',day:'recallDay',day_empty:'recallDayEmpty',
	  'over-limit':'recallShorten',checking:'recallChecking',edited:input.value.trim()?'recallEdited':'recallEmpty'}[outcome];
	const helpKey={exact:'recallContinue',related:count===1?null:'recallContinue',unavailable:'recallTryWord',
	  offer:'recallTryDetail',comparison:'recallPairHint',dismissed:'recallRefine',day:'recallDayHint',day_empty:'recallTryWord',
	  none:!day.hidden?null:snapshot?.recallOutcome==='none'?'recallOlderHint':'recallTryWord'}[outcome];
	let title=titleKey?t(titleKey):'';
	if(outcome==='edited')title=title.replace('{button}',t(input.value.trim()?'search':'assistantPrivateAllThreads'));
	const help=keepEvidence&&!hideResults?' · '+t('recallListFailed'):helpKey?`${state.language==='zh'?'。':'. '}${t(helpKey)}`:'';
	const countText=outcome==='exact'?` · ${t('assistantPrivateThreadMatches').replace('{count}',String(count))}`:'';
	if(matches.dataset.match!==outcome)matches.dataset.match=outcome;
	if(matches.textContent!==title+countText+help){
	  const lead=el('strong');lead.textContent=title;
	  matches.replaceChildren(...(title?[lead,countText,help]:[]));
	}
	if(hideResults||outcome==='none'||outcome==='day_empty'||outcome==='unavailable'||outcome==='offer'||outcome==='dismissed'||outcome==='retry')input.setAttribute('aria-describedby',matches.id);
	else input.removeAttribute('aria-describedby');
	const nav=$jude('private-thread-pages'),page=snapshot?.threadPage??1;
	const older=snapshot?.hasOlderThreads===true&&snapshot.threads.length>0,newer=page>1;
	nav.hidden=hideResults||!snapshot||snapshot.locked||state.locked||(!older&&!newer);
	$jude('private-newer-threads').disabled=blocked||hideResults||!newer;
	$jude('private-older-threads').disabled=blocked||hideResults||!older;
	const status=$jude('private-thread-page');
	const text=nav.hidden?'':snapshot.threads.length?t('assistantPrivateThreadPage').replace('{page}',String(page)):t('assistantPrivateThreadsEmpty');
	if(status.textContent!==text)status.textContent=text;
  }
  function syncPrivateManagement(snapshot){
	const panel=$jude('private-management'),toggle=$jude('private-management-toggle');
	if(!panel||!toggle)return;
	if(snapshot){
	  const selected=snapshot.activeThread?.thread_id||'';
	  const forced=!!snapshot.pendingTurn||!!snapshot.pendingCreation||!!privateCreationRetryId||
		!$jude('private-delete-confirm').hidden||!$jude('private-abandon-confirm').hidden;
	  const changed=panel.dataset.threadId!==selected;
	  if(forced){if(!panel.open)panel.dataset.autoOpened='true';panel.open=true;}
	  else if(changed||panel.dataset.autoOpened==='true'){panel.open=false;panel.dataset.autoOpened='false';}
	  panel.dataset.threadId=selected;
	  $jude('private-welcome').hidden=!!selected||!!snapshot.pendingCreation;
	  const start=$jude('private-new'),label=selected?'assistantPrivateNew':'assistantPrivateStart';
	  if(start.dataset.i18n!==label||start.textContent!==t(label)){
		start.dataset.i18n=label;start.textContent=t(label);
	  }
	  start.classList.toggle('assistant-private-start--empty',!selected);
	  const summary=$jude('private-current-summary'),thread=snapshot.activeThread;
	  if(thread){
		const listed=snapshot.threads.find(row=>row.thread_id===selected);
		const detail=snapshot.historyDetail;
		const freshDetail=detail?.thread?.thread_id===selected&&detail.snapshot_revision===thread.revision&&detail.history_stale!==true&&snapshot.historyRefreshRequired!==true;
		const current= freshDetail?detail.thread:(listed?.revision===thread.revision?listed:null);
		if(current&&Number.isSafeInteger(current.exchange_count)&&typeof current.updated_at==='string'){
		  const date=new Intl.DateTimeFormat(state.language==='zh'?'zh-CN':'en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(current.updated_at));
		  const count=current.exchange_count===1&&state.language==='en'?'1 exchange':
			t('assistantPrivateExchangeCount').replace('{count}',String(current.exchange_count));
		  summary.textContent=`${date} · ${count}`;
		}else if(typeof listed?.label==='string'&&listed.label.trim())summary.textContent=listed.label;
		else summary.textContent=t('assistantPrivateContinue');
	  }else summary.textContent=t('assistantPrivateNoCurrent');
	}
	const key=panel.open?'assistantPrivateReturn':'assistantPrivateManage';
	// WebKit can lose a tap if its summary text node is replaced mid-press.
	if(toggle.dataset.i18n!==key||toggle.textContent!==t(key)){
	  toggle.dataset.i18n=key;toggle.textContent=t(key);
	}
  }

  function sameLocaleResumeScope(intent,epoch){
	const snapshot=chat?.state();
	return !!intent&&localeAssistantResumeOwner===intent&&intent.targetGeneration===epoch&&state.generation===epoch&&!state.locked&&
	  String(state.profile?.account_id||'')===intent.account&&state.library===intent.library&&
	  String(snapshot?.account||'')===intent.account&&snapshot?.library===intent.library;
  }
  function discardLocaleAssistantResume(intent,{clearDraft=false}={}){
	if(localeAssistantResumeOwner!==intent&&localeAssistantResume!==intent)return false;
	if(localeAssistantResume===intent)localeAssistantResume=null;
	if(localeAssistantResumeOwner===intent)localeAssistantResumeOwner=null;
	jude.turnTrail=[];jude.turnTrailHasNewer=false;
	jude.context=null;jude.items=[];$jude('results').replaceChildren();
	$jude('reply').textContent='';clearAssistantSearchSummary();renderAssistantTrail();
	if(clearDraft||assistantTextEditRevision===intent?.editRevision){
	  $jude('text').value='';
	  try{if(!state.locked&&chat?.state().account===state.profile?.account_id&&chat?.state().library===state.library)chat.setDraft('');}catch{}
	}
  }
  async function resumeLocaleAssistant(intent,epoch,threads){
	if(!sameLocaleResumeScope(intent,epoch)||!threads.some(thread=>thread.thread_id===intent.threadId)){
	  discardLocaleAssistantResume(intent,{clearDraft:!sameLocaleResumeScope(intent,epoch)});return false;
	}
	try{
	  const detail=await chat.read(intent.threadId,{hydrate:false});
	  if(!sameLocaleResumeScope(intent,epoch)){
		discardLocaleAssistantResume(intent,{clearDraft:true});return false;
	  }
	  jude.binding=Object.freeze({account:intent.account,library:intent.library,generation:epoch});
	  jude.context=null;jude.items=[];jude.turnTrail=privateAssistantTrail(detail);
	  jude.turnTrailHasNewer=false;$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();renderAssistantTrail();
	  if(assistantTextEditRevision===intent.editRevision){
		chat.setDraft(intent.draft);$jude('text').value=intent.draft;
	  }
	  if(localeAssistantResumeOwner===intent)localeAssistantResumeOwner=null;
	  return true;
	}catch{
	  discardLocaleAssistantResume(intent,{clearDraft:true});return false;
	}
  }
  async function assistantStartupReads(...reads){
	// The restore gate must cover every started read, even if one fails.
	const settled=await Promise.allSettled(reads);
	const failure=settled.find(read=>read.status==='rejected');
	if(failure)throw failure.reason;
	return settled.map(read=>read.value);
  }
  async function loadPrivateAssistant(epoch){
	if(!chat)return;
	const intent=localeAssistantResume?.targetGeneration===epoch?localeAssistantResume:null;
	if(intent)localeAssistantResume=null;
	try{
	  const capabilities=await chat.capabilities();
	  if(stale(epoch))return;
	  if(!capabilities.available||!capabilities.threads){
		if(intent)discardLocaleAssistantResume(intent,{clearDraft:true});
		return;
	  }
	  // On locale resume the selected conversation must first be rebound.
	  if(intent){
		const threads=await chat.list();
		if(stale(epoch))return;
		await resumeLocaleAssistant(intent,epoch,threads);
		if(stale(epoch))return;
	  }
	  // Keep optional routes that may re-negotiate the base capability on
	  // a 403 in order. The independent, scope-checked reads can overlap.
	  await assistantStartupReads(intent?undefined:chat.list(),
		chat.readPreferences(),chat.sceneCapabilities());
	  if(stale(epoch))return;
	  await assistantStartupReads(chat.agentCapabilities?.(),
		chat.savedMemoryCapabilities?.());
	  if(stale(epoch))return;
	  // Only ordinary paging can recheck the workspace on a route denial.
	  // Losing it also invalidates a scene-page reply still in flight.
	  await assistantStartupReads(chat.scenePageCapabilities?.(),
		chat.resultPageCapabilities?.({reuse:true}));
	  if(stale(epoch))return;
	  // All four depend on the settled workspace and card/speech probes.
	  // Keep Send and Start voice blocked until every check has settled.
	  await assistantStartupReads(chat.savedMemoryActionsCapabilities?.(),
		chat.savedMemoryReadingCapabilities?.(),
		chat.savedMemorySegmentReadingCapabilities?.(),
		chat.savedMemoryReaderCapabilities?.());
	  if(!stale(epoch)&&typeof chat.savedMemoryFollowupCapabilities==='function'){
		// The optional follow-up buttons can appear after ordinary Search is ready.
		void chat.savedMemoryFollowupCapabilities().catch(error=>{
		  if(!stale(epoch)&&error.code!=='scope_changed')$jude('private-status').textContent=t('assistantUnavailable');
		});
	  }}
	catch(error){if(intent)discardLocaleAssistantResume(intent,{clearDraft:true});if(!stale(epoch)&&error.code!=='scope_changed')$jude('private-status').textContent=t('assistantUnavailable');}
  }

  async function openPrivateMemoryCard(memory,turn,epoch,ordinal,button){
	const bound=()=>!stale(epoch)&&state.profile?.account_id===jude.binding?.account&&state.library===jude.binding?.library&&
	  jude.binding?.generation===epoch&&chat?.state().currentResult===turn&&chat.state().savedMemoryReaderReady===true&&
	  turn.memory_cards?.[ordinal]===memory&&!state.locked&&!assistantStoryTarget;
	if(!bound()||chatBusy)return;
	if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	stopAssistantSpeech();button.disabled=true;chatBusy=true;const operation=++privateAssistantOperation;syncJude();
	try{
	  const workspace=await loadStoryWorkspace(epoch);
	  if(!workspace||!bound())return;
	  const handoff=await chat.openMemoryCard(ordinal,(kind,reader)=>workspace.validateAssistantSavedMemory(kind,reader)===true);
	  if(!bound()||handoff.kind!==memory.kind||handoff.card.id!==memory.id||handoff.card.revision!==memory.revision)return;
	  if(workspace.acceptAssistantSavedMemory(handoff.kind,handoff.reader)!==true)return;
	  closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	}catch(error){if(!stale(epoch)&&error.code!=='scope_changed')$jude('private-status').textContent=t('assistantReaderUnavailable');}
	finally{if(operation===privateAssistantOperation){chatBusy=false;if(!stale(epoch)){renderPrivateAssistant(chat.state());syncJude();}}}
  }

  function runAssistantMemoryAction(memory,turn,epoch,action,voiceToken=null,button=null){
	const privateState=chat?.state(),binding=jude.binding,ordinal=action?.ordinal;
	const valid=()=>!stale(epoch)&&!state.locked&&binding?.generation===epoch&&state.profile?.account_id===binding.account&&state.library===binding.library&&
	  chat?.state().savedMemoryActionReady===true&&chat.state().currentResult===turn&&turn?.kind==='memory_cards'&&
	  Number.isSafeInteger(ordinal)&&ordinal>=0&&turn.memory_cards?.[ordinal]===memory&&
	  ['open','read_opening'].includes(action?.type)&&!(assistantStoryTarget&&action?.type==='open')&&(!Number.isSafeInteger(voiceToken)||voiceCurrent(voiceToken,binding));
	if(!valid()){if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))pauseAssistantVoice('assistantVoiceReview');return;}
	const root=$jude('results');root?.querySelectorAll('.assistant-memory-card--action-target').forEach(target=>{target.classList.remove('assistant-memory-card--action-target');target.removeAttribute('aria-current');});
	assistantMemoryActionTarget={turn,ordinal};
	const card=root?.querySelector(`.assistant-memory-card[data-memory-ordinal="${ordinal}"]`);
	if(card){card.classList.add('assistant-memory-card--action-target');card.setAttribute('aria-current','true');card.tabIndex=-1;card.focus();}
	$jude('status').textContent=t(action.type==='open'?'assistantMemoryActionCueOpen':'assistantMemoryActionCueRead');
	if(action.type==='open'){
	  const canOpen=privateState?.savedMemoryReaderReady===true;
	  if(!canOpen){$jude('private-status').textContent=t('assistantMemoryActionUnavailable');if(Number.isSafeInteger(voiceToken))pauseAssistantVoice('assistantVoiceReview');return;}
	  void openPrivateMemoryCard(memory,turn,epoch,ordinal,button||card?.querySelector('.assistant-memory-open')||card?.querySelector('.assistant-memory-action'));
	  return;
	}
	const canRead=privateState?.savedMemoryReadingReady===true;
	if(!canRead){$jude('private-status').textContent=t('assistantMemoryActionUnavailable');if(Number.isSafeInteger(voiceToken))pauseAssistantVoice('assistantVoiceReview');return;}
	const readButton=button||card?.querySelector('.assistant-memory-opening')||card?.querySelector('.assistant-memory-action');
	void playAssistantMemoryOpening(memory,turn,epoch,ordinal,readButton,voiceToken,true);
  }

  // Personal commands stay outside photo search, turn history and the agent.
  // Voice may request a preview. Only a click on this review can persist it.
  let personalReview=null;
  function clearPersonalReview(){
	recallWait?.controller.abort();
	personalReview?.lookup?.abort();
	personalReview=null;
	const dialog=$jude('personal');
	if(dialog.open)dialog.close();
	$jude('personal-title').textContent='';
	$jude('personal-uploads').hidden=$jude('personal-save').hidden=true;
	$jude('personal-values').replaceChildren();
	$jude('personal-note').textContent='';
  }
  function personalCurrent(owner){
	const view=chat?.state();
	return owner===personalReview&&owner.controller===chat&&view&&!view.locked&&!state.locked&&
	  !document.hidden&&$jude('workspace-dialog').open&&owner.visit===assistantWorkspaceVisit&&
	  !stale(owner.generation)&&view.account===owner.account&&view.library===owner.library&&
	  state.profile?.account_id===owner.account&&state.library===owner.library&&
	  view.activeThread?.thread_id===owner.thread&&view.revision===owner.revision;
  }
  // Receipts are private, live account state. Keep them out of conversations,
  // prompts and recall. Only the existing upload centre can show the items.
  async function showUploadOverview(owner){
	const dialog=$jude('personal'),values=$jude('personal-values'),action=$jude('personal-uploads');
	const lookup=owner.lookup=new AbortController();
	$jude('personal-save').hidden=action.hidden=true;
	$jude('personal-title').textContent=t('myUploads')+' · '+currentLibraryName();
	$jude('personal-note').textContent=t('loading');
	$jude('personal-cancel').textContent=t('cancel');
	values.replaceChildren();
	if(!dialog.open)dialog.showModal();
	dialog.scrollTop=0;
	$jude('personal-title').focus();
	const timer=setTimeout(()=>lookup.abort(),12000);
	let counts;
	try{
	  counts=await uploadCentre.totals(owner.library,owner.generation,lookup.signal);
	}catch(error){
	  if(error.status===401||error.status===403){
		if(owner===personalReview)clearPersonalReview();
		await failure(error,owner.generation);return;
	  }
	}finally{clearTimeout(timer);}
	if(!dialog.open||owner.lookup!==lookup||owner!==personalReview)return;
	if(!personalCurrent(owner)||$('my-uploads-open').hidden){clearPersonalReview();return;}
	owner.lookup=null;
	owner.ready=!!counts&&!lookup.signal.aborted;
	if(owner.ready){
	  for(const [key,title] of [['unfinished','uploadUnfinished'],['awaiting_review','uploadAwaiting'],['approved','uploadApprovedCount']]){
		const row=el('div'),term=el('dt'),detail=el('dd'),number=el('strong');
		term.textContent=t(title);number.textContent=counts[key];
		detail.append(number);row.append(term,detail);values.append(row);
	  }
	  if(owner.typed!==null&&owner.edit===assistantTextEditRevision&&owner.typed===$jude('text').value){
		$jude('text').value='';chat.setDraft('');
	  }
	  $jude('status').textContent='';
	  syncJude();
	}
	$jude('personal-note').textContent=t(!owner.ready?'personalUploadsFailed':counts.approved?'personalUploadsHint':
	  counts.unfinished||counts.awaiting_review?'personalUploadsPending':'personalUploadsEmpty');
	$jude('personal-cancel').textContent=t('personalDone');
	action.textContent=t(owner.ready?'personalUploadsOpen':'recallOpenAgain');
	action.hidden=false;
  }
  function showPersonalReview(owner,prefs){
	$jude('personal-uploads').hidden=true;
	const {kind,changes}=owner.intent,values=$jude('personal-values'),save=$jude('personal-save');
	const fields=[['locale','locale','assistantPrivateLocale'],['reply_length','reply-length','assistantSearchLength'],['voice_pace','voice-pace','assistantPrivateVoicePace']];
	const updated=key=>kind==='reset'?null:changes&&Object.hasOwn(changes,key)?changes[key]:prefs[key];
	const changed=fields.some(([key])=>updated(key)!==prefs[key]);
	owner.expectedRevision=prefs.revision;
	$jude('personal-title').textContent=t(kind==='reset'?'personalReset':kind==='set'?'personalReview':'assistantPrivatePreferences');
	$jude('personal-note').textContent=t('personalScope');
	values.replaceChildren();
	for(const [key,id,title] of fields){
	  const next=updated(key);
	  if(changed&&next===prefs[key])continue;
	  const display=value=>key==='voice_pace'&&!value?t('personalDefault'):
		Array.from($jude('private-'+id).options).find(o=>o.value===(value||'')).textContent;
	  const row=el('div'),term=el('dt'),detail=el('dd'),label=el('strong');
	  term.textContent=t(title);
	  if(next!==prefs[key]){
		const previous=el('span');previous.textContent=display(prefs[key])+' → ';
		detail.append(previous);
	  }
	  label.textContent=display(next);detail.append(label);row.append(term,detail);values.append(row);
	}
	save.hidden=!changed;save.disabled=false;
	save.textContent=t(kind==='reset'?'personalResetAction':'personalSave');
	$jude('personal-cancel').textContent=t(changed?'cancel':'personalDone');
	if(!changed&&kind!=='show')$jude('personal-note').textContent=t('personalSame');
	$jude('personal').showModal();
	$jude('personal').scrollTop=0;
  }
  async function confirmPersonalReview(){
	const owner=personalReview,save=$jude('personal-save');
	if(!owner||!['set','reset'].includes(owner.intent.kind)||save.disabled||save.hidden||chatBusy||!$jude('personal').open)return;
	if(!personalCurrent(owner)){clearPersonalReview();return;}
	const {intent,controller,expectedRevision}=owner;
	save.disabled=true;
	$jude('personal-note').textContent=t('personalSaving');
	$jude('personal-cancel').textContent=t('personalDone');
	let saved=false,conflict=false;
	await privateAssistantAction(async()=>{
	  try{
		if(intent.kind==='reset')await controller.resetPreferences({expectedRevision});
		else await controller.updatePreferences(intent.changes,{expectedRevision});
		saved=true;
	  }catch(error){
		conflict=error.status===409||error.code==='conflict';
		if(conflict&&personalCurrent(owner))await controller.readPreferences();
	  }
	});
	if(!personalCurrent(owner))return;
	if(saved){
	  clearPersonalReview();$jude('status').textContent=t('personalSaved');
	}else{
	  save.hidden=true;
	  $jude('personal-values').replaceChildren();
	  $jude('personal-note').textContent=t(conflict?'personalConflict':'personalUnconfirmed');
	  $jude('personal-cancel').textContent=t('personalDone');
	  $jude('personal-cancel').focus();
	}
  }
  async function findConversations(query,{compare=false,sameDay=false,inline=false}={}){
	if(recentChatList?.failed)recentChatList=null;
	if(!chat.state().recallAvailable)return compare||sameDay?null:chat.list({query});
	const wait=recallWait={controller:new AbortController(),inline,checking:false},status=$jude('status');
	const {signal}=wait.controller;
	if(status.textContent===t('recallStopped'))status.textContent='';
	syncJude();
	const timer=setTimeout(()=>{
	  if(recallWait!==wait||signal.aborted)return;
	  // A spoken or composer request may start while the management panel
	  // is closed. Only move the panel for a lookup started in that form.
	  const field=$jude('private-thread-query');
	  const showHere=inline&&$jude('private-management').open;
	  const pane=$jude('workspace-content').getBoundingClientRect(),box=field.getBoundingClientRect();
	  wait.checking=true;
	  if(!showHere)status.textContent=t('recallChecking');
	  syncJude();
	  if(showHere&&box.bottom>pane.top&&box.top<pane.bottom)revealThreadSearch(field);
	},250);
	try{return await chat.list({query,compare,sameDay,signal});}
	catch(error){
	  if(!signal.aborted)throw error;
	  return null;
	}finally{
	  clearTimeout(timer);
	  if(recallWait===wait){
		recallWait=null;
		if(status.textContent===t('recallChecking'))status.textContent='';
	  }
	}
  }
  function focusPrivateThreadSearch(){
	const previews=$jude('private-matches');
	const target=(!previews.hidden&&previews.firstElementChild)||$jude('private-thread-query');
	if(target.disabled||!target.getClientRects().length)return;
	target.focus({preventScroll:true});
	revealThreadSearch(target);
  }
  function revealThreadSearch(target){
	const status=$jude('private-thread-search-status');
	target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
	if(status.hidden)return;
	const frame=$jude('workspace-content'),control=target.getBoundingClientRect(),message=status.getBoundingClientRect();
	let bottom=Math.max(control.bottom,message.bottom);
	let top=Math.min(control.top,message.top);
	// Include the way out when it fits. At large text sizes keep the
	// status and focused question readable before the remaining choices.
	const action=!$jude('private-thread-day').hidden?$jude('private-thread-day'):
	  ['comparison','related'].includes(status.dataset.match)?$jude('private-thread-neither'):
	  status.dataset.match==='offer'?$jude('private-thread-compare'):$jude('private-thread-back');
	if(action&&!action.hidden){
	  const edge=action.getBoundingClientRect().bottom;
	  if(edge-top<=frame.clientHeight-12)bottom=Math.max(bottom,edge);
	}
	const field=$jude('private-thread-query');
	if(target===field||status.dataset.match==='related'){
	  // Show what the suggestion answered when the panel is tall enough.
	  const inputTop=field.getBoundingClientRect().top;
	  if(bottom-inputTop<=frame.clientHeight-12)top=Math.min(top,inputTop);
	  const labelTop=$jude('private-thread-query-label').getBoundingClientRect().top;
	  if(bottom-labelTop<=frame.clientHeight-12)top=Math.min(top,labelTop);
	}
	const inset=Math.min(6,(frame.clientHeight-(bottom-top))/2);
	if(inset<0)return;
	// Keep the status and focused control together, allowing room for the focus outline.
	const frameTop=frame.getBoundingClientRect().top+frame.clientTop;
	const visibleTop=frameTop+inset,visibleBottom=frameTop+frame.clientHeight-inset;
	if(top<visibleTop)frame.scrollTop+=top-visibleTop;
	else if(bottom>visibleBottom)frame.scrollTop+=bottom-visibleBottom;
  }
  function personalCommand(text,voice){
	const view=chat?.state(),api=window.PhotoHousePrivateAssistant;
	if(!view||!api||assistantStoryTarget||!$jude('workspace-dialog').open||document.hidden)return false;
	const intent=api.preferenceIntent?.(text)||api.recallIntent?.(text)||api.uploadOverviewIntent?.(text);
	if(!intent)return false;
	const recall=intent.kind==='recall'||intent.kind==='edit_recall';
	const enabled=intent.kind==='uploads'?!state.busy&&!!state.csrf&&!$('my-uploads-open').hidden:
	  recall?view.questionSearch:view.capabilities?.preferences;
	if(view.locked||view.pendingTurn||view.pendingCreation||view.storySelectionBusy||chatBusy||
	  !view.capabilities?.available||!enabled){
	  if(voice)pauseAssistantVoice('assistantVoiceReview');
	  $jude('status').textContent=t('personalUnavailable');return true;
	}
	stopAssistantSpeech();
	if(voice)endAssistantVoice();
	jude.transcriptRequestId=null;
	if(intent.kind==='edit_recall'){
	  // Move the whole topic to the editable field. A spoken request must
	  // leave a separately typed draft intact. Never submit a partial topic.
	  $jude('private-management').open=true;
	  $jude('private-thread-query').value=intent.query;
	  if(!voice&&$jude('text').value===text){$jude('text').value='';chat.setDraft('');}
	  $jude('status').textContent='';
	  syncJude();
	  focusPrivateThreadSearch();
	  return true;
	}
	const owner=personalReview={intent,controller:chat,account:view.account,library:view.library,
	  thread:view.activeThread?.thread_id,revision:view.revision,generation:state.generation,visit:assistantWorkspaceVisit};
	const typed=voice?null:$jude('text').value,edit=assistantTextEditRevision;
	if(intent.kind==='uploads'){
	  owner.typed=typed;owner.edit=edit;
	  void showUploadOverview(owner);return true;
	}
	let response;
	void privateAssistantAction(async()=>{
	  response=recall?await findConversations(intent.query):await chat.readPreferences();
	}).then(()=>{
	  if(!personalCurrent(owner))return;
	  if(!response){clearPersonalReview();$jude('status').textContent=t('personalUnavailable');return;}
	  if(typed!==null&&edit===assistantTextEditRevision&&typed===$jude('text').value){$jude('text').value='';chat.setDraft('');}
	  $jude('status').textContent='';
	  if(recall){
		personalReview=null;
		$jude('private-management').open=true;
		$jude('private-thread-query').value=intent.query;
		syncJude();
		focusPrivateThreadSearch();
	  }else showPersonalReview(owner,response);
	});
	return true;
  }

  async function privateAssistantAction(action,{allowPaused=false}={}){
	const phase=jude.voiceSession.phase;
	if(!chat||chatBusy||state.locked||(phase!=='idle'&&!(allowPaused&&phase==='paused')))return;
	// An explicit conversation action supersedes locale-only resumption, even
	// when it stays in the same account/library generation.
	localeAssistantResume=null;localeAssistantResumeOwner=null;
	const epoch=state.generation;chatBusy=true;renderPrivateAssistant(chat.state());
	try{
	  syncJude();
	  await action();
	  if(!stale(epoch))$jude('private-status').textContent=t(
		chat.state().pendingTurn?.mode==='reopened'?'assistantPrivateReceived':
		changedAssistantResult(chat.state())?'assistantPastReply':'assistantPrivateReady');
	}
	catch(error){if(!stale(epoch)&&error.code!=='scope_changed')$jude('private-status').textContent=t('assistantPrivateFailed');}
	finally{chatBusy=false;renderPrivateAssistant(chat.state());syncJude();}
  }

  function showPrivateAssistantResult(envelope,question,{historical=false}={}){
	if(envelope.status!=='completed'||!envelope.result)return;
	const previous=jude.context;
	const binding=Object.freeze({account:String(state.profile.account_id),library:String(state.library),generation:state.generation});
	jude.binding=binding;jude.context=envelope.result.kind==='memory_cards'?null:envelope.result.context;
	jude.pendingTurn=null;jude.turnAttempt=null;jude.busy=false;
	if(envelope.recovered){jude.turnRequestId=null;jude.turnReceipt=null;}
	const completion=historical?null:rememberAssistantTurn(question,envelope.result,envelope,previous);
	renderAssistantTurn(envelope.result,binding.generation,'private',completion);
	$jude('status').textContent='';$jude('private-status').textContent=t('assistantPrivateReady');
	$jude('receipt').hidden=true;
	syncJude();
  }

  async function readPrivateAssistant(id,options={}){
	if(!id)return;
	const controller=chat,visit=assistantWorkspaceVisit,epoch=state.generation,panel=privatePanelVisit;
	const dialog=$jude('workspace-dialog'),inlinePanel=$jude('panel'),modal=dialog.open,inlineVisit=inlineAssistantVisit;
	const currentPanel=()=>!stale(epoch)&&chat===controller&&visit===assistantWorkspaceVisit&&
	  panel===privatePanelVisit&&!document.hidden&&privateManagement.open&&
	  (modal?dialog.open:!dialog.open&&inlinePanel.open&&inlineVisit===inlineAssistantVisit);
	let retry=false;
	await privateAssistantAction(async()=>{
	  const origin=controller.state().activeThread?.thread_id;
	  const switching=!!origin&&origin!==id;
	  const question=takeQuestion();
	  stopAssistantSpeech();
	  const releaseView=()=>{
		// The controller owns the old picks until the new thread is ready.
		// A slow reply must not replace a workspace the user has left.
		if(switching&&!currentPanel())return false;
		clearAssistantStorySelection({preservePrivate:switching||options.preserveStorySelection===true});
		jude.context=null;jude.items=[];$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();
		return true;
	  };
	  if(!switching)releaseView();
	  let detail;
	  try{detail=await controller.read(id,{...options,beforeSwitch:releaseView});}
	  catch(error){
		retry=switching&&currentPanel()&&error.code==='request_failed'&&[null,429,500,502,503,504].includes(error.status)&&
		  controller.state().activeThread?.thread_id===origin;
		throw error;
	  }
	  chat.dismissSuggestions();
	  stopAssistantSpeech();jude.context=null;jude.items=[];
	  jude.voicePendingText=null;jude.voicePendingStatusKey='assistantVoiceWorking';
	  jude.turnTrail=privateAssistantTrail(detail);
	  renderAssistantTrail();$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();
	  $jude('private-older').hidden=!detail.has_older_exchanges||chat.state().capabilities?.history_paging===true;
	  const current=chat.state();
	  if(question&&question.generation===state.generation&&!document.hidden&&!state.locked&&
		 question.account===current.account&&question.library===current.library&&
		 question.threadId===id&&id===current.activeThread?.thread_id&&question.revision===detail.thread.revision&&
		 question.revision===current.revision&&questionFresh(question)&&!current.locked&&
		 !current.pendingTurn&&!current.pendingCreation&&current.capabilities?.server_owned_turns===true&&
		 assistantTextEditRevision===question.editRevision&&!$jude('text').value&&!current.draft){
		chat.setDraft(question.draft);
	  }
	  $jude('text').value=chat.state().draft;
	  if(detail.current_result)showPrivateAssistantResult({status:'completed',result:detail.current_result,recovered:true},'',{historical:true});
	});
	if(retry)$jude('private-status').textContent=t('recallOpenFailed');
	return retry;
  }

  async function submitPrivateAssistant(text,voiceToken,agent=false,parentRequestId=null){
	const visit=assistantWorkspaceVisit;
	let proposal;
	const epoch=state.generation,binding=Object.freeze({account:String(state.profile.account_id),library:String(state.library),generation:epoch});
	let voiceMemoryAction=null,opening=null;
	if(chatBusy)return;
	chatBusy=true;stopAssistantSpeech();jude.busy=true;jude.binding=binding;
	$jude('status').textContent=t('assistantWorking');syncJude();
	try{
	  const spoken=Number.isSafeInteger(voiceToken);
	  if(!spoken)chat.setDraft(text);
	  if(!chat.state().activeThread){
		// Stop waiting can arrive before a turn request ID exists. Keep
		// explicit Stop separate from a voice Pause during thread creation.
		opening=new AbortController();
		privateCreationWait=opening;
		try{await chat.create({signal:opening.signal});}
		finally{if(privateCreationWait===opening)privateCreationWait=null;}
		if(opening.signal.aborted)return;
	  }
	  if(!assistantBindingCurrent(binding)||spoken&&!voiceCurrent(voiceToken,binding))return;
	  const envelope=await chat.send(text,{agent,parentRequestId,preserveDraft:spoken,storyPlan:!assistantStoryTarget});
	  if(!assistantBindingCurrent(binding))return;
	  if(envelope.status==='completed'){
		if(!spoken||!$jude('text').value)$jude('text').value=chat.state().draft;
		showPrivateAssistantResult(envelope,text);
		jude.transcriptRequestId=null;
		if(envelope.storyPlan&&visit===assistantWorkspaceVisit&&(!spoken||voiceCurrent(voiceToken,binding))){
		  proposal=envelope.storyPlan;
		  if(spoken)endAssistantVoice();
		}else if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)){
		  const replySpeech=chat.state(),action=envelope.result.kind==='memory_cards'&&!envelope.recovered?envelope.result.memory_action:null;
		  if(action){jude.voiceSession.phase='speaking';voiceMemoryAction={action,turn:envelope.result,memory:envelope.result.memory_cards[action.ordinal],epoch,token:voiceToken};syncJude();}
		  else if(replySpeech.capabilities?.reply_speech===true&&replySpeech.speechReady){
			if(replySpeech.speechReplyBytes<=600){jude.voiceSession.phase='speaking';syncJude();}
			else{$jude('status').textContent=t('assistantReplyTooLong');pauseAssistantVoice('assistantVoiceReview');}
		  }else if(envelope.result.kind==='results'&&envelope.result.items.length&&jude.speech&&!envelope.recovered){jude.voiceSession.phase='speaking';syncJude();}
		  else pauseAssistantVoice('assistantVoiceReview');
		}
	  }else{if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))retainVoiceRequestForReview(text,voiceToken,'assistantPrivateUnknown');else $jude('status').textContent=t('assistantPrivateUnknown');}
	}catch(error){
	  if(assistantBindingCurrent(binding)){
		const statusKey=opening&&chat.state().pendingCreation?'assistantFirstQuestionStopped':
		  error?.code==='assistant_thread_full'?'assistantThreadFull':
		  error?.code==='context_changed'?'assistantPrivateContextChanged':'assistantPrivateUnknown';
		if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding))retainVoiceRequestForReview(text,voiceToken,statusKey);
		else{
		  $jude('status').textContent=t(statusKey);
		  // End may already have put an unsent transcript in the composer.
		  if(!opening?.signal.aborted||!Number.isSafeInteger(voiceToken))$jude('text').value=chat.state().draft;
		}
	  }
	}
	finally{if(!stale(epoch)){jude.busy=false;jude.controller=null;chatBusy=false;renderPrivateAssistant(chat.state());syncJude();if(voiceMemoryAction&&voiceCurrent(voiceMemoryAction.token,binding))runAssistantMemoryAction(voiceMemoryAction.memory,voiceMemoryAction.turn,voiceMemoryAction.epoch,voiceMemoryAction.action,voiceMemoryAction.token);else if(Number.isSafeInteger(voiceToken)&&voiceCurrent(voiceToken,binding)&&jude.voiceSession.phase==='speaking')void playAssistantSpeech(voiceToken);}}
	if(proposal&&assistantBindingCurrent(binding))void suggestMoments(proposal);
  }

  async function recoverPrivateAssistant(trigger){
	const pending=chat?.state().pendingTurn;if(!pending||chatBusy)return;
	const epoch=state.generation,restoreFocus=document.activeElement===trigger;chatBusy=true;
	try{const envelope=await chat.recover(pending.thread_id,pending.request_id);if(stale(epoch))return;
	  if(envelope.status==='completed'){
		showPrivateAssistantResult(envelope,pending.text);
		if(!pending.preserveDraft||!$jude('text').value)$jude('text').value=chat.state().draft;
	  }
	  else{
		const key=envelope.status==='pending'?(pending.mode==='reopened'?'assistantPrivateReceived':'assistantPrivateUnknown'):
		  envelope.error==='request_cancelled'?'assistantPrivateDiscarded':'assistantPrivateFailed';
		$jude('private-status').textContent=envelope.error==='scene_query_unsupported'?'':t(key);
		if(envelope.status!=='pending'){jude.pendingTurn=null;$jude('receipt').hidden=true;}
	  }
	}catch(error){if(!stale(epoch))$jude('private-status').textContent=t(error?.code==='context_changed'?'assistantPrivateContextChanged':'assistantPrivateUnknown');}
	finally{
	  if(!stale(epoch)){
		chatBusy=false;
		const snapshot=chat.state();renderPrivateAssistant(snapshot);syncJude();
		if(restoreFocus&&(document.activeElement===document.body||document.activeElement===trigger)){
		  const target=snapshot.pendingTurn?trigger:$jude('text');
		  if(!target.disabled&&target.getClientRects().length)target.focus();
		}
	  }
	}
  }
  async function discardPrivateAssistantReply(trigger){
	const pending=chat?.state().pendingTurn;
	if(pending?.status!=='pending'||trigger.hidden||trigger.disabled||chatBusy||state.locked)return;
	const epoch=state.generation,restoreFocus=document.activeElement===trigger;
	chatBusy=true;renderPrivateAssistant(chat.state());syncJude();
	let statusKey='assistantPrivateUnknown';
	try{
	  const discarded=await chat.discardPendingReply();
	  if(stale(epoch))return;
	  statusKey=discarded?'assistantPrivateDiscarded':'assistantPrivateAlreadyFinished';
	  if(discarded){
		jude.pendingTurn=null;$jude('receipt').hidden=true;
		$jude('text').value=chat.state().draft;
	  }
	}catch{ /* An uncertain response keeps the exact recovery controls available. */ }
	finally{
	  if(!stale(epoch)){
		chatBusy=false;
		const snapshot=chat.state();renderPrivateAssistant(snapshot);syncJude();
		$jude('private-status').textContent=t(statusKey);
		if(restoreFocus&&(document.activeElement===trigger||document.activeElement===document.body)){
		  const target=snapshot.pendingTurn?$jude('private-recover'):$jude('text');
		  if(!target.disabled&&target.getClientRects().length)target.focus();
		}
	  }
	}
  }
  let existingSessionCsrf=null;
  function clearSessionChoice(){
	existingSessionCsrf=null;
	$('auth-sign-out-session').hidden=true;
  }
  function offerSessionSignOut(profile){
	readerBookmark.clear();
	$('password').value='';
	existingSessionCsrf=profile.csrf_token;
	$('auth-sign-out-session').hidden=!existingSessionCsrf;
	state.sessionCheckFailed=true;
	status('existingSession');
  }
  async function endBrowserSession(){
	if(state.busy||state.profile||!existingSessionCsrf||$('auth').hidden)return;
	const epoch=invalidate(),button=$('auth-sign-out-session');
	state.busy=true;button.disabled=true;
	try {
	  await request('/auth/logout',{method:'POST',epoch,extraHeaders:{'X-CSRF-Token':existingSessionCsrf}});
	  if(stale(epoch))return;
	  clearSessionChoice();clearAssistantRecoveryPointer();writeAssistantStoryResume(null);
	  state.sessionCheckFailed=false;status('signedOut');channel?.postMessage('session-changed');
	  $('password').focus();
	} catch(error){
	  if(error.name!=='AbortError'&&!stale(epoch))status('logoutFailed');
	} finally {state.busy=false;button.disabled=false;}
  }
  function showAuth() {
	readerBookmark.clear();
	uploadUpdates.clear();
	if(state.profile||receivedInvite?.account)forgetInvitation();
	clearSessionChoice();
	clearAnniversaries();
	$jude('private-thread-query').value='';
	clearPeopleReview({hide:true});
	jude.transcribe=false;jude.speech=false;
	resetAssistant();$jude('form').hidden=true;
	albumState.draft=null;albumState.page=1;$('album-archived-panel').hidden=true;$('album-archived-panel').open=false;$('album-archived-list').replaceChildren();
	storyState.search=null;storyState.suspended=null;$('search-text').value='';$('search-source').value='all';
	clearWebUpload();clearMyUploads();$('my-uploads-open').hidden=true;$('my-uploads-panel').hidden=true;
	state.profile=null;state.csrf=null;state.library=null;state.catalogue=null;state.locked=false;clearUploadReview();$('uploads-panel').hidden=true;$('uploads-open').hidden=true;$('uploads-panel').open=false;$('tag-review-panel').hidden=true;$('tag-review-panel').open=false;updateTransferUI();
	$('account-label').textContent='';$('library-select').replaceChildren();$('owner-panel').hidden=true;$('members-panel').hidden=true;$('people-panel').hidden=true;
	peopleState.page=1;peopleState.query='';peopleState.named='all';$('people-query').value='';$('people-named').value='all';
	unassignedState.page=1;$('unassigned-list').replaceChildren();
	directoryState.page=1;directoryState.query='';directoryState.total=0;directoryState.person=null;directoryState.assetPage=1;directoryState.assetTotal=0;
	$('directory-query').value='';$('directory-list').replaceChildren();$('directory-status').textContent='';$('directory-pages').hidden=true;
	tagState.page=1;tagState.query='';tagState.total=0;tagState.tag=null;tagState.tagPage=1;tagState.tagTotal=0;tagState.open=null;
	$('tag-query').value='';$('tag-list').replaceChildren();$('tag-status').textContent='';$('tag-pages').hidden=true;$('tag-assets').replaceChildren();
	familyTagState.load++;familyTagState.tagLoad++;familyTagState.page=1;familyTagState.query='';familyTagState.total=0;familyTagState.tag=null;familyTagState.assetPage=1;familyTagState.assetTotal=0;
	$('family-tag-query').value='';$('family-tag-list').replaceChildren();$('family-tag-status').textContent='';$('family-tag-pages').hidden=true;$('family-tag-assets').replaceChildren();$('family-tag-asset-pages').hidden=true;
	discoveryState.binding=null;discoveryState.owner=null;discoveryState.active=false;discoveryState.modeToken++;discoveryState.page=1;discoveryState.total=0;discoveryState.facetLoad=0;discoveryState.searchLoad=0;discoveryState.fingerprint=null;discoveryState.applied=false;discoveryState.appliedFilters=null;discoveryState.appliedLocationLabels.clear();discoveryState.placePage=1;discoveryState.placeTotal=0;discoveryState.places=[];discoveryState.selectedPlaces.clear();discoveryState.selectedPlaceLabels.clear();discoveryState.placesAvailable=false;
	$('discovery-panel').hidden=true;$('discovery-panel').open=false;$('discovery-media').value='all';$('discovery-from').value='';$('discovery-to').value='';$('discovery-status').textContent='';$('discovery-facets-retry').hidden=true;$('gallery-filter-summary').hidden=true;$('gallery-filter-chips').replaceChildren();$('gallery-filter-actions').replaceChildren();$('gallery-filter-count').textContent='';$('gallery-filter-status').textContent='';$('discovery-place-list').replaceChildren();$('discovery-place-selected').replaceChildren();$('discovery-place-query').value='';discoveryState.placeQuery='';$('discovery-place-pages').hidden=true;$('discovery-places').hidden=true;$('discovery-places-status').textContent='';
	$('library').hidden=true;$('auth').hidden=false;$('password').value='';$('code').value='';$('name').value='';
  }
  function errorStatus(error) {return error.status===409?'conflict':error.status===429?'limited':error.status===401||error.status===403?'denied':'unavailable';}
  async function failure(error,epoch) {
	if(error.name==='AbortError'||stale(epoch))return;
	if(error.status===401||error.status===403) {
	  readerBookmark.clear();invalidate(); status('changed');
	  await restore(false);
	} else {status(errorStatus(error));}
  }
  function libraryPath(path,extra={}) {return path+'?'+new URLSearchParams({library:state.library,...extra});}
  function assetLabel(item) {return `${t(item.kind==='image'?'photo':item.kind)} ${item.id}${item.taken_at?' · '+String(item.taken_at).slice(0,10):''}`;}
  function safeMediaURL(id,variant,extra={}) {return libraryPath(`/assets/${id}/${variant}`,extra);}
  const anniversaries={controller:null,day:null,page:1};
  function clearAnniversaries(){
	anniversaries.controller?.abort();
	anniversaries.controller=null;
	anniversaries.day=null;
	anniversaries.page=1;
	$('anniversary-shelf').open=false;
	$('anniversary-items').replaceChildren();
	$('anniversary-items').removeAttribute('aria-busy');
	$('anniversary-status').textContent='';
	$('anniversary-pages').hidden=true;
  }
  async function loadAnniversaries(page=1){
	const library=state.library,account=state.profile?.account_id,epoch=state.generation;
	const shelf=$('anniversary-shelf'),list=$('anniversary-items'),notice=$('anniversary-status');
	const pages=$('anniversary-pages'),previous=$('anniversary-previous'),next=$('anniversary-next');
	const current=()=>!stale(epoch)&&!state.locked&&shelf.open&&state.library===library&&state.profile?.account_id===account;
	if(!library||!account||!current()||anniversaries.controller)return;
	if(!anniversaries.day){
	  const today=new Date();
	  const month=String(today.getMonth()+1).padStart(2,'0'),day=String(today.getDate()).padStart(2,'0');
	  anniversaries.day=`${String(today.getFullYear()).padStart(4,'0')}-${month}-${day}`;
	}
	const day=anniversaries.day,pageSize=8,controller=new AbortController();
	anniversaries.controller=controller;
	list.replaceChildren();
	list.setAttribute('aria-busy','true');
	previous.disabled=next.disabled=true;
	notice.textContent=t('loading');
	try{
	  const result=await request(libraryPath('/assets',{anniversary:day,page:String(page),page_size:String(pageSize)}),{epoch,signal:controller.signal});
	  if(!current()||anniversaries.controller!==controller)return;
	  const items=result?.items,total=result?.total;
	  if(result?.library_id!==library||result.page!==page||result.page_size!==pageSize||
		 !Number.isSafeInteger(total)||total<0||!Array.isArray(items)||
		 items.length!==Math.max(0,Math.min(pageSize,total-(page-1)*pageSize))||
		 items.some(item=>typeof item?.id!=='string'||!/^[1-9]\d{0,18}$/.test(item.id)||
		   !['image','video'].includes(item.kind)||typeof item.taken_at!=='string'||
		   item.taken_at.slice(0,4)>=day.slice(0,4)||item.taken_at.slice(5,10)!==day.slice(5)))throw new Error('Invalid anniversary page');
	  for(const item of items){
		const entry=el('li'),button=el('button');
		button.type='button';button.className='quiet';
		button.setAttribute('aria-label',assetLabel(item));
		const image=el('img');image.alt='';image.loading='lazy';
		image.src=safeMediaURL(item.id,'thumbnail');
		const label=el('span'),kind=el('span'),captured=el('time');
		label.className='anniversary-item-label';
		kind.textContent=t(item.kind==='image'?'photo':'video');
		captured.dateTime=captured.textContent=item.taken_at.slice(0,10);
		label.append(kind,captured);
		button.append(image,label);entry.append(button);list.append(entry);
		onClick(button,()=>{if(current()&&button.isConnected)void openAsset(item,{sequence:items,origin:'anniversary'});});
	  }
	  anniversaries.page=page;
	  const lastPage=Math.ceil(total/pageSize);
	  previous.disabled=page===1;
	  next.disabled=page>=lastPage;
	  pages.hidden=page===1&&lastPage<=1;
	  notice.textContent=items.length?t('anniversarySummary').replace('{page}',page).replace('{pages}',lastPage):
		t(total===0?'anniversaryEmpty':'anniversaryEmptyPage');
	}catch(error){
	  if(!current()||anniversaries.controller!==controller||error.name==='AbortError')return;
	  if(error.status===401||error.status===403)await failure(error,epoch);
	  else{pages.hidden=true;notice.textContent=t('anniversaryUnavailable');}
	}finally{
	  if(anniversaries.controller===controller){anniversaries.controller=null;list.removeAttribute('aria-busy');}
	}
  }
  function setViewQuality(message,showInPresentation=false){
	$('view-quality').textContent=t(message);
	$('photo-viewer').toggleAttribute('data-show-view-status',showInPresentation);
  }
  function clearPhotoPointers(){
	const stage=$('viewer-media');
	const ids=Array.from(photoState.pointers.keys());
	photoState.pointers.clear();
	stage.classList.remove('dragging');
	for(const id of ids){
	  if(stage.hasPointerCapture(id))stage.releasePointerCapture(id);
	}
  }
  function resetPhotoView(keepFrame=false){
	const stage=$('viewer-media');
	exitVideoFullscreen(stage.querySelector('video'));
	clearPhotoPointers();
	photoState.image=null;photoState.surface=null;photoState.mode='fit';photoState.scale=1;
	if(!keepFrame)exitPhotoPresentation({restoreFocus:false});
	stage.removeAttribute('data-view-video');
	$('photo-viewer').hidden=!keepFrame;
	$('photo-viewer').removeAttribute('data-show-view-status');
	$('view-video-fullscreen').hidden=true;
	$('view-video-fullscreen').disabled=true;
	$('view-scale').textContent='';$('view-quality').textContent='';
	for(const id of ['fit','width','height','actual','in','out','fullscreen'])$('view-'+id).disabled=true;
  }
  function photoButtons(){
	for(const mode of ['fit','width','height','actual'])$('view-'+mode).setAttribute('aria-pressed',String(photoState.mode===mode));
	$('view-scale').textContent=Math.round(photoState.scale*100)+'%';
	$('view-in').disabled=photoState.scale>=16;$('view-out').disabled=photoState.scale<=0.01;
  }
  function drawPhoto(scale,anchor,destination=anchor){
	const img=photoState.image,stage=$('viewer-media'),surface=photoState.surface;
	if(!img?.naturalWidth||!stage.clientWidth||!surface)return;
	const oldScale=photoState.scale;
	// Anchor zoom to the image pixel under the pointer (or the viewport centre).
	const x=anchor?.x??stage.clientWidth/2,y=anchor?.y??stage.clientHeight/2;
	const px=(stage.scrollLeft+x-img.offsetLeft)/oldScale,py=(stage.scrollTop+y-img.offsetTop)/oldScale;
	photoState.scale=Math.max(0.01,Math.min(16,scale));
	const width=img.naturalWidth*photoState.scale,height=img.naturalHeight*photoState.scale;
	surface.style.width=Math.max(stage.clientWidth,width)+'px';surface.style.height=Math.max(stage.clientHeight,height)+'px';
	img.style.width=width+'px';img.style.height=height+'px';
	img.style.left=Math.max(0,(stage.clientWidth-width)/2)+'px';img.style.top=Math.max(0,(stage.clientHeight-height)/2)+'px';
	stage.scrollLeft=anchor?px*photoState.scale+img.offsetLeft-(destination?.x??x):(surface.offsetWidth-stage.clientWidth)/2;
	stage.scrollTop=anchor?py*photoState.scale+img.offsetTop-(destination?.y??y):(surface.offsetHeight-stage.clientHeight)/2;
	photoButtons();
  }
  function fitPhoto(mode=photoState.mode){
	const img=photoState.image,stage=$('viewer-media');
	if(!img?.naturalWidth)return;
	photoState.mode=mode;
	const width=stage.clientWidth/img.naturalWidth,height=stage.clientHeight/img.naturalHeight;
	drawPhoto(mode==='fit'?Math.min(width,height):mode==='width'?width:mode==='height'?height:mode==='actual'?1:photoState.scale);
  }
  function zoomPhoto(factor,anchor={}){if(!photoState.image?.naturalWidth)return;photoState.mode='custom';drawPhoto(photoState.scale*factor,anchor);}
  function enterPhotoPresentation(){
	const viewer=$('viewer'),frame=$('photo-viewer');
	if(!viewer.open||!photoState.image?.naturalWidth||photoState.presentation)return;
	const presentation={native:false,returnFocus:document.activeElement};
	photoState.presentation=presentation;
	clearPhotoPointers();
	viewer.setAttribute('data-view-presentation','');
	$('viewer-fullscreen-controls').hidden=false;
	fitPhoto('fit');
	$('view-full-exit').focus({preventScroll:true});
	// The viewport layout also runs in browsers without element fullscreen.
	if(canRequestFullscreen(frame)){
	  void frame.requestFullscreen().then(()=>{
		if(photoState.presentation===presentation)presentation.native=document.fullscreenElement===frame;
		else if(!photoState.presentation&&document.fullscreenElement===frame)void document.exitFullscreen().catch(()=>{});
	  }).catch(()=>{});
	}
  }
  function exitPhotoPresentation({restoreFocus=true}={}){
	const presentation=photoState.presentation;
	if(!presentation)return;
	const viewer=$('viewer'),frame=$('photo-viewer');
	photoState.presentation=null;
	viewer.removeAttribute('data-view-presentation');
	$('viewer-fullscreen-controls').hidden=true;
	clearPhotoPointers();
	const restore=()=>{
	  if(!viewer.open||photoState.presentation)return;
	  fitPhoto('fit');
	  if(!restoreFocus)return;
	  const target=presentation.returnFocus;
	  if(target?.getClientRects().length&&!target.disabled)target.focus({preventScroll:true});
	  else if(!$('view-video-fullscreen').hidden&&!$('view-video-fullscreen').disabled)$('view-video-fullscreen').focus({preventScroll:true});
	  else $('close-viewer').focus({preventScroll:true});
	};
	if(document.fullscreenElement===frame)void document.exitFullscreen().catch(()=>{}).then(restore);
	else restore();
  }
  function canRequestFullscreen(element){
	return typeof element.requestFullscreen==='function'&&document.fullscreenEnabled!==false;
  }
  function canUseNativeVideoFullscreen(video){
	return typeof video.webkitEnterFullscreen==='function'&&video.webkitSupportsFullscreen!==false;
  }
  async function fullscreenVideo(){
	const video=$('viewer-media').querySelector('video');
	if(!video||video.readyState<1||!$('viewer').open)return;
	try{
	  if(canRequestFullscreen(video))await video.requestFullscreen();
	  else if(canUseNativeVideoFullscreen(video))video.webkitEnterFullscreen();
	  else setViewQuality('viewFullscreenFailed',true);
	}catch{
	  if($('viewer-media').contains(video))setViewQuality('viewFullscreenFailed',true);
	}
  }
  function exitVideoFullscreen(video){
	if(!video)return;
	if(document.fullscreenElement===video)void document.exitFullscreen().catch(()=>{});
	if(video.webkitDisplayingFullscreen&&typeof video.webkitExitFullscreen==='function'){
	  try{video.webkitExitFullscreen();}catch{/* Removing the player also ends playback. */}
	}
  }
  async function previewURL(id,epoch){
	// Prefer an already prepared larger thumbnail. Probe metadata only; no
	// original/display fallback or runtime media generation is introduced.
	const url=safeMediaURL(id,'thumbnail',{size:'1024'}),controller=new AbortController();
	state.controllers.add(controller);
	try{
	  const response=await fetch(url,{method:'HEAD',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
	  if(stale(epoch))throw new DOMException('Stale request','AbortError');
	  if(response.status===404)return safeMediaURL(id,'thumbnail');
	  if(!response.ok){const error=new Error('Preview unavailable');error.status=response.status;throw error;}
	  return url;
	}finally{state.controllers.delete(controller);}
  }
  function showPhoto(item,url){
	const image=el('img'),surface=el('div');surface.className='viewer-surface';
	image.alt=assetLabel(item);image.draggable=false;photoState.image=image;photoState.surface=surface;
	$('photo-viewer').hidden=false;
	setViewQuality('viewQuality');
	for(const id of ['fit','width','height','actual','in','out','fullscreen'])$('view-'+id).disabled=true;
	image.addEventListener('load',()=>{
	  if(photoState.image!==image)return;
	  for(const id of ['fit','width','height','actual','fullscreen'])$('view-'+id).disabled=false;
	  fitPhoto('fit');
	  updateSequence();
	  scheduleSlideshow();
	});
	image.addEventListener('error',()=>{
	  if(photoState.image!==image)return;
	  stopSlideshow();
	  setViewQuality('previewMissing',true);
	});
	image.src=url;surface.append(image);$('viewer-media').append(surface);
  }
  function probePreparedVideo(assetId,moment){
	const path=safeMediaURL(assetId,'playback',moment?{playback_revision:moment.playback_revision}:{});
	const controller=new AbortController();
	state.controllers.add(controller);state.videoController=controller;
	async function read(){
	  try{
		return {response:await fetch(path,{method:'HEAD',credentials:'same-origin',cache:'no-store',
		  redirect:'error',signal:controller.signal})};
	  }catch(error){
		return {error};
	  }finally{
		state.controllers.delete(controller);
		if(state.videoController===controller)state.videoController=null;
	  }
	}
	return {path,result:read(),cancel:()=>controller.abort()};
  }
  async function showPreparedVideo(item,epoch,viewerGeneration,moment=null,pendingProbe=null){
	const current=()=>!stale(epoch)&&viewerGeneration===state.viewerGeneration&&$('viewer').open;
	if(!current())return;
	const media=$('viewer-media');
	media.replaceChildren();
	media.setAttribute('data-view-video','');
	const fullscreenButton=$('view-video-fullscreen');
	fullscreenButton.hidden=true;
	fullscreenButton.disabled=true;
	$('viewer-controls').hidden=true;$('viewer-sequence').hidden=true;$('view-help').hidden=true;
	setViewQuality('videoChecking',true);
	function offerRetry(message,retryHeader=null,status=0){
	  if(!current())return;
	  if(state.videoRetryTimer){clearTimeout(state.videoRetryTimer);state.videoRetryTimer=null;}
	  fullscreenButton.hidden=true;
	  fullscreenButton.disabled=true;
	  setViewQuality(message,true);
	  const retry=el('button');retry.type='button';retry.className='quiet';retry.textContent=t('videoRetry');
	  let wait=status===429?5000:0;
	  if(retryHeader!==null){
		const value=retryHeader.trim();
		if(/^\d+$/.test(value)){
		  const seconds=Number(value);wait=Number.isSafeInteger(seconds)&&seconds<=Number.MAX_SAFE_INTEGER/1000?seconds*1000:Infinity;
		}else{
		  const date=Date.parse(value);wait=Number.isFinite(date)?Math.max(0,date-Date.now()):Infinity;
		}
	  }
	  const readyAt=Date.now()+wait;
	  retry.disabled=wait>0;
	  if(!Number.isFinite(readyAt))retry.textContent=t('videoRetryLater');
	  function unlock(){
		state.videoRetryTimer=null;
		if(!current())return;
		const remaining=readyAt-Date.now();
		if(remaining<=0)retry.disabled=false;
		else state.videoRetryTimer=setTimeout(unlock,Math.min(remaining,60000));
	  }
	  if(wait>0&&Number.isFinite(readyAt))state.videoRetryTimer=setTimeout(unlock,Math.min(wait,60000));
	  onClick(retry,()=>{if(retry.disabled||!current())return;retry.disabled=true;retry.remove();void showPreparedVideo(item,epoch,viewerGeneration,moment);});
	  media.replaceChildren(retry);
	}
	const probe=pendingProbe??probePreparedVideo(item.id,moment);
	const {response,error}=await probe.result;
	if(!response){
	  if(error?.name!=='AbortError')offerRetry('videoUnavailable');
	  return;
	}
	if(!current())return;
	const path=probe.path;
	const contentType=(response.headers.get('content-type')||'').split(';',1)[0].trim().toLowerCase();
	const lengthText=response.headers.get('content-length')||'';
	const length=Number(lengthText);
	const validHeaders=response.status===200&&contentType==='video/mp4'&&
	  response.headers.get('cache-control')==='no-store'&&response.headers.get('accept-ranges')==='bytes'&&
	  !response.headers.has('content-range')&&(response.headers.get('content-encoding')||'identity')==='identity'&&
	  /^"[a-f0-9]{64}"$/.test(response.headers.get('etag')||'')&&/^\d+$/.test(lengthText)&&
	  Number.isSafeInteger(length)&&length>0&&length<=32*1024*1024*1024;
	if(moment&&(response.status===409||validHeaders&&response.headers.get('etag')!=='"'+moment.playback_revision+'"')){
	  setViewQuality('videoMomentChanged',true);return;
	}
	if(!validHeaders){
	  if(response.status===401||response.status===403){
		const error=new Error('Prepared playback denied');error.status=response.status;
		await failure(error,epoch);return;
	  }
	  offerRetry(response.status===202?'videoPreparing':response.status===404?'videoNotPrepared':response.status===409?'videoChanged':response.status===429?'videoBusy':'videoUnavailable',response.headers.get('retry-after'),response.status);
	  return;
	}
	const video=el('video');video.controls=true;video.preload='metadata';video.playsInline=true;video.setAttribute('aria-label',assetLabel(item));
	const failedPlayback=()=>{
	  if(!current())return;
	  video.removeEventListener('error',failedPlayback);video.removeEventListener('abort',failedPlayback);
	  exitVideoFullscreen(video);
	  video.pause();video.removeAttribute('src');video.load();video.remove();
	  offerRetry('videoInterrupted');
	};
	video.addEventListener('loadedmetadata',()=>{
	  if(!current()||!media.contains(video))return;
	  if(moment){
		if(!Number.isFinite(video.duration)||moment.start_sec>=video.duration||moment.end_sec>video.duration+.001){
		  failedPlayback();media.replaceChildren();setViewQuality('videoMomentChanged',true);return;
		}
		video.currentTime=moment.start_sec;
	  }
	  fullscreenButton.hidden=!(canRequestFullscreen(video)||canUseNativeVideoFullscreen(video));
	  fullscreenButton.disabled=fullscreenButton.hidden;
	},{once:true});
	video.addEventListener('error',failedPlayback);video.addEventListener('abort',failedPlayback);
	video.src=path;media.append(video);setViewQuality('preparedPlayback');
  }
  function updateFilmstrip(s){
	const strip=$('viewer-filmstrip');strip.setAttribute('aria-label',t('viewFilmstrip'));
	if(s.items.length<2){strip.replaceChildren();return;}
	// Same bounded window as the legacy strip (at most 11 thumbnails, so a long
	// page never fetches every preview). start is clamped so the window keeps its
	// width at the tail of the list instead of shrinking to as few as 6.
	const start=Math.max(0,Math.min(s.index-5,s.items.length-11));
	const end=Math.min(s.items.length,start+11);
	const sources=s.items.slice(start,end).map(item=>safeMediaURL(item.id,'thumbnail'));
	// Retain the same authorized thumbnail across loading and adjacent steps.
	for(const button of Array.from(strip.children)){
	  const offset=Number(button.dataset.viewerIndex)-start;
	  if(offset<0||offset>=sources.length||button.firstElementChild?.getAttribute('src')!==sources[offset])button.remove();
	}
	for(const [offset,src] of sources.entries()){
	  const index=start+offset,current=strip.children[offset];
	  let button=current;
	  if(current?.dataset.viewerIndex!==String(index)){
		button=el('button');
		button.type='button';button.className='quiet';button.dataset.viewerIndex=String(index);
		const image=el('img');image.alt='';image.loading='lazy';image.src=src;
		button.append(image);strip.insertBefore(button,current??null);
	  }
	  button.disabled=s.busy;
	  button.setAttribute('aria-label',`${t('viewFilmstripItem')} ${index+1} / ${s.items.length}`);
	  button.setAttribute('aria-current',String(index===s.index));
	}
	if(!s.busy)strip.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function updateSequence(){
	const s=sequenceState;
	const close=$('close-viewer'),key=s.relatedPreview?.fromReader?'viewerBackToStory':'close';
	if(close.dataset.i18n!==key){
	  close.dataset.i18n=key;
	  close.textContent=t(key);
	}
	const askDate=$('viewer-ask-date');
	askDate.hidden=!s.assistantReturn?.dateQuestion(storyState.asset);
	askDate.disabled=askDate.hidden||s.busy||s.playing;
	$('viewer').toggleAttribute('data-ask-date',!askDate.hidden);
	$('viewer-sequence').hidden=s.items.length<2;
	const label={album:'viewAlbum',memoryGroup:'viewMemoryGroup',uploadUpdates:'updatesTitle'}[s.origin]||'viewPage';
	$('view-position').textContent=s.items.length?`${t(label)} · ${s.index+1} / ${s.items.length}`:'';
	$('view-previous').disabled=s.busy||s.index<=0;$('view-next').disabled=s.busy||s.index>=s.items.length-1;
	$('viewer-fullscreen-controls').setAttribute('aria-label',t('viewFullscreenControls'));
	for(const [direction,word] of [['previous','viewPrevious'],['next','viewNext']]){
	  const button=$('view-full-'+direction);
	  button.hidden=s.items.length<2;
	  button.disabled=$('view-'+direction).disabled;
	  button.setAttribute('aria-label',t(word));
	  button.title=t(word);
	}
	$('view-full-exit').setAttribute('aria-label',t('viewExitFullscreen'));
	$('view-full-exit').title=t('viewExitFullscreen');
	$('view-play').disabled=s.busy||!photoState.image?.naturalWidth||s.items.length<2||(!s.playing&&s.index>=s.items.length-1);
	$('view-play').textContent=t(s.playing?'viewPause':'viewPlay');$('view-play').setAttribute('aria-pressed',String(s.playing));
	$('viewer-sequence').title=t('viewSequenceHelp');
	updateFilmstrip(s);
  }
  function stopSlideshow(){clearTimeout(sequenceState.timer);sequenceState.timer=null;sequenceState.playing=false;updateSequence();}
  function scheduleSlideshow(){
	const s=sequenceState;clearTimeout(s.timer);s.timer=null;
	if(!s.playing||s.busy||!photoState.image?.naturalWidth||!$('viewer').open)return;
	if(s.index>=s.items.length-1){stopSlideshow();return;}
	const epoch=state.generation,viewer=state.viewerGeneration;
	const interval=Number($('view-interval').value);
	s.timer=setTimeout(()=>{if(stale(epoch)||viewer!==state.viewerGeneration)return;void movePhoto(1,true);},[5000,10000,15000].includes(interval)?interval:5000);
  }
  async function movePhoto(delta,automatic=false){
	const s=sequenceState;
	if(s.busy||state.locked||!$('viewer').open)return;
	if(document.hidden||state.busy||storyState.busy||storyState.dirty||memoryGroups?.isEditing()||!$('story-form').hidden||$('face-panel').open){stopSlideshow();if(automatic||state.busy||storyState.busy)return;}
	if(!automatic&&!canLeaveViewer())return;
	const next=s.index+delta;
	if(next<0||next>=s.items.length){stopSlideshow();return;}
	const {items,origin}=s;
	await openAsset(items[next],{sequence:items,origin,advance:true,play:automatic&&s.playing,frameSearch:s.frameSearch,relatedPreview:s.relatedPreview});
  }
  async function openAsset(item,{sequence=[item],origin='single',advance=false,play=false,frameSearch=null,relatedPreview=null,moment=null,assistantReturn=null}={}) {
	if(state.locked||relatedPreview&&!relatedPreview.isCurrent())return;
	closeAssistantWorkspace({restoreFocus:false,restoreScroll:false,preserveFrameSearch:!!frameSearch});
	const epoch=state.generation;
	closeViewer({keepFrame:advance});storyState.asset=item;storyState.page=1;
	if(!advance)sequenceState.assistantReturn=assistantReturn;
	sequenceState.items=sequence.slice();sequenceState.index=Math.max(0,sequence.findIndex(asset=>asset.id===item.id));sequenceState.origin=origin;sequenceState.busy=true;sequenceState.playing=play;sequenceState.frameSearch=frameSearch;sequenceState.relatedPreview=relatedPreview;updateSequence();
	const viewerGeneration=state.viewerGeneration;if(!$('viewer').open)$('viewer').showModal();$('viewer-title').textContent=assetLabel(item);syncViewerStoryChoice();
	$('photo-viewer').hidden=false;setViewQuality('loading',true);
	void loadStories();
	$('face-panel').hidden=state.profile?.memberships.find(member=>member.library_id===state.library&&member.available)?.role!=='owner';
	$('viewer-move').hidden=!transferCanManage();
	let videoProbe=null;
	try {
	  const details=request(libraryPath(`/assets/detail/${item.id}`,{upload_notes:'1'}),{epoch});
	  // Both endpoints authorize the selected video. Start the readiness read
	  // alongside details and attach the player only after both checks pass.
	  if(item.kind==='video')videoProbe=probePreparedVideo(item.id,moment);
	  const detail=await details;
	  if(stale(epoch)||viewerGeneration!==state.viewerGeneration||!$('viewer').open)return;
	  if(String(detail.asset.id)!==String(item.id))throw Error('Viewer asset changed');
	  storyState.asset=detail.asset;
	  if(detail.asset.upload_notes_available===true)void loadViewerAnnotations();
	  $('viewer-title').textContent=assetLabel(detail.asset);syncViewerStoryChoice();
	  const descriptions=$('viewer-descriptions');
	  function requestOpenDescriptions(){
		if(!descriptions.open)return;
		descriptions.ontoggle=null;
		void loadViewerCaptions(detail.asset,epoch,viewerGeneration);
	  }
	  descriptions.ontoggle=requestOpenDescriptions;
	  requestOpenDescriptions();
	  if(detail.asset.kind==='video') {
		await showPreparedVideo(detail.asset,epoch,viewerGeneration,moment,videoProbe);
		if(stale(epoch)||viewerGeneration!==state.viewerGeneration||!$('viewer').open)return;
	  }
	  else {
		// Use the gallery thumbnail directly while background work is pending.
		// A speculative HEAD would itself start the decoder. Keep this URL
		// distinct from the prepared 1024 preview that WebKit can reuse later.
		const url=origin==='uploadPreview'?safeMediaURL(item.id,'thumbnail',{size:'256'}):await previewURL(item.id,epoch);
		if(stale(epoch)||viewerGeneration!==state.viewerGeneration||!$('viewer').open)return;
		showPhoto(detail.asset,url);
	  }
	  if(detail.originals_allowed) { $('original').href=safeMediaURL(item.id,'media',{download:'true'});$('original').hidden=false; }
	  return true;
	} catch(error) {
	  if(viewerGeneration===state.viewerGeneration&&!stale(epoch)){
		stopSlideshow();setViewQuality(errorStatus(error),true);
	  }
	  await failure(error,epoch);return false;
	}
	finally{
	  videoProbe?.cancel();
	  if(!stale(epoch)&&viewerGeneration===state.viewerGeneration){
		sequenceState.busy=false;updateSequence();scheduleSlideshow();
	  }
	}
  }
  async function loadViewerCaptions(item,epoch,viewerGeneration){
	const controller=new AbortController();
	state.captionController=controller;
	const current=()=>!stale(epoch)&&viewerGeneration===state.viewerGeneration&&$('viewer').open;
	const container=$('captions');
	const status=el('p');
	status.setAttribute('role','status');
	status.textContent=t('loading');
	container.replaceChildren(status);
	try{
	  const captions=await request(libraryPath(`/assets/${item.id}/captions`),{epoch,signal:controller.signal});
	  if(!current())return;
	  container.replaceChildren();
	  if(!captions.items.length) {
		const p=el('p');p.textContent=t('noCaptions');container.append(p);
		// A member may describe a photo that has none. The route refuses an asset that already
		// has a caption, so the control is offered only where it can actually succeed.
		const form=el('form');form.className='caption-form';
		const label=el('label');label.htmlFor='caption-text';label.textContent=t('describePhoto');
		const input=el('input');input.id='caption-text';input.maxLength=1024;input.autocomplete='off';
		const button=el('button');button.type='submit';button.className='primary';button.textContent=t('saveCaption');
		form.append(label,input,button);
		const status=el('p');status.className='fine';status.setAttribute('role','status');
		form.addEventListener('submit',async event=>{
		  event.preventDefault();
		  const text=input.value.trim();
		  if(!current()||!text||state.busy||state.locked)return;
		  state.busy=true;button.disabled=true;
		  try{
			const saved=await request(libraryPath(`/assets/${item.id}/captions`),{method:'POST',epoch,body:{text}});
			if(!current())return;
			// Show what was saved without reopening the viewer: the route allows one write per
			// photo, so there is nothing left to submit and the form is replaced in place.
			const written=el('small');written.textContent=t('edited');
			const written_text=el('p');written_text.textContent=saved.caption.text;
			p.remove();
			form.replaceWith(written,written_text);
			status.textContent=t('captionSaved');
		  }catch(error){if(current())status.textContent=t(errorStatus(error));}
		  finally{state.busy=false;button.disabled=false;}
		});
		container.append(form,status);
	  }
	  for(const caption of captions.items) {
		const label=el('small');label.textContent=t(caption.user_edited?'edited':'generated');
		const p=el('p');p.textContent=caption.text;
		container.append(label,p);
		if(caption.truncated) {const small=el('small');small.textContent=t('truncated');container.append(small);}
	  }
	  if(captions.has_more) {const p=el('p');p.textContent=t('moreCaptions');container.append(p);}
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  if(error.status===401||error.status===403){await failure(error,epoch);return;}
	  status.textContent=t('captionsUnavailable');
	  const retry=el('button');
	  retry.type='button';
	  retry.className='quiet';
	  retry.textContent=t('captionsRetry');
	  retry.addEventListener('click',()=>{
		if(!current())return;
		if(document.activeElement===retry)
		  $('viewer-descriptions').querySelector('summary').focus({preventScroll:true});
		void loadViewerCaptions(item,epoch,viewerGeneration);
	  },{once:true});
	  container.replaceChildren(status,retry);
	}finally{
	  if(state.captionController===controller)state.captionController=null;
	}
  }
  function storyButton(label, action){const button=el('button');button.type='button';button.className='quiet';button.textContent=t(label);onClick(button,action);return button;}
  function storyText(container, title, text){
	if(title){const heading=el('h4');heading.textContent=title;container.append(heading);}
	const paragraph=el('p');paragraph.className='story-text';paragraph.textContent=text;container.append(paragraph);
  }
  function defaultStoryByline(){
	// Use the current chosen display name only. Server-bound author identity is separate.
	const name=state.profile?.display_name;
	if(typeof name!=='string'||!name.trim()||new TextEncoder().encode(name).length>256||
	  /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name))return '';
	return name;
  }
  function editStory(story=null, content=null){
	stopSlideshow();
	if(!abandonStory())return;
	resetStoryEditor();storyState.editing=story;
	const value=content||story||{title:'',byline:defaultStoryByline(),text:'',language:state.language};
	for(const key of ['title','byline','text','language'])$('story-'+key).value=value[key];
	$('story-form').hidden=false;storyState.dirty=Boolean(content);storyStatus('');$('story-text').focus();
  }
  async function loadStories(append=false){
	const asset=storyState.asset;if(!asset||(append&&storyState.loading))return;
	const page=append?storyState.page+1:storyState.page;
	const epoch=state.generation, viewer=state.viewerGeneration, load=++storyState.load;
	storyState.loading=true;$('story-more').disabled=true;storyStatus('storyLoading');
	try{
	  const result=await request(libraryPath(`/assets/${asset.id}/stories`,{page:String(page)}),{epoch});
	  if(stale(epoch)||viewer!==state.viewerGeneration||load!==storyState.load)return;
	  storyState.page=page;
	  storyState.notes=append?[...storyState.notes,...result.items]:result.items.slice();
	  void mountViewerMemoryGroups(asset,()=>!stale(epoch)&&viewer===state.viewerGeneration&&load===storyState.load);
	  if(!append)$('story-list').replaceChildren();
	  if(!result.items.length&&!append){const p=el('p');p.className='story-empty';p.textContent=t('storyEmpty');$('story-list').append(p);}
	  for(const story of result.items){
		const article=el('article');article.className='story-card';
		storyText(article,story.title,story.text);
		const byline=el('small');byline.title=t('unverifiedByline');
		byline.textContent=`${story.byline||t('familyMember')} · ${story.author_id===state.profile.account_id?t('you'):story.author_id.slice(0,8)} · ${new Date(story.updated_at*1000).toLocaleString(state.language==='zh'?'zh-CN':'en')} · ${t('revision')} ${story.revision}`;article.append(byline);
		const actions=el('div');actions.className='story-actions';
		if(story.can_edit){actions.append(storyButton('editStory',()=>editStory(story)),storyButton('deleteStory',()=>{void removeStory(story);}));}
		if(story.can_view_history)actions.append(storyButton('history',()=>{void showStoryHistory(story);}));
		article.append(actions);$('story-list').append(article);
	  }
	  $('story-add').hidden=!result.can_create;$('story-more').hidden=!result.has_more;storyStatus('');
	}catch(error){if(stale(epoch)||viewer!==state.viewerGeneration||load!==storyState.load)return;storyStatus('storyError');if(error.status===401||error.status===403)await failure(error,epoch);}
	finally{if(!stale(epoch)&&viewer===state.viewerGeneration&&load===storyState.load){storyState.loading=false;$('story-more').disabled=false;}}
  }
  async function saveStory(event){
	event.preventDefault();if(storyState.busy||!storyState.asset)return;
	const epoch=state.generation,viewer=state.viewerGeneration;
	const body=Object.fromEntries(['title','byline','text','language'].map(key=>[key,$('story-'+key).value]));
	if(new TextEncoder().encode(body.text).length>65536||new TextEncoder().encode(body.title).length>512||new TextEncoder().encode(body.byline).length>256||!body.text.trim()){storyStatus('storyInvalid');return;}
	if(storyState.editing)body.revision=String(storyState.editing.revision);
	const fingerprint=JSON.stringify(body);
	if(!storyState.pending||storyState.pending.fingerprint!==fingerprint)storyState.pending={fingerprint,id:crypto.randomUUID()};
	body.mutation_id=storyState.pending.id;
	const path=storyState.editing?`/stories/${storyState.editing.id}`:`/assets/${storyState.asset.id}/stories`;
	storyState.busy=true;lockStoryInputs(true);$('story-save').disabled=true;$('story-cancel').disabled=true;storyStatus('working');
	try{
	  const result=await request(libraryPath(path),{method:storyState.editing?'PUT':'POST',body,epoch});
	  if(stale(epoch)||viewer!==state.viewerGeneration)return;
	  const newer=result.revision>(body.revision?Number(body.revision)+1:1);
	  resetStoryEditor();storyState.page=1;await loadStories();storyStatus(newer?'storyCurrent':'savedStory');
	}catch(error){
	  if(stale(epoch)||viewer!==state.viewerGeneration)return;
	  if(error.status===401||error.status===403){await failure(error,epoch);return;}
	  const conflict=error.status===409,invalid=error.status===400||error.status===413||error.status===422;
	  storyStatus(conflict?'storyConflict':invalid?'storyInvalid':'storySaveError');
	  $('story-compare').hidden=!conflict||!storyState.editing;
	  // Ambiguous delivery: retain the mutation ID and freeze content for an exact retry.
	  lockStoryInputs(!conflict&&!invalid);
	}finally{storyState.busy=false;$('story-save').disabled=false;$('story-cancel').disabled=false;}
  }
  async function showStoryHistory(story,page=1,append=false){
	const epoch=state.generation,viewer=state.viewerGeneration,history=++storyState.history;
	try{
	  const result=await request(libraryPath(`/stories/${story.id}/history`,{page:String(page)}),{epoch});
	  if(stale(epoch)||viewer!==state.viewerGeneration||history!==storyState.history)return;
	  const root=$('story-history');if(!append)root.replaceChildren();root.hidden=false;
	  if(!append){const h=el('h4');h.textContent=t('historyTitle');root.append(h);}
	  for(const version of result.items){const article=el('article');article.className='story-card';const label=el('small');label.textContent=`${t('revision')} ${version.revision} · ${new Date(version.occurred_at*1000).toLocaleString()}${version.deleted?' · '+t('removedStory'):''}`;article.append(label);storyText(article,version.title,version.text);
		if(!result.story.deleted)article.append(storyButton('restoreDraft',()=>editStory(result.story,version)));root.append(article);}
	  if(result.has_more){const more=storyButton('moreStories',()=>{more.remove();void showStoryHistory(story,page+1,true);});root.append(more);}
	}catch(error){if(!stale(epoch)&&viewer===state.viewerGeneration&&history===storyState.history){storyStatus('storyError');await failure(error,epoch);}}
  }
  async function compareStory(){
	if(!storyState.editing||storyState.busy)return;
	const epoch=state.generation,viewer=state.viewerGeneration,id=storyState.editing.id;
	try{
	  const result=await request(libraryPath(`/stories/${id}/history`),{epoch});
	  if(stale(epoch)||viewer!==state.viewerGeneration||storyState.editing?.id!==id)return;
	  const root=$('story-conflict');root.replaceChildren();storyText(root,result.story.title,result.story.text);
	  if(!result.story.deleted)root.append(storyButton('keepDraft',()=>{
		if(storyState.busy||storyState.editing?.id!==id||!window.confirm(t('confirmDraft')))return;
		storyState.editing=result.story;storyState.pending=null;root.replaceChildren();$('story-compare').hidden=true;lockStoryInputs(false);storyStatus('');
	  }));
	}catch(error){await failure(error,epoch);}
  }
  async function removeStory(story){
	if(storyState.busy||!abandonStory()||!window.confirm(t('confirmDelete')))return;
	const epoch=state.generation,viewer=state.viewerGeneration;
	const key=`${story.id}:${story.revision}`;
	if(!storyState.deletes.has(key))storyState.deletes.set(key,{revision:String(story.revision),mutation_id:crypto.randomUUID()});
	storyState.busy=true;
	try{
	  await request(libraryPath(`/stories/${story.id}`),{method:'DELETE',body:storyState.deletes.get(key),epoch});
	  if(stale(epoch)||viewer!==state.viewerGeneration)return;
	  storyState.deletes.delete(key);resetStoryEditor();storyState.page=1;await loadStories();storyStatus('removedStory');
	  // Retain an explicit route to the restricted history until this viewer closes.
	  $('story-history').replaceChildren(storyButton('history',()=>{void showStoryHistory(story);}));$('story-history').hidden=false;
	}catch(error){if(!stale(epoch)&&viewer===state.viewerGeneration){if(error.status===409)storyState.deletes.delete(key);storyStatus(error.status===409?'storyConflict':'storyDeleteError');await failure(error,epoch);}}
	finally{storyState.busy=false;}
  }
  function catalogueItem(id){return state.catalogue?.items?.find(item=>String(item.id)===String(id));}
  function availableLibraries(profile){
	// Stable ID, not translated title or alphabetical response order. This only
	// prioritizes memberships the server has already marked accessible.
	return profile.memberships.filter(m=>m.available===true)
	  .sort((a,b)=>Number(b.library_id==='family')-Number(a.library_id==='family'));
  }
  function libraryTitle(id){const item=catalogueItem(id);return state.language==='zh'&&item?.title_zh?item.title_zh:(item?.title||String(id));}
  function transferCanManage(){return Boolean(catalogueItem(state.library)?.can_manage);}
  function updateTransferUI(){
	const count=transferState.selected.size, allowed=transferCanManage()&&transferState.canMove!==false;
	$('library-transfer').hidden=!allowed;
	$('transfer-count').textContent=count?`${count} / 50 ${t('assetsCount')}`:'';
	$('transfer-move').disabled=!count||count>50||transferState.busy;
	$('transfer-clear').disabled=!count||transferState.busy;
	document.querySelectorAll('[data-transfer-id]').forEach(input=>{input.checked=transferState.selected.has(String(input.dataset.transferId));input.disabled=transferState.busy;});
  }
  function addTransferCheckbox(card,item){
	if(!transferCanManage())return card;
	const container=el('div');container.className='asset-choice';container.append(card);
	const wrap=el('span');wrap.className='asset-select';
	const input=el('input');input.type='checkbox';input.dataset.transferId=String(item.id);input.checked=transferState.selected.has(String(item.id));input.setAttribute('aria-label',`${t('moveThisMemory')}: ${assetLabel(item)}`);
	onClick(input,event=>event.stopPropagation());
	input.addEventListener('change',event=>{event.stopPropagation();const id=String(item.id);if(input.checked){if(transferState.selected.size>=50){input.checked=false;$('transfer-status').textContent=t('moveLimit');return;}transferState.selected.set(id,item);}else transferState.selected.delete(id);updateTransferUI();});
	wrap.append(input);container.append(wrap);return container;
  }
  function clearTransferSelection(){transferState.selected.clear();updateTransferUI();}
  function applyLibraryCatalogue(result){
	state.catalogue=result;
	$('library-select').replaceChildren();
	for(const member of availableLibraries(state.profile)){
	  const option=el('option');option.value=member.library_id;option.textContent=libraryTitle(member.library_id);$('library-select').append(option);
	}
	$('library-select').value=state.library||'';updateTransferUI();
  }
  async function loadLibraryCatalogue(epoch=state.generation){
	try{
	  const result=await request('/library-catalogue',{epoch,extraHeaders:{'X-PhotoHouse-Catalogue-View':'navigation'}});
	  if(stale(epoch))return null;
	  applyLibraryCatalogue(result);return result;
	}catch(error){
	  if(stale(epoch)||error.name==='AbortError'||error.status===401||error.status===403)throw error;
	  state.catalogue=null;updateTransferUI();return null;
	}
  }
  async function loadTransferAvailability(epoch=state.generation){
	if(!state.library||!transferCanManage()){transferState.canMove=false;updateTransferUI();return;}
	const source=state.library,load=++transferState.load;transferState.canMove=null;
	try{const result=await request(`/admin/library-transfers?library=${encodeURIComponent(source)}`,{epoch});if(stale(epoch)||source!==state.library||load!==transferState.load)return;transferState.canMove=result.can_move!==false;updateTransferUI();}catch(error){if(!stale(epoch)&&source===state.library){transferState.canMove=error.status===403?false:null;updateTransferUI();}}
  }
  async function openTransferReview(ids=Array.from(transferState.selected.keys())){
	if(!transferCanManage()||transferState.busy||!abandonStory())return;
	if(!ids.length||ids.length>50){$('transfer-status').textContent=t(ids.length?'moveLimit':'moveNone');return;}
	const destinationOptions=(state.catalogue?.items||[]).filter(item=>item.can_manage&&String(item.id)!==String(state.library));
	if(!destinationOptions.length){$('transfer-status').textContent=t('moveUnavailable');return;}
	transferState.review=null;
	const epoch=state.generation,source=state.library;
	const choice=el('select');choice.id='transfer-destination';choice.setAttribute('aria-label',t('chooseDestination'));
	for(const item of destinationOptions){const option=el('option');option.value=item.id;option.textContent=libraryTitle(item.id);choice.append(option);}
	const form=el('label');form.className='transfer-destination';form.textContent=t('chooseDestination');form.append(choice);$('transfer-review-copy').replaceChildren(form);
	$('transfer-review-confirm').disabled=true;$('transfer-review').showModal();
	async function reviewDestination(){
	  const load=++transferState.load,destination=String(choice.value);
	  transferState.review=null;$('transfer-review-confirm').disabled=true;$('transfer-review-status').textContent=t('loading');
	  $('transfer-review-summary').textContent=`${ids.length} ${t('assetsCount')} · ${libraryTitle(source)} → ${libraryTitle(destination)}`;
	  const current=()=>!stale(epoch)&&source===state.library&&load===transferState.load&&$('transfer-review').open&&destination===String(choice.value);
	  try{
		const result=await request(`/admin/library-transfers/review?library=${encodeURIComponent(source)}`,{method:'POST',body:{asset_ids:ids.join(','),destination},epoch});
		if(!current())return;
		transferState.review={...result,ids:ids.slice(),source,destination};
		const facts=el('p');facts.textContent=`${result.asset_count} ${t('assetsCount')} · ${result.story_count} ${t('storiesCount')} · ${result.affected_album_count} ${t('albumsCount')}`;
		const audience=el('p');audience.textContent=`${result.current_readers} ${t('readersCount')} · ${result.current_original_readers} ${t('originalReadersCount')}`;
		const notes=el('div');notes.className='transfer-notes';
		for(const key of ['moveStories','moveAlbums','moveFaces','moveReaders']){const p=el('p');p.textContent=t(key);notes.append(p);}
		$('transfer-review-summary').append(facts,audience,notes);$('transfer-review-status').textContent='';$('transfer-review-confirm').disabled=false;
	  }catch(error){if(current()){$('transfer-review-status').textContent=t(error.status===401||error.status===403?'moveUnavailable':error.status===409?'conflict':(!error.status||error.status>=500)?'moveUncertain':'moveFailed')+(Number.isInteger(error.status)?` (HTTP ${error.status})`:'');}}
	}
	choice.addEventListener('change',()=>void reviewDestination());
	await reviewDestination();
  }
  async function confirmTransfer(){
	const review=transferState.review,choice=$('transfer-destination');
	if(!review||transferState.busy||review.source!==state.library||review.destination!==choice?.value)return;
	transferState.busy=true;choice.disabled=true;$('transfer-review-confirm').disabled=true;
	const epoch=state.generation,source=state.library;
	try{
	  await request(`/admin/library-transfers/confirm?library=${encodeURIComponent(source)}`,{method:'POST',body:{plan:review.plan},epoch});
	  if(stale(epoch)||source!==state.library)return;
	  transferState.selected.clear();transferState.review=null;$('transfer-review').close();closeViewer();state.page=1;
	  // The confirm response is the commit boundary. A later catalogue/gallery refresh may
	  // fail because the session or a concurrent navigation changed, but must not turn a
	  // completed move into a failure message.
	  $('transfer-status').textContent=t('moveSuccess');
	  discoveryState.binding=null;discoveryState.fingerprint=null;discoveryState.page=1;state.page=1;discoveryState.searchLoad++;discoveryState.facetLoad++;
	  let refreshed=true;
	  try{await loadLibraryCatalogue(epoch);if(state.library===source&&!state.locked)refreshed=await loadGallery()!==false;}catch(error){refreshed=false;}
	  // loadGallery intentionally invalidates the request generation and clearPhotos clears
	  // transient transfer text, so write the final post-commit status after the refresh.
	  if(state.library===source&&!state.locked)$('transfer-status').textContent=t(refreshed?'moveSuccess':'moveRefreshFailed');
	}catch(error){
	  if(!stale(epoch)){
		$('transfer-review-status').textContent=t(error.status===409?'conflict':error.status===401||error.status===403?'moveUnavailable':(!error.status||error.status>=500)?'moveUncertain':'moveFailed')+(Number.isInteger(error.status)?` (HTTP ${error.status})`:'');
		if(error.status===409||error.status===401||error.status===403)transferState.review=null;
		else $('transfer-review-confirm').disabled=false;
	  }
	}finally{transferState.busy=false;if(choice)choice.disabled=false;updateTransferUI();}
  }
  function resetPhotoStacks(identity=null){
	photoStackState.identity=identity;photoStackState.groups=[];photoStackState.items=[];photoStackState.supported=false;
	photoStackState.scope='page';photoStackState.indexRevision=null;photoStackState.preferenceRevision=0;photoStackState.pageSize=24;
	photoStackState.mode='stacked';photoStackState.preferenceBusy=false;photoStackState.expanded.clear();photoStackState.covers.clear();photoStackState.excluded.clear();photoStackState.isCurrent=null;
	if($('photo-stack-tools')){$('photo-stack-tools').hidden=true;$('photo-stack-reset').hidden=true;$('photo-stack-status').textContent='';}
  }
  function validPhotoStackPage(value,items){
	const keys=(object,names)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).sort().join(',')===names.split(',').sort().join(',');
	if(!keys(value,'version,scope,groups')||value.version!==1||value.scope!=='page'||!Array.isArray(value.groups))return false;
	const index=new Map(),seen=new Set();
	for(let i=0;i<items.length;i++){
	  const item=items[i];if(!item||typeof item.id!=='string'||! /^[1-9][0-9]{0,18}$/.test(item.id)||BigInt(item.id)>9223372036854775807n||index.has(item.id))return false;
	  index.set(item.id,i);
	}
	let previous=-1;
	for(const group of value.groups){
	  if(!keys(group,'id,cover_asset_id,asset_ids,count,reason')||typeof group.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(group.id)||BigInt(group.id)>9223372036854775807n||typeof group.cover_asset_id!=='string'||!Array.isArray(group.asset_ids)||!Number.isInteger(group.count)||group.count!==group.asset_ids.length||group.count<2||!['near_capture','same_upload'].includes(group.reason))return false;
	  if(new Set(group.asset_ids).size!==group.asset_ids.length||group.asset_ids.some(id=>typeof id!=='string'||!index.has(id)||seen.has(id)||items[index.get(id)]?.kind!=='image'))return false;
	  const positions=group.asset_ids.map(id=>index.get(id));
	  if(positions.some((position,i)=>i>0&&position<=positions[i-1])||positions[0]<=previous)return false;
	  previous=positions[0];
	  if(group.cover_asset_id!==group.asset_ids[0]||group.id!==group.asset_ids.reduce((smallest,id)=>BigInt(id)<BigInt(smallest)?id:smallest,group.asset_ids[0]))return false;
	  for(const id of group.asset_ids)seen.add(id);
	}
	return true;
  }
  function validLibraryPhotoStacks(value,items){
	const keys=(object,names)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).sort().join(',')===names.split(',').sort().join(',');
	if(!keys(value,'version,scope,index_revision,preference_revision,groups')||value.version!==2||value.scope!=='library'||typeof value.index_revision!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.index_revision)||!Number.isSafeInteger(value.preference_revision)||value.preference_revision<0||!Array.isArray(value.groups))return false;
	const index=new Map(),seen=new Set(),groupIds=new Set();
	for(let i=0;i<items.length;i++){
	  const item=items[i];if(!item||typeof item.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(item.id)||BigInt(item.id)>9223372036854775807n||index.has(item.id))return false;
	  index.set(item.id,i);
	}
	let previous=-1;
	for(const group of value.groups){
	  if(!keys(group,'id,cover_asset_id,asset_ids,count,reason')||typeof group.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(group.id)||BigInt(group.id)>9223372036854775807n||groupIds.has(group.id)||typeof group.cover_asset_id!=='string'||!Array.isArray(group.asset_ids)||!Number.isInteger(group.count)||group.count!==group.asset_ids.length||group.count<2||group.count>24||!['near_capture','same_upload'].includes(group.reason))return false;
	  if(new Set(group.asset_ids).size!==group.asset_ids.length||group.asset_ids.some(id=>typeof id!=='string'||!index.has(id)||seen.has(id)||items[index.get(id)]?.kind!=='image')||!group.asset_ids.includes(group.cover_asset_id))return false;
	  const positions=group.asset_ids.map(id=>index.get(id));
	  if(positions.some((position,i)=>i>0&&position<=positions[i-1])||positions[0]<=previous)return false;
	  previous=positions[0];groupIds.add(group.id);for(const id of group.asset_ids)seen.add(id);
	}
	return true;
  }
  function photoStackReason(reason){return t(reason==='same_upload'?'photoStackSameUpload':'photoStackNearCapture');}
  function activePhotoStack(group){
	const excluded=photoStackState.excluded.get(group.id)||new Set(),ids=group.asset_ids.filter(id=>!excluded.has(id));
	if(ids.length<2)return null;
	const selected=photoStackState.covers.get(group.id);
	const saved=photoStackState.scope==='library'?group.cover_asset_id:null;
	return {ids,cover:ids.includes(selected)?selected:ids.includes(saved)?saved:ids[0]};
  }
  async function writeLibraryPhotoStackPreference(body){
	const isCurrent=photoStackState.isCurrent;if(photoStackState.scope!=='library'||!isCurrent?.()||state.busy||state.locked||photoStackState.preferenceBusy)return;
	const epoch=state.generation,ticket=galleryLoad,account=String(state.profile?.account_id||''),library=String(state.library),page=state.page,indexRevision=photoStackState.indexRevision,revision=photoStackState.preferenceRevision;
	const current=()=>!stale(epoch)&&ticket===galleryLoad&&page===state.page&&library===String(state.library)&&account===String(state.profile?.account_id||'')&&indexRevision===photoStackState.indexRevision&&isCurrent();
	photoStackState.preferenceBusy=true;updatePhotoStackControls();
	$('photo-stack-status').textContent=t('photoStackSaving');
	try{
	  const result=await request(`/photo-stacks/preferences?library=${encodeURIComponent(library)}`,{method:'POST',body:{index_revision:indexRevision,revision:String(revision),group_id:'',cover_asset_id:'',separate_asset_id:'',reset:'0',...body},epoch});
	  if(!current())return;
	  if(!result||result.index_revision!==indexRevision||!Number.isSafeInteger(result.preference_revision)||result.preference_revision<revision){void loadGallery();return;}
	  $('photo-stack-status').textContent=t('photoStackSaved');void loadGallery();
	}catch(error){
	  if(!current())return;
	  if(error.status===401||error.status===403){await failure(error,epoch);}
	  else if(error.status===409){$('photo-stack-status').textContent=t('photoStackConflict');void loadGallery();}
	  else if(!error.status||error.status>=500){$('photo-stack-status').textContent=t('photoStackUnavailable');void loadGallery();}
	  else $('photo-stack-status').textContent=t('photoStackUnavailable');
	}finally{
	  if(current()){
		photoStackState.preferenceBusy=false;
		updatePhotoStackControls();
	  }
	}
  }
  function saveLibraryPhotoStackChoice(group,assetId,kind){
	if(!group||!['cover','separate'].includes(kind))return;
	return writeLibraryPhotoStackPreference({group_id:String(group.id),cover_asset_id:kind==='cover'?String(assetId):'',separate_asset_id:kind==='separate'?String(assetId):'',reset:'0'});
  }
  function resetLibraryPhotoStackChoices(){
	if(photoStackState.scope!=='library'||!photoStackState.isCurrent?.())return;
	return writeLibraryPhotoStackPreference({group_id:'',cover_asset_id:'',separate_asset_id:'',reset:'1'});
  }
  function rerenderPhotoStacks(focusSelector){
	const isCurrent=photoStackState.isCurrent;if(!isCurrent?.())return;
	const envelope=photoStackState.scope==='library'?{version:2,scope:'library',index_revision:photoStackState.indexRevision,preference_revision:photoStackState.preferenceRevision,groups:photoStackState.groups}:{version:1,scope:'page',groups:photoStackState.groups};
	renderGalleryItems(photoStackState.items,isCurrent,'page',envelope);
	if(focusSelector){
	  const target=document.querySelector(focusSelector);target?.focus({preventScroll:true});
	  if(target?.matches('.photo-stack-action[data-stack-action="collapse"],.photo-stack-action[data-stack-action="expand"]')){
		document.documentElement.style.setProperty('--memory-navigation-offset',`${$('memory-navigation').getBoundingClientRect().height+24}px`);
		const heading=target.closest('.photo-stack-heading');
		(heading||target).scrollIntoView({block:heading?'start':'nearest'});
	  }
	}
  }
  function updatePhotoStackControls(){
	const tools=$('photo-stack-tools'),button=$('photo-stack-toggle');if(!tools||!button)return;
	const libraryWide=photoStackState.scope==='library';
	const hasGroups=photoStackState.supported&&photoStackState.groups.some(group=>activePhotoStack(group));
	tools.hidden=libraryWide?false:!hasGroups&&!$('photo-stack-status').textContent;button.hidden=!hasGroups||libraryWide;$('photo-stack-reset').hidden=!libraryWide;
	$('photo-stack-reset').disabled=photoStackState.preferenceBusy;
	for(const control of $('grid').querySelectorAll('.photo-stack-action[data-stack-action="cover"],.photo-stack-action[data-stack-action="separate"]'))
	  control.disabled=photoStackState.preferenceBusy||(control.dataset.stackAction==='cover'&&control.getAttribute('aria-current')==='true');
	$('photo-stack-help').dataset.i18n=libraryWide?'photoStackLibraryHelp':'photoStackHelp';$('photo-stack-help').textContent=t($('photo-stack-help').dataset.i18n);
	if(libraryWide){if(!photoStackState.preferenceBusy)$('photo-stack-status').textContent=t('photoStackPrivate');return;}
	if(!hasGroups)return;
	button.dataset.i18n=photoStackState.mode==='all'?'photoStackStack':'photoStackShowAll';button.textContent=t(button.dataset.i18n);
	button.setAttribute('aria-pressed',String(photoStackState.mode==='all'));
	$('photo-stack-status').textContent='';
  }
  function renderGalleryItems(items,isCurrent,origin='page',stackEnvelope=null) {
	$('grid').replaceChildren();
	galleryItems=items;
	const epoch=state.generation;
	afterGalleryPaint(()=>{
	  if(stale(epoch)||galleryItems!==items)return;
	  if(storyWorkspace)storyWorkspace.setItems(items);
	  else void loadStoryWorkspace(epoch);
	});
	const validV1=origin==='page'&&stackEnvelope&&validPhotoStackPage(stackEnvelope,items),validV2=origin==='page'&&stackEnvelope&&validLibraryPhotoStacks(stackEnvelope,items);
	const valid=Boolean(validV1||validV2),stackGroups=valid?stackEnvelope.groups:[];
	if(origin!=='page'||!stackEnvelope)resetPhotoStacks(photoStackState.identity);
	else if(valid){photoStackState.groups=stackGroups;photoStackState.items=items;photoStackState.supported=true;photoStackState.scope=validV2?'library':'page';photoStackState.indexRevision=validV2?stackEnvelope.index_revision:null;photoStackState.preferenceRevision=validV2?stackEnvelope.preference_revision:0;photoStackState.pageSize=validV2?12:24;photoStackState.isCurrent=isCurrent;if(validV2){photoStackState.mode='stacked';photoStackState.covers.clear();for(const group of stackGroups)photoStackState.covers.set(group.id,group.cover_asset_id);}}
	else {photoStackState.groups=[];photoStackState.items=items;photoStackState.supported=false;photoStackState.scope='page';photoStackState.mode='all';photoStackState.isCurrent=isCurrent;}
	if(origin==='page'&&!stackEnvelope)$('photo-stack-status').textContent=t('photoStackFallback');
	else if(origin==='page'&&stackEnvelope&&!valid)$('photo-stack-status').textContent=t('photoStackUnavailable');
	else $('photo-stack-status').textContent='';
	updatePhotoStackControls();
	const byId=new Map(items.map(item=>[String(item.id),item])),groupByMember=new Map();
	if(photoStackState.mode==='stacked')for(const group of photoStackState.groups)if(activePhotoStack(group))for(const id of activePhotoStack(group).ids)groupByMember.set(id,group);
	const placedGroups=new Set(),placedAssets=new Set();
	function collapseStack(group,stack){
	  if(!isCurrent()||state.locked)return;
	  photoStackState.expanded.delete(group.id);
	  rerenderPhotoStacks(`#grid .asset[data-asset-id="${stack.cover}"] .photo-stack-action[data-stack-action="expand"]`);
	}
	function makeStackRegion(group,stack){
	  const region=el('section');region.className='photo-stack-region';region.dataset.stackId=group.id;
	  const titleId=`photo-stack-title-${group.id}`,membersId=`photo-stack-members-${group.id}`;
	  region.setAttribute('aria-labelledby',titleId);
	  const header=el('div');header.className='photo-stack-heading';
	  const summary=el('div');
	  const title=el('h3');title.id=titleId;title.textContent=t('photoStackCount').replace('{count}',String(stack.ids.length));
	  const reason=el('p');reason.className='photo-stack-reason';reason.textContent=photoStackReason(group.reason);summary.append(title,reason);
	  const collapse=el('button');collapse.type='button';collapse.className='quiet photo-stack-action';collapse.dataset.stackAction='collapse';collapse.setAttribute('aria-expanded','true');collapse.setAttribute('aria-controls',membersId);collapse.textContent=t('photoStackCollapse');
	  onClick(collapse,()=>collapseStack(group,stack));header.append(summary,collapse);
	  const members=el('div');members.id=membersId;members.className='photo-stack-members';
	  for(const memberId of stack.ids){const member=byId.get(memberId);if(member)members.append(addTransferCheckbox(makeAssetCard(member,group,stack,true),member));}
	  region.append(header,members);
	  region.addEventListener('keydown',event=>{
		if(event.key!=='Escape'||event.defaultPrevented||event.isComposing)return;
		event.preventDefault();event.stopPropagation();collapseStack(group,stack);
	  });
	  return region;
	}
	function makeAssetCard(item,group=null,stack=null,expanded=false){
	  const card=el('article');card.className='asset';card.dataset.assetId=item.id;
	  const open=el('button');open.type='button';open.className='asset-open';
	  const accessibleName=assetLabel(item);
	  open.setAttribute('aria-label',group&&stack&&!expanded?`${accessibleName} · ${t('photoStackCount').replace('{count}',String(stack.ids.length))}`:accessibleName);
	  const preview=el('span');preview.className='asset-preview-wrap';
	  const image=el('img');image.loading='lazy';image.alt='';
	  const fallback=el('span');fallback.id=`asset-preview-fallback-${item.id}`;fallback.className='asset-preview-fallback';fallback.dataset.i18n='previewMissing';fallback.hidden=true;fallback.textContent=t('previewMissing');
	  image.addEventListener('error',()=>{
		if(!isCurrent()||!card.isConnected)return;
		image.hidden=true;fallback.hidden=false;open.setAttribute('aria-describedby',fallback.id);
	  },{once:true});
	  image.src=safeMediaURL(item.id,'thumbnail');
	  preview.append(image,fallback);
	  if(group&&stack&&!expanded){const badge=el('span');badge.className='photo-stack-count';badge.textContent=t('photoStackCount').replace('{count}',String(stack.ids.length));preview.append(badge);}
	  const label=el('span');label.className='asset-label';label.textContent=assetLabel(item);open.append(preview,label);
	  if(item.match){const excerpt=el('span');excerpt.className='search-excerpt';excerpt.textContent=t(item.match.source==='family'?'matchedFamily':item.match.source==='ai'?'matchedAI':'matchedLegacy')+' · '+item.match.excerpt;open.append(excerpt);}
	  const openItem=event=>{event?.stopPropagation();if(!isCurrent()||state.locked||state.busy||(discoveryState.active&&!abandonStory()))return;void openAsset(item,{sequence:items,origin});};
	  onClick(open,openItem);card.append(open);
	  onClick(card,event=>{if(event.target.closest('.photo-stack-actions,.asset-select'))return;if(event.target===card)openItem(event);});
	  if(group&&stack){
		if(!expanded){const reason=el('p');reason.className='photo-stack-reason';reason.textContent=photoStackReason(group.reason);card.append(reason);}
		const actions=el('div');actions.className='photo-stack-actions';
		if(!expanded){const expand=el('button');expand.type='button';expand.className='quiet photo-stack-action';expand.dataset.stackAction='expand';expand.setAttribute('aria-expanded','false');expand.textContent=t('photoStackExpand');onClick(expand,event=>{event.stopPropagation();if(!isCurrent()||state.locked)return;photoStackState.expanded.add(group.id);rerenderPhotoStacks(`#grid .photo-stack-region[data-stack-id="${group.id}"] .photo-stack-action[data-stack-action="collapse"]`);});actions.append(expand);}
		else {
		  const choose=el('button');choose.type='button';choose.className='quiet photo-stack-action photo-stack-member';choose.dataset.stackAction='cover';choose.setAttribute('aria-current',String(stack.cover===item.id));choose.textContent=t('photoStackChooseCover');choose.disabled=stack.cover===item.id;onClick(choose,event=>{event.stopPropagation();if(photoStackState.scope==='library')void saveLibraryPhotoStackChoice(group,item.id,'cover');else{photoStackState.covers.set(group.id,item.id);rerenderPhotoStacks(`#grid .asset[data-asset-id="${item.id}"] .asset-open`);}});
		  const separate=el('button');separate.type='button';separate.className='quiet photo-stack-action';separate.dataset.stackAction='separate';separate.textContent=t('photoStackShowSeparately');onClick(separate,event=>{event.stopPropagation();if(photoStackState.scope==='library')void saveLibraryPhotoStackChoice(group,item.id,'separate');else{const excluded=photoStackState.excluded.get(group.id)||new Set();excluded.add(item.id);photoStackState.excluded.set(group.id,excluded);rerenderPhotoStacks(`#grid .asset[data-asset-id="${item.id}"] .asset-open`);}});
		  actions.append(choose,separate);
		}
		card.append(actions);
	  }
	  return card;
	}
	for(const item of items){
	  const id=String(item.id),group=groupByMember.get(id);
	  if(group){
		if(placedGroups.has(group.id))continue;
		const stack=activePhotoStack(group);if(!stack)continue;
		placedGroups.add(group.id);for(const memberId of stack.ids)placedAssets.add(memberId);
		if(photoStackState.expanded.has(group.id)){
		  $('grid').append(makeStackRegion(group,stack));
		}else{
		  const cover=byId.get(stack.cover);if(cover)$('grid').append(addTransferCheckbox(makeAssetCard(cover,group,stack,false),cover));
		}
		continue;
	  }
	  if(placedAssets.has(id))continue;
	  $('grid').append(addTransferCheckbox(makeAssetCard(item),item));
	}
  }
  function renderDiscoverySummary(message='',{retry=false}={}) {
	const active=discoveryState.active;$('gallery-filter-summary').hidden=!active;
	$('gallery-filter-chips').replaceChildren();$('gallery-filter-actions').replaceChildren();
	if(!active){$('gallery-filter-count').textContent='';$('gallery-filter-status').textContent='';return;}
	const token=discoveryState.modeToken,owner={account:String(state.profile?.account_id||''),library:String(state.library||'')},ticket=galleryLoad,page=discoveryState.page;
	const current=()=>discoveryState.active&&discoveryState.modeToken===token&&ticket===galleryLoad&&page===discoveryState.page&&page===state.page&&owner.account===String(state.profile?.account_id||'')&&owner.library===String(state.library||'');
	const clear=el('button');clear.type='button';clear.className='quiet';clear.textContent=t('clearFilter');onClick(clear,()=>{if(current())clearGalleryFilters();});$('gallery-filter-actions').append(clear);
	if(retry){const retryButton=el('button');retryButton.type='button';retryButton.className='quiet';retryButton.textContent=t('discoveryRetry');onClick(retryButton,()=>{if(!current()||!abandonStory())return;if(discoveryState.binding)void loadDiscovery();else void openDiscovery().then(ready=>{if(ready&&discoveryState.active&&discoveryState.modeToken===token&&owner.account===String(state.profile?.account_id||'')&&owner.library===String(state.library||''))void loadDiscovery();});});$('gallery-filter-actions').append(retryButton);}
	const filters=discoveryState.appliedFilters||{};
	const chips=[];
	for(const location of filters.locations||[])chips.push(discoveryState.appliedLocationLabels.get(String(location))||String(location));
	for(const media of filters.media||[])chips.push(t(media==='video'?'mediaVideo':'mediaImage'));
	if(filters.date?.from||filters.date?.to)chips.push(`${filters.date.from?`${t('dateFrom')} ${filters.date.from}`:''}${filters.date.from&&filters.date.to?' – ':''}${filters.date.to?`${t('dateTo')} ${filters.date.to}`:''}`);
	for(const value of chips){const chip=el('span');chip.className='gallery-filter-chip';chip.textContent=value;$('gallery-filter-chips').append(chip);}
	$('gallery-filter-count').textContent=Number.isInteger(discoveryState.total)?t('discoveryResults').replace('{count}',discoveryState.total):'';
	$('gallery-filter-status').textContent=message;
  }
  function clearDiscoveryMode({clearInputs=false,clearBinding=false}={}) {
	discoveryState.searchLoad++;galleryLoad++;discoveryState.modeToken++;discoveryState.active=false;discoveryState.applied=false;discoveryState.appliedFilters=null;
	discoveryState.appliedLocationLabels.clear();discoveryState.fingerprint=null;discoveryState.page=1;discoveryState.total=0;
	if(clearBinding){discoveryState.binding=null;discoveryState.owner=null;discoveryState.facetLoad++;}
	if(clearInputs){$('discovery-media').value='all';resetVideoMoments();$('discovery-from').value='';$('discovery-to').value='';discoveryState.selectedPlaces.clear();discoveryState.selectedPlaceLabels.clear();renderSelectedPlaces();}
	$('discovery-status').textContent='';renderDiscoverySummary();
  }
  function clearGalleryFilters(){
	if(state.busy||state.locked||!abandonStory())return;
	clearDiscoveryMode({clearInputs:true});storyState.search=null;$('search-text').value='';state.page=1;void loadGallery();
  }
  function resetVideoMoments(){
	videoMomentsScope?.controller.abort();
	videoMomentsScope=null;
	$('video-moments-panel').hidden=true;
	$('video-moments-query').value='';
	$('video-moments-status').textContent='';
	$('video-moments-results').replaceChildren();
	$('video-moments-search').disabled=false;
  }
  function videoMomentsCurrent(scope){
	return !!scope&&scope===videoMomentsScope&&!stale(scope.epoch)&&!state.locked&&
	  scope.library===state.library&&$('discovery-panel').open&&$('discovery-media').value==='video';
  }
  async function probeVideoMoments(){
	resetVideoMoments();
	if(!state.library||state.locked||!$('discovery-panel').open||$('discovery-media').value!=='video')return;
	const scope={library:state.library,epoch:state.generation,controller:new AbortController(),
	  base:`/libraries/${encodeURIComponent(state.library)}/video-moments/v1`};
	videoMomentsScope=scope;
	try{
	  const value=await request(scope.base+'/capabilities',{epoch:scope.epoch,signal:scope.controller.signal});
	  if(!videoMomentsCurrent(scope))return;
	  if(value?.version===1&&value.enabled===true&&value.search?.max_moments===32&&
		  value.search.playback_revision==='sha256')$('video-moments-panel').hidden=false;
	}catch(error){
	  // Older or unconfigured servers can deny this optional capability.
	  if(videoMomentsCurrent(scope))resetVideoMoments();
	}
  }
  function validVideoMoment(item){
	return item&&Object.keys(item).sort().join(',')==='asset_id,end_sec,label,playback_revision,start_sec'&&
	  typeof item.asset_id==='string'&&/^[1-9][0-9]{0,18}$/.test(item.asset_id)&&BigInt(item.asset_id)<=9223372036854775807n&&
	  typeof item.label==='string'&&item.label.length>0&&[...item.label].length<=160&&
	  typeof item.playback_revision==='string'&&/^[a-f0-9]{64}$/.test(item.playback_revision)&&
	  Number.isFinite(item.start_sec)&&Number.isFinite(item.end_sec)&&
	  item.start_sec>=0&&item.end_sec>item.start_sec&&item.end_sec<=86400;
  }
  function videoMomentTime(seconds){
	const ms=Math.round(seconds*1000),whole=Math.floor(ms/1000),fraction=ms%1000;
	const suffix=fraction?'.'+String(fraction).padStart(3,'0').replace(/0+$/,''):'';
	return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}${suffix}`;
  }
  async function searchVideoMoments(event){
	event.preventDefault();
	const scope=videoMomentsScope,search=$('video-moments-search'),status=$('video-moments-status');
	if(!videoMomentsCurrent(scope)||search.disabled||$('video-moments-panel').hidden)return;
	const query=$('video-moments-query').value.trim();
	if(!query||[...query].length>128)return;
	search.disabled=true;status.textContent=t('loading');$('video-moments-results').replaceChildren();
	try{
	  const value=await request(scope.base+'/search',{method:'POST',body:{query},epoch:scope.epoch,signal:scope.controller.signal});
	  if(!videoMomentsCurrent(scope))return;
	  if(value?.version!==1||!Array.isArray(value.results)||value.results.length>32||!value.results.every(validVideoMoment)){
		throw new Error('Invalid video moments');
	  }
	  for(const moment of value.results){
		const row=el('li'),button=el('button');
		button.type='button';button.className='quiet';
		const time=el('time');time.className='video-moment-time';time.dateTime=`PT${moment.start_sec}S`;
		time.textContent=`${videoMomentTime(moment.start_sec)} – ${videoMomentTime(moment.end_sec)}`;
		const label=el('span');label.textContent=moment.label;
		button.append(time,label);row.append(button);$('video-moments-results').append(row);
		onClick(button,()=>{
		  if(videoMomentsCurrent(scope)&&!state.busy&&abandonStory())void openAsset({id:moment.asset_id,kind:'video'},{moment});
		});
	  }
	  status.textContent=value.results.length?'':t('videoMomentsEmpty');
	}catch(error){
	  if(!videoMomentsCurrent(scope))return;
	  status.textContent=t(error.status===409?'videoMomentChanged':'videoMomentsUnavailable');
	  if(error.status===401||error.status===403)await failure(error,scope.epoch);
	}finally{
	  if(videoMomentsCurrent(scope))search.disabled=false;
	}
  }
  async function loadGallery({refreshDiscovery=false,preserveLocaleResume=false,uploadNotice=null}={}) {
	if(!state.library||state.locked)return;
	if(discoveryState.active&&(discoveryState.owner?.library!==String(state.library)||discoveryState.owner?.account!==String(state.profile?.account_id)))clearDiscoveryMode({clearInputs:true,clearBinding:true});
	if(discoveryState.active){
	  if(refreshDiscovery||!discoveryState.binding){discoveryState.page=1;state.page=1;const ready=await openDiscovery();if(!ready||!discoveryState.binding){if(!discoveryState.active)return loadGallery();return false;}}
	  return loadDiscovery();
	}
	const ticket=++galleryLoad,epoch=invalidate({preserveLocaleResume,keepUpdates:true}),library=String(state.library),identity=`${state.profile?.account_id||''}\u0000${library}\u0000${state.page}`;resetPhotoStacks(identity);status('loading');
	try {
	  let result,stacks=null,normalGallery=!storyState.search;
	  if(!normalGallery)result=await request(libraryPath('/library/search'),{method:'POST',body:{...storyState.search,page:String(state.page),media:'all'},epoch});
	  else {
		let libraryResult=null;
		try{libraryResult=await request(`/photo-stacks/gallery?${new URLSearchParams({library,page:String(state.page),media:'all'})}`,{epoch});}
		catch(error){if(stale(epoch)||error.status!==404)throw error;}
		if(libraryResult){
		  const candidateGroups=Array.isArray(libraryResult?.photo_stacks?.groups)?libraryResult.photo_stacks.groups:[];
		  const positionCount=Array.isArray(libraryResult?.items)?libraryResult.items.length-candidateGroups.reduce((sum,group)=>sum+(Number.isInteger(group?.count)?group.count-1:0),0):-1;
		  const expectedPositions=Number.isSafeInteger(libraryResult?.total)?Math.max(0,Math.min(12,libraryResult.total-(state.page-1)*12)):-1;
		  if(libraryResult?.page===state.page&&libraryResult.page_size===12&&Number.isSafeInteger(libraryResult.total)&&libraryResult.total>=0&&Array.isArray(libraryResult.items)&&libraryResult.items.length<=288&&positionCount===expectedPositions&&validLibraryPhotoStacks(libraryResult.photo_stacks,libraryResult.items)){result=libraryResult;stacks=libraryResult.photo_stacks;}
		  else {stacks={version:2,scope:'library',index_revision:'invalid',preference_revision:-1,groups:[]};result=await request(libraryPath('/assets',{page:String(state.page),page_size:'24'}),{epoch});}
		}else{
		  try{result=await request(libraryPath('/assets',{page:String(state.page),page_size:'24',photo_stacks:'1'}),{epoch});stacks=result.photo_stacks??null;}
		  catch(fallbackError){if(stale(epoch)||![400,404].includes(fallbackError.status))throw fallbackError;result=await request(libraryPath('/assets',{page:String(state.page),page_size:'24'}),{epoch});}
		}
	  }
	  const current=()=>!stale(epoch)&&ticket===galleryLoad&&!discoveryState.active&&library===String(state.library);
	  if(!current())return false;
	  state.total=result.total;renderGalleryItems(result.items,current,normalGallery?'page':'search',stacks);
	  $('empty').hidden=result.items.length>0;$('empty').textContent=t(storyState.search?'noMatches':'noPhotos');$('gallery-filter-summary').hidden=true;
	  updateTransferUI();void loadTransferAvailability(epoch);
	  const pageSize=photoStackState.scope==='library'?12:24;photoStackState.pageSize=pageSize;const pages=Math.max(1,Math.ceil(result.total/pageSize));$('pagination').hidden=result.total===0;$('previous').disabled=state.page===1;$('next').disabled=state.page>=pages;
	  $('page-input').max=String(pages);$('page-input').value=String(state.page);$('page-label').textContent=`${t('page')} ${state.page} ${t('of')} ${pages} · ${result.total} ${t('photos')}`;status('');
	  if(!$('members-panel').hidden&&$('members-panel').open)void loadMembers();if(!$('uploads-panel').hidden&&$('uploads-panel').open)void loadUploads(uploadNotice);if(!$('tag-review-panel').hidden&&$('tag-review-panel').open)void loadProposedTags();
	  if($('directory-panel').open)void loadDirectory();if($('tags-panel').open)void loadTags();if($('duplicates-panel').open)void loadDuplicates();if($('family-tags-panel').open)void loadFamilyTags();
	  // Let the browser queue visible thumbnails before the library-wide
	  // filter read. A deliberate open or a newer page wins the race.
	  if(!discoveryState.binding){
		if($('discovery-panel').open)void openDiscovery();
		else{
		  const initialRead=discoveryState.facetLoad;
		  afterGalleryPaint(()=>{
			if(current()&&!state.locked&&!discoveryState.binding&&initialRead===discoveryState.facetLoad)
			  void openDiscovery();
		  });
		}
	  }
	  if(!$('people-panel').hidden&&$('people-panel').open)void loadPeople();
	  $('album-create').hidden=state.profile?.memberships.find(m=>m.library_id===state.library&&m.available)?.role!=='owner';if($('albums-panel').open)void loadAlbums();
	  if(albumState.draft){if(albumState.draft.library===state.library&&albumState.draft.account===state.profile?.account_id&&!$('album-create').hidden)editAlbum(null,albumState.draft);else albumState.draft=null;}
	  return true;
	} catch(error) {if(ticket===galleryLoad&&!discoveryState.active)await failure(error,epoch);return false;}
  }
  function loadVoiceTools(){
	// Controls also recognize typed page and pick commands. A slow or missed
	// script must not hold up chat. Retry failed loads when Jude reopens.
	if(!window.PhotoHouseVoiceSessionControl)
	  void loadPanelScript('voice-controls').then(()=>syncJude(),()=>{});
	if(!assistantVoiceTiming)
	  void loadPanelScript('voice-timing').then(()=>{assistantVoiceTiming??=window.PhotoHouseVoiceTurnTiming?.()||null;},()=>{});
  }
  async function finishAssistantRestore(gate,available,recovery,focusRevision,scrollY){
	const epoch=state.generation;
	let retryCapabilitiesOnReopen=false;
	try{
	  if(assistantRestoreGate!==gate||state.locked||document.hidden)return;
	  loadVoiceTools();
	  await loadPanelScript('assistant-private-workspace');
	  if(stale(epoch)||assistantRestoreGate!==gate)return;
	  initializePrivateAssistant();
	  const binding=jude.binding;
	  if(binding)jude.binding=Object.freeze({...binding,generation:epoch});
	  [retryCapabilitiesOnReopen]=await assistantStartupReads(
		loadAssistantCapabilities(epoch),loadPrivateAssistant(epoch));
	  if(stale(epoch))return;
	  assistantNeedsRestore=retryCapabilitiesOnReopen;
	  presentAssistantRecovery(epoch,available,recovery,focusRevision,scrollY);
	}catch{
	  if(!stale(epoch))$jude('status').textContent=t('assistantPanelLoadFailed');
	}finally{
	  if(assistantRestoreGate===gate){
		assistantRestoreGate=null;
		syncJude();
		if(!stale(epoch)&&$jude('workspace-dialog').open&&
		   document.activeElement===assistantPendingFocus?.element&&assistantFocusRevision===assistantPendingFocus.revision){
		  if(retryCapabilitiesOnReopen){
			const notice=$jude('status');
			notice.tabIndex=-1;
			notice.focus();
		  }else if(!assistantNeedsRestore)focusAssistantWorkspace();
		}
		assistantPendingFocus=null;
	  }
	}
  }
  function restoreAssistantIfNeeded(){
	if(assistantRestoreGate||state.locked||!state.profile||!state.library)return;
	if(!assistantNeedsRestore){
	  loadVoiceTools();
	  if(chat&&!chat.state().capabilities)void loadPrivateAssistant(state.generation);
	  return;
	}
	// Gallery navigation can cancel an in-flight capability read. Bind the retry
	// to the current scope when the Assistant is opened again.
	const gate={};assistantRestoreGate=gate;syncJude();
	void finishAssistantRestore(gate,availableLibraries(state.profile),readAssistantRecoveryPointer(),
	  assistantFocusRevision,window.scrollY);
  }
  async function restore(load=true,localeIntent=null,expectedPhone=null,joining=null) {
	const ownsLocaleIntent=!!localeIntent&&localeAssistantResume===localeIntent&&localeIntent.sourceGeneration===state.generation;
	const ownsCurrentLocaleIntent=()=>ownsLocaleIntent&&localeAssistantResume===localeIntent;
	const epoch=invalidate({preserveLocaleResume:ownsLocaleIntent}),restoreGate={},restoreFocusRevision=assistantFocusRevision,restoreScrollY=window.scrollY;let readyGeneration=epoch,restored=false,assistantDeferred=false;
	assistantRestoreGate=restoreGate;if(jude.voiceSession.phase!=='idle')endAssistantVoice();syncJude();
	// Keep upload history unavailable until the catalogue and gallery have
	// settled. loadGallery() invalidates the
	// current view, so revealing the control earlier could discard an open
	// history panel during this same restore.
	$('my-uploads-open').hidden=true;$('my-uploads-panel').hidden=true;
	const cancelPhone=$('cancel-invite-phone');
	if(cancelPhone)cancelPhone.hidden=true;
	try {
	  let pendingInviteCancel=false;
	  const {navigation_catalogue:navigationCatalogue,...profile}=await request('/auth/session',{
		epoch,extraHeaders:{'X-PhotoHouse-Session-View':'navigation'},onResponse:response=>{
		pendingInviteCancel=response.headers.get('X-PhotoHouse-Pending-Invite-Cancel')==='1';
	  }});
	  if(stale(epoch))return;
	  // The cookie can change between the recovery probe and this request.
	  if(expectedPhone!==null&&profile.phone_login!==expectedPhone){
		offerSessionSignOut(profile);return false;
	  }
	  clearSessionChoice();
	  $('code').value='';
	  if(receivedInvite?.account&&receivedInvite.account!==profile.account_id)forgetInvitation();
	  const firstLinkView=receivedInvite&&!receivedInvite.account;
	  if(receivedInvite)receivedInvite.account=profile.account_id;
	  state.sessionCheckFailed=false;
	  const previousAccount=state.profile?.account_id;
	  if(previousAccount&&previousAccount!==profile.account_id){clearAssistantRecoveryPointer();readerBookmark.clear();}
	  let recovery=readAssistantRecoveryPointer();
	  if(recovery&&recovery.account_id!==profile.account_id){clearAssistantRecoveryPointer(recovery.request_id);recovery=null;}
	  if(previousAccount!==profile.account_id){jude.transcribe=false;jude.speech=false;resetAssistant();jude.binding=null;state.library=null;}
	  if(state.profile?.account_id!==profile.account_id){clearPeopleReview({hide:true});peopleState.page=1;peopleState.query='';$('people-query').value='';directoryState.page=1;directoryState.query='';$('directory-query').value='';tagState.page=1;tagState.query='';tagState.tag=null;tagState.open=null;$('tag-query').value='';$('tag-assets').replaceChildren();familyTagState.page=1;familyTagState.query='';familyTagState.tag=null;$('family-tag-query').value='';$('family-tag-assets').replaceChildren();uploadState.page=1;}
	  state.profile=profile;state.csrf=profile.csrf_token;state.locked=false;
	  $('auth').hidden=true;$('library').hidden=false;$('account-label').textContent=profile.phone_login;
	  const available=availableLibraries(profile);
	  // A new registration creates exactly one membership. For an existing
	  // account the server must identify the library it actually granted.
	  const newlyJoined=joining?.registered&&available.length===1?available[0]:
		joining&&joining.account===profile.account_id&&available.find(m=>m.library_id===joining.library);
	  if(newlyJoined&&['viewer','contributor'].includes(newlyJoined.role)){
		if(previousAccount===profile.account_id)selectLibrary(newlyJoined.library_id);
		else state.library=newlyJoined.library_id;
		familyWelcome={account:profile.account_id,library:newlyJoined.library_id};
	  }
	  if(familyWelcome&&(familyWelcome.account!==profile.account_id||familyWelcome.library!==state.library||
		  !available.some(m=>m.library_id===familyWelcome.library)))familyWelcome=null;
	  // Keep the call to action unavailable until the new gallery and its
	  // upload controls are ready. This also clears the previous account's greeting.
	  $('link-invitation').hidden=$('invitation-welcome').hidden=true;
	  $('my-uploads-open').hidden=true;$('my-uploads-panel').hidden=true;
	  if(recovery&&!available.some(m=>m.library_id===recovery.library_id)){clearAssistantRecoveryPointer(recovery.request_id);recovery=null;}
	  let storyResume=readAssistantStoryResume();
	  if(storyResume&&(storyResume.account!==profile.account_id||!available.some(m=>m.library_id===storyResume.library))){
		writeAssistantStoryResume(null);storyResume=null;
	  }
	  if(!available.some(m=>m.library_id===state.library)){
		state.library=recovery?.library_id??storyResume?.library??available[0]?.library_id??null;
		state.page=1;state.memberPage=1;
	  }
	  if(navigationCatalogue===undefined){
		applyLibraryCatalogue(null);
		await loadLibraryCatalogue(epoch);
	  }else applyLibraryCatalogue(navigationCatalogue);
	  if(stale(epoch))return false;
	  if(state.catalogue?.items?.length&&!state.catalogue.items.some(item=>String(item.id)===String(state.library))){state.library=available.find(member=>state.catalogue.items.some(item=>String(item.id)===member.library_id))?.library_id||null;state.page=1;}
	  if(storyResume&&storyResume.library!==state.library)writeAssistantStoryResume(null);
	  $('library-select').value=state.library||'';
	  const isOwner=available.some(m=>m.library_id===state.library&&m.role==='owner');
	  $('owner-panel').hidden=!isOwner;$('uploads-panel').hidden=!isOwner;$('uploads-open').hidden=!isOwner;$('tag-review-panel').hidden=!isOwner;
	  $('members-panel').hidden=$('owner-panel').hidden;
	  $('people-panel').hidden=$('owner-panel').hidden;
	  if(!state.library) {$('empty').hidden=false;$('empty').textContent=t('noLibrary');jude.transcribe=false;jude.speech=false;$jude('form').hidden=true;$jude('voice').hidden=true;$jude('status').textContent=t('assistantUnavailable');status('');}
	  else {
		prepareAssistantRestore(epoch,{clearTrail:ownsLocaleIntent});
		if(load){const loaded=await loadGallery({refreshDiscovery:true,preserveLocaleResume:ownsCurrentLocaleIntent()});if(!loaded){if(ownsLocaleIntent)discardLocaleAssistantResume(localeIntent,{clearDraft:true});return false;}readyGeneration=state.generation;}
		if(state.profile?.account_id!==profile.account_id)return;
	  }
	  if(stale(readyGeneration)||state.locked||state.profile?.account_id!==profile.account_id)return false;
	  if(ownsCurrentLocaleIntent()){
		if(String(profile.account_id)===localeIntent.account&&state.library===localeIntent.library){
		  localeAssistantResume=Object.freeze({...localeIntent,targetGeneration:state.generation});
		  localeAssistantResumeOwner=localeAssistantResume;
		}else discardLocaleAssistantResume(localeIntent,{clearDraft:true});
	  }
	  $('my-uploads-open').hidden=!available.length;$('my-uploads-panel').hidden=!available.length;
	  if(available.length){
		void webUploadHint();
		if(load)afterGalleryPaint(()=>{if(!stale(readyGeneration))void uploadUpdates.refresh();});
	  }
	  if(cancelPhone)cancelPhone.hidden=!isOwner||!pendingInviteCancel;
	  renderInvitation();
	  if(firstLinkView&&!$('link-invitation').hidden)focusInvitation('link-title');
	  if(newlyJoined&&!$('invitation-welcome').hidden)focusInvitation('joined-title');
	  restored=true;
	  if(state.library&&(recovery||$jude('panel').open)){
		assistantDeferred=true;
		afterGalleryPaint(()=>void finishAssistantRestore(restoreGate,available,recovery,restoreFocusRevision,restoreScrollY));
	  }
	  return true;
	} catch(error) {
	  if(error.name==='AbortError'||stale(epoch))return;
	  state.sessionCheckFailed=error.status!==401;
	  if(ownsLocaleIntent)discardLocaleAssistantResume(localeIntent,{clearDraft:true});
	  if(error.status===401) {
		writeAssistantStoryResume(null);
		showAuth();
		if(receivedInvite&&!receivedInvite.opened){
		  receivedInvite.opened=true;
		  setMode('register');
		}else if(receivedInvite&&state.mode==='register')$('code').value=receivedInvite.code;
		renderInvitation();
		status('');
	  }
	  else {showAuth();status(errorStatus(error));}
	} finally {
	  if(!assistantDeferred&&assistantRestoreGate===restoreGate){
		if(!restored||!state.library){
		  jude.transcribe=false;jude.speech=false;
		  assistantNeedsRestore=false;
		}
		assistantRestoreGate=null;syncJude();
	  }
	}
  }
  function setMode(mode) {
	if(state.busy)return;state.mode=mode;
	$('login-tab').setAttribute('aria-pressed',String(mode==='login'));
	$('register-tab').setAttribute('aria-pressed',String(mode==='register'));
	$('registration-fields').hidden=mode!=='register';$('code').required=mode==='register';$('name').required=mode==='register';
	$('password').autocomplete=mode==='register'?'new-password':'current-password';
	$('password').minLength=mode==='register'?8:1;$('password').value='';
	$('code').value=mode==='register'&&receivedInvite?receivedInvite.code:'';
	status('');translate();
  }
  // UI convenience only: transport and stored identities remain explicit E.164.
  function phoneForRequest(value) {
	const compact=value.replace(/[ ()-]/g,'');
	if(/^\+[1-9][0-9]{7,14}$/.test(compact))return compact;
	if(/^[0-9]{11}$/.test(compact))return '+86'+compact;
	return null;
  }
  async function signIn(event) {
	event.preventDefault();if(state.busy)return;
	status('');
	const phone=phoneForRequest($('phone').value),password=$('password').value;
	if(!phone) {status('invalidPhone');return;}
	if(state.mode==='register'&&(Array.from(password).length<8||Array.from(password).length>128)){status('invalidPassword');return;}
	// The name is required at registration: it is how the family recognises a member, and it
	// is the source of that member's incoming upload folder label.
	if(state.mode==='register'&&!$('name').value.trim()){status('invalidName');return;}
	state.busy=true;$('auth-submit').disabled=true;translate();const epoch=invalidate();
	const body={phone,password,transport:'web'};
	if(state.mode==='register'){body.code=receivedInvite?.code||$('code').value;body.name=$('name').value.trim();}
	try {
	  // A failed session check may have left a valid HttpOnly cookie in the browser.
	  // Confirm that state before sending a password: the server deliberately rejects
	  // login requests which already carry a session cookie.
	  if(state.sessionCheckFailed){
		let session;
		try {session=await request('/auth/session',{epoch});}
		catch(error){if(error.status!==401)throw error;state.sessionCheckFailed=false;}
		if(stale(epoch))return;
		clearSessionChoice();
		if(session){
		  if(state.mode!=='login'||session.phone_login!==phone){offerSessionSignOut(session);return;}
		  $('password').value='';await restore(true,null,phone);return;
		}
	  }
	  await request('/auth/'+state.mode,{method:'POST',body,epoch});
	  if(!stale(epoch)){
		const registered=state.mode==='register';
		if(registered)forgetInvitation();
		$('password').value='';$('code').value='';$('name').value='';
		await restore(true,null,phone,registered?{registered:true}:null);
	  }
	} catch(error) {if(error.name!=='AbortError'&&!stale(epoch))status(errorStatus(error));}
	finally {state.busy=false;$('auth-submit').disabled=false;translate();}
  }
  async function signOut() {
	if(!abandonStory())return;storyState.suspended=null;storyState.search=null;
	if(state.busy)return;readerBookmark.clear();forgetInvitation();clearAssistantRecoveryPointer();writeAssistantStoryResume(null);state.busy=true;state.locked=true;const epoch=invalidate();status('working');
	try {
	  await request('/auth/logout',{method:'POST',epoch});
	  if(!stale(epoch)){showAuth();status('signedOut');channel?.postMessage('session-changed');}
	} catch(error) {if(error.name!=='AbortError'&&!stale(epoch))status('logoutFailed');}
	finally {state.busy=false;}
  }
  function renderInviteRole(){
	const invite=state.invite;
	$('invite-result-role').textContent=invite?t('inviteResultRole')
	  .replace('{role}',t(invite.role)).replace('{phone}','••••\u00a0'+invite.phone.slice(-4)):'';
  }
  async function invite(event) {
	event.preventDefault();if(state.busy||state.locked)return;
	const phone=phoneForRequest($('invite-phone').value);
	if(!phone){status('invalidPhone');return;}
	state.busy=true;const epoch=state.generation;
	const library=state.library,role=$('invite-contributor').checked?'contributor':'viewer';
	const form=$('invite-form');
	$('invitation-result').hidden=true;$('created-code').value='';state.invite=null;renderInviteRole();
	const controls=[$('invite-roles'),$('invite-phone'),form.querySelector('button[type=submit]')];
	for(const control of controls)control.disabled=true;
	try {
	  // Retain the default request shape for viewers. An older server must
	  // explicitly refuse an unknown role, never issue a different invitation.
	  const result=await request(`/libraries/${encodeURIComponent(library)}/invitations`,{
		method:'POST',body:role==='viewer'?{phone}:{phone,role},epoch,
	  });
	  if(stale(epoch)||library!==state.library)return;
	  state.invite={code:result.code,library,phone,role};renderInviteRole();
	  $('created-code').value=result.code;$('invitation-result').hidden=false;status('');
	  const share=$('share-invite-link');
	  if(share)share.hidden=typeof navigator.share!=='function'||!registrationLink(state.invite);
	  // Keep the invitation and its sharing actions in view after the phone
	  // keyboard closes, including with enlarged text and sticky navigation.
	  $('invite-result-role').focus({preventScroll:true});
	  $('invitation-result').scrollIntoView({block:'start'});
	} catch(error){await failure(error,epoch);}
	finally{for(const control of controls)control.disabled=false;state.busy=false;}
  }
  function registrationLink(invite) {
	if(!invite||invite.library!==state.library||typeof invite.code!=='string'||
		!/^[a-f0-9]{8}(?:-[a-f0-9]{8}){3}$/.test(invite.code))return null;
	return `${location.origin}${location.pathname}#invite=${invite.code}`;
  }
  async function copyInviteLink() {
	const invite=state.invite,epoch=state.generation;
	const link=registrationLink(invite);
	if(state.busy||state.locked||!link)return;
	try {
	  if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');
	  await navigator.clipboard.writeText(link);
	  if(!stale(epoch)&&state.invite===invite)status('inviteLinkCopied');
	} catch {
	  if(!stale(epoch)&&state.invite===invite)status('inviteLinkCopyFailed');
	}
  }
  async function shareInviteLink() {
	const invite=state.invite,epoch=state.generation,button=$('share-invite-link');
	const link=registrationLink(invite);
	if(state.busy||state.locked||button.disabled||!link||typeof navigator.share!=='function')return;
	button.disabled=true;
	try {
	  await navigator.share({title:t('inviteShareTitle'),url:link});
	} catch(error) {
	  if(error?.name!=='AbortError'&&!stale(epoch)&&state.invite===invite)status('inviteShareFailed');
	} finally {
	  button.disabled=false;
	}
  }
  async function cancelInvite(byPhone=false) {
	if(state.busy||state.locked||!state.library)return;
	const invite=state.invite,library=state.library,epoch=state.generation;
	if(byPhone?$('cancel-invite-phone')?.hidden!==false:invite?.library!==library)return;
	const phone=byPhone?phoneForRequest($('invite-phone').value):null;
	if(byPhone&&!phone){status('invalidPhone');return;}
	state.busy=true;
	try {
	  await request(`/libraries/${encodeURIComponent(library)}/invitations/cancel`,{method:'POST',body:byPhone?{phone}:{code:invite.code},epoch});
	  if(stale(epoch)||state.library!==library)return;
	  if(state.invite===invite&&(!byPhone||invite?.phone===phone)){
		$('invite-viewer').checked=true;
		$('created-code').value='';$('invitation-result').hidden=true;state.invite=null;renderInviteRole();
	  }
	  status(byPhone?'pendingInviteCancelled':'cancelled');
	} catch(error){await failure(error,epoch);}finally{state.busy=false;}
  }
  async function acceptInvitation(link){
	if(state.busy||state.locked||!state.profile||document.hidden)return;
	const account=state.profile.account_id,epoch=state.generation;
	if(link&&(link!==receivedInvite||link.account!==account))return;
	if(webUploadState.plan||webUploadState.operation||uploadStory.active||albumState.draft?.dirty||storyState.dirty){
	  if(link){link.notice='linkInProgress';renderInvitation();}
	  else status('linkInProgress');
	  return;
	}
	if(!abandonStory())return;
	const code=link?link.code:$('accept-code').value;
	const checkOnly=link?.notice==='linkUnconfirmed';
	state.busy=acceptingInvitation=true;
	renderInvitation();
	try{
	  if(checkOnly){
		// The server may already have consumed this single-use link. A read
		// can refresh the list but cannot identify which invitation succeeded.
		forgetInvitation();
		if(await restore()&&state.profile?.account_id===account){
		  status('linkChecked');$('library-select').focus();
		}
		return;
	  }
	  if(link)link.notice='';
	  const result=await request('/auth/invitations/accept',{method:'POST',body:{code},epoch,
		extraHeaders:{'X-PhotoHouse-Invitation-View':'joined-library'}});
	  if(stale(epoch)||state.profile?.account_id!==account)return;
	  if(result?.ok!==true)throw new Error('Unconfirmed invitation');
	  forgetInvitation();
	  $('accept-panel').open=false;
	  // Older servers only return ok. Refresh membership but never guess a library from list order.
	  const library=typeof result.library_id==='string'?result.library_id:null;
	  const restored=await restore(true,null,null,{account,library});
	  if(restored&&state.profile?.account_id===account&&!familyWelcome)status('accepted');
	}catch(error){
	  if(state.profile?.account_id!==account)return;
	  if(error.name==='AbortError'||stale(epoch)){
		if(link&&link===receivedInvite)link.notice='linkUnconfirmed';
		return;
	  }
	  if(!link){await failure(error,epoch);return;}
	  if(receivedInvite!==link)return;
	  const denied=error.status===401||error.status===403;
	  link.notice=denied?'linkDenied':error.status===429?'limited':'linkUnconfirmed';
	  // An expired session and a bad code both return 401. Recheck the cookie,
	  // without attempting to redeem the invitation a second time.
	  if(denied)await restore();
	}finally{
	  state.busy=acceptingInvitation=false;
	  renderInvitation();
	}
  }
  function leaveWelcome(upload){
	if(state.busy||state.locked||$('invitation-welcome').hidden)return;
	familyWelcome=null;renderInvitation();
	if(upload){
	  $('my-uploads-open').click();
	  $('web-upload-file').focus({preventScroll:true});
	}else{
	  const target=$('empty').hidden?$('grid'):$('empty');
	  target.tabIndex=-1;
	  target.focus({preventScroll:true});
	  target.scrollIntoView({block:'start'});
	}
  }
  function currentLibraryName(){
	const membership=state.profile?.memberships?.find(item=>item.library_id===state.library);
	return String(membership?.name||membership?.title||membership?.library_name||$('library-select').selectedOptions[0]?.textContent||state.library||'this library');
  }
  function uploadErrorKey(error){
	if(error?.status===503)return 'uploadRestricted';
	if(error?.status===401||error?.status===403)return 'denied';
	return 'uploadReviewError';
  }
  function safeUploadPreviewURL(value,itemId){
	if(typeof value!=='string'||!value)return null;
	try{const url=new URL(value,window.location.origin);const expected=`/admin/uploads/${encodeURIComponent(String(itemId))}/preview`;return url.origin===window.location.origin&&url.pathname===expected&&url.searchParams.get('library')===state.library?url.href:null;}catch{return null;}
  }
  function enqueueUploadPreview(container,image,url){
	const queue=uploadState.previewQueue,token=queue.token;
	// A page contains at most ten cards; keep one small confirmation slot and
	// refuse anything beyond that bounded surface rather than accumulating work.
	if(queue.pending.length>=11){image.dispatchEvent(new Event('error'));return;}
	const job={container,image,url,token};
	if(container===$('upload-review-preview'))queue.pending.unshift(job);
	else queue.pending.push(job);
	queueMicrotask(()=>void drainUploadPreviewQueue());
  }
  async function drainUploadPreviewQueue(){
	const queue=uploadState.previewQueue;if(queue.active)return;queue.active=true;
	try{while(queue.pending.length){
	  const job=queue.pending.shift();
	  if(job.token!==queue.token||!job.container.isConnected||!job.image.isConnected)continue;
	  await new Promise(resolve=>{
		let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);job.image.onload=null;job.image.onerror=null;queue.cancel=null;queue.container=null;resolve();};
		const timer=setTimeout(()=>{job.image.dispatchEvent(new Event('error'));finish();},30000);
		queue.container=job.container;
		queue.cancel=()=>{finish();job.image.removeAttribute('src');};
		job.image.onload=finish;job.image.onerror=finish;job.image.src=job.url;
	  });
	}}finally{queue.active=false;if(queue.pending.length)void drainUploadPreviewQueue();}
  }
  function renderUploadPreview(container,item){
	container.replaceChildren();
	if(item.kind==='video'){
	  const note=el('div');
	  note.className='upload-video-placeholder';
	  note.textContent='▶ '+t('video');
	  container.append(note);
	  return;
	}
	const url=safeUploadPreviewURL(item.preview_url,item.id);
	const failed=event=>{if(event&&event.target.parentNode!==container)return;container.replaceChildren();const note=el('p');note.className='upload-preview-error';note.textContent=t('uploadPreviewFailed');const retry=el('button');retry.type='button';retry.className='quiet';retry.textContent=t('uploadRetry');onClick(retry,()=>renderUploadPreview(container,item));container.append(note,retry);};
	if(!url){failed();return;}
	const image=el('img');image.className='upload-preview';image.alt=`${t('photo')} ${item.id}`;image.loading='eager';
	if(container===$('upload-review-preview')){
	  const waiting=el('span');
	  waiting.className='upload-preview-waiting';waiting.textContent=t('loading');
	  image.classList.add('upload-preview-loading');
	  image.addEventListener('load',()=>{
		image.classList.remove('upload-preview-loading');waiting.remove();
	  },{once:true});
	  container.append(waiting);
	}
	image.addEventListener('error',failed,{once:true});
	container.append(image);enqueueUploadPreview(container,image,url);
  }
  // A page is a snapshot of at most ten IDs. Every approval still requires
  // a fresh, single-item plan and a separate positive action from the owner.
  const uploadReview=(()=>{
	const dialog=$('upload-review-dialog'),title=$('upload-review-title');
	const preview=$('upload-review-preview'),status=$('upload-review-status');
	const approve=$('upload-review-approve'),back=$('upload-review-cancel'),exit=$('upload-review-close');
	const reject=$('upload-review-reject'),confirmReject=$('upload-review-confirm-reject');
	const rejectCopy=$('upload-reject-copy'),approvalCopy=$('upload-review-copy');
	const notes=$('upload-review-notes'),noteList=$('upload-review-notes-list'),more=$('upload-review-more');
	const launch=$('uploads-review-page'),view=$('uploads-view-approved');
	let active=null,notesRequest=null,lastApproval=null,clipRequest=null,clipURL=null;
	function current(s){
	  return !!s&&s===active&&!state.locked&&!stale(s.epoch)&&s.account===state.profile?.account_id&&
		s.library===state.library&&s.load===uploadState.load&&$('uploads-panel').open;
	}
	function clearNotes(){
	  notesRequest?.abort();notesRequest=null;
	  for(const audio of noteList.querySelectorAll('audio')){
		audio.pause();audio.removeAttribute('src');audio.load();
	  }
	  noteList.replaceChildren();more.hidden=true;
	}
	function clearClip(){
	  clipRequest?.abort();clipRequest=null;
	  const player=preview.querySelector('video');
	  if(player){
		player.onerror=player.onloadeddata=null;
		player.pause();player.removeAttribute('src');player.load();player.remove();
	  }
	  if(clipURL)URL.revokeObjectURL(clipURL);
	  clipURL=null;
	}
	function offerClip(s,item){
	  const frame=el('div'),note=el('p'),button=el('button');
	  frame.className='review-clip';
	  button.type='button';button.className='quiet';
	  button.append($('media-video-icon').content.cloneNode(true),t('reviewClip'));
	  note.setAttribute('role','status');note.textContent=t('reviewClipInfo');
	  frame.append(button,note);preview.replaceChildren(frame);
	  const valid=()=>current(s)&&dialog.open&&s.phase==='ready'&&s.items[s.index]===item&&preview.contains(frame);
	  function unavailable(){
		clearClip();
		note.textContent=t('reviewClipError');
		button.disabled=false;button.hidden=false;
	  }
	  onClick(button,async()=>{
		if(!valid()||clipRequest||clipURL)return;
		if(!safeUploadPreviewURL(item.preview_url,item.id)){unavailable();return;}
		const controller=clipRequest=new AbortController();
		const timeout=setTimeout(()=>controller.abort(),20000);
		button.disabled=true;note.textContent=t('reviewClipLoading');
		try{
		  // Build a fresh library-bound request. Never follow arbitrary media URLs.
		  const path=libraryPath('/admin/uploads/'+encodeURIComponent(item.id)+'/preview',{video:'1'});
		  const media=await request(path,{epoch:s.epoch,signal:controller.signal,responseType:'blob',
			extraHeaders:{Accept:'video/mp4'}});
		  if(!valid()||clipRequest!==controller)return;
		  if(controller.signal.aborted||media.type!=='video/mp4'||!media.size){unavailable();return;}
		  const player=el('video');
		  player.controls=true;player.muted=true;player.playsInline=true;player.preload='auto';
		  player.disablePictureInPicture=true;player.disableRemotePlayback=true;
		  player.setAttribute('controlslist','nodownload noremoteplayback');
		  player.setAttribute('aria-label',t('reviewClipLabel'));
		  player.onerror=()=>{if(valid()&&frame.contains(player))unavailable();};
		  player.onloadedmetadata=player.ondurationchange=()=>{
			if(!valid()||!frame.contains(player))return;
			const time=Math.round(player.duration*10)/10;
			note.textContent=Number.isFinite(time)&&time>0?webUploadText('reviewClipTime',{time}):t('reviewClipReady');
		  };
		  clipURL=URL.createObjectURL(media);
		  button.hidden=true;frame.prepend(player);player.src=clipURL;
		  player.focus({preventScroll:true});
		}catch(error){
		  if(!valid()||clipRequest!==controller)return;
		  if(error.status===401||error.status===403){reset();await failure(error,s.epoch);return;}
		  if(error.status===409){await finish(s,'uploadConflict');return;}
		  unavailable();
		}finally{
		  clearTimeout(timeout);
		  if(clipRequest===controller)clipRequest=null;
		}
	  });
	}
	function clearItem(){
	  clearClip();
	  clearNotes();notes.open=false;notes.hidden=true;
	  rejectCopy.textContent='';rejectCopy.hidden=reject.hidden=confirmReject.hidden=true;
	  approvalCopy.hidden=approve.hidden=false;
	  const queue=uploadState.previewQueue;
	  queue.pending=queue.pending.filter(job=>job.container!==preview);
	  if(queue.container===preview)queue.cancel?.();
	  preview.replaceChildren();status.textContent='';
	  for(const id of ['title','progress','meta','copy'])$('upload-review-'+id).textContent='';
	}
	function reset(){
	  active?.controller.abort();active=null;
	  if(dialog.open)dialog.close();
	  clearItem();lastApproval=null;view.hidden=true;
	  launch.hidden=true;
	}
	function phase(s,value){
	  s.phase=value;
	  const sending=value==='approving'||value==='rejecting',loading=value==='loading';
	  const rejecting=['confirmReject','rejecting','uncertainReject'].includes(value);
	  reject.hidden=value!=='ready'||!s.rejectPlan;
	  approve.hidden=approvalCopy.hidden=rejecting;
	  approve.disabled=sending||loading||rejecting;
	  confirmReject.hidden=rejectCopy.hidden=!rejecting;
	  confirmReject.disabled=sending||!rejecting;
	  confirmReject.textContent=t(value==='uncertainReject'?'uploadRetryReject':'uploadConfirmReject');
	  dialog.setAttribute('aria-describedby','upload-review-meta '+(rejecting?rejectCopy.id:approvalCopy.id)+' upload-review-status');
	  back.disabled=sending||loading||value==='uncertainReject'||value==='uncertain'&&s.page;
	  back.textContent=t(rejecting?'uploadBackToReview':s.page?'uploadSkip':'cancel');
	  exit.disabled=sending;
	  approve.textContent=t(value==='uncertain'?'uploadRetryApproval':'approveUpload');
	  dialog.setAttribute('aria-busy',String(sending||loading));
	}
	async function readNotes(append=false){
	  const s=active;
	  if(!current(s)||notes.hidden||!notes.open||notesRequest)return;
	  if(!append)clearNotes();
	  const controller=notesRequest=new AbortController(),item=s.items[s.index];
	  const page=append?s.notePage+1:1;
	  const selected={library_id:s.library,asset_id:item.id};
	  const valid=()=>current(s)&&s.items[s.index]===item&&notes.open&&notesRequest===controller;
	  more.disabled=true;
	  if(!append)noteList.textContent=t('loading');
	  const timeout=setTimeout(()=>controller.abort(),30000);
	  try{
		const data=await request(libraryPath('/upload-annotations',{asset_id:item.id,page:String(page)}),
		  {epoch:s.epoch,signal:controller.signal});
		if(!valid())return;
		if(!annotationNotesValid(data,selected,page)||append&&data.batch!==s.batch)throw new Error('Invalid note page');
		s.notePage=page;s.batch=data.batch;
		if(!append)noteList.replaceChildren();
		for(const note of data.items)renderAnnotationNote(noteList,note,item.id,{readOnly:true});
		if(!data.total)noteList.textContent=t('annotationEmpty');
		more.hidden=page*data.page_size>=data.total;
	  }catch(error){
		if(!valid())return;
		clearNotes();
		if(error.status===401||error.status===403){reset();await failure(error,s.epoch);return;}
		noteList.textContent=t('annotationUnavailable');
	  }finally{
		clearTimeout(timeout);
		if(notesRequest===controller){notesRequest=null;more.disabled=false;}
	  }
	}
	function display(s,item,review){
	  if(review?.asset_id!==item.id||review.library_id!==s.library||typeof review.plan!=='string'||!review.plan||
		 !Number.isSafeInteger(review.current_readers)||!Number.isSafeInteger(review.current_original_readers)||
		 review.current_readers<0||review.current_original_readers<0||
		 review.current_original_readers>review.current_readers)throw new Error('Invalid upload review');
	  s.plan=review.plan;
	  s.rejectPlan=typeof review.reject_plan==='string'&&review.reject_plan!==s.plan?review.reject_plan:null;
	  const progress=$('upload-review-progress');
	  progress.textContent=s.page?webUploadText('uploadReviewPosition',{number:s.index+1,total:s.items.length}):t('uploadReview');
	  title.textContent=t(item.kind==='video'?'video':'photo')+' '+item.id;
	  $('upload-review-meta').textContent=uploadDescription(item);
	  const line=el('span'),warning=el('strong'),readers=el('span');
	  line.textContent=t('approveUploadHelp')+' '+currentLibraryName()+(state.language==='zh'?'。':'. ');
	  warning.textContent=t('approveVisibility');
	  readers.className='upload-reader-counts';
	  readers.textContent=t('uploadReaders')+': '+review.current_readers+' · '+t('uploadOriginalReaders')+': '+review.current_original_readers;
	  $('upload-review-copy').replaceChildren(line,warning,readers);
	  notes.hidden=review.notes_available!==true;
	  status.textContent='';
	  phase(s,'ready');
	  if(item.kind==='video')offerClip(s,item);
	  else renderUploadPreview(preview,item);
	  if(!dialog.open)dialog.showModal();
	  dialog.scrollTop=0;
	  title.focus({preventScroll:true});
	}
	async function next(s){
	  if(!current(s))return;
	  clearItem();s.plan=s.rejectPlan=null;phase(s,'loading');
	  if(s.index===s.items.length){await finish(s);return;}
	  const item=s.items[s.index],path='/admin/uploads/'+encodeURIComponent(item.id)+'/review';
	  status.textContent=$('uploads-status').textContent=t('uploadLoading');
	  const options={method:'POST',body:{},epoch:s.epoch,signal:s.controller.signal};
	  const timeout=setTimeout(()=>s.controller.abort(),30000);
	  try{
		let review;
		for(const version of ['3','2',null]){
		  try{review=await request(libraryPath(path,version?{version}:{}),options);break;}
		  catch(error){if(!version||error.status!==400||!current(s))throw error;}
		}
		if(!current(s))return;
		display(s,item,review);$('uploads-status').textContent='';
	  }catch(error){
		if(!current(s))return;
		if(error.status===401||error.status===403){reset();await failure(error,s.epoch);return;}
		await finish(s,error.status===409?'uploadConflict':'uploadReviewError');
	  }finally{clearTimeout(timeout);}
	}
	function start(item=null){
	  if(state.locked||state.busy||!state.library||active||!$('uploads-panel').open||
		 !uploadState.items.length||item&&!uploadState.items.includes(item))return;
	  const s=active={items:item?[item]:uploadState.items.slice(),page:!item,
		index:0,approved:[],skipped:0,rejected:0,epoch:state.generation,load:uploadState.load,
		account:state.profile.account_id,library:state.library,controller:new AbortController()};
	  void next(s);
	}
	function personalWork(){
	  return !!webUploadState.plan||uploadStory.active||storyState.dirty||storyState.busy;
	}
	async function reveal(approved){
	  if(!approved||stale(approved.epoch)||approved.library!==state.library||state.locked)return;
	  if(personalWork()){$('uploads-status').textContent=t('uploadKeepWork');return;}
	  if(!abandonStory())return;
	  // A single approval still takes the owner directly to their new gallery card.
	  clearDiscoveryMode({clearInputs:true});
	  storyState.search=null;$('search-text').value='';state.page=1;uploadState.page=1;
	  if(!await loadGallery({uploadNotice:'uploadApproved'})||approved.library!==state.library||state.locked)return;
	  const card=[...$('grid').querySelectorAll('.asset[data-asset-id]')].find(node=>node.dataset.assetId===approved.id);
	  const open=card?.querySelector('.asset-open');
	  if(open){open.scrollIntoView({block:'center'});open.focus({preventScroll:true});}
	}
	async function finish(s,notice=null){
	  if(!current(s))return;
	  const approved=s.approved.length?{epoch:s.epoch,library:s.library,id:s.approved.at(-1)}:null;
	  const uncertain=s.phase==='uncertain'||s.phase==='uncertainReject';
	  reset();
	  if(!notice&&!s.page&&approved&&!personalWork()){await reveal(approved);return;}
	  if(!notice&&!approved&&!s.rejected&&!uncertain&&!s.page){launch.hidden=uploadState.items.length<2;return;}
	  const summary=s.page?webUploadText(s.rejected?'uploadDecisions':'uploadReviewSummary',
		{approved:s.approved.length,rejected:s.rejected,skipped:s.skipped}):'';
	  const message=notice||(uncertain?(s.phase==='uncertainReject'?'uploadRejectCheck':'uploadCheckInbox'):
		!s.page&&s.rejected?'uploadRejected':!s.page&&approved?'uploadApproved':null);
	  await loadUploads(null,{summary,approved,message});
	}
	async function confirm(rejecting=false){
	  const s=active;
	  if(!current(s)||!dialog.open)return;
	  const plan=rejecting?s.rejectPlan:s.plan;
	  const allowed=rejecting?['confirmReject','uncertainReject']:['ready','uncertain'];
	  if(!plan||!allowed.includes(s.phase))return;
	  const item=s.items[s.index];phase(s,rejecting?'rejecting':'approving');status.textContent=t('working');
	  if(item.kind==='video'){clearClip();preview.replaceChildren();}
	  const controller=s.controller,timeout=setTimeout(()=>controller.abort(),60000);
	  try{
		const action=rejecting?'/reject':'/approve';
		const result=await request(libraryPath('/admin/uploads/'+encodeURIComponent(item.id)+action),
		  {method:'POST',body:{plan},epoch:s.epoch,signal:controller.signal});
		if(!current(s))return;
		if(result?.asset_id!==item.id||result.library_id!==s.library||result.state!==(rejecting?'rejected':'assigned'))
		  throw new Error('Unconfirmed review');
	  }catch(error){
		if(!current(s))return;
		if(error.status===401||error.status===403){reset();await failure(error,s.epoch);return;}
		if(error.status===409){await finish(s,'uploadConflict');return;}
		// A lost response may follow a successful write. Never advance, even
		// if another item is waiting. An explicit retry uses the same plan.
		s.controller=new AbortController();phase(s,rejecting?'uncertainReject':'uncertain');
		status.textContent=t(rejecting?'uploadRejectUncertain':'uploadUncertain');
		return;
	  }finally{clearTimeout(timeout);}
	  if(rejecting)s.rejected++;else s.approved.push(item.id);
	  s.index++;
	  await next(s);
	}
	function close(){
	  const s=active;
	  if(current(s)&&!['approving','rejecting'].includes(s.phase))void finish(s);
	}
	onClick(reject,()=>{
	  const s=active;
	  if(!current(s)||s.phase!=='ready'||!s.rejectPlan||!dialog.open)return;
	  preview.querySelector('video')?.pause();
	  rejectCopy.textContent=webUploadText('uploadRejectPrompt',{item:title.textContent});
	  phase(s,'confirmReject');
	  rejectCopy.focus();
	});
	onClick(confirmReject,event=>{if(event.detail<2)void confirm(true);});
	onClick(back,()=>{
	  const s=active;
	  if(current(s)&&s.phase==='confirmReject'){phase(s,'ready');reject.focus();return;}
	  if(!current(s)||!s.page){close();return;}
	  if(s.phase!=='ready')return;
	  s.index++;s.skipped++;void next(s);
	});
	notes.addEventListener('toggle',()=>{if(notes.open)void readNotes();else clearNotes();});
	onClick(more,()=>void readNotes(true));
	onClick(exit,close);
	dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
	dialog.addEventListener('close',()=>{if(!dialog.open)clearClip();});
	onClick(approve,event=>{if(event.detail<2)void confirm();});
	onClick(launch,()=>start());
	onClick(view,()=>void reveal(lastApproval));
	return {start,reset,showResult(result){
	  launch.hidden=uploadState.items.length<2;
	  if(!result)return;
	  lastApproval=result.approved;
	  view.hidden=!lastApproval;
	  const status=$('uploads-status');
	  status.textContent=[result.summary,result.message?t(result.message):''].filter(Boolean).join(' ');
	  status.focus();
	  status.scrollIntoView({block:'center'});
	}};
  })();
  function uploadDescription(item){
	const when=new Date(item.created_at);
	const date=Number.isNaN(when.getTime())?'':when.toLocaleString(state.language==='zh'?'zh-CN':'en',
	  {dateStyle:'medium',timeStyle:'short'});
	const kind=item.kind==='video'?t('video'):item.width+' × '+item.height;
	return [item.uploader,kind,uploadSize(item.bytes),date].filter(Boolean).join(' · ');
  }

  function clearAutomaticPhotoProgress(){
	automaticPhotoProgressLoad++;
	const panel=$('automatic-photo-progress');
	panel.open=false;panel.hidden=true;
	$('automatic-photo-list').replaceChildren();
	$('automatic-photo-status').textContent='';
	$('automatic-photo-refresh').disabled=false;
  }
  async function loadAutomaticPhotoProgress(){
	const panel=$('automatic-photo-progress'),refresh=$('automatic-photo-refresh');
	if(state.locked||panel.hidden||!panel.open||!$('uploads-panel').open||!state.library)return;
	const epoch=state.generation,library=state.library,load=++automaticPhotoProgressLoad;
	const list=$('automatic-photo-list'),status=$('automatic-photo-status');
	const current=()=>!stale(epoch)&&load===automaticPhotoProgressLoad&&library===state.library&&
	  !panel.hidden&&panel.open&&$('uploads-panel').open;
	refresh.disabled=true;list.replaceChildren();status.textContent=t('loading');
	try{
	  const data=await request(libraryPath('/admin/automatic-photo-progress'),{epoch});
	  if(!current())return;
	  if(!preparationKeys(data,'version,library_id,items')||data.version!==1||data.library_id!==library||
		  !Array.isArray(data.items)||data.items.length>10||!data.items.every(item=>
			photoProgressValid(item,'asset_id,created_at,'+photoProgressKeys)&&
			typeof item.asset_id==='string'&&/^[1-9][0-9]{0,18}$/.test(item.asset_id)&&
			Number.isInteger(item.created_at)&&item.created_at>=0&&item.created_at<=253402300799)||
		  new Set(data.items.map(item=>item.asset_id)).size!==data.items.length)throw new Error('Invalid photo progress');
	  const dates=new Intl.DateTimeFormat(state.language==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short'});
	  for(const item of data.items){
		const card=el('article');card.className='receipt-card';
		const date=el('h3');date.textContent=dates.format(item.created_at*1000);
		const rows=el('div');rows.className='preparation-rows';
		rows.append(preparationRow('thumbnailTask',preparationStateLabel(item.thumbnail)));
		appendPhotoProgress(rows,item);
		const open=el('button');open.className='quiet';open.type='button';open.textContent=t('receiptOpen');
		onClick(open,()=>{if(current())void openAsset({id:item.asset_id,kind:'image'});});
		card.append(date,rows,open);list.append(card);
	  }
	  status.textContent=data.items.length?'':t('automaticPhotoEmpty');
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  status.textContent=t('automaticPhotoUnavailable');
	  if(error.status===401)await failure(error,epoch);
	}finally{if(current())refresh.disabled=false;}
  }
  // An approved video can disappear from the inbox before its playback copy fails.
  // Read this separate status list only when the current reviewer asks for it.
  const stoppedVideos=(()=>{
	const panel=$('stopped-videos'),inbox=$('uploads-panel'),list=$('stopped-videos-list');
	const status=$('stopped-videos-status'),help=$('stopped-videos-help'),pages=$('stopped-videos-pages');
	const refresh=$('stopped-videos-refresh'),prev=$('stopped-videos-previous'),next=$('stopped-videos-next');
	let generation=0,page=1;
	function reset(){
	  ++generation;page=1;list.replaceChildren();status.textContent='';help.hidden=pages.hidden=true;
	  $('stopped-videos-page').textContent='';refresh.disabled=false;prev.disabled=next.disabled=true;
	}
	function clear(){reset();panel.hidden=true;panel.open=false;}
	function valid(data,library){
	  return preparationKeys(data,'library_id,page,has_more,items')&&data.library_id===library&&data.page===page&&
		typeof data.has_more==='boolean'&&Array.isArray(data.items)&&data.items.length<=10&&
		(!data.has_more||data.items.length===10)&&data.items.every(item=>
		  preparationKeys(item,'asset_id,created_at')&&typeof item.asset_id==='string'&&/^[1-9][0-9]{0,18}$/.test(item.asset_id)&&
		  Number.isInteger(item.created_at)&&item.created_at>=0&&item.created_at<=253402300799)&&
		new Set(data.items.map(item=>item.asset_id)).size===data.items.length;
	}
	async function load(target){
	  const open=()=>panel.open&&!panel.hidden&&inbox.open&&!inbox.hidden&&!state.locked;
	  if(!open()||!state.library||refresh.disabled||target<1||target>100000)return;
	  const epoch=state.generation,library=state.library,review=uploadState.load,ticket=++generation;
	  const current=()=>ticket===generation&&open()&&!stale(epoch)&&library===state.library&&review===uploadState.load;
	  page=target;list.replaceChildren();help.hidden=pages.hidden=true;status.textContent=t('loading');
	  refresh.disabled=prev.disabled=next.disabled=true;
	  try{
		const result=await request(libraryPath('/admin/uploads',{playback:'stopped',page:String(page)}),{epoch});
		if(!current())return;
		if(!valid(result,library))throw new Error('Invalid playback status');
		// A repaired last page can be empty. Request a fresh first page in that case.
		if(page>1&&!result.items.length){refresh.disabled=false;return await load(1);}
		const dates=new Intl.DateTimeFormat(state.language==='zh'?'zh-CN':'en',{dateStyle:'medium',timeStyle:'short'});
		for(const item of result.items){
		  const row=el('li'),label=el('strong'),date=el('time');date.className='fine';
		  label.textContent=t('video')+' '+item.asset_id;
		  date.dateTime=new Date(item.created_at*1000).toISOString();
		  date.textContent=t('stoppedVideoUploaded')+' '+dates.format(item.created_at*1000);
		  row.append(label,date);list.append(row);
		}
		status.textContent=result.items.length?'':t('stoppedVideoEmpty');help.hidden=!result.items.length;
		pages.hidden=page===1&&!result.has_more;prev.disabled=page===1;next.disabled=!result.has_more||page===100000;
		$('stopped-videos-page').textContent=t('page')+' '+page;
	  }catch(error){
		if(!current()||error.name==='AbortError')return;
		list.replaceChildren();status.textContent=t('stoppedVideoUnavailable');
		if(error.status===401||error.status===403)await failure(error,epoch);
	  }finally{if(current())refresh.disabled=false;}
	}
	panel.addEventListener('toggle',()=>{if(panel.open)void load(1);else reset();});
	onClick(refresh,()=>void load(page));
	onClick(prev,()=>void load(page-1));onClick(next,()=>void load(page+1));
	return {clear,enable:()=>{panel.hidden=false;}};
  })();
  async function loadUploads(notice=null,summary=null){
	if(state.locked||$('uploads-panel').hidden||!$('uploads-panel').open||!state.library)return;
	const epoch=state.generation,library=state.library,load=++uploadState.load;
	stoppedVideos.clear();
	uploadReview.reset();uploadState.items=[];$('uploads-list').replaceChildren();$('uploads-pages').hidden=true;$('uploads-status').textContent=t('uploadLoading');$('uploads-count').textContent='';
	try{
	  let playback=false;
	  const result=await request(libraryPath('/admin/uploads',{page:String(uploadState.page)}),{epoch,
		onResponse:r=>{playback=r.headers.get('X-PhotoHouse-Playback-Review')==='stopped-v1';}});
	  if(stale(epoch)||load!==uploadState.load||library!==state.library||!$('uploads-panel').open)return;
	  if(result?.library_id!==library||result.page!==uploadState.page||result.page_size!==10||
		 !Number.isSafeInteger(result.total)||result.total<0||!Array.isArray(result.items)||
		 result.items.length!==Math.min(10,Math.max(0,result.total-(result.page-1)*10))||
		 !result.items.every(item=>typeof item?.id==='string'&&/^[1-9][0-9]{0,18}$/.test(item.id)&&
		   ['image','video'].includes(item.kind)&&typeof item.uploader==='string'&&Number.isSafeInteger(item.bytes)&&item.bytes>0)||
		 new Set(result.items.map(item=>item.id)).size!==result.items.length)throw new Error('Invalid inbox');
	  uploadState.total=result.total;uploadState.items=result.items;
	  const pages=Math.max(1,Math.ceil(uploadState.total/10));
	  if(uploadState.page>pages){uploadState.page=pages;return await loadUploads(notice,summary);}
	  $('uploads-count').textContent=result.can_review?`(${uploadState.total})`:'';if(result.can_review)$('uploads-count').setAttribute('aria-label',String(uploadState.total));
	  if(result.can_review!==true){clearAutomaticPhotoProgress();$('uploads-status').textContent=t('uploadRestricted');return;}
	  if(playback)stoppedVideos.enable();
	  $('automatic-photo-progress').hidden=false;
	  if($('automatic-photo-progress').open)void loadAutomaticPhotoProgress();
	  $('uploads-status').textContent=notice?t(notice):(uploadState.total?'':t('uploadEmpty'));
	  uploadReview.showResult(summary);
	  for(const item of uploadState.items){
		const card=el('article');card.className='upload-card';card.dataset.uploadId=item.id;
		const preview=el('div');preview.className='upload-card-preview';renderUploadPreview(preview,item);
		const details=el('div');details.className='upload-card-details';
		const title=el('h3');title.textContent=t(item.kind==='video'?'video':'photo')+' '+item.id;
		const meta=el('p');meta.className='fine';meta.textContent=uploadDescription(item);
		const button=el('button');button.type='button';button.className='primary';button.textContent=t('uploadReview');onClick(button,()=>uploadReview.start(item));
		details.append(title,meta,button);card.append(preview,details);$('uploads-list').append(card);
	  }
	  $('uploads-pages').hidden=uploadState.total===0;$('uploads-previous').disabled=uploadState.page===1;$('uploads-next').disabled=uploadState.page>=pages;$('uploads-page-label').textContent=`${t('page')} ${uploadState.page} ${t('of')} ${pages}`;
	}catch(error){if(!stale(epoch)&&load===uploadState.load){if(error.status===401||error.status===403)await failure(error,epoch);else {$('uploads-status').textContent=t(uploadErrorKey(error));$('uploads-count').textContent='';}}}
  }
  function clearProposedTags(){
	tagReviewState.load++;tagReviewState.page=1;tagReviewState.total=0;tagReviewState.busy=false;
	$('tag-review-list').replaceChildren();$('tag-review-pages').hidden=true;$('tag-review-status').textContent='';$('tag-review-refresh').disabled=false;
  }
  async function reviewProposedTag(item,decision,current){
	if(!current()||tagReviewState.busy)return;
	const epoch=state.generation,library=state.library;
	tagReviewState.busy=true;$('tag-review-refresh').disabled=true;$('tag-review-status').textContent=t('working');
	try{
	  const result=await request(`/admin/upload-annotation-tags/review?library=${encodeURIComponent(library)}`,{
		method:'POST',body:{asset_id:item.asset_id,annotation_id:item.annotation_id,
		  revision:String(item.revision),tag:item.tag,decision},epoch});
	  if(!current())return;
	  if(result.annotation_id!==item.annotation_id||result.revision!==item.revision||result.tag!==item.tag||result.status!==decision)throw new Error('Invalid tag review receipt');
	  tagReviewState.busy=false;await loadProposedTags('tagReviewSaved');
	}catch(error){
	  if(!current()||error.name==='AbortError')return;
	  if(error.status===401||error.status===403)await failure(error,epoch);
	  else if(error.status===409){tagReviewState.busy=false;await loadProposedTags('tagReviewConflict');}
	  else $('tag-review-status').textContent=t('tagReviewUncertain');
	}finally{if(current()){tagReviewState.busy=false;$('tag-review-refresh').disabled=false;}}
  }
  async function loadProposedTags(notice=null){
	if(state.locked||$('tag-review-panel').hidden||!$('tag-review-panel').open||!state.library)return;
	const epoch=state.generation,library=state.library,load=++tagReviewState.load,page=tagReviewState.page;
	const current=()=>!stale(epoch)&&library===state.library&&load===tagReviewState.load&&$('tag-review-panel').open;
	tagReviewState.busy=true;$('tag-review-refresh').disabled=true;$('tag-review-list').replaceChildren();$('tag-review-pages').hidden=true;$('tag-review-status').textContent=t('loading');
	try{
	  const result=await request(`/admin/upload-annotation-tags?library=${encodeURIComponent(library)}&page=${page}`,{epoch});
	  if(!current())return;
	  if(result.library_id!==library||result.page!==page||result.page_size!==10||!Number.isInteger(result.total)||result.total<0||!Array.isArray(result.items)||result.items.length>10)throw new Error('Invalid tag review list');
	  tagReviewState.total=result.total;const pages=Math.max(1,Math.ceil(result.total/10));
	  if(page>pages){tagReviewState.page=pages;tagReviewState.busy=false;return await loadProposedTags(notice);}
	  $('tag-review-status').textContent=t(notice||(result.total?'':'tagReviewEmpty'));
	  for(const item of result.items){
		if(!item||typeof item.annotation_id!=='string'||!/^[0-9a-f-]{36}$/.test(item.annotation_id)||typeof item.asset_id!=='string'||!/^[1-9][0-9]{0,18}$/.test(item.asset_id)||!Number.isInteger(item.revision)||item.revision<1||typeof item.tag!=='string'||!item.tag.trim()||!['folder','item'].includes(item.scope)||!['text','audio'].includes(item.kind))throw new Error('Invalid tag review item');
		const card=el('article');card.className='tag-review-card';
		const heading=el('h4');heading.textContent=`${t('tagReviewSuggested')}: ${item.tag}`;
		const scope=el('p');scope.className='fine';scope.textContent=`${t(item.scope==='folder'?'annotationFolder':'annotationItem')} · ${t('photo')} ${item.asset_id}`;
		card.append(heading,scope);
		if(item.kind==='text')addAnnotationText(card,item.original_text);
		else if(typeof item.audio_url==='string'){
		  const url=new URL(item.audio_url,location.origin);
		  if(url.origin===location.origin&&url.pathname===`/upload-annotations/${item.annotation_id}/audio`&&url.searchParams.get('library')===library&&url.searchParams.get('asset_id')===item.asset_id){const audio=el('audio');audio.controls=true;audio.preload='none';audio.src=url.pathname+url.search;audio.setAttribute('aria-label',t('annotationOriginal'));card.append(audio);}
		}
		if(item.transcript){const label=el('strong');label.textContent=t('annotationTranscript');card.append(label);addAnnotationText(card,item.transcript);}
		if(item.polished_text){const label=el('strong');label.textContent=t('annotationPolished');card.append(label);addAnnotationText(card,item.polished_text);}
		const actions=el('div');actions.className='tag-review-actions';
		for(const [decision,key] of [['accepted','tagReviewAccept'],['rejected','tagReviewReject']]){const button=el('button');button.type='button';button.className='quiet';button.textContent=t(key);button.setAttribute('aria-label',`${t(key)}: ${item.tag}`);onClick(button,()=>void reviewProposedTag(item,decision,current));actions.append(button);}
		card.append(actions);$('tag-review-list').append(card);
	  }
	  $('tag-review-pages').hidden=result.total===0;$('tag-review-previous').disabled=page===1;$('tag-review-next').disabled=page>=pages;$('tag-review-page-label').textContent=`${t('page')} ${page} ${t('of')} ${pages}`;
	}catch(error){if(current()){if(error.status===401||error.status===403)await failure(error,epoch);else $('tag-review-status').textContent=t('tagReviewUnavailable');}}
	finally{if(current()){tagReviewState.busy=false;$('tag-review-refresh').disabled=false;}}
  }
  async function loadMembers() {
	if(state.locked||$('members-panel').hidden)return;
	const epoch=state.generation,library=state.library,memberGeneration=++state.memberGeneration;
	$('member-list').replaceChildren();$('member-pages').hidden=true;$('member-policy-status').textContent=t('loading');
	try {
	  const [result,policyOutcome]=await Promise.all([
		request(`/libraries/${encodeURIComponent(library)}/members?`+new URLSearchParams({page:String(state.memberPage),page_size:'25'}),{epoch}),
		request(`/admin/upload-auto-approval?library=${encodeURIComponent(library)}`,{epoch})
		  .then(value=>({value}),error=>({error}))
	  ]);
	  if(stale(epoch)||memberGeneration!==state.memberGeneration)return;
	  if(policyOutcome.error?.status===401||policyOutcome.error?.status===403)throw policyOutcome.error;
	  const policyResult=policyOutcome.value;
	  const policyAvailable=!!policyResult&&policyResult.library_id===library&&
		Array.isArray(policyResult.items)&&policyResult.items.every(item=>
		  item&&typeof item.member_id==='string'&&typeof item.enabled==='boolean'&&
		  Number.isSafeInteger(item.revision)&&item.revision>=1);
	  const policies=new Map(policyAvailable?policyResult.items.map(item=>[item.member_id,item.enabled]):[]);
	  $('member-policy-status').textContent=policyAvailable?'':t('autoApprovalUnavailable');
	  state.memberTotal=result.total;
	  for(const member of result.items) {
		const row=el('div');row.className='member-row';
		const info=el('div'),phone=el('span'),label=el('small');
		phone.textContent=member.phone_login;
		label.textContent=`${t(member.role)} · ${t(member.status==='revoked'?'memberRevoked':member.status)}${member.available?'':' · '+t('unavailableMember')}`;
		info.append(phone,label);row.append(info);
		if(policyAvailable&&member.status==='approved'&&member.available===true) {
		  const enabled=policies.get(member.account_id)===true;
		  const policyState=el('small');policyState.className='member-auto-state';
		  policyState.textContent=t(enabled?'autoApprovalOn':'autoApprovalOff');info.append(policyState);
		  const policyButton=el('button');policyButton.type='button';policyButton.className='quiet member-auto-toggle';
		  policyButton.textContent=t(enabled?'autoApprovalDisable':'autoApprovalEnable');
		  policyButton.setAttribute('aria-pressed',String(enabled));
		  policyButton.setAttribute('aria-label',`${t(enabled?'autoApprovalActionOff':'autoApprovalActionOn')} ${member.phone_login}`);
		  onClick(policyButton,async()=>{
			if(state.locked||stale(epoch)||state.busy)return;
			state.busy=true;policyButton.disabled=true;$('member-policy-status').textContent=t('working');
			const mode=enabled?'off':'on';
			try {
			  const saved=await request(`/admin/upload-auto-approval/${encodeURIComponent(member.account_id)}?library=${encodeURIComponent(library)}`,{
				method:'PUT',body:{mode},epoch
			  });
			  if(stale(epoch)||library!==state.library)return;
			  if(saved.library_id!==library||saved.member_id!==member.account_id||saved.enabled!==(mode==='on')||!Number.isSafeInteger(saved.revision)||saved.revision<1){
				const invalid=new Error('Invalid upload policy response');invalid.status=503;throw invalid;
			  }
			  state.busy=false;await loadMembers();
			  if(!stale(epoch))$('member-policy-status').textContent=t(saved.enabled?'autoApprovalSavedOn':'autoApprovalSavedOff');
			} catch(error) {
			  if(error.name==='AbortError'||stale(epoch))return;
			  state.busy=false;
			  if(error.status===401||error.status===403)await failure(error,epoch);
			  else {
				await loadMembers();
				if(!stale(epoch))$('member-policy-status').textContent=t(error.status===409?'autoApprovalConflict':'autoApprovalUncertain');
			  }
			} finally {state.busy=false;if(policyButton.isConnected)policyButton.disabled=false;}
		  });
		  row.append(policyButton);
		}
		if(member.role!=='owner'&&member.status!=='revoked') {
		  const button=el('button');button.type='button';button.className='quiet';button.textContent=t('revoke');
		  onClick(button,()=>{
			if(state.locked||stale(epoch)||state.busy)return;
			row.querySelector('.member-confirm')?.remove();
			const review=el('div');review.className='member-confirm';
			const text=el('p');text.textContent=`${t('confirmFor')} ${member.phone_login} · ${library}`;
			const confirm=el('button');confirm.type='button';confirm.className='primary';confirm.textContent=t('confirmRevoke');
			const cancel=el('button');cancel.type='button';cancel.className='quiet';cancel.textContent=t('cancel');
			onClick(cancel,()=>review.remove());
			onClick(confirm,async()=>{
			  if(state.locked||state.busy||stale(epoch))return;
			  state.busy=true;confirm.disabled=true;
			  try {
				await request(`/libraries/${encodeURIComponent(library)}/members/${encodeURIComponent(member.account_id)}/revoke`,{method:'POST',body:{revision:member.revision},epoch});
				await loadMembers();status('revoked');
			  } catch(error) {
				if(error.status===409&&!stale(epoch)){await loadMembers();status('conflict');}
				else await failure(error,epoch);
			  } finally {state.busy=false;}
			});
			review.append(text,confirm,cancel);row.append(review);confirm.focus();
		  });
		  row.append(button);
		}
		$('member-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));
	  $('member-pages').hidden=result.total===0;$('member-previous').disabled=state.memberPage===1;$('member-next').disabled=state.memberPage>=pages;
	  $('member-page-label').textContent=`${t('page')} ${state.memberPage} ${t('of')} ${pages}`;
	} catch(error) {
	  if(!stale(epoch))$('member-policy-status').textContent=t('autoApprovalUnavailable');
	  await failure(error,epoch);
	}
  }
  // Albums this library has put away. Owner-only, and the only surface that shows them: an
  // archived album is excluded from every member-facing read, which is the point of archiving.
  // Restoring takes no revision, so there is nothing here to read back first.
  async function loadArchivedAlbums(){
	if(state.locked||$('album-archived-panel').hidden||!$('album-archived-panel').open)return;
	const epoch=state.generation,library=state.library,load=++albumState.archivedLoad;
	$('album-archived-list').replaceChildren();$('album-archived-status').textContent=t('loading');
	const current=()=>!stale(epoch)&&load===albumState.archivedLoad&&library===state.library;
	try{
	  const result=await request(libraryPath('/admin/albums/archived',{page:'1'}),{epoch});
	  if(!current())return;
	  $('album-archived-status').textContent=result.total?'':t('noArchivedAlbums');
	  for(const album of result.items){
		const row=el('article');row.className='album-archived-card';row.dataset.albumId=album.id;
		const title=el('h3');title.textContent=album.title;
		row.append(title);
		row.append(storyButton('restoreAlbum',async()=>{
		  if(state.busy||state.locked)return;
		  try{
			await request(libraryPath(`/admin/albums/${album.id}/restore`),{method:'POST',epoch,body:{}});
			if(!current())return;
			await loadArchivedAlbums();await loadAlbums();
		  }catch(error){if(current())await failure(error,epoch);}
		}));
		$('album-archived-list').append(row);
	  }
	}catch(error){if(current()){$('album-archived-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  async function loadAlbums(focusId=null){
	if(state.locked||!state.library)return;
	const epoch=state.generation,load=++albumState.load;
	$('album-list').replaceChildren();$('album-status').textContent=t('loading');
	try{
	  const result=await request(libraryPath('/library-albums',{page:String(albumState.page)}),{epoch});
	  if(stale(epoch)||load!==albumState.load)return;albumState.total=result.total;
	  $('album-status').textContent=result.total?'':t('noAlbums');$('album-create').hidden=!result.can_manage;
	  $('album-archived-panel').hidden=!result.can_manage;
	  let savedTitle=null;
	  for(const album of result.items){
		const card=el('article');card.className='album-card';card.dataset.albumId=album.id;
		const title=el('h3');title.textContent=state.language==='zh'&&album.title_zh?album.title_zh:album.title;
		if(album.id===focusId){title.tabIndex=-1;savedTitle=title;}
		const description=el('p');description.textContent=album.description;card.append(title,description);
		if(album.needs_review){const note=el('p');note.textContent=t('albumNeedsReview');card.append(note);}
		const photos=el('div');photos.className='album-strip';
		for(const id of album.asset_ids){const button=el('button');button.type='button';button.className='quiet';const img=el('img');img.src=safeMediaURL(id,'thumbnail');img.alt=`${t('photo')} ${id}`;img.loading='lazy';button.append(img);onClick(button,async()=>{try{const detail=await request(libraryPath(`/assets/detail/${id}`),{epoch});if(!stale(epoch)&&card.isConnected)await openAsset(detail.asset,{sequence:album.asset_ids.map(id=>({id})),origin:'album'});}catch(error){await failure(error,epoch);}});photos.append(button);}
		card.append(photos);
		if(album.asset_ids.length)card.append(storyButton('storyWorkspaceAlbum',async()=>{
		  const workspace=await loadStoryWorkspace(epoch);
		  if(!stale(epoch)&&load===albumState.load)workspace?.open(album.asset_ids,album.theme==='custom'?'everyday':album.theme);
		}));
		if(result.can_manage){
		  card.append(storyButton('editAlbum',()=>editAlbum(album)));
		  // Archive puts the album away without deleting anything, so a mistake is recoverable.
		  card.append(storyButton('archiveAlbum',async()=>{
			if(state.busy||state.locked||!window.confirm(t('confirmArchive')))return;
			try{
			  await request(libraryPath(`/admin/albums/${album.id}/archive`),{method:'POST',epoch,body:{revision:album.revision}});
			  await loadAlbums();await loadArchivedAlbums();
			}catch(error){await failure(error,epoch);}
		  }));
		}
		$('album-list').append(card);
	  }
	  $('album-pages').hidden=!result.total;$('album-previous').disabled=albumState.page===1;$('album-next').disabled=albumState.page*10>=result.total;
	  $('album-page-label').textContent=`${t('page')} ${albumState.page} ${t('of')} ${Math.max(1,Math.ceil(result.total/10))}`;
	  return savedTitle;
	}catch(error){if(!stale(epoch)&&load===albumState.load){$('album-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  function editAlbum(album=null,restored=null,selectedIds=[]){
	if(state.locked||state.busy||$('album-create').hidden)return;
	const epoch=state.generation,dialog=$('album-editor');
	const draft=restored||{account:state.profile.account_id,library:state.library,id:album?.id,revision:album?.revision,mutation_id:crypto.randomUUID(),title:album?.title||'',title_zh:album?.title_zh||'',description:album?.description||'',theme:album?.theme||'custom',ids:[...(album?.asset_ids||selectedIds)],cover_asset_id:album?.cover_asset_id||selectedIds[0]||'',dirty:false,locked:false,fromSelection:selectedIds.length>0};
	albumState.draft=draft;dialog.replaceChildren();
	const current=()=>!stale(epoch)&&albumState.draft===draft&&dialog.open;
	const heading=el('h2');heading.textContent=t(draft.id?'editAlbum':'newAlbum');
	const form=el('form'),notice=el('p');notice.setAttribute('role','status');notice.id='album-editor-status';
	for(const [key,label,max] of [['title','albumTitle',160],['title_zh','albumTitleZh',160],['description','albumDescription',1000]]){
	  const text=el('label');text.htmlFor='album-'+key;text.textContent=t(label);
	  const input=el(key==='description'?'textarea':'input');input.id=text.htmlFor;input.value=draft[key];input.maxLength=max;input.required=key==='title';input.addEventListener('input',()=>{draft[key]=input.value;draft.dirty=true;});form.append(text,input);
	}
	const label=el('label');label.htmlFor='album-theme';label.textContent=t('albumTheme');const theme=el('select');theme.id='album-theme';
	for(const [value,en,zh] of [['custom','Our story','我们的故事'],['birthday','Birthday','生日'],['trip','Trip','旅行'],['growing_up','Growing up','成长'],['grandparents','Grandparents','祖辈时光'],['year_in_review','Year in review','年度回忆'],['seasonal','Seasonal','四季']]){const option=el('option');option.value=value;option.textContent=state.language==='zh'?zh:en;theme.append(option);}
	theme.value=draft.theme;theme.addEventListener('change',()=>{draft.theme=theme.value;draft.dirty=true;});form.append(label,theme);
	const selected=el('div');selected.id='album-selected';
	const selectedTitle=el('h3');selectedTitle.tabIndex=-1;
	const selectionLimit=60;
	function selection(focus=null){
	  selected.replaceChildren();
	  selectedTitle.textContent=`${t(draft.fromSelection?'albumSelectedMedia':'selectedPhotos')} · ${draft.ids.length} / ${selectionLimit}`;
	  for(const [index,id] of draft.ids.entries()){
		const row=el('div');row.className='album-selection';row.dataset.assetId=id;row.tabIndex=-1;
		const image=el('img');image.src=safeMediaURL(id,'thumbnail');image.alt=`${t('photo')} ${id}`;
		const cover=draft.cover_asset_id===id,coverLabel=cover?' · '+t('cover'):'',marker=el('span');
		marker.textContent=`${index+1} · ${id}${coverLabel}`;
		row.setAttribute('role','group');
		row.setAttribute('aria-label',`${image.alt} · ${t('assistantStoryPicked').replace('{order}',String(index+1))}${coverLabel}`);
		row.append(image,marker);
		const actions=[
		  ['moveUp',index===0,()=>{[draft.ids[index-1],draft.ids[index]]=[id,draft.ids[index-1]];}],
		  ['moveDown',index===draft.ids.length-1,()=>{[draft.ids[index+1],draft.ids[index]]=[id,draft.ids[index+1]];}],
		  ['setCover',cover,()=>{draft.cover_asset_id=id;}],
		  ['remove',false,()=>{draft.ids.splice(index,1);if(cover)draft.cover_asset_id=draft.ids[0]||'';}],
		];
		for(const [key,disabled,action] of actions){
		  const button=storyButton(key,()=>{
			if(draft.locked||!current()||!button.isConnected)return;
			action();draft.dirty=true;selection({id,index,key});
		  });
		  button.dataset.action=key;button.disabled=disabled||draft.locked;row.append(button);
		}
		selected.append(row);
	  }
	  syncChoices();
	  if(focus){
		const index=draft.ids.indexOf(focus.id);
		const row=selected.children[index<0?Math.min(focus.index,draft.ids.length-1):index];
		const control=index<0?null:row?.querySelector(`button[data-action="${focus.key}"]:not(:disabled)`);
		// A removed row or disabled action should not move focus onto another action.
		(control||row||selectedTitle).focus();
	  }
	}
	const picker=el(draft.fromSelection?'details':'div');picker.className='album-picker';
	const pickTitle=el(draft.fromSelection?'summary':'h3');pickTitle.textContent=t(draft.fromSelection?'albumChooseMore':'selectPhotos');
	const choices=el('div');choices.className='album-strip';choices.id='album-choices';const nav=el('nav');nav.className='pagination';let page=1,serial=0;
	function syncChoices(){
	  const order=new Map(draft.ids.map((id,index)=>[id,index+1]));
	  for(const button of choices.children){
		const position=order.get(button.dataset.assetId),label=button.lastElementChild;
		label.hidden=!position;
		label.textContent=position?t('assistantStoryPicked').replace('{order}',String(position)):'';
		button.setAttribute('aria-label',[button.firstElementChild.alt,label.textContent].filter(Boolean).join(' · '));
		button.setAttribute('aria-disabled',String(Boolean(position)||draft.ids.length>=selectionLimit));
		button.disabled=draft.locked;
	  }
	}
	async function pick(){const attempt=++serial;choices.replaceChildren();nav.replaceChildren();if(draft.fromSelection&&!draft.locked)notice.textContent='';try{const result=await request(libraryPath('/assets',{page:String(page),page_size:'20'}),{epoch});if(!current()||attempt!==serial)return;
	  for(const item of result.items){
		const button=el('button');button.type='button';button.className='quiet';button.dataset.assetId=item.id;
		const img=el('img');img.src=safeMediaURL(item.id,'thumbnail');img.alt=assetLabel(item);img.loading='lazy';
		const label=el('span');label.className='album-choice-position';label.hidden=true;
		button.append(img,label);
		onClick(button,()=>{
		  if(draft.locked||!current()||!button.isConnected||button.getAttribute('aria-disabled')==='true')return;
		  draft.ids.push(item.id);draft.cover_asset_id=draft.cover_asset_id||item.id;draft.dirty=true;selection();
		});
		choices.append(button);
	  }
	  syncChoices();
	  const prev=storyButton('previous',()=>{page--;void pick();}),next=storyButton('next',()=>{page++;void pick();});prev.disabled=page===1||draft.locked;next.disabled=page*20>=result.total||draft.locked;nav.append(prev,next);
	}catch(error){if(current()&&attempt===serial){if(draft.fromSelection)serial=0;notice.textContent=t(errorStatus(error));await failure(error,epoch);}}}
	const save=el('button');save.id='album-save';save.type='submit';save.className='primary';save.textContent=t('saveAlbum');
	const close=storyButton('cancel',()=>{if(!state.busy&&(!draft.dirty||window.confirm(t('discardAlbum')))){albumState.draft=null;dialog.close();dialog.replaceChildren();}});
	picker.append(pickTitle,choices,nav);
	form.append(selectedTitle,selected,picker,notice,save,close);dialog.append(heading,form);if(!dialog.open)dialog.showModal();selection();
	if(draft.fromSelection)picker.addEventListener('toggle',()=>{if(picker.open&&current()&&serial===0)void pick();});
	else void pick();
	function lock(){for(const input of form.querySelectorAll('input,textarea,select,button'))input.disabled=draft.locked;save.disabled=false;close.disabled=false;selection();}
	if(draft.locked){notice.textContent=t('albumUncertain');lock();}
	form.addEventListener('submit',async event=>{event.preventDefault();if(!current()||state.busy)return;state.busy=true;save.disabled=true;
	  const body={title:draft.title,title_zh:draft.title_zh,description:draft.description,theme:draft.theme,asset_ids:draft.ids.join(','),cover_asset_id:draft.cover_asset_id,...(draft.id?{revision:draft.revision}:{mutation_id:draft.mutation_id})};
	  draft.locked=true;lock();save.disabled=true;
	  try{
		const saved=await request(libraryPath(draft.id?`/admin/albums/${draft.id}`:'/admin/albums'),{method:draft.id?'PUT':'POST',body,epoch});
		if(!current())return;
		albumState.draft=null;dialog.close();dialog.replaceChildren();
		if(!draft.id)albumState.page=1;
		const previousFocus=document.activeElement;
		const heading=await loadAlbums(saved?.id);
		if(stale(epoch)||state.library!==draft.library)return;
		$('album-status').textContent=t('albumSaved');
		if(heading?.isConnected&&document.activeElement===previousFocus)heading.focus();
	  }
	  catch(error){if(current()){draft.locked=![400,413,422].includes(error.status);lock();if(error.status===409){notice.textContent=t('albumChanged');save.disabled=true;}else notice.textContent=t(draft.locked?'albumUncertain':errorStatus(error));if(error.status===401||error.status===403)await failure(error,epoch);}}
	  finally{state.busy=false;}
	});
  }
  $('album-editor').addEventListener('cancel',event=>{event.preventDefault();if(!state.busy&&(!albumState.draft?.dirty||window.confirm(t('discardAlbum')))){albumState.draft=null;$('album-editor').close();$('album-editor').replaceChildren();}});
  $('albums-panel').addEventListener('toggle',()=>{if($('albums-panel').open)void loadAlbums();});
  $('album-archived-panel').addEventListener('toggle',()=>{if($('album-archived-panel').open)void loadArchivedAlbums();});
  onClick($('album-create'),()=>editAlbum());
  onClick($('album-previous'),()=>{if(albumState.page>1){albumState.page--;void loadAlbums();}});
  onClick($('album-next'),()=>{if(albumState.page*10<albumState.total){albumState.page++;void loadAlbums();}});
  function personPicker({face,image,current,epoch,onSaved,status,container,savedKey='assignmentSaved'}){
	if(!current()||state.busy)return;
	// One picker per viewer; no previous person's selection survives opening another.
	container.querySelectorAll('.face-picker').forEach(node=>node.remove());
	const picker=el('section');picker.className='face-picker';
	const form=el('form');form.className='people-search';
	const label=el('label');label.htmlFor=`face-query-${face.id}`;label.textContent=t('findPerson');
	const input=el('input');input.id=label.htmlFor;input.type='search';input.maxLength=128;input.autocomplete='off';
	const search=el('button');search.type='submit';search.className='quiet';search.textContent=t('search');
	const results=el('div'),review=el('div'),notice=el('p');notice.setAttribute('role','status');review.className='assignment-review';
	const nav=el('nav');nav.className='pagination';
	let page=1,query='',serial=0;
	const active=()=>current()&&picker.isConnected;
	async function find(){
	  const attempt=++serial;results.replaceChildren();review.replaceChildren();nav.replaceChildren();notice.textContent=t('loading');
	  try{
		const found=await request(libraryPath('/admin/people',{q:query,page:String(page)}),{epoch});
		if(!active()||attempt!==serial)return;notice.textContent=found.total?t('assignmentChooseHelp'):t('peopleEmpty');
		for(const person of found.items){
		  const choice=el('button');choice.type='button';choice.className='quiet person-choice';
		  choice.textContent=`${person.display_name||t('unnamedPerson')} · ${person.id}`;choice.disabled=!person.can_rename;
		  const option=el('div');option.className='person-choice-row';option.append(choice);
		  if(!person.can_rename){const reason=el('p');reason.className='fine';reason.id=`assignment-restricted-${face.id}-${person.id}`;reason.textContent=t('assignmentRestricted');choice.setAttribute('aria-describedby',reason.id);option.append(reason);}
		  onClick(choice,()=>{
			if(!active()||state.busy||attempt!==serial)return;
			const text=el('p');text.textContent=`${t('assignmentReview')}: ${person.display_name||t('unnamedPerson')} · ${person.id}?`;
			const confirm=storyButton('confirmAssignment',async()=>{
			  if(!active()||state.busy||attempt!==serial)return;
			  state.busy=true;confirm.disabled=true;
			  try{
				await request(libraryPath(`/admin/faces/${face.id}/assignment`),{method:'POST',epoch,body:{person_id:person.id,revision:face.revision,person_revision:person.revision}});
				if(active()){await onSaved();if(!stale(epoch))status.textContent=t(savedKey);}
			  }catch(error){
				if(active()){
				  // Ambiguous writes require fresh server readback; never retry automatically.
				  serial++;review.replaceChildren();results.replaceChildren();nav.replaceChildren();
				  notice.textContent=t(error.status===409?'assignmentConflict':'assignmentFailed');
				  if(error.status===401||error.status===403)await failure(error,epoch);
				}
			  }finally{state.busy=false;}
			});
			const preview=image.cloneNode();preview.loading='eager';
			const actions=el('div');actions.className='face-confirm';actions.append(confirm,storyButton('cancel',()=>review.replaceChildren()));
			review.replaceChildren(preview,text,actions);review.scrollIntoView({block:'nearest'});confirm.focus();
		  });results.append(option);
		}
		const previous=storyButton('previous',()=>{if(!state.busy){page--;void find();}}),next=storyButton('next',()=>{if(!state.busy){page++;void find();}});
		previous.disabled=page===1;next.disabled=page*25>=found.total;
		const position=el('span');position.textContent=`${t('page')} ${page} ${t('of')} ${Math.max(1,Math.ceil(found.total/25))}`;
		nav.append(previous,position,next);
	  }catch(error){if(active()&&attempt===serial){notice.textContent=t(errorStatus(error));await failure(error,epoch);}}
	}
	form.append(label,input,search);picker.append(form,notice,results,nav,review,storyButton('closeSelection',()=>picker.remove()));
	form.addEventListener('submit',event=>{event.preventDefault();if(!state.busy&&active()){query=input.value.trim();page=1;void find();}});
	void find();input.focus();
	return picker;
  }

  function resetPeopleReviewBatch(){peopleReviewState.load++;peopleReviewState.items=[];peopleReviewState.selected.clear();peopleReviewState.nextBefore=null;peopleReviewState.step=false;peopleReviewState.busy=false;peopleReviewState.statusKey='';peopleReviewState.statusValues=null;$('people-review-list').replaceChildren();$('people-review-step').replaceChildren();$('people-review-step').hidden=true;$('people-review-pages').hidden=true;$('people-review-continue').hidden=true;$('people-review-continue').disabled=true;}
  function clearPeopleReview({hide=false}={}){
	resetPeopleReviewBatch();peopleReviewState.person=null;peopleReviewState.library=null;peopleReviewState.account=null;
	const panel=$('people-review');if(!panel)return;panel.hidden=hide;panel.dataset.personId='';reviewStatus('');$('people-review-heading').textContent='';
  }
  const reviewName=person=>person?.display_name||`${t('unnamedPerson')} ${person?.id||''}`.trim();
  const reviewInterpolate=(key,values)=>Object.entries(values).reduce((out,[name,value])=>out.replaceAll(`{${name}}`,String(value)),t(key));
  function reviewStatus(key,values=null){peopleReviewState.statusKey=key||'';peopleReviewState.statusValues=values;$('people-review-status').textContent=key?(values?reviewInterpolate(key,values):t(key)):'';}
  function reviewCurrent(epoch,load,personId){return !state.locked&&!stale(epoch)&&peopleReviewState.load===load&&peopleReviewState.person?.id===personId&&peopleReviewState.library===state.library&&peopleReviewState.account===state.profile?.account_id&&$('people-review').isConnected&&!$('people-review').hidden&&$('people-panel').open&&!$('people-panel').hidden;}
  function reviewScopeCurrent(epoch,library,account){return !state.locked&&!stale(epoch)&&state.library===library&&state.profile?.account_id===account&&$('people-panel').open;}
  function reviewMediaURL(value){try{const url=new URL(value,location.href);return url.origin===location.origin?url.href:null;}catch{return null;}}
  function renderPeopleReview(){
	const root=$('people-review-list');if(!root||!peopleReviewState.person)return;root.replaceChildren();$('people-review-heading').textContent=reviewInterpolate('reviewQueueTitle',{name:reviewName(peopleReviewState.person)});$('people-review-heading').tabIndex=-1;
	for(const face of peopleReviewState.items){
	  const card=el('article');card.className='people-review-card';card.dataset.faceId=face.id;
	  const cardEpoch=peopleReviewState.epoch,cardLoad=peopleReviewState.load,cardPersonId=face.person_id,cardLibrary=peopleReviewState.library,cardAccount=peopleReviewState.account;
	  const cardCurrent=()=>reviewCurrent(cardEpoch,cardLoad,cardPersonId)&&card.isConnected&&cardLibrary===state.library&&cardAccount===state.profile?.account_id;
	  const image=el('img');image.className='assignment-crop';image.alt=`${t('reviewSelectFace')} · ${face.id}`;image.loading='eager';image.src=reviewMediaURL(face.crop_url)||'';image.dataset.loaded='false';
	  const selectLabel=el('label');selectLabel.className='people-review-choice';const check=el('input');check.type='checkbox';check.checked=peopleReviewState.selected.has(face.id);check.disabled=peopleReviewState.step||!face.can_assign;check.setAttribute('aria-label',`${t('reviewSelectFace')} · ${face.id}`);
	  const labelText=el('span');labelText.textContent=t('reviewSelectFace');selectLabel.append(check,labelText);
	  const stateNote=el('p');stateNote.className='fine';stateNote.textContent=face.identity_confirmed?t('reviewSaved'):'';
	  const actions=el('div');actions.className='people-review-actions';
	  const open=storyButton('reviewOpenPhoto',async()=>{if(!cardCurrent()||state.busy||peopleReviewState.busy)return;try{const detail=await request(libraryPath(`/assets/detail/${face.asset_id}`),{epoch:cardEpoch});if(cardCurrent())await openAsset(detail.asset);}catch(error){if(cardCurrent())reviewStatus(error.status===401||error.status===403?'reviewPermission':'reviewPhotoUnavailable');if(error.status===401||error.status===403)await failure(error,cardEpoch);}});
	  const wrong=storyButton('reviewWrongPerson',()=>{if(!cardCurrent()||state.busy||peopleReviewState.busy)return;const reviewPerson=peopleReviewState.person,entity={id:face.id,asset_id:face.asset_id,person_id:face.person_id,revision:face.revision,display_name:face.display_name,can_assign:true};card.append(personPicker({face:entity,image,current:cardCurrent,epoch:cardEpoch,onSaved:async()=>{clearPeopleReview();$('people-review').hidden=false;setTimeout(()=>{if(reviewPerson?.id===cardPersonId&&reviewScopeCurrent(cardEpoch,cardLibrary,cardAccount))void loadPeopleReview(reviewPerson,{reset:true});},0);},status:$('people-review-status'),container:root,savedKey:'reviewCorrectionSaved'}));});
	  // The backend queue is bounded, but keep the browser limit as a second guard.
	  open.disabled=wrong.disabled=peopleReviewState.step||peopleReviewState.busy;
	  actions.append(open,wrong);card.append(image,selectLabel,stateNote,actions);
	  image.addEventListener('load',()=>{if(!cardCurrent())return;image.dataset.loaded='true';check.disabled=peopleReviewState.step||peopleReviewState.busy||!face.can_assign;},{once:true});
	  image.addEventListener('error',()=>{if(!cardCurrent())return;image.dataset.loaded='error';image.alt=t('previewMissing');check.checked=false;peopleReviewState.selected.delete(face.id);check.disabled=true;$('people-review-continue').hidden=peopleReviewState.selected.size===0;if(peopleReviewState.selected.size)reviewStatus('reviewSelected',{count:peopleReviewState.selected.size});},{once:true});
	  check.disabled=!face.can_assign||image.dataset.loaded!=='true'||peopleReviewState.step||peopleReviewState.busy;
	  check.addEventListener('change',()=>{if(!cardCurrent()||peopleReviewState.busy||peopleReviewState.step||!face.can_assign||image.dataset.loaded!=='true'){check.checked=false;return;}if(check.checked)peopleReviewState.selected.add(face.id);else peopleReviewState.selected.delete(face.id);reviewStatus('reviewSelected',{count:peopleReviewState.selected.size});$('people-review-continue').hidden=peopleReviewState.selected.size===0;});
	  root.append(card);
	}
	$('people-review-pages').hidden=!peopleReviewState.nextBefore||peopleReviewState.step;
	$('people-review-more').disabled=peopleReviewState.busy;
	$('people-review-continue').hidden=peopleReviewState.step||peopleReviewState.selected.size===0;
	$('people-review-continue').disabled=peopleReviewState.busy;
	if(peopleReviewState.step)renderPeopleReviewStep();
  }
  function renderPeopleReviewStep(){
	const step=$('people-review-step'),selected=peopleReviewState.items.filter(face=>peopleReviewState.selected.has(face.id));step.replaceChildren();step.hidden=false;
	const heading=el('h4');heading.textContent=t('reviewStepTitle');heading.tabIndex=-1;const copy=el('p');copy.textContent=reviewInterpolate('reviewStepCopy',{count:selected.length,name:reviewName(peopleReviewState.person)});const crops=el('div');crops.className='people-review-selected';
	for(const face of selected){const img=el('img');img.className='assignment-crop';img.alt=`${t('reviewSelectFace')} · ${face.id}`;img.src=reviewMediaURL(face.crop_url)||'';img.loading='eager';crops.append(img);}
	const label=el('label');label.className='people-review-confirm-label';const confirm=el('input');confirm.type='checkbox';confirm.checked=false;confirm.setAttribute('aria-label',t('reviewConfirmationRequired'));const text=el('span');text.textContent=t('reviewConfirmationRequired');label.append(confirm,text);
	const save=storyButton('reviewSave',()=>{void savePeopleReview();});save.className='primary';save.disabled=peopleReviewState.busy;
	const back=storyButton('reviewCancel',()=>{if(!peopleReviewState.busy){peopleReviewState.step=false;renderPeopleReview();}});back.disabled=peopleReviewState.busy;
	confirm.addEventListener('change',()=>{save.disabled=!confirm.checked||peopleReviewState.busy;});save.disabled=true;step.append(heading,copy,crops,label,save,back);step.scrollIntoView({block:'nearest'});heading.focus?.();
  }
  async function loadPeopleReview(person,{reset=false,before=null}={}){
	if(state.locked||state.busy||!person||!$('people-panel').open)return;
	if(reset||peopleReviewState.person?.id!==person.id){clearPeopleReview();peopleReviewState.person=person;peopleReviewState.library=state.library;peopleReviewState.account=state.profile?.account_id;peopleReviewState.epoch=state.generation;$('people-review').hidden=false;}
	const epoch=state.generation,load=peopleReviewState.load,personId=person.id;peopleReviewState.busy=true;peopleReviewState.step=false;peopleReviewState.selected.clear();$('people-review-step').replaceChildren();$('people-review-step').hidden=true;reviewStatus('reviewQueueLoading');
	if(reset||before){peopleReviewState.items=[];peopleReviewState.selected.clear();peopleReviewState.nextBefore=null;}
	renderPeopleReview();
	try{
	  const params={...(before?{before}:{} )};const result=await request(libraryPath(`/admin/people/${encodeURIComponent(personId)}/review`,params),{epoch});
	  if(!reviewCurrent(epoch,load,personId))return;
	  const incoming=Array.isArray(result.items)?result.items.slice(0,12):[];peopleReviewState.items=incoming.filter(item=>item.person_id===personId);peopleReviewState.nextBefore=result.next_before||null;peopleReviewState.selected.clear();
	  reviewStatus(peopleReviewState.items.length?'':'reviewQueueEmpty');renderPeopleReview();
	}catch(error){if(reviewCurrent(epoch,load,personId)){reviewStatus(error.status===409?'reviewConflict':error.status===401||error.status===403?'reviewPermission':'reviewLoadFailed');if(error.status===401||error.status===403)await failure(error,epoch);}}
	finally{if(reviewCurrent(epoch,load,personId)){peopleReviewState.busy=false;renderPeopleReview();}}
  }
  async function savePeopleReview(){
	const person=peopleReviewState.person,epoch=peopleReviewState.epoch,load=peopleReviewState.load,personId=person?.id;
	if(!person||peopleReviewState.busy||state.busy||state.locked||!reviewCurrent(epoch,load,personId)||!peopleReviewState.step)return;
	const selected=peopleReviewState.items.filter(face=>peopleReviewState.selected.has(face.id));if(!selected.length){reviewStatus('reviewNoSelection');return;}
	const frozen=selected.map(face=>({id:face.id,revision:face.revision,person_revision:face.person_revision,review_revision:face.review_revision}));
	peopleReviewState.busy=true;state.busy=true;renderPeopleReviewStep();
	try{
	  for(const item of frozen){if(!reviewCurrent(epoch,load,personId))return;await request(libraryPath(`/admin/faces/${encodeURIComponent(item.id)}/review`),{method:'POST',epoch,body:{person_id:personId,revision:item.revision,person_revision:item.person_revision,review_revision:item.review_revision}});}
	  if(!reviewCurrent(epoch,load,personId))return;state.busy=false;peopleReviewState.busy=false;resetPeopleReviewBatch();$('people-review').hidden=false;reviewStatus('reviewSaved');await loadPeopleReview(person,{reset:true});if(!stale(epoch))reviewStatus('reviewSaved');
	}catch(error){if(reviewCurrent(epoch,load,personId)){resetPeopleReviewBatch();$('people-review').hidden=false;reviewStatus(error.status===409?'reviewConflict':error.status===401||error.status===403?'reviewPermission':'reviewPartial');if(error.status===401||error.status===403)await failure(error,epoch);}}
	finally{state.busy=false;if(reviewCurrent(epoch,peopleReviewState.load,peopleReviewState.person?.id)){peopleReviewState.busy=false;renderPeopleReview();}}
  }
  onClick($('people-review-more'),()=>{if(peopleReviewState.nextBefore&&!peopleReviewState.busy)void loadPeopleReview(peopleReviewState.person,{before:peopleReviewState.nextBefore});});
  onClick($('people-review-refresh'),()=>{if(!peopleReviewState.busy&&!state.busy&&peopleReviewState.person)void loadPeopleReview(peopleReviewState.person,{reset:true});});
  onClick($('people-review-continue'),()=>{if(!peopleReviewState.busy&&!state.busy&&peopleReviewState.selected.size){peopleReviewState.step=true;renderPeopleReview();}});
  $('people-panel').addEventListener('toggle',()=>{if(!$('people-panel').open)clearPeopleReview({hide:true});});

  async function loadAssetFaces(){
	if(state.locked||$('face-panel').hidden||!storyState.asset)return;
	const epoch=state.generation,viewer=state.viewerGeneration,load=++faceState.load,asset=storyState.asset.id;
	const current=()=>!stale(epoch)&&viewer===state.viewerGeneration&&load===faceState.load&&$('viewer').open;
	$('face-list').replaceChildren();$('face-pages').hidden=true;$('face-status').textContent=t('loading');
	try{
	  const result=await request(libraryPath(`/admin/assets/${asset}/faces`,{page:String(faceState.page)}),{epoch});
	  if(!current())return;faceState.total=result.total;$('face-status').textContent=result.total?'':t('noFaces');
	  for(const face of result.items){
		const row=el('article');row.className='face-label-card';row.dataset.faceId=face.id;
		const image=el('img');image.className='assignment-crop';image.alt=`${t('reviewFaces')} ${face.id}`;image.src=libraryPath(`/faces/${face.id}/crop`);image.loading='lazy';
		image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
		const name=el('h4');name.textContent=face.display_name||(face.person_id?`${t('unnamedPerson')} ${face.person_id}`:t('unassigned'));
		row.append(image,name);
		if(!face.can_assign){const note=el('p');note.textContent=t('assignmentUnavailable');row.append(note);}
		else row.append(storyButton('choosePerson',()=>{
		  if(!current()||state.busy)return;
		  // One picker per viewer; a previous selection never survives opening another.
		  row.append(personPicker({face,image,current,epoch,onSaved:loadAssetFaces,status:$('face-status'),container:$('face-list')}));
		}));
		if(face.can_assign){
		  const actionStatus=el('p');actionStatus.className='face-action-status';actionStatus.setAttribute('role','status');actionStatus.setAttribute('aria-live','polite');
		  async function changeFace(action,body,button){
			if(!current()||state.busy)return;
			const actionEpoch=epoch;state.busy=true;state.faceActionEpoch=actionEpoch;if(button)button.disabled=true;actionStatus.textContent=t('working');
			try{
			  await request(libraryPath(`/admin/faces/${face.id}/${action}`),{method:'POST',body:{revision:face.revision,...body},epoch});
			  if(current()){await loadAssetFaces();if(!stale(actionEpoch)){$('face-status').textContent=t('assignmentSaved');actionStatus.textContent=t('assignmentSaved');}}
			}catch(error){
			  if(current()){actionStatus.textContent=t(error.status===409?'assignmentConflict':'assignmentFailed');$('face-status').textContent=actionStatus.textContent;if(error.status===401||error.status===403)await failure(error,epoch);}
			}finally{if(state.faceActionEpoch===actionEpoch){state.faceActionEpoch=null;state.busy=false;if(button&&button.isConnected)button.disabled=false;}}
		  }
		  row.append(storyButton('newPerson',()=>{if(!current()||state.busy)return;row.querySelector('.new-person-form')?.remove();const form=el('form');form.className='new-person-form';const label=el('label');label.htmlFor=`new-person-${face.id}`;label.textContent=t('personName');const input=el('input');input.id=label.htmlFor;input.required=true;input.maxLength=128;const help=el('p');help.textContent=t('newPersonHelp');const save=el('button');save.type='submit';save.textContent=t('createAssign');form.append(label,input,help,save);form.addEventListener('submit',event=>{event.preventDefault();if(input.value.trim()&&window.confirm(`${t('createAssign')}: ${input.value.trim()}?`))void changeFace('new-person',{display_name:input.value.trim()},save);});row.append(form);input.focus();}));
		  if(face.person_id){const unassign=storyButton('unassignFace',()=>{if(window.confirm(t('confirmUnassign')))void changeFace('unassign',{},unassign);});row.append(unassign);}
		  row.append(actionStatus);
		}
		$('face-list').append(row);
	  }
	  $('face-pages').hidden=result.total===0;$('face-previous').disabled=faceState.page===1;$('face-next').disabled=faceState.page*25>=result.total;
	  $('face-page-label').textContent=`${t('page')} ${faceState.page} ${t('of')} ${Math.max(1,Math.ceil(result.total/25))}`;
	}catch(error){if(current()){$('face-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  $('face-panel').addEventListener('toggle',()=>{if($('face-panel').open){stopSlideshow();void loadAssetFaces();}});
  onClick($('face-refresh'),()=>{if(!state.busy)void loadAssetFaces();});
  onClick($('face-previous'),()=>{if(!state.busy&&faceState.page>1){faceState.page--;void loadAssetFaces();}});
  onClick($('face-next'),()=>{if(!state.busy&&faceState.page*25<faceState.total){faceState.page++;void loadAssetFaces();}});
  async function loadPeople(){
	if(state.locked||$('people-panel').hidden)return;
	const epoch=state.generation,library=state.library,load=++peopleState.load;
	$('people-list').replaceChildren();$('people-pages').hidden=true;$('people-status').textContent=t('loading');
	const current=()=>!stale(epoch)&&load===peopleState.load&&library===state.library;
	try{
	  const result=await request(libraryPath('/admin/people',{page:String(peopleState.page),q:peopleState.query,named:peopleState.named}),{epoch});
	  if(!current())return;
	  peopleState.total=result.total;$('people-status').textContent=result.total?'':t('peopleEmpty');
	  for(const person of result.items){
		const row=el('article');row.className='person-card';row.dataset.personId=person.id;
		const title=el('h3');title.textContent=person.display_name||`${t('unnamedPerson')} ${person.id}`;
		const count=el('small');count.textContent=`${person.face_count} ${t('facesCount')}`;row.append(title,count);
		if(person.name_truncated){const note=el('p');note.className='fine';note.textContent=t('nameShortened');row.append(note);}
		if(person.can_rename){
		  const form=el('form');form.className='person-name-form';
		  const label=el('label');label.htmlFor=`person-name-${person.id}`;label.textContent=t('personName');
		  const input=el('input');input.id=label.htmlFor;input.value=person.name_truncated?'':person.display_name;input.maxLength=128;input.required=true;input.autocomplete='off';
		  const save=el('button');save.type='submit';save.className='quiet';save.textContent=t('saveName');
		  form.append(label,input,save);row.append(form);
		  form.addEventListener('submit',async event=>{
			event.preventDefault();if(!current()||state.locked||state.busy||!row.isConnected)return;
			const name=input.value.trim();if(!name)return;
			state.busy=true;save.disabled=true;input.disabled=true;
			try{
			  await request(libraryPath(`/admin/people/${person.id}`),{method:'PUT',body:{display_name:name,revision:person.revision},epoch});
			  if(current()){await loadPeople();if(!stale(epoch))$('people-status').textContent=t('nameSaved');}
			}catch(error){
			  if(!current())return;
			  if(error.status===409){await loadPeople();if(!stale(epoch))$('people-status').textContent=t('nameConflict');}
			  else if(error.status===401||error.status===403)await failure(error,epoch);
			  else $('people-status').textContent=t('nameSaveFailed');
			}finally{state.busy=false;save.disabled=false;input.disabled=false;}
		  });
		}else{const note=el('p');note.className='fine';note.textContent=t('nameUnavailable');row.append(note);}
		const faces=el('div');faces.className='person-faces';
		if(person.can_rename&&person.display_name){const identityReview=storyButton('openIdentityReview',()=>{if(!current()||state.locked||state.busy)return;void loadPeopleReview(person,{reset:true});});identityReview.className='quiet';row.append(identityReview);}
		const review=el('button');review.type='button';review.className='quiet';review.textContent=t('reviewFaces');
		let facePage=0;
		onClick(review,async()=>{
		  if(!current()||state.locked||!row.isConnected)return;review.disabled=true;
		  try{
			const result=await request(libraryPath(`/admin/people/${person.id}/faces`,{page:String(facePage+1)}),{epoch});
			if(!current()||!row.isConnected)return;facePage=result.page;
			for(const face of result.items){
			  const button=el('button');button.type='button';button.className='face-review';
			  const image=el('img');image.alt=`${person.display_name||t('unnamedPerson')} · ${face.id}`;
			  image.src=libraryPath(`/faces/${face.id}/crop`);image.loading='lazy';
			  image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
			  button.append(image);faces.append(button);
			  onClick(button,async()=>{
				if(!current()||state.locked||!abandonStory())return;
				try{const detail=await request(libraryPath(`/assets/detail/${face.asset_id}`),{epoch});if(current())await openAsset(detail.asset);}
				catch(error){await failure(error,epoch);}
			  });
			}
			review.hidden=facePage*25>=result.total;review.textContent=t('moreFaces');
		  }catch(error){await failure(error,epoch);}finally{review.disabled=false;}
		});
		row.append(faces,review);$('people-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('people-pages').hidden=result.total===0;
	  $('people-previous').disabled=peopleState.page===1;$('people-next').disabled=peopleState.page>=pages;
	  $('people-page-label').textContent=`${t('page')} ${peopleState.page} ${t('of')} ${pages}`;
	}catch(error){if(current()){$('people-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  // Member-facing people directory. Read-only by construction: the route returns a
  // name, a count and one thumbnail, so there is nothing here to submit. The owner
  // panel below is where names are actually managed.
  async function loadDirectory(){
	if(state.locked||!$('directory-panel').open)return;
	const epoch=state.generation,library=state.library,load=++directoryState.load;
	$('directory-list').replaceChildren();$('directory-pages').hidden=true;$('directory-status').textContent=t('loading');
	const current=()=>!stale(epoch)&&load===directoryState.load&&library===state.library&&$('directory-panel').open;
	try{
	  const result=await request(libraryPath('/people',{page:String(directoryState.page),q:directoryState.query}),{epoch});
	  if(!current())return;
	  directoryState.total=result.total;$('directory-status').textContent=result.total?'':t('noPeopleInLibrary');
	  for(const person of result.items){
		const row=el('article');row.className='directory-card';row.dataset.personId=person.id;
		if(directoryState.person===person.id)row.classList.add('tag-selected');
		// The name is the control that opens this person's photos. The route behind it is
		// member-scoped and read-only, so there is nothing on the card to submit.
		const button=el('button');button.type='button';button.className='quiet person-name';
		button.textContent=person.display_name;
		const count=el('small');count.textContent=`${person.face_count} ${t('facesCount')}`;
		row.append(button,count);
		onClick(button,()=>{
		  if(state.busy||state.locked)return;
		  directoryState.person=person.id;directoryState.assetPage=1;
		  for(const other of $('directory-list').children)other.classList.remove('tag-selected');
		  row.classList.add('tag-selected');
		  void loadPersonAssets();
		});
		// The server supplies the crop URL so the client never reconstructs one; only
		// a same-origin path is accepted, so no unexpected origin can be loaded.
		if(typeof person.thumbnail_url==='string'&&person.thumbnail_url.startsWith('/faces/')){
		  const image=el('img');image.className='directory-crop';image.loading='lazy';
		  image.alt=`${person.display_name} · ${t('facesCount')}`;
		  image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
		  image.src=person.thumbnail_url;row.prepend(image);
		}
		$('directory-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('directory-pages').hidden=result.total===0;
	  $('directory-previous').disabled=directoryState.page===1;$('directory-next').disabled=directoryState.page>=pages;
	  $('directory-page-label').textContent=`${t('page')} ${directoryState.page} ${t('of')} ${pages}`;
	}catch(error){if(current()){$('directory-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  // Photos of one person, from the member-scoped route. Read-only by construction: the
  // route returns photos this library already maps and nothing about faces, so there is no
  // control here beyond opening one. An empty page keeps the total visible.
  async function loadPersonAssets(){
	if(state.locked||directoryState.person===null||!$('directory-panel').open)return;
	const epoch=state.generation,library=state.library,person=directoryState.person,load=++directoryState.assetLoad;
	$('person-assets').replaceChildren();$('person-pages').hidden=true;
	const current=()=>!stale(epoch)&&load===directoryState.assetLoad&&person===directoryState.person&&library===state.library;
	try{
	  const result=await request(libraryPath(`/people/${person}/assets`,{page:String(directoryState.assetPage)}),{epoch});
	  if(!current())return;
	  directoryState.assetTotal=result.total;
	  const heading=el('h4');heading.textContent=t('personPhotos');
	  heading.append(' ',storyButton('clearPerson',()=>{
		directoryState.person=null;directoryState.assetTotal=0;$('person-assets').replaceChildren();
		$('person-pages').hidden=true;void loadDirectory();
	  }));
	  $('person-assets').append(heading);
	  if(!result.total){const empty=el('p');empty.className='fine';empty.textContent=t('noPersonPhotos');$('person-assets').append(empty);}
	  for(const asset of result.items){
		const row=el('article');row.className='person-asset-card';row.dataset.assetId=asset.id;
		// Only a same-origin thumbnail path is accepted, so no unexpected origin is loaded.
		if(typeof asset.thumbnail_url==='string'&&asset.thumbnail_url.startsWith('/assets/')){
		  const image=el('img');image.className='person-asset-crop';image.loading='lazy';
		  image.alt=`${t('personPhotos')} · ${asset.id}`;
		  image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
		  image.src=asset.thumbnail_url;row.append(image);
		}
		row.append(storyButton('openPhoto',async()=>{
		  if(!current()||state.locked||state.busy||!abandonStory())return;
		  try{const detail=await request(libraryPath(`/assets/detail/${asset.id}`),{epoch});if(current())await openAsset(detail.asset);}
		  catch(error){await failure(error,epoch);}
		}));
		$('person-assets').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('person-pages').hidden=result.total===0;
	  $('person-previous').disabled=directoryState.assetPage===1;
	  $('person-next').disabled=directoryState.assetPage>=pages;
	  $('person-page-label').textContent=`${t('page')} ${directoryState.assetPage} ${t('of')} ${pages}`;
	}catch(error){if(current())await failure(error,epoch);}
  }
  // Exact duplicate groups in this library. Read-only by construction: the route is GET-only
  // and returns no path, filename or content hash, so there is nothing here to submit and
  // nothing to act on. It explains a duplication the member can already see in the gallery.
  async function loadDuplicates(){
	if(state.locked||!$('duplicates-panel').open)return;
	const epoch=state.generation,library=state.library,load=++duplicateState.load;
	$('duplicate-list').replaceChildren();$('duplicate-pages').hidden=true;$('duplicate-status').textContent=t('loading');
	const current=()=>!stale(epoch)&&load===duplicateState.load&&library===state.library&&$('duplicates-panel').open;
	try{
	  const result=await request(libraryPath('/duplicates',{page:String(duplicateState.page)}),{epoch});
	  if(!current())return;
	  duplicateState.total=result.total;
	  $('duplicate-status').textContent=result.total?'':t('noDuplicatesInLibrary');
	  for(const group of result.items){
		const row=el('article');row.className='duplicate-group';row.dataset.groupId=group.group_id;
		const title=el('h4');title.textContent=`${t('savedTimes')} ${group.copy_count}`;
		const copies=el('div');copies.className='duplicate-copies';
		for(const copy of group.copies){
		  const card=el('article');card.className='duplicate-copy';card.dataset.assetId=copy.id;
		  // Only a same-origin thumbnail path is accepted, so no unexpected origin is loaded.
		  if(typeof copy.thumbnail_url==='string'&&copy.thumbnail_url.startsWith('/assets/')){
			const image=el('img');image.className='duplicate-crop';image.loading='lazy';
			image.alt=`${t('duplicatesInLibrary')} · ${copy.id}`;
			image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
			image.src=copy.thumbnail_url;card.append(image);
		  }
		  card.append(storyButton('openPhoto',async()=>{
			if(!current()||state.locked||state.busy||!abandonStory())return;
			try{const detail=await request(libraryPath(`/assets/detail/${copy.id}`),{epoch});if(current())await openAsset(detail.asset);}
			catch(error){await failure(error,epoch);}
		  }));
		  copies.append(card);
		}
		row.append(title,copies);$('duplicate-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('duplicate-pages').hidden=result.total===0;
	  $('duplicate-previous').disabled=duplicateState.page===1;$('duplicate-next').disabled=duplicateState.page>=pages;
	  $('duplicate-page-label').textContent=`${t('page')} ${duplicateState.page} ${t('of')} ${pages}`;
	}catch(error){if(current()){$('duplicate-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  // Member-facing tag catalog. Read-only by construction: both routes are GET-only and
  // the server returns a name plus a count of this library's own photos, so there is no
  // add, rename or remove control here and nothing to submit.
  async function loadTags(){
	if(state.locked||!$('tags-panel').open)return;
	const epoch=state.generation,library=state.library,load=++tagState.load;
	$('tag-list').replaceChildren();$('tag-pages').hidden=true;$('tag-status').textContent=t('loading');
	const current=()=>!stale(epoch)&&load===tagState.load&&library===state.library&&$('tags-panel').open;
	try{
	  const result=await request(libraryPath('/tags',{page:String(tagState.page),q:tagState.query}),{epoch});
	  if(!current())return;
	  tagState.total=result.total;$('tag-status').textContent=result.total?'':t('noTagsInLibrary');
	  for(const tag of result.items){
		const row=el('article');row.className='tag-card';row.dataset.tagId=tag.id;
		if(tagState.open===tag.id)row.classList.add('tag-selected');
		const button=el('button');button.type='button';button.className='quiet tag-name';
		button.textContent=tag.name;
		const count=el('small');count.textContent=`${tag.asset_count} ${t('assetsCount')}`;
		row.append(button,count);
		onClick(button,()=>{
		  if(state.busy||state.locked)return;
		  tagState.tag=tag.id;tagState.tagPage=1;
		  for(const other of $('tag-list').children)other.classList.remove('tag-selected');
		  row.classList.add('tag-selected');
		  void loadTagAssets();
		});
		$('tag-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('tag-pages').hidden=result.total===0;
	  $('tag-previous').disabled=tagState.page===1;$('tag-next').disabled=tagState.page>=pages;
	  $('tag-page-label').textContent=`${t('page')} ${tagState.page} ${t('of')} ${pages}`;
	}catch(error){if(current()){$('tag-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  async function loadTagAssets(){
	if(state.locked||tagState.tag===null||!$('tags-panel').open)return;
	const epoch=state.generation,library=state.library,tag=tagState.tag,load=++tagState.tagLoad;
	$('tag-assets').replaceChildren();
	const current=()=>!stale(epoch)&&load===tagState.tagLoad&&tag===tagState.tag&&library===state.library;
	try{
	  const result=await request(libraryPath(`/tags/${tag}/assets`,{page:String(tagState.tagPage)}),{epoch});
	  if(!current())return;
	  tagState.tagTotal=result.total;
	  const heading=el('h4');heading.textContent=t('tagAssets');
	  heading.append(' ',storyButton('clearTag',()=>{
		tagState.tag=null;tagState.tagTotal=0;tagState.open=null;$('tag-assets').replaceChildren();void loadTags();
	  }));
	  $('tag-assets').append(heading);
	  if(!result.total){const empty=el('p');empty.className='fine';empty.textContent=t('noTaggedAssets');$('tag-assets').append(empty);}
	  for(const asset of result.items){
		const row=el('article');row.className='tag-asset-card';row.dataset.assetId=asset.id;
		// Only a same-origin thumbnail path is accepted, so no unexpected origin is loaded.
		if(typeof asset.thumbnail_url==='string'&&asset.thumbnail_url.startsWith('/assets/')){
		  const image=el('img');image.className='tag-asset-crop';image.loading='lazy';
		  image.alt=`${t('tagAssets')} · ${asset.id}`;
		  image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
		  image.src=asset.thumbnail_url;row.append(image);
		}
		row.append(storyButton('openPhoto',async()=>{
		  if(!current()||state.locked||state.busy||!abandonStory())return;
		  try{const detail=await request(libraryPath(`/assets/detail/${asset.id}`),{epoch});if(current())await openAsset(detail.asset);}
		  catch(error){await failure(error,epoch);}
		}));
		$('tag-assets').append(row);
	  }
	}catch(error){if(current())await failure(error,epoch);}
  }
  async function loadFamilyTags(){
	if(state.locked||!$('family-tags-panel').open)return;
	const epoch=state.generation,library=state.library,load=++familyTagState.load;
	const current=()=>!stale(epoch)&&load===familyTagState.load&&library===state.library&&$('family-tags-panel').open;
	$('family-tag-list').replaceChildren();$('family-tag-pages').hidden=true;$('family-tag-status').textContent=t('loading');
	try{
	  const result=await request(libraryPath('/family-tags',{page:String(familyTagState.page),q:familyTagState.query}),{epoch});
	  if(!current())return;
	  if(result.library_id!==library||!Number.isInteger(result.total)||!Array.isArray(result.items))throw new Error('Invalid family tags');
	  familyTagState.total=result.total;$('family-tag-status').textContent=result.total?'':t('familyTagsEmpty');
	  for(const tag of result.items){
		if(typeof tag.name!=='string'||!tag.name.trim()||!Number.isInteger(tag.asset_count)||tag.asset_count<1)throw new Error('Invalid family tag');
		const row=el('article');row.className='tag-card';
		if(familyTagState.tag===tag.name)row.classList.add('tag-selected');
		const button=el('button');button.type='button';button.className='quiet tag-name';button.textContent=tag.name;
		const count=el('small');count.textContent=`${tag.asset_count} ${t('assetsCount')}`;
		onClick(button,()=>{if(state.busy||state.locked)return;familyTagState.tag=tag.name;familyTagState.assetPage=1;void loadFamilyTagAssets();for(const other of $('family-tag-list').children)other.classList.remove('tag-selected');row.classList.add('tag-selected');});
		row.append(button,count);$('family-tag-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('family-tag-pages').hidden=result.total===0;
	  $('family-tag-previous').disabled=familyTagState.page===1;$('family-tag-next').disabled=familyTagState.page>=pages;
	  $('family-tag-page-label').textContent=`${t('page')} ${familyTagState.page} ${t('of')} ${pages}`;
	  if(familyTagState.tag!==null)void loadFamilyTagAssets();
	}catch(error){if(current()){$('family-tag-list').replaceChildren();$('family-tag-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  async function loadFamilyTagAssets(){
	if(state.locked||familyTagState.tag===null||!$('family-tags-panel').open)return;
	const epoch=state.generation,library=state.library,tag=familyTagState.tag,load=++familyTagState.tagLoad;
	const current=()=>!stale(epoch)&&load===familyTagState.tagLoad&&tag===familyTagState.tag&&library===state.library&&$('family-tags-panel').open;
	$('family-tag-assets').replaceChildren();$('family-tag-asset-pages').hidden=true;
	try{
	  const result=await request(libraryPath('/family-tags/assets'),{method:'POST',body:{tag,page:String(familyTagState.assetPage)},epoch});
	  if(!current())return;
	  if(result.library_id!==library||result.tag!==tag||!Number.isInteger(result.total)||!Array.isArray(result.items))throw new Error('Invalid family tag assets');
	  familyTagState.assetTotal=result.total;
	  const heading=el('h4');heading.textContent=t('familyTagAssets');
	  heading.append(' ',storyButton('clearFamilyTag',()=>{familyTagState.tag=null;familyTagState.assetTotal=0;$('family-tag-assets').replaceChildren();$('family-tag-asset-pages').hidden=true;void loadFamilyTags();}));
	  $('family-tag-assets').append(heading);
	  for(const asset of result.items){
		const row=el('article');row.className='tag-asset-card';row.dataset.assetId=asset.id;
		if(typeof asset.thumbnail_url==='string'&&asset.thumbnail_url.startsWith('/assets/')){
		  const image=el('img');image.className='tag-asset-crop';image.loading='lazy';image.alt=`${t('familyTagAssets')} · ${asset.id}`;
		  image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});image.src=asset.thumbnail_url;row.append(image);
		}
		row.append(storyButton('openPhoto',async()=>{if(!current()||state.locked||state.busy||!abandonStory())return;try{const detail=await request(libraryPath(`/assets/detail/${asset.id}`),{epoch});if(current())await openAsset(detail.asset);}catch(error){await failure(error,epoch);}}));
		$('family-tag-assets').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('family-tag-asset-pages').hidden=pages<=1;
	  $('family-tag-asset-previous').disabled=familyTagState.assetPage===1;$('family-tag-asset-next').disabled=familyTagState.assetPage>=pages;
	  $('family-tag-asset-page-label').textContent=`${t('page')} ${familyTagState.assetPage} ${t('of')} ${pages}`;
	}catch(error){if(current()){if(error.status===401){familyTagState.tag=null;familyTagState.assetTotal=0;$('family-tag-assets').replaceChildren();void loadFamilyTags();}else await failure(error,epoch);}}
  }
  // Named places and date/media narrowing share a reviewed snapshot. Reopening
  // refreshes its binding; failed refreshes offer an explicit retry.
  async function openDiscovery(){
	if(state.locked||!state.library)return false;
	const epoch=state.generation,library=String(state.library),account=String(state.profile?.account_id||'');
	const previousBinding=discoveryState.binding,previousOwner=discoveryState.owner;
	const sameOwner=previousOwner?.library===library&&previousOwner?.account===account;
	if(previousOwner&&!sameOwner)clearDiscoveryMode({clearInputs:true,clearBinding:true});
	const modeToken=discoveryState.modeToken;if(discoveryState.active){discoveryState.searchLoad++;galleryLoad++;}
	const load=++discoveryState.facetLoad;
	discoveryState.placeQuery='';$('discovery-place-query').value='';
	discoveryState.binding=null;$('discovery-place-list').replaceChildren();$('discovery-place-pages').hidden=true;
	$('discovery-facets-retry').hidden=true;$('discovery-status').textContent=t('loading');
	if(discoveryState.active){$('grid').replaceChildren();$('empty').hidden=true;$('pagination').hidden=true;state.total=0;discoveryState.total=null;renderDiscoverySummary(t('discoveryWorking'));}
	const current=()=>!stale(epoch)&&load===discoveryState.facetLoad&&modeToken===discoveryState.modeToken&&library===String(state.library)&&account===String(state.profile?.account_id||'');
	try{
	  const result=await request(`/libraries/${encodeURIComponent(library)}/discovery/v1/facets?`+
	  new URLSearchParams({facet:'locations',page:'1',page_size:'24'}),{epoch});
	  if(!current())return false;
	  if(!Array.isArray(result.enabled)||!result.enabled.includes('media')){$('discovery-panel').hidden=true;clearDiscoveryMode({clearInputs:true,clearBinding:true});return false;}
	  discoveryState.binding=result.binding;discoveryState.owner={library,account};
	  const bindingChanged=Boolean(previousBinding&&previousBinding!==result.binding&&sameOwner);
	  if(bindingChanged){discoveryState.page=1;discoveryState.fingerprint=null;state.page=1;}
	  const bounds=result.captured_date_bounds||{};
	  // Facet bounds are a native hint. The bound search independently validates them.
	  const low=typeof bounds.from==='string'?bounds.from:'',high=typeof bounds.to==='string'?bounds.to:'';
	  for(const id of ['discovery-from','discovery-to']){$(id).min=low;$(id).max=high;}
	  $('discovery-panel').hidden=false;discoveryState.placesAvailable=Array.isArray(result.enabled)&&result.enabled.includes('locations');
	  if(discoveryState.placesAvailable){discoveryState.placeTotal=Number(result.total)||0;discoveryState.places=Array.isArray(result.items)?result.items:[];discoveryState.placePage=1;renderDiscoveryPlaces();}
	  else{$('discovery-places').hidden=true;$('discovery-places-status').textContent=t('placesUnavailable');}
	  $('discovery-status').textContent=!discoveryState.active?t('discoveryHint'):'';
	  if(discoveryState.active&&discoveryState.applied&&previousBinding&&bindingChanged)renderDiscoverySummary(t('discoveryUpdated'));
	  return true;
	}catch(error){
	  if(!current())return false;
	  if(error&&(error.status===401||error.status===403)){await failure(error,epoch);return false;}
	  discoveryState.placesAvailable=false;discoveryState.binding=null;$('discovery-panel').hidden=false;$('discovery-places').hidden=true;
	  $('discovery-status').textContent=t(error?.status===409?'discoveryChanged':'discoveryError');$('discovery-facets-retry').hidden=false;
	  if(discoveryState.active)renderDiscoverySummary(t(error?.status===409?'discoveryUpdated':'discoveryError'),{retry:true});
	  return false;
	}
  }
  function renderDiscoveryPlaces(){
	if(!discoveryState.placesAvailable)return;
	const list=$('discovery-place-list');list.replaceChildren();
	renderSelectedPlaces();
	if(!discoveryState.placeTotal){$('discovery-places').hidden=false;$('discovery-places-status').textContent=t(discoveryState.placeQuery?'placeSearchNone':'placesNone');$('discovery-place-pages').hidden=true;return;}
	$('discovery-places').hidden=false;$('discovery-places-status').textContent='';
	for(const place of discoveryState.places){
	  const button=el('button');button.type='button';button.className='place-choice';button.dataset.placeId=String(place.id);button.setAttribute('aria-pressed',String(discoveryState.selectedPlaces.has(String(place.id))));
	  const label=el('span');label.textContent=String(place.label||place.id);const count=el('small');count.textContent=`${Number(place.asset_count)||0} ${t('placesCount')}`;button.append(label,count);
	  onClick(button,()=>{if(state.busy||state.locked)return;const id=String(place.id);if(discoveryState.selectedPlaces.has(id)){discoveryState.selectedPlaces.delete(id);discoveryState.selectedPlaceLabels.delete(id);}else if(discoveryState.selectedPlaces.size<20){discoveryState.selectedPlaces.add(id);discoveryState.selectedPlaceLabels.set(id,String(place.label||id));}else{$('discovery-status').textContent=t('placesLimit');return;}button.setAttribute('aria-pressed',String(discoveryState.selectedPlaces.has(id)));renderSelectedPlaces();});list.append(button);
	}
	const pages=Math.max(1,Math.ceil(discoveryState.placeTotal/24));$('discovery-place-pages').hidden=pages<=1;$('discovery-place-previous').disabled=discoveryState.placePage===1;$('discovery-place-next').disabled=discoveryState.placePage>=pages;$('discovery-place-page-label').textContent=`${t('page')} ${discoveryState.placePage} ${t('of')} ${pages}`;
  }
  function renderSelectedPlaces(){
	const list=$('discovery-place-selected');list.replaceChildren();
	for(const id of discoveryState.selectedPlaces){
	  const button=el('button');button.type='button';button.className='quiet';
	  const label=discoveryState.selectedPlaceLabels.get(id)||id;
	  button.textContent=`${label} ×`;button.setAttribute('aria-label',`${t('placeRemove')}: ${label}`);
	  onClick(button,()=>{if(state.busy||state.locked)return;discoveryState.selectedPlaces.delete(id);discoveryState.selectedPlaceLabels.delete(id);renderDiscoveryPlaces();});list.append(button);
	}
  }
  async function loadDiscoveryPlaces(){
	if(state.locked||!state.library||!discoveryState.placesAvailable||!discoveryState.binding)return;
	const epoch=state.generation,library=String(state.library),account=String(state.profile?.account_id||''),modeToken=discoveryState.modeToken,binding=discoveryState.binding,load=++discoveryState.facetLoad;const current=()=>!stale(epoch)&&load===discoveryState.facetLoad&&modeToken===discoveryState.modeToken&&binding===discoveryState.binding&&library===String(state.library)&&account===String(state.profile?.account_id||'');
	$('discovery-place-list').replaceChildren();$('discovery-place-pages').hidden=true;$('discovery-places-status').textContent=t('placesLoading');
	try{const result=await request(`/libraries/${encodeURIComponent(library)}/discovery/v1/facets?`+new URLSearchParams({facet:'locations',page:String(discoveryState.placePage),page_size:'24',binding:discoveryState.binding,...(discoveryState.placeQuery?{q:discoveryState.placeQuery}:{})}),{epoch});if(!current())return;discoveryState.placeTotal=Number(result.total)||0;discoveryState.places=Array.isArray(result.items)?result.items:[];renderDiscoveryPlaces();}
	catch(error){if(current()){if(error&&error.status===409){discoveryState.binding=null;discoveryState.placePage=1;void openDiscovery();return;}$('discovery-places-status').textContent=t('placesUnavailable');const retry=el('button');retry.type='button';retry.className='quiet';retry.textContent=t('placesRetry');onClick(retry,()=>void loadDiscoveryPlaces());$('discovery-places-status').append(' ',retry);}}
  }
  async function loadDiscovery(applyDraft=false){
	if(state.locked||!state.library)return false;
	if(applyDraft){
	  const from=$('discovery-from').value,to=$('discovery-to').value;
	  if(from&&to&&from>to){$('discovery-status').textContent=t('discoveryRange');return false;}
	  const filters={};if($('discovery-media').value!=='all')filters.media=[$('discovery-media').value];
	  if(discoveryState.selectedPlaces.size>20){$('discovery-status').textContent=t('placesLimit');return false;}
	  if(discoveryState.selectedPlaces.size)filters.locations=[...discoveryState.selectedPlaces];
	  if(from||to)filters.date={from:from||null,to:to||null};
	  if(!Object.keys(filters).length){clearDiscoveryMode();state.page=1;return loadGallery();}
	  discoveryState.modeToken++;discoveryState.appliedFilters=JSON.parse(JSON.stringify(filters));discoveryState.appliedLocationLabels=new Map(discoveryState.selectedPlaceLabels);
	  discoveryState.applied=true;discoveryState.active=true;discoveryState.page=1;discoveryState.fingerprint=null;discoveryState.total=null;
	  storyState.search=null;state.page=1;
	}
	if(!discoveryState.active||!discoveryState.appliedFilters)return false;
	if(!discoveryState.binding){$('grid').replaceChildren();$('empty').hidden=true;$('pagination').hidden=true;state.total=0;discoveryState.total=null;renderDiscoverySummary(t('discoveryUpdated'),{retry:true});return false;}
	const epoch=state.generation,library=String(state.library),account=String(state.profile?.account_id||''),load=++discoveryState.searchLoad,ticket=++galleryLoad;
	const current=()=>!stale(epoch)&&load===discoveryState.searchLoad&&ticket===galleryLoad&&discoveryState.active&&library===String(state.library)&&account===String(state.profile?.account_id||'');
	discoveryState.page=state.page;discoveryState.total=null;$('grid').replaceChildren();$('empty').hidden=true;$('pagination').hidden=true;
	$('discovery-status').textContent='';renderDiscoverySummary(t('discoveryWorking'));
	const body={binding:discoveryState.binding,filters:discoveryState.appliedFilters,page:discoveryState.page,page_size:24,fingerprint:discoveryState.page>1?discoveryState.fingerprint:null};
	try{
	  const result=await request(`/libraries/${encodeURIComponent(library)}/discovery/v1/search`,{method:'POST',body,epoch});
	  if(!current())return false;
	  discoveryState.fingerprint=result.fingerprint;discoveryState.total=result.total;state.total=result.total;state.page=discoveryState.page;
	  renderGalleryItems(result.items,current,'discovery');
	  $('empty').hidden=result.items.length>0;$('empty').textContent=t('discoveryNone');
	  const pages=Math.max(1,Math.ceil(result.total/24));$('pagination').hidden=result.total===0;$('previous').disabled=state.page===1;$('next').disabled=state.page>=pages;
	  $('page-input').max=String(pages);$('page-input').value=String(state.page);$('page-label').textContent=`${t('page')} ${state.page} ${t('of')} ${pages} · ${result.total} ${t('photos')}`;
	  renderDiscoverySummary(result.total?'':t('discoveryNone'));updateTransferUI();return true;
	}catch(error){
	  if(!current())return false;
	  $('grid').replaceChildren();$('pagination').hidden=true;state.total=0;discoveryState.total=null;
	  if(error&&error.status===409){
		// Never render a page against a stale fingerprint or binding. Keep the
		// selected filters visible and require an explicit snapshot retry.
		discoveryState.binding=null;discoveryState.fingerprint=null;discoveryState.page=1;state.page=1;$('empty').hidden=true;
		renderDiscoverySummary(t('discoveryChanged'),{retry:true});$('discovery-status').textContent=t('discoveryChanged');return false;
	  }
	  if(error.status===401||error.status===403){await failure(error,epoch);return false;}
	  $('empty').hidden=true;renderDiscoverySummary(t('discoveryError'),{retry:true});$('discovery-status').textContent=t('discoveryError');return false;
	}
  }
  async function loadUnassignedFaces(){
	if(state.locked||$('people-panel').hidden||!$('unassigned-section').open)return;
	const epoch=state.generation,library=state.library,load=++unassignedState.load;
	const current=()=>!stale(epoch)&&load===unassignedState.load&&library===state.library&&$('people-panel').open;
	$('unassigned-list').replaceChildren();$('unassigned-pages').hidden=true;$('unassigned-status').textContent=t('loading');
	try{
	  const result=await request(libraryPath('/admin/faces',{page:String(unassignedState.page)}),{epoch});
	  if(!current())return;
	  unassignedState.total=result.total;$('unassigned-status').textContent=result.total?'':t('noUnassignedFaces');
	  for(const face of result.items){
		const row=el('article');row.className='unassigned-card';row.dataset.faceId=face.id;
		const image=el('img');image.className='assignment-crop';image.alt=`${t('unassigned')} ${face.id}`;image.src=libraryPath(`/faces/${face.id}/crop`);image.loading='lazy';
		image.addEventListener('error',()=>{image.alt=t('previewMissing');},{once:true});
		const source=el('h4');source.textContent=`${t('unassigned')} · ${t('sourcePhoto')} ${face.asset_id}`;
		row.append(image,source);
		// Assigning here keeps one assignment path: the same picker, revision and
		// conflict rules as the per-photo review. The row leaves on the next load.
		row.append(storyButton('openPhoto',async()=>{
		  if(!current()||state.locked||state.busy||!abandonStory())return;
		  try{const detail=await request(libraryPath(`/assets/detail/${face.asset_id}`),{epoch});if(current())await openAsset(detail.asset);}
		  catch(error){await failure(error,epoch);}
		}));
		row.append(storyButton('choosePerson',()=>{
		  if(!current()||state.busy)return;
		  row.append(personPicker({face,image,current,epoch,onSaved:loadUnassignedFaces,status:$('unassigned-status'),container:$('unassigned-list')}));
		}));
		$('unassigned-list').append(row);
	  }
	  const pages=Math.max(1,Math.ceil(result.total/25));$('unassigned-pages').hidden=result.total===0;
	  $('unassigned-previous').disabled=unassignedState.page===1;$('unassigned-next').disabled=unassignedState.page>=pages;
	  $('unassigned-page-label').textContent=`${t('page')} ${unassignedState.page} ${t('of')} ${pages}`;
	}catch(error){if(current()){$('unassigned-status').textContent=t(errorStatus(error));await failure(error,epoch);}}
  }
  $('directory-panel').addEventListener('toggle',()=>{if($('directory-panel').open)void loadDirectory();});
  $('directory-search').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.locked)return;directoryState.query=$('directory-query').value.trim();directoryState.page=1;void loadDirectory();});
  onClick($('directory-previous'),()=>{if(!state.busy&&directoryState.page>1){directoryState.page--;void loadDirectory();}});
  onClick($('directory-next'),()=>{if(!state.busy&&directoryState.page*25<directoryState.total){directoryState.page++;void loadDirectory();}});
  onClick($('person-previous'),()=>{if(!state.busy&&directoryState.assetPage>1){directoryState.assetPage--;void loadPersonAssets();}});
  onClick($('person-next'),()=>{if(!state.busy&&directoryState.assetPage*25<directoryState.assetTotal){directoryState.assetPage++;void loadPersonAssets();}});
  $('tags-panel').addEventListener('toggle',()=>{if($('tags-panel').open)void loadTags();});
  $('family-tags-panel').addEventListener('toggle',()=>{if($('family-tags-panel').open)void loadFamilyTags();});
  $('family-tag-search').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.locked)return;familyTagState.query=$('family-tag-query').value.trim();familyTagState.page=1;familyTagState.tag=null;$('family-tag-assets').replaceChildren();$('family-tag-asset-pages').hidden=true;void loadFamilyTags();});
  onClick($('family-tag-previous'),()=>{if(!state.busy&&familyTagState.page>1){familyTagState.page--;void loadFamilyTags();}});
  onClick($('family-tag-next'),()=>{if(!state.busy&&familyTagState.page*25<familyTagState.total){familyTagState.page++;void loadFamilyTags();}});
  onClick($('family-tag-asset-previous'),()=>{if(!state.busy&&familyTagState.assetPage>1){familyTagState.assetPage--;void loadFamilyTagAssets();}});
  onClick($('family-tag-asset-next'),()=>{if(!state.busy&&familyTagState.assetPage*25<familyTagState.assetTotal){familyTagState.assetPage++;void loadFamilyTagAssets();}});
  $('duplicates-panel').addEventListener('toggle',()=>{if($('duplicates-panel').open)void loadDuplicates();});
  onClick($('duplicate-previous'),()=>{if(!state.busy&&duplicateState.page>1){duplicateState.page--;void loadDuplicates();}});
  onClick($('duplicate-next'),()=>{if(!state.busy&&duplicateState.page*25<duplicateState.total){duplicateState.page++;void loadDuplicates();}});
  $('tag-search').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.locked)return;tagState.query=$('tag-query').value.trim();tagState.page=1;void loadTags();});
  onClick($('tag-previous'),()=>{if(!state.busy&&tagState.page>1){tagState.page--;void loadTags();}});
  onClick($('tag-next'),()=>{if(!state.busy&&tagState.page*25<tagState.total){tagState.page++;void loadTags();}});
  $('discovery-panel').addEventListener('toggle',async()=>{
	if(!$('discovery-panel').open){resetVideoMoments();return;}
	if($('discovery-media').value==='video')void probeVideoMoments();
	const ready=await openDiscovery();
	if(ready&&discoveryState.active)void loadDiscovery();
  });
  $('discovery-form').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.locked||!abandonStory())return;void loadDiscovery(true);});
  $('discovery-media').addEventListener('change',()=>void probeVideoMoments());
  $('video-moments-form').addEventListener('submit',event=>void searchVideoMoments(event));
  onClick($('discovery-clear'),clearGalleryFilters);
  onClick($('discovery-facets-retry'),()=>{if(state.busy||state.locked)return;void openDiscovery().then(ready=>{if(ready&&discoveryState.active)void loadDiscovery();});});
  $('discovery-place-search').addEventListener('submit',event=>{
	event.preventDefault();if(state.busy||state.locked)return;
	const query=$('discovery-place-query').value.trim();
	if(new TextEncoder().encode(query).length>128){$('discovery-places-status').textContent=t('placeSearchTooLong');return;}
	discoveryState.placeQuery=query;discoveryState.placePage=1;void loadDiscoveryPlaces();
  });
  onClick($('discovery-place-previous'),()=>{if(!state.busy&&discoveryState.placePage>1){discoveryState.placePage--;void loadDiscoveryPlaces();}});
  onClick($('discovery-place-next'),()=>{if(!state.busy&&discoveryState.placePage*24<discoveryState.placeTotal){discoveryState.placePage++;void loadDiscoveryPlaces();}});
  $('people-panel').addEventListener('toggle',()=>{if($('people-panel').open){void loadPeople();if($('unassigned-section').open)void loadUnassignedFaces();}});
  $('people-search').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.locked)return;peopleState.query=$('people-query').value.trim();peopleState.page=1;void loadPeople();});
  $('people-named').addEventListener('change',()=>{if(state.busy||state.locked)return;peopleState.named=$('people-named').value;peopleState.page=1;void loadPeople();});
  onClick($('people-previous'),()=>{if(!state.busy&&peopleState.page>1){peopleState.page--;void loadPeople();}});
  onClick($('people-next'),()=>{if(!state.busy&&peopleState.page*25<peopleState.total){peopleState.page++;void loadPeople();}});
  $('unassigned-section').addEventListener('toggle',()=>{if($('unassigned-section').open)void loadUnassignedFaces();});
  onClick($('unassigned-previous'),()=>{if(!state.busy&&unassignedState.page>1){unassignedState.page--;void loadUnassignedFaces();}});
  onClick($('unassigned-next'),()=>{if(!state.busy&&unassignedState.page*25<unassignedState.total){unassignedState.page++;void loadUnassignedFaces();}});
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('photohouse-session'):null;
  if(channel)channel.onmessage=()=>{readerBookmark.clear();if(!state.locked&&!state.busy){suspendDraft();if(document.hidden)invalidate();else void restoreWithDraft();}};
  $('auth-form').addEventListener('submit',event=>{void signIn(event);});
  onClick($('login-tab'),()=>setMode('login'));
  onClick($('register-tab'),()=>setMode('register'));
  // Native validation can block submit entirely; mirror its first error near the button.
  $('auth-form').addEventListener('invalid',event=>{
	if(event.target!==$('auth-form').querySelector(':invalid'))return;
	const key={phone:'invalidPhone',password:state.mode==='register'?'invalidPassword':'enterPassword',name:'invalidName',code:'invalidCode'}[event.target.id];
	if(key)status(key);
  },true);
  // Suggest one supported question under the latest private reply. A hint
  // only drafts a command. Never derive a person, date or count from prose.
  function nextQuestion(s){
	const turn=s?.currentResult,root=$jude('results'),last=jude.turnTrail.at(-1);
	if(!s?.storySelectionReady||assistantStoryTarget||s.resultPageActive||s.scenePageActive||
		!last?.threadId||last.threadId!==s.activeThread?.thread_id||last.revision!==s.revision||
		root.__assistantRenderedOwner!=='private'||root.__assistantRenderedTurn!==turn||
		!assistantBindingCurrent(jude.binding)||turn?.kind!=='results'||![2,3].includes(turn.version))return;
	const zh=state.language==='zh',items=turn.items;
	const subject=jude.turnTrail.findLast(item=>!item.aside);
	if(!turn.total&&subject?.back)return zh?'回到上次有结果的搜索':'Back to the last matches';
	if(s.storySelection.length>=2&&canReviewAssistantPicks(s)&&assistantStoryNotice!=='assistantStoryReviewHint')
	  return zh?'把已选画面编成故事':'Make a story from my picks';
	if(!items.length||assistantDateFollowup(s))return;
	const range=turn.filters?.date;
	if(turn.filters?.locations?.length===1&&range?.from&&range.to&&range.from>'0001-12-31'&&
		![range.from,range.to].some(day=>day.endsWith('-02-29'))&&(!s.storySelection.length||s.keepPicks)){
	  const ask=zh?'同一个地方，往前一年呢？':'Same place, a year earlier?';
	  if(subject?.question!==ask)return ask;
	}
	if(items.filter(i=>i.kind==='video'&&i.duration_sec>0).length>1){
	  const topic=window.PhotoHousePrivateAssistant.videoQuestion(subject?.question);
	  if(topic==='total')return;
	  return topic==='compare'?(zh?'看完这些视频要多久？':'How long to watch all these videos?'):
		(zh?'哪段视频最长？':'Which video is the longest?');
	}
	const dates=window.PhotoHousePrivateAssistant.selectionDates(items.filter(i=>i.kind==='image'));
	if(dates?.first&&(dates.last!==dates.first||turn.has_more&&(!range||range.from!==range.to))){
	  const question=zh?'哪天拍的照片最多？':'Which day had the most photos?';
	  if(subject?.question===question&&(!s.storySelection.length||s.keepPicks))
		return zh?'只看照片最多的那一天':'Only the day with the most photos';
	  return question;
	}
  }
  function syncNextQuestion(s,busy){
	const row=$jude('turn-trail-list').lastElementChild;
	const text=!busy&&$jude('workspace-dialog').open&&nextQuestion(s);
	let button=$jude('next-question');
	if(!text||row?.dataset.assistantTurnId!==String(jude.turnTrail.at(-1)?.id)||
		text===jude.turnTrail.at(-1)?.question){
	  button?.remove();return;
	}
	if(!button){
	  button=el('button');button.type='button';button.id='assistant-next-question';button.className='quiet';
	  onClick(button,()=>{
		const previous=button.textContent;
		syncJude();
		if(button.isConnected&&button.textContent===previous)fillAssistantSearchDraft(previous,'assistantFollowupDraftReady');
	  });
	  row.insertBefore(button,row.querySelector(':scope > .assistant-result-block'));
	}
	if(button.textContent!==text)button.textContent=text;
  }
  function syncAssistantPrompts(snapshot,blocked){
	const box=$jude('prompts');
	const busy=blocked||document.hidden||snapshot?.locked||suspendedQuestion||localeAssistantResumeOwner||
	  jude.voicePendingText!==null||$jude('text').value||snapshot?.draft;
	syncNextQuestion(snapshot,busy);
	const latest=!busy&&assistantStripExchange(snapshot);
	const initial=!busy&&!jude.turnTrail.length&&!snapshot?.activeThread?.revision&&!snapshot?.currentResult;
	const results=$jude('results'),turn=latest&&results.__assistantRenderedTurn;
	const first=turn?.items?.[0];
	const card=first&&results.querySelector('.assistant-result');
	const openable=card&&!card.hidden&&card.dataset.assetId===String(first.id)&&
	  !!card.querySelector('.assistant-thumbnail-open:enabled:not([hidden])');
	const refine=first&&[2,3].includes(turn.version)&&turn.context;
	$jude('plan-prompt').hidden=!(refine&&latest.threadId&&turn.kind==='results'&&!assistantStoryTarget&&
	  !snapshot.resultPageActive&&snapshot.storySelectionReady&&snapshot.storySelection.length<24);
	const selected=turn?.filters?.media?.length===1?turn.filters.media[0]:null;
	const labels={
	  photos:initial?'assistantFindPhotos':refine&&selected!=='image'&&'assistantRefinePhotos',
	  videos:initial?'assistantFindVideos':refine&&selected!=='video'&&'assistantRefineVideos',
	  uploads:initial&&snapshot?.capabilities?.available&&!assistantStoryTarget&&!$('my-uploads-open').hidden&&
		window.PhotoHousePrivateAssistant?.uploadOverviewIntent&&'myUploads',
	  open:openable&&'assistantOpenFirst',
	};
	box.toggleAttribute('hidden',!Object.values(labels).some(Boolean));
	for(const button of box.querySelectorAll('button')){
	  const key=labels[button.dataset.assistantPrompt];
	  button.toggleAttribute('hidden',!key);
	  if(key&&button.dataset.i18n!==key){
		button.dataset.i18n=key;button.textContent=t(key);
	  }
	}
  }
  let assistantWorkspaceReturnFocus=null,assistantWorkspaceReturnScroll=null,assistantWorkspaceReturnUrl=null,assistantWorkspaceReturnHistory=null;
  let assistantWorkspaceVisit=0,inlineAssistantVisit=0;
  function focusAssistantWorkspace(){
	const snapshot=chat?.state(),needsConversation=snapshot?.capabilities?.available===true&&snapshot?.capabilities?.threads===true&&!snapshot.activeThread;
	const initialFocus=$jude('scene').open&&!$jude('scene').hidden?($jude('scene-text').disabled?$jude('scene-back'):$jude('scene-text')):needsConversation?$jude('private-new'):$jude('form').hidden?$jude('private-management-toggle'):$jude('workspace-footer').hidden?(!$jude('voice-pause').hidden?$jude('voice-pause'):$jude('voice-resume')):$jude('text');
	initialFocus.focus({preventScroll:true});
  }
  function openAssistantWorkspace(trigger,{setHash=false}={}){
	const dialog=$jude('workspace-dialog'),panel=$jude('panel');
	if(state.locked||$('library').hidden||dialog.open||!panel)return;
	assistantWorkspaceVisit++;
	assistantWorkspaceReturnFocus=trigger||document.activeElement;
	assistantWorkspaceReturnScroll={x:window.scrollX,y:window.scrollY};
	assistantWorkspaceReturnUrl=location.href;assistantWorkspaceReturnHistory=history.state;
	$jude('workspace-library').textContent=state.library?libraryTitle(state.library):'';
	panel.open=true;$jude('workspace-content').append(panel);
	$jude('workspace-voice').append($jude('voice-session'));
	$jude('workspace-footer').append($jude('form'));
	dialog.showModal();placeAssistantResults();syncJude();
	if(setHash)history.replaceState(history.state,'','#assistant-panel');
	// A loading button can become disabled and lose keyboard focus.
	if(assistantRestoreGate||assistantNeedsRestore){
	  $jude('workspace-content').focus({preventScroll:true});
	  assistantPendingFocus={element:document.activeElement,revision:assistantFocusRevision};
	}else focusAssistantWorkspace();
	restoreAssistantIfNeeded();
  }
  function closeAssistantWorkspace({restoreFocus=true,restoreScroll=true,restoreLocation=true,stopVoice=true,preserveFrameSearch=false}={}){
	const dialog=$jude('workspace-dialog');
	clearPersonalReview();
	chat?.dismissSuggestions();
	closeAssistantPageJump();
	dismissPlan();
	if(assistantStoryHandoff?.asAlbum||assistantStoryHandoff?.offer){assistantStorySerial++;assistantStoryHandoff=null;}
	assistantPendingFocus=null;
	const frameSearch=assistantStoryTarget;
	if(frameSearch&&!preserveFrameSearch){assistantStoryTarget=null;clearAssistantStorySelection({keepResult:true});}
	if(!dialog?.open){if(frameSearch&&!preserveFrameSearch)renderAssistantStoryControls();return;}
	if(stopVoice){if(jude.voiceSession.phase!=='idle')endAssistantVoice();stopAssistantSpeech();}
	const panel=$jude('panel'),placeholder=$jude('panel-placeholder'),form=$jude('form'),formPlaceholder=$jude('form-placeholder'),voice=$jude('voice-session'),voicePlaceholder=$jude('voice-session-placeholder');
	if(voicePlaceholder?.parentNode)voicePlaceholder.before(voice);
	if(formPlaceholder?.parentNode)formPlaceholder.before(form);
	if(placeholder?.parentNode)placeholder.before(panel);
	dialog.close();
	resetPickOrder();
	placeAssistantResults();
	assistantWorkspaceVisit++;
	const focus=assistantWorkspaceReturnFocus,scroll=assistantWorkspaceReturnScroll,url=assistantWorkspaceReturnUrl,historyState=assistantWorkspaceReturnHistory;
	assistantWorkspaceReturnFocus=null;assistantWorkspaceReturnScroll=null;assistantWorkspaceReturnUrl=null;assistantWorkspaceReturnHistory=null;
	if(restoreLocation&&url&&location.href!==url)history.replaceState(historyState,'',url);
	if(restoreScroll&&scroll)requestAnimationFrame(()=>window.scrollTo(scroll.x,scroll.y));
	if(restoreFocus){
	  const preferred=focus?.isConnected&&!focus.closest('[hidden]')&&!focus.disabled?focus:null;
	  const frameTarget=!!frameSearch&&$('story-workspace')?.open;
	  const target=preferred||(frameTarget?$('story-selection-count'):$('memory-assistant'));
	  target?.focus?.({preventScroll:true});
	}
	if(frameSearch&&!preserveFrameSearch)renderAssistantStoryControls();else syncAssistantStoryModeLabels();
  }
  const memoryScope=()=>{const membership=state.profile?.memberships?.find(item=>item.library_id===state.library&&item.available===true),revision=membership?.revision;return {account:state.profile?.account_id,library:state.library,membership_revision:Number.isSafeInteger(revision)&&revision>0?revision:null,language:state.language,locked:state.locked};};
  const communityRequest=(path,options={})=>{
	if(!/^\/(?:memory-community\/v1\/|memory-stories(?:\/|\?|$))/.test(path))throw new Error('Invalid memory route');
	const [base,query]=path.split('?');
	return request(libraryPath(base,Object.fromEntries(new URLSearchParams(query||''))),
	  {...options,extraHeaders:options.headers,epoch:state.generation});
  };
  function initializeStoryWorkspace(){
	memoryCommunity=window.PhotoHouseMemoryCommunity({scope:memoryScope,request:communityRequest,
	  mediaURL:id=>safeMediaURL(id,'thumbnail'),capture:memoryCommunityCapture,
	  voiceCapabilities:()=>request(`/assistant/v1/capabilities?${new URLSearchParams({library_id:state.library||''})}`,{epoch:state.generation}),
	  transcribe:(file,{signal}={})=>request('/assistant/v1/transcribe',{method:'POST',rawBody:file,signal,
		extraHeaders:{'Content-Type':'audio/wav','X-PhotoHouse-Library-Id':state.library,'X-PhotoHouse-Request-Id':crypto.randomUUID()}}),
	  onError:error=>{void failure(error,state.generation);},
	  mountReplySpeech:(...args)=>storyWorkspace?.mountReplySpeech?.(...args)??(()=>{}),
	  onProposal:proposal=>{void storyWorkspace?.acceptProposal(proposal);},
	  onOpenStory:value=>{if(typeof value==='string')void storyWorkspace?.reopen(value);else storyWorkspace?.openBook(value);},
	  onOpenBookStory:context=>storyWorkspace?.openBookStory(context)??false});
	storyWorkspace=window.PhotoHouseStoryWorkspace({readerBookmark,onStoryAccess:uploadStory.access,scope:()=>({account:state.profile?.account_id,library:state.library,generation:state.generation,language:state.language,locked:state.locked}),
	  sourceAccessCheck:async owner=>{const epoch=state.generation;try{const profile=await request('/auth/session',{epoch});if(stale(epoch)||state.profile?.account_id!==owner.account||state.library!==owner.library)return null;if(typeof profile?.account_id!=='string'||!Array.isArray(profile.memberships))return null;return profile.account_id===owner.account&&profile.memberships.some(member=>member.library_id===owner.library&&member.available===true);}catch(error){if(error.status===401)throw error;return null;}},
	  community:memoryCommunity,
	  capture:annotationCapture,
	  voiceCapabilities:({signal}={})=>request(`/assistant/v1/capabilities?${new URLSearchParams({library_id:state.library||''})}`,{epoch:state.generation,signal}),
	  transcribe:(file,{signal}={})=>request('/assistant/v1/transcribe',{method:'POST',rawBody:file,signal,
		extraHeaders:{'Content-Type':'audio/wav','X-PhotoHouse-Library-Id':state.library,'X-PhotoHouse-Request-Id':crypto.randomUUID()}}),
	  canCapture:canReserveRecording,
	  reserveCapture:reserveRecording,
	  claimCapture:claimRecording,
	  releaseCapture:releaseRecording,
	  stopAudioForCapture:()=>{stopAssistantSpeech();memoryCommunity?.stopPlayback?.();window.dispatchEvent(new CustomEvent('photohouse-memory-audio-start'));},
	  request:body=>request(libraryPath('/story-workspace/preview'),{method:'POST',body,epoch:state.generation}),
	  openFrameSearch:openAssistantFrameSearch,
	  relatedRequest:(body,media='all')=>request(libraryPath('/story-workspace/related-media',media==='all'?{}:{media}),{method:'POST',body,epoch:state.generation}),
	  openRelatedAsset:(item,relatedPreview)=>{void openAsset(item,{sequence:relatedPreview.items,origin:'page',relatedPreview});},
	  draftRequest:(path,{library=state.library,account=state.profile?.account_id,...options}={})=>{
		if(!['/story-workspace/drafts/capabilities','/story-workspace/drafts/prepare','/story-workspace/drafts/cancel'].includes(path))throw new Error('Invalid draft route');
		if(account!==state.profile?.account_id||!account||!library||(path!=='/story-workspace/drafts/cancel'&&library!==state.library))throw new DOMException('Stale draft scope','AbortError');
		return request(path+'?'+new URLSearchParams({library}),{...options,epoch:state.generation});},
	  titleRequest:(path,options={})=>{
		if(!['/story-workspace/title-capabilities','/story-workspace/title-suggestions'].includes(path))throw new Error('Invalid title route');
		return request(libraryPath(path),{...options,epoch:state.generation});},
	  mediaURL:(id,variant)=>safeMediaURL(id,'thumbnail',variant==='preview'?{size:'1024'}:{}),
	  openAsset:item=>{void openAsset(item);},onError:error=>{void failure(error,state.generation);},openAssistant:title=>{if(typeof title==='string'&&title){$jude('text').value=(state.language==='en'?'find photos ':'找照片 ')+title;jude.context=null;}openAssistantWorkspace(title?.currentTarget||document.activeElement);},
	  savedRequest:(path,options={})=>{const [base,query]=path.split('?');return request(libraryPath(base,Object.fromEntries(new URLSearchParams(query||''))),{...options,epoch:state.generation});}});
  }
  async function loadStoryWorkspace(epoch){
	if(stale(epoch)||state.locked||!state.library)return null;
	if(storyWorkspace)return storyWorkspace;
	$('saved-memory-status').textContent=t('storyPanelLoading');
	try{
	  await Promise.all(['memory-community','story-draft-store','story-workspace'].map(loadPanelScript));
	  if(stale(epoch)||state.locked)return null;
	  if(!storyWorkspace){
		initializeStoryWorkspace();
		storyWorkspace.setItems(galleryItems);
	  }
	  return storyWorkspace;
	}catch{
	  if(!stale(epoch)&&!state.locked)$('saved-memory-status').textContent=t('storyPanelLoadFailed');
	  return null;
	}
  }
  onClick($('saved-memory-refresh'),()=>{
	if(!storyWorkspace)void loadStoryWorkspace(state.generation);
  });
  async function loadMemoryGroupControls(epoch){
	if(!memoryGroups){
	  await loadPanelScript('memory-groups');
	  if(stale(epoch)||state.locked)return null;
	  memoryGroups??=window.PhotoHouseMemoryGroups.create({
		scope:()=>({account:state.profile?.account_id,library:state.library,language:state.language,
		  epoch:state.generation,locked:state.locked}),
		onStory:async({assets,theme},groupCurrent)=>{
		  const epoch=state.generation;
		  const workspace=await loadStoryWorkspace(epoch);
		  if(!workspace||!groupCurrent()||stale(epoch)||storyState.busy||
			  storyState.dirty&&!window.confirm(t('unsavedStory'))||!memoryGroups.canLeave())return false;
		  if(workspace.fromMemoryGroup(assets,theme)!==true)return false;
		  closeViewer();return true;
		},
		api:async(path,{query,...options}={})=>{try{return await request(libraryPath(path,query),options);}
		  catch(error){if(error.status===401||error.status===403)await failure(error,options.epoch);throw error;}}});
	}
	return memoryGroups;
  }
  async function mountViewerMemoryGroups(asset,current){
	try{
	  const groups=await loadMemoryGroupControls(state.generation);
	  if(groups&&current()){
		const container=$('memory-groups');
		if(container.firstChild?.dataset.memoryGroupsRetry==='true')container.replaceChildren();
		groups.mount(container,asset,storyState.notes,galleryItems.slice(0,100));
	  }
	}catch{
	  if(current()){
		const retry=storyButton('memoryGroupsRetry',()=>void mountViewerMemoryGroups(asset,current));
		retry.dataset.memoryGroupsRetry='true';
		$('memory-groups').replaceChildren(retry);
	  }
	}
  }
  async function showRecentMemoryGroups(){
	const panel=$('recent-memory-groups');
	const epoch=state.generation,library=state.library;
	const current=()=>panel.open&&library===state.library&&!stale(epoch)&&!state.locked&&Boolean(library);
	if(!current())return;
	const refresh=$('recent-groups-refresh');
	$('recent-groups-status').textContent=t('loading');
	refresh.disabled=true;
	try{
	  const groups=await loadMemoryGroupControls(epoch);
	  if(!current()||!groups)return;
	  await groups.showRecent(panel,items=>{
		if(current()&&!state.busy&&abandonStory())
		  void openAsset(items[0],{sequence:items,origin:'memoryGroup'});
	  });
	}catch{
	  if(current()){
		$('recent-groups-status').textContent=t('memoryGroupsRetry');
		refresh.hidden=false;refresh.disabled=false;
	  }
	}
  }
  $('recent-memory-groups').addEventListener('toggle',event=>{
	if(event.currentTarget.open)void showRecentMemoryGroups();
  });
  onClick($('recent-groups-refresh'),()=>void showRecentMemoryGroups());
  $('anniversary-shelf').addEventListener('toggle',event=>{
	if(event.currentTarget.open)void loadAnniversaries();
	else clearAnniversaries();
  });
  onClick($('anniversary-previous'),()=>void loadAnniversaries(anniversaries.page-1));
  onClick($('anniversary-next'),()=>void loadAnniversaries(anniversaries.page+1));
  onClick($jude('prompts'),event=>{
	const button=event.target.closest('button[data-assistant-prompt]');
	if(!button||button.hidden||event.currentTarget.hidden)return;
	const key=button.dataset.i18n;
	syncJude();
	if(button.hidden||event.currentTarget.hidden||key!==button.dataset.i18n)return;
	fillAssistantSearchDraft(assistantSuggestionText(key),'assistantFollowupDraftReady');
  });
  const memoryNavigation=$('memory-navigation'),memoryLinks=[...memoryNavigation.querySelectorAll('a')];
  onClick($jude('workspace-close'),()=>closeAssistantWorkspace());
  // Revealing a recovery receipt opens the inline panel programmatically.
  onClick($jude('panel').querySelector(':scope > summary'),()=>{
	if(!$jude('panel').open)restoreAssistantIfNeeded();
	else if(!$jude('workspace-dialog').open)inlineAssistantVisit++;
  });
  $jude('panel').addEventListener('toggle',()=>{
	if($jude('panel').open||$jude('workspace-dialog').open)return;
	// A closed disclosure cannot host live microphone controls. Invalidate
	// permission callbacks too, so re-opening never resumes listening by itself.
	stopHiddenAssistantCapture();
  });
  function stopHiddenAssistantCapture(){
	if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	else if(jude.capture||jude.captureStarting)void finishAssistantCapture(false);
  }
  // A modal on top of the gallery makes the microphone controls unreachable.
  document.addEventListener('focusin',event=>{
	const dialog=event.target.closest?.('dialog[open]');
	if(dialog&&dialog!==$jude('workspace-dialog'))stopHiddenAssistantCapture();
  },true);
  onClick($jude('workspace-lock'),()=>{void signOut();});
  $jude('workspace-dialog').addEventListener('cancel',event=>{event.preventDefault();closeAssistantWorkspace();});
  let memoryNavigationFrame=0;
  const visibleMemoryTargets=()=>memoryLinks.filter(link=>!link.hidden).map(link=>({link,target:$(link.hash.slice(1))})).filter(item=>item.target&&!item.target.hidden&&item.target.getClientRects().length);
  const updateMemoryNavigation=()=>{
	memoryNavigationFrame=0;$('memory-books-link').hidden=$('memory-books').hidden;
	document.documentElement.style.setProperty('--memory-navigation-offset',`${memoryNavigation.getBoundingClientRect().height+24}px`);
	for(const link of memoryLinks)link.removeAttribute('aria-current');
	if($('library').hidden||state.locked)return;
	const targets=visibleMemoryTargets().sort((a,b)=>a.target.getBoundingClientRect().top-b.target.getBoundingClientRect().top);
	// Scroll-margin offsets can land fractional-pixel headings just below the
	// sticky-nav edge; include a pixel of layout rounding in the active marker.
	const edge=memoryNavigation.getBoundingClientRect().bottom+25;
	const preceding=targets.filter(item=>item.target.getBoundingClientRect().top<=edge);
	const active=preceding.at(-1)||targets[0];active?.link.setAttribute('aria-current','location');
  };
  const scheduleMemoryNavigation=()=>{if(!memoryNavigationFrame)memoryNavigationFrame=requestAnimationFrame(updateMemoryNavigation);};
  window.addEventListener('scroll',scheduleMemoryNavigation,{passive:true});window.addEventListener('resize',scheduleMemoryNavigation);
  const memoryNavigationObserver=new MutationObserver(scheduleMemoryNavigation);
  for(const target of [$('library'),$('memory-books')])memoryNavigationObserver.observe(target,{attributes:true,attributeFilter:['hidden']});
  for(const link of memoryLinks)onClick(link,event=>{
	event.preventDefault();if(state.locked||$('library').hidden||link.hidden)return;
	const target=$(link.hash.slice(1));if(!target||target.hidden)return;
	if(target.id==='assistant-panel'){openAssistantWorkspace(link,{setHash:true});return;}
	if(target.id==='saved-memory-panel'&&!storyWorkspace)void loadStoryWorkspace(state.generation);
	if(target.id==='albums-panel'){target.open=true;void loadAlbums();}
	const focusTarget=target.querySelector('summary,h2,h3')||target;
	if(!focusTarget.hasAttribute('tabindex')&&!focusTarget.matches('input,textarea,button,a,summary'))focusTarget.tabIndex=-1;
	document.documentElement.style.setProperty('--memory-navigation-offset',`${memoryNavigation.getBoundingClientRect().height+24}px`);
	history.replaceState(history.state,'',link.hash);target.scrollIntoView({block:'start'});focusTarget.focus({preventScroll:true});scheduleMemoryNavigation();
  });
  scheduleMemoryNavigation();
  onClick($('auth-sign-out-session'),endBrowserSession);
  onClick($('logout'),()=>{void signOut();});
  onClick($('refresh'),()=>{if(!acceptingInvitation&&!state.locked&&abandonStory()){state.page=1;discoveryState.page=1;void restore();}});
  onClick($('photo-stack-toggle'),()=>{
	if(!photoStackState.supported||!photoStackState.groups.length||!photoStackState.isCurrent?.())return;
	photoStackState.mode=photoStackState.mode==='stacked'?'all':'stacked';
	rerenderPhotoStacks('#photo-stack-toggle');
  });
  onClick($('photo-stack-reset'),()=>void resetLibraryPhotoStackChoices());
  function selectLibrary(library){
	readerBookmark.clear();
	familyWelcome=null;
	clearPeopleReview({hide:true});clearAssistantRecoveryPointer();writeAssistantStoryResume(null);
	clearDiscoveryMode({clearInputs:true,clearBinding:true});
	jude.transcribe=false;jude.speech=false;resetAssistant();$jude('form').hidden=true;jude.binding=null;
	storyState.search=null;storyState.suspended=null;$('search-text').value='';
	peopleState.page=1;peopleState.query='';$('people-query').value='';
	familyTagState.page=1;familyTagState.query='';familyTagState.tag=null;familyTagState.assetPage=1;$('family-tag-query').value='';$('family-tag-assets').replaceChildren();$('family-tag-asset-pages').hidden=true;
	state.library=library;state.page=1;state.memberPage=1;uploadState.page=1;
  }
  $('library-select').addEventListener('change',()=>{
	if(state.locked||acceptingInvitation||!abandonStory()){$('library-select').value=state.library||'';return;}
	selectLibrary($('library-select').value);
	renderInvitation();
	void restore();
  });
  onClick($('previous'),()=>{if(!state.busy&&state.page>1&&abandonStory()){state.page--;void loadGallery();}});
  onClick($('next'),()=>{if(!state.busy&&state.page*photoStackState.pageSize<state.total&&abandonStory()){state.page++;void loadGallery();}});
  $('page-jump').addEventListener('submit',event=>{
	event.preventDefault();
	if(state.locked||!abandonStory())return;
	const pages=Math.max(1,Math.ceil(state.total/photoStackState.pageSize)),value=Number($('page-input').value);
	if(!Number.isInteger(value)||value<1||value>pages){status('pageRange');return;}
	if(value===state.page){status('');return;}
	state.page=value;void loadGallery();
  });
  $('members-panel').addEventListener('toggle',()=>{if($('members-panel').open)void loadMembers();});
  onClick($('member-previous'),()=>{if(state.memberPage>1){state.memberPage--;void loadMembers();}});
  onClick($('member-next'),()=>{if(state.memberPage*25<state.memberTotal){state.memberPage++;void loadMembers();}});
  onClick($('my-uploads-open'),()=>{if(state.locked||state.busy)return;$('my-uploads-panel').open=true;$('my-uploads-panel').scrollIntoView({block:'start'});});
  $('my-uploads-panel').addEventListener('toggle',()=>{
	uploadScreen.render();
	if($('my-uploads-panel').open){void webUploadHint();void loadMyUploads();}else clearMyUploads();
  });
  $('web-upload-file').addEventListener('change',event=>selectWebMedia(event.target));
  $('my-uploads-filenames').addEventListener('change',renderReceiptNames);
  $('web-upload-folder').addEventListener('change',event=>selectWebMedia(event.target));
  onClick($('web-upload-clear'),()=>removeWebUploadSelection());
  onClick($('web-upload-dismiss'),()=>{
	webUploadState.skipped=null;
	renderUploadIssues();
	const target=['web-upload-file','web-upload-pause','web-upload-send'].map($)
	  .find(node=>!node.hidden&&!node.disabled);
	target?.focus();
  });
  $('web-upload-upload').addEventListener('submit',event=>{event.preventDefault();void runWebUpload();});
  onClick($('web-upload-rejoin'),()=>void runWebUpload('rejoin'));
  onClick($('web-upload-pause'),()=>{
	const operation=webUploadState.operation;
	if(!operation||operation.cancel||!$('my-uploads-panel').open)return;
	operation.controller.abort();
	renderWebUpload();
  });
  onClick($('web-upload-skip'),()=>void runWebUpload('skip'));
  onClick($('web-upload-cancel'),()=>void runWebUpload('cancel'));
  onClick($('my-uploads-refresh'),()=>{if(!myUploadsState.busy){myUploadsState.page=1;void loadMyUploads();void uploadUpdates.refresh();}});
  onClick($('my-uploads-previous'),()=>{if(!myUploadsState.busy&&myUploadsState.page>1){myUploadsState.page--;void loadMyUploads();}});
  onClick($('my-uploads-next'),()=>{if(!myUploadsState.busy&&myUploadsState.page*10<myUploadsState.total){myUploadsState.page++;void loadMyUploads();}});
  onClick($('uploads-open'),()=>{if(state.locked||state.busy)return;$('uploads-panel').open=true;$('uploads-panel').scrollIntoView({block:'start'});$('uploads-panel').querySelector('summary').focus();});
  $('uploads-panel').addEventListener('toggle',()=>{if($('uploads-panel').open)void loadUploads();else {uploadState.load++;uploadReview.reset();clearAutomaticPhotoProgress();stoppedVideos.clear();}});
  $('automatic-photo-progress').addEventListener('toggle',()=>{if($('automatic-photo-progress').open)void loadAutomaticPhotoProgress();});
  onClick($('automatic-photo-refresh'),()=>void loadAutomaticPhotoProgress());
  onClick($('uploads-refresh'),()=>{if(!state.busy&&!state.locked){uploadState.page=1;void loadUploads();}});
  onClick($('uploads-previous'),()=>{if(!state.busy&&uploadState.page>1){uploadState.page--;void loadUploads();}});
  onClick($('uploads-next'),()=>{if(!state.busy&&uploadState.page*10<uploadState.total){uploadState.page++;void loadUploads();}});
  $('tag-review-panel').addEventListener('toggle',()=>{if($('tag-review-panel').open)void loadProposedTags();else clearProposedTags();});
  onClick($('tag-review-refresh'),()=>{if(!tagReviewState.busy){tagReviewState.page=1;void loadProposedTags();}});
  onClick($('tag-review-previous'),()=>{if(!tagReviewState.busy&&tagReviewState.page>1){tagReviewState.page--;void loadProposedTags();}});
  onClick($('tag-review-next'),()=>{if(!tagReviewState.busy&&tagReviewState.page*10<tagReviewState.total){tagReviewState.page++;void loadProposedTags();}});
  onClick($('close-viewer'),closeViewerFromUI);
  onClick($('viewer-ask-date'),()=>closeViewerFromUI({askDate:true}));
  onClick($('viewer-story-pick'),()=>{
	const item=storyState.asset;
	if(assistantFrameSearchItemCurrent(sequenceState.frameSearch,item))toggleAssistantStoryItem(item.id);
  });
  onClick($('view-previous'),()=>void movePhoto(-1));onClick($('view-next'),()=>void movePhoto(1));
  onClick($('view-full-previous'),()=>void movePhoto(-1));
  onClick($('view-full-next'),()=>void movePhoto(1));
  onClick($('view-full-exit'),()=>exitPhotoPresentation());
  onClick($('view-play'),()=>{if(sequenceState.playing){stopSlideshow();return;}if(state.busy||storyState.busy||storyState.dirty||!$('story-form').hidden||$('face-panel').open){$('view-quality').textContent=t('viewQuality')+' '+t('viewEditing');return;}sequenceState.playing=true;updateSequence();scheduleSlideshow();});
  $('view-interval').addEventListener('change',scheduleSlideshow);
  onClick($('viewer-filmstrip'),event=>{
	const button=event.target.closest('[data-viewer-index]');
	if(!button||state.locked||sequenceState.busy)return;
	const index=Number(button.dataset.viewerIndex);
	if(!Number.isInteger(index)||index===sequenceState.index)return;
	if(!canLeaveViewer())return;
	stopSlideshow();
	const {items,origin,frameSearch,relatedPreview}=sequenceState;
	if(index<0||index>=items.length)return;
	void openAsset(items[index],{sequence:items,origin,advance:true,frameSearch,relatedPreview});
  });
  for(const mode of ['fit','width','height','actual'])onClick($('view-'+mode),()=>fitPhoto(mode));
  onClick($('view-in'),()=>zoomPhoto(1.25));onClick($('view-out'),()=>zoomPhoto(0.8));
  onClick($('view-fullscreen'),enterPhotoPresentation);
  onClick($('view-video-fullscreen'),()=>void fullscreenVideo());
  document.addEventListener('fullscreenchange',()=>{
	const frame=$('photo-viewer'),full=document.fullscreenElement;
	const presentation=photoState.presentation;
	if(full===frame){
	  if(!presentation||!$('viewer').open||frame.hidden){
		void document.exitFullscreen().catch(()=>{});
		return;
	  }
	  presentation.native=true;
	  fitPhoto('fit');
	}else if(presentation?.native&&!frame.contains(full)){
	  exitPhotoPresentation();
	}
  });
  const photoStage=$('viewer-media');
  new ResizeObserver(()=>{if(photoState.image)fitPhoto();}).observe(photoStage);
  photoStage.addEventListener('wheel',event=>{if(!photoState.image?.naturalWidth)return;event.preventDefault();const box=photoStage.getBoundingClientRect();const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?photoStage.clientHeight:1);zoomPhoto(Math.exp(-Math.max(-200,Math.min(200,delta))*0.003),{x:event.clientX-box.left,y:event.clientY-box.top});},{passive:false});
  function photoPinchGeometry(box){
	const [first,second]=photoState.pointers.values();
	return {
	  distance:Math.max(1,Math.hypot(first.x-second.x,first.y-second.y)),
	  midpoint:{x:(first.x+second.x)/2-box.left,y:(first.y+second.y)/2-box.top}
	};
  }
  photoStage.addEventListener('pointerdown',event=>{
	const pointers=photoState.pointers;
	if(event.button!==0||!photoState.image?.naturalWidth||pointers.has(event.pointerId)||pointers.size>=2)return;
	if(pointers.size&&(event.pointerType!=='touch'||pointers.values().next().value.type!=='touch'))return;
	event.preventDefault();
	if(!pointers.size)photoStage.focus({preventScroll:true});
	photoStage.setPointerCapture(event.pointerId);
	pointers.set(event.pointerId,{x:event.clientX,y:event.clientY,type:event.pointerType});
	photoStage.classList.add('dragging');
  });
  photoStage.addEventListener('pointermove',event=>{
	const pointers=photoState.pointers,previous=pointers.get(event.pointerId);
	if(!previous)return;
	if(pointers.size===1){
	  photoStage.scrollLeft+=previous.x-event.clientX;
	  photoStage.scrollTop+=previous.y-event.clientY;
	  previous.x=event.clientX;
	  previous.y=event.clientY;
	  return;
	}
	const box=photoStage.getBoundingClientRect(),before=photoPinchGeometry(box);
	previous.x=event.clientX;
	previous.y=event.clientY;
	const after=photoPinchGeometry(box);
	photoState.mode='custom';
	drawPhoto(photoState.scale*after.distance/before.distance,before.midpoint,after.midpoint);
  });
  function endPhotoPointer(event){
	if(!photoState.pointers.delete(event.pointerId))return;
	if(photoStage.hasPointerCapture(event.pointerId))photoStage.releasePointerCapture(event.pointerId);
	if(!photoState.pointers.size)photoStage.classList.remove('dragging');
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'])photoStage.addEventListener(event,endPhotoPointer);
  photoStage.addEventListener('keydown',event=>{if(!photoState.image?.naturalWidth||event.ctrlKey||event.metaKey||event.altKey)return;const actions={'+':()=>zoomPhoto(1.25),'=':()=>zoomPhoto(1.25),'-':()=>zoomPhoto(0.8),'0':()=>fitPhoto('fit'),'1':()=>fitPhoto('actual'),ArrowLeft:()=>{photoStage.scrollLeft-=60;},ArrowRight:()=>{photoStage.scrollLeft+=60;},ArrowUp:()=>{photoStage.scrollTop-=60;},ArrowDown:()=>{photoStage.scrollTop+=60;}};if(actions[event.key]){event.preventDefault();actions[event.key]();}});
  $('viewer').addEventListener('cancel',event=>{
	event.preventDefault();
	const video=$('viewer-media').querySelector('video');
	if(video&&document.fullscreenElement===video)exitVideoFullscreen(video);
	else if(photoState.presentation)exitPhotoPresentation();
	else closeViewerFromUI();
  });
  onClick($('story-add'),()=>editStory());
  $('story-form').addEventListener('input',()=>{storyState.dirty=true;});
  $('story-form').addEventListener('submit',event=>{void saveStory(event);});
  onClick($('story-cancel'),()=>{if(abandonStory()){resetStoryEditor();storyStatus('');}});
  onClick($('story-more'),()=>{void loadStories(true);});
  onClick($('viewer-annotations-more'),()=>{if(!$('viewer-annotations-more').disabled)void loadViewerAnnotations(true);});
  onClick($('story-compare'),()=>{void compareStory();});
  $('story-search').addEventListener('submit',event=>{event.preventDefault();if(state.locked||!abandonStory())return;clearDiscoveryMode();const text=$('search-text').value.trim();storyState.search=text?{text,source:$('search-source').value}:null;state.page=1;void loadGallery();});
  async function privateWorkspaceRequest(path,options){
	const epoch=state.generation,controller=new AbortController(),upstream=options.signal;
	const abort=()=>controller.abort();if(upstream?.aborted)abort();else upstream?.addEventListener('abort',abort,{once:true});
	if(options.body?.request_id)jude.controller=controller;
	const extraHeaders={...(options.extraHeaders||{}),...(options.body?.request_id?{'X-PhotoHouse-Request-Id':options.body.request_id,
	  ...(jude.transcriptRequestId?{'X-PhotoHouse-Parent-Request-Id':jude.transcriptRequestId}:{})}:{})};
	try{return await request(path,{...options,signal:controller.signal,epoch,responseType:options.responseType||'private-json',extraHeaders,
	  onResponse:response=>{options.onResponse?.(response);if(stale(epoch))return;
		if(options.body?.request_id){const binding=assistantVoiceBinding(),receipt={id:options.body.request_id,operation:'turn',binding};Object.assign(receipt,assistantResponseMetadata(response,receipt));jude.turnReceipt=receipt;jude.turnRequestId=receipt.tracking==='enabled'&&receipt.status==='succeeded'?receipt.id:null;}
		else if(extraHeaders['X-PhotoHouse-Request-Id']&&extraHeaders['X-PhotoHouse-Parent-Request-Id']){const binding=assistantVoiceBinding(),receipt={id:extraHeaders['X-PhotoHouse-Request-Id'],operation:'speech',binding};Object.assign(receipt,assistantResponseMetadata(response,receipt));jude.receipt=receipt;showAssistantReceipt(receipt,receipt.status?assistantReceiptLabel(receipt.status):'assistantReceiptUnknown');}}});}
	finally{upstream?.removeEventListener('abort',abort);if(jude.controller===controller)jude.controller=null;}
  }
  function initializePrivateAssistant(){
	if(chat)return;
	chat=PhotoHousePrivateAssistant.createController({
	  scope:()=>({account:state.profile?.account_id,library:state.library,generation:state.generation,locked:state.locked}),
	  newUUID:assistantRequestId,onChange:renderPrivateAssistant,
	  request:privateWorkspaceRequest,
	  storyResumeStore:{
		read:()=>assistantStoryTarget?null:readAssistantStoryResume(),
		write:value=>writeAssistantStoryResume(assistantStoryTarget?null:value),
	  },
	});
  }
  $jude('scene').addEventListener('toggle',()=>syncJude());
  onClick($jude('shape-story'),()=>void openAssistantStorySelection());
  onClick($jude('shape-album'),()=>void openAssistantStorySelection({asAlbum:true}));
  onClick($jude('add-keep-searching'),()=>void openAssistantStorySelection({keepSearching:true}));
  $jude('keep-picks').addEventListener('change',event=>{
	const view=assistantStoryView();
	if(!view.addMode&&view.ready&&!view.blocked&&chat?.state().canKeepPicks)
	  chat.setKeepPicks(event.target.checked);
	syncJude();
  });
  $jude('story-hide-existing').addEventListener('change',event=>{
	const view=assistantStoryView();
	if(view.addMode&&view.ready&&!view.blocked)assistantStoryTarget.hideExisting=event.target.checked;
	renderAssistantStoryControls();
  });
  onClick($jude('retry-picks'),()=>privateAssistantAction(()=>chat.retryPicks()));
  onClick($jude('story-selection-clear'),()=>{
	const view=assistantStoryView();if(view.blocked)return;
	if(view.privateRoute)chat.clearStorySelection();else assistantStoryLegacy?.selected.clear();
	assistantStorySerial++;assistantStoryNotice='';syncJude();
  });
  onClick($jude('show-thumbnails'),revealAssistantStrip);
  onClick($jude('strip-back'),()=>scrollAssistantStrip(-1));
  onClick($jude('filter-jump'),()=>navigateAssistantFilters(true));
  onClick($jude('picks-jump'),()=>{
	const snapshot=chat?.state();
	if(canReviewAssistantPicks(snapshot)&&snapshot.storySelection.length)revealAssistantPicks(snapshot,true);
  });
  $jude('story-selected').addEventListener('toggle',()=>renderAssistantStoryControls());
  const themesForPlan=['birthday','trip','growing_up','everyday'],promptForPlan=$jude('plan-prompt');
  for(const theme of themesForPlan){
	const option=el('option');option.value=theme;option.dataset.i18n='plan_'+theme;
	option.textContent=t(option.dataset.i18n);promptForPlan.append(option);
  }
  promptForPlan.addEventListener('change',()=>{
	const i=themesForPlan.indexOf(promptForPlan.value);
	promptForPlan.value='';
	syncJude();
	if(i<0||promptForPlan.hidden||storyOffer||!promptForPlan.isConnected)return;
	const topic=themesForPlan[i].replace('_',' ');
	fillAssistantSearchDraft(state.language==='zh'
	  ?'从这些结果里挑几个精彩瞬间，做成'+['生日','旅行','成长','日常'][i]+'故事'
	  :'Choose the best moments and prepare '+(i===3?'an ':'a ')+topic+' story','assistantFollowupDraftReady');
  });
  $jude('moments').addEventListener('change',syncPlan);
  onClick($jude('plan-use'),()=>{
	const offer=storyOffer;
	if(!offer||!planCurrent(offer))return;
	if(offer.failed)void suggestMoments(offer.plan);
	else void openAssistantStorySelection({offer});
  });
  onClick($jude('plan-cancel'),()=>{dismissPlan();$jude('text').focus();});
  onClick($jude('order-old'),()=>void previewPickOrder('oldest_first'));
  onClick($jude('order-new'),()=>void previewPickOrder('newest_first'));
  $jude('order-form').addEventListener('submit',event=>{event.preventDefault();void previewPickOrder();});
  onClick($jude('order-apply'),()=>finishPickOrder(true));
  onClick($jude('order-cancel'),()=>finishPickOrder(false));
  onClick($jude('picks-return'),()=>{
	if(!canReviewAssistantPicks(chat?.state()))return;
	const strip=$jude('results');
	strip.focus({preventScroll:true});strip.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
  });
  onClick($jude('date-followup'),event=>{
	const button=event.currentTarget;
	if(button.hidden||document.hidden||!$jude('workspace-dialog').open)return;
	const question=assistantDateFollowup(chat?.state());
	if(question&&button.textContent===question.label)fillAssistantSearchDraft(question.text,'assistantFollowupDraftReady');
  });
  onClick($jude('filter-return'),()=>navigateAssistantFilters(false));
  onClick($jude('strip-forward'),()=>scrollAssistantStrip(1));
  $jude('results').addEventListener('scroll',scheduleAssistantStripControls,{passive:true});
  trackAssistantReflow();
  if(typeof ResizeObserver==='function')new ResizeObserver(scheduleAssistantStripControls).observe($jude('results'));
  else window.addEventListener('resize',scheduleAssistantStripControls);
  $jude('results').addEventListener('keydown',event=>{
	const strip=event.currentTarget;
	if(event.target!==strip||!strip.classList.contains('assistant-results--strip'))return;
	if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
	  event.preventDefault();scrollAssistantStrip(event.key==='ArrowLeft'?-1:1);
	}
  });
  function moveAssistantResultPage(event,step){
	const workspace=chat,snapshot=workspace?.state(),epoch=state.generation;
	if(!resultPageActionAllowed(snapshot))return;
	const page=(snapshot.resultPageResult?.page||1)+step;
	if(!Number.isSafeInteger(page)||page<1||page>5000||page>Math.ceil(snapshot.currentResult.total/20))return;
	const composer=$jude('text'),typed=event.submitter===$jude('send');
	const button=typed?composer:event.currentTarget,keyboard=!typed&&event.detail===0,dialog=$jude('workspace-dialog');
	if(typed&&document.activeElement===event.submitter)composer.focus({preventScroll:true});
	const modal=dialog.open,edit=assistantTextEditRevision;
	return privateAssistantAction(async()=>{
	  const read=page===1?await workspace.returnResults():await workspace.resultPage(page);
	  const latest=workspace.state();
	  if(stale(epoch)||workspace!==chat||state.locked||
		 latest.activeThread?.thread_id!==snapshot.activeThread.thread_id||latest.revision!==snapshot.revision)return;
	  if(page===1){
		if(!read.current_result||read.current_result!==latest.currentResult||latest.resultPageActive)return;
		showPrivateAssistantResult({status:'completed',result:read.current_result,recovered:true},'',{historical:true});
	  }else if(latest.resultPageResult!==read||read.page!==page)return;
	  if(typed&&edit===assistantTextEditRevision&&modal===dialog.open&&
		 !document.hidden&&composer.value===snapshot.draft&&latest.draft===snapshot.draft){
		workspace.setDraft('');composer.value='';
	  }
	  // Reveal the new range without moving someone who has started another action.
	  if(modal!==dialog.open||edit!==assistantTextEditRevision||
		 ![button,document.body,dialog].includes(document.activeElement))return;
	  const strip=$jude('results');
	  const first=strip.querySelector('.assistant-result:not([hidden]) .assistant-thumbnail-open');
	  if(!first)return;
	  if(keyboard)strip.focus({preventScroll:true});
	  if(modal)revealAssistantPreview($jude('workspace-content'),first);
	  else strip.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
	});
  }
  onClick($jude('result-page-position'),()=>{
	const form=$jude('result-jump'),snapshot=chat?.state();
	if(!form.hidden){closeAssistantPageJump();return;}
	if(!resultPageActionAllowed(snapshot)||document.hidden||
	   !(boundAssistantResultPage(snapshot,{inPicker:true})||boundAssistantFirstPage(snapshot,{inPicker:true})))return;
	form.__result=snapshot.resultPageResult||snapshot.currentResult;
	form.hidden=false;$jude('result-page-position').setAttribute('aria-expanded','true');
	const input=$jude('jump-number');
	input.value=String(snapshot.resultPageResult?.page||1);
	checkAssistantPageJump();
	input.focus({preventScroll:true});input.select();
	const nav=$jude('result-pages'),pane=$jude('workspace-content');
	const reveal=pane.contains(nav)&&nav.offsetHeight<=pane.clientHeight?nav:form;
	reveal.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  });
  $jude('result-jump').addEventListener('keydown',event=>{
	if(event.key!=='Escape'||event.isComposing)return;
	event.preventDefault();event.stopPropagation();
	closeAssistantPageJump();$jude('result-page-position').focus();
  });
  $jude('jump-number').addEventListener('input',checkAssistantPageJump);
  $jude('result-jump').addEventListener('submit',event=>{
	event.preventDefault();
	const jump=checkAssistantPageJump();
	if(!jump)return;
	closeAssistantPageJump();
	void moveAssistantResultPage(event,jump.step);
  });
  onClick($jude('result-page-next'),event=>moveAssistantResultPage(event,1));
  onClick($jude('result-page-previous'),event=>moveAssistantResultPage(event,-1));
  onClick($jude('result-page-return'),()=>void returnToAssistantResults());
  onClick($jude('resume-question'),()=>void returnToAssistantResults({compose:true}));
  onClick($jude('scene-back'),()=>{$jude('scene').open=false;syncJude();$jude('text').focus();});
  onClick($jude('scene-reload'),()=>{const id=chat?.state().activeThread?.thread_id;if(id)void readPrivateAssistant(id,{sceneReloadGuard:true});});
  $jude('scene-text').addEventListener('input',()=>{try{chat?.setSceneDraft($jude('scene-text').value);}catch{}renderAssistantSceneControls(chat?.state());});
  $jude('scene-confirm').addEventListener('change',()=>renderAssistantSceneControls(chat?.state()));
  $jude('scene-form').addEventListener('submit',event=>{event.preventDefault();void submitAssistantScene();});
  onClick($jude('scene-page-next'),()=>void privateAssistantAction(async()=>{
	const snapshot=chat?.state(),next=(snapshot?.scenePageResult?.page||1)+1;
	if(!scenePageActionAllowed(snapshot,true)||next>Math.ceil(snapshot.currentResult.total/20))return;
	await chat.scenePage(next);
  }));
  onClick($jude('scene-page-previous'),()=>void privateAssistantAction(async()=>{
	const snapshot=chat?.state();if(!scenePageActionAllowed(snapshot,true)||!snapshot?.scenePageResult)return;
	if(snapshot.scenePageResult.page===2){const detail=await chat.returnSceneResults();if(detail.current_result)showPrivateAssistantResult({status:'completed',result:detail.current_result,recovered:true},'',{historical:true});return;}
	await chat.scenePage(snapshot.scenePageResult.page-1);
  }));
  onClick($jude('scene-page-return'),()=>void privateAssistantAction(async()=>{
	if(!scenePageReturnAllowed(undefined,true))return;
	const detail=await chat.returnSceneResults();
	if(detail.current_result)showPrivateAssistantResult({status:'completed',result:detail.current_result,recovered:true},'',{historical:true});
  }));
  const privateManagement=$jude('private-management');
  const privateManagementRequired=()=>{const snapshot=chat?.state();return !!snapshot?.pendingTurn||!!snapshot?.pendingCreation||!!privateCreationRetryId||!$jude('private-delete-confirm').hidden||!$jude('private-abandon-confirm').hidden;};
  onClick($jude('private-management-toggle'),event=>{
	if(privateManagementRequired())event.preventDefault();
	// The summary stays interactive during reads. A new visit is not
	// consent to complete a selection from the previous visit.
	else if(privateManagement.open)privatePanelVisit++;
  });
  privateManagement.addEventListener('toggle',()=>{
	const snapshot=chat?.state();
	if(privateManagementRequired()&&!privateManagement.open)privateManagement.open=true;
	if(recentChatList&&!privateManagement.open&&snapshot)renderPrivateAssistant(snapshot);
	else syncPrivateManagement(snapshot);
  });
  const clearPrivateView=()=>{stopAssistantSpeech();jude.context=null;jude.items=[];jude.turnTrail=[];jude.turnTrailHasNewer=false;jude.voicePendingText=null;jude.voicePendingStatusKey='assistantVoiceWorking';jude.pendingTurn=null;jude.turnReceipt=null;jude.turnRequestId=null;$jude('results').replaceChildren();$jude('reply').textContent='';clearAssistantSearchSummary();$jude('receipt').hidden=true;$jude('private-older').hidden=true;$jude('private-delete-confirm').hidden=true;renderAssistantTrail();syncJude();};
  const newPrivateConversation=()=>privateAssistantAction(async()=>{await chat.create();clearPrivateView();$jude('status').textContent='';$jude('text').value=chat.state().draft;await chat.list();});
  onClick($jude('private-new'),()=>void newPrivateConversation());
  onClick($jude('edit-saved'),async event=>{
	if(event.currentTarget.disabled||event.currentTarget.hidden||document.hidden||state.locked)return;
	const snapshot=chat?.state(),question=savedAssistantQuestion(snapshot);
	if(!question)return;
	const epoch=state.generation,composer=$jude('text');
	fillAssistantSearchDraft(question);
	if(composer.value!==question)return;
	await newPrivateConversation();
	if(!stale(epoch)&&!document.hidden&&composer.value===question&&
	   chat?.state().activeThread?.thread_id!==snapshot.activeThread.thread_id)composer.focus();
  });
  onClick($jude('private-continue-latest'),async event=>{
	const action=event.currentTarget;
	const snapshot=chat?.state();
	const latest=action.dataset.i18n==='assistantContinueDraft'?listedQuestionThread(snapshot):snapshot?.threads[0];
	if(action.hidden||action.disabled||!latest||snapshot.activeThread||snapshot.filteringThreads||state.locked||assistantStoryTarget)return;
	const epoch=state.generation,restoreFocus=document.activeElement===action;
	await readPrivateAssistant(latest.thread_id);
	const current=chat?.state();
	if(stale(epoch)||current?.activeThread?.thread_id!==latest.thread_id||!restoreFocus||
		(document.activeElement!==action&&document.activeElement!==document.body))return;
	const target=$(current.pendingTurn?'assistant-private-recover':'assistant-text');
	if(!target.disabled&&target.getClientRects().length)target.focus();
  });
  onClick($jude('private-refresh'),()=>void privateAssistantAction(()=>chat.list()));
  $jude('private-thread-query').addEventListener('input',event=>{
	const input=event.currentTarget,snapshot=chat?.state();
	if(input.disabled||!snapshot)return;
	if(recentChatList?.failed)recentChatList=null;
	const status=$jude('private-thread-search-status'),before=status.dataset.match;
	if(!chat.matchesThreadQuery(input.value))chat.dismissSuggestions();
	syncPrivateThreadControls(chat.state(),false);
	// Rows and error messages change height. Adjust the scroll only when
	// the state changes, without moving focus or the insertion point.
	if(before!==status.dataset.match&&document.activeElement===input)revealThreadSearch(input);
  });
  async function searchPrivateThreads({compare=false,sameDay=false}={}){
	const input=$jude('private-thread-query'),query=input.value.trim(),form=$jude('private-thread-search');
	if(!query||form.hidden||$jude('private-thread-submit').disabled)return;
	if(compare&&($jude('private-thread-compare').disabled||!chat?.matchesThreadQuery(query)))return;
	if(sameDay&&($jude('private-thread-day').disabled||!chat?.matchesThreadQuery(query)))return;
	// A tapped button in WebKit can leave focus on the dialog's scroll pane.
	// Respect a move to a different control while the lookup is in flight.
	const epoch=state.generation,visit=assistantWorkspaceVisit,origin=document.activeElement;
	let response;
	await privateAssistantAction(async()=>{response=await findConversations(query,{compare,sameDay,inline:true});});
	const dialog=$jude('workspace-dialog'),focused=document.activeElement;
	if(stale(epoch)||visit!==assistantWorkspaceVisit||document.hidden||!dialog.open||
	   !$jude('private-management').open||input.value.trim()!==query||input.disabled)return;
	const paneFocus=focused===document.body||focused===dialog||focused===$jude('workspace-content');
	if(response===null&&(paneFocus||focused===$jude('text')||focused===$jude('cancel'))){
	  input.focus({preventScroll:true});revealThreadSearch(input);
	}else if(response&&(form.contains(focused)||paneFocus||((compare||sameDay)&&focused===origin)))focusPrivateThreadSearch();
  }
  $jude('private-thread-search').addEventListener('submit',event=>{
	event.preventDefault();void searchPrivateThreads();
  });
  onClick($jude('private-thread-compare'),()=>searchPrivateThreads({compare:true}));
  onClick($jude('private-thread-day'),()=>searchPrivateThreads({sameDay:true}));
  onClick($jude('private-thread-neither'),event=>{
	const input=$jude('private-thread-query');
	if(event.currentTarget.disabled||event.currentTarget.hidden||!chat?.matchesThreadQuery(input.value))return;
	chat.dismissSuggestions({rejected:true});
	focusPrivateThreadSearch();
	if(document.activeElement===input)input.setSelectionRange(input.value.length,input.value.length);
  });
  onClick($jude('private-thread-back'),event=>{
	if(event.currentTarget.disabled||event.currentTarget.hidden||privateManagementRequired())return;
	privateManagement.open=false;
	$jude('text').focus();
  });
  onClick($jude('private-thread-clear'),async event=>{
	const button=event.currentTarget;
	if(button.disabled||button.hidden)return;
	const epoch=state.generation,visit=assistantWorkspaceVisit,panel=privatePanelVisit;
	await privateAssistantAction(async()=>{
	  try{await chat.list({query:null});}
	  catch(error){
		if(!stale(epoch)&&visit===assistantWorkspaceVisit&&panel===privatePanelVisit&&privateManagement.open&&!document.hidden)
		  recentChatList={visit,epoch,failed:true};
		throw error;
	  }
	  if(stale(epoch)||visit!==assistantWorkspaceVisit)return;
	  $jude('private-thread-query').value='';
	  if(panel===privatePanelVisit&&privateManagement.open&&!document.hidden)recentChatList={visit,epoch};
	});
	if(stale(epoch)||visit!==assistantWorkspaceVisit||panel!==privatePanelVisit||document.hidden||!privateManagement.open)return;
	const focused=document.activeElement;
	if(![button,document.body,$jude('workspace-dialog'),$jude('workspace-content')].includes(focused))return;
	const view=chatListView(chat?.state());
	const target=view==='retry'?button:$jude(view==='recent'?'private-thread-search-status':'private-thread-query');
	target.focus({preventScroll:true});revealThreadSearch(target);
  });
  async function changePrivateThreadPage(direction,button){
	const controller=chat;
	if(button.disabled||!controller)return;
	const page=controller.state().threadPage,epoch=state.generation;
	const restoreFocus=document.activeElement===button;
	await privateAssistantAction(()=>controller.list({direction}));
	if(stale(epoch)||chat!==controller)return;
	const current=controller.state();
	if(restoreFocus&&current.threadPage!==page&&
		(document.activeElement===button||document.activeElement===document.body)){
	  $(current.threads.length?'assistant-private-select':'assistant-private-newer-threads').focus();
	}
  }
  onClick($jude('private-newer-threads'),event=>void changePrivateThreadPage('newer',event.currentTarget));
  onClick($jude('private-older-threads'),event=>void changePrivateThreadPage('older',event.currentTarget));
  $jude('private-select').addEventListener('change',()=>void readPrivateAssistant($jude('private-select').value));
  onClick($jude('private-load-older'),()=>void privateAssistantAction(async()=>{
	const position=captureAssistantTrailPosition($jude('turn-trail-list'));
	const detail=await chat.older();
	jude.turnTrail=privateAssistantTrail(detail);
	renderAssistantTrail({position});
  }));
  onClick($jude('private-reload-history'),()=>void readPrivateAssistant(
	chat?.state().activeThread?.thread_id,{preserveStorySelection:true}));
  onClick($jude('private-recover'),event=>void recoverPrivateAssistant(event.currentTarget));
  onClick($jude('private-discard-reply'),event=>void discardPrivateAssistantReply(event.currentTarget));
  onClick($jude('private-reconcile'),event=>{
	const restoreFocus=document.activeElement===event.currentTarget;
	void privateAssistantAction(async()=>{
	  const id=chat.state().pendingCreation?.thread_id;
	  try{await chat.reconcileCreation();privateCreationRetryId=null;}
	  catch(error){if(error.status===404&&chat.state().pendingCreation?.thread_id===id)privateCreationRetryId=id;throw error;}
	  $jude('status').textContent='';
	  if(restoreFocus&&document.activeElement===document.body&&!state.locked)$jude('text').focus();
	},{allowPaused:true});
  });
  onClick($jude('private-retry-creation'),()=>{
	endAssistantVoice();void privateAssistantAction(async()=>{
	if(!privateCreationRetryId||chat.state().pendingCreation?.thread_id!==privateCreationRetryId)return;
	await chat.create({retry:true});privateCreationRetryId=null;$jude('status').textContent='';clearPrivateView();await chat.list();
  });});
  onClick($jude('private-abandon'),()=>{
	const pending=chat?.state().pendingTurn;if(!pending||chatBusy||state.locked)return;
	$jude('private-abandon-confirm').dataset.requestId=pending.request_id;
	$jude('private-abandon-confirm').hidden=false;$jude('private-abandon-yes').focus();
  });
  onClick($jude('private-abandon-no'),()=>{$jude('private-abandon-confirm').hidden=true;$jude('private-abandon').focus();});
  onClick($jude('private-abandon-yes'),()=>{
	const pending=chat?.state().pendingTurn;
	if(!pending||chatBusy||state.locked||$jude('private-abandon-confirm').dataset.requestId!==pending.request_id)return;
	endAssistantVoice();
	void privateAssistantAction(async()=>{const draft=chat.abandonPending();$jude('text').value=draft;
	  $jude('private-abandon-confirm').hidden=true;$jude('status').textContent='';await chat.create();clearPrivateView();await chat.list();});
  });
  onClick($jude('personal-cancel'),clearPersonalReview);
  onClick($jude('personal-uploads'),()=>{
	const owner=personalReview;
	if(owner?.intent.kind!=='uploads'||owner.lookup||!$jude('personal').open||$jude('personal-uploads').hidden)return;
	if(!personalCurrent(owner)||$('my-uploads-open').hidden){clearPersonalReview();return;}
	if(!owner.ready){void showUploadOverview(owner);return;}
	if(state.busy)return;
	const alreadyOpen=$('my-uploads-panel').open;
	closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	$('my-uploads-open').click();
	if(alreadyOpen)void uploadCentre.refresh();
	$('my-uploads-panel').querySelector(':scope > summary').focus({preventScroll:true});
  });
  onClick($jude('personal-save'),confirmPersonalReview);
  $jude('personal').addEventListener('cancel',event=>{event.preventDefault();clearPersonalReview();});
  $jude('private-locale').addEventListener('change',event=>{
	// The busy render restores the previous selection before the action runs.
	const locale=event.currentTarget.value||null;
	void privateAssistantAction(()=>chat.updatePreferences({locale}));
  });
  $jude('private-reply-length').addEventListener('change',event=>{
	const length=event.currentTarget.value||null;
	if([null,'brief','standard'].includes(length))void privateAssistantAction(()=>chat.updatePreferences({reply_length:length}));
  });
  $jude('private-voice-pace').addEventListener('change',event=>{
	const voicePace=event.currentTarget.value;
	if(['normal','slow'].includes(voicePace))void privateAssistantAction(()=>chat.updatePreferences({voice_pace:voicePace}));
  });
  onClick($jude('private-delete'),()=>{$jude('private-delete-confirm').hidden=false;$jude('private-delete-confirm').focus();});
  onClick($jude('private-delete-confirm'),()=>void privateAssistantAction(async()=>{await chat.delete();clearPrivateView();await chat.list();}));
  $jude('form').addEventListener('submit',event=>{void submitAssistant(event);});
  $jude('text').addEventListener('keydown',event=>{
	if(event.key!=='Enter'||(!event.ctrlKey&&!event.metaKey)||event.shiftKey||event.altKey||event.repeat||event.isComposing||event.keyCode===229||event.which===229||
		document.activeElement!==event.currentTarget||$jude('send').disabled)return;
	event.preventDefault();$jude('form').requestSubmit($jude('send'));
  });
  // Keep keyboard focus on a visible control when its predecessor disappears.
  function voiceAction(action,nextId){
	return event=>{
	  const transfer=document.activeElement===event.currentTarget;
	  action();
	  const next=$(nextId);
	  if(transfer&&event.currentTarget.hidden&&!next.hidden&&!next.disabled)next.focus();
	};
  }
  onClick($jude('voice-start'),voiceAction(startAssistantVoice,'assistant-voice-pause'));
  onClick($jude('voice-skip'),skipAssistantReply);
  onClick($jude('voice-pause'),voiceAction(()=>pauseAssistantVoice('assistantVoiceReview'),'assistant-voice-resume'));
  onClick($jude('voice-resume'),voiceAction(resumeAssistantVoice,'assistant-voice-pause'));
  onClick($jude('voice-end'),voiceAction(endAssistantVoice,'assistant-voice-start'));
  onClick($jude('receipt-check'),()=>{void checkAssistantReceipt();});
  onClick($jude('pending-check'),()=>{void checkAssistantReceipt();});
  onClick($jude('pending-ack'),()=>acknowledgeAssistantPending(false));
  onClick($jude('pending-restore'),()=>acknowledgeAssistantPending(true));
  $jude('agent-send')?.addEventListener('click',()=>{if($jude('agent-send').disabled)return;void submitAssistant(null,null,null,true);});
  $jude('text').addEventListener('input',()=>{
	takeQuestion();assistantTextEditRevision++;
	const s=chat?.state();
	const typing=!!s?.activeThread&&!s.locked&&!s.pendingCreation&&!s.pendingTurn&&
	  !jude.busy&&jude.voiceSession.phase==='idle'&&!jude.capture&&!jude.transcribing;
	if(s?.capabilities?.available&&s.capabilities.threads){
	  try{chat.setDraft($jude('text').value,{notify:!typing});}catch{}
	}
	syncJude({typing});
  });
  onClick($jude('clear'),()=>{if(state.locked)return;takeQuestion();if(chat?.state().capabilities?.available&&chat.state().capabilities?.threads){if(chat.state().pendingTurn||chat.state().pendingCreation){$jude('private-status').textContent=t('assistantPrivateUnknown');return;}void newPrivateConversation();return;}if(jude.receipt?.recovered&&!jude.receipt.recoveryCleared){acknowledgeAssistantRecovery();return;}if(jude.pendingTurn){$jude('text').value='';syncJude();return;}clearAssistantRecoveryPointer();resetAssistant();});
  onClick($jude('cancel'),()=>{
	if(recallWait){clearPersonalReview();$jude('status').textContent=t('recallStopped');return;}
	if(!jude.busy)return;
	if(privateCreationWait){privateCreationWait.abort();return;}
	if(jude.pendingTurn){jude.pendingTurn.receipt.cancelled=true;renderAssistantPending();}
	$jude('status').textContent=t('assistantPendingCancelled');
	jude.controller?.abort();
  });
  document.addEventListener('focusin',()=>{assistantFocusRevision++;},true);
  $jude('mic').addEventListener('pointerdown',event=>{if(!event.isPrimary||jude.capture||jude.captureStarting)return;event.preventDefault();jude.pressPointerId=event.pointerId;jude.ignoreMicClick=true;try{$jude('mic').setPointerCapture(event.pointerId);}catch{}void startAssistantCapture();});
  $jude('mic').addEventListener('pointerup',event=>{if(event.pointerId!==jude.pressPointerId)return;jude.pressPointerId=null;finishAssistantCapture(true);setTimeout(()=>{jude.ignoreMicClick=false;},0);});
  $jude('mic').addEventListener('pointercancel',event=>{if(event.pointerId!==jude.pressPointerId)return;jude.pressPointerId=null;finishAssistantCapture(false);setTimeout(()=>{jude.ignoreMicClick=false;},0);});
  onClick($jude('mic'),()=>{if(jude.ignoreMicClick){jude.ignoreMicClick=false;return;}if(jude.capture)finishAssistantCapture(true);else void startAssistantCapture();});
  onClick($jude('stop'),()=>finishAssistantCapture(true));
  onClick($jude('recording-cancel'),()=>finishAssistantCapture(false));
  onClick($jude('use-transcript'),acceptAssistantTranscript);
  onClick($jude('discard-transcript'),discardAssistantTranscript);
  onClick($jude('play'),()=>void playAssistantSpeech());
  onClick($jude('speech-stop'),()=>stopAssistantSpeech(false));
  onClick($('clear-search'),()=>{if(state.locked||!abandonStory())return;clearDiscoveryMode();storyState.search=null;$('search-text').value='';state.page=1;void loadGallery();});
  onClick($('transfer-move'),()=>void openTransferReview());
  onClick($('transfer-clear'),clearTransferSelection);
  onClick($('viewer-move'),()=>{if(storyState.asset)void openTransferReview([String(storyState.asset.id)]);});
  onClick($('transfer-review-confirm'),()=>void confirmTransfer());
  onClick($('transfer-review-close'),()=>{if(!transferState.busy)$('transfer-review').close();});
  onClick($('transfer-review-cancel'),()=>{if(!transferState.busy)$('transfer-review').close();});
  $('transfer-review').addEventListener('close',()=>{transferState.load++;transferState.review=null;});
  $('transfer-review').addEventListener('cancel',event=>{event.preventDefault();if(!transferState.busy)$('transfer-review').close();});
  $('invite-phone').addEventListener('input',()=>{
	// A previous recipient's contributor choice must not carry to a new number.
	if(state.invite&&phoneForRequest($('invite-phone').value)!==state.invite.phone){
	  $('invite-viewer').checked=true;
	  $('created-code').value='';$('invitation-result').hidden=true;state.invite=null;renderInviteRole();
	}
  });
  $('invite-form').addEventListener('submit',event=>{void invite(event);});
  onClick($('copy-invite-link'),()=>{void copyInviteLink();});
  $('share-invite-link')?.addEventListener('click',()=>{void shareInviteLink();});
  $('oral-history-panel').addEventListener('toggle',async event=>{
	const panel=event.currentTarget,epoch=state.generation;
	if(!panel.open){oralHistory?.clear();return;}
	const current=()=>panel.open&&!panel.hidden&&!stale(epoch)&&!state.locked&&state.profile?.account_id&&state.library;
	if(!current())return;
	try{
	  await loadPanelScript('oral-history');
	  if(!current())return;
	  oralHistory??=window.PhotoHouseOralHistory({panel,request,capture:annotationCapture,validateWav:canonicalSpeechWav,
		scope:()=>({account:state.profile?.account_id,library:state.library,generation:state.generation,
		  language:state.language,locked:state.locked}),
		reserveCapture:reserveRecording,claimCapture:claimRecording,releaseCapture:releaseRecording,onAuthorizationFailure:failure});
	  await oralHistory.open();
	}catch{
	  if(current())$('oral-history-status').textContent=t('oralHistoryUnavailable');
	}
  });
  onClick($('cancel-invite'),()=>{void cancelInvite();});
  $('cancel-invite-phone')?.addEventListener('click',()=>{void cancelInvite(true);});
  $('accept-form').addEventListener('submit',event=>{event.preventDefault();void acceptInvitation(null);});
  onClick($('link-join'),()=>{if(receivedInvite)void acceptInvitation(receivedInvite);});
  onClick($('link-dismiss'),()=>{
	if(acceptingInvitation)return;
	forgetInvitation();
	$('library-select').focus();
  });
  onClick($('forget-link'),()=>{
	if(state.busy)return;
	forgetInvitation();setMode('register');$('phone').focus();
  });
  onClick($('welcome-upload'),()=>leaveWelcome(true));
  onClick($('welcome-browse'),()=>leaveWelcome(false));
  function idlePrivateQuestion(){
	const privateSnapshot=chat?.state(),account=state.profile?.account_id,library=state.library;
	const idlePrivate=!!privateSnapshot?.activeThread&&!!account&&!!library&&
	  jude.binding?.account===String(account)&&jude.binding?.library===String(library)&&jude.binding?.generation===state.generation&&
	  privateSnapshot.account===String(account)&&privateSnapshot.library===String(library)&&
	  !chatBusy&&!privateSnapshot.locked&&!privateSnapshot.pendingTurn&&!privateSnapshot.pendingCreation&&
	  privateSnapshot.contextState!=='pending'&&!privateSnapshot.historyLoading&&!privateSnapshot.scenePageActive&&!privateSnapshot.scenePageLoading&&
	  !privateSnapshot.resultPageActive&&!privateSnapshot.resultPageLoading&&!privateSnapshot.storySelectionBusy&&
	  !jude.pendingTurn&&!jude.turnAttempt&&!jude.busy&&!jude.transcribing&&!jude.transcriptReviewPending&&
	  !jude.capture&&!jude.captureStarting&&!jude.captureAttempt&&!jude.transcriptionController&&
	  !jude.transcriptionAttempt&&!jude.controller&&!jude.transcriptRequestId&&!jude.pendingTranscriptRequestId&&jude.voiceSession.phase==='idle'&&
	  !jude.activePlayback&&!jude.manualPlayback&&!jude.voicePlayback&&!jude.speechPlaybackReceipt&&
	  !jude.speechController&&!jude.voiceReading&&!jude.memoryOpeningPlayback&&!jude.memorySegmentPlayback&&
	  !assistantRecoveryPending()&&!assistantStoryTarget&&!assistantStoryHandoff;
	return idlePrivate?Object.freeze({account:String(account),library:String(library),sourceGeneration:state.generation,revision:privateSnapshot.revision,
	  threadId:privateSnapshot.activeThread.thread_id,draft:String($jude('text').value||''),editRevision:assistantTextEditRevision,targetGeneration:null}):null;
  }
  // Only unsent text stays in this tab while checking a date in another app.
  // No storage, automatic thread read, microphone restart or submission.
  const questionLifetime=15*60*1000;
  function questionFresh(question){
	const elapsed=Date.now()-question.hiddenAt;
	return elapsed>=0&&elapsed<questionLifetime;
  }
  function listedQuestionThread(snapshot){
	const question=suspendedQuestion;
	if(!question||!questionFresh(question)||question.generation!==state.generation||
	   snapshot?.account!==question.account||snapshot?.library!==question.library||
	   snapshot.capabilities?.server_owned_turns!==true||question.editRevision!==assistantTextEditRevision)return null;
	return snapshot.threads.find(thread=>thread.thread_id===question.threadId&&thread.revision===question.revision);
  }
  function labelContinueQuestion(draft){
	const button=$jude('private-continue-latest');
	const key=draft?'assistantContinueDraft':'assistantPrivateContinueLatest';
	if(button.dataset.i18n===key)return;
	const welcome=$jude('private-welcome');
	for(const [element,label] of [[button,key],
	  [welcome.querySelector('h3'),draft?'assistantDraftTitle':'assistantConversationWelcomeTitle'],
	  [welcome.querySelector('p'),draft?'assistantDraftHint':'assistantConversationWelcomeText']]){
	  element.dataset.i18n=label;element.textContent=t(label);
	}
  }
  function takeQuestion(){
	const question=suspendedQuestion;
	if(!question)return null;
	suspendedQuestion=null;clearTimeout(questionTimer);questionTimer=null;
	labelContinueQuestion(false);
	return questionFresh(question)?question:null;
  }
  function holdQuestion(question){
	takeQuestion();
	if(!questionFresh(question))return;
	suspendedQuestion={...question,generation:state.generation};
	questionTimer=setTimeout(takeQuestion,questionLifetime-(Date.now()-question.hiddenAt));
  }
  onClick($('language'),()=>{
	if(acceptingInvitation||!abandonStory())return;
	const intent=idlePrivateQuestion();
	if(localeAssistantResume)discardLocaleAssistantResume(localeAssistantResume,{clearDraft:true});
	localeAssistantResume=intent;localeAssistantResumeOwner=intent;
	closeAssistantWorkspace({restoreFocus:false,restoreScroll:false});
	if(jude.voiceSession.phase!=='idle')endAssistantVoice();
	state.language=state.language==='en'?'zh':'en';
	// Keep just the interface language on reload of this navigation entry.
	try{history.replaceState({...history.state,phLanguage:state.language},'');}catch{}
	translate();
	// A full restore discards local File handles and cross-page picks. Keep
	// this account and library in place while translating the open panel.
	const keepUploads=webUploadState.plan||webUploadState.skipped||webUploadState.rejections.length||uploadStory.active;
	if(keepUploads&&state.profile&&!state.locked)uploadStory.translate();
	const keepWork=keepUploads||jude.pendingTurn||jude.busy||jude.transcribing||
	  jude.transcriptReviewPending||jude.capture||jude.captureStarting||
	  memoryCommunity?.isBookEditing?.()||peopleReviewState.person||$('oral-history-panel').open;
	if(state.profile&&!state.locked&&!keepWork)void restore(true,intent);
	else if(intent)discardLocaleAssistantResume(intent,{clearDraft:true});
  });
  window.addEventListener('beforeunload',event=>{if(storyState.dirty||albumState.draft?.dirty){event.preventDefault();event.returnValue='';}});
  window.addEventListener('hashchange',()=>{
	if(!location.hash.startsWith('#invite'))return;
	const link=readRegistrationInvite();
	if(state.busy||state.locked)return;
	if(!link){
	  if(receivedInvite)forgetInvitation();
	  return;
	}
	forgetInvitation();
	receivedInvite=link;
	if(state.profile){
	  link.account=state.profile.account_id;
	  renderInvitation();focusInvitation('link-title');
	}else{
	  link.opened=true;setMode('register');
	}
  });
  window.addEventListener('pagehide',()=>{
	forgetInvitation();
	// Replacing the fragment here can discard the incoming reload's history state in WebKit.
	invalidate({preserveStoryResume:true,restoreLocation:false});
	$('password').value='';$('code').value='';
  });
  window.addEventListener('pageshow',event=>{if(event.persisted&&!state.locked&&!state.busy)void restoreWithDraft();});
  document.addEventListener('visibilitychange',()=>{
	if(document.hidden){clearPersonalReview();dismissPlan();}
	if(document.hidden){
	  suspendDraft();
	  const question=idlePrivateQuestion();
	  const keep=!!question?.draft.trim()&&question.draft===chat.state().draft;
	  // Hide protected material without cancelling an already-submitted reply.
	  invalidate({cancelMemoryJobs:false,preserveStoryResume:true});
	  if(question)clearPrivateView();
	  if(keep){
		$jude('text').value='';
		holdQuestion({...question,hiddenAt:Date.now()});
	  }
	}else if(!state.busy&&!state.locked)void restoreWithDraft(takeQuestion());
  });
  setMode('login');status('checking');void restore();
})();
