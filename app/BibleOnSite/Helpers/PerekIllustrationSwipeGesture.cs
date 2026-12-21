namespace BibleOnSite.Helpers;

/// <summary>
/// Axis-locked swipe recognition for the nested perek illustration gallery.
/// The tracker owns only direction math; platform code owns hit-testing and dispatch.
/// </summary>
internal sealed class PerekIllustrationSwipeGesture
{
    private float _startX;
    private float _startY;
    private float _directionSlop;
    private bool _directionDecided;

    public bool IsHorizontal { get; private set; }

    /// <summary>Undecided and horizontal moves belong to the gallery gesture; vertical moves resume native scrolling.</summary>
    public bool ShouldConsumeMove => !_directionDecided || IsHorizontal;

    public void Begin(float x, float y, float directionSlop)
    {
        _startX = x;
        _startY = y;
        _directionSlop = directionSlop;
        _directionDecided = false;
        IsHorizontal = false;
    }

    public void Move(float x, float y)
    {
        if (_directionDecided)
        {
            return;
        }
        var deltaX = Math.Abs(x - _startX);
        var deltaY = Math.Abs(y - _startY);
        if (Math.Max(deltaX, deltaY) >= _directionSlop)
        {
            _directionDecided = true;
            IsHorizontal = deltaX > deltaY;
        }
    }

    /// <summary>
    /// Completes a Hebrew-flow horizontal swipe: right-to-left advances (+1),
    /// left-to-right returns (-1). Vertical, short and cancelled gestures return null.
    /// </summary>
    public int? End(float x, float stepThreshold)
    {
        var direction = IsHorizontal && Math.Abs(x - _startX) >= stepThreshold
            ? x < _startX ? 1 : -1
            : (int?)null;
        Cancel();
        return direction;
    }

    public void Cancel()
    {
        _directionDecided = false;
        IsHorizontal = false;
    }
}
