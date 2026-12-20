using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Controls;

/// <summary>
/// The label re-raises <see cref="Label.FormattedText"/> whenever its font size
/// changes, so Android's spannable re-bakes spans at the resolved size instead of
/// keeping the stale size it was converted with (#2070).
/// </summary>
public class PasukTextLabelTests
{
    [Fact]
    public void reading_spacing_follows_the_reader_resource_without_splitting_spans_or_losing_taps()
    {
        const string key = nameof(PreferencesService.ReadingLetterSpacing);
        var label = new PasukTextLabel();
        label.CharacterSpacing.Should().Be(TextSpacing.DefaultReading);
        var page = new ContentPage();
        page.Resources[key] = 1.25;
        page.Content = label;
        label.CharacterSpacing.Should().Be(1.25);

        const string text = "בְּרֵאשִׁ֖ית";
        var span = new Span { Text = text };
        var tap = new TapGestureRecognizer();
        PasukTextLabel.RegisterWordTap(span, tap);
        label.FormattedText = new FormattedString { Spans = { span } };
        var refreshes = 0;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(Label.FormattedText))
            {
                refreshes++;
            }
        };

        page.Resources[key] = 0.0;
        label.CharacterSpacing.Should().Be(0);
        refreshes.Should().Be(1);
        label.FormattedText.Spans.Should().ContainSingle().Which.Should().BeSameAs(span);
        span.Text.Should().Be(text);
        span.GestureRecognizers.Should().ContainSingle().Which.Should().BeSameAs(tap);
    }

    [Fact]
    public void DrawnWordTaps_UseTheMovedFinalLineAndOriginalPointedSpans()
    {
        var label = new PasukTextLabel();
        var first = new Span { Text = "וַיֹּ֕אמֶר" };
        var last = new Span { Text = "לֵ֥ךְ" };
        var tap = new TapGestureRecognizer();
        var played = 0;
        tap.Tapped += (_, _) => played = 2;
        PasukTextLabel.RegisterWordTap(first, new TapGestureRecognizer());
        PasukTextLabel.RegisterWordTap(last, tap);
        label.FormattedText = new FormattedString { Spans = { first, new Span { Text = " " }, last } };
        var lineBreak = first.Text.Length + 1;
        label.AddRenderedLine(0, lineBreak, new Point(12, 10), 24, i => i == 0 ? 288 : 0);
        label.AddRenderedLine(lineBreak, last.Text.Length, new Point(246, 44), 24, i => i == lineBreak ? 54 : 0);

        var target = label.GetChildElements(new Point(278, 56)).Should().ContainSingle().Which;
        target.Should().BeSameAs(last);
        var gesture = target.GestureRecognizers.OfType<TapGestureRecognizer>().Single();
        gesture.Should().BeSameAs(tap);
        gesture.SendTapped(label, null);
        played.Should().Be(2);
        label.GetChildElements(new Point(278, 23)).Should().ContainSingle().Which.Should().BeSameAs(first);
        label.GetChildElements(new Point(20, 56)).Should().BeEmpty();
        label.GetChildElements(Point.Zero).Should().HaveCount(2);

        label.CharacterSpacing = 0;
        label.GetChildElements(new Point(278, 56)).Should().BeEmpty();
    }

    [Fact]
    public void DrawnWordTaps_ClipEachPartOfAWrappedWordToItsOwnLine()
    {
        var label = new PasukTextLabel();
        var word = new Span { Text = "בראשית" };
        PasukTextLabel.RegisterWordTap(word, new TapGestureRecognizer());
        label.FormattedText = new FormattedString { Spans = { word } };
        label.AddRenderedLine(0, 3, new Point(12, 8), 20, i => (3 - i) * 10);
        label.AddRenderedLine(3, 3, new Point(90, 38), 20, i => (6 - i) * 10);
        label.GetChildElements(new Point(18, 15)).Should().ContainSingle().Which.Should().BeSameAs(word);
        label.GetChildElements(new Point(108, 45)).Should().ContainSingle().Which.Should().BeSameAs(word);
        label.GetChildElements(new Point(19, 45)).Should().BeEmpty();
        label.FormattedText = null;
        label.AddRenderedLine(0, 3, new Point(12, 8), 20, _ => 0);
        label.GetChildElements(new Point(18, 15)).Should().BeNullOrEmpty();
    }

    [Fact]
    public void Reflow_DiscardsPreviousHitRegionsAndSkipsEmptySpans()
    {
        var label = new PasukTextLabel();
        label.Arrange(new Rect(0, 0, 320, 80));
        var word = new Span { Text = "אור" };
        PasukTextLabel.RegisterWordTap(word, new TapGestureRecognizer());
        label.FormattedText = new FormattedString { Spans = { new Span { Text = null }, word, new Span { Text = " " } } };
        label.AddRenderedLine(0, 3, new Point(270, 8), 20, i => (3 - i) * 10d);
        label.GetChildElements(new Point(285, 18)).Should().ContainSingle().Which.Should().BeSameAs(word);

        label.Arrange(new Rect(0, 0, 480, 80));
        label.GetChildElements(new Point(285, 18)).Should().BeEmpty();
        label.AddRenderedLine(0, 3, new Point(430, 8), 20, i => (3 - i) * 10d);
        label.GetChildElements(new Point(445, 18)).Should().ContainSingle().Which.Should().BeSameAs(word);
    }

    [Fact]
    public void a_font_size_change_re_notifies_formatted_text()
    {
        var label = new PasukTextLabel
        {
            FormattedText = new FormattedString { Spans = { new Span { Text = "א" } } }
        };
        var reRendered = false;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(Label.FormattedText))
            {
                reRendered = true;
            }
        };

        label.FontSize = 24;

        reRendered.Should().BeTrue();
    }

    [Fact]
    public void font_size_change_without_formatted_text_does_not_renotify()
    {
        var label = new PasukTextLabel();
        var reRendered = false;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(Label.FormattedText))
            {
                reRendered = true;
            }
        };

        label.FontSize = 24;

        reRendered.Should().BeFalse();
    }

    // #2964: the shared scripture-direction contract — pasuk text is Hebrew
    // RTL, so the control pins FlowDirection the same way it pins the
    // scripture font. The iOS/MacCatalyst handlers read the effective
    // direction to set the attributed paragraph's base writing direction —
    // a "natural" direction resolves from the device locale, which is what
    // flushed justified last/short lines left on English devices.
    [Fact]
    public void defaults_to_rtl_flow_direction()
    {
        new PasukTextLabel().FlowDirection.Should().Be(Microsoft.Maui.FlowDirection.RightToLeft);
    }

    [Fact]
    public void a_flow_direction_change_notifies_so_handlers_reapply_direction()
    {
        var label = new PasukTextLabel();
        var notified = false;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(VisualElement.FlowDirection))
            {
                notified = true;
            }
        };

        label.FlowDirection = Microsoft.Maui.FlowDirection.LeftToRight;

        notified.Should().BeTrue();
        label.FlowDirection.Should().Be(Microsoft.Maui.FlowDirection.LeftToRight);
    }

    // #2623/#3685: the shared scripture contract — every pasuk label renders
    // Al Heperek. The ctor sets it as a local value so no implicit Label
    // style can win; spans without their own family inherit it.
    [Fact]
    public void defaults_to_the_scripture_font_family()
    {
        new PasukTextLabel().FontFamily.Should().Be(ScriptureFonts.Family);
    }

    [Fact]
    public void spans_without_a_family_inherit_the_scripture_face()
    {
        // The whole formatted-text path (qri/ktiv, reciting words, {פ}/{ס})
        // leaves Span.FontFamily unset — pin that the label face is the only
        // one they can resolve to. The pasuk-number marker is the deliberate
        // exception: PasukMarkerTextConverter pins the app's main face on it.
        var label = new PasukTextLabel();
        var span = new Span { Text = "א" };

        span.FontFamily.Should().BeNull();
        label.FontFamily.Should().Be(ScriptureFonts.Family);
    }

    // #2402: the reader's pasuk text is fully justified like the commentary
    // below it. Platform handlers read this flag to apply their native
    // justification (JustificationMode / NSParagraphStyle / TextAlignment).
    [Fact]
    public void justify_defaults_to_true()
    {
        new PasukTextLabel().Justify.Should().BeTrue();
    }

    [Fact]
    public void a_justify_change_notifies_so_handlers_reapply_alignment()
    {
        var label = new PasukTextLabel();
        var notified = false;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PasukTextLabel.Justify))
            {
                notified = true;
            }
        };

        label.Justify = false;

        notified.Should().BeTrue();
        label.Justify.Should().BeFalse();
    }

    // #2766: opt-in native text selection, honored on Windows where the
    // handler maps it to TextBlock.IsTextSelectionEnabled. Off by default —
    // the reader's pasuk cell carries a five-handler input chain that a
    // selectable TextBlock would compete with; only gesture-free surfaces
    // like the focused-pasuk overlay opt in.
    [Fact]
    public void selectable_defaults_to_false()
    {
        new PasukTextLabel().Selectable.Should().BeFalse();
    }

    [Fact]
    public void a_selectable_change_notifies_so_handlers_apply_text_selection()
    {
        var label = new PasukTextLabel();
        var notified = false;
        label.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PasukTextLabel.Selectable))
            {
                notified = true;
            }
        };

        label.Selectable = true;

        notified.Should().BeTrue();
        label.Selectable.Should().BeTrue();
    }

    [Fact]
    public void registering_a_word_tap_attaches_the_gesture_to_the_span()
    {
        var span = new Span();
        var tap = new TapGestureRecognizer();

        PasukTextLabel.RegisterWordTap(span, tap);

        span.GestureRecognizers.Should().ContainSingle().Which.Should().BeSameAs(tap);
    }
}
