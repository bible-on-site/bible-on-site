package com.tanah.daily929.dev

import android.content.Intent
import android.content.pm.PackageManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.sync.PreferencesSyncLane
import com.tanah.daily929.dev.sync.androidPreferencesSyncLane
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the contact, donations, bulletin and terms pages with the network off (misc-screens). */
@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 30)
class MiscScreensUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val recorder = MiscScreensExternalActionRecorder()
    private var wasAirplaneModeOn = false

    /** Goes offline and intercepts every intent that would leave the app. */
    @Before
    fun goOffline() {
        harness.assumeProductShellLane()
        wasAirplaneModeOn = device.executeShellCommand("cmd connectivity airplane-mode").trim() == "enabled"
        device.executeShellCommand("cmd connectivity airplane-mode enable")
        instrumentation.addMonitor(recorder)
    }

    /** Restores connectivity as it was before the test. */
    @After
    fun restoreNetwork() {
        instrumentation.removeMonitor(recorder)
        if (!wasAirplaneModeOn) device.executeShellCommand("cmd connectivity airplane-mode disable")
    }

    /** AC-1: WhatsApp, Telegram and email each hand off their own target. */
    @Test
    fun contactChannelsHandOffToTheirExternalTargets() {
        openFromHome("HomeContact")

        tap(UiSelector().text("לחצו כאן"))
        assertHandOff(Intent.ACTION_VIEW, "https://wa.me/37257078640")
        tap(UiSelector().textContains("@BibleOnSite"))
        assertHandOff(Intent.ACTION_VIEW, "https://t.me/BibleOnSite")
        tap(UiSelector().text("tanah.site@gmail.com"))
        assertHandOff(
            Intent.ACTION_SENDTO,
            "mailto:tanah.site@gmail.com?subject=%D7%A4%D7%A0%D7%99%D7%94%20%D7%9E%D7%9C%D7%95%D7%9E%D7%93",
        )
    }

    /** AC-2 (appeal only): the appeal renders offline and its action leads to Contact inside the app. */
    @Test
    fun donationAppealRendersOfflineAndLeadsToContact() {
        openFromHome("HomeDonations")

        assertVisible(UiSelector().textContains("איננו מציגים פרסומות"))
        assertVisible(UiSelector().textContains("תודה רבה על תמיכתכם"))
        tap(UiSelector().textContains("למתן תרומה"))

        assertVisible(UiSelector().text("יצירת קשר"))
        assertNull(recorder.next(ADAPTIVE_INTERACTION_TIMEOUT_MS / 4))
    }

    /** AC-3: every join button opens the first-party production join route. */
    @Test
    fun bulletinJoinButtonsOpenFirstPartyRoutes() {
        openFromHome("HomeBulletin")

        listOf("Telegram" to "telegram", "Whatsapp" to "whatsapp", "Email" to "email").forEach { (id, route) ->
            tap(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/BulletinJoin$id"))
            assertHandOff(Intent.ACTION_VIEW, "https://xn--febl3a.com/bulletin/$route/join")
        }
    }

    /** AC-4: the no-ads, no-ad-id and on-device claims shown in Terms hold for the installed package. */
    @Test
    fun privacyClaimsMatchTheInstalledPackage() {
        openFromHome("HomeTerms")
        assertVisible(UiSelector().textContains("איסוף מזהי פרסום והתאמה אישית של פרסום מושבתים"))
        assertVisible(UiSelector().textContains("העדפות הלימוד נשמרות במכשיר"))

        val context = harness.context
        val permissions = context.packageManager
            .getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
            .requestedPermissions.orEmpty()
        assertEquals(emptyList<String>(), permissions.filter { "AD_ID" in it || "ADSERVICES" in it })

        val metaData = context.packageManager
            .getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
            .metaData
        assertNotNull(metaData)
        listOf("adid_collection_enabled", "default_allow_ad_personalization_signals").forEach { flag ->
            assertFalse(metaData.getBoolean("google_analytics_$flag", true))
        }
        val adSdk = runCatching { Class.forName("com.google.android.gms.ads.MobileAds") }
        assertNull(adSdk.getOrNull())
        val syncLane = androidPreferencesSyncLane(context) { "device" }
        val expectsFirebaseLane = harness.targetPackage.endsWith(".production") || BuildConfig.FIREBASE_EMULATOR_ENABLED
        if (expectsFirebaseLane) {
            assertNotSame(PreferencesSyncLane.Unauthenticated, syncLane)
        } else {
            assertSame(PreferencesSyncLane.Unauthenticated, syncLane)
        }
    }

    private fun openFromHome(tile: String) {
        harness.launchHome()
        tap(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/$tile"))
        device.wait(Until.gone(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_HOME_SCROLL)), ADAPTIVE_INTERACTION_TIMEOUT_MS)
    }

    private fun assertVisible(selector: UiSelector) {
        val target = device.findObject(selector)
        if (!target.waitForExists(ADAPTIVE_INTERACTION_TIMEOUT_MS)) {
            // scrollIntoView stops at the first swipe Compose reports no scroll event for, so keep swiping.
            val page = UiScrollable(UiSelector().scrollable(true))
            var swipes = 0
            while (!target.exists() && swipes++ < MAX_SWIPES) page.scrollForward()
        }
        check(target.exists()) { "Missing $selector" }
    }

    private fun tap(selector: UiSelector) {
        assertVisible(selector)
        device.findObject(selector).click()
    }

    private fun assertHandOff(action: String, url: String) {
        assertEquals(action to url, recorder.next(ADAPTIVE_INTERACTION_TIMEOUT_MS))
    }

    private companion object {
        const val MAX_SWIPES = 8
    }
}
