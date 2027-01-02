package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.TiqqunAliyah
import com.tanah.daily929.dev.parasha.TiqqunDivision
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Navigation actions and the cross-surface toolbar actions of the tiqqun reader. */
internal class TiqqunReaderActionSet(
    val scrollActions: TiqqunScrollActions,
    val openAliyah: (TiqqunAliyah) -> Unit,
    val openHaftarah: () -> Unit,
)

/** Scroll targets and coroutine wiring shared by the tiqqun reader's navigation actions. */
internal class TiqqunReaderNavigation(
    private val scope: CoroutineScope,
    private val scroll: ScrollState,
    private val continuity: TiqqunContinuityController,
    private val presentedTorah: List<TiqqunTorahScrollData>,
    private val torahPagers: Map<String, PagerState>,
) {
    /** Builds actions whose targets are resolved against the currently rendered Torah and Haftarah scrolls. */
    fun actionSet(
        shownHaftarah: HaftarahScroll?,
        startRow: Int,
        startLabel: String?,
        onHoldPlace: (TiqqunHeldPlace?) -> Unit,
        onSelectHaftarah: (String) -> Unit,
    ): TiqqunReaderActionSet {
        val scrollActions = TiqqunScrollActions(
            startLabel = startLabel,
            onSelectHaftarah = onSelectHaftarah,
            onBeforeViewChange = { onHoldPlace(continuity.capturePlace(shownHaftarah)) },
            onToStart = toStartAction(startRow),
        )
        return TiqqunReaderActionSet(scrollActions, openAliyahAction(), openHaftarahAction(shownHaftarah))
    }

    private fun openAliyahAction(): (TiqqunAliyah) -> Unit = { aliyah ->
        val torah = presentedTorah.firstOrNull { it.scrollIndex == aliyah.scroll }
        val target = torah?.let {
            tiqqunRowTargetOf(it.columns, aliyah.range.startPerekId, aliyah.range.startPasuk)
        }
        val pager = torah?.let { torahPagers[it.surfaceId] }
        if (torah != null && target != null && pager != null) {
            scope.launch {
                pager.animateScrollToPage(target.columnIndex)
                scroll.animateScrollTo(
                    continuity.scrollValue(
                        torah.surfaceId,
                        target.columnIndex,
                        target.rowIndex,
                        torah.columns[target.columnIndex].rows.size,
                    ),
                )
            }
        }
    }

    private fun openHaftarahAction(shownHaftarah: HaftarahScroll?): () -> Unit = {
        if (shownHaftarah != null && shownHaftarah.columns.isNotEmpty()) {
            scope.launch {
                scroll.animateScrollTo(
                    continuity.scrollValue(
                        shownHaftarah.reading.id,
                        columnIndex = 0,
                        rowIndex = 0,
                        rowCount = shownHaftarah.columns[0].rows.size,
                    ),
                )
            }
        }
    }

    private fun toStartAction(startRow: Int): () -> Unit = {
        val first = presentedTorah.firstOrNull()
        scope.launch {
            first?.let { torahPagers[it.surfaceId]?.animateScrollToPage(0) }
            scroll.animateScrollTo(
                first?.let { continuity.scrollValue(it.surfaceId, 0, startRow, TIQQUN_ROWS_PER_COLUMN) } ?: 0,
            )
        }
    }
}

/** Division selector interactions offered by the tiqqun reader header. */
internal class TiqqunDivisionActions(
    val onSelectDivision: (String) -> Unit,
    val onOpenAliyah: (TiqqunAliyah) -> Unit,
    val onOpenHaftarah: () -> Unit,
)

/** Division selector header shown above special-day Torah scrolls. */
internal fun tiqqunDivisionHeaderContent(
    activeDivision: TiqqunDivision?,
    divisions: List<TiqqunDivision>,
    perekCatalog: PerekCatalog?,
    showHaftarahLink: Boolean,
    actions: TiqqunDivisionActions,
): (@Composable () -> Unit)? = activeDivision?.let { division ->
    {
        TiqqunDivisionSection(
            divisions = divisions,
            active = division,
            perekCatalog = perekCatalog,
            showHaftarahLink = showHaftarahLink,
            actions = actions,
        )
    }
}
