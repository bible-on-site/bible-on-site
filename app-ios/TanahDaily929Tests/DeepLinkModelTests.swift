import Foundation
import TanahFeatureState
import XCTest

final class DeepLinkModelTests: XCTestCase {
    func testCustomSchemeMatchesBothWebsiteTargets() {
        XCTAssertEqual(
            DeepLinkParser.parseAppLink(testURL("tanah929://929/154?pasuk=3")),
            AppLinkTarget(perekID: 154, pasukNumber: 3)
        )
        XCTAssertEqual(
            DeepLinkParser.parseAppLink(testURL("tanah929://929/154/456")),
            AppLinkTarget(perekID: 154, articleID: 456)
        )
        for invalid in [
            "tanah929://929", "tanah929://other/154", "ftp://xn--febl3a.co.il/929/154",
            "https://example.com/929/154"
        ] {
            XCTAssertNil(DeepLinkParser.parseAppLink(testURL(invalid)))
        }
    }

    func testPerekLinkParsesPerekAndPasukAnchorForms() throws {
        let queryTarget = try XCTUnwrap(
            DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/154?pasuk=3"))
        )
        XCTAssertEqual(queryTarget, AppLinkTarget(perekID: 154, pasukNumber: 3))

        let fragmentTarget = try XCTUnwrap(
            DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.com/929/154#pasuk-7"))
        )
        XCTAssertEqual(fragmentTarget, AppLinkTarget(perekID: 154, pasukNumber: 7))
    }

    func testArticleLinkDropsThePerekOnlyPasukAnchor() throws {
        let target = try XCTUnwrap(
            DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/154/456?pasuk=3"))
        )
        XCTAssertEqual(target, AppLinkTarget(perekID: 154, articleID: 456))
    }

    func testInvalidPerekAndArticleSegmentsFollowWebsiteGrammar() {
        XCTAssertNil(DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/0")))
        XCTAssertNil(DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/930")))
        XCTAssertNil(DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/abc")))
        XCTAssertNil(DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/other/1")))
        XCTAssertNil(DeepLinkParser.parseAppLink(testURL("/929/1")))

        XCTAssertEqual(
            DeepLinkParser.parseAppLink(testURL("https://xn--febl3a.co.il/929/154/not-an-article")),
            AppLinkTarget(perekID: 154)
        )
    }

    func testSiteResolutionAcceptsPunycodeUnicodeWwwAndSiteRelativeLinks() throws {
        for text in [
            "https://xn--febl3a.co.il/929/154",
            "https://www.xn--febl3a.co.il/929/154",
            "https://תנך.co.il/929/154",
            "https://xn--febl3a.com/929/154",
            "/929/154"
        ] {
            XCTAssertNotNil(
                DeepLinkParser.resolveSiteURL(text),
                text
            )
        }
        XCTAssertNil(DeepLinkParser.resolveSiteURL("https://example.com/929/154"))
        XCTAssertNil(DeepLinkParser.resolveSiteURL("javascript:alert(1)"))
    }

    func testContentLinkClassifiesNativePerekPediaSiteExternalAndIgnoredTargets() throws {
        guard case .perek(let target) = DeepLinkParser.classifyContentLink("/929/154/456") else {
            return XCTFail("Expected a native perek target")
        }
        XCTAssertEqual(target, AppLinkTarget(perekID: 154, articleID: 456))

        guard
            case .pediaEntry(let slug, let browserURL) =
                DeepLinkParser.classifyContentLink("https://xn--febl3a.co.il/pedia/%D7%9E%D7%A9%D7%94")
        else {
            return XCTFail("Expected a Tanahpedia entry target")
        }
        XCTAssertEqual(slug, "משה")
        XCTAssertTrue(browserURL.absoluteString.contains("/pedia/"))

        guard case .sitePage = DeepLinkParser.classifyContentLink("https://xn--febl3a.co.il/accessibility") else {
            return XCTFail("Expected a site page")
        }
        guard case .external = DeepLinkParser.classifyContentLink("https://example.com/page") else {
            return XCTFail("Expected an external page")
        }
        XCTAssertEqual(DeepLinkParser.classifyContentLink("#fragment"), .ignored)
        XCTAssertEqual(DeepLinkParser.classifyContentLink("929/154"), .ignored)
    }
}
