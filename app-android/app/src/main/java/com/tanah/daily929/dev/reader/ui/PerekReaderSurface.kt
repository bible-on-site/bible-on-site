package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible
import androidx.core.widget.TextViewCompat
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.analytics.PerekReaderAnalytics
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimPassages
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSurfaceController
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import io.github.doradsoft.flipbook.FlipBook
import io.github.doradsoft.flipbook.ReadingDirection
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

internal fun canStepPerek(range: IntRange, perekId: Int, delta: Int): Boolean =
    perekId in range && perekId + delta in range

/**
 * The complete perek reader surface — carousel plus the overlay chrome the
 * spec pins: the floating toolbar (title opens the perek picker, ⋮ opens the
 * reader menu), the floating bottom bar (perek navigation and reader modes, the
 * word-weighted progress hairline), the selection bar that replaces the
 * toolbar in selection mode, and the menu overlay itself. Chrome overlays the
 * viewport and auto-hides on scroll exactly like the reference floating
 * surfaces. Single-responsibility inner controllers carry the menu, the
 * selection chrome, and the navigation actions so no surface level outgrows
 * its cohesion budget.
 */
class PerekReaderSurface(
    context: Context,
    internal val controller: PerekReaderController,
    internal val preferences: AppPreferences,
    private val handler: Handler,
    private val background: ExecutorService,
    environments: Environments,
) : FrameLayout(context) {

    /** Services that the shell makes available together for each reader session. */
    class Environments(
        val perushim: AndroidPerushimEnvironment,
        val recitation: AndroidRecitationEnvironment,
        /** Unified search services — absent only in tests or before startup finishes wiring them. */
        val search: AndroidSearchEnvironment? = null,
    )

    /** Outward actions the shell wires. */
    interface Callbacks {
        /** The title button opens the cascading perek picker. */
        fun onOpenPicker()

        /** Today's-perek navigation target resolution. */
        fun todaysPerekId(): Int

        /** The sheet's download affordance opens preferences and starts the pack flow. */
        fun onOpenPerushimDownloadPreferences()

        /** An in-app commentary perek link navigates natively. */
        fun onOpenPerekLink(target: com.tanah.daily929.dev.links.AppLink.Target)

        /** A chapter-search result outside the inline pasuk/perush corpus navigates through the shell. */
        fun onOpenSearchResult(result: SearchResult)
    }

    /** The shell-wired outward actions. */
    var callbacks: Callbacks? = null

    /** Reports the visible reading position after user-driven or intentional reading movement. */
    internal var onPasukPositionChanged: ((perekId: Int, anchor: PasukViewportAnchor) -> Unit)? = null

    /** Selection-mode entry vibration; tests substitute observation while production vibrates best-effort. */
    internal var triggerSelectionHaptics: () -> Unit = { SelectionHaptics.trigger(context) }

    private val pasukLandingRequest = PasukLandingRequest()

    /** Whether an intentional scripture/commentary landing still waits for content settlement. */
    private val hasPendingLanding: Boolean get() = pasukLandingRequest.target != null

    private data class SegmentLanding(val perekId: Int, val pasuk: Int, val segments: IntRange)

    private var segmentLanding: SegmentLanding? = null

    /** A process-death focused-pasuk restoration target consumed by the first real payload render. */
    var pendingFocusedPasuk: Int? = null

    internal val carousel = FlipBook(context, pageRange = 1..LAST_PEREK_ID, direction = ReadingDirection.RIGHT_TO_LEFT)
    private val rowTextBackground = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "reader-row-text")
    }
    internal val readerInput = ReaderInput(this)
    internal val topChrome = LinearLayout(context)
    private val titleButton = alHeperekTextView(context, AlHeperekFace.Bold)
    private val menuButton = TextView(context).apply { typeface = Typeface.SANS_SERIF }
    internal val bottomBar = LinearLayout(context)
    private val previousPerekButton = ImageButton(context)
    private val nextPerekButton = ImageButton(context)
    private val readingTab = alHeperekTextView(context)
    internal var onOpenPreferences: (() -> Unit)? = null
    internal val progressTrack = FrameLayout(context)
    internal val progressFill = HairlineProgressBar(context)
    internal val menuOverlayFrame = FrameLayout(context)
    internal val selectionBarFrame = LinearLayout(context)
    internal val selectionCountLabel = alHeperekTextView(context)
    internal val recitation by lazy { RecitationSurfaceController(this, environments.recitation) }
    internal var chromeVisible = true
    internal var fullscreen = false
    private val chromeIdle = ReaderChromeIdle(this, handler)
    private var lastAnchorPasuk = 1
    private val resizeAnchor = ReaderPasukAnchor()
    private var contentEndReached = false
    private var darkPalette = ReaderTheme.isDark(context)
    private var released = false

    /** The reader visit's logical-screen reporter, begun before launch navigation and ended with the surface. */
    internal val analytics = PerekReaderAnalytics(
        post = { action -> handler.post(action) },
        perekSource = { perekId -> controller.perekSource(perekId).takeIf(String::isNotBlank) },
    )

    private val dockMode = DockModeController()
    internal val articleMode = ReaderArticleMode(context, { displayedPerekId }) { open ->
        carousel.visibility = if (open) View.INVISIBLE else View.VISIBLE
        progressTrack.visibility = if (open) View.INVISIBLE else View.VISIBLE
        perushimButton.isEnabled = !open
        dockMode.update(open)
        if (open) {
            chromeIdle.revealForInteraction()
            perushimChrome.focusedPasuk.close()
            perushimChrome.selector.close()
        }
    }

    /** The perek currently navigated — mirrors the controller for chrome refresh. */
    var displayedPerekId: Int = 0
        internal set(value) {
            if (field == value) {
                return
            }
            field = value
            analytics.onPerekDisplayed(value)
        }

    internal val menu = ReaderMenuController(this)
    internal val selectionChrome = SelectionChromeController(this)

    /** Reading/articles dock selection tint, kept outside the surface's behavioral function budget. */
    private inner class DockModeController {
        fun update(articlesOpen: Boolean) {
            readingTab.isSelected = !articlesOpen
            val highlight = ReaderTheme.primaryInk(ReaderTheme.isDark(context))
            readingTab.setBackgroundColor(if (articlesOpen) Color.TRANSPARENT else highlight)
            articleMode.button?.setBackgroundColor(if (articlesOpen) highlight else Color.TRANSPARENT)
            val selectedInk = if (ReaderTheme.isDark(context)) Color.BLACK else Color.WHITE
            readingTab.setTextColor(if (articlesOpen) Color.WHITE else selectedInk)
            articleMode.button?.setTextColor(if (articlesOpen) selectedInk else Color.WHITE)
        }
    }
    internal val navigation = ReaderNavigation()
    internal val pageRenderer = PageRenderer()
    internal val perushimFeature = PerushimReaderController(
        handler = handler,
        background = background,
        preferences = preferences,
        catalogService = environments.perushim.catalogService,
        notesService = environments.perushim.notesService,
    )
    internal val perushimChrome = PerushimSurfaceController(
        surface = this,
        feature = perushimFeature,
        notesService = environments.perushim.notesService,
        preferences = preferences,
        background = background,
        handler = handler,
    )
    internal val perushimButton = ImageButton(context)
    internal val exitFullscreenButton = ReaderExitFullscreenButton(context)
    private val themeController = ThemeController()

    /** The floating chapter-search overlay — created when the composition supplies search services. */
    internal val searchOverlay: ReaderSearchOverlay? = environments.search?.let { ReaderSearchOverlay(this, it) }

    internal val typography = ReaderTypographyObserver(preferences) {
        refreshPerushimPages()
        perushimChrome.focusedPasuk.displayInputsChanged()
        reanchorReadingPosition()
    }

    /** Controller events are one cohesive inbound adapter instead of surface-level behavior. */
    private val controllerListener = ControllerListener()

    init {
        // The Compose adapter owns the single migration-facing PerekReaderSurface
        // resource id so validation lanes and production never duplicate it.
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        setBackgroundColor(ReaderTheme.pageBackground(ReaderTheme.isDark(context)))
        ChromeBuilder().build()
        exitFullscreenButton.onExitRequested = { navigation.setFullscreen(false) }
        perushimChrome.callbacks = object : PerushimSurfaceController.Callbacks {
            override fun onOpenPerushimDownloadPreferences() {
                callbacks?.onOpenPerushimDownloadPreferences()
            }

            override fun onOpenPerekLink(target: com.tanah.daily929.dev.links.AppLink.Target) {
                callbacks?.onOpenPerekLink(target)
            }
        }
        controller.listener = controllerListener
        carousel.keyboardTurnsAllowed = { readerInput.pagerMayTurnWithKey }
        carousel.adapter = object : FlipBook.PageAdapter {
            override fun bindPage(position: Int, recycled: View?): View {
                val page = recycled as? PerekPageContentView ?: PerekPageContentView(context, rowTextBackground)
                page.callbacks = pageCallbacks
                page.onWheelOverflow = { delta ->
                    carousel.currentPage() === page && readerInput.overflow(delta)
                }
                page.scrollView.onEdgeDrag = {
                    if (carousel.currentPage() === page) chromeIdle.onReadingMovement()
                }
                if (page.perekId != position) {
                    page.bind(position)
                }
                pageRenderer.renderPageState(page, position)
                return page
            }

            override fun onPositionCommitted(position: Int) {
                // User navigation supersedes a still-settling link anchor; the
                // navigation model consumes that anchor in the same way.
                pageRenderer.clearLanding()
                displayedPerekId = position
                val recitationRefreshed = recitation.reset()
                controller.navigateTo(position)
                perushimChrome.loadPerek(position)
                handler.post {
                    if (!released && displayedPerekId == position) {
                        if (!recitationRefreshed) {
                            recitation.refresh()
                        }
                        navigation.refreshChrome()
                        (carousel.currentPage() as? PerekPageContentView)?.let { page ->
                            page.scrollProbe.publishScrollAnchor()
                        }
                    }
                }
                chromeIdle.reset()
            }
        }
        addView(carousel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(articleMode.view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT).apply {
            topMargin = dp(TOP_CHROME_HEIGHT_DP)
            bottomMargin = dp(BOTTOM_BAR_HEIGHT_DP)
        })
        addView(perushimChrome.sheetHost, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(progressTrack, LayoutParams(LayoutParams.MATCH_PARENT, dp(PROGRESS_TRACK_HEIGHT_DP)).apply {
            gravity = Gravity.TOP
            // Grid.Row=1 in the reference starts below the shared toolbar; the
            // overlay order alone must not hide the two hairlines beneath it.
            topMargin = dp(TOP_CHROME_HEIGHT_DP)
        })
        addView(bottomBar, LayoutParams(LayoutParams.MATCH_PARENT, dp(BOTTOM_BAR_HEIGHT_DP)).apply {
            gravity = Gravity.BOTTOM
        })
        addView(topChrome, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.TOP
        })
        addView(selectionBarFrame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.TOP
        })
        addView(
            perushimChrome.focusedPasuk.overlay,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT).apply {
                // The focused surface occupies the reference content row beneath the shared toolbar.
                topMargin = dp(TOP_CHROME_HEIGHT_DP)
            },
        )
        addView(menuOverlayFrame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(
            exitFullscreenButton,
            LayoutParams(dp(EXIT_FULLSCREEN_BUTTON_SIZE_DP), dp(EXIT_FULLSCREEN_BUTTON_SIZE_DP)).apply {
                gravity = Gravity.BOTTOM or Gravity.END
                setMarginEnd(dp(EXIT_FULLSCREEN_EDGE_MARGIN_DP))
                bottomMargin = dp(EXIT_FULLSCREEN_BOTTOM_MARGIN_DP)
            },
        )
        selectionBarFrame.visibility = View.GONE
        menuOverlayFrame.visibility = View.GONE
        themeController.applyPalette()
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration?) {
        super.onConfigurationChanged(newConfig)
        val dark = ReaderTheme.isDark(context)
        val paletteChanged = dark != darkPalette
        darkPalette = dark
        themeController.applyPalette()
        if (paletteChanged) {
            // Text spans and rendered rows cache foreground colors, so the same
            // invalidation path used by typography preferences repaints them.
            controllerListener.onDisplayInputsChanged()
        }
    }

    /** Applies the reader palette to every overlay-owned control as one cohesive chrome concern. */
    private inner class ThemeController {
        fun applyPalette() {
            val dark = ReaderTheme.isDark(context)
            setBackgroundColor(ReaderTheme.pageBackground(dark))
            val chrome = ReaderTheme.chromeBackground(dark)
            topChrome.setBackgroundColor(chrome)
            bottomBar.setBackgroundColor(chrome)
            dockMode.update(articleMode.open)
            selectionBarFrame.setBackgroundColor(ReaderTheme.selectionBackground(dark))
            progressFill.setFillColor(ReaderTheme.primaryInk(dark))
            perushimChrome.progressHairline.view.setFillColor(ReaderTheme.commentaryInk(dark))
            exitFullscreenButton.applyTheme(dark)
            findViewById<TextView>(R.id.FullScreenButton)?.contentDescription =
                if (fullscreen) "יציאה ממסך מלא" else "מסך מלא"
        }
    }

    // --- Navigation entry ----------------------------------------------------

    /**
     * Opens the reader at a scripture or exact search landing target. Null
     * [target] opens the perek itself; [segments] optionally carries the
     * process-restoration highlight of a scripture hit.
     */
    internal fun openLandingAt(
        perekId: Int,
        target: ReaderLandingTarget?,
        segments: IntRange? = null,
        userInitiated: Boolean = false,
    ) {
        if (perekId !in carousel.pageRange) return
        chromeIdle.reset()
        leaveTikkunForPerushLanding(target)
        pageRenderer.clearLanding()
        pasukLandingRequest.target = target
        val pasuk = target?.pasukNumber
        if (pasuk != null && segments != null) {
            segmentLanding = SegmentLanding(perekId, pasuk, segments)
        }
        openInternal(perekId, userInitiated)
    }

    /** Lands an exact target on the already displayed page after applying its required content mode. */
    internal fun openLandingOnCurrentPage(target: ReaderLandingTarget) {
        leaveTikkunForPerushLanding(target)
        pageRenderer.clearLanding()
        (carousel.currentPage() as? PerekPageContentView)?.let { page ->
            page.post { page.pasukLanding.scrollAfterLayout(target) }
        }
    }

    private fun leaveTikkunForPerushLanding(target: ReaderLandingTarget?) {
        if (target is ReaderLandingTarget.Perush && controller.modes.tikkunKorimEnabled) {
            // Inline commentary exists only in the pesukim rows; an exact perush
            // landing intentionally leaves the continuous tikkun flow.
            controller.modes.toggleTikkunKorim()
        }
    }

    private fun openInternal(perekId: Int, userInitiated: Boolean) {
        if (perekId !in carousel.pageRange) return
        if (perekId == displayedPerekId) {
            // Re-rendering is deliberate: the landing remains pending while the
            // chapter or commentary generation is still settling, then the real
            // payload path consumes it exactly once. A same-perek link therefore
            // cannot lose its anchor to a spinner frame.
            if (hasPendingLanding) {
                (carousel.currentPage() as? PerekPageContentView)?.let { page ->
                    pageRenderer.renderPageState(page, perekId)
                }
            }
            navigation.refreshChrome()
            return
        }
        displayedPerekId = perekId
        recitation.reset()
        controller.navigateTo(perekId, userInitiated = userInitiated)
        // Reset the commentary generation before the snap can render a memoized
        // payload. Otherwise a preloaded adjacent perek would momentarily consume
        // its landing against the previous perek's settled chapter snapshot.
        perushimChrome.loadPerek(perekId)
        carousel.snapTo(perekId)
        recitation.refresh()
        navigation.refreshChrome()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        val wasLaidOut = oldw > 0 && oldh > 0
        val hasViewport = w > 0 && h > 0
        if (wasLaidOut && hasViewport) {
            reanchorReadingPosition()
        }
    }

    /** Restores the durable canonical reading edge after a reflow that is not user movement. */
    private fun reanchorReadingPosition() {
        val anchor = resizeAnchor.forPerek(displayedPerekId).takeIf { !hasPendingLanding } ?: return
        (carousel.currentPage() as? PerekPageContentView)?.scrollToPasukAfterLayout(
            pasukNum = anchor.pasukNum,
            topInsetPx = topReadingInsetPx,
            anchorFractionMilli = anchor.intraPasukFractionMilli,
            anchorCopyIndex = anchor.copyIndex,
        )
    }

    /** The reading edge below whichever top selection/chrome surface currently occludes the viewport. */
    private val topReadingInsetPx: Int
        get() = when {
            topChrome.isVisible -> topChrome.height
            selectionBarFrame.isVisible -> selectionBarFrame.height
            else -> 0
        }

    /** True when a foreground reader surface consumes the Back press first. */
    fun backConsumed(): Boolean {
        return when {
            searchOverlay?.handleBack() == true -> true
            menuOverlayFrame.isVisible -> {
                menu.hideMenu()
                true
            }
            perushimChrome.focusedPasuk.close() -> true
            fullscreen -> {
                navigation.setFullscreen(false)
                true
            }
            perushimChrome.selector.close() -> true
            articleMode.open && articleMode.closeDetail() -> true
            articleMode.open -> {
                articleMode.show(false)
                true
            }
            controller.selectionActive || recitation.ownsBar -> {
                navigation.clearAllSelections()
                true
            }
            else -> false
        }
    }

    /**
     * Releases controller resources when the Compose owner permanently disposes
     * the surface. Reparenting during an adaptive-pane move is only a temporary
     * detach and must not retire the reader's in-flight or loaded state.
     */
    fun release() {
        if (released) {
            return
        }
        released = true
        analytics.end()
        chromeIdle.cancel()
        articleMode.view.disposeComposition()
        recitation.release()
        typography.release()
        searchOverlay?.close()
        perushimChrome.close()
        controller.close()
        carousel.forEachPage { _, page ->
            (page as? PerekPageContentView)?.cancelRowRender()
        }
        rowTextBackground.shutdown()
    }

    // --- Controller listener ---------------------------------------------------

    /** Inbound controller events, kept together away from the view's outward behavior. */
    private inner class ControllerListener : PerekReaderController.Listener {
        private var hadSelection = false

        override fun onLoadState(perekId: Int, state: PerekReaderController.LoadState) {
            if (released) return
            (carousel.pageAt(perekId) as? PerekPageContentView)?.let { page ->
                pageRenderer.renderPageState(page, perekId, state)
            }
            if (perekId == displayedPerekId) {
                recitation.refresh()
            }
        }

        override fun onDisplayInputsChanged() {
            if (released) return
            if (controller.modes.tikkunKorimEnabled) {
                recitation.reset()
            }
            recitation.refresh()
            perushimChrome.focusedPasuk.displayInputsChanged()
            refreshPerushimPages()
            reanchorReadingPosition()
        }

        override fun onSelectionChanged() {
            if (released) return
            // Clearing the last selected pasuk ends the session it anchored.
            val cleared = hadSelection && !controller.selectionActive
            hadSelection = controller.selectionActive
            if (controller.selectionActive) {
                recitation.leaveChapterSelection()
            } else if (cleared) {
                recitation.reset()
            }
            recitation.refresh()
            (carousel.currentPage() as? PerekPageContentView)?.applySelection(controller.selectedPasukNums)
        }
    }

    /** Re-renders realized carousel pages whose inline commentary derives from the shared feature snapshot. */
    internal fun refreshPerushimPages() {
        carousel.forEachPage { perekId, page ->
            if (page is PerekPageContentView) pageRenderer.renderPageState(page, perekId)
        }
    }

    // --- Page callbacks ---------------------------------------------------------

    internal val pageCallbacks = object : PerekPageContentView.Callbacks {
        override fun onPasukTap(pasuk: Pasuk) {
            if (controller.modes.tikkunKorimEnabled) {
                return
            }
            if (controller.selectionActive) {
                controller.toggleSelection(pasuk.pasukNum)
                return
            }
            chromeIdle.revealForInteraction()
            recitation.requests.playPasuk(pasuk)
        }

        override fun onPasukDoubleTap(pasuk: Pasuk) {
            chromeIdle.revealForInteraction()
            perushimChrome.focusedPasuk.open(pasuk)
        }

        override fun onPasukLongPress(pasuk: Pasuk) {
            if (!controller.modes.tikkunKorimEnabled) {
                val enteringSelection = !controller.selectionActive
                chromeIdle.revealForInteraction()
                controller.toggleSelection(pasuk.pasukNum)
                if (enteringSelection && controller.selectionActive) {
                    triggerSelectionHaptics()
                }
            }
        }

        override fun onTikkunTap() {
            controller.modes.toggleTikkunMarks()
        }

        override fun onRetry() {
            controller.loads.startLoad(displayedPerekId)
        }

        override fun topChromeObstructionPx(): Int = topReadingInsetPx

        override fun bottomChromeObstructionPx(): Int {
            val bottomChromeVisible = !fullscreen && bottomBar.isVisible
            return if (bottomChromeVisible) {
                dp(BOTTOM_BAR_HEIGHT_DP)
            } else {
                0
            }
        }

        override fun onScrollAnchor(
            perekId: Int,
            anchor: PasukViewportAnchor,
            contentEndVisible: Boolean,
            change: ReaderAnchorChange,
        ) {
            if (perekId != displayedPerekId) {
                return
            }
            val durableAnchor = resizeAnchor.forPerek(perekId)
            val position = pasukLandingRequest.positionToSave(anchor, change, durableAnchor)
            position?.let { onPasukPositionChanged?.invoke(perekId, it) }
            lastAnchorPasuk = anchor.pasukNum
            val intentional = change == ReaderAnchorChange.MOVEMENT ||
                (change == ReaderAnchorChange.LANDING && position != null)
            resizeAnchor.update(perekId, anchor, intentional)
            contentEndReached = contentEndVisible
            perushimChrome.progressHairline.scrollAnchor(anchor.pasukNum, contentEndVisible)
            navigation.refreshProgress()
            when (change) {
                ReaderAnchorChange.MOVEMENT -> chromeIdle.onReadingMovement()
                ReaderAnchorChange.LANDING -> chromeIdle.onReadingLanding()
                else -> Unit
            }
        }

        override fun onInlineContentSettled(perekId: Int) {
            if (perekId == displayedPerekId) {
                pageRenderer.consumePendingPasukLandingIfReady()
            }
        }
    }

    /** Chrome construction grouped away from the surface's runtime behavior. */
    inner class ChromeBuilder {
        /** Builds the floating chrome and the two permanent reader controllers. */
        fun build() {
            buildTopChrome()
            buildBottomBar()
            buildProgressHairline()
            selectionChrome.build()
            menu.build()
        }

        private fun buildTopChrome() {
            // Top chrome: the floating toolbar — title button + ⋮ menu.
            topChrome.orientation = LinearLayout.HORIZONTAL
            topChrome.setBackgroundColor(ReaderTheme.chromeBackground(ReaderTheme.isDark(context)))
            topChrome.gravity = Gravity.CENTER_VERTICAL
            titleButton.id = R.id.PerekSource
            ProductionAutomation.apply(titleButton, "PerekSource")
            titleButton.textSize = TITLE_TEXT_SIZE_SP
            titleButton.setTextColor(Color.WHITE)
            titleButton.gravity = Gravity.CENTER
            titleButton.contentDescription = "בחירת פרק"
            titleButton.setOnLongClickListener {
                recitation.enterChapterSelection()
                true
            }
            titleButton.setOnClickListener {
                // Tap reveals hidden chrome first; the picker opens on visible chrome.
                if (chromeVisible) chromeIdle.openPicker() else chromeIdle.revealForInteraction()
            }
            menuButton.id = R.id.ReaderMenuButton
            ProductionAutomation.apply(menuButton, "ReaderMenuButton")
            menuButton.text = "⋮"
            menuButton.textSize = MENU_BUTTON_TEXT_SIZE_SP
            menuButton.setTextColor(Color.WHITE)
            menuButton.gravity = Gravity.CENTER
            menuButton.contentDescription = "אפשרויות הקריאה"
            menuButton.setOnClickListener {
                if (chromeVisible) menu.showMenu() else navigation.showChrome(true)
            }
            topChrome.addView(titleButton, LinearLayout.LayoutParams(0, dp(TOP_CHROME_HEIGHT_DP), 1f))
            topChrome.addView(
                recitation.controls.header,
                LinearLayout.LayoutParams(dp(CHROME_ACTION_WIDTH_DP), dp(TOP_CHROME_HEIGHT_DP)),
            )
            topChrome.addView(
                menuButton,
                LinearLayout.LayoutParams(dp(CHROME_ACTION_WIDTH_DP), dp(TOP_CHROME_HEIGHT_DP)),
            )
        }

        private fun buildBottomBar() {
            bottomBar.id = R.id.ReaderBottomBarSurface
            ProductionAutomation.apply(bottomBar, "ReaderBottomBarSurface")
            bottomBar.orientation = LinearLayout.VERTICAL
            bottomBar.setBackgroundColor(ReaderTheme.chromeBackground(ReaderTheme.isDark(context)))
            val steps = dockRow()
            steps.addView(
                stepButton(
                    previousPerekButton,
                    R.id.PrevPerekButton,
                    R.drawable.ic_calendar_chevron_right,
                    "הפרק הקודם",
                    -1,
                ),
            )
            steps.addView(barButton("היום", R.id.TodayButton, description = "הפרק של היום") { navigation.goToday() })
            steps.addView(barButton("⛶", R.id.FullScreenButton, description = "מסך מלא") {
                navigation.setFullscreen(!fullscreen)
            })
            steps.addView(
                stepButton(nextPerekButton, R.id.NextPerekButton, R.drawable.ic_calendar_chevron_left, "הפרק הבא", 1),
            )

            val dock = dockRow()
            val picker = barButton("ניווט בתנ\"ך", View.NO_ID, description = "ניווט בתנ\"ך ובחירת ספר ופרק") {
                chromeIdle.openPicker()
            }
            dock.addView(picker)
            fitDockLabel(picker)
            val modes = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            dock.addView(modes, LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, DOCK_MODE_WEIGHT))
            configureBarText(readingTab, "הפרק ומפרשיו", "הפרק ומפרשיו", 1f) {
                if (articleMode.open) articleMode.show(false)
            }
            modes.addView(readingTab)
            fitDockLabel(readingTab)
            articleMode.button = barButton(
                ReaderArticleMode.LABEL, R.id.ArticlesButton, description = ReaderArticleMode.LABEL,
            ) {
                if (!articleMode.open) articleMode.show(true)
            }.also(modes::addView)
            perushimButton.id = R.id.PerushimChevronButton
            ProductionAutomation.apply(perushimButton, "PerushimChevronButton")
            perushimButton.setImageResource(R.drawable.ic_perushim_chevron_up)
            perushimButton.contentDescription = "בחירת פירושים"
            perushimButton.scaleType = ImageView.ScaleType.CENTER
            perushimButton.setBackgroundColor(Color.TRANSPARENT)
            perushimButton.setOnClickListener { perushimChrome.selector.toggle() }
            dock.addView(
                perushimButton,
                LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, EDGE_BAR_BUTTON_WEIGHT),
            )
            dockMode.update(articleMode.open)
        }

        private fun fitDockLabel(button: TextView) {
            button.maxLines = 2
            button.includeFontPadding = false
            button.setPadding(dp(DOCK_LABEL_PADDING_DP), 0, dp(DOCK_LABEL_PADDING_DP), 0)
            TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(
                button, DOCK_LABEL_MIN_SP, DOCK_LABEL_MAX_SP, 1, TypedValue.COMPLEX_UNIT_SP,
            )
        }

        private fun dockRow(): LinearLayout = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            bottomBar.addView(this, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
        }

        private fun stepButton(button: ImageButton, id: Int, icon: Int, label: String, delta: Int): ImageButton =
            button.apply {
                this.id = id
                ProductionAutomation.apply(this, resources.getResourceEntryName(id))
                contentDescription = label
                setImageResource(icon)
                setColorFilter(Color.WHITE)
                setBackgroundColor(Color.TRANSPARENT)
                scaleType = ImageView.ScaleType.CENTER
                isEnabled = false
                alpha = DISABLED_BUTTON_ALPHA
                setOnClickListener { navigation.stepPerek(delta) }
                layoutParams = LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, 1f)
            }

        private fun buildProgressHairline() {
            // The migrated ProgressBar control fills its track even at zero progress;
            // the custom hairline paints only the traversed fraction inside those bounds.
            progressTrack.id = R.id.ReadingProgressLayer
            ProductionAutomation.apply(progressTrack, "ReadingProgressLayer")
            progressTrack.setBackgroundColor(PROGRESS_TRACK_BACKGROUND)
            progressFill.id = R.id.ReadingProgressBar
            ProductionAutomation.apply(progressFill, "ReadingProgressBar")
            progressFill.contentDescription = "התקדמות קריאת הפרק"
            progressFill.setFillColor(ReaderTheme.primaryInk(ReaderTheme.isDark(context)))
            progressTrack.layoutDirection = View.LAYOUT_DIRECTION_RTL
            progressTrack.addView(
                progressFill,
                FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(MAIN_PROGRESS_HEIGHT_DP), Gravity.TOP),
            )
        }

        private fun barButton(
            label: String,
            viewId: Int,
            weight: Float = 1f,
            description: String,
            action: () -> Unit,
        ): TextView {
            val button = when (viewId) {
                R.id.FullScreenButton ->
                    TextView(context).apply { typeface = Typeface.SANS_SERIF }
                else -> alHeperekTextView(context)
            }
            button.id = viewId
            if (viewId != View.NO_ID) ProductionAutomation.apply(button, resources.getResourceEntryName(viewId))
            configureBarText(button, label, description, weight, action)
            return button
        }

        private fun configureBarText(
            button: TextView,
            label: String,
            description: String,
            weight: Float,
            action: () -> Unit,
        ) {
            button.text = label
            button.contentDescription = description
            button.textSize = BOTTOM_BAR_BUTTON_TEXT_SIZE_SP
            button.setTextColor(Color.WHITE)
            button.gravity = Gravity.CENTER
            button.setOnClickListener { action() }
            button.layoutParams = LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, weight)
        }
    }

    /** Navigation actions and chrome visibility — the surface's motion layer. */
    inner class ReaderNavigation {
        /** Drops the selection together with the recitation session it anchors. */
        internal fun clearAllSelections() {
            recitation.reset()
            controller.clearSelection()
            recitation.refresh()
        }

        /** Re-measures the current page after floating chrome changes the unobstructed viewport. */
        private fun republishCurrentScrollAnchor() {
            (carousel.currentPage() as? PerekPageContentView)?.scrollProbe?.publishScrollAnchor()
        }

        /** Steps by [delta] perakim — the bottom bar arrows. */
        fun stepPerek(delta: Int) {
            if (canStepPerek(carousel.pageRange, displayedPerekId, delta)) navigateTarget(displayedPerekId + delta)
        }

        /** Jumps to today's scheduled perek. */
        fun goToday() {
            val target = callbacks?.todaysPerekId() ?: return
            navigateTarget(target)
        }

        private fun navigateTarget(target: Int) {
            if (target in carousel.pageRange && target != displayedPerekId) {
                // Bottom-bar navigation is user movement: it supersedes any
                // still-settling link anchor and starts the target commentary
                // generation before a memoized payload can render.
                pageRenderer.clearLanding()
                recitation.reset()
                displayedPerekId = target
                controller.navigateTo(target)
                perushimChrome.loadPerek(target)
                carousel.snapTo(target)
                recitation.refresh()
                chromeIdle.reset()
                refreshChrome()
            }
        }

        /** Fullscreen hides the interactive chrome; the reading hairlines stay on the reading surface. */
        fun setFullscreen(enabled: Boolean) {
            chromeIdle.cancel()
            fullscreen = enabled
            themeController.applyPalette()
            if (enabled) {
                topChrome.visibility = View.GONE
                bottomBar.visibility = View.GONE
                menu.hideMenu()
                exitFullscreenButton.resetPosition()
                exitFullscreenButton.visibility = View.VISIBLE
                ReaderProgressPlacement.update(this@PerekReaderSurface)
                republishCurrentScrollAnchor()
            } else {
                exitFullscreenButton.visibility = View.GONE
                showChrome(true)
            }
        }

        /** Shows or hides the floating chrome — selection mode keeps the toolbar hidden. */
        fun showChrome(visible: Boolean, dockVisible: Boolean = visible) {
            chromeVisible = visible
            if (!fullscreen) {
                val covered = controller.selectionActive || recitation.ownsBar
                topChrome.visibility = if (visible && !covered) View.VISIBLE else View.GONE
                bottomBar.visibility = if (dockVisible) View.VISIBLE else View.GONE
            }
            ReaderProgressPlacement.update(this@PerekReaderSurface)
            republishCurrentScrollAnchor()
        }

        /** Word-weighted fraction — pure engine over measured anchors. */
        internal fun refreshProgress() {
            val state = controller.loads.loadState(displayedPerekId)
            if (state !is PerekReaderController.LoadState.Loaded) {
                return
            }
            val units = state.payload.progressUnits
            if (units.isEmpty()) {
                // Missing metrics hide the hairline — they never block reading.
                progressFill.visibility = View.GONE
                return
            }
            progressFill.visibility = View.VISIBLE
            val anchorIndex = ReadingProgressEngine.indexOfPasuk(units, lastAnchorPasuk)
            // The viewport anchor knows only the first visible pasuk — words within
            // it count as unread until the next pasuk arrives, exactly the
            // conservative share the reference engine pins for index-only call sites.
            val fraction = ReadingProgressEngine.fraction(
                units = units,
                totalWords = state.payload.totalWords,
                anchorUnitIndex = anchorIndex.coerceAtLeast(0),
                insideUnitFraction = 0.0,
                contentEndVisible = contentEndReached,
            )
            // The control itself stays full-width like MAUI's ProgressBar; only its
            // painted fraction changes, preserving the accessible automation node at zero progress.
            progressFill.setProgressFraction(fraction.toFloat())
        }

        /** Refreshes title and progress after navigation. */
        fun refreshChrome() {
            articleMode.refreshCount()
            previousPerekButton.isEnabled = canStepPerek(carousel.pageRange, displayedPerekId, -1)
            nextPerekButton.isEnabled = canStepPerek(carousel.pageRange, displayedPerekId, 1)
            previousPerekButton.alpha = if (previousPerekButton.isEnabled) 1f else DISABLED_BUTTON_ALPHA
            nextPerekButton.alpha = if (nextPerekButton.isEnabled) 1f else DISABLED_BUTTON_ALPHA
            titleButton.text = controller.perekSource(displayedPerekId)
            refreshProgress()
        }
    }

    /** The page rendering pipeline — load states onto realized carousel pages. */
    inner class PageRenderer {
        /**
         * Consumes a pending pasuk landing only after scripture, variant data, the
         * compressed commentary generation, and every current inline HTML slot have
         * settled. Inline blocks grow from fixed loading slots, so consuming earlier
         * would let commentary above the target push the landing away.
         */
        internal fun consumePendingPasukLandingIfReady() {
            val pendingTarget = pasukLandingRequest.target ?: return
            val page = carousel.currentPage() as? PerekPageContentView ?: return
            pasukLandingRequest.takeIfReady(landingReady(page, pendingTarget))?.let { target ->
                val resizePosition = when (target) {
                    is ReaderLandingTarget.Pasuk -> target.anchor
                    is ReaderLandingTarget.Perush -> PasukViewportAnchor(target.pasukNumber)
                }
                resizeAnchor.update(displayedPerekId, resizePosition, intentional = true)
                page.pasukLanding.scrollAfterLayout(target)
            }
        }

        private fun landingReady(page: PerekPageContentView, target: ReaderLandingTarget): Boolean =
            page.perekId == displayedPerekId && targetContentReady(page, target) && !taamimTablePending() &&
                perushimFeature.currentSnapshot.chapterLoadSettled && page.inlineContentSettled

        private fun targetContentReady(page: PerekPageContentView, target: ReaderLandingTarget): Boolean =
            when (target) {
                is ReaderLandingTarget.Pasuk -> page.readingRenderComplete
                is ReaderLandingTarget.Perush -> page.readingRenderComplete
            }

        private fun taamimTablePending(): Boolean =
            controller.modes.taamimMode() != TaamimMode.MESHULAV &&
                TaamimPassages.isPassagePerek(displayedPerekId) &&
                controller.modes.requireTaamimTable() == null &&
                !controller.modes.taamimTableLoadFailed

        /** Renders one page's state — loading, error, or the loaded payload. */
        fun renderPageState(
            page: PerekPageContentView,
            perekId: Int,
            explicitState: PerekReaderController.LoadState? = null,
        ) {
            val state = explicitState ?: controller.loads.loadState(perekId)
            when (state) {
                is PerekReaderController.LoadState.Idle,
                is PerekReaderController.LoadState.Loading,
                -> page.stateRenderer.renderLoading()
                is PerekReaderController.LoadState.Failed -> page.stateRenderer.renderError(state.message)
                is PerekReaderController.LoadState.Loaded -> renderLoaded(page, state.payload)
            }
        }

        private fun rowParams(perekId: Int) = PasukRowRenderParams(
            inputs = controller.modes.displayInputs(),
            fontFactor = preferences.pasukFontFactor,
            letterSpacing = preferences.readingLetterSpacing,
            selection = controller.selectedPasukNums.toSet(),
            reciting = recitation.recitingWord?.takeIf { perekId == displayedPerekId },
            segmentLanding = segmentLanding?.takeIf { it.perekId == perekId }?.let { it.pasuk to it.segments },
        )

        /** Moves the reciting highlight of [perekId] without rebuilding the page. */
        fun showReciting(page: PerekPageContentView, perekId: Int, previous: Int?) {
            page.rowFactory.showReciting(rowParams(perekId), previous)
        }

        internal fun clearLanding() {
            // Replacing or abandoning a target retires the previous verifier generation;
            // otherwise its completion can masquerade as the replacement's landing.
            carousel.forEachPage { _, page ->
                (page as? PerekPageContentView)?.pasukLanding?.cancel()
            }
            pasukLandingRequest.target = null
            val previous = segmentLanding ?: return
            segmentLanding = null
            (carousel.pageAt(previous.perekId) as? PerekPageContentView)?.let { page ->
                page.rowFactory.refreshRows(rowParams(previous.perekId), setOf(previous.pasuk))
            }
        }

        private fun renderLoaded(page: PerekPageContentView, payload: PerekReaderController.PerekPayload) {
            val fontFactor = preferences.pasukFontFactor
            // Variant hydration invalidates and re-renders when the table arrives;
            // a landing consumed before that final render would lose its highlight.
            val taamimTablePending = controller.modes.taamimMode() != TaamimMode.MESHULAV &&
                TaamimPassages.isPassagePerek(payload.perekId) &&
                controller.modes.requireTaamimTable() == null &&
                !controller.modes.taamimTableLoadFailed
            page.headerRenderer.render(
                source = controller.perekSource(payload.perekId),
                hebrewDate = payload.hebrewDateText,
                estimatedSeconds = payload.estimatedSeconds,
            )
            if (controller.modes.tikkunKorimEnabled) {
                val words = TikkunKorimTextBuilder.buildWords(
                    payload.pesukim,
                    repeatEachPasuk = controller.modes.shnayimMikraEnabled,
                    inputs = controller.modes.displayInputs(),
                    pasukNumeral = { num -> Gematria.toLetters(num) },
                )
                page.renderTikkun(words, controller.modes.tikkunMarksHidden, fontFactor)
            } else {
                page.renderPesukim(
                    payload.pesukim,
                    shnayim = controller.modes.shnayimMikraEnabled,
                    params = rowParams(payload.perekId),
                    inlinePerushim = perushimChrome.inlineContextFor(payload.perekId),
                )
                perushimChrome.progressHairline.payloadRendered(payload)
            }
            consumePendingPasukLandingIfReady()
            val focused = pendingFocusedPasuk
            if (focused != null && payload.perekId == displayedPerekId && !taamimTablePending) {
                pendingFocusedPasuk = null
                payload.pesukim.firstOrNull { it.pasukNum == focused }?.let { pasuk ->
                    page.post { perushimChrome.focusedPasuk.open(pasuk, playPreview = false) }
                }
            }
        }
    }

    /** Surface-wide constants. */
    companion object {
        internal const val TOP_CHROME_HEIGHT_DP = 48f
        internal const val BOTTOM_BAR_HEIGHT_DP = 96f

        /** Docked geometry of the draggable exit-fullscreen circle from the reference reader. */
        private const val EXIT_FULLSCREEN_BUTTON_SIZE_DP = 48f
        private const val EXIT_FULLSCREEN_EDGE_MARGIN_DP = 16f
        private const val EXIT_FULLSCREEN_BOTTOM_MARGIN_DP = 100f

        /** Width of the square chrome action buttons. */
        internal const val CHROME_ACTION_WIDTH_DP = 56f

        /** Height of the word-progress hairline. */
        private const val PROGRESS_TRACK_HEIGHT_DP = 5f

        /** Height of the primary perek-reading hairline inside the two-axis track. */
        private const val MAIN_PROGRESS_HEIGHT_DP = 3f

        /** Title text size in the floating toolbar. */
        private const val TITLE_TEXT_SIZE_SP = 18f

        /** Overflow-menu glyph size in the floating toolbar. */
        private const val MENU_BUTTON_TEXT_SIZE_SP = 24f

        /** Bottom-bar action text size. */
        private const val BOTTOM_BAR_BUTTON_TEXT_SIZE_SP = 20f

        /** Narrow proportional edge slots approximating the reference 8%/92% action centers. */
        private const val EDGE_BAR_BUTTON_WEIGHT = 0.706f
        private const val DISABLED_BUTTON_ALPHA = 0.38f
        private const val DOCK_MODE_WEIGHT = 3.1f
        private const val DOCK_LABEL_MIN_SP = 12
        private const val DOCK_LABEL_MAX_SP = 16
        private const val DOCK_LABEL_PADDING_DP = 6f

        /** The resting track ink beneath the progress hairline. */
        private const val PROGRESS_TRACK_BACKGROUND = 0x33000000
    }
}

/**
 * Placement of the reading hairlines. They belong to the reading surface rather
 * than the auto-hiding bars: they sit beneath whichever top chrome surface owns
 * the top edge and move to the physical top once scrolling or fullscreen exposes
 * the whole reading viewport.
 */
internal object ReaderProgressPlacement {
    /** Aligns the track with the currently visible top edge without changing its visibility. */
    fun update(surface: PerekReaderSurface) {
        val topChromeOccupied = !surface.fullscreen &&
            (surface.topChrome.isVisible || surface.selectionBarFrame.isVisible)
        val topMargin = if (topChromeOccupied) surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP) else 0
        val params = surface.progressTrack.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.topMargin != topMargin) {
            params.topMargin = topMargin
            surface.progressTrack.layoutParams = params
        }
    }
}
