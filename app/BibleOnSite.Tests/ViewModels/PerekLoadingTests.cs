using System.Runtime.ExceptionServices;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Models;
using BibleOnSite.Tests.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Tests.ViewModels;

[Collection("Process environment")]
public class PerekLoadingTests
{
    private sealed class Fixture : IAsyncDisposable
    {
        public TestStorage Storage { get; } = new();
        public Mock<IAppNavigator> Navigator { get; } = new();
        public PerekDataService Data { get; }
        public PerushimNotesService Notes { get; }
        public PerekViewModel Model { get; }
        public SQLite.SQLiteAsyncConnection Bible { get; private set; } = null!;

        public Fixture(IPadDeliveryService? pad = null)
        {
            Data = new PerekDataService(new LocalDatabaseService(Storage.FileSystem.Object));
            Notes = new PerushimNotesService(pad ?? NotesDeliveryTests.Pad().Object, Storage.FileSystem.Object);
            Model = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
                Data, new PerushimCatalogService(Storage.FileSystem.Object),
                Notes, Navigator.Object,
                Storage.FileSystem.Object, null);
        }

        public async Task Initialize(bool notes = true, bool allChapters = false, bool corruptAdjacentBlob = false)
        {
            Bible = await Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.tanah_view.sqlite", PerekDataServiceTests.Schema);
            await Bible.ExecuteAsync("INSERT INTO tanah_sefer VALUES (1,'בראשית','Genesis',1,929)");
            await Bible.ExecuteAsync("WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n < ?) INSERT INTO tanah_perek SELECT n,n,'Header' FROM ids", allChapters ? 929 : 4);
            await Bible.ExecuteAsync("INSERT INTO tanah_pasuk_segment VALUES (1,1,1,'qri'),(2,2,1,'qri'),(3,3,1,'qri')");
            await Bible.ExecuteAsync("INSERT INTO tanah_pasuk_segment_value VALUES (1,'בראשית'),(2,'שני'),(3,'שלישי')");
            if (notes)
            {
                await Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
                    "CREATE TABLE perush (id INTEGER, name TEXT, priority INTEGER)", "INSERT INTO perush VALUES (1,'Rashi',2),(2,'Targum',1)",
                    "CREATE TABLE _metadata (key TEXT,value TEXT)", "INSERT INTO _metadata VALUES ('build_timestamp','100')");
                await Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
                    [.. NotesDbV2.Statements(
                        (1, 1, 1, 0, "first"), (2, 1, 1, 0, "second"), (1, 2, 1, 0, "next"), (99, 2, 1, 0, "unknown")),
                    // Perek 2 keeps its perush index rows but its chapter blob is
                    // not PNB1 — init only checks schema, so the parse throws the
                    // first time the adjacent-perek preload touches it.
                    .. (corruptAdjacentBlob
                        ? new[] { "UPDATE note_blob SET data = X'DEADBEEF' WHERE perek_id = 2" }
                        : Array.Empty<string>()),
                    "INSERT INTO _metadata VALUES ('build_timestamp','100')"]);
            }
        }

        /// <summary>Observes a teardown operation's fault without throwing or swallowing it.</summary>
        private static async Task<Exception?> ObserveFaultAsync(Task operation) =>
            await operation.ContinueWith(
                task => task.Exception?.InnerExceptions.Count == 1
                    ? task.Exception.InnerException
                    : task.Exception,
                CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);

        /// <summary>Picks the teardown failure to surface: both when init and cleanup each failed.</summary>
        internal static Exception? CombineTeardownFailures(Exception? initFailure, Exception? cleanupFailure) =>
            (initFailure, cleanupFailure) switch
            {
                (null, null) => null,
                (not null, not null) => new AggregateException(
                    "Notes init and storage cleanup both failed during teardown.", initFailure, cleanupFailure),
                _ => initFailure ?? cleanupFailure,
            };

        public async ValueTask DisposeAsync()
        {
            // LoadPerushimAsync may leave a kicked notes init in flight — let
            // it settle before the temp storage is deleted underneath it. A
            // missing or rejected pack settles as service state, never as a
            // fault, so an init failure here is a defect: observe it, still
            // free the storage, then surface it so the test fails instead of
            // sinking the error to console output.
            var initFailure = await ObserveFaultAsync(Notes.InitializeAsync());
            var cleanupFailure = await ObserveFaultAsync(Storage.DisposeAsync().AsTask());
            if (CombineTeardownFailures(initFailure, cleanupFailure) is { } failure)
            {
                ExceptionDispatchInfo.Capture(failure).Throw();
            }
        }
    }

    [Fact]
    public async Task Teardown_WhenNotesInitFaults_StillDisposesStorageAndSurfacesTheFailure()
    {
        // A delivery probe that throws is a defect, not a tolerated "no pack"
        // outcome — teardown must let it fail the test instead of logging it away.
        var pad = NotesDeliveryTests.Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("delivery probe down"));
        var fixture = new Fixture(pad.Object);
        await fixture.Initialize(notes: false);
        var root = fixture.Storage.Root;

        var thrown = await fixture.Awaiting(f => f.DisposeAsync().AsTask())
            .Should().ThrowAsync<InvalidOperationException>();

        thrown.WithMessage("*delivery probe down*");
        Directory.Exists(root).Should().BeFalse("storage cleanup must still run on the failure path");
    }

    [Fact]
    public async Task Teardown_WhenNotesInitSettles_RemovesTempStorage()
    {
        var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByPerekIdAsync(1);
        var root = fixture.Storage.Root;

        await fixture.DisposeAsync();

        Directory.Exists(root).Should().BeFalse();
    }

    [Fact]
    public void TeardownFailures_WhenInitAndCleanupBothFail_AggregateBothForDiagnostics()
    {
        var init = new InvalidOperationException("notes init failed");
        var cleanup = new IOException("storage cleanup failed");

        Fixture.CombineTeardownFailures(init, cleanup).Should().BeOfType<AggregateException>()
            .Which.InnerExceptions.Should().Equal([init, cleanup]);
        Fixture.CombineTeardownFailures(init, null).Should().BeSameAs(init);
        Fixture.CombineTeardownFailures(null, cleanup).Should().BeSameAs(cleanup);
        Fixture.CombineTeardownFailures(null, null).Should().BeNull();
    }

    [Fact]
    public async Task OpeningAnotherReader_PreservesThePreviousReadersCommentariesAndSelection()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var original = fixture.Model;
        await original.LoadByPerekIdAsync(1);
        original.ToggleCheckedPerush(1);
        original.Perek!.Pasukim.Single().IsSelected = true;
        var next = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            new PerushimNotesService(NotesDeliveryTests.Pad().Object, fixture.Storage.FileSystem.Object),
            fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        await next.LoadByPerekIdAsync(1);
        next.ToggleCheckedPerush(2);

        next.Perek.Should().NotBeSameAs(original.Perek);
        next.Perek!.Pasukim.Single().PerushNotes.Single().PerushName.Should().Be("Targum");
        original.Perek.Pasukim.Single().PerushNotes.Single().PerushName.Should().Be("Rashi");
        original.Perek.Pasukim.Single().IsSelected.Should().BeTrue();
        next.Perek.Pasukim.Single().IsSelected.Should().BeFalse();
    }

    [Fact]
    public async Task RefreshIllustrations_ReappliesTheSnapshotToEveryRealizedReader()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        IReadOnlyList<PerekIllustration> current =
        [
            PerekIllustrationTests.CreateImage(id: 1, perekId: 1),
            PerekIllustrationTests.CreateImage(id: 10, perekId: 2),
        ];
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            fixture.Notes, fixture.Navigator.Object, fixture.Storage.FileSystem.Object,
            null, null, null, perekId => current.Where(image => image.PerekId == perekId).ToList());

        await vm.LoadByPerekIdAsync(1);
        var first = vm.Perek;
        await vm.LoadByPerekIdAsync(2);
        var second = vm.Perek;
        first.Should().NotBeSameAs(second);
        first!.Illustrations.Select(image => image.Id).Should().Equal(1);
        second!.Illustrations.Select(image => image.Id).Should().Equal(10);

        current =
        [
            PerekIllustrationTests.CreateImage(id: 2, perekId: 1),
            PerekIllustrationTests.CreateImage(id: 20, perekId: 2),
        ];
        vm.RefreshIllustrations();

        first.Illustrations.Select(image => image.Id).Should().Equal(2);
        second.Illustrations.Select(image => image.Id).Should().Equal(20);
    }

    [Fact]
    public async Task ChapterLoad_LoadsVersesAndCommentaries_AndPreservesOnlyAvailableSelections()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(1);
        vm.PerekId.Should().Be(1);
        vm.Perek!.Pasukim.Single().Text.Should().Be("בראשית");
        vm.Perushim.Select(p => p.Id).Should().Equal(2, 1);
        vm.PerushimCount.Should().Be(2);
        vm.HasPerushim.Should().BeTrue();
        vm.PerushimNotesAvailable.Should().BeTrue();
        vm.PerushimCatalogAvailable.Should().BeTrue();
        vm.PerushimEmptyMessage.Should().Be("אין פרשנות לפרק זה");
        vm.ShowDownloadPerushimButton.Should().BeFalse();
        vm.CheckedPerushim = [1, 2];
        await vm.LoadNextCommand.ExecuteAsync(null);
        vm.PerekId.Should().Be(2);
        vm.CheckedPerushim.Should().Equal(1);
        vm.Perushim.Select(p => p.Id).Should().Equal(1);
        vm.Perek!.Pasukim.Single().PerushNotes.Single().NoteContents.Should().BeEmpty("text belongs to realized cells");
        (await vm.Perek.Pasukim.Single().PerushNotes.Single().ContentLoader!()).Should().Equal("next");
        await vm.LoadPreviousCommand.ExecuteAsync(null);
        vm.PerekId.Should().Be(1);
        await vm.LoadPreviousAsync();
        vm.PerekId.Should().Be(1, "the first chapter has no previous chapter");
        await vm.LoadByPerekIdAsync(99);
        vm.PerekId.Should().Be(1, "unknown chapter IDs preserve the current view");
        await vm.LoadByPerekIdAsync(4);
        vm.Perushim.Should().BeEmpty();
        vm.HasPerushim.Should().BeFalse();
        vm.CheckedPerushim.Should().BeEmpty();
    }

    [Fact]
    public async Task OpeningReader_LoadsOnlyTheRequestedChapterBeforePublishingCarousel()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(allChapters: true);
        await fixture.Model.LoadByPerekIdAsync(2);

        fixture.Model.CarouselPerakim.Should().HaveCount(929);
        fixture.Model.CarouselPerakim.Where(perek => perek.Pasukim.Count > 0)
            .Select(perek => perek.PerekId).Should().Equal([2],
                "speculative neighbor loading must not delay opening a search result");

        await fixture.Model.PreloadAdjacentPasukimAsync(2);
        fixture.Model.CarouselPerakim.Single(perek => perek.PerekId == 1).Pasukim.Should().NotBeEmpty();
        fixture.Model.CarouselPerakim.Single(perek => perek.PerekId == 3).Pasukim.Should().NotBeEmpty();
    }

    [Fact]
    public async Task Carousel_PreloadsAdjacentData_AndNavigatesWithoutRebuildingCollection()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(allChapters: true);
        var vm = fixture.Model;
        await vm.InitializeCarouselAsync();
        await vm.LoadByPerekIdAsync(1);
        vm.CarouselPerakim.Should().HaveCount(929);
        // The public (ungated) init path also rebuilds around the shown perek.
        await vm.InitializeCarouselAsync();
        vm.CarouselPerakim.Should().HaveCount(929);
        vm.CurrentCarouselPerek.Should().BeSameAs(vm.Perek);
        var collection = vm.CarouselPerakim;
        await vm.NavigateToPerekAsync(2);
        vm.PerekId.Should().Be(2, "navigation also works before a page subscribes to carousel requests");
        await vm.NavigateToPerekAsync(1);
        var requests = new List<int>();
        vm.NavigationRequested += (_, id) => requests.Add(id);
        await vm.LoadNextAsync();
        vm.PerekId.Should().Be(2);
        requests.Should().Equal(2);
        vm.CarouselPerakim.Should().BeSameAs(collection);
        await vm.NavigateToPerekAsync(99);
        vm.PerekId.Should().Be(99);
        vm.Perushim.Should().BeEmpty();
        await vm.NavigateToPerekAsync(1000);
        vm.PerekId.Should().Be(99);
        await vm.NavigateToPerekAsync(929);
        await vm.LoadNextAsync();
        vm.PerekId.Should().Be(929);
        await vm.PreloadAdjacentPasukimAsync(1);
        await vm.PreloadAdjacentPasukimAsync(929);
        await vm.EnsurePasukimLoadedAsync(fixture.Data.GetPerek(3)!);
        fixture.Data.GetPerek(3)!.Pasukim.Single().Text.Should().Be("שלישי");
    }

    [Fact]
    public async Task Carousel_WhenAdjacentChapterBlobIsCorrupt_SwallowsPreloadFailure()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(allChapters: true, corruptAdjacentBlob: true);
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(1);

        // The per-perek preload wraps each neighbor in its own try — a corrupt
        // chapter blob for perek 2 must be logged away, never fail the sweep.
        await vm.PreloadAdjacentPasukimAsync(1);

        vm.PerekId.Should().Be(1);
    }

    [Fact]
    public async Task ShowPerushForSearch_WhenPerushAlreadyChecked_KeepsTheSelection()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(1);
        vm.ToggleCheckedPerush(1);

        vm.ShowPerushForSearch(1);

        // A perush that is already on screen must not be re-added or disturb
        // the existing inline selection.
        vm.CheckedPerushim.Should().Equal(1);
        vm.InlineCommentaryLimitMessage.Should().Contain("פירושים");
    }

    [Fact]
    public void SavingUnloadedChapterMetadata_DoesNotReplaceLastLearntChapter()
    {
        var preferences = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        preferences.LastLearntPerek = 12;
        var model = new PerekViewModel(preferences, null)
        {
            Perek = new BibleOnSite.Models.Perek
            {
                PerekId = 0, Date = "", HebDate = "", SeferName = "", SeferTanahUsName = "", Tseit = ""
            }
        };
        model.SaveLastLearntPerek();
        preferences.LastLearntPerek.Should().Be(12);
    }

    [Fact]
    public async Task Commentary_WhenPackagesMissing_ClearsPreviousNotesAndShowsDownloadState()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        await fixture.Model.LoadByPerekIdAsync(1);
        fixture.Model.PerushimEmptyMessage.Should().Be("אין קטלוג פירושים");
        // The reader kicked notes init instead of awaiting it — let it settle
        // (nothing is deliverable), then re-check like the page's hook does.
        await fixture.Notes.InitializeAsync();
        await fixture.Model.LoadPerushimAsync(1);
        fixture.Model.PerushimNotesPending.Should().BeFalse();
        fixture.Model.PerushimCatalogAvailable = true;
        fixture.Model.PerushimEmptyMessage.Should().Be("להוריד פירושים");
        fixture.Model.ShowDownloadPerushimButton.Should().BeTrue();
        fixture.Model.Perushim.Should().BeEmpty();
        fixture.Model.Perek!.Pasukim.Single().PerushNotes.Should().BeEmpty();
        await fixture.Model.PreloadAdjacentPasukimAsync(2);
    }

    [Fact]
    public async Task ChapterLoad_WhileNotesPackMaterializes_ShowsPendingAndLoadsWhenItLands()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        await fixture.Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
            "CREATE TABLE perush (id INTEGER, name TEXT, priority INTEGER)", "INSERT INTO perush VALUES (1,'Rashi',2),(2,'Targum',1)",
            "CREATE TABLE _metadata (key TEXT,value TEXT)", "INSERT INTO _metadata VALUES ('build_timestamp','100')");
        // The delivered pack is bundled but not copied locally yet — awaiting
        // its materialization on the reader path was the #2430 startup stall.
        await fixture.Storage.BundleDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
            [.. NotesDbV2.Statements((1, 1, 1, 0, "first"), (2, 1, 1, 0, "second")),
            "INSERT INTO _metadata VALUES ('build_timestamp','100')"]);

        await fixture.Model.LoadByPerekIdAsync(1);

        fixture.Model.PerushimNotesPending.Should().BeTrue();
        fixture.Model.PerushimNotesAvailable.Should().BeFalse();
        fixture.Model.Perushim.Should().BeEmpty();
        fixture.Model.ShowDownloadPerushimButton.Should().BeFalse();
        fixture.Model.PerushimEmptyMessage.Should().Be("טוען פירושים...");
        fixture.Model.Perek!.Pasukim.Single().PerushNotes.Should().BeEmpty();

        // The kicked materialization settles; the availability re-check (the
        // page's OperationCompleted hook) then loads the landed perushim.
        await fixture.Notes.InitializeAsync();
        await fixture.Model.LoadPerushimAsync(1);

        fixture.Model.PerushimNotesPending.Should().BeFalse();
        fixture.Model.PerushimNotesAvailable.Should().BeTrue();
        fixture.Model.Perushim.Select(p => p.Name).Should().Equal("Targum", "Rashi");
    }

    [Fact]
    public async Task Today_LoadsDataBeforeSelectingChapter_AndAvoidsRedundantNavigation()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        await fixture.Model.LoadTodayCommand.ExecuteAsync(null);
        fixture.Model.PerekId.Should().Be(fixture.Data.GetTodaysPerekId());
        var current = fixture.Model.Perek;
        await fixture.Model.LoadTodayAsync();
        fixture.Model.Perek.Should().BeSameAs(current);
    }

    [Fact]
    public async Task Preload_WhenNotesQueryFails_StillLoadsAdjacentVerses()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByPerekIdAsync(1);
        // Chapter 20 is outside the initial preload buffer.
        var notes = new SQLite.SQLiteAsyncConnection(Path.Join(fixture.Storage.Root, "sefaria-dump-5784-sivan-4.perushim_notes.sqlite"));
        await notes.ExecuteAsync("DROP TABLE note_blob");
        await fixture.Model.PreloadAdjacentPasukimAsync(20);
        fixture.Model.PerekId.Should().Be(1);
        fixture.Model.CarouselPerakim.Should().HaveCount(4);
    }

    [Fact]
    public async Task LoadPerushimAsync_WhenSyntheticPerushimEnabled_UsesSyntheticDataAndSkipsServices()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(1);
        var previous = Environment.GetEnvironmentVariable("BIBLE_E2E_PERUSHIM");
        Environment.SetEnvironmentVariable("BIBLE_E2E_PERUSHIM", "1");
        try
        {
            await vm.LoadPerushimAsync(1);

            vm.Perushim.Select(p => p.Id).Should().OnlyContain(id => id < 0);
            vm.PerushimCatalogAvailable.Should().BeTrue();
            vm.PerushimNotesAvailable.Should().BeTrue();
        }
        finally
        {
            Environment.SetEnvironmentVariable("BIBLE_E2E_PERUSHIM", previous);
        }
    }

    [Fact]
    public async Task StalePerushimLoad_ForAPerekAlreadyLeft_DoesNotOverwriteCurrentPerek()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(2);
        vm.CheckedPerushim = [1];
        await vm.LoadPerushimAsync(2);

        // A swipe away from perek 1 left its load in flight; it completes after perek 2 is on screen.
        await vm.LoadPerushimAsync(1);

        vm.Perushim.Select(p => p.Id).Should().Equal(1);
        vm.Perek!.Pasukim.Single().PerushNotes.Single().NoteContents.Should().BeEmpty("text belongs to realized cells");
        (await vm.Perek.Pasukim.Single().PerushNotes.Single().ContentLoader!()).Should().Equal("next");
    }

    [Fact]
    public async Task LoadPerushim_BeforeAnyPerekIsShown_IsNotTreatedAsStale()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        await fixture.Model.LoadPerushimAsync(1);

        fixture.Model.Perushim.Select(p => p.Name).Should().Equal("Targum", "Rashi");
    }

    private sealed class UiContext : SynchronizationContext
    {
        public override void Post(SendOrPostCallback d, object? state) => ThreadPool.QueueUserWorkItem(_ =>
        {
            SetSynchronizationContext(this);
            d(state);
        });
    }

    [Fact]
    public async Task PreloadAdjacentPasukim_AssignsBoundPasukimOnTheCallersContext()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(allChapters: true);
        await fixture.Model.LoadByPerekIdAsync(1);
        var adjacent = fixture.Model.CarouselPerakim.Single(perek => perek.PerekId == 3);
        adjacent.Pasukim = [];
        SynchronizationContext? assignedOn = null;
        adjacent.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(Perek.Pasukim))
            {
                assignedOn = SynchronizationContext.Current;
            }
        };

        var previous = SynchronizationContext.Current;
        var ui = new UiContext();
        SynchronizationContext.SetSynchronizationContext(ui);
        try
        {
            await fixture.Model.PreloadAdjacentPasukimAsync(2);
        }
        finally
        {
            SynchronizationContext.SetSynchronizationContext(previous);
        }

        adjacent.Pasukim.Single().Text.Should().Be("שלישי");
        fixture.Data.GetPerek(3)!.Pasukim.Should().BeEmpty("each navigation-stack reader owns its bound verse state");
        assignedOn.Should().BeSameAs(ui, "carousel cells bind Pasukim, so it must not change on a background thread");
    }

    /// <summary>
    /// A data service whose stages can be made to never complete — the same
    /// shape as the wedged resource probe / queued query behind the iOS
    /// reader hang (issue #2084).
    /// </summary>
    private sealed class StallingPerekDataService : PerekDataService
    {
        private readonly TaskCompletionSource<List<Pasuk>> _neverPasukim = new();
        private readonly TaskCompletionSource<bool> _neverLoad = new();
        public int PasukimCalls { get; private set; }
        public int StallPasukimCalls { get; set; } = int.MaxValue;
        public int StallPasukimFromCall { get; set; } = int.MaxValue;
        public bool StallLoad { get; set; }

        public StallingPerekDataService(LocalDatabaseService database) : base(database) { }

        public override Task LoadAsync() => StallLoad ? _neverLoad.Task : base.LoadAsync();

        public override Task<List<Pasuk>> LoadPasukimAsync(int perekId)
        {
            PasukimCalls++;
            if (PasukimCalls <= StallPasukimCalls || PasukimCalls >= StallPasukimFromCall)
            {
                return _neverPasukim.Task;
            }

            // Non-stalled calls must stay well inside the deliberately tiny
            // 50 ms attempt budget even while the full test host is under load.
            // Hitting SQLite here made the timeout assertions dependent on
            // machine scheduling rather than on the supersession behavior.
            return Task.FromResult(new List<Pasuk> { new() { PasukNum = 1, Text = "בראשית" } });
        }

        /// <summary>Lets a stalled pasukim query finally return — the late unblock a timed-out attempt sees.</summary>
        public void ReleasePasukim(List<Pasuk> pasukim) => _neverPasukim.TrySetResult(pasukim);

        /// <summary>Fails a stalled pasukim query late — the detached attempt faults after it was abandoned.</summary>
        public void FaultPasukim(Exception error) => _neverPasukim.TrySetException(error);
    }

    private static PerekViewModel StallingReader(Fixture fixture, StallingPerekDataService data)
    {
        var model = new PerekViewModel(
            PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            new PerushimNotesService(NotesDeliveryTests.Pad().Object, fixture.Storage.FileSystem.Object),
            fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        model.LoadAttemptTimeout = TimeSpan.FromMilliseconds(50);
        return model;
    }

    [Fact]
    public async Task ChapterLoad_WhenAStageStalls_TimesOutAndReportsTheStallStage()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object));
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 1;

        var thrown = await vm.Awaiting(m => m.LoadByPerekIdAsync(1)).Should().ThrowAsync<TimeoutException>();

        thrown.Which.Message.Should().Contain("pasukim");
        vm.LoadStage.Should().Be("pasukim");
        vm.Perek.Should().BeNull("the stalled stage precedes SetPerek");
    }

    [Fact]
    public async Task ChapterLoad_WhenEveryAttemptStalls_RetriesBeforeSurfacingFailure()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object));
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 2;

        await vm.Awaiting(m => m.LoadByPerekIdAsync(1)).Should().ThrowAsync<TimeoutException>();

        data.PasukimCalls.Should().Be(2, "each timed-out attempt re-enters the stalled stage");
    }

    [Fact]
    public async Task ChapterLoad_WhenAStallClears_RetryCompletesTheLoad()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 1,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);

        await vm.LoadByPerekIdAsync(1);

        vm.PerekId.Should().Be(1);
        vm.Perek!.Pasukim.Single().Text.Should().Be("בראשית");
        vm.LoadStage.Should().Be("loaded");
        data.PasukimCalls.Should().BeGreaterThan(1, "the first attempt stalled and the retry re-ran the stage");
    }

    [Fact]
    public async Task ChapterLoad_WhenDataServiceStalls_TimesOutAtDataServiceStage()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallLoad = true,
        };
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 1;

        var thrown = await vm.Awaiting(m => m.LoadByPerekIdAsync(1)).Should().ThrowAsync<TimeoutException>();

        thrown.Which.Message.Should().Contain("data-service");
        data.PasukimCalls.Should().Be(0);
        vm.Perek.Should().BeNull();
    }

    [Fact]
    public async Task ChapterLoad_WhenSupersededByNewerLoad_ReportsNoErrorAndKeepsTheNewerPerek()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 1,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 1;

        // The stalled call is superseded before its timeout surfaces — it must
        // not throw over the newer load that now owns the reader, and it must
        // report the supersession so page continuations skip their landing.
        var superseded = vm.LoadByPerekIdAsync(1);
        var newerStamp = await vm.LoadByPerekIdAsync(2);
        (await superseded).Should().BeNull("a superseded load reports null so callers skip post-load actions");
        newerStamp.Should().Be(vm.ReaderLoadStamp, "the owning load returns the live stamp");

        vm.PerekId.Should().Be(2);
    }

    [Fact]
    public async Task ChapterLoad_WhenTimedOutAttemptCompletesLate_DoesNotOverwriteNewerNavigation()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 1,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 1;

        await vm.Awaiting(m => m.LoadByPerekIdAsync(1)).Should().ThrowAsync<TimeoutException>();
        vm.Perek.Should().BeNull();

        // A newer navigation supersedes the abandoned call and wins the reader.
        await vm.LoadByPerekIdAsync(2);
        vm.PerekId.Should().Be(2);
        vm.LoadStage.Should().Be("loaded");

        // The abandoned attempt's stalled query finally returns — its late
        // writes must not replace the newer perek or the load-stage marker.
        data.ReleasePasukim([]);
        await Task.Delay(200);

        vm.PerekId.Should().Be(2);
        vm.LoadStage.Should().Be("loaded");
    }

    /// <summary>Waits until the load pipeline reports the given stage.</summary>
    private static async Task WaitForStageAsync(PerekViewModel vm, string stage)
    {
        for (var i = 0; i < 1000 && vm.LoadStage != stage; i++)
        {
            await Task.Delay(5);
        }
        vm.LoadStage.Should().Be(stage);
    }

    [Fact]
    public async Task ChapterLoad_WhenAbandonedAttemptUnblocksAfterItsRetry_DropsItsLateWrites()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 1,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);

        // Attempt 1 stalls at pasukim and is abandoned; the retry loads for real.
        await vm.LoadByPerekIdAsync(1);
        vm.PerekId.Should().Be(1);
        vm.Perek!.Pasukim.Single().Text.Should().Be("בראשית");
        vm.LoadStage.Should().Be("loaded");

        // The abandoned attempt unblocks late, inside the SAME call — only its
        // attempt stamp lost currency — so its released pasukim and stage marks
        // must not touch the state the retry already produced.
        data.ReleasePasukim([]);
        await Task.Delay(200);

        vm.PerekId.Should().Be(1);
        vm.Perek!.Pasukim.Should().NotBeEmpty("the stale attempt's released data must not reach the bound perek");
        vm.LoadStage.Should().Be("loaded");
    }

    [Fact]
    public async Task ChapterLoad_WhenSupersededDuringPerushim_DropsTheRemainingStages()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        // Park the load inside LoadPerushimAsync by gating the packaged catalog open.
        var catalogGate = new TaskCompletionSource<Stream>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Storage.FileSystem
            .Setup(f => f.OpenAppPackageFileAsync("sefaria-dump-5784-sivan-4.perushim_catalog.sqlite"))
            .Returns(catalogGate.Task);
        var vm = fixture.Model;

        var load = vm.LoadByPerekIdAsync(1);
        await WaitForStageAsync(vm, "perushim");

        // A newer navigation supersedes the call while it waits on the catalog.
        vm.InvalidatePendingLoads();
        catalogGate.SetException(new FileNotFoundException("gone"));
        await load;

        vm.PerekId.Should().Be(1, "SetPerek already landed before the park");
        vm.LoadStage.Should().Be("perushim", "the stale attempt dropped before the carousel and loaded marks");
        vm.CarouselPerakim.Should().BeEmpty("the superseded attempt must not build the carousel");
    }

    [Fact]
    public async Task ChapterLoad_WhenNeighborQueriesStall_StillPublishesTheRequestedChapter()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 0,
            StallPasukimFromCall = 2,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);

        // Carousel metadata no longer waits for speculative neighbor queries.
        // The old eager-loading path stalls here even though chapter 1 is ready.
        await vm.LoadByPerekIdAsync(1).WaitAsync(TimeSpan.FromSeconds(1));

        vm.LoadStage.Should().Be("loaded");
        vm.CurrentCarouselPerek!.PerekId.Should().Be(1);
        vm.CarouselPerakim.Should().HaveCount(4);
        data.PasukimCalls.Should().Be(1);
    }

    [Fact]
    public async Task ChapterLoad_WhenStaleAttemptFailsLate_ObservesTheError()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object))
        {
            StallPasukimCalls = 1,
        };
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        vm.LoadMaxAttempts = 1;

        await vm.Awaiting(m => m.LoadByPerekIdAsync(1)).Should().ThrowAsync<TimeoutException>();

        // The abandoned query faults late — the detached-attempt observer must
        // swallow it into the log instead of leaving an unobserved exception.
        data.FaultPasukim(new InvalidOperationException("late failure"));
        await Task.Delay(200);

        vm.Perek.Should().BeNull();
    }

    [Fact]
    public async Task LoadPerushimAsync_WhenNotesMissingAndPerekMovedOn_KeepsCurrentPerushimState()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var vm = fixture.Model;
        await vm.LoadByPerekIdAsync(2);
        vm.CheckedPerushim = [1];

        // A stale perushim load for a perek already left must not wipe the
        // commentary state of the perek now on screen.
        await vm.LoadPerushimAsync(1);

        vm.CheckedPerushim.Should().Equal(1);
        vm.PerushimCatalogAvailable.Should().BeFalse();
        vm.PerushimNotesAvailable.Should().BeFalse();
    }

    [Fact]
    public async Task EnsurePasukimLoaded_WhenQueryStalls_ReturnsAfterTimeoutInsteadOfHanging()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize(notes: false);
        var data = new StallingPerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object));
        await data.LoadAsync();
        var vm = StallingReader(fixture, data);
        var perek = data.GetPerek(1)!;

        await vm.Awaiting(m => m.EnsurePasukimLoadedAsync(perek)).Should().NotThrowAsync();

        perek.Pasukim.Should().BeEmpty();
        data.PasukimCalls.Should().Be(1);
    }

    [Fact]
    public async Task LoadPerushim_ReusesTheCacheWarmedByAdjacentPreload()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        await fixture.Model.LoadByPerekIdAsync(2);
        // Warms _perushimPreloadCache for the neighboring perakim, then loads
        // the current perek's perushim from that cache instead of re-querying.
        await fixture.Model.PreloadAdjacentPasukimAsync(2);
        await fixture.Model.PreloadAdjacentPasukimAsync(2); // alreadyCached arm
        await fixture.Model.LoadPerushimAsync(2);

        fixture.Model.Perushim.Select(p => p.Name).Should().Contain("Rashi");
    }

    [Fact]
    public async Task LoadPerushimAsync_DecoratesPerushimWithStoredReadingMetrics()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        // The #2607 pack generation adds the perush metric table — a stored
        // row becomes the sheet badge; a perush without a row stays badgeless.
        await fixture.Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
            "CREATE TABLE tanah_perush_metric (perush_id INTEGER NOT NULL, perek_id INTEGER NOT NULL, " +
            "word_count INTEGER, estimated_seconds INTEGER, words_per_minute INTEGER NOT NULL, " +
            "calc_version INTEGER NOT NULL, source_hash TEXT NOT NULL, computed_at TEXT NOT NULL DEFAULT '', " +
            "PRIMARY KEY (perush_id, perek_id))",
            "INSERT INTO tanah_perush_metric VALUES (1, 1, 120, 33, 220, 1, 'h1', '')",
            "CREATE TABLE tanah_note_metric (perush_id INTEGER NOT NULL, perek_id INTEGER NOT NULL, " +
            "pasuk INTEGER NOT NULL, note_idx INTEGER NOT NULL, word_count INTEGER NOT NULL, " +
            "cumulative_words INTEGER NOT NULL, calc_version INTEGER NOT NULL, source_hash TEXT NOT NULL, " +
            "PRIMARY KEY (perush_id, perek_id, pasuk, note_idx))",
            "INSERT INTO tanah_note_metric VALUES (1, 1, 1, 0, 120, 120, 1, 'h1')");
        var vm = fixture.Model;

        await vm.LoadByPerekIdAsync(1);

        vm.Perushim.Select(p => p.Id).Should().Equal(2, 1);
        var rashi = vm.Perushim.Single(p => p.Id == 1);
        rashi.ReadingMetric.Should().NotBeNull();
        rashi.ReadingMetric!.WordCount.Should().Be(120);
        rashi.ReadingMetric.EstimatedSeconds.Should().Be(33);
        rashi.ReadingTimeBadge.Should().NotBeNullOrEmpty();
        vm.Perushim.Single(p => p.Id == 2).ReadingMetric.Should().BeNull("no stored row — the badge hides");

        vm.ToggleCheckedPerush(1);
        var renderedRashi = vm.Perek!.Pasukim.Single().PerushNotes.Single(note => note.PerushId == 1);
        renderedRashi.ReadingMetric.Should().BeSameAs(rashi.ReadingMetric,
            "the rendered inline perush row carries the same stored metric as its picker row");
        renderedRashi.ReadingTimeBadge.Should().Be("זמן קריאה משוער: פחות מדקה");
        vm.HasPerushReadingProgress.Should().BeTrue(
            "the same batched notes-pack read carries the ordered note units behind the progress hairline");
        vm.RefreshReadingProgressContentEnd(contentEndVisible: true);
        vm.PerushReadingProgress.Should().Be(1);
    }

    /// <summary>
    /// A notes service whose first batched perush-metric read pauses mid-flight,
    /// so a test can move the perek on — or fire a newer same-perek reload —
    /// while the first load's decoration await is suspended.
    /// </summary>
    private sealed class GatedMetricsNotesService(
        IPadDeliveryService pad, Microsoft.Maui.Storage.IFileSystem fileSystem)
        : PerushimNotesService(pad, fileSystem)
    {
        private int _calls;

        public TaskCompletionSource<int> MetricsEntered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<IReadOnlyDictionary<int, ReadingMetric>> MetricsResult { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override Task<IReadOnlyDictionary<int, ReadingMetric>> GetPerushMetricsForPerekAsync(int perekId)
        {
            // Only the first metric read parks — a superseding reload must be
            // able to complete while the parked load still waits.
            if (Interlocked.Increment(ref _calls) == 1)
            {
                MetricsEntered.TrySetResult(perekId);
                return MetricsResult.Task;
            }
            return base.GetPerushMetricsForPerekAsync(perekId);
        }
    }

    private static Perek BarePerek(int perekId) => new()
    {
        PerekId = perekId, Date = "", HebDate = "", SeferName = "", SeferTanahUsName = "", Tseit = ""
    };

    [Fact]
    public async Task LoadPerushimAsync_WhenNavigationInvalidatesAQueuedChapterRead_KeepsPublishedState()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Notes.InitializeAsync();
        var catalog = new PerushimCatalogService(fixture.Storage.FileSystem.Object);
        await catalog.InitializeAsync();
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, catalog, fixture.Notes, fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        vm.Perek = BarePerek(1);
        vm.CheckedPerushim = [42];
        var published = vm.Perushim;
        var checkedIds = vm.CheckedPerushim;
        var connection = (await fixture.Notes.GetSearchConnectionAsync())!;
        using var release = new ManualResetEventSlim();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var blocker = connection.RunInTransactionAsync(_ =>
        {
            entered.SetResult();
            release.Wait(TestContext.Current.CancellationToken);
        });
        await entered.Task;
        Task load;
        try
        {
            load = vm.LoadPerushimAsync(1);
            load.IsCompleted.Should().BeFalse("the chapter read is queued behind the held SQLite connection");
            vm.InvalidatePendingLoads();
        }
        finally
        {
            release.Set();
        }
        await blocker;
        await load;

        vm.Perushim.Should().BeSameAs(published);
        vm.CheckedPerushim.Should().BeSameAs(checkedIds);
    }

    [Fact]
    public async Task LoadPerushimAsync_WhenPerekMovesOnDuringMetricRead_DiscardsTheLoad()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var gated = new GatedMetricsNotesService(NotesDeliveryTests.Pad().Object, fixture.Storage.FileSystem.Object);
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            gated, fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        vm.Perek = BarePerek(1);

        var load = vm.LoadPerushimAsync(1);
        await gated.MetricsEntered.Task;

        // The swipe lands while the metric read is suspended — publishing
        // perek 1's perushim now would clobber perek 2's reader.
        vm.Perek = BarePerek(2);
        gated.MetricsResult.SetResult(new Dictionary<int, ReadingMetric>
        {
            [1] = new() { WordCount = 120, EstimatedSeconds = 33, WordsPerMinute = 220, CalcVersion = 1, SourceHash = "h1" }
        });
        await load;

        vm.Perushim.Should().BeEmpty("a stale load discards its results before publication");
    }

    [Fact]
    public async Task LoadPerushimAsync_WhenASamePerekReloadSupersedes_DropsTheOlderLoadsWrites()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var gated = new GatedMetricsNotesService(NotesDeliveryTests.Pad().Object, fixture.Storage.FileSystem.Object);
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            gated, fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        var pasuk = new Pasuk { PasukNum = 1, Text = "בראשית" };
        var perek = BarePerek(1);
        perek.Pasukim = [pasuk];
        vm.Perek = perek;

        // Load #1 suspends inside the batched metric read.
        var stale = vm.LoadPerushimAsync(1);
        await gated.MetricsEntered.Task;

        // The post-upgrade notes materialization completing (the page's
        // OperationCompleted hook) or a carousel resnap fires a second load
        // for the SAME perek — it must own publication from here on (#3310).
        await vm.LoadPerushimAsync(1);
        var perushim = vm.Perushim;
        perushim.Select(p => p.Id).Should().Equal(2, 1);

        // The user selects תרגום (id 2) — the reported crash step.
        vm.ToggleCheckedPerush(2);
        var checkedList = vm.CheckedPerushim;
        checkedList.Should().Equal(2);
        pasuk.PerushNotes.Should().HaveCount(1);
        var notes = pasuk.PerushNotes;

        // Load #1 finally resumes — a superseded same-perek load must not
        // republish the catalog, the checked ids or the pasuk note rows over
        // the state the newer load and the user selection just produced.
        gated.MetricsResult.SetResult(new Dictionary<int, ReadingMetric>());
        await stale;

        vm.Perushim.Should().BeSameAs(perushim,
            "the superseded load must not swap the bound perushim list");
        vm.CheckedPerushim.Should().BeSameAs(checkedList,
            "the superseded load must not rewrite the user's selection list");
        pasuk.PerushNotes.Should().BeSameAs(notes,
            "the superseded load must not touch the visible note rows");
        pasuk.VisiblePerushNotes.Should().HaveCount(1);
    }

    [Fact]
    public async Task LoadPerushimAsync_WhenUserSelectsDuringInFlightLoad_KeepsOnlyRenderableChecks()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        var gated = new GatedMetricsNotesService(NotesDeliveryTests.Pad().Object, fixture.Storage.FileSystem.Object);
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            fixture.Data, new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            gated, fixture.Navigator.Object, fixture.Storage.FileSystem.Object, null);
        var pasuk = new Pasuk { PasukNum = 1, Text = "בראשית" };
        var perek = BarePerek(1);
        perek.Pasukim = [pasuk];
        vm.Perek = perek;

        var load = vm.LoadPerushimAsync(1);
        await gated.MetricsEntered.Task;

        // The user checks תרגום while the load is still parked at the metric
        // read — and a stale sheet row fires an id this perek has no notes
        // for, which nothing can ever render.
        vm.ToggleCheckedPerush(2);
        vm.ToggleCheckedPerush(42);
        vm.CheckedPerushim.Should().Equal(2, 42);

        gated.MetricsResult.SetResult(new Dictionary<int, ReadingMetric>());
        await load;

        vm.Perushim.Select(p => p.Id).Should().Equal(2, 1);
        vm.CheckedPerushim.Should().Equal(new[] { 2 },
            "publication keeps the mid-flight selection but drops checks that can never render");
        pasuk.PerushNotes.Single().PerushId.Should().Be(2);
        pasuk.VisiblePerushNotes.Should().HaveCount(1);
    }
}
