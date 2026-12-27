using System.Text.RegularExpressions;
using System.Xml.Linq;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Pages;

public class LoadingPageTests
{
    [Fact]
    public void LoadingBookKeepsTheAnimatedAssetAndBindableTint()
    {
        var loader = new LoadingBookImage();

        loader.Source.Should().BeOfType<FileImageSource>().Which.File.Should().Be("loading_book_anim.gif");
        loader.Tint.Should().Be(Colors.White);

        loader.Tint = Colors.Navy;

        loader.GetValue(LoadingBookImage.TintProperty).Should().Be(Colors.Navy);
    }

    [Fact]
    public void AndroidLoadingArtUsesAStaticBookInsteadOfTheAnimatedGif()
    {
        var app = FindAppDirectory();
        var source = File.ReadAllText(Path.Join(app.FullName, "Controls", "LoadingBookImage.cs"));
        var platformSources = source.Split(["#if ANDROID", "#else", "#endif"], StringSplitOptions.None);
        platformSources.Should().HaveCount(4);
        platformSources[1].Should().Contain("new FontImageSource").And.Contain("FluentUI.book_open_48_regular")
            .And.NotContain("loading_book_anim.gif");
        platformSources[2].Should().Contain("loading_book_anim.gif");

        var pages = Path.Join(app.FullName, "Pages");
        foreach (var page in Directory.EnumerateFiles(pages, "*.xaml"))
        {
            File.ReadAllText(page).Should().NotContain("loading_book_anim.gif",
                "pages should use the loading control so Android never starts the GIF decoder");
        }

        var loadingPage = XDocument.Load(Path.Join(pages, "LoadingPage.xaml"));
        var loader = loadingPage.Descendants().Single(element => element.Name.LocalName == "LoadingBookImage");
        ((string?)loader.Attribute("Tint")).Should().Be("White");
        ((string?)loader.Attribute("IsAnimationPlaying")).Should().Be("True",
            "the loading image still animates on platforms where it uses the GIF");
    }

    [Fact]
    public void ColdStartAppLinksWaitForTheStartupContentToMaterialize()
    {
        var app = FindAppDirectory();
        var source = File.ReadAllText(Path.Join(app.FullName, "AppShell.HomeUx.cs"));

        source.Should().Contain("ReaderContent.Content is null or LoadingPage",
            "a deep link arriving before Shell inflates the loading page must not bypass startup cache initialization");
    }

    [Fact]
    public void ColdStartAppLinksWaitForHomeToLoadBeforeNavigatingToTheReader()
    {
        var app = FindAppDirectory();
        var source = File.ReadAllText(Path.Join(app.FullName, "AppShell.HomeUx.cs"));

        source.Should().Contain("ReaderContent.Content is Page { IsLoaded: false } startupContent",
            "the first Home content swap must reach Loaded before the dependent reader transition starts");
        source.Should().Contain("QueueNavigationWhenStartupContentLoads(startupContent)");
    }

    [Fact]
    public void WindowsStartupContentSwapAlwaysQueuesBehindTheNativeLoadedNotification()
    {
        var app = FindAppDirectory();
        var source = File.ReadAllText(Path.Join(app.FullName, "AppShell.xaml.cs"));

        source.Should().Contain("if (startupPage.IsLoaded)",
            "a fast local cache can publish IsLoaded before Shell finishes the native root navigation");
        Regex.Matches(source, Regex.Escape("Dispatcher.Dispatch(SwapStartupContent)")).Count.Should().Be(2,
            "both the already-loaded and later-loaded paths must yield one dispatcher turn so PendingNavigationTask completes");
    }

    [Fact]
    public async Task StartupNavigationGate_OpensReaderWhileApiRefreshesArePending()
    {
        var perekLoad = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var starterCacheLoad = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var moedCacheLoad = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var starterRefresh = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var moedRefresh = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var refreshesStarted = 0;

        var navigationGate = StartupRefreshGate.StartAfterLocalSnapshotsAsync(
            perekLoad.Task,
            starterCacheLoad.Task,
            moedCacheLoad.Task,
            () =>
            {
                refreshesStarted += 1;
                return starterRefresh.Task;
            },
            () =>
            {
                refreshesStarted += 1;
                return moedRefresh.Task;
            });

        refreshesStarted.Should().Be(0, "network refreshes wait for the local snapshots");

        perekLoad.SetResult();
        starterCacheLoad.SetResult(false);
        moedCacheLoad.SetResult(false);
        await navigationGate.WaitAsync(TimeSpan.FromSeconds(1));

        navigationGate.IsCompletedSuccessfully.Should().BeTrue(
            "the reader navigation statement after this gate must not wait for either startup API request");
        refreshesStarted.Should().Be(2);
        starterRefresh.Task.IsCompleted.Should().BeFalse();
        moedRefresh.Task.IsCompleted.Should().BeFalse();

        starterRefresh.SetResult();
        moedRefresh.SetResult();
        await Task.WhenAll(starterRefresh.Task, moedRefresh.Task);
    }

    private static DirectoryInfo FindAppDirectory()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var app = new DirectoryInfo(Path.Join(directory.FullName, "BibleOnSite"));
            if (File.Exists(Path.Join(app.FullName, "Pages", "LoadingPage.xaml")))
            {
                return app;
            }
        }
        throw new DirectoryNotFoundException("Could not locate the native app for the startup loading contract.");
    }
}
