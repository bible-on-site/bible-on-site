using BibleOnSite.Helpers;
using BibleOnSite.Models;

namespace BibleOnSite.Tests.Helpers;

public class MinhagPreferencesTests
{
    [Theory]
    [InlineData("חב\"ד", "חב\"ד")]
    [InlineData("עדות המזרח", "עדות המזרח")]
    [InlineData("אשכנז", "אשכנז")]
    [InlineData("all", "all")]
    [InlineData(null, "all")]
    [InlineData("unexpected", "all")]
    public void NormalizeAliyahCustom_AcceptsPublishedValuesAndFallsBackToAll(string? value, string expected) =>
        MinhagPreferences.NormalizeAliyahCustom(value).Should().Be(expected);

    [Theory]
    [InlineData("sefaradi", "sefaradi")]
    [InlineData("ashkenazi", "ashkenazi")]
    [InlineData("temani", "temani")]
    [InlineData("all", "all")]
    [InlineData(null, "all")]
    [InlineData("unexpected", "all")]
    public void NormalizeHaftaraCustom_AcceptsPublishedValuesAndFallsBackToAll(string? value, string expected) =>
        MinhagPreferences.NormalizeHaftaraCustom(value).Should().Be(expected);

    [Fact]
    public void VisibleHaftarot_MatchesSharedVariantsAndFallsBackToAllPublishedVariants()
    {
        var ashkenazi = Haftara("haftara-ashkenazi", "אשכנזים");
        var shared = Haftara("haftara-sefaradi-temani", "ספרדים ותימנים");
        var temaniOnly = Haftara("haftara-temani", "תימנים");

        MinhagPreferences.VisibleHaftarot([ashkenazi, shared, temaniOnly], "temani")
            .Should().Equal(new[] { shared, temaniOnly }, because: "a shared variant applies to every custom named by its id");
        MinhagPreferences.VisibleHaftarot([ashkenazi, shared, temaniOnly], "ashkenazi")
            .Should().Equal(ashkenazi);
        MinhagPreferences.VisibleHaftarot([ashkenazi], "temani")
            .Should().Equal(new[] { ashkenazi }, because: "when no explicit match exists the documented published reading remains available");
        MinhagPreferences.VisibleHaftarot([ashkenazi, shared], "all")
            .Should().Equal(ashkenazi, shared);
    }

    [Fact]
    public void VisibleAliyahLayers_SelectsExactSubstituteOrDocumentedBaseFallbackPerReadingScheme()
    {
        var shabbatBase = Layer("reading", "shabbat", fallback: ["עדות המזרח", "אשכנז"]);
        var shabbatVariant = Layer("reading", "shabbat", custom: "חב\"ד");
        var weekdayBase = Layer("reading", "weekday", fallback: ["חב\"ד", "עדות המזרח", "אשכנז"]);
        var joinedBase = Layer("joined", "shabbat", fallback: ["חב\"ד", "אשכנז"]);

        MinhagPreferences.VisibleAliyahLayers([shabbatBase, shabbatVariant, weekdayBase, joinedBase], "חב\"ד")
            .Should().Equal(new[] { shabbatVariant, weekdayBase, joinedBase },
                because: "the substitute wins only in its own reading/scheme while documented fallbacks fill the rest");
        MinhagPreferences.VisibleAliyahLayers([shabbatBase, shabbatVariant, weekdayBase], "עדות המזרח")
            .Should().Equal(new[] { shabbatBase, weekdayBase },
                because: "with no exact substitute the base division is the documented fallback");
        MinhagPreferences.VisibleAliyahLayers([shabbatBase, shabbatVariant], "all")
            .Should().Equal(shabbatBase, shabbatVariant);
    }

    [Fact]
    public void VisibleAliyahLayers_LegacyBaseWithoutFallbackMetadata_StaysVisible()
    {
        var legacy = Layer("reading", "shabbat", fallback: null);
        var variant = Layer("reading", "shabbat", custom: "אשכנז");

        MinhagPreferences.VisibleAliyahLayers([legacy, variant], "חב\"ד")
            .Should().Equal(new[] { legacy },
                because: "null fallback metadata means legacy/unclassified data rather than a documented empty substitute set");
    }

    private static AuxiliaryReading Haftara(string id, string label) => new() { Id = id, Label = label };

    private static AliyahLayer Layer(string reading, string scheme, List<string>? fallback = null, string? custom = null) =>
        new()
        {
            ReadingId = reading,
            ReadingKind = reading == "joined" ? "joined" : "standalone",
            ReadingLabel = reading,
            SchemeId = scheme,
            SchemeLabel = scheme == "weekday" ? "חול" : "שבת",
            CustomId = custom,
            CustomLabel = custom,
            FallbackCustomIds = fallback,
        };
}
