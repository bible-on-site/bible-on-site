package com.tanah.daily929.dev.preferences

import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import com.tanah.daily929.dev.recitation.RecitationSettings
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import java.io.File
import java.io.IOException

private const val ORIGINAL_PAUSES = -1.0
private const val MAX_VERSE_PAUSE_MS = 5000.0
private val RECITATION_SPEED_RANGE = 0.5..2.0
private val RECITATION_VOLUME_RANGE = 0.0..1.0

private fun normalizeAudio(value: Double, fallback: Double, range: ClosedFloatingPointRange<Double>): Double =
    if (value.isFinite()) value.coerceIn(range) else fallback

private fun normalizeVersePause(value: Double): Int =
    normalizeAudio(value, ORIGINAL_PAUSES, ORIGINAL_PAUSES..MAX_VERSE_PAUSE_MS).toInt()

/**
 * Platform key/value edge for application preferences — the runtime shape of
 * what MAUI Essentials writes. Implemented on Android by the application's
 * default SharedPreferences store: at the production application identity
 * that is the same file the MAUI app writes, so preference continuity across
 * the in-place upgrade is structural rather than migrated.
 */
interface PreferenceKeyValueStore {
    /** Integer value for [key], or [defaultValue] when absent. */
    fun getInt(key: String, defaultValue: Int): Int

    /** Boolean value for [key], or [defaultValue] when absent. */
    fun getBoolean(key: String, defaultValue: Boolean): Boolean

    /** Stores an integer value. */
    fun putInt(key: String, value: Int)

    /** Stores a boolean value. */
    fun putBoolean(key: String, value: Boolean)

    /** String value for [key], or [defaultValue] when absent. */
    fun getString(key: String, defaultValue: String): String

    /** Stores a string value. */
    fun putString(key: String, value: String)

    /** Double value for [key], or [defaultValue] when absent or unparsable. */
    fun getDouble(key: String, defaultValue: Double): Double

    /** Stores a double value. */
    fun putDouble(key: String, value: Double)

    /** Removes [key] entirely — the absent state is meaningful for several keys. */
    fun remove(key: String)
}

/**
 * The offline shell's typed preference surface. Reads normalize at the
 * boundary exactly like the reference service — corrupt or out-of-range
 * stored values can never produce invalid state. Keys are the normative
 * inventory strings; they are migration-critical and must never be renamed.
 */
class AppPreferences(
    private val store: PreferenceKeyValueStore,
    bookmarkNamesFile: File? = null,
    atomicRename: AtomicFileRename = AndroidAtomicFileRename,
) : RecitationSettings {
    /** Receives recovery traces for unreadable stored values. */
    var diagnosticLogger: DiagnosticLogger = DiagnosticLogger.NO_OP

    private val bookmarkNames =
        BookmarkNameStore(store, bookmarkNamesFile, atomicRename) { diagnosticLogger.log(it) }

    init {
        if (store is SyncStampingPreferenceStore) {
            store.setWithoutSyncStamp {
                BookmarkNameStore(this, bookmarkNamesFile, atomicRename).migrateLegacy()
            }
        } else {
            bookmarkNames.migrateLegacy()
        }
    }

    /** Which perek the reader and featured card resolve: today's (0) or last learnt (1). */
    var perekToLoad: Int
        get() = normalizePerekToLoad(store.getInt(KEY_PEREK_TO_LOAD, PEREK_TO_LOAD_DEFAULT))
        set(value) {
            store.putInt(KEY_PEREK_TO_LOAD, normalizePerekToLoad(value))
            notifyChanged()
        }

    /** The last learnt perek id, or null when absent — the absent state is stored as removal. */
    var lastLearntPerek: Int?
        get() = store.getInt(KEY_LAST_LEARNT_PEREK, ABSENT_SENTINEL).takeIf { it in MIN_PEREK_ID..MAX_PEREK_ID }
        set(value) {
            if (value == null) {
                store.remove(KEY_LAST_LEARNT_PEREK)
            } else {
                store.putInt(KEY_LAST_LEARNT_PEREK, value.coerceIn(MIN_PEREK_ID, MAX_PEREK_ID))
            }
            notifyChanged()
        }

    /** Whether the masora tile/menu affordance is visible. */
    var masoraMenuEnabled: Boolean
        get() = store.getBoolean(KEY_MASORA_MENU_ENABLED, false)
        set(value) {
            store.putBoolean(KEY_MASORA_MENU_ENABLED, value)
            notifyChanged()
        }

    /**
     * Android-only in-app back button tri-state: 0=platform default, 1=show,
     * 2=hide. Visibility only — it never disables the OS Back behavior.
     */
    var inAppBackButton: Int
        get() = store.getInt(KEY_IN_APP_BACK_BUTTON, IN_APP_BACK_DEFAULT).takeIf {
            it in IN_APP_BACK_DEFAULT..IN_APP_BACK_HIDE
        } ?: IN_APP_BACK_DEFAULT
        set(value) {
            store.putInt(KEY_IN_APP_BACK_BUTTON, value)
            notifyChanged()
        }

    /** The master font-scaling factor — default 1.0, applied multiplicatively. */
    var fontFactor: Double
        get() = store.getDouble(KEY_FONT_FACTOR, 1.0).takeIf { it > 0 } ?: 1.0
        set(value) {
            store.putDouble(KEY_FONT_FACTOR, value)
            notifyChanged()
        }

    /** The pasuk-specific font percent — normalized into 50–200, default 100. */
    var pasukFontPercent: Double
        get() = normalizeFontPercent(store.getDouble(KEY_PASUK_FONT_PERCENT, FONT_PERCENT_DEFAULT))
        set(value) {
            store.putDouble(KEY_PASUK_FONT_PERCENT, normalizeFontPercent(value))
            notifyChanged()
        }

    /** Effective pasuk scaling factor: master × pasuk percent (#2461). */
    val pasukFontFactor: Double
        get() = fontFactor * pasukFontPercent / 100.0

    /** The perush-specific font percent — normalized into 50–200, default 100. */
    var perushFontPercent: Double
        get() = normalizeFontPercent(store.getDouble(KEY_PERUSH_FONT_PERCENT, FONT_PERCENT_DEFAULT))
        set(value) {
            store.putDouble(KEY_PERUSH_FONT_PERCENT, normalizeFontPercent(value))
            notifyChanged()
        }

    /** Effective perush scaling factor: master × perush percent. */
    val perushFontFactor: Double
        get() = fontFactor * perushFontPercent / 100.0

    var articleFontPercent: Double
        get() = normalizeFontPercent(store.getDouble(KEY_ARTICLE_FONT_PERCENT, FONT_PERCENT_DEFAULT))
        set(value) {
            store.putDouble(KEY_ARTICLE_FONT_PERCENT, normalizeFontPercent(value))
            notifyChanged()
        }

    val articleFontFactor: Double
        get() = fontFactor * articleFontPercent / 100.0

    /** Maximum commentary sources shown across a chapter — normalized to the reference 1–100 cap. */
    var inlineCommentaryLimit: Int
        get() = store.getInt(KEY_INLINE_COMMENTARY_LIMIT, INLINE_COMMENTARY_LIMIT_DEFAULT)
            .coerceIn(INLINE_COMMENTARY_LIMIT_MIN, INLINE_COMMENTARY_LIMIT_MAX)
        set(value) {
            store.putInt(
                KEY_INLINE_COMMENTARY_LIMIT,
                value.coerceIn(INLINE_COMMENTARY_LIMIT_MIN, INLINE_COMMENTARY_LIMIT_MAX),
            )
            notifyChanged()
        }

    /** Extra letter spacing for reading text in device-independent units — default 0.65, max 2. */
    var readingLetterSpacing: Double
        get() = normalizeReadingLetterSpacing(
            store.getDouble(KEY_READING_LETTER_SPACING, READING_LETTER_SPACING_DEFAULT),
        )
        set(value) {
            store.putDouble(KEY_READING_LETTER_SPACING, normalizeReadingLetterSpacing(value))
            notifyChanged()
        }

    /** עשרת הדברות display choice as the stored ordinal — 0 meshulav, 1 tachton, 2 elyon. */
    var taamimMode: Int
        get() = store.getInt(KEY_TAAMIM_MODE, TAAMIM_MESHULAV).takeIf { it in TAAMIM_MESHULAV..TAAMIM_ELYON }
            ?: TAAMIM_MESHULAV
        set(value) {
            store.putInt(KEY_TAAMIM_MODE, value.coerceIn(TAAMIM_MESHULAV, TAAMIM_ELYON))
            notifyChanged()
        }

    /** הסתר שם השם master toggle — default ON exactly like the reference. */
    var divineNameMaskingEnabled: Boolean
        get() = store.getBoolean(KEY_MASKING_ENABLED, true)
        set(value) {
            store.putBoolean(KEY_MASKING_ENABLED, value)
            notifyChanged()
        }

    /** Global קריינות switch — an unset preference resolves to enabled. */
    var qriynotEnabled: Boolean
        get() = store.getBoolean(KEY_QRIYNOT_ENABLED, true)
        set(value) {
            store.putBoolean(KEY_QRIYNOT_ENABLED, value)
            notifyChanged()
        }

    override var recitationSpeed: Double
        get() = normalizeAudio(store.getDouble(KEY_RECITATION_SPEED, 1.0), 1.0, RECITATION_SPEED_RANGE)
        set(value) {
            store.putDouble(KEY_RECITATION_SPEED, normalizeAudio(value, 1.0, RECITATION_SPEED_RANGE))
            notifyChanged()
        }

    override var recitationVolume: Double
        get() = normalizeAudio(store.getDouble(KEY_RECITATION_VOLUME, 1.0), 1.0, RECITATION_VOLUME_RANGE)
        set(value) {
            store.putDouble(KEY_RECITATION_VOLUME, normalizeAudio(value, 1.0, RECITATION_VOLUME_RANGE))
            notifyChanged()
        }

    /** The lessons channel volume — normalized to the same persisted 0–1 channel range. */
    var lessonsVolume: Double
        get() = normalizeAudio(store.getDouble(KEY_LESSONS_VOLUME, 1.0), 1.0, RECITATION_VOLUME_RANGE)
        set(value) {
            store.putDouble(KEY_LESSONS_VOLUME, normalizeAudio(value, 1.0, RECITATION_VOLUME_RANGE))
            notifyChanged()
        }

    /** MAUI stores the pause as a double; the engine works in whole milliseconds. */
    override var recitationVersePauseMs: Int
        get() = normalizeVersePause(store.getDouble(KEY_RECITATION_VERSE_PAUSE_MS, ORIGINAL_PAUSES))
        set(value) {
            store.putDouble(KEY_RECITATION_VERSE_PAUSE_MS, normalizeVersePause(value.toDouble()).toDouble())
            notifyChanged()
        }

    /** Whether the reader follows the sounding pasuk. */
    var recitationAutoScroll: Boolean
        get() = store.getBoolean(KEY_RECITATION_AUTO_SCROLL, true)
        set(value) {
            store.putBoolean(KEY_RECITATION_AUTO_SCROLL, value)
            notifyChanged()
        }

    /** Reads one divine-name replacement option string into the typed option. */
    fun divineNameMaskOption(key: String, defaultValue: String): String = store.getString(key, defaultValue)

    /** Writes one divine-name replacement option string. */
    fun putDivineNameMaskOption(key: String, value: String) {
        store.putString(key, value)
        notifyChanged()
    }

    /** Reads one custom replacement text, capped at the reference 40 characters. */
    fun divineNameMaskCustom(key: String): String = store.getString(key, "").take(MAX_MASK_CUSTOM_LENGTH)

    /** The bookmarked perakim id set — stored as the sorted JSON array of the reference. */
    var bookmarkedPerakim: Set<Int>
        get() = bookmarkNames.readIds()
        set(value) {
            bookmarkNames.writeIds(value)
            notifyChanged()
        }

    internal fun bookmarkedPerekNames(ids: Set<Int>): Map<Int, String> = try {
        bookmarkNames.read(ids)
    } catch (_: IOException) {
        emptyMap()
    }

    internal fun renameBookmark(perekId: Int, input: String): Boolean {
        val ids = bookmarkedPerakim
        if (perekId !in ids) return false
        return try {
            val names = bookmarkNames.read(ids)
            val name = input.trim()
            if (name != names[perekId].orEmpty()) {
                bookmarkNames.write(if (name.isEmpty()) names - perekId else names + (perekId to name))
                notifyChanged()
            }
            true
        } catch (_: IOException) {
            false
        }
    }

    internal fun removeBookmark(perekId: Int): Boolean = try {
        val ids = bookmarkedPerakim
        if (perekId in ids) bookmarkedPerakim = ids - perekId
        true
    } catch (_: IOException) {
        false
    }

    /** Toggles one perek bookmark; returns the new bookmarked state. */
    fun toggleBookmark(perekId: Int): Boolean {
        val current = bookmarkedPerakim
        if (perekId in current) return !removeBookmark(perekId)
        return try {
            bookmarkedPerakim = current + perekId
            true
        } catch (_: IOException) {
            false
        }
    }

    /** Removes a listener registered with [addChangeListener]. */
    fun removeChangeListener(listener: () -> Unit) {
        changeListeners.remove(listener)
    }

    /** Listener registration for the single preferences-changed event shape. */
    fun addChangeListener(listener: () -> Unit) {
        changeListeners.add(listener)
    }

    /** Publishes a write that bypassed the typed accessors: cloud sync application or a direct store write. */
    internal fun notifyExternalWrite() = notifyChanged()

    /** Raises the preferences-changed event every write funnels through. */
    private fun notifyChanged() {
        for (listener in changeListeners.toList()) {
            listener()
        }
    }

    private val changeListeners = mutableListOf<() -> Unit>()

    /** Normative preference keys and value constants. */
    companion object {
        /** Normative key for the perek-resolution preference. */
        const val KEY_PEREK_TO_LOAD = "perekToLoad"

        /** Normative key for the last learnt perek. */
        const val KEY_LAST_LEARNT_PEREK = "lastLearntPerek"

        /** Normative key for masora visibility. */
        const val KEY_MASORA_MENU_ENABLED = "masoraMenuEnabled"

        /** Normative key for the Android-only in-app back override. */
        const val KEY_IN_APP_BACK_BUTTON = "inAppBackButton"

        /** Normative key for the master font factor. */
        const val KEY_FONT_FACTOR = "fontFactor"

        /** Normative key for the pasuk font percent. */
        const val KEY_PASUK_FONT_PERCENT = "pasukFontPercent"

        /** Normative key for the perush font percent. */
        const val KEY_PERUSH_FONT_PERCENT = "perushFontPercent"
        const val KEY_ARTICLE_FONT_PERCENT = "articleFontPercent"

        /** Normative key for the inline commentary cap. */
        const val KEY_INLINE_COMMENTARY_LIMIT = "inlineCommentaryLimit"

        /** Normative key for the reading letter spacing. */
        const val KEY_READING_LETTER_SPACING = "readingLetterSpacing"

        /** Normative key for the taamim display mode ordinal. */
        const val KEY_TAAMIM_MODE = "taamimMode"

        /** Normative key for the masking master toggle. */
        const val KEY_MASKING_ENABLED = "divineNameMaskingEnabled"

        /** Normative key for the bookmarked perakim JSON array. */
        const val KEY_BOOKMARKED_PERAKIM = "bookmarkedPerakim"

        /** Normative key for the קריינות switch. */
        const val KEY_QRIYNOT_ENABLED = "qriynotEnabled"

        /** Normative key for the recitation speed. */
        const val KEY_RECITATION_SPEED = "recitationSpeed"

        /** Normative key for the recitation volume. */
        const val KEY_RECITATION_VOLUME = "recitationVolume"

        /** Normative key for the lessons volume. */
        const val KEY_LESSONS_VOLUME = "lessonsVolume"

        /** Normative key for the pause between pesukim. */
        const val KEY_RECITATION_VERSE_PAUSE_MS = "recitationVersePauseMs"

        /** Normative key for following the sounding pasuk. */
        const val KEY_RECITATION_AUTO_SCROLL = "recitationAutoScroll"

        /** Normative keys for the per-name masking options. */
        const val KEY_MASK_ELOHIM = "divineNameMaskElohim"

        /** Normative key for the אלהים custom replacement. */
        const val KEY_MASK_ELOHIM_CUSTOM = "divineNameMaskElohimCustom"

        /** Normative key for the יהוה masking option. */
        const val KEY_MASK_YHWH = "divineNameMaskYhwh"

        /** Normative key for the יהוה custom replacement. */
        const val KEY_MASK_YHWH_CUSTOM = "divineNameMaskYhwhCustom"

        /** Normative key for the אל masking option. */
        const val KEY_MASK_EL = "divineNameMaskEl"

        /** Normative key for the שדי masking option. */
        const val KEY_MASK_SHADDAI = "divineNameMaskShaddai"

        /** Normative key for the שדי custom replacement. */
        const val KEY_MASK_SHADDAI_CUSTOM = "divineNameMaskShaddaiCustom"

        /** Taamim mode ordinals exactly as stored. */
        const val TAAMIM_MESHULAV = 0

        /** Tachton ordinal. */
        const val TAAMIM_TACHTON = 1

        /** Elyon ordinal. */
        const val TAAMIM_ELYON = 2

        /** Default perek resolution — today's perek. */
        const val PEREK_TO_LOAD_DEFAULT = 0

        /** The platform-default in-app back visibility — shown in the home-navigation chrome on Android. */
        const val IN_APP_BACK_DEFAULT = 0

        /** The explicit-show value of the in-app back tri-state. */
        const val IN_APP_BACK_SHOW = 1

        /** The hide value of the in-app back tri-state. */
        const val IN_APP_BACK_HIDE = 2

        /** Font percent normalization bounds and default. */
        const val FONT_PERCENT_MIN = 50.0

        /** Upper font percent bound. */
        const val FONT_PERCENT_MAX = 200.0

        /** Default font percent. */
        const val FONT_PERCENT_DEFAULT = 100.0

        /** Inline commentary cap normalization bounds and default. */
        const val INLINE_COMMENTARY_LIMIT_MIN = 1

        /** Maximum inline commentary cap. */
        const val INLINE_COMMENTARY_LIMIT_MAX = 100

        /** Default inline commentary cap. */
        const val INLINE_COMMENTARY_LIMIT_DEFAULT = 5

        /** Default reading letter spacing in dips. */
        const val READING_LETTER_SPACING_DEFAULT = 0.65

        /** Maximum reading letter spacing in dips. */
        const val READING_LETTER_SPACING_MAX = 2.0

        /** The custom replacement length cap of the reference. */
        const val MAX_MASK_CUSTOM_LENGTH = 40

        private const val PEREK_TO_LOAD_LAST_LEARNT = 1
        private const val ABSENT_SENTINEL = -1
        internal const val MIN_PEREK_ID = 1
        internal const val MAX_PEREK_ID = 929

        private fun normalizePerekToLoad(value: Int): Int =
            if (value == PEREK_TO_LOAD_LAST_LEARNT) PEREK_TO_LOAD_LAST_LEARNT else PEREK_TO_LOAD_DEFAULT

        private fun normalizeFontPercent(value: Double): Double =
            if (value.isFinite()) value.coerceIn(FONT_PERCENT_MIN, FONT_PERCENT_MAX) else FONT_PERCENT_DEFAULT

        private fun normalizeReadingLetterSpacing(value: Double): Double =
            if (value.isFinite()) value.coerceIn(0.0, READING_LETTER_SPACING_MAX) else READING_LETTER_SPACING_DEFAULT
    }
}
