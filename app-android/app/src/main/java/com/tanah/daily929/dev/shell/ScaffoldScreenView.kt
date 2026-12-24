package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Temporary Material 3 scaffold surfaces for destinations whose content
 * arrives with later slices. The reader scaffold carries the launch-resolution
 * channel forward so restoration and deep-link evidence remain executable.
 */
@Composable
internal fun ScaffoldScreen(
    route: ShellRoute,
    resolutionSummary: List<Pair<String, String>>,
    capsuleVisible: Boolean,
) {
    val automationModifier = if (route is ShellRoute.PerekReader) {
        Modifier.testTag(ShellAutomation.resourceId("PerekReaderSurface"))
    } else {
        Modifier
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp)
            .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE.dp else 24.dp, bottom = 24.dp)
            .then(automationModifier),
    ) {
        Text(
            text = titleOf(route),
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.headlineMedium,
        )
        for ((label, value) in resolutionSummary) {
            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = "$label: $value",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

/** The Hebrew title of every scaffoldable route — the destination's tile copy. */
private fun titleOf(route: ShellRoute): String = when (route) {
    is ShellRoute.Home -> ShellCopy.LOADING_TITLE
    is ShellRoute.HomeSearch -> ShellCopy.SEARCH_PLACEHOLDER
    is ShellRoute.PerekReader -> READER_SCAFFOLD_TITLE
    is ShellRoute.Scaffold -> DESTINATION_TITLES[route.destination] ?: route.destination.routeName
}

private val DESTINATION_TITLES = mapOf(
    ShellRoute.ScaffoldDestination.LEARNING_CALENDAR to "לוח שנה",
    ShellRoute.ScaffoldDestination.PARASHA_LIST to "פרשה על הפרק",
    ShellRoute.ScaffoldDestination.MASORA to "מסורה על הפרק",
    ShellRoute.ScaffoldDestination.MOADIM_LIST to "מועדים על הפרק",
    ShellRoute.ScaffoldDestination.TANAHPEDIA to "תנכפדיה",
    ShellRoute.ScaffoldDestination.AUTHORS to "הרבנים הכותבים",
    ShellRoute.ScaffoldDestination.BULLETIN to "עלון יומי",
    ShellRoute.ScaffoldDestination.CONTACT to "יצירת קשר",
    ShellRoute.ScaffoldDestination.DONATIONS to "תרומות",
    ShellRoute.ScaffoldDestination.TERMS to "תנאי שימוש ופרטיות",
    ShellRoute.ScaffoldDestination.PREFERENCES to "העדפות",
)

private const val READER_SCAFFOLD_TITLE = "שלד קורא הפרק"
private const val CAPSULE_CLEARANCE = 64
