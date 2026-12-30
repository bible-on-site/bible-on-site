using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using HarfBuzzSharp;
using Microsoft.Maui.Graphics;
using HbBuffer = HarfBuzzSharp.Buffer;
using HbFont = HarfBuzzSharp.Font;

namespace BibleOnSite.Helpers;

/// <summary>
/// A complete marked word shaped once in the bundled scripture font. Both
/// layers use those same glyph origins and advances. Al Heperek draws every
/// annotation as a separate GDEF mark glyph (dagesh, shin/sin dots, niqqud,
/// taamim): hiding them never substitutes a different letter glyph or shapes
/// a stripped string (#3685).
/// </summary>
internal sealed record TikkunGlyphRun(
    float Width, float Ascent, float Descent, PathF Bases, PathF Marks,
    IReadOnlyList<TikkunGlyph> Glyphs);

internal sealed record TikkunGlyph(string Name, uint Cluster, float X, float Y, float Advance);

internal static class TikkunFont
{
    private static readonly Lazy<TikkunFontData> Reference = new(LoadReference);

    private static TikkunFontData LoadReference()
    {
        var assembly = typeof(TikkunFont).Assembly;
        using var font = assembly.GetManifestResourceStream("AlHeperekUI-Regular.ttf")!;
        using var outlines = assembly.GetManifestResourceStream("AlHeperekUI-outlines.json")!;
        return Load(font, outlines);
    }

    internal static TikkunFontData Load(Stream font, Stream outlines)
    {
        using var bytes = new MemoryStream();
        font.CopyTo(bytes);
        var fontBytes = bytes.ToArray();
        using var document = JsonDocument.Parse(outlines);
        var root = document.RootElement;
        var fontHash = root.GetProperty("FontSha256").GetString()!;
        if (!string.Equals(Convert.ToHexString(SHA256.HashData(fontBytes)),
            fontHash, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("Regenerate AlHeperekUI-outlines.json for the packaged scripture font.");
        }
        // The asset has a fixed schema. Explicit parsing avoids reflection
        // in trimmed apps and needs no generated serialization declaration.
        return new TikkunFontData(fontHash,
            root.GetProperty("UnitsPerEm").GetInt32(),
            root.GetProperty("Ascent").GetInt32(),
            root.GetProperty("Descent").GetInt32(),
            root.GetProperty("Glyphs").EnumerateArray().Select(glyph =>
                new TikkunGlyphOutline(glyph.GetProperty("Name").GetString()!,
                    ReadCommands(glyph, "Base"), ReadCommands(glyph, "Marks"))).ToArray(),
            fontBytes);
    }

    private static float[] ReadCommands(JsonElement glyph, string layer) =>
        glyph.GetProperty(layer).EnumerateArray().Select(value => value.GetSingle()).ToArray();

    public static TikkunGlyphRun Shape(string markedText, float fontSize) => Shape(markedText, fontSize, 0);

    public static TikkunGlyphRun Shape(string markedText, float fontSize, float letterSpacing) =>
        Shape(markedText, fontSize, letterSpacing, string.Empty);

    // HarfBuzz cluster positions match AddUtf16 offsets. Keep a whole word
    // in one buffer so the contextual spacing also sees adjacent letters.
    internal static Feature[] FontFeatures(string mask)
    {
        if (mask.Length == 0) { return []; }
        var features = new List<Feature>();
        var start = 0;
        while (start < mask.Length)
        {
            var end = start + 1;
            while (end < mask.Length && mask[end] == mask[start]) { end++; }
            var flags = (NiqqudFeatures)(mask[start] - '0');
            if (flags.HasFlag(NiqqudFeatures.ShevaNa))
            {
                features.Add(new(Tag.Parse("ss04"), 1, (uint)start, (uint)end));
            }
            if (flags.HasFlag(NiqqudFeatures.DageshHazak))
            {
                features.Add(new(Tag.Parse("ss05"), 1, (uint)start, (uint)end));
            }
            if (flags.HasFlag(NiqqudFeatures.PashtaPair))
            {
                features.Add(new(Tag.Parse("ss06"), 1, (uint)start, (uint)end));
            }
            start = end;
        }
        return features.ToArray();
    }

    internal static TikkunGlyphRun Shape(string markedText, float fontSize, float letterSpacing, string featureMask)
    {
        var data = Reference.Value;
        // Each shape owns its native handles; cached runs contain managed
        // paths only. A recycled reader never retains native font resources.
        using var blob = CreateFontBlob(data.FontBytes);
        using var face = new Face(blob, 0);
        using var font = new HbFont(face);
        font.SetFunctionsOpenType();
        font.SetScale(data.UnitsPerEm, data.UnitsPerEm);
        using var buffer = new HbBuffer();
        buffer.AddUtf16(markedText);
        buffer.GuessSegmentProperties();
        font.Shape(buffer, FontFeatures(featureMask));

        var scale = fontSize / data.UnitsPerEm;
        var bases = new PathF();
        var marks = new PathF();
        var glyphs = new List<TikkunGlyph>();
        var infos = buffer.GetGlyphInfoSpan();
        var positions = buffer.GetGlyphPositionSpan();
        var advance = 0;
        var gaps = 0;
        for (var i = 0; i < infos.Length; i++)
        {
            // HarfBuzz returns the marked word in visual order. Move whole
            // grapheme clusters so every mark keeps its shaped base offset.
            // The gap belongs between clusters only, never at a word edge.
            if (i > 0 && infos[i].Cluster != infos[i - 1].Cluster)
            {
                gaps++;
            }

            var outline = data.Glyphs[infos[i].Codepoint];
            var position = positions[i];
            var x = (advance + position.XOffset) * scale + gaps * letterSpacing;
            var y = -position.YOffset * scale;
            Append(bases, outline.Base, x, y, scale);
            Append(marks, outline.Marks, x, y, scale);
            glyphs.Add(new TikkunGlyph(outline.Name, infos[i].Cluster, x, y, position.XAdvance * scale));
            advance += position.XAdvance;
        }
        return new TikkunGlyphRun(advance * scale + gaps * letterSpacing,
            data.Ascent * scale, data.Descent * scale, bases, marks, glyphs);
    }

    private static Blob CreateFontBlob(byte[] fontBytes)
    {
        // The HarfBuzzSharp stream adapter leaves the blob pointing at a
        // movable managed array after construction (mono/SkiaSharp#3472), so
        // a later GC can move the font bytes underneath HarfBuzz. Duplicate
        // mode copies the pinned bytes before unpinning.
        var pin = GCHandle.Alloc(fontBytes, GCHandleType.Pinned);
        try
        {
            return new Blob(pin.AddrOfPinnedObject(), fontBytes.Length, MemoryMode.Duplicate);
        }
        finally
        {
            pin.Free();
        }
    }

    internal static void Append(PathF path, float[] commands, float x, float y, float scale)
    {
        var i = 0;
        float X() => x + commands[i++] * scale;
        float Y() => y - commands[i++] * scale;
        while (i < commands.Length)
        {
            switch ((int)commands[i++])
            {
                case 0:
                    path.MoveTo(X(), Y());
                    break;
                case 1:
                    path.LineTo(X(), Y());
                    break;
                case 2:
                    path.QuadTo(X(), Y(), X(), Y());
                    break;
                case 3:
                    path.CurveTo(X(), Y(), X(), Y(), X(), Y());
                    break;
                case 4:
                    path.Close();
                    break;
                default:
                    throw new InvalidDataException("Invalid scripture glyph contour command.");
            }
        }
    }
}

internal sealed record TikkunFontData(string FontSha256, int UnitsPerEm, int Ascent,
    int Descent, TikkunGlyphOutline[] Glyphs, byte[] FontBytes);

internal sealed record TikkunGlyphOutline(string Name, float[] Base, float[] Marks);
