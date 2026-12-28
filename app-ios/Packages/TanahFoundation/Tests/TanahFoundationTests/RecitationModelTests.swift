import Foundation
import XCTest

@testable import TanahFeatureState

final class RecitationModelTests: XCTestCase {
    private let audioHash = String(repeating: "a", count: 64)
    private let textHash = String(repeating: "b", count: 64)

    private func fixtureTextHash(_: [RecitationWord]) -> String {
        textHash
    }

    private func track(path: String = "recordings/1_record.mp3") throws -> RecitationTrack {
        RecitationTrack(
            perekId: 1, audioUrl: try XCTUnwrap(URL(string: "https://example.invalid/" + path)),
            audioSha256: audioHash, textSha256: textHash, durationMs: 300,
            alignmentStatus: "ready",
            words: [RecitationWord(pasuk: 1, segment: 2, text: "בְּרֵאשִׁית", startMs: 0, endMs: 60)]
        )
    }

    func testValidatesArchiveAndCorrectedUrlsAndRejectsForeignHashQueryOrUser() throws {
        XCTAssertNoThrow(try track().validate(textHash: fixtureTextHash))
        let corrected = "recordings/corrected/\(audioHash)/1_record.mp3"
        XCTAssertNoThrow(try track(path: corrected).validate(textHash: fixtureTextHash))
        XCTAssertThrowsError(
            try track(path: "recordings/corrected/other/1_record.mp3").validate(textHash: fixtureTextHash)
        )
        XCTAssertThrowsError(try track(path: corrected + "?override=true").validate(textHash: fixtureTextHash))
        XCTAssertThrowsError(try track(path: corrected + "#clip").validate(textHash: fixtureTextHash))
    }

    func testCatalogRejectsEmptyDuplicatedOrOversizeBookCoverage() throws {
        let track = try track()
        let package = RecitationExtensionCatalog.Package(version: 1, tracks: [track])
        let valid = RecitationBookPack(seferId: 1, sha256: track.audioSha256, sizeBytes: 512_000_000, perekIds: [1])
        let large = RecitationBookPack(seferId: 1, sha256: track.audioSha256, sizeBytes: 512_000_001, perekIds: [1])
        XCTAssertNoThrow(
            try RecitationExtensionCatalog(version: 1, package: package, books: [valid]).validate(
                textHash: fixtureTextHash)
        )
        for books in [[], [valid, valid], [large]] {
            XCTAssertThrowsError(
                try RecitationExtensionCatalog(version: 1, package: package, books: books).validate(
                    textHash: fixtureTextHash)
            )
        }
    }
}
