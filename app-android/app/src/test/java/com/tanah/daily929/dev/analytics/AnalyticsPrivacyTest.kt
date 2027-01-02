package com.tanah.daily929.dev.analytics

import org.junit.Assert.assertEquals
import org.junit.Test

/** Privacy inventory for the content parameters logical screen descriptors may carry. */
class AnalyticsPrivacyTest {
    /**
     * Descriptor parameter names stay within public content identity;
     * interaction input and user state are excluded.
     */
    @Test
    fun `descriptor params carry only public content identity`() {
        val screens = listOf(
            AnalyticsScreens.forPerek(PEREK_ID, PEREK_SOURCE),
            AnalyticsScreens.forParasha(PARASHA_ID, PARASHA_SOURCE, PARASHA_SLUG),
            AnalyticsScreens.forTiqqunOccasion(TIQQUN_SLUG, TIQQUN_NAME),
            AnalyticsScreens.forMasora(MASORA_UNIT_ID, MASORA_UNIT_NAME),
            AnalyticsScreens.forMoed(MOED_ID, MOED_NAME, MOED_SLUG),
            AnalyticsScreens.forArticle(ARTICLE_ID, ARTICLE_TITLE, 1, PEREK_1_SOURCE),
            AnalyticsScreens.forPediaEntry(PEDIA_ENTRY_SLUG, PEDIA_ENTRY_LABEL),
            AnalyticsScreens.forPediaCategory(PEDIA_CATEGORY),
            AnalyticsScreens.forArticlesList(ARTICLES_PAGE_TYPE, ArticlesListScope.ALL, 0, null),
            AnalyticsScreens.forArticlesList(ARTICLES_PAGE_TYPE, ArticlesListScope.AUTHOR, AUTHOR_ID, AUTHOR_NAME),
            AnalyticsScreens.forArticlesList(
                READER_ARTICLES_TYPE,
                ArticlesListScope.PEREK,
                PEREK_ID,
                PEREK_SOURCE,
            ),
            AnalyticsScreens.forPage(HOME_SEARCH_TYPE),
        )
        val forbiddenKeyParts = listOf("search", "query", "preference", "user", "input")

        for (screen in screens) {
            val keys = screen.parameters.orEmpty().keys
            assertEquals(emptyList<String>(), keys.filter { it !in PUBLIC_CONTENT_PARAMETER_KEYS })
            assertEquals(emptyList<String>(), keys.filter { key -> forbiddenKeyParts.any(key::contains) })
        }
    }

    private companion object {
        val PUBLIC_CONTENT_PARAMETER_KEYS = setOf(
            PEREK_ID_KEY,
            PEREK_SOURCE_KEY,
            PARASHA_ID_KEY,
            PARASHA_NAME_KEY,
            OCCASION_SLUG_KEY,
            OCCASION_NAME_KEY,
            MASORA_UNIT_ID_KEY,
            MASORA_UNIT_NAME_KEY,
            MOED_ID_KEY,
            MOED_NAME_KEY,
            ARTICLE_ID_KEY,
            ARTICLE_TITLE_KEY,
            AUTHOR_ID_KEY,
            AUTHOR_NAME_KEY,
            LIST_SCOPE_KEY,
        )
        const val PEREK_ID = 330
        const val PEREK_SOURCE = "מלכים ב כא"
        const val PEREK_1_SOURCE = "בראשית א"
        const val PARASHA_ID = 3
        const val PARASHA_SOURCE = "פרשת וירא"
        const val PARASHA_SLUG = "וירא"
        const val TIQQUN_SLUG = "שבת-שקלים"
        const val TIQQUN_NAME = "שבת שקלים"
        const val MASORA_UNIT_ID = 12
        const val MASORA_UNIT_NAME = "בראשית פרשה ח"
        const val MOED_ID = 9
        const val MOED_NAME = "תשעה באב"
        const val MOED_SLUG = "תשעה-באב"
        const val ARTICLE_ID = 42
        const val ARTICLE_TITLE = "משה רבנו וסוד האחדות"
        const val PEDIA_ENTRY_SLUG = "משה-רבנו"
        const val PEDIA_ENTRY_LABEL = "משה רבנו"
        const val PEDIA_CATEGORY = "TANAH_COMMENTATOR"
        const val AUTHOR_ID = 7
        const val AUTHOR_NAME = "רבי עקיבא"
        const val ARTICLES_PAGE_TYPE = "ArticlesPage"
        const val READER_ARTICLES_TYPE = "ReaderArticles"
        const val HOME_SEARCH_TYPE = "HomeSearchPage"
        const val PEREK_ID_KEY = "perek_id"
        const val PEREK_SOURCE_KEY = "perek_source"
        const val PARASHA_ID_KEY = "parasha_id"
        const val PARASHA_NAME_KEY = "parasha_name"
        const val OCCASION_SLUG_KEY = "occasion_slug"
        const val OCCASION_NAME_KEY = "occasion_name"
        const val MASORA_UNIT_ID_KEY = "masora_unit_id"
        const val MASORA_UNIT_NAME_KEY = "masora_unit_name"
        const val MOED_ID_KEY = "moed_id"
        const val MOED_NAME_KEY = "moed_name"
        const val ARTICLE_ID_KEY = "article_id"
        const val ARTICLE_TITLE_KEY = "article_title"
        const val AUTHOR_ID_KEY = "author_id"
        const val AUTHOR_NAME_KEY = "author_name"
        const val LIST_SCOPE_KEY = "list_scope"
    }
}
