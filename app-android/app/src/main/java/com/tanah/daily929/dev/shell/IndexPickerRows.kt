package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray50
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.MauiSurfaceDark

private const val LIST_START_DESCRIPTION = "תחילת הרשימה"
private const val LIST_END_DESCRIPTION = "סוף הרשימה"
private const val MORE_ABOVE_DESCRIPTION = "יש עוד פריטים למעלה"
private const val MORE_BELOW_DESCRIPTION = "יש עוד פריטים למטה"
internal const val PICKER_MIN_TOUCH_TARGET = 48

/** Exact MAUI picker colors in one theme. */
internal data class IndexPickerPalette(
    val brand: Color,
    val border: Color,
    val columnSurface: Color,
    val arrow: Color,
    val actionSurface: Color,
    val actionInk: Color,
    val actionStroke: Color,
)

/** Resolves the MAUI picker palette; selection and the header stay brand blue in both themes. */
internal fun indexPickerPalette(dark: Boolean): IndexPickerPalette =
    if (dark) {
        IndexPickerPalette(
            brand = MauiPrimary,
            border = MauiAccentOnDark,
            columnSurface = MauiSurfaceDark,
            arrow = MauiGray400,
            actionSurface = ActionSurfaceDark,
            actionInk = MauiAccentOnDark,
            actionStroke = ActionStrokeDark,
        )
    } else {
        IndexPickerPalette(
            brand = MauiPrimary,
            border = MauiPrimary,
            columnSurface = MauiGray50,
            arrow = MauiGray400,
            actionSurface = Color.White,
            actionInk = MauiPrimary,
            actionStroke = ActionStrokeLight,
        )
    }

internal data class PickerColumnAutomation(
    val listId: String,
    val upId: String,
    val downId: String,
)

internal data class PickerItemAutomation(
    val automationId: String,
    val rowIndex: Int,
)

@Composable
internal fun PickerColumn(
    automation: PickerColumnAutomation,
    itemCount: Int,
    modifier: Modifier,
    scrollToIndex: Int? = null,
    content: LazyListScope.() -> Unit,
) {
    val listState = rememberLazyListState()
    LaunchedEffect(scrollToIndex, itemCount) {
        if (scrollToIndex != null && scrollToIndex in 0 until itemCount) {
            listState.scrollToItem(scrollToIndex)
        }
    }
    val canScrollBackward = listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 0
    val canScrollForward = with(listState.layoutInfo) {
        visibleItemsInfo.lastOrNull()?.let { item ->
            item.index < totalItemsCount - 1 || item.offset + item.size > viewportEndOffset
        } == true
    }
    val columnBackground = indexPickerPalette(isSystemInDarkTheme()).columnSurface
    BoxWithConstraints(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(columnBackground),
    ) {
        // Boundary nodes stay present for automation, but shrink before they consume the rows' space.
        val arrowHeight = ShellMotion.pickerArrowHeightDp(maxHeight.value).dp
        Column(modifier = Modifier.fillMaxSize()) {
            PickerScrollArrow(
                automation.upId,
                true,
                canScrollBackward,
                if (canScrollBackward) MORE_ABOVE_DESCRIPTION else LIST_START_DESCRIPTION,
                arrowHeight,
            )
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .testTag(ShellAutomation.resourceId(automation.listId))
                    .semantics { collectionInfo = CollectionInfo(rowCount = itemCount, columnCount = 1) },
                state = listState,
                content = content,
            )
            PickerScrollArrow(
                automation.downId,
                false,
                canScrollForward,
                if (canScrollForward) MORE_BELOW_DESCRIPTION else LIST_END_DESCRIPTION,
                arrowHeight,
            )
        }
    }
}

@Composable
private fun PickerScrollArrow(
    automationId: String,
    up: Boolean,
    active: Boolean,
    description: String,
    height: Dp,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(height)
            .zIndex(1f)
            .alpha(if (active) ACTIVE_ARROW_ALPHA else INACTIVE_ARROW_ALPHA)
            .automationResourceId(automationId, description),
        contentAlignment = Alignment.Center,
    ) {
        FluentGlyph(
            glyph = if (up) FluentIcons.CHEVRON_UP_SMALL else FluentIcons.CHEVRON_DOWN_SMALL,
            color = indexPickerPalette(isSystemInDarkTheme()).arrow,
            size = 14.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

@Composable
internal fun PickerItem(
    label: String,
    selected: Boolean,
    automation: PickerItemAutomation,
    style: PickerItemStyle = PickerItemStyle(),
    onClick: () -> Unit,
) {
    val background = if (selected) indexPickerPalette(isSystemInDarkTheme()).brand else Color.Transparent
    val textColor = if (selected) Color.White else MaterialTheme.colorScheme.onSurface
    Text(
        text = label,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
            .background(background)
            .then(if (style.focusRequester == null) Modifier else Modifier.focusRequester(style.focusRequester))
            .automationResourceId(automation.automationId, label)
            .semantics {
                this.selected = selected
                collectionItemInfo = CollectionItemInfo(
                    rowIndex = automation.rowIndex,
                    rowSpan = 1,
                    columnIndex = 0,
                    columnSpan = 1,
                )
            }
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = style.verticalPaddingDp.dp),
        color = textColor,
        fontSize = style.fontSizeSp.sp,
        textAlign = TextAlign.Center,
    )
}

/** The per-row presentation overrides of one picker row: initial focus, font size and vertical padding. */
internal data class PickerItemStyle(
    val focusRequester: FocusRequester? = null,
    val fontSizeSp: Int = 16,
    val verticalPaddingDp: Int = 12,
)

internal data class IndexPickerSelection(
    val selectedGroup: SeferGroup?,
    val selectedSeferKey: Int?,
    val visiblePerakim: List<CatalogPerek>,
    val selectedPerekId: Int?,
)

internal data class IndexPickerCallbacks(
    val onGroupSelected: (SeferGroup) -> Unit,
    val onSeferSelected: (Int, List<CatalogPerek>) -> Unit,
    val onPerekSelected: (Int) -> Unit,
    val onDismiss: () -> Unit,
    val onPerekChosen: (Int) -> Unit,
)

@Composable
internal fun IndexPickerColumns(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.testTag(ShellAutomation.resourceId("PerekPickerCard")),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        GroupPickerColumn(
            selection,
            callbacks,
            initialFocus,
            Modifier.weight(GROUP_COLUMN_WEIGHT),
        )
        SeferPickerColumn(
            selection,
            sefarim,
            callbacks,
            Modifier.weight(SEFER_COLUMN_WEIGHT),
        )
        PerekPickerColumn(
            selection,
            callbacks,
            Modifier.weight(PEREK_COLUMN_WEIGHT),
        )
    }
}

@Composable
private fun GroupPickerColumn(
    selection: IndexPickerSelection,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerGroupList",
            upId = "PerekPickerGroupUp",
            downId = "PerekPickerGroupDown",
        ),
        itemCount = SeferGroup.entries.size,
        modifier = modifier,
        scrollToIndex = SeferGroup.entries.indexOfFirst { it == selection.selectedGroup }.takeIf { it >= 0 },
    ) {
        itemsIndexed(SeferGroup.entries.toList()) { index, group ->
            PickerItem(
                label = group.title,
                selected = group == selection.selectedGroup,
                automation = PickerItemAutomation("PickerGroupItem", index),
                style = PickerItemStyle(focusRequester = if (index == 0) initialFocus else null),
            ) {
                callbacks.onGroupSelected(group)
            }
        }
    }
}

@Composable
private fun SeferPickerColumn(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerSeferList",
            upId = "PerekPickerSeferUp",
            downId = "PerekPickerSeferDown",
        ),
        itemCount = sefarim.size,
        modifier = modifier,
        scrollToIndex = sefarim.indexOfFirst { perakim ->
            perakim.firstOrNull()?.perekId == selection.selectedSeferKey
        }.takeIf { it >= 0 },
    ) {
        itemsIndexed(sefarim) { index, perakim ->
            val key = perakim.first().perekId
            PickerItem(
                label = perakim.first().seferName,
                selected = key == selection.selectedSeferKey,
                automation = PickerItemAutomation("PickerSeferItem", index),
                style = PickerItemStyle(fontSizeSp = 14),
            ) {
                callbacks.onSeferSelected(key, perakim)
            }
        }
    }
}

@Composable
private fun PerekPickerColumn(
    selection: IndexPickerSelection,
    callbacks: IndexPickerCallbacks,
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerPerekList",
            upId = "PerekPickerPerekUp",
            downId = "PerekPickerPerekDown",
        ),
        itemCount = selection.visiblePerakim.size,
        modifier = modifier,
        scrollToIndex = selection.visiblePerakim.indexOfFirst { perek ->
            perek.perekId == selection.selectedPerekId
        }.takeIf { it >= 0 },
    ) {
        itemsIndexed(selection.visiblePerakim) { index, perek ->
            PickerItem(
                label = perekPickerLabel(perek),
                selected = perek.perekId == selection.selectedPerekId,
                automation = PickerItemAutomation("PickerPerekItem", index),
                style = PickerItemStyle(fontSizeSp = 14, verticalPaddingDp = 10),
            ) {
                callbacks.onPerekSelected(perek.perekId)
            }
        }
    }
}

private fun perekPickerLabel(perek: CatalogPerek): String {
    val number = Gematria.toLetters(perek.perekNumber)
    return if (perek.additional == null) {
        number
    } else {
        "${Gematria.toLetters(perek.additional)} $number"
    }
}

internal const val GROUP_COLUMN_WEIGHT = 1f
internal const val SEFER_COLUMN_WEIGHT = 1.2f
internal const val PEREK_COLUMN_WEIGHT = 0.7f
private const val ACTIVE_ARROW_ALPHA = 1f
private const val INACTIVE_ARROW_ALPHA = 0.35f
