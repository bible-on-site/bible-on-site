package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.TiqqunDivision
import com.tanah.daily929.dev.shell.automationResourceId

/** Division selector and aliyah links shown above a special day's Torah scrolls. */
@Composable
internal fun TiqqunDivisionSection(
    divisions: List<TiqqunDivision>,
    active: TiqqunDivision,
    perekCatalog: PerekCatalog?,
    showHaftarahLink: Boolean,
    actions: TiqqunDivisionActions,
) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)
            .automationResourceId("TiqqunDivisionSection"),
    ) {
        if (divisions.size > 1) {
            Text(
                COPY_DIVISIONS,
                color = divisionGold,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp).semantics { heading() },
            )
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .automationResourceId("TiqqunDivisionSelector"),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (division in divisions) {
                    val selected = division.id == active.id
                    DivisionChip(
                        label = division.label,
                        selected = selected,
                        automationId = "TiqqunDivision-${division.id}",
                        onClick = { actions.onSelectDivision(division.id) },
                    )
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 6.dp)
                .automationResourceId("TiqqunAliyahLinks"),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (aliyah in active.aliyot) {
                val refSpan = remember(aliyah, perekCatalog) {
                    ParashaDisplayBuilder.rangeLabel(aliyah.range, perekCatalog)
                }
                DivisionChip(
                    label = "${aliyah.label}  $refSpan",
                    selected = false,
                    automationId = "TiqqunAliyah-${aliyah.ordinal}",
                    enabled = aliyah.scroll != null,
                    onClick = { actions.onOpenAliyah(aliyah) },
                )
            }
            if (showHaftarahLink) {
                DivisionChip(
                    label = COPY_HAFTARAH,
                    selected = false,
                    automationId = "TiqqunAliyah-haftarah",
                    onClick = actions.onOpenHaftarah,
                )
            }
        }
    }
}

@Composable
private fun DivisionChip(
    label: String,
    selected: Boolean,
    automationId: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        enabled = enabled,
        label = { Text(label, maxLines = 1) },
        modifier = Modifier.heightIn(min = TOUCH_TARGET_DP.dp).automationResourceId(automationId),
        colors = FilterChipDefaults.filterChipColors(
            containerColor = divisionChipCloth,
            labelColor = divisionChipLabel,
            selectedContainerColor = divisionChipSelected,
            selectedLabelColor = divisionChipSelectedLabel,
        ),
        border = FilterChipDefaults.filterChipBorder(
            enabled = enabled,
            selected = selected,
            borderColor = divisionChipBorder,
            selectedBorderColor = divisionGold,
        ),
    )
}

private const val COPY_DIVISIONS = "חלוקת העליות"
private const val COPY_HAFTARAH = "הפטרה"
private const val TOUCH_TARGET_DP = 48
private val divisionGold = Color(0xFFF0D58C)
private val divisionChipCloth = Color(0x33000000)
private val divisionChipLabel = Color(0xFFF7E9C8)
private val divisionChipBorder = Color(0x99F0D58C)
private val divisionChipSelected = Color(0xFFF1E4C6)
private val divisionChipSelectedLabel = Color(0xFF2B1A08)
