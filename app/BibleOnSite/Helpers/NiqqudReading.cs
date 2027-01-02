using System.Text;
using System.Text.Json;
using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Offline display edition. The verse coordinates and checksum refer to the
/// original segment, including any maqaf, paseq or sof pasuq. The returned
/// text is ordinary Unicode even on surfaces without OpenType support.
/// </summary>
internal readonly record struct NiqqudReading(string Text, IReadOnlyList<NiqqudRange>? Ranges = null)
{
    internal sealed record Edition(int Version, string[][] Chapters);

    internal NiqqudSpan CreateSpan() => new(Text, Ranges);

    private static readonly Lazy<string[][]> EmbeddedChapters = new(() =>
    {
        using var stream = typeof(NiqqudReading).Assembly.GetManifestResourceStream("niqqud-reading.json");
        return Load(stream);
    });

    internal static string[][] Load(Stream? stream)
    {
        try
        {
            return stream != null && JsonSerializer.Deserialize(stream, AppJsonContext.Default.NiqqudEdition)
                is { Version: 1, Chapters: { } chapters } ? chapters : [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    internal static NiqqudReading ForSegment(Pasuk pasuk, int index)
    {
        var segment = pasuk.Segments[index];
        if (segment.Type == SegmentType.Ptuha) { return new(" {פ} "); }
        if (segment.Type == SegmentType.Stuma) { return new(" {ס} "); }

        var rawIndex = pasuk.SegmentIndexOffset + index;
        var reading = segment.Type == SegmentType.Qri && pasuk.PerekId > 0
            ? Decode(segment.Value, FindToken(EmbeddedChapters.Value, pasuk.PerekId, pasuk.PasukNum, rawIndex))
            : new NiqqudReading(segment.Value);
        // An explicit Decalogue melody can equal the raw word even when the
        // combined edition changes its accents. Resolve the selected mode last.
        var selected = TaamimVariants.DisplayValue(pasuk.PerekId, pasuk.PasukNum, rawIndex + 1, reading.Text);
        var masked = DivineNameMasking.MaskText(selected);
        return masked == reading.Text ? reading : new(masked);
    }

    internal static ReadOnlySpan<char> FindToken(string[][] chapters, int perek, int pasuk, int index)
    {
        if (perek > 0 && perek <= chapters.Length && chapters[perek - 1] is { } verses &&
            pasuk > 0 && pasuk <= verses.Length)
        {
            var verse = verses[pasuk - 1].AsSpan();
            foreach (var range in verse.Split('.'))
            {
                if (index == 0) { return verse[range]; }
                index--;
            }
        }
        return [];
    }

    internal static NiqqudReading Decode(string original, ReadOnlySpan<char> token)
    {
        var unchanged = new NiqqudReading(original);
        if (token.Length <= 4 || !Matches(original, token[..4]))
        {
            return unchanged;
        }

        var payload = token[4..];
        var separator = payload.IndexOf('@');
        var features = separator < 0 ? payload : payload[..separator];
        var edits = separator < 0 ? [] : payload[(separator + 1)..];
        if (features.ContainsAnyExceptInRange('0', '7') || (separator >= 0 && edits.IsEmpty))
        {
            return unchanged;
        }

        StringBuilder? text = edits.IsEmpty ? null : new(original.Length);
        List<NiqqudRange>? ranges = null;
        var letter = 0;
        var pairCount = 0;
        var pos = 0;
        while (pos < original.Length)
        {
            var outputStart = text?.Length ?? pos;
            var c = original[pos];
            pos++;
            text?.Append(c);
            if (c is < 'א' or > 'ת') { continue; }

            var marks = TakeMarks(original, ref pos);
            if (!edits.IsEmpty && edits[0] is >= 'A' and <= 'Z' && edits[0] - 'A' == letter)
            {
                var end = 1;
                marks = TakeMarks(edits, ref end);
                edits = edits[end..];
            }
            text?.Append(marks);

            if (letter < features.Length && features[letter] != '0')
            {
                var flags = (NiqqudFeatures)(features[letter] - '0');
                if (!HasExpectedMarks(flags, marks, pairCount)) { return unchanged; }
                if (flags.HasFlag(NiqqudFeatures.PashtaPair)) { pairCount++; }
                ranges ??= [];
                ranges.Add(new(outputStart, 1 + marks.Length, flags));
            }
            letter++;
        }

        // Reject partial edits, duplicate/out-of-order letters and lone ss06.
        return !edits.IsEmpty || letter < features.Length || pairCount is not (0 or 2)
            ? unchanged
            : new(text?.ToString() ?? original, ranges);
    }

    private static ReadOnlySpan<char> TakeMarks(ReadOnlySpan<char> text, scoped ref int pos)
    {
        var start = pos;
        while (pos < text.Length && IsMark(text[pos])) { pos++; }
        return text[start..pos];
    }

    private static bool HasExpectedMarks(NiqqudFeatures flags, ReadOnlySpan<char> marks, int pairCount) =>
        (!flags.HasFlag(NiqqudFeatures.ShevaNa) || marks.Contains('\u05b0')) &&
        (!flags.HasFlag(NiqqudFeatures.DageshHazak) || marks.Contains('\u05bc')) &&
        (!flags.HasFlag(NiqqudFeatures.PashtaPair) || marks.Contains(pairCount == 0 ? '\u05a8' : '\u0599'));

    private static bool Matches(string value, ReadOnlySpan<char> checksum)
    {
        var hash = 0;
        foreach (var c in value) { hash = (hash * 31 + c) & 0xffff; }
        Span<char> expected = stackalloc char[4];
        hash.TryFormat(expected, out _, "x4");
        return checksum.SequenceEqual(expected);
    }

    internal static bool IsMark(char c) => c is >= '\u0591' and <= '\u05bd' or '\u05bf' or
        '\u05c1' or '\u05c2' or '\u05c4' or '\u05c5' or '\u05c7' or '\u034f' or '\u200c' or '\u200d';
}
