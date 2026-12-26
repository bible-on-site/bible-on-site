import Foundation
import TanahFeatureState
import WebKit
import XCTest

@testable import TanahDaily929

final class ArticleDetailPresentationTests: XCTestCase {
    func testArticleDocumentUsesOnlyTheBundledFontFamily() throws {
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: nil)
        let html = ArticleHTMLDocument.render(detail: detail, fontSize: 17)
        for (weight, face) in [(400, "Regular"), (600, "SemiBold"), (700, "Bold")] {
            let url = try XCTUnwrap(Bundle.main.url(forResource: "AlHeperekUI-\(face)", withExtension: "ttf"))
            let encoded = try Data(contentsOf: url).base64EncodedString()
            XCTAssertTrue(html.contains("font-weight: \(weight);\n    src: url('data:font/ttf;base64,\(encoded)')"))
        }
        XCTAssertEqual(html.components(separatedBy: "@font-face").count - 1, 3)
        XCTAssertTrue(html.contains("font-src data:;"))
        XCTAssertFalse(html.contains("file:"))
        XCTAssertTrue(html.contains("font-family: 'Al Heperek UI', 'AlHeperekUI', sans-serif;"))
        XCTAssertFalse(html.contains("-apple-system"))
    }

    func testArticleDocumentAllowsProductionMediaAndInlineImages() throws {
        let body = """
            <video controls><source src='https://bible-on-site-assets.s3.il-central-1.amazonaws.com/lesson.mp4'></video>
            <audio controls><source src='https://bible-on-site-assets.s3.il-central-1.amazonaws.com/lesson.mp3'></audio>
            <img src='data:image/png;base64,iVBORw0KGgo='>
            """
        let article = try makeResponse(body: body).articleById
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: nil, article: article)
        let html = ArticleHTMLDocument.render(detail: detail, fontSize: 17)
        let assetHost = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com"

        XCTAssertTrue(html.contains("media-src \(assetHost);"))
        XCTAssertTrue(html.contains("img-src \(assetHost) data:;"))
        XCTAssertTrue(html.contains("<video controls><source src='\(assetHost)/lesson.mp4'></video>"))
        XCTAssertTrue(html.contains("<audio controls><source src='\(assetHost)/lesson.mp3'></audio>"))
        XCTAssertTrue(html.contains("<img src='data:image/png;base64,iVBORw0KGgo='>"))
    }

    @MainActor
    func testWebKitRoutesRootRelativeArticleLinkToPerekAndResolvesOtherLinks() async throws {
        let body =
            "<a id='root' href='/929/1'>פרק</a><a href='929/2?query=two%20words#pasuk'>עוד</a>"
            + "<a href='#note'>הערה</a><a href='https://example.com/path'>קישור</a><p id='note'>טקסט</p>"
        let article = try makeResponse(body: body).articleById
        let routed = expectation(description: "The article hands the activated perek URL to the app")
        let view = ArticleHTMLView(
            detail: ArticleDetailPresentation(articleID: 7, snapshot: nil, article: article),
            fontSize: 17,
            searchPhrase: nil,
            onContentLink: { url in
                XCTAssertEqual(url.absoluteString, "https://xn--febl3a.co.il/929/1")
                routed.fulfill()
            }
        )
        let coordinator = view.makeCoordinator()
        let webView = view.makeWebView(coordinator: coordinator)
        let click = WKUserScript(
            source: "document.getElementById('root').click()",
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true,
            in: .defaultClient
        )
        webView.configuration.userContentController.addUserScript(click)
        view.update(webView, coordinator: coordinator)
        await fulfillment(of: [routed], timeout: 10)
        XCTAssertTrue(webView.navigationDelegate === coordinator)
        let links = try await webView.callAsyncJavaScript(
            "return Array.from(document.links, link => link.href)", arguments: [:], in: nil,
            contentWorld: .defaultClient
        )
        XCTAssertEqual(
            links as? [String],
            [
                "https://xn--febl3a.co.il/929/1", "https://xn--febl3a.co.il/929/2?query=two%20words#pasuk",
                "https://xn--febl3a.co.il/#note", "https://example.com/path"
            ])
    }

    func testOnlyFragmentsOfTheArticleDocumentStayInTheWebView() throws {
        let footnote = try XCTUnwrap(URL(string: "#footnote-1", relativeTo: ArticleHTMLDocument.baseURL))
        let otherPage = try XCTUnwrap(URL(string: "https://xn--febl3a.co.il/929/1#footnote-1"))
        let external = try XCTUnwrap(URL(string: "https://example.com/#footnote-1"))

        XCTAssertTrue(ArticleHTMLDocument.isSameDocumentFragment(footnote))
        XCTAssertFalse(ArticleHTMLDocument.isSameDocumentFragment(ArticleHTMLDocument.baseURL))
        XCTAssertFalse(ArticleHTMLDocument.isSameDocumentFragment(otherPage))
        XCTAssertFalse(ArticleHTMLDocument.isSameDocumentFragment(external))
    }

    func testArticleDocumentRendersAbstractAsHTML() throws {
        let abstract = "<p>Read <em>this</em> &amp; more.</p>"
        let article = try makeResponse(body: "<p>Body</p>", lead: abstract).articleById
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: nil, article: article)
        let html = ArticleHTMLDocument.render(detail: detail, fontSize: 17)
        XCTAssertTrue(html.contains("<div class='lead'>\(abstract)</div>"))
        XCTAssertTrue(html.contains("<article id=\"article-content\"><p>Body</p></article>"))
        let empty = ArticleDetailPresentation(articleID: 7, snapshot: nil)
        XCTAssertFalse(ArticleHTMLDocument.render(detail: empty, fontSize: 17).contains("class='lead'"))
    }

    func testLoadsRequestedArticleBodyAndUsesSnapshotAuthor() async throws {
        let response = try makeResponse(body: "<h2>בראשית</h2>")
        let loader = ArticleDetailLoader { operation in
            XCTAssertEqual(operation.variables, ArticleByIdOperation(id: 7).variables)
            return response
        }
        guard case .loaded(let article) = await loader.load(articleID: 7) else {
            return XCTFail("Expected a loaded body")
        }
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: try makeSnapshot(), article: article)
        XCTAssertEqual(detail.title, "Full title")
        XCTAssertEqual(detail.bodyHTML, "<h2>בראשית</h2>")
        XCTAssertEqual(detail.author?.name, "הרב הראשון")
    }

    func testOfflineFailureKeepsStarterMetadataAndMissingArticleHasNoFallback() async throws {
        let loader = ArticleDetailLoader { _ in throw URLError(.notConnectedToInternet) }
        let result = await loader.load(articleID: 7)
        XCTAssertEqual(result, .unavailable(nil))
        let snapshot = try makeSnapshot()
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: snapshot)
        XCTAssertEqual(detail.title, "Cached title")
        XCTAssertEqual(detail.author?.name, "הרב הראשון")
        XCTAssertEqual(detail.abstract, "Cached lead")
        XCTAssertEqual(detail.readingTime, "זמן קריאה משוער: 2 דקות")
        XCTAssertEqual(detail.perekID, 1)
        XCTAssertNil(detail.bodyHTML)
        XCTAssertNil(ArticleDetailPresentation(articleID: 99, snapshot: snapshot).title)
    }

    func testMissingBodyIsRetryableAndRemoteMetadataIsRetained() async throws {
        let response = try makeResponse(body: " ")
        let loader = ArticleDetailLoader { _ in response }
        let empty = await loader.load(articleID: 7)
        let mismatched = await loader.load(articleID: 9)
        XCTAssertEqual(empty, .unavailable(response.articleById))
        XCTAssertEqual(mismatched, .unavailable(nil))
    }

    func testFiltersAuthorsAndScopesArticles() throws {
        let snapshot = try makeSnapshot()
        XCTAssertEqual(AuthorArticlesPresentation.authors(in: snapshot, matching: "   ").map(\.id), [1, 2])
        XCTAssertEqual(AuthorArticlesPresentation.authors(in: snapshot, matching: " ראשון ").map(\.id), [1])
        XCTAssertEqual(AuthorArticlesPresentation.authors(in: snapshot, matching: "TEACHER").map(\.id), [2])
        XCTAssertTrue(AuthorArticlesPresentation.authors(in: snapshot, matching: "שלישי").isEmpty)
        XCTAssertTrue(AuthorArticlesPresentation.authors(in: nil, matching: "").isEmpty)
        XCTAssertEqual(AuthorArticlesPresentation.articles(in: snapshot, authorID: 1).map(\.id), [9, 7])
        XCTAssertTrue(AuthorArticlesPresentation.articles(in: snapshot, authorID: 3).isEmpty)
    }

    func testArticlePreviewExtractsProductionLeadingH1InsteadOfRenderingMarkup() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: "<h1>מלכות עתליה ביהודה</h1><p>מלכים ב יא</p>"
            ),
            "מלכות עתליה ביהודה"
        )
    }

    func testArticlePreviewExtractsCaseInsensitiveH1AndStripsNestedTags() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: "<H1><span>פירוש</span> על <b>בראשית</b></H1><p>תוכן נוסף</p>"
            ),
            "פירוש על בראשית"
        )
    }

    func testArticlePreviewWithoutH1StripsMarkupAndNormalizesWhitespace() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: "<div><span>טקסט</span>\n<b>מודגש</b></div><p>פסקה שנייה</p>"
            ),
            "טקסט מודגש פסקה שנייה"
        )
    }

    func testArticlePreviewDecodesEntitiesBeforeWhitespaceNormalization() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: "<h1>משה&nbsp;ואהרן &amp; &#1513;&#x5dc;&#x5dd;</h1>"
            ),
            "משה ואהרן & שלם"
        )
    }

    func testArticlePreviewDropsCommentsAndScriptBodies() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: "<!-- <h1>not real</h1> --><p>תקציר</p><script>bad()</script>"
            ),
            "תקציר"
        )
    }

    func testArticlePreviewSkipsQuotedDelimitersOnTheLeadingHeading() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: #"  <H1 title="א > ב">פירוש</H1><p>המשך</p>"#
            ),
            "פירוש"
        )
    }

    func testArticlePreviewIgnoresClosingTagsInAttributesAndComments() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(
                abstract: #"<h1>א <span title='x > </h1>'>ב</span><!-- </h1> --> ג</h1><p>המשך</p>"#
            ),
            "א ב ג"
        )
    }

    func testArticlePreviewPreservesComparisonsInTextOutsideAttributes() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(abstract: #"<p title="it's > 0">2 < 3 &amp; 4 > 1</p>"#),
            "2 < 3 & 4 > 1"
        )
    }

    func testArticlePreviewDoesNotTreatACustomElementAsAHeading() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(abstract: "<h1-card>כותרת</h1-card><p>המשך</p>"),
            "כותרת המשך"
        )
    }

    func testArticlePreviewHandlesMalformedLeadingH1AsLegacyText() {
        XCTAssertEqual(
            ArticlePreviewProjection.previewText(abstract: "<H1>פירוש ללא סגירה"),
            "פירוש ללא סגירה"
        )
    }

    private func makeResponse(body: String, lead: String = "Lead") throws -> ArticleByIdOperation.ResponseData {
        let json = """
            {"articleById":{"id":7,"perekId":1,"authorId":1,"abstract":"\(lead)",
            "articleContent":"\(body)","name":"Full title","priority":1,"progressUnits":[]}}
            """
        return try JSONDecoder().decode(ArticleByIdOperation.ResponseData.self, from: Data(json.utf8))
    }

    private func makeSnapshot() throws -> GetStarterOperation.StarterSnapshot {
        let json = """
            {"authors":[{"id":1,"articlesCount":2,"details":"","name":"הרב הראשון"},
            {"id":2,"articlesCount":1,"details":"Teacher","name":"הרב השני"}],
            "articles":[
            {"id":7,"perekId":1,"authorId":1,"abstract":"Cached lead","name":"Cached title","priority":2,
            "coverageVerified":false,"coveringSources":[],"readingMetric":{
            "estimatedSeconds":78,"wordsPerMinute":200,"calcVersion":1,"sourceHash":"fixture"}},
            {"id":8,"perekId":1,"authorId":2,"name":"Elsewhere","priority":1,
            "coverageVerified":false,"coveringSources":[]},
            {"id":9,"perekId":2,"authorId":1,"name":"Earlier","priority":1,
            "coverageVerified":false,"coveringSources":[]}],"perekArticlesCounters":[]}
            """
        return try JSONDecoder().decode(GetStarterOperation.StarterSnapshot.self, from: Data(json.utf8))
    }
}
