package com.tanah.daily929.dev.reader.ui

import android.view.View
import android.widget.Button
import android.widget.CheckBox
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat

/** Announces a clickable native reader view as a button while preserving existing delegates. */
internal fun View.announceAsButton() {
    val previous = ViewCompat.getAccessibilityDelegate(this)
    ViewCompat.setAccessibilityDelegate(
        this,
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
                info.className = Button::class.java.name
            }
        },
    )
}

/** Announces a native reader toggle row as a checkable checkbox while preserving existing delegates. */
internal fun View.announceAsCheckBox(checked: Boolean) {
    val previous = ViewCompat.getAccessibilityDelegate(this)
    ViewCompat.setAccessibilityDelegate(
        this,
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
                info.className = CheckBox::class.java.name
                info.isCheckable = true
                info.checked = if (checked) {
                    AccessibilityNodeInfoCompat.CHECKED_STATE_TRUE
                } else {
                    AccessibilityNodeInfoCompat.CHECKED_STATE_FALSE
                }
            }
        },
    )
}
