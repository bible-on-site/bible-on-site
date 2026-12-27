package com.tanah.daily929.dev.reader.ui

import android.view.View
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat

/**
 * Stable production-spelled accessibility resource ids for native reader controls.
 * Android compiles validation-lane resources under the lane application id, while
 * migrated MAUI automation must keep addressing the production `com.tanah.daily929`
 * contract. The accessibility node is the supported automation surface; overriding
 * only its resource-name projection avoids colliding with framework view ids.
 */
internal object ProductionAutomation {
    /** Projects [automationName] as `com.tanah.daily929:id/<name>` on [view]'s accessibility node. */
    fun apply(view: View, automationName: String) {
        val resourceName = "com.tanah.daily929:id/$automationName"
        val previous = ViewCompat.getAccessibilityDelegate(view)
        ViewCompat.setAccessibilityDelegate(
            view,
            object : AccessibilityDelegateCompat() {
                override fun onInitializeAccessibilityNodeInfo(
                    host: View,
                    info: AccessibilityNodeInfoCompat,
                ) {
                    if (previous != null) {
                        previous.onInitializeAccessibilityNodeInfo(host, info)
                    } else {
                        super.onInitializeAccessibilityNodeInfo(host, info)
                    }
                    info.viewIdResourceName = resourceName
                }
            },
        )
    }
}
