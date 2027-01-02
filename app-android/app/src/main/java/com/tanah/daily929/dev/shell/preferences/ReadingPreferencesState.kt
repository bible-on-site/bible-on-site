package com.tanah.daily929.dev.shell.preferences

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.preferences.AppPreferences
import kotlin.math.roundToInt

/** The stored replacement strings of the durable masking contract, with their picker labels. */
internal enum class MaskChoice(val stored: String, val idSuffix: String, val label: String) {
    AS_IS("asis", "AsIs", "כמות שהוא"),
    ELOKIM("elokim", "Elokim", "אלקים"),
    HYPHEN("hyphen", "Hyphen", ""),
    HEH("heh", "Heh", "ה'"),
    DALET("dalet", "Dalet", "ד'"),
    CUSTOM("custom", "CustomRadio", "אחר:"),
}

/** The durable storage keys of one masked divine name. */
internal data class MaskStorageKeys(val key: String, val customKey: String?)

/** One divine name's row: its storage keys, contractual default and allowed replacements. */
internal enum class MaskedName(
    val title: String,
    val idPrefix: String,
    val keys: MaskStorageKeys,
    val default: MaskChoice,
    val hyphenated: String,
    val choices: List<MaskChoice>,
) {
    ELOHIM(
        "אלהים",
        "MaskElohim",
        MaskStorageKeys(AppPreferences.KEY_MASK_ELOHIM, AppPreferences.KEY_MASK_ELOHIM_CUSTOM),
        MaskChoice.HYPHEN,
        "א-להים",
        listOf(MaskChoice.AS_IS, MaskChoice.ELOKIM, MaskChoice.HYPHEN, MaskChoice.CUSTOM),
    ),
    YHWH(
        "יהוה",
        "MaskYhwh",
        MaskStorageKeys(AppPreferences.KEY_MASK_YHWH, AppPreferences.KEY_MASK_YHWH_CUSTOM),
        MaskChoice.HEH,
        "",
        listOf(MaskChoice.HEH, MaskChoice.DALET, MaskChoice.CUSTOM),
    ),
    EL(
        "אל",
        "MaskEl",
        MaskStorageKeys(AppPreferences.KEY_MASK_EL, null),
        MaskChoice.HYPHEN,
        "א-ל",
        listOf(MaskChoice.AS_IS, MaskChoice.HYPHEN),
    ),
    SHADDAI(
        "שדי",
        "MaskShaddai",
        MaskStorageKeys(AppPreferences.KEY_MASK_SHADDAI, AppPreferences.KEY_MASK_SHADDAI_CUSTOM),
        MaskChoice.AS_IS,
        "שד-י",
        listOf(MaskChoice.AS_IS, MaskChoice.HYPHEN, MaskChoice.CUSTOM),
    ),
    ;

    fun label(choice: MaskChoice): String = if (choice == MaskChoice.HYPHEN) hyphenated else choice.label
}

/**
 * The observable mirror of the display and על הפרק preferences. Every setter
 * clamps to the contractual range before writing, because the percent and
 * spacing stores normalize out-of-range values back to their defaults.
 */
internal class ReadingPreferencesState(
    private val preferences: AppPreferences,
    private val customPreferences: ParashaCustomPreferences? = null,
) {
    private var masterState by mutableIntStateOf(masterPercentOf(preferences.fontFactor))
    private var pasukState by mutableIntStateOf(preferences.pasukFontPercent.roundToInt())
    private var perushState by mutableIntStateOf(preferences.perushFontPercent.roundToInt())
    private var articleState by mutableIntStateOf(preferences.articleFontPercent.roundToInt())
    private var spacingState by mutableDoubleStateOf(preferences.readingLetterSpacing)
    private var taamimState by mutableIntStateOf(preferences.taamimMode)
    private var maskingState by mutableStateOf(preferences.divineNameMaskingEnabled)
    private var choiceState by mutableStateOf(MaskedName.entries.associateWith(::storedChoice))
    private var customState by mutableStateOf(MaskedName.entries.associateWith(::storedCustom))
    private var backButtonState by mutableIntStateOf(preferences.inAppBackButton)
    private var perekToLoadState by mutableIntStateOf(preferences.perekToLoad)
    private var masoraState by mutableStateOf(preferences.masoraMenuEnabled)
    private var qriynotState by mutableStateOf(preferences.qriynotEnabled)
    private var inlineLimitState by mutableIntStateOf(preferences.inlineCommentaryLimit)
    private var aliyahCustomState by mutableStateOf(customPreferences?.aliyahCustom ?: MinhagPreferences.ALL_CUSTOMS)
    private var haftaraCustomState by mutableStateOf(customPreferences?.haftaraCustom ?: MinhagPreferences.ALL_CUSTOMS)

    /** Whether the מנהגי קריאה card can edit the shared parasha custom store. */
    val minhagEditable: Boolean get() = customPreferences != null

    var masterPercent: Int
        get() = masterState
        set(value) {
            masterState = clampPercent(value)
            preferences.fontFactor = masterState / PERCENT
        }

    var pasukPercent: Int
        get() = pasukState
        set(value) {
            pasukState = clampPercent(value)
            preferences.pasukFontPercent = pasukState.toDouble()
        }

    var perushPercent: Int
        get() = perushState
        set(value) {
            perushState = clampPercent(value)
            preferences.perushFontPercent = perushState.toDouble()
        }

    /** Effective pasuk text size in scaled points — master × pasuk percent. */
    val pasukEffectiveSize: Double
        get() = BASE_TEXT_SIZE * masterState / PERCENT * pasukState / PERCENT

    /** Effective perush text size in scaled points — master × perush percent. */
    val perushEffectiveSize: Double
        get() = BASE_TEXT_SIZE * masterState / PERCENT * perushState / PERCENT

    var articlePercent: Int
        get() = articleState
        set(value) {
            articleState = clampPercent(value)
            preferences.articleFontPercent = articleState.toDouble()
        }

    val articleEffectiveSize: Double
        get() = ARTICLE_BASE_TEXT_SIZE * masterState / PERCENT * articleState / PERCENT

    var letterSpacing: Double
        get() = spacingState
        set(value) {
            val clamped = value.coerceIn(0.0, AppPreferences.READING_LETTER_SPACING_MAX)
            spacingState = (clamped * PERCENT).roundToInt() / PERCENT
            preferences.readingLetterSpacing = spacingState
        }

    var taamimMode: Int
        get() = taamimState
        set(value) {
            taamimState = value
            preferences.taamimMode = value
        }

    var maskingEnabled: Boolean
        get() = maskingState
        set(value) {
            maskingState = value
            preferences.divineNameMaskingEnabled = value
        }

    fun choice(name: MaskedName): MaskChoice = choiceState.getValue(name)

    fun select(name: MaskedName, choice: MaskChoice) {
        choiceState = choiceState + (name to choice)
        preferences.putDivineNameMaskOption(name.keys.key, choice.stored)
    }

    fun custom(name: MaskedName): String = customState.getValue(name)

    fun updateCustom(name: MaskedName, text: String) {
        val key = name.keys.customKey ?: return
        val capped = text.take(AppPreferences.MAX_MASK_CUSTOM_LENGTH)
        customState = customState + (name to capped)
        preferences.putDivineNameMaskOption(key, capped)
    }

    var inAppBackButton: Int
        get() = backButtonState
        set(value) {
            backButtonState = value
            preferences.inAppBackButton = value
        }

    var perekToLoad: Int
        get() = perekToLoadState
        set(value) {
            perekToLoadState = value
            preferences.perekToLoad = value
        }

    var masoraEnabled: Boolean
        get() = masoraState
        set(value) {
            masoraState = value
            preferences.masoraMenuEnabled = value
        }

    var qriynotEnabled: Boolean
        get() = qriynotState
        set(value) {
            qriynotState = value
            preferences.qriynotEnabled = value
        }

    var inlineCommentaryLimit: Int
        get() = inlineLimitState
        set(value) {
            inlineLimitState = value.coerceIn(
                AppPreferences.INLINE_COMMENTARY_LIMIT_MIN,
                AppPreferences.INLINE_COMMENTARY_LIMIT_MAX,
            )
            preferences.inlineCommentaryLimit = inlineLimitState
        }

    /** Persisted aliyah custom shared with the parasha reader and cloud sync. */
    var aliyahCustom: String
        get() = aliyahCustomState
        set(value) {
            val normalized = MinhagPreferences.normalizeAliyahCustom(value)
            if (normalized == aliyahCustomState) return
            aliyahCustomState = normalized
            customPreferences?.aliyahCustom = normalized
            preferences.notifyExternalWrite()
        }

    /** Persisted Haftarah custom shared with the parasha reader and cloud sync. */
    var haftaraCustom: String
        get() = haftaraCustomState
        set(value) {
            val normalized = MinhagPreferences.normalizeHaftaraCustom(value)
            if (normalized == haftaraCustomState) return
            haftaraCustomState = normalized
            customPreferences?.haftaraCustom = normalized
            preferences.notifyExternalWrite()
        }

    private fun storedChoice(name: MaskedName): MaskChoice {
        val stored = preferences.divineNameMaskOption(name.keys.key, name.default.stored)
        // Unknown stored values render as-is in the reader, so the picker must say so too.
        return MaskChoice.entries.firstOrNull { it.stored == stored } ?: MaskChoice.AS_IS
    }

    private fun storedCustom(name: MaskedName): String =
        name.keys.customKey?.let(preferences::divineNameMaskCustom).orEmpty()

    private fun clampPercent(value: Int): Int = value.coerceIn(MIN_PERCENT, MAX_PERCENT)

    private fun masterPercentOf(factor: Double): Int = clampPercent((factor * PERCENT).roundToInt())

    companion object {
        val MIN_PERCENT = AppPreferences.FONT_PERCENT_MIN.toInt()
        val MAX_PERCENT = AppPreferences.FONT_PERCENT_MAX.toInt()
        private const val PERCENT = 100.0
        private const val BASE_TEXT_SIZE = 18.0
        private const val ARTICLE_BASE_TEXT_SIZE = 16.0
    }
}
