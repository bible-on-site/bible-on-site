using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>עשרת הדברות display mode; Meshulav is the canonical dual-marked corpus.</summary>
public enum TaamimMode
{
    Meshulav = 0,
    Tachton = 1,
    Elyon = 2,
}

/// <summary>
/// Offline source-verified variant mapping shared with the website. Lookup is
/// keyed by canonical perek/pasuk/1-based segment coordinates, so the display
/// transform never changes reference or recitation identity.
/// </summary>
public static class TaamimVariants
{
    private static readonly Lazy<Dictionary<string, VariantSegment>> VariantSegments = new(Load);
    private static int _revision;
    private static TaamimMode _mode = TaamimMode.Meshulav;

    public static int Revision => _revision;
    public static TaamimMode Mode => _mode;

    public static void Apply(TaamimMode mode)
    {
        if (_mode == mode) { return; }
        _mode = mode;
        Interlocked.Increment(ref _revision);
        Pasuk.RefreshFormattedCache();
    }

    public static string DisplayValue(int perekId, int pasuk, int segmentIndex, string canonical)
    {
        if (_mode == TaamimMode.Meshulav ||
            !VariantSegments.Value.TryGetValue($"{perekId}:{pasuk}:{segmentIndex}", out var segment))
        {
            return canonical;
        }
        return _mode == TaamimMode.Tachton ? segment.Tachton : segment.Elyon;
    }

    /// <summary>Display text for one typed segment in a possibly clipped pasuk.</summary>
    public static string SegmentDisplayValue(Pasuk pasuk, int segmentListIndex)
    {
        var segment = pasuk.Segments[segmentListIndex];
        return segment.Type is SegmentType.Ktiv or SegmentType.Qri
            ? DisplayValue(pasuk.PerekId, pasuk.PasukNum,
                pasuk.SegmentIndexOffset + segmentListIndex + 1, segment.Value)
            : segment.Value;
    }

    /// <summary>Whether the displayed variant of a segment joins the next word by maqaf.</summary>
    public static bool SegmentEndsWithMaqaf(Pasuk pasuk, int segmentListIndex) =>
        SegmentDisplayValue(pasuk, segmentListIndex).EndsWith('־');

    /// <summary>Whether a canonical perek contains עשרת הדברות variant text.</summary>
    public static bool IsPassagePerek(int perekId) => perekId is 70 or 158;

    /// <summary>Whether an inclusive canonical reading range overlaps either passage.</summary>
    public static bool RangeOverlapsPassage(IScriptureRange range)
    {
        return Overlaps(range, 70, 2, 14) || Overlaps(range, 158, 6, 18);
    }

    public static bool RangesOverlapPassage(IEnumerable<IScriptureRange> ranges) =>
        ranges.Any(RangeOverlapsPassage);

    private static bool Overlaps(IScriptureRange range, int perekId, int startPasuk, int endPasuk)
    {
        static int Ord(int perek, int pasuk) => perek * 1000 + pasuk;
        return Ord(range.StartPerekId, range.StartPasuk) <= Ord(perekId, endPasuk) &&
            Ord(range.EndPerekId, range.EndPasuk) >= Ord(perekId, startPasuk);
    }

    private static Dictionary<string, VariantSegment> Load()
    {
        var assembly = typeof(TaamimVariants).Assembly;
        var name = assembly.GetManifestResourceNames().First(n => n.EndsWith("aseret-hadibrot.json", StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(name)!;
        var mapping = JsonSerializer.Deserialize(stream, TaamimJsonContext.Default.TaamimMapping) ??
            throw new InvalidDataException("עשרת הדברות variant mapping is empty");
        var result = new Dictionary<string, VariantSegment>(StringComparer.Ordinal);
        foreach (var passage in mapping.Passages)
        {
            foreach (var segment in passage.Segments)
            {
                result[$"{passage.PerekId}:{segment.Coordinate}"] = segment;
            }
        }
        return result;
    }

    internal sealed class TaamimMapping
    {
        public List<Passage> Passages { get; set; } = [];
    }
    internal sealed class Passage
    {
        public int PerekId { get; set; }
        public List<VariantSegment> Segments { get; set; } = [];
    }
    internal sealed class VariantSegment
    {
        public string Coordinate { get; set; } = "";
        public string Tachton { get; set; } = "";
        public string Elyon { get; set; } = "";
    }
}

[JsonSourceGenerationOptions(PropertyNameCaseInsensitive = true)]
[JsonSerializable(typeof(TaamimVariants.TaamimMapping))]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class TaamimJsonContext : JsonSerializerContext;
#pragma warning restore S2333
