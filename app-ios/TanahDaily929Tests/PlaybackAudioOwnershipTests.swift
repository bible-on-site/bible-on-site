import Foundation
import TanahPlatform
import XCTest

@MainActor
private final class RecordingAudioSession: AudioSessionControlling {
    enum Event: Equatable {
        case activated
        case deactivated
    }

    var events: [Event] = []
    var refuseActivation = false
    var onDeactivation: (() -> Void)?

    func activate() throws {
        if refuseActivation { throw CocoaError(.featureUnsupported) }
        events.append(.activated)
    }

    func deactivate() throws {
        events.append(.deactivated)
        onDeactivation?()
    }
}

final class PlaybackAudioOwnershipTests: XCTestCase {
    @MainActor
    func testClaimsLazilyAndTransfersWithoutDeactivatingUntilCurrentOwnerIsIdle() async throws {
        let session = RecordingAudioSession()
        let ownership = PlaybackAudioOwnership(session: session, quietWindow: 10_000_000)
        let first = UUID()
        let next = UUID()
        var revoked = false
        ownership.markIdle(first)
        XCTAssertEqual(session.events, [])
        try ownership.claim(first) { revoked = true }
        ownership.markIdle(first)
        try ownership.claim(next) { XCTFail("Idle release must not revoke its owner") }
        XCTAssertTrue(revoked)
        ownership.markIdle(first)
        XCTAssertEqual(session.events, [.activated])
        let released = expectation(description: "Audio session released")
        session.onDeactivation = { released.fulfill() }
        ownership.markIdle(next)
        await fulfillment(of: [released], timeout: 1)
        XCTAssertEqual(session.events, [.activated, .deactivated])
    }

    @MainActor
    func testFailedActivationDoesNotCreateLease() throws {
        let session = RecordingAudioSession()
        session.refuseActivation = true
        let ownership = PlaybackAudioOwnership(session: session)
        let owner = UUID()
        XCTAssertThrowsError(try ownership.claim(owner) {})
        XCTAssertEqual(session.events, [])
        session.refuseActivation = false
        XCTAssertNoThrow(try ownership.claim(owner) {})
        XCTAssertEqual(session.events, [.activated])
    }
}
