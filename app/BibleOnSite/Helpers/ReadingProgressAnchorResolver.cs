using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Reading rows are compared by identity because row recycling and rebuilds
/// both pass through the same BindingContext reference path. A cached anchor
/// is usable directly only while the exact item instance still belongs to the
/// realized item list; after a rebuild it must first be re-resolved to the
/// replacement instance for the same display row.
/// </summary>
internal static class ReadingProgressAnchorResolver
{
    /// <summary>
    /// Re-resolves the reader's pasuk display row after a converter rebuild.
    /// The logical pasuk object plus both copy flags identify the rendered row:
    /// in שניים מקרא the first and repeated copies share both the pasuk object
    /// and number, but they are different reading anchors and only the last
    /// copy carries commentary.
    /// </summary>
    public static PasukDisplayItem? ResolvePasukDisplayAnchor(
        PasukDisplayItem? anchor,
        IEnumerable<PasukDisplayItem> currentItems) =>
        ResolveAnchor(
            anchor,
            currentItems,
            static (cached, item) => item.Pasuk == cached.Pasuk &&
                item.IsRepeatedCopy == cached.IsRepeatedCopy &&
                item.IsLastCopy == cached.IsLastCopy);

    public static T? ResolveAnchor<T>(
        T? anchor,
        IEnumerable<T> currentItems,
        Func<T, T, bool> isSameDisplayRow)
        where T : class
    {
        if (anchor is null)
        {
            return null;
        }

        T? replacement = null;
        foreach (var item in currentItems)
        {
            if (ReferenceEquals(item, anchor))
            {
                return anchor;
            }
            if (replacement is null && isSameDisplayRow(anchor, item))
            {
                replacement = item;
            }
        }
        return replacement;
    }
}
