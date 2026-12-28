using System.Reflection;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using Microsoft.Maui;
using Microsoft.Maui.Animations;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Dispatching;
using Microsoft.Maui.Layouts;
using CoreAnimation = Microsoft.Maui.Animations.Animation;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Contract tests for <see cref="ReaderChrome"/> — the coordinator that owns
/// the chrome-surface state machine every reader page shares (#2573): the
/// perushim sheet toggle + chevron sync, articles/text view swap, fullscreen
/// transitions, fan prev/next refresh, and picker-confirmation cleanup
/// (#2476). The bottom bar, perushim sheet and articles view are faked
/// through the same interfaces the XAML controls implement; the fan, its
/// satellites and the exit button run real (animations ticked via a mocked
/// context, like <see cref="BibleOnSite.Tests.Controls.ReaderFanMenuTests"/>).
/// The page-level wiring contract lives in ReaderChromeContractTests.
/// </summary>
[Collection("Application state")]
public class ReaderChromeTests : IDisposable
{
    public ReaderChromeTests() => PreferencesService.Initialize(new InMemoryPreferencesStorage());

    public void Dispose() => PreferencesService.ResetForTesting();

    private static void SendViewportEvent(VisualElement viewport, string method) =>
        typeof(VisualElement).GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic, Type.EmptyTypes)!
            .Invoke(viewport, null);

    private static AbsoluteLayout FanContainerOf(ReaderFanMenu fan) =>
        fan.Children.OfType<AbsoluteLayout>().Single();

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PreviewNavigationUsesThePickerWithoutChangingTheReadingMode(bool articles)
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            var opens = 0;
            var chrome = rig.CreateChrome(openNavigation: () => { opens++; return Task.CompletedTask; });
            if (articles) { rig.BottomBar.RaiseArticles(); }

            rig.BottomBar.RaiseTextMode();

            opens.Should().Be(1);
            chrome.IsShowingArticles.Should().Be(articles);
            rig.BottomBar.IsArticlesActive.Should().Be(articles);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void PreviewTabsSelectEachModeAndReselectingIsANoOp()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
            rig.BottomBar.RaiseReading();
            changes.Should().BeEmpty();

            rig.BottomBar.RaiseArticles();
            chrome.IsShowingArticles.Should().BeTrue();

            rig.BottomBar.RaiseArticles();
            chrome.IsShowingArticles.Should().BeTrue();
            changes.Should().Equal(true);

            rig.BottomBar.RaiseReading();

            chrome.IsShowingArticles.Should().BeFalse();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeFalse();
            rig.BottomBar.IsArticlesActive.Should().BeFalse();
            rig.Selections.Last().Should().BeNull();
            rig.BottomBar.RaiseArticles();
            chrome.IsShowingArticles.Should().BeTrue();
            rig.ReloadCount.Should().Be(2);
            changes.Should().Equal(true, false, true);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void ReadingTabDiscardsAnOlderArticlesRequestDuringALaterReload()
    {
        var oldLoad = new TaskCompletionSource();
        var newLoad = new TaskCompletionSource();
        var reloads = new Queue<Task>([oldLoad.Task, newLoad.Task]);
        var changes = new List<bool>();
        var rig = new Rig();
        var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add, reloadArticles: reloads.Dequeue);

        rig.BottomBar.RaiseArticles();
        rig.BottomBar.RaiseReading();
        rig.BottomBar.RaiseArticles();
        oldLoad.SetResult();

        chrome.IsShowingArticles.Should().BeFalse();
        rig.Content.IsVisible.Should().BeTrue();
        rig.BottomBar.IsArticlesActive.Should().BeFalse();
        changes.Should().BeEmpty();

        newLoad.SetResult();

        chrome.IsShowingArticles.Should().BeTrue();
        rig.Articles.IsVisible.Should().BeTrue();
        rig.BottomBar.IsArticlesActive.Should().BeTrue();
        changes.Should().Equal(true);
    }

    [Fact]
    public void PreviewHidesTheLegacyFanWhenTheReadingDockIsCreated()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.Fan.IsVisible = true;
            _ = rig.CreateChrome();

            rig.Fan.IsVisible.Should().BeFalse();
            rig.BottomBar.IsVisible.Should().BeTrue();
        }
        finally
        {
            BibleOnSite.Config.HomeUxPreview.TestEnabled = null;
        }
    }

    [Fact]
    public void TextReselect_UsesTheExplicitNonCarouselScrollAction()
    {
        using var seams = new Seams();
        var rig = new Rig();
        var calls = 0;
        _ = rig.CreateChrome(scrollReadingToStart: () => { calls++; return true; });
        ReaderChrome.ScrollToStart = (_, _) => throw new InvalidOperationException("must not search carousel descendants");

        rig.BottomBar.RaiseTextMode();

        calls.Should().Be(1);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void JumpToReadingStart_RevealsTheCurrentReadingBeforeScrolling(bool articles)
    {
        using var seams = new Seams();
        var rig = new Rig();
        var chrome = rig.CreateChrome(includeProgressIndicator: !articles);
        if (articles) { rig.BottomBar.RaiseArticles(); }
        chrome.IsShowingArticles.Should().Be(articles);
        var scrolls = 0;
        ReaderChrome.ScrollToStart = (root, unit) =>
        {
            chrome.IsShowingArticles.Should().BeFalse();
            rig.Content.IsVisible.Should().BeTrue();
            root.Should().BeSameAs(rig.Content);
            unit.Should().BeSameAs(rig.Unit);
            scrolls++;
            return true;
        };

        chrome.JumpToReadingStart();

        scrolls.Should().Be(1);
    }

    [Fact]
    public void PreviewSlidesArticlesFromTheLeftAndReadingFromTheRight()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.Context.Attach(rig.ContentArea);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
            var width = rig.ContentArea.Width;

            rig.BottomBar.RaiseArticles();

            chrome.IsShowingArticles.Should().BeTrue();
            chrome.IsReaderModeTransitioning.Should().BeTrue();
            rig.ContentArea.IsClippedToBounds.Should().BeTrue();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Articles.TranslationX.Should().Be(-width);
            rig.Content.TranslationX.Should().Be(0);
            rig.Progress.IsVisible.Should().BeFalse();
            rig.ContentArea.InputTransparent.Should().BeTrue();
            AutomationProperties.GetExcludedWithChildren(rig.ContentArea).Should().BeTrue();
            rig.Toolbar.InputTransparent.Should().BeFalse();
            changes.Should().BeEmpty();

            rig.Context.Tick(70);

            rig.Content.TranslationX.Should().BeGreaterThan(0).And.BeLessThan(width);
            rig.Articles.TranslationX.Should().BeGreaterThan(-width).And.BeLessThan(0);
            (rig.Content.TranslationX - rig.Articles.TranslationX).Should().BeApproximately(width, 0.001);
            rig.Toolbar.TranslationX.Should().Be(0);

            rig.Context.TickAll();

            rig.Content.IsVisible.Should().BeFalse();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            chrome.IsReaderModeTransitioning.Should().BeFalse();
            rig.ContentArea.InputTransparent.Should().BeFalse();
            AutomationProperties.GetExcludedWithChildren(rig.ContentArea).Should().BeNull();
            changes.Should().Equal(true);

            rig.BottomBar.RaiseReading();

            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.TranslationX.Should().Be(width);
            rig.Articles.TranslationX.Should().Be(0);
            rig.Context.TickAll();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeFalse();
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            rig.Progress.IsVisible.Should().BeTrue();
            changes.Should().Equal(true, false);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void ReversingThePreviewSlideKeepsItsLivePositionAndSuppressesStaleCompletion()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.Context.Attach(rig.ContentArea);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
            rig.BottomBar.RaiseArticles();
            rig.Context.Tick(70);
            var readingOffset = rig.Content.TranslationX;
            var articlesOffset = rig.Articles.TranslationX;

            rig.BottomBar.RaiseReading();

            chrome.IsShowingArticles.Should().BeFalse();
            rig.Content.TranslationX.Should().Be(readingOffset);
            rig.Articles.TranslationX.Should().Be(articlesOffset);
            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            changes.Should().BeEmpty();

            rig.Context.TickAll();

            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeFalse();
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            changes.Should().Equal(false);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void ReversingBeforeTheFirstPreviewFrameReturnsToReadingImmediately()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.Context.Attach(rig.ContentArea);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);

            rig.BottomBar.RaiseArticles();
            rig.BottomBar.RaiseReading();

            chrome.IsShowingArticles.Should().BeFalse();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeFalse();
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            chrome.IsReaderModeTransitioning.Should().BeFalse();
            rig.ContentArea.InputTransparent.Should().BeFalse();
            AutomationProperties.GetExcludedWithChildren(rig.ContentArea).Should().BeNull();
            rig.Context.TickAll();
            changes.Should().Equal(false);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void ResizeDuringThePreviewSlideSettlesTheActiveTarget()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.Context.Attach(rig.ContentArea);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
            rig.ContentArea.Arrange(new Rect(0, 0, 400, 680));
            chrome.IsReaderModeTransitioning.Should().BeFalse();
            changes.Should().BeEmpty();

            rig.BottomBar.RaiseArticles();
            rig.Context.Tick(70);
            var position = rig.Articles.TranslationX;

            rig.ContentArea.Arrange(new Rect(0, 0, 400, 640));

            chrome.IsReaderModeTransitioning.Should().BeTrue("a height-only resize leaves the horizontal distance intact");
            rig.Articles.TranslationX.Should().Be(position);

            rig.ContentArea.Arrange(new Rect(0, 0, 320, 700));

            chrome.IsShowingArticles.Should().BeTrue();
            rig.Content.IsVisible.Should().BeFalse();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            rig.Context.TickAll();
            changes.Should().Equal(true);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public void UnloadingDuringThePreviewSlideRestoresTheActivePaneWithoutNotifying(
        bool articles, bool disconnectHandlerFirst)
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            // The Moadim reader animates a wrapper around its list and has no
            // reading progress bar. Exercise that surface when returning to text.
            var previewSurface = articles ? null : new Grid();
            previewSurface?.Children.Add(rig.Content);
            var reading = previewSurface ?? rig.Content;
            rig.ContentArea.Children.Add(reading);
            rig.ContentArea.Children.Add(rig.Articles);
            rig.Context.Attach(rig.ContentArea);
            var page = new ContentPage { Content = rig.ContentArea };
            _ = new Window(page);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(includeProgressIndicator: articles,
                articlesVisibilityChanged: changes.Add, previewReadingSurface: previewSurface);

            rig.ContentArea.IsLoaded.Should().BeTrue();
            rig.BottomBar.RaiseArticles();
            if (!articles)
            {
                rig.Context.TickAll();
                changes.Clear();
                rig.BottomBar.RaiseReading();
            }
            rig.Context.Tick(70);
            chrome.IsReaderModeTransitioning.Should().BeTrue();
            rig.ContentArea.InputTransparent.Should().BeTrue();
            AutomationProperties.GetExcludedWithChildren(rig.ContentArea).Should().BeTrue();

            if (disconnectHandlerFirst) { rig.ContentArea.Handler = null; }
            page.Content = null;

            rig.ContentArea.IsLoaded.Should().BeFalse();
            chrome.IsReaderModeTransitioning.Should().BeFalse();
            reading.IsVisible.Should().Be(!articles);
            rig.Articles.IsVisible.Should().Be(articles);
            reading.TranslationX.Should().Be(0);
            rig.Content.TranslationX.Should().Be(0);
            rig.Articles.TranslationX.Should().Be(0);
            rig.ContentArea.InputTransparent.Should().BeFalse();
            AutomationProperties.GetExcludedWithChildren(rig.ContentArea).Should().BeNull();
            rig.Context.TickAll();

            page.Content = rig.ContentArea;
            rig.ContentArea.IsLoaded.Should().BeTrue();
            page.Content = null;
            rig.ContentArea.IsLoaded.Should().BeFalse();
            reading.IsVisible.Should().Be(!articles);
            rig.Articles.IsVisible.Should().Be(articles);
            changes.Should().BeEmpty();
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    [Fact]
    public void PreviewSwitchBeforeViewportMeasurementSettlesImmediately()
    {
        BibleOnSite.Config.HomeUxPreview.TestEnabled = true;
        try
        {
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 0, 700));
            rig.Context.Attach(rig.ContentArea);
            var changes = new List<bool>();
            var chrome = rig.CreateChrome(articlesVisibilityChanged: changes.Add);

            rig.BottomBar.RaiseArticles();

            chrome.IsReaderModeTransitioning.Should().BeFalse();
            rig.Content.IsVisible.Should().BeFalse();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Articles.TranslationX.Should().Be(0);
            changes.Should().Equal(true);
        }
        finally { BibleOnSite.Config.HomeUxPreview.TestEnabled = null; }
    }

    /// <summary>
    /// Attaches a mocked MAUI context to a view tree so <c>FadeToAsync</c>
    /// resolves an animation manager; <see cref="TickAll"/> lands every queued
    /// animation at its end value (same harness as ReaderFanMenuTests).
    /// </summary>
    private sealed class TestContext
    {
        private readonly List<CoreAnimation> _pending = new();
        private readonly Mock<IMauiContext> _context = new();

        public TestContext()
        {
            var ticker = new Mock<ITicker>();
            ticker.SetupGet(t => t.SystemEnabled).Returns(true);
            var manager = new Mock<IAnimationManager>();
            manager.SetupGet(m => m.Ticker).Returns(ticker.Object);
            manager.Setup(m => m.Add(It.IsAny<CoreAnimation>())).Callback<CoreAnimation>(a => _pending.Add(a));
            manager.Setup(m => m.Remove(It.IsAny<CoreAnimation>())).Callback<CoreAnimation>(a => _pending.Remove(a));
            var dispatcher = new Mock<IDispatcher>();
            dispatcher.SetupGet(d => d.IsDispatchRequired).Returns(false);
            dispatcher.Setup(d => d.Dispatch(It.IsAny<Action>())).Returns((Action action) => { action(); return true; });
            var services = new Mock<IServiceProvider>();
            services.Setup(s => s.GetService(typeof(IDispatcher))).Returns(dispatcher.Object);
            services.Setup(s => s.GetService(typeof(IAnimationManager))).Returns(manager.Object);
            _context.SetupGet(c => c.Services).Returns(services.Object);
        }

        public void Attach(View view)
        {
            var handler = new Mock<IViewHandler>();
            handler.SetupGet(h => h.MauiContext).Returns(_context.Object);
            view.Handler = handler.Object;
            if (view is Layout layout)
            {
                foreach (var child in layout.Children.OfType<View>())
                {
                    Attach(child);
                }
            }
        }

        /// <summary>Completes every pending animation at its final value.</summary>
        public void TickAll() => Tick(10_000);

        public void Tick(double milliseconds)
        {
            foreach (var animation in _pending.ToArray())
            {
                animation.Tick(milliseconds);
            }
            _pending.RemoveAll(a => a.HasFinished);
        }
    }

    private sealed class AppResources : IDisposable
    {
        private readonly Application? _previous;

        public AppResources()
        {
            _previous = Application.Current;
            Application.Current = new Application
            {
                Resources = new ResourceDictionary
                {
                    ["Primary"] = Colors.Blue,
                    ["PrimaryDark"] = Colors.DarkBlue
                }
            };
        }

        public void Dispose() => Application.Current = _previous;
    }

    private sealed class FakeBottomBar : Grid, IReaderBottomBarSurface
    {
        private EventHandler? _perushimToggleRequested;
        private EventHandler? _textModeRequested;
        private EventHandler? _readingRequested;
        private EventHandler? _articlesRequested;
        private EventHandler? _fullScreenRequested;

        // Explicit accessors keep the fake to the contract's shape — Codacy's
        // cross-file view cannot see the coordinator subscribing through the
        // interface and flags plainly-declared events as unused.
        event EventHandler? IReaderBottomBarSurface.PerushimToggleRequested
        {
            add => _perushimToggleRequested += value;
            remove => _perushimToggleRequested -= value;
        }

        event EventHandler? IReaderBottomBarSurface.TextModeRequested
        {
            add => _textModeRequested += value;
            remove => _textModeRequested -= value;
        }

        event EventHandler? IReaderBottomBarSurface.ReadingRequested
        {
            add => _readingRequested += value;
            remove => _readingRequested -= value;
        }

        event EventHandler? IReaderBottomBarSurface.ArticlesRequested
        {
            add => _articlesRequested += value;
            remove => _articlesRequested -= value;
        }

        event EventHandler? IReaderBottomBarSurface.FullScreenRequested
        {
            add => _fullScreenRequested += value;
            remove => _fullScreenRequested -= value;
        }

        private bool _isPerushimOpen;
        private bool _isArticlesActive;

        public bool IsPerushimOpen { get => _isPerushimOpen; set => _isPerushimOpen = value; }
        public bool IsArticlesActive { get => _isArticlesActive; set => _isArticlesActive = value; }
        public int PerushimFocusRequests { get; private set; }

        public void FocusPerushimToggle() => PerushimFocusRequests++;

        public void RaisePerushimToggle() => _perushimToggleRequested?.Invoke(this, EventArgs.Empty);
        public void RaiseTextMode() => _textModeRequested?.Invoke(this, EventArgs.Empty);
        public void RaiseReading() => _readingRequested?.Invoke(this, EventArgs.Empty);
        public void RaiseArticles() => _articlesRequested?.Invoke(this, EventArgs.Empty);
        public void RaiseFullScreen() => _fullScreenRequested?.Invoke(this, EventArgs.Empty);
    }

    private sealed class FakePerushimSheet : IReaderPerushimSheetSurface
    {
        private EventHandler<bool>? _isOpenChanged;

        event EventHandler<bool>? IReaderPerushimSheetSurface.IsOpenChanged
        {
            add => _isOpenChanged += value;
            remove => _isOpenChanged -= value;
        }

        public List<(double Host, double Max, double Width, double DockedWidth)> Toggles { get; } = new();
        public List<(double Host, double Max, double Width, double DockedWidth)> Sizes { get; } = new();
        public int CloseImmediateCount { get; private set; }
        public bool IsOpen { get; private set; }
        public bool ContainsKeyboardFocus { get; set; }

        public Task ToggleAsync(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth)
        {
            Toggles.Add((hostHeight, maxExpandedHeight, hostWidth, dockedWidth));
            RaiseOpenChanged(!IsOpen);
            return Task.CompletedTask;
        }

        public void Resize(double hostHeight, double maxExpandedHeight, double hostWidth, double dockedWidth) =>
            Sizes.Add((hostHeight, maxExpandedHeight, hostWidth, dockedWidth));

        public void CloseImmediate()
        {
            CloseImmediateCount++;
            if (IsOpen)
            {
                RaiseOpenChanged(false);
            }
        }

        /// <summary>Flips the recorded state and publishes it like the real sheet.</summary>
        public void RaiseOpenChanged(bool isOpen)
        {
            IsOpen = isOpen;
            _isOpenChanged?.Invoke(this, isOpen);
        }
    }

    private sealed class FakeArticlesView : Grid, IReaderArticlesSurface
    {
        private EventHandler<Article>? _articleSelected;

        public FakeArticlesView() => IsVisible = false;

        public IItemsLayout ItemsLayout { get; set; } = new GridItemsLayout(2, ItemsLayoutOrientation.Vertical);

        public int ColumnCount => ((GridItemsLayout)ItemsLayout).Span;

        event EventHandler<Article>? IReaderArticlesSurface.ArticleSelected
        {
            add => _articleSelected += value;
            remove => _articleSelected -= value;
        }

        public void RaiseSelected(Article article) => _articleSelected?.Invoke(this, article);
    }

    private sealed class FakeMenuPanel : IReaderMenuSurface
    {
        // A backing field keeps Codacy's cross-file view honest — the
        // coordinator assigns through the interface, which S3459 misses.
        private bool _isArticlesMode;
        public bool IsArticlesMode { get => _isArticlesMode; set => _isArticlesMode = value; }
    }

    /// <summary>
    /// The rig every reader page constructs in its SetupReaderChrome: the same
    /// surface wiring, with fake bar/sheet/articles and real fan controls.
    /// </summary>
    private sealed class Rig
    {
        public readonly FakeBottomBar BottomBar = new();
        public readonly FakePerushimSheet Sheet = new();
        public readonly FakeArticlesView Articles = new();
        public readonly FakeMenuPanel Menu = new();
        public bool IncludeMenuPanel { get; init; } = true;
        public readonly ReaderFanMenu Fan = new();
        public readonly ReaderFanMenuSatellite Prev = new();
        public readonly ReaderFanMenuSatellite Next = new();
        public readonly ReaderExitFullscreenButton ExitButton = new();
        public readonly Grid Content = new();
        public readonly ProgressBar Progress = new();
        public readonly Grid Toolbar = new();
        public readonly Grid Host = new();
        public readonly Grid ContentArea = new();
        public readonly TestContext Context = new();

        public readonly object Unit = new();
        public int CurrentId = 3;
        public bool CanPrev = true;
        public bool CanNext = true;
        public Func<int, bool> IsSelectable = id => id > 0;

        public readonly List<int> Navigations = new();
        public readonly List<int?> Selections = new();
        public readonly List<bool> FullscreenChanges = new();
        public int ReloadCount;

        public Rig()
        {
            Fan.Satellites.Add(Prev);
            Fan.Satellites.Add(Next);
            Context.Attach(Fan);
            // The chevron geometry reads the laid-out heights the page measured.
            Host.Arrange(new Rect(0, 0, 400, 800));
            ContentArea.Arrange(new Rect(0, 0, 400, 700));
            Toolbar.Arrange(new Rect(0, 0, 400, 56));
        }

        public ReaderChrome CreateChrome(bool withFullscreenHandler = true, Func<bool>? scrollReadingToStart = null,
            bool includeProgressIndicator = true, Func<Task>? openNavigation = null,
            Action<bool>? articlesVisibilityChanged = null, Func<Task>? reloadArticles = null,
            VisualElement? previewReadingSurface = null)
        {
            return new ReaderChrome(
                new ReaderChromeSurfaces
                {
                    BottomBar = BottomBar,
                    PerushimSheet = Sheet,
                    FanMenu = Fan,
                    PreviousSatellite = Prev,
                    NextSatellite = Next,
                    ExitFullscreenButton = ExitButton,
                    ArticlesView = Articles,
                    ReaderContent = Content,
                    PreviewReadingSurface = previewReadingSurface,
                    MenuPanel = IncludeMenuPanel ? Menu : null,
                    ReadingProgressIndicator = includeProgressIndicator ? Progress : null,
                    Toolbar = Toolbar,
                    Host = Host,
                    ContentArea = ContentArea,
                },
                new ReaderChromeActions
                {
                    ReloadArticlesAsync = () => { ReloadCount++; return reloadArticles?.Invoke() ?? Task.CompletedTask; },
                    CurrentUnit = () => Unit,
                    ScrollReadingToStart = scrollReadingToStart,
                    OpenNavigationAsync = openNavigation,
                    SelectArticle = id => Selections.Add(id),
                    CanGoPrevious = () => CanPrev,
                    CanGoNext = () => CanNext,
                    IsSelectableUnit = id => IsSelectable(id),
                    CurrentUnitId = () => CurrentId,
                    NavigateToUnitAsync = id => { Navigations.Add(id); return Task.CompletedTask; },
                    FullscreenStateChanged = withFullscreenHandler
                        ? isFullScreen => FullscreenChanges.Add(isFullScreen)
                        : null,
                    ArticlesVisibilityChanged = articlesVisibilityChanged,
                });
        }

        public async Task OpenFanAsync()
        {
            var openTask = Fan.OpenAsync();
            Context.TickAll();
            await openTask;
        }
    }

    /// <summary>Restores the coordinator's static test seams after each test.</summary>
    private sealed class Seams : IDisposable
    {
        private readonly Func<int, Task> _openArticle = ReaderChrome.OpenArticle;
        private readonly Func<VisualElement, object?, bool> _scrollToStart = ReaderChrome.ScrollToStart;

        public void Dispose()
        {
            ReaderChrome.OpenArticle = _openArticle;
            ReaderChrome.ScrollToStart = _scrollToStart;
        }
    }

    private static void SendTapped(VisualElement owner, TapGestureRecognizer gesture) =>
        typeof(TapGestureRecognizer)
            .GetMethod("SendTapped", BindingFlags.Instance | BindingFlags.Public)!
            .Invoke(gesture, [owner, null]);

    private static void TapExit(ReaderExitFullscreenButton button) =>
        SendTapped(button, button.GestureRecognizers.OfType<TapGestureRecognizer>().Single());

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public async Task FanOpening_RefreshesSatelliteEnabledState_FromActions(bool canPrev, bool canNext)
    {
        using var resources = new AppResources();
        var rig = new Rig { CanPrev = canPrev, CanNext = canNext };
        _ = rig.CreateChrome();

        await rig.OpenFanAsync();

        rig.Prev.IsEnabled.Should().Be(canPrev);
        rig.Next.IsEnabled.Should().Be(canNext);
        rig.Prev.Opacity.Should().BeApproximately(canPrev ? 1.0 : 0.4, 0.001);
        rig.Next.Opacity.Should().BeApproximately(canNext ? 1.0 : 0.4, 0.001);
    }

    [Fact]
    public void RefreshPrevNext_ClosedFan_IsNoOp()
    {
        using var _ = new AppResources();
        var rig = new Rig { CanPrev = false };
        var chrome = rig.CreateChrome();

        chrome.RefreshPrevNext();

        rig.Prev.IsEnabled.Should().BeTrue("a closed fan keeps its satellites untouched until Opening re-reads them");
    }

    [Fact]
    public async Task RefreshPrevNext_OpenFan_UpdatesSatellitesAfterUnitChange()
    {
        using var _ = new AppResources();
        var rig = new Rig { CanPrev = false, CanNext = true };
        var chrome = rig.CreateChrome();
        await rig.OpenFanAsync();
        rig.Prev.IsEnabled.Should().BeFalse();

        rig.CanPrev = true;
        rig.CanNext = false;
        chrome.RefreshPrevNext();

        rig.Prev.IsEnabled.Should().BeTrue();
        rig.Next.IsEnabled.Should().BeFalse();
    }

    [Fact]
    public void PerushimToggle_TogglesSheet_WithHeightCappedBelowToolbar()
    {
        var rig = new Rig();
        // The content starts under the toolbar and ends at the safe-area edge.
        rig.Toolbar.Arrange(new Rect(0, 24, 400, 72));
        rig.ContentArea.Arrange(new Rect(0, 24, 400, 744));
        _ = rig.CreateChrome();

        rig.BottomBar.RaisePerushimToggle();

        rig.Sheet.Toggles.Should().ContainSingle()
            .Which.Should().Be((800d, 768d - 96d - 8d, 400d, 0d),
                "the actual space between the toolbar and the content's bottom limits expansion");
        rig.BottomBar.IsPerushimOpen.Should().BeTrue("the sheet's IsOpenChanged mirrors onto the chevron");
    }

    [Fact]
    public void PerushimClose_ReturnsFocusToTheVisibleEntryPoint()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaisePerushimToggle();
        rig.BottomBar.PerushimFocusRequests.Should().Be(0, "opening the sheet leaves focus in its content");
        rig.Sheet.ContainsKeyboardFocus = true;

        rig.Sheet.RaiseOpenChanged(false);

        rig.BottomBar.PerushimFocusRequests.Should().Be(1,
            "a close button inside the disappearing sheet must not leave keyboard focus on hidden chrome");
    }

    [Fact]
    public void PerushimClose_WhenFocusIsAlreadyOutside_DoesNotStealItBack()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaisePerushimToggle();

        rig.Sheet.RaiseOpenChanged(false);

        rig.BottomBar.PerushimFocusRequests.Should().Be(0,
            "a pointer dismissal or a close caused by another focused action must not override that action's focus");
    }

    [Fact]
    public void PerushimToggle_WhenToolbarHidden_CapsAtContentOnly()
    {
        var rig = new Rig();
        rig.Toolbar.IsVisible = false;
        _ = rig.CreateChrome();

        rig.BottomBar.RaisePerushimToggle();

        rig.Sheet.Toggles.Should().ContainSingle()
            .Which.Should().Be((800d, 700d - 8d, 400d, 0d));
    }

    [Fact]
    public void PerushimResize_UsesCurrentLayoutWhileOpen()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaisePerushimToggle();

        // The keyboard can shrink only the row before the host frame changes.
        rig.ContentArea.Arrange(new Rect(0, 0, 400, 420));
        rig.Sheet.Sizes.Last().Should().Be((800d, 356d, 400d, 0d));
        rig.Host.Arrange(new Rect(0, 0, 400, 500));
        rig.Toolbar.Arrange(new Rect(0, 0, 400, 72));
        rig.Sheet.Sizes.Last().Should().Be((500d, 340d, 400d, 0d));

        rig.ContentArea.Arrange(new Rect(0, 0, 400, 70));
        rig.Sheet.Sizes.Last().Should().Be((500d, 0d, 400d, 0d));

        rig.BottomBar.RaisePerushimToggle();
        var updates = rig.Sheet.Sizes.Count;
        rig.ContentArea.Arrange(new Rect(0, 0, 400, 500));
        rig.Sheet.Sizes.Should().HaveCount(updates);
    }

    [Fact]
    public void FullScreen_ResizesOpenDockWithoutWaitingForAnotherLayout()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 1200, 700));
            var chrome = rig.CreateChrome();
            rig.BottomBar.RaisePerushimToggle();
            var dockedWidth = DesktopSpreadPlan.ForWidth(1200).CompanionWidth;

            chrome.ToggleFullScreen();
            rig.Sheet.Sizes.Should().ContainSingle().Which.Should().Be((800d, 692d, 1200d, dockedWidth));

            chrome.ExitFullScreen();
            rig.Sheet.Sizes.Last().Should().Be((800d, 636d, 1200d, dockedWidth));
            rig.Sheet.IsOpen.Should().BeTrue();
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ExitFullScreen_MovesFocusOnlyWhenTheExitButtonHadFocus(bool exitFocused)
    {
        var rig = new Rig();
        var bottomBarFocus = TrackFocus(rig.BottomBar);
        var chrome = rig.CreateChrome();
        chrome.ToggleFullScreen();
        rig.ExitButton.SetValue(VisualElement.IsFocusedPropertyKey, exitFocused);

        chrome.ExitFullScreen();

        bottomBarFocus.Verify(handler => handler.Invoke(nameof(IView.Focus), It.IsAny<object?>()),
            exitFocused ? Times.Once() : Times.Never());
    }

    private static Mock<IViewHandler> TrackFocus(VisualElement view)
    {
        var handler = new Mock<IViewHandler>();
        handler.Setup(h => h.Invoke(nameof(IView.Focus), It.IsAny<object?>()))
            .Callback((string _, object? args) =>
            {
                view.IsVisible.Should().BeTrue("hidden reader surfaces cannot receive keyboard focus");
                ((FocusRequest)args!).TrySetResult(true);
            });
        view.Handler = handler.Object;
        return handler;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void FontScaleChange_CollapsesAndRestoresTheOpenCompanion(bool articles)
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        var rig = new Rig();
        rig.ContentArea.Arrange(new Rect(0, 0, 1200, 700));
        var notifications = new List<bool>();
        var chrome = rig.CreateChrome(articlesVisibilityChanged: notifications.Add);
        try
        {
            SendViewportEvent(rig.ContentArea, "SendLoaded");
            if (articles) { rig.BottomBar.RaiseArticles(); }
            else { rig.BottomBar.RaisePerushimToggle(); }
            var spreadMargin = rig.Content.Margin;
            spreadMargin.Right.Should().BeGreaterThan(0);

            PreferencesService.Instance.FontFactor = 1.25;

            chrome.IsShowingArticles.Should().Be(articles);
            rig.Articles.IsVisible.Should().Be(articles);
            rig.Content.IsVisible.Should().Be(!articles);
            rig.Content.Margin.Should().Be(new Thickness());
            rig.Sheet.IsOpen.Should().Be(!articles);
            if (!articles) { rig.Sheet.Sizes.Last().DockedWidth.Should().Be(0); }

            PreferencesService.Instance.FontFactor = 1.0;
            rig.Content.IsVisible.Should().BeTrue();
            rig.Content.Margin.Should().Be(spreadMargin);
            chrome.IsShowingArticles.Should().Be(articles);
            rig.Sheet.IsOpen.Should().Be(!articles);
            if (articles)
            {
                rig.ReloadCount.Should().Be(1);
                notifications.Should().Equal(true);
            }
            else
            {
                rig.Sheet.Sizes.Last().DockedWidth.Should().Be(DesktopSpreadPlan.ForWidth(1200).CompanionWidth);
            }

            SendViewportEvent(rig.ContentArea, "SendUnloaded");
            PreferencesService.Instance.FontFactor = 1.25;
            rig.Content.Margin.Should().Be(spreadMargin, "an unloaded reader does not observe preferences");
            SendViewportEvent(rig.ContentArea, "SendLoaded");
            rig.Content.Margin.Should().Be(new Thickness(), "a reloaded reader applies the current preference");
        }
        finally
        {
            SendViewportEvent(rig.ContentArea, "SendUnloaded");
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void SystemTextScale_CollapsesArticlesSpreadOnNextLayout()
    {
        var previousSpread = ReaderChrome.TestWideCompanionSpread;
        var previousScale = ReaderChrome.TestSystemTextScale;
        var systemScale = 1.0;
        ReaderChrome.TestWideCompanionSpread = true;
        ReaderChrome.TestSystemTextScale = () => systemScale;
        try
        {
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 1200, 700));
            var chrome = rig.CreateChrome();
            PreferencesService.Instance.FontFactor.Should().Be(1.0);
            rig.BottomBar.RaiseArticles();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Content.Margin.Right.Should().BeGreaterThan(0);

            systemScale = 1.25;
            rig.ContentArea.Arrange(new Rect(0, 0, 1200, 701));

            chrome.IsShowingArticles.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.IsVisible.Should().BeFalse();
            rig.Content.Margin.Should().Be(new Thickness());
        }
        finally
        {
            ReaderChrome.TestSystemTextScale = previousScale;
            ReaderChrome.TestWideCompanionSpread = previousSpread;
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void SystemTextScaleChange_CollapsesAndRestoresTheOpenCompanionWithoutResize(bool articles)
    {
        var previousSpread = ReaderChrome.TestWideCompanionSpread;
        var previousScale = ReaderChrome.TestSystemTextScale;
        var systemScale = 1.0;
        ReaderChrome.TestWideCompanionSpread = true;
        ReaderChrome.TestSystemTextScale = () => systemScale;
        var rig = new Rig();
        try
        {
            rig.ContentArea.Arrange(new Rect(0, 0, 1320, 700));
            var chrome = rig.CreateChrome();
            SendViewportEvent(rig.ContentArea, "SendLoaded");
            if (articles) { rig.BottomBar.RaiseArticles(); }
            else { rig.BottomBar.RaisePerushimToggle(); }
            var spreadMargin = rig.Content.Margin;
            spreadMargin.Right.Should().BeGreaterThan(0);

            var articlesFocus = TrackFocus(rig.Articles);
            rig.Content.SetValue(VisualElement.IsFocusedPropertyKey, articles);
            systemScale = 1.25;
            ReaderChrome.RaiseTestSystemTextScaleChanged();

            articlesFocus.Verify(handler => handler.Invoke(nameof(IView.Focus), It.IsAny<object?>()),
                articles ? Times.Once() : Times.Never());
            rig.Content.Margin.Should().Be(new Thickness());
            chrome.IsShowingArticles.Should().Be(articles);
            rig.Articles.IsVisible.Should().Be(articles);
            rig.Content.IsVisible.Should().Be(!articles);
            rig.Sheet.IsOpen.Should().Be(!articles);
            if (!articles) { rig.Sheet.Sizes.Last().DockedWidth.Should().Be(0); }

            systemScale = 1.0;
            ReaderChrome.RaiseTestSystemTextScaleChanged();

            rig.Content.IsVisible.Should().BeTrue();
            rig.Content.Margin.Should().Be(spreadMargin);
            if (!articles)
            {
                rig.Sheet.Sizes.Last().DockedWidth.Should().Be(DesktopSpreadPlan.ForWidth(1320).CompanionWidth);
            }

            SendViewportEvent(rig.ContentArea, "SendUnloaded");
            systemScale = 1.25;
            ReaderChrome.RaiseTestSystemTextScaleChanged();
            rig.Content.Margin.Should().Be(spreadMargin);
            SendViewportEvent(rig.ContentArea, "SendLoaded");
            rig.Content.Margin.Should().Be(new Thickness());
        }
        finally
        {
            SendViewportEvent(rig.ContentArea, "SendUnloaded");
            ReaderChrome.TestSystemTextScale = previousScale;
            ReaderChrome.TestWideCompanionSpread = previousSpread;
        }
    }

    [Theory]
    [InlineData(0.8, 1.25, true)]
    [InlineData(0, 1.25, false)]
    [InlineData(1.25, double.NaN, false)]
    public void SpreadPlan_CombinesPositiveFiniteTextScales(double appScale, double systemScale, bool spreadActive)
    {
        var previousSpread = ReaderChrome.TestWideCompanionSpread;
        var previousScale = ReaderChrome.TestSystemTextScale;
        ReaderChrome.TestWideCompanionSpread = true;
        ReaderChrome.TestSystemTextScale = () => systemScale;
        try
        {
            PreferencesService.Instance.FontFactor = appScale;
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 1200, 700));
            var chrome = rig.CreateChrome();

            rig.BottomBar.RaiseArticles();

            chrome.IsShowingArticles.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.IsVisible.Should().Be(spreadActive);
            (rig.Content.Margin.Right > 0).Should().Be(spreadActive);
        }
        finally
        {
            ReaderChrome.TestSystemTextScale = previousScale;
            ReaderChrome.TestWideCompanionSpread = previousSpread;
        }
    }

    [Fact]
    public void PerushimToggle_OnWideWindows_DocksThePaneBesideScripture()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.Host.Arrange(new Rect(0, 0, 1600, 800));
            rig.ContentArea.Arrange(new Rect(0, 56, 1600, 744));
            rig.Toolbar.Arrange(new Rect(0, 0, 1600, 56));
            _ = rig.CreateChrome();

            rig.BottomBar.RaisePerushimToggle();

            var plan = DesktopSpreadPlan.ForWidth(1600);
            plan.IsActive.Should().BeTrue();
            rig.Sheet.Toggles.Should().ContainSingle()
                .Which.Should().Be((800d, 736d, 1600d, plan.CompanionWidth),
                    "a wide Windows reader hands the sheet the companion lane instead of bottom-sheet geometry");
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap,
                "WinUI mirrors the logical right inset into the physical scripture lane");
            rig.Progress.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap);
            rig.BottomBar.Margin.Should().Be(rig.Content.Margin,
                "the outer dock lane matches scripture; the inner capsule owns the width cap");
            FanContainerOf(rig.Fan).Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap);
            rig.Articles.Margin.Should().Be(new Thickness(),
                "the perushim dock does not realize or move the inactive articles surface");

            rig.Sheet.RaiseOpenChanged(false);

            rig.Content.Margin.Should().Be(new Thickness());
            rig.Progress.Margin.Should().Be(new Thickness());
            rig.BottomBar.Margin.Should().Be(new Thickness());
            FanContainerOf(rig.Fan).Margin.Should().Be(new Thickness());
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void PerushimDock_RecapturesTheReaderBaselineAfterSpreadCollapse()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.Host.Arrange(new Rect(0, 0, 1600, 800));
            rig.ContentArea.Arrange(new Rect(0, 56, 1600, 744));
            rig.Toolbar.Arrange(new Rect(0, 0, 1600, 56));
            _ = rig.CreateChrome();
            rig.BottomBar.RaisePerushimToggle();
            rig.Sheet.RaiseOpenChanged(false);
            rig.Content.Margin.Should().Be(new Thickness());
            var updatedBaseline = new Thickness(12, 0, 30, 0);
            rig.Content.Margin = updatedBaseline;

            rig.BottomBar.RaisePerushimToggle();

            var plan = DesktopSpreadPlan.ForWidth(1600);
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap + updatedBaseline.Right,
                "a margin earned while the spread was inactive becomes the next spread's baseline rather than being overwritten by the first snapshot");
            rig.Content.Margin.Left.Should().Be(updatedBaseline.Left);

            rig.Sheet.RaiseOpenChanged(false);

            rig.Content.Margin.Should().Be(updatedBaseline);
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void OpenPerushimDock_NarrowingRestoresTheSheetAndWideningRedocksIt()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.Host.Arrange(new Rect(0, 0, 1600, 800));
            rig.ContentArea.Arrange(new Rect(0, 56, 1600, 744));
            rig.Toolbar.Arrange(new Rect(0, 0, 1600, 56));
            _ = rig.CreateChrome();
            rig.BottomBar.RaisePerushimToggle();
            rig.Content.Margin.Right.Should().BeGreaterThan(0);

            rig.ContentArea.Arrange(new Rect(0, 56, 1000, 744));

            rig.Content.Margin.Should().Be(new Thickness(),
                "below the spread breakpoint the selector returns to the ordinary bottom-sheet layout");
            rig.BottomBar.Margin.Should().Be(new Thickness());
            rig.Sheet.Sizes.Last().Width.Should().Be(1000);
            rig.Sheet.Sizes.Last().DockedWidth.Should().Be(0);

            rig.ContentArea.Arrange(new Rect(0, 56, 1400, 744));

            var plan = DesktopSpreadPlan.ForWidth(1400);
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap,
                "widening recalculates the docked lane in place without reloading reader state");
            rig.Sheet.Sizes.Last().Width.Should().Be(1400);
            rig.Sheet.Sizes.Last().DockedWidth.Should().Be(plan.CompanionWidth);
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void SheetOpenChanged_FromPan_MirrorsChevronState()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();

        rig.Sheet.RaiseOpenChanged(true);
        rig.BottomBar.IsPerushimOpen.Should().BeTrue();

        rig.Sheet.RaiseOpenChanged(false);
        rig.BottomBar.IsPerushimOpen.Should().BeFalse();
    }

    [Fact]
    public void ArticlesButton_ShowsArticles_ClosesSheet_AndMarksBarActive()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome();
        rig.Sheet.RaiseOpenChanged(true);

        rig.BottomBar.RaiseArticles();

        rig.Sheet.CloseImmediateCount.Should().Be(1);
        rig.Sheet.IsOpen.Should().BeFalse("entering articles collapses the sheet without animation");
        chrome.IsShowingArticles.Should().BeTrue();
        rig.ReloadCount.Should().Be(1);
        rig.Content.IsVisible.Should().BeFalse();
        rig.Articles.IsVisible.Should().BeTrue();
        rig.BottomBar.IsArticlesActive.Should().BeTrue();
        rig.BottomBar.PerushimFocusRequests.Should().Be(0,
            "the articles action keeps keyboard focus when its own transition closes the sheet");
    }

    [Fact]
    public void ArticlesButton_SecondTap_IsNoOp()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome();
        rig.BottomBar.RaiseArticles();
        rig.Articles.IsVisible.Should().BeTrue();

        rig.BottomBar.RaiseArticles();

        rig.ReloadCount.Should().Be(1, "an already-open articles view ignores repeat taps");
        chrome.IsShowingArticles.Should().BeTrue();
    }

    [Fact]
    public void ArticlesButton_WhenReloadThrows_StaysOnTheReaderAndCanRetry()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome(reloadArticles: () => rig.ReloadCount == 1
            ? throw new InvalidOperationException("service down")
            : Task.CompletedTask);

        FluentActions.Invoking(() => rig.BottomBar.RaiseArticles()).Should().NotThrow(
            "a failing articles load degrades to a log line, never a reader crash");
        chrome.IsShowingArticles.Should().BeFalse();
        rig.Progress.IsVisible.Should().BeTrue(
            "a failed articles load never swapped the surfaces — the reading view and its indicator stay up");
        rig.BottomBar.IsArticlesActive.Should().BeFalse();

        rig.BottomBar.RaiseArticles();

        chrome.IsShowingArticles.Should().BeTrue();
        rig.BottomBar.IsArticlesActive.Should().BeTrue();
    }

    [Fact]
    public void TextButton_FromArticles_ReturnsToReadingView()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome();
        rig.BottomBar.RaiseArticles();
        rig.Articles.IsVisible.Should().BeTrue();

        rig.BottomBar.RaiseTextMode();

        chrome.IsShowingArticles.Should().BeFalse();
        rig.Selections.Should().ContainSingle().Which.Should().BeNull(
            "leaving articles clears the selected-article highlight");
        rig.Articles.IsVisible.Should().BeFalse();
        rig.Content.IsVisible.Should().BeTrue();
        rig.BottomBar.IsArticlesActive.Should().BeFalse();
    }

    [Fact]
    public void ArticlesButton_OnWideWindows_KeepsReaderBesideCompanionPane()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 1600, 700));
            var chrome = rig.CreateChrome();

            rig.BottomBar.RaiseArticles();

            var plan = DesktopSpreadPlan.ForWidth(1600);
            plan.IsActive.Should().BeTrue();
            chrome.IsShowingArticles.Should().BeTrue();
            chrome.IsReaderModeTransitioning.Should().BeFalse("the spread never un-realizes the reader for a single-pane slide");
            rig.Content.IsVisible.Should().BeTrue("scripture stays on the right beside the articles");
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Progress.IsVisible.Should().BeTrue("the visible reader keeps its reading-position hairline");
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap,
                "WinUI mirrors the RTL layout, so the logical right inset leaves the physical left lane to articles");
            rig.Progress.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap);
            rig.BottomBar.Margin.Should().Be(rig.Content.Margin,
                "the inner capsule centers inside the inset dock lane");
            FanContainerOf(rig.Fan).Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap,
                "the legacy navigation fan centers in the same scripture lane instead of overlapping the dock buttons");
            rig.Articles.Margin.Left.Should().Be(1600 - plan.CompanionWidth);
            rig.Articles.ColumnCount.Should().Be(1, "the companion lane is a comfortable single column");

            rig.ContentArea.Arrange(new Rect(0, 0, 1400, 700));
            var resizedPlan = DesktopSpreadPlan.ForWidth(1400);

            rig.Content.Margin.Right.Should().Be(resizedPlan.CompanionWidth + resizedPlan.Gap,
                "a size change recalculates the spread in place without leaving articles mode");
            rig.BottomBar.Margin.Should().Be(rig.Content.Margin,
                "the dock lane is recalculated with the scripture lane on resize");
            rig.Articles.Margin.Left.Should().Be(1400 - resizedPlan.CompanionWidth);
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void WideSpread_WithoutProgressOrGridLayout_LeavesOptionalShapesUntouched()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.Articles.ItemsLayout = LinearItemsLayout.Vertical;
            rig.ContentArea.Arrange(new Rect(0, 0, 1600, 700));
            var chrome = rig.CreateChrome(includeProgressIndicator: false);

            rig.BottomBar.RaiseArticles();

            var plan = DesktopSpreadPlan.ForWidth(1600);
            chrome.IsShowingArticles.Should().BeTrue();
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap);
            rig.BottomBar.Margin.Right.Should().BeGreaterThan(0,
                "a reader without the optional progress surface still shifts the dock beneath scripture");
            rig.Articles.ItemsLayout.Should().BeSameAs(LinearItemsLayout.Vertical,
                "a non-grid articles layout has no column count for the spread to narrow");
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void PerushimToggle_FromWideArticlesSpread_ReturnsToReadingBeforeDocking()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.Host.Arrange(new Rect(0, 0, 1600, 800));
            rig.ContentArea.Arrange(new Rect(0, 56, 1600, 744));
            rig.Toolbar.Arrange(new Rect(0, 0, 1600, 56));
            var chrome = rig.CreateChrome();
            rig.BottomBar.RaiseArticles();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.IsVisible.Should().BeTrue();

            rig.BottomBar.RaisePerushimToggle();

            var plan = DesktopSpreadPlan.ForWidth(1600);
            chrome.IsShowingArticles.Should().BeFalse("the companion lane is mutually exclusive instead of stacking the sheet over articles");
            rig.Articles.IsVisible.Should().BeFalse();
            rig.Content.IsVisible.Should().BeTrue();
            rig.Sheet.Toggles.Should().ContainSingle()
                .Which.Should().Be((800d, 736d, 1600d, plan.CompanionWidth));
            rig.Content.Margin.Right.Should().Be(plan.CompanionWidth + plan.Gap,
                "after leaving articles the perushim dock owns the one wide companion lane");
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    [Fact]
    public void WideSpread_NarrowingCollapsesToSinglePaneAndWideningRestoresIt()
    {
        var previous = ReaderChrome.TestWideCompanionSpread;
        ReaderChrome.TestWideCompanionSpread = true;
        try
        {
            var rig = new Rig();
            rig.ContentArea.Arrange(new Rect(0, 0, 1600, 700));
            var chrome = rig.CreateChrome();
            rig.BottomBar.RaiseArticles();
            rig.Content.Margin.Right.Should().BeGreaterThan(0);

            rig.ContentArea.Arrange(new Rect(0, 0, 1000, 700));

            chrome.IsShowingArticles.Should().BeTrue();
            rig.Content.IsVisible.Should().BeFalse("a narrow window keeps the existing single-pane articles mode");
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.Margin.Should().Be(new Thickness());
            rig.Articles.Margin.Should().Be(new Thickness());
            rig.Articles.ColumnCount.Should().Be(2);
            rig.Progress.IsVisible.Should().BeFalse();
            rig.BottomBar.Margin.Should().Be(new Thickness());
            FanContainerOf(rig.Fan).Margin.Should().Be(new Thickness());

            rig.ContentArea.Arrange(new Rect(0, 0, 1600, 700));

            rig.Content.IsVisible.Should().BeTrue();
            rig.Articles.IsVisible.Should().BeTrue();
            rig.Content.Margin.Right.Should().BeGreaterThan(0);
            rig.Articles.ColumnCount.Should().Be(1);
            rig.BottomBar.Margin.Should().Be(rig.Content.Margin,
                "widening restores the dock lane beneath scripture");
            rig.ReloadCount.Should().Be(1, "crossing the spread breakpoint reuses the loaded reader and article surfaces");

            rig.BottomBar.RaiseTextMode();

            chrome.IsShowingArticles.Should().BeFalse();
            rig.Articles.IsVisible.Should().BeFalse();
            rig.Content.Margin.Should().Be(new Thickness());
            rig.Articles.Margin.Should().Be(new Thickness());
            rig.BottomBar.Margin.Should().Be(new Thickness());
            FanContainerOf(rig.Fan).Margin.Should().Be(new Thickness());
            rig.Articles.ColumnCount.Should().Be(2);
        }
        finally
        {
            ReaderChrome.TestWideCompanionSpread = previous;
        }
    }

    // — ⋮ menu content mode (issue #3401) ———————————————————————————————————

    [Fact]
    public void ArticlesButton_ShowsArticles_PutsTheMenuInArticlesMode()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.Menu.IsArticlesMode.Should().BeFalse("the menu starts on scripture actions");

        rig.BottomBar.RaiseArticles();

        rig.Menu.IsArticlesMode.Should().BeTrue(
            "in articles mode the menu shows only הסתר שם השם — the scripture reading modes do not apply (#3401)");
    }

    [Fact]
    public void TextButton_FromArticles_RestoresTheScriptureMenu()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaiseArticles();
        rig.Menu.IsArticlesMode.Should().BeTrue();

        rig.BottomBar.RaiseTextMode();

        rig.Menu.IsArticlesMode.Should().BeFalse(
            "returning to the perek view restores the full scripture menu — hiding rows never reset the saved modes (#3401)");
    }

    [Fact]
    public void ArticlesButton_WhenReloadThrows_KeepsTheScriptureMenu()
    {
        var rig = new Rig();
        _ = new ReaderChrome(
            new ReaderChromeSurfaces
            {
                BottomBar = rig.BottomBar,
                PerushimSheet = rig.Sheet,
                FanMenu = rig.Fan,
                PreviousSatellite = rig.Prev,
                NextSatellite = rig.Next,
                ExitFullscreenButton = rig.ExitButton,
                ArticlesView = rig.Articles,
                ReaderContent = rig.Content,
                MenuPanel = rig.Menu,
                ReadingProgressIndicator = rig.Progress,
                Toolbar = rig.Toolbar,
                Host = rig.Host,
                ContentArea = rig.ContentArea,
            },
            new ReaderChromeActions
            {
                ReloadArticlesAsync = () => throw new InvalidOperationException("service down"),
                CurrentUnit = () => rig.Unit,
                SelectArticle = _ => { },
                CanGoPrevious = () => true,
                CanGoNext = () => true,
                IsSelectableUnit = _ => true,
                CurrentUnitId = () => 1,
                NavigateToUnitAsync = _ => Task.CompletedTask,
            });

        FluentActions.Invoking(() => rig.BottomBar.RaiseArticles()).Should().NotThrow();

        rig.Menu.IsArticlesMode.Should().BeFalse(
            "a failed articles load never swapped the surfaces — the menu still serves the visible scripture (#3401)");
    }

    [Fact]
    public void ArticlesButton_WithoutMenuPanel_StillSwapsViews()
    {
        var rig = new Rig { IncludeMenuPanel = false };
        var chrome = rig.CreateChrome();

        rig.BottomBar.RaiseArticles();

        chrome.IsShowingArticles.Should().BeTrue();
        rig.Articles.IsVisible.Should().BeTrue(
            "readers with no ⋮ menu (masora, moed) keep the swap unchanged (#3401)");

        rig.BottomBar.RaiseTextMode();

        chrome.IsShowingArticles.Should().BeFalse();
        rig.Articles.IsVisible.Should().BeFalse(
            "the return to scripture must not trip on the missing menu surface either (#3401)");
    }

    // — Reading-progress placement (issue #3364) ———————————————————————————

    [Fact]
    public void ArticlesButton_ShowsArticles_HidesTheReadingProgressIndicator()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.Progress.IsVisible.Should().BeTrue("the indicator rides the reading view");

        rig.BottomBar.RaiseArticles();

        rig.Content.IsVisible.Should().BeFalse();
        rig.Progress.IsVisible.Should().BeFalse(
            "the perek hairline belongs to the hidden reading content — it must not paint over the articles list (#3364)");
    }

    [Fact]
    public void TextButton_FromArticles_RestoresTheReadingProgressIndicator()
    {
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaiseArticles();
        rig.Progress.IsVisible.Should().BeFalse();

        rig.BottomBar.RaiseTextMode();

        rig.Progress.IsVisible.Should().BeTrue(
            "returning to scripture restores the perek's own reading position (#3364)");
    }

    [Fact]
    public void ArticlesButton_WithoutProgressIndicator_StillSwapsViews()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome(includeProgressIndicator: false);

        rig.BottomBar.RaiseArticles();

        chrome.IsShowingArticles.Should().BeTrue();
        rig.Content.IsVisible.Should().BeFalse();
        rig.Articles.IsVisible.Should().BeTrue(
            "readers with no progress indicator (parasha, masora) keep the swap");
    }

    [Fact]
    public void TextButton_InReadingView_ScrollsCurrentUnitToStart()
    {
        using var seams = new Seams();
        var rig = new Rig();
        _ = rig.CreateChrome();
        VisualElement? scrolledRoot = null;
        object? scrolledUnit = null;
        ReaderChrome.ScrollToStart = (root, unit) => { scrolledRoot = root; scrolledUnit = unit; return true; };

        rig.BottomBar.RaiseTextMode();

        scrolledRoot.Should().BeSameAs(rig.Content);
        scrolledUnit.Should().BeSameAs(rig.Unit);
    }

    [Fact]
    public void FullScreen_HidesBars_ShowsExit_AndNotifies()
    {
        using var resources = new AppResources();
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.ExitButton.IsVisible.Should().BeFalse("the exit button starts hidden");

        rig.BottomBar.RaiseFullScreen();

        rig.Toolbar.IsVisible.Should().BeFalse();
        rig.BottomBar.IsVisible.Should().BeFalse();
        rig.Fan.IsVisible.Should().BeFalse();
        rig.ExitButton.IsVisible.Should().BeTrue();
        rig.ExitButton.TranslationX.Should().Be(0, "entry resets the drag position");
        rig.ExitButton.TranslationY.Should().Be(0);
        rig.FullscreenChanges.Should().Equal(true);
    }

    [Fact]
    public async Task FullScreen_SnapsOpenFanClosedWithoutScrim()
    {
        using var resources = new AppResources();
        var rig = new Rig();
        _ = rig.CreateChrome();
        await rig.OpenFanAsync();
        rig.Fan.IsOpen.Should().BeTrue();

        rig.BottomBar.RaiseFullScreen();

        rig.Fan.IsOpen.Should().BeFalse("fullscreen entry cannot leave a dimming scrim over the reader");
        rig.Fan.Children.OfType<Grid>().Single(g => g.AutomationId == "CircularMenuScrim")
            .IsVisible.Should().BeFalse();
    }

    [Fact]
    public void ExitFullscreen_RestoresBars_AndNotifies()
    {
        using var resources = new AppResources();
        var rig = new Rig();
        _ = rig.CreateChrome();
        rig.BottomBar.RaiseFullScreen();
        rig.FullscreenChanges.Should().Equal(true);

        TapExit(rig.ExitButton);

        rig.ExitButton.IsVisible.Should().BeFalse();
        rig.Toolbar.IsVisible.Should().BeTrue();
        rig.BottomBar.IsVisible.Should().BeTrue();
        rig.Fan.IsVisible.Should().BeTrue();
        rig.FullscreenChanges.Should().Equal(true, false);
    }

    [Theory]
    // Perek ids validate 1-929; parasha and masora unit ids validate > 0 — the
    // division adapters plug their own rule into the same completion routine.
    [MemberData(nameof(DivisionPickers))]
    public async Task PickerSelection_ClosesFan_ThenNavigatesOnlyValidDifferentIds(
        string division, Func<int, bool> isSelectable, int[] invalidIds, int[] validIds)
    {
        using var _ = new AppResources();
        var rig = new Rig { IsSelectable = isSelectable, CurrentId = validIds[0] };
        var chrome = rig.CreateChrome();
        await rig.OpenFanAsync();

        // CompletePickerSelectionAsync awaits the fan's close animations —
        // drive them on the mocked ticker before awaiting the task.
        foreach (var invalidId in invalidIds)
        {
            var pick = chrome.CompletePickerSelectionAsync(invalidId);
            rig.Context.TickAll();
            await pick;
        }
        rig.Navigations.Should().BeEmpty($"{division}: out-of-range picks never navigate");
        rig.Fan.IsOpen.Should().BeFalse("but the fan always closes after a confirmed pick");

        var different = validIds.First(id => id != rig.CurrentId);
        await rig.OpenFanAsync();
        var navigate = chrome.CompletePickerSelectionAsync(different);
        rig.Context.TickAll();
        await navigate;
        rig.Navigations.Should().Equal(different);

        rig.Navigations.Clear();
        await chrome.CompletePickerSelectionAsync(rig.CurrentId);
        rig.Navigations.Should().BeEmpty("re-picking the current unit is a no-op");
    }

    public static IEnumerable<object[]> DivisionPickers => new List<object[]>
    {
        // name, IsSelectableUnit adapter, invalid picks, valid picks
        new object[] { "perek", (Func<int, bool>)(id => id is >= 1 and <= 929), new[] { 0, 930, -1 }, new[] { 1, 929, 450 } },
        new object[] { "parasha", (Func<int, bool>)(id => id > 0), new[] { 0, -5 }, new[] { 7, 42, 10_000 } },
        new object[] { "masora", (Func<int, bool>)(id => id > 0), new[] { 0, -5 }, new[] { 7, 42, 10_000 } },
    };

    [Fact]
    public async Task PickerSelection_WithoutOpenFan_StillNavigates()
    {
        var rig = new Rig();
        var chrome = rig.CreateChrome();
        rig.Fan.IsOpen.Should().BeFalse();

        await chrome.CompletePickerSelectionAsync(9);

        rig.Navigations.Should().Equal(new[] { 9 }, "the picker can be raised from the title too — closing is a guarded no-op");
    }

    [Fact]
    public void ArticleTap_MarksSelection_AndOpensDetail()
    {
        using var seams = new Seams();
        var rig = new Rig();
        _ = rig.CreateChrome();
        var navigated = -1;
        ReaderChrome.OpenArticle = id => { navigated = id; return Task.CompletedTask; };
        var article = new Article { Id = 77, Abstract = "x" };

        rig.Articles.RaiseSelected(article);

        rig.Selections.Should().Equal(77);
        navigated.Should().Be(77);
    }

    [Fact]
    public void ToggleFullScreen_EntersThenExitsRestoringTheChrome()
    {
        using var _ = new AppResources();
        var rig = new Rig();
        var chrome = rig.CreateChrome();

        chrome.ToggleFullScreen();

        rig.Toolbar.IsVisible.Should().BeFalse();
        rig.BottomBar.IsVisible.Should().BeFalse();
        rig.Fan.IsVisible.Should().BeFalse();
        rig.ExitButton.IsVisible.Should().BeTrue();
        rig.FullscreenChanges.Should().Equal(true);

        chrome.ToggleFullScreen();

        rig.ExitButton.IsVisible.Should().BeFalse();
        rig.Toolbar.IsVisible.Should().BeTrue();
        rig.BottomBar.IsVisible.Should().BeTrue();
        rig.Fan.IsVisible.Should().BeTrue();
        rig.FullscreenChanges.Should().Equal(true, false);
    }

    [Fact]
    public void FullScreen_WithoutStateHandler_StillTogglesCleanly()
    {
        using var resources = new AppResources();
        var rig = new Rig();
        _ = rig.CreateChrome(withFullscreenHandler: false);

        rig.BottomBar.RaiseFullScreen();
        rig.ExitButton.IsVisible.Should().BeTrue();
        rig.FullscreenChanges.Should().BeEmpty("no handler was wired");

        TapExit(rig.ExitButton);

        rig.ExitButton.IsVisible.Should().BeFalse();
        rig.Toolbar.IsVisible.Should().BeTrue();
    }

    [Fact]
    public void ArticleTap_NavigationFailure_DoesNotPropagate()
    {
        using var seams = new Seams();
        var rig = new Rig();
        _ = rig.CreateChrome();
        ReaderChrome.OpenArticle = _ => throw new InvalidOperationException("no shell");
        var article = new Article { Id = 5, Abstract = "x" };

        FluentActions.Invoking(() => rig.Articles.RaiseSelected(article)).Should().NotThrow();
        rig.Selections.Should().Equal(new int?[] { 5 }, "the highlight still lands even when navigation fails");
    }

    // — Articles-visibility notifications (#3378) —————————————————————————
    // The readers re-report their analytics surface when the articles view
    // swaps in/out — the coordinator publishes the settled transition.

    [Fact]
    public void ArticlesButton_ShowsArticles_NotifiesVisibilityOnce()
    {
        var changes = new List<bool>();
        var rig = new Rig();
        _ = rig.CreateChrome(articlesVisibilityChanged: changes.Add);

        rig.BottomBar.RaiseArticles();

        changes.Should().Equal(new[] { true },
            "the articles swap settling is the reader's cue to report the scoped list surface");
    }

    [Fact]
    public void TextButton_FromArticles_NotifiesVisibilityBackToReader()
    {
        var changes = new List<bool>();
        var rig = new Rig();
        _ = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
        rig.BottomBar.RaiseArticles();
        rig.BottomBar.RaiseTextMode();

        changes.Should().Equal(new[] { true, false },
            "showing then hiding the articles view publishes both transitions");
    }

    [Fact]
    public void ArticlesButton_SecondTap_DoesNotReNotify()
    {
        var changes = new List<bool>();
        var rig = new Rig();
        _ = rig.CreateChrome(articlesVisibilityChanged: changes.Add);
        rig.BottomBar.RaiseArticles();

        rig.BottomBar.RaiseArticles();

        changes.Should().Equal(new[] { true },
            "an already-open articles view publishes nothing — the surface never changed");
    }

    [Fact]
    public void ArticlesButton_WhenReloadThrows_DoesNotNotify()
    {
        var changes = new List<bool>();
        var rig = new Rig();
        _ = new ReaderChrome(
            new ReaderChromeSurfaces
            {
                BottomBar = rig.BottomBar,
                PerushimSheet = rig.Sheet,
                FanMenu = rig.Fan,
                PreviousSatellite = rig.Prev,
                NextSatellite = rig.Next,
                ExitFullscreenButton = rig.ExitButton,
                ArticlesView = rig.Articles,
                ReaderContent = rig.Content,
                ReadingProgressIndicator = rig.Progress,
                Toolbar = rig.Toolbar,
                Host = rig.Host,
                ContentArea = rig.ContentArea,
            },
            new ReaderChromeActions
            {
                ReloadArticlesAsync = () => throw new InvalidOperationException("service down"),
                CurrentUnit = () => rig.Unit,
                SelectArticle = _ => { },
                CanGoPrevious = () => true,
                CanGoNext = () => true,
                IsSelectableUnit = _ => true,
                CurrentUnitId = () => 1,
                NavigateToUnitAsync = _ => Task.CompletedTask,
                ArticlesVisibilityChanged = changes.Add,
            });

        rig.BottomBar.RaiseArticles();

        changes.Should().BeEmpty(
            "a failed articles load never swapped the surfaces — no phantom list visit reports");
    }

    [Fact]
    public void ReaderChromeFocus_ManagedFallback_IncludesChromeAndDescendants()
    {
        var chrome = new Grid();
        var child = new Button();
        chrome.Children.Add(child);

        ReaderChromeFocus.HasKeyboardFocus(chrome).Should().BeFalse();

        child.SetValue(VisualElement.IsFocusedPropertyKey, true);
        ReaderChromeFocus.HasKeyboardFocus(chrome).Should().BeTrue(
            "focus anywhere inside auto-hidden or disappearing chrome counts as chrome focus");

        child.SetValue(VisualElement.IsFocusedPropertyKey, false);
        chrome.SetValue(VisualElement.IsFocusedPropertyKey, true);
        ReaderChromeFocus.HasKeyboardFocus(chrome).Should().BeTrue(
            "the chrome root itself is also a valid keyboard owner");
    }
}
