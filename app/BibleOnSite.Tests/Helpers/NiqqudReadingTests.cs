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
}
