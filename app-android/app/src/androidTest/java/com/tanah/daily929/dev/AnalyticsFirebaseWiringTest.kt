package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.firebase.FirebaseApp
import com.tanah.daily929.dev.sync.FirebaseRuntime
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** Firebase wiring validation that never enables analytics collection or emits production traffic. */
@RunWith(AndroidJUnit4::class)
class AnalyticsFirebaseWiringTest {
    /** The programmatic default app uses every public value from the bundled google-services asset. */
    @Test
    fun defaultFirebaseAppUsesBundledGoogleServicesConfiguration() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val configuration = checkNotNull(FirebaseRuntime.loadConfiguration(context)) {
            "bundled google-services configuration is unavailable"
        }

        FirebaseRuntime.ensureDefaultApp(context, configuration)
        val options = FirebaseApp.getInstance().options
        assertEquals(configuration.mobileSdkAppId, options.applicationId)
        assertEquals(configuration.apiKey, options.apiKey)
        assertEquals(configuration.projectId, options.projectId)
        assertEquals(configuration.projectNumber, options.gcmSenderId)
    }
}
