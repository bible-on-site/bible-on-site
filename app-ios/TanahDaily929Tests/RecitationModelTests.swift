import Foundation
import XCTest

@testable import TanahFeatureState

enum RecitationFixture {
    static let pesukim = [
        SegmentedPerekPasuk(
            number: 1,
            segments: [
                TanahPasukSegment(type: .ktiv, value: "א"),
                TanahPasukSegment(type: .qri, value: "בְּרֵאשִׁית"),
                TanahPasukSegment(type: .qri, value: "בָּרָא")
            ]),
        SegmentedPerekPasuk(number: 2, segments: [TanahPasukSegment(type: .qri, value: "וְהָאָרֶץ")])
    ]
    static let audioHash = String(repeating: "a", count: 64)

    static func track(path: String = "recordings/1_record.mp3", alignment: String = "ready") throws -> RecitationTrack {
        let words = RecitationWord.canonicalWords(pesukim).enumerated().map { index, word in
            RecitationWord(
                pasuk: word.pasuk, segment: word.segment, text: word.text,
                startMs: Double(index * 100), endMs: Double(index * 100 + 60))
        }
        return RecitationTrack(
            perekId: 1, audioUrl: try XCTUnwrap(URL(string: "https://example.invalid/" + path)),
            audioSha256: audioHash, textSha256: RecitationWord.textHash(words), durationMs: 300,
            alignmentStatus: alignment, words: alignment == "ready" ? words : []
        )
    }
}

final class RecitationModelTests: XCTestCase {
    func testMatchesCanonicalQriAndRejectsChangedEditionAndEmptyText() throws {
        let track = try RecitationFixture.track()
        XCTAssertEqual(track.words.map(\.segment), [2, 3, 1])
        XCTAssertTrue(track.matches(pesukim: RecitationFixture.pesukim))
        XCTAssertFalse(track.matches(pesukim: Array(RecitationFixture.pesukim.dropLast())))
        XCTAssertFalse(track.matches(pesukim: []))
        let changedSequence = RecitationTrack(
            perekId: track.perekId, audioUrl: track.audioUrl, audioSha256: track.audioSha256,
            textSha256: track.textSha256,
            durationMs: track.durationMs, alignmentStatus: track.alignmentStatus, words: Array(track.words.reversed())
        )
        XCTAssertFalse(changedSequence.matches(pesukim: RecitationFixture.pesukim))
        XCTAssertThrowsError(try changedSequence.validate())
    }

    func testValidatesArchiveAndCorrectedUrlsAndRejectsForeignHashQueryOrUser() throws {
        XCTAssertNoThrow(try RecitationFixture.track().validate())
        let corrected = "recordings/corrected/\(RecitationFixture.audioHash)/1_record.mp3"
        XCTAssertNoThrow(try RecitationFixture.track(path: corrected).validate())
        XCTAssertThrowsError(try RecitationFixture.track(path: "recordings/corrected/other/1_record.mp3").validate())
        XCTAssertThrowsError(try RecitationFixture.track(path: corrected + "?override=true").validate())
        XCTAssertThrowsError(try RecitationFixture.track(path: corrected + "#clip").validate())
    }

    func testCatalogRejectsEmptyDuplicatedOrOversizeBookCoverage() throws {
        let track = try RecitationFixture.track()
        let package = RecitationExtensionCatalog.Package(version: 1, tracks: [track])
        let valid = RecitationBookPack(seferId: 1, sha256: track.audioSha256, sizeBytes: 512_000_000, perekIds: [1])
        let large = RecitationBookPack(seferId: 1, sha256: track.audioSha256, sizeBytes: 512_000_001, perekIds: [1])
        XCTAssertNoThrow(try RecitationExtensionCatalog(version: 1, package: package, books: [valid]).validate())
        for books in [[], [valid, valid], [large]] {
            XCTAssertThrowsError(try RecitationExtensionCatalog(version: 1, package: package, books: books).validate())
        }
    }
}
