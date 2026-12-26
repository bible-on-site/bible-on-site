#if WINDOWS
using WinItemsView = Microsoft.UI.Xaml.Controls.ItemsView;
using WinUniformGridLayout = Microsoft.UI.Xaml.Controls.UniformGridLayout;
#endif

namespace BibleOnSite.Helpers;

public static class SearchGridLayout
{
    public static int SearchGridSpan(double width) => width >= 680 ? 2 : 1;

    internal static double CellWidth(double panelWidth, int span, double columnSpacing) =>
        panelWidth > 0 ? Math.Max(0, Math.Floor(panelWidth / span) - columnSpacing) : double.NaN;

#if WINDOWS
    public static void ConfigureWindows(Grid panel, CollectionView list)
    {
        var layout = new GridItemsLayout(ItemsLayoutOrientation.Vertical);
        list.ItemsLayout = layout;

        void Update()
        {
            var width = panel.Width;
            var span = SearchGridSpan(width);
            layout.Span = span;
            if (list.Handler?.PlatformView is WinItemsView { Layout: WinUniformGridLayout grid })
            {
                // WinUI infers the cell width from the first item when MinItemWidth is NaN.
                grid.MinItemWidth = CellWidth(width, span, grid.MinColumnSpacing);
            }
        }

        Update();
        list.HandlerChanged += (_, _) => Update();
        panel.Loaded += (_, _) => Update();
        panel.SizeChanged += (_, _) => Update();
    }
#endif
}
