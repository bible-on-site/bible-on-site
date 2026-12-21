using System.Text.RegularExpressions;
using System.Xml.Linq;
using FluentAssertions;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// Source-level contract for reading-progress indicator placement (#3364):
/// the indicator lives only on reading surfaces — never on an article
/// catalogue — and every reader registers its indicator (or the explicit
/// lack of one) with the shared <c>ReaderChrome</c> coordinator, which owns
/// hiding and restoring it through the articles/text swap. Behavioral
/// coverage lives in <c>ReaderChromeTests</c>; the article detail view
/// model's metric coverage lives in <c>ArticleDetailViewModelTests</c>.
/// </summary>
public class ReadingProgressPlacementContractTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Xaml = "http://schemas.microsoft.com/dotnet/2021/maui";

    private static XDocument Source(string directory, string file) =>
        XDocument.Load(Path.Join(AppRoot, directory, file));

    private static string CodeBehind(string file) =>
        File.ReadAllText(Path.Join(AppRoot, "Pages", file));

    // — Article catalogues never carry a reading-position indicator ——————————

    [Theory]
    [InlineData("Pages", "ArticlesPage.xaml")]
    [InlineData("Controls", "ReaderArticlesView.xaml")]
    public void Article_catalogues_declare_no_progress_indicator(string directory, string file)
    {
        Source(directory, file)
            .Descendants(Xaml + "ProgressBar")
            .Should().BeEmpty(
                "an articles list is not a reading view — a position indicator over it is the #3364 misplacement");
    }

    // — Every reader declares its indicator surface to the coordinator ———————

    [Fact]
    public void Perek_registers_its_reading_progress_indicator()
    {
        CodeBehind("PerekPage.xaml.cs")
            .Should().MatchRegex(new Regex(@"ReadingProgressIndicator\s*=\s*ReadingProgressLayer\b"),
                "the coordinator hides the perek/commentary hairlines while the articles view replaces the reader content");
    }

    [Theory]
    [InlineData("ParashaPage.xaml.cs")]
    [InlineData("MasoraPage.xaml.cs")]
    public void Readers_without_an_indicator_declare_it_absent(string codeFile)
    {
        CodeBehind(codeFile)
            .Should().MatchRegex(new Regex(@"ReadingProgressIndicator\s*=\s*null\b"),
                "the required surface forces each reader to state it has no reading indicator");
    }

    [Fact]
    public void Perek_declares_a_bound_commentary_progress_indicator()
    {
        var bar = Source("Pages", "PerekPage.xaml")
            .Descendants(Xaml + "ProgressBar")
            .SingleOrDefault(e => (string?)e.Attribute("AutomationId") == "PerushReadingProgressBar");

        bar.Should().NotBeNull(
            "selected inline commentary is a native reading surface and carries its stored-metric position (#2607)");
        bar!.Attribute("IsVisible")?.Value.Should().Be("{Binding ShowPerushReadingProgress}",
            "unknown or incomplete commentary metrics hide the bar, and תיקון קוראים hides it on its scripture-only surface");
        bar.Attribute("Progress")?.Value.Should().Be("{Binding PerushReadingProgress}");
        bar.Attribute("SemanticProperties.Description")?.Value.Should().Be("התקדמות קריאת הפירושים המוצגים");
    }

    [Fact]
    public void Perek_tikkun_surface_feeds_the_live_scripture_progress_axis()
    {
        var xaml = Source("Pages", "PerekPage.xaml");
        var scroll = xaml.Descendants(Xaml + "ScrollView")
            .SingleOrDefault(e => (string?)e.Attribute("AutomationId") == "TikkunScrollView");
        var flow = xaml.Descendants()
            .SingleOrDefault(e => e.Name.LocalName == "TikkunFlowView");
        var code = CodeBehind("PerekPage.xaml.cs");

        scroll.Should().NotBeNull("תיקון קוראים is a native scripture reading surface");
        scroll!.Attribute("Scrolled")?.Value.Should().Be("OnTikkunScrolled");
        scroll.Attribute("SizeChanged")?.Value.Should().Be("OnTikkunScrollSizeChanged",
            "viewport resize changes completion even when the flow layout itself is unchanged");
        flow.Should().NotBeNull();
        flow!.Attribute("SizeChanged")?.Value.Should().Be("OnTikkunFlowSizeChanged",
            "non-scrollable chapters and font/layout corrections must publish progress before the first scroll gesture");
        code.Should().Contain("UpdateTikkunReadingProgress(scrollView, e.ScrollY)",
            "the perek axis is scripture progress, so it stays live rather than freezing in תיקון קוראים");
        code.Should().Contain("_viewModel.UpdateTikkunReadingProgress(pasukNum, contentEndVisible)");
    }

    [Fact]
    public void Perek_measurement_state_follows_native_recreation_and_display_item_rebuilds()
    {
        var code = CodeBehind("PerekPage.xaml.cs");

        code.Should().Contain("ReaderScrollMetrics.ContentEndLayoutTarget(list)",
            "layout subscriptions belong to the exact native scroller object, not merely the managed CollectionView instance");
        code.Should().Contain("list.HandlerChanged += OnReaderEndLayoutHandlerChanged",
            "a recreated handler must re-arm the observer even when the managed list survives");
        code.Should().Contain("ReadingProgressAnchorResolver.ResolvePasukDisplayAnchor",
            "converter rebuilds create replacement display items, so cached anchors must be re-resolved before reference-based row measurement");
    }

    [Fact]
    public void Perek_completion_uses_the_final_reading_row_and_remeasures_fullscreen_chrome()
    {
        var code = CodeBehind("PerekPage.xaml.cs");

        code.Should().Contain("IsElementEndVisibleAtViewportBottom(list, finalRow, BottomBar)",
            "completion belongs at the final reading row's edge inside the unobstructed viewport, never at the blank footer's physical extent");
        code.Should().Contain("Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement)",
            "the overlay dock does not relayout the scroller when fullscreen hides it, so completion must be re-evaluated at the chrome transition");
        code.Should().NotContain("IsContentEndVisible(list)",
            "the raw content-extent edge includes blank footer padding and must not decide reading completion");

        CodeBehind("PerekPage.HomeUx.cs").Should().Contain(
            "(_, _) => Dispatcher.Dispatch(RefreshCurrentReadingProgressMeasurement)",
            "the preview dock fades without relayout, so its settled opacity must also re-evaluate the unobstructed viewport");
    }

    // — The article reading view keeps its own bound indicator ———————————————

    [Fact]
    public void Article_detail_declares_a_bound_reading_progress_indicator()
    {
        var bar = Source("Pages", "ArticleDetailPage.xaml")
            .Descendants(Xaml + "ProgressBar")
            .SingleOrDefault(e => (string?)e.Attribute("AutomationId") == "ArticleReadingProgressBar");

        bar.Should().NotBeNull(
            "an individual article's reading view shows word-weighted progress (#2607, missing on 5.1.15 — #3364)");
        bar!.Attribute("IsVisible")?.Value.Should().Be("{Binding HasReadingProgress}",
            "the bar stays hidden on unknown or empty metrics");
        bar.Attribute("Progress")?.Value.Should().Be("{Binding ReadingProgress}");
    }

    private static string FindAppRoot()
    {
        var dir = AppContext.BaseDirectory;
        while (dir != null)
        {
            var candidate = Path.Join(dir, "BibleOnSite");
            if (Directory.Exists(candidate) && File.Exists(Path.Join(candidate, "BibleOnSite.csproj")))
            {
                return candidate;
            }

            var siblingCandidate = Path.Join(Path.GetDirectoryName(dir)!, "BibleOnSite");
            if (Directory.Exists(siblingCandidate) && File.Exists(Path.Join(siblingCandidate, "BibleOnSite.csproj")))
            {
                return siblingCandidate;
            }

            dir = Path.GetDirectoryName(dir);
        }

        throw new InvalidOperationException(
            "Could not locate BibleOnSite project root from " + AppContext.BaseDirectory);
    }
}
