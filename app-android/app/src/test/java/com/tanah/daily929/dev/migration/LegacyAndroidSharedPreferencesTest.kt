package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val MISSING_KEY = "missing"
private const val FALLBACK = "fallback"

/** Boundary coverage for the read-only Android SharedPreferences XML decoder. */
class LegacyAndroidSharedPreferencesTest {
    /** Verifies decoding of every primitive shape MAUI Essentials can write. */
    @Test
    fun `parse reads the Android XML primitive shapes`() {
        val preferences = LegacyAndroidSharedPreferences.parse(realisticXml)

        assertTrue(preferences.containsKey("perekToLoad"))
        assertFalse(preferences.containsKey(MISSING_KEY))
        assertEquals("text", preferences.getString("stringValue"))
        assertEquals(1, preferences.getInt("perekToLoad", 0))
        assertEquals(1_234_567_890L, preferences.getLong("longValue", 0L))
        assertEquals(0.5f, preferences.getFloat("floatValue", 0f))
        assertEquals(true, preferences.getBoolean("boolValue", false))
        assertEquals(setOf("one", "two"), preferences.getStringSet("setValue"))
    }

    /** Verifies XML entity decoding and the distinction between null, absent, and default values. */
    @Test
    fun `parse decodes entities and preserves stored null strings`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            """<map><string name="encoded">a &amp; b</string><null name="nullString" /></map>""",
        )

        assertEquals("a & b", preferences.getString("encoded"))
        assertNull(preferences.getString("nullString", FALLBACK))
        assertEquals(FALLBACK, preferences.getString(MISSING_KEY, FALLBACK))
    }

    /** Verifies missing, malformed, wrong-root, and doctype-bearing XML degrade to an empty store. */
    @Test
    fun `parse treats unreadable or hostile xml as a migration read miss`() {
        val inputs = listOf(
            null,
            "",
            "   ",
            "<map>",
            "<not-map />",
            "<!DOCTYPE map [<!ENTITY xxe SYSTEM 'file:///etc/passwd'>]><map><string name='x'>&xxe;</string></map>",
        )

        for (input in inputs) {
            val preferences = LegacyAndroidSharedPreferences.parse(input)
            assertFalse(input ?: "null", preferences.containsKey("x"))
            assertEquals(input ?: "null", 7, preferences.getInt("x", 7))
        }
    }

    /** Verifies malformed primitive payloads are ignored while valid sibling keys remain readable. */
    @Test
    fun `parse ignores malformed primitive entries without discarding the whole map`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            """
            <map>
                <int name="brokenInt" value="x" />
                <long name="brokenLong" value="x" />
                <float name="brokenFloat" value="x" />
                <boolean name="brokenBoolean" value="TRUE" />
                <int name="valid" value="3" />
            </map>
            """.trimIndent(),
        )

        assertEquals(7, preferences.getInt("brokenInt", 7))
        assertEquals(7L, preferences.getLong("brokenLong", 7L))
        assertEquals(7f, preferences.getFloat("brokenFloat", 7f))
        assertEquals(true, preferences.getBoolean("brokenBoolean", true))
        assertEquals(3, preferences.getInt("valid", 0))
    }

    /** Verifies deterministic duplicate-key behavior and wrong-typed read degradation. */
    @Test
    fun `typed getters use the last duplicate and defaults for wrong types`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            """
            <map>
                <int name="value" value="1" />
                <int name="value" value="2" />
                <string name="notInt">2</string>
            </map>
            """.trimIndent(),
        )

        assertEquals(2, preferences.getInt("value", 0))
        assertEquals(9, preferences.getInt("notInt", 9))
        assertEquals(FALLBACK, preferences.getString("value", FALLBACK))
    }

    /** Verifies MAUI's invariant string representation and whitespace/exponent parsing. */
    @Test
    fun `getMauiDouble reads invariant culture double strings`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            """
            <map>
                <string name="plain">1.25</string>
                <string name="exponent"> 1.5e2 </string>
                <string name="grouped">1,234.5</string>
                <string name="leadingDecimal">.75</string>
                <string name="trailingDecimal">2.</string>
                <string name="trailingNegative">1.5-</string>
                <string name="spacedTrailingNegative">1 -</string>
                <string name="trailingPositiveExponent">1e2+</string>
            </map>
            """.trimIndent(),
        )

        assertEquals(1.25, preferences.getMauiDouble("plain", 0.0), 0.0)
        assertEquals(150.0, preferences.getMauiDouble("exponent", 0.0), 0.0)
        assertEquals(1_234.5, preferences.getMauiDouble("grouped", 0.0), 0.0)
        assertEquals(0.75, preferences.getMauiDouble("leadingDecimal", 0.0), 0.0)
        assertEquals(2.0, preferences.getMauiDouble("trailingDecimal", 0.0), 0.0)
        assertEquals(-1.5, preferences.getMauiDouble("trailingNegative", 0.0), 0.0)
        assertEquals(-1.0, preferences.getMauiDouble("spacedTrailingNegative", 0.0), 0.0)
        assertEquals(100.0, preferences.getMauiDouble("trailingPositiveExponent", 0.0), 0.0)
    }

    /** Verifies MAUI's corrupt-double fallback edges are pinned rather than reinterpreted. */
    @Test
    fun `getMauiDouble ports MAUI corrupt value fallback behavior`() {
        val preferences = LegacyAndroidSharedPreferences.parse(
            """
            <map>
                <string name="corrupt">not-a-number</string>
                <string name="max">1.7976931348623157E+308</string>
                <string name="blank">   </string>
                <string name="lowerNan">nan</string>
                <string name="signedInfinity">+infinity</string>
                <string name="invalidTrailingSigns">+1+</string>
                <int name="wrongType" value="4" />
            </map>
            """.trimIndent(),
        )

        assertEquals(-Double.MAX_VALUE, preferences.getMauiDouble("corrupt", 1.0), 0.0)
        assertEquals(Double.MAX_VALUE, preferences.getMauiDouble("max", 1.0), 0.0)
        assertEquals(1.0, preferences.getMauiDouble("blank", 1.0), 0.0)
        assertTrue(preferences.getMauiDouble("lowerNan", 1.0).isNaN())
        assertEquals(Double.POSITIVE_INFINITY, preferences.getMauiDouble("signedInfinity", 1.0), 0.0)
        assertEquals(-Double.MAX_VALUE, preferences.getMauiDouble("invalidTrailingSigns", 1.0), 0.0)
        assertEquals(1.0, preferences.getMauiDouble("wrongType", 1.0), 0.0)
        assertEquals(1.0, preferences.getMauiDouble(MISSING_KEY, 1.0), 0.0)
    }

    /** Pins the production MAUI default SharedPreferences filename investigated for migration. */
    @Test
    fun `production default filename matches the MAUI package identity`() {
        assertEquals(
            "com.tanah.daily929_preferences.xml",
            LegacyAndroidSharedPreferences.PRODUCTION_DEFAULT_FILE_NAME,
        )
    }

    private val realisticXml: String = """<?xml version='1.0' encoding='utf-8' standalone='yes' ?>
<map>
    <int name="perekToLoad" value="1" />
    <string name="stringValue">text</string>
    <long name="longValue" value="1234567890" />
    <float name="floatValue" value="0.5" />
    <boolean name="boolValue" value="true" />
    <set name="setValue">
        <string>one</string>
        <string>two</string>
    </set>
</map>"""
}
