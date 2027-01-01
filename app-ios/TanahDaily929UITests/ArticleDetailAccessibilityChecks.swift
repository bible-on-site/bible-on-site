import XCTest

extension TanahDaily929UITests {
    static let articleSnapshot = """
        {"starter":{"authors":[{"id":1,"articlesCount":1,"details":"","name":"מחבר לדוגמה"}],
        "articles":[{"id":7,"perekId":1,"authorId":1,"abstract":"תקציר לדוגמה","name":"מאמר לדוגמה","priority":1,
        "coverageVerified":false,"coveringSources":[]}],"perekArticlesCounters":[1]}}
        """

    @MainActor
    func verifyArticleAccessibilityIdentifiers(app: XCUIApplication) {
        let author = app.buttons["AuthorRow-1"]
        XCTAssertTrue(author.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(author, in: app)
        let article = app.buttons["ReaderCompanionArticle"]
        XCTAssertTrue(article.waitForExistence(timeout: 5))
        tapWhenNavigationIdle(article, in: app)

        let retry = app.buttons["ArticleDetailRetry"]
        XCTAssertTrue(retry.waitForExistence(timeout: 5), app.buttons.debugDescription)
        XCTAssertTrue(app.buttons["ArticleDetailShare"].exists)
        XCTAssertFalse(app.buttons["ArticleDetail"].exists)
        let articleAuthor = app.buttons["ArticleDetailAuthor"]
        XCTAssertTrue(articleAuthor.exists, app.buttons.debugDescription)
        captureScreenshot(name: "after-article-detail-offline-controls")
        tapWhenNavigationIdle(articleAuthor, in: app)
        XCTAssertTrue(app.navigationBars["מחבר לדוגמה"].waitForExistence(timeout: 5))
    }
}
