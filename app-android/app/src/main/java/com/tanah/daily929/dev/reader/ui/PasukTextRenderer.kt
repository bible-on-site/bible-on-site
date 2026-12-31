package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Typeface
import android.graphics.text.LineBreaker
import android.os.Build
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.AbsoluteSizeSpan
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpan
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.PasukSpanBackground
import com.tanah.daily929.dev.reader.text.PasukSpanColor
import com.tanah.daily929.dev.shell.theme.AlHeperekEmphasisSpan
import com.tanah.daily929.dev.shell.theme.AlHeperekFace

/**
 * The grouped render-style inputs of one pasuk row — sizes, marker visibility,
 * selection state, and theme inks. Grouped so the spannable builder's contract
 * stays readable exactly like the reference converter inputs.
 */
class PasukRenderStyle(
    /** The resolved pasuk font size in sp. */
    val fontSizeSp: Float,

    /** The resolved pasuk-marker size in sp. */
    val markerSizeSp: Float,

    /** Whether the gematria numeral marker prepends — empty on second שניים מקרא copies. */
    val showMarker: Boolean,

    /** Whether the pasuk is currently selection-active. */
    val selected: Boolean,

    /** Theme inks of the row. */
    val palette: Palette = Palette(),

    /** Transient playback/search emphasis of the row. */
    val emphasis: Emphasis = Emphasis(),
) {
    /** Whether the dark palette resolves. */
    val dark: Boolean get() = palette.dark

    /** The body ink — defaults to the light reading ink. */
    val bodyInk: Int get() = palette.bodyInk

    /** 1-based canonical segment index of the sounding word, null outside playback. */
    val recitingSegment: Int? get() = emphasis.recitingSegment

    /** Canonical segment range highlighted by a scripture search/occurrence landing. */
    val highlightedSegments: IntRange? get() = emphasis.highlightedSegments

    /** Theme inputs that travel together through the renderer. */
    class Palette(
        /** Whether the dark palette resolves. */
        val dark: Boolean = false,

        /** The body ink — defaults to the light reading ink. */
        val bodyInk: Int = BODY_LIGHT_DEFAULT,
    )

    /** Transient row emphasis inputs that travel together through the renderer. */
    class Emphasis(
        /** 1-based canonical segment index of the sounding word, null outside playback. */
        val recitingSegment: Int? = null,

        /** Canonical segment range highlighted by a scripture search/occurrence landing. */
        val highlightedSegments: IntRange? = null,
    )

    /** Style constants. */
    companion object {
        /** The default light body ink — resolved before the object exists. */
        const val BODY_LIGHT_DEFAULT = 0xFF1A1A1A.toInt()
    }
}

/**
 * The Android rendering of the pasuk display model — resolves the
 * platform-neutral spans of [PasukDisplaySpans] onto a [SpannableStringBuilder]
 * with the themed palette, exactly as the reference colors pin them. The
 * pasuk-number marker prepends inline in bold Primary ink with a trailing
 * space — reader chrome rather than scripture — and empty on שניים מקרא
 * second copies exactly like the reference converter.
 */
object PasukTextRenderer {

    // The exact palette of the reference, light/dark pairs.
    private const val QRI_LIGHT = 0xFF637598.toInt()
    private const val QRI_DARK = 0xFF8FA3C8.toInt()
    private const val RECITING_LIGHT = 0xFF1C427B.toInt()
    private const val RECITING_DARK = 0xFFAACBFF.toInt()
    private const val RECITING_BG_LIGHT = 0xFFE9EFF8.toInt()
    private const val RECITING_BG_DARK = 0xFF2C4569.toInt()
    private const val RECITING_SELECTED_BG_LIGHT = 0xFFA8CBF4.toInt()
    private const val RECITING_SELECTED_BG_DARK = 0xFF3D5A80.toInt()
    private const val OCCURRENCE_BG_LIGHT = 0xFFFFDA79.toInt()
    private const val OCCURRENCE_BG_DARK = 0xFF715317.toInt()
    private const val MASORA_LIGHT = 0xFF9A92D1.toInt()
    private const val MASORA_DARK = 0xFFC3BBF2.toInt()

    /** The Primary ink — marker color light. */
    const val PRIMARY_LIGHT = 0xFF1552AC.toInt()

    /** AccentOnDark — marker color dark. */
    const val ACCENT_ON_DARK = 0xFFAACBFF.toInt()

    /** Body ink — primary reading text light/dark. */
    const val BODY_LIGHT = 0xFF1A1A1A.toInt()
    const val BODY_DARK = 0xFFE8E6E3.toInt()

    /**
     * The themed ink of a span color role. [dark] follows the app theme; the
     * reader re-renders on theme change exactly like the reference cache
     * invalidation.
     */
    fun inkOf(color: PasukSpanColor?, dark: Boolean, bodyInk: Int): Int = when (color) {
        PasukSpanColor.QRI -> if (dark) QRI_DARK else QRI_LIGHT
        PasukSpanColor.RECITING -> if (dark) RECITING_DARK else RECITING_LIGHT
        PasukSpanColor.MASORA_MARK -> if (dark) MASORA_DARK else MASORA_LIGHT
        PasukSpanColor.BODY, null -> bodyInk
    }

    private fun backgroundOf(background: PasukSpanBackground?, dark: Boolean): Int? = when (background) {
        PasukSpanBackground.RECITING -> if (dark) RECITING_BG_DARK else RECITING_BG_LIGHT
        PasukSpanBackground.RECITING_SELECTED -> if (dark) RECITING_SELECTED_BG_DARK else RECITING_SELECTED_BG_LIGHT
        PasukSpanBackground.OCCURRENCE -> if (dark) OCCURRENCE_BG_DARK else OCCURRENCE_BG_LIGHT
        null -> null
    }

    /**
     * Builds the display spannable of [pasuk] — marker first when
     * [showMarker], then the display spans. [fontSizeSp] is the resolved pasuk
     * size (base × font factor); the marker renders at its own resolved size.
     */
    fun render(
        context: Context,
        pasuk: Pasuk,
        inputs: PasukDisplayInputs,
        style: PasukRenderStyle,
    ): SpannableStringBuilder {
        val dark = style.dark
        val bodyInk = style.bodyInk
        val boldFace = AlHeperekFace.Bold.load(context)
        val builder = SpannableStringBuilder()
        if (style.showMarker) {
            val marker = Gematria.toLetters(pasuk.pasukNum) + " "
            val start = builder.length
            builder.append(marker)
            builder.setSpan(AlHeperekEmphasisSpan(boldFace), start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            builder.setSpan(
                ForegroundColorSpan(if (dark) ACCENT_ON_DARK else PRIMARY_LIGHT),
                start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
            )
            builder.setSpan(
                AbsoluteSizeSpan(style.markerSizeSp.toInt(), true),
                start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
            )
        }
        val spans = PasukDisplaySpans.build(
            pasuk,
            inputs,
            recitingSegment = style.recitingSegment,
            selected = style.selected,
            highlightedSegments = style.highlightedSegments,
        )
        for (span in spans) {
            appendSpan(builder, span, dark, bodyInk, boldFace)
        }
        return builder
    }

    /** Appends one display span with its full styling. */
    private fun appendSpan(
        builder: SpannableStringBuilder,
        span: PasukDisplaySpan,
        dark: Boolean,
        bodyInk: Int,
        boldFace: Typeface,
    ) {
        val start = builder.length
        builder.append(span.text)
        val end = builder.length
        if (end == start) {
            return
        }
        val ink = inkOf(span.color, dark, bodyInk)
        if (span.color != null) {
            builder.setSpan(ForegroundColorSpan(ink), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        backgroundOf(span.background, dark)?.let { background ->
            builder.setSpan(BackgroundColorSpan(background), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        span.fixedSizeSp?.let { size ->
            builder.setSpan(AbsoluteSizeSpan(size, true), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        if (span.bold) {
            builder.setSpan(AlHeperekEmphasisSpan(boldFace), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        builder.applyNiqqud(span.features, start)
    }

    /**
     * Applies the scripture-reading typography contract to [view]: the Al
     * Heperek face, pinned RTL, justified text on API 26+ (the platform
     * inter-word justification), the line height, and letter spacing in em
     * units converted exactly like the reference `TextSpacing.ToEm`.
     */
    fun applyScriptureTypography(
        view: TextView,
        fontSizeSp: Float,
        letterSpacingDip: Double,
        bodyInk: Int = BODY_LIGHT,
    ) {
        view.typeface = AlHeperekFace.Regular.load(view.context)
        view.textDirection = View.TEXT_DIRECTION_RTL
        view.layoutDirection = View.LAYOUT_DIRECTION_RTL
        view.textSize = fontSizeSp
        view.setTextColor(bodyInk)
        val lineHeightPx = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP,
            fontSizeSp * LINE_HEIGHT_SCALE,
            view.resources.displayMetrics,
        ).toInt()
        applyLineHeight(view, lineHeightPx)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Compile-time inlining keeps the API-29 constant holder off the API 26-28 runtime path.
            view.justificationMode = LineBreaker.JUSTIFICATION_MODE_INTER_WORD
        }
        // ToEm(spacing, fontSize) = spacing / fontSize — dips per sp, the reference conversion.
        view.letterSpacing = if (fontSizeSp > 0) (letterSpacingDip / fontSizeSp).toFloat() else 0f
    }

    /**
     * Applies an exact pixel line height on every supported API. API 28 exposes the
     * exact-height setter; earlier levels receive the same spacing-extra arithmetic
     * that setter performs internally.
     */
    private fun applyLineHeight(view: TextView, lineHeightPx: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            view.lineHeight = lineHeightPx
        } else {
            val fontHeightPx = view.paint.getFontMetricsInt(null)
            view.setLineSpacing((lineHeightPx - fontHeightPx).toFloat(), 1f)
        }
    }

    /** The reference line-height multiplier of the pasuk rows. */
    private const val LINE_HEIGHT_SCALE = 1.4f
}
