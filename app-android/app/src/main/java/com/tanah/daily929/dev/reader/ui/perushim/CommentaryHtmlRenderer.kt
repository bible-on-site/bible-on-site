package com.tanah.daily929.dev.reader.ui.perushim

import android.graphics.Color
import android.text.Html
import android.text.Spannable
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ClickableSpan
import android.text.style.URLSpan
import android.view.View

/** Clickable span that routes commentary links through the reader's conservative classifier. */
private class CommentaryLinkSpan(
    private val url: String,
    private val onLink: (String) -> Unit,
) : ClickableSpan() {
    /** Handles one link activation. */
    override fun onClick(widget: View) {
        onLink(url)
    }

    /** Keeps the reference link ink without platform-inverted colors. */
    override fun updateDrawState(ds: TextPaint) {
        super.updateDrawState(ds)
        ds.color = LINK_INK
    }

    private companion object {
        private const val LINK_INK = 0xFF1552AC.toInt()
    }
}

/** Android HTML rendering edge for commentary notes. */
object CommentaryHtmlRenderer {
    /**
     * Parses the pipeline's bounded trusted commentary HTML and rewrites URL
     * spans so activation goes through classification instead of the platform's
     * implicit browser dispatch.
     */
    fun render(html: String, onLink: (String) -> Unit): CharSequence {
        val spanned = Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY)
        if (spanned !is Spannable) {
            return spanned
        }
        for (span in spanned.getSpans(0, spanned.length, URLSpan::class.java)) {
            val start = spanned.getSpanStart(span)
            val end = spanned.getSpanEnd(span)
            val flags = spanned.getSpanFlags(span)
            spanned.removeSpan(span)
            spanned.setSpan(CommentaryLinkSpan(span.url, onLink), start, end, flags)
        }
        return spanned
    }

    /** Default foreground ink of ordinary commentary text. */
    const val COMMENTARY_TEXT_LIGHT: Int = 0xFF295D9D.toInt()

    /** Primary ink of commentary names. */
    const val PERUSH_NAME_LIGHT: Int = 0xFF1552AC.toInt()

    /** Transparent color constant shared by perushim rows. */
    const val TRANSPARENT: Int = Color.TRANSPARENT
}
