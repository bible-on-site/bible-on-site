using BibleOnSite.Helpers;
using BibleOnSite.Models;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Article prose/apparatus splitting (#3876): the rendered footnotes stay
/// visible, but their native height never joins the counted reading axis.
/// </summary>
public sealed class ArticleFootnoteContentTests
{
    [Fact]
    public void Split_NoFootnotes_KeepsOneCountedFragment()
    {
        const string html = "<p>גוף</p><p>עוד גוף</p>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be(html);
        split.ReferenceHtml.Should().BeNull();
    }

    [Fact]
    public void Split_CanonicalFootnotes_RendersThemOutsideTheCountedFragment()
    {
        const string html = "<p>גוף</p><ol class=\"footnotes\"><li id=\"fn:1\">הערה ארוכה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().Be("<ol class=\"footnotes\"><li id=\"fn:1\">הערה ארוכה</li></ol>");
        ReadableBlockCounter.Count(split.CountedHtml).Should().Be(1);
        ReadableBlockCounter.Count(split.ReferenceHtml).Should().Be(0,
            "the visible reference view still owns no stored metric blocks");
    }

    [Fact]
    public void Split_NestedFootnotes_RebalancesTheOpenWrapperOnBothSides()
    {
        const string html = "<div class=\"article\"><p>גוף</p><section class=\"footnotes\"><p>הערה</p></section></div>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<div class=\"article\"><p>גוף</p></div>");
        split.ReferenceHtml.Should().Be("<div class=\"article\"><section class=\"footnotes\"><p>הערה</p></section></div>");
    }

    [Fact]
    public void Split_RoleOnlyList_IsReferenceApparatus()
    {
        const string html = "<p>גוף</p><ol role=\"doc-endnotes\"><li>הערה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().Be("<ol role=\"doc-endnotes\"><li>הערה</li></ol>");
    }

    [Fact]
    public void Split_EnglishLabelledSection_IsReferenceApparatus()
    {
        const string html = "<p>גוף</p><section aria-label=\"Endnotes\"><h3>Endnotes</h3><p>הערה</p></section>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().Contain("aria-label=\"Endnotes\"");
    }

    [Fact]
    public void Split_TrailingReferenceOnlyParagraph_MovesWithTheFootnotes()
    {
        const string html = "<p>גוף</p><p><sup id=\"fnref:1\"><a class=\"footnote-ref\" href=\"#fn:1\">1</a></sup></p><ol class=\"footnotes\"><li id=\"fn:1\">הערה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().StartWith("<p><sup id=\"fnref:1\">");
        split.ReferenceHtml.Should().Contain("<ol class=\"footnotes\">");
    }

    [Fact]
    public void Split_OrdinarySuperscriptParagraph_StaysCountedProse()
    {
        const string html = "<p>גוף</p><p>נוסח<sup>2</sup></p><ol class=\"footnotes\"><li>הערה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p><p>נוסח<sup>2</sup></p>");
    }


    [Fact]
    public void Split_CommentedOutEndnotes_DoNotBecomeVisibleReferenceHtml()
    {
        const string html = "<p>גוף</p><!-- <h2>Old notes</h2><ol role=\"doc-endnotes\"><li>Draft note</li></ol> --><ol role=\"doc-endnotes\"><li>הערה חיה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p><!-- <h2>Old notes</h2><ol role=\"doc-endnotes\"><li>Draft note</li></ol> -->");
        split.ReferenceHtml.Should().Be("<ol role=\"doc-endnotes\"><li>הערה חיה</li></ol>");
    }

    [Fact]
    public void Split_MediaFreeLongFootnotes_CompletionStaysAtTheProseBottom()
    {
        var longNotes = string.Join(' ', Enumerable.Repeat("הערה", 500));
        var html = $"<p>גוף קצר</p><section aria-label=\"Endnotes\"><h3>Endnotes</h3><p>{longNotes}</p></section>";
        var split = ArticleFootnoteContent.SplitForRendering(html);
        var storedUnits = new List<ReadingProgressUnit>
        {
            new() { Key = "0", WordCount = 2, CumulativeWords = 2 },
        };
        var regions = CountedContentUnits.Attribute(
            [ReadableBlockCounter.Count(split.CountedHtml)],
            storedUnits);

        regions.Should().ContainSingle();
        // One media-free prose view measures 1000px; the separate 1000px
        // footnote view is not in childExtents at all. At scrollY 500 the
        // prose bottom reaches the 500px viewport bottom, so the article is
        // complete even though the ScrollView can continue through the notes.
        ReadingProgressEngine.Fraction(
            regions,
            totalWords: 2,
            scrollY: 500,
            viewportHeight: 500,
            scrollContentHeight: 2000,
            [(0, 1000)],
            pinCompletionToCountedEnd: true)
            .Should().Be(1);
    }

    [Fact]
    public void Split_DataAttributesAndComments_DoNotStartReferenceApparatus()
    {
        const string html = "<p>גוף</p><!-- <ol role=doc-endnotes><li>טיוטה</li></ol> --><section data-role=\"doc-endnotes\" data-aria-label=\"Endnotes\"><p>עוד גוף</p></section>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.ReferenceHtml.Should().BeNull();
        ReadableBlockCounter.Count(split.CountedHtml).Should().Be(2,
            "HTML comments do not render and data-* attributes are not endnote markers");
    }

    [Fact]
    public void SplitMixedSegments_EndnoteMedia_KeepsBothNoteHalvesUncounted()
    {
        const string html = "<p>גוף</p><section aria-label=\"Endnotes\"><p>הערה לפני</p><audio src=\"https://example.test/note.mp3\"></audio><p>הערה אחרי</p></section>";

        var mixed = ArticleFootnoteContent.SplitMixedSegments(html);
        var mediaIndex = mixed.ToList().FindIndex(item => item.Segment.Kind == SegmentKind.Media);

        mediaIndex.Should().BeGreaterThan(0);
        mixed[mediaIndex].Segment.Type.Should().Be(MediaType.Audio);
        mixed[mediaIndex].Counted.Should().BeFalse();
        mixed[mediaIndex - 1].Segment.Html.Should().Contain("הערה לפני");
        mixed[mediaIndex - 1].Counted.Should().BeFalse();
        mixed[mediaIndex + 1].Segment.Html.Should().Contain("הערה אחרי");
        mixed[mediaIndex + 1].Counted.Should().BeFalse();

        var countedBlocks = mixed
            .Where(item => item.Counted && item.Segment.Kind == SegmentKind.Html)
            .Select(item => ReadableBlockCounter.Count(item.Segment.Html!))
            .ToList();
        countedBlocks.Should().Equal([1]);
        var regions = CountedContentUnits.Attribute(
            countedBlocks,
            [new ReadingProgressUnit { Key = "0", WordCount = 1, CumulativeWords = 1 }]);
        ReadingProgressEngine.Fraction(
            regions,
            totalWords: 1,
            scrollY: 500,
            viewportHeight: 500,
            scrollContentHeight: 2000,
            [(0, 1000)],
            pinCompletionToCountedEnd: true)
            .Should().Be(1, "the endnote player and text after it never delay completion");
    }

    [Fact]
    public void Split_EmptyHtml_ReturnsOnlyTheEmptyCountedFragment()
    {
        var split = ArticleFootnoteContent.SplitForRendering("");

        split.CountedHtml.Should().BeEmpty();
        split.ReferenceHtml.Should().BeNull();
    }

    [Fact]
    public void SplitMixedSegments_NoReferenceFragment_KeepsProseCounted()
    {
        var mixed = ArticleFootnoteContent.SplitMixedSegments("<p>גוף</p>");

        mixed.Should().ContainSingle();
        mixed[0].Counted.Should().BeTrue();
        mixed[0].Segment.Html.Should().Contain("גוף");
    }

    [Fact]
    public void SplitMixedSegments_WhitespaceOnlyHtml_HasNoReadableSegments()
    {
        ArticleFootnoteContent.SplitMixedSegments(" \t\r\n").Should().BeEmpty();
    }

    [Fact]
    public void Split_ReferenceOnlyTailWithoutAContainer_StillLeavesProseCounted()
    {
        const string referenceParagraph = "<p><sup id=\"fnref:1\"><a class=\"footnote-ref\" href=\"#fn:1\">1</a></sup></p>";
        const string html = "<p>גוף</p>" + referenceParagraph;

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().Be(referenceParagraph);
    }

    [Fact]
    public void Split_UnterminatedComment_DoesNotHideApparatusInsideIt()
    {
        const string html = "<p>גוף</p><!-- <ol class=\"footnotes\"><li>טיוטה</li>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be(html);
        split.ReferenceHtml.Should().BeNull();
    }

    [Fact]
    public void Split_LiteralAndTrailingLessThan_RemainCountedText()
    {
        const string html = "<p>גוף</p>1 < 2<";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be(html);
        split.ReferenceHtml.Should().BeNull();
    }

    [Fact]
    public void Split_UppercaseEndnoteContainer_IsRecognizedCaseInsensitively()
    {
        const string html = "<p>גוף</p><OL ROLE=\"doc-endnotes\"><LI>הערה</LI></OL>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<p>גוף</p>");
        split.ReferenceHtml.Should().Be("<OL ROLE=\"doc-endnotes\"><LI>הערה</LI></OL>");
    }

    [Fact]
    public void Split_NonNestableHtmlConstructs_DoNotBecomeOpenWrappers()
    {
        const string html = "<!doctype html><p>גוף</p><div/><br><hr><ol class=\"footnotes\"><li>הערה</li></ol>";

        var split = ArticleFootnoteContent.SplitForRendering(html);

        split.CountedHtml.Should().Be("<!doctype html><p>גוף</p><div/><br><hr>");
        split.ReferenceHtml.Should().Be("<ol class=\"footnotes\"><li>הערה</li></ol>");
    }

    [Fact]
    public void Strip_AttributeSpellings_FollowHtmlAttributeParsing()
    {
        string[] recognizedOpenTags =
        [
            "<ol role=doc-endnotes>",
            "<ol role='doc-endnotes'>",
            "<ol role = \"doc-endnotes\">",
            "<ol\trole=doc-endnotes>",
            "<ol role=doc-endnotes class=extras>",
            "<ol role = doc-endnotes >",
            "<ol role=doc-endnotes />",
            "<ol data-x=\"a>b\" role=doc-endnotes>",
        ];

        foreach (var openTag in recognizedOpenTags)
        {
            var html = "<p>גוף</p>" + openTag + "<li>הערה</li></ol>";
            ArticleFootnoteContent.StripForCounting(html).Should().Be("<p>גוף</p>", openTag);
        }
    }

    [Fact]
    public void Strip_MalformedOrBooleanAttributes_DoNotInventAnEndnoteRole()
    {
        string[] proseOpenTags =
        [
            "<ol hidden>",
            "<ol hidden >",
            "<ol hidden/>",
            "<ol =doc-endnotes>",
            "<ol role = >",
            "<ol role=doc-endnotes/>",
        ];

        foreach (var openTag in proseOpenTags)
        {
            var html = "<p>גוף</p>" + openTag + "<li>עוד גוף</li></ol>";
            ArticleFootnoteContent.StripForCounting(html).Should().Be(html, openTag);
        }
    }

    [Theory]
    [InlineData(' ')]
    [InlineData('\t')]
    [InlineData('\n')]
    [InlineData('\f')]
    [InlineData('\r')]
    public void Strip_AsciiWhitespaceSeparatesAttributes_LikeHtml(char whitespace)
    {
        var html = "<p>גוף</p><ol" + whitespace + "role=doc-endnotes><li>הערה</li></ol>";

        ArticleFootnoteContent.StripForCounting(html).Should().Be("<p>גוף</p>");
    }

    [Fact]
    public void Strip_QuoteInsideUnquotedValue_DoesNotThrowOrInventEndnotes()
    {
        // ParseTagAt's context-free scan pairs the two quote characters, so it
        // accepts the tag as complete. Attribute parsing disagrees: the first
        // quote is literal inside the unquoted class value, and the second
        // opens a role value that never closes inside the tag. The scan must
        // degrade to plain prose instead of reading past the tag end.
        const string html = "<p>גוף</p><ol class=x\" role=\"doc-endnotes><li>עוד גוף</li></ol>";

        ArticleFootnoteContent.StripForCounting(html).Should().Be(html);
    }

    [Fact]
    public void Strip_NonBreakingSpaceInsideTag_DoesNotSeparateAttributes()
    {
        // HTML tag whitespace is ASCII-only. A nonbreaking space becomes part
        // of the attribute name or unquoted value in browsers, so neither the
        // TS scanner nor a DOM parser recognizes these as endnote containers.
        string[] proseOpenTags =
        [
            "<ol\u00A0role=doc-endnotes>",
            "<ol role=doc-endnotes\u00A0>",
            "<ol role\u00A0=doc-endnotes>",
        ];

        foreach (var openTag in proseOpenTags)
        {
            var html = "<p>גוף</p>" + openTag + "<li>עוד גוף</li></ol>";
            ArticleFootnoteContent.StripForCounting(html).Should().Be(html, openTag);
        }
    }
}
