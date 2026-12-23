import Foundation
import TanahFeatureState
import XCTest

final class HomeOfflineShellTests: XCTestCase {
    private static let today = 5_780_0101

    func testPreferencesNormalizeInvalidValuesAtTheBoundary() {
        let preferences = ShellPreferences(
            store: StaticPreferenceStore(
                integers: [
                    ShellPreferences.perekToLoadKey: 99,
                    ShellPreferences.lastLearntPerekKey: 930
                ],
                booleans: [ShellPreferences.masoraMenuEnabledKey: true]
            )
        )

        let snapshot = preferences.load()
        XCTAssertEqual(snapshot.perekToLoad, .todays)
        XCTAssertNil(snapshot.lastLearntPerek)
        XCTAssertTrue(snapshot.masoraMenuEnabled)
    }

    func testHomeTileOrderAndMasoraReflowMatchTheContract() {
        let withoutMasora = HomeTileCatalog.tiles(masoraMenuEnabled: false)
        XCTAssertEqual(
            withoutMasora.map(\.automationID),
            [
                "HomeIndex",
                "HomeCalendar",
                "HomeParasha",
                "HomeTanahpedia",
                "HomeMoadim",
                "HomeAuthors",
                "HomeBulletin",
                "HomeContact",
                "HomeDonations",
                "HomeTerms"
            ]
        )
        XCTAssertTrue(withoutMasora.first { $0.automationID == "HomeTanahpedia" }?.spansFullWidth == true)
        XCTAssertEqual(withoutMasora.first { $0.automationID == "HomeParasha" }?.action, .route(.parashaList))

        let withMasora = HomeTileCatalog.tiles(masoraMenuEnabled: true)
        XCTAssertEqual(
            withMasora.map(\.automationID),
            [
                "HomeIndex",
                "HomeCalendar",
                "HomeParasha",
                "HomeTanahpedia",
                "HomeMasora",
                "HomeMoadim",
                "HomeAuthors",
                "HomeBulletin",
                "HomeContact",
                "HomeDonations",
                "HomeTerms"
            ]
        )
        XCTAssertFalse(withMasora.first { $0.automationID == "HomeTanahpedia" }?.spansFullWidth == true)
        XCTAssertEqual(withMasora.first { $0.automationID == "HomeMasora" }?.action, .route(.masora))
    }

    func testCatalogFormatsCanonicalPlainLetterSourcesAndSelectsHomePerek() {
        let entries = [
            makePerekCatalogEntry(perekID: 1, perekNumber: 1, seferID: 1, seferName: "בראשית"),
            makePerekCatalogEntry(perekID: 264, perekNumber: 1, seferID: 8, seferName: "שמואל", additional: 2)
        ]
        let catalog = PerekCatalog(
            entries: entries,
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.today)
            ]),
            displayCycle: 1
        )

        XCTAssertEqual(catalog.perek(1)?.source, "בראשית א")
        XCTAssertEqual(catalog.perek(264)?.source, "שמואל ב א")
        XCTAssertEqual(catalog.todaysPerekID(dateNumber: Self.today), 1)

        let lastLearnt = catalog.homePerek(
            mode: .lastLearnt,
            lastLearntPerek: 264,
            todayDateNumber: Self.today
        )
        XCTAssertEqual(lastLearnt.perek?.perekID, 264)
        XCTAssertTrue(lastLearnt.isLastLearnt)

        let invalidFallback = catalog.homePerek(
            mode: .lastLearnt,
            lastLearntPerek: 930,
            todayDateNumber: Self.today
        )
        XCTAssertEqual(invalidFallback.perek?.perekID, 1)
        XCTAssertFalse(invalidFallback.isLastLearnt)
    }
}

extension HomeOfflineShellTests {
    func testIndexPickerCascadesGroupsSefarimPerakimAndAdditionalLabels() {
        let entries = [
            makePerekCatalogEntry(perekID: 1, perekNumber: 1, seferID: 1, seferName: "בראשית"),
            makePerekCatalogEntry(perekID: 2, perekNumber: 2, seferID: 1, seferName: "בראשית"),
            makePerekCatalogEntry(perekID: 233, perekNumber: 1, seferID: 8, seferName: "שמואל א", additional: 1),
            makePerekCatalogEntry(perekID: 264, perekNumber: 1, seferID: 8, seferName: "שמואל ב", additional: 2),
            makePerekCatalogEntry(perekID: 842, perekNumber: 1, seferID: 34, seferName: "עזרא ע", additional: 70),
            makePerekCatalogEntry(perekID: 852, perekNumber: 1, seferID: 34, seferName: "עזרא נ", additional: 50)
        ]
        var picker = PerekIndexPickerModel(entries: entries, preselectedPerekID: 2)
        XCTAssertEqual(picker.selectedGroupID, 1)
        XCTAssertEqual(picker.selectedSeferID, 1)
        XCTAssertEqual(picker.selectedPerekID, 2)
        XCTAssertEqual(picker.perakim.map(\.displayText), ["א", "ב"])

        picker.selectGroup(2)
        XCTAssertEqual(picker.selectedSeferID, 8)
        XCTAssertEqual(picker.sefarim.map(\.displayName), ["שמואל"])
        XCTAssertEqual(picker.perakim.map(\.displayText), ["א א", "ב א"])

        picker.selectGroup(3)
        XCTAssertEqual(picker.selectedSeferID, 34)
        XCTAssertEqual(picker.sefarim.map(\.displayName), ["עזרא"])
        XCTAssertEqual(picker.perakim.map(\.displayText), ["ע א", "נ א"])
        picker.selectPerek(852)
        XCTAssertEqual(picker.selectedPerekID, 852)
        picker.selectPerek(1)
        XCTAssertEqual(picker.selectedPerekID, 852, "A perek outside the selected sefer must not be accepted")
    }

    func testHomeResolvesTodaysPerekWithExactLoadingCopyAndCounts() async throws {
        var counts = Array(repeating: 0, count: 929)
        counts[0] = 3
        let snapshot = try makeStarterResponseData(revision: "r", articleCounts: counts).starter
        let model = makeHomeModel(
            preferences: ShellPreferenceSnapshot(),
            starterState: StarterSnapshotState(snapshot: snapshot, isLoaded: true, isFromCache: false, revision: 1)
        )

        let state = await model.loadFeatured()

        guard case .resolved(let presentation) = state else {
            return XCTFail("Expected a resolved featured perek, got \(state)")
        }
        XCTAssertEqual(presentation.perekID, 1)
        XCTAssertFalse(presentation.isLastLearnt)
        XCTAssertEqual(presentation.heading, "הפרק היומי")
        XCTAssertEqual(presentation.caption, "פותחים היום")
        XCTAssertEqual(presentation.actionTitle, "לפרק של היום")
        XCTAssertEqual(presentation.accessibilityDescription, "פתיחת הפרק היומי, בראשית א")
        XCTAssertEqual(presentation.source, "בראשית א")
        XCTAssertEqual(presentation.glyph, "א")
        XCTAssertEqual(presentation.verseCountText, "26 פסוקים")
        XCTAssertEqual(presentation.articleCountText, "3 מאמרים היום")
    }

    func testHomeWithoutStarterSnapshotUsesNetworkDependentArticleCopy() async {
        let model = makeHomeModel(
            preferences: ShellPreferenceSnapshot(),
            starterState: StarterSnapshotState()
        )

        let state = await model.loadFeatured()
        guard case .resolved(let presentation) = state else {
            return XCTFail("Expected a resolved featured perek, got \(state)")
        }
        XCTAssertEqual(presentation.articleCountText, "מאמרים בחיבור לרשת")
        XCTAssertEqual(presentation.articleCount, 0)
    }

    func testHomeLastLearntPresentationAndHebrewDateOverrideRules() async throws {
        let entries = [
            makePerekCatalogEntry(perekID: 1, perekNumber: 1),
            makePerekCatalogEntry(perekID: 2, perekNumber: 2)
        ]
        let catalog = PerekCatalog(
            entries: entries,
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.today)
            ]),
            displayCycle: 1
        )
        var counts = Array(repeating: 0, count: 929)
        counts[1] = 5
        let snapshot = try makeStarterResponseData(
            revision: "r",
            articleCounts: counts,
            overrides: [ArticleHebrewDateOverrideFixture(month: 1, day: 1, articleID: 42)]
        ).starter
        let starterState = StarterSnapshotState(snapshot: snapshot, isLoaded: true, isFromCache: false, revision: 1)
        let model = makeHomeModel(
            catalog: catalog,
            preferences: ShellPreferenceSnapshot(perekToLoad: .lastLearnt, lastLearntPerek: 2),
            starterState: starterState
        )

        let state = await model.loadFeatured()
        guard case .resolved(let presentation) = state else {
            return XCTFail("Expected a resolved featured perek, got \(state)")
        }
        XCTAssertEqual(presentation.perekID, 2)
        XCTAssertTrue(presentation.isLastLearnt)
        XCTAssertEqual(presentation.heading, "הפרק האחרון שלמדתי")
        XCTAssertNil(presentation.caption)
        XCTAssertEqual(presentation.actionTitle, "המשך לימוד")
        XCTAssertEqual(presentation.articleCountText, "5 מאמרים")
    }

    func testHebrewDateOverrideAppliesOnlyWhenViewedPerekIsTodaysResolvedPerek() async throws {
        let entries = [
            makePerekCatalogEntry(perekID: 1, perekNumber: 1),
            makePerekCatalogEntry(perekID: 2, perekNumber: 2)
        ]
        let catalog = PerekCatalog(
            entries: entries,
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.today)
            ]),
            displayCycle: 1
        )
        var counts = Array(repeating: 0, count: 929)
        counts[0] = 7
        counts[1] = 5
        let snapshot = try makeStarterResponseData(
            revision: "r",
            articleCounts: counts,
            overrides: [ArticleHebrewDateOverrideFixture(month: 1, day: 1, articleID: 42)]
        ).starter
        let starterState = StarterSnapshotState(snapshot: snapshot, isLoaded: true, isFromCache: false, revision: 1)

        let todayModel = makeHomeModel(
            catalog: catalog,
            preferences: ShellPreferenceSnapshot(),
            starterState: starterState
        )
        guard case .resolved(let todayPresentation) = await todayModel.loadFeatured() else {
            return XCTFail("Expected today's perek to resolve")
        }
        XCTAssertEqual(todayPresentation.articleCount, 1)

        let lastLearntModel = makeHomeModel(
            catalog: catalog,
            preferences: ShellPreferenceSnapshot(perekToLoad: .lastLearnt, lastLearntPerek: 2),
            starterState: starterState
        )
        guard case .resolved(let lastPresentation) = await lastLearntModel.loadFeatured() else {
            return XCTFail("Expected the last learnt perek to resolve")
        }
        XCTAssertEqual(lastPresentation.articleCount, 5)
    }
}

extension HomeOfflineShellTests {
    func testHomeFailureExposesRetryAndASecondAttemptCanResolve() async {
        let recorder = OfflineShellEventRecorder()
        let catalog = makeHomeCatalog()
        let today = Self.today
        let model = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: {
                    await recorder.record("catalog")
                    if await recorder.count(of: "catalog") == 1 {
                        throw OfflineShellTestError("catalog unavailable")
                    }
                    return catalog
                },
                preferencesProvider: { ShellPreferenceSnapshot() },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { today },
                startupSettled: {}
            )
        )

        let failedState = await model.loadFeatured()
        XCTAssertEqual(failedState, .failed)
        guard case .resolved = await model.loadFeatured() else {
            return XCTFail("Expected retry to resolve")
        }
        let catalogCount = await recorder.count(of: "catalog")
        XCTAssertEqual(catalogCount, 2)
    }

    func testPreferenceChangeDuringPasukReadRestartsSelection() async {
        let preferenceBox = MutableHomePreferenceBox(
            initial: ShellPreferenceSnapshot()
        )
        let pasukGate = TestAsyncGate()
        let catalogReads = OfflineShellEventRecorder()
        let catalog = makeTwoPerekHomeCatalog()
        let today = Self.today
        let model = HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: {
                    await catalogReads.record("catalog")
                    return catalog
                },
                preferencesProvider: {
                    await preferenceBox.current()
                },
                pasukCountProvider: { perekID in
                    if perekID == 1 {
                        await pasukGate.wait()
                    }
                    return 20 + perekID
                },
                starterStateProvider: { StarterSnapshotState() },
                todayDateNumberProvider: { today },
                startupSettled: {}
            )
        )

        async let state = model.loadFeatured()
        let firstReadStarted = await waitForOfflineShellCondition {
            await catalogReads.count(of: "catalog") == 1
        }
        XCTAssertTrue(firstReadStarted)
        await preferenceBox.set(
            ShellPreferenceSnapshot(perekToLoad: .lastLearnt, lastLearntPerek: 2)
        )
        await pasukGate.openGate()

        guard case .resolved(let presentation) = await state else {
            return XCTFail("Expected a resolved featured perek")
        }
        XCTAssertEqual(presentation.perekID, 2)
        XCTAssertTrue(presentation.isLastLearnt)
        XCTAssertEqual(presentation.verseCountText, "22 פסוקים")
        let catalogReadCount = await catalogReads.count(of: "catalog")
        XCTAssertEqual(catalogReadCount, 2)
    }

    private func makeHomeModel(
        catalog: PerekCatalog? = nil,
        preferences: ShellPreferenceSnapshot,
        starterState: StarterSnapshotState
    ) -> HomeModel {
        let resolvedCatalog = catalog ?? makeHomeCatalog()
        let today = Self.today
        return HomeModel(
            dependencies: HomeModelDependencies(
                catalogProvider: { resolvedCatalog },
                preferencesProvider: { preferences },
                pasukCountProvider: { _ in 26 },
                starterStateProvider: { starterState },
                todayDateNumberProvider: { today },
                startupSettled: {}
            )
        )
    }

    private func makeHomeCatalog() -> PerekCatalog {
        PerekCatalog(
            entries: [makePerekCatalogEntry(perekID: 1, perekNumber: 1)],
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.today)
            ]),
            displayCycle: 1
        )
    }

    private func makeTwoPerekHomeCatalog() -> PerekCatalog {
        PerekCatalog(
            entries: [
                makePerekCatalogEntry(perekID: 1, perekNumber: 1),
                makePerekCatalogEntry(perekID: 2, perekNumber: 2)
            ],
            schedule: makeSchedule(entries: [
                makeScheduleEntry(perekID: 1, cycle: 1, dateNumber: Self.today)
            ]),
            displayCycle: 1
        )
    }
}

private actor MutableHomePreferenceBox {
    private var snapshot: ShellPreferenceSnapshot

    init(initial: ShellPreferenceSnapshot) {
        snapshot = initial
    }

    func current() -> ShellPreferenceSnapshot {
        snapshot
    }

    func set(_ snapshot: ShellPreferenceSnapshot) {
        self.snapshot = snapshot
    }
}
