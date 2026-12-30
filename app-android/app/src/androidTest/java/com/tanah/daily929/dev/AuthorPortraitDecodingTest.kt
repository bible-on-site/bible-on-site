package com.tanah.daily929.dev

import android.graphics.Bitmap
import android.graphics.Color
import android.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.articles.decodePortrait
import java.io.File
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises JPEG decoding and EXIF orientation on the Android platform. */
@RunWith(AndroidJUnit4::class)
class AuthorPortraitDecodingTest {
    /** Corrects rotated and mirrored uploads while preserving untagged photos. */
    @Test
    fun decodesEachOrientation() {
        for (case in cases) {
            val bitmap = checkNotNull(decodePortrait(jpeg(case.orientation)))
            try {
                val width = if (case.swapsAxes) HEIGHT else WIDTH
                val height = if (case.swapsAxes) WIDTH else HEIGHT
                assertEquals("width for ${case.orientation}", width, bitmap.width)
                assertEquals("height for ${case.orientation}", height, bitmap.height)
                val actual = bitmap.getPixel(0, 0)
                for (channel in listOf(Color::red, Color::green, Color::blue)) {
                    assertTrue(abs(channel(case.topLeft) - channel(actual)) < CHANNEL_TOLERANCE)
                }
            } finally {
                bitmap.recycle()
            }
        }
    }

    /** Rejects missing and invalid image data instead of producing a bitmap. */
    @Test
    fun rejectsInvalidImages() {
        assertNull(decodePortrait(byteArrayOf()))
        assertNull(decodePortrait("not a JPEG".encodeToByteArray()))
    }

    private fun jpeg(orientation: Int?): ByteArray {
        val directory = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
        val file = File.createTempFile("portrait-test-", ".jpg", directory)
        val pixels = IntArray(WIDTH * HEIGHT) { index ->
            val left = index % WIDTH < WIDTH / 2
            if (index / WIDTH < HEIGHT / 2) {
                if (left) Color.RED else Color.GREEN
            } else {
                if (left) Color.BLUE else Color.YELLOW
            }
        }
        val bitmap = Bitmap.createBitmap(pixels, WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        return try {
            file.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it)) }
            if (orientation != null) {
                ExifInterface(file.path).apply {
                    setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
                    saveAttributes()
                }
            }
            file.readBytes()
        } finally {
            bitmap.recycle()
            file.delete()
        }
    }

    private data class OrientationCase(val orientation: Int?, val topLeft: Int, val swapsAxes: Boolean = false)

    private companion object {
        const val WIDTH = 48
        const val HEIGHT = 32
        const val JPEG_QUALITY = 100
        const val CHANNEL_TOLERANCE = 16

        val cases = listOf(
            OrientationCase(null, Color.RED),
            OrientationCase(ExifInterface.ORIENTATION_NORMAL, Color.RED),
            OrientationCase(ExifInterface.ORIENTATION_FLIP_HORIZONTAL, Color.GREEN),
            OrientationCase(ExifInterface.ORIENTATION_ROTATE_180, Color.YELLOW),
            OrientationCase(ExifInterface.ORIENTATION_FLIP_VERTICAL, Color.BLUE),
            OrientationCase(ExifInterface.ORIENTATION_TRANSPOSE, Color.RED, swapsAxes = true),
            OrientationCase(ExifInterface.ORIENTATION_ROTATE_90, Color.BLUE, swapsAxes = true),
            OrientationCase(ExifInterface.ORIENTATION_TRANSVERSE, Color.YELLOW, swapsAxes = true),
            OrientationCase(ExifInterface.ORIENTATION_ROTATE_270, Color.GREEN, swapsAxes = true),
        )
    }
}
