using System.Windows.Input;
using BibleOnSite.Controls;
using CommunityToolkit.Mvvm.Input;
using FluentAssertions;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Controls;

public class ReaderUnitNavigationButtonsTests
{
    [Fact]
    public void Buttons_expose_accessible_names_compact_targets_and_shortcut_hints()
    {
        var buttons = new ReaderUnitNavigationButtons();

        buttons.Children.Should().HaveCount(2);
        buttons.PreviousButton.AutomationId.Should().Be("PreviousUnitToolbarButton");
        buttons.NextButton.AutomationId.Should().Be("NextUnitToolbarButton");
        buttons.PreviousButton.Text.Should().Be(Fonts.FluentUI.chevron_right_24_regular,
            "previous Hebrew reading points back toward the physical right");
        buttons.NextButton.Text.Should().Be(Fonts.FluentUI.chevron_left_24_regular,
            "forward Hebrew reading points toward the physical left");
        SemanticProperties.GetDescription(buttons.PreviousButton).Should().Be("היחידה הקודמת");
        SemanticProperties.GetDescription(buttons.NextButton).Should().Be("היחידה הבאה");
        ToolTipProperties.GetText(buttons.PreviousButton).Should().Be("היחידה הקודמת (PageUp)");
        ToolTipProperties.GetText(buttons.NextButton).Should().Be("היחידה הבאה (PageDown)");
        foreach (var button in new[] { buttons.PreviousButton, buttons.NextButton })
        {
            button.WidthRequest.Should().Be(44);
            button.HeightRequest.Should().Be(44);
            button.FontFamily.Should().Be("FluentIcons");
        }
    }

    [Fact]
    public void Commands_bind_through_the_reader_binding_context()
    {
        var previousExecutions = 0;
        var nextExecutions = 0;
        var context = new CommandContext(
            new Command(() => previousExecutions++),
            new Command(() => nextExecutions++));
        var buttons = new ReaderUnitNavigationButtons { BindingContext = context };

        buttons.PreviousButton.Command.Should().BeSameAs(context.LoadPreviousCommand);
        buttons.NextButton.Command.Should().BeSameAs(context.LoadNextCommand);
        buttons.PreviousButton.Command.Execute(null);
        buttons.NextButton.Command.Execute(null);

        previousExecutions.Should().Be(1);
        nextExecutions.Should().Be(1);
    }

    [Fact]
    public async Task Completed_async_activation_restores_focus_to_the_same_button()
    {
        var completion = new TaskCompletionSource();
        var nextCommand = new AsyncRelayCommand(() => completion.Task);
        var buttons = new ReaderUnitNavigationButtons
        {
            BindingContext = new CommandContext(new Command(() => { }), nextCommand),
        };
        var focused = new List<Button>();
        buttons.DispatchFocus = (_, action) => action();
        buttons.FocusButton = button =>
        {
            focused.Add(button);
            return true;
        };

        buttons.NextButton.SendClicked();
        nextCommand.IsRunning.Should().BeTrue();
        focused.Should().BeEmpty("focus is restored only after the carousel navigation command completes");

        completion.SetResult();
        await nextCommand.ExecutionTask!;

        focused.Should().ContainSingle().Which.Should().BeSameAs(buttons.NextButton);
    }

    private sealed class CommandContext(ICommand loadPreviousCommand, ICommand loadNextCommand)
    {
        public ICommand LoadPreviousCommand { get; } = loadPreviousCommand;
        public ICommand LoadNextCommand { get; } = loadNextCommand;
    }
}
