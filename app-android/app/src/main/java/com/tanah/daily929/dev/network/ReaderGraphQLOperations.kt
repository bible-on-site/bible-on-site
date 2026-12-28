package com.tanah.daily929.dev.network

import kotlinx.serialization.Serializable

/** Bounded end-to-end budget of the cheap durable starter-revision probe. */
private const val STARTER_REVISION_TIMEOUT_MILLIS = 2_000

/** Bounded end-to-end budget of the complete starter snapshot fetch. */
private const val STARTER_FETCH_TIMEOUT_MILLIS = 5_000

/** Author summary consumed by the first reader milestone. */
@Serializable
data class ReaderAuthor(
    /** Canonical author id. */
    val id: Int,
    /** Number of articles written by the author. */
    val articlesCount: Int,
    /** Author display details. */
    val details: String,
    /** Author display name. */
    val name: String,
)

/** Shared persisted reading metrics for one reader content item. */
@Serializable
data class ReaderReadingMetric(
    /** Words counted over the complete content; null means unknown rather than empty. */
    val wordCount: Int?,
    /** Estimated silent-reading seconds; null when the word count is unknown. */
    val estimatedSeconds: Int?,
    /** Baseline Hebrew silent-reading rate. */
    val wordsPerMinute: Int,
    /** Counting-policy version that produced the metric. */
    val calcVersion: Int,
    /** Source-content hash used for staleness detection. */
    val sourceHash: String,
)

/** Ordered reading-position unit for word-weighted article progress. */
@Serializable
data class ReaderReadingProgressUnit(
    /** Zero-based readable-block index for article bodies. */
    val key: String,
    /** Words in this unit. */
    val wordCount: Int,
    /** Words up to and including this unit. */
    val cumulativeWords: Int,
)

/** One canonical perek/pasuk coordinate covered by an article. */
@Serializable
data class ReaderArticleCoveringSource(
    /** Canonical perek id (1-929). */
    val perekId: Int,
    /** 1-based pasuk within the perek. */
    val pasuk: Int,
)

/** Cheap durable-revision probe used before downloading a replacement starter snapshot. */
class GetStarterRevisionOperation : GraphQLOperation<GraphQLNoVariables, GetStarterRevisionOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val timeoutMillis: Int = STARTER_REVISION_TIMEOUT_MILLIS
    override val variables = GraphQLNoVariables()
    override val variablesSerializer = GraphQLNoVariables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Response data for the durable starter-revision probe. */
    @Serializable
    data class ResponseData(
        /** Durable input revision, or null before the revision migration/consistent snapshot exists. */
        val starterRevision: String?,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "GetStarterRevision"

        /** GraphQL document mirroring the MAUI starter-revision selection. */
        val QUERY = """
            query GetStarterRevision {
                starterRevision
            }
        """.trimIndent()
    }
}

/**
 * Startup snapshot consumed by the first reader milestone: authors, article
 * headers, counters, recurring Hebrew-date assignments, illustrations, and
 * reading metrics.
 */
class GetStarterOperation : GraphQLOperation<GraphQLNoVariables, GetStarterOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val timeoutMillis: Int = STARTER_FETCH_TIMEOUT_MILLIS
    override val variables = GraphQLNoVariables()
    override val variablesSerializer = GraphQLNoVariables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Response data containing the startup snapshot. */
    @Serializable
    data class ResponseData(
        /** Startup snapshot payload. */
        val starter: StarterSnapshot,
    )

    /** Startup snapshot payload shared by reader surfaces. */
    @Serializable
    data class StarterSnapshot(
        /** Durable input revision, or null when no consistent revision is available. */
        val revision: String?,
        /** Every author summary. */
        val authors: List<ReaderAuthor>,
        /** Every article header. */
        val articles: List<StarterArticle>,
        /** Per-perek article counters indexed by perek id minus one. */
        val perekArticlesCounters: List<Int>,
        /** Recurring Hebrew-date article assignments. */
        val articleHebrewDateOverrides: List<ArticleHebrewDateOverride>,
        /** Active editorial perek illustrations. */
        val perekIllustrations: List<PerekIllustration>,
    )

    /** Article header carried in the startup snapshot. */
    @Serializable
    data class StarterArticle(
        /** Canonical article id. */
        val id: Int,
        /** Primary canonical perek id. */
        val perekId: Int,
        /** Canonical author id. */
        val authorId: Int,
        /** Optional HTML abstract. */
        val abstract: String?,
        /** Article display name. */
        val name: String,
        /** Editorial priority. */
        val priority: Int,
        /** Article-row revision, or null before the additive schema is available. */
        val revision: Int? = null,
        /** Whether covering sources are verified pasuk-level coverage. */
        val coverageVerified: Boolean = false,
        /** Canonical coordinates covered by the article. */
        val coveringSources: List<ReaderArticleCoveringSource> = emptyList(),
        /** Optional persisted reading metrics. */
        val readingMetric: ReaderReadingMetric? = null,
    )

    /** One recurring Hebrew month/day article assignment. */
    @Serializable
    data class ArticleHebrewDateOverride(
        /** Assigned canonical article id. */
        val articleId: Int,
        /** Uniform Hebrew month numbering (13/14 are Adar I/II). */
        val hebrewMonth: Int,
        /** Hebrew day of month. */
        val hebrewDay: Int,
    )

    /** One editorial illustration attached to a canonical perek. */
    @Serializable
    data class PerekIllustration(
        /** Canonical illustration id. */
        val id: Int,
        /** Canonical perek id. */
        val perekId: Int,
        /** Editorial ordering within the perek. */
        val sortOrder: Int,
        /** Accessibility alternative text. */
        val altText: String,
        /** Plain caption text. */
        val caption: String,
        /** Optional Markdown caption source. */
        val captionMarkdown: String?,
        /** Optional long description. */
        val description: String?,
        /** Optional image credit. */
        val credit: String?,
        /** Immutable asset variants keyed by object storage keys. */
        val variants: List<PerekIllustrationVariant>,
    )

    /** One immutable object-storage variant of an editorial perek illustration. */
    @Serializable
    data class PerekIllustrationVariant(
        /** Variant role such as display or thumbnail. */
        val role: String,
        /** Image format token. */
        val format: String,
        /** Pixel width. */
        val width: Int,
        /** Pixel height. */
        val height: Int,
        /** Environment-neutral object key. */
        val s3Key: String,
        /** Optional byte size. */
        val bytes: Int?,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "GetStarter"

        /** GraphQL document mirroring the current MAUI starter selection. */
        val QUERY = """
            query GetStarter {
                starter {
                    revision
                    authors {
                        id
                        articlesCount
                        details
                        name
                    }
                    articles {
                        id
                        perekId
                        authorId
                        abstract
                        name
                        priority
                        revision
                        coverageVerified
                        coveringSources {
                            perekId
                            pasuk
                        }
                        readingMetric {
                            wordCount
                            estimatedSeconds
                            wordsPerMinute
                            calcVersion
                            sourceHash
                        }
                    }
                    perekArticlesCounters
                    articleHebrewDateOverrides {
                        articleId
                        hebrewMonth
                        hebrewDay
                    }
                    perekIllustrations {
                        id
                        perekId
                        sortOrder
                        altText
                        caption
                        captionMarkdown
                        description
                        credit
                        variants {
                            role
                            format
                            width
                            height
                            s3Key
                            bytes
                        }
                    }
                }
            }
        """.trimIndent()
    }
}

/**
 * Server-fresh article headers for one perek. Ordinary swiping reads the
 * starter snapshot; this operation is the targeted freshness path.
 */
class ArticlesByPerekIdOperation(
    perekId: Int,
) : GraphQLOperation<ArticlesByPerekIdOperation.PerekVariables, ArticlesByPerekIdOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val variables = PerekVariables(perekId)
    override val variablesSerializer = PerekVariables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Variables for one perek-scoped article-header query. */
    @Serializable
    data class PerekVariables(
        /** Canonical perek id. */
        val perekId: Int,
    )

    /** Response data containing perek-scoped article headers. */
    @Serializable
    data class ResponseData(
        /** Article headers in server order. */
        val articlesByPerekId: List<ArticleSummary>,
    )

    /** Server-fresh article header. */
    @Serializable
    data class ArticleSummary(
        /** Canonical article id. */
        val id: Int,
        /** Primary canonical perek id. */
        val perekId: Int,
        /** Canonical author id. */
        val authorId: Int,
        /** Optional HTML abstract. */
        val abstract: String?,
        /** Article display name. */
        val name: String,
        /** Editorial priority. */
        val priority: Int,
        /** Optional persisted reading metrics. */
        val readingMetric: ReaderReadingMetric?,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "ArticlesByPerekId"

        /** GraphQL document mirroring the current MAUI perek-article selection. */
        val QUERY = """
            query ArticlesByPerekId(${'$'}perekId: Int!) {
                articlesByPerekId(perekId: ${'$'}perekId) {
                    id
                    perekId
                    authorId
                    abstract
                    name
                    priority
                    readingMetric {
                        wordCount
                        estimatedSeconds
                        wordsPerMinute
                        calcVersion
                        sourceHash
                    }
                }
            }
        """.trimIndent()
    }
}

/** Full article body and progress units for the reader's article surface. */
class ArticleByIdOperation(
    id: Int,
    includeRevision: Boolean = true,
) : GraphQLOperation<ArticleByIdOperation.ArticleVariables, ArticleByIdOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = if (includeRevision) QUERY else QUERY.lineSequence()
        .filterNot { it.trim() == "revision" }
        .joinToString("\n")
    override val variables = ArticleVariables(id)
    override val variablesSerializer = ArticleVariables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Variables for one article-detail query. */
    @Serializable
    data class ArticleVariables(
        /** Canonical article id. */
        val id: Int,
    )

    /** Response data containing one nullable article detail. */
    @Serializable
    data class ResponseData(
        /** Article detail, or null when the id does not exist. */
        val articleById: ArticleDetail?,
    )

    /** Full article detail. */
    @Serializable
    data class ArticleDetail(
        /** Canonical article id. */
        val id: Int,
        /** Primary canonical perek id. */
        val perekId: Int,
        /** Canonical author id. */
        val authorId: Int,
        /** Optional HTML abstract. */
        val abstract: String?,
        /** Optional full HTML article content. */
        val articleContent: String?,
        /** Article display name. */
        val name: String,
        /** Editorial priority. */
        val priority: Int,
        /** Article-row revision, or null before the additive schema is available. */
        val revision: Int? = null,
        /** Optional persisted reading metrics. */
        val readingMetric: ReaderReadingMetric?,
        /** Ordered readable-block progress units. */
        val progressUnits: List<ReaderReadingProgressUnit>,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "ArticleById"

        /** GraphQL document mirroring the current MAUI article-detail selection. */
        val QUERY = """
            query ArticleById(${'$'}id: Int!) {
                articleById(id: ${'$'}id) {
                    id
                    perekId
                    authorId
                    abstract
                    articleContent
                    name
                    priority
                    revision
                    readingMetric {
                        wordCount
                        estimatedSeconds
                        wordsPerMinute
                        calcVersion
                        sourceHash
                    }
                    progressUnits {
                        key
                        wordCount
                        cumulativeWords
                    }
                }
            }
        """.trimIndent()
    }
}

/** Target kind of a dedication assignment in the shared API contract. */
@Serializable
enum class DedicationScopeKind {
    /** Inclusive canonical perek-id range. */
    PEREK,

    /** Whole canonical sefer. */
    SEFER,

    /** Whole canonical helek. */
    HELEK,

    /** Weekly parasha unit. */
    PARASHA,

    /** One article. */
    ARTICLE,

    /** One Tanahpedia entry. */
    TANAHPEDIA_ENTRY,

    /** The whole מסורה על הפרק feature. */
    MASORA,
}

/**
 * Reading-context input for `dedications(context:)`. Omitted identities are
 * absent from the encoded input rather than explicit null values.
 */
@Serializable
data class DedicationContextInput(
    /** Canonical perek ids in the reading context. */
    val perekIds: List<Int>? = null,
    /** Canonical sefer ids in the reading context. */
    val seferIds: List<Int>? = null,
    /** Canonical helek ids in the reading context. */
    val helekIds: List<Int>? = null,
    /** Weekly parasha unit ids in the reading context. */
    val parashaIds: List<Int>? = null,
    /** Canonical Tanahpedia entry ids in the reading context. */
    val entryIds: List<String>? = null,
    /** Article ids in the reading context. */
    val articleIds: List<Int>? = null,
    /** True when the context is a מסורה על הפרק reading unit. */
    val masora: Boolean? = null,
)

/**
 * Active dedications applicable to a reading surface, resolved server-side
 * through direct scopes plus perek → sefer → helek ancestors.
 */
class DedicationsOperation(
    context: DedicationContextInput,
) : GraphQLOperation<DedicationsOperation.DedicationVariables, DedicationsOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val variables = DedicationVariables(context)
    override val variablesSerializer = DedicationVariables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Variables for the dedication query. */
    @Serializable
    data class DedicationVariables(
        /** Reading-context input. */
        val context: DedicationContextInput,
    )

    /** Response data containing active dedications. */
    @Serializable
    data class ResponseData(
        /** Active dedications in server order. */
        val dedications: List<Dedication>,
    )

    /** One active dedication. */
    @Serializable
    data class Dedication(
        /** Canonical dedication id. */
        val id: Int,
        /** Honoured subject. */
        val subject: String,
        /** Purpose descriptions. */
        val purposes: List<String>,
        /** Whole-dedication UTC expiry, or null when ongoing. */
        val expiresAt: String?,
        /** Assignments that matched the reading context. */
        val scopes: List<DedicationScope>,
    )

    /** One matched dedication assignment. */
    @Serializable
    data class DedicationScope(
        /** Target kind. */
        val kind: DedicationScopeKind,
        /** Inclusive low canonical perek id for perek ranges. */
        val perekIdLow: Int?,
        /** Inclusive high canonical perek id for perek ranges. */
        val perekIdHigh: Int?,
        /** Canonical sefer id for sefer scopes. */
        val seferId: Int?,
        /** Canonical helek id for helek scopes. */
        val helekId: Int?,
        /** Weekly parasha unit id for parasha scopes. */
        val parashaId: Int?,
        /** Article id for article scopes. */
        val articleId: Int?,
        /** Tanahpedia entry id for entry scopes. */
        val entryId: String?,
        /** Assignment-level UTC expiry, or null when ongoing. */
        val expiresAt: String?,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "Dedications"

        /** GraphQL document mirroring the current MAUI dedication selection. */
        val QUERY = """
            query Dedications(${'$'}context: DedicationContextInput!) {
                dedications(context: ${'$'}context) {
                    id
                    subject
                    purposes
                    expiresAt
                    scopes {
                        kind
                        perekIdLow
                        perekIdHigh
                        seferId
                        helekId
                        parashaId
                        articleId
                        entryId
                        expiresAt
                    }
                }
            }
        """.trimIndent()
    }
}
