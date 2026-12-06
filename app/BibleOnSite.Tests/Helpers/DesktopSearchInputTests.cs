using BibleOnSite.Helpers;
using Microsoft.Maui;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Simple desktop filter behavior shared by the authors/articles pages (#2766).
/// A mocked view handler observes the platform focus commands without a window.
/// </summary>
public class DesktopSearchInputTests
{
    [Fact]
    public async Task OpenAsync_WhenInputAvailable_RequestsFocus()
    {
        var input = new Entry();
        var handler = AttachHandler(input);

        await DesktopSearchInput.OpenAsync(input, true);

        handler.Verify(h => h.Invoke(nameof(IView.Focus), It.IsAny<object?>()), Times.Once);
    }

    [Fact]
    public async Task OpenAsync_WhenInputHidden_DoesNotRequestFocus()
    {
        var input = new Entry();
        var handler = AttachHandler(input);

        await DesktopSearchInput.OpenAsync(input, false);

        handler.Verify(h => h.Invoke(nameof(IView.Focus), It.IsAny<object?>()), Times.Never);
    }

    [Fact]
    public void Dismiss_UnfocusedInput_StaysUnhandled()
    {
        var input = new Entry { Text = "query" };

        DesktopSearchInput.Dismiss(input).Should().BeFalse();

        input.Text.Should().Be("query");
    }

    [Fact]
    public void Dismiss_FocusedInputWithText_ClearsQueryBeforeUnfocus()
    {
        var input = FocusedInput("query");
        var handler = AttachHandler(input);

        DesktopSearchInput.Dismiss(input).Should().BeTrue();

        input.Text.Should().BeEmpty();
        handler.Verify(h => h.Invoke(nameof(IView.Unfocus), It.IsAny<object?>()), Times.Never);
    }

    [Fact]
    public void Dismiss_FocusedEmptyInput_LeavesTheField()
    {
        var input = FocusedInput(string.Empty);
        var handler = AttachHandler(input);

        DesktopSearchInput.Dismiss(input).Should().BeTrue();

        handler.Verify(h => h.Invoke(nameof(IView.Unfocus), It.IsAny<object?>()), Times.Once);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void HasInitialFocus_FollowsTheInputFocusState(bool focused)
    {
        var input = new Entry();
        input.SetValue(VisualElement.IsFocusedPropertyKey, focused);

        DesktopSearchInput.HasInitialFocus(input).Should().Be(focused);
    }

    private static Entry FocusedInput(string text)
    {
        var input = new Entry { Text = text };
        input.SetValue(VisualElement.IsFocusedPropertyKey, true);
        return input;
    }

    private static Mock<IViewHandler> AttachHandler(VisualElement input)
    {
        var handler = new Mock<IViewHandler>();
        handler.Setup(h => h.Invoke(nameof(IView.Focus), It.IsAny<object?>()))
            .Callback((string _, object? args) => ((FocusRequest)args!).TrySetResult(false));
        input.Handler = handler.Object;
        return handler;
    }
}
