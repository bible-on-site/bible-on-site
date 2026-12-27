package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.os.Bundle
import androidx.core.os.BundleCompat
import androidx.savedstate.SavedStateRegistryOwner

private const val VALUE = "value"

/**
 * Writes [save] into the activity's instance state whether or not its owner is composed
 * at that moment, and returns what the previous activity wrote under [key].
 */
internal fun Context.retainAcrossRecreation(key: String, save: () -> HashMap<String, Any>): Map<*, *>? {
    val registry = (this as? SavedStateRegistryOwner)?.savedStateRegistry ?: return null
    val restored = registry.consumeRestoredStateForKey(key)
        ?.let { BundleCompat.getSerializable(it, VALUE, HashMap::class.java) }
    registry.unregisterSavedStateProvider(key)
    registry.registerSavedStateProvider(key) {
        Bundle().apply { putSerializable(VALUE, save()) }
    }
    return restored
}
