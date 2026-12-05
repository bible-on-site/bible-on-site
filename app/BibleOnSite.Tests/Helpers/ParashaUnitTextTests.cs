using BibleOnSite.Helpers;
using BibleOnSite.Models;

namespace BibleOnSite.Tests.Helpers;

public class ParashaUnitTextTests
{
    [Fact]
    public void AliyahLayerTag_PreservesCustomJoinedApplicabilityAndSchemeContext()
    {
        ParashaUnitText.AliyahLayerTag(Layer(custom: null, kind: "standalone"))
            .Should().Be("שבת");
        ParashaUnitText.AliyahLayerTag(Layer(custom: "אשכנז", kind: "joined", applicability: "למעט מנהג תימן הבלדי"))
            .Should().Be("מנהג אשכנז · מטות-מסעי (למעט מנהג תימן הבלדי) · שבת");
        ParashaUnitText.AliyahLayerTag(Layer(custom: "alt-hebcal", kind: "standalone"))
            .Should().Be("חלוקה אחרת · שבת",
                "recorded unattributed splits are labeled without inventing a custom name");
    }

    [Fact]
    public async Task DefaultOverloads_KeepEveryPublishedReadingVisible()
    {
        var unit = Unit();

        ParashaUnitText.PerekSlicesForUnit(unit).Select(slice => slice.PerekId).Distinct()
            .Should().Equal(1, 4, 5);
        var (rows, _) = await ParashaUnitText.BuildRowsAsync(
            unit,
            _ => Task.FromResult(new List<Pasuk>()),
            _ => "sefer perek",
            fontFactor: 1,
            repeatEachPasuk: false);

        rows.Where(row => row.IsSectionHeader).Select(row => row.Text)
            .Should().Equal("תורה", "הפטרה - אשכנזים", "הפטרה - תימנים");
    }

    [Fact]
    public void PerekIdsForUnit_UsesTheVisibleHaftarahCustomScope()
    {
        var unit = Unit();

        ParashaUnitText.PerekIdsForUnit(unit).Should().Equal(1, 4, 5);
        ParashaUnitText.PerekIdsForUnit(unit, "ashkenazi").Should().Equal(new[] { 1, 4 },
            "recitation, articles and perushim scope follow the same visible Haftarah reading as the rows");
        ParashaUnitText.PerekIdsForUnit(unit, "temani").Should().Equal(1, 5);
    }

    private static ParashaUnit Unit() => new()
    {
        Slug = "בראשית",
        SeferName = "בראשית",
        Heading = "בראשית",
        TorahRange = Range(1),
        Haftarot =
        [
            new AuxiliaryReading { Id = "haftara-ashkenazi", Label = "אשכנזים", Ranges = [Range(4)] },
            new AuxiliaryReading { Id = "haftara-temani", Label = "תימנים", Ranges = [Range(5)] },
        ],
    };

    private static ScriptureRange Range(int perekId) => new()
    {
        StartPerekId = perekId,
        StartPasuk = 1,
        EndPerekId = perekId,
        EndPasuk = 1,
    };

    private static AliyahLayer Layer(string? custom, string kind, string? applicability = null) => new()
    {
        ReadingId = "Matot-Masei",
        ReadingKind = kind,
        ReadingLabel = "מטות-מסעי",
        Applicability = applicability,
        SchemeId = "shabbat",
        SchemeLabel = "שבת",
        CustomId = custom,
        CustomLabel = custom is null ? null : custom.StartsWith("alt-", StringComparison.Ordinal) ? "חלוקה אחרת" : custom,
    };
}
