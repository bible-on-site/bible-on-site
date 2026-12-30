package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellAutomation
import com.tanah.daily929.dev.shell.ShellCopy
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.theme.ShellCanvasDark
import com.tanah.daily929.dev.shell.theme.ShellCanvasLight

/**
 * The Material 3 home screen assembly — header, featured card, decorative
 * verse, and tile grid inside the scrolling root. The background remains
 * full-bleed edge to edge while safe-drawing insets keep content clear of
 * system bars. Medium and expanded windows center a capped readable column
 * and grow the tile grid without changing `HomeScrollView` or any tile ids.
 */
@Composable
internal fun HomeScreen(
    featuredState: FeaturedCardUiState,
    masoraVisible: Boolean,
    capsuleVisible: Boolean,
    preferenceVersion: Int,
    windowMetrics: ShellWindowMetrics,
    callbacks: HomeScreenCallbacks,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(if (isSystemInDarkTheme()) ShellCanvasDark else ShellCanvasLight)
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = ShellAdaptive.homeContentMaxWidthDp(windowMetrics).dp)
                    .fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier
                        .padding(horizontal = 22.dp)
                        .padding(
                            top = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 8.dp,
                            bottom = 12.dp,
                        ),
                ) {
                    HomeHeaderSection(callbacks::onPreferences, callbacks::onSearch)
                }
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 22.dp)
                        .padding(top = 8.dp, bottom = 30.dp)
                        .testTag(ShellAutomation.resourceId("HomeScrollView")),
                ) {
                    HomeHero()
                    Spacer(modifier = Modifier.height(20.dp))
                    FeaturedCard(
                        state = featuredState,
                        onOpen = callbacks::onFeaturedOpen,
                        onRetry = callbacks::onFeaturedRetry,
                    )
                    Spacer(modifier = Modifier.height(20.dp))
                    DecorativeVerse()
                    Spacer(modifier = Modifier.height(20.dp))
                    key(preferenceVersion) {
                        HomeTileGrid(
                            masoraVisible = masoraVisible,
                            columns = ShellAdaptive.homeGridColumns(windowMetrics),
                            onTile = callbacks::onTile,
                            onIndexPicker = callbacks::onIndexPicker,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DecorativeVerse() {
    val ink = if (isSystemInDarkTheme()) Color.White else HomeBrandColors.navy
    Column {
        Text(
            text = ShellCopy.DECORATIVE_VERSE,
            color = ink,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
        )
        Text(
            text = ShellCopy.DECORATIVE_VERSE_SOURCE,
            color = ink.copy(alpha = SECONDARY_ALPHA),
            fontSize = 13.sp,
        )
    }
}

private const val CAPSULE_CLEARANCE_DP = 84
private const val SECONDARY_ALPHA = 0.72f
