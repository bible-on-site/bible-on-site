using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using System.Text.Json.Serialization;
using GraphQL;
using GraphQL.Client.Http;

namespace BibleOnSite.Tests.Services;

public class BaseGraphQLServiceTests
{
    private sealed class DefaultService : BaseGraphQLService
    {
        public GraphQLHttpClient GetClient() => Client;
    }

    [Fact]
    public void HostTestsCannotCreateTheDefaultNetworkClient()
    {
        var service = new DefaultService();
        FluentActions.Invoking(() => service.GetClient())
            .Should().Throw<InvalidOperationException>().WithMessage("*inject a GraphQL client*");
    }

    private sealed class QueryService(GraphQLHttpClient client) : BaseGraphQLService(client)
    {
        public List<CancellationTokenSource> TimeoutSources { get; } = [];

        internal override CancellationTokenSource CreateTimeoutCancellationTokenSource(TimeSpan timeout)
        {
            var source = base.CreateTimeoutCancellationTokenSource(timeout);
            TimeoutSources.Add(source);
            return source;
        }

        public Task<Result?> Query(CancellationToken token = default) =>
            QueryAsync<Result>("query Value($id: Int!) { value(id: $id) }", "Value", new Dictionary<string, object?> { ["id"] = 7 }, token);
        public Task<Result?> QueryRevisionWithTimeout(TimeSpan timeout) =>
            QueryWithTimeoutAsync<Result>(
                """
                query {
                  starter {
                    revision
                    articles {
                      revision
                    }
                  }
                }
                """,
                timeout,
                "Revision");

        public Task<Result?> QueryInlineRevisionWithTimeout() =>
            QueryWithTimeoutAsync<Result>("query { value revision }", TimeSpan.FromSeconds(5), "Revision");
        public Task<Result?> QueryIllustrationsWithTimeout() =>
            QueryWithTimeoutAsync<Result>(
                """
                query {
                  starter {
                    perekIllustrations {
                      id
                    }
                  }
                }
                """,
                TimeSpan.FromSeconds(5),
                "Illustrations");
        public Task<Result?> QueryInlineIllustrationsWithTimeout() =>
            QueryWithTimeoutAsync<Result>("query { value perekIllustrations }", TimeSpan.FromSeconds(5), "Illustrations");
        public Task<Result?> QueryWithTimeout(TimeSpan timeout) =>
            QueryWithTimeoutAsync<Result>("query { value }", timeout, null);
    }
    public sealed class Result { public int Value { get; set; } }

    private static readonly ResultJsonContext ResultTypes = ResultJsonContext.Default;

    [Fact]
    public async Task Query_SerializesOperationAndVariables_AndReturnsTypedData()
    {
        using var http = new GraphQLTransport("{\"data\":{\"value\":42}}", ResultTypes);
        var result = await new QueryService(http.Client).Query(TestContext.Current.CancellationToken);
        result!.Value.Should().Be(42);
        http.Requests.Single().Should().Contain("\"operationName\":\"Value\"").And.Contain("\"id\":7");
    }

    [Fact]
    public async Task Query_CombinesGraphQlErrors_AndThrowsDomainException()
    {
        using var http = new GraphQLTransport("{\"errors\":[{\"message\":\"first\"},{\"message\":\"second\"}]}", ResultTypes);
        await FluentActions.Awaiting(() => new QueryService(http.Client).Query())
            .Should().ThrowAsync<GraphQLException>().WithMessage("first, second");
    }

    [Fact]
    public async Task Query_PropagatesTransportFailures()
    {
        using var http = new GraphQLTransport("{\"data\":null}", ResultTypes);
        http.Respond = _ => throw new HttpRequestException("connection lost");
        await FluentActions.Awaiting(() => new QueryService(http.Client).Query())
            .Should().ThrowAsync<HttpRequestException>().WithMessage("connection lost");
    }

    [Fact]
    public async Task QueryWithTimeout_UnknownRevisionSelectionRetriesOnceWithoutIt()
    {
        using var http = new GraphQLTransport("{\"data\":{\"value\":42}}", ResultTypes);
        var responses = new Queue<string>([
            "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Value\\\".\"}]}",
            "{\"data\":{\"value\":42}}"
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));

        var result = await new QueryService(http.Client).QueryRevisionWithTimeout(TimeSpan.FromSeconds(5));

        result!.Value.Should().Be(42);
        http.Requests.Should().HaveCount(2);
        http.Requests[0].Should().Contain("revision");
        http.Requests[1].Should().NotContain("revision");
    }

    [Fact]
    public async Task QueryWithTimeout_UnknownRevisionRetryGetsAFreshTimeout()
    {
        using var http = new GraphQLTransport("{\"data\":{\"value\":42}}", ResultTypes);
        var secondStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var completeSecond = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        http.Respond = async token =>
        {
            calls++;
            if (calls == 1)
            {
                return GraphQLTransport.JsonResponse(
                    "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Value\\\".\"}]}");
            }
            secondStarted.TrySetResult();
            await completeSecond.Task.WaitAsync(token);
            return GraphQLTransport.JsonResponse("{\"data\":{\"value\":42}}");
        };
        var service = new QueryService(http.Client);

        var query = service.QueryRevisionWithTimeout(TimeSpan.FromMinutes(1));
        var firstToFinish = await Task.WhenAny(secondStarted.Task, query);
        if (firstToFinish != secondStarted.Task)
        {
            await query;
            throw new InvalidOperationException("the retry did not reach the transport");
        }
        try
        {
            service.TimeoutSources.Should().HaveCount(2);
            service.TimeoutSources[0].Cancel();
        }
        finally
        {
            completeSecond.TrySetResult();
        }

        var result = await query;

        result!.Value.Should().Be(42);
        http.Requests.Should().HaveCount(2, "cancelling the first attempt's source must not cancel the retry");
    }

    [Fact]
    public async Task QueryWithTimeout_UnknownRevisionWithoutARemovableSelectionThrows()
    {
        using var http = new GraphQLTransport(
            "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Value\\\".\"}]}",
            ResultTypes);

        await FluentActions.Awaiting(() => new QueryService(http.Client).QueryInlineRevisionWithTimeout())
            .Should().ThrowAsync<GraphQLException>()
            .WithMessage("Unknown field*revision*");
        http.Requests.Should().ContainSingle("only an exact revision selection line can be retried safely");
    }

    [Fact]
    public async Task QueryWithTimeout_RevisionErrorThatIsNotAnUnknownFieldDoesNotRetry()
    {
        using var http = new GraphQLTransport(
            "{\"errors\":[{\"message\":\"revision conflict while saving the article.\"}]}",
            ResultTypes);

        await FluentActions.Awaiting(() => new QueryService(http.Client).QueryRevisionWithTimeout(TimeSpan.FromSeconds(5)))
            .Should().ThrowAsync<GraphQLException>()
            .WithMessage("revision conflict*");
        http.Requests.Should().ContainSingle("only an unknown revision field proves the API predates the selection");
    }

    [Fact]
    public async Task QueryWithTimeout_UnknownPerekIllustrationsSelectionRetriesWithoutIt()
    {
        using var http = new GraphQLTransport("{\"data\":{\"value\":42}}", ResultTypes);
        var responses = new Queue<string>([
            "{\"errors\":[{\"message\":\"Unknown field \\\"perekIllustrations\\\" on type \\\"Starter\\\".\"}]}",
            "{\"data\":{\"value\":42}}"
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));

        var result = await new QueryService(http.Client).QueryIllustrationsWithTimeout();

        result!.Value.Should().Be(42);
        http.Requests.Should().HaveCount(2);
        http.Requests[0].Should().Contain("perekIllustrations");
        http.Requests[1].Should().NotContain("perekIllustrations");
    }

    [Fact]
    public async Task QueryWithTimeout_UnknownPerekIllustrationsWithoutARemovableSelectionThrows()
    {
        using var http = new GraphQLTransport(
            "{\"errors\":[{\"message\":\"Unknown field \\\"perekIllustrations\\\" on type \\\"Starter\\\".\"}]}",
            ResultTypes);

        await FluentActions.Awaiting(() => new QueryService(http.Client).QueryInlineIllustrationsWithTimeout())
            .Should().ThrowAsync<GraphQLException>()
            .WithMessage("Unknown field*perekIllustrations*");
        http.Requests.Should().ContainSingle("only a balanced perekIllustrations selection can be retried safely");
    }

    [Fact]
    public async Task Timeout_CancelsPendingHttpRequest()
    {
        using var http = new GraphQLTransport("{\"data\":null}", ResultTypes);
        http.Respond = async token =>
        {
            await Task.Delay(Timeout.Infinite, token);
            return GraphQLTransport.JsonResponse("{}");
        };
        await FluentActions.Awaiting(() => new QueryService(http.Client).QueryWithTimeout(TimeSpan.FromMilliseconds(30)))
            .Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task Query_HandlesNullDataAndEmptyErrors()
    {
        using var http = new GraphQLTransport("{\"data\":null,\"errors\":[]}", ResultTypes);
        (await new QueryService(http.Client).Query(TestContext.Current.CancellationToken)).Should().BeNull();
    }
}

[JsonSerializable(typeof(GraphQLResponse<BaseGraphQLServiceTests.Result>))]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class ResultJsonContext : JsonSerializerContext;
#pragma warning restore S2333
