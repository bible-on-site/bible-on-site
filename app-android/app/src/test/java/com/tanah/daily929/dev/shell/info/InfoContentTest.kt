package com.tanah.daily929.dev.shell.info

import com.tanah.daily929.dev.config.AppBuildConfiguration
import com.tanah.daily929.dev.config.AppDeviceKind
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Covers the external targets and reference copy of the information screens. */
class InfoContentTest {
    private fun configuration(build: AppBuildConfiguration) = LayeredAppConfiguration(
        buildConfiguration = build,
        deviceKind = AppDeviceKind.VIRTUAL,
        packagedValueReader = { null },
    )

    private val release = configuration(AppBuildConfiguration.RELEASE)

    /** AC-3: join buttons never hardcode a provider invitation. */
    @Test
    fun bulletinJoinsUseFirstPartyProductionRoutesInWebsiteOrder() {
        assertEquals(
            listOf(
                "https://xn--febl3a.com/bulletin/telegram/join",
                "https://xn--febl3a.com/bulletin/whatsapp/join",
                "https://xn--febl3a.com/bulletin/email/join",
            ),
            BulletinChannel.entries.map { it.joinUrl },
        )
        assertEquals(
            listOf("BulletinJoinTelegram", "BulletinJoinWhatsapp", "BulletinJoinEmail"),
            BulletinChannel.entries.map { it.automationId },
        )
    }

    /** AC-1: every contact channel has its reference target. */
    @Test
    fun contactChannelsOpenTheReferenceTargets() {
        assertEquals("https://wa.me/37257078640", InfoLink.WHATSAPP.url(release))
        assertEquals("https://t.me/BibleOnSite", InfoLink.TELEGRAM.url(release))
        assertEquals(
            "mailto:tanah.site@gmail.com?subject=%D7%A4%D7%A0%D7%99%D7%94%20%D7%9E%D7%9C%D7%95%D7%9E%D7%93",
            InfoLink.CONTACT_EMAIL.url(release),
        )
        assertEquals("mailto:tanah.site@gmail.com", InfoLink.COPYRIGHT_EMAIL.url(release))
    }

    /** Only the privacy policy is pinned to the production host. */
    @Test
    fun websitePagesFollowTheBuildLaneExceptThePrivacyPolicy() {
        val debug = configuration(AppBuildConfiguration.DEBUG)

        assertEquals("http://10.0.2.2:3001/accessibility", InfoLink.ACCESSIBILITY_STATEMENT.url(debug))
        assertEquals("http://10.0.2.2:3001/font-license.txt", InfoLink.FONT_LICENSE.url(debug))
        assertEquals("https://xn--febl3a.com/accessibility", InfoLink.ACCESSIBILITY_STATEMENT.url(release))
        assertEquals("https://xn--febl3a.com/#privacyPolicy", InfoLink.PRIVACY_POLICY.url(debug))
    }

    /** AC-4: the terms page keeps its links and privacy claims. */
    @Test
    fun termsReachEveryExternalPageAndCarryThePrivacyClaims() {
        val blocks = TermsContent.BLOCKS
        val targets = blocks.filterIsInstance<InfoBlock.Link>().map { it.target } +
            blocks.filterIsInstance<InfoBlock.Rich>().flatMap { it.spans }.mapNotNull { it.link }
        val copy = blocks.filterIsInstance<InfoBlock.Paragraph>().joinToString(" ") { it.text }

        assertEquals(
            setOf(
                InfoLink.PRIVACY_POLICY,
                InfoLink.ACCESSIBILITY_STATEMENT,
                InfoLink.FONT_LICENSE,
                InfoLink.SEFARIA,
                InfoLink.DAN_BARRY,
                InfoLink.COPYRIGHT_EMAIL,
            ),
            targets.toSet(),
        )
        assertTrue(copy.contains("אין הרשמה או חשבונות משתמשים"))
        assertTrue(copy.contains("איסוף מזהי פרסום והתאמה אישית של פרסום מושבתים"))
        assertTrue(copy.contains("ואינו מציג פרסומות"))
    }

    /** The Android terms name Al Heperek for UI and reading without advertising the old font choice. */
    @Test
    fun androidTermsDescribeAlHeperekWithoutAnAlternativeFont() {
        val copy = TermsContent.BLOCKS.filterIsInstance<InfoBlock.Paragraph>().joinToString(" ") { it.text }

        assertTrue(copy.contains("Al Heperek Font"))
        assertTrue(copy.contains("להצגת הממשק וטקסט הלימוד, ללא גופן חלופי"))
        assertFalse(copy.contains("Taamey D", ignoreCase = true))
    }
}
