using BibleOnSite.Services;
using BibleOnSite.Tests.Fixtures;
using FluentAssertions;
using GraphQL.Client.Http;

namespace BibleOnSite.Tests.Services;

/// <summary>
/// Integration tests for StarterService that require the API server.
/// The ApiServer fixture provides an isolated server backed by the test database.
/// </summary>
[Trait("Category", "Integration")]
[Collection("ApiServer")]
public class StarterServiceIntegrationTests(ApiServerFixture api)
{
    [Fact]
    public async Task LocalApiRejectsUnsignedGraphQlRequests()
    {
        using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false });
        using var content = new StringContent("""{"query":"{ starterRevision }"}""",
            System.Text.Encoding.UTF8, "application/json");
        using var response = await client.PostAsync(api.ApiUrl, content, TestContext.Current.CancellationToken);
        response.StatusCode.Should().Be(System.Net.HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task LoadAsync_ShouldLoadAuthorsFromApi()
    {
        // Arrange
        // Create a new instance for testing (not the singleton)
        var service = CreateTestableStarterService();

        // Act
        await service.LoadAsync(TestContext.Current.CancellationToken);

        // Assert
        service.IsLoaded.Should().BeTrue();
        service.Authors.Should().NotBeEmpty("API should return at least one author");
    }

    [Fact]
    public async Task LoadAsync_ShouldLoadPerekArticlesCounters()
    {
        // Arrange
        var service = CreateTestableStarterService();

        // Act
        await service.LoadAsync(TestContext.Current.CancellationToken);

        // Assert
        service.PerekArticlesCounters.Should().HaveCount(929, "There should be 929 perek counters");
    }

    [Fact]
    public async Task GetAuthor_AfterLoad_ShouldReturnAuthor()
    {
        // Arrange
        var service = CreateTestableStarterService();
        await service.LoadAsync(TestContext.Current.CancellationToken);

        // Act
        // Most APIs will have at least author with ID 1
        var author = service.Authors.FirstOrDefault();

        // Assert
        author.Should().NotBeNull();
        author!.Name.Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task LoadAsync_ShouldLoadAuthorArticlesCounts()
    {
        // Arrange
        var service = CreateTestableStarterService();

        // Act
        await service.LoadAsync(TestContext.Current.CancellationToken);

        // Assert
        // Test data: author 1 has 1 article, author 2 has 2 articles
        var author1 = service.Authors.FirstOrDefault(a => a.Id == 1);
        author1.Should().NotBeNull();
        author1!.ArticlesCount.Should().Be(1);

        var author2 = service.Authors.FirstOrDefault(a => a.Id == 2);
        author2.Should().NotBeNull();
        author2!.ArticlesCount.Should().Be(2);
    }

    [Fact]
    public async Task LoadAsync_CalledTwice_ShouldNotReload()
    {
        // Arrange
        var service = CreateTestableStarterService();
        await service.LoadAsync(TestContext.Current.CancellationToken);
        var initialAuthorsCount = service.Authors.Count;

        // Act
        await service.LoadAsync(TestContext.Current.CancellationToken); // Second call

        // Assert
        service.Authors.Count.Should().Be(initialAuthorsCount, "Should not reload data");
    }

    private TestableStarterService CreateTestableStarterService() => new(api.Client);
}

/// <summary>
/// A testable version of StarterService that can be instantiated for tests.
/// </summary>
internal class TestableStarterService(GraphQLHttpClient client) : BaseGraphQLService(client)
{
    private bool _isLoaded;
    private readonly List<BibleOnSite.Models.Author> _authors = new();
    private int[] _perekArticlesCounters = new int[929];

    public IReadOnlyList<BibleOnSite.Models.Author> Authors => _authors.AsReadOnly();
    public IReadOnlyList<int> PerekArticlesCounters => _perekArticlesCounters;
    public bool IsLoaded => _isLoaded;

    private const string GetStarterQuery = @"
        query GetStarter {
            starter {
                authors {
                    id
                    articlesCount
                    details
                    name
                }
                perekArticlesCounters
            }
        }
    ";

    public async Task LoadAsync(CancellationToken cancellationToken = default)
    {
        if (_isLoaded)
        {
            return;
        }

        var response = await QueryWithTimeoutAsync<StarterService.StarterResponse>(
            GetStarterQuery,
            TimeSpan.FromSeconds(10),
            "GetStarter");

        if (response?.Starter == null)
        {
            throw new InvalidOperationException("Starter response was null");
        }

        _authors.Clear();
        if (response.Starter.Authors != null)
        {
            foreach (var authorData in response.Starter.Authors)
            {
                _authors.Add(new BibleOnSite.Models.Author
                {
                    Id = authorData.Id,
                    ArticlesCount = authorData.ArticlesCount,
                    Details = authorData.Details,
                    Name = authorData.Name
                });
            }
        }

        if (response.Starter.PerekArticlesCounters != null)
        {
            _perekArticlesCounters = response.Starter.PerekArticlesCounters.ToArray();
        }

        _isLoaded = true;
    }
}
