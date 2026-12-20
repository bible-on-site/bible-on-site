using BibleOnSite.Models;
using BibleOnSite.Services;

namespace BibleOnSite.Controls;

/// <summary>
/// A popup control for selecting a פרשה על הפרק unit using a 2-column
/// cascading picker — the parasha counterpart of
/// <see cref="MasoraUnitPickerPopup"/>. Column 1 lists the Torah sefarim
/// that have parasha units; column 2 lists each sefer's parashot in
/// canonical order. The picked unit keeps its stable parasha identity.
/// </summary>
// Codacy: S2333 false positive — partial is required by the XAML code
// generator.
#pragma warning disable S2333
public partial class ParashaUnitPickerPopup : ContentView //NOSONAR
#pragma warning restore S2333
{
    /// <summary>
    /// Event raised when a unit is selected and confirmed. Codacy's S3264
    /// per-file analysis cannot see the subscribers in ParashaPage's code-behind.
    /// </summary>
#pragma warning disable S3264 // Events should be invoked
    public event EventHandler<int>? UnitSelected; //NOSONAR
#pragma warning restore S3264

    private List<ParashaUnit> _sefarim = [];
    private List<ParashaUnit> _unitsInSefer = [];
    private ParashaUnit? _selectedUnit;

    // Per-column boundary arrows — shared with the perek and masora pickers
    // through PickerScrollColumns (#2573).
    private readonly PickerScrollColumns _scrollColumns;

#if WINDOWS
    // The overlay shares the window's focus scope with the page behind it —
    // the scope owns containment, initial focus and restoration (#2766).
    private readonly PopupFocusScope _focusScope;
#endif

    public ParashaUnitPickerPopup()
    {
        InitializeComponent();
        _scrollColumns = new PickerScrollColumns(Dispatcher,
            new PickerScrollColumn(SeferList, SeferUpArrow, SeferDownArrow, SeferItemSizer),
            new PickerScrollColumn(UnitList, UnitUpArrow, UnitDownArrow, UnitItemSizer));
#if WINDOWS
        _focusScope = new PopupFocusScope(this, SeferList);
#endif
    }

    /// <summary>Shows the picker popup.</summary>
    public void Show()
    {
        LoadSefarim();
        IsVisible = true;
#if WINDOWS
        _focusScope.Entered();
#endif
        _scrollColumns.RefreshAllDeferred();
    }

    /// <summary>Shows the picker popup, pre-selecting the given unit.</summary>
    public void Show(int currentUnitId)
    {
        LoadSefarim();
        IsVisible = true;
        PreSelectUnit(currentUnitId);
#if WINDOWS
        _focusScope.Entered();
#endif
        _scrollColumns.RefreshAllDeferred();
    }

    /// <summary>Hides the picker popup.</summary>
    public void Hide()
    {
#if WINDOWS
        // Focus leaves the popup before the collapse edge so the transfer
        // happens while both trees are still realized.
        _focusScope.Exited();
#endif
        IsVisible = false;
    }

    /// <summary>One row per sefer — the first unit of each sefer carries its name.</summary>
    private void LoadSefarim()
    {
        var parashiot = ParashaDataService.Instance.Parashiot;
        _sefarim = parashiot == null
            ? []
            : parashiot.GroupBy(unit => unit.SeferId).Select(g => g.First()).ToList();
        SeferList.ItemsSource = _sefarim;
        _scrollColumns.RefreshDeferred(SeferList);
    }

    private void OnSeferSelected(object? sender, SelectionChangedEventArgs e)
    {
        if (e.CurrentSelection.FirstOrDefault() is not ParashaUnit sefer)
        {
            return;
        }

        _unitsInSefer = ParashaDataService.Instance.Parashiot?
            .Where(unit => unit.SeferId == sefer.SeferId).ToList() ?? [];
        UnitList.ItemsSource = _unitsInSefer;
        _scrollColumns.RefreshDeferred(UnitList);
    }

    private void OnUnitSelected(object? sender, SelectionChangedEventArgs e)
    {
        _selectedUnit = e.CurrentSelection.FirstOrDefault() as ParashaUnit;
        ConfirmButton.IsEnabled = _selectedUnit != null;
    }

    /// <summary>Pre-selects the sefer + unit of the currently displayed parasha.</summary>
    private void PreSelectUnit(int currentUnitId)
    {
        var unit = ParashaDataService.Instance.Parashiot?
            .FirstOrDefault(u => u.UnitId == currentUnitId);
        if (unit == null)
        {
            return;
        }

        var sefer = _sefarim.FirstOrDefault(s => s.SeferId == unit.SeferId);
        if (sefer != null)
        {
            SeferList.SelectedItem = sefer;
            _scrollColumns.ScrollSelectedIntoView(SeferList);
        }
        UnitList.SelectedItem = _unitsInSefer.FirstOrDefault(u => u.UnitId == currentUnitId);
        _scrollColumns.ScrollSelectedIntoView(UnitList);
    }

    private void OnColumnScrolled(object? sender, ItemsViewScrolledEventArgs e) =>
        _scrollColumns.HandleScrolled(sender, e.FirstVisibleItemIndex, e.LastVisibleItemIndex);

    private void OnColumnSizeChanged(object? sender, EventArgs e) =>
        _scrollColumns.HandleSizeChanged(sender);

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
        if (_selectedUnit != null)
        {
            UnitSelected?.Invoke(this, _selectedUnit.UnitId);
            Hide();
        }
    }
}
