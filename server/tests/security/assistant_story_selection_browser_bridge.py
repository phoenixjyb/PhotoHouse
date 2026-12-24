"""Synthetic assistant bridge for mixed-media selections and story saves."""
import os
import runpy
import sqlite3
import sys
from dataclasses import replace
from contextlib import closing
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests/security'))
from test_library_reads import LibraryReadTests

original_set_up = LibraryReadTests.setUp
voice_search_fixture = os.environ.get('PH_JOIN_VOICE_SEARCH') == '1'


def set_up_story_selection(self):
    original_set_up(self)
    # This is a disposable migrated test database created by setUp(), never a
    # household library. Keep asset identity and search fixtures unchanged.
    with closing(sqlite3.connect(self.path)) as db, db:
        db.execute("UPDATE assets SET mime='video/mp4' WHERE id=102")
        if voice_search_fixture:
            db.execute("UPDATE assets SET taken_at='2026-01-15' WHERE id=102")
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
    app = original_build_app(replace(self, assistant_journal_path=journal_path), **kwargs)
    transcripts = iter((
        '找示例儿童2026年1月的照片', '下一页', '只看视频。',
        'Only photos', 'Next page', 'How many photos?', 'Next page', 'What about videos?',
        '只看照片', '下一页', 'Show me videos instead.', '再换回照片。',
        'Next page', 'Show me the videos from that month.', '两种都看看吧。',
        '下一页', 'How many did you find in total?', 'Undo that last filter.',
        '打开第一张。', '这段视频是什么时候拍的？', 'Show photos and videos from that day.',
        '回到上一次搜索。', '撤销上一次筛选。',
        '那再往前两个月呢？', 'Go back to the last search with matches.', '下一页',
        '只看视频', 'Only videos',
        'Open item two', '打开第２项。', '只看视频'))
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
    for asset_id in (101, 102, *range(2000, 2044)):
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
runpy.run_path(str(Path(__file__).with_name('assistant_workspace_browser_bridge.py')), run_name='__main__')
