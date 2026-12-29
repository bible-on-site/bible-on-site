import Foundation
import TanahFeatureState
import XCTest

final class StartupConnectivityTests: XCTestCase {
    func testSuccessfulBootstrapCompletesOfflineShellAndStartsEveryIntegration() async {
        let recorder = OfflineShellEventRecorder()
        let coordinator = StartupCoordinator(
            dependencies: makeStartupDependencies(recorder: recorder)
        )

        let report = await coordinator.start()

        XCTAssertNotNil(report.catalog)
        XCTAssertTrue(report.starterCacheLoaded)
        XCTAssertTrue(report.moadimCacheLoaded)
        XCTAssertTrue(report.startupCompleted)
        XCTAssertTrue(report.connectivityMonitoringStarted)
        XCTAssertTrue(report.cloudSyncStarted)
        XCTAssertTrue(report.pushReapplyStarted)
        XCTAssertTrue(report.reminderReapplyStarted)
        XCTAssertNil(report.failure)

        let integrationsRan = await waitForOfflineShellCondition {
            await recorder.hasCount(
                1,
                of: ["cloud", "push", "reminder", "refresh-starter", "refresh-moadim", "monitor"]
            )
        }
        XCTAssertTrue(integrationsRan)
    }

    func testCatalogAdoptionStartsBeforeConfigurationInitializationCompletes() async {
        let recorder = OfflineShellEventRecorder()
        let catalogGate = TestAsyncGate()
        let configurationGate = TestAsyncGate()
        var dependencies = makeStartupDependencies(recorder: recorder)
        dependencies.loadCatalog = {
            await recorder.record("catalog")
            await catalogGate.wait()
            return makePerekCatalog()
        }
        dependencies.initializeConfiguration = {
            await recorder.record("configuration")
            await configurationGate.wait()
        }
        let coordinator = StartupCoordinator(dependencies: dependencies)

        async let report = coordinator.start()
        let catalogStarted = await waitForOfflineShellCondition {
            await recorder.count(of: "catalog") == 1
        }
        XCTAssertTrue(catalogStarted)
        await catalogGate.openGate()
        await configurationGate.openGate()

        let completed = await report
        XCTAssertTrue(completed.startupCompleted)
    }

    func testNetworkRefreshIsNotLaunchedBeforeBothLocalSnapshotReadsFinish() async {
        let recorder = OfflineShellEventRecorder()
        let starterGate = TestAsyncGate()
        let moadimGate = TestAsyncGate()
        var dependencies = makeStartupDependencies(recorder: recorder)
        dependencies.loadStarterCache = {
            await recorder.record("starter-cache")
            await starterGate.wait()
            return true
        }
        dependencies.loadMoadimCache = {
            await recorder.record("moadim-cache")
            await moadimGate.wait()
            return true
        }
        let coordinator = StartupCoordinator(dependencies: dependencies)

        async let report = coordinator.start()
        // Both cache reads launch together and overlap the catalog adoption:
        // neither may wait for the other (or for the catalog) to finish first.
        let bothStarted = await waitForOfflineShellCondition {
            let starterCount = await recorder.count(of: "starter-cache")
            let moadimCount = await recorder.count(of: "moadim-cache")
            return starterCount == 1 && moadimCount == 1
        }
        XCTAssertTrue(bothStarted)

        await starterGate.openGate()
        // The moadim read is still incomplete, so no network refresh may run.
        await xctAssertEqualAsync(await recorder.count(of: "refresh-starter"), 0)
        await xctAssertEqualAsync(await recorder.count(of: "refresh-moadim"), 0)
        await moadimGate.openGate()
        _ = await report

        let refreshesRan = await waitForOfflineShellCondition {
            await recorder.hasCount(1, of: ["refresh-starter", "refresh-moadim"])
        }
        XCTAssertTrue(refreshesRan)
    }

    func testCacheReadsOverlapCatalogAdoption() async {
        let recorder = OfflineShellEventRecorder()
        let catalogGate = TestAsyncGate()
        var dependencies = makeStartupDependencies(recorder: recorder)
        dependencies.loadCatalog = {
            await recorder.record("catalog")
            await catalogGate.wait()
            return makePerekCatalog()
        }
        let coordinator = StartupCoordinator(dependencies: dependencies)

        async let report = coordinator.start()
        let cachesStarted = await waitForOfflineShellCondition {
            let starterCount = await recorder.count(of: "starter-cache")
            let moadimCount = await recorder.count(of: "moadim-cache")
            return starterCount == 1 && moadimCount == 1
        }
        XCTAssertTrue(cachesStarted, "cache reads must not queue behind catalog adoption")
        await xctAssertEqualAsync(await recorder.count(of: "refresh-starter"), 0)
        await catalogGate.openGate()

        let completed = await report
        XCTAssertTrue(completed.startupCompleted)
        XCTAssertNotNil(completed.catalog)
    }

    func testCatalogFailureStillCompletesStartupAndConnectivityWithoutCrashing() async {
        let recorder = OfflineShellEventRecorder()
        var dependencies = makeStartupDependencies(recorder: recorder)
        dependencies.loadCatalog = {
            await recorder.record("catalog")
            throw OfflineShellTestError("catalog adoption failed")
        }
        let diagnosticRecorder = DiagnosticWriteRecorder()
        let coordinator = StartupCoordinator(
            dependencies: dependencies,
            diagnosticLogger: diagnosticRecorder.logger()
        )

        let report = await coordinator.start()

        XCTAssertNil(report.catalog)
        XCTAssertTrue(report.startupCompleted)
        XCTAssertTrue(report.connectivityMonitoringStarted)
        XCTAssertEqual(report.failure?.stage, .loadCatalog)
        XCTAssertEqual(report.failure?.errorKind, "OfflineShellTestError")
        let monitorStarted = await waitForOfflineShellCondition {
            await recorder.count(of: "monitor") == 1
        }
        XCTAssertTrue(monitorStarted)
        await xctAssertEqualAsync(await recorder.count(of: "refresh-starter"), 0)
        XCTAssertTrue(diagnosticRecorder.writes().contains { $0.contains("proceed-offline") })
    }

    func testLocalCacheFailureIsReportedByStageButStartupStillNavigatesForward() async {
        let recorder = OfflineShellEventRecorder()
        var dependencies = makeStartupDependencies(recorder: recorder)
        dependencies.loadStarterCache = {
            throw OfflineShellTestError("cache unreadable")
        }
        let coordinator = StartupCoordinator(dependencies: dependencies)

        let report = await coordinator.start()

        XCTAssertTrue(report.startupCompleted)
        XCTAssertEqual(report.failure?.stage, .loadStarterCache)
        XCTAssertFalse(report.starterCacheLoaded)
        XCTAssertFalse(report.moadimCacheLoaded)
        XCTAssertTrue(report.connectivityMonitoringStarted)
    }

    func testConcurrentStartupCallsJoinOneBootstrap() async {
        let recorder = OfflineShellEventRecorder()
        let coordinator = StartupCoordinator(
            dependencies: makeStartupDependencies(recorder: recorder)
        )

        async let first = coordinator.start()
        async let second = coordinator.start()
        let firstReport = await first
        let secondReport = await second

        XCTAssertTrue(firstReport.startupCompleted)
        XCTAssertEqual(firstReport.failure, secondReport.failure)
        await xctAssertEqualAsync(await recorder.count(of: "catalog"), 1)
        await xctAssertEqualAsync(await recorder.count(of: "configuration"), 1)
    }
}

extension StartupConnectivityTests {
    func testOnlineWithoutOfflinePeriodDoesNoRecoveryWork() async {
        let recorder = OfflineShellEventRecorder()
        let coordinator = ConnectivityRecoveryCoordinator(
            dependencies: makeRecoveryDependencies(recorder: recorder)
        )

        await coordinator.connectivityChanged(isOnline: true)
        await coordinator.connectivityChanged(isOnline: true)

        await xctAssertEqualAsync(await recorder.count(of: "starter"), 0)
    }

    func testOfflineOnlineRecoveryRunsOrderedSetExactlyOnceForDuplicateOnlineNotifications() async {
        let recorder = OfflineShellEventRecorder()
        let coordinator = ConnectivityRecoveryCoordinator(
            dependencies: makeRecoveryDependencies(recorder: recorder)
        )

        await coordinator.connectivityChanged(isOnline: false)
        async let first: Void = coordinator.connectivityChanged(isOnline: true)
        async let duplicate: Void = coordinator.connectivityChanged(isOnline: true)
        await first
        await duplicate

        await xctAssertEqualAsync(await recorder.events, ["starter", "moadim", "push", "reminder"])
    }

    func testRecoveryFailureIsLogOnlyAndRemainingStepsContinue() async {
        let recorder = OfflineShellEventRecorder()
        var dependencies = makeRecoveryDependencies(recorder: recorder)
        dependencies.starterRefresh = {
            await recorder.record("starter")
            throw OfflineShellTestError("offline")
        }
        let diagnosticRecorder = DiagnosticWriteRecorder()
        let coordinator = ConnectivityRecoveryCoordinator(
            dependencies: dependencies,
            diagnosticLogger: diagnosticRecorder.logger()
        )

        await coordinator.connectivityChanged(isOnline: false)
        await coordinator.connectivityChanged(isOnline: true)

        await xctAssertEqualAsync(await recorder.events, ["starter", "moadim", "push", "reminder"])
        XCTAssertTrue(
            diagnosticRecorder.writes().contains {
                $0.contains("connectivity-recovery") && $0.contains("log-only")
            })
    }

    func testConnectivityCycleDuringRecoverySchedulesExactlyOneFollowUpSet() async {
        let recorder = OfflineShellEventRecorder()
        let gate = TestAsyncGate()
        var dependencies = makeRecoveryDependencies(recorder: recorder)
        dependencies.starterRefresh = {
            await recorder.record("starter")
            await gate.wait()
        }
        let coordinator = ConnectivityRecoveryCoordinator(dependencies: dependencies)

        await coordinator.connectivityChanged(isOnline: false)
        async let firstRecovery: Void = coordinator.connectivityChanged(isOnline: true)
        let started = await waitForOfflineShellCondition {
            await recorder.count(of: "starter") == 1
        }
        XCTAssertTrue(started)
        async let offlineNotification: Void = coordinator.connectivityChanged(isOnline: false)
        await offlineNotification
        async let onlineNotification: Void = coordinator.connectivityChanged(isOnline: true)
        await onlineNotification
        await gate.openGate()
        await firstRecovery

        let followUpFinished = await waitForOfflineShellCondition {
            await recorder.count(of: "starter") == 2
        }
        XCTAssertTrue(followUpFinished)
        await xctAssertEqualAsync(await recorder.count(of: "reminder"), 2)
    }

    private func makeStartupDependencies(recorder: OfflineShellEventRecorder) -> StartupBootstrapDependencies {
        StartupBootstrapDependencies(
            loadCatalog: {
                await recorder.record("catalog")
                return makePerekCatalog()
            },
            initializeConfiguration: {
                await recorder.record("configuration")
            },
            loadPreferences: {
                await recorder.record("preferences")
                return ShellPreferenceSnapshot()
            },
            startCloudSync: {
                await recorder.record("cloud")
            },
            reapplyPushPreferences: {
                await recorder.record("push")
            },
            reapplyReminder: {
                await recorder.record("reminder")
            },
            loadStarterCache: {
                await recorder.record("starter-cache")
                return true
            },
            loadMoadimCache: {
                await recorder.record("moadim-cache")
                return true
            },
            refreshStarter: {
                await recorder.record("refresh-starter")
            },
            refreshMoadim: {
                await recorder.record("refresh-moadim")
            },
            startConnectivityMonitoring: {
                Task {
                    await recorder.record("monitor")
                }
            }
        )
    }

    private func makeRecoveryDependencies(recorder: OfflineShellEventRecorder) -> ConnectivityRecoveryDependencies {
        ConnectivityRecoveryDependencies(
            starterRefresh: {
                await recorder.record("starter")
            },
            moadimRefresh: {
                await recorder.record("moadim")
            },
            pushPreferenceReapply: {
                await recorder.record("push")
            },
            reminderReapply: {
                await recorder.record("reminder")
            }
        )
    }
}
