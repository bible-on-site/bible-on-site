package com.tanah.daily929.dev.config

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Host contract coverage for Play Store cutover manifest privacy pins, App Links, and R8 rules. */
class StoreCutoverManifestContractTest {
    private val manifestText: String
        get() = locateAppFile("src/main/AndroidManifest.xml").readText()

    private val proguardText: String
        get() = locateAppFile("proguard-rules.pro").readText()

    /** Verifies the dependency-aware AD_ID opt-out and Firebase privacy defaults stay pinned. */
    @Test
    fun `build emits ad id opt out only when needed and disables automatic analytics collection`() {
        val manifest = manifestText
        val buildScript = locateAppFile("build.gradle.kts").readText()
        val privacyTask = locateAppFile(
            "../buildSrc/src/main/java/com/tanah/buildsrc/GenerateAdIdPrivacyManifest.java",
        ).readText()
        assertTrue(!manifest.contains("com.google.android.gms.permission.AD_ID"))
        assertTrue(privacyTask.contains("com.google.android.gms.permission.AD_ID"))
        assertTrue(privacyTask.contains("""tools:node="remove""""))
        assertTrue(buildScript.contains("GenerateAdIdPrivacyManifest"))
        assertTrue(buildScript.contains("addGeneratedManifestFile"))
        assertTrue(
            manifest.contains(
                """android:name="firebase_analytics_collection_enabled" android:value="false"""",
            ),
        )
        assertTrue(
            manifest.contains(
                """android:name="google_analytics_adid_collection_enabled" android:value="false"""",
            ),
        )
        assertTrue(
            manifest.contains(
                """android:name="google_analytics_default_allow_ad_personalization_signals" android:value="false"""",
            ),
        )
        assertTrue(
            manifest.contains(
                """android:name="google_analytics_automatic_screen_reporting_enabled" android:value="false"""",
            ),
        )
    }

    /** Verifies verified Android App Links for both punycode Tanah domains remain intact. */
    @Test
    fun `manifest preserves verified app links for both tanah domains`() {
        val manifest = manifestText
        assertTrue(manifest.contains("""android:autoVerify="true""""))
        assertTrue(manifest.contains("""android:scheme="https""""))
        assertTrue(manifest.contains("""android:host="xn--febl3a.co.il""""))
        assertTrue(manifest.contains("""android:host="xn--febl3a.com""""))
        assertTrue(manifest.contains("""android:pathPrefix="/929""""))
    }

    /** Verifies R8 release rules keep crash diagnostics and automation resource names. */
    @Test
    fun `proguard rules preserve diagnostics and resource entry names`() {
        val rules = proguardText
        assertTrue(rules.contains("-keepattributes SourceFile,LineNumberTable"))
        assertTrue(rules.contains("com.tanah.daily929.dev.R\$id"))
    }

    private fun locateAppFile(relativePath: String): File {
        val candidates = listOf(
            File(relativePath),
            File("app/$relativePath"),
            File("app-android/app/$relativePath"),
        )
        return checkNotNull(candidates.firstOrNull { it.isFile }) {
            "Could not locate $relativePath from ${File(".").absolutePath}"
        }
    }
}
