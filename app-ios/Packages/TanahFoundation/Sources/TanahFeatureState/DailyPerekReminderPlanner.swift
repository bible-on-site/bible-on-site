import Foundation

/// One local daily-perek reminder fully resolved from the bundled learning schedule.
public struct PlannedDailyPerekReminder: Codable, Equatable, Sendable {
    public let notificationID: Int
    public let identifier: String
    public let perekID: Int
    public let title: String
    public let body: String
    public let urlString: String
    public let notifyAt: Date
    public let expiresAt: Date

    public init(
        notificationID: Int,
        identifier: String,
        perekID: Int,
        title: String,
        body: String,
        urlString: String,
        notifyAt: Date,
        expiresAt: Date
    ) {
        self.notificationID = notificationID
        self.identifier = identifier
        self.perekID = perekID
        self.title = title
        self.body = body
        self.urlString = urlString
        self.notifyAt = notifyAt
        self.expiresAt = expiresAt
    }
}

/// Pure planner for the rolling local daily-perek reminder window.
/// Delivery is at 10:00 in the device's current time zone; the learning day
/// itself remains the Jerusalem/tzeit-aware schedule day used by the app.
public enum DailyPerekReminderPlanner {
    public static let notificationIDBase = 420_000
    public static let notificationIdentifierPrefix = "daily-perek-"
    public static let threadIdentifier = "daily-perek"
    public static let maxReminderCount = 48
    public static let scanDays = 160
    public static let reminderHour = 10
    public static let reminderMinute = 0
    public static let notificationTitle = "הפרק היומי - תנ\"ך על הפרק"

    public static func notificationIdentifier(forPerekID perekID: Int) -> String {
        "\(notificationIdentifierPrefix)\(notificationIDBase + perekID)"
    }

    public static func isDailyPerekNotificationIdentifier(_ identifier: String) -> Bool {
        guard identifier.hasPrefix(notificationIdentifierPrefix),
            let id = Int(identifier.dropFirst(notificationIdentifierPrefix.count))
        else {
            return false
        }
        return id > notificationIDBase && id <= notificationIDBase + PerekSchedule.perakimPerCycle
    }

    /// Resolves a notification payload URL (`/929/{perekId}`, `tanah929://929/{perekId}`,
    /// or site URL) to a deep-link URL accepted by `DeepLinkParser.parseAppLink`.
    public static func reminderURL(from urlString: String?) -> URL? {
        guard let trimmed = urlString?.trimmingCharacters(in: .whitespacesAndNewlines),
            !trimmed.isEmpty
        else {
            return nil
        }
        if let direct = URL(string: trimmed), DeepLinkParser.parseAppLink(direct) != nil {
            return direct
        }
        if let siteURL = DeepLinkParser.resolveSiteURL(trimmed), DeepLinkParser.parseAppLink(siteURL) != nil {
            return siteURL
        }
        return nil
    }

    public static func build(
        catalog: PerekCatalog,
        now: Date,
        deviceTimeZone: TimeZone,
        jerusalemClock: JerusalemHebrewClock = JerusalemHebrewClock(),
        alreadyRemindedPerekIDs: Set<Int> = []
    ) -> [PlannedDailyPerekReminder] {
        var deviceCalendar = Calendar(identifier: .gregorian)
        deviceCalendar.timeZone = deviceTimeZone
        let localStartOfToday = deviceCalendar.startOfDay(for: now)
        var reminders: [PlannedDailyPerekReminder] = []
        reminders.reserveCapacity(maxReminderCount)
        var scheduledPerekIDs = alreadyRemindedPerekIDs

        for dayOffset in 0..<scanDays where reminders.count < maxReminderCount {
            guard let localDay = deviceCalendar.date(byAdding: .day, value: dayOffset, to: localStartOfToday),
                let notifyAt = reminderDate(on: localDay, calendar: deviceCalendar),
                notifyAt > now
            else {
                continue
            }

            let dateNumber = jerusalemClock.tzeitAwareHebrewParts(at: notifyAt).number
            guard let day = try? catalog.schedule.resolveDay(dateNumber),
                day.status == .study,
                let perekID = day.perekID,
                (1...PerekSchedule.perakimPerCycle).contains(perekID),
                scheduledPerekIDs.insert(perekID).inserted
            else {
                continue
            }

            let expiresAt = jerusalemClock.nextTzeit(after: notifyAt)
            let source = catalog.perek(perekID)?.source ?? "פרק \(perekID)"
            reminders.append(
                PlannedDailyPerekReminder(
                    notificationID: notificationIDBase + perekID,
                    identifier: notificationIdentifier(forPerekID: perekID),
                    perekID: perekID,
                    title: notificationTitle,
                    body: "הפרק של היום: \(source)",
                    urlString: "/929/\(perekID)",
                    notifyAt: notifyAt,
                    expiresAt: expiresAt
                )
            )
        }
        return reminders
    }

    private static func reminderDate(on localDay: Date, calendar: Calendar) -> Date? {
        var components = calendar.dateComponents([.year, .month, .day], from: localDay)
        components.hour = reminderHour
        components.minute = reminderMinute
        components.second = 0
        return calendar.date(from: components)
    }
}
