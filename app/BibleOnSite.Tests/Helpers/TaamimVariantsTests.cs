using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

[Collection("Application state")]
public class TaamimVariantsTests : IDisposable
{
    public TaamimVariantsTests()
    {
        TaamimVariants.Apply(TaamimMode.Meshulav);
    }

    public void Dispose()
    {
        TaamimVariants.Apply(TaamimMode.Meshulav);
    }

    [Fact]
    public void embedded_mapping_covers_both_passages_and_is_offline()
    {
        // Loading the resource is itself the offline test: no service or network
        // participates, and the assembly must contain the shared JSON artifact.
        TaamimVariants.Apply(TaamimMode.Tachton);
        TaamimVariants.DisplayValue(70, 3, 1, "canonical").Should().Be("לֹֽא־");
        TaamimVariants.DisplayValue(158, 6, 1, "canonical").Should().Be("אָֽנֹכִי֙");
    }

    [Fact]
    public void meshulav_and_unmapped_segments_keep_the_canonical_value()
    {
        TaamimVariants.Apply(TaamimMode.Meshulav);
        TaamimVariants.DisplayValue(70, 3, 1, "canonical").Should().Be("canonical");
        TaamimVariants.Apply(TaamimMode.Tachton);
        TaamimVariants.DisplayValue(71, 3, 1, "canonical").Should().Be("canonical");
    }

    [Fact]
    public void variants_apply_distinct_accent_and_division_marks()
    {
        TaamimVariants.Apply(TaamimMode.Tachton);
        TaamimVariants.DisplayValue(70, 2, 1, "canonical").Should().Be("אָֽנֹכִי֙");
        TaamimVariants.Apply(TaamimMode.Elyon);
        TaamimVariants.DisplayValue(70, 2, 1, "canonical").Should().Be("אָֽנֹכִ֖י");
        TaamimVariants.DisplayValue(70, 2, 9, "canonical").Should().Be("עֲבָדִֽים׃");
    }

    [Theory]
    [InlineData(TaamimMode.Tachton)]
    [InlineData(TaamimMode.Elyon)]
    public void an_explicit_reading_equal_to_the_raw_word_still_overrides_the_combined_edition(TaamimMode mode)
    {
        using var masking = DivineNameMasking.Scope(DivineNameMaskingOptions.Disabled);
        const string raw = "אֱלֹהֶ֙יךָ֙";
        var clipped = new Pasuk
        {
            PerekId = 70,
            PasukNum = 5,
            SegmentIndexOffset = 8,
            Text = raw,
            Segments = [new PasukSegment { Type = SegmentType.Qri, Value = raw }],
        };

        NiqqudReading.ForSegment(clipped, 0).Text.Should().Be("אֱלֹהֶ֨יךָ֙");
        TaamimVariants.Apply(mode);
        NiqqudReading.ForSegment(clipped, 0).Should().Be(new NiqqudReading(raw));
        clipped.Segments.Single().Value.Should().Be(raw);
    }

    [Fact]
    public void outside_the_mapping_the_edition_applies_only_to_qri()
    {
        const string raw = "וְאָמַרְתָּ֣";
        var clipped = new Pasuk
        {
            PerekId = 115,
            PasukNum = 2,
            SegmentIndexOffset = 4,
            Text = raw,
            Segments = [new PasukSegment { Type = SegmentType.Qri, Value = raw }],
        };

        TaamimVariants.Apply(TaamimMode.Elyon);
        NiqqudReading.ForSegment(clipped, 0).Text.Should().Be("וְאָֽמַרְתָּ֣");
        clipped.Segments.Single().Type = SegmentType.Ktiv;
        NiqqudReading.ForSegment(clipped, 0).Should().Be(new NiqqudReading(raw));
    }

    [Fact]
    public void mapping_uses_raw_segment_coordinates_and_clips_retain_their_offset()
    {
        TaamimVariants.Apply(TaamimMode.Tachton);
        TaamimVariants.DisplayValue(70, 13, 3, "canonical").Should().Be("canonical", "segment 3 is the stuma marker");
        TaamimVariants.DisplayValue(70, 13, 4, "canonical").Should().Be("לֹ֣א");

        var source = new Pasuk
        {
            PerekId = 70,
            PasukNum = 13,
            Text = string.Empty,
            Segments =
            [
                new PasukSegment { Type = SegmentType.Qri, Value = "א" },
                new PasukSegment { Type = SegmentType.Qri, Value = "ב" },
                new PasukSegment { Type = SegmentType.Stuma },
                new PasukSegment { Type = SegmentType.Qri, Value = "ג" },
            ],
        };
        var clipped = MasoraUnitText.ClipPasuk(source, 2, 3);
        clipped.SegmentIndexOffset.Should().Be(2);
    }

    [Fact]
    public void range_overlap_accepts_whole_clipped_and_partial_ranges()
    {
        var clipped = new ScriptureRange
        {
            StartPerekId = 70,
            StartPasuk = 3,
            StartSegmentIndex = 2,
            EndPerekId = 70,
            EndPasuk = 7,
            EndSegmentIndex = 4,
        };
        TaamimVariants.RangeOverlapsPassage(clipped).Should().BeTrue();
        TaamimVariants.RangeOverlapsPassage(new ScriptureRange
        {
            StartPerekId = 69,
            StartPasuk = 1,
            EndPerekId = 70,
            EndPasuk = 2,
        }).Should().BeTrue();
        TaamimVariants.RangeOverlapsPassage(new ScriptureRange
        {
            StartPerekId = 70,
            StartPasuk = 15,
            EndPerekId = 70,
            EndPasuk = 20,
        }).Should().BeFalse();
    }

    [Fact]
    public void tikkun_builder_uses_the_selected_display_variant_without_mutating_canonical_segments()
    {
        var pasuk = new Pasuk
        {
            PerekId = 70,
            PasukNum = 2,
            Text = string.Empty,
            Segments =
            [
                new PasukSegment { Type = SegmentType.Ktiv, Value = "אָֽנֹכִי֙" },
            ],
        };

        TaamimVariants.Apply(TaamimMode.Elyon);
        var words = TikkunKorimTextBuilder.BuildWords([pasuk], false);

        words.Select(w => w.Text).Should().Equal("ב", "אָֽנֹכִ֖י");
        pasuk.Segments[0].Value.Should().Be("אָֽנֹכִי֙");
    }

    [Fact]
    public void segment_display_helpers_apply_variant_text_and_maqaf_spacing()
    {
        var pasuk = new Pasuk
        {
            PerekId = 70,
            PasukNum = 3,
            Text = string.Empty,
            Segments =
            [
                new PasukSegment { Type = SegmentType.Ktiv, Value = "לֹֽ֣א" },
                new PasukSegment { Type = SegmentType.Ktiv, Value = "canonical" },
            ],
        };

        TaamimVariants.Apply(TaamimMode.Meshulav);
        TaamimVariants.SegmentEndsWithMaqaf(pasuk, 0).Should().BeFalse();

        TaamimVariants.Apply(TaamimMode.Tachton);
        TaamimVariants.SegmentDisplayValue(pasuk, 0).Should().Be("לֹֽא־");
        TaamimVariants.SegmentEndsWithMaqaf(pasuk, 0).Should().BeTrue();
    }

    [Fact]
    public void perek_view_model_text_display_revision_bumps_when_taamim_mode_changes()
    {
        var storage = new InMemoryPreferencesStorage();
        var service = PreferencesService.CreateForTesting(storage);
        service.Load();
        var viewModel = new PerekViewModel(service, null, null, null, null, null, null, null);
        var revision = viewModel.TextDisplayRevision;

        service.TaamimMode = TaamimMode.Tachton;

        viewModel.TextDisplayRevision.Should().Be(revision + 1);
    }

    [Fact]
    public void segment_display_helpers_keep_parasha_marker_values_and_apply_to_qri()
    {
        var pasuk = new Pasuk
        {
            PerekId = 70,
            PasukNum = 3,
            Text = string.Empty,
            Segments =
            [
                new PasukSegment { Type = SegmentType.Qri, Value = "לֹֽ֣א" },
                new PasukSegment { Type = SegmentType.Stuma, Value = "marker" },
            ],
        };
        var outsideMapping = new Pasuk
        {
            PerekId = 70,
            PasukNum = 15,
            Text = string.Empty,
            Segments =
            [
                new PasukSegment { Type = SegmentType.Qri, Value = "לֹֽ֣א" },
            ],
        };

        TaamimVariants.Apply(TaamimMode.Tachton);

        TaamimVariants.SegmentDisplayValue(pasuk, 0).Should().Be("לֹֽא־");
        TaamimVariants.SegmentDisplayValue(pasuk, 1).Should().Be("marker");
        TaamimVariants.SegmentDisplayValue(outsideMapping, 0).Should().Be("לֹֽ֣א", "a qri segment outside the mapped coordinates keeps its canonical value");
    }

    [Fact]
    public void passage_perek_detection_accepts_only_both_source_perakim()
    {
        TaamimVariants.IsPassagePerek(70).Should().BeTrue();
        TaamimVariants.IsPassagePerek(158).Should().BeTrue();
        TaamimVariants.IsPassagePerek(71).Should().BeFalse();
    }


}
