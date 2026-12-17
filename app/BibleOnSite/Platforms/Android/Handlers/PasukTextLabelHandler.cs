using Android.Text;
using Android.Text.Style;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using Microsoft.Maui.Controls.Platform;
using Microsoft.Maui.Handlers;

namespace BibleOnSite.Handlers;

/// <summary>
/// Android handler for PasukTextLabel. TextView's JustificationMode.InterWord
/// stretches every line of a paragraph except its last, the same inter-word
/// justification the inline commentary applies (#2402). The mode lives on the
/// view, so text/span updates never reset it: applying it once via the Justify
/// key at the end of connect is enough, and that same key catches toggles.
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
        }
    }

    private static void MapTextWithSpacing(PasukTextLabelHandler handler, ILabel view,
        Action<IElementHandler, IElement>? next)
    {
        if (view is not PasukTextLabel { FormattedText: not null, CharacterSpacing: > 0 } label ||
            handler.PlatformView is not { } textView)
        {
            next?.Invoke(handler, view);
            return;
        }

        // MAUI sets its own spacing span on every formatted range, overriding
        // TextView.LetterSpacing. Apply one final span after the native font
        // spans so each run uses its real scaled size when wrapping and drawing.
        using var text = label.ToSpannableString();
        var density = textView.Resources?.DisplayMetrics?.Density ?? 1f;
        text.SetSpan(new ReadingSpacingSpan(label.CharacterSpacing * density),
            0, text.Length(), SpanTypes.InclusiveInclusive);
        textView.TextFormatted = text;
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
        // JustificationMode exists only from API 26; older devices (minSdk 23)
        // keep natural alignment.
        if (PlatformView is not { } textView || !OperatingSystem.IsAndroidVersionAtLeast(26))
        {
            return;
        }

        textView.JustificationMode = (VirtualView as PasukTextLabel)?.Justify == true
            ? JustificationMode.InterWord
            : JustificationMode.None;
    }
}
