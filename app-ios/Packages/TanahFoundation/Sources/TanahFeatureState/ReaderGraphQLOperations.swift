import Foundation
import TanahPlatform

public struct ReaderAuthor: Decodable, Equatable, Sendable {
    public let id: Int
    public let articlesCount: Int
    public let details: String
    public let name: String
}

public struct ReaderReadingMetric: Decodable, Equatable, Sendable {
    public let wordCount: Int?
    public let estimatedSeconds: Int?
    public let wordsPerMinute: Int
    public let calcVersion: Int
    public let sourceHash: String
}

public struct ReaderReadingProgressUnit: Decodable, Equatable, Sendable {
    public let key: String
    public let wordCount: Int
    public let cumulativeWords: Int
}

public struct ReaderArticleCoveringSource: Decodable, Equatable, Sendable {
    public let perekId: Int
    public let pasuk: Int
}

/// Cheap durable-revision probe used before downloading a replacement starter snapshot.
public struct GetStarterRevisionOperation: GraphQLOperation {
    public typealias Variables = GraphQLNoVariables

    public static let operationName = "GetStarterRevision"
    public static let query = """
        query GetStarterRevision {
            starterRevision
        }
        """

    public let variables = GraphQLNoVariables()

    public init() {}

    public struct ResponseData: Decodable, Equatable, Sendable {
        public let starterRevision: String?
    }
}

/// Startup snapshot consumed by the first reader milestone: authors, article
/// headers, counters, recurring Hebrew-date assignments, illustrations, and
/// reading metrics.
public struct GetStarterOperation: GraphQLOperation {
    public typealias Variables = GraphQLNoVariables

    public static let operationName = "GetStarter"
    public static let query = """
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
        """

    public let variables = GraphQLNoVariables()

    public init() {}

    public struct ResponseData: Decodable, Equatable, Sendable {
        public let starter: StarterSnapshot
    }

    public struct StarterSnapshot: Decodable, Equatable, Sendable {
        public let revision: String?
        public let authors: [ReaderAuthor]
        public let articles: [StarterArticle]
        public let perekArticlesCounters: [Int]
        public let articleHebrewDateOverrides: [ArticleHebrewDateOverride]
        public let perekIllustrations: [PerekIllustration]
    }

    public struct StarterArticle: Decodable, Equatable, Sendable {
        public let id: Int
        public let perekId: Int
        public let authorId: Int
        public let abstract: String?
        public let name: String
        public let priority: Int
        public let revision: Int?
        public let coverageVerified: Bool
        public let coveringSources: [ReaderArticleCoveringSource]
        public let readingMetric: ReaderReadingMetric?
    }

    public struct ArticleHebrewDateOverride: Decodable, Equatable, Sendable {
        public let articleId: Int
        public let hebrewMonth: Int
        public let hebrewDay: Int
    }

    public struct PerekIllustration: Decodable, Equatable, Sendable {
        public let id: Int
        public let perekId: Int
        public let sortOrder: Int
        public let altText: String
        public let caption: String
        public let captionMarkdown: String?
        public let description: String?
        public let credit: String?
        public let variants: [PerekIllustrationVariant]
    }

    public struct PerekIllustrationVariant: Decodable, Equatable, Sendable {
        public let role: String
        public let format: String
        public let width: Int
        public let height: Int
        public let s3Key: String
        public let bytes: Int?
    }
}

/// Server-fresh article headers for one perek. Ordinary swiping reads the
/// starter snapshot; this operation is the targeted freshness path.
public struct ArticlesByPerekIdOperation: GraphQLOperation {
    public typealias Variables = PerekVariables

    public static let operationName = "ArticlesByPerekId"
    public static let query = """
        query ArticlesByPerekId($perekId: Int!) {
            articlesByPerekId(perekId: $perekId) {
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
        """

    public let variables: PerekVariables

    public init(perekId: Int) {
        variables = PerekVariables(perekId: perekId)
    }

    public struct PerekVariables: Encodable, Equatable, Sendable {
        public let perekId: Int
    }

    public struct ResponseData: Decodable, Equatable, Sendable {
        public let articlesByPerekId: [ArticleSummary]
    }

    public struct ArticleSummary: Decodable, Equatable, Sendable {
        public let id: Int
        public let perekId: Int
        public let authorId: Int
        public let abstract: String?
        public let name: String
        public let priority: Int
        public let readingMetric: ReaderReadingMetric?
    }
}

/// Full article body and progress units for the reader's article surface.
public struct ArticleByIdOperation: GraphQLOperation {
    public typealias Variables = ArticleVariables

    public static let operationName = "ArticleById"
    public static let query = """
        query ArticleById($id: Int!) {
            articleById(id: $id) {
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
        """

    public let variables: ArticleVariables

    public init(id: Int) {
        variables = ArticleVariables(id: id)
    }

    public struct ArticleVariables: Encodable, Equatable, Sendable {
        public let id: Int
    }

    public struct ResponseData: Decodable, Equatable, Sendable {
        public let articleById: ArticleDetail?
    }

    public struct ArticleDetail: Decodable, Equatable, Sendable {
        public let id: Int
        public let perekId: Int
        public let authorId: Int
        public let abstract: String?
        public let articleContent: String?
        public let name: String
        public let priority: Int
        public let revision: Int?
        public let readingMetric: ReaderReadingMetric?
        public let progressUnits: [ReaderReadingProgressUnit]
    }
}

public enum DedicationScopeKind: String, Codable, Equatable, Sendable {
    case perek = "PEREK"
    case sefer = "SEFER"
    case helek = "HELEK"
    case parasha = "PARASHA"
    case article = "ARTICLE"
    case tanahpediaEntry = "TANAHPEDIA_ENTRY"
    case masora = "MASORA"
}

/// Reading-context input for `dedications(context:)`. Omitted identities are
/// absent from the encoded input rather than explicit null values.
public struct DedicationContextInput: Encodable, Equatable, Sendable {
    public let perekIds: [Int]?
    public let seferIds: [Int]?
    public let helekIds: [Int]?
    public let parashaIds: [Int]?
    public let entryIds: [String]?
    public let articleIds: [Int]?
    public let masora: Bool?

    public init(
        perekIds: [Int]? = nil,
        seferIds: [Int]? = nil,
        helekIds: [Int]? = nil,
        parashaIds: [Int]? = nil,
        entryIds: [String]? = nil,
        articleIds: [Int]? = nil,
        masora: Bool? = nil
    ) {
        self.perekIds = perekIds
        self.seferIds = seferIds
        self.helekIds = helekIds
        self.parashaIds = parashaIds
        self.entryIds = entryIds
        self.articleIds = articleIds
        self.masora = masora
    }
}

/// Active dedications applicable to a reading surface, resolved server-side
/// through direct scopes plus perek → sefer → helek ancestors.
public struct DedicationsOperation: GraphQLOperation {
    public typealias Variables = DedicationVariables

    public static let operationName = "Dedications"
    public static let query = """
        query Dedications($context: DedicationContextInput!) {
            dedications(context: $context) {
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
        """

    public let variables: DedicationVariables

    public init(context: DedicationContextInput) {
        variables = DedicationVariables(context: context)
    }

    public struct DedicationVariables: Encodable, Equatable, Sendable {
        public let context: DedicationContextInput
    }

    public struct ResponseData: Decodable, Equatable, Sendable {
        public let dedications: [Dedication]
    }

    public struct Dedication: Decodable, Equatable, Sendable {
        public let id: Int
        public let subject: String
        public let purposes: [String]
        public let expiresAt: String?
        public let scopes: [DedicationScope]
    }

    public struct DedicationScope: Decodable, Equatable, Sendable {
        public let kind: DedicationScopeKind
        public let perekIdLow: Int?
        public let perekIdHigh: Int?
        public let seferId: Int?
        public let helekId: Int?
        public let parashaId: Int?
        public let articleId: Int?
        public let entryId: String?
        public let expiresAt: String?
    }
}
