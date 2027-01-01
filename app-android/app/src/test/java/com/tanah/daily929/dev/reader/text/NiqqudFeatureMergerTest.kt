package com.tanah.daily929.dev.reader.text

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import com.tanah.daily929.dev.reader.data.NiqqudFeature
import com.tanah.daily929.dev.reader.ui.appendScriptureSpans
import org.junit.Assert.assertEquals
import org.junit.Test

/** Covers the conservative shaping-run coalescing rules. */
class NiqqudFeatureMergerTest {
    /** Neutral letters and spaces can sit inside one wider run with the union of required features. */
    @Test
    fun mergesAcrossTextThatCarriesNoSensitiveMarks() {
        val text = FEATURE_TEXT
        val secondStart = text.indexOf("בָּ")
        val merged = NiqqudFeatureMerger.merge(
            text,
            listOf(
                NiqqudFeature(0, 2, SHEVA_SETTINGS),
                NiqqudFeature(secondStart, secondStart + 3, DAGESH_SETTINGS),
            ),
        )

        assertEquals(listOf(NiqqudFeature(0, secondStart + 3, "$SHEVA_SETTINGS, $DAGESH_SETTINGS")), merged)
    }

    /** A silent sheva between two runs must not come under ss04. */
    @Test
    fun doesNotMergeAcrossAnOrdinarySheva() {
        val text = "וְ לְחם בָּ"
        val secondStart = text.indexOf("בָּ")
        val features = listOf(
            NiqqudFeature(0, 2, SHEVA_SETTINGS),
            NiqqudFeature(secondStart, secondStart + 3, DAGESH_SETTINGS),
        )

        assertEquals(features, NiqqudFeatureMerger.merge(text, features))
    }

    /** A light dagesh between two runs must not come under ss05. */
    @Test
    fun doesNotMergeAcrossAnOrdinaryDagesh() {
        val text = "וְ לחם בֵּין בָּ"
        val secondStart = text.lastIndexOf("בָּ")
        val features = listOf(
            NiqqudFeature(0, 2, SHEVA_SETTINGS),
            NiqqudFeature(secondStart, secondStart + 3, DAGESH_SETTINGS),
        )

        assertEquals(features, NiqqudFeatureMerger.merge(text, features))
    }

    /** Marks inside one annotated cluster also constrain the union. */
    @Test
    fun doesNotMergeOverAForbiddenMarkInsideAnInputRange() {
        val text = "בְּ לחם בָּ"
        val secondStart = text.lastIndexOf("בָּ")
        val features = listOf(
            NiqqudFeature(0, 3, SHEVA_SETTINGS),
            NiqqudFeature(secondStart, secondStart + 3, DAGESH_SETTINGS),
        )

        assertEquals(features, NiqqudFeatureMerger.merge(text, features))
    }

    /** The compose builder shifts word-local ranges before coalescing them inside a plain run. */
    @Test
    fun composeBuilderMergesShiftedWordRanges() {
        val scripture = FEATURE_TEXT
        val secondStart = scripture.indexOf("בָּ")
        val spans = listOf(
            PasukDisplaySpan(
                scripture,
                features = listOf(
                    NiqqudFeature(0, 2, SHEVA_SETTINGS),
                    NiqqudFeature(secondStart, secondStart + 3, DAGESH_SETTINGS),
                ),
            ),
        )

        val text = buildAnnotatedString {
            append("א ")
            appendScriptureSpans(spans) { null }
        }
        val featureStyles = text.spanStyles.filter { it.item.fontFeatureSettings != null }

        assertEquals(1, featureStyles.size)
        assertEquals(2, featureStyles.single().start)
        assertEquals(text.text.length, featureStyles.single().end)
        assertEquals("$SHEVA_SETTINGS, $DAGESH_SETTINGS", featureStyles.single().item.fontFeatureSettings)
    }

    /** Adjacent spans with the same visual style coalesce into one shaping run. */
    @Test
    fun composeBuilderMergesAcrossMatchingVisualStyles() {
        val spans = listOf(
            PasukDisplaySpan("וְ ", features = listOf(NiqqudFeature(0, 2, SHEVA_SETTINGS))),
            PasukDisplaySpan("לחם "),
            PasukDisplaySpan("בָּ", features = listOf(NiqqudFeature(0, 3, DAGESH_SETTINGS))),
        )

        val text = buildAnnotatedString { appendScriptureSpans(spans) { null } }
        val featureStyles = text.spanStyles.filter { it.item.fontFeatureSettings != null }

        assertEquals(1, featureStyles.size)
    }

    /** A visual style change remains a shaping boundary even when the gap is neutral. */
    @Test
    fun composeBuilderDoesNotMergeAcrossVisualStyles() {
        val styled = SpanStyle(color = Color.Red)
        val spans = listOf(
            PasukDisplaySpan("וְ ", features = listOf(NiqqudFeature(0, 2, SHEVA_SETTINGS))),
            PasukDisplaySpan("לחם "),
            PasukDisplaySpan("בָּ", features = listOf(NiqqudFeature(0, 3, DAGESH_SETTINGS))),
        )

        val text = buildAnnotatedString {
            appendScriptureSpans(spans) { span -> if (span.text == "בָּ") styled else null }
        }
        val featureStyles = text.spanStyles.filter { it.item.fontFeatureSettings != null }

        assertEquals(2, featureStyles.size)
    }

    /** Union settings keep the canonical ss04/ss05/ss06 order regardless of input order. */
    @Test
    fun pashtaPairMergesWithDeterministicSettingsOrder() {
        val text = "א֙ לחם וְ"
        val shevaStart = text.indexOf("וְ")
        val merged = NiqqudFeatureMerger.merge(
            text,
            listOf(
                NiqqudFeature(0, 2, PASHTA_SETTINGS),
                NiqqudFeature(shevaStart, shevaStart + 2, SHEVA_SETTINGS),
            ),
        )

        assertEquals(
            listOf(NiqqudFeature(0, shevaStart + 2, "$SHEVA_SETTINGS, $PASHTA_SETTINGS")),
            merged,
        )
    }

    /** A pashta outside the annotated pair must not come under ss06. */
    @Test
    fun doesNotMergeAcrossAnUnpairedPashta() {
        val text = "וְ לחם א֙ ב֙"
        val secondStart = text.lastIndexOf("ב֙")
        val features = listOf(
            NiqqudFeature(0, 2, SHEVA_SETTINGS),
            NiqqudFeature(secondStart, secondStart + 2, PASHTA_SETTINGS),
        )

        assertEquals(features, NiqqudFeatureMerger.merge(text, features))
    }

    /** Malformed ranges, ordering, and settings fail closed to the original shaping contract. */
    @Test
    fun malformedInputRemainsUnchanged() {
        val malformedInputs = listOf(
            listOf(
                NiqqudFeature(0, 2, SHEVA_SETTINGS),
                NiqqudFeature(1, 3, DAGESH_SETTINGS),
            ),
            listOf(
                NiqqudFeature(4, 6, SHEVA_SETTINGS),
                NiqqudFeature(0, 2, DAGESH_SETTINGS),
            ),
            listOf(
                NiqqudFeature(0, 2, "$SHEVA_SETTINGS, 'xxxx'"),
                NiqqudFeature(4, 6, DAGESH_SETTINGS),
            ),
        )

        for (features in malformedInputs) {
            assertEquals(features, NiqqudFeatureMerger.merge(FEATURE_TEXT, features))
        }
    }

    private companion object {
        const val FEATURE_TEXT = "וְ לחם בָּ"
        const val SHEVA_SETTINGS = "'ss04'"
        const val DAGESH_SETTINGS = "'ss05'"
        const val PASHTA_SETTINGS = "'ss06'"
    }
}
