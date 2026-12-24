package com.tanah.daily929.dev.preferences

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
) {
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

    /** Listener registration for the single preferences-changed event shape. */
    fun addChangeListener(listener: () -> Unit) {
        changeListeners.add(listener)
    }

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

        /** Default perek resolution — today's perek. */
        const val PEREK_TO_LOAD_DEFAULT = 0

        /** The platform-default in-app back visibility — hidden on Android. */
        const val IN_APP_BACK_DEFAULT = 0

        /** The explicit-show value of the in-app back tri-state. */
        const val IN_APP_BACK_SHOW = 1

        /** The hide value of the in-app back tri-state. */
        const val IN_APP_BACK_HIDE = 2

        private const val PEREK_TO_LOAD_LAST_LEARNT = 1
        private const val ABSENT_SENTINEL = -1
        private const val MIN_PEREK_ID = 1
        private const val MAX_PEREK_ID = 929

        private fun normalizePerekToLoad(value: Int): Int =
            if (value == PEREK_TO_LOAD_LAST_LEARNT) PEREK_TO_LOAD_LAST_LEARNT else PEREK_TO_LOAD_DEFAULT
    }
}
