package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.graphics.Typeface
import android.os.Handler
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.dp
import java.util.concurrent.Executor

/** One-time runtime edge wiring of the focused overlay — injected while the surface lives. */
class FocusedPasukRuntime(
    /** Every commentary display of one pasuk, independent of inline checkbox state. */
    val perushimProvider: (Int) -> List<PerushNoteDisplay>,

    /** Background executor where blocking compressed-note inflation runs. */
    val loadExecutor: Executor,

    /** Main-lane publication handler. */
    val mainHandler: Handler,

    /** Conservative commentary-link router. */
    val linkHandler: (String) -> Unit,
)

/** Live typography inputs of the focused surface — re-applied on every display-input change. */
class FocusedPasukTypography(
    /** The display-transform inputs — masking and taamim variants. */
    val displayInputs: PasukDisplayInputs,

    /** Scripture font factor of the focused pasuk. */
    val pasukFontFactor: Double,

    /** Commentary font factor — master factor × the perush percent. */
    val commentaryFontFactor: Double,

    /** Reading letter spacing in dips. */
    val readingLetterSpacing: Double,
)

/**
 * Full-screen deep-reading surface of one pasuk. It intentionally lists every
 * commentary available for the pasuk, independent of inline checkbox state.
 * Native recitation controls are omitted because the Android recitation slice
 * does not exist yet; fabricating disabled playback affordances would be less
 * honest than limiting this overlay to the implemented reading surfaces.
 */
class FocusedPasukOverlayView(
    context: Context,
    private val runtime: FocusedPasukRuntime,
) : ScrollView(context) {
    private val contentColumn = LinearLayout(context)
    private val sourceView = TextView(context)
    private val pasukView = TextView(context)
    private var pasuk: Pasuk? = null
    private var sourceText = ""
    private var typography: FocusedPasukTypography? = null

    /** Whether the overlay is currently visible. */
    var isShowing: Boolean = false
        private set

    /** Focused pasuk number while visible, null-equivalent zero otherwise. */
    var focusedPasukNum: Int = 0
        private set

    init {
        id = R.id.FocusedPasukOverlay
        ProductionAutomation.apply(this, "FocusedPasukOverlay")
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        applyTheme()
        visibility = View.GONE
        isClickable = true
        isFocusable = true
        contentColumn.orientation = LinearLayout.VERTICAL
        contentColumn.id = R.id.FocusedPerushimCollection
        ProductionAutomation.apply(contentColumn, "FocusedPerushimCollection")
        contentColumn.setPadding(
            dp(CONTENT_HORIZONTAL_PADDING_DP),
            dp(CONTENT_TOP_PADDING_DP),
            dp(CONTENT_HORIZONTAL_PADDING_DP),
            dp(CONTENT_BOTTOM_PADDING_DP),
        )
        buildHeader()
        addView(contentColumn, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    /** Shows [focusedPasuk] with [typography] and binds the live display provider. */
    fun show(focusedPasuk: Pasuk, pasukSource: String, typography: FocusedPasukTypography) {
        pasuk = focusedPasuk
        sourceText = pasukSource
        this.typography = typography
        focusedPasukNum = focusedPasuk.pasukNum
        renderPasuk()
        refreshDisplays()
        visibility = View.VISIBLE
        isShowing = true
    }

    /** Updates live typography inputs and re-renders scripture plus commentary rows. */
    fun refreshPresentation(typography: FocusedPasukTypography) {
        this.typography = typography
        renderPasuk()
        refreshDisplays()
    }

    /** Rebuilds commentary rows when notes finish loading or display inputs change. */
    fun refreshDisplays() {
        val currentPasuk = pasuk ?: return
        while (contentColumn.childCount > HEADER_CHILD_COUNT) {
            contentColumn.removeViewAt(contentColumn.childCount - 1)
        }
        for (display in runtime.perushimProvider(currentPasuk.pasukNum)) {
            contentColumn.addView(createBlock(display))
        }
    }

    /** Hides the surface; sheet state beneath it remains untouched. */
    fun hide() {
        visibility = View.GONE
        isShowing = false
        focusedPasukNum = 0
        pasuk = null
    }

    private fun buildHeader() {
        sourceView.textSize = SOURCE_TEXT_SIZE_SP
        sourceView.typeface = Typeface.DEFAULT_BOLD
        sourceView.setTextColor(CommentaryHtmlRenderer.PERUSH_NAME_LIGHT)
        sourceView.textDirection = View.TEXT_DIRECTION_RTL
        contentColumn.addView(sourceView)
        pasukView.id = R.id.FocusedPasukText
        ProductionAutomation.apply(pasukView, "FocusedPasukText")
        pasukView.textDirection = View.TEXT_DIRECTION_RTL
        pasukView.setTextIsSelectable(true)
        pasukView.setLineSpacing(0f, PASUK_LINE_HEIGHT_MULTIPLIER)
        val pasukParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(PASUK_TOP_MARGIN_DP)
            bottomMargin = dp(PASUK_BOTTOM_MARGIN_DP)
        }
        contentColumn.addView(pasukView, pasukParams)
    }

    private fun renderPasuk() {
        val currentPasuk = pasuk ?: return
        val currentTypography = typography ?: return
        applyTheme()
        sourceView.text = sourceText
        val fontSizeSp = (PASUK_BASE_SP * currentTypography.pasukFontFactor).toFloat()
        val dark = ReaderTheme.isDark(context)
        val bodyInk = ReaderTheme.bodyInk(dark)
        PasukTextRenderer.applyScriptureTypography(
            pasukView,
            fontSizeSp,
            currentTypography.readingLetterSpacing,
            bodyInk,
        )
        pasukView.text = PasukTextRenderer.render(
            pasuk = currentPasuk,
            inputs = currentTypography.displayInputs,
            style = PasukRenderStyle(
                fontSizeSp = fontSizeSp,
                markerSizeSp = fontSizeSp * MARKER_SIZE_RATIO,
                showMarker = true,
                selected = false,
                dark = dark,
                bodyInk = bodyInk,
            ),
        )
    }

    private fun applyTheme() {
        val dark = ReaderTheme.isDark(context)
        setBackgroundColor(ReaderTheme.pageBackground(dark))
        sourceView.setTextColor(
            if (dark) CommentaryHtmlRenderer.PERUSH_NAME_DARK else CommentaryHtmlRenderer.PERUSH_NAME_LIGHT,
        )
    }

    private fun createBlock(display: PerushNoteDisplay): View {
        val block = InlinePerushimBlockView(context)
        block.nameAutomationId = R.id.FocusedPerushName
        val currentTypography = typography
        if (currentTypography != null) {
            block.bind(
                display,
                InlinePerushimBindInputs(
                    fontFactor = currentTypography.commentaryFontFactor,
                    background = runtime.loadExecutor,
                    handler = runtime.mainHandler,
                    onLink = { href -> runtime.linkHandler(href) },
                ),
            )
            block.setPadding(0, dp(BLOCK_VERTICAL_PADDING_DP), 0, dp(BLOCK_VERTICAL_PADDING_DP))
        }
        return block
    }

    private companion object {
        private const val HEADER_CHILD_COUNT = 2
        private const val PASUK_BASE_SP = 18.0
        private const val MARKER_SIZE_RATIO = 16f / 18f
        private const val PASUK_LINE_HEIGHT_MULTIPLIER = 1.4f
        private const val CONTENT_HORIZONTAL_PADDING_DP = 20f
        private const val CONTENT_TOP_PADDING_DP = 16f
        private const val CONTENT_BOTTOM_PADDING_DP = 24f
        private const val SOURCE_TEXT_SIZE_SP = 18f
        private const val PASUK_TOP_MARGIN_DP = 12f
        private const val PASUK_BOTTOM_MARGIN_DP = 8f
        private const val BLOCK_VERTICAL_PADDING_DP = 8f
    }
}
