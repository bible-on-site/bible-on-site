import Foundation
import TanahPlatform

/// Binary cache persistence edge shared by startup snapshots. Implementations
/// are responsible for atomic publication.
public protocol JSONSnapshotCacheStoring: Sendable {
    func read() async throws -> Data?
    func write(_ data: Data) async throws
}

/// Same-directory temp-file-plus-rename cache file publication. Reads decode
/// only complete published bytes; a failed write never exposes a partial file.
public struct FileJSONSnapshotCacheStore: JSONSnapshotCacheStoring {
    private let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public func read() async throws -> Data? {
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return nil
        }
        return try Data(contentsOf: fileURL)
    }

    public func write(_ data: Data) async throws {
        try AtomicFileReplacement.write(data, to: fileURL)
    }
}
