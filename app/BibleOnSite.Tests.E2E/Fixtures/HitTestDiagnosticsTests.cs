using System.Drawing;
using System.Runtime.InteropServices;
using FlaUI.Core.Exceptions;

namespace BibleOnSite.Tests.E2E.Fixtures;

public class HitTestDiagnosticsTests
{
    [Fact]
    public void ElevatedWindow_DeniedHitAndPropertyReadsDoNotProveVisibility()
    {
        var denied = new UnauthorizedAccessException();

        HitTestDiagnostics.IsTransientHitTestFailure(denied).Should().BeTrue();
        HitTestDiagnostics.IsAutomationPropertyFailure(denied).Should().BeTrue();
        HitTestDiagnostics.DescribeException(denied).Should().Contain("UnauthorizedAccessException");
    }

    [Fact]
    public void IsTransientHitTestFailure_WhenFlaUiWrapsElementNotAvailable_TreatsTheHitTestAsRetryable()
    {
        var inner = new COMException(
            "An event was unable to invoke any of the subscribers",
            unchecked((int)0x80040201));
        var wrapped = new ElementNotAvailableException(inner);

        HitTestDiagnostics.IsTransientHitTestFailure(wrapped).Should().BeTrue();
        HitTestDiagnostics.DescribeException(wrapped).Should()
            .Contain("ElementNotAvailableException")
            .And.Contain("COMException HResult=0x80040201");
    }

    [Fact]
    public void IsTransientHitTestFailure_WithAnUnrelatedHarnessError_DoesNotSwallowIt()
    {
        HitTestDiagnostics.IsTransientHitTestFailure(new InvalidOperationException("harness defect")).Should().BeFalse();
    }

    [Fact]
    public void FormatHitTest_WhenTheProviderFails_IncludesTheWrappedNativeError()
    {
        var inner = new COMException(
            "An event was unable to invoke any of the subscribers",
            unchecked((int)0x80040201));
        var error = HitTestDiagnostics.DescribeException(new ElementNotAvailableException(inner));
        var snapshot = new HitTestSnapshot(new Point(640, 360), [], error, null, false);

        var text = HitTestDiagnostics.FormatHitTest(snapshot);

        text.Should()
            .Contain("hit-test at=(640,360)")
            .And.Contain("error=ElementNotAvailableException")
            .And.Contain("COMException HResult=0x80040201");
    }

    [Fact]
    public void FormatHitTest_WithAForeignWindowHit_ReportsTheTopmostChainAndOwningProcess()
    {
        var snapshot = new HitTestSnapshot(
            new Point(640, 360),
            [
                new HitTestElementDescription(null, "Android Emulator - bos_shots:5552\nportal", "EmulatorContainer", "Pane", 4321, "emulator"),
                new HitTestElementDescription("AppWindow", "BibleOnSite", "WinUI", "Window", 1234, "BibleOnSite"),
            ],
            null,
            null,
            false);

        var text = HitTestDiagnostics.FormatHitTest(snapshot);

        text.Should()
            .Contain("hit-test at=(640,360)")
            .And.Contain("chain(topmost-first)")
            .And.Contain("name='Android Emulator - bos_shots:5552 portal'")
            .And.Contain("class='EmulatorContainer'")
            .And.Contain("pid=4321")
            .And.Contain("process='emulator'")
            .And.Contain("name='BibleOnSite'")
            .And.Contain("id='AppWindow'");
    }

    [Fact]
    public void FormatChapterRowFailureBecause_WithACoveredRow_DistinguishesOverlayFromAMissingSearchResult()
    {
        var hit = new HitTestSnapshot(
            new Point(250, 120),
            [new HitTestElementDescription(null, "Android Emulator - bos_shots:5552", "EmulatorContainer", "Pane", 4321, "emulator")],
            null,
            null,
            false);
        var candidate = new ChapterRowCandidateDiagnostic(
            0,
            "ChapterResult",
            "בראשית י",
            new Rectangle(100, 100, 300, 40),
            new Point(250, 120),
            true,
            false,
            hit,
            null);
        var diagnostic = new ChapterRowWaitDiagnostic(
            430,
            true,
            1,
            new Rectangle(0, 0, 1200, 800),
            null,
            [candidate]);

        var message = HitTestDiagnostics.FormatChapterRowFailureBecause(diagnostic);

        message.Should()
            .Contain("geometric/overlay check")
            .And.Contain("another window may cover it")
            .And.Contain("searchFinished=true")
            .And.Contain("matchingRows=1")
            .And.Contain("windowRect=0,0,1200,800 (1200x800)")
            .And.Contain("centerInside=true")
            .And.Contain("renderedAtCenter=false")
            .And.Contain("Android Emulator - bos_shots:5552")
            .And.Contain("EmulatorContainer");
    }

    [Fact]
    public void FormatChapterRowWait_WhenTheCenterIsOutsideTheWindow_SaysTheHitTestDidNotRun()
    {
        var candidate = new ChapterRowCandidateDiagnostic(
            0,
            null,
            "בראשית י",
            new Rectangle(-500, 100, 300, 40),
            new Point(-350, 120),
            false,
            false,
            null,
            null);
        var diagnostic = new ChapterRowWaitDiagnostic(
            430,
            true,
            1,
            new Rectangle(0, 0, 1200, 800),
            null,
            [candidate]);

        var text = HitTestDiagnostics.FormatChapterRowWait(diagnostic);

        text.Should()
            .Contain("centerInside=false")
            .And.Contain("hit-test=not-run(center-outside-window)");
    }

    [Fact]
    public void FormatChapterRowWait_WhenSearchNeverFinished_DoesNotReportAMissingRow()
    {
        var diagnostic = new ChapterRowWaitDiagnostic(
            450,
            false,
            0,
            new Rectangle(0, 0, 1200, 800),
            null,
            []);

        var text = HitTestDiagnostics.FormatChapterRowWait(diagnostic);

        text.Should()
            .Contain("searchFinished=false")
            .And.Contain("row candidates not evaluated")
            .And.NotContain("matchingRows=0");
    }
}
