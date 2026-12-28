package com.tanah.daily929.dev.shell

/** Material width classes used by the shell's adaptive-layout decisions. */
internal enum class ShellWindowWidthClass {
    /** Phone-width and narrow split-screen windows. */
    COMPACT,

    /** Small tablets, large-phone landscape, and folded cover-width windows. */
    MEDIUM,

    /** Expanded tablets, desktop-width windows, and unfolded foldables. */
    EXPANDED,
}

/** Physical orientation of a fold or hinge inside the window. */
internal enum class ShellHingeOrientation {
    /** A vertical hinge separates left and right display areas. */
    VERTICAL,

    /** A horizontal hinge separates upper and lower display areas. */
    HORIZONTAL,
}

/** Hinge geometry in density-independent window coordinates. */
internal data class ShellHingeMetrics(
    /** Physical left edge of the hinge. */
    val leftDp: Float,

    /** Physical top edge of the hinge. */
    val topDp: Float,

    /** Physical right edge of the hinge. */
    val rightDp: Float,

    /** Physical bottom edge of the hinge. */
    val bottomDp: Float,

    /** Whether the hinge runs vertically or horizontally. */
    val orientation: ShellHingeOrientation,

    /** Whether the hinge currently separates the window into two physical areas. */
    val separating: Boolean,

    /** Whether the hinge occludes the content beneath it. */
    val occluding: Boolean,
) {
    /** Width of the hinge lane that content must avoid. */
    val widthDp: Float get() = (rightDp - leftDp).coerceAtLeast(0f)

    /** Height of the hinge lane that content must avoid. */
    val heightDp: Float get() = (bottomDp - topDp).coerceAtLeast(0f)
}

/** Window geometry and fold posture consumed by the pure adaptive policy. */
internal data class ShellWindowMetrics(
    /** Usable window width in density-independent pixels. */
    val widthDp: Float,

    /** Usable window height in density-independent pixels. */
    val heightDp: Float,

    /** Material width class reported by the platform window-size classifier. */
    val widthClass: ShellWindowWidthClass,

    /** The active hinge, when the device exposes one in this window. */
    val hinge: ShellHingeMetrics? = null,

    /** Platform text magnification relative to the reference one-to-one scale. */
    val fontScale: Float = 1f,
)

internal val ShellWindowMetrics.hasObstructingHinge: Boolean
    get() = hinge?.let { it.separating || it.occluding } == true

/** Reader pane arrangements selected from window size and fold posture. */
internal enum class ReaderPaneArrangement {
    /** One compact reading column. */
    SINGLE,

    /** Scripture on the physical right and companion study content on the physical left. */
    VERTICAL_SPREAD,

    /** Scripture above a horizontal tabletop hinge and companion content below it. */
    HORIZONTAL_SPLIT,
}

/** Concrete reader pane layout weights and the lane kept clear for a hinge or gutter. */
internal data class ReaderAdaptiveLayout(
    /** Which arrangement the reader uses. */
    val arrangement: ReaderPaneArrangement,

    /** Scripture pane weight inside the space outside [gapDp]. */
    val primaryWeight: Float,

    /** Companion pane weight inside the space outside [gapDp]. */
    val secondaryWeight: Float,

    /** Hinge or visual gutter lane in density-independent pixels. */
    val gapDp: Float,
    val singlePaneInsets: ReaderPaneInsets = ReaderPaneInsets(),
)

internal data class ReaderPaneInsets(
    val leftDp: Float = 0f,
    val topDp: Float = 0f,
    val rightDp: Float = 0f,
    val bottomDp: Float = 0f,
)

/** Pure adaptive-layout policy shared by Compose surfaces and host tests. */
internal object ShellAdaptive {
    /** Material medium width breakpoint. */
    const val MEDIUM_WIDTH_BREAKPOINT_DP = 600f

    /** Material expanded width breakpoint. */
    const val EXPANDED_WIDTH_BREAKPOINT_DP = 840f

    /** Resolves a width to the shell's internal width-class contract. */
    fun widthClass(widthDp: Float): ShellWindowWidthClass = when {
        widthDp < MEDIUM_WIDTH_BREAKPOINT_DP -> ShellWindowWidthClass.COMPACT
        widthDp < EXPANDED_WIDTH_BREAKPOINT_DP -> ShellWindowWidthClass.MEDIUM
        else -> ShellWindowWidthClass.EXPANDED
    }

    /** Width of the shell's persistent adaptive navigation rail. */
    const val NAVIGATION_RAIL_WIDTH_DP = 80f

    /** Medium and expanded windows use a rail when no obstructing hinge owns the window geometry. */
    fun navigationRailVisible(window: ShellWindowMetrics): Boolean =
        window.widthClass != ShellWindowWidthClass.COMPACT &&
            window.heightDp >= MIN_RAIL_HEIGHT_DP &&
            !window.hasObstructingHinge

    /**
     * Converts full-window metrics into the content coordinate space beside the
     * persistent rail. The shell is pinned RTL and the rail is the first row
     * child, so it occupies the physical right edge: the content origin does
     * not move, but its usable width excludes the rail lane.
     */
    fun windowInsideNavigationRail(window: ShellWindowMetrics, contentWidthDp: Float): ShellWindowMetrics =
        if (contentWidthDp < window.widthDp) {
            windowInsideInsets(
                window = window,
                leftDp = 0f,
                topDp = 0f,
                rightDp = window.widthDp - contentWidthDp,
                bottomDp = 0f,
            )
        } else {
            window
        }

    /** Home content stays readable instead of stretching edge to edge on large windows. */
    fun homeContentMaxWidthDp(window: ShellWindowMetrics): Float = when (window.widthClass) {
        ShellWindowWidthClass.COMPACT -> COMPACT_CONTENT_MAX_WIDTH_DP
        ShellWindowWidthClass.MEDIUM -> MEDIUM_HOME_MAX_WIDTH_DP
        ShellWindowWidthClass.EXPANDED -> EXPANDED_HOME_MAX_WIDTH_DP
    }

    /** The compact two-column contract grows into three or four columns only with useful unobstructed width. */
    fun homeGridColumns(window: ShellWindowMetrics): Int {
        val opaqueVerticalHinge = window.hinge?.let {
            it.separating && it.occluding && it.orientation == ShellHingeOrientation.VERTICAL
        } == true
        if (opaqueVerticalHinge) {
            return COMPACT_GRID_COLUMNS
        }
        return when (window.widthClass) {
            ShellWindowWidthClass.COMPACT -> COMPACT_GRID_COLUMNS
            ShellWindowWidthClass.MEDIUM -> MEDIUM_GRID_COLUMNS
            ShellWindowWidthClass.EXPANDED -> EXPANDED_GRID_COLUMNS
        }
    }

    /** Converts full-window metrics into the coordinate space inside safe-drawing insets. */
    fun windowInsideInsets(
        window: ShellWindowMetrics,
        leftDp: Float,
        topDp: Float,
        rightDp: Float,
        bottomDp: Float,
    ): ShellWindowMetrics {
        val contentWidthDp = (window.widthDp - leftDp - rightDp).coerceAtLeast(0f)
        return window.copy(
            widthDp = contentWidthDp,
            heightDp = (window.heightDp - topDp - bottomDp).coerceAtLeast(0f),
            widthClass = widthClass(contentWidthDp),
            hinge = window.hinge?.copy(
                leftDp = window.hinge.leftDp - leftDp,
                topDp = window.hinge.topDp - topDp,
                rightDp = window.hinge.rightDp - leftDp,
                bottomDp = window.hinge.bottomDp - topDp,
            ),
        )
    }

    /** Scaffold prose and resolution content caps at the reader's readable column width. */
    fun scaffoldContentMaxWidthDp(window: ShellWindowMetrics): Float = when (window.widthClass) {
        ShellWindowWidthClass.COMPACT -> COMPACT_CONTENT_MAX_WIDTH_DP
        ShellWindowWidthClass.MEDIUM -> MEDIUM_SCAFFOLD_MAX_WIDTH_DP
        ShellWindowWidthClass.EXPANDED -> EXPANDED_SCAFFOLD_MAX_WIDTH_DP
    }

    private const val MIN_RAIL_HEIGHT_DP = 480f
    private const val COMPACT_CONTENT_MAX_WIDTH_DP = 620f
    private const val MEDIUM_HOME_MAX_WIDTH_DP = 820f
    private const val EXPANDED_HOME_MAX_WIDTH_DP = 1180f
    private const val MEDIUM_SCAFFOLD_MAX_WIDTH_DP = 760f
    private const val EXPANDED_SCAFFOLD_MAX_WIDTH_DP = 920f
    private const val COMPACT_GRID_COLUMNS = 2
    private const val MEDIUM_GRID_COLUMNS = 3
    private const val EXPANDED_GRID_COLUMNS = 4
}

/** Hinge-aware pane arrangement planner for the adaptive reader — pure arithmetic over hinge and window metrics. */
internal object ReaderAdaptivePlanner {
    /**
     * Selects the reader arrangement. A separating vertical hinge produces the
     * RTL book spread (scripture right, companion left); a separating
     * horizontal hinge produces a tabletop split; large unfolded windows use
     * the same two-pane study arrangement even when no hinge exists.
     */
    fun readerLayout(window: ShellWindowMetrics): ReaderAdaptiveLayout {
        val hinge = window.hinge
        val single = ReaderAdaptiveLayout(ReaderPaneArrangement.SINGLE, 1f, 0f, 0f)
        val hingeLayout = when {
            hinge?.separating == true && hinge.orientation == ShellHingeOrientation.VERTICAL ->
                verticalHingeLayout(window, hinge)
            hinge?.separating == true && hinge.orientation == ShellHingeOrientation.HORIZONTAL ->
                horizontalHingeLayout(window, hinge)
            else -> null
        }
        return when {
            hingeLayout != null -> hingeLayout
            window.hasObstructingHinge -> single.copy(singlePaneInsets = singlePaneHingeInsets(window))
            window.widthDp >= TWO_PANE_READER_WIDTH_DP * window.fontScale -> ReaderAdaptiveLayout(
                arrangement = ReaderPaneArrangement.VERTICAL_SPREAD,
                primaryWeight = 1f,
                secondaryWeight = 1f,
                gapDp = COMFORTABLE_PANE_GUTTER_DP,
            )
            else -> single
        }
    }

    /** Physical padding that confines an ordinary surface to the larger clear pane. */
    fun singlePaneHingeInsets(window: ShellWindowMetrics): ReaderPaneInsets {
        val hinge = window.hinge
        if (hinge == null || !window.hasObstructingHinge) return ReaderPaneInsets()
        return if (hinge.orientation == ShellHingeOrientation.VERTICAL) {
            val left = hinge.leftDp.coerceIn(0f, window.widthDp)
            val right = hinge.rightDp.coerceIn(left, window.widthDp)
            if (window.widthDp - right >= left) ReaderPaneInsets(leftDp = right)
            else ReaderPaneInsets(rightDp = window.widthDp - left)
        } else {
            val top = hinge.topDp.coerceIn(0f, window.heightDp)
            val bottom = hinge.bottomDp.coerceIn(top, window.heightDp)
            if (top >= window.heightDp - bottom) ReaderPaneInsets(bottomDp = window.heightDp - top)
            else ReaderPaneInsets(topDp = bottom)
        }
    }

    /** Reclassifies the clear pane as its own window, with no hinge inside it. */
    fun windowInsideHinge(window: ShellWindowMetrics): ShellWindowMetrics {
        if (!window.hasObstructingHinge) return window
        val insets = singlePaneHingeInsets(window)
        return ShellAdaptive.windowInsideInsets(window, insets.leftDp, insets.topDp, insets.rightDp, insets.bottomDp)
            .copy(hinge = null)
    }

    private const val MIN_READER_PANE_WIDTH_DP = 240f
    private const val MIN_READER_PANE_HEIGHT_DP = 160f
    private const val MIN_RAIL_HEIGHT_DP = 480f
    private const val COMPACT_CONTENT_MAX_WIDTH_DP = 620f
    private const val MEDIUM_HOME_MAX_WIDTH_DP = 820f
    private const val EXPANDED_HOME_MAX_WIDTH_DP = 1180f
    private const val MEDIUM_SCAFFOLD_MAX_WIDTH_DP = 760f
    private const val EXPANDED_SCAFFOLD_MAX_WIDTH_DP = 920f
    private const val COMPACT_GRID_COLUMNS = 2
    private const val MEDIUM_GRID_COLUMNS = 3
    private const val EXPANDED_GRID_COLUMNS = 4
    private const val COMFORTABLE_PANE_GUTTER_DP = 24f
    private const val TWO_PANE_READER_WIDTH_DP = 2 * MIN_READER_PANE_WIDTH_DP + COMFORTABLE_PANE_GUTTER_DP
}

private fun verticalHingeLayout(
    window: ShellWindowMetrics,
    hinge: ShellHingeMetrics,
): ReaderAdaptiveLayout? {
    val hingeLeft = hinge.leftDp.coerceIn(0f, window.widthDp)
    val hingeRight = hinge.rightDp.coerceIn(hingeLeft, window.widthDp)
    val scriptureWidth = window.widthDp - hingeRight
    val companionWidth = hingeLeft
    val minimumPaneWidth = MIN_READER_PANE_WIDTH_DP * window.fontScale
    if (scriptureWidth < minimumPaneWidth || companionWidth < minimumPaneWidth) {
        return null
    }
    return ReaderAdaptiveLayout(
        arrangement = ReaderPaneArrangement.VERTICAL_SPREAD,
        primaryWeight = scriptureWidth,
        secondaryWeight = companionWidth,
        gapDp = hingeRight - hingeLeft,
    )
}

private fun horizontalHingeLayout(
    window: ShellWindowMetrics,
    hinge: ShellHingeMetrics,
): ReaderAdaptiveLayout? {
    val hingeTop = hinge.topDp.coerceIn(0f, window.heightDp)
    val hingeBottom = hinge.bottomDp.coerceIn(hingeTop, window.heightDp)
    val scriptureHeight = hingeTop
    val companionHeight = window.heightDp - hingeBottom
    val minimumPaneHeight = MIN_READER_PANE_HEIGHT_DP * window.fontScale
    if (scriptureHeight < minimumPaneHeight || companionHeight < minimumPaneHeight) {
        return null
    }
    return ReaderAdaptiveLayout(
        arrangement = ReaderPaneArrangement.HORIZONTAL_SPLIT,
        primaryWeight = scriptureHeight,
        secondaryWeight = companionHeight,
        gapDp = hingeBottom - hingeTop,
    )
}

private const val MIN_READER_PANE_WIDTH_DP = 240f
private const val MIN_READER_PANE_HEIGHT_DP = 160f
