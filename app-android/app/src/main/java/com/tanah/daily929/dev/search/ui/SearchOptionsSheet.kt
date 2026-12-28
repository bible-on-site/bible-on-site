package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The result-limit sheet — the reference's 5..50 stepper in increments of five. */
@Composable
internal fun OptionsSheet(state: SearchScreenState, onTouched: () -> Unit) {
    // Subscribe to the imperative filter controller's mutation tick.
    state.filterVersion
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
            StepperButton(ResultLimitStep.Decrease, enabled = state.resultsLimit > LIMIT_MIN) {
                state.resultsLimit = ResultLimitStep.Decrease.applyTo(state.resultsLimit)
                onTouched()
            }
            Text(
                "${state.resultsLimit}",
                fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
            StepperButton(ResultLimitStep.Increase, enabled = state.resultsLimit < LIMIT_MAX) {
                state.resultsLimit = ResultLimitStep.Increase.applyTo(state.resultsLimit)
                onTouched()
            }
        }
    }
}

@Composable
private fun StepperButton(step: ResultLimitStep, enabled: Boolean, onClick: () -> Unit) {
    IconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
            .semantics { contentDescription = step.description },
    ) {
        Text(step.glyph, fontSize = 20.sp, modifier = Modifier.clearAndSetSemantics {})
    }
}

internal enum class ResultLimitStep(val glyph: String, val description: String, private val delta: Int) {
    Decrease("−", "הקטנת הערך", -LIMIT_STEP),
    Increase("+", "הגדלת הערך", LIMIT_STEP),
    ;

    fun applyTo(limit: Int): Int = (limit + delta).coerceIn(LIMIT_MIN, LIMIT_MAX)
}

private const val LIMIT_MIN = 5
private const val LIMIT_MAX = 50
private const val LIMIT_STEP = 5
