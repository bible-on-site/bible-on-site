package com.tanah.daily929.dev

import android.view.ViewGroup
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Job
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Lifecycle regression coverage for asynchronous store publications racing gallery teardown. */
@RunWith(AndroidJUnit4::class)
class PerekIllustrationGalleryDetachTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** Starts with an empty process-wide store so the controlled publication is the first load trigger. */
    @Before
    fun resetStoreBeforeTest() {
        resetPerekIllustrationStore()
    }

    /** A publication posted before detach, but delivered after it, must not restart pixel loading. */
    @Test
    fun queuedStorePublicationAfterDetachDoesNotRestartPixelLoad() {
        val scenario = ActivityScenario.launch(MinimalScaffoldActivity::class.java)
        try {
            var host: MinimalScaffoldActivity? = null
            var galleryView: PerekIllustrationGalleryView? = null
            scenario.onActivity { activity ->
                host = activity
                val created = PerekIllustrationGalleryView(activity)
                galleryView = created
                activity.addContentView(
                    created,
                    ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
                )
                created.bind(PEREK_ID)
            }
            instrumentation.waitForIdleSync()
            val activity = checkNotNull(host)
            val gallery = checkNotNull(galleryView)
            assertTrue(gallery.isAttachedToWindow)
            instrumentation.runOnMainSync {
                assertNull(frameLoadJob(gallery))
            }

            val publicationQueued = CountDownLatch(1)
            val uiCompleted = CountDownLatch(1)
            val publicationArrived = AtomicBoolean(false)
            activity.runOnUiThread {
                try {
                    publicationArrived.set(publicationQueued.await(UI_GUARD_SECONDS, TimeUnit.SECONDS))
                    if (publicationArrived.get()) (gallery.parent as? ViewGroup)?.removeView(gallery)
                } finally {
                    uiCompleted.countDown()
                }
            }
            try {
                publishPerekIllustrationFixture(
                    count = 2,
                    keyPrefix = "$DETACHED_KEY_PREFIX-${UUID.randomUUID()}",
                )
            } finally {
                publicationQueued.countDown()
            }

            assertTrue(uiCompleted.await(UI_GUARD_SECONDS, TimeUnit.SECONDS))
            assertTrue(publicationArrived.get())
            instrumentation.waitForIdleSync()

            var attached = true
            var restartedLoad = true
            instrumentation.runOnMainSync {
                attached = gallery.isAttachedToWindow
                restartedLoad = frameLoadJob(gallery) != null
            }
            assertFalse(attached)
            assertFalse("detached gallery restarted its pixel load", restartedLoad)
        } finally {
            scenario.close()
        }
    }

    /** Leaves no fixture metadata in the process-wide store. */
    @After
    fun resetStore() {
        resetPerekIllustrationStore()
    }

    /**
     * Reads the frame's current pixel-load job. A detached gallery's resource use is not
     * user-visible, so this lifecycle regression probe intentionally inspects the frame.
     */
    private fun frameLoadJob(gallery: ViewGroup): Job? {
        val frame = checkNotNull(gallery.getChildAt(0)) { "gallery frame is missing" }
        val loadJob = frame.javaClass.getDeclaredField("loadJob")
        loadJob.isAccessible = true
        return loadJob.get(frame) as Job?
    }

    private companion object {
        const val PEREK_ID = 11
        const val DETACHED_KEY_PREFIX = "android-test-detached"
        const val UI_GUARD_SECONDS = 5L
    }
}
