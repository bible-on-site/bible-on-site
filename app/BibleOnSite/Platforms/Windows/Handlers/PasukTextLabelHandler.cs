using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using Microsoft.Maui.Controls.Platform;
using Microsoft.Maui.Handlers;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Windows.UI.ViewManagement;
using Point = Windows.Foundation.Point;

namespace BibleOnSite.Handlers;

/// <summary>
/// Windows handler for PasukTextLabel. TextBlock's TextAlignment.Justify stretches
/// every line of a paragraph except its last — matching the justified inline
/// commentary paragraphs (#2402). The justification is appended after MAUI's
/// HorizontalTextAlignment mapping so it wins on connect and on later remaps.
/// </summary>
public sealed class PasukTextLabelHandler : LabelHandler
{
    private static readonly IPropertyMapper<ILabel, PasukTextLabelHandler> PasukMapper =
        CreateMapper();

    private static readonly UISettings Settings = new();
    private TappedEventHandler? _wordTapHandler;
    private bool _initializing;
    private int[]? _inlineSpanIndexes;

    private static IPropertyMapper<ILabel, PasukTextLabelHandler> CreateMapper()
    {
        var mapper = new PropertyMapper<ILabel, PasukTextLabelHandler>(Mapper);
        mapper.AppendToMapping(nameof(ITextAlignment.HorizontalTextAlignment),
            static (handler, _) => handler.ApplyJustification());
        mapper.AppendToMapping(nameof(PasukTextLabel.Justify),
            static (handler, _) => handler.ApplyJustification());
        mapper.AppendToMapping(nameof(PasukTextLabel.Selectable),
            static (handler, _) => handler.ApplySelectability());
        mapper.ModifyMapping(nameof(Label.FormattedText), static (handler, view, next) =>
        {
            if (!handler._initializing)
            {
                handler.MapTextWithFeatures(view, next);
            }
        });
        mapper.ModifyMapping(nameof(ILabel.Text), static (handler, view, next) => handler.MapTextWithFeatures(view, next));
        mapper.AppendToMapping(nameof(ILabel.Font), static (handler, _) => handler.ApplySpacing());
        mapper.ModifyMapping(nameof(ILabel.CharacterSpacing), static (handler, _, _) => handler.ApplySpacing());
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

    protected override void DisconnectHandler(TextBlock platformView)
    {
        RemoveWordTapHandler(platformView);
        base.DisconnectHandler(platformView);
    }

    private void MapTextWithFeatures(ILabel view, Action<IElementHandler, IElement>? next)
    {
        if (view is not PasukTextLabel { FormattedText: { } formatted } label ||
            formatted.Spans.Count == 0 || PlatformView is not { } block || !NiqqudTextSlices.HasFeatures(formatted))
        {
            _inlineSpanIndexes = null;
            next?.Invoke(this, view);
            ApplySpacing();
            return;
        }

        var platformText = NiqqudTextSlices.Create(formatted);
        block.UpdateInlines(this.GetRequiredService<IFontManager>(), platformText.Text,
            label.LineHeight, label.HorizontalTextAlignment, label.ToFont(), label.TextColor,
            label.TextTransform, label.CharacterSpacing);
        _inlineSpanIndexes = platformText.SourceSpanIndexes;
        ApplyFeatureRuns(block, platformText.Features);
        ApplySpacing();
    }

    private static void ApplyFeatureRuns(TextBlock block, IReadOnlyList<(int InlineIndex, NiqqudFeatures Features)> features)
    {
        foreach (var (inlineIndex, feature) in features)
        {
            if (inlineIndex < block.Inlines.Count && block.Inlines[inlineIndex] is Run run)
            {
                Typography.SetStylisticSet4(run, feature.HasFlag(NiqqudFeatures.ShevaNa));
                Typography.SetStylisticSet5(run, feature.HasFlag(NiqqudFeatures.DageshHazak));
                Typography.SetStylisticSet6(run, feature.HasFlag(NiqqudFeatures.PashtaPair));
            }
        }
    }

    private void ApplySpacing()
    {
        if (PlatformView is not { } block || VirtualView is not PasukTextLabel label)
        {
            return;
        }

        // MAUI assigns local spacing to each Run, which overrides the
        // TextBlock value. Convert DIPs using each run's scaled font size.
        var scale = Settings.TextScaleFactor;
        block.CharacterSpacing = TextSpacing.ToWindows(label.CharacterSpacing,
            block.FontSize * (block.IsTextScaleFactorEnabled ? scale : 1));
        if (label.FormattedText is not null)
        {
            for (var i = 0; i < block.Inlines.Count; i++)
            {
                var inline = block.Inlines[i];
                inline.CharacterSpacing = TextSpacing.ToWindows(label.CharacterSpacing,
                    inline.FontSize * (inline.IsTextScaleFactorEnabled ? scale : 1));
            }
        }
    }

    private void ApplyJustification()
    {
        if (PlatformView is not { } textBlock || VirtualView is not PasukTextLabel label)
        {
            return;
        }

        if (label.Justify)
        {
            textBlock.TextAlignment = Microsoft.UI.Xaml.TextAlignment.Justify;
        }
        else
        {
            // Restore whatever MAUI's own alignment mapping produces.
            LabelHandler.Mapper.UpdateProperty(this, label,
                nameof(ITextAlignment.HorizontalTextAlignment));
        }
    }

    /// <summary>
    /// Desktop copy support: IsTextSelectionEnabled gives the TextBlock
    /// drag-selection and Ctrl+C-copyable text (#2766). Only surfaces that
    /// opted in via <see cref="PasukTextLabel.Selectable"/> — never the
    /// gesture-rich pasuk cell — take part.
    /// </summary>
    private void ApplySelectability()
    {
        if (PlatformView is { } textBlock && VirtualView is PasukTextLabel label)
        {
            textBlock.IsTextSelectionEnabled = label.Selectable;
            if (label.Selectable && _wordTapHandler == null)
            {
                // A selectable TextBlock can handle a tap before MAUI's
                // gesture manager sees it. Only register for the focused text.
                _wordTapHandler = OnWordTapped;
                textBlock.AddHandler(UIElement.TappedEvent, _wordTapHandler, handledEventsToo: true);
            }
            else if (!label.Selectable)
            {
                RemoveWordTapHandler(textBlock);
            }
        }
    }

    private void RemoveWordTapHandler(TextBlock textBlock)
    {
        if (_wordTapHandler != null)
        {
            textBlock.RemoveHandler(UIElement.TappedEvent, _wordTapHandler);
            _wordTapHandler = null;
        }
    }

    private void OnWordTapped(object sender, TappedRoutedEventArgs e)
    {
        if (sender is not TextBlock textBlock ||
            VirtualView is not PasukTextLabel { FormattedText: { } formatted } label)
        {
            return;
        }

        var position = e.GetPosition(textBlock);
        for (var index = 0; index < textBlock.Inlines.Count; index++)
        {
            var spanIndex = _inlineSpanIndexes is { } spanIndexes && index < spanIndexes.Length
                ? spanIndexes[index]
                : index;
            if (spanIndex >= formatted.Spans.Count)
            {
                continue;
            }
            if (PasukTextLabel.GetWordTap(formatted.Spans[spanIndex]) is { } tap &&
                IsOverWord(textBlock.Inlines[index], position))
            {
                e.Handled = true;
                tap.SendTapped(label);
                return;
            }
        }
    }

    private static bool IsOverWord(Inline inline, Point position) => inline is Run run && IsOverRun(run, position);

    private static bool IsOverRun(Run run, Point position)
    {
        // MAUI's span region assumes logical text runs left to right.
        // Compare the visual bounds of each character so reordered Hebrew,
        // mixed direction and a run wrapped across lines all retain hit targets.
        var character = run.ContentStart;
        var end = run.ContentEnd;
        while (character != null && end != null && character.Offset < end.Offset)
        {
            var next = character.GetPositionAtOffset(1, LogicalDirection.Forward);
            if (next == null || next.Offset <= character.Offset)
            {
                return false;
            }

            var leading = character.GetCharacterRect(LogicalDirection.Forward);
            var trailing = next.GetCharacterRect(LogicalDirection.Backward);
            if (position.Y >= leading.Top && position.Y < leading.Bottom &&
                position.X >= Math.Min(leading.Left, trailing.Left) &&
                position.X < Math.Max(leading.Right, trailing.Right))
            {
                return true;
            }

            character = next;
        }
        return false;
    }
}
