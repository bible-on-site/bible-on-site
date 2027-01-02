package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Mixed content routes must survive process death as one ordered stack. */
class ContentRouteSnapshotTest {
    /** A delimiter in article search text cannot split another route. */
    @Test
    fun `parasha reader and article routes restore together`() {
        val stack = listOf(
            ShellRoute.ParashaReader(unitId = 2),
            ShellRoute.ArticleList(perekId = 7),
            ShellRoute.ArticleDetail(articleId = 9, perekId = 7, searchExcerpt = "א,ב;ג", searchPhrase = "א+ב"),
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS),
        )
        val payload = ShellStateSnapshot.serialize(stack)
        assertEquals(stack, ShellStateSnapshot.deserialize(payload)?.routes)
    }

    /** A special-day tiqqun route round-trips through process death with its shared Hebrew slug. */
    @Test
    fun `special day tiqqun routes roundtrip through process death`() {
        val route = ShellRoute.TiqqunOccasionReader("שבת-שקלים")
        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, route))

        assertEquals("v6;transient,0,0,0;tiqqunOccasionReader,שבת-שקלים", payload)
        assertEquals(listOf(route), ShellStateSnapshot.deserialize(payload)?.routes)
        assertNull(ShellStateSnapshot.deserialize("v6;transient,0,0,0;tiqqunOccasionReader,bad slug"))
    }

    /** A malformed parasha entry invalidates the entire stack, including valid article routes. */
    @Test
    fun `invalid parasha does not partially restore an article`() {
        val stack = listOf(ShellRoute.ArticleList(), ShellRoute.ParashaReader(unitId = 0))
        assertNull(ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(stack)))
    }

    /** Unit-targeted, perek-targeted and resume parasha routes roundtrip in the current schema. */
    @Test
    fun `parasha target shapes roundtrip through process death`() {
        val stack = listOf(
            ShellRoute.ParashaReader(unitId = 2),
            ShellRoute.ParashaReader(perekId = 7),
            ShellRoute.ParashaReader(),
        )

        assertEquals(stack, ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(stack))?.routes)
    }

    /** Version-4 snapshots keep their explicit-unit-only parasha entries readable. */
    @Test
    fun `legacy version four parasha entries restore as explicit unit targets`() {
        val snapshot = ShellStateSnapshot.deserialize("v4;transient,0,0,0;parashaReader,2")

        assertEquals(listOf(ShellRoute.ParashaReader(unitId = 2)), snapshot?.routes)
    }

    /** Version-5 snapshots predate special-day routes but keep every existing route shape readable. */
    @Test
    fun `legacy version five routes restore without special day entries`() {
        val snapshot = ShellStateSnapshot.deserialize(
            "v5;transient,0,0,0;parashaReader,2,;parashaReader,,7;parashaReader,,",
        )

        assertEquals(
            listOf(
                ShellRoute.ParashaReader(unitId = 2),
                ShellRoute.ParashaReader(perekId = 7),
                ShellRoute.ParashaReader(),
            ),
            snapshot?.routes,
        )
    }

    /** Impossible or out-of-range target combinations discard the whole snapshot atomically. */
    @Test
    fun `invalid parasha target combinations discard the whole snapshot`() {
        val invalidEntries = listOf(
            "parashaReader,2,7",
            "parashaReader,55,",
            "parashaReader,,930",
            "parashaReader,unit,",
            "parashaReader,,perek",
            "parashaReader,0,",
            "parashaReader,,-1",
        )
        for (entry in invalidEntries) {
            assertNull(entry, ShellStateSnapshot.deserialize("v5;transient,0,0,0;articles,,;$entry"))
        }
    }
}
