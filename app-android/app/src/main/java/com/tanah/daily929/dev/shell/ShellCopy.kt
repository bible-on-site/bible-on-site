package com.tanah.daily929.dev.shell

/**
 * Contractual Hebrew copy and brand constants of the offline shell. The copy
 * strings are pinned by the home-screen and navigation specifications — they
 * are part of the executable contract, not decoration. Centralizing them here
 * keeps the view factories free of duplication and gives host tests one
 * authoritative inventory.
 */
internal object ShellCopy {
    /** Application wordmark shown in the home header and the loading screen. */
    const val WORDMARK = "על הפרק"

    /** Loading screen brand title. */
    const val LOADING_TITLE = "תנ\"ך על הפרק"

    /** Loading screen subtitle. */
    const val LOADING_SUBTITLE = "לימוד יומי"

    /** Loading screen progress copy. */
    const val LOADING_PROGRESS = "מתחבר לפרק..."

    /** Header preferences button copy. */
    const val PREFERENCES = "העדפות"

    /** Global search fake-field placeholder. */
    const val SEARCH_PLACEHOLDER = "חיפוש בתנ\"ך ובאפליקציה"

    /** Hero tagline, first line. */
    const val HERO_LINE_ONE = "פרק אחד."

    /** Hero tagline, second line. */
    const val HERO_LINE_TWO = "עולם שלם."

    /** Small hero label. */
    const val HERO_TODAY = "היום"

    /** Featured card heading for today's perek. */
    const val FEATURED_HEADING_TODAY = "הפרק היומי"

    /** Featured card caption for today's perek. */
    const val FEATURED_CAPTION_TODAY = "פותחים היום"

    /** Featured card action for today's perek. */
    const val FEATURED_ACTION_TODAY = "לפרק של היום"

    /** Featured card heading for last-learnt mode. */
    const val FEATURED_HEADING_LAST_LEARNT = "הפרק האחרון שלמדתי"

    /** Featured card action for last-learnt mode. */
    const val FEATURED_ACTION_LAST_LEARNT = "המשך לימוד"

    /** Featured card loading copy — the card is disabled while it shows. */
    const val FEATURED_LOADING = "טוען את הפרק…"

    /** Featured card error copy — never a spinner forever. */
    const val FEATURED_ERROR = "לא ניתן לטעון את הפרק כרגע"

    /** Featured card retry action copy. */
    const val FEATURED_RETRY = "ניסיון נוסף"

    /** Pasuk count label prefix on the featured card. */
    const val FEATURED_PESUKIM = "פסוקים"

    /** Article count label for today's perek. */
    const val FEATURED_ARTICLES_TODAY = "מאמרים היום"

    /** Article count label for last-learnt mode. */
    const val FEATURED_ARTICLES_PLAIN = "מאמרים"

    /** Decorative verse text. */
    const val DECORATIVE_VERSE = "גַּל עֵינַי וְאַבִּיטָה נִפְלָאוֹת מִתּוֹרָתֶךָ"

    /** Decorative verse attribution. */
    const val DECORATIVE_VERSE_SOURCE = "תהלים קיט יח"

    /** Featured-card accessibility announcement for today's perek. */
    const val FEATURED_ACCESSIBILITY_TODAY_PREFIX = "פתיחת הפרק היומי, "

    /** Featured-card accessibility announcement for last-learnt mode. */
    const val FEATURED_ACCESSIBILITY_LAST_LEARNT_PREFIX = "המשך לימוד בפרק האחרון, "
}

/** Brand palette of the offline shell — the reference light-theme surface colors. */
internal object ShellColors {
    /** Primary brand blue — loading background and accent surfaces. */
    const val PRIMARY = 0xFF1552AC.toInt()

    /** Light brand blue — secondary accents. */
    const val PRIMARY_LIGHT = 0xFF4A7FC7.toInt()

    /** Pale blue surface — tiles and search field. */
    const val SECONDARY_SURFACE = 0xFFE8F0FA.toInt()

    /** Deep brand blue — heading ink. */
    const val TERTIARY_INK = 0xFF0D3D7A.toInt()

    /** Home background — light-theme white. */
    const val HOME_BACKGROUND = 0xFFFFFFFF.toInt()

    /** Featured-card accent used by the reference hero border. */
    const val FEATURED_ACCENT = 0xFF2866E7.toInt()

    /** Neutral body ink. */
    const val BODY_INK = 0xFF242424.toInt()

    /** Muted caption ink. */
    const val MUTED_INK = 0xFF6B6B6B.toInt()

    /** Card hairline stroke. */
    const val CARD_STROKE = 0xFFD7E1F2.toInt()

    /** On-primary ink — loading copy and inverse buttons. */
    const val ON_PRIMARY = 0xFFFFFFFF.toInt()
}
