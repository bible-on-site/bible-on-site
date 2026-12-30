package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.Html
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ClickableSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.text.style.URLSpan
import android.view.View
import com.tanah.daily929.dev.shell.theme.AlHeperekEmphasisSpan
import com.tanah.daily929.dev.shell.theme.AlHeperekFace

/** Clickable span that routes commentary links through the reader's conservative classifier. */
private class CommentaryLinkSpan(
    private val url: String,
    private val onLink: (String) -> Unit,
    private val dark: Boolean,
) : ClickableSpan() {
    /** Handles one link activation. */
    override fun onClick(widget: View) {
        onLink(url)
    }

    /** Keeps the reference link ink without platform-inverted colors. */
    override fun updateDrawState(ds: TextPaint) {
        super.updateDrawState(ds)
        ds.color = if (dark) LINK_INK_DARK else LINK_INK_LIGHT
    }

    private companion object {
        private const val LINK_INK_LIGHT = 0xFF1552AC.toInt()
        private const val LINK_INK_DARK = 0xFFAACBFF.toInt()
    }
}

/** Android HTML rendering edge for commentary notes. */
object CommentaryHtmlRenderer {
    /**
     * Parses the pipeline's bounded trusted commentary HTML and rewrites URL
     * spans so activation goes through classification instead of the platform's
     * implicit browser dispatch.
     */
    fun render(context: Context, html: String, onLink: (String) -> Unit, dark: Boolean = false): CharSequence {
        val spanned = SpannableStringBuilder(Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY))
        applyAlHeperekEmphasis(context, spanned)
        for (span in spanned.getSpans(0, spanned.length, URLSpan::class.java)) {
            val start = spanned.getSpanStart(span)
            val end = spanned.getSpanEnd(span)
            val flags = spanned.getSpanFlags(span)
            spanned.removeSpan(span)
            spanned.setSpan(CommentaryLinkSpan(span.url, onLink, dark), start, end, flags)
        }
        return spanned
    }

    private fun applyAlHeperekEmphasis(context: Context, text: Spannable) {
        for (span in text.getSpans(0, text.length, TypefaceSpan::class.java)) {
            text.removeSpan(span)
        }
        for (span in text.getSpans(0, text.length, StyleSpan::class.java)) {
            val boldFace = if (span.style and Typeface.BOLD != 0) AlHeperekFace.Bold.load(context) else null
            val italic = span.style and Typeface.ITALIC != 0
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            val flags = text.getSpanFlags(span)
            text.removeSpan(span)
            text.setSpan(AlHeperekEmphasisSpan(boldFace, italic), start, end, flags)
        }
    }

    /** Foreground ink of ordinary commentary text. */
    const val COMMENTARY_TEXT_LIGHT: Int = 0xFF295D9D.toInt()

    /** Dark foreground ink of ordinary commentary text. */
    const val COMMENTARY_TEXT_DARK: Int = 0xFFBED6FF.toInt()

    /** Primary ink of commentary names. */
    const val PERUSH_NAME_LIGHT: Int = 0xFF1552AC.toInt()

    /** Accent ink of commentary names in dark mode. */
    const val PERUSH_NAME_DARK: Int = 0xFFAACBFF.toInt()

    /** Transparent color constant shared by perushim rows. */
    const val TRANSPARENT: Int = Color.TRANSPARENT
}
