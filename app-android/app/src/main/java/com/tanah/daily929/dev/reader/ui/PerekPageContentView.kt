package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Color
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBlockView
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimMeasurement
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimRenderContext

/**
 * The grouped render inputs of the pasuk rows — display transforms, resolved
 * font factor, letter spacing, and the live selection set. Grouped so row
 * construction stays readable exactly like the reference converter inputs.
 */
class PasukRowRenderParams(
    /** The display-transform inputs — masking and taamim variants. */
    val inputs: com.tanah.daily929.dev.reader.text.PasukDisplayInputs,

    /** The composed pasuk font factor (base factor × percent). */
    val fontFactor: Double,

    /** The reading letter spacing in dips. */
    val letterSpacing: Double,

    /** The active selection set of the current perek. */
    val selection: Set<Int>,
)

/**
 * One carousel page — a single perek's reading surface. Hosts the scrolling
 * pasuk list (or the תיקון קוראים flow), the scrolling header (source,
 * Hebrew date, reading-time badge), the load lifecycle states, and the
 * per-row gesture chain (tap / double-tap / long-press selection). Pages are
 * recycled by the carousel: [bind] retargets the same view hierarchy at
 * another perek.
 */
class PerekPageContentView(
    context: Context,
) : FrameLayout(context) {

    /** Callbacks the reader surface wires once; the page is passive logic-wise. */
    interface Callbacks {
        /** Pasuk single-tapped — selection toggle in selection mode, otherwise no-op in this slice. */
        fun onPasukTap(pasuk: Pasuk)

        /** Pasuk double-tapped — the focused-pasuk overlay. */
        fun onPasukDoubleTap(pasuk: Pasuk)

        /** Pasuk long-pressed — selection toggle plus mode entry. */
        fun onPasukLongPress(pasuk: Pasuk)

        /** Tikkun flow tapped — toggles the marks. */
        fun onTikkunTap()

        /** The error panel retry action. */
        fun onRetry()

        /** The bottom viewport occlusion in pixels imposed by floating chrome. */
        fun bottomChromeObstructionPx(): Int

        /**
         * Scroll/anchor signal: first visible pasuk + content-end visibility.
         * [userDriven] is true only for scroll-driven measurement; render-time
         * measurement updates progress without owning chrome visibility.
         */
        fun onScrollAnchor(
            perekId: Int,
            anchorPasukNum: Int,
            contentEndVisible: Boolean,
            userDriven: Boolean,
        )
    }

    var callbacks: Callbacks? = null

    /** The bound perek — 0 before first bind. */
    var perekId: Int = 0
        private set

    private val scrollView = ScrollView(context)
    private val column = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val headerBlock = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val rowsColumn = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val loadingOverlay = FrameLayout(context)
    private val errorPanel = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private var tikkunView: TikkunFlowView? = null

    /** The payload pesukim currently rendered — empty while loading. */
    private var pesukim: List<Pasuk> = emptyList()

    init {
        column.layoutDirection = View.LAYOUT_DIRECTION_RTL
        scrollView.addView(column)
        column.addView(headerBlock)
        column.addView(rowsColumn)
        addView(scrollView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(loadingOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(errorPanel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        loadingOverlay.visibility = View.GONE
        errorPanel.visibility = View.GONE
        scrollView.viewTreeObserver.addOnScrollChangedListener {
            scrollProbe.publishScrollAnchor(userDriven = true)
        }
        rowsColumn.viewTreeObserver.addOnGlobalLayoutListener {
            if (rowsColumn.visibility == View.VISIBLE) {
                scrollProbe.publishScrollAnchor(userDriven = false)
            }
        }
    }

    /** Binds this page to [perekId] — recycling keeps the hierarchy, content re-renders. */
    fun bind(perekId: Int) {
        if (this.perekId == perekId) {
            return
        }
        this.perekId = perekId
        pesukim = emptyList()
        rowsColumn.removeAllViews()
        // A recycled page must never show or measure the previous perek's flow
        // while its own payload is still loading.
        removeTikkunView()
        scrollView.scrollTo(0, 0)
    }

    /** Loading/error state panels — the load lifecycle visuals of the page. */
    inner class LoadStateRenderer {
        /** Renders the loading state. */
        fun renderLoading() {
            loadingOverlay.visibility = View.VISIBLE
            errorPanel.visibility = View.GONE
            loadingOverlay.removeAllViews()
            val spinner = ProgressBar(context)
            loadingOverlay.addView(
                spinner,
                LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER
                },
            )
            val label = TextView(context).apply {
                id = R.id.PerekLoadingLabel
                text = "טוען את הפרק…"
                textSize = 16f
                setTextColor(PasukTextRenderer.BODY_LIGHT)
            }
            loadingOverlay.addView(
                label,
                LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER
                    topMargin = dp(LOADING_LABEL_TOP_MARGIN_DP)
                },
            )
        }

        /** Renders the retryable error panel — never a spinner forever (#2084). */
        fun renderError(message: String) {
            loadingOverlay.visibility = View.GONE
            errorPanel.visibility = View.VISIBLE
            errorPanel.removeAllViews()
            val label = TextView(context).apply {
                text = message
                textSize = 16f
                gravity = Gravity.CENTER
                textDirection = View.TEXT_DIRECTION_RTL
                setTextColor(PasukTextRenderer.BODY_LIGHT)
            }
            errorPanel.addView(
                label,
                LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    topMargin = dp(ERROR_PANEL_TOP_MARGIN_DP)
                },
            )
            val retry = TextView(context).apply {
                text = "נסה שוב"
                textSize = 17f
                setTextColor(PasukTextRenderer.PRIMARY_LIGHT)
                setPadding(dp(24f), dp(12f), dp(24f), dp(12f))
                setOnClickListener { callbacks?.onRetry() }
            }
            errorPanel.addView(
                retry,
                LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    topMargin = dp(ERROR_RETRY_TOP_MARGIN_DP)
                },
            )
        }
    }

    /** The load-state renderer instance. */
    internal val stateRenderer = LoadStateRenderer()

    /** The scrolling header — source line, Hebrew date, reading-time badge. */
    fun renderHeader(source: String, hebrewDate: String, estimatedSeconds: Int?) {
        headerBlock.removeAllViews()
        val sourceLabel = TextView(context).apply {
            id = R.id.PerekSource
            text = source
            textSize = 22f
            typeface = PasukTextRenderer.scriptureFont(context)
            setTextColor(PasukTextRenderer.BODY_LIGHT)
            textDirection = View.TEXT_DIRECTION_RTL
            val pad = dp(16f)
            setPadding(pad, dp(8f), pad, 0)
        }
        headerBlock.addView(sourceLabel)
        if (hebrewDate.isNotEmpty()) {
            val dateLabel = TextView(context).apply {
                text = hebrewDate
                textSize = 14f
                setTextColor(0xFF666666.toInt())
                textDirection = View.TEXT_DIRECTION_RTL
                setPadding(dp(16f), 0, dp(16f), 0)
            }
            headerBlock.addView(dateLabel)
        }
        // A missing or verified-empty metric hides the badge — never fabricated.
        if (estimatedSeconds != null && estimatedSeconds > 0) {
            val minutes = (estimatedSeconds + 30) / 60
            val badge = TextView(context).apply {
                id = R.id.PerekReadingTimeBadge
                text = "זמן קריאה משוער: $minutes דקות"
                textSize = 13f
                setTextColor(0xFF666666.toInt())
                textDirection = View.TEXT_DIRECTION_RTL
                setPadding(dp(16f), 0, dp(16f), dp(4f))
            }
            headerBlock.addView(badge)
        }
    }

    /**
     * Renders the pasuk rows of the loaded payload. [shnayim] doubles rows;
     * [inputs] carries the display transforms; [selection] the row states.
     */
    fun renderPesukim(
        payloadPesukim: List<Pasuk>,
        shnayim: Boolean,
        params: PasukRowRenderParams,
        inlinePerushim: InlinePerushimRenderContext? = null,
    ) {
        loadingOverlay.visibility = View.GONE
        errorPanel.visibility = View.GONE
        pesukim = payloadPesukim
        rowsColumn.removeAllViews()
        rowsColumn.visibility = View.VISIBLE
        removeTikkunView()

        val items = PasukDisplayItems.create(payloadPesukim, shnayim)
        for (item in items) {
            val cell = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                tag = item.pasuk.pasukNum
            }
            val row = rowFactory.buildPasukRow(item.pasuk, item.isRepeatedCopy, params)
            rowFactory.attachPasukGestures(cell, item.pasuk)
            cell.addView(row)
            rowsColumn.addView(cell)
            if (item.isLastCopy) {
                addInlinePerushim(item.pasuk.pasukNum, inlinePerushim, cell)
            }
        }
        // The blank footer keeps the final reading row clear of the floating
        // bottom bar; it never counts as read or unread text.
        val footer = View(context)
        rowsColumn.addView(footer, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(FOOTER_CLEARANCE_DP)))
        rowsColumn.post { scrollProbe.publishScrollAnchor(userDriven = false) }
    }

    /** Appends every checked commentary block of one pasuk, once per pasuk on its final copy. */
    private fun addInlinePerushim(
        pasukNum: Int,
        inlinePerushim: InlinePerushimRenderContext?,
        cell: LinearLayout,
    ) {
        val displays = inlinePerushim?.displaysForPasuk?.invoke(pasukNum).orEmpty()
        if (displays.isEmpty() || inlinePerushim == null) {
            return
        }
        val blockColumn = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16f), dp(2f), dp(16f), dp(4f))
        }
        for (display in displays) {
            val block = InlinePerushimBlockView(context)
            block.pasukNum = pasukNum
            block.bind(display, inlinePerushim.bindInputs())
            blockColumn.addView(block)
        }
        cell.addView(blockColumn)
    }

    /** Re-renders selection states in place — toggle feedback without a full rebuild. */
    fun applySelection(selection: Set<Int>) {
        for (i in 0 until rowsColumn.childCount) {
            val row = rowsColumn.getChildAt(i)
            val pasukNum = row.tag as? Int ?: continue
            row.setBackgroundColor(if (selection.contains(pasukNum)) SELECTED_ROW_COLOR else Color.TRANSPARENT)
        }
    }

    /** Mounts the תיקון קוראים continuous flow in place of the rows. */
    fun renderTikkun(
        words: List<com.tanah.daily929.dev.reader.text.TikkunWord>,
        marksHidden: Boolean,
        fontFactor: Double,
    ) {
        loadingOverlay.visibility = View.GONE
        errorPanel.visibility = View.GONE
        pesukim = emptyList()
        rowsColumn.visibility = View.GONE
        val flow = tikkunView ?: TikkunFlowView(context).also { created ->
            tikkunView = created
            val insertAt = column.indexOfChild(rowsColumn)
            column.addView(
                created,
                insertAt,
                LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
            )
        }
        flow.id = R.id.TikkunText
        flow.visibility = View.VISIBLE
        // The flow replaces the row list, so it must carry the same trailing
        // clearance that keeps final scripture above the floating bottom bar.
        flow.setPadding(flow.paddingLeft, flow.paddingTop, flow.paddingRight, dp(FOOTER_CLEARANCE_DP))
        flow.setOnClickListener { callbacks?.onTikkunTap() }
        flow.onReadingLayout = { scrollProbe.publishScrollAnchor(userDriven = false) }
        flow.render(words, marksHidden, fontFactor)
    }

    /** Removes the tikkun flow when the list surface returns. */
    private fun removeTikkunView() {
        tikkunView?.visibility = View.GONE
    }

    /**
     * Measures visible shares of the fully published inline commentary blocks
     * of [anchorPasukNum]. Null means at least one block is still in its fixed
     * loading slot; the progress axis must remain at the pasuk boundary rather
     * than fabricate interpolation.
     */
    fun measureInlinePerushim(anchorPasukNum: Int): Map<Int, Double>? = InlinePerushimMeasurement.measure(
        rowsColumn = rowsColumn,
        column = column,
        scrollView = scrollView,
        anchorPasukNum = anchorPasukNum,
    )

    /** Pasuk row construction — typography application plus the gesture chain. */
    inner class RowFactory {
        /** Builds one pasuk row — typography, spans, padding, selection ink, gestures. */
        fun buildPasukRow(
            pasuk: Pasuk,
            repeatedCopy: Boolean,
            params: PasukRowRenderParams,
        ): View {
            val fontSizeSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val markerSizeSp = PasukDisplayItems.PASUK_MARKER_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val row = TextView(context)
            row.id = R.id.PasukText
            row.tag = pasuk.pasukNum
            PasukTextRenderer.applyScriptureTypography(row, fontSizeSp, params.letterSpacing)
            row.text = PasukTextRenderer.render(
                pasuk = pasuk,
                inputs = params.inputs,
                style = PasukRenderStyle(
                    fontSizeSp = fontSizeSp,
                    markerSizeSp = markerSizeSp,
                    // שניים מקרא second copies carry no numeral — the marker shows once per pair.
                    showMarker = !repeatedCopy,
                    selected = params.selection.contains(pasuk.pasukNum),
                ),
            )
            val pad = dp(16f)
            row.setPadding(pad, dp(2f), pad, dp(2f))
            if (params.selection.contains(pasuk.pasukNum)) {
                row.setBackgroundColor(SELECTED_ROW_COLOR)
            }
            attachPasukGestures(row, pasuk)
            return row
        }

        /** Shares the reference whole-cell gesture chain with scripture and commentary ink. */
        fun attachPasukGestures(row: View, pasuk: Pasuk) {
            val detector = GestureDetector(
                context,
                object : GestureDetector.SimpleOnGestureListener() {
                    override fun onDown(e: MotionEvent): Boolean = true

                    override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                        callbacks?.onPasukTap(pasuk)
                        return true
                    }

                    override fun onDoubleTap(e: MotionEvent): Boolean {
                        callbacks?.onPasukDoubleTap(pasuk)
                        return true
                    }

                    override fun onLongPress(e: MotionEvent) {
                        callbacks?.onPasukLongPress(pasuk)
                    }
                },
            )
            row.setOnTouchListener { _, event -> detector.onTouchEvent(event) }
        }
    }

    /** The row factory instance. */
    internal val rowFactory = RowFactory()

    /** Scroll-anchor measurement — first-visible pasuk and completion visibility. */
    inner class ScrollAnchorProbe {
        /** Publishes the first-visible pasuk anchor plus the completion visibility. */
        fun publishScrollAnchor(userDriven: Boolean) {
            // A fresh tikkun page has no row payload at all; the visible flow is
            // the authoritative reading surface and must be measured first.
            val flow = tikkunView?.takeIf { it.visibility == View.VISIBLE }
            if (flow != null) {
                publishTikkunAnchor(flow, userDriven)
                return
            }
            if (pesukim.isEmpty()) {
                return
            }
            val scrollY = scrollView.scrollY
            val anchorRow = (0 until rowsColumn.childCount).asSequence()
                .map(rowsColumn::getChildAt)
                .firstOrNull { row ->
                    row.tag is Int && row.top + rowsColumn.top + column.top + row.height > scrollY
                }
            val anchor = (anchorRow?.tag as? Int) ?: pesukim.first().pasukNum
            callbacks?.onScrollAnchor(perekId, anchor, contentEndVisible(), userDriven)
        }

        /** Tikkun measurement reads the shaped flow itself — never the hidden row list. */
        private fun publishTikkunAnchor(flow: TikkunFlowView, userDriven: Boolean) {
            val flowTop = flow.top + column.top
            val viewportTop = scrollView.scrollY - flowTop
            val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
            val unobstructedHeight = (scrollView.height - obstruction).coerceAtLeast(0)
            val viewportBottom = viewportTop + unobstructedHeight
            val anchor = flow.anchorPasukAt(viewportTop.toFloat()) ?: return
            val endVisible = unobstructedHeight > 0 && flow.readingEndPx() <= viewportBottom
            callbacks?.onScrollAnchor(perekId, anchor, endVisible, userDriven)
        }

        /** Completion measured at reading content — the final row bottom inside the viewport. */
        fun contentEndVisible(): Boolean {
            val lastReadingRow = findLastReadingRow() ?: return false
            val rowBottom = lastReadingRow.bottom + rowsColumn.top + column.top
            val viewportBottom = scrollView.scrollY + scrollView.height
            return scrollView.height > 0 && rowBottom <= viewportBottom
        }

        private fun findLastReadingRow(): View? {
            for (i in rowsColumn.childCount - 1 downTo 0) {
                val row = rowsColumn.getChildAt(i)
                if (row.tag is Int) {
                    return row
                }
            }
            return null
        }
    }

    /** The scroll probe instance. */
    internal val scrollProbe = ScrollAnchorProbe()

    /** Scrolls so [pasukNum] lands near the viewport top — the deep-link/search landing. */
    fun scrollToPasuk(pasukNum: Int) {
        for (i in 0 until rowsColumn.childCount) {
            val row = rowsColumn.getChildAt(i)
            if (row.tag as? Int == pasukNum) {
                row.post {
                    val rowTop = row.top + rowsColumn.top + column.top
                    scrollView.smoothScrollTo(0, (rowTop - dp(LANDING_TOP_INSET_DP)).coerceAtLeast(0))
                    // A programmatic landing is an intentional reading position even when
                    // the target was already visible and no scroll tick follows.
                    callbacks?.onScrollAnchor(perekId, pasukNum, scrollProbe.contentEndVisible(), userDriven = false)
                    row.setBackgroundColor(LANDING_HIGHLIGHT_COLOR)
                    row.postDelayed({
                        if (row.tag as? Int == pasukNum) {
                            row.setBackgroundColor(Color.TRANSPARENT)
                        }
                    }, LANDING_HIGHLIGHT_MS)
                }
                return
            }
        }
    }

    /** Page constants. */
    companion object {
        /** The row tint of an active selection. */
        private const val SELECTED_ROW_COLOR = 0x332152AC

        /** The deep-link landing flash. */
        private const val LANDING_HIGHLIGHT_COLOR = 0x446EA8FF

        /** How long the landing flash stays before clearing. */
        private const val LANDING_HIGHLIGHT_MS = 2400L

        /** Distance from the centered spinner to its loading label. */
        private const val LOADING_LABEL_TOP_MARGIN_DP = 72f

        /** Top inset of the retryable error panel. */
        private const val ERROR_PANEL_TOP_MARGIN_DP = 120f

        /** Spacing between the error message and retry action. */
        private const val ERROR_RETRY_TOP_MARGIN_DP = 16f

        /** Blank clearance keeping the final reading row above the floating bottom bar. */
        private const val FOOTER_CLEARANCE_DP = 96f

        /** Preferred inset below the viewport top for a deep-linked pasuk landing. */
        private const val LANDING_TOP_INSET_DP = 48f
    }
}
