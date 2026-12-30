package com.tanah.daily929.dev.reader.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.model.ShareCopyComposition
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

internal fun readerCopyText(source: String, pesukim: List<Pasuk>, inputs: PasukDisplayInputs): String =
    ShareCopyComposition.formatPerekText(source, pesukim, inputs.masking, inputs.taamim, inputs.taamimMode)

internal fun readerShareText(source: String, pesukim: List<Pasuk>, inputs: PasukDisplayInputs, url: String): String {
    if (pesukim.isEmpty()) return ""
    return ShareCopyComposition.appendToSharedText(readerCopyText(source, pesukim, inputs), url)
}

/**
 * The selection chrome — the bar that replaces the floating toolbar in
 * selection mode (back-to-clear, count, copy, share) plus the copy/share
 * composition actions. Extracted from the surface so selection carries its
 * own cohesion; the bar never exists in tikkun mode, where taps toggle marks
 * instead.
 */
internal class SelectionChromeController(
    private val surface: PerekReaderSurface,
) {
    private val context = surface.context

    /** Builds the bar's static structure. */
    fun build() {
        val bar = surface.selectionBarFrame
        bar.id = R.id.SelectionBar
        ProductionAutomation.apply(bar, "SelectionBar")
        bar.orientation = LinearLayout.HORIZONTAL
        bar.setBackgroundColor(ReaderTheme.selectionBackground(ReaderTheme.isDark(context)))
        bar.gravity = Gravity.CENTER_VERTICAL
        val back = TextView(context).apply {
            typeface = Typeface.SANS_SERIF
            id = R.id.SelectionBackButton
            ProductionAutomation.apply(this, "SelectionBackButton")
            text = "←"
            contentDescription = "ניקוי הבחירה"
            textSize = 22f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            announceAsButton()
            setOnClickListener { surface.navigation.clearAllSelections() }
        }
        bar.addView(
            back,
            LinearLayout.LayoutParams(
                surface.dp(PerekReaderSurface.CHROME_ACTION_WIDTH_DP),
                surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP),
            ),
        )
        surface.selectionCountLabel.textSize = SELECTION_COUNT_TEXT_SIZE_SP
        surface.selectionCountLabel.setTextColor(Color.WHITE)
        surface.selectionCountLabel.gravity = Gravity.CENTER_VERTICAL
        surface.selectionCountLabel.id = R.id.SelectionCountLabel
        ProductionAutomation.apply(surface.selectionCountLabel, "SelectionCountLabel")
        bar.addView(
            surface.selectionCountLabel,
            LinearLayout.LayoutParams(0, surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP), 1f),
        )
        bar.addView(
            surface.recitation.controls.selection,
            LinearLayout.LayoutParams(
                surface.dp(PerekReaderSurface.CHROME_ACTION_WIDTH_DP),
                surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP),
            ),
        )
        bar.addView(selectionAction("העתק", R.id.SelectionCopyButton) { copySelection() })
        bar.addView(selectionAction("שתף", R.id.SelectionShareButton) { shareSelection() })
    }

    /** Reflects the selection state — the bar owns the top edge while selection lives. */
    fun refreshSelectionBar() {
        val selecting = surface.controller.selectionActive
        if (selecting || surface.recitation.ownsBar) {
            surface.selectionBarFrame.visibility = View.VISIBLE
            surface.topChrome.visibility = View.GONE
            surface.selectionCountLabel.text = if (selecting) {
                "${surface.controller.selectedPasukNums.size} פסוקים נבחרו"
            } else {
                "קריינות"
            }
            for (id in listOf(R.id.SelectionCopyButton, R.id.SelectionShareButton)) {
                surface.selectionBarFrame.findViewById<View>(id)?.visibility =
                    if (selecting) View.VISIBLE else View.GONE
            }
        } else {
            surface.selectionBarFrame.visibility = View.GONE
            if (surface.chromeVisible && !surface.fullscreen) {
                surface.topChrome.visibility = View.VISIBLE
            }
        }
        ReaderProgressPlacement.update(surface)
    }

    private fun selectionAction(label: String, viewId: Int, action: () -> Unit): TextView {
        val button = alHeperekTextView(context)
        button.id = viewId
        ProductionAutomation.apply(button, context.resources.getResourceEntryName(viewId))
        button.text = label
        button.contentDescription = label
        button.textSize = SELECTION_ACTION_TEXT_SIZE_SP
        button.setTextColor(Color.WHITE)
        button.gravity = Gravity.CENTER
        button.announceAsButton()
        button.setPadding(
            surface.dp(SELECTION_ACTION_HORIZONTAL_PADDING_DP),
            0,
            surface.dp(SELECTION_ACTION_HORIZONTAL_PADDING_DP),
            0,
        )
        button.setOnClickListener { action() }
        button.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP),
        )
        return button
    }

    /** The selected pesukim of the loaded chapter in pasuk order. */
    private fun selectedPesukim(): List<Pasuk> {
        val state = surface.controller.loads.loadState(surface.displayedPerekId)
            as? PerekReaderController.LoadState.Loaded
            ?: return emptyList()
        val selected = surface.controller.selectedPasukNums
        return state.payload.pesukim.filter { selected.contains(it.pasukNum) }
    }

    /** Composes the share payload exactly like the reference — body plus one URL line. */
    private fun composeSharedText(): String {
        val pesukim = selectedPesukim()
        if (pesukim.isEmpty()) {
            return ""
        }
        val state = surface.controller.loads.loadState(surface.displayedPerekId)
            as? PerekReaderController.LoadState.Loaded
        val url = ShareCopyComposition.forPerekSelection(
            surface.displayedPerekId,
            surface.controller.selectedPasukNums,
            state?.payload?.pesukim?.size ?: pesukim.size,
        )
        return formatShare(pesukim, url)
    }

    private fun formatShare(pesukim: List<Pasuk>, url: String): String =
        readerShareText(
            surface.controller.perekSource(surface.displayedPerekId),
            pesukim,
            surface.controller.modes.displayInputs(),
            url,
        )

    fun shareChapter() {
        val perekId = surface.displayedPerekId
        val chapter = surface.controller.loads.loadState(perekId) as? PerekReaderController.LoadState.Loaded ?: return
        share(formatShare(chapter.payload.pesukim, ShareCopyComposition.forPerek(perekId)))
    }

    private fun copySelection() {
        val text = readerCopyText(
            surface.controller.perekSource(surface.displayedPerekId),
            selectedPesukim(),
            surface.controller.modes.displayInputs(),
        )
        if (text.isEmpty()) {
            return
        }
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText(CLIP_LABEL, text))
        Toast.makeText(context, "הועתק", Toast.LENGTH_SHORT).show()
        surface.controller.clearSelection()
    }

    private fun shareSelection() {
        share(composeSharedText())
    }

    private fun share(text: String) {
        if (text.isEmpty()) {
            return
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, null))
    }

    /** Selection constants. */
    private companion object {
        /** The clipboard label of copied scripture. */
        private const val CLIP_LABEL = "תנך"

        /** Selection-count text size. */
        private const val SELECTION_COUNT_TEXT_SIZE_SP = 16f

        /** Selection action text size. */
        private const val SELECTION_ACTION_TEXT_SIZE_SP = 15f

        /** Horizontal padding around one selection action. */
        private const val SELECTION_ACTION_HORIZONTAL_PADDING_DP = 12f
    }
}
