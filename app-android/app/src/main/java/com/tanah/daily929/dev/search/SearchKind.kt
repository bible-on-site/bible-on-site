package com.tanah.daily929.dev.search

/**
 * The seven search kinds of the unified search architecture, with their exact
 * Hebrew display names and availability prerequisites — the normative port of
 * the reference `SearchFilter` and `SearchKindAvailability`.
 */
enum class SearchKind(
    /** Exact Hebrew display name rendered on category chips and filter rows. */
    val hebrewName: String,
) {
    /** Search for authors/rabbis against starter-snapshot data. */
    AUTHOR("רב"),

    /** Search within pasuk text content through the local FTS5 verses index. */
    PASUK("תוכן פסוק"),

    /** Search within perush/commentary content through the local FTS5 notes index. */
    PERUSH("תוכן פירוש"),

    /** Search for a perek by name/source against the bundled catalog. */
    PEREK("פרק"),

    /** Search within article content through the remote GraphQL semantic index. */
    ARTICLES("תוכן מאמרים"),

    /** Search Tanahpedia encyclopedia entries through the remote GraphQL provider. */
    TANAHPEDIA("תנכפדיה"),

    /** Search local app screens and navigation destinations — always available. */
    SCREEN("מסך"),
    ;

    /** Whether this kind is served remotely and therefore needs connectivity. */
    fun requiresNetwork(): Boolean = this == ARTICLES || this == TANAHPEDIA

    /** Kind-ordering constants. */
    companion object {
        /** The reference's sheet ordering: screens first, then the enum order. */
        val sheetOrder: List<SearchKind> =
            entries.sortedBy { if (it == SCREEN) 0 else 1 }
    }
}

/** Availability rules for a search kind — exact copy of the reference's sheet reasons. */
object SearchKindAvailability {
    /** Supporting text shown on a disabled remote-kind row while offline. */
    const val NETWORK_REASON = "חיבור רשת נדרש"

    /** Supporting text shown on the תוכן פירוש row without the commentary pack. */
    const val COMMENTARY_PACK_REASON = "נדרשת חבילת פירושים"

    /** The pack-missing availability message with its download affordance. */
    const val COMMENTARY_DOWNLOAD_HINT = "לחיפוש בפירושים, הורידו את הפירושים בהגדרות"

    /** Why [kind] cannot serve searches under these conditions, or null when it can. */
    fun unavailableReason(kind: SearchKind, isOnline: Boolean, commentaryPackAvailable: Boolean): String? = when {
        kind == SearchKind.PERUSH && !commentaryPackAvailable -> COMMENTARY_PACK_REASON
        kind.requiresNetwork() && !isOnline -> NETWORK_REASON
        else -> null
    }

    /** Whether [kind] can serve a search under these conditions. */
    fun isAvailable(kind: SearchKind, isOnline: Boolean, commentaryPackAvailable: Boolean): Boolean =
        unavailableReason(kind, isOnline, commentaryPackAvailable) == null

    /** The offline availability message for a skipped remote kind. */
    fun offlineMessage(kind: SearchKind): String = "חיפוש ${kind.hebrewName} זמין רק עם חיבור רשת"
}
