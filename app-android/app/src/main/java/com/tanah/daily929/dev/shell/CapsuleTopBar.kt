package com.tanah.daily929.dev.shell

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp

/**
 * The cross-platform capsule chrome as Material 3 tonal chrome. Back re-enters
 * the single Back pipeline and is enabled exactly when navigation history or
 * a transient surface exists; Home performs absolute root navigation. The
 * capsule's visibility remains the Android-only preference override — never
 * a behavioral replacement for system Back.
 */
@Composable
internal fun ShellCapsuleOverlay(
    visible: Boolean,
    backEnabled: Boolean,
    railVisible: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(start = if (railVisible) ShellAdaptive.NAVIGATION_RAIL_WIDTH_DP.dp else 0.dp),
    ) {
        if (visible) {
            // In the forced-RTL shell, start is the physical right edge.
            CapsuleTopBar(
                backEnabled = backEnabled,
                onBack = onBack,
                onHome = onHome,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp),
            )
        }
    }
}

@Composable
internal fun CapsuleTopBar(
    backEnabled: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.height(48.dp),
        shape = MaterialTheme.shapes.extraLarge,
        color = MaterialTheme.colorScheme.primary.copy(alpha = CAPSULE_ALPHA),
        tonalElevation = 3.dp,
        shadowElevation = 3.dp,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CapsuleButton(
                glyph = BACK_GLYPH,
                automationId = "TopBarBackButton",
                description = "חזרה",
                enabled = backEnabled,
                onClick = onBack,
            )
            CapsuleButton(
                glyph = HOME_GLYPH,
                automationId = "TopBarHomeButton",
                description = "מסך הבית",
                enabled = true,
                onClick = onHome,
            )
        }
    }
}

@Composable
private fun CapsuleButton(
    glyph: String,
    automationId: String,
    description: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .width(52.dp)
            .height(48.dp)
            .automationResourceId(automationId, description)
            .alpha(if (enabled) ENABLED_ALPHA else DISABLED_ALPHA)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = glyph,
            color = MaterialTheme.colorScheme.onPrimary,
            fontFamily = FontFamily.Default,
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

private const val BACK_GLYPH = "→"
private const val HOME_GLYPH = "⌂"
private const val CAPSULE_ALPHA = 0.67f
private const val ENABLED_ALPHA = 1f
private const val DISABLED_ALPHA = 0.4f
