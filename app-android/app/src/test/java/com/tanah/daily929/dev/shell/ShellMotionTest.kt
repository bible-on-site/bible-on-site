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

    /** Centered picker dialogs use the window ratio until Material's maximum dialog width. */
    @Test
    fun `picker dialog width is capped for expanded windows`() {
        assertEquals(368f, ShellMotion.pickerDialogWidthDp(400f), 0.0001f)
        assertEquals(552f, ShellMotion.pickerDialogWidthDp(600f), 0.0001f)
        assertEquals(560f, ShellMotion.pickerDialogWidthDp(914.3f), 0.0001f)
    }

    /** Centered picker dialogs use most of tall windows and all of short windows. */
    @Test
    fun `picker dialog height expands only in short windows`() {
        assertEquals(308.25f, ShellMotion.pickerDialogHeightDp(411f), 0.0001f)
        assertEquals(359f, ShellMotion.pickerDialogHeightDp(359f), 0.0001f)
    }

    /** Boundary arrows keep automation nodes present without consuming a very short column. */
    @Test
    fun `picker boundary arrows shrink only in very short columns`() {
        assertEquals(4f, ShellMotion.pickerArrowHeightDp(44f), 0.0001f)
        assertEquals(4f, ShellMotion.pickerArrowHeightDp(95f), 0.0001f)
        assertEquals(22f, ShellMotion.pickerArrowHeightDp(96f), 0.0001f)
    }

    /** Left-edge predictive Back drifts the surface right; right-edge Back drifts it left. */
    @Test
    fun `predictive edge direction mirrors the gesture edge`() {
        assertEquals(1f, ShellMotion.predictiveEdgeDirection(0), 0.0001f)
        assertEquals(-1f, ShellMotion.predictiveEdgeDirection(1), 0.0001f)
        assertEquals(0f, ShellMotion.predictiveEdgeDirection(2), 0.0001f)
    }

    /** Predictive progress clamps out-of-range platform events at the visual endpoints. */
    @Test
    fun `predictive scale and translation clamp gesture progress`() {
        assertEquals(1f, ShellMotion.predictiveScale(-0.2f), 0.0001f)
        assertEquals(0.92f, ShellMotion.predictiveScale(1.2f), 0.0001f)
        assertEquals(-48f, ShellMotion.predictiveTranslationPx(1.2f, -1f, 48f), 0.0001f)
        assertEquals(24f, ShellMotion.predictiveTranslationPx(0.5f, 1f, 48f), 0.0001f)
    }

    /** Reduced motion disables transitions when ANIMATOR_DURATION_SCALE is zero or negative. */
    @Test
    fun `reduced motion disables animations at zero scale and enables above zero`() {
        assertFalse(ShellMotion.animationsEnabled(0f))
        assertFalse(ShellMotion.animationsEnabled(-1f))
        assertTrue(ShellMotion.animationsEnabled(0.5f))
        assertTrue(ShellMotion.animationsEnabled(1f))
        assertTrue(ShellMotion.animationsEnabled(2f))
    }
}
