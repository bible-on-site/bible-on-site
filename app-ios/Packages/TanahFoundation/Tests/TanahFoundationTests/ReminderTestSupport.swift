import TanahFeatureState

private enum ReminderTestError: Error {
    case scheduleFailed
}

actor RecordingReminderScheduler: DailyPerekReminderScheduling {
    nonisolated let isSupported: Bool
    var permission: DailyReminderPermissionState
    var requestedPermission: DailyReminderPermissionState
    var shouldFailSchedule = false
    private(set) var requestCount = 0
    private(set) var scheduleCalls: [[PlannedDailyPerekReminder]] = []
    private(set) var cancelPendingCount = 0
    private(set) var cancelAllCount = 0
    private(set) var removedDeliveredIdentifiers: [[String]] = []
    private let cancelGate: TestAsyncGate?

    init(
        isSupported: Bool = true,
        permission: DailyReminderPermissionState = .notDetermined,
        requestedPermission: DailyReminderPermissionState = .granted,
        cancelGate: TestAsyncGate? = nil
    ) {
        self.isSupported = isSupported
        self.permission = permission
        self.requestedPermission = requestedPermission
        self.cancelGate = cancelGate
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
    func cancelAll() async throws {
        cancelAllCount += 1
        await cancelGate?.wait()
    }

    func removeDelivered(identifiers: [String]) async {
        removedDeliveredIdentifiers.append(identifiers)
    }
}
