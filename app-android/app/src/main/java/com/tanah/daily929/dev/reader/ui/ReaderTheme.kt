package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.content.res.Configuration

/** Exact light/dark reader palette shared by the native scripture and commentary surfaces. */
internal object ReaderTheme {
    /** Whether the live configuration resolves the dark palette. */
    fun isDark(context: Context): Boolean =
        context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES

    /** Reader page ink — white light, reference OffBlack dark. */
    fun pageBackground(dark: Boolean): Int = if (dark) OFF_BLACK else WHITE

    /** Raised reader chrome/menu surface ink. */
    fun surfaceBackground(dark: Boolean): Int = if (dark) SURFACE_DARK else WHITE

    /** Primary scripture ink. */
    fun bodyInk(dark: Boolean): Int = if (dark) BODY_DARK else BODY_LIGHT

    /** Secondary metadata ink. */
    fun secondaryInk(dark: Boolean): Int = if (dark) SECONDARY_DARK else SECONDARY_LIGHT

    /** Primary/action ink. */
    fun primaryInk(dark: Boolean): Int = if (dark) ACCENT_ON_DARK else PRIMARY_LIGHT

    /** Ordinary commentary ink. */
    fun commentaryInk(dark: Boolean): Int = if (dark) COMMENTARY_TEXT_DARK else COMMENTARY_TEXT_LIGHT

    /** Floating chrome ink — primary light, raised surface dark. */
    fun chromeBackground(dark: Boolean): Int = if (dark) CHROME_DARK else CHROME_LIGHT

    /** Selection chrome ink. */
    fun selectionBackground(dark: Boolean): Int = if (dark) SELECTION_DARK else SELECTION_LIGHT

    private const val WHITE = 0xFFFFFFFF.toInt()
    private const val OFF_BLACK = 0xFF1F1F1F.toInt()
    private const val SURFACE_DARK = 0xFF2D2D2D.toInt()
    private const val BODY_LIGHT = 0xFF1A1A1A.toInt()
    private const val BODY_DARK = 0xFFE8E6E3.toInt()
    private const val SECONDARY_LIGHT = 0xFF666666.toInt()
    private const val SECONDARY_DARK = 0xFFB8B8B8.toInt()
    private const val PRIMARY_LIGHT = 0xFF1552AC.toInt()
    private const val ACCENT_ON_DARK = 0xFFAACBFF.toInt()
    private const val COMMENTARY_TEXT_LIGHT = 0xFF295D9D.toInt()
    private const val COMMENTARY_TEXT_DARK = 0xFFBED6FF.toInt()
    private const val CHROME_LIGHT = 0xF21552AC.toInt()
    private const val CHROME_DARK = 0xF22D2D2D.toInt()
    private const val SELECTION_LIGHT = 0xF21A3B69.toInt()
    private const val SELECTION_DARK = 0xF2243C5D.toInt()
}
