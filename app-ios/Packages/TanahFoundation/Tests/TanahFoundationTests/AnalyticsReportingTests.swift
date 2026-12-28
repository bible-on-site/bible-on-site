import Foundation
import TanahCore
import XCTest

private struct RecordedAnalyticsEvent: Equatable {
    let name: String
    let parameters: [String: AnalyticsParameterValue]
}

private final class AnalyticsEventRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = [RecordedAnalyticsEvent]()

    func record(name: String, parameters: [String: AnalyticsParameterValue]) {
        lock.lock()
        storage.append(RecordedAnalyticsEvent(name: name, parameters: parameters))
        lock.unlock()
    }

    func events() -> [RecordedAnalyticsEvent] {
        lock.lock()
        defer {
            lock.unlock()
        }
        return storage
    }
}

private struct ReaderSurfaceKey: Equatable, Sendable {
    let unitID: Int
    let showingArticles: Bool
}

private struct SinkFailure: Error {}

final class AnalyticsReportingTests: XCTestCase {
    func testEnabledReporterEmitsManualScreenViewWithCanonicalFields() throws {
        let recorder = AnalyticsEventRecorder()
        let reporter = AnalyticsScreenReporter(
            suppressionPolicy: enabledPolicy(),
            sink: { name, parameters in
                recorder.record(name: name, parameters: parameters)
            }
        )
        let screen = AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא")

        XCTAssertTrue(reporter.emitScreenView(screen))

        let event = try XCTUnwrap(recorder.events().first)
        XCTAssertEqual(recorder.events().count, 1)
        XCTAssertEqual(event.name, "screen_view")
        XCTAssertEqual(event.parameters["screen_name"], .string("מלכים ב כא"))
        XCTAssertEqual(event.parameters["screen_class"], .string("/929/330"))
        XCTAssertEqual(event.parameters["screen_type"], .string("PerekPage"))
        XCTAssertEqual(event.parameters["perek_id"], .integer(330))
        XCTAssertEqual(event.parameters["perek_source"], .string("מלכים ב כא"))
    }

    func testReservedScreenKeysCannotBeSpoofedByContentParameters() {
        let base = AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא")
        let spoofed = AnalyticsScreen(
            name: base.name,
            screenClass: base.screenClass,
            screenType: base.screenType,
            parameters: [
                "screen_name": .string("spoofed name"),
                "screen_class": .string("/929/1"),
                "screen_type": .string("FakeType"),
                "perek_id": .integer(330)
            ]
        )

        let parameters = AnalyticsScreenReporter.parameters(for: spoofed)

        XCTAssertEqual(parameters["screen_name"], .string("מלכים ב כא"))
        XCTAssertEqual(parameters["screen_class"], .string("/929/330"))
        XCTAssertEqual(parameters["screen_type"], .string("PerekPage"))
        XCTAssertEqual(parameters["perek_id"], .integer(330))
    }

    func testReporterClampsLongStringParametersAtTheSameBoundary() {
        let longValue = String(repeating: "א", count: 120)
        let screen = AnalyticsScreen(
            name: "name",
            screenClass: "Type",
            screenType: "Type",
            parameters: ["article_title": .string(longValue)]
        )

        let parameters = AnalyticsScreenReporter.parameters(for: screen)

        XCTAssertEqual(parameters["article_title"], .string(String(repeating: "א", count: 100)))
    }

    func testSuppressionPolicyExplainsEachSilentState() {
        XCTAssertNil(enabledPolicy().suppressionReason)
        XCTAssertTrue(enabledPolicy().allowsAnalytics)

        let disabled = AnalyticsSuppressionPolicy(
            isDisabledBuild: true,
            isEndToEndTestLaunch: false,
            didInitializationFail: false
        )
        XCTAssertEqual(disabled.suppressionReason, .disabledBuild)
        XCTAssertFalse(disabled.allowsAnalytics)

        let e2e = AnalyticsSuppressionPolicy(
            isDisabledBuild: false,
            isEndToEndTestLaunch: true,
            didInitializationFail: false
        )
        XCTAssertEqual(e2e.suppressionReason, .endToEndTestLaunch)
        XCTAssertFalse(e2e.allowsAnalytics)

        let initializationFailure = AnalyticsSuppressionPolicy(
            isDisabledBuild: false,
            isEndToEndTestLaunch: false,
            didInitializationFail: true
        )
        XCTAssertEqual(initializationFailure.suppressionReason, .initializationFailed)
        XCTAssertFalse(initializationFailure.allowsAnalytics)
    }

    func testSuppressedBuildLaunchAndInitializationStatesEmitNothing() {
        for policy in [
            AnalyticsSuppressionPolicy(
                isDisabledBuild: true, isEndToEndTestLaunch: false, didInitializationFail: false),
            AnalyticsSuppressionPolicy(
                isDisabledBuild: false, isEndToEndTestLaunch: true, didInitializationFail: false),
            AnalyticsSuppressionPolicy(
                isDisabledBuild: false, isEndToEndTestLaunch: false, didInitializationFail: true)
        ] {
            let recorder = AnalyticsEventRecorder()
            let reporter = AnalyticsScreenReporter(
                suppressionPolicy: policy,
                sink: { name, parameters in
                    recorder.record(name: name, parameters: parameters)
                }
            )

            XCTAssertFalse(reporter.emitScreenView(AnalyticsScreens.forPage(.homePage)))
            XCTAssertEqual(recorder.events(), [])
        }
    }

    func testSinkFailureStaysInsideTheAnalyticsBoundaryAndIsLogged() {
        let eventRecorder = AnalyticsEventRecorder()
        let diagnosticRecorder = DiagnosticWriteRecorder()
        let reporter = AnalyticsScreenReporter(
            suppressionPolicy: enabledPolicy(),
            sink: { _, _ in
                throw SinkFailure()
            },
            logger: diagnosticRecorder.logger()
        )

        XCTAssertFalse(reporter.emitScreenView(AnalyticsScreens.forPage(.homePage)))

        XCTAssertEqual(eventRecorder.events(), [])
        XCTAssertEqual(
            diagnosticRecorder.writes(),
            ["warning|TanahNative|analytics.screen_view detail=emit_failed"]
        )
    }

    func testVisitEmitsEachVisibleReaderSurfaceOnceAndAllowsBackAsANewVisit() {
        var visit = AnalyticsVisit<ReaderSurfaceKey>()
        let generation = visit.begin()
        let perek330 = ReaderSurfaceKey(unitID: 330, showingArticles: false)
        let perek335 = ReaderSurfaceKey(unitID: 335, showingArticles: false)
        let articles335 = ReaderSurfaceKey(unitID: 335, showingArticles: true)

        XCTAssertTrue(visit.isCurrent(generation))
        XCTAssertNotNil(
            visit.screenToReport(for: perek330) {
                AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא")
            })
        XCTAssertNil(
            visit.screenToReport(for: perek330) {
                AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא")
            })
        XCTAssertNotNil(
            visit.screenToReport(for: perek335) {
                AnalyticsScreens.forPerek(perekID: 335, source: "ישעיהו א")
            })
        XCTAssertNotNil(
            visit.screenToReport(for: articles335) {
                AnalyticsScreens.forArticlesList(
                    family: .readerArticles,
                    scope: .perek,
                    scopeID: 335,
                    scopeLabel: "ישעיהו א"
                )
            })

        visit.end()
        XCTAssertFalse(visit.isCurrent(generation))
        XCTAssertNil(
            visit.screenToReport(for: perek335) {
                AnalyticsScreens.forPerek(perekID: 335, source: "ישעיהו א")
            })

        let backVisitGeneration = visit.begin()
        XCTAssertTrue(visit.isCurrent(backVisitGeneration))
        XCTAssertNotNil(
            visit.screenToReport(for: articles335) {
                AnalyticsScreens.forArticlesList(
                    family: .readerArticles,
                    scope: .perek,
                    scopeID: 335,
                    scopeLabel: "ישעיהו א"
                )
            })
        XCTAssertNotNil(
            visit.screenToReport(for: perek335) {
                AnalyticsScreens.forPerek(perekID: 335, source: "ישעיהו א")
            })
    }

    func testReturningToASurfaceWithinTheSameVisitIsANewVisibleNomination() {
        var visit = AnalyticsVisit<ReaderSurfaceKey>()
        visit.begin()
        let perek330 = ReaderSurfaceKey(unitID: 330, showingArticles: false)
        let articles330 = ReaderSurfaceKey(unitID: 330, showingArticles: true)
        let screen = AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא")

        XCTAssertNotNil(visit.screenToReport(for: perek330) { screen })
        XCTAssertNil(visit.screenToReport(for: perek330) { screen })
        XCTAssertNotNil(visit.screenToReport(for: articles330) { screen })
        XCTAssertNotNil(visit.screenToReport(for: perek330) { screen })
    }

    func testUnavailableDelayedMetadataDoesNotConsumeTheVisitKey() {
        var visit = AnalyticsVisit<String>()
        visit.begin()
        let canonical = AnalyticsScreens.forPediaEntry(uniqueName: "canonical", title: "Public title")

        XCTAssertNil(visit.screenToReport(for: "alias") { nil })
        XCTAssertEqual(visit.screenToReport(for: "alias") { canonical }, canonical)
        XCTAssertNil(visit.screenToReport(for: "alias") { canonical })
    }

    func testShellDoesNotReportSelfOwningOrLoadingScreens() {
        for family in [
            AnalyticsScreenFamily.loadingPage,
            .perekPage,
            .parashaPage,
            .masoraPage,
            .moedPage,
            .articleDetailPage,
            .tanahpediaEntryPage
        ] {
            XCTAssertNil(AnalyticsScreens.shellScreen(for: family))
        }
        XCTAssertEqual(AnalyticsScreens.shellScreen(for: .homePage), AnalyticsScreens.forPage(.homePage))
    }

    func testScreenCatalogHasNoSearchQueryOrPreferenceParameters() {
        let screens = [
            AnalyticsScreens.forPage(.homeSearchPage),
            AnalyticsScreens.forPage(.preferencesPage),
            AnalyticsScreens.forPerek(perekID: 330, source: "מלכים ב כא"),
            AnalyticsScreens.forArticle(
                articleID: 42,
                articleTitle: "מאמר",
                perekID: 330,
                perekSource: "מלכים ב כא"
            ),
            AnalyticsScreens.forArticlesList(
                family: .readerArticles,
                scope: .perek,
                scopeID: 330,
                scopeLabel: "מלכים ב כא"
            )
        ]

        XCTAssertTrue(screens[0].parameters.isEmpty)
        for screen in screens {
            for key in screen.parameters.keys {
                let lowercaseKey = key.lowercased()
                XCTAssertFalse(lowercaseKey.contains("search"), key)
                XCTAssertFalse(lowercaseKey.contains("query"), key)
                XCTAssertFalse(lowercaseKey.contains("preference"), key)
            }
        }
    }

    private func enabledPolicy() -> AnalyticsSuppressionPolicy {
        AnalyticsSuppressionPolicy(
            isDisabledBuild: false,
            isEndToEndTestLaunch: false,
            didInitializationFail: false
        )
    }
}
