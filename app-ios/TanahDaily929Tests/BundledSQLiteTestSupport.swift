import Foundation
import TanahPlatform
import XCTest

final class DiagnosticWriteRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = [String]()

    func write(severity: DiagnosticSeverity, tag: String, message: String) {
        lock.lock()
        storage.append("\(severity)|\(tag)|\(message)")
        lock.unlock()
    }

    func writes() -> [String] {
        lock.lock()
        defer {
            lock.unlock()
        }
        return storage
    }

    func logger() -> DiagnosticLogger {
        DiagnosticLogger { severity, tag, message in
            self.write(severity: severity, tag: tag, message: message)
        }
    }
}

final class CountingResourceLocator: PackagedResourceLocating, @unchecked Sendable {
    private let rootURL: URL
    private let lock = NSLock()
    private var resolutionCounts = [String: Int]()
    private var missing = false

    init(rootURL: URL) {
        self.rootURL = rootURL
    }

    func resourceURL(fileName: String) -> URL? {
        lock.lock()
        resolutionCounts[fileName, default: 0] += 1
        let isMissing = missing
        lock.unlock()

        let url = rootURL.appendingPathComponent(fileName, isDirectory: false)
        guard !isMissing, FileManager.default.fileExists(atPath: url.path) else {
            return nil
        }
        return url
    }

    func resolutionCount(fileName: String) -> Int {
        lock.lock()
        defer {
            lock.unlock()
        }
        return resolutionCounts[fileName] ?? 0
    }

    func markMissing() {
        lock.lock()
        missing = true
        lock.unlock()
    }
}

final class TemporaryDirectory {
    let url: URL

    init() throws {
        url = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("TanahDaily929Tests", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit {
        try? FileManager.default.removeItem(at: url)
    }
}

enum BundledSQLiteTestData {
    static let fileName = "packaged.sqlite"
    static let version = PackagedContentVersion(version: "5.1.93", build: "50100093")
    static let olderVersion = PackagedContentVersion(version: "5.1.92", build: "50100092")

    static let tanahSchemaStatements = [
        "CREATE TABLE tanah_sefer (id INTEGER, name TEXT, tanach_us_name TEXT, "
            + "perek_id_from INTEGER, perek_id_to INTEGER)",
        "CREATE TABLE tanah_perek (id INTEGER, perek INTEGER, header TEXT)",
        "CREATE TABLE tanah_additional (id INTEGER, sefer_id INTEGER, perek_from INTEGER, "
            + "perek_to INTEGER, letter TEXT, tanach_us_name TEXT)",
        "CREATE TABLE tanah_pasuk_segment (id INTEGER, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT)",
        "CREATE TABLE tanah_pasuk_segment_value (id INTEGER, value TEXT)",
        "CREATE TABLE tanah_pasuk_segment_qri_ktiv_offset (id INTEGER, qri_ktiv_offset INTEGER)",
        "CREATE TABLE tanah_perek_date (perek_id INTEGER, cycle INTEGER, date INTEGER, hebdate TEXT, star_rise TEXT)",
        "CREATE TABLE tanah_reading_unit (division_id TEXT, unit_id INTEGER, slug TEXT, sefer_id INTEGER, "
            + "unit_order INTEGER, heading TEXT, closing_break TEXT)",
        "CREATE TABLE tanah_reading_unit_range (division_id TEXT, unit_id INTEGER, range_index INTEGER, "
            + "auxiliary_ordinal INTEGER, auxiliary_id TEXT, auxiliary_label TEXT, start_perek_id INTEGER, "
            + "start_pasuk INTEGER, start_segment_index INTEGER, end_perek_id INTEGER, end_pasuk INTEGER, "
            + "end_segment_index INTEGER)",
        "CREATE TABLE tanah_perek_metric (perek_id INTEGER, word_count INTEGER, estimated_seconds INTEGER, "
            + "words_per_minute INTEGER, calc_version INTEGER, source_hash TEXT)",
        "CREATE TABLE tanah_perek_pasuk_metric (perek_id INTEGER, pasuk INTEGER, word_count INTEGER, "
            + "cumulative_words INTEGER, calc_version INTEGER)"
    ]

    static let catalogSchemaStatements = [
        "CREATE TABLE _metadata (key TEXT, value TEXT)",
        "CREATE TABLE perush (id INTEGER, name TEXT, priority INTEGER)"
    ]
}

final class AdoptionFixture {
    let packageURL: URL
    let applicationDataURL: URL
    let destinationURL: URL
    let markerURL: URL
    let locator: CountingResourceLocator
    let fileName: String
    private let sourceVersion: PackagedContentVersion?
    private let temporary: TemporaryDirectory
    private var bundledDatabase: BundledSQLiteDatabase?

    convenience init() throws {
        try self.init(sourceVersion: BundledSQLiteTestData.version)
    }

    convenience init(fileName: String) throws {
        try self.init(sourceVersion: BundledSQLiteTestData.version, fileName: fileName)
    }

    init(sourceVersion: PackagedContentVersion?, fileName: String = BundledSQLiteTestData.fileName) throws {
        self.fileName = fileName
        temporary = try TemporaryDirectory()
        packageURL = temporary.url.appendingPathComponent("package", isDirectory: true)
        applicationDataURL = temporary.url.appendingPathComponent("app-data", isDirectory: true)
        try FileManager.default.createDirectory(at: packageURL, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: applicationDataURL, withIntermediateDirectories: true)
        destinationURL = applicationDataURL.appendingPathComponent(fileName, isDirectory: false)
        markerURL = URL(fileURLWithPath: destinationURL.path + ".srcver")
        locator = CountingResourceLocator(rootURL: packageURL)
        self.sourceVersion = sourceVersion
    }

    var resolutionCount: Int {
        locator.resolutionCount(fileName: fileName)
    }

    var markerExists: Bool {
        var isDirectory = ObjCBool(false)
        let exists = FileManager.default.fileExists(atPath: markerURL.path, isDirectory: &isDirectory)
        return exists && !isDirectory.boolValue
    }

    func database() throws -> BundledSQLiteDatabase {
        if let bundledDatabase {
            return bundledDatabase
        }
        let created = try BundledSQLiteDatabase(
            fileName: fileName,
            applicationDataDirectory: applicationDataURL,
            resourceLocator: locator,
            sourceVersion: sourceVersion
        )
        bundledDatabase = created
        return created
    }

    func markMissing() {
        locator.markMissing()
    }

    func writePackage(_ data: Data) throws {
        try data.write(to: packageURL.appendingPathComponent(fileName), options: .withoutOverwriting)
    }

    func writeDestination(_ data: Data) throws {
        try data.write(to: destinationURL)
    }

    func destinationData() throws -> Data {
        try Data(contentsOf: destinationURL)
    }

    func markerText() throws -> String {
        try XCTUnwrap(String(data: Data(contentsOf: markerURL), encoding: .utf8))
    }

    func writeMarkerForCurrentDestination(version: PackagedContentVersion) throws {
        try Data(expectedMarker(version: version).utf8).write(to: markerURL)
    }

    func touchDestination(adding seconds: TimeInterval) throws {
        let attributes = try FileManager.default.attributesOfItem(atPath: destinationURL.path)
        let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
        try FileManager.default.setAttributes(
            [.modificationDate: modificationDate.addingTimeInterval(seconds)],
            ofItemAtPath: destinationURL.path
        )
    }

    func expectedMarker(version: PackagedContentVersion) throws -> String {
        let attributes = try FileManager.default.attributesOfItem(atPath: destinationURL.path)
        let length = try XCTUnwrap((attributes[.size] as? NSNumber)?.int64Value)
        let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
        let ticks = Int64((modificationDate.timeIntervalSince1970 + 62_135_596_800) * 10_000_000)
        return "\(version.sourceIdentifier):\(length):\(ticks)"
    }

    func writeSQLitePackage(statements: [String]) async throws {
        let packagedURL = packageURL.appendingPathComponent(fileName)
        let database = try SQLiteDatabase(path: packagedURL, mode: .readWriteCreate)
        for statement in statements {
            try await database.execute(statement)
        }
        await database.close()
    }

    func writeContractSQLitePackage() async throws {
        let packagedURL = packageURL.appendingPathComponent(fileName)
        let database = try SQLiteDatabase(path: packagedURL, mode: .readWriteCreate)
        try await database.execute(
            "CREATE TABLE tanah_pasuk_segment "
                + "(id INTEGER PRIMARY KEY, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT)"
        )
        try await database.execute(
            "CREATE TABLE tanah_pasuk_segment_value (id INTEGER PRIMARY KEY, value TEXT)"
        )
        try await database.execute(
            "CREATE TABLE tanah_pasuk_segment_qri_ktiv_offset (id INTEGER PRIMARY KEY, qri_ktiv_offset INTEGER)"
        )
        try await database.execute(
            "INSERT INTO tanah_pasuk_segment VALUES (?, ?, ?, ?)",
            parameters: [.integer(11), .integer(1), .integer(1), .text("qri")]
        )
        try await database.execute(
            "INSERT INTO tanah_pasuk_segment VALUES (?, ?, ?, ?)",
            parameters: [.integer(12), .integer(1), .integer(1), .text("ptuha")]
        )
        try await database.execute(
            "INSERT INTO tanah_pasuk_segment_value VALUES (?, ?)",
            parameters: [.integer(11), .text("טקסט בדיקה")]
        )
        try await database.execute(
            "INSERT INTO tanah_pasuk_segment_value VALUES (?, ?)",
            parameters: [.integer(12), .text("פתוחה")]
        )
        try await database.execute(
            "INSERT INTO tanah_pasuk_segment_qri_ktiv_offset VALUES (?, ?)",
            parameters: [.integer(11), .integer(3)]
        )
        await database.close()
    }
}
