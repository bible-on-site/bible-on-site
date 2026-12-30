package com.tanah.daily929.dev.network

import kotlinx.serialization.KSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val STARTER_REVISION = "42"
private const val ARTICLE_ID = 594
private const val ARTICLE_REVISION = 3
private const val AUTHOR_ID = 7
private const val FIRST_PEREK_ID = 1
private const val FIRST_PASUK = 2
private const val WORD_COUNT = 361
private const val ESTIMATED_SECONDS = 99
private const val WORDS_PER_MINUTE = 220
private const val CALC_VERSION = 2
private const val SOURCE_HASH = "abc123"
private const val STARTER_REVISION_TIMEOUT_MILLIS = 2_000
private const val STARTER_FETCH_TIMEOUT_MILLIS = 5_000

/** Contract-document and response-model coverage for the first reader GraphQL operations. */
class ReaderGraphQLOperationsTest {
    /** Verifies every operation document against the current MAUI reader selections. */
    @Test
    fun `operation documents match the first reader contract selections`() {
        assertEquals(
            "query GetStarterRevision { starterRevision }",
            normalizedQuery(GetStarterRevisionOperation.QUERY),
        )

        val expectedGetStarter = """
            query GetStarter { starter { revision authors { id articlesCount details name }
            articles { id perekId authorId abstract name priority revision coverageVerified
            coveringSources { perekId pasuk } readingMetric { wordCount estimatedSeconds
            wordsPerMinute calcVersion sourceHash } } perekArticlesCounters
            articleHebrewDateOverrides { articleId hebrewMonth hebrewDay }
            perekIllustrations { id perekId sortOrder altText caption captionMarkdown description
            credit variants { role format width height s3Key bytes } } } }
        """
        assertEquals(
            normalizedQuery(expectedGetStarter),
            normalizedQuery(GetStarterOperation.QUERY),
        )

        val expectedArticlesByPerekId = """
            query ArticlesByPerekId(${'$'}perekId: Int!) { articlesByPerekId(perekId: ${'$'}perekId) {
            id perekId authorId abstract name priority readingMetric { wordCount estimatedSeconds
            wordsPerMinute calcVersion sourceHash } } }
        """
        assertEquals(
            normalizedQuery(expectedArticlesByPerekId),
            normalizedQuery(ArticlesByPerekIdOperation.QUERY),
        )

        val expectedArticleById = """
            query ArticleById(${'$'}id: Int!) { articleById(id: ${'$'}id) { id perekId authorId abstract
            articleContent name priority revision readingMetric { wordCount estimatedSeconds
            wordsPerMinute calcVersion sourceHash } progressUnits { key wordCount cumulativeWords } } }
        """
        assertEquals(
            normalizedQuery(expectedArticleById),
            normalizedQuery(ArticleByIdOperation.QUERY),
        )

        val expectedDedications = """
            query Dedications(${'$'}context: DedicationContextInput!) { dedications(context: ${'$'}context) {
            id subject purposes expiresAt scopes { kind perekIdLow perekIdHigh seferId helekId
            parashaId articleId entryId expiresAt } } }
        """
        assertEquals(
            normalizedQuery(expectedDedications),
            normalizedQuery(DedicationsOperation.QUERY),
        )
    }

    /** Verifies the revision probe and full startup fetch carry their distinct bounded budgets. */
    @Test
    fun `starter operations carry the bounded startup budgets`() {
        assertEquals(STARTER_REVISION_TIMEOUT_MILLIS, GetStarterRevisionOperation().timeoutMillis)
        assertEquals(STARTER_FETCH_TIMEOUT_MILLIS, GetStarterOperation().timeoutMillis)
    }

    /** Verifies starter decoding across authors, articles, counters, metrics, dates, and illustrations. */
    @Test
    fun `starter decoding covers the complete current snapshot shape`() {
        val json = """
            {"data":{"starter":{"revision":"42","authors":[{"id":1,"articlesCount":4,
            "details":"אב\"ד, רב העיר רמת גן","name":"הרב יעקב אריאל שליט\"א"}],
            "articles":[{"id":594,"perekId":1,"authorId":7,"abstract":null,
            "name":"התורה - סיפורה של ארץ ישראל","priority":0,"revision":3,"coverageVerified":true,
            "coveringSources":[{"perekId":1,"pasuk":2}],"readingMetric":{"wordCount":361,
            "estimatedSeconds":99,"wordsPerMinute":220,"calcVersion":2,"sourceHash":"abc123"}}],
            "perekArticlesCounters":[5,0,2],"articleHebrewDateOverrides":[{"articleId":594,
            "hebrewMonth":1,"hebrewDay":1}],"perekIllustrations":[{"id":11,"perekId":1,
            "sortOrder":2,"altText":"איור","caption":"כיתוב","captionMarkdown":"**כיתוב**",
            "description":"תיאור","credit":"קרדיט","variants":[{"role":"display","format":"webp",
            "width":1200,"height":800,"s3Key":"generated/perek-illustrations/1/display.webp",
            "bytes":12345}]}]}}}
        """

        val envelope = decodeEnvelope(json, GetStarterOperation.ResponseData.serializer())

        val starter = requireNotNull(envelope.data?.starter)
        assertEquals(STARTER_REVISION, starter.revision)
        assertEquals(listOf(5, 0, 2), starter.perekArticlesCounters)
        assertEquals(listOf(ARTICLE_ID), starter.articleHebrewDateOverrides.map { it.articleId })
        assertEquals(4, starter.authors.first().articlesCount)
        assertEquals("הרב יעקב אריאל שליט\"א", starter.authors.first().name)

        val article = starter.articles.first()
        assertEquals(ARTICLE_ID, article.id)
        assertEquals(AUTHOR_ID, article.authorId)
        assertEquals(ARTICLE_REVISION, article.revision)
        assertTrue(article.coverageVerified)
        assertEquals(FIRST_PASUK, article.coveringSources.first().pasuk)
        assertEquals(ESTIMATED_SECONDS, article.readingMetric?.estimatedSeconds)
        assertEquals(SOURCE_HASH, article.readingMetric?.sourceHash)

        val illustration = starter.perekIllustrations.first()
        assertEquals(FIRST_PEREK_ID, illustration.perekId)
        assertEquals("איור", illustration.altText)
        assertEquals("**כיתוב**", illustration.captionMarkdown)
        assertEquals("קרדיט", illustration.credit)
        val variant = illustration.variants.first()
        assertEquals("display", variant.role)
        assertEquals(1200, variant.width)
        assertEquals(800, variant.height)
        assertEquals(12345, variant.bytes)
    }

    /** Verifies article-header, article-detail, progress, and null-detail response decoding. */
    @Test
    fun `article operations decode list detail progress and null detail`() {
        val listJson = """
            {"data":{"articlesByPerekId":[{"id":1,"perekId":9,"authorId":2,
            "abstract":"<H1>ראש</H1>","name":"first article","priority":10,"readingMetric":null}]}}
        """
        val listEnvelope = decodeEnvelope(listJson, ArticlesByPerekIdOperation.ResponseData.serializer())
        assertEquals("<H1>ראש</H1>", listEnvelope.data?.articlesByPerekId?.first()?.abstract)

        val detailJson = """
            {"data":{"articleById":{"id":594,"perekId":1,"authorId":7,"abstract":"<h1>התורה</h1>",
            "articleContent":"<p>body</p>","name":"התורה","priority":0,"revision":3,
            "readingMetric":{"wordCount":361,"estimatedSeconds":99,"wordsPerMinute":220,
            "calcVersion":2,"sourceHash":"abc123"},"progressUnits":[{"key":"0","wordCount":12,
            "cumulativeWords":12}]}}}
        """
        val detailEnvelope = decodeEnvelope(detailJson, ArticleByIdOperation.ResponseData.serializer())
        val detail = requireNotNull(detailEnvelope.data?.articleById)
        assertEquals("<p>body</p>", detail.articleContent)
        assertEquals(12, detail.progressUnits.first().cumulativeWords)
        assertEquals(WORD_COUNT, detail.readingMetric?.wordCount)
        assertEquals(WORDS_PER_MINUTE, detail.readingMetric?.wordsPerMinute)
        assertEquals(CALC_VERSION, detail.readingMetric?.calcVersion)

        val missingEnvelope = decodeEnvelope(
            """{"data":{"articleById":null}}""",
            ArticleByIdOperation.ResponseData.serializer(),
        )
        assertNull(missingEnvelope.data?.articleById)
    }

    /** Verifies dedication decoding into typed scope kinds, identities, and expiry values. */
    @Test
    fun `dedications decode typed scopes and expirations`() {
        val json = """
            {"data":{"dedications":[{"id":42,"subject":"מרדכי בן זאב","purposes":["לע\"נ"],
            "expiresAt":"2030-06-15T12:34:56Z","scopes":[{"kind":"SEFER","seferId":24,
            "expiresAt":null},{"kind":"PEREK","perekIdLow":1,"perekIdHigh":3}]}]}}
        """

        val envelope = decodeEnvelope(json, DedicationsOperation.ResponseData.serializer())

        val dedication = requireNotNull(envelope.data?.dedications?.first())
        assertEquals("מרדכי בן זאב", dedication.subject)
        assertEquals(listOf("לע\"נ"), dedication.purposes)
        assertEquals("2030-06-15T12:34:56Z", dedication.expiresAt)
        assertEquals(DedicationScopeKind.SEFER, dedication.scopes.first().kind)
        assertEquals(24, dedication.scopes.first().seferId)
        assertNull(dedication.scopes.first().expiresAt)
        assertEquals(DedicationScopeKind.PEREK, dedication.scopes.last().kind)
        assertEquals(3, dedication.scopes.last().perekIdHigh)
    }

    /** Verifies additive server fields are ignored while required null fields still decode as null. */
    @Test
    fun `response decoding ignores additive fields without weakening required shapes`() {
        val revision = decodeEnvelope(
            """
            {"data":{"starterRevision":"42","futureStarterField":{"nested":true}},"futureEnvelopeField":1}
            """,
            GetStarterRevisionOperation.ResponseData.serializer(),
        )

        assertEquals(STARTER_REVISION, revision.data?.starterRevision)

        val metricJson = """
            {"data":{"articlesByPerekId":[{"id":1,"perekId":9,"authorId":2,"abstract":null,
            "name":"article","priority":10,"readingMetric":{"wordCount":null,"estimatedSeconds":null,
            "wordsPerMinute":220,"calcVersion":2,"sourceHash":"abc123","future":false},"future":true}]}}
        """
        val metric = decodeEnvelope(metricJson, ArticlesByPerekIdOperation.ResponseData.serializer())
        val readingMetric = requireNotNull(metric.data?.articlesByPerekId?.first()?.readingMetric)
        assertNull(readingMetric.wordCount)
        assertNull(readingMetric.estimatedSeconds)
        assertEquals(SOURCE_HASH, readingMetric.sourceHash)
    }
}

private fun normalizedQuery(query: String): String = query
    .split(Regex("\\s+"))
    .filter(String::isNotEmpty)
    .joinToString(" ")

private fun <ResponseData> decodeEnvelope(
    json: String,
    responseDataDeserializer: KSerializer<ResponseData>,
): GraphQLResponseEnvelope<ResponseData> = GraphQLJson.format.decodeFromString(
    GraphQLResponseEnvelope.serializer(responseDataDeserializer),
    json,
)
