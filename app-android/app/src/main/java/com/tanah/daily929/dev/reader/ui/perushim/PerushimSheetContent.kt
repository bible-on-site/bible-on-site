package com.tanah.daily929.dev.reader.ui.perushim

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushimSelectionPolicy
import com.tanah.daily929.dev.reader.perushim.PerushimSheetInput
import com.tanah.daily929.dev.reader.perushim.PerushimSheetLogic
import com.tanah.daily929.dev.reader.ui.readerWheelOverflow
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * Material 3 perushim content: the compact bottom sheet selector, or the docked
 * companion lane with reading content and articles. State and behavior remain in the surface
 * controller so both presentations operate on the same live reader selection.
 */
@Composable
internal fun PerushimSheetContent(
    controller: PerushimSurfaceController,
    presentation: PerushimSheetPresentation,
    modifier: Modifier = Modifier,
) {
    if (presentation == PerushimSheetPresentation.DOCKED_COMPANION_PANE) {
        ReaderCompanionContent(controller, modifier)
        return
    }
    Column(
        modifier = modifier.automationResourceId("PerushimContentViewport"),
    ) {
        PerushimHeading()
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
        ) {
            PerushimSelector(controller)
        }
        Spacer(modifier = Modifier.height(BOTTOM_CHROME_CLEARANCE_DP.dp))
    }
}

@Composable
internal fun PerushimHeading() {
    Text(
        text = "פירושים",
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 4.dp, bottom = 8.dp)
            .automationResourceId("PerushimHeading")
            .semantics { heading() },
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.titleLarge,
        textAlign = TextAlign.Center,
    )
}

/** Search, limit status and checkbox rows; [onToggled] observes user selection changes. */
@Composable
internal fun PerushimSelector(
    controller: PerushimSurfaceController,
    onWheelOverflow: ((Int) -> Boolean)? = null,
    onToggled: () -> Unit = {},
) {
    val filtered = PerushimSheetLogic.filter(controller.sheetSnapshot.perushim, controller.sheetQuery)
    Column(modifier = Modifier.fillMaxSize()) {
        PerushimSelectionHeader(controller)
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
        ) {
            if (filtered.isEmpty()) {
                PerushimEmptyContent(controller, filtered.size)
            } else {
                PerushimRows(controller, filtered, onWheelOverflow, onToggled)
            }
        }
    }
}

@Composable
private fun PerushimSelectionHeader(controller: PerushimSurfaceController) {
    val snapshot = controller.sheetSnapshot
    if (snapshot.perushim.isEmpty()) {
        return
    }
    OutlinedTextField(
        value = controller.sheetQuery,
        onValueChange = controller.selector::updateQuery,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .automationResourceId("PerushNameSearch"),
        placeholder = { Text("חיפוש פירוש") },
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyLarge,
    )
    Text(
        text = PerushimSelectionPolicy.limitMessage(controller.sheetSelectionLimit),
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 8.dp)
            .automationResourceId("InlineCommentaryLimitMessage"),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
        textAlign = TextAlign.Center,
    )
    val atLimit = controller.sheetSnapshot.checkedPerushim.size >= controller.sheetSelectionLimit
    Text(
        text = PerushimSelectionPolicy.selectionStatus(
            controller.sheetSnapshot.checkedPerushim.size,
            controller.sheetSelectionLimit,
        ),
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp)
            .automationResourceId("PerushimSelectionStatus"),
        color = if (atLimit) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.labelLarge,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun PerushimRows(
    controller: PerushimSurfaceController,
    filtered: List<Perush>,
    onWheelOverflow: ((Int) -> Boolean)?,
    onToggled: () -> Unit,
) {
    LaunchedEffect(controller.pendingSheetScrollRestore) {
        val restoreY = controller.pendingSheetScrollRestore
        if (restoreY >= 0) {
            // Restoration can win the race against the asynchronous chapter
            // publication. Waiting for the rows' first frame keeps the target
            // from being clamped against an empty or unmeasured list.
            withFrameNanos { }
            controller.sheetScrollState.scrollTo(restoreY)
            controller.selector.consumeScrollRestore()
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .then(
                onWheelOverflow?.let { overflow ->
                    Modifier.readerWheelOverflow(
                        canScroll = {
                            if (it > 0) controller.sheetScrollState.canScrollForward
                            else controller.sheetScrollState.canScrollBackward
                        },
                        onOverflow = overflow,
                    )
                } ?: Modifier,
            )
            .verticalScroll(controller.sheetScrollState)
            .padding(horizontal = 8.dp, vertical = 4.dp),
    ) {
        for (perush in filtered) {
            PerushRow(
                controller = controller,
                perush = perush,
                onToggled = onToggled,
            )
        }
    }
}

@Composable
private fun PerushRow(
    controller: PerushimSurfaceController,
    perush: Perush,
    onToggled: () -> Unit,
) {
    val checked = perush.id in controller.sheetSnapshot.checkedPerushim
    val enabled = PerushimSelectionPolicy.rowEnabled(
        controller.sheetSnapshot.checkedPerushim,
        perush.id,
        controller.sheetSelectionLimit,
    )
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
            .alpha(if (enabled) ENABLED_ALPHA else DISABLED_ALPHA)
            .toggleable(
                value = checked,
                enabled = enabled,
                role = Role.Checkbox,
                onValueChange = {
                    onToggled()
                    controller.selector.togglePerush(perush.id)
                },
            )
            .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = null,
            enabled = enabled,
            modifier = Modifier.automationResourceId("PerushCheckBox"),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = perush.name,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyLarge,
            )
            perush.readingTimeBadge?.let { badge ->
                Surface(
                    modifier = Modifier.padding(top = 4.dp),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                    shape = MaterialTheme.shapes.small,
                ) {
                    Text(
                        text = badge,
                        modifier = Modifier
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                            .automationResourceId("PerushReadingTimeBadge"),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}

@Composable
private fun PerushimEmptyContent(
    controller: PerushimSurfaceController,
    filteredCount: Int,
) {
    val snapshot = controller.sheetSnapshot
    val emptyMessage = PerushimSheetLogic.emptyMessage(
        PerushimSheetInput(
            catalogAvailable = snapshot.catalogAvailable,
            notesAvailability = snapshot.notesAvailability,
            perushim = snapshot.perushim,
            query = controller.sheetQuery,
        ),
        filteredCount,
    ).orEmpty()
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(start = 24.dp, top = 8.dp, end = 24.dp, bottom = EMPTY_BOTTOM_CLEARANCE_DP.dp)
            .automationResourceId("PerushimEmptyState"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Top,
    ) {
        Text(
            text = "📚",
            modifier = Modifier.automationResourceId("PerushimEmptyIcon"),
            style = MaterialTheme.typography.headlineMedium,
            textAlign = TextAlign.Center,
        )
        Text(
            text = emptyMessage,
            modifier = Modifier.padding(top = 8.dp),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.Center,
        )
        if (snapshot.showDownloadState) {
            Button(
                onClick = controller.selector::requestPerushimDownload,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 16.dp)
                    .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                    .automationResourceId("GoToPerushimSettingsButton"),
            ) {
                Text("הורדת חבילת פירושים")
            }
            OutlinedButton(
                onClick = controller.selector::exportDiagnostics,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                    .automationResourceId("ExportPerushimLogsButton"),
            ) {
                Text("ייצוא לוגים לתמיכה")
            }
        }
    }
}

private const val MIN_TOUCH_TARGET_DP = 48
private const val BOTTOM_CHROME_CLEARANCE_DP = 90
private const val EMPTY_BOTTOM_CLEARANCE_DP = 102
private const val ENABLED_ALPHA = 1f
private const val DISABLED_ALPHA = 0.4f
