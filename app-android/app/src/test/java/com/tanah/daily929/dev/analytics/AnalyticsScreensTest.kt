package com.tanah.daily929.dev.analytics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Contract coverage for logical analytics descriptors and canonical web-path mapping. */
class AnalyticsScreensTest {
    /** A perek descriptor carries the canonical source path, stable id and public Hebrew label. */
    @Test
    fun `perek descriptor carries canonical source path and content params`() {
        val screen = AnalyticsScreens.forPerek(330, PEREK_330_SOURCE)

        assertEquals(PEREK_330_SOURCE, screen.name)
        assertEquals(PEREK_330_PATH, screen.screenClass)
        assertEquals(PEREK_PAGE_TYPE, screen.screenType)
        assertEquals(330, screen.parameters?.get(PEREK_ID_KEY))
        assertEquals(PEREK_330_SOURCE, screen.parameters?.get(PEREK_SOURCE_KEY))
        assertEquals("/929/335", AnalyticsScreens.forPerek(335, "ישעיהו א").screenClass)
    }

    /** Parasha, Masora and Moed readers carry their canonical encoded website paths. */
    @Test
    fun `division reader descriptors carry canonical encoded paths`() {
        val parasha = AnalyticsScreens.forParasha(3, "פרשת וירא", "וירא")
        val masora = AnalyticsScreens.forMasora(12, "בראשית פרשה ח")
        val moed = AnalyticsScreens.forMoed(9, "תשעה באב", "תשעה-באב")
        val occasion = AnalyticsScreens.forTiqqunOccasion(PURIM, PURIM)

        assertEquals("ParashaAlHaperek/3 פרשת וירא", parasha.name)
        assertEquals("/%D7%A4%D7%A8%D7%A9%D7%94/%D7%95%D7%99%D7%A8%D7%90", parasha.screenClass)
        assertEquals(PARASHA_PAGE_TYPE, parasha.screenType)
        assertEquals("/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/12", masora.screenClass)
        assertEquals("MasoraPage", masora.screenType)
        assertEquals(
            "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%AA%D7%A9%D7%A2%D7%94-%D7%91%D7%90%D7%91",
            moed.screenClass,
        )
        assertEquals("MoedPage", moed.screenType)
        assertEquals("TiqqunOccasion/פורים פורים", occasion.name)
        assertEquals(
            "/%D7%AA%D7%99%D7%A7%D7%95%D7%9F-%D7%A7%D7%95%D7%A8%D7%90%D7%99%D7%9D/%D7%A4%D7%95%D7%A8%D7%99%D7%9D",
            occasion.screenClass,
        )
        assertEquals(TIQQUN_OCCASION_PAGE_TYPE, occasion.screenType)
        assertEquals(PURIM, occasion.parameters?.get("occasion_slug"))
        assertEquals(PURIM, occasion.parameters?.get("occasion_name"))
    }

    /** Article detail uses the resolved public title and nests its id under the real perek path. */
    @Test
    fun `article descriptor uses resolved public title and perek article path`() {
        val screen = AnalyticsScreens.forArticle(42, ARTICLE_TITLE, 1, PEREK_1_SOURCE)

        assertEquals(ARTICLE_TITLE, screen.name)
        assertEquals("/929/1/42", screen.screenClass)
        assertEquals(ARTICLE_DETAIL_TYPE, screen.screenType)
        assertEquals(42, screen.parameters?.get("article_id"))
        assertEquals(1, screen.parameters?.get(PEREK_ID_KEY))
        assertEquals(PEREK_1_SOURCE, screen.parameters?.get(PEREK_SOURCE_KEY))
    }

    /** Author-scoped standalone article lists expose browsing scope and the encoded author path. */
    @Test
    fun `articles list descriptor carries browsing scope and author canonical path`() {
        val screen = AnalyticsScreens.forArticlesList(
            screenType = ARTICLES_PAGE_TYPE,
            scope = ArticlesListScope.AUTHOR,
            scopeId = 7,
            scopeLabel = AUTHOR_NAME,
        )

        assertEquals("Articles/author/7 $AUTHOR_NAME", screen.name)
        assertEquals("/929/authors/%D7%A8%D7%91%D7%99%20%D7%A2%D7%A7%D7%99%D7%91%D7%90", screen.screenClass)
        assertEquals(ARTICLES_PAGE_TYPE, screen.screenType)
        assertEquals(AUTHOR_SCOPE, screen.parameters?.get(LIST_SCOPE_KEY))
        assertEquals(7, screen.parameters?.get("author_id"))
        assertEquals(AUTHOR_NAME, screen.parameters?.get("author_name"))
    }

    /** Author paths exactly mirror the website slug regex, including its retained Hebrew gershayim. */
    @Test
    fun `author canonical path mirrors website quote stripping and gershayim encoding`() {
        val screen = AnalyticsScreens.forArticlesList(
            screenType = ARTICLES_PAGE_TYPE,
            scope = ArticlesListScope.AUTHOR,
            scopeId = 8,
            scopeLabel = "רב שליט\"א'׳",
        )

        assertEquals(
            "/929/authors/%D7%A8%D7%91%20%D7%A9%D7%9C%D7%99%D7%98%D7%90",
            screen.screenClass,
        )

        val gershayim = AnalyticsScreens.forArticlesList(
            screenType = ARTICLES_PAGE_TYPE,
            scope = ArticlesListScope.AUTHOR,
            scopeId = 9,
            scopeLabel = "רא״ו",
        )
        assertEquals(
            "/929/authors/%D7%A8%D7%90%D7%B4%D7%95",
            gershayim.screenClass,
        )
    }

    /** In-reader and global article lists keep stable app families while carrying their scopes. */
    @Test
    fun `reader articles and global articles have stable app families`() {
        val reader = AnalyticsScreens.forArticlesList(
            READER_ARTICLES_TYPE,
            ArticlesListScope.PEREK,
            335,
            "ישעיהו א",
        )
        val global = AnalyticsScreens.forArticlesList(ARTICLES_PAGE_TYPE, ArticlesListScope.ALL, 0, null)

        assertEquals(READER_ARTICLES_TYPE, reader.screenClass)
        assertEquals(READER_ARTICLES_TYPE, reader.screenType)
        assertEquals(PEREK_SCOPE, reader.parameters?.get(LIST_SCOPE_KEY))
        assertEquals(335, reader.parameters?.get(PEREK_ID_KEY))
        assertEquals(ARTICLES_PAGE_TYPE, global.screenClass)
        assertEquals(ALL_SCOPE, global.parameters?.get(LIST_SCOPE_KEY))
        assertFalse(global.parameters?.containsKey(PEREK_ID_KEY) == true)
    }

    /** Tanahpedia entries and taxonomy categories encode their canonical public slugs. */
    @Test
    fun `tanahpedia descriptors encode entry and taxonomy paths`() {
        val entry = AnalyticsScreens.forPediaEntry("משה-רבנו", "משה רבנו")
        val category = AnalyticsScreens.forPediaCategory("TANAH_COMMENTATOR")

        assertEquals("משה רבנו", entry.name)
        assertEquals("/pedia/%D7%9E%D7%A9%D7%94-%D7%A8%D7%91%D7%A0%D7%95", entry.screenClass)
        assertEquals(TANAHPEDIA_ENTRY_TYPE, entry.screenType)
        assertEquals("/pedia/%D7%9E%D7%A4%D7%A8%D7%A9%D7%99-%D7%94%D7%AA%D7%A0%D7%9A", category.screenClass)
        assertEquals("TanahpediaEntityTypePage", category.screenType)
    }

    /** Static shell destinations use the shared public paths specified by the migration contract. */
    @Test
    fun `static shell destinations map to shared public paths`() {
        assertEquals("/", AnalyticsScreens.forPage("HomePage").screenClass)
        assertEquals("/search", AnalyticsScreens.forPage("HomeSearchPage").screenClass)
        assertEquals("/929/authors", AnalyticsScreens.forPage("AuthorsPage").screenClass)
        assertEquals("/%D7%A4%D7%A8%D7%A9%D7%94", AnalyticsScreens.forPage("ParashaListPage").screenClass)
        assertEquals(
            "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D",
            AnalyticsScreens.forPage("MoadimListPage").screenClass,
        )
        assertEquals("/pedia", AnalyticsScreens.forPage("TanahpediaPage").screenClass)
        assertEquals(
            "/%D7%9C%D7%95%D7%97",
            AnalyticsScreens.forPage("LearningCalendarPage").screenClass,
        )
        assertEquals("/dailyBulletin", AnalyticsScreens.forPage("DailyBulletinPage").screenClass)
        assertEquals("/contact", AnalyticsScreens.forPage("ContactPage").screenClass)
        assertEquals("/donation", AnalyticsScreens.forPage("DonationsPage").screenClass)
        assertEquals("/tos", AnalyticsScreens.forPage("TosPage").screenClass)
        assertEquals("PreferencesPage", AnalyticsScreens.forPage("PreferencesPage").screenClass)
    }

    /** Invalid ids, control slugs and oversized paths fall back to stable page families without forged params. */
    @Test
    fun `invalid ids control slugs and oversized paths fall back to page families`() {
        val invalidPerek = AnalyticsScreens.forPerek(930, PEREK_1_SOURCE)
        val invalidArticle = AnalyticsScreens.forArticle(0, null, 930, PEREK_1_SOURCE)
        val invalidParasha = AnalyticsScreens.forParasha(0, "פרשת וירא", "וירא")

        assertEquals(PEREK_PAGE_TYPE, invalidPerek.screenClass)
        assertFalse(invalidPerek.parameters?.containsKey(PEREK_ID_KEY) == true)
        assertFalse(invalidPerek.parameters?.containsKey(PEREK_SOURCE_KEY) == true)
        assertEquals(PEREK_PAGE_TYPE, AnalyticsScreens.forPerek(0, null).screenClass)
        assertEquals(ARTICLE_DETAIL_TYPE, invalidArticle.screenClass)
        assertFalse(invalidArticle.parameters?.containsKey("article_id") == true)
        assertFalse(invalidArticle.parameters?.containsKey(PEREK_ID_KEY) == true)
        assertFalse(invalidArticle.parameters?.containsKey(PEREK_SOURCE_KEY) == true)
        assertEquals(PARASHA_PAGE_TYPE, invalidParasha.screenClass)
        assertFalse(invalidParasha.parameters?.containsKey("parasha_id") == true)
        assertFalse(invalidParasha.parameters?.containsKey("parasha_name") == true)
        assertEquals(PARASHA_PAGE_TYPE, AnalyticsScreens.forParasha(55, null, "וירא").screenClass)
        assertEquals(PARASHA_PAGE_TYPE, AnalyticsScreens.forParasha(3, null, "../וירא").screenClass)
        assertEquals(PARASHA_PAGE_TYPE, AnalyticsScreens.forParasha(3, null, "וירא/זר").screenClass)
        assertEquals(
            TIQQUN_OCCASION_PAGE_TYPE,
            AnalyticsScreens.forTiqqunOccasion(null, SHABBAT_SHEKALIM).screenClass,
        )
        assertEquals(
            TIQQUN_OCCASION_PAGE_TYPE,
            AnalyticsScreens.forTiqqunOccasion("../שבת", "שבת").screenClass,
        )
        assertEquals(
            TIQQUN_OCCASION_PAGE_TYPE,
            AnalyticsScreens.forTiqqunOccasion("שבת-שקלים", SHABBAT_SHEKALIM).screenClass,
        )
        assertFalse(
            AnalyticsScreens.forTiqqunOccasion(null, SHABBAT_SHEKALIM)
                .parameters?.containsKey("occasion_name") == true,
        )
        assertEquals(TANAHPEDIA_ENTRY_TYPE, AnalyticsScreens.forPediaEntry("..", null).screenClass)
        val exactLimit = AnalyticsScreens.forPediaEntry("a".repeat(PEDIA_SLUG_AT_LIMIT), null)
        val oversized = AnalyticsScreens.forPediaEntry("a".repeat(PEDIA_SLUG_AT_LIMIT + 1), null)
        assertEquals("/pedia/${"a".repeat(PEDIA_SLUG_AT_LIMIT)}", exactLimit.screenClass)
        assertEquals(TANAHPEDIA_ENTRY_TYPE, oversized.screenClass)
    }

    /** Labels clamp to one hundred UTF-16 units while blank optional parameters are omitted. */
    @Test
    fun `labels clamp to one hundred utf16 units and blank params drop`() {
        val longLabel = "א".repeat(AnalyticsScreens.MAX_VALUE_LENGTH + 20)
        val screen = AnalyticsScreens.forPerek(1, longLabel)
        val blank = AnalyticsScreens.forPerek(1, " ")

        val supplementaryAtBoundary = AnalyticsScreens.forPerek(
            1,
            "א".repeat(AnalyticsScreens.MAX_VALUE_LENGTH - 1) + "😀א",
        )

        assertEquals(AnalyticsScreens.MAX_VALUE_LENGTH, screen.name.length)
        assertEquals(AnalyticsScreens.MAX_VALUE_LENGTH, (screen.parameters?.get(PEREK_SOURCE_KEY) as String).length)
        assertEquals(AnalyticsScreens.MAX_VALUE_LENGTH, supplementaryAtBoundary.name.length)
        assertEquals('�', supplementaryAtBoundary.name.last())
        assertFalse(supplementaryAtBoundary.name.contains("😀"))
        assertEquals("AlHaperek/1", blank.name)
        assertFalse(blank.parameters?.containsKey(PEREK_SOURCE_KEY) == true)
        assertNull(blank.parameters?.get(PEREK_SOURCE_KEY))
    }

    private companion object {
        const val PEREK_330_SOURCE = "מלכים ב כא"
        const val PEREK_330_PATH = "/929/330"
        const val PEREK_1_SOURCE = "בראשית א"
        const val PEREK_PAGE_TYPE = "PerekPage"
        const val PEREK_ID_KEY = "perek_id"
        const val PEREK_SOURCE_KEY = "perek_source"
        const val PARASHA_PAGE_TYPE = "ParashaPage"
        const val ARTICLE_DETAIL_TYPE = "ArticleDetailPage"
        const val ARTICLE_TITLE = "משה רבנו וסוד האחדות"
        const val ARTICLES_PAGE_TYPE = "ArticlesPage"
        const val AUTHOR_NAME = "רבי עקיבא"
        const val AUTHOR_SCOPE = "author"
        const val LIST_SCOPE_KEY = "list_scope"
        const val READER_ARTICLES_TYPE = "ReaderArticles"
        const val PEREK_SCOPE = "perek"
        const val ALL_SCOPE = "all"
        const val TANAHPEDIA_ENTRY_TYPE = "TanahpediaEntryPage"
        const val TIQQUN_OCCASION_PAGE_TYPE = "TiqqunOccasionPage"
        const val PURIM = "פורים"
        const val SHABBAT_SHEKALIM = "שבת שקלים"
        const val PEDIA_SLUG_AT_LIMIT = 93
    }
}
