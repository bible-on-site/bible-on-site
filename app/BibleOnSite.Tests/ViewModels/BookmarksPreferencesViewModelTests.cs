using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using FluentAssertions;

namespace BibleOnSite.Tests.ViewModels;

[Collection(PreferencesServiceCollection.Name)]
public class BookmarksPreferencesViewModelTests : IDisposable
{
    private readonly InMemoryPreferencesStorage _storage = new();
    private readonly PreferencesService _preferences;
    private readonly Mock<IAppNavigator> _navigator = new();
    private readonly BookmarksPreferencesViewModel _viewModel;

    public BookmarksPreferencesViewModelTests()
    {
        _preferences = PreferencesService.CreateForTesting(_storage);
        _preferences.Load();
        _viewModel = new BookmarksPreferencesViewModel(
            _preferences,
            perekId => perekId == 999 ? null : $"מקור {perekId}",
            _navigator.Object);
    }

    public void Dispose()
    {
        PreferencesService.ResetForTesting();
        DivineNameMasking.Apply(DivineNameMaskingOptions.Disabled);
    }

    [Fact]
    public void EmptyState_StartsVisible_AndRowsAppearSortedByPerekId()
    {
        _viewModel.IsEmpty.Should().BeTrue();
        _viewModel.HasBookmarks.Should().BeFalse();

        _preferences.AddBookmark(4);
        _preferences.AddBookmark(2);

        _viewModel.IsEmpty.Should().BeFalse();
        _viewModel.HasBookmarks.Should().BeTrue();
        _viewModel.Bookmarks.Select(row => row.PerekId).Should().Equal(2, 4);
        _viewModel.Bookmarks[0].DisplayTitle.Should().Be("מקור 2");
        _viewModel.Bookmarks[0].HasCustomName.Should().BeFalse();
    }

    [Fact]
    public void SaveRename_StoresCustomName_AndClearingItRestoresCanonicalSourceTitle()
    {
        _preferences.AddBookmark(2);
        var row = _viewModel.Bookmarks.Single();

        _viewModel.BeginRenameCommand.Execute(row);
        row.IsRenaming.Should().BeTrue();
        row.EditingName = "  פרשת בראשית  ";
        _viewModel.SaveRenameCommand.Execute(row);

        _preferences.GetBookmarkName(2).Should().Be("פרשת בראשית");
        row.IsRenaming.Should().BeFalse();
        row.DisplayTitle.Should().Be("פרשת בראשית");
        row.HasCustomName.Should().BeTrue();
        row.Source.Should().Be("מקור 2", "the canonical source remains visible below the custom name");

        _viewModel.BeginRenameCommand.Execute(row);
        row.EditingName.Should().Be("פרשת בראשית");
        row.EditingName = "   ";
        _viewModel.SaveRenameCommand.Execute(row);

        _preferences.GetBookmarkName(2).Should().BeEmpty();
        row.DisplayTitle.Should().Be("מקור 2");
        row.HasCustomName.Should().BeFalse();
    }

    [Fact]
    public void CancelRename_RevertsEditorWithoutTouchingStoredName()
    {
        _preferences.AddBookmark(2);
        _preferences.SetBookmarkName(2, "ישן");
        var row = _viewModel.Bookmarks.Single();

        _viewModel.BeginRenameCommand.Execute(row);
        row.EditingName = "חדש";
        _viewModel.CancelRenameCommand.Execute(row);

        row.IsRenaming.Should().BeFalse();
        row.EditingName.Should().Be("ישן");
        row.DisplayTitle.Should().Be("ישן");
        _preferences.GetBookmarkName(2).Should().Be("ישן");
    }

    [Fact]
    public void BeginRename_ClosesAnotherOpenEditor()
    {
        _preferences.AddBookmark(2);
        _preferences.AddBookmark(4);
        var first = _viewModel.Bookmarks[0];
        var second = _viewModel.Bookmarks[1];

        _viewModel.BeginRenameCommand.Execute(first);
        _viewModel.BeginRenameCommand.Execute(second);

        first.IsRenaming.Should().BeFalse();
        second.IsRenaming.Should().BeTrue();
    }

    [Fact]
    public async Task DeleteBookmark_WhenConfirmed_RemovesBookmarkAndName()
    {
        _preferences.AddBookmark(2);
        _preferences.SetBookmarkName(2, "שם");
        var row = _viewModel.Bookmarks.Single();
        _navigator.Setup(nav => nav.DisplayDestructiveChoiceAsync(
                "מחיקת סימנייה",
                It.Is<string>(message => message.Contains("שם") && message.Contains("מקור 2")),
                "מחיקה",
                "ביטול"))
            .ReturnsAsync(true);

        await _viewModel.DeleteBookmarkCommand.ExecuteAsync(row);

        _preferences.IsBookmarked(2).Should().BeFalse();
        _preferences.GetBookmarkName(2).Should().BeEmpty();
        _viewModel.Bookmarks.Should().BeEmpty();
        _viewModel.IsEmpty.Should().BeTrue();
    }

    [Fact]
    public async Task DeleteBookmark_WhenCancelled_KeepsRow()
    {
        _preferences.AddBookmark(2);
        var row = _viewModel.Bookmarks.Single();
        _navigator.Setup(nav => nav.DisplayDestructiveChoiceAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync(false);

        await _viewModel.DeleteBookmarkCommand.ExecuteAsync(row);

        _preferences.IsBookmarked(2).Should().BeTrue();
        _viewModel.Bookmarks.Should().ContainSingle();
    }

    [Fact]
    public async Task OpenBookmark_UsesNormalPushedPerekReaderRoute()
    {
        _preferences.AddBookmark(2);
        var row = _viewModel.Bookmarks.Single();

        await _viewModel.OpenBookmarkCommand.ExecuteAsync(row);

        _navigator.Verify(nav => nav.GoToAsync("searchReader?perekId=2"), Times.Once);
    }

    [Fact]
    public async Task OpenBookmark_WhenNavigationFails_AlertsInsteadOfCrashing()
    {
        _preferences.AddBookmark(2);
        var row = _viewModel.Bookmarks.Single();
        _navigator.Setup(nav => nav.GoToAsync(It.IsAny<string>()))
            .ThrowsAsync(new InvalidOperationException("nav failed"));

        await _viewModel.OpenBookmarkCommand.ExecuteAsync(row);

        _navigator.Verify(nav => nav.DisplayAlertAsync(
            "שגיאה", "לא ניתן לפתוח את הסימנייה. נסו שוב", "אישור"), Times.Once);
    }

    [Fact]
    public void ExternalPreferenceChanges_UpdateRowsAndNames()
    {
        _preferences.AddBookmark(2);
        var row = _viewModel.Bookmarks.Single();

        _preferences.SetBookmarkName(2, "מסונכרן");
        row.DisplayTitle.Should().Be("מסונכרן");

        _preferences.RemoveBookmark(2);
        _viewModel.Bookmarks.Should().BeEmpty();
        _viewModel.IsEmpty.Should().BeTrue();
    }

    [Fact]
    public void MissingSourceFallsBackToPerekId_AndAutomationIdsAreStable()
    {
        _preferences.AddBookmark(999);

        var row = _viewModel.Bookmarks.Single();
        row.Source.Should().Be("פרק 999");
        row.OpenAutomationId.Should().Be("BookmarkOpen_999");
        row.RenameAutomationId.Should().Be("BookmarkRename_999");
        row.DeleteAutomationId.Should().Be("BookmarkDelete_999");
        row.EditorAutomationId.Should().Be("BookmarkNameEditor_999");
    }
}
