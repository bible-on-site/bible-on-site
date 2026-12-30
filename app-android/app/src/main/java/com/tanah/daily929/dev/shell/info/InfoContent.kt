package com.tanah.daily929.dev.shell.info

import com.tanah.daily929.dev.config.LayeredAppConfiguration
import java.net.URLEncoder

internal const val SUPPORT_EMAIL = "tanah.site@gmail.com"

/** External destinations of the information screens. */
internal enum class InfoLink(
    /** Copy shown when no installed app can open the destination. */
    val failureMessage: String = "לא ניתן לפתוח את הקישור. נסו שוב",
) {
    WHATSAPP("לא ניתן לפתוח את וואטסאפ. נסו שוב"),
    TELEGRAM("לא ניתן לפתוח את טלגרם. נסו שוב"),
    CONTACT_EMAIL("לא ניתן לפתוח את אפליקציית הדואר. נסו שוב"),
    COPYRIGHT_EMAIL("לא ניתן לפתוח את אפליקציית הדואר. ניתן לשלוח דיווח לכתובת $SUPPORT_EMAIL"),
    PRIVACY_POLICY("לא ניתן לפתוח את מדיניות הפרטיות"),
    ACCESSIBILITY_STATEMENT("לא ניתן לפתוח את הצהרת הנגישות"),
    FONT_LICENSE,
    SEFARIA,
    DAN_BARRY,
    ;

    /** The privacy policy is pinned to production; other website pages follow the build lane. */
    fun url(configuration: LayeredAppConfiguration): String = when (this) {
        WHATSAPP -> "https://wa.me/37257078640"
        TELEGRAM -> "https://t.me/BibleOnSite"
        CONTACT_EMAIL -> "mailto:$SUPPORT_EMAIL?subject=" + encodeMailSubject("פניה מלומד")
        COPYRIGHT_EMAIL -> "mailto:$SUPPORT_EMAIL"
        PRIVACY_POLICY -> "${LayeredAppConfiguration.PRODUCTION_WEBSITE_URL}/#privacyPolicy"
        ACCESSIBILITY_STATEMENT -> configuration.accessibilityUrl()
        FONT_LICENSE -> "${configuration.websiteUrl()}/font-license.txt"
        SEFARIA -> "https://sefaria.org"
        DAN_BARRY -> "https://he.wikipedia.org/wiki/%D7%93%D7%9F_%D7%91%D7%90%D7%A8%D7%99"
    }

    private fun encodeMailSubject(subject: String): String =
        URLEncoder.encode(subject, Charsets.UTF_8.name()).replace("+", "%20")
}

/** One run of text inside a rich paragraph. */
internal data class InfoSpan(
    val text: String,
    val bold: Boolean = false,
    val link: InfoLink? = null,
)

/** A vertical block of a long-form information page. */
internal sealed interface InfoBlock {
    data class Title(val text: String) : InfoBlock

    data class Heading(val text: String) : InfoBlock

    data class Subheading(val text: String) : InfoBlock

    data class Paragraph(val text: String) : InfoBlock

    data class Rich(val spans: List<InfoSpan>) : InfoBlock

    data class Link(
        val label: String,
        val description: String,
        val target: InfoLink,
        val automationId: String? = null,
    ) : InfoBlock

    data object Divider : InfoBlock
}

/**
 * A daily-bulletin join channel. The join URL is always the website's stable
 * first-party route on the production host, never a provider invitation.
 */
internal enum class BulletinChannel(
    private val key: String,
    val title: String,
    val description: String,
    val joinLabel: String,
    val joinDescription: String,
    val failureMessage: String,
) {
    TELEGRAM(
        key = "telegram",
        title = "טלגרם",
        description = "ערוץ הטלגרם של העלון - פרק יומי ומבזקים קצרים.",
        joinLabel = "הצטרפות לערוץ",
        joinDescription = "הצטרפות לעלון היומי בטלגרם",
        failureMessage = "לא ניתן לפתוח את קישור הטלגרם. נסו שוב",
    ),
    WHATSAPP(
        key = "whatsapp",
        title = "ווטסאפ",
        description = "קבוצת הווטסאפ של העלון - פרק יומי ישירות לטלפון.",
        joinLabel = "הצטרפות לקבוצה",
        joinDescription = "הצטרפות לעלון היומי בווטסאפ",
        failureMessage = "לא ניתן לפתוח את קישור הווטסאפ. נסו שוב",
    ),
    EMAIL(
        key = "email",
        title = "דוא\"ל",
        description = "העלון היומי בתיבת הדוא\"ל שלכם, כל בוקר.",
        joinLabel = "הרשמה",
        joinDescription = "הרשמה לעלון היומי בדוא\"ל",
        failureMessage = "לא ניתן לפתוח את דף ההרשמה. נסו שוב",
    ),
    ;

    val joinUrl: String
        get() = "${LayeredAppConfiguration.PRODUCTION_WEBSITE_URL}/bulletin/$key/join"

    val automationId: String
        get() = "BulletinJoin" + key.replaceFirstChar(Char::uppercaseChar)
}
