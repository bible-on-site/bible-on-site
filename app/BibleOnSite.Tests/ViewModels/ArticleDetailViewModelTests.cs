using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.ViewModels;
using FluentAssertions;

namespace BibleOnSite.Tests.ViewModels;

/// <summary>
/// Tests for ArticleDetailViewModel.
/// </summary>
public class ArticleDetailViewModelTests
{
    [Fact]
    public async Task IndicatorAppearsOnlyAfterTheDelayWhileTheArticleIsLoading()
    {
        var viewModel = new ArticleDetailViewModel();
        var delayElapsed = new TaskCompletionSource();
        var hint = viewModel.ShowLoadingIndicatorAfterDelayAsync(TestContext.Current.CancellationToken,
            (interval, _) =>
            {
                interval.Should().Be(TimeSpan.FromMilliseconds(750));
                return delayElapsed.Task;
            });

        viewModel.ShowLoadingIndicator.Should().BeFalse();
        viewModel.LoadStatusMessage.Should().BeNull();

        delayElapsed.SetResult();
        await hint;
        viewModel.ShowLoadingIndicator.Should().BeTrue();

        viewModel.IsLoading = false;
        viewModel.ShowLoadingIndicator.Should().BeFalse();
        viewModel.LoadStatusMessage.Should().Be("אין תוכן זמין");
        viewModel.ErrorMessage = "לא ניתן לטעון את המאמר";
        viewModel.LoadStatusMessage.Should().Be(viewModel.ErrorMessage);
        viewModel.IsLoading = true;
        viewModel.LoadStatusMessage.Should().BeNull();
    }

    [Fact]
    public async Task FastArticleNeverDisplaysTheIndicatorOrTheEmptyState()
    {
        var viewModel = new ArticleDetailViewModel();
        var delayElapsed = new TaskCompletionSource();
        var hint = viewModel.ShowLoadingIndicatorAfterDelayAsync(TestContext.Current.CancellationToken,
            (_, _) => delayElapsed.Task);

        viewModel.SetArticle(new Article { Abstract = "Article", ArticleContent = "<p>Article text</p>" });
        delayElapsed.SetResult();
        await hint;

        viewModel.ShowLoadingIndicator.Should().BeFalse();
        viewModel.LoadStatusMessage.Should().BeNull();
    }

    [Fact]
    public async Task LeavingTheArticleCancelsItsPendingIndicator()
    {
        var viewModel = new ArticleDetailViewModel();
        using var cancellation = new CancellationTokenSource();
        var hint = viewModel.ShowLoadingIndicatorAfterDelayAsync(cancellation.Token,
            (_, token) => Task.Delay(Timeout.InfiniteTimeSpan, token));

        cancellation.Cancel();
        await hint;

        viewModel.ShowLoadingIndicator.Should().BeFalse();
    }

    #region Initial State Tests

    [Fact]
    public void ViewModel_InitialState_ShouldBeLoading()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.IsLoading.Should().BeTrue();
        viewModel.Article.Should().BeNull();
    }

    [Fact]
    public void ViewModel_InitialState_ComputedPropertiesShouldHaveDefaults()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.HasContent.Should().BeFalse();
        viewModel.StyledContent.Should().BeNull();
        viewModel.WebViewContent.Should().BeNull();
        viewModel.ArticleName.Should().BeEmpty();
        viewModel.AuthorName.Should().BeEmpty();
        viewModel.AuthorImageUrl.Should().BeNull();
        viewModel.ShareUrl.Should().BeEmpty();
    }

    #endregion

    #region SetArticle Tests

    [Fact]
    public void SetArticle_ShouldUpdateArticleProperty()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test Article",
            Abstract = "<H1>Test</H1>",
            ArticleContent = "<p>Content</p>",
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        viewModel.Article.Should().Be(article);
        viewModel.IsLoading.Should().BeFalse();
        viewModel.HasContent.Should().BeTrue();
    }

    [Fact]
    public void SetArticle_WithNullContent_ShouldSetHasContentFalse()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test Article",
            Abstract = "<H1>Test</H1>",
            ArticleContent = null,
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        viewModel.HasContent.Should().BeFalse();
    }

    [Fact]
    public void SetArticle_WithEmptyContent_ShouldSetHasContentFalse()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "",
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        viewModel.HasContent.Should().BeFalse();
    }

    [Fact]
    public void SetArticle_ShouldRaisePropertyChangedForAllProperties()
    {
        var viewModel = new ArticleDetailViewModel();
        var changedProperties = new List<string>();
        viewModel.PropertyChanged += (_, args) => changedProperties.Add(args.PropertyName!);

        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>Content</p>",
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        changedProperties.Should().Contain("Article");
        changedProperties.Should().Contain("IsLoading");
        changedProperties.Should().Contain("HasContent");
        changedProperties.Should().Contain("StyledContent");
        changedProperties.Should().Contain("WebViewContent");
        changedProperties.Should().Contain("ArticleName");
        changedProperties.Should().Contain("AuthorName");
        changedProperties.Should().Contain("AuthorImageUrl");
        changedProperties.Should().Contain("ShareUrl");
    }

    #endregion

    #region ArticleName Tests

    [Fact]
    public void ArticleName_ShouldReturnShortAbstract()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "מאמר מעניין",
            Abstract = "<H1>תקציר קצר</H1><p>body</p>",
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        viewModel.ArticleName.Should().Be("תקציר קצר");
    }

    [Fact]
    public void ArticleName_WithNoArticle_ShouldReturnEmpty()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.ArticleName.Should().BeEmpty();
    }

    #endregion

    #region AuthorName Tests

    [Fact]
    public void AuthorName_ShouldReturnAuthorName()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 123,
            Author = new Author { Id = 1, Name = "הרב משה לוי", Details = "רב" }
        };

        viewModel.SetArticle(article);

        viewModel.AuthorName.Should().Be("הרב משה לוי");
    }

    [Fact]
    public void AuthorName_WithNoAuthor_ShouldReturnEmpty()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 123,
            Author = null
        };

        viewModel.SetArticle(article);

        viewModel.AuthorName.Should().BeEmpty();
    }

    #endregion

    #region AuthorImageUrl Tests

    [Fact]
    public void AuthorImageUrl_ShouldReturnAuthorImageUrl()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 123,
            Author = new Author
            {
                Id = 5,
                Name = "Test",
                Details = "רב"
            }
        };

        viewModel.SetArticle(article);

        // ImageUrl is computed from Id: S3 bucket URL with author ID
        viewModel.AuthorImageUrl.Should().Contain("/authors/high-res/5.jpg");
    }

    [Fact]
    public void AuthorImageUrl_WithNoAuthor_ShouldReturnNull()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 123,
            Author = null
        };

        viewModel.SetArticle(article);

        viewModel.AuthorImageUrl.Should().BeNull();
    }

    #endregion

    #region ShareUrl Tests

    [Fact]
    public void ShareUrl_ShouldContainArticleIdAndPerekId()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 42,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 123
        };

        viewModel.SetArticle(article);

        viewModel.ShareUrl.Should().Contain("123");
        viewModel.ShareUrl.Should().Contain("42");
    }

    [Fact]
    public void ShareUrl_ShouldBeHebrewDomain()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.ShareUrl.Should().Contain("תנך.co.il");
    }

    [Fact]
    public void ShareUrl_WithNoArticle_ShouldReturnEmpty()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.ShareUrl.Should().BeEmpty();
    }

    #endregion

    #region StyledContent Tests

    [Fact]
    public void StyledContent_WithContent_ShouldWrapInRtlDiv()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>תוכן המאמר</p>",
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.StyledContent.Should().Contain("direction: rtl");
        viewModel.StyledContent.Should().Contain("text-align: justify");
        viewModel.StyledContent.Should().Contain("<p>תוכן המאמר</p>");
    }

    [Fact]
    public void StyledContent_WithNullContent_ShouldReturnNull()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = null,
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.StyledContent.Should().BeNull();
    }

    #endregion

    #region WebViewContent Tests

    [Fact]
    public void WebViewContent_WithContent_ShouldBeFullHtmlDocument()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>תוכן</p>",
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.WebViewContent.Should().Contain("<!DOCTYPE html>");
        viewModel.WebViewContent.Should().Contain("<html dir=\"rtl\" lang=\"he\">");
        viewModel.WebViewContent.Should().Contain("<head>");
        viewModel.WebViewContent.Should().Contain("<body>");
        viewModel.WebViewContent.Should().Contain("<p>תוכן</p>");
    }

    [Fact]
    public void WebViewContent_ShouldContainDarkModeStyles()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>Content</p>",
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.WebViewContent.Should().Contain("prefers-color-scheme: dark");
    }

    [Fact]
    public void WebViewContent_ShouldContainHeadingStyles()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<h1>Title</h1><h2>Subtitle</h2>",
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.WebViewContent.Should().Contain("h1 {");
        viewModel.WebViewContent.Should().Contain("h2 {");
        viewModel.WebViewContent.Should().Contain("h3 {");
    }

    [Fact]
    public void WebViewContent_WithNullContent_ShouldReturnNull()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = null,
            AuthorId = 1,
            PerekId = 1
        };

        viewModel.SetArticle(article);

        viewModel.WebViewContent.Should().BeNull();
    }

    #endregion

    #region ErrorMessage Tests

    [Fact]
    public void ErrorMessage_ShouldBeNullByDefault()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.ErrorMessage.Should().BeNull();
    }

    [Fact]
    public void ErrorMessage_ShouldBeSettable()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.ErrorMessage = "שגיאה בטעינת המאמר";

        viewModel.ErrorMessage.Should().Be("שגיאה בטעינת המאמר");
    }

    #endregion

    #region ReadingTimeBadge Tests (issue #2607)

    [Fact]
    public void ReadingTimeBadge_WithMetric_FormatsTheStoredEstimate()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>Content</p>",
            AuthorId = 1,
            PerekId = 123,
            ReadingMetric = new ReadingMetric
            {
                WordCount = 880,
                EstimatedSeconds = 240,
                WordsPerMinute = 220,
                CalcVersion = 1,
                SourceHash = "hash",
            },
        };

        viewModel.SetArticle(article);

        viewModel.ReadingTimeBadge.Should().Be("זמן קריאה משוער: 4 דקות");
    }

    [Fact]
    public void ReadingTimeBadge_WithoutMetric_Hides()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "Test",
            ArticleContent = "<p>Content</p>",
            AuthorId = 1,
            PerekId = 123,
        };

        viewModel.SetArticle(article);

        viewModel.ReadingTimeBadge.Should().BeNull();
    }

    [Fact]
    public void ReadingTimeBadge_WithNoArticle_Hides()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.ReadingTimeBadge.Should().BeNull();
    }

    #endregion

    #region Reading Progress Tests (issue #2607)

    private static List<CountedProgressRegion> TwoRegions() =>
        [new(0, 1, 0, 30), new(1, 1, 30, 70)];

    private static List<(double Top, double Bottom)> TwoExtents() => [(0, 400), (400, 1000)];

    [Fact]
    public void HasReadingProgress_WithoutRegions_StaysFalse()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.HasReadingProgress.Should().BeFalse();
        viewModel.ReadingProgress.Should().Be(0);
    }

    [Fact]
    public void SetReadingContent_EnablesProgress_AndResetsToTop()
    {
        var viewModel = new ArticleDetailViewModel();
        viewModel.SetReadingContent(TwoRegions(), totalWords: 100);

        viewModel.HasReadingProgress.Should().BeTrue();
        viewModel.ReadingProgress.Should().Be(0);
    }

    [Fact]
    public void UpdateReadingProgress_TracksTheScrollAnchor()
    {
        var viewModel = new ArticleDetailViewModel();
        viewModel.SetReadingContent(TwoRegions(), totalWords: 100);

        // Counted prose ends at vertical offset 1000. With the 200-pixel viewport,
        // completion is at scroll position 800; this starts halfway there (#3876).
        viewModel.UpdateReadingProgress(scrollY: 400, viewportHeight: 200,
            scrollContentHeight: 2000, childExtents: TwoExtents());

        viewModel.ReadingProgress.Should().BeApproximately(30.0 / 100 + 100.0 / 600 * 70 / 100, 1e-9);
    }

    [Fact]
    public void UpdateReadingProgress_WithoutRegions_StaysZero()
    {
        var viewModel = new ArticleDetailViewModel();

        viewModel.UpdateReadingProgress(scrollY: 900, viewportHeight: 200,
            scrollContentHeight: 2000, childExtents: TwoExtents());

        viewModel.ReadingProgress.Should().Be(0);
    }

    [Fact]
    public void SetReadingContent_Again_ResetsProgress()
    {
        var viewModel = new ArticleDetailViewModel();
        viewModel.SetReadingContent(TwoRegions(), totalWords: 100);
        viewModel.UpdateReadingProgress(scrollY: 1800, viewportHeight: 200,
            scrollContentHeight: 2000, childExtents: TwoExtents());
        viewModel.ReadingProgress.Should().Be(1);

        // A rebuilt body (new article or media relayout) reads from the top.
        viewModel.SetReadingContent([], totalWords: null);

        viewModel.ReadingProgress.Should().Be(0);
        viewModel.HasReadingProgress.Should().BeFalse();
    }

    #endregion

    #region ResolveAuthor Tests

    [Fact]
    public void ResolveAuthor_AttachesMatchingMissingAuthor_AndNotifies()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "<H1>Test</H1>",
            AuthorId = 7,
            PerekId = 1
        };
        viewModel.SetArticle(article);
        var changed = new List<string?>();
        viewModel.PropertyChanged += (_, e) => changed.Add(e.PropertyName);
        var author = new Author { Id = 7, Name = "Author", Details = "" };

        viewModel.ResolveAuthor(author);

        article.Author.Should().Be(author);
        viewModel.AuthorName.Should().Be("Author");
        changed.Should().Contain(nameof(ArticleDetailViewModel.AuthorName));
        changed.Should().Contain(nameof(ArticleDetailViewModel.AuthorImageUrl));
    }

    [Fact]
    public void ResolveAuthor_RejectsMismatchedOrDuplicateAuthor()
    {
        var viewModel = new ArticleDetailViewModel();
        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "<H1>Test</H1>",
            AuthorId = 7,
            PerekId = 1
        };
        viewModel.SetArticle(article);

        viewModel.ResolveAuthor(new Author { Id = 8, Name = "Other", Details = "" });
        article.Author.Should().BeNull();

        var author = new Author { Id = 7, Name = "Author", Details = "" };
        viewModel.ResolveAuthor(author);
        viewModel.ResolveAuthor(new Author { Id = 7, Name = "Replacement", Details = "" });
        article.Author.Should().Be(author);
    }

    [Fact]
    public void ResolveAuthor_WithoutArticleOrAuthor_IsANoOp()
    {
        var viewModel = new ArticleDetailViewModel();

        // The refresh can resolve before the article itself rendered —
        // neither a missing article nor a missing author payload may throw.
        viewModel.ResolveAuthor(new Author { Id = 7, Name = "Author", Details = "" });

        var article = new Article
        {
            Id = 1,
            Name = "Test",
            Abstract = "<H1>Test</H1>",
            AuthorId = 7,
            PerekId = 1
        };
        viewModel.SetArticle(article);
        viewModel.ResolveAuthor(null);

        article.Author.Should().BeNull();
    }

    #endregion
}
