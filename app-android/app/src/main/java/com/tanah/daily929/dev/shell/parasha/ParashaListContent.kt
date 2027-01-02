package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.SpecialDayGroup
import com.tanah.daily929.dev.parasha.SpecialDayReading
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.MauiSurfaceDark

/**
 * Lists all 54 weekly Torah parashiyot grouped by their 5 Torah sefarim,
 * mirroring the reference page's plain grouped collection.
 */
@Composable
internal fun ParashaListContent(
    catalog: ParashaCatalog,
    listState: LazyListState,
    layout: ParashaLayout,
    perekCatalog: PerekCatalog?,
    navigation: ParashaNavigation,
) {
    val seferGroups = remember(catalog) { catalog.seferGroups() }
    val specialDayGroups = remember(catalog) { catalog.specialDayGroups() }
    val maxWidthDp = layout.maxWidthDp
    val topPadding = if (layout.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else PAGE_MARGIN_DP.dp

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = topPadding)
            .automationResourceId("ParashaListScreen", COPY_PARASHA_TITLE),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LazyColumn(
            state = listState,
            modifier = Modifier
                .widthIn(max = maxWidthDp.dp)
                .fillMaxWidth()
                .weight(1f)
                .automationResourceId("ParashaList"),
            contentPadding = PaddingValues(
                start = PAGE_MARGIN_DP.dp,
                end = PAGE_MARGIN_DP.dp,
                bottom = PAGE_MARGIN_DP.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(ROW_GAP_DP.dp),
        ) {
            for (group in seferGroups) {
                item(key = "sefer-${group.seferId}") {
                    SectionHeader(group.seferName)
                }
                items(items = group.units, key = { unit -> "parasha-${unit.unitId}" }) { unit ->
                    ParashaListRow(unit = unit, onClick = { navigation.onSelectParasha(unit.unitId) })
                }
            }
            if (specialDayGroups.isNotEmpty()) {
                item(key = "special-days-title") {
                    SectionHeader(COPY_SPECIAL_DAYS_TITLE)
                }
                for (group in specialDayGroups) {
                    item(key = "special-group-${group.name}") {
                        SpecialDayGroupHeader(group)
                    }
                    items(items = group.readings, key = { reading -> "special-${reading.occasion.slug}" }) { reading ->
                        SpecialDayListRow(
                            reading = reading,
                            subtitle = specialDayListSubtitle(reading, perekCatalog),
                            onClick = { navigation.onSelectOccasion(reading.occasion.slug) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        text = title,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = if (isSystemInDarkTheme()) MauiAccentOnDark else MauiPrimary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 8.dp, end = 8.dp, top = 12.dp, bottom = 4.dp)
            .semantics { heading() },
    )
}

@Composable
private fun SpecialDayGroupHeader(group: SpecialDayGroup) {
    Text(
        text = group.name,
        fontSize = 14.sp,
        fontWeight = FontWeight.Bold,
        color = MauiGray400,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 2.dp)
            .semantics { heading() },
    )
}

@Composable
private fun ParashaListRow(unit: ParashaUnit, onClick: () -> Unit) {
    CollectionListRow(
        title = unit.heading,
        subtitle = null,
        automationId = "ParashaRow",
        onClick = onClick,
    )
}

@Composable
private fun SpecialDayListRow(reading: SpecialDayReading, subtitle: String, onClick: () -> Unit) {
    CollectionListRow(
        title = reading.occasion.name,
        subtitle = subtitle,
        automationId = "SpecialDayRow-${reading.occasion.slug}",
        onClick = onClick,
    )
}

@Composable
private fun CollectionListRow(title: String, subtitle: String?, automationId: String, onClick: () -> Unit) {
    val dark = isSystemInDarkTheme()
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(8.dp),
        color = if (dark) MauiSurfaceDark else Color.White,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
            .automationResourceId(automationId, title),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    text = title,
                    fontSize = 16.sp,
                    color = if (dark) MauiGray100 else MauiGray900,
                    modifier = Modifier.automationResourceId("ParashaName"),
                )
                subtitle?.let {
                    Text(
                        text = it,
                        fontSize = 13.sp,
                        color = MauiGray400,
                        modifier = Modifier.automationResourceId("SpecialDayReference"),
                    )
                }
            }
            FluentGlyph(
                glyph = FluentIcons.CHEVRON_CIRCLE_LEFT_SMALL,
                color = MauiGray400,
                size = 18.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}

private const val COPY_PARASHA_TITLE = "פרשה על הפרק"
private const val COPY_SPECIAL_DAYS_TITLE = "ימים מיוחדים"
private const val CAPSULE_CLEARANCE_DP = 80
private const val PAGE_MARGIN_DP = 8
private const val ROW_GAP_DP = 6
