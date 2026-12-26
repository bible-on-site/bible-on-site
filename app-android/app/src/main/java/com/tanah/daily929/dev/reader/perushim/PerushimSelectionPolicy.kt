package com.tanah.daily929.dev.reader.perushim

/** Pure checkbox/selection-cap policy shared by the sheet, reader state, and tests. */
object PerushimSelectionPolicy {
    /** Toggles [perushId]; adding beyond [limit] is refused and returns the unchanged ids. */
    fun toggle(checkedIds: List<Int>, perushId: Int, limit: Int): List<Int> = when {
        perushId in checkedIds -> checkedIds - perushId
        checkedIds.size >= limit.coerceAtLeast(1) -> checkedIds
        else -> checkedIds + perushId
    }

    /**
     * Reveals a search hit even when every inline slot is occupied: the tail
     * of the session selection makes room exactly like the reference, without
     * disturbing an already-visible hit.
     */
    fun showForSearch(checkedIds: List<Int>, perushId: Int, limit: Int): List<Int> {
        if (perushId in checkedIds) {
            return checkedIds
        }
        val safeLimit = limit.coerceAtLeast(1)
        return checkedIds.take((safeLimit - 1).coerceAtLeast(0)) + perushId
    }

    /** Drops ids unavailable in the current chapter and trims the session state into the cap. */
    fun reconcile(checkedIds: List<Int>, availableIds: Collection<Int>, limit: Int): List<Int> {
        val available = availableIds.toSet()
        return checkedIds.filter { it in available }.take(limit.coerceAtLeast(1))
    }

    /** Whether an unchecked row is enabled under the cap; checked rows always stay tappable. */
    fun rowEnabled(checkedIds: List<Int>, perushId: Int, limit: Int): Boolean =
        perushId in checkedIds || checkedIds.size < limit.coerceAtLeast(1)

    /** Exact Hebrew selection-status copy. */
    fun selectionStatus(checkedCount: Int, limit: Int): String = "נבחרו $checkedCount מתוך $limit"

    /** Exact Hebrew cap explanatory copy. */
    fun limitMessage(limit: Int): String = "ניתן להציג עד $limit פירושים על הפרק. ניתן לשנות בהעדפות."
}
