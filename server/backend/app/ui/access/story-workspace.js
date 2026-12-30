'use strict';
const STORY_CHAPTER_LIMIT = 12;
const STORY_FRAMES_PER_CHAPTER = 4;
const STORY_FRAME_LIMIT = STORY_CHAPTER_LIMIT * STORY_FRAMES_PER_CHAPTER;
const JUDE_FRAME_BATCH_LIMIT = 24;
const supportsFamilyMemoryLinks = chapterId => {
  const match = /^chapter-([1-9]\d*)$/.exec(chapterId);
  return match !== null && Number(match[1]) <= STORY_CHAPTER_LIMIT;
};
/* Library-private editorial workspace; publication uses protected APIs only. */
window.PhotoHouseStoryWorkspace = ({scope, readerBookmark, onStoryAccess, request, mediaURL, openAsset, onError, openAssistant, openFrameSearch, openRelatedAsset, savedRequest, draftRequest, community, titleRequest, relatedRequest, sourceAccessCheck, capture, voiceCapabilities, transcribe, canCapture=()=>true, reserveCapture=()=>null, claimCapture=()=>false, releaseCapture=()=>{}, stopAudioForCapture=()=>{}}) => {
  const $ = id => document.getElementById(id);
  const themes = ['everyday','trip','growing_up','birthday','grandparents','year_in_review'];
  const labels = {
    zh: {everyday:'日常里的光',trip:'一起去远方',growing_up:'慢慢长大',birthday:'生日时光',grandparents:'与祖辈在一起',year_in_review:'这一年',
      navStories:'回忆',navMedia:'照片与视频',navAlbums:'相册',navAssistant:'助手',eyebrow:'把片段，连成回忆',homeTitle:'值得慢慢看的时光',homeText:'挑选一些画面，添上家人的话，让回忆有自己的起承转合。',
      create:'编排一个故事',assistant:'和助手聊聊',select:'选择画面',selected:'已选择',selectionHelp:`最多 ${STORY_FRAME_LIMIT} 项，可编为 ${STORY_CHAPTER_LIMIT} 章。最后一章满后，加入新画面会新开一章。开头画面也是故事封面。`,
      title:'故事标题',titlePlaceholder:'为这段回忆起个名字',theme:'故事主题',outline:'整理章节',working:'正在整理画面与参考资料…',readerFrameGroup:'本章画面',readerPhoto:'照片',readerVideo:'视频',readerFrameLabel:(kind,position,total)=>`${kind} ${position} / ${total}`,readerFrameStatus:(kind,position,total)=>`当前画面：${kind} ${position} / ${total}`,readerFontGroup:'阅读字号',readerFontSmaller:'较小',readerFontDefault:'标准',readerFontLarger:'较大',
      draft:'故事草稿',draftHelp:'这是可编辑的章节提纲，尚未保存。参考资料不会自动变成事实；请补充自己的回忆。刷新、切换相册库或退出后草稿会清除。',
      chapters:'章节',chapterTitle:'章节标题',narration:'这一章的故事',references:'参考这章的资料',family:'家人写下的话',ai:'AI 观察 · 待核实',
      readerSources:'查看本章素材来源',sourceDisclaimer:'以下是本章引用的参考资料，不代表已核实事实。',sourceFamily:'家人提供的文字',sourceAI:'AI 观察 · 需核对',sourceByline:'原记录署名',sharedMemoryFromPhoto:'来源素材',chooseSources:'选择各章来源',sourceChoiceHelp:'启用后，每章只会引用本章勾选的画面文字或 AI 观察；请逐章检查，也可以全部不选。不会删改章节正文或单独链接的家人回忆。',sourceCount:n=>`已选择 ${n} / 最多 12 项`,sourceLimit:'每章最多引用 12 项资料。',sourceRefreshRequired:'参考资料已变化。请刷新并重新核对各章来源后再保存。',sourceRefreshAction:'刷新参考资料',sourceRefreshBusy:'正在刷新参考资料…',sourceRefreshFailed:'参考资料刷新失败。草稿仍保留，请重试。',sourceRefreshAcknowledge:'我已重新核对每一章的参考资料',sourceRefreshReady:'参考资料已更新。请逐章核对后勾选确认，再明确保存。',
      splitChapterAfter:n=>`在第 ${n} 个画面后分章`,mergeChapterNext:'与下一章合并',chapterStructureHelp:`只调整这个未保存草稿的分组。每个故事最多 ${STORY_CHAPTER_LIMIT} 章，每章最多 4 个画面；改动后请检查标题、正文和来源，再另行保存。`,chapterSplitLimit:`最多 ${STORY_CHAPTER_LIMIT} 章。当前分组未更改。`,chapterMergeLimit:'合并后每章最多 4 个画面。当前分组未更改。',chapterJoinTextLimit:'合并后的标题或正文超过长度限制。当前分组未更改。',chapterJoinSourceLimit:'合并后每章最多保留 12 项来源。当前分组未更改。',
      savedContributionRefs:'本章的家人回忆来源',sourceContribution:'家人回忆来源',editorRefLabel:'家人回忆来源',viewRef:'查看家人回忆',hideRef:'收起家人回忆',removeSavedRef:'移除此来源',refsUnavailable:'来源链接暂时无法核实。当前使用兼容保存；服务器支持时会沿用未变更章节中仍有效的链接。',refsRefreshUnavailable:'来源链接刷新失败；仍显示上次核实的链接。请重新打开已保存故事后再核对。',
      refText:'家人提供的文字',refTranscript:'AI 转写 · ',refPending:'转写尚未就绪。',refMissing:'目前没有可用的原始文字。',refUnavailable:'来源详情暂不可用，请稍后重试。',refLoading:'正在读取已保存的来源链接…',
      bookRefsLoading:'正在核实本章已保存的家人回忆来源…',bookRefsUnavailable:'本章来源链接暂不可用；故事正文仍可阅读。',bookRefsRetry:'重试核实来源',bookRefsAvailable:n=>`本章已核实 ${n} 条家人回忆来源链接；引用资料仍需核对。`,bookRefsAvailableNone:'本章没有已保存的家人回忆来源链接；如需依赖画面资料，请先核对素材来源。',
      unknown:'拍摄时间待补充',filename:'文件名日期 · 非拍摄证明',received:'收到日期 · 非拍摄证明',capture:'记录的拍摄日期',
      read:'沉浸预览',savedDraftingHandoff:'打开已保存故事并查看整理建议',export:'下载故事草稿',exported:'已下载草稿；这不会保存到相册库或发布到电视。',empty:'请先选择至少一个画面。',
      error:'暂时无法整理故事，请重试。',close:'返回',previous:'上一章',next:'下一章',video:'播放此视频',photo:'照片',choiceVideo:'视频',choiceFrame:'画面',
      onlyFirst:`默认选中前 ${STORY_FRAME_LIMIT} 个画面。取消一项后，可以换选这个相册里的其他画面。`,selectionTotal:n=>`共 ${n} 个可选画面`,framesPrevious:'上一组画面',framesNext:'下一组画面',framesPage:(first,last,total)=>`画面 ${first}–${last} / ${total}`,clearFrames:'清空选择',startWithFrame:'设为开头',selectFirst:`选择前 ${STORY_FRAME_LIMIT} 个画面`,selectionLimit:`每个故事最多 ${STORY_FRAME_LIMIT} 个画面。请先取消一项，再选择其他画面。`,moveEarlier:'向前移动',moveLater:'向后移动',chooseTheme:'从一个主题开始',ready:'章节提纲已准备好，可以编辑、预览或下载。',questionTitle:'让故事更像你们',
      previewMissing:'这个画面的预览暂不可用',retryPreview:'重试预览',previewChecking:'正在检查画面预览…',previewReady:'画面预览已载入。',selectionEmpty:'这页还没有可用的照片或视频。',leave:'草稿尚未下载，确定清除草稿并离开？'},
    en: {everyday:'Everyday light',trip:'Somewhere together',growing_up:'Growing up',birthday:'Birthday moments',grandparents:'With grandparents',year_in_review:'A year together',
      navStories:'Memories',navMedia:'Photos & videos',navAlbums:'Albums',navAssistant:'Assistant',eyebrow:'MOMENTS, CONNECTED',homeTitle:'Memories worth slowing down for.',homeText:'Choose a few frames, add your family’s words, and give a memory a beginning, a middle and an ending.',
      create:'Shape a story',assistant:'Talk to the assistant',select:'Choose the frames',selected:'selected',selectionHelp:`Choose up to ${STORY_FRAME_LIMIT} frames across ${STORY_CHAPTER_LIMIT} chapters. Adding frames to a full last chapter starts a new chapter. The opening frame is the story cover.`,
      title:'Story title',titlePlaceholder:'Give this memory a name',theme:'Story theme',outline:'Arrange chapters',working:'Gathering frames and references…',readerFrameGroup:'Frames in this chapter',readerPhoto:'Photo',readerVideo:'Video',readerFrameLabel:(kind,position,total)=>`${kind} ${position} of ${total}`,readerFrameStatus:(kind,position,total)=>`Current frame: ${kind} ${position} of ${total}`,readerFontGroup:'Reading size',readerFontSmaller:'Smaller',readerFontDefault:'Default',readerFontLarger:'Larger',
      draft:'Story draft',draftHelp:'This is an editable outline, not a saved story. References are not automatically facts. Add what you remember. Refreshing, switching libraries or signing out clears this draft.',
      chapters:'Chapters',chapterTitle:'Chapter title',narration:'The story in this chapter',references:'References for this chapter',family:'Family words',ai:'AI observation · verify',
      readerSources:'View sources for this chapter',sourceDisclaimer:'These are references cited for this chapter; they are not verified facts.',sourceFamily:'Family-provided wording',sourceAI:'AI observation · verify',sourceByline:'Original byline',sharedMemoryFromPhoto:'Source item',chooseSources:'Choose sources for each chapter',sourceChoiceHelp:'After opting in, each chapter uses only its checked frame wording or AI observations. Review every chapter; you can leave all unchecked. This does not change chapter text or separately linked family memories.',sourceCount:n=>`Selected ${n} / up to 12`,sourceLimit:'A chapter can cite up to 12 references.',sourceRefreshRequired:'References changed. Refresh and review each chapter’s sources before saving.',sourceRefreshAction:'Refresh references',sourceRefreshBusy:'Refreshing references…',sourceRefreshFailed:'Could not refresh references. Your draft is kept; try again.',sourceRefreshAcknowledge:'I reviewed the updated references for every chapter',sourceRefreshReady:'References are updated. Review each chapter, check to confirm, then save explicitly.',
      splitChapterAfter:n=>`Split after frame ${n}`,mergeChapterNext:'Merge with next chapter',chapterStructureHelp:`These controls change grouping in this unsaved draft only. A story can have up to ${STORY_CHAPTER_LIMIT} chapters, with up to 4 frames each. Review titles, wording and sources before saving separately.`,chapterSplitLimit:`A story can have up to ${STORY_CHAPTER_LIMIT} chapters. No change was made.`,chapterMergeLimit:'A chapter can have up to 4 frames after merging. No change was made.',chapterJoinTextLimit:'The merged title or wording exceeds its limit. No change was made.',chapterJoinSourceLimit:'A chapter can keep up to 12 sources after merging. No change was made.',
      savedContributionRefs:'Family memory sources for this chapter',sourceContribution:'Family memory source',editorRefLabel:'Family memory source',viewRef:'View family memory',hideRef:'Hide family memory',removeSavedRef:'Remove this source',refsUnavailable:'Source links could not be verified. Saving uses the compatible story request; a supporting server may carry forward valid links for unchanged chapters.',refsRefreshUnavailable:'The source-link refresh failed. Previously verified links remain visible; reopen the saved story to check them again.',
      refText:'Family-provided wording',refTranscript:'AI transcript · ',refPending:'The transcript is not ready yet.',refMissing:'No original wording is available.',refUnavailable:'Source details are unavailable. Try again later.',refLoading:'Loading saved source links…',
      bookRefsLoading:'Checking this chapter’s saved family-memory links…',bookRefsUnavailable:'Chapter source links are unavailable. You can still read the story.',bookRefsRetry:'Retry source check',bookRefsAvailable:n=>`${n} saved family-memory source link${n===1?'':'s'} checked for this chapter. The cited material still needs review.`,bookRefsAvailableNone:'No saved family-memory source links were found for this chapter. Review any frame references before relying on them.',
      unknown:'Capture date to add',filename:'Filename date · not proof of capture',received:'Received date · not proof of capture',capture:'Recorded capture date',
      read:'Immersive preview',savedDraftingHandoff:'Open the saved story and check drafting suggestions',export:'Download story draft',exported:'Draft downloaded; it was not saved to the library or published to TV.',empty:'Choose at least one frame first.',
      error:'The story could not be arranged. Please try again.',close:'Back',previous:'Previous chapter',next:'Next chapter',video:'Play this video',photo:'Photo',choiceVideo:'Video',choiceFrame:'Moment',
      onlyFirst:`The first ${STORY_FRAME_LIMIT} frames are selected. Uncheck one to choose another frame from this album.`,selectionTotal:n=>`${n} available frames`,framesPrevious:'Previous frames',framesNext:'Next frames',framesPage:(first,last,total)=>`Frames ${first}–${last} / ${total}`,clearFrames:'Clear selection',startWithFrame:'Start here',selectFirst:`Select the first ${STORY_FRAME_LIMIT} frames`,selectionLimit:`A story can contain up to ${STORY_FRAME_LIMIT} frames. Uncheck one before selecting another.`,moveEarlier:'Move earlier',moveLater:'Move later',chooseTheme:'Start with a theme',ready:'Your outline is ready to edit, preview or download.',questionTitle:'Make the story yours',
      previewMissing:'This frame’s preview is unavailable',retryPreview:'Retry preview',previewChecking:'Checking the frame preview…',previewReady:'Frame preview loaded.',selectionEmpty:'There are no available photos or videos on this page.',leave:'This draft has not been downloaded. Clear it and leave?'}
  };
  Object.assign(labels.zh,{savedEyebrow:'家人共同留下的时光',savedHeading:'我们的故事',refresh:'刷新',moreStories:'更多故事',savedEmpty:'还没有保存的故事。选几个画面，写下你们的回忆。',savedThemeFilter:'按主题浏览已保存故事',savedThemeAll:'全部主题',savedThemeEmpty:'这个主题下还没有保存的故事。',savedThemeViewAll:'查看全部故事',savedThemeCreate:'编排一个故事',savedLoading:'正在打开故事…',savedUnavailable:'已保存故事暂不可用，请稍后重试。',saveMemory:'保存到相册库',savingMemory:'正在保存…',savedMemory:'已保存到这个相册库，可以随时回来继续。',saveFailed:'保存结果尚未确认。请重试相同保存；也可先下载保留草稿。',saveConflict:'故事或参考资料已有变化。你的文字已保留，请下载草稿或重新打开已保存版本。',reloadMemory:'重新打开已保存版本',playStory:'慢慢播放',pauseStory:'暂停播放',contribute:'补充这张照片的回忆',related:'和助手找更多片段',savedDraft:'已保存故事 · 待核实',privateHelp:'与这个相册库的家人分享，不会自动发布到电视。',savedHelp:'已保存到这个相册库。修改章节后请再次保存；家人的话和 AI 观察仍作为独立参考。',readOnly:'你可以阅读这个故事。只有作者或相册库主人可以修改。',savedMeta:'个画面',chaptersMeta:'章',retrySave:'重试相同保存',needsTitle:'请先为这段回忆起一个标题。',textTooLong:'这一章的文字超过 6000 字节，请缩短后再保存；原稿未改动。',readStory:'阅读故事',backStories:'返回故事列表',editStory:'编辑故事'});
  Object.assign(labels.en,{savedEyebrow:'MOMENTS YOUR FAMILY KEEPS',savedHeading:'Our stories',refresh:'Refresh',moreStories:'More stories',savedEmpty:'No saved stories yet. Choose a few frames and add what you remember.',savedThemeFilter:'Browse saved stories by theme',savedThemeAll:'All themes',savedThemeEmpty:'No saved stories under this theme yet.',savedThemeViewAll:'View all stories',savedThemeCreate:'Create a story',savedLoading:'Opening stories…',savedUnavailable:'Saved stories are unavailable. Please try again.',saveMemory:'Save to library',savingMemory:'Saving…',savedMemory:'Saved in this library. Come back whenever you like.',saveFailed:'The save is not confirmed. Retry the same save, or download a copy of your draft.',saveConflict:'The story or its references changed. Your words are kept; download your draft or reopen the saved version.',reloadMemory:'Reopen saved version',playStory:'Play slowly',pauseStory:'Pause',contribute:'Add a memory to this photo',related:'Find more moments with the assistant',savedDraft:'Saved story · review',privateHelp:'Shared with this library; not automatically published to TV.',savedHelp:'Saved in this library. Save again after changing chapters. Family words and AI observations remain separate references.',readOnly:'You can read this story. Only its author or a library owner can edit it.',savedMeta:'frames',chaptersMeta:'chapters',retrySave:'Retry same save',needsTitle:'Give this memory a title before saving.',textTooLong:'A chapter exceeds 6000 UTF-8 bytes. Shorten it before saving; your draft is kept.',readStory:'Read story',backStories:'Back to stories',editStory:'Edit story'});
  Object.assign(labels.zh,{autoRefinement:'本地 AI 整理建议 · 待核对',autoRefinementHelp:'由本地 AI 整理，不会发送到云端。先对照原文核实；审核通过后仍可编辑，点击保存才会更新故事。',autoRefinementLoading:'正在检查整理建议…',autoRefinementQueued:'整理任务已排队。稍后会自动检查；你也可以手动刷新。',autoRefinementWorking:'正在整理故事…',autoRefinementReady:'整理建议已就绪，等待你核对。',autoRefinementFailed:'整理建议暂不可用。原故事保持不变。',autoRefinementRefresh:'刷新建议',autoRefinementReview:'在阅读器中核对并带入编辑',autoRefinementAdopt:'审核通过，带入编辑',autoRefinementOriginal:'当前保存的原文',autoRefinementSuggestion:'整理建议',autoRefinementTitleKept:'原标题保留',autoRefinementQuestions:'建议核对的问题',autoRefinementSaveHelp:'带入编辑后仍需检查并点击“保存到相册库”。',autoRefinementStart:'整理这个故事',autoRefinementStartWorking:'正在提交整理任务…',autoRefinementStartFailed:'无法提交整理任务；原故事保持不变。'});
  Object.assign(labels.en,{autoRefinement:'Local AI story suggestion · review',autoRefinementHelp:'Arranged by local AI without sending text to the cloud. Compare it with the original, approve it for editing, then choose Save to update the story.',autoRefinementLoading:'Checking the story suggestion…',autoRefinementQueued:'The suggestion is queued. It will be checked automatically; you can also refresh it manually.',autoRefinementWorking:'The story is being arranged…',autoRefinementReady:'The suggestion is ready for your review.',autoRefinementFailed:'The suggestion is unavailable. The original story is unchanged.',autoRefinementRefresh:'Refresh suggestion',autoRefinementReview:'Review and bring into the reader',autoRefinementAdopt:'Approve and edit',autoRefinementOriginal:'Currently saved wording',autoRefinementSuggestion:'Suggested wording',autoRefinementTitleKept:'Original title kept',autoRefinementQuestions:'Questions to review',autoRefinementSaveHelp:'After bringing it into the editor, review it and choose Save to library separately.',autoRefinementStart:'Refine this story',autoRefinementStartWorking:'Submitting the refinement request…',autoRefinementStartFailed:'The request could not be submitted. The original story is unchanged.'});
  Object.assign(labels.zh,{dictateChapter:'录音讲这一章',dictationStop:'结束录音并转写',dictationCancel:'取消录音',dictationWait:'正在检查语音服务…',dictationStarting:'正在等待麦克风权限…',dictationRecording:'正在录音。结束后会先显示可编辑的转写。',dictationTranscribing:'正在转写录音…',dictationTranscript:'转写内容（可编辑）',dictationHelp:'录音仅用于本次转写，不会作为原始家庭录音保存；语音服务会保留 30 天的识别文字和状态记录。请核对并明确添加转写，再检查并另行保存故事。',dictationAdd:'添加到本章',dictationDiscard:'丢弃转写',dictationCancelSession:'取消并丢弃',dictationAdded:'已添加到本章文字；请检查并另行保存故事。',dictationNeedResolve:'请先添加或丢弃待处理的转写，再继续此操作。',dictationOverflow:'文字超过 6000 UTF-8 字节。原章节文字和完整转写都已保留，请缩短后再添加。',dictationInvalidTranscript:'转写内容含无效字符或超过 64 KiB，请修改后重试。',dictationUnavailable:'语音转写暂不可用。章节文字仍保留。',dictationDenied:'语音权限或服务访问被拒绝。',dictationPermission:'麦克风权限不可用。请检查浏览器权限后重试。',dictationCaptureError:'录音未能开始或完成；章节文字仍保留。',dictationAsrError:'转写未能完成；章节文字仍保留。',dictationBusy:'请先结束其他录音或语音任务。',dictationEmpty:'没有可供核对的转写内容。'});
  Object.assign(labels.en,{dictateChapter:'Dictate this chapter',dictationStop:'Stop and transcribe',dictationCancel:'Cancel recording',dictationWait:'Checking voice availability…',dictationStarting:'Waiting for microphone permission…',dictationRecording:'Recording. Stop to review an editable transcript.',dictationTranscribing:'Transcribing the recording…',dictationTranscript:'Transcript (editable)',dictationHelp:'Audio is used only for this transcription and is not saved as an original family recording. The voice service keeps recognized text and status receipts for 30 days. Review and explicitly add the transcript, then review and save the story separately.',dictationAdd:'Add to chapter',dictationDiscard:'Discard transcript',dictationCancelSession:'Cancel and discard',dictationAdded:'Added to chapter wording. Review it and save the story separately.',dictationNeedResolve:'Add or discard the pending transcript before continuing.',dictationOverflow:'The text exceeds 6,000 UTF-8 bytes. Both the chapter wording and full transcript are kept; shorten it before adding.',dictationInvalidTranscript:'The transcript contains invalid characters or exceeds 64 KiB. Edit it and try again.',dictationUnavailable:'Voice transcription is unavailable. Your chapter wording is kept.',dictationDenied:'Microphone permission or voice-service access was denied.',dictationPermission:'Microphone permission is unavailable. Check browser permission and try again.',dictationCaptureError:'Recording did not start or finish. Your chapter wording is kept.',dictationAsrError:'Transcription did not finish. Your chapter wording is kept.',dictationBusy:'Finish the other recording or voice task first.',dictationEmpty:'There is no transcript to review.'});
  Object.assign(labels.zh,{autoRefinementDeferred:'资料暂时忙碌，稍后会继续检查本地 AI 建议。',autoRefinementKeep:'保留原文',autoRefinementKept:'已保留原文，AI 建议未保存。',autoRefinementReopen:'重新审核建议',appliedToDraft:'已带入草稿',editedChapter:(number,title)=>`第 ${number} 章 · ${title}`});
  Object.assign(labels.en,{autoRefinementDeferred:'Context is temporarily busy. The local AI suggestion will be checked again shortly.',autoRefinementKeep:'Keep original',autoRefinementKept:'The original is kept. The AI suggestion was not saved.',autoRefinementReopen:'Review suggestion again',appliedToDraft:'Applied to draft',editedChapter:(number,title)=>`Chapter ${number} · ${title}`});
  labels.zh.savedNewer='已保存到这个相册库。家人随后修改了故事，现已打开最新版本。';
  labels.en.savedNewer='Saved in this library. Your family changed the story afterward; the latest version is now open.';
  Object.assign(labels.zh,{guideStart:'讲一个故事',guideEmptyTitle:'让第一则故事，从几个画面开始',guideEmptyHelp:'选一些相关的照片或视频，写下或口述你记得的事，再检查后保存。照片上的原始回忆会保持独立。',guideProgress:'故事编排进度',guideStepFrames:'挑选画面',guideStepWords:'讲述回忆',guideStepReview:'检查保存',guideFrames:'挑选画面',guideWords:'讲述回忆',guideReview:'检查与保存',guideFramesHelp:'先挑几个属于这段回忆的画面，也可以只选一个。顺序和开头由你决定；下一步不会保存故事。',guideWordsHelp:'先在开篇写一句你记得的事，也可以录音、检查转写后再加入。共同的回忆写在开篇即可，其他章节可以稍后补充。',guideReviewHelp:'核对标题、顺序和正文。预览只是查看；只有点击“保存到相册库”，这个相册库的成员才能看到这则故事。',guideNext:'下一步：讲述回忆',guideToReview:'下一步：检查故事',guideBack:'上一步',guideAdvanced:'使用完整编排界面',guideDraftOnly:'待保存的故事草稿',guideSources:'请核对画面与素材来源；AI 观察不是已确认的事实。新增文字会保存为故事正文，不会改写照片原始回忆，也不会自动复制到每张照片。',guideNoWords:'这一章还没有正文，可以返回补充。',guideCount:(frames,chapters)=>`${frames} 个画面 · ${chapters} 章`});
  Object.assign(labels.en,{guideStart:'Tell a story',guideEmptyTitle:'Start your first story with a few moments',guideEmptyHelp:'Choose related photos or videos, write or dictate what you remember, then review and save. Original photo memories stay separate.',guideProgress:'Story creation progress',guideStepFrames:'Choose',guideStepWords:'Tell',guideStepReview:'Review',guideFrames:'Choose moments',guideWords:'Tell your memory',guideReview:'Review and save',guideFramesHelp:'Choose a few moments from this memory, or start with one. You choose their order and opening. Next does not save a story.',guideWordsHelp:'Start with one sentence in the opening, or record, review the transcript and add it. Keep a shared memory in the opening; you can add other chapters later.',guideReviewHelp:'Check the title, order and wording. Preview only displays the draft. Members of this library can see the story only after you choose Save to library.',guideNext:'Next: tell your memory',guideToReview:'Next: review the story',guideBack:'Back',guideAdvanced:'Use the full editor',guideDraftOnly:'Unsaved story draft',guideSources:'Check the moments and their sources. AI observations are not verified facts. New wording is saved as story text; it does not rewrite original photo memories or copy itself to every photo.',guideNoWords:'This chapter has no wording yet. Go back to add some.',guideCount:(frames,chapters)=>`${frames} ${frames===1?'moment':'moments'} · ${chapters} ${chapters===1?'chapter':'chapters'}`});
  let guide=null,shelfReady=false;
  Object.assign(labels.zh,{guideNarrativePlaceholder:'那天发生了什么？你最记得哪个细节？',guideNeedsWords:'先留下一句你记得的事，可以输入，也可以录音转写后加入。'});
  Object.assign(labels.en,{guideNarrativePlaceholder:'What happened that day? Which detail stays with you?',guideNeedsWords:'Leave one sentence you remember. Type it, or record, review and add the transcript.'});
  Object.assign(labels.zh,{addContribution:'添加家人回忆来源',contributionSourceHelp:'这里只保存来源链接，不会复制或改写家人的原始文字或录音。保存故事前，可先查看已选来源。',candidatePanelTitle:'选择已接受的家人回忆',candidateLoading:'正在读取可用来源…',candidateEmpty:'本章没有可添加的已接受来源。',candidateFailed:'暂时无法读取可添加来源。当前草稿和已核实链接均已保留。',candidateRetry:'重试读取来源',candidateMore:'更多来源',candidateCancel:'取消选择',candidateAdded:'已添加来源链接；请保存故事以保留更改。',candidateAlreadyAdded:'本章已引用这条来源。',candidateLimit:'每章最多添加 12 条家人回忆来源。',candidateKindText:'文字回忆',candidateKindAudio:'录音回忆',candidateSubmitted:'提交于 ',candidateDate:d=>d?new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'medium'}).format(d):'日期待补充'});
  Object.assign(labels.en,{addContribution:'Add family memory source',contributionSourceHelp:'This saves a source link only. It does not copy or rewrite the family member’s original words or recording. Review selected sources before saving the story.',candidatePanelTitle:'Choose an accepted family memory',candidateLoading:'Loading available sources…',candidateEmpty:'There are no accepted sources available for this chapter.',candidateFailed:'Available sources could not be loaded. Your draft and verified links are kept.',candidateRetry:'Retry loading sources',candidateMore:'More sources',candidateCancel:'Cancel selection',candidateAdded:'Source link added. Save the story to keep the change.',candidateAlreadyAdded:'This chapter already cites that source.',candidateLimit:'A chapter can link up to 12 family memories.',candidateKindText:'Written memory',candidateKindAudio:'Recorded memory',candidateSubmitted:'Submitted ',candidateDate:d=>d?new Intl.DateTimeFormat('en',{dateStyle:'medium',timeStyle:'medium'}).format(d):'Date unavailable'});
  let shelf=[], shelfPage=1, shelfLoad=0, shelfBinding=null, shelfTheme=null, canCreate=false, pendingSave=null, playTimer=null, playing=false, bookReader=null, narrationEpoch=0, narrationState=null;
  let shelfQuery='', titleSearchAvailable=false;
  const shelfSearchForm=$('saved-memory-search'), shelfSearchInput=$('saved-memory-search-title'), shelfSearchClear=$('saved-memory-search-clear');
  // Ordinary reading positions live only in memory. The separate tab
  // bookmark below requires an explicit choice in a saved story.
  const bookPositions=new Map();
  const savedStoryPositions=new Map();
  let galleryItems=[], items=[], selectionPage=0, selected=new Set(), draft=null, generation=0, busy=false, chapter=0, frame=0, dirty=false, downloaded=false, readerFromShelf=false,readerMountEpoch=0;
  let appliedDraft=null;
  let autoRefinementReview=null;
  let autoRefinementDismissed=null,autoRefinementJob=null,autoRefinementOriginal=null,autoRefinementTimer=null,autoRefinementAttempts=0,autoRefinementCapability=null,autoRefinementMayStart=false,autoRefinementQueueing=null,autoRefinementQueueError=false,skipAutoRefinementSave=null;
  // Proposal source IDs outside the per-asset evidence set and accepted
  // contribution-reference contract get a volatile review note beside this draft.
  let proposalReferenceWarnings=new Map();
  let titleView=null,titleEpoch=0,titleComposing=false,openingTitleView=null;
  const SOURCE_POLICY='chapter_sources_v1';
  let sourceCapabilities=null,sourceCapabilityEpoch=0,sourceReviewOptedIn=false,sourceProfileLoaded=false;
  const draftPreparation={capability:null,capabilityEpoch:0,pending:null,proposal:null,reviewedFingerprint:null,expiresTimer:null,editing:false,notice:null};
  let draftDirectionCandidate=null;
  let sourceRefreshEpoch=0,sourceRefreshRequired=false,sourceRefreshPending=false,sourceRefreshNeedsAcknowledgement=false,sourceRefreshAcknowledged=false,sourceRefreshUI=null;
  let dictation=null,dictationEpoch=0;
  let localStore=null,localRecord=null,activeLocalRevision=null,localEpoch=0,localBusy=false,localError=false,localStatus='',localReviewRequired=false,localReviewVisible=false;
  let outlineScaffolding=new Set(),authoredNarrations=new WeakSet();
  let localStoreReady=Promise.resolve(null);
  try{localStoreReady=Promise.resolve(window.PhotoHouseStoryDraftStore?.create()).then(value=>(localStore=value||null)).catch(()=>null);}catch{}
  const sourceReviewAvailable=()=>sourceCapabilities?.source_policy===SOURCE_POLICY;
  function loadSourceCapabilities(owner,ticket){
    if(!savedRequest)return Promise.resolve(null);
    const epoch=++sourceCapabilityEpoch,library=encodeURIComponent(owner.library);
    return savedRequest(`/story-workspace/source-capabilities?library=${library}`).then(value=>{
      if(epoch!==sourceCapabilityEpoch||!current(ticket,owner))return null;
      sourceCapabilities=value&&Object.keys(value).sort().join(',')==='max_sources_per_chapter,needs_review,source_policy,version'&&value.version===1&&value.source_policy===SOURCE_POLICY&&value.max_sources_per_chapter===12&&value.needs_review===true?value:null;
      if(draft&&$('story-workspace').open)refreshSourceControls();
      return sourceCapabilities;
    }).catch(async error=>{
      if(epoch!==sourceCapabilityEpoch||!current(ticket,owner))return null;
      sourceCapabilities=null;
      if(error?.status===401){onError(error);return null;}
      if(error?.status!==403)return null;
      if(typeof sourceAccessCheck!=='function'){onError(error);return null;}
      let authorized=null;
      try{authorized=await sourceAccessCheck(owner);}catch(checkError){
        if(epoch===sourceCapabilityEpoch&&current(ticket,owner)&&checkError?.status===401)onError(checkError);
        return null;
      }
      if(epoch!==sourceCapabilityEpoch||!current(ticket,owner))return null;
      if(authorized===false)onError(error);
      return null;
    });
  }
  Object.assign(labels.zh,{titleAssist:'帮我起个标题',titleAssistHelp:'根据章节草稿与参考资料提出候选标题。选择后仍可修改，不会自动保存。',titleAssistWorking:'正在想几个标题…',titleAssistEmpty:'还没有合适的候选标题，可以补充回忆后再试。',titleAssistFailed:'标题建议暂不可用，你仍可修改标题并保存故事。',titleAssistReview:'AI 标题建议 · 请核对',titleAssistSources:'查看依据',titleAssistDraft:'章节草稿',titleAssistFrame:'画面'});
  Object.assign(labels.en,{titleAssist:'Suggest a title',titleAssistHelp:'Suggest titles from chapter drafts and references. Choose one, then edit it if needed. Nothing is saved automatically.',titleAssistWorking:'Thinking of a few titles…',titleAssistEmpty:'No suitable title yet. Add more context and try again.',titleAssistFailed:'Title suggestions are unavailable. You can still edit the title and save your story.',titleAssistReview:'AI title suggestions · review',titleAssistSources:'View references',titleAssistDraft:'Chapter draft',titleAssistFrame:'Frame'});
  function invalidateTitles(){titleEpoch++;if(titleView){titleView.busy=false;titleView.choices.replaceChildren();titleView.status.textContent='';titleView.action.disabled=frozen()||sourceRefreshPending||titleComposing;}queueMicrotask(syncOpeningTitle);}
  function titleSnapshot(){return JSON.stringify([draft?.selection_revision,draft?.theme,draft?.language,draft?.items.map(i=>i.id),sourceReviewOptedIn,draft?.chapters.map(c=>({id:c.id,title:c.title,...(sourceReviewOptedIn?{asset_ids:c.asset_ids}:{}),narration:c.narration,evidence_ids:c.evidence_ids})),$('story-workspace-title').value]);}
  Object.assign(labels.zh,{openingTitle:'用章节开头做标题',openingTitleHelp:'取自你正在编辑的章节文字。使用后仍可修改，不会自动保存。',openingTitleUse:'用作标题',openingTitleChapter:'来自篇章'});
  Object.assign(labels.en,{openingTitle:'Title from a chapter opening',openingTitleHelp:'Taken from the chapter text you are editing. You can edit the title afterward; nothing is saved automatically.',openingTitleUse:'Use as title',openingTitleChapter:'From chapter'});
  function chapterOpeningTitle(){
    if(!draft||draft.saved)return null;
    const index=draft.chapters.findIndex(c=>authoredNarrations.has(c)&&c.narration.trim());
    if(index<0)return null;
    const section=draft.chapters[index],line=section.narration.split(/\r\n|[\r\n]/u).find(value=>value.trim());
    if(!line||/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(line))return null;
    const chars=Array.from(line);let end=chars.length;
    for(let i=0;i<chars.length;i++)if('。！？!?'.includes(chars[i])||(chars[i]==='.'&&(i===chars.length-1||/\s/u.test(chars[i+1])))){end=i+1;break;}
    const title=chars.slice(0,end).join('').trim();
    if(!title||!validText(title,80)||new TextEncoder().encode(title).length>640)return null;
    return {title,index,chapterId:section.id,snapshot:titleSnapshot()};
  }
  function openingTitleCurrent(view){return openingTitleView===view&&view.section.isConnected&&draft===view.story&&current(view.ticket,view.owner)&&$('story-workspace').open;}
  function syncOpeningTitle(){
    const view=openingTitleView;if(!view||!openingTitleCurrent(view))return;
    const candidate=chapterOpeningTitle();view.section.hidden=!candidate;
    if(!candidate){view.content.replaceChildren();view.key=null;return;}
    const disabled=frozen()||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||titleComposing||Boolean(dictation)||scope().locked;
    const key=JSON.stringify([candidate.snapshot,scope().language]);
    if(view.key===key&&view.use?.isConnected){view.use.disabled=disabled;return;}
    // A newly rendered action owns its captured wording and editor snapshot.
    // Retained controls cannot apply a later chapter's opening or replace a newer title.
    const quote=node('p',candidate.title,'story-opening-title-text'),source=node('small',`${text('openingTitleChapter')} ${candidate.index+1}`),use=button(text('openingTitleUse'),()=>{
      if(!openingTitleCurrent(view)||!use.isConnected||frozen()||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||titleComposing||dictation||scope().locked||candidate.snapshot!==titleSnapshot())return;
      const fresh=chapterOpeningTitle();if(!fresh||fresh.title!==candidate.title||fresh.chapterId!==candidate.chapterId)return;
      $('story-workspace-title').value=candidate.title;view.story.title=candidate.title;dirty=true;downloaded=false;invalidateDraftReview();
      invalidateTitles();syncLocalControls();$('story-workspace-title').focus();
    });
    use.className='quiet story-opening-title-use';use.disabled=disabled;view.key=key;view.use=use;
    view.heading.textContent=text('openingTitle');view.help.textContent=text('openingTitleHelp');view.content.replaceChildren(source,quote,use);
  }
  function mountOpeningTitle(root){
    openingTitleView=null;if(!draft||draft.saved)return;
    const section=node('section',undefined,'story-opening-title'),heading=node('h3'),help=node('p',undefined,'fine'),content=node('div');section.hidden=true;section.append(heading,help,content);root.append(section);
    openingTitleView={section,heading,help,content,story:draft,owner:{...scope()},ticket:generation};syncOpeningTitle();
  }
  function mountTitleAssistance(root){
    invalidateTitles();titleView=null;
    if(!titleRequest||!draft||readOnly())return;
    const owner={...scope()},ticket=generation,story=draft,section=node('section',undefined,'story-title-assistance');section.hidden=true;
    const action=button(text('titleAssist'),()=>void suggestTitles()),help=node('p',text('titleAssistHelp'),'fine'),status=node('p'),choices=node('div');
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');choices.className='story-title-choices';section.append(action,help,status,choices);root.append(section);
    const view={section,action,status,choices,busy:false};titleView=view;
    void titleRequest('/story-workspace/title-capabilities').then(value=>{
      if(!current(ticket,owner)||draft!==story||titleView!==view)return;
      if(value?.version!==1||typeof value.enabled!=='boolean'||value.max_suggestions!==3||value.needs_review!==true)return;
      section.hidden=!value.enabled;action.disabled=frozen()||sourceRefreshPending||titleComposing;
    }).catch(()=>{}); // An unavailable optional feature must not block writing.
  }
  async function suggestTitles(){
    const view=titleView;if(!view||view.section.hidden||view.busy||frozen()||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||titleComposing||scope().locked||!draft||!dictationGuard())return;
    const owner={...scope()},ticket=generation,story=draft,epoch=++titleEpoch,snapshot=titleSnapshot();
    const valid=()=>current(ticket,owner)&&draft===story&&titleView===view&&titleEpoch===epoch&&!frozen()&&!sourceRefreshPending&&!sourceRefreshRequired&&(!sourceRefreshNeedsAcknowledgement||sourceRefreshAcknowledged)&&!titleComposing&&titleSnapshot()===snapshot&&$('story-workspace').open;
    view.busy=true;view.action.disabled=true;view.choices.replaceChildren();view.status.textContent=text('titleAssistWorking');syncChapterStructureAvailability();
    try{
      const titlePath='/story-workspace/title-suggestions'+(sourceReviewOptedIn?'?source_review=1':'');
      const titleCall=sourceReviewOptedIn?savedRequest:titleRequest;
      const result=await titleCall(titlePath,{method:'POST',body:{...(sourceReviewOptedIn?{source_policy:SOURCE_POLICY}:{}),asset_ids:story.items.map(i=>i.id).join(','),theme:story.theme,language:story.language,selection_revision:story.selection_revision,chapters:JSON.stringify(story.chapters.map(c=>({id:c.id,narration:c.narration,...(sourceReviewOptedIn?{asset_ids:[...c.asset_ids],evidence_ids:[...c.evidence_ids]}:{})})))}});
      if(!valid())return;
      const selectedEvidence=sourceReviewOptedIn?new Set(story.chapters.flatMap(c=>c.evidence_ids)):null;
      const refs=new Set([...story.items.flatMap(i=>i.evidence.filter(e=>e.text.trim()&&(!selectedEvidence||selectedEvidence.has(e.id))).map(e=>e.id)),...story.chapters.filter(c=>c.narration.trim()).map(c=>'draft-'+c.id)]);
      if(!result||Object.keys(result).sort().join(',')!=='needs_review,selection_revision,titles,version'||result.version!==1||result.selection_revision!==story.selection_revision||result.needs_review!==true||!Array.isArray(result.titles)||result.titles.length>3||new Set(result.titles.map(t=>t?.text)).size!==result.titles.length||result.titles.some(t=>!t||Object.keys(t).sort().join(',')!=='source_ids,text'||!validText(t.text,160)||!t.text.trim()||/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(t.text)||new TextEncoder().encode(t.text).length>640||!Array.isArray(t.source_ids)||!t.source_ids.length||new Set(t.source_ids).size!==t.source_ids.length||t.source_ids.some(id=>!refs.has(id))))throw new Error('Invalid title suggestions');
      view.status.textContent=text(result.titles.length?'titleAssistReview':'titleAssistEmpty');
      for(const candidate of result.titles){const row=node('div'),choose=button(candidate.text,()=>{
        if(!valid())return;$('story-workspace-title').value=candidate.text;story.title=candidate.text;dirty=true;downloaded=false;invalidateDraftReview();invalidateTitles();syncLocalControls();$('story-workspace-title').focus();
      });choose.className='quiet story-title-choice';const sources=node('details',undefined,'story-title-sources');sources.append(node('summary',text('titleAssistSources')));for(const id of candidate.source_ids){const draftChapter=story.chapters.find(c=>'draft-'+c.id===id),item=story.items.find(i=>i.evidence.some(e=>e.id===id)),evidence=item?.evidence.find(e=>e.id===id);const label=draftChapter?`${text('titleAssistDraft')} · ${story.chapters.indexOf(draftChapter)+1}`:`${text(evidence.source==='family'?'family':'ai')} · ${text('titleAssistFrame')} ${item.id}`;const entry=node('article');entry.dataset.titleSourceId=id;entry.append(node('small',label),node('p',Array.from(draftChapter?.narration||evidence.text).slice(0,180).join(''),'fine'));sources.append(entry);}row.append(choose,sources);view.choices.append(row);}
    }catch(error){if(valid())view.status.textContent=text('titleAssistFailed');}
    finally{if(titleView===view&&titleEpoch===epoch){view.busy=false;view.action.disabled=frozen()||sourceRefreshPending||titleComposing;syncChapterStructureAvailability();}}
  }
  // Opaque contribution IDs only. This volatile sidecar never changes the exact
  // v1 story draft payload returned by the existing saved-story endpoint.
  let contributionRefs=null,refsLoadEpoch=0;
  const contributionCandidateViews=new WeakMap();
  const text = key => labels[scope().language==='en'?'en':'zh'][key] || key;
  Object.assign(labels.zh,{storyDraftHeading:'用已选择的资料准备故事',storyDraftHelp:'只使用已选择的画面和逐章勾选的资料。AI 文字会放入章节正文；故事标题和章节标题仍由你决定。核对后再另行保存。',storyDraftDirection:'写作方向（可选）',storyDraftUseDirection:'将我在助手中的最近消息用作起点',storyDraftDirectionKept:'已复制到写作方向，可继续编辑。',storyDraftDirectionNoOverwrite:'先清空写作方向，再使用助手消息；已有文字未改动。',storyDraftPrepare:'准备故事草稿',storyDraftCancel:'取消并清除生成内容',storyDraftRetry:'用同一请求重试',storyDraftReview:'我已核对 AI 草稿、章节和引用来源',storyDraftAIProse:'AI 生成文字 · 待核对',storyDraftOriginal:'查看原始文字',storyDraftOriginalEmpty:'原始章节没有文字。',storyDraftQuestions:'AI 提出的回忆问题 · 请核对',sourceFamilyNote:'家人留言',sourceAICaption:'AI 画面说明',sourceFamilyEditedCaption:'家人修改的画面说明',storyDraftNeedSources:'请先启用来源核对，并逐章选择资料；可以留空。',storyDraftWorking:'正在准备故事草稿…',storyDraftReady:'AI 草稿已加入章节正文，请核对内容与引用。',storyDraftReviewRequired:'请先勾选已核对，再明确保存。',storyDraftExpired:'AI 草稿已过期并清除；原有手写内容已恢复。',storyDraftCancelled:'生成草稿已清除；原有手写内容已恢复。',storyDraftFailed:'暂时无法准备草稿。原有章节内容已保留。',storyDraftConflict:'所选资料或故事版本已变化。请刷新并重新核对来源后再准备。',storyDraftCitation:'引用来源',storyDraftExpiry:'草稿有效至',storyDraftUnavailable:'故事草稿准备当前不可用。',storyDraftNoFallback:'不会自动切换服务或重试。'});
  Object.assign(labels.en,{storyDraftHeading:'Prepare a story from selected sources',storyDraftHelp:'Uses only selected frames and sources checked for each chapter. AI wording goes into chapter bodies; you keep control of the story and chapter titles. Review it before saving.',storyDraftDirection:'Writing direction (optional)',storyDraftUseDirection:'Use my latest assistant-chat message as a starting point',storyDraftDirectionKept:'Copied into writing direction; you can edit it.',storyDraftDirectionNoOverwrite:'Clear the writing direction before using your assistant-chat message. Existing text was kept.',storyDraftPrepare:'Prepare story draft',storyDraftCancel:'Cancel and clear generated wording',storyDraftRetry:'Retry the same request',storyDraftReview:'I reviewed the AI draft, chapters and citations',storyDraftAIProse:'AI-generated wording · pending review',storyDraftOriginal:'View original wording',storyDraftOriginalEmpty:'The original chapter has no wording.',storyDraftQuestions:'AI questions to help recall · review these',sourceFamilyNote:'Family note',sourceAICaption:'AI caption',sourceFamilyEditedCaption:'Family-edited caption',storyDraftNeedSources:'Opt in to source review first, then choose sources per chapter. Choices may be empty.',storyDraftWorking:'Preparing the story draft…',storyDraftReady:'The AI draft is in the chapter fields. Review the wording and citations.',storyDraftReviewRequired:'Check the review box before explicitly saving.',storyDraftExpired:'The AI draft expired and was cleared; your earlier wording was restored.',storyDraftCancelled:'The generated draft was cleared; your earlier wording was restored.',storyDraftFailed:'The draft could not be prepared. Existing chapter wording is preserved.',storyDraftConflict:'Selected sources or story revision changed. Refresh and review sources before preparing again.',storyDraftCitation:'Cited source',storyDraftExpiry:'Draft expires',storyDraftUnavailable:'Story draft preparation is unavailable.',storyDraftNoFallback:'No automatic provider switch or retry will occur.'});
  labels.zh.storyDraftWordsKept='各章保留了原有文字。';
  labels.en.storyDraftWordsKept='Your chapters kept their original wording.';
  labels.zh.storyDraftKeepChapter='保留本章原文';
  labels.en.storyDraftKeepChapter='Keep this chapter’s original wording';
  labels.zh.autoRefinementIncludeChapter='采用本章建议';
  labels.en.autoRefinementIncludeChapter='Use this chapter’s suggestion';
  function clearDraftExpiry(){if(draftPreparation.expiresTimer){clearTimeout(draftPreparation.expiresTimer);draftPreparation.expiresTimer=null;}}
  function draftProposalFingerprint(){
    if(!draftPreparation.proposal||!draft)return null;
    return JSON.stringify([{account:scope().account,library:scope().library,draft_id:draftPreparation.proposal.draft_id,target:[draft.id||null,draft.id?String(draft.revision):'0'],selection_revision:draft.selection_revision,source_policy:sourceReviewOptedIn?SOURCE_POLICY:null,title:$('story-workspace-title').value,theme:draft.theme,language:draft.language,chapters:draft.chapters.map(c=>({id:c.id,title:c.title,narration:c.narration,asset_ids:[...c.asset_ids],evidence_ids:[...c.evidence_ids]})),citations:draftPreparation.proposal.chapters.map(c=>({id:c.id,citations:c.citations}))}]);
  }
  function draftProposalContextMatches(){
    const proposal=draftPreparation.proposal,requestBody=proposal?.request;
    if(!proposal||!requestBody||!draft)return false;
    const requested=requestBody.selection;
    return scope().account===proposal.account&&scope().library===proposal.library&&(draft.id||null)===requestBody.target.story_id&&String(draft.id?draft.revision:'0')===requestBody.target.base_revision&&draft.selection_revision===requested.selection_revision&&sourceReviewOptedIn&&requested.source_policy===SOURCE_POLICY&&draft.theme===requestBody.theme&&draft.language===requestBody.language&&JSON.stringify(draft.items.map(i=>i.id))===JSON.stringify(requested.asset_ids)&&JSON.stringify(draft.chapters.map(c=>({id:c.id,asset_ids:c.asset_ids,evidence_ids:c.evidence_ids})))===JSON.stringify(requested.chapters.map(c=>({id:c.id,asset_ids:c.asset_ids,evidence_ids:c.evidence_ids})));
  }
  function clearDraftProposal(messageKey,restore=true,repaint=true){
    const hadProposal=Boolean(draftPreparation.proposal);
    if(draftPreparation.proposal)void sendPrepareCancel(draftPreparation.proposal,draftPreparation.proposal.request_id);
    clearDraftExpiry();draftPreparation.reviewedFingerprint=null;draftPreparation.notice=messageKey||null;
    if(draftPreparation.proposal&&restore&&draft){for(const c of draft.chapters){const original=draftPreparation.proposal.original.get(c.id);if(original!==undefined)c.narration=original;}}
    draftPreparation.proposal=null;draftPreparation.editing=false;
    if(hadProposal&&restore&&$('story-reader').open&&!readerFromShelf){stopPlaying();stopNarration();$('story-reader').close();}
    const panel=$('story-draft-preparation');if(panel){panel.querySelector('.story-draft-reviewed')?.removeAttribute('checked');const check=panel.querySelector('.story-draft-reviewed');if(check)check.checked=false;const status=panel.querySelector('.story-draft-status');if(status&&messageKey)status.textContent=text(messageKey);panel.querySelector('.story-draft-citations')?.replaceChildren();}
    if(repaint&&draft&&$('story-workspace').open)renderEditor();
  }
  function invalidateDraftReview(){
    if(draftPreparation.proposal&&!draftProposalContextMatches()){clearDraftProposal(null,true,true);return;}
    if(draftPreparation.proposal){draftPreparation.reviewedFingerprint=null;const check=$('story-draft-preparation')?.querySelector('.story-draft-reviewed');if(check)check.checked=false;setSelectionCount();}
  }
  function syncDraftPreparationPanel(){
    const panel=$('story-draft-preparation');if(!panel)return;
    const pending=draftPreparation.pending,proposal=draftPreparation.proposal;
    const prepare=panel.querySelector('.story-draft-prepare'),cancel=panel.querySelector('.story-draft-cancel'),retry=panel.querySelector('.story-draft-retry'),reviewed=panel.querySelector('.story-draft-reviewed'),direction=panel.querySelector('.story-draft-direction'),useDirection=panel.querySelector('.story-draft-use-direction');
    if(prepare)prepare.disabled=Boolean(pending||proposal)||frozen()||!sourceReviewOptedIn||!sourceReviewAvailable()||sourceRefreshRequired||sourceRefreshPending||!draftRequest;
    if(cancel){cancel.hidden=!pending&&!proposal;cancel.disabled=Boolean(pendingSave);}
    if(retry)retry.hidden=!pending?.retryable;
    if(reviewed)reviewed.disabled=!proposal||Boolean(pending)||frozen();
    if(direction)direction.disabled=Boolean(pending||proposal)||frozen();
    if(useDirection)useDirection.disabled=Boolean(pending||proposal)||frozen()||!draftDirectionCandidate;
  }
  function loadDraftCapabilities(owner,ticket){
    if(typeof draftRequest!=='function'||scope().locked||!owner?.library)return Promise.resolve(null);
    const epoch=++draftPreparation.capabilityEpoch;
    return draftRequest('/story-workspace/drafts/capabilities',{method:'GET',library:owner.library,account:owner.account}).then(value=>{
      if(epoch!==draftPreparation.capabilityEpoch||!current(ticket,owner))return null;
      const valid=value&&Object.keys(value).sort().join(',')==='can_prepare,enabled,source_policy,version'&&value.version===1&&typeof value.enabled==='boolean'&&typeof value.can_prepare==='boolean'&&value.source_policy===SOURCE_POLICY;
      draftPreparation.capability=valid&&value.enabled&&value.can_prepare?value:null;
      if(draft&&$('story-workspace').open)refreshDraftPreparationPanel();return draftPreparation.capability;
    }).catch(error=>{if(epoch===draftPreparation.capabilityEpoch&&current(ticket,owner)){draftPreparation.capability=null;if(error?.status===401)onError(error);if(draft&&$('story-workspace').open)refreshDraftPreparationPanel();}return null;});
  }
  const canDiscardDraft = () => (!dirty&&!pendingSave) || downloaded || localDraftMatches() || window.confirm(text(pendingSave?'saveFailed':'leave'));
  const canDiscard = () => {if(dictation){dictation.status.textContent=text('dictationNeedResolve');return false;}return canDiscardDraft();};
  const readOnly = () => Boolean(draft?.saved && !draft.can_edit);
  const frozen = () => busy || localBusy || Boolean(pendingSave) || Boolean(draftPreparation.pending) || readOnly();
  const node = (tag, value, cls) => {const el=document.createElement(tag);if(value!==undefined)el.textContent=value;if(cls)el.className=cls;return el;};
  const button = (label, action, cls='quiet') => {const el=node('button',label,cls);el.type='button';el.addEventListener('click',action);return el;};
  function mountPreviewRetry({visual,retryHost,id,alt,isCurrent,classes,focusTarget,missingKey='previewMissing'}){
    const status=node('p',undefined,classes.status);status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const retry=button(text('retryPreview'),()=>start(true),classes.retry);retry.hidden=true;retry.dataset.storyWord='retryPreview';retry.setAttribute('aria-disabled','false');
    const fallback=node('span',text(missingKey),classes.fallback);fallback.setAttribute('aria-hidden','true');fallback.dataset.storyWord=missingKey;
    const setStatus=key=>{status.dataset.storyWord=key;status.classList.toggle('preview-status-sr-only',key===missingKey);status.textContent=text(key);};
    retryHost.append(status,retry);
    const current=()=>retry.isConnected&&retryHost.contains(retry)&&isCurrent();
    let attempt=0,activeImage=null,busy=false;
    function start(explicit){
      if((explicit&&!current())||busy)return;
      const retryHadFocus=explicit&&document.activeElement===retry;
      const ticket=++attempt;busy=true;retry.setAttribute('aria-disabled','true');retry.hidden=!explicit;
      if(explicit)setStatus('previewChecking');else{status.textContent='';delete status.dataset.storyWord;}
      fallback.remove();
      const image=node('img');image.alt=alt;image.tabIndex=-1;activeImage=image;visual.append(image);
      let phase='preview';
      const valid=()=>busy&&ticket===attempt&&activeImage===image&&image.isConnected&&current();
      const fail=()=>{
        if(!valid())return;
        busy=false;activeImage=null;image.remove();visual.append(fallback);setStatus(missingKey);retry.hidden=false;retry.setAttribute('aria-disabled','false');
      };
      image.addEventListener('error',()=>{
        if(!valid())return;
        if(phase==='preview'){phase='thumbnail';image.src=mediaURL(id,'thumbnail');return;}
        fail();
      });
      image.addEventListener('load',()=>{
        if(!valid())return;
        busy=false;fallback.remove();if(explicit)setStatus('previewReady');else{status.textContent='';delete status.dataset.storyWord;}
        const destination=focusTarget?.()||image;
        if(retryHadFocus&&document.activeElement===retry&&current()&&destination?.isConnected)destination.focus({preventScroll:true});
        retry.hidden=true;retry.setAttribute('aria-disabled','false');
      });
      image.src=mediaURL(id,'preview');
    }
    start(false);
    return {retry,status};
  }
  const readerFontScales=[0.9,1,1.25];
  const syncReaderFontScale=(reader,group,scale)=>{
    if(!reader||!group||!readerFontScales.includes(scale))return false;
    if(scale===1){reader.style.removeProperty('--reader-font-scale');delete reader.dataset.readerFontScale;}
    else{reader.style.setProperty('--reader-font-scale',String(scale));reader.dataset.readerFontScale=String(scale);}
    for(const control of group.querySelectorAll('[data-reader-font-scale]'))control.setAttribute('aria-pressed',String(Number(control.dataset.readerFontScale)===scale));
    return true;
  };
  const resetReaderFontScale=(reader,group)=>syncReaderFontScale(reader,group,1);
  function memoirFontControls(reader,isCurrent){
    const group=node('div',undefined,'reader-font-presets memory-book-font-presets');
    group.setAttribute('role','group');const label=node('span',text('readerFontGroup'),'reader-font-label');label.id='memory-book-font-label';label.dataset.storyWord='readerFontGroup';group.setAttribute('aria-labelledby',label.id);group.append(label);
    for(const [scale,key] of [[0.9,'readerFontSmaller'],[1,'readerFontDefault'],[1.25,'readerFontLarger']]){
      const control=button(text(key),()=>{if(!group.isConnected||!reader.open||!isCurrent())return;syncReaderFontScale(reader,group,scale);});control.dataset.storyWord=key;
      control.dataset.readerFontScale=String(scale);control.setAttribute('aria-pressed',String(Number(reader.dataset.readerFontScale||1)===scale));group.append(control);
    }
    return group;
  }
  const current = (ticket, owner) => ticket===generation && scope().account===owner.account && scope().library===owner.library && !scope().locked;
  Object.assign(labels.zh,{
    localHeading:'在这台设备上继续',localHelp:'私密草稿只保存在当前浏览器，未分享给家人。清除网站数据会移除草稿；录音不会保存在这里。',
    localSave:'保存私密草稿',localResume:'继续草稿',localDelete:'删除私密草稿',localRetry:'重新检查草稿',
    localSaved:'私密草稿已保存在这台设备。',localChanged:'还有改动未存入设备草稿，请再次点击“保存私密草稿”。',localRestored:'已恢复原话，请核对最新画面与参考资料后再保存。',
    localFailed:'无法读写私密草稿。原来的草稿没有被主动删除，请重试。',localUnavailable:'此浏览器无法安全保存草稿。',
    localConflict:'设备上的草稿已变更。这里的修改没有保存。请先复制要保留的文字，再返回故事列表，重新检查草稿。',
    localTooLarge:'这份草稿超出了设备的保存上限。请先复制要保留的文字，再缩短正文或分成两则故事。',
    localReplace:'这会替换当前账号在这个相册库的设备草稿。是否继续？',localDeleteConfirm:'删除这台设备上的私密草稿？已保存的故事不受影响。',
    localReview:'我已重新核对恢复的文字、画面和参考资料',localPending:'上次保存结果尚未确认。请继续草稿，再确认同一次保存；不要另外创建一份。',
    localWorking:'正在安全保存或核对草稿…',localPendingBlocked:'请先确认上一次保存的结果。',localPublished:'故事已保存，设备上的对应草稿已移除。',
    draftHelp:'这是尚未分享到相册库的故事。可明确保存私密草稿，稍后在当前浏览器继续；参考资料仍需核对。'
  });
  Object.assign(labels.en,{
    localHeading:'Continue on this device',localHelp:'Private drafts stay in this browser and are not shared with family. Clearing site data removes them. Recordings are not included.',
    localSave:'Save private draft',localResume:'Resume draft',localDelete:'Delete private draft',localRetry:'Check draft again',
    localSaved:'Private draft saved on this device.',localChanged:'Changes are not in the device draft yet. Tap Save private draft again.',localRestored:'Your words are restored. Review the current moments and references before saving.',
    localFailed:'The private draft could not be read or written. It has not been deliberately deleted. Please retry.',localUnavailable:'This browser cannot securely store a draft.',
    localConflict:'The draft on this device changed. Your edits here are unsaved. Copy any words you want to keep, then return to Stories and choose Check draft again.',
    localTooLarge:'This draft exceeds the device limit. Copy any words you want to keep, then shorten the text or split the story in two.',
    localReplace:'Replace this account’s device draft for this library?',localDeleteConfirm:'Delete this device’s private draft? Saved stories are unaffected.',
    localReview:'I have reviewed the restored wording, moments and references',localPending:'The last save is unconfirmed. Resume and check that same save; do not create another copy.',
    localWorking:'Securely saving or checking the draft…',localPendingBlocked:'Resolve the previous save first.',localPublished:'Story saved; its matching device draft was removed.',
    draftHelp:'This story has not been shared to the library. Explicitly save a private draft to continue in this browser later. References still need review.'
  });
  function ensureLocalControls(){
    let shelf=$('story-local-draft');
    if(shelf)return;
    shelf=node('section',undefined,'story-local-draft');shelf.id='story-local-draft';shelf.hidden=true;
    const heading=node('h4');heading.dataset.storyWord='localHeading';
    const help=node('p',undefined,'fine');help.dataset.storyWord='localHelp';
    const actions=node('div',undefined,'story-local-actions');
    for(const [id,key,action] of [
      ['story-local-resume','localResume',()=>void resumeLocalDraft()],
      ['story-local-delete','localDelete',()=>void deleteLocalDraft()],
      ['story-local-retry','localRetry',()=>void refreshLocalDraft()]
    ]){const control=button('',action);control.id=id;control.dataset.storyWord=key;actions.append(control);}
    const status=node('p');status.id='story-local-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    shelf.append(heading,help,actions,status);$('saved-memory-list').before(shelf);
    const editor=node('section',undefined,'story-local-editor');editor.id='story-local-editor';
    const save=button('',()=>void saveLocalDraft());save.id='story-local-save';save.dataset.storyWord='localSave';
    const notice=node('p',undefined,'fine');notice.dataset.storyWord='localHelp';
    const review=node('label',undefined,'story-local-review');review.id='story-local-review';
    const check=node('input');check.type='checkbox';check.id='story-local-reviewed';
    check.addEventListener('change',()=>{if(localBusy||busy||pendingSave){check.checked=false;return;}localReviewRequired=!check.checked;setSelectionCount();});
    const copy=node('span');copy.dataset.storyWord='localReview';review.append(check,copy);
    const editorStatus=node('p');editorStatus.id='story-local-editor-status';editorStatus.setAttribute('role','status');editorStatus.setAttribute('aria-live','polite');
    editor.append(save,notice,review,editorStatus);$('story-draft-actions').before(editor);
  }
  function syncLocalControls(){
    ensureLocalControls();
    syncStoryPreviewLabel();
    const eligible=Boolean(localStore&&shelfReady&&canCreate&&!scope().locked&&scope().account&&scope().library);
    $('story-local-draft').hidden=!eligible||(!localRecord&&!localError&&!localBusy);
    $('story-local-resume').hidden=!localRecord;
    $('story-local-delete').hidden=!localRecord;
    $('story-local-retry').hidden=!localError;
    for(const id of ['story-local-resume','story-local-delete','story-local-retry'])$(id).disabled=busy||localBusy||Boolean(pendingSave)||Boolean(draftPreparation.pending)||Boolean(dictation)||titleComposing;
    if(localRecord?.payload.pending)$('story-local-delete').disabled=true;
    $('story-local-editor').hidden=!draft||draft.saved===true;
    $('story-local-save').disabled=!eligible||frozen()||!draft||Boolean(dictation)||titleComposing||sourceRefreshPending||Boolean(draftPreparation.pending)||Boolean(draftPreparation.proposal);
    $('story-local-review').hidden=!localReviewVisible;
    const changed=activeLocalRevision&&draft&&!draft.saved&&!pendingSave&&localRecord&&!localDraftMatches();
    const status=localBusy?'localWorking':localError||(changed?'localChanged':localStatus|| (localRecord?.payload.pending?'localPending':''));
    $('story-local-status').textContent=status?text(status):'';
    $('story-local-editor-status').textContent=!localStore?text('localUnavailable'):status?text(status):'';
    $('story-local-editor-status').toggleAttribute('data-recovery',Boolean(localError)&&!localBusy);
    for(const el of document.querySelectorAll('#story-local-draft [data-story-word],#story-local-editor [data-story-word]'))el.textContent=text(el.dataset.storyWord);
  }
  function localPayload(pending=null){
    if(!draft||draft.saved===true)return null;
    return {version:1,library_id:scope().library,title:$('story-workspace-title').value,
      theme:draft.theme,language:draft.language,asset_ids:draft.items.map(item=>item.id),
      selection_revision:draft.selection_revision,source_policy:sourceReviewOptedIn?SOURCE_POLICY:null,
      chapters:draft.chapters.map(section=>({id:section.id,title:section.title,
        narration:pending||authoredNarrations.has(section)||!outlineScaffolding.has(section.narration)?section.narration:'',
        asset_ids:[...section.asset_ids],evidence_ids:[...section.evidence_ids]})),
      guided:Boolean(guide),pending};
  }
  function localDraftMatches(){
    return Boolean(activeLocalRevision&&localRecord?.revision===activeLocalRevision&&!localRecord.payload.pending&&
      draft&&!draft.saved&&JSON.stringify(localPayload())===JSON.stringify(localRecord.payload));
  }
  function validLocalPayload(value,owner){
    if(!value||Object.keys(value).sort().join(',')!=='asset_ids,chapters,guided,language,library_id,pending,selection_revision,source_policy,theme,title,version'||
      value.version!==1||value.library_id!==owner.library||!validText(value.title,160)||
      !themes.includes(value.theme)||!['zh','en'].includes(value.language)||typeof value.guided!=='boolean'||
      !/^[0-9a-f]{64}$/.test(value.selection_revision)||![null,SOURCE_POLICY].includes(value.source_policy)||
      !Array.isArray(value.asset_ids)||!value.asset_ids.length||value.asset_ids.length>STORY_FRAME_LIMIT||
      !value.asset_ids.every(idOK)||new Set(value.asset_ids).size!==value.asset_ids.length||
      !Array.isArray(value.chapters)||!value.chapters.length||value.chapters.length>STORY_CHAPTER_LIMIT)return false;
    for(const [index,section] of value.chapters.entries()){
      if(!section||Object.keys(section).sort().join(',')!=='asset_ids,evidence_ids,id,narration,title'||
        section.id!=='chapter-'+(index+1)||!validText(section.title,160)||!validText(section.narration,6000)||
        new TextEncoder().encode(section.narration).length>6000||
        !Array.isArray(section.asset_ids)||!section.asset_ids.length||section.asset_ids.length>4||
        !Array.isArray(section.evidence_ids)||section.evidence_ids.length>12||
        !section.evidence_ids.every(id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id))||
        new Set(section.evidence_ids).size!==section.evidence_ids.length)return false;
    }
    if(JSON.stringify(value.chapters.flatMap(section=>section.asset_ids))!==JSON.stringify(value.asset_ids))return false;
    if(value.pending===null)return true;
    const pending=value.pending,body=pending?.body,expectedPath='/memory-stories'+(value.source_policy?'?source_review=1':'');
    if(!pending||Object.keys(pending).sort().join(',')!=='body,method,path'||pending.path!==expectedPath||pending.method!=='POST'||!body||
      Object.keys(body).sort().join(',')!==['title','theme','language','asset_ids','chapters','selection_revision','revision','mutation_id',...(value.source_policy?['source_policy']:[])].sort().join(',')||
      !Object.values(body).every(item=>typeof item==='string')||!uuidOK(body.mutation_id)||body.revision!=='0')return false;
    let chapters;
    try{chapters=JSON.parse(body.chapters);}catch{return false;}
    if(!Array.isArray(chapters)||chapters.length!==value.chapters.length||chapters.some((section,index)=>{
      const saved=value.chapters[index];
      return !section||Object.keys(section).sort().join(',')!=='asset_ids,evidence_ids,id,narration,title'||
        section.id!==saved.id||section.title!==saved.title||section.narration!==saved.narration||
        JSON.stringify(section.asset_ids)!==JSON.stringify(saved.asset_ids)||JSON.stringify(section.evidence_ids)!==JSON.stringify(saved.evidence_ids);
    }))return false;
    return body.title===value.title&&body.theme===value.theme&&body.language===value.language&&
      body.asset_ids===value.asset_ids.join(',')&&body.selection_revision===value.selection_revision&&
      (!value.source_policy||body.source_policy===SOURCE_POLICY);
  }
  // A long story can fit the private slot on its own but exceed it when the
  // same chapters appear again in the frozen request. For those saves only,
  // retain the exact wire string and omit the redundant editable copy.
  function journalForStorage(payload){
    const bytes=new TextEncoder().encode(JSON.stringify(payload)).length;
    return bytes<=window.PhotoHouseStoryDraftStore.limits.maxPayloadBytes
      ?payload:{...payload,version:2,chapters:null};
  }
  async function loadLocalRecord(owner){
    const record=await localStore.load(owner);
    if(!record)return null;
    let payload=record.payload;
    if(payload?.version===2){
      const encoded=payload.pending?.body?.chapters;
      if(payload.chapters!==null||typeof encoded!=='string')throw new Error('Invalid recovery journal');
      const chapters=JSON.parse(encoded);
      if(!Array.isArray(chapters)||JSON.stringify(chapters)!==encoded)throw new Error('Invalid recovery chapters');
      payload={...payload,version:1,chapters};
    }
    if(!validLocalPayload(payload,owner))throw new Error('Invalid private draft');
    return {...record,payload};
  }
  async function refreshLocalDraft(){
    const owner={...scope()},ticket=generation,epoch=++localEpoch;
    await localStoreReady;
    if(epoch!==localEpoch||!current(ticket,owner))return;
    if(!localStore||!shelfReady||!canCreate||owner.locked||!owner.account||!owner.library)return;
    try{
      const record=await loadLocalRecord(owner);
      if(epoch!==localEpoch||!current(ticket,owner))return;
      localRecord=record;localError=false;
    }catch{if(epoch===localEpoch&&current(ticket,owner)){localRecord=null;localError='localFailed';}}
    finally{if(epoch===localEpoch&&current(ticket,owner))syncLocalControls();}
  }
  function draftWriteError(error){
    if(error?.code==='conflict')return 'localConflict';
    if(error?.code==='payload-too-large')return 'localTooLarge';
    return 'localFailed';
  }
  async function saveLocalDraft(){
    if(!localStore||!draft||draft.saved===true||frozen()||dictation||titleComposing||sourceRefreshPending||draftPreparation.pending||draftPreparation.proposal||!shelfReady||!canCreate||scope().locked)return;
    const owner={...scope()},ticket=generation,payload=localPayload();
    if(!validLocalPayload(payload,owner)){localError='localFailed';syncLocalControls();return;}
    if(localRecord?.payload.pending){localStatus='localPendingBlocked';syncLocalControls();return;}
    if(localRecord&&activeLocalRevision!==localRecord.revision&&!window.confirm(text('localReplace')))return;
    const epoch=++localEpoch;localBusy=true;localError=false;setSelectionCount();
    try{
      const record=await localStore.put(owner,payload,{expectedRevision:localRecord?.revision??null});
      if(epoch!==localEpoch||!current(ticket,owner))return;
      localRecord=record;activeLocalRevision=record.revision;localStatus='localSaved';
    }catch(error){if(epoch===localEpoch&&current(ticket,owner))localError=draftWriteError(error);}
    finally{if(epoch===localEpoch&&current(ticket,owner)){localBusy=false;setSelectionCount();}}
  }
  async function deleteLocalDraft(){
    if(!localStore||!localRecord||busy||localBusy||pendingSave||dictation||titleComposing||scope().locked||localRecord.payload.pending)return;
    if(!window.confirm(text('localDeleteConfirm')))return;
    const owner={...scope()},ticket=generation,epoch=++localEpoch,revision=localRecord.revision;
    localBusy=true;setSelectionCount();
    try{
      await localStore.remove(owner,{expectedRevision:revision});
      if(epoch!==localEpoch||!current(ticket,owner))return;
      if(activeLocalRevision===revision)activeLocalRevision=null;
      localRecord=null;localError=false;localStatus='';
    }catch{if(epoch===localEpoch&&current(ticket,owner))localError='localFailed';}
    finally{if(epoch===localEpoch&&current(ticket,owner)){localBusy=false;setSelectionCount();}}
  }
  async function resumeLocalDraft(){
    if(!localStore||!localRecord||busy||localBusy||pendingSave||draftPreparation.pending||!dictationGuard()||titleComposing||scope().locked||!canDiscardDraft())return;
    const owner={...scope()},ticket=generation,epoch=++localEpoch;
    localBusy=true;localError=false;setSelectionCount();
    try{
      const record=await loadLocalRecord(owner);
      if(epoch!==localEpoch||!current(ticket,owner))return;
      if(!record)throw new Error('Private draft unavailable');
      const value=record.payload;
      const permission=await savedRequest('/memory-stories?page=1');
      if(epoch!==localEpoch||!current(ticket,owner))return;
      if(permission.library_id!==owner.library||permission.can_create!==true)throw new Error('Creation denied');
      const fresh=await request({asset_ids:value.asset_ids.join(','),theme:value.theme,language:value.language,title:value.title});
      if(epoch!==localEpoch||!current(ticket,owner))return;
      if(!validDraft(fresh,value.asset_ids,owner))throw new Error('Invalid fresh outline');
      const evidenceFor=section=>new Set(fresh.items.filter(item=>section.asset_ids.includes(item.id)).flatMap(item=>item.evidence.map(ref=>ref.id)));
      outlineScaffolding=new Set(fresh.chapters.map(section=>section.narration));authoredNarrations=new WeakSet();
      fresh.chapters=value.chapters.map(section=>({...section,asset_ids:[...section.asset_ids],
        evidence_ids:section.evidence_ids.filter(id=>evidenceFor(section).has(id))}));
      for(const section of fresh.chapters)authoredNarrations.add(section);
      fresh.title=value.title;
      if(!validDraft(fresh,value.asset_ids,owner))throw new Error('Invalid restored outline');
      if($('story-reader').open&&!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return;
      if(bookReader?.open&&!confirmReaderLeave(bookReader.querySelector('.memory-book-companion'),bookReader.__photoHouseBookTarget))return;
      cancelDictation();stopNarration();stopPlaying();endGuide();clearRelated();
      if($('story-reader').open)$('story-reader').close();
      if(bookReader?.open)bookReader.close();
      clearDraftProposal(null,false,false);generation++;const restoredTicket=generation;
      draft=fresh;items=fresh.items;selected=new Set(value.asset_ids);selectionPage=0;
      contributionRefs=null;refsLoadEpoch++;proposalReferenceWarnings=new Map();sourceCapabilities=null;sourceCapabilityEpoch++;
      sourceReviewOptedIn=value.source_policy===SOURCE_POLICY;sourceProfileLoaded=false;resetSourceRefresh();
      pendingSave=value.pending;localReviewRequired=!pendingSave;localReviewVisible=!pendingSave;localRecord=record;activeLocalRevision=record.revision;
      // The frozen request owns its old revision; the editable outline keeps the
      // fresh revision so a definitive rejection can return to current evidence.
      guide=value.guided&&!pendingSave?{owner:{...owner},ticket:restoredTicket,step:'words'}:null;
      dirty=true;downloaded=false;readerFromShelf=false;localStatus=pendingSave?'localPending':'localRestored';
      $('story-workspace-theme').value=value.theme;$('story-workspace-title').value=value.title;
      $('story-local-reviewed').checked=false;
      renderSelection();renderEditor();if(!$('story-workspace').open)$('story-workspace').showModal();
      localBusy=false;setSelectionCount();void loadSourceCapabilities(owner,restoredTicket);
      $('story-workspace-title').focus();
    }catch(error){
      if(epoch===localEpoch&&current(ticket,owner)){localError='localFailed';if(error.status===401||error.status===403)onError(error);}
    }finally{
      if(epoch===localEpoch&&scope().account===owner.account&&scope().library===owner.library&&!scope().locked){localBusy=false;setSelectionCount();}
    }
  }
  const dictationPending=()=>Boolean(dictation);
  function dictationBound(session){
    return Boolean(session&&current(session.ticket,session.owner)&&draft===session.story&&
      session.story?.selection_revision===session.selectionRevision&&session.story?.id===session.savedId&&session.story?.revision===session.savedRevision&&
      session.story.chapters.includes(session.section)&&session.section.id===session.chapterId&&
      JSON.stringify(session.section.asset_ids)===session.assetsKey&&session.panel?.isConnected&&
      $('story-workspace').open&&$('story-chapter-editor').contains(session.panel));
  }
  function dictationCurrent(session){return Boolean(session&&dictation===session&&dictationBound(session));}
  function syncDictationAvailability(){for(const record of $('story-chapter-editor').querySelectorAll('.story-dictation-record'))record.disabled=frozen()||sourceRefreshPending||Boolean(dictation);syncFrameSearch();syncGuide();syncOpeningTitle();}
  function paintDictation(session){
    if(!dictationCurrent(session))return;
    syncLocalControls();
    session.record.hidden=session.phase!=='idle';session.stop.hidden=session.phase!=='recording';
    session.cancel.hidden=session.phase==='idle';session.review.hidden=session.phase!=='review';
    session.record.disabled=frozen()||sourceRefreshPending||!capture||!voiceCapabilities||!transcribe;
    session.cancel.disabled=false;session.stop.disabled=session.phase!=='recording';
    session.add.disabled=session.phase!=='review'||session.composing||!session.transcript.value.trim();
    syncDictationAvailability();
  }
  function resetDictation(session,{statusKey=null}={}){
    if(!session)return;
    if(dictation===session){dictation=null;dictationEpoch++;}
    try{session.controller?.abort();}catch{}
    if(session.handle){const handle=session.handle;session.handle=null;void handle.stop(false);}
    if(session.reservation){releaseCapture(session.reservation);session.reservation=null;}
    session.transcript.value='';session.review.hidden=true;session.stop.hidden=true;session.cancel.hidden=true;
    session.record.hidden=false;session.record.disabled=frozen()||sourceRefreshPending||!capture||!voiceCapabilities||!transcribe;
    session.status.textContent=statusKey?text(statusKey):'';
    syncLocalControls();
    syncDictationAvailability();
  }
  function cancelDictation(){if(dictation)resetDictation(dictation);}
  function dictationGuard(){
    if(!dictation)return true;
    dictation.status.textContent=text('dictationNeedResolve');return false;
  }
  function mountChapterDictation(section,story,owner,ticket,body){
    const panel=node('section',undefined,'story-chapter-dictation'),status=node('p','','story-dictation-status'),record=button(text('dictateChapter'),null,'quiet story-dictation-record'),stop=button(text('dictationStop'),null,'quiet story-dictation-stop'),cancel=button(text('dictationCancelSession'),null,'quiet story-dictation-cancel'),help=node('p',text('dictationHelp'),'fine story-dictation-help'),review=node('section',undefined,'story-dictation-review'),label=node('label',text('dictationTranscript')),transcript=node('textarea'),actions=node('div',undefined,'story-dictation-actions'),add=button(text('dictationAdd'),null,'memory-community-primary'),discard=button(text('dictationDiscard'),null,'quiet');
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.className='story-dictation-status';
    transcript.rows=4;transcript.maxLength=65536;label.append(transcript);actions.append(add,discard);review.hidden=true;review.append(label,actions);
    stop.hidden=true;cancel.hidden=true;record.addEventListener('click',()=>void beginDictation(session));stop.addEventListener('click',()=>void finishDictation(session));cancel.addEventListener('click',()=>resetDictation(session));
    transcript.addEventListener('input',()=>{if(dictation===session)paintDictation(session);});
    transcript.addEventListener('compositionstart',()=>{session.composing=true;paintDictation(session);});transcript.addEventListener('compositionend',()=>{session.composing=false;paintDictation(session);});
    body.addEventListener('compositionstart',()=>{session.composing=true;paintDictation(session);});body.addEventListener('compositionend',()=>{session.composing=false;paintDictation(session);});
    add.addEventListener('click',()=>addDictation(session,body));discard.addEventListener('click',()=>resetDictation(session));
    const session={story,section,owner,ticket,selectionRevision:story.selection_revision,savedId:story.id,savedRevision:story.revision,chapterId:section.id,assetsKey:JSON.stringify(section.asset_ids),panel,record,stop,cancel,review,status,transcript,add,phase:'idle',composing:false,handle:null,reservation:null,controller:null};
    panel.append(record,stop,cancel,status,help,review);return panel;
  }
  async function beginDictation(session){
    if(dictation||!dictationBound(session)||frozen()||sourceRefreshPending||scope().locked)return;
    if(typeof capture!=='function'||typeof voiceCapabilities!=='function'||typeof transcribe!=='function'){session.status.textContent=text('dictationUnavailable');return;}
    const epoch=++dictationEpoch;dictation=session;session.epoch=epoch;session.controller=new AbortController();session.phase='checking';session.status.textContent=text('dictationWait');paintDictation(session);
    const valid=()=>dictationCurrent(session)&&session.epoch===dictationEpoch&&!session.controller.signal.aborted;
    try{
      const capability=await voiceCapabilities({signal:session.controller.signal});
      if(!valid())return;
      if(capability?.version!==1||capability.transcribe!==true||!Number.isInteger(capability.max_audio_seconds)||capability.max_audio_seconds<1||capability.max_audio_seconds>30){session.status.textContent=text('dictationUnavailable');resetDictation(session);session.status.textContent=text('dictationUnavailable');return;}
      if(!canCapture()){session.status.textContent=text('dictationBusy');resetDictation(session);session.status.textContent=text('dictationBusy');return;}
      const reservation=reserveCapture();if(!reservation){session.status.textContent=text('dictationBusy');resetDictation(session);session.status.textContent=text('dictationBusy');return;}
      session.reservation=reservation;stopNarration();stopPlaying();stopAudioForCapture();
      if(!valid()){resetDictation(session);return;}
      session.phase='starting';session.status.textContent=text('dictationStarting');paintDictation(session);
      let readyResolve;const ready=new Promise(resolve=>{readyResolve=resolve;});
      const handle=await capture(file=>{if(valid()){session.handle=null;if(session.reservation){releaseCapture(session.reservation);session.reservation=null;}readyResolve(file||null);}},Math.min(30,Math.floor(capability.max_audio_seconds)),{isCurrent:valid,signal:session.controller.signal});
      if(!valid()){await handle.stop(false);return;}
      if(handle.stopped){session.handle=null;}else{
        session.handle=handle;
        if(!claimCapture(session.reservation,handle)){await handle.stop(false);session.handle=null;session.status.textContent=text('dictationBusy');resetDictation(session);session.status.textContent=text('dictationBusy');return;}
        session.phase='recording';session.status.textContent=text('dictationRecording');paintDictation(session);
      }
      const abortWait=new Promise(resolve=>session.controller.signal.addEventListener('abort',()=>resolve(null),{once:true}));
      const file=await Promise.race([ready,abortWait]);if(!valid())return;if(!file){resetDictation(session,{statusKey:'dictationCaptureError'});return;}
      session.phase='transcribing';session.status.textContent=text('dictationTranscribing');paintDictation(session);
      const result=await transcribe(file,{signal:session.controller.signal});if(!valid())return;
      if(!result||result.version!==1||typeof result.text!=='string'||!validRecognizedDictationTranscript(result.text))throw new Error('Invalid dictation transcript');
      session.transcript.value=result.text;session.phase='review';session.status.textContent='';paintDictation(session);
    }catch(error){
      if(error?.name==='AbortError'||!dictationCurrent(session))return;
      const key=error?.status===401||error?.status===403?'dictationDenied':error?.name==='NotAllowedError'||error?.name==='SecurityError'?'dictationPermission':session.phase==='transcribing'?'dictationAsrError':session.phase==='checking'&&error?.status===404?'dictationUnavailable':'dictationCaptureError';
      resetDictation(session,{statusKey:key});if(error?.status===401||error?.status===403)onError(error);
    }
  }
  async function finishDictation(session){
    if(!dictationCurrent(session)||session.phase!=='recording'||!session.handle)return;
    const handle=session.handle;session.stop.disabled=true;
    try{await handle.stop(true);}catch(error){if(error?.name!=='AbortError'&&dictationCurrent(session)){resetDictation(session,{statusKey:'dictationCaptureError'});}}
  }
  function addDictation(session,body){
    if(!dictationCurrent(session)||session.phase!=='review'||session.composing||!session.transcript.value.trim())return;
    if(!validEditedDictationTranscript(session.transcript.value)){session.status.textContent=text('dictationInvalidTranscript');return;}
    const currentText=body.value,combined=currentText?currentText+'\n\n'+session.transcript.value:session.transcript.value;
    if(new TextEncoder().encode(combined).length>6000){session.status.textContent=text('dictationOverflow');return;}
    body.value=combined;body.dispatchEvent(new Event('input',{bubbles:true}));resetDictation(session,{statusKey:'dictationAdded'});body.focus();
  }
  const narrationCopy = (key,lang) => ({zh:{start:'朗读本章',continueNext:'继续朗读下一章',pause:'暂停朗读',resume:'继续朗读',stop:'停止朗读',unsupported:'此浏览器没有可用的本机中文或英文语音，文字阅读仍可继续。',recording:'请先结束录音，再朗读本章。',failed:'朗读暂时无法继续。',playing:'正在朗读本章。',complete:'本章朗读完毕。',stopped:'已停止朗读。'},en:{start:'Read this chapter aloud',continueNext:'Read next chapter aloud',pause:'Pause narration',resume:'Resume narration',stop:'Stop narration',unsupported:'No suitable on-device Chinese or English voice is available. You can keep reading the text.',recording:'Finish recording before reading this chapter aloud.',failed:'Narration could not continue.',playing:'Reading this chapter aloud.',complete:'Chapter narration complete.',stopped:'Narration stopped.'}})[lang==='en'?'en':'zh'][key];
  const memoirIntroductionNarrationCopy = (key,lang) => ({zh:{start:'朗读开篇',pause:'暂停朗读',resume:'继续朗读',stop:'停止朗读',unsupported:'此浏览器没有可用的本机中文或英文语音，仍可阅读简介。',recording:'请先结束录音，再朗读回忆录开篇。',failed:'开篇朗读暂时无法继续。',playing:'正在朗读回忆录开篇。',complete:'回忆录开篇朗读完毕。',stopped:'已停止朗读。'},en:{start:'Read introduction aloud',pause:'Pause reading',resume:'Resume reading',stop:'Stop reading',unsupported:'No suitable on-device Chinese or English voice is available. You can still read the introduction.',recording:'Finish recording before reading the memoir introduction aloud.',failed:'Introduction audio could not continue.',playing:'Reading the memoir introduction aloud.',complete:'Memoir introduction reading complete.',stopped:'Reading stopped.'}})[lang==='en'?'en':'zh'][key];
  function stopNarration(keepProgress=false) {
    const retainProgress=keepProgress===true;
    narrationEpoch++;const active=narrationState;narrationState=retainProgress?active:null;if(active){active.active=false;try{active.onStop?.(active);}catch{}}
    try{if(active)active.synth.cancel();}catch{}
    if(active?.status?.isConnected)active.status.textContent='';
    if(!retainProgress&&active?.progress?.isConnected)active.progress.textContent='';
    if(active?.startButton?.isConnected)active.startButton.disabled=false;
    if(active?.pauseButton?.isConnected){active.pauseButton.disabled=true;active.pauseButton.hidden=true;active.pauseButton.textContent=narrationCopy('pause',active.lang);}
    if(active?.stopButton?.isConnected){active.stopButton.disabled=true;active.stopButton.hidden=true;}
  }
  function narrationChunks(value,max=180) {
    const chars=Array.from(value),chunks=[];
    while(chars.length){let end=Math.min(max,chars.length);if(end<chars.length){let boundary=-1;for(let i=end-1;i>=Math.floor(max*.55);i--)if(/[。！？；，、.!?;\s]/u.test(chars[i])){boundary=i+1;break;}if(boundary>0)end=boundary;}chunks.push(chars.splice(0,end).join(''));}
    return chunks;
  }
  const replySpeechCopy = (key,lang) => ({zh:{start:'朗读回复',pause:'暂停朗读',resume:'继续朗读',paused:'朗读已暂停。',stop:'停止朗读',unsupported:'此浏览器没有可用的本机中文或英文语音，文字回复仍可阅读。',tooLong:'这条回复较长，暂时无法朗读；文字回复仍可阅读。',recording:'请先结束录音，再朗读回复。',failed:'回复朗读暂时无法继续。',playing:'正在朗读回复。',complete:'回复朗读完毕。',stopped:'已停止朗读。'},en:{start:'Read reply aloud',pause:'Pause reading',resume:'Resume reading',paused:'Reading paused.',stop:'Stop reading',unsupported:'No suitable on-device Chinese or English voice is available. You can still read the reply.',tooLong:'This reply is too long to read aloud; the full text is still available.',recording:'Finish recording before reading the reply aloud.',failed:'Reply audio could not continue.',playing:'Reading the reply aloud.',complete:'Reply reading complete.',stopped:'Reading stopped.'}})[lang==='en'?'en':'zh'][key];
  function beginNarration({control,usableText,storyLanguage,authorized,lang,status,progress,startButton,pauseButton,stopButton,copy,onStart,onComplete,onStop}) {
    if(!control.isConnected||!authorized())return;
    try{if(!canCapture()||community?.isCapturing?.()){status.textContent=copy('recording',lang);return;}}catch{status.textContent=copy('recording',lang);return;}
    try{community?.stopPlayback?.();}catch{}
    stopNarration();stopPlaying();const synth=window.speechSynthesis;
    if(!synth||typeof synth.getVoices!=='function'||typeof window.SpeechSynthesisUtterance!=='function'){status.textContent=copy('unsupported',lang);return;}
    const language=String(storyLanguage||'').toLowerCase();let wanted=language.startsWith('zh')?'zh':language.startsWith('en')?'en':null;
    if(!wanted&&(language==='und'||language==='mixed'||!language)){const ui=String(scope().language||'').toLowerCase();wanted=ui==='en'?'en':ui==='zh'?'zh':null;}
    const voice=synth.getVoices().find(v=>v?.localService===true&&wanted&&String(v.lang||'').toLowerCase().startsWith(wanted));
    if(!voice){status.textContent=copy('unsupported',lang);return;}
    if(!usableText.replace(/[.\s]/gu,'')){status.textContent=copy('unsupported',lang);return;}
    if(synth.paused)try{synth.resume();}catch{}
    const epoch=++narrationEpoch,chunks=narrationChunks(usableText);let index=0;
    const state={control,synth,status,progress,startButton,pauseButton,stopButton,epoch,valid:authorized,lang,currentUtterance:null,active:true,onStop};narrationState=state;startButton.disabled=true;if(pauseButton){pauseButton.disabled=false;pauseButton.hidden=false;pauseButton.textContent=copy('pause',lang);}stopButton.disabled=false;stopButton.hidden=false;status.textContent=copy('playing',lang);try{onStart?.(state);}catch{}
    const speakNext=()=>{if(narrationState!==state||!state.active||epoch!==narrationEpoch||!state.valid())return;if(index>=chunks.length){state.active=false;startButton.disabled=false;if(pauseButton){pauseButton.disabled=true;pauseButton.hidden=true;}stopButton.disabled=true;stopButton.hidden=true;status.textContent=copy('complete',lang);try{onComplete?.(state);}catch{}return;}
      const utterance=new window.SpeechSynthesisUtterance(chunks[index]);utterance.voice=voice;utterance.lang=voice.lang;state.currentUtterance=utterance;let handled=false;
      if(progress)progress.textContent=`${lang==='en'?'Chunk':'片段'} ${index+1} / ${chunks.length}`;
      utterance.onend=()=>{if(handled||state.currentUtterance!==utterance||narrationState!==state||!state.active||epoch!==narrationEpoch||!state.valid())return;handled=true;state.currentUtterance=null;index++;speakNext();};
      utterance.onerror=()=>{if(handled||state.currentUtterance!==utterance||narrationState!==state||!state.active||epoch!==narrationEpoch||!state.valid())return;handled=true;state.currentUtterance=null;state.active=false;startButton.disabled=false;if(pauseButton){pauseButton.disabled=true;pauseButton.hidden=true;}stopButton.disabled=true;stopButton.hidden=true;status.textContent=copy('failed',lang);};
      try{synth.speak(utterance);}catch{utterance.onerror?.();}};
    state.speakNext=speakNext;speakNext();
  }
  function replySpeechFits(value) {
    return typeof value==='string'&&validText(value,6000)&&value.trim().length>0&&new TextEncoder().encode(value).length<=25600;
  }
  const draftSpeechCopy = (key,lang) => ({zh:{start:'朗读建议章节',unsupported:'此浏览器没有可用的本机中文或英文语音，建议文字仍可核对。',tooLong:'这段建议较长，暂时无法朗读；完整文字仍可核对。',recording:'请先结束录音，再朗读建议章节。',failed:'建议章节朗读暂时无法继续。',playing:'正在朗读建议章节；内容仍需核对。',complete:'建议章节朗读完毕。'},en:{start:'Read draft chapter aloud',unsupported:'No suitable on-device Chinese or English voice is available. You can still review the draft text.',tooLong:'This draft is too long to read aloud; the full text is still available for review.',recording:'Finish recording before reading the draft chapter aloud.',failed:'Draft chapter audio could not continue.',playing:'Reading the draft chapter aloud; review is still required.',complete:'Draft chapter reading complete.'}})[lang==='en'?'en':'zh'][key] || replySpeechCopy(key,lang);
  const editionSpeechCopy = (key,lang) => ({zh:{start:'朗读成稿篇章',unsupported:'此浏览器没有可用的本机中文或英文语音，仍可阅读成稿。',tooLong:'这个篇章较长，暂时无法朗读；完整成稿仍可阅读。',recording:'请先结束录音，再朗读成稿篇章。',failed:'成稿篇章朗读暂时无法继续。',playing:'正在朗读已保存的 AI 整理稿；事实仍需核对原始讲述。',complete:'成稿篇章朗读完毕。'},en:{start:'Read saved chapter aloud',unsupported:'No suitable on-device Chinese or English voice is available. The saved text is still readable.',tooLong:'This chapter is too long to read aloud; the complete saved text remains readable.',recording:'Finish recording before reading the saved chapter aloud.',failed:'Saved chapter audio could not continue.',playing:'Reading the saved AI manuscript; check the original accounts for facts.',complete:'Saved chapter reading complete.'}})[lang==='en'?'en':'zh'][key] || replySpeechCopy(key,lang);
  function mountReplySpeech(container,replyText,language,authorized=()=>true,kind='reply',uiLanguage=null) {
    if(kind!=='reply'&&kind!=='draft'&&kind!=='edition')throw new TypeError('Unknown speech content kind');
    if(uiLanguage!==null&&uiLanguage!=='zh'&&uiLanguage!=='en')throw new TypeError('Unknown speech UI language');
    const copy=kind==='draft'?draftSpeechCopy:kind==='edition'?editionSpeechCopy:replySpeechCopy;
    const lang=(uiLanguage??scope().language)==='en'?'en':'zh',wrap=node('section',undefined,'story-reply-speech-controls');wrap.setAttribute('aria-label',kind==='draft'?(lang==='en'?'AI draft chapter audio · review':'AI建议章节朗读 · 待核对'):kind==='edition'?(lang==='en'?'Saved AI manuscript audio · review':'AI 成稿篇章朗读 · 核对原话'):(lang==='en'?'Assistant reply audio':'助手回复朗读'));
    const startButton=button(copy('start',lang)),pauseButton=button(copy('pause',lang)),stopButton=button(copy('stop',lang));
    const status=node('p',undefined,'story-reply-speech-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    for(const control of [startButton,pauseButton,stopButton])control.style.minHeight='44px';
    pauseButton.disabled=true;pauseButton.hidden=true;stopButton.disabled=true;stopButton.hidden=true;
    wrap.style.display='flex';wrap.style.flexWrap='wrap';wrap.style.gap='.5rem';wrap.style.minWidth='0';for(const control of [startButton,pauseButton,stopButton]){control.style.whiteSpace='normal';control.style.minWidth='0';control.style.maxWidth='100%';}status.style.flexBasis='100%';status.style.overflowWrap='anywhere';
    wrap.append(startButton,pauseButton,stopButton,status);
    const fits=replySpeechFits(replyText);if(!fits){startButton.disabled=true;status.textContent=typeof replyText==='string'&&Array.from(replyText).length>6000||typeof replyText==='string'&&new TextEncoder().encode(replyText).length>25600?copy('tooLong',lang):copy('unsupported',lang);}
    else startButton.addEventListener('click',()=>beginNarration({control:wrap,usableText:replyText,storyLanguage:language,authorized,lang,status,progress:null,startButton,pauseButton,stopButton,copy}));
    pauseButton.addEventListener('click',()=>{
      const state=narrationState;
      if(!wrap.isConnected||!state||!state.active||state.control!==wrap||!state.valid())return;
      try{
        if(state.synth.paused){
          state.synth.resume();pauseButton.textContent=copy('pause',lang);
          status.textContent=copy('playing',lang);
        }else{
          state.synth.pause();pauseButton.textContent=copy('resume',lang);
          status.textContent=copy('paused',lang);
        }
      }catch{
        stopNarration(true);status.textContent=copy('failed',lang);
      }
    });
    stopButton.addEventListener('click',()=>{const state=narrationState;if(!wrap.isConnected||!state||!state.active||state.control!==wrap||!state.valid())return;stopNarration(true);status.textContent=copy('stopped',lang);});
    container.append(wrap);let disposed=false;
    return ()=>{if(disposed)return;disposed=true;if(narrationState?.control===wrap)stopNarration();wrap.remove();};
  }
  function mountNarration(container,title,prose,storyLanguage,authorized,lifecycle={}) {
    stopNarration();container.querySelector?.('.story-narration-controls')?.remove();const lang=scope().language==='en'?'en':'zh',wrap=node('section',undefined,'story-narration-controls');wrap.setAttribute('aria-label',lang==='en'?'Chapter narration':'章节朗读');
    const startButton=button(narrationCopy('start',lang)),pauseButton=button(narrationCopy('pause',lang)),stopButton=button(narrationCopy('stop',lang));
    wrap.style.display='flex';wrap.style.flexWrap='wrap';wrap.style.gap='.5rem';wrap.style.width='100%';wrap.style.minWidth='0';
    for(const control of [startButton,pauseButton,stopButton]){control.style.flex='1 1 8rem';control.style.minWidth='0';control.style.minHeight='44px';control.style.whiteSpace='normal';}
    const progress=node('p',undefined,'story-narration-progress');progress.setAttribute('aria-live','off');progress.style.flexBasis='100%';progress.style.margin='.1rem 0';progress.style.opacity='.75';progress.style.overflowWrap='anywhere';
    const status=node('p',undefined,'story-narration-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.style.flexBasis='100%';status.style.overflowWrap='anywhere';pauseButton.disabled=true;pauseButton.hidden=true;stopButton.disabled=true;stopButton.hidden=true;wrap.append(startButton,pauseButton,stopButton,progress,status);container.append(wrap);
    const usableText=`${Array.from(String(title||'')).slice(0,160).join('')}. ${Array.from(String(prose||'')).slice(0,6000).join('')}`.trim();
    const start=()=>beginNarration({control:wrap,usableText,storyLanguage,authorized,lang,status,progress,startButton,pauseButton,stopButton,copy:narrationCopy,onStart:lifecycle.onStart,onComplete:lifecycle.onComplete,onStop:lifecycle.onStop});
    startButton.addEventListener('click',start);
    pauseButton.addEventListener('click',()=>{const state=narrationState;if(!wrap.isConnected||!state||!state.active||state.startButton!==startButton||!state.valid())return;if(state.synth.paused){state.synth.resume();pauseButton.textContent=narrationCopy('pause',lang);}else{state.synth.pause();pauseButton.textContent=narrationCopy('resume',lang);}});
    stopButton.addEventListener('click',()=>{const state=narrationState;if(!wrap.isConnected||!state||!state.active||state.control!==wrap||!state.valid())return;stopNarration(true);status.textContent=narrationCopy('stopped',lang);});return {wrap,start};
  }
  function mountMemoirIntroductionNarration(container,reader,book,owner,context,readerCurrent){
    const prose=book.introduction,bookLanguage=book.language,lang=owner.language==='en'?'en':'zh';
    if(typeof prose!=='string'||!prose.trim())return null;
    let run=null;
    const selectedContext=()=>{const value=context(),section=value.story?.chapters[value.sectionIndex]??null;return {...value,section,frames:section?JSON.stringify(section.asset_ids):'[]'};};
    const wrap=node('section',undefined,'memory-book-introduction-narration');wrap.setAttribute('aria-label',lang==='en'?'Memoir opening narration':'回忆录开篇朗读');
    const status=node('p',undefined,'memory-book-introduction-narration-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.style.flexBasis='100%';status.style.overflowWrap='anywhere';
    let startButton,pauseButton,stopButton;
    const mountedCurrent=()=>{const current=context();return reader===bookReader&&readerCurrent(current.ticket)&&reader.contains(container)&&container.contains(wrap)&&wrap.contains(startButton)&&book.introduction===prose&&book.language===bookLanguage;};
    const start=()=>{
      if(!mountedCurrent())return;
      const selected=selectedContext();run=selected;
      const authorized=()=>{const current=selectedContext();return mountedCurrent()&&run===selected&&selected.ticket===current.ticket&&selected.story===current.story&&selected.storyIndex===current.storyIndex&&selected.sectionIndex===current.sectionIndex&&selected.section===current.section&&selected.frames===current.frames;};
      beginNarration({control:wrap,usableText:prose,storyLanguage:bookLanguage,authorized,lang,status,progress:null,startButton,pauseButton,stopButton,copy:memoirIntroductionNarrationCopy});
    };
    startButton=button(memoirIntroductionNarrationCopy('start',lang),start);pauseButton=button(memoirIntroductionNarrationCopy('pause',lang));stopButton=button(memoirIntroductionNarrationCopy('stop',lang));
    wrap.style.display='flex';wrap.style.flexWrap='wrap';wrap.style.gap='.5rem';wrap.style.minWidth='0';
    for(const control of [startButton,pauseButton,stopButton]){control.style.flex='1 1 8rem';control.style.minWidth='0';control.style.minHeight='44px';control.style.whiteSpace='normal';}
    pauseButton.disabled=true;pauseButton.hidden=true;stopButton.disabled=true;stopButton.hidden=true;wrap.append(startButton,pauseButton,stopButton,status);container.append(wrap);
    pauseButton.addEventListener('click',()=>{const state=narrationState;if(!wrap.isConnected||!state||!state.active||state.control!==wrap||!state.valid())return;try{if(state.synth.paused){state.synth.resume();pauseButton.textContent=memoirIntroductionNarrationCopy('pause',lang);status.textContent=memoirIntroductionNarrationCopy('playing',lang);}else{state.synth.pause();pauseButton.textContent=memoirIntroductionNarrationCopy('resume',lang);status.textContent=lang==='en'?'Reading paused.':'朗读已暂停。';}}catch{stopNarration(true);status.textContent=memoirIntroductionNarrationCopy('failed',lang);}});
    stopButton.addEventListener('click',()=>{const state=narrationState;if(!wrap.isConnected||!state||!state.active||state.control!==wrap||!state.valid())return;stopNarration(true);status.textContent=memoirIntroductionNarrationCopy('stopped',lang);});
    return wrap;
  }
  const message = key => {
    const value=key?text(key):'';
    $('story-workspace-status').textContent=value;
    $('story-guide-status').textContent=guide?value:'';
    $('story-guide-status').toggleAttribute('data-recovery',Boolean(guide&&key&&key===localError));
  };
  function ensureSourceRefreshUI(){
    if(sourceRefreshUI)return sourceRefreshUI;
    const host=$('story-draft-actions'),wrap=node('div',undefined,'story-source-refresh-controls');wrap.style.display='flex';wrap.style.flexWrap='wrap';wrap.style.alignItems='center';wrap.style.gap='.5rem';
    const refresh=button(text('sourceRefreshAction'),()=>{void refreshSources();},'quiet story-source-refresh');
    const label=node('label',undefined,'story-source-refresh-ack-label'),ack=node('input');label.style.display='flex';label.style.alignItems='center';label.style.gap='.5rem';label.style.minHeight='44px';label.style.margin='0';label.style.color='var(--ink)';label.style.fontWeight='400';label.style.lineHeight='1.45';ack.type='checkbox';ack.className='story-source-refresh-ack';ack.style.appearance='auto';ack.style.width='20px';ack.style.height='20px';ack.style.minWidth='20px';ack.style.minHeight='20px';ack.style.flex='0 0 20px';ack.style.margin='0';ack.style.padding='0';ack.style.border='0';ack.style.background='transparent';ack.style.accentColor='var(--accent)';
    ack.addEventListener('change',()=>{if(!wrap.isConnected||wrap.hidden||!label.isConnected||label.hidden||!sourceReviewOptedIn||!draft||draft.saved===true||!sourceRefreshNeedsAcknowledgement||sourceRefreshPending||sourceRefreshRequired){ack.checked=sourceRefreshAcknowledged;return;}sourceRefreshAcknowledged=ack.checked;setSelectionCount();});
    label.append(ack,node('span',text('sourceRefreshAcknowledge')));wrap.append(refresh,label);const exportButton=$('story-export');if(exportButton?.parentNode===host)host.insertBefore(wrap,exportButton);else host.append(wrap);
    sourceRefreshUI={wrap,refresh,ack,label};return sourceRefreshUI;
  }
  function updateSourceRefreshUI(){
    const ui=ensureSourceRefreshUI(),profiledNew=Boolean(sourceReviewOptedIn&&draft&&draft.saved!==true);
    ui.wrap.hidden=!profiledNew||(!sourceRefreshRequired&&!sourceRefreshPending&&!sourceRefreshNeedsAcknowledgement);
    ui.refresh.hidden=!sourceRefreshRequired&&!sourceRefreshPending;ui.refresh.disabled=sourceRefreshPending||busy||readOnly();ui.refresh.textContent=text(sourceRefreshPending?'sourceRefreshBusy':'sourceRefreshAction');
    ui.label.querySelector('span').textContent=text('sourceRefreshAcknowledge');
    ui.label.hidden=!sourceRefreshNeedsAcknowledgement;ui.ack.disabled=sourceRefreshPending||sourceRefreshRequired||busy||readOnly();ui.ack.checked=sourceRefreshAcknowledged;
    for(const check of $('story-chapter-editor').querySelectorAll('.story-source-choice input'))check.disabled=frozen()||sourceRefreshPending||sourceRefreshRequired;
    for(const button of $('story-chapter-editor').querySelectorAll('.story-source-opt-in'))button.disabled=frozen()||sourceRefreshPending||sourceRefreshRequired;
  }
  function resetSourceRefresh(){sourceRefreshEpoch++;sourceRefreshRequired=false;sourceRefreshPending=false;sourceRefreshNeedsAcknowledgement=false;sourceRefreshAcknowledged=false;if(sourceRefreshUI)sourceRefreshUI.ack.checked=false;updateSourceRefreshUI();}
  function invalidateSourceReviewAcknowledgement(){if(sourceRefreshNeedsAcknowledgement){sourceRefreshAcknowledged=false;if(sourceRefreshUI)sourceRefreshUI.ack.checked=false;}}
  const idOK = id => typeof id==='string' && /^[1-9][0-9]{0,18}$/.test(id);
  const validText = (s,max) => typeof s==='string' && Array.from(s).length<=max && !/[\u0000\uD800-\uDFFF]/u.test(s);
  const validDictationCharacters = value => typeof value==='string'&&Boolean(value.trim())&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uD800-\uDFFF]/u.test(value);
  const validRecognizedDictationTranscript = value => validDictationCharacters(value)&&new TextEncoder().encode(value).length<=1024;
  const validEditedDictationTranscript = value => validDictationCharacters(value)&&new TextEncoder().encode(value).length<=65536;
  Object.assign(labels.zh,{relatedDayHeading:'同一天的更多瞬间',relatedDayHelp:'按记录的拍摄日期查找，不代表属于同一个活动。由你选择要加入的画面。',relatedDayFind:'查找同一天的画面',relatedDayMore:'继续查找',relatedDayWorking:'正在查找同一天的画面…',relatedDayEmpty:'没有找到其他画面。没有拍摄日期时，不会使用文件名或上传日期推测。',relatedDayFailed:'暂时无法查找，现有选择和草稿仍保留。',relatedDayAdd:'加入故事',relatedDayAdded:'已加入',relatedDayMatch:'同一记录拍摄日 · 请核对'});
  Object.assign(labels.en,{relatedDayHeading:'More moments from the same day',relatedDayHelp:'Find by recorded capture date. Sharing a day does not establish a shared activity; choose which moments belong.',relatedDayFind:'Find moments from these days',relatedDayMore:'Keep looking',relatedDayWorking:'Finding moments from the same recorded days…',relatedDayEmpty:'No other moments found. Missing capture dates are never inferred from filenames or upload dates.',relatedDayFailed:'Could not find moments. Your selection and draft are kept.',relatedDayAdd:'Add to story',relatedDayAdded:'Added',relatedDayMatch:'Same recorded capture day · review'});
  Object.assign(labels.zh,{findMoreFrames:'查找更多画面',frameSearchChapter:n=>`第 ${n} 章`,frameSearchAdded:'已将新画面添加到故事末尾。',frameSearchChapterFull:'当前章节分组没有空间追加画面。'});
  Object.assign(labels.en,{findMoreFrames:'Find more frames',frameSearchChapter:n=>`Chapter ${n}`,frameSearchAdded:'New frames added at the end of the story.',frameSearchChapterFull:'There is no room to append frames with the current chapter layout.'});
  Object.assign(labels.zh,{relatedDayAdding:'正在核对要加入的画面…',relatedDayAddFailed:'暂时无法添加这张画面，草稿仍保留。'});
  Object.assign(labels.en,{relatedDayAdding:'Checking the frame to add…',relatedDayAddFailed:'Could not add this frame. Your draft is kept.'});
  Object.assign(labels.zh,{undoFrameAppend:'撤销刚添加的画面',frameAppendUndone:'已撤销刚添加的画面。'});
  Object.assign(labels.en,{undoFrameAppend:'Undo last add',frameAppendUndone:'Undid the last frame addition.'});
  Object.assign(labels.zh,{relatedMediaType:'媒体类型',relatedMediaAll:'照片和视频',relatedMediaImage:'只看照片',relatedMediaVideo:'只看视频'});
  Object.assign(labels.en,{relatedMediaType:'Media type',relatedMediaAll:'Photos and videos',relatedMediaImage:'Photos only',relatedMediaVideo:'Videos only'});
  Object.assign(labels.zh,{relatedChapterScope:'拍摄日期来源',relatedAllChapters:'故事中的所有画面',relatedChapter:n=>`第 ${n} 章`,relatedAddToChapter:'加入本章'});
  Object.assign(labels.en,{relatedChapterScope:'Match dates from',relatedAllChapters:'All selected frames',relatedChapter:n=>`Chapter ${n}`,relatedAddToChapter:'Add to chapter'});
  Object.assign(labels.zh,{relatedPreview:'预览',relatedPreviewNamed:id=>`预览画面 ${id}`});
  Object.assign(labels.en,{relatedPreview:'Preview',relatedPreviewNamed:id=>`Preview frame ${id}`});
  Object.assign(labels.zh,{findFramesForChapter:'为本章查找画面',framesAddedToChapter:'已将新画面添加到所选章节。'});
  Object.assign(labels.en,{findFramesForChapter:'Find frames for this chapter',framesAddedToChapter:'New frames added to the selected chapter.'});
  Object.assign(labels.zh,{removeChapterFrame:'移除画面',removeChapterFrameNamed:id=>`移除画面 ${id}`,frameRemoveWorking:'正在核对剩余画面…',frameRemoved:'已从草稿中移除画面。',frameRemoveFailed:'暂时无法移除这张画面，草稿仍保留。',frameRemoveSources:'请先取消选择只与这张画面关联的来源。',undoFrameRemoval:'撤销刚移除的画面',frameRemovalUndone:'已撤销刚才移除的画面。'});
  Object.assign(labels.en,{removeChapterFrame:'Remove',removeChapterFrameNamed:id=>`Remove frame ${id}`,frameRemoveWorking:'Checking the remaining frames…',frameRemoved:'Frame removed from the draft.',frameRemoveFailed:'Could not remove this frame. Your draft is kept.',frameRemoveSources:'Uncheck the sources tied to this frame before removing it.',undoFrameRemoval:'Undo last removal',frameRemovalUndone:'Restored the removed frame.'});
  Object.assign(labels.zh,{moveWithinChapter:'在本章内调整画面顺序',startWithinChapter:'可将第一章的画面设为开头',frameMoveWorking:'正在核对新的画面顺序…',frameMoved:'已更新本章的画面顺序。',frameMoveFailed:'暂时无法调整顺序，草稿仍保留。',undoFrameMove:'撤销刚调整的顺序',frameMoveUndone:'已恢复原来的画面顺序。'});
  Object.assign(labels.en,{moveWithinChapter:'Move within this chapter',startWithinChapter:'Choose an opening frame from the first chapter',frameMoveWorking:'Checking the new frame order…',frameMoved:'Updated the frame order in this chapter.',frameMoveFailed:'Could not move this frame. Your draft is kept.',undoFrameMove:'Undo last move',frameMoveUndone:'Restored the earlier frame order.'});
  const frameEditWords={
    add:{undo:'undoFrameAppend',undone:'frameAppendUndone'},
    remove:{undo:'undoFrameRemoval',undone:'frameRemovalUndone',working:'frameRemoveWorking',failed:'frameRemoveFailed',done:'frameRemoved'},
    move:{undo:'undoFrameMove',undone:'frameMoveUndone',working:'frameMoveWorking',failed:'frameMoveFailed',done:'frameMoved'},
  };
  let relatedEpoch=0,relatedView=null,relatedRenderedResult=null,lastFrameEdit=null;
  function clearRelated(){relatedEpoch++;relatedView=null;relatedRenderedResult=null;$('story-related-items').replaceChildren();$('story-related-status').textContent='';$('story-related-more').hidden=true;}
  const relatedMedia=()=>$('story-related-media')?.value||'all';
  const relatedChapter=()=>draft?.chapters.find(chapter=>chapter.id===$('story-related-chapter')?.value)||null;
  function syncRelatedChapterFilter(){
    const select=$('story-related-chapter'),chapters=draft?.chapters||[];
    if(!select)return;
    const visible=chapters.length>1,key=JSON.stringify([scope().language,chapters.map(chapter=>chapter.id)]);
    if(select.dataset.options!==key){
      const previous=select.value;
      const options=visible?chapters.map((chapter,index)=>new Option(text('relatedChapter')(index+1),chapter.id)):[];
      select.replaceChildren(new Option(text('relatedAllChapters'),'all'),...options);
      if(options.some(option=>option.value===previous))select.value=previous;
      select.dataset.options=key;
    }
    select.parentElement.hidden=!visible;
  }
  function relatedCurrent(view){return relatedView===view&&view.media===relatedMedia()&&view.section===relatedChapter()&&current(view.ticket,view.owner)&&$('story-workspace').open;}
  function relatedRecordedDay(value){
    if(typeof value!=='string'||value.length>128)return null;
    const parts=/^([0-9]{4}-[0-9]{2}-[0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,6})?)?(?:Z|[+-]([0-9]{2}):?([0-9]{2}))?)?$/.exec(value);
    if(!parts)return null;
    const day=parts[1];
    if(day.startsWith('0000')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)return null;
    if(parts[2]!==undefined&&(Number(parts[2])>23||Number(parts[3])>59||Number(parts[4]||0)>59||Number(parts[5]||0)>23||Number(parts[6]||0)>59))return null;
    return day;
  }
  function validRelated(value,seeds,owner,before,media){
    if(!value||Object.keys(value).sort().join(',')!=='has_more,items,library_id,needs_review,next_before_id,recorded_days,seed_asset_ids,version'||value.version!==1||value.library_id!==owner.library||value.needs_review!==true||typeof value.has_more!=='boolean'||
      JSON.stringify(value.seed_asset_ids)!==JSON.stringify(seeds)||!Array.isArray(value.recorded_days)||value.recorded_days.length>STORY_FRAME_LIMIT||
      !value.recorded_days.every(day=>typeof day==='string'&&day.length===10&&relatedRecordedDay(day)===day)||
      JSON.stringify(value.recorded_days)!==JSON.stringify([...new Set(value.recorded_days)].sort())||
      !Array.isArray(value.items)||value.items.length>20||new Set(value.items.map(item=>item?.id)).size!==value.items.length||
      !(value.has_more?idOK(value.next_before_id)&&BigInt(value.next_before_id)<2n**63n:value.next_before_id===null))return false;
    let prior=before?BigInt(before):2n**63n;
    for(const item of value.items){
      if(!item||!idOK(item.id)||seeds.includes(item.id)||BigInt(item.id)>=prior||!['image','video'].includes(item.kind)||media!=='all'&&media!==item.kind||
        item.match_reason!=='same_recorded_capture_day'||!relatedRecordedDay(item.taken_at)||
        !value.recorded_days.includes(relatedRecordedDay(item.taken_at))||item.thumbnail_url!==`/assets/${item.id}/thumbnail?library=${encodeURIComponent(owner.library)}`)return false;
      prior=BigInt(item.id);
    }
    return !value.has_more||(!before||BigInt(value.next_before_id)<BigInt(before))&&(!value.items.length||BigInt(value.next_before_id)<=prior);
  }
  function renderRelated(){
    syncRelatedChapterFilter();
    if(relatedView&&relatedView.section!==relatedChapter())clearRelated();
    const view=relatedView,result=view?.result??null,root=$('story-related-items');
    const pending=Boolean(view?.busy||view?.adding);
    const filterDisabled=frozen()||sourceRefreshPending||Boolean(view?.adding);
    const chapterFilter=$('story-related-chapter');if(chapterFilter)chapterFilter.disabled=filterDisabled;
    const filter=$('story-related-media');if(filter)filter.disabled=filterDisabled;
    $('story-related-find').disabled=frozen()||sourceRefreshPending||!selected.size||pending;
    $('story-related-more').hidden=!result?.has_more;
    $('story-related-more').disabled=frozen()||sourceRefreshPending||pending||!view?.seeds.every(id=>selected.has(id));
    if(relatedRenderedResult!==result){
      const cards=(result?.items||[]).map(item=>{
        const card=node('article',undefined,'story-related-card'),img=node('img');img.src=mediaURL(item.id,'thumbnail');img.alt='';img.loading='lazy';
        const label=node('p',`${item.kind==='video'?'▶ ':''}${item.id} · ${item.taken_at.slice(0,10)}`);
        const add=button('',()=>{if(relatedView?.result===result)void addRelatedFrame(relatedView,item,add);});
        add.dataset.relatedId=item.id;
        const actions=node('div',undefined,'story-related-card-actions');
        if(openRelatedAsset){
          const preview=button('',event=>{
            const view=relatedView,trigger=event.currentTarget;
            const isCurrent=()=>trigger.isConnected&&view?.result===result&&relatedCurrent(view);
            if(isCurrent()&&!view.busy&&!view.adding)openRelatedAsset(item,{isCurrent,trigger,items:result.items});
          },'quiet story-related-preview');
          preview.dataset.previewId=item.id;preview.setAttribute('aria-haspopup','dialog');actions.append(preview);
        }
        actions.append(add);card.append(img,label,actions);return card;
      });
      root.replaceChildren(...cards);relatedRenderedResult=result;
    }
    if(!view)return;
    const status=$('story-related-status'),message=text(view.adding?'relatedDayAdding':view.addError?'relatedDayAddFailed':view.busy?'relatedDayWorking':view.error?'relatedDayFailed':result?.items.length?'relatedDayMatch':'relatedDayEmpty');
    if(status.textContent!==message)status.textContent=message;
    const cannotAdd=frameSearchBlocked()||pending||frameSearchLimit(view.section)<=0;
    for(const preview of root.querySelectorAll('.story-related-preview')){
      const label=text('relatedPreview');if(preview.textContent!==label)preview.textContent=label;
      preview.setAttribute('aria-label',text('relatedPreviewNamed')(preview.dataset.previewId));
      preview.disabled=pending||scope().locked;
    }
    for(const add of root.querySelectorAll('button[data-related-id]')){
      const added=selected.has(add.dataset.relatedId),label=text(added?'relatedDayAdded':view.section?'relatedAddToChapter':'relatedDayAdd');
      if(add.textContent!==label)add.textContent=label;
      add.disabled=cannotAdd||added;
    }
  }
  async function addRelatedFrame(view,item,trigger){
    if(!relatedCurrent(view)||view.busy||view.adding||!view.result.items.includes(item)||selected.has(item.id))return;
    const target=frameAppendTarget({related:view,section:view.section});if(!target||target.limit<=0)return;
    const restoreFocus=document.activeElement===trigger;
    view.adding=item.id;view.addError=false;renderRelated();syncFrameSearch();
    const active=()=>relatedCurrent(view)&&view.adding===item.id;
    try{
      const appended=await target.append([item],active);
      if(active())view.addError=!appended;
    }catch(error){
      if(active()){
        view.addError=true;
        if([401,403].includes(error?.status))onError(error);
      }
    }finally{
      if(active()){
        view.adding=null;renderRelated();syncFrameSearch();
        if(restoreFocus&&(document.activeElement===document.body||document.activeElement===trigger)){
          const next=!trigger.disabled?trigger:$('story-related-items').querySelector('button:not([disabled])')||$('story-selection-count');
          next.focus({preventScroll:true});
        }
      }
    }
  }
  async function findRelated(more=false){
    if(!relatedRequest||frozen()||sourceRefreshPending||scope().locked||!selected.size||relatedView?.busy||relatedView?.adding)return;
    const media=relatedMedia(),section=relatedChapter();
    const owner={...scope()},ticket=generation,before=more?relatedView?.result?.next_before_id:'';
    const seeds=more?relatedView?.seeds:section?.asset_ids.slice()||items.filter(item=>selected.has(item.id)).map(item=>item.id);
    if(!seeds||more&&(!relatedView?.result?.has_more||relatedView.media!==media||relatedView.section!==section||!seeds.every(id=>selected.has(id))))return;
    const selection=JSON.stringify(items.filter(item=>selected.has(item.id)).map(item=>item.id)),epoch=++relatedEpoch;
    const view={owner,ticket,seeds,media,section,busy:true,result:more?relatedView.result:null,error:false};relatedView=view;renderRelated();
    try{
      const result=await relatedRequest({asset_ids:seeds.join(','),before_id:before},media);
      if(!relatedCurrent(view)||relatedEpoch!==epoch)return;
      if(selection!==JSON.stringify(items.filter(item=>selected.has(item.id)).map(item=>item.id))){clearRelated();renderRelated();return;}
      if(!validRelated(result,seeds,owner,before,media))throw new Error('Invalid related moment response');
      view.result=result;view.error=false;
    }catch(error){
      if(!relatedCurrent(view)||relatedEpoch!==epoch)return;
      view.error=true;if([401,403].includes(error?.status))onError(error);
    }finally{if(relatedCurrent(view)&&relatedEpoch===epoch){view.busy=false;renderRelated();}}
  }
  function guideCurrent(view=guide){
    const owner=scope();
    return Boolean(view&&guide===view&&view.ticket===generation&&!owner.locked&&owner.account===view.owner.account&&owner.library===view.owner.library);
  }
  function guideEntryReady(){return shelfReady&&canCreate&&shelfBinding===JSON.stringify([scope().account,scope().library])&&!scope().locked;}
  function endGuide(){
    guide=null;delete $('story-workspace').dataset.guideStep;
    $('story-workspace').setAttribute('aria-labelledby','story-workspace-heading');
    for(const id of ['story-guide-progress','story-guide-intro','story-guide-review','story-guide-actions'])$(id).hidden=true;
    $('story-guide-status').textContent='';$('story-guide-review').replaceChildren();
  }
  function renderGuideReview(){
    const root=$('story-guide-review');root.replaceChildren();if(!guideCurrent()||!draft)return;
    root.append(node('p',text('guideDraftOnly'),'eyebrow'),node('h3',draft.title),node('p',text('guideCount')(draft.items.length,draft.chapters.length),'fine'));
    for(const [index,section] of draft.chapters.entries()){
      const card=node('article',undefined,'story-guide-review-chapter'),strip=node('div',undefined,'story-chapter-strip');
      card.append(node('h4',`${index+1}. ${section.title}`));
      for(const id of section.asset_ids){
        strip.append(frameThumbnail(id,id,null,draft.items.find(item=>item.id===id)?.kind));
      }
      card.append(strip,node('p',section.narration||text('guideNoWords'),'story-guide-review-words'));root.append(card);
    }
    root.append(node('p',text('guideSources'),'story-guide-source-note'));
  }
  function syncGuide(){
    const entryReady=guideEntryReady();
    onStoryAccess?.(shelfReady?(entryReady?STORY_FRAME_LIMIT:0):null);
    $('memory-guide').hidden=!entryReady;$('memory-guide').disabled=busy||Boolean(pendingSave)||!galleryItems.length;
    $('memory-create').classList.toggle('primary',!entryReady);$('memory-create').classList.toggle('quiet',entryReady);
    if(!guide)return;
    if(!guideCurrent()){endGuide();return;}
    const step=guide.step,progress=$('story-guide-progress');$('story-workspace').dataset.guideStep=step;
    $('story-workspace').setAttribute('aria-labelledby','story-guide-heading');
    $('story-guide-review').setAttribute('aria-label',text('guideReview'));
    for(const id of ['story-guide-progress','story-guide-intro','story-guide-actions'])$(id).hidden=false;
    progress.setAttribute('aria-label',text('guideProgress'));const list=progress.querySelector('ol');list.replaceChildren();
    for(const [index,key] of ['frames','words','review'].entries()){
      const item=node('li');item.append(node('span',String(index+1),'story-guide-step-number'),node('span',text({frames:'guideStepFrames',words:'guideStepWords',review:'guideStepReview'}[key])));
      if(key===step)item.setAttribute('aria-current','step');list.append(item);
    }
    const heading={frames:'guideFrames',words:'guideWords',review:'guideReview'}[step];$('story-guide-heading').textContent=text(heading);$('story-guide-help').textContent=text(heading+'Help');
    $('story-guide-review').hidden=step!=='review';if(step==='review')renderGuideReview();
    const disabled=frozen()||sourceRefreshPending;
    $('story-guide-next').hidden=step==='review';$('story-guide-next').disabled=disabled||Boolean(dictation)||titleComposing||(step==='frames'?!selected.size:!draft);
    $('story-guide-next').textContent=text(busy?'working':step==='frames'?'guideNext':'guideToReview');
    $('story-guide-back').hidden=step==='frames';$('story-guide-back').disabled=disabled||Boolean(dictation)||titleComposing;
    $('story-guide-advanced').disabled=disabled||Boolean(dictation)||titleComposing;
  }
  function focusGuide(){$('story-guide-heading').focus({preventScroll:true});$('story-workspace').scrollTop=0;}
  async function advanceGuide(){
    const view=guide;if(!guideCurrent(view)||!$('story-workspace').open||frozen()||sourceRefreshPending||!dictationGuard()||titleComposing)return;
    if(view.step==='frames'){
      if(!selected.size)return;
      const expected=items.filter(item=>selected.has(item.id)).map(item=>item.id);
      if(!draft||draft.saved||JSON.stringify(expected)!==JSON.stringify(draft.items.map(item=>item.id))||draft.theme!==$('story-workspace-theme').value)await build();
      if(!guideCurrent(view)||!$('story-workspace').open||!draft||busy)return;view.step='words';
    }else if(view.step==='words'){
      if(!draft)return;
      if(!$('story-workspace-title').value.trim()){message('needsTitle');$('story-workspace-title').focus();return;}
      if(!draft.chapters.some(section=>section.narration.trim())){message('guideNeedsWords');$('story-chapter-editor').querySelector('.story-chapter-card textarea')?.focus();return;}
      if(draft.chapters.some(section=>new TextEncoder().encode(section.narration).length>6000)){message('textTooLong');return;}
      draft.title=$('story-workspace-title').value;view.step='review';
    }else return;
    message('');syncGuide();focusGuide();
  }
  function startGuide(){if(guideEntryReady())open(null,'everyday',true);}
  function dateLabel(item) {
    if(item.taken_at)return `${text('capture')} · ${String(item.taken_at).slice(0,10)}`;
    if(item.date_hint)return `${text(item.date_hint.source==='received'?'received':'filename')} · ${item.date_hint.value.slice(0,10)}`;
    return text('unknown');
  }
  function chapterFrameSlots(story,section){
    // Existing source links need to be included explicitly when saving a changed chapter.
    if(story.saved&&!refsFor(story)?.available)return 0;
    return STORY_FRAMES_PER_CHAPTER-section.asset_ids.length;
  }
  function frameSearchLimit(section=null){
    const remaining=STORY_FRAME_LIMIT-selected.size;
    if(section)return draft?.chapters.includes(section)?Math.min(remaining,chapterFrameSlots(draft,section)):0;
    return draft?Math.min(remaining,chapterFrameSlots(draft,draft.chapters.at(-1))+(STORY_CHAPTER_LIMIT-draft.chapters.length)*STORY_FRAMES_PER_CHAPTER):remaining;
  }
  const frameSearchBlocked=()=>frozen()||sourceRefreshPending||sourceRefreshRequired||Boolean(dictation)||titleComposing||
    Boolean(draftPreparation.proposal)||Boolean(draft?.saved&&!refsFor(draft));
  function frameUndoSnapshot(){
    const refs=refsFor(draft),direction=$('story-draft-preparation')?.querySelector('.story-draft-direction')?.value||'';
    return JSON.stringify([items.map(item=>[item.id,selected.has(item.id)]),titleSnapshot(),$('story-workspace-theme').value,activeLocalRevision,localReviewRequired,
      sourceRefreshAcknowledged,refs?.available,refs?.groups&&[...refs.groups],direction]);
  }
  function frameUndoCurrent(edit){
    return edit&&current(edit.ticket,edit.owner)&&$('story-workspace').open&&items===edit.afterItems&&
      selected===edit.afterSelection&&draft===edit.afterDraft&&frameUndoSnapshot()===edit.snapshot;
  }
  function syncFrameSearch(){
    const trigger=$('story-find-more-frames');if(!trigger)return;
    const limit=frameSearchLimit();
    const pending=frameSearchBlocked()||Boolean(relatedView?.adding);
    trigger.disabled=!openFrameSearch||pending||limit<=0;
    $('story-find-more-limit').hidden=limit>0||selected.size>=STORY_FRAME_LIMIT;
    for(const button of $('story-chapter-editor').querySelectorAll('.story-chapter-find-frames,.story-chapter-remove-frame')){
      const section=draft?.chapters.find(value=>value.id===button.dataset.chapterId);
      const removing=button.classList.contains('story-chapter-remove-frame');
      button.disabled=pending||!section||(removing?!chapterFrameEditAllowed(draft,section):frameSearchLimit(section)<=0);
    }
    const undo=$('story-undo-frames');
    if(undo){
      if(lastFrameEdit&&!frameUndoCurrent(lastFrameEdit))lastFrameEdit=null;
      const label=text(frameEditWords[lastFrameEdit?.kind||'add'].undo);
      if(undo.textContent!==label)undo.textContent=label;
      undo.hidden=!lastFrameEdit;undo.disabled=pending;
    }
  }
  function undoFrameEdit(){
    const edit=lastFrameEdit;
    if(frameSearchBlocked()||relatedView?.adding||!frameUndoCurrent(edit))return;
    lastFrameEdit=null;
    const before=edit.before;
    items=before.items;selected=before.selected;draft=before.draft;selectionPage=before.page;
    dirty=before.dirty;downloaded=before.downloaded;sourceRefreshAcknowledged=before.sourceAcknowledged;
    clearRelated();invalidateTitles();
    if(draft)renderFrameEdits();
    renderSelection(true);message(frameEditWords[edit.kind].undone);
    $('story-selection-count').focus({preventScroll:true});
  }
  function loadedFrameThumbnails(root,selector){
    const thumbnails=new Map();
    for(const img of root.querySelectorAll(selector))if(img.complete&&img.naturalWidth)thumbnails.set(img.getAttribute('src'),img);
    return thumbnails;
  }
  function frameThumbnail(id,alt,loaded,kind){
    const url=mediaURL(id,'thumbnail'),existing=loaded?.get(url);
    if(existing)return existing;
    const img=node('img');img.loading='lazy';img.alt=alt;
    img.addEventListener('error',()=>{
      // Approval may precede poster generation. Preserve the frame and its
      // position, without fetching a video or original as a fallback.
      img.hidden=true;
      const icon=node('span',undefined,'story-poster-missing');
      const video=kind==='video';
      const label=text(video?'choiceVideo':kind==='image'?'photo':'choiceFrame')+' '+id+' · '+text('previewMissing');
      icon.dataset.kind=kind||'unknown';icon.setAttribute('role','img');icon.setAttribute('aria-label',label);
      icon.title=label;
      icon.append($(video?'media-video-icon':'media-photo-icon').content.cloneNode(true));
      img.after(icon);
    },{once:true});
    img.src=url;
    return img;
  }
  function renderFrameEdits(){
    const direction=$('story-draft-preparation')?.querySelector('.story-draft-direction')?.value;
    const active=document.activeElement,section=active?.closest('.story-chapter-card');
    const field=section&&['input[maxlength="160"]','textarea[maxlength="6000"]'].find(selector=>active.matches(selector));
    const range=field?[active.selectionStart,active.selectionEnd,active.selectionDirection]:null;
    renderEditor(true);
    const nextDirection=$('story-draft-preparation')?.querySelector('.story-draft-direction');
    if(nextDirection&&direction!==undefined)nextDirection.value=direction;
    if(field){
      const next=Array.from($('story-chapter-editor').querySelectorAll('.story-chapter-card'))
        .find(card=>card.dataset.chapterId===section.dataset.chapterId)?.querySelector(field);
      next?.focus({preventScroll:true});
      next?.setSelectionRange(...range);
    }
  }
  async function freshFrameSelection(story,assetIds,owner){
    const result=await request({asset_ids:assetIds.join(','),theme:story.theme,language:story.language,title:''});
    return validDraft(result,assetIds,owner)&&result.saved===false&&result.theme===story.theme&&result.language===story.language?result:null;
  }
  function applyFrameEdit(nextItems,assetIds,nextDraft,{related=null,kind='add'}={}){
    const before={items,selected,draft,page:selectionPage,dirty,downloaded,sourceAcknowledged:sourceRefreshAcknowledged};
    items=nextItems;selected=new Set(assetIds);
    if(related)selectionPage=Math.floor(Math.max(0,items.findIndex(item=>item.id===related.adding))/8);
    else clearRelated();
    if(nextDraft){
      const freshItems=new Map(nextDraft.items.map(item=>[item.id,item]));
      items=items.map(item=>freshItems.get(item.id)||item);
      draft=nextDraft;dirty=true;downloaded=false;
      if(related?.section)related.section=draft.chapters.find(section=>section.id===related.section.id);
      invalidateTitles();invalidateSourceReviewAcknowledgement();renderFrameEdits();
    }
    lastFrameEdit={before,owner:{...scope()},ticket:generation,afterItems:items,afterSelection:selected,afterDraft:draft,snapshot:frameUndoSnapshot(),kind};
    renderSelection(true);
  }
  function frameAppendTarget({related=null,section=null}={}){
    const owner={...scope()},ticket=generation,story=draft,pool=items,selection=selected;
    const orderedIds=()=>items.filter(item=>selected.has(item.id)).map(item=>item.id);
    const assetIds=Object.freeze(orderedIds()),key=assetIds.join(',');
    const limit=Math.min(JUDE_FRAME_BATCH_LIMIT,frameSearchLimit(section));
    const anchor=section?.asset_ids.at(-1),insertAt=section?assetIds.indexOf(anchor)+1:assetIds.length;
    const isCurrent=()=>current(ticket,owner)&&$('story-workspace').open&&draft===story&&items===pool&&selected===selection&&
      !frameSearchBlocked()&&(!section||story.chapters.includes(section)&&section.asset_ids.at(-1)===anchor)&&orderedIds().join(',')===key;
    if(!owner.account||!owner.library||section&&!insertAt||!isCurrent())return;
    const chapterNumber=section?story.chapters.indexOf(section)+1:null;
    return {assetIds,limit,chapterNumber,isCurrent,append:async(chosen,isHandoffCurrent)=>{
      if(!isCurrent()||!isHandoffCurrent())return false;
      const additions=new Map(),existing=new Set(assetIds);
      for(const item of chosen){
        if(!item||!idOK(item.id)||!['image','video'].includes(item.kind))return false;
        if(!existing.has(item.id)&&!additions.has(item.id))additions.set(item.id,item);
      }
      const addedIds=[...additions.keys()];
      if(!addedIds.length||addedIds.length>Math.min(limit,frameSearchLimit(section)))return false;
      const expected=[...assetIds.slice(0,insertAt),...addedIds,...assetIds.slice(insertAt)];
      let nextDraft=null;
      if(story){
        // Use the preview for current frame metadata and the new selection revision.
        const fresh=await freshFrameSelection(story,expected,owner);
        if(!isCurrent()||!isHandoffCurrent()||addedIds.length>frameSearchLimit(section))return false;
        if(!fresh||fresh.items.some(item=>additions.has(item.id)&&additions.get(item.id).kind!==item.kind))return false;
        const chapters=[...story.chapters],destination=section||chapters.at(-1),destinationIndex=chapters.indexOf(destination);
        const intoChapter=addedIds.slice(0,chapterFrameSlots(story,destination));
        if(intoChapter.length)chapters[destinationIndex]={...destination,asset_ids:[...destination.asset_ids,...intoChapter]};
        for(let offset=intoChapter.length;offset<addedIds.length;offset+=STORY_FRAMES_PER_CHAPTER){
          const number=chapters.length+1;
          chapters.push({id:`chapter-${number}`,title:labels[story.language].frameSearchChapter(number),narration:'',
            asset_ids:addedIds.slice(offset,offset+STORY_FRAMES_PER_CHAPTER),evidence_ids:[]});
        }
        nextDraft={...story,title:$('story-workspace-title').value,items:fresh.items,chapters,selection_revision:fresh.selection_revision};
        if(!validDraft(nextDraft,expected,owner,sourceProfileLoaded))return false;
        if(intoChapter.length&&authoredNarrations.has(destination))authoredNarrations.add(chapters[destinationIndex]);
      }
      // Move any reselected pool entries to the point where the new frames belong.
      const retained=pool.filter(item=>!additions.has(item.id));
      const poolIndex=section?retained.findIndex(item=>item.id===anchor)+1:retained.length;
      const nextItems=[...retained.slice(0,poolIndex),...additions.values(),...retained.slice(poolIndex)];
      applyFrameEdit(nextItems,expected,nextDraft,{related});
      message(section?'framesAddedToChapter':'frameSearchAdded');
      const nextTarget=section?frameAppendTarget({section:nextDraft.chapters[chapterNumber-1]}):null;
      return {nextTarget};
    }};
  }
  function findMoreFrames(event,section=null){
    if(relatedView?.adding)return;
    const target=frameAppendTarget({section});
    if(target&&target.limit>0)openFrameSearch?.(target,event.currentTarget);
  }
  function chapterFrameEditAllowed(story,section){
    return story===draft&&section.asset_ids.length>1&&story.chapters.includes(section)&&!frameSearchBlocked()&&
      !relatedView?.adding&&(!story.saved||refsFor(story)?.available);
  }
  function removeChapterFrame(story,section,assetId,trigger){
    if(!chapterFrameEditAllowed(story,section)||!trigger.isConnected||!$('story-workspace').open||!section.asset_ids.includes(assetId))return;
    const status=trigger.closest('.story-chapter-card').querySelector('.story-chapter-frame-status');
    const remaining=section.asset_ids.filter(id=>id!==assetId),retainedSources=evidenceForAssets(story.items,remaining);
    if(section.evidence_ids.some(id=>!retainedSources.has(id))){status.textContent=text('frameRemoveSources');return;}
    void updateDraftChapterFrames(story,section,remaining,items.filter(item=>item.id!==assetId),{kind:'remove',trigger,status});
  }
  function draftFrameMove(assetId,step){
    const section=draft?.chapters.find(chapter=>chapter.asset_ids.includes(assetId));
    if(!section||!chapterFrameEditAllowed(draft,section))return null;
    const from=section.asset_ids.indexOf(assetId),to=step===0?0:from+step;
    if(to<0||to>=section.asset_ids.length||from===to||step===0&&section!==draft.chapters[0])return null;
    return {section,from,to};
  }
  function moveDraftFrame(assetId,step,trigger){
    const move=draftFrameMove(assetId,step);if(!move||!trigger.isConnected||!$('story-workspace').open)return;
    const {section,from,to}=move,ordered=[...section.asset_ids];
    ordered.splice(from,1);ordered.splice(to,0,assetId);
    const poolById=new Map(items.map(item=>[item.id,item]));
    const replacements=new Map(section.asset_ids.map((id,index)=>[id,poolById.get(ordered[index])]));
    const nextItems=items.map(item=>replacements.get(item.id)||item);
    void updateDraftChapterFrames(draft,section,ordered,nextItems,{kind:'move',trigger,status:$('story-workspace-status')});
  }
  async function updateDraftChapterFrames(story,section,assetIds,nextItems,{kind,trigger,status}){
    const expected=story.chapters.flatMap(chapter=>chapter===section?assetIds:chapter.asset_ids);
    const words=frameEditWords[kind];
    const owner={...scope()},ticket=generation,restoreFocus=document.activeElement===trigger;
    const active=()=>current(ticket,owner)&&draft===story&&story.chapters.includes(section)&&$('story-workspace').open;
    busy=true;status.textContent=text(words.working);setSelectionCount();
    let applied=false;
    try{
      const fresh=await freshFrameSelection(story,expected,owner);
      if(!active())return;
      if(!fresh){status.textContent=text(words.failed);return;}
      const nextSection={...section,asset_ids:assetIds};
      const nextDraft={...story,title:$('story-workspace-title').value,items:fresh.items,
        chapters:story.chapters.map(chapter=>chapter===section?nextSection:chapter),selection_revision:fresh.selection_revision};
      if(!validDraft(nextDraft,expected,owner,sourceProfileLoaded)){status.textContent=text(words.failed);return;}
      if(authoredNarrations.has(section))authoredNarrations.add(nextSection);
      applyFrameEdit(nextItems,expected,nextDraft,{kind});
      applied=true;message(words.done);
    }catch(error){
      if(!active())return;
      status.textContent=text(words.failed);
      if([401,403].includes(error?.status))onError(error);
    }finally{
      if(current(ticket,owner)){
        busy=false;setSelectionCount();
        if(restoreFocus&&(document.activeElement===document.body||document.activeElement===trigger)){
          const target=applied?$('story-undo-frames'):trigger;
          if(target.isConnected&&!target.disabled)target.focus({preventScroll:!applied});
        }
      }
    }
  }
  function setSelectionCount() {
    syncStoryPreviewLabel();
    $('story-selection-count').textContent=`${selected.size} / ${STORY_FRAME_LIMIT} · ${text('selected')} · ${text('selectionTotal')(items.length)}`;
    syncChapterStructureAvailability();
    syncLocalControls();
    $('story-build').disabled=frozen()||sourceRefreshPending||!selected.size;
    $('story-workspace-title').disabled=frozen();$('story-workspace-theme').disabled=frozen()||sourceRefreshPending;
    if(titleView)titleView.action.disabled=frozen()||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||titleComposing||titleView.busy;
    for(const el of $('story-chapter-editor').querySelectorAll('input,textarea'))el.disabled=frozen();
    for(const button of $('story-chapter-editor').querySelectorAll('.story-dictation-record'))button.disabled=frozen()||sourceRefreshPending||dictationPending();
    for(const button of $('story-chapter-editor').querySelectorAll('.story-draft-keep-original'))button.disabled=frozen()||sourceRefreshPending;
    $('story-save-memory').hidden=!canCreate && !draft?.can_edit;
    const reviewRequired=Boolean(draftPreparation.proposal&&!pendingSave&&(draftProposalFingerprint()!==draftPreparation.reviewedFingerprint||!$('story-draft-preparation')?.querySelector('.story-draft-reviewed')?.checked));
    $('story-save-memory').disabled=busy||localBusy||Boolean(draftPreparation.pending)||localReviewRequired||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||readOnly()||!draft||reviewRequired;
    $('story-save-memory').textContent=text(busy?'savingMemory':pendingSave?'retrySave':'saveMemory');
    if(appliedDraft&&(!dirty||draft?.id!==appliedDraft.id||draft.revision!==appliedDraft.revision))appliedDraft=null;
    const approvalStatus=$('story-approval-status'),approvalText=appliedDraft?text('appliedToDraft'):'';
    approvalStatus.hidden=!appliedDraft;
    if(approvalStatus.textContent!==approvalText)approvalStatus.textContent=approvalText;
    $('story-export').disabled=Boolean(draftPreparation.pending||draftPreparation.proposal);
    $('story-reload-memory').hidden=!draft?.id;
    for(const check of $('story-selection').querySelectorAll('input'))check.disabled=frozen()||sourceRefreshPending||(!check.checked&&selected.size>=STORY_FRAME_LIMIT);
    for(const b of $('story-selection').querySelectorAll('button')){
      const {orderId,orderStep,startId,edge}=b.dataset;
      if(draft&&(orderId||startId)){
        b.disabled=!draftFrameMove(startId||orderId,startId?0:Number(orderStep));
        b.title=text(startId?'startWithinChapter':'moveWithinChapter');
      }else{
        b.disabled=frozen()||sourceRefreshPending||edge==='true'||Boolean(startId&&(!selected.has(startId)||items.find(item=>selected.has(item.id))?.id===startId));
        b.removeAttribute('title');
      }
    }
    $('story-selection-clear').disabled=frozen()||sourceRefreshPending||!selected.size;
    $('story-selection-first').disabled=frozen()||sourceRefreshPending||!items.length;
    $('story-selection-first').hidden=items.length<=STORY_FRAME_LIMIT;
    syncFrameSearch();
    $('story-selection-pages').hidden=items.length<=8;
    $('story-selection-previous').disabled=frozen()||sourceRefreshPending||selectionPage===0;
    $('story-selection-next').disabled=frozen()||sourceRefreshPending||(selectionPage+1)*8>=items.length;
    $('story-selection-page').textContent=items.length?text('framesPage')(selectionPage*8+1,Math.min((selectionPage+1)*8,items.length),items.length):'';
    updateSourceRefreshUI();
    renderRelated();
    syncGuide();
    syncDraftPreparationPanel();
  }
  function syncStoryPreviewLabel(){const preview=$('story-preview');if(!preview)return;preview.dataset.storyWord=draft?.saved&&draft.can_edit&&!dirty&&!pendingSave?'savedDraftingHandoff':'read';preview.textContent=text(preview.dataset.storyWord);}
  function replaceSelection(next) {
    if(frozen()||sourceRefreshPending||!canDiscard())return;
    clearDraftProposal(null,false,false);
    clearRelated();selectionPage=0;selected=new Set(next);invalidateTitles();titleView=null;draft=null;contributionRefs=null;refsLoadEpoch++;dirty=false;downloaded=false;
    $('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;message('');renderSelection();
  }
  function renderSelection(keepThumbnails=false) {
    selectionPage=Math.max(0,Math.min(selectionPage,Math.ceil(items.length/8)-1));
    const pool=items,owner={...scope()},start=selectionPage*8,root=$('story-selection');
    const loaded=keepThumbnails?loadedFrameThumbnails(root,'.story-frame-choice img'):null;
    root.replaceChildren();
    for(const [offset,item] of items.slice(start,start+8).entries()) {
      const position=start+offset;
      const card=node('div',undefined,'story-frame-choice'),label=node('label');
      const choiceCurrent=()=>items===pool&&card.parentNode===root&&scope().account===owner.account&&scope().library===owner.library&&!scope().locked;
      const check=node('input');check.type='checkbox';check.value=item.id;check.checked=selected.has(item.id);
      check.setAttribute('aria-label',`${text(item.kindKnown===false?'choiceFrame':item.kind==='video'?'choiceVideo':'photo')} ${item.id}`);
      const img=frameThumbnail(item.id,'',loaded,item.kindKnown===false?null:item.kind);
      check.addEventListener('change',()=>{if(!choiceCurrent())return;if(frozen()||sourceRefreshPending||!canDiscard()){check.checked=selected.has(item.id);return;}if(check.checked&&!selected.has(item.id)&&selected.size>=STORY_FRAME_LIMIT){check.checked=false;message('selectionLimit');setSelectionCount();return;}void cancelStoryPreparation();clearDraftProposal(null,true,false);clearRelated();if(check.checked)selected.add(item.id);else selected.delete(item.id);invalidateTitles();titleView=null;draft=null;contributionRefs=null;refsLoadEpoch++;dirty=false;downloaded=false;$('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;message('');setSelectionCount();});
      label.append(check,img,node('span',`${item.kind==='video'?'▶ ':''}${item.id}`));
      const order=node('div',undefined,'story-frame-order');
      for(const [direction,word,symbol] of [[-1,'moveEarlier','←'],[1,'moveLater','→']]){
        const b=button(symbol,event=>{
          if(!choiceCurrent())return;
          if(draft){moveDraftFrame(item.id,direction,event.currentTarget);return;}
          if(frozen()||sourceRefreshPending||position+direction<0||position+direction>=items.length)return;
          if(dirty&&!downloaded&&!window.confirm(text('leave')))return;
          void cancelStoryPreparation();clearDraftProposal(null,true,false);
          [items[position],items[position+direction]]=[items[position+direction],items[position]];
          invalidateTitles();titleView=null;draft=null;contributionRefs=null;refsLoadEpoch++;dirty=false;
          $('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;renderSelection();
        });
        b.setAttribute('aria-label',text(word)+' '+item.id);b.dataset.orderId=item.id;b.dataset.orderStep=String(direction);
        b.dataset.edge=String(position+direction<0||position+direction>=items.length);order.append(b);
      }
      const first=button(text('startWithFrame'),event=>{
        if(!choiceCurrent())return;
        if(draft){moveDraftFrame(item.id,0,event.currentTarget);return;}
        if(frozen()||sourceRefreshPending||!selected.has(item.id)||!canDiscard())return;
        clearDraftProposal(null,false,false);
        items.splice(position,1);items.unshift(item);selectionPage=0;invalidateTitles();titleView=null;draft=null;contributionRefs=null;refsLoadEpoch++;dirty=false;downloaded=false;
        $('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;message('');renderSelection();
      });first.dataset.startId=item.id;first.setAttribute('aria-label',text('startWithFrame')+' '+item.id);first.className='story-frame-start';order.append(first);
      order.addEventListener('click',event=>{event.preventDefault();});card.append(label,order);$('story-selection').append(card);
    }
    setSelectionCount();
  }
  function validDraft(value, expected, owner, sourceReview=false) {
    if(sourceReview?(!Object.hasOwn(value||{},'source_policy')||![null,SOURCE_POLICY].includes(value.source_policy)):Object.hasOwn(value||{},'source_policy'))return false;
    if(value?.saved && (!uuidOK(value.id)||!/^[1-9][0-9]{0,18}$/.test(value.revision)||typeof value.can_edit!=='boolean'))return false;
    if(!value || value.version!==1 || value.library_id!==owner.library || ![true,false].includes(value.saved) || value.state!=='draft' ||
       value.generator!==(value.saved?'family_edited_outline':'evidence_outline') || value.needs_review!==true || !validText(value.title,160) ||
       !Array.isArray(value.items) || value.items.length<1 || value.items.length>STORY_FRAME_LIMIT || new Set(value.items.map(i=>i.id)).size!==value.items.length || JSON.stringify(value.items.map(i=>i.id))!==JSON.stringify(expected) ||
       !Array.isArray(value.chapters) || !value.chapters.length || value.chapters.length>STORY_CHAPTER_LIMIT || !themes.includes(value.theme) || !['zh','en'].includes(value.language) || !/^[0-9a-f]{64}$/.test(value.selection_revision) ||
       !Array.isArray(value.questions) || value.questions.length>3 || !value.questions.every(q=>validText(q,1000)))return false;
    const evidenceById=new Map();
    for(const item of value.items) {
      if(!idOK(item.id) || !['image','video'].includes(item.kind) || !Array.isArray(item.evidence) || item.evidence.length>12)return false;
      if(item.date_hint && (!['filename','received'].includes(item.date_hint.source) || !validText(item.date_hint.value,128)))return false;
      if(item.taken_at!==null && !validText(item.taken_at,128))return false;
      const itemEvidenceIds=new Set();
      for(const e of item.evidence){
        if(!e||!validText(e.id,160)||!['family','ai'].includes(e.source)||!validText(e.text,1800)||itemEvidenceIds.has(e.id))return false;
        itemEvidenceIds.add(e.id);
        const hasOrigin='origin_asset_id' in e,hasByline='byline' in e;
        if(hasOrigin!==hasByline)return false;
        if(hasOrigin&&(!/^family-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(e.id)||e.source!=='family'||typeof e.origin_asset_id!=='string'||!/^([1-9][0-9]{0,18})$/.test(e.origin_asset_id)||BigInt(e.origin_asset_id)>9223372036854775807n||!validText(e.byline,256)||new TextEncoder().encode(e.byline).length>256||!validText(e.title,160)||!Number.isSafeInteger(e.revision)||e.revision<1))return false;
        const canonical=JSON.stringify([e.id,e.source,e.title??null,e.text,e.revision??null,e.origin_asset_id??null,e.byline??null]);
        if(evidenceById.has(e.id)&&(evidenceById.get(e.id)!==canonical||!hasOrigin||e.source!=='family'||!/^family-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(e.id)))return false;
        evidenceById.set(e.id,canonical);
      }
    }
    if(value.chapters.some(c=>!Array.isArray(c.asset_ids)||!c.asset_ids.length||c.asset_ids.length>4))return false;
    if(JSON.stringify(value.chapters.flatMap(c=>c.asset_ids))!==JSON.stringify(expected))return false;
    for(const c of value.chapters) {
      if(!validText(c.id,32)||!validText(c.title,160)||!validText(c.narration,6000)||!Array.isArray(c.evidence_ids)||c.evidence_ids.length>12||new Set(c.evidence_ids).size!==c.evidence_ids.length)return false;
      const evidence=new Set(value.items.filter(i=>c.asset_ids.includes(i.id)).flatMap(i=>i.evidence.map(e=>e.id)));
      if(c.evidence_ids.some(e=>!evidence.has(e)))return false;
    }
    return true;
  }
  function validateAssistantSavedMemory(kind,value){
    const owner={...scope()};if(owner.locked||!owner.account||!owner.library||!value||value.version!==1||kind==='memoir'&&value.type!=='memoir'||!uuidOK(value.id)||!/^[1-9][0-9]{0,18}$/.test(value.revision))return false;
    if(kind==='story'){const expected=value.items?.map(item=>item?.id);return value.saved===true&&Array.isArray(expected)&&validDraft(value,expected,owner);}
    if(kind!=='memoir'||Object.keys(value).sort().join(',')!=='can_edit,id,introduction,language,revision,stories,title,type,version'||typeof value.can_edit!=='boolean'||!validText(value.title,160)||!validText(value.introduction,6000)||!['zh','en'].includes(value.language)||!Array.isArray(value.stories)||value.stories.length<1||value.stories.length>24)return false;
    const seen=new Set();return value.stories.every(story=>story&&Object.keys(story).sort().join(',')==='cover_asset_id,id,item_count,revision,title'&&uuidOK(story.id)&&!seen.has(story.id)&&seen.add(story.id)&&/^[1-9][0-9]{0,18}$/.test(story.revision)&&validText(story.title,160)&&Number.isInteger(story.item_count)&&story.item_count>=1&&story.item_count<=STORY_FRAME_LIMIT&&idOK(story.cover_asset_id));
  }
  function mountSavedStory(result,priorRefs,owner,ticket,profile=false){
    if(draftPreparation.pending)return false;
    const expected=result.items.map(item=>item.id);if(!validDraft(result,expected,owner,profile)||result.saved!==true||!current(ticket,owner))return false;
    if(draftPreparation.pending){draftPreparation.pending.cancelled=true;void sendPrepareCancel(draftPreparation.pending.owner,draftPreparation.pending.body.request_id);}draftPreparation.pending=null;clearDraftProposal(null,false,false);
    draft=result;setAutoRefinementFromStory(result);if(skipAutoRefinementSave&&(skipAutoRefinementSave.storyId!==result.id||skipAutoRefinementSave.baseRevision!==result.revision))skipAutoRefinementSave=null;sourceProfileLoaded=profile;sourceReviewOptedIn=result.source_policy===SOURCE_POLICY;proposalReferenceWarnings=new Map();contributionRefs=priorRefs;if(contributionRefs?.revision!==result.revision)contributionRefs=null;items=result.items;selectionPage=0;selected=new Set(expected);pendingSave=null;dirty=false;downloaded=false;$('story-workspace-theme').value=result.theme;renderSelection();renderEditor();message('savedMemory');$('saved-memory-status').textContent='';chapter=0;frame=0;const position=savedStoryPositions.get(storyPositionKey(result));if(position){const chapterIndex=result.chapters.findIndex(section=>section.id===position.chapterId);if(chapterIndex>=0){const frameIndex=result.chapters[chapterIndex].asset_ids.indexOf(position.frameAssetId);if(frameIndex>=0){chapter=chapterIndex;frame=frameIndex;}}}
    resetReaderFontScale($('story-reader'),$('story-reader-font-presets'));if($('story-workspace').open)$('story-workspace').close();if($('story-reader').open)$('story-reader').close();readerFromShelf=true;renderReader();readerMountEpoch++;$('story-reader').showModal();if(autoRefinementActive())scheduleAutoRefinementPoll();else if(autoRefinementMayStart)void loadAutoRefinementCapability(result,owner,ticket);void loadContributionRefs(result,owner,ticket);return $('story-reader').open===true;
  }
  const contributionRefIdOK=id=>typeof id==='string'&&/^contribution-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
  function validContributionRefs(value,story,owner){
    if(!value||Object.keys(value).sort().join(',')!=='chapters,id,library_id,revision,version'||value.version!==1||value.id!==story.id||value.library_id!==owner.library||value.revision!==story.revision||!Array.isArray(value.chapters)||value.chapters.length!==story.chapters.length)return null;
    const groups=new Map();
    for(const [index,group] of value.chapters.entries()){
      if(story.chapters[index].id!==`chapter-${index+1}`||!group||Object.keys(group).sort().join(',')!=='contribution_ids,id'||group.id!==`chapter-${index+1}`||group.id!==story.chapters[index].id||!Array.isArray(group.contribution_ids)||group.contribution_ids.length>12||new Set(group.contribution_ids).size!==group.contribution_ids.length||!group.contribution_ids.every(uuidOK))return null;
      groups.set(group.id,group.contribution_ids.map(id=>`contribution-${id}`));
    }
    return groups;
  }
  function refsFor(story=draft){return contributionRefs?.storyId===story?.id&&contributionRefs?.revision===story?.revision?contributionRefs:null;}
  const candidateIdOK=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
  function validContributionCandidates(value,story,owner,chapterId,page){
    const keys='chapter_id,has_more,items,library_id,page,page_size,revision,story_id,version';
    if(!value||Object.keys(value).sort().join(',')!==keys||value.version!==1||value.story_id!==story.id||value.library_id!==owner.library||value.revision!==story.revision||value.chapter_id!==chapterId||value.page!==page||value.page_size!==16||typeof value.has_more!=='boolean'||!Array.isArray(value.items)||value.items.length>16)return false;
    const ids=new Set();
    for(const item of value.items){
      if(!item||Object.keys(item).sort().join(',')!=='byline,chapter_id,created_at,duration_ms,id,kind,language'||!candidateIdOK(item.id)||ids.has(item.id)||!['text','audio'].includes(item.kind)||typeof item.byline!=='string'||!boundedContributionText(item.byline,256)||!['zh','en','mixed','und'].includes(item.language)||!Number.isSafeInteger(item.created_at)||item.created_at<0||item.created_at>253402300799||(item.chapter_id!==null&&item.chapter_id!==chapterId)||(item.duration_ms!==null&&(!Number.isSafeInteger(item.duration_ms)||item.duration_ms<=0)))return false;
      ids.add(item.id);
    }
    return true;
  }
  function candidateChooserCurrent(view){
    return Boolean(view?.active&&view.panel.isConnected&&view.card.contains(view.panel)&&$('story-workspace').open&&
      current(view.ticket,view.owner)&&draft===view.story&&view.story.saved===true&&view.story.can_edit===true&&
      view.refs===refsFor(view.story)&&view.refs?.available===true&&!view.refs.refreshUnavailable&&
      view.story.chapters.some(section=>section.id===view.chapterId)&&!scope().locked);
  }
  function closeContributionChooser(view,restoreFocus=true){if(view){view.active=false;view.panel.remove();view.trigger?.setAttribute('aria-expanded','false');if(restoreFocus&&view.trigger?.isConnected)view.trigger.focus();}}
  async function loadContributionCandidates(view,page){
    if(!candidateChooserCurrent(view)||frozen()||!dictationGuard()||view.loading||!Number.isSafeInteger(page)||page<1||page>100000)return;
    view.loading=true;view.status.textContent=text('candidateLoading');if(page===1){view.list.replaceChildren();view.seen.clear();}view.more.disabled=true;
    try{
      const result=await savedRequest(`/memory-community/v1/stories/${view.story.id}/contribution-candidates?revision=${encodeURIComponent(view.story.revision)}&chapter_id=${encodeURIComponent(view.chapterId)}&page=${page}`);
      if(!candidateChooserCurrent(view))return;
      if(!validContributionCandidates(result,view.story,view.owner,view.chapterId,page))throw new Error('Invalid contribution candidates');
      view.page=page;view.failedPage=null;view.hasMore=result.has_more;view.status.textContent='';view.retry.hidden=true;
      const known=view.seen;
      const already=new Set(view.refs.groups.get(view.chapterId)||[]);
      for(const item of result.items){
        if(known.has(item.id)||already.has(`contribution-${item.id}`))continue;
        known.add(item.id);
        const detail=[item.byline||text('sourceContribution'),text(item.kind==='text'?'candidateKindText':'candidateKindAudio'),`${text('candidateSubmitted')}${text('candidateDate')(new Date(item.created_at*1000))}`];
        if(item.kind==='audio'&&item.duration_ms!==null)detail.push(`${Math.ceil(item.duration_ms/1000)}${scope().language==='en'?'s':'秒'}`);
        const row=node('div',undefined,'story-contribution-reference'),choice=button(detail.join(' · '),()=>{
          if(!candidateChooserCurrent(view)||frozen()||!dictationGuard())return;
          const refs=refsFor(view.story),values=refs?.groups.get(view.chapterId)||[];
          if(values.includes(`contribution-${item.id}`)){view.status.textContent=text('candidateAlreadyAdded');return;}
          if(values.length>=12){view.status.textContent=text('candidateLimit');return;}
          refsLoadEpoch++;refs.groups.set(view.chapterId,[...values,`contribution-${item.id}`]);dirty=true;downloaded=false;closeContributionChooser(view,false);message('candidateAdded');updateContributionRefViews(view.story);view.card.querySelector(`[data-contribution-id="${item.id}"] button`)?.focus();
        },'quiet');
        row.style.display='flex';row.style.flexWrap='wrap';row.style.minWidth='0';choice.style.whiteSpace='normal';choice.style.overflowWrap='anywhere';choice.style.maxWidth='100%';choice.style.minHeight='44px';row.append(choice);view.list.append(row);
      }
      if(!view.list.children.length)view.status.textContent=text('candidateEmpty');
      view.more.hidden=!view.hasMore;view.more.disabled=!view.hasMore;
    }catch(error){if(candidateChooserCurrent(view)){view.failedPage=page;view.status.textContent=text('candidateFailed');view.more.hidden=true;view.retry.hidden=false;}}
    finally{view.loading=false;if(candidateChooserCurrent(view)){view.more.disabled=!view.hasMore;view.cancel.disabled=false;}}
  }
  function openContributionChooser(card,story,chapterId,owner,ticket,refs,trigger){
    if(!supportsFamilyMemoryLinks(chapterId)||frozen()||!$('story-workspace').open||!current(ticket,owner)||draft!==story||!story.saved||story.can_edit!==true||refs!==refsFor(story)||!refs?.available||refs.refreshUnavailable||!dictationGuard())return;
    if(contributionCandidateViews.has(card)){const prior=contributionCandidateViews.get(card);if(prior.active){closeContributionChooser(prior);return;}}
    const panel=node('section',undefined,'story-contribution-candidate-chooser'),heading=node('h4',text('candidatePanelTitle')),help=node('p',text('contributionSourceHelp'),'fine'),status=node('p'),list=node('div'),footer=node('div'),cancel=button(text('candidateCancel'),()=>closeContributionChooser(view),'quiet'),more=button(text('candidateMore'),()=>void loadContributionCandidates(view,view.page+1),'quiet'),retry=button(text('candidateRetry'),()=>void loadContributionCandidates(view,view.failedPage||Math.max(1,view.page||1)),'quiet');
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');list.className='story-contribution-candidate-list';footer.style.display='flex';footer.style.flexWrap='wrap';footer.style.gap='.5rem';footer.style.marginTop='.5rem';
    list.style.maxHeight='min(22rem,45vh)';list.style.overflowY='auto';list.style.display='grid';list.style.gap='.5rem';list.style.minWidth='0';
    const header=node('div');header.style.display='flex';header.style.flexWrap='wrap';header.style.alignItems='center';header.style.gap='.5rem';heading.id=`contribution-candidates-heading-${chapterId}`;heading.tabIndex=-1;panel.id=`contribution-candidates-${chapterId}`;panel.setAttribute('aria-labelledby',heading.id);trigger?.setAttribute('aria-controls',panel.id);trigger?.setAttribute('aria-expanded','true');header.append(heading,cancel);
    more.hidden=true;retry.hidden=true;
    for(const control of [cancel,more,retry]){control.style.whiteSpace='normal';control.style.maxWidth='100%';control.style.minHeight='44px';}
    const view={panel,card,story,chapterId,owner,ticket,refs,trigger,heading,help,status,list,footer,cancel,more,retry,active:true,loading:false,page:0,hasMore:false,seen:new Set()};footer.append(more,retry);panel.append(header,help,status,list,footer);panel.style.minWidth='0';panel.style.overflowWrap='anywhere';card.append(panel);contributionCandidateViews.set(card,view);heading.focus();void loadContributionCandidates(view,1);
  }
  async function loadContributionRefs(story,owner,ticket){
    const epoch=++refsLoadEpoch,authorized=()=>current(ticket,owner)&&draft===story&&story?.saved===true&&story.id===draft.id&&story.revision===draft.revision;
    if(!authorized()||!savedRequest)return;
    try{
      const result=await savedRequest(`/memory-stories/${story.id}/contribution-refs?revision=${encodeURIComponent(story.revision)}`);
      if(!authorized()||epoch!==refsLoadEpoch)return;
      const groups=validContributionRefs(result,story,owner);if(!groups)throw new Error('Invalid contribution references');
      contributionRefs={storyId:story.id,revision:story.revision,groups,available:true};updateContributionRefViews(story,true);
    }catch(error){
      if(!authorized()||epoch!==refsLoadEpoch)return;
      const prior=refsFor(story);
      if(prior?.available){prior.refreshUnavailable=true;updateContributionRefViews(story,true);}
      else{contributionRefs={storyId:story.id,revision:story.revision,groups:null,available:false};updateContributionRefViews(story,true);}
      if(error?.status===401||error?.status===403)onError(error);
    }finally{if(authorized()&&epoch===refsLoadEpoch)syncFrameSearch();}
  }
  function updateContributionRefViews(story,updateReader=false){
    const refs=refsFor(story);
    for(const card of $('story-chapter-editor').querySelectorAll('.story-contribution-references')){
      closeContributionChooser(contributionCandidateViews.get(card),false);
      const id=card.dataset.chapterId,values=refs?.available?refs.groups.get(id)||[]:null;card.replaceChildren();
      if(values?.length){card.append(node('strong',text('savedContributionRefs')));for(const [index,ref] of values.entries()){const uuid=ref.slice('contribution-'.length),row=node('div',undefined,'story-contribution-reference'),label=node('span',`${text('editorRefLabel')} ${index+1}`),status=node('p','','story-contribution-source-status'),body=node('div',undefined,'story-contribution-source-detail');row.dataset.contributionId=uuid;status.setAttribute('role','status');body.hidden=true;const action=button(text('viewRef'),()=>void loadContributionDetail(row,story,story.chapters.find(section=>section.id===id),uuid,action,status,body,'editor'),'quiet');const remove=button(text('removeSavedRef'),()=>{const currentRefs=refsFor(story);if(frozen()||!dictationGuard()||!currentRefs?.available||draft!==story||currentRefs.revision!==story.revision||!row.isConnected)return;refsLoadEpoch++;currentRefs.groups.set(id,(currentRefs.groups.get(id)||[]).filter(value=>value!==ref));dirty=true;downloaded=false;updateContributionRefViews(story);},'quiet');row.style.display='flex';row.style.flexWrap='wrap';row.style.alignItems='center';row.style.gap='.5rem';row.style.minWidth='0';label.style.overflowWrap='anywhere';for(const control of [action,remove]){control.disabled=frozen()||!dictationGuard();control.style.whiteSpace='normal';control.style.maxWidth='100%';control.style.minHeight='44px';}row.append(label,action,remove,status,body);card.append(row);}}
      else if(!refs&&story.saved){const note=node('p',text('refLoading'),'story-contribution-refs-status fine');note.setAttribute('role','status');card.append(note);}
      if(refs?.refreshUnavailable||refs&&!refs.available){const note=node('p',text(refs.refreshUnavailable?'refsRefreshUnavailable':'refsUnavailable'),'story-contribution-refs-status fine');note.setAttribute('role','status');card.append(note);}
      if(refs?.available&&!refs.refreshUnavailable&&story.saved&&story.can_edit===true&&supportsFamilyMemoryLinks(id)){const add=button(text('addContribution'),()=>openContributionChooser(card,story,id,{...scope()},generation,refs,add),'quiet');add.className='quiet story-contribution-add';add.setAttribute('aria-expanded','false');add.setAttribute('aria-controls',`contribution-candidates-${id}`);add.disabled=frozen()||!dictationGuard()||scope().locked;add.style.whiteSpace='normal';add.style.maxWidth='100%';add.style.minHeight='44px';card.append(add);}
    }
    if(updateReader&&$('story-reader').open&&draft===story){
      const prose=$('story-reader-title').parentElement;prose.querySelectorAll(':scope > .story-reader-sources').forEach(source=>source.remove());appendChapterSources(prose,story,story.chapters[chapter]);
    }
  }
  async function build(reviewFirst=false) {
    if(frozen()||sourceRefreshPending||!selected.size||selected.size>STORY_FRAME_LIMIT||scope().locked||!canDiscard())return;
    clearDraftProposal(null,true,false);
    clearRelated();const owner={...scope()},ticket=++generation,expected=items.filter(i=>selected.has(i.id)).map(i=>i.id);
    if(guide)guide.ticket=ticket;
    busy=true;setSelectionCount();message('working');
    try {
      const result=await request({asset_ids:expected.join(','),theme:$('story-workspace-theme').value,
        language:owner.language,title:$('story-workspace-title').value});
      if(!current(ticket,owner))return;
      if(!validDraft(result,expected,owner))throw new Error('Invalid story draft');
      // Outline narration is instructional scaffolding. In the guided path,
      // invite the narrator's own wording without copying source quotes.
      if(guideCurrent())for(const section of result.chapters)section.narration='';
      outlineScaffolding=new Set(result.chapters.map(section=>section.narration));authoredNarrations=new WeakSet();
      draft=result;sourceReviewOptedIn=false;sourceProfileLoaded=false;resetSourceRefresh();proposalReferenceWarnings=new Map();contributionRefs=null;refsLoadEpoch++;dirty=false;downloaded=false;renderEditor();message('ready');if(!sourceCapabilities)loadSourceCapabilities(owner,ticket);void loadDraftCapabilities(owner,ticket);
      if(reviewFirst===true)focusEditorChapter(result.chapters[0].id);
    } catch(error) {if(current(ticket,owner)){message('error');onError(error);}}
    finally {if(current(ticket,owner)){busy=false;setSelectionCount();}}
  }
  function sourceControlsFor(c,story,owner,ticket){
    if(!sourceReviewAvailable()||readOnly())return null;
    const selection=node('section',undefined,'story-source-selection');
    selection.append(node('p',text('sourceChoiceHelp'),'fine'));
    if(!sourceReviewOptedIn){
      const enable=button(text('chooseSources'),()=>{
        if(!current(ticket,owner)||draft!==story||frozen()||sourceRefreshPending||sourceRefreshRequired||!dictationGuard())return;
        sourceReviewOptedIn=true;dirty=true;downloaded=false;invalidateDraftReview();invalidateTitles();syncLocalControls();refreshSourceControls();syncDraftPreparationPanel();
        const card=Array.from($('story-chapter-editor').querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===c.id);card?.querySelector('.story-source-choice input')?.focus();
      },'quiet story-source-opt-in');enable.disabled=frozen()||sourceRefreshPending||sourceRefreshRequired;selection.append(enable);return selection;
    }
    const checklist=node('details',undefined,'story-source-checklist'),summary=node('summary'),status=node('p','','story-source-limit-status'),entries=node('div',undefined,'story-source-choice-list');
    const updateCount=()=>{summary.textContent=text('sourceCount')(c.evidence_ids.length);};updateCount();
    checklist.open=true;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const chapterItems=story.items.filter(item=>c.asset_ids.includes(item.id)),available=[],seen=new Set();
    for(const item of chapterItems)for(const evidence of item.evidence)if(!seen.has(evidence.id)){seen.add(evidence.id);available.push({item,evidence});}
    for(const {item,evidence} of available){
      const label=node('label',undefined,'story-source-choice'),check=node('input'),info=node('span',undefined,'story-source-choice-copy');check.type='checkbox';check.value=evidence.id;check.checked=c.evidence_ids.includes(evidence.id);check.disabled=frozen()||sourceRefreshPending||sourceRefreshRequired;
      check.addEventListener('change',()=>{
        if(!current(ticket,owner)||draft!==story||frozen()||sourceRefreshPending||sourceRefreshRequired||!dictationGuard()||draft?.chapters.find(value=>value.id===c.id)!==c||!label.isConnected){check.checked=c.evidence_ids.includes(evidence.id);return;}
        const next=c.evidence_ids.filter(id=>id!==evidence.id);
        if(check.checked){if(next.length>=12){check.checked=false;status.textContent=text('sourceLimit');return;}next.push(evidence.id);}
        c.evidence_ids=next;status.textContent='';updateCount();dirty=true;downloaded=false;invalidateDraftReview();invalidateSourceReviewAcknowledgement();invalidateTitles();syncChapterStructureAvailability();setSelectionCount();
      });
      info.append(node('strong',`${text(evidence.source==='family'?'family':'ai')} · ${item.id}`),node('p',evidence.text));appendEvidenceAttribution(info,evidence,item.id);
      label.append(check,info);entries.append(label);
    }
    checklist.append(summary,status,entries);selection.append(checklist);return selection;
  }
  function chapterStructureAllowed(story,owner,ticket){
    return current(ticket,owner)&&draft===story&&$('story-workspace').open&&sourceReviewOptedIn&&
      story.saved!==true&&!frozen()&&!sourceRefreshPending&&!sourceRefreshRequired&&!dictation&&!titleComposing;
  }
  function canSplitChapter(story,index,boundary){
    const chapter=story.chapters[index];
    return Boolean(chapter&&story.chapters.length<STORY_CHAPTER_LIMIT&&Number.isInteger(boundary)&&boundary>0&&boundary<chapter.asset_ids.length);
  }
  const evidenceForAssets=(sourceItems,assetIds)=>new Set(sourceItems.filter(item=>assetIds.includes(item.id)).flatMap(item=>item.evidence.map(evidence=>evidence.id)));
  function mergeChapterCandidate(story,index){
    const left=story.chapters[index],right=story.chapters[index+1];
    if(!left||!right)return null;
    const title=left.title===right.title?left.title:`${left.title} · ${right.title}`,narration=[left.narration,right.narration].filter(value=>value.length).join('\n\n');
    const evidenceIds=[...left.evidence_ids,...right.evidence_ids.filter(id=>!left.evidence_ids.includes(id))];
    if(left.asset_ids.length+right.asset_ids.length>4||!validText(title,160)||new TextEncoder().encode(title).length>640||
      !validText(narration,6000)||new TextEncoder().encode(narration).length>6000||evidenceIds.length>12)return null;
    return {...left,title,narration,asset_ids:[...left.asset_ids,...right.asset_ids],evidence_ids:evidenceIds};
  }
  function chapterStructureLimitReason(story,index,kind,boundary){
    if(kind==='split')return canSplitChapter(story,index,boundary)?null:'chapterSplitLimit';
    const left=story.chapters[index],right=story.chapters[index+1];
    if(!left||!right)return 'chapterMergeLimit';
    if(left.asset_ids.length+right.asset_ids.length>4)return 'chapterMergeLimit';
    const title=left.title===right.title?left.title:`${left.title} · ${right.title}`,narration=[left.narration,right.narration].filter(value=>value.length).join('\n\n');
    if(!validText(title,160)||new TextEncoder().encode(title).length>640||!validText(narration,6000)||new TextEncoder().encode(narration).length>6000)return 'chapterJoinTextLimit';
    if(left.evidence_ids.length+right.evidence_ids.filter(id=>!left.evidence_ids.includes(id)).length>12)return 'chapterJoinSourceLimit';
    return null;
  }
  function splitChapter(story,owner,ticket,index,boundary){
    if(!chapterStructureAllowed(story,owner,ticket)||!canSplitChapter(story,index,boundary))return;
    if(draftPreparation.proposal)clearDraftProposal(null,true,false);
    const chapter=story.chapters[index],firstAssets=chapter.asset_ids.slice(0,boundary),secondAssets=chapter.asset_ids.slice(boundary);
    const firstAvailable=evidenceForAssets(story.items,firstAssets),secondAvailable=evidenceForAssets(story.items,secondAssets),firstEvidence=[],secondEvidence=[];
    for(const id of chapter.evidence_ids){
      if(firstAvailable.has(id))firstEvidence.push(id);
      else if(secondAvailable.has(id))secondEvidence.push(id);
      else return;
    }
    const split=[
      {...chapter,id:'chapter-1',asset_ids:firstAssets,evidence_ids:firstEvidence},
      {...chapter,id:'chapter-2',narration:'',asset_ids:secondAssets,evidence_ids:secondEvidence},
    ];
    const chapters=[...story.chapters.slice(0,index),...split,...story.chapters.slice(index+1)]
      .map((value,position)=>({...value,id:`chapter-${position+1}`}));
    if(chapters.length>STORY_CHAPTER_LIMIT||chapters.some(value=>!value.asset_ids.length||value.asset_ids.length>4||value.evidence_ids.length>12))return;
    story.chapters=chapters;dirty=true;downloaded=false;invalidateDraftReview();invalidateSourceReviewAcknowledgement();invalidateTitles();renderFrameEdits();
    $('story-chapter-editor').querySelector('.story-chapter-merge')?.focus();
  }
  function mergeAdjacentChapters(story,owner,ticket,index){
    if(!chapterStructureAllowed(story,owner,ticket))return;
    if(draftPreparation.proposal)clearDraftProposal(null,true,false);
    const merged=mergeChapterCandidate(story,index);if(!merged)return;
    const chapters=[...story.chapters.slice(0,index),merged,...story.chapters.slice(index+2)]
      .map((value,position)=>({...value,id:`chapter-${position+1}`}));
    if(chapters.length<1||chapters.length>STORY_CHAPTER_LIMIT)return;
    story.chapters=chapters;dirty=true;downloaded=false;invalidateDraftReview();invalidateSourceReviewAcknowledgement();invalidateTitles();renderFrameEdits();
    $('story-chapter-editor').querySelector('.story-chapter-split')?.focus();
  }
  function chapterStructureControlsFor(c,story,owner,ticket){
    if(!sourceReviewOptedIn||story.saved===true||readOnly())return null;
    const index=story.chapters.indexOf(c),chapterAssetsKey=JSON.stringify(c.asset_ids),nextChapter=story.chapters[index+1],nextAssetsKey=nextChapter?JSON.stringify(nextChapter.asset_ids):null,controls=node('div',undefined,'story-chapter-structure-controls'),help=node('p',text('chapterStructureHelp'),'fine');
    const structureControlCurrent=includeNext=>Boolean(controls.isConnected&&chapterStructureAllowed(story,owner,ticket)&&story.chapters[index]===c&&JSON.stringify(c.asset_ids)===chapterAssetsKey&&(!includeNext||nextChapter&&story.chapters[index+1]===nextChapter&&JSON.stringify(nextChapter.asset_ids)===nextAssetsKey));
    controls.append(help);
    for(let boundary=1;boundary<c.asset_ids.length;boundary++){
      const split=button(text('splitChapterAfter')(boundary),()=>{if(structureControlCurrent(false))splitChapter(story,owner,ticket,index,boundary);},'quiet story-chapter-split');
      split.setAttribute('aria-describedby',`chapter-structure-help-${c.id}`);split.title=text(chapterStructureLimitReason(story,index,'split',boundary)||'chapterStructureHelp');
      split.__photoHouseSync=()=>{split.disabled=!structureControlCurrent(false)||Boolean(chapterStructureLimitReason(story,index,'split',boundary));};
      controls.append(split);
    }
    if(index>=0&&index<story.chapters.length-1){
      const merge=button(text('mergeChapterNext'),()=>{if(structureControlCurrent(true))mergeAdjacentChapters(story,owner,ticket,index);},'quiet story-chapter-merge');
      merge.setAttribute('aria-describedby',`chapter-structure-help-${c.id}`);merge.title=text(chapterStructureLimitReason(story,index,'merge')||'chapterStructureHelp');
      merge.__photoHouseSync=()=>{merge.disabled=!structureControlCurrent(true)||Boolean(chapterStructureLimitReason(story,index,'merge'));};
      controls.append(merge);
    }
    help.id=`chapter-structure-help-${c.id}`;
    return controls;
  }
  function refreshChapterStructureControls(){
    const root=$('story-chapter-editor');root.querySelectorAll('.story-chapter-structure-controls').forEach(value=>value.remove());
    if(!draft||!sourceReviewOptedIn||draft.saved===true)return;
    const story=draft,owner={...scope()},ticket=generation;
    for(const c of story.chapters){
      const card=Array.from(root.querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===c.id),controls=chapterStructureControlsFor(c,story,owner,ticket);
      if(card&&controls){const bodyLabel=card.querySelector('textarea')?.parentElement;if(bodyLabel)card.insertBefore(controls,bodyLabel);else card.append(controls);}
    }
    syncChapterStructureAvailability();
  }
  function syncChapterStructureAvailability(){
    for(const control of $('story-chapter-editor').querySelectorAll('.story-chapter-structure-controls button'))control.__photoHouseSync?.();
    syncOpeningTitle();
  }
  function refreshSourceControls(){
    if(!draft)return;
    const root=$('story-chapter-editor'),story=draft,owner={...scope()},ticket=generation;
    for(const c of story.chapters){
      const card=Array.from(root.querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===c.id);if(!card)continue;
      card.querySelector('.story-source-selection')?.remove();const controls=sourceControlsFor(c,story,owner,ticket);if(!controls)continue;
      const before=card.querySelector('.story-proposal-reference-note')||card.querySelector('.story-contribution-references')||card.querySelector('.story-reference-list');card.insertBefore(controls,before||null);
    }
    refreshChapterStructureControls();
  }
  function renderEditor(keepThumbnails=false) {
    if(draft?.saved)endGuide();
    cancelDictation();
    const root=$('story-chapter-editor'),loaded=keepThumbnails?loadedFrameThumbnails(root,'.story-chapter-strip img'):null;
    root.replaceChildren();$('story-draft-actions').hidden=!draft;
    if(!draft)return;
    const renderedStory=draft,renderedOwner={...scope()},renderedTicket=generation;
    document.querySelector('[data-story-word=draftHelp]').textContent=text(readOnly()?'readOnly':draft.saved?'savedHelp':'draftHelp');
    syncStoryPreviewLabel();
    $('story-workspace-title').value=draft.title;
    mountOpeningTitle(root);
    mountTitleAssistance(root);
    const questions=node(guideCurrent()?'details':'section',undefined,'story-questions');questions.append(node(guideCurrent()?'summary':'h3',text('questionTitle')));
    const list=node('ul');for(const q of draft.questions)list.append(node('li',q));questions.append(list);root.append(questions);
    for(const [index,c] of draft.chapters.entries()) {
      const section=node('section',undefined,'story-chapter-card');section.dataset.chapterId=c.id;
      section.append(node('span',String(index+1).padStart(2,'0'),'story-chapter-number'));
      const titleLabel=node('label',text('chapterTitle')),title=node('input');title.value=c.title;title.maxLength=160;
      title.addEventListener('input',()=>{c.title=title.value;dirty=true;downloaded=false;invalidateDraftReview();invalidateTitles();syncChapterStructureAvailability();syncLocalControls();});titleLabel.append(title);section.append(titleLabel);
      const strip=node('div',undefined,'story-chapter-strip'),showRemove=!readOnly()&&c.asset_ids.length>1;
      for(const id of c.asset_ids){
        const img=frameThumbnail(id,id,loaded,renderedStory.items.find(item=>item.id===id)?.kind);
        if(!showRemove){strip.append(img);continue;}
        const choice=node('div',undefined,'story-chapter-frame');
        const remove=button(text('removeChapterFrame'),event=>void removeChapterFrame(renderedStory,c,id,event.currentTarget),'quiet story-chapter-remove-frame');
        remove.dataset.chapterId=c.id;remove.dataset.assetId=id;remove.setAttribute('aria-label',text('removeChapterFrameNamed')(id));
        choice.append(img,remove);strip.append(choice);
      }
      section.append(strip);
      if(showRemove){const status=node('p','','fine story-chapter-frame-status');status.setAttribute('role','status');section.append(status);}
      if(openFrameSearch&&!readOnly()&&c.asset_ids.length<4){
        const find=button(text('findFramesForChapter'),event=>findMoreFrames(event,c),'quiet story-chapter-find-frames');
        find.dataset.chapterId=c.id;find.setAttribute('aria-haspopup','dialog');section.append(find);
      }
      const proposal=draftPreparation.proposal,original=proposal?.original.get(c.id);
      if(original!==undefined){
        const origin=node('p',text('storyDraftAIProse'),'story-draft-prose-origin');origin.dataset.storyWord='storyDraftAIProse';section.append(origin);
        const comparison=node('details',undefined,'story-draft-original'),summary=node('summary',text('storyDraftOriginal'));
        const keep=button(text('storyDraftKeepChapter'),()=>{
          if(!current(renderedTicket,renderedOwner)||draft!==renderedStory||draftPreparation.proposal!==proposal||
            !$('story-workspace').open||!keep.isConnected||frozen()||sourceRefreshPending||titleComposing||!dictationGuard())return;
          c.narration=original;
          proposal.original.delete(c.id);
          dirty=true;downloaded=false;
          invalidateTitles();
          draftPreparation.reviewedFingerprint=null;
          if(!proposal.original.size)clearDraftProposal('storyDraftWordsKept',false,false);
          renderEditor(true);
          Array.from(root.querySelectorAll('.story-chapter-card')).find(card=>card.dataset.chapterId===c.id)?.querySelector('textarea')?.focus();
        },'quiet story-draft-keep-original');
        comparison.append(summary,node('p',original||text('storyDraftOriginalEmpty'),'story-draft-original-text'),keep);section.append(comparison);
      }
      const bodyLabel=node('label',text('narration')),body=node('textarea');body.value=c.narration;body.maxLength=6000;body.rows=5;
      if(guideCurrent())body.placeholder=text('guideNarrativePlaceholder');
      body.addEventListener('input',()=>{authoredNarrations.add(c);c.narration=body.value;dirty=true;downloaded=false;invalidateDraftReview();invalidateTitles();syncChapterStructureAvailability();syncLocalControls();});bodyLabel.append(body);section.append(bodyLabel);
      section.append(mountChapterDictation(c,renderedStory,renderedOwner,renderedTicket,body));
      const sourceControls=sourceControlsFor(c,renderedStory,renderedOwner,renderedTicket);if(sourceControls)section.append(sourceControls);
      const sourceWarning=proposalReferenceWarnings.get(c.id);
      if(sourceWarning){const note=node('p',proposalWarningNote(sourceWarning),'story-proposal-reference-note');note.setAttribute('role','note');section.append(note);}
      const savedRefs=node('div',undefined,'story-contribution-references');savedRefs.dataset.chapterId=c.id;section.append(savedRefs);
      const references=node('details',undefined,'story-reference-list');references.append(node('summary',text('references')));
      for(const item of draft.items.filter(i=>c.asset_ids.includes(i.id))) {
        references.append(node('p',`${item.id} · ${dateLabel(item)}`,'fine'));
        for(const e of item.evidence){const article=node('article');article.append(node('small',text(e.source==='family'?'family':'ai')),node('p',e.text));appendEvidenceAttribution(article,e,item.id);references.append(article);}
      }
      section.append(references);root.append(section);
    }
    const prepPanel=renderDraftPreparation(renderedStory,renderedOwner,renderedTicket);if(prepPanel)root.append(prepPanel);
    refreshChapterStructureControls();
    updateContributionRefViews(draft);renderAutoRefinementPanels();if(autoRefinementActive())scheduleAutoRefinementPoll();
    setSelectionCount();
  }
  function validPreparedDraft(value,body,story){
    const keys='chapters,draft_id,expires_at,needs_review,questions,request_id,selection_revision,source_policy,state,title,version';
    if(!value||Object.keys(value).sort().join(',')!==keys||value.version!==1||value.request_id!==body.request_id||!uuidOK(value.draft_id)||value.state!=='needs_review'||value.needs_review!==true||value.selection_revision!==body.selection.selection_revision||value.source_policy!==SOURCE_POLICY||!validText(value.title,160)||new TextEncoder().encode(value.title).length>512||!Number.isFinite(Date.parse(value.expires_at))||Date.parse(value.expires_at)<=Date.now()||!Array.isArray(value.questions)||value.questions.length>6||!value.questions.every(q=>boundedContributionText(q,512))||!Array.isArray(value.chapters)||value.chapters.length!==body.selection.chapters.length)return false;
    const selectedSources=new Map(body.selection.chapters.map(c=>[c.id,new Set(c.evidence_ids)]));
    return value.chapters.every((c,index)=>{
      const expected=body.selection.chapters[index];
      if(!c||Object.keys(c).sort().join(',')!=='asset_ids,citations,id,narration,title'||c.id!==expected.id||c.title!==expected.title||!Array.isArray(c.asset_ids)||JSON.stringify(c.asset_ids)!==JSON.stringify(expected.asset_ids)||!boundedContributionText(c.narration,6000)||!Array.isArray(c.citations)||c.citations.length>12)return false;
      if(c.narration.trim()&&!c.citations.length)return false;
      const seen=new Set();return c.citations.every(cite=>{
        if(!cite||Object.keys(cite).sort().join(',')!=='byline,selected_asset_ids,source_digest,source_id,source_kind,source_revision'||!selectedSources.get(c.id).has(cite.source_id)||seen.has(cite.source_id)||!Array.isArray(cite.selected_asset_ids)||!cite.selected_asset_ids.length||new Set(cite.selected_asset_ids).size!==cite.selected_asset_ids.length||!cite.selected_asset_ids.every(id=>expected.asset_ids.includes(id))||!['family_note','ai_caption','family_edited_caption'].includes(cite.source_kind)||(cite.source_revision!==null&&(!Number.isInteger(cite.source_revision)||cite.source_revision<1))||typeof cite.source_digest!=='string'||!/^[0-9a-f]{64}$/.test(cite.source_digest)||(cite.byline!==null&&!boundedContributionText(cite.byline,256)))return false;
        const matches=story.items.filter(item=>expected.asset_ids.includes(item.id)&&item.evidence.some(e=>e.id===cite.source_id));
        if(!matches.length||JSON.stringify(cite.selected_asset_ids)!==JSON.stringify(matches.map(item=>item.id)))return false;
        const source=matches[0].evidence.find(e=>e.id===cite.source_id),kind=source.source==='ai'?'ai_caption':/^family-[0-9a-f-]{36}$/.test(source.id)?'family_note':'family_edited_caption';
        if(kind!==cite.source_kind||(cite.source_revision!==(source.revision??null))||(Object.hasOwn(source,'byline')&&cite.byline!==source.byline)||(kind!=='family_note'&&cite.byline!==null))return false;
        seen.add(cite.source_id);return true;
      });
    });
  }
  function renderDraftPreparation(story,owner,ticket){
    if(story.saved||readOnly()||!draftPreparation.capability?.enabled||!draftPreparation.capability.can_prepare)return null;
    const panel=node('section',undefined,'story-draft-preparation');panel.id='story-draft-preparation';panel.append(node('h3',text('storyDraftHeading')),node('p',text('storyDraftHelp'),'fine'));
    const directionLabel=node('label',text('storyDraftDirection')),direction=node('textarea');direction.className='story-draft-direction';direction.maxLength=8192;direction.rows=3;direction.value=draftPreparation.pending?.direction||draftPreparation.proposal?.request.author_direction||'';direction.disabled=Boolean(draftPreparation.pending||draftPreparation.proposal);direction.addEventListener('input',invalidateDraftReview);directionLabel.append(direction);panel.append(directionLabel);
    if(directionCandidateCurrent(draftDirectionCandidate,owner,ticket)){
      const useDirection=button(text('storyDraftUseDirection'),()=>{
        const candidate=draftDirectionCandidate;
        if(!directionCandidateCurrent(candidate,owner,ticket)||!current(ticket,owner)||draft!==story||frozen()){
          draftDirectionCandidate=null;useDirection.hidden=true;return;
        }
        if(direction.value.trim()){const status=panel.querySelector('.story-draft-direction-status');if(status)status.textContent=text('storyDraftDirectionNoOverwrite');return;}
        direction.value=candidate.text;draftDirectionCandidate=null;
        const status=panel.querySelector('.story-draft-direction-status');if(status)status.textContent=text('storyDraftDirectionKept');
        setSelectionCount();
      },'quiet story-draft-use-direction');useDirection.className='quiet story-draft-use-direction';
      const directionStatus=node('p','','story-draft-direction-status');directionStatus.className='story-draft-direction-status fine';directionStatus.setAttribute('role','status');directionStatus.setAttribute('aria-live','polite');panel.append(useDirection,directionStatus);
    }
    const status=node('p','','story-draft-status');status.className='story-draft-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');panel.append(status);
    const actions=node('div',undefined,'story-draft-actions');const prepare=button(text('storyDraftPrepare'),()=>void prepareStory(panel,story,owner,ticket),'primary story-draft-prepare');prepare.className='story-draft-prepare';
    const cancel=button(text('storyDraftCancel'),()=>void cancelStoryPreparation(),'quiet story-draft-cancel');cancel.className='story-draft-cancel';
    const retry=button(text('storyDraftRetry'),()=>void retryStoryPreparation(panel),'quiet story-draft-retry');retry.className='story-draft-retry';
    prepare.disabled=Boolean(draftPreparation.pending||draftPreparation.proposal)||!sourceReviewOptedIn||!sourceReviewAvailable()||!draftRequest;
    retry.hidden=!draftPreparation.pending?.retryable;cancel.hidden=!draftPreparation.pending&&!draftPreparation.proposal;
    actions.append(prepare,cancel,retry);panel.append(actions);
    const reviewedLabel=node('label',undefined,'story-draft-review-label'),reviewed=node('input');reviewed.type='checkbox';reviewed.className='story-draft-reviewed';reviewed.checked=Boolean(draftProposalFingerprint()&&draftPreparation.reviewedFingerprint===draftProposalFingerprint());reviewed.disabled=!draftPreparation.proposal||Boolean(draftPreparation.pending);
    reviewed.addEventListener('change',()=>{const fingerprint=draftProposalFingerprint();if(!draftPreparation.proposal||!fingerprint){reviewed.checked=false;status.textContent=text('storyDraftReviewRequired');setSelectionCount();return;}draftPreparation.reviewedFingerprint=reviewed.checked?fingerprint:null;setSelectionCount();});
    reviewedLabel.append(reviewed,node('span',text('storyDraftReview')));panel.append(reviewedLabel);
    if(!sourceReviewOptedIn){const note=node('p',text('storyDraftNeedSources'),'fine');panel.append(note);}
    if(draftPreparation.proposal){
      if(draftPreparation.proposal.questions.length){const questions=node('section',undefined,'story-draft-questions');questions.append(node('h4',text('storyDraftQuestions')));for(const question of draftPreparation.proposal.questions)questions.append(node('p',question));panel.append(questions);}
      const expiry=node('p',`${text('storyDraftExpiry')}: ${new Date(draftPreparation.proposal.expires_at).toLocaleString(scope().language==='en'?'en':'zh-CN')}`,'fine');panel.append(expiry);
      const citations=node('div',undefined,'story-draft-citations');citations.className='story-draft-citations';
      for(const proposed of draftPreparation.proposal.chapters){
        if(!draftPreparation.proposal.original.has(proposed.id))continue;
        const chapterRecord=story.chapters.find(c=>c.id===proposed.id);if(!chapterRecord)continue;const group=node('details',undefined,'story-draft-citation-group');group.append(node('summary',`${text('storyDraftCitation')} · ${chapterRecord.title}`));
        for(const cite of proposed.citations){const item=story.items.find(i=>cite.selected_asset_ids.includes(i.id));const evidence=item?.evidence.find(e=>e.id===cite.source_id);if(!evidence)continue;
          const article=node('article',undefined,'story-draft-citation');article.append(node('strong',`${text(cite.source_kind==='family_note'?'sourceFamilyNote':cite.source_kind==='ai_caption'?'sourceAICaption':'sourceFamilyEditedCaption')} · ${item.id}`));
          if(cite.byline&&cite.byline!==evidence.byline)article.append(node('p',`${text('sourceByline')}: ${cite.byline}`));article.append(node('p',evidence.text));appendEvidenceAttribution(article,evidence,item.id);group.append(article);
        }citations.append(group);
      }panel.append(citations);
      status.textContent=text(draftPreparation.proposal.original.size?'storyDraftReady':'storyDraftWordsKept');
    }else if(draftPreparation.notice)status.textContent=text(draftPreparation.notice);
    else if(!sourceReviewOptedIn)status.textContent=text('storyDraftNeedSources');
    else if(!status.textContent)status.textContent=text('storyDraftNoFallback');
    if(draftPreparation.pending){status.textContent=draftPreparation.pending.retryable?text('storyDraftFailed'):text('storyDraftWorking');}
    syncDraftPreparationPanel();
    return panel;
  }
  function validDirectionCandidate(value,owner){
    return !!value&&Object.keys(value).sort().join(',')==='account,generation,library,revision,text,thread_id,version'&&
      value.version===1&&value.account===owner?.account&&value.library===owner?.library&&
      typeof value.text==='string'&&value.text.trim()===value.text&&value.text.length>0&&
      new TextEncoder().encode(value.text).length<=1024&&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value.text)&&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.thread_id)&&
      Number.isSafeInteger(value.revision)&&value.revision>0&&
      value.generation===(owner?.generation??null);
  }
  function directionCandidateCurrent(value,owner,ticket){
    return value===draftDirectionCandidate&&validDirectionCandidate(value,owner)&&
      current(ticket,owner)&&scope().account===value.account&&scope().library===value.library&&
      (scope().generation??null)===value.generation&&!scope().locked;
  }
  function refreshDraftPreparationPanel(){
    if(!draft||!$('story-workspace').open)return;
    const root=$('story-chapter-editor'),old=$('story-draft-preparation');
    const active=old?.contains(document.activeElement)?document.activeElement:null;
    const focusClass=active?.classList.contains('story-draft-direction')?'.story-draft-direction':active?.classList.contains('story-draft-reviewed')?'.story-draft-reviewed':active?.classList.contains('story-draft-prepare')?'.story-draft-prepare':null;
    old?.remove();const panel=renderDraftPreparation(draft,{...scope()},generation);if(panel)root.append(panel);
    if(focusClass)panel?.querySelector(focusClass)?.focus({preventScroll:true});setSelectionCount();
  }
  function makePrepareBody(story,owner,direction,requestId){
    return {version:1,request_id:requestId,target:{story_id:story.id||null,base_revision:story.id?String(story.revision):'0'},selection:{asset_ids:story.items.map(i=>i.id),selection_revision:story.selection_revision,source_policy:SOURCE_POLICY,chapters:story.chapters.map(c=>({id:c.id,title:c.title,asset_ids:[...c.asset_ids],evidence_ids:[...c.evidence_ids]}))},theme:story.theme,language:story.language,title:$('story-workspace-title').value,author_direction:direction};
  }
  async function sendPrepare(pending,panel){
    if(!pending||pending.cancelled)return;
    draftPreparation.notice=null;pending.retryable=false;draftPreparation.pending=pending;busy=true;setSelectionCount();panel.querySelector('.story-draft-status').textContent=text('storyDraftWorking');
    try{
      const value=await draftRequest('/story-workspace/drafts/prepare',{library:pending.owner.library,account:pending.owner.account,method:'POST',body:pending.body});
      if(pending.cancelled){void sendPrepareCancel(pending.owner,pending.body.request_id);return;}
      if(draftPreparation.pending!==pending||!current(pending.ticket,pending.owner)||draft!==pending.story||!$('story-workspace').open)return;
      if(!validPreparedDraft(value,pending.body,pending.story))throw new Error('Invalid selected-source draft');
      const original=new Map();
      for(const proposed of value.chapters){
        if(!proposed.narration.trim())continue;
        const chapterRecord=pending.story.chapters.find(c=>c.id===proposed.id);
        if(proposed.narration===chapterRecord.narration)continue;
        original.set(chapterRecord.id,chapterRecord.narration);
        chapterRecord.narration=proposed.narration;
      }
      draftPreparation.proposal={...value,original,request:pending.body,account:pending.owner.account,library:pending.owner.library};
      dirty=true;downloaded=false;draftPreparation.reviewedFingerprint=null;busy=false;draftPreparation.pending=null;renderEditor();
      const seconds=Math.max(1,Date.parse(value.expires_at)-Date.now()),expire=()=>{if(draftPreparation.proposal?.draft_id!==value.draft_id)return;if(pendingSave){draftPreparation.expiresTimer=setTimeout(expire,1000);return;}clearDraftProposal('storyDraftExpired',true);};clearDraftExpiry();draftPreparation.expiresTimer=setTimeout(expire,seconds);
    }catch(error){
      if(pending.cancelled){void sendPrepareCancel(pending.owner,pending.body.request_id);return;}
      if(draftPreparation.pending===pending&&current(pending.ticket,pending.owner)){
        const conflict=error?.code==='draft_conflict'||error?.status===409;
        pending.retryable=!conflict&&(!error?.status||error.status===429||error.status>=500);
        if(conflict){draftPreparation.pending=null;sourceRefreshRequired=true;sourceRefreshNeedsAcknowledgement=false;sourceRefreshAcknowledged=false;}
        busy=false;setSelectionCount();const status=panel.querySelector('.story-draft-status');if(status)status.textContent=conflict?text('storyDraftConflict'):text('storyDraftFailed');if(error?.status===401||error?.status===403)onError(error);
      }
    }finally{if(draftPreparation.pending===pending&&!pending.cancelled){busy=false;setSelectionCount();}}
  }
  function prepareStory(panel,story,owner,ticket){
    if(draftPreparation.pending||draftPreparation.proposal||!sourceReviewOptedIn||!sourceReviewAvailable()||sourceRefreshRequired||sourceRefreshPending||!draftPreparation.capability?.can_prepare||!current(ticket,owner)||draft!==story||!$('story-workspace').open||scope().locked)return;
    if(!globalThis.crypto?.randomUUID)return;
    const direction=panel.querySelector('.story-draft-direction').value;
    if(new TextEncoder().encode(direction).length>8192){panel.querySelector('.story-draft-status').textContent=text('textTooLong');return;}
    const body=makePrepareBody(story,owner,direction,crypto.randomUUID());
    draftDirectionCandidate=null;
    const pending={body,owner:{...owner},ticket,story,direction,retryable:false,cancelled:false};draftPreparation.pending=pending;void sendPrepare(pending,panel);
  }
  function retryStoryPreparation(panel){const pending=draftPreparation.pending;if(!pending?.retryable||pending.cancelled||!current(pending.ticket,pending.owner)||draft!==pending.story)return;void sendPrepare(pending,panel);}
  function sendPrepareCancel(owner,requestId){
    if(typeof draftRequest!=='function'||!owner?.library||!requestId)return Promise.resolve();
    return draftRequest('/story-workspace/drafts/cancel',{library:owner.library,account:owner.account,method:'POST',body:{version:1,request_id:requestId}}).catch(error=>{if(error?.status===401)onError(error);});
  }
  async function cancelStoryPreparation(){
    if(pendingSave)return;
    draftDirectionCandidate=null;
    const pending=draftPreparation.pending;const proposal=draftPreparation.proposal;
    if(pending){pending.cancelled=true;draftPreparation.pending=null;busy=false;setSelectionCount();void sendPrepareCancel(pending.owner,pending.body.request_id);}
    if(proposal)clearDraftProposal('storyDraftCancelled',true);
    else{const panel=$('story-draft-preparation');const status=panel?.querySelector('.story-draft-status');if(status)status.textContent=text('storyDraftCancelled');}
  }
  function read() {
    if(!draft||scope().locked||draftPreparation.pending||!dictationGuard())return;
    resetReaderFontScale($('story-reader'),$('story-reader-font-presets'));readerFromShelf=false;stopPlaying();stopNarration();chapter=0;frame=0;renderReader();readerMountEpoch++;$('story-reader').showModal();if(autoRefinementActive())scheduleAutoRefinementPoll();
  }
  function storyPositionKey(story) { return JSON.stringify([scope().account,scope().library,story.id,story.revision]); }
  function rememberStoryPosition(story,section,item) {
    if(!story?.saved||!story.id||!story.revision||scope().locked)return;
    const key=storyPositionKey(story);
    savedStoryPositions.delete(key);savedStoryPositions.set(key,{chapterId:section.id,frameAssetId:item.id});
    while(savedStoryPositions.size>12)savedStoryPositions.delete(savedStoryPositions.keys().next().value);
  }
  Object.assign(labels.en,{
    markFrame:'Save my place in this tab for 30 min',moveMark:'Move bookmark here',
    marked:'Saved in this tab',forgetMark:'Remove bookmark',markFailed:'Could not save your place in this tab.',
    resumeMark:(chapter,frame)=>'Return to chapter '+chapter+', frame '+frame
  });
  Object.assign(labels.zh,{
    markFrame:'在此标签页记住这里 30 分钟',moveMark:'把书签移到这里',
    marked:'已在此标签页记住',forgetMark:'移除书签',markFailed:'此标签页无法记住阅读位置。',
    resumeMark:(chapter,frame)=>'回到第 '+chapter+' 章第 '+frame+' 个画面'
  });
  const bookmarkLifetime=30*60*1000;
  // This is a match check against an already authorized reader, never a
  // lookup key. No story IDs, account IDs, asset IDs or text enter storage.
  async function bookmarkMatch(story,owner,until,ci,fi){
    const section=story.chapters[ci];
    if(!section?.asset_ids[fi])return null;
    const input=JSON.stringify(['place-v1',until,owner.account,owner.library,story.id,story.revision,
      ci,section.id,fi,section.asset_ids[fi]]);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function readBookmark(){
    const raw=readerBookmark.read();
    if(raw===null)return null;
    const now=Date.now();
    try{
      const row=raw.length<=128&&JSON.parse(raw);
      if(Array.isArray(row)&&row.length===4){
        const [until,ci,fi,digest]=row;
        if(Number.isSafeInteger(until)&&now<until&&until<=now+bookmarkLifetime&&
            Number.isInteger(ci)&&ci>=0&&ci<STORY_CHAPTER_LIMIT&&
            Number.isInteger(fi)&&fi>=0&&fi<STORY_FRAMES_PER_CHAPTER&&
            typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest))return {raw,until,ci,fi,digest};
      }
    }catch{}
    readerBookmark.clear();return null;
  }
  function mountBookmark(){
    $('story-reader-bookmark')?.remove();
    if(!readerBookmark||!readerFromShelf||!draft?.saved||dirty||pendingSave||draft.items.length<2||
       !window.crypto?.subtle||scope().locked)return;
    const host=node('div',undefined,'story-reader-bookmark'),story=draft,owner={...scope()},ticket=generation;
    host.id='story-reader-bookmark';
    const ci=chapter,fi=frame;
    $('story-reader-frame-status').after(host);
    const active=()=>host.isConnected&&$('story-reader').open&&readerFromShelf&&story===draft&&
      chapter===ci&&frame===fi&&current(ticket,owner)&&!dirty&&!pendingSave;
    function action(label,name,run){
      const control=button(label,()=>{if(active()&&control.isConnected)void run(control);});
      control.dataset.bookmark=name;host.append(control);return control;
    }
    async function render(focus=false){
      try{
        const saved=readBookmark();
        const match=saved&&await bookmarkMatch(story,owner,saved.until,saved.ci,saved.fi)===saved.digest;
        if(!active())return;
        const fresh=()=>readBookmark()?.raw===saved?.raw;
        const here=match&&ci===saved.ci&&fi===saved.fi;
        host.replaceChildren();
        if(match){
          if(here)host.append(node('span',text('marked')));
          else action(text('resumeMark')(saved.ci+1,saved.fi+1),'resume',()=>{
            if(!fresh())return void render(true);
            stopPlaying();stopNarration();chapter=saved.ci;frame=saved.fi;renderReader(true);
            focusChapterChoice($('story-reader-frames').children[frame]);
          });
          action(text('forgetMark'),'forget',()=>{
            if(fresh())readerBookmark.clear();
            void render(true);
          });
        }
        if(!here)action(text(match?'moveMark':'markFrame'),'save',async control=>{
          stopPlaying();control.disabled=true;
          try{
            const until=Date.now()+bookmarkLifetime;
            const digest=await bookmarkMatch(story,owner,until,ci,fi);
            if(!active()||!control.isConnected)return;
            if(fresh()&&digest)readerBookmark.write(JSON.stringify([until,ci,fi,digest]));
            await render(true);
          }catch{
            if(!active())return;
            control.disabled=false;
            const notice=node('span',text('markFailed'));notice.setAttribute('role','status');
            host.replaceChildren(control,notice);
          }
        });
        if(focus)host.querySelector('button')?.focus({preventScroll:true});
      }catch{host.remove();}
    }
    // The reader is rendered immediately before showModal().
    queueMicrotask(()=>{if(active())void render();});
  }
  function appendEvidenceAttribution(container,evidence,attachedAssetId){
    if(evidence.origin_asset_id&&evidence.origin_asset_id!==attachedAssetId){const origin=node('p',text('sharedMemoryFromPhoto')+' '+evidence.origin_asset_id,'story-source-attribution');origin.dataset.storyWord='sharedMemoryFromPhoto';origin.dataset.storyAssetId=evidence.origin_asset_id;container.append(origin);}
    if(evidence.byline){const byline=node('p',text('sourceByline')+': '+evidence.byline,'story-source-attribution');byline.dataset.storyWord='sourceByline';byline.dataset.storyByline=evidence.byline;container.append(byline);}
  }
  function appendChapterSources(container,story,section,sourceContext=null) {
    const byId=new Map();
    for(const assetId of section.asset_ids){
      const item=story.items.find(value=>value.id===assetId);if(!item)continue;
      for(const evidence of item.evidence)if(section.evidence_ids.includes(evidence.id)&&!byId.has(evidence.id))byId.set(evidence.id,{evidence,itemId:item.id});
    }
    const memoir=sourceContext?.mode==='memoir',sources=section.evidence_ids.map(id=>byId.get(id)).filter(Boolean),refs=memoir?sourceContext.refs:refsFor(story),contributionIds=refs?.available?refs.groups.get(section.id)||[]:[],unknown=Boolean(refs&&(refs.loading||!refs.available||refs.refreshUnavailable));
    if(!sources.length&&!contributionIds.length&&!unknown)return;
    const details=node('details',undefined,'story-reader-sources');
    const summary=node('summary',text('readerSources'));summary.dataset.storyWord='readerSources';
    const disclaimer=node('p',text('sourceDisclaimer'),'story-reader-sources-note');disclaimer.dataset.storyWord='sourceDisclaimer';
    if(!memoir){const owner={...scope()},ticket=generation,readerCurrent=()=>current(ticket,owner)&&draft===story&&story.chapters[chapter]===section&&$('story-reader').open&&details.isConnected;summary.addEventListener('click',()=>{if(!details.open&&readerCurrent())stopPlaying();});details.addEventListener('toggle',()=>{if(details.open&&readerCurrent())stopPlaying();});}
    else{const memoirCurrent=()=>details.isConnected&&sourceContext?.isSectionCurrent?.(story,section);summary.addEventListener('click',()=>{if(!details.open&&memoirCurrent())stopNarration();});}
    details.append(summary,disclaimer);
    if(memoir&&refs?.loading){const note=node('p',text('bookRefsLoading'),'story-reader-sources-note');note.setAttribute('role','status');details.append(note);}
    else if(memoir&&refs&&!refs.available){const note=node('p',text('bookRefsUnavailable'),'story-reader-sources-note');note.setAttribute('role','status');details.append(note);}
    else if(!memoir&&refs&&!refs.available){const note=node('p',text('refsUnavailable'),'story-reader-sources-note');note.setAttribute('role','status');details.append(note);}
    else if(refs?.refreshUnavailable){const note=node('p',text('refsRefreshUnavailable'),'story-reader-sources-note');note.setAttribute('role','status');details.append(note);}
    else if(!refs&&story.saved&&story.id){const note=node('p',text('refLoading'),'story-reader-sources-note');note.setAttribute('role','status');details.append(note);}
    const list=node('ul');
    for(const source of sources){
      const {evidence,itemId}=source,row=node('li');row.dataset.evidenceId=evidence.id;
      const labelKey=evidence.source==='family'?'sourceFamily':'sourceAI',label=node('strong',text(labelKey));label.dataset.storyWord=labelKey;row.append(label);
      if(evidence.title)row.append(node('span',` · ${evidence.title}`));
      row.append(node('p',evidence.text));appendEvidenceAttribution(row,evidence,itemId);list.append(row);
    }
    for(const ref of contributionIds){
      const contributionId=ref.slice('contribution-'.length),row=node('li');row.dataset.contributionId=contributionId;row.style.display='flex';row.style.flexDirection='column';row.style.alignItems='flex-start';row.style.gap='.35rem';row.style.minWidth='0';
      row.append(node('strong',text('sourceContribution')));
      const status=node('p','','story-contribution-source-status');status.setAttribute('role','status');
      const body=node('div',undefined,'story-contribution-source-detail');body.hidden=true;
      const action=button(text('viewRef'),()=>void loadContributionDetail(row,story,section,contributionId,action,status,body,memoir?'memoir':'reader',sourceContext),'quiet');action.style.whiteSpace='normal';action.style.maxWidth='100%';action.style.minHeight='44px';
      row.append(action,status,body);list.append(row);
    }
    details.append(list);container.append(details);
  }
  async function loadContributionDetail(row,story,section,id,action,status,body,mode='reader',sourceContext=null){
    const owner={...scope()},ticket=generation,revision=story.revision,chapterId=section.id,renderedSection=section;
    const authorized=()=>{
      if(mode==='memoir')return Boolean(sourceContext?.isCurrent?.(row,story,renderedSection,id));
      if(!current(ticket,owner)||draft!==story||story.id!==draft.id||story.revision!==revision||!row.isConnected||row.dataset.contributionId!==id)return false;
      if(mode==='reader')return story.chapters[chapter]===renderedSection&&$('story-reader').open&&row.closest('.story-reader-sources');
      const refs=refsFor(story),card=row.closest('.story-chapter-card');return $('story-workspace').open&&card?.dataset.chapterId===chapterId&&story.chapters.includes(renderedSection)&&refs?.available===true&&refs.groups.get(chapterId)?.includes(`contribution-${id}`);
    };
    if(!authorized()||action.disabled||!contributionRefIdOK(`contribution-${id}`))return;
    if(mode==='reader')stopPlaying();else if(mode==='memoir')stopNarration();
    if(!body.hidden){body.hidden=true;action.textContent=text('viewRef');return;}
    action.disabled=true;status.textContent='';
    try{
      if(mode==='memoir'&&!await sourceContext.reauthorize())return;
      if(!authorized())return;
      const detail=await savedRequest(`/memory-community/v1/stories/${story.id}/contributions/${id}`);
      if(!authorized())return;
      if(!validStoryContributionDetail(detail,id,story.id,chapterId))throw new Error('Invalid contribution detail');
      if(detail.kind==='text'){
        if(!detail.text){status.textContent=text('refMissing');return;}
        body.replaceChildren(node('p',`${text('refText')} · ${detail.byline||''}`),node('p',detail.text));
      }else{
        const derivation=detail.derivation;
        if(!derivation||derivation.state!=='ready'){status.textContent=derivation&&derivation.state==='failed'?text('refMissing'):text('refPending');return;}
        if(!boundedContributionText(derivation.transcript,8192)){status.textContent=text('refMissing');return;}
        body.replaceChildren(node('p',`${text('refTranscript')}${detail.byline||''}`),node('p',derivation.transcript));
      }
      body.hidden=false;action.textContent=text('hideRef');
    }catch(error){if(!authorized())return;if(error?.status===401||error?.status===403)onError(error);else status.textContent=text('refUnavailable');}
    finally{if(authorized())action.disabled=false;}
  }
  function validStoryContributionDetail(value,id,storyId,chapterId){
    if(!value||value.version!==1||value.id!==id||value.story_id!==storyId||!uuidOK(value.author_id)||!['text','audio'].includes(value.kind)||value.state!=='accepted'||value.processing_consent!==true||typeof value.byline!=='string'||!boundedContributionText(value.byline,256)||(value.chapter_id!==null&&value.chapter_id!==chapterId)||!validContributionDerivation(value.derivation))return false;
    if(value.kind==='text')return boundedContributionText(value.text,8192);
    const d=value.derivation;
    return value.text===null&&(d===null||(d.state!=='ready'||boundedContributionText(d.transcript,8192)));
  }
  function boundedContributionText(value,max){return validText(value,max)&&new TextEncoder().encode(value).length<=max;}
  function validContributionDerivation(d){
    return d===null||(d&&typeof d==='object'&&Number.isInteger(d.revision)&&d.revision>0&&['waiting','running','ready','failed','cancelled'].includes(d.state)&&
      (d.transcript===null||boundedContributionText(d.transcript,8192))&&(d.polished_text===null||boundedContributionText(d.polished_text,8192))&&
      Array.isArray(d.tags)&&d.tags.length<=24&&d.tags.every(tag=>boundedContributionText(tag,256))&&(d.error_code===null||boundedContributionText(d.error_code,128))&&
      Number.isInteger(d.created_at)&&Number.isInteger(d.updated_at));
  }
  function readerFrameKind(item){return text(item?.kind==='video'?'readerVideo':'readerPhoto');}
  function updateReaderFrameLabels(){
    if(!draft)return;
    const host=$('story-reader-frames'),status=$('story-reader-frame-status'),section=draft.chapters[chapter];
    if(!host||!section)return;
    host.setAttribute('aria-label',text('readerFrameGroup'));
    const total=section.asset_ids.length;
    Array.from(host.children).forEach((control,index)=>{
      const item=draft.items.find(value=>value.id===section.asset_ids[index]);
      const kind=readerFrameKind(item);
      control.setAttribute('aria-label',text('readerFrameLabel')(kind,index+1,total));
      control.setAttribute('aria-pressed',String(index===frame));
    });
    if(status){const item=draft.items.find(value=>value.id===section.asset_ids[frame]);status.textContent=text('readerFrameStatus')(readerFrameKind(item),frame+1,total);}
  }
  function revealReaderFrame(host,control){
    if(!host||!control)return;
    const hostRect=host.getBoundingClientRect(),controlRect=control.getBoundingClientRect();
    if(controlRect.left<hostRect.left)host.scrollLeft-=hostRect.left-controlRect.left;
    else if(controlRect.right>hostRect.right)host.scrollLeft+=controlRect.right-hostRect.right;
  }
  // A chapter button may sit a whole screen below the picture. Follow an
  // explicit choice without moving the reader during playback or a refresh.
  function focusChapterChoice(control){
    const reader=$('story-reader'),stage=$('story-reader-stage');
    if(!reader.open)return;
    const box=reader.getBoundingClientRect(),media=stage.getBoundingClientRect();
    const top=box.top+reader.clientTop,bottom=top+reader.clientHeight;
    if(media.top<top-1||media.bottom>bottom+1)reader.scrollTop+=media.top-top;
    const target=control?.getBoundingClientRect();
    if(!target||control.disabled||target.top<top||target.bottom>bottom){
      control=$('story-reader-frames').children[frame];
      // On a short landscape screen prioritize a visible keyboard target.
      const selected=control?.getBoundingClientRect();
      if(selected&&selected.bottom>bottom)reader.scrollTop+=selected.bottom-bottom;
    }
    control?.focus({preventScroll:true});
  }
  function selectReaderChapter(index,control){
    if(!draft||!draft.chapters[index]||!$('story-reader').open)return;
    stopPlaying();stopNarration();chapter=index;frame=0;renderReader(true);
    focusChapterChoice(control||$('story-reader-chapters').children[chapter]);
  }
  labels.en.videoPosterMissing='No video cover available';
  labels.zh.videoPosterMissing='暂无视频封面';
  labels.en.openVideo='Open video';
  labels.zh.openVideo='打开视频';
  function renderReader(revealSelected=false) {
    if(!draft)return;
    const c=draft.chapters[chapter],item=draft.items.find(i=>i.id===c.asset_ids[frame]);
    const renderedDraft=draft,renderedOwner={...scope()},renderedTicket=generation;
    const readerStillCurrent=()=>draft===renderedDraft&&draft.chapters[chapter]===c&&current(renderedTicket,renderedOwner)&&$('story-reader').open;
    if(readerFromShelf&&!dirty&&!pendingSave)rememberStoryPosition(draft,c,item);
    const frameHost=$('story-reader-frames'),priorScrollLeft=frameHost.scrollLeft;
    const stage=$('story-reader-stage');stage.replaceChildren();
    mountPreviewRetry({visual:stage,retryHost:stage,id:item.id,missingKey:item.kind==='video'?'videoPosterMissing':'previewMissing',alt:`${text(item.kind==='video'?'video':'photo')} ${item.id}`,isCurrent:()=>readerStillCurrent()&&draft.items.includes(item)&&c.asset_ids[frame]===item.id,classes:{status:'story-reader-preview-status',retry:'quiet story-reader-preview-retry',fallback:'story-reader-preview-fallback'}});
    if(item.kind==='video'){
      const isCurrent=()=>readerStillCurrent()&&videoOpen.isConnected&&c.asset_ids[frame]===item.id&&!scope().locked;
      const videoOpen=button(text('openVideo'),()=>{
        if(!isCurrent()||!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'})||!isCurrent())return;
        stopPlaying();stopNarration();
        // Use the nested preview so closing or retrying the clip keeps the
        // original reader, chapter and frame. Expose only this video.
        if(openRelatedAsset)openRelatedAsset(item,{trigger:videoOpen,isCurrent,items:[item],fromReader:true});
        else{$('story-reader').close();$('story-workspace').close();openAsset(item);}
      },'story-video-open');
      stage.append(videoOpen);
    }
    $('story-reader-memory-title').textContent=draft.title;
    $('story-reader-close').textContent=text(readerFromShelf?'backStories':'close');
    $('story-reader-edit').hidden=!readerFromShelf||!draft.saved||!draft.can_edit;
    $('story-reader-eyebrow').textContent=`${text(draft.saved?'savedDraft':'draft')} · ${chapter+1} / ${draft.chapters.length}`;
    $('story-reader-title').textContent=c.title;$('story-reader-text').textContent=c.narration;
    const prose=$('story-reader-title').parentElement;prose.querySelectorAll(':scope > .story-reader-sources').forEach(node=>node.remove());appendChapterSources(prose,draft,c);
    prose.querySelector(':scope > .story-draft-prose-origin')?.remove();
    if(draftPreparation.proposal?.original.has(c.id))prose.append(node('p',text('storyDraftAIProse'),'story-draft-prose-origin'));
    mountNarration($('story-reader-title').parentElement,c.title,c.narration,draft.language,()=>Boolean(draft&&!scope().locked&&$('story-reader').open&&draft.chapters[chapter]===c&&draft.items.includes(item)));
    $('story-reader-date').textContent=dateLabel(item);
    frameHost.replaceChildren();
    c.asset_ids.forEach((id,index)=>{const media=draft.items.find(value=>value.id===id),b=button('',()=>{if(!readerStillCurrent()||!b.isConnected)return;stopPlaying();frame=index;renderReader(true);frameHost.children[index]?.focus({preventScroll:true});},'story-reader-frame');
      b.dataset.assetId=id;b.dataset.kind=media?.kind==='video'?'video':'photo';
      const thumbnail=node('img');thumbnail.src=mediaURL(id,'thumbnail');thumbnail.alt='';thumbnail.loading='lazy';thumbnail.decoding='async';thumbnail.setAttribute('aria-hidden','true');
      thumbnail.addEventListener('error',()=>{const fallback=node('span',String(index+1),'story-reader-frame-fallback');fallback.setAttribute('aria-hidden','true');thumbnail.replaceWith(fallback);},{once:true});
      const number=node('span',String(index+1),'story-reader-frame-number');number.setAttribute('aria-hidden','true');b.append(thumbnail,number);
      if(media?.kind==='video'){const videoMark=node('span','▶','story-reader-frame-video');videoMark.setAttribute('aria-hidden','true');b.append(videoMark);}
      b.setAttribute('aria-pressed',String(index===frame));frameHost.append(b);
    });
    const visual=stage.parentElement,status=node('p',undefined,'story-reader-frame-status');status.id='story-reader-frame-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');visual.querySelector('#story-reader-frame-status')?.remove();visual.append(status);
    updateReaderFrameLabels();
    mountBookmark();
    if(revealSelected)revealReaderFrame(frameHost,frameHost.children[frame]);else frameHost.scrollLeft=priorScrollLeft;
    $('story-reader-chapters').replaceChildren();
    draft.chapters.forEach((section,index)=>{
      const b=button(`${String(index+1).padStart(2,'0')} · ${section.title}`,()=>{
        if(readerStillCurrent()&&b.isConnected&&draft.chapters[index]===section)selectReaderChapter(index);
      });
      b.setAttribute('aria-current',index===chapter?'step':'false');$('story-reader-chapters').append(b);
    });
    $('story-reader-previous').disabled=chapter===0;$('story-reader-next').disabled=chapter===draft.chapters.length-1;
    const communityRoot=$('story-reader-community');
    communityRoot.hidden=!draft.saved;
    if(draft.saved&&community)void community.attach(communityRoot,{...structuredClone(draft),type:'story',draftingContextCurrent:!dirty&&!pendingSave});
    renderAutoRefinementPanels();if(autoRefinementActive())scheduleAutoRefinementPoll();
  }
  function exportDraft() {
    if(!draft||scope().locked||draftPreparation.pending||draftPreparation.proposal||!dictationGuard())return;
    draft.title=$('story-workspace-title').value;
    const exported={...draft};delete exported.source_policy;if(sourceReviewOptedIn)exported.source_policy=SOURCE_POLICY;exported.saved=Boolean(draft.saved&&!dirty);
    const url=URL.createObjectURL(new Blob([JSON.stringify(exported,null,2)+'\n'],{type:'application/json'}));
    const anchor=node('a');anchor.href=url;anchor.download='PhotoHouse-story-draft.json';anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);downloaded=true;message('exported');
  }
  function open(ids=null,theme='everyday',guided=false,directionCandidate=null) {
    if(scope().locked||!scope().account||!scope().library||draftPreparation.pending||!dictationGuard())return;
    if(localBusy)return;
    if(localRecord?.payload.pending&&!pendingSave){void resumeLocalDraft();return;}
    if(pendingSave){message('saveFailed');if(!$('story-workspace').open)$('story-workspace').showModal();return;}
    // Keep every album choice and preselect up to the story limit.
    let nextItems=null;
    if(ids!==null){
      if(!Array.isArray(ids)||!ids.length||ids.length>60){message('selectionEmpty');return;}
      nextItems=ids.map(id=>typeof id==='string'?(galleryItems.find(item=>item.id===id)||{id,kind:'image',kindKnown:false}):id);
      if(nextItems.some(item=>!item||!idOK(item.id)||!['image','video'].includes(item.kind))||new Set(nextItems.map(item=>item.id)).size!==nextItems.length){message('error');return;}
    }
    if(!(nextItems||galleryItems).length){message('selectionEmpty');return;}
    const acceptedDirection=validDirectionCandidate(directionCandidate,scope())?Object.freeze({...directionCandidate}):null;
    if(dirty&&!downloaded&&!window.confirm(text('leave')))return;
    if($('story-reader').open&&!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return;
    if(bookReader?.open&&!confirmReaderLeave(bookReader.querySelector('.memory-book-companion'),bookReader.__photoHouseBookTarget))return;
    if($('story-reader').open){stopNarration();$('story-reader').close();}
    if(bookReader?.open){stopNarration();bookReader.close();}
    if(draftPreparation.pending){draftPreparation.pending.cancelled=true;void sendPrepareCancel(draftPreparation.pending.owner,draftPreparation.pending.body.request_id);}draftPreparation.pending=null;draftPreparation.capability=null;draftPreparation.capabilityEpoch++;clearDraftProposal(null,false,false);draftDirectionCandidate=null;
    cloudReview=null;endGuide();clearRelated();generation++;busy=false;pendingSave=null;activeLocalRevision=null;localReviewRequired=false;localReviewVisible=false;localStatus='';stopPlaying();stopAutoRefinementPolling();autoRefinementDismissed=null;autoRefinementReview=null;autoRefinementJob=null;autoRefinementOriginal=null;autoRefinementCapability=null;autoRefinementMayStart=false;autoRefinementQueueing=null;autoRefinementQueueError=false;skipAutoRefinementSave=null;
    if(guided)guide={owner:{...scope()},ticket:generation,step:'frames'};
    invalidateTitles();titleView=null;titleComposing=false;
    items=nextItems||galleryItems.slice();
    selectionPage=0;
    draft=null;proposalReferenceWarnings=new Map();contributionRefs=null;refsLoadEpoch++;sourceCapabilities=null;sourceCapabilityEpoch++;sourceReviewOptedIn=false;sourceProfileLoaded=false;resetSourceRefresh();dirty=false;downloaded=false;selected=new Set(guided&&!nextItems?[]:items.slice(0,STORY_FRAME_LIMIT).map(i=>i.id));
    $('story-workspace-theme').value=themes.includes(theme)?theme:'everyday';$('story-workspace-title').value='';
    $('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;message(ids&&ids.length>STORY_FRAME_LIMIT?'onlyFirst':'');renderSelection();
    document.querySelector('[data-story-word=draftHelp]').textContent=text('draftHelp');$('story-workspace').showModal();
    draftDirectionCandidate=acceptedDirection;
    loadSourceCapabilities({...scope()},generation);if(guided)focusGuide();
    return true;
  }
  function translate() {
    if(!pendingSave&&(draftPreparation.pending||draftPreparation.proposal)){void cancelStoryPreparation();clearDraftProposal(null,true,false);}
    cancelDictation();
    stopNarration();
    void community?.translate();
    for(const el of document.querySelectorAll('[data-story-word]')){
      const key=el.dataset.storyWord;
      if(key==='sharedMemoryFromPhoto')el.textContent=el.dataset.storyAssetId?text(key)+' '+el.dataset.storyAssetId:text(key);
      else if(key==='sourceByline')el.textContent=el.dataset.storyByline?text(key)+': '+el.dataset.storyByline:text(key);
      else el.textContent=text(key);
    }
    if($('story-reader').open)$('story-reader-close').textContent=text(readerFromShelf?'backStories':'close');
    updateReaderFrameLabels();
    if($('story-reader').open)mountBookmark();
    renderShelfFilters();
    if(shelfQuery&&shelfReady&&!shelf.length)$('saved-memory-status').textContent=text('savedSearchEmpty');
    $('story-workspace-title').placeholder=text('titlePlaceholder');
    const selectedTheme=$('story-workspace-theme').value;
    $('story-workspace-theme').replaceChildren();for(const theme of themes){const opt=node('option',text(theme));opt.value=theme;$('story-workspace-theme').append(opt);}
    if(themes.includes(selectedTheme))$('story-workspace-theme').value=selectedTheme;
    $('memory-themes').replaceChildren();for(const theme of themes){const b=button(text(theme),()=>open(null,theme),'memory-theme');b.dataset.theme=theme;$('memory-themes').append(b);}
    if(draft)renderEditor();
    setSelectionCount();
  }
  function clear({cancelCommunityJobs=true}={}) {
    draftDirectionCandidate=null;
    shelfQuery='';titleSearchAvailable=false;
    if(shelfSearchInput)shelfSearchInput.value='';
    syncShelfSearch();
    endGuide();shelfReady=false;localEpoch++;localRecord=null;activeLocalRevision=null;localBusy=false;localError=false;localStatus='';localReviewRequired=false;localReviewVisible=false;outlineScaffolding.clear();authoredNarrations=new WeakSet();
    cancelDictation();
    clearRelated();
    invalidateTitles();titleView=null;titleComposing=false;
    resetReaderFontScale($('story-reader'),$('story-reader-font-presets'));stopNarration();
    bookPositions.clear();savedStoryPositions.clear();
    community?.clear({cancelJobs:cancelCommunityJobs});if(bookReader){resetReaderFontScale(bookReader,bookReader.querySelector('.reader-font-presets'));bookReader.__photoHouseOpenBookStory=null;bookReader.close();bookReader.remove();bookReader=null;}
    $('story-reader-community').replaceChildren();$('memory-books').hidden=true;
    if(draftPreparation.pending){draftPreparation.pending.cancelled=true;void sendPrepareCancel(draftPreparation.pending.owner,draftPreparation.pending.body.request_id);}draftPreparation.pending=null;draftPreparation.capability=null;draftPreparation.capabilityEpoch++;clearDraftProposal(null,false,false);
    cloudReview=null;generation++;sourceCapabilityEpoch++;sourceCapabilities=null;sourceReviewOptedIn=false;sourceProfileLoaded=false;resetSourceRefresh();busy=false;pendingSave=null;readerFromShelf=false;refsLoadEpoch++;contributionRefs=null;stopPlaying();stopAutoRefinementPolling();autoRefinementDismissed=null;autoRefinementReview=null;autoRefinementJob=null;autoRefinementOriginal=null;autoRefinementCapability=null;autoRefinementMayStart=false;autoRefinementQueueing=null;autoRefinementQueueError=false;skipAutoRefinementSave=null;shelfLoad++;shelf=[];shelfPage=1;shelfTheme=null;shelfBinding=null;canCreate=false;$('saved-memory-list').replaceChildren();$('saved-memory-status').textContent='';$('saved-memory-more').hidden=true;renderShelfFilters();galleryItems=[];items=[];selectionPage=0;selected.clear();draft=null;proposalReferenceWarnings=new Map();dirty=false;downloaded=false;
    for(const id of ['story-workspace','story-reader'])if($(id).open)$(id).close();
    for(const id of ['story-selection','story-chapter-editor','story-reader-stage','story-reader-frames','story-reader-chapters'])$(id).replaceChildren();
    $('story-reader-frame-status')?.remove();
    $('story-reader-bookmark')?.remove();
    $('story-reader-title').parentElement.querySelectorAll(':scope > .story-reader-sources').forEach(node=>node.remove());
    $('story-reader-title').textContent='';$('story-reader-text').textContent='';$('story-reader-date').textContent='';
    $('story-reader-memory-title').textContent='';$('story-workspace-title').value='';$('memory-home-image').removeAttribute('src');$('memory-home').hidden=true;
    $('story-draft-actions').hidden=true;message('');setSelectionCount();
  }
  const uuidOK = id => typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
  const autoJobKeys='base_revision,created_at,error_code,expires_at,id,kind,needs_review,result,state,updated_at,version';
  // The existing saved-story refinement endpoint retries these terminal codes.
  const retryableRefinementErrors=new Set(['local_processing_failed','model_timeout','model_input_refused',
    'model_output_refused','model_worker_failed','model_interrupted']);
  const canRetryAutoRefinement=job=>job?.state==='failed'&&retryableRefinementErrors.has(job.error_code);
  function validAutoRefinement(value,story){
    if(value===null)return null;
    if(!value||Object.keys(value).sort().join(',')!==autoJobKeys||value.version!==1||!uuidOK(value.id)||value.kind!=='narrative'||value.needs_review!==true||value.base_revision!==story?.revision||
       !['queued','running','deferred','ready','failed','cancelled','stale','expired'].includes(value.state)||
       !['created_at','updated_at','expires_at'].every(key=>Number.isSafeInteger(value[key])&&value[key]>=0)||
       !(value.error_code===null||validText(value.error_code,64)))return null;
    if(value.state!=='ready')return value.result===null?value:null;
    const result=value.result,keys='chapters,needs_review,questions,title,version';
    if(!result||Object.keys(result).sort().join(',')!==keys||result.version!==1||result.needs_review!==true||!validText(result.title,160)||!result.title.trim()||!Array.isArray(result.chapters)||result.chapters.length!==story.chapters.length||!Array.isArray(result.questions)||result.questions.length>3||!result.questions.every(q=>validText(q,1000)))return null;
    for(const [index,chapter] of result.chapters.entries()){
      if(!chapter||Object.keys(chapter).sort().join(',')!=='id,narration,source_ids'||chapter.id!==story.chapters[index].id||!validText(chapter.narration,6000)||!Array.isArray(chapter.source_ids)||chapter.source_ids.length>12||new Set(chapter.source_ids).size!==chapter.source_ids.length||!chapter.source_ids.every(id=>validText(id,160)))return null;
    }
    return value;
  }
  function autoRefinementActive(){return Boolean(draft?.saved&&!scope().locked&&scope().account&&scope().library&&draft.library_id===scope().library&&autoRefinementJob?.base_revision===draft.revision&&autoRefinementJob.id&&(($('story-reader').open)||$('story-workspace').open));}
  function stopAutoRefinementPolling(){if(autoRefinementTimer){clearTimeout(autoRefinementTimer);autoRefinementTimer=null;}}
  function scheduleAutoRefinementPoll(){
    stopAutoRefinementPolling();if(autoRefinementQueueing||!autoRefinementActive()||document.hidden||autoRefinementAttempts>=60||!['queued','running','deferred'].includes(autoRefinementJob.state))return;
    autoRefinementTimer=setTimeout(()=>{autoRefinementTimer=null;void refreshAutoRefinement(false);},3000);
  }
  async function refreshAutoRefinement(manual=true){
    if(autoRefinementQueueing||!autoRefinementActive()||document.hidden||!savedRequest)return;
    stopAutoRefinementPolling();const owner={...scope()},story=draft,ticket=generation,job=autoRefinementJob,jobId=job.id;
    if(manual)autoRefinementAttempts=0;else autoRefinementAttempts++;
    try{
      const result=await savedRequest('/memory-community/v1/jobs/'+jobId);
      if(autoRefinementQueueing||!current(ticket,owner)||draft!==story||!autoRefinementActive()||autoRefinementJob!==job)return;
      const validated=validAutoRefinement(result,story);
      if(!validated||validated.id!==jobId){autoRefinementJob={...autoRefinementJob,state:'failed',result:null};}
      else autoRefinementJob=validated;
      renderAutoRefinementPanels();
    }catch(error){if(current(ticket,owner)&&draft===story&&manual&&error.status&&error.status<500)onError(error);}
    finally{scheduleAutoRefinementPoll();}
  }
  function autoRefinementProposal(){
    const job=autoRefinementJob;if(!autoRefinementActive()||job?.state!=='ready'||!job.result)return null;
    return {auto_refinement:true,job_id:job.id,story_id:draft.id,revision:draft.revision,
      chapters:job.result.chapters.map(chapter=>({id:chapter.id,narration:chapter.narration})),
      source_refs:job.result.chapters.map(chapter=>({chapter_id:chapter.id,source_ids:[...chapter.source_ids]}))};
  }
  function renderAutoRefinementPanel(host,mode){
    host.querySelectorAll('.story-auto-refinement').forEach(panel=>panel.remove());
    if(!draft?.saved)return;
    const job=autoRefinementJob;
    if(!job){
      if(!autoRefinementMayStart||!autoRefinementCapability?.enabled||autoRefinementCapability.identity!==autoRefinementIdentity(draft)||!draft.can_edit||scope().locked||dirty||pendingSave)return;
      const panel=node('section',undefined,'story-auto-refinement');panel.append(node('h3',text('autoRefinement')),
        node('p',text('autoRefinementHelp'),'fine'));
      if(autoRefinementQueueing===autoRefinementIdentity(draft)){const status=node('p',text('autoRefinementStartWorking'),'story-auto-refinement-status');status.setAttribute('role','status');panel.append(status);}
      if(autoRefinementQueueError){const status=node('p',text('autoRefinementStartFailed'),'story-auto-refinement-status');status.setAttribute('role','status');panel.append(status);}
      const owner={...scope()},story=draft,ticket=generation;
      const start=button(text('autoRefinementStart'),()=>{if(panel.isConnected)void startAutoRefinement(story,owner,ticket);},'primary');
      start.disabled=autoRefinementQueueing===autoRefinementIdentity(draft);panel.append(start);host.append(panel);return;
    }
    if(job.base_revision!==draft.revision)return;
    if(mode==='editor'&&skipAutoRefinementSave?.storyId===draft.id&&skipAutoRefinementSave.baseRevision===draft.revision)return;
    const panel=node('section',undefined,'story-auto-refinement');panel.dataset.jobId=job.id;panel.append(node('h3',text('autoRefinement')));
    panel.append(node('p',text('autoRefinementHelp'),'fine'));
    const status=job.state==='queued'?text('autoRefinementQueued'):job.state==='running'?text('autoRefinementWorking'):job.state==='deferred'?text('autoRefinementDeferred'):job.state==='ready'?text('autoRefinementReady'):text('autoRefinementFailed');
    const restarting=autoRefinementQueueing===autoRefinementIdentity(draft);
    const statusNode=node('p',restarting?text('autoRefinementStartWorking'):status,'story-auto-refinement-status');
    statusNode.setAttribute('role','status');panel.append(statusNode);
    const refresh=button(text('autoRefinementRefresh'),()=>void refreshAutoRefinement(true),'quiet');
    refresh.disabled=restarting;panel.append(refresh);
    if(mode==='reader'&&draft.can_edit&&!scope().locked&&canRetryAutoRefinement(job)){
      const story=draft,owner={...scope()},ticket=generation;
      const retry=button(text('autoRefinementRetry'),()=>{
        if(panel.isConnected)void startAutoRefinement(story,owner,ticket,job);
      },'primary');
      retry.disabled=restarting;
      panel.append(retry);
      if(autoRefinementQueueError){
        const notice=node('p',text('autoRefinementRetryFailed'),'fine');
        notice.setAttribute('role','status');panel.append(notice);
      }
    }
    if(job.state==='ready'&&job.result){
      const identity=JSON.stringify([autoRefinementIdentity(draft),job.id]);
      const story=draft,owner={...scope()},ticket=generation;
      const reviewCurrent=()=>panel.isConnected&&current(ticket,owner)&&draft===story&&autoRefinementJob===job&&!scope().locked;
      if(autoRefinementDismissed===identity){
        statusNode.textContent=text('autoRefinementKept');panel.append(button(text('autoRefinementReopen'),()=>{if(reviewCurrent()){autoRefinementDismissed=null;renderAutoRefinementPanels();}},'quiet'));
        host.append(panel);return;
      }
      let review=null,adopt=null;
      if(mode==='reader'&&draft.can_edit&&!scope().locked){
        if(autoRefinementReview?.identity!==identity){
          autoRefinementReview={identity,chapters:new Set(job.result.chapters.map(chapter=>chapter.id)),version:0};
        }
        review=autoRefinementReview;
        adopt=button(text('autoRefinementAdopt'),()=>{
          const proposal=autoRefinementProposal(),version=review.version;
          const current=()=>reviewCurrent()&&autoRefinementReview===review&&review.version===version;
          if(proposal&&current()&&review.chapters.size){
            void acceptProposal(proposal,{chapters:new Set(review.chapters),current});
          }
        },'primary');
        adopt.disabled=review.chapters.size===0;
      }
      panel.append(node('p',`${text('autoRefinementTitleKept')}: ${draft.title}`,'story-auto-refinement-title'));
      let wordingChanged=false;
      const wordingNote=node('p',text('autoRefinementWordingChanges'),'fine');
      panel.append(wordingNote);
      for(const [index,chapter] of job.result.chapters.entries()){
        const chapterReview=node('section',undefined,'story-auto-refinement-section');chapterReview.append(node('h4',draft.chapters[index].title));
        chapterReview.dataset.chapterId=chapter.id;
        const row=node('div',undefined,'story-auto-refinement-row');
        const original=autoRefinementOriginal?.chapters[index]?.narration??draft.chapters[index].narration;
        wordingChanged ||= original!==chapter.narration;
        const [originalText,suggestedText]=compareRefinementWording(original,chapter.narration,draft.language);
        const compare=node('article',undefined,'story-auto-refinement-comparison');compare.append(node('h5',text('autoRefinementOriginal')),originalText);
        const suggested=node('article',undefined,'story-auto-refinement-chapter');suggested.append(node('h5',text('autoRefinementSuggestion')),suggestedText);
        row.append(compare,suggested);chapterReview.append(row);
        if(review){
          const label=node('label',undefined,'story-auto-refinement-use');
          const use=node('input');use.type='checkbox';use.checked=review.chapters.has(chapter.id);
          use.setAttribute('aria-label',`${text('autoRefinementIncludeChapter')}: ${draft.chapters[index].title}`);
          use.addEventListener('change',()=>{
            if(!reviewCurrent()||autoRefinementReview!==review){use.checked=review.chapters.has(chapter.id);return;}
            if(use.checked)review.chapters.add(chapter.id);
            else review.chapters.delete(chapter.id);
            review.version++;adopt.disabled=review.chapters.size===0;
          });
          label.append(use,node('span',text('autoRefinementIncludeChapter')));chapterReview.append(label);
        }
        panel.append(chapterReview);
      }
      wordingNote.hidden=!wordingChanged;
      if(job.result.questions.length){const questions=node('section',undefined,'story-auto-refinement-questions');questions.append(node('h4',text('autoRefinementQuestions')));const list=node('ul');job.result.questions.forEach(question=>list.append(node('li',question)));questions.append(list);panel.append(questions);}
      panel.append(node('p',text('autoRefinementSaveHelp'),'fine'));
      if(adopt)panel.append(adopt);
      else if(mode==='editor'&&draft.can_edit&&!scope().locked)panel.append(button(text('autoRefinementReview'),()=>{if(panel.isConnected&&draft?.revision===job.base_revision)read();}));
      panel.append(button(text('autoRefinementKeep'),()=>{if(reviewCurrent()){autoRefinementDismissed=identity;renderAutoRefinementPanels();}},'quiet'));
    }
    host.append(panel);
  }
  labels.zh.autoRefinementWordingChanges='已标出两版文字之间的变化。';
  labels.en.autoRefinementWordingChanges='Wording changes are highlighted.';
  Object.assign(labels.zh,{autoRefinementRetry:'重试本地整理',autoRefinementRetryFailed:'暂时无法重试此整理建议。请稍后再试。'});
  Object.assign(labels.en,{autoRefinementRetry:'Retry local refinement',autoRefinementRetryFailed:'This refinement could not restart. Try again later.'});
  function compareRefinementWording(original,suggestion,language){
    if(original===suggestion)return [node('p',original),node('p',suggestion)];
    const segmenter=typeof Intl.Segmenter==='function'
      ?new Intl.Segmenter(language==='zh'?'zh':'en',{granularity:'word'}):null;
    const split=value=>segmenter?Array.from(segmenter.segment(value),item=>item.segment):Array.from(value);
    const before=split(original),after=split(suggestion);
    const beforeShared=new Uint8Array(before.length),afterShared=new Uint8Array(after.length);
    let start=0,beforeEnd=before.length,afterEnd=after.length;
    while(start<beforeEnd&&start<afterEnd&&before[start]===after[start]){
      beforeShared[start]=1;
      afterShared[start]=1;
      start++;
    }
    while(beforeEnd>start&&afterEnd>start&&before[beforeEnd-1]===after[afterEnd-1]){
      beforeEnd--;
      afterEnd--;
      beforeShared[beforeEnd]=1;
      afterShared[afterEnd]=1;
    }
    // Match shared words inside the changed region. Large rewrites keep the
    // common edges and highlight the whole middle to bound browser work.
    const rows=beforeEnd-start+1,columns=afterEnd-start+1;
    if(rows>1&&columns>1&&rows*columns<=100000){
      const remaining=new Uint16Array(rows*columns);
      for(let i=rows-2;i>=0;i--){
        for(let j=columns-2;j>=0;j--){
          const index=i*columns+j;
          remaining[index]=before[start+i]===after[start+j]
            ?1+remaining[index+columns+1]
            :Math.max(remaining[index+columns],remaining[index+1]);
        }
      }
      let i=0,j=0;
      while(i<rows-1&&j<columns-1){
        const index=i*columns+j;
        if(before[start+i]===after[start+j]){
          beforeShared[start+i]=1;
          afterShared[start+j]=1;
          i++;
          j++;
        }else if(remaining[index+columns]>=remaining[index+1])i++;
        else j++;
      }
    }
    function paragraph(tokens,shared){
      const result=node('p');
      for(let start=0;start<tokens.length;){
        let end=start+1;
        while(end<tokens.length&&shared[start]===shared[end])end++;
        const wording=tokens.slice(start,end).join('');
        result.append(shared[start]?document.createTextNode(wording):node('mark',wording));
        start=end;
      }
      return result;
    }
    return [paragraph(before,beforeShared),paragraph(after,afterShared)];
  }
  let cloudReview=null;
  const cloudLabels={zh:{title:'可选云端校对',help:'本地整理照常工作。云端默认关闭；先查看将发送的完整请求，再决定是否发送。只有故事作者可以使用。',preview:'预览发送内容',loading:'正在准备本地预览…',disabled:'云端未启用或未配置。当前只可预览，不会发送。',privacy:'只发送下方请求中的文字，不发送照片、录音或对话。已审核姓名已替换为占位符；仍可能含有其他私人信息，请逐项检查。',consent:'我已检查完整请求，同意将这些文字发送到上述云端服务。',send:'确认发送这份请求',sending:'正在等待云端校对；不会自动重试…',cancel:'关闭预览',failed:'未能完成；原故事保持不变。请重新预览后再决定。',body:'完整请求 JSON（按此内容发送）',result:'云端建议 · 尚未保存',adopt:'将建议带入编辑',review:'打开阅读器核对',expiry:'此预览 10 分钟内有效，只可发送一次。',original:'当前保存的原文'},en:{title:'Optional cloud proofreading',help:'Local editing remains available. Cloud is off by default: preview the complete request before deciding to send. Only the story author can use it.',preview:'Preview outgoing request',loading:'Preparing a local preview…',disabled:'Cloud is disabled or unconfigured. Preview only; nothing will be sent.',privacy:'Only the text in the request below is sent, without photos, audio or conversation history. Reviewed names are placeholders; other private information may remain. Check the entire request.',consent:'I reviewed the complete request and consent to sending this text to the cloud service above.',send:'Confirm and send this request',sending:'Waiting for cloud proofreading; no automatic retry…',cancel:'Close preview',failed:'Not completed. The original story is unchanged. Prepare a new preview before deciding again.',body:'Complete request JSON (sent exactly as shown)',result:'Cloud suggestion · unsaved',adopt:'Bring suggestion into editor',review:'Open reader to review',expiry:'This preview expires after 10 minutes and can be sent only once.',original:'Currently saved wording'}};
  function cloudText(key){return cloudLabels[scope().language==='en'?'en':'zh'][key];}
  function cloudCurrent(record){return Boolean(record&&draft===record.story&&current(record.ticket,record.owner)&&!scope().locked&&!dirty&&!pendingSave&&record.identity===autoRefinementIdentity(draft));}
  function renderCloudPanels(){
    const hosts=[[$('story-reader-title')?.parentElement,'reader'],[$('story-chapter-editor'),'editor']];
    for(const [host,mode] of hosts){
      if(!host)continue;const expanded=host.querySelector('.story-cloud-review')?.open===true;host.querySelectorAll('.story-cloud-review').forEach(p=>p.remove());
      if(!draft?.saved||draft.can_cloud_proofread!==true||scope().locked||dirty||pendingSave||!savedRequest)continue;
      if(cloudReview&&!cloudCurrent(cloudReview))cloudReview=null;
      const panel=node('details',undefined,'story-cloud-review');panel.open=expanded;panel.append(node('summary',cloudText('title')),node('p',cloudText('help'),'fine'));
      const active=cloudReview;
      const preview=button(cloudText('preview'),()=>{if(panel.isConnected)void prepareCloudPreview();},'quiet');preview.disabled=Boolean(active?.pending);panel.append(preview);
      if(active?.pending){const status=node('p',cloudText(active.sending?'sending':'loading'));status.setAttribute('role','status');panel.append(status);}
      if(active?.failed){const status=node('p',cloudText('failed'));status.setAttribute('role','alert');panel.append(status);}
      if(active?.preview){
        const p=active.preview;
        if(Array.isArray(p.grounding_repairs)&&p.grounding_repairs.length<=192){
          const list=node('ul',undefined,'story-cloud-grounding');
          for(const repair of p.grounding_repairs){if(typeof repair?.before==='string'&&typeof repair.after==='string'&&repair.before.length<=256&&repair.after.length<=256)list.append(node('li',`${repair.before} → ${repair.after}`));}
          if(list.childElementCount){panel.append(node('h4',scope().language==='en'?'Local name grounding':'本地名称核对'),list);}
        }
        panel.append(node('p',`${p.provider} · ${p.model}`,'story-cloud-provider'),node('p',p.endpoint,'fine'),node('p',cloudText('privacy'),'story-cloud-warning'),node('p',cloudText('expiry'),'fine'));
        const details=node('details');details.open=true;details.append(node('summary',cloudText('body')),node('pre',p.request_body,'story-cloud-wire'));panel.append(details);
        if(!p.enabled||!p.configured)panel.append(node('p',cloudText('disabled'),'story-cloud-warning'));
        const label=node('label',undefined,'story-cloud-consent'),check=document.createElement('input');check.type='checkbox';check.checked=false;check.disabled=active.pending||active.used||!p.enabled||!p.configured;
        label.append(check,document.createTextNode(cloudText('consent')));panel.append(label);
        const send=button(cloudText('send'),()=>{if(panel.isConnected&&check.checked)void sendCloudPreview(active);},'primary');send.disabled=true;
        check.addEventListener('change',()=>{send.disabled=!check.checked||check.disabled||!cloudCurrent(active);});panel.append(send);
        panel.append(button(cloudText('cancel'),()=>{if(panel.isConnected){cloudReview=null;renderCloudPanels();}},'quiet'));
      }
      if(active?.result){
        panel.append(node('h4',cloudText('result')));
        for(const [index,c] of active.result.chapters.entries()){
          panel.append(node('p',c.narration,'story-cloud-paragraph'));
          const compare=node('details');compare.append(node('summary',cloudText('original')),node('p',draft.chapters[index].narration));panel.append(compare);
        }
        if(mode==='reader')panel.append(button(cloudText('adopt'),()=>{if(panel.isConnected)void adoptCloudResult(active);},'primary'));
        else panel.append(button(cloudText('review'),()=>{if(panel.isConnected)read();}));
      }
      host.append(panel);
    }
  }
  async function prepareCloudPreview(){
    if(!draft?.saved||draft.can_cloud_proofread!==true||scope().locked||dirty||pendingSave||cloudReview?.pending)return;
    const record={story:draft,owner:{...scope()},ticket:generation,identity:autoRefinementIdentity(draft),pending:true};cloudReview=record;renderCloudPanels();
    try{
      const result=await savedRequest(`/memory-stories/${draft.id}/proofreading/preview`,{method:'POST',body:{revision:draft.revision}});
      if(!cloudCurrent(record)||cloudReview!==record)return;
      if(result?.schema!=='photohouse.private.story_cloud_proofreading_preview.v1'||!uuidOK(result.preview_id)||result.base_revision!==draft.revision||typeof result.request_body!=='string'||new TextEncoder().encode(result.request_body).length>98304||!/^[0-9a-f]{64}$/.test(result.request_sha256)||result.provider!=='DeepSeek'||typeof result.model!=='string'||result.model.length>128||result.endpoint!=='https://api.deepseek.com/chat/completions'||typeof result.enabled!=='boolean'||typeof result.configured!=='boolean')throw new Error('Invalid preview');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(result.request_body))),x=>x.toString(16).padStart(2,'0')).join('');
      if(digest!==result.request_sha256)throw new Error('Invalid preview');
      if(cloudCurrent(record)&&cloudReview===record)record.preview=result;
    }catch(error){if(cloudCurrent(record)&&cloudReview===record){record.failed=true;if(error.status===401||error.status===403)onError(error);}}
    finally{record.pending=false;if(cloudCurrent(record)&&cloudReview===record)renderCloudPanels();}
  }
  async function sendCloudPreview(record){
    if(!cloudCurrent(record)||cloudReview!==record||record.pending||record.used||!record.preview?.enabled||!record.preview.configured)return;
    record.used=true;record.pending=true;record.sending=true;renderCloudPanels();
    try{
      const result=await savedRequest(`/memory-stories/${record.story.id}/proofreading/confirm`,{method:'POST',body:{revision:record.story.revision,preview_id:record.preview.preview_id,request_sha256:record.preview.request_sha256,confirmed:'yes'}});
      if(!cloudCurrent(record)||cloudReview!==record)return;
      if(result?.version!==1||result.needs_review!==true||result.saved!==false||result.base_revision!==record.story.revision||!Array.isArray(result.chapters)||result.chapters.length!==record.story.chapters.length||!result.chapters.every((c,i)=>c.id===record.story.chapters[i].id&&validText(c.narration,6000)&&new TextEncoder().encode(c.narration).length<=6000))throw new Error('Invalid suggestion');
      record.result=result;
    }catch(error){if(cloudCurrent(record)&&cloudReview===record){record.failed=true;if(error.status===401||error.status===403)onError(error);}}
    finally{record.pending=false;if(cloudCurrent(record)&&cloudReview===record)renderCloudPanels();}
  }
  async function adoptCloudResult(record){
    if(!cloudCurrent(record)||cloudReview!==record||!record.result||!$('story-reader').open||!canDiscard())return;
    try{
    const latest=await savedRequest(`/memory-stories/${draft.id}`);
    if(!cloudCurrent(record)||cloudReview!==record||latest.revision!==draft.revision||latest.can_cloud_proofread!==true||!$('story-reader').open)return;
    const candidate=structuredClone(draft);
    for(const [i,c] of record.result.chapters.entries())candidate.chapters[i].narration=c.narration;
    if(!validDraft(candidate,candidate.items.map(i=>i.id),record.owner,sourceProfileLoaded))return;
    if(!window.confirm(record.owner.language==='en'?'Bring this cloud suggestion into the editor? Review and save separately.':'将云端建议带入编辑？请核对后另行保存。'))return;
    if(!cloudCurrent(record)||!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'}))return;
    if(!cloudCurrent(record)||cloudReview!==record||!$('story-reader').open)return;
    skipAutoRefinementSave={storyId:candidate.id,baseRevision:candidate.revision};
    cloudReview=null;
    openAppliedDraft(candidate);
    }catch(error){if(cloudCurrent(record)){record.failed=true;renderCloudPanels();if(error.status===401||error.status===403)onError(error);}}
  }

  function renderAutoRefinementPanels(){
    const readerHost=$('story-reader-title')?.parentElement;if(readerHost)renderAutoRefinementPanel(readerHost,'reader');
    const editor=$('story-chapter-editor');if(editor)renderAutoRefinementPanel(editor,'editor');
    renderCloudPanels();
  }
  function autoRefinementIdentity(story,owner=scope()){return JSON.stringify([owner.account,owner.library,story?.id,story?.revision]);}
  function setAutoRefinementFromStory(story){
    autoRefinementDismissed=null;autoRefinementReview=null;
    autoRefinementJob=validAutoRefinement(story?.auto_refinement,story);
    autoRefinementMayStart=Boolean(story?.saved===true&&story?.can_edit===true&&Object.hasOwn(story,'auto_refinement')&&story.auto_refinement===null);
    autoRefinementOriginal=story?.saved?{title:story.title,chapters:story.chapters.map(({id,title,narration})=>({id,title,narration}))}:null;
    autoRefinementCapability=null;autoRefinementQueueing=null;autoRefinementQueueError=false;autoRefinementAttempts=0;stopAutoRefinementPolling();
  }
  async function loadAutoRefinementCapability(story,owner,ticket){
    if(!autoRefinementMayStart||!savedRequest||!current(ticket,owner)||draft!==story)return;
    try{
      const result=await savedRequest('/memory-community/v1/capabilities');
      if(!current(ticket,owner)||draft!==story||!autoRefinementMayStart||scope().locked)return;
      const keys='audio_format,auto_refinement_enabled,contributions_enabled,conversation_retention_days,enabled,generation_enabled,max_audio_seconds,max_text_bytes,original_retention,version';
      const valid=result&&Object.keys(result).sort().join(',')===keys&&result.version===1&&
        typeof result.enabled==='boolean'&&typeof result.contributions_enabled==='boolean'&&
        typeof result.generation_enabled==='boolean'&&typeof result.auto_refinement_enabled==='boolean'&&
        Number.isInteger(result.conversation_retention_days)&&Number.isInteger(result.max_audio_seconds)&&
        Number.isInteger(result.max_text_bytes)&&typeof result.audio_format==='string'&&typeof result.original_retention==='string';
      autoRefinementCapability={identity:autoRefinementIdentity(story,owner),enabled:Boolean(valid&&result.enabled&&result.auto_refinement_enabled)};
      renderAutoRefinementPanels();
    }catch(error){if(current(ticket,owner)&&draft===story&&error?.status===401)onError(error);}
  }
  async function startAutoRefinement(story,owner,ticket,failedJob=null){
    const identity=autoRefinementIdentity(story,owner);
    const canStart=failedJob
      ?failedJob===autoRefinementJob&&canRetryAutoRefinement(failedJob)&&$('story-reader').open
      :autoRefinementMayStart&&autoRefinementCapability?.identity===identity&&autoRefinementCapability.enabled;
    if(!canStart||!story?.saved||!story.can_edit||scope().locked||dirty||pendingSave||busy||autoRefinementQueueing||
       !current(ticket,owner)||draft!==story||!$('story-reader').open&&!$('story-workspace').open||!savedRequest)return;
    autoRefinementQueueing=identity;autoRefinementQueueError=false;renderAutoRefinementPanels();
    try{
      const result=await savedRequest(`/memory-stories/${story.id}/refinement`,{method:'POST',body:{revision:story.revision}});
      if(!current(ticket,owner)||draft!==story||scope().locked||identity!==autoRefinementIdentity(draft,scope()))return;
      const validated=validAutoRefinement(result,story);
      if(!validated||(failedJob&&(validated.id!==failedJob.id||
          !['queued','running','deferred','ready'].includes(validated.state)))){
        autoRefinementQueueError=true;
        return;
      }
      autoRefinementJob=validated;autoRefinementMayStart=false;autoRefinementOriginal={title:story.title,chapters:story.chapters.map(({id,title,narration})=>({id,title,narration}))};autoRefinementAttempts=0;
    }catch(error){
      if(current(ticket,owner)&&draft===story){autoRefinementQueueError=true;if(error?.status===401||error?.status===403)onError(error);}
    }finally{
      if(current(ticket,owner)&&draft===story){autoRefinementQueueing=null;renderAutoRefinementPanels();if(autoRefinementActive())scheduleAutoRefinementPoll();}
    }
  }
  function renderShelfFilters() {
    const root=$('saved-memory-filters');if(!root)return;root.replaceChildren();
    const label=node('p',text('savedThemeFilter'),'saved-memory-filters-label');root.setAttribute('aria-label',text('savedThemeFilter'));root.append(label);
    const options=[null,...themes];for(const theme of options){const b=button(theme===null?text('savedThemeAll'):text(theme),()=>selectShelfTheme(theme),'saved-memory-filter');b.setAttribute('aria-pressed',String(shelfTheme===theme));b.dataset.theme=theme||'all';root.append(b);}
  }
  function syncShelfSearch() {
    if(!shelfSearchForm)return;
    shelfSearchForm.hidden=!titleSearchAvailable;
    shelfSearchClear.hidden=!shelfQuery&&!shelfSearchInput.value;
  }
  function setShelfFilters(theme,query) {
    if(theme===shelfTheme&&query===shelfQuery)return;
    shelfTheme=theme;
    shelfQuery=query;
    shelfPage=1;
    shelf=[];
    $('saved-memory-list').replaceChildren();
    $('saved-memory-more').hidden=true;
    renderShelfFilters();
    syncShelfSearch();
    void loadShelf();
  }
  function selectShelfTheme(theme) {
    if(theme===null||themes.includes(theme))setShelfFilters(theme,shelfQuery);
  }
  function renderShelf() {
    const root=$('saved-memory-list');root.replaceChildren();
    if(!shelf.length&&shelfQuery)return;
    if(!shelf.length&&!shelfTheme&&guideEntryReady()){const empty=node('section',undefined,'story-first-guide-empty');empty.append(node('h4',text('guideEmptyTitle')),node('p',text('guideEmptyHelp')),button(text('guideStart'),startGuide,'primary'));root.append(empty);return;}
    if(!shelf.length&&shelfTheme){const empty=node('div',undefined,'saved-memory-empty');empty.append(node('p',text('savedThemeEmpty')));const actions=node('div',undefined,'saved-memory-empty-actions');actions.append(button(text('savedThemeViewAll'),()=>selectShelfTheme(null),'quiet'),button(text('savedThemeCreate'),()=>open(null,shelfTheme),'quiet'));empty.append(actions);root.append(empty);return;}
    for(const story of shelf){
      const card=node('article',undefined,'saved-memory-card');
      const cover=button('',()=>void reopen(story.id),'saved-memory-cover');
      cover.setAttribute('aria-label',`${text('readStory')}: ${story.title}`);
      const img=node('img');img.src=mediaURL(story.cover_asset_id,'thumbnail');img.alt='';img.loading='lazy';
      cover.append(img,node('span',text(story.theme),'saved-memory-theme'));
      const copy=node('div',undefined,'saved-memory-copy');
      copy.append(node('h4',story.title),node('p',`${story.item_count} ${text('savedMeta')} · ${story.chapter_count} ${text('chaptersMeta')}`,'fine'));
      const actions=node('div',undefined,'saved-memory-actions');
      actions.append(button(text('readStory'),()=>void reopen(story.id)));
      if(story.has_refinement_draft===true&&story.can_edit===true){
        const review=button(text('reviewSavedRefinement'),()=>void reopen(story.id,{reviewRefinement:true}),'quiet saved-refinement-review');
        review.setAttribute('aria-label',`${text('reviewSavedRefinement')}: ${story.title}`);
        actions.append(review);
      }
      copy.append(actions);card.append(cover,copy);root.append(card);
    }
  }
  async function loadShelf(append=false) {
    if(!savedRequest||scope().locked||!scope().account||!scope().library)return;
    const owner={...scope()},filter=shelfTheme,query=shelfQuery,ticket=++shelfLoad,target=append?shelfPage+1:1;
    const latest=()=>{
      const selectedScope=scope();
      return ticket===shelfLoad&&!selectedScope.locked&&owner.account===selectedScope.account&&owner.library===selectedScope.library;
    };
    shelfReady=false;$('saved-memory-list').querySelector('.story-first-guide-empty')?.remove();syncGuide();
    $('saved-memory-status').textContent=text('savedLoading');$('saved-memory-refresh').disabled=true;$('saved-memory-more').disabled=true;
    const extraHeaders={'X-PhotoHouse-Story-Refinement-Hints':'1','X-PhotoHouse-Story-Shelf-Version':'1'};
    try{
      const result=query
        ?await savedRequest('/memory-stories/search',{method:'POST',body:{title_query:query,page:String(target),...(filter?{theme:filter}:{})},extraHeaders})
        :await savedRequest(`/memory-stories?page=${target}${filter?`&theme=${encodeURIComponent(filter)}`:''}`,{extraHeaders});
      if(!latest())return;
      if(result.library_id!==owner.library||result.page!==target||result.page_size!==8||typeof result.has_more!=='boolean'||typeof result.can_create!=='boolean'||!Array.isArray(result.items)||result.items.length>8||result.items.some(s=>!uuidOK(s.id)||!validText(s.title,160)||!idOK(s.cover_asset_id)||!themes.includes(s.theme)||(filter!==null&&s.theme!==filter)||!Number.isInteger(s.item_count)||s.item_count<1||s.item_count>STORY_FRAME_LIMIT||!Number.isInteger(s.chapter_count)||s.chapter_count<1||s.chapter_count>STORY_CHAPTER_LIMIT))throw new Error('Invalid saved stories');
      if(!query){titleSearchAvailable=result.title_search===true;syncShelfSearch();}
      shelf=append?[...shelf,...result.items]:result.items;shelfPage=target;canCreate=result.can_create;shelfBinding=JSON.stringify([owner.account,owner.library]);shelfReady=true;renderShelf();void refreshLocalDraft();$('saved-memory-more').hidden=!result.has_more;$('saved-memory-status').textContent=shelf.length?'':text(query?'savedSearchEmpty':'savedEmpty');setSelectionCount();
      if(!append&&!query&&community)void community.books($('memory-books'));
    }catch(error){if(latest()){$('saved-memory-status').textContent=text('savedUnavailable');onError(error);}}
    finally{if(latest()){$('saved-memory-refresh').disabled=false;$('saved-memory-more').disabled=false;}}
  }
  Object.assign(labels.zh,{savedSearchLabel:'按标题查找故事',savedSearchSubmit:'查找',savedSearchClear:'清除',savedSearchEmpty:'没有标题符合条件的故事。'});
  Object.assign(labels.en,{savedSearchLabel:'Find stories by title',savedSearchSubmit:'Search',savedSearchClear:'Clear',savedSearchEmpty:'No saved story titles match.'});
  labels.zh.reviewSavedRefinement='核对 AI 草稿';
  labels.en.reviewSavedRefinement='Review AI draft';
  async function reopen(id,{reviewRefinement=false}={}) {
    if(!uuidOK(id)||scope().locked||busy||draftPreparation.pending||!canDiscard())return;
    if($('story-reader').open&&!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return;
    if(bookReader?.open&&!confirmReaderLeave(bookReader.querySelector('.memory-book-companion'),bookReader.__photoHouseBookTarget))return;
    const storyReaderWasOpen=$('story-reader').open,priorBookReader=bookReader?.open?bookReader:null;
    if(storyReaderWasOpen){stopNarration();$('story-reader').close();}
    if(priorBookReader){stopNarration();priorBookReader.close();}
    clearRelated();const priorRefs=contributionRefs?.storyId===id?contributionRefs:null;refsLoadEpoch++;stopNarration();const owner={...scope()},ticket=++generation,expectedReaderEpoch=readerMountEpoch;busy=true;setSelectionCount();$('saved-memory-status').textContent=text('savedLoading');
    try{await loadSourceCapabilities(owner,ticket);if(!current(ticket,owner))return;const profile=sourceReviewAvailable(),result=await savedRequest('/memory-stories/'+id+(profile?'?source_review=1':''));if(!current(ticket,owner))return;
      const expected=result.items?.map(i=>i.id);if(!Array.isArray(expected)||!validDraft(result,expected,owner,profile)||result.saved!==true)throw new Error('Invalid saved story');
      if(readerMountEpoch!==expectedReaderEpoch||$('story-reader').open||bookReader?.open)return;
      if(!mountSavedStory(result,priorRefs,owner,ticket,profile))return;
      if(reviewRefinement){
        const panel=$('story-reader').querySelector('.story-auto-refinement');
        const heading=panel?.querySelector('h3');
        if(heading){heading.tabIndex=-1;heading.focus();}
        if(autoRefinementJob?.state!=='ready'){
          shelf=shelf.map(story=>story.id===id?{...story,has_refinement_draft:false}:story);
          renderShelf();
        }
      }
    }catch(error){if(current(ticket,owner)){$('saved-memory-status').textContent=text('savedUnavailable');onError(error);}}
    finally{if(current(ticket,owner)){busy=false;setSelectionCount();}}
  }
  function acceptAssistantSavedMemory(kind,value){
    if(scope().locked||busy||draftPreparation.pending||!validateAssistantSavedMemory(kind,value))return false;
    if(kind==='memoir')return openBook(value)===true;
    if(!canDiscard())return false;
    if($('story-reader').open&&!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return false;
    if(bookReader?.open&&!confirmReaderLeave(bookReader.querySelector('.memory-book-companion'),bookReader.__photoHouseBookTarget))return false;
    const owner={...scope()},ticket=++generation,priorRefs=contributionRefs?.storyId===value.id?contributionRefs:null;refsLoadEpoch++;stopPlaying();stopNarration();if($('story-reader').open)$('story-reader').close();if(bookReader?.open){bookReader.__photoHouseOpenBookStory=null;bookReader.close();bookReader.remove();}
    return mountSavedStory(value,priorRefs,owner,ticket);
  }
  function manualChapterLayoutMatches(chapters,freshItems){
    if(!Array.isArray(chapters)||!chapters.length||chapters.length>STORY_CHAPTER_LIMIT||!Array.isArray(freshItems))return false;
    const ordered=freshItems.map(item=>item.id);let offset=0;
    for(const chapter of chapters){
      if(!Array.isArray(chapter.asset_ids)||!chapter.asset_ids.length||chapter.asset_ids.length>4||
         !Array.isArray(chapter.evidence_ids)||chapter.evidence_ids.length>12||new Set(chapter.evidence_ids).size!==chapter.evidence_ids.length||
         !validText(chapter.title,160)||new TextEncoder().encode(chapter.title).length>640||
         !validText(chapter.narration,6000)||new TextEncoder().encode(chapter.narration).length>6000)return false;
      for(const id of chapter.asset_ids)if(ordered[offset++]!==id)return false;
    }
    return offset===ordered.length;
  }
  function refreshChapterReferenceLists(story){
    const root=$('story-chapter-editor');
    for(const chapter of story.chapters){
      const card=Array.from(root.querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===chapter.id),details=card?.querySelector('.story-reference-list');if(!details)continue;
      const wasOpen=details.open;details.replaceChildren(node('summary',text('references')));
      for(const item of story.items.filter(value=>chapter.asset_ids.includes(value.id))){
        details.append(node('p',item.id+' · '+dateLabel(item),'fine'));
        for(const evidence of item.evidence){const article=node('article');article.append(node('small',text(evidence.source==='family'?'family':'ai')),node('p',evidence.text));appendEvidenceAttribution(article,evidence,item.id);details.append(article);}
      }
      details.open=wasOpen;
    }
  }
  async function refreshSources(){
    const story=draft;if(!sourceRefreshRequired||sourceRefreshPending||!story||story.saved===true||!sourceReviewOptedIn||pendingSave||busy||localBusy||readOnly()||!dictationGuard())return;
    const owner={...scope()},ticket=generation,epoch=++sourceRefreshEpoch,expected=story.items.map(item=>item.id);
    if(!manualChapterLayoutMatches(story.chapters,story.items)){message('sourceRefreshFailed');return;}
    sourceRefreshPending=true;invalidateTitles();message('sourceRefreshBusy');setSelectionCount();
    try{
      const requestedTheme=story.theme,requestedLanguage=story.language;
      const result=await request({asset_ids:expected.join(','),theme:requestedTheme,language:requestedLanguage,title:$('story-workspace-title').value});
      if(epoch!==sourceRefreshEpoch||!current(ticket,owner)||draft!==story||!sourceRefreshPending)return;
      if(!validDraft(result,expected,owner)||result.saved!==false||result.theme!==requestedTheme||result.language!==requestedLanguage||!manualChapterLayoutMatches(story.chapters,result.items))throw new Error('Invalid refreshed source preview');
      const availableByChapter=new Map();
      for(const chapter of story.chapters){
        const eligible=new Set(result.items.filter(item=>chapter.asset_ids.includes(item.id)).flatMap(item=>item.evidence.map(evidence=>evidence.id)));
        availableByChapter.set(chapter,eligible);
      }
      // Keep the editor mounted so an async refresh does not interrupt focus or IME composition.
      story.title=$('story-workspace-title').value;
      for(const chapter of story.chapters){
        const card=Array.from($('story-chapter-editor').querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===chapter.id);
        const chapterTitle=card?.querySelector('label input');const narration=card?.querySelector('textarea[maxlength="6000"]');
        if(chapterTitle)chapter.title=chapterTitle.value;if(narration)chapter.narration=narration.value;
        chapter.evidence_ids=chapter.evidence_ids.filter(id=>availableByChapter.get(chapter).has(id));
      }
      story.items=result.items;story.selection_revision=result.selection_revision;
      if(draftPreparation.proposal&&!draftProposalContextMatches()){
        clearDraftProposal('storyDraftConflict',true,false);
        for(const chapter of story.chapters){const card=Array.from($('story-chapter-editor').querySelectorAll('.story-chapter-card')).find(value=>value.dataset.chapterId===chapter.id);const narration=card?.querySelector('textarea[maxlength="6000"]');if(narration)narration.value=chapter.narration;}
      }
      sourceRefreshPending=false;sourceRefreshRequired=false;sourceRefreshNeedsAcknowledgement=true;sourceRefreshAcknowledged=false;pendingSave=null;dirty=true;downloaded=false;invalidateTitles();
      refreshSourceControls();refreshChapterReferenceLists(story);message('sourceRefreshReady');setSelectionCount();
    }catch(error){
      if(epoch!==sourceRefreshEpoch||!current(ticket,owner)||draft!==story)return;
      sourceRefreshPending=false;message('sourceRefreshFailed');setSelectionCount();
      if(error.status===401||error.status===403)onError(error);
    }finally{
      if(epoch===sourceRefreshEpoch&&current(ticket,owner)&&draft===story&&sourceRefreshPending){sourceRefreshPending=false;setSelectionCount();}
    }
  }
  async function saveMemory() {
    if(!dictationGuard()||!draft||busy||localBusy||draftPreparation.pending||titleComposing||localReviewRequired||sourceRefreshPending||sourceRefreshRequired||(sourceRefreshNeedsAcknowledgement&&!sourceRefreshAcknowledged)||readOnly()||scope().locked||(!canCreate&&!draft.can_edit))return;
    if(!pendingSave&&draftPreparation.proposal){
      if(!draftProposalContextMatches()){clearDraftProposal('storyDraftConflict',true);return;}
      if(Date.parse(draftPreparation.proposal.expires_at)<=Date.now()){clearDraftProposal('storyDraftExpired',true);return;}
      const fingerprint=draftProposalFingerprint(),check=$('story-draft-preparation')?.querySelector('.story-draft-reviewed');
      if(!fingerprint||draftPreparation.reviewedFingerprint!==fingerprint||!check?.checked){const status=$('story-draft-preparation')?.querySelector('.story-draft-status');if(status)status.textContent=text('storyDraftReviewRequired');check?.focus();return;}
    }
    const owner={...scope()},ticket=generation;
    if(localRecord?.payload.pending&&activeLocalRevision!==localRecord.revision){localStatus='localPendingBlocked';syncLocalControls();return;}
    const firstAttempt=!pendingSave;
    if(firstAttempt){if(!$('story-workspace-title').value.trim()){message('needsTitle');return;}if(draft.chapters.some(c=>new TextEncoder().encode(c.narration).length>6000)){message('textTooLong');return;}if(!globalThis.crypto?.randomUUID){message('error');return;}
      const body={...(sourceReviewOptedIn?{source_policy:SOURCE_POLICY}:{}),title:$('story-workspace-title').value,theme:draft.theme,language:draft.language,asset_ids:draft.items.map(i=>i.id).join(','),chapters:JSON.stringify(draft.chapters),selection_revision:draft.selection_revision,revision:draft.id?draft.revision:'0',mutation_id:crypto.randomUUID()};
      const knownRefs=refsFor(draft);let path='/memory-stories'+(draft.id?'/'+draft.id:'');
      if(draft.saved&&draft.id&&knownRefs?.available){body.contribution_refs=JSON.stringify(draft.chapters.map(section=>({chapter_id:section.id,contribution_ids:[...(knownRefs.groups.get(section.id)||[])].map(id=>id.slice('contribution-'.length))})));path+='?contribution_refs=1';}
      if(sourceReviewOptedIn)path+=(path.includes('?')?'&':'?')+'source_review=1';
      if(skipAutoRefinementSave&&skipAutoRefinementSave.storyId===draft.id&&skipAutoRefinementSave.baseRevision===draft.revision)path+=(path.includes('?')?'&':'?')+'auto_refine=0';
      pendingSave={path,method:draft.id?'PUT':'POST',body};
    }
    for(const card of $('story-chapter-editor').querySelectorAll('.story-contribution-references'))closeContributionChooser(contributionCandidateViews.get(card),false);
    const pending=pendingSave,submittedStory=draft;busy=true;setSelectionCount();message('savingMemory');
    let journalRevision=null;
    if(activeLocalRevision){
      try{
        const existing=localRecord;
        if(!existing||!localStore)throw new Error('Draft recovery unavailable');
        if(existing.revision!==activeLocalRevision)throw Object.assign(new Error('Draft changed'),{code:'conflict'});
        if(existing.payload.pending){
          if(JSON.stringify(existing.payload.pending)!==JSON.stringify(pending))throw new Error('Frozen save changed');
          journalRevision=existing.revision;
        }else{
          const payload=localPayload(pending);
          if(!validLocalPayload(payload,owner))throw new Error('Invalid recovery snapshot');
          const record=await localStore.put(owner,journalForStorage(payload),{expectedRevision:existing.revision});
          if(!current(ticket,owner))return;
          localRecord={...record,payload};activeLocalRevision=record.revision;journalRevision=record.revision;
        }
      }catch(error){
        if(current(ticket,owner)){
          // This attempt never reached the server. A prior, uncertain save
          // still owns its mutation ID and must remain frozen for retry.
          if(firstAttempt&&pendingSave===pending)pendingSave=null;
          busy=false;localError=draftWriteError(error);message(localError);setSelectionCount();
          if($('story-workspace').open)$(guide?'story-guide-status':'story-local-editor-status').scrollIntoView({block:'center'});
        }
        return;
      }
    }
    try{const result=await savedRequest(pending.path,{method:pending.method,body:pending.body});if(!current(ticket,owner))return;const expected=result.items?.map(i=>i.id);if(!Array.isArray(expected)||!validDraft(result,expected,owner,sourceReviewOptedIn)||!result.saved||(sourceReviewOptedIn&&result.source_policy!==SOURCE_POLICY)||(draft.id&&result.id!==draft.id))throw new Error('Invalid saved story');const newer=BigInt(result.revision)>BigInt(pending.body.revision)+1n;const savedWithRefs=Boolean(pending.body.contribution_refs);clearDraftProposal(null,false,false);draftPreparation.pending=null;draft=result;setAutoRefinementFromStory(result);skipAutoRefinementSave=null;sourceProfileLoaded=sourceReviewOptedIn;sourceReviewOptedIn=result.source_policy===SOURCE_POLICY;proposalReferenceWarnings=new Map();items=result.items;selectionPage=0;selected=new Set(expected);$('story-workspace-theme').value=result.theme;pendingSave=null;dirty=false;downloaded=false;
      if(result.id){let groups=null;const exactRevision=!newer&&BigInt(result.revision)===BigInt(pending.body.revision)+1n;if(savedWithRefs&&exactRevision)groups=new Map(JSON.parse(pending.body.contribution_refs).map(group=>[group.chapter_id,group.contribution_ids.map(id=>`contribution-${id}`)]));contributionRefs={storyId:result.id,revision:result.revision,groups,available:Boolean(groups)};}
      else contributionRefs=null;
      resetSourceRefresh();renderSelection();renderEditor();message(newer?'savedNewer':'savedMemory');
      if(journalRevision){
        try{
          await localStore.remove(owner,{expectedRevision:journalRevision});
          if(current(ticket,owner)&&activeLocalRevision===journalRevision){localRecord=null;activeLocalRevision=null;localError=false;localStatus='localPublished';}
        }catch{if(current(ticket,owner)){localError='localFailed';localStatus='';}}
        if(!current(ticket,owner))return;
      }
      if(result.saved&&result.id)void loadContributionRefs(result,owner,ticket);void loadShelf();}
    catch(error){if(current(ticket,owner)){if(error.status===409&&pending.method==='POST'&&sourceReviewOptedIn&&submittedStory===draft&&draft.saved!==true){pendingSave=null;sourceRefreshRequired=true;sourceRefreshPending=false;sourceRefreshNeedsAcknowledgement=false;sourceRefreshAcknowledged=false;invalidateDraftReview();invalidateTitles();message('sourceRefreshRequired');setSelectionCount();}else{if(error.status&&error.status<500){pendingSave=null;if(journalRevision){localReviewRequired=true;localReviewVisible=true;$('story-local-reviewed').checked=false;}message(error.status===409?'saveConflict':'error');}else message('saveFailed');onError(error);}if(!pendingSave&&draftPreparation.proposal&&Date.parse(draftPreparation.proposal.expires_at)<=Date.now())clearDraftProposal('storyDraftExpired',true);}}
    finally{if(current(ticket,owner)){
      if(journalRevision&&!pendingSave&&draft===submittedStory&&draft.saved!==true){
        try{
          const payload=localPayload();
          if(!validLocalPayload(payload,owner))throw new Error('Invalid editable draft');
          const record=await localStore.put(owner,payload,{expectedRevision:journalRevision});
          if(current(ticket,owner)&&activeLocalRevision===journalRevision){localRecord=record;activeLocalRevision=record.revision;localStatus='localRestored';}
        }catch{if(current(ticket,owner))localError='localFailed';}
      }
      if(current(ticket,owner)){busy=false;setSelectionCount();if(draft?.saved)updateContributionRefViews(draft);}
    }}
  }
  function openAppliedDraft(candidate,referenceChapterId){
    const changed=candidate.chapters.find((section,index)=>{
      const before=draft.chapters[index];
      return section.title!==before.title||section.narration!==before.narration;
    });
    const chapterId=changed?.id??referenceChapterId;
    clearDraftProposal(null,false,false);
    draft=candidate;
    appliedDraft={id:candidate.id,revision:candidate.revision};
    dirty=true;
    downloaded=false;
    readerFromShelf=false;
    stopPlaying();
    stopNarration();
    $('story-reader').close();
    renderEditor();
    message('');
    const editor=$('story-workspace');
    if(!editor.open)editor.showModal();
    focusEditorChapter(chapterId);
  }
  function focusEditorChapter(chapterId){
    const editor=$('story-workspace');
    const cards=[...$('story-chapter-editor').querySelectorAll('.story-chapter-card')];
    const targetIndex=cards.findIndex(card=>card.dataset.chapterId===chapterId);
    const card=cards[targetIndex];
    if(card){
      card.tabIndex=-1;
      card.setAttribute('aria-label',text('editedChapter')(targetIndex+1,draft.chapters[targetIndex].title));
      card.setAttribute('aria-describedby','story-approval-status');
    }
    const target=card??$('story-workspace-title');
    target.focus({preventScroll:true});
    const heading=editor.querySelector('.story-workspace-heading');
    const scrollPadding=editor.style.scrollPaddingTop;
    editor.style.scrollPaddingTop=`calc(${heading.offsetHeight}px + .75rem)`;
    target.scrollIntoView({block:'start',inline:'nearest'});
    editor.style.scrollPaddingTop=scrollPadding;
    // WebKit can leave the focused chapter under the sticky header.
    requestAnimationFrame(()=>{
      if(document.activeElement===target&&editor.open)
        editor.scrollTop+=Math.min(0,target.getBoundingClientRect().top-heading.getBoundingClientRect().bottom-12);
    });
  }
  async function acceptProposal(proposal,review=null){
    if(!draft?.saved||!draft.can_edit||busy||pendingSave||scope().locked||
       proposal.story_id!==draft.id||proposal.revision!==draft.revision||!uuidOK(proposal.job_id)||
       (review&&(proposal.auto_refinement!==true||!review.current()))||!canDiscard())return;
    const owner={...scope()},ticket=generation;
    try{
      const job=await savedRequest('/memory-community/v1/jobs/'+proposal.job_id);
      if(!current(ticket,owner)||!$('story-reader').open||job.state!=='ready'||job.base_revision!==draft.revision||
          (review&&!review.current()))return;
      const result=job.kind==='chat'?job.result?.proposal:job.result;
      if(!result||result.version!==1||result.needs_review!==true||!Array.isArray(result.chapters)||result.chapters.length!==draft.chapters.length)return;
      const candidate=structuredClone(draft),warnings=new Map(),knownRefs=refsFor(draft),proposedGroups=knownRefs?.available?new Map([...knownRefs.groups].map(([id,refs])=>[id,[...refs]])):null;
      let contributionReferences=false,unpersistedReferenceCount=0,referenceChapterId;
      for(const [index,section] of result.chapters.entries()){
        const before=candidate.chapters[index],refs=proposal.source_refs?.[index];
        if(section.id!==before.id||refs?.chapter_id!==section.id||JSON.stringify(refs.source_ids)!==JSON.stringify(section.source_ids)||
          proposal.chapters[index]?.narration!==section.narration||new TextEncoder().encode(section.narration).length>6000)return;
        if(review&&!review.chapters.has(section.id))continue;
        before.narration=section.narration;
        const known=new Set(candidate.items.filter(i=>before.asset_ids.includes(i.id)).flatMap(i=>i.evidence.map(e=>e.id)));
        const unpersisted=section.source_ids.filter(id=>!known.has(id)),remaining=[];
        for(const sourceId of unpersisted){
          if(proposedGroups&&contributionRefIdOK(sourceId)){
            const values=proposedGroups.get(before.id)||[];
            if(!values.includes(sourceId)&&values.length<12){values.push(sourceId);proposedGroups.set(before.id,values);continue;}
            if(values.includes(sourceId))continue;
          }
          remaining.push(sourceId);
        }
        if(remaining.length){
          unpersistedReferenceCount+=remaining.length;
          const hasContribution=remaining.some(id=>id.startsWith('contribution-'));
          contributionReferences ||= hasContribution;
          warnings.set(before.id,{count:remaining.length,hasContribution});
        }
        const userSelected=sourceReviewOptedIn?new Set(before.evidence_ids):null;
        const evidence=section.source_ids.filter(id=>known.has(id)&&(!userSelected||userSelected.has(id)));
        const groupsChanged=proposedGroups&&proposedGroups.get(before.id)?.length!==knownRefs.groups.get(before.id)?.length;
        const evidenceChanged=JSON.stringify(evidence)!==JSON.stringify(before.evidence_ids);
        if(!referenceChapterId&&(remaining.length||groupsChanged||evidenceChanged))referenceChapterId=before.id;
        before.evidence_ids=evidence;
      }
      if(proposal.auto_refinement!==true&&validText(result.title,160)&&result.title.trim())candidate.title=result.title;
      if(!validDraft(candidate,candidate.items.map(i=>i.id),owner,sourceProfileLoaded))return;
      const prompt=warnings.size?proposalSourceWarningPrompt(warnings.size,unpersistedReferenceCount,contributionReferences):
        (owner.language==='en'?'Bring this AI draft into the editor for your review? It will be saved only when you choose Save.':'将这份 AI 建议带入编辑，供你核对？只有再次点击“保存到相册库”才会保存。');
      if(!window.confirm(prompt))return;
      if(!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'})||!current(ticket,owner)||draft.id!==proposal.story_id||draft.revision!==proposal.revision||!$('story-reader').open||(review&&!review.current()))return;
      if(proposal.auto_refinement===true)skipAutoRefinementSave={storyId:candidate.id,baseRevision:candidate.revision};
      proposalReferenceWarnings=warnings;
      if(proposedGroups){refsLoadEpoch++;contributionRefs={...knownRefs,groups:proposedGroups};}
      openAppliedDraft(candidate,referenceChapterId);
    }catch(error){if(current(ticket,owner))onError(error);}
  }
  function proposalSourceWarningPrompt(chapters,refs,hasContribution) {
    if(scope().language==='en')return `This suggestion cites ${refs} source reference${refs===1?'':'s'} outside the saved references for ${chapters} chapter${chapters===1?'':'s'}. The current story format cannot keep those citations. ${hasContribution?'The original family memories remain in the separate family voices list. ':''}Continue to open the text as an unsaved draft for review?`;
    return `这份建议有 ${chapters} 章引用了 ${refs} 项不属于本章已保存参考资料的来源；当前故事格式无法保留这些引用。${hasContribution?'家人提供的原始回忆仍留在单独的「家人的声音」列表中。':''}继续后只会打开待核对草稿，不会立即保存。确定继续吗？`;
  }
  function proposalWarningNote(warning) {
    if(scope().language==='en')return `This chapter cites ${warning.count} source reference${warning.count===1?'':'s'} outside its saved frame references. Saving cannot retain those citations. ${warning.hasContribution?'The original family memory remains in the separate family voices list. ':''}Please review the chapter text.`;
    return `本章有 ${warning.count} 项来源引用不属于本章画面的已保存参考，保存时无法保留这些引用。${warning.hasContribution?'家人提供的原始回忆仍在单独的「家人的声音」列表中。':''}请核对本章文字。`;
  }
  function openBook(book){
    if(scope().locked||book?.type!=='memoir'||!uuidOK(book.id)||!Array.isArray(book.stories)||!canDiscard())return;
    if($('story-reader').open&&!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return;
    if(bookReader?.open&&!confirmReaderLeave(bookReader.querySelector('.memory-book-companion'),bookReader.__photoHouseBookTarget))return;
    stopPlaying();stopNarration();if($('story-reader').open)$('story-reader').close();
    if(bookReader){resetReaderFontScale(bookReader,bookReader.querySelector('.reader-font-presets'));bookReader.__photoHouseOpenBookStory=null;bookReader.close();bookReader.remove();}
    bookReader=node('dialog',undefined,'memory-book-reader');bookReader.id='memory-book-reader';
    const titleId='memory-book-reader-title';bookReader.setAttribute('aria-labelledby',titleId);
    let host=null;
    const mayLeave=()=>confirmReaderLeave(host,book);
    const header=node('header');header.append(node('span',scope().language==='en'?'FAMILY MEMOIR':'家庭回忆录','eyebrow'),button(text('close'),()=>{if(!readerCurrent(readingTicket)||!mayLeave())return;stopNarration();reader.close();}));
    const heading=node('h2',book.title);heading.id=titleId;
    const introduction=node('p',book.introduction,'memory-book-introduction'),introductionNarration=node('div',undefined,'memory-book-introduction-narration-host');
    const introductionSources=node('div',undefined,'memory-book-introduction-sources');
    const reader=bookReader,owner={...scope()};reader.__photoHouseBookTarget=book;let readingTicket=0,storyIndex=0,sectionIndex=0,readingStory=null,readingRefs=null,bookRefsEpoch=0,sourceHost=null,sourceStatusHost=null,sourceSection=null,planStoryOpening=false;
    const bookIdSnapshot=book.id,bookRevisionSnapshot=book.revision;
    const positionKey=JSON.stringify([owner.account,owner.library,book.id,book.revision]);
    const resume=button(owner.language==='en'?'Continue where you left off':'继续上次阅读',()=>{const position=bookPositions.get(positionKey),index=position&&book.stories.findIndex(story=>story.id===position.storyId),ticket=readingTicket,expected=()=>readerCurrent(ticket)&&resume.isConnected&&!resume.hidden&&reader.contains(resume);if(Number.isInteger(index)&&index>=0)void readBookStory(index,false,position,expected);},'memory-book-resume');
    resume.hidden=!bookPositions.has(positionKey);
    const pane=node('section',undefined,'memory-book-reading');pane.hidden=true;pane.setAttribute('aria-live','polite');
    const validReading=ticket=>reader.open&&ticket===readingTicket&&!scope().locked&&scope().account===owner.account&&scope().library===owner.library;
    reader.__photoHouseReadingContext=()=>{
      const child=book.stories[storyIndex],section=readingStory?.chapters[sectionIndex];
      if(bookReader!==reader||reader.__photoHouseBookTarget!==book||!validReading(readingTicket)||pane.hidden||!child||!section||readingStory.id!==child.id||readingStory.revision!==child.revision)return null;
      return {book_id:book.id,book_revision:String(book.revision),story_id:readingStory.id,story_revision:String(readingStory.revision),chapter_id:section.id,story_title:readingStory.title,chapter_title:section.title};
    };
    const reauthorizeBook=async ticket=>{
      const parent=await savedRequest('/memory-community/v1/books/'+book.id);if(!validReading(ticket))return false;
      if(parent.id!==book.id||parent.revision!==book.revision||!Array.isArray(parent.stories)||JSON.stringify(parent.stories.map(item=>[item.id,item.revision]))!==JSON.stringify(book.stories.map(item=>[item.id,item.revision])))throw new Error('Collection changed');
      return true;
    };
    const reauthorizeChild=async(story,ticket)=>{
      const result=await savedRequest('/memory-stories/'+story.id);if(!validReading(ticket))return false;
      const expected=result.items?.map(item=>item.id);if(result.id!==story.id||result.revision!==story.revision||!Array.isArray(expected)||!validDraft(result,expected,owner)||result.saved!==true)throw new Error('Collection story changed');return true;
    };
    let editorial=null,sourceJump=null;
    const editorialChildren=()=>book.stories.map(story=>({story_id:story.id,revision:String(story.revision)}));
    const orderedChildrenSnapshot=JSON.stringify(editorialChildren());
    const readerCurrent=ticket=>reader===bookReader&&reader.open&&reader.__photoHouseBookTarget===book&&book.id===bookIdSnapshot&&book.revision===bookRevisionSnapshot&&JSON.stringify(editorialChildren())===orderedChildrenSnapshot&&validReading(ticket);
    const fontControls=memoirFontControls(reader,()=>readerCurrent(readingTicket));
    reader.append(header,heading,fontControls,introduction,introductionNarration,introductionSources);
    const introductionContext=()=>({ticket:readingTicket,story:readingStory,storyIndex,sectionIndex});
    const validEditorial=value=>{
      const children=editorialChildren(),childMap=new Map(children.map(child=>[child.story_id,child.revision]));
      if(!value||Object.keys(value).sort().join(',')!=='children,id,introduction_source_refs,revision,state,transitions,version'||value.version!==1||value.id!==book.id||value.revision!==book.revision||!['empty','current','source_changed'].includes(value.state)||!Array.isArray(value.children)||!Array.isArray(value.introduction_source_refs)||!Array.isArray(value.transitions)||children.length>24||value.children.length!==children.length||value.children.some((child,index)=>!child||Object.keys(child).sort().join(',')!=='revision,story_id'||child.story_id!==children[index].story_id||child.revision!==children[index].revision))return false;
      if(value.state!=='current')return !value.transitions.length&&!value.introduction_source_refs.length;
      const validRefs=(refs,allowed)=>Array.isArray(refs)&&refs.length<=12&&new Set(refs.map(ref=>JSON.stringify([ref?.story_id,ref?.story_revision,ref?.chapter_id,ref?.contribution_id]))).size===refs.length&&refs.every(ref=>ref&&Object.keys(ref).sort().join(',')==='chapter_id,contribution_id,story_id,story_revision'&&allowed.has(ref.story_id)&&ref.story_revision===childMap.get(ref.story_id)&&/^chapter-(?:[1-9]|1[0-2])$/.test(ref.chapter_id)&&uuidOK(ref.contribution_id));
      if(!validRefs(value.introduction_source_refs,new Set(childMap.keys()))||value.transitions.length!==Math.max(0,children.length-1))return false;
      let total=value.introduction_source_refs.length;
      return value.transitions.every((item,index)=>{
        if(!item||Object.keys(item).sort().join(',')!=='left_story_id,right_story_id,source_refs,text'||item.left_story_id!==children[index].story_id||item.right_story_id!==children[index+1].story_id||typeof item.text!=='string'||item.text.includes('\0')||new TextEncoder().encode(item.text).length>6000||!validRefs(item.source_refs,new Set([item.left_story_id,item.right_story_id]))||Boolean(item.text.trim())!==Boolean(item.source_refs.length))return false;
        total+=item.source_refs.length;return total<=96;
      });
    };
    const appendEditorialSources=(container,refs,ticket)=>{
      if(!refs.length)return;
      const sources=node('details',undefined,'memory-book-editorial-reading-sources');
      sources.append(node('summary',owner.language==='en'?'Original memories behind this passage':'这段文字的回忆来源'));
      for(const ref of refs){const index=book.stories.findIndex(story=>story.id===ref.story_id),story=book.stories[index];if(!story)continue;
        const label=owner.language==='en'?`${story.title} · Chapter ${ref.chapter_id.slice(8)}`:`${story.title} · 第 ${ref.chapter_id.slice(8)} 章`;
        let jump; jump=button(label,()=>{const expected=()=>readerCurrent(ticket)&&sources.isConnected&&container.contains(sources)&&jump.isConnected&&sources.contains(jump);if(!expected())return;void readBookStory(index,false,{storyRevision:ref.story_revision,chapterId:ref.chapter_id,contributionId:ref.contribution_id},expected);},'memory-book-editorial-source-jump');sources.append(jump);
      }
      container.append(sources);
    };
    const loadEditorial=async ticket=>{
      editorial=null;introductionSources.replaceChildren();
      try{
        const value=await savedRequest('/memory-community/v1/books/'+book.id+'/editorial');if(!validReading(ticket))return;
        if(!validEditorial(value))throw new Error('Invalid memoir editorial');
        if(value.state==='source_changed'){introductionSources.append(node('p',owner.language==='en'?'Chapters or memory sources changed. Review the connecting passages before reading them.':'章节或回忆来源已变化，请重新整理故事之间的衔接。','memory-book-editorial-reading-status'));return;}
        if(value.state==='current'){editorial=value;appendEditorialSources(introductionSources,value.introduction_source_refs,ticket);}
      }catch(error){if(!validReading(ticket)||error?.name==='AbortError')return;if(error?.status===404||error?.status===503)return;
        introductionSources.append(node('p',owner.language==='en'?'Connecting passages are temporarily unavailable.':'故事衔接文字暂时无法载入。','memory-book-editorial-reading-status'));
        if(error?.status===401||error?.status===403)throw error;
      }
    };
    const sourceStateCurrent=(ticket,story,state)=>validReading(ticket)&&readingStory===story&&readingRefs===state&&state.bookId===book.id&&state.bookRevision===book.revision&&state.storyId===story.id&&state.storyRevision===story.revision&&state.ticket===ticket;
    const renderBookSources=()=>{
      const section=readingStory?.chapters[sectionIndex];if(!section||!sourceHost?.isConnected||sourceSection!==section)return;
      const ticket=readingTicket,story=readingStory,state=readingRefs;
      const keepStatusFocus=Boolean(sourceStatusHost?.contains(document.activeElement));
      if(sourceStatusHost){
        const note=node('p',undefined,'memory-book-source-status-note');note.setAttribute('role','status');
        if(state?.loading)note.textContent=text('bookRefsLoading');
        else if(!state?.available)note.textContent=text('bookRefsUnavailable');
        else {
          const contributionIds=state.groups.get(section.id)||[];
          note.textContent=contributionIds.length?text('bookRefsAvailable')(contributionIds.length):text('bookRefsAvailableNone');
        }
        const statusContents=[note];
        if(state&&!state.loading&&!state.available){
          const retry=button(text('bookRefsRetry'),()=>{
            if(!sourceStateCurrent(ticket,story,state)||state.loading)return;
            state.groups=null;state.available=false;state.loading=true;
            renderBookSources();void loadBookRefs(story,ticket);
          },'memory-book-source-retry');
          retry.style.minHeight='44px';retry.style.maxWidth='100%';retry.style.whiteSpace='normal';
          statusContents.push(retry);
        }
        sourceStatusHost.replaceChildren(...statusContents);
        if(keepStatusFocus)sourceStatusHost.focus({preventScroll:true});
      }
      const active=sourceHost.contains(document.activeElement)?document.activeElement:null,keepOpen=sourceHost.querySelector('.story-reader-sources')?.open===true,focusId=active?.closest?.('[data-contribution-id]')?.dataset.contributionId,focusSummary=active?.matches?.('.story-reader-sources > summary')===true;
      sourceHost.replaceChildren();const context={mode:'memoir',refs:state,isSectionCurrent:(selectedStory,selectedSection)=>sourceStateCurrent(ticket,selectedStory,state)&&selectedStory===story&&readingStory.chapters[sectionIndex]===selectedSection&&sourceHost?.isConnected&&sourceSection===selectedSection,isCurrent:(row,selectedStory,selectedSection,id)=>sourceStateCurrent(ticket,selectedStory,state)&&selectedStory===story&&readingStory.chapters[sectionIndex]===selectedSection&&row.isConnected&&row.dataset.contributionId===id&&row.closest('.story-reader-sources')&&state?.available===true&&state.groups.get(selectedSection.id)?.includes(`contribution-${id}`),reauthorize:async()=>{if(!story||!state||!sourceStateCurrent(ticket,story,state))return false;if(!await reauthorizeBook(ticket)||!sourceStateCurrent(ticket,story,state))return false;return await reauthorizeChild(story,ticket)&&sourceStateCurrent(ticket,story,state);}};
      appendChapterSources(sourceHost,readingStory,section,context);
      const next=sourceHost.querySelector('.story-reader-sources');if(keepOpen&&next)next.open=true;
      if(active?.isConnected)return;
      if(focusSummary)next?.querySelector('summary')?.focus({preventScroll:true});
      else if(focusId)sourceHost.querySelector(`[data-contribution-id="${focusId}"] button`)?.focus({preventScroll:true});
    };
    const loadBookRefs=async(story,ticket)=>{
      const state=readingRefs,epoch=++bookRefsEpoch,isCurrent=()=>sourceStateCurrent(ticket,story,state)&&epoch===bookRefsEpoch;
      try{
        if(!await reauthorizeBook(ticket)||!isCurrent()||!await reauthorizeChild(story,ticket)||!isCurrent())return;
        const result=await savedRequest(`/memory-stories/${story.id}/contribution-refs?revision=${encodeURIComponent(story.revision)}`);if(!isCurrent())return;
        const groups=validContributionRefs(result,story,owner);if(!groups)throw new Error('Invalid memoir story source references');state.groups=groups;state.available=true;state.loading=false;renderBookSources();
        if(sourceJump&&sourceJump.storyRevision===story.revision&&sourceJump.chapterId===story.chapters[sectionIndex]?.id&&groups.get(sourceJump.chapterId)?.includes(`contribution-${sourceJump.contributionId}`)){
          const details=sourceHost?.querySelector('.story-reader-sources'),row=sourceHost?.querySelector(`[data-contribution-id="${sourceJump.contributionId}"]`);if(details)details.open=true;row?.querySelector('button')?.focus({preventScroll:true});sourceJump=null;
        }
      }catch(error){if(!isCurrent())return;state.groups=null;state.available=false;state.loading=false;renderBookSources();if(error?.status===401||error?.status===403)onError(error);}
    };
    const displaySection=()=>{
      if(!readingStory||!validReading(readingTicket))return;
      sourceHost=null;sourceSection=null;
      pane.replaceChildren();pane.hidden=false;const section=readingStory.chapters[sectionIndex];
      bookPositions.delete(positionKey);bookPositions.set(positionKey,{storyId:readingStory.id,storyRevision:readingStory.revision,chapterId:section.id});
      while(bookPositions.size>12)bookPositions.delete(bookPositions.keys().next().value);
      resume.hidden=true;
      if(sectionIndex===0&&storyIndex>0&&editorial){
        const transition=editorial.transitions[storyIndex-1];if(transition?.text.trim()){
          const passage=node('section',undefined,'memory-book-editorial-reading-transition');
          passage.append(node('p',owner.language==='en'?'BETWEEN STORIES':'故事之间','eyebrow'),node('p',transition.text,'memory-book-reading-prose'));
          appendEditorialSources(passage,transition.source_refs,readingTicket);pane.append(passage);
        }
      }
      const chapterHeading=node('h4',section.title);chapterHeading.tabIndex=-1;
      pane.append(node('p',`${owner.language==='en'?'Story':'故事'} ${storyIndex+1} / ${book.stories.length} · ${text('chapters')} ${sectionIndex+1} / ${readingStory.chapters.length}`,'eyebrow'),node('h3',readingStory.title),chapterHeading);
      sourceStatusHost=node('section',undefined,'memory-book-source-status');sourceStatusHost.tabIndex=-1;sourceStatusHost.setAttribute('aria-label',owner.language==='en'?'Chapter source status':'本章来源状态');pane.append(sourceStatusHost);
      const sectionTicket=readingTicket,renderedStory=readingStory,renderedStoryIndex=storyIndex,renderedSectionIndex=sectionIndex,frames=node('div',undefined,'memory-book-reading-frames');
      if(section.asset_ids.length===2)frames.classList.add('memory-book-reading-frames-two');
      pane.append(frames);
      for(const [mediaIndex,id] of section.asset_ids.entries()){
        const media=renderedStory.items.find(item=>item.id===id),kind=media.kind==='video'?'video':'photo',kindLabel=text(media.kind==='video'?'choiceVideo':'photo');
        const ordinal=owner.language==='en'?`${kind==='video'?'Video':'Photo'} ${mediaIndex+1} of ${section.asset_ids.length}`:`${kindLabel} ${mediaIndex+1} / ${section.asset_ids.length}`;
        const open=button('',()=>{if(!mediaStillCurrent()||!mayLeave()||!mediaStillCurrent())return;stopNarration();reader.close();openAsset(media);},'memory-book-media');
        const mediaStillCurrent=()=>Boolean(open.isConnected&&pane.contains(open)&&open.closest('.memory-book-reading')===pane&&readerCurrent(sectionTicket)&&readingTicket===sectionTicket&&readingStory===renderedStory&&storyIndex===renderedStoryIndex&&sectionIndex===renderedSectionIndex&&renderedStory.chapters[renderedSectionIndex]===section&&section.asset_ids[mediaIndex]===id);
        open.setAttribute('aria-label',owner.language==='en'?`Open ${ordinal.toLowerCase()}`:`打开${ordinal}`);
        const item=node('figure');item.append(open,node('figcaption',`${ordinal} · ${dateLabel(media)}`));frames.append(item);
        mountPreviewRetry({visual:open,retryHost:item,id,alt:ordinal,isCurrent:mediaStillCurrent,focusTarget:()=>open,classes:{status:'memory-book-preview-status',retry:'quiet memory-book-preview-retry',fallback:'memory-book-preview-fallback'}});
      }
      pane.append(node('p',section.narration,'memory-book-reading-prose'));
      sourceHost=node('div',undefined,'memory-book-source-host');sourceSection=section;pane.append(sourceHost);renderBookSources();
      const narrationStory=readingStory,narrationStoryIndex=storyIndex,narrationSectionIndex=sectionIndex;
      const chaptersSnapshot=JSON.stringify(narrationStory.chapters.map(chapter=>[chapter.id,chapter.asset_ids,chapter.title,chapter.narration]));
      const hasFollowingChapter=Boolean(narrationStory.chapters[narrationSectionIndex+1]);
      const continuation=hasFollowingChapter?button(narrationCopy('continueNext',owner.language),()=>{},'quiet memory-book-continue-narration'):null;
      if(continuation){continuation.style.minHeight='44px';continuation.style.maxWidth='100%';continuation.style.whiteSpace='normal';continuation.style.overflowWrap='anywhere';continuation.hidden=true;}
      let completedNarration=null,narration=null;
      const continuationCurrent=()=>Boolean(continuation?.isConnected&&!continuation.hidden&&bookReader===reader&&reader.open&&reader.__photoHouseBookTarget===book&&book.id===bookIdSnapshot&&book.revision===bookRevisionSnapshot&&validReading(sectionTicket)&&JSON.stringify(editorialChildren())===orderedChildrenSnapshot&&storyIndex===narrationStoryIndex&&sectionIndex===narrationSectionIndex&&readingStory===narrationStory&&narrationStory.id===book.stories[narrationStoryIndex]?.id&&narrationStory.revision===book.stories[narrationStoryIndex]?.revision&&narrationStory.chapters[narrationSectionIndex]===section&&JSON.stringify(narrationStory.chapters.map(chapter=>[chapter.id,chapter.asset_ids,chapter.title,chapter.narration]))===chaptersSnapshot&&narrationStory.chapters[narrationSectionIndex+1]&&completedNarration===narrationState&&completedNarration?.active===false&&completedNarration?.control===narration?.wrap&&completedNarration?.valid());
      narration=mountNarration(pane,section.title,section.narration,readingStory.language,()=>validReading(sectionTicket)&&readingStory?.id===book.stories[storyIndex]?.id&&readingStory?.chapters[sectionIndex]===section,{
        onStart:()=>{completedNarration=null;if(continuation)continuation.hidden=true;},
        onComplete:state=>{if(continuation?.isConnected&&state===narrationState&&state.valid()&&book.id===bookIdSnapshot&&book.revision===bookRevisionSnapshot&&storyIndex===narrationStoryIndex&&sectionIndex===narrationSectionIndex&&readingStory===narrationStory&&narrationStory.chapters[narrationSectionIndex]===section&&narrationStory.chapters[narrationSectionIndex+1]&&JSON.stringify(editorialChildren())===orderedChildrenSnapshot&&JSON.stringify(narrationStory.chapters.map(chapter=>[chapter.id,chapter.asset_ids,chapter.title,chapter.narration]))===chaptersSnapshot){completedNarration=state;continuation.hidden=false;}},
        onStop:state=>{if(completedNarration===state)completedNarration=null;if(continuation)continuation.hidden=true;}
      });
      continuation?.addEventListener('click',()=>{
        if(!continuationCurrent())return;
        try{if(dictation||community?.isCapturing?.()){const status=narration.wrap.querySelector('.story-narration-status');if(status)status.textContent=narrationCopy('recording',scope().language);return;}}catch{return;}
        continuation.hidden=true;completedNarration=null;sectionIndex=narrationSectionIndex+1;const nextNarration=displaySection();nextNarration?.start();
      });
      if(continuation)pane.append(continuation);
      const detailsStatus=node('p',undefined,'memory-book-story-status');detailsStatus.setAttribute('role','status');
      const details=button(owner.language==='en'?'Open this story and family memories':'打开故事与家人回忆',async()=>{
        if(!readingStory||busy||!validReading(readingTicket))return;
        const id=readingStory.id,ticket=readingTicket;details.disabled=true;
        try{if(!await reauthorizeBook(ticket)||!validReading(ticket))return;if(!mayLeave()||!validReading(ticket))return;readingTicket++;reader.close();void reopen(id);}
        catch(error){if(validReading(ticket)){detailsStatus.textContent=text('savedUnavailable');onError(error);}}
        finally{if(validReading(ticket))details.disabled=false;}
      },'memory-book-story-details');pane.append(details,detailsStatus);
      const controls=node('nav',undefined,'memory-book-reading-controls');controls.setAttribute('aria-label',owner.language==='en'?'Read across the collection':'连续阅读回忆集');
      const navigationCurrent=()=>Boolean(controls.isConnected&&controls.parentElement===pane&&!pane.hidden&&pane.contains(controls)&&readerCurrent(sectionTicket)&&readingTicket===sectionTicket&&readingStory===narrationStory&&storyIndex===narrationStoryIndex&&sectionIndex===narrationSectionIndex&&narrationStory.chapters[narrationSectionIndex]===section&&JSON.stringify(narrationStory.chapters.map(chapter=>[chapter.id,chapter.asset_ids,chapter.title,chapter.narration]))===chaptersSnapshot);
      const previousCrossesStory=sectionIndex===0&&storyIndex>0,nextCrossesStory=sectionIndex===readingStory.chapters.length-1&&storyIndex<book.stories.length-1;
      const previous=button(previousCrossesStory?(owner.language==='en'?'Previous story':'上一则故事'):text('previous'),()=>{if(!navigationCurrent())return;if(sectionIndex>0){stopNarration();sectionIndex--;displaySection();}else if(storyIndex>0)void readBookStory(storyIndex-1,true,null,navigationCurrent);});previous.disabled=sectionIndex===0&&storyIndex===0;
      const next=button(nextCrossesStory?(owner.language==='en'?'Next story':'下一则故事'):text('next'),()=>{if(!navigationCurrent())return;if(sectionIndex<readingStory.chapters.length-1){stopNarration();sectionIndex++;displaySection();}else if(storyIndex<book.stories.length-1)void readBookStory(storyIndex+1,false,null,navigationCurrent);});next.disabled=sectionIndex===readingStory.chapters.length-1&&storyIndex===book.stories.length-1;
      const back=button(owner.language==='en'?'Back to contents':'返回目录',()=>backToContents(navigationCurrent));controls.append(previous,next,back);pane.append(controls);
      // Explicit reading/navigation replaces its own controls. Move focus to
      // the newly loaded chapter instead of leaving it on a detached button.
      chapterHeading.focus({preventScroll:true});pane.style.scrollMarginTop=`${header.getBoundingClientRect().height+16}px`;pane.scrollIntoView({block:'start'});
      return narration;
    };
    const readBookStory=async(index,last=false,position=null,expectedCurrent=null)=>{
      if(index<0||index>=book.stories.length||!readerCurrent(readingTicket)||expectedCurrent&&!expectedCurrent())return false;stopNarration();const ticket=++readingTicket;readingStory=null;pane.hidden=false;toc.hidden=true;resume.hidden=true;pane.replaceChildren(node('p',text('savedLoading'),'memory-book-reading-status'));
      try{
        // Recheck the parent before every child read; a stale book may no longer
        // authorize that story or keep the same order. Never use cached prose.
        if(!await reauthorizeBook(ticket))return false;
        await loadEditorial(ticket);if(!validReading(ticket))return false;
        // Editorial context can take another request. Recheck the parent at the
        // child-read boundary so an intervening revision cannot authorize stale prose.
        if(!await reauthorizeBook(ticket)||!validReading(ticket))return false;
        const result=await savedRequest('/memory-stories/'+book.stories[index].id);if(!validReading(ticket))return false;
        const expected=result.items?.map(item=>item.id);if(!Array.isArray(expected)||result.id!==book.stories[index].id||result.revision!==book.stories[index].revision||!validDraft(result,expected,owner)||result.saved!==true)throw new Error('Invalid collection story');
        readingStory=result;storyIndex=index;bookRefsEpoch++;readingRefs={bookId:book.id,bookRevision:book.revision,storyId:result.id,storyRevision:result.revision,ticket,groups:null,available:false,loading:true};const resumed=position?.storyRevision===result.revision?result.chapters.findIndex(section=>section.id===position.chapterId):-1;sourceJump=resumed>=0&&uuidOK(position?.contributionId)?position:null;sectionIndex=resumed>=0?resumed:last?result.chapters.length-1:0;displaySection();void loadBookRefs(result,ticket);return true;
      }catch(error){if(validReading(ticket)){editorial=null;introductionSources.replaceChildren();pane.replaceChildren();const failure=node('div',undefined,'memory-book-reading-error'),retry=button(owner.language==='en'?'Retry this story':'重试此故事',()=>{},'memory-book-retry-story'),reopen=button(owner.language==='en'?'Reopen this memoir':'重新打开回忆录',async()=>{if(!errorCurrent())return;try{const fresh=await savedRequest('/memory-community/v1/books/'+book.id);if(errorCurrent()&&mayLeave())openBook(fresh);}catch(next){if(errorCurrent())onError(next);}},'memory-book-reopen'),back=button(owner.language==='en'?'Back to contents':'返回目录',()=>backToContents(errorCurrent));failure.append(node('p',text('savedUnavailable'),'memory-book-reading-status'),retry,reopen,back);pane.append(failure);const errorCurrent=()=>readerCurrent(ticket)&&readingTicket===ticket&&failure.isConnected&&pane.contains(failure);retry.addEventListener('click',()=>{if(errorCurrent())void readBookStory(index,last,position,errorCurrent);});onError(error);}return false;}
    };
    const openBookStoryFromPlan=async context=>{
      if(!context||Object.keys(context).sort().join(',')!=='book_id,book_revision,story_id,story_revision'||!uuidOK(context.book_id)||!uuidOK(context.story_id)||typeof context.book_revision!=='string'||typeof context.story_revision!=='string')return false;
      if(!reader.open||bookReader!==reader||reader.__photoHouseBookTarget!==book||scope().locked||scope().account!==owner.account||scope().library!==owner.library||context.book_id!==book.id||context.book_revision!==String(book.revision))return false;
      const index=book.stories.findIndex(story=>story.id===context.story_id&&String(story.revision)===context.story_revision);
      if(index<0||planStoryOpening)return false;
      planStoryOpening=true;
      try{return await readBookStory(index)===true;}
      finally{if(reader===bookReader)planStoryOpening=false;}
    };
    reader.__photoHouseOpenBookStory=openBookStoryFromPlan;
    function backToContents(expectedCurrent=null){if(!readerCurrent(readingTicket)||expectedCurrent&&!expectedCurrent())return;stopNarration();readingTicket++;bookRefsEpoch++;readingStory=null;readingRefs=null;sourceHost=null;sourceSection=null;sourceJump=null;pane.hidden=true;toc.hidden=false;resume.hidden=!bookPositions.has(positionKey);toc.querySelector('button')?.focus();void loadEditorial(readingTicket).catch(onError);}
    const toc=node('ol',undefined,'memory-book-toc');
    for(const [index,story] of book.stories.entries()){const item=node('li');let open;open=button(story.title,()=>{const ticket=readingTicket,expected=()=>readerCurrent(ticket)&&toc.isConnected&&!toc.hidden&&reader.contains(toc)&&open.isConnected&&item.isConnected&&item.parentElement===toc;void readBookStory(index,false,null,expected);});
      if(idOK(story.cover_asset_id)){const img=node('img');img.src=mediaURL(story.cover_asset_id,'thumbnail');img.alt='';img.loading='lazy';open.prepend(img);}item.append(open);toc.append(item);}
    host=node('section',undefined,'memory-book-companion');reader.addEventListener('close',()=>{resetReaderFontScale(reader,fontControls);reader.__photoHouseOpenBookStory=null;reader.__photoHouseReadingContext=null;if(reader===bookReader)stopNarration();readingTicket++;bookRefsEpoch++;readingStory=null;readingRefs=null;sourceHost=null;sourceSection=null;pane.replaceChildren();community?.detach(host);});reader.addEventListener('cancel',event=>{if(reader!==bookReader||!readerCurrent(readingTicket))return;if(!mayLeave()){event.preventDefault();return;}stopNarration();});reader.append(resume,toc,pane,host);document.body.append(reader);readerMountEpoch++;reader.showModal();
    mountMemoirIntroductionNarration(introductionNarration,reader,book,owner,introductionContext,readerCurrent);
    if(community)void community.attach(host,book);
    void loadEditorial(readingTicket).catch(onError);
    return reader.open===true;
  }
  function confirmReaderLeave(container,expectedTarget=null){
    if(typeof community?.confirmLeave!=='function')return true;
    if(!container||container.hidden||!container.querySelector('.memory-community'))return true;
    const before=scope(),owner=JSON.stringify([before?.account,before?.library]),reader=container?.closest?.('dialog'),expected=expectedTarget&&JSON.stringify([expectedTarget.type,expectedTarget.id,expectedTarget.revision]);
    if(!community.confirmLeave(container,expectedTarget))return false;
    const after=scope();
    return owner===JSON.stringify([after?.account,after?.library])&&!after?.locked&&(!reader||reader.open)&&(!expectedTarget||JSON.stringify([expectedTarget.type,expectedTarget.id,expectedTarget.revision])===expected);
  }
  async function openBookStory(context){
    if(!context||Object.keys(context).sort().join(',')!=='book_id,book_revision,story_id,story_revision')return false;
    const reader=bookReader,handler=reader?.__photoHouseOpenBookStory;
    if(!reader?.open||typeof handler!=='function')return false;
    try{return await handler(context)===true;}catch{return false;}
  }
  function stopPlaying(){if(playTimer)clearInterval(playTimer);playTimer=null;playing=false;$('story-reader').dataset.playing='false';$('story-reader-play').textContent=text('playStory');$('story-reader-play').setAttribute('aria-pressed','false');}
  function togglePlaying(){if(playing){stopPlaying();return;}if(!draft||scope().locked)return;stopNarration();playing=true;$('story-reader').dataset.playing='true';$('story-reader-play').textContent=text('pauseStory');$('story-reader-play').setAttribute('aria-pressed','true');playTimer=setInterval(()=>{if(scope().locked||document.hidden||!$('story-reader').open){stopPlaying();return;}const c=draft.chapters[chapter];if(frame<c.asset_ids.length-1)frame++;else if(chapter<draft.chapters.length-1){chapter++;frame=0;}else{stopPlaying();return;}renderReader();},7000);}
  $('saved-memory-refresh').addEventListener('click',()=>{void loadShelf();});$('saved-memory-more').addEventListener('click',()=>{void loadShelf(true);});
  shelfSearchForm?.addEventListener('submit',event=>{
    event.preventDefault();
    if(!titleSearchAvailable)return;
    shelfSearchInput.value=shelfSearchInput.value.trim();
    if(shelfSearchInput.value===shelfQuery){
      syncShelfSearch();
      if(shelfQuery)void loadShelf();
      return;
    }
    setShelfFilters(shelfTheme,shelfSearchInput.value);
  });
  shelfSearchInput?.addEventListener('input',syncShelfSearch);
  shelfSearchClear?.addEventListener('click',()=>{
    shelfSearchInput.value='';
    setShelfFilters(shelfTheme,'');
    syncShelfSearch();
    shelfSearchInput.focus();
  });
  $('story-save-memory').addEventListener('click',()=>{void saveMemory();});$('story-reload-memory').addEventListener('click',()=>{if(draft?.id)void reopen(draft.id);});
  $('story-reader-play').addEventListener('click',togglePlaying);$('story-reader').addEventListener('close',()=>{stopAutoRefinementPolling();resetReaderFontScale($('story-reader'),$('story-reader-font-presets'));stopPlaying();stopNarration();community?.detach($('story-reader-community'));if(readerFromShelf&&!$('story-workspace').open){contributionRefs=null;refsLoadEpoch++;}});$('story-reader').addEventListener('cancel',event=>{if(!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'})){event.preventDefault();return;}stopNarration();});document.addEventListener('visibilitychange',()=>{if(document.hidden){cloudReview=null;renderCloudPanels();stopAutoRefinementPolling();cancelDictation();stopPlaying();stopNarration();}});window.addEventListener('pagehide',()=>{cloudReview=null;renderCloudPanels();stopAutoRefinementPolling();cancelDictation();stopNarration();});window.addEventListener('photohouse-memory-audio-start',stopNarration);document.getElementById('view-play')?.addEventListener('click',stopNarration);
  const storyReaderFontControls=$('story-reader-font-presets');
  if(storyReaderFontControls)for(const control of storyReaderFontControls.querySelectorAll('[data-reader-font-scale]'))control.addEventListener('click',()=>{if(!$('story-reader').open||!draft||scope().locked||!draft.chapters[chapter])return;syncReaderFontScale($('story-reader'),storyReaderFontControls,Number(control.dataset.readerFontScale));});
  $('story-reader-contribute').addEventListener('click',()=>{if(!draft||scope().locked||!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'}))return;const item=draft.items.find(i=>i.id===draft.chapters[chapter].asset_ids[frame]);stopPlaying();stopNarration();$('story-reader').close();$('story-workspace').close();openAsset(item);});
  $('story-reader-related').addEventListener('click',()=>{if(!draft||scope().locked||!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'}))return;stopPlaying();stopNarration();$('story-reader').close();$('story-workspace').close();openAssistant(draft.title);});
  $('story-workspace').addEventListener('close',clearRelated);
  $('story-related').hidden=!relatedRequest;
  $('story-related-find').addEventListener('click',()=>{void findRelated();});
  $('story-related-more').addEventListener('click',()=>{void findRelated(true);});
  $('story-selection-previous').addEventListener('click',()=>{if(!frozen()&&!sourceRefreshPending&&selectionPage>0){selectionPage--;renderSelection();}});
  $('story-selection-next').addEventListener('click',()=>{if(!frozen()&&!sourceRefreshPending&&(selectionPage+1)*8<items.length){selectionPage++;renderSelection();}});
  $('story-selection-clear').addEventListener('click',()=>replaceSelection([]));
  $('story-selection-first').addEventListener('click',()=>replaceSelection(items.slice(0,STORY_FRAME_LIMIT).map(item=>item.id)));
  $('story-workspace-form').addEventListener('submit',event=>{event.preventDefault();if(guide)void advanceGuide();else void build();});
  $('story-workspace-title').addEventListener('input',()=>{invalidateDraftReview();invalidateTitles();if(draft){draft.title=$('story-workspace-title').value;dirty=true;downloaded=false;syncLocalControls();}});
  $('story-workspace').addEventListener('compositionstart',()=>{titleComposing=true;invalidateTitles();setSelectionCount();});
  $('story-workspace').addEventListener('compositionend',()=>{titleComposing=false;invalidateTitles();setSelectionCount();});
  // Choosing a theme before the first outline keeps the optional Jude direction.
  $('story-workspace-theme').addEventListener('change',()=>{if(frozen()||sourceRefreshPending){if(draft)$('story-workspace-theme').value=draft.theme;return;}if(!canDiscard()){$('story-workspace-theme').value=draft.theme;return;}if(draft||draftPreparation.pending||draftPreparation.proposal)void cancelStoryPreparation();clearDraftProposal(null,true,false);invalidateTitles();titleView=null;draft=null;contributionRefs=null;refsLoadEpoch++;dirty=false;downloaded=false;$('story-chapter-editor').replaceChildren();$('story-draft-actions').hidden=true;message('');if(guideCurrent()){guide.step='frames';syncGuide();focusGuide();}});
  $('story-preview').addEventListener('click',read);$('story-export').addEventListener('click',exportDraft);
  $('story-reader-previous').addEventListener('click',event=>selectReaderChapter(chapter-1,event.currentTarget));
  $('story-reader-next').addEventListener('click',event=>selectReaderChapter(chapter+1,event.currentTarget));
  $('story-reader-close').addEventListener('click',()=>{if(!confirmReaderLeave($('story-reader-community'),draft&&{...draft,type:'story'}))return;stopNarration();$('story-reader').close();});
  $('story-reader-edit').addEventListener('click',()=>{if(!readerFromShelf||!draft?.saved||!draft.can_edit||scope().locked||!$('story-reader').open||!confirmReaderLeave($('story-reader-community'),{...draft,type:'story'}))return;readerFromShelf=false;stopPlaying();stopNarration();$('story-reader').close();renderEditor();if(!$('story-workspace').open)$('story-workspace').showModal();if(autoRefinementActive())scheduleAutoRefinementPoll();});
  $('story-workspace-close').addEventListener('click',()=>$('story-workspace').close());
  $('story-find-more-frames')?.addEventListener('click',findMoreFrames);
  $('story-undo-frames')?.addEventListener('click',undoFrameEdit);
  for(const id of ['story-related-media','story-related-chapter'])$(id)?.addEventListener('change',()=>{
    if(frozen()||sourceRefreshPending||relatedView?.adding||!relatedView)return;
    clearRelated();void findRelated();
  });
  $('story-workspace').addEventListener('input',()=>{if(lastFrameEdit)syncFrameSearch();});
  $('story-workspace').addEventListener('close',()=>{if(!$('story-workspace').open)draftDirectionCandidate=null;lastFrameEdit=null;stopAutoRefinementPolling();cancelDictation();invalidateTitles();if(!pendingSave&&(draftPreparation.pending||draftPreparation.proposal))void cancelStoryPreparation();if(sourceRefreshPending){sourceRefreshEpoch++;sourceRefreshPending=false;message('sourceRefreshFailed');setSelectionCount();}if(!pendingSave&&!readerFromShelf){contributionRefs=null;refsLoadEpoch++;}});
  const dictationObserver=new MutationObserver(()=>{if(dictation&&!dictationBound(dictation))cancelDictation();});dictationObserver.observe($('story-chapter-editor'),{childList:true,subtree:true});
  $('story-reader').addEventListener('keydown',event=>{
    if(!draft||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!['ArrowRight','ArrowLeft'].includes(event.key))return;
    if(event.target?.closest?.('#story-reader-community,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="tablist"],[role="tab"]'))return;
    const fromFrames=Boolean(event.target?.closest?.('#story-reader-frames')),fromChapters=Boolean(event.target?.closest?.('#story-reader-chapters'));
    const beforeChapter=chapter,beforeFrame=frame;
    if(event.key==='ArrowRight'){if(frame<draft.chapters[chapter].asset_ids.length-1)frame++;else if(chapter<draft.chapters.length-1){chapter++;frame=0;}}
    else if(frame>0)frame--;else if(chapter>0){chapter--;frame=draft.chapters[chapter].asset_ids.length-1;}
    if(chapter===beforeChapter&&frame===beforeFrame)return;
    stopPlaying();stopNarration();renderReader(true);event.preventDefault();
    if(fromFrames)$('story-reader-frames').children[frame]?.focus({preventScroll:true});
    else if(fromChapters){
      const control=$('story-reader-chapters').children[chapter];
      if(chapter!==beforeChapter)focusChapterChoice(control);
      else control?.focus({preventScroll:true});
    }
  });
  $('memory-guide').addEventListener('click',startGuide);
  $('story-guide-next').addEventListener('click',()=>{void advanceGuide();});
  $('story-guide-back').addEventListener('click',()=>{if(!guideCurrent()||!$('story-workspace').open||frozen()||sourceRefreshPending||!dictationGuard()||titleComposing)return;guide.step=guide.step==='review'?'words':'frames';syncGuide();focusGuide();});
  $('story-guide-advanced').addEventListener('click',()=>{if(!guideCurrent()||!$('story-workspace').open||frozen()||sourceRefreshPending||!dictationGuard()||titleComposing)return;endGuide();setSelectionCount();$('story-workspace-title').focus();});
  $('memory-create').addEventListener('click',()=>open());$('memory-assistant').addEventListener('click',openAssistant);
  translate();
  return {clear,open,translate,reopen,openBook,openBookStory,acceptProposal,validateAssistantSavedMemory,acceptAssistantSavedMemory,canLeave(){if(!canDiscardDraft())return false;cancelDictation();return true;},mountReplySpeech,
    setItems(value){if(dictation){dictation.status.textContent=text('dictationNeedResolve');return;}if(shelfBinding!==JSON.stringify([scope().account,scope().library]))void loadShelf();galleryItems=value.filter(i=>idOK(i.id)&&['image','video'].includes(i.kind)).slice(0,STORY_FRAME_LIMIT);const first=galleryItems[0];$('memory-home').hidden=!first;for(const b of $('memory-themes').querySelectorAll('button'))b.disabled=!first;if(first){const image=$('memory-home-image');image.onerror=()=>{image.onerror=null;image.src=mediaURL(first.id,'thumbnail');};image.src=mediaURL(first.id,first.kind==='video'?'thumbnail': 'preview');image.alt='';}},
    fromUploads(frames){
      if(!guideEntryReady()||busy||pendingSave||localBusy||localRecord?.payload.pending||
         !Array.isArray(frames)||!frames.length||frames.length>STORY_FRAME_LIMIT)return false;
      return open(frames,'everyday',true);
    },
    fromResults(value,directionCandidate,theme){
      if(theme!==undefined&&!themes.includes(theme))return false;
      const opened=open(value,theme||'everyday',false,directionCandidate);
      if(opened&&theme)void build(true);
      return opened;
    },
    fromMemoryGroup(assets,theme){return open(assets,theme);}};
};
