#if IOS || MACCATALYST
using CoreText;
using Foundation;
using UIKit;
#endif

namespace BibleOnSite.Helpers;

[Flags]
internal enum NiqqudFeatures
{
    None = 0,
    ShevaNa = 1,     // ss04
    DageshHazak = 2, // ss05
    PashtaPair = 4   // ss06
}

/// <summary>One Hebrew base and all its marks in the displayed UTF-16 string.</summary>
internal readonly record struct NiqqudRange(int Start, int Length, NiqqudFeatures Features);

/// <summary>
/// Keep MAUI's existing span boundaries for word taps, selection, highlights,
/// and verse recycling. Platform handlers apply features within each span.
/// </summary>
internal sealed class NiqqudSpan : Span
{
    internal NiqqudSpan(string text, IReadOnlyList<NiqqudRange>? ranges)
    {
        Text = text;
        Ranges = ranges;
    }

    internal IReadOnlyList<NiqqudRange>? Ranges { get; }

    internal static IEnumerable<NiqqudRange> Enumerate(FormattedString formatted)
    {
        var offset = 0;
        foreach (var span in formatted.Spans)
        {
            if (span is NiqqudSpan { Ranges: { } ranges })
            {
                foreach (var range in ranges)
                {
                    yield return range with { Start = offset + range.Start };
                }
            }
            offset += span.Text?.Length ?? 0;
        }
    }

#if IOS || MACCATALYST
    internal static void ApplyFeatures(NSMutableAttributedString text, FormattedString? formatted)
    {
        if (formatted == null) { return; }
        foreach (var range in Enumerate(formatted))
        {
            if (range.Start + range.Length > text.Length ||
                text.GetAttribute(UIStringAttributeKey.Font, range.Start, out _) is not UIFont font)
            {
                continue;
            }

            List<UIFontFeature> features = [];
            if (range.Features.HasFlag(NiqqudFeatures.ShevaNa))
            {
                features.Add(new(CTFontFeatureStylisticAlternatives.Selector.StylisticAltFourOn));
            }
            if (range.Features.HasFlag(NiqqudFeatures.DageshHazak))
            {
                features.Add(new(CTFontFeatureStylisticAlternatives.Selector.StylisticAltFiveOn));
            }
            if (range.Features.HasFlag(NiqqudFeatures.PashtaPair))
            {
                features.Add(new(CTFontFeatureStylisticAlternatives.Selector.StylisticAltSixOn));
            }
            using var descriptor = font.FontDescriptor.CreateWithAttributes(new UIFontAttributes(features.ToArray()));
            using var styled = UIFont.FromDescriptor(descriptor, font.PointSize);
            if (styled != null)
            {
                text.AddAttribute(UIStringAttributeKey.Font, styled, new NSRange(range.Start, range.Length));
            }
        }
    }
#endif
}
