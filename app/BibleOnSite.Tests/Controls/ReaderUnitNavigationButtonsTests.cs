using System.Windows.Input;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using CommunityToolkit.Mvvm.Input;
using FluentAssertions;
using Microsoft.Maui.Controls;
using Moq;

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
        var focused = ObserveFocus(buttons);
        buttons.NextButton.SendClicked();
        nextCommand.IsRunning.Should().BeTrue();
        focused.IsCompleted.Should().BeFalse("focus is restored only after the carousel navigation command completes");

        completion.SetResult();
        (await focused.WaitAsync(TimeSpan.FromSeconds(5))).Should().BeSameAs(buttons.NextButton);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Reaching_either_corpus_boundary_focuses_the_opposite_button(bool atFirstUnit)
    {
        var position = 1;
        var previous = new AsyncRelayCommand(() => MoveTo(0), () => position > 0);
        var next = new AsyncRelayCommand(() => MoveTo(2), () => position < 2);
        var buttons = new ReaderUnitNavigationButtons { BindingContext = new CommandContext(previous, next) };
        var activating = atFirstUnit ? buttons.PreviousButton : buttons.NextButton;
        var opposite = atFirstUnit ? buttons.NextButton : buttons.PreviousButton;
        var focused = ObserveFocus(buttons);

        activating.SendClicked();

        (await focused.WaitAsync(TimeSpan.FromSeconds(5))).Should().BeSameAs(opposite);
        activating.IsEnabled.Should().BeFalse();
        opposite.IsEnabled.Should().BeTrue();

        Task MoveTo(int destination)
        {
            position = destination;
            return Task.CompletedTask;
        }
    }

    [Fact]
    public void Buttons_respect_live_surface_ownership_and_command_availability()
    {
        var executions = 0;
        var canStep = true;
        var command = new Command(() => executions++, () => canStep);
        var buttons = new ReaderUnitNavigationButtons { BindingContext = new CommandContext(command, command) };
        var perushim = new Mock<IReaderPerushimSheetSurface>();
        var owner = ReaderBackSurface.None;
        buttons.ConfigureSurfaceOwner(() => owner, new ReaderFanMenu(), perushim.Object, null);

        buttons.NextButton.IsEnabled.Should().BeTrue();
        owner = ReaderBackSurface.PerushimSheet;
        perushim.Raise(sheet => sheet.IsOpenChanged += null, perushim.Object, true);
        buttons.PreviousButton.IsEnabled.Should().BeFalse();
        buttons.NextButton.IsEnabled.Should().BeFalse();
        buttons.NextButton.Command.Execute(null);
        executions.Should().Be(0);

        owner = ReaderBackSurface.None;
        perushim.Raise(sheet => sheet.IsOpenChanged += null, perushim.Object, false);
        buttons.NextButton.IsEnabled.Should().BeTrue();
        canStep = false;
        command.ChangeCanExecute();
        buttons.NextButton.IsEnabled.Should().BeFalse();
        canStep = true;
        command.ChangeCanExecute();
        buttons.NextButton.IsEnabled.Should().BeTrue();
        buttons.NextButton.SendClicked();
        executions.Should().Be(1);
    }

    [Fact]
    public void Buttons_are_disabled_without_commands()
    {
        var buttons = new ReaderUnitNavigationButtons();
        buttons.PreviousButton.IsEnabled.Should().BeFalse();
        buttons.NextButton.IsEnabled.Should().BeFalse();
    }

    private static Task<Button> ObserveFocus(ReaderUnitNavigationButtons buttons)
    {
        var focused = new TaskCompletionSource<Button>(TaskCreationOptions.RunContinuationsAsynchronously);
        buttons.DispatchFocus = (_, action) => action();
        buttons.FocusButton = focused.TrySetResult;
        return focused.Task;
    }

    private sealed class CommandContext(ICommand loadPreviousCommand, ICommand loadNextCommand)
    {
        public ICommand LoadPreviousCommand { get; } = loadPreviousCommand;
        public ICommand LoadNextCommand { get; } = loadNextCommand;
    }
}
