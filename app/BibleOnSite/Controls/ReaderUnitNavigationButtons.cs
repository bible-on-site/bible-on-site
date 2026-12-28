using System.Windows.Input;
using BibleOnSite.Helpers;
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
    private static readonly BindableProperty PreviousCommandProperty = BindableProperty.Create(
        nameof(PreviousCommand), typeof(ICommand), typeof(ReaderUnitNavigationButtons), propertyChanged: OnSourceCommandChanged);
    private static readonly BindableProperty NextCommandProperty = BindableProperty.Create(
        nameof(NextCommand), typeof(ICommand), typeof(ReaderUnitNavigationButtons), propertyChanged: OnSourceCommandChanged);

    private readonly Command _previousAction;
    private readonly Command _nextAction;
    private Func<ReaderBackSurface> _resolveBackOwner = static () => ReaderBackSurface.None;
    private bool _trackAvailability = true;

    private ICommand? PreviousCommand => (ICommand?)GetValue(PreviousCommandProperty);
    private ICommand? NextCommand => (ICommand?)GetValue(NextCommandProperty);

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
            tooltip: "היחידה הקודמת (PageUp)");
        NextButton = CreateButton(
            automationId: "NextUnitToolbarButton",
            glyph: Fonts.FluentUI.chevron_left_24_regular,
            description: "היחידה הבאה",
            tooltip: "היחידה הבאה (PageDown)");
        _previousAction = new Command(async () => await ActivateAsync(PreviousButton, NextButton, PreviousCommand),
            () => CanStep(PreviousCommand));
        _nextAction = new Command(async () => await ActivateAsync(NextButton, PreviousButton, NextCommand),
            () => CanStep(NextCommand));
        PreviousButton.Command = _previousAction;
        NextButton.Command = _nextAction;
        Children.Add(PreviousButton);
        Children.Add(NextButton);
        SetBinding(PreviousCommandProperty, new Binding("LoadPreviousCommand"));
        SetBinding(NextCommandProperty, new Binding("LoadNextCommand"));
        Loaded += (_, _) => SetTrackingAvailability(true);
        Unloaded += (_, _) => SetTrackingAvailability(false);
    }

    internal void ConfigureSurfaceOwner(Func<ReaderBackSurface> resolveBackOwner, ReaderFanMenu fanMenu,
        IReaderPerushimSheetSurface perushim, IReaderSearchSurface? search, params VisualElement[] overlays)
    {
        _resolveBackOwner = resolveBackOwner;
        fanMenu.PropertyChanged += (_, args) =>
        {
            if (args.PropertyName == nameof(ReaderFanMenu.IsOpen))
            {
                RefreshAvailability();
            }
        };
        perushim.IsOpenChanged += (_, _) => RefreshAvailability();
        if (search is not null)
        {
            search.SearchOpenChanged += (_, _) => RefreshAvailability();
        }
        foreach (var overlay in overlays)
        {
            overlay.PropertyChanged += (_, args) =>
            {
                if (args.PropertyName == nameof(IsVisible))
                {
                    RefreshAvailability();
                }
            };
        }
        RefreshAvailability();
    }

    internal void RefreshAvailability()
    {
        _previousAction.ChangeCanExecute();
        _nextAction.ChangeCanExecute();
    }

    private bool CanStep(ICommand? command) => DesktopUnitNavigation.CanStep(_resolveBackOwner(), command);

    private async Task ActivateAsync(Button activating, Button opposite, ICommand? command)
    {
        if (!CanStep(command))
        {
            return;
        }

        if (command is not IAsyncRelayCommand asyncCommand)
        {
            command!.Execute(null);
            return;
        }

        await asyncCommand.ExecuteAsync(null);
        DispatchFocus(activating, () =>
        {
            RefreshAvailability();
            if (CanFocus(activating))
            {
                FocusButton(activating);
            }
            else if (CanFocus(opposite))
            {
                FocusButton(opposite);
            }
        });
    }

    private static bool CanFocus(Button button) => button.IsEnabled && button.Command?.CanExecute(null) == true;

    private static void OnSourceCommandChanged(BindableObject bindable, object oldValue, object newValue)
    {
        var toolbar = (ReaderUnitNavigationButtons)bindable;
        if (toolbar._trackAvailability)
        {
            toolbar.TrackAvailability(oldValue as ICommand, false);
            toolbar.TrackAvailability(newValue as ICommand, true);
        }
        toolbar.RefreshAvailability();
    }

    private void SetTrackingAvailability(bool track)
    {
        if (track != _trackAvailability)
        {
            _trackAvailability = track;
            TrackAvailability(PreviousCommand, track);
            TrackAvailability(NextCommand, track);
        }
        RefreshAvailability();
    }

    private void TrackAvailability(ICommand? command, bool track)
    {
        if (command is null)
        {
            return;
        }
        if (track)
        {
            command.CanExecuteChanged += OnCanExecuteChanged;
        }
        else
        {
            command.CanExecuteChanged -= OnCanExecuteChanged;
        }
    }

    private void OnCanExecuteChanged(object? sender, EventArgs args) => RefreshAvailability();

    private static Button CreateButton(string automationId, string glyph, string description, string tooltip)
    {
        var button = new Button
        {
            AutomationId = automationId,
            Style = AppButtonStyles.CompactIcon,
            Text = glyph,
        };
        SemanticProperties.SetDescription(button, description);
        ToolTipProperties.SetText(button, tooltip);
        return button;
    }
}
