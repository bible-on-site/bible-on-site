import Foundation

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
    private var pasukLinkCommand: PasukLinkCommand?
    private var pasukLinkSequence = 0
    private var receivedExternalLinkBeforeStartup = false
    private var platformPoppedRoute: ShellRoute?
    private var platformPopOwnsTransition = false

    public init() {}

    public func state() -> ShellNavigationState {
        ShellNavigationState(
            startupComplete: startupComplete,
            stack: stack,
            navigationInFlight: navigationInFlight,
            currentGeneration: navigationInFlight ? currentGeneration : nil,
            pendingAppLink: pendingAppLink,
            pasukLinkCommand: pasukLinkCommand
        )
    }

    /// Restoration replaces the initial pre-startup presentation. It is not a
    /// user transition and therefore does not arm the settle gate.
    public func restore(stack restoredStack: [ShellRoute], pendingAppLink restoredLink: AppLinkTarget?) {
        guard !startupComplete, !receivedExternalLinkBeforeStartup else {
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
            receivedExternalLinkBeforeStartup = true
            stack = []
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
    /// a shell transition. Shell pushes, pops and cross-perek deep links still
    /// use the transition-admission commands above.
    @discardableResult
    public func updateCurrentReaderTarget(_ target: ReaderTarget) -> Bool {
        guard startupComplete,
            !navigationInFlight,
            let readerIndex = stack.lastIndex(where: \.isReader),
            stack[readerIndex].readerTarget?.unitID != target.unitID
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

    /// Marks the latest pasuk command as delivered to the live reader. A
    /// stale completion cannot erase a newer command that superseded it.
    @discardableResult
    public func completePasukLinkCommand(sequence: Int) -> Bool {
        guard pasukLinkCommand?.sequence == sequence else {
            return false
        }
        pasukLinkCommand = nil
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
        pendingAppLink = nil
        if let articleID = target.articleID {
            let article = ShellRoute.articleDetail(articleID: articleID, perekID: target.perekID, searchPhrase: nil)
            guard stack.last != article else { return false }
            if case .calendarReader(let readerTarget) = stack.last, readerTarget.unitID == target.perekID {
                stack.append(article)
                return true
            }
            if case .articleDetail = stack.last, case .calendarReader = stack.dropLast().last {
                stack.removeLast(2)
            }
            stack.append(.calendarReader(.calendar(perekID: target.perekID)))
            stack.append(article)
            return true
        }
        let readerTarget = ReaderTarget(appLinkTarget: target)
        issuePasukLinkCommand(for: target)
        if case .calendarReader(let existingTarget) = stack.last {
            if existingTarget.unitID == readerTarget.unitID {
                if let pasukNumber = readerTarget.pasukNumber, existingTarget.pasukNumber != pasukNumber {
                    stack[stack.count - 1] = .calendarReader(
                        ReaderTarget(
                            unitID: existingTarget.unitID,
                            pasukNumber: pasukNumber,
                            studyDateNumber: existingTarget.studyDateNumber
                        )
                    )
                }
                return false
            }
            stack[stack.count - 1] = .calendarReader(readerTarget)
        } else {
            stack.append(.calendarReader(readerTarget))
        }
        return true
    }

    private func issuePasukLinkCommand(for target: AppLinkTarget) {
        guard let pasukNumber = target.pasukNumber else {
            return
        }
        pasukLinkSequence += 1
        pasukLinkCommand = PasukLinkCommand(
            perekID: target.perekID, pasukNumber: pasukNumber, sequence: pasukLinkSequence
        )
    }

    private func beginTransition() -> Int {
        currentGeneration += 1
        navigationInFlight = true
        return currentGeneration
    }
}
