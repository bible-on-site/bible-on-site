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
}
