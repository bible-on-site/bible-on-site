using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Readable-block counting that aligns stored <c>*_metric_block</c> rows
/// with rendered HTML fragments (issue #2607) — the app twin of
/// <c>htmlToReadableSegments</c>: block-boundary closes, br/hr breaks,
/// script/style removal, entity decoding and the word-free-block filter.
/// </summary>
public sealed class ReadableBlockCounterTests
{
    [Fact]
    public void Empty_And_Null_Count_Zero()
    {
        ReadableBlockCounter.Count(null).Should().Be(0);
        ReadableBlockCounter.Count("").Should().Be(0);
    }

    [Fact]
    public void PlainText_CountsAsOneBlock()
    {
        ReadableBlockCounter.Count("בְּרֵאשִׁית בָּרָא").Should().Be(1);
    }

    [Fact]
    public void Paragraphs_SplitIntoBlocks()
    {
        ReadableBlockCounter.Count("<p>א</p><p>ב</p><p>ג</p>").Should().Be(3);
    }

    [Fact]
    public void BlockCloseTags_EndSegments()
    {
        ReadableBlockCounter.Count("<div>one</div><section>two</section><h2>three</h2>").Should().Be(3);
        ReadableBlockCounter.Count("<ul><li>a</li><li>b</li></ul>").Should().Be(2);
    }

    [Fact]
    public void Br_And_Hr_BreakText()
    {
        ReadableBlockCounter.Count("א<br>ב").Should().Be(2);
        ReadableBlockCounter.Count("א<br/>ב<hr>ג").Should().Be(3);
    }

    [Fact]
    public void NestedBlocks_SplitOnlyAtCloses()
    {
        // Only a closing block tag flushes — text around a nested open tag
        // joins the inner block, matching the stored-block scanner.
        ReadableBlockCounter.Count("<div><div>א</div></div>").Should().Be(1);
        ReadableBlockCounter.Count("<div>א<div>ב</div>ג</div>").Should().Be(2);
    }

    [Fact]
    public void InlineTags_DoNotSplit()
    {
        ReadableBlockCounter.Count("<p><b>א</b> <a href='#'>ב</a> <sup>ג</sup></p>").Should().Be(1);
    }

    [Fact]
    public void ScriptsAndStyles_NeverReachASegment()
    {
        ReadableBlockCounter.Count("<p>א</p><script>var x = 'ב';</script><p>ב</p>").Should().Be(2);
        ReadableBlockCounter.Count("<style>p { color: red }</style>א").Should().Be(1);
        // Both in one fragment — each removal round picks the earliest tag.
        ReadableBlockCounter.Count("<script>s</script><style>t</style>א").Should().Be(1);
        ReadableBlockCounter.Count("<style>t</style>א<script>s</script>").Should().Be(1);
        // '<scriptx' is not a script block — its text still counts.
        ReadableBlockCounter.Count("<scriptx>א</scriptx>").Should().Be(1);
        // Hyphenated custom elements are ordinary tags, not raw-text script/style.
        ReadableBlockCounter.Count("<style-note><p>א</p></style-note><p>ב</p>").Should().Be(2);
        ReadableBlockCounter.Count("<script-note><p>א</p></script-note>").Should().Be(1);
        // Uppercase and whitespace before '>' are valid closes; reading resumes.
        ReadableBlockCounter.Count("<script>x</SCRIPT><p>א</p>").Should().Be(1);
        ReadableBlockCounter.Count("<script>x</script ><p>א</p>").Should().Be(1);
        // A letter suffix makes the close a raw-text lookalike, so nothing after
        // it is visible when no valid close follows.
        ReadableBlockCounter.Count("<script>x</scriptx><p>א</p>").Should().Be(0);
        ReadableBlockCounter.Count("<script>x</scriptש><p>א</p>").Should().Be(0);
        // Unterminated script/style raw text consumes through EOF, including a
        // close-prefix fragment that itself reaches EOF without a closing '>'.
        ReadableBlockCounter.Count("א<script").Should().Be(1);
        ReadableBlockCounter.Count("<script>hidden<p>א</p>").Should().Be(0);
        ReadableBlockCounter.Count("<style>hidden<p>א</p>").Should().Be(0);
        ReadableBlockCounter.Count("<script>x</script").Should().Be(0);
    }

    [Fact]
    public void ScriptLookalikesInsideCommentsAndAttributes_DoNotHideVisibleText()
    {
        const string concrete = "<!-- <script>draft --><p>one</p><script>x</script><p>two</p>";
        ReadableBlockCounter.Count(concrete).Should().Be(2);
        ReadableBlockCounter.Count("<p title=\"<script>\">one</p><script>x</script><p>two</p>").Should().Be(2);
        ReadableBlockCounter.Count("<p title='<style>'>one</p><style>x</style><p>two</p>").Should().Be(2);
        // This case scans unquoted attribute text through its whitespace boundary,
        // so the script-looking substring remains attribute text.
        ReadableBlockCounter.Count("<p title=<script x>>one</p><script>x</script><p>two</p>").Should().Be(2);
    }

    [Fact]
    public void ScriptCloseLookalikesInsideOpeningTagAttributes_DoNotLeakRawText()
    {
        ReadableBlockCounter.Count("<script type=\"</script>\"><p>א</p></script><p>ב</p>").Should().Be(1);
        ReadableBlockCounter.Count("<style data-close='</style>'>hidden</style><p>א</p>").Should().Be(1);
        ReadableBlockCounter.Count("<p>א</p><script type=\"unterminated>hidden</script><p>ב</p>").Should().Be(1);
    }

    [Fact]
    public void WordFreeSegments_AreDropped()
    {
        // Whitespace/markup-only blocks are not stored rows.
        ReadableBlockCounter.Count("<p>א</p><p>   </p><p>ב</p>").Should().Be(2);
        ReadableBlockCounter.Count("<p>&nbsp;</p><p>א</p>").Should().Be(1);
        ReadableBlockCounter.Count("<p>—</p><p>א</p>").Should().Be(1);
    }

    [Fact]
    public void Entities_DecodeInsideSegments()
    {
        ReadableBlockCounter.Count("<p>&lt;tag&gt;</p>").Should().Be(1);
        ReadableBlockCounter.Count("א&amp;ב").Should().Be(1);
        // Unknown entities stay literal — and letters inside them count.
        ReadableBlockCounter.Count("&nosuchentity;").Should().Be(1);
    }

    [Fact]
    public void NumericEntities_DecodeOrStayLiteral()
    {
        ReadableBlockCounter.Count("&#65;&#x41;").Should().Be(1);
        // Past the Unicode ceiling — the scanner keeps the entity literal.
        ReadableBlockCounter.Count("&#x110000;").Should().Be(1);
        // Far past int.MaxValue — overflow degrades to literal, never a throw.
        ReadableBlockCounter.Count("&#xFFFFFFFFF;").Should().Be(1);
    }

    [Fact]
    public void SurrogateNumericEntities_BecomeReplacementIndependently()
    {
        ReadableBlockCounter.Count("&#xD800;").Should().Be(0);
        ReadableBlockCounter.Count("&#xD800;&#xDC00;").Should().Be(0);
        // A valid astral scalar remains word-bearing; it must not be confused
        // with independently replaced surrogate-valued references.
        ReadableBlockCounter.Count("&#x10000;").Should().Be(1);
        ReadableBlockCounter.Count("<p>a&#xD800;&#xDC00;b</p>").Should().Be(1);
    }

    [Fact]
    public void PinnedUnicode18_AstralLettersAndNumbersCountAsWordBearing()
    {
        ReadingMetricsUnicodeData.UnicodeVersion.Should().Be("18.0.0");
        foreach (var codePoint in new[] { 0x0870, 0x1E2C0, 0x10D40, 0x16EBE })
        {
            var text = $"<p>{char.ConvertFromUtf32(codePoint)}</p>";
            ReadableBlockCounter.Count(text).Should().Be(1, $"U+{codePoint:X} is a Unicode letter/number");
        }
    }

    [Fact]
    public void HexEntity_RequiresLowercaseX()
    {
        // The shared pattern is '#x' literally — '&#x21;' decodes to a
        // word-free '!' and drops, while '&#X21;' stays literal text whose
        // letters keep the segment.
        ReadableBlockCounter.Count("&#x21;").Should().Be(0);
        ReadableBlockCounter.Count("&#33;").Should().Be(0);
        ReadableBlockCounter.Count("&#X21;").Should().Be(1);
    }

    [Fact]
    public void MalformedEntities_StayLiteralText()
    {
        // An '&' that never closes, an empty body, and bodies outside the
        // entity shape all stay literal text inside the segment.
        ReadableBlockCounter.Count("a & b").Should().Be(1);
        ReadableBlockCounter.Count("&;").Should().Be(0);
        ReadableBlockCounter.Count("&x9;").Should().Be(1);
        ReadableBlockCounter.Count("&#x;").Should().Be(1);
        ReadableBlockCounter.Count("&#12a;").Should().Be(1);
    }

    [Fact]
    public void LiteralLessThan_StaysText()
    {
        ReadableBlockCounter.Count("1 < 2").Should().Be(1);
        // An unterminated tag at EOF stays literal text.
        ReadableBlockCounter.Count("א<tag").Should().Be(1);
    }

    [Fact]
    public void UnterminatedComment_HidesOnlyTheDanglingCommentTail()
    {
        ReadableBlockCounter.Count("<p>א</p><!-- dangling").Should().Be(1);
    }

    [Fact]
    public void Hebrew_And_Digits_Count()
    {
        ReadableBlockCounter.Count("<p>בראשית</p><p>123</p>").Should().Be(2);
        // Niqqud/taamim carry no word char of their own.
        ReadableBlockCounter.Count("<p>ּ֑</p><p>א</p>").Should().Be(1);
    }

    [Fact]
    public void Count_ArticleFootnotesExcluded_OrdinaryListsRemain()
    {
        const string html = "<h2>כותרת</h2><p>ערך<sup id=\"fnref:1\"><a class=\"footnote-ref\" href=\"#fn:1\">1</a></sup></p><ol><li>ראשון</li><li>שני</li></ol><section aria-label=\"הערות שוליים\"><h3>הערות שוליים</h3><ol><li id=\"ps90-note-1\" role=\"doc-footnote\">הערה <a role=\"doc-backlink\" href=\"#ps90-ref-1\">↩</a></li></ol></section>";
        ReadableBlockCounter.Count(html).Should().Be(4);
    }

    [Fact]
    public void Count_CanonicalFootnoteListExcluded()
    {
        const string html = "<p>א</p><ol class=\"footnotes\"><li id=\"fn:1\">ב <a class=\"footnote-backref\" href=\"#fnref:1\">↩</a></li></ol>";
        ReadableBlockCounter.Count(html).Should().Be(1);
    }

    [Fact]
    public void QuotedGreaterThan_InsideCustomElementAttribute_DoesNotLeakIntoBlocks()
    {
        const string html = "<style-note title=\"Score > target\"></style-note><style>p { color: black }</style><p>Visible words</p>";
        ReadableBlockCounter.Count(html).Should().Be(1);
        ReadableBlockCounter.Count("<style-note title=\"Score > target\"></style-note>").Should().Be(0);
    }
}
