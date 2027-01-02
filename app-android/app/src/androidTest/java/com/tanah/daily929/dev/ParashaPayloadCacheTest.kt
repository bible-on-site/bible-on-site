package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.shell.parasha.ParashaUiState
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith

/** Covers the bounded reader-payload cache behind repeated parasha custom switches. */
@RunWith(AndroidJUnit4::class)
class ParashaPayloadCacheTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    /** Returning to a custom reuses the exact rows and playback payload without another database pass. */
    @Test
    fun returningToCustomReusesLoadedPayload() {
        val store = AndroidPreferenceKeyValueStore(context)
        val customStore = ParashaCustomPreferences(store)
        val previousHaftara = customStore.haftaraCustom
        customStore.haftaraCustom = MinhagPreferences.HAFTARA_ASHKENAZI
        val state = instrumentation.onMain { ParashaUiState(context, null, store) }
        try {
            instrumentation.runOnMainSync { state.loadCatalog() }
            instrumentation.await("parasha catalog") { state.catalog != null }

            instrumentation.runOnMainSync { state.openParasha(BERESHIT_UNIT_ID) }
            instrumentation.await("initial parasha rows") { !state.rowsLoading && state.rows.isNotEmpty() }
            val firstRows = instrumentation.onMain { state.rows }
            val firstPasukim = instrumentation.onMain { state.playbackPasukim }

            instrumentation.runOnMainSync { state.selectHaftaraCustom(MinhagPreferences.HAFTARA_SEFARADI) }
            instrumentation.await("sefaradi parasha rows") { !state.rowsLoading && state.rows.isNotEmpty() }
            assertNotSame(firstRows, instrumentation.onMain { state.rows })

            instrumentation.runOnMainSync { state.selectHaftaraCustom(MinhagPreferences.HAFTARA_ASHKENAZI) }
            instrumentation.await("cached ashkenazi parasha rows") { !state.rowsLoading && state.rows.isNotEmpty() }
            assertSame(firstRows, instrumentation.onMain { state.rows })
            assertSame(firstPasukim, instrumentation.onMain { state.playbackPasukim })
        } finally {
            customStore.haftaraCustom = previousHaftara
            instrumentation.runOnMainSync { state.dispose() }
        }
    }

    private companion object {
        const val BERESHIT_UNIT_ID = 1
    }
}
