package com.tanah.daily929.dev.shell

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiPrimary

@Composable
internal fun CapsuleTopBar(
    backEnabled: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
    modifier: Modifier = Modifier,
    backVisible: Boolean = true,
) {
    Row(
        modifier = modifier.height(52.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (backVisible) {
            CapsuleButton(
                glyph = BACK_GLYPH,
                automationId = "TopBarBackButton",
                description = "חזרה",
                enabled = backEnabled,
                onClick = onBack,
            )
        }
        CapsuleButton(
            glyph = HOME_GLYPH,
            automationId = "TopBarHomeButton",
            description = "מסך הבית",
            enabled = true,
            onClick = onHome,
        )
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
    val dark = isSystemInDarkTheme()
    Surface(
        modifier = Modifier.alpha(if (enabled) ENABLED_ALPHA else DISABLED_ALPHA),
        shape = RoundedCornerShape(16.dp),
        color = if (dark) ActionSurfaceDark else Color.White,
        border = BorderStroke(1.dp, if (dark) ActionStrokeDark else ActionStrokeLight),
    ) {
        Box(
            modifier = Modifier
                .size(52.dp)
                .automationResourceId(automationId, description)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
            contentAlignment = Alignment.Center,
        ) {
            FluentGlyph(
                glyph = glyph,
                color = if (dark) MauiAccentOnDark else MauiPrimary,
                size = 24.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}

private const val BACK_GLYPH = FluentIcons.ARROW_RIGHT
private const val HOME_GLYPH = FluentIcons.HOME
private const val ENABLED_ALPHA = 1f
private const val DISABLED_ALPHA = 0.35f
