import Foundation
import TanahFeatureState
import XCTest

final class DailyPerekReminderTests: XCTestCase {
    private let jerusalemZone = TimeZone(identifier: "Asia/Jerusalem") ?? .current

    func testNotificationCenterBridgeBuffersColdStartTapAndIgnoresForeignAndExpiredNotifications() async {
        let now = makeDate(year: 2026, month: 6, day: 15, hour: 21, minute: 0)
        let bridge = DailyPerekNotificationCenterBridge(now: { now })
        let validID = DailyPerekReminderPlanner.notificationIdentifier(forPerekID: 42)
        XCTAssertFalse(bridge.handleNotificationTap(identifier: "other-id", userInfo: ["url": "/929/42"]))
        let expiredInfo: [AnyHashable: Any] = [
            "url": "/929/41", "expiresAt": now.addingTimeInterval(-60).timeIntervalSince1970
        ]
        XCTAssertFalse(bridge.handleNotificationTap(identifier: validID, userInfo: expiredInfo))
        let activeInfo: [AnyHashable: Any] = [
            "url": "/929/42", "expiresAt": now.addingTimeInterval(3600).timeIntervalSince1970
        ]
        XCTAssertTrue(bridge.handleNotificationTap(identifier: validID, userInfo: activeInfo))

        let expectation = XCTestExpectation(description: "Replays buffered daily-perek URL")
        let box = URLBox()
        bridge.attachHandler { url in
            box.url = url
            expectation.fulfill()
        }
        await fulfillment(of: [expectation], timeout: 2)
        XCTAssertEqual(box.url.flatMap(DeepLinkParser.parseAppLink), AppLinkTarget(perekID: 42))
    }

    private func makeDate(year: Int, month: Int, day: Int, hour: Int, minute: Int) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = jerusalemZone
        return calendar.date(
            from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)
        ) ?? Date()
    }
}

private final class URLBox: @unchecked Sendable {
    var url: URL?
}
