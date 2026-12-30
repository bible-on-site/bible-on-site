package com.tanah.daily929.dev.reader.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.preferences.AppPreferences

private data class ReaderTypography(
    val pasukFontFactor: Double,
    val perushFontFactor: Double,
    val letterSpacing: Double,
)

private fun AppPreferences.readerTypography() =
    ReaderTypography(pasukFontFactor, perushFontFactor, readingLetterSpacing)

/** Calls [onChange] when a preference write changes the open reader's typography. */
internal class ReaderTypographyObserver(
    private val preferences: AppPreferences,
    private val onChange: () -> Unit,
) {
    private var applied = preferences.readerTypography()

    /** Snapshot state for composables that read sizes straight from preferences. */
    var version by mutableIntStateOf(0)
        private set

    private val listener: () -> Unit = {
        val current = preferences.readerTypography()
        if (current != applied) {
            applied = current
            version++
            onChange()
        }
    }

    init {
        preferences.addChangeListener(listener)
    }

    fun release() = preferences.removeChangeListener(listener)
}
