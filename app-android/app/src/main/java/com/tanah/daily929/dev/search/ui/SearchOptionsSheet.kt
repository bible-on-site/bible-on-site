package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The result-limit sheet — the reference's 5..50 stepper in increments of five. */
@Composable
internal fun OptionsSheet(state: SearchScreenState, onTouched: () -> Unit) {
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(SearchCopy.MAX_RESULTS, fontSize = 15.sp)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .padding(top = 4.dp)
                .testTag(SearchAutomation.LIMIT_PICKER),
        ) {
            StepperButton("−", enabled = state.resultsLimit > LIMIT_MIN) {
                state.resultsLimit = (state.resultsLimit - LIMIT_STEP).coerceAtLeast(LIMIT_MIN)
                onTouched()
            }
            Text(
                "${state.resultsLimit}",
                fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
            StepperButton("+", enabled = state.resultsLimit < LIMIT_MAX) {
                state.resultsLimit = (state.resultsLimit + LIMIT_STEP).coerceAtMost(LIMIT_MAX)
                onTouched()
            }
        }
    }
}

@Composable
private fun StepperButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Text(
        label,
        fontSize = 20.sp,
        color = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 4.dp),
    )
}

private const val LIMIT_MIN = 5
private const val LIMIT_MAX = 50
private const val LIMIT_STEP = 5
