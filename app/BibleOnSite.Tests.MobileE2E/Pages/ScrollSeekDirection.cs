namespace BibleOnSite.Tests.MobileE2E.Pages;

/// <summary>
/// Direction state for a bidirectional scroll seek. A repeated visible-node
/// signature since the last turn means the surface is cycling at an edge —
/// Android overscroll stretch can alternate which clipped row is attached —
/// rather than making progress in the current direction.
/// </summary>
internal sealed class ScrollSeekDirection
{
    private readonly HashSet<string> _surfacesSinceTurn = new(StringComparer.Ordinal);
    private bool _scrollingDown = true;

    /// <summary>
    /// A platform observation located the target offscreen, so the seek can
    /// aim directly. The way there may retrace surfaces probed before the
    /// observation; only surfaces after this turn count toward edge detection.
    /// </summary>
    public bool Aim(bool down)
    {
        _scrollingDown = down;
        _surfacesSinceTurn.Clear();
        return _scrollingDown;
    }

    /// <summary>
    /// Records the current surface signature and returns the direction for
    /// the next scroll. The first repeat reverses once; memory resets there
    /// because the way back legitimately retraces earlier visible sequences.
    /// </summary>
    public bool Next(string surface)
    {
        if (_surfacesSinceTurn.Add(surface))
        {
            return _scrollingDown;
        }
        _scrollingDown = !_scrollingDown;
        _surfacesSinceTurn.Clear();
        _surfacesSinceTurn.Add(surface);
        return _scrollingDown;
    }
}
