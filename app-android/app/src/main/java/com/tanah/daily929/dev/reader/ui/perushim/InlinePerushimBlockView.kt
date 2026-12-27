package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.os.Build
import android.text.SpannableString
import android.text.method.LinkMovementMethod
import android.text.style.BackgroundColorSpan
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.dp
import com.tanah.daily929.dev.search.SearchMatch
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

/** Exact indexed identity of one perush hit a block must highlight and measure. */
class InlinePerushMatchIdentity(
    /** Plain indexed body of the matched note row. */
    val noteText: String,
    /** Normalized-or-raw search phrase that produced the hit. */
    val searchPhrase: String,
    /** Indexed note row inside the pasuk — exact duplicate-breaking identity. */
    val noteIdx: Int,
)

/**
 * One inline commentary block. The fixed-height loading slot holds the row
 * until HTML materializes; neither the perush name nor stale content can flash
 * alone, and a detach/rebind serial retires any late background publication.
 */
class InlinePerushimBlockView(
    context: Context,
) : LinearLayout(context) {
    private val loadingSlot = FrameLayout(context)
    private val contentColumn = LinearLayout(context)
    private val nameView = alHeperekTextView(context, AlHeperekFace.Bold)
    private val contentView = alHeperekTextView(context)
    private var loadSerial = 0

    /** Perush identity used by the commentary progress measurement. */
    var perushId: Int = 0
        private set

    /** Pasuk identity of this block, assigned by the page while it is inserted. */
    var pasukNum: Int = 0

    /**
     * Automation id carried by the perush-name view. Inline rows keep the
     * `InlinePerushName` default; the focused-pasuk overlay retags its rows
     * with `FocusedPerushName` to match the reference automation contract.
     */
    var nameAutomationId: Int = R.id.InlinePerushName
        set(value) {
            field = value
            applyNameAutomation()
        }

    /** Whether final content is visible; loading slots never fabricate progress shares. */
    var contentReady: Boolean = false
        private set

    private var matchIdentity: InlinePerushMatchIdentity? = null
    private var rawMatchRange: Pair<Int, Int>? = null
    private var loadedRecords: List<PerushNoteRecord>? = null
    private var matchHighlightSpan: BackgroundColorSpan? = null

    /**
     * Assigns the exact search-hit identity this block highlights. When final
     * content is already visible — the cross-chapter landing path resolves
     * after inline settlement — the span applies in place without redecoding.
     */
    fun setSearchMatchIdentity(identity: InlinePerushMatchIdentity) {
        matchIdentity = identity
        val records = loadedRecords ?: return
        val rendered = SpannableString(contentView.text)
        applySearchMatch(records, rendered)
        contentView.text = rendered
    }

    /** Whether the assigned hit resolved inside this block's rendered content. */
    fun hasResolvedSearchMatch(): Boolean = rawMatchRange != null

    /** The exact HTML-content view whose passed-top fraction the reference measures. */
    val progressMeasurementTarget: View get() = contentView

    /** The exact rendered-content view whose layout carries match lines. */
    val matchMeasurementTarget: View get() = contentView

    /** The perush-name header view the verified landing keeps visible when it fits. */
    val nameMeasurementTarget: View get() = nameView

    /**
     * Vertical pixel bounds of the match inside [contentView], or null before
     * text layout/span resolution. Multi-line matches measure through their
     * final line exactly like the reference landing probe.
     */
    fun searchMatchBoundsPx(): Pair<Int, Int>? {
        val range = rawMatchRange
        val layout = contentView.layout
        val textLength = contentView.text.length
        if (range == null || layout == null || textLength == 0) {
            return null
        }
        val startOffset = range.first.coerceIn(0, textLength - 1)
        val endOffset = if (range.second > range.first) {
            (range.second - 1).coerceIn(startOffset, textLength - 1)
        } else {
            startOffset
        }
        val startLine = layout.getLineForOffset(startOffset)
        val endLine = layout.getLineForOffset(endOffset)
        val top = contentView.totalPaddingTop + layout.getLineTop(startLine)
        val bottom = contentView.totalPaddingTop + layout.getLineBottom(endLine)
        return top to bottom
    }

    init {
        orientation = VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        contentColumn.orientation = VERTICAL
        contentColumn.visibility = View.GONE
        applyNameAutomation()
        applyTheme()
        nameView.textDirection = View.TEXT_DIRECTION_RTL
        contentView.textDirection = View.TEXT_DIRECTION_RTL
        contentView.movementMethod = LinkMovementMethod.getInstance()
        contentView.setLineSpacing(0f, COMMENTARY_LINE_HEIGHT_MULTIPLIER)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Compile-time inlining keeps the API-29 constant holder off the API 26-28 runtime path.
            contentView.justificationMode = android.graphics.text.LineBreaker.JUSTIFICATION_MODE_INTER_WORD
        }
        val spinner = ProgressBar(context)
        loadingSlot.addView(
            spinner,
            FrameLayout.LayoutParams(dp(LOADING_SPINNER_SIZE_DP), dp(LOADING_SPINNER_SIZE_DP), Gravity.CENTER),
        )
        contentColumn.addView(nameView)
        contentColumn.addView(contentView)
        addView(loadingSlot, LayoutParams(LayoutParams.MATCH_PARENT, dp(LOADING_SLOT_HEIGHT_DP)))
        addView(contentColumn, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    private fun applyNameAutomation() {
        nameView.id = nameAutomationId
        ProductionAutomation.apply(
            nameView,
            if (nameAutomationId == R.id.FocusedPerushName) "FocusedPerushName" else "InlinePerushName",
        )
    }

    private fun applyTheme() {
        val dark = ReaderTheme.isDark(context)
        nameView.setTextColor(
            if (dark) CommentaryHtmlRenderer.PERUSH_NAME_DARK else CommentaryHtmlRenderer.PERUSH_NAME_LIGHT,
        )
        contentView.setTextColor(
            if (dark) CommentaryHtmlRenderer.COMMENTARY_TEXT_DARK else CommentaryHtmlRenderer.COMMENTARY_TEXT_LIGHT,
        )
    }

    /** Binds [display] and starts its blocking loader on the inputs' background executor. */
    fun bind(display: PerushNoteDisplay, inputs: InlinePerushimBindInputs) {
        val serial = ++loadSerial
        perushId = display.perushId
        contentReady = false
        loadedRecords = null
        rawMatchRange = null
        matchHighlightSpan = null
        applyTheme()
        nameView.text = display.perushName
        nameView.textSize = (PERUSH_NAME_BASE_SP * inputs.fontFactor).toFloat()
        contentView.textSize = (PERUSH_CONTENT_BASE_SP * inputs.fontFactor).toFloat()
        contentView.text = ""
        loadingSlot.visibility = View.VISIBLE
        contentColumn.visibility = View.GONE
        inputs.background.execute {
            val result = loadContents(display)
            inputs.handler.post {
                publishIfCurrent(serial, result, inputs.onLink)
                if (serial == loadSerial) {
                    contentView.post {
                        if (serial == loadSerial) {
                            inputs.onContentReady()
                        }
                    }
                }
            }
        }
    }

    /** Retires in-flight publication when the row leaves the window. */
    override fun onDetachedFromWindow() {
        loadSerial++
        super.onDetachedFromWindow()
    }

    private fun loadContents(display: PerushNoteDisplay): List<PerushNoteRecord> = try {
        display.contentLoader?.invoke() ?: display.noteRecords
    } catch (ex: InvalidPerushNoteBlobException) {
        // Deliberate failure boundary: one corrupt commentary cell degrades without affecting scripture.
        System.err.println("Perush content decode failed: ${ex.message}")
        listOf(PerushNoteRecord(display.perushId, 0, 0, "לא ניתן לטעון את הפירוש"))
    }

    private fun publishIfCurrent(serial: Int, records: List<PerushNoteRecord>, onLink: (String) -> Unit) {
        if (serial != loadSerial) {
            return
        }
        val dark = ReaderTheme.isDark(context)
        applyTheme()
        loadedRecords = records
        val contents = records.map { it.content }
        val rendered = SpannableString(
            CommentaryHtmlRenderer.render(context, contents.joinToString(" "), onLink, dark),
        )
        applySearchMatch(records, rendered)
        contentView.text = rendered
        loadingSlot.visibility = View.GONE
        contentColumn.visibility = View.VISIBLE
        contentReady = true
    }

    /** Resolves and paints the assigned normalized match inside one rendered content instance. */
    private fun applySearchMatch(records: List<PerushNoteRecord>, rendered: SpannableString) {
        matchHighlightSpan?.let(rendered::removeSpan)
        matchHighlightSpan = null
        rawMatchRange = null
        val identity = matchIdentity ?: return
        val noteOrdinal = records.indexOfFirst { it.noteIdx == identity.noteIdx }.takeIf { it >= 0 }
        val span = SearchMatch.locateInJoinedNotes(
            noteContents = records.map { it.content },
            matchedNotePlain = identity.noteText,
            query = identity.searchPhrase,
            noteOrdinal = noteOrdinal,
        ) ?: return
        val range = SearchMatch.toRawRange(rendered, span)
        rawMatchRange = range
        if (range.second > range.first) {
            val highlight = BackgroundColorSpan(SEARCH_MATCH_HIGHLIGHT_COLOR)
            rendered.setSpan(
                highlight,
                range.first.coerceAtMost(rendered.length),
                range.second.coerceAtMost(rendered.length),
                android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
            )
            matchHighlightSpan = highlight
        }
    }

    private companion object {
        private const val LOADING_SLOT_HEIGHT_DP = 36f
        private const val LOADING_SPINNER_SIZE_DP = 20f
        private const val PERUSH_NAME_BASE_SP = 14.0
        private const val PERUSH_CONTENT_BASE_SP = 18.0
        private const val COMMENTARY_LINE_HEIGHT_MULTIPLIER = 1.4f

        /** The reference search-match ink — translucent yellow over the exact matched glyph range. */
        private const val SEARCH_MATCH_HIGHLIGHT_COLOR = 0x55FFE050
    }
}
