package com.tanah.daily929.dev.shell.parasha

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
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.PasukSpanColor

/** Renders a single flattened [ParashaDisplayRow] inside the Parasha reader list. */
@Composable
internal fun ParashaRowItem(
    row: ParashaDisplayRow,
    displayInputs: PasukDisplayInputs,
    pasukFontSp: Float,
    letterSpacingSp: Float,
    onOpenPerek: (Int) -> Unit,
) {
    when (row) {
        is ParashaDisplayRow.SectionHeader -> SectionHeaderCard(row)
        is ParashaDisplayRow.PerekHeader -> PerekSubheader(row, onOpenPerek)
        is ParashaDisplayRow.AliyahMarker -> AliyahMarkerBadge(row)
        is ParashaDisplayRow.PasukRow -> PasukTextRow(row, displayInputs, pasukFontSp, letterSpacingSp)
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
    displayInputs: PasukDisplayInputs,
    pasukFontSp: Float,
    letterSpacingSp: Float,
) {
    val bodyColor = MaterialTheme.colorScheme.onSurface
    val qriColor = MaterialTheme.colorScheme.onSurfaceVariant
    val markerColor = MaterialTheme.colorScheme.primary
    val annotated = remember(row.pasuk, displayInputs, bodyColor, qriColor, markerColor) {
        val spans = PasukDisplaySpans.build(row.pasuk, displayInputs, recitingSegment = null, selected = false)
        buildAnnotatedString {
            withStyle(SpanStyle(color = markerColor, fontWeight = FontWeight.SemiBold)) {
                append(Gematria.toLetters(row.pasuk.pasukNum))
                append(' ')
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
        style = MaterialTheme.typography.bodyLarge.copy(
            fontSize = pasukFontSp.sp,
            lineHeight = (pasukFontSp * ROW_LINE_HEIGHT_MULTIPLIER).sp,
            letterSpacing = letterSpacingSp.sp,
        ),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 2.dp),
    )
}

private const val COPY_OPEN_PEREK = "פתח פרק"
private const val ROW_MIN_TOUCH_TARGET_DP = 48
private const val ROW_LINE_HEIGHT_MULTIPLIER = 1.55f
