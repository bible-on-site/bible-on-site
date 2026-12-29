import Foundation
import TanahFeatureState
import XCTest

#if SWIFT_PACKAGE
import TanahCore
#else
import TanahPlatform
#endif

struct OfflineShellTestError: Error, Equatable {
    let message: String

    init(_ message: String = "test failure") {
        self.message = message
    }
}

struct ArticleHebrewDateOverrideFixture {
    let month: Int
    let day: Int
    let articleID: Int
}

struct StarterArticleFixture {
    let id: Int
    let perekID: Int
    let priority: Int
}

func testURL(_ string: String) -> URL {
    guard let url = URL(string: string) else {
        preconditionFailure("Invalid test URL fixture: \(string)")
    }
    return url
}

func xctAssertTrueAsync(
    _ expression: @autoclosure () async -> Bool,
    _ message: @autoclosure () -> String = "",
    file: StaticString = #filePath,
    line: UInt = #line
) async {
    let value = await expression()
    XCTAssertTrue(value, message(), file: file, line: line)
}

func xctAssertFalseAsync(
    _ expression: @autoclosure () async -> Bool,
    _ message: @autoclosure () -> String = "",
    file: StaticString = #filePath,
    line: UInt = #line
) async {
    let value = await expression()
    XCTAssertFalse(value, message(), file: file, line: line)
}

func xctAssertEqualAsync<T: Equatable>(
    _ expression: @autoclosure () async -> T,
    _ expected: @autoclosure () -> T,
    _ message: @autoclosure () -> String = "",
    file: StaticString = #filePath,
    line: UInt = #line
) async {
    let value = await expression()
    XCTAssertEqual(value, expected(), message(), file: file, line: line)
}

func xctUnwrapAsync<T>(
    _ expression: @autoclosure () async throws -> T?,
    _ message: @autoclosure () -> String = "",
    file: StaticString = #filePath,
    line: UInt = #line
) async throws -> T {
    let value = try await expression()
    return try XCTUnwrap(value, message(), file: file, line: line)
}

struct StaticPreferenceStore: KeyValuePreferenceStoring {
    var integers: [String: Int] = [:]
    var booleans: [String: Bool] = [:]
    var strings: [String: String] = [:]

    func integerIfPresent(forKey key: String) -> Int? {
        integers[key]
    }

    func boolIfPresent(forKey key: String) -> Bool? {
        booleans[key]
    }

    func stringIfPresent(forKey key: String) -> String? {
        strings[key]
    }

    func setInteger(_ value: Int?, forKey key: String) {}

    func setBool(_ value: Bool?, forKey key: String) {}

    func doubleIfPresent(forKey key: String) -> Double? { nil }

    func setString(_ value: String?, forKey key: String) {}

    func setDouble(_ value: Double?, forKey key: String) {}
}

actor MemoryJSONSnapshotStore: JSONSnapshotCacheStoring {
    private(set) var data: Data?
    private(set) var writeCount = 0
    private(set) var lastWrittenData: Data?

    init(data: Data? = nil) {
        self.data = data
    }

    func read() async throws -> Data? {
        data
    }

    func write(_ data: Data) async throws {
        writeCount += 1
        lastWrittenData = data
        self.data = data
    }

    func replaceDataWithoutWriteCount(_ data: Data?) {
        self.data = data
    }
}

actor MemoryRouteSnapshotStore: RouteSnapshotStoring {
    private(set) var data: Data?
    private(set) var writeCount = 0
    private(set) var removeCount = 0

    init(data: Data? = nil) {
        self.data = data
    }

    func read() async throws -> Data? {
        data
    }

    func write(_ data: Data) async throws {
        writeCount += 1
        self.data = data
    }

    func remove() async throws {
        removeCount += 1
        data = nil
    }
}

actor OfflineShellEventRecorder {
    private(set) var events: [String] = []

    func record(_ event: String) {
        events.append(event)
    }

    func count(of event: String) -> Int {
        events.filter { $0 == event }.count
    }

    func hasCount(_ expectedCount: Int, of eventNames: [String]) -> Bool {
        eventNames.allSatisfy { count(of: $0) == expectedCount }
    }
}

actor TestAsyncGate {
    private var open = false

    /// Suspends the dependency under test until the gate opens, the caller is
    /// cancelled, or a hard cap expires. The cap and the cancellation check are
    /// a structural termination guarantee: gate choreography never blocks test
    /// completion itself, so a mistimed or never-opened gate degrades into
    /// wrong values (assertion failures) instead of hanging the test process.
    /// Healthy choreography holds gates for milliseconds, far below the cap.
    func wait() async {
        let deadline = DispatchTime.now().uptimeNanoseconds + 10_000_000_000
        while !open, !Task.isCancelled, DispatchTime.now().uptimeNanoseconds < deadline {
            try? await Task.sleep(nanoseconds: 1_000_000)
            await Task.yield()
        }
    }

    func openGate() {
        open = true
    }
}

func waitForOfflineShellCondition(
    timeoutNanoseconds: UInt64 = 1_000_000_000,
    condition: @escaping @Sendable () async -> Bool
) async -> Bool {
    let deadline = DispatchTime.now().uptimeNanoseconds + timeoutNanoseconds
    while DispatchTime.now().uptimeNanoseconds < deadline {
        if await condition() {
            return true
        }
        try? await Task.sleep(nanoseconds: 5_000_000)
    }
    return await condition()
}

func makePerekCatalogEntry(
    perekID: Int,
    perekNumber: Int? = nil,
    seferID: Int = 1,
    seferName: String = "בראשית",
    additional: Int? = nil,
    header: String = "בראשית",
    hebrewDate: String = "א תשרי",
    tseit: String = "17:00"
) -> PerekCatalogEntry {
    PerekCatalogEntry(
        perekID: perekID,
        seferID: seferID,
        seferName: seferName,
        seferTanahUsName: "Genesis",
        perekNumber: perekNumber ?? perekID,
        additional: additional,
        header: header,
        date: "57800101",
        hebrewDate: hebrewDate,
        hebrewDateNumeric: 5_780_101,
        tseit: tseit
    )
}

func makeScheduleEntry(perekID: Int, cycle: Int, dateNumber: Int) -> PerekScheduleEntry {
    let dateText = String(format: "%08d", dateNumber)
    guard let entry = PerekScheduleEntry(perekID: perekID, cycle: cycle, dateText: dateText) else {
        preconditionFailure("Invalid schedule fixture date: \(dateNumber)")
    }
    return entry
}

func makeSchedule(entries: [PerekScheduleEntry]) -> PerekSchedule {
    PerekSchedule(entries: entries)
}

func makeRange(
    startPerek: Int,
    startPasuk: Int,
    endPerek: Int,
    endPasuk: Int,
    startSegmentIndex: Int? = nil,
    endSegmentIndex: Int? = nil
) -> ScriptureRange {
    ScriptureRange(
        start: ScriptureCoordinate(perekID: startPerek, pasuk: startPasuk, segmentIndex: startSegmentIndex),
        end: ScriptureCoordinate(perekID: endPerek, pasuk: endPasuk, segmentIndex: endSegmentIndex)
    )
}

func makePerekCatalog(entries: [PerekCatalogEntry]? = nil) -> PerekCatalog {
    PerekCatalog(
        entries: entries ?? [makePerekCatalogEntry(perekID: 1)],
        schedule: makeSchedule(entries: []),
        displayCycle: 1
    )
}

func makeStarterResponseData(
    revision: String?,
    articleCounts: [Int]? = nil,
    articles: [StarterArticleFixture] = [],
    overrides: [ArticleHebrewDateOverrideFixture] = [],
    includeIllustrations: Bool = true
) throws -> GetStarterOperation.ResponseData {
    let counts = articleCounts ?? Array(repeating: 0, count: 929)
    let articlesJSON = articles.map {
        "{\"id\":\($0.id),\"perekId\":\($0.perekID),\"authorId\":1,\"abstract\":null,"
            + "\"name\":\"article \($0.id)\",\"priority\":\($0.priority),\"revision\":1,"
            + "\"coverageVerified\":false,\"coveringSources\":[],\"readingMetric\":null}"
    }.joined(separator: ",")
    let overrideJSON = overrides.map {
        "{\"articleId\":\($0.articleID),\"hebrewMonth\":\($0.month),\"hebrewDay\":\($0.day)}"
    }.joined(separator: ",")
    let revisionJSON = revision.map { "\"\($0)\"" } ?? "null"
    var json = """
        {"starter":{"revision":\(revisionJSON),"authors":[],"articles":[\(articlesJSON)],
        "perekArticlesCounters":\(counts),"articleHebrewDateOverrides":[\(overrideJSON)]
        """
    if includeIllustrations {
        json += ",\"perekIllustrations\":[]"
    }
    json += "}}"
    return try GraphQLJSON.makeDecoder().decode(
        GetStarterOperation.ResponseData.self,
        from: Data(json.utf8)
    )
}

func encodedStarterCache(
    revision: String?,
    articleCounts: [Int]? = nil,
    articles: [StarterArticleFixture] = [],
    overrides: [ArticleHebrewDateOverrideFixture] = [],
    includeIllustrations: Bool = true
) throws -> Data {
    try GraphQLJSON.makeEncoder().encode(
        makeStarterResponseData(
            revision: revision,
            articleCounts: articleCounts,
            articles: articles,
            overrides: overrides,
            includeIllustrations: includeIllustrations
        )
    )
}

func makeMoadimResponseData() throws -> GetMoadimOperation.ResponseData {
    let json = #"""
        {"moadim":[
        {"id":2,"slug":"unpublished","name":"לא מפורסם","summary":null,
        "hebrewMonth":null,"dateLabel":null,"annualOrder":1,"published":false,
        "sections":[],"explicitArticleIds":[],"articles":[]},
        {"id":5,"slug":"pesach","name":"פסח","summary":"קריאת החג",
        "hebrewMonth":"ניסן","dateLabel":"ט\"ו בניסן","annualOrder":3,"published":true,
        "sections":[
        {"id":9,"label":"שני","position":2,"ranges":[
        {"id":92,"position":2,"perekIdStart":20,"pasukStart":1,"perekIdEnd":20,"pasukEnd":4},
        {"id":91,"position":1,"perekIdStart":19,"pasukStart":1,"perekIdEnd":19,"pasukEnd":3}
        ]},
        {"id":8,"label":"ראשון","position":1,"ranges":[]}
        ],"explicitArticleIds":[9],"articles":[{"id":7},{"id":9}]},
        {"id":4,"slug":"shavuot","name":"שבועות","summary":null,
        "hebrewMonth":"סיוון","dateLabel":"ו בסיוון","annualOrder":2,"published":true,
        "sections":null,"explicitArticleIds":null,"articles":null}
        ]}
        """#
    return try GraphQLJSON.makeDecoder().decode(
        GetMoadimOperation.ResponseData.self,
        from: Data(json.utf8)
    )
}

func makeShellState(
    stack: [ShellRoute],
    pendingAppLink: AppLinkTarget? = nil,
    startupComplete: Bool = true
) -> ShellNavigationState {
    ShellNavigationState(
        startupComplete: startupComplete,
        stack: stack,
        navigationInFlight: false,
        currentGeneration: nil,
        pendingAppLink: pendingAppLink
    )
}
