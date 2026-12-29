import Foundation
import TanahCore
import XCTest

private struct SharedDestinationExpectation {
    let family: AnalyticsScreenFamily
    let name: String
    let path: String
    let type: String
}

private let sharedDestinationExpectations = [
    SharedDestinationExpectation(family: .homePage, name: "Home", path: "/", type: "HomePage"),
    SharedDestinationExpectation(
        family: .homeSearchPage, name: "HomeSearch", path: "/search", type: "HomeSearchPage"),
    SharedDestinationExpectation(
        family: .learningCalendarPage,
        name: "LearningCalendarPage",
        path: "/%D7%9C%D7%95%D7%97",
        type: "LearningCalendarPage"
    ),
    SharedDestinationExpectation(
        family: .authorsPage, name: "AuthorsPage", path: "/929/authors", type: "AuthorsPage"),
    SharedDestinationExpectation(
        family: .parashaListPage,
        name: "ParashaListPage",
        path: "/%D7%A4%D7%A8%D7%A9%D7%94",
        type: "ParashaListPage"
    ),
    SharedDestinationExpectation(
        family: .masoraListPage,
        name: "MasoraListPage",
        path: "/%D7%9E%D7%A1%D7%95%D7%A8%D7%94",
        type: "MasoraListPage"
    ),
    SharedDestinationExpectation(
        family: .moadimListPage,
        name: "MoadimListPage",
        path: "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D",
        type: "MoadimListPage"
    ),
    SharedDestinationExpectation(
        family: .tanahpediaPage, name: "TanahpediaPage", path: "/pedia", type: "TanahpediaPage"),
    SharedDestinationExpectation(
        family: .dailyBulletinPage,
        name: "DailyBulletinPage",
        path: "/dailyBulletin",
        type: "DailyBulletinPage"
    ),
    SharedDestinationExpectation(
        family: .contactPage, name: "ContactPage", path: "/contact", type: "ContactPage"),
    SharedDestinationExpectation(
        family: .donationsPage, name: "DonationsPage", path: "/donation", type: "DonationsPage"),
    SharedDestinationExpectation(family: .termsPage, name: "TosPage", path: "/tos", type: "TosPage")
]

final class AnalyticsScreensTests: XCTestCase {
    func testSharedShellDestinationsUseCanonicalWebsitePaths() {
        for expectation in sharedDestinationExpectations {
            assertScreen(
                AnalyticsScreens.forPage(expectation.family),
                name: expectation.name,
                screenClass: expectation.path,
                screenType: expectation.type
            )
        }
    }

    func testAppOnlyDestinationsKeepStableDistinctFamilies() {
        for family in [
            AnalyticsScreenFamily.homeIndexPage,
            .preferencesPage,
            .displayPreferencesPage,
            .perekPreferencesPage,
            .recitationPreferencesPage,
            .soundPreferencesPage,
            .extensionPacksPage,
            .supportPreferencesPage,
            .bookmarksPage
        ] {
            assertScreen(
                AnalyticsScreens.forPage(family),
                name: family.rawValue,
                screenClass: family.rawValue,
                screenType: family.rawValue
            )
        }
    }

    func testPerekReadersUseCanonicalChapterPathsAndReadableNames() {
        for (perekID, source) in [(330, "מלכים ב כא"), (335, "ישעיהו א")] {
            let screen = AnalyticsScreens.forPerek(perekID: perekID, source: source)

            XCTAssertEqual(screen.name, source)
            XCTAssertEqual(screen.screenClass, "/929/\(perekID)")
            XCTAssertEqual(screen.screenType, "PerekPage")
            XCTAssertEqual(screen.parameters["perek_id"], .integer(perekID))
            XCTAssertEqual(screen.parameters["perek_source"], .string(source))
        }
    }

    func testPerekReaderWithoutAPublicSourceKeepsItsStableIDName() {
        let sources: [String?] = [nil, "   "]
        for source in sources {
            let screen = AnalyticsScreens.forPerek(perekID: 7, source: source)

            XCTAssertEqual(screen.name, "AlHaperek/7")
            XCTAssertEqual(screen.screenClass, "/929/7")
            XCTAssertEqual(screen.parameters["perek_id"], .integer(7))
            XCTAssertNil(screen.parameters["perek_source"])
        }
    }

    func testPerekReaderFallsBackWhenTheIdentifierCannotBeAWebsiteChapter() {
        for perekID in [0, 930] {
            let screen = AnalyticsScreens.forPerek(perekID: perekID, source: "מקור לא תקין")

            XCTAssertEqual(screen.screenClass, "PerekPage")
            XCTAssertNil(screen.parameters["perek_id"])
            XCTAssertNil(screen.parameters["perek_source"])
        }
    }

    func testReadingDivisionReadersUseTheirCanonicalHebrewPaths() {
        let parasha = AnalyticsScreens.forParasha(unitID: 3, parashaName: "פרשת וירא", slug: "וירא")
        XCTAssertEqual(parasha.name, "ParashaAlHaperek/3 פרשת וירא")
        XCTAssertEqual(parasha.screenClass, "/%D7%A4%D7%A8%D7%A9%D7%94/%D7%95%D7%99%D7%A8%D7%90")
        XCTAssertEqual(parasha.screenType, "ParashaPage")
        XCTAssertEqual(parasha.parameters["parasha_id"], .integer(3))
        XCTAssertEqual(parasha.parameters["parasha_name"], .string("פרשת וירא"))

        let masora = AnalyticsScreens.forMasora(unitID: 12, unitName: "בראשית פרשה ח")
        XCTAssertEqual(masora.name, "Masora/12 בראשית פרשה ח")
        XCTAssertEqual(masora.screenClass, "/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/12")
        XCTAssertEqual(masora.screenType, "MasoraPage")
        XCTAssertEqual(masora.parameters["masora_unit_id"], .integer(12))
        XCTAssertEqual(masora.parameters["masora_unit_name"], .string("בראשית פרשה ח"))

        let moed = AnalyticsScreens.forMoed(moedID: 9, moedName: "תשעה באב", slug: "תשעה-באב")
        XCTAssertEqual(moed.name, "Moed/9 תשעה באב")
        XCTAssertEqual(
            moed.screenClass,
            "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%AA%D7%A9%D7%A2%D7%94-%D7%91%D7%90%D7%91"
        )
        XCTAssertEqual(moed.screenType, "MoedPage")
        XCTAssertEqual(moed.parameters["moed_id"], .integer(9))
        XCTAssertEqual(moed.parameters["moed_name"], .string("תשעה באב"))
    }

    func testReadingDivisionReadersKeepStableIDNamesWithoutPublicLabels() {
        let parasha = AnalyticsScreens.forParasha(unitID: 3, parashaName: nil, slug: "וירא")
        XCTAssertEqual(parasha.name, "ParashaAlHaperek/3")
        XCTAssertEqual(parasha.screenClass, "/%D7%A4%D7%A8%D7%A9%D7%94/%D7%95%D7%99%D7%A8%D7%90")
        XCTAssertNil(parasha.parameters["parasha_name"])

        let masora = AnalyticsScreens.forMasora(unitID: 12, unitName: nil)
        XCTAssertEqual(masora.name, "Masora/12")
        XCTAssertEqual(masora.screenClass, "/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/12")
        XCTAssertNil(masora.parameters["masora_unit_name"])

        let moed = AnalyticsScreens.forMoed(moedID: 9, moedName: nil, slug: "תשעה-באב")
        XCTAssertEqual(moed.name, "Moed/9")
        XCTAssertEqual(
            moed.screenClass,
            "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%AA%D7%A9%D7%A2%D7%94-%D7%91%D7%90%D7%91"
        )
        XCTAssertNil(moed.parameters["moed_name"])
    }

    func testReadingDivisionReadersDropInvalidUnitIdentity() {
        let parasha = AnalyticsScreens.forParasha(unitID: 0, parashaName: "פרשת וירא", slug: "וירא")
        XCTAssertEqual(parasha.screenClass, "ParashaPage")
        XCTAssertNil(parasha.parameters["parasha_id"])
        XCTAssertNil(parasha.parameters["parasha_name"])

        let masora = AnalyticsScreens.forMasora(unitID: 0, unitName: "בראשית פרשה ח")
        XCTAssertEqual(masora.screenClass, "MasoraPage")
        XCTAssertNil(masora.parameters["masora_unit_id"])
        XCTAssertNil(masora.parameters["masora_unit_name"])

        let moed = AnalyticsScreens.forMoed(moedID: 0, moedName: "תשעה באב", slug: "תשעה-באב")
        XCTAssertEqual(moed.screenClass, "MoedPage")
        XCTAssertNil(moed.parameters["moed_id"])
        XCTAssertNil(moed.parameters["moed_name"])
    }

    func testArticleDetailUsesResolvedArticleAndParentPerekForTheCanonicalPath() {
        let screen = AnalyticsScreens.forArticle(
            articleID: 42,
            articleTitle: "משה רבנו וסוד האחדות",
            perekID: 1,
            perekSource: "בראשית א"
        )

        XCTAssertEqual(screen.name, "משה רבנו וסוד האחדות")
        XCTAssertEqual(screen.screenClass, "/929/1/42")
        XCTAssertEqual(screen.screenType, "ArticleDetailPage")
        XCTAssertEqual(screen.parameters["article_id"], .integer(42))
        XCTAssertEqual(screen.parameters["article_title"], .string("משה רבנו וסוד האחדות"))
        XCTAssertEqual(screen.parameters["perek_id"], .integer(1))
        XCTAssertEqual(screen.parameters["perek_source"], .string("בראשית א"))
    }

    func testArticleDetailFallsBackWithoutResolvedIdentity() {
        let unresolved = AnalyticsScreens.forArticle(
            articleID: 42,
            articleTitle: nil,
            perekID: nil,
            perekSource: nil
        )
        XCTAssertEqual(unresolved.name, "Article/42")
        XCTAssertEqual(unresolved.screenClass, "ArticleDetailPage")
        XCTAssertEqual(unresolved.parameters["article_id"], .integer(42))
        XCTAssertNil(unresolved.parameters["article_title"])
        XCTAssertNil(unresolved.parameters["perek_id"])

        XCTAssertEqual(
            AnalyticsScreens.forArticle(articleID: 0, articleTitle: nil, perekID: 330, perekSource: nil).screenClass,
            "ArticleDetailPage"
        )
        let invalidPerek = AnalyticsScreens.forArticle(
            articleID: 42,
            articleTitle: nil,
            perekID: 930,
            perekSource: "מקור לא תקין"
        )
        XCTAssertEqual(invalidPerek.screenClass, "ArticleDetailPage")
        XCTAssertNil(invalidPerek.parameters["perek_id"])
        XCTAssertNil(invalidPerek.parameters["perek_source"])
    }

    private func assertScreen(
        _ screen: AnalyticsScreen,
        name: String,
        screenClass: String,
        screenType: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(screen.name, name, file: file, line: line)
        XCTAssertEqual(screen.screenClass, screenClass, file: file, line: line)
        XCTAssertEqual(screen.screenType, screenType, file: file, line: line)
    }
}
