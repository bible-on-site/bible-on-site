package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.links.AppLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Notes/catalog compatibility and conservative commentary-link classification contracts. */
class PerushimCompatibilityAndLinksTest {

    private val catalog = listOf(
        Perush(20, "אונקלוס", 1),
        Perush(100, "רש\"י", 2),
    )

    /** A complete id-to-name snapshot is the primary compatibility proof. */
    @Test
    fun `complete catalog mapping snapshot is compatible`() {
        val metadata = mapOf(
            SCHEMA_KEY to "2",
            CATALOG_KEY to """{"20":"אונקלוס","100":"רש\"י"}""",
        )
        assertTrue(PerushimNotesCompatibilityValidator.validate(metadata, catalog, 123).compatible)
    }

    /** Any name, missing id, or extra-id mismatch is a generation defect. */
    @Test
    fun `catalog mapping mismatches reject the generation`() {
        val snapshots = listOf(
            """{"20":"שם אחר","100":"רש\"י"}""",
            """{"20":"אונקלוס"}""",
            """{"20":"אונקלוס","100":"רש\"י","200":"נוסף"}""",
        )
        for (snapshot in snapshots) {
            val result = PerushimNotesCompatibilityValidator.validate(
                mapOf(SCHEMA_KEY to "2", CATALOG_KEY to snapshot),
                catalog,
                123,
            )
            assertFalse(result.compatible)
            assertTrue(result.generationDefect)
        }
    }

    /** Legacy packs validate only through an exact shared positive build timestamp. */
    @Test
    fun `legacy build timestamp validates only exact equality`() {
        val metadata = mapOf(SCHEMA_KEY to "2", "build_timestamp" to "1794703304")
        assertTrue(PerushimNotesCompatibilityValidator.validate(metadata, catalog, 1794703304).compatible)
        assertFalse(PerushimNotesCompatibilityValidator.validate(metadata, catalog, 1794703303).compatible)
    }

    /** Unsupported schema versions are generation defects before attribution is inspected. */
    @Test
    fun `unsupported schema is a generation defect`() {
        val result = PerushimNotesCompatibilityValidator.validate(
            mapOf(SCHEMA_KEY to "1", CATALOG_KEY to "{}"),
            catalog,
            123,
        )
        assertFalse(result.compatible)
        assertTrue(result.generationDefect)
    }

    /** In-app perek links classify through the native reader with pasuk anchors preserved. */
    @Test
    fun `site perek links classify as native reader targets`() {
        val target = ContentLinkClassifier.classify("https://xn--febl3a.co.il/929/42#pasuk-3")
        val perek = target as? ContentLinkTarget.Perek
        assertEquals(AppLink.Target(42, pasukNumber = 3), perek?.target)
        val unicodeTarget = ContentLinkClassifier.classify("https://תנך.co.il/929/42#pasuk-3")
            as? ContentLinkTarget.Perek
        assertEquals(AppLink.Target(42, pasukNumber = 3), unicodeTarget?.target)
    }

    /** Site-relative links resolve against the verified site origin and keep native targets exact. */
    @Test
    fun `site relative and pedia links classify conservatively`() {
        val perek = ContentLinkClassifier.classify("/929/42?pasuk=2")
        assertTrue(perek is ContentLinkTarget.Perek)
        val article = ContentLinkClassifier.classify("/929/200/45") as? ContentLinkTarget.Perek
        assertEquals(AppLink.Target(200, articleId = 45), article?.target)
        val pedia = ContentLinkClassifier.classify("/pedia/example-entry")
        assertTrue(pedia is ContentLinkTarget.PediaEntry)
        val about = ContentLinkClassifier.classify("/about") as? ContentLinkTarget.SitePage
        assertEquals("https://xn--febl3a.co.il/about", about?.href)
    }

    /** External http links classify externally while malformed and file links never navigate. */
    @Test
    fun `external malformed and forbidden links classify safely`() {
        assertTrue(ContentLinkClassifier.classify("https://example.com/x") is ContentLinkTarget.External)
        assertNull(ContentLinkClassifier.classify("file:///etc/passwd"))
        assertNull(ContentLinkClassifier.classify("not a url"))
        assertNull(ContentLinkClassifier.classify("//evil.example/path"))
    }

    private companion object {
        private const val SCHEMA_KEY = "schema_version"
        private const val CATALOG_KEY = "perush_catalog"
    }
}
