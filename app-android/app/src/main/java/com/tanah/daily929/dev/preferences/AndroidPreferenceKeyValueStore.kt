package com.tanah.daily929.dev.preferences

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/**
 * Android SharedPreferences implementation of the key/value edge, bound to
 * the application's default preferences file. At the production application
 * identity this is byte-for-byte the file MAUI Essentials writes, so durable
 * preference continuity across the in-place upgrade is structural — reading
 * migration-relevant keys never writes or resets user-authored state.
 */
class AndroidPreferenceKeyValueStore internal constructor(
    private val preferences: SharedPreferences,
) : PreferenceKeyValueStore {
    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(
            "${context.applicationContext.packageName}$PREFERENCES_FILE_SUFFIX",
            Context.MODE_PRIVATE,
        ),
    )

    /** Whether this entry was written, independently of its value. */
    internal fun contains(key: String): Boolean = preferences.contains(key)

    /** Integer value for [key], or [defaultValue] when absent or type-mismatched. */
    override fun getInt(key: String, defaultValue: Int): Int = try {
        preferences.getInt(key, defaultValue)
    } catch (_: ClassCastException) {
        // MAUI Essentials stores ints as ints, but a foreign or corrupt entry
        // normalizes to the default rather than crashing the boundary.
        defaultValue
    }

    /** Boolean value for [key], or [defaultValue] when absent or type-mismatched. */
    override fun getBoolean(key: String, defaultValue: Boolean): Boolean = try {
        preferences.getBoolean(key, defaultValue)
    } catch (_: ClassCastException) {
        defaultValue
    }

    /** Stores an integer value. */
    override fun putInt(key: String, value: Int) {
        preferences.edit { putInt(key, value) }
    }

    /** Stores a boolean value. */
    override fun putBoolean(key: String, value: Boolean) {
        preferences.edit { putBoolean(key, value) }
    }

    /** String or donor Long value for [key], or [defaultValue] otherwise. */
    override fun getString(key: String, defaultValue: String): String = try {
        preferences.getString(key, defaultValue) ?: defaultValue
    } catch (_: ClassCastException) {
        (preferences.all[key] as? Long)?.toString() ?: defaultValue
    }

    /** Stores a string value. */
    override fun putString(key: String, value: String) {
        preferences.edit().putString(key, value).apply()
    }

    /**
     * Double value for [key]. MAUI Essentials has no native SharedPreferences
     * double type — it writes the invariant-culture string — so reads parse
     * the stored string and normalize corruption to the default.
     */
    override fun getDouble(key: String, defaultValue: Double): Double = try {
        preferences.getString(key, null)?.toDoubleOrNull() ?: defaultValue
    } catch (_: ClassCastException) {
        defaultValue
    }

    /** Stores a double value as the invariant string MAUI Essentials writes. */
    override fun putDouble(key: String, value: Double) {
        preferences.edit().putString(key, value.toString()).apply()
    }

    /** Removes [key] entirely — the absent state is meaningful for several keys. */
    override fun remove(key: String) {
        preferences.edit { remove(key) }
    }

    private companion object {
        /**
         * The platform default-preferences file suffix — `<applicationId>_preferences`
         * is exactly what MAUI Essentials writes, so binding dynamically keeps
         * continuity correct at the production identity and honest in the
         * development lanes.
         */
        private const val PREFERENCES_FILE_SUFFIX = "_preferences"
    }
}
