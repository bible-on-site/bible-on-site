using System.Windows.Input;

namespace BibleOnSite.Controls;

/// <summary>
/// A tappable row/card host for the Grid/Border/Label +
/// <see cref="TapGestureRecognizer"/> pattern used across the app (#3252).
/// Identical visuals on every platform; only the activation path differs.
/// On Windows the handler wraps the view in a native Button — the content
/// becomes Tab-focusable, Enter/Space-activatable and exposes the UIA
/// Invoke pattern a gesture-only element cannot provide. Other platforms
/// keep the original tap-gesture activation.
/// </summary>
public class TappableView : ContentView
{
	public static readonly BindableProperty CommandProperty =
		BindableProperty.Create(nameof(Command), typeof(ICommand), typeof(TappableView));

	public static readonly BindableProperty CommandParameterProperty =
		BindableProperty.Create(nameof(CommandParameter), typeof(object), typeof(TappableView));

	public static readonly BindableProperty IsSelectedProperty =
		BindableProperty.Create(nameof(IsSelected), typeof(bool), typeof(TappableView), false);

	public ICommand? Command
	{
		get => (ICommand?)GetValue(CommandProperty);
		set => SetValue(CommandProperty, value);
	}

	public object? CommandParameter
	{
		get => GetValue(CommandParameterProperty);
		set => SetValue(CommandParameterProperty, value);
	}

	public bool IsSelected
	{
		get => (bool)GetValue(IsSelectedProperty);
		set => SetValue(IsSelectedProperty, value);
	}

	/// <summary>
	/// Raised on activation — native Button Click/Enter/Space on Windows,
	/// tap elsewhere. Carries <see cref="TappedEventArgs"/> so handlers
	/// written for TapGestureRecognizer (including <c>e.Parameter</c>,
	/// filled from <see cref="CommandParameter"/>) wire unchanged.
	/// </summary>
#pragma warning disable S3264 // Subscribed from XAML (Activated="...") and tests; generated event wiring is invisible to analyzers.
	public event EventHandler<TappedEventArgs>? Activated;

	/// <summary>
	/// Raised for the row's secondary action — right-click, Shift+F10, the
	/// keyboard Menu key or a stationary left-mouse hold on Windows, secondary
	/// tap elsewhere. Rows without a secondary action simply decline the input.
	/// </summary>
	public event EventHandler<TappedEventArgs>? SecondaryActivated;

	/// <summary>
	/// Optional keyboard-specific activation. Rows whose pointer tap is a
	/// partial action (for example a pasuk preview) can instead route Enter/Space
	/// to their full reading action; rows without a subscriber keep ordinary
	/// Button Click semantics.
	/// </summary>
	public event EventHandler<TappedEventArgs>? KeyboardActivated;

	/// <summary>
	/// Optional Ctrl+C action for focused rows whose content is not native
	/// editable text. Rows without a subscriber leave clipboard input untouched.
	/// </summary>
	public event EventHandler<TappedEventArgs>? CopyActivated;
#pragma warning restore S3264

	internal bool HasSecondaryActivation => SecondaryActivated is not null;

	/// <summary>
	/// Raises <see cref="Activated"/> and executes <see cref="Command"/>
	/// with <see cref="CommandParameter"/> — Button semantics: nothing
	/// happens while the view is disabled or the command refuses the
	/// parameter. Called by the Windows platform Button's Click and by
	/// the tap recognizer on touch platforms; invoked directly by tests.
	/// </summary>
	internal void SendActivated()
	{
		if (!IsEnabled)
		{
			return;
		}

		var command = Command;
		var parameter = CommandParameter;
		if (command is not null && !command.CanExecute(parameter))
		{
			return;
		}

		Activated?.Invoke(this, new TappedEventArgs(parameter));
		command?.Execute(parameter);
	}

	/// <summary>
	/// Raises <see cref="SecondaryActivated"/> for rows that wire one and
	/// reports whether the secondary input was consumed.
	/// </summary>
	internal bool SendSecondaryActivated()
	{
		if (!IsEnabled || SecondaryActivated is null)
		{
			return false;
		}

		SecondaryActivated.Invoke(this, new TappedEventArgs(CommandParameter));
		return true;
	}

	/// <summary>
	/// Raises <see cref="KeyboardActivated"/> when a row wires keyboard-specific
	/// activation and reports whether the key should be consumed.
	/// </summary>
	internal bool SendKeyboardActivated()
	{
		if (!IsEnabled || KeyboardActivated is null)
		{
			return false;
		}

		KeyboardActivated.Invoke(this, new TappedEventArgs(CommandParameter));
		return true;
	}

	/// <summary>
	/// Raises <see cref="CopyActivated"/> when a row wires row-level copying
	/// and reports whether Ctrl+C should be consumed.
	/// </summary>
	internal bool SendCopyActivated()
	{
		if (!IsEnabled || CopyActivated is null)
		{
			return false;
		}

		CopyActivated.Invoke(this, new TappedEventArgs(CommandParameter));
		return true;
	}

	public TappableView()
	{
#if !WINDOWS
		// Touch platforms activate through gesture recognizers; on Windows
		// the row's platform view IS the activatable Button — a primary tap
		// recognizer there would double-fire Activated alongside Click.
		var tap = new TapGestureRecognizer();
		tap.Tapped += (_, _) => SendActivated();
		GestureRecognizers.Add(tap);

		var secondaryTap = new TapGestureRecognizer { Buttons = ButtonsMask.Secondary };
		secondaryTap.Tapped += (_, _) => SendSecondaryActivated();
		GestureRecognizers.Add(secondaryTap);
#endif
	}
}
