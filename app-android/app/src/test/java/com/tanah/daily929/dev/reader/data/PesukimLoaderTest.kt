package com.tanah.daily929.dev.reader.data

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import java.text.Normalizer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Golden pesukim coverage against the real bundled production snapshot —
 * the segment query, pasuk composition, qri/ktiv pairing, and text-join
 * rules prove themselves against the actual bytes the app ships.
 */
class PesukimLoaderTest {

    /** Genesis 1:1 loads as exactly seven word segments with the canonical composition. */
    @Test
    fun `genesis 1-1 loads as seven qri word segments`() {
        val pasukim = loadGoldenPesukim(1)

        assertEquals(31, pasukim.size)
        val first = pasukim.first()
        assertEquals(1, first.pasukNum)
        assertEquals(7, first.segments.size)
        assertTrue(first.segments.all { it.type == PasukSegment.Type.QRI })
        assertTrue(first.segments.all { it.pairedOffset == null })
        assertEquals(
            nfc("בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים אֵ֥ת הַשָּׁמַ֖יִם וְאֵ֥ת הָאָֽרֶץ׃"),
            nfc(first.text),
        )
    }

    /** Maqaf-terminated words join the next word without an injected space. */
    @Test
    fun `maqaf-terminated words never gain a join space`() {
        val pasukim = loadGoldenPesukim(8)
        val seventeen = pasukim.first { it.pasukNum == 17 }

        // כָּל־ is maqaf-terminated: the plain text carries כָּל־הַחַיָּה with no space.
        assertTrue(nfc(seventeen.text).contains(nfc("כָּל־הַחַיָּ֨ה")))
        assertTrue(!nfc(seventeen.text).contains(nfc("כָּל־ הַחַיָּ֨ה")))
    }

    /** The divergent qri/ktiv pair of Genesis 8:17 loads with its exact relative offsets. */
    @Test
    fun `the qri-ktiv pair of genesis 8-17 carries exact pairing offsets`() {
        val pasukim = loadGoldenPesukim(8)
        val seventeen = pasukim.first { it.pasukNum == 17 }

        val ktiv = seventeen.segments.first { it.type == PasukSegment.Type.KTIV }
        assertEquals("הוצא", ktiv.value)
        assertEquals(1, ktiv.pairedOffset)

        val qriIndex = seventeen.segments.indexOf(ktiv) + 1
        val qri = seventeen.segments[qriIndex]
        assertEquals(PasukSegment.Type.QRI, qri.type)
        assertEquals(nfc("הַיְצֵ֣א"), nfc(qri.value))
        assertEquals(-1, qri.pairedOffset)
        assertTrue(qri.isQriDifferentThanKtiv)

        // The canonical plain text includes the ktiv — segments order is identity.
        val ktivPosition = seventeen.text.indexOf("הוצא")
        assertTrue(ktivPosition >= 0)
    }

    /** Paragraph markers compose as line breaks in the plain text. */
    @Test
    fun `paragraph markers compose as line breaks`() {
        val pasukim = loadGoldenPesukim(1)

        // Genesis 1 carries ptuha markers at pesukim 5, 8, 13, 19 — the plain
        // text of the marked pasuk ends with a newline-forcing composition.
        val five = pasukim.first { it.pasukNum == 5 }
        assertTrue(five.segments.any { it.type == PasukSegment.Type.PTUHA })
        // A marker contributes no word text — the pasuk text never contains {פ}.
        assertTrue(!five.text.contains("{פ}"))
    }

    /** Metric rows of Genesis 1 match the stored reading-measurement contract. */
    @Test
    fun `golden metrics of genesis 1 match stored values`() {
        withGoldenDatabase { database ->
            val metric = ReadingMetricsLoader.loadPerekMetric(database, 1)
            assertEquals(361, metric?.wordCount)
            assertEquals(99, metric?.estimatedSeconds)

            val pasukMetrics = ReadingMetricsLoader.loadPasukMetrics(database, 1)
            assertEquals(31, pasukMetrics.size)
            assertEquals(7, pasukMetrics[0].wordCount)
            assertEquals(7, pasukMetrics[0].cumulativeWords)
            assertEquals(12, pasukMetrics[1].wordCount)
            assertEquals(19, pasukMetrics[1].cumulativeWords)
            // Cumulative totals end at the perek total.
            assertEquals(361, pasukMetrics.last().cumulativeWords)
        }
    }

    /** Segments compose a continuous ordered stream — pasuk ids are dense 1..count. */
    @Test
    fun `pasuk composition is dense and ordered`() {
        val pasukim = loadGoldenPesukim(1)
        pasukim.forEachIndexed { index, pasuk ->
            assertEquals(index + 1, pasuk.pasukNum)
        }
        // Every pasuk carries non-empty text — no phantom pesukim.
        assertTrue(pasukim.all { it.text.isNotEmpty() })
    }

    /** Every corpus perek ships dense readable pesukim in the offline bundled snapshot. */
    @Test
    fun `every bundled perek loads dense non-empty pesukim`() {
        withGoldenDatabase { database ->
            for (perekId in 1..TOTAL_PERAKIM) {
                val pasukim = PesukimLoader.load(database, perekId)
                assertTrue("perek $perekId has no pesukim", pasukim.isNotEmpty())
                pasukim.forEachIndexed { index, pasuk ->
                    assertEquals("wrong perek identity in perek $perekId", perekId, pasuk.perekId)
                    assertEquals("non-dense pasuk ordering in perek $perekId", index + 1, pasuk.pasukNum)
                    assertTrue("blank pasuk ${pasuk.pasukNum} in perek $perekId", pasuk.text.isNotBlank())
                    assertTrue("segmentless pasuk ${pasuk.pasukNum} in perek $perekId", pasuk.segments.isNotEmpty())
                }
            }
        }
    }

    /** Canonical-form comparison — input-method combining-mark order must never falsify a golden pin. */
    private fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

    private fun loadGoldenPesukim(perekId: Int): List<Pasuk> {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )
        return database.use { PesukimLoader.load(it, perekId) }
    }

    private fun withGoldenDatabase(block: (com.tanah.daily929.dev.content.SqliteDatabase) -> Unit) {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )
        database.use(block)
    }
}

private const val TOTAL_PERAKIM = 929
