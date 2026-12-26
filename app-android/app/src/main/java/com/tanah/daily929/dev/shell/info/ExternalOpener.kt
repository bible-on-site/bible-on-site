package com.tanah.daily929.dev.shell.info

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri

/** Hands [url] to the platform; false when no installed app can take it. */
internal fun openExternal(context: Context, url: String): Boolean {
    val action = if (url.startsWith("mailto:")) Intent.ACTION_SENDTO else Intent.ACTION_VIEW
    return try {
        context.startActivity(Intent(action, url.toUri()))
        true
    } catch (ex: ActivityNotFoundException) {
        System.err.println("No app available for external link: ${ex.javaClass.simpleName}")
        false
    }
}
