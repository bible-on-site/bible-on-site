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
    /// Hide point ordering controls and the paseq with the cantillation layer.
    /// </summary>
    public static string StripMarks(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var builder = new System.Text.StringBuilder(text.Length);
        foreach (var c in text.Where(c => c != '\u05c0' && !NiqqudReading.IsMark(c)))
        {
            builder.Append(c);
        }
        return builder.ToString();
    }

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
            var reading = NiqqudReading.ForSegment(pasuk, i);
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
                    AppendText(words, new("(קְרִי: "), QriNoteColor, NoteFontScale, bold: false,
                        joinPrevious, pasuk.PasukNum);
                    AppendText(words, reading, reciting ? RecitingColor : QriNoteColor,
                        1f, bold: false, glueToPrevious: false, pasukNum: pasuk.PasukNum);
                    AppendText(words, new(")"), QriNoteColor, NoteFontScale, bold: false,
                        glueToPrevious: true, pasukNum: pasuk.PasukNum);
                    break;

                case SegmentType.Ktiv:
                case SegmentType.Qri: // same-as-ktiv qri — plain text
                    // הסתר שם השם applies at display time only — segments stay canonical.
                    AppendText(words, reading, reciting ? RecitingColor : null,
                        1f, bold: false, joinPrevious, pasuk.PasukNum);
                    break;

                default:
                    throw new ArgumentOutOfRangeException(nameof(segment), segment.Type,
                        "Unknown verse segment type");
            }

            joinPrevious = reading.Text.EndsWith('־');
        }
    }

    /// <summary>
    /// Splits a text piece into space-free words. The first word glues onto the
    /// previous word when <paramref name="glueToPrevious"/> is set (maqaf runs and
    /// the closing ")" of a qri note); empty pieces emit nothing.
    /// </summary>
    private static void AppendText(List<TikkunWord> words, NiqqudReading reading, Color? color,
        float scale, bool bold, bool glueToPrevious, int pasukNum)
    {
        var text = reading.Text;
        var mask = reading.Ranges == null ? string.Empty :
            string.Create(text.Length, reading.Ranges, static (digits, ranges) =>
            {
                digits.Fill('0');
                foreach (var range in ranges)
                {
                    digits.Slice(range.Start, range.Length).Fill((char)('0' + (int)range.Features));
                }
            });
        var glue = glueToPrevious;
        foreach (var range in text.AsSpan().Split(' '))
        {
            var piece = text[range];
            if (piece.Length == 0) { continue; }
            var features = mask.Length == 0 ? string.Empty : mask[range];
            if (glue && words.Count > 0 && words[^1].Kind == TikkunWordKind.Text)
            {
                var previous = words[^1];
                words[^1] = previous with
                {
                    Text = previous.Text + piece,
                    FeatureMask = previous.FeatureMask.Length == 0 && features.Length == 0 ? string.Empty :
                        previous.FeatureMask.PadRight(previous.Text.Length, '0') + features.PadRight(piece.Length, '0')
                };
            }
            else
            {
                words.Add(new TikkunWord(piece, color, scale, bold, PasukNum: pasukNum) { FeatureMask = features });
            }
            glue = false;
        }
    }
}
