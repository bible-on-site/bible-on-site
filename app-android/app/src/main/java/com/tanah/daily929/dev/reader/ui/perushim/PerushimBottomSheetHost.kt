package com.tanah.daily929.dev.reader.ui.perushim

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.BottomSheetScaffold
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetScaffoldState
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId

/**
 * Compact reader bottom sheet implemented with the Material 3 standard-sheet
 * scaffold. Hosting it inside the reader view hierarchy — rather than in a
 * modal window — preserves the reference z-order: the focused-pasuk overlay
 * and reader menu remain above the preserved sheet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PerushimBottomSheetHost(
    controller: PerushimSurfaceController,
) {
    val sheetState = rememberBottomSheetState(
        initialValue = if (controller.sheetOpen) SheetValue.PartiallyExpanded else SheetValue.Hidden,
        enabledValues = setOf(SheetValue.Hidden, SheetValue.PartiallyExpanded, SheetValue.Expanded),
    )
    val scaffoldState = rememberBottomSheetScaffoldState(bottomSheetState = sheetState)
    val keyboardController = LocalSoftwareKeyboardController.current
    LaunchedEffect(controller.sheetOpen, controller.companionPaneActive) {
        if (controller.sheetOpen && !controller.companionPaneActive) {
            sheetState.partialExpand()
        } else {
            keyboardController?.hide()
            sheetState.hide()
        }
    }
    LaunchedEffect(sheetState.currentValue) {
        if (sheetState.currentValue == SheetValue.Hidden && controller.sheetOpen && !controller.companionPaneActive) {
            controller.selector.updateOpen(false)
        }
    }
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .semantics { testTagsAsResourceId = true },
    ) {
        val expandedSheetHeight = (maxHeight - TOP_CHROME_CLEARANCE_DP.dp)
            .coerceAtLeast(MIN_EXPANDED_HEIGHT_DP.dp)
            .coerceAtMost(maxHeight)
        val partialHeight = ((maxHeight * PANEL_HEIGHT_FRACTION) + PANEL_HEIGHT_EXTRA_DP.dp)
            .coerceAtMost(expandedSheetHeight)
        if (!controller.companionPaneActive) {
            BottomSheetScaffold(
                sheetContent = {
                    CompactSheetBody(controller, expandedSheetHeight - DRAG_HANDLE_TOTAL_HEIGHT_DP.dp)
                },
                modifier = Modifier.fillMaxSize(),
                scaffoldState = scaffoldState,
                sheetPeekHeight = partialHeight,
                sheetDragHandle = {
                    BottomSheetDefaults.DragHandle(
                        modifier = Modifier.automationResourceId("PerushimDragHandle", DRAG_HANDLE_DESCRIPTION),
                    )
                },
                sheetSwipeEnabled = true,
                containerColor = Color.Transparent,
                contentColor = MaterialTheme.colorScheme.onSurface,
            ) {
                Box(modifier = Modifier.fillMaxSize())
            }
        }
    }
}

@Composable
private fun CompactSheetBody(
    controller: PerushimSurfaceController,
    expandedHeight: Dp,
) {
    PerushimSheetContent(
        controller = controller,
        presentation = PerushimSheetPresentation.COMPACT_BOTTOM_SHEET,
        modifier = Modifier
            .fillMaxWidth()
            .height(expandedHeight),
    )
}

private const val PANEL_HEIGHT_FRACTION = 0.33f
private const val PANEL_HEIGHT_EXTRA_DP = 90
private const val MIN_EXPANDED_HEIGHT_DP = 240
private const val TOP_CHROME_CLEARANCE_DP = 56

/** Material's default drag handle is 4dp of ink inside 22dp vertical padding on both sides. */
private const val DRAG_HANDLE_TOTAL_HEIGHT_DP = 48
private const val DRAG_HANDLE_DESCRIPTION = "ידית גרירה לפירושים"
