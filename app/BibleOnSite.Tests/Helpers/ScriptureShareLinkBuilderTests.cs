using BibleOnSite.Helpers;
using BibleOnSite.Models;
using FluentAssertions;
using Xunit;

namespace BibleOnSite.Tests.Helpers;

public class ScriptureShareLinkBuilderTests
{
    [Fact]
    public void ChapterText_UsesTheSelectedVerseFormatInReadingOrder()
    {
        const string source = "אסתר י";
        Pasuk[] chapter =
        [
            new() { PasukNum = 3, Text = "פסוק שלישי" },
            new() { PasukNum = 1, Text = "פסוק ראשון" },
            new() { PasukNum = 2, Text = "פסוק שני" },
        ];
        var wholeChapter = ScriptureShareLinkBuilder.FormatPerekText(source, chapter);
        var selected = ScriptureShareLinkBuilder.FormatPerekText(source, [chapter[0], chapter[1]]);

        wholeChapter.Should().Be("אסתר י\n\nא. פסוק ראשון\nב. פסוק שני\nג. פסוק שלישי");
        selected.Should().Be("אסתר י\n\nא. פסוק ראשון\nג. פסוק שלישי");
        ScriptureShareLinkBuilder.AppendToSharedText(wholeChapter, ScriptureShareLinkBuilder.ForPerek(581))
            .Should().Be(wholeChapter + "\nhttps://תנך.co.il/929/581");
        ScriptureShareLinkBuilder.FormatPerekText(source, []).Should().BeEmpty();
    }

    [Fact]
    public void WholePerekSelection_UsesThePublicPerekUrlWithoutAnAnchor()
    {
        ScriptureShareLinkBuilder.ForPerekSelection(2, [1, 2, 3], 3)
            .Should().Be("https://תנך.co.il/929/2");
    }

    [Fact]
    public void SinglePasukSelection_UsesThePerekVerseAnchor()
    {
        ScriptureShareLinkBuilder.ForPerekSelection(2, [7], 20)
            .Should().Be("https://תנך.co.il/929/2#pasuk-7");
    }

    [Fact]
    public void MultiPasukPerekSelection_UsesTheFirstPasukInReadingOrder()
    {
        ScriptureShareLinkBuilder.ForPerekSelection(2, [9, 3, 7], 20)
            .Should().Be("https://תנך.co.il/929/2#pasuk-3");
    }

    [Fact]
    public void RangeSelection_UsesTheFirstInputPasukRatherThanNumericOrder()
    {
        var url = ScriptureShareLinkBuilder.ForReadingSelection(
            "פרשה", "בראשית", [(5, 9), (4, 1)]);

        url.Should().Be(
            $"https://תנך.co.il/פרשה/{Uri.EscapeDataString("בראשית")}#pasuk-5-9");
    }

    [Fact]
    public void RangeSelection_CrossesPerakimThroughCanonicalAnchorCoordinates()
    {
        var url = ScriptureShareLinkBuilder.ForReadingSelection(
            "מסורה", "17", [(900, 2), (901, 1)]);

        url.Should().Be("https://תנך.co.il/מסורה/17#pasuk-900-2");
    }

    [Fact]
    public void RangeSelection_EncodeTheCanonicalHebrewUnitSlug()
    {
        var url = ScriptureShareLinkBuilder.ForReadingSelection(
            "מועדים", "תשעה באב", [(579, 3)]);

        url.Should().Be(
            $"https://תנך.co.il/מועדים/{Uri.EscapeDataString("תשעה באב")}#pasuk-579-3");
    }

    [Fact]
    public void ScopedRangeSelection_AppendsTheExactReadingAnchorScope()
    {
        var url = ScriptureShareLinkBuilder.ForReadingSelection(
            "פרשה", "בראשית", [(42, 6)], "haftara-sefaradi");

        url.Should().Be(
            $"https://תנך.co.il/פרשה/{Uri.EscapeDataString("בראשית")}#pasuk-42-6-haftara-sefaradi");
    }

    [Fact]
    public void MissingReadingSlug_FallsBackToThePreciseCanonicalPerekPasukLink()
    {
        ScriptureShareLinkBuilder.ForReadingSelection("פרשה", null, [(42, 6)])
            .Should().Be("https://תנך.co.il/929/42#pasuk-6");
    }

    [Fact]
    public void AppendToSharedText_AddsExactlyOneUrlOnItsOwnLine()
    {
        var text = "בראשית א\n\nא. בראשית";
        var url = "https://תנך.co.il/929/1#pasuk-1";

        var shared = ScriptureShareLinkBuilder.AppendToSharedText(text, url);

        shared.Should().Be($"{text}\n{url}");
        shared.Split(url, StringSplitOptions.None).Length.Should().Be(2);
        shared.Should().EndWith($"\n{url}");
    }

    [Fact]
    public void EmptyOrInvalidSelectionsProduceNoReadingLink()
    {
        ScriptureShareLinkBuilder.ForReadingSelection("פרשה", "בראשית", [])
            .Should().BeEmpty();
        ScriptureShareLinkBuilder.ForReadingSelection("פרשה", "בראשית", [(0, 1)])
            .Should().BeEmpty();
        ScriptureShareLinkBuilder.AppendToSharedText("text", string.Empty)
            .Should().Be("text");
    }

    [Fact]
    public void EmptyPerekSelectionAndNonPositivePasuk_UseNoAnchor()
    {
        ScriptureShareLinkBuilder.ForPerekSelection(2, [], 3)
            .Should().Be("https://תנך.co.il/929/2");
        ScriptureShareLinkBuilder.ForPerek(2, 0)
            .Should().Be("https://תנך.co.il/929/2");
    }
}
