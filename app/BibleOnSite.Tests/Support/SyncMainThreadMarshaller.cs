using BibleOnSite.ViewModels;

namespace BibleOnSite.Tests.Support;

/// <summary>
/// Synchronous main-thread test double: applies work inline and records how
/// often the background-thread path marshalled it.
/// </summary>
internal sealed class SyncMainThreadMarshaller : IMainThreadMarshaller
{
    public bool IsMainThread { get; set; } = true;

    public int BeginInvokeCount { get; private set; }

    public void BeginInvokeOnMainThread(Action action)
    {
        BeginInvokeCount++;
        action();
    }
}
