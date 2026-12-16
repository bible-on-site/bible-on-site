using System.Text;

namespace BibleOnSite.Helpers;

/// <summary>
/// A styled character range inside <see cref="HtmlRenderPlan.Text"/>. Ranges
/// are half-open ([Start, End)) in the flattened text; <see cref="Scale"/> is
/// the run's font scale already multiplied by the heading multiplier for its
/// level, so platforms can map one value onto their relative-size primitive.
/// </summary>
public readonly record struct HtmlRenderSpan(
    int Start, int End,
    bool Bold, bool Italic, bool Underline, bool Strikethrough,
    int BaselineShift, double Scale, string? Link, bool Accent)
{
    /// <summary>A span carrying no styling needs no native span at all.</summary>
    public bool IsPlain =>
        !Bold && !Italic && !Underline && !Strikethrough &&
        BaselineShift == 0 && Math.Abs(Scale - 1.0) < 0.0001 && Link is null && !Accent;
}

/// <summary>
/// Flattened render model for HTML commentary: the exact text the platform
/// view displays plus the styled ranges it carries. Horizontal-rule positions
/// are character boundaries in <see cref="Text"/> where platforms paint native
/// separators; no separator glyph enters the text itself. Produced entirely
/// from the managed <see cref="HtmlRuns"/> pipeline — platform handlers map it
/// onto their native span types (Android SpannableStringBuilder, etc.) without
/// re-parsing markup.
/// </summary>
public sealed record HtmlRenderPlan(
    string Text, IReadOnlyList<HtmlRenderSpan> Spans, IReadOnlyList<HtmlQuoteBlock> QuoteBlocks,
    IReadOnlyList<int> HorizontalRulePositions)
{
    /// <summary>
    /// Parses <paramref name="html"/> into runs and flattens them into display
    /// text with styled ranges. When <paramref name="rtl"/> is set a leading
    /// Right-to-Left Mark (U+200F) anchors the bidi paragraph direction — the
    /// same marker the Android Html.FromHtml path inserted — even when the
    /// text is short or starts with neutral characters. The h1-h3 multipliers
    /// resolve heading runs to a final <see cref="HtmlRenderSpan.Scale"/> so
    /// font settings reach the platform inside the plan.
    /// </summary>
    public static HtmlRenderPlan Build(string? html, bool rtl, double h1Scale, double h2Scale, double h3Scale)
    {
        var parsed = HtmlRuns.Parse(html);
        var runs = parsed.Runs;
        var length = 0;
        foreach (var run in runs)
        {
            length += run.Text.Length;
        }
        var text = new StringBuilder(length + 1);
        if (rtl)
        {
            text.Append('\u200F');
        }
        var spans = new List<HtmlRenderSpan>(runs.Count);
        foreach (var run in runs)
        {
            var start = text.Length;
            text.Append(run.Text);
            var scale = run.FontScale * HeadingScale(run.HeadingLevel, h1Scale, h2Scale, h3Scale);
            var span = new HtmlRenderSpan(start, text.Length, run.Bold, run.Italic,
                run.Underline, run.Strikethrough, run.BaselineShift, scale, run.Link, run.Accent);
            if (!span.IsPlain)
            {
                spans.Add(span);
            }
        }
        // The RLM prefix shifts every run position by one — quote ranges
        // computed in run space slide along with it (#3443).
        var shift = rtl ? 1 : 0;
        var quoteBlocks = HtmlRuns.QuoteBlocks(runs)
            .Select(block => block with { Start = block.Start + shift, End = block.End + shift })
            .ToList();
        /* Position zero is the boundary before the document itself: it stays
           before the RLM prefix rather than becoming a position after it. */
        var horizontalRulePositions = parsed.HorizontalRulePositions
            .Select(position => position == 0 ? 0 : position + shift)
            .ToList();
        return new HtmlRenderPlan(text.ToString(), spans, quoteBlocks, horizontalRulePositions);
    }

    /// <summary>
    /// Resolves a separator boundary to the whole display paragraph it follows,
    /// or to the first paragraph when the boundary opens the document. The
    /// End index includes the paragraph's trailing newline when one exists.
    /// </summary>
    internal static (int Start, int End, bool Before)? HorizontalRuleParagraph(string text, int position)
    {
        if (text.Length == 0)
        {
            return null;
        }
        position = Math.Clamp(position, 0, text.Length);
        if (position == 0)
        {
            var firstBreak = text.IndexOf('\n');
            return (0, firstBreak < 0 ? text.Length : firstBreak + 1, true);
        }

        var end = position;
        if (text[position - 1] != '\n')
        {
            var nextBreak = position < text.Length ? text.IndexOf('\n', position) : -1;
            end = nextBreak < 0 ? text.Length : nextBreak + 1;
        }
        var previousBreak = end >= 2 ? text.LastIndexOf('\n', end - 2) : -1;
        return (previousBreak + 1, end, false);
    }

    /// <summary>
    /// Heading runs take the view's h1-h3 font-size multipliers; levels deeper
    /// than h3 share the h3 multiplier, mirroring the iOS attributed-string
    /// factory's level mapping.
    /// </summary>
    private static double HeadingScale(int level, double h1Scale, double h2Scale, double h3Scale) => level switch
    {
        1 => h1Scale,
        2 => h2Scale,
        >= 3 => h3Scale,
        _ => 1.0
    };
}
