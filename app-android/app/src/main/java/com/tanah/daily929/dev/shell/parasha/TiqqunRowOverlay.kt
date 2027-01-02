package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.ScrollRow
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.shell.automationResourceId

/** Transparent row geometry over the drawn column: automation, reader order, and row presses share it. */
@Composable
internal fun TiqqunRowOverlay(
    column: ScrollColumn,
    style: TiqqunPageStyle,
    peekedRow: Int?,
    rowAutomationPrefix: String,
    onRowPress: (rowIndex: Int) -> Unit,
) {
    val rowTexts = remember(column, style.inputs, style.view, peekedRow) {
        column.rows.mapIndexed { index, row ->
            val side = if (style.view == TiqqunView.SCROLL && index != peekedRow) {
                TiqqunSide.WRITTEN
            } else {
                TiqqunSide.POINTED
            }
            tiqqunRowSpokenText(row, side, style.inputs)
        }
    }
    val columnWidth = style.page.letterSize * TIQQUN_COLUMN_EMS
    val rowHeight = style.page.letterSize * TIQQUN_ROW_HEIGHT_EMS
    Box(
        Modifier
            .fillMaxSize()
            .absolutePadding(right = NOTE_MARGIN_DP.dp, top = style.page.letterSize * TOP_MARGIN_EMS),
    ) {
        Column(Modifier.align(AbsoluteAlignment.TopRight).width(columnWidth)) {
            column.rows.forEachIndexed { index, _ ->
                val text = rowTexts[index]
                if (text.isEmpty()) {
                    Spacer(Modifier.height(rowHeight))
                } else {
                    val rowModifier = Modifier
                        .fillMaxWidth()
                        .height(rowHeight)
                        .automationResourceId("$rowAutomationPrefix-${column.number}-$index", text)
                    Box(
                        if (style.view == TiqqunView.BOTH) {
                            rowModifier
                        } else {
                            rowModifier.clickable(onClickLabel = COPY_TOGGLE) { onRowPress(index) }
                        },
                    )
                }
            }
        }
    }
}

/** One row as a screen reader speaks it on [side]. */
internal fun tiqqunRowSpokenText(row: ScrollRow, side: TiqqunSide, inputs: PasukDisplayInputs): String =
    row.blocks.flatten().map { word ->
        if (side == TiqqunSide.POINTED) word.pointedText(inputs) else word.writtenText(inputs)
    }.filter { it.isNotBlank() }.joinToString(" ")

/** The light backing that parts one vocalized peek row from the scroll letters beneath it. */
internal fun DrawScope.drawTiqqunPeekBacking(frame: TiqqunColumnFrame, rowIndex: Int) {
    val horizontalPad = frame.letterSize * PEEK_BACKING_HORIZONTAL_EMS
    val verticalPad = frame.letterSize * PEEK_BACKING_VERTICAL_EMS
    val top = frame.top + frame.rowHeight * rowIndex - verticalPad / 2
    drawRoundRect(
        color = peekBackingShade,
        topLeft = Offset(frame.right - frame.width - horizontalPad, top),
        size = Size(frame.width + horizontalPad * 2, frame.rowHeight + verticalPad),
        cornerRadius = CornerRadius(horizontalPad, horizontalPad),
    )
}

private const val COPY_TOGGLE = "מעבר בין ספר תורה לניקוד וטעמים"
private const val PEEK_BACKING_HORIZONTAL_EMS = 0.22f
private const val PEEK_BACKING_VERTICAL_EMS = 0.12f
private val peekBackingShade = Color(0xFFFFFAEB)
