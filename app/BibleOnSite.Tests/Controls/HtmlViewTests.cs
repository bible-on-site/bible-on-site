using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Moq;
using System.Xml.Linq;

namespace BibleOnSite.Tests.Controls;

public class HtmlViewTests
{
    #region Default Values Tests

    [Fact]
    public void HtmlView_DefaultValues_ShouldBeCorrect()
    {
        // Arrange & Act
        var htmlView = new HtmlView();

        // Assert
        htmlView.HtmlContent.Should().BeNull();
        htmlView.TextColor.Should().BeNull();
        htmlView.FontSize.Should().Be(16.0);
        htmlView.ReadingLetterSpacing.Should().Be(TextSpacing.DefaultReading);
        htmlView.FontFactor.Should().Be(1.0);
        htmlView.LineHeight.Should().Be(1.5);
        htmlView.TextAlignment.Should().Be(HtmlTextAlignment.Start);
        htmlView.TextDirection.Should().Be(HtmlTextDirection.Auto);
        htmlView.H1FontSizeMultiplier.Should().Be(1.125);
        htmlView.H2FontSizeMultiplier.Should().Be(1.0625);
        htmlView.H3FontSizeMultiplier.Should().Be(0.925);
    }

    [Fact]
    public void TextColorCanBeSetAndClearedWithoutChangingTheHtml()
    {
        var htmlView = new HtmlView { HtmlContent = "<a href='/929/1'>פירוש</a>" };

        htmlView.TextColor = Colors.Blue;

        htmlView.TextColor.Should().Be(Colors.Blue);
        htmlView.HtmlContent.Should().Be("<a href='/929/1'>פירוש</a>");

        htmlView.ClearValue(HtmlView.TextColorProperty);

        htmlView.TextColor.Should().BeNull();
        htmlView.HtmlContent.Should().Be("<a href='/929/1'>פירוש</a>");
    }

    [Theory]
    [InlineData("InlinePerushimView.xaml")]
    [InlineData("FocusedPasukOverlay.xaml")]
    public void SharedCommentaryTemplatesUseTheBodyAccent(string template)
    {
        var markup = XDocument.Load(Path.Join(FindAppDirectory(), "Controls", template));
        var body = markup.Descendants().Single(node => node.Name.LocalName == "HtmlView");

        ((string?)body.Attribute("TextColor")).Should().Be(
            "{AppThemeBinding Light={StaticResource CommentaryTextLight}, Dark={StaticResource CommentaryTextDark}}");
    }

    [Theory]
    [InlineData("CommentaryTextLight", "SelectedPasukBackground", "Surface")]
    [InlineData("CommentaryTextDark", "SelectedPasukBackgroundDark", "OffBlack")]
    public void CommentaryAccentMeetsBodyContrastOnSelectedAndFocusedPasukim(
        string foregroundKey, string selectedBackgroundKey, string focusedBackgroundKey)
    {
        var app = FindAppDirectory();
        var colors = XDocument.Load(Path.Join(app, "Resources", "Styles", "Colors.xaml"));
        var reader = XDocument.Load(Path.Join(app, "Pages", "PerekPage.xaml"));
        var accent = ReadColor(colors, foregroundKey);

        foreach (var background in new[] { ReadColor(reader, selectedBackgroundKey), ReadColor(colors, focusedBackgroundKey) })
        {
            var text = Luminance(accent);
            var surface = Luminance(background);
            var contrast = (Math.Max(text, surface) + 0.05) / (Math.Min(text, surface) + 0.05);
            contrast.Should().BeGreaterThanOrEqualTo(4.5);
        }
    }

    private static double Luminance(Color color)
    {
        static double Linear(float channel) =>
            channel <= 0.04045 ? channel / 12.92 : Math.Pow((channel + 0.055) / 1.055, 2.4);

        return 0.2126 * Linear(color.Red) + 0.7152 * Linear(color.Green) + 0.0722 * Linear(color.Blue);
    }

    private static Color ReadColor(XDocument markup, string key)
    {
        XNamespace xaml = "http://schemas.microsoft.com/winfx/2009/xaml";
        return Color.FromArgb(markup.Descendants().Single(node => (string?)node.Attribute(xaml + "Key") == key).Value);
    }

    private static string FindAppDirectory()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
        {
            var appDirectory = Path.Join(directory.FullName, "BibleOnSite");
            if (File.Exists(Path.Join(appDirectory, "BibleOnSite.csproj")))
            {
                return appDirectory;
            }
        }

        throw new InvalidOperationException($"Could not locate BibleOnSite from {AppContext.BaseDirectory}");
    }

    #endregion

    #region EffectiveFontSize Tests

    [Theory]
    [InlineData(16, 1.0, 16)]
    [InlineData(16, 1.5, 24)]
    [InlineData(16, 0.5, 8)]
    [InlineData(20, 1.0, 20)]
    [InlineData(14, 1.25, 17.5)]
    public void EffectiveFontSize_ShouldCalculateCorrectly(double fontSize, double fontFactor, double expected)
    {
        // Arrange
        var htmlView = new HtmlView
        {
            FontSize = fontSize,
            FontFactor = fontFactor
        };

        // Act
        var result = htmlView.EffectiveFontSize;

        // Assert
        result.Should().Be(expected);
    }

    #endregion

    #region GetCssTextAlign Tests

    [Theory]
    [InlineData(HtmlTextAlignment.Start, HtmlTextDirection.Ltr, "left")]
    [InlineData(HtmlTextAlignment.Start, HtmlTextDirection.Rtl, "right")]
    [InlineData(HtmlTextAlignment.Start, HtmlTextDirection.Auto, "left")]
    [InlineData(HtmlTextAlignment.End, HtmlTextDirection.Ltr, "right")]
    [InlineData(HtmlTextAlignment.End, HtmlTextDirection.Rtl, "left")]
    [InlineData(HtmlTextAlignment.Center, HtmlTextDirection.Ltr, "center")]
    [InlineData(HtmlTextAlignment.Center, HtmlTextDirection.Rtl, "center")]
    [InlineData(HtmlTextAlignment.Justify, HtmlTextDirection.Ltr, "justify")]
    [InlineData(HtmlTextAlignment.Justify, HtmlTextDirection.Rtl, "justify")]
    public void GetCssTextAlign_ShouldReturnCorrectValue(HtmlTextAlignment alignment, HtmlTextDirection direction, string expected)
    {
        // Arrange
        var htmlView = new HtmlView
        {
            TextAlignment = alignment,
            TextDirection = direction
        };

        // Act
        var result = htmlView.GetCssTextAlign();

        // Assert
        result.Should().Be(expected);
    }

    #endregion

    #region GetCssDirection Tests

    [Theory]
    [InlineData(HtmlTextDirection.Ltr, "ltr")]
    [InlineData(HtmlTextDirection.Rtl, "rtl")]
    [InlineData(HtmlTextDirection.Auto, "auto")]
    public void GetCssDirection_ShouldReturnCorrectValue(HtmlTextDirection direction, string expected)
    {
        // Arrange
        var htmlView = new HtmlView
        {
            TextDirection = direction
        };

        // Act
        var result = htmlView.GetCssDirection();

        // Assert
        result.Should().Be(expected);
    }

    #endregion

    #region Event Tests

    [Fact]
    public void HtmlContentChanged_ShouldBeRaisedWhenContentChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.HtmlContentChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.HtmlContent = "<p>Test</p>";

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenFontSizeChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.FontSize = 20;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenFontFactorChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.FontFactor = 1.5;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenTextAlignmentChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.TextAlignment = HtmlTextAlignment.Justify;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenTextDirectionChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.TextDirection = HtmlTextDirection.Rtl;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenLineHeightChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.LineHeight = 2.0;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void StyleChanged_ShouldBeRaisedWhenH1MultiplierChanges()
    {
        // Arrange
        var htmlView = new HtmlView();
        var eventRaised = false;
        htmlView.StyleChanged += (_, _) => eventRaised = true;

        // Act
        htmlView.H1FontSizeMultiplier = 1.5;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void LinkTapped_ShouldBeRaisedWithCorrectUrl()
    {
        // Arrange
        var htmlView = new HtmlView();
        string? tappedUrl = null;
        htmlView.LinkTapped += (_, args) => tappedUrl = args.Url;

        // Act
        htmlView.RaiseLinkTapped("https://example.com/article/123");

        // Assert
        tappedUrl.Should().Be("https://example.com/article/123");
    }

    [Fact]
    public void LinkTapped_HandledPropertyShouldDefaultToFalse()
    {
        // Arrange
        var htmlView = new HtmlView();
        bool? handled = null;
        htmlView.LinkTapped += (_, args) => handled = args.Handled;

        // Act
        htmlView.RaiseLinkTapped("https://example.com");

        // Assert
        handled.Should().BeFalse();
    }

    [Fact]
    public void LinkTapped_ShouldAllowSettingHandled()
    {
        // Arrange
        var htmlView = new HtmlView();
        LinkTappedEventArgs? eventArgs = null;
        htmlView.LinkTapped += (_, args) =>
        {
            args.Handled = true;
            eventArgs = args;
        };

        // Act
        htmlView.RaiseLinkTapped("https://example.com");

        // Assert
        eventArgs.Should().NotBeNull();
        eventArgs!.Handled.Should().BeTrue();
    }

    #endregion

    #region Property Binding Tests

    [Fact]
    public void Properties_ShouldBeBindable()
    {
        // Arrange & Act
        var htmlView = new HtmlView
        {
            HtmlContent = "<h1>Title</h1><p>Content</p>",
            FontSize = 18,
            FontFactor = 1.2,
            TextAlignment = HtmlTextAlignment.Justify,
            TextDirection = HtmlTextDirection.Rtl,
            LineHeight = 1.8,
            H1FontSizeMultiplier = 1.3,
            H2FontSizeMultiplier = 1.15,
            H3FontSizeMultiplier = 1.0
        };

        // Assert
        htmlView.HtmlContent.Should().Be("<h1>Title</h1><p>Content</p>");
        htmlView.FontSize.Should().Be(18);
        htmlView.FontFactor.Should().Be(1.2);
        htmlView.TextAlignment.Should().Be(HtmlTextAlignment.Justify);
        htmlView.TextDirection.Should().Be(HtmlTextDirection.Rtl);
        htmlView.LineHeight.Should().Be(1.8);
        htmlView.H1FontSizeMultiplier.Should().Be(1.3);
        htmlView.H2FontSizeMultiplier.Should().Be(1.15);
        htmlView.H3FontSizeMultiplier.Should().Be(1.0);
    }

    #endregion

    #region IsContentReady Tests (#2451)

    [Fact]
    public void IsContentReady_WithoutLoader_IsTrueImmediately()
    {
        // Bound content (NoteContents/DisplayContent) needs no async load.
        new HtmlView().IsContentReady.Should().BeTrue();
    }

    [Fact]
    public void IsContentReady_WithLoader_StaysFalseUntilContentPublished()
    {
        var htmlView = new HtmlView();
        // A realized cell without a handler cannot run its loader — the gate
        // must keep the name hidden instead of showing a name-only flash.
        htmlView.ContentLoader = () => Task.FromResult(new List<string> { "<p>טקסט</p>" });

        htmlView.IsContentReady.Should().BeFalse();

        htmlView.HtmlContent = "<p>טקסט</p>";
        htmlView.IsContentReady.Should().BeTrue();
    }

    [Fact]
    public void IsContentReady_WhenLoaderReplaced_DropsReadinessWithClearedContent()
    {
        // Recycled cell: a new loader clears the stale content, so a new
        // perush name can never appear beside the previous perush's text.
        var htmlView = new HtmlView
        {
            ContentLoader = () => Task.FromResult(new List<string> { "a" }),
            HtmlContent = "<p>ישן</p>"
        };
        htmlView.IsContentReady.Should().BeTrue();

        htmlView.ContentLoader = () => Task.FromResult(new List<string> { "b" });
        htmlView.HtmlContent = null; // LoadCellContentAsync clears before loading.

        htmlView.IsContentReady.Should().BeFalse();
    }

    [Fact]
    public void IsContentReady_RaisesPropertyChanged_WhenLoaderAssignedAndContentPublished()
    {
        var htmlView = new HtmlView();
        var changes = new List<string?>();
        htmlView.PropertyChanged += (_, e) => changes.Add(e.PropertyName);

        htmlView.ContentLoader = () => Task.FromResult(new List<string> { "a" });
        htmlView.HtmlContent = "<p>חדש</p>";

        changes.Should().Contain(name => name == nameof(HtmlView.IsContentReady));
        changes.Count(name => name == nameof(HtmlView.IsContentReady)).Should().BeGreaterThanOrEqualTo(2);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void IsContentReady_WithLoader_EmptyBindingIsNotReady(string bound)
    {
        // A lazy display's DisplayContent binds string.Empty before the
        // loader publishes — the name must wait for real content (#2451).
        var htmlView = new HtmlView
        {
            ContentLoader = () => Task.FromResult(new List<string> { "a" }),
            HtmlContent = bound
        };

        htmlView.IsContentReady.Should().BeFalse();
    }

    [Fact]
    public void IsContentReady_ErrorContentStillMarksReady()
    {
        // A failed load publishes the error string — the name surfaces once
        // with the failure text rather than flashing alone first.
        var htmlView = new HtmlView
        {
            ContentLoader = () => Task.FromResult(new List<string> { "a" })
        };
        htmlView.HtmlContent = "לא ניתן לטעון את הפירוש";

        htmlView.IsContentReady.Should().BeTrue();
    }

    #endregion

    #region DynamicResource Propagation Tests

    // The reader binds HtmlView.FontSize with {DynamicResource PerushContentFontSize}
    // and the platform handlers re-render on StyleChanged, so a font change
    // reaches every commentary without walking the carousel.
    private const string FontKey = "PerushContentFontSize";

    private static (ContentPage Page, VerticalStackLayout Cells) CreateReader(double fontSize)
    {
        var cells = new VerticalStackLayout();
        var page = new ContentPage { Content = new Grid { Children = { new ContentView { Content = cells } } } };
        page.Resources[FontKey] = fontSize;
        return (page, cells);
    }

    private static HtmlView CreateCommentary()
    {
        var htmlView = new HtmlView();
        htmlView.SetDynamicResource(HtmlView.FontSizeProperty, FontKey);
        return htmlView;
    }

    [Fact]
    public void ReadingSpacingUpdatesExistingContentWithoutChangingHebrewOrSearchOffsets()
    {
        const string html = "<a href='/929/1'><strong>בְּרֵאשִׁ֖ית</strong></a>";
        var (page, cells) = CreateReader(28);
        var view = CreateCommentary();
        view.HtmlContent = html;
        view.SearchMatchStart = 1;
        view.SearchMatchLength = 3;
        cells.Children.Add(new ContentView { Content = view });
        var handler = AttachHandler(view);
        var styleChanges = 0;
        var contentChanges = 0;
        view.StyleChanged += (_, _) => styleChanges++;
        view.HtmlContentChanged += (_, _) => contentChanges++;

        page.Resources[nameof(PreferencesService.ReadingLetterSpacing)] = 2.0;
        view.ReadingLetterSpacing.Should().Be(2.0);
        page.Resources[nameof(PreferencesService.ReadingLetterSpacing)] = 0.0;

        view.ReadingLetterSpacing.Should().Be(0.0);
        view.EffectiveFontSize.Should().Be(28);
        view.HtmlContent.Should().Be(html);
        view.SearchMatchStart.Should().Be(1);
        view.SearchMatchLength.Should().Be(3);
        styleChanges.Should().Be(2);
        contentChanges.Should().Be(0);
        handler.Verify(h => h.UpdateValue(nameof(HtmlView.ReadingLetterSpacing)), Times.Exactly(2));
    }

    [Fact]
    public void ReadingSpacingReachesNewAndRecycledViews()
    {
        var (page, cells) = CreateReader(16);
        const string key = nameof(PreferencesService.ReadingLetterSpacing);
        page.Resources[key] = 1.25;
        var view = new HtmlView();
        cells.Children.Add(view);
        view.ReadingLetterSpacing.Should().Be(1.25);

        cells.Children.Remove(view);
        page.Resources[key] = 0.5;
        cells.Children.Add(view);

        view.ReadingLetterSpacing.Should().Be(0.5);
    }

    [Fact]
    public void DynamicFontSize_WhenResourceChanges_UpdatesNestedViewAndRaisesStyleChanged()
    {
        var (page, cells) = CreateReader(16);
        var htmlView = CreateCommentary();
        cells.Children.Add(new VerticalStackLayout { Children = { new Label(), htmlView } });
        var styleChanges = 0;
        htmlView.StyleChanged += (_, _) => styleChanges++;

        page.Resources[FontKey] = 24.0;

        htmlView.FontSize.Should().Be(24);
        styleChanges.Should().Be(1);
    }

    [Fact]
    public void DynamicFontSize_WhenViewRealizedAfterChange_UsesCurrentSize()
    {
        var (page, cells) = CreateReader(16);
        page.Resources[FontKey] = 20.0;

        var htmlView = CreateCommentary();
        cells.Children.Add(htmlView);

        htmlView.FontSize.Should().Be(20);
    }

    [Fact]
    public void DynamicFontSize_WhenRecycledViewReattachedAfterChange_UpdatesAndRaisesStyleChanged()
    {
        var (page, cells) = CreateReader(16);
        var htmlView = CreateCommentary();
        cells.Children.Add(htmlView);
        cells.Children.Remove(htmlView);
        var styleChanges = 0;
        htmlView.StyleChanged += (_, _) => styleChanges++;

        page.Resources[FontKey] = 12.0;
        cells.Children.Add(htmlView);

        htmlView.FontSize.Should().Be(12);
        styleChanges.Should().Be(1);
    }

    #endregion

    #region Async ContentLoader Pipeline Tests

    // On the plain net11.0 test host MainThread.BeginInvokeOnMainThread throws
    // NotImplementedInReferenceAssemblyException, so the platform publish
    // closures inside LoadCellContentAsync cannot run here — they are covered
    // on device. These tests cover the whole pipeline up to that seam: the
    // serial guard, handler attach/detach, content clearing and loader
    // invocation. The loader runs on the thread pool, so tests synchronize on
    // a signal the loader itself raises.

    private static Mock<IViewHandler> AttachHandler(VisualElement view)
    {
        var handler = new Mock<IViewHandler>();
        view.Handler = handler.Object;
        return handler;
    }

    [Fact]
    public async Task ContentLoader_ClearsContent_AndInvokesLoader_WhenHandlerAttached()
    {
        var view = new HtmlView { HtmlContent = "ישן" };
        AttachHandler(view);
        var loaderInvoked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var loaderCalls = 0;
        view.ContentLoader = () =>
        {
            loaderCalls++;
            loaderInvoked.TrySetResult();
            return Task.FromResult(new List<string> { "טקסט", "שני" });
        };

        // The load clears the stale content synchronously before the loader
        // even runs — a recycled cell never shows the previous perush's text.
        view.HtmlContent.Should().BeNull();

        await loaderInvoked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        loaderCalls.Should().Be(1);
    }

    [Fact]
    public async Task ContentLoader_ThrowingLoader_IsContainedByTheLoadBoundary()
    {
        var view = new HtmlView();
        AttachHandler(view);
        var loaderInvoked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        view.ContentLoader = () =>
        {
            loaderInvoked.TrySetResult();
            throw new InvalidOperationException("boom");
        };

        await loaderInvoked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        // The failure is contained inside LoadCellContentAsync's catch —
        // the fire-and-forget task may fault at the platform publish seam,
        // but the test host survives and the view keeps its cleared state.
        view.HtmlContent.Should().BeNull();
    }

    [Fact]
    public async Task DetachHandler_ClearsPublishedContent_AndStopsFutureLoads()
    {
        var view = new HtmlView();
        AttachHandler(view);
        var loaderInvoked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var loaderCalls = 0;
        view.ContentLoader = () =>
        {
            loaderCalls++;
            loaderInvoked.TrySetResult();
            return Task.FromResult(new List<string> { "טקסט" });
        };
        view.HtmlContent = "תוכן";
        await loaderInvoked.Task.WaitAsync(TimeSpan.FromSeconds(10));

        view.Handler = null;

        // Detach bumps the serial and clears content so a recycled view can
        // never display a stale load result.
        view.HtmlContent.Should().BeNull();
        loaderCalls.Should().Be(1);
    }

    [Fact]
    public void ContentLoader_WithoutHandler_NeverInvokesTheLoader()
    {
        var view = new HtmlView();
        var loaderCalls = 0;
        view.ContentLoader = () =>
        {
            loaderCalls++;
            return Task.FromResult(new List<string> { "טקסט" });
        };
        // Replacing the loader restarts the load, which exits early without a handler.
        view.ContentLoader = () =>
        {
            loaderCalls++;
            return Task.FromResult(new List<string> { "אחר" });
        };

        // The guard returns before the first await, so this is synchronous.
        loaderCalls.Should().Be(0);
        view.IsContentReady.Should().BeFalse();
    }

    #endregion
}
