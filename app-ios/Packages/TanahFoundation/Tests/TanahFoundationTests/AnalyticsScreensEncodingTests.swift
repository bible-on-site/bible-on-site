import Foundation
import TanahCore
import XCTest

final class AnalyticsScreensEncodingTests: XCTestCase {
    func testTanahpediaPathsUseBrowserEncodingAndTheCategorySlugTable() {
        let entry = AnalyticsScreens.forPediaEntry(uniqueName: "יהודה (א)", title: "יהודה")
        XCTAssertEqual(entry.name, "יהודה")
        XCTAssertEqual(entry.screenClass, "/pedia/%D7%99%D7%94%D7%95%D7%93%D7%94%20(%D7%90)")
        XCTAssertEqual(entry.screenType, "TanahpediaEntryPage")

        let category = AnalyticsScreens.forPediaCategory(categoryKey: "TEMPLE_TOOL")
        XCTAssertEqual(category.screenClass, "/pedia/%D7%9B%D7%9C%D7%99-%D7%9E%D7%A7%D7%93%D7%A9")
        XCTAssertEqual(category.screenType, "TanahpediaEntityTypePage")
    }

    func testInvalidOrPrivatePathSegmentsFallBackInsteadOfLeakingNavigationState() {
        XCTAssertEqual(AnalyticsScreens.forPediaEntry(uniqueName: nil, title: nil).screenClass, "TanahpediaEntryPage")
        XCTAssertEqual(AnalyticsScreens.forPediaEntry(uniqueName: ".", title: nil).screenClass, "TanahpediaEntryPage")
        XCTAssertEqual(AnalyticsScreens.forPediaEntry(uniqueName: "..", title: nil).screenClass, "TanahpediaEntryPage")
        XCTAssertEqual(
            AnalyticsScreens.forMoed(moedID: 9, moedName: nil, slug: "slug?search=private").screenClass,
            "MoedPage"
        )
        XCTAssertEqual(
            AnalyticsScreens.forMoed(moedID: 9, moedName: nil, slug: "one/two").screenClass,
            "MoedPage"
        )
        XCTAssertEqual(
            AnalyticsScreens.forParasha(unitID: 3, parashaName: nil, slug: "%D7%95%D7%99%D7%A8%D7%90").screenClass,
            "ParashaPage"
        )
        XCTAssertEqual(
            AnalyticsScreens.forPediaCategory(categoryKey: "unknown").screenClass,
            "TanahpediaEntityTypePage"
        )
    }

    func testPediaEntryPunctuationIsEncodedAsSegmentDataWithBrowserRules() {
        let queryLike = AnalyticsScreens.forPediaEntry(uniqueName: "slug?search=private", title: nil)
        XCTAssertEqual(queryLike.screenClass, "/pedia/slug%3Fsearch%3Dprivate")

        let percent = AnalyticsScreens.forPediaEntry(uniqueName: "100% coverage", title: nil)
        XCTAssertEqual(percent.screenClass, "/pedia/100%25%20coverage")

        let separators = AnalyticsScreens.forPediaEntry(uniqueName: "../secret\\path", title: nil)
        XCTAssertEqual(separators.screenClass, "/pedia/..%2Fsecret%5Cpath")

        let unreserved = AnalyticsScreens.forPediaEntry(uniqueName: "a!'~*()b-._09AZaz", title: nil)
        XCTAssertEqual(unreserved.screenClass, "/pedia/a!'~*()b-._09AZaz")

        let plus = AnalyticsScreens.forPediaEntry(uniqueName: "a+b", title: nil)
        XCTAssertEqual(plus.screenClass, "/pedia/a%2Bb")

        let nonBMP = AnalyticsScreens.forPediaEntry(uniqueName: "😀", title: nil)
        XCTAssertEqual(nonBMP.screenClass, "/pedia/%F0%9F%98%80")
    }

    func testCanonicalPathsNeverTruncateAtTheGA4Limit() {
        let overlongHebrew = AnalyticsScreens.forPediaEntry(
            uniqueName: String(repeating: "א", count: 16),
            title: nil
        )
        XCTAssertEqual(overlongHebrew.screenClass, "TanahpediaEntryPage")

        let exactLimit = AnalyticsScreens.forPediaEntry(
            uniqueName: String(repeating: "a", count: 93),
            title: nil
        )
        XCTAssertEqual(exactLimit.screenClass.utf16.count, AnalyticsScreens.maxValueLength)
        XCTAssertTrue(exactLimit.screenClass.hasPrefix("/pedia/"))

        let longAuthor = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 2,
            scopeLabel: String(repeating: "א", count: 40)
        )
        XCTAssertEqual(longAuthor.screenClass, "ArticlesPage")
    }

    func testLongHebrewLabelsClampAtOneHundredUTF16Units() {
        let longTitle = String(repeating: "א", count: 120)
        let screen = AnalyticsScreens.forArticle(
            articleID: 42,
            articleTitle: longTitle,
            perekID: 1,
            perekSource: "בראשית א"
        )

        XCTAssertEqual(screen.name, String(repeating: "א", count: 100))
        XCTAssertEqual(screen.name.utf16.count, 100)
        XCTAssertEqual(screen.parameters["article_title"], .string(String(repeating: "א", count: 100)))
        XCTAssertEqual(screen.screenClass, "/929/1/42")
    }

    func testUTF16ClampingMatchesDotNetWhenACombiningMarkCrossesTheBoundary() {
        let input = String(repeating: "a", count: 99) + "א\u{05B0}"

        let clamped = AnalyticsScreens.clampedToGA4Limit(input)

        XCTAssertEqual(clamped.utf16.count, 100)
        XCTAssertTrue(clamped.hasSuffix("א"))
        XCTAssertFalse(clamped.contains("\u{05B0}"))
    }

    func testUTF16ClampingRepairsANonBMPBoundaryWithoutExceedingTheBudget() {
        let input = String(repeating: "a", count: 99) + "😀"

        let clamped = AnalyticsScreens.clampedToGA4Limit(input)

        XCTAssertEqual(input.utf16.count, 101)
        XCTAssertEqual(clamped.utf16.count, 100)
        XCTAssertTrue(clamped.hasSuffix("\u{FFFD}"))
    }

    func testScreenInitializerAlsoPreventsAnOverlongClass() {
        let screen = AnalyticsScreen(
            name: "name",
            screenClass: String(repeating: "a", count: 101),
            screenType: "StableType"
        )

        XCTAssertEqual(screen.screenClass, "StableType")
    }
}
