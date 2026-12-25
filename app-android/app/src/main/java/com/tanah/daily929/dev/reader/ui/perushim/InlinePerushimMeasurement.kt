package com.tanah.daily929.dev.reader.ui.perushim

import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView

/**
 * Viewport measurement of realized inline commentary blocks. Only attached,
 * fully published blocks contribute interpolation; a block still in its fixed
 * loading slot collapses the anchor pasuk's interpolation to the pasuk
 * boundary rather than fabricating progress.
 */
internal object InlinePerushimMeasurement {
    /**
     * Measures visible shares of the fully published inline commentary blocks
     * of [anchorPasukNum]. Null means at least one block is still in its fixed
     * loading slot; the progress axis must remain at the pasuk boundary rather
     * than fabricate interpolation.
     */
    fun measure(
        rowsColumn: LinearLayout,
        column: LinearLayout,
        scrollView: ScrollView,
        anchorPasukNum: Int,
    ): Map<Int, Double>? {
        val blocks = mutableListOf<InlinePerushimBlockView>()
        collectInlineBlocks(rowsColumn, blocks)
        val anchorBlocks = blocks.filter { it.pasukNum == anchorPasukNum }
        return when {
            anchorBlocks.isEmpty() -> emptyMap()
            anchorBlocks.any { !it.contentReady || it.height <= 0 } -> null
            else -> measureFractions(anchorBlocks, rowsColumn, column, scrollView)
        }
    }

    private fun measureFractions(
        anchorBlocks: List<InlinePerushimBlockView>,
        rowsColumn: LinearLayout,
        column: LinearLayout,
        scrollView: ScrollView,
    ): Map<Int, Double> {
        val viewportTop = scrollView.scrollY
        val result = mutableMapOf<Int, Double>()
        for (block in anchorBlocks) {
            val target = block.progressMeasurementTarget()
            if (target.height <= 0) {
                continue
            }
            val top = readingTopOf(target, rowsColumn, column)
            val share = (viewportTop - top).toDouble() / target.height
            result[block.perushId] = share.coerceIn(0.0, 1.0)
        }
        return result
    }

    private fun collectInlineBlocks(parent: View, output: MutableList<InlinePerushimBlockView>) {
        if (parent is InlinePerushimBlockView) {
            output += parent
            return
        }
        val group = parent as? ViewGroup ?: return
        for (index in 0 until group.childCount) {
            collectInlineBlocks(group.getChildAt(index), output)
        }
    }

    private fun readingTopOf(view: View, rowsColumn: LinearLayout, column: LinearLayout): Int {
        var top = view.top
        var current = view.parent as? View
        while (current != null && current != rowsColumn) {
            top += current.top
            current = current.parent as? View
        }
        return top + rowsColumn.top + column.top
    }
}
