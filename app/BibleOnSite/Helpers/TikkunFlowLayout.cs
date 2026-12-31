using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Pure layout engine for the תיקון קוראים continuous flow. Greedily wraps the
/// word sequence into lines, then fully justifies every complete line by
/// distributing the leftover width into the ordinary inter-word gaps, so lines
/// fill the text column like a printed tikkun. Positions are computed
/// right-to-left: the first word of a line sits at the right edge.
///
/// Besides the width budget, a rendered line is capped at
/// <see cref="MaxLineLetters"/> Hebrew base letters (א-ת including final
/// forms; niqqud, taamim, maqaf, spaces, punctuation and numerals add zero —
/// #2839). The count spans the whole line, so pasuk markers, qri-note text and
/// repeated שניים מקרא copies all weigh in, and it resets whenever a line is
/// emitted (including section breaks). Words never split: when the next word
/// would exceed either budget it moves to the next line. A single word whose
/// own letter count exceeds the cap cannot be broken, so it keeps its own line
/// intact — the unavoidable exception — rather than being split or dropped.
///
/// Section markers are first-class layout instructions, never drawn text:
/// <list type="bullet">
/// <item>{פ} (פתוחה) ends the current line — it stays naturally aligned (right
/// edge, ragged left) leaving the remainder blank, and the next section starts
/// on a new line. When the section already ended exactly at the line edge (the
/// marker arrives on an empty line), a whole blank line is left instead, per the
/// classic boundary form.</item>
/// <item>{ס} (סתומה) leaves a gap of nine Hebrew letters (measured as the width
/// of <see cref="StumaProbe"/> at the active font size) between the sections and
/// continues on the same line when the next word fits after the gap. When it
/// does not — including the case with room for the gap but not the word — the
/// responsive fallback keeps the break visible: the current line ends naturally
/// and the continuation starts on the next line indented by the same gap
/// (the indented-continuation form of סתומה).</item>
/// </list>
/// Intentional gaps are fixed slots and never absorb justification stretch, so
/// the blank spaces survive full justification. A paragraph's last line (before
/// {פ}, before a {ס} fallback, or at the end of the perek) is not stretched.
/// The only platform input is the measure delegate, keeping the whole algorithm
/// unit-testable.
/// </summary>
public static class TikkunFlowLayout
{
    /// <summary>
    /// Maximum Hebrew base letters on one rendered line (#2839). Niqqud,
    /// taamim, maqaf, spaces and punctuation count zero toward it.
    /// </summary>
    public static int MaxLineLetters { get; } = 34;

    /// <summary>
    /// סתומה gap yardstick — the width of nine Hebrew letters. Measured with the
    /// active font/size, so the gap scales with the reader's text size instead of
    /// copying the website's fixed pixel gap.
    /// </summary>
    public static string StumaProbe { get; } = "אשר אשר אשר";

    private const float Epsilon = 0.01f;

    /// <summary>A word with its drawing position, measured width, resolved style and canonical pasuk metadata.</summary>
    public sealed record PlacedWord(string Text, float X, float Y, float Width, float FontSize,
        bool IsBold, Color? TextColor, int PasukNum)
    {
        internal string FeatureMask { get; init; } = string.Empty;
    }

    /// <summary>The laid-out words plus the total flow height.</summary>
    public sealed record Result(IReadOnlyList<PlacedWord> Words, float Height, int LineCount);

    /// <summary>
    /// One item on the line being assembled: the word, its width, the fixed slot
    /// that precedes it (leading indent for the first word, then an inter-word
    /// space or a סתומה gap), and whether that slot may absorb justification
    /// stretch (only ordinary inter-word spaces stretch; gaps and indents are
    /// intentional blank space).
    /// </summary>
    private sealed record LineItem(TikkunWord Word, float Width, float Slot, bool Stretchable);

    /// <param name="words">The word sequence from <see cref="TikkunKorimTextBuilder.BuildWords"/>.</param>
    /// <param name="measureWidth">Measures a word: (text, fontSize, isBold) → width in the same units as <paramref name="maxWidth"/>.</param>
    /// <param name="baseFontSize">Base pasuk font size; a word's effective size is its FontSizeScale × this.</param>
    /// <param name="maxWidth">Text column width.</param>
    /// <param name="lineHeightFactor">Line height multiplier (matches the pasuk list's 1.4).</param>
    public static Result Layout(
        IReadOnlyList<TikkunWord> words,
        Func<string, float, bool, float> measureWidth,
        float baseFontSize,
        float maxWidth,
        float lineHeightFactor) =>
        Layout(words, measureWidth, baseFontSize, maxWidth, lineHeightFactor, 0);

    // Word measurements already include internal gaps. Add the spacing
    // on both sides of ordinary inter-word spaces in the layout pass.
    internal static Result Layout(
        IReadOnlyList<TikkunWord> words,
        Func<string, float, bool, float> measureWidth,
        float baseFontSize,
        float maxWidth,
        float lineHeightFactor,
        float letterSpacing) =>
        Layout(words, (text, size, bold, _) => measureWidth(text, size, bold), baseFontSize, maxWidth,
            lineHeightFactor, letterSpacing);

    internal static Result Layout(
        IReadOnlyList<TikkunWord> words,
        Func<string, float, bool, string, float> measureWidth,
        float baseFontSize,
        float maxWidth,
        float lineHeightFactor,
        float letterSpacing)
    {
        var lineHeight = baseFontSize * lineHeightFactor;
        var spaceWidth = measureWidth(" ", baseFontSize, false, string.Empty) + 2 * letterSpacing;
        var stumaGap = measureWidth(StumaProbe, baseFontSize, false, string.Empty);
        var placed = new List<PlacedWord>(words.Count);
        var line = new List<LineItem>();
        var lineWidth = 0f;
        var lineLetters = 0;
        var y = 0f;
        var lineCount = 0;
        var pendingStuma = false;

        void EmitBlankLine()
        {
            y += lineHeight;
            lineCount++;
        }

        void FlushLine(bool justify)
        {
            lineCount++;
            var stretchable = 0;
            for (var i = 1; i < line.Count; i++)
            {
                if (line[i].Stretchable)
                {
                    stretchable++;
                }
            }
            var extra = justify && stretchable > 0
                ? Math.Max(0, (maxWidth - lineWidth) / stretchable)
                : 0f;
            var x = maxWidth;
            foreach (var item in line)
            {
                x -= item.Slot + (item.Stretchable ? extra : 0f);
                x -= item.Width;
                placed.Add(new PlacedWord(item.Word.Text, x, y, item.Width,
                    item.Word.FontSizeScale * baseFontSize, item.Word.IsBold, item.Word.TextColor,
                    item.Word.PasukNum) { FeatureMask = item.Word.FeatureMask });
            }
            y += lineHeight;
            line.Clear();
            lineWidth = 0f;
            lineLetters = 0;
        }

        foreach (var word in words)
        {
            switch (word.Kind)
            {
                case TikkunWordKind.Ptuha:
                    if (line.Count > 0)
                    {
                        // Paragraph end: leave the rest of the line blank (natural,
                        // not justified). If the section already filled the line to
                        // the edge there is no visible remainder, so a full blank
                        // line is left — the classic boundary form of פתוחה.
                        var endedAtEdge = lineWidth >= maxWidth - Epsilon;
                        FlushLine(justify: false);
                        if (endedAtEdge)
                        {
                            EmitBlankLine();
                        }
                    }
                    else if (placed.Count > 0 || lineCount > 0)
                    {
                        // The marker arrived on an already-empty line (boundary
                        // or consecutive marker): the blank remainder is a whole line.
                        EmitBlankLine();
                    }
                    pendingStuma = false;
                    break;

                case TikkunWordKind.Stuma:
                    // Resolved when the next word is measured: inline gap when the
                    // word fits after it, otherwise an indented continuation.
                    pendingStuma = true;
                    break;

                default:
                    {
                        // The canvas scales a single unbreakable run to the
                        // column when necessary. Keep its RTL origin in bounds.
                        var width = Math.Min(maxWidth, measureWidth(word.Text,
                            word.FontSizeScale * baseFontSize, word.IsBold, word.FeatureMask));
                        float slot;
                        bool stretchable;
                        if (line.Count == 0)
                        {
                            slot = pendingStuma ? stumaGap : 0f;
                            stretchable = false;
                            // A word wider than the column keeps at most the room
                            // that is left for it (overlong words are never dropped).
                            if (slot + width > maxWidth)
                            {
                                slot = Math.Max(0, maxWidth - width);
                            }
                        }
                        else
                        {
                            slot = pendingStuma ? stumaGap : spaceWidth;
                            stretchable = !pendingStuma;
                        }

                        var needed = lineWidth + slot + width;
                        // Letter cap (#2839): the next whole word wraps when it
                        // would push the line's Hebrew-letter count past
                        // MaxLineLetters, even when width remains. The cap never
                        // splits a word — an unbreakable word longer than the cap
                        // stays intact on its own line (documented exception).
                        var letters = HebrewLetters(word.Text);
                        var overWidth = needed > maxWidth + Epsilon;
                        var overLetters = lineLetters + letters > MaxLineLetters;
                        if (line.Count > 0 && (overWidth || overLetters))
                        {
                            // Wrap: an ordinary overflow justifies the completed
                            // line; a {ס} that has no room for gap + word ends it
                            // naturally and the continuation starts indented by
                            // the gap (indented-continuation form).
                            FlushLine(justify: !pendingStuma);
                            slot = pendingStuma ? stumaGap : 0f;
                            stretchable = false;
                            if (slot + width > maxWidth)
                            {
                                slot = Math.Max(0, maxWidth - width);
                            }
                            line.Add(new LineItem(word, width, slot, stretchable));
                            lineWidth = slot + width;
                            lineLetters = letters;
                        }
                        else
                        {
                            line.Add(new LineItem(word, width, slot, stretchable));
                            lineWidth += slot + width;
                            lineLetters += letters;
                        }
                        pendingStuma = false;
                        break;
                    }
            }
        }

        // The last line of the perek ends a paragraph — natural alignment.
        if (line.Count > 0)
        {
            FlushLine(justify: false);
        }

        return new Result(placed, y, lineCount);
    }

    /// <summary>
    /// Counts the Hebrew base letters (א-ת, final forms included) in a rendered
    /// word for the <see cref="MaxLineLetters"/> budget. Niqqud, taamim, maqaf,
    /// spaces, punctuation and numerals contribute zero (#2839).
    /// </summary>
    internal static int HebrewLetters(string text) => text.Count(GimatryHelper.IsHebrewLetter);
}
