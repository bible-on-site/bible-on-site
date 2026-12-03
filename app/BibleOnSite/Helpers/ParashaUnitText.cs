using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Pure transform from a פרשה על הפרק unit's canonical ranges to display
/// rows — the parasha reader's counterpart of <see cref="MasoraUnitText"/>:
/// Torah range first, then each ordered Haftarah variant under its own
/// section header, preserving ordered multi-range readings and intentional
/// repeats. Ranges resolve against the existing pesukim corpus through the
/// shared <see cref="IScriptureRange"/> slice decomposition; no scripture
/// is copied or renumbered.
/// </summary>
public static class ParashaUnitText
{
    /// <summary>
    /// Decomposes every range the unit renders (Torah plus each Haftarah
    /// variant) into per-perek slices in display order — the perushim and
    /// articles scope of the unit. Repeated range overlaps keep distinct
    /// slices; callers dedupe by perek id where a set is needed.
    /// </summary>
    public static List<MasoraUnitText.PerekSlice> PerekSlicesForUnit(ParashaUnit unit) =>
        PerekSlicesForUnit(unit, MinhagPreferences.AllCustoms);

    public static List<MasoraUnitText.PerekSlice> PerekSlicesForUnit(ParashaUnit unit, string haftaraCustom)
    {
        var ranges = new List<ScriptureRange> { unit.TorahRange };
        ranges.AddRange(MinhagPreferences.VisibleHaftarot(unit.Haftarot, haftaraCustom).SelectMany(haftara => haftara.Ranges));
        return ranges.SelectMany(range => MasoraUnitText.PerekSlicesForRange(range)).ToList();
    }

    /// <summary>Distinct perek ids the unit's visible readings overlap, in first-appearance order.</summary>
    public static List<int> PerekIdsForUnit(ParashaUnit unit) =>
        PerekIdsForUnit(unit, MinhagPreferences.AllCustoms);

    public static List<int> PerekIdsForUnit(ParashaUnit unit, string haftaraCustom) =>
        PerekSlicesForUnit(unit, haftaraCustom).Select(slice => slice.PerekId).Distinct().ToList();

    /// <summary>
    /// Builds the display rows for a unit: a "תורה" section header followed
    /// by the Torah range's pesukim, then one "הפטרה - …" section per
    /// ordered variant. Each perek touched by a range gets a subheader and
    /// its pesukim clipped to the canonical bounds (boundary pesukim keep
    /// whole-pasuk granularity; segment indexes, when the contract sets
    /// them, clip through <see cref="MasoraUnitText.ClipPasuk"/>).
    /// </summary>
    /// <param name="unit">The parasha unit.</param>
    /// <param name="loadPasukim">Loads a perek's pesukim (with unclipped segments).</param>
    /// <param name="perekSource">Canonical "sefer perek" label for a perek id.</param>
    /// <param name="fontFactor">User font-scaling factor.</param>
    /// <param name="repeatEachPasuk">שניים מקרא — emit each pasuk twice.</param>
    public static Task<(List<ParashaDisplayItem> Rows, List<Pasuk> TikkunPasukim)> BuildRowsAsync(
        ParashaUnit unit,
        Func<int, Task<List<Pasuk>>> loadPasukim,
        Func<int, string?> perekSource,
        double fontFactor,
        bool repeatEachPasuk) =>
        BuildRowsAsync(unit, loadPasukim, perekSource, fontFactor, repeatEachPasuk,
            MinhagPreferences.AllCustoms, MinhagPreferences.AllCustoms);

    /// <param name="aliyahCustom">Selected aliyah division custom, or all published layers.</param>
    /// <param name="haftaraCustom">Selected Haftarah custom, or all published variants.</param>
    public static async Task<(List<ParashaDisplayItem> Rows, List<Pasuk> TikkunPasukim)> BuildRowsAsync(
        ParashaUnit unit,
        Func<int, Task<List<Pasuk>>> loadPasukim,
        Func<int, string?> perekSource,
        double fontFactor,
        bool repeatEachPasuk,
        string aliyahCustom,
        string haftaraCustom)
    {
        var fontSize = PasukDisplayItems.PasukFontSizeBase * fontFactor;
        var markerFontSize = PasukDisplayItems.PasukMarkerFontSizeBase * fontFactor;
        var rows = new List<ParashaDisplayItem>();
        var tikkunPasukim = new List<Pasuk>();
        var pasukimCache = new Dictionary<int, List<Pasuk>>();
        var markerParts = new Dictionary<(int PerekId, int PasukNum), List<AliyahMarkerPart>>();
        foreach (var layer in MinhagPreferences.VisibleAliyahLayers(unit.AliyahLayers, aliyahCustom))
        {
            var tag = AliyahLayerTag(layer);
            foreach (var boundary in layer.Boundaries)
            {
                var key = (boundary.StartPerekId, boundary.StartPasuk);
                if (!markerParts.TryGetValue(key, out var parts))
                {
                    parts = [];
                    markerParts[key] = parts;
                }
                var part = new AliyahMarkerPart(boundary.Label, boundary.Role, tag, layer.CustomId is not null, $"{layer.ReadingId}:{layer.SchemeId}");
                if (!parts.Contains(part)) { parts.Add(part); }
            }
        }
        var aliyahMarkers = markerParts.ToDictionary(
            pair => pair.Key,
            pair => MergeAliyahMarkerTexts(pair.Value));

        rows.Add(ParashaDisplayItem.SectionHeader("תורה"));
        await AppendReadingRowsAsync(unit.TorahRange, null);
        foreach (var haftara in MinhagPreferences.VisibleHaftarot(unit.Haftarot, haftaraCustom))
        {
            rows.Add(ParashaDisplayItem.SectionHeader($"הפטרה - {haftara.Label}"));
            foreach (var range in haftara.Ranges)
            {
                await AppendReadingRowsAsync(range, haftara.Id);
            }
        }

        return (rows, tikkunPasukim);

        async Task AppendReadingRowsAsync(ScriptureRange range, string? readingScope)
        {
            foreach (var slice in MasoraUnitText.PerekSlicesForRange(range))
            {
                if (!pasukimCache.TryGetValue(slice.PerekId, out var pasukim))
                {
                    pasukim = await loadPasukim(slice.PerekId);
                    pasukimCache[slice.PerekId] = pasukim;
                }
                rows.Add(ParashaDisplayItem.PerekHeader(perekSource(slice.PerekId) ?? string.Empty));
                var endPasuk = Math.Min(slice.EndPasuk, pasukim.Count);
                for (var pasukNum = slice.StartPasuk; pasukNum <= endPasuk; pasukNum++)
                {
                    var pasuk = pasukim[pasukNum - 1];
                    var startIndex = pasukNum == slice.StartPasuk ? slice.StartSegmentIndex : null;
                    var endIndex = pasukNum == slice.EndPasuk ? slice.EndSegmentIndex : null;
                    var clipped = startIndex == null && endIndex == null
                        ? pasuk
                        : MasoraUnitText.ClipPasuk(pasuk, startIndex, endIndex);
                    tikkunPasukim.Add(clipped);
                    if (readingScope is null && aliyahMarkers.TryGetValue((slice.PerekId, pasukNum), out var markerTexts))
                    {
                        foreach (var markerText in markerTexts)
                        {
                            rows.Add(ParashaDisplayItem.AliyahMarker(markerText));
                        }
                    }
                    // Perushim ride the last copy so שניים מקרא reads
                    // מקרא, מקרא, פירוש — the shared PasukDisplayItem contract.
                    rows.Add(ParashaDisplayItem.PasukItem(new PasukDisplayItem(
                        clipped, isRepeatedCopy: false, isLastCopy: !repeatEachPasuk,
                        fontSize, markerFontSize), slice.PerekId, readingScope));
                    if (repeatEachPasuk)
                    {
                        rows.Add(ParashaDisplayItem.PasukItem(new PasukDisplayItem(
                            clipped, isRepeatedCopy: true, isLastCopy: true,
                            fontSize, markerFontSize), slice.PerekId, readingScope));
                    }
                }
            }
        }
    }

    private sealed record AliyahMarkerPart(string Label, string Role, string Tag, bool IsVariant, string LayerKey);

    /// <summary>Visible layer tag: custom, joined-reading context, applicability, and scheme.</summary>
    internal static string AliyahLayerTag(AliyahLayer layer)
    {
        var parts = new List<string>();
        if (layer.CustomLabel is not null)
        {
            parts.Add(layer.CustomId?.StartsWith("alt-", StringComparison.Ordinal) == true
                ? layer.CustomLabel
                : $"מנהג {layer.CustomLabel}");
        }
        if (layer.ReadingKind == "joined")
        {
            parts.Add(string.IsNullOrEmpty(layer.Applicability)
                ? layer.ReadingLabel
                : $"{layer.ReadingLabel} ({layer.Applicability})");
        }
        parts.Add(layer.SchemeLabel);
        return string.Join(" · ", parts);
    }

    /// <summary>
    /// Merges coincident boundaries of the same ordinal/role: an agreeing
    /// custom layer folds away only when the common layer of the same
    /// reading/scheme is also visible; otherwise its tag remains so a saved
    /// custom still identifies the division representing it.
    /// </summary>
    private static List<string> MergeAliyahMarkerTexts(List<AliyahMarkerPart> parts) =>
        parts.GroupBy(part => (part.Label, part.Role))
            .Select(group =>
            {
                var tags = group.Where(part =>
                        !part.IsVariant ||
                        !group.Any(other => !other.IsVariant && other.LayerKey == part.LayerKey))
                    .Select(part => part.Tag)
                    .Distinct()
                    .ToList();
                return $"{group.Key.Label} · {string.Join(" + ", tags)}";
            })
            .Distinct()
            .ToList();

    /// <summary>
    /// Formats a range in original references: "בראשית א א" for a single
    /// pasuk, "בראשית א א-ח" inside one perek, "בראשית א א - ו ח" inside
    /// one sefer, and both full sources for a sefer jump
    /// ("ישעיהו מב ה - ירמיהו ב ג").
    /// </summary>
    public static string RangeLabel(
        IScriptureRange range,
        Func<int, string?> perekSource,
        Func<int, (string SeferName, int PerekNumber, int? Additional)?> perekInfo)
    {
        var startSource = perekSource(range.StartPerekId) ?? string.Empty;
        if (range.StartPerekId == range.EndPerekId)
        {
            return range.StartPasuk == range.EndPasuk
                ? $"{startSource} {range.StartPasuk.ToHebrewLetters()}"
                : $"{startSource} {range.StartPasuk.ToHebrewLetters()}-{range.EndPasuk.ToHebrewLetters()}";
        }

        var start = $"{startSource} {range.StartPasuk.ToHebrewLetters()}";
        var startPerek = perekInfo(range.StartPerekId);
        var endPerek = perekInfo(range.EndPerekId);
        var sameSefer = endPerek is not null
            && startPerek is not null
            && endPerek.Value.SeferName == startPerek.Value.SeferName
            && endPerek.Value.Additional == startPerek.Value.Additional;
        var endRef = sameSefer
            ? endPerek!.Value.PerekNumber.ToHebrewLetters()
            : perekSource(range.EndPerekId) ?? string.Empty;
        return $"{start} - {endRef} {range.EndPasuk.ToHebrewLetters()}";
    }
}
