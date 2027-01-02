using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Dispatching;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Controls;

[Collection("Application state")]
public class TikkunFlowViewTests
{
    private static Pasuk PasukOf(string text) => PasukOf(1, text);

    private static Pasuk PasukOf(int pasukNum, string text, SegmentType type = SegmentType.Ktiv) => new()
    {
        PasukNum = pasukNum,
        Text = text,
        Segments = [new PasukSegment { Type = type, Value = text }]
    };

    private sealed record Paint(string Text, PathF Path, bool IsMark, float X, float Y, Color Color);

    /// <summary>Captures actual shaped contours and the canvas transform that
    /// paints them, rather than substituting fake string widths/origins.</summary>
    private sealed class Rig : IDisposable
    {
        public TikkunFlowView View { get; }
        public Mock<ICanvas> Canvas { get; } = new();
        public List<(string Text, float Size)> Shapes { get; } = [];
        public List<(string Text, string Mask)> FeatureMasks { get; } = [];
        public Dictionary<(string, float), TikkunGlyphRun> Runs { get; } = [];
        private readonly List<Paint> _paint = [];

        public Rig(string? text)
        {
            var dispatcher = new Mock<IDispatcher>();
            dispatcher.Setup(d => d.Dispatch(It.IsAny<Action>()))
                .Returns((Action action) => { action(); return true; });
            var provider = new Mock<IDispatcherProvider>();
            provider.Setup(p => p.GetForCurrentThread()).Returns(dispatcher.Object);
            DispatcherProvider.SetCurrent(provider.Object);
            View = new TikkunFlowView((word, size, spacing, mask) =>
            {
                Shapes.Add((word, size));
                FeatureMasks.Add((word, mask));
                var run = TikkunFont.Shape(word, size, spacing, mask);
                Runs[(word, size)] = run;
                return run;
            });
            if (text is not null)
            {
                View.Pasukim = [PasukOf(text)];
            }
            var x = 0f;
            var y = 0f;
            var color = Colors.Black;
            var saved = new Stack<(float X, float Y)>();
            Canvas.Setup(c => c.SaveState()).Callback(() => saved.Push((x, y)));
            Canvas.Setup(c => c.RestoreState()).Callback(() => (x, y) = saved.Pop()).Returns(true);
            Canvas.Setup(c => c.Translate(It.IsAny<float>(), It.IsAny<float>()))
                .Callback((float dx, float dy) => { x += dx; y += dy; });
            Canvas.SetupSet(c => c.FillColor = It.IsAny<Color>()).Callback((Color value) => color = value);
            Canvas.Setup(c => c.FillPath(It.IsAny<PathF>(), It.IsAny<WindingMode>()))
                .Callback((PathF path, WindingMode _) =>
                {
                    var source = Runs.First(p => ReferenceEquals(p.Value.Bases, path) || ReferenceEquals(p.Value.Marks, path));
                    _paint.Add(new Paint(source.Key.Item1, path, ReferenceEquals(path, source.Value.Marks), x, y, color));
                });
        }

        public Paint[] Draw(float width = 360)
        {
            _paint.Clear();
            View.Drawable!.Draw(Canvas.Object, new RectF(0, 0, width, 600));
            return _paint.ToArray();
        }

        public void Dispose() => DispatcherProvider.SetCurrent(null);
    }

    [Fact]
    public void identical_unicode_with_different_reading_features_is_reshaped_and_reused_on_repaint()
    {
        const string word = "הַשְּׁבִיעִ֗ת";
        using var rig = new Rig(word);
        rig.Draw();
        var pasuk = PasukOf(4, word, SegmentType.Qri);
        pasuk.PerekId = 115;
        pasuk.SegmentIndexOffset = 1;
        rig.View.Pasukim = [pasuk];
        rig.Draw().Should().Contain(p => p.Text == word && p.IsMark);
        rig.View.HideMarks = true;
        rig.Draw().Should().NotContain(p => p.IsMark);
        rig.FeatureMasks.Where(f => f.Text == word).Select(f => f.Mask)
            .Should().Equal(string.Empty, "003333".PadRight(word.Length, '0'));
    }

    [Fact]
    public void constructor_and_bindable_properties_preserve_the_reader_contract()
    {
        using var rig = new Rig("א");
        rig.View.FlowDirection.Should().Be(FlowDirection.LeftToRight);
        rig.View.HeightRequest.Should().BeGreaterThan(0);
        rig.View.RepeatEachPasuk = true;
        rig.View.HideMarks = true;
        rig.View.TextDisplayRevision = 7;
        rig.View.LetterSpacing.Should().Be(TextSpacing.DefaultReading);
        rig.View.TextFontSize = 24;
        rig.View.RepeatEachPasuk.Should().BeTrue();
        rig.View.HideMarks.Should().BeTrue();
        rig.View.TextDisplayRevision.Should().Be(7);
        rig.View.TextFontSize.Should().Be(24);
        var same = rig.View.Pasukim;
        rig.View.Pasukim = same;
        rig.View.Pasukim.Should().BeSameAs(same);
        rig.View.Pasukim = null;
        rig.View.Pasukim.Should().BeNull();
    }

    [Fact]
    public void measure_reading_layout_exposes_scripture_positions_in_reading_order()
    {
        using var rig = new Rig(null);
        rig.View.Pasukim = [PasukOf(1, "א ב"), PasukOf(2, "ג")];
        rig.View.MeasureReadingLayout().Should().BeNull("an unarranged canvas has no honest width");

        rig.View.Arrange(new Rect(0, 0, 360, 600));
        var layout = rig.View.MeasureReadingLayout();
        layout.Should().NotBeNull();
        layout!.Words.Select(w => w.PasukNum).Should().Equal([1, 1, 2],
            "pasuk markers are visual ink, not counted scripture words");
        layout.Words.Should().OnlyContain(w => w.Bottom > w.Top && w.Top >= 8);
        layout.TextEnd.Should().BeApproximately(layout.Words[^1].Bottom, 0.01);
        rig.View.MeasureReadingLayout().Should().BeSameAs(layout,
            "scroll ticks reuse the cached shaped layout");

        rig.View.TextDisplayRevision++;
        var rebuilt = rig.View.MeasureReadingLayout();
        rebuilt.Should().NotBeSameAs(layout);
        rebuilt!.Words.Select(w => w.PasukNum).Should().Equal(1, 1, 2);
    }

#if DEBUG
    [Fact]
    public void draw_publishes_repaint_version_and_mark_visibility_in_the_debug_probe()
    {
        using var rig = new Rig("וַיַּ֧רְא");
        var scrollView = new ScrollView { Content = new VerticalStackLayout { Children = { rig.View } } };

        rig.Draw();
        SemanticProperties.GetDescription(scrollView).Should().Be("trv:1;tmh:0");
        rig.Draw();
        SemanticProperties.GetDescription(scrollView).Should().Be("trv:1;tmh:0",
            "a repeated canvas pass without a repaint request does not churn accessibility");

        ReaderScrollTop.NoteScrollOffset(scrollView, 1042);
        SemanticProperties.GetDescription(scrollView).Should().Be("tsy:1042;trv:1;tmh:0",
            "the scroll-offset probe preserves the render probe on their shared carrier");

        rig.View.HideMarks = true;
        rig.Draw();
        SemanticProperties.GetDescription(scrollView).Should().Be("tsy:1042;trv:2;tmh:1",
            "the render probe preserves the scroll offset on their shared carrier");

        rig.View.TextDisplayRevision++;
        rig.Draw();
        SemanticProperties.GetDescription(scrollView).Should().Be("tsy:1042;trv:3;tmh:1");
    }

    [Fact]
    public void draw_without_a_containing_scrollview_leaves_the_debug_probe_unpublished()
    {
        using var rig = new Rig("וַיַּ֧רְא");

        rig.Draw();

        SemanticProperties.GetDescription(rig.View).Should().BeNull(
            "the probe rides on the scroll carrier whose accessibility node iOS exposes");
    }
#endif

    [Theory]
    [InlineData(null, 360)]
    [InlineData("אברהם", 10)]
    public void empty_or_too_narrow_flow_paints_nothing(string? text, float width)
    {
        using var rig = new Rig(text);
        rig.Draw(width).Should().BeEmpty();
        rig.Draw(width).Should().BeEmpty();
        rig.View.HeightRequest.Should().BeLessThan(9);
    }

    [Theory]
    [InlineData("וַיַּ֧רְא")]
    [InlineData("בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים")]
    [InlineData("שָׁ֣ם שָׂ֔ם מֶ֖לֶךְ אֶת־הָאָ֑רֶץ")]
    [InlineData("יְרוּשָׁלַ֗͏ִם׃")]
    [InlineData("(קְרִי: וַיַּ֧רְא)")]
    public void toggling_marks_preserves_every_painted_base_contour_and_origin(string text)
    {
        using var rig = new Rig(text);
        var shown = rig.Draw();
        var bases = shown.Where(p => !p.IsMark).ToArray();
        shown.Should().Contain(p => p.IsMark);
        var shapes = rig.Shapes.Count;
        var height = rig.View.HeightRequest;

        for (var i = 0; i < 3; i++)
        {
            rig.View.HideMarks = true;
            rig.Draw().Should().Equal(bases, "the same glyph contours paint at the same baselines and origins");
            rig.View.HideMarks = false;
            rig.Draw().Should().Equal(shown);
        }
        rig.Shapes.Should().HaveCount(shapes, "visibility never reshapes a stripped word");
        rig.View.HeightRequest.Should().Be(height);
    }

    [Theory]
    [InlineData("֖")]
    [InlineData("׀")]
    public void a_marks_only_segment_keeps_geometry_without_painting_an_empty_base_path(string text)
    {
        using var rig = new Rig(text);
        var shown = rig.Draw();
        var height = rig.View.HeightRequest;
        shown.Should().Contain(p => p.Text == text && p.IsMark);
        rig.View.HideMarks = true;
        rig.Draw().Should().NotContain(p => p.Text == text);
        rig.View.HeightRequest.Should().Be(height);
    }

    [Fact]
    public void repeated_words_and_repaints_reuse_shaped_runs()
    {
        using var rig = new Rig("וַיַּ֧רְא וַיַּ֧רְא");
        var first = rig.Draw();
        rig.Draw().Should().Equal(first);
        rig.View.TextDisplayRevision++;
        rig.Draw().Should().Equal(first);
        rig.Shapes.Count(s => s.Text == "וַיַּ֧רְא").Should().Be(1);
        rig.Canvas.Verify(c => c.GetStringSize(It.IsAny<string>(), It.IsAny<IFont>(), It.IsAny<float>()), Times.Never);
    }

    [Fact]
    public void font_resize_and_content_changes_establish_new_marked_geometry()
    {
        using var rig = new Rig("וַיַּ֧רְא");
        rig.Draw();
        var originalWidth = rig.Runs[("וַיַּ֧רְא", 18)].Width;
        var gaps = 3 * (float)rig.View.LetterSpacing;
        rig.View.TextFontSize = 36;
        var enlarged = rig.Draw();
        rig.Runs[("וַיַּ֧רְא", 36)].Width.Should().BeApproximately(
            (originalWidth - gaps) * 2 + gaps, 0.001f, "spacing is measured in DIPs, independent of font size");
        rig.View.HideMarks = true;
        rig.Draw().Should().Equal(enlarged.Where(p => !p.IsMark));
        rig.View.Pasukim = [PasukOf("מֶלֶךְ")];
        rig.Draw().Should().Contain(p => p.Text == "מֶלֶךְ");
        rig.View.Pasukim = [PasukOf("וַיַּ֧רְא")];
        rig.Draw();
        rig.Shapes.Count(s => s.Text == "וַיַּ֧רְא" && Math.Abs(s.Size - 36) < 0.01f)
            .Should().Be(2, "old chapters' cached glyphs are released");
    }

    [Fact]
    public void live_spacing_changes_reshape_and_rewrap_existing_words_and_reclaim_stale_runs()
    {
        const string word = "בְּרֵאשִׁ֖ית";
        const string key = nameof(PreferencesService.ReadingLetterSpacing);
        using var rig = new Rig($"{word} {word}");
        var page = new ContentPage { Content = rig.View };
        page.Resources[key] = 0.0;
        rig.View.TextFontSize = 36;
        // Choose a column which exactly fits the marker and both words
        // without tracking. Wider tracking must move the second word down.
        rig.Draw(900);
        var original = rig.Runs[(word, 36)];
        var markerWidth = rig.Runs.Single(entry => entry.Key.Item1 == "א").Value.Width;
        var width = 24 + markerWidth + 2 * (original.Width + rig.Runs[(" ", 36)].Width) + 1;
        var regular = rig.Draw(width);
        var height = rig.View.HeightRequest;
        regular.Where(p => p.Text == word).Select(p => p.Y).Distinct().Should().ContainSingle();

        page.Resources[key] = 2.0;
        var spaced = rig.Draw(width);
        rig.View.LetterSpacing.Should().Be(2);
        rig.Runs[(word, 36)].Width.Should().BeApproximately(original.Width + 10, 0.001f);
        spaced.Where(p => p.Text == word).Select(p => p.Y).Distinct().Should().HaveCount(2);
        rig.View.HeightRequest.Should().BeGreaterThan(height);
        rig.View.HideMarks = true;
        rig.Draw(width).Should().Equal(spaced.Where(p => !p.IsMark));

        page.Resources[key] = 0.0;
        rig.Draw(width);
        rig.View.HeightRequest.Should().Be(height);
        rig.Runs[(word, 36)].Width.Should().Be(original.Width);
        rig.Shapes.Count(s => s.Text == word).Should().Be(3, "each spacing keeps only its own runs");
    }

    [Fact]
    public void narrow_and_wide_layouts_each_preserve_base_geometry_across_the_toggle()
    {
        using var rig = new Rig("וַיַּ֧רְא בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים");
        var wide = rig.Draw();
        var narrow = rig.Draw(110);
        rig.View.HideMarks = true;
        rig.Draw(110).Should().Equal(narrow.Where(p => !p.IsMark));
        rig.Draw().Should().Equal(wide.Where(p => !p.IsMark));
    }

    [Fact]
    public void overlong_words_are_painted_as_complete_paths_without_a_native_text_wrap_box()
    {
        var word = new string('א', 80);
        using var rig = new Rig(word);
        rig.Draw().Count(p => p.Text == word).Should().Be(1);
        rig.Runs[(word, 18)].Glyphs.Should().HaveCount(80);
        var width = rig.Runs[(word, 18)].Width;
        width.Should().BeGreaterThan(336);
        rig.Canvas.Verify(c => c.Scale(336 / width, 336 / width), Times.Once);
    }

    [Fact]
    public void marked_maqaf_run_fits_a_narrow_screen_at_large_text_and_maximum_tracking()
    {
        const string word = "הָאֲחַשְׁדַּרְפְּנִֽים־וְהַפַּחוֹת֩";
        using var rig = new Rig(word);
        rig.View.TextFontSize = 36;
        rig.View.LetterSpacing = PreferencesService.MaxReadingLetterSpacing;

        var shown = rig.Draw(320);
        var run = rig.Runs[(word, 36)];
        run.Width.Should().BeGreaterThan(296);
        var paint = shown.Where(p => p.Text == word).ToArray();
        paint.Select(p => p.IsMark).Should().Equal(false, true);
        paint.Should().OnlyContain(p => Math.Abs(p.X - 12) < 0.001f, "both layers start inside the content padding");
        rig.View.HideMarks = true;
        rig.Draw(320).Should().Equal(shown.Where(p => !p.IsMark));
        var fit = 296 / run.Width;
        rig.Canvas.Verify(c => c.Scale(fit, fit), Times.Exactly(2));
    }

    [Fact]
    public void repeating_a_pasuk_keeps_one_emphasized_marker_and_duplicates_the_verse()
    {
        using var rig = new Rig("בְּרֵאשִׁ֖ית");
        rig.View.RepeatEachPasuk = true;
        var paints = rig.Draw();
        paints.Count(p => p.Text == "א").Should().Be(2, "the one marker is painted twice for emphasis");
        paints.Count(p => p.Text == "בְּרֵאשִׁ֖ית" && !p.IsMark).Should().Be(2);
    }

    [Fact]
    public void draw_caps_lines_at_the_hebrew_letter_budget()
    {
        var text = string.Join(' ', Enumerable.Range(0, 40)
            .Select(i => new string([(char)('א' + i % 22), (char)('א' + i / 22)])));
        using var rig = new Rig(text);
        var lines = rig.Draw(10000).Where(p => !p.IsMark)
            .GroupBy(p => (int)((p.Y - 8) / (18 * 1.4f))).OrderBy(g => g.Key);
        lines.Select(line => line.Select(p => p.Text).Distinct().Sum(TikkunFlowLayout.HebrewLetters))
            .Should().Equal(33, 34, 14);
    }

    [Fact]
    public void theme_changes_recolor_the_same_glyph_geometry()
    {
        var previous = Application.Current;
        try
        {
            Application.Current = new Application { UserAppTheme = AppTheme.Light };
            using var rig = new Rig("וַיַּ֧רְא");
            var light = rig.Draw().First(p => p.Text == "וַיַּ֧רְא" && !p.IsMark);
            Application.Current.UserAppTheme = AppTheme.Dark;
            rig.View.OnAppRequestedThemeChanged(null, new AppThemeChangedEventArgs(AppTheme.Dark));
            var dark = rig.Draw().First(p => p.Text == light.Text && !p.IsMark);
            dark.Path.Should().BeSameAs(light.Path);
            dark.Color.Should().Be(Color.FromArgb("#e0e0e0"));
            light.Color.Should().Be(Color.FromArgb("#1a1a1a"));
        }
        finally
        {
            Application.Current = previous;
        }
    }
}
