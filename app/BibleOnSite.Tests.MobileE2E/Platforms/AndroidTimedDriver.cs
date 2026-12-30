using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Appium.Android;

namespace BibleOnSite.Tests.MobileE2E.Platforms;

// Same Execute funnel as IosSnapshotDriver: per-command timing plus the
// orientation-mutation tracking that lets window/orientation reads stay local.
// Also normalizes UiAutomator2's transient root-AccessibilityNodeInfo timeout
// (reported as W3C unknown error) to WebDriverTimeoutException so existing
// polling loops retry within their unchanged deadlines instead of aborting early.
internal sealed class AndroidTimedDriver : AndroidDriver
{
    public AndroidTimedDriver(Uri server, AppiumOptions options)
        : base(server, options, TimeSpan.FromMinutes(4))
    {
    }

    internal AndroidTimedDriver(ICommandExecutor commandExecutor, AppiumOptions options)
        : base(commandExecutor, options)
    {
    }

    protected override Response? Execute(string driverCommandToExecute, Dictionary<string, object>? parameters)
        => DriverTelemetry.Execute(this, driverCommandToExecute, parameters,
            () => ExecuteWithTimeoutTranslation(driverCommandToExecute, parameters));

    private Response? ExecuteWithTimeoutTranslation(string command, Dictionary<string, object>? parameters)
    {
        try
        {
            return base.Execute(command, parameters);
        }
        catch (UnknownErrorException exception) when (IsTransientAccessibilityRootTimeout(exception))
        {
            throw new WebDriverTimeoutException(exception.Message, exception);
        }
    }

    internal static bool IsTransientAccessibilityRootTimeout(UnknownErrorException exception) =>
        !DeviceSessionDeath.Matches(exception)
        && exception.Message.Contains("Timed out after", StringComparison.OrdinalIgnoreCase)
        && exception.Message.Contains("waiting for the root AccessibilityNodeInfo in the active window",
            StringComparison.OrdinalIgnoreCase);
}
