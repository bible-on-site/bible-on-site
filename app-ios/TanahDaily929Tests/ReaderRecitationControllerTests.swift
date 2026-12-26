import Foundation
import XCTest

@testable import TanahFeatureState

final class ReaderRecitationControllerTests: XCTestCase {
    @MainActor
    func testChapterPublishesCursorUpdatesPreferencesAndResumesWithoutReset() async throws {
        let track = try RecitationFixture.track()
        var time = 0.0
        let player = ClockRecitationAudioPlayer(now: { time })
        let reader = makeController(track: track, player: player)
        reader.start(perekID: 1)
        await verify { reader.state == .playing }
        XCTAssertEqual(reader.activeWordIndex, 0)
        XCTAssertEqual(reader.autoScrollTarget, 1)
        reader.pause()
        time = 10
        reader.applyPreferences(
            ShellPreferenceSnapshot(
                recitationSpeed: 2, recitationAutoScroll: false, recitationVolume: 0.6, recitationVersePauseMs: 200
            ))
        XCTAssertEqual(reader.state, .paused)
        XCTAssertEqual(reader.activePerekID, 1)
        XCTAssertEqual(reader.activeWordIndex, 0)
        XCTAssertNil(reader.autoScrollTarget)
        XCTAssertEqual(player.speed, 2)
        XCTAssertEqual(player.volume, 0.6)
        reader.resume()
        time += 0.055
        await verify { reader.activeWordIndex == 1 }
        reader.stop()
        XCTAssertEqual(reader.state, .idle)
        XCTAssertNil(reader.activePerekID)
    }

    @MainActor
    func testChapterWithOriginalPausesPlaysThroughPasukBoundaries() async throws {
        var time = 0.0
        let player = ClockRecitationAudioPlayer(now: { time })
        let reader = makeController(track: try RecitationFixture.track(), player: player)
        reader.start(perekID: 1)
        await verify { reader.activeWordIndex == 0 }

        time = 0.18
        await verify { reader.activeWordIndex == nil }
        XCTAssertEqual(reader.activePasukNumber, 1)
        reader.applyPreferences(ShellPreferenceSnapshot(recitationVolume: 0.5))

        time = 0.23
        XCTAssertEqual(player.positionMs, 230, accuracy: 0.001)
        await verify { reader.activeWordIndex == 2 }
        XCTAssertEqual(reader.activePasukNumber, 2)
        XCTAssertEqual(reader.playingAutoScrollTarget, 2)
        XCTAssertEqual(player.positionMs, 230, accuracy: 0.001)

        time = 0.31
        await verify { reader.state == .idle }
    }

    @MainActor
    func testChapterWithZeroCustomPauseSkipsTheRecordedGap() async throws {
        var time = 0.0
        let player = ClockRecitationAudioPlayer(now: { time })
        let reader = makeController(track: try RecitationFixture.track(), player: player)
        reader.applyPreferences(ShellPreferenceSnapshot(recitationVersePauseMs: 0))
        reader.start(perekID: 1)
        await verify { reader.state == .playing }

        time = 0.18
        XCTAssertEqual(player.positionMs, 160)
        await verify { reader.activePasukNumber == 2 }
        XCTAssertEqual(player.positionMs, 200)
        reader.stop()
    }

    @MainActor
    func testAutoScrollOnlyOverridesReaderAnchorWhilePlaying() async throws {
        let reader = makeController(track: try RecitationFixture.track())
        XCTAssertNil(reader.playingAutoScrollTarget)
        reader.start(perekID: 1, mode: .preview(2))
        await verify { reader.playingAutoScrollTarget == 2 }
        reader.pause()
        XCTAssertEqual(reader.activePasukNumber, 2)
        XCTAssertNil(reader.playingAutoScrollTarget)
        reader.resume()
        XCTAssertEqual(reader.playingAutoScrollTarget, 2)
        reader.stop()
    }

    @MainActor
    func testChapterKeepsTheActivePreviewPasukRatherThanRestartingAtTheTop() async throws {
        let track = try RecitationFixture.track()
        var time = 0.0
        let player = ClockRecitationAudioPlayer(now: { time })
        let reader = makeController(track: track, player: player)
        reader.start(perekID: 1, mode: .preview(2))
        await verify { reader.state == .playing }

        reader.startChapterFromPreview(perekID: 1)
        await verify { reader.state == .playing }
        XCTAssertEqual(reader.mode, .chapter)
        XCTAssertEqual(reader.activePasukNumber, 2)
        XCTAssertEqual(player.positionMs, 200)
        time = 0.08
        await verify { player.positionMs >= 279 }
        XCTAssertEqual(reader.state, .playing)
        reader.stop()

        reader.startChapterFromPreview(perekID: 1)
        await verify { reader.state == .playing }
        XCTAssertEqual(reader.activePasukNumber, 1)
        reader.stop()
    }

    @MainActor
    func testPreviewAndSelectionOnlyPlayRequestedClips() async throws {
        let track = try RecitationFixture.track()
        var time = 0.0
        let player = ClockRecitationAudioPlayer(now: { time })
        let reader = makeController(track: track, player: player)
        reader.start(perekID: 1, mode: .preview(2))
        await verify { reader.activePasukNumber == 2 }
        XCTAssertEqual(reader.activeWordIndex, 2)
        time = 0.1
        await verify { reader.state == .idle }
        reader.start(perekID: 1, mode: .selection([1]))
        await verify { reader.activePasukNumber == 1 }
        time += 0.3
        await verify { reader.state == .idle }
        reader.start(perekID: 1, mode: .selection([]))
        await verify { reader.hint == "אין הקלטה לפסוקים אלו" }
    }

    @MainActor
    func testExitingSelectionStopsOnlySelectionPlayback() async throws {
        let reader = makeController(track: try RecitationFixture.track())
        let selection = ReaderRecitationSelection()
        reader.start(perekID: 1, mode: .preview(2))
        await verify { reader.state == .playing }

        selection.toggle(recitation: reader)
        XCTAssertEqual(selection.pesukim, [])
        XCTAssertEqual(reader.mode, .preview(2))
        XCTAssertEqual(reader.state, .playing)
        selection.toggle(recitation: reader)
        XCTAssertNil(selection.pesukim)
        XCTAssertEqual(reader.state, .playing)

        selection.toggle(recitation: reader)
        selection.pesukim = [2]
        reader.start(perekID: 1, mode: .selection([2]))
        await verify { reader.state == .playing }
        selection.toggle(recitation: reader)
        XCTAssertNil(selection.pesukim)
        XCTAssertEqual(reader.state, .idle)
        XCTAssertNil(reader.mode)
    }

    @MainActor
    func testReportsMissingMismatchAndPendingPreviewWithoutPlaying() async throws {
        let track = try RecitationFixture.track()
        let missing = makeController(track: nil)
        missing.start(perekID: 1)
        await verify { missing.hint == "אין הקלטה לפרק זה" }

        let mismatch = makeController(track: track, pesukim: [])
        mismatch.start(perekID: 1)
        await verify { mismatch.hint == RecitationTrack.mismatchHint }

        let pending = makeController(track: try RecitationFixture.track(alignment: "pending"))
        pending.start(perekID: 1, mode: .preview(1))
        await verify { pending.hint == "ההקלטה עדיין אינה מסונכרנת לטקסט" }
        XCTAssertNil(pending.activePerekID)
        pending.start(perekID: 1)
        await verify { pending.state == .playing }
        XCTAssertNil(pending.activeWordIndex)
        pending.stop()
    }

    @MainActor
    private func makeController(
        track: RecitationTrack?, player: ClockRecitationAudioPlayer? = nil,
        pesukim: [SegmentedPerekPasuk] = RecitationFixture.pesukim
    ) -> ReaderRecitationController {
        ReaderRecitationController(
            source: { _, _ in track }, pesukim: { _ in pesukim },
            player: player ?? ClockRecitationAudioPlayer(now: { 0 }), ownership: nil
        )
    }

    @MainActor
    private func verify(
        _ condition: @escaping @MainActor @Sendable () -> Bool, file: StaticString = #filePath, line: UInt = #line
    ) async {
        let met = await waitForOfflineShellCondition(timeoutNanoseconds: 2_000_000_000) { await condition() }
        XCTAssertTrue(met, file: file, line: line)
    }
}
