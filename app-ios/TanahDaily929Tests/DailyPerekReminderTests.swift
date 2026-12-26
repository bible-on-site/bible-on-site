import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

private enum ReminderTestError: Error {
    case scheduleFailed
}

private struct ReminderStoreFixture {
    let store: UserDefaultsPreferenceStore
    let preferences: ShellPreferences
    let cleanup: () -> Void
}

private actor RecordingReminderScheduler: DailyPerekReminderScheduling {
    nonisolated let isSupported: Bool
    var permission: DailyReminderPermissionState
    var requestedPermission: DailyReminderPermissionState
    var shouldFailSchedule = false
    private(set) var requestCount = 0
    private(set) var scheduleCalls: [[PlannedDailyPerekReminder]] = []
    private(set) var cancelPendingCount = 0
    private(set) var cancelAllCount = 0
    private(set) var removedDeliveredIdentifiers: [[String]] = []

    init(
        isSupported: Bool = true,
        permission: DailyReminderPermissionState = .notDetermined,
        requestedPermission: DailyReminderPermissionState = .granted
    ) {
        self.isSupported = isSupported
        self.permission = permission
        self.requestedPermission = requestedPermission
    }

    func setPermission(_ state: DailyReminderPermissionState) {
        permission = state
    }

    func setFailSchedule(_ fail: Bool) {
        shouldFailSchedule = fail
    }

    func permissionState() async -> DailyReminderPermissionState { permission }

    func requestPermission() async -> DailyReminderPermissionState {
        requestCount += 1
        permission = requestedPermission
        return requestedPermission
    }

    func schedule(_ reminders: [PlannedDailyPerekReminder]) async throws {
        if shouldFailSchedule {
            throw ReminderTestError.scheduleFailed
        }
        scheduleCalls.append(reminders)
    }

    func cancelPending() async throws { cancelPendingCount += 1 }
    func cancelAll() async throws { cancelAllCount += 1 }

    func removeDelivered(identifiers: [String]) async {
        removedDeliveredIdentifiers.append(identifiers)
    }
}

final class DailyPerekReminderTests: XCTestCase {
    private let jerusalemZone = TimeZone(identifier: "Asia/Jerusalem") ?? .current

    func testDailyReminderPreferenceRoundTripsUnderCanonicalKey() throws {
        let suite = "daily-reminder-pref-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults))

        XCTAssertFalse(preferences.load().dailyPerekReminderEnabled)
        preferences.save(ShellPreferenceSnapshot(dailyPerekReminderEnabled: true))
        XCTAssertTrue(defaults.bool(forKey: ShellPreferences.dailyPerekReminderEnabledKey))
        XCTAssertTrue(preferences.load().dailyPerekReminderEnabled)
    }

    func testNextTzeitAdvancesToFollowingDayWhenInstantIsAfterSameDayTzeit() {
        let clock = JerusalemHebrewClock(timeZone: jerusalemZone)
        let morning = makeDate(year: 2026, month: 6, day: 15, hour: 10, minute: 0)
        let lateNight = makeDate(year: 2026, month: 6, day: 15, hour: 23, minute: 0)

        let sameDayTzeit = clock.nextTzeit(after: morning)
        let nextDayTzeit = clock.nextTzeit(after: lateNight)

        XCTAssertGreaterThan(sameDayTzeit, morning)
        XCTAssertLessThan(sameDayTzeit, lateNight)
        XCTAssertGreaterThan(nextDayTzeit, lateNight)
    }

    func testPlannerBuildsRollingWindowSkippingPastSlotsNonStudyDaysAndAlreadyReminded() {
        let clock = JerusalemHebrewClock(timeZone: jerusalemZone)
        let start = makeDate(year: 2026, month: 6, day: 14, hour: 10, minute: 5)
        let catalog = makeCatalog(startingAt: start, days: 80)

        let plan = DailyPerekReminderPlanner.build(
            catalog: catalog,
            now: start,
            deviceTimeZone: jerusalemZone,
            jerusalemClock: clock,
            alreadyRemindedPerekIDs: [2]
        )

        XCTAssertEqual(plan.count, DailyPerekReminderPlanner.maxReminderCount)
        XCTAssertTrue(plan.allSatisfy { $0.notifyAt > start })
        XCTAssertTrue(plan.allSatisfy { $0.expiresAt > $0.notifyAt })
        XCTAssertFalse(plan.contains { $0.perekID == 1 })
        XCTAssertFalse(plan.contains { $0.perekID == 2 })

        let first = plan[0]
        XCTAssertEqual(first.notificationID, DailyPerekReminderPlanner.notificationIDBase + first.perekID)
        XCTAssertEqual(first.identifier, DailyPerekReminderPlanner.notificationIdentifier(forPerekID: first.perekID))
        XCTAssertEqual(first.title, DailyPerekReminderPlanner.notificationTitle)
        XCTAssertTrue(first.body.hasPrefix("הפרק של היום: "))
        XCTAssertEqual(first.urlString, "/929/\(first.perekID)")

        let parsedURL = DailyPerekReminderPlanner.reminderURL(from: first.urlString)
        XCTAssertNotNil(parsedURL)
        XCTAssertEqual(parsedURL.flatMap(DeepLinkParser.parseAppLink), AppLinkTarget(perekID: first.perekID))
    }

    func testCoordinatorEnableDisableAndSameDayReenableDeduplicatesElapsedPerek() async throws {
        let fixture = try makePreferenceStore()
        defer { fixture.cleanup() }
        let clock = JerusalemHebrewClock(timeZone: jerusalemZone)
        var currentNow = makeDate(year: 2026, month: 6, day: 14, hour: 8, minute: 0)
        let catalog = makeCatalog(startingAt: currentNow, days: 10)
        let scheduler = RecordingReminderScheduler()
        let coordinator = DailyPerekReminderCoordinator(
            scheduler: scheduler,
            preferences: fixture.preferences,
            stateStore: fixture.store,
            catalogProvider: { catalog },
            now: { currentNow },
            deviceTimeZone: { self.jerusalemZone },
            jerusalemClock: clock
        )

        let enabled = await coordinator.setEnabled(true)
        XCTAssertEqual(enabled, .enabled)
        XCTAssertTrue(fixture.preferences.load().dailyPerekReminderEnabled)
        let firstBatch = await scheduler.scheduleCalls.last
        XCTAssertEqual(firstBatch?.first?.perekID, 1)

        // Advance past today's 10:00 reminder but before tzeit, then disable & re-enable.
        currentNow = makeDate(year: 2026, month: 6, day: 14, hour: 12, minute: 0)
        let disabled = await coordinator.setEnabled(false)
        XCTAssertEqual(disabled, .disabled)
        XCTAssertFalse(fixture.preferences.load().dailyPerekReminderEnabled)

        let reenabled = await coordinator.setEnabled(true)
        XCTAssertEqual(reenabled, .enabled)
        let secondBatch = await scheduler.scheduleCalls.last
        XCTAssertFalse(secondBatch?.contains { $0.perekID == 1 } ?? true)
    }

    func testCoordinatorDeniedPermissionAndScheduleFailureRollBackPreference() async throws {
        let fixture = try makePreferenceStore()
        defer { fixture.cleanup() }
        let clock = JerusalemHebrewClock(timeZone: jerusalemZone)
        let now = makeDate(year: 2026, month: 6, day: 14, hour: 8, minute: 0)
        let catalog = makeCatalog(startingAt: now, days: 10)

        let deniedScheduler = RecordingReminderScheduler(permission: .notDetermined, requestedPermission: .denied)
        let deniedCoordinator = DailyPerekReminderCoordinator(
            scheduler: deniedScheduler,
            preferences: fixture.preferences,
            stateStore: fixture.store,
            catalogProvider: { catalog },
            now: { now },
            deviceTimeZone: { self.jerusalemZone },
            jerusalemClock: clock
        )
        let deniedResult = await deniedCoordinator.setEnabled(true)
        XCTAssertEqual(deniedResult, .permissionDenied)
        XCTAssertFalse(fixture.preferences.load().dailyPerekReminderEnabled)

        let failingScheduler = RecordingReminderScheduler(permission: .granted)
        await failingScheduler.setFailSchedule(true)
        let failingCoordinator = DailyPerekReminderCoordinator(
            scheduler: failingScheduler,
            preferences: fixture.preferences,
            stateStore: fixture.store,
            catalogProvider: { catalog },
            now: { now },
            deviceTimeZone: { self.jerusalemZone },
            jerusalemClock: clock
        )
        let failedResult = await failingCoordinator.setEnabled(true)
        XCTAssertEqual(failedResult, .failed)
        XCTAssertFalse(fixture.preferences.load().dailyPerekReminderEnabled)
        let rollbackCancels = await failingScheduler.cancelPendingCount
        XCTAssertGreaterThanOrEqual(rollbackCancels, 1)
    }

    func testCoordinatorPurgesExpiredDeliveredAndHandlesRevokedPermissionAndTimeZoneChange() async throws {
        let fixture = try makePreferenceStore()
        defer { fixture.cleanup() }
        let clock = JerusalemHebrewClock(timeZone: jerusalemZone)
        var currentNow = makeDate(year: 2026, month: 6, day: 14, hour: 8, minute: 0)
        let catalog = makeCatalog(startingAt: currentNow, days: 10)
        let scheduler = RecordingReminderScheduler(permission: .granted)
        let coordinator = DailyPerekReminderCoordinator(
            scheduler: scheduler,
            preferences: fixture.preferences,
            stateStore: fixture.store,
            catalogProvider: { catalog },
            now: { currentNow },
            deviceTimeZone: { self.jerusalemZone },
            jerusalemClock: clock
        )

        _ = await coordinator.setEnabled(true)
        await coordinator.systemTimeOrTimeZoneDidChange()
        let scheduleCountAfterTZ = await scheduler.scheduleCalls.count
        XCTAssertEqual(scheduleCountAfterTZ, 2)

        // Advance past day 1's tzeit so day 1's delivered notification expires.
        currentNow = makeDate(year: 2026, month: 6, day: 14, hour: 23, minute: 30)
        await coordinator.applyEnabledPreference()
        let removed = await scheduler.removedDeliveredIdentifiers.flatMap { $0 }
        XCTAssertTrue(removed.contains(DailyPerekReminderPlanner.notificationIdentifier(forPerekID: 1)))

        // Revoking OS permission keeps the opt-in preference without rescheduling,
        // and re-granting OS permission automatically reschedules on the next foreground.
        await scheduler.setPermission(.denied)
        await coordinator.applyEnabledPreference()
        XCTAssertTrue(fixture.preferences.load().dailyPerekReminderEnabled)
        let countWhileDenied = await scheduler.scheduleCalls.count
        XCTAssertEqual(countWhileDenied, 2)

        await scheduler.setPermission(.granted)
        await coordinator.applyEnabledPreference()
        let countAfterRegained = await scheduler.scheduleCalls.count
        XCTAssertEqual(countAfterRegained, 3)
    }

    func testOptOutDuringInFlightRefreshCancelsNewlyScheduledReminders() async throws {
        let fixture = try makePreferenceStore()
        defer { fixture.cleanup() }
        var snapshot = fixture.preferences.load()
        snapshot.dailyPerekReminderEnabled = true
        fixture.preferences.save(snapshot)

        let scheduler = RecordingReminderScheduler(permission: .granted)
        let now = makeDate(year: 2026, month: 6, day: 14, hour: 9, minute: 0)
        let catalog = makeCatalog(startingAt: now, days: 10)
        let gate = AsyncGate()

        let coordinator = DailyPerekReminderCoordinator(
            scheduler: scheduler,
            preferences: fixture.preferences,
            stateStore: fixture.store,
            catalogProvider: {
                await gate.enterAndWait()
                return catalog
            },
            now: { now },
            deviceTimeZone: { self.jerusalemZone }
        )

        let refreshTask = Task {
            await coordinator.applyEnabledPreference()
        }
        await gate.waitUntilEntered()
        let disableResult = await coordinator.setEnabled(false)
        XCTAssertEqual(disableResult, .disabled)
        await gate.release()
        _ = await refreshTask.value

        let scheduledCount = await scheduler.scheduleCalls.count
        XCTAssertEqual(scheduledCount, 0)
        XCTAssertFalse(fixture.preferences.load().dailyPerekReminderEnabled)
    }

    func testNotificationCenterBridgeBuffersColdStartTapAndIgnoresForeignAndExpiredNotifications() async {
        let now = makeDate(year: 2026, month: 6, day: 15, hour: 21, minute: 0)
        let bridge = DailyPerekNotificationCenterBridge(now: { now })
        let validID = DailyPerekReminderPlanner.notificationIdentifier(forPerekID: 42)
        XCTAssertFalse(bridge.handleNotificationTap(identifier: "other-id", userInfo: ["url": "/929/42"]))
        // Expired reminder (expiresAt <= now) must be ignored so yesterday's perek is not opened.
        XCTAssertFalse(
            bridge.handleNotificationTap(
                identifier: validID,
                userInfo: [
                    "url": "/929/41",
                    "expiresAt": now.addingTimeInterval(-60).timeIntervalSince1970
                ]
            )
        )
        XCTAssertTrue(
            bridge.handleNotificationTap(
                identifier: validID,
                userInfo: [
                    "url": "/929/42",
                    "expiresAt": now.addingTimeInterval(3600).timeIntervalSince1970
                ]
            )
        )

        let expectation = XCTestExpectation(description: "Replays buffered daily-perek URL")
        let box = URLBox()
        bridge.attachHandler { url in
            box.url = url
            expectation.fulfill()
        }
        await fulfillment(of: [expectation], timeout: 2)
        XCTAssertEqual(box.url.flatMap(DeepLinkParser.parseAppLink), AppLinkTarget(perekID: 42))
    }

    private func makePreferenceStore() throws -> ReminderStoreFixture {
        let suite = "daily-reminder-coord-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let store = UserDefaultsPreferenceStore(defaults: defaults)
        return ReminderStoreFixture(
            store: store,
            preferences: ShellPreferences(store: store),
            cleanup: { defaults.removePersistentDomain(forName: suite) }
        )
    }

    private func makeDate(year: Int, month: Int, day: Int, hour: Int, minute: Int) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = jerusalemZone
        return calendar.date(
            from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)
        ) ?? Date()
    }

    private func makeCatalog(startingAt start: Date, days: Int) -> PerekCatalog {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = jerusalemZone
        let baseDay = calendar.startOfDay(for: start)
        var entries: [PerekCatalogEntry] = []
        var scheduleEntries: [PerekScheduleEntry] = []
        var nextPerekID = 1
        for offset in 0..<days {
            guard let date = calendar.date(byAdding: .day, value: offset, to: baseDay) else { continue }
            let weekday = calendar.component(.weekday, from: date)
            // Skip Friday (6) and Saturday (7) to exercise non-study day filtering.
            if weekday == 6 || weekday == 7 { continue }
            let dateNumber = JerusalemHebrewClock(
                now: { date.addingTimeInterval(36_000) },
                timeZone: jerusalemZone
            ).todayDateNumber()
            let dateText = String(format: "%08d", dateNumber)
            entries.append(
                PerekCatalogEntry(
                    perekID: nextPerekID,
                    seferID: 1,
                    seferName: "בראשית",
                    seferTanahUsName: "בראשית",
                    perekNumber: nextPerekID,
                    additional: nil,
                    header: "פרק \(nextPerekID)",
                    date: dateText,
                    hebrewDate: "א תשרי",
                    hebrewDateNumeric: dateNumber,
                    tseit: "20:00:00"
                )
            )
            if let scheduleEntry = PerekScheduleEntry(perekID: nextPerekID, cycle: 3, dateText: dateText) {
                scheduleEntries.append(scheduleEntry)
            }
            nextPerekID += 1
        }
        return PerekCatalog(entries: entries, schedule: PerekSchedule(entries: scheduleEntries), displayCycle: 3)
    }
}

private final class URLBox: @unchecked Sendable {
    var url: URL?
}

private actor AsyncGate {
    private var entered = false
    private var released = false
    private var enteredContinuations: [CheckedContinuation<Void, Never>] = []
    private var releaseContinuations: [CheckedContinuation<Void, Never>] = []

    func enterAndWait() async {
        entered = true
        for continuation in enteredContinuations {
            continuation.resume()
        }
        enteredContinuations.removeAll()
        if !released {
            await withCheckedContinuation { continuation in
                releaseContinuations.append(continuation)
            }
        }
    }

    func waitUntilEntered() async {
        if !entered {
            await withCheckedContinuation { continuation in
                enteredContinuations.append(continuation)
            }
        }
    }

    func release() {
        released = true
        for continuation in releaseContinuations {
            continuation.resume()
        }
        releaseContinuations.removeAll()
    }
}
