using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using Microsoft.Maui.Handlers;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Windows.UI.ViewManagement;
using Point = Windows.Foundation.Point;
using NativeSpan = Microsoft.UI.Xaml.Documents.Span;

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

    private static IPropertyMapper<ILabel, PasukTextLabelHandler> CreateMapper()
    {
        var mapper = new PropertyMapper<ILabel, PasukTextLabelHandler>(Mapper);
        mapper.AppendToMapping(nameof(ITextAlignment.HorizontalTextAlignment),
            static (handler, _) => handler.ApplyJustification());
        mapper.AppendToMapping(nameof(PasukTextLabel.Justify),
            static (handler, _) => handler.ApplyJustification());
        mapper.AppendToMapping(nameof(PasukTextLabel.Selectable),
            static (handler, _) => handler.ApplySelectability());
        mapper.AppendToMapping(nameof(Label.FormattedText), static (handler, _) => handler.ApplySpacing());
        mapper.AppendToMapping(nameof(ILabel.Text), static (handler, _) => handler.ApplySpacing());
        mapper.AppendToMapping(nameof(ILabel.Font), static (handler, _) => handler.ApplySpacing());
        mapper.ModifyMapping(nameof(ILabel.CharacterSpacing), static (handler, _, _) => handler.ApplySpacing());
        return mapper;
    }

    public PasukTextLabelHandler() : base(PasukMapper)
    {
    }

    protected override void DisconnectHandler(TextBlock platformView)
    {
        RemoveWordTapHandler(platformView);
        base.DisconnectHandler(platformView);
    }

    private void ApplySpacing()
    {
        if (PlatformView is not { } block || VirtualView is not PasukTextLabel label)
        {
            return;
        }

        // MAUI assigns local spacing to each Run, which overrides the
        // TextBlock value. Convert DIPs using each run's scaled font size
        // without splitting the inline ranges used for word taps.
        var scale = Settings.TextScaleFactor;
        block.CharacterSpacing = TextSpacing.ToWindows(label.CharacterSpacing,
            block.FontSize * (block.IsTextScaleFactorEnabled ? scale : 1));
        if (label.FormattedText is { } formatted)
        {
            for (var i = 0; i < block.Inlines.Count; i++)
            {
                var inline = block.Inlines[i];
                inline.CharacterSpacing = TextSpacing.ToWindows(label.CharacterSpacing,
                    inline.FontSize * (inline.IsTextScaleFactorEnabled ? scale : 1));
                if (inline is Run run && i < formatted.Spans.Count &&
                    formatted.Spans[i] is NiqqudSpan { Ranges: { } ranges } span && run.Text == span.Text)
                {
                    block.Inlines[i] = WithFeatures(run, ranges);
                }
            }
        }
    }

    // Keep a single top-level inline per MAUI span for hit testing. Each
    // native child inherits its containing word's typeface, ink and spacing.
    private static NativeSpan WithFeatures(Run run, IReadOnlyList<NiqqudRange> ranges)
    {
        var group = new NativeSpan
        {
            FontFamily = run.FontFamily,
            FontSize = run.FontSize,
            FontWeight = run.FontWeight,
            FontStyle = run.FontStyle,
            Foreground = run.Foreground,
            IsTextScaleFactorEnabled = run.IsTextScaleFactorEnabled,
            CharacterSpacing = run.CharacterSpacing,
            TextDecorations = run.TextDecorations
        };
        var offset = 0;
        foreach (var range in ranges)
        {
            if (offset < range.Start)
            {
                group.Inlines.Add(new Run { Text = run.Text[offset..range.Start] });
            }
            var letter = new Run { Text = run.Text.Substring(range.Start, range.Length) };
            Typography.SetStylisticSet4(letter, range.Features.HasFlag(NiqqudFeatures.ShevaNa));
            Typography.SetStylisticSet5(letter, range.Features.HasFlag(NiqqudFeatures.DageshHazak));
            Typography.SetStylisticSet6(letter, range.Features.HasFlag(NiqqudFeatures.PashtaPair));
            group.Inlines.Add(letter);
            offset = range.Start + range.Length;
        }
        if (offset < run.Text.Length)
        {
            group.Inlines.Add(new Run { Text = run.Text[offset..] });
        }
        return group;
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
        for (var index = 0; index < Math.Min(formatted.Spans.Count, textBlock.Inlines.Count); index++)
        {
            if (PasukTextLabel.GetWordTap(formatted.Spans[index]) is { } tap &&
                IsOverWord(textBlock.Inlines[index], position))
            {
                e.Handled = true;
                tap.SendTapped(label);
                return;
            }
        }
    }

    private static bool IsOverWord(Inline inline, Point position) => inline switch
    {
        Run run => IsOverRun(run, position),
        NativeSpan group => group.Inlines.OfType<Run>().Any(child => IsOverRun(child, position)),
        _ => false
    };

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
