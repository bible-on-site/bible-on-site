import Foundation
import TanahPlatform

public enum DailyReminderPermissionState: String, Equatable, Sendable {
    case notDetermined
    case granted
    case denied
    case unsupported
}

public enum DailyReminderToggleResult: Equatable, Sendable {
    case enabled
    case disabled
    case permissionDenied
    case unsupported
    case failed
}

public enum DailyReminderAlert: Equatable, Sendable {
    case permissionDenied
    case failed
}

/// Platform boundary for scheduling local daily-perek notifications.
public protocol DailyPerekReminderScheduling: Sendable {
    var isSupported: Bool { get }
    func permissionState() async -> DailyReminderPermissionState
    func requestPermission() async -> DailyReminderPermissionState
    func schedule(_ reminders: [PlannedDailyPerekReminder]) async throws
    func cancelPending() async throws
    func cancelAll() async throws
    func removeDelivered(identifiers: [String]) async
}

/// One reminder occurrence carried across rolling-window rebuilds so restarts
/// and refreshes do not re-schedule a learning day whose reminder already fired.
public struct DailyPerekReminderOccurrence: Codable, Equatable, Sendable {
    public let perekID: Int
    public let notifyAt: Date
    public let expiresAt: Date

    public init(perekID: Int, notifyAt: Date, expiresAt: Date) {
        self.perekID = perekID
        self.notifyAt = notifyAt
        self.expiresAt = expiresAt
    }
}

/// Offline local daily-perek reminder lifecycle coordinator.
public actor DailyPerekReminderCoordinator {
    public static let scheduledOccurrencesKey = "reminder.scheduled_occurrences"
    public static let cancelPendingKey = "reminder.cancel_pending"
    public static let rollbackCancelPendingKey = "reminder.rollback_cancel_pending"

    private let scheduler: any DailyPerekReminderScheduling
    private let preferences: ShellPreferences
    private let stateStore: any KeyValuePreferenceStoring
    private let catalogProvider: @Sendable () async throws -> PerekCatalog
    private let now: @Sendable () -> Date
    private let deviceTimeZone: @Sendable () -> TimeZone
    private let jerusalemClock: JerusalemHebrewClock
    private let diagnosticLogger: DiagnosticLogger

    private var appliedThisLaunch = false
    private var scheduledTimeZoneIdentifier: String?
    private var lastObservedPermission: DailyReminderPermissionState?
    private var lastScheduledWindow: [PlannedDailyPerekReminder] = []
    private var optOutVersion = 0

    public init(
        scheduler: any DailyPerekReminderScheduling,
        preferences: ShellPreferences,
        stateStore: any KeyValuePreferenceStoring,
        catalogProvider: @escaping @Sendable () async throws -> PerekCatalog,
        now: @escaping @Sendable () -> Date = { Date() },
        deviceTimeZone: @escaping @Sendable () -> TimeZone = { .autoupdatingCurrent },
        jerusalemClock: JerusalemHebrewClock = JerusalemHebrewClock(),
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.scheduler = scheduler
        self.preferences = preferences
        self.stateStore = stateStore
        self.catalogProvider = catalogProvider
        self.now = now
        self.deviceTimeZone = deviceTimeZone
        self.jerusalemClock = jerusalemClock
        self.diagnosticLogger = diagnosticLogger
    }

    public nonisolated var isSupported: Bool {
        scheduler.isSupported
    }

    public func lastScheduledReminders() -> [PlannedDailyPerekReminder] {
        lastScheduledWindow
    }

    public func setEnabled(_ enabled: Bool) async -> DailyReminderToggleResult {
        guard scheduler.isSupported else {
            return .unsupported
        }
        return enabled ? await enable() : await disable()
    }

    public func applyEnabledPreference(forceRefresh: Bool = false) async {
        guard scheduler.isSupported else {
            return
        }
        let startingOptOutVersion = optOutVersion
        await purgeExpiredDeliveredOccurrences()
        guard optOutVersion == startingOptOutVersion,
            preferences.load().dailyPerekReminderEnabled
        else {
            await flushPendingCancels()
            return
        }
        let currentTimeZoneID = deviceTimeZone().identifier
        let permission = await scheduler.permissionState()
        guard optOutVersion == startingOptOutVersion else {
            return
        }
        guard permission == .granted else {
            lastObservedPermission = permission
            return
        }
        let permissionRegained =
            lastObservedPermission == .denied || lastObservedPermission == .notDetermined
        lastObservedPermission = permission
        if appliedThisLaunch,
            !forceRefresh,
            currentTimeZoneID == scheduledTimeZoneIdentifier,
            !permissionRegained
        {
            return
        }
        do {
            let scheduled = try await scheduleCurrentWindow(expectedOptOutVersion: startingOptOutVersion)
            if scheduled {
                appliedThisLaunch = true
                scheduledTimeZoneIdentifier = currentTimeZoneID
            }
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "daily-reminders",
                action: "apply-preference",
                detail: "keep-opt-in"
            )
        }
    }

    public func systemTimeOrTimeZoneDidChange() async {
        appliedThisLaunch = false
        await applyEnabledPreference(forceRefresh: true)
    }

    private func enable() async -> DailyReminderToggleResult {
        let startingOptOutVersion = optOutVersion
        var permission = await scheduler.permissionState()
        if permission == .notDetermined {
            permission = await scheduler.requestPermission()
        }
        guard optOutVersion == startingOptOutVersion else {
            return .disabled
        }
        switch permission {
        case .denied:
            lastObservedPermission = .denied
            return .permissionDenied
        case .unsupported:
            lastObservedPermission = .unsupported
            return .unsupported
        case .notDetermined:
            lastObservedPermission = .notDetermined
            return .permissionDenied
        case .granted:
            break
        }
        do {
            let scheduled = try await scheduleCurrentWindow(expectedOptOutVersion: startingOptOutVersion)
            guard scheduled, optOutVersion == startingOptOutVersion else {
                return .disabled
            }
            saveEnabledPreference(true)
            appliedThisLaunch = true
            scheduledTimeZoneIdentifier = deviceTimeZone().identifier
            lastObservedPermission = .granted
            return .enabled
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "daily-reminders",
                action: "enable",
                detail: "scheduling-failed"
            )
            return .failed
        }
    }

    private func disable() async -> DailyReminderToggleResult {
        optOutVersion += 1
        saveEnabledPreference(false)
        appliedThisLaunch = false
        lastScheduledWindow = []
        await cancelWithRetryMarker(markerKey: Self.cancelPendingKey, cancelDelivered: true)
        return .disabled
    }

    private func saveEnabledPreference(_ enabled: Bool) {
        var snapshot = preferences.load()
        guard snapshot.dailyPerekReminderEnabled != enabled else {
            return
        }
        snapshot.dailyPerekReminderEnabled = enabled
        preferences.save(snapshot)
    }

    private func scheduleCurrentWindow(expectedOptOutVersion: Int) async throws -> Bool {
        let catalog = try await catalogProvider()
        guard optOutVersion == expectedOptOutVersion else {
            return false
        }
        let currentNow = now()
        let history = readOccurrenceHistory()
        let elapsedOccurrences = history.filter { $0.notifyAt <= currentNow && $0.expiresAt > currentNow }
        let reminders = DailyPerekReminderPlanner.build(
            catalog: catalog,
            now: currentNow,
            deviceTimeZone: deviceTimeZone(),
            jerusalemClock: jerusalemClock,
            alreadyRemindedPerekIDs: Set(elapsedOccurrences.map(\.perekID))
        )
        do {
            try await scheduler.schedule(reminders)
            guard optOutVersion == expectedOptOutVersion else {
                await cancelWithRetryMarker(markerKey: Self.cancelPendingKey, cancelDelivered: true)
                return false
            }
            lastScheduledWindow = reminders
            let occurrences =
                (elapsedOccurrences
                + reminders.map {
                    DailyPerekReminderOccurrence(
                        perekID: $0.perekID,
                        notifyAt: $0.notifyAt,
                        expiresAt: $0.expiresAt
                    )
                })
                .sorted { $0.notifyAt < $1.notifyAt }
            writeOccurrenceHistory(occurrences)
            stateStore.setString(nil, forKey: Self.cancelPendingKey)
            stateStore.setString(nil, forKey: Self.rollbackCancelPendingKey)
            return true
        } catch {
            await cancelWithRetryMarker(markerKey: Self.rollbackCancelPendingKey, cancelDelivered: false)
            throw error
        }
    }
}

extension DailyPerekReminderCoordinator {
    private func cancelWithRetryMarker(markerKey: String, cancelDelivered: Bool) async {
        stateStore.setString("1", forKey: markerKey)
        do {
            if cancelDelivered {
                try await scheduler.cancelAll()
            } else {
                try await scheduler.cancelPending()
            }
            retainElapsedOccurrences()
            stateStore.setString(nil, forKey: markerKey)
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "daily-reminders",
                action: "cancel",
                detail: "deferred"
            )
        }
    }

    private func flushPendingCancels() async {
        await flushPendingCancel(markerKey: Self.cancelPendingKey, cancelDelivered: true)
        await flushPendingCancel(markerKey: Self.rollbackCancelPendingKey, cancelDelivered: false)
    }

    private func flushPendingCancel(markerKey: String, cancelDelivered: Bool) async {
        guard stateStore.stringIfPresent(forKey: markerKey) == "1" else {
            return
        }
        do {
            if cancelDelivered {
                try await scheduler.cancelAll()
            } else {
                try await scheduler.cancelPending()
            }
            stateStore.setString(nil, forKey: markerKey)
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "daily-reminders",
                action: "flush-cancel",
                detail: "retry-next-launch"
            )
        }
    }

    private func purgeExpiredDeliveredOccurrences() async {
        let currentNow = now()
        let history = readOccurrenceHistory()
        let expired = history.filter { $0.expiresAt <= currentNow }
        guard !expired.isEmpty else {
            return
        }
        let identifiers = expired.map { DailyPerekReminderPlanner.notificationIdentifier(forPerekID: $0.perekID) }
        await scheduler.removeDelivered(identifiers: identifiers)
        let active = history.filter { $0.expiresAt > currentNow }
        writeOccurrenceHistory(active)
    }

    private func retainElapsedOccurrences() {
        let currentNow = now()
        let elapsed = readOccurrenceHistory().filter { $0.notifyAt <= currentNow && $0.expiresAt > currentNow }
        writeOccurrenceHistory(elapsed)
    }

    private func readOccurrenceHistory() -> [DailyPerekReminderOccurrence] {
        guard let raw = stateStore.stringIfPresent(forKey: Self.scheduledOccurrencesKey),
            let data = raw.data(using: .utf8),
            let decoded = try? JSONDecoder().decode([DailyPerekReminderOccurrence].self, from: data)
        else {
            return []
        }
        return decoded
    }

    private func writeOccurrenceHistory(_ occurrences: [DailyPerekReminderOccurrence]) {
        guard !occurrences.isEmpty,
            let data = try? JSONEncoder().encode(occurrences),
            let raw = String(data: data, encoding: .utf8)
        else {
            stateStore.setString(nil, forKey: Self.scheduledOccurrencesKey)
            return
        }
        stateStore.setString(raw, forKey: Self.scheduledOccurrencesKey)
    }
}
