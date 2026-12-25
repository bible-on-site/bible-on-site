import Foundation

public enum ReaderKind: String, Codable, Equatable, Sendable {
    case calendar
    case parasha
    case masora
    case moed
}

public enum ShellRoute: Codable, Equatable, Sendable {
    case preferences
    case search
    case index
    case calendar
    case parashaList
    case masora
    case moadim
    case tanahpedia
    case authors
    case dailyBulletin
    case contact
    case donations
    case terms
    case calendarReader(AppLinkTarget)
    case parashaReader(AppLinkTarget)
    case masoraReader(AppLinkTarget)
    case moedReader(AppLinkTarget)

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
        case .search: return "homeSearch"
        case .index: return "homeIndex"
        case .calendar: return "calendar"
        case .parashaList: return "parashaList"
        case .masora: return "masora"
        case .moadim: return "moadim"
        case .tanahpedia: return "tanahpedia"
        case .authors: return "authors"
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

    public var readerTarget: AppLinkTarget? {
        switch self {
        case .calendarReader(let target), .parashaReader(let target),
            .masoraReader(let target), .moedReader(let target):
            return target
        default:
            return nil
        }
    }

    /// Native navigation-bar title for the route, in the app's Hebrew copy.
    public var navigationTitle: String {
        switch self {
        case .preferences: return "העדפות"
        case .search: return "חיפוש"
        case .index: return "ניווט בתנ\"ך"
        case .calendar: return "לוח שנה"
        case .parashaList: return "פרשה על הפרק"
        case .masora: return "מסורה על הפרק"
        case .moadim: return "מועדים על הפרק"
        case .tanahpedia: return "תנכפדיה"
        case .authors: return "הרבנים הכותבים"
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

public struct ShellNavigationState: Equatable, Sendable {
    public let startupComplete: Bool
    public let stack: [ShellRoute]
    public let navigationInFlight: Bool
    public let currentGeneration: Int?
    public let pendingAppLink: AppLinkTarget?

    public init(
        startupComplete: Bool,
        stack: [ShellRoute],
        navigationInFlight: Bool,
        currentGeneration: Int?,
        pendingAppLink: AppLinkTarget?
    ) {
        self.startupComplete = startupComplete
        self.stack = stack
        self.navigationInFlight = navigationInFlight
        self.currentGeneration = currentGeneration
        self.pendingAppLink = pendingAppLink
    }
}

/// Home-root navigation state machine. User input is absorbed during a real
/// transition, dependent app-link navigation queues instead of disappearing,
/// and no-op navigation never arms the settle gate.
public actor ShellNavigationCoordinator {
    private var startupComplete = false
    private var stack: [ShellRoute] = []
    private var navigationInFlight = false
    private var currentGeneration = 0
    private var dependentQueue: [ShellNavigationCommand] = []
    private var pendingAppLink: AppLinkTarget?
    private var platformPoppedRoute: ShellRoute?
    private var platformPopOwnsTransition = false

    public init() {}

    public func state() -> ShellNavigationState {
        ShellNavigationState(
            startupComplete: startupComplete,
            stack: stack,
            navigationInFlight: navigationInFlight,
            currentGeneration: navigationInFlight ? currentGeneration : nil,
            pendingAppLink: pendingAppLink
        )
    }

    /// Restoration replaces the initial pre-startup presentation. It is not a
    /// user transition and therefore does not arm the settle gate.
    public func restore(stack restoredStack: [ShellRoute], pendingAppLink restoredLink: AppLinkTarget?) {
        guard !startupComplete else {
            return
        }
        stack = restoredStack
        pendingAppLink = restoredLink
    }

    /// Startup root replacement is itself a transition. A pre-startup deep
    /// link is placed behind that root replacement in the dependent queue.
    @discardableResult
    public func completeStartup() -> Int {
        guard !startupComplete else {
            return currentGeneration
        }
        startupComplete = true
        if let pendingAppLink {
            dependentQueue.insert(.openAppLink(pendingAppLink), at: 0)
        }
        return beginTransition()
    }

    public func receiveAppLink(_ target: AppLinkTarget) async -> ShellNavigationAdmission {
        guard startupComplete else {
            pendingAppLink = target
            return ShellNavigationAdmission(action: .deferredUntilStartup, generation: nil)
        }
        return performDependent(.openAppLink(target))
    }

    public func performUser(_ command: ShellNavigationCommand) -> ShellNavigationAdmission {
        guard startupComplete else {
            return ShellNavigationAdmission(action: .absorbed, generation: nil)
        }
        guard !navigationInFlight else {
            return ShellNavigationAdmission(action: .absorbed, generation: currentGeneration)
        }
        return perform(command)
    }

    public func performDependent(_ command: ShellNavigationCommand) -> ShellNavigationAdmission {
        guard startupComplete else {
            if case .openAppLink(let target) = command {
                pendingAppLink = target
                return ShellNavigationAdmission(action: .deferredUntilStartup, generation: nil)
            }
            return ShellNavigationAdmission(action: .queued, generation: nil)
        }
        guard !navigationInFlight else {
            dependentQueue.append(command)
            return ShellNavigationAdmission(action: .queued, generation: currentGeneration)
        }
        return perform(command)
    }

    /// Marks a platform-driven Back transition as soon as UIKit starts it.
    /// The route is supplied by the presentation layer because it is the
    /// visible controller being popped; storing it here prevents a concurrent
    /// canonical push from being mistaken for the popped route later.
    @discardableResult
    public func systemPopDidBegin(poppedRoute: ShellRoute) -> Int? {
        guard startupComplete,
            platformPoppedRoute == nil,
            !stack.isEmpty
        else {
            return nil
        }
        platformPoppedRoute = poppedRoute
        platformPopOwnsTransition = !navigationInFlight
        guard platformPopOwnsTransition else {
            return nil
        }
        return beginTransition()
    }

    /// Reconciles a completed platform Back pop. UIKit has already removed
    /// the controller, so this removes exactly the route captured when the
    /// platform transition began and then releases the settle gate for any
    /// dependent navigation queued during the gesture.
    @discardableResult
    public func systemPopAlreadyPresented() -> Bool {
        guard startupComplete, let poppedRoute = platformPoppedRoute else {
            return false
        }
        platformPoppedRoute = nil
        let ownsTransition = platformPopOwnsTransition
        platformPopOwnsTransition = false
        if let poppedIndex = stack.lastIndex(of: poppedRoute) {
            stack.remove(at: poppedIndex)
        }
        guard ownsTransition else {
            return false
        }
        return navigationDidSettle()
    }

    /// Releases the settle gate after an interactive platform Back transition
    /// is cancelled without changing the visible stack.
    @discardableResult
    public func systemPopCancelled() -> Bool {
        guard startupComplete, platformPoppedRoute != nil else {
            return false
        }
        platformPoppedRoute = nil
        let ownsTransition = platformPopOwnsTransition
        platformPopOwnsTransition = false
        guard ownsTransition else {
            return false
        }
        return navigationDidSettle()
    }

    /// In-reader unit navigation retargets the visible reader without arming
    /// a shell transition. Shell pushes, pops and deep links still use the
    /// transition-admission commands above.
    @discardableResult
    public func updateCurrentReaderTarget(_ target: AppLinkTarget) -> Bool {
        guard startupComplete,
            !navigationInFlight,
            let readerIndex = stack.lastIndex(where: \.isReader),
            stack[readerIndex].readerTarget != target
        else {
            return false
        }
        switch stack[readerIndex] {
        case .calendarReader:
            stack[readerIndex] = .calendarReader(target)
        case .parashaReader:
            stack[readerIndex] = .parashaReader(target)
        case .masoraReader:
            stack[readerIndex] = .masoraReader(target)
        case .moedReader:
            stack[readerIndex] = .moedReader(target)
        default:
            return false
        }
        return true
    }

    /// Releases a bounded Navigating→Navigated settle window. A generation
    /// token prevents a stale watchdog for one transition from releasing a
    /// later transition. Queued dependent navigation starts immediately in the
    /// same actor turn when the just-settled transition frees the shell.
    @discardableResult
    public func navigationDidSettle(expectedGeneration: Int? = nil) -> Bool {
        guard navigationInFlight else {
            return false
        }
        if let expectedGeneration, expectedGeneration != currentGeneration {
            return false
        }
        navigationInFlight = false
        while !dependentQueue.isEmpty {
            let command = dependentQueue.removeFirst()
            let admission = perform(command)
            if admission.action != .completedWithoutTransition {
                break
            }
        }
        return true
    }

    private func perform(_ command: ShellNavigationCommand) -> ShellNavigationAdmission {
        guard apply(command) else {
            return ShellNavigationAdmission(action: .completedWithoutTransition, generation: nil)
        }
        return ShellNavigationAdmission(action: .performed, generation: beginTransition())
    }

    private func apply(_ command: ShellNavigationCommand) -> Bool {
        switch command {
        case .push(let route):
            stack.append(route)
            return true
        case .replaceWithRoot(let route):
            guard stack != [route] else {
                return false
            }
            stack = [route]
            return true
        case .pop:
            guard !stack.isEmpty else {
                return false
            }
            stack.removeLast()
            return true
        case .popToRoot:
            guard !stack.isEmpty else {
                return false
            }
            stack.removeAll()
            return true
        case .openAppLink(let target):
            return applyOpenAppLink(target)
        }
    }

    private func applyOpenAppLink(_ target: AppLinkTarget) -> Bool {
        // A /929 link belongs to the Perek reading division alone. Other
        // division readers (parasha/masora/moed) are foreign readers and
        // must not be retargeted merely because they happen to be in the
        // stack.
        if let readerIndex = stack.lastIndex(where: {
            if case .calendarReader = $0 {
                return true
            }
            return false
        }),
            let existingTarget = stack[readerIndex].readerTarget
        {
            guard existingTarget != target else {
                pendingAppLink = nil
                return false
            }
            stack[readerIndex] = .calendarReader(target)
        } else {
            stack.append(.calendarReader(target))
        }
        pendingAppLink = nil
        return true
    }

    private func beginTransition() -> Int {
        currentGeneration += 1
        navigationInFlight = true
        return currentGeneration
    }
}
