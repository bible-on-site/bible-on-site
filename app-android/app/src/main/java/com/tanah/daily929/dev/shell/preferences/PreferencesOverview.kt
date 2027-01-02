package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.info.InfoLink
import com.tanah.daily929.dev.shell.info.SUPPORT_EMAIL
import com.tanah.daily929.dev.shell.info.openExternal
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray200
import com.tanah.daily929.dev.shell.theme.MauiGray350
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray600
import com.tanah.daily929.dev.shell.theme.MauiGray700
import com.tanah.daily929.dev.shell.theme.MauiGray900
import kotlin.math.roundToInt

internal enum class PreferencesCategory(
    val title: String,
    val rowId: String,
    val iconGlyph: String,
    val contentAutomationId: String,
) {
    DISPLAY("תצוגה", "SettingsDisplayRow", FluentIcons.TEXT_FONT_SIZE, "DisplayPreferencesContentColumn"),
    PEREK("על הפרק", "SettingsPerekRow", FluentIcons.CALENDAR_TODAY, "PerekPreferencesContentColumn"),
    BOOKMARKS(
        "סימניות", "SettingsBookmarksRow", FluentIcons.BOOKMARK_MULTIPLE, "BookmarksPreferencesContentColumn",
    ),
    PACKS("חבילות הרחבה", "SettingsPacksRow", FluentIcons.PUZZLE_PIECE, "ExtensionPacksContentColumn"),
    QRIYNOT("קריינות", "RecitationSettingsRow", FluentIcons.HEADPHONES, "RecitationPreferencesContentColumn"),
    SOUND("שמע", "SettingsSoundRow", FluentIcons.SPEAKER, "SoundPreferencesContentColumn"),
    SUPPORT("תמיכה", "SettingsSupportRow", FluentIcons.QUESTION_CIRCLE, "SupportPreferencesContentColumn"),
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

@Composable
internal fun PreferencesOverview(
    state: ShellState,
    perushim: PerushimPackInteraction,
    recitation: RecitationPackInteraction?,
    onOpen: (PreferencesCategory) -> Unit,
) {
    val preferences = state.preferences
    val recitationState = recitation?.let { pack ->
        remember(pack, pack.revision) { pack.stateSummary() }
    } ?: "לא מותקנת"
    val readingSummaries = remember(preferences, state.preferenceVersion) {
        mapOf(
            PreferencesCategory.PEREK to perekSummary(preferences?.perekToLoad ?: PerekCatalog.PEREK_TO_LOAD_TODAYS),
            PreferencesCategory.DISPLAY to displaySummary(preferences?.fontFactor ?: 1.0),
            PreferencesCategory.QRIYNOT to recitationSummary(
                preferences?.recitationSpeed ?: 1.0,
                preferences?.recitationVolume ?: 1.0,
            ),
            PreferencesCategory.SOUND to soundSummary(
                preferences?.recitationVolume ?: 1.0,
                preferences?.lessonsVolume ?: 1.0,
            ),
            PreferencesCategory.BOOKMARKS to bookmarksSummary(preferences?.bookmarkedPerakim?.size ?: 0),
        )
    }
    PreferenceCategoryGroup {
        PreferencesCategory.entries.forEachIndexed { index, category ->
            val summary = when (category) {
                PreferencesCategory.PACKS -> packsSummary(
                    perushim.availability == PerushimNotesAvailability.AVAILABLE,
                    recitationState,
                )
                PreferencesCategory.SUPPORT -> "ייצוא לוגים לתמיכה"
                else -> readingSummaries.getValue(category)
            }
            if (index > 0) PreferenceCategoryDivider()
            PreferenceCategoryRow(category, summary) { onOpen(category) }
        }
    }
}

internal data class PreferencesOverviewPalette(
    val surface: Color,
    val outline: Color,
    val title: Color,
    val icon: Color,
    val summary: Color,
    val chevron: Color,
)

/** The neutral light/dark row palette used by the MAUI grouped overview. */
internal fun preferencesOverviewPalette(dark: Boolean): PreferencesOverviewPalette =
    if (dark) {
        PreferencesOverviewPalette(
            surface = MauiGray900,
            outline = MauiGray700,
            title = MauiGray100,
            icon = MauiGray350,
            summary = MauiGray400,
            chevron = MauiGray400,
        )
    } else {
        PreferencesOverviewPalette(
            surface = Color.White,
            outline = MauiGray200,
            title = MauiGray900,
            icon = MauiGray600,
            summary = MauiGray500,
            chevron = MauiGray400,
        )
    }

@Composable
private fun PreferenceCategoryGroup(content: @Composable () -> Unit) {
    val palette = preferencesOverviewPalette(isSystemInDarkTheme())
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = palette.surface,
        border = BorderStroke(1.dp, palette.outline),
    ) {
        Column { content() }
    }
}

@Composable
private fun PreferenceCategoryDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 52.dp),
        thickness = 1.dp,
        color = preferencesOverviewPalette(isSystemInDarkTheme()).outline,
    )
}

@Composable
private fun PreferenceCategoryRow(category: PreferencesCategory, summary: String, onOpen: () -> Unit) {
    val palette = preferencesOverviewPalette(isSystemInDarkTheme())
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 68.dp)
            .automationResourceId(category.rowId, "${category.title}, $summary")
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FluentGlyph(
            glyph = category.iconGlyph,
            color = palette.icon,
            size = 24.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
        Column(Modifier.weight(1f)) {
            Text(category.title, color = palette.title, fontSize = 16.sp)
            Text(summary, color = palette.summary, fontSize = 13.sp)
        }
        FluentGlyph(
            glyph = FluentIcons.CHEVRON_CIRCLE_LEFT,
            color = palette.chevron,
            size = 20.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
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
