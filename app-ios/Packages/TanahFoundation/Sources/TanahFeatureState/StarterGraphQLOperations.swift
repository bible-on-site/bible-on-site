import TanahPlatform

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

    public struct ResponseData: Codable, Equatable, Sendable {
        public let starterRevision: String?
    }
}

private enum StarterSnapshotCodingKeys: String, CodingKey {
    case revision
    case authors
    case articles
    case perekArticlesCounters
    case articleHebrewDateOverrides
    case perekIllustrations
}

/// Startup snapshot consumed by the first reader milestone: authors, article
/// headers, counters, recurring Hebrew-date assignments, illustrations, and
/// reading metrics. The same response shape is the durable offline cache.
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

    public struct ResponseData: Codable, Equatable, Sendable {
        public let starter: StarterSnapshot
    }

    /// The illustration field itself is generation-significant: absent or null
    /// marks a legacy snapshot, while an empty array is a current snapshot with
    /// no active illustrations. Revision probes may skip the payload only for
    /// the current generation.
    public struct StarterSnapshot: Codable, Equatable, Sendable {
        public let revision: String?
        public let authors: [ReaderAuthor]
        public let articles: [StarterArticle]
        public let perekArticlesCounters: [Int]
        public let articleHebrewDateOverrides: [ArticleHebrewDateOverride]
        public let perekIllustrations: [PerekIllustration]
        public let perekIllustrationsSnapshotPresent: Bool

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: StarterSnapshotCodingKeys.self)
            revision = try container.decodeIfPresent(String.self, forKey: .revision)
            authors = try container.decode([ReaderAuthor].self, forKey: .authors)
            articles = try container.decode([StarterArticle].self, forKey: .articles)
            perekArticlesCounters = try container.decode([Int].self, forKey: .perekArticlesCounters)
            articleHebrewDateOverrides =
                try container.decodeIfPresent(
                    [ArticleHebrewDateOverride].self,
                    forKey: .articleHebrewDateOverrides
                ) ?? []
            if let illustrations = try container.decodeIfPresent(
                [PerekIllustration].self,
                forKey: .perekIllustrations
            ) {
                perekIllustrations = illustrations
                perekIllustrationsSnapshotPresent = true
            } else {
                perekIllustrations = []
                perekIllustrationsSnapshotPresent = false
            }
        }

        public func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: StarterSnapshotCodingKeys.self)
            try container.encodeIfPresent(revision, forKey: .revision)
            try container.encode(authors, forKey: .authors)
            try container.encode(articles, forKey: .articles)
            try container.encode(perekArticlesCounters, forKey: .perekArticlesCounters)
            try container.encode(articleHebrewDateOverrides, forKey: .articleHebrewDateOverrides)
            if perekIllustrationsSnapshotPresent {
                try container.encode(perekIllustrations, forKey: .perekIllustrations)
            }
        }
    }

    public struct StarterArticle: Codable, Equatable, Sendable {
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

    public struct ArticleHebrewDateOverride: Codable, Equatable, Sendable {
        public let articleId: Int
        public let hebrewMonth: Int
        public let hebrewDay: Int
    }

    public struct PerekIllustration: Codable, Equatable, Sendable {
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

    public struct PerekIllustrationVariant: Codable, Equatable, Sendable {
        public let role: String
        public let format: String
        public let width: Int
        public let height: Int
        public let s3Key: String
        public let bytes: Int?
    }
}
