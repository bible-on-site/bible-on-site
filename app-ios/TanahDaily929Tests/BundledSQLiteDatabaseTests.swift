import Foundation
import TanahFoundation
import XCTest

final class BundledSQLiteDatabaseTests: XCTestCase {
    private static let fileName = BundledSQLiteTestData.fileName
    private static let version = BundledSQLiteTestData.version
    private static let olderVersion = BundledSQLiteTestData.olderVersion

    func testFreshCopyCopiesPackageAndWritesVersionMarker() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("bundled".utf8))
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
    }

    func testMarkerMatchSkipsPackageResolutionEntirely() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testConcurrentRefreshesShareOnePackageRead() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        async let first = database.refresh()
        async let second = database.refresh()
        _ = try await (first, second)

        XCTAssertEqual(fixture.resolutionCount, 1)
        XCTAssertTrue(fixture.markerExists)
    }

    func testOlderVersionMarkerReverifiesHashAndRestamps() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try fixture.writeMarkerForCurrentDestination(version: Self.olderVersion)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
    }

    func testOlderVersionMarkerWithChangedPackageRecopies() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("updated".utf8))
        try fixture.writeDestination(Data("outdated".utf8))
        try fixture.writeMarkerForCurrentDestination(version: Self.olderVersion)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("updated".utf8))
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testCurrentMarkerButTouchedCorruptCopyRepairsFromPackage() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try fixture.writeMarkerForCurrentDestination(version: Self.version)
        try fixture.writeDestination(Data("BUNDLED".utf8))
        try fixture.touchDestination(adding: 1)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testCurrentMarkerButTruncatedCopyRepairsFromPackage() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload.prefix(3))
        let expectedLength = Int64(payload.count)
        let attributes = try FileManager.default.attributesOfItem(atPath: fixture.destinationURL.path)
        let modificationDate = try XCTUnwrap(attributes[.modificationDate] as? Date)
        let ticks = Int64((modificationDate.timeIntervalSince1970 + 62_135_596_800) * 10_000_000)
        try Data("\(Self.version.sourceIdentifier):\(expectedLength):\(ticks)".utf8).write(to: fixture.markerURL)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testMalformedMarkerFallsBackToHashVerifyAndRewrites() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        try Data("not-a-version-marker".utf8).write(to: fixture.markerURL)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
        XCTAssertEqual(try fixture.markerText(), try fixture.expectedMarker(version: Self.version))
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testUnmarkedIdenticalCopyVerifiesHashThenSkipsNextTime() async throws {
        let fixture = try AdoptionFixture()
        let payload = Data("bundled".utf8)
        try fixture.writePackage(payload)
        try fixture.writeDestination(payload)
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertTrue(fixture.markerExists)
        XCTAssertEqual(fixture.resolutionCount, 1)
    }

    func testMarkerWriteFailureStillCompletesRefresh() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("bundled".utf8))
        try FileManager.default.createDirectory(at: fixture.markerURL, withIntermediateDirectories: true)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("bundled".utf8))
    }

    func testMissingPackageWithExistingCopyRetainsCopyWithoutMarking() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writeDestination(Data("offline".utf8))
        fixture.markMissing()

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), Data("offline".utf8))
        XCTAssertFalse(fixture.markerExists)
    }

    func testMissingPackageWithoutCopyThrows() async throws {
        let fixture = try AdoptionFixture()
        fixture.markMissing()

        do {
            _ = try await fixture.database().refresh()
            XCTFail("Expected a missing packaged database error")
        } catch let error as PackagedDatabaseAdoptionError {
            XCTAssertEqual(error, .missingPackagedDatabase(fileName: Self.fileName))
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testWithoutAppIdentityKeepsHashVerifyAndWritesNoMarker() async throws {
        let fixture = try AdoptionFixture(sourceVersion: nil)
        try fixture.writePackage(Data("bundled".utf8))
        let database = try fixture.database()

        _ = try await database.refresh()
        _ = try await database.refresh()

        XCTAssertFalse(fixture.markerExists)
        XCTAssertEqual(fixture.resolutionCount, 2)
    }

    func testHashComparisonReadsPastOneChunkBoundary() async throws {
        let fixture = try AdoptionFixture()
        var payload = Data()
        var byte = UInt8(0)
        while payload.count < 1024 * 1024 + 257 {
            var block = Data()
            block.reserveCapacity(4096)
            for _ in 0..<4096 {
                block.append(byte)
                byte = byte &+ 17
            }
            payload.append(block)
        }
        payload = payload.prefix(1024 * 1024 + 257)
        var changedCopy = payload
        changedCopy[changedCopy.count - 1] = changedCopy[changedCopy.count - 1] ^ 0xff
        try fixture.writePackage(payload)
        try fixture.writeDestination(changedCopy)

        _ = try await fixture.database().refresh()

        XCTAssertEqual(try fixture.destinationData(), payload)
    }

    func testReplacementLeavesNoTemporaryFiles() async throws {
        let fixture = try AdoptionFixture()
        try fixture.writePackage(Data("updated".utf8))
        try fixture.writeDestination(Data("outdated".utf8))

        _ = try await fixture.database().refresh()

        let children = try FileManager.default.contentsOfDirectory(atPath: fixture.applicationDataURL.path)
        XCTAssertEqual(children.filter { $0.contains(".tmp") }, [])
    }

    func testInvalidPackageFileNameIsRejected() throws {
        for fileName in [
            "../packaged.sqlite", "nested/packaged.sqlite", "nested\\packaged.sqlite", "/", ".", "..", ""
        ] {
            XCTAssertThrowsError(
                try BundledSQLiteDatabase(
                    fileName: fileName,
                    applicationDataDirectory: URL(fileURLWithPath: NSTemporaryDirectory()),
                    resourceLocator: CountingResourceLocator(rootURL: URL(fileURLWithPath: NSTemporaryDirectory())),
                    sourceVersion: Self.version
                )
            ) { error in
                XCTAssertEqual(error as? PackagedDatabaseAdoptionError, .invalidFileName(fileName))
            }
        }
    }


}
