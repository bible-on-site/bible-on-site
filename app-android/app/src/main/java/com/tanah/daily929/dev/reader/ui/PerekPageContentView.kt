package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Color
import android.os.Process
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
import androidx.core.view.isNotEmpty
import androidx.core.view.isVisible
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.reader.model.PasukDisplayItem
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteChapter
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushMatchIdentity
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBindInputs
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimBlockView
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimMeasurement
import com.tanah.daily929.dev.reader.ui.perushim.InlinePerushimRenderContext
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import io.github.doradsoft.flipbook.FlipBook
import java.util.concurrent.ExecutorService
import java.util.concurrent.atomic.AtomicReferenceArray

/**
 * The grouped render inputs of the pasuk rows — display transforms, resolved
 * font factor, letter spacing, and the live selection set. Grouped so row
 * construction stays readable exactly like the reference converter inputs.
 */
data class PasukRowRenderParams(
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

/** Immutable identity of the rendered scrolling header. */
private data class HeaderRenderSignature(
    val source: String,
    val hebrewDate: String,
    val estimatedSeconds: Int?,
    val dark: Boolean,
)

/** Immutable inline-commentary identity consumed by one row render. */
private class InlineRowRenderSignature(
    private val chapter: PerushNoteChapter?,
    private val checkedPerushim: List<Int>,
    private val perushim: List<Perush>,
    private val fontFactor: Double?,
) {
    fun matches(other: InlineRowRenderSignature): Boolean =
        chapter === other.chapter &&
            checkedPerushim == other.checkedPerushim &&
            perushim == other.perushim &&
            fontFactor == other.fontFactor
}

/** Stable inputs that require a row rebuild; transient row emphasis is patched in place instead. */
private class RowRenderSignature(
    private val payloadPesukim: List<Pasuk>,
    private val shnayim: Boolean,
    private val params: PasukRowRenderParams,
    private val dark: Boolean,
    private val inline: InlineRowRenderSignature,
) {
    fun matches(other: RowRenderSignature): Boolean =
        payloadPesukim === other.payloadPesukim &&
            shnayim == other.shnayim &&
            params == other.params &&
            dark == other.dark &&
            inline.matches(other.inline)
}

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
        scrollView.scrollProgrammaticallyTo(0, destination)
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

/** Reports a recoverable row-text preparation failure before the main-lane fallback recomputes the row. */
private fun reportPasukRowPreparationFailure(perekId: Int, error: RuntimeException) {
    System.err.println("Pasuk row text preparation failed for perek $perekId: ${error.message}")
}

/** Finds one realized inline block by exact pasuk/perush identity inside [root]. */
private fun findInlineBlock(root: View, pasukNum: Int, perushId: Int): InlinePerushimBlockView? = when {
    root is InlinePerushimBlockView -> root.takeIf { it.pasukNum == pasukNum && it.perushId == perushId }
    root !is ViewGroup -> null
    else -> (0 until root.childCount).asSequence()
        .map(root::getChildAt)
        .firstNotNullOfOrNull { child -> findInlineBlock(child, pasukNum, perushId) }
}

/** Vertical position of [view] in [boundary]'s content coordinate space. */
private fun contentTopInScroll(view: View, boundary: View): Int {
    var total = 0
    var current: View? = view
    while (current != null && current !== boundary) {
        total += current.top
        current = current.parent as? View
    }
    return total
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
    private val rowTextBackground: ExecutorService,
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

        /** The top viewport occlusion in pixels imposed by floating chrome. */
        fun topChromeObstructionPx(): Int

        /** The bottom viewport occlusion in pixels imposed by floating chrome. */
        fun bottomChromeObstructionPx(): Int

        /**
         * Scroll/anchor signal: first visible pasuk position + content-end visibility.
         * [change] distinguishes measured positions from movement and completed landings.
         */
        fun onScrollAnchor(
            perekId: Int,
            anchor: PasukViewportAnchor,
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

    internal val scrollView = ReaderScrollView(context)

    internal var onWheelOverflow: ((Int) -> Boolean)?
        get() = scrollView.onWheelOverflow
        set(value) {
            scrollView.onWheelOverflow = value
        }
    private val column = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val headerBlock = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val rowsColumn = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private val rowAnchorGeometry = PasukRowAnchorGeometry(rowsColumn, column)
    private val landingTargetResolver = PasukLandingTargetResolver(rowsColumn, column, rowAnchorGeometry)
    private val readingMaxScrollY: Int get() = (column.height - scrollView.height).coerceAtLeast(0)

    /** Frame-verified pasuk/perush landing entry point owned by this page. */
    internal val pasukLanding = PasukLandingController()
    private var recyclingScrollReset = false
    private val loadingOverlay = FrameLayout(context)
    private val errorPanel = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }
    private var tikkunView: TikkunFlowView? = null
    private val gallery = PerekIllustrationGalleryView(context)

    /** The payload pesukim whose complete row render has been published; empty while loading or in flow mode. */
    private var pesukim: List<Pasuk> = emptyList()
    private var rowPayloadPesukim: List<Pasuk> = emptyList()
    private var renderedPasukRowCount = 0
    private var rowRenderSerial = 0
    private var rowRenderSession: PasukRowRenderSession? = null
    private var rowRenderSignature: RowRenderSignature? = null
    private var currentRowParams: PasukRowRenderParams? = null

    /** Whether the complete row payload has been published; partial batches are visible but not yet measurable. */
    internal val readingRenderComplete: Boolean get() = pesukim.isNotEmpty() || tikkunView?.isVisible == true

    /** Whether scripture is visible in either row mode or the continuous tikkun flow. */
    internal val hasReadingContent: Boolean get() =
        renderedPasukRowCount > 0 || pesukim.isNotEmpty() || tikkunView?.isVisible == true

    private var inlineRenderSerial = 0
    private var inlineBlocksPending = 0
    private var inlineMatchTarget: ReaderLandingTarget.Perush? = null

    /** Whether every inline commentary slot in the current row render has published its final height. */
    internal var inlineContentSettled = true
        private set

    /** Whether the commentary generation feeding the current row render had already settled. */
    private var inlineChapterLoadSettled = true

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
            if (change == ReaderAnchorChange.MOVEMENT && pasukLanding.verifiedLandingActive) {
                // Keyboard, accessibility, wheel and stylus movement own the viewport just
                // like touch: any intentional movement retires landing correction before it
                // can pull the user back to the original target.
                pasukLanding.cancel()
            }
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

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        val pager = parent as? FlipBook ?: return
        // A recycled neighbor can attach during a turn before the pager's next layout.
        if (pager.position != perekId) {
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
    }

    /** Binds this page to [perekId] — recycling keeps the hierarchy, content re-renders. */
    fun bind(perekId: Int) {
        if (this.perekId == perekId) {
            return
        }
        this.perekId = perekId
        gallery.bind(perekId)
        cancelRowRender()
        headerRenderer.invalidate()
        inlineMatchTarget = null
        pasukLanding.cancel()
        rowsColumn.removeAllViews()
        // A recycled page must never show or measure the previous perek's flow
        // while its own payload is still loading.
        tikkunView?.visibility = View.GONE
        recyclingScrollReset = true
        try {
            scrollView.scrollProgrammaticallyTo(0, 0)
        } finally {
            recyclingScrollReset = false
        }
    }

    /** Loading/error state panels — the load lifecycle visuals of the page. */
    inner class LoadStateRenderer {
        /** Renders the loading state. */
        fun renderLoading() {
            if (loadingOverlay.isVisible && loadingOverlay.isNotEmpty()) {
                errorPanel.visibility = View.GONE
                return
            }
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

    /** Scrolling-header construction grouped away from the page's render/runtime behavior. */
    inner class HeaderRenderer {
        private var renderedSignature: HeaderRenderSignature? = null

        /** Renders the source line, Hebrew date, and reading-time badge unless already current. */
        fun render(source: String, hebrewDate: String, estimatedSeconds: Int?) {
            val dark = ReaderTheme.isDark(context)
            val signature = HeaderRenderSignature(source, hebrewDate, estimatedSeconds, dark)
            if (renderedSignature == signature) {
                return
            }
            renderedSignature = signature
            headerBlock.removeAllViews()
            val sourceLabel = alHeperekTextView(context).apply {
                id = R.id.PerekHeader
                ProductionAutomation.apply(this, "PerekHeader")
                text = source
                textSize = 22f
                setTextColor(ReaderTheme.bodyInk(dark))
                textDirection = View.TEXT_DIRECTION_RTL
                val pad = dp(16f)
                setPadding(pad, dp(8f), pad, 0)
            }
            headerBlock.addView(sourceLabel)
            if (hebrewDate.isNotEmpty()) {
                val dateLabel = alHeperekTextView(context).apply {
                    text = hebrewDate
                    textSize = 14f
                    setTextColor(ReaderTheme.secondaryInk(dark))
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
                    setTextColor(ReaderTheme.secondaryInk(dark))
                    textDirection = View.TEXT_DIRECTION_RTL
                    setPadding(dp(16f), 0, dp(16f), dp(4f))
                }
                headerBlock.addView(badge)
            }
        }

        /** Retires a recycled page's header instead of displaying the previous perek while loading. */
        fun invalidate() {
            renderedSignature = null
            headerBlock.removeAllViews()
        }
    }

    /** The scrolling-header renderer instance. */
    internal val headerRenderer = HeaderRenderer()

    /**
     * Renders the pasuk rows of the loaded payload in frame-sized batches. [shnayim]
     * doubles rows; [params] carries the display transforms and row states. Scripture
     * becomes visible in the first batch while measurement/progress wait for completion.
     */
    fun renderPesukim(
        payloadPesukim: List<Pasuk>,
        shnayim: Boolean,
        params: PasukRowRenderParams,
        inlinePerushim: InlinePerushimRenderContext? = null,
    ) {
        val contentSnapshot = inlinePerushim?.contentSnapshot
        val checkedPerushim = contentSnapshot?.checkedPerushim.orEmpty()
        val inlineChapter = contentSnapshot?.chapter?.takeIf { checkedPerushim.isNotEmpty() }
        val inlineCheckedPerushim = if (inlineChapter == null) emptyList() else checkedPerushim
        val inlineCatalog = if (inlineChapter == null) emptyList() else contentSnapshot.perushim
        val signature = RowRenderSignature(
            payloadPesukim = payloadPesukim,
            shnayim = shnayim,
            // Transient row state updates in place; it must not restart a long incremental render.
            params = params.copy(selection = emptySet(), reciting = null, segmentLanding = null),
            dark = ReaderTheme.isDark(context),
            inline = InlineRowRenderSignature(
                chapter = inlineChapter,
                checkedPerushim = inlineCheckedPerushim,
                perushim = inlineCatalog,
                fontFactor = inlinePerushim?.bindInputs?.fontFactor,
            ),
        )
        if (rowRenderSignature?.matches(signature) == true) {
            inlineChapterLoadSettled = inlinePerushim?.chapterLoadSettled != false
            rowFactory.patchTransientRowState(params)
            return
        }
        cancelRowRender()
        rowRenderSignature = signature
        rowPayloadPesukim = payloadPesukim
        currentRowParams = params
        val rowGeneration = rowRenderSerial
        errorPanel.visibility = View.GONE
        scrollView.id = R.id.PasukimCollection
        ProductionAutomation.apply(scrollView, "PasukimCollection")
        rowsColumn.removeAllViews()
        rowsColumn.visibility = View.VISIBLE
        tikkunView?.visibility = View.GONE
        gallery.readerContentShown = true
        val renderSerial = ++inlineRenderSerial
        inlineBlocksPending = 0
        inlineContentSettled = false
        inlineChapterLoadSettled = inlinePerushim?.chapterLoadSettled != false

        PasukRowRenderSession(payloadPesukim, shnayim, params, inlinePerushim, rowGeneration, renderSerial)
            .also { rowRenderSession = it }
            .start()
    }

    /** Retires in-flight row preparation and publication before recycling or surface teardown. */
    internal fun cancelRowRender() {
        rowRenderSerial++
        inlineRenderSerial++
        rowRenderSession?.cancel()
        pesukim = emptyList()
        rowPayloadPesukim = emptyList()
        renderedPasukRowCount = 0
        rowRenderSession = null
        rowRenderSignature = null
        currentRowParams = null
        inlineBlocksPending = 0
        inlineContentSettled = true
        inlineChapterLoadSettled = true
    }

    private inner class PasukRowRenderSession(
        private val payloadPesukim: List<Pasuk>,
        shnayim: Boolean,
        private val params: PasukRowRenderParams,
        private val inlinePerushim: InlinePerushimRenderContext?,
        private val rowGeneration: Int,
        private val renderSerial: Int,
    ) {
        private val items = PasukDisplayItems.create(payloadPesukim, shnayim)
        private val preparedTexts = AtomicReferenceArray<CharSequence?>(items.size)
        private val dark = ReaderTheme.isDark(context)
        @Volatile private var cancelled = false
        @Volatile private var preparationFailed = false
        @Volatile private var nextIndex = 0
        private var publicationScheduled = false

        fun start() {
            if (items.isEmpty()) {
                complete()
            } else {
                prepareTexts()
                schedulePublication()
            }
        }

        fun cancel() {
            cancelled = true
        }

        /** Builds row spannables on one low-priority worker; the main thread only owns views. */
        private fun prepareTexts() {
            rowTextBackground.execute {
                try {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
                    for (index in items.indices) {
                        if (cancelled) {
                            return@execute
                        }
                        if (index < nextIndex) {
                            continue
                        }
                        val item = items[index]
                        preparedTexts[index] = rowFactory.rowText(item.pasuk, item.isRepeatedCopy, params, dark)
                    }
                } catch (ex: IllegalArgumentException) {
                    preparationFailed = true
                    reportPasukRowPreparationFailure(perekId, ex)
                } catch (ex: IllegalStateException) {
                    preparationFailed = true
                    reportPasukRowPreparationFailure(perekId, ex)
                }
            }
        }

        private fun publishBatch() {
            if (rowGeneration != rowRenderSerial) {
                return
            }
            if (nextIndex < items.size && preparedTexts[nextIndex] == null && !preparationFailed) {
                schedulePublication()
                return
            }
            val batchBudget = ROW_RENDER_BATCH_BUDGET_NANOS
            val started = System.nanoTime()
            while (nextIndex < items.size &&
                (preparationFailed || preparedTexts[nextIndex] != null)
            ) {
                val cell = buildPasukCell(items[nextIndex], nextIndex)
                rowsColumn.addView(cell)
                renderedPasukRowCount++
                nextIndex++
                if (System.nanoTime() - started >= batchBudget) break
            }
            loadingOverlay.visibility = View.GONE
            if (nextIndex < items.size) {
                schedulePublication()
            } else {
                complete()
            }
        }

        private fun schedulePublication() {
            if (publicationScheduled) {
                return
            }
            publicationScheduled = true
            // Row construction is lower priority than input and chrome. Use the
            // animation queue, then rest one frame before the next batch so an
            // incoming gesture always has an unpainted input frame available.
            rowsColumn.postOnAnimation {
                rowsColumn.postOnAnimation {
                    publicationScheduled = false
                    publishBatch()
                }
            }
        }

        private fun preparedTextFor(
            item: PasukDisplayItem,
            itemIndex: Int,
            rowParams: PasukRowRenderParams,
        ): CharSequence? {
            val prepared = preparedTexts[itemIndex] ?: return null
            val pasukNum = item.pasuk.pasukNum
            val selectionMatches = params.selection.contains(pasukNum) == rowParams.selection.contains(pasukNum)
            val preparedReciting = params.reciting?.takeIf { it.pasuk == pasukNum }?.segment
            val currentReciting = rowParams.reciting?.takeIf { it.pasuk == pasukNum }?.segment
            val preparedLanding = params.segmentLanding?.takeIf { it.first == pasukNum }?.second
            val currentLanding = rowParams.segmentLanding?.takeIf { it.first == pasukNum }?.second
            val transientStateMatches = selectionMatches && preparedReciting == currentReciting &&
                preparedLanding == currentLanding
            return prepared.takeIf { transientStateMatches }
        }

        private fun buildPasukCell(item: PasukDisplayItem, itemIndex: Int): LinearLayout {
            val rowParams = currentRowParams ?: params
            val preparedText = preparedTextFor(item, itemIndex, rowParams)
            val cell = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                tag = item.pasuk.pasukNum
                if (rowParams.selection.contains(item.pasuk.pasukNum)) {
                    setBackgroundColor(SELECTED_ROW_COLOR)
                }
            }
            val row = rowFactory.buildPasukRow(
                item.pasuk,
                item.isRepeatedCopy,
                rowParams,
                preparedText,
            )
            rowFactory.attachPasukGestures(cell, item.pasuk)
            cell.addView(row)
            if (item.isLastCopy) {
                addInlinePerushim(item.pasuk.pasukNum, inlinePerushim, cell, renderSerial)
            }
            return cell
        }

        /** Publishes inline settlement once both the row payload and its asynchronous blocks are ready. */
        private fun publishInlineContentSettledIfReady() {
            if (!inlineContentSettled && rowRenderSession == null && inlineBlocksPending == 0) {
                inlineContentSettled = true
                callbacks?.onInlineContentSettled(perekId)
            }
        }

        private fun complete() {
            if (rowGeneration != rowRenderSerial) {
                return
            }
            rowRenderSession = null
            pesukim = payloadPesukim
            publishInlineContentSettledIfReady()
            // The blank footer keeps the final reading row clear of the floating
            // bottom bar; it never counts as read or unread text.
            val footer = View(context)
            rowsColumn.addView(footer, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(FOOTER_CLEARANCE_DP)))
            rowsColumn.post {
                if (rowGeneration == rowRenderSerial) {
                    scrollProbe.publishScrollAnchor()
                }
            }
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
            val baseInputs = inlinePerushim.bindInputs
            for (display in displays) {
                val block = InlinePerushimBlockView(context)
                block.pasukNum = pasukNum
                inlineMatchTarget
                    ?.takeIf { it.pasukNumber == pasukNum && it.perushId == display.perushId }
                    ?.let { target ->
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
                                publishInlineContentSettledIfReady()
                            }
                        },
                    ),
                )
                blockColumn.addView(block)
            }
            cell.addView(blockColumn)
        }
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
        val snapshot = selection.toSet()
        currentRowParams = currentRowParams?.copy(selection = snapshot)
        for (i in 0 until rowsColumn.childCount) {
            val row = rowsColumn.getChildAt(i)
            val pasukNum = row.tag as? Int ?: continue
            row.setBackgroundColor(if (snapshot.contains(pasukNum)) SELECTED_ROW_COLOR else Color.TRANSPARENT)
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
        cancelRowRender()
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
        /** Patches selection, playback and search emphasis when stable rows legitimately skip a rebuild. */
        fun patchTransientRowState(params: PasukRowRenderParams) {
            val previous = currentRowParams
            if (previous == params) {
                return
            }
            val changed = ((previous?.selection.orEmpty() union params.selection).toMutableSet()).apply {
                previous?.reciting?.pasuk?.let(::add)
                params.reciting?.pasuk?.let(::add)
                previous?.segmentLanding?.first?.let(::add)
                params.segmentLanding?.first?.let(::add)
            }
            refreshRows(params, changed)
            applySelection(params.selection)
        }

        /** Moves the reciting highlight in place; only the rows it left or entered re-render. */
        fun showReciting(params: PasukRowRenderParams, previous: Int?) {
            refreshRows(params, setOfNotNull(previous, params.reciting?.pasuk))
        }

        internal fun refreshRows(params: PasukRowRenderParams, changed: Set<Int>) {
            currentRowParams = params
            val seen = mutableSetOf<Int>()
            for (i in 0 until rowsColumn.childCount) {
                val cell = rowsColumn.getChildAt(i) as? LinearLayout
                val pasukNum = cell?.tag as? Int
                // Every cell is counted, so the second שניים מקרא copy stays unnumbered.
                val repeated = pasukNum != null && !seen.add(pasukNum)
                if (cell == null || pasukNum == null || pasukNum !in changed) {
                    continue
                }
                val pasuk = rowPayloadPesukim.firstOrNull { it.pasukNum == pasukNum }
                if (pasuk != null) {
                    (cell.getChildAt(0) as? TextView)?.let { scripture ->
                        scripture.text = rowText(pasuk, repeated, params)
                        PasukAnchorTextMetadata.attach(scripture, pasuk, params.inputs, showMarker = !repeated)
                    }
                }
            }
        }

        /** Builds one pasuk row — typography, spans, padding, and selection ink. */
        internal fun buildPasukRow(
            pasuk: Pasuk,
            repeatedCopy: Boolean,
            params: PasukRowRenderParams,
            preparedText: CharSequence? = null,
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
            row.text = preparedText ?: rowText(pasuk, repeatedCopy, params)
            PasukAnchorTextMetadata.attach(row, pasuk, params.inputs, showMarker = !repeatedCopy)
            val pad = dp(16f)
            row.setPadding(pad, dp(2f), pad, dp(2f))
            return row
        }

        /** The styled text of one pasuk row. */
        fun rowText(
            pasuk: Pasuk,
            repeatedCopy: Boolean,
            params: PasukRowRenderParams,
            dark: Boolean = ReaderTheme.isDark(context),
        ): CharSequence {
            val fontSizeSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE * params.fontFactor.toFloat()
            val markerSizeSp = PasukDisplayItems.PASUK_MARKER_FONT_SIZE_BASE * params.fontFactor.toFloat()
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
                    palette = PasukRenderStyle.Palette(dark = dark, bodyInk = ReaderTheme.bodyInk(dark)),
                    emphasis = PasukRenderStyle.Emphasis(
                        recitingSegment = params.reciting?.takeIf { it.pasuk == pasuk.pasukNum }?.segment,
                        highlightedSegments = params.segmentLanding?.takeIf { it.first == pasuk.pasukNum }?.second,
                    ),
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
                        // Selection owns the rest of this touch sequence: a post-press horizontal
                        // drag must never be reinterpreted by the outer pager as a unit turn.
                        row.parent?.requestDisallowInterceptTouchEvent(true)
                        callbacks?.onPasukLongPress(pasuk)
                    }
                },
            )
            row.setOnTouchListener { _, event -> detector.onTouchEvent(event) }
        }
    }

    /** The row factory instance. */
    internal val rowFactory = RowFactory()

    /** Scroll-anchor measurement — first-visible pasuk position and completion visibility. */
    inner class ScrollAnchorProbe {
        /** Publishes the first-visible pasuk anchor plus the completion visibility. */
        fun publishScrollAnchor(change: ReaderAnchorChange = ReaderAnchorChange.MEASUREMENT) {
            measureScrollAnchor()?.let { anchor ->
                callbacks?.onScrollAnchor(perekId, anchor, readingEndVisible(), change)
            }
        }

        /** Measures the visible reading surface without publishing it as user movement. */
        fun measureScrollAnchor(): PasukViewportAnchor? {
            // A fresh tikkun page has no row payload at all; the visible flow is
            // the authoritative reading surface and must be measured first.
            val flow = tikkunView?.takeIf { it.isVisible }
            return if (flow != null) {
                val flowTop = flow.top + column.top
                val readingTopPx = callbacks?.topChromeObstructionPx() ?: 0
                val anchorViewportTop = scrollView.scrollY + readingTopPx - flowTop
                flow.anchorAt(anchorViewportTop.toFloat())
            } else if (pesukim.isEmpty()) {
                null
            } else {
                val readingTopPx = callbacks?.topChromeObstructionPx() ?: 0
                val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
                val readingBottomPx = (scrollView.height - obstruction).coerceAtLeast(0)
                rowAnchorGeometry.measureAnchor(scrollView.scrollY, readingTopPx, readingBottomPx)
            }
        }

        /** Completion measured against the visible reading surface. */
        fun readingEndVisible(): Boolean {
            val flow = tikkunView?.takeIf { it.isVisible }
            return if (flow != null) {
                val flowTop = flow.top + column.top
                val flowViewportTop = scrollView.scrollY - flowTop
                val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
                val unobstructedHeight = (scrollView.height - obstruction).coerceAtLeast(0)
                val viewportBottom = flowViewportTop + unobstructedHeight
                unobstructedHeight > 0 && flow.readingEndPx() <= viewportBottom
            } else {
                val lastReadingRow = findLastReadingRow()
                if (lastReadingRow == null) {
                    false
                } else {
                    val rowBottom = lastReadingRow.bottom + rowsColumn.top + column.top
                    val obstruction = callbacks?.bottomChromeObstructionPx() ?: 0
                    val viewportBottom = scrollView.scrollY + scrollView.height - obstruction
                    scrollView.height > obstruction && rowBottom <= viewportBottom
                }
            }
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

    /** Whether frame-verified landing correction is active; androidTest introspection uses this internal seam. */
    internal val landingVerificationActive: Boolean get() = pasukLanding.verifiedLandingActive

    /**
     * Lands [pasukNum] at the reading viewport's unobstructed start only after
     * the pending inline-content measure/layout pass. Like the reference search
     * landing, the result is verified across frames: asynchronous commentary
     * growth can move the row after the first scroll, so a one-shot offset is
     * not a landing guarantee. [anchorFractionMilli] restores the canonical
     * intra-pasuk progression rather than merely the row start; [anchorCopyIndex]
     * keeps שניים מקרא restoration on the copy that measured it when that copy
     * still exists. A resize supplies [topInsetPx] and does not interrupt a
     * landing already in progress.
     */
    internal fun scrollToPasukAfterLayout(
        pasukNum: Int,
        topInsetPx: Int? = null,
        anchorFractionMilli: Int? = null,
        anchorCopyIndex: Int? = null,
    ) {
        if (topInsetPx == null || !pasukLanding.verifiedLandingActive) {
            val target = ReaderLandingTarget.Pasuk(pasukNum, anchorFractionMilli, anchorCopyIndex)
            pasukLanding.scrollAfterLayout(target, topInsetPx)
        }
    }

    /**
     * Scrolls so [pasukNum] lands near the viewport top — the reader menu's direct
     * jump. With [onlyIfHidden], a row already on screen stays put.
     */
    fun scrollToPasuk(pasukNum: Int, onlyIfHidden: Boolean = false) =
        pasukLanding.scrollDirect(pasukNum, onlyIfHidden)

    /** Cohesive verification state carried through a bounded landing-correction frame. */
    private data class LandingFrame(
        val generation: Int,
        val attempt: Int,
        val stablePasses: Int,
        val topInsetPx: Int? = null,
    )

    /** Frame-verified pasuk/perush landing state machine owned by this page. */
    internal inner class PasukLandingController {
        private var serial = 0
        private val perushAligner = PerushLandingAligner()

        /** Whether a programmatic verified landing still owns the page's scroll corrections. */
        var verifiedLandingActive = false
            private set

        /** Retires every queued verification frame when carousel recycling rebinds the page. */
        fun cancel() {
            serial++
            verifiedLandingActive = false
        }

        /** Starts the verified landing of one scripture or commentary search target. */
        fun scrollAfterLayout(target: ReaderLandingTarget, topInsetPx: Int? = null) {
            val generation = ++serial
            verifiedLandingActive = true
            val layoutOwner = landingLayoutOwner
            when (target) {
                is ReaderLandingTarget.Pasuk -> layoutOwner.doOnPreDraw {
                    alignPasuk(target, generation, attempt = 0, stablePasses = 0, topInsetPx)
                }
                is ReaderLandingTarget.Perush -> {
                    inlineMatchTarget = target
                    findInlineBlock(rowsColumn, target.pasukNumber, target.perushId)?.setSearchMatchIdentity(
                        InlinePerushMatchIdentity(target.noteText, target.searchPhrase, target.noteIdx),
                    )
                    layoutOwner.doOnPreDraw {
                        perushAligner.align(target, generation, attempt = 0, stablePasses = 0)
                    }
                }
            }
            // Inline settlement can occur after the growth layout has already run.
            // Without this explicit dirty mark that settled tree would never produce
            // the pre-draw pulse the landing is waiting for.
            layoutOwner.requestLayout()
        }

        /** The reader menu's direct smooth jump, or recitation follow when [onlyIfHidden] is true. */
        fun scrollDirect(pasukNum: Int, onlyIfHidden: Boolean = false) {
            val row = findPasukRow(rowsColumn, pasukNum, lastCopy = false)
            if (row == null) {
                if (!onlyIfHidden) {
                    scrollAfterLayout(ReaderLandingTarget.Pasuk(pasukNum))
                }
                return
            }
            row.post {
                val topInset = callbacks?.topChromeObstructionPx() ?: dp(LANDING_TOP_INSET_DP)
                if (onlyIfHidden) {
                    // The pasuk text alone: its cell also holds any inline commentary.
                    val text = (row as ViewGroup).getChildAt(0)
                    val textTop = contentTopInScroll(text, scrollView)
                    val bottomInset = callbacks?.bottomChromeObstructionPx() ?: 0
                    val needsFollow = rowNeedsFollow(
                        rowTop = textTop,
                        rowBottom = textTop + text.height,
                        viewportTop = scrollView.scrollY + topInset,
                        viewportBottom = scrollView.scrollY + scrollView.height - bottomInset,
                    )
                    if (!needsFollow) return@post
                }
                cancel()
                val destination = (contentTopInScroll(row, scrollView) - topInset).coerceAtLeast(0)
                if (com.tanah.daily929.dev.shell.areSystemAnimationsEnabled(context)) {
                    scrollView.smoothScrollTo(0, destination)
                } else {
                    scrollView.scrollTo(0, destination)
                }
                // Following skips the landing flash, which would clear the row's selection tint.
                if (!onlyIfHidden) flashLandedRow(row, pasukNum, LANDING_HIGHLIGHT_COLOR, LANDING_HIGHLIGHT_MS)
            }
        }

        /** Iteratively corrects the canonical scripture line until it stays anchored across frames. */
        private fun alignPasuk(
            target: ReaderLandingTarget.Pasuk,
            generation: Int,
            attempt: Int,
            stablePasses: Int,
            topInsetPx: Int?,
        ) {
            when {
                generation != serial -> Unit
                attempt >= LANDING_ALIGNMENT_MAX_ATTEMPTS -> verifiedLandingActive = false
                else -> {
                    val resolved = resolvePasukTarget(target, topInsetPx)
                    if (resolved == null) {
                        val targetMayAppear = visibleTikkunFlow?.let { flow ->
                            landingTargetResolver.tikkunTargetCanAppear(flow, target.pasukNumber)
                        } ?: true
                        if (targetMayAppear) {
                            retryMissingTarget(attempt) {
                                alignPasuk(target, generation, attempt + 1, stablePasses = 0, topInsetPx)
                            }
                        } else {
                            verifiedLandingActive = false
                        }
                    } else {
                        alignPasukTarget(resolved, target, LandingFrame(generation, attempt, stablePasses, topInsetPx))
                    }
                }
            }
        }

        /** Resolves the current canonical target after every asynchronous layout correction. */
        private fun resolvePasukTarget(
            target: ReaderLandingTarget.Pasuk,
            topInsetPx: Int?,
        ): PasukLandingTarget? {
            // Chrome can still be measuring on the first landing frame, or can
            // already be hidden for a live retarget. Re-read the unobstructed
            // edge instead of baking the normal toolbar height into the target.
            val effectiveInsetPx = callbacks?.topChromeObstructionPx()
                ?: topInsetPx
                ?: dp(LANDING_TOP_INSET_DP)
            return landingTargetResolver.resolve(
                flow = visibleTikkunFlow,
                anchor = target.anchor,
                topInsetPx = effectiveInsetPx,
                maxScrollPx = readingMaxScrollY,
            )
        }

        /** One missing-target verification frame — transient re-render gaps retry until the bounded budget ends. */
        private fun retryMissingTarget(attempt: Int, retry: () -> Unit) {
            if (attempt + 1 >= LANDING_ALIGNMENT_MAX_ATTEMPTS) {
                verifiedLandingActive = false
            } else {
                scheduleVerification(retry)
            }
        }

        /** One realized canonical pasuk-target measurement/correction frame. */
        private fun alignPasukTarget(
            resolved: PasukLandingTarget,
            target: ReaderLandingTarget.Pasuk,
            frame: LandingFrame,
        ) {
            val delta = resolved.scrollY - scrollView.scrollY
            val targetVisible = resolved.contentTop < scrollView.scrollY + scrollView.height &&
                resolved.contentTop + resolved.contentHeight > scrollView.scrollY
            val endClampVisible = delta > 0 && targetVisible && !scrollView.canScrollVertically(1)
            val clampStillGrowing = resolved.maxScrollClamped && !readingRenderComplete
            val anchored = !clampStillGrowing &&
                (kotlin.math.abs(delta) <= LANDING_ALIGNMENT_TOLERANCE_PX || endClampVisible)
            val nextStablePasses = if (anchored) frame.stablePasses + 1 else 0
            if (nextStablePasses >= LANDING_STABLE_PASSES) {
                if (frame.topInsetPx == null) {
                    completeLanding(resolved.row, target)
                } else {
                    scrollProbe.publishScrollAnchor()
                    verifiedLandingActive = false
                }
            } else {
                if (!anchored && delta != 0) {
                    // The reference jump is unanimated; smooth scrolling spends frames
                    // moving through coordinates that lazy commentary is still allowed
                    // to invalidate before the final landing measurement.
                    scrollView.scrollProgrammaticallyTo(0, scrollView.scrollY + delta)
                }
                val nextAttempt = if (clampStillGrowing) frame.attempt else frame.attempt + 1
                scheduleVerification {
                    alignPasuk(target, frame.generation, nextAttempt, nextStablePasses, frame.topInsetPx)
                }
            }
        }

        /** Exact perush-match landing frames, kept cohesive away from ordinary pasuk correction. */
        internal inner class PerushLandingAligner {
            /** Retires stale generations/budgets before running one live frame. */
            fun align(
                target: ReaderLandingTarget.Perush,
                generation: Int,
                attempt: Int,
                stablePasses: Int,
            ) {
                when {
                    generation != serial -> Unit
                    attempt >= LANDING_ALIGNMENT_MAX_ATTEMPTS -> verifiedLandingActive = false
                    else -> alignFrame(target, generation, attempt, stablePasses)
                }
            }

            /**
             * One frame of the exact perush-match landing. Until the note row is
             * realized/resolved the pasuk's last copy stays anchored; once text
             * layout exists the match line itself is measured against the readable
             * viewport, with the perush-name header kept visible when both fit.
             */
            private fun alignFrame(
                target: ReaderLandingTarget.Perush,
                generation: Int,
                attempt: Int,
                stablePasses: Int,
            ) {
                val block = findInlineBlock(rowsColumn, target.pasukNumber, target.perushId)
                // Inline commentary rides the pasuk's last copy in shnayim-mikra (#2403).
                val fallbackRow = findPasukRow(rowsColumn, target.pasukNumber, lastCopy = true)
                val matchBounds = block
                    ?.takeIf { it.contentReady && it.hasResolvedSearchMatch() }
                    ?.searchMatchBoundsPx()
                val matchUnavailable = inlineContentSettled &&
                    ((block == null && inlineChapterLoadSettled) ||
                        (block?.contentReady == true && !block.hasResolvedSearchMatch()))
                when {
                    fallbackRow == null -> retryMissingTarget(attempt) {
                        align(target, generation, attempt + 1, stablePasses = 0)
                    }
                    matchUnavailable -> alignFallbackRow(fallbackRow, target, generation, attempt, stablePasses)
                    block == null || matchBounds == null -> anchorWhilePerushRealizes(
                        fallbackRow, target, generation, attempt,
                    )
                    else -> alignMeasuredMatch(
                        block, matchBounds, target,
                        LandingFrame(generation, attempt, stablePasses),
                    )
                }
            }

            /** Keeps the hosting pasuk visible while asynchronous commentary publication catches up. */
            private fun anchorWhilePerushRealizes(
                fallbackRow: View,
                target: ReaderLandingTarget.Perush,
                generation: Int,
                attempt: Int,
            ) {
                val anchorDelta = pasukAnchorDelta(fallbackRow, topInsetPx = null)
                if (anchorDelta != 0) {
                    scrollView.scrollProgrammaticallyTo(0, scrollView.scrollY + anchorDelta)
                }
                scheduleVerification {
                    align(target, generation, attempt + 1, stablePasses = 0)
                }
            }

            /** Measures the exact note and applies the correction the pure landing math chooses. */
            private fun alignMeasuredMatch(
                block: InlinePerushimBlockView,
                matchBounds: Pair<Int, Int>,
                target: ReaderLandingTarget.Perush,
                frame: LandingFrame,
            ) {
                val viewport = PerushLandingViewport(
                    scrollY = scrollView.scrollY,
                    viewportHeight = scrollView.height,
                    topInset = (callbacks?.topChromeObstructionPx() ?: 0).toFloat(),
                    bottomInset = (callbacks?.bottomChromeObstructionPx() ?: 0).toFloat(),
                    density = resources.displayMetrics.density,
                    margin = dp(SearchMatchLandingMath.MATCH_TOP_MARGIN_DP).toFloat(),
                )
                val measurement = PerushLandingMeasurementMath.measure(
                    block = block,
                    matchBounds = matchBounds,
                    contentTop = { contentTopInScroll(it, scrollView) },
                    viewport = viewport,
                )
                val correction = PerushLandingMeasurementMath.correction(measurement)
                correction.targetScroll?.let { desired ->
                    scrollReaderToward(scrollView, desired, LANDING_ALIGNMENT_TOLERANCE_PX)
                }
                val nextStablePasses = if (correction.stable) frame.stablePasses + 1 else 0
                if (nextStablePasses >= LANDING_STABLE_PASSES) {
                    completeLanding(null, target)
                } else {
                    scheduleVerification {
                        align(target, frame.generation, frame.attempt + 1, nextStablePasses)
                    }
                }
            }

            /**
             * Verified pasuk-row fallback of a perush hit whose note cannot resolve
             * after inline publication settled (corrupt blob, missing perush, or a
             * legacy fat hit with no surviving identity). The hit still anchors the
             * last copy that would carry the notes; it must not consume the whole
             * six-second budget waiting for a span that can never appear.
             */
            private fun alignFallbackRow(
                row: View,
                target: ReaderLandingTarget.Perush,
                generation: Int,
                attempt: Int,
                stablePasses: Int,
            ) {
                val delta = pasukAnchorDelta(row, topInsetPx = null)
                val anchored = kotlin.math.abs(delta) <= LANDING_ALIGNMENT_TOLERANCE_PX
                val nextStablePasses = if (anchored) stablePasses + 1 else 0
                if (nextStablePasses >= LANDING_STABLE_PASSES) {
                    completeLanding(row, target)
                } else {
                    if (!anchored && delta != 0) {
                        scrollView.scrollProgrammaticallyTo(0, scrollView.scrollY + delta)
                    }
                    scheduleVerification {
                        align(target, generation, attempt + 1, nextStablePasses)
                    }
                }
            }
        }

        /** Delta of the pasuk row from the readable viewport top, with end-of-list acceptance. */
        private fun pasukAnchorDelta(row: View, topInsetPx: Int?): Int {
            val rowTop = contentTopInScroll(row, scrollView).toFloat()
            val topInset = (topInsetPx ?: callbacks?.topChromeObstructionPx() ?: dp(LANDING_TOP_INSET_DP)).toFloat()
            val bottomInset = (callbacks?.bottomChromeObstructionPx() ?: 0).toFloat()
            return SearchMatchLandingMath.pasukAlignmentDelta(
                rowTop = rowTop,
                targetTop = scrollView.scrollY + topInset,
                viewportBottom = scrollView.scrollY + scrollView.height - bottomInset,
                canScrollDown = scrollView.canScrollVertically(1),
            ).toInt()
        }

        /** Publishes the reached intentional anchor without advancing past its target. */
        private fun completeLanding(row: View?, target: ReaderLandingTarget) {
            val anchor = landingCompletionAnchor(target, scrollProbe.measureScrollAnchor()) { copyIndex ->
                visibleTikkunFlow?.anchorGeometry?.containsPasuk(target.pasukNumber, copyIndex)
                    ?: (copyIndex < rowAnchorGeometry.occurrences(target.pasukNumber).size)
            }
            callbacks?.onScrollAnchor(perekId, anchor, scrollProbe.readingEndVisible(), ReaderAnchorChange.LANDING)
            verifiedLandingActive = false
            row?.let { flashLandedRow(it, target.pasukNumber, LANDING_HIGHLIGHT_COLOR, LANDING_HIGHLIGHT_MS) }
        }

        private fun scheduleVerification(action: () -> Unit) {
            // The reference re-verifies on a 50 ms settling cadence rather than
            // every vsync: asynchronous HTML/layout publication gets real time
            // to settle while the loop still owns corrective scrolling.
            rowsColumn.postDelayed({ action() }, LANDING_VERIFICATION_DELAY_MS)
        }

        private val visibleTikkunFlow: TikkunFlowView? get() = tikkunView?.takeIf { it.isVisible }
        private val landingLayoutOwner: View get() = visibleTikkunFlow ?: rowsColumn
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

        /** Maximum main-thread time one incremental row-construction batch may consume. */
        private const val ROW_RENDER_BATCH_BUDGET_NANOS = 4_000_000L

        /** Blank clearance keeping the final reading row above the floating bottom bar. */
        private const val FOOTER_CLEARANCE_DP = 96f

        /** Preferred inset below the viewport top for a deep-linked pasuk landing. */
        private const val LANDING_TOP_INSET_DP = 48f
    }
}
