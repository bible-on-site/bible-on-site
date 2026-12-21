namespace BibleOnSite.Controls;

/// <summary>A width-driven frame that reserves image space before asynchronous pixels arrive.</summary>
public class AspectRatioFrame : Grid
{
    public static readonly BindableProperty AspectRatioProperty = BindableProperty.Create(
        nameof(AspectRatio), typeof(double), typeof(AspectRatioFrame), 16d / 9d);

    public double AspectRatio
    {
        get => (double)GetValue(AspectRatioProperty);
        set => SetValue(AspectRatioProperty, value);
    }

    protected override Size MeasureOverride(double widthConstraint, double heightConstraint)
    {
        if (widthConstraint > 0 && !double.IsInfinity(widthConstraint) && AspectRatio > 0)
        {
            var height = widthConstraint / AspectRatio;
            base.MeasureOverride(widthConstraint, height);
            return new Size(widthConstraint, height);
        }
        return base.MeasureOverride(widthConstraint, heightConstraint);
    }
}
