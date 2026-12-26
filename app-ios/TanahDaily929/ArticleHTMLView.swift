import SwiftUI
import TanahFeatureState
import WebKit

struct ArticleHTMLView: UIViewRepresentable {
    let detail: ArticleDetailPresentation
    let fontSize: Double
    let searchPhrase: String?
    let onAuthor: () -> Void
    let onContentLink: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.accessibilityIdentifier = "ArticleDetailHTML"
        webView.isOpaque = false
        webView.backgroundColor = .clear
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        let coordinator = context.coordinator
        coordinator.onAuthor = onAuthor
        coordinator.onContentLink = onContentLink
        coordinator.phrase = searchPhrase
        let html = document
        if html != coordinator.html {
            coordinator.html = html
            coordinator.allowsDocumentLoad = true
            webView.loadHTMLString(html, baseURL: ArticleHTMLDocument.baseURL)
        }
    }

    private var document: String {
        let title = Self.escape(detail.title ?? "")
        let name = Self.escape(detail.author?.name ?? "מאמרי המחבר")
        let author = detail.authorID == nil ? "" : "<a href='tanah-author:open'>\(name)</a>"
        let time = detail.readingTime.map { "<p class='badge'>\(Self.escape($0))</p>" } ?? ""
        let lead = detail.abstract.map { "<p class='lead'>\(Self.escape($0))</p>" } ?? ""
        return """
            <!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';
                img-src https://bible-on-site-assets.s3.il-central-1.amazonaws.com;
                base-uri https://xn--febl3a.co.il; form-action 'none'">
            <style>
            :root { color-scheme: light dark; font: \(fontSize)px -apple-system, sans-serif; }
            body {
                max-width: 760px; margin: auto; padding: 16px 24px 32px; line-height: 1.65; overflow-wrap: anywhere;
            }
            h1 { line-height: 1.25; margin: 0 0 .4em; font-size: 1.65em; }
            a { color: LinkText; }
            .badge { font-size: .85em; }
            .lead { font-size: 1.1em; font-weight: 600; white-space: pre-line; }
            #article-content { text-align: justify; }
            img, video, table { max-width: 100%; }
            mark { background: #ffdc73; color: #241900; }
            </style></head><body><header><h1>\(title)</h1>\(author)\(time)\(lead)</header>
            <article id="article-content">\(detail.bodyHTML ?? "")</article></body></html>
            """
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var html: String?
        var phrase: String?
        var allowsDocumentLoad = false
        var onAuthor: (() -> Void)?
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
            if url.absoluteString == "tanah-author:open" {
                onAuthor?()
            } else {
                onContentLink?(url)
            }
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
