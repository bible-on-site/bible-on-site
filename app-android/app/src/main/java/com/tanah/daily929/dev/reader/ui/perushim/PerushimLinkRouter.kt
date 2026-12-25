package com.tanah.daily929.dev.reader.ui.perushim

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.reader.perushim.ContentLinkClassifier
import com.tanah.daily929.dev.reader.perushim.ContentLinkTarget

/**
 * Routing edge of commentary content links: in-app perek links navigate
 * natively through the shell callback while pedia entries, site pages, and
 * external links leave through the browser. Malformed links never navigate.
 */
internal class PerushimLinkRouter(
    private val context: Context,
    private val onOpenPerek: (AppLink.Target) -> Unit,
) {
    /** Classifies [href] and routes it to the native navigator or the browser. */
    fun route(href: String) {
        when (val target = ContentLinkClassifier.classify(href)) {
            is ContentLinkTarget.Perek -> onOpenPerek(target.target)
            is ContentLinkTarget.PediaEntry -> openExternal(target.href)
            is ContentLinkTarget.SitePage -> openExternal(target.href)
            is ContentLinkTarget.External -> openExternal(target.href)
            null -> Unit
        }
    }

    private fun openExternal(href: String) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(href)))
        } catch (ex: ActivityNotFoundException) {
            System.err.println("No browser available for commentary link: ${ex.javaClass.simpleName}")
        }
    }
}
