import TanahPlatform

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

    public struct ResponseData: Codable, Equatable, Sendable {
        public let dedications: [Dedication]
    }

    public struct Dedication: Codable, Equatable, Sendable {
        public let id: Int
        public let subject: String
        public let purposes: [String]
        public let expiresAt: String?
        public let scopes: [DedicationScope]
    }

    public struct DedicationScope: Codable, Equatable, Sendable {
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
