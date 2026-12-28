package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.reminders.DailyReminderPlan
import com.tanah.daily929.dev.reminders.DailyReminderPreferences
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.info.InfoLink
import com.tanah.daily929.dev.shell.info.SUPPORT_EMAIL
import com.tanah.daily929.dev.shell.info.openExternal
import kotlin.math.roundToInt

internal enum class PreferencesCategory(val title: String, val rowId: String) {
    REMINDER("תזכורת יומית", "SettingsDailyReminderRow"),
    PACKS("חבילות תוכן", "SettingsPacksRow"),
    PEREK("על הפרק", "SettingsPerekRow"),
    DISPLAY("תצוגה", "SettingsDisplayRow"),
    SOUND("שמע", "SettingsSoundRow"),
    BOOKMARKS("סימניות", "SettingsBookmarksRow"),
    SUPPORT("תמיכה", "SettingsSupportRow"),
}

internal class PreferencesCategoryNavigation(initial: PreferencesCategory? = null) {
    var selectedCategory by mutableStateOf(initial)
        private set

    fun open(category: PreferencesCategory, onOpenBookmarks: () -> Unit) {
        if (category == PreferencesCategory.BOOKMARKS) onOpenBookmarks() else selectedCategory = category
    }

    fun back(): Boolean {
        val hadCategory = selectedCategory != null
        selectedCategory = null
        return hadCategory
    }

    fun openRequestedDownload(requested: Boolean, startDownload: () -> Unit) {
        if (requested) {
            selectedCategory = PreferencesCategory.PACKS
            startDownload()
        }
    }

    companion object {
        val saver = Saver<PreferencesCategoryNavigation, String>(
            save = { it.selectedCategory?.name.orEmpty() },
            restore = { saved -> PreferencesCategoryNavigation(PreferencesCategory.entries.find { it.name == saved }) },
        )
    }
}

internal fun reminderSummary(enabled: Boolean): String =
    if (enabled) "פעילה בשעה ${DailyReminderPlan.MORNING_HOUR}:00 בימי לימוד" else "כבויה"

internal fun packsSummary(installed: Boolean, downloading: Boolean, recitation: String?): String {
    val notes = when {
        downloading -> "פירושים בהורדה"
        installed -> "פירושים מותקנים"
        else -> "פירושים לא מותקנים"
    }
    return "$notes · ${recitation ?: "אין הקלטות זמינות"}"
}

internal fun perekSummary(perekToLoad: Int): String =
    if (perekToLoad == PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT) "האחרון שלמדתי" else "הפרק של היום"

internal fun displaySummary(fontFactor: Double) = "גודל גופן ${percent(fontFactor)}"

internal fun soundSummary(enabled: Boolean, volume: Double) =
    if (enabled) "קריינות פעילה · עוצמה ${percent(volume)}" else "קריינות כבויה"

private const val PERCENT = 100

private fun percent(factor: Double) = "${(factor * PERCENT).roundToInt()}%"

@Composable
internal fun PreferencesOverview(
    state: ShellState,
    perushim: PerushimPackInteraction,
    recitation: RecitationPackInteraction?,
    onOpen: (PreferencesCategory) -> Unit,
) {
    val preferences = state.preferences
    val recitationStatus = recitation?.let { pack ->
        val progress = pack.progress
        if (progress != null) "הקלטות בהורדה" else remember(pack, pack.revision) { pack.status() }
    }
    val readingSummaries = remember(preferences, state.preferenceVersion) {
        mapOf(
            PreferencesCategory.PEREK to perekSummary(preferences?.perekToLoad ?: PerekCatalog.PEREK_TO_LOAD_TODAYS),
            PreferencesCategory.DISPLAY to displaySummary(preferences?.fontFactor ?: 1.0),
            PreferencesCategory.SOUND to soundSummary(
                preferences?.qriynotEnabled == true,
                preferences?.recitationVolume ?: 1.0,
            ),
            PreferencesCategory.BOOKMARKS to "סימניות שמורות: ${preferences?.bookmarkedPerakim?.size ?: 0}",
        )
    }
    PreferencesCategory.entries.forEach { category ->
        val summary = when (category) {
            PreferencesCategory.REMINDER ->
                reminderSummary(state.preferenceStore.getBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, false))
            PreferencesCategory.PACKS -> packsSummary(
                perushim.availability == PerushimNotesAvailability.AVAILABLE,
                perushim.downloading,
                recitationStatus,
            )
            PreferencesCategory.SUPPORT -> "פרטי היישומון ויצירת קשר"
            else -> readingSummaries.getValue(category)
        }
        PreferenceCategoryRow(category, summary) { onOpen(category) }
    }
}

@Composable
private fun PreferenceCategoryRow(category: PreferencesCategory, summary: String, onOpen: () -> Unit) {
    OutlinedCard(onClick = onOpen, modifier = Modifier.fillMaxWidth().automationResourceId(category.rowId)) {
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(category.title, style = MaterialTheme.typography.titleMedium)
                Text(
                    summary,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            Icon(painterResource(R.drawable.ic_calendar_chevron_left), contentDescription = null)
        }
    }
}

@Composable
internal fun PreferencesSupport(showError: (String) -> Unit) {
    val context = LocalContext.current
    val configuration = remember(context) { AndroidAppConfigurationFactory.create(context.applicationContext) }
    Text("גרסה ${BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.bodyLarge)
    TextButton(
        onClick = {
            val link = InfoLink.CONTACT_EMAIL
            if (!openExternal(context, link.url(configuration))) showError(link.failureMessage)
        },
        modifier = Modifier.automationResourceId("SettingsSupportContact"),
    ) { Text("יצירת קשר: $SUPPORT_EMAIL") }
    TextButton(
        onClick = {
            if (!openExternal(context, "${LayeredAppConfiguration.PRODUCTION_WEBSITE_URL}/#tos")) {
                showError("לא ניתן לפתוח את תנאי השימוש")
            }
        },
        modifier = Modifier.automationResourceId("SettingsSupportTerms"),
    ) { Text("תנאי שימוש ופרטיות") }
}
