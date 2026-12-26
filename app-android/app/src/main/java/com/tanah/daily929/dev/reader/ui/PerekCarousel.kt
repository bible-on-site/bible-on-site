package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.provider.Settings
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.OverScroller
import com.tanah.daily929.dev.links.AppLink.LAST_PEREK_ID
import kotlin.math.abs

/**
 * The 929-perek horizontal pager — a custom ViewGroup because the shell
 * carries no androidx dependency. Hebrew reading flow: a leftward swipe
 * advances, so the next perek waits at the RTL start edge and moves into view
 * leftward (spec §1). At most three pages
 * are realized — current plus the two adjacents — and page content loads
 * lazily through the controller, so swiping never waits on SQLite.
 *
 * Mechanics: continuous drag tracking with touch slop, fling/settle through
 * [OverScroller], snap decisions by drag distance and velocity. A mid-flight
 * settle can be re-dragged immediately — the carousel never blocks the next
 * swipe. Page realization lives in the inner [PageRealizer] so each level
 * carries one responsibility.
 */
class PerekCarousel(
    context: Context,
) : ViewGroup(context) {

    /** Creates or rebinds the page content for a 1-based perek position. */
    interface PageAdapter {
        /** Binds [recycled] (or a fresh page when null) to [perekId]; returns the page view. */
        fun bindPage(perekId: Int, recycled: View?): View

        /** Called when the displayed position commits to [perekId]. */
        fun onPositionCommitted(perekId: Int)
    }

    /** The content adapter — wired once by the reader surface. */
    var adapter: PageAdapter? = null

    internal var reducedMotionProvider: () -> Boolean = {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    internal var keyboardTurnsAllowed: () -> Boolean = { true }

    init {
        isFocusable = true
        isFocusableInTouchMode = true
    }

    /** The current 1-based perek position. */
    var position: Int = 0
        private set

    /** The page realization collaborator. */
    private val realizer = PageRealizer()

    /** The settle animation collaborator. */
    private val settler = Settler()

    private val scroller = OverScroller(context)
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val minimumFlingVelocity = ViewConfiguration.get(context).scaledMinimumFlingVelocity
    private var velocityTracker: VelocityTracker? = null

    private var dragging = false
    private var lastRawX = 0f
    private var downRawX = 0f
    private var downRawY = 0f

    /** Continuous pixel offset — positive when moving toward the next (leftward) perek. */
    private var offsetX = 0f

    /** Snaps the carousel to [perekId] without animation — the post-load positioning. */
    fun snapTo(perekId: Int) {
        scroller.forceFinished(true)
        settler.reset()
        offsetX = 0f
        position = perekId
        realizer.rebuildPages()
        requestLayout()
    }

    /** The realized child bound to [perekId], or null. */
    fun pageAt(perekId: Int): View? = realizer.pageAt(perekId)

    /** The realized current page. */
    fun currentPage(): View? = realizer.pageAt(position)

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        for (i in 0 until childCount) {
            getChildAt(i).measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
        }
        setMeasuredDimension(width, height)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        layoutPages()
    }

    private fun layoutPages() {
        val width = width
        val height = height
        if (width == 0) {
            return
        }
        // Positive offsetX moves content leftward. The next perek starts at
        // the RTL start edge so a leftward finger drag brings it into view.
        for (i in 0 until childCount) {
            val child = getChildAt(i)
            val perekId = child.tag as? Int ?: continue
            val left = PerekCarouselGeometry.pageLeft(position, perekId, width, offsetX)
            child.layout(left, 0, left + width, height)
            // Only the displayed carousel page belongs in the accessibility tree.
            child.importantForAccessibility =
                if (perekId == position && offsetX == 0f) {
                    IMPORTANT_FOR_ACCESSIBILITY_AUTO
                } else {
                    IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                }
        }
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                requestFocus()
                downRawX = event.rawX
                downRawY = event.rawY
                lastRawX = event.rawX
                // A mid-flight settle never blocks the next swipe — the drag retakes control.
                if (!scroller.isFinished) {
                    scroller.forceFinished(true)
                    settler.interrupt()
                    dragging = true
                }
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = event.rawX - downRawX
                val dy = event.rawY - downRawY
                if (!dragging && abs(dx) > touchSlop && abs(dx) > abs(dy) * HORIZONTAL_DRAG_DOMINANCE) {
                    dragging = true
                    lastRawX = event.rawX
                }
            }
        }
        return dragging
    }

    override fun onTouchEvent(event: MotionEvent): Boolean = when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            downRawX = event.rawX
            downRawY = event.rawY
            lastRawX = event.rawX
            velocityTracker = VelocityTracker.obtain()
            velocityTracker?.addMovement(event)
            true
        }
        MotionEvent.ACTION_MOVE -> {
            velocityTracker?.addMovement(event)
            if (!dragging) {
                val dx = event.rawX - downRawX
                val dy = event.rawY - downRawY
                if (abs(dx) > touchSlop && abs(dx) > abs(dy) * HORIZONTAL_DRAG_DOMINANCE) {
                    dragging = true
                    lastRawX = event.rawX
                }
            }
            if (dragging) {
                // Hebrew flow: finger moving left (negative dx) advances — positive offset.
                val delta = lastRawX - event.rawX
                lastRawX = event.rawX
                offsetX += delta
                clampEdges()
                layoutPages()
            }
            true
        }
        MotionEvent.ACTION_UP -> {
            if (dragging) {
                dragging = false
                velocityTracker?.computeCurrentVelocity(VELOCITY_UNITS_PER_SECOND)
                val velocity = velocityTracker?.xVelocity ?: 0f
                settler.settle(velocity)
            }
            velocityTracker?.recycle()
            velocityTracker = null
            true
        }
        MotionEvent.ACTION_CANCEL -> {
            dragging = false
            velocityTracker?.recycle()
            velocityTracker = null
            settler.cancelSettle()
            true
        }
        else -> super.onTouchEvent(event)
    }

    /** Handles reader page-turn keys forwarded by the shell before view focus navigation. */
    internal fun handlePageTurnKey(event: KeyEvent): Boolean {
        val delta = PerekCarouselGeometry.keyboardDelta(event.keyCode)
        if (delta == 0 || !keyboardTurnsAllowed() || position == 0) {
            return false
        }
        if (PerekCarouselGeometry.startsKeyboardTurn(event.action, event.repeatCount, dragging)) {
            settler.turnPage(delta)
        }
        return true
    }

    /** Edge resistance — the corpus ends never drag past their boundary. */
    private fun clampEdges() {
        if (position <= 1 && offsetX < 0) {
            offsetX /= EDGE_DRAG_RESISTANCE_DIVISOR
        }
        if (position >= LAST_PEREK_ID && offsetX > 0) {
            offsetX /= EDGE_DRAG_RESISTANCE_DIVISOR
        }
    }

    override fun computeScroll() {
        settler.computeScroll()
    }

    /** Page realization — binding, recycling, and identity lookup by tag. */
    inner class PageRealizer {
        /** Rebuilds all three slots around the current position from scratch. */
        fun rebuildPages() {
            removeAllViews()
            for (perekId in listOf(position - 1, position, position + 1)) {
                if (perekId in 1..LAST_PEREK_ID) {
                    val page = adapter?.bindPage(perekId, null) ?: continue
                    page.tag = perekId
                    addView(page)
                }
            }
        }

        /** Rebinds after a committed swipe — pages matched by tag keep identity and scroll state. */
        fun rebindAfterCommit() {
            val pages = adapter ?: return
            val existing = mutableMapOf<Int, View>()
            for (i in 0 until childCount) {
                val child = getChildAt(i)
                (child.tag as? Int)?.let { existing[it] = child }
            }
            removeAllViews()
            val wanted = listOf(position - 1, position, position + 1).filter { it in 1..LAST_PEREK_ID }
            // First pass: positions still realized keep their view untouched —
            // the visible page never loses its scroll position mid-swipe-chain.
            val kept = mutableMapOf<Int, View>()
            for (perekId in wanted) {
                existing.remove(perekId)?.let { kept[perekId] = it }
            }
            // Second pass: whatever is left becomes the recycle pool for missing positions.
            val pool = ArrayDeque(existing.values)
            for (perekId in wanted) {
                val page = kept[perekId] ?: pages.bindPage(perekId, pool.removeFirstOrNull())
                page.tag = perekId
                addView(page)
            }
            offsetX = 0f
            requestLayout()
        }

        /** The realized child bound to [perekId], or null. */
        fun pageAt(perekId: Int): View? {
            for (i in 0 until childCount) {
                val child = getChildAt(i)
                if (child.tag as? Int == perekId) {
                    return child
                }
            }
            return null
        }
    }

    /** The fling/settle animator — snap decisions and the scroll-driven commit. */
    inner class Settler {
        private var settling = false
        private var pendingTarget = 0
        private var scrollStartOffset = 0f
        private var scrollInProgress = false

        /** Drops all animation state — the programmatic snap entry. */
        fun reset() {
            settling = false
            scrollInProgress = false
            pendingTarget = 0
        }

        /** Cancels any in-flight settle without committing — the drag retakes
         * control mid-flight exactly where the pages are; no position jump. */
        fun interrupt() {
            settling = false
            scrollInProgress = false
            pendingTarget = 0
            scrollStartOffset = offsetX
        }

        /** Returns to the committed position without delivering a page change. */
        fun cancelSettle() {
            val target = PerekCarouselGeometry.settleTarget(position, 0, cancelled = true)
            animateTo(target, -offsetX)
        }

        /** Starts an adjacent keyboard turn when no other turn is settling. */
        fun turnPage(delta: Int) {
            val target = PerekCarouselGeometry.turnTarget(position, delta)
            if (!settling && target != position) {
                animateTo(target, (target - position) * width - offsetX)
            }
        }

        /** The release decision — fling direction first, then the quarter-width threshold. */
        fun settle(velocityX: Float) {
            val width = width
            if (width == 0) {
                return
            }
            val target = PerekCarouselGeometry.settleTarget(
                position, targetForRelease(width, velocityX), cancelled = false,
            )
            animateTo(target, (target - position) * width - offsetX)
        }

        private fun targetForRelease(width: Int, velocityX: Float): Int {
            // Hebrew flow velocity sign: finger flinging left (negative velocity) advances.
            val advancingVelocity = -velocityX
            return when {
                advancingVelocity > minimumFlingVelocity && offsetX > 0 && position < LAST_PEREK_ID -> 1
                advancingVelocity < -minimumFlingVelocity && offsetX < 0 && position > 1 -> -1
                offsetX > width / SETTLE_DISTANCE_WIDTH_DIVISOR && position < LAST_PEREK_ID -> 1
                offsetX < -width / SETTLE_DISTANCE_WIDTH_DIVISOR && position > 1 -> -1
                else -> 0
            }
        }

        /** The scroller frame — advances the offset and finishes at rest. */
        fun computeScroll() {
            if (scroller.computeScrollOffset()) {
                scrollInProgress = true
                offsetX = scrollStartOffset + scroller.currX
                layoutPages()
                postInvalidateOnAnimation()
            } else if (settling) {
                finishSettle()
            }
        }

        private fun animateTo(targetPosition: Int, remainingX: Float) {
            settling = true
            pendingTarget = targetPosition
            scrollStartOffset = offsetX
            scrollInProgress = false
            val duration = PerekCarouselGeometry.settleDurationMillis(reducedMotionProvider())
            if (duration == 0) {
                scroller.forceFinished(true)
                offsetX = 0f
                finishSettle()
                return
            }
            scroller.startScroll(0, 0, remainingX.toInt(), 0, duration)
            postInvalidateOnAnimation()
        }

        private fun finishSettle() {
            val wasTarget = pendingTarget
            settling = false
            scrollInProgress = false
            pendingTarget = 0
            if (wasTarget != 0 && wasTarget != position) {
                position = wasTarget
                realizer.rebindAfterCommit()
                adapter?.onPositionCommitted(position)
            } else {
                offsetX = 0f
                layoutPages()
            }
        }
    }

    /** Carousel constants. */
    companion object {
        /** Horizontal dominance ratio distinguishing a perek swipe from vertical scripture scrolling. */
        private const val HORIZONTAL_DRAG_DOMINANCE = 1.5f

        /** Velocity-tracker units converting the fling to pixels per second. */
        private const val VELOCITY_UNITS_PER_SECOND = 1000

        /** Resistive divisor applied to drag attempts beyond the corpus edges. */
        private const val EDGE_DRAG_RESISTANCE_DIVISOR = 3f

        /** Page-width divisor of the release distance that commits a perek change. */
        private const val SETTLE_DISTANCE_WIDTH_DIVISOR = 4
    }
}
