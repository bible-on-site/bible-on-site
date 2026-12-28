using System.Globalization;

namespace BibleOnSite.Helpers;

/// <summary>
/// Counts the readable blocks inside one rendered HTML fragment — the stored
/// <c>*_metric_block</c> rows the fragment covers (issue #2607). A direct
/// port of the shared counter's boundary rule
/// (<c>web/shared/reading-metrics/text.ts::htmlToReadableSegments</c>, twin
/// in Rust at <c>web/shared/reading-metrics-rs</c>): script/style blocks
/// vanish, unterminated raw text consumes through EOF, every block-boundary
/// tag (a block element's close, <c>br</c>/<c>hr</c>) ends a segment, and
/// only segments carrying at least one pinned-Unicode letter or digit
/// survive — the same filter that drops word-free block rows server-side.
/// Word counts stay with the stored metric rows; this only aligns their
/// boundaries with the rendered children so scroll progress can attribute
/// them — C# never re-tokenizes the content.
/// </summary>
public static class ReadableBlockCounter
{
    /// <summary>Block-level elements whose close tag ends a readable block —
    /// the same set the shared scanner uses. Inline formatting tags
    /// (b/i/span/a/sup/…) are not boundaries.</summary>
    private static readonly HashSet<string> BlockTags = new(StringComparer.Ordinal)
    {
        "address", "article", "aside", "blockquote", "dd", "details", "dialog",
        "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
        "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav",
        "ol", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot",
        "th", "thead", "tr", "ul",
    };

    /// <summary>Void tags that break text on their own (no close tag needed).</summary>
    private static readonly HashSet<string> VoidBreakTags = new(StringComparer.Ordinal) { "br", "hr" };

    /// <summary>The entities that appear in stored content: the standard XML
    /// set, nbsp, and numeric (decimal/hex) references — mirrored from the
    /// shared decoder.</summary>
    private static readonly Dictionary<string, string> NamedEntities = new(StringComparer.Ordinal)
    {
        ["lt"] = "<",
        ["gt"] = ">",
        ["amp"] = "&",
        ["quot"] = "\"",
        ["apos"] = "'",
        ["nbsp"] = " ",
    };

    /// <summary>
    /// Number of word-bearing readable segments in <paramref name="html"/> —
    /// i.e. how many stored <c>*_metric_block</c> rows the fragment covers.
    /// </summary>
    public static int Count(string? html)
    {
        if (string.IsNullOrEmpty(html))
        {
            return 0;
        }
        return ReadableSegments(ArticleFootnoteContent.StripForCounting(html)).Count(HasWordChar);
    }

    /// <summary>
    /// Split stored HTML into readable-text segments exactly as the shared
    /// scanner does: entities decode inside each segment, scripts and styles
    /// never reach a segment, and every block-boundary tag ends the current
    /// segment.
    /// </summary>
    private static List<string> ReadableSegments(string html)
    {
        var cleaned = StripScriptsAndStyles(html);
        var segments = new List<string>();
        var current = new System.Text.StringBuilder();
        void Flush()
        {
            if (current.Length > 0)
            {
                segments.Add(current.ToString());
                current.Clear();
            }
        }

        var i = 0;
        while (i < cleaned.Length)
        {
            var c = cleaned[i];
            if (c != '<')
            {
                current.Append(c);
                i += 1;
                continue;
            }
            if (i + 3 < cleaned.Length && cleaned[i + 1] == '!' && cleaned[i + 2] == '-' && cleaned[i + 3] == '-')
            {
                var commentEnd = cleaned.IndexOf("-->", i + 4, StringComparison.Ordinal);
                if (commentEnd < 0)
                {
                    break;
                }
                i = commentEnd + 3;
                continue;
            }
            if (ParseTagAt(cleaned, i) is not { } tag)
            {
                // A literal '<' (not followed by a letter, '/', '!' or '?')
                // stays text.
                current.Append(c);
                i += 1;
                continue;
            }
            if (!tag.Terminated)
            {
                // '<tag' dangling at EOF stays literal text.
                current.Append(cleaned, i, cleaned.Length - i);
                break;
            }
            if ((tag.Closing && BlockTags.Contains(tag.Name)) ||
                VoidBreakTags.Contains(tag.Name))
            {
                Flush();
            }
            i = tag.End;
        }
        Flush();
        return segments.Select(DecodeEntities).ToList();
    }

    /// <summary>Remove every <c>&lt;script&gt;…&lt;/script&gt;</c> and
    /// <c>&lt;style&gt;…&lt;/style&gt;</c> block. This is a direct port of the
    /// shared scanner: comments are skipped structurally, tag-like text inside
    /// quoted attributes cannot open a raw-text block, closing-tag lookalikes
    /// such as <c>&lt;/scriptx&gt;</c> do not close one, and unterminated raw
    /// text consumes the remainder through EOF.</summary>
    private static string StripScriptsAndStyles(string text)
    {
        if (!text.Contains('<'))
        {
            return text;
        }
        var output = new System.Text.StringBuilder(text.Length);
        var i = 0;
        while (i < text.Length)
        {
            var lt = text.IndexOf('<', i);
            if (lt < 0)
            {
                output.Append(text, i, text.Length - i);
                break;
            }
            output.Append(text, i, lt - i);
            if (lt + 3 < text.Length && text[lt + 1] == '!' && text[lt + 2] == '-' && text[lt + 3] == '-')
            {
                var commentEnd = text.IndexOf("-->", lt + 4, StringComparison.Ordinal);
                if (commentEnd < 0)
                {
                    output.Append(text, lt, text.Length - lt);
                    break;
                }
                var afterComment = commentEnd + 3;
                output.Append(text, lt, afterComment - lt);
                i = afterComment;
                continue;
            }

            var name = MatchScriptOrStyleOpen(text, lt);
            if (name is not null)
            {
                var at = lt + 1 + name.Length;
                if (at >= text.Length)
                {
                    break;
                }
                // The raw-text scan starts only after the opening tag; a close-looking
                // sequence inside one of its quoted attributes is still attribute text.
                var (openEnd, terminated) = ScanTagEnd(text, at);
                if (!terminated)
                {
                    i = text.Length;
                    continue;
                }
                var closeEnd = FindClosingTagEnd(text, $"</{name}", openEnd);
                i = closeEnd < 0 ? text.Length : closeEnd;
                continue;
            }

            var next = lt + 1 < text.Length ? text[lt + 1] : '\0';
            if (next != '\0' && (IsAsciiLetter(next) || next is '/' or '!' or '?'))
            {
                var (tagEnd, _) = ScanTagEnd(text, lt + 2);
                output.Append(text, lt, tagEnd - lt);
                i = tagEnd;
                continue;
            }
            output.Append('<');
            i = lt + 1;
        }
        return output.ToString();
    }

    /// <summary>Ordinal ASCII-case-insensitive substring search. Only ASCII
    /// letters fold; positions remain positions in the original string even
    /// when a Unicode lowercase mapping would expand.</summary>
    private static int IndexOfAsciiCaseInsensitive(string text, string needle, int fromIndex)
    {
        var lastStart = text.Length - needle.Length;
        for (var start = fromIndex; start <= lastStart; start += 1)
        {
            var matched = true;
            for (var offset = 0; offset < needle.Length; offset += 1)
            {
                var code = text[start + offset];
                var asciiLower = code is >= 'A' and <= 'Z' ? (char)(code + 32) : code;
                if (asciiLower != needle[offset])
                {
                    matched = false;
                    break;
                }
            }
            if (matched)
            {
                return start;
            }
        }
        return -1;
    }

    /// <summary>HTML tag whitespace: space, tab, LF, FF and CR.</summary>
    private static bool IsAsciiWhitespace(char c) =>
        c is ' ' or '\t' or '\n' or '\f' or '\r';

    /// <summary>
    /// Locate the index just past the <c>&gt;</c> of a valid closing tag.
    /// A closing prefix followed by a non-delimiter (for example x or a Hebrew
    /// letter) is skipped so lookalikes inside script/style text cannot end
    /// the raw-text block early.
    /// </summary>
    private static int FindClosingTagEnd(string text, string closePrefix, int from)
    {
        var search = from;
        while (true)
        {
            var closePos = IndexOfAsciiCaseInsensitive(text, closePrefix, search);
            if (closePos < 0)
            {
                return -1;
            }
            var afterName = closePos + closePrefix.Length;
            if (afterName >= text.Length)
            {
                return -1;
            }
            var next = text[afterName];
            if (next == '>')
            {
                return afterName + 1;
            }
            if (IsAsciiWhitespace(next) || next == '/')
            {
                var gtPos = text.IndexOf('>', afterName);
                return gtPos < 0 ? -1 : gtPos + 1;
            }
            search = afterName;
        }
    }

    /// <summary>Return the raw-text element name when text at <paramref name="lt"/>
    /// opens script/style. Only EOF, <c>&gt;</c>, <c>/</c>, or HTML whitespace end
    /// the name, so hyphenated custom elements such as style-note are ordinary tags.</summary>
    private static string? MatchScriptOrStyleOpen(string text, int lt)
    {
        foreach (var name in new[] { "script", "style" })
        {
            var nameStart = lt + 1;
            var nameEnd = nameStart + name.Length;
            if (nameEnd > text.Length)
            {
                continue;
            }
            var matched = true;
            for (var offset = 0; offset < name.Length; offset += 1)
            {
                var code = text[nameStart + offset];
                var asciiLower = code is >= 'A' and <= 'Z' ? (char)(code + 32) : code;
                if (asciiLower != name[offset])
                {
                    matched = false;
                    break;
                }
            }
            if (!matched)
            {
                continue;
            }
            if (nameEnd >= text.Length)
            {
                return name;
            }
            var next = text[nameEnd];
            if (next is '>' or '/' || IsAsciiWhitespace(next))
            {
                return name;
            }
        }
        return null;
    }

    private enum TagScanState
    {
        Normal,
        BeforeValue,
        UnquotedValue,
        QuotedValue,
    }

    /// <summary>Advance from <paramref name="from"/> (inside a tag body)
    /// past the closing <c>&gt;</c> of a tag, ignoring <c>&gt;</c> and
    /// comment-like text inside quoted attribute values. Reports
    /// <c>Terminated: true</c> only when a real unquoted <c>&gt;</c> was found.</summary>
    private static (int End, bool Terminated) ScanTagEnd(string text, int from)
    {
        var j = from;
        var state = TagScanState.Normal;
        var quote = '\0';
        while (j < text.Length)
        {
            var c = text[j];
            if (state == TagScanState.QuotedValue)
            {
                if (c == quote)
                {
                    state = TagScanState.Normal;
                }
            }
            else if (c == '>')
            {
                return (j + 1, true);
            }
            else if (state == TagScanState.Normal)
            {
                if (c == '=')
                {
                    state = TagScanState.BeforeValue;
                }
            }
            else if (state == TagScanState.BeforeValue)
            {
                if (c is '"' or '\'')
                {
                    quote = c;
                    state = TagScanState.QuotedValue;
                }
                else if (!IsAsciiWhitespace(c))
                {
                    state = TagScanState.UnquotedValue;
                }
            }
            else if (IsAsciiWhitespace(c))
            {
                state = TagScanState.Normal;
            }
            j += 1;
        }
        return (text.Length, false);
    }

    private readonly record struct TagMatch(int End, string Name, bool Closing, bool Terminated);

    /// <summary>
    /// Parse a tag starting at <c>text[start] === '&lt;'</c>. Returns null
    /// when the '&lt;' is literal text (not followed by a letter, '/', '!'
    /// or '?'). An unterminated tag consumes to EOF and reports
    /// <c>Terminated: false</c>.
    /// </summary>
    private static TagMatch? ParseTagAt(string text, int start)
    {
        var next = start + 1 < text.Length ? text[start + 1] : '\0';
        if (next == '\0' || !(IsAsciiLetter(next) || next is '/' or '!' or '?'))
        {
            return null;
        }
        var i = start + 1;
        var closing = false;
        if (text[i] == '/')
        {
            closing = true;
            i += 1;
        }
        var name = new System.Text.StringBuilder();
        while (i < text.Length && IsTagNameChar(text[i]))
        {
            name.Append(char.ToLowerInvariant(text[i]));
            i += 1;
        }
        var (end, terminated) = ScanTagEnd(text, i);
        return new TagMatch(end, name.ToString(), closing, terminated);
    }

    /// <summary>Decode the entities that appear in stored content; unknown
    /// or out-of-range references stay literal.</summary>
    private static string DecodeEntities(string text)
    {
        if (!text.Contains('&'))
        {
            return text;
        }
        var output = new System.Text.StringBuilder(text.Length);
        var i = 0;
        while (i < text.Length)
        {
            var amp = text.IndexOf('&', i);
            if (amp < 0)
            {
                output.Append(text, i, text.Length - i);
                break;
            }
            output.Append(text, i, amp - i);
            var semicolon = text.IndexOf(';', amp + 1);
            if (semicolon < 0)
            {
                output.Append(text, amp, text.Length - amp);
                break;
            }
            var body = text[(amp + 1)..semicolon];
            if (!IsEntityBody(body))
            {
                // Not the shared decoder's entity shape — the '&' is literal
                // text and scanning resumes after it, so a real entity that
                // starts inside this span still decodes.
                output.Append('&');
                i = amp + 1;
                continue;
            }
            var decoded = body.StartsWith('#')
                ? DecodeNumeric(
                    body.StartsWith("#x", StringComparison.Ordinal)
                        ? body[2..]
                        : body[1..],
                    body.Length > 1 && body[1] == 'x' ? 16 : 10)
                : NamedEntities.TryGetValue(body, out var named) ? named : null;
            if (decoded is null)
            {
                // Unknown entity — re-emit it literally, '&' through ';'.
                output.Append(text, amp, semicolon - amp + 1);
            }
            else
            {
                output.Append(decoded);
            }
            i = semicolon + 1;
        }
        return output.ToString();
    }

    /// <summary>The shared decoder's entity-body shape:
    /// <c>#x[0-9a-fA-F]+</c> (lowercase x only — the shared pattern rejects
    /// <c>#X</c>), <c>#\d+</c>, or <c>[a-zA-Z]+</c>.</summary>
    private static bool IsEntityBody(string body)
    {
        if (body.Length == 0)
        {
            return false;
        }
        if (body[0] != '#')
        {
            return body.All(IsAsciiLetter);
        }
        if (body.Length > 1 && body[1] == 'x')
        {
            return body.Length > 2 && body.Skip(2).All(IsHexDigit);
        }
        return body.Length > 1 && body.Skip(1).All(c => c is >= '0' and <= '9');
    }

    private static bool IsHexDigit(char c) =>
        c is >= '0' and <= '9' or >= 'a' and <= 'f' or >= 'A' and <= 'F';

    /// <summary>Decode a numeric character reference, or null when the code
    /// point is out of range or overflows — the scanner keeps the entity
    /// literal then. Every surrogate-valued reference independently becomes
    /// U+FFFD under the shared HTML-like numeric-reference contract, so adjacent
    /// surrogate entities can never recombine into an astral scalar.</summary>
    private static string? DecodeNumeric(string digits, int radix)
    {
        var style = radix == 16 ? NumberStyles.HexNumber : NumberStyles.Integer;
        if (!int.TryParse(digits, style, CultureInfo.InvariantCulture, out var codePoint))
        {
            return null;
        }
        if (codePoint is >= 0xD800 and <= 0xDFFF)
        {
            return "\uFFFD";
        }
        return codePoint is >= 0 and <= 0x10FFFF
            ? char.ConvertFromUtf32(codePoint)
            : null;
    }

    /// <summary>A segment counts only when it carries at least one letter or
    /// digit (any script) under the pinned Unicode letter/number table. Scalar
    /// iteration joins surrogate pairs first; per-UTF-16-unit category lookups
    /// would classify every astral letter or digit as a surrogate.</summary>
    private static bool HasWordChar(string text)
    {
        var i = 0;
        while (i < text.Length)
        {
            int codePoint;
            var width = 1;
            if (char.IsHighSurrogate(text[i]) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
            {
                codePoint = char.ConvertToUtf32(text[i], text[i + 1]);
                width = 2;
            }
            else
            {
                codePoint = text[i];
            }
            if (InRanges(ReadingMetricsUnicodeData.WordCharRanges, codePoint))
            {
                return true;
            }
            i += width;
        }
        return false;
    }

    /// <summary>Binary-search inclusive-start/exclusive-end scalar ranges.</summary>
    private static bool InRanges(System.ReadOnlySpan<int> ranges, int codePoint)
    {
        var low = 0;
        var high = ranges.Length / 2;
        while (low < high)
        {
            var middle = (low + high) / 2;
            var start = ranges[middle * 2];
            var end = ranges[middle * 2 + 1];
            if (codePoint < start)
            {
                high = middle;
            }
            else if (codePoint >= end)
            {
                low = middle + 1;
            }
            else
            {
                return true;
            }
        }
        return false;
    }

    /// <summary>ASCII letter — a char-code range beats a regex scan.</summary>
    private static bool IsAsciiLetter(char c) => c is >= 'a' and <= 'z' or >= 'A' and <= 'Z';

    /// <summary>Tag-name characters: ASCII letters and digits.</summary>
    private static bool IsTagNameChar(char c) => IsAsciiLetter(c) || c is >= '0' and <= '9';
}
