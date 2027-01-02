using System.Text;
using Xunit;

public sealed class StoreListingTests
{
    public static IEnumerable<object[]> LocaleDirectories =>
        Directory.GetDirectories(StoreListingRoot())
            .Select(path => new object[] { Path.GetFileName(path)! })
            .Where(locale => (string)locale[0] != "screenshots");

    // Every locale directory feeds a Google Play listing through
    // SyncGooglePlayListing; the Edits API rejects over-limit text.
    [Theory]
    [MemberData(nameof(LocaleDirectories))]
    public void PlayListingTextStaysInsideStoreLimits(string locale)
    {
        Assert.InRange(ReadLocaleFile(locale, "title.txt").Length, 1, 30);
        Assert.InRange(ReadLocaleFile(locale, "short-description.txt").Length, 1, 80);
        Assert.InRange(ReadLocaleFile(locale, "description.txt").Length, 1, 4000);
    }

    // #2124 ASO: the accepted keyword-first titles keep the numeric 929 brand
    // after the query term and use the ASCII double quote in תנ"ך.
    [Fact]
    public void HebrewTitleMatchesTheAcceptedAsoCopy() =>
        Assert.Equal("תנ\"ך על הפרק - 929", ReadLocaleFile("he", "title.txt"));

    [Fact]
    public void EnglishTitleMatchesTheAcceptedAsoCopy() =>
        Assert.Equal("BibleOnSite - Tanakh Daily 929", ReadLocaleFile("en-US", "title.txt"));

    // #2124: the unquoted spelling is a distinct primary query variant.
    // keep it explicit in the Play-only short description.
    [Fact]
    public void HebrewShortDescriptionCoversTheUnpunctuatedQuerySpelling()
    {
        var shortDescription = ReadLocaleFile("he", "short-description.txt");
        Assert.StartsWith("לימוד תנך ", shortDescription);
        Assert.Contains("תנ\"ך", shortDescription);
        Assert.Contains("929", shortDescription);
    }

    // #2124: readers using Play in English also search in Hebrew.
    [Fact]
    public void EnglishShortDescriptionCoversTheUnpunctuatedQuerySpelling()
    {
        var shortDescription = ReadLocaleFile("en-US", "short-description.txt");
        Assert.Contains("תנך", shortDescription);
        Assert.Contains("Hebrew Bible", shortDescription);
    }

    // #2124: keep transliterated discovery queries in the full description.
    [Fact]
    public void EnglishListingCoversTheTransliteratedQueries()
    {
        var description = ReadLocaleFile("en-US", "description.txt");
        Assert.Contains("Tanakh", description);
        Assert.Contains("Tanach", description);
        Assert.Contains("Hebrew Bible", description);
    }

    // Readers preparing the Torah reading search for the tikkun by name.
    [Fact]
    public void ListingsCoverTheTikkunQueries()
    {
        Assert.Contains("תיקון קוראים", ReadLocaleFile("he", "description.txt"));
        Assert.Contains("תיקון קוראים", ReadLocaleFile("he", "keywords.txt"));
        Assert.Contains("Tikkun Korim", ReadLocaleFile("en-US", "description.txt"));
    }

    // Apple caps keywords at 100 bytes (not chars) and promotional text at 170.
    [Fact]
    public void AppStoreFieldsStayInsideSubmissionLimits()
    {
        Assert.True(Encoding.UTF8.GetByteCount(ReadLocaleFile("he", "keywords.txt")) <= 100);
        Assert.InRange(ReadLocaleFile("he", "promotional-text.txt").Length, 1, 170);
    }

    [Fact]
    public void BothStoresShipAtLeastOneScreenshot()
    {
        Assert.NotEmpty(Directory.GetFiles(Path.Join(StoreListingRoot(), "screenshots", "android"), "*.png"));
        Assert.NotEmpty(Directory.GetFiles(Path.Join(StoreListingRoot(), "screenshots", "ios"), "*.png"));
    }

    static string ReadLocaleFile(string locale, string name) =>
        File.ReadAllText(Path.Join(StoreListingRoot(), locale, name)).Trim();

    static string StoreListingRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var candidate = Path.Join(directory.FullName, "store-listing");
            if (Directory.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new DirectoryNotFoundException("app/store-listing is required for listing validation.");
    }
}
