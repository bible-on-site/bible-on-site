using OpenQA.Selenium;

namespace BibleOnSite.Tests.MobileE2E;

// Appium reports a dead session through its HTTP proxy, not a typed status:
// the instrumentation and logcat streams die together (exit 255) when the
// device drops mid-scenario, and a crashed WebDriverAgent stops answering
// while the session id stays allocated. Startup reports the preinstalled-agent
// launch failure only after Appium stops the XCTest session and releases the
// device connection. Every signature here means Appium already lost the session
// server-side, so a replacement has nothing to race.
// A dropped adb transport is deliberately NOT death — the server-side session
// may still be tearing down, so DeviceTransportLoss keeps it ambiguous.
// Ordinary element-wait timeouts never match. XCUITest's proxy-command timeout
// is different: Appium ends and removes that session before returning it.
internal static class DeviceSessionDeath
{
    private static readonly string[] Signatures =
    [
        "socket hang up",
        "cannot be proxied",
        "could not proxy command",
        "instrumentation process is not running",
        "invalid session id",
        "session is either terminated",
        "econnrefused",
        "connection refused",
        "to webdriveragent",
        "Failed to start the preinstalled WebDriverAgent",
        "The driver did not receive any response from the '",
    ];

    public static bool Matches(Exception exception) =>
        exception is WebDriverException &&
        Signatures.Any(signature => exception.ToString().Contains(signature, StringComparison.OrdinalIgnoreCase));
}
