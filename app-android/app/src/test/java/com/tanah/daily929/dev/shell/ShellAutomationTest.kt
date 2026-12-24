package com.tanah.daily929.dev.shell

import java.nio.file.Files
import java.nio.file.Path
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The migration-critical UiAutomator resource-id spelling used by Compose test tags. */
class ShellAutomationTest {

    /** Automation ids serialize exactly like the production MAUI locators. */
    @Test
    fun `resource ids use the exact production package prefix`() {
        assertEquals("com.tanah.daily929:id/HomeScrollView", ShellAutomation.resourceId("HomeScrollView"))
        assertEquals("com.tanah.daily929:id/PerekReaderSurface", ShellAutomation.resourceId("PerekReaderSurface"))
    }

    /** Modal picker rows and exit-dialog actions keep the executable MAUI locator inventory. */
    @Test
    fun `modal surface inventory stays declared`() {
        val xml = Files.readString(Path.of("src/main/res/values/ids.xml"))
        val requiredNames = listOf(
            "HomeIndexPicker",
            "PerekPickerPopup",
            "PerekPickerCard",
            "PerekPickerGroupList",
            "PerekPickerSeferList",
            "PerekPickerPerekList",
            "PickerGroupItem",
            "PickerSeferItem",
            "PickerPerekItem",
            "PerekPickerGroupUp",
            "PerekPickerGroupDown",
            "PerekPickerSeferUp",
            "PerekPickerSeferDown",
            "PerekPickerPerekUp",
            "PerekPickerPerekDown",
            "PerekPickerCancel",
            "PerekPickerConfirm",
            "ExitConfirmationCard",
            "ExitConfirmationTitle",
            "ExitConfirmationMessage",
            "ExitConfirmationStay",
            "ExitConfirmationExit",
        )

        for (name in requiredNames) {
            assertTrue("missing automation inventory id $name", xml.contains("name=\"$name\""))
        }
    }
}
