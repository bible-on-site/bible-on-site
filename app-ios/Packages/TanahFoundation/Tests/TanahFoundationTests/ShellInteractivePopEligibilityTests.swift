import TanahFeatureState
import XCTest

final class ShellInteractivePopEligibilityTests: XCTestCase {
    func testRequiresPushedSettledIdleNavigation() {
        XCTAssertFalse(
            ShellInteractivePopEligibility.isEligible(
                controllerCount: 1,
                hasActiveTransition: false,
                navigationInFlight: false
            )
        )
        XCTAssertFalse(
            ShellInteractivePopEligibility.isEligible(
                controllerCount: 2,
                hasActiveTransition: true,
                navigationInFlight: false
            )
        )
        XCTAssertFalse(
            ShellInteractivePopEligibility.isEligible(
                controllerCount: 2,
                hasActiveTransition: false,
                navigationInFlight: true
            )
        )
        XCTAssertTrue(
            ShellInteractivePopEligibility.isEligible(
                controllerCount: 2,
                hasActiveTransition: false,
                navigationInFlight: false
            )
        )
    }

    func testIdleDoesNotRequireAPushedDestination() {
        XCTAssertTrue(
            ShellInteractivePopEligibility.isIdle(
                hasActiveTransition: false,
                navigationInFlight: false
            )
        )
        XCTAssertFalse(
            ShellInteractivePopEligibility.isIdle(
                hasActiveTransition: true,
                navigationInFlight: false
            )
        )
        XCTAssertFalse(
            ShellInteractivePopEligibility.isIdle(
                hasActiveTransition: false,
                navigationInFlight: true
            )
        )
    }
}
