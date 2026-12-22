using System.ComponentModel;
using System.Text.RegularExpressions;

namespace BibleOnSite.Models;

/// <summary>One immutable S3 object variant of an editorial perek illustration.</summary>
public sealed record PerekIllustrationVariant(
    string Role,
    string Format,
    int Width,
    int Height,
    string S3Key,
    int? Bytes);

/// <summary>
/// Editorial illustration metadata shared with the reader. Image pixels load
/// asynchronously into this object so scripture rendering never waits on the
/// network; the same instance can then be reused by recycled carousel pages.
/// </summary>
public sealed class PerekIllustration : INotifyPropertyChanged
{
    private static readonly Regex EmphasisRegex = new(@"\*\*([^*]+)\*\*", RegexOptions.Compiled);

    public required int Id { get; init; }
    public required int PerekId { get; init; }
    public required int SortOrder { get; init; }
    public required string AltText { get; init; }
    public required string Caption { get; init; }
    public string? CaptionMarkdown { get; init; }
    public string? Description { get; init; }
    public string? Credit { get; init; }
    public required IReadOnlyList<PerekIllustrationVariant> Variants { get; init; }

    public event PropertyChangedEventHandler? PropertyChanged;

    private void OnPropertyChanged(string propertyName) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));

    /// <summary>Largest published WebP display variant, matching the website contract.</summary>
    public PerekIllustrationVariant? DisplayVariant => Variants
        .Where(variant => variant.Role == "display" && variant.Format == "webp")
        .OrderByDescending(variant => variant.Width)
        .FirstOrDefault();

    public string? DisplayS3Key => DisplayVariant?.S3Key;

    public double DisplayAspectRatio
    {
        get
        {
            var variant = DisplayVariant;
            return variant is null || variant.Height <= 0
                ? 16d / 9d
                : variant.Width / (double)variant.Height;
        }
    }

    /// <summary>Image accessibility text carried with this item as the gallery position changes.</summary>
    public string AccessibilityDescription =>
        !string.IsNullOrWhiteSpace(AltText) ? AltText
        : !string.IsNullOrWhiteSpace(Description) ? Description!
        : Caption;

    private FormattedString? _captionFormattedText;

    /// <summary>Caption with only **emphasis** rendered bold; credit remains a plain suffix.</summary>
    public FormattedString CaptionFormattedText => _captionFormattedText ??= BuildCaptionFormattedText();

    private FormattedString BuildCaptionFormattedText()
    {
        var formatted = new FormattedString();
        var text = !string.IsNullOrEmpty(CaptionMarkdown) ? CaptionMarkdown : Caption;
        var position = 0;
        foreach (System.Text.RegularExpressions.Match match in EmphasisRegex.Matches(text))
        {
            if (match.Index > position)
            {
                formatted.Spans.Add(new Span { Text = text[position..match.Index] });
            }
            formatted.Spans.Add(new Span
            {
                Text = match.Groups[1].Value,
                FontAttributes = FontAttributes.Bold
            });
            position = match.Index + match.Length;
        }
        if (position < text.Length)
        {
            formatted.Spans.Add(new Span { Text = text[position..] });
        }
        if (!string.IsNullOrWhiteSpace(Credit))
        {
            formatted.Spans.Add(new Span { Text = $" · {Credit}" });
        }
        return formatted;
    }

    private ImageSource? _imageSource;
    public ImageSource? ImageSource
    {
        get => _imageSource;
        private set
        {
            if (_imageSource == value) { return; }
            _imageSource = value;
            OnPropertyChanged(nameof(ImageSource));
            OnPropertyChanged(nameof(HasImage));
        }
    }

    public bool HasImage => ImageSource != null;

    private bool _isImageLoading;
    public bool IsImageLoading
    {
        get => _isImageLoading;
        private set
        {
            if (_isImageLoading == value) { return; }
            _isImageLoading = value;
            OnPropertyChanged(nameof(IsImageLoading));
        }
    }

    private bool _isImageUnavailable;
    public bool IsImageUnavailable
    {
        get => _isImageUnavailable;
        private set
        {
            if (_isImageUnavailable == value) { return; }
            _isImageUnavailable = value;
            OnPropertyChanged(nameof(IsImageUnavailable));
        }
    }

    internal void BeginImageLoad()
    {
        IsImageLoading = true;
        IsImageUnavailable = false;
    }

    internal void CompleteImageLoad(ImageSource imageSource)
    {
        ImageSource = imageSource;
        IsImageLoading = false;
        IsImageUnavailable = false;
    }

    internal void FailImageLoad()
    {
        ImageSource = null;
        IsImageLoading = false;
        IsImageUnavailable = true;
    }
}
