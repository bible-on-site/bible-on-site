package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Context
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCatalogLoader
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.parasha.ParashaRecitation
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFailure
import com.tanah.daily929.dev.recitation.RecitationRequest
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.RecitationWord
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val CHAIN_UNIT_ID = 54
private const val CHAIN_UNIT_HEADING = "וזאת הברכה"
private const val CHAIN_WORD_MS = 12.0
private const val CHAIN_SPEED = 2.0
private const val CHAIN_COMPLETION_TIMEOUT_MS = 30_000L
private const val COMPLETION_POLL_MS = 50L
private const val BERESHIT_ROW = "בראשית"
private const val PLAY_COPY = "השמעה"
private const val PAUSE_COPY = "השהיה"
private const val READER_ID = "ParashaReaderScreen"
private const val PLAY_UNIT_BUTTON_ID = "ParashaPlayUnitButton"

/**
 * AC-7 device evidence: a division unit's recitation chains its perakim in
 * canonical order. The ordered proof records the sounding perek sequence of a
 * real product engine playing the exact queue the shell builds; the end-to-end
 * proof then taps the product shell's own unit playback button and observes the
 * chain run to completion. Checkouts carry no recitation assets, so silent
 * recordings aligned to the installed text are synthesized; everything else —
 * catalog, planner, library, engine, decoder, player and shell — is the
 * product one.
 */
@RunWith(AndroidJUnit4::class)
class ParashaChainPlaybackUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Launches the offline product shell before each proof. */
    @Before
    fun start() {
        harness.assumeProductShellLane()
        harness.launchHome()
    }

    /** Restores audio preferences and removes synthetic recordings. */
    @After
    fun restore() {
        instrumentation.resetParashaChainState()
        val store = AndroidPreferenceKeyValueStore(instrumentation.targetContext)
        AppPreferences(store).recitationSpeed = 1.0
        ParashaCustomPreferences(store).haftaraCustom = MinhagPreferences.ALL_CUSTOMS
    }

    /** Whole-unit playback advances across perek boundaries in canonical reading order. */
    @Test
    fun unitPlaybackChainsPerakimInCanonicalOrder() {
        val store = AndroidPreferenceKeyValueStore(instrumentation.targetContext)
        ParashaCustomPreferences(store).haftaraCustom = MinhagPreferences.HAFTARA_ASHKENAZI

        val proof = loadChainProof()
        assertTrue(
            "test data precondition: $CHAIN_UNIT_HEADING chains at least three perakim",
            proof.orderedPerakim.size >= 3,
        )

        val environment = checkNotNull(instrumentation.shellRecitationEnvironment()) {
            "the product shell recitation environment was unreachable"
        }
        installParashaChain(environment.library, proof.synthesis)
        assertTrue(
            "synthetic chain did not install",
            proof.orderedPerakim.all(environment.library::isInstalled),
        )

        val settings = AppPreferences(store)
        settings.recitationSpeed = CHAIN_SPEED
        proveEngineChainOrder(environment.createEngine(settings), proof)
        proveShellChainCompletion(proof)
    }

    /** Plays the shell-planned queue through a real engine and records the sounding perek order. */
    private fun proveEngineChainOrder(engine: RecitationEngine, proof: ChainProof) {
        val sounded = mutableListOf<Int>()
        val playbackFailure = AtomicReference<RecitationFailure?>()
        engine.listener = object : RecitationEngine.Listener {
            override fun onRecitationChanged() = Unit

            override fun onRecitingWord(perekId: Int, word: RecitationWord?) {
                if (word != null && sounded.lastOrNull() != perekId) {
                    sounded += perekId
                }
            }

            override fun onRecitationFailed(failure: RecitationFailure) {
                playbackFailure.set(failure)
            }
        }
        try {
            instrumentation.runOnMainSync {
                engine.playQueue(proof.key, true, proof.requests)
            }
            awaitEngineState(instrumentation, engine, RecitationState.PLAYING)
            awaitIdleAfterPlayback(instrumentation, engine)
            assertNull("chain playback failed: ${playbackFailure.get()}", playbackFailure.get())
            assertEquals(
                "the sounding perek sequence diverged from the canonical chain",
                proof.orderedPerakim,
                sounded,
            )
        } finally {
            instrumentation.runOnMainSync { engine.release() }
        }
    }

    /** Taps the product shell's unit playback and observes the full chain complete. */
    private fun proveShellChainCompletion(proof: ChainProof) {
        navigateToChainUnit()
        await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, PLAY_UNIT_BUTTON_ID))
        val enabled = By.res(ADAPTIVE_AUTOMATION_PACKAGE, PLAY_UNIT_BUTTON_ID).enabled(true)
        assertTrue(
            "unit playback button stayed disabled — shell planning produced no chain",
            device.wait(Until.findObject(enabled), ADAPTIVE_CONTENT_TIMEOUT_MS) != null,
        )
        checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, PLAY_UNIT_BUTTON_ID))).click()

        assertTrue(
            "unit playback did not start in the product shell",
            device.wait(Until.hasObject(By.text(PAUSE_COPY)), ADAPTIVE_INTERACTION_TIMEOUT_MS) == true,
        )
        val deadline = System.nanoTime() + CHAIN_COMPLETION_TIMEOUT_MS * 1_000_000L
        assertTrue(
            "chain of ${proof.orderedPerakim.size} perakim did not complete in the product shell",
            awaitTextPresent(device, PLAY_COPY, deadline),
        )
    }

    /** Opens the chain unit through the product shell: home card, catalog row, in-reader picker. */
    private fun navigateToChainUnit() {
        val home = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeScrollView"))
        assertTrue(
            "HomeParasha did not scroll into view",
            home.scrollIntoView(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/HomeParasha")),
        )
        resource(device, "HomeParasha").click()
        resource(device, "ParashaListScreen")
        await(device, parashaRow(BERESHIT_ROW)).click()
        await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, READER_ID).desc("פרשת $BERESHIT_ROW"))
        resource(device, "UnitPickerButton").click()
        resource(device, "ParashaPickerPopup")
        await(device, pickerOption("ParashaPickerSeferItem", "דברים")).click()
        val unitList = UiScrollable(UiSelector().resourceId("$ADAPTIVE_AUTOMATION_PACKAGE:id/ParashaPickerUnitList"))
        assertTrue(
            "$CHAIN_UNIT_HEADING did not scroll into view in the picker",
            unitList.scrollIntoView(UiSelector().text(CHAIN_UNIT_HEADING)),
        )
        await(device, pickerOption("ParashaPickerUnitItem", CHAIN_UNIT_HEADING)).click()
        await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, READER_ID).desc("פרשת $CHAIN_UNIT_HEADING"))
    }

    /** Loads the catalog and chain pesukim, then plans exactly what the shell plans. */
    private fun loadChainProof(): ChainProof {
        val context = instrumentation.targetContext
        val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
        val bundled = AndroidContentDatabaseFactory.create(
            context,
            BundledContentDatabaseContracts.TANAH_VIEW,
            sourceVersion,
        )
        val opened = bundled.open()
        check(opened is ContentDatabaseOpenResult.Ready) { "packaged database unavailable" }
        return opened.database.use { database ->
            val catalog = ParashaCatalogLoader.load(database)
            val unit = checkNotNull(catalog.getParasha(CHAIN_UNIT_ID)) { "unit $CHAIN_UNIT_ID missing" }
            check(unit.heading == CHAIN_UNIT_HEADING) { "unit $CHAIN_UNIT_ID is ${unit.heading}" }
            buildProof(database, context, unit)
        }
    }

    /** Plans the shell's chain for [unit] and synthesizes its recordings. */
    private fun buildProof(database: SqliteDatabase, context: Context, unit: ParashaUnit): ChainProof {
        val slices = ParashaRecitation.playbackSlices(unit, MinhagPreferences.HAFTARA_ASHKENAZI)
        val perakim = slices.map { it.perekId }.distinctConsecutive()
        val pasukimByPerek = perakim.map { perekId ->
            perekId to PesukimLoader.load(database, perekId, context.assets)
        }
        val synthesis = synthesizeParashaChain(context, pasukimByPerek, CHAIN_WORD_MS)
        val pasukimMap = pasukimByPerek.toMap()
        val installProbe = ProbeLibrary(synthesis)
        val segments = DivisionRecitationPlanner.plan(
            slices = slices,
            pasukimFor = { pasukimMap[it].orEmpty() },
            trackFor = installProbe::track,
            isInstalled = installProbe::isInstalled,
            versePause = false,
        )
        assertEquals(
            "the planned chain skipped a perek despite full installation",
            perakim,
            segments.map { it.perekId },
        )
        val key = ParashaRecitation.playbackKey(unit)
        return ChainProof(
            synthesis = synthesis,
            key = key,
            requests = segments.map { it.request(key) },
            orderedPerakim = perakim,
        )
    }
}

/** Everything one chain proof needs: synthesis, playback key, shell-planned requests and canonical order. */
private class ChainProof(
    val synthesis: ParashaChainSynthesis,
    val key: String,
    val requests: List<RecitationRequest>,
    val orderedPerakim: List<Int>,
)

/**
 * Pre-installation stand-in reporting every synthesized track as installed, so
 * planning happens before the real library is pointed at the synthetic pack.
 */
private class ProbeLibrary(synthesis: ParashaChainSynthesis) {
    private val tracks = synthesis.tracks.associateBy { it.perekId }

    fun track(perekId: Int) = tracks[perekId]

    fun isInstalled(perekId: Int) = perekId in tracks
}

private fun parashaRow(heading: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ParashaRow").hasDescendant(By.text(heading))

private fun pickerOption(id: String, label: String): BySelector =
    By.res(ADAPTIVE_AUTOMATION_PACKAGE, id).hasDescendant(By.text(label))

private fun awaitEngineState(instrumentation: Instrumentation, engine: RecitationEngine, expected: RecitationState) {
    instrumentation.await("engine state $expected") {
        engine.state == expected
    }
}

private fun awaitIdleAfterPlayback(instrumentation: Instrumentation, engine: RecitationEngine) {
    instrumentation.await("chain completion", CHAIN_COMPLETION_TIMEOUT_MS) {
        engine.state == RecitationState.IDLE
    }
}

private fun awaitTextPresent(device: UiDevice, text: String, deadlineNanos: Long): Boolean {
    while (System.nanoTime() < deadlineNanos) {
        if (device.hasObject(By.text(text))) return true
        SystemClock.sleep(COMPLETION_POLL_MS)
    }
    return false
}

private fun resource(device: UiDevice, name: String): UiObject2 =
    await(device, By.res(ADAPTIVE_AUTOMATION_PACKAGE, name))

private fun await(device: UiDevice, selector: BySelector): UiObject2 =
    checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
