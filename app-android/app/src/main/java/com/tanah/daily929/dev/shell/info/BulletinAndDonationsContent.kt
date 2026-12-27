package com.tanah.daily929.dev.shell.info

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun BulletinContent(onJoin: (BulletinChannel) -> Unit) {
    PageTitle("עלון יומי")
    CenteredText("קבלו את הלימוד היומי ישירות אליכם")
    BulletinChannel.entries.forEach { channel ->
        val (icon, brand) = when (channel) {
            BulletinChannel.TELEGRAM -> R.drawable.ic_channel_telegram to TELEGRAM_BRAND
            BulletinChannel.WHATSAPP -> R.drawable.ic_channel_whatsapp to WHATSAPP_BRAND
            BulletinChannel.EMAIL -> R.drawable.ic_channel_envelope to EMAIL_BRAND
        }
        ChannelCard(icon, brand, MaterialTheme.colorScheme.surfaceContainerLow) {
            CenteredText(channel.title, MaterialTheme.colorScheme.onSurface, FontWeight.Bold)
            CenteredText(channel.description, MaterialTheme.colorScheme.onSurfaceVariant)
            Button(
                onClick = { onJoin(channel) },
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .automationResourceId(channel.automationId, channel.joinDescription),
            ) {
                Text(channel.joinLabel)
            }
        }
    }
}

@Composable
internal fun DonationsContent(onContact: () -> Unit) {
    PageTitle("תרומות")
    Surface(
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = DONATIONS_APPEAL,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(20.dp),
        )
    }
    TextButton(
        onClick = onContact,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp),
    ) {
        Text(text = "צור קשר", textDecoration = TextDecoration.Underline)
        Text(text = " למתן תרומה", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    CenteredText("תודה רבה על תמיכתכם!", MaterialTheme.colorScheme.primary, FontWeight.Bold)
}

@Composable
private fun CenteredText(
    text: String,
    color: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    weight: FontWeight? = null,
) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodyLarge,
        color = color,
        fontWeight = weight,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

private val DONATIONS_APPEAL = """
    פיתוח ותחזוק התוכנית דורשים משאבים רבים.
    נשמח אם תוכלו להשתתף בנטל.
    איננו מציגים פרסומות.
    ההכנסות קודש ל'תנ"ך על הפרק'.

    ניתן להקדיש לימוד למטרות קדושות כגון:
    לעילוי נשמת יקירכם, לרפואה, לזיווג וכדומה.
""".trimIndent()
