using BibleOnSite.Models;

namespace BibleOnSite.Controls;

/// <summary>
/// Article card for one author's listing: title, perek source and bounded
/// opening/search preview without repeating the author identity on every card.
/// </summary>
public partial class AuthorArticleCard : ContentView
{
    public static readonly BindableProperty ArticleProperty = BindableProperty.Create(
        nameof(Article),
        typeof(Article),
        typeof(AuthorArticleCard),
        null);

    /// <summary>The article to display.</summary>
    public Article? Article
    {
        get => (Article?)GetValue(ArticleProperty);
        set => SetValue(ArticleProperty, value);
    }

    public AuthorArticleCard()
    {
        InitializeComponent();
    }
}
