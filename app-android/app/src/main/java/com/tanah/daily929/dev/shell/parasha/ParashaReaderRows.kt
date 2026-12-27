package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.clickable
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.PasukSpanColor
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordKind

/** Renders a single flattened [ParashaDisplayRow] inside the Parasha reader list. */
@Composable
internal fun ParashaRowItem(
    row: ParashaReadingRow,
    rowText: ParashaRowText,
    onOpenPerek: (Int) -> Unit,
) {
    when (val displayRow = row.row) {
        is ParashaDisplayRow.SectionHeader -> SectionHeaderCard(displayRow)
        is ParashaDisplayRow.PerekHeader -> PerekSubheader(displayRow, onOpenPerek)
        is ParashaDisplayRow.AliyahMarker -> AliyahMarkerBadge(displayRow)
        is ParashaDisplayRow.PasukRow -> if (rowText.modes.tikkunKorimEnabled) {
            TikkunPasukRow(displayRow, rowText, row.showPasukNumber)
        } else {
            PasukTextRow(displayRow, rowText, row.showPasukNumber)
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
            for (span in spans) {
                val color = when (span.color) {
                    PasukSpanColor.QRI -> qriColor
                    PasukSpanColor.MASORA_MARK -> markerColor
                    else -> bodyColor
                }
                withStyle(
                    SpanStyle(
                        color = color,
                        fontWeight = if (span.bold) FontWeight.Bold else FontWeight.Normal,
                    ),
                ) {
                    append(span.text)
                }
            }
        }
    }
    Text(
        text = annotated,
        style = pasukRowStyle(rowText),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 2.dp),
    )
}

@Composable
private fun TikkunPasukRow(row: ParashaDisplayRow.PasukRow, rowText: ParashaRowText, showPasukNumber: Boolean) {
    val words = remember(row.pasuk, rowText.inputs, showPasukNumber) {
        val built = TikkunKorimTextBuilder.buildWords(listOf(row.pasuk), false, rowText.inputs, Gematria::toLetters)
        if (showPasukNumber) built else built.drop(1)
    }
    val marksHidden = rowText.modes.tikkunMarksHidden
    val qriColor = MaterialTheme.colorScheme.onSurfaceVariant
    val bodyColor = MaterialTheme.colorScheme.onSurface
    val annotated = remember(words, marksHidden, rowText.fontSp, qriColor, bodyColor) {
        buildAnnotatedString {
            for ((index, word) in words.withIndex()) {
                if (word.kind == TikkunWordKind.TEXT && words.getOrNull(index - 1)?.kind == word.kind) append(' ')
                withStyle(
                    SpanStyle(
                        color = if (word.color == PasukSpanColor.QRI) qriColor else bodyColor,
                        fontSize = (rowText.fontSp * word.fontSizeScale).sp,
                        fontWeight = if (word.bold) FontWeight.Bold else FontWeight.Normal,
                    ),
                ) {
                    append(parashaTikkunWordText(word, marksHidden))
                }
            }
        }
    }
    val toggleLabel = if (marksHidden) "הצגת ניקוד וטעמים" else "הסתרת ניקוד וטעמים"
    Text(
        text = annotated,
        style = pasukRowStyle(rowText),
        modifier = Modifier.fillMaxWidth()
            .clickable(onClickLabel = toggleLabel, onClick = rowText.modes::toggleTikkunMarks)
            .heightIn(min = ROW_MIN_TOUCH_TARGET_DP.dp)
            .padding(vertical = 2.dp),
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
private const val ROW_MIN_TOUCH_TARGET_DP = 48
private const val ROW_LINE_HEIGHT_MULTIPLIER = 1.55f
