package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val CURRENT_PREFERENCES_FIXTURE = "maui-shared-preferences.current.xml"
private const val LEGACY_PREFERENCES_FIXTURE = "maui-shared-preferences.legacy.xml"
private const val DOUBLE_PROBE_FIXTURE = "maui-double-wire-probe.xml"
private const val CURRENT_NAMES_FIXTURE = "bookmarked-perek-names.current.json"
private const val XML_PROLOG = "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n"
private const val EXPECTED_NAMES_JSON =
    """{"2":"\u05DE\u05D3\u05D5\u05E8\u05EA \u0026 \u0022quoted\u0022 \u003Ctag\u003E","42":"\u05D1\u05E8\u05D0\u05E9\u05D9\u05EA \u05D9 \u05D0"}"""
private const val EXPECTED_NAMES_JSON_LENGTH = 138
private const val EXPECTED_PREFERENCE_KEY_COUNT = 38

/** Golden coverage for byte shapes captured from MAUI Essentials 11.0.20 on Android. */
class LegacyMauiGoldenFixturesTest {
    /** Verifies the exact XML serialization frame produced by Android SharedPreferences. */
    @Test
    fun `golden XML fixtures preserve the real SharedPreferences byte frame`() {
        for (fixture in listOf(CURRENT_PREFERENCES_FIXTURE, LEGACY_PREFERENCES_FIXTURE, DOUBLE_PROBE_FIXTURE)) {
            val text = MigrationFixtureResources.text(fixture)

            assertTrue(fixture, text.startsWith(XML_PROLOG + "<map>\n"))
            assertFalse(fixture, text.contains('\r'))
            assertTrue(fixture, text.contains("\n    <"))
            assertTrue(fixture, text.endsWith("</map>\n"))
        }
    }

    /** Verifies every migration-critical and migration-relevant fixture key survives XML decoding. */
    @Test
    fun `current golden preferences decode the complete migration key inventory`() {
        val fixture = MigrationFixtureResources.text(CURRENT_PREFERENCES_FIXTURE)
        val preferences = LegacyAndroidSharedPreferences.parse(fixture)

        assertEquals(EXPECTED_PREFERENCE_KEY_COUNT, Regex("name=").findAll(fixture).count())
        for (key in expectedPreferenceKeys) {
            assertTrue("missing key $key", preferences.containsKey(key))
        }
        assertEquals(1, preferences.getInt("perekToLoad", 0))
        assertEquals(42, preferences.getInt("lastLearntPerek", -1))
        assertEquals(7, preferences.getInt("inlineCommentaryLimit", 0))
        assertEquals(1, preferences.getInt("inAppBackButton", 0))
        assertFalse(preferences.getBoolean("qriynotEnabled", true))
        assertTrue(preferences.getBoolean("masoraMenuEnabled", false))
        assertEquals(1_766_000_000_001L, preferences.getLong("cloudSyncFloor.v1", 0L))
    }

    /** Verifies Hebrew text, XML entities, empty strings, and MAUI's double-as-string encodings. */
    @Test
    fun `current golden preferences decode escaped strings and typed values`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            MigrationFixtureResources.text(CURRENT_PREFERENCES_FIXTURE),
        )

        assertEquals("חב\"ד", preferences.getString("aliyahCustom"))
        assertEquals("א&<", preferences.getString("divineNameMaskElohimCustom"))
        assertEquals("", preferences.getString("divineNameMaskYhwhCustom"))
        assertEquals("00000000000000000000000000000000", preferences.getString("cloudSyncDeviceId"))
        assertEquals(1.25, preferences.getMauiDouble("fontFactor", 0.0), 0.0)
        assertEquals(0.65, preferences.getMauiDouble("readingLetterSpacing", 0.0), 0.0)
        assertEquals(100.0, preferences.getMauiDouble("pasukFontPercent", 0.0), 0.0)
        assertEquals(112.5, preferences.getMauiDouble("perushFontPercent", 0.0), 0.0)
        assertEquals(87.5, preferences.getMauiDouble("articleFontPercent", 0.0), 0.0)
        assertEquals(1.5, preferences.getMauiDouble("recitationSpeed", 0.0), 0.0)
        assertEquals(0.75, preferences.getMauiDouble("recitationVolume", 0.0), 0.0)
        assertEquals(0.5, preferences.getMauiDouble("lessonsVolume", 0.0), 0.0)
        assertEquals(0.25, preferences.getMauiDouble("effectsVolume", 0.0), 0.0)
        assertEquals(250.0, preferences.getMauiDouble("recitationVersePauseMs", 0.0), 0.0)
    }

    /** Verifies the exact Compact-JSON-on-one-line shape written by System.Text.Json. */
    @Test
    fun `bookmark names fixture preserves ASCII escaped JSON without BOM or trailing newline`() {
        val bytes = MigrationFixtureResources.bytes(CURRENT_NAMES_FIXTURE)
        val text = bytes.toString(Charsets.UTF_8)

        assertEquals(EXPECTED_NAMES_JSON_LENGTH, bytes.size)
        assertEquals(EXPECTED_NAMES_JSON, text)
        assertNotEquals(0xEF, bytes.first().toInt() and 0xff)
        assertNotEquals('\n'.code.toByte(), bytes.last())
        assertNotEquals('\r'.code.toByte(), bytes.last())
    }

    /** Verifies exact MAUI double spellings and .NET-compatible NaN/infinity reads. */
    @Test
    fun `double wire probe captures integral exponent and nonfinite spellings`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            MigrationFixtureResources.text(DOUBLE_PROBE_FIXTURE),
        )

        assertEquals("1", preferences.getString("wireProbe.double.integral"))
        assertEquals("0.65", preferences.getString("wireProbe.double.fraction"))
        assertEquals("1E-07", preferences.getString("wireProbe.double.smallExponent"))
        assertEquals("1E+20", preferences.getString("wireProbe.double.largeExponent"))
        assertEquals("NaN", preferences.getString("wireProbe.double.nan"))
        assertEquals("Infinity", preferences.getString("wireProbe.double.positiveInfinity"))
        assertEquals("-Infinity", preferences.getString("wireProbe.double.negativeInfinity"))
        assertEquals(1.0, preferences.getMauiDouble("wireProbe.double.integral", 0.0), 0.0)
        assertEquals(0.65, preferences.getMauiDouble("wireProbe.double.fraction", 0.0), 0.0)
        assertEquals(1e-7, preferences.getMauiDouble("wireProbe.double.smallExponent", 0.0), 0.0)
        assertEquals(1e20, preferences.getMauiDouble("wireProbe.double.largeExponent", 0.0), 0.0)
        assertTrue(preferences.getMauiDouble("wireProbe.double.nan", 0.0).isNaN())
        assertEquals(
            Double.POSITIVE_INFINITY,
            preferences.getMauiDouble("wireProbe.double.positiveInfinity", 0.0),
            0.0,
        )
        assertEquals(
            Double.NEGATIVE_INFINITY,
            preferences.getMauiDouble("wireProbe.double.negativeInfinity", 0.0),
            0.0,
        )
    }

    private val expectedPreferenceKeys = setOf(
        "perekToLoad",
        "lastLearntPerek",
        "inlineCommentaryLimit",
        "qriynotEnabled",
        "masoraMenuEnabled",
        "taamimMode",
        "aliyahCustom",
        "haftaraCustom",
        "fontFactor",
        "readingLetterSpacing",
        "pasukFontPercent",
        "perushFontPercent",
        "articleFontPercent",
        "divineNameMaskingEnabled",
        "divineNameMaskElohim",
        "divineNameMaskElohimCustom",
        "divineNameMaskYhwh",
        "divineNameMaskYhwhCustom",
        "divineNameMaskEl",
        "divineNameMaskShaddai",
        "divineNameMaskShaddaiCustom",
        "recitationSpeed",
        "recitationVolume",
        "lessonsVolume",
        "effectsVolume",
        "recitationVersePauseMs",
        "recitationAutoScroll",
        "dailyPerekPushEnabled",
        "systemNotificationsEnabled",
        "bookmarkedPerakim",
        "bookmarkedPerekNames",
        "inAppBackButton",
        "cloudSyncDeviceId",
        "cloudSyncStamps.v1",
        "cloudSyncFloor.v1",
        "RecentSearches.v1",
        "push.pending_unsubscribe",
        "reminder.cancel_pending",
    )
}
