package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.shell.ShellAutomation
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.ShellCopy
import com.tanah.daily929.dev.shell.theme.ShellFontFamily

private const val FEATURED_GLYPH_ROTATION = -12f
private const val FEATURED_GLYPH_ALPHA = 0.13f

/** The mode-dependent copy set of the featured card. */
internal data class FeaturedCardCopy(
    /** Heading copy — mode dependent. */
    val heading: String,

    /** Caption copy or null when the mode hides it. */
    val caption: String?,

    /** Action-button copy. */
    val actionCopy: String,

    /** The article-count label — `מאמרים היום` or `מאמרים`. */
    val articleLabel: String,

    /** Whether the card resolves in today's mode — drives the accessibility announcement. */
    val todayMode: Boolean,
)

/** The resolved-card content model — copy precomputed by the home binder. */
internal data class FeaturedCardResolvedModel(
    /** The resolved perek's catalog identity — the index picker preselects it as the reference picker does. */
    val perekId: Int,

    /** The mode-dependent copy set. */
    val copy: FeaturedCardCopy,

    /** The perek source line (`בראשית א` style). */
    val source: String,

    /** Display ordinal of the perek within its sefer or split. */
    val perekNumber: Int,

    /** The perek title, empty when the catalog carries none. */
    val title: String,

    /** Preformatted pesukim-count label (`16 פסוקים` shape). */
    val verseCountLabel: String,

    /** Preformatted article-count label, null when the snapshot count is unknown. */
    val articleCountLabel: String?,

    /** Preformatted action-button label including its arrow affordance. */
    val actionLabel: String,
) {
    /** The resolved perek's Hebrew numeral, used as a decorative glyph. */
    val decorativeGlyph: String get() = Gematria.toLetters(perekNumber)
}

/** The contractual loading/resolved/error state of the featured perek card. */
internal sealed interface FeaturedCardUiState {
    /** Disabled loading state — the card exists but carries no resolution. */
    data object Loading : FeaturedCardUiState

    /** Resolved state — the card is tappable and populated. */
    data class Resolved(
        /** The fully prepared card model. */
        val model: FeaturedCardResolvedModel,
    ) : FeaturedCardUiState

    /** Error state — retry replaces resolution, never a spinner forever. */
    data object Error : FeaturedCardUiState
}

/**
 * The featured perek card as a Material 3 surface. It preserves the three
 * contractual states and the `HomeDaily*` UiAutomator resource-id inventory
 * through Compose test tags exposed as resource ids by the shell root.
 */
@Composable
internal fun FeaturedCard(
    state: FeaturedCardUiState,
    onOpen: () -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val accessibilityText = when (state) {
        FeaturedCardUiState.Loading -> ShellCopy.FEATURED_LOADING
        FeaturedCardUiState.Error -> ShellCopy.FEATURED_ERROR
        is FeaturedCardUiState.Resolved -> {
            val prefix = if (state.model.copy.todayMode) {
                ShellCopy.FEATURED_ACCESSIBILITY_TODAY_PREFIX
            } else {
                ShellCopy.FEATURED_ACCESSIBILITY_LAST_LEARNT_PREFIX
            }
            prefix + state.model.source
        }
    }
    val clickableModifier = if (state is FeaturedCardUiState.Resolved) {
        Modifier.clickable(role = Role.Button, onClick = onOpen)
    } else {
        Modifier
    }
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .automationResourceId("HomeDailyPerek", accessibilityText)
            .then(clickableModifier),
        shape = RoundedCornerShape(28.dp),
        color = HomeBrandColors.navy,
    ) {
        FeaturedCardContent(state, onRetry)
    }
}

@Composable
private fun FeaturedCardContent(state: FeaturedCardUiState, onRetry: () -> Unit) {
    Box {
        if (state is FeaturedCardUiState.Resolved && state.model.decorativeGlyph.isNotEmpty()) {
            FeaturedCardGlyph(state.model.decorativeGlyph, Modifier.matchParentSize())
        }
        Column(modifier = Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when (state) {
                FeaturedCardUiState.Loading -> FeaturedCardMessage(ShellCopy.FEATURED_LOADING)
                FeaturedCardUiState.Error -> {
                    FeaturedCardMessage(ShellCopy.FEATURED_ERROR)
                    Spacer(modifier = Modifier.height(12.dp))
                    TextButton(
                        onClick = onRetry,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp),
                    ) {
                        Text(ShellCopy.FEATURED_RETRY)
                    }
                }
                is FeaturedCardUiState.Resolved -> ResolvedFeaturedCard(state.model)
            }
        }
    }
}

@Composable
private fun FeaturedCardGlyph(glyph: String, modifier: Modifier) {
    Box(modifier.padding(horizontal = 24.dp), contentAlignment = Alignment.CenterEnd) {
        Text(
            text = glyph,
            modifier = Modifier
                .rotate(FEATURED_GLYPH_ROTATION)
                .clearAndSetSemantics { hideFromAccessibility() },
            color = Color.White.copy(alpha = FEATURED_GLYPH_ALPHA),
            fontFamily = ShellFontFamily,
            fontSize = 156.sp,
            maxLines = 1,
        )
    }
}

@Composable
private fun FeaturedCardMessage(message: String) {
    Text(
        text = message,
        modifier = Modifier
            .fillMaxWidth()
            .testTag(ShellAutomation.resourceId("HomeDailySource")),
        color = Color.White,
        fontSize = 32.sp,
        fontWeight = FontWeight.Bold,
        textAlign = TextAlign.Start,
    )
}

@Composable
private fun ResolvedFeaturedCard(model: FeaturedCardResolvedModel) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(
            text = model.copy.heading,
            color = Color.White,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
        )
        model.copy.caption?.let { caption ->
            Text(
                text = caption,
                color = Color.White,
                fontSize = 12.sp,
            )
        }
    }
    Text(
        text = model.source,
        modifier = Modifier.testTag(ShellAutomation.resourceId("HomeDailySource")),
        color = Color.White,
        fontSize = 32.sp,
        fontWeight = FontWeight.Bold,
    )
    if (model.title.isNotEmpty()) {
        Text(
            text = model.title,
            color = Color.White,
            fontSize = 14.sp,
            maxLines = 2,
        )
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                text = model.verseCountLabel,
                modifier = Modifier.testTag(ShellAutomation.resourceId("HomeVerseCount")),
                color = Color.White,
                fontSize = 13.sp,
            )
            model.articleCountLabel?.let { articleCount ->
                Text(
                    text = articleCount,
                    modifier = Modifier.testTag(ShellAutomation.resourceId("HomeArticleCount")),
                    color = Color.White,
                    fontSize = 13.sp,
                )
            }
        }
        FeaturedActionPill(model.actionLabel)
    }
}

@Composable
private fun FeaturedActionPill(actionLabel: String) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = HomeBrandColors.brightBlue,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 17.dp, vertical = 13.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = actionLabel.removeSuffix(" ←"),
                color = Color.White,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "←",
                color = Color.White,
                fontSize = 22.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}
