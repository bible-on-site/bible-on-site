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

    @MainActor
    func testWebKitRoutesRootRelativeArticleLinkToPerekAndResolvesOtherLinks() async throws {
        let body =
            "<a id='root' href='/929/1'>פרק</a><a href='929/2?query=two%20words#pasuk'>עוד</a>"
            + "<a href='#note'>הערה</a><a href='https://example.com/path'>קישור</a><p id='note'>טקסט</p>"
        let article = try makeArticleDetailResponse(body: body).articleById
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
}
