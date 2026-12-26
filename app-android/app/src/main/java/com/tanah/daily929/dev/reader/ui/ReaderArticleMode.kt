package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.core.widget.TextViewCompat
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

    fun install(
        initiallyOpen: Boolean,
        changed: (Boolean) -> Unit,
        count: (Int) -> Int?,
        content: @Composable (Int) -> Unit,
    ) {
        onChange = changed
        countForPerek = count
        view.setContent {
            BibleOnSiteTheme {
                Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
                    if (open) content(perek)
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
        view.visibility = if (visible) View.VISIBLE else View.GONE
        button?.isSelected = visible
        updateReader(visible)
    }

    companion object {
        const val LABEL = "מאמרים"
        private const val MIN_BUTTON_TEXT_SP = 12
        private const val MAX_BUTTON_TEXT_SP = 16
    }
}
