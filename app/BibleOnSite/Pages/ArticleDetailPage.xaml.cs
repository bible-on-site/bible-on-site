using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using Microsoft.Maui.Controls.Shapes;

namespace BibleOnSite.Pages;

/// <summary>
/// Page displaying a single article's content.
/// </summary>
[QueryProperty(nameof(ArticleId), "articleId"), QueryProperty(nameof(PerekId), "perekId")]
[QueryProperty(nameof(SearchExcerpt), "searchExcerpt"), QueryProperty(nameof(SearchPhrase), "searchPhrase")]
public partial class ArticleDetailPage : ContentPage, IAnalyticsScreenName
{
    private readonly ArticleDetailViewModel _viewModel;
    private CancellationTokenSource? _articleLoad;
    // Article media stays inert until the user asks for playback: creating a
    // MediaElement handler activates the device audio session, which would
    // interrupt external music merely for opening the article (#2642).
    private readonly List<DeferredMediaElement> _mediaElements = [];
    /// <summary>Rendered text children that own the article's counted words —
    /// media elements between them are not counted children (issue #2607).</summary>
    private readonly List<HtmlView> _countedViews = [];

    public int ArticleId { get; set; }
    public int PerekId { get; set; }

    /// <summary>
    /// Self-reported (#3378): the logical screen resolves only once the
    /// article's metadata loads — a Shell-level event at Navigated time would
    /// ship an id-only name, and a second emit would double-count the visit.
    /// </summary>
    public AnalyticsScreen? AnalyticsScreen => null;

    private readonly AnalyticsVisit<int> _analyticsVisit = new();

    /// <summary>
    /// Search-result excerpt anchoring the jump target — the query string keeps
    /// the destination self-contained instead of carrying a navigation object
    /// (#2078).
    /// </summary>
    public string? SearchExcerpt { get; set; }

    /// <summary>Search phrase to locate inside the anchored excerpt window (#2078).</summary>
    public string? SearchPhrase { get; set; }

    public ArticleDetailPage()
    {
        InitializeComponent();
        _viewModel = new ArticleDetailViewModel();
        BindingContext = _viewModel;
        SetupFontSizeResources();
    }

    private void SetupFontSizeResources()
    {
        var prefs = PreferencesService.Instance;
        UpdateFontSizeResources(prefs.ArticleFontFactor);
        WeakPreferencesSubscription.Subscribe(this, prefs, page =>
            MainThread.BeginInvokeOnMainThread(() =>
            {
                page.UpdateFontSizeResources(prefs.ArticleFontFactor);
                page.ApplyLessonsVolume();
            }));
    }

    /// <summary>
    /// Recorded-lesson playback (article audio/video) plays on the שיעורים מוקלטים
    /// channel — every player takes LessonsVolume, applied live to in-flight media.
    /// </summary>
    private void ApplyLessonsVolume()
    {
        var volume = PreferencesService.Instance.LessonsVolume;
        foreach (var mediaElement in _mediaElements)
        {
            mediaElement.Volume = volume;
        }
    }

    private void UpdateFontSizeResources(double factor)
    {
        Resources["ArticleFontSize"] = factor * 16;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        var visit = _analyticsVisit.Begin();
        StarterService.Instance.StarterDataChanged += OnStarterDataChanged;

        if (ArticleId > 0)
        {
            await LoadArticleAsync();
        }
        else
        {
            _viewModel.IsLoading = false;
        }

        if (_analyticsVisit.IsCurrent(visit))
        {
            SetAnalyticsScreenForArticle();
        }
    }

    protected override void OnDisappearing()
    {
        _analyticsVisit.End();
        base.OnDisappearing();
        StarterService.Instance.StarterDataChanged -= OnStarterDataChanged;
        _articleLoad?.Cancel();
        _viewModel.IsLoading = false;
        CleanupMediaElements();
    }

    /// <summary>
    /// A cold-start article query can win the race with the startup snapshot.
    /// Once that snapshot arrives, attach its author metadata to the already
    /// open article so the author link is not permanently dead (#3886).
    /// </summary>
    private void OnStarterDataChanged(object? sender, EventArgs e) =>
        MainThread.BeginInvokeOnMainThread(() =>
        {
            var article = _viewModel.Article;
            if (article is { Author: null } missingAuthorArticle)
            {
                _viewModel.ResolveAuthor(
                    StarterService.Instance.Authors.FirstOrDefault(a => a.Id == missingAuthorArticle.AuthorId));
            }
        });

    private async Task LoadArticleAsync()
    {
        _articleLoad?.Cancel();
        using var load = new CancellationTokenSource();
        _articleLoad = load;
        _viewModel.IsLoading = _viewModel.Article is null;
        _viewModel.ErrorMessage = null;
        var indicator = _viewModel.IsLoading
            ? _viewModel.ShowLoadingIndicatorAfterDelayAsync(load.Token)
            : Task.CompletedTask;
        try
        {
            var article = await ArticleService.Instance.GetArticleByIdAsync(
                ArticleId,
                bypassContentCache: !string.IsNullOrWhiteSpace(SearchExcerpt));
            if (load.IsCancellationRequested) { return; }

            if (article != null)
            {
                _viewModel.SetArticle(article);
                BuildArticleContent(article);
                await ApplySearchJumpAsync();
            }
            else
            {
                _viewModel.ErrorMessage = "לא נמצא מאמר";
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: article load failure surfaces as ErrorMessage
        catch (Exception ex) //NOSONAR — article load failure surfaces as ErrorMessage.
        {
            #pragma warning restore S2221
            if (!load.IsCancellationRequested)
            {
                Console.Error.WriteLine($"Article load failed: {ex.Message}");
                _viewModel.ErrorMessage = "לא ניתן לטעון את המאמר";
            }
        }
        finally
        {
            load.Cancel();
            await indicator;
            if (ReferenceEquals(_articleLoad, load))
            {
                _articleLoad = null;
                _viewModel.IsLoading = false;
            }
        }
    }

    /// <summary>
    /// Emits this visit's single screen_view once the article identity
    /// resolves (#3378): the loaded article wins over the route's claims —
    /// its public title, stable id and real perek context. An unresolved
    /// load (not found / error) still marks the visit with the id-only name.
    /// </summary>
    private void SetAnalyticsScreenForArticle()
    {
        var article = _viewModel.Article is { } loaded && loaded.Id == ArticleId ? loaded : null;
        var perekId = article?.PerekId;
        _analyticsVisit.Report(ArticleId, () => AnalyticsScreens.ForArticle(
            article?.Id ?? ArticleId,
            article is { } resolved ? ArticleTitle(resolved) : null,
            perekId,
            perekId is > 0 ? PerekDataService.Instance.GetPerekSource(perekId.Value) : null));
    }

    /// <summary>The public title — the article's name, else its header text.</summary>
    private static string? ArticleTitle(Article article) =>
        !string.IsNullOrWhiteSpace(article.Name) ? article.Name
        : !string.IsNullOrWhiteSpace(article.ShortAbstract) ? article.ShortAbstract
        : null;

    private void BuildArticleContent(Article article)
    {
        ArticleContentContainer.Children.Clear();
        CleanupMediaElements();
        _countedViews.Clear();

        var html = article.ArticleContent;
        if (!string.IsNullOrEmpty(html))
        {
            AddArticleContent(html);
        }

        // Attribute the stored block units to the counted text children only.
        // Media elements and the still-visible footnote/endnote apparatus stay
        // outside the measured axis, so neither delays completion (#2607/#3876).
        var blockCounts = _countedViews
            .Select(view => ReadableBlockCounter.Count(view.HtmlContent))
            .ToList();
        _viewModel.SetReadingContent(
            CountedContentUnits.Attribute(blockCounts, article.ProgressUnits),
            article.ReadingMetric?.WordCount);
    }

    private void AddArticleContent(string html)
    {
        foreach (var mixed in ArticleFootnoteContent.SplitMixedSegments(html))
        {
            var segment = mixed.Segment;
            if (segment.Kind == SegmentKind.Html)
            {
                AddHtmlView(segment.Html!, mixed.Counted);
            }
            else if (segment.Kind == SegmentKind.HorizontalRule)
            {
                ArticleContentContainer.Children.Add(CreateHorizontalRule());
            }
            else if (segment.Kind == SegmentKind.Media && segment.Type == MediaType.Video)
            {
                ArticleContentContainer.Children.Add(CreateVideoPlayer(segment.MediaUrl!));
            }
            else if (segment.Kind == SegmentKind.Media && segment.Type == MediaType.Audio)
            {
                ArticleContentContainer.Children.Add(CreateAudioPlayer(segment.MediaUrl!));
            }
        }
    }

    private void AddHtmlView(string html, bool counted)
    {
        var view = CreateHtmlView(html);
        ArticleContentContainer.Children.Add(view);
        if (counted)
        {
            _countedViews.Add(view);
        }
    }

    private HtmlView CreateHtmlView(string html)
    {
        var view = new HtmlView
        {
            HtmlContent = html,
            LineHeight = 1.5,
            TextAlignment = HtmlTextAlignment.Justify,
            TextDirection = HtmlTextDirection.Rtl,
            HorizontalOptions = LayoutOptions.Fill
        };
        view.SetDynamicResource(HtmlView.FontSizeProperty, "ArticleFontSize");
        view.LinkTapped += OnArticleLinkTapped;
        return view;
    }

    /// <summary>A divider-only fragment has no paragraph for HtmlView to
    /// paint, so it becomes a native separator outside the counted text
    /// children.</summary>
    private static BoxView CreateHorizontalRule()
    {
        var rule = new BoxView
        {
            HeightRequest = 1,
            HorizontalOptions = LayoutOptions.Fill,
            Margin = new Thickness(0, 12)
        };
        rule.SetAppThemeColor(BoxView.ColorProperty,
            Color.FromArgb("#591552AC"), Color.FromArgb("#59AACBFF"));
        return rule;
    }

    /// <summary>
    /// Article HTML links perakim, pesukim, articles and Tanahpedia entries
    /// with site-relative hrefs such as <c>/929/125/337</c>; those navigate
    /// natively (#1227).
    /// </summary>
    private async void OnArticleLinkTapped(object? sender, LinkTappedEventArgs e)
    {
        e.Handled = true;
        try
        {
            await AppLinkHelper.FollowHtmlLinkAsync(e.Url, Launcher.Default, ShellAppNavigator.Instance);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: link navigation/launcher failure must not crash the page
        catch (Exception ex) //NOSONAR — link navigation/launcher failure must not crash the page.
        {
            #pragma warning restore S2221
            // async void - an unhandled navigation/launcher exception is a crash.
            Console.Error.WriteLine($"Article link navigation failed for {e.Url}: {ex}");
        }
    }

    private View CreateVideoPlayer(string url)
    {
        var host = new DeferredMediaElement(url, isVideo: true,
            volume: PreferencesService.Instance.LessonsVolume)
        {
            HorizontalOptions = LayoutOptions.Fill
        };
        _mediaElements.Add(host);

        var container = new Border
        {
            StrokeShape = new RoundRectangle { CornerRadius = 8 },
            StrokeThickness = 0,
            Padding = 0,
            Content = host
        };
        return container;
    }

    private View CreateAudioPlayer(string url)
    {
        var host = new DeferredMediaElement(url, isVideo: false,
            volume: PreferencesService.Instance.LessonsVolume)
        {
            HorizontalOptions = LayoutOptions.Fill
        };
        _mediaElements.Add(host);

        var container = new Border
        {
            StrokeShape = new RoundRectangle { CornerRadius = 8 },
            StrokeThickness = 1,
            Padding = 0,
            Content = host
        };
        container.SetAppTheme(Border.StrokeProperty,
            new SolidColorBrush(Color.FromArgb("#e0e0e0")),
            new SolidColorBrush(Color.FromArgb("#444444")));
        return container;
    }

    private void CleanupMediaElements()
    {
        foreach (var host in _mediaElements)
        {
            host.Release();
        }
        _mediaElements.Clear();
    }

    /// <summary>
    /// Scrolls to the search result's exact occurrence: the excerpt anchors the
    /// matching window in the joined segment text, the resolved segment's
    /// HtmlView highlights the match, and the ScrollView lands it below the
    /// header once the native text layout reports a line position (#2078).
    /// </summary>
    private async Task ApplySearchJumpAsync()
    {
        if (string.IsNullOrEmpty(SearchExcerpt))
        {
            return;
        }
        var htmlViews = ArticleContentContainer.Children.OfType<HtmlView>().ToList();
        if (htmlViews.Count == 0)
        {
            return;
        }
        var resolved = SearchMatch.ResolveArticleTarget(
            htmlViews.Select(view => view.HtmlContent ?? string.Empty).ToList(),
            SearchExcerpt,
            SearchPhrase ?? string.Empty);
        if (resolved is not { } hit)
        {
            return;
        }
        var targetView = htmlViews[hit.Segment];
        targetView.SearchMatchStart = hit.Span.Start;
        targetView.SearchMatchLength = hit.Span.Length;

        if (!HtmlView.CanMeasureSearchMatch)
        {
            // Platforms without a text-layout hook still land on the segment.
            await ArticleScroll.ScrollToAsync(targetView, ScrollToPosition.Start, false);
            return;
        }
        // The native text layout arrives after the handler's async render —
        // poll until a measurable line position exists.
        for (var attempt = 0; attempt < 60; attempt++)
        {
            if (targetView.Handler != null && targetView.Height > 0 &&
                targetView.GetSearchMatchTop() is { } matchTop)
            {
                var y = Math.Max(0, ContentYOffset(targetView) + matchTop - 8);
                await ArticleScroll.ScrollToAsync(0, y, false);
                return;
            }
            await Task.Delay(50);
        }
        Console.Error.WriteLine($"Article search jump could not measure the match in article {ArticleId}.");
    }

    /// <summary>
    /// Maps the scroll offset onto the counted text children (issue #2607):
    /// measured extents move the anchor across the stored words while the
    /// author header above and any trailing chrome stay off the axis. Fresh
    /// extents each scroll keep font-size and late-media relayouts honest;
    /// no re-measurement or text parsing runs per event.
    /// </summary>
    private void OnArticleScrolled(object? sender, ScrolledEventArgs e) =>
        RefreshReadingProgress(e.ScrollY);

    /// <summary>
    /// Font-size changes, deferred media heights and viewport resizes all
    /// relayout without scrolling — re-measure the counted extents at the
    /// current offset so the bar stays honest (issue #2607).
    /// </summary>
    private void OnArticleContentSizeChanged(object? sender, EventArgs e) =>
        RefreshReadingProgress(ArticleScroll.ScrollY);

    private void RefreshReadingProgress(double scrollY)
    {
        if (_countedViews.Count == 0)
        {
            return;
        }
        var extents = new (double Top, double Bottom)[_countedViews.Count];
        for (var i = 0; i < _countedViews.Count; i++)
        {
            if (_countedViews[i].Height < 0)
            {
                // A child has not measured yet — leave the bar where it is
                // rather than report a fabricated extent (issue #2607).
                return;
            }
            var top = ContentYOffset(_countedViews[i]);
            extents[i] = (top, top + _countedViews[i].Height);
        }
        _viewModel.UpdateReadingProgress(
            scrollY,
            ArticleScroll.Height,
            ArticleScroll.ContentSize.Height,
            extents);
    }

    /// <summary>Accumulated Y of an element within the ScrollView's content.</summary>
    private double ContentYOffset(VisualElement element)
    {
        double y = 0;
        VisualElement? current = element;
        while (current != null && !ReferenceEquals(current, ArticleScroll.Content))
        {
            y += current.Y;
            current = current.Parent as VisualElement;
        }
        return y;
    }
}
