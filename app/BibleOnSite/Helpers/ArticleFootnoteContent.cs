using System.Text;
using System.Text.RegularExpressions;

namespace BibleOnSite.Helpers;

/// <summary>
/// The counted/reference split of article HTML (#3876). The reference half
/// still renders — it simply owns no measured reading-progress height.
/// </summary>
public readonly record struct ArticleContentSplit(string CountedHtml, string? ReferenceHtml);

/// <summary>A media-aware article fragment paired with its progress ownership.</summary>
public readonly record struct ArticleMixedContentSegment(ContentSegment Segment, bool Counted);

/// <summary>
/// Recognizes article footnote/endnote apparatus once for both metric-block
/// alignment and native rendering. Canonical editor output is an
/// <c>ol.footnotes</c>/<c>ul.footnotes</c> list; legacy long-form articles use
/// a labelled section; ARIA endnote containers use <c>doc-endnotes</c>.
/// Inline footnote references are reference material too, but ordinary
/// superscripts remain prose.
/// </summary>
public static class ArticleFootnoteContent
{
    private static readonly HashSet<string> ContainerTags = new(StringComparer.Ordinal)
    {
        "ol", "ul", "section", "aside", "div",
    };

    private static readonly HashSet<string> FootnoteAriaLabels = new(StringComparer.OrdinalIgnoreCase)
    {
        "הערות", "הערות שוליים", "footnotes", "endnotes",
    };

    private static readonly HashSet<string> VoidTags = new(StringComparer.Ordinal)
    {
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
        "meta", "param", "source", "track", "wbr",
    };

    private static readonly Regex FootnoteSupPattern = new(
        "<sup(?=[\\s>])[^>]*>[\\s\\S]*?</sup>",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static readonly Regex FootnoteReferenceMarkerPattern = new(
        "doc-noteref|footnote-ref|href\\s*=\\s*[\"']#[^\"']*(?:fn:|note-)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static readonly Regex TrailingParagraphPattern = new(
        "<p(?=[\\s>])[^>]*>(?:(?!</p>)[\\s\\S])*</p>\\s*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private readonly record struct OpenTag(string Name, string StartTag);

    private readonly record struct TagMatch(
        int End,
        string Name,
        bool Closing,
        bool Terminated,
        bool SelfClosing,
        string Raw);

    private readonly record struct HtmlScan(List<OpenTag> OpenTags, int? FootnoteContainerStart);

    /// <summary>
    /// Stored metric rows stop before recognized footnote apparatus and drop
    /// recognized inline reference sups. This is the counting-only form; the
    /// rendered article keeps both parts visible.
    /// </summary>
    public static string StripForCounting(string html)
    {
        var containerStart = FindFootnoteContainerStart(html);
        var main = containerStart is { } start ? html[..start] : html;
        return FootnoteSupPattern.Replace(
            main,
            match => FootnoteReferenceMarkerPattern.IsMatch(match.Value)
                ? string.Empty
                : match.Value);
    }

    /// <summary>
    /// Split rendered article HTML at the first recognized footnote/endnote
    /// container, preserving balanced wrappers on both sides. A trailing run
    /// of reference-only paragraphs moves with the apparatus as well: the
    /// metric writer strips their sups, so leaving their height inside the
    /// prose view would still delay completion.
    /// </summary>
    public static ArticleContentSplit SplitForRendering(string html)
    {
        if (string.IsNullOrEmpty(html))
        {
            return new ArticleContentSplit(html, null);
        }
        var containerStart = FindFootnoteContainerStart(html);
        var boundary = containerStart ?? html.Length;
        boundary = MoveBoundaryOverTrailingReferenceOnlyParagraphs(html, boundary);
        if (containerStart is null && boundary == html.Length)
        {
            return new ArticleContentSplit(html, null);
        }

        var openTags = ScanHtml(html, boundary, stopAtFootnoteContainer: false).OpenTags;
        var counted = new StringBuilder(html[..boundary]);
        for (var i = openTags.Count - 1; i >= 0; i--)
        {
            counted.Append("</").Append(openTags[i].Name).Append('>');
        }
        var reference = new StringBuilder();
        foreach (var tag in openTags)
        {
            reference.Append(tag.StartTag);
        }
        reference.Append(html[boundary..]);
        return new ArticleContentSplit(counted.ToString(), reference.ToString());
    }

    /// <summary>
    /// Split the complete article before media extraction. An endnote that
    /// contains audio/video can then span extracted fragments while every
    /// fragment keeps the correct counted/reference ownership (#3876).
    /// </summary>
    public static List<ArticleMixedContentSegment> SplitMixedSegments(string html)
    {
        var split = SplitForRendering(html);
        var result = new List<ArticleMixedContentSegment>();
        void Add(string fragment, bool counted)
        {
            if (string.IsNullOrWhiteSpace(fragment))
            {
                return;
            }
            foreach (var segment in HtmlMediaExtractor.ExtractSegments(fragment))
            {
                result.Add(new ArticleMixedContentSegment(segment, counted));
            }
        }

        Add(split.CountedHtml, counted: true);
        if (!string.IsNullOrWhiteSpace(split.ReferenceHtml))
        {
            Add(split.ReferenceHtml, counted: false);
        }
        return result;
    }

    private static int? FindFootnoteContainerStart(string html) =>
        ScanHtml(html, html.Length, stopAtFootnoteContainer: true).FootnoteContainerStart;

    private static int MoveBoundaryOverTrailingReferenceOnlyParagraphs(string html, int boundary)
    {
        while (boundary > 0)
        {
            var match = TrailingParagraphPattern.Match(html[..boundary]);
            if (!match.Success)
            {
                break;
            }
            // The counting twin strips recognized footnote-reference sups. If
            // nothing word-bearing remains in the final paragraph, its height
            // belongs to the uncounted apparatus rather than the prose axis.
            if (ReadableBlockCounter.Count(match.Value) > 0)
            {
                break;
            }
            boundary = match.Index;
        }
        return boundary;
    }

    /// <summary>
    /// Scan quote-aware HTML tags up to <paramref name="end"/>, tracking the
    /// currently open elements. The scanner is deliberately small, but it is
    /// HTML-aware rather than a string offset guess: quoted attribute values
    /// may carry '&gt;', void/self-closing tags do not nest, and a closing tag
    /// implicitly closes its unclosed descendants.
    /// </summary>
    private static HtmlScan ScanHtml(string html, int end, bool stopAtFootnoteContainer)
    {
        var openTags = new List<OpenTag>();
        int? footnoteContainerStart = null;
        var i = 0;
        while (i < end)
        {
            if (html[i] != '<')
            {
                i += 1;
                continue;
            }
            if (i + 3 < end && html[i + 1] == '!' && html[i + 2] == '-' && html[i + 3] == '-')
            {
                var commentEnd = html.IndexOf("-->", i + 4, end - (i + 4), StringComparison.Ordinal);
                if (commentEnd < 0)
                {
                    break;
                }
                i = commentEnd + 3;
                continue;
            }
            if (ParseTagAt(html, i, end) is not { } tag)
            {
                i += 1;
                continue;
            }
            if (!tag.Terminated)
            {
                break;
            }
            if (tag.Closing)
            {
                CloseTag(openTags, tag.Name);
            }
            else
            {
                if (stopAtFootnoteContainer && IsFootnoteContainer(tag))
                {
                    footnoteContainerStart = i;
                    break;
                }
                if (tag.Name.Length > 0 && !tag.SelfClosing && !VoidTags.Contains(tag.Name))
                {
                    openTags.Add(new OpenTag(tag.Name, tag.Raw));
                }
            }
            i = tag.End;
        }
        return new HtmlScan(openTags, footnoteContainerStart);
    }

    private static void CloseTag(List<OpenTag> openTags, string name)
    {
        for (var i = openTags.Count - 1; i >= 0; i--)
        {
            if (openTags[i].Name == name)
            {
                openTags.RemoveRange(i, openTags.Count - i);
                return;
            }
        }
    }

    private static bool IsFootnoteContainer(TagMatch tag)
    {
        if (!ContainerTags.Contains(tag.Name))
        {
            return false;
        }
        var attributes = ParseAttributes(tag.Raw, tag.Name);
        if (attributes.TryGetValue("class", out var classes) &&
            classes.Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                .Any(value => value.Equals("footnotes", StringComparison.OrdinalIgnoreCase) ||
                    value.Equals("endnotes", StringComparison.OrdinalIgnoreCase)))
        {
            return true;
        }
        if (attributes.TryGetValue("role", out var role) &&
            role.Equals("doc-endnotes", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }
        return tag.Name == "section" &&
            attributes.TryGetValue("aria-label", out var label) &&
            FootnoteAriaLabels.Contains(label);
    }

    /// <summary>
    /// HTML tag whitespace is ASCII-only (HTML Standard 13.1.1): space, tab,
    /// LF, FF and CR. A nonbreaking space inside a tag belongs to the nearest
    /// attribute name or value rather than separating tokens, so
    /// <c>char.IsWhiteSpace</c> must not be used here.
    /// </summary>
    private static bool IsHtmlWhitespace(char c)
    {
        return c is ' ' or '\t' or '\n' or '\f' or '\r';
    }

    /// <summary>
    /// Parse attributes structurally: exact names outside quoted values, with
    /// quoted, single-quoted and unquoted values all accepted.
    /// </summary>
    private static Dictionary<string, string> ParseAttributes(string rawTag, string tagName)
    {
        var attributes = new Dictionary<string, string>(StringComparer.Ordinal);
        // Callers pass a complete open tag, so the final '>' is outside the
        // attribute span. Excluding it lets malformed/trailing forms terminate
        // naturally instead of depending on the tag close as a sentinel.
        var end = rawTag.Length - 1;
        var i = 1 + tagName.Length;
        while (i < end)
        {
            while (i < end && IsHtmlWhitespace(rawTag[i]))
            {
                i += 1;
            }
            if (i >= end)
            {
                break;
            }
            if (rawTag[i] == '/')
            {
                i += 1;
                continue;
            }
            var nameStart = i;
            while (i < end && !IsHtmlWhitespace(rawTag[i]) && rawTag[i] is not '=' and not '/')
            {
                i += 1;
            }
            var name = rawTag[nameStart..i].ToLowerInvariant();
            while (i < end && IsHtmlWhitespace(rawTag[i]))
            {
                i += 1;
            }
            var value = string.Empty;
            if (i < end && rawTag[i] == '=')
            {
                i += 1;
                while (i < end && IsHtmlWhitespace(rawTag[i]))
                {
                    i += 1;
                }
                if (i < end && (rawTag[i] == '"' || rawTag[i] == '\''))
                {
                    var quote = rawTag[i++];
                    var valueStart = i;
                    // The attribute scan can disagree with ParseTagAt's
                    // context-free quote pairing: a quote character inside an
                    // unquoted value is literal for attribute parsing but
                    // opened or closed a quote in the tag scan. The closing
                    // quote is therefore not guaranteed inside this tag, and
                    // an unterminated value simply runs to the tag end.
                    while (i < end && rawTag[i] != quote)
                    {
                        i += 1;
                    }
                    if (i >= end)
                    {
                        // Browsers swallow the rest of the tag into an
                        // unterminated quoted value, so the attribute never
                        // yields a clean value and nothing after it can parse.
                        break;
                    }
                    value = rawTag[valueStart..i];
                    i += 1;
                }
                else
                {
                    var valueStart = i;
                    while (i < end && !IsHtmlWhitespace(rawTag[i]))
                    {
                        i += 1;
                    }
                    value = rawTag[valueStart..i];
                }
            }
            if (name.Length > 0)
            {
                attributes[name] = value;
            }
        }
        return attributes;
    }

    /// <summary>
    /// Parse a tag starting at <c>html[start] === '&lt;'</c>. Returns null
    /// when the angle bracket is literal text. The scan for '&gt;' is
    /// quote-aware so an attribute value cannot truncate the tag.
    /// </summary>
    private static TagMatch? ParseTagAt(string html, int start, int end)
    {
        var next = start + 1 < end ? html[start + 1] : '\0';
        if (next == '\0' || !(IsAsciiLetter(next) || next is '/' or '!' or '?'))
        {
            return null;
        }
        var i = start + 1;
        var closing = false;
        if (html[i] == '/')
        {
            closing = true;
            i += 1;
        }
        var name = new StringBuilder();
        while (i < end && IsTagNameChar(html[i]))
        {
            name.Append(char.ToLowerInvariant(html[i]));
            i += 1;
        }

        var quote = '\0';
        var terminated = false;
        while (i < end)
        {
            var c = html[i];
            if (quote != '\0')
            {
                if (c == quote)
                {
                    quote = '\0';
                }
            }
            else if (c is '"' or '\'')
            {
                quote = c;
            }
            else if (c == '>')
            {
                terminated = true;
                i += 1;
                break;
            }
            i += 1;
        }

        var raw = html[start..i];
        var inside = raw[..^1].TrimEnd();
        return new TagMatch(
            i,
            name.ToString(),
            closing,
            terminated,
            inside.EndsWith('/'),
            raw);
    }

    private static bool IsAsciiLetter(char c) => c is >= 'a' and <= 'z' or >= 'A' and <= 'Z';

    private static bool IsTagNameChar(char c) => IsAsciiLetter(c) || c is >= '0' and <= '9';
}
