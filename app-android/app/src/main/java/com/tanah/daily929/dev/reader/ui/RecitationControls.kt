package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.recitation.RecitationControlInputs
import com.tanah.daily929.dev.recitation.RecitationControlState
import com.tanah.daily929.dev.recitation.controlState
import com.tanah.daily929.dev.recitation.headerState

/** A play button with its download spinner in one slot. */
internal class RecitationButton(
    context: Context,
    buttonId: Int,
    spinnerId: Int,
    ink: Int = Color.WHITE,
    onClick: () -> Unit,
) : FrameLayout(context) {
    private val button = TextView(context).apply { typeface = Typeface.SANS_SERIF }
    private val spinner = ProgressBar(context)
    private val headphones = context.getDrawable(R.drawable.ic_headphones)?.mutate()?.apply { setTint(ink) }

    init {
        button.id = buttonId
        ProductionAutomation.apply(button, context.resources.getResourceEntryName(buttonId))
        button.textSize = GLYPH_SIZE_SP
        button.setTextColor(ink)
        button.gravity = Gravity.CENTER
        button.foregroundGravity = Gravity.CENTER
        button.announceAsButton()
        button.setOnClickListener { onClick() }
        spinner.id = spinnerId
        ProductionAutomation.apply(spinner, context.resources.getResourceEntryName(spinnerId))
        val padding = dp(SPINNER_PADDING_DP)
        spinner.setPadding(padding, padding, padding, padding)
        spinner.indeterminateDrawable.setTint(ink)
        addView(button, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(spinner, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        visibility = View.GONE
        spinner.visibility = View.GONE
    }

    /** Applies [state]. */
    fun render(state: RecitationControlState) {
        visibility = if (state.visible) View.VISIBLE else View.GONE
        button.visibility = if (state.busy) View.INVISIBLE else View.VISIBLE
        spinner.visibility = if (state.busy) View.VISIBLE else View.GONE
        button.text = when {
            state.pause -> PAUSE_GLYPH
            state.resume -> PLAY_GLYPH
            else -> ""
        }
        button.foreground = headphones.takeIf { !state.pause && !state.resume }
        button.isEnabled = state.enabled
        button.alpha = if (state.enabled) 1f else DISABLED_ALPHA
        button.contentDescription = state.hint
        spinner.contentDescription = "מוריד את הקלטות הספר"
    }

    private companion object {
        private const val PLAY_GLYPH = "▶"
        private const val PAUSE_GLYPH = "❚❚"
        private const val GLYPH_SIZE_SP = 18f
        private const val SPINNER_PADDING_DP = 12f
        private const val DISABLED_ALPHA = 0.4f
    }
}

/** The toolbar and selection-bar play buttons. */
internal class RecitationControls(
    context: Context,
    onHeader: () -> Unit,
    onSelection: () -> Unit,
) {
    /** Toolbar button: the whole chapter. */
    val header = RecitationButton(
        context,
        R.id.HeaderPlayButton,
        R.id.HeaderPlaySpinner,
        onClick = onHeader,
    )

    /** Selection-bar button: the selection, or the chapter with nothing selected. */
    val selection = RecitationButton(
        context,
        R.id.SelectionRecitationButton,
        R.id.SelectionRecitationSpinner,
        onClick = onSelection,
    )

    /** Applies [inputs] to both buttons. */
    fun render(inputs: RecitationControlInputs) {
        header.render(inputs.headerState())
        selection.render(inputs.controlState())
    }
}
