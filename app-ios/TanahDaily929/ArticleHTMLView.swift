import SwiftUI
import TanahFeatureState
import WebKit

struct ArticleHTMLView: UIViewRepresentable {
    let detail: ArticleDetailPresentation
    let fontSize: Double
    let searchPhrase: String?
    let onContentLink: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        makeWebView(coordinator: context.coordinator)
    }

    func makeWebView(coordinator: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = coordinator
        webView.accessibilityIdentifier = "ArticleDetailHTML"
        webView.isOpaque = false
        webView.backgroundColor = .clear
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        update(webView, coordinator: context.coordinator)
    }

    func update(_ webView: WKWebView, coordinator: Coordinator) {
        coordinator.onContentLink = onContentLink
        coordinator.phrase = searchPhrase
        guard coordinator.detail != detail || coordinator.fontSize != fontSize else { return }
        coordinator.detail = detail
        coordinator.fontSize = fontSize
        coordinator.allowsDocumentLoad = true
        let html = ArticleHTMLDocument.render(detail: detail, fontSize: fontSize)
        webView.loadHTMLString(html, baseURL: ArticleHTMLDocument.baseURL)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var detail: ArticleDetailPresentation?
        var fontSize: Double?
        var phrase: String?
        var allowsDocumentLoad = false
        var onContentLink: ((URL) -> Void)?

        func webView(
            _ webView: WKWebView,
            decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if allowsDocumentLoad, action.navigationType == .other,
                action.request.url == ArticleHTMLDocument.baseURL
            {
                allowsDocumentLoad = false
                decisionHandler(.allow)
                return
            }
            guard action.navigationType == .linkActivated, let url = action.request.url else {
                decisionHandler(.cancel)
                return
            }
            if ArticleHTMLDocument.isSameDocumentFragment(url) {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            onContentLink?(url)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard let phrase = phrase?.trimmingCharacters(in: .whitespacesAndNewlines), !phrase.isEmpty else {
                return
            }
            webView.callAsyncJavaScript(
                Self.highlight,
                arguments: ["phrase": phrase],
                in: nil,
                in: .defaultClient
            ) { _ in }
        }

        private static let highlight = """
            const article = document.getElementById('article-content');
            const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, node =>
                node.parentElement.closest('script, style, template, [hidden]')
                    ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
            const nodes = [];
            let text = '';
            while (walker.nextNode()) {
                const node = walker.currentNode;
                nodes.push([node, text.length]);
                text += node.data;
            }
            const start = text.indexOf(phrase);
            if (start < 0) return;
            const end = start + phrase.length;
            let first;
            for (const [node, offset] of nodes) {
                if (offset >= end || offset + node.length <= start) continue;
                const range = document.createRange();
                range.setStart(node, Math.max(0, start - offset));
                range.setEnd(node, Math.min(node.length, end - offset));
                const mark = document.createElement('mark');
                range.surroundContents(mark);
                first ??= mark;
            }
            first?.scrollIntoView({block: 'start'});
            """
    }
}
