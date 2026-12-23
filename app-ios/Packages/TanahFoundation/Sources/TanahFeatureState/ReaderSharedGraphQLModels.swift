import Foundation

public struct ReaderAuthor: Codable, Equatable, Sendable {
    public let id: Int
    public let articlesCount: Int
    public let details: String
    public let name: String
}

public struct ReaderReadingMetric: Codable, Equatable, Sendable {
    public let wordCount: Int?
    public let estimatedSeconds: Int?
    public let wordsPerMinute: Int
    public let calcVersion: Int
    public let sourceHash: String
}

public struct ReaderReadingProgressUnit: Codable, Equatable, Sendable {
    public let key: String
    public let wordCount: Int
    public let cumulativeWords: Int
}

public struct ReaderArticleCoveringSource: Codable, Equatable, Sendable {
    public let perekId: Int
    public let pasuk: Int
}
