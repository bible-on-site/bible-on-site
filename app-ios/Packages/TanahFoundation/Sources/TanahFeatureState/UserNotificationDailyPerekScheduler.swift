import Foundation
import UserNotifications

/// Production `UNUserNotificationCenter` implementation of `DailyPerekReminderScheduling`.
public final class UserNotificationDailyPerekScheduler: DailyPerekReminderScheduling, @unchecked Sendable {
    private let centerProvider: @Sendable () -> UNUserNotificationCenter

    public init(centerProvider: @escaping @Sendable () -> UNUserNotificationCenter = { .current() }) {
        self.centerProvider = centerProvider
    }

    public var isSupported: Bool { true }

    public func permissionState() async -> DailyReminderPermissionState {
        let settings = await centerProvider().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral:
            return .granted
        case .denied:
            return .denied
        case .notDetermined:
            return .notDetermined
        @unknown default:
            return .notDetermined
        }
    }

    public func requestPermission() async -> DailyReminderPermissionState {
        do {
            let granted = try await centerProvider().requestAuthorization(options: [.alert, .badge, .sound])
            return granted ? .granted : .denied
        } catch {
            return .denied
        }
    }

    public func schedule(_ reminders: [PlannedDailyPerekReminder]) async throws {
        try await cancelPending()
        let center = centerProvider()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .autoupdatingCurrent

        for reminder in reminders {
            let content = UNMutableNotificationContent()
            content.title = reminder.title
            content.body = reminder.body
            content.sound = .default
            content.threadIdentifier = DailyPerekReminderPlanner.threadIdentifier
            content.userInfo = [
                "url": reminder.urlString,
                "perekId": reminder.perekID,
                "expiresAt": reminder.expiresAt.timeIntervalSince1970
            ]
            let components = calendar.dateComponents(
                [.year, .month, .day, .hour, .minute, .second],
                from: reminder.notifyAt
            )
            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            let request = UNNotificationRequest(
                identifier: reminder.identifier,
                content: content,
                trigger: trigger
            )
            try await center.add(request)
        }
    }

    public func cancelPending() async throws {
        let center = centerProvider()
        let pending = await center.pendingNotificationRequests()
        let identifiers = pending.map(\.identifier).filter(DailyPerekReminderPlanner.isDailyPerekNotificationIdentifier)
        if !identifiers.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: identifiers)
        }
    }

    public func cancelAll() async throws {
        try await cancelPending()
        let center = centerProvider()
        let delivered = await center.deliveredNotifications()
        let identifiers =
            delivered
            .map(\.request.identifier)
            .filter(DailyPerekReminderPlanner.isDailyPerekNotificationIdentifier)
        if !identifiers.isEmpty {
            center.removeDeliveredNotifications(withIdentifiers: identifiers)
        }
    }

    public func removeDelivered(identifiers: [String]) async {
        let owned = identifiers.filter(DailyPerekReminderPlanner.isDailyPerekNotificationIdentifier)
        guard !owned.isEmpty else {
            return
        }
        centerProvider().removeDeliveredNotifications(withIdentifiers: owned)
    }
}

/// Captures daily-perek notification taps (including cold-start taps before
/// SwiftUI attaches its view model) and presents foreground reminders.
public final class DailyPerekNotificationCenterBridge: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    public static let shared = DailyPerekNotificationCenterBridge()

    private let lock = NSLock()
    private let now: @Sendable () -> Date
    private var pendingLaunchURL: URL?
    private var tapHandler: (@MainActor @Sendable (URL) -> Void)?

    public init(now: @escaping @Sendable () -> Date = { Date() }) {
        self.now = now
        super.init()
    }

    public func install(on center: UNUserNotificationCenter = .current()) {
        center.delegate = self
    }

    public func attachHandler(_ handler: @escaping @MainActor @Sendable (URL) -> Void) {
        let replayURL: URL?
        lock.lock()
        tapHandler = handler
        replayURL = pendingLaunchURL
        pendingLaunchURL = nil
        lock.unlock()

        if let replayURL {
            Task { @MainActor in
                handler(replayURL)
            }
        }
    }

    public func handleNotificationTap(identifier: String, userInfo: [AnyHashable: Any]) -> Bool {
        guard DailyPerekReminderPlanner.isDailyPerekNotificationIdentifier(identifier),
            let url = DailyPerekReminderPlanner.reminderURL(from: userInfo["url"] as? String)
        else {
            return false
        }
        if let expiresAtSeconds = (userInfo["expiresAt"] as? NSNumber)?.doubleValue,
            Date(timeIntervalSince1970: expiresAtSeconds) <= now()
        {
            return false
        }
        let handler: (@MainActor @Sendable (URL) -> Void)?
        lock.lock()
        handler = tapHandler
        if handler == nil {
            pendingLaunchURL = url
        }
        lock.unlock()

        if let handler {
            Task { @MainActor in
                handler(url)
            }
        }
        return true
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        if DailyPerekReminderPlanner.isDailyPerekNotificationIdentifier(notification.request.identifier) {
            completionHandler([.banner, .list, .sound])
        } else {
            completionHandler([])
        }
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            _ = handleNotificationTap(
                identifier: response.notification.request.identifier,
                userInfo: response.notification.request.content.userInfo
            )
        }
        completionHandler()
    }
}

/// Deterministic scheduler used by UI tests to exercise granted, denied, and
/// failure reminder paths without triggering SpringBoard permission sheets.
public actor StubDailyPerekReminderScheduler: DailyPerekReminderScheduling {
    public enum Mode: String, Sendable {
        case granted
        case denied
        case failed
    }

    private enum StubError: Error {
        case forcedFailure
    }

    private let mode: Mode
    private var scheduled: [PlannedDailyPerekReminder] = []

    public init(mode: Mode) {
        self.mode = mode
    }

    public nonisolated var isSupported: Bool { true }

    public func permissionState() async -> DailyReminderPermissionState {
        mode == .denied ? .denied : .granted
    }

    public func requestPermission() async -> DailyReminderPermissionState {
        mode == .denied ? .denied : .granted
    }

    public func schedule(_ reminders: [PlannedDailyPerekReminder]) async throws {
        if mode == .failed {
            throw StubError.forcedFailure
        }
        scheduled = reminders
    }

    public func cancelPending() async throws {
        scheduled = []
    }

    public func cancelAll() async throws {
        scheduled = []
    }

    public func removeDelivered(identifiers: [String]) async {}
}
