import TanahPlatform

private let moedGraphQLFields = """
    id
    slug
    name
    summary
    hebrewMonth
    dateLabel
    annualOrder
    published
    sections {
        id
        label
        position
        ranges {
            id
            position
            perekIdStart
            pasukStart
            perekIdEnd
            pasukEnd
        }
    }
    explicitArticleIds
    articles { id }
    """

/// Full published-moadim catalogue read. The server resolves the article union
/// once so cached catalogue data keeps list and detail surfaces useful offline.
public struct GetMoadimOperation: GraphQLOperation {
    public typealias Variables = GraphQLNoVariables

    public static let operationName = "GetMoadim"
    public static let query = """
        query GetMoadim {
            moadim {
        \(moedGraphQLFields)
            }
        }
        """

    public let variables = GraphQLNoVariables()

    public init() {}

    public struct ResponseData: Codable, Equatable, Sendable {
        public let moadim: [MoedData]
    }
}

/// Detail read for a moed slug missed by the cached catalogue generation.
public struct GetMoedOperation: GraphQLOperation {
    public typealias Variables = SlugVariables

    public static let operationName = "GetMoed"
    public static let query = """
        query GetMoed($slug: String!) {
            moed(slug: $slug) {
        \(moedGraphQLFields)
            }
        }
        """

    public let variables: SlugVariables

    public init(slug: String) {
        variables = SlugVariables(slug: slug)
    }

    public struct SlugVariables: Encodable, Equatable, Sendable {
        public let slug: String
    }

    public struct ResponseData: Codable, Equatable, Sendable {
        public let moed: MoedData?
    }
}

/// Wire/cache representation of one moed. `articles` is already deduplicated
/// in server union order; explicit ids ride along for forward compatibility.
public struct MoedData: Codable, Equatable, Sendable {
    public let id: Int
    public let slug: String
    public let name: String
    public let summary: String?
    public let hebrewMonth: String?
    public let dateLabel: String?
    public let annualOrder: Int
    public let published: Bool
    public let sections: [MoedSectionData]?
    public let explicitArticleIds: [Int]?
    public let articles: [MoedArticleReference]?
}

public struct MoedSectionData: Codable, Equatable, Sendable {
    public let id: Int
    public let label: String
    public let position: Int
    public let ranges: [MoedRangeData]?
}

public struct MoedRangeData: Codable, Equatable, Sendable {
    public let id: Int
    public let position: Int
    public let perekIdStart: Int
    public let pasukStart: Int
    public let perekIdEnd: Int
    public let pasukEnd: Int
}

public struct MoedArticleReference: Codable, Equatable, Sendable {
    public let id: Int
}
