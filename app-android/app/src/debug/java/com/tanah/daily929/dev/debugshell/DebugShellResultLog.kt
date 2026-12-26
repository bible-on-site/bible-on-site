package com.tanah.daily929.dev.debugshell

import android.content.Context
import android.widget.TextView
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

private const val LOG_TEXT_SIZE_SP = 12f

/** Selectable result-log sink shared by the debug shell view and probe runtime. */
internal class DebugShellResultLog(context: Context) {
    /** View hosted by the debug shell content layout. */
    val view: TextView = alHeperekTextView(context).apply {
        textSize = LOG_TEXT_SIZE_SP
        setTextIsSelectable(true)
    }

    /** Appends one rendered probe or shell status line. */
    fun append(line: String) {
        view.append(line)
        view.append("\n")
    }
}
