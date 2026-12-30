package com.tanah.daily929.dev.reader.ui

import android.text.Spannable
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import com.tanah.daily929.dev.reader.data.NiqqudFeature
import com.tanah.daily929.dev.reader.text.PasukDisplaySpan

/** Shape the base and its marks together in both the measurement and drawing pass. */
private class NiqqudSpan(private val settings: String) : MetricAffectingSpan() {
    override fun updateDrawState(textPaint: TextPaint) {
        textPaint.fontFeatureSettings = settings
    }

    override fun updateMeasureState(textPaint: TextPaint) = updateDrawState(textPaint)
}

internal fun Spannable.applyNiqqud(features: List<NiqqudFeature>, offset: Int = 0) {
    for (f in features) {
        setSpan(NiqqudSpan(f.settings), offset + f.start, offset + f.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}

internal fun AnnotatedString.Builder.appendScripture(span: PasukDisplaySpan) {
    val offset = length
    append(span.text)
    for (f in span.features) {
        addStyle(SpanStyle(fontFeatureSettings = f.settings), offset + f.start, offset + f.end)
    }
}
