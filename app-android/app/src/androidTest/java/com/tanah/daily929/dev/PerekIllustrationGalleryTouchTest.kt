package com.tanah.daily929.dev

import android.content.Context
import android.view.MotionEvent
import android.widget.LinearLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationImageLoader
import com.tanah.daily929.dev.reader.ui.ReaderScrollView
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Direct motion-event regression coverage for gallery/chapter scroll arbitration. */
@RunWith(AndroidJUnit4::class)
class PerekIllustrationGalleryTouchTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context: Context = instrumentation.targetContext

    /** A second finger releases both the undecided-axis scroll hold and horizontal interception claim. */
    @Test
    fun pointerDownReleasesScrollHoldAndDisallowIntercept() {
        instrumentation.runOnMainSync {
            seedFixtureImages()
            publishPerekIllustrationFixture(count = 2)
            val scroll = ReaderScrollView(context)
            val parent = RecordingLinearLayout(context)
            val gallery = PerekIllustrationGalleryView(context)
            parent.addView(gallery)
            scroll.addView(parent)
            gallery.bind(PEREK_ID)

            val down = motionEvent(MotionEvent.ACTION_DOWN, x = 0f, y = 0f)
            val horizontalMove = motionEvent(MotionEvent.ACTION_MOVE, x = HORIZONTAL_DRAG_PX, y = 0f)
            val pointerDown = twoPointerDownEvent()
            try {
                gallery.onInterceptTouchEvent(down)
                assertTrue(scroll.holdScroll)
                assertEquals(emptyList<Boolean>(), parent.disallowIntercepts)

                assertTrue(gallery.onInterceptTouchEvent(horizontalMove))
                assertTrue(scroll.holdScroll)
                assertEquals(listOf(true), parent.disallowIntercepts)

                gallery.onTouchEvent(pointerDown)
                assertFalse(scroll.holdScroll)
                assertEquals(listOf(true, false), parent.disallowIntercepts)
            } finally {
                detachPerekIllustrationGallery(gallery)
                down.recycle()
                horizontalMove.recycle()
                pointerDown.recycle()
            }
        }
    }

    /** Leaves no fixture metadata in the process-wide store. */
    @After
    fun resetStore() {
        resetPerekIllustrationStore()
    }

    private fun seedFixtureImages() {
        val directory = File(context.cacheDir, PerekIllustrationImageLoader.CACHE_DIRECTORY)
        for (illustration in perekIllustrationFixture(count = 2)) {
            val key = illustration.variants.single().s3Key
            writePerekIllustrationWebpFixture(PerekIllustrationImageLoader.cacheFile(directory, key), illustration.id)
        }
    }

    private fun motionEvent(action: Int, x: Float, y: Float): MotionEvent =
        MotionEvent.obtain(0L, 0L, action, x, y, 0)

    private fun twoPointerDownEvent(): MotionEvent {
        val properties = arrayOf(
            MotionEvent.PointerProperties().apply {
                id = 0
                toolType = MotionEvent.TOOL_TYPE_FINGER
            },
            MotionEvent.PointerProperties().apply {
                id = 1
                toolType = MotionEvent.TOOL_TYPE_FINGER
            },
        )
        val coordinates = arrayOf(
            MotionEvent.PointerCoords().apply {
                x = HORIZONTAL_DRAG_PX
                y = 0f
            },
            MotionEvent.PointerCoords().apply {
                x = HORIZONTAL_DRAG_PX + SECOND_POINTER_OFFSET_PX
                y = 0f
            },
        )
        return MotionEvent.obtain(
            0L,
            0L,
            MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2,
            properties,
            coordinates,
            0,
            0,
            1f,
            1f,
            0,
            0,
            0,
            0,
        )
    }

    private class RecordingLinearLayout(context: Context) : LinearLayout(context) {
        val disallowIntercepts = mutableListOf<Boolean>()

        override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
            disallowIntercepts += disallowIntercept
            super.requestDisallowInterceptTouchEvent(disallowIntercept)
        }
    }

    private companion object {
        const val PEREK_ID = 11
        const val HORIZONTAL_DRAG_PX = 200f
        const val SECOND_POINTER_OFFSET_PX = 20f
    }
}
