package com.tanah.daily929.dev

import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationImageLoader
import com.tanah.daily929.dev.reader.illustrations.decodeIllustration
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the real Android WebP bytes and bitmap decode path used by the gallery. */
@RunWith(AndroidJUnit4::class)
class PerekIllustrationDecodingTest {
    /** A disk-cached WebP keeps its dimensions and rendered hue through the production loader. */
    @Test
    fun decodesRealWebpFixtureThroughDiskCache() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val directory = File(context.cacheDir, "illustration-decode-test")
        directory.deleteRecursively()
        directory.mkdirs()
        var bitmap: Bitmap? = null
        try {
            val key = "android-test/decode.webp"
            val target = PerekIllustrationImageLoader.cacheFile(directory, key)
            writePerekIllustrationWebpFixture(target, number = 1)
            val bytes = target.readBytes()
            assertEquals("RIFF", bytes.copyOfRange(0, 4).decodeToString())
            assertEquals("WEBP", bytes.copyOfRange(8, 12).decodeToString())

            var fetches = 0
            val loader = PerekIllustrationImageLoader(
                directory = directory,
                assetsBaseUrl = "https://unused.test",
                decode = ::decodeIllustration,
                byteCount = { it.byteCount },
                fetch = {
                    fetches++
                    null
                },
            )
            val decoded = checkNotNull(loader.load(key))
            bitmap = decoded

            assertEquals(0, fetches)
            assertEquals(FIXTURE_WIDTH, decoded.width)
            assertEquals(FIXTURE_HEIGHT, decoded.height)
            val pixel = decoded.getPixel(PIXEL_PROBE_X, PIXEL_PROBE_Y)
            assertTrue(
                "green channel did not dominate the rendered red channel",
                Color.green(pixel) > Color.red(pixel) + CHANNEL_MARGIN,
            )
            assertTrue(
                "green channel did not dominate the rendered blue channel",
                Color.green(pixel) > Color.blue(pixel) + CHANNEL_MARGIN,
            )
        } finally {
            bitmap?.recycle()
            directory.deleteRecursively()
        }
    }

    private companion object {
        const val PIXEL_PROBE_X = 8
        const val PIXEL_PROBE_Y = 8
        const val CHANNEL_MARGIN = 24
    }
}
