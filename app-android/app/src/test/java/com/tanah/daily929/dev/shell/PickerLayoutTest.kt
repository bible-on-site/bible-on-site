package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage for the picker column's adaptive vertical-space allocation. */
class PickerLayoutTest {

    /** Full-height columns keep the reference indicator size. */
    @Test
    fun `roomy picker columns keep full scroll indicators`() {
        assertEquals(22f, pickerScrollIndicatorHeightDp(92f), 0.0001f)
        assertEquals(22f, pickerScrollIndicatorHeightDp(160f), 0.0001f)
    }

    /** Short columns shrink decorative indicators before shrinking the 48dp row target. */
    @Test
    fun `short picker columns shrink scroll indicators before rows`() {
        assertEquals(21.5f, pickerScrollIndicatorHeightDp(91f), 0.0001f)
        assertEquals(11f, pickerScrollIndicatorHeightDp(70f), 0.0001f)
        assertEquals(0f, pickerScrollIndicatorHeightDp(48f), 0.0001f)
        assertEquals(0f, pickerScrollIndicatorHeightDp(30f), 0.0001f)
    }
}
