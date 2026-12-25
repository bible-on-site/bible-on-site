package com.tanah.daily929.dev.reader.ui.perushim

import android.os.Handler
import android.view.View
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import com.tanah.daily929.dev.reader.perushim.PerushimReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.dp
import java.util.concurrent.ExecutorService

/**
 * Composition root and coordinator between the scripture surface and the
 * perushim feature. It wires the cohesive units — sheet window, focused-pasuk
 * presenter, validated commentary hairline, link router, and diagnostics
 * exporter — and fans feature snapshot publications out to all of them.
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

    private val linkRouter = PerushimLinkRouter(surface.context) { target ->
        callbacks?.onOpenPerekLink(target)
    }
    private val diagnosticsExporter = PerushimDiagnosticsExporter(notesService)

    /** The exact automation-identified sheet instance. */
    val sheet = PerushimSheetView(surface.context)

    /** The focused-pasuk deep-reading presenter and its overlay. */
    internal val focusedPasuk = FocusedPasukPresenter(
        surface = surface,
        preferences = preferences,
        background = background,
        handler = handler,
        displaysProvider = { pasukNum -> feature.snapshot().allDisplaysForPasuk(pasukNum) },
        onLink = { href -> linkRouter.route(href) },
    )

    /** The second validated commentary progress hairline. */
    internal val progressHairline = PerushimProgressHairline(surface, feature)

    init {
        sheet.callbacks = object : PerushimSheetView.Callbacks {
            override fun onTogglePerush(perushId: Int) {
                feature.toggleCheckedPerush(perushId)
            }

            override fun onDownloadPerushim() {
                callbacks?.onOpenPerushimDownloadPreferences()
            }

            override fun onExportPerushimLogs() {
                diagnosticsExporter.export(surface.context)
            }

            override fun onOpenChanged(open: Boolean) {
                surface.perushimButton.setImageResource(
                    if (open) R.drawable.ic_perushim_chevron_down else R.drawable.ic_perushim_chevron_up,
                )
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

    /** Toggles the sheet with the reference 33%+90 default height. */
    fun toggleSheet() {
        if (focusedPasuk.overlay.isShowing) {
            return
        }
        sheet.toggle(surface.height, expandedHeight())
    }

    /** Closes the sheet through Back without destroying query or scroll state. */
    fun closeSheet(): Boolean {
        if (!sheet.isOpen) {
            return false
        }
        sheet.toggle(surface.height, expandedHeight())
        return true
    }

    /** Inline render context of one carousel payload; adjacent pages never receive stale current-perek notes. */
    fun inlineContextFor(perekId: Int): InlinePerushimRenderContext = InlinePerushimRenderContext(
        displaysForPasuk = { pasukNum ->
            if (perekId == surface.displayedPerekId) feature.snapshot().displaysForPasuk(pasukNum) else emptyList()
        },
        background = background,
        handler = handler,
        fontFactor = preferences.perushFontFactor,
        onLink = { href -> linkRouter.route(href) },
        onContentReady = { progressHairline.update() },
    )

    /** Refits the open sheet after viewport or toolbar geometry changes. */
    fun resizeSheet() {
        sheet.resize(surface.height, expandedHeight())
    }

    /** Restores sheet presentation after configuration restoration. */
    fun restoreSheet(state: PerushimSheetInteraction) {
        sheet.restoreInteraction(state, surface.height, expandedHeight())
    }

    /** Current interaction-restoration state: open, query, list scroll. */
    fun sheetInteractionState(): PerushimSheetInteraction = sheet.captureInteraction()

    /** Releases feature listeners and retires generation-stamped publication. */
    fun close() {
        feature.close()
    }

    private fun publishFeatureState() {
        sheet.bind(feature.snapshot(), preferences.inlineCommentaryLimit)
        focusedPasuk.overlay.refreshDisplays()
        surface.refreshPerushimPages()
        progressHairline.update()
    }

    private fun expandedHeight(): Int {
        val toolbarHeight = if (surface.topChrome.visibility == View.VISIBLE) {
            surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP)
        } else {
            0
        }
        return (surface.height - toolbarHeight - surface.dp(EXPANDED_TOOLBAR_CLEARANCE_DP)).coerceAtLeast(0)
    }

    private companion object {
        private const val EXPANDED_TOOLBAR_CLEARANCE_DP = 8f
    }
}
