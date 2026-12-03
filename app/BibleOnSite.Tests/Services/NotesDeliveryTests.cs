using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using Microsoft.Maui.ApplicationModel;
using Microsoft.Maui.Devices;

namespace BibleOnSite.Tests.Services;

public class NotesDeliveryTests
{
    private const string DbName = "sefaria-dump-5784-sivan-4.perushim_notes.sqlite";
    private static PerushimNotesService Create(TestStorage storage, Mock<IPadDeliveryService>? pad = null)
    {
        pad ??= Pad();
        var device = new Mock<IDeviceInfo>();
        device.SetupGet(d => d.Platform).Returns(DevicePlatform.Android);
        device.SetupGet(d => d.VersionString).Returns("15");
        var app = new Mock<IAppInfo>();
        app.SetupGet(a => a.VersionString).Returns("1.2.3");
        app.SetupGet(a => a.BuildString).Returns("123");
        return new PerushimNotesService(pad.Object, storage.FileSystem.Object, device.Object, app.Object);
    }

    public static Mock<IPadDeliveryService> Pad()
    {
        var pad = new Mock<IPadDeliveryService>();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync((string?)null);
        pad.Setup(p => p.GetDeliveryDiagnosticsAsync(It.IsAny<string>())).ReturnsAsync(["delivery status"]);
        return pad;
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task BundledDatabase_IsCopiedAndQueried_DuringInitializeOrDownload(bool download)
    {
        await using var storage = new TestStorage();
        await storage.BundleDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "bundled note")));
        var service = Create(storage);
        if (download)
        {
            (await service.TryDownloadNotesAsync(cancellationToken: TestContext.Current.CancellationToken)).Should().BeTrue();
        }
        else
        {
            await service.InitializeAsync();
        }
        service.IsAvailable.Should().BeTrue();
        var notes = await service.LoadNotesForPerekAsync(1, new Dictionary<int, Perush>());
        notes.Single().NoteContent.Should().Be("bundled note");
        (await service.GetPerushIdsForPerekAsync(99)).Should().BeEmpty();
    }

    [Fact]
    public async Task Diagnostics_ReportsLocalAndDeliveryState_AndIncludesMetadata()
    {
        await using var storage = new TestStorage();
        await storage.CreateDatabaseAsync(DbName,
            [.. NotesDbV2.Statements(), "INSERT INTO _metadata VALUES ('build_timestamp','1234')"]);
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(storage.Root);
        var report = await Create(storage, pad).GetDiagnosticsAsync();
        report.Should().Contain("Platform: Android (15)").And.Contain("App: 1.2.3 build 123")
            .And.Contain("IsAvailable: True").And.Contain("Local DB build_timestamp: 1234")
            .And.Contain("PAD file at root: True").And.Contain("PAD file in assets/: False")
            .And.Contain("delivery status").And.Contain("App package has notes file: False");
    }

    [Fact]
    public async Task Diagnostics_WhenUnavailable_ReportsMissingDataAndDeliveryFailure()
    {
        await using var storage = new TestStorage();
        var pad = Pad();
        pad.Setup(p => p.GetDeliveryDiagnosticsAsync(It.IsAny<string>())).ThrowsAsync(new IOException("store down"));
        var service = Create(storage, pad);
        var report = await service.GetDiagnosticsAsync();
        report.Should().Contain("IsAvailable: False").And.Contain("NotesMissing: True")
            .And.Contain("Delivery path: (null)").And.Contain("Delivery diagnostics error: IOException: store down");
        (await service.GetPerushIdsForPerekAsync(1)).Should().BeEmpty();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Diagnostics_WhenDeliveryPathThrows_StillProducesSupportReport(bool localDatabaseExists)
    {
        await using var storage = new TestStorage();
        if (localDatabaseExists)
        {
            await storage.CreateDatabaseAsync(DbName, NotesDbV2.Statements());
        }
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new IOException("store unavailable"));

        var report = await Create(storage, pad).GetDiagnosticsAsync();

        report.Should().Contain("Delivery path error: IOException: store unavailable")
            .And.Contain("delivery status").And.Contain($"IsAvailable: {localDatabaseExists}");
        if (!localDatabaseExists)
        {
            report.Should().Contain("Initialization error: IOException: store unavailable");
        }
    }

    [Fact]
    public async Task Diagnostics_RecognizesBundledNotes_AndLegacyMissingMetadata()
    {
        await using var storage = new TestStorage();
        await storage.BundleDatabaseAsync(DbName, NotesDbV2.Statements());
        var report = await Create(storage).GetDiagnosticsAsync();
        report.Should().Contain("App package has notes file: True").And.Contain("Local DB build_timestamp: 0");
    }

    [Theory]
    [InlineData("invalid")] [InlineData(null)]
    public async Task Upgrade_WithInvalidOrMissingTimestamp_KeepsLocalData(string? timestamp)
    {
        await using var local = new TestStorage();
        await using var remote = new TestStorage();
        await local.CreateDatabaseAsync(DbName,
            [.. NotesDbV2.Statements(), "INSERT INTO _metadata VALUES ('build_timestamp','100')"]);
        var remoteDb = await remote.CreateDatabaseAsync(DbName, "CREATE TABLE _metadata (key TEXT, value TEXT)");
        if (timestamp != null)
        {
            await remoteDb.ExecuteAsync("INSERT INTO _metadata VALUES ('build_timestamp',?)", timestamp);
        }
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(remote.Root);
        var service = Create(local, pad);
        await service.InitializeAsync();
        service.IsAvailable.Should().BeTrue();
        (await service.GetDiagnosticsAsync()).Should().Contain("Local DB build_timestamp: 100");
    }

    [Fact]
    public async Task Upgrade_WhenDeliveryThrows_KeepsLocalDatabaseAvailable()
    {
        await using var storage = new TestStorage();
        await storage.CreateDatabaseAsync(DbName, NotesDbV2.Statements());
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ThrowsAsync(new IOException("store down"));
        var service = Create(storage, pad);
        await service.InitializeAsync();
        service.IsAvailable.Should().BeTrue();
    }

    [Fact]
    public async Task Upgrade_WhenPackDirectoryHasNoDatabase_KeepsLocalNotes()
    {
        await using var local = new TestStorage();
        await using var remote = new TestStorage();
        await local.CreateDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "local note")));
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(remote.Root);
        var service = Create(local, pad);
        var notes = await service.LoadNotesForPerekAsync(1, new Dictionary<int, Perush>());
        notes.Single().NoteContent.Should().Be("local note");
        service.IsAvailable.Should().BeTrue();
    }

    [Fact]
    public async Task Initialize_CopiesAlreadyDeliveredDatabaseFromAssetsSubfolder()
    {
        await using var storage = new TestStorage();
        await using var remote = new TestStorage();
        Directory.CreateDirectory(Path.Join(remote.Root, "assets"));
        var db = await remote.CreateDatabaseAsync(Path.Join("assets", DbName), NotesDbV2.Statements());
        await db.CloseAsync();
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(remote.Root);
        var service = Create(storage, pad);
        await service.InitializeAsync();
        service.IsAvailable.Should().BeTrue();
        File.Exists(Path.Join(storage.Root, DbName)).Should().BeTrue();
        await service.CloseConnectionForTestingAsync();
    }

    [Fact]
    public async Task Upgrade_ReadsDeliveredDatabaseFromAssetsSubfolder_AndPublishesNewNotes()
    {
        await using var local = new TestStorage();
        await using var remote = new TestStorage();
        var localDb = await local.CreateDatabaseAsync(DbName,
            [.. NotesDbV2.Statements(), "INSERT INTO _metadata VALUES ('build_timestamp','100')"]);
        await localDb.CloseAsync();
        Directory.CreateDirectory(Path.Join(remote.Root, "assets"));
        var remoteDb = await remote.CreateDatabaseAsync(Path.Join("assets", DbName),
            [.. NotesDbV2.Statements((1, 1, 1, 0, "upgraded")), "INSERT INTO _metadata VALUES ('build_timestamp','200')"]);
        await remoteDb.CloseAsync();
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(remote.Root);
        var service = Create(local, pad);
        var notes = await service.LoadNotesForPerekAsync(1, new Dictionary<int, Perush>());
        notes.Single().NoteContent.Should().Be("upgraded");
        (await service.GetDiagnosticsAsync()).Should().Contain("Local DB build_timestamp: 200");
    }

    [Fact]
    public async Task Diagnostics_WhenLocalDatabaseIsCorrupt_ReportsItWasSwept()
    {
        await using var storage = new TestStorage();
        await File.WriteAllTextAsync(Path.Join(storage.Root, DbName), "not a sqlite database", TestContext.Current.CancellationToken);
        var service = Create(storage);
        var report = await service.GetDiagnosticsAsync();
        report.Should().Contain("NotesMissing: True").And.Contain("Local DB exists: False",
            "an unqueryable file is rejected and removed rather than left on the device");
    }

    [Fact]
    public async Task Initialize_WhenPadCopyFails_FallsBackToBundledPackage()
    {
        await using var storage = new TestStorage();
        await storage.BundleDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "bundled note")));
        await using var remote = new TestStorage();
        var remoteDb = await remote.CreateDatabaseAsync(DbName, NotesDbV2.Statements());
        await remoteDb.CloseAsync();
        await using var exclusive = new FileStream(Path.Join(remote.Root, DbName), FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(remote.Root);
        var service = Create(storage, pad);
        await service.InitializeAsync();
        service.IsAvailable.Should().BeTrue();
        var notes = await service.LoadNotesForPerekAsync(1, new Dictionary<int, Perush>());
        notes.Single().NoteContent.Should().Be("bundled note");
    }

    [Fact]
    public async Task Download_WhenPackageAccessFails_ReturnsFalse()
    {
        await using var storage = new TestStorage();
        storage.FileSystem.Setup(f => f.OpenAppPackageFileAsync(It.IsAny<string>())).ThrowsAsync(new IOException("package unreadable"));
        (await Create(storage).TryDownloadNotesAsync(cancellationToken: TestContext.Current.CancellationToken)).Should().BeFalse();
    }

    [Fact]
    public async Task UnsupportedDesktopDelivery_ReportsUnavailableWithoutThrowing()
    {
        var service = PadDeliveryService.Instance;
        (await service.TryGetAssetPathAsync("perushim_notes", TestContext.Current.CancellationToken)).Should().BeNull();
        (await service.FetchAsync("perushim_notes", null, TestContext.Current.CancellationToken)).Should().BeFalse();
        (await service.GetDeliveryDiagnosticsAsync("perushim_notes")).Should().Contain("Platform: no on-demand delivery support");
    }

    [Fact]
    public void IndependentExtensionsUseTheirOwnApplePayloadNames()
    {
        PadDeliveryService.PayloadFileName("perushim_notes").Should().Be("sefaria-dump-5784-sivan-4.perushim_notes.sqlite");
        PadDeliveryService.PayloadFileName("recitation_1").Should().Be("recitation_1.zip");
        PadDeliveryService.PayloadFileName("recitation_39").Should().Be("recitation_39.zip");
    }

[Fact]
    public async Task TryDownloadNotesAsync_WithProgressOverload_ForwardsToTheDeliveryPath()
    {
        await using var storage = new TestStorage();
        await storage.BundleDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "progress note")));
        var service = Create(storage);
        var progress = new Progress<double>();

        (await service.TryDownloadNotesAsync(progress)).Should().BeTrue();
        service.IsAvailable.Should().BeTrue();
    }

    [Fact]
    public async Task SharedDownload_WhenOneRequestIsActive_DoesNotFetchThePackTwice()
    {
        await using var storage = new TestStorage();
        var fetch = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var pad = Pad();
        pad.Setup(p => p.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()))
            .Returns(fetch.Task);
        var service = Create(storage, pad);

        var active = service.DownloadRequestedNotesAsync();
        var concurrent = service.DownloadRequestedNotesAsync();
        try
        {
            service.DownloadState.Should().Be((true, 0d));
            concurrent.IsCompletedSuccessfully.Should().BeTrue("the second settings screen uses the active state immediately");
            (await concurrent).Should().BeNull();
        }
        finally
        {
            fetch.SetResult(false);
            await Task.WhenAll(active, concurrent);
        }

        (await active).Should().BeFalse();
        service.DownloadState.Should().Be((false, 0d));
        pad.Verify(p => p.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SharedDownload_DiscardsOlderProgressAndKeepsTheLatestReportAfterCompletion(bool observeChanges)
    {
        await using var storage = new TestStorage();
        var pad = Pad();
        var service = Create(storage, pad);
        var states = new List<(bool IsDownloading, double Progress)>();
        if (observeChanges)
        {
            service.DownloadStateChanged += (_, _) => states.Add(service.DownloadState);
        }

        var context = new QueuedProgressContext();
        var requests = new Queue<Action<IProgress<double>>>();
        requests.Enqueue(progress => progress.Report(0.75));
        requests.Enqueue(progress =>
        {
            // The first attempt's report arrives while the second download is active.
            context.DispatchNext();
            service.DownloadState.Should().Be((true, 0d));
            states.Should().HaveCount(observeChanges ? 3 : 0);
            progress.Report(1.25);
        });
        pad.Setup(p => p.FetchAsync("perushim_notes", It.IsAny<IProgress<double>>(), It.IsAny<CancellationToken>()))
            .Returns((string _, IProgress<double> progress, CancellationToken _) =>
            {
                requests.Dequeue()(progress);
                return Task.FromResult(false);
            });

        (await context.RequestDownload(service)).Should().BeFalse();
        (await context.RequestDownload(service)).Should().BeFalse();
        service.DownloadState.Should().Be((false, 0d));

        // A late report from the latest request still belongs to that request.
        context.DispatchNext();
        service.DownloadState.Should().Be((false, 1d));
        if (observeChanges)
        {
            states.Should().Equal((true, 0d), (false, 0d), (true, 0d), (false, 0d), (false, 1d));
        }
    }

    private sealed class QueuedProgressContext : SynchronizationContext
    {
        private readonly Queue<(SendOrPostCallback Callback, object? State)> _pending = new();

        public override void Post(SendOrPostCallback callback, object? state) => _pending.Enqueue((callback, state));

        public void DispatchNext()
        {
            var (callback, state) = _pending.Dequeue();
            callback(state);
        }

        public Task<bool?> RequestDownload(PerushimNotesService service)
        {
            var previous = Current;
            SetSynchronizationContext(this);
            try
            {
                // The fake store completes inline. Only reports captured by Progress<T> are queued.
                var request = service.DownloadRequestedNotesAsync();
                request.IsCompletedSuccessfully.Should().BeTrue();
                return request;
            }
            finally
            {
                SetSynchronizationContext(previous);
            }
        }
    }

    [Fact]
    public async Task LoadChapterAsync_ReturnsNullForAPerekWithoutNotes()
    {
        await using var storage = new TestStorage();
        await storage.CreateDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "note")));
        var service = Create(storage);

        (await service.LoadChapterAsync(1)).Should().NotBeNull();
        (await service.LoadChapterAsync(42)).Should().BeNull();
    }

    [Fact]
    public async Task RestoreIndex_CopiesFromPadPack_WhenTheLocalIndexIsMissing()
    {
        await using var storage = new TestStorage();
        await storage.CreateDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "note")));
        var padDir = Path.Join(storage.Root, "padpack");
        Directory.CreateDirectory(padDir);
        await File.WriteAllTextAsync(Path.Join(padDir, PerushimNotesService.SearchIndexDbName), "delivered index");
        var pad = Pad();
        pad.Setup(p => p.TryGetAssetPathAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(padDir);
        var service = Create(storage, pad);

        var path = await service.RestoreDeliveredIndexPathAsync();

        path.Should().Be(Path.Join(storage.Root, PerushimNotesService.SearchIndexDbName));
        (await File.ReadAllTextAsync(path!)).Should().Be("delivered index");
    }

    [Fact]
    public async Task RestoreIndex_CopiesFromBundledPackage_WhenNoDeliveryIsAvailable()
    {
        await using var storage = new TestStorage();
        await storage.CreateDatabaseAsync(DbName, NotesDbV2.Statements((1, 1, 1, 0, "note")));
        await storage.BundleDatabaseAsync(PerushimNotesService.SearchIndexDbName,
            "CREATE TABLE _marker (x INTEGER)");
        var service = Create(storage);

        var path = await service.RestoreDeliveredIndexPathAsync();

        path.Should().Be(Path.Join(storage.Root, PerushimNotesService.SearchIndexDbName));
        File.Exists(path).Should().BeTrue();
    }

    [Fact]
    public async Task RestoreIndex_ReturnsNull_WhenNotesAreUnavailable()
    {
        await using var storage = new TestStorage();
        var service = Create(storage); // no notes DB → IsAvailable false

        (await service.RestoreDeliveredIndexPathAsync()).Should().BeNull();
    }
}
