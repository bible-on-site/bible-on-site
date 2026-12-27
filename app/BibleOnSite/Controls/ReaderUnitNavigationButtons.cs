using System.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace BibleOnSite.Controls;

/// <summary>
/// Desktop reader unit stepping buttons. Touch readers keep swipe/fan
/// navigation, while Windows shows these explicit pointer targets beside the
/// reader chrome and advertises the matching PageUp/PageDown shortcuts.
/// The shared command names are the reader-view-model contract already used
/// by the legacy fan satellites.
/// </summary>
public sealed class ReaderUnitNavigationButtons : HorizontalStackLayout
{
    private readonly Dictionary<Button, (IAsyncRelayCommand Command, PropertyChangedEventHandler Handler)> _trackedCommands = [];
    private Button? _activatedButton;

    public Button PreviousButton { get; }
    public Button NextButton { get; }

    /// <summary>Dispatch/focus seams kept injectable for the headless control tests.</summary>
    internal Action<Button, Action> DispatchFocus { get; set; } = static (button, action) => button.Dispatcher.Dispatch(action);

    internal Func<Button, bool> FocusButton { get; set; } = static button =>
    {
#if WINDOWS
        // MAUI can believe the persistent button is still focused after WinUI
        // redirected keyboard focus while the command-disabled control was
        // inert; in that state Button.Focus() is a managed no-op. Programmatic
        // native focus is the real repair.
        if (button.Handler?.PlatformView is Microsoft.UI.Xaml.UIElement native)
        {
            return native.Focus(Microsoft.UI.Xaml.FocusState.Programmatic);
        }
#endif
        return button.Focus();
    };

    public ReaderUnitNavigationButtons()
    {
        Spacing = 0;
        PreviousButton = CreateButton(
            automationId: "PreviousUnitToolbarButton",
            glyph: Fonts.FluentUI.chevron_right_24_regular,
            description: "היחידה הקודמת",
            tooltip: "היחידה הקודמת (PageUp)",
            commandPath: "LoadPreviousCommand");
        NextButton = CreateButton(
            automationId: "NextUnitToolbarButton",
            glyph: Fonts.FluentUI.chevron_left_24_regular,
            description: "היחידה הבאה",
            tooltip: "היחידה הבאה (PageDown)",
            commandPath: "LoadNextCommand");
        Children.Add(PreviousButton);
        Children.Add(NextButton);
        WireFocusRestore(PreviousButton);
        WireFocusRestore(NextButton);
        Loaded += (_, _) =>
        {
            TrackCommand(PreviousButton);
            TrackCommand(NextButton);
        };
        Unloaded += (_, _) => UntrackCommands();
    }

    /// <summary>
    /// Carousel navigation rebuilds the reading surface under a persistent
    /// desktop toolbar. Async relay completion is the first reliable point at
    /// which keyboard focus can return to the button the user activated.
    /// </summary>
    private void WireFocusRestore(Button button)
    {
        button.Clicked += (_, _) =>
        {
            _activatedButton = button;
            TrackCommand(button);
        };
        button.PropertyChanged += (_, args) =>
        {
            if (args.PropertyName == nameof(Button.Command))
            {
                TrackCommand(button);
            }
        };
    }

    private void TrackCommand(Button button)
    {
        var command = button.Command as IAsyncRelayCommand;
        if (_trackedCommands.TryGetValue(button, out var existing))
        {
            if (ReferenceEquals(existing.Command, command))
            {
                return;
            }
            existing.Command.PropertyChanged -= existing.Handler;
            _trackedCommands.Remove(button);
        }
        if (command is null)
        {
            return;
        }

        PropertyChangedEventHandler handler = (_, args) => OnCommandPropertyChanged(button, command, args);
        command.PropertyChanged += handler;
        _trackedCommands[button] = (command, handler);
    }

    private void OnCommandPropertyChanged(Button button, IAsyncRelayCommand command, PropertyChangedEventArgs args)
    {
        if (args.PropertyName != nameof(IAsyncRelayCommand.IsRunning) || command.IsRunning || _activatedButton != button)
        {
            return;
        }

        _activatedButton = null;
        DispatchFocus(button, () => FocusButton(button));
    }

    private void UntrackCommands()
    {
        foreach (var (command, handler) in _trackedCommands.Values)
        {
            command.PropertyChanged -= handler;
        }
        _trackedCommands.Clear();
    }

    private static Button CreateButton(
        string automationId,
        string glyph,
        string description,
        string tooltip,
        string commandPath)
    {
        var button = new Button
        {
            AutomationId = automationId,
            Style = AppButtonStyles.CompactIcon,
            Text = glyph,
        };
        SemanticProperties.SetDescription(button, description);
        ToolTipProperties.SetText(button, tooltip);
        button.SetBinding(Button.CommandProperty, new Binding(commandPath));
        return button;
    }
}
