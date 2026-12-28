package com.tanah.daily929.dev.shell.preferences

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.shell.CatalogLanePayload
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.LocalShellBackPipeline
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * The native preference categories and their dedicated views.
 */
@Composable
internal fun PreferencesScreen(
    interaction: PerushimPackInteraction,
    state: ShellState,
    consumeDownloadRequest: () -> Boolean,
    host: PreferencesHost,
) {
    val navigation = rememberSaveable(saver = PreferencesCategoryNavigation.saver) { PreferencesCategoryNavigation() }
    val selectedCategory = navigation.selectedCategory
    BackHandler(enabled = selectedCategory != null) { navigation.back() }
    val backPipeline = LocalShellBackPipeline.current
    DisposableEffect(backPipeline, navigation) {
        val dismiss = navigation::back
        backPipeline?.dismissPreferencesCategory = dismiss
        onDispose {
            backPipeline?.let { pipeline ->
                if (pipeline.dismissPreferencesCategory === dismiss) pipeline.dismissPreferencesCategory = null
            }
        }
    }
    val recitation = state.recitationEnvironment?.let { environment ->
        remember(environment) { RecitationPackInteraction(environment) }
    }
    LaunchedEffect(recitation) { recitation?.refresh() }
    LaunchedEffect(interaction) {
        interaction.refresh()
        navigation.openRequestedDownload(consumeDownloadRequest(), interaction::startDownload)
    }
    key(selectedCategory) {
        PreferencesLayout(selectedCategory, host, { navigation.back() }) {
            if (selectedCategory == null) {
                PreferencesOverview(state, interaction, recitation) { navigation.open(it, host.onOpenBookmarks) }
            } else {
                PreferencesCategoryContent(selectedCategory, state, interaction, recitation)
            }
        }
    }
    if (interaction.removalConfirmationVisible) {
        RemovalConfirmationDialog(interaction)
    }
    interaction.errorMessage?.let { message ->
        ErrorDialog(message, interaction::dismissError)
    }
}

@Composable
private fun PreferencesLayout(
    category: PreferencesCategory?,
    host: PreferencesHost,
    onBack: () -> Unit,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .padding(top = if (host.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 20.dp, bottom = 20.dp),
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(host.windowMetrics).dp)
                .fillMaxWidth()
                .align(Alignment.CenterHorizontally)
                .automationResourceId(if (category == null) "SettingsOverview" else "SettingsCategory"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (category != null) {
                TextButton(
                    onClick = onBack,
                    modifier = Modifier.automationResourceId("SettingsCategoryBack"),
                ) { Text("חזרה להעדפות") }
            }
            Text(
                text = category?.title ?: COPY_SCREEN_TITLE,
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.semantics { heading() },
            )
            content()
        }
    }
}

@Composable
private fun PreferencesCategoryContent(
    category: PreferencesCategory,
    state: ShellState,
    interaction: PerushimPackInteraction,
    recitation: RecitationPackInteraction?,
) {
    val preferences = state.preferences
    val readingState = remember(preferences) { preferences?.let(::ReadingPreferencesState) }
    when (category) {
        PreferencesCategory.REMINDER ->
            DailyReminderSettings(CatalogLanePayload(state.catalog, state.schedule), state.preferenceStore)
        PreferencesCategory.PACKS -> {
            PackCard(interaction)
            InlineLimitCard(preferences)
            recitation?.let { RecitationPreferencesSection(it) }
        }
        PreferencesCategory.PEREK -> readingState?.let { PerekPreferenceCards(it) }
        PreferencesCategory.DISPLAY -> readingState?.let { DisplayPreferenceCards(it) }
        PreferencesCategory.SOUND -> preferences?.let { RecitationPlaybackCard(it) }
        PreferencesCategory.BOOKMARKS -> Unit
        PreferencesCategory.SUPPORT -> {
            var error by remember { mutableStateOf<String?>(null) }
            PreferencesSupport { error = it }
            error?.let { ErrorDialog(it) { error = null } }
        }
    }
}

internal data class PreferencesHost(
    val capsuleVisible: Boolean,
    val windowMetrics: ShellWindowMetrics,
    val onOpenBookmarks: () -> Unit,
)

@Composable
private fun PackCard(interaction: PerushimPackInteraction) {
    Surface(
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                text = COPY_SECTION_TITLE,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = COPY_PACK_TITLE,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = packStatusCopy(interaction),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(modifier = Modifier.height(8.dp))
            PackActions(interaction)
        }
    }
}

@Composable
private fun PackActions(interaction: PerushimPackInteraction) {
    val installed = interaction.availability == PerushimNotesAvailability.AVAILABLE
    if (interaction.downloading) {
        DownloadingColumn(interaction)
    } else {
        if (!installed) {
            Button(
                onClick = interaction::startDownload,
                modifier = Modifier
                    .fillMaxWidth()
                    .automationResourceId("DownloadPerushimButton", COPY_DOWNLOAD),
            ) {
                Text(COPY_DOWNLOAD)
            }
        }
        if (installed) {
            OutlinedButton(
                onClick = interaction::requestRemoval,
                modifier = Modifier
                    .fillMaxWidth()
                    .automationResourceId("RemovePerushimButton", COPY_REMOVE),
            ) {
                Text(COPY_REMOVE, color = MaterialTheme.colorScheme.error)
            }
        }
    }
}

@Composable
private fun DownloadingColumn(interaction: PerushimPackInteraction) {
    Column {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = COPY_DOWNLOADING,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            CircularProgressIndicator(modifier = Modifier.height(20.dp))
        }
        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        Spacer(modifier = Modifier.height(8.dp))
        OutlinedButton(
            onClick = interaction::cancelDownload,
            modifier = Modifier
                .fillMaxWidth()
                .automationResourceId("CancelPerushimDownloadButton", COPY_CANCEL_DOWNLOAD),
        ) {
            Text(COPY_CANCEL_DOWNLOAD)
        }
    }
}

@Composable
private fun InlineLimitCard(preferences: AppPreferences?) {
    val current = preferences ?: return
    var limit by remember { mutableIntStateOf(current.inlineCommentaryLimit) }
    Surface(
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                text = COPY_LIMIT_SECTION,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(modifier = Modifier.height(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.automationResourceId("InlineCommentaryLimitPicker", COPY_LIMIT_LABEL),
            ) {
                Text(
                    text = COPY_LIMIT_LABEL,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f),
                )
                LimitStepper(
                    limit = limit,
                    onStep = { stepped ->
                        limit = stepped
                        current.inlineCommentaryLimit = stepped
                    },
                )
            }
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = COPY_LIMIT_EXPLANATION,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun LimitStepper(limit: Int, onStep: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(
            onClick = { if (limit > INLINE_LIMIT_MIN) onStep(limit - 1) },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
        ) {
            Text(COPY_STEP_DOWN)
        }
        Text(
            text = limit.toString(),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 12.dp),
        )
        OutlinedButton(
            onClick = { if (limit < INLINE_LIMIT_MAX) onStep(limit + 1) },
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
        ) {
            Text(COPY_STEP_UP)
        }
    }
}

@Composable
private fun RemovalConfirmationDialog(interaction: PerushimPackInteraction) {
    HingeClearAlertDialog(
        onDismissRequest = interaction::dismissRemoval,
        content = HingeClearAlertContent(
            title = { Text(COPY_REMOVE) },
            text = { Text(COPY_REMOVE_CONFIRM) },
            confirmButton = {
                TextButton(onClick = interaction::confirmRemoval) {
                    Text(COPY_REMOVE_CONFIRM_ACTION, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = interaction::dismissRemoval) {
                    Text(COPY_CANCEL)
                }
            },
        ),
    )
}

@Composable
private fun ErrorDialog(message: String, onDismiss: () -> Unit) {
    HingeClearAlertDialog(
        onDismissRequest = onDismiss,
        content = HingeClearAlertContent(
            title = { Text(COPY_ERROR_TITLE) },
            text = { Text(message) },
            confirmButton = {
                TextButton(onClick = onDismiss) {
                    Text(COPY_ERROR_DISMISS)
                }
            },
        ),
    )
}

private fun packStatusCopy(interaction: PerushimPackInteraction): String = when {
    interaction.downloading -> COPY_DOWNLOADING
    interaction.availability == PerushimNotesAvailability.AVAILABLE -> COPY_INSTALLED
    else -> COPY_NOT_INSTALLED
}

private const val CAPSULE_CLEARANCE_DP = 56
private const val MIN_TOUCH_TARGET_DP = 48
private const val INLINE_LIMIT_MIN = 1
private const val INLINE_LIMIT_MAX = 100

private const val COPY_SCREEN_TITLE = "העדפות"
private const val COPY_PACK_TITLE = "חבילת הפירושים (רש\"י, תרגום ועוד)"
private const val COPY_NOT_INSTALLED = "חבילת הפירושים לא הותקנה. הורידו כדי להפעיל פירושים."
private const val COPY_INSTALLED = "חבילת הפירושים מותקנת ✓"
private const val COPY_DOWNLOADING = "מוריד…"
private const val COPY_DOWNLOAD = "הורדת חבילת הפירושים"
private const val COPY_CANCEL_DOWNLOAD = "ביטול ההורדה"
private const val COPY_REMOVE = "הסרת חבילת הפירושים"
private const val COPY_REMOVE_CONFIRM = "הפירושים יוסרו מהמכשיר. ניתן להתקין את החבילה שוב בכל עת."
private const val COPY_REMOVE_CONFIRM_ACTION = "הסרה"
private const val COPY_CANCEL = "ביטול"
private const val COPY_ERROR_TITLE = "שגיאה"
private const val COPY_ERROR_DISMISS = "אישור"
private const val COPY_SECTION_TITLE = "פירושים"
private const val COPY_LIMIT_SECTION = "פירושים על הפרק"
private const val COPY_LIMIT_LABEL = "מספר פירושים בו זמנית על הפרק"
private const val COPY_STEP_DOWN = "−"
private const val COPY_STEP_UP = "+"
private const val COPY_LIMIT_EXPLANATION =
    "ברירת המחדל היא 5. הגדלת המספר עלולה להאט את הקריאה ולהגדיל את השימוש בזיכרון, במיוחד בפרקים ארוכים."
