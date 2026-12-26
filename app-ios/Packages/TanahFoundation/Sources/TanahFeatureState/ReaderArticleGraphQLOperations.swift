import TanahPlatform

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

    public struct ResponseData: Codable, Equatable, Sendable {
        public let articlesByPerekId: [ArticleSummary]
    }

    public struct ArticleSummary: Codable, Equatable, Sendable {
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

    public struct ResponseData: Codable, Equatable, Sendable {
        public let articleById: ArticleDetail?
    }

    public struct ArticleDetail: Codable, Equatable, Sendable {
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
