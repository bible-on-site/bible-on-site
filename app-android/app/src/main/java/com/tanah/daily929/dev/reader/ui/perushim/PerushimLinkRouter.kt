package com.tanah.daily929.dev.reader.ui.perushim

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.reader.perushim.ContentLinkClassifier
import com.tanah.daily929.dev.reader.perushim.ContentLinkTarget
import com.tanah.daily929.dev.tanahpedia.pediaSlug

/**
 * Routing edge of commentary content links: in-app perek links navigate
 * natively through shell callbacks; other site pages and external links open
 * in the browser. Malformed links never navigate.
 */
internal class PerushimLinkRouter(
    private val context: Context,
    private val onOpenPerek: (AppLink.Target) -> Unit,
    private val onOpenPedia: (String) -> Unit,
) {
    /** Classifies [href] and routes it to the native navigator or the browser. */
    fun route(href: String) {
        when (val target = ContentLinkClassifier.classify(href)) {
            is ContentLinkTarget.Perek -> onOpenPerek(target.target)
            is ContentLinkTarget.PediaEntry -> pediaSlug(target.href)?.let(onOpenPedia)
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
