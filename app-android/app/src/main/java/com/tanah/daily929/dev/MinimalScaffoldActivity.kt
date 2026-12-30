package com.tanah.daily929.dev

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.view.View
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

private const val SCAFFOLD_TEXT_SIZE_SP = 20f

/** Minimal launchable scaffold shared by the non-debug validation lanes. */
open class MinimalScaffoldActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val message = alHeperekTextView(this).apply {
            text = getString(R.string.scaffold_message)
            gravity = Gravity.CENTER
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            textDirection = View.TEXT_DIRECTION_RTL
            textSize = SCAFFOLD_TEXT_SIZE_SP
        }
        setContentView(message)
    }
}
