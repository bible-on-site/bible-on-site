package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule

// Pure cascading-selection logic of the three-column perek index picker.
// It is composable-free and host-testable, so it stays outside the dialog file.

internal fun sefarimFor(catalog: PerekCatalog, group: SeferGroup): List<List<CatalogPerek>> =
    catalog.perakim.values
        .filter { it.seferId in group.fromSefer..group.toSefer }
        .groupBy { it.seferId }
        .toSortedMap()
        .values
        .map { parts -> parts.sortedBy { it.perekId } }

/** The cascading first selections after a group tap, exactly as the reference picker performs them. */
internal fun pickerSelectionForGroup(catalog: PerekCatalog, group: SeferGroup): IndexPickerSelection {
    val firstSefer = sefarimFor(catalog, group).firstOrNull().orEmpty()
    return IndexPickerSelection(
        selectedGroup = group,
        selectedSeferKey = firstSefer.firstOrNull()?.perekId,
        visiblePerakim = firstSefer,
        selectedPerekId = firstSefer.firstOrNull()?.perekId,
    )
}

/** Resolves the full current-perek cascade, or an empty initial selection when there is no valid target. */
internal fun initialIndexPickerSelection(catalog: PerekCatalog, currentPerekId: Int?): IndexPickerSelection {
    val perek = currentPerekId?.let(catalog::getPerek)
    val group = perek?.let { target ->
        SeferGroup.entries.firstOrNull { target.seferId in it.fromSefer..it.toSefer }
    }
    if (perek == null || group == null) return IndexPickerSelection(null, null, emptyList(), null)
    val sefer = sefarimFor(catalog, group).firstOrNull { parts -> parts.firstOrNull()?.seferId == perek.seferId }
        .orEmpty()
    return IndexPickerSelection(
        selectedGroup = group,
        selectedSeferKey = sefer.firstOrNull()?.perekId,
        visiblePerakim = sefer,
        selectedPerekId = perek.perekId.takeIf { id -> sefer.any { it.perekId == id } },
    )
}

/**
 * The preselection target the shell passes when opening the picker: the live reader's
 * perek first, then the home featured perek, then the very first perek — the reference
 * home passes `Math.Max(1, featuredPerekId)`, so the picker never opens empty-handed.
 */
internal fun pickerTargetPerekId(readerPerekId: Int?, featuredPerekId: Int?): Int =
    readerPerekId?.takeIf { it > 0 }
        ?: featuredPerekId?.takeIf { it > 0 }
        ?: PerekSchedule.FIRST_PEREK_ID
