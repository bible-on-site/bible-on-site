import TanahCore

public enum PerekCatalogServiceError: Error, Equatable, Sendable {
    case contentUnavailable(ContentDatabaseUnavailableReason)
    case catalogMissing
    case malformedPasukContent
}
