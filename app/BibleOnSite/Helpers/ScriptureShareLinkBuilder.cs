using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Builds the public תנ"ך על הפרק URLs appended to scripture shares (#3885).
/// The perek reader uses `/929/{perekId}#pasuk-{pasuk}`; division readers use
/// their canonical Hebrew unit path and the range anchor's canonical
/// `/pasuk-{perekId}-{pasuk}` coordinates. Invalid or unresolved reading
/// contexts fall back to the precise canonical perek/pasuk URL.
/// </summary>
public static class ScriptureShareLinkBuilder
{
    /// <summary>The public canonical site origin, in the user-facing Hebrew spelling.</summary>
    public static string SiteOrigin => "https://תנך.co.il";

    /// <summary>Builds a canonical whole-perek URL.</summary>
    public static string ForPerek(int perekId) => $"{SiteOrigin}/929/{perekId}";

    /// <summary>Builds a canonical perek URL at one pasuk anchor.</summary>
    public static string ForPerek(int perekId, int pasukNumber) =>
        pasukNumber > 0 ? $"{ForPerek(perekId)}#pasuk-{pasukNumber}" : ForPerek(perekId);

    /// <summary>
    /// Builds a perek selection URL. A selection covering every pasuk in the
    /// perek is the whole-perek share and intentionally carries no anchor.
    /// </summary>
    public static string ForPerekSelection(int perekId, IReadOnlyCollection<int> selectedPasukNumbers, int perekPasukCount)
    {
        if (selectedPasukNumbers.Count == 0)
        {
            return ForPerek(perekId);
        }
        var first = selectedPasukNumbers.OrderBy(pasuk => pasuk).First();
        var coversWholePerek = perekPasukCount > 0
            && selectedPasukNumbers.Count == perekPasukCount
            && first == 1
            && selectedPasukNumbers.Max() == perekPasukCount;
        return coversWholePerek ? ForPerek(perekId) : ForPerek(perekId, first);
    }

    /// <summary>
    /// Builds a division-reader selection URL from the first selected pasuk in
    /// reading order. Range anchors carry canonical coordinates, so a unit
    /// crossing perakim (or a Haftarah jumping into another sefer) still lands
    /// on the shared pasuk itself. A missing unit slug or coordinate falls
    /// back to the canonical perek/pasuk URL.
    /// </summary>
    public static string ForReadingSelection(
        string divisionRoot,
        string? unitSlug,
        IReadOnlyList<(int PerekId, int PasukNumber)> selectedInReadingOrder) =>
        ForReadingSelection(divisionRoot, unitSlug, selectedInReadingOrder, null);

    /// <summary>Builds a division-reader URL at an explicitly scoped reading occurrence.</summary>
    public static string ForReadingSelection(
        string divisionRoot,
        string? unitSlug,
        IReadOnlyList<(int PerekId, int PasukNumber)> selectedInReadingOrder,
        string? anchorScope)
    {
        if (selectedInReadingOrder.Count == 0)
        {
            return string.Empty;
        }

        var first = selectedInReadingOrder[0];
        if (first.PerekId <= 0 || first.PasukNumber <= 0)
        {
            return string.Empty;
        }
        if (string.IsNullOrWhiteSpace(unitSlug))
        {
            return ForPerek(first.PerekId, first.PasukNumber);
        }

        var scopeSuffix = string.IsNullOrWhiteSpace(anchorScope) ? string.Empty : $"-{anchorScope}";
        return $"{SiteOrigin}/{divisionRoot}/{Uri.EscapeDataString(unitSlug)}#pasuk-{first.PerekId}-{first.PasukNumber}{scopeSuffix}";
    }

    /// <summary>Formats chapter or selected verses in the usual copy and share layout.</summary>
    internal static string FormatPerekText(string source, IEnumerable<Pasuk> pasukim)
    {
        var lines = pasukim.OrderBy(pasuk => pasuk.PasukNum)
            .Select(pasuk => $"{pasuk.PasukNumHeb}. {pasuk.Text}")
            .ToArray();
        return lines.Length == 0 ? string.Empty : $"{source}\n\n{string.Join('\n', lines)}";
    }

    /// <summary>Appends exactly one URL copy on its own line without altering copy-text behavior.</summary>
    public static string AppendToSharedText(string text, string url) =>
        string.IsNullOrEmpty(url) ? text : $"{text}\n{url}";
}
