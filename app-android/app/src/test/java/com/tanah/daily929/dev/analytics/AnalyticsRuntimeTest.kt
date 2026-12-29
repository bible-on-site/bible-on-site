package com.tanah.daily929.dev.analytics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Delivery-merge and failure-isolation coverage for the analytics runtime edge. */
class AnalyticsRuntimeTest {
    /** Reserved GA identity keys win over forged content parameters and screen_type is always present. */
    @Test
    fun `screen view params reserve identity keys and always carry screen type`() {
        val screen = AnalyticsScreen(
            name = PEREK_330_SOURCE,
            screenClass = PEREK_330_PATH,
            parameters = mapOf(
                PEREK_ID_KEY to 330,
                SCREEN_NAME_KEY to FORGED_VALUE,
                SCREEN_CLASS_KEY to FORGED_VALUE,
                SCREEN_TYPE_KEY to FORGED_VALUE,
            ),
            screenType = PEREK_PAGE_TYPE,
        )

        val params = AnalyticsRuntime.buildScreenViewParams(screen)

        assertEquals(PEREK_330_SOURCE, params[SCREEN_NAME_KEY])
        assertEquals(PEREK_330_PATH, params[SCREEN_CLASS_KEY])
        assertEquals(PEREK_PAGE_TYPE, params[SCREEN_TYPE_KEY])
        assertEquals(330, params[PEREK_ID_KEY])
    }

    /** String content parameters obey the same GA4 UTF-16 boundary as the iOS runtime. */
    @Test
    fun `string content parameters clamp at the ga4 boundary`() {
        val longValue = "א".repeat(GA4_LIMIT + 1)
        val params = AnalyticsRuntime.buildScreenViewParams(
            AnalyticsScreen("Name", FAMILY_PAGE_TYPE, parameters = mapOf(CUSTOM_KEY to longValue)),
        )

        assertEquals(GA4_LIMIT, (params[CUSTOM_KEY] as String).length)
    }

    /** A descriptor without an explicit type falls back to its stable family class. */
    @Test
    fun `screen type falls back to the stable family when descriptor omits it`() {
        val params = AnalyticsRuntime.buildScreenViewParams(AnalyticsScreen("Name", FAMILY_PAGE_TYPE))

        assertEquals(FAMILY_PAGE_TYPE, params[SCREEN_TYPE_KEY])
    }

    /** The configured emitter receives exactly one fully merged parameter map per logical report. */
    @Test
    fun `emitter receives one fully merged event`() {
        val events = mutableListOf<Map<String, Any>>()
        val runtime = AnalyticsRuntime()
        runtime.configure(active = true) {
            ScreenViewEmitter { params -> events += params }
        }

        runtime.report(AnalyticsScreens.forPerek(1, PEREK_1_SOURCE))

        assertEquals(1, events.size)
        assertEquals(PEREK_1_SOURCE, events.single()[SCREEN_NAME_KEY])
        assertEquals("/929/1", events.single()[SCREEN_CLASS_KEY])
        assertEquals(PEREK_PAGE_TYPE, events.single()[SCREEN_TYPE_KEY])
    }

    /** Construction and delivery exceptions are contained and reported without reaching app callers. */
    @Test
    fun `factory and emitter failures are isolated from app callers`() {
        val failures = mutableListOf<String>()
        val failingFactory = AnalyticsRuntime { error -> failures += error.javaClass.simpleName }
        failingFactory.configure(active = true) { throw IllegalStateException("missing Firebase configuration") }
        failingFactory.report(AnalyticsScreens.forPerek(1, PEREK_1_SOURCE))

        val failingEmitter = AnalyticsRuntime { error -> failures += error.javaClass.simpleName }
        failingEmitter.configure(active = true) {
            ScreenViewEmitter { throw IllegalStateException("delivery failed") }
        }
        failingEmitter.report(AnalyticsScreens.forPerek(1, PEREK_1_SOURCE))

        assertEquals(listOf(ILLEGAL_STATE_NAME, ILLEGAL_STATE_NAME), failures)
    }

    /** Debug and marked E2E traffic are suppressed while internal and production lanes remain active. */
    @Test
    fun `debug and e2e marked lanes are emission suppressed while internal and production emit`() {
        assertTrue(!AnalyticsLanePolicy.emissionAllowed(DEBUG_BUILD_TYPE, e2eMarked = false))
        assertTrue(!AnalyticsLanePolicy.emissionAllowed(INTERNAL_BUILD_TYPE, e2eMarked = true))
        assertTrue(!AnalyticsLanePolicy.emissionAllowed(PRODUCTION_BUILD_TYPE, e2eMarked = true))
        assertTrue(AnalyticsLanePolicy.emissionAllowed(INTERNAL_BUILD_TYPE, e2eMarked = false))
        assertTrue(AnalyticsLanePolicy.emissionAllowed(PRODUCTION_BUILD_TYPE, e2eMarked = false))

        assertTrue(!AnalyticsLanePolicy.explicitDisableRequired(DEBUG_BUILD_TYPE, e2eMarked = true))
        assertTrue(AnalyticsLanePolicy.explicitDisableRequired(INTERNAL_BUILD_TYPE, e2eMarked = true))
        assertTrue(AnalyticsLanePolicy.explicitDisableRequired(PRODUCTION_BUILD_TYPE, e2eMarked = true))
        assertTrue(!AnalyticsLanePolicy.explicitDisableRequired(INTERNAL_BUILD_TYPE, e2eMarked = false))
    }

    /** An inactive runtime does not construct an emitter or emit a logical screen. */
    @Test
    fun `inactive runtime emits nothing`() {
        var constructed = false
        val runtime = AnalyticsRuntime()
        runtime.configure(active = false) {
            constructed = true
            ScreenViewEmitter {}
        }
        runtime.report(AnalyticsScreens.forPerek(1, PEREK_1_SOURCE))

        assertTrue(!constructed)
    }

    private companion object {
        const val PEREK_330_SOURCE = "מלכים ב כא"
        const val PEREK_330_PATH = "/929/330"
        const val PEREK_1_SOURCE = "בראשית א"
        const val PEREK_PAGE_TYPE = "PerekPage"
        const val PEREK_ID_KEY = "perek_id"
        const val SCREEN_NAME_KEY = "screen_name"
        const val SCREEN_CLASS_KEY = "screen_class"
        const val SCREEN_TYPE_KEY = "screen_type"
        const val FORGED_VALUE = "forged"
        const val CUSTOM_KEY = "custom_label"
        const val FAMILY_PAGE_TYPE = "FamilyPage"
        const val GA4_LIMIT = 100
        const val ILLEGAL_STATE_NAME = "IllegalStateException"
        const val DEBUG_BUILD_TYPE = "debug"
        const val INTERNAL_BUILD_TYPE = "internal"
        const val PRODUCTION_BUILD_TYPE = "production"
    }
}
