using BibleOnSite.Helpers;
using BibleOnSite.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// The pure projection from stored per-note commentary metrics to the rendered
/// inline perush/pasuk blocks (issue #2607), including the incomplete-data
/// cases that must hide progress rather than imply false precision.
/// </summary>
public class PerushProgressUnitsTests
{
    [Fact]
    public void ForInlineScroller_GroupsNotesIntoTheRenderedPerushBlocks()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(4), SelectedPerushim(), NoteUnits());

        totalWords.Should().Be(150);
        blocks.Should().Equal([
            new PerushProgressBlock(1, 1, 40, 40),
            new PerushProgressBlock(1, 2, 20, 60),
            new PerushProgressBlock(2, 1, 60, 120),
            new PerushProgressBlock(3, 2, 30, 150),
        ]);
    }

    [Fact]
    public void ForInlineScroller_UsesTheSelectedCatalogOrderInsideEachPasuk()
    {
        var selected = SelectedPerushim();
        selected.Reverse();

        var (blocks, _) = PerushProgressUnits.ForInlineScroller(
            Pasukim(4), selected, NoteUnits());

        blocks.Where(block => block.PasukNum == 1).Select(block => block.PerushId)
            .Should().Equal(new[] { 2, 1 },
                "the inline renderer orders its perush cells by the catalog list handed to it");
    }

    [Fact]
    public void ForInlineScroller_NoSelectionOrPasukim_ReturnsEmpty()
    {
        var withoutSelection = PerushProgressUnits.ForInlineScroller(
            Pasukim(1), [], NoteUnits());
        withoutSelection.Blocks.Should().BeEmpty();
        withoutSelection.TotalWords.Should().Be(0);
        var withoutPasukim = PerushProgressUnits.ForInlineScroller(
            null, SelectedPerushim(), NoteUnits());
        withoutPasukim.Blocks.Should().BeEmpty();
        withoutPasukim.TotalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_EmptyPasukimList_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            [], SelectedPerushim(), NoteUnits());

        blocks.Should().BeEmpty("a perek without pesukim renders no commentary blocks to weight");
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_VerifiedEmptySelection_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 0)],
            new Dictionary<int, IReadOnlyList<ReadingProgressUnit>>());

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_UnknownMetric_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [new Perush { Id = 1, Name = "רש\"י", Priority = 100 }],
            UnitsByPerush((1, Unit("1:0", 10, 10))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_MissingNoteRows_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 10)],
            new Dictionary<int, IReadOnlyList<ReadingProgressUnit>>());

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_AggregateMismatch_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 11)],
            UnitsByPerush((1, Unit("1:0", 10, 10))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_CumulativeMismatch_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 10)],
            UnitsByPerush((1, Unit("1:0", 4, 4)), (1, Unit("1:1", 6, 99))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_NegativeWordCount_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, -1)],
            new Dictionary<int, IReadOnlyList<ReadingProgressUnit>>());

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_NegativeUnitWordCount_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 0)],
            UnitsByPerush((1, Unit("1:0", -1, -1))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Theory]
    [InlineData("not-a-coordinate")]
    [InlineData("1")]
    [InlineData("1:")]
    [InlineData("1:x")]
    [InlineData("0:0")]
    [InlineData("1:-1")]
    public void ForInlineScroller_MalformedNoteKey_ReturnsEmpty(string key)
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 10)],
            UnitsByPerush((1, Unit(key, 10, 10))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_NoteOutsideThePerek_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 10)],
            UnitsByPerush((1, Unit("2:0", 10, 10))));

        blocks.Should().BeEmpty(
            "an out-of-chapter note row would otherwise be counted without any rendered block to anchor it");
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_DuplicateNoteKey_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 4)],
            UnitsByPerush((1, Unit("1:0", 2, 2)), (1, Unit("1:0", 2, 4))));

        blocks.Should().BeEmpty();
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_UnorderedPasukim_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(2),
            [Perush(1, 10)],
            UnitsByPerush((1, Unit("2:0", 6, 6)), (1, Unit("1:0", 4, 10))));

        blocks.Should().BeEmpty(
            "the stored axis is ordered by pasuk before note index; reversed rows cannot map to visual order");
        totalWords.Should().Be(0);
    }

    [Fact]
    public void ForInlineScroller_UnorderedZeroWordNotes_ReturnsEmpty()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(
            Pasukim(1),
            [Perush(1, 10)],
            UnitsByPerush(
                (1, Unit("1:1", 0, 0)),
                (1, Unit("1:0", 0, 0)),
                (1, Unit("1:2", 10, 10))));

        blocks.Should().BeEmpty(
            "zero-word rows do not move the cumulative total, so key order itself must remain verifiable");
        totalWords.Should().Be(0);
    }

    [Fact]
    public void Fraction_AnchorPasuk_CountsEarlierBlocksAndMeasuredAnchorShares()
    {
        var blocks = Blocks();

        PerushProgressUnits.Fraction(blocks, 150, anchorPasukNum: 2,
                anchorBlockFractions: null, contentEndVisible: false)
            .Should().BeApproximately(0.4, 1e-9, "pasuk 1 carries 60 of the 150 words");
        PerushProgressUnits.Fraction(blocks, 150, anchorPasukNum: 2,
                anchorBlockFractions: new Dictionary<int, double> { [1] = 0.5 }, contentEndVisible: false)
            .Should().BeApproximately(0.6, 1e-9,
                "half of the 60-word perush block under pasuk 2 adds 30 words");
    }

    [Fact]
    public void Fraction_AnchorRowWithSeveralPerushim_WeightsEachRenderedBlockSeparately()
    {
        var blocks = Blocks();

        var fraction = PerushProgressUnits.Fraction(blocks, 150, anchorPasukNum: 1,
            anchorBlockFractions: new Dictionary<int, double> { [1] = 0.5, [2] = 1 },
            contentEndVisible: false);

        fraction.Should().BeApproximately(40.0 / 150.0, 1e-9,
            "20 of the first block's 40 words plus the second block's full 20 words passed");
    }

    [Fact]
    public void Fraction_PasukAfterTheFinalNote_RemainsComplete()
    {
        PerushProgressUnits.Fraction(Blocks(), 150, anchorPasukNum: 4,
                anchorBlockFractions: null, contentEndVisible: false)
            .Should().Be(1,
                "a scripture-only pasuk after the last commentary cannot pull the position backwards");
    }

    [Fact]
    public void Fraction_BackscrollToAnEarlierPasuk_LowersTheReportedPosition()
    {
        var blocks = Blocks();
        var forward = PerushProgressUnits.Fraction(blocks, 150, anchorPasukNum: 3,
            anchorBlockFractions: null, contentEndVisible: false);
        var backward = PerushProgressUnits.Fraction(blocks, 150, anchorPasukNum: 1,
            anchorBlockFractions: null, contentEndVisible: false);

        forward.Should().BeApproximately(0.8, 1e-9);
        backward.Should().Be(0);
        backward.Should().BeLessThan(forward,
            "the axis reports the current reading position rather than a high-water mark");
    }

    [Fact]
    public void Fraction_ContentTailAndInvalidTotals_FollowTheSharedBoundaryRules()
    {
        PerushProgressUnits.Fraction(Blocks(), 150, anchorPasukNum: 1,
                anchorBlockFractions: null, contentEndVisible: true)
            .Should().Be(1);
        PerushProgressUnits.Fraction(Blocks(), 0, anchorPasukNum: 1,
                anchorBlockFractions: null, contentEndVisible: true)
            .Should().Be(0);
    }

    [Fact]
    public void Fraction_MeasuredSharesAreClamped()
    {
        var fraction = PerushProgressUnits.Fraction(Blocks(), 150, anchorPasukNum: 1,
            anchorBlockFractions: new Dictionary<int, double> { [1] = 2, [2] = -1 },
            contentEndVisible: false);

        fraction.Should().BeApproximately(40.0 / 150.0, 1e-9);
    }

    private static List<Pasuk> Pasukim(int count) => Enumerable.Range(1, count)
        .Select(pasukNum => new Pasuk { PasukNum = pasukNum, Text = "פסוק" })
        .ToList();

    private static List<Perush> SelectedPerushim() => [Perush(1, 100), Perush(2, 50)];

    private static Dictionary<int, IReadOnlyList<ReadingProgressUnit>> NoteUnits() => new()
    {
        [1] =
        [
            Unit("1:0", 20, 20),
            Unit("1:1", 20, 40),
            Unit("2:0", 60, 100),
        ],
        [2] =
        [
            Unit("1:0", 20, 20),
            Unit("3:0", 30, 50),
        ],
    };

    private static IReadOnlyList<PerushProgressBlock> Blocks()
    {
        var (blocks, totalWords) = PerushProgressUnits.ForInlineScroller(Pasukim(4), SelectedPerushim(), NoteUnits());
        totalWords.Should().Be(150);
        return blocks;
    }

    private static Perush Perush(int id, int wordCount) => new()
    {
        Id = id,
        Name = $"פירוש {id}",
        Priority = id,
        ReadingMetric = new ReadingMetric { WordCount = wordCount }
    };

    private static ReadingProgressUnit Unit(string key, int wordCount, int cumulativeWords) => new()
    {
        Key = key,
        WordCount = wordCount,
        CumulativeWords = cumulativeWords
    };

    private static Dictionary<int, IReadOnlyList<ReadingProgressUnit>> UnitsByPerush(
        params (int PerushId, ReadingProgressUnit Unit)[] rows) => rows
        .GroupBy(row => row.PerushId)
        .ToDictionary(
            group => group.Key,
            group => (IReadOnlyList<ReadingProgressUnit>)group.Select(row => row.Unit).ToList());
}
