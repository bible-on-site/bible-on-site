import TanahFeatureState
import XCTest

final class ReaderPasukLinkDeliveryTests: XCTestCase {
    func testConfirmsWhenTheTargetOwnsTheReadingEdge() {
        var delivery = ReaderPasukLinkDelivery(command: PasukLinkCommand(perekID: 1, pasukNumber: 19, sequence: 7))
        delivery.markScrollIssued()

        delivery.observe(anchor: 19)

        XCTAssertTrue(delivery.confirmed)
        XCTAssertEqual(delivery.verification(), .confirmed)
    }

    func testWaitsForMovementThenRetriesASettledMiss() {
        var delivery = ReaderPasukLinkDelivery(command: PasukLinkCommand(perekID: 1, pasukNumber: 19, sequence: 7))
        delivery.markScrollIssued()
        delivery.observe(anchor: 3)

        XCTAssertEqual(delivery.verification(), .waitingForScrollToSettle)
        XCTAssertEqual(delivery.verification(), .retry)
    }

    func testUserScrollingCompletesTheCommandWithoutRetrying() {
        var delivery = ReaderPasukLinkDelivery(command: PasukLinkCommand(perekID: 1, pasukNumber: 19, sequence: 7))
        delivery.markScrollIssued()
        delivery.observe(anchor: 3)

        XCTAssertFalse(delivery.interruptForUserScroll())

        XCTAssertEqual(delivery.verification(), .completeUnconfirmed)
    }

    func testCompletesUnconfirmedAtTheRetryBound() {
        var delivery = ReaderPasukLinkDelivery(command: PasukLinkCommand(perekID: 1, pasukNumber: 19, sequence: 7))

        for _ in 0..<ReaderPasukLinkDelivery.maximumScrollAttempts {
            delivery.markScrollIssued()
        }

        XCTAssertEqual(delivery.verification(), .completeUnconfirmed)
    }
}
