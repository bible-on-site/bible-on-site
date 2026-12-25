package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimPassages
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSurfaceController
import java.util.concurrent.ExecutorService

/**
 * The complete perek reader surface — carousel plus the overlay chrome the
 * spec pins: the floating toolbar (title opens the perek picker, ⋮ opens the
 * reader menu), the floating bottom bar (prev/today/next, fullscreen, the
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
    private val perushimEnvironment: AndroidPerushimEnvironment,
) : FrameLayout(context), PerekReaderController.Listener {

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
    }

    /** The shell-wired outward actions. */
    var callbacks: Callbacks? = null

    /** A pending pasuk landing — scroll+highlight after the chapter loads. */
    var pendingPasukLanding: Int? = null

    /** A process-death focused-pasuk restoration target consumed by the first real payload render. */
    var pendingFocusedPasuk: Int? = null

    internal val carousel = PerekCarousel(context)
    internal val topChrome = LinearLayout(context)
    private val titleButton = TextView(context)
    private val menuButton = TextView(context)
    internal val bottomBar = LinearLayout(context)
    internal val progressTrack = FrameLayout(context)
    internal val progressFill = View(context)
    internal val menuOverlayFrame = FrameLayout(context)
    internal val selectionBarFrame = LinearLayout(context)
    internal val selectionCountLabel = TextView(context)
    internal var chromeVisible = true
    internal var fullscreen = false
    private var lastAnchorPasuk = 1
    private var contentEndReached = false

    /** The perek currently navigated — mirrors the controller for chrome refresh. */
    var displayedPerekId: Int = 0
        internal set

    internal val menu = ReaderMenuController(this)
    internal val selectionChrome = SelectionChromeController(this)
    internal val navigation = ReaderNavigation()
    internal val pageRenderer = PageRenderer()
    internal val perushimFeature = PerushimReaderController(
        handler = handler,
        background = background,
        preferences = preferences,
        catalogService = perushimEnvironment.catalogService,
        notesService = perushimEnvironment.notesService,
    )
    internal val perushimChrome = PerushimSurfaceController(
        surface = this,
        feature = perushimFeature,
        notesService = perushimEnvironment.notesService,
        preferences = preferences,
        background = background,
        handler = handler,
    )
    internal val perushimButton = ImageButton(context)

    init {
        id = R.id.PerekReaderSurface
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        // The reader typography uses the reference light palette; make that
        // contract explicit instead of leaking the dark Material window through.
        setBackgroundColor(Color.WHITE)
        ChromeBuilder().build()
        perushimChrome.callbacks = object : PerushimSurfaceController.Callbacks {
            override fun onOpenPerushimDownloadPreferences() {
                callbacks?.onOpenPerushimDownloadPreferences()
            }

            override fun onOpenPerekLink(target: com.tanah.daily929.dev.links.AppLink.Target) {
                callbacks?.onOpenPerekLink(target)
            }
        }
        controller.listener = this
        carousel.adapter = object : PerekCarousel.PageAdapter {
            override fun bindPage(perekId: Int, recycled: View?): View {
                val page = recycled as? PerekPageContentView ?: PerekPageContentView(context)
                page.callbacks = pageCallbacks
                if (page.perekId != perekId) {
                    page.bind(perekId)
                }
                pageRenderer.renderPageState(page, perekId)
                return page
            }

            override fun onPositionCommitted(perekId: Int) {
                controller.navigateTo(perekId)
                displayedPerekId = perekId
                perushimChrome.loadPerek(perekId)
                navigation.refreshChrome()
                (carousel.currentPage() as? PerekPageContentView)?.let { page ->
                    page.scrollProbe.publishScrollAnchor(userDriven = false)
                }
            }
        }
        addView(carousel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(perushimChrome.sheet, LayoutParams(LayoutParams.MATCH_PARENT, 1).apply {
            gravity = Gravity.BOTTOM
        })
        addView(progressTrack, LayoutParams(LayoutParams.MATCH_PARENT, dp(PROGRESS_TRACK_HEIGHT_DP)).apply {
            gravity = Gravity.TOP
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
        val focusedOverlayParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT).apply {
            // The focused surface occupies the reference content row beneath the shared toolbar.
            topMargin = dp(TOP_CHROME_HEIGHT_DP)
        }
        addView(perushimChrome.focusedPasuk.overlay, focusedOverlayParams)
        addView(menuOverlayFrame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        selectionBarFrame.visibility = View.GONE
        menuOverlayFrame.visibility = View.GONE
    }

    // --- Navigation entry ----------------------------------------------------

    /** Opens the reader at [perekId] — the shell's initial resolution target. */
    fun openAt(perekId: Int) {
        if (perekId == displayedPerekId) {
            val landing = pendingPasukLanding
            pendingPasukLanding = null
            if (landing != null) {
                (carousel.currentPage() as? PerekPageContentView)?.post {
                    (carousel.currentPage() as? PerekPageContentView)?.scrollToPasuk(landing)
                }
            }
            navigation.refreshChrome()
            return
        }
        displayedPerekId = perekId
        controller.navigateTo(perekId)
        carousel.snapTo(perekId)
        perushimChrome.loadPerek(perekId)
        navigation.refreshChrome()
    }

    /** True when a foreground reader surface consumes the Back press first. */
    fun backConsumed(): Boolean {
        // Foreground-first: exit fullscreen and menu keep their prior ownership;
        // the focused pasuk then closes before the sheet preserved beneath it.
        return when {
            fullscreen -> {
                navigation.setFullscreen(false)
                true
            }
            menuOverlayFrame.visibility == View.VISIBLE -> {
                menu.hideMenu()
                true
            }
            perushimChrome.focusedPasuk.close() -> true
            perushimChrome.closeSheet() -> true
            controller.selectionActive -> {
                controller.clearSelection()
                true
            }
            else -> false
        }
    }

    /** Reader resize refits the open sheet beneath the live toolbar geometry. */
    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        perushimChrome.resizeSheet()
    }

    /** Releases controller resources when the surface detaches. */
    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        perushimChrome.close()
        controller.close()
    }

    // --- Controller listener ---------------------------------------------------

    override fun onLoadState(perekId: Int, state: PerekReaderController.LoadState) {
        (carousel.pageAt(perekId) as? PerekPageContentView)?.let { page ->
            pageRenderer.renderPageState(page, perekId, state)
        }
    }

    override fun onDisplayInputsChanged() {
        perushimChrome.focusedPasuk.displayInputsChanged()
        for (perekId in listOf(carousel.position - 1, carousel.position, carousel.position + 1)) {
            (carousel.pageAt(perekId) as? PerekPageContentView)?.let { page ->
                pageRenderer.renderPageState(page, perekId)
            }
        }
    }

    override fun onSelectionChanged() {
        selectionChrome.refreshSelectionBar()
        (carousel.currentPage() as? PerekPageContentView)?.applySelection(controller.selectedPasukNums)
    }

    /** Re-renders realized carousel pages whose inline commentary derives from the shared feature snapshot. */
    internal fun refreshPerushimPages() {
        for (perekId in listOf(carousel.position - 1, carousel.position, carousel.position + 1)) {
            (carousel.pageAt(perekId) as? PerekPageContentView)?.let { page ->
                pageRenderer.renderPageState(page, perekId)
            }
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
            } else if (!chromeVisible) {
                navigation.showChrome(true)
            }
        }

        override fun onPasukDoubleTap(pasuk: Pasuk) {
            perushimChrome.focusedPasuk.open(pasuk)
        }

        override fun onPasukLongPress(pasuk: Pasuk) {
            if (!controller.modes.tikkunKorimEnabled) {
                controller.toggleSelection(pasuk.pasukNum)
            }
        }

        override fun onTikkunTap() {
            controller.modes.toggleTikkunMarks()
        }

        override fun onRetry() {
            controller.loads.startLoad(displayedPerekId)
        }

        override fun bottomChromeObstructionPx(): Int {
            val bottomChromeVisible = !fullscreen && bottomBar.visibility == View.VISIBLE
            return if (bottomChromeVisible) {
                dp(BOTTOM_BAR_HEIGHT_DP + PROGRESS_TRACK_HEIGHT_DP)
            } else {
                0
            }
        }

        override fun onScrollAnchor(
            perekId: Int,
            anchorPasukNum: Int,
            contentEndVisible: Boolean,
            userDriven: Boolean,
        ) {
            if (perekId != displayedPerekId) {
                return
            }
            lastAnchorPasuk = anchorPasukNum
            contentEndReached = contentEndVisible
            perushimChrome.progressHairline.scrollAnchor(anchorPasukNum, contentEndVisible)
            refreshProgress()
            if (!userDriven || controller.selectionActive) {
                return
            }
            // Progress measurement never owns chrome. User scroll normally hides
            // it; in תיקון קוראים the same gesture reveals it because taps are
            // reserved for the marks and the menu is the mode's exit path.
            if (controller.modes.tikkunKorimEnabled) {
                navigation.showChrome(true)
            } else if (chromeVisible) {
                navigation.showChrome(false)
            }
        }
    }

    // --- Progress hairline --------------------------------------------------------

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
        progressTrack.post {
            val width = (progressTrack.width * fraction).toInt().coerceAtLeast(0)
            val fillParams = progressFill.layoutParams
            // Reassigning layout params invalidates the whole reader; progress
            // republishes from global layout, so an unchanged width must be a no-op.
            if (fillParams.width != width) {
                fillParams.width = width
                progressFill.layoutParams = fillParams
            }
        }
    }

    // --- Chrome construction ------------------------------------------------------

    /** Floating chrome construction — toolbar, bottom bar, hairline, menu, selection. */
    inner class ChromeBuilder {
        /** Builds every chrome surface and wires its actions. */
        fun build() {
            buildToolbar()
            buildBottomBar()
            buildProgressTrack()
            selectionChrome.build()
            menu.build()
        }

        private fun buildToolbar() {
            // Top chrome: the floating toolbar — title button + ⋮ menu.
            topChrome.orientation = LinearLayout.HORIZONTAL
            topChrome.setBackgroundColor(CHROME_BACKGROUND)
            topChrome.gravity = Gravity.CENTER_VERTICAL
            titleButton.id = R.id.PerekPickerButton
            titleButton.textSize = TITLE_TEXT_SIZE_SP
            titleButton.setTextColor(Color.WHITE)
            titleButton.typeface = Typeface.DEFAULT_BOLD
            titleButton.gravity = Gravity.CENTER
            titleButton.setOnClickListener {
                // Tap reveals hidden chrome first; the picker opens on visible chrome.
                if (chromeVisible) callbacks?.onOpenPicker() else navigation.showChrome(true)
            }
            menuButton.id = R.id.ReaderMenuButton
            menuButton.text = "⋮"
            menuButton.textSize = MENU_BUTTON_TEXT_SIZE_SP
            menuButton.setTextColor(Color.WHITE)
            menuButton.gravity = Gravity.CENTER
            menuButton.setOnClickListener {
                if (chromeVisible) menu.showMenu() else navigation.showChrome(true)
            }
            topChrome.addView(titleButton, LinearLayout.LayoutParams(0, dp(TOP_CHROME_HEIGHT_DP), 1f))
            topChrome.addView(
                menuButton,
                LinearLayout.LayoutParams(dp(CHROME_ACTION_WIDTH_DP), dp(TOP_CHROME_HEIGHT_DP)),
            )
        }

        private fun buildBottomBar() {
            // Bottom bar: prev / today / next + fullscreen — Hebrew flow puts next at the start edge.
            bottomBar.id = R.id.ReaderBottomBarSurface
            bottomBar.orientation = LinearLayout.HORIZONTAL
            bottomBar.setBackgroundColor(CHROME_BACKGROUND)
            bottomBar.gravity = Gravity.CENTER
            perushimButton.id = R.id.PerushimChevronButton
            perushimButton.setImageResource(R.drawable.ic_perushim_chevron_up)
            perushimButton.contentDescription = "פרושים"
            perushimButton.scaleType = ImageView.ScaleType.CENTER
            perushimButton.setBackgroundColor(Color.TRANSPARENT)
            perushimButton.setOnClickListener { perushimChrome.toggleSheet() }
            bottomBar.addView(
                perushimButton,
                LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, EDGE_BAR_BUTTON_WEIGHT),
            )
            bottomBar.addView(barButton("‹", R.id.NextPerekButton) { navigation.stepPerek(1) })
            bottomBar.addView(barButton("היום", R.id.TodayButton) { navigation.goToday() })
            bottomBar.addView(barButton("›", R.id.PrevPerekButton) { navigation.stepPerek(-1) })
            bottomBar.addView(
                barButton("⛶", R.id.FullScreenButton, EDGE_BAR_BUTTON_WEIGHT) { navigation.setFullscreen(!fullscreen) },
            )
        }

        private fun buildProgressTrack() {
            // Progress hairline — the fill is an attached zero-width RTL-start
            // child before the first measurement, so progress can never dereference
            // a parentless view's missing layout parameters.
            progressTrack.id = R.id.ReadingProgressLayer
            progressTrack.setBackgroundColor(PROGRESS_TRACK_BACKGROUND)
            progressFill.id = R.id.ReadingProgressBar
            progressFill.contentDescription = "התקדמות קריאת הפרק"
            progressFill.setBackgroundColor(PROGRESS_INK)
            progressTrack.layoutDirection = View.LAYOUT_DIRECTION_RTL
            progressTrack.addView(
                progressFill,
                FrameLayout.LayoutParams(0, dp(MAIN_PROGRESS_HEIGHT_DP), Gravity.TOP or Gravity.START),
            )
        }

        private fun barButton(label: String, viewId: Int, weight: Float = 1f, action: () -> Unit): TextView {
            val button = TextView(context)
            button.id = viewId
            button.text = label
            button.textSize = BOTTOM_BAR_BUTTON_TEXT_SIZE_SP
            button.setTextColor(Color.WHITE)
            button.gravity = Gravity.CENTER
            button.setOnClickListener { action() }
            button.layoutParams = LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, weight)
            return button
        }
    }

    /** Navigation actions and chrome visibility — the surface's motion layer. */
    inner class ReaderNavigation {
        /** Re-measures the current page after floating chrome changes the unobstructed viewport. */
        private fun republishCurrentScrollAnchor() {
            (carousel.currentPage() as? PerekPageContentView)?.scrollProbe?.publishScrollAnchor(userDriven = false)
        }

        /** Steps by [delta] perakim — the bottom bar arrows. */
        fun stepPerek(delta: Int) {
            val target = (displayedPerekId + delta).coerceIn(1, LAST_PEREK_ID)
            navigateTarget(target)
        }

        /** Jumps to today's scheduled perek. */
        fun goToday() {
            val target = callbacks?.todaysPerekId() ?: return
            navigateTarget(target)
        }

        private fun navigateTarget(target: Int) {
            if (target != displayedPerekId) {
                displayedPerekId = target
                controller.navigateTo(target)
                carousel.snapTo(target)
                refreshChrome()
            }
        }

        /** Fullscreen hides every chrome surface; Back or the toggle restores. */
        fun setFullscreen(enabled: Boolean) {
            fullscreen = enabled
            if (enabled) {
                topChrome.visibility = View.GONE
                bottomBar.visibility = View.GONE
                progressTrack.visibility = View.GONE
                menu.hideMenu()
                republishCurrentScrollAnchor()
            } else {
                showChrome(true)
            }
            perushimChrome.resizeSheet()
        }

        /** Shows or hides the floating chrome — selection mode keeps the toolbar hidden. */
        fun showChrome(visible: Boolean) {
            chromeVisible = visible
            if (!fullscreen) {
                topChrome.visibility = if (visible && !controller.selectionActive) View.VISIBLE else View.GONE
                bottomBar.visibility = if (visible) View.VISIBLE else View.GONE
                progressTrack.visibility = if (visible) View.VISIBLE else View.GONE
            }
            republishCurrentScrollAnchor()
            perushimChrome.resizeSheet()
        }

        /** Refreshes title and progress after navigation. */
        fun refreshChrome() {
            titleButton.text = controller.perekSource(displayedPerekId)
            refreshProgress()
        }
    }

    /** The page rendering pipeline — load states onto realized carousel pages. */
    inner class PageRenderer {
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

        private fun renderLoaded(page: PerekPageContentView, payload: PerekReaderController.PerekPayload) {
            val fontFactor = preferences.pasukFontFactor
            // Variant hydration invalidates and re-renders when the table arrives;
            // a landing consumed before that final render would lose its highlight.
            val taamimTablePending = controller.modes.taamimMode() != TaamimMode.MESHULAV &&
                TaamimPassages.isPassagePerek(payload.perekId) &&
                controller.modes.requireTaamimTable() == null &&
                !controller.modes.taamimTableLoadFailed
            page.renderHeader(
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
                    params = PasukRowRenderParams(
                        inputs = controller.modes.displayInputs(),
                        fontFactor = fontFactor,
                        letterSpacing = preferences.readingLetterSpacing,
                        selection = controller.selectedPasukNums,
                    ),
                    inlinePerushim = perushimChrome.inlineContextFor(payload.perekId),
                )
                perushimChrome.progressHairline.payloadRendered(payload)
            }
            // A pending pasuk landing publishes once the chapter renders — the
            // deep-link/search anchor waits for real content, never a spinner frame.
            val landing = pendingPasukLanding
            val commentarySettled = payload.perekId == displayedPerekId && !taamimTablePending &&
                perushimFeature.snapshot().chapterLoadSettled
            if (landing != null && commentarySettled) {
                pendingPasukLanding = null
                page.post { page.scrollToPasuk(landing) }
            }
            val focused = pendingFocusedPasuk
            if (focused != null && payload.perekId == displayedPerekId && !taamimTablePending) {
                pendingFocusedPasuk = null
                payload.pesukim.firstOrNull { it.pasukNum == focused }?.let { pasuk ->
                    page.post { perushimChrome.focusedPasuk.open(pasuk) }
                }
            }
        }
    }

    /** Surface-wide constants. */
    companion object {
        internal const val TOP_CHROME_HEIGHT_DP = 48f
        internal const val BOTTOM_BAR_HEIGHT_DP = 52f

        /** Chrome ink — the reference Primary at high opacity over the reading surface. */
        internal const val CHROME_BACKGROUND = 0xF21552AC.toInt()

        /** The selection bar's distinct ink. */
        internal const val SELECTION_BACKGROUND = 0xF21A3B69.toInt()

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

        /** The resting track ink beneath the progress hairline. */
        private const val PROGRESS_TRACK_BACKGROUND = 0x33000000

        /** Progress hairline ink. */
        private const val PROGRESS_INK = 0xFF6EA8FF.toInt()
    }
}
