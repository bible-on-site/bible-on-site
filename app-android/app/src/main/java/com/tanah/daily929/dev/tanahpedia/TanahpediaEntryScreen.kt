package com.tanah.daily929.dev.tanahpedia

import android.graphics.Typeface
import android.text.Html
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.text.style.UnderlineSpan
import android.text.style.URLSpan
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import com.tanah.daily929.dev.shell.automationResourceId

/** Resolves the entry analytics state; unresolved and non-canonical states keep the stable family. */
internal fun pediaEntryAnalyticsScreen(value: PediaEntryResult?) = when (value) {
    is PediaEntryResult.Found -> AnalyticsScreens.forPediaEntry(value.detail.uniqueName, value.detail.title)
    is PediaEntryResult.Ambiguous -> AnalyticsScreens.forPediaEntry(null, null)
    PediaEntryResult.NotFound -> AnalyticsScreens.forPediaEntry(null, null)
    null -> null
}

@Composable
internal fun TanahpediaEntryScreen(
    slug: String,
    repository: TanahpediaRepository,
    actions: PediaEntryActions,
    fontScale: Float,
    modifier: Modifier,
) {
    var state by remember(slug) { mutableStateOf<PediaLoad<PediaEntryResult>>(PediaLoad.Loading) }
    var attempt by remember(slug) { mutableIntStateOf(0) }
    val value = (state as? PediaLoad.Ready)?.value
    val analyticsVisit = remember(slug) { AnalyticsVisit<String>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    LaunchedEffect(analyticsVisit, value) {
        analyticsVisit.report(slug) { pediaEntryAnalyticsScreen(value) }
    }
    LaunchedEffect(repository, slug, attempt) {
        state = PediaLoad.Loading
        state = loadPedia { repository.entry(slug) }
    }
    Column(modifier.padding(horizontal = 16.dp)) {
        val title = (value as? PediaEntryResult.Found)?.detail?.title ?: "תנכפדיה"
        PediaTopBar(title, "TanahpediaEntryMenuButton", null, actions.back)
        PediaLoadStatus(state) { attempt++ }
        when (value) {
            is PediaEntryResult.Found -> PediaEntryContent(value.detail, repository, actions, fontScale)
            is PediaEntryResult.Ambiguous -> {
                PediaHeading("בחרו ערך")
                value.targets.forEach { target ->
                    TextButton(onClick = { actions.openEntry(target.uniqueName) }) {
                        PediaText(target.label ?: target.title)
                    }
                }
            }
            PediaEntryResult.NotFound -> PediaText("הערך לא נמצא")
            null -> Unit
        }
    }
}

@Composable
private fun PediaEntryContent(
    detail: PediaDetail,
    repository: TanahpediaRepository,
    actions: PediaEntryActions,
    fontScale: Float,
) {
    val scroll = rememberScrollState()
    val progress = remember(detail.id) { PediaBodyPosition() }
    PediaEntryProgress(detail, scroll, progress)
    Column(
        Modifier.onGloballyPositioned { progress.top = it.positionInRoot().y }.verticalScroll(scroll),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ReadingTimeFormatter.formatReadingTimeLabel(detail.readingMetric?.estimatedSeconds)?.let {
            PediaText(it, Modifier.automationResourceId("TanahpediaReadingTimeBadge"))
        }
        detail.orderedImages.forEach { link ->
            key(link.image.imageId) { PediaImageCard(link.image, actions.openLink) }
        }
        if (detail.entities.any { it.entityType == "PLACE" }) TanahpediaPlaceMapSection(repository, detail.id)
        PediaEntryFamily(
            repository,
            detail.entities.firstOrNull { it.entityType == "PERSON" }?.entityId,
            actions.openEntry,
        )
        detail.content?.takeIf { it.isNotBlank() }?.let { html ->
            PediaHtml(html, actions.openLink, fontScale, Modifier.fillMaxWidth().onGloballyPositioned {
                progress.bodyTop = it.positionInRoot().y - progress.top + scroll.value
                progress.bodyHeight = it.size.height
            })
        }
        if (detail.entities.isNotEmpty()) {
            PediaHeading("ישויות מקושרות")
            detail.entities.forEach { PediaText(it.entityName) }
        }
        PediaOccurrences(detail.occurrences, actions.source, actions.openOccurrence)
    }
}

private class PediaBodyPosition {
    var top = 0f
    var bodyTop by mutableFloatStateOf(0f)
    var bodyHeight by mutableIntStateOf(0)
}

@Composable
private fun PediaEntryProgress(detail: PediaDetail, scroll: ScrollState, position: PediaBodyPosition) {
    val units = remember(detail.progressUnits) {
        detail.progressUnits.map { ReadingProgressUnit(it.key, it.wordCount, it.cumulativeWords) }
    }
    if (units.isEmpty() || detail.content.isNullOrBlank()) return
    LinearProgressIndicator(
        progress = {
            val bodyOffset = scroll.value - position.bodyTop
            val endVisible = bodyOffset + scroll.viewportSize >= position.bodyHeight
            pediaProgress(bodyOffset, position.bodyHeight, units, detail.readingMetric?.wordCount, endVisible)
        },
        modifier = Modifier.fillMaxWidth().automationResourceId("TanahpediaReadingProgressBar"),
    )
}

internal fun pediaProgress(
    bodyOffset: Float,
    bodyHeight: Int,
    units: List<ReadingProgressUnit>,
    totalWords: Int?,
    endVisible: Boolean,
): Float {
    if (bodyHeight <= 0 || units.isEmpty()) return 0f
    val position = (bodyOffset / bodyHeight).coerceIn(0f, 1f) * units.size
    val index = position.toInt().coerceAtMost(units.lastIndex)
    return ReadingProgressEngine.fraction(
        units, totalWords, index, (position - index).toDouble(), endVisible,
    ).toFloat()
}

@Composable
private fun PediaOccurrences(
    occurrences: List<PediaOccurrence>,
    source: (Int) -> String?,
    open: (PediaOccurrenceTarget) -> Unit,
) {
    if (occurrences.isEmpty()) return
    PediaHeading("מופעים בתנ\"ך")
    occurrences.distinct().forEach { occurrence ->
        occurrence.toTarget()?.let { target ->
            val perek = source(occurrence.perekId) ?: "פרק ${Gematria.toLetters(occurrence.perekId)}"
            TextButton(onClick = { open(target) }) {
                PediaText("$perek ${Gematria.toLetters(occurrence.pasukNumber)}")
            }
        }
    }
}

@Composable
private fun PediaEntryFamily(repository: TanahpediaRepository, entityId: String?, openEntry: (String) -> Unit) {
    var family by remember(entityId) { mutableStateOf<PediaFamily?>(null) }
    LaunchedEffect(repository, entityId) {
        if (entityId != null) family = (loadPedia { repository.family(entityId) } as? PediaLoad.Ready)?.value
    }
    family?.let { data ->
        PediaHeading("משפחה")
        PediaFamilyGroup("הורים", data.parents, openEntry)
        PediaFamilyGroup("ילדים", data.children, openEntry)
        PediaFamilyGroup("בני זוג", data.spouses, openEntry)
        PediaFamilyGroup("אחים ואחיות", data.siblings.map { PediaFamilyEdge(it, null) }, openEntry)
    }
}

@Composable
private fun PediaFamilyGroup(label: String, relatives: List<PediaFamilyEdge>, openEntry: (String) -> Unit) {
    if (relatives.isEmpty()) return
    Text(label, style = MaterialTheme.typography.titleMedium)
    relatives.forEach { edge ->
        val person = edge.related
        val name = listOfNotNull(person.displayName, edge.sourceCitation).joinToString(" - ")
        person.entryUniqueName?.let { slug ->
            TextButton(onClick = { openEntry(slug) }) { PediaText(name) }
        } ?: PediaText(name)
    }
}

@Composable
internal fun PediaHtml(html: String, openLink: (String) -> Unit, scale: Float = 1f, modifier: Modifier = Modifier) {
    val style = MaterialTheme.typography.bodyLarge
    val links = TextLinkStyles(
        SpanStyle(color = MaterialTheme.colorScheme.primary, textDecoration = TextDecoration.Underline),
    )
    val text = remember(html, links, openLink) { pediaHtmlText(html, links, openLink) }
    Text(
        text,
        modifier,
        style = style.copy(
            fontSize = style.fontSize * scale,
            lineHeight = style.lineHeight * scale,
            textAlign = TextAlign.Start,
            textDirection = TextDirection.Rtl,
        ),
    )
}

internal fun pediaHtmlText(html: String, links: TextLinkStyles, openLink: (String) -> Unit): AnnotatedString {
    val parsed = Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT)
    return buildAnnotatedString {
        append(parsed.toString())
        parsed.getSpans(0, length, URLSpan::class.java).forEach { span ->
            addLink(
                LinkAnnotation.Clickable(span.url, links) { openLink(span.url) },
                parsed.getSpanStart(span), parsed.getSpanEnd(span),
            )
        }
        parsed.getSpans(0, length, StyleSpan::class.java).forEach { span ->
            val weight = FontWeight.Bold.takeIf { span.style and Typeface.BOLD != 0 }
            val italic = FontStyle.Italic.takeIf { span.style and Typeface.ITALIC != 0 }
            addStyle(
                SpanStyle(fontWeight = weight, fontStyle = italic),
                parsed.getSpanStart(span), parsed.getSpanEnd(span),
            )
        }
        parsed.getSpans(0, length, RelativeSizeSpan::class.java).forEach { span ->
            addStyle(SpanStyle(fontSize = span.sizeChange.em), parsed.getSpanStart(span), parsed.getSpanEnd(span))
        }
        parsed.getSpans(0, length, UnderlineSpan::class.java).forEach { span ->
            addStyle(
                SpanStyle(textDecoration = TextDecoration.Underline),
                parsed.getSpanStart(span), parsed.getSpanEnd(span),
            )
        }
    }
}
