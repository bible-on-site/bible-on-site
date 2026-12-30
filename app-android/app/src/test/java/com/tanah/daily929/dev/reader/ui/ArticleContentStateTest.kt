package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Article state written by one activity and read by its replacement. */
class ArticleContentStateTest {
    /** The same perek gets its saved values back. */
    @Test
    fun `article state of the shown perek survives recreation`() {
        val previous = ArticleContentState()
        previous.open(PEREK).registerProvider(KEY) { listOf(3, 40) }

        val restored = ArticleContentState().apply { restore(previous.save()) }

        assertEquals(listOf(3, 40), restored.open(PEREK).consumeRestored(KEY))
    }

    /** A different perek starts fresh. */
    @Test
    fun `article state is not carried to another perek`() {
        val previous = ArticleContentState()
        previous.open(PEREK).registerProvider(KEY) { 3 }

        val restored = ArticleContentState().apply { restore(previous.save()) }

        assertNull(restored.open(PEREK + 1).consumeRestored(KEY))
    }

    /** Reader-hosted detail survives activity recreation with its exact search/landing identity. */
    @Test
    fun `reader article detail survives recreation`() {
        val detail = ShellRoute.ArticleDetail(
            articleId = 42,
            perekId = 7,
            searchExcerpt = "קטע, מוחלט",
            searchPhrase = "קטע + מוחלט",
        )
        val previous = ArticleContentState()
        previous.openDetail(detail, ownerPerek = PEREK)

        val restored = ArticleContentState().apply { restore(previous.save()) }

        assertEquals(detail, restored.detailRoute)
    }

    /** Completing a turn closes the source unit's open detail instead of mixing it into the target unit. */
    @Test
    fun `a completed perek turn closes the source unit article detail`() {
        val state = ArticleContentState()
        state.openDetail(ShellRoute.ArticleDetail(articleId = 42, perekId = 7), ownerPerek = PEREK)

        state.retainDetailForPerek(PEREK + 1)

        assertNull(state.detailRoute)
    }

    /** Further-reading detail may have another canonical perek; the companion unit still owns its lifetime. */
    @Test
    fun `same companion unit retains detail for a further reading article`() {
        val state = ArticleContentState()
        val detail = ShellRoute.ArticleDetail(articleId = 42, perekId = PEREK + 20)
        state.openDetail(detail, ownerPerek = PEREK)

        state.retainDetailForPerek(PEREK)

        assertEquals(detail, state.detailRoute)
    }

    /** Corrupt detail fields never restore a partial article route. */
    @Test
    fun `corrupt reader article detail state is discarded`() {
        val previous = ArticleContentState()
        previous.openDetail(ShellRoute.ArticleDetail(articleId = 42, perekId = 7), ownerPerek = PEREK)
        val saved = previous.save()
        saved["detailOwnerPerekId"] = -1

        val restored = ArticleContentState().apply { restore(saved) }

        assertNull(restored.detailRoute)
    }

    /** Closing is explicit so Back can distinguish detail from the article surface itself. */
    @Test
    fun `closing article detail reports whether one was open`() {
        val state = ArticleContentState()

        assertFalse(state.closeDetail())
        state.openDetail(ShellRoute.ArticleDetail(articleId = 42, perekId = 7), ownerPerek = PEREK)
        assertTrue(state.closeDetail())
        assertNull(state.detailRoute)
    }


    /**
     * Detail visibility ownership notifies only false→true and true→false transitions,
     * not detail-to-detail identity changes.
     */
    @Test
    fun `detail visibility callback fires only ownership transitions`() {
        val state = ArticleContentState()
        val transitions = mutableListOf<Boolean>()
        state.detailVisibilityChanged = { transitions += it }

        state.openDetail(ShellRoute.ArticleDetail(articleId = 42, perekId = 7), ownerPerek = PEREK)
        state.openDetail(ShellRoute.ArticleDetail(articleId = 43, perekId = 7), ownerPerek = PEREK)
        state.closeDetail()
        state.closeDetail()

        assertEquals(listOf(true, false), transitions)
    }

    /** List scroll state captured before detail opens is restored when detail closes. */
    @Test
    fun `article list state survives a detail round trip`() {
        val state = ArticleContentState()
        val listEntry = state.open(PEREK).registerProvider(KEY) { "list-scroll" }

        state.openDetail(ShellRoute.ArticleDetail(articleId = 42, perekId = 7), ownerPerek = PEREK)
        listEntry.unregister()
        val detailEntry = state.open(PEREK).registerProvider(DETAIL_KEY) { "detail-scroll" }

        state.closeDetail()
        detailEntry.unregister()

        assertEquals("list-scroll", state.open(PEREK).consumeRestored(KEY))
    }

    private companion object {
        const val PEREK = 5
        const val KEY = "scroll"
        const val DETAIL_KEY = "detailScroll"
    }
}
