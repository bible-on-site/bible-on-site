package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Shared temporary scaffold heading plus the deterministic resolution evidence rows. */
@Composable
internal fun ScaffoldTextContent(
    title: String,
    resolutionSummary: List<Pair<String, String>>,
) {
    Text(
        text = title,
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.headlineMedium,
    )
    for ((label, value) in resolutionSummary) {
        Spacer(modifier = Modifier.height(10.dp))
        Text(
            text = "$label: $value",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}
