namespace BibleOnSite.Controls;

/// <summary>Shared book illustration for loading states.</summary>
public sealed class LoadingBookImage : Image
{
    public static readonly BindableProperty TintProperty = BindableProperty.Create(
        nameof(Tint), typeof(Color), typeof(LoadingBookImage), Colors.White);

    /// <summary>The color of the static Android loading icon.</summary>
    public Color Tint
    {
        get => (Color)GetValue(TintProperty);
        set => SetValue(TintProperty, value);
    }

    public LoadingBookImage()
    {
#if ANDROID
        // Android's asynchronous GIF decoder can crash when a loading view is replaced.
        this.SetAppThemeColor(TintProperty, AppButtonStyles.InkLight, AppButtonStyles.InkDark);
        var icon = new FontImageSource
        {
            Glyph = Fonts.FluentUI.book_open_48_regular,
            FontFamily = "FluentIcons",
            Size = 80,
        };
        icon.SetBinding(FontImageSource.ColorProperty, new Binding(nameof(Tint), source: this));
        Source = icon;
#else
        Source = "loading_book_anim.gif";
#endif
    }
}
