package com.tanah.daily929.dev.reader.ui.perushim

import android.os.Handler
import android.view.View
import androidx.compose.foundation.ScrollState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import java.util.concurrent.ExecutorService

/**
 * Composition root and coordinator between the scripture surface and the
 * perushim feature. It wires the cohesive units — the Material 3 selector,
 * focused-pasuk presenter, validated commentary hairline, link router, and
 * diagnostics exporter — and fans feature snapshot publications out to all of
 * them. The same selector state feeds the compact bottom sheet and the docked
 * adaptive companion pane, so presentation changes never duplicate selection.
 */
class PerushimSurfaceController(
    private val surface: PerekReaderSurface,
    private val feature: PerushimReaderController,
    notesService: PerushimNotesService,
    private val preferences: AppPreferences,
    private val background: ExecutorService,
    private val handler: Handler,
) {
    /** Outward navigation actions the shell owns. */
    interface Callbacks {
        /** The sheet's download affordance opens preferences and requests the pack flow. */
        fun onOpenPerushimDownloadPreferences()

        /** An in-app commentary perek link navigates natively. */
        fun onOpenPerekLink(target: AppLink.Target)
    }

    /** Shell-wired navigation actions. */
    var callbacks: Callbacks? = null

    /** Embedded Compose host of the compact Material 3 bottom sheet. */
    val sheetHost = ComposeView(surface.context)

    /** Latest published feature snapshot, observable by both Compose selector presentations. */
    var sheetSnapshot by mutableStateOf(PerushimReaderSnapshot())
        private set

    /** Durable inline-selection cap rendered in the selector. */
    var sheetSelectionLimit by mutableIntStateOf(preferences.inlineCommentaryLimit)
        private set

    /** Whether the compact selector sheet is logically open. */
    var sheetOpen by mutableStateOf(false)
        private set

    /** Current selector search query shared by the sheet and docked pane. */
    var sheetQuery by mutableStateOf("")
        private set

    /** Shared row-scroll state preserved beneath focus and across presentation changes. */
    val sheetScrollState = ScrollState(0)

    /** One-shot pixel scroll restoration consumed by the Compose sheet host. */
    var pendingSheetScrollRestore by mutableIntStateOf(NO_SCROLL_RESTORE)
        private set

    /** Whether the adaptive shell currently docks commentary beside scripture. */
    var companionPaneActive by mutableStateOf(false)
        private set

    /** Selector interactions shared by the compact sheet and docked companion pane. */
    val selector = Selector()

    internal var onOpenPediaLink: (String) -> Unit = {}

    private val linkRouter = PerushimLinkRouter(
        surface.context,
        onOpenPerek = { callbacks?.onOpenPerekLink(it) },
        onOpenPedia = { onOpenPediaLink(it) },
    )
    private val diagnosticsExporter = PerushimDiagnosticsExporter(notesService)

    /** The focused-pasuk deep-reading presenter and its overlay. */
    internal val focusedPasuk = FocusedPasukPresenter(
        surface = surface,
        preferences = preferences,
        background = background,
        handler = handler,
        displaysProvider = { pasukNum -> feature.currentSnapshot.allDisplaysForPasuk(pasukNum) },
        onLink = { href -> linkRouter.route(href) },
    )

    /** The second validated commentary progress hairline. */
    internal val progressHairline = PerushimProgressHairline(surface, feature)

    init {
        sheetHost.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
        sheetHost.setContent {
            BibleOnSiteTheme {
                PerushimBottomSheetHost(this)
            }
        }
        feature.listener = { publishFeatureState() }
        publishFeatureState()
    }

    /** Starts the generation-stamped commentary load of a committed perek. */
    fun loadPerek(perekId: Int) {
        progressHairline.reset()
        focusedPasuk.hide()
        feature.loadForPerek(perekId)
    }

    /** Toggles the compact sheet; a docked companion pane replaces the affordance. */
    fun toggleSheet() {
        selector.toggle()
    }

    /** Closes the compact sheet through Back without destroying query or scroll state. */
    fun closeSheet(): Boolean = selector.close()

    /** Inline render context of one carousel payload; adjacent pages never receive stale current-perek notes. */
    fun inlineContextFor(perekId: Int): InlinePerushimRenderContext {
        val contentSnapshot = feature.currentSnapshot.takeIf { perekId == surface.displayedPerekId }
        return InlinePerushimRenderContext(
            contentSnapshot = contentSnapshot,
            displaysForPasuk = { pasukNum -> contentSnapshot?.displaysForPasuk(pasukNum).orEmpty() },
            chapterLoadSettled = contentSnapshot?.chapterLoadSettled ?: true,
            bindInputs = InlinePerushimBindInputs(
                fontFactor = preferences.perushFontFactor,
                background = background,
                handler = handler,
                onLink = { href -> linkRouter.route(href) },
                onContentReady = { progressHairline.update() },
            ),
        )
    }

    /** Restores sheet interaction after lifecycle-validated process restoration. */
    fun restoreSheet(state: PerushimSheetInteraction) {
        selector.restore(state.open, state.query, state.listScrollY)
    }

    /** Current interaction-restoration state: open, query, list scroll. */
    fun sheetInteractionState(): PerushimSheetInteraction = PerushimSheetInteraction(
        open = sheetOpen,
        query = sheetQuery,
        listScrollY = pendingSheetScrollRestore.takeIf { it >= 0 } ?: sheetScrollState.value,
    )

    /** Releases feature listeners and retires generation-stamped publication. */
    fun close() {
        feature.close()
    }

    private fun publishFeatureState() {
        val snapshot = feature.currentSnapshot
        sheetSnapshot = snapshot
        sheetSelectionLimit = preferences.inlineCommentaryLimit
        focusedPasuk.overlay.refreshDisplays()
        // Navigation publishes an empty in-flight snapshot before any commentary exists.
        // That snapshot must not re-render every neighboring page on the input-critical path;
        // terminal load and selection publications still invalidate the rows that use them.
        if (snapshot.chapterLoadSettled) {
            surface.refreshPerushimPages()
            progressHairline.rebuildProgress()
        }
    }

    private fun updateChevron() {
        surface.perushimButton.setImageResource(
            if (sheetOpen) R.drawable.ic_perushim_chevron_down else R.drawable.ic_perushim_chevron_up,
        )
    }

    /** Compact-sheet and docked-pane interaction surface. */
    inner class Selector {
        /** Toggles the compact sheet; a docked companion pane replaces the affordance. */
        fun toggle() {
            if (!focusedPasuk.overlay.isShowing && !companionPaneActive) {
                updateOpen(!sheetOpen)
            }
        }

        /** Updates sheet visibility from user affordances, Back, or sheet dismissal. */
        fun updateOpen(open: Boolean) {
            val openAllowed = !focusedPasuk.overlay.isShowing && !companionPaneActive
            val changeAllowed = !open || openAllowed
            if (changeAllowed && sheetOpen != open) {
                sheetOpen = open
                updateChevron()
            }
        }

        /** Closes the compact sheet through Back without destroying query or scroll state. */
        fun close(): Boolean {
            val compactSheetOpen = sheetOpen && !companionPaneActive
            if (compactSheetOpen) {
                updateOpen(false)
            }
            return compactSheetOpen
        }

        /** Marks whether the shell currently docks the selector beside the reader. */
        fun setCompanionPaneActive(active: Boolean) {
            if (companionPaneActive == active) {
                return
            }
            companionPaneActive = active
            surface.perushimButton.visibility = if (active) View.GONE else View.VISIBLE
        }

        /** Checkbox row toggled by either selector presentation. */
        fun togglePerush(perushId: Int) {
            feature.toggleCheckedPerush(perushId)
        }

        /** Search text edited by either selector presentation. */
        fun updateQuery(query: String) {
            sheetQuery = query
        }

        /** The empty-state download affordance navigates to preferences through the shell. */
        fun requestPerushimDownload() {
            callbacks?.onOpenPerushimDownloadPreferences()
        }

        /** Restores sheet presentation after configuration restoration. */
        fun restore(open: Boolean, query: String, scrollY: Int) {
            sheetQuery = query
            pendingSheetScrollRestore = scrollY.coerceAtLeast(0)
            // Restoration owns the logical state even when the adaptive dock is
            // currently suppressing the compact presentation. Otherwise a wide
            // process restore would erase the sheet-open state that a later
            // compact rotation is supposed to bring back.
            sheetOpen = open
            updateChevron()
        }

        /** Consumes the one-shot scroll restoration after the Compose host applies it. */
        fun consumeScrollRestore() {
            pendingSheetScrollRestore = NO_SCROLL_RESTORE
        }

        /** Writes and shares the support diagnostics report exposed by the notes service. */
        fun exportDiagnostics() {
            diagnosticsExporter.export(surface.context)
        }
    }

    private companion object {
        private const val NO_SCROLL_RESTORE = -1
    }
}
