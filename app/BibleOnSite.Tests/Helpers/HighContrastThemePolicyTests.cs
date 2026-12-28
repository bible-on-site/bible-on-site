using BibleOnSite.Helpers;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

public class HighContrastThemePolicyTests
{
    [Fact]
    public void Inactive_contrast_theme_restores_system_theme_following()
    {
        HighContrastThemePolicy.ForWindowColor(highContrast: false, red: 0, green: 0, blue: 0)
            .Should().Be(AppTheme.Unspecified);
    }

    [Theory]
    [InlineData(255, 255, 255, AppTheme.Light)] // white contrast-theme window
    [InlineData(255, 251, 248, AppTheme.Light)] // warm light contrast-theme window
    [InlineData(0, 0, 0, AppTheme.Dark)]        // black contrast-theme window
    [InlineData(0, 64, 128, AppTheme.Dark)]     // dark blue window
    [InlineData(187, 187, 187, AppTheme.Dark)]  // sRGB 187 gray is just below linear luminance 0.5
    [InlineData(188, 188, 188, AppTheme.Light)] // sRGB 188 gray is just above it
    public void Active_contrast_theme_matches_the_system_window_polarity(byte red, byte green, byte blue, AppTheme expected)
    {
        HighContrastThemePolicy.ForWindowColor(highContrast: true, red, green, blue)
            .Should().Be(expected);
    }

    [Fact]
    public void Window_luminance_uses_the_managed_rgb_channel_order()
    {
        // Pure blue must remain much darker than pure green even though both
        // channels saturate one byte; green carries most perceived luminance.
        HighContrastThemePolicy.WindowColorLuminance(red: 0, green: 0, blue: 255)
            .Should().BeLessThan(HighContrastThemePolicy.WindowColorLuminance(red: 0, green: 255, blue: 0));
    }
}
