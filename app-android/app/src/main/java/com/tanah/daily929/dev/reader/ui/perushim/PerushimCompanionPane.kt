package com.tanah.daily929.dev.reader.ui.perushim

import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.perushim.PerushNoteChapter
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.retainAcrossRecreation
import com.tanah.daily929.dev.shell.automationResourceId
import java.util.WeakHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor

private val companionMemories = WeakHashMap<PerushimSurfaceController, PerushimCompanionMemory>()

/** The lane memory of one reader, saved with the activity even while the lane shows articles. */
private fun companionMemory(controller: PerushimSurfaceController): PerushimCompanionMemory =
    companionMemories.getOrPut(controller) {
        var memory: PerushimCompanionMemory? = null
        val restored = controller.sheetHost.context
            .retainAcrossRecreation("ReaderCompanionPerushim") { checkNotNull(memory).save() }
        PerushimCompanionMemory.restore(restored).also { memory = it }
    }

/**
 * The docked companion lane beside scripture: articles while the reader dock
 * selects them, otherwise the checked perushim of the displayed perek.
 */
@Composable
internal fun ReaderCompanionContent(
    controller: PerushimSurfaceController,
    modifier: Modifier = Modifier,
) {
    val surface = controller.sheetHost.parent as? PerekReaderSurface ?: return
    val articles = surface.articleMode
    Box(modifier = modifier) {
        if (!articles.open) {
            DockedPerushim(controller, surface)
        } else if (articles.docked) {
            articles.Content()
        }
    }
    // Declared after the content so disposal captures article state while it is still composed.
    DisposableEffect(surface) {
        articles.dock {
            surface.carousel.visibility = View.VISIBLE
            surface.progressTrack.visibility = View.VISIBLE
        }
        onDispose { articles.undock() }
    }
}

@Composable
private fun DockedPerushim(
    controller: PerushimSurfaceController,
    surface: PerekReaderSurface,
) {
    val snapshot = controller.sheetSnapshot
    val memory = remember(controller) { companionMemory(controller) }
    val rows = remember(snapshot) { companionRows(snapshot) }
    val view = companionView(snapshot, memory.choosing, rows.isNotEmpty())
    Column(modifier = Modifier.fillMaxSize().automationResourceId("PerushimContentViewport")) {
        PerushimHeading()
        if (view != PerushimCompanionView.LOADING && snapshot.perushim.isNotEmpty()) {
            TextButton(
                onClick = { memory.choosing = view == PerushimCompanionView.READING },
                enabled = view == PerushimCompanionView.READING || rows.isNotEmpty(),
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .automationResourceId("CompanionPerushimToggle"),
            ) {
                Text(if (view == PerushimCompanionView.READING) "בחירת פירושים" else "הצגת הפירושים")
            }
        }
        Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
            when (view) {
                PerushimCompanionView.LOADING -> CircularProgressIndicator()
                PerushimCompanionView.SELECTOR -> PerushimSelector(controller) { memory.choosing = true }
                PerushimCompanionView.READING -> CompanionReading(controller, surface, memory, rows)
            }
        }
    }
}

@Composable
private fun CompanionReading(
    controller: PerushimSurfaceController,
    surface: PerekReaderSurface,
    memory: PerushimCompanionMemory,
    rows: List<CompanionPerushRow>,
) {
    val context = LocalContext.current
    val fontFactor = surface.preferences.perushFontFactor
    val inputs = remember(controller, fontFactor) {
        val links = PerushimLinkRouter(
            context,
            onOpenPerek = { controller.callbacks?.onOpenPerekLink(it) },
            onOpenPedia = { controller.onOpenPediaLink(it) },
        )
        InlinePerushimBindInputs(
            fontFactor = fontFactor,
            background = Dispatchers.IO.asExecutor(),
            handler = Handler(Looper.getMainLooper()),
            onLink = links::route,
        )
    }
    val chapter = controller.sheetSnapshot.chapter
    val listState = memory.readingListFor(surface.displayedPerekId)
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().automationResourceId("CompanionPerushimReading"),
    ) {
        items(rows, key = { row -> "${row.pasukNum}:${row.display.perushId}" }) { row ->
            Column {
                if (row.startsPasuk) {
                    PasukHeading(row.pasukNum)
                }
                CompanionBlock(row, chapter, inputs, memory.blockHeights)
            }
        }
    }
}

@Composable
private fun PasukHeading(pasukNum: Int) {
    Text(
        text = "פסוק ${Gematria.toLetters(pasukNum)}",
        modifier = Modifier.padding(start = 16.dp, top = 12.dp, end = 16.dp),
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.titleMedium,
    )
}

@Composable
private fun CompanionBlock(
    row: CompanionPerushRow,
    chapter: PerushNoteChapter?,
    inputs: InlinePerushimBindInputs,
    heights: MutableMap<String, Int>,
) {
    val key = "${row.pasukNum}:${row.display.perushId}:${inputs.fontFactor}"
    // Link colors are baked in at render time, so a theme switch reloads the block.
    val dark = LocalConfiguration.current.uiMode and Configuration.UI_MODE_NIGHT_MASK
    var ready by remember(chapter, key, dark) { mutableStateOf(false) }
    val placeholder = with(LocalDensity.current) { (if (ready) 0 else heights[key] ?: 0).toDp() }
    AndroidView(
        factory = { viewContext ->
            InlinePerushimBlockView(viewContext).apply {
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                )
            }
        },
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).heightIn(min = placeholder),
        update = { block ->
            val binding = listOf(chapter, key, dark)
            if (block.tag != binding) {
                block.tag = binding
                block.pasukNum = row.pasukNum
                block.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
                    if (block.contentReady && block.tag == binding) {
                        heights[key] = bottom - top
                        ready = true
                    }
                }
                block.bind(row.display, inputs)
            }
        },
    )
}
