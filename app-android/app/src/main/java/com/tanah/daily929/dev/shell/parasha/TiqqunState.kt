package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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

/** The scroll columns of the open parasha and the reader's choices for them. */
internal class TiqqunState(private val store: PreferenceKeyValueStore) {
    /** Unit the loaded [columns] belong to. */
    var unitId by mutableStateOf<Int?>(null)
        private set

    /** Columns of [unitId]; empty when the layout could not be read. */
    var columns by mutableStateOf<List<ScrollColumn>>(emptyList())
        private set

    var view by mutableStateOf(TiqqunView.SCROLL)

    /** The chosen outside, kept between visits. */
    var casing by mutableStateOf(
        store.getString(KEY_CASING, "").let { id -> TiqqunCasing.entries.firstOrNull { it.id == id } }
            ?: TiqqunCasing.ROLLERS,
    )
        private set

    /** Whether the columns of [unitId] are ready; a failed load is tried again on the next visit. */
    fun isLoaded(unitId: Int): Boolean = this.unitId == unitId && columns.isNotEmpty()

    fun show(unitId: Int, columns: List<ScrollColumn>) {
        this.columns = columns
        this.unitId = unitId
    }

    fun choose(casing: TiqqunCasing) {
        this.casing = casing
        store.putString(KEY_CASING, casing.id)
    }

    /** A tap moves between the scroll letters and the vocalized text of the same rows. */
    fun toggleText() {
        view = if (view == TiqqunView.SCROLL) TiqqunView.POINTED else TiqqunView.SCROLL
    }

    private companion object {
        const val KEY_CASING = "tiqqunCasing"
    }
}
