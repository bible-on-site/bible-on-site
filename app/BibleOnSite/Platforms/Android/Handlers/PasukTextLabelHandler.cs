using Android.Text;
using Android.Text.Style;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using Microsoft.Maui.Controls.Platform;
using Microsoft.Maui.Handlers;

namespace BibleOnSite.Handlers;

/// <summary>
/// Android handler for PasukTextLabel. Keep justification in sync with
/// both the reader's spacing and the individual label's alignment.
/// </summary>
public sealed class PasukTextLabelHandler : LabelHandler
{
    private static readonly IPropertyMapper<ILabel, PasukTextLabelHandler> PasukMapper =
        CreateMapper();

    private bool _initializing;

    private static IPropertyMapper<ILabel, PasukTextLabelHandler> CreateMapper()
    {
        var mapper = new PropertyMapper<ILabel, PasukTextLabelHandler>(Mapper);
        mapper.AppendToMapping(nameof(PasukTextLabel.Justify), static (handler, _) => handler.ApplyJustification());
        // Controls.MapFont re-applies FormattedText for spanned labels instead
        // of calling UpdateFont, so the platform view keeps its creation
        // default (14sp). Any span range without a baked PlatformFontSpan then
        // renders at 14sp regardless of the bound FontSize — syncing the view
        // size keeps unstyled ranges and the plain-Text path honest (#2461).
        mapper.AppendToMapping(nameof(ILabel.Font), static (handler, _) => handler.ApplyViewFontSize());
        mapper.AppendToMapping(nameof(PasukTextLabel.FontSize), static (handler, _) => handler.ApplyViewFontSize());
        mapper.ModifyMapping(nameof(ILabel.Text), MapTextWithSpacing);
        mapper.ModifyMapping(nameof(Label.FormattedText), static (handler, view, next) =>
        {
            // MAUI maps both Text and FormattedText on connection. Text
            // already builds the initial spannable, including its tap spans.
            if (!handler._initializing)
            {
                MapTextWithSpacing(handler, view, next);
            }
        });
        mapper.ModifyMapping(nameof(ILabel.CharacterSpacing), static (handler, _, _) => handler.ApplyViewSpacing());
        return mapper;
    }

    public PasukTextLabelHandler() : base(PasukMapper)
    {
    }

    public override void SetVirtualView(IView view)
    {
        _initializing = true;
        try
        {
            base.SetVirtualView(view);
        }
        finally
        {
            _initializing = false;
        }
    }

    private void ApplyViewFontSize()
    {
        if (PlatformView is not { } textView || VirtualView is not { } label)
        {
            return;
        }

        var fontManager = this.GetRequiredService<IFontManager>();
        var fontSize = fontManager.GetFontSize(label.Font);
        textView.SetTextSize(fontSize.Unit, fontSize.Value);
        ApplyViewSpacing();
    }

    private void ApplyViewSpacing()
    {
        if (PlatformView is { } textView && VirtualView is { } label)
        {
            var density = textView.Resources?.DisplayMetrics?.Density ?? 1f;
            textView.LetterSpacing = TextSpacing.ToEm(label.CharacterSpacing * density, textView.TextSize);
            ApplyJustification();
        }
    }

    private static void MapTextWithSpacing(PasukTextLabelHandler handler, ILabel view,
        Action<IElementHandler, IElement>? next)
    {
        if (view is not PasukTextLabel { FormattedText: { } formatted } label ||
            handler.PlatformView is not { } textView)
        {
            next?.Invoke(handler, view);
            return;
        }

        // MAUI sets its own spacing span on every formatted range, overriding
        // TextView.LetterSpacing. Apply one final span after the native font
        // spans so each run uses its real scaled size when wrapping and drawing.
        using var text = label.ToSpannableString();
        if (label.CharacterSpacing > 0)
        {
            var density = textView.Resources?.DisplayMetrics?.Density ?? 1f;
            text.SetSpan(new ReadingSpacingSpan(label.CharacterSpacing * density),
                0, text.Length(), SpanTypes.InclusiveInclusive);
        }
        foreach (var range in NiqqudSpan.Enumerate(formatted))
        {
            text.SetSpan(new ReadingFeatureSpan(range.Features), range.Start, range.Start + range.Length,
                SpanTypes.ExclusiveExclusive);
        }
        textView.TextFormatted = text;
    }

    private sealed class ReadingFeatureSpan(NiqqudFeatures features) : MetricAffectingSpan
    {
        private static readonly string[] Settings =
        [
            "", "'ss04' 1", "'ss05' 1", "'ss04' 1, 'ss05' 1",
            "'ss06' 1", "'ss04' 1, 'ss06' 1", "'ss05' 1, 'ss06' 1", "'ss04' 1, 'ss05' 1, 'ss06' 1"
        ];

        public override void UpdateDrawState(TextPaint? paint) => Apply(paint);
        public override void UpdateMeasureState(TextPaint? paint) => Apply(paint);

        private void Apply(TextPaint? paint)
        {
            if (paint != null) { paint.FontFeatureSettings = Settings[(int)features]; }
        }
    }

    private sealed class ReadingSpacingSpan(double spacingPixels) : MetricAffectingSpan
    {
        public override void UpdateDrawState(TextPaint? paint) => Apply(paint);
        public override void UpdateMeasureState(TextPaint? paint) => Apply(paint);

        private void Apply(TextPaint? paint)
        {
            if (paint is not null)
            {
                paint.LetterSpacing = TextSpacing.ToEm(spacingPixels, paint.TextSize);
            }
        }
    }

    private void ApplyJustification()
    {
        if (PlatformView is { } textView && VirtualView is PasukTextLabel label)
        {
            ReadingJustification.Apply(textView, label.Justify, label.CharacterSpacing);
        }
    }
}
