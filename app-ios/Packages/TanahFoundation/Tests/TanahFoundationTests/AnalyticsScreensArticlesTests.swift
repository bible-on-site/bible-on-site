import Foundation
import TanahCore
import XCTest

private struct DivisionScopeExpectation {
    let scope: AnalyticsArticlesListScope
    let scopeName: String
    let idParameter: String
    let labelParameter: String
}

final class AnalyticsScreensArticlesTests: XCTestCase {
    func testAuthorScopedArticlesListUsesThePublicAuthorSlugPath() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 9,
            scopeLabel: "הרב אבינר"
        )

        XCTAssertEqual(screen.name, "Articles/author/9 הרב אבינר")
        XCTAssertEqual(screen.screenClass, "/929/authors/%D7%94%D7%A8%D7%91%20%D7%90%D7%91%D7%99%D7%A0%D7%A8")
        XCTAssertEqual(screen.screenType, "ArticlesPage")
        XCTAssertEqual(screen.parameters["list_scope"], .string("author"))
        XCTAssertEqual(screen.parameters["author_id"], .integer(9))
        XCTAssertEqual(screen.parameters["author_name"], .string("הרב אבינר"))
    }

    func testAuthorSlugFollowsTheWebsiteQuoteAndWhitespaceTransform() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 1,
            scopeLabel: "  ר' משה  "
        )

        XCTAssertEqual(screen.screenClass, "/929/authors/%D7%A8%20%D7%9E%D7%A9%D7%94")
    }

    func testAuthorSlugSeparatorsAreEncodedAsNameDataLikeTheWebsite() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 1,
            scopeLabel: "רב/ראשי"
        )

        XCTAssertEqual(screen.screenClass, "/929/authors/%D7%A8%D7%91%2F%D7%A8%D7%90%D7%A9%D7%99")
    }

    func testStandaloneNonAuthorScopesKeepTheCatalogueFamily() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .perek,
            scopeID: 5,
            scopeLabel: "בראשית ה"
        )

        XCTAssertEqual(screen.name, "Articles/perek/5 בראשית ה")
        XCTAssertEqual(screen.screenClass, "ArticlesPage")
        XCTAssertEqual(screen.parameters["list_scope"], .string("perek"))
        XCTAssertEqual(screen.parameters["perek_id"], .integer(5))
        XCTAssertEqual(screen.parameters["perek_source"], .string("בראשית ה"))
    }

    func testScopedReaderListsNeverBorrowAPerekOrArticleDetailPath() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .readerArticles,
            scope: .perek,
            scopeID: 335,
            scopeLabel: "ישעיהו א"
        )

        XCTAssertEqual(screen.name, "Articles/perek/335 ישעיהו א")
        XCTAssertEqual(screen.screenClass, "ReaderArticles")
        XCTAssertEqual(screen.screenType, "ReaderArticles")
        XCTAssertEqual(screen.parameters["list_scope"], .string("perek"))
        XCTAssertEqual(screen.parameters["perek_id"], .integer(335))
        XCTAssertEqual(screen.parameters["perek_source"], .string("ישעיהו א"))
        XCTAssertNil(screen.parameters["article_id"])
    }

    func testScopedArticlesListWithoutALabelKeepsTheStableIDName() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 9,
            scopeLabel: nil
        )

        XCTAssertEqual(screen.name, "Articles/author/9")
        XCTAssertEqual(screen.screenClass, "ArticlesPage")
        XCTAssertEqual(screen.parameters["author_id"], .integer(9))
        XCTAssertNil(screen.parameters["author_name"])
    }

    func testArticlesListFallsBackForMissingScopeIdentity() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .author,
            scopeID: 0,
            scopeLabel: "הרב אבינר"
        )

        XCTAssertEqual(screen.name, "Articles/author")
        XCTAssertEqual(screen.screenClass, "ArticlesPage")
        XCTAssertEqual(screen.parameters["list_scope"], .string("author"))
        XCTAssertNil(screen.parameters["author_id"])
        XCTAssertNil(screen.parameters["author_name"])
    }

    func testGlobalArticlesListStaysExplicitlyGlobalEvenWhenCallerSuppliesUnusedIdentity() {
        let screen = AnalyticsScreens.forArticlesList(
            family: .articlesPage,
            scope: .all,
            scopeID: 42,
            scopeLabel: "not an entity"
        )

        XCTAssertEqual(screen.name, "Articles/all")
        XCTAssertEqual(screen.screenClass, "ArticlesPage")
        XCTAssertEqual(screen.parameters["list_scope"], .string("all"))
        XCTAssertNil(screen.parameters["article_id"])
        XCTAssertNil(screen.parameters["author_id"])
        XCTAssertNil(screen.parameters["perek_id"])
    }

    func testDivisionScopedListsCarryTheDivisionsOwnIdentity() {
        let expectations = [
            DivisionScopeExpectation(
                scope: .parasha,
                scopeName: "parasha",
                idParameter: "parasha_id",
                labelParameter: "parasha_name"
            ),
            DivisionScopeExpectation(
                scope: .masora,
                scopeName: "masora",
                idParameter: "masora_unit_id",
                labelParameter: "masora_unit_name"
            ),
            DivisionScopeExpectation(
                scope: .moed,
                scopeName: "moed",
                idParameter: "moed_id",
                labelParameter: "moed_name"
            )
        ]

        for expectation in expectations {
            let screen = AnalyticsScreens.forArticlesList(
                family: .readerArticles,
                scope: expectation.scope,
                scopeID: 4,
                scopeLabel: "יחידה ד"
            )

            XCTAssertEqual(screen.name, "Articles/\(expectation.scopeName)/4 יחידה ד")
            XCTAssertEqual(screen.screenClass, "ReaderArticles")
            XCTAssertEqual(screen.parameters["list_scope"], .string(expectation.scopeName))
            XCTAssertEqual(screen.parameters[expectation.idParameter], .integer(4))
            XCTAssertEqual(screen.parameters[expectation.labelParameter], .string("יחידה ד"))
        }
    }
}
