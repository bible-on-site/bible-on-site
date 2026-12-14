namespace BibleOnSite.Helpers;

internal readonly record struct ReaderScrollEdges(bool AtStart, bool AtEnd)
{
    private const double EdgeTolerance = 0.5;

    internal static ReaderScrollEdges? FromOffsets(double offset, double start, double end)
    {
        if (!double.IsFinite(offset) || !double.IsFinite(start) || !double.IsFinite(end))
        {
            return null;
        }

        // A short reading has room for both bars even during native overscroll.
        if (end - start <= EdgeTolerance)
        {
            return new(true, true);
        }
        return new(offset <= start + EdgeTolerance, offset >= end - EdgeTolerance);
    }
}

/// <summary>Reading starts with controls visible; a drag arms idle hiding after release.</summary>
public sealed class ReaderChromeIdleState
{
    internal static string AutomationPinEnvironmentVariable => "BIBLE_E2E_READER_CHROME_PINNED";

    public static long CooldownMilliseconds => 1800;
    // iOS Appium queries can outlive the user-scale cooldown on a loaded CI
    // host; suite launches pin chrome instead of widening interaction budgets.
    private readonly bool _automationPinned =
        Environment.GetEnvironmentVariable(AutomationPinEnvironmentVariable) == "1";
    public bool IsVisible { get; private set; } = true;
    public bool IsDragging { get; private set; }
    public bool HasInteracted { get; private set; }
    private long _lastActivity;

    public void Reset()
    {
        IsVisible = true;
        IsDragging = HasInteracted = false;
        _lastActivity = 0;
    }

    public void Reveal(long now)
    {
        IsVisible = true;
        _lastActivity = now;
    }

    public void DragStarted(long now)
    {
        HasInteracted = IsDragging = true;
        Reveal(now);
    }

    public void DragEnded(long now)
    {
        if (!IsDragging) { return; }
        IsDragging = false;
        _lastActivity = now;
    }

    public void NoteScroll(long now)
    {
        HasInteracted = true;
        Reveal(now);
    }

    public bool Tick(long now, bool keepVisible)
    {
        if (keepVisible || _automationPinned) { Reveal(now); }
        else if (HasInteracted && !IsDragging && now - _lastActivity >= CooldownMilliseconds)
        {
            IsVisible = false;
        }
        return IsVisible;
    }

    internal (bool Toolbar, bool Dock) GetVisibility(ReaderScrollEdges? edges) =>
        !IsVisible && edges is { } readingPosition
            ? (readingPosition.AtStart, readingPosition.AtEnd) : (true, true);
}
