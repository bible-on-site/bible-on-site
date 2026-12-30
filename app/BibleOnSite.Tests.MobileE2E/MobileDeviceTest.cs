using System.Diagnostics;
using BibleOnSite.Tests.MobileE2E.Configuration;
using BibleOnSite.Tests.MobileE2E.Pages;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// Sequential device scenarios share one Appium session held by the collection
// fixture — per-test isolation comes from restarting the app process rather
// than recreating the driver. The device transport occasionally kills a
// healthy session mid-run (adb "device offline", instrumentation exiting 255
// with the logcat stream, a crashed WebDriverAgent); the session rebuilds it
// once after confirmed cleanup, or after a lost adb transport that
// DeviceTransportRecovery re-proves healthy and ready. Recovery never gates
// the confirmed-death retry; it only heals adb when the death rode a dropped
// transport. Uncertain cleanup stays latched in the session's factory.
// Assertion failures are not WebDriverExceptions
// and never match the classifier, so a retry cannot mask a real regression — a
// second failure propagates normally.
public abstract class MobileDeviceTest : IAsyncLifetime
{
    // Unit tests substitute a fake so recovery paths run without a real adb.
    // Production always probes the device through DeviceTransportRecovery.
    internal static Func<Exception, bool> TransportRecovery { get; set; } = DeviceTransportRecovery.TryReconnect;

    private readonly IMobileDeviceSession _session;

    protected MobileDeviceTest(ITestOutputHelper output, MobileDeviceSession session)
        : this(output, (IMobileDeviceSession)session)
    {
    }

    private protected MobileDeviceTest(ITestOutputHelper output, IMobileDeviceSession session)
    {
        Output = output;
        _session = session;
    }

    protected ITestOutputHelper Output { get; }
    protected MobileTestConfiguration Configuration => _session.Configuration;
    protected AppiumDriver? Driver => _session.Driver;
    protected MobilePlatformAdapter Platform => _session.Adapter;
    protected PerekPage Page { get; private set; } = null!;
    protected virtual TimeProvider Clock => TimeProvider.System;

    // Scenarios that need extra launch environment (e.g. BIBLE_E2E_PERUSHIM
    // synthetic commentary data) return it here; the shared session applies it
    // on the scenario's app restart instead of holding per-test session caps.
    protected virtual IReadOnlyDictionary<string, string>? LaunchEnvironment => null;

    /// <summary>
    /// Connect with a guaranteed process replacement. The environment-matching
    /// soft reset (#4557) skips termination, which is correct between scenarios
    /// but wrong for a scenario whose subject is the relaunch itself: state
    /// that must survive in app data, or layout that must recompose from a cold
    /// start, is proven only when the process actually restarts.
    /// </summary>
    protected void ReconnectWithFreshProcess()
    {
        _session.InvalidateProcessEnvironment();
        Connect();
    }

    public virtual ValueTask InitializeAsync()
    {
        Assert.SkipWhen(E2eSelection.IsExcluded(TestContext.Current),
            "not selected by the e2e-impact manifest");
        try
        {
            Connect();
            return ValueTask.CompletedTask;
        }
        catch (WebDriverException exception) when (DeviceSessionDeath.Matches(exception))
        {
            // The session's own recovery already ran inside Acquire, so this
            // retry only fires when it exhausted its one rebuild. Any other
            // startup failure — and a second death — fails below.
            Output.WriteLine($"{Configuration.Platform}: the session died during startup " +
                $"({exception.Message}); acquiring it once more.");
            if (TransportRecovery(exception))
            {
                Output.WriteLine($"{Configuration.Platform}: adb transport recovered before the retry.");
            }
        }
        catch (WebDriverException exception) when (DeviceTransportLoss.Matches(exception))
        {
            // A lost adb transport is ambiguous — the failed creation may still
            // be settling server-side — so the retry runs only after adb
            // confirms a booted device with a responsive package manager, and
            // the session still re-attempts teardown before creating anything.
            if (!TransportRecovery(exception))
            {
                SaveStartupDiagnostics(exception);
                throw;
            }
            Output.WriteLine($"{Configuration.Platform}: adb transport recovered; acquiring the session once more.");
        }
        catch (Exception exception)
        {
            SaveStartupDiagnostics(exception);
            throw;
        }
        try
        {
            Connect();
        }
        catch (Exception exception)
        {
            SaveStartupDiagnostics(exception);
            throw;
        }
        return default;
    }

    private void SaveStartupDiagnostics(Exception exception)
    {
        var name = $"SessionStartup-{Guid.NewGuid():N}";
        if (exception is ReaderStartupTimeoutException readinessFailure)
        {
            FailureDiagnostics.BeforeStartupFailure(name, Driver?.SessionId?.ToString(), Output.WriteLine, readinessFailure);
        }
        FailureDiagnostics.PreserveFailure(() => SaveDiagnostics(name, "failed", exception), Output.WriteLine);
    }

    // The collection fixture owns the driver's lifetime, so a finished test
    // has nothing to release. The next scenario's acquire restarts the app.
    public virtual ValueTask DisposeAsync() => default;

    protected void Scenario(Action run, [System.Runtime.CompilerServices.CallerMemberName] string name = "")
    {
        try
        {
            Run(run, name);
            return;
        }
        catch (WebDriverException exception) when (DeviceSessionDeath.Matches(exception))
        {
            Output.WriteLine($"{Configuration.Platform}: the device dropped the session mid-scenario " +
                $"({exception.Message}); rebuilding it once.");
            if (TransportRecovery(exception))
            {
                Output.WriteLine($"{Configuration.Platform}: adb transport recovered before the rebuild.");
            }
        }
        catch (WebDriverException exception) when (DeviceTransportLoss.Matches(exception))
        {
            // The scenario died with the transport; rebuilding blind on a still-
            // lost device is not honest, so the rebuild waits for recovery —
            // and the session re-attempts the teardown before creating anyway.
            if (!TransportRecovery(exception))
            {
                throw;
            }
            Output.WriteLine($"{Configuration.Platform}: adb transport recovered; rebuilding the session once.");
        }
        Connect();
        Run(run, name);
    }

    private void Run(Action body, string name)
    {
        var scenarioStartedAtUtc = DateTimeOffset.UtcNow;
        // The caller-member name is the [Fact]/[Theory] method; combining it
        // with the declaring type reproduces the xUnit FullyQualifiedName the
        // coverage tree uses as test identity (#2085). That identity also names
        // the per-test artifacts: method names are not unique across classes,
        // so two tests sharing one would overwrite each other's evidence inside
        // a run and collide again at the shard merge (#2263).
        var test = $"{GetType().FullName}.{name}";
        CoverageEvidence.Begin(test, Configuration.Platform,
            Configuration.ArtifactDirectory, test);
        try
        {
            body();
            CompletePassed(test);
        }
        catch (Xunit.Sdk.SkipException)
        {
            // A skip is a completed attempt, not a failure: its coverage
            // evidence still counts toward the planned shard union, and there
            // is no failed app for the supervisor to sample — the failure
            // handshake does not run.
            CompletePassed(test);
            throw;
        }
        catch
        {
            FailureDiagnostics.BeforeFailure(test, Driver?.SessionId?.ToString(), Output.WriteLine, scenarioStartedAtUtc);
            FailureDiagnostics.PreserveFailure(WriteDriverTelemetry, Output.WriteLine);
            FailureDiagnostics.PreserveFailure(() =>
            {
                CoverageEvidence.RecordSession(Driver?.SessionId);
                CoverageEvidence.Finish("failed");
            }, Output.WriteLine);
            FailureDiagnostics.PreserveFailure(() => CollectAppCoverage(test, "failed"), Output.WriteLine);
            FailureDiagnostics.PreserveFailure(() => SaveDiagnostics(test, "failed"), Output.WriteLine);
            throw;
        }
    }

    private void CompletePassed(string test)
    {
        WriteDriverTelemetry();
        CoverageEvidence.RecordSession(Driver?.SessionId);
        CoverageEvidence.Finish("passed");
        CollectAppCoverage(test, "passed");
        SaveDiagnostics(test, "passed");
    }

    private void WriteDriverTelemetry()
    {
        // A failed scenario must retain its real exception even if its output
        // sink closes. Passing scenarios still surface diagnostic failures.
        var profile = DriverTelemetry.Dump();
        if (profile.Length > 0)
        {
            Output.WriteLine(profile);
        }
    }

    // No live session means no app process is answering the coverage endpoint; unit-test fakes never create a driver, so this also keeps collection out of host-side unit tests.
    private void CollectAppCoverage(string name, string outcome)
    {
        if (Driver == null)
        {
            return;
        }
        try
        {
            AppCoverage.Collect(Configuration, name, outcome, Output);
        }
        catch (Exception exception) //NOSONAR
        {
            // Coverage collection is diagnostic-only: a failure here must never
            // decide (or mask) the scenario's own outcome.
            Output.WriteLine($"{Configuration.Platform}: coverage collection failed: {exception.Message}");
        }
    }

    private PerekPage CreatePage() => new(Driver!, Platform, Clock);

    protected virtual void Connect()
    {
        // Attribute session creation, app restart, startup wait and coverage
        // collection to the scenario that follows them.
        DriverTelemetry.Reset();
        var launchId = Configuration.Platform == MobilePlatform.IOS && InstrumentedStartup
            ? ReaderStartupReadiness.CreateLaunchId()
            : null;
        AcquireSession(launchId);
        Page = CreatePage();
        var startupDeadline = StartHomeStartup();
        if (Configuration.Platform == MobilePlatform.IOS)
        {
            // A soft reset never restarted the process: the readiness handshake
            // would wait on a launch id the running app never received, and the
            // cold-start overlap it optimizes does not exist. The UI-level home
            // tap target and reader startup waits carry the flow on their own,
            // exactly as non-instrumented runs already drive it with no id.
            OpenIosStartupReader(startupDeadline, _session.LastAcquireSoftReset ? null : launchId);
        }
        else
        {
            Page.WaitForHome(startupDeadline - Clock.GetUtcNow().UtcDateTime);
            Page.WaitForStartup(startupDeadline - Clock.GetUtcNow().UtcDateTime);
        }
        // Launch code (App.xaml.cs, MauiProgram, startup navigation) only ever
        // runs before the first reset; attribute it to a startup dump so the
        // merged report still counts it (#1232). Later connects overwrite it —
        // the content is identical app-init hits either way.
        AppCoverage.Collect(Configuration, "_startup", "passed", Output);
        AppCoverage.Reset(Configuration, Output);
    }

    // Unit coverage substitutes the instrumented readiness probe and its gate,
    // while production answers both from the coverage-enabled app build.
    protected virtual bool InstrumentedStartup => AppCoverage.Enabled;

    protected virtual TimeSpan WaitForReaderReady(string launchId, TimeSpan budget) =>
        ReaderStartupReadiness.WaitForReady(launchId, budget);

    private DateTime StartHomeStartup()
    {
        var deadline = Clock.GetUtcNow().UtcDateTime.Add(TimeSpan.FromSeconds(45));
        if (Configuration.Platform == MobilePlatform.IOS)
        {
            MobilePlatformAdapter.EnsurePortrait(Driver!, useViewportWhenUnknown: true);
        }
        return deadline;
    }

    // Snapshot reads cannot prove the automation channel is live: the stale
    // session kept resolving the new app's tree while every hit-test answer
    // came back false. Probe the predicate the first tap relies on — CanTap's
    // live hittable read — giving a transient startup overlay this short
    // window to lift; a persistent fault is the dead binding's signature.
    protected virtual TimeSpan LiveChannelProbe => TimeSpan.FromSeconds(5);

    private void OpenIosStartupReader(DateTime deadline, string? launchId)
    {
        // WebDriverAgent can resolve the relaunched app's tree while its live
        // session remains bound to the terminated process (#3379). Re-pin it
        // once and require a fresh visible, hittable Home tile before tapping.
        var frame = Page.WaitForIosHomeTapTarget(deadline, LiveChannelProbe);
        var readinessLaunchId = launchId;
        if (frame == null)
        {
            Output.WriteLine($"{Configuration.Platform}: the relaunched Home answers element " +
                "lookups but its live attribute channel faults — the automation session stayed " +
                "bound to the terminated process; launching once more to re-pin it.");
            readinessLaunchId = InstrumentedStartup ? ReaderStartupReadiness.CreateLaunchId() : null;
            // Re-pinning only works through a real process replacement — the
            // environment-matching soft reset would re-navigate the same
            // process and leave the stale binding exactly as it was.
            _session.InvalidateProcessEnvironment();
            AcquireSession(readinessLaunchId);
            Page = CreatePage();
            deadline = StartHomeStartup();
            frame = Page.WaitForIosHomeTapTarget(deadline, LiveChannelProbe);
            Assert.True(frame.HasValue, $"{Configuration.Platform}: the live attribute " +
                "channel still faults through a second launch; the automation session stayed " +
                "bound to the terminated process.");
        }
        var readinessRemaining = deadline - Clock.GetUtcNow().UtcDateTime;
        if (readinessLaunchId != null && readinessRemaining > TimeSpan.Zero)
        {
            // The app-side readiness signal is monotonic. Let the slow first
            // accessibility lookup overlap its cold-start progression, then
            // spend only the deadline left unused by that observation.
            _ = WaitForReaderReady(readinessLaunchId, readinessRemaining);
        }
        Page.OpenIosStartupReader(frame.Value, deadline);
    }

    // Unit coverage substitutes IMobileDeviceSession to observe this path
    // without a device.
    protected void AcquireSession() => AcquireSession(null);

    protected void AcquireSession(string? launchId)
    {
        if (launchId == null)
        {
            _session.Acquire(LaunchEnvironment);
            return;
        }
        var environment = LaunchEnvironment is { } supplied
            ? new Dictionary<string, string>(supplied)
            : new Dictionary<string, string>();
        environment[ReaderStartupReadiness.LaunchIdEnvironmentVariable] = launchId;
        _session.Acquire(environment);
    }

    protected void SaveDiagnostics(string name, string outcome) =>
        SaveDiagnostics(name, outcome, null);

    private string AppiumLogTail()
    {
        try
        {
            var tail = AppiumLog.Tail(Configuration.ArtifactDirectory);
            return tail.Length == 0 ? string.Empty : $"\n--- appium.log tail ---\n{tail}";
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            return $"\n--- appium.log tail unavailable: {exception.Message} ---";
        }
    }

    private void SaveDiagnostics(string name, string outcome, Exception? error)
    {
        var prefix = Path.Join(Configuration.ArtifactDirectory, $"{name}-{outcome}");
        Directory.CreateDirectory(Configuration.ArtifactDirectory);
        if (Driver == null)
        {
            // A session-creation failure leaves no device state to capture; keep
            // the startup exception, the adb device listing, and the Appium
            // server log tail (the WDA/install handshake only exists there).
            var details = error is null
                ? "The session was never created."
                : $"The session was never created.\n{error}{DeviceTransportRecovery.DeviceListing()}{AppiumLogTail()}";
            File.WriteAllText(prefix + "-diagnostics-error.txt", details);
        }
        else
        {
            try
            {
                Driver.GetScreenshot().SaveAsFile(prefix + ".png");
                // Passing screenshots record the visual state. Native source
                // is captured on failure; scenarios that assert its content
                // still request the complete tree directly.
                if (outcome == "failed")
                {
                    File.WriteAllText(prefix + ".xml", Driver.PageSource);
                }
            }
            catch (WebDriverException exception)
            {
                // Preserve the scenario failure when a crashed app prevents diagnostics.
                File.WriteAllText(prefix + "-diagnostics-error.txt", exception.ToString());
                Output.WriteLine($"Could not capture device diagnostics: {exception}");
                if (outcome == "passed")
                {
                    throw;
                }
            }
        }
        Output.WriteLine($"{Configuration.Platform}: {name} {outcome}; artifacts: {prefix}");
    }
}

[CollectionDefinition("Mobile device", DisableParallelization = true)]
public sealed class MobileDeviceCollection : ICollectionFixture<MobileDeviceSession>;
