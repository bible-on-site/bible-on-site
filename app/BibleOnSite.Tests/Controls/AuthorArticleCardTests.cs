using BibleOnSite.Controls;
using BibleOnSite.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Controls;

public class AuthorArticleCardTests
{
    [Fact]
    public void ArticleProperty_RoundTripsTheBoundArticle()
    {
        var article = new Article { Id = 7, Name = "מאמר", Abstract = string.Empty };
        var card = new AuthorArticleCard { Article = article };

        card.Article.Should().BeSameAs(article);
    }
}
