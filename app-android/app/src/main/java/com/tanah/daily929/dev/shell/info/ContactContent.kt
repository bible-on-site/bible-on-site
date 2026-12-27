package com.tanah.daily929.dev.shell.info

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.support.SupportDiagnosticsExporter

@Composable
internal fun ContactContent(openLink: (InfoLink) -> Unit, onExportSupportLogs: () -> Unit) {
    val dark = isSystemInDarkTheme()
    val whatsappBody = if (dark) WHATSAPP_BODY_DARK else WHATSAPP_BODY
    val telegramBody = if (dark) TELEGRAM_BODY_DARK else TELEGRAM_BODY
    val outgoingBubble = if (dark) OUTGOING_BUBBLE_DARK else OUTGOING_BUBBLE
    val telegramBubble = if (dark) INCOMING_TELEGRAM_BUBBLE_DARK else INCOMING_TELEGRAM_BUBBLE
    val neutralBubble = MaterialTheme.colorScheme.surfaceContainerHigh
    PageTitle("יצירת קשר")
    ChannelCard(R.drawable.ic_channel_whatsapp, WHATSAPP_BRAND, whatsappBody) {
        Bubble("דברו איתנו בווטסאפ", outgoingBubble, Alignment.End)
        Bubble("מה המספר?", neutralBubble, Alignment.Start)
        Bubble("לחצו כאן", outgoingBubble, Alignment.End, "פתיחת שיחת ווטסאפ") {
            openLink(InfoLink.WHATSAPP)
        }
    }
    ChannelCard(R.drawable.ic_channel_telegram, TELEGRAM_BRAND, telegramBody) {
        Bubble("אפשר לפנות בטלגרם?", neutralBubble, Alignment.Start)
        Bubble("כן", telegramBubble, Alignment.End)
        Bubble("\u200E@BibleOnSite", telegramBubble, Alignment.End, "פתיחת ערוץ הטלגרם") {
            openLink(InfoLink.TELEGRAM)
        }
    }
    ChannelCard(R.drawable.ic_channel_gmail, EMAIL_BRAND, MaterialTheme.colorScheme.surfaceContainerLow) {
        Bubble(SUPPORT_EMAIL, neutralBubble, Alignment.CenterHorizontally, "שליחת דואר אלקטרוני") {
            openLink(InfoLink.CONTACT_EMAIL)
        }
    }
    DiagnosticsCard(onExportSupportLogs)
}

@Composable
private fun DiagnosticsCard(onExport: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .semantics { testTagsAsResourceId = true },
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "אבחון",
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                text = "אם משהו לא עובד כצפוי, ייצאו את הלוגים ושלחו אותם לצוות התמיכה.",
                style = MaterialTheme.typography.bodyLarge,
            )
            OutlinedButton(
                onClick = onExport,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .testTag("com.tanah.daily929:id/ExportSupportLogsButton"),
            ) {
                Text(SupportDiagnosticsExporter.TITLE)
            }
        }
    }
}

/** A channel-branded card: an icon band above its content. */
@Composable
internal fun ChannelCard(
    @DrawableRes icon: Int,
    brand: Color,
    body: Color,
    content: @Composable ColumnScope.() -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = body,
            contentColor = MaterialTheme.colorScheme.onSurface,
        ),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(80.dp)
                .background(brand),
            contentAlignment = Alignment.Center,
        ) {
            Image(painter = painterResource(icon), contentDescription = null, modifier = Modifier.size(52.dp))
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

@Composable
private fun ColumnScope.Bubble(
    text: String,
    color: Color,
    alignment: Alignment.Horizontal,
    actionDescription: String? = null,
    onClick: (() -> Unit)? = null,
) {
    val action = if (onClick == null) {
        Modifier
    } else {
        Modifier.clickable(onClickLabel = actionDescription, role = Role.Button, onClick = onClick)
    }
    Box(
        modifier = Modifier
            .align(alignment)
            .background(color, MaterialTheme.shapes.small)
            .then(action)
            .heightIn(min = if (onClick == null) 0.dp else 48.dp)
            .padding(12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodyLarge,
            color = if (onClick == null) {
                MaterialTheme.colorScheme.onSurface
            } else {
                MaterialTheme.colorScheme.primary
            },
            textDecoration = if (onClick == null) null else TextDecoration.Underline,
        )
    }
}

internal val TELEGRAM_BRAND = Color(0xFF517BA3)
internal val WHATSAPP_BRAND = Color(0xFF075E55)
internal val EMAIL_BRAND = Color(0xFF404040)
private val OUTGOING_BUBBLE = Color(0xFFDCF8C6)
private val OUTGOING_BUBBLE_DARK = Color(0xFF1F3B2C)
private val INCOMING_TELEGRAM_BUBBLE = Color(0xFFEFFDDE)
private val INCOMING_TELEGRAM_BUBBLE_DARK = Color(0xFF213646)
private val WHATSAPP_BODY = Color(0xFFECE5DD)
private val WHATSAPP_BODY_DARK = Color(0xFF1C1E1B)
private val TELEGRAM_BODY = Color(0xFFE8E8E8)
private val TELEGRAM_BODY_DARK = Color(0xFF1B1F23)
