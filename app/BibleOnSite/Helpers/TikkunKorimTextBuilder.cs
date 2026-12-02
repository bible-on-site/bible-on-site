using BibleOnSite.Models;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Helpers;

/// <summary>
/// Builds the drawable word list for the continuous-flow "תיקון קוראים" view.
/// The word list always carries the fully marked/cantillated text: it is the
/// geometry input for measurement and layout, so it must not vary with mark
/// visibility — hiding marks is a paint-time concern handled by
/// <see cref="StripMarks"/> at the drawable (#3265). Canonical
/// <see cref="Pasuk.Text"/> and <see cref="Pasuk.Segments"/> are never touched.
/// </summary>
public static class TikkunKorimTextBuilder
{
    // Resolved per build so a theme flip (which invalidates the flow view) emits
    // the dark-mode variants; all three share the pasuk's span palette (#2601).
    private static Color PasukMarkerColor => Pasuk.QriTextColor;
    private static Color QriNoteColor => Pasuk.QriTextColor;
    private static Color RecitingColor => Pasuk.RecitingText;
    private const float NoteFontScale = 14f / 18f;

    /// <summary>
    /// Removes Hebrew niqqud and taamim while preserving letters, maqaf, sof pasuq,
    /// and all spacing/word order.
    /// Stripped: U+0591–U+05BD (taamim/accents), U+05BF–U+05C2 (niqqud),
    /// U+05C4–U+05C5 (marks), U+05C7 (qamats qatan).
    /// Kept: U+05BE maqaf and U+05C3 sof pasuq — punctuation, not vocalization.
    /// </summary>
    public static string StripMarks(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var builder = new System.Text.StringBuilder(text.Length);
        foreach (var c in text.Where(c => !IsMark(c)))
        {
            builder.Append(c);
        }
        return builder.ToString();
    }

    private static bool IsMark(char c) =>
        c is >= (char)0x0591 and <= (char)0x05BD   // cantillation accents (taamim)
            or >= (char)0x05BF and <= (char)0x05C2 // niqqud
            or >= (char)0x05C4 and <= (char)0x05C5 // upper/lower dots
            or (char)0x05C7;                       // qamats qatan

    /// <summary>
    /// Builds the word sequence for the whole perek — pesukim flow inline, each
    /// preceded by its pasuk-marker word so verse identity is preserved. Typed
    /// {פ}/{ס} section segments become layout tokens (<see cref="TikkunWordKind"/>)
    /// rather than literal text. When <paramref name="repeatEachPasuk"/> is set
    /// (combined with שניים מקרא) every pasuk's words are emitted twice, with the
    /// marker shown only once per pair. Maqaf-joined words remain a single word so
    /// the justified layout never breaks a maqaf pair across lines.
    /// </summary>
    public static IReadOnlyList<TikkunWord> BuildWords(
        IReadOnlyList<Pasuk>? pesukim,
        bool repeatEachPasuk)
    {
        var words = new List<TikkunWord>();
        if (pesukim is null)
        {
            return words;
        }

        var copies = repeatEachPasuk ? 2 : 1;
        foreach (var pasuk in pesukim)
        {
            // One marker is shared by the pair in שניים מקרא mode.
            words.Add(new TikkunWord(pasuk.PasukNumHeb, PasukMarkerColor, NoteFontScale, IsBold: true));

            for (var copy = 0; copy < copies; copy++)
            {
                AppendPasukWords(words, pasuk);
            }
        }
        return words;
    }

    /// <summary>
    /// Walks the pasuk's typed segments so section markers stay layout tokens.
    /// Text segments emit the same words the styled <see cref="Pasuk.FormattedText"/>
    /// would show (same qri/ktiv note text, colors and relative sizes); gesture
    /// recognizers are irrelevant at word level — in תיקון קוראים a tap anywhere
    /// toggles marks and must never trigger selection or playback.
    /// </summary>
    private static void AppendPasukWords(List<TikkunWord> words, Pasuk pasuk)
    {
        // Mirrors Pasuk.BuildFormattedText's spacing: a text segment joins the
        // previous word with no space only when the previous segment ended in a
        // maqaf; section markers and empty segments never glue.
        var joinPrevious = false;
        for (var i = 0; i < pasuk.Segments.Count; i++)
        {
            var segment = pasuk.Segments[i];
            var reciting = pasuk.RecitingSegment == i + 1;
            var displayValue = segment.Type is SegmentType.Ktiv or SegmentType.Qri
                ? TaamimVariants.DisplayValue(pasuk.PerekId, pasuk.PasukNum, pasuk.SegmentIndexOffset + i + 1, segment.Value)
                : segment.Value;
            switch (segment.Type)
            {
                case SegmentType.Ptuha:
                    words.Add(TikkunWord.PtuhaBreak);
                    break;

                case SegmentType.Stuma:
                    words.Add(TikkunWord.StumaGap);
                    break;

                case SegmentType.Qri when segment.IsQriDifferentThanKtiv:
                    // Qri differs from ktiv: "(קְרִי: value)" with note styling —
                    // the note label pieces glue to the value (no space before ")").
                    AppendText(words, "(קְרִי: ", QriNoteColor, NoteFontScale, bold: false,
                        joinPrevious);
                    AppendText(words, DivineNameMasking.MaskText(displayValue), reciting ? RecitingColor : QriNoteColor,
                        1f, bold: false, glueToPrevious: false);
                    AppendText(words, ")", QriNoteColor, NoteFontScale, bold: false,
                        glueToPrevious: true);
                    break;

                case SegmentType.Ktiv:
                case SegmentType.Qri: // same-as-ktiv qri — plain text
                    // הסתר שם השם applies at display time only — segments stay canonical.
                    AppendText(words, DivineNameMasking.MaskText(displayValue), reciting ? RecitingColor : null,
                        1f, bold: false, joinPrevious);
                    break;

                default:
                    throw new ArgumentOutOfRangeException(nameof(segment), segment.Type,
                        "Unknown verse segment type");
            }

            joinPrevious = displayValue.EndsWith('־');
        }
    }

    /// <summary>
    /// Splits a text piece into space-free words. The first word glues onto the
    /// previous word when <paramref name="glueToPrevious"/> is set (maqaf runs and
    /// the closing ")" of a qri note); empty pieces emit nothing.
    /// </summary>
    private static void AppendText(List<TikkunWord> words, string? text, Color? color,
        float scale, bool bold, bool glueToPrevious)
    {
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        var glue = glueToPrevious;
        foreach (var piece in text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            if (glue && words.Count > 0 && words[^1].Kind == TikkunWordKind.Text)
            {
                words[^1] = words[^1] with { Text = words[^1].Text + piece };
            }
            else
            {
                words.Add(new TikkunWord(piece, color, scale, bold));
            }
            glue = false;
        }
    }
}
