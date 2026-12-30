package com.tanah.daily929.dev

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.illustrations.DARK_FRAME
import com.tanah.daily929.dev.reader.illustrations.LIGHT_FRAME
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationImageLoader
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Injected-gesture matrix between the gallery, the chapter scroll, the page carousel and selection. */
@RunWith(AndroidJUnit4::class)
class PerekIllustrationGalleryUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val context: Context = instrumentation.targetContext

    /** The app goes offline and starts empty so no prior test or live refresh can replace the fixture metadata. */
    @Before
    fun isolateStoreAndGoOffline() {
        assumeTrue(context.packageName.endsWith(".internal") || context.packageName.endsWith(".production"))
        setNetwork(device, enabled = false)
        resetPerekIllustrationStore()
    }

    /** Leaves both the process-wide fixture store and the device network as other suites expect them. */
    @After
    fun resetStoreAndRestoreNetwork() {
        resetPerekIllustrationStore()
        setNetwork(device, enabled = true)
    }

    /** Both drag directions step the gallery only. */
    @Test
    fun gallerySwipesStepThroughImagesWithoutTurningThePerek() {
        openPerekWithGallery(device, context, count = 3)

        swipeAcross(device, gallery(device), leftward = true)
        awaitPosition(device, "2/3")
        swipeAcross(device, gallery(device), leftward = false)
        awaitPosition(device, "1/3")

        assertPerek(device, OPENED_PEREK)
    }

    /** The boundary still belongs to the gallery. */
    @Test
    fun swipingPastTheFirstImageDoesNotTurnThePerek() {
        openPerekWithGallery(device, context, count = 3)

        swipeAcross(device, gallery(device), leftward = false)
        device.waitForIdle()

        awaitPosition(device, "1/3")
        assertPerek(device, OPENED_PEREK)
    }

    /** Accessible controls. */
    @Test
    fun stepButtonsMirrorTheSwipeAndDisableAtTheEnds() {
        openPerekWithGallery(device, context, count = 2)
        assertTrue(!resource(device, PREVIOUS_BUTTON).isEnabled)

        resource(device, NEXT_BUTTON).click()
        awaitPosition(device, "2/2")

        assertTrue(!resource(device, NEXT_BUTTON).isEnabled)
        resource(device, PREVIOUS_BUTTON).click()
        awaitPosition(device, "1/2")
    }

    /** The user-visible missing-image fallback is typeset in the bundled regular face. */
    @Test
    fun unavailableIllustrationStateUsesBundledRegularFace() {
        openPerekWithGallery(
            device, context, count = 2,
            keyPrefix = "android-test/unavailable-face",
            cachedCount = 1,
        )
        resource(device, NEXT_BUTTON).click()
        awaitPosition(device, "2/2")
        assertTrue(
            "missing-image fallback did not render",
            device.wait(Until.hasObject(By.text(UNAVAILABLE_COPY)), TIMEOUT_MS),
        )
        val activity = checkNotNull(instrumentation.resumedActivity())
        instrumentation.runOnMainSync {
            val gallery = checkNotNull(activity.findViewById<View>(R.id.PerekIllustrationsCarousel))
            val fallback = checkNotNull(
                gallery.findInTree<TextView> { it.text.toString() == UNAVAILABLE_COPY },
            )
            assertEquals(AlHeperekFace.Regular.load(context), fallback.typeface)
        }
    }

    /** Live uiMode changes repaint the gallery while the same activity instance survives. */
    @Test
    fun liveNightModeChangeRepaintsGalleryWithoutRecreatingActivity() {
        openPerekWithGallery(device, context, count = 2)
        val activity = checkNotNull(instrumentation.resumedActivity())
        val initialNightMode = nightMode(device)
        try {
            setNightMode(device, NIGHT_MODE_NO)
            awaitPerekIllustrationGalleryPalette(
                instrumentation,
                activity,
                dark = false,
                frame = LIGHT_FRAME,
                timeoutMs = TIMEOUT_MS,
            )

            setNightMode(device, NIGHT_MODE_YES)
            awaitPerekIllustrationGalleryPalette(
                instrumentation,
                activity,
                dark = true,
                frame = DARK_FRAME,
                timeoutMs = TIMEOUT_MS,
            )
            assertTrue("activity was recreated entering night mode", instrumentation.resumedActivity() === activity)

            setNightMode(device, NIGHT_MODE_NO)
            awaitPerekIllustrationGalleryPalette(
                instrumentation,
                activity,
                dark = false,
                frame = LIGHT_FRAME,
                timeoutMs = TIMEOUT_MS,
            )
            assertTrue("activity was recreated leaving night mode", instrumentation.resumedActivity() === activity)
        } finally {
            setNightMode(device, initialNightMode)
        }
    }

    /** Vertical intent is chapter scrolling. */
    @Test
    fun verticalDragStartingOnTheGalleryScrollsTheChapter() {
        openPerekWithGallery(device, context, count = 3)
        val before = gallery(device).visibleBounds

        device.swipe(before.centerX(), before.centerY(), before.centerX() + 20, before.centerY() - 300, 30)
        device.waitForIdle()

        val after = device.findObject(By.res(AUTOMATION_PACKAGE, GALLERY))
        val scrolled = after == null || after.visibleBounds.bottom < before.bottom
        assertTrue("chapter did not scroll: $before -> ${after?.visibleBounds}", scrolled)
        // The reader hides its title bar while scrolled; a turned page would have no gallery position.
        awaitPosition(device, "1/3")
    }

    /** A lone image does not claim horizontal gestures. */
    @Test
    fun singleImageLeavesHorizontalSwipesToTheCarousel() {
        openPerekWithGallery(device, context, count = 1)
        assertTrue(!device.hasObject(By.res(AUTOMATION_PACKAGE, NEXT_BUTTON)))

        swipeAcross(device, gallery(device), leftward = false)

        assertPerek(device, PREVIOUS_PEREK)
    }

    /** Neighbouring gestures keep working beside the gallery. */
    @Test
    fun swipeOnScriptureStillTurnsThePerekAndLongPressStillSelects() {
        openPerekWithGallery(device, context, count = 3)
        swipeAcross(device, gallery(device), leftward = true)
        awaitPosition(device, "2/3")

        resource(device, PASUK_TEXT).longClick()
        assertNotNull(resource(device, "SelectionCountLabel"))
        resource(device, "SelectionBackButton").click()
        assertTrue(device.wait(Until.gone(By.res(AUTOMATION_PACKAGE, "SelectionBar")), TIMEOUT_MS))
        swipeAcross(device, resource(device, PASUK_TEXT), leftward = false)

        assertPerek(device, PREVIOUS_PEREK)
    }
}

private fun nightMode(device: UiDevice): String =
    device.executeShellCommand("cmd uimode night").substringAfter(':').trim()

private fun setNightMode(device: UiDevice, mode: String) {
    device.executeShellCommand("cmd uimode night $mode")
}

private fun setNetwork(device: UiDevice, enabled: Boolean) {
    val verb = if (enabled) "enable" else "disable"
    device.executeShellCommand("svc wifi $verb")
    device.executeShellCommand("svc data $verb")
}

private fun openPerekWithGallery(
    device: UiDevice,
    context: Context,
    count: Int,
    keyPrefix: String = "android-test",
    cachedCount: Int = count,
) {
    context.startActivity(
        Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/11"))
            .setPackage(context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
    )
    assertPerek(device, OPENED_PEREK)
    publishFixture(context, count, keyPrefix, cachedCount)
    resource(device, GALLERY)
    if (count > 1) awaitPosition(device, "1/$count")
}

/** Seeds image-cache entries so cached fixture images render without any asset server. */
private fun publishFixture(context: Context, count: Int, keyPrefix: String, cachedCount: Int) {
    val directory = File(context.cacheDir, PerekIllustrationImageLoader.CACHE_DIRECTORY)
    directory.mkdirs()
    for (illustration in perekIllustrationFixture(count, keyPrefix).take(cachedCount)) {
        val key = illustration.variants.single().s3Key
        writePerekIllustrationWebpFixture(PerekIllustrationImageLoader.cacheFile(directory, key), illustration.id)
    }
    publishPerekIllustrationFixture(count, keyPrefix)
}

private fun resource(device: UiDevice, name: String): UiObject2 {
    val found = device.wait(Until.findObject(By.res(AUTOMATION_PACKAGE, name)), TIMEOUT_MS)
    assertNotNull("$name is missing", found)
    return found
}

private fun gallery(device: UiDevice) = resource(device, GALLERY)

/** [leftward] drags the finger right-to-left. */
private fun swipeAcross(device: UiDevice, target: UiObject2, leftward: Boolean) {
    val bounds = target.visibleBounds
    val near = bounds.left + bounds.width() / 8
    val far = bounds.right - bounds.width() / 8
    val y = bounds.top + bounds.height() / 3
    device.swipe(if (leftward) far else near, y, if (leftward) near else far, y, 20)
}

private fun awaitPosition(device: UiDevice, expected: String) {
    assertTrue(
        "position never became $expected",
        device.wait(
            Until.hasObject(By.res(AUTOMATION_PACKAGE, "PerekIllustrationPosition").text(expected)),
            TIMEOUT_MS,
        ),
    )
}

private fun assertPerek(device: UiDevice, title: String) {
    device.wait(Until.hasObject(By.res(AUTOMATION_PACKAGE, "PerekSource").text(title)), TIMEOUT_MS)
    assertEquals(title, resource(device, "PerekSource").text)
}

private const val GALLERY = "PerekIllustrationsCarousel"
private const val PREVIOUS_BUTTON = "PreviousIllustrationButton"
private const val NEXT_BUTTON = "NextIllustrationButton"
private const val PASUK_TEXT = "PasukText"
private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
private const val OPENED_PEREK = "בראשית יא"
private const val PREVIOUS_PEREK = "בראשית י"
private const val TIMEOUT_MS = 20_000L
private const val UNAVAILABLE_COPY = "האיור אינו זמין כרגע"
private const val NIGHT_MODE_NO = "no"
private const val NIGHT_MODE_YES = "yes"
