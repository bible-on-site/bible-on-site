namespace BibleOnSite.Helpers;

/// <summary>
/// Owns one platform observer whose subscription is bound to a specific native
/// object. Every arming pass re-resolves that object: the same target keeps its
/// subscription, a replaced target disposes and re-arms, a missing target drops
/// the stale subscription, and a failed attach remains unlatched so the next
/// lifecycle/layout pass retries.
/// </summary>
internal sealed class NativeObserverLease : IDisposable
{
    private readonly Func<object?> _resolveTarget;
    private readonly Func<IDisposable?> _observe;
    private object? _target;
    private IDisposable? _observer;

    public NativeObserverLease(Func<object?> resolveTarget, Func<IDisposable?> observe)
    {
        _resolveTarget = resolveTarget;
        _observe = observe;
    }

    internal bool IsAttached => _observer is not null;

    public void EnsureAttached()
    {
        var target = _resolveTarget();
        if (target is null)
        {
            Detach();
            return;
        }
        if (_observer is not null && ReferenceEquals(_target, target))
        {
            return;
        }

        Detach();
        var observer = _observe();
        if (observer is null)
        {
            return;
        }
        _observer = observer;
        _target = target;
    }

    public void Dispose() => Detach();

    private void Detach()
    {
        _observer?.Dispose();
        _observer = null;
        _target = null;
    }
}
