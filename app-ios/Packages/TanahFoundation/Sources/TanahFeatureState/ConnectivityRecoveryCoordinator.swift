import TanahPlatform

public struct ConnectivityRecoveryDependencies: Sendable {
    public var starterRefresh: @Sendable () async throws -> Void
    public var moadimRefresh: @Sendable () async throws -> Void
    public var pushPreferenceReapply: @Sendable () async throws -> Void
    public var reminderReapply: @Sendable () async throws -> Void

    public init(
        starterRefresh: @escaping @Sendable () async throws -> Void,
        moadimRefresh: @escaping @Sendable () async throws -> Void,
        pushPreferenceReapply: @escaping @Sendable () async throws -> Void,
        reminderReapply: @escaping @Sendable () async throws -> Void
    ) {
        self.starterRefresh = starterRefresh
        self.moadimRefresh = moadimRefresh
        self.pushPreferenceReapply = pushPreferenceReapply
        self.reminderReapply = reminderReapply
    }
}

/// Offline→online recovery state machine. The transition is consumed before
/// awaiting any refresh, so duplicate connectivity notifications cannot repeat
/// work for the same offline period. If connectivity cycles again while a
/// recovery is running, exactly one pending follow-up set executes afterward.
public actor ConnectivityRecoveryCoordinator {
    private let dependencies: ConnectivityRecoveryDependencies
    private let diagnosticLogger: DiagnosticLogger

    private var offlinePeriodOpen = false
    private var recoveryRunning = false
    private var followUpRecoveryPending = false

    public init(
        dependencies: ConnectivityRecoveryDependencies,
        diagnosticLogger: DiagnosticLogger = .noOp
    ) {
        self.dependencies = dependencies
        self.diagnosticLogger = diagnosticLogger
    }

    public func connectivityChanged(isOnline: Bool) async {
        guard isOnline else {
            offlinePeriodOpen = true
            return
        }
        guard offlinePeriodOpen else {
            return
        }
        offlinePeriodOpen = false
        if recoveryRunning {
            followUpRecoveryPending = true
            return
        }

        recoveryRunning = true
        repeat {
            followUpRecoveryPending = false
            await runRecoverySet()
        } while followUpRecoveryPending
        recoveryRunning = false
    }

    private func runRecoverySet() async {
        await runStep(dependencies.starterRefresh, action: "starter-refresh")
        await runStep(dependencies.moadimRefresh, action: "moadim-refresh")
        await runStep(dependencies.pushPreferenceReapply, action: "push-reapply")
        await runStep(dependencies.reminderReapply, action: "reminder-reapply")
    }

    private func runStep(
        _ step: @Sendable () async throws -> Void,
        action: String
    ) async {
        do {
            try await step()
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "connectivity-recovery",
                action: action,
                detail: "log-only"
            )
        }
    }
}
