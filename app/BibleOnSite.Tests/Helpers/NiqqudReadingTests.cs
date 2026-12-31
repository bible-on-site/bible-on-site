using System.Globalization;
using System.Text;
using BibleOnSite.Converters;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

[Collection("Application state")]
public class NiqqudReadingTests : IDisposable
{
    private readonly IDisposable _masking = DivineNameMasking.Scope(DivineNameMaskingOptions.Disabled);
    private readonly TaamimMode _mode = TaamimVariants.Mode;

    public NiqqudReadingTests() => TaamimVariants.Apply(TaamimMode.Meshulav);

    public void Dispose()
    {
        TaamimVariants.Apply(_mode);
        _masking.Dispose();
    }

    private static Pasuk Verse(int perek, int pasuk, params string[] values) => new()
    {
        PerekId = perek,
        PasukNum = pasuk,
        Text = string.Join(" ", values),
        Segments = values.Select(s => new PasukSegment { Type = SegmentType.Qri, Value = s }).ToList()
    };

    private static IEnumerable<(string, NiqqudFeatures)> Letters(FormattedString formatted)
    {
        var text = formatted.ToString();
        return NiqqudSpan.Enumerate(formatted)
            .Select(r => (text.Substring(r.Start, r.Length), r.Features));
    }

    [Fact]
    public void missing_chapter_does_not_shift_the_following_chapters_or_their_segment_offsets()
    {
        const string data = """{"version":1,"chapters":[null,["63a90002.97ad02.e2481.a05a1@Bׇ.c9aa1"]]}""";
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(data));
        var chapters = NiqqudReading.Load(stream);
        NiqqudReading.FindToken(chapters, 0, 1, 3).IsEmpty.Should().BeTrue();
        NiqqudReading.FindToken(chapters, 1, 1, 3).IsEmpty.Should().BeTrue();
        var token = NiqqudReading.FindToken(chapters, 2, 1, 3);
        NiqqudReading.Decode("וְכָל־", token).Text.Should().Be("וְכׇל־");
    }

    [Theory]
    [InlineData(930, 1, 0)]
    [InlineData(1, 0, 0)]
    [InlineData(1, 32, 0)]
    [InlineData(1, 1, 6)] // The last word of בראשית א א has no trailing edition token.
    public void outside_the_edition_the_reader_retains_the_original_text(int perek, int verse, int offset)
    {
        var pasuk = Verse(perek, verse, "הָאָֽרֶץ׃");
        pasuk.SegmentIndexOffset = offset;
        NiqqudReading.ForSegment(pasuk, 0).Should().Be(new NiqqudReading(pasuk.Text));
    }

    [Theory]
    [InlineData(70, 13, 1, "תִּֿרְצָֽ֖ח׃", "תִּֿרְצָ֖\u034fֽח׃")]
    [InlineData(19, 33, 14, "וּבְקׄוּמָֽהּ׃", "וּבְקוּׄמָֽהּ׃")]
    [InlineData(594, 13, 0, "לׅׄוּלֵׅׄ֗אׅׄ", "לׅׄוּׅׄלֵׅ֗ׄאׅׄ")]
    [InlineData(111, 10, 3, "אֲ\u200dֽשֶׁר־", "אֲֽשֶׁר־")]
    public void reading_handles_rafe_masoretic_dots_and_joiners_in_the_edition(
        int perek, int verse, int offset, string original, string displayed)
    {
        var pasuk = Verse(perek, verse, original);
        pasuk.SegmentIndexOffset = offset;
        pasuk.FormattedText.ToString().Should().Be(displayed);
        pasuk.Segments.Single().Value.Should().Be(original);
    }

    [Fact]
    public void dagesh_hazak_in_vayaas_keeps_the_final_sin_dot_on_its_own_letter()
    {
        var pasuk = Verse(1, 7, "וַיַּ֣עַשׂ");
        var formatted = pasuk.FormattedText;
        formatted.ToString().Should().Be("וַיַּ֣עַשׂ");
        Letters(formatted).Should().Equal(("יַּ֣", NiqqudFeatures.DageshHazak));
        TikkunKorimTextBuilder.StripMarks(formatted.ToString()).Should().Be("ויעש");
    }

    [Fact]
    public void a_pending_verse_marker_and_a_directional_suffix_do_not_move_the_styled_letter()
    {
        var reading = NiqqudReading.Decode("וְאָמַרְתָּ֣\u200f", "b46e1@Bָֽ");
        var formatted = new FormattedString();
        var marker = new Span { Text = null };
        formatted.Spans.Add(marker);
        formatted.Spans.Add(reading.CreateSpan());
        NiqqudSpan.Enumerate(formatted).Should().Equal(new NiqqudRange(0, 2, NiqqudFeatures.ShevaNa));
        marker.Text = "ב ";
        NiqqudSpan.Enumerate(formatted).Should().Equal(new NiqqudRange(2, 2, NiqqudFeatures.ShevaNa));
        formatted.ToString().Should().Be("ב וְאָֽמַרְתָּ֣\u200f");
    }

    [Fact]
    public void behar_keeps_maqaf_and_uses_canonical_coordinates_in_a_clipped_pasuk()
    {
        var original = Verse(115, 2, "דַּבֵּ֞ר", "אֶל־", "בְּנֵ֤י", "יִשְׂרָאֵל֙", "וְאָמַרְתָּ֣",
            "אֲלֵהֶ֔ם", "כִּ֤י", "תָבֹ֙אוּ֙");
        var clipped = MasoraUnitText.ClipPasuk(original, 1, 7);
        var formatted = clipped.FormattedText;
        formatted.ToString().Should().Be("אֶל־בְּנֵ֤י יִשְׂרָאֵל֙ וְאָֽמַרְתָּ֣ אֲלֵהֶ֔ם כִּ֤י תָבֹ֨אוּ֙");
        formatted.Spans.Should().ContainSingle();
        Letters(formatted).Should().Equal(
            ("בְּ", NiqqudFeatures.ShevaNa),
            ("וְ", NiqqudFeatures.ShevaNa),
            ("בֹ֨", NiqqudFeatures.PashtaPair),
            ("וּ֙", NiqqudFeatures.PashtaPair));
        TikkunKorimTextBuilder.BuildWords([clipped], false).Select(w => w.Text)
            .Should().ContainInOrder("אֶל־בְּנֵ֤י", "וְאָֽמַרְתָּ֣", "תָבֹ֨אוּ֙");
        clipped.Segments[3].Value.Should().Be("וְאָמַרְתָּ֣");
        original.Text.Should().Contain("וְאָמַרְתָּ֣");

        clipped.RecitingSegment = 4;
        var marked = (FormattedString)new PasukMarkerTextConverter().Convert(
            [clipped.FormattedText, "ב", 16d], typeof(FormattedString), null, CultureInfo.InvariantCulture);
        marked.ToString().Should().Be("ב " + formatted);
        Letters(marked).Should().Equal(Letters(formatted));
        marked.Spans.Single(s => s.BackgroundColor != null).Text.Should().Be("וְאָֽמַרְתָּ֣");
    }

    [Fact]
    public void tikkun_shaping_uses_complete_clusters_after_maqaf_and_around_a_qri_note()
    {
        var joined = Verse(115, 2, "אֶל־", "בְּנֵ֤י");
        joined.SegmentIndexOffset = 1;
        var paired = Verse(193, 7, "ויאמרו", "וַיֹּ֙אמֶר֙");
        paired.Segments[0].Type = SegmentType.Ktiv;
        paired.Segments[1].PairedOffset = -1;
        var words = TikkunKorimTextBuilder.BuildWords([joined, paired], false);
        var first = words.Single(w => w.Text == "אֶל־בְּנֵ֤י");
        var qri = words.Single(w => w.Text == "וַיֹּ֨אמֶר֙)");
        TikkunFont.FontFeatures(first.FeatureMask).Select(f => (f.Tag.ToString(), f.Start, f.End))
            .Should().Equal(("ss04", 4u, 7u));
        TikkunFont.FontFeatures(qri.FeatureMask).Select(f => (f.Tag.ToString(), f.Start, f.End))
            .Should().Equal(("ss05", 2u, 6u), ("ss06", 2u, 6u), ("ss06", 9u, 11u));
    }

    [Fact]
    public void a_kadma_with_a_final_pashta_in_combined_taamim_is_not_a_double_pashta()
    {
        var pasuk = Verse(70, 10, "וְי֙וֹם֙");
        pasuk.FormattedText.ToString().Should().Be("וְי֨וֹם֙");
        Letters(pasuk.FormattedText).Should().Equal(("וְ", NiqqudFeatures.ShevaNa));
    }

    [Theory]
    [InlineData(2, 14, "וְשָׁבְתָ֣ה", "וְשָֽׁבְתָ֣ה")]
    [InlineData(3, 8, "וְאָסַפְתָּ֖", "וְאָֽסַפְתָּ֖")]
    public void meteg_is_supplied_by_the_shared_edition(int verse, int offset, string raw, string pointed)
    {
        var pasuk = Verse(115, verse, raw);
        pasuk.SegmentIndexOffset = offset;
        pasuk.FormattedText.ToString().Should().Be(pointed);
        pasuk.Segments.Single().Value.Should().Be(raw);
    }

    [Fact]
    public void sheva_na_and_dagesh_hazak_share_the_same_shin_in_hashviit()
    {
        var pasuk = Verse(115, 4, "וּבַשָּׁנָ֣ה", "הַשְּׁבִיעִ֗ת");
        var reading = NiqqudReading.ForSegment(pasuk, 1);
        reading.Text.Should().Be("הַשְּׁבִיעִ֗ת");
        reading.Ranges.Should().Equal(new NiqqudRange(2, 4, NiqqudFeatures.ShevaNa | NiqqudFeatures.DageshHazak));
    }

    [Fact]
    public void one_qri_tap_keeps_both_pashta_features_and_the_recorded_word_hash()
    {
        var pasuk = Verse(193, 7, "ויאמרו", "וַיֹּ֙אמֶר֙", "אֶל־", "הָעָ֔ם");
        pasuk.Segments[0].Type = SegmentType.Ktiv;
        pasuk.Segments[0].PairedOffset = 1;
        pasuk.Segments[1].PairedOffset = -1;
        pasuk.RecitingSegment = 2;
        var formatted = pasuk.FormattedText;
        formatted.ToString().Should().Be("ויאמרו (קְרִי: וַיֹּ֨אמֶר֙) אֶל־הָעָ֔ם");
        Letters(formatted).Should().Equal(
            ("יֹּ֨", NiqqudFeatures.PashtaPair | NiqqudFeatures.DageshHazak),
            ("ר֙", NiqqudFeatures.PashtaPair));
        var focused = NiqqudReading.ForSegment(pasuk, 1).CreateSpan();
        focused.Text.Should().Be(formatted.Spans.Single(s => s.BackgroundColor != null).Text);
        pasuk.IsSelected = true;
        var selected = pasuk.FormattedText.Spans.Single(s => s.BackgroundColor != null);
        selected.Text.Should().Be(focused.Text);
        selected.FontAttributes.Should().Be(FontAttributes.Bold);
        Letters(pasuk.FormattedText).Should().Equal(Letters(formatted));
        var track = new RecitationTrack(193, "", "",
            "d41de4875504021723dd735ed9e7e3142bd3b38bd888ea29cc7ebab355747e6f", 300, "ready",
            [new(7, 2, "וַיֹּ֙אמֶר֙", 0, 100), new(7, 3, "אֶל־", 100, 200), new(7, 4, "הָעָ֔ם", 200, 300)]);
        track.Matches([pasuk]).Should().BeTrue();
        track.GetWord(7, 2)!.Text.Should().Be("וַיֹּ֙אמֶר֙");
    }

    [Fact]
    public void non_guttural_hataf_qamats_becomes_qamats_qatan_only_in_the_displayed_qri()
    {
        var pasuk = Verse(185, 13, "במותי", "בָּ֣מֳתֵי");
        pasuk.SegmentIndexOffset = 2;
        pasuk.Segments[0].Type = SegmentType.Ktiv;
        pasuk.Segments[1].PairedOffset = -1;
        pasuk.FormattedText.ToString().Should().Be("במותי (קְרִי: בָּ֣מׇתֵי)");
        pasuk.Segments[1].Value.Should().Be("בָּ֣מֳתֵי");
    }

    [Fact]
    public void name_masking_runs_after_corrections_and_preserves_the_source()
    {
        var pasuk = Verse(115, 2, "לַיהוָֽה׃");
        pasuk.SegmentIndexOffset = 17;
        pasuk.FormattedText.ToString().Should().Be("לַֽיהֹוָֽה׃");
        using var masking = DivineNameMasking.Scope(DivineNameMaskingOptions.Disabled with { Enabled = true });
        pasuk.FormattedText.ToString().Should().Be(DivineNameMasking.MaskText("לַֽיהֹוָֽה׃"));
        pasuk.FormattedText.ToString().Should().NotContain("יהֹוָֽה");
        pasuk.Text.Should().Be("לַיהוָֽה׃");
    }

    [Fact]
    public void selected_decalogue_reading_stays_intact()
    {
        var pasuk = Verse(70, 2, "עֲבָדִֽ֑ים׃");
        pasuk.SegmentIndexOffset = 8;
        pasuk.FormattedText.ToString().Should().Be("עֲבָדִ֑\u034fֽים׃");
        TaamimVariants.Apply(TaamimMode.Elyon);
        pasuk.FormattedText.ToString().Should().Be("עֲבָדִֽים׃");
    }

    [Theory]
    [InlineData("א֑בְ־", "ee3e01@A", "אבְ־")]
    [InlineData("א֑בְ׃", "ee4301@A", "אבְ׃")]
    [InlineData("א֑בְ ׀", "312001@A", "אבְ ׀")]
    public void replacement_can_remove_marks_while_preserving_suffix_and_style(
        string original, string token, string displayed)
    {
        var reading = NiqqudReading.Decode(original, token);
        reading.Text.Should().Be(displayed);
        reading.Ranges.Should().Equal(new NiqqudRange(1, 2, NiqqudFeatures.ShevaNa));
    }

    [Theory]
    [InlineData("")]
    [InlineData("ee3e")]
    [InlineData("ee431@A")]
    [InlineData("EE3E1@A")]
    [InlineData("ee3e8@A")]
    [InlineData("ee3e1@")]
    [InlineData("ee3e01@1ָ")]
    [InlineData("ee3e01@aָ")]
    [InlineData("ee3e01@Aב")]
    [InlineData("ee3e01@A־")]
    [InlineData("ee3e01@A׀")]
    [InlineData("ee3e01@A׃")]
    [InlineData("ee3e01@AA")]
    [InlineData("ee3e@BA")]
    [InlineData("ee3e@C")]
    [InlineData("ee3e0001@A")]
    [InlineData("ee3e1@A")]
    [InlineData("ee3e02@A")]
    [InlineData("ee3e4@A֨")]
    [InlineData("ee3e44@A֨")]
    [InlineData("ee3e44@A֙B֨")]
    public void bad_coordinates_features_and_suffix_mismatches_keep_original(string token)
    {
        NiqqudReading.Decode("א֑בְ־", token).Should().Be(new NiqqudReading("א֑בְ־"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("[")]
    [InlineData("""{"version":2,"chapters":[["bad"]]}""")]
    [InlineData("""{"version":1}""")]
    public void unrecognized_resource_falls_back_to_plain_edition(string? contents)
    {
        using var stream = contents == null ? null : new MemoryStream(Encoding.UTF8.GetBytes(contents));
        NiqqudReading.Load(stream).Should().BeEmpty();
    }

    [Fact]
    public void feature_slices_keep_the_text_styles_and_source_span_mapping()
    {
        var formatted = new FormattedString();
        formatted.Spans.Add(new Span { Text = "pre " });
        formatted.Spans.Add(new NiqqudSpan("abcdef",
            [new NiqqudRange(1, 2, NiqqudFeatures.ShevaNa), new NiqqudRange(4, 1, NiqqudFeatures.DageshHazak)])
        {
            FontSize = 18,
            TextColor = Colors.Red
        });

        var slices = NiqqudTextSlices.Create(formatted);

        slices.Text.ToString().Should().Be("pre abcdef");
        slices.SourceSpanIndexes.Should().Equal(0, 1, 1, 1, 1, 1);
        slices.Features.Should().Equal(
            (2, NiqqudFeatures.ShevaNa),
            (4, NiqqudFeatures.DageshHazak));
        slices.Text.Spans[2].Should().BeOfType<NiqqudSpan>().Which.Ranges.Should()
            .Equal(new NiqqudRange(0, 2, NiqqudFeatures.ShevaNa));
        slices.Text.Spans[2].FontSize.Should().Be(18);
        slices.Text.Spans[2].TextColor.Should().Be(Colors.Red);
    }

    [Fact]
    public void boundary_feature_slices_do_not_create_empty_spans()
    {
        var formatted = new FormattedString();
        formatted.Spans.Add(new NiqqudSpan("abc", [new NiqqudRange(0, 1, NiqqudFeatures.ShevaNa)]));

        var slices = NiqqudTextSlices.Create(formatted);

        slices.Text.ToString().Should().Be("abc");
        slices.Text.Spans.Should().HaveCount(2);
        slices.SourceSpanIndexes.Should().Equal(0, 0);
        slices.Features.Should().Equal((0, NiqqudFeatures.ShevaNa));
    }

    [Theory]
    [InlineData(2, 5)]
    [InlineData(-1, 2)]
    [InlineData(0, 0)]
    public void invalid_feature_ranges_fall_back_to_one_unstyled_slice(int start, int length)
    {
        var formatted = new FormattedString();
        formatted.Spans.Add(new NiqqudSpan("abc", [new NiqqudRange(start, length, NiqqudFeatures.ShevaNa)]));

        var slices = NiqqudTextSlices.Create(formatted);

        slices.Text.ToString().Should().Be("abc");
        slices.Text.Spans.Should().HaveCount(1);
        slices.SourceSpanIndexes.Should().Equal(0);
        slices.Features.Should().BeEmpty();
    }

    [Fact]
    public void has_features_requires_a_nonempty_niqqud_range()
    {
        var plain = new FormattedString();
        plain.Spans.Add(new Span { Text = "abc" });
        var withoutRanges = new FormattedString();
        withoutRanges.Spans.Add(new NiqqudSpan("abc", null));
        var emptyRanges = new FormattedString();
        emptyRanges.Spans.Add(new NiqqudSpan("abc", []));
        var withRange = new FormattedString();
        withRange.Spans.Add(new NiqqudSpan("abc", [new NiqqudRange(0, 1, NiqqudFeatures.ShevaNa)]));

        NiqqudTextSlices.HasFeatures(plain).Should().BeFalse();
        NiqqudTextSlices.HasFeatures(withoutRanges).Should().BeFalse();
        NiqqudTextSlices.HasFeatures(emptyRanges).Should().BeFalse();
        NiqqudTextSlices.HasFeatures(withRange).Should().BeTrue();
    }

    [Fact]
    public void featureless_or_empty_niqqud_spans_fall_back_to_one_unstyled_slice()
    {
        foreach (var span in new Span[]
        {
            new Span(),
            new NiqqudSpan("abc", null),
            new NiqqudSpan("abc", []),
            new NiqqudSpan("", [new NiqqudRange(0, 1, NiqqudFeatures.ShevaNa)]),
        })
        {
            var formatted = new FormattedString();
            formatted.Spans.Add(span);

            var slices = NiqqudTextSlices.Create(formatted);

            slices.Text.ToString().Should().Be(span.Text ?? string.Empty);
            slices.Text.Spans.Should().HaveCount(span.Text?.Length > 0 ? 1 : 0);
            slices.Features.Should().BeEmpty();
        }
    }
}
