package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.os.Handler
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.text.DivineNameMaskOption
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.NameReplacement
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import java.util.concurrent.ExecutorService

/**
 * The reader's display-input and mode state — masking options snapshotting,
 * the lazily loaded עשרת הדברות variant table, and the שניים מקרא / תיקון
 * קוראים session toggles. Extracted from the controller so the loading
 * pipeline, the display state, and the selection set each carry one
 * responsibility. Mode exits always restore the marked tikkun display exactly
 * like the reference.
 */
class ReaderDisplayState(
    context: Context,
    private val handler: Handler,
    private val background: ExecutorService,
    private val preferences: AppPreferences,
    private val invalidate: () -> Unit,
) {
    private val appContext = context.applicationContext

    private var taamimTable: TaamimVariantsTable? = null
    private var taamimTableRequested = false

    /** Terminal asset-load failure — fallback canonical rendering must not wait forever. */
    internal var taamimTableLoadFailed = false
        private set

    /** שניים מקרא doubling — session state exactly like the reference. */
    var shnayimMikraEnabled = false
        private set

    /** תיקון קוראים continuous flow — session state. */
    var tikkunKorimEnabled = false
        private set

    /** Whether the tikkun flow currently hides marks — resets whenever tikkun mode exits. */
    var tikkunMarksHidden = false
        private set

    /** The current display-transform inputs, snapshotted from preferences. */
    fun displayInputs(): PasukDisplayInputs = PasukDisplayInputs(
        masking = maskingOptions(),
        taamim = taamimTable,
        taamimMode = taamimMode(),
    )

    /** The masking options snapshot — per-name strings map to typed options. */
    fun maskingOptions(): DivineNameMaskingOptions = ScriptureDisplayPreferences.maskingOptions(preferences)

    /** The active taamim display mode. */
    fun taamimMode(): TaamimMode = ScriptureDisplayPreferences.taamimMode(preferences)

    /** The עשרת הדברות variant table, loaded once on first use. */
    fun requireTaamimTable(): TaamimVariantsTable? {
        if (!taamimTableRequested) {
            taamimTableRequested = true
            background.execute {
                runCatching {
                    appContext.assets.open(TaamimVariantsTable.ASSET_NAME).use { TaamimVariantsTable.load(it) }
                }.onSuccess { table ->
                    handler.post {
                        taamimTable = table
                        invalidate()
                    }
                }.onFailure {
                    handler.post {
                        taamimTableLoadFailed = true
                        invalidate()
                    }
                }
            }
        }
        return taamimTable
    }

    /** Toggles שניים מקרא and notifies re-render. */
    fun toggleShnayimMikra() {
        shnayimMikraEnabled = !shnayimMikraEnabled
        invalidate()
    }

    /** Toggles תיקון קוראים; leaving the mode always restores the marked display. */
    fun toggleTikkunKorim() {
        tikkunKorimEnabled = !tikkunKorimEnabled
        tikkunMarksHidden = false
        invalidate()
    }

    /** Toggles the tikkun marks visibility — the tap-anywhere behavior. */
    fun toggleTikkunMarks() {
        if (tikkunKorimEnabled) {
            tikkunMarksHidden = !tikkunMarksHidden
            invalidate()
        }
    }

    /** Applies a taamim mode durably and re-renders. */
    fun applyTaamimMode(mode: TaamimMode) {
        preferences.taamimMode = when (mode) {
            TaamimMode.TACHTON -> AppPreferences.TAAMIM_TACHTON
            TaamimMode.ELYON -> AppPreferences.TAAMIM_ELYON
            TaamimMode.MESHULAV -> AppPreferences.TAAMIM_MESHULAV
        }
        if (mode != TaamimMode.MESHULAV) {
            requireTaamimTable()
        }
        invalidate()
    }

    /** Toggles the masking master preference and re-renders. */
    fun toggleMasking() {
        preferences.divineNameMaskingEnabled = !preferences.divineNameMaskingEnabled
        invalidate()
    }
}

internal object ScriptureDisplayPreferences {
    private const val HYPHEN = "hyphen"
    private const val HEH = "heh"
    private const val DALET = "dalet"
    private const val ELOKIM = "elokim"
    private const val CUSTOM = "custom"
    private const val ASIS = "asis"

    fun maskingOptions(preferences: AppPreferences?): DivineNameMaskingOptions {
        if (preferences == null) return DivineNameMaskingOptions.DISABLED

        return DivineNameMaskingOptions(
            enabled = preferences.divineNameMaskingEnabled,
            elohim = NameReplacement(
                preferences.maskOption(AppPreferences.KEY_MASK_ELOHIM, HYPHEN),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM),
            ),
            yhwh = NameReplacement(
                preferences.maskOption(AppPreferences.KEY_MASK_YHWH, HEH),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_YHWH_CUSTOM),
            ),
            el = NameReplacement(preferences.maskOption(AppPreferences.KEY_MASK_EL, HYPHEN)),
            shaddai = NameReplacement(
                preferences.maskOption(AppPreferences.KEY_MASK_SHADDAI, ASIS),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_SHADDAI_CUSTOM),
            ),
        )
    }

    private fun AppPreferences.maskOption(key: String, defaultValue: String): DivineNameMaskOption =
        when (divineNameMaskOption(key, defaultValue)) {
            ELOKIM -> DivineNameMaskOption.ELOKIM
            HYPHEN -> DivineNameMaskOption.HYPHEN
            HEH -> DivineNameMaskOption.HEH
            DALET -> DivineNameMaskOption.DALET
            CUSTOM -> DivineNameMaskOption.CUSTOM
            else -> DivineNameMaskOption.AS_IS
        }

    fun taamimMode(preferences: AppPreferences?): TaamimMode = when (preferences?.taamimMode) {
        AppPreferences.TAAMIM_TACHTON -> TaamimMode.TACHTON
        AppPreferences.TAAMIM_ELYON -> TaamimMode.ELYON
        else -> TaamimMode.MESHULAV
    }
}
