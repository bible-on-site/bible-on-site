package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.data.NiqqudFeature

/**
 * Coalesces adjacent feature ranges when the wider range cannot switch a mark that must keep its
 * ordinary glyph. Fewer, longer runs give the platform text shaper substantially less fragmented
 * scripture without changing the feature state of sheva, dagesh, or a pashta pair.
 */
internal object NiqqudFeatureMerger {
    private const val SHEVA = 1
    private const val DAGESH = 2
    private const val PASHTA_PAIR = 4

    fun merge(text: String, features: List<NiqqudFeature>): List<NiqqudFeature> {
        if (features.size < 2) return features
        return if (valid(text, features)) mergeOrdered(text, features) else features
    }

    private fun mergeOrdered(text: String, ordered: List<NiqqudFeature>): List<NiqqudFeature> {
        val merged = mutableListOf<NiqqudFeature>()
        var activeStart = ordered[0].start
        var activeEnd = ordered[0].end
        var activeMask = maskOf(ordered[0].settings)
        var activeForbidden = forbiddenMask(text, ordered[0], activeMask)

        for (feature in ordered.drop(1)) {
            val featureMask = maskOf(feature.settings)
            val featureForbidden = forbiddenMask(text, feature, featureMask)
            val gapForbidden = targetMask(text, activeEnd, feature.start)
            val candidateMask = activeMask or featureMask
            val candidateForbidden = activeForbidden or gapForbidden or featureForbidden
            if (candidateMask and candidateForbidden == 0) {
                activeEnd = feature.end
                activeMask = candidateMask
                activeForbidden = candidateForbidden
            } else {
                merged += NiqqudFeature(activeStart, activeEnd, settingsOf(activeMask))
                activeStart = feature.start
                activeEnd = feature.end
                activeMask = featureMask
                activeForbidden = featureForbidden
            }
        }
        merged += NiqqudFeature(activeStart, activeEnd, settingsOf(activeMask))
        return merged
    }

    private fun valid(text: String, features: List<NiqqudFeature>): Boolean {
        var previousEnd = 0
        for (feature in features) {
            val backwards = feature.start < previousEnd || feature.start >= feature.end
            val outsideText = feature.start < 0 || feature.end > text.length
            val mask = maskOf(feature.settings)
            val canonicalSettings = mask != 0 && settingsOf(mask) == feature.settings
            if (backwards || outsideText || !canonicalSettings) return false
            previousEnd = feature.end
        }
        return true
    }

    private fun forbiddenMask(text: String, feature: NiqqudFeature, featureMask: Int): Int =
        targetMask(text, feature.start, feature.end) and featureMask.inv()

    private fun targetMask(text: String, start: Int, end: Int): Int {
        var mask = 0
        for (index in start until end) {
            when (text[index]) {
                '\u05B0' -> mask = mask or SHEVA
                '\u05BC' -> mask = mask or DAGESH
                '\u05A8', '\u0599' -> mask = mask or PASHTA_PAIR
            }
        }
        return mask
    }

    private fun maskOf(settings: String): Int {
        var mask = 0
        if ("'ss04'" in settings) mask = mask or SHEVA
        if ("'ss05'" in settings) mask = mask or DAGESH
        if ("'ss06'" in settings) mask = mask or PASHTA_PAIR
        return mask
    }

    private fun settingsOf(mask: Int): String =
        listOfNotNull(
            "'ss04'".takeIf { mask and SHEVA != 0 },
            "'ss05'".takeIf { mask and DAGESH != 0 },
            "'ss06'".takeIf { mask and PASHTA_PAIR != 0 },
        ).joinToString(", ")
}
