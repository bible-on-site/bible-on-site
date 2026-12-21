using BibleOnSite.Helpers;
using BibleOnSite.Pages;
using BibleOnSite.Services;

namespace BibleOnSite;

#pragma warning disable S2333 // The Shell is shared with its XAML and other code-behind partial.
public partial class AppShell
#pragma warning restore S2333
{
    private bool _homeUxLinksSubscribed;
    private bool _homeUxLinkNavigationPending;
    private bool _homeUxContentLoadNavigationQueued;

    private void ConfigureHomeUxLinks()
    {
        SubscribeHomeUxLinks();
        Loaded += (_, _) => SubscribeHomeUxLinks();
        Unloaded += (_, _) =>
        {
            AppLinkHelper.TargetRequested -= OnHomeUxAppLinkRequested;
            _homeUxLinksSubscribed = false;
        };
    }

    private void SubscribeHomeUxLinks()
    {
        if (_homeUxLinksSubscribed) { return; }
        AppLinkHelper.TargetRequested += OnHomeUxAppLinkRequested;
        _homeUxLinksSubscribed = true;
    }

    #pragma warning disable S1172 // The app-link EventHandler requires its sender argument.
    private async void OnHomeUxAppLinkRequested(object? sender, AppLinkHelper.AppLinkTarget target)
    #pragma warning restore S1172
    {
        if (AppLinkHelper.PendingTarget == target)
        {
            await OpenHomeUxAppLinkAsync();
        }
    }

    internal async Task OpenHomeUxAppLinkAsync()
    {
        // The regular reader already owns links while it is in the stack.
        // The home shell covers calendar/search/settings before a reader exists.
        // Null ShellContent means the loading page has not materialized yet.
        if (_homeUxLinkNavigationPending || ReaderContent.Content is null or LoadingPage ||
            !ReferenceEquals(Shell.Current, this) || AppLinkHelper.PendingTarget is null ||
            Navigation.NavigationStack.OfType<PerekPage>().Any())
        {
            return;
        }
        if (ReaderContent.Content is Page { IsLoaded: false } startupContent)
        {
            QueueNavigationWhenStartupContentLoads(startupContent);
            return;
        }
        _homeUxLinkNavigationPending = true;
        try
        {
            await ShellAppNavigator.Instance.GoToQueuedAsync(AppRoutes.CalendarReader);
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
        {
            // If Shell cannot resolve or run the transition, keep the target for the next appearance.
            Console.Error.WriteLine($"[Home] Pending app link could not open: {ex}");
        }
        finally { _homeUxLinkNavigationPending = false; }
    }

    private void QueueNavigationWhenStartupContentLoads(Page startupContent)
    {
        if (_homeUxContentLoadNavigationQueued)
        {
            return;
        }
        _homeUxContentLoadNavigationQueued = true;
        startupContent.Loaded += OnHomeUxStartupContentLoaded;
    }

    private void OnHomeUxStartupContentLoaded(object? sender, EventArgs e)
    {
        if (sender is Page page)
        {
            page.Loaded -= OnHomeUxStartupContentLoaded;
        }
        _homeUxContentLoadNavigationQueued = false;
        // Loaded is raised while Shell is still completing the content swap;
        // the dispatcher keeps the dependent reader transition behind it.
        _ = Dispatcher.DispatchAsync(OpenHomeUxAppLinkAsync);
    }
}
