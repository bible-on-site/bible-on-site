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
        var invalidTokens = FindInvalidPlatformTokens(AppRoot);

        invalidTokens.Should().BeEmpty(
            "MAUI silently ignores unknown case-sensitive OnPlatform values instead of failing XAML compilation:\n" +
            string.Join("\n", invalidTokens));
    }

    [Fact]
    public void Capped_WinUI_columns_keep_fill_alignment_instead_of_shrink_wrapping_to_center()
    {
        var centeredCaps = FindCappedWinUiCenterAlignments(AppRoot);

        centeredCaps.Should().BeEmpty(
            "a Fill child capped by MaximumWidthRequest is already centered at the capped width; " +
            "an explicit Center alignment measures only desired content width and can collapse the column:\n" +
            string.Join("\n", centeredCaps));
    }

    [Fact]
    public void Invalid_platform_token_scan_reports_unknown_tokens_with_file_line_and_token()
    {
        var root = CreateTempDirectory();
        try
        {
            WriteXaml(root, "invalid.xaml", """
                <ContentView xmlns="http://schemas.microsoft.com/dotnet/2021/maui">
                    <Label>
                        <OnPlatform>
                            <On Platform="Windows" Value="ignored" />
                            <On Platform="WinUI, Android" Value="valid" />
                            <On Platform="winui" Value="wrong case" />
                            <On Value="missing platform" />
                            <On Platform="   " Value="blank platform" />
                        </OnPlatform>
                    </Label>
                </ContentView>
                """);

            var invalidTokens = FindInvalidPlatformTokens(root);

            invalidTokens.Should().HaveCount(2);
            invalidTokens.Should().Contain(item => item.Contains("invalid.xaml") && item.EndsWith("-> Windows"));
            invalidTokens.Should().Contain(item => item.Contains("invalid.xaml") && item.EndsWith("-> winui"));
            invalidTokens.Should().NotContain(item => item.Contains("-> WinUI") || item.Contains("-> Android"));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Capped_column_scan_flags_only_a_fill_default_with_a_winui_center_override()
    {
        var root = CreateTempDirectory();
        try
        {
            WriteXaml(root, "root-horizontal.xaml", """
                <Label.HorizontalOptions xmlns="http://schemas.microsoft.com/dotnet/2021/maui">
                    <OnPlatform Default="Fill" />
                </Label.HorizontalOptions>
                """);
            WriteXaml(root, "scan.xaml", $$"""
                <ContentView xmlns="http://schemas.microsoft.com/dotnet/2021/maui">
                    <Label>{{HorizontalOptions("Fill", "Center")}}</Label>
                    <Label>{{MaximumWidth("Android")}}{{HorizontalOptions("Fill", "Center")}}</Label>
                    <Label>{{MaximumWidth("WinUI")}}<Label.HorizontalOptions /></Label>
                    <Label>{{MaximumWidth("WinUI")}}{{HorizontalOptions("Center", "Center")}}</Label>
                    <Label>{{MaximumWidth("WinUI")}}{{HorizontalOptions("Fill", "Fill")}}</Label>
                    <Label>{{MaximumWidth("WinUI")}}{{HorizontalOptions("Fill", "Center")}}</Label>
                </ContentView>
                """);

            var centeredCaps = FindCappedWinUiCenterAlignments(root);

            var finding = centeredCaps.Should().ContainSingle().Which;
            finding.Should().Contain("scan.xaml");
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Theory]
    [InlineData("WinUI", "WinUI", true)]
    [InlineData("Android, WinUI", "WinUI", true)]
    [InlineData(" WinUI ", "WinUI", true)]
    [InlineData("winui", "WinUI", false)]
    [InlineData("Windows", "WinUI", false)]
    [InlineData(null, "WinUI", false)]
    public void HasPlatformToken_matches_comma_separated_values_case_sensitively(
        string? platform,
        string expected,
        bool matches)
    {
        var platformAttribute = platform == null ? string.Empty : $" Platform=\"{platform}\"";
        var on = XElement.Parse($"<On{platformAttribute} Value=\"Center\" />");

        HasPlatformToken(on, expected).Should().Be(matches);
    }

    [Theory]
    [InlineData("WinUI", true)]
    [InlineData("Android", false)]
    [InlineData(null, false)]
    public void HasWinUiPlatformToken_requires_a_winui_descendant(string? platform, bool matches)
    {
        var platformAttribute = platform == null ? string.Empty : $" Platform=\"{platform}\"";
        var element = XElement.Parse($"""
            <MaximumWidthRequest xmlns="{Maui.NamespaceName}">
                <OnPlatform>
                    <On{platformAttribute} Value="600" />
                </OnPlatform>
            </MaximumWidthRequest>
            """);

        HasWinUiPlatformToken(element).Should().Be(matches);
    }

    [Fact]
    public void LineNumber_uses_xml_line_info_when_present()
    {
        LineNumber(XElement.Parse("<On />")).Should().Be(0);

        var document = XDocument.Parse("<root>\n  <On />\n</root>", LoadOptions.SetLineInfo);

        LineNumber(document.Root!.Element("On")!).Should().Be(2);
    }

    [Fact]
    public void FindAppRoot_accepts_a_direct_project_child()
    {
        var root = CreateTempDirectory();
        try
        {
            var projectRoot = Directory.CreateDirectory(Path.Join(root, "BibleOnSite"));
            File.WriteAllText(Path.Join(projectRoot.FullName, "BibleOnSite.csproj"), "<Project />");

            FindAppRoot(root).Should().Be(projectRoot.FullName);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void FindAppRoot_accepts_the_project_as_a_sibling_of_build_output()
    {
        var root = CreateTempDirectory();
        try
        {
            var projectRoot = Directory.CreateDirectory(Path.Join(root, "BibleOnSite"));
            File.WriteAllText(Path.Join(projectRoot.FullName, "BibleOnSite.csproj"), "<Project />");
            var outputDirectory = Directory.CreateDirectory(Path.Join(root, "output", "bin", "Debug"));

            FindAppRoot(outputDirectory.FullName).Should().Be(projectRoot.FullName);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void FindAppRoot_throws_when_no_project_exists_above_the_start_directory()
    {
        var root = CreateTempDirectory();
        try
        {
            Action act = () => FindAppRoot(root);

            act.Should().Throw<InvalidOperationException>()
                .WithMessage("*Could not locate BibleOnSite project root*");
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static List<string> FindCappedWinUiCenterAlignments(string root)
    {
        var centeredCaps = new List<string>();

        foreach (var file in Directory.EnumerateFiles(root, "*.xaml", SearchOption.AllDirectories))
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
                    centeredCaps.Add($"  {Path.GetRelativePath(root, file)}:{LineNumber(horizontalOptions)}");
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

    private static List<string> FindInvalidPlatformTokens(string root)
    {
        var invalidTokens = new List<string>();

        foreach (var file in Directory.EnumerateFiles(root, "*.xaml", SearchOption.AllDirectories))
        {
            var document = XDocument.Load(file, LoadOptions.SetLineInfo);
            foreach (var on in document.Descendants(Maui + "On"))
            {
                var platform = (string?)on.Attribute("Platform");
                if (string.IsNullOrWhiteSpace(platform))
                {
                    continue;
                }

                foreach (var token in platform.Split(',')
                             .Select(part => part.Trim())
                             .Where(token => !ValidPlatforms.Contains(token)))
                {
                    invalidTokens.Add(
                        $"  {Path.GetRelativePath(root, file)}:{LineNumber(on)} -> {token}");
                }
            }
        }

        return invalidTokens;
    }

    private static int LineNumber(XElement element)
    {
        var info = (IXmlLineInfo)element;
        return info.HasLineInfo() ? info.LineNumber : 0;
    }

    private static string FindAppRoot() => FindAppRoot(AppContext.BaseDirectory);

    private static string FindAppRoot(string startDirectory)
    {
        var dir = startDirectory;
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
            "Could not locate BibleOnSite project root from " + startDirectory);
    }

    private static string CreateTempDirectory()
    {
        var root = Path.Join(Path.GetTempPath(), "xaml-platform-token-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        return root;
    }

    private static string MaximumWidth(string platform) =>
        $"""
        <Label.MaximumWidthRequest>
            <OnPlatform><On Platform="{platform}" Value="600" /></OnPlatform>
        </Label.MaximumWidthRequest>
        """;

    private static string HorizontalOptions(string defaultAlignment, string winUiAlignment) =>
        $"""
        <Label.HorizontalOptions>
            <OnPlatform Default="{defaultAlignment}"><On Platform="WinUI" Value="{winUiAlignment}" /></OnPlatform>
        </Label.HorizontalOptions>
        """;

    private static void WriteXaml(string root, string relativePath, string content)
    {
        var path = Path.Join(root, relativePath);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }
}
