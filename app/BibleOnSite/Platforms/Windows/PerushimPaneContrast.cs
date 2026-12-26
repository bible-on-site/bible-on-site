using System.Runtime.InteropServices;
using BibleOnSite.Helpers;
using Microsoft.UI.System;
using Microsoft.UI.Xaml;
using Windows.Foundation;

namespace BibleOnSite;

internal sealed class PerushimPaneContrast
{
    private const int ColorWindow = 5;
    private const int ColorWindowText = 8;

    private readonly Border _pane;
    private readonly Func<bool> _isDocked;
    private ThemeSettings? _themeSettings;

    public PerushimPaneContrast(Border pane, Func<bool> isDocked)
    {
        _pane = pane;
        _isDocked = isDocked;
        TypedEventHandler<ThemeSettings, object> themeChanged = (_, _) => pane.Dispatcher.Dispatch(Update);
        pane.Loaded += (_, _) =>
        {
            if (_themeSettings is null &&
                (pane.Handler?.PlatformView as FrameworkElement)?.XamlRoot?.ContentIslandEnvironment.AppWindowId is { } windowId)
            {
                _themeSettings = ThemeSettings.CreateForWindowId(windowId);
                _themeSettings.Changed += themeChanged;
            }

            Update();
        };
        pane.Unloaded += (_, _) =>
        {
            if (_themeSettings is { } themeSettings)
            {
                themeSettings.Changed -= themeChanged;
                _themeSettings = null;
            }
        };
    }

    public void Update()
    {
        if (PerushimSheetChrome.UseSystemColors(_isDocked(), _themeSettings?.HighContrast == true))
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
