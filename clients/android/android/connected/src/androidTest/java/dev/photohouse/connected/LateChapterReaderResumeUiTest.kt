package dev.photohouse.connected

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.photohouse.connected.GeneratedMemoirReaderApi.Companion.ACCOUNT
import dev.photohouse.connected.GeneratedMemoirReaderApi.Companion.BOOK
import dev.photohouse.connected.GeneratedMemoirReaderApi.Companion.LIBRARY
import dev.photohouse.connected.GeneratedMemoirReaderApi.Companion.SECOND
import dev.photohouse.connected.core.ConnectedStore
import dev.photohouse.connected.core.MemoryBookReaderPosition
import dev.photohouse.connected.core.MemoryBookResumePosition
import dev.photohouse.connected.core.SavedStoryReaderPosition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LateChapterReaderResumeUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private var scope: CoroutineScope? = null

    @Before @After fun clearSyntheticBookmarks() {
        scope?.cancel()
        for (account in listOf(ACCOUNT, OTHER_ACCOUNT)) {
            storyPositions().clear(account)
            memoirPositions().clear(account)
        }
    }

    @Test fun savedStoryChapterTwelveReopensWithAnExplicitScopedResume() {
        val api = GeneratedMemoirReaderApi(framesPerChapter = 1, libraries = listOf(LIBRARY, OTHER_LIBRARY))
        val first = mountReader(api, memoir = false)
        openSavedStory(first)
        rule.onNodeWithTag("saved-memory-chapter-directory-toggle").assertIsDisplayed().performClick()
        rule.onNodeWithTag("saved-memory-chapter-directory-10").performScrollTo().performClick()
        awaitSavedChapter(first, 11)
        assertEquals("chapter-11", storyPositions().load(ACCOUNT).single().chapterId)
        rule.onNodeWithTag("saved-memory-next").performClick()
        awaitSavedChapter(first, 12)
        val expected = SavedStoryReaderPosition(ACCOUNT, LIBRARY, SECOND, api.secondStoryRevision, "chapter-12", "12")
        assertEquals(listOf(expected), storyPositions().load(ACCOUNT))

        val reopened = mountReader(api, memoir = false)
        openSavedStory(reopened)
        awaitSavedChapter(reopened, 1)
        assertEquals(expected, reopened.state.value.savedMemoryStories?.resumePosition)
        rule.onNodeWithText("Chapter 12 · moment 1").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("saved-memory-resume").performScrollTo().performClick()
        awaitSavedChapter(reopened, 12)
        rule.onNodeWithTag("saved-memory-chapter-position").assertTextContains("Chapter 12 of 12")
        rule.onNodeWithTag("saved-memory-resume-card").assertDoesNotExist()

        switchLibrary(reopened)
        openSavedStory(reopened)
        assertNoSavedStoryOffer(reopened, expected)
        api.accountId = OTHER_ACCOUNT
        val otherAccount = mountReader(api, memoir = false)
        openSavedStory(otherAccount)
        assertNoSavedStoryOffer(otherAccount, expected)
        assertEquals(listOf(expected), storyPositions().load(ACCOUNT))

        api.accountId = ACCOUNT
        api.secondStoryRevision++
        val revised = mountReader(api, memoir = false)
        openSavedStory(revised)
        assertEquals(api.secondStoryRevision, revised.state.value.savedMemoryStories?.detail?.revision)
        assertNoSavedStoryOffer(revised, expected)
        assertTrue(storyPositions().load(ACCOUNT).isEmpty())
        assertEquals(0, api.originalCalls + api.videoCalls)
    }

    @Test fun memoirChapterTwelveReopensWithAnExplicitScopedResume() {
        val api = GeneratedMemoirReaderApi(framesPerChapter = 1, libraries = listOf(LIBRARY, OTHER_LIBRARY))
        val first = mountReader(api, memoir = true)
        openMemoir(first)
        rule.onNodeWithTag("memory-book-entry-1").performScrollTo().performClick()
        awaitMemoirChapter(first, 1)
        rule.onNodeWithTag("memory-book-reader-contents-toggle").performScrollTo().performClick()
        rule.onNodeWithTag("memory-book-reader-contents-chapter-9").performScrollTo().performClick()
        awaitMemoirChapter(first, 10)
        assertEquals("chapter-10", memoirPositions().load(ACCOUNT).single().chapterId)
        repeat(2) { index ->
            rule.onNodeWithTag("memory-book-next-chapter").performClick()
            awaitMemoirChapter(first, 11 + index)
        }
        val expected = MemoryBookReaderPosition(ACCOUNT, LIBRARY, BOOK, api.bookRevision,
            SECOND, api.secondStoryRevision, "chapter-12", "12")
        assertEquals(listOf(expected), memoirPositions().load(ACCOUNT))

        val reopened = mountReader(api, memoir = true)
        val readsBeforeReview = api.childReads
        openMemoir(reopened)
        val reading = checkNotNull(reopened.state.value.memoryBooks)
        val offer = checkNotNull(reading.resumePosition)
        assertNull("reviewing a saved moment does not open the child on screen", reading.story)
        assertEquals("chapter-12", offer.chapterId)
        assertEquals("12", offer.assetId)
        assertEquals(readsBeforeReview + 1, api.childReads)
        rule.onNodeWithTag("memory-book-resume").performScrollTo().assertIsDisplayed().performClick()
        awaitMemoirChapter(reopened, 12)
        assertEquals("explicit Continue re-reads the reviewed child", readsBeforeReview + 2, api.childReads)
        rule.onNodeWithTag("memory-book-chapter-title").performScrollTo().assertTextContains("Chapter 12 / 第 12 章")
        rule.onNodeWithTag("memory-book-reading-offer").assertDoesNotExist()

        switchLibrary(reopened)
        openMemoir(reopened)
        assertNoMemoirOffer(reopened, offer)
        api.accountId = OTHER_ACCOUNT
        val otherAccount = mountReader(api, memoir = true)
        openMemoir(otherAccount)
        assertNoMemoirOffer(otherAccount, offer)
        assertEquals(listOf(expected), memoirPositions().load(ACCOUNT))

        api.accountId = ACCOUNT
        api.bookRevision++
        val revised = mountReader(api, memoir = true)
        openMemoir(revised)
        assertEquals(api.bookRevision, revised.state.value.memoryBooks?.selectedBook?.revision)
        assertNoMemoirOffer(revised, offer)
        assertTrue(memoirPositions().load(ACCOUNT).isEmpty())
        assertEquals(0, api.originalCalls + api.videoCalls)
    }

    private fun mountReader(api: GeneratedMemoirReaderApi, memoir: Boolean): ConnectedStore {
        if (scope != null) {
            scope?.cancel()
            rule.activityRule.scenario.recreate()
        }
        val readerScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        scope = readerScope
        val store = ConnectedStore(api, readerScope, memoryCommunityApi = api, memoryCommunityEnabled = memoir,
            savedStoryReaderPositionPersistence = storyPositions(), memoryBookReaderPositionPersistence = memoirPositions())
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                val state by store.state.collectAsState()
                if (memoir) {
                    state.memoryBooks?.let { reading ->
                        MemoryBooksDialog(reading, store, false, store::openMemoryBooks, store::openMemoryBook,
                            store::loadMemoryBookStory, store::resumeMemoryBookReading,
                            { store.loadMemoryBookChapter(it) }, store::loadMemoryBookFramePage,
                            store::selectMemoryBookAsset, {}, store::closeMemoryBook, store::closeMemoryBooks)
                    }
                } else {
                    state.savedMemoryStories?.let { reading ->
                        SavedMemoryStoriesDialog(
                            store = store, reading = reading, zh = false,
                            onClose = {}, onRetry = {}, onSelectTheme = {},
                            onOpenStory = store::openSavedMemoryStory, onRetryDetail = {},
                            onCloseDetail = { store.openSavedMemoryStories() },
                            onChapter = store::loadSavedMemoryChapter, onSelectFrame = store::selectSavedMemoryFrame,
                            onOpenAsset = {},
                        )
                    }
                }
            }
        }
        val account = api.accountId
        rule.runOnIdle { store.authenticate("+12025550123", "synthetic-password", remember = false) }
        rule.waitUntil(10_000) {
            store.state.value.let { it.session?.account_id == account && it.library == LIBRARY && !it.busy }
        }
        return store
    }

    private fun openSavedStory(store: ConnectedStore) {
        rule.runOnIdle { store.openSavedMemoryStories() }
        rule.waitUntil(10_000) { store.state.value.savedMemoryStories?.result?.items?.isNotEmpty() == true }
        rule.onNodeWithTag("saved-memory-story-$SECOND").performScrollTo().performClick()
        awaitSavedChapter(store, 1)
    }

    private fun openMemoir(store: ConnectedStore) {
        rule.runOnIdle { store.openMemoryBooks() }
        rule.waitUntil(10_000) { store.state.value.memoryBooks?.result?.items?.isNotEmpty() == true }
        rule.onNodeWithTag("memory-book-$BOOK").performClick()
        rule.waitUntil(10_000) { store.state.value.memoryBooks?.let { !it.readerBusy && it.selectedBook?.id == BOOK } == true }
    }

    private fun awaitSavedChapter(store: ConnectedStore, chapter: Int) {
        rule.waitUntil(10_000) {
            store.state.value.savedMemoryStories?.let {
                it.selectedChapter == chapter - 1 && it.selectedAssetId == chapter.toString() && !it.detailBusy && !it.framesBusy
            } == true
        }
    }

    private fun awaitMemoirChapter(store: ConnectedStore, chapter: Int) {
        rule.waitUntil(10_000) {
            store.state.value.memoryBooks?.let {
                it.story?.id == SECOND && it.selectedChapter == chapter - 1 && it.selectedAssetId == chapter.toString() &&
                    !it.readerBusy && !it.framesBusy
            } == true
        }
    }

    private fun switchLibrary(store: ConnectedStore) {
        rule.runOnIdle { store.selectLibrary(OTHER_LIBRARY) }
        rule.waitUntil(10_000) { store.state.value.let { it.library == OTHER_LIBRARY && !it.busy } }
    }

    private fun assertNoSavedStoryOffer(store: ConnectedStore, stale: SavedStoryReaderPosition) {
        assertNull(store.state.value.savedMemoryStories?.resumePosition)
        rule.onNodeWithTag("saved-memory-resume-card").assertDoesNotExist()
        rule.runOnIdle { assertFalse(store.resumeSavedMemoryStory(stale)) }
        awaitSavedChapter(store, 1)
    }

    private fun assertNoMemoirOffer(store: ConnectedStore, stale: MemoryBookResumePosition) {
        assertNull(store.state.value.memoryBooks?.resumePosition)
        rule.onNodeWithTag("memory-book-reading-offer").assertDoesNotExist()
        rule.runOnIdle { assertFalse(store.resumeMemoryBookReading(stale)) }
        assertNull(store.state.value.memoryBooks?.story)
    }

    private fun storyPositions() = KeystoreSavedStoryReaderPositionPersistence(context, ORIGIN)
    private fun memoirPositions() = KeystoreMemoryBookReaderPositionPersistence(context, ORIGIN)

    private companion object {
        const val ORIGIN = "https://late-chapter-reader.synthetic.test"
        const val OTHER_ACCOUNT = "other-memoir-reader"
        const val OTHER_LIBRARY = "other-family"
    }
}
