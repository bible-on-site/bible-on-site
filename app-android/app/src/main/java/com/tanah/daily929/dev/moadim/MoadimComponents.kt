package com.tanah.daily929.dev.moadim

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.reader.ui.TextMeasurementPrefetch

@Composable
internal fun MoadimPage(
    capsuleVisible: Boolean,
    modifier: Modifier = Modifier,
    listState: LazyListState = rememberLazyListState(),
    density: MoadimListDensity = MoadimListDensity(),
    content: LazyListScope.() -> Unit,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        TextMeasurementPrefetch {
            Box(
                Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
                    .padding(top = if (capsuleVisible) 80.dp else 20.dp)
                    .semantics { testTagsAsResourceId = true },
                contentAlignment = Alignment.TopCenter,
            ) {
                LazyColumn(
                    modifier.widthIn(max = 720.dp).fillMaxSize().padding(horizontal = density.horizontalPaddingDp.dp),
                    state = listState,
                    verticalArrangement = Arrangement.spacedBy(density.itemSpacingDp.dp),
                    content = content,
                )
            }
        }
    }
}

/** The list lane metrics of one moadim page: horizontal margins and row spacing. */
internal data class MoadimListDensity(
    val horizontalPaddingDp: Int = 20,
    val itemSpacingDp: Int = 12,
)

@Composable
internal fun Heading(title: String, modifier: Modifier = Modifier) {
    Text(title, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
}

@Composable
internal fun RefreshControls(state: MoadimState<*>, failure: String, online: Boolean = true, refresh: () -> Unit) {
    if (state.loading && online) CircularProgressIndicator()
    if (state.failed && online) Text(failure)
    TextButton(onClick = refresh, enabled = online && !state.loading) { Text("רענון") }
}
