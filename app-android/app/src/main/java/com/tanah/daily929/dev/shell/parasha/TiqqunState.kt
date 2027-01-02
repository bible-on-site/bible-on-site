package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore

/** What the reader sees of each column. */
internal enum class TiqqunView(val label: String) {
    SCROLL("ספר תורה"),
    BOTH("זה מול זה"),
    POINTED("ניקוד וטעמים"),
}

/**
 * What holds the scroll. Named by the object rather than by community: the upright
 * case is a Mizrahi and Yemenite custom, while other Sephardi communities read from
 * bare rollers as Ashkenazim do.
 */
internal enum class TiqqunCasing(val id: String, val label: String, val automationId: String) {
    ROLLERS("rollers", "עצי חיים", "TiqqunCasingRollersChip"),
    TIK("tik", "תיק", "TiqqunCasingTikChip"),
}

/** One scroll row temporarily shown in its vocalized form. */
internal data class TiqqunPeekedRow(val surfaceId: String, val columnNumber: Int, val rowIndex: Int)

/** The scroll columns of the open parasha and the reader's choices for them. */
internal class TiqqunState(private val store: PreferenceKeyValueStore) {
    /** Unit the loaded [columns] belong to. */
    var unitId by mutableStateOf<Int?>(null)
        private set

    /** Columns of [unitId]; empty when the layout could not be read. */
    var columns by mutableStateOf<List<ScrollColumn>>(emptyList())
        private set

    /** Computed Haftarah scrolls of [unitId], one per published custom variant. */
    var haftarahScrolls by mutableStateOf<List<HaftarahScroll>>(emptyList())
        private set

    var view by mutableStateOf(TiqqunView.SCROLL)
        private set

    /** The row currently vocalized in place on the scroll side. */
    var peekedRow by mutableStateOf<TiqqunPeekedRow?>(null)
        private set

    /** The chosen outside, kept between visits. */
    var casing by mutableStateOf(
        store.getString(KEY_CASING, "").let { id -> TiqqunCasing.entries.firstOrNull { it.id == id } }
            ?: TiqqunCasing.ROLLERS,
    )
        private set

    /** Whether the columns of [unitId] are ready; a failed load is tried again on the next visit. */
    fun isLoaded(unitId: Int): Boolean = this.unitId == unitId && columns.isNotEmpty()

    fun show(unitId: Int, columns: List<ScrollColumn>, haftarahScrolls: List<HaftarahScroll> = emptyList()) {
        this.columns = columns
        this.haftarahScrolls = haftarahScrolls
        this.unitId = unitId
        peekedRow = null
    }

    fun choose(casing: TiqqunCasing) {
        this.casing = casing
        store.putString(KEY_CASING, casing.id)
    }

    /** Chooses one text view; a row peek belongs to the scroll side alone. */
    fun choose(view: TiqqunView) {
        if (this.view != view) {
            peekedRow = null
        }
        this.view = view
    }

    /** Shows [rowIndex] of [columnNumber] on [surfaceId] vocalized, or closes that row when it is already shown. */
    fun togglePeek(surfaceId: String, columnNumber: Int, rowIndex: Int) {
        peekedRow = TiqqunPeekedRow(surfaceId, columnNumber, rowIndex).takeUnless { it == peekedRow }
    }

    /** A coarse activation moves between the scroll letters and the vocalized text of the same rows. */
    fun toggleText() {
        choose(if (view == TiqqunView.SCROLL) TiqqunView.POINTED else TiqqunView.SCROLL)
    }

    private companion object {
        const val KEY_CASING = "tiqqunCasing"
    }
}
