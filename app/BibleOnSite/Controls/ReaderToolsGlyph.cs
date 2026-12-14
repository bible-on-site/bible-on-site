using Microsoft.Maui.Controls.Shapes;

namespace BibleOnSite.Controls;

/// <summary>Decorative outlined dots for the native Reader Tools button.</summary>
public sealed class ReaderToolsGlyph : VerticalStackLayout
{
    public ReaderToolsGlyph()
    {
        HorizontalOptions = LayoutOptions.Center;
        VerticalOptions = LayoutOptions.Center;
        InputTransparent = true;
        AutomationProperties.SetExcludedWithChildren(this, true);
        Spacing = 2;

        var lightStroke = new SolidColorBrush(AppButtonStyles.InkLight);
        var darkStroke = new SolidColorBrush(AppButtonStyles.InkDark);
        for (var index = 0; index < 3; index++)
        {
            var ring = new Ellipse
            {
                WidthRequest = 7,
                HeightRequest = 7,
                Fill = new SolidColorBrush(Colors.White),
                StrokeThickness = 1.5,
            };
            ring.SetAppTheme(Shape.StrokeProperty, lightStroke, darkStroke);
            Children.Add(ring);
        }
    }
}
