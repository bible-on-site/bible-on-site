using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>Shared validation and filtering for Torah/Haftarah minhag choices.</summary>
public static class MinhagPreferences
{
    public static string AllCustoms => "all";
    public static string AliyahChabad => "חב\"ד";
    public static string AliyahEdotHamizrah => "עדות המזרח";
    public static string AliyahAshkenaz => "אשכנז";
    public static string HaftaraSefaradi => "sefaradi";
    public static string HaftaraAshkenazi => "ashkenazi";
    public static string HaftaraTemani => "temani";

    /// <summary>Accepted saved identifiers; index 0 is the reader-facing default rather than a catalogue custom.</summary>
    public static readonly string[] AliyahCustoms = [AllCustoms, AliyahChabad, AliyahEdotHamizrah, AliyahAshkenaz];
    public static readonly string[] HaftaraCustoms = [AllCustoms, HaftaraSefaradi, HaftaraAshkenazi, HaftaraTemani];

    /// <summary>Hebrew picker labels parallel to <see cref="AliyahCustoms"/>.</summary>
    public static readonly string[] AliyahCustomLabels = ["כל המנהגים", AliyahChabad, AliyahEdotHamizrah, AliyahAshkenaz];

    /// <summary>Hebrew picker labels parallel to <see cref="HaftaraCustoms"/>.</summary>
    public static readonly string[] HaftaraCustomLabels = ["כל המנהגים", "ספרדים", "אשכנזים", "תימנים"];

    public static string NormalizeAliyahCustom(string? value) =>
        AliyahCustoms.Contains(value) ? value! : AllCustoms;

    public static string NormalizeHaftaraCustom(string? value) =>
        HaftaraCustoms.Contains(value) ? value! : AllCustoms;

    /// <summary>
    /// The Haftarah readings visible for a saved custom. Variants whose id
    /// names several customs are shared; when a parasha publishes no variant
    /// for the custom, every published variant stays visible as the documented
    /// fallback rather than dropping the reading.
    /// </summary>
    public static List<AuxiliaryReading> VisibleHaftarot(IEnumerable<AuxiliaryReading> haftarot, string custom)
    {
        var all = haftarot.ToList();
        custom = NormalizeHaftaraCustom(custom);
        if (custom == AllCustoms)
        {
            return all;
        }
        var matches = all.Where(haftara => HaftaraCustomsOf(haftara.Id).Contains(custom)).ToList();
        return matches.Count > 0 ? matches : all;
    }

    /// <summary>
    /// Selects the division layers a saved custom represents, independently per
    /// reading/scheme: a matching custom substitute wins; otherwise the common
    /// division renders only when the catalogue documents it as that custom's
    /// fallback. Null fallback metadata marks legacy/unclassified data and stays
    /// visible rather than dropping the reading division.
    /// </summary>
    public static List<AliyahLayer> VisibleAliyahLayers(IEnumerable<AliyahLayer> layers, string custom)
    {
        var all = layers.ToList();
        custom = NormalizeAliyahCustom(custom);
        if (custom == AllCustoms)
        {
            return all;
        }
        var visible = new List<AliyahLayer>();
        foreach (var group in all.GroupBy(layer => (layer.ReadingId, layer.SchemeId)))
        {
            var matches = group.Where(layer => layer.CustomId == custom).ToList();
            if (matches.Count > 0)
            {
                visible.AddRange(matches);
                continue;
            }
            var fallback = group.FirstOrDefault(layer =>
                layer.CustomId is null &&
                (layer.FallbackCustomIds is null || layer.FallbackCustomIds.Contains(custom)));
            if (fallback is not null)
            {
                visible.Add(fallback);
            }
        }
        return visible;
    }

    internal static string[] HaftaraCustomsOf(string id) =>
        id.StartsWith("haftara-", StringComparison.Ordinal)
            ? id["haftara-".Length..].Split('-', StringSplitOptions.RemoveEmptyEntries)
            : [];
}
