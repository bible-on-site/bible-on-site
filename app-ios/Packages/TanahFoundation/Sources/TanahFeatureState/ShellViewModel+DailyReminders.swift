import Foundation

extension ShellViewModel {
    public var dailyRemindersSupported: Bool {
        services.dailyReminderCoordinator?.isSupported ?? false
    }

    public func setDailyPerekReminderEnabled(_ enabled: Bool) {
        guard let coordinator = services.dailyReminderCoordinator,
            !dailyReminderChangeInFlight,
            preferencesSnapshot.dailyPerekReminderEnabled != enabled
        else {
            return
        }
        dailyReminderChangeInFlight = true
        if !enabled { preferencesSnapshot.dailyPerekReminderEnabled = false }
        Task {
            let result = await coordinator.setEnabled(enabled)
            preferencesSnapshot = services.preferences.load()
            dailyReminderChangeInFlight = false
            guard enabled else {
                return
            }
            switch result {
            case .permissionDenied:
                dailyReminderAlert = .permissionDenied
            case .failed:
                dailyReminderAlert = .failed
            case .enabled, .disabled, .unsupported:
                break
            }
        }
    }

    public func systemTimeDidChange() {
        guard let coordinator = services.dailyReminderCoordinator else {
            return
        }
        Task {
            await coordinator.systemTimeOrTimeZoneDidChange()
        }
    }

    func reconcileDailyRemindersOnForeground() {
        guard let coordinator = services.dailyReminderCoordinator else {
            return
        }
        Task {
            await coordinator.applyEnabledPreference()
        }
    }

    public func updateReaderVisiblePasuk(_ pasukNumber: Int, forPerek perekID: Int) {
        updateReaderVisibleAnchor(pasukNumber, forUnit: perekID, readerKind: .calendar)
    }

    public func updateReaderVisibleAnchor(_ anchor: Int, forUnit unitID: Int, readerKind: ReaderKind) {
        guard readerVisibleAnchorByReaderKind[readerKind]?[unitID] != anchor else { return }
        readerVisibleAnchorByReaderKind[readerKind, default: [:]][unitID] = anchor
    }

    public func readerVisibleAnchor(forUnit unitID: Int, readerKind: ReaderKind) -> Int? {
        readerVisibleAnchorByReaderKind[readerKind]?[unitID]
    }
}
