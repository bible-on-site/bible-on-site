using BibleOnSite.Helpers;
using Microsoft.UI.System;
using Microsoft.UI.Xaml;
using Windows.Foundation;
using Windows.UI.ViewManagement;

namespace BibleOnSite;

internal sealed class PerushimPaneContrast
{
    private readonly Border _pane;
    private readonly Func<bool> _isDocked;
    private readonly UISettings _uiSettings = new();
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
            _pane.BackgroundColor = ReadColor(UIElementType.Window);
            _pane.Stroke = new SolidColorBrush(ReadColor(UIElementType.WindowText));
        }
        else
        {
            _pane.ClearValue(VisualElement.BackgroundColorProperty);
            _pane.ClearValue(Border.StrokeProperty);
        }
    }

    private Color ReadColor(UIElementType elementType)
    {
        var color = _uiSettings.UIElementColor(elementType);
        return Color.FromRgb(color.R, color.G, color.B);
    }
}
