import Foundation

/// Converts the stored HTML abstract into the bounded plain-text preview used
/// by native article cards. Production abstracts lead with an h1 title; when
/// that shape is present the h1 is the preview, matching the existing app.
public enum ArticlePreviewProjection {
    public static func previewText(abstract: String?) -> String {
        guard let abstract, !abstract.isEmpty else {
            return ""
        }
        return normalizeWhitespace(decodeEntities(htmlToPlainText(abstract)))
    }

    // NSString ranges use UTF-16 offsets. Only an unquoted '>' terminates a tag.
    private static func tagEnd(in source: NSString, after start: Int) -> Int? {
        var quote: unichar?
        for index in (start + 1)..<source.length {
            let unit = source.character(at: index)
            if let delimiter = quote {
                if unit == delimiter {
                    quote = nil
                }
            } else if unit == 0x22 || unit == 0x27 {
                quote = unit
            } else if unit == 0x3E {
                return index + 1
            }
        }
        return nil
    }

    private static func htmlToPlainText(_ html: String) -> String {
        let source = String(html.drop(while: \.isWhitespace)) as NSString
        var hasLeadingHeading = false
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
                position = commentEnd(in: source, after: position + 4)
                continue
            }

            guard canOpenMarkup(in: source, at: position) else {
                output += "<"
                position += 1
                continue
            }
            guard let end = tagEnd(in: source, after: position) else {
                output += source.substring(from: position)
                break
            }

            let tag = source.substring(with: NSRange(location: position, length: end - position))
            let name = tagName(tag)
            if position == 0 {
                hasLeadingHeading = name == "h1" && !isClosingTag(tag)
            }
            if hasLeadingHeading, name == "h1", isClosingTag(tag) {
                break
            }
            if name == "script" || name == "style", !isClosingTag(tag) {
                position = skippedScriptOrStyleEnd(in: source, tagName: name, after: end)
                continue
            }
            if blockTags.contains(name), output.last?.isWhitespace != true {
                output += " "
            }
            position = end
        }
        return output
    }

    private static func commentEnd(in source: NSString, after start: Int) -> Int {
        let close = source.range(of: "-->", range: NSRange(location: start, length: source.length - start))
        return close.location == NSNotFound ? source.length : NSMaxRange(close)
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
            if character.isWhitespace || character == "/" || character == ">" {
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
