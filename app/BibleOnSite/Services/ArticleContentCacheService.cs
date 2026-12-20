using System.Text.Json;
using System.Text.Json.Serialization;
using BibleOnSite.Models;
using Microsoft.Maui.Storage;
using SQLite;

namespace BibleOnSite.Services;

/// <summary>
/// Durable article-body cache keyed by the API's article revision. Rows live in
/// the app's private data directory, so a repeated article open can render while
/// offline and a starter refresh can remove rows whose server revision moved.
/// </summary>
internal class ArticleContentCacheService
{
    internal const string DatabaseFileName = "article-content-cache.sqlite";

    private static readonly Lazy<ArticleContentCacheService> _instance = new(() => new ArticleContentCacheService());

    /// <summary>Singleton cache used by the production article service.</summary>
    internal static ArticleContentCacheService Instance => _instance.Value;

    private readonly IFileSystem _fileSystem;
    private readonly SemaphoreSlim _databaseGate = new(1, 1);
    private SQLiteAsyncConnection? _database;

    private ArticleContentCacheService() : this(FileSystem.Current) { }

    internal ArticleContentCacheService(IFileSystem fileSystem)
    {
        _fileSystem = fileSystem;
    }

    private async Task<SQLiteAsyncConnection> GetDatabaseAsync()
    {
        if (_database is not null)
        {
            return _database;
        }

        await _databaseGate.WaitAsync();
        try
        {
            _database ??= await CreateDatabaseAsync();
            return _database;
        }
        finally
        {
            _databaseGate.Release();
        }
    }

    private async Task<SQLiteAsyncConnection> CreateDatabaseAsync()
    {
        var connection = new SQLiteAsyncConnection(Path.Join(_fileSystem.AppDataDirectory, DatabaseFileName));
        await connection.ExecuteAsync("""
            CREATE TABLE IF NOT EXISTS article_content_cache (
                article_id INTEGER PRIMARY KEY NOT NULL,
                revision INTEGER NOT NULL,
                payload TEXT NOT NULL
            )
            """);
        return connection;
    }

    /// <summary>
    /// Returns the cached body only when its stored revision exactly matches the
    /// server revision starter currently knows. A mismatched row is removed here
    /// too, so one bad row cannot be re-read forever when cleanup is delayed.
    /// </summary>
    internal async Task<CachedArticlePayload?> GetAsync(int articleId, int revision)
    {
        var db = await GetDatabaseAsync();
        var row = await db.Table<CachedArticleRow>()
            .Where(r => r.ArticleId == articleId)
            .FirstOrDefaultAsync();
        if (row is null)
        {
            return null;
        }
        if (row.Revision != revision)
        {
            await DeleteAsync(db, articleId);
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize(row.Payload, ArticleCacheJsonContext.Default.CachedArticlePayload);
        }
        catch (JsonException ex)
        {
            Console.Error.WriteLine($"Article cache row {articleId} was unreadable and was removed: {ex.Message}");
            await DeleteAsync(db, articleId);
            return null;
        }
    }

    /// <summary>Stores or replaces one article body under its immutable server revision.</summary>
    internal async Task SaveAsync(int articleId, int revision, CachedArticlePayload payload)
    {
        var db = await GetDatabaseAsync();
        await db.InsertOrReplaceAsync(new CachedArticleRow
        {
            ArticleId = articleId,
            Revision = revision,
            Payload = JsonSerializer.Serialize(payload, ArticleCacheJsonContext.Default.CachedArticlePayload)
        });
    }

    /// <summary>
    /// Removes rows whose article disappeared from starter or whose current
    /// revision is known and differs. Articles with no revision in a legacy
    /// starter payload are kept untouched: they cannot be trusted as a hit, but
    /// absence of the rollout column is not proof that their content is stale.
    /// Returns the number of removed rows.
    /// </summary>
    internal async Task<int> RemoveStaleAsync(IReadOnlyDictionary<int, int?> starterRevisions)
    {
        var db = await GetDatabaseAsync();
        var rows = await db.QueryAsync<CachedArticleHeader>(
            "SELECT article_id AS ArticleId, revision AS Revision FROM article_content_cache");
        var removed = 0;
        foreach (var row in rows)
        {
            if (!starterRevisions.TryGetValue(row.ArticleId, out var starterRevision)
                || (starterRevision.HasValue && starterRevision.Value != row.Revision))
            {
                await DeleteAsync(db, row.ArticleId);
                removed++;
            }
        }
        return removed;
    }

    private static Task DeleteAsync(SQLiteAsyncConnection db, int articleId) =>
        db.ExecuteAsync("DELETE FROM article_content_cache WHERE article_id = ?", articleId);

    [Table("article_content_cache")]
    private sealed class CachedArticleRow
    {
        [PrimaryKey, Column("article_id")]
        public int ArticleId { get; set; }

        [Column("revision")]
        public int Revision { get; set; }

        [Column("payload")]
        public string Payload { get; set; } = string.Empty;
    }

    private sealed class CachedArticleHeader
    {
        public int ArticleId { get; set; }
        public int Revision { get; set; }
    }
}

/// <summary>The full article-reading projection cached beside its revision.</summary>
internal sealed class CachedArticlePayload
{
    public required string Abstract { get; init; }
    public string? ArticleContent { get; init; }
    public int AuthorId { get; init; }
    public int PerekId { get; init; }
    public int? Priority { get; init; }
    public required string Name { get; init; }
    public ReadingMetric? ReadingMetric { get; init; }
    public List<ReadingProgressUnit> ProgressUnits { get; init; } = [];

    public static CachedArticlePayload FromArticle(Article article) => new()
    {
        Abstract = article.Abstract,
        ArticleContent = article.ArticleContent,
        AuthorId = article.AuthorId,
        PerekId = article.PerekId,
        Priority = article.Priority,
        Name = article.Name,
        ReadingMetric = article.ReadingMetric,
        ProgressUnits = article.ProgressUnits.ToList()
    };

    public Article ToArticle(int articleId, int revision) => new()
    {
        Id = articleId,
        Revision = revision,
        Abstract = Abstract,
        ArticleContent = ArticleContent,
        AuthorId = AuthorId,
        PerekId = PerekId,
        Priority = Priority,
        Name = Name,
        ReadingMetric = ReadingMetric,
        ProgressUnits = ProgressUnits.ToList()
    };
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(CachedArticlePayload))]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class ArticleCacheJsonContext : JsonSerializerContext
{
}
#pragma warning restore S2333
