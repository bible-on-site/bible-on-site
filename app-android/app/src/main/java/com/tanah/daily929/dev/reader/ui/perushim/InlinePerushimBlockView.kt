package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.os.Build
import android.text.method.LinkMovementMethod
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.reader.ui.dp
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

/**
 * One inline commentary block. The fixed-height loading slot holds the row
 * until HTML materializes; neither the perush name nor stale content can flash
 * alone, and a detach/rebind serial retires any late background publication.
 */
class InlinePerushimBlockView(
    context: Context,
) : LinearLayout(context) {
    private val loadingSlot = FrameLayout(context)
    private val contentColumn = LinearLayout(context)
    private val nameView = alHeperekTextView(context, AlHeperekFace.Bold)
    private val contentView = alHeperekTextView(context)
    private var loadSerial = 0

    /** Perush identity used by the commentary progress measurement. */
    var perushId: Int = 0
        private set

    /** Pasuk identity of this block, assigned by the page while it is inserted. */
    var pasukNum: Int = 0

    /**
     * Automation id carried by the perush-name view. Inline rows keep the
     * `InlinePerushName` default; the focused-pasuk overlay retags its rows
     * with `FocusedPerushName` to match the reference automation contract.
     */
    var nameAutomationId: Int = R.id.InlinePerushName
        set(value) {
            field = value
            applyNameAutomation()
        }

    /** Whether final content is visible; loading slots never fabricate progress shares. */
    var contentReady: Boolean = false
        private set

    /** The exact HTML-content view whose passed-top fraction the reference measures. */
    fun progressMeasurementTarget(): View = contentView

    init {
        orientation = VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        contentColumn.orientation = VERTICAL
        contentColumn.visibility = View.GONE
        applyNameAutomation()
        applyTheme()
        nameView.textDirection = View.TEXT_DIRECTION_RTL
        contentView.textDirection = View.TEXT_DIRECTION_RTL
        contentView.movementMethod = LinkMovementMethod.getInstance()
        contentView.setLineSpacing(0f, COMMENTARY_LINE_HEIGHT_MULTIPLIER)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Compile-time inlining keeps the API-29 constant holder off the API 26-28 runtime path.
            contentView.justificationMode = android.graphics.text.LineBreaker.JUSTIFICATION_MODE_INTER_WORD
        }
        val spinner = ProgressBar(context)
        loadingSlot.addView(
            spinner,
            FrameLayout.LayoutParams(dp(LOADING_SPINNER_SIZE_DP), dp(LOADING_SPINNER_SIZE_DP), Gravity.CENTER),
        )
        contentColumn.addView(nameView)
        contentColumn.addView(contentView)
        addView(loadingSlot, LayoutParams(LayoutParams.MATCH_PARENT, dp(LOADING_SLOT_HEIGHT_DP)))
        addView(contentColumn, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    private fun applyNameAutomation() {
        nameView.id = nameAutomationId
        ProductionAutomation.apply(
            nameView,
            if (nameAutomationId == R.id.FocusedPerushName) "FocusedPerushName" else "InlinePerushName",
        )
    }

    private fun applyTheme() {
        val dark = ReaderTheme.isDark(context)
        nameView.setTextColor(
            if (dark) CommentaryHtmlRenderer.PERUSH_NAME_DARK else CommentaryHtmlRenderer.PERUSH_NAME_LIGHT,
        )
        contentView.setTextColor(
            if (dark) CommentaryHtmlRenderer.COMMENTARY_TEXT_DARK else CommentaryHtmlRenderer.COMMENTARY_TEXT_LIGHT,
        )
    }

    /** Binds [display] and starts its blocking loader on the inputs' background executor. */
    fun bind(display: PerushNoteDisplay, inputs: InlinePerushimBindInputs) {
        val serial = ++loadSerial
        perushId = display.perushId
        contentReady = false
        applyTheme()
        nameView.text = display.perushName
        nameView.textSize = (PERUSH_NAME_BASE_SP * inputs.fontFactor).toFloat()
        contentView.textSize = (PERUSH_CONTENT_BASE_SP * inputs.fontFactor).toFloat()
        contentView.text = ""
        loadingSlot.visibility = View.VISIBLE
        contentColumn.visibility = View.GONE
        inputs.background.execute {
            val result = loadContents(display)
            inputs.handler.post {
                publishIfCurrent(serial, result, inputs.onLink)
                if (serial == loadSerial) {
                    contentView.post {
                        if (serial == loadSerial) {
                            inputs.onContentReady()
                        }
                    }
                }
            }
        }
    }

    /** Retires in-flight publication when the row leaves the window. */
    override fun onDetachedFromWindow() {
        loadSerial++
        super.onDetachedFromWindow()
    }

    private fun loadContents(display: PerushNoteDisplay): List<String> = try {
        display.contentLoader?.invoke() ?: display.noteContents
    } catch (ex: InvalidPerushNoteBlobException) {
        // Deliberate failure boundary: one corrupt commentary cell degrades without affecting scripture.
        System.err.println("Perush content decode failed: ${ex.message}")
        listOf("לא ניתן לטעון את הפירוש")
    }

    private fun publishIfCurrent(serial: Int, contents: List<String>, onLink: (String) -> Unit) {
        if (serial != loadSerial) {
            return
        }
        val dark = ReaderTheme.isDark(context)
        applyTheme()
        contentView.text = CommentaryHtmlRenderer.render(context, contents.joinToString(" "), onLink, dark)
        loadingSlot.visibility = View.GONE
        contentColumn.visibility = View.VISIBLE
        contentReady = true
    }

    private companion object {
        private const val LOADING_SLOT_HEIGHT_DP = 36f
        private const val LOADING_SPINNER_SIZE_DP = 20f
        private const val PERUSH_NAME_BASE_SP = 14.0
        private const val PERUSH_CONTENT_BASE_SP = 18.0
        private const val COMMENTARY_LINE_HEIGHT_MULTIPLIER = 1.4f
    }
}
