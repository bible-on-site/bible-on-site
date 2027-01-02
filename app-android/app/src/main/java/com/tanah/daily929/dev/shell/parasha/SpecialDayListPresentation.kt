package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.SpecialDayReading

/**
 * The landing-row reference of a special day. The reference describes the scroll
 * of the first aliyah in the default division, so Rosh Chodesh additions name
 * their own scroll rather than the weekly parasha's first scroll; Haftarah-only
 * days carry the website's `הפטרה` label.
 */
internal fun specialDayListSubtitle(reading: SpecialDayReading, perekCatalog: PerekCatalog?): String {
    val firstScroll = reading.divisions.firstOrNull()?.aliyot?.firstOrNull()?.scroll
    val ranges = firstScroll?.let { reading.scrolls.getOrNull(it) }.orEmpty()
    if (ranges.isEmpty()) return COPY_HAFTARAH_ONLY
    return ranges.joinToString(", ") { range -> ParashaDisplayBuilder.rangeLabel(range, perekCatalog) }
}

private const val COPY_HAFTARAH_ONLY = "הפטרה"
