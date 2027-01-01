using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using FluentAssertions;
using System.Reflection;

namespace BibleOnSite.Tests.ViewModels;

/// <summary>
/// Tests for perushim checkbox toggle, persistence across navigation, and note filtering.
/// Covers bugs: checked perushim clearing after navigation, notes not appearing for checked perushim.
/// </summary>
public class PerekViewModelPerushimTests
{
    #region ToggleCheckedPerush

    [Fact]
    public void ToggleCheckedPerush_ShouldAddPerushToCheckedList()
    {
        var vm = CreateViewModelWithPerushim();

        vm.ToggleCheckedPerush(1);

        vm.IsPerushChecked(1).Should().BeTrue();
        vm.CheckedPerushim.Should().Contain(1);
    }

    [Fact]
    public void ToggleCheckedPerush_ShouldRemovePerushWhenCalledTwice()
    {
        var vm = CreateViewModelWithPerushim();

        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(1);

        vm.IsPerushChecked(1).Should().BeFalse();
        vm.CheckedPerushim.Should().NotContain(1);
    }

    [Fact]
    public void ToggleCheckedPerush_ShouldAllowMultipleChecked()
    {
        var vm = CreateViewModelWithPerushim();

        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(2);

        vm.IsPerushChecked(1).Should().BeTrue();
        vm.IsPerushChecked(2).Should().BeTrue();
        vm.CheckedPerushim.Should().HaveCount(2);
    }

    [Fact]
    public void IsPerushChecked_ShouldReturnFalseForUncheckedPerush()
    {
        var vm = CreateViewModelWithPerushim();

        vm.IsPerushChecked(1).Should().BeFalse();
        vm.IsPerushChecked(999).Should().BeFalse();
    }

    #endregion

    #region CheckedPerushim Persistence Across Navigation

    [Fact]
    public void SetPerek_ShouldClearPasukSelectionButNotCheckedPerushim()
    {
        var perek1 = CreatePerekWithPasukim(1);
        var perek2 = CreatePerekWithPasukim(2);

        var vm = CreateViewModel(id => id == 1 ? perek1 : perek2);
        vm.LoadByPerekId(1);

        // Check some perushim and select some pasukim
        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(2);
        vm.ToggleSelectedPasuk(1);
        vm.ToggleSelectedPasuk(2);

        vm.CheckedPerushim.Should().HaveCount(2);
        vm.SelectedPasukNums.Should().HaveCount(2);

        // Navigate to a different perek
        vm.LoadByPerekId(2);

        // Pasuk selection should be cleared
        vm.SelectedPasukNums.Should().BeEmpty();
        // But checked perushim should persist!
        vm.CheckedPerushim.Should().HaveCount(2);
        vm.IsPerushChecked(1).Should().BeTrue();
        vm.IsPerushChecked(2).Should().BeTrue();
    }

    [Fact]
    public void SetPerek_ShouldClearIsSelectedOnOldPerekPasukim()
    {
        var perek1 = CreatePerekWithPasukim(1);
        var perek2 = CreatePerekWithPasukim(2);

        var vm = CreateViewModel(id => id == 1 ? perek1 : perek2);
        vm.LoadByPerekId(1);

        vm.ToggleSelectedPasuk(1);
        perek1.Pasukim![0].IsSelected.Should().BeTrue();

        vm.LoadByPerekId(2);

        // Old perek's pasukim should have IsSelected cleared
        perek1.Pasukim.Should().AllSatisfy(p => p.IsSelected.Should().BeFalse());
    }

    #endregion

    #region FillFilteredPerushContents

    [Fact]
    public void FocusedVerseShowsAllItsCommentaries_RegardlessOfInlineSelection()
    {
        var vm = CreateViewModelWithPerushimAndNotes();
        vm.ToggleCheckedPerush(2);
        vm.Perek!.Pasukim[0].PerushNotes.Should().ContainSingle().Which.PerushName.Should().Be("אבן עזרא");
        var focused = vm.GetPerushimForPasuk(1);
        focused.Select(n => n.PerushName).Should().Equal("רש\"י", "אבן עזרא");
        focused[0].NoteContents.Should().Equal("בראשית - בשביל התורה");
        vm.GetPerushimForPasuk(3).Should().ContainSingle().Which.NoteContents.Should().Equal("ויאמר - note 1", "ויאמר - note 2");
        vm.GetPerushimForPasuk(4).Should().BeEmpty();
        vm.IsPerushChecked(1).Should().BeFalse("focusing a verse must not change inline filters");
    }

    [Fact]
    public void RefreshingWithNoCheckedPerushimDoesNotRebindEmptyVerseNotes()
    {
        var vm = CreateViewModelWithPerushimAndNotes();
        var pasuk = vm.Perek!.Pasukim[0];
        var original = pasuk.PerushNotes;
        var changes = 0;
        pasuk.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(Pasuk.PerushNotes))
            {
                changes++;
            }
        };

        typeof(PerekViewModel)
            .GetMethod("FillFilteredPerushContents", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(vm, null);

        pasuk.PerushNotes.Should().BeSameAs(original);
        changes.Should().Be(0);
    }

    [Fact]
    public void ToggleCheckedPerush_ShouldPopulatePerushNotesOnPasukim()
    {
        var vm = CreateViewModelWithPerushimAndNotes();

        // Initially no notes should be shown (nothing checked)
        vm.Perek!.Pasukim![0].PerushNotes.Should().BeEmpty();

        // Check Rashi (id=1)
        vm.ToggleCheckedPerush(1);

        // Pasuk 1 should now have Rashi's note
        vm.Perek.Pasukim[0].PerushNotes.Should().HaveCount(1);
        vm.Perek.Pasukim[0].PerushNotes[0].PerushName.Should().Be("רש\"י");
        vm.Perek.Pasukim[0].PerushNotes[0].NoteContents.Should().ContainSingle()
            .Which.Should().Be("בראשית - בשביל התורה");
    }

    [Fact]
    public void ToggleCheckedPerush_PropagatesTheStoredMetricToInlineAndFocusedDisplays()
    {
        var vm = CreateViewModelWithPerushimAndNotes();
        var metric = new ReadingMetric
        {
            WordCount = 880,
            EstimatedSeconds = 240,
            WordsPerMinute = 220,
            CalcVersion = 1,
            SourceHash = "hash",
        };
        vm.Perushim.Single(perush => perush.Id == 1).ReadingMetric = metric;

        vm.ToggleCheckedPerush(1);

        vm.Perek!.Pasukim[0].PerushNotes.Single(note => note.PerushId == 1)
            .ReadingTimeBadge.Should().Be("זמן קריאה משוער: 4 דקות");
        vm.GetPerushimForPasuk(1).Single(note => note.PerushId == 1)
            .ReadingMetric.Should().BeSameAs(metric);
    }

    [Fact]
    public void FocusedVerseWithAStaleCatalogIdLeavesItsReadingMetricEmpty()
    {
        var vm = CreateViewModelWithPerushimAndNotes();
        var field = typeof(PerekViewModel).GetField("_perushNotesCache",
            BindingFlags.NonPublic | BindingFlags.Instance);
        var notes = (List<PerekPerushNote>)field!.GetValue(vm)!;
        notes.Add(new()
        {
            PerushId = 999,
            PerushName = "פירוש ישן",
            PerekId = 1,
            Pasuk = 1,
            NoteIdx = 0,
            NoteContent = "ערכים שנשארו מחבילה קודמת"
        });

        var stale = vm.GetPerushimForPasuk(1).Single(note => note.PerushId == 999);

        stale.ReadingMetric.Should().BeNull("a note whose perush is absent from the catalog has no stored metric to surface");
        stale.ReadingTimeBadge.Should().BeNull();
    }

    [Fact]
    public void ToggleCheckedPerush_ShouldShowMultiplePerushimOnSamePasuk()
    {
        var vm = CreateViewModelWithPerushimAndNotes();

        // Check both Rashi and Ibn Ezra
        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(2);

        // Pasuk 1 should have notes from both, ordered by priority
        vm.Perek!.Pasukim![0].PerushNotes.Should().HaveCount(2);
        // Rashi (priority=100) before Ibn Ezra (priority=200)
        vm.Perek.Pasukim[0].PerushNotes[0].PerushName.Should().Be("רש\"י");
        vm.Perek.Pasukim[0].PerushNotes[1].PerushName.Should().Be("אבן עזרא");
    }

    [Fact]
    public void UncheckedPerush_ShouldNotShowNotes()
    {
        var vm = CreateViewModelWithPerushimAndNotes();

        // Check Rashi, then uncheck
        vm.ToggleCheckedPerush(1);
        vm.Perek!.Pasukim![0].PerushNotes.Should().HaveCount(1);

        vm.ToggleCheckedPerush(1);
        vm.Perek.Pasukim[0].PerushNotes.Should().BeEmpty();
    }

    [Fact]
    public void FillFilteredPerushContents_ShouldOnlyShowNotesForCheckedPerushim()
    {
        var vm = CreateViewModelWithPerushimAndNotes();

        // Only check Ibn Ezra (id=2)
        vm.ToggleCheckedPerush(2);

        // Pasuk 1 should only show Ibn Ezra's note
        vm.Perek!.Pasukim![0].PerushNotes.Should().HaveCount(1);
        vm.Perek.Pasukim[0].PerushNotes[0].PerushName.Should().Be("אבן עזרא");

        // Pasuk 2 should have no notes (Ibn Ezra has none there)
        vm.Perek.Pasukim[1].PerushNotes.Should().BeEmpty();
    }

    [Fact]
    public void FillFilteredPerushContents_ShouldHandleMultipleNotesPerPasuk()
    {
        var vm = CreateViewModelWithPerushimAndNotes();

        // Check Rashi — pasuk 3 has two Rashi notes (note_idx 0 and 1)
        vm.ToggleCheckedPerush(1);

        vm.Perek!.Pasukim![2].PerushNotes.Should().HaveCount(1);
        vm.Perek.Pasukim[2].PerushNotes[0].NoteContents.Should().HaveCount(2);
        vm.Perek.Pasukim[2].PerushNotes[0].NoteContents[0].Should().Be("ויאמר - note 1");
        vm.Perek.Pasukim[2].PerushNotes[0].NoteContents[1].Should().Be("ויאמר - note 2");
    }

    #endregion

    #region Perushim Selection Counter (#2471)

    [Fact]
    public void PerushimSelectionStatus_ReflectsCheckedCountOutOfConfiguredLimit()
    {
        var vm = CreateViewModelWithPerushim();

        vm.PerushimSelectionStatus.Should().Be("נבחרו 0 מתוך 5");

        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(2);

        vm.PerushimSelectionStatus.Should().Be("נבחרו 2 מתוך 5");
    }

    [Fact]
    public void PerushimSelectionStatus_UsesConfiguredLimit_NotHardcodedFive()
    {
        var vm = CreateViewModelWithPerushim();
        vm.InlineCommentaryLimit.Should().Be(5);

        var preferences = GetPreferences(vm);
        preferences.InlineCommentaryLimit = 3;

        vm.PerushimSelectionStatus.Should().Be("נבחרו 0 מתוך 3");
    }

    [Fact]
    public void PerushimLimitReached_FalseBelowLimit_TrueAtLimit()
    {
        var vm = CreateViewModelWithPerushim();
        GetPreferences(vm).InlineCommentaryLimit = 2;

        vm.PerushimLimitReached.Should().BeFalse();

        vm.ToggleCheckedPerush(1);
        vm.PerushimLimitReached.Should().BeFalse();

        vm.ToggleCheckedPerush(2);
        vm.PerushimLimitReached.Should().BeTrue();
    }

    [Fact]
    public void PerushimLimitReached_ClearsImmediatelyOnDeselect()
    {
        var vm = CreateViewModelWithPerushim();
        GetPreferences(vm).InlineCommentaryLimit = 2;
        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(2);
        vm.PerushimLimitReached.Should().BeTrue();

        vm.ToggleCheckedPerush(2);

        vm.PerushimLimitReached.Should().BeFalse();
        vm.PerushimSelectionStatus.Should().Be("נבחרו 1 מתוך 2");
    }

    [Fact]
    public void ToggleCheckedPerush_RaisesPropertyChangedForSelectionStatus()
    {
        var vm = CreateViewModelWithPerushim();
        var changed = new List<string>();
        vm.PropertyChanged += (_, e) => changed.Add(e.PropertyName ?? string.Empty);

        vm.ToggleCheckedPerush(1);

        changed.Should().Contain(nameof(PerekViewModel.PerushimSelectionStatus));
        changed.Should().Contain(nameof(PerekViewModel.PerushimLimitReached));
    }

    private static PreferencesService GetPreferences(PerekViewModel vm)
    {
        var field = typeof(PerekViewModel).GetField("_preferencesService",
            BindingFlags.NonPublic | BindingFlags.Instance)!;
        return (PreferencesService)field.GetValue(vm)!;
    }

    #endregion

    #region PerushNameFilter — picker rows (#3306)

    [Fact]
    public void PerushNameFilter_NarrowsRowsToMatchingNames_TheReportedCase()
    {
        // The report: typing אונקלוס left every commentary visible because the
        // list only scrolled to the first match. FilteredPerushim is what the
        // picker's rows bind — unrelated names must leave the collection.
        var vm = CreateViewModelWithFullPicker();

        vm.PerushNameFilter = "אונקלוס";

        vm.FilteredPerushim.Select(p => p.Name).Should().Equal("תרגום אונקלוס");
    }

    [Fact]
    public void PerushNameFilter_KeepsLaterMatchesAndTheirOriginalOrder()
    {
        var vm = CreateViewModelWithFullPicker();

        vm.PerushNameFilter = "תרגום";

        vm.FilteredPerushim.Select(p => p.Name)
            .Should().Equal("תרגום אונקלוס", "תרגום יונתן");
    }

    [Fact]
    public void PerushNameFilter_MatchesPartialAndNormalizedInput()
    {
        var vm = CreateViewModelWithFullPicker();

        // A suffix of a name still matches — the filter is a containment check.
        vm.PerushNameFilter = "סעדיה";
        vm.FilteredPerushim.Select(p => p.Name).Should().Equal("ר' סעדיה גאון");

        // Niqqud and quote variants normalize away on both sides.
        vm.PerushNameFilter = "רשי";
        vm.FilteredPerushim.Select(p => p.Name).Should().Equal("רש\"י");
        vm.PerushNameFilter = "רַשִּׁי";
        vm.FilteredPerushim.Select(p => p.Name).Should().Equal("רש\"י");
    }

    [Fact]
    public void PerushNameFilter_WhitespaceRestoresTheFullList()
    {
        var vm = CreateViewModelWithFullPicker();
        var all = vm.Perushim;

        vm.PerushNameFilter = "   ";
        vm.FilteredPerushim.Should().Equal(all);

        vm.PerushNameFilter = "אונקלוס";
        vm.FilteredPerushim.Should().HaveCount(1);

        vm.PerushNameFilter = string.Empty;
        vm.FilteredPerushim.Should().Equal(all, "clearing the query restores every row");
    }

    [Fact]
    public void PerushNameFilter_RaisesFilteredPerushimChangedSoRowsRebind()
    {
        var vm = CreateViewModelWithFullPicker();
        var changed = new List<string>();
        vm.PropertyChanged += (_, e) => changed.Add(e.PropertyName ?? string.Empty);

        vm.PerushNameFilter = "אונקלוס";

        changed.Should().Contain(nameof(PerekViewModel.FilteredPerushim),
            "the picker rows rebind only when the filter republishes the collection");
        changed.Should().Contain(nameof(PerekViewModel.PerushimEmptyMessage));
    }

    [Fact]
    public void PerushNameFilter_MissShowsTheNoResultsStateWithoutTheDownloadPrompt()
    {
        // A name-search miss inside an installed package must say "no matches"
        // — never suggest downloading an already-installed package (#3306).
        var vm = CreateViewModelWithFullPicker();

        vm.PerushNameFilter = "אין פירוש כזה";

        vm.FilteredPerushim.Should().BeEmpty();
        vm.PerushimEmptyMessage.Should().Be("לא נמצאו פירושים תואמים");
        vm.ShowDownloadPerushimButton.Should().BeFalse();
    }

    [Fact]
    public void PerushNameFilter_PreservesHiddenSelectionsAndTheLimit()
    {
        var vm = CreateViewModelWithFullPicker();
        vm.ToggleCheckedPerush(1); // תרגום אונקלוס
        vm.ToggleCheckedPerush(3); // רש"י

        vm.PerushNameFilter = "יונתן";

        // Hidden checked rows still count toward the limit and the counter.
        vm.CheckedPerushim.Should().Equal(1, 3);
        vm.PerushimSelectionStatus.Should().Be("נבחרו 2 מתוך 5");

        // Toggling a visible row acts on that perush, not the row position.
        vm.ToggleCheckedPerush(2); // תרגום יונתן
        vm.CheckedPerushim.Should().Equal(1, 3, 2);

        // Clearing the filter shows every row with its checked state intact.
        vm.PerushNameFilter = string.Empty;
        vm.FilteredPerushim.Should().HaveCount(4);
        vm.IsPerushChecked(1).Should().BeTrue();
        vm.IsPerushChecked(3).Should().BeTrue();
        vm.IsPerushChecked(2).Should().BeTrue();
    }

    [Fact]
    public void PerushNameFilter_HiddenCheckedRowsStillConsumeLimitSlots()
    {
        var vm = CreateViewModelWithFullPicker();
        GetPreferences(vm).InlineCommentaryLimit = 2;
        vm.ToggleCheckedPerush(1);
        vm.ToggleCheckedPerush(3);

        // רש"י is hidden by the filter yet still holds a slot — a fourth
        // visible perush cannot be checked past the limit.
        vm.PerushNameFilter = "יונתן";
        vm.ToggleCheckedPerush(2);

        vm.IsPerushChecked(2).Should().BeFalse();
        vm.PerushimLimitReached.Should().BeTrue();
    }

    #endregion

    #region Helpers

    private static PerekViewModel CreateViewModel(Func<int, Perek?> loader)
    {
        var storage = new InMemoryPreferencesStorage();
        var preferences = PreferencesService.CreateForTesting(storage);
        return new PerekViewModel(preferences, loader);
    }

    private static PerekViewModel CreateViewModelWithPerushim()
    {
        var perek = CreatePerekWithPasukim(1);
        var vm = CreateViewModel(_ => perek);
        vm.LoadByPerekId(1);

        // Set perushim list (public property)
        vm.Perushim = new List<Perush>
        {
            new() { Id = 1, Name = "רש\"י", Priority = 100 },
            new() { Id = 2, Name = "אבן עזרא", Priority = 200 },
        };

        return vm;
    }

    /// <summary>
    /// The report's picker (#3306): an installed notes package and the
    /// commentaries the screenshot showed — the targumim first, then רש"י
    /// and ר' סעדיה גאון.
    /// </summary>
    private static PerekViewModel CreateViewModelWithFullPicker()
    {
        var vm = CreateViewModelWithPerushim();
        vm.Perushim = new List<Perush>
        {
            new() { Id = 1, Name = "תרגום אונקלוס", Priority = 10 },
            new() { Id = 2, Name = "תרגום יונתן", Priority = 20 },
            new() { Id = 3, Name = "רש\"י", Priority = 100 },
            new() { Id = 4, Name = "ר' סעדיה גאון", Priority = 300 },
        };
        vm.PerushimCatalogAvailable = true;
        vm.PerushimNotesAvailable = true;
        return vm;
    }

    private static PerekViewModel CreateViewModelWithPerushimAndNotes()
    {
        var perek = CreatePerekWithPasukim(1);
        var vm = CreateViewModel(_ => perek);
        vm.LoadByPerekId(1);

        vm.Perushim = new List<Perush>
        {
            new() { Id = 1, Name = "רש\"י", Priority = 100 },
            new() { Id = 2, Name = "אבן עזרא", Priority = 200 },
        };

        // Inject notes cache via reflection (private field)
        var notes = new List<PerekPerushNote>
        {
            new() { PerushId = 1, PerushName = "רש\"י", PerekId = 1, Pasuk = 1, NoteIdx = 0, NoteContent = "בראשית - בשביל התורה" },
            new() { PerushId = 2, PerushName = "אבן עזרא", PerekId = 1, Pasuk = 1, NoteIdx = 0, NoteContent = "בראשית ברא - הפועל" },
            new() { PerushId = 1, PerushName = "רש\"י", PerekId = 1, Pasuk = 2, NoteIdx = 0, NoteContent = "והארץ היתה תהו" },
            new() { PerushId = 1, PerushName = "רש\"י", PerekId = 1, Pasuk = 3, NoteIdx = 0, NoteContent = "ויאמר - note 1" },
            new() { PerushId = 1, PerushName = "רש\"י", PerekId = 1, Pasuk = 3, NoteIdx = 1, NoteContent = "ויאמר - note 2" },
        };

        var field = typeof(PerekViewModel).GetField("_perushNotesCache",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
        field!.SetValue(vm, notes);

        return vm;
    }

    private static Perek CreatePerekWithPasukim(int perekId)
    {
        return new Perek
        {
            PerekId = perekId,
            PerekNumber = 1,
            Date = "2026-01-20",
            HebDate = "תשרי",
            HasRecording = false,
            Header = "Header",
            SeferId = 1,
            SeferName = "בראשית",
            SeferTanahUsName = "Genesis",
            Tseit = "18:00",
            Pasukim = new List<Pasuk>
            {
                new() { PasukNum = 1, Text = "בראשית ברא אלהים" },
                new() { PasukNum = 2, Text = "והארץ היתה תהו ובהו" },
                new() { PasukNum = 3, Text = "ויאמר אלהים יהי אור" },
            }
        };
    }

    #endregion
}
