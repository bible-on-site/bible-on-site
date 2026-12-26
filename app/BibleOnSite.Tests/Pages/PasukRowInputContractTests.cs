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

    [Fact]
    public void WindowsItemInvocation_UsesTheExactInvokedRowAndOnlyAnAttachedView()
    {
        var source = ReadAppSource("Platforms", "Windows", "ReaderItemsViewKeyboard.cs");
        var start = source.IndexOf("private void OnItemInvoked", StringComparison.Ordinal);
        var end = source.IndexOf("private void OnKeyDown", StringComparison.Ordinal);
        start.Should().BeGreaterThanOrEqualTo(0);
        end.Should().BeGreaterThan(start);
        var method = source[start..end];

        method.Should().NotContain("?? ItemAtCurrentIndex()",
            "a UIA invoke whose row payload cannot be resolved must not activate whichever row happens to be current");
        method.Should().Contain("ReferenceEquals(_itemsView, sender)");
        method.Should().Contain("ReferenceEquals(invokedView.Handler?.PlatformView, sender)",
            "the deferred activation must be dropped if the collection handler was rebound before the dispatcher ran");
    }

    [Fact]
    public void PerekContainerRows_PassTheirExactPasukOnlyWhenActionable()
    {
        var source = ReadAppSource("Pages", "PerekPage.xaml.cs");

        source.Should().Contain("item is PasukDisplayItem { Pasuk: not null } row ? row.Pasuk : null",
            "container invocation must carry the row's exact logical pasuk instead of resolving a bare number against whatever perek is current later");
    }

    [Fact]
    public void NativeRowButton_FillsTheItemContainerSoPointerInputCannotHitContainerChrome()
    {
        var source = ReadAppSource("Platforms", "Windows", "Handlers", "NativeRowButton.cs");

        source.Should().Contain("HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment.Stretch");
        source.Should().Contain("VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Stretch",
            "WinUI ItemContainer invocation is trigger-blind; filling the container keeps pointer taps on the row Button's ordinary pointer path");
    }

    [Fact]
    public void NativeRowButton_MarksOnlyTheSynchronousPointerReleaseClickAsPointerDriven()
    {
        var buttonSource = ReadAppSource("Platforms", "Windows", "Handlers", "NativeRowButton.cs");
        var handlerSource = ReadAppSource("Platforms", "Windows", "Handlers", "TappableViewHandler.cs");

        buttonSource.Should().Contain("protected override void OnPointerReleased",
            "WinUI raises a pointer Click synchronously inside ButtonBase.OnPointerReleased");
        buttonSource.Should().Contain("IsPointerClickActivation = false;",
            "the pointer provenance window closes before later keyboard or UIA clicks can inherit it");
        handlerSource.Should().Contain("sender is NativeRowButton.PointerClickButton { IsPointerClickActivation: true }");
        handlerSource.Should().NotContain("_pendingPointerPressCount",
            "a press counter can outlive a canceled gesture and misroute the next keyboard/UIA activation");
    }

    [Fact]
    public void PenBarrelState_IsTrackedPerPointerDeviceType()
    {
        var source = ReadAppSource("Platforms", "Windows", "Handlers", "TappableViewHandler.cs");

        source.Should().Contain("_penBarrelPressByDevice[e.Pointer.PointerDeviceType]");
        source.Should().Contain("_penBarrelPressByDevice.TryGetValue(e.PointerDeviceType",
            "a concurrent touch press must not overwrite the pen barrel state that its own RightTapped later reads");
    }

    private static string ReadAppSource(params string[] parts) =>
        File.ReadAllText(Path.Join(new[] { AppRoot }.Concat(parts).ToArray()));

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
