using FlaUI.Core.Conditions;
using System.Diagnostics;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Text.Json;
using System.Drawing;
using System.Runtime.InteropServices;
using FlaUI.Core.Input;
using FlaUI.Core.Definitions;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Fixtures;

/// <summary>
/// Fixture that manages the application lifecycle for E2E tests.
/// Starts the MAUI Windows app before tests and ensures cleanup after.
/// Also manages the API server dependency - reuses if running, otherwise starts it.
/// </summary>
public class AppFixture : IAsyncLifetime
{
    protected virtual bool RequiresApi => true;
    protected virtual bool UseLegacyNavigation => false;

    /// <summary>Extra environment variables passed to the launched app —
    /// e2e mode presets the app reads at boot (e.g. BIBLE_E2E_TIKKUN).</summary>
    protected virtual IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [];
    private Application? _app;
    private UIA3Automation? _automation;
    private Process? _appProcess;
    private Process? _targetAppProcess;
    private Process? _apiProcess;
    private StreamWriter? _appLog;
    private Exception? _drainFailure;
    private Task[] _drains = [];
    private readonly CancellationTokenSource _drainStop = new();
    private int _isDisposing;
    private bool _weStartedApi;
    private DateTime _apiStartedAt;

    private const string ApiUrl = "http://localhost:3003";
    private const string WindowsFramework = "net11.0-windows10.0.19041.0";
    private const string WindowsRuntime = "win-x64";
    private const int MaxHitTestChainElements = 8;
    private const int MaxDiagnosticChapterRows = 3;
    private const uint WmKeyDown = 0x0100;
    private const uint WmKeyUp = 0x0101;
    private const uint ExtendedKeyFlag = 1u << 24;
    private const uint PreviousKeyStateFlag = 1u << 30;
    private const uint KeyTransitionFlag = 1u << 31;

    /// <summary>
    /// The FlaUI Application instance for UI automation.
    /// </summary>
    public Application App => _app ?? throw new InvalidOperationException("App not initialized. Call InitializeAsync first.");

    /// <summary>
    /// The real BibleOnSite process the launcher spawned. Retaining this handle
    /// lets scenarios distinguish an app crash from outside desktop interference
    /// and read the exit code even after the process object disappears by id.
    /// </summary>
    public Process TargetAppProcess => _targetAppProcess
        ?? throw new InvalidOperationException("Target app process not initialized. Call InitializeAsync first.");

    /// <summary>
    /// The UIA3 automation instance for finding elements.
    /// </summary>
    public UIA3Automation Automation => _automation ?? throw new InvalidOperationException("Automation not initialized.");

    /// <summary>
    /// Gets the main window of the application. The inner wait stays short so a
    /// transient UIA attach stall is retried by the caller's own budget
    /// (WaitForElementAsync catches the timeout FlaUI wraps it in) instead of
    /// one ElementFromHandle call spending the whole deadline at once.
    /// </summary>
    public Window MainWindow => App.GetMainWindow(Automation, TimeSpan.FromSeconds(2))
        ?? throw new InvalidOperationException("Main window not found within timeout.");

    /// <summary>
    /// Gets the condition factory for building element queries.
    /// </summary>
    public ConditionFactory CF => Automation.ConditionFactory;

    /// <summary>
    /// Path to the API directory (for starting the API server).
    /// From: app\BibleOnSite.Tests.E2E\bin\Debug\net11.0-windows10.0.19041.0\win-x64\
    /// To:   web\api
    /// </summary>
    private static string ApiDirectory
    {
        get
        {
            var baseDir = Path.GetDirectoryName(typeof(AppFixture).Assembly.Location)
                ?? throw new InvalidOperationException("Cannot determine assembly location");
            // Go up 6 levels (win-x64 -> net11.0... -> Debug -> bin -> BibleOnSite.Tests.E2E -> app) then into web/api
            return Path.GetFullPath(Path.Join(baseDir, "..", "..", "..", "..", "..", "..", "web", "api"));
        }
    }

    private static string AppDirectory =>
        Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", ".."));

    /// <summary>
    /// Checks if the API server is running by checking if the port is open.
    /// </summary>
    private static bool IsApiRunning()
    {
        try
        {
            // First check if port is open with TCP
            using var tcpClient = new TcpClient();
            var connectTask = tcpClient.ConnectAsync("127.0.0.1", 3003);
            if (!connectTask.Wait(TimeSpan.FromSeconds(2)))
            {
                Console.WriteLine("API check failed: TCP connection timed out");
                return false;
            }

            if (!tcpClient.Connected)
            {
                Console.WriteLine("API check failed: TCP connection refused");
                return false;
            }

            Console.WriteLine("API is responding on port 3003");
            return true;
        }
        catch (Exception ex)
        {
            var innerMessage = ex.InnerException?.Message ?? ex.Message;
            Console.WriteLine($"API check failed: {innerMessage}");
            return false;
        }
    }

    /// <summary>
    /// Ensures the API server is running. Reuses if already running, otherwise starts it.
    /// </summary>
    private async Task EnsureApiRunningAsync()
    {
        if (IsApiRunning())
        {
            Console.WriteLine("API server already running on port 3003 - reusing");
            _weStartedApi = false;
            return;
        }

        Console.WriteLine($"Starting API server from {ApiDirectory}...");
        _weStartedApi = true;
        _apiStartedAt = DateTime.UtcNow;

        // Launch the API directly; the inherited PATH locates Cargo.
        var startInfo = new ProcessStartInfo
        {
            FileName = "cargo",
            Arguments = "run --locked",
            WorkingDirectory = ApiDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };

        startInfo.Environment["PROFILE"] = "test";
        _apiProcess = Process.Start(startInfo);
        if (_apiProcess == null)
        {
            throw new InvalidOperationException("Failed to start API server process");
        }

        // A new worktree may need its first Rust build before the API can listen.
        var timeout = DateTime.Now.AddSeconds(600);
        var attempts = 0;
        while (DateTime.Now < timeout)
        {
            attempts++;
            await Task.Delay(2000);
            if (_apiProcess.HasExited)
            {
                throw new InvalidOperationException("API process exited before becoming ready");
            }
            if (IsApiRunning())
            {
                Console.WriteLine($"API server started successfully (after ~{attempts * 2} seconds)");
                return;
            }
            if (attempts % 10 == 0)
            {
                Console.WriteLine($"Still waiting for API... ({attempts * 2}s elapsed)");
            }
        }

        throw new InvalidOperationException("API server did not respond within 600 seconds");
    }

    /// <summary>
    /// The Windows apphost does not search PATH for its runtime, while the
    /// build host may use a user-local .NET installation. Prefer the runtime
    /// already hosting this harness — it is certainly present and compatible —
    /// then fall back to the environment or PATH dotnet host.
    /// </summary>
    private static string? ResolveDotNetRoot()
    {
        var runtimeDirectory = RuntimeEnvironment.GetRuntimeDirectory();
        var harnessRoot = Path.GetFullPath(Path.Join(runtimeDirectory, "..", "..", ".."));
        if (File.Exists(Path.Join(harnessRoot, "dotnet.exe")))
        {
            return harnessRoot;
        }

        foreach (var variable in new[] { "DOTNET_ROOT_X64", "DOTNET_ROOT" })
        {
            var configured = Environment.GetEnvironmentVariable(variable);
            if (!string.IsNullOrWhiteSpace(configured) && File.Exists(Path.Join(configured, "dotnet.exe")))
            {
                return Path.GetFullPath(configured);
            }
        }

        foreach (var entry in (Environment.GetEnvironmentVariable("PATH") ?? string.Empty)
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var directory = entry.Trim('"');
            if (File.Exists(Path.Join(directory, "dotnet.exe")))
            {
                return Path.GetFullPath(directory);
            }
        }

        return null;
    }

    public async ValueTask InitializeAsync()
    {
        var projectDirectory = Path.Join(AppDirectory, "BibleOnSite");
        var legacyArtifacts = Path.Join(AppDirectory, ".artifacts", "windows-e2e-legacy");
        var configuration = typeof(AppFixture).Assembly.GetCustomAttribute<AssemblyConfigurationAttribute>()?.Configuration ?? "Debug";
        var appOutput = UseLegacyNavigation
            ? Path.Join(legacyArtifacts, "bin", "BibleOnSite", $"{configuration.ToLowerInvariant()}_{WindowsFramework}_{WindowsRuntime}")
            : Path.Join(projectDirectory, "bin", configuration, WindowsFramework, WindowsRuntime);
        var appPath = Path.Join(appOutput, "BibleOnSite.exe");
        if (!File.Exists(appPath))
        {
            throw new FileNotFoundException($"App executable not found at {appPath}. Run the CompileE2E build target first.");
        }

        SetProcessDPIAware(); //NOSONAR — process DPI awareness has no managed API; synthetic-input coordinates must map to physical pixels.
        // Keep the default 2s connection timeout: a slow provider attach is
        // retried by the caller's own budget — WaitForElementAsync already
        // catches the UIA_TIMEOUT COMException FlaUI wraps — rather than
        // letting one query block for fifteen seconds and mask a real stall.
        _automation = new UIA3Automation();

        // Ensure API is running first (reuse if already running)
        if (RequiresApi)
        {
            await EnsureApiRunningAsync();
        }

        // Only clean up this checkout's test app, never another running checkout.
        foreach (var proc in Process.GetProcessesByName("BibleOnSite"))
        {
            try
            {
                if (string.Equals(proc.MainModule?.FileName, appPath, StringComparison.OrdinalIgnoreCase))
                { proc.Kill(); proc.WaitForExit(2000); }
            }
            catch { /* A process that exits during enumeration needs no further cleanup. */ }
        }
        await Task.Delay(1000); // Give time for processes to fully terminate

        // Both build outputs use dotnet run for Windows App SDK activation.
        // DOTNET_ROOT lets the spawned apphost resolve the same user-local
        // runtime when this host does not use a machine-wide installation.
        var startInfo = new ProcessStartInfo
        {
            FileName = "dotnet",
            WorkingDirectory = projectDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        foreach (var argument in new[] { "run", "--framework", WindowsFramework, "--configuration", configuration, "--no-build" })
        {
            startInfo.ArgumentList.Add(argument);
        }
        if (UseLegacyNavigation)
        {
            startInfo.ArgumentList.Add("--runtime");
            startInfo.ArgumentList.Add(WindowsRuntime);
            startInfo.ArgumentList.Add("--artifacts-path");
            startInfo.ArgumentList.Add(legacyArtifacts);
        }
        if (ResolveDotNetRoot() is { } dotNetRoot)
        {
            startInfo.EnvironmentVariables["DOTNET_ROOT"] = dotNetRoot;
            startInfo.EnvironmentVariables["DOTNET_ROOT_X64"] = dotNetRoot;
        }

        // Offline fixtures use a closed endpoint even when a development API is running.
        var launchApiUrl = RequiresApi ? ApiUrl : "http://127.0.0.1:1";
        startInfo.EnvironmentVariables["BIBLE_E2E_API_URL"] = launchApiUrl;
        foreach (var pair in LaunchEnvironment)
        {
            startInfo.EnvironmentVariables[pair.Key] = pair.Value;
        }

        Console.WriteLine($"Starting {appPath} with BIBLE_E2E_API_URL={launchApiUrl}");

        _appProcess = Process.Start(startInfo);

        if (_appProcess == null)
        {
            throw new InvalidOperationException("Failed to start dotnet run process");
        }

        // Drain the app's stdout/stderr so its startup stages show up in test
        // output instead of deadlocking the app on a full pipe buffer. A copy
        // also goes to .artifacts/app-log-<fixture>.txt — the test host swallows
        // console output on a passing run, so the file is the durable diagnostic
        // sink. Collection fixtures initialize in parallel, so each fixture
        // type gets its own file instead of racing one shared path.
        var appLogName = $"app-log-{GetType().Name}.txt";
        var appLogPath = Path.Join(AppDirectory, ".artifacts", appLogName);
        Directory.CreateDirectory(Path.GetDirectoryName(appLogPath)!);
        var appLog = new StreamWriter(appLogPath, append: false) { AutoFlush = true };
        _appLog = appLog;
        _drains = [DrainPipe(_appProcess.StandardOutput, "[app]", appLog),
            DrainPipe(_appProcess.StandardError, "[app:err]", appLog)];

        // dotnet run evaluates the project even with --no-build, so the app
        // process can spawn seconds after the launcher returns on a loaded
        // host. Poll for it instead of sampling a fixed point after 8s —
        // keeping the original combined budget: 8s spawn grace followed by
        // the 60s window wait below now share one deadline.
        var startupDeadline = DateTime.UtcNow.AddSeconds(8 + 60);
        Process? targetProcess = null;
        Process? fallback = null;
        while (targetProcess == null && DateTime.UtcNow < startupDeadline)
        {
            var processes = Process.GetProcessesByName("BibleOnSite");
            foreach (var proc in processes)
            {
                try
                {
                    proc.Refresh();
                    if (!string.Equals(proc.MainModule?.FileName, appPath, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    if (proc.MainWindowHandle != IntPtr.Zero)
                    {
                        Console.WriteLine($"Process {proc.Id} has a main window");
                        targetProcess = proc;
                        break;
                    }

                    if (!proc.HasExited)
                    {
                        // Prefer the latest alive match — an earlier
                        // fallback may exit while another instance stays.
                        fallback = proc;
                    }
                }
                catch
                {
                    // Skip processes that can't be queried
                }
            }

            // Release every snapshot handle except the selected ones.
            foreach (var proc in processes)
            {
                if (!ReferenceEquals(proc, targetProcess) && !ReferenceEquals(proc, fallback))
                {
                    proc.Dispose();
                }
            }

            if (targetProcess == null)
            {
                await Task.Delay(500);
            }
        }

        if (targetProcess == null && fallback is { HasExited: false })
        {
            Console.WriteLine($"Using process {fallback.Id} (no window handle but still running)");
            targetProcess = fallback;
        }
        else if (!ReferenceEquals(fallback, targetProcess))
        {
            fallback?.Dispose();
        }

        if (targetProcess == null)
        {
            throw new InvalidOperationException("BibleOnSite process not found after startup");
        }

        // Attach FlaUI to the BibleOnSite process (not the dotnet process).
        // Open the native handle while the process is alive: a Process object
        // discovered by enumeration otherwise drops the information needed to
        // read HasExited/ExitCode after a crash.
        _ = targetProcess.Handle;
        _targetAppProcess = targetProcess;
        _app = Application.Attach(targetProcess.Id);

        // Wait for main window to be available (startup can be slow on first
        // run). This shares the startup deadline: process discovery simply
        // started earlier than the old fixed 8s sample allowed.
        Exception? lastException = null;
        while (DateTime.UtcNow < startupDeadline)
        {
            try
            {
                targetProcess.Refresh();
                if (targetProcess.HasExited)
                {
                    throw new InvalidOperationException("App process exited before window was available.");
                }
            }
            catch (InvalidOperationException)
            {
                throw;
            }
            catch
            {
                // Ignore Refresh errors
            }

            try
            {
                var window = App.GetMainWindow(Automation, TimeSpan.FromSeconds(5));
                if (window != null)
                {
                    return;
                }
            }
            catch (Exception ex)
            {
                lastException = ex;
            }

            await Task.Delay(500);
        }

        throw new InvalidOperationException(
            "Main window not found within the 68-second startup window.",
            lastException);
    }

    /// <summary>
    /// Mirrors one redirected pipe into the console and the app log file.
    /// Closed/disposed pipe reads are expected during teardown. Other failures,
    /// including an <see cref="IOException"/> from a log write, are recorded so a
    /// dead drain, which can leave the app blocked on a full pipe, fails the
    /// run instead of vanishing silently.
    /// </summary>
    private Task DrainPipe(StreamReader reader, string prefix, StreamWriter appLog) => Task.Run(async () =>
    {
        try
        {
            while (true)
            {
                string? line;
                try
                {
                    line = await reader.ReadLineAsync(_drainStop.Token);
                }
                catch (Exception exception) when (Volatile.Read(ref _isDisposing) != 0 &&
                    exception is IOException or ObjectDisposedException or OperationCanceledException)
                {
                    // The pipe closes when the app process exits at teardown.
                    break;
                }
                if (line is null)
                {
                    break;
                }
                Console.WriteLine($"{prefix} {line}");
                lock (appLog) { appLog.WriteLine($"{prefix} {line}"); }
            }
        }
        catch (Exception exception) //NOSONAR — background drain failures must be retained and fail fixture teardown.
        {
            Interlocked.CompareExchange(ref _drainFailure, exception, null);
        }
    });

    public async ValueTask DisposeAsync()
    {
        Interlocked.Exchange(ref _isDisposing, 1);
        try
        {
            if (!UseLegacyNavigation)
            {
                // The coverage template describes the instrumented Home build.
                await CollectAppCoverageAsync();
            }
            _app?.Close();
            await Task.Delay(500);

            if (_appProcess != null && !_appProcess.HasExited)
            {
                _appProcess.Kill(entireProcessTree: true);
                await _appProcess.WaitForExitAsync();
            }

            // Only stop API if we started it
            if (_weStartedApi && _apiProcess != null && !_apiProcess.HasExited)
            {
                Console.WriteLine("Stopping API server (we started it)...");
                _apiProcess.Kill(entireProcessTree: true);
                await _apiProcess.WaitForExitAsync();
            }
            // Cargo can detach its API child before the launcher exits.
            if (_weStartedApi)
            {
                var executable = Path.Join(ApiDirectory, "target", "debug", "api.exe");
                foreach (var process in Process.GetProcessesByName("api"))
                {
                    using (process)
                    {
                        try
                        {
                            if (process.StartTime.ToUniversalTime() >= _apiStartedAt &&
                                string.Equals(process.MainModule?.FileName, executable, StringComparison.OrdinalIgnoreCase))
                            { process.Kill(entireProcessTree: true); await process.WaitForExitAsync(); }
                        }
                        catch (InvalidOperationException) { /* The owned API process exited during cleanup. */ }
                    }
                }
            }
        }
        catch
        {
            // Ignore cleanup errors
        }
        finally
        {
            // `using var` aliases keep the field lifetimes spanning
            // Initialize/Dispose while disposing in the original order:
            // automation, then app processes, then API process.
            using var apiProcess = _apiProcess;
            using var appProcess = _appProcess;
            using var targetAppProcess = _targetAppProcess;
            using var automation = _automation;
            using var drainStop = _drainStop;
            try
            {
                using var appLog = _appLog;
                await drainStop.CancelAsync();
                // Join before checking the retained failure or closing the
                // shared writer: a late stdout/stderr failure cannot escape
                // teardown, and no write can race log disposal.
                await Task.WhenAll(_drains);
            }
            catch (IOException) when (_drainFailure is not null)
            {
                // Preserve the original drain cause if flushing fails too.
            }
        }
        if (_drainFailure is { } failure)
        {
            // Surface the retained cause after cleanup has completed.
            throw new InvalidOperationException(
                "App output drain failed during the run.", failure);
        }
    }

    /// <summary>
    /// Exports real app-process coverage from an E2E-instrumented build
    /// (#1232). Enabled by E2E_COVERAGE=1 with the dump written under
    /// E2E_ARTIFACTS (default app/.artifacts/e2e) in the same
    /// app-e2e-coverage-dump/1 shape the mobile harness produces, so the
    /// CoverageMobileE2E merge handles every platform identically.
    /// </summary>
    private static async Task CollectAppCoverageAsync()
    {
        var enabled = Environment.GetEnvironmentVariable("E2E_COVERAGE");
        if (!string.Equals(enabled, "1", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(enabled, "true", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }
        var port = int.TryParse(Environment.GetEnvironmentVariable("E2E_COVERAGE_PORT"), out var configured) && configured > 0
            ? configured
            : 4787;
        string? path = null;
        try
        {
            var artifacts = Environment.GetEnvironmentVariable("E2E_ARTIFACTS")
                ?? Path.Join(AppDirectory, ".artifacts", "e2e");
            var directory = Path.Join(artifacts, "app-coverage");
            Directory.CreateDirectory(directory);
            path = Path.Join(directory, $"windows-{DateTime.UtcNow:yyyyMMddHHmmss}.json");
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
            var snapshot = await client.GetStringAsync($"http://127.0.0.1:{port}/coverage");
            using var parsed = JsonDocument.Parse(snapshot);
            var record = new
            {
                kind = "app-e2e-coverage-dump/1",
                test = "fixture",
                platform = "windows",
                outcome = "passed",
                collectedUtc = DateTime.UtcNow.ToString("o"),
                snapshot = parsed.RootElement.Clone()
            };
            File.WriteAllText(path, JsonSerializer.Serialize(record, new JsonSerializerOptions { WriteIndented = true }));
        }
        catch (Exception exception) when (exception is HttpRequestException
            or TaskCanceledException or JsonException or IOException
            or UnauthorizedAccessException or InvalidOperationException)
        {
            if (path != null)
            {
                File.WriteAllText(path + ".coverage-error.txt", exception.ToString());
            }
            Console.WriteLine($"App coverage dump failed: {exception}");
        }
    }

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware(); //NOSONAR — DPI awareness has no managed equivalent.
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow(); //NOSONAR — no managed API reports the foreground HWND; UIA focus is not the same check.
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window); //NOSONAR — foreground activation is Win32-only.
    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint attach, uint attachTo, bool attachInput); //NOSONAR — borrowing foreground input rights is Win32-only.
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId(); //NOSONAR — thread input attachment needs the native thread id.
    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point); //NOSONAR — HWND hit-testing is Win32-only; UIA FromPoint can return a child element instead of the covering window.
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags); //NOSONAR — z-order raising is Win32-only.
    [DllImport("user32.dll")]
    private static extern IntPtr GetWindowLongPtr(IntPtr window, int index); //NOSONAR — verifying WS_EX_TOPMOST is Win32-only; SetWindowPos can report success without applying it.
    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr window, uint flags); //NOSONAR — top-level window resolution is Win32-only.
    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index); //NOSONAR — virtual-screen extents are Win32-only.

    /// <summary>
    /// Parks the window inside its monitor work area near the right edge before
    /// a physical hit-test or native-input scenario. Position never matters to
    /// the assertions — every click target is element-relative.
    /// </summary>
    public void MoveWindowAsideForNativeInput()
    {
        var handle = new IntPtr(MainWindow.Properties.NativeWindowHandle.Value);
        var root = handle != IntPtr.Zero ? GetAncestor(handle, GaRoot) : IntPtr.Zero;
        if (root == IntPtr.Zero)
        {
            return;
        }

        var bounds = MainWindow.BoundingRectangle;
        var work = WorkAreaFor(root);
        // The legacy sidebar collection runs in parallel with the offline
        // reader collection. Opposite lanes keep either topmost window from
        // covering the other's physical-input targets on one desktop.
        var targetX = UseLegacyNavigation
            ? work.Left + 24
            : Math.Max(work.Left + 24, work.Right - (int)bounds.Width - 24);
        var maxY = work.Bottom - (int)bounds.Height - 24;
        var targetY = Math.Max(work.Top + 24, Math.Min(work.Top + 120, maxY));
        SetWindowPos(root, IntPtr.Zero, targetX, targetY, 0, 0, SwpNoSize | SwpNoZOrder | SwpNoActivate); //NOSONAR — window placement is Win32-only.
    }

    /// <summary>
    /// Returns the work area beside the target window. Physical-pixel height
    /// changes with display scaling, so parking at a fixed Y can push a tall
    /// evidence window's bottom dock under the taskbar on a 125% desktop.
    /// </summary>
    private static NativeRect WorkAreaFor(IntPtr window)
    {
        var monitor = MonitorFromWindow(window, MonitorDefaultToNearest);
        var info = new NativeMonitorInfo { Size = Marshal.SizeOf<NativeMonitorInfo>() };
        if (monitor != IntPtr.Zero && GetMonitorInfo(monitor, ref info))
        {
            return info.Work;
        }

        var left = GetSystemMetrics(76); //NOSONAR — SM_XVIRTUALSCREEN.
        var top = GetSystemMetrics(77); //NOSONAR — SM_YVIRTUALSCREEN.
        return new NativeRect
        {
            Left = left,
            Top = top,
            Right = left + GetSystemMetrics(78), //NOSONAR — SM_CXVIRTUALSCREEN.
            Bottom = top + GetSystemMetrics(79), //NOSONAR — SM_CYVIRTUALSCREEN.
        };
    }

    private const uint SwpNoZOrder = 0x4;

    private static readonly IntPtr HwndTopmost = new(-1);
    private const int GwlExstyle = -20;
    private const long WsExTopmost = 0x8;
    private const uint GaRoot = 2;
    private const uint SwpNoMove = 0x2;
    private const uint SwpNoSize = 0x1;
    private const uint SwpNoActivate = 0x10;
    private const uint MonitorDefaultToNearest = 2;

    [StructLayout(LayoutKind.Sequential)]
    private record struct NativeRect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private record struct NativeMonitorInfo
    {
        public int Size;
        public NativeRect Monitor;
        public NativeRect Work;
        public uint Flags;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags); //NOSONAR — monitor work areas are Win32-only.
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref NativeMonitorInfo info); //NOSONAR — monitor work areas are Win32-only.
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId); //NOSONAR — HWND→PID mapping has no managed API.
    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd); //NOSONAR — UIA physical-pixel resizing needs the window's exact DPI.
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string? className, string? windowName); //NOSONAR — WinUI's composition input site is only reachable through its HWND class chain.
    [DllImport("user32.dll")]
    private static extern uint MapVirtualKeyW(uint uCode, uint uMapType); //NOSONAR — Win32 keyboard messages require the scan code in lParam.
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam); //NOSONAR — targeted keyboard-message injection has no managed API.

    /// <summary>
    /// Sends one navigation key into WinUI's composition input site. Unlike
    /// OS-level SendInput this does not require foreground activation or move
    /// the user's cursor, while still exercising the app's WinUI KeyDown and
    /// keyboard-accelerator pipeline. Use the guarded native-input helpers
    /// when a scenario needs real pointer/keyboard delivery instead.
    /// </summary>
    public void PostKeyToInputSite(VirtualKeyShort key)
    {
        var top = new IntPtr(MainWindow.Properties.NativeWindowHandle.Value);
        if (top == IntPtr.Zero)
        {
            throw new InvalidOperationException("The main window exposes no native handle.");
        }
        var bridge = FindWindowEx(top, IntPtr.Zero, "Microsoft.UI.Content.DesktopChildSiteBridge", null);
        var inputSite = bridge == IntPtr.Zero
            ? IntPtr.Zero
            : FindWindowEx(bridge, IntPtr.Zero, "InputSiteWindowClass", null);
        if (inputSite == IntPtr.Zero)
        {
            throw new InvalidOperationException("The WinUI composition input site is missing.");
        }

        var virtualKey = (uint)key;
        var scan = MapVirtualKeyW(virtualKey, 0) & 0xff;
        var extended = virtualKey is 0x21 or 0x22 or 0x23 or 0x24 or 0x25 or 0x26 or 0x27 or 0x28 or 0x2d or 0x2e
            ? ExtendedKeyFlag
            : 0;
        var down = 1u | (scan << 16) | extended;
        var up = down | PreviousKeyStateFlag | KeyTransitionFlag;
        if (!PostMessage(inputSite, WmKeyDown, (IntPtr)virtualKey, (IntPtr)down)
            || !PostMessage(inputSite, WmKeyUp, (IntPtr)virtualKey, (IntPtr)up))
        {
            throw new InvalidOperationException($"Posting {key} to the WinUI input site failed.");
        }
    }

    /// <summary>Explicit activation before a native gesture scenario. Every
    /// gesture still verifies foreground and hit-test ownership, so a user
    /// switching applications stops input rather than clicking another app.</summary>
    public void ActivateWindow()
    {
        MainWindow.SetForeground();
        if (OwnsWindow(GetForegroundWindow()))
        {
            return;
        }

        // UIA activation loses the foreground-lock race when an idle utility
        // window (Task Manager, a terminal, another agent's probe) was the
        // last active app. A single click in the title-bar drag area is the
        // same activation a user performs and has no control side effect. The
        // ownership checks below still withhold input while a foreign window
        // actually covers that point or keeps the foreground afterwards.
        RaiseWindowInZOrder();
        var bounds = MainWindow.BoundingRectangle;
        var titleBarPoint = new Point(bounds.Left + (bounds.Width / 2), bounds.Top + 8);
        if (OwnsWindow(WindowFromPoint(titleBarPoint)))
        {
            WindowsInputInjection.Click(titleBarPoint);
            MainWindow.SetForeground();
        }
        AssertForeground();
    }

    private bool OwnsWindow(IntPtr window)
    {
        GetWindowThreadProcessId(window, out var processId); //NOSONAR — HWND→PID mapping has no managed API.
        return processId == App.ProcessId;
    }

    private void AssertOwnedWindow(IntPtr window)
    {
        GetWindowThreadProcessId(window, out var processId); //NOSONAR — HWND→PID mapping has no managed API.
        if (processId != App.ProcessId)
        {
            throw new InvalidOperationException($"Native gesture tests require an isolated desktop with BibleOnSite in the foreground (expected process {App.ProcessId}, actual {processId}). No input was sent.");
        }
    }

    public void AssertForeground() => AssertOwnedWindow(GetForegroundWindow()); //NOSONAR — foreground HWND lookup has no managed equivalent.

    public double WindowScale()
    {
        var handle = new IntPtr(MainWindow.Properties.NativeWindowHandle.Value);
        return handle != IntPtr.Zero ? GetDpiForWindow(handle) / 96.0 : 1.0;
    }

    /// <summary>UIA sizes are physical pixels while layout breakpoints are logical dips.</summary>
    public async Task ResizeLogicalAsync(double logicalWidth, double logicalHeight)
    {
        var scale = WindowScale();
        var targetWidth = logicalWidth * scale;
        var targetHeight = logicalHeight * scale;
        MainWindow.Patterns.Transform.Pattern.Resize(targetWidth, targetHeight);
        var deadline = Stopwatch.StartNew();
        while (deadline.Elapsed < TimeSpan.FromSeconds(2))
        {
            var bounds = MainWindow.BoundingRectangle;
            if (Math.Abs(bounds.Width - targetWidth) <= 2 && Math.Abs(bounds.Height - targetHeight) <= 2)
            {
                // Let the NavigationView and carousel consume the completed size.
                await Task.Delay(300);
                return;
            }
            await Task.Delay(50);
        }

        var actual = MainWindow.BoundingRectangle;
        throw new InvalidOperationException(
            $"Window resize to {logicalWidth:0.##}x{logicalHeight:0.##} logical dips did not settle; " +
            $"target={targetWidth:0.##}x{targetHeight:0.##} physical px, actual={actual.Width:0.##}x{actual.Height:0.##}.");
    }

    /// <summary>
    /// Waits for the centered reader pasuk and captures nested-collection
    /// geometry when carousel virtualization leaves none.
    /// </summary>
    public Task<AutomationElement?> WaitForRealizedPasukAsync() => WaitForRealizedPasukAsync((Action?)null);

    public Task<AutomationElement?> WaitForRealizedPasukAsync(string requiredSourceName) =>
        WaitForRealizedPasukAsync(null, requiredSourceName);

    public Task<AutomationElement?> WaitForRealizedPasukAsync(Action? captureTimeout) =>
        WaitForRealizedPasukAsync(captureTimeout, null);

    public async Task<AutomationElement?> WaitForRealizedPasukAsync(Action? captureTimeout, string? requiredSourceName)
    {
        var pasuk = await FindVisiblePasukAsync(requiredSourceName);
        if (pasuk is null)
        {
            captureTimeout?.Invoke();
            DumpPasukimCollections();
        }
        return pasuk;
    }

    private Task<AutomationElement?> FindVisiblePasukAsync(string? requiredSourceName) =>
        WaitForElementAsync(window =>
        {
            if (requiredSourceName is not null &&
                !window.FindAllDescendants(CF.ByAutomationId("PerekSource"))
                    .Any(element => HasCenteredName(element, requiredSourceName)))
            {
                return null;
            }

            return window.FindAllDescendants(CF.ByAutomationId("PasukText"))
                .FirstOrDefault(element => HasCenteredName(element, null));
        }, TimeSpan.FromSeconds(30));

    private bool HasCenteredName(AutomationElement element, string? requiredName)
    {
        try
        {
            var name = element.Name;
            return !string.IsNullOrWhiteSpace(name) &&
                (requiredName is null || name == requiredName) &&
                HasCenterInsideWindow(element);
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            // A virtualized carousel peer can disappear while UIA reads it.
            return false;
        }
    }

    private void DumpPasukimCollections()
    {
        Console.WriteLine("READER-NESTED pasukim collections:");
        foreach (var element in MainWindow.FindAllDescendants(CF.ByAutomationId("PasukimCollection")).Take(12))
        {
            var rect = element.BoundingRectangle;
            Console.WriteLine(
                $"  rect={rect.Left:0.##},{rect.Top:0.##},{rect.Right:0.##},{rect.Bottom:0.##} " +
                $"w={rect.Width:0.##} h={rect.Height:0.##} offscreen={element.IsOffscreen} centerInside={HasCenterInsideWindow(element)} children={element.FindAllDescendants().Length}");
        }

        DumpElements("READER-NESTED loading labels", CF.ByAutomationId("PerekLoadingLabel"));
        DumpElements("READER-NESTED source candidates", CF.ByAutomationId("PerekSource"));
        DumpElements("READER-NESTED pasuk candidates", CF.ByAutomationId("PasukText"));
    }

    private void DumpElements(string title, ConditionBase condition)
    {
        Console.WriteLine($"{title}:");
        var elements = MainWindow.FindAllDescendants(condition).Take(12).ToArray();
        if (elements.Length == 0)
        {
            Console.WriteLine("  <none>");
            return;
        }

        foreach (var element in elements)
        {
            var rect = element.BoundingRectangle;
            Console.WriteLine(
                $"  name={element.Name} rect={rect.Left:0.##},{rect.Top:0.##},{rect.Right:0.##},{rect.Bottom:0.##} " +
                $"offscreen={element.IsOffscreen} centerInside={HasCenterInsideWindow(element)}");
        }
    }

    public bool HasCenterInsideWindow(AutomationElement element) =>
        CaptureCenterGeometry(element).CenterInsideWindow;

    private sealed record CenterGeometry(
        Rectangle? ElementBounds,
        Rectangle? WindowBounds,
        Point? Center,
        bool CenterInsideWindow,
        string? Error);

    private CenterGeometry CaptureCenterGeometry(AutomationElement element)
    {
        Rectangle? elementBounds = null;
        Rectangle? windowBounds = null;
        try
        {
            var elementRect = element.BoundingRectangle;
            elementBounds = elementRect;
            var windowRect = MainWindow.BoundingRectangle;
            windowBounds = windowRect;
            if (elementRect.Width <= 0 || elementRect.Height <= 0)
            {
                return new CenterGeometry(elementBounds, windowBounds, null, false, null);
            }

            var center = BoundsCenter(elementRect);
            return new CenterGeometry(
                elementBounds,
                windowBounds,
                center,
                IsCenterInside(elementRect, windowRect),
                null);
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return new CenterGeometry(
                elementBounds,
                windowBounds,
                null,
                false,
                HitTestDiagnostics.DescribeException(exception));
        }
    }

    private static bool IsCenterInside(Rectangle elementRect, Rectangle windowRect)
    {
        var centerX = elementRect.Left + elementRect.Width / 2;
        var centerY = elementRect.Top + elementRect.Height / 2;
        return centerX >= windowRect.Left && centerX < windowRect.Right
            && centerY >= windowRect.Top && centerY < windowRect.Bottom;
    }

    /// <summary>
    /// Proves the element physically renders at its claimed center. UIA can
    /// keep a removed Shell page enumerated with plausible last geometry; the
    /// hit test is the live-topness check.
    /// </summary>
    public bool IsRenderedAtCenter(AutomationElement element)
    {
        Rectangle bounds;
        try
        {
            bounds = element.BoundingRectangle;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return false;
        }
        if (bounds is not { Width: > 0, Height: > 0 })
        {
            return false;
        }
        return IsRenderedAtPoint(element, BoundsCenter(bounds));
    }

    public bool IsRenderedAtPoint(AutomationElement element, Point point)
    {
        try
        {
            var hit = Automation.FromPoint(point);
            var wanted = element.Properties.RuntimeId.ValueOrDefault;
            for (var node = hit; node != null; node = node.Parent)
            {
                if (wanted is { Length: > 0 } && node.Properties.RuntimeId.ValueOrDefault is { } actual
                    && actual.SequenceEqual(wanted))
                {
                    return true;
                }
            }
            return false;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsTransientHitTestFailure(exception))
        {
            // UIA documents ELEMENTNOTAVAILABLE from ElementFromPoint as a
            // transient removal race and tells clients to retry. Inside this
            // wait predicate the element simply is not proven rendered yet.
            return false;
        }
    }

    private HitTestSnapshot CaptureHitTest(Point point)
    {
        try
        {
            var hit = Automation.FromPoint(point);
            if (hit is null)
            {
                return new HitTestSnapshot(point, [], null, null, false);
            }

            var chain = CaptureHitChain(hit, out var chainError, out var hitChainTruncated);
            return new HitTestSnapshot(point, chain, null, chainError, hitChainTruncated);
        }
        catch (Exception exception) when (HitTestDiagnostics.IsTransientHitTestFailure(exception))
        {
            return new HitTestSnapshot(point, [], HitTestDiagnostics.DescribeException(exception), null, false);
        }
    }

    private IReadOnlyList<HitTestElementDescription> CaptureHitChain(
        AutomationElement hit,
        out string? chainError,
        out bool hitChainTruncated)
    {
        var chain = new List<HitTestElementDescription>();
        chainError = null;
        hitChainTruncated = false;
        AutomationElement? node = hit;
        while (node is not null)
        {
            if (chain.Count >= MaxHitTestChainElements)
            {
                hitChainTruncated = true;
                break;
            }

            chain.Add(DescribeHitElement(node));
            try
            {
                node = node.Parent;
            }
            catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
            {
                chainError = HitTestDiagnostics.DescribeException(exception);
                break;
            }
        }
        return chain;
    }

    private static HitTestElementDescription DescribeHitElement(AutomationElement element)
    {
        var processId = ReadDiagnosticInt32(() => element.Properties.ProcessId.ValueOrDefault);
        return new HitTestElementDescription(
            ReadDiagnosticString(() => element.AutomationId),
            ReadDiagnosticString(() => element.Name),
            ReadDiagnosticString(() => element.ClassName),
            ReadDiagnosticString(() => element.ControlType.ToString()),
            processId,
            ReadProcessName(processId));
    }

    private static string? ReadDiagnosticString(Func<string?> read)
    {
        try
        {
            return read();
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return null;
        }
    }

    private static int? ReadDiagnosticInt32(Func<int> read)
    {
        try
        {
            return read();
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return null;
        }
    }

    private static string? ReadProcessName(int? processId)
    {
        if (!processId.HasValue || processId.Value <= 0)
        {
            return null;
        }
        try
        {
            using var process = Process.GetProcessById(processId.Value);
            return process.ProcessName;
        }
        catch (Exception exception) when (exception is ArgumentException
            or InvalidOperationException
            or System.ComponentModel.Win32Exception)
        {
            return null;
        }
    }

    private bool CanClickBoundsCenter(AutomationElement element) =>
        HasCenterInsideWindow(element) && IsRenderedAtCenter(element);

    private static Point BoundsCenter(AutomationElement element) => BoundsCenter(element.BoundingRectangle);

    private static Point BoundsCenter(Rectangle bounds) =>
        new(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2);

    /// <summary>Fail before synthetic input if another app covers the test window.</summary>
    public void Click(AutomationElement element) => Click(element, MouseButton.Left, false);
    public void Click(AutomationElement element, MouseButton button) => Click(element, button, false);
    public void Click(AutomationElement element, bool doubleClick) => Click(element, MouseButton.Left, doubleClick);

    public void Click(AutomationElement element, MouseButton button, bool doubleClick)
    {
        AssertForeground();
        var point = ClickablePoint(element);
        AssertOwnedWindow(WindowFromPoint(point)); //NOSONAR — HWND hit-testing has no managed equivalent; the ownership guard must see the covering window, not a UIA child.
        WindowsInputInjection.Click(point, button, doubleClick);
    }

    public async Task HoldLeftClickAsync(AutomationElement element, TimeSpan duration)
    {
        AssertForeground();
        var point = ClickablePoint(element);
        AssertOwnedWindow(WindowFromPoint(point)); //NOSONAR — HWND hit-testing has no managed equivalent; the ownership guard must see the covering window, not a UIA child.
        Mouse.MoveTo(point);
        Mouse.Down(MouseButton.Left);
        try
        {
            await Task.Delay(duration, TestContext.Current.CancellationToken);
        }
        finally
        {
            Mouse.Up(MouseButton.Left);
        }
    }

    /// <summary>
    /// Raises the short-lived test window above other windows. Windows can
    /// treat HWND_TOPMOST as a successful no-op while a background caller lacks
    /// foreground rights, so this borrows the current foreground input queue
    /// for the activation and verifies WS_EX_TOPMOST rather than trusting the
    /// SetWindowPos return value. The topmost band scopes the unavoidable test
    /// occlusion to the test window's own rectangle; hit-test helpers still
    /// verify ownership before treating a point as actionable.
    /// </summary>
    public bool RaiseWindowInZOrder()
    {
        var handle = new IntPtr(MainWindow.Properties.NativeWindowHandle.Value);
        // The UIA-reported handle can be an inner content window in a WinUI
        // desktop app — restacking a child only reorders it among siblings.
        // The top-level band is owned by the root ancestor.
        var root = handle != IntPtr.Zero ? GetAncestor(handle, GaRoot) : IntPtr.Zero;
        return root != IntPtr.Zero
            && ForceForegroundForNativeInput(root)
            && SetWindowPos(root, HwndTopmost, 0, 0, 0, 0, SwpNoMove | SwpNoSize | SwpNoActivate) //NOSONAR — window stacking is Win32-only; UIA has no z-order API.
            && (GetWindowLongPtr(root, GwlExstyle).ToInt64() & WsExTopmost) == WsExTopmost;
    }

    /// <summary>
    /// Activates the target window despite the Win32 foreground lock. Windows
    /// UI test harnesses use the same input-queue attachment because
    /// SetForegroundWindow otherwise flashes the taskbar and leaves foreign
    /// windows covering every physical-input target.
    /// </summary>
    private bool ForceForegroundForNativeInput(IntPtr root)
    {
        if (OwnsWindow(GetForegroundWindow()))
        {
            return true;
        }

        var foreground = GetForegroundWindow();
        var foregroundThread = foreground == IntPtr.Zero ? 0u : GetWindowThreadProcessId(foreground, out _);
        var targetThread = GetWindowThreadProcessId(root, out _);
        var currentThread = GetCurrentThreadId();
        var attachedForeground = false;
        var attachedTarget = false;
        try
        {
            attachedForeground = foregroundThread != 0 && foregroundThread != currentThread
                && AttachThreadInput(currentThread, foregroundThread, true);
            attachedTarget = targetThread != 0 && targetThread != currentThread
                && AttachThreadInput(targetThread, currentThread, true);
            return SetForegroundWindow(root) && OwnsWindow(GetForegroundWindow());
        }
        finally
        {
            if (attachedTarget)
            {
                AttachThreadInput(targetThread, currentThread, false);
            }
            if (attachedForeground)
            {
                AttachThreadInput(currentThread, foregroundThread, false);
            }
        }
    }

    /// <summary>
    /// Injects a physical click whose delivery itself activates the window.
    /// Coverage is reported rather than thrown because interference is an
    /// expected transient in native-input scenarios. Returns true only when
    /// the click was actually sent into the app's own window.
    /// </summary>
    public bool TryInjectedActivationClick(AutomationElement element)
    {
        return TryInjectedActivationClickAtCore(() => ClickablePoint(element));
    }

    /// <summary>
    /// Point-based variant of the activation click for targets whose physical
    /// point was already proven against the exact hit region (e.g. a row edge
    /// rather than the container center). A real user's click on a background
    /// window activates it and is delivered to the control in one gesture, so
    /// this path is also how a scenario bootstraps foreground ownership when
    /// the desktop foreground lock rejects programmatic activation.
    /// </summary>
    public bool TryInjectedActivationClickAt(Point point)
    {
        return TryInjectedActivationClickAtCore(() => point);
    }

    private bool TryInjectedActivationClickAtCore(Func<Point> pointFactory)
    {
        // Raising clears idle foreign coverage before the click, while the
        // click itself still performs the real input-driven activation. The
        // target is resolved after raising because clickable-point fallback
        // itself proves z-order through a physical hit test.
        var raised = RaiseWindowInZOrder();
        var point = pointFactory();
        var covering = WindowFromPoint(point);
        GetWindowThreadProcessId(covering, out var coveringPid);
        if (coveringPid != App.ProcessId)
        {
            Console.WriteLine($"[desktop] coverage after raise={raised}: covering pid {coveringPid}, app pid {App.ProcessId}, point {point.X},{point.Y}");
            return false;
        }

        WindowsInputInjection.Click(point);
        return true;
    }

    private Point ClickablePoint(AutomationElement element)
    {
        try
        {
            var point = element.GetClickablePoint();
            // WinUI providers occasionally return a text origin rather than a
            // point that hit-tests back to the control. Prefer the proven
            // physical center over such a formally clickable but dead point.
            return IsRenderedAtPoint(element, point) || !CanClickBoundsCenter(element)
                ? point
                : BoundsCenter(element);
        }
        catch (FlaUI.Core.Exceptions.NoClickablePointException) when (CanClickBoundsCenter(element))
        {
            return BoundsCenter(element);
        }
        catch (NullReferenceException) when (CanClickBoundsCenter(element))
        {
            // FlaUI's clickable-point provider can also null-reference inside
            // WinUI elements while their real geometry is visible.
            return BoundsCenter(element);
        }
    }

    /// <summary>Clicks a physical point inside an element's bounds — for
    /// targets whose meaningful region is offset from the element's own
    /// clickable point (e.g. dead space under a short canvas).</summary>
    public void ClickAt(Point point)
    {
        AssertForeground();
        AssertOwnedWindow(WindowFromPoint(point)); //NOSONAR — HWND hit-testing has no managed equivalent; the ownership guard must see the covering window, not a UIA child.
        WindowsInputInjection.Click(point);
    }

    /// <summary>Sends one physical wheel input at a point after proving it belongs to the test window.</summary>
    public void WheelAt(Point point, double detents)
    {
        AssertForeground();
        AssertOwnedWindow(WindowFromPoint(point)); //NOSONAR — HWND hit-testing has no managed equivalent; the ownership guard must see the covering window, not a UIA child.
        Mouse.MoveTo(point);
        Mouse.Scroll(detents);
    }

    /// <summary>
    /// Waits for an element to appear in the UI.
    /// </summary>
    public Task<AutomationElement?> WaitForElementAsync(
        Func<Window, AutomationElement?> finder)
        => WaitForElementAsync(finder, TimeSpan.FromSeconds(10));

    /// <summary>
    /// Waits for an element to appear in the UI.
    /// </summary>
    public async Task<AutomationElement?> WaitForElementAsync(
        Func<Window, AutomationElement?> finder,
        TimeSpan timeout)
    {
        var sw = Stopwatch.StartNew();

        while (sw.Elapsed < timeout)
        {
            try
            {
                var element = finder(MainWindow);
                if (element != null)
                {
                    return element;
                }
            }
            catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
            {
                // WinUI can briefly time out or tear down a queried peer while
                // its visual tree is being rebuilt; the next poll re-enumerates it.
                // A persistent provider failure still fails honestly when the
                // wait's own deadline expires.
            }
            await Task.Delay(100);
        }

        return null;
    }

    public Task<AutomationElement?> WaitForVisibleAsync(string id) =>
        WaitForVisibleAsync(id, TimeSpan.FromSeconds(10));

    public Task<AutomationElement?> WaitForVisibleAsync(string id, TimeSpan timeout) =>
        WaitForElementAsync(window => window.FindAllDescendants(CF.ByAutomationId(id))
            .FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled), timeout);

    public void Invoke(AutomationElement element)
    {
        if (element.Patterns.Invoke.TryGetPattern(out var invoke))
        {
            invoke.Invoke();
        }
        else
        {
            ActivateWindow();
            Click(element);
        }
    }

    public static void InvokeContainingRow(AutomationElement content)
    {
        // A virtualized WinUI template can expose the label in the control
        // tree while its native row button appears only through the parent chain.
        for (var node = content; node is not null; node = node.Parent)
        {
            if (node.Patterns.Invoke.TryGetPattern(out var invoke))
            {
                invoke.Invoke();
                return;
            }
        }
        throw new InvalidOperationException($"No invocable row contains {content.Name}.");
    }

    public async Task OpenHomeAsync()
    {
        // Use the shared wait for the first attach too: WinUI briefly rejects
        // UIA while rebuilding its visual tree for a contrast-theme transition.
        var mainWindow = await WaitForElementAsync(window => window)
            ?? throw new InvalidOperationException("Main window did not answer UI Automation.");
        mainWindow.SetForeground();
        MoveWindowAsideForNativeInput();
        RaiseWindowInZOrder();
        // Shell can leave a hidden page's UIA peers enumerated with plausible
        // geometry. Hit-testing keeps a stale dashboard below the reader from
        // masquerading as the visible state the next navigation starts from.
        var home = await WaitForElementAsync(window => window
            .FindAllDescendants(CF.ByAutomationId("HomePreferences").Or(CF.ByAutomationId("TopBarHomeButton")))
            .FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled && IsRenderedAtCenter(element)));
        home.Should().NotBeNull(
            "the dashboard or Home action must become available. Last probe: {0}",
            DescribeHomeNavigationCandidates());
        if (home!.AutomationId == "HomePreferences")
        {
            return;
        }

        Invoke(home);
        (await WaitForElementAsync(window => window
            .FindAllDescendants(CF.ByAutomationId("HomePreferences"))
            .FirstOrDefault(element => !element.IsOffscreen && element.IsEnabled && IsRenderedAtCenter(element))))
            .Should().NotBeNull("Home returns to the dashboard");
    }

    private string DescribeHomeNavigationCandidates()
    {
        var candidates = MainWindow.FindAllDescendants(CF.ByAutomationId("HomePreferences").Or(CF.ByAutomationId("TopBarHomeButton")))
            .Take(4).ToArray();
        if (candidates.Length == 0)
        {
            return "no HomePreferences/TopBarHomeButton UIA candidates";
        }

        return string.Join("; ", candidates.Select((candidate, index) =>
        {
            var geometry = CaptureCenterGeometry(candidate);
            var state = $"#{index} id='{candidate.AutomationId}' offscreen={candidate.IsOffscreen} enabled={candidate.IsEnabled} " +
                $"rect={HitTestDiagnostics.FormatRectangle(geometry.ElementBounds, geometry.Error)} " +
                $"window={HitTestDiagnostics.FormatRectangle(geometry.WindowBounds)} centerInside={geometry.CenterInsideWindow} " +
                $"rendered={(geometry.Center is { } center && IsRenderedAtPoint(candidate, center))}";
            return geometry.Center is { } point
                ? $"{state}; {HitTestDiagnostics.FormatHitTest(CaptureHitTest(point))}"
                : state;
        }));
    }

    public async Task<AutomationElement> ScrollHomeTileIntoViewAsync(string id)
    {
        await OpenHomeAsync();
        var scrollView = FindByAutomationId("HomeScrollView");
        var scroll = scrollView?.Patterns.Scroll.TryGetPattern(out var pattern) == true ? pattern : null;
        if (scroll is not null && scroll.VerticallyScrollable.Value)
        {
            scroll.SetScrollPercent(-1, 0);
        }

        var tile = await WaitForElementAsync(window =>
        {
            var candidate = window.FindFirstDescendant(CF.ByAutomationId(id));
            if (candidate is { IsOffscreen: false })
            {
                return candidate.IsEnabled && IsRenderedAtCenter(candidate) ? candidate : null;
            }

            if (scroll is not null && scroll.VerticallyScrollable.Value && scroll.VerticalScrollPercent.Value < 100)
            {
                scroll.Scroll(ScrollAmount.NoAmount, ScrollAmount.LargeIncrement);
            }
            return null;
        }, TimeSpan.FromSeconds(30));
        tile.Should().NotBeNull($"{id} must be reachable on Home");
        return tile!;
    }

    public async Task OpenHomeTileAsync(string id)
    {
        Invoke(await ScrollHomeTileIntoViewAsync(id));
    }

    public async Task OpenDailyPerekAsync()
    {
        await OpenHomeTileAsync("HomeDailyPerek");
        (await WaitForVisibleAsync("PerekSource", TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("the daily card opens the reader");
    }

    private sealed class ChapterRowWaitState
    {
        public int EvaluationCount { get; set; }
        public bool SearchFinished { get; set; }
        public int CandidateCount { get; set; }
        public IReadOnlyList<ChapterRowObservation> Candidates { get; set; } = [];
    }

    private sealed record ChapterRowObservation(
        AutomationElement Element,
        Rectangle? Bounds,
        Rectangle? WindowBounds,
        Point? Center,
        bool CenterInsideWindow,
        bool RenderedAtCenter,
        string? GeometryError);

    private ChapterRowObservation ObserveChapterRowCandidate(AutomationElement element)
    {
        var geometry = CaptureCenterGeometry(element);
        var renderedAtCenter = false;
        if (geometry.CenterInsideWindow && geometry.Center is { } center)
        {
            renderedAtCenter = IsRenderedAtPoint(element, center);
        }

        return new ChapterRowObservation(
            element,
            geometry.ElementBounds,
            geometry.WindowBounds,
            geometry.Center,
            geometry.CenterInsideWindow,
            renderedAtCenter,
            geometry.Error);
    }

    private ChapterRowWaitDiagnostic CaptureChapterRowWaitDiagnostic(ChapterRowWaitState state)
    {
        Rectangle? windowBounds = null;
        string? windowBoundsError = null;
        try
        {
            windowBounds = MainWindow.BoundingRectangle;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            windowBoundsError = HitTestDiagnostics.DescribeException(exception);
            windowBounds = state.Candidates
                .Select(candidate => candidate.WindowBounds)
                .FirstOrDefault(bounds => bounds is not null);
        }

        var candidates = state.Candidates
            .Take(MaxDiagnosticChapterRows)
            .Select((observation, index) =>
            {
                HitTestSnapshot? hitTest = null;
                if (observation.CenterInsideWindow && observation.Center is { } center)
                {
                    hitTest = CaptureHitTest(center);
                }

                return new ChapterRowCandidateDiagnostic(
                    index,
                    ReadDiagnosticString(() => observation.Element.AutomationId),
                    ReadDiagnosticString(() => observation.Element.Name),
                    observation.Bounds,
                    observation.Center,
                    observation.CenterInsideWindow,
                    observation.RenderedAtCenter,
                    hitTest,
                    observation.GeometryError);
            })
            .ToArray();

        return new ChapterRowWaitDiagnostic(
            state.EvaluationCount,
            state.SearchFinished,
            state.CandidateCount,
            windowBounds,
            windowBoundsError,
            candidates);
    }

    public async Task OpenChapterFromHomeAsync(string query, string chapterSource)
    {
        await OpenHomeTileAsync("HomeGlobalSearch");
        var input = await WaitForVisibleAsync("PerekSearchInput");
        input.Should().NotBeNull("Home opens the shared search");
        input!.AsTextBox().Text = query;

        var rowWait = new ChapterRowWaitState();
        var result = await WaitForElementAsync(window =>
        {
            rowWait.EvaluationCount++;
            // Background results can replace a chapter row published before completion.
            var searchFinished = window.FindAllDescendants(CF.ByAutomationId("SearchStatus"))
                .Any(element => !element.IsOffscreen && element.Name.EndsWith(" תוצאות", StringComparison.Ordinal));
            rowWait.SearchFinished = searchFinished;
            if (!searchFinished)
            {
                rowWait.CandidateCount = 0;
                rowWait.Candidates = [];
                return null;
            }

            var candidates = window.FindAllDescendants(CF.ByName(chapterSource));
            var observations = new List<ChapterRowObservation>();
            AutomationElement? visibleResult = null;
            foreach (var candidate in candidates)
            {
                var observation = ObserveChapterRowCandidate(candidate);
                observations.Add(observation);
                if (observation.CenterInsideWindow && observation.RenderedAtCenter)
                {
                    visibleResult = candidate;
                    break;
                }
            }
            rowWait.CandidateCount = candidates.Length;
            rowWait.Candidates = observations;
            return visibleResult;
        }, TimeSpan.FromSeconds(45));
        if (result is null)
        {
            Assert.Fail(HitTestDiagnostics.FormatChapterRowFailureBecause(CaptureChapterRowWaitDiagnostic(rowWait)));
        }
        MainWindow.Focus();
        // The visible hit is a TextBlock without Invoke; its ItemContainer
        // owns row activation. UIA selection can target a recycled peer after
        // the result list settles, so activate the row through the same real
        // pointer path a user does, at a point proven to hit that container.
        AutomationElement? container = null;
        for (AutomationElement? node = result; node is not null; node = node.Parent)
        {
            if (node.Patterns.SelectionItem.IsSupported)
            {
                container = node;
                break;
            }
        }
        if (container is null)
        {
            Assert.Fail("a chapter search result row exposes its selectable item container");
            return;
        }
        var rowBounds = container.BoundingRectangle;
        var rowCenterY = (int)(rowBounds.Top + rowBounds.Height / 2);
        var rowPoint = new[]
        {
            new Point((int)rowBounds.Right - 4, rowCenterY),
            new Point((int)rowBounds.Left + 4, rowCenterY),
            BoundsCenter(rowBounds),
        }.FirstOrDefault(point => IsRenderedAtPoint(container, point));
        rowPoint.Should().NotBe(default(Point),
            "the settled result row physically renders inside its item container");
        // The row click is the scenario's first physical input: exactly the
        // gesture a real user uses to open a chapter from a background window,
        // so it must be allowed to perform the input-driven activation rather
        // than demanding foreground ownership the desktop lock may have
        // already handed to an unrelated window.
        TryInjectedActivationClickAt(rowPoint).Should().BeTrue(
            "the chapter row click is delivered to the app window");
        var opened = await WaitForElementAsync(window => window
            .FindAllDescendants(CF.ByAutomationId("PerekSource").And(CF.ByName(chapterSource)))
            .FirstOrDefault(element => !element.IsOffscreen && HasCenterInsideWindow(element) && IsRenderedAtCenter(element)), TimeSpan.FromSeconds(30));
        if (opened is null)
        {
            var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
            Directory.CreateDirectory(artifacts);
            using (var capture = FlaUI.Core.Capturing.Capture.Element(MainWindow))
            {
                capture.ToFile(Path.Join(artifacts, "open-chapter-timeout.png"));
            }
            try
            {
                foreach (var source in MainWindow.FindAllDescendants(CF.ByAutomationId("PerekSource")))
                {
                    Console.WriteLine($"PerekSource diagnostic: name='{source.Name}' off={source.IsOffscreen} " +
                        $"rect={source.BoundingRectangle} centerHit={IsRenderedAtCenter(source)}");
                }
            }
            catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
            {
                Console.WriteLine($"PerekSource diagnostic unavailable: {HitTestDiagnostics.DescribeException(exception)}");
            }
            Assert.Fail("activating the search result opens the requested chapter as the centered reader unit");
        }
    }

    /// <summary>
    /// Finds an element by its automation ID.
    /// </summary>
    public AutomationElement? FindByAutomationId(string automationId)
    {
        return MainWindow.FindFirstDescendant(CF.ByAutomationId(automationId));
    }

    /// <summary>
    /// Finds an element by its name.
    /// </summary>
    public AutomationElement? FindByName(string name)
    {
        return MainWindow.FindFirstDescendant(CF.ByName(name));
    }

    /// <summary>
    /// Finds a button by its text content.
    /// </summary>
    public Button? FindButton(string text)
    {
        var element = MainWindow.FindFirstDescendant(CF.ByName(text));
        return element?.AsButton();
    }
}
