using Microsoft.Maui.Controls;

namespace BibleOnSite.Controls;

// The host exercises the real menu code against the part of its XAML tree it transforms.
#pragma warning disable S2333 // Paired with the real view code-behind linked by the test project.
public partial class ReaderMenuPanel
#pragma warning restore S2333
{
    private Border ToolsCard = null!;
    private VerticalStackLayout ToolRows = null!;

    private void InitializeComponent()
    {
        IsVisible = false;
        var backdropTap = new TapGestureRecognizer();
        backdropTap.Tapped += OnDismissed;
        Children.Add(new Grid { GestureRecognizers = { backdropTap } });

        var caption = new Grid { Children = { new Label { Text = "שניים מקרא", FontSize = 16 } } };
        var row = new Grid { Children = { caption } };
        ToolRows = new VerticalStackLayout
        {
            Children = { new TappableView { Content = row } }
        };
        ToolsCard = new Border { Content = ToolRows };
        Children.Add(ToolsCard);
    }
}
