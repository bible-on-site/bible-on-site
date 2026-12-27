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
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBindInputs
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBlockView
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimMeasurement
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimRenderContext
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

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

    /** The sounding recitation word of this perek. */
    val reciting: RecitationWord? = null,
    val segmentLanding: Pair<Int, IntRange>? = null,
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
    private val pasukLanding = PasukLandingController()
    private var recyclingScrollReset = false
    private val loadingOverlay = FrameLayout(context)
    private val errorPanel = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private var tikkunView: TikkunFlowView? = null
    private val gallery = PerekIllustrationGalleryView(context)

    /** The payload pesukim currently rendered — empty while loading. */
    private var pesukim: List<Pasuk> = emptyList()
    internal val hasPasukRows: Boolean get() = pesukim.isNotEmpty()
    private var inlineRenderSerial = 0
    private var inlineBlocksPending = 0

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
        column.addView(
            gallery,
            LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            },
        )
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
            val reportedChange = if (recyclingScrollReset || pasukLanding.verifiedLandingActive) {
                ReaderAnchorChange.MEASUREMENT
            } else {
                change
            }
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
        gallery.bind(perekId)
        pesukim = emptyList()
        pasukLanding.cancel()
        rowsColumn.removeAllViews()
        // A recycled page must never show or measure the previous perek's flow
        // while its own payload is still loading.
        removeTikkunView()
        recyclingScrollReset = true
        try {
            scrollView.scrollTo(0, 0)
        } finally {
            recyclingScrollReset = false
        }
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
            val label = alHeperekTextView(context).apply {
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
            val label = alHeperekTextView(context).apply {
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
            val retry = alHeperekTextView(context).apply {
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
        val sourceLabel = alHeperekTextView(context).apply {
            id = R.id.PerekHeader
            ProductionAutomation.apply(this, "PerekHeader")
            text = source
            textSize = 22f
            setTextColor(ReaderTheme.bodyInk(ReaderTheme.isDark(context)))
            textDirection = View.TEXT_DIRECTION_RTL
            val pad = dp(16f)
            setPadding(pad, dp(8f), pad, 0)
        }
        headerBlock.addView(sourceLabel)
        if (hebrewDate.isNotEmpty()) {
            val dateLabel = alHeperekTextView(context).apply {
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
            val badge = alHeperekTextView(context).apply {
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
        gallery.readerContentShown = true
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

    /** Whether a finger is on the page — recitation never scrolls under it. */
    var touched = false
        private set

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        touched = event.actionMasked != MotionEvent.ACTION_UP && event.actionMasked != MotionEvent.ACTION_CANCEL
        return super.dispatchTouchEvent(event)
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
        gallery.readerContentShown = false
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
        /** Moves the reciting highlight in place; only the rows it left or entered re-render. */
        fun showReciting(params: PasukRowRenderParams, previous: Int?) {
            refreshRows(params, setOfNotNull(previous, params.reciting?.pasuk))
        }

        internal fun refreshRows(params: PasukRowRenderParams, changed: Set<Int>) {
            val seen = mutableSetOf<Int>()
            for (i in 0 until rowsColumn.childCount) {
                val cell = rowsColumn.getChildAt(i) as? LinearLayout
                val pasukNum = cell?.tag as? Int
                // Every cell is counted, so the second שניים מקרא copy stays unnumbered.
                val repeated = pasukNum != null && !seen.add(pasukNum)
                val pasuk = pesukim.firstOrNull { it.pasukNum == pasukNum && pasukNum in changed }
                if (cell != null && pasuk != null) {
                    (cell.getChildAt(0) as? TextView)?.text = rowText(pasuk, repeated, params)
                }
            }
        }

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
            row.text = rowText(pasuk, repeatedCopy, params)
            val pad = dp(16f)
            row.setPadding(pad, dp(2f), pad, dp(2f))
            return row
        }

        /** The styled text of one pasuk row. */
        fun rowText(pasuk: Pasuk, repeatedCopy: Boolean, params: PasukRowRenderParams): CharSequence {
            val fontSizeSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val markerSizeSp = PasukDisplayItems.PASUK_MARKER_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val dark = ReaderTheme.isDark(context)
            return PasukTextRenderer.render(
                context = context,
                pasuk = pasuk,
                inputs = params.inputs,
                style = PasukRenderStyle(
                    fontSizeSp = fontSizeSp,
                    markerSizeSp = markerSizeSp,
                    // שניים מקרא second copies carry no numeral — the marker shows once per pair.
                    showMarker = !repeatedCopy,
                    selected = params.selection.contains(pasuk.pasukNum),
                    dark = dark,
                    bodyInk = ReaderTheme.bodyInk(dark),
                    recitingSegment = params.reciting?.takeIf { it.pasuk == pasuk.pasukNum }?.segment,
                    highlightedSegments = params.segmentLanding?.takeIf { it.first == pasuk.pasukNum }?.second,
                ),
            )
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
            val rowsTop = rowsColumn.top + column.top - scrollY
            val visibleCells = (0 until rowsColumn.childCount).asSequence()
                .mapNotNull { rowsColumn.getChildAt(it) as? LinearLayout }
                .filter { cell -> cell.tag is Int && rowsTop + cell.bottom > 0 }
            val firstVisibleText = visibleCells.firstOrNull { cell ->
                val scripture = cell.getChildAt(0)
                val cellTop = rowsTop + cell.top
                cellTop + scripture.bottom > 0 && cellTop + scripture.top < scrollView.height
            }
            val anchor = (firstVisibleText?.tag as? Int)
                ?: (visibleCells.firstOrNull()?.tag as? Int)
                ?: pesukim.first().pasukNum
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

    /**
     * Lands [pasukNum] at the reading viewport's unobstructed start only after
     * the pending inline-content measure/layout pass. Like the reference search
     * landing, the result is verified across frames: asynchronous commentary
     * growth can move the row after the first scroll, so a one-shot offset is
     * not a landing guarantee. A resize supplies [topInsetPx] and does not
     * interrupt a landing already in progress.
     */
    internal fun scrollToPasukAfterLayout(pasukNum: Int, topInsetPx: Int? = null) {
        if (topInsetPx == null || !pasukLanding.verifiedLandingActive) {
            pasukLanding.scrollAfterLayout(pasukNum, topInsetPx)
        }
    }

    /**
     * Scrolls so [pasukNum] lands near the viewport top — the reader menu's direct
     * jump. With [onlyIfHidden], a row already on screen stays put.
     */
    fun scrollToPasuk(pasukNum: Int, onlyIfHidden: Boolean = false) =
        pasukLanding.scrollDirect(pasukNum, onlyIfHidden)

    /** Frame-verified pasuk landing state machine owned by this page. */
    private inner class PasukLandingController {
        private var serial = 0

        /** Whether a programmatic verified landing still owns the page's scroll corrections. */
        var verifiedLandingActive = false
            private set

        /** Retires every queued verification frame when carousel recycling rebinds the page. */
        fun cancel() {
            serial++
            verifiedLandingActive = false
        }

        /** Marks the verified landing complete after its final anchor publication. */
        fun completeVerifiedLanding() {
            verifiedLandingActive = false
        }

        /** Starts the post-layout verified landing. */
        fun scrollAfterLayout(pasukNum: Int, topInsetPx: Int? = null) {
            val generation = ++serial
            verifiedLandingActive = true
            rowsColumn.doOnPreDraw {
                align(pasukNum, generation, attempt = 0, stablePasses = 0, topInsetPx)
            }
            // Inline settlement can occur after the growth layout has already run.
            // Without this explicit dirty mark that settled tree would never produce
            // the pre-draw pulse the landing is waiting for.
            rowsColumn.requestLayout()
        }

        /** The reader menu's direct smooth jump. */
        fun scrollDirect(pasukNum: Int, onlyIfHidden: Boolean) {
            val row = pasukRow(pasukNum) ?: return
            row.post {
                if (onlyIfHidden && !needsFollow(row)) return@post
                cancel()
                scrollView.smoothScrollTo(0, targetScroll(row))
                // Following skips the landing flash, which would clear the row's selection tint.
                if (!onlyIfHidden) highlightLanding(row, pasukNum)
            }
        }

        /** Iteratively corrects the landing until the measured row stays anchored across frames. */
        private fun align(
            pasukNum: Int,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
            topInsetPx: Int?,
        ) {
            if (generation != serial) {
                return
            }
            val row = if (attempt < LANDING_ALIGNMENT_MAX_ATTEMPTS) pasukRow(pasukNum) else null
            if (row == null) {
                verifiedLandingActive = false
                return
            }
            val rowTop = row.top + rowsColumn.top + column.top
            val delta = targetScroll(row, topInsetPx ?: dp(LANDING_TOP_INSET_DP)) - scrollView.scrollY
            val rowVisible = rowTop < scrollView.scrollY + scrollView.height &&
                rowTop + row.height > scrollView.scrollY
            val anchored = kotlin.math.abs(delta) <= LANDING_ALIGNMENT_TOLERANCE_PX ||
                (delta > 0 && rowVisible && !scrollView.canScrollVertically(1))
            val nextStablePasses = if (anchored) stablePasses + 1 else 0
            if (nextStablePasses >= LANDING_STABLE_PASSES) {
                if (topInsetPx == null) {
                    completePasukLanding(row, pasukNum)
                } else {
                    scrollProbe.publishScrollAnchor()
                    completeVerifiedLanding()
                }
            } else {
                if (!anchored && delta != 0) {
                    // The reference jump is unanimated; smooth scrolling spends frames
                    // moving through coordinates that lazy commentary is still allowed
                    // to invalidate before the final landing measurement.
                    scrollView.scrollTo(0, scrollView.scrollY + delta)
                }
                rowsColumn.doOnPreDraw {
                    align(pasukNum, generation, attempt + 1, nextStablePasses, topInsetPx)
                }
                rowsColumn.requestLayout()
            }
        }

        private fun needsFollow(row: View): Boolean {
            // The pasuk text alone: its cell also holds any inline commentary.
            val text = (row as ViewGroup).getChildAt(0)
            val textTop = text.top + row.top + rowsColumn.top + column.top
            val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
            return rowNeedsFollow(
                rowTop = textTop,
                rowBottom = textTop + text.height,
                viewportTop = scrollView.scrollY + dp(LANDING_TOP_INSET_DP),
                viewportBottom = scrollView.scrollY + scrollView.height - obstruction,
            )
        }

        /** Content scroll position that keeps the landed row below the floating top chrome. */
        private fun targetScroll(row: View, topInsetPx: Int = dp(LANDING_TOP_INSET_DP)): Int {
            val rowTop = row.top + rowsColumn.top + column.top
            return (rowTop - topInsetPx).coerceAtLeast(0)
        }

        private fun pasukRow(pasukNum: Int): View? {
            for (i in 0 until rowsColumn.childCount) {
                val row = rowsColumn.getChildAt(i)
                if (row.tag as? Int == pasukNum) {
                    return row
                }
            }
            return null
        }

        /** Publishes the intentional reading anchor and flashes the landed row. */
        private fun completePasukLanding(row: View, pasukNum: Int) {
            callbacks?.onScrollAnchor(perekId, pasukNum, scrollProbe.contentEndVisible(), ReaderAnchorChange.LANDING)
            completeVerifiedLanding()
            highlightLanding(row, pasukNum)
        }

        private fun highlightLanding(row: View, pasukNum: Int) {
            row.setBackgroundColor(LANDING_HIGHLIGHT_COLOR)
            row.postDelayed({
                if (row.tag as? Int == pasukNum) {
                    row.setBackgroundColor(Color.TRANSPARENT)
                }
            }, LANDING_HIGHLIGHT_MS)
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

        /** Bounded frame checks while late inline/text layout is allowed to move the row. */
        private const val LANDING_ALIGNMENT_MAX_ATTEMPTS = 60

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
