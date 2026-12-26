package com.tanah.daily929.dev.shell.info

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun TermsBlocks(openLink: (InfoLink) -> Unit) {
    TermsContent.BLOCKS.forEach { block ->
        when (block) {
            is InfoBlock.Title -> PageTitle(block.text)
            is InfoBlock.Heading -> SectionText(block.text, MaterialTheme.typography.titleLarge)
            is InfoBlock.Subheading -> SectionText(block.text, MaterialTheme.typography.titleMedium)
            is InfoBlock.Paragraph -> Text(
                text = block.text,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            is InfoBlock.Rich -> RichParagraph(block.spans, openLink)
            is InfoBlock.Link -> LinkRow(block, openLink)
            InfoBlock.Divider -> HorizontalDivider()
        }
    }
}

@Composable
private fun SectionText(text: String, style: TextStyle) {
    Text(
        text = text,
        style = style,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun RichParagraph(spans: List<InfoSpan>, openLink: (InfoLink) -> Unit) {
    val linkStyles = TextLinkStyles(
        SpanStyle(color = MaterialTheme.colorScheme.primary, textDecoration = TextDecoration.Underline),
    )
    val text = buildAnnotatedString {
        spans.forEach { span ->
            val link = span.link
            when {
                link != null -> withLink(
                    LinkAnnotation.Clickable(link.name, linkStyles) { openLink(link) },
                ) { append(span.text) }
                span.bold -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(span.text) }
                else -> append(span.text)
            }
        }
    }
    Text(
        text = text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun LinkRow(link: InfoBlock.Link, openLink: (InfoLink) -> Unit) {
    val automation = link.automationId?.let { Modifier.automationResourceId(it, link.description) } ?: Modifier
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(onClickLabel = link.description, role = Role.Button) { openLink(link.target) }
            .then(automation),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = link.label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.primary,
            textDecoration = TextDecoration.Underline,
        )
    }
}
