package com.tanah.daily929.dev.reader.ui

import android.text.Spannable
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.withStyle
import com.tanah.daily929.dev.reader.data.NiqqudFeature
import com.tanah.daily929.dev.reader.text.NiqqudFeatureMerger
import com.tanah.daily929.dev.reader.text.PasukDisplaySpan

/** Shape the base and its marks together in both the measurement and drawing pass. */
private class NiqqudSpan(private val settings: String) : MetricAffectingSpan() {
    override fun updateDrawState(textPaint: TextPaint) {
        textPaint.fontFeatureSettings = settings
    }

    override fun updateMeasureState(textPaint: TextPaint) = updateDrawState(textPaint)
}

internal fun Spannable.applyNiqqud(features: List<NiqqudFeature>, offset: Int = 0) {
    val shifted = features.map { it.shifted(offset) }
    for (f in NiqqudFeatureMerger.merge(toString(), shifted)) {
        setSpan(NiqqudSpan(f.settings), f.start, f.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}

/** Appends a pasuk, coalescing text and feature runs wherever adjacent spans share one visual style. */
internal fun AnnotatedString.Builder.appendScriptureSpans(
    spans: List<PasukDisplaySpan>,
    spanStyle: (PasukDisplaySpan) -> SpanStyle?,
) {
    val groupText = StringBuilder()
    val groupFeatures = mutableListOf<NiqqudFeature>()
    var groupStyle: SpanStyle? = null

    fun flushGroup() {
        if (groupText.isEmpty()) return
        val baseOffset = length
        val text = groupText.toString()
        val style = groupStyle
        if (style == null) {
            append(text)
        } else {
            withStyle(style) { append(text) }
        }
        for (f in NiqqudFeatureMerger.merge(text, groupFeatures)) {
            addStyle(SpanStyle(fontFeatureSettings = f.settings), baseOffset + f.start, baseOffset + f.end)
        }
        groupText.clear()
        groupFeatures.clear()
    }

    for (span in spans) {
        val style = spanStyle(span)
        if (groupText.isNotEmpty() && style != groupStyle) {
            flushGroup()
        }
        val offset = groupText.length
        groupText.append(span.text)
        span.features.mapTo(groupFeatures) { it.shifted(offset) }
        groupStyle = style
    }
    flushGroup()
}
