package com.tanah.daily929.dev.preferences

/** Type-separated in-memory preference edge shared by host preference tests. */
internal class InMemoryPreferenceStore : PreferenceKeyValueStore {
    private val ints = mutableMapOf<String, Int>()
    private val bools = mutableMapOf<String, Boolean>()
    private val strings = mutableMapOf<String, String>()
    private val doubles = mutableMapOf<String, Double>()

    override fun getInt(key: String, defaultValue: Int): Int = ints[key] ?: defaultValue
    override fun getBoolean(key: String, defaultValue: Boolean): Boolean = bools[key] ?: defaultValue
    override fun putInt(key: String, value: Int) {
        ints[key] = value
    }

    override fun putBoolean(key: String, value: Boolean) {
        bools[key] = value
    }

    override fun getString(key: String, defaultValue: String): String = strings[key] ?: defaultValue
    override fun putString(key: String, value: String) {
        strings[key] = value
    }

    override fun getDouble(key: String, defaultValue: Double): Double = doubles[key] ?: defaultValue
    override fun putDouble(key: String, value: Double) {
        doubles[key] = value
    }

    override fun remove(key: String) {
        ints.remove(key)
        bools.remove(key)
        strings.remove(key)
        doubles.remove(key)
    }
}
