package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.shell.home.FeaturedCardCopy
import com.tanah.daily929.dev.shell.home.FeaturedCardResolvedModel
import org.junit.Assert.assertEquals
import org.junit.Test

/** Checks that the decorative numeral comes from the resolved perek ordinal. */
class FeaturedCardResolvedModelTest {
    private val featured = FeaturedCardResolvedModel(
        perekId = 1,
        copy = FeaturedCardCopy("", null, "", "", todayMode = true),
        source = "שמואל ב ג",
        perekNumber = 3,
        title = "",
        verseCountLabel = "",
        articleCountLabel = null,
        actionLabel = "",
    )

    /** Uses the perek ordinal, not the additional letter or the global perek ID. */
    @Test
    fun glyphUsesThePerekNumberWithinItsSplit() {
        assertEquals("ג", featured.decorativeGlyph)
    }

    /** Uses the same Hebrew numeral conventions as the perek source. */
    @Test
    fun glyphUsesHebrewNumeralConventions() {
        assertEquals("טו", featured.copy(perekNumber = 15).decorativeGlyph)
        assertEquals("קנ", featured.copy(perekNumber = 150).decorativeGlyph)
    }

    /** Does not render a decorative numeral when the ordinal is invalid. */
    @Test
    fun nonPositiveOrdinalHasNoGlyph() {
        assertEquals("", featured.copy(perekNumber = 0).decorativeGlyph)
        assertEquals("", featured.copy(perekNumber = -1).decorativeGlyph)
    }
}
