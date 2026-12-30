package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.openLinkedTarget
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.PasukSpanBackground
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.restoration.ReaderLaunchResolution
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Occurrence reader landings preserve their canonical source range. */
class TanahpediaSubPasukHighlightTest {
    /** The first segment is zero and the end segment is included after restoration. */
    @Test
    fun `round trips occurrence bounds and highlights the matching display spans`() {
        val route = requireNotNull(PediaOccurrence(9, 3, 0, 1).toTarget()).toReaderRoute()
        val snapshot = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, route))
        val restored = ShellStateSnapshot.deserialize(snapshot)?.routes?.single() as ShellRoute.PerekReader
        assertEquals(route, restored)
        val launch = ReaderLaunchResolution.resolveRoute(restored, INPUT)
        assertEquals(3, launch.pasukNumber)
        val spans = PasukDisplaySpans.build(PASUK, DISPLAY, highlightedSegments = launch.segmentRange)
        assertEquals(PASUK_TEXT, spans.joinToString("") { it.text })
        assertEquals(listOf("א", "ב"), spans.filter { it.background == PasukSpanBackground.OCCURRENCE }.map { it.text })
    }

    /** Missing, invalid, and unmatched segment ranges do not prevent pasuk landing. */
    @Test
    fun `falls back to the pasuk when its bounds cannot be highlighted`() {
        for ((start, end) in listOf(null to null, 0 to null, null to 1, -1 to 1, 2 to 1, 8 to 9)) {
            val route = requireNotNull(PediaOccurrence(9, 3, start, end).toTarget()).toReaderRoute()
            val launch = ReaderLaunchResolution.resolveRoute(route, INPUT)
            assertEquals(3, launch.pasukNumber)
            val spans = PasukDisplaySpans.build(PASUK, DISPLAY, highlightedSegments = launch.segmentRange)
            assertEquals(PASUK_TEXT, spans.single().text)
            assertNull(spans.single().background)
        }
    }

    /** Only updates to the existing reading position can retain its citation. */
    @Test
    fun `clears old segment context when a different or unsegmented target arrives`() {
        val route = requireNotNull(PediaOccurrence(9, 3, 0, 1).toTarget()).toReaderRoute()
        val navigation = ShellNavigationModel()
        navigation.push(route)
        navigation.updateCurrentReaderTarget(9, PasukViewportAnchor(3), null, preserveSegment = true)
        assertEquals(route, navigation.currentRoute())

        navigation.updateCurrentReaderTarget(
            perekId = 9,
            pasukAnchor = PasukViewportAnchor(3, 420),
            articleId = null,
            preserveSegment = true,
        )
        assertEquals(route.copy(pasukAnchorFractionMilli = 420), navigation.currentRoute())

        navigation.openLinkedTarget(AppLink.Target(perekId = 9, pasukNumber = 3))
        assertEquals(route.readerWithoutSegment(), navigation.currentRoute())

        navigation.push(route)
        navigation.updateCurrentReaderTarget(9, PasukViewportAnchor(4), null, preserveSegment = true)
        assertEquals(route.readerWithoutSegment().copy(pasukNumber = 4), navigation.currentRoute())
        navigation.push(route)
        navigation.updateCurrentReaderTarget(10, null, null)
        assertEquals(route.readerWithoutSegment().copy(perekId = 10, pasukNumber = null), navigation.currentRoute())
    }

    private fun ShellRoute.PerekReader.readerWithoutSegment() = copy(segmentStart = null, segmentEnd = null)
}

private val INPUT = ReaderLaunchResolution.Input(perekToLoadMode = 0, lastLearntPerek = null, todaysPerekId = 1)
private val DISPLAY = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
private const val PASUK_TEXT = "א ב ג"
private val PASUK = Pasuk(9, 3, PASUK_TEXT, listOf("א", "ב", "ג").map { PasukSegment(PasukSegment.Type.QRI, it, null) })
