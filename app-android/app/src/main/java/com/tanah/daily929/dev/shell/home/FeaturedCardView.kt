package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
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
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        tonalElevation = 1.dp,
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
        Column(modifier = Modifier.padding(18.dp)) {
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
            color = MaterialTheme.colorScheme.onSurface.copy(alpha = FEATURED_GLYPH_ALPHA),
            fontFamily = ShellFontFamily,
            fontSize = 100.sp,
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
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.titleLarge,
        textAlign = TextAlign.Start,
    )
}

@Composable
private fun ResolvedFeaturedCard(model: FeaturedCardResolvedModel) {
    Text(
        text = model.copy.heading,
        color = MaterialTheme.colorScheme.primary,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
    )
    model.copy.caption?.let { caption ->
        Text(
            text = caption,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
        )
    }
    Spacer(modifier = Modifier.height(4.dp))
    Text(
        text = model.source,
        modifier = Modifier.testTag(ShellAutomation.resourceId("HomeDailySource")),
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.titleLarge,
    )
    if (model.title.isNotEmpty()) {
        Text(
            text = model.title,
            color = MaterialTheme.colorScheme.onSurface,
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 2,
        )
    }
    Text(
        text = model.verseCountLabel,
        modifier = Modifier.testTag(ShellAutomation.resourceId("HomeVerseCount")),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
    )
    model.articleCountLabel?.let { articleCount ->
        Text(
            text = articleCount,
            modifier = Modifier.testTag(ShellAutomation.resourceId("HomeArticleCount")),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.labelMedium,
        )
    }
    Spacer(modifier = Modifier.height(12.dp))
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.primary,
    ) {
        Text(
            text = featuredActionText(model.actionLabel),
            modifier = Modifier.padding(vertical = 10.dp),
            color = MaterialTheme.colorScheme.onPrimary,
            style = MaterialTheme.typography.labelLarge,
            textAlign = TextAlign.Center,
        )
    }
}

private fun featuredActionText(label: String) = buildAnnotatedString {
    append(label)
    if (label.endsWith('←')) {
        addStyle(SpanStyle(fontFamily = FontFamily.Default), length - 1, length)
    }
}
