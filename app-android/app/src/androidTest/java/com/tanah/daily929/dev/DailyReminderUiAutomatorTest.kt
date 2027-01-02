package com.tanah.daily929.dev

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.SystemClock
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.catalog.LearningDay
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.reminders.DailyReminderPreferences
import com.tanah.daily929.dev.reminders.DailyReminderReceiver
import com.tanah.daily929.dev.reminders.DailyReminderScheduler
import com.tanah.daily929.dev.shell.ShellStartupBinder
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Daily-perek reminders against the real OS: offline planning, permission recovery and tap routing. */
@RunWith(AndroidJUnit4::class)
class DailyReminderUiAutomatorTest {
    private val app = ReminderDevice()
    private val device = app.device
    private val context = app.context
    private val store = app.store
    private val notifications = app.notifications

    /** Starts standalone checks and seeding probes opted out, permitted and with an empty window. */
    @Before
    fun resetReminders() {
        if (reminderPhase() in PRESERVE_SETUP_PHASES) return
        if (reminderPhase() != PHASE_BLOCKED_DENIED) {
            app.grantNotificationPermission()
        }
        store.putString("push.legacy_daily_retired", "1")
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false)
        store.putString(RECORDS_KEY, "")
        notifications.cancelAll()
    }

    /** Opts out again so no alarm outlives standalone checks and terminal probes. */
    @After
    fun disableReminders() {
        if (reminderPhase() in SKIP_CLEANUP_PHASES) return
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false)
        val finished = CountDownLatch(1)
        DailyReminderScheduler(context).refresh(
            { error("A disabled reminder never reads the schedule") },
            finished::countDown,
        )
        assertTrue(
            "reminder cleanup did not finish",
            finished.await(CLEANUP_TIMEOUT_MS, TimeUnit.MILLISECONDS),
        )
        notifications.cancelAll()
        device.pressHome()
    }

    /** AC-1 and AC-2: airplane-mode opt-in arms exact bundled-schedule study mornings. */
    @Test
    fun optingInOfflineArmsExactRollingStudyWindow() = optInOfflineAndValidate()

    /** Host-driven probes for evidence that must cross a real process or device restart. */
    @Test
    fun probeDailyReminderPhase() {
        val probePhase = reminderPhase()
        assumeTrue("host-driven reminder probes require a phase", probePhase != null)
        when (probePhase) {
            PHASE_BLOCKED_DENIED -> verifyBlockedDeniedState()
            PHASE_OFFLINE_ARM -> optInOfflineAndValidate()
            PHASE_VALIDATE_WINDOW -> validateStudyWindow(context, app.awaitWindowRecords(), earliestNotifyAt = 0)
            PHASE_SEED_TAP -> seedDeliveredReminder()
            PHASE_PERMISSION_OPT_IN -> optInThroughSettingsAndValidate()
            PHASE_VERIFY_REVOKED -> verifyRevokedState()
            PHASE_VERIFY_RESTORED -> verifyRestoredState()
            else -> error("Unknown reminder phase: ${reminderPhase()}")
        }
    }

    private fun optInOfflineAndValidate() = withReminderAirplaneMode(app) {
        optInThroughSettingsAndValidate()
    }

    private fun optInThroughSettingsAndValidate() {
        val optInStarted = System.currentTimeMillis()
        app.openReminderSettings().click()
        validateStudyWindow(context, app.awaitWindowRecords(), optInStarted)
        app.awaitTrue("system alarms armed") { app.activeDeliveryAlarms() == WINDOW }
    }

    private fun verifyBlockedDeniedState() {
        val switch = app.openReminderSettings()

        switch.click()
        app.denyPermissionPromptIfShown()

        app.await(By.text(PERMISSION_DIALOG_TITLE))
        assertFalse(store.getBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false))
        app.await(By.text(CANCEL)).click()
        assertFalse("the reminder switch turned on without notification access", app.reminderSwitch.isChecked)

        app.reminderSwitch.click()
        app.denyPermissionPromptIfShown()
        app.await(By.text(PERMISSION_DIALOG_TITLE))
        app.await(By.text(OPEN_SETTINGS)).click()
        assertTrue(
            "notification settings did not open",
            device.wait(Until.hasObject(By.pkg(SETTINGS_PACKAGE)), WAIT_MS) == true,
        )
    }

    private fun verifyRevokedState() {
        app.awaitHome()
        assertTrue(store.getBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false))
        assertEquals("alarms came back while notification access was revoked", 0, app.activeDeliveryAlarms())
    }

    private fun verifyRestoredState() {
        device.pressHome()
        app.relaunch()
        app.awaitHome()
        app.awaitTrue("re-granting did not restore the rolling window") { app.activeDeliveryAlarms() == WINDOW }
        validateStudyWindow(context, app.awaitWindowRecords(), earliestNotifyAt = 0)
    }

    private fun seedDeliveredReminder() {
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
    }

}

private fun validateStudyWindow(context: Context, records: List<ReminderOccurrence>, earliestNotifyAt: Long) {
    val payload = ShellStartupBinder.catalogRead(context).blockingRead()
    val schedule = checkNotNull(payload.schedule) { "bundled schedule unavailable" }
    assertEquals(WINDOW, records.size)
    assertEquals(records.sortedBy(ReminderOccurrence::notifyAt), records)
    assertEquals(records.size, records.map(ReminderOccurrence::perekId).distinct().size)
    records.forEach { record -> validateStudyOccurrence(record, schedule::resolveDay, earliestNotifyAt) }
}

private fun validateStudyOccurrence(
    record: ReminderOccurrence,
    resolveDay: (Int) -> LearningDay,
    earliestNotifyAt: Long,
) {
    assertTrue("a reminder was not strictly in the future", record.notifyAt > earliestNotifyAt)
    assertTenInTheMorning(record.notifyAt)
    val jerusalem = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
    val offset = LearningDateResolver.TimezoneOffsetSource { jerusalem.getOffset(it).toLong() }
    val learningDate = LearningDateResolver.learningHebrewDate(record.notifyAt, offset).toDateNumber()
    val day = resolveDay(learningDate)
    assertEquals("reminder ${record.perekId} landed outside a study day", LearningDayStatus.STUDY, day.status)
    assertEquals(record.perekId, day.perekId)
    assertEquals(LearningDateResolver.nextLearningDateChangeUtcMillis(record.notifyAt, offset), record.expiresAt)
}

private fun assertTenInTheMorning(notifyAt: Long) {
    val calendar = Calendar.getInstance().apply { timeInMillis = notifyAt }
    assertEquals(REMINDER_HOUR, calendar.get(Calendar.HOUR_OF_DAY))
    assertEquals(0, calendar.get(Calendar.MINUTE))
    assertEquals(0, calendar.get(Calendar.SECOND))
    assertEquals(0, calendar.get(Calendar.MILLISECOND))
}

private fun withReminderAirplaneMode(app: ReminderDevice, block: () -> Unit) {
    val wasEnabled = app.device.executeShellCommand("cmd connectivity airplane-mode").trim() == "enabled"
    if (!wasEnabled) {
        app.device.executeShellCommand("cmd connectivity airplane-mode enable")
    }
    app.awaitTrue("airplane mode did not engage") { reminderAirplaneModeEnabled(app.context) }
    try {
        block()
    } finally {
        if (!wasEnabled) {
            app.device.executeShellCommand("cmd connectivity airplane-mode disable")
        }
    }
}

private fun reminderAirplaneModeEnabled(context: Context): Boolean =
    Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1

private fun reminderPhase(): String? = InstrumentationRegistry.getArguments().getString(PHASE_ARGUMENT)

/** Device-level steps shared by the daily reminder checks. */
private class ReminderDevice {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val device: UiDevice = UiDevice.getInstance(instrumentation)
    val context = instrumentation.targetContext
    val store = AndroidPreferenceKeyValueStore(context)
    val notifications = checkNotNull(context.getSystemService(NotificationManager::class.java))

    fun records(): List<ReminderOccurrence> =
        store.getString(RECORDS_KEY, "").lines().mapNotNull(ReminderOccurrence::decode)

    fun awaitWindowRecords(): List<ReminderOccurrence> {
        awaitTrue("rolling window records") { records().size == WINDOW }
        return records()
    }

    fun activeDeliveryAlarms(): Int {
        val dump = device.executeShellCommand("dumpsys alarm")
        val active = dump.substringBefore(PENDING_ALARMS_HEADING)
        return active.split(DailyReminderScheduler.ACTION_DELIVER).size - 1
    }

    fun grantNotificationPermission() {
        device.executeShellCommand(
            "pm clear-permission-flags ${context.packageName} ${Manifest.permission.POST_NOTIFICATIONS} " +
                "user-set user-fixed",
        )
        device.executeShellCommand("pm grant ${context.packageName} ${Manifest.permission.POST_NOTIFICATIONS}")
        awaitTrue("notification permission grant") {
            context.packageManager.checkPermission(
                Manifest.permission.POST_NOTIFICATIONS,
                context.packageName,
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun denyPermissionPromptIfShown() {
        device.wait(
            Until.findObject(By.res(PERMISSION_CONTROLLER_PACKAGE, PERMISSION_DENY_BUTTON)),
            PERMISSION_PROMPT_MS,
        )?.click()
    }

    fun relaunch() {
        val launch = checkNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
        context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
    }

    fun openReminderSettings(): UiObject2 {
        relaunch()
        awaitHome()
        await(By.res(AUTOMATION_PACKAGE, "HomePreferences")).click()
        await(By.res(AUTOMATION_PACKAGE, "SettingsPerekRow")).click()
        return reminderSwitch
    }

    fun awaitHome() {
        await(By.res(AUTOMATION_PACKAGE, "HomePreferences"))
    }

    val reminderSwitch: UiObject2 get() {
        // The MAUI section order places notifications below the fold, so the
        // preferences page scrolls the switch into view before reading it.
        UiScrollable(UiSelector().scrollable(true)).scrollIntoView(
            UiSelector().resourceId("$AUTOMATION_PACKAGE:id/DailyPerekPushSwitch"),
        )
        return await(By.res(AUTOMATION_PACKAGE, "DailyPerekPushSwitch"))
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

private data class ReminderOccurrence(
    val perekId: Int,
    val notifyAt: Long,
    val expiresAt: Long,
) {
    companion object {
        fun decode(line: String): ReminderOccurrence? {
            val fields = line.split(',')
            if (fields.size != RECORD_FIELD_COUNT) {
                return null
            }
            val perekId = fields[0].toIntOrNull()
            val notifyAt = fields[1].toLongOrNull()
            val expiresAt = fields[2].toLongOrNull()
            return if (perekId != null && notifyAt != null && expiresAt != null) {
                ReminderOccurrence(perekId, notifyAt, expiresAt)
            } else {
                null
            }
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
private const val CLEANUP_TIMEOUT_MS = 5_000L
private const val PERMISSION_PROMPT_MS = 1_500L
private const val RECORD_FIELD_COUNT = 4
private const val PERMISSION_CONTROLLER_PACKAGE = "com.android.permissioncontroller"
private const val PERMISSION_DENY_BUTTON = "permission_deny_button"
private const val SETTINGS_PACKAGE = "com.android.settings"
private const val PERMISSION_DIALOG_TITLE = "הרשאת התראות"
private const val OPEN_SETTINGS = "פתיחת הגדרות"
private const val CANCEL = "ביטול"
private const val PENDING_ALARMS_HEADING = "  Pending alarms per uid:"
private const val REMINDER_HOUR = 10
private const val PHASE_ARGUMENT = "dailyReminderPhase"
private const val PHASE_BLOCKED_DENIED = "blocked-denied"
private const val PHASE_OFFLINE_ARM = "offline-arm"
private const val PHASE_VALIDATE_WINDOW = "validate-window"
private const val PHASE_SEED_TAP = "seed-tap"
private const val PHASE_PERMISSION_OPT_IN = "permission-opt-in"
private const val PHASE_VERIFY_REVOKED = "verify-revoked"
private const val PHASE_VERIFY_RESTORED = "verify-restored"
private val PRESERVE_SETUP_PHASES = setOf(
    PHASE_VALIDATE_WINDOW,
    PHASE_VERIFY_REVOKED,
    PHASE_VERIFY_RESTORED,
)
private val SKIP_CLEANUP_PHASES = setOf(
    PHASE_OFFLINE_ARM,
    PHASE_SEED_TAP,
    PHASE_PERMISSION_OPT_IN,
    PHASE_VERIFY_REVOKED,
    PHASE_VERIFY_RESTORED,
)
