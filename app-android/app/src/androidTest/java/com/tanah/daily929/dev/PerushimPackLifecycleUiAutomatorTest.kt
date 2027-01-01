package com.tanah.daily929.dev

import android.os.Process
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * extension-packs AC-2 through the real product surfaces. The host-driven
 * `tools/perushim-pack-lifecycle.mjs` harness force-stops the process between
 * the two methods; together they also remain runnable as an ordinary ordered
 * connected-test class, where the launcher restart still rebuilds the shell.
 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class PerushimPackLifecycleUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device
    private val notesFile = File(harness.context.filesDir, PerushimNotesService.NOTES_DB_NAME)
    private val removedMarker = File(harness.context.filesDir, PerushimNotesService.REMOVED_MARKER_NAME)

    /** Skips lanes without the product shell. */
    @Before
    fun setUp() = harness.assumeProductShellLane()

    /** Installing the pack makes inline commentary available before any restart, then removal is durable. */
    @Test
    fun aInstallUseAndRemove() {
        installUseAndRemovePack()
    }

    /** A cold restarted shell never resurrects a removed pack until the user explicitly reinstalls it. */
    @Test
    fun zAbsentAfterRestartAndReinstall() {
        InstrumentationRegistry.getArguments().getString("perushimBeforePid")?.toIntOrNull()?.let { beforePid ->
            assertTrue("the restart proof reused the pre-kill process", Process.myPid() != beforePid)
        }
        if (!removedMarker.isFile || notesFile.isFile) {
            installUseAndRemovePack()
        }

        PerushimAcceptanceFixtures.openPacksPreferences(harness)
        assertTrue(
            "the deliberate-removal tombstone did not survive process restart",
            removedMarker.isFile,
        )
        assertFalse("the removed notes database reappeared", notesFile.isFile)
        assertTrue(
            "the install affordance did not return after restart",
            harness.waitForResource(ID_DOWNLOAD_PERUSHIM, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        assertFalse(
            "the removed pack still presented its removal action",
            device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_REMOVE_PERUSHIM)),
        )

        harness.launchReader()
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        assertTrue(
            "the reader resurrected perushim instead of keeping the download state",
            harness.waitForResource(ID_GO_TO_PERUSHIM_SETTINGS, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertFalse("the notes database was materialized without a deliberate reinstall", notesFile.isFile)

        PerushimAcceptanceFixtures.expandCompactPerushimSheet(harness)
        harness.clickResource(ID_GO_TO_PERUSHIM_SETTINGS)
        assertTrue(
            "the deliberate reinstall did not finish validation/materialization",
            harness.waitForResource(ID_REMOVE_PERUSHIM, ADAPTIVE_INSTALL_TIMEOUT_MS),
        )
        assertTrue("the reinstalled notes database is missing", notesFile.isFile)
        assertFalse("the removal tombstone survived a deliberate reinstall", removedMarker.exists())

        PerushimAcceptanceFixtures.returnToReader(harness)
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        assertTrue(
            "the deliberately reinstalled pack did not populate the selector",
            harness.waitForResource(ID_PERUSH_NAME_SEARCH, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    private fun installUseAndRemovePack() {
        harness.launchReader()
        val installedThroughReaderFlow = !notesFile.isFile || removedMarker.isFile
        if (installedThroughReaderFlow) {
            PerushimAcceptanceFixtures.installPerushimPackFromReader(harness)
        }
        assertTrue("the installed notes database is missing", notesFile.isFile)
        assertFalse("a removal tombstone exists before removal", removedMarker.exists())

        if (installedThroughReaderFlow) {
            PerushimAcceptanceFixtures.returnToReader(harness)
        }
        PerushimAcceptanceFixtures.openPerushimSelector(harness)
        assertTrue(
            "the populated perushim selector did not open without a restart",
            harness.waitForResource(ID_PERUSH_NAME_SEARCH, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        PerushimAcceptanceFixtures.selectFirstInlinePerush(harness)

        PerushimAcceptanceFixtures.openPacksPreferences(harness)
        harness.clickResource(ID_REMOVE_PERUSHIM)
        val confirm = By.text(REMOVE_CONFIRM_ACTION)
        assertTrue(
            "the removal confirmation did not open",
            device.wait(Until.hasObject(confirm), ADAPTIVE_INTERACTION_TIMEOUT_MS) == true,
        )
        checkNotNull(device.findObject(confirm)) { "the removal confirmation disappeared" }.click()
        assertTrue(
            "the install affordance did not return after removal",
            harness.waitForResource(ID_DOWNLOAD_PERUSHIM, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        assertRemovedPackFiles()
    }

    private fun assertRemovedPackFiles() {
        assertTrue("the removal tombstone is missing", removedMarker.isFile)
        assertFalse("the notes database survived removal", notesFile.exists())
        assertFalse("a notes WAL sidecar survived removal", File(notesFile.path + "-wal").exists())
        assertFalse("a notes SHM sidecar survived removal", File(notesFile.path + "-shm").exists())
    }

    private companion object {
        private const val ID_DOWNLOAD_PERUSHIM = "DownloadPerushimButton"
        private const val REMOVE_CONFIRM_ACTION = "הסרה"
    }
}
