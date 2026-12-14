using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using BibleOnSite.Models;
using BibleOnSite.Services;
using GraphQL.Client.Http;

namespace BibleOnSite.Tests.Services;

public class ArticleServiceTests
{
    [Fact]
    public async Task GetArticlesByPerekIdAsync_maps_articles_and_orders_by_priority()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articlesByPerekId": [
                  {
                    "id": 2,
                    "perekId": 9,
                    "authorId": 1,
                    "abstract": null,
                    "name": null,
                    "priority": 20
                  },
                  {
                    "id": 1,
                    "perekId": 9,
                    "authorId": 2,
                    "abstract": "<H1>First</H1>",
                    "name": "first article",
                    "priority": 10
                  }
                ]
              }
            }
            """);
        var service = CreateService(server.Url);

        var articles = await service.GetArticlesByPerekIdAsync(9);

        articles.Select(article => article.Id).Should().Equal(1, 2);
        articles[0].Abstract.Should().Be("<H1>First</H1>");
        articles[0].Name.Should().Be("first article");
        articles[1].Abstract.Should().BeEmpty();
        articles[1].Name.Should().BeEmpty();
        server.RequestBody.Should().Contain("ArticlesByPerekId");
        server.RequestBody.Should().Contain("\"perekId\":9");
    }

    [Fact]
    public async Task GetArticleByIdAsync_maps_article_content()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articleById": {
                  "id": 42,
                  "perekId": 7,
                  "authorId": 3,
                  "abstract": null,
                  "articleContent": "<p>המאמר מזכיר את <a href=\"https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F\">דתן</a>.</p>",
                  "name": null,
                  "priority": 4
                }
              }
            }
            """);
        var service = CreateService(server.Url);

        var article = await service.GetArticleByIdAsync(42);

        article.Should().NotBeNull();
        article!.Id.Should().Be(42);
        article.Abstract.Should().BeEmpty();
        article.ArticleContent.Should().Be(
            """<p>המאמר מזכיר את <a href="https://xn--febl3a.co.il/pedia/%D7%93%D7%AA%D7%9F">דתן</a>.</p>""");
        article.Name.Should().BeEmpty();
        article.Priority.Should().Be(4);
        server.RequestBody.Should().Contain("ArticleById");
        server.RequestBody.Should().Contain("\"id\":42");
    }

    [Fact]
    public async Task GetArticleByIdAsync_maps_the_stored_reading_metric()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articleById": {
                  "id": 42,
                  "perekId": 7,
                  "authorId": 3,
                  "abstract": "<H1>t</H1>",
                  "articleContent": "<p>body</p>",
                  "name": null,
                  "priority": 4,
                  "readingMetric": {
                    "wordCount": 361,
                    "estimatedSeconds": 99,
                    "wordsPerMinute": 220,
                    "calcVersion": 1,
                    "sourceHash": "abc123"
                  }
                }
              }
            }
            """);
        var service = CreateService(server.Url);

        var article = await service.GetArticleByIdAsync(42);

        article.Should().NotBeNull();
        article!.ReadingMetric.Should().NotBeNull();
        article.ReadingMetric!.WordCount.Should().Be(361);
        article.ReadingMetric.EstimatedSeconds.Should().Be(99);
        article.ReadingMetric.WordsPerMinute.Should().Be(220);
        article.ReadingMetric.CalcVersion.Should().Be(1);
        article.ReadingMetric.SourceHash.Should().Be("abc123");
        article.ReadingTimeBadge.Should().Be("זמן קריאה משוער: 2 דקות");
        server.RequestBody.Should().Contain("readingMetric");
    }

    [Fact]
    public async Task GetArticleByIdAsync_maps_the_ordered_progress_units()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articleById": {
                  "id": 42,
                  "perekId": 7,
                  "authorId": 3,
                  "abstract": "<H1>t</H1>",
                  "articleContent": "<p>body</p>",
                  "name": null,
                  "priority": 4,
                  "progressUnits": [
                    { "key": "0", "wordCount": 30, "cumulativeWords": 30 },
                    { "key": "1", "wordCount": 70, "cumulativeWords": 100 }
                  ]
                }
              }
            }
            """);
        var service = CreateService(server.Url);

        var article = await service.GetArticleByIdAsync(42);

        article.Should().NotBeNull();
        article!.ProgressUnits.Should().HaveCount(2);
        article.ProgressUnits[0].Should().Be(new ReadingProgressUnit
        {
            Key = "0", WordCount = 30, CumulativeWords = 30
        });
        article.ProgressUnits[1].CumulativeWords.Should().Be(100);
        server.RequestBody.Should().Contain("progressUnits");
    }

    [Fact]
    public async Task GetArticleByIdAsync_defaults_progress_units_when_absent()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articleById": {
                  "id": 42,
                  "perekId": 7,
                  "authorId": 3,
                  "abstract": null,
                  "articleContent": "<p>body</p>",
                  "name": null,
                  "priority": 4
                }
              }
            }
            """);
        var service = CreateService(server.Url);

        var article = await service.GetArticleByIdAsync(42);

        article!.ProgressUnits.Should().BeEmpty();
    }

    [Fact]
    public async Task GetArticleByIdAsync_returns_null_when_api_returns_no_article()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "articleById": null
              }
            }
            """);
        var service = CreateService(server.Url);

        var article = await service.GetArticleByIdAsync(404);

        article.Should().BeNull();
    }

    [Fact]
    public async Task GetArticlesByAuthorIdAsync_returns_empty_when_graphql_returns_errors()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "errors": [
                { "message": "author unavailable" }
              ],
              "data": {
                "articlesByAuthorId": null
              }
            }
            """);
        var service = CreateService(server.Url);

        var articles = await service.GetArticlesByAuthorIdAsync(12);

        articles.Should().BeEmpty();
    }

    [Fact]
    public async Task GetArticlesByPerekIdAsync_throws_when_http_request_fails()
    {
        var service = CreateService($"http://127.0.0.1:{GetUnusedPort()}/graphql");

        var act = () => service.GetArticlesByPerekIdAsync(9);

        await act.Should().ThrowAsync<HttpRequestException>();
    }

    [Fact]
    public async Task SearchArticlesAsync_returns_null_when_search_payload_is_missing()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "searchArticles": null
              }
            }
            """);
        var service = CreateService(server.Url);

        var page = await service.SearchArticlesAsync("בראשית", 10, TestContext.Current.CancellationToken);

        page.Should().BeNull();
    }

    [Fact]
    public async Task SearchArticlesAsync_treats_missing_hits_as_empty_page()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": {
                "searchArticles": {
                  "total": 0,
                  "hits": null
                }
              }
            }
            """);
        var service = CreateService(server.Url);

        var page = await service.SearchArticlesAsync("בראשית", 10, TestContext.Current.CancellationToken);

        page.Should().NotBeNull();
        page!.Total.Should().Be(0);
        page.Hits.Should().BeEmpty();
    }

    private static ArticleService CreateService(string url)
    {
        var constructor = typeof(ArticleService).GetConstructor(
            BindingFlags.Instance | BindingFlags.NonPublic,
            binder: null,
            types: Type.EmptyTypes,
            modifiers: null);

        constructor.Should().NotBeNull();
        var service = (ArticleService)constructor!.Invoke(null);

        var clientField = typeof(BaseGraphQLService).GetField(
            "_client",
            BindingFlags.Instance | BindingFlags.NonPublic);

        clientField.Should().NotBeNull();
        clientField!.SetValue(
            service,
            new Lazy<GraphQLHttpClient>(() =>
                new GraphQLHttpClient(url, BaseGraphQLService.CreateSerializer())));

        return service;
    }

    private static int GetUnusedPort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private sealed class GraphQLStubServer : IAsyncDisposable
    {
        private readonly TcpListener _listener;
        private readonly Func<string, string> _respond;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _serverTask;

        public GraphQLStubServer(Func<string, string> respond)
        {
            _respond = respond;
            _listener = new TcpListener(IPAddress.Loopback, 0);
            _listener.Start();
            Url = $"http://127.0.0.1:{((IPEndPoint)_listener.LocalEndpoint).Port}/graphql";
            _serverTask = Task.Run(ServeOneRequestAsync);
        }

        public string Url { get; }

        public string? RequestBody { get; private set; }

        public async ValueTask DisposeAsync()
        {
            _cts.Cancel();
            _listener.Stop();

            try
            {
                await _serverTask;
            }
            catch (OperationCanceledException ex)
            {
                _ = ex;
            }
            catch (ObjectDisposedException ex)
            {
                _ = ex;
            }

            _cts.Dispose();
        }

        private async Task ServeOneRequestAsync()
        {
            using var client = await _listener.AcceptTcpClientAsync(_cts.Token);
            await using var stream = client.GetStream();

            RequestBody = await ReadRequestBodyAsync(stream);
            var payload = Encoding.UTF8.GetBytes(_respond(RequestBody));
            var header = Encoding.ASCII.GetBytes(
                "HTTP/1.1 200 OK\r\n" +
                "Content-Type: application/json\r\n" +
                $"Content-Length: {payload.Length}\r\n" +
                "Connection: close\r\n\r\n");

            await stream.WriteAsync(header, _cts.Token);
            await stream.WriteAsync(payload, _cts.Token);
        }

        private static async Task<string> ReadRequestBodyAsync(NetworkStream stream)
        {
            var buffer = new byte[8192];
            var received = new List<byte>();

            while (true)
            {
                var count = await stream.ReadAsync(buffer);
                if (count == 0)
                {
                    break;
                }

                received.AddRange(buffer.Take(count));
                var request = Encoding.UTF8.GetString(received.ToArray());
                var headerEnd = request.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                if (headerEnd < 0)
                {
                    continue;
                }

                var headers = request[..headerEnd];
                var contentLength = headers
                    .Split("\r\n")
                    .Select(line => line.Split(':', 2))
                    .Where(parts => parts.Length == 2)
                    .Where(parts => parts[0].Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                    .Select(parts => int.Parse(parts[1].Trim()))
                    .SingleOrDefault();
                var bodyStart = headerEnd + 4;
                var bodyBytesRead = received.Count - bodyStart;
                if (bodyBytesRead >= contentLength)
                {
                    return Encoding.UTF8.GetString(received.Skip(bodyStart).Take(contentLength).ToArray());
                }
            }

            return string.Empty;
        }
    }

[Fact]
    public async Task SearchArticlesAsync_returns_null_when_the_data_envelope_is_null()
    {
        await using var server = new GraphQLStubServer(_ => """
            {
              "data": null
            }
            """);
        var service = CreateService(server.Url);

        var page = await service.SearchArticlesAsync("בראשית", 10, TestContext.Current.CancellationToken);

        page.Should().BeNull();
    }

    [Fact]
    public void ReadingMetricDto_ToModel_defaults_a_missing_source_hash()
    {
        // The API contract declares sourceHash non-null, but the model guards
        // a sparse payload — an absent hash must not poison the metric.
        var dto = new ArticleService.ReadingMetricDto
        {
            WordCount = 361,
            EstimatedSeconds = 99,
            WordsPerMinute = 220,
            CalcVersion = 1,
            SourceHash = null,
        };

        var metric = dto.ToModel();

        metric.WordCount.Should().Be(361);
        metric.SourceHash.Should().BeEmpty();
    }
}
