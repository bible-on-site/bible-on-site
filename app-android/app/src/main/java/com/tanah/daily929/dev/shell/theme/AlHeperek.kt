package com.tanah.daily929.dev.shell.theme

import android.content.Context
import android.graphics.Typeface
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import android.widget.TextView

internal enum class AlHeperekFace(val assetPath: String) {
    Regular("fonts/AlHeperekUI-Regular.ttf"),
    SemiBold("fonts/AlHeperekUI-SemiBold.ttf"),
    Bold("fonts/AlHeperekUI-Bold.ttf"),
    ;

    fun load(context: Context): Typeface = Typeface.createFromAsset(context.assets, assetPath)
}

internal fun alHeperekTextView(
    context: Context,
    face: AlHeperekFace = AlHeperekFace.Regular,
): TextView = TextView(context).apply { typeface = face.load(context) }

internal class AlHeperekEmphasisSpan(
    private val boldFace: Typeface? = null,
    private val italic: Boolean = false,
) : MetricAffectingSpan() {
    override fun updateDrawState(textPaint: TextPaint) = applyEmphasis(textPaint)

    override fun updateMeasureState(textPaint: TextPaint) = applyEmphasis(textPaint)

    private fun applyEmphasis(textPaint: TextPaint) {
        if (boldFace != null) textPaint.typeface = boldFace
        if (italic) textPaint.textSkewX = ITALIC_SKEW
    }

    private companion object {
        const val ITALIC_SKEW = -0.25f
    }
}
