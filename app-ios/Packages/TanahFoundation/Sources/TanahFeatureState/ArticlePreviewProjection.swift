import Foundation

/// Converts the stored HTML abstract into the bounded plain-text preview used
/// by native article cards. Production abstracts lead with an h1 title; when
/// that shape is present the h1 is the preview, matching the existing app.
public enum ArticlePreviewProjection {
    public static func previewText(abstract: String?) -> String {
        guard let abstract, !abstract.isEmpty else {
            return ""
        }
        let source = leadingH1Content(in: abstract) ?? abstract
        return normalizeWhitespace(decodeEntities(htmlToPlainText(source)))
    }

    private static func leadingH1Content(in html: String) -> String? {
        let closedPattern = #"^\s*<h1\b[^>]*>([\s\S]*?)</h1\s*>"#
        if let content = firstCapture(in: html, pattern: closedPattern) {
            return content
        }
        let openingPattern = #"^\s*<h1\b[^>]*>"#
        guard let expression = try? NSRegularExpression(pattern: openingPattern, options: [.caseInsensitive]),
            let match = expression.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
            let range = Range(match.range, in: html)
        else {
            return nil
        }
        return String(html[range.upperBound...])
    }

    private static func firstCapture(in html: String, pattern: String) -> String? {
        guard let expression = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
            let match = expression.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
            match.numberOfRanges > 1,
            let range = Range(match.range(at: 1), in: html)
        else {
            return nil
        }
        return String(html[range])
    }

    private static func htmlToPlainText(_ html: String) -> String {
        let source = html as NSString
        var output = ""
        var position = 0
        while position < source.length {
            if character(in: source, at: position) != "<" {
                let nextTag = source.range(
                    of: "<",
                    range: NSRange(location: position, length: source.length - position)
                )
                let end = nextTag.location == NSNotFound ? source.length : nextTag.location
                output += source.substring(with: NSRange(location: position, length: end - position))
                position = end
                continue
            }

            if source.substringAt(position, length: 4, equals: "<!--") {
                let commentContentStart = position + 4
                let close = source.range(
                    of: "-->",
                    range: NSRange(location: commentContentStart, length: source.length - commentContentStart)
                )
                position = close.location == NSNotFound ? source.length : close.location + 3
                continue
            }

            guard canOpenMarkup(in: source, at: position) else {
                output += "<"
                position += 1
                continue
            }
            let tagClose = source.range(
                of: ">",
                range: NSRange(location: position + 1, length: source.length - position - 1)
            )
            guard tagClose.location != NSNotFound else {
                output += source.substring(from: position)
                break
            }

            let tag = source.substring(with: NSRange(location: position, length: tagClose.location - position + 1))
            let name = tagName(tag)
            if name == "script" || name == "style", !isClosingTag(tag) {
                position = skippedScriptOrStyleEnd(in: source, tagName: name, after: tagClose.location + 1)
                continue
            }
            if blockTags.contains(name), output.last?.isWhitespace != true {
                output += " "
            }
            position = tagClose.location + 1
        }
        return output
    }

    private static func character(in source: NSString, at position: Int) -> String {
        source.substring(with: NSRange(location: position, length: 1))
    }

    private static func canOpenMarkup(in source: NSString, at position: Int) -> Bool {
        guard position + 1 < source.length else {
            return false
        }
        let next = character(in: source, at: position + 1)
        return next.range(of: #"[A-Za-z/!?]"#, options: .regularExpression) != nil
    }

    private static func isClosingTag(_ tag: String) -> Bool {
        tag.hasPrefix("</")
    }

    private static func tagName(_ tag: String) -> String {
        var index = tag.index(after: tag.startIndex)
        if index < tag.endIndex, tag[index] == "/" {
            index = tag.index(after: index)
        }
        var name = ""
        while index < tag.endIndex {
            let character = tag[index]
            guard character.isLetter || character.isNumber else {
                break
            }
            name.append(character)
            index = tag.index(after: index)
        }
        return name.lowercased()
    }

    private static func skippedScriptOrStyleEnd(in source: NSString, tagName: String, after position: Int) -> Int {
        let closePattern = "</\(tagName)\\s*>"
        guard let expression = try? NSRegularExpression(pattern: closePattern, options: [.caseInsensitive]) else {
            return source.length
        }
        let searchRange = NSRange(location: position, length: source.length - position)
        guard let close = expression.firstMatch(in: source as String, range: searchRange) else {
            return source.length
        }
        return close.range.location + close.range.length
    }

    private static func decodeEntities(_ text: String) -> String {
        var output = ""
        var index = text.startIndex
        while index < text.endIndex {
            guard text[index] == "&", let end = entityEnd(in: text, from: index) else {
                output.append(text[index])
                index = text.index(after: index)
                continue
            }
            let bodyStart = text.index(after: index)
            let body = String(text[bodyStart..<end])
            if let decoded = decodedEntity(body) {
                output += decoded
                index = text.index(after: end)
            } else {
                output.append(text[index])
                index = text.index(after: index)
            }
        }
        return output
    }

    private static func entityEnd(in text: String, from start: String.Index) -> String.Index? {
        var index = text.index(after: start)
        var scanned = 0
        while index < text.endIndex, scanned < 32 {
            if text[index] == ";" {
                return index
            }
            if text[index].isWhitespace || text[index] == "&" {
                return nil
            }
            scanned += 1
            index = text.index(after: index)
        }
        return nil
    }

    private static func decodedEntity(_ body: String) -> String? {
        if body.hasPrefix("#") {
            let hex = body.dropFirst().first == "x" || body.dropFirst().first == "X"
            let digits = body.dropFirst(hex ? 2 : 1)
            guard !digits.isEmpty, let scalarValue = UInt32(digits, radix: hex ? 16 : 10),
                let scalar = UnicodeScalar(scalarValue)
            else {
                return nil
            }
            return String(scalar)
        }
        return namedEntities[body]
    }

    private static func normalizeWhitespace(_ text: String) -> String {
        text.split { $0.isWhitespace }.joined(separator: " ")
    }

    private static let namedEntities = [
        "amp": "&",
        "lt": "<",
        "gt": ">",
        "quot": "\"",
        "apos": "'",
        "nbsp": " ",
        "ndash": "-",
        "mdash": "-",
        "hellip": "..."
    ]

    private static let blockTags: Set<String> = [
        "article",
        "blockquote",
        "br",
        "div",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "li",
        "ol",
        "p",
        "section",
        "table",
        "td",
        "th",
        "tr",
        "ul"
    ]
}

extension NSString {
    fileprivate func substringAt(_ position: Int, length: Int, equals expected: String) -> Bool {
        guard position + length <= self.length else {
            return false
        }
        return substring(with: NSRange(location: position, length: length)) == expected
    }
}
