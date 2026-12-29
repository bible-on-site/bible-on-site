using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using FluentAssertions;

namespace BibleOnSite.Tests.Controls;

/// <summary>
/// Source-level contract for the shared action hierarchy (#3454): app buttons
/// converge on <see cref="BibleOnSite.Controls.AppButtonStyles"/> — a XAML
/// button may not redeclare the palette or clear the shared font, icon
/// buttons may not undercut the shared touch floors, ghost chrome that
/// intentionally stays transparent must also shed the shared outline, code
/// may not repaint a styled button's palette at runtime, and selected picker
/// rows keep white text on blue.
/// </summary>
public class AppButtonStyleContractTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";

    private static IEnumerable<(string File, XElement Button)> AppButtons()
    {
        foreach (var file in Directory.EnumerateFiles(AppRoot, "*.xaml", SearchOption.AllDirectories))
        {
            var doc = XDocument.Load(file);
            foreach (var button in doc.Descendants(Maui + "Button"))
            {
                yield return (file, button);
            }
        }
    }

    private static string Describe(string file, XElement button) =>
        $"{Path.GetFileName(file)} " +
        (button.Attributes().FirstOrDefault(a => a.Name.LocalName is "Name" or "AutomationId" or "Text")?.Value
            ?? "button");

    [Fact]
    public void InterfaceControlsShareTheFixedSpacingResource()
    {
        var styles = XDocument.Load(Path.Join(AppRoot, "Resources", "Styles", "Styles.xaml"));
        string[] controls = ["Label", "DatePicker", "Editor", "Entry", "Picker",
            "RadioButton", "SearchBar", "SearchHandler", "TimePicker"];
        var implicitStyles = styles.Root!.Elements(Maui + "Style")
            .Where(s => !s.Attributes().Any(a => a.Name.LocalName == "Key"))
            .ToLookup(s => (string?)s.Attribute("TargetType"));
        foreach (var style in controls.Select(control => implicitStyles[control].Single()))
        {
            style.Elements(Maui + "Setter").Should().ContainSingle(s =>
                (string?)s.Attribute("Property") == "CharacterSpacing" &&
                (string?)s.Attribute("Value") == "{x:Static helpers:TextSpacing.Interface}");
        }
    }

    [Fact]
    public void Xaml_buttons_do_not_redeclare_the_shared_palette()
    {
        var offenders = AppButtons()
            .Where(entry => entry.Button.Attribute("BackgroundColor") is not null
                || entry.Button.Attribute("TextColor") is not null)
            .Select(entry => Describe(entry.File, entry.Button))
            .ToList();

        offenders.Should().BeEmpty(
            "button surface and ink come from AppButtonStyles — local colors defeat theme and state handling");
    }

    [Fact]
    public void Icon_buttons_keep_the_shared_touch_target()
    {
        var offenders = AppButtons()
            .Where(entry => entry.Button.Attribute("Style")?.Value is { } style
                && (style.Contains("AppButtonStyles.Icon") || style.Contains("AppButtonStyles.CompactIcon")))
            .Where(entry => entry.Button.Attribute("WidthRequest") is not null
                || entry.Button.Attribute("HeightRequest") is not null)
            .Select(entry => Describe(entry.File, entry.Button))
            .ToList();

        offenders.Should().BeEmpty(
            "Icon/CompactIcon own the 52/44dp sizing — a local size request undercuts the floor");
    }

    [Fact]
    public void Buttons_never_shrink_below_the_compact_floor()
    {
        var sizes = from entry in AppButtons()
                    from attribute in entry.Button.Attributes()
                    where attribute.Name.Namespace == XNamespace.None
                        && attribute.Name.LocalName is "WidthRequest" or "HeightRequest"
                            or "MinimumWidthRequest" or "MinimumHeightRequest"
                    let size = ParseLiteralSize(attribute.Value)
                    where size.HasValue
                    select (entry.File, entry.Button, attribute.Name.LocalName, Size: size.GetValueOrDefault());

        foreach (var (file, button, name, size) in sizes)
        {
            size.Should().BeGreaterThanOrEqualTo(44,
                $"{Describe(file, button)} sets {name} below the shared touch floor");
        }
    }

    private static double? ParseLiteralSize(string value) =>
        double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var size) ? size : null;

    [Fact]
    public void Buttons_do_not_clear_the_shared_font()
    {
        var offenders = AppButtons()
            .Where(entry => entry.Button.Attribute("FontFamily")?.Value.Length == 0)
            .Select(entry => Describe(entry.File, entry.Button))
            .ToList();

        offenders.Should().BeEmpty(
            "an empty FontFamily drops the shared AlHeperekRegular face");
    }

    [Theory]
    [InlineData("App.xaml.cs")]
    [InlineData("Controls/SharedTopBar.cs")]
    [InlineData("Controls/DeferredMediaElement.cs")]
    public void Ghost_buttons_shed_the_shared_outline(string file)
    {
        // A transparent button is intentional ghost chrome — but the implicit
        // Secondary style still rings it with an outline unless the border is
        // explicitly removed.
        var code = File.ReadAllText(Path.Join(AppRoot, file));
        var initializers = Regex.Matches(code, @"new Button\s*\{(?<body>[^{}]*)\}")
            .Select(match => match.Groups["body"].Value)
            .Where(body => body.Contains("Colors.Transparent"))
            .ToList();

        initializers.Should().NotBeEmpty($"{file} should keep its ghost button(s)");
        foreach (var body in initializers)
        {
            body.Should().Contain("BorderWidth = 0",
                $"transparent button in {file} must not wear the shared Secondary outline");
        }
    }

    [Fact]
    public void Windows_font_icons_do_not_scale_as_accessibility_text()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "MauiProgram.cs"));
        code.Should().Contain("LabelHandler.Mapper.AppendToMapping(nameof(ITextStyle.Font)",
            "decorative and indicator glyph Labels must keep fixed vector metrics at 200% Windows text scaling");
        code.Should().Contain("ButtonHandler.Mapper.AppendToMapping(nameof(ITextStyle.Font)",
            "glyph Buttons must keep fixed vector metrics inside their fixed hit targets");
        code.Should().Contain("if (label is Label { FontFamily: \"FluentIcons\" })",
            "only Fluent icon Labels are exempt; readable Labels still follow the user's text scaling preference");
        code.Should().Contain("if (button is Button { FontFamily: \"FluentIcons\" })",
            "only Fluent icon Buttons are exempt; captioned buttons still follow the user's text scaling preference");
        code.Should().NotContain("IsTextScaleFactorEnabled = label is not",
            "the exemption must not re-enable scaling where a readable control explicitly disabled it");
        code.Should().NotContain("IsTextScaleFactorEnabled = button is not",
            "the exemption must not re-enable scaling where a readable control explicitly disabled it");
    }

    [Fact]
    public void ReaderBottomBar_does_not_repaint_the_shared_palette_at_runtime()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml.cs"));

        code.Should().NotContain("SetAppThemeColor(Button.",
            "the active state swaps the shared style instead of overriding the palette");
    }

    [Fact]
    public void ReaderBottomBar_active_articles_keeps_the_compact_icon_face()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml.cs"));

        code.Should().Contain("AppButtonStyles.CompactIconSelected",
            "the active articles icon must keep its FluentIcons glyph and 44dp target — " +
            "the text Selected variant carries AlHeperekRegular and the 48dp floor");
    }

    [Fact]
    public void ReaderBottomBar_active_articles_do_not_disable_the_perushim_switch()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml.cs"));

        code.Should().NotContain("PerushimChevronButton.IsEnabled",
            "ReaderChrome now returns to reading before docking perushim, so articles must not block the switch");
        code.Should().NotContain("_previewPerushim.IsEnabled",
            "the preview dock exposes the same direct articles-to-perushim switch");
    }

    [Theory]
    [InlineData("PerekPickerPopup.xaml")]
    [InlineData("ParashaUnitPickerPopup.xaml")]
    [InlineData("MasoraUnitPickerPopup.xaml")]
    public void Picker_rows_stay_white_text_on_blue_when_selected(string file)
    {
        var doc = XDocument.Load(Path.Join(AppRoot, "Controls", file));
        var selectedStates = doc.Descendants(Maui + "VisualState")
            .Where(state => (string?)state.Attribute("Name") == "Selected")
            .ToList();

        selectedStates.Should().NotBeEmpty("every picker row needs a visible selected state");
        foreach (var setters in selectedStates.Select(state => state.Descendants(Maui + "Setter").ToList()))
        {
            setters.Should().Contain(setter =>
                    (string?)setter.Attribute("Property") == "BackgroundColor"
                    && ((string?)setter.Attribute("Value") ?? "").Contains("Primary"),
                "a selected row fills with the Primary blue");
            setters.Should().Contain(setter =>
                    ((string?)setter.Attribute("Property") ?? "").EndsWith("TextColor")
                    && (string?)setter.Attribute("Value") == "White",
                "a selected row keeps white text for contrast");
        }
    }

    [Theory]
    [InlineData("AppDialogAction", "AppButtonStyles.Primary")]
    [InlineData("AppDialogCancelAction", "AppButtonStyles.Secondary")]
    [InlineData("AppDialogDestructiveAction", "AppButtonStyles.Destructive")]
    public void Dialog_actions_build_on_the_shared_styles(string key, string basedOn)
    {
        var doc = XDocument.Load(Path.Join(AppRoot, "Controls", "AppDialogPopup.xaml"));
        var style = doc.Descendants(Maui + "Style")
            .Single(element => (string?)element.Attribute(XNamespace.Get("http://schemas.microsoft.com/winfx/2009/xaml") + "Key") == key);

        ((string?)style.Attribute("BasedOn")).Should().Contain(basedOn,
            $"dialog action '{key}' must inherit the shared {basedOn} role");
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
