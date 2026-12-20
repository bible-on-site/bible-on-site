using System.Diagnostics;
using System.Runtime.InteropServices;

namespace BibleOnSite.Tests.E2E.Fixtures;

/// <summary>
/// Diagnostics for the OS-level foreground window — UIA focus inside the
/// test app means nothing for key delivery when another process owns the
/// foreground, so failures name that owner explicitly.
/// </summary>
internal static class ForegroundWindowInfo
{
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow(); //NOSONAR — no managed API reports the foreground HWND.

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId); //NOSONAR — HWND→PID mapping has no managed API.

    public static string Describe()
    {
        var window = GetForegroundWindow();
        GetWindowThreadProcessId(window, out var processId);
        try
        {
            using var process = Process.GetProcessById((int)processId);
            return $"{process.ProcessName} ({processId})";
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException)
        {
            return $"pid {processId} (exited)";
        }
    }

    public static int OwnerProcessId()
    {
        GetWindowThreadProcessId(GetForegroundWindow(), out var processId);
        return (int)processId;
    }
}
