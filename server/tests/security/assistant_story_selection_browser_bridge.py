"""Synthetic assistant bridge for mixed-media selections and story saves."""
import os
import runpy
import sqlite3
import sys
from dataclasses import replace
from contextlib import closing, ExitStack
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests/security'))
from test_library_reads import LibraryReadTests

original_set_up = LibraryReadTests.setUp
voice_search_fixture = os.environ.get('PH_JOIN_VOICE_SEARCH') == '1'
resident = os.environ.get('PH_JUDE_QWEN_MEMORY') == '1'
if resident and not (voice_search_fixture and os.environ.get('PH_JUDE_MEMORY') == '1'
                     and os.environ.get('PH_JUDE_RECALL') == '1'):
    raise ValueError('Resident models require the generated Jude conversation journey')


# A separate month keeps these clips out of the January date-correction journey.
extra_clips = [(3101, '2026-02-06', 17.0), (3102, '2026-02-09', 103.0),
               (3103, '2026-03-10', 12.0), (3104, '2026-03-12', None)
               ] if any(os.environ.get(k) == '1' for k in ('PH_DIALOG_RESUME', 'PH_JUDE_MEMORY')) else []
if os.environ.get('PH_PLACE_RETURN') == '1':
    extra_clips.extend(((3105, '2025-01-20', 36.0), (3106, '2025-11-20', 42.0)))


def set_up_story_selection(self):
    original_set_up(self)
    # This is the disposable migrated database created by setUp().
    with closing(sqlite3.connect(self.path)) as db, db:
        db.execute("UPDATE assets SET mime='video/mp4',duration_sec=76.4 WHERE id=102")
        if voice_search_fixture:
            clip_date = None if os.environ.get('PH_STORY_ROUNDTRIP') == 'undated' else '2026-01-15'
            db.execute("UPDATE assets SET taken_at=? WHERE id=102", (clip_date,))
            # The final photo is on page three, outside the visible page.
            db.execute("UPDATE assets SET taken_at='2026-01-31' WHERE id=101")
        for aid, date, seconds in extra_clips:
            db.execute("""INSERT INTO assets(id,path,hash_sha256,status,mime,width,height,taken_at,duration_sec)
                          VALUES (?,?,?,'active','video/mp4',640,480,?,?)""",
                       (aid, f'synthetic-clips/{aid}.mp4', f'{aid:064x}', date, seconds))
            db.execute("INSERT INTO access_asset_libraries VALUES(?,'family-a')", (aid,))
        db.execute("""UPDATE access_memberships SET role='contributor'
                      WHERE account_id=? AND library_id='family-a'""",
                   (self.member_id,))


LibraryReadTests.setUp = set_up_story_selection

sys.path.insert(0, str(ROOT / 'backend'))
from app.access.runtime import RuntimeConfiguration

if os.environ.get('PH_THREAD_CAP_CHECK') == '1':
    # Exercise the actual refusal and fresh start with one real exchange.
    from app.access import assistant_workspace_store
    assistant_workspace_store.MAX_REQUESTS_PER_THREAD = 1

joined_story_fixture = os.environ.get('PH_JOIN_SELECTED_STORY') == '1'
if joined_story_fixture:
    from selected_story_browser_fixture import SyntheticLocalEngine, local_provider
    provider = local_provider(SyntheticLocalEngine())

original_build_app = RuntimeConfiguration.build_app


def generated_voice_search(self, kwargs):
    """Real request journal, dated Search, transcript and protected reply routes.

    Only the speech providers and the browser's audio devices are simulated.
    """
    import io
    import wave
    import httpx
    from app.access.assistant_journal import initialize
    from app.access.assistant_speech import LocalAssistantAsr, LocalAssistantTts

    journal_path = self.database.parent / 'voice-journal.sqlite'
    initialize(journal_path)
    order = os.environ.get('PH_STORY_ORDER') == '1'
    recall = os.environ.get('PH_JUDE_RECALL') == '1'
    if order or recall:
        from app.access.agent_local_runtime import LocalToolAgentRuntime

        class ScriptedDecisions:
            async def decide(self, *_):
                raise AssertionError('This fixture uses ordinary protected Search')

            async def suggest_order(self, text, scope):
                return {'从小时候讲起': 'oldest_first', 'Start with childhood': 'oldest_first',
                        'Start from today': 'newest_first', '从最近的讲起': 'newest_first'
                        }.get(text, 'clarify')

            async def expand_recall(self, text, scope):
                if resident:
                    raise AssertionError('No scripted terms during real embedding recall')
                if os.environ.get('PH_JUDE_REFINE') == '1':
                    # Simulate an unwanted first suggestion, then an explicit
                    # correction. Only the actual history lookup supplies rows.
                    if text in ('that month we discussed', '之前聊到的那个月'):
                        return {'concepts': [[text, 'February', '2月']]}
                    if text in ('that month we discussed in March', '之前聊到的那个月，三月'):
                        return {'concepts': [['三月', 'March', '3月']]}
                if text in ('the second month of the year', '一年里的第二个月'):
                    return {'concepts': [[text, 'February', '二月']]}
                if text == 'Tasmania' or text.startswith(('Tasmania on ', '塔斯马尼亚')):
                    return {'concepts': [['Tasmania', '塔斯马尼亚']]}
                raise AssertionError('Unexpected topic in the generated recall fixture')

            async def stop_and_reconcile(self, scope):
                return True

        self = replace(self, assistant_agent_runtime=LocalToolAgentRuntime(
            ScriptedDecisions(), enabled=True, story_order_enabled=order, thread_recall_enabled=recall,
            question_memory=memory))
    app = original_build_app(replace(self, assistant_journal_path=journal_path), **kwargs)
    transcripts = iter((
        '找示例儿童2026年1月的照片', '下一页', '只看视频。',
        'Only photos', 'Next page', 'How many photos?', 'Next page', 'What about videos?',
        '只看照片', '下一页', 'Show me videos instead.', '再换回照片。',
        'Next page', 'Show me the videos from that month.', '两种都看看吧。',
        '下一页', 'How many did you find in total?', '下一页', 'Undo that last filter.',
        '打开第一张。', '这段视频是什么时候拍的？', 'Show photos and videos from that day.',
        '回到上一次搜索。', 'When was that video taken?', '那一周的视频呢？',
        'Go back to the previous search.', '撤销上一次筛选。',
        '那再往前两个月呢？', 'Go back to the last search with matches.',
        '第一张照片是在哪儿拍的？', 'Any videos from there?', '这段视频有多长？', '回到上一次搜索。',
        'What dates do these photos cover?', '下一页', '只看最晚那天', 'And the earliest day?',
        '下一页', '回到上一次搜索。', 'Undo the last filter.', '下一页',
        '只看照片最多的那一天', '下一页', 'Go back to the previous search.', '下一页',
        'Which day had the most photos?', '下一页', '那就看看那一天', 'Undo that.', '下一页',
        'What about the 31st?', '不是31号，是1号', '下一页', 'Show me videos from the fifteenth',
        '回到上一次搜索。', 'Undo the last filter.', '回到上一次搜索。',
        '找示例儿童2026年的照片', 'Show me videos from the fifteenth', '一月',
        '找示例儿童的照片', 'Show me videos from the fifteenth', '一月', '二〇二六年',
        '找示例儿童2026年1月的所有照片', '下一页', 'Show all the videos from the same month', '全部照片', '下一页',
        'Include videos too', 'When was the first photo taken?', '下一页', '这些视频一共多长？',
        '下一页', 'Which video is the longest?', 'What filters are active?',
        '一共有多少项？', 'How long to watch them all?', '那最短的呢？',
        'Open it', '请翻到最后一页', '这些视频是什么时候录的？',
        '下一页', 'Show me that day', 'Go back to the previous search.',
        'When were these photos taken?', '只看那天', 'the 31st', 'Go back to the previous search.',
        '下一页', '撤销刚刚的筛选。', '下一页',
        '我选了哪些？', 'What dates do my picks cover?', '这些里面有没有视频？', 'How many did I pick?',
        '我选的这些是什么时候拍的？', 'When was my first pick taken?', '我选的视频一共多长？',
        'How long is my first pick?', '我选的视频里哪段最长？',
        'Go to page 4', '请翻到最后一页', 'Go back to the first page.',
        '跳到第二页', '最早和最晚是哪天拍的？', '下一页',
        '这些照片拍了几天？', '下一页', 'How many days apart are these photos?', '下一页',
        'Which day had the most photos?', '下一页',
        'What did you find?', '为什么是第二张', 'When was it taken?',
        '下一张呢？', 'Why did that one match?', 'Where was that taken?', '上一张呢？',
        'What about the next one?', '那前一项是什么时候拍的？',
        'Only videos', '只看最早那天', '只看31号',
        '打开我选的第一段视频', 'Open my second pick', '请打开我选的第一张照片',
        '下一页', '只看视频', 'And the latest day?',
        'Open the first photo on this page.', 'Only videos',
        '请打开第二段视频', 'Open my first pick', 'Open item two', 'Open the 2nd', '只看视频'))
    if recall and os.environ.get('PH_JUDE_UPLOADS') == '1':
        transcripts = iter(('Could you check on my uploads?' if os.environ.get('PH_CROSS_SEARCH') == '1'
                            else '帮我看看我的上传进度。',))
    elif recall and os.environ.get('PH_JUDE_COMPARE') == '1':
        transcripts = iter(('Not this chat, I meant the one about video clips from March 2026.'
                            if os.environ.get('PH_CROSS_SEARCH') == '1'
                            else '不是这段，我说的是关于2026年三月拍的视频的那段对话。',))
    elif recall:
        transcripts = iter(('Speak more slowly.', 'Could you pull up the chat we had earlier about the second month of the year, please?',
                            'Find our chat about ' + ('a lighthouse on the cliffs ' * 10).strip() + '.')
                           if os.environ.get('PH_CROSS_SEARCH') == '1'
                           else ('以后语速慢一点。', '能不能找回我们聊一年里的第二个月的那次聊天？',
                                 '请找回关于' + '那个周末我们一起去海边' * 8 + '的对话。'))
    elif os.environ.get('PH_JUDE_MEMORY') == '1':
        transcripts = iter(('Speak more slowly.', 'Continue our conversation about 二月.')
                           if os.environ.get('PH_CROSS_SEARCH') == '1'
                           else ('以后语速慢一点。', '接着上次关于二月的对话。'))
    elif os.environ.get('PH_TRIP_STORY') == '1':
        transcripts = iter(('Choose the best moments and prepare a birthday story.'
                            if os.environ.get('PH_CROSS_SEARCH') == '1'
                            else '从这些结果里挑几个精彩瞬间，做成生日故事。',))
    elif os.environ.get('PH_STORY_ORDER') == '1':
        transcripts = iter(('Sort my picks oldest first.' if os.environ.get('PH_CROSS_SEARCH') == '1'
                            else '把我选的从早到晚排一下。',))
    elif os.environ.get('PH_PLACE_RETURN') == '1':
        transcripts = iter(('找示例儿童2026年1月的照片', '第一张照片是在哪儿拍的？',
                            'Any videos from there?', 'Show me earlier videos at the same place', '往前一年',
                            'Go back to the previous search.', '同一地点早一点的视频呢？',
                            'Two months, please.', 'Go back to the previous search.',
                            'Show me earlier videos at the same place', 'November',
                            '2025年' if os.environ.get('PH_CROSS_SEARCH') == '1' else '二零二五年的。',
                            'Go back to the previous search.'))
    elif os.environ.get('PH_CROSS_SEARCH') == '1':
        transcripts = iter(('找示例儿童2026年1月的照片', '只看视频。', '找示例儿童2026年的照片',
                            'Go back two searches.', '找示例儿童2026年的照片',
                            'Show me videos from the fifteenth', '一月', '只看31号', 'Make a story from my picks'))
    app.state.assistant_asr = LocalAssistantAsr(
        url='http://127.0.0.1:7350/transcribe', model='synthetic',
        transport=httpx.MockTransport(lambda _: httpx.Response(
            200, json={'success': True, 'text': next(transcripts)})))
    output = io.BytesIO()
    with wave.open(output, 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b'\0\0' * 1600)
    app.state.assistant_tts = LocalAssistantTts(
        url='http://127.0.0.1:7350/tts',
        transport=httpx.MockTransport(lambda _: httpx.Response(
            200, content=output.getvalue(), headers={'content-type': 'audio/wav'})))
    app.state.assistant_reply_speech_enabled = True
    return app


def build_app_with_generated_media(self, **kwargs):
    media = self.derived_root / 'thumbnails'
    for asset_id in (101, 102, *range(2000, 2044), *(row[0] for row in extra_clips)):
        image = Image.new('RGB', (640, 480), (222, 232, 219) if asset_id % 2 else (215, 228, 241))
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle((38, 38, 602, 442), radius=30, outline=(50, 74, 82), width=7)
        draw.text((62, 72), f'Synthetic selection fixture {asset_id}', fill=(30, 48, 54))
        for size in (256, 1024):
            directory=media / str(size);directory.mkdir(parents=True, exist_ok=True)
            image.save(directory / f'{asset_id}.jpg', format='JPEG', quality=82)
        if asset_id == 102:
            frame=self.derived_root / 'video_frames' / str(asset_id);frame.mkdir(parents=True, exist_ok=True)
            image.save(frame / 'frame_00001.jpg', format='JPEG', quality=82)
    if voice_search_fixture:
        return generated_voice_search(self, kwargs)
    if joined_story_fixture:
        self = replace(self, memory_collaboration_enabled=True,
                       selected_story_provider=provider,
                       selected_story_drafts_enabled=True,
                       selected_story_ui_enabled=True)
    return original_build_app(self, **kwargs)


RuntimeConfiguration.build_app = build_app_with_generated_media
with ExitStack() as resources:
    memory = None
    if resident:
        # Explicit opt-in only. No local server or model download. The only
        # real inference in this fixture is on the synthetic questions.
        sys.path.insert(0, str(ROOT / 'scripts'))
        from local_question_models import LocalQuestionModels
        models = resources.enter_context(LocalQuestionModels(
            agent_file=os.environ['JUDE_AGENT_GGUF'], embedding_file=os.environ['JUDE_EMBEDDING_GGUF']))
        memory = models.memory
        assert not memory.expand_ambiguous
    runpy.run_path(str(Path(__file__).with_name('assistant_workspace_browser_bridge.py')), run_name='__main__')
if resident:
    assert models._executor is models._generator is models._encoder is None and not memory._vectors
    print('CLOSED resident local Jude models', file=sys.stderr, flush=True)
