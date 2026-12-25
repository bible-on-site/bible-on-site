package com.tanah.daily929.dev.reader.ui.perushim

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot
import com.tanah.daily929.dev.reader.ui.dp
import com.tanah.daily929.dev.reader.ui.dpFloat
import kotlin.math.abs
import kotlin.math.min

/** Restorable interaction state of the commentary sheet: open flag, query, and list scroll. */
data class PerushimSheetInteraction(
    /** Whether the sheet was open. */
    val open: Boolean,
    /** The search query text. */
    val query: String,
    /** The perush list vertical scroll position. */
    val listScrollY: Int,
)

/**
 * Bottom sheet window of the reader's commentary picker. Owns panel geometry,
 * open/close animation, and drag-to-dismiss/expand on the handle; the content
 * region lives in [PerushimSheetContent] so query and scroll position survive
 * while the window hides beneath the focused-pasuk overlay.
 */
class PerushimSheetView(
    context: Context,
) : FrameLayout(context) {
    /** Outward actions wired by the reader surface. */
    interface Callbacks {
        /** Checkbox row toggled. */
        fun onTogglePerush(perushId: Int)

        /** Download affordance navigates to preferences and starts the pack flow. */
        fun onDownloadPerushim()

        /** Support diagnostics export requested. */
        fun onExportPerushimLogs()

        /** Sheet open state changed. */
        fun onOpenChanged(open: Boolean)
    }

    /** Surface-wired actions. */
    var callbacks: Callbacks? = null

    /** Whether the sheet is currently open. */
    var isOpen: Boolean = false
        private set

    private val content = PerushimSheetContent(
        context = context,
        onTogglePerush = { id -> callbacks?.onTogglePerush(id) },
        onDownload = { callbacks?.onDownloadPerushim() },
        onExport = { callbacks?.onExportPerushimLogs() },
    )
    private val drag = DragController()
    private var snapshot = PerushimReaderSnapshot()
    private var limit = 1

    internal var panelHeight = 0
        private set
    internal var expandedHeight = 0
        private set

    init {
        id = R.id.PerushimContentViewport
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        visibility = View.GONE
        background = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadii = floatArrayOf(
                dpFloat(SHEET_CORNER_DP), dpFloat(SHEET_CORNER_DP),
                dpFloat(SHEET_CORNER_DP), dpFloat(SHEET_CORNER_DP),
                0f, 0f, 0f, 0f,
            )
            setStroke(dp(STROKE_WIDTH_DP), SHEET_STROKE_INK)
        }
        content.view.findViewById<View>(R.id.PerushimDragHandle)
            ?.setOnTouchListener { handle, event -> drag.handlePan(handle, event) }
        addView(content.view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    /** Binds the latest controller snapshot and durable cap, rebuilding rows only from current state. */
    fun bind(nextSnapshot: PerushimReaderSnapshot, inlineLimit: Int) {
        snapshot = nextSnapshot
        limit = inlineLimit
        content.render(snapshot, limit)
    }

    /** Toggles the sheet using the reference 33%+90 default height capped by [maxExpandedHeightPx]. */
    fun toggle(hostHeightPx: Int, maxExpandedHeightPx: Int) {
        setOpen(!isOpen)
        drag.expanded = false
        updateHeights(hostHeightPx, maxExpandedHeightPx)
        animate().cancel()
        if (isOpen) {
            layoutParams.height = panelHeight
            translationY = panelHeight.toFloat()
            visibility = View.VISIBLE
            animate().translationY(0f).setDuration(OPEN_ANIMATION_MS).start()
        } else {
            content.hideKeyboard()
            animate().translationY(panelHeight.toFloat()).setDuration(CLOSE_ANIMATION_MS).withEndAction {
                if (!isOpen) visibility = View.GONE
            }.start()
        }
    }

    /** Closes immediately, preserving query/list state beneath focus or fullscreen. */
    fun closeImmediate() {
        if (!isOpen) return
        setOpen(false)
        drag.expanded = false
        animate().cancel()
        visibility = View.GONE
        translationY = 0f
    }

    /** Refits an open sheet after reader rotation or chrome visibility changes. */
    fun resize(hostHeightPx: Int, maxExpandedHeightPx: Int) {
        if (!isOpen) return
        updateHeights(hostHeightPx, maxExpandedHeightPx)
        layoutParams.height = if (drag.expanded) {
            expandedHeight
        } else {
            layoutParams.height.coerceIn(panelHeight, expandedHeight)
        }
        requestLayout()
    }

    /** Current interaction-restoration triple: open, query, list scroll. */
    fun captureInteraction(): PerushimSheetInteraction = PerushimSheetInteraction(
        open = isOpen,
        query = content.captureQuery(),
        listScrollY = content.captureListScrollY(),
    )

    /** Restores open/query/scroll presentation after configuration restoration. */
    fun restoreInteraction(state: PerushimSheetInteraction, hostHeightPx: Int, maxExpandedHeightPx: Int) {
        if (state.open) {
            updateHeights(hostHeightPx, maxExpandedHeightPx)
            setOpen(true)
            layoutParams.height = panelHeight
            translationY = 0f
            visibility = View.VISIBLE
        }
        content.restoreQuery(state.query)
        content.restoreListScrollY(state.listScrollY)
    }

    internal fun setOpen(open: Boolean) {
        if (isOpen == open) return
        isOpen = open
        callbacks?.onOpenChanged(open)
    }

    internal fun hideKeyboard() = content.hideKeyboard()

    private fun updateHeights(hostHeightPx: Int, maxExpandedHeightPx: Int) {
        expandedHeight = maxExpandedHeightPx.coerceAtLeast(dp(MIN_EXPANDED_HEIGHT_DP))
        panelHeight = min(expandedHeight, (hostHeightPx * PANEL_HEIGHT_FRACTION).toInt() + dp(PANEL_HEIGHT_EXTRA_DP))
    }

    /**
     * Drag-to-dismiss/expand mathematics of the sheet handle. Downward drags
     * translate the panel toward dismissal; upward drags grow it toward the
     * expanded height, with velocity deciding borderline releases exactly like
     * the reference sheet pan.
     */
    inner class DragController {
        /** Whether the sheet is stretched to its expanded height. */
        var expanded = false

        private var panStartY = 0f
        private var panStartTranslation = 0f
        private var panStartHeight = 0
        private var panStartTime = 0L

        /** Handle touch entry — always consumed so the carousel never steals the pan. */
        fun handlePan(handle: View, event: MotionEvent): Boolean {
            val tap = event.actionMasked == MotionEvent.ACTION_UP && isTap(event)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> beginPan(event)
                MotionEvent.ACTION_MOVE -> movePan(event)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (tap) {
                    handle.performClick()
                    toggleExpansion()
                } else {
                    endPan(event)
                }
            }
            return true
        }

        /** A short stationary contact is an accessibility tap rather than a zero-length pan. */
        private fun isTap(event: MotionEvent): Boolean {
            val elapsed = event.eventTime - panStartTime
            val slop = ViewConfiguration.get(context).scaledTouchSlop
            return abs(event.rawY - panStartY) <= slop && elapsed <= ViewConfiguration.getTapTimeout()
        }

        /** Tapping the handle alternates the default and expanded heights — the pan's click contract. */
        private fun toggleExpansion() {
            if (!isOpen) {
                return
            }
            expanded = !expanded
            animateHeight(if (expanded) expandedHeight else panelHeight)
        }

        private fun beginPan(event: MotionEvent) {
            panStartY = event.rawY
            panStartTranslation = translationY
            panStartHeight = layoutParams.height
            panStartTime = event.eventTime
            animate().cancel()
        }

        private fun movePan(event: MotionEvent) {
            val dy = event.rawY - panStartY
            if (dy > 0 && !expanded) {
                translationY = (panStartTranslation + dy).coerceAtLeast(0f)
            } else {
                val nextHeight = (panStartHeight - dy.toInt()).coerceIn(panelHeight, expandedHeight)
                layoutParams.height = nextHeight
                translationY = 0f
                requestLayout()
            }
        }

        private fun endPan(event: MotionEvent) {
            val dy = event.rawY - panStartY
            val elapsed = (event.eventTime - panStartTime).coerceAtLeast(1)
            val velocity = dy / elapsed * MILLIS_PER_SECOND
            if (dy > 0) {
                endDownwardPan(velocity)
            } else {
                endUpwardPan(velocity)
            }
        }

        private fun endDownwardPan(velocity: Float) {
            if (!expanded) {
                if (translationY > panelHeight * DISMISS_THRESHOLD || velocity > DISMISS_VELOCITY_PX_PER_SECOND) {
                    dismissFromPan()
                } else {
                    animate().translationY(0f).setDuration(PAN_ANIMATION_MS).start()
                }
                return
            }
            val collapseThreshold = (expandedHeight - panelHeight) * DISMISS_THRESHOLD
            val heightDecrease = panStartHeight - layoutParams.height
            if (heightDecrease > collapseThreshold || velocity > DISMISS_VELOCITY_PX_PER_SECOND) {
                expanded = false
                animateHeight(panelHeight)
            } else {
                animateHeight(expandedHeight)
            }
        }

        private fun endUpwardPan(velocity: Float) {
            val expandThreshold = (expandedHeight - panelHeight) * EXPAND_THRESHOLD
            val heightIncrease = layoutParams.height - panelHeight
            val shouldExpand = heightIncrease > expandThreshold || velocity < -DISMISS_VELOCITY_PX_PER_SECOND
            if (shouldExpand) {
                expanded = true
                animateHeight(expandedHeight)
            } else if (expanded) {
                animateHeight(expandedHeight)
            } else {
                expanded = false
                animateHeight(panelHeight)
            }
        }

        private fun dismissFromPan() {
            hideKeyboard()
            expanded = false
            animate().translationY(panelHeight.toFloat()).setDuration(PAN_ANIMATION_MS).withEndAction {
                visibility = View.GONE
                translationY = 0f
            }.start()
            setOpen(false)
        }

        private fun animateHeight(target: Int) {
            val start = layoutParams.height
            ValueAnimator.ofInt(start, target).apply {
                duration = PAN_ANIMATION_MS
                addUpdateListener { animation ->
                    layoutParams.height = animation.animatedValue as Int
                    requestLayout()
                }
            }.start()
        }
    }

    private companion object {
        private const val SHEET_CORNER_DP = 16f
        private const val STROKE_WIDTH_DP = 1f
        private const val PANEL_HEIGHT_FRACTION = 0.33f
        private const val PANEL_HEIGHT_EXTRA_DP = 90f
        private const val MIN_EXPANDED_HEIGHT_DP = 240f
        private const val OPEN_ANIMATION_MS = 250L
        private const val CLOSE_ANIMATION_MS = 250L
        private const val PAN_ANIMATION_MS = 200L
        private const val DISMISS_THRESHOLD = 0.3f
        private const val EXPAND_THRESHOLD = 0.3f
        private const val DISMISS_VELOCITY_PX_PER_SECOND = 800f
        private const val MILLIS_PER_SECOND = 1000f
        private const val SHEET_STROKE_INK = 0xFFE0E0E0.toInt()
    }
}
