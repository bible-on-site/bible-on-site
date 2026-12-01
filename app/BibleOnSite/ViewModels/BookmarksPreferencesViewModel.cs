using System.Collections.ObjectModel;
using BibleOnSite.Helpers;
using BibleOnSite.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace BibleOnSite.ViewModels;

/// <summary>One manageable bookmark row: canonical source plus optional reader-supplied name.</summary>
public sealed class BookmarkRowViewModel : ObservableObject
{
    private string _source;
    private string _customName;
    private string _editingName;
    private bool _isRenaming;

    public BookmarkRowViewModel(int perekId, string source, string customName)
    {
        PerekId = perekId;
        _source = source;
        _customName = customName;
        _editingName = customName;
    }

    public int PerekId { get; }

    public string Source => _source;

    public string CustomName => _customName;

    public bool HasCustomName => _customName.Length > 0;

    /// <summary>The row title: custom name when present, canonical source otherwise.</summary>
    public string DisplayTitle => HasCustomName ? _customName : _source;

    public string EditingName
    {
        get => _editingName;
        set => SetProperty(ref _editingName, value ?? string.Empty);
    }

    public bool IsRenaming
    {
        get => _isRenaming;
        private set => SetProperty(ref _isRenaming, value);
    }

    public string OpenAutomationId => $"BookmarkOpen_{PerekId}";
    public string RenameAutomationId => $"BookmarkRename_{PerekId}";
    public string DeleteAutomationId => $"BookmarkDelete_{PerekId}";
    public string EditorAutomationId => $"BookmarkNameEditor_{PerekId}";
    public string SaveAutomationId => $"BookmarkNameSave_{PerekId}";
    public string CancelAutomationId => $"BookmarkNameCancel_{PerekId}";

    public string OpenAccessibilityDescription => HasCustomName
        ? $"פתיחת הסימנייה {_customName}, {Source}"
        : $"פתיחת הסימנייה {Source}";
    public string RenameAccessibilityDescription => $"שינוי השם של הסימנייה {Source}";
    public string DeleteAccessibilityDescription => $"מחיקת הסימנייה {Source}";
    public string EditorAccessibilityDescription => $"שם מותאם לסימנייה {Source}";

    public void Update(string source, string customName)
    {
        var changed = SetProperty(ref _source, source, nameof(Source));
        changed |= SetProperty(ref _customName, customName, nameof(CustomName));
        if (changed)
        {
            NotifyDisplayChanged();
        }
    }

    public void BeginRename()
    {
        EditingName = CustomName;
        IsRenaming = true;
    }

    public void CancelRename()
    {
        EditingName = CustomName;
        IsRenaming = false;
    }

    public void CompleteRename(string customName)
    {
        var normalized = customName.Trim();
        var changed = SetProperty(ref _customName, normalized, nameof(CustomName));
        _editingName = normalized;
        OnPropertyChanged(nameof(EditingName));
        IsRenaming = false;
        if (changed)
        {
            NotifyDisplayChanged();
        }
    }

    private void NotifyDisplayChanged()
    {
        OnPropertyChanged(nameof(HasCustomName));
        OnPropertyChanged(nameof(DisplayTitle));
        OnPropertyChanged(nameof(OpenAccessibilityDescription));
    }
}

/// <summary>Manages saved perakim from העדפות without touching the network.</summary>
#pragma warning disable S2333 // RelayCommand generates partial command implementations.
public partial class BookmarksPreferencesViewModel : ObservableObject
#pragma warning restore S2333
{
    private readonly PreferencesService _preferencesService;
    private readonly Func<int, string?> _sourceResolver;
    private readonly IAppNavigator _navigator;

    public BookmarksPreferencesViewModel()
        : this(PreferencesService.Instance, null, null)
    {
    }

    public BookmarksPreferencesViewModel(PreferencesService preferencesService)
        : this(preferencesService, null, null)
    {
    }

    public BookmarksPreferencesViewModel(
        PreferencesService preferencesService,
        Func<int, string?>? sourceResolver,
        IAppNavigator? navigator)
    {
        _preferencesService = preferencesService;
        _sourceResolver = sourceResolver ?? (perekId => PerekDataService.Instance.GetPerekSource(perekId));
        _navigator = navigator ?? ShellAppNavigator.Instance;
        WeakPreferencesSubscription.Subscribe(this, _preferencesService, static model => model.RefreshBookmarks());
        RefreshBookmarks();
    }

    public ObservableCollection<BookmarkRowViewModel> Bookmarks { get; } = new();

    public bool IsEmpty => Bookmarks.Count == 0;

    public bool HasBookmarks => Bookmarks.Count > 0;

    /// <summary>Rebuilds the rows from preference state while preserving row objects (and an open editor) when possible.</summary>
    public void RefreshBookmarks()
    {
        var ids = _preferencesService.BookmarkedPerakim.OrderBy(id => id).ToList();
        var wanted = ids.ToHashSet();
        for (var index = Bookmarks.Count - 1; index >= 0; index--)
        {
            if (!wanted.Contains(Bookmarks[index].PerekId))
            {
                Bookmarks.RemoveAt(index);
            }
        }

        var rowsById = Bookmarks.ToDictionary(row => row.PerekId);
        for (var index = 0; index < ids.Count; index++)
        {
            var perekId = ids[index];
            var source = SourceFor(perekId);
            var customName = _preferencesService.GetBookmarkName(perekId);
            if (!rowsById.TryGetValue(perekId, out var row))
            {
                row = new BookmarkRowViewModel(perekId, source, customName);
                Bookmarks.Insert(index, row);
                rowsById[perekId] = row;
            }
            else
            {
                var currentIndex = Bookmarks.IndexOf(row);
                if (currentIndex != index)
                {
                    Bookmarks.Move(currentIndex, index);
                }
                row.Update(source, customName);
            }
        }

        OnPropertyChanged(nameof(IsEmpty));
        OnPropertyChanged(nameof(HasBookmarks));
    }

    private string SourceFor(int perekId) =>
        _sourceResolver(perekId) is { Length: > 0 } source ? source : $"פרק {perekId}";

    [RelayCommand]
    private void BeginRename(BookmarkRowViewModel? row)
    {
        if (row is null)
        {
            return;
        }
        // Keep the filter inline — a capturing LINQ predicate emits an
        // impossible cached-delegate branch into coverage instrumentation.
        for (var index = 0; index < Bookmarks.Count; index++)
        {
            var other = Bookmarks[index];
            if (!ReferenceEquals(other, row))
            {
                other.CancelRename();
            }
        }
        row.BeginRename();
    }

    [RelayCommand]
    private void SaveRename(BookmarkRowViewModel? row)
    {
        if (row is null)
        {
            return;
        }
        _preferencesService.SetBookmarkName(row.PerekId, row.EditingName);
        row.CompleteRename(_preferencesService.GetBookmarkName(row.PerekId));
    }

    [RelayCommand]
    private void CancelRename(BookmarkRowViewModel? row) => row?.CancelRename();

    [RelayCommand]
    private async Task DeleteBookmarkAsync(BookmarkRowViewModel? row)
    {
        if (row is null)
        {
            return;
        }

        var label = row.HasCustomName ? $"{row.CustomName} ({row.Source})" : row.Source;
        var confirmed = await _navigator.DisplayDestructiveChoiceAsync(
            "מחיקת סימנייה",
            $"הסימנייה \"{label}\" תימחק.",
            "מחיקה",
            "ביטול");
        if (confirmed)
        {
            _preferencesService.RemoveBookmark(row.PerekId);
        }
    }

    [RelayCommand]
    private async Task OpenBookmarkAsync(BookmarkRowViewModel? row)
    {
        if (row is null)
        {
            return;
        }

        try
        {
            // The pushed search-reader instance is the app's normal explicit-perek
            // navigation path; Back returns to this manager.
            await _navigator.GoToAsync($"{AppRoutes.SearchReader}?perekId={row.PerekId}");
        }
#pragma warning disable S2221 // Deliberate failure boundary: navigation failure alerts the user
        catch (Exception ex) //NOSONAR — navigation failure alerts the user.
        {
#pragma warning restore S2221
            Console.Error.WriteLine($"Navigation to bookmarked perek failed: {ex}");
            await _navigator.DisplayAlertAsync("שגיאה", "לא ניתן לפתוח את הסימנייה. נסו שוב", "אישור");
        }
    }
}
