package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.os.Handler
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.method.LinkMovementMethod
import android.text.style.ClickableSpan
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.RecitationButton
import com.tanah.daily929.dev.recitation.RecitationControlState
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.dp
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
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

    /** The focused play button. */
    val onPlayPasuk: (Pasuk) -> Unit,

    /** A tapped word, by pasuk and canonical segment. */
    val onPlayWord: (Int, Int) -> Unit,
)

/** The recitation affordances of the focused pasuk. */
class FocusedRecitation(
    /** Whether the whole pasuk can play. */
    val canPlayPasuk: Boolean,

    /** Whether words are tap targets. */
    val canPlayWords: Boolean,

    /** The play button, null while recitation is not offered. */
    val button: FocusedPlayState?,
)

/** The focused play button's state. */
class FocusedPlayState(
    /** Whether a pack download replaces the button. */
    val busy: Boolean,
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
 */
class FocusedPasukOverlayView(
    context: Context,
    private val runtime: FocusedPasukRuntime,
) : ScrollView(context) {
    private val contentColumn = LinearLayout(context)
    private val sourceView = alHeperekTextView(context, AlHeperekFace.Bold)
    private val pasukView = alHeperekTextView(context)
    /** The pasuk on screen, null while hidden. */
    var pasuk: Pasuk? = null
        private set

    private val playButton = RecitationButton(
        context,
        R.id.FocusedPlayButton,
        R.id.FocusedPlaySpinner,
        ink = ReaderTheme.primaryInk(ReaderTheme.isDark(context)),
        onClick = { pasuk?.let(runtime.onPlayPasuk) },
    )
    private val hintView = alHeperekTextView(context)
    private var recitingSegment: Int? = null
    private var wordsPlayable = false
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
        recitingSegment = null
    }

    /** Applies the recitation affordances. */
    fun renderRecitation(recitation: FocusedRecitation) {
        val button = recitation.button
        playButton.render(
            RecitationControlState(
                visible = button != null,
                enabled = recitation.canPlayPasuk && button?.busy == false,
                busy = button?.busy == true,
                pause = false,
                hint = "השמעת הפסוק",
            ),
        )
        wordsPlayable = recitation.canPlayWords
        hintView.visibility = if (wordsPlayable || button?.busy == true) View.VISIBLE else View.GONE
        hintView.text = if (button?.busy == true) "מוריד את הקלטות הספר..." else "הקישו על מילה כדי לשמוע אותה."
        renderPasuk()
    }

    /** Highlights the sounding segment. */
    fun showReciting(segment: Int?) {
        if (segment != recitingSegment) {
            recitingSegment = segment
            renderPasuk()
        }
    }

    private fun buildHeader() {
        sourceView.textSize = SOURCE_TEXT_SIZE_SP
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
        hintView.id = R.id.FocusedRecitationHint
        ProductionAutomation.apply(hintView, "FocusedRecitationHint")
        hintView.textDirection = View.TEXT_DIRECTION_RTL
        hintView.textSize = HINT_TEXT_SIZE_SP
        hintView.visibility = View.GONE
        contentColumn.addView(hintView)
        contentColumn.addView(playButton, LinearLayout.LayoutParams(dp(PLAY_BUTTON_SIZE_DP), dp(PLAY_BUTTON_SIZE_DP)))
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
        val rendered = PasukTextRenderer.render(
            context = context,
            pasuk = currentPasuk,
            inputs = currentTypography.displayInputs,
            style = PasukRenderStyle(
                fontSizeSp = fontSizeSp,
                markerSizeSp = fontSizeSp * MARKER_SIZE_RATIO,
                showMarker = true,
                selected = false,
                palette = PasukRenderStyle.Palette(dark = dark, bodyInk = bodyInk),
                emphasis = PasukRenderStyle.Emphasis(recitingSegment = recitingSegment),
            ),
        )
        if (wordsPlayable) {
            linkWords(rendered, currentPasuk, currentTypography.displayInputs, runtime.onPlayWord)
        }
        pasukView.text = rendered
        pasukView.movementMethod = if (wordsPlayable) LinkMovementMethod.getInstance() else null
    }

    private fun applyTheme() {
        val dark = ReaderTheme.isDark(context)
        setBackgroundColor(ReaderTheme.pageBackground(dark))
        hintView.setTextColor(ReaderTheme.bodyInk(dark))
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
        private const val HEADER_CHILD_COUNT = 4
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
        private const val HINT_TEXT_SIZE_SP = 13f
        private const val PLAY_BUTTON_SIZE_DP = 48f
    }
}

private fun linkWords(
    text: SpannableStringBuilder,
    shown: Pasuk,
    inputs: PasukDisplayInputs,
    onPlayWord: (Int, Int) -> Unit,
) {
    val afterMarker = Gematria.toLetters(shown.pasukNum).length + 1
    for ((segment, range) in PasukDisplaySpans.qriRanges(shown, inputs, text.toString(), afterMarker)) {
        val span = object : ClickableSpan() {
            override fun onClick(widget: View) = onPlayWord(shown.pasukNum, segment)

            // Scripture ink, not link styling.
            override fun updateDrawState(ds: TextPaint) = Unit
        }
        text.setSpan(span, range.first, range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}
