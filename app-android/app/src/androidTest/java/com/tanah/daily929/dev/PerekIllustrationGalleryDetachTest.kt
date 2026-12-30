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
import org.junit.After
import org.junit.Assert.assertFalse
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
        ActivityScenario.launch(MinimalScaffoldActivity::class.java).use { scenario ->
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
            var initialLoadPresent = true
            instrumentation.runOnMainSync {
                initialLoadPresent = perekIllustrationFrameLoadJob(gallery) != null
            }
            assertFalse(initialLoadPresent)

            val publicationCompleted = CountDownLatch(1)
            val detachCompleted = CountDownLatch(1)
            val publicationArrived = AtomicBoolean(false)
            activity.runOnUiThread {
                try {
                    publicationArrived.set(publicationCompleted.await(UI_GUARD_SECONDS, TimeUnit.SECONDS))
                    if (publicationArrived.get()) (gallery.parent as? ViewGroup)?.removeView(gallery)
                } finally {
                    detachCompleted.countDown()
                }
            }
            try {
                publishPerekIllustrationFixture(
                    count = 2,
                    keyPrefix = "$DETACHED_KEY_PREFIX-${UUID.randomUUID()}",
                )
            } finally {
                publicationCompleted.countDown()
            }

            assertTrue(detachCompleted.await(UI_GUARD_SECONDS, TimeUnit.SECONDS))
            assertTrue(publicationArrived.get())
            instrumentation.waitForIdleSync()

            var attached = true
            var restartedLoad = true
            instrumentation.runOnMainSync {
                attached = gallery.isAttachedToWindow
                restartedLoad = perekIllustrationFrameLoadJob(gallery) != null
            }
            assertFalse(attached)
            assertFalse("detached gallery restarted its pixel load", restartedLoad)
        }
    }

    /** Leaves no fixture metadata in the process-wide store. */
    @After
    fun resetStore() {
        resetPerekIllustrationStore()
    }

    private companion object {
        const val PEREK_ID = 11
        const val DETACHED_KEY_PREFIX = "android-test-detached"
        const val UI_GUARD_SECONDS = 5L
    }
}
