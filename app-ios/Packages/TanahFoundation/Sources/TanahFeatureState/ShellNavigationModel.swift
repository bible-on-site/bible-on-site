import Foundation

public enum ReaderKind: String, Codable, Equatable, Sendable {
    case calendar
    case parasha
    case masora
    case moed
}

public enum ShellRoute: Codable, Equatable, Sendable {
    case preferences
    case bookmarks
    case search
    case index
    case calendar
    case parashaList
    case masora
    case moadim
    case tanahpedia
    case authors
    case authorDetail(authorID: Int, authorName: String?)
    case articleDetail(articleID: Int, perekID: Int?, searchPhrase: String?)
    case dailyBulletin
    case contact
    case donations
    case terms
    case calendarReader(ReaderTarget)
    case parashaReader(ReaderTarget)
    case masoraReader(ReaderTarget)
    case moedReader(ReaderTarget)

    public var isReader: Bool {
        switch self {
        case .calendarReader, .parashaReader, .masoraReader, .moedReader:
            return true
        default:
            return false
        }
    }

    public var routeName: String {
        switch self {
        case .preferences: return "homePreferences"
        case .bookmarks: return "bookmarks"
        case .search: return "homeSearch"
        case .index: return "homeIndex"
        case .calendar: return "calendar"
        case .parashaList: return "parashaList"
        case .masora: return "masora"
        case .moadim: return "moadim"
        case .tanahpedia: return "tanahpedia"
        case .authors: return "authors"
        case .authorDetail: return "authorDetail"
        case .articleDetail: return "articleDetail"
        case .dailyBulletin: return "dailyBulletin"
        case .contact: return "contact"
        case .donations: return "donations"
        case .terms: return "terms"
        case .calendarReader: return "calendarReader"
        case .parashaReader: return "parashaReader"
        case .masoraReader: return "masoraReader"
        case .moedReader: return "moedReader"
        }
    }

    public var readerTarget: ReaderTarget? {
        switch self {
        case .calendarReader(let target), .parashaReader(let target),
            .masoraReader(let target), .moedReader(let target):
            return target
        default:
            return nil
        }
    }

    public var readerKind: ReaderKind? {
        switch self {
        case .calendarReader:
            return .calendar
        case .parashaReader:
            return .parasha
        case .masoraReader:
            return .masora
        case .moedReader:
            return .moed
        default:
            return nil
        }
    }

    /// Native navigation-bar title for the route, in the app's Hebrew copy.
    public var navigationTitle: String {
        switch self {
        case .preferences: return "העדפות"
        case .bookmarks: return "סימניות"
        case .search: return "חיפוש"
        case .index: return "ניווט בתנ\"ך"
        case .calendar: return "לוח לימוד יומי"
        case .parashaList: return "פרשה על הפרק"
        case .masora: return "מסורה על הפרק"
        case .moadim: return "מועדים על הפרק"
        case .tanahpedia: return "תנכפדיה"
        case .authors: return "הרבנים הכותבים"
        case .authorDetail(_, let authorName): return authorName ?? "מאמרי הרב"
        case .articleDetail: return "מאמר"
        case .dailyBulletin: return "עלון יומי"
        case .contact: return "יצירת קשר"
        case .donations: return "תרומות"
        case .terms: return "תנאי שימוש ופרטיות"
        case .calendarReader, .parashaReader, .masoraReader, .moedReader:
            return "תנ\"ך על הפרק"
        }
    }
}

public enum ShellNavigationCommand: Equatable, Sendable {
    case push(ShellRoute)
    case replaceWithRoot(ShellRoute)
    case pop
    case popToRoot
    case openAppLink(AppLinkTarget)
}

/// Interactive-pop admission shared by UIKit's gesture delegate and the
/// UI-test readiness probe. The probe must never pass while the real gesture
/// would still veto the swipe.
public enum ShellInteractivePopEligibility {
    public static func isEligible(
        controllerCount: Int,
        hasActiveTransition: Bool,
        navigationInFlight: Bool
    ) -> Bool {
        controllerCount > 1
            && isIdle(
                hasActiveTransition: hasActiveTransition,
                navigationInFlight: navigationInFlight
            )
    }

    /// Whether UIKit and the shell command lane have both settled enough for a new user interaction.
    public static func isIdle(
        hasActiveTransition: Bool,
        navigationInFlight: Bool
    ) -> Bool {
        !hasActiveTransition && !navigationInFlight
    }
}

public enum ShellNavigationAdmissionAction: Equatable, Sendable {
    case performed
    case absorbed
    case queued
    case deferredUntilStartup
    case completedWithoutTransition
}

public struct ShellNavigationAdmission: Equatable, Sendable {
    public let action: ShellNavigationAdmissionAction
    public let generation: Int?

    public init(action: ShellNavigationAdmissionAction, generation: Int?) {
        self.action = action
        self.generation = generation
    }
}

/// Latest undelivered pasuk scroll requested through an app link. The
/// sequence is monotonic so repeating even the identical link is observably
/// fresh instead of collapsing into route equality.
public struct PasukLinkCommand: Equatable, Sendable {
    public let perekID: Int
    public let pasukNumber: Int
    public let sequence: Int

    public init(perekID: Int, pasukNumber: Int, sequence: Int) {
        self.perekID = perekID
        self.pasukNumber = pasukNumber
        self.sequence = sequence
    }
}

public struct ShellNavigationState: Equatable, Sendable {
    public let startupComplete: Bool
    public let stack: [ShellRoute]
    public let navigationInFlight: Bool
    public let currentGeneration: Int?
    public let pendingAppLink: AppLinkTarget?
    public let pasukLinkCommand: PasukLinkCommand?

    public init(
        startupComplete: Bool,
        stack: [ShellRoute],
        navigationInFlight: Bool,
        currentGeneration: Int?,
        pendingAppLink: AppLinkTarget?,
        pasukLinkCommand: PasukLinkCommand? = nil
    ) {
        self.startupComplete = startupComplete
        self.stack = stack
        self.navigationInFlight = navigationInFlight
        self.currentGeneration = currentGeneration
        self.pendingAppLink = pendingAppLink
        self.pasukLinkCommand = pasukLinkCommand
    }
}
