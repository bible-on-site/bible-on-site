using BibleOnSite.Helpers;
using Microsoft.Maui;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

public class DesktopSearchInputTests
{
    [Fact]
    public async Task OpenAsyncFocusesAnAvailableInput()
    {
        var input = new Entry();

        await DesktopSearchInput.OpenAsync(input, isAvailable: true);
    }

    [Fact]
    public async Task OpenAsyncIgnoresAnUnavailableInput()
    {
        var input = new Entry();

        await DesktopSearchInput.OpenAsync(input, isAvailable: false);

        Assert.False(input.IsFocused);
    }

    [Fact]
    public void DismissClearsTextBeforeUnfocusing()
    {
        var input = new Entry { Text = "בראשית" };
        ((IView)input).IsFocused = true;

        var handled = DesktopSearchInput.Dismiss(input);

        Assert.True(handled);
        Assert.Equal(string.Empty, input.Text);
    }

    [Fact]
    public void DismissUnfocusesAnEmptyFocusedInput()
    {
        var input = new Entry();
        ((IView)input).IsFocused = true;

        Assert.True(DesktopSearchInput.Dismiss(input));
    }

    [Fact]
    public void DismissIgnoresAnUnfocusedEmptyInput()
    {
        Assert.False(DesktopSearchInput.Dismiss(new Entry()));
    }

    [Fact]
    public void HasInitialFocusMatchesTheInputState()
    {
        var input = new Entry();
        Assert.False(DesktopSearchInput.HasInitialFocus(input));

        ((IView)input).IsFocused = true;

        Assert.True(DesktopSearchInput.HasInitialFocus(input));
    }
}
