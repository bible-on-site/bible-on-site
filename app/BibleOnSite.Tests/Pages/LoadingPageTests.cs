using BibleOnSite.Helpers;
using FluentAssertions;

namespace BibleOnSite.Tests.Pages;

public class LoadingPageTests
{
    [Fact]
    public async Task StartupNavigationGate_OpensReaderWhileApiRefreshesArePending()
    {
        var perekLoad = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var starterCacheLoad = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var moedCacheLoad = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var starterRefresh = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var moedRefresh = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var refreshesStarted = 0;

        var navigationGate = StartupRefreshGate.StartAfterLocalSnapshotsAsync(
            perekLoad.Task,
            starterCacheLoad.Task,
            moedCacheLoad.Task,
            () =>
            {
                refreshesStarted += 1;
                return starterRefresh.Task;
            },
            () =>
            {
                refreshesStarted += 1;
                return moedRefresh.Task;
            });

        refreshesStarted.Should().Be(0, "network refreshes wait for the local snapshots");

        perekLoad.SetResult();
        starterCacheLoad.SetResult(false);
        moedCacheLoad.SetResult(false);
        await navigationGate.WaitAsync(TimeSpan.FromSeconds(1));

        navigationGate.IsCompletedSuccessfully.Should().BeTrue(
            "the reader navigation statement after this gate must not wait for either startup API request");
        refreshesStarted.Should().Be(2);
        starterRefresh.Task.IsCompleted.Should().BeFalse();
        moedRefresh.Task.IsCompleted.Should().BeFalse();

        starterRefresh.SetResult();
        moedRefresh.SetResult();
        await Task.WhenAll(starterRefresh.Task, moedRefresh.Task);
    }
}
