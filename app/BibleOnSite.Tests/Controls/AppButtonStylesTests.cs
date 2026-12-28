using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Controls;

[Collection("Application state")]
public class AppButtonStylesTests
{
    [Fact]
    public void TextButtonsUseFixedSpacingAndIconsStayCentered()
    {
        var button = new Button();
        foreach (var style in new[] { AppButtonStyles.Primary, AppButtonStyles.Ghost,
            AppButtonStyles.Destructive, AppButtonStyles.ToolbarTitle })
        {
            AppButtonStyles.Apply(button, style);
            button.CharacterSpacing.Should().Be(TextSpacing.Interface);
        }

        AppButtonStyles.Apply(button, AppButtonStyles.CompactIcon);
        button.CharacterSpacing.Should().Be(0);
        TextSpacing.Interface.Should().BePositive().And.BeLessThan(TextSpacing.DefaultReading);
    }

    [Theory]
    [InlineData(0.65, 20, 32)]
    [InlineData(0.65, 16, 41)]
    [InlineData(1, 40, 25)]
    [InlineData(0, 22, 0)]
    [InlineData(1, 0, 0)]
    public void NativeSpacingUsesTheEffectiveFontSize(double spacing, double size, int windows)
    {
        TextSpacing.ToWindows(spacing, size).Should().Be(windows);
        TextSpacing.ToEm(spacing, size).Should().BeApproximately(
            size > 0 ? (float)(spacing / size) : 0, 0.00001f);
    }

    [Fact]
    public void ThemeResourceColor_ReturnsOnlyTypedColorsAndSurvivesTeardown()
    {
        var previous = Application.Current;
        try
        {
            Application.Current = null;
            ThemeResourceColor.Get("Primary").Should().BeNull("application teardown has no resource dictionary");

            Application.Current = new Application
            {
                Resources = new ResourceDictionary
                {
                    ["Primary"] = Colors.Blue,
                    ["NotAColor"] = "blue",
                },
            };
            ThemeResourceColor.Get("Primary").Should().Be(Colors.Blue);
            ThemeResourceColor.Get("Missing").Should().BeNull();
            ThemeResourceColor.Get("NotAColor").Should().BeNull();
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public void Apply_ReplacesLegacyColorsWithoutTakingTheTitleWidth()
    {
        var button = new Button { WidthRequest = 200, HeightRequest = 30, BackgroundColor = Colors.Blue };
        button.SetAppThemeColor(Button.TextColorProperty, Colors.Black, Colors.Black);

        AppButtonStyles.Apply(button, AppButtonStyles.ToolbarTitle);

        button.BackgroundColor.Should().Be(Colors.White);
        button.TextColor.Should().Be(AppButtonStyles.InkLight);
        button.WidthRequest.Should().Be(200);
        button.HeightRequest.Should().Be(52);
        AppButtonStyles.Apply(button, AppButtonStyles.Icon);
        button.WidthRequest.Should().Be(52);
        AppButtonStyles.Apply(button, AppButtonStyles.CompactIcon);
        button.WidthRequest.Should().Be(44);
        AppButtonStyles.Apply(button, AppButtonStyles.Secondary);
        button.BackgroundColor.Should().Be(Colors.White);
        AppButtonStyles.Apply(button, AppButtonStyles.Secondary);
        button.BackgroundColor.Should().Be(Colors.White);
    }

    [Fact]
    public void PrimaryAndSecondary_HaveDifferentEmphasisWithReadableText()
    {
        var primary = new Button { Style = AppButtonStyles.Primary };
        var secondary = new Button { Style = AppButtonStyles.Secondary };

        primary.BackgroundColor.Should().NotBe(secondary.BackgroundColor);
        secondary.BackgroundColor.Should().Be(Colors.White);
        primary.BorderWidth.Should().Be(0);
        secondary.BorderWidth.Should().BeGreaterThan(0);
        Contrast(primary.TextColor, primary.BackgroundColor).Should().BeGreaterThanOrEqualTo(4.5);
        Contrast(secondary.TextColor, secondary.BackgroundColor).Should().BeGreaterThanOrEqualTo(4.5);
        Contrast(AppButtonStyles.InkDark, AppButtonStyles.SurfaceDark).Should().BeGreaterThanOrEqualTo(4.5);
        Contrast(AppButtonStyles.DestructiveInkLight, AppButtonStyles.SurfaceLight).Should().BeGreaterThanOrEqualTo(4.5);
        Contrast(AppButtonStyles.DestructiveInkDark, AppButtonStyles.SurfaceDark).Should().BeGreaterThanOrEqualTo(4.5);
    }

    [Fact]
    public void TextActions_UseTheBrandUiFont()
    {
        var button = new Button { Style = AppButtonStyles.Secondary };

        button.FontFamily.Should().Be(BrandFonts.RegularFamily);
    }

    [Fact]
    public void Ghost_KeepsTheTransparentLinkSurface()
    {
        var button = new Button { Style = AppButtonStyles.Ghost };

        button.BackgroundColor.Should().Be(Colors.Transparent);
        button.TextColor.Should().Be(AppButtonStyles.InkLight);
        button.BorderWidth.Should().Be(0);
    }

    [Fact]
    public void CompactIconSelected_KeepsTheGlyphFontAndCompactTarget()
    {
        var button = new Button { Style = AppButtonStyles.CompactIconSelected };

        button.FontFamily.Should().Be("FluentIcons");
        button.FontAutoScalingEnabled.Should().BeFalse(
            "Windows text scaling must enlarge captions, not font-based icon glyphs");
        button.WidthRequest.Should().Be(44);
        button.HeightRequest.Should().Be(44);
        button.BorderWidth.Should().Be(2);
    }

    [Fact]
    public void ReaderToolsGlyph_DrawsThreeOutlinedRingsWithoutAnInputTarget()
    {
        var glyph = new ReaderToolsGlyph();
        glyph.InputTransparent.Should().BeTrue();
        AutomationProperties.GetExcludedWithChildren(glyph).Should().BeTrue();
        glyph.Children.Should().HaveCount(3);
        foreach (var child in glyph.Children)
        {
            var ring = child.Should().BeOfType<Microsoft.Maui.Controls.Shapes.Ellipse>().Subject;
            ring.WidthRequest.Should().Be(ring.HeightRequest);
            ring.StrokeThickness.Should().BePositive();
            ring.Stroke.Should().BeOfType<SolidColorBrush>().Subject.Color.Should().Be(AppButtonStyles.InkLight);
            ring.Fill.Should().BeOfType<SolidColorBrush>().Subject.Color.Should().Be(Colors.White);
        }
    }

    [Theory]
    [InlineData("primary")]
    [InlineData("secondary")]
    [InlineData("destructive")]
    [InlineData("icon")]
    [InlineData("compact")]
    [InlineData("compact-selected")]
    [InlineData("selected")]
    [InlineData("toolbar")]
    public void ActionStates_RestoreAppearanceAndPreserveTouchTargets(string role)
    {
        var style = role switch
        {
            "primary" => AppButtonStyles.Primary,
            "destructive" => AppButtonStyles.Destructive,
            "icon" => AppButtonStyles.Icon,
            "compact" => AppButtonStyles.CompactIcon,
            "compact-selected" => AppButtonStyles.CompactIconSelected,
            "selected" => AppButtonStyles.Selected,
            "toolbar" => AppButtonStyles.ToolbarTitle,
            _ => AppButtonStyles.Secondary,
        };
        var button = new Button { Style = style };
        var surface = button.BackgroundColor;
        button.MinimumHeightRequest.Should().BeGreaterThanOrEqualTo(44);
        button.MinimumWidthRequest.Should().BeGreaterThanOrEqualTo(44);

        VisualStateManager.GoToState(button, "Disabled").Should().BeTrue();
        button.Opacity.Should().BeLessThan(1);
        button.BackgroundColor.Should().Be(surface);
        VisualStateManager.GoToState(button, "Normal").Should().BeTrue();
        button.Opacity.Should().Be(1);
        foreach (var state in new[] { "PointerOver", "Pressed" })
        {
            VisualStateManager.GoToState(button, state).Should().BeTrue();
            button.Opacity.Should().BeLessThan(1);
            VisualStateManager.GoToState(button, "Normal");
            button.Opacity.Should().Be(1);
        }
    }

    [Fact]
    public void Styles_CanBeSharedWithoutLeakingInteractionState()
    {
        var first = new Button { Style = AppButtonStyles.Secondary };
        var second = new Button { Style = AppButtonStyles.Secondary };

        VisualStateManager.GoToState(first, "Pressed");

        first.Opacity.Should().BeLessThan(1);
        second.Opacity.Should().Be(1);
    }

    private static double Contrast(Color foreground, Color background)
    {
        static double Channel(float value) => value <= 0.04045 ? value / 12.92 : Math.Pow((value + 0.055) / 1.055, 2.4);
        static double Luminance(Color color) => 0.2126 * Channel(color.Red) + 0.7152 * Channel(color.Green) + 0.0722 * Channel(color.Blue);
        var first = Luminance(foreground);
        var second = Luminance(background);
        return (Math.Max(first, second) + 0.05) / (Math.Min(first, second) + 0.05);
    }
}
