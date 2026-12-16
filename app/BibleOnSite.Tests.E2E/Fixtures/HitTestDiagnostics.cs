using System.Drawing;
using System.Runtime.InteropServices;
using FlaUI.Core.Exceptions;

namespace BibleOnSite.Tests.E2E.Fixtures;

internal sealed record HitTestElementDescription(
    string? AutomationId,
    string? Name,
    string? ClassName,
    string? ControlType,
    int? ProcessId,
    string? ProcessName);

internal sealed record HitTestSnapshot(
    Point Point,
    IReadOnlyList<HitTestElementDescription> HitChain,
    string? Error,
    string? ChainError,
    bool HitChainTruncated);

internal sealed record ChapterRowCandidateDiagnostic(
    int Index,
    string? AutomationId,
    string? Name,
    Rectangle? Bounds,
    Point? Center,
    bool CenterInsideWindow,
    bool RenderedAtCenter,
    HitTestSnapshot? HitTest,
    string? GeometryError);

internal sealed record ChapterRowWaitDiagnostic(
    int EvaluationCount,
    bool SearchFinished,
    int CandidateCount,
    Rectangle? WindowBounds,
    string? WindowBoundsError,
    IReadOnlyList<ChapterRowCandidateDiagnostic> Candidates);

internal static class HitTestDiagnostics
{
    private const int MaxTextLength = 120;
    private const int MaxExceptionDepth = 4;

    /// <summary>
    /// Hit-test failures that mean the harness could not prove topmost rendering.
    /// They are retried by the surrounding wait instead of escaping its predicate.
    /// </summary>
    public static bool IsTransientHitTestFailure(Exception exception) =>
        // UIA can deny access to an elevated window covering the target.
        exception is COMException or TimeoutException or ElementNotAvailableException or UnauthorizedAccessException;

    /// <summary>UIA property reads that make geometry unavailable rather than proving visibility.</summary>
    public static bool IsAutomationPropertyFailure(Exception exception) =>
        IsTransientHitTestFailure(exception) || exception is PropertyNotSupportedException;

    public static string DescribeException(Exception exception)
    {
        var parts = new List<string>();
        for (var current = exception; current is not null && parts.Count < MaxExceptionDepth; current = current.InnerException)
        {
            var hresult = current is COMException com ? $" HResult=0x{com.HResult:X8}" : string.Empty;
            parts.Add($"{current.GetType().Name}{hresult}: {Clean(current.Message, 160)}");
        }
        return string.Join(" <- ", parts);
    }

    public static string FormatRectangle(Rectangle? rectangle) => FormatRectangle(rectangle, null);

    public static string FormatRectangle(Rectangle? rectangle, string? error)
    {
        if (rectangle is { } rect)
        {
            return $"{rect.Left},{rect.Top},{rect.Right},{rect.Bottom} ({rect.Width}x{rect.Height})";
        }
        return error is null ? "<unavailable>" : $"<unavailable: {error}>";
    }

    public static string FormatHitTest(HitTestSnapshot snapshot)
    {
        var point = $"({snapshot.Point.X},{snapshot.Point.Y})";
        if (!string.IsNullOrWhiteSpace(snapshot.Error))
        {
            return $"hit-test at={point} error={snapshot.Error}";
        }
        if (snapshot.HitChain.Count == 0)
        {
            return $"hit-test at={point} hit=<none>";
        }

        var chain = string.Join(" > ", snapshot.HitChain.Select(FormatHitElement));
        var chainError = string.IsNullOrWhiteSpace(snapshot.ChainError) ? string.Empty : $" chain-error={snapshot.ChainError}";
        var truncated = snapshot.HitChainTruncated ? " truncated=true" : string.Empty;
        return $"hit-test at={point} chain(topmost-first)=[{chain}]{chainError}{truncated}";
    }

    public static string FormatChapterRowFailureBecause(ChapterRowWaitDiagnostic diagnostic) =>
        "the finished search contains the requested chapter row and the row is visibly clickable; " +
        "row visibility is a geometric/overlay check (another window may cover it). Last probe: " +
        FormatChapterRowWait(diagnostic);

    public static string FormatChapterRowWait(ChapterRowWaitDiagnostic diagnostic)
    {
        var window = $"windowRect={FormatRectangle(diagnostic.WindowBounds, diagnostic.WindowBoundsError)}";
        if (diagnostic.EvaluationCount == 0)
        {
            return $"probes=0; row predicate never completed; {window}";
        }

        var prefix = $"probes={diagnostic.EvaluationCount}; searchFinished={FormatBool(diagnostic.SearchFinished)}; {window}";
        if (!diagnostic.SearchFinished)
        {
            return $"{prefix}; row candidates not evaluated";
        }

        var summary = $"{prefix}; matchingRows={diagnostic.CandidateCount}";
        if (diagnostic.CandidateCount == 0)
        {
            return summary;
        }

        var rows = string.Join("; ", diagnostic.Candidates.Select(FormatChapterRowCandidate));
        var omitted = diagnostic.CandidateCount > diagnostic.Candidates.Count
            ? $"; omittedRows={diagnostic.CandidateCount - diagnostic.Candidates.Count}"
            : string.Empty;
        return $"{summary}; rows=[{rows}]{omitted}";
    }

    private static string FormatChapterRowCandidate(ChapterRowCandidateDiagnostic candidate)
    {
        var center = candidate.Center is { } point ? $"({point.X},{point.Y})" : "<none>";
        var geometryError = string.IsNullOrWhiteSpace(candidate.GeometryError)
            ? string.Empty
            : $" geometryError={candidate.GeometryError}";
        string hitTest;
        if (candidate.HitTest is { } snapshot)
        {
            hitTest = FormatHitTest(snapshot);
        }
        else if (candidate.Bounds is not { Width: > 0, Height: > 0 })
        {
            hitTest = "hit-test=not-run(no-positive-row-bounds)";
        }
        else if (!candidate.CenterInsideWindow)
        {
            hitTest = "hit-test=not-run(center-outside-window)";
        }
        else
        {
            hitTest = "hit-test=not-run";
        }

        return $"#{candidate.Index} name='{Clean(candidate.Name)}' automationId='{Clean(candidate.AutomationId)}' " +
               $"rowRect={FormatRectangle(candidate.Bounds)} center={center} " +
               $"centerInside={FormatBool(candidate.CenterInsideWindow)} renderedAtCenter={FormatBool(candidate.RenderedAtCenter)}" +
               $"{geometryError}; {hitTest}";
    }

    private static string FormatHitElement(HitTestElementDescription element)
    {
        var automationId = string.IsNullOrWhiteSpace(element.AutomationId)
            ? string.Empty
            : $" id='{Clean(element.AutomationId)}'";
        var processId = element.ProcessId?.ToString() ?? "<unavailable>";
        return $"name='{Clean(element.Name)}' class='{Clean(element.ClassName)}' type={Clean(element.ControlType)} " +
               $"pid={processId} process='{Clean(element.ProcessName)}'{automationId}";
    }

    private static string FormatBool(bool value) => value ? "true" : "false";

    private static string Clean(string? value) => Clean(value, MaxTextLength);

    private static string Clean(string? value, int maxLength)
    {
        if (value is null)
        {
            return "<unavailable>";
        }
        var normalized = string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (normalized.Length == 0)
        {
            return "<empty>";
        }
        return normalized.Length <= maxLength ? normalized : normalized[..maxLength] + "...";
    }
}
