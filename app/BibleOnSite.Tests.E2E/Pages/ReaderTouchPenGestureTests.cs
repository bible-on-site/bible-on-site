using System.Drawing;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Definitions;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// Real Windows pen input inside the docked perushim selector. Injected contacts
/// exercise the native manipulation path instead of UIA invocation (#4328).
/// </summary>
[Collection("Offline reader")]
public sealed class ReaderTouchPenGestureTests(OfflineReaderFixture fixture)
{
    [Fact]
    public async Task VerticalPenDrag_ScrollsNestedPerushimWithoutTurningTheSpread()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        (await fixture.WaitForRealizedPasukAsync("בראשית י"))
            .Should().NotBeNull("the gesture test starts from the centered Genesis 10 reader");

        var scale = fixture.WindowScale();
        var desktopLogicalWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideTarget = Math.Min(1320, desktopLogicalWidth - 60);
        wideTarget.Should().BeGreaterThan(1100,
            "the docked perushim scroll evidence must exceed the companion breakpoint");
        await fixture.ResizeLogicalAsync(wideTarget, 840);
        fixture.MoveWindowAsideForNativeInput();
        fixture.ActivateWindow();

        var toggle = await fixture.WaitForVisibleAsync("PerushimChevronButton", TimeSpan.FromSeconds(10));
        toggle.Should().NotBeNull();
        fixture.Invoke(toggle!);
        var perushimList = await fixture.WaitForVisibleAsync("PerushimCollection", TimeSpan.FromSeconds(10));
        perushimList.Should().NotBeNull("the wide window opens perushim as a docked companion");
        if (perushimList!.Patterns.Scroll.TryGetPattern(out var perushimScroll)
            && perushimScroll.VerticallyScrollable.Value)
        {
            // The offline fixture is shared by the collection. Normalize the
            // selector through UIA before measuring the real pen scroll.
            perushimScroll.SetScrollPercent(-1, 0);
            (await fixture.WaitForElementAsync(
                _ => VerticalScrollPercent(perushimList) < 1 ? perushimList : null,
                TimeSpan.FromSeconds(3))).Should().NotBeNull(
                    "the selector can be normalized to its top before the pen input measurement");
        }
        var percentBefore = VerticalScrollPercent(perushimList);

        var rowsBefore = VisiblePerushimRowText(perushimList);
        rowsBefore.Should().NotBeEmpty("the docked selector realizes its rows before the pen scroll");
        var row = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerushCheckBox"))
            .Where(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0
                && fixture.HasCenterInsideWindow(candidate))
            .OrderBy(candidate => candidate.BoundingRectangle.Top)
            .FirstOrDefault();
        row.Should().NotBeNull("a realized perush row is the pen contact target");
        var rowStart = Center(row!.BoundingRectangle);
        fixture.ActivateWindow();

        await WindowsInputInjection.DragPenAsync(
            rowStart,
            new Point(rowStart.X, rowStart.Y - 280));

        var perushimScrolled = await fixture.WaitForElementAsync(
            _ => PerushimScrolledBeyond(perushimList, rowsBefore, percentBefore) ? fixture.MainWindow : null,
            TimeSpan.FromSeconds(6));
        perushimScrolled.Should().NotBeNull(
            "a vertical pen drag inside the docked selector scrolls its rows; the docked pane must not retain bottom-sheet pan dismissal");
        (await fixture.WaitForVisibleAsync("PerushimContentViewport", TimeSpan.FromSeconds(3))).Should().NotBeNull(
            "scrolling the selector vertically does not dismiss the docked companion");
        (await fixture.WaitForRealizedPasukAsync("בראשית י")).Should().NotBeNull(
            "the nested perushim scroll never turns or replaces the reader spread");
    }

    private string[] VisiblePerushimRowText(AutomationElement perushimList)
    {
        var listBounds = perushimList.BoundingRectangle;
        return fixture.MainWindow.FindAllDescendants(fixture.CF.ByControlType(ControlType.Text))
            .Select(candidate => TryReadVisibleText(candidate, listBounds))
            .OfType<VisibleTextRow>()
            .OrderBy(row => row.Bounds.Top)
            .ThenBy(row => row.Bounds.Left)
            .Select(row => row.Name)
            .ToArray();
    }

    private static VisibleTextRow? TryReadVisibleText(AutomationElement candidate, Rectangle containerBounds)
    {
        try
        {
            var bounds = candidate.BoundingRectangle;
            var name = candidate.Name;
            return bounds.Width > 0 && CenterInside(bounds, containerBounds) && !string.IsNullOrWhiteSpace(name)
                ? new VisibleTextRow(name, bounds)
                : null;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            // WinUI can recycle or decompose a raw UIA node while a touch test
            // enumerates the live tree. That node is not evidence either way,
            // and the next polling pass reads the rows that replaced it.
            return null;
        }
    }

    private sealed record VisibleTextRow(string Name, Rectangle Bounds);

    private bool PerushimScrolledBeyond(AutomationElement perushimList, string[] rowsBefore, double? percentBefore)
    {
        if (percentBefore is { } before
            && VerticalScrollPercent(perushimList) is { } after
            && after > before + 1)
        {
            return true;
        }

        return !VisiblePerushimRowText(perushimList).SequenceEqual(rowsBefore);
    }

    private static double? VerticalScrollPercent(AutomationElement list) =>
        list.Patterns.Scroll.TryGetPattern(out var scroll) && scroll.VerticallyScrollable.Value
            ? scroll.VerticalScrollPercent.Value
            : null;

    private static bool CenterInside(Rectangle element, Rectangle container)
    {
        var x = element.Left + element.Width / 2;
        var y = element.Top + element.Height / 2;
        return x >= container.Left && x < container.Right && y >= container.Top && y < container.Bottom;
    }

    private static Point Center(Rectangle bounds) =>
        new(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2);
}
