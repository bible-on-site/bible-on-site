using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Unicode;
using GraphQL;
using GraphQL.Client.Http;
using GraphQL.Client.Serializer.SystemTextJson;
using BibleOnSite.Config;

namespace BibleOnSite.Services;

/// <summary>
/// Base service for GraphQL API communication.
/// </summary>
public abstract class BaseGraphQLService
{
    private static readonly SystemTextJsonSerializer SharedSerializer = CreateSerializer();

    private readonly Lazy<GraphQLHttpClient> _client;

    protected BaseGraphQLService()
    {
        _client = new Lazy<GraphQLHttpClient>(CreateClient);
    }

    /// <summary>
    /// Builds the shared client: one HTTP pipeline for every GraphQL service.
    /// The signing handler (#3066) is a pass-through unless CI packaged a
    /// signing credential into this build, so unsigned builds keep working.
    /// </summary>
    private static GraphQLHttpClient CreateClient()
    {
#if BIBLEONSITE_UNIT_TESTS
        // The host tests link the app sources and run in Release, where the default
        // endpoint is production. Only explicitly injected clients may send requests.
        throw new InvalidOperationException("Tests must inject a GraphQL client.");
#else
        var options = new GraphQLHttpClientOptions
        {
            EndPoint = new Uri(AppConfig.Instance.GetApiUrl())
        };
        var httpClient = new HttpClient(
            new ApiSigningHandler(_ => AppConfig.Instance.GetApiSigningCredentialAsync()));
        return new GraphQLHttpClient(options, SharedSerializer, httpClient);
#endif
    }

    /// <summary>
    /// Creates the GraphQL serializer. All request/response metadata comes from
    /// <see cref="GraphQLJsonContext"/>, so no reflection runs on the startup path.
    /// The serializer itself adds case-insensitive matching and its Map/ErrorPath converters.
    /// </summary>
    internal static SystemTextJsonSerializer CreateSerializer() => new(new JsonSerializerOptions
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        // Keep Hebrew variables readable in the request body (Newtonsoft never escaped them).
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
        TypeInfoResolverChain = { GraphQLJsonContext.Default }
    });

    protected GraphQLHttpClient Client => _client.Value;

    protected BaseGraphQLService(GraphQLHttpClient client)
    {
        _client = new Lazy<GraphQLHttpClient>(() => client);
    }

    /// <summary>
    /// Executes a GraphQL query and returns the typed response.
    /// </summary>
    protected async Task<T?> QueryAsync<T>(string query, string? operationName, Dictionary<string, object?>? variables, CancellationToken cancellationToken)
    {
        var request = new GraphQLRequest
        {
            Query = query,
            OperationName = operationName,
            Variables = variables
        };

        try
        {
            var response = await Client.SendQueryAsync<T>(request, cancellationToken);

            if (response.Errors?.Any() == true)
            {
                var errorMessages = string.Join(", ", response.Errors.Select(e => e.Message));
                Console.Error.WriteLine($"GraphQL errors: {errorMessages}");
                throw new GraphQLException(errorMessages);
            }

            return response.Data;
        }
        catch (Exception ex) when (ex is not GraphQLException)
        {
            Console.Error.WriteLine($"GraphQL query failed: {ex.Message}");
            throw;
        }
    }

    /// <summary>
    /// Creates one independent timeout source for a GraphQL attempt. Retries
    /// must receive their own countdown rather than inherit a spent token.
    /// </summary>
    internal virtual CancellationTokenSource CreateTimeoutCancellationTokenSource(TimeSpan timeout) =>
        new(timeout);

    /// <summary>
    /// Executes a GraphQL query with timeout support.
    /// </summary>
    protected async Task<T?> QueryWithTimeoutAsync<T>(string query, TimeSpan timeout, string? operationName) =>
        await QueryWithTimeoutAsync<T>(query, timeout, operationName, null);

    /// <summary>
    /// Executes a GraphQL query with timeout support.
    /// </summary>
    protected async Task<T?> QueryWithTimeoutAsync<T>(string query, TimeSpan timeout, string? operationName, Dictionary<string, object?>? variables)
    {
        using var cts = CreateTimeoutCancellationTokenSource(timeout);
        try
        {
            return await QueryAsync<T>(query, operationName, variables, cts.Token);
        }
        catch (GraphQLException ex) when (IsUnknownFieldError(ex.Message, "perekIllustrations"))
        {
            var legacyQuery = WithoutSelection(query, "perekIllustrations");
            if (legacyQuery == query)
            {
                throw;
            }

            Console.WriteLine("GraphQL API does not support perek illustrations; retrying without that selection");
            return await QueryWithTimeoutAsync<T>(legacyQuery, timeout, operationName, variables);
        }
        catch (GraphQLException ex) when (IsUnknownRevisionFieldError(ex.Message))
        {
            var legacyQuery = WithoutRevisionSelections(query);
            if (legacyQuery == query)
            {
                throw;
            }

            Console.WriteLine("GraphQL API does not support revision; retrying without revision selections");
            return await QueryWithTimeoutAsync<T>(legacyQuery, timeout, operationName, variables);
        }
    }

    private static bool IsUnknownRevisionFieldError(string message) =>
        IsUnknownFieldError(message, "revision");

    private static bool IsUnknownFieldError(string message, string fieldName) =>
        message.Contains(fieldName, StringComparison.OrdinalIgnoreCase)
        && message.Contains("Unknown field", StringComparison.OrdinalIgnoreCase);

    private static string WithoutRevisionSelections(string query) =>
        string.Join('\n', query.Split('\n').Where(line => line.Trim() != "revision"));

    /// <summary>Removes one balanced GraphQL selection while preserving the surrounding query.</summary>
    internal static string WithoutSelection(string query, string fieldName)
    {
        var output = new List<string>();
        var lines = query.Split('\n');
        var skipping = false;
        var depth = 0;
        foreach (var line in lines)
        {
            if (!skipping && line.TrimStart().StartsWith(fieldName + " {", StringComparison.Ordinal))
            {
                skipping = true;
            }
            if (!skipping)
            {
                output.Add(line);
                continue;
            }

            depth += line.Count(character => character == '{') - line.Count(character => character == '}');
            if (depth == 0)
            {
                skipping = false;
            }
        }
        return string.Join('\n', output);
    }
}

/// <summary>
/// Exception thrown when GraphQL operations fail.
/// </summary>
public class GraphQLException : Exception
{
    public GraphQLException(string message) : base(message) { }
    public GraphQLException(string message, Exception innerException) : base(message, innerException) { }
}

/// <summary>
/// Source-generated metadata for every GraphQL request and response the app sends or receives.
/// </summary>
[JsonSerializable(typeof(GraphQLRequest))]
[JsonSerializable(typeof(Dictionary<string, object>))]
[JsonSerializable(typeof(string))]
[JsonSerializable(typeof(string[]))]
[JsonSerializable(typeof(int))]
[JsonSerializable(typeof(GraphQLResponse<StarterService.StarterResponse>))]
[JsonSerializable(typeof(GraphQLResponse<StarterService.StarterRevisionResponse>))]
[JsonSerializable(typeof(GraphQLResponse<ArticleService.ArticlesByPerekIdResponse>))]
[JsonSerializable(typeof(GraphQLResponse<ArticleService.ArticleByIdResponse>))]
[JsonSerializable(typeof(GraphQLResponse<ArticleService.ArticlesByAuthorIdResponse>))]
[JsonSerializable(typeof(GraphQLResponse<ArticleService.SearchArticlesResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.EntriesResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.RecentEntriesResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.EntryDetailResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.SearchHitsResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.SynonymTargetsResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.CategoryCountsResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.EntitiesResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.TodayEntitiesResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.CategoryHomepageResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.PersonFamilyResponse>))]
[JsonSerializable(typeof(GraphQLResponse<TanahpediaService.PlaceMarkersResponse>))]
[JsonSerializable(typeof(GraphQLResponse<DedicationService.DedicationsResponse>))]
[JsonSerializable(typeof(GraphQLResponse<MoedService.MoadimResponse>))]
[JsonSerializable(typeof(GraphQLResponse<MoedService.MoedResponse>))]
[JsonSerializable(typeof(Models.DedicationContext))]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class GraphQLJsonContext : JsonSerializerContext;
#pragma warning restore S2333
