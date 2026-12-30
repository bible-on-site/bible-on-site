package com.tanah.daily929.dev

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.reminders.DailyReminderPreferences
import com.tanah.daily929.dev.reminders.DailyReminderReceiver
import com.tanah.daily929.dev.reminders.DailyReminderScheduler
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Daily-perek reminders against the real OS: opt-in, delivery and tap routing. */
@RunWith(AndroidJUnit4::class)
class DailyReminderUiAutomatorTest {
    private val app = ReminderDevice()
    private val instrumentation = app.instrumentation
    private val device = app.device
    private val context = app.context
    private val store = app.store
    private val notifications = app.notifications

    /** Starts each check opted out, permitted and with an empty window. */
    @Before
    fun resetReminders() {
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, Manifest.permission.POST_NOTIFICATIONS)
        store.putString("push.legacy_daily_retired", "1")
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false)
        store.putString(RECORDS_KEY, "")
        notifications.cancelAll()
    }

    /** Opts out again so no alarm outlives the check. */
    @After
    fun disableReminders() {
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false)
        DailyReminderScheduler(context).refresh({ error("A disabled reminder never reads the schedule") })
        notifications.cancelAll()
        device.pressHome()
    }

    /** AC-3: a delivered notification, tapped from the shade on the home screen, opens its perek. */
    @Test
    fun tappingDeliveredReminderOpensItsPerek() {
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, true)
        val now = System.currentTimeMillis()
        store.putString(RECORDS_KEY, "$PEREK,${now - 1},${now + HOUR_MS},false")

        context.sendBroadcast(
            Intent(context, DailyReminderReceiver::class.java)
                .setAction(DailyReminderScheduler.ACTION_DELIVER)
                .putExtra("perek", PEREK)
                .putExtra("time", now - 1)
                .putExtra("source", SOURCE),
        )
        app.awaitTrue("reminder posted") { notifications.activeNotifications.any { it.id == NOTIFICATION_ID } }
        device.pressHome()
        device.openNotification()
        app.await(By.textContains(SOURCE)).click()

        assertEquals(PEREK, app.awaitDisplayedPerek())
    }

    /** AC-1: opting in arms the whole rolling window from the bundled schedule. */
    @Test
    fun optingInArmsRollingWindow() {
        app.openReminderSettings().click()

        app.awaitTrue("window armed") { app.armedPerakim() == WINDOW }
        assertEquals(true, store.getBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false))
    }
}

/** Device-level steps shared by the daily reminder checks. */
private class ReminderDevice {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val device: UiDevice = UiDevice.getInstance(instrumentation)
    val context = instrumentation.targetContext
    val store = AndroidPreferenceKeyValueStore(context)
    val notifications = checkNotNull(context.getSystemService(NotificationManager::class.java))

    fun armedPerakim(): Int = store.getString(RECORDS_KEY, "").lines().count(String::isNotBlank)

    fun relaunch() {
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
    }

    fun openReminderSettings(): UiObject2 {
        relaunch()
        await(By.res(AUTOMATION_PACKAGE, "HomePreferences")).click()
        await(By.res(AUTOMATION_PACKAGE, "SettingsPerekRow")).click()
        return reminderSwitch()
    }

    fun reminderSwitch(): UiObject2 {
        // The MAUI section order places notifications below the fold, so the
        // preferences page scrolls the switch into view before reading it.
        UiScrollable(UiSelector().scrollable(true)).scrollIntoView(
            UiSelector().resourceId("$AUTOMATION_PACKAGE:id/DailyPerekPushSwitch"),
        )
        return await(By.res(AUTOMATION_PACKAGE, "DailyPerekPushSwitch"))
    }

    fun awaitDisplayedPerek(): Int {
        val surface = instrumentation.awaitReaderSurface(WAIT_MS)
        assertNotNull("Reader never opened", surface)
        return checkNotNull(surface).displayedPerekId
    }

    fun await(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), WAIT_MS)) { "Missing UI node: $selector" }

    fun awaitTrue(what: String, condition: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + WAIT_MS
        while (!condition()) {
            check(SystemClock.uptimeMillis() < deadline) { "Timed out waiting for $what" }
            SystemClock.sleep(POLL_MS)
        }
    }
}

private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
private const val RECORDS_KEY = "reminder.native_occurrences"
private const val PEREK = 154
private const val NOTIFICATION_ID = 420_000 + PEREK
private const val SOURCE = "reminder-tap-check"
private const val WINDOW = 48
private const val HOUR_MS = 3_600_000L
private const val WAIT_MS = 15_000L
private const val POLL_MS = 100L
