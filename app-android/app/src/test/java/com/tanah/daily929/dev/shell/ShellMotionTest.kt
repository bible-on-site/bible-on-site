package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for the shell's pure adaptive-surface and predictive-back motion decisions. */
class ShellMotionTest {

    /** Compact windows receive sheets; medium and expanded windows receive centered dialogs. */
    @Test
    fun `adaptive picker uses bottom sheet only below the medium width breakpoint`() {
        assertTrue(ShellMotion.useBottomSheet(599f))
        assertFalse(ShellMotion.useBottomSheet(600f))
        assertFalse(ShellMotion.useBottomSheet(840f))
    }

    /** Short split-screen windows use the full surface height so rows remain selectable. */
    @Test
    fun `short windows use full height picker surfaces`() {
        assertTrue(ShellMotion.useFullHeightPicker(359f))
        assertFalse(ShellMotion.useFullHeightPicker(360f))
        assertFalse(ShellMotion.useFullHeightPicker(720f))
    }

    /** Predictive progress clamps out-of-range platform events at the visual endpoints. */
    @Test
    fun `predictive scale and translation clamp gesture progress`() {
        assertEquals(1f, ShellMotion.predictiveScale(-0.2f), 0.0001f)
        assertEquals(0.92f, ShellMotion.predictiveScale(1.2f), 0.0001f)
        assertEquals(-48f, ShellMotion.predictiveTranslationPx(1.2f, -1f, 48f), 0.0001f)
        assertEquals(24f, ShellMotion.predictiveTranslationPx(0.5f, 1f, 48f), 0.0001f)
    }
}
