using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Tests.ViewModels;

/// <summary>
/// פרשה על הפרק reader view-model: canonical selection keyed by
/// (perekId, pasuk), deep links and resume resolution over Torah ranges,
/// bounded perushim, deduplicated articles and recitation availability
/// across multi-perek units.
/// </summary>
public class ParashaViewModelTests
{
    [Fact]
    public async Task IsTaamimApplicable_IncludesTorahAndHaftaraRanges()
    {
        await using var fixture = new Fixture();
        fixture.Model.IsTaamimApplicable.Should().BeFalse();
        fixture.Model.Unit = new ParashaUnit
        {
            Slug = "יתרו",
            SeferName = "שמות",
            Heading = "יתרו",
            TorahRange = new ScriptureRange { StartPerekId = 69, StartPasuk = 1, EndPerekId = 69, EndPasuk = 2 },
            Haftarot =
            [
                new AuxiliaryReading
                {
                    Id = "haftara",
                    Label = "ספרדים",
                    Ranges = [new ScriptureRange { StartPerekId = 70, StartPasuk = 2, EndPerekId = 70, EndPasuk = 2 }],
                },
            ],
        };

        fixture.Model.IsTaamimApplicable.Should().BeTrue();
        fixture.Model.Unit.Haftarot.Clear();
        fixture.Model.IsTaamimApplicable.Should().BeFalse();
    }

    [Fact]
    public async Task EnsureRowsLoadedAsync_CurrentRows_AreNotRebuilt()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var unit = fixture.Model.Unit!;
        unit.Rows.Should().NotBeEmpty();
        unit.RowsBuildKey.Should().NotBeNullOrEmpty(
            "rows record the inputs they were built with so staleness is detectable");
        var rowsBefore = unit.Rows;

        await fixture.Model.EnsureRowsLoadedAsync(unit);

        unit.Rows.Should().BeSameAs(rowsBefore,
            "rows matching the current display inputs must stay cached");
    }

    [Fact]
    public async Task EnsureRowsLoadedAsync_StaleMinhagRows_Rebuild()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var unit = fixture.Model.Unit!;
        var freshKey = unit.RowsBuildKey;
        freshKey.Should().NotBeNullOrEmpty();
        var rowsBefore = unit.Rows;

        // The process-wide catalogue retains unit rows after the reader
        // closes — rows built before a minhag change must not survive a
        // later session.
        unit.RowsBuildKey = "stale-minhag";
        await fixture.Model.EnsureRowsLoadedAsync(unit);

        unit.Rows.Should().NotBeSameAs(rowsBefore,
            "rows stamped with outdated display inputs must rebuild");
        unit.RowsBuildKey.Should().Be(freshKey);
        unit.Rows.Should().NotBeEmpty();
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public TestStorage Storage { get; } = new();
        public InMemoryPreferencesStorage Prefs { get; } = new();
        public PreferencesService Preferences { get; }
        public ParashaViewModel Model { get; }
        public ParashaDataService Parasha { get; }
        public PerushimNotesService Notes { get; }
        private readonly bool _includeCatalog;
        private readonly bool _includeNotes;

        private readonly bool _allUnits;
        private readonly bool _skipParashaSeed;

        public Fixture(List<Article>? articles = null, int? lastLearntPerek = null,
            bool includeCatalog = true, bool includeNotes = true, bool nullArticlesLoader = false,
            Func<int, Task<List<Article>>>? articlesLoader = null,
            Func<int, bool>? hasPerekAudio = null, Func<int>? hebrewDateProvider = null,
            bool allUnits = false, bool skipParashaSeed = false)
        {
            _includeCatalog = includeCatalog;
            _includeNotes = includeNotes;
            _allUnits = allUnits;
            _skipParashaSeed = skipParashaSeed;
            if (lastLearntPerek is int lastLearnt)
            {
                // PreferencesService caches LastLearntPerek at construction — set first.
                Prefs.Set("lastLearntPerek", lastLearnt);
            }
            var catalog = new PerushimCatalogService(Storage.FileSystem.Object);
            var notes = new PerushimNotesService(NotesDeliveryTests.Pad().Object, Storage.FileSystem.Object);
            Notes = notes;
            Preferences = PreferencesService.CreateForTesting(Prefs);
            Preferences.Load();
            var localDb = new LocalDatabaseService(Storage.FileSystem.Object);
            Parasha = new ParashaDataService(localDb);
            Model = new ParashaViewModel(
                Parasha,
                new PerekDataService(localDb),
                Preferences,
                catalog,
                notes,
                nullArticlesLoader ? null
                    : articlesLoader ?? (_ => Task.FromResult(articles ?? new List<Article>())),
                // Never touch RecitationService.Instance — its lazy filesystem
                // singleton has no host in a unit-test process.
                hasPerekAudio ?? (_ => false),
                hebrewDateProvider, null, null, null,
                // No-op stub — Unit changes fire a best-effort dedication
                // load, and a real endpoint must never be hit from unit
                // tests (#2731).
                StubDedicationService.Instance);
        }

        /// <summary>
        /// Canonical parasha headings in unit order — the 54-unit division
        /// the packaged database ships, for calendar-target tests that must
        /// resolve real schedule indexes.
        /// </summary>
        internal static readonly string[] ParashaHeadings =
        [
            "בראשית", "נח", "לך לך", "וירא", "חיי שרה", "תולדות", "ויצא",
            "וישלח", "וישב", "מקץ", "ויגש", "ויחי", "שמות", "וארא", "בא",
            "בשלח", "יתרו", "משפטים", "תרומה", "תצוה", "כי תשא", "ויקהל",
            "פקודי", "ויקרא", "צו", "שמיני", "תזריע", "מצורע", "אחרי מות",
            "קדושים", "אמור", "בהר", "בחוקותי", "במדבר", "נשא", "בהעלותך",
            "שלח", "קורח", "חוקת", "בלק", "פינחס", "מטות", "מסעי", "דברים",
            "ואתחנן", "עקב", "ראה", "שופטים", "כי תצא", "כי תבוא", "נצבים",
            "וילך", "האזינו", "וזאת הברכה",
        ];

        /// <summary>
        /// Seeds the shared schema with the full 54-unit division (one
        /// minimal Torah range each) so weekly-resolution tests exercise
        /// the real index→unit mapping, including joined pairs.
        /// </summary>
        public async Task SeedFullDivisionAsync()
        {
            var db = await Storage.CreateDatabaseAsync(
                "sefaria-dump-5784-sivan-4.tanah_view.sqlite", ParashaDataServiceTests.Schema);
            await db.ExecuteAsync("INSERT INTO tanah_sefer VALUES (1,'בראשית','Genesis',1,3),(16,'ישעיהו','Isaiah',4,5)");
            await db.ExecuteAsync("INSERT INTO tanah_perek VALUES (1,1,'h1'),(2,2,'h2'),(3,3,'h3'),(4,40,'h40'),(5,41,'h41')");
            var segmentId = 0;
            for (var perekId = 1; perekId <= 5; perekId++)
            {
                for (var pasukId = 1; pasukId <= 5; pasukId++)
                {
                    segmentId++;
                    await db.ExecuteAsync("INSERT INTO tanah_pasuk_segment VALUES (?,?,?,'qri')", segmentId, perekId, pasukId);
                    await db.ExecuteAsync("INSERT INTO tanah_pasuk_segment_value VALUES (?,?)", segmentId, $"word{perekId}-{pasukId}");
                }
            }
            await db.ExecuteAsync("INSERT INTO tanah_reading_division VALUES ('parasha',1,'/פרשה','פרשה על הפרק')");
            var units = string.Join(",", ParashaHeadings.Select((heading, i) =>
                $"('parasha',{i + 1},'{i + 1}',1,{i + 1},'{heading}',NULL)"));
            await db.ExecuteAsync($"INSERT INTO tanah_reading_unit VALUES {units}");
            var ranges = string.Join(",", ParashaHeadings.Select((_, i) =>
                $"('parasha',{i + 1},0,NULL,NULL,NULL,1,1,NULL,1,5,NULL)"));
            await db.ExecuteAsync("INSERT INTO tanah_reading_unit_range " +
                "(division_id,unit_id,range_index,auxiliary_ordinal,auxiliary_id,auxiliary_label," +
                $"start_perek_id,start_pasuk,start_segment_index,end_perek_id,end_pasuk,end_segment_index) VALUES {ranges}");
        }

        public async Task Initialize()
        {
            if (_skipParashaSeed)
            {
                // Leave the packaged tanah_view database absent so the
                // service's first load fails exactly like a missing asset.
            }
            else if (_allUnits)
            {
                await SeedFullDivisionAsync();
            }
            else
            {
                await ParashaDataServiceTests.SeedAsync(Storage);
            }

            if (_includeCatalog)
            {
                await Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
                    "CREATE TABLE perush (id INTEGER, name TEXT, priority INTEGER)",
                    "INSERT INTO perush VALUES (1,'Rashi',1),(2,'Ramban',2)",
                    "CREATE TABLE _metadata (key TEXT,value TEXT)", "INSERT INTO _metadata VALUES ('build_timestamp','100')");
            }
            if (_includeNotes)
            {
                await Storage.CreateDatabaseAsync("sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
                    [.. NotesDbV2.Statements(
                        (1, 1, 2, 0, "inside"),
                        (2, 1, 2, 0, "ramban-inside"),
                        (1, 3, 5, 0, "unit2-note"),
                        (1, 1, 1, 0, "outside")),
                        "INSERT INTO _metadata VALUES ('build_timestamp','100')"]);
            }
        }

        public ValueTask DisposeAsync() => Storage.DisposeAsync();
    }

    [Fact]
    public async Task LoadByUnitId_InitializesCarouselPositionAndOffscreenFlags()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.CarouselUnits.Should().HaveCount(2);
        fixture.Model.UnitPositionText.Should().Be("פרשה 1 מתוך 2");
        fixture.Model.UnitOrder.Should().Be(1);
        fixture.Model.SeferId.Should().Be(1);
        fixture.Model.CurrentCarouselUnit.Should().BeSameAs(fixture.Model.Unit);
        // The live page stays in the accessibility tree; every other
        // carousel unit is excluded.
        fixture.Model.Unit!.IsOffscreenCarouselPage.Should().BeFalse();
        fixture.Model.CarouselUnits[1].IsOffscreenCarouselPage.Should().BeTrue();
    }

    [Fact]
    public async Task NavigateToUnit_FiresCarouselIndexAndLoadsRows()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var requested = new List<int>();
        fixture.Model.NavigationRequested += (_, index) => requested.Add(index);

        await fixture.Model.NavigateToUnitAsync(2);

        fixture.Model.UnitId.Should().Be(2);
        requested.Should().Equal(1); // index of unit 2 in the carousel
        fixture.Model.Unit!.Rows.Should().NotBeEmpty();
    }

    [Fact]
    public async Task NavigateToUnit_BeforeCarouselInit_DoesFullLoad()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        // With no unit on screen the carousel initializer is a no-op.
        await fixture.Model.InitializeCarouselAsync();
        fixture.Model.CarouselUnits.Should().BeEmpty();

        await fixture.Model.NavigateToUnitAsync(2);

        fixture.Model.UnitId.Should().Be(2);
        fixture.Model.CarouselUnits.Should().HaveCount(2);
    }

    [Fact]
    public async Task ToggleSelectedPasuk_KeysByCanonicalPerekAndPasuk()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // The same pasuk number exists in different covered perakim and in
        // the Haftarah sections — canonical keys keep them distinct.
        fixture.Model.ToggleSelectedPasuk(1, 2);
        fixture.Model.ToggleSelectedPasuk(2, 2);

        fixture.Model.SelectedPasukCount.Should().Be(2);
        fixture.Model.IsPasukSelected(1, 2).Should().BeTrue();
        fixture.Model.IsPasukSelected(2, 2).Should().BeTrue();
        fixture.Model.IsPasukSelected(4, 2).Should().BeFalse();

        // Every rendered copy of the canonical pasuk reflects the selection
        // (the Haftarah section of unit 1 does not repeat perek 2, but the
        // flag contract is per (perekId, pasuk) row).
        fixture.Model.Unit!.Rows
            .Where(r => r.Display is not null && r.PerekId == 1 && r.PasukNum == 2)
            .Should().OnlyContain(r => r.Display!.Pasuk.IsSelected);

        // Selected pesukim come back in reader order for copy/share.
        var pesukim = fixture.Model.GetSelectedPesukim();
        pesukim.Select(p => p.PerekId).Should().Equal(1, 2);
        pesukim.Select(p => p.Pasuk.PasukNum).Should().Equal(2, 2);
        fixture.Model.GetFirstSelectedAnchorScope().Should().BeNull(
            "the primary Torah reading uses canonical unsuffixed anchors");
        fixture.Model.Unit!.Rows.Where(row => row.PerekId == 4)
            .Should().OnlyContain(row => row.ReadingScope != null);
        fixture.Model.ClearSelected();
        fixture.Model.ToggleSelectedPasuk(4, 1);
        fixture.Model.GetFirstSelectedAnchorScope().Should().Be("haftara-ashkenazi");
        fixture.Model.ClearSelected();
        fixture.Model.ToggleSelectedPasuk(1, 2);
        fixture.Model.ToggleSelectedPasuk(2, 2);

        // Toggling again removes just that canonical position.
        fixture.Model.ToggleSelectedPasuk(1, 2);
        fixture.Model.IsPasukSelected(1, 2).Should().BeFalse();
        fixture.Model.IsPasukSelected(2, 2).Should().BeTrue();

        fixture.Model.ClearSelected();
        fixture.Model.SelectedPasukCount.Should().Be(0);
        fixture.Model.Unit!.Rows.Should().OnlyContain(r => r.Display == null || !r.Display.Pasuk.IsSelected);
    }


    [Fact]
    public async Task ToggleSelectedPasuk_UsesThePressedReadingOccurrenceForShareAnchors()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var overlapping = fixture.Model.Unit!.Rows
            .Where(row => row.Display != null && row.PerekId == 4 && row.PasukNum == 2)
            .ToList();
        overlapping.Select(row => row.ReadingScope).Should()
            .Equal("haftara-ashkenazi", "haftara-temani");

        fixture.Model.ToggleSelectedPasuk(4, 2, overlapping[1].ReadingScope);
        fixture.Model.GetFirstSelectedAnchorScope().Should().Be("haftara-temani",
            "the share link must target the Haftarah copy the reader pressed, not the first canonical match");

        fixture.Model.ToggleSelectedPasuk(4, 2, overlapping[1].ReadingScope);
        fixture.Model.ToggleSelectedPasuk(4, 2);
        fixture.Model.GetFirstSelectedAnchorScope().Should().Be("haftara-ashkenazi",
            "removing the selection forgets its occurrence, so a caller without row identity keeps reader-order fallback");
    }

    [Fact]
    public async Task GetFirstSelectedReadingOccurrence_MultiSelection_KeepsCoordinateAndScopeTogether()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        // Re-shape the seeded Haftarot so the later תימנים reading starts
        // with a pasuk the earlier אשכנזים reading lacks, then continues into
        // an overlapping pasuk. Reader-order selection alone would rank the
        // overlapping pasuk first because its earlier copy renders first.
        var dbPath = Path.Join(fixture.Storage.Root, "sefaria-dump-5784-sivan-4.tanah_view.sqlite");
        var db = new SQLite.SQLiteAsyncConnection(dbPath);
        try
        {
            await db.ExecuteAsync(
                "UPDATE tanah_reading_unit_range SET start_pasuk = 2 " +
                "WHERE division_id = 'parasha' AND unit_id = 1 AND auxiliary_id = 'haftara-ashkenazi' AND range_index = 0");
            await db.ExecuteAsync(
                "UPDATE tanah_reading_unit_range SET start_perek_id = 4, start_pasuk = 1, end_perek_id = 4, end_pasuk = 3 " +
                "WHERE division_id = 'parasha' AND unit_id = 1 AND auxiliary_id = 'haftara-temani'");
        }
        finally
        {
            await db.CloseAsync();
        }
        await fixture.Model.LoadByUnitIdAsync(1);

        var temaniRows = fixture.Model.Unit!.Rows
            .Where(row => row.Display != null && row.ReadingScope == "haftara-temani"
                && row.PerekId == 4 && row.PasukNum is 1 or 2)
            .OrderBy(row => row.PasukNum)
            .ToList();
        temaniRows.Select(row => row.PasukNum).Should().Equal(1, 2);
        fixture.Model.ToggleSelectedPasuk(4, 1, temaniRows[0].ReadingScope);
        fixture.Model.ToggleSelectedPasuk(4, 2, temaniRows[1].ReadingScope);

        fixture.Model.GetSelectedPesukim()
            .Select(item => (item.PerekId, item.Pasuk.PasukNum))
            .Should().Equal(new[] { (4, 2), (4, 1) },
                "the regression setup ranks the overlapping pasuk by its earlier אשכנזים copy");
        var occurrence = fixture.Model.GetFirstSelectedReadingOccurrence();
        occurrence.Should().NotBeNull();
        var selected = occurrence!.Value;
        selected.PerekId.Should().Be(4);
        selected.PasukNum.Should().Be(1,
            "the first selected occurrence inside the pressed תימנים reading precedes the overlap");
        selected.AnchorScope.Should().Be("haftara-temani");

        var url = ScriptureShareLinkBuilder.ForReadingSelection(
            "פרשה", fixture.Model.Unit.Slug,
            [(selected.PerekId, selected.PasukNum)], selected.AnchorScope);
        url.Should().Be(
            $"https://תנך.co.il/פרשה/{Uri.EscapeDataString("בראשית")}#pasuk-4-1-haftara-temani",
            "the shared coordinate and scope must come from the same pressed occurrence");
    }

    [Fact]
    public async Task Selection_WithoutUnit_StaysEmpty()
    {
        await using var fixture = new Fixture();
        fixture.Model.ToggleSelectedPasuk(1, 1);
        fixture.Model.SelectedPasukCount.Should().Be(1);
        fixture.Model.GetSelectedPesukim().Should().BeEmpty();
        fixture.Model.ClearSelected();
        fixture.Model.SelectedPasukCount.Should().Be(0);
    }

    [Fact]
    public async Task GetFirstSelectedReadingOccurrence_WithoutUnitOrSelection_ReturnsNull()
    {
        await using var fixture = new Fixture();

        // Before any load there is no unit to scan at all.
        fixture.Model.GetFirstSelectedReadingOccurrence().Should().BeNull();
        fixture.Model.GetFirstSelectedAnchorScope().Should().BeNull();

        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // A loaded unit with no selection has no occurrence either.
        fixture.Model.GetFirstSelectedReadingOccurrence().Should().BeNull();
        fixture.Model.GetFirstSelectedAnchorScope().Should().BeNull();
    }

    [Fact]
    public async Task GetFirstSelectedReadingOccurrence_PressedOccurrenceMissingFromRows_ReturnsNull()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // The recorded pressed scope belongs to no rendered row — e.g. the
        // reading it was pressed in no longer renders after the division
        // rearranged. The lookup must not invent a different occurrence.
        fixture.Model.ToggleSelectedPasuk(4, 1, "haftara-no-such-reading");

        fixture.Model.GetFirstSelectedReadingOccurrence().Should().BeNull();
        fixture.Model.GetFirstSelectedAnchorScope().Should().BeNull();
    }

    [Fact]
    public async Task UnitSwitch_ClearsSelectionFlagsOnLeftUnitRows()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var unit1 = fixture.Model.Unit!;
        fixture.Model.ToggleSelectedPasuk(1, 2);
        unit1.Rows.Where(r => r.Display is not null && r.PerekId == 1 && r.PasukNum == 2)
            .Should().OnlyContain(r => r.Display!.Pasuk.IsSelected);

        await fixture.Model.NavigateToUnitAsync(2);

        // ClearSelected() can only reach the displayed unit's rows — the flag
        // on the left unit's cached rows must be cleared by the unit change
        // itself, or navigating back shows a phantom selection.
        unit1.Rows.Should().OnlyContain(r => r.Display == null || !r.Display.Pasuk.IsSelected);
    }

    [Fact]
    public async Task LoadedPasukim_CachesFullPerekForRecitationBounds()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // Recitation bounds checks (track.Matches) hash the whole canonical
        // perek — the unit's rows can't supply it; the load cache does.
        fixture.Model.GetLoadedPasukim(1).Should().NotBeNullOrEmpty();
        fixture.Model.GetLoadedPasukim(2).Should().NotBeNullOrEmpty();
        fixture.Model.GetLoadedPasukim(999).Should().BeNull();
    }

    [Fact]
    public async Task GetInitialUnitId_ResolvesLastLearntPerekInsideTorahRange()
    {
        // בראשית ג sits inside unit 1's Torah range (perek 1-3).
        await using var inside = new Fixture(lastLearntPerek: 3);
        await inside.Initialize();
        (await inside.Model.GetInitialUnitIdAsync()).Should().Be(1);

        // A perek outside every Torah range falls back to the first unit.
        await using var outside = new Fixture(lastLearntPerek: 5);
        await outside.Initialize();
        (await outside.Model.GetInitialUnitIdAsync()).Should().Be(1);
    }

    [Fact]
    public async Task GetUnitIdForPerek_MatchesTorahRangesOnly()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        // Perek 3 is inside both units' Torah ranges — first candidate wins.
        (await fixture.Model.GetUnitIdForPerekAsync(3)).Should().Be(1);
        // Haftarah perakim resolve to null so hits open the perek reader.
        (await fixture.Model.GetUnitIdForPerekAsync(4)).Should().BeNull();
        (await fixture.Model.GetUnitIdForPerekAsync(9)).Should().BeNull();

        // The sync surface serves callers that already hold a loaded service.
        fixture.Model.GetUnitIdForPerek(3).Should().Be(1);
        fixture.Model.GetUnitIdForPerek(4).Should().BeNull();
    }

    [Fact]
    public async Task UnitContainsPasuk_RespectsTorahAndHaftarahBounds()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var unit = fixture.Model.Unit!;

        fixture.Model.UnitContainsPasuk(unit, 1, 2).Should().BeTrue();
        fixture.Model.UnitContainsPasuk(unit, 1, 1).Should().BeFalse(); // before the range start
        fixture.Model.UnitContainsPasuk(unit, 3, 4).Should().BeTrue();
        fixture.Model.UnitContainsPasuk(unit, 3, 5).Should().BeFalse(); // past the range end
        fixture.Model.UnitContainsPasuk(unit, 4, 1).Should().BeTrue();  // Haftarah rows count too
        fixture.Model.UnitContainsPasuk(unit, 5, 5).Should().BeFalse();
        fixture.Model.GetParashaContainingPasuk(3, 5)!.UnitId.Should().Be(2);
        fixture.Model.GetParashaContainingPasuk(4, 1).Should().BeNull();
    }

    [Fact]
    public async Task EnsureRowsLoaded_IsIdempotent()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var other = fixture.Model.CarouselUnits[1];
        other.Rows.Should().BeEmpty();

        await fixture.Model.EnsureRowsLoadedAsync(other);
        other.Rows.Should().NotBeEmpty();
        other.TikkunPasukim.Should().NotBeEmpty();
        var first = other.Rows;
        await fixture.Model.EnsureRowsLoadedAsync(other);
        other.Rows.Should().BeSameAs(first);
    }

    [Fact]
    public async Task RebuildLoadedRows_RebuildsLoadedUnitsOnly()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var torahPesukim = fixture.Model.Unit!.Rows.Count(r => r.Pasuk is not null && r.PerekId <= 3);

        fixture.Model.IsShnayimMikraEnabled = true;
        await fixture.Model.RebuildLoadedRowsAsync();

        // שניים מקרא doubles the Torah section's pasuk rows.
        fixture.Model.Unit!.Rows.Count(r => r.Pasuk is not null && r.PerekId <= 3)
            .Should().Be(torahPesukim * 2);
        // Unloaded carousel units stay lightweight.
        fixture.Model.CarouselUnits[1].Rows.Should().BeEmpty();
    }

    [Fact]
    public async Task PreferenceChange_RefreshesFontAndMaskingState()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        async Task ApplyPreferenceAsync(Action change)
        {
            var rowsUpdated = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var unit = fixture.Model.Unit!;
            void OnRowsChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs args)
            {
                if (args.PropertyName == nameof(ParashaUnit.Rows))
                {
                    rowsUpdated.TrySetResult();
                }
            }

            unit.PropertyChanged += OnRowsChanged;
            try
            {
                change();
                // Preference refreshes read SQLite asynchronously. Let the
                // resulting rows arrive before the next change or teardown.
                await rowsUpdated.Task.WaitAsync(TestContext.Current.CancellationToken);
            }
            finally
            {
                unit.PropertyChanged -= OnRowsChanged;
            }
        }

        // A preference change reaches the view-model through the weak
        // subscription and refreshes reader state.
        await ApplyPreferenceAsync(() => fixture.Preferences.FontFactor = 1.5);
        fixture.Model.FontFactor.Should().Be(1.5);

        await ApplyPreferenceAsync(() => fixture.Model.DivineNameMaskingEnabled = false);
        fixture.Model.DivineNameMaskingEnabled.Should().BeFalse();
        fixture.Prefs.Get("divineNameMaskingEnabled", true).Should().BeFalse();
    }

    /// <summary>
    /// #2461: parasha rows resolve pasuk sizes from the effective פסוקים
    /// factor (master × category percent) — not the bare master — so a
    /// category-only change scales the reader like on the perek and masora
    /// pages. The refresh is async: wait for the unit's Rows property change
    /// after each preference edit.
    /// </summary>
    [Fact]
    public async Task PasukFontPercent_Change_RebuildsRowsAtEffectiveFactor()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var unit = fixture.Model.Unit!;
        unit.Rows.First(r => r.PasukFontSize > 0).PasukFontSize
            .Should().Be(PasukDisplayItems.PasukFontSizeBase);

        async Task ApplyPreferenceAsync(Action change)
        {
            var rowsUpdated = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            void OnRowsChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs args)
            {
                if (args.PropertyName == nameof(ParashaUnit.Rows))
                {
                    rowsUpdated.TrySetResult();
                }
            }

            unit.PropertyChanged += OnRowsChanged;
            try
            {
                change();
                await rowsUpdated.Task.WaitAsync(TestContext.Current.CancellationToken);
            }
            finally
            {
                unit.PropertyChanged -= OnRowsChanged;
            }
        }

        // A category-only change still reaches the rows: master 1.5 × פסוקים
        // 50% → effective 0.75 → 18 × 0.75 = 13.5, marker 16 × 0.75 = 12.
        await ApplyPreferenceAsync(() => fixture.Preferences.FontFactor = 1.5);
        await ApplyPreferenceAsync(() => fixture.Preferences.PasukFontPercent = 50);
        fixture.Model.FontFactor.Should().BeApproximately(0.75, 1e-9);
        unit.Rows.First(r => r.PasukFontSize > 0).PasukFontSize
            .Should().BeApproximately(PasukDisplayItems.PasukFontSizeBase * 0.75, 1e-9);
        unit.Rows.First(r => r.PasukMarkerFontSize > 0).PasukMarkerFontSize
            .Should().BeApproximately(PasukDisplayItems.PasukMarkerFontSizeBase * 0.75, 1e-9);

        // Restoring 100% returns the rows to the master scale.
        await ApplyPreferenceAsync(() => fixture.Preferences.PasukFontPercent = 100);
        fixture.Model.FontFactor.Should().Be(1.5);
        unit.Rows.First(r => r.PasukFontSize > 0).PasukFontSize
            .Should().BeApproximately(PasukDisplayItems.PasukFontSizeBase * 1.5, 1e-9);
    }

    [Fact]
    public async Task LoadPerushim_FiltersNotesToUnitBounds()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.Perushim.Select(p => p.Name).Should().BeEquivalentTo("Rashi", "Ramban");
        fixture.Model.HasPerushim.Should().BeTrue();
        fixture.Model.FilteredPerushim.Should().NotBeEmpty();

        // The selection-menu search narrows the bound rows to the match (#3306).
        fixture.Model.PerushNameFilter = "Ramb";
        fixture.Model.FilteredPerushim.Select(p => p.Name).Should().Equal("Ramban");
        fixture.Model.PerushimEmptyMessage.Should().Be("לא נמצאו פירושים תואמים");
        fixture.Model.PerushNameFilter = string.Empty;

        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.IsPerushChecked(1).Should().BeTrue();

        // Inside the Torah range both perush notes attach to the row —
        // GetPerushimForRow reports availability independent of check state.
        var rowNotes = fixture.Model.GetPerushimForRow(1, 2);
        rowNotes.Should().HaveCount(2);
        (await rowNotes[0].ContentLoader!())[0].Should().Be("inside");
        // Checking Rashi fills exactly its display on the rendered row.
        fixture.Model.Unit!.Rows
            .Single(r => r.Display is not null && r.PerekId == 1 && r.PasukNum == 2)
            .Display!.Pasuk.PerushNotes.Should().ContainSingle();

        // Pesukim outside the unit's rendered rows never leak notes.
        fixture.Model.GetPerushimForRow(1, 1).Should().BeEmpty();
        fixture.Model.GetPerushimForRow(3, 5).Should().BeEmpty();

        // A perush still available in the next unit stays checked across
        // navigation; a fresh model with no unit reports no notes.
        await fixture.Model.NavigateToUnitAsync(2);
        fixture.Model.IsPerushChecked(1).Should().BeTrue();
        fixture.Model.GetPerushimForRow(3, 5).Should().ContainSingle();
        await using var bare = new Fixture();
        bare.Model.GetPerushimForRow(1, 1).Should().BeEmpty();
    }

    [Fact]
    public async Task ToggleCheckedPerush_UncheckClearsInlineNotes()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.InlineCommentaryLimit.Should().Be(5);
        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.ToggleCheckedPerush(2);
        fixture.Model.Unit!.Rows
            .Single(r => r.Display != null && r.PerekId == 1 && r.PasukNum == 2)
            .Display!.Pasuk.PerushNotes.Should().HaveCount(2);

        // Unchecking the last perush clears every row's notes entirely.
        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.ToggleCheckedPerush(2);
        fixture.Model.Unit!.Rows.Should().OnlyContain(r =>
            r.Display == null || r.Display.Pasuk.PerushNotes.Count == 0);

        // Toggling an id outside the catalog still registers — the picker
        // only ever sends catalog ids, but the API itself does not gate.
        fixture.Model.ToggleCheckedPerush(9);
        fixture.Model.IsPerushChecked(9).Should().BeTrue();
    }

    [Fact]
    public async Task InlineCommentaryLimitShrink_TrimsCheckedPerushim()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.ToggleCheckedPerush(2);

        fixture.Preferences.InlineCommentaryLimit = 1;

        fixture.Model.CheckedPerushim.Should().BeEquivalentTo(new[] { 1 });
    }

    [Fact]
    public async Task PerushimSelectionStatus_ReflectsCheckedCountOutOfConfiguredLimit()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.PerushimSelectionStatus.Should().Be("נבחרו 0 מתוך 5");
        fixture.Model.PerushimLimitReached.Should().BeFalse();

        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.ToggleCheckedPerush(2);

        fixture.Model.PerushimSelectionStatus.Should().Be("נבחרו 2 מתוך 5");
        fixture.Model.PerushimLimitReached.Should().BeFalse();

        fixture.Preferences.InlineCommentaryLimit = 2;

        fixture.Model.PerushimLimitReached.Should().BeTrue();
    }

    [Fact]
    public async Task LoadPerushim_UnitWithoutNotes_EmptiesTheCatalog()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // A unit whose covered perakim carry no notes at all clears the
        // catalog rather than keeping the previous unit's list.
        var empty = new ParashaUnit
        {
            UnitId = 9, Slug = "9", SeferId = 1, SeferName = "בראשית",
            Order = 9, Heading = "ריקה",
            TorahRange = new ScriptureRange { StartPerekId = 9, StartPasuk = 1, EndPerekId = 9, EndPasuk = 5 }
        };
        fixture.Model.Unit = empty;
        await fixture.Model.LoadPerushimAsync(empty);

        fixture.Model.Perushim.Should().BeEmpty();
        fixture.Model.HasPerushim.Should().BeFalse();
    }

    [Fact]
    public async Task LoadPerushim_StaleUnit_IsDropped()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // A load resolving for a unit that is no longer current is dropped.
        var stale = fixture.Model.CarouselUnits[1];
        await fixture.Model.LoadPerushimAsync(stale);

        fixture.Model.Perushim.Select(p => p.Name).Should().BeEquivalentTo("Rashi", "Ramban");
    }

    [Fact]
    public async Task ShowPerushForSearch_KeepsSearchedPerushWithinLimit()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.ShowPerushForSearch(2);

        fixture.Model.IsPerushChecked(2).Should().BeTrue();
        fixture.Model.InlineCommentaryLimitMessage.Should().Contain("5");
    }

    [Fact]
    public async Task PerushimEmptyMessage_AndDownloadButton_FollowAvailability()
    {
        await using var noNotes = new Fixture(includeNotes: false);
        await noNotes.Initialize();
        await noNotes.Model.LoadByUnitIdAsync(1);

        // First-launch notes materialization is kicked, not awaited — see #2430.
        // The page reloads perushim once the operation settles; emulate that here.
        await noNotes.Notes.InitializeAsync();
        await noNotes.Model.LoadPerushimAsync(noNotes.Model.Unit!);

        noNotes.Model.PerushimCatalogAvailable.Should().BeTrue();
        noNotes.Model.PerushimNotesAvailable.Should().BeFalse();
        noNotes.Model.ShowDownloadPerushimButton.Should().BeTrue();
        noNotes.Model.PerushimEmptyMessage.Should().NotBeEmpty();

        await using var noCatalog = new Fixture(includeCatalog: false, includeNotes: false);
        await noCatalog.Initialize();
        await noCatalog.Model.LoadByUnitIdAsync(1);

        await noCatalog.Notes.InitializeAsync();
        await noCatalog.Model.LoadPerushimAsync(noCatalog.Model.Unit!);

        noCatalog.Model.PerushimCatalogAvailable.Should().BeFalse();
        noCatalog.Model.ShowDownloadPerushimButton.Should().BeFalse();
        noCatalog.Model.PerushimEmptyMessage.Should().Be("אין קטלוג פירושים");
    }

    [Fact]
    public async Task LoadArticles_UnionsAndDeduplicatesAcrossCoveredPerakim()
    {
        var articles = new List<Article>
        {
            new() { Id = 7, Abstract = "a", AuthorId = 1, PerekId = 1 },
            new() { Id = 9, Abstract = "b", AuthorId = 1, PerekId = 2 },
        };
        await using var fixture = new Fixture(articles);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // Every covered perek (Torah + Haftarah) returns the same list
        // so dedup by id keeps each article once.
        await fixture.Model.LoadArticlesAsync(fixture.Model.Unit!);

        fixture.Model.Articles.Select(a => a.Id).Should().BeEquivalentTo(new[] { 7, 9 });
        fixture.Model.ArticlesCount.Should().Be(2);
        fixture.Model.HasArticles.Should().BeTrue();
        fixture.Model.Unit!.ArticlesCount.Should().Be(2);
    }

    [Fact]
    public async Task LoadArticles_StaleUnitIsIgnored()
    {
        var articles = new List<Article> { new() { Id = 7, Abstract = "a", AuthorId = 1, PerekId = 1 } };
        await using var fixture = new Fixture(articles);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var stale = fixture.Model.CarouselUnits[1];

        // A load resolving for a unit that is no longer current is dropped.
        await fixture.Model.LoadArticlesAsync(stale);

        fixture.Model.Articles.Should().BeEmpty();
    }

    [Fact]
    public async Task LoadArticles_NullLoaderClearsArticles()
    {
        await using var fixture = new Fixture(nullArticlesLoader: true);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        await fixture.Model.LoadArticlesAsync(fixture.Model.Unit!);

        fixture.Model.Articles.Should().BeEmpty();
        fixture.Model.Unit!.ArticlesCount.Should().Be(0);
    }

    [Fact]
    public async Task RecitationAvailability_AnyCoveredPerekTrackEnablesPlayback()
    {
        // Audio installed only on a Haftarah perek still counts — the reader
        // plays whatever slices of the unit have tracks.
        await using var fixture = new Fixture(hasPerekAudio: perekId => perekId == 4);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.HasCurrentUnitRecitation.Should().BeTrue();
        // קריינות ships on globally (#2472), so downloaded audio surfaces the
        // header button immediately; turning the preference off hides it.
        fixture.Model.IsQriynotEnabled.Should().BeTrue();
        fixture.Model.ShowHeaderPlayButton.Should().BeTrue();
        fixture.Model.IsQriynotEnabled = false;
        fixture.Model.ShowHeaderPlayButton.Should().BeFalse();

        await fixture.Model.NavigateToUnitAsync(2);
        fixture.Model.HasCurrentUnitRecitation.Should().BeTrue(); // unit 2's ספרדים covers perek 4
    }

    [Fact]
    public async Task RecitationAvailability_NoAudio_DisablesPlayback()
    {
        await using var fixture = new Fixture(hasPerekAudio: _ => false);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.HasCurrentUnitRecitation.Should().BeFalse();
        fixture.Model.IsQriynotEnabled = true;
        fixture.Model.ShowHeaderPlayButton.Should().BeFalse();

        fixture.Model.RefreshRecitationAvailability();
        fixture.Model.ShowHeaderPlayButton.Should().BeFalse();
    }

    [Fact]
    public async Task RangeLabel_PublicSurfaceMatchesUnitLabel()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var range = fixture.Model.Unit!.TorahRange;
        fixture.Model.RangeLabelOf(range).Should().Be(fixture.Model.Unit!.RangeLabel);
        fixture.Model.Unit!.RangeLabel.Should().Be("בראשית א ב - ג ד");
    }

    [Fact]
    public async Task TikkunFlow_HasNoHeadersAndNoRepeatedCopies()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var tikkun = fixture.Model.Unit!.TikkunPasukim;
        // Tikkun is canonical pesukim only: תורה (13) + אשכנזים (4) + תימנים (6).
        tikkun.Should().HaveCount(23);
        tikkun.Should().OnlyContain(p => p != null);
    }

    [Fact]
    public async Task LoadNextAndPrevious_WalkCanonicalUnitOrder()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.Title.Should().Be("פרשת בראשית");
        fixture.Model.NextUnitId.Should().Be(2);
        fixture.Model.PreviousUnitId.Should().Be(0);
        fixture.Model.CanGoToNextUnit.Should().BeTrue();
        fixture.Model.CanGoToPreviousUnit.Should().BeFalse();

        await fixture.Model.LoadPreviousAsync(); // no previous unit — a no-op
        fixture.Model.UnitId.Should().Be(1);

        await fixture.Model.LoadNextAsync();
        fixture.Model.UnitId.Should().Be(2);
        fixture.Model.Title.Should().Be("פרשת נח");
        fixture.Model.CanGoToNextUnit.Should().BeFalse();
        fixture.Model.CanGoToPreviousUnit.Should().BeTrue();

        await fixture.Model.LoadNextAsync(); // no next unit — a no-op
        fixture.Model.UnitId.Should().Be(2);

        await fixture.Model.LoadPreviousAsync();
        fixture.Model.UnitId.Should().Be(1);
    }

    [Fact]
    public async Task Unit_ExposesOnlyTheDisplayedPageToAccessibility()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var first = fixture.Model.Unit!;
        first.IsOffscreenCarouselPage.Should().BeFalse();

        await fixture.Model.LoadByUnitIdAsync(2);
        first.IsOffscreenCarouselPage.Should().BeTrue();
        fixture.Model.Unit!.IsOffscreenCarouselPage.Should().BeFalse();

        // A stale CurrentItem pushback must not re-hide the displayed page
        // (the carousel does not push CurrentItem on programmatic ScrollTo).
        var stale = fixture.Model.CarouselUnits[0];
        fixture.Model.CurrentCarouselUnit = stale;
        fixture.Model.Unit!.IsOffscreenCarouselPage.Should().BeFalse();
        stale.IsOffscreenCarouselPage.Should().BeTrue();
    }

    [Fact]
    public async Task PreloadAdjacentRows_FillsUnitsInsideTheBuffer()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        var other = fixture.Model.CarouselUnits[1];
        other.Rows.Should().BeEmpty();

        await fixture.Model.PreloadAdjacentRowsAsync(1);
        other.Rows.Should().NotBeEmpty();

        // Recitation queries canonical pasukim for every perek a loaded
        // unit covers — a preloaded-only perek must not come back null.
        fixture.Model.GetLoadedPasukim(other.TorahRange.EndPerekId)
            .Should().NotBeNullOrEmpty();
        fixture.Model.GetLoadedPasukim(999).Should().BeNull();

        // A second pass finds everything already loaded — nothing to do.
        await fixture.Model.PreloadAdjacentRowsAsync(1);

        // Unknown center ids and a catalog that never loaded are both no-ops.
        await fixture.Model.PreloadAdjacentRowsAsync(999);
        await using var unloaded = new Fixture();
        await unloaded.Model.PreloadAdjacentRowsAsync(1); // service not loaded
    }

    [Fact]
    public async Task PreloadAdjacentRows_PopulatesTheCanonicalPasukCache()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Parasha.LoadAsync(); // catalogue up, no unit navigated

        fixture.Model.GetLoadedPasukim(1).Should().BeNull();

        await fixture.Model.PreloadAdjacentRowsAsync(1);

        // Recitation track matching hashes canonical pesukim by perek for
        // any loaded unit — a perek reached only through preload must still
        // resolve, not come back null (#3261 review).
        fixture.Model.GetLoadedPasukim(1).Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task EnsureRowsLoadedAsync_SecondReaderWithDifferentRepeatMode_FirstReaderRevalidates()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        // A search-opened reader shares the process-wide catalogue with the
        // original reader but starts with repeat mode off. Regression: the
        // hidden reader's revalidation must restore rows matching its own
        // display inputs, including their checked inline commentary (#3996 review).
        fixture.Model.IsShnayimMikraEnabled = true;
        await fixture.Model.LoadByUnitIdAsync(1);
        fixture.Model.ToggleCheckedPerush(1);

        var unit = fixture.Model.Unit!;
        var repeatKey = unit.RowsBuildKey;
        var repeatRows = unit.Rows;
        repeatKey.Should().NotBeNullOrEmpty();
        var initialRows = RenderedPasukRows();
        initialRows.Should().HaveCount(2,
            "שניים מקרא renders the pasuk twice before the search reader clobbers the shared rows");
        initialRows.Select(row => row.Display!.IsLastCopy).Should().Equal(false, true);
        initialRows[0].Display!.PerushNotes.Should().BeEmpty(
            "only the repeated copy carries commentary");
        initialRows[1].Display!.PerushNotes.Should().ContainSingle(note => note.PerushId == 1,
            "the original reader's checked commentary is inline before navigation");

        var searchReader = new ParashaViewModel(
            fixture.Parasha,
            new PerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object)),
            fixture.Preferences,
            null, fixture.Notes, null, _ => false, () => 0);
        searchReader.IsShnayimMikraEnabled.Should().BeFalse();
        await searchReader.EnsureRowsLoadedAsync(unit);

        unit.Rows.Should().NotBeSameAs(repeatRows,
            "the search reader rebuilds shared rows with its own inputs");
        unit.RowsBuildKey.Should().NotBe(repeatKey);
        var singleRows = RenderedPasukRows();
        singleRows.Should().ContainSingle(
            "the search reader's single-copy rows replace the repeated rows");
        singleRows[0].Display!.PerushNotes.Should().BeEmpty(
            "the replacement rows start without the hidden reader's annotations");

        await fixture.Model.EnsureRowsLoadedAsync(unit);

        unit.RowsBuildKey.Should().Be(repeatKey,
            "revalidation must restore rows built from the visible reader's inputs");
        var restoredRows = RenderedPasukRows();
        restoredRows.Should().HaveCount(2,
            "revalidation restores both שניים מקרא copies");
        restoredRows.Select(row => row.Display!.IsLastCopy).Should().Equal(false, true);
        restoredRows[0].Display!.PerushNotes.Should().BeEmpty(
            "the first copy still renders scripture without commentary");
        restoredRows[1].Display!.PerushNotes.Should().ContainSingle(note => note.PerushId == 1,
            "revalidation reapplies the returning reader's checked commentary to the fresh rows");
        var note = restoredRows[1].Display!.PerushNotes.Single();
        (await note.ContentLoader!())[0].Should().Be("inside");

        List<ParashaDisplayItem> RenderedPasukRows() => unit.Rows
            .Where(row => row.Display is not null && row.PerekId == 1 && row.PasukNum == 2)
            .ToList();
    }

    [Fact]
    public async Task EnsureRowsLoadedAsync_SecondReaderWithSameRepeatMode_RevalidatesInlineCommentary()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        // Even when both readers use the same rows, they share their mutable
        // pasuk objects. A search selection can therefore replace the hidden
        // reader's inline commentary without changing RowsBuildKey.
        await fixture.Model.LoadByUnitIdAsync(1);
        fixture.Model.ToggleCheckedPerush(1);

        var unit = fixture.Model.Unit!;
        var sharedRows = unit.Rows;
        var sharedKey = unit.RowsBuildKey;
        RenderedPasukRow().Display!.PerushNotes.Should().ContainSingle(note => note.PerushId == 1,
            "the original reader starts with Rashi inline");

        var searchReader = new ParashaViewModel(
            fixture.Parasha,
            new PerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object)),
            fixture.Preferences,
            new PerushimCatalogService(fixture.Storage.FileSystem.Object),
            fixture.Notes, null, _ => false, () => 0);
        await searchReader.LoadByUnitIdAsync(1);
        searchReader.ShowPerushForSearch(2);

        unit.Rows.Should().BeSameAs(sharedRows,
            "matching display inputs do not rebuild the shared rows");
        RenderedPasukRow().Display!.PerushNotes.Should().ContainSingle(note => note.PerushId == 2,
            "the search reader's selection mutates the same pasuk objects");

        await fixture.Model.EnsureRowsLoadedAsync(unit);

        unit.RowsBuildKey.Should().Be(sharedKey);
        unit.Rows.Should().BeSameAs(sharedRows,
            "commentary revalidation must not rebuild structurally current rows");
        var note = RenderedPasukRow().Display!.PerushNotes.Should().ContainSingle(
            n => n.PerushId == 1,
            "revalidation restores the returning reader's selection even without a row rebuild").Which;
        (await note.ContentLoader!())[0].Should().Be("inside");

        ParashaDisplayItem RenderedPasukRow() => unit.Rows.Single(row =>
            row.Display is not null && row.PerekId == 1 && row.PasukNum == 2);
    }

    [Fact]
    public async Task ConvenienceCtor_WithoutDedicatedSeams_DelegatesToTheFullOne()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Parasha.LoadAsync();

        var model = new ParashaViewModel(
            fixture.Parasha,
            new PerekDataService(new LocalDatabaseService(fixture.Storage.FileSystem.Object)),
            fixture.Preferences,
            null, fixture.Notes, null, _ => false, () => 0);

        model.Unit.Should().BeNull();
    }

    [Fact]
    public async Task TikkunMode_RestoresMarksWhenDisabled()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.Heading.Should().Be("בראשית");
        fixture.Model.IsTikkunKorimEnabled = true;
        fixture.Model.TikkunMarksHidden = true;
        fixture.Model.IsTikkunKorimEnabled = false;

        fixture.Model.TikkunMarksHidden.Should().BeFalse();
    }

    [Fact]
    public async Task LoadByUnitId_UnknownUnit_KeepsReaderState()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        await fixture.Model.LoadByUnitIdAsync(999);
        fixture.Model.Unit.Should().BeNull();

        await fixture.Model.LoadByUnitIdAsync(1);
        await fixture.Model.LoadByUnitIdAsync(999);
        fixture.Model.UnitId.Should().Be(1);
    }

    [Fact]
    public async Task UnloadedModel_ExposesEmptyUnitSurface()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        fixture.Model.UnitId.Should().Be(0);
        fixture.Model.Heading.Should().BeEmpty();
        fixture.Model.Title.Should().BeEmpty();
        fixture.Model.SeferId.Should().Be(0);
        fixture.Model.UnitOrder.Should().Be(0);
        fixture.Model.UnitPositionText.Should().BeEmpty();
    }

    [Fact]
    public async Task LoadPerushim_WithoutACurrentUnit_IsDropped()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        // Services are available but no unit is on screen — the stale-load
        // guard treats the resolved catalog as belonging to no one.
        var orphan = new ParashaUnit
        {
            UnitId = 1, Slug = "1", SeferId = 1, SeferName = "בראשית",
            Order = 1, Heading = "בראשית",
            TorahRange = new ScriptureRange { StartPerekId = 1, StartPasuk = 2, EndPerekId = 3, EndPasuk = 4 }
        };

        await fixture.Model.LoadPerushimAsync(orphan);

        fixture.Model.Perushim.Should().BeEmpty();
    }

    [Fact]
    public async Task ShowPerushForSearch_AlreadyChecked_IsANoOp()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        fixture.Model.ToggleCheckedPerush(2);

        // Re-showing the same perush must not evict it from the list.
        fixture.Model.ShowPerushForSearch(2);

        fixture.Model.CheckedPerushim.Should().Equal(2);
    }

    [Fact]
    public async Task ToggleCheckedPerush_AtTheLimit_RejectsNewPerushim()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);
        fixture.Preferences.InlineCommentaryLimit = 1;

        fixture.Model.ToggleCheckedPerush(1);
        fixture.Model.ToggleCheckedPerush(2);

        fixture.Model.CheckedPerushim.Should().Equal(1);
    }

    [Fact]
    public async Task ToggleCheckedPerush_WithoutUnit_StillTracksChecks()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        // With no unit on screen the toggle updates the checked list and
        // skips the per-row refill entirely.
        fixture.Model.ToggleCheckedPerush(1);

        fixture.Model.CheckedPerushim.Should().Equal(1);
    }

    [Fact]
    public async Task GetPerushimForRow_CoveredPerekWithoutChapter_YieldsEmpty()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        // Perek 4 is rendered by the Haftarah section but its chapter never
        // loaded — the lookup falls back to an empty list.
        fixture.Model.GetPerushimForRow(4, 1).Should().BeEmpty();
    }

    [Fact]
    public async Task RecitationAvailability_NoUnit_StaysDisabled()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();

        // No unit on screen — nothing can have audio.
        fixture.Model.RefreshRecitationAvailability();
        fixture.Model.HasCurrentUnitRecitation.Should().BeFalse();
    }

    [Fact]
    public async Task LoadArticles_WithoutACurrentUnit_IsDropped()
    {
        var articles = new List<Article> { new() { Id = 7, Abstract = "a", AuthorId = 1, PerekId = 1 } };
        await using var fixture = new Fixture(articles);
        await fixture.Initialize();
        var orphan = new ParashaUnit
        {
            UnitId = 1, Slug = "1", SeferId = 1, SeferName = "בראשית",
            Order = 1, Heading = "בראשית",
            TorahRange = new ScriptureRange { StartPerekId = 1, StartPasuk = 2, EndPerekId = 3, EndPasuk = 4 }
        };

        await fixture.Model.LoadArticlesAsync(orphan);

        fixture.Model.Articles.Should().BeEmpty();
    }

    [Fact]
    public async Task CommentaryLimitShrink_WithoutUnit_SkipsTheRowRefill()
    {
        await using var fixture = new Fixture();
        await fixture.Initialize();
        fixture.Model.CheckedPerushim = [1, 2];

        // The preference listener trims the checked list even while no unit
        // is loaded — the per-row refill is skipped instead of crashing.
        fixture.Preferences.InlineCommentaryLimit = 1;

        fixture.Model.CheckedPerushim.Should().Equal(1);
    }

    [Fact]
    public async Task DefaultArticlesLoader_ReadsTheStarterSnapshot()
    {
        // The production loader reads StarterService's in-memory snapshot —
        // an unloaded snapshot just yields an empty list.
        var loader = (Func<int, Task<List<Article>>>)typeof(ParashaViewModel)
            .GetProperty("DefaultArticlesLoader", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!
            .GetValue(null)!;

        (await loader(1)).Should().BeEmpty();
    }

    [Fact]
    public async Task LoadWeeklyParasha_OrdinaryWeek_NavigatesToWeeklyUnit()
    {
        // 29 Tishrei 5785 (Thu) — the coming Shabbat reads נח (index 1).
        await using var fixture = new Fixture(allUnits: true, hebrewDateProvider: () => 57850129);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(10);

        var target = fixture.Model.ResolveWeeklyParasha();
        target.Should().NotBeNull();
        target!.ReadingTitle.Should().Be("פרשת נח");
        target.HolidayName.Should().BeNull();
        target.UnitId.Should().Be(2);

        var requested = new List<int>();
        fixture.Model.NavigationRequested += (_, index) => requested.Add(index);
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);

        fixture.Model.UnitId.Should().Be(2);
        fixture.Model.Title.Should().Be("פרשת נח");
        requested.Should().Equal(1); // carousel index of unit 2
    }

    [Fact]
    public async Task LoadWeeklyParasha_AlreadyThere_DoesNotReload()
    {
        await using var fixture = new Fixture(allUnits: true, hebrewDateProvider: () => 57850129);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(2);

        var requested = new List<int>();
        fixture.Model.NavigationRequested += (_, index) => requested.Add(index);
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);

        fixture.Model.UnitId.Should().Be(2);
        requested.Should().BeEmpty("reselecting the current parasha is a no-op");
    }

    [Fact]
    public async Task LoadWeeklyParasha_JoinedWeek_LandsOnFirstPortionWithPairTitle()
    {
        // Shabbat of Mar 21 2020 — ויקהל-פקודי joined (indexes 21, 22).
        var gregorian = new DateTime(2020, 3, 21);
        var calendar = new System.Globalization.HebrewCalendar();
        var dateNum = HebrewDateHelper.HebrewDateToNumber(
            (calendar.GetYear(gregorian), calendar.GetMonth(gregorian), calendar.GetDayOfMonth(gregorian)));

        await using var fixture = new Fixture(allUnits: true, hebrewDateProvider: () => dateNum);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        var target = fixture.Model.ResolveWeeklyParasha();
        target.Should().NotBeNull();
        target!.ReadingTitle.Should().Be("פרשת ויקהל-פקודי");
        target.UnitId.Should().Be(22);

        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);
        fixture.Model.UnitId.Should().Be(22);
        fixture.Model.Title.Should().Be("פרשת ויקהל");
    }

    [Fact]
    public async Task LoadWeeklyParasha_FestivalWeek_ConfirmsThenOffersNextRegular()
    {
        // 17 Tishrei 5785 — שבת חול המועד סוכות: no ordinary parasha; the
        // offer targets בראשית of the following Shabbat (24 Tishrei).
        await using var fixture = new Fixture(allUnits: true, hebrewDateProvider: () => 57850117);
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(5);

        var target = fixture.Model.ResolveWeeklyParasha();
        target.Should().NotBeNull();
        target!.HolidayName.Should().Be("סוכות");
        target.HolidayShabbatDateText.Should().NotBeNullOrEmpty();
        target.UnitId.Should().Be(1);
        target.ReadingTitle.Should().Be("פרשת בראשית");

        // Declining keeps the reader where it is.
        WeeklyParashaTarget? asked = null;
        fixture.Model.ConfirmHolidayReading = t =>
        {
            asked = t;
            return Task.FromResult(false);
        };
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);
        asked.Should().Be(target);
        fixture.Model.UnitId.Should().Be(5);

        // Accepting navigates to the next regular reading.
        fixture.Model.ConfirmHolidayReading = _ => Task.FromResult(true);
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);
        fixture.Model.UnitId.Should().Be(1);
    }

    [Fact]
    public async Task ResolveWeeklyParasha_ShortCatalog_NoOpsGracefully()
    {
        // A partial catalog (fresh install with the minimal seed) cannot
        // materialize a late-cycle index — the action no-ops rather than
        // navigating to an arbitrary unit.
        await using var fixture = new Fixture(hebrewDateProvider: () => 57850301); // ויגש/מקץ week — index ≥ 8
        await fixture.Initialize();
        await fixture.Model.LoadByUnitIdAsync(1);

        fixture.Model.ResolveWeeklyParasha().Should().BeNull();
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);
        fixture.Model.UnitId.Should().Be(1);
    }

    [Fact]
    public async Task ResolveWeeklyParasha_UnloadedCatalog_ReturnsNull()
    {
        // A direct call ahead of the service warm-up has no catalog to map
        // parasha indexes onto — resolution no-ops instead of navigating.
        await using var fixture = new Fixture(hebrewDateProvider: () => 57850129);
        await fixture.Initialize();

        fixture.Parasha.IsLoaded.Should().BeFalse();
        fixture.Model.ResolveWeeklyParasha().Should().BeNull();
    }

    [Fact]
    public async Task LoadWeeklyParasha_LoadFailure_StaysPutThenRecovers()
    {
        // No packaged tanah database at all: the first tap fails inside
        // LoadAsync — the command must not fault or move the reader, and the
        // service must stay unloaded so the next tap retries.
        await using var fixture = new Fixture(allUnits: true, skipParashaSeed: true,
            hebrewDateProvider: () => 57850129);
        await fixture.Initialize();

        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);

        fixture.Parasha.IsLoaded.Should().BeFalse();
        fixture.Model.UnitId.Should().Be(0);

        // Once the catalog arrives (a later refresh or install repair), the
        // same tap resolves the weekly reading and navigates to it.
        await fixture.SeedFullDivisionAsync();
        await fixture.Model.LoadWeeklyParashaCommand.ExecuteAsync(null);

        fixture.Model.UnitId.Should().Be(2);
        fixture.Model.Title.Should().Be("פרשת נח");
    }
}
