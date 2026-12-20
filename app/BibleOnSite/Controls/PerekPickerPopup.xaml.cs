using BibleOnSite.Data;
using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Controls;

/// <summary>
/// A popup control for selecting a perek using a 3-column cascading picker.
/// Column 1: Sefer group (Torah, Neviim, Ketuvim)
/// Column 2: Sefer within the group
/// Column 3: Perek within the sefer
/// </summary>
public partial class PerekPickerPopup : ContentView
{
    private SeferGroupItem? _selectedGroup;
    private SeferItem? _selectedSefer;
    private PerekItem? _selectedPerek;

    // Per-column boundary arrows — shared with the parasha and masora unit
    // pickers through PickerScrollColumns so every division reports identical
    // scroll-edge state (#2573).
    private readonly PickerScrollColumns _scrollColumns;

#if WINDOWS
    // The overlay shares the window's focus scope with the page behind it —
    // the scope owns containment, initial focus and restoration (#2766).
    private readonly PopupFocusScope _focusScope;
#endif

    /// <summary>
    /// Event raised when a perek is selected and confirmed.
    /// </summary>
    public event Action<int>? PerekSelected;

    /// <summary>
    /// Event raised when the popup is dismissed.
    /// </summary>
    public event EventHandler? Dismissed;

    public PerekPickerPopup()
    {
        DebugLog.Write("[Startup] PerekPickerPopup InitializeComponent");
        InitializeComponent();
        DebugLog.Write("[Startup] PerekPickerPopup XAML initialized");
        if (Config.HomeUxPreview.Enabled)
        {
            PickerHeader.SetAppThemeColor(BackgroundColorProperty, Colors.White, Color.FromArgb("#111C2C"));
            PickerHeading.SetAppThemeColor(Label.TextColorProperty, Color.FromArgb("#102648"), Colors.White);
            PickerCard.SetAppTheme<Brush>(Border.StrokeProperty, new SolidColorBrush(Color.FromArgb("#E3E7ED")),
                new SolidColorBrush(Color.FromArgb("#334B6C")));
        }
        _scrollColumns = new PickerScrollColumns(Dispatcher,
            new PickerScrollColumn(SeferGroupList, SeferGroupUpArrow, SeferGroupDownArrow, SeferGroupItemSizer),
            new PickerScrollColumn(SeferList, SeferUpArrow, SeferDownArrow, SeferItemSizer),
            new PickerScrollColumn(PerekList, PerekUpArrow, PerekDownArrow, PerekItemSizer));
#if WINDOWS
        _focusScope = new PopupFocusScope(this, SeferGroupList);
#endif
        DebugLog.Write("[Startup] PerekPickerPopup sefer groups");
        LoadSeferGroups();
        DebugLog.Write("[Startup] PerekPickerPopup constructed");
    }

    /// <summary>
    /// Shows the picker popup.
    /// </summary>
    public void Show()
    {
        IsVisible = true;
#if WINDOWS
        _focusScope.Entered();
#endif
        RefreshAllArrowsDeferred();
    }

    /// <summary>
    /// Shows the picker popup with a perek pre-selected.
    /// </summary>
    /// <param name="currentPerekId">Current perek ID to pre-select.</param>
    public void Show(int currentPerekId)
    {
        IsVisible = true;
        PreSelectPerek(currentPerekId);
#if WINDOWS
        _focusScope.Entered();
#endif
        RefreshAllArrowsDeferred();
    }

    /// <summary>
    /// Hides the picker popup.
    /// </summary>
    public void Hide()
    {
#if WINDOWS
        // Focus leaves the popup before the collapse edge so the transfer
        // happens while both trees are still realized.
        _focusScope.Exited();
#endif
        IsVisible = false;
        Dismissed?.Invoke(this, EventArgs.Empty);
    }

    private void LoadSeferGroups()
    {
        var groups = new List<SeferGroupItem>
        {
            new() { Id = 1, Name = "תורה" },
            new() { Id = 2, Name = "נביאים" },
            new() { Id = 3, Name = "כתובים" }
        };

        SeferGroupList.ItemsSource = groups;
        RefreshArrowsDeferred(SeferGroupList);
    }

    private void PreSelectPerek(int perekId)
    {
        var perek = PerekDataService.Instance.GetPerek(perekId);
        if (perek == null)
        {
            return;
        }

        var seferGroup = SefarimData.GetSeferGroup(perek.SeferId);

        // Every column's SelectionChanged loads the next column's items
        // synchronously, so the whole cascade completes before the popup is
        // first arranged. Viewport positioning waits for that arrange through
        // PickerScrollColumns — the selected perek must be scrolled into the
        // column's viewport, not just marked selected (#3400).
        var groups = (List<SeferGroupItem>)SeferGroupList.ItemsSource;
        var groupItem = groups.FirstOrDefault(g => g.Id == (int)seferGroup);
        if (groupItem == null)
        {
            return;
        }

        SeferGroupList.SelectedItem = groupItem;
        _selectedGroup = groupItem;
        _scrollColumns.ScrollSelectedIntoView(SeferGroupList);

        var seferItem = (SeferList.ItemsSource as List<SeferItem>)?
            .FirstOrDefault(s => s.SeferId == perek.SeferId);
        if (seferItem == null)
        {
            return;
        }

        SeferList.SelectedItem = seferItem;
        _selectedSefer = seferItem;
        _scrollColumns.ScrollSelectedIntoView(SeferList);

        var perekItem = (PerekList.ItemsSource as List<PerekItem>)?
            .FirstOrDefault(p => p.PerekId == perekId);
        if (perekItem == null)
        {
            return;
        }

        PerekList.SelectedItem = perekItem;
        _selectedPerek = perekItem;
        _scrollColumns.ScrollSelectedIntoView(PerekList);
        UpdateConfirmButtonState();
    }

    private void OnSeferGroupSelected(object? sender, SelectionChangedEventArgs e)
    {
        if (e.CurrentSelection.Count == 0)
        {
            return;
        }

        _selectedGroup = e.CurrentSelection[0] as SeferGroupItem;
        _selectedSefer = null;
        _selectedPerek = null;

        if (_selectedGroup == null)
        {
            return;
        }

        // Load sefarim for this group
        LoadSefarimForGroup(_selectedGroup.Id);
        PerekList.ItemsSource = null;
        RefreshArrowsDeferred(SeferList);
        RefreshArrowsDeferred(PerekList);

        // Auto-select first sefer
        var sefarim = SeferList.ItemsSource as List<SeferItem>;
        if (sefarim?.Count > 0)
        {
            SeferList.SelectedItem = sefarim[0];
        }

        UpdateConfirmButtonState();
    }

    private void LoadSefarimForGroup(int groupId)
    {
        var sefarim = new List<SeferItem>();
        var (from, to) = SefarimData.GetSeferGroupRange(groupId - 1); // 0-based index

        // Track the running perek ID to calculate the first perek ID for each sefer
        int currentPerekId = 1;
        for (int i = 1; i < from; i++)
        {
            currentPerekId += GetTotalPerakimForSefer(i);
        }

        for (int seferId = from; seferId <= to; seferId++)
        {
            var perakimData = PerakimData.PerakimOfBooks.GetValueOrDefault(seferId);
            var perek = PerekDataService.Instance.GetPerek(currentPerekId);
            var seferName = perek?.SeferName ?? $"ספר {seferId}";

            if (perakimData is int simpleCount)
            {
                // Simple book - use sefer name from database
                sefarim.Add(new SeferItem
                {
                    SeferId = seferId,
                    DisplayName = seferName,
                    HasAdditionals = false,
                    FirstPerekId = currentPerekId
                });
                currentPerekId += simpleCount;
            }
            else if (perakimData is Dictionary<int, int> additionalCounts)
            {
                // Book with additionals - strip the suffix (" א"/..." נ") from the name.
                // The database stores "שמואל א" but we want just "שמואל".
                // We must NOT use TrimEnd with individual chars because that would
                // also strip the trailing א from "עזרא" (which is part of the word).
                var baseName = seferName;
                if (baseName.Length > 2 && baseName[^2] == ' '
                    && "אבענ".Contains(baseName[^1]))
                {
                    baseName = baseName[..^2];
                }

                sefarim.Add(new SeferItem
                {
                    SeferId = seferId,
                    DisplayName = baseName,
                    HasAdditionals = true,
                    FirstPerekId = currentPerekId
                });

                // Advance past all additionals
                foreach (var (_, count) in additionalCounts)
                {
                    currentPerekId += count;
                }
            }
            else
            {
                // Unknown format - skip but log warning
                Console.Error.WriteLine($"Unknown perakim data format for sefer {seferId}: {perakimData?.GetType().Name ?? "null"}");
            }
        }

        SeferList.ItemsSource = sefarim;
        RefreshArrowsDeferred(SeferList);
    }

    private static int GetTotalPerakimForSefer(int seferId)
    {
        var perakimData = PerakimData.PerakimOfBooks.GetValueOrDefault(seferId);
        if (perakimData is int count)
        {
            return count;
        }

        if (perakimData is Dictionary<int, int> additionalCounts)
        {
            return additionalCounts.Values.Sum();
        }

        return 0;
    }

    private static string GetAdditionalLetter(int additional)
    {
        return additional switch
        {
            1 => "א",
            2 => "ב",
            3 => "ג",
            _ => additional.ToHebrewLetters()
        };
    }

    private void OnSeferSelected(object? sender, SelectionChangedEventArgs e)
    {
        if (e.CurrentSelection.Count == 0)
        {
            return;
        }

        _selectedSefer = e.CurrentSelection[0] as SeferItem;
        _selectedPerek = null;

        if (_selectedSefer == null)
        {
            return;
        }

        // Load perakim for this sefer
        LoadPerakimForSefer(_selectedSefer);

        // Auto-select first perek
        var perakim = PerekList.ItemsSource as List<PerekItem>;
        if (perakim?.Count > 0)
        {
            PerekList.SelectedItem = perakim[0];
        }

        UpdateConfirmButtonState();
    }

    private void LoadPerakimForSefer(SeferItem sefer)
    {
        var perakim = new List<PerekItem>();
        var perakimData = PerakimData.PerakimOfBooks.GetValueOrDefault(sefer.SeferId);

        if (perakimData is int simpleCount)
        {
            // Simple book - no additionals
            for (int i = 1; i <= simpleCount; i++)
            {
                var perekId = sefer.FirstPerekId + i - 1;
                perakim.Add(new PerekItem
                {
                    PerekId = perekId,
                    PerekNumber = i,
                    DisplayText = i.ToHebrewLetters()
                });
            }
        }
        else if (perakimData is Dictionary<int, int> additionalCounts)
        {
            // Book with additionals - include prefix for each perek
            int runningPerekId = sefer.FirstPerekId;
            // For עזרא/נחמיה (70, 50) use descending so ע comes before נ
            // For שמואל, מלכים, דברי הימים (1, 2) use ascending so א comes before ב
            var isEzra = additionalCounts.Keys.Any(k => k == 70 || k == 50);
            var orderedAdditionals = isEzra
                ? additionalCounts.OrderByDescending(x => x.Key)
                : additionalCounts.OrderBy(x => x.Key);

            foreach (var (additional, count) in orderedAdditionals)
            {
                var prefix = GetAdditionalPrefix(additional);
                for (int i = 1; i <= count; i++)
                {
                    perakim.Add(new PerekItem
                    {
                        PerekId = runningPerekId,
                        PerekNumber = i,
                        DisplayText = $"{prefix} {i.ToHebrewLetters()}"
                    });
                    runningPerekId++;
                }
            }
        }

        PerekList.ItemsSource = perakim;
        RefreshArrowsDeferred(PerekList);
    }

    private static string GetAdditionalPrefix(int additional)
    {
        // For עזרא/נחמיה: 70=עזרא, 50=נחמיה
        if (additional == 70)
        {
            return "ע";
        }

        if (additional == 50)
        {
            return "נ";
        }
        // For שמואל, מלכים, דברי הימים: 1=א, 2=ב
        return GetAdditionalLetter(additional);
    }

    private void OnPerekSelected(object? sender, SelectionChangedEventArgs e)
    {
        if (e.CurrentSelection.Count == 0)
        {
            return;
        }

        _selectedPerek = e.CurrentSelection[0] as PerekItem;
        UpdateConfirmButtonState();
    }

    private void UpdateConfirmButtonState()
    {
        ConfirmButton.IsEnabled = _selectedPerek != null;
    }

    #region Scroll edge arrows

    private void OnColumnScrolled(object? sender, ItemsViewScrolledEventArgs e) =>
        _scrollColumns.HandleScrolled(sender, e.FirstVisibleItemIndex, e.LastVisibleItemIndex);

    private void OnColumnSizeChanged(object? sender, EventArgs e) =>
        _scrollColumns.HandleSizeChanged(sender);

    private void RefreshAllArrowsDeferred() => _scrollColumns.RefreshAllDeferred();

    /// <summary>
    /// Recomputes arrows after the next layout pass: item sources reset the
    /// scroll position, and the sizer needs an arrange before its height is real.
    /// </summary>
    private void RefreshArrowsDeferred(CollectionView list) => _scrollColumns.RefreshDeferred(list);

    #endregion

    private void OnBackgroundTapped(object? sender, TappedEventArgs e)
    {
        Hide();
    }

    private void OnCancelClicked(object? sender, EventArgs e)
    {
        Hide();
    }

    private void OnConfirmClicked(object? sender, EventArgs e)
    {
        if (_selectedPerek != null)
        {
            PerekSelected?.Invoke(_selectedPerek.PerekId);
            Hide();
        }
    }

    #region Item Classes

    private class SeferGroupItem
    {
        public int Id { get; set; }
        public required string Name { get; set; }
    }

    private class SeferItem
    {
        public int SeferId { get; set; }
        public required string DisplayName { get; set; }
        public bool HasAdditionals { get; set; }
        public int FirstPerekId { get; set; }
    }

    private class PerekItem
    {
        public int PerekId { get; set; }
        public int PerekNumber { get; set; }
        public required string DisplayText { get; set; }
    }

    #endregion
}
