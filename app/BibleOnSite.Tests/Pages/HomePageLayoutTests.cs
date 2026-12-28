using System.Xml.Linq;

namespace BibleOnSite.Tests.Pages;

public class HomePageLayoutTests
{
    [Fact]
    public void HomePickerKeepsTheAutomationIdOwnedByItsControl()
    {
        var markup = XDocument.Load(FindHomeMarkup());
        var picker = markup.Descendants().Single(element => element.Name.LocalName == "PerekPickerPopup");
        XNamespace xaml = "http://schemas.microsoft.com/winfx/2009/xaml";
        ((string?)picker.Attribute(xaml + "Name")).Should().Be("HomeIndexPicker");
        picker.Attribute("AutomationId").Should().BeNull("the shared picker already assigns its root automation ID");
    }

    [Fact]
    public void GlobalSearch_announces_its_action_and_windows_shortcut()
    {
        var markup = XDocument.Load(FindHomeMarkup());
        var search = markup.Descendants().Single(element => (string?)element.Attribute("AutomationId") == "HomeGlobalSearch");

        ((string?)search.Attribute("SemanticProperties.Description")).Should().Be("חיפוש בתנ\"ך ובפריטי הניווט באפליקציה");
        ((string?)search.Attribute("ToolTipProperties.Text")).Should().Be("{OnPlatform Default='חיפוש', WinUI='חיפוש (Ctrl+F)'}",
            "desktop shortcut discoverability belongs on the home search entry point (#2766)");
    }

    [Fact]
    public void HomeHonorsTheMasoraOptInWithoutLeavingAnEmptyTileSlot()
    {
        var markupPath = FindHomeMarkup();
        var markup = XDocument.Load(markupPath);
        var masora = markup.Descendants().Single(element => (string?)element.Attribute("AutomationId") == "HomeMasora");
        var tanahpedia = markup.Descendants().Single(element => (string?)element.Attribute("AutomationId") == "HomeTanahpedia");

        masora.Parent.Should().BeSameAs(tanahpedia.Parent);
        ((string?)masora.Attribute("IsVisible")).Should().Be("False", "Masora starts hidden before preferences are applied");
        ((string?)tanahpedia.Attribute("Grid.ColumnSpan")).Should().Be("2", "the remaining tile starts at full width");

        var code = File.ReadAllText(markupPath + ".cs");
        code.Should().ContainAll(
            "PreferencesService.Instance.MasoraMenuEnabled",
            "MasoraTile.IsVisible = showMasora;",
            "Grid.SetColumnSpan(TanahpediaTile, showMasora ? 1 : 2);",
            "PreferencesChanged += OnPreferencesChanged;",
            "PreferencesChanged -= OnPreferencesChanged;");
    }

    private static string FindHomeMarkup()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var path = Path.Join(directory.FullName, "BibleOnSite", "Pages", "HomePage.xaml");
            if (File.Exists(path)) { return path; }
        }
        throw new FileNotFoundException("Could not locate the native HomePage XAML");
    }
}
