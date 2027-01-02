package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.SpecialDayReading
import com.tanah.daily929.dev.shell.automationResourceId

/** A special day in tiqqun form: editorial notes, Torah scrolls, division selector, and Haftarah. */
@Composable
internal fun SpecialDayReaderScreen(
    reading: SpecialDayReading,
    uiState: ParashaUiState,
    display: ParashaDisplay,
) {
    LaunchedEffect(reading.occasion.slug) {
        uiState.loadTiqqun(specialTiqqunSource(reading))
    }
    val topPadding = if (display.layout.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else HEADER_PADDING_DP.dp
    Column(
        modifier = Modifier.fillMaxSize()
            .automationResourceId("SpecialDayReaderScreen", reading.occasion.name),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier.widthIn(max = display.layout.maxWidthDp.dp).fillMaxWidth()
                .padding(horizontal = CONTENT_PADDING_DP.dp)
                .padding(top = topPadding, bottom = 4.dp),
        ) {
            Text(
                text = reading.occasion.name,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(bottom = 4.dp),
            )
            if (reading.occasion.withWeeklyParasha) {
                Text(
                    text = if (reading.scrolls.isNotEmpty()) COPY_WITH_WEEKLY_SCROLL else COPY_WITH_WEEKLY_ONLY,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            for (note in reading.occasion.notes) {
                Text(
                    text = "• $note",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        TiqqunReadingReader(
            readingKey = specialReadingKey(reading.occasion.slug),
            state = display.interaction.tiqqun,
            content = TiqqunReadingContent(
                inputs = display.inputs,
                regularNotes = null,
                divisions = reading.divisions,
                divisionCustom = uiState.aliyahCustom,
                scrollTitleOffset = when {
                    reading.occasion.withWeeklyParasha -> 1
                    reading.scrolls.size > 1 -> 0
                    else -> null
                },
                startLabel = if (reading.scrolls.isNotEmpty()) COPY_TO_READING_START else null,
            ),
            context = TiqqunReadingContext(uiState.haftaraCustom, display.perekCatalog),
            modifier = Modifier.weight(1f),
        )
    }
}

private const val CAPSULE_CLEARANCE_DP = 80
private const val HEADER_PADDING_DP = 8
private const val CONTENT_PADDING_DP = 8
private const val COPY_WITH_WEEKLY_SCROLL = "בספר הראשון קוראים את פרשת השבוע."
private const val COPY_WITH_WEEKLY_ONLY = "קוראים בתורה את פרשת השבוע."
private const val COPY_TO_READING_START = "לתחילת הקריאה"
