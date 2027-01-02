package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.ScriptureRange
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

/** Ranges and display identity of one Torah scroll before its columns are computed. */
internal class TiqqunTorahScrollRequest(
    val surfaceId: String,
    val ranges: List<ScriptureRange>,
    val title: String?,
    val scrollIndex: Int,
)

/** One Torah scroll surface with its computed physical columns. */
internal class TiqqunTorahScrollData(
    val surfaceId: String,
    val ranges: List<ScriptureRange>,
    val title: String?,
    val scrollIndex: Int,
    val columns: List<ScrollColumn>,
)

/** The scroll columns of the open parasha or special day and the reader's choices for them. */
internal class TiqqunState(private val store: PreferenceKeyValueStore) {
    /** Stable key of the loaded parasha or special-day reading. */
    var readingKey by mutableStateOf<String?>(null)
        private set

    /** Torah scroll surfaces of [readingKey], empty for a Haftarah-only reading or a failed load. */
    var torahScrolls by mutableStateOf<List<TiqqunTorahScrollData>>(emptyList())
        private set

    /** Columns of the first Torah surface, kept for the weekly parasha's single-scroll reader. */
    val columns: List<ScrollColumn> get() = torahScrolls.firstOrNull()?.columns.orEmpty()

    /** Computed Haftarah scrolls of [readingKey], one per published custom variant. */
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
    fun isLoaded(unitId: Int): Boolean = isLoaded(parashaReadingKey(unitId))

    /**
     * Whether the scrolls of [readingKey] are ready; a failed or empty load is tried again on the
     * next visit. Scroll-less readings count on their Haftarah variants alone.
     */
    fun isLoaded(readingKey: String): Boolean =
        this.readingKey == readingKey &&
            (torahScrolls.any { it.columns.isNotEmpty() } || haftarahScrolls.isNotEmpty())

    /** Shows the single Torah scroll of a weekly parasha. */
    fun show(unitId: Int, columns: List<ScrollColumn>, haftarahScrolls: List<HaftarahScroll> = emptyList()) {
        show(
            readingKey = parashaReadingKey(unitId),
            torahScrolls = listOf(
                TiqqunTorahScrollData(
                    surfaceId = TIQQUN_SURFACE_TORAH,
                    ranges = emptyList(),
                    title = null,
                    scrollIndex = 0,
                    columns = columns,
                ),
            ),
            haftarahScrolls = haftarahScrolls,
        )
    }

    /** Shows every computed Torah surface and Haftarah variant of one reading. */
    fun show(
        readingKey: String,
        torahScrolls: List<TiqqunTorahScrollData>,
        haftarahScrolls: List<HaftarahScroll> = emptyList(),
    ) {
        this.torahScrolls = torahScrolls
        this.haftarahScrolls = haftarahScrolls
        this.readingKey = readingKey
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

/** Stable tiqqun-state key of one weekly parasha. */
internal fun parashaReadingKey(unitId: Int): String = "parasha:$unitId"

/** Stable tiqqun-state key of one special-day occasion. */
internal fun specialReadingKey(slug: String): String = "special:$slug"
