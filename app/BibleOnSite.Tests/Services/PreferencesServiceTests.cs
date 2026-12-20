using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using FluentAssertions;
using Xunit;

namespace BibleOnSite.Tests.Services;

[Collection(PreferencesServiceCollection.Name)]
public class PreferencesServiceTests : IDisposable
{
    private readonly InMemoryPreferencesStorage _storage;
    private readonly PreferencesService _service;

    public PreferencesServiceTests()
    {
        _storage = new InMemoryPreferencesStorage();
        _service = PreferencesService.CreateForTesting(_storage);
    }

    public void Dispose()
    {
        PreferencesService.ResetForTesting();
        // Load() publishes ambient masking options; restore disabled so no
        // state leaks into the ambient-sensitive suites in this collection.
        BibleOnSite.Helpers.DivineNameMasking.Apply(BibleOnSite.Helpers.DivineNameMaskingOptions.Disabled);
    }

    [Fact]
    public void NarrationDefaultsAndIndependentChoicesSurviveRestart()
    {
        _service.Load();
        _service.RecitationSpeed.Should().Be(1);
        _service.RecitationVolume.Should().Be(1);
        _service.LessonsVolume.Should().Be(1);
        _service.EffectsVolume.Should().Be(1);
        _service.RecitationVersePauseMs.Should().Be(-1);
        _service.RecitationAutoScroll.Should().BeTrue("legacy installs without the key keep playback-follow on");
        _service.RecitationSpeed = 1.5;
        _service.RecitationVolume = 0.4;
        _service.LessonsVolume = 0.3;
        _service.EffectsVolume = 0.6;
        _service.RecitationVersePauseMs = 1500;
        _service.RecitationAutoScroll = false;
        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.RecitationSpeed.Should().Be(1.5);
        restored.RecitationVolume.Should().Be(0.4);
        restored.LessonsVolume.Should().Be(0.3);
        restored.EffectsVolume.Should().Be(0.6);
        restored.RecitationVersePauseMs.Should().Be(1500);
        restored.RecitationAutoScroll.Should().BeFalse();
        restored.FontFactor.Should().Be(1);
        restored.RecitationVersePauseMs = -1;
        _service.Load();
        _service.RecitationVersePauseMs.Should().Be(-1);
    }

    [Fact]
    public void MinhagPreferences_DefaultToAllNormalizeAndPersistIndependentlyAcrossRestart()
    {
        _service.Load();
        _service.AliyahCustom.Should().Be("all");
        _service.HaftaraCustom.Should().Be("all");

        _service.AliyahCustom = "חב\"ד";
        _service.HaftaraCustom = "temani";
        _service.AliyahCustom.Should().Be("חב\"ד");
        _service.HaftaraCustom.Should().Be("temani");
        _storage.Get("aliyahCustom", "missing").Should().Be("חב\"ד");
        _storage.Get("haftaraCustom", "missing").Should().Be("temani");

        _service.AliyahCustom = "not-a-custom";
        _service.HaftaraCustom = "also-invalid";
        _service.AliyahCustom.Should().Be("all");
        _service.HaftaraCustom.Should().Be("all");

        _service.AliyahCustom = "עדות המזרח";
        _service.HaftaraCustom = "ashkenazi";
        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.AliyahCustom.Should().Be("עדות המזרח");
        restored.HaftaraCustom.Should().Be("ashkenazi",
            "the two minhag choices use independent keys and survive restart separately");
    }

    [Fact]
    public void MinhagPreferences_Load_NormalizesLegacyInvalidValues()
    {
        _storage.Set("aliyahCustom", "legacy-invalid");
        _storage.Set("haftaraCustom", 42);

        _service.Load();

        _service.AliyahCustom.Should().Be("all");
        _service.HaftaraCustom.Should().Be("all");
    }

    [Fact]
    public void NarrationRejectsNonfiniteValuesAndClampsPersistedOrChangedValues()
    {
        _storage.Set("recitationSpeed", double.NaN);
        _storage.Set("recitationVolume", 3.0);
        _storage.Set("recitationVersePauseMs", 99999.0);
        _service.Load();
        _service.RecitationSpeed.Should().Be(1);
        _service.RecitationVolume.Should().Be(1);
        _service.RecitationVersePauseMs.Should().Be(5000);
        _service.RecitationSpeed = 0;
        _service.RecitationVolume = double.PositiveInfinity;
        _service.RecitationVersePauseMs = double.NaN;
        _service.RecitationSpeed.Should().Be(0.5);
        _service.RecitationVolume.Should().Be(1);
        _service.RecitationVersePauseMs.Should().Be(-1);
    }

    [Fact]
    public void AudioChannels_PersistIndependently_AndClampSeparately()
    {
        _service.Load();
        _service.LessonsVolume = 0.25;
        _service.EffectsVolume = 0;
        _service.RecitationVolume = 0.75;
        _service.LessonsVolume = double.NaN;
        _service.EffectsVolume = 3;

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.RecitationVolume.Should().Be(0.75);
        restored.LessonsVolume.Should().Be(1, "a NaN write falls back to the channel default");
        restored.EffectsVolume.Should().Be(1, "out-of-range writes clamp into the channel's 0..1 range");
    }

    [Fact]
    public void FontFactor_WhenSet_PersistsToStorage()
    {
        // Arrange
        var expectedFactor = 1.5;

        // Act
        _service.FontFactor = expectedFactor;

        // Assert
        _storage.Get("fontFactor", 0.0).Should().Be(expectedFactor);
    }

    [Fact]
    public void FontFactor_WhenChanged_RaisesPreferencesChangedEvent()
    {
        // Arrange
        var eventRaised = false;
        _service.PreferencesChanged += (_, _) => eventRaised = true;

        // Act
        _service.FontFactor = 2.0;

        // Assert
        eventRaised.Should().BeTrue();
    }

    [Fact]
    public void FontFactor_WhenSameValue_DoesNotRaiseEvent()
    {
        // Arrange
        _service.FontFactor = 1.0; // Default
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        // Act
        _service.FontFactor = 1.0;

        // Assert
        eventCount.Should().Be(0);
    }

    [Fact]
    public void FontFactor_TwoHundredPercent_PersistsAndReloads()
    {
        // #2405: the גודל גופן slider tops out at 200% — the stored factor must
        // round-trip through preferences without clamping.
        _service.FontFactor = 2.0;
        _storage.Get("fontFactor", 0.0).Should().Be(2.0);

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();

        restored.FontFactor.Should().Be(2.0);
    }

    [Fact]
    public void ReadingLetterSpacing_DefaultsToSharedValueWithoutWritingAnOverride()
    {
        _service.ReadingLetterSpacing.Should().Be(TextSpacing.DefaultReading);
        _service.Load();

        _service.ReadingLetterSpacing.Should().Be(TextSpacing.DefaultReading);
        _storage.ContainsKey(PreferencesService.ReadingLetterSpacingKey).Should().BeFalse();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1.25)]
    [InlineData(2)]
    public void ReadingLetterSpacing_PersistsIndependentlyOfFontSize(double spacing)
    {
        _service.ReadingLetterSpacing = spacing;
        _service.FontFactor = 1.5;
        _service.PasukFontPercent = 125;

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();

        restored.ReadingLetterSpacing.Should().Be(spacing);
        restored.PasukFontFactor.Should().Be(1.875);
    }

    [Theory]
    [InlineData(-1, 0)]
    [InlineData(10, 2)]
    [InlineData(double.NaN, TextSpacing.DefaultReading)]
    [InlineData(double.NegativeInfinity, TextSpacing.DefaultReading)]
    [InlineData(double.PositiveInfinity, TextSpacing.DefaultReading)]
    public void ReadingLetterSpacing_NormalizesStorageAndEdits(double invalid, double expected)
    {
        _storage.Set(PreferencesService.ReadingLetterSpacingKey, invalid);
        _service.Load();
        _service.ReadingLetterSpacing.Should().Be(expected);

        _service.ReadingLetterSpacing = 1.75;
        _service.ReadingLetterSpacing = invalid;
        _service.ReadingLetterSpacing.Should().Be(expected);
        _storage.Get(PreferencesService.ReadingLetterSpacingKey, -1d).Should().Be(expected);
    }

    [Fact]
    public void ReadingLetterSpacing_ClampedWritesDoNotRenotifyAndLoadPublishesStoredValue()
    {
        _service.Load();
        var values = new List<double>();
        _service.PreferencesChanged += (_, _) => values.Add(_service.ReadingLetterSpacing);

        _service.ReadingLetterSpacing = 2;
        _service.ReadingLetterSpacing = 3;
        values.Should().Equal(2d);

        _storage.Set(PreferencesService.ReadingLetterSpacingKey, 0d);
        _service.Load();

        values.Should().Equal(2d, 0d);
    }

    #region Font category percentages (#2461)

    [Fact]
    public void FontCategoryPercents_DefaultTo100_AndFollowMaster()
    {
        _service.Load();

        _service.PasukFontPercent.Should().Be(100);
        _service.PerushFontPercent.Should().Be(100);
        _service.ArticleFontPercent.Should().Be(100);
        _service.PasukFontFactor.Should().Be(_service.FontFactor);
        _service.PerushFontFactor.Should().Be(_service.FontFactor);
        _service.ArticleFontFactor.Should().Be(_service.FontFactor);
    }

    [Fact]
    public void FontCategoryPercents_ApplyMasterTimesPercentOver100()
    {
        _service.FontFactor = 1.25;
        _service.PasukFontPercent = 100;
        _service.PerushFontPercent = 90;
        _service.ArticleFontPercent = 120;

        _service.PasukFontFactor.Should().BeApproximately(1.25, 1e-9);
        _service.PerushFontFactor.Should().BeApproximately(1.125, 1e-9);
        _service.ArticleFontFactor.Should().BeApproximately(1.5, 1e-9);
    }

    [Fact]
    public void FontCategoryPercents_ChangingMasterPreservesRatios()
    {
        _service.PerushFontPercent = 90;
        _service.FontFactor = 1.25;
        var before = _service.PerushFontFactor;

        _service.FontFactor = 1.5;

        _service.PerushFontFactor.Should().BeApproximately(before * 1.5 / 1.25, 1e-9);
        _service.PerushFontPercent.Should().Be(90);
    }

    [Fact]
    public void FontCategoryPercents_AreIndependent()
    {
        _service.PasukFontPercent = 80;

        _service.PerushFontPercent.Should().Be(100);
        _service.ArticleFontPercent.Should().Be(100);
    }

    [Fact]
    public void FontCategoryPercents_ClampInto50To200Range()
    {
        _service.PasukFontPercent = 10;
        _service.PerushFontPercent = 500;
        _service.ArticleFontPercent = double.NaN;

        _service.PasukFontPercent.Should().Be(50);
        _service.PerushFontPercent.Should().Be(200);
        _service.ArticleFontPercent.Should().Be(100);
    }

    [Fact]
    public void FontCategoryPercents_PersistAndReload()
    {
        _service.PasukFontPercent = 110;
        _service.PerushFontPercent = 90;
        _service.ArticleFontPercent = 130;

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();

        restored.PasukFontPercent.Should().Be(110);
        restored.PerushFontPercent.Should().Be(90);
        restored.ArticleFontPercent.Should().Be(130);
    }

    [Fact]
    public void FontCategoryPercent_WhenChanged_RaisesPreferencesChangedEvent()
    {
        _service.Load();
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        _service.PerushFontPercent = 90;
        _service.PerushFontPercent = 90;

        eventCount.Should().Be(1);
    }

    #endregion

    [Fact]
    public void LastLearntPerek_WhenSet_PersistsToStorage()
    {
        // Arrange & Act
        _service.LastLearntPerek = 42;

        // Assert
        _storage.Get("lastLearntPerek", -1).Should().Be(42);
    }

    [Fact]
    public void LastLearntPerek_WhenSetToNull_RemovesFromStorage()
    {
        // Arrange
        _service.LastLearntPerek = 42;

        // Act
        _service.LastLearntPerek = null;

        // Assert
        _storage.Get("lastLearntPerek", -1).Should().Be(-1);
    }

    [Fact]
    public void PerekToLoad_WhenSet_PersistsToStorage()
    {
        // Act — use LastLearnt since the default is already Todays (setter skips equal values)
        _service.PerekToLoad = PerekToLoad.LastLearnt;

        // Assert
        _storage.Get("perekToLoad", -1).Should().Be((int)PerekToLoad.LastLearnt);
    }

    [Fact]
    public void AddBookmark_AddsPerekToBookmarkedSet()
    {
        // Act
        _service.AddBookmark(5);

        // Assert
        _service.IsBookmarked(5).Should().BeTrue();
        _service.BookmarkedPerakim.Should().Contain(5);
    }

    [Fact]
    public void Bookmarks_WithJsonReflectionDisabled_PersistAcrossServiceReloads()
    {
        System.Text.Json.JsonSerializer.IsReflectionEnabledByDefault.Should().BeFalse();
        _storage.Set("bookmarkedPerakim", "[1,2,3]");
        _service.Load();
        _service.BookmarkedPerakim.Should().BeEquivalentTo([1, 2, 3]);

        _service.AddBookmark(4);
        _service.RemoveBookmark(2);
        var reloaded = PreferencesService.CreateForTesting(_storage);
        reloaded.Load();

        reloaded.BookmarkedPerakim.Should().BeEquivalentTo([1, 3, 4]);
    }

    [Fact]
    public void Bookmarks_WithCorruptStoredJson_ResetToEmpty_AndNextWriteRecovers()
    {
        _storage.Set("bookmarkedPerakim", "{{{not-json");

        var load = () => _service.Load();
        load.Should().NotThrow("a corrupt stored value must not break startup");
        _service.BookmarkedPerakim.Should().BeEmpty();

        // Recovery: the next write persists a clean set over the corrupt value
        // and a reloaded service reads it back intact.
        _service.AddBookmark(5);
        var reloaded = PreferencesService.CreateForTesting(_storage);
        reloaded.Load();
        reloaded.BookmarkedPerakim.Should().Equal(5);
    }

    [Fact]
    public void AddBookmark_WhenAlreadyBookmarked_DoesNotRaiseEvent()
    {
        // Arrange
        _service.AddBookmark(5);
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        // Act
        _service.AddBookmark(5);

        // Assert
        eventCount.Should().Be(0);
    }

    [Fact]
    public void RemoveBookmark_RemovesPerekFromBookmarkedSet()
    {
        // Arrange
        _service.AddBookmark(5);

        // Act
        _service.RemoveBookmark(5);

        // Assert
        _service.IsBookmarked(5).Should().BeFalse();
    }

    [Fact]
    public void ToggleBookmark_AddsWhenNotPresent()
    {
        // Act
        _service.ToggleBookmark(7);

        // Assert
        _service.IsBookmarked(7).Should().BeTrue();
    }

    [Fact]
    public void ToggleBookmark_RemovesWhenPresent()
    {
        // Arrange
        _service.AddBookmark(7);

        // Act
        _service.ToggleBookmark(7);

        // Assert
        _service.IsBookmarked(7).Should().BeFalse();
    }

    [Fact]
    public void Load_RestoresFontFactorFromStorage()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("fontFactor", 1.75);
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.FontFactor.Should().Be(1.75);
    }

    [Fact]
    public void Load_RestoresLastLearntPerekFromStorage()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("lastLearntPerek", 100);
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.LastLearntPerek.Should().Be(100);
    }

    [Fact]
    public void Load_WhenLastLearntPerekIsNegative_SetsToNull()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("lastLearntPerek", -1);
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.LastLearntPerek.Should().BeNull();
    }

    [Fact]
    public void Load_RestoresPerekToLoadFromStorage()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("perekToLoad", (int)PerekToLoad.Todays);
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.PerekToLoad.Should().Be(PerekToLoad.Todays);
    }

    [Fact]
    public void Load_RestoresBookmarksFromStorage()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("bookmarkedPerakim", "[1,2,3]");
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.BookmarkedPerakim.Should().BeEquivalentTo(new[] { 1, 2, 3 });
    }

    [Fact]
    public void Load_WhenBookmarksJsonIsInvalid_SetsEmptySet()
    {
        // Arrange
        var storage = new InMemoryPreferencesStorage();
        storage.Set("bookmarkedPerakim", "invalid json");
        var service = PreferencesService.CreateForTesting(storage);

        // Act
        service.Load();

        // Assert
        service.BookmarkedPerakim.Should().BeEmpty();
    }

    [Fact]
    public void Instance_WhenNotInitialized_ThrowsInvalidOperationException()
    {
        // Arrange
        PreferencesService.ResetForTesting();

        // Act & Assert
        var act = () => PreferencesService.Instance;
        act.Should().Throw<InvalidOperationException>()
            .WithMessage("*not initialized*");
    }

    [Fact]
    public void Initialize_SetsUpSingletonInstance()
    {
        // Arrange
        PreferencesService.ResetForTesting();
        var storage = new InMemoryPreferencesStorage();

        // Act
        PreferencesService.Initialize(storage);

        // Assert
        PreferencesService.Instance.Should().NotBeNull();
    }

    [Fact]
    public void InAppBackButton_DefaultsToPlatformDefault_AndSurvivesRestart()
    {
        // #2467: the Android override is a persisted tri-state; an unset key
        // and a stale value both resolve to PlatformDefault.
        _service.Load();
        _service.InAppBackButton.Should().Be(InAppBackButtonPreference.PlatformDefault);

        _service.InAppBackButton = InAppBackButtonPreference.Hide;
        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.InAppBackButton.Should().Be(InAppBackButtonPreference.Hide);
    }

    [Fact]
    public void InAppBackButton_StaleStoredValue_FallsBackToPlatformDefault()
    {
        _storage.Set("inAppBackButton", 99);
        _service.Load();
        _service.InAppBackButton.Should().Be(InAppBackButtonPreference.PlatformDefault);
    }

    [Fact]
    public void InAppBackButton_InvalidSetValue_FallsBackToPlatformDefault()
    {
        _service.Load();

        _service.InAppBackButton = (InAppBackButtonPreference)99;

        _service.InAppBackButton.Should().Be(InAppBackButtonPreference.PlatformDefault);
        _storage.Get("inAppBackButton", -1).Should().Be(-1);
    }

    [Fact]
    public void InAppBackButton_UndefinedWrite_Normalizes_AndSameValueIsNoOp()
    {
        _service.Load();
        _service.InAppBackButton = (InAppBackButtonPreference)99;

        _service.InAppBackButton.Should().Be(InAppBackButtonPreference.PlatformDefault,
            "an out-of-range write normalizes to PlatformDefault");

        _service.InAppBackButton = InAppBackButtonPreference.Show;
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;
        _service.InAppBackButton = InAppBackButtonPreference.Show;

        eventCount.Should().Be(0, "writing the current value is a no-op");
    }

    [Fact]
    public void AlwaysOnTop_DefaultsOff_AndExplicitOptInSurvivesRestart()
    {
        // #2766: normal window stacking is the default for clean installs
        // and upgrades that never stored the key.
        _service.Load();
        _service.AlwaysOnTop.Should().BeFalse();

        _service.AlwaysOnTop = true;
        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.AlwaysOnTop.Should().BeTrue("an explicit opt-in is preserved across relaunch");
    }

    [Fact]
    public void AlwaysOnTop_ExplicitOffChoice_IsPersistedAndHonored()
    {
        // A stored false is an explicit prior choice — it must resolve to
        // ordinary stacking, never be re-inferred as opt-in.
        _storage.Set("alwaysOnTop", false);
        _service.Load();
        _service.AlwaysOnTop.Should().BeFalse();

        _service.AlwaysOnTop = true;
        _service.AlwaysOnTop = false;
        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.AlwaysOnTop.Should().BeFalse("turning the preference off persists the off choice");
    }

    [Fact]
    public void AlwaysOnTop_ChangeFiresPreferencesChanged_SameValueIsNoOp()
    {
        _service.Load();
        _service.AlwaysOnTop = true;
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        _service.AlwaysOnTop = true;
        eventCount.Should().Be(0, "writing the current value is a no-op");

        _service.AlwaysOnTop = false;
        eventCount.Should().Be(1, "a real change notifies so the window applies it immediately");
        _storage.Get("alwaysOnTop", true).Should().BeFalse();
    }

    #region Bookmark names (#3884)

    private Dictionary<int, string>? StoredBookmarkNames() =>
        System.Text.Json.JsonSerializer.Deserialize(
            _storage.Get("bookmarkedPerekNames", "{}"),
            BibleOnSite.Models.AppJsonContext.Default.IntStringDictionary);

    [Fact]
    public void BookmarkName_SetPersistsAndReloads_AlongsideLegacyIds()
    {
        _service.Load();
        _service.AddBookmark(1);
        _service.SetBookmarkName(1, "  ההתחלה  ");

        _service.GetBookmarkName(1).Should().Be("ההתחלה");
        _storage.Get("bookmarkedPerakim", string.Empty).Should().Be("[1]",
            "the synced bookmark key stays in the legacy ID-array format");
        StoredBookmarkNames().Should().Equal(new Dictionary<int, string> { [1] = "ההתחלה" });

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.IsBookmarked(1).Should().BeTrue();
        restored.GetBookmarkName(1).Should().Be("ההתחלה");
    }

    [Fact]
    public void BookmarkName_ClearingNameKeepsBookmark_AndReturnsToSourceOnlyState()
    {
        _service.Load();
        _service.AddBookmark(2);
        _service.SetBookmarkName(2, "שם");
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        _service.SetBookmarkName(2, "   ");

        _service.IsBookmarked(2).Should().BeTrue();
        _service.GetBookmarkName(2).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
        _storage.Get("bookmarkedPerekNames", string.Empty).Should().Be("{}");
        eventCount.Should().Be(1);
    }

    [Fact]
    public void BookmarkName_WithoutBookmark_IsIgnored()
    {
        _service.Load();

        _service.SetBookmarkName(4, "שם");

        _service.GetBookmarkName(4).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
        _storage.Get("bookmarkedPerekNames", "missing").Should().Be("missing",
            "a no-op never creates auxiliary metadata for an absent bookmark");
    }

    [Fact]
    public void BookmarkRemoval_RemovesItsCustomName()
    {
        _service.Load();
        _service.AddBookmark(3);
        _service.SetBookmarkName(3, "שם");

        _service.RemoveBookmark(3);

        _service.GetBookmarkName(3).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
        _storage.Get("bookmarkedPerekNames", string.Empty).Should().Be("{}");
    }

    [Fact]
    public void BookmarkToggleOff_RemovesItsCustomName()
    {
        _service.Load();
        _service.AddBookmark(3);
        _service.SetBookmarkName(3, "שם");

        _service.ToggleBookmark(3);

        _service.IsBookmarked(3).Should().BeFalse();
        _service.BookmarkedPerekNames.Should().BeEmpty();
    }

    [Fact]
    public void LegacyIdOnlyBookmarks_LoadWithoutNames_AndKeepIdStorageShape()
    {
        _storage.Set("bookmarkedPerakim", "[4,2,2]");

        _service.Load();

        _service.BookmarkedPerakim.Should().BeEquivalentTo([2,4]);
        _service.BookmarkedPerekNames.Should().BeEmpty();
        _service.GetBookmarkName(2).Should().BeEmpty();
        _storage.Get("bookmarkedPerakim", string.Empty).Should().Be("[4,2,2]",
            "loading must not rewrite or corrupt the legacy format before a bookmark edit");
    }

    [Fact]
    public void StoredNames_ArePrunedToBookmarkedIds_AndTrimmedOnReload()
    {
        _storage.Set("bookmarkedPerakim", "[2]");
        _storage.Set("bookmarkedPerekNames", "{\"2\":\"  שם  \",\"4\":\"יתום\",\"5\":\"   \"}");

        _service.Load();

        _service.BookmarkedPerekNames.Should().Equal(new Dictionary<int, string> { [2] = "שם" });
    }

    [Fact]
    public void CorruptStoredNames_LoseOnlyNames_NotLegacyBookmarks()
    {
        _storage.Set("bookmarkedPerakim", "[2]");
        _storage.Set("bookmarkedPerekNames", "{not-json");

        _service.Load();

        _service.IsBookmarked(2).Should().BeTrue();
        _service.GetBookmarkName(2).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
    }

    [Fact]
    public void ReplaceBookmarks_PrunesNamesForRemovedIds()
    {
        _service.Load();
        _service.AddBookmark(2);
        _service.AddBookmark(4);
        _service.SetBookmarkName(2, "נשאר");
        _service.SetBookmarkName(4, "נמחק");

        _service.ReplaceBookmarks([2]);

        _service.BookmarkedPerakim.Should().BeEquivalentTo([2]);
        _service.BookmarkedPerekNames.Should().Equal(new Dictionary<int, string> { [2] = "נשאר" });
        StoredBookmarkNames().Should().Equal(new Dictionary<int, string> { [2] = "נשאר" });
    }

    [Fact]
    public void ReplaceBookmarkNames_AppliesOnlyNamesForBookmarkedIds()
    {
        _service.Load();
        _service.AddBookmark(2);

        _service.ReplaceBookmarkNames(new Dictionary<int, string>
        {
            [2] = " נכון ",
            [4] = "יתום",
        });

        _service.BookmarkedPerekNames.Should().Equal(new Dictionary<int, string> { [2] = "נכון" });
    }

    [Fact]
    public async Task BookmarkNames_FileBackingKeepsLargeHebrewAggregateOutOfPreferenceValue()
    {
        await using var files = new TestStorage();
        var path = Path.Join(files.Root, "bookmarked-perek-names.json");
        var storage = new InMemoryPreferencesStorage();
        var service = PreferencesService.CreateForTesting(storage, path);
        service.Load();

        for (var perekId = 1; perekId <= 40; perekId++)
        {
            service.AddBookmark(perekId);
            service.SetBookmarkName(perekId, new string('א', 40));
        }

        File.Exists(path).Should().BeTrue();
        new FileInfo(path).Length.Should().BeGreaterThan(8192,
            "the regression case is an aggregate too large for one packaged-Windows setting");
        storage.Get("bookmarkedPerekNames", string.Empty).Should().Be("{}",
            "LocalSettings keeps only the small sync marker, never the aggregate payload");

        var restored = PreferencesService.CreateForTesting(storage, path);
        restored.Load();
        restored.BookmarkedPerekNames.Should().HaveCount(40);
        restored.GetBookmarkName(40).Should().Be(new string('א', 40));
    }

    [Fact]
    public async Task BookmarkNames_FileBackingMigratesLegacyPreferenceValue()
    {
        await using var files = new TestStorage();
        var path = Path.Join(files.Root, "bookmarked-perek-names.json");
        var storage = new InMemoryPreferencesStorage();
        storage.Set("bookmarkedPerakim", "[2]");
        storage.Set("bookmarkedPerekNames", """{"2":"שם"}""");
        var service = PreferencesService.CreateForTesting(storage, path);

        service.Load();

        service.GetBookmarkName(2).Should().Be("שם");
        File.Exists(path).Should().BeTrue();
        storage.Get("bookmarkedPerekNames", string.Empty).Should().Be("{}");
        var restored = PreferencesService.CreateForTesting(storage, path);
        restored.Load();
        restored.GetBookmarkName(2).Should().Be("שם");
    }

    [Fact]
    public async Task BookmarkNames_FileMigration_PreservesTheExistingSyncStamp()
    {
        await using var files = new TestStorage();
        var path = Path.Join(files.Root, "bookmarked-perek-names.json");
        var now = 10_000L;
        var storage = new SyncStampingPreferencesStorage(new InMemoryPreferencesStorage(), () => now);
        storage.Set("bookmarkedPerakim", "[2]");
        storage.Set("bookmarkedPerekNames", """{"2":"שם"}""");
        var originalStamp = storage.GetStampsSnapshot()["bookmarkedPerekNames"].UpdatedAtMs;
        var service = PreferencesService.CreateForTesting(storage, path);

        now = 20_000;
        service.Load();

        storage.GetStampsSnapshot()["bookmarkedPerekNames"].UpdatedAtMs.Should().Be(originalStamp,
            "moving the legacy value into app data is a storage migration, not a fresh rename");
        storage.Get("bookmarkedPerekNames", string.Empty).Should().Be("{}");
        service.GetBookmarkName(2).Should().Be("שם");
    }

    [Fact]
    public async Task BookmarkName_FailedFileWrite_DoesNotCommitInMemoryRename()
    {
        await using var files = new TestStorage();
        var path = Path.Join(files.Root, "bookmarked-perek-names.json");
        var storage = new InMemoryPreferencesStorage();
        var service = PreferencesService.CreateForTesting(storage, path);
        service.Load();
        service.AddBookmark(2);
        service.SetBookmarkName(2, "ישן");
        File.Delete(path);
        Directory.CreateDirectory(path);

        var act = () => service.SetBookmarkName(2, "חדש");

        act.Should().Throw<Exception>();
        service.GetBookmarkName(2).Should().Be("ישן");
    }

    [Fact]
    public void BookmarkName_SameValueRewrite_IsANoOp()
    {
        _service.Load();
        _service.AddBookmark(2);
        _service.SetBookmarkName(2, "שם");
        var events = 0;
        _service.PreferencesChanged += (_, _) => events++;

        _service.SetBookmarkName(2, "שם");
        _service.SetBookmarkName(2, "  שם  ");

        events.Should().Be(0, "rewriting the same normalized name is not an edit");
        _service.GetBookmarkName(2).Should().Be("שם");
    }

    [Fact]
    public void BookmarkName_NullClearsTheName()
    {
        _service.Load();
        _service.AddBookmark(2);
        _service.SetBookmarkName(2, "שם");

        _service.SetBookmarkName(2, null);

        _service.GetBookmarkName(2).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
    }

    [Fact]
    public void StoredNames_NullLiteralJson_LoadsAsEmpty()
    {
        _storage.Set("bookmarkedPerakim", "[2]");
        _storage.Set("bookmarkedPerekNames", "null");

        _service.Load();

        _service.IsBookmarked(2).Should().BeTrue();
        _service.GetBookmarkName(2).Should().BeEmpty();
        _service.BookmarkedPerekNames.Should().BeEmpty();
    }

    [Fact]
    public void StoredNames_NullOrWhitespaceValues_ArePrunedOnLoad()
    {
        _storage.Set("bookmarkedPerakim", "[2,3]");
        _storage.Set("bookmarkedPerekNames", """{"2":null,"3":"  "}""");

        _service.Load();

        _service.BookmarkedPerekNames.Should().BeEmpty(
            "entries without meaningful text cannot surface as custom names");
    }

    [Fact]
    public void ReplaceBookmarkNames_WhenNull_ClearsAll()
    {
        _service.Load();
        _service.AddBookmark(2);
        _service.SetBookmarkName(2, "שם");

        _service.ReplaceBookmarkNames(null);

        _service.BookmarkedPerekNames.Should().BeEmpty();
        _service.GetBookmarkName(2).Should().BeEmpty();
    }

    [Fact]
    public void BookmarkNames_BareFilenamePath_WritesWithoutDirectoryCreation()
    {
        // A bare filename has no directory component — the writer must skip
        // creation rather than fail on an empty path.
        var bare = $"{Guid.NewGuid():N}.json";
        var storage = new InMemoryPreferencesStorage();
        var service = PreferencesService.CreateForTesting(storage, bare);
        try
        {
            service.Load();
            service.AddBookmark(2);
            service.SetBookmarkName(2, "שם");

            File.Exists(bare).Should().BeTrue();
            service.GetBookmarkName(2).Should().Be("שם");
        }
        finally
        {
            if (File.Exists(bare))
            {
                File.Delete(bare);
            }
        }
    }

    [Fact]
    public async Task BookmarkNames_MigrationWriteFailure_DefersWithoutLosingLegacyNames()
    {
        await using var files = new TestStorage();
        // The file's parent path exists as a plain file, so creating the
        // directory for the migrated aggregate must fail.
        var blocker = Path.Join(files.Root, "blocked");
        await File.WriteAllTextAsync(blocker, "not a directory", TestContext.Current.CancellationToken);
        var path = Path.Join(blocker, "bookmarked-perek-names.json");
        var storage = new InMemoryPreferencesStorage();
        storage.Set("bookmarkedPerakim", "[2]");
        storage.Set("bookmarkedPerekNames", """{"2":"שם"}""");
        var service = PreferencesService.CreateForTesting(storage, path);

        var act = () => service.Load();

        act.Should().NotThrow("a failed migration only retries next launch — it must not cancel startup");
        service.GetBookmarkName(2).Should().Be("שם",
            "the in-memory copy came from the still-readable legacy value");
        File.Exists(path).Should().BeFalse();
    }

    [Fact]
    public async Task BookmarkNames_UnreadableFile_LoadsEmptyAndKeepsStartupUsable()
    {
        await using var files = new TestStorage();
        var path = Path.Join(files.Root, "bookmarked-perek-names.json");
        await File.WriteAllTextAsync(path, """{"2":"שם"}""", TestContext.Current.CancellationToken);
        var storage = new InMemoryPreferencesStorage();
        storage.Set("bookmarkedPerakim", "[2]");
        // An exclusive .NET handle denies the second open on Windows and makes
        // Unix flock coordination reject it too, including root runners that
        // bypass permission bits. Mode 000 remains a filesystems-without-flock
        // fallback for ordinary non-root users.
        await using var readLock = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(path, UnixFileMode.None);
        }
        var service = PreferencesService.CreateForTesting(storage, path);

        var act = () => service.Load();

        act.Should().NotThrow("auxiliary metadata must never make startup unusable");
        service.GetBookmarkName(2).Should().BeEmpty();
        service.IsBookmarked(2).Should().BeTrue(
            "the primary ID bookmarks are independent of the names file");
    }

    #endregion

    #region InMemoryPreferencesStorage Tests

    [Fact]
    public void InMemoryStorage_Remove_ShouldRemoveKey()
    {
        var storage = new InMemoryPreferencesStorage();
        storage.Set("key1", "value1");
        storage.Get("key1", "").Should().Be("value1");

        storage.Remove("key1");

        storage.Get("key1", "default").Should().Be("default");
    }

    [Fact]
    public void InMemoryStorage_Clear_ShouldRemoveAllKeys()
    {
        var storage = new InMemoryPreferencesStorage();
        storage.Set("key1", "value1");
        storage.Set("key2", 42);
        storage.Set("key3", true);

        storage.Clear();

        storage.Get("key1", "gone").Should().Be("gone");
        storage.Get("key2", -1).Should().Be(-1);
        storage.Get("key3", false).Should().BeFalse();
    }

    [Fact]
    public void QriynotEnabled_DefaultsOn_ForNewAndUpgradedInstallations()
    {
        _service.Load();
        _service.QriynotEnabled.Should().BeTrue("קריינות ships enabled; an unset preference resolves to on");
    }

    [Fact]
    public void QriynotEnabled_SurvivesRestart_AndHonorsStoredOff()
    {
        _service.Load();
        _service.QriynotEnabled = false;

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.QriynotEnabled.Should().BeFalse("an explicit off choice persists across restarts");

        restored.QriynotEnabled = true;
        _service.Load();
        _service.QriynotEnabled.Should().BeTrue();
    }

    [Fact]
    public void QriynotEnabled_StoredOffBeforeUpgrade_StaysOff()
    {
        _storage.Set("qriynotEnabled", false);
        _service.Load();
        _service.QriynotEnabled.Should().BeFalse();
    }

    [Fact]
    public void QriynotEnabled_SameValue_IsNoOp()
    {
        _service.Load();
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        _service.QriynotEnabled = true;

        eventCount.Should().Be(0);
        _storage.Get("qriynotEnabled", false).Should().BeFalse("a no-op write never touches storage");
    }

    [Fact]
    public void TaamimMode_DefaultsToMeshulav_Persists_AndPublishesAmbientMode()
    {
        _service.Load();
        _service.TaamimMode.Should().Be(BibleOnSite.Helpers.TaamimMode.Meshulav);

        _service.TaamimMode = BibleOnSite.Helpers.TaamimMode.Tachton;
        BibleOnSite.Helpers.TaamimVariants.Mode.Should().Be(BibleOnSite.Helpers.TaamimMode.Tachton);

        var restored = PreferencesService.CreateForTesting(_storage);
        restored.Load();
        restored.TaamimMode.Should().Be(BibleOnSite.Helpers.TaamimMode.Tachton);
    }


    [Fact]
    public void TaamimMode_InvalidAndRepeatedWrites_AreNormalizedWithoutRedundantNotifications()
    {
        _service.Load();
        _service.TaamimMode = BibleOnSite.Helpers.TaamimMode.Elyon;
        var eventCount = 0;
        _service.PreferencesChanged += (_, _) => eventCount++;

        _service.TaamimMode = (BibleOnSite.Helpers.TaamimMode)999;
        _service.TaamimMode.Should().Be(BibleOnSite.Helpers.TaamimMode.Meshulav);
        _storage.Get(PreferencesService.TaamimModeKey, -1).Should().Be((int)BibleOnSite.Helpers.TaamimMode.Meshulav);
        BibleOnSite.Helpers.TaamimVariants.Mode.Should().Be(BibleOnSite.Helpers.TaamimMode.Meshulav);
        eventCount.Should().Be(1);

        _service.TaamimMode = BibleOnSite.Helpers.TaamimMode.Meshulav;
        eventCount.Should().Be(1, "a repeated effective value is a no-op");

        _service.TaamimMode = BibleOnSite.Helpers.TaamimMode.Elyon;
        _service.TaamimMode = BibleOnSite.Helpers.TaamimMode.Elyon;
        eventCount.Should().Be(2, "a repeated valid enum value is also a no-op");
    }

    [Fact]
    public void TaamimMode_InvalidStoredValue_FallsBackToMeshulav()
    {
        _storage.Set(PreferencesService.TaamimModeKey, 999);

        _service.Load();

        _service.TaamimMode.Should().Be(BibleOnSite.Helpers.TaamimMode.Meshulav);
        BibleOnSite.Helpers.TaamimVariants.Mode.Should().Be(BibleOnSite.Helpers.TaamimMode.Meshulav);
    }

    #endregion
}
