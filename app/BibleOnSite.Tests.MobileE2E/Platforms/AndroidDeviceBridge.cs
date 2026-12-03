using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;

namespace BibleOnSite.Tests.MobileE2E.Platforms;

/// <summary>
/// Closed adb verbs used by Android integration scenarios. The Firebase emulator controls (#3185)
/// launch the app with the emulator endpoint as an intent extra and prune the
/// persisted marker file so a later scenario's launches resolve local-only
/// again. Mirrors DeviceTransportRecovery's closed-argv spawn discipline —
/// device-side arguments come from suite-owned constants or validated values.
/// </summary>
internal static class AndroidDeviceBridge
{
    private const int ShellTimeoutMs = 15_000;
    private const string PackageId = "com.tanah.daily929";

    /// <summary>The resolved MAIN/LAUNCHER component, e.g.
    /// <c>com.tanah.daily929/crc64….MainActivity</c>. MAUI rewrites the
    /// managed class name into a crc64 stub, so the component is discovered
    /// rather than hardcoded.</summary>
    public static string LauncherComponent()
    {
        var output = Run("shell", "cmd", "package", "resolve-activity", "--brief", PackageId);
        var component = output?
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .LastOrDefault(line => line.Contains('/'));
        if (component is null)
        {
            throw new InvalidOperationException(
                $"Could not resolve the launcher activity for {PackageId}: {output ?? "<no output>"}");
        }
        return component;
    }

    /// <summary>Cold-starts the app bound to the emulator endpoint. Loopback
    /// targets ride the intent extra
    /// <see cref="BibleOnSite.Services.FirebaseEmulatorEndpoint.EnvironmentVariable"/>,
    /// which MainActivity persists for later activateApp relaunches. A
    /// non-local target — a physical device reaching a dev-machine emulator
    /// over LAN — cannot use that channel: the exported activity rejects
    /// non-loopback extras, so the suite writes the persisted marker through
    /// run-as instead and cold-starts so the marker resolves.</summary>
    public static void StartWithEmulatorEndpoint(string component, string deviceEndpoint)
    {
        var endpoint = BibleOnSite.Services.FirebaseEmulatorEndpoint.Parse(deviceEndpoint)
            ?? throw new InvalidOperationException(
                $"Malformed emulator endpoint for launch: {deviceEndpoint}");
        if (!BibleOnSite.Services.FirebaseEmulatorEndpoint.IsLoopbackHost(endpoint.Host))
        {
            WriteEmulatorMarker(deviceEndpoint);
            var started = Run("shell", "am", "start", "-n", component);
            if (started is null || started.Contains("Error", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    $"Launching {component} for a LAN emulator endpoint failed: {started ?? "<no output>"}");
            }
            return;
        }
        var output = Run("shell", "am", "start", "-n", component,
            "--es", BibleOnSite.Services.FirebaseEmulatorEndpoint.EnvironmentVariable, deviceEndpoint);
        if (output is null || output.Contains("Error", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                $"Launching {component} with the emulator endpoint failed: {output ?? "<no output>"}");
        }
    }

    /// <summary>Writes the endpoint marker straight into the app's private
    /// files — the non-local channel the endpoint contract reserves for
    /// targets the exported intent extra must not carry.</summary>
    private static void WriteEmulatorMarker(string deviceEndpoint)
    {
        // adb re-joins "shell" argv into a single command line for the
        // device's shell, so the sh -c script must arrive as one quoted
        // word — sent bare, the outer shell consumes the redirect before
        // run-as and the marker is never written. The endpoint is
        // whitelisted to the host/port alphabet first, so nothing inside
        // the quotes can still break out or expand.
        if (deviceEndpoint.Any(c =>
            !(char.IsLetterOrDigit(c) || c is '.' or '-' or ':' or '[' or ']' or '_')))
        {
            throw new InvalidOperationException(
                $"Emulator endpoint cannot be shell-quoted into the marker write: {deviceEndpoint}");
        }
        var write = Run("shell", "run-as", PackageId, "sh", "-c",
            $"\"printf '%s' '{deviceEndpoint}' > files/firebase-emulator\"");
        if (write is null)
        {
            throw new InvalidOperationException(
                $"Writing the emulator marker for {deviceEndpoint} timed out — the LAN channel is unbound.");
        }
        // A discarded result cannot prove the write landed: read the marker
        // back — the only check that also catches a redirect the outer
        // shell swallowed while run-as still exited cleanly.
        var persisted = Run("shell", "run-as", PackageId, "cat", "files/firebase-emulator");
        if (persisted != deviceEndpoint)
        {
            throw new InvalidOperationException(
                $"Emulator marker did not persist '{deviceEndpoint}' through run-as " +
                $"(read back: {persisted?.Trim() ?? "<no output>"}).");
        }
    }

    /// <summary>Removes the persisted endpoint marker so the next cold start
    /// resolves local-only again. run-as is available because the e2e APK is
    /// a debuggable build.</summary>
    public static void RemoveEmulatorMarker() =>
        Run("shell", "run-as", PackageId, "rm", "-f", "files/firebase-emulator");

    /// <summary>Concatenated shared_prefs content — proof that an offline
    /// preference write persisted locally while the cloud document could not
    /// move.</summary>
    public static string? SharedPreferencesDump() =>
        Run("shell", "run-as", PackageId, "sh", "-c", "'cat shared_prefs/*.xml 2>/dev/null'");

    /// <summary>Enables motion for one reader scenario and restores the device setting.</summary>
    public static void WithReaderAnimations(string deviceId, Action scenario)
    {
        const string setting = "animator_duration_scale";
        var original = ReadScale();
        if (original == "null")
        {
            scenario();
            return;
        }

        if (!float.TryParse(original, NumberStyles.Float, CultureInfo.InvariantCulture, out var scale)
            || !float.IsFinite(scale) || scale < 0)
        {
            throw new InvalidOperationException($"Could not read the Android animator duration scale: '{original}'.");
        }

        if (scale > 0)
        {
            scenario();
            return;
        }

        try
        {
            SetScale("1");
            scenario();
        }
        finally
        {
            SetScale(original!);
        }

        string? ReadScale() => Run("-s", deviceId, "shell", "settings", "get", "global", setting)?.Trim();

        void SetScale(string value)
        {
            Run("-s", deviceId, "shell", "settings", "put", "global", setting, value);
            if (ReadScale() != value)
            {
                throw new InvalidOperationException($"Android did not preserve the requested animator duration scale '{value}'.");
            }
        }
    }

    private static string? Run(params string[] arguments)
    {
        // ArgumentList bypasses shell parsing on the host side entirely.
        var start = new ProcessStartInfo("adb");
        foreach (var argument in arguments)
        {
            start.ArgumentList.Add(argument);
        }
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;
        start.UseShellExecute = false;
        try
        {
            // The static Process.Start(startInfo) shape is Semgrep's
            // command-injection sink; starting an instance is equivalent.
            using var process = new Process { StartInfo = start }; // nosemgrep — closed argv, literal filename, no shell
            process.Start();
            var output = process.StandardOutput.ReadToEndAsync();
            // Drain stderr so a chatty process cannot stall on a full pipe.
            var error = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(ShellTimeoutMs))
            {
                process.Kill(entireProcessTree: true);
                return null;
            }
            return process.ExitCode == 0 ? output.Result : $"{output.Result}{error.Result}";
        }
        catch (Exception exception) when (exception is Win32Exception
            or InvalidOperationException or ObjectDisposedException
            or IOException or NotSupportedException or AggregateException)
        {
            return null;
        }
    }
}
