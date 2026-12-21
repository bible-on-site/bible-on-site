using BibleOnSite.Helpers;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

public class TikkunReadingProgressTests
{
    [Fact]
    public void anchor_pasuk_uses_reading_order_when_two_pesukim_share_a_line()
    {
        var words = new[]
        {
            new TikkunReadingWord(1, 0, 20),
            new TikkunReadingWord(2, 0, 20),
            new TikkunReadingWord(2, 20, 40),
        };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 1, viewportHeight: 100)
            .Should().Be(1, "pasuk 1 still intersects the line and precedes pasuk 2 in reading order");
        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 20, viewportHeight: 100)
            .Should().Be(2, "the anchor advances only after pasuk 1's reading-order words pass the top");
    }

    [Fact]
    public void anchor_pasuk_tracks_the_first_visible_word_across_scroll_directions()
    {
        var words = new[]
        {
            new TikkunReadingWord(1, 0, 20),
            new TikkunReadingWord(2, 20, 40),
            new TikkunReadingWord(3, 40, 60),
        };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 35, viewportHeight: 100).Should().Be(2);
        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 20, viewportHeight: 100).Should().Be(2);
        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 19, viewportHeight: 100).Should().Be(1);
    }

    [Fact]
    public void anchor_pasuk_skips_words_covered_by_visible_top_chrome()
    {
        var words = new[]
        {
            new TikkunReadingWord(1, 0, 20),
            new TikkunReadingWord(2, 20, 40),
            new TikkunReadingWord(3, 40, 60),
        };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 10, viewportHeight: 100, topChromeOcclusion: 45)
            .Should().Be(3, "the first two pesukim end inside the 45-dip toolbar overlay");
    }

    [Fact]
    public void anchor_pasuk_applies_top_chrome_to_the_initial_inset_only_once()
    {
        var words = new[] { new TikkunReadingWord(1, 0, 20) };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: -50, viewportHeight: 100, topChromeOcclusion: 50)
            .Should().Be(1, "the starting inset places the opening words exactly below the overlay");
    }

    [Fact]
    public void anchor_pasuk_returns_null_in_a_blank_gap_or_before_layout()
    {
        var words = new[] { new TikkunReadingWord(1, 100, 120) };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 0, viewportHeight: 50).Should().BeNull();
        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 0, viewportHeight: 0).Should().BeNull();
    }

    [Fact]
    public void anchor_pasuk_returns_null_after_the_final_word()
    {
        var words = new[]
        {
            new TikkunReadingWord(1, 0, 20),
            new TikkunReadingWord(2, 20, 40),
        };

        TikkunReadingProgress.AnchorPasuk(words, viewportTop: 40, viewportHeight: 100)
            .Should().BeNull("the viewport starts at the unobstructed end of the final pasuk");
    }

    [Fact]
    public void content_end_requires_the_unobstructed_viewport_to_reach_the_text_end()
    {
        TikkunReadingProgress.ContentEndVisible(
                textEnd: 90.4, viewportTop: 0, viewportHeight: 120, bottomChromeOcclusion: 30)
            .Should().BeTrue("the readable bottom reaches y=90 plus the half-dip layout tolerance");
        TikkunReadingProgress.ContentEndVisible(
                textEnd: 91, viewportTop: 0, viewportHeight: 120, bottomChromeOcclusion: 30)
            .Should().BeFalse("the floating dock still covers the tail");
        TikkunReadingProgress.ContentEndVisible(
                textEnd: 91, viewportTop: 0, viewportHeight: 120, bottomChromeOcclusion: 0)
            .Should().BeTrue("hiding the dock exposes the same tail without another scroll");
    }

    [Fact]
    public void content_end_rejects_missing_geometry()
    {
        TikkunReadingProgress.ContentEndVisible(0, 0, 100, 0).Should().BeFalse();
        TikkunReadingProgress.ContentEndVisible(100, 0, 0, 0).Should().BeFalse();
    }
}
