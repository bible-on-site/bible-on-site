package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.core.widget.TextViewCompat
import com.tanah.daily929.dev.reader.ui.perushim.PerushimCompanionMemory
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme

internal class ReaderArticleMode(
    context: Context,
    private val currentPerek: () -> Int,
    private val updateReader: (Boolean) -> Unit,
) {
    val view = ComposeView(context).apply { visibility = View.GONE }
    var button: TextView? = null
        set(value) {
            field = value
            value?.let {
                it.maxLines = 1
                TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(
                    it, MIN_BUTTON_TEXT_SP, MAX_BUTTON_TEXT_SP, 1, TypedValue.COMPLEX_UNIT_SP,
                )
            }
        }
    var open by mutableStateOf(false)
        private set
    private var perek by mutableIntStateOf(0)
    private var countForPerek: (Int) -> Int? = { null }
    private var onChange: (Boolean) -> Unit = {}
    private var revealBesideDock by mutableStateOf<(() -> Unit)?>(null)
    private var content: @Composable (Int) -> Unit = {}
    private val movableContent = movableContentOf<Int> { content(it) }
    private val contentState = ArticleContentState()

    /** The perushim lane's state, held here so every new reader claims what was saved for it. */
    val companionMemory: PerushimCompanionMemory

    init {
        view.retainAcrossRecreation("ReaderArticleContent", contentState::save)
            ?.let(contentState::restore)
        companionMemory = PerushimCompanionMemory.restore(
            view.retainAcrossRecreation("ReaderCompanionPerushim") { companionMemory.save() },
        )
    }

    /** Whether the adaptive companion lane, rather than the scripture overlay, hosts articles. */
    val docked: Boolean
        get() = revealBesideDock != null

    fun install(
        initiallyOpen: Boolean,
        changed: (Boolean) -> Unit,
        count: (Int) -> Int?,
        content: @Composable (Int) -> Unit,
    ) {
        onChange = changed
        countForPerek = count
        this.content = content
        view.setContent {
            BibleOnSiteTheme {
                Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
                    if (open && !docked) Content()
                }
            }
        }
        refreshCount()
        show(initiallyOpen)
    }

    fun refreshCount() {
        perek = currentPerek()
        val count = countForPerek(perek)
        val label = if (count != null && count > 0) "$LABEL ($count)" else LABEL
        button?.text = label
        button?.contentDescription = label
    }

    fun show(visible: Boolean) {
        open = visible
        onChange(visible)
        button?.isSelected = visible
        updateReader(visible)
        present()
    }

    /** The article content of the current perek; composed by exactly one host at a time. */
    @Composable
    fun Content() {
        val shown = perek
        val registry = remember(shown) { contentState.open(shown) }
        CompositionLocalProvider(LocalSaveableStateRegistry provides registry) { movableContent(shown) }
    }

    /** Moves articles into the companion lane; [reveal] restores the scripture they would cover. */
    fun dock(reveal: () -> Unit) {
        contentState.capture()
        revealBesideDock = reveal
        if (open) {
            updateReader(true)
            present()
        }
    }

    fun undock() {
        contentState.capture()
        revealBesideDock = null
        if (open) {
            updateReader(true)
            present()
        }
    }

    private fun present() {
        view.visibility = if (open && !docked) View.VISIBLE else View.GONE
        if (open) revealBesideDock?.invoke()
    }

    companion object {
        const val LABEL = "מאמרים"
        private const val MIN_BUTTON_TEXT_SP = 12
        private const val MAX_BUTTON_TEXT_SP = 16
    }
}

/** Carries article search and scroll state between hosts and across activity recreation. */
internal class ArticleContentState {
    private var registry: SaveableStateRegistry? = null
    private var perek = 0
    private var saved = emptyMap<String, List<Any?>>()

    fun open(shown: Int): SaveableStateRegistry {
        val restored = saved.takeIf { shown == perek }
        perek = shown
        return SaveableStateRegistry(restored) { true }.also { registry = it }
    }

    fun capture() {
        registry?.performSave()?.takeIf { it.isNotEmpty() }?.let { saved = it }
    }

    fun save(): HashMap<String, Any> {
        capture()
        return hashMapOf(PEREK to perek, SAVED to HashMap(saved))
    }

    fun restore(state: Map<*, *>) {
        perek = state[PEREK] as? Int ?: return
        saved = (state[SAVED] as? Map<*, *>).orEmpty().entries
            .associate { (key, values) -> key.toString() to (values as? List<*>).orEmpty() }
    }

    private companion object {
        const val PEREK = "perek"
        const val SAVED = "saved"
    }
}
