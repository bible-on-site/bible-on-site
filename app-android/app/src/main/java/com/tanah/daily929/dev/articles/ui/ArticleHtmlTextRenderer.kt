package com.tanah.daily929.dev.articles.ui

import android.content.Context
import android.os.Build
import android.text.method.LinkMovementMethod
import android.view.View
import android.widget.TextView
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

/** Shared article HTML rendering and native text-view configuration. */
internal class ArticleHtmlTextRenderer(
    private val context: Context,
    private val onLink: (String) -> Unit,
) {
    /** Renders article HTML through the existing commentary renderer and link contract. */
    fun render(html: String): CharSequence = CommentaryHtmlRenderer.render(
        context,
        UNSUPPORTED_HTML.replace(html, ""),
        onLink,
    )

    /** Creates the article text view configuration shared by the lead and every body text fragment. */
    fun createTextView(): TextView = alHeperekTextView(context).apply {
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        textDirection = View.TEXT_DIRECTION_RTL
        textAlignment = View.TEXT_ALIGNMENT_VIEW_START
        movementMethod = LinkMovementMethod.getInstance()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            justificationMode = android.graphics.text.LineBreaker.JUSTIFICATION_MODE_INTER_WORD
        }
    }

    private companion object {
        private val UNSUPPORTED_HTML = Regex(
            """<(script|style|iframe)\b[^>]*>.*?</\1\s*>""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    }
}
