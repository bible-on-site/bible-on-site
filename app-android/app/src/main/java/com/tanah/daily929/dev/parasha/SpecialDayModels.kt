package com.tanah.daily929.dev.parasha

/**
 * Special-day metadata curated in `parasha-division.json` and shipped in the
 * bundled Tanah database. The scope is the website's Eretz-Yisrael table:
 * no Diaspora second festival days are present.
 */
data class SpecialDayOccasion(
    /** Canonical Hebrew slug shared with the website tiqqun route. */
    val slug: String,
    /** Hebrew display name of the day or reading occasion. */
    val name: String,
    /** Landing-page group such as `תשרי` or `חנוכה וארבע פרשיות`. */
    val group: String,
    /** Whether the weekly parasha is read before this occasion's additional scrolls. */
    val withWeeklyParasha: Boolean,
    /** Editorial notes in authored order. */
    val notes: List<String>,
    /** Ordered unmerged Haftarah custom variants, empty on days without a Haftarah. */
    val haftarot: List<AuxiliaryReading>,
)

/** One aliyah of a special-day division in displayable canonical coordinates. */
data class TiqqunAliyah(
    /** 1-based ordinal inside its division. */
    val ordinal: Int,
    /** Role token (`aliyah` or `maftir`). */
    val role: String,
    /** Hebrew aliyah label, for example `שביעי`, `מפטיר`, or `חתן תורה`. */
    val label: String,
    /** Inclusive canonical range read for this aliyah. */
    val range: ScriptureRange,
    /** 0-based scroll it is read from; null only for data outside the rendered scrolls. */
    val scroll: Int?,
)

/** A documented way a special day's Torah reading is divided into aliyot. */
data class TiqqunDivision(
    /** Stable identifier inside the occasion, for example `weekday` or `rosh-chodesh`. */
    val id: String,
    /** Hebrew display label of the division. */
    val label: String,
    /** Customs that follow this division; empty for a common or date-keyed division. */
    val customs: List<String>,
    /** Curated upstream source token. */
    val source: String,
    /** Ordered aliyot in reading order. */
    val aliyot: List<TiqqunAliyah>,
)

/**
 * A special day resolved for the tiqqun reader. [scrolls] contains one merged
 * range list per Torah scroll taken out by the fullest division, in physical
 * reading order, while every division's aliyot point at the nearest scroll
 * opening exactly as the website resolves them.
 */
data class SpecialDayReading(
    /** Metadata and Haftarah variants of the occasion. */
    val occasion: SpecialDayOccasion,
    /** Merged canonical ranges of each Torah scroll, empty for Haftarah-only occasions. */
    val scrolls: List<List<ScriptureRange>>,
    /** Documented Torah-reading divisions in curated order; the first is the default. */
    val divisions: List<TiqqunDivision>,
)

/** One landing-page group of special days in curated order. */
data class SpecialDayGroup(
    /** Hebrew group name. */
    val name: String,
    /** Occasions belonging to the group, in curated order. */
    val readings: List<SpecialDayReading>,
)
