using BibleOnSite.Controls;
using BibleOnSite.Pages;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using FluentAssertions;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// The section=packs contextual entry swaps the settings overview for the pack
/// view; a later Preferences entry (its query carries no section) must restore
/// the overview on the same page instance — a packs query must not trap the
/// page (#2926).
/// </summary>
[Collection(PreferencesServiceCollection.Name)]
public class PreferencesPageTests : IDisposable
{
    public void Dispose() => PreferencesService.ResetForTesting();

    /// <summary>Exposes the protected appearing lifecycle the Shell normally raises.</summary>
    private sealed class AppearablePage : PreferencesPage
    {
        public AppearablePage(PreferencesViewModel viewModel, Func<ExtensionPacksViewModel> packsFactory)
            : base(viewModel, packsFactory)
        {
        }

        public void Appear() => OnAppearing();
        public void Disappear() => OnDisappearing();
    }

    private static (AppearablePage Page, View Overview, PreferencesViewModel Settings, ExtensionPacksViewModel Packs) CreatePage(
        ExtensionPacksViewModel? packsModel = null)
    {
        var storage = new InMemoryPreferencesStorage();
        // PreferencesPageBase resolves the persisted Back-chrome policy from the
        // singleton (#2927) — the page ctor throws unless it is initialized.
        PreferencesService.Initialize(storage);
        var settings = new PreferencesViewModel(
            PreferencesService.CreateForTesting(storage));
        var packs = packsModel ?? new ExtensionPacksViewModel();
        var page = new AppearablePage(settings, () => packs);
        var overview = new ContentView();
        page.Content = overview; // stands in for the XAML-built overview
        return (page, overview, settings, packs);
    }

    [Fact]
    public void ParameterlessCtor_UsesTheSettingsOverview()
    {
        PreferencesService.Initialize(new InMemoryPreferencesStorage());

        var page = new PreferencesPage();

        page.BindingContext.Should().BeOfType<PreferencesViewModel>();
    }

    [Fact]
    public void OnAppearing_InOverview_RefreshesTheSettingsViewModel()
    {
        var (page, overview, settings, _) = CreatePage();

        page.Appear();

        page.Content.Should().BeSameAs(overview);
        page.BindingContext.Should().BeSameAs(settings);
    }

    [Fact]
    public void OnAppearing_InPacks_RefreshesThePacksViewModel()
    {
        var (page, _, _, packs) = CreatePage();
        page.ApplyQueryAttributes(new Dictionary<string, object> { ["section"] = "packs" });

        page.Appear();

        page.Content.Should().BeOfType<ExtensionPacksView>();
        page.BindingContext.Should().BeSameAs(packs);
    }

    [Fact]
    public void ApplyQueryAttributes_PacksSection_SwapsInPacksView()
    {
        var (page, _, _, packs) = CreatePage();

        page.ApplyQueryAttributes(new Dictionary<string, object> { ["section"] = "packs" });

        page.Content.Should().BeOfType<ExtensionPacksView>();
        page.BindingContext.Should().BeSameAs(packs);
        page.Title.Should().Be("העדפות - חבילות הרחבה");
    }

    [Fact]
    public void ApplyQueryAttributes_NoSectionAfterPacks_RestoresTheOverview()
    {
        var (page, overview, settings, _) = CreatePage();
        page.ApplyQueryAttributes(new Dictionary<string, object> { ["section"] = "packs" });

        page.ApplyQueryAttributes(new Dictionary<string, object>());

        page.Content.Should().BeSameAs(overview, "the settings overview returns on the same instance");
        page.BindingContext.Should().BeSameAs(settings);
        page.Title.Should().Be("העדפות");
    }

    [Fact]
    public void ApplyQueryAttributes_NoSectionOnFreshPage_KeepsTheOverviewUntouched()
    {
        var (page, overview, settings, _) = CreatePage();

        page.ApplyQueryAttributes(new Dictionary<string, object>());

        page.Content.Should().BeSameAs(overview);
        page.BindingContext.Should().BeSameAs(settings);
    }

    [Fact]
    public void ApplyQueryAttributes_PacksThenOverviewThenPacks_RoundTrips()
    {
        var (page, _, _, packs) = CreatePage();

        page.ApplyQueryAttributes(new Dictionary<string, object> { ["section"] = "packs" });
        page.ApplyQueryAttributes(new Dictionary<string, object>());
        page.ApplyQueryAttributes(new Dictionary<string, object> { ["section"] = "packs" });

        page.Content.Should().BeOfType<ExtensionPacksView>();
        page.BindingContext.Should().BeSameAs(packs,
            "the same packs view-model is reused — install state survives the round trip");
    }

    [Theory]
    [InlineData(null, false, 0)]
    [InlineData(false, false, 0)]
    [InlineData("true", false, 0)]
    [InlineData(true, true, 0)]
    [InlineData(true, false, 1)]
    public async Task FirstPacksRefresh_ExecutesOnlyTheExplicitDownloadRequest(
        object? startDownload, bool leaveBeforeReady, int expectedDownloads)
    {
        await using var storage = new TestStorage();
        var delivery = new Mock<IPadDeliveryService>();
        var initializing = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        delivery.Setup(d => d.TryGetAssetPathAsync("perushim_notes", It.IsAny<CancellationToken>()))
            .Returns(initializing.Task);
        delivery.Setup(d => d.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        var notes = new PerushimNotesService(delivery.Object, storage.FileSystem.Object);
        var recitation = new RecitationService(storage.FileSystem.Object, new Mock<IPadDeliveryService>().Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var packs = new ExtensionPacksViewModel(notes, recitation, data, new Mock<IAppNavigator>().Object);
        var (page, _, _, _) = CreatePage(packs);

        var query = new Dictionary<string, object> { ["section"] = "packs" };
        if (startDownload is { } explicitDownload)
        {
            query[PreferencesNavigation.StartPerushimDownloadParameter] = explicitDownload;
        }

        page.ApplyQueryAttributes(query);
        var refresh = page.RefreshAsync();
        delivery.Verify(d => d.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()),
            Times.Never, "installation waits for the pack state to load");
        if (leaveBeforeReady)
        {
            page.Disappear();
        }

        initializing.SetResult(null);
        await refresh;
        await page.RefreshAsync();
        delivery.Verify(d => d.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()),
            Times.Exactly(expectedDownloads));
    }
}
