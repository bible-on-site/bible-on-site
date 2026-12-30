package com.tanah.daily929.dev

import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.SystemClock
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies that running and recreated readers both use the user's current text scale. */
@RunWith(AndroidJUnit4::class)
class ReaderFontScaleUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)

    /** Changes the system scale with scripture open, then recreates again at the new scale. */
    @Test
    fun fontScaleUpdatesTextAndKeepsReaderOpenAfterRecreation() {
        val previous = device.executeShellCommand("settings get system font_scale").trim()
        val context = instrumentation.targetContext
        try {
            device.executeShellCommand("settings put system font_scale 1.0")
            context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/11"))
                    .setPackage(context.packageName)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
            )
            val original = awaitReaderAtScale(1f)
            val info = original.packageManager.getActivityInfo(original.componentName, 0)
            assertTrue(info.configChanges and ActivityInfo.CONFIG_FONT_SCALE != 0)
            val originalSize = scriptureTextSize(original)

            device.executeShellCommand("settings put system font_scale 1.5")
            val enlarged = awaitReaderAtScale(1.5f, previousActivity = original)
            assertTrue("Scripture text did not grow", scriptureTextSize(enlarged) > originalSize)

            val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(enlarged, TIMEOUT_MS))
            assertTrue("Large text did not survive recreation", scriptureTextSize(recreated) > originalSize)
        } finally {
            val command = if (previous.toFloatOrNull() == null) "settings delete system font_scale"
            else "settings put system font_scale $previous"
            device.executeShellCommand(command)
        }
    }

    private fun awaitReaderAtScale(scale: Float, previousActivity: Activity? = null): Activity {
        val deadline = SystemClock.uptimeMillis() + TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val activity = instrumentation.resumedActivity()?.takeUnless { it === previousActivity }
            if (activity != null && activity.resources.configuration.fontScale == scale &&
                scriptureTextSize(activity) > 0f
            ) {
                return activity
            }
            SystemClock.sleep(POLL_MS)
        }
        error("Reader did not load at font scale $scale")
    }

    private fun scriptureTextSize(activity: Activity): Float {
        val chapter = By.res(AUTOMATION_PACKAGE, "PerekSource").text("בראשית יא")
        assertTrue("The same perek did not reopen", device.wait(Until.hasObject(chapter), TIMEOUT_MS) == true)
        val scripture = By.res(AUTOMATION_PACKAGE, "PasukText")
        assertTrue("Scripture did not load", device.wait(Until.hasObject(scripture), TIMEOUT_MS) == true)
        var size = 0f
        instrumentation.runOnMainSync { size = activity.findViewById<TextView>(R.id.PasukText)?.textSize ?: 0f }
        return size
    }

    private companion object {
        private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        private const val TIMEOUT_MS = 15_000L
        private const val POLL_MS = 50L
    }
}
