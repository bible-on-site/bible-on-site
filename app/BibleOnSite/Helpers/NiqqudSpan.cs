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

internal static class NiqqudTextSlices
{
    internal static bool HasFeatures(FormattedString formatted) =>
        formatted.Spans.Any(static span => span is NiqqudSpan { Ranges.Count: > 0 });

    internal static (FormattedString Text, int[] SourceSpanIndexes,
        List<(int InlineIndex, NiqqudFeatures Features)> Features) Create(FormattedString formatted)
    {
        var platform = new FormattedString();
        var spanIndexes = new List<int>();
        var features = new List<(int InlineIndex, NiqqudFeatures Features)>();
        for (var sourceIndex = 0; sourceIndex < formatted.Spans.Count; sourceIndex++)
        {
            var span = formatted.Spans[sourceIndex];
            if (span is not NiqqudSpan { Ranges: { Count: > 0 } ranges } || string.IsNullOrEmpty(span.Text) ||
                !CanSplit(span.Text, ranges))
            {
                AddSlice(span, span.Text ?? string.Empty, 0, span.Text?.Length ?? 0, NiqqudFeatures.None, sourceIndex);
                continue;
            }

            var text = span.Text;
            var offset = 0;
            foreach (var range in ranges)
            {
                AddSlice(span, text, offset, range.Start, NiqqudFeatures.None, sourceIndex);
                AddSlice(span, text, range.Start, range.Start + range.Length, range.Features, sourceIndex);
                offset = range.Start + range.Length;
            }
            AddSlice(span, text, offset, text.Length, NiqqudFeatures.None, sourceIndex);
        }
        return (platform, [.. spanIndexes], features);

        void AddSlice(Span source, string text, int start, int end, NiqqudFeatures sliceFeatures, int sourceIndex)
        {
            if (end <= start)
            {
                return;
            }

            var sliceText = text[start..end];
            var slice = sliceFeatures == NiqqudFeatures.None
                ? new Span { Text = sliceText }
                : new NiqqudSpan(sliceText, [new NiqqudRange(0, end - start, sliceFeatures)]);
            CopyProperties(source, slice);
            platform.Spans.Add(slice);
            spanIndexes.Add(sourceIndex);
            if (sliceFeatures != NiqqudFeatures.None)
            {
                features.Add((platform.Spans.Count - 1, sliceFeatures));
            }
        }

        static bool CanSplit(string text, IReadOnlyList<NiqqudRange> ranges)
        {
            var offset = 0;
            foreach (var range in ranges)
            {
                if (range.Start < offset || range.Length <= 0 || range.Start + range.Length > text.Length)
                {
                    return false;
                }
                offset = range.Start + range.Length;
            }
            return true;
        }
    }

    internal static void CopyProperties(Span span, Span clone)
    {
        // Reading Span.FontSize evaluates its default-value creator (NaN) and
        // marks the property IsSet — on the clone AND on the source span. On
        // Android GetEffectiveFont then resolves a size-less Font.IsDefault, so
        // ToSpannableString skips the PlatformFontSpan that carries the label's
        // size and the pasuk body renders at the platform default (14sp)
        // instead of the configured size (#2461). Check IsSet before reading,
        // and copy each property only when the source span really set it.
        // FontFamily follows the same rule — an unset family must stay unset on
        // the clone so the pasuk text inherits the label's scripture face
        // instead of resolving the system face (#2623: only the uncloned
        // marker changed).
        if (span.IsSet(Span.FontSizeProperty) && !double.IsNaN(span.FontSize))
        {
            clone.FontSize = span.FontSize;
        }
        if (span.IsSet(Span.FontFamilyProperty))
        {
            clone.FontFamily = span.FontFamily;
        }
        if (span.IsSet(Span.FontAttributesProperty))
        {
            clone.FontAttributes = span.FontAttributes;
        }
        if (span.IsSet(Span.FontAutoScalingEnabledProperty))
        {
            clone.FontAutoScalingEnabled = span.FontAutoScalingEnabled;
        }
        if (span.IsSet(Span.CharacterSpacingProperty))
        {
            clone.CharacterSpacing = span.CharacterSpacing;
        }
        if (span.IsSet(Span.TextDecorationsProperty))
        {
            clone.TextDecorations = span.TextDecorations;
        }
        if (span.IsSet(Span.LineHeightProperty))
        {
            clone.LineHeight = span.LineHeight;
        }
        if (span.IsSet(Span.TextTransformProperty))
        {
            clone.TextTransform = span.TextTransform;
        }
        if (span.IsSet(Span.StyleProperty))
        {
            clone.Style = span.Style;
        }
        if (span.TextColor is not null)
        {
            clone.TextColor = span.TextColor;
        }
        if (span.BackgroundColor is not null)
        {
            clone.BackgroundColor = span.BackgroundColor;
        }
    }
}
