package com.tanah.daily929.dev.reader.ui

import android.view.View
import android.widget.Button
import android.widget.CheckBox
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat

/** Announces a clickable native reader view as a button while preserving existing delegates. */
internal fun View.announceAsButton() {
    applyRoleDelegate(className = Button::class.java.name, checkable = false, checked = false)
}

/** Announces a native reader toggle row as a checkable checkbox while preserving existing delegates. */
internal fun View.announceAsCheckBox(checked: Boolean) {
    applyRoleDelegate(className = CheckBox::class.java.name, checkable = true, checked = checked)
}

private fun View.applyRoleDelegate(className: String, checkable: Boolean, checked: Boolean) {
    val head = ViewCompat.getAccessibilityDelegate(this)
    val existing = findChainedDelegate<RoleAccessibilityDelegate>(head)
    if (existing != null) {
        existing.className = className
        existing.checkable = checkable
        existing.checked = checked
        return
    }
    ViewCompat.setAccessibilityDelegate(
        this,
        RoleAccessibilityDelegate(head, className, checkable, checked),
    )
}

private class RoleAccessibilityDelegate(
    override val previous: AccessibilityDelegateCompat?,
    var className: String,
    var checkable: Boolean,
    var checked: Boolean,
) : AccessibilityDelegateCompat(), ChainedAccessibilityDelegate {
    override fun onInitializeAccessibilityNodeInfo(
        host: View,
        info: AccessibilityNodeInfoCompat,
    ) {
        if (previous != null) {
            previous.onInitializeAccessibilityNodeInfo(host, info)
        } else {
            super.onInitializeAccessibilityNodeInfo(host, info)
        }
        info.className = className
        if (checkable) {
            info.isCheckable = true
            info.checked = if (checked) {
                AccessibilityNodeInfoCompat.CHECKED_STATE_TRUE
            } else {
                AccessibilityNodeInfoCompat.CHECKED_STATE_FALSE
            }
        }
    }
}
