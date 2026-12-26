using System.Globalization;
using Fonts;

namespace BibleOnSite.Controls;

/// <summary>
/// Shared numeric selection control: a compact − / value / + row where the value
/// is also directly editable. Each instance configures its own range, step and
/// precision; typed input is clamped to the range and snapped to the step grid
/// relative to <see cref="Minimum"/>.
/// </summary>
public sealed class NumberPicker : ContentView
{
    public static readonly BindableProperty MinimumProperty = BindableProperty.Create(
        nameof(Minimum), typeof(double), typeof(NumberPicker), 0d,
        propertyChanged: static (bindable, _, _) => ((NumberPicker)bindable).OnRangeChanged());

    public static readonly BindableProperty MaximumProperty = BindableProperty.Create(
        nameof(Maximum), typeof(double), typeof(NumberPicker), 100d,
        propertyChanged: static (bindable, _, _) => ((NumberPicker)bindable).OnRangeChanged());

    public static readonly BindableProperty IncrementProperty = BindableProperty.Create(
        nameof(Increment), typeof(double), typeof(NumberPicker), 1d,
        propertyChanged: static (bindable, _, _) => ((NumberPicker)bindable).OnRangeChanged());

    public static readonly BindableProperty FractionalDigitsProperty = BindableProperty.Create(
        nameof(FractionalDigits), typeof(int), typeof(NumberPicker), 0,
        propertyChanged: static (bindable, _, _) => ((NumberPicker)bindable).OnRangeChanged());

    public static readonly BindableProperty ValueProperty = BindableProperty.Create(
        nameof(Value), typeof(double), typeof(NumberPicker), 0d, BindingMode.TwoWay,
        propertyChanged: static (bindable, _, newValue) => ((NumberPicker)bindable).OnValueChanged((double)newValue));

    public static readonly BindableProperty ValueDescriptionProperty = BindableProperty.Create(
        nameof(ValueDescription), typeof(string), typeof(NumberPicker), string.Empty,
        propertyChanged: static (bindable, _, _) => ((NumberPicker)bindable).UpdateDescriptions());

    public double Minimum
    {
        get => (double)GetValue(MinimumProperty);
        set => SetValue(MinimumProperty, value);
    }

    public double Maximum
    {
        get => (double)GetValue(MaximumProperty);
        set => SetValue(MaximumProperty, value);
    }

    public double Increment
    {
        get => (double)GetValue(IncrementProperty);
        set => SetValue(IncrementProperty, Math.Abs(value) < double.Epsilon ? 1d : value);
    }

    /// <summary>Decimal places allowed in the value; 0 keeps the picker integer-only.</summary>
    public int FractionalDigits
    {
        get => (int)GetValue(FractionalDigitsProperty);
        set => SetValue(FractionalDigitsProperty, Math.Clamp(value, 0, 3));
    }

    public double Value
    {
        get => (double)GetValue(ValueProperty);
        set => SetValue(ValueProperty, Coerce(value));
    }

    public string ValueDescription
    {
        get => (string)GetValue(ValueDescriptionProperty);
        set => SetValue(ValueDescriptionProperty, value);
    }

    /// <summary>Raised whenever the effective (clamped, snapped) value changes.</summary>
#pragma warning disable S3264 // Subscribed from XAML (ValueChanged="OnLimitChanged") and tests.
    public event EventHandler? ValueChanged;
#pragma warning restore S3264

    /// <summary>The editable value field, exposed for tests and styling hooks.</summary>
    public Entry ValueEntry { get; }

    public Button DecrementButton { get; }
    public Button IncrementButton { get; }

    private static Button CreateStepButton(string glyph) =>
        new()
        {
            Text = glyph,
            FontFamily = "FluentIcons",
            FontSize = 20,
            Style = AppButtonStyles.CompactIcon,
        };

    private bool _entryEdited;

    public NumberPicker()
    {
        DecrementButton = CreateStepButton(FluentUI.line_horizontal_1_20_regular);
        DecrementButton.Clicked += (_, _) => Step(-1);

        ValueEntry = new Entry
        {
            Keyboard = Keyboard.Numeric,
            HorizontalTextAlignment = TextAlignment.Center,
            VerticalTextAlignment = TextAlignment.Center,
            WidthRequest = 72,
            FontSize = 15,
        };
        ValueEntry.TextChanged += (_, _) => _entryEdited = true;
        ValueEntry.Completed += (_, _) => CommitEntry();
        ValueEntry.Unfocused += (_, _) => CommitEntry();

        IncrementButton = CreateStepButton(FluentUI.add_20_regular);
        IncrementButton.Clicked += (_, _) => Step(1);

        // Keep the control visually stable across RTL: decrement on the left,
        // entry in the middle, increment on the right for every layout direction.
        var row = new Grid
        {
            FlowDirection = FlowDirection.LeftToRight,
            ColumnDefinitions =
            [
                new ColumnDefinition(GridLength.Auto),
                new ColumnDefinition(GridLength.Star),
                new ColumnDefinition(GridLength.Auto),
            ],
        };
        row.Add(DecrementButton);
        row.Add(ValueEntry, 1);
        row.Add(IncrementButton, 2);
        Content = row;

        UpdateDescriptions();
        RefreshEntryText();
        RefreshButtonStates();
    }

    private void UpdateDescriptions()
    {
        var description = ValueDescription;
        var hasDescription = !string.IsNullOrWhiteSpace(description);
        SemanticProperties.SetDescription(ValueEntry, hasDescription ? description : "ערך מספרי");
        SemanticProperties.SetDescription(DecrementButton, hasDescription ? $"הקטנת הערך: {description}" : "הקטנת הערך");
        SemanticProperties.SetDescription(IncrementButton, hasDescription ? $"הגדלת הערך: {description}" : "הגדלת הערך");
    }

    private void Step(int direction)
    {
        // Move to the next grid point in the chosen direction so an off-grid
        // bound value steps to the nearest boundary instead of skipping one.
        var step = Increment <= 0 ? 1 : Increment;
        var position = (Value - Minimum) / step;
        var index = direction > 0
            ? Math.Floor(position + 1e-6) + 1
            : Math.Ceiling(position - 1e-6) - 1;
        Value = Minimum + index * step;
    }

    private void CommitEntry()
    {
        // A slider can supply an off-grid value. Only a real edit should
        // snap to the increment, even when the same digits are retyped.
        if (!_entryEdited)
        {
            return;
        }
        var text = ValueEntry.Text?.Trim();
        if (FractionalDigits > 0)
        {
            // Numeric keyboards can use a decimal comma regardless of the app locale.
            text = text?.Replace(',', '.');
        }
        if (double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
        {
            Value = parsed;
        }
        // Restore invalid input and show the normalized result of an edit.
        RefreshEntryText();
    }

    private void OnRangeChanged()
    {
        // Re-coerce so a range change cannot leave a stale out-of-range value.
        SetValue(ValueProperty, Coerce(Value));
        RefreshEntryText();
        RefreshButtonStates();
    }

    private void OnValueChanged(double newValue)
    {
        // Values arriving through a binding (e.g. a slider driving the same
        // underlying setting) keep their full precision: only out-of-range
        // input is written back. Snapping to the increment grid happens in
        // the Value setter, which user edits and programmatic commits go
        // through, so a bound slider value is never rewritten to a coarser
        // grid point.
        var clamped = ClampToRange(newValue);
        if (!double.IsFinite(newValue) || Math.Abs(clamped - newValue) > 1e-9)
        {
            SetValue(ValueProperty, clamped);
            return;
        }
        RefreshEntryText();
        RefreshButtonStates();
        ValueChanged?.Invoke(this, EventArgs.Empty);
    }

    private double ClampToRange(double value) =>
        double.IsFinite(value) ? Math.Clamp(value, Minimum, Maximum) : Minimum;

    private double Coerce(double value)
    {
        var clamped = ClampToRange(value);
        var step = Increment <= 0 ? 1 : Increment;
        var snapped = Minimum + Math.Round((clamped - Minimum) / step) * step;
        snapped = Math.Clamp(snapped, Minimum, Maximum);
        return Math.Round(snapped, FractionalDigits);
    }

    private void RefreshEntryText()
    {
        ValueEntry.Text = FormatValue(Value);
        _entryEdited = false;
    }

    private void RefreshButtonStates()
    {
        DecrementButton.IsEnabled = Value > Minimum;
        IncrementButton.IsEnabled = Value < Maximum;
    }

    private string FormatValue(double value) => FractionalDigits == 0
        ? ((int)Math.Round(value)).ToString(CultureInfo.InvariantCulture)
        : value.ToString("F" + FractionalDigits.ToString(CultureInfo.InvariantCulture), CultureInfo.InvariantCulture);
}
