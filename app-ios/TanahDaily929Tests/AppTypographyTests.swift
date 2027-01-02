import SwiftUI
import TanahFeatureState
import UIKit
import WebKit
import XCTest

@testable import TanahDaily929

final class AppTypographyTests: XCTestCase {
    private let faces: [(AppTypography.Weight, String)] = [
        (.regular, "AlHeperekUI-Regular"),
        (.semibold, "AlHeperekUI-SemiBold"),
        (.bold, "AlHeperekUI-Bold")
    ]

    @MainActor
    func testReaderUsesBundledPointChangesAndOrdinaryHebrew() throws {
        XCTAssertNotNil(Bundle.main.url(forResource: "reading", withExtension: "json"))
        func value(_ pasuk: Int, _ segment: Int, _ word: String) -> String {
            TaamimVariants.displayValue(
                perekID: 115, pasuk: pasuk, segmentIndex: segment, canonical: word, mode: .meshulav
            )
        }
        XCTAssertEqual(value(2, 5, "וְאָמַרְתָּ֣"), "וְאָֽמַרְתָּ֣")
        XCTAssertEqual(value(4, 2, "הַשְּׁבִיעִ֗ת"), "הַשְּׁבִיעִ֗ת")
        XCTAssertEqual(value(10, 4, "הַחֲמִשִּׁים֙"), "הַֽחֲמִשִּׁים֙")
        XCTAssertEqual(value(2, 5, "בְּרֵאשִׁית"), "בְּרֵאשִׁית")
    }

    @MainActor
    func testBundledFacesRegisterWithTheirExpectedFamilyName() throws {
        for (_, name) in faces {
            XCTAssertNotNil(Bundle.main.url(forResource: name, withExtension: "ttf"))
            let font = try XCTUnwrap(UIFont(name: name, size: 17))
            XCTAssertEqual(font.familyName, "Al Heperek Font UI")
            XCTAssertEqual(font.fontName, name)
        }
    }

    @MainActor
    func testTypographyUsesEachFaceAndScalesWithDynamicType() throws {
        let normal = UITraitCollection(preferredContentSizeCategory: .large)
        let accessibility = UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        for (weight, name) in faces {
            XCTAssertEqual(weight.postScriptName, name)
            XCTAssertEqual(AppTypography.font(.body, weight: weight), .custom(name, size: 17, relativeTo: .body))
            let smallFont = try XCTUnwrap(AppTypography.uiFont(.body, weight: weight, compatibleWith: normal))
            let largeFont = try XCTUnwrap(AppTypography.uiFont(.body, weight: weight, compatibleWith: accessibility))
            XCTAssertEqual(smallFont.fontName, name)
            XCTAssertEqual(largeFont.fontName, name)
            XCTAssertEqual(smallFont.pointSize, 17)
            XCTAssertGreaterThan(largeFont.pointSize, smallFont.pointSize)
        }
    }

    @MainActor
    func testFixedTypographyPreservesAnAlreadyScaledPointSize() {
        let scaledSize: CGFloat = 37
        for (weight, name) in faces {
            let font = AppTypography.fixedFont(size: scaledSize, weight: weight)
            XCTAssertEqual(font, .custom(name, fixedSize: scaledSize))
            XCTAssertNotEqual(font, AppTypography.font(size: scaledSize, weight: weight))
        }
    }

    @MainActor
    func testWebKitLoadsAllThreeArticleFacesFromTheBundle() async throws {
        let webView = WKWebView()
        let loaded = expectation(description: "Article document loaded")
        let navigation = ArticleLoadObserver(loaded: loaded)
        webView.navigationDelegate = navigation
        let detail = ArticleDetailPresentation(articleID: 7, snapshot: nil)
        let html = ArticleHTMLDocument.render(detail: detail, fontSize: 17)
        webView.loadHTMLString(html, baseURL: ArticleHTMLDocument.baseURL)
        await fulfillment(of: [loaded], timeout: 10)
        XCTAssertTrue(webView.navigationDelegate === navigation)

        let result = try await webView.callAsyncJavaScript(
            """
            const weights = [400, 600, 700];
            return Promise.all(weights.map(async weight =>
                (await document.fonts.load(weight + " 17px 'Al Heperek UI'", "אב")).length === 1));
            """,
            arguments: [:],
            in: nil,
            contentWorld: .defaultClient
        )
        XCTAssertEqual(result as? [Bool], [true, true, true])
    }
}

@MainActor
private final class ArticleLoadObserver: NSObject, WKNavigationDelegate {
    let loaded: XCTestExpectation

    init(loaded: XCTestExpectation) {
        self.loaded = loaded
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded.fulfill()
    }
}
