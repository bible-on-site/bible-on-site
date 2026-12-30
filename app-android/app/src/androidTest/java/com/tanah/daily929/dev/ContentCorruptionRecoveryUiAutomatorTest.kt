package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.search.index.AndroidSearchIndexContentSources
import com.tanah.daily929.dev.search.ui.SearchAutomation
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Product-shell verification that corrupt local content caches never block startup or reading. */
@RunWith(AndroidJUnit4::class)
class ContentCorruptionRecoveryUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Corrupt bundled scripture bytes and a corrupt search-index cache recover into reading and search. */
    @Test
    fun corruptContentAndSearchCachesRecoverIntoReadingAndSearch() {
        harness.assumeProductShellLane()
        val corrupt = CORRUPT_BYTES.toByteArray(Charsets.UTF_8)
        val databaseFile = File(harness.context.filesDir, BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
        val indexFile = File(harness.context.cacheDir, AndroidSearchIndexContentSources.SEARCH_INDEX_FILE_NAME)
        val cacheFiles = listOf(
            databaseFile,
            indexFile,
            File(indexFile.path + "-wal"),
            File(indexFile.path + "-shm"),
        )
        cacheFiles.forEach { file ->
            checkNotNull(file.parentFile).mkdirs()
            file.writeBytes(corrupt)
        }

        harness.launchReader(FIRST_PEREK)
        assertTrue(
            "scripture did not render after bundled-database corruption",
            harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertTrue(
            "the corrupt bundled database was not replaced",
            databaseFile.length() > corrupt.size,
        )

        harness.clickResource("ReaderMenuButton", ADAPTIVE_CONTENT_TIMEOUT_MS)
        await(By.text("חיפוש בפרק")).click()
        val input = await(By.res(SearchAutomation.INPUT))
        input.click()
        input.text = "שמים"
        device.pressEnter()

        await(
            By.res(SearchAutomation.RESULT_TITLE).textStartsWith(FIRST_PEREK_SOURCE),
            ADAPTIVE_INSTALL_TIMEOUT_MS,
        )
        assertTrue(
            "the corrupt search index was not rebuilt",
            indexFile.length() > corrupt.size,
        )
    }

    private fun await(selector: BySelector, timeoutMs: Long = ADAPTIVE_CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), timeoutMs)) {
            "missing cache-recovery node: $selector"
        }
}

private const val FIRST_PEREK = 1
private const val FIRST_PEREK_SOURCE = "בראשית א"
private const val CORRUPT_BYTES = "corrupt"
