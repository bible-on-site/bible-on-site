using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using FluentAssertions;
using System.Reflection;

namespace BibleOnSite.Tests.ViewModels;

/// <summary>
/// Reading-position progress on the view model (issue #2607): scroll anchors
/// replay once the async metric attach lands, fractions come from the stored
/// pasuk/note units, and missing metrics hide the bars rather than fabricating
/// a position.
/// </summary>
public class PerekReadingProgressTests
{
	private static readonly ReadingMetric Metric = new()
	{
		WordCount = 100,
		EstimatedSeconds = 27,
		WordsPerMinute = 220,
		CalcVersion = 1,
		SourceHash = "hash",
	};

	private static readonly IReadOnlyList<ReadingProgressUnit> Units =
	[
		new() { Key = "1", WordCount = 40, CumulativeWords = 40 },
		new() { Key = "2", WordCount = 60, CumulativeWords = 100 },
	];

	private sealed class FakePerekDataService()
		: PerekDataService(LocalDatabaseService.Instance)
	{
		public TaskCompletionSource<ReadingMetric?> MetricRead { get; } =
			new(TaskCreationOptions.RunContinuationsAsynchronously);
		public IReadOnlyList<ReadingProgressUnit> StoredUnits { get; set; } = [];

		public override Task<ReadingMetric?> GetReadingMetricAsync(int perekId)
		{
			ArgumentOutOfRangeException.ThrowIfNegativeOrZero(perekId);
			return MetricRead.Task;
		}

		public override Task<IReadOnlyList<ReadingProgressUnit>> GetPasukProgressUnitsAsync(
			int perekId)
		{
			ArgumentOutOfRangeException.ThrowIfNegativeOrZero(perekId);
			return Task.FromResult(StoredUnits);
		}
	}

	private static PerekViewModel CreateViewModel(PerekDataService? dataService = null)
	{
		var storage = new InMemoryPreferencesStorage();
		var preferences = PreferencesService.CreateForTesting(storage);
		return new PerekViewModel(preferences, _ => null, dataService,
			null, null, null, null, null);
	}

	private static Perek CreatePerek(int perekId = 1) => new()
	{
		PerekId = perekId,
		PerekNumber = 1,
		SeferId = 1,
		SeferName = "בראשית",
		SeferTanahUsName = "Genesis",
		Header = "Header",
		Date = "2026-01-20",
		HebDate = "תשרי",
		Tseit = "18:00",
		Pasukim = [],
	};

	[Fact]
	public void UpdateReadingProgress_UnitsAndMetricSet_ComputesFraction()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		// Pasuk 1 anchors → 0 words passed its own count → 0%.
		vm.ReadingProgress.Should().Be(0);
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		// Pasuk 2 anchors → 40 of 100 words passed → 40%.
		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9);
	}

	[Fact]
	public void UpdateReadingProgress_PerekAxis_KeepsPasukGranularity()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		vm.UpdateReadingProgress(2, contentEndVisible: false,
			perushBlockFractions: new Dictionary<int, double> { [1] = 0.5 });

		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"the measured shares belong only to commentary blocks inside the anchor row");
	}

	[Fact]
	public void UpdateReadingProgress_ContentTailVisible_ReportsFullyRead()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: true);

		vm.ReadingProgress.Should().Be(1);
	}

	[Fact]
	public void UpdateReadingProgress_NoUnitsOrMetric_StaysHidden()
	{
		var vm = CreateViewModel();
		vm.Perek = CreatePerek();

		vm.UpdateReadingProgress(3, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_NoPerek_StaysHidden()
	{
		var vm = CreateViewModel();
		// vm.Perek is null — the anchor is still captured for a later perek.
		vm.UpdateReadingProgress(2, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_EmptyUnits_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = [];
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_ZeroWordCountMetric_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = new ReadingMetric { WordCount = 0 };
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_AnchorOutsideUnits_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		// Pasuk 42 has no stored unit — the anchor can't be word-weighted.
		vm.UpdateReadingProgress(42, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public async Task UpdateReadingProgress_ScrollBeforeMetricAttach_ReplaysAnchor()
	{
		var fake = new FakePerekDataService { StoredUnits = Units };
		var vm = CreateViewModel(fake);
		vm.Perek = CreatePerek();

		// The scroll fires while the sqlite read is still pending: nothing to
		// compute with yet, but the anchor must be captured for replay.
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.ReadingProgress.Should().Be(0);

		fake.MetricRead.SetResult(Metric);
		var deadline = DateTime.UtcNow.AddSeconds(5);
		while (vm.ReadingProgress == 0 && DateTime.UtcNow < deadline)
		{
			await Task.Delay(20);
		}

		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"the captured anchor replays once the stored units attach");
	}

	[Fact]
	public async Task UpdateTikkunReadingProgress_ScrollBeforeMetricAttach_ReplaysTheTikkunAnchor()
	{
		var fake = new FakePerekDataService { StoredUnits = Units };
		var vm = CreateViewModel(fake);
		vm.Perek = CreatePerek();
		vm.IsTikkunKorimEnabled = true;

		vm.UpdateTikkunReadingProgress(2, contentEndVisible: false);
		vm.ReadingProgress.Should().Be(0);

		fake.MetricRead.SetResult(Metric);
		var deadline = DateTime.UtcNow.AddSeconds(5);
		while (vm.ReadingProgress == 0 && DateTime.UtcNow < deadline)
		{
			await Task.Delay(20);
		}

		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"the active תיקון surface replays its own captured anchor");
	}

	[Fact]
	public void PerushProgress_MergesSelectedNotesOntoThePasukRows()
	{
		var vm = CreatePerushProgressViewModel();

		vm.ToggleCheckedPerush(2);
		vm.ToggleCheckedPerush(1);

		vm.HasPerushReadingProgress.Should().BeTrue();
		vm.ShowPerushReadingProgress.Should().BeTrue();
		vm.UpdateReadingProgress(1, contentEndVisible: false);
		vm.PerushReadingProgress.Should().Be(0);
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.PerushReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"pasuk 1 carries 40 + 20 of the selected 150 commentary words");
		vm.UpdateReadingProgress(3, contentEndVisible: false);
		vm.PerushReadingProgress.Should().BeApproximately(0.8, 1e-9);
		vm.UpdateReadingProgress(4, contentEndVisible: false);
		vm.PerushReadingProgress.Should().Be(1,
			"the zero-word row after the final note keeps the position complete instead of snapping back to zero");
	}

	[Fact]
	public void PerushProgress_BlockFractions_WeightOnlyTheirOwnRenderedBlocks()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(2);
		vm.ToggleCheckedPerush(1);

		vm.UpdateReadingProgress(1, contentEndVisible: false,
			perushBlockFractions: new Dictionary<int, double> { [1] = 0.5, [2] = 1 });

		vm.PerushReadingProgress.Should().BeApproximately(40.0 / 150.0, 1e-9,
			"half of the 40-word block plus all of the separate 20-word block passed");
	}

	[Fact]
	public void PerushProgress_AnchorPasukFraction_UsesThatPasusksPerushBlock()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);

		vm.UpdateReadingProgress(2, contentEndVisible: false,
			perushBlockFractions: new Dictionary<int, double> { [1] = 0.5 });

		vm.PerushReadingProgress.Should().BeApproximately(0.7, 1e-9,
			"40 words before pasuk 2 plus half of its 60-word block is 70 of 100");
	}

	[Fact]
	public void PerushProgress_ContentTailVisible_ReportsFullyRead()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);

		vm.UpdateReadingProgress(1, contentEndVisible: true);

		vm.PerushReadingProgress.Should().Be(1);
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_WithoutALoadedPerek_IsANoOp()
	{
		var vm = CreateViewModel();

		vm.RefreshReadingProgressContentEnd(contentEndVisible: true);

		vm.ReadingProgress.Should().Be(0,
			"a layout pass before the first perek load owns no reading position to complete");
		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_ScrollableWithoutAnAnchor_StaysAtZero()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);

		vm.RefreshReadingProgressContentEnd(contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"a scrollable list at rest has not passed any words");
		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_TikkunAnchor_DoesNotLeakIntoTheRegularList()
	{
		var vm = CreatePerushProgressViewModel();
		vm.UpdateTikkunReadingProgress(2, contentEndVisible: false);
		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9);

		vm.RefreshReadingProgressContentEnd(contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"the regular list reopens at its own first pasuk until its scroller publishes an anchor");
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_TikkunScroll_KeepsTheRegularListAnchor()
	{
		var vm = CreatePerushProgressViewModel();
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9);
		vm.UpdateTikkunReadingProgress(1, contentEndVisible: false);
		vm.ReadingProgress.Should().Be(0);

		vm.RefreshReadingProgressContentEnd(contentEndVisible: false);

		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"switching back to the regular list restores that surface's own anchor");
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_ReusesTheStoredBlockShares()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);
		vm.UpdateReadingProgress(2, contentEndVisible: false,
			perushBlockFractions: new Dictionary<int, double> { [1] = 0.5 });
		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9);
		vm.PerushReadingProgress.Should().BeApproximately(0.7, 1e-9);

		vm.RefreshReadingProgressContentEnd(contentEndVisible: false);

		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9,
			"the perek axis remains at the pasuk boundary");
		vm.PerushReadingProgress.Should().BeApproximately(0.7, 1e-9,
			"a layout refresh is a remeasurement, not a forced jump back to the row boundary");
	}

	[Fact]
	public void PerushProgress_ShortContentLayout_CompletesWithoutAScrollTick()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);

		vm.RefreshReadingProgressContentEnd(contentEndVisible: true);

		vm.PerushReadingProgress.Should().Be(1,
			"a non-scrollable reading surface already exposes all selected commentary");
	}

	[Fact]
	public void PerushProgress_DeepLinkAnchor_ReplaysWhenSelectionMetricsAttach()
	{
		var vm = CreatePerushProgressViewModel();

		// Search/deep-link scrolling can happen before commentary is selected
		// or before its packaged note metrics finish attaching.
		vm.UpdateReadingProgress(2, contentEndVisible: false,
			perushBlockFractions: new Dictionary<int, double> { [1] = 0.5 });
		vm.ToggleCheckedPerush(1);

		vm.PerushReadingProgress.Should().BeApproximately(0.7, 1e-9,
			"the native-list anchor and measured block share replay without waiting for another scroll tick");
	}

	[Fact]
	public void PerushProgress_UncheckingLastPerush_HidesAndZeroesTheIndicator()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.PerushReadingProgress.Should().BeGreaterThan(0);

		vm.ToggleCheckedPerush(1);

		vm.HasPerushReadingProgress.Should().BeFalse();
		vm.ShowPerushReadingProgress.Should().BeFalse();
		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void PerushProgress_TikkunMode_HidesTheCommentaryIndicatorWithoutLosingProgress()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);
		vm.UpdateReadingProgress(2, contentEndVisible: false);

		vm.IsTikkunKorimEnabled = true;

		vm.HasPerushReadingProgress.Should().BeTrue();
		vm.ShowPerushReadingProgress.Should().BeFalse(
			"תיקון קוראים is a scripture-only surface");
		vm.PerushReadingProgress.Should().BeGreaterThan(0);
	}

	[Fact]
	public void PerushProgress_IncompleteStoredRows_HideTheIndicator()
	{
		var vm = CreatePerushProgressViewModel();
		SetNoteProgressUnits(vm, new Dictionary<int, IReadOnlyList<ReadingProgressUnit>>
		{
			[1] = [NoteUnit("1:0", 30, 30)],
			[2] = [NoteUnit("1:0", 20, 20), NoteUnit("3:0", 30, 50)],
		});

		vm.ToggleCheckedPerush(1);

		vm.HasPerushReadingProgress.Should().BeFalse(
			"the rows total 30 while the stored perush metric expects 100");
		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void PerushProgress_PerekChange_ResetsTheIndicator()
	{
		var vm = CreatePerushProgressViewModel();
		vm.ToggleCheckedPerush(1);
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.PerushReadingProgress.Should().BeGreaterThan(0);

		vm.Perek = CreatePerekWithPasukim(perekId: 2);

		vm.HasPerushReadingProgress.Should().BeFalse();
		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_UnitsWithoutMetric_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		// ReadingMetric stays null: a pack predating the metric tables cannot
		// word-weight the anchor, so the axis hides rather than guessing.
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateReadingProgress_NullWordCountMetric_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = Units;
		perek.ReadingMetric = new ReadingMetric { WordCount = null };
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"an unknown word count is not a verified-empty metric — the axis must hide");
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_EmptyPasukim_StaysAtZero()
	{
		var vm = CreateViewModel();
		// CreatePerek leaves Pasukim empty: even a visible content tail owns no
		// first-pasuk anchor to complete from.
		vm.Perek = CreatePerek();

		vm.RefreshReadingProgressContentEnd(contentEndVisible: true);

		vm.ReadingProgress.Should().Be(0);
	}

	[Fact]
	public void PerushProgress_ForcedIndicatorWithoutBlocks_StaysAtZero()
	{
		var vm = CreatePerushProgressViewModel();
		// The indicator flag is public surface for the reader chrome; a forced
		// or stale flag without the projected blocks must still not fabricate a
		// commentary position.
		vm.HasPerushReadingProgress = true;

		vm.UpdateReadingProgress(2, contentEndVisible: false);

		vm.PerushReadingProgress.Should().Be(0);
	}

	[Fact]
	public void UpdateTikkunReadingProgress_WithoutPerek_StaysHidden()
	{
		var vm = CreateViewModel();

		vm.UpdateTikkunReadingProgress(2, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"a תיקון scroll before the first page has no word-weighted axis to advance");
	}

	[Fact]
	public void UpdateReadingProgress_NullUnits_StaysHidden()
	{
		var vm = CreateViewModel();
		var perek = CreatePerek();
		perek.ProgressUnits = null!;
		perek.ReadingMetric = Metric;
		vm.Perek = perek;

		vm.UpdateReadingProgress(1, contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"a legacy or corrupt pack can deserialize without the units collection");
	}

	[Fact]
	public void RefreshReadingProgressContentEnd_AnchorFromAnotherPerek_FallsBackToFirstPasuk()
	{
		var vm = CreatePerushProgressViewModel();
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.ReadingProgress.Should().BeApproximately(0.4, 1e-9);

		vm.Perek = CreatePerekWithPasukim(perekId: 2);
		vm.RefreshReadingProgressContentEnd(contentEndVisible: false);

		vm.ReadingProgress.Should().Be(0,
			"the old perek's anchor must not move the new page ahead of its first pasuk");
	}

	[Fact]
	public void PerushProgress_AnchorFromAnotherPerek_DoesNotReplay()
	{
		var vm = CreatePerushProgressViewModel();
		vm.UpdateReadingProgress(2, contentEndVisible: false);
		vm.Perek = CreatePerekWithPasukim(perekId: 2);

		vm.ToggleCheckedPerush(1);

		vm.PerushReadingProgress.Should().Be(0,
			"commentary progress replays only an anchor captured on the displayed perek");
	}

	[Fact]
	public void PerushProgress_AnchorBeforeAnyPerek_DoesNotFabricateProgress()
	{
		var vm = CreateViewModel();
		vm.UpdateReadingProgress(2, contentEndVisible: false);

		vm.ToggleCheckedPerush(1);

		vm.PerushReadingProgress.Should().Be(0,
			"there is no displayed commentary whose measured blocks could advance");
	}

	private static PerekViewModel CreatePerushProgressViewModel()
	{
		var vm = CreateViewModel();
		vm.Perek = CreatePerekWithPasukim();
		vm.Perushim =
		[
			Perush(1, 100),
			Perush(2, 50),
		];
		SetNoteProgressUnits(vm, new Dictionary<int, IReadOnlyList<ReadingProgressUnit>>
		{
			[1] = [NoteUnit("1:0", 40, 40), NoteUnit("2:0", 60, 100)],
			[2] = [NoteUnit("1:0", 20, 20), NoteUnit("3:0", 30, 50)],
		});
		return vm;
	}

	private static Perek CreatePerekWithPasukim(int perekId = 1)
	{
		var perek = CreatePerek(perekId);
		perek.ReadingMetric = Metric;
		perek.ProgressUnits = Units;
		perek.Pasukim = Enumerable.Range(1, 4)
			.Select(pasukNum => new Pasuk { PasukNum = pasukNum, Text = "פסוק" })
			.ToList();
		return perek;
	}

	private static Perush Perush(int id, int wordCount) => new()
	{
		Id = id,
		Name = $"פירוש {id}",
		Priority = id,
		ReadingMetric = new ReadingMetric { WordCount = wordCount },
	};

	private static ReadingProgressUnit NoteUnit(string key, int wordCount, int cumulativeWords) => new()
	{
		Key = key,
		WordCount = wordCount,
		CumulativeWords = cumulativeWords,
	};

	private static void SetNoteProgressUnits(PerekViewModel vm,
		IReadOnlyDictionary<int, IReadOnlyList<ReadingProgressUnit>> units) =>
		typeof(PerekViewModel)
			.GetField("_noteProgressUnitsByPerush", BindingFlags.Instance | BindingFlags.NonPublic)!
			.SetValue(vm, units);
}
