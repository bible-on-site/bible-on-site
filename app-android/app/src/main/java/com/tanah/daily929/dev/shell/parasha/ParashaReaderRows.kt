package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.PasukSpanColor
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordKind
import com.tanah.daily929.dev.reader.ui.TikkunFlowView
import com.tanah.daily929.dev.reader.ui.appendScriptureSpans
import com.tanah.daily929.dev.shell.automationResourceId

/** Renders one item inside the Parasha reader list. */
@Composable
internal fun ParashaRowItem(
    row: ParashaReadingItem,
    rowText: ParashaRowText,
    selection: ParashaSelection,
    onOpenPerek: (Int) -> Unit,
) {
    when (row) {
        is ParashaTikkunRun -> TikkunScriptureFlow(row, rowText)
        is ParashaReadingRow -> when (val displayRow = row.row) {
            is ParashaDisplayRow.SectionHeader -> SectionHeaderCard(displayRow)
            is ParashaDisplayRow.PerekHeader -> PerekSubheader(displayRow, onOpenPerek)
            is ParashaDisplayRow.AliyahMarker -> AliyahMarkerBadge(displayRow)
            is ParashaDisplayRow.PasukRow -> PasukTextRow(displayRow, rowText, row.showPasukNumber, selection)
        }
    }
}

@Composable
private fun SectionHeaderCard(row: ParashaDisplayRow.SectionHeader) {
    val containerColor = if (row.isHaftara) {
        MaterialTheme.colorScheme.secondaryContainer
    } else {
        MaterialTheme.colorScheme.primaryContainer
    }
    val contentColor = if (row.isHaftara) {
        MaterialTheme.colorScheme.onSecondaryContainer
    } else {
        MaterialTheme.colorScheme.onPrimaryContainer
    }
    Surface(
        shape = MaterialTheme.shapes.medium,
        color = containerColor,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 6.dp),
    ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            Text(
                text = row.title,
                style = MaterialTheme.typography.titleMedium,
                color = contentColor,
                modifier = Modifier.semantics { heading() },
            )
            if (row.rangeSummary.isNotEmpty()) {
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = row.rangeSummary,
                    style = MaterialTheme.typography.bodySmall,
                    color = contentColor,
                )
            }
        }
    }
}

@Composable
private fun PerekSubheader(
    row: ParashaDisplayRow.PerekHeader,
    onOpenPerek: (Int) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = row.label,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.semantics { heading() },
        )
        TextButton(
            onClick = { onOpenPerek(row.perekId) },
            modifier = Modifier.heightIn(min = ROW_MIN_TOUCH_TARGET_DP.dp),
        ) {
            Text(COPY_OPEN_PEREK)
        }
    }
}

@Composable
private fun AliyahMarkerBadge(row: ParashaDisplayRow.AliyahMarker) {
    Surface(
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = row.text,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

@Composable
private fun PasukTextRow(
    row: ParashaDisplayRow.PasukRow,
    rowText: ParashaRowText,
    showPasukNumber: Boolean,
    selection: ParashaSelection,
) {
    val bodyColor = MaterialTheme.colorScheme.onSurface
    val qriColor = MaterialTheme.colorScheme.onSurfaceVariant
    val markerColor = MaterialTheme.colorScheme.primary
    val annotated = remember(row.pasuk, rowText.inputs, bodyColor, qriColor, markerColor, showPasukNumber) {
        val spans = PasukDisplaySpans.build(row.pasuk, rowText.inputs, recitingSegment = null, selected = false)
        buildAnnotatedString {
            if (showPasukNumber) {
                withStyle(SpanStyle(color = markerColor, fontWeight = FontWeight.SemiBold)) {
                    append(Gematria.toLetters(row.pasuk.pasukNum))
                    append(' ')
                }
            }
            appendScriptureSpans(spans) { span ->
                if (span.color == null && !span.bold) {
                    null
                } else {
                    val color = when (span.color) {
                        PasukSpanColor.QRI -> qriColor
                        PasukSpanColor.MASORA_MARK -> markerColor
                        else -> bodyColor
                    }
                    SpanStyle(
                        color = color,
                        fontWeight = if (span.bold) FontWeight.Bold else FontWeight.Normal,
                    )
                }
            }
        }
    }
    Text(
        text = annotated,
        style = pasukRowStyle(rowText),
        color = bodyColor,
        modifier = Modifier
            .fillMaxWidth()
            .pasukSelection(row, selection)
            .padding(vertical = 2.dp),
    )
}

/** Long press starts a selection; while one is active a tap toggles. */
@Composable
private fun Modifier.pasukSelection(row: ParashaDisplayRow.PasukRow, selection: ParashaSelection): Modifier {
    val isSelected = row in selection
    val background = if (isSelected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent
    return background(background)
        .combinedClickable(
            onLongClickLabel = COPY_SELECT_PASUK,
            onLongClick = { selection.toggle(row) },
            onClick = { if (selection.isActive) selection.toggle(row) },
        )
        .semantics { selected = isSelected }
        .automationResourceId("ParashaPasukRow")
}

@Composable
private fun TikkunScriptureFlow(run: ParashaTikkunRun, rowText: ParashaRowText) {
    val words = remember(run, rowText.inputs) { run.words(rowText.inputs) }
    val marksHidden = rowText.modes.tikkunMarksHidden
    val spokenText = remember(words, marksHidden) {
        words.joinToString(" ") { parashaTikkunWordText(it, marksHidden) }
    }
    AndroidView(
        factory = ::TikkunFlowView,
        modifier = Modifier.fillMaxWidth().heightIn(min = ROW_MIN_TOUCH_TARGET_DP.dp),
        update = { flow ->
            flow.contentDescription = spokenText
            flow.setOnClickListener { rowText.modes.toggleTikkunMarks() }
            flow.render(words, marksHidden, rowText.fontSp.toDouble() / TIKKUN_BASE_FONT_SP)
        },
    )
}

internal fun parashaTikkunWordText(word: TikkunWord, marksHidden: Boolean): String = when (word.kind) {
    TikkunWordKind.PTUHA -> "\n"
    TikkunWordKind.STUMA -> "\u2003\u2003\u2003"
    TikkunWordKind.TEXT -> if (marksHidden) TikkunKorimTextBuilder.stripMarks(word.text) else word.text
}

@Composable
private fun pasukRowStyle(rowText: ParashaRowText) = MaterialTheme.typography.bodyLarge.copy(
    fontSize = rowText.fontSp.sp,
    lineHeight = (rowText.fontSp * ROW_LINE_HEIGHT_MULTIPLIER).sp,
    letterSpacing = rowText.letterSpacingSp.sp,
)

private const val COPY_OPEN_PEREK = "פתח פרק"
private const val COPY_SELECT_PASUK = "בחירת פסוק"
private const val ROW_MIN_TOUCH_TARGET_DP = 48
private const val ROW_LINE_HEIGHT_MULTIPLIER = 1.55f
private const val TIKKUN_BASE_FONT_SP = 18.0
