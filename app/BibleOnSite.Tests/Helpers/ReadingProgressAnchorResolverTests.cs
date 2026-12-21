using BibleOnSite.Helpers;
using BibleOnSite.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

public class ReadingProgressAnchorResolverTests
{
    private sealed class Row(int pasukNum, bool repeatedCopy = false)
    {
        public int PasukNum { get; } = pasukNum;
        public bool RepeatedCopy { get; } = repeatedCopy;

        public override bool Equals(object? obj) =>
            obj is Row other && other.PasukNum == PasukNum && other.RepeatedCopy == RepeatedCopy;

        public override int GetHashCode() => HashCode.Combine(PasukNum, RepeatedCopy);
    }

    private static bool SameDisplayRow(Row anchor, Row item) =>
        item.PasukNum == anchor.PasukNum && item.RepeatedCopy == anchor.RepeatedCopy;

    [Fact]
    public void resolve_anchor_keeps_the_same_realized_item_instance()
    {
        var anchor = new Row(3);
        var items = new[] { new Row(2), anchor, new Row(4) };

        ReadingProgressAnchorResolver.ResolveAnchor(anchor, items, SameDisplayRow)
            .Should().BeSameAs(anchor);
    }

    [Fact]
    public void resolve_anchor_maps_a_rebuild_to_the_replacement_instance_for_the_same_row()
    {
        var anchor = new Row(3, repeatedCopy: true);
        var replacement = new Row(3, repeatedCopy: true);
        var rebuiltItems = new[] { new Row(2), replacement, new Row(4) };

        ReadingProgressAnchorResolver.ResolveAnchor(anchor, rebuiltItems, SameDisplayRow)
            .Should().BeSameAs(replacement,
                "rebuilt rows must be re-resolved before reference-based row measurement");
    }

    [Fact]
    public void resolve_anchor_does_not_treat_value_equality_or_another_copy_as_identity()
    {
        var anchor = new Row(3, repeatedCopy: true);
        var equalReplacement = new Row(3, repeatedCopy: true);
        ReadingProgressAnchorResolver.ResolveAnchor(anchor, [equalReplacement],
                static (_, _) => false)
            .Should().BeNull("Equals alone is not the reference identity realized rows require");

        var otherCopyItems = new[]
        {
            new Row(3, repeatedCopy: false),
            new Row(4, repeatedCopy: true),
        };
        ReadingProgressAnchorResolver.ResolveAnchor(anchor, otherCopyItems, SameDisplayRow)
            .Should().BeNull("a שניים מקרא copy switch is a different display row");
    }

    [Fact]
    public void resolve_anchor_rejects_recycled_artifacts_outside_the_current_list()
    {
        ReadingProgressAnchorResolver.ResolveAnchor(new Row(3), [], SameDisplayRow).Should().BeNull();
        ReadingProgressAnchorResolver.ResolveAnchor<Row>(null, [new Row(3)], SameDisplayRow).Should().BeNull();
    }

    [Fact]
    public void resolve_pasuk_display_anchor_requires_the_same_pasuk_object_and_copy_role()
    {
        var pasuk = new Pasuk { PasukNum = 3, Text = "א" };
        var anchor = DisplayItem(pasuk, isRepeatedCopy: true, isLastCopy: true);
        var replacement = DisplayItem(pasuk, isRepeatedCopy: true, isLastCopy: true);
        var firstCopy = DisplayItem(pasuk, isRepeatedCopy: false, isLastCopy: false);
        var sameNumberElsewhere = DisplayItem(new Pasuk { PasukNum = 3, Text = "א" },
            isRepeatedCopy: true, isLastCopy: true);

        ReadingProgressAnchorResolver.ResolvePasukDisplayAnchor(
                anchor, [firstCopy, sameNumberElsewhere, replacement])
            .Should().BeSameAs(replacement,
                "שניים מקרא copies and separately loaded pasuk objects are not the cached display row");
    }

    private static PasukDisplayItem DisplayItem(Pasuk pasuk, bool isRepeatedCopy, bool isLastCopy) =>
        new(pasuk, isRepeatedCopy, isLastCopy, fontSize: 18, markerFontSize: 16);
}
