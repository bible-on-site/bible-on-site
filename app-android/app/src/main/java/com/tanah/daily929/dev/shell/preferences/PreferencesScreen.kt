package com.tanah.daily929.dev.shell.preferences

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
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
import com.tanah.daily929.dev.shell.theme.MauiGray50
import com.tanah.daily929.dev.shell.theme.MauiSurfaceDark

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
    val capsuleTitle = selectedCategory?.title ?: COPY_SCREEN_TITLE
    LaunchedEffect(state, capsuleTitle) { state.capsuleTitleOverride = capsuleTitle }
    DisposableEffect(state) {
        onDispose { state.capsuleTitleOverride = null }
    }
    LaunchedEffect(recitation) { recitation?.refresh() }
    LaunchedEffect(interaction) {
        interaction.refresh()
        navigation.openRequestedDownload(consumeDownloadRequest(), interaction::startDownload)
    }
    key(selectedCategory) {
        PreferencesLayout(selectedCategory, host) {
            if (selectedCategory == null) {
                PreferencesOverview(state, interaction, recitation) { navigation.open(it, host.onOpenBookmarks) }
            } else {
                PreferencesCategoryContent(selectedCategory, state, interaction, recitation) { category ->
                    navigation.open(category, host.onOpenBookmarks)
                }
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
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(if (isSystemInDarkTheme()) MauiSurfaceDark else MauiGray50)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp)
            .padding(top = if (host.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 20.dp, bottom = 20.dp),
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(host.windowMetrics).dp)
                .fillMaxWidth()
                .align(Alignment.CenterHorizontally)
                .automationResourceId(category?.contentAutomationId ?: "SettingsOverview"),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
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
    openCategory: (PreferencesCategory) -> Unit,
) {
    val preferences = state.preferences
    val readingState = remember(preferences) {
        preferences?.let { ReadingPreferencesState(it, ParashaCustomPreferences(state.preferenceStore)) }
    }
    when (category) {
        PreferencesCategory.PACKS -> {
            PackCard(interaction)
            recitation?.let { RecitationPreferencesSection(it, state.catalog) }
        }
        PreferencesCategory.PEREK -> readingState?.let {
            PerekPreferenceCards(it)
            DailyReminderSettings(CatalogLanePayload(state.catalog, state.schedule), state.preferenceStore)
            InlineLimitCard(it)
        }
        PreferencesCategory.DISPLAY -> readingState?.let { DisplayPreferenceCards(it) }
        PreferencesCategory.QRIYNOT -> QriynotCategoryContent(preferences, recitation, openCategory)
        PreferencesCategory.SOUND -> preferences?.let { SoundPreferencesCard(it) }
        PreferencesCategory.BOOKMARKS -> Unit
        PreferencesCategory.SUPPORT -> SupportCategoryContent()
    }
}

@Composable
private fun QriynotCategoryContent(
    preferences: AppPreferences?,
    recitation: RecitationPackInteraction?,
    openCategory: (PreferencesCategory) -> Unit,
) {
    preferences?.let {
        RecitationPlaybackCard(
            preferences = it,
            interaction = recitation,
            onOpenSound = { openCategory(PreferencesCategory.SOUND) },
            onOpenPacks = { openCategory(PreferencesCategory.PACKS) },
        )
    }
}

@Composable
private fun SupportCategoryContent() {
    var error by remember { mutableStateOf<String?>(null) }
    PreferencesSupport { error = it }
    error?.let { ErrorDialog(it) { error = null } }
}

internal data class PreferencesHost(
    val capsuleVisible: Boolean,
    val windowMetrics: ShellWindowMetrics,
    val onOpenBookmarks: () -> Unit,
)

@Composable
private fun InlineLimitCard(state: ReadingPreferencesState) {
    PreferenceCard(COPY_LIMIT_SECTION) {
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
                limit = state.inlineCommentaryLimit,
                onStep = { state.inlineCommentaryLimit = it },
            )
        }
        Text(
            text = COPY_LIMIT_EXPLANATION,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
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


private const val CAPSULE_CLEARANCE_DP = 84
private const val MIN_TOUCH_TARGET_DP = 48
private const val INLINE_LIMIT_MIN = 1
private const val INLINE_LIMIT_MAX = 100

private const val COPY_SCREEN_TITLE = "העדפות"
private const val COPY_ERROR_TITLE = "שגיאה"
private const val COPY_ERROR_DISMISS = "אישור"
private const val COPY_LIMIT_SECTION = "פירושים על הפרק"
private const val COPY_LIMIT_LABEL = "מספר פירושים בו זמנית על הפרק"
private const val COPY_STEP_DOWN = "−"
private const val COPY_STEP_UP = "+"
private const val COPY_LIMIT_EXPLANATION =
    "ברירת המחדל היא 5. הגדלת המספר עלולה להאט את הקריאה ולהגדיל את השימוש בזיכרון, במיוחד בפרקים ארוכים."
