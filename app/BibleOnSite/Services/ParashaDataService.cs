using BibleOnSite.Helpers;
using BibleOnSite.Models;
using SQLite;

namespace BibleOnSite.Services;

/// <summary>
/// Loads פרשה על הפרק reading units from the shared contract tables
/// (<c>tanah_reading_unit</c> / <c>tanah_reading_unit_range</c>,
/// division <c>parasha</c>) exported by the tanah-view pipeline.
/// Haftarah variants stay ordered auxiliary readings — see
/// docs/data/reading-units.md.
/// </summary>
public class ParashaDataService
{
    private static readonly Lazy<ParashaDataService> _instance = new(() => new ParashaDataService());

    /// <summary>Singleton instance of the ParashaDataService.</summary>
    public static ParashaDataService Instance => _instance.Value;

    private List<ParashaUnit>? _parashiot;
    private Dictionary<int, int>? _unitIndexById;
    private Dictionary<int, List<ParashaUnit>>? _unitsByPerekId;
    /// <summary>Volatile for the double-checked lock in <see cref="LoadAsync"/>.</summary>
    private volatile bool _isLoaded;
    private bool _isAvailable;
    private readonly SemaphoreSlim _loadLock = new(1, 1);

    private readonly LocalDatabaseService _databaseService;

    private ParashaDataService() : this(LocalDatabaseService.Instance) { }

    public ParashaDataService(LocalDatabaseService databaseService) { _databaseService = databaseService; }

    /// <summary>Whether parasha data has been loaded.</summary>
    public bool IsLoaded => _isLoaded;

    /// <summary>Whether the packaged database actually ships parasha reading units.</summary>
    public bool IsAvailable => _isLoaded && _isAvailable;

    /// <summary>All 54 parasha units ordered by unit id, or null before load.</summary>
    public IReadOnlyList<ParashaUnit>? Parashiot => _parashiot;

    /// <summary>Loaded unit count — drives the "מתוך" position text.</summary>
    public int UnitCount => _parashiot?.Count ?? 0;

    /// <summary>
    /// Loads every parasha unit with its primary Torah range and ordered
    /// Haftarah auxiliary ranges. Publishes one complete list so a
    /// concurrent reader never sees a half-filled catalog.
    /// </summary>
    public async Task LoadAsync()
    {
        if (_isLoaded)
        {
            return;
        }

        await _loadLock.WaitAsync();
        try
        {
            if (_isLoaded)
            {
                return;
            }
            var db = await _databaseService.GetDatabaseAsync();
            await LoadUnitsAsync(db);
            if (_parashiot is { Count: > 0 } loadedUnits)
            {
                await LoadAliyahLayersAsync(db, loadedUnits);
            }
            _isLoaded = true;
        }
        finally { _loadLock.Release(); }
    }

    private async Task LoadUnitsAsync(SQLiteAsyncConnection db)
    {
        List<ReadingUnitRangeRow> rows;
        try
        {
            // Primary ranges carry NULL auxiliary_ordinal; ordering them
            // first keeps each unit's Torah range ahead of its ordered
            // Haftarah variants.
            rows = await db.QueryAsync<ReadingUnitRangeRow>(
                "SELECT u.unit_id AS unit_id, u.slug AS slug, u.sefer_id AS sefer_id, " +
                "u.unit_order AS unit_order, u.heading AS heading, " +
                "s.name AS sefer_name, " +
                "r.range_index AS range_index, r.auxiliary_ordinal AS auxiliary_ordinal, " +
                "r.auxiliary_id AS auxiliary_id, r.auxiliary_label AS auxiliary_label, " +
                "r.start_perek_id AS start_perek_id, r.start_pasuk AS start_pasuk, " +
                "r.start_segment_index AS start_segment_index, " +
                "r.end_perek_id AS end_perek_id, r.end_pasuk AS end_pasuk, " +
                "r.end_segment_index AS end_segment_index " +
                "FROM tanah_reading_unit u " +
                "LEFT JOIN tanah_reading_unit_range r " +
                "  ON r.division_id = u.division_id AND r.unit_id = u.unit_id " +
                "LEFT JOIN tanah_sefer s ON s.id = u.sefer_id " +
                "WHERE u.division_id = 'parasha' " +
                "ORDER BY u.unit_id, " +
                "  CASE WHEN r.auxiliary_ordinal IS NULL THEN -1 ELSE r.auxiliary_ordinal END, " +
                "  r.range_index");
        }
        catch (SQLiteException ex)
        {
            // A packaged database predating the reading-unit tables (or a
            // corrupt install) must not crash the reader — the page shows
            // its unavailable empty state instead.
            Console.Error.WriteLine($"[Parasha] reading-unit tables unavailable: {ex.Message}");
            _parashiot = new List<ParashaUnit>();
            _unitIndexById = new Dictionary<int, int>();
            _unitsByPerekId = new Dictionary<int, List<ParashaUnit>>();
            _isAvailable = false;
            return;
        }

        var units = new List<ParashaUnit>();
        foreach (var row in rows)
        {
            if (units.Count == 0 || units[^1].UnitId != row.UnitId)
            {
                units.Add(new ParashaUnit
                {
                    UnitId = row.UnitId,
                    Slug = row.Slug,
                    SeferId = row.SeferId,
                    SeferName = row.SeferName ?? string.Empty,
                    Order = row.UnitOrder,
                    Heading = row.Heading,
                    TorahRange = new ScriptureRange()
                });
            }

            // A unit without any range row (impossible in the export —
            // every parasha maps scripture) still yields one LEFT JOIN
            // row whose start columns are NULL.
            if (row.StartPerekId == 0 && row.RangeIndex == 0 && row.AuxiliaryId == null)
            {
                continue;
            }

            var unit = units[^1];
            var range = new ScriptureRange
            {
                StartPerekId = row.StartPerekId,
                StartPasuk = row.StartPasuk,
                StartSegmentIndex = row.StartSegmentIndex,
                EndPerekId = row.EndPerekId,
                EndPasuk = row.EndPasuk,
                EndSegmentIndex = row.EndSegmentIndex
            };

            if (row.AuxiliaryOrdinal is not int ordinal)
            {
                unit.TorahRange = range;
                continue;
            }

            var haftarot = unit.Haftarot;
            if (haftarot.Count <= ordinal)
            {
                haftarot.Add(new AuxiliaryReading
                {
                    Id = row.AuxiliaryId ?? string.Empty,
                    Label = row.AuxiliaryLabel ?? string.Empty
                });
            }

            haftarot[ordinal].Ranges.Add(range);
        }

        var unitIndexById = new Dictionary<int, int>(units.Count);
        var unitsByPerekId = new Dictionary<int, List<ParashaUnit>>();
        for (var index = 0; index < units.Count; index++)
        {
            var unit = units[index];
            unitIndexById.TryAdd(unit.UnitId, index);
            // Containment lookups ride the primary Torah range — a pasuk
            // belongs to exactly one parasha there (Haftarah variants only
            // repeat Neviim readings inside their own parasha).
            for (var perekId = unit.TorahRange.StartPerekId; perekId <= unit.TorahRange.EndPerekId; perekId++)
            {
                if (!unitsByPerekId.TryGetValue(perekId, out var bucket))
                {
                    bucket = new List<ParashaUnit>();
                    unitsByPerekId[perekId] = bucket;
                }
                bucket.Add(unit);
            }
        }

        _parashiot = units;
        _unitIndexById = unitIndexById;
        _unitsByPerekId = unitsByPerekId;
        _isAvailable = units.Count > 0;
    }

    private static async Task LoadAliyahLayersAsync(SQLiteAsyncConnection db, List<ParashaUnit> units)
    {
        List<AliyahBaseRow> baseRows;
        List<AliyahAlternativeRow> alternativeRows;
        try
        {
            // reading rowid preserves the shared catalogue's reading order and
            // scheme_order the published שבת/חול order; grouping below keeps
            // that deterministic standalone-then-joined layer order.
            baseRows = await db.QueryAsync<AliyahBaseRow>(
                "SELECT ru.unit_id AS unit_id, ru.unit_position AS unit_position, u.heading AS constituent_heading, " +
                "r.id AS reading_id, r.kind AS reading_kind, r.applicability AS applicability, " +
                "a.scheme_id AS scheme_id, s.label AS scheme_label, a.ordinal AS ordinal, " +
                "a.role AS role, a.label AS label, a.start_perek_id AS start_perek_id, a.start_pasuk AS start_pasuk " +
                "FROM tanah_parasha_reading_unit ru " +
                "JOIN tanah_parasha_reading r ON r.id = ru.reading_id " +
                "JOIN tanah_reading_unit u ON u.division_id = ru.division_id AND u.unit_id = ru.unit_id " +
                "JOIN tanah_parasha_aliyah a ON a.reading_id = r.id " +
                "JOIN tanah_parasha_aliyah_scheme s ON s.id = a.scheme_id " +
                "ORDER BY ru.unit_id, r.rowid, s.scheme_order, a.ordinal");
            alternativeRows = await db.QueryAsync<AliyahAlternativeRow>(
                "SELECT reading_id, scheme_id, ordinal, start_perek_id, start_pasuk, custom, source " +
                "FROM tanah_parasha_aliyah_alternative ORDER BY reading_id, scheme_id, ordinal, alternative");
        }
        catch (SQLiteException)
        {
            return; // Older content packs predate the boundary tables; readings still render without markers.
        }

        var readingLabels = baseRows.GroupBy(row => row.ReadingId).ToDictionary(
            group => group.Key,
            group =>
            {
                var constituents = group
                    .Select(row => (row.UnitPosition, row.ConstituentHeading))
                    .Distinct()
                    .OrderBy(row => row.UnitPosition)
                    .Select(row => row.ConstituentHeading)
                    .ToList();
                return group.First().ReadingKind == "joined"
                    ? string.Join("-", constituents)
                    : $"פרשת {constituents.FirstOrDefault() ?? string.Empty}";
            });
        var applicabilityByReading = baseRows.GroupBy(row => row.ReadingId)
            .ToDictionary(group => group.Key, group => group.First().Applicability);
        var alternativesByScheme = alternativeRows
            .GroupBy(row => (row.ReadingId, row.SchemeId))
            .ToDictionary(group => group.Key, group => group.ToList());

        foreach (var schemeGroup in baseRows.GroupBy(row => (row.UnitId, row.ReadingId, row.ReadingKind, row.SchemeId, row.SchemeLabel)))
        {
            var unit = units.FirstOrDefault(candidate => candidate.UnitId == schemeGroup.Key.UnitId);
            if (unit is null) { continue; }
            var baseBoundaries = schemeGroup.Select(row => new AliyahBoundary
            {
                Ordinal = row.Ordinal,
                Role = row.Role,
                Label = row.Label,
                StartPerekId = row.StartPerekId,
                StartPasuk = row.StartPasuk
            }).ToList();

            var alternativesByKey = new Dictionary<string, (string? Custom, List<AliyahAlternativeRow> Rows)>();
            var alternativeKeys = new List<string>();
            if (alternativesByScheme.TryGetValue((schemeGroup.Key.ReadingId, schemeGroup.Key.SchemeId), out var schemeAlternatives))
            {
                foreach (var row in schemeAlternatives)
                {
                    var key = row.Custom ?? $"alt-{row.Source ?? "recorded"}";
                    if (!alternativesByKey.TryGetValue(key, out var group))
                    {
                        group = (row.Custom, []);
                        alternativesByKey[key] = group;
                        alternativeKeys.Add(key);
                    }
                    group.Rows.Add(row);
                }
            }

            var variantCustoms = new HashSet<string>();
            var variants = new List<AliyahLayer>();
            foreach (var key in alternativeKeys)
            {
                var group = alternativesByKey[key];
                var replacementByOrdinal = new Dictionary<int, AliyahAlternativeRow>();
                foreach (var row in group.Rows)
                {
                    replacementByOrdinal.TryAdd(row.Ordinal, row);
                }
                var boundaries = baseBoundaries.Select(boundary =>
                    replacementByOrdinal.TryGetValue(boundary.Ordinal, out var replacement)
                        ? new AliyahBoundary
                        {
                            Ordinal = boundary.Ordinal,
                            Role = boundary.Role,
                            Label = boundary.Label,
                            StartPerekId = replacement.StartPerekId,
                            StartPasuk = replacement.StartPasuk
                        }
                        : boundary).ToList();
                var movesMarker = boundaries.Where((boundary, index) =>
                    baseBoundaries[index].StartPerekId != boundary.StartPerekId ||
                    baseBoundaries[index].StartPasuk != boundary.StartPasuk).Any();
                if (!movesMarker)
                {
                    continue;
                }
                if (group.Custom is not null) { variantCustoms.Add(group.Custom); }
                variants.Add(new AliyahLayer
                {
                    ReadingId = schemeGroup.Key.ReadingId,
                    ReadingKind = schemeGroup.Key.ReadingKind,
                    ReadingLabel = readingLabels[schemeGroup.Key.ReadingId],
                    Applicability = applicabilityByReading[schemeGroup.Key.ReadingId],
                    SchemeId = schemeGroup.Key.SchemeId,
                    SchemeLabel = schemeGroup.Key.SchemeLabel,
                    CustomId = key,
                    CustomLabel = group.Custom ?? "חלוקה אחרת",
                    Boundaries = boundaries
                });
            }

            unit.AliyahLayers.Add(new AliyahLayer
            {
                ReadingId = schemeGroup.Key.ReadingId,
                ReadingKind = schemeGroup.Key.ReadingKind,
                ReadingLabel = readingLabels[schemeGroup.Key.ReadingId],
                Applicability = applicabilityByReading[schemeGroup.Key.ReadingId],
                SchemeId = schemeGroup.Key.SchemeId,
                SchemeLabel = schemeGroup.Key.SchemeLabel,
                FallbackCustomIds = MinhagPreferences.AliyahCustoms.Skip(1)
                    .Where(custom => !variantCustoms.Contains(custom)).ToList(),
                Boundaries = baseBoundaries
            });
            unit.AliyahLayers.AddRange(variants);
        }
    }

    /// <summary>Gets a parasha unit by its stable unit id, or null.</summary>
    public ParashaUnit? GetParasha(int unitId) =>
        _parashiot?.FirstOrDefault(unit => unit.UnitId == unitId);

    /// <summary>The unit's position in canonical order (-1 when missing).</summary>
    public int GetUnitIndex(int unitId) =>
        _unitIndexById != null && _unitIndexById.TryGetValue(unitId, out var index) ? index : -1;

    /// <summary>Adjacent units by canonical order, for prev/next navigation.</summary>
    public (ParashaUnit? Prev, ParashaUnit? Next) GetAdjacentUnits(int unitId)
    {
        var index = GetUnitIndex(unitId);
        if (_parashiot == null || index < 0)
        {
            return (null, null);
        }
        var prev = index > 0 ? _parashiot[index - 1] : null;
        var next = index < _parashiot.Count - 1 ? _parashiot[index + 1] : null;
        return (prev, next);
    }

    /// <summary>
    /// The parasha whose Torah range contains the given canonical pasuk —
    /// resolves perek-level deep links and the reader's resume point to the
    /// selected reading instance.
    /// </summary>
    public ParashaUnit? GetParashaContainingPasuk(int perekId, int pasuk)
    {
        if (_unitsByPerekId == null
            || !_unitsByPerekId.TryGetValue(perekId, out var candidates))
        {
            return null;
        }
        return candidates.FirstOrDefault(unit =>
            RangeContainsPasuk(unit.TorahRange, perekId, pasuk));
    }

    /// <summary>Whole-pasuk containment inside an inclusive range.</summary>
    internal static bool RangeContainsPasuk(ScriptureRange range, int perekId, int pasuk)
    {
        var afterStart = perekId > range.StartPerekId
            || (perekId == range.StartPerekId && pasuk >= range.StartPasuk);
        var beforeEnd = perekId < range.EndPerekId
            || (perekId == range.EndPerekId && pasuk <= range.EndPasuk);
        return afterStart && beforeEnd;
    }

    /// <summary>
    /// The pasuk bounds a range contributes inside one perek, or null
    /// when the range does not cover the perek. Whole-pasuk clipping is
    /// the contract granularity for parasha/haftarah data; boundary
    /// pesukim are included whole.
    /// </summary>
    public static (int Start, int End)? PasukBoundsForPerek(ScriptureRange range, int perekId)
    {
        if (perekId < range.StartPerekId || perekId > range.EndPerekId)
        {
            return null;
        }
        var start = perekId == range.StartPerekId ? range.StartPasuk : 1;
        var end = perekId == range.EndPerekId ? range.EndPasuk : int.MaxValue;
        return (start, end);
    }

    /// <summary>Filters a perek's pesukim to the range's bounds.</summary>
    public static List<Pasuk> ClipPasukim(IEnumerable<Pasuk> pasukim, ScriptureRange range, int perekId)
    {
        var bounds = PasukBoundsForPerek(range, perekId);
        if (bounds is null)
        {
            return [];
        }
        var (start, end) = bounds.Value;
        return pasukim.Where(pasuk => pasuk.PasukNum >= start && pasuk.PasukNum <= end).ToList();
    }

    /// <summary>Distinct canonical perek ids a reading's ranges cover, in range order.</summary>
    public static List<int> PerekIdsForRange(ScriptureRange range) =>
        Enumerable.Range(range.StartPerekId, range.EndPerekId - range.StartPerekId + 1).ToList();

    private class AliyahBaseRow
    {
        [Column("unit_id")] public int UnitId { get; set; }
        [Column("unit_position")] public int UnitPosition { get; set; }
        [Column("constituent_heading")] public string ConstituentHeading { get; set; } = string.Empty;
        [Column("reading_id")] public string ReadingId { get; set; } = string.Empty;
        [Column("reading_kind")] public string ReadingKind { get; set; } = string.Empty;
        [Column("applicability")] public string? Applicability { get; set; }
        [Column("scheme_id")] public string SchemeId { get; set; } = string.Empty;
        [Column("scheme_label")] public string SchemeLabel { get; set; } = string.Empty;
        [Column("ordinal")] public int Ordinal { get; set; }
        [Column("role")] public string Role { get; set; } = string.Empty;
        [Column("label")] public string Label { get; set; } = string.Empty;
        [Column("start_perek_id")] public int StartPerekId { get; set; }
        [Column("start_pasuk")] public int StartPasuk { get; set; }
    }

    private class AliyahAlternativeRow
    {
        [Column("reading_id")] public string ReadingId { get; set; } = string.Empty;
        [Column("scheme_id")] public string SchemeId { get; set; } = string.Empty;
        [Column("ordinal")] public int Ordinal { get; set; }
        [Column("start_perek_id")] public int StartPerekId { get; set; }
        [Column("start_pasuk")] public int StartPasuk { get; set; }
        [Column("custom")] public string? Custom { get; set; }
        [Column("source")] public string? Source { get; set; }
    }

    private class ReadingUnitRangeRow
    {
        [Column("unit_id")]
        public int UnitId { get; set; }

        [Column("slug")]
        public string Slug { get; set; } = string.Empty;

        [Column("sefer_id")]
        public int SeferId { get; set; }

        [Column("unit_order")]
        public int UnitOrder { get; set; }

        [Column("heading")]
        public string Heading { get; set; } = string.Empty;

        [Column("sefer_name")]
        public string? SeferName { get; set; }

        [Column("range_index")]
        public int RangeIndex { get; set; }

        [Column("auxiliary_ordinal")]
        public int? AuxiliaryOrdinal { get; set; }

        [Column("auxiliary_id")]
        public string? AuxiliaryId { get; set; }

        [Column("auxiliary_label")]
        public string? AuxiliaryLabel { get; set; }

        [Column("start_perek_id")]
        public int StartPerekId { get; set; }

        [Column("start_pasuk")]
        public int StartPasuk { get; set; }

        [Column("start_segment_index")]
        public int? StartSegmentIndex { get; set; }

        [Column("end_perek_id")]
        public int EndPerekId { get; set; }

        [Column("end_pasuk")]
        public int EndPasuk { get; set; }

        [Column("end_segment_index")]
        public int? EndSegmentIndex { get; set; }
    }
}
