import Foundation

public struct PackagedContentVersion: Equatable, Sendable {
    public let version: String
    public let build: String

    public init(version: String, build: String) {
        self.version = version
        self.build = build
    }

    public var sourceIdentifier: String {
        "\(version)+\(build)"
    }
}

public protocol PackagedResourceLocating: Sendable {
    func resourceURL(fileName: String) -> URL?
}

/// Runtime resource edge for databases copied into the application bundle.
public struct BundlePackagedResourceLocator: PackagedResourceLocating {
    private let bundle: Bundle

    public init(bundle: Bundle = .main) {
        self.bundle = bundle
    }

    public func resourceURL(fileName: String) -> URL? {
        let resourceName = (fileName as NSString).deletingPathExtension
        let pathExtension = (fileName as NSString).pathExtension
        return bundle.url(
            forResource: resourceName,
            withExtension: pathExtension.isEmpty ? nil : pathExtension
        )
    }
}

public struct FileSystemPackagedResourceLocator: PackagedResourceLocating {
    private let rootURL: URL

    public init(rootURL: URL) {
        self.rootURL = rootURL
    }

    public func resourceURL(fileName: String) -> URL? {
        let url = rootURL.appendingPathComponent(fileName, isDirectory: false)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}

public enum PackagedDatabaseAdoptionError: Error, Equatable, Sendable {
    case invalidFileName(String)
    case missingPackagedDatabase(fileName: String)
}

/// Refresh policy shared with the MAUI data contract: a version marker is the
/// cheap fast path, SHA-256 content equality decides whether an older copy is
/// adopted, changed bytes publish through same-directory atomic replacement,
/// and an existing offline copy is retained when this installation lacks or
/// cannot read the packaged database. The opened database path is always in
/// application data; feature code never reads the packaged asset in place.
private struct PackagedSQLiteDatabaseAdopter: Sendable {
    private static let markerSuffix = ".srcver"
    private static let dotNetEpochSeconds: TimeInterval = 62_135_596_800

    private let fileName: String
    private let applicationDataDirectory: URL
    private let resourceLocator: any PackagedResourceLocating
    private let sourceVersion: PackagedContentVersion?
    private let packagedContentValidator: (@Sendable (URL) async throws -> Void)?

    init(
        fileName: String,
        applicationDataDirectory: URL,
        resourceLocator: any PackagedResourceLocating,
        sourceVersion: PackagedContentVersion?,
        packagedContentValidator: (@Sendable (URL) async throws -> Void)? = nil
    ) throws {
        guard BundledContentDatabaseContract.isValidFileName(fileName) else {
            throw PackagedDatabaseAdoptionError.invalidFileName(fileName)
        }
        self.fileName = fileName
        self.applicationDataDirectory = applicationDataDirectory
        self.resourceLocator = resourceLocator
        self.sourceVersion = sourceVersion
        self.packagedContentValidator = packagedContentValidator
    }

    var destinationURL: URL {
        applicationDataDirectory.appendingPathComponent(fileName, isDirectory: false)
    }

    func refresh() async throws -> URL {
        let destination = destinationURL
        let marker = URL(fileURLWithPath: destination.path + Self.markerSuffix)

        if let sourceVersion,
            copyMatchesMarker(
                destination: destination,
                marker: marker,
                sourceIdentifier: sourceVersion.sourceIdentifier
            )
        {
            return destination
        }

        guard let packagedURL = resourceLocator.resourceURL(fileName: fileName) else {
            if FileManager.default.fileExists(atPath: destination.path) {
                return destination
            }
            throw PackagedDatabaseAdoptionError.missingPackagedDatabase(fileName: fileName)
        }

        let copyExists = FileManager.default.fileExists(atPath: destination.path)
        let packagedFingerprint: String
        do {
            packagedFingerprint = try sha256Hex(contentsOf: packagedURL)
        } catch {
            if copyExists {
                return destination
            }
            throw error
        }
        if copyExists,
            try sha256Hex(contentsOf: destination) == packagedFingerprint
        {
            writeMarker(marker: marker, destination: destination, sourceVersion: sourceVersion)
            return destination
        }

        if let packagedContentValidator {
            do {
                try await packagedContentValidator(packagedURL)
            } catch {
                if copyExists {
                    return destination
                }
                throw error
            }
        }

        try AtomicFileReplacement.copyItem(
            at: packagedURL,
            to: destination,
            expectedSha256Hex: packagedFingerprint
        )
        writeMarker(marker: marker, destination: destination, sourceVersion: sourceVersion)
        return destination
    }

    private func copyMatchesMarker(destination: URL, marker: URL, sourceIdentifier: String) -> Bool {
        guard FileManager.default.fileExists(atPath: destination.path),
            let stamp = readMarker(marker),
            stamp.version == sourceIdentifier,
            let metadata = fileMetadata(destination)
        else {
            return false
        }
        return metadata.length == stamp.length && metadata.writeTimeUtcTicks == stamp.writeTimeUtcTicks
    }

    private func writeMarker(marker: URL, destination: URL, sourceVersion: PackagedContentVersion?) {
        guard let sourceVersion,
            let metadata = fileMetadata(destination)
        else {
            return
        }

        do {
            let text = "\(sourceVersion.sourceIdentifier):\(metadata.length):\(metadata.writeTimeUtcTicks)"
            try AtomicFileReplacement.write(Data(text.utf8), to: marker)
        } catch {
            // The marker only memoizes a verified copy. A failed write costs
            // one content hash on the next launch and must not fail refresh.
            let diagnostic =
                "Packaged database marker write failed for '\(marker.path)': " + "\(error.localizedDescription)\n"
            writeStandardErrorDiagnostic(diagnostic)
        }
    }

    private func readMarker(_ marker: URL) -> SourceStamp? {
        guard let data = try? Data(contentsOf: marker),
            let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
        else {
            return nil
        }

        guard let ticksSeparator = text.lastIndex(of: ":") else {
            return nil
        }
        let beforeTicks = text[..<ticksSeparator]
        guard let lengthSeparator = beforeTicks.lastIndex(of: ":") else {
            return nil
        }

        let version = String(beforeTicks[..<lengthSeparator])
        let lengthStart = beforeTicks.index(after: lengthSeparator)
        let lengthText = String(beforeTicks[lengthStart..<beforeTicks.endIndex])
        let ticksText = String(text[text.index(after: ticksSeparator)...])
        guard !version.isEmpty,
            let length = parseMarkerInteger(lengthText),
            let writeTimeUtcTicks = parseMarkerInteger(ticksText)
        else {
            return nil
        }
        return SourceStamp(version: version, length: length, writeTimeUtcTicks: writeTimeUtcTicks)
    }

    private func parseMarkerInteger(_ text: String) -> Int64? {
        guard !text.isEmpty,
            text.allSatisfy({ character in character.asciiValue.map { (48...57).contains($0) } == true })
        else {
            return nil
        }
        return Int64(text)
    }

    private func fileMetadata(_ url: URL) -> (length: Int64, writeTimeUtcTicks: Int64)? {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
            let length = (attributes[.size] as? NSNumber)?.int64Value,
            let modificationDate = attributes[.modificationDate] as? Date
        else {
            return nil
        }
        let unixSeconds = modificationDate.timeIntervalSince1970 + Self.dotNetEpochSeconds
        return (length, Int64(unixSeconds * 10_000_000))
    }

    private struct SourceStamp {
        let version: String
        let length: Int64
        let writeTimeUtcTicks: Int64
    }
}

/// One application-data SQLite database refreshed from packaged content and
/// opened read-only. Concurrent first callers share one refresh task; once the
/// process has opened the immutable generation it reuses the same connection.
public actor BundledSQLiteDatabase {
    private let adopter: PackagedSQLiteDatabaseAdopter
    private var refreshTask: Task<URL, Error>?
    private var connection: SQLiteDatabase?

    public init(
        fileName: String,
        applicationDataDirectory: URL,
        resourceLocator: any PackagedResourceLocating,
        sourceVersion: PackagedContentVersion?,
        packagedContentValidator: (@Sendable (URL) async throws -> Void)? = nil
    ) throws {
        adopter = try PackagedSQLiteDatabaseAdopter(
            fileName: fileName,
            applicationDataDirectory: applicationDataDirectory,
            resourceLocator: resourceLocator,
            sourceVersion: sourceVersion,
            packagedContentValidator: packagedContentValidator
        )
    }

    public nonisolated var databaseURL: URL {
        adopter.destinationURL
    }

    @discardableResult
    public func refresh() async throws -> URL {
        if let refreshTask {
            return try await refreshTask.value
        }

        let adopter = self.adopter
        let task = Task.detached {
            try await adopter.refresh()
        }
        refreshTask = task
        do {
            let destination = try await task.value
            refreshTask = nil
            return destination
        } catch {
            refreshTask = nil
            throw error
        }
    }

    public func database() async throws -> SQLiteDatabase {
        if let connection {
            return connection
        }

        _ = try await refresh()
        if let connection {
            return connection
        }
        let opened = try SQLiteDatabase(path: databaseURL, mode: .readOnly)
        connection = opened
        return opened
    }

    public func close() async {
        guard let connection else {
            return
        }
        await connection.close()
        self.connection = nil
    }
}
