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
import android.widget.TextView
import androidx.core.view.doOnPreDraw
import androidx.core.view.isVisible
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushMatchIdentity
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBindInputs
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

/** Finds the first or last rendered row carrying [pasukNum] without duplicating scan direction logic. */
private fun findPasukRow(rowsColumn: ViewGroup, pasukNum: Int, lastCopy: Boolean): View? {
    val indexes = if (lastCopy) {
        rowsColumn.childCount - 1 downTo 0
    } else {
        0 until rowsColumn.childCount
    }
    return indexes.asSequence()
        .map(rowsColumn::getChildAt)
        .firstOrNull { row -> row.tag as? Int == pasukNum }
}

/** Applies one unanimated correction toward [desired] and returns the signed delta it used. */
private fun scrollReaderToward(scrollView: ReaderScrollView, desired: Float, tolerancePx: Int): Int {
    val destination = desired.coerceAtLeast(0f).toInt()
    val delta = destination - scrollView.scrollY
    if (kotlin.math.abs(delta) > tolerancePx) {
        scrollView.scrollTo(0, destination)
    }
    return delta
}

/** Flashes a landed row and clears the flash only while the row still carries the same pasuk identity. */
private fun flashLandedRow(row: View, pasukNum: Int, highlightColor: Int, highlightMillis: Long) {
    row.setBackgroundColor(highlightColor)
    row.postDelayed({
        if (row.tag as? Int == pasukNum) {
            row.setBackgroundColor(Color.TRANSPARENT)
        }
    }, highlightMillis)
}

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

        /** The top viewport occlusion in pixels imposed by floating chrome. */
        fun topChromeObstructionPx(): Int

        /**
         * Scroll/anchor signal: first visible pasuk + content-end visibility.
         * [change] distinguishes measured positions from movement and completed landings.
         */
        fun onScrollAnchor(
            perekId: Int,
            anchorPasukNum: Int,
            contentEndVisible: Boolean,
            change: ReaderAnchorChange,
        )

        /** Every inline commentary slot of the current render published final content or its fallback. */
        fun onInlineContentSettled(perekId: Int)
    }

    var callbacks: Callbacks? = null

    /** The bound perek — 0 before first bind. */
    var perekId: Int = 0
        private set

    private val scrollView = ReaderScrollView(context)
    private val column = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val headerBlock = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val rowsColumn = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    /** Frame-verified pasuk/perush landing entry point owned by this page. */
    internal val pasukLanding = PasukLandingController()
    private val loadingOverlay = FrameLayout(context)
    private val errorPanel = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private var tikkunView: TikkunFlowView? = null

    /** The payload pesukim currently rendered — empty while loading. */
    private var pesukim: List<Pasuk> = emptyList()
    internal val hasPasukRows: Boolean get() = pesukim.isNotEmpty()
    private var inlineRenderSerial = 0
    private var inlineBlocksPending = 0
    private var inlineMatchTarget: ReaderLandingTarget.Perush? = null

    /** Whether every inline commentary slot in the current row render has published its final height. */
    internal var inlineContentSettled = true
        private set

    init {
        id = R.id.PerekReadingColumn
        ProductionAutomation.apply(this, "PerekReadingColumn")
        scrollView.id = R.id.PasukimCollection
        ProductionAutomation.apply(scrollView, "PasukimCollection")
        column.layoutDirection = View.LAYOUT_DIRECTION_RTL
        scrollView.addView(column)
        column.addView(headerBlock)
        column.addView(rowsColumn)
        addView(scrollView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(loadingOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(errorPanel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        loadingOverlay.visibility = View.GONE
        errorPanel.visibility = View.GONE
        scrollView.onTouchStart = {
            if (pasukLanding.verifiedLandingActive) {
                pasukLanding.cancel()
            }
        }
        scrollView.onAnchorScroll = { change ->
            val reportedChange = if (pasukLanding.verifiedLandingActive) ReaderAnchorChange.MEASUREMENT else change
            scrollProbe.publishScrollAnchor(reportedChange)
        }
        rowsColumn.viewTreeObserver.addOnGlobalLayoutListener {
            if (rowsColumn.isVisible) {
                scrollProbe.publishScrollAnchor()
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
        inlineMatchTarget = null
        pasukLanding.cancel()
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
                ProductionAutomation.apply(this, "PerekLoadingLabel")
                text = "טוען את הפרק…"
                textSize = 16f
                setTextColor(ReaderTheme.bodyInk(ReaderTheme.isDark(context)))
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
                setTextColor(ReaderTheme.bodyInk(ReaderTheme.isDark(context)))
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
                setTextColor(ReaderTheme.primaryInk(ReaderTheme.isDark(context)))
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
            id = R.id.PerekHeader
            ProductionAutomation.apply(this, "PerekHeader")
            text = source
            textSize = 22f
            typeface = PasukTextRenderer.scriptureFont(context)
            setTextColor(ReaderTheme.bodyInk(ReaderTheme.isDark(context)))
            textDirection = View.TEXT_DIRECTION_RTL
            val pad = dp(16f)
            setPadding(pad, dp(8f), pad, 0)
        }
        headerBlock.addView(sourceLabel)
        if (hebrewDate.isNotEmpty()) {
            val dateLabel = TextView(context).apply {
                text = hebrewDate
                textSize = 14f
                setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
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
                ProductionAutomation.apply(this, "PerekReadingTimeBadge")
                text = "זמן קריאה משוער: $minutes דקות"
                textSize = 13f
                setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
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
        scrollView.id = R.id.PasukimCollection
        ProductionAutomation.apply(scrollView, "PasukimCollection")
        pesukim = payloadPesukim
        rowsColumn.removeAllViews()
        rowsColumn.visibility = View.VISIBLE
        removeTikkunView()
        val renderSerial = ++inlineRenderSerial
        inlineBlocksPending = 0
        inlineContentSettled = false

        val items = PasukDisplayItems.create(payloadPesukim, shnayim)
        for (item in items) {
            val cell = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                tag = item.pasuk.pasukNum
                if (params.selection.contains(item.pasuk.pasukNum)) {
                    setBackgroundColor(SELECTED_ROW_COLOR)
                }
            }
            val row = rowFactory.buildPasukRow(item.pasuk, item.isRepeatedCopy, params)
            rowFactory.attachPasukGestures(cell, item.pasuk)
            cell.addView(row)
            rowsColumn.addView(cell)
            if (item.isLastCopy) {
                addInlinePerushim(item.pasuk.pasukNum, inlinePerushim, cell, renderSerial)
            }
        }
        if (inlineBlocksPending == 0) {
            inlineContentSettled = true
        }
        // The blank footer keeps the final reading row clear of the floating
        // bottom bar; it never counts as read or unread text.
        val footer = View(context)
        rowsColumn.addView(footer, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(FOOTER_CLEARANCE_DP)))
        rowsColumn.post { scrollProbe.publishScrollAnchor() }
    }

    /** Appends every checked commentary block of one pasuk, once per pasuk on its final copy. */
    private fun addInlinePerushim(
        pasukNum: Int,
        inlinePerushim: InlinePerushimRenderContext?,
        cell: LinearLayout,
        renderSerial: Int,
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
        val baseInputs = inlinePerushim.bindInputs()
        for (display in displays) {
            val block = InlinePerushimBlockView(context)
            block.pasukNum = pasukNum
            inlineMatchTarget?.takeIf { it.pasukNumber == pasukNum && it.perushId == display.perushId }?.let { target ->
                block.setSearchMatchIdentity(
                    InlinePerushMatchIdentity(target.noteText, target.searchPhrase, target.noteIdx),
                )
            }
            inlineBlocksPending++
            block.bind(
                display,
                InlinePerushimBindInputs(
                    fontFactor = baseInputs.fontFactor,
                    background = baseInputs.background,
                    handler = baseInputs.handler,
                    onLink = baseInputs.onLink,
                    onContentReady = {
                        baseInputs.onContentReady()
                        if (renderSerial == inlineRenderSerial) {
                            inlineBlocksPending--
                            if (inlineBlocksPending == 0) {
                                inlineContentSettled = true
                                callbacks?.onInlineContentSettled(perekId)
                            }
                        }
                    },
                ),
            )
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
        scrollView.id = R.id.TikkunScrollView
        ProductionAutomation.apply(scrollView, "TikkunScrollView")
        pesukim = emptyList()
        rowsColumn.visibility = View.GONE
        inlineRenderSerial++
        inlineBlocksPending = 0
        inlineContentSettled = true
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
        ProductionAutomation.apply(flow, "TikkunText")
        flow.visibility = View.VISIBLE
        // The flow replaces the row list, so it must carry the same trailing
        // clearance that keeps final scripture above the floating bottom bar.
        flow.setPadding(flow.paddingLeft, flow.paddingTop, flow.paddingRight, dp(FOOTER_CLEARANCE_DP))
        flow.setOnClickListener { callbacks?.onTikkunTap() }
        flow.onReadingLayout = { scrollProbe.publishScrollAnchor() }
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

    /** Pasuk row construction — typography application without gesture ownership. */
    inner class RowFactory {
        /** Builds one pasuk row — typography, spans, padding, and selection ink. */
        fun buildPasukRow(
            pasuk: Pasuk,
            repeatedCopy: Boolean,
            params: PasukRowRenderParams,
        ): View {
            val fontSizeSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val markerSizeSp = PasukDisplayItems.PASUK_MARKER_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val row = TextView(context)
            row.id = R.id.PasukText
            ProductionAutomation.apply(row, "PasukText")
            row.tag = pasuk.pasukNum
            val dark = ReaderTheme.isDark(context)
            val bodyInk = ReaderTheme.bodyInk(dark)
            PasukTextRenderer.applyScriptureTypography(row, fontSizeSp, params.letterSpacing, bodyInk)
            row.text = PasukTextRenderer.render(
                pasuk = pasuk,
                inputs = params.inputs,
                style = PasukRenderStyle(
                    fontSizeSp = fontSizeSp,
                    markerSizeSp = markerSizeSp,
                    // שניים מקרא second copies carry no numeral — the marker shows once per pair.
                    showMarker = !repeatedCopy,
                    selected = params.selection.contains(pasuk.pasukNum),
                    dark = dark,
                    bodyInk = bodyInk,
                ),
            )
            val pad = dp(16f)
            row.setPadding(pad, dp(2f), pad, dp(2f))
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
        fun publishScrollAnchor(change: ReaderAnchorChange = ReaderAnchorChange.MEASUREMENT) {
            // A fresh tikkun page has no row payload at all; the visible flow is
            // the authoritative reading surface and must be measured first.
            val flow = tikkunView?.takeIf { it.isVisible }
            if (flow != null) {
                publishTikkunAnchor(flow, change)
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
            callbacks?.onScrollAnchor(perekId, anchor, contentEndVisible(), change)
        }

        /** Tikkun measurement reads the shaped flow itself — never the hidden row list. */
        private fun publishTikkunAnchor(flow: TikkunFlowView, change: ReaderAnchorChange) {
            val flowTop = flow.top + column.top
            val viewportTop = scrollView.scrollY - flowTop
            val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
            val unobstructedHeight = (scrollView.height - obstruction).coerceAtLeast(0)
            val viewportBottom = viewportTop + unobstructedHeight
            val anchor = flow.anchorPasukAt(viewportTop.toFloat()) ?: return
            val endVisible = unobstructedHeight > 0 && flow.readingEndPx() <= viewportBottom
            callbacks?.onScrollAnchor(perekId, anchor, endVisible, change)
        }

        /** Completion measured at reading content — the final row bottom inside the viewport. */
        fun contentEndVisible(): Boolean {
            val lastReadingRow = findLastReadingRow() ?: return false
            val rowBottom = lastReadingRow.bottom + rowsColumn.top + column.top
            val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
            val viewportBottom = scrollView.scrollY + scrollView.height - obstruction
            return scrollView.height > obstruction && rowBottom <= viewportBottom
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

    /** Finds one realized inline block by exact pasuk/perush identity. */
    private fun findInlineBlock(pasukNum: Int, perushId: Int): InlinePerushimBlockView? =
        findInlineBlockIn(rowsColumn, pasukNum, perushId)

    private fun findInlineBlockIn(root: View, pasukNum: Int, perushId: Int): InlinePerushimBlockView? = when {
        root is InlinePerushimBlockView -> root.takeIf { it.pasukNum == pasukNum && it.perushId == perushId }
        root !is ViewGroup -> null
        else -> (0 until root.childCount).asSequence()
            .map(root::getChildAt)
            .firstNotNullOfOrNull { child -> findInlineBlockIn(child, pasukNum, perushId) }
    }

    /** Vertical position of [view] in the scroll content's coordinate space. */
    private fun contentTop(view: View): Int {
        var total = 0
        var current: View? = view
        while (current != null && current !== scrollView) {
            total += current.top
            current = current.parent as? View
        }
        return total
    }

    /** Frame-verified pasuk/perush landing state machine owned by this page. */
    internal inner class PasukLandingController {
        private var serial = 0

        /** Whether a programmatic verified landing still owns the page's scroll corrections. */
        var verifiedLandingActive = false
            private set

        /** Retires every queued verification frame when carousel recycling rebinds the page. */
        fun cancel() {
            serial++
            verifiedLandingActive = false
        }

        /** Starts the verified landing of one scripture or commentary search target. */
        fun scrollAfterLayout(target: ReaderLandingTarget) {
            val generation = ++serial
            verifiedLandingActive = true
            when (target) {
                is ReaderLandingTarget.Pasuk -> rowsColumn.doOnPreDraw {
                    align(target.pasukNumber, generation, attempt = 0, stablePasses = 0)
                }
                is ReaderLandingTarget.Perush -> {
                    inlineMatchTarget = target
                    findInlineBlock(target.pasukNumber, target.perushId)?.setSearchMatchIdentity(
                        InlinePerushMatchIdentity(target.noteText, target.searchPhrase, target.noteIdx),
                    )
                    rowsColumn.doOnPreDraw {
                        alignPerush(target, generation, attempt = 0, stablePasses = 0)
                    }
                }
            }
            // Inline settlement can occur after the growth layout has already run.
            // Without this explicit dirty mark that settled tree would never produce
            // the pre-draw pulse the landing is waiting for.
            rowsColumn.requestLayout()
        }

        /** The reader menu's direct smooth jump. */
        fun scrollDirect(pasukNum: Int) {
            val row = findPasukRow(rowsColumn, pasukNum, lastCopy = false) ?: return
            row.post {
                cancel()
                val topInset = callbacks?.topChromeObstructionPx() ?: dp(LANDING_TOP_INSET_DP)
                val destination = (contentTop(row) - topInset).coerceAtLeast(0)
                scrollView.smoothScrollTo(0, destination)
                flashLandedRow(row, pasukNum, LANDING_HIGHLIGHT_COLOR, LANDING_HIGHLIGHT_MS)
            }
        }

        /** Iteratively corrects the pasuk landing until the measured row stays anchored across frames. */
        private fun align(
            pasukNum: Int,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
        ) {
            when {
                generation != serial -> Unit
                attempt >= LANDING_ALIGNMENT_MAX_ATTEMPTS -> verifiedLandingActive = false
                else -> {
                    // A pasuk hit anchors the first/marked copy in shnayim-mikra (#2403).
                    // A re-render can briefly remove every row while the landing owns
                    // the page; that transient is NotReady in the reference, never a terminal failure.
                    val row = findPasukRow(rowsColumn, pasukNum, lastCopy = false)
                    if (row == null) {
                        retryMissingRow(attempt) {
                            align(pasukNum, generation, attempt + 1, stablePasses = 0)
                        }
                    } else {
                        alignPasukRow(row, pasukNum, generation, attempt, stablePasses)
                    }
                }
            }
        }

        /** One missing-row verification frame — transient re-render gaps retry until the bounded budget ends. */
        private fun retryMissingRow(attempt: Int, retry: () -> Unit) {
            if (attempt + 1 >= LANDING_ALIGNMENT_MAX_ATTEMPTS) {
                verifiedLandingActive = false
            } else {
                scheduleVerification(retry)
            }
        }

        /** One realized pasuk-row measurement/correction frame. */
        private fun alignPasukRow(
            row: View,
            pasukNum: Int,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
        ) {
            val delta = pasukAnchorDelta(row)
            val rowTop = contentTop(row)
            val bottomInset = callbacks?.bottomChromeObstructionPx() ?: 0
            val viewportBottom = scrollView.scrollY + scrollView.height - bottomInset
            val rowVisible = rowTop < viewportBottom && rowTop + row.height > scrollView.scrollY
            val anchored = kotlin.math.abs(delta) <= LANDING_ALIGNMENT_TOLERANCE_PX ||
                (delta > 0 && rowVisible && !scrollView.canScrollVertically(1))
            val nextStablePasses = if (anchored) stablePasses + 1 else 0
            if (nextStablePasses >= LANDING_STABLE_PASSES) {
                completeLanding(row, pasukNum)
            } else {
                if (!anchored && delta != 0) {
                    // The reference jump is unanimated; smooth scrolling spends frames
                    // moving through coordinates that lazy commentary is still allowed
                    // to invalidate before the final landing measurement.
                    scrollView.scrollTo(0, scrollView.scrollY + delta)
                }
                scheduleVerification {
                    align(pasukNum, generation, attempt + 1, nextStablePasses)
                }
            }
        }

        /**
         * One frame of the exact perush-match landing. Until the note row is
         * realized/resolved the pasuk's last copy stays anchored; once text
         * layout exists the match line itself is measured against the readable
         * viewport, with the perush-name header kept visible when both fit.
         */
        private fun alignPerush(
            target: ReaderLandingTarget.Perush,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
        ) {
            when {
                generation != serial -> Unit
                attempt >= LANDING_ALIGNMENT_MAX_ATTEMPTS -> verifiedLandingActive = false
                else -> alignPerushActiveFrame(target, generation, attempt, stablePasses)
            }
        }

        /** One live perush verification frame after generation and budget validation. */
        private fun alignPerushActiveFrame(
            target: ReaderLandingTarget.Perush,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
        ) {
            val block = findInlineBlock(target.pasukNumber, target.perushId)
            // Inline commentary rides the pasuk's last copy in shnayim-mikra (#2403).
            val fallbackRow = findPasukRow(rowsColumn, target.pasukNumber, lastCopy = true)
            if (fallbackRow == null) {
                retryMissingRow(attempt) {
                    alignPerush(target, generation, attempt + 1, stablePasses = 0)
                }
                return
            }
            val matchBounds = block?.takeIf { it.contentReady && it.hasResolvedSearchMatch() }?.searchMatchBoundsPx()
            if (block == null || matchBounds == null) {
                val anchorDelta = pasukAnchorDelta(fallbackRow)
                if (anchorDelta != 0) {
                    scrollView.scrollTo(0, scrollView.scrollY + anchorDelta)
                }
                scheduleVerification {
                    alignPerush(target, generation, attempt + 1, stablePasses = 0)
                }
                return
            }

            val density = resources.displayMetrics.density
            val viewport = PerushLandingViewport(
                scrollY = scrollView.scrollY,
                viewportHeight = scrollView.height,
                topInset = (callbacks?.topChromeObstructionPx() ?: 0).toFloat(),
                bottomInset = (callbacks?.bottomChromeObstructionPx() ?: 0).toFloat(),
                density = density,
                margin = dp(SearchMatchLandingMath.MATCH_TOP_MARGIN_DP).toFloat(),
            )
            val measurement = PerushLandingMeasurementMath.measure(
                block = block,
                matchBounds = matchBounds,
                contentTop = ::contentTop,
                viewport = viewport,
            )
            val correction = PerushLandingMeasurementMath.correction(measurement)
            correction.targetScroll?.let { desired ->
                scrollReaderToward(scrollView, desired, LANDING_ALIGNMENT_TOLERANCE_PX)
            }
            val nextStablePasses = if (correction.stable) stablePasses + 1 else 0
            if (nextStablePasses >= LANDING_STABLE_PASSES) {
                completeLanding(null, target.pasukNumber)
            } else {
                scheduleVerification {
                    alignPerush(target, generation, attempt + 1, nextStablePasses)
                }
            }
        }

        /** Delta of the pasuk row from the readable viewport top, with end-of-list acceptance. */
        private fun pasukAnchorDelta(row: View): Int {
            val rowTop = contentTop(row).toFloat()
            val topInset = (callbacks?.topChromeObstructionPx() ?: 0).toFloat()
            val bottomInset = (callbacks?.bottomChromeObstructionPx() ?: 0).toFloat()
            return SearchMatchLandingMath.pasukAlignmentDelta(
                rowTop = rowTop,
                targetTop = scrollView.scrollY + topInset,
                viewportBottom = scrollView.scrollY + scrollView.height - bottomInset,
                canScrollDown = scrollView.canScrollVertically(1),
            ).toInt()
        }

        /** Publishes the intentional reading anchor and flashes scripture rows when one landed. */
        private fun completeLanding(row: View?, pasukNum: Int) {
            callbacks?.onScrollAnchor(perekId, pasukNum, scrollProbe.contentEndVisible(), ReaderAnchorChange.LANDING)
            verifiedLandingActive = false
            row?.let { flashLandedRow(it, pasukNum, LANDING_HIGHLIGHT_COLOR, LANDING_HIGHLIGHT_MS) }
        }

        private fun scheduleVerification(action: () -> Unit) {
            // The reference re-verifies on a 50 ms settling cadence rather than
            // every vsync: asynchronous HTML/layout publication gets real time
            // to settle while the loop still owns corrective scrolling.
            rowsColumn.postDelayed({ action() }, LANDING_VERIFICATION_DELAY_MS)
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

        /** Pixel tolerance of the reference landing-anchor check. */
        private const val LANDING_ALIGNMENT_TOLERANCE_PX = 1

        /** Consecutive frames the reference landing must remain anchored before it completes. */
        private const val LANDING_STABLE_PASSES = 4

        /** Bounded verification checks of the reference's six-second landing budget. */
        private const val LANDING_ALIGNMENT_MAX_ATTEMPTS = 120

        /** Cadence of the reference landing verification loop. */
        private const val LANDING_VERIFICATION_DELAY_MS = 50L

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
