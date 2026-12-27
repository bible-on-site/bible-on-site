package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.illustrations.DARK_FRAME
import com.tanah.daily929.dev.reader.illustrations.LIGHT_FRAME
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Regression coverage for live dark/light repainting of every gallery-owned chrome element. */
@RunWith(AndroidJUnit4::class)
class PerekIllustrationGalleryThemeTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** A configuration change reaches caption, controls, fallback text, frame, and position label. */
    @Test
    fun configurationChangeRepaintsCaptionControlsFallbackFrameAndPosition() {
        instrumentation.runOnMainSync {
            val gallery = PerekIllustrationGalleryView(instrumentation.targetContext)
            try {
                changePerekIllustrationGalleryNightMode(gallery, dark = false)
                assertTrue(probePerekIllustrationGalleryColors(gallery).matches(dark = false, frame = LIGHT_FRAME))

                changePerekIllustrationGalleryNightMode(gallery, dark = true)
                assertTrue(probePerekIllustrationGalleryColors(gallery).matches(dark = true, frame = DARK_FRAME))
            } finally {
                detachPerekIllustrationGallery(gallery)
            }
        }
    }
}
