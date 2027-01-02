package com.tanah.daily929.dev.analytics

import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.authorSlug
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.clamp
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.contentName
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.create
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.labelOrDefault
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.params
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.perekPath
import com.tanah.daily929.dev.analytics.AnalyticsDescriptorSupport.segmentPath

/** One logical GA screen_view: readable name, public web path when available, family and public content parameters. */
internal data class AnalyticsScreen(
    val name: String,
    val screenClass: String,
    val parameters: Map<String, Any>? = null,
    val screenType: String? = null,
)

/** The browsing scope an articles catalogue or in-reader articles panel reports. */
internal enum class ArticlesListScope { ALL, PEREK, AUTHOR, PARASHA, MASORA, MOED }

/**
 * Logical GA screen naming and canonical web-path mapping. The mapping mirrors
 * the shared analytics contract exactly: browser URL encoding, no host/query,
 * labels clamped to the GA4 UTF-16 value cap, and paths never truncated.
 */
internal object AnalyticsScreens {
    /** GA4's event-parameter value cap in UTF-16 code units. */
    const val MAX_VALUE_LENGTH = 100

    /** Static page-family mapping for shell destinations. */
    fun forPage(screenType: String): AnalyticsScreen = when (screenType) {
        "HomePage" -> create("Home", screenType, "/")
        "HomeSearchPage" -> create("HomeSearch", screenType, "/search")
        "AuthorsPage" -> create(screenType, screenType, "/929/authors")
        "ParashaListPage" -> create(screenType, screenType, segmentPath("", "פרשה"))
        "MoadimListPage" -> create(screenType, screenType, segmentPath("", "מועדים"))
        "TanahpediaPage" -> create(screenType, screenType, PEDIA_ROOT_PATH)
        "LearningCalendarPage" -> create(screenType, screenType, segmentPath("", "לוח"))
        "DailyBulletinPage" -> create(screenType, screenType, "/dailyBulletin")
        "ContactPage" -> create(screenType, screenType, "/contact")
        "DonationsPage" -> create(screenType, screenType, "/donation")
        "TosPage" -> create(screenType, screenType, "/tos")
        else -> create(screenType, screenType)
    }

    /** על הפרק reader: canonical perek id plus its public Hebrew source label. */
    fun forPerek(perekId: Int, perekSource: String?): AnalyticsScreen {
        val validPerek = perekId in 1..LAST_CANONICAL_PEREK_ID
        return create(
            labelOrDefault(perekSource, if (validPerek) "AlHaperek/$perekId" else PEREK_PAGE_TYPE),
            PEREK_PAGE_TYPE,
            perekPath(perekId),
            params(
                PEREK_ID_PARAM to perekId.takeIf { validPerek },
                PEREK_SOURCE_PARAM to perekSource.takeIf { validPerek },
            ),
        )
    }

    /** פרשה על הפרק reader: stable parasha unit id plus its public title. */
    fun forParasha(unitId: Int, parashaName: String?, slug: String?): AnalyticsScreen {
        val validUnit = unitId in 1..PARASHA_UNIT_COUNT
        return create(
            contentName(if (validUnit) "ParashaAlHaperek/$unitId" else PARASHA_PAGE_TYPE, parashaName),
            PARASHA_PAGE_TYPE,
            if (validUnit) segmentPath(PARASHA_ROOT_PATH, slug, rawSlug = true) else null,
            params(
                "parasha_id" to unitId.takeIf { validUnit },
                "parasha_name" to parashaName.takeIf { validUnit },
            ),
        )
    }

    /** Special-day tiqqun reader: canonical shared slug plus its occasion name. */
    fun forTiqqunOccasion(slug: String?, occasionName: String?): AnalyticsScreen {
        val validSlug = !slug.isNullOrBlank()
        return create(
            contentName(if (validSlug) "TiqqunOccasion/$slug" else TIQQUN_OCCASION_PAGE_TYPE, occasionName),
            TIQQUN_OCCASION_PAGE_TYPE,
            if (validSlug) segmentPath(TIQQUN_ROOT_PATH, slug, rawSlug = true) else null,
            params(
                "occasion_slug" to slug.takeIf { validSlug },
                "occasion_name" to occasionName.takeIf { validSlug },
            ),
        )
    }

    /** מסורה על הפרק reader: stable masora unit id plus its heading. */
    fun forMasora(unitId: Int, unitName: String?): AnalyticsScreen {
        val validUnit = unitId > 0
        return create(
            contentName(if (validUnit) "Masora/$unitId" else MASORA_PAGE_TYPE, unitName),
            MASORA_PAGE_TYPE,
            if (validUnit) "$MASORA_ROOT_PATH/$unitId" else null,
            params(
                "masora_unit_id" to unitId.takeIf { validUnit },
                "masora_unit_name" to unitName.takeIf { validUnit },
            ),
        )
    }

    /** מועדים על הפרק reader: stable moed id plus its public occasion name. */
    fun forMoed(moedId: Int, moedName: String?, slug: String?): AnalyticsScreen {
        val validMoed = moedId > 0
        return create(
            contentName(if (validMoed) "Moed/$moedId" else MOED_PAGE_TYPE, moedName),
            MOED_PAGE_TYPE,
            if (validMoed) segmentPath(MOADIM_ROOT_PATH, slug, rawSlug = true) else null,
            params(
                "moed_id" to moedId.takeIf { validMoed },
                "moed_name" to moedName.takeIf { validMoed },
            ),
        )
    }

    /** Article detail: resolved public title, stable id and real perek context. */
    fun forArticle(
        articleId: Int,
        articleTitle: String?,
        perekId: Int?,
        perekSource: String?,
    ): AnalyticsScreen {
        val canonicalPerekPath = perekPath(perekId)
        val validArticle = articleId > 0
        return create(
            labelOrDefault(articleTitle, if (validArticle) "Article/$articleId" else ARTICLE_DETAIL_TYPE),
            ARTICLE_DETAIL_TYPE,
            if (validArticle && canonicalPerekPath != null) "$canonicalPerekPath/$articleId" else null,
            params(
                "article_id" to articleId.takeIf { validArticle },
                "article_title" to articleTitle,
                PEREK_ID_PARAM to perekId?.takeIf { canonicalPerekPath != null },
                PEREK_SOURCE_PARAM to perekSource.takeIf { canonicalPerekPath != null },
            ),
        )
    }

    /** Tanahpedia entry detail. Alias resolution supplies the canonical unique name. */
    fun forPediaEntry(uniqueName: String?, title: String?): AnalyticsScreen = create(
        labelOrDefault(title, TANAHPEDIA_ENTRY_TYPE),
        TANAHPEDIA_ENTRY_TYPE,
        segmentPath(PEDIA_ROOT_PATH, uniqueName),
    )

    /** Tanahpedia category listing keyed by the entity or subcategory key. */
    fun forPediaCategory(categoryKey: String?): AnalyticsScreen = create(
        "TanahpediaEntityTypePage",
        "TanahpediaEntityTypePage",
        segmentPath(PEDIA_ROOT_PATH, PEDIA_CATEGORY_SLUGS[categoryKey]),
    )

    /**
     * Articles catalogue/list descriptor. Only a standalone author scope has a
     * shared website path; every other list keeps its stable app family class.
     */
    fun forArticlesList(
        screenType: String,
        scope: ArticlesListScope,
        scopeId: Int,
        scopeLabel: String?,
    ): AnalyticsScreen {
        val scopeName = ARTICLE_SCOPE_NAMES.getValue(scope)
        val parameters = linkedMapOf<String, Any>("list_scope" to scopeName)
        ARTICLE_SCOPE_PARAMS[scope]?.let { scopeParameter ->
            if (scopeId > 0) {
                parameters[scopeParameter.idParam] = scopeId
                if (!scopeLabel.isNullOrBlank()) {
                    parameters[scopeParameter.labelParam] = clamp(scopeLabel)
                }
            }
        }
        val name = if (scope == ArticlesListScope.ALL || scopeId <= 0) {
            "Articles/$scopeName"
        } else {
            contentName("Articles/$scopeName/$scopeId", scopeLabel)
        }
        val path = if (screenType == "ArticlesPage" && scope == ArticlesListScope.AUTHOR && scopeId > 0) {
            segmentPath("/929/authors", authorSlug(scopeLabel))
        } else {
            null
        }
        return create(name, screenType, path, parameters)
    }

}

private data class ScopeParams(val idParam: String, val labelParam: String)

private val ARTICLE_SCOPE_NAMES = mapOf(
    ArticlesListScope.PEREK to "perek",
    ArticlesListScope.AUTHOR to "author",
    ArticlesListScope.PARASHA to "parasha",
    ArticlesListScope.MASORA to "masora",
    ArticlesListScope.MOED to "moed",
    ArticlesListScope.ALL to "all",
)

private val ARTICLE_SCOPE_PARAMS = mapOf(
    ArticlesListScope.PEREK to ScopeParams("perek_id", "perek_source"),
    ArticlesListScope.AUTHOR to ScopeParams("author_id", "author_name"),
    ArticlesListScope.PARASHA to ScopeParams("parasha_id", "parasha_name"),
    ArticlesListScope.MASORA to ScopeParams("masora_unit_id", "masora_unit_name"),
    ArticlesListScope.MOED to ScopeParams("moed_id", "moed_name"),
)

private val PEDIA_CATEGORY_SLUGS = mapOf(
    "PERSON" to "אישים",
    "PLACE" to "מקומות",
    "EVENT" to "אירועים",
    "WAR" to "מלחמות",
    "ANIMAL" to "בעלי-חיים",
    "OBJECT" to "חפצים",
    "TEMPLE_TOOL" to "כלי-מקדש",
    "PLANT" to "צמחים",
    "ASTRONOMICAL_OBJECT" to "גרמי-שמיים",
    "SAYING" to "אמרות",
    "SEFER" to "ספרים",
    "TANAH_SEFER" to "ספרי-תנך",
    "PROPHECY" to "נבואות",
    "NATION" to "עמים",
    "PROPHET" to "נביאים",
    "KING" to "מלכים",
    "TANAH_COMMENTATOR" to "מפרשי-התנך",
    "BEHEMA" to "בהמות",
    "CHAYA" to "חיות",
    "OF" to "עופות",
    "SHERETZ" to "שרצים",
    "TAHOR" to "טהורים",
    "TAMEH" to "טמאים",
)

internal const val PEREK_ID_PARAM = "perek_id"
internal const val PEREK_SOURCE_PARAM = "perek_source"
private const val PEREK_PAGE_TYPE = "PerekPage"
private const val PARASHA_PAGE_TYPE = "ParashaPage"
private const val TIQQUN_OCCASION_PAGE_TYPE = "TiqqunOccasionPage"
private const val MASORA_PAGE_TYPE = "MasoraPage"
private const val MOED_PAGE_TYPE = "MoedPage"
private const val ARTICLE_DETAIL_TYPE = "ArticleDetailPage"
private const val TANAHPEDIA_ENTRY_TYPE = "TanahpediaEntryPage"
private const val PARASHA_ROOT_PATH = "/%D7%A4%D7%A8%D7%A9%D7%94"
private const val TIQQUN_ROOT_PATH =
    "/%D7%AA%D7%99%D7%A7%D7%95%D7%9F-%D7%A7%D7%95%D7%A8%D7%90%D7%99%D7%9D"
private const val MASORA_ROOT_PATH = "/%D7%9E%D7%A1%D7%95%D7%A8%D7%94"
private const val MOADIM_ROOT_PATH = "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D"
internal const val PEDIA_ROOT_PATH = "/pedia"
internal const val LAST_CANONICAL_PEREK_ID = 929
private const val PARASHA_UNIT_COUNT = 54
/** Browser `encodeURIComponent`: uppercase UTF-8 hex with the JavaScript punctuation exceptions. */
internal fun encodeUriComponent(value: String): String {
    val encoded = StringBuilder(value.length)
    for (byte in value.toByteArray(Charsets.UTF_8)) {
        val code = byte.toInt() and BYTE_MASK
        if (AnalyticsDescriptorSupport.isUnreserved(code)) {
            encoded.append(code.toChar())
        } else {
            encoded.append('%').append(HEX_DIGITS[code ushr NIBBLE_BITS]).append(HEX_DIGITS[code and NIBBLE_MASK])
        }
    }
    return encoded.toString()
}

private const val HEX_DIGITS = "0123456789ABCDEF"
private const val BYTE_MASK = 0xff
private const val NIBBLE_BITS = 4
private const val NIBBLE_MASK = 0x0f
