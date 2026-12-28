package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.network.GraphQLRequestFactory
import java.io.IOException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Exercises offline compatibility, refresh outcomes, and GraphQL requests. */
class MoadimRepositoryTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** A legacy snapshot retains its fields and casing when native Android rewrites it. */
    @Test
    fun readsAndAtomicallyWritesMauiCache() {
        val file = folder.root.resolve("moadim_cache.json")
        file.writeText(MAUI_JSON)
        val cache = cache()
        val catalogue = requireNotNull(cache.read())
        val moed = catalogue.moadim.single()
        assertEquals("תשעה-באב", moed.slug)
        assertEquals(MoedRange(3, 1, 840, 1, 843, 4), moed.sections?.single()?.ranges?.single())
        assertEquals(listOf(MoedArticleRef(4)), moed.articles)
        assertNull(moed.explicitArticleIds)

        cache.write(catalogue)
        val json = Json.parseToJsonElement(file.readText()).jsonObject
        assertEquals(setOf("Moadim"), json.keys)
        assertEquals(Json.parseToJsonElement(MAUI_JSON), json)
        assertEquals(catalogue, cache.read())
        assertEquals(listOf(file), folder.root.listFiles()?.toList())
        file.writeText("""{"Moadim":""")
        assertNull(cache.read())
    }

    /** Published entries keep annual order within groups and draft entries stay hidden. */
    @Test
    fun groupsPublishedMoadimByMonthInAnnualOrder() {
        val catalogue = MoadimCatalogue(
            listOf(
                occasion(4, "תשרי"),
                occasion(2, "אב"),
                occasion(5, published = false),
                occasion(3, " "),
                occasion(1, "תשרי"),
            ),
        )
        val months = catalogue.months()
        assertEquals(listOf("תשרי", "אב", "ללא חודש"), months.keys.toList())
        assertEquals(listOf(1, 4), months.getValue("תשרי").map(Moed::annualOrder))
        assertEquals(listOf(2), months.getValue("אב").map(Moed::annualOrder))
    }

    /** An authoritative empty response replaces the last good catalogue. */
    @Test
    fun replacesLastGoodCatalogueOnSuccessIncludingAnEmptyResponse() {
        val cache = cache()
        val first = MoadimCatalogue(listOf(occasion(1)))
        val empty = MoadimCatalogue(emptyList())
        val responses = listOf(first, empty).iterator()
        val repository = MoadimRepository(cache, responses::next) { null }

        assertEquals(MoadimState(first), repository.refreshCatalogue())
        assertEquals(first, cache.read())
        assertEquals(MoadimState(empty), repository.refreshCatalogue())
        assertEquals(empty, cache.read())
    }

    /** Network failures mark the refresh failed without replacing cached content. */
    @Test
    fun distinguishesOfflineWithAndWithoutCachedCatalogue() {
        val cache = cache()
        val moed = occasion(1)
        val cached = MoadimCatalogue(listOf(moed))
        val offline = { throw IOException("offline") }
        val repository = MoadimRepository(cache, offline) { offline() }

        assertEquals(MoadimState<MoadimCatalogue>(failed = true), repository.refreshCatalogue())
        cache.write(cached)
        assertEquals(MoadimState(cached, failed = true), repository.refreshCatalogue())
        assertEquals(MoadimState(moed, failed = true), repository.refreshMoed(moed.slug))
        assertEquals(cached, cache.read())
    }

    /** A new repository sees the last successful snapshot, including after an edit. */
    @Test
    fun rereadsTheLastCatalogueAfterRestartAndPersistsAnEditedCatalogue() {
        val first = MoadimCatalogue(listOf(occasion(1)))
        val edited = MoadimCatalogue(listOf(occasion(1).copy(name = "מועד מעודכן")))
        val cache = cache()
        MoadimRepository(cache, { first }) { null }.refreshCatalogue()
        val reopened = MoadimRepository(cache, { edited }) { null }

        assertEquals(first, reopened.cachedCatalogue())
        assertEquals(MoadimState(edited), reopened.refreshCatalogue())
        assertEquals(edited, MoadimRepository(cache, { error("unexpected fetch") }) { null }.cachedCatalogue())
    }

    /** A failed rename leaves the old file intact and removes the temporary file. */
    @Test
    fun retainsLastGoodCatalogueWhenAtomicReplacementFails() {
        val cached = MoadimCatalogue(listOf(occasion(1)))
        cache().write(cached)
        val failingCache = MoadimCache(folder.root) { _, _ -> throw IOException("write failed") }
        val repository = MoadimRepository(failingCache, { MoadimCatalogue(emptyList()) }) { null }

        assertEquals(MoadimState(cached, failed = true), repository.refreshCatalogue())
        assertEquals(cached, cache().read())
        assertEquals(1, folder.root.listFiles()?.size)
    }

    /** Detail refresh updates or removes just the requested occasion. */
    @Test
    fun detailRefreshReplacesOnlyItsOwnEntryOrRemovesAnUnpublishedEntry() {
        val cache = cache()
        val first = occasion(1)
        val second = occasion(2)
        val updated = first.copy(summary = "קריאת החג")
        cache.write(MoadimCatalogue(listOf(first, second)))
        val responses = listOf(updated, null).iterator()
        val repository = MoadimRepository(cache, { error("unexpected catalogue refresh") }) { slug ->
            assertEquals(first.slug, slug)
            responses.next()
        }

        assertEquals(MoadimState(updated), repository.refreshMoed(first.slug))
        assertEquals(listOf(updated, second), cache.read()?.moadim)
        assertEquals(MoadimState<Moed>(), repository.refreshMoed(first.slug))
        assertEquals(listOf(second), cache.read()?.moadim)
    }

    /** The request uses a GraphQL variable, not an interpolated slug. */
    @Test
    fun sendsTheCanonicalSlugAsAVariableThroughTheSharedGraphqlBoundary() {
        val slug = "תשעה-באב"
        val body = GraphQLRequestFactory.makeBody(GetMoed(slug))
        val request = Json.parseToJsonElement(body.decodeToString()).jsonObject
        assertEquals(Json.parseToJsonElement("""{"slug":"$slug"}"""), request["variables"])
        assertTrue(GetMoed(slug).query.contains("moed(slug: \$slug)"))
        assertFalse(GetMoed(slug).query.contains(slug))
        assertTrue(GetMoadim().query.contains("moadim {"))
    }

    private fun cache() = MoadimCache(folder.root, JavaAtomicFileRename)

    private companion object {
        val MAUI_JSON = """
            {"Moadim":[{"Id":1,"Slug":"תשעה-באב","Name":"תשעה באב","Summary":null,"HebrewMonth":"אב",
            "DateLabel":null,"AnnualOrder":1,"Published":true,"Sections":[{"Id":2,"Label":"מגילת איכה",
            "Position":1,"Ranges":[{"Id":3,"Position":1,"PerekIdStart":840,"PasukStart":1,"PerekIdEnd":843,
            "PasukEnd":4}]}],"ExplicitArticleIds":null,"Articles":[{"Id":4}]}]}
        """.trimIndent()
    }
}

internal fun occasion(order: Int, month: String? = null, published: Boolean = true): Moed = Moed(
    id = order,
    slug = "מועד-$order",
    name = "מועד $order",
    hebrewMonth = month,
    annualOrder = order,
    published = published,
)
