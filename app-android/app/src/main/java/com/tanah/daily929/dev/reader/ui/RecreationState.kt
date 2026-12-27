package com.tanah.daily929.dev.reader.ui

import android.os.Bundle
import android.view.View
import androidx.core.os.BundleCompat
import androidx.savedstate.SavedStateRegistryOwner

private const val VALUE = "value"

/**
 * Writes [save] into the activity's instance state while this view is on screen, composed
 * or not, and returns what the previous activity wrote under [key]. A discarded view writes
 * nothing.
 */
internal fun View.retainAcrossRecreation(key: String, save: () -> HashMap<String, Any>): Map<*, *>? {
    val registry = (context as? SavedStateRegistryOwner)?.savedStateRegistry ?: return null
    val restored = registry.consumeRestoredStateForKey(key)
        ?.let { BundleCompat.getSerializable(it, VALUE, HashMap::class.java) }
    registry.unregisterSavedStateProvider(key)
    registry.registerSavedStateProvider(key) {
        Bundle().apply { if (isAttachedToWindow) putSerializable(VALUE, save()) }
    }
    return restored
}
