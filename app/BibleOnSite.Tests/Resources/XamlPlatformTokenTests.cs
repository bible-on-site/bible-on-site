using System.Xml;
using System.Xml.Linq;

namespace BibleOnSite.Tests.Resources;

/// <summary>
/// MAUI matches XAML OnPlatform names case-sensitively at runtime. A typo such
/// as Windows instead of WinUI is silently ignored, so this repository-wide
/// contract prevents desktop-only layout and visibility rules from going dead.
/// </summary>
public class XamlPlatformTokenTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";

    private static readonly HashSet<string> ValidPlatforms = new(StringComparer.Ordinal)
    {
        "Android",
        "iOS",
        "MacCatalyst",
        "WinUI",
    };

    [Fact]
    public void OnPlatform_uses_only_case_sensitive_platform_names_supported_by_the_app()
    {
        var invalidTokens = FindInvalidPlatformTokens();

        invalidTokens.Should().BeEmpty(
            "MAUI silently ignores unknown case-sensitive OnPlatform values instead of failing XAML compilation:\n" +
            string.Join("\n", invalidTokens));
    }

    [Fact]
    public void Capped_WinUI_columns_keep_fill_alignment_instead_of_shrink_wrapping_to_center()
    {
        var centeredCaps = FindCappedWinUiCenterAlignments();

        centeredCaps.Should().BeEmpty(
            "a Fill child capped by MaximumWidthRequest is already centered at the capped width; " +
            "an explicit Center alignment measures only desired content width and can collapse the column:\n" +
            string.Join("\n", centeredCaps));
    }

    private static List<string> FindCappedWinUiCenterAlignments()
    {
        var centeredCaps = new List<string>();

        foreach (var file in Directory.EnumerateFiles(AppRoot, "*.xaml", SearchOption.AllDirectories))
        {
            var document = XDocument.Load(file, LoadOptions.SetLineInfo);
            foreach (var horizontalOptions in document.Descendants()
                         .Where(element => element.Name.LocalName.EndsWith(".HorizontalOptions", StringComparison.Ordinal)))
            {
                var owner = horizontalOptions.Parent;
                if (owner == null)
                {
                    continue;
                }

                var ownerName = horizontalOptions.Name.LocalName[..^".HorizontalOptions".Length];
                var maximumWidth = owner.Elements().FirstOrDefault(element =>
                    element.Name.LocalName == $"{ownerName}.MaximumWidthRequest");
                if (maximumWidth == null || !HasWinUiPlatformToken(maximumWidth))
                {
                    continue;
                }

                var onPlatform = horizontalOptions.Element(Maui + "OnPlatform");
                var usesFillDefault = (string?)onPlatform?.Attribute("Default") == "Fill";
                var hasWinUiCenter = onPlatform?.Elements(Maui + "On").Any(on =>
                    HasPlatformToken(on, "WinUI") && (string?)on.Attribute("Value") == "Center") == true;
                if (usesFillDefault && hasWinUiCenter)
                {
                    var line = horizontalOptions is IXmlLineInfo info && info.HasLineInfo() ? info.LineNumber : 0;
                    centeredCaps.Add($"  {Path.GetRelativePath(AppRoot, file)}:{line}");
                }
            }
        }

        return centeredCaps;
    }

    private static bool HasWinUiPlatformToken(XElement element) =>
        element.Descendants(Maui + "On").Any(on => HasPlatformToken(on, "WinUI"));

    private static bool HasPlatformToken(XElement on, string expected) =>
        ((string?)on.Attribute("Platform"))?
            .Split(',')
            .Select(part => part.Trim())
            .Contains(expected, StringComparer.Ordinal) == true;

    private static List<string> FindInvalidPlatformTokens()
    {
        var invalidTokens = new List<string>();

        foreach (var file in Directory.EnumerateFiles(AppRoot, "*.xaml", SearchOption.AllDirectories))
        {
            var document = XDocument.Load(file, LoadOptions.SetLineInfo);
            foreach (var on in document.Descendants(Maui + "On"))
            {
                var platform = (string?)on.Attribute("Platform");
                if (string.IsNullOrWhiteSpace(platform))
                {
                    continue;
                }

                foreach (var token in platform.Split(',').Select(part => part.Trim()))
                {
                    if (!ValidPlatforms.Contains(token))
                    {
                        var line = on is IXmlLineInfo info && info.HasLineInfo() ? info.LineNumber : 0;
                        invalidTokens.Add(
                            $"  {Path.GetRelativePath(AppRoot, file)}:{line} -> {token}");
                    }
                }
            }
        }

        return invalidTokens;
    }

    private static string FindAppRoot()
    {
        var dir = AppContext.BaseDirectory;
        while (dir != null)
        {
            var candidate = Path.Join(dir, "BibleOnSite");
            if (Directory.Exists(candidate) && File.Exists(Path.Join(candidate, "BibleOnSite.csproj")))
            {
                return candidate;
            }

            var siblingCandidate = Path.Join(Path.GetDirectoryName(dir)!, "BibleOnSite");
            if (Directory.Exists(siblingCandidate) && File.Exists(Path.Join(siblingCandidate, "BibleOnSite.csproj")))
            {
                return siblingCandidate;
            }

            dir = Path.GetDirectoryName(dir);
        }

        throw new InvalidOperationException(
            "Could not locate BibleOnSite project root from " + AppContext.BaseDirectory);
    }
}
