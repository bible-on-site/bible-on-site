public enum ContentDatabaseUnavailableReason: Equatable, Sendable {
    case packagedSourceUnavailable
    case unreadableDatabase
    case schemaMismatch
    case contentFingerprintMismatch
}
