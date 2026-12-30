package com.tanah.daily929.dev.config

import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pins the production-parity Firebase Analytics dependency and instrumentation suppression wiring. */
class AnalyticsDependencyWiringTest {
    private val catalog = repositoryFile("app-android/gradle/libs.versions.toml").readText()
    private val build = repositoryFile("app-android/app/build.gradle.kts").readText()
    private val manifest = repositoryFile("app-android/app/src/main/AndroidManifest.xml").readText()

    /** Firebase Analytics and Firebase Common keep the exact continuity version pins. */
    @Test
    fun `firebase analytics and common use the continuity pins`() {
        assertTrue(catalog.contains("firebase-analytics = \"22.0.2\""))
        assertTrue(catalog.contains("firebase-common = \"21.0.0\""))
    }

    /** Analytics and preference sync share the production Firebase closure in every lane. */
    @Test
    fun `analytics and sync share the production firebase closure in every lane`() {
        assertTrue(build.contains("implementation(libs.firebase.analytics)"))
        assertTrue(build.contains("implementation(libs.firebase.common)"))
        assertTrue(build.contains("implementation(libs.firebase.auth)"))
        assertTrue(build.contains("implementation(libs.firebase.firestore)"))
        assertTrue(build.contains("implementation(libs.firebase.installations)"))
        assertFalse(build.contains("debugImplementation(libs.firebase.analytics)"))
        assertFalse(build.contains("debugImplementation(libs.firebase.auth)"))
    }

    /** The merged manifest keeps collection opt-in, disables ads measurement and removes its merged permissions. */
    @Test
    fun `manifest preserves analytics privacy controls`() {
        assertTrue(manifest.contains("""firebase_analytics_collection_enabled" android:value="false"""))
        assertTrue(manifest.contains("firebase_analytics_collection_deactivated"))
        assertTrue(manifest.contains("""google_analytics_adid_collection_enabled" android:value="false"""))
        assertTrue(
            manifest.contains(
                """google_analytics_default_allow_ad_personalization_signals" android:value="false""",
            ),
        )
        assertFalse(manifest.contains("com.google.android.gms.permission.AD_ID"))
        assertTrue(build.contains("GenerateAdIdPrivacyManifest"))
        assertTrue(manifest.contains("""android.permission.ACCESS_ADSERVICES_AD_ID" tools:node="remove"""))
        assertTrue(manifest.contains("""android.permission.ACCESS_ADSERVICES_ATTRIBUTION" tools:node="remove"""))
        assertTrue(manifest.contains("""android.adservices.AD_SERVICES_CONFIG" tools:node="remove"""))
        assertTrue(manifest.contains("""android.ext.adservices" tools:node="remove"""))
        assertTrue(build.contains("""manifestPlaceholders[firebaseAnalyticsDeactivatedPlaceholder] = "true"""))
    }

    /** Instrumented lanes use the custom runner that marks target data before app startup. */
    @Test
    fun `instrumentation uses the analytics suppression runner`() {
        assertTrue(build.contains("com.tanah.daily929.dev.AnalyticsSuppressingTestRunner"))
    }
}
