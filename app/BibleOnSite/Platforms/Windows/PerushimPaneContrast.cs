using System.Runtime.InteropServices;
using BibleOnSite.Helpers;
using Windows.Foundation;
using Windows.UI.ViewManagement;

namespace BibleOnSite;

internal sealed class PerushimPaneContrast
{
    private const int ColorWindow = 5;
    private const int ColorWindowText = 8;

    private readonly Border _pane;
    private readonly Func<bool> _isDocked;
    private readonly AccessibilitySettings _accessibility = new();
    private readonly UISettings _colors = new();

    public PerushimPaneContrast(Border pane, Func<bool> isDocked)
    {
        _pane = pane;
        _isDocked = isDocked;
        TypedEventHandler<AccessibilitySettings, object> contrastChanged = (_, _) => pane.Dispatcher.Dispatch(Update);
        TypedEventHandler<UISettings, object> colorsChanged = (_, _) => pane.Dispatcher.Dispatch(Update);
        pane.Loaded += (_, _) =>
        {
            _accessibility.HighContrastChanged += contrastChanged;
            _colors.ColorValuesChanged += colorsChanged;
            Update();
        };
        pane.Unloaded += (_, _) =>
        {
            _accessibility.HighContrastChanged -= contrastChanged;
            _colors.ColorValuesChanged -= colorsChanged;
        };
    }

    public void Update()
    {
        if (PerushimSheetChrome.UseSystemColors(_isDocked(), _accessibility.HighContrast))
        {
            _pane.BackgroundColor = ReadColor(ColorWindow);
            _pane.Stroke = new SolidColorBrush(ReadColor(ColorWindowText));
        }
        else
        {
            _pane.ClearValue(VisualElement.BackgroundColorProperty);
            _pane.ClearValue(Border.StrokeProperty);
        }
    }

    private static Color ReadColor(int index)
    {
        var color = GetSysColor(index);
        return Color.FromRgb((byte)color, (byte)(color >> 8), (byte)(color >> 16));
    }

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern uint GetSysColor(int index);
}
