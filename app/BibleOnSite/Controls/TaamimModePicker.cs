using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Controls;

/// <summary>
/// Contextual עשרת הדברות cantillation picker. The control owns no visibility
/// decision — reader pages show it only while their active range overlaps the
/// passage — and writes the one persisted display preference.
/// </summary>
public class TaamimModePicker : Picker
{
    private static readonly string[] Labels = ["משולב", "טעם תחתון", "טעם עליון"];
    private readonly PreferencesService _preferences;
    private bool _updating;

    public TaamimModePicker() : this(PreferencesService.Instance)
    {
    }

    internal TaamimModePicker(PreferencesService preferences)
    {
        _preferences = preferences;
        ItemsSource = Labels;
        Title = "טעמי עשרת הדברות";
        AutomationId = "TaamimModePicker";
        WidthRequest = 150;
        HorizontalOptions = LayoutOptions.End;
        VerticalOptions = LayoutOptions.Center;
        SyncFromPreferences();
        _preferences.PreferencesChanged += OnPreferencesChanged;
        Unloaded += (_, _) => _preferences.PreferencesChanged -= OnPreferencesChanged;
    }

    private void OnPreferencesChanged(object? sender, EventArgs e) => SyncFromPreferences();

    protected override void OnPropertyChanged([System.Runtime.CompilerServices.CallerMemberName] string propertyName = "")
    {
        base.OnPropertyChanged(propertyName);
        if (propertyName == nameof(SelectedIndex) && !_updating && SelectedIndex >= 0)
        {
            _preferences.TaamimMode = Enum.IsDefined((TaamimMode)SelectedIndex)
                ? (TaamimMode)SelectedIndex
                : TaamimMode.Meshulav;
        }
    }

    private void SyncFromPreferences()
    {
        var index = (int)_preferences.TaamimMode;
        if (SelectedIndex == index) { return; }
        _updating = true;
        SelectedIndex = index;
        _updating = false;
    }
}
