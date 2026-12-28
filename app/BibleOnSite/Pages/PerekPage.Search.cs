using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using Microsoft.Maui.Controls.Shapes;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Pages;

#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration and controls.
public partial class PerekPage
#pragma warning restore S2333
{
    private bool _preserveSearchOnDisappear;
    private SearchResult? _searchReaderResult;
#if MACCATALYST
    private MacSearchVerseAnchor? _macSearchVerseAnchor;

    private sealed record MacSearchVerseAnchor(long LoadStamp, PasukSearchResult Result)
    {
        public bool Landing { get; set; }
        public bool ResizePending { get; set; }
    }
#endif

    /// <summary>Perek requested via the calendarReader?perekId= query route.</summary>
    private int? _pendingPerekId;

    /// <summary>
    /// Calendar-selected Hebrew date (YYYYMMDD) the reader was opened for.
    /// When set, the daily article override (#3098) resolves against this
    /// date; today stays an implicit context inside StarterService too.
    /// </summary>
    private int? _dailyDateNum;
    private View? _searchHeader;
    private double _searchHeaderHeight;
    private const string SearchExpansionAnimation = "ReaderSearchExpansion";
    private const string SearchIntroductionAnimation = "ReaderSearchIntroduction";
    private bool _searchIntroductionPending = true;

    private void InitializeSearchHeader()
    {
        _searchHeader = ChapterSearch.DetachHeader();
        _searchHeaderHeight = _searchHeader.HeightRequest;
    }

    private async void OnPerekSourceClicked(object? sender, EventArgs e)
    {
        if (PerekPickerPopup.IsVisible)
        {
            return;
        }
        if (!Config.HomeUxPreview.Enabled)
        {
            await OpenReaderSearchAsync();
            return;
        }
        ReaderMenuOverlay.Close();
        await ShellAppNavigator.Instance.GoToAsync(nameof(HomeSearchPage));
    }

    /// <summary>Restores the toolbar source after a user closes the search host it opened.</summary>
    internal void FocusChapterSource() => ReaderChromeFocus.RestoreFocus(NormalNavigationTitle);

    private async Task OpenReaderSearchAsync()
    {
        ReaderMenuOverlay.Close();
        if (ChapterSearch.IsSearchOpen)
        {
            ChapterSearch.FocusInput();
            return;
        }
        var sourceBounds = SearchIntroduction.IsVisible ? SearchIntroduction.Bounds : NormalNavigationTitle.Bounds;
        FinishSearchIntroduction();
        var opening = ChapterSearch.OpenAsync();
        await AnimateSearchExpansionAsync(sourceBounds);
        await opening;
        if (ChapterSearch.IsSearchOpen)
        {
            ChapterSearch.FocusInput();
        }
    }

    private void OnChapterSearchOpenChanged(object? sender, EventArgs e)
    {
        // Capture containment before the visibility update: collapsing the
        // search host can make WinUI move focus before the fallback is visible.
        var chapterHasFocus = ReaderChromeFocus.HasKeyboardFocus(ChapterSearch);
        var headerHasFocus = _searchHeader is not null && ReaderChromeFocus.HasKeyboardFocus(_searchHeader);
        var restoreSearchFocus = !ChapterSearch.IsSearchOpen
            && (ChapterSearch.RestoreFocusOnClose || chapterHasFocus || headerHasFocus);
        if (!ChapterSearch.IsSearchOpen)
        {
            this.AbortAnimation(SearchExpansionAnimation);
            ResetSearchHeader();
        }
        UpdateSelectionBar();
        if (restoreSearchFocus)
        {
            ReaderChromeFocus.RestoreFocus(NormalNavigationTitle);
        }
    }

    private Task AnimateSearchExpansionAsync(Rect sourceBounds)
    {
        var availableWidth = ReaderToolbar.Width - SearchTitleHost.Margin.HorizontalThickness;
        if (_searchHeader is not Border header || availableWidth <= 0 || sourceBounds.Width <= 0)
        {
            return Task.CompletedTask;
        }
#if IOS
        if (UIKit.UIAccessibility.IsReduceMotionEnabled)
        {
            return Task.CompletedTask;
        }
#endif
        var completion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var startWidth = Math.Min(sourceBounds.Width, availableWidth);
        var startOffset = sourceBounds.Right - (ReaderToolbar.Width - SearchTitleHost.Margin.Right);
        var startColor = NormalNavigationTitle.BackgroundColor;
        var endColor = header.BackgroundColor;
        var content = header.Content as View;
        header.IsEnabled = false;
        SearchTitleHost.HorizontalOptions = LayoutOptions.Start;
        var animation = new Animation(progress =>
        {
            SearchTitleHost.WidthRequest = startWidth + (availableWidth - startWidth) * progress;
            SearchTitleHost.TranslationX = startOffset * (1 - progress);
            header.HeightRequest = sourceBounds.Height + (_searchHeaderHeight - sourceBounds.Height) * progress;
            header.BackgroundColor = new Color(
                (float)(startColor.Red + (endColor.Red - startColor.Red) * progress),
                (float)(startColor.Green + (endColor.Green - startColor.Green) * progress),
                (float)(startColor.Blue + (endColor.Blue - startColor.Blue) * progress));
            if (header.StrokeShape is RoundRectangle shape)
            {
                shape.CornerRadius = new CornerRadius(14 * (1 - progress));
            }
            if (content != null)
            {
                content.Opacity = Math.Clamp((progress - 0.3) / 0.7, 0, 1);
            }
        });
        animation.Commit(this, SearchExpansionAnimation, 16, 220, Easing.CubicOut, (_, _) =>
        {
            ResetSearchHeader();
            completion.TrySetResult(true);
        });
        return completion.Task;
    }

    private void ResetSearchHeader()
    {
        SearchTitleHost.WidthRequest = -1;
        SearchTitleHost.TranslationX = 0;
        SearchTitleHost.HorizontalOptions = LayoutOptions.Fill;
        if (_searchHeader is Border header)
        {
            header.HeightRequest = _searchHeaderHeight;
            header.IsEnabled = true;
            header.SetAppThemeColor(Border.BackgroundColorProperty, Color.FromArgb("#F2F7FE"), Color.FromArgb("#20304A"));
            if (header.StrokeShape is RoundRectangle shape)
            {
                shape.CornerRadius = new CornerRadius(0);
            }
            if (header.Content is View content)
            {
                content.Opacity = 1;
            }
        }
    }

    private void StartSearchIntroduction()
    {
        if (ChapterSearch.IsSearchOpen || !NormalNavigationBar.BarVisible)
        {
            return;
        }
        FinishSearchIntroduction();
        _searchIntroductionPending = true;
        SearchIntroduction.IsVisible = true;
        SearchIntroduction.Opacity = 0;
        SearchIntroductionText.Opacity = 1;
        SearchIntroductionText.Scale = 1;
#if IOS
        if (UIKit.UIAccessibility.IsReduceMotionEnabled)
        {
            FinishSearchIntroduction();
            return;
        }
#endif
        NormalNavigationTitle.IsVisible = true;
        // The permanent navigation control stays available during loading and
        // search landing. Animate only the decorative introduction above it.
        NormalNavigationTitle.Opacity = 1;
        if (NormalNavigationTitle.Width <= 0)
        {
            FinishSearchIntroduction();
            return;
        }
        var animation = new Animation(progress =>
        {
            var frame = SearchIntroductionGeometry.Compute(NormalNavigationTitle.Width, progress);
            if (frame == null)
            {
                SearchIntroduction.Opacity = 0;
                return;
            }
            SearchIntroduction.Opacity = frame.Opacity;
            SearchIntroduction.Scale = frame.Scale;
            SearchIntroductionText.Opacity = frame.TextOpacity;
            SearchIntroductionText.Scale = frame.TextScale;
        });
        animation.Commit(this, SearchIntroductionAnimation, 16, 1400, Easing.Linear, (_, _) => FinishSearchIntroduction());
    }

    private void FinishSearchIntroduction()
    {
        if (!_searchIntroductionPending)
        {
            return;
        }
        _searchIntroductionPending = false;
        this.AbortAnimation(SearchIntroductionAnimation);
        SearchIntroduction.IsVisible = false;
        NormalNavigationTitle.IsVisible = true;
        NormalNavigationTitle.Opacity = 1;
    }

    public void ApplyQueryAttributes(IDictionary<string, object> query)
    {
        if (query.TryGetValue("searchResult", out var value) && value is SearchResult result && GetSearchPerekId(result) > 0)
        {
            _searchReaderResult = result;
            // A genuinely new navigation request supersedes the remembered
            // fresh-load target — only the retry button reuses _initialPerekId.
            _initialPerekId = null;
        }

        // The daily-learning calendar pushes calendarReader?perekId=N above it.
        if (query.TryGetValue("perekId", out var perekValue) &&
            int.TryParse(perekValue?.ToString(), out var perekId) &&
            perekId is >= 1 and <= 929)
        {
            _pendingPerekId = perekId;
            _initialPerekId = null;
        }

        // …and carries the tapped Hebrew date so the daily article override
        // (#3098) resolves against the selected day, not just today.
        if (query.TryGetValue("dateNum", out var dateNumValue) &&
            int.TryParse(dateNumValue?.ToString(), out var dateNum) &&
            dateNum is >= 1000000 and <= 99999999)
        {
            _dailyDateNum = dateNum;
        }
    }

    private static int GetSearchPerekId(SearchResult result) => result switch
    {
        PerekSearchResult chapter => chapter.Perek.PerekId,
        PasukSearchResult verse => verse.PerekId,
        PerushSearchResult commentary => commentary.PerekId,
        _ => 0
    };

#pragma warning disable S1172 // The XAML event delegate requires the sender parameter.
    private async void OnSearchResultSelected(object? sender, SearchResult result)
#pragma warning restore S1172
    {
        if (_preserveSearchOnDisappear)
        {
            return;
        }
        _preserveSearchOnDisappear = true;
        try
        {
            if (result is ScreenSearchResult screen)
            {
                await ShellAppNavigator.Instance.GoToAsync(screen.Destination.Route);
            }
            else if (result is AuthorSearchResult author)
            {
                await ShellAppNavigator.Instance.GoToAsync($"ArticlesPage?authorId={author.Author.Id}&authorName={Uri.EscapeDataString(author.Author.Name)}");
            }
            else if (result is ArticleSearchResult article)
            {
                // Excerpt + phrase fully describe the jump target; plain query
                // parameters keep the destination self-contained and survive
                // Shell's string-only query handling (#2078).
                await ShellAppNavigator.Instance.GoToAsync(
                    $"articleDetail?articleId={article.ArticleId}&perekId={article.PerekId}" +
                    $"&searchExcerpt={Uri.EscapeDataString(article.Excerpt)}" +
                    $"&searchPhrase={Uri.EscapeDataString(article.SearchPhrase)}");
            }
            else if (result is TanahpediaSearchResult entry)
            {
                // UniqueName is the canonical slug — alias hits already resolve
                // server-side, so this always opens the right entry (#2104).
                await ShellAppNavigator.Instance.GoToAsync(
                    AppRoutes.TanahpediaEntry(entry.UniqueName));
            }
            else if (GetSearchPerekId(result) > 0)
            {
                await ShellAppNavigator.Instance.GoToAsync(AppRoutes.SearchReader, false, new ShellNavigationQueryParameters
                {
                    ["searchResult"] = result
                });
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: search-result navigation failure alerts the user
        catch (Exception ex) //NOSONAR — search-result navigation failure alerts the user.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Search navigation failed: {ex}");
            await ShellAppNavigator.Instance.DisplayAlertAsync("חיפוש", "לא ניתן לפתוח את תוצאת החיפוש. נסו שוב", "אישור");
        }
        finally
        {
            _preserveSearchOnDisappear = false;
        }
    }

    private async Task ApplySearchReaderLocationAsync()
    {
        var result = _searchReaderResult;
        _searchReaderResult = null;
#if MACCATALYST
        _macSearchVerseAnchor = Config.HomeUxPreview.Enabled && result is PasukSearchResult verse
            && verse.PerekId == _viewModel.PerekId
            ? new MacSearchVerseAnchor(_viewModel.ReaderLoadStamp, verse) { Landing = true }
            : null;
        if (_macSearchVerseAnchor is { } anchor)
        {
            try
            {
                await LandSearchReaderLocationAsync(result);
            }
            finally
            {
                anchor.Landing = false;
            }
            await RestoreMacSearchVerseAfterResizeAsync();
            return;
        }
#endif
        await LandSearchReaderLocationAsync(result);
    }

#if MACCATALYST
    private bool CanLandMacSearchVerse(MacSearchVerseAnchor anchor) =>
        ReferenceEquals(_macSearchVerseAnchor, anchor) && _homeUxActive
        && anchor.LoadStamp == _viewModel.ReaderLoadStamp && anchor.Result.PerekId == _viewModel.PerekId
        && PerekCarousel.IsVisible && !_viewModel.IsTikkunKorimEnabled && !_chrome.IsShowingArticles
        && !ExitFullScreenButton.IsVisible && !ChapterSearch.IsSearchOpen;

    private void ClearMacSearchVerseAnchor() => _macSearchVerseAnchor = null;

    private async Task OnMacSearchCarouselSizeChangedAsync()
    {
        if (_macSearchVerseAnchor is { } anchor && CanLandMacSearchVerse(anchor))
        {
            anchor.ResizePending = true;
            await RestoreMacSearchVerseAfterResizeAsync();
        }
    }

    private async Task RestoreMacSearchVerseAfterResizeAsync()
    {
        if (_isLoading || _macSearchVerseAnchor is not { ResizePending: true, Landing: false } anchor)
        {
            return;
        }

        anchor.Landing = true;
        try
        {
            // The outer carousel queues its own resize work first. Leave the
            // size notification before locating and scrolling the inner list.
            await Task.Yield();
            while (anchor.ResizePending && CanLandMacSearchVerse(anchor))
            {
                anchor.ResizePending = false;
                await LandSearchReaderLocationAsync(anchor.Result);
            }
        }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException)
        {
            Console.Error.WriteLine($"[SearchLanding] Mac resize recovery failed: {ex.Message}");
        }
        finally
        {
            anchor.Landing = false;
        }
    }
#endif

    private async Task LandSearchReaderLocationAsync(SearchResult? result)
    {
#if MACCATALYST
        var macAnchor = _macSearchVerseAnchor is { } anchor && ReferenceEquals(anchor.Result, result) ? anchor : null;
#endif
        var pasukNum = result switch
        {
            PasukSearchResult verse => verse.Pasuk.PasukNum,
            PerushSearchResult commentary => commentary.PasukNum,
            _ => 0
        };
        var noteHit = result as PerushSearchResult;
        if (noteHit != null &&
            int.TryParse(noteHit.PerushId, out var perushId) &&
            !_viewModel.IsPerushChecked(perushId))
        {
            // Reveal the matched perush before measuring — enabling it changes
            // the pasuk cell's height and renders its note views.
            _viewModel.ShowPerushForSearch(perushId);
        }
        if (_viewModel.Perek?.Pasukim.FirstOrDefault(pasuk => pasuk.PasukNum == pasukNum) is not { } pasuk)
        {
            return;
        }
        // Identity comes from the note row that produced the hit, not from the
        // first rendered note for the pasuk — sibling notes can hold the same
        // query words (#2078).
        var matchTarget = noteHit == null
            ? null
            : await SearchMatch.ResolvePerushTargetAsync(noteHit, pasuk.PerushNotes);
        var landingToolbar = Config.HomeUxPreview.Enabled ? ReaderToolbar : null;

        // The carousel realizes its chapter list after the page is laid out,
        // and a just-enabled perush repaints its note views asynchronously —
        // keep polling until the pasuk row, its HtmlView and the text layout
        // are all realized and measurable. The landing is re-verified on every
        // frame: a scroll issued while the CarouselView is still settling its
        // item views can be silently reset, leaving the jump at the top of the
        // chapter (#2078).
        var stableFrames = 0;
        var pasukScrolls = 0;
        for (var attempt = 0; attempt < 120; attempt++)
        {
#if MACCATALYST
            if (macAnchor is not null && !CanLandMacSearchVerse(macAnchor))
            {
                return;
            }
#endif
            var list = FindReaderPasukList();
#if MACCATALYST
            if (macAnchor is not null && list?.IsVisible != true)
            {
                list = null;
            }
#endif
            // A perush hit anchors the copy that hosts the notes — the last copy
            // in שניים מקרא (#2403); a pasuk hit keeps the first/marked copy.
            var item = list?.ItemsSource?.Cast<object>().OfType<PasukDisplayItem>()
                .FirstOrDefault(display => display.PasukNum == pasukNum &&
                    (matchTarget == null ? !display.IsRepeatedCopy : display.IsLastCopy));
            if (list != null && item != null)
            {
                var landingDock = landingToolbar == null ? null : BottomBar.VisiblePreviewSurface;
                bool landed;
                if (matchTarget is { } target)
                {
                    var perush = SearchMatchLanding.TryLandOnPerushMatch(
                        list, target.Display, target.Span, landingToolbar, landingDock);
                    landed = perush == SearchMatchLanding.PerushLanding.Landed;
                    if (perush == SearchMatchLanding.PerushLanding.NotReady)
                    {
                        // Realize the note by bringing its verse into view
                        // without starting it under the overlapping toolbar.
                        pasukScrolls = landingToolbar is null
                            ? SearchMatchLanding.AnchorPasukRow(list, item, pasukScrolls)
                            : SearchMatchLanding.LandOnPasukRowBelowToolbar(list, item, landingToolbar, landingDock, pasukScrolls)
                                .PasukScrolls;
                    }
                }
                else
                {
                    (landed, pasukScrolls) = landingToolbar is null
                        ? SearchMatchLanding.LandOnPasukRow(list, item, pasukScrolls)
                        : SearchMatchLanding.LandOnPasukRowBelowToolbar(list, item, landingToolbar, landingDock, pasukScrolls);
                }
                stableFrames = landed ? stableFrames + 1 : 0;
                if (stableFrames >= 4)
                {
                    // A programmatic landing does not owe its reading position
                    // to a user-scroll tick on every platform. The requested
                    // pasuk is the intentional anchor once the row has stayed
                    // landed; the native final-row measurement still decides
                    // end completion.
                    PublishReadingProgress(list, item,
                        MeasureReadingContentEnd(list) == true);
                    return;
                }
            }
#if MACCATALYST
            else if (macAnchor is not null)
            {
                stableFrames = 0;
            }
#endif
            await Task.Delay(50);
        }
#if IOS || MACCATALYST
        var nativeList = SearchMatchLanding.GetNativeReaderCollection(FindReaderPasukList());
        Console.Error.WriteLine($"[SearchLanding] native={nativeList?.GetType().Name ?? "none"} offset={nativeList?.ContentOffset.Y} visible={string.Join(",", nativeList?.IndexPathsForVisibleItems?.Select(path => $"{path.Section}:{path.Item}") ?? [])}");
#endif
        Console.Error.WriteLine($"Search reader could not locate verse {pasukNum} in chapter {_viewModel.PerekId}.");
    }

    private CollectionView? FindReaderPasukList() => PerekCarousel
        .GetVisualTreeDescendants()
        .OfType<CollectionView>()
        .FirstOrDefault(view => ReferenceEquals(view.BindingContext, _viewModel.Perek)
            && view.Handler != null && view.Height > 0);
}
