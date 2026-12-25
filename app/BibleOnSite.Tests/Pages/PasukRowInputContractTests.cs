using System.Xml.Linq;
using FluentAssertions;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// #2766 slice 3: scripture rows must expose the same keyboard/UIA activation
/// contract as the other desktop rows while preserving double-tap input inside
/// the row content. Touch/pen press-and-hold rides the native button's
/// RightTapped; mouse holds use the Windows host's movement-cancelling timer.
/// </summary>
public class PasukRowInputContractTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Controls = "clr-namespace:BibleOnSite.Controls";
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";

    [Theory]
    [InlineData("PerekPage.xaml", "{Binding PasukNum}")]
    [InlineData("ParashaPage.xaml", "{Binding .}")]
    [InlineData("MasoraPage.xaml", "{Binding .}")]
    [InlineData("MoedPage.xaml", "{Binding .}")]
    public void PasukRows_UseOneActivatableHostWithSecondarySelection(string page, string parameter)
    {
        var doc = XDocument.Load(Path.Join(AppRoot, "Pages", page));
        var row = doc.Descendants(Controls + "TappableView")
            .Single(element => (string?)element.Attribute("Activated") == "OnPasukTapped");

        ((string?)row.Attribute("KeyboardActivated")).Should().Be("OnPasukKeyboardActivated",
            "Enter/Space must open the full focused-pasuk surface instead of the pointer-only preview action");
        ((string?)row.Attribute("CopyActivated")).Should().Be("OnPasukCopyActivated",
            "Ctrl+C on a focused pasuk row must copy canonical scripture text without affecting editable controls");
        ((string?)row.Attribute("SecondaryActivated")).Should().Be("OnPasukRightClicked",
            "Shift+F10/Menu/right-click must reach the same selection handler as pointer input");
        ((string?)row.Attribute("CommandParameter")).Should().Be(parameter);
        ((string?)row.Attribute("AutomationProperties.IsInAccessibleTree")).Should().Be(
            "{OnPlatform iOS=false, MacCatalyst=false, Default=true}",
            "the anonymous iOS/Mac activatable host would otherwise become a nameless accessibility button that hides PasukText");
        row.Descendants(Controls + "ReaderCellBorder").Should().ContainSingle(
            "the native activatable host must preserve the reader card visuals and input chain");

        row.Descendants(Maui + "TapGestureRecognizer")
            .Where(recognizer => (string?)recognizer.Attribute("Tapped") is "OnPasukTapped" or "OnPasukRightClicked")
            .Should().BeEmpty("primary and secondary activation live on TappableView; duplicating them would toggle twice");
        row.Descendants(Maui + "PointerGestureRecognizer").Should().BeEmpty(
            "the native button owns Windows press input; a parallel timer can survive a short click and toggle selection late");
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
