using BibleOnSite.Helpers;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

public class NativeObserverLeaseTests
{
    private sealed class CountedDisposable(Action dispose) : IDisposable
    {
        public int DisposeCount { get; private set; }

        public void Dispose()
        {
            DisposeCount++;
            dispose();
        }
    }

    [Fact]
    public void ensure_attached_reuses_the_observer_while_the_native_target_is_the_same()
    {
        var target = new object();
        object? currentTarget = target;
        var attaches = 0;
        var lease = new NativeObserverLease(() => currentTarget, () =>
        {
            attaches++;
            return new CountedDisposable(() => { });
        });

        lease.EnsureAttached();
        lease.EnsureAttached();

        lease.IsAttached.Should().BeTrue();
        attaches.Should().Be(1, "the subscription is already bound to that exact native object");
    }

    [Fact]
    public void ensure_attached_disposes_and_rearms_when_the_native_target_is_recreated()
    {
        var firstTarget = new object();
        var replacementTarget = new object();
        object? currentTarget = firstTarget;
        var first = new CountedDisposable(() => { });
        var replacement = new CountedDisposable(() => { });
        var observers = new Queue<IDisposable>([first, replacement]);
        var lease = new NativeObserverLease(() => currentTarget, () => observers.Dequeue());

        lease.EnsureAttached();
        currentTarget = replacementTarget;
        lease.EnsureAttached();

        first.DisposeCount.Should().Be(1, "the old native subscription must not remain armed");
        replacement.DisposeCount.Should().Be(0);
        lease.IsAttached.Should().BeTrue();

        lease.EnsureAttached();
        first.DisposeCount.Should().Be(1, "an already re-armed observer is not churned");
        replacement.DisposeCount.Should().Be(0);
    }

    [Fact]
    public void a_missing_native_target_drops_the_stale_subscription()
    {
        object? currentTarget = new object();
        var observer = new CountedDisposable(() => { });
        var lease = new NativeObserverLease(() => currentTarget, () => observer);
        lease.EnsureAttached();

        currentTarget = null;
        lease.EnsureAttached();

        observer.DisposeCount.Should().Be(1);
        lease.IsAttached.Should().BeFalse();
    }

    [Fact]
    public void a_null_observer_does_not_latch_the_target_so_the_next_pass_retries()
    {
        var target = new object();
        object? currentTarget = target;
        var observer = new CountedDisposable(() => { });
        var attempts = 0;
        var lease = new NativeObserverLease(() => currentTarget, () =>
        {
            attempts++;
            return attempts == 1 ? null : observer;
        });

        lease.EnsureAttached();
        lease.IsAttached.Should().BeFalse();
        lease.EnsureAttached();

        attempts.Should().Be(2, "the first native layout pass can precede its scroll child");
        lease.IsAttached.Should().BeTrue();
    }

    [Fact]
    public void dispose_is_idempotent()
    {
        object? currentTarget = new object();
        var observer = new CountedDisposable(() => { });
        var lease = new NativeObserverLease(() => currentTarget, () => observer);
        lease.EnsureAttached();

        lease.Dispose();
        lease.Dispose();

        observer.DisposeCount.Should().Be(1);
        lease.IsAttached.Should().BeFalse();
    }
}
