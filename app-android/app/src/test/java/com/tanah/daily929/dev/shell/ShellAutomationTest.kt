package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** The migration-critical UiAutomator resource-id spelling used by Compose test tags. */
class ShellAutomationTest {

    /** Automation ids serialize exactly like the production MAUI locators. */
    @Test
    fun `resource ids use the exact production package prefix`() {
        assertEquals("com.tanah.daily929:id/HomeScrollView", ShellAutomation.resourceId("HomeScrollView"))
        assertEquals("com.tanah.daily929:id/PerekReaderSurface", ShellAutomation.resourceId("PerekReaderSurface"))
    }
}
