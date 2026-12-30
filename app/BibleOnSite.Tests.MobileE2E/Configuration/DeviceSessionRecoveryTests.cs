using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[Trait("Category", "Unit")]
public sealed class DeviceSessionRecoveryTests
{
    private readonly List<string> _log = [];
    private readonly FakeDeviceTest _test;
    private readonly string _artifacts = Path.Join(Path.GetTempPath(), $"e2e-{Guid.NewGuid():N}");

    public DeviceSessionRecoveryTests() =>
        _test = new(new ListOutput(_log), new FakeSession(_artifacts));

    [Fact]
    public void SessionLossRebuildsTheSessionAndRerunsOnce()
    {
        var calls = 0;
        _test.Execute(() =>
        {
            calls++;
            if (calls == 1)
            {
                throw new UnknownErrorException(
                    "Could not proxy command to the remote server. Original error: socket hang up");
            }
        });

        Assert.Equal(2, calls);
        Assert.Equal(1, _test.Rebuilds);
        Assert.Contains(_log, line => line.Contains("rebuilding it once"));
    }

    [Fact]
    public void ASecondFailureIsNotRetriedAgain()
    {
        var calls = 0;
        var failure = new UnknownErrorException("invalid session id");
        var thrown = Assert.Throws<UnknownErrorException>(() => _test.Execute(() =>
        {
            calls++;
            throw failure;
        }));

        Assert.Same(failure, thrown);
        Assert.Equal(2, calls);
        Assert.Equal(1, _test.Rebuilds);
    }

    [Fact]
    public void AssertionFailuresNeverTriggerARebuild()
    {
        var calls = 0;
        Assert.ThrowsAny<Xunit.Sdk.XunitException>(() => _test.Execute(() =>
        {
            calls++;
            Assert.Fail("the app rendered the wrong content");
        }));

        Assert.Equal(1, calls);
        Assert.Equal(0, _test.Rebuilds);
    }

    [Fact]
    public void OrdinaryDriverFailuresAreNotRetried()
    {
        var calls = 0;
        Assert.Throws<WebDriverTimeoutException>(() => _test.Execute(() =>
        {
            calls++;
            throw new WebDriverTimeoutException("No visible element matching the locator met the condition.");
        }));

        Assert.Equal(1, calls);
        Assert.Equal(0, _test.Rebuilds);
    }

    [Fact]
    public async Task SessionDeathDuringStartupCreatesTheSessionOnceMore()
    {
        _test.ConnectFailures.Enqueue(new UnknownErrorException("invalid session id"));

        await _test.Start();

        Assert.Equal(2, _test.Rebuilds);
        Assert.Contains(_log, line => line.Contains("died during startup"));
    }

    [Fact]
    public async Task SessionEndingProxyTimeoutUsesTheExistingSingleStartupRecovery()
    {
        _test.ConnectFailures.Enqueue(new WebDriverTimeoutException(
            "The driver did not receive any response from the 'findElements' command within 120000 ms"));

        await _test.Start();

        Assert.Equal(2, _test.Rebuilds);
        Assert.Contains(_log, line => line.Contains("died during startup"));
    }

    [Fact]
    public async Task ASecondSessionEndingProxyTimeoutStillFails()
    {
        const string message = "The driver did not receive any response from the 'findElements' command within 120000 ms";
        _test.ConnectFailures.Enqueue(new WebDriverTimeoutException(message));
        var failure = new WebDriverTimeoutException(message);
        _test.ConnectFailures.Enqueue(failure);

        var thrown = await Assert.ThrowsAsync<WebDriverTimeoutException>(() => _test.Start().AsTask());

        Assert.Same(failure, thrown);
        Assert.Equal(2, _test.Rebuilds);
    }

    [Fact]
    public async Task StartupFailuresUnrelatedToTheTransportAreNotRetried()
    {
        var failure = new TimeoutException("session creation timed out before a session id existed");
        _test.ConnectFailures.Enqueue(failure);

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => _test.Start().AsTask());

        Assert.Same(failure, thrown);
        Assert.Equal(1, _test.Rebuilds);
    }

    [Fact]
    public async Task RefusedReadinessEndpointDoesNotReacquireOrInvokeTransportRecovery()
    {
        var session = new FakeSession(_artifacts);
        var test = new ReadinessDeviceTest(new ListOutput(_log), session);
        var previous = MobileDeviceTest.TransportRecovery;
        var recoveries = 0;
        MobileDeviceTest.TransportRecovery = _ =>
        {
            recoveries++;
            return true;
        };
        try
        {
            var failure = await Assert.ThrowsAsync<ReaderStartupTimeoutException>(() => test.InitializeAsync().AsTask());
            Assert.Contains("did not settle within 45 seconds", failure.Message);
            Assert.Contains("Connection refused (127.0.0.1:4787)", failure.Message);
            Assert.False(DeviceSessionDeath.Matches(failure));
            Assert.False(DeviceTransportLoss.Matches(failure));
            Assert.Equal(1, test.Connects);
            Assert.Equal(1, session.Acquisitions);
            Assert.Equal(0, recoveries);
            Assert.DoesNotContain(_log, line => line.Contains("acquiring it once more"));
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
        }
    }

    [Fact]
    public async Task OccupiedStartupArtifactPathCannotReplaceTheReadinessTimeout()
    {
        File.WriteAllText(_artifacts, "existing file must survive");
        var session = new FakeSession(_artifacts);
        var failure = new ReaderStartupTimeoutException("7cc4c496-4e24-478c-93eb-d62e9ec0077c",
            DateTimeOffset.UtcNow, "Reader startup timed out: Connection refused (127.0.0.1:4787)");
        var test = new StartupFaultDeviceTest(new ListOutput(_log), session, failure);
        var previous = MobileDeviceTest.TransportRecovery;
        var recoveries = 0;
        MobileDeviceTest.TransportRecovery = _ =>
        {
            recoveries++;
            return true;
        };
        try
        {
            var thrown = await Assert.ThrowsAsync<ReaderStartupTimeoutException>(() => test.InitializeAsync().AsTask());
            Assert.Same(failure, thrown);
            Assert.Equal(1, test.Connects);
            Assert.Equal(1, session.Acquisitions);
            Assert.Equal(0, recoveries);
            Assert.Equal("existing file must survive", File.ReadAllText(_artifacts));
            Assert.Contains(_log, line => line.Contains("Failure diagnostics failed"));
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
            File.Delete(_artifacts);
        }
    }

    [Fact]
    public async Task ASecondStartupDeathStillFails()
    {
        _test.ConnectFailures.Enqueue(new UnknownErrorException("invalid session id"));
        _test.ConnectFailures.Enqueue(new UnknownErrorException("invalid session id"));

        await Assert.ThrowsAsync<UnknownErrorException>(() => _test.Start().AsTask());

        Assert.Equal(2, _test.Rebuilds);
    }

    [Fact]
    public async Task TransportLossDuringStartupRetriesOnceAfterRecovery()
    {
        var previous = MobileDeviceTest.TransportRecovery;
        MobileDeviceTest.TransportRecovery = _ => true;
        try
        {
            _test.ConnectFailures.Enqueue(new UnknownErrorException("adb: device offline"));

            await _test.Start();

            Assert.Equal(2, _test.Rebuilds);
            Assert.Contains(_log, line => line.Contains("adb transport recovered"));
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
        }
    }

    [Fact]
    public async Task TransportLossDuringStartupWithoutRecoveryIsNotRetried()
    {
        var previous = MobileDeviceTest.TransportRecovery;
        MobileDeviceTest.TransportRecovery = _ => false;
        var failure = new UnknownErrorException("adb: device offline");
        _test.ConnectFailures.Enqueue(failure);
        try
        {
            var thrown = await Assert.ThrowsAsync<UnknownErrorException>(() => _test.Start().AsTask());

            Assert.Same(failure, thrown);
            Assert.Equal(1, _test.Rebuilds);
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
        }
    }

    [Fact]
    public void TransportLossMidScenarioRebuildsAfterRecovery()
    {
        var previous = MobileDeviceTest.TransportRecovery;
        MobileDeviceTest.TransportRecovery = _ => true;
        var calls = 0;
        try
        {
            _test.Execute(() =>
            {
                calls++;
                if (calls == 1)
                {
                    throw new UnknownErrorException("adb: device offline");
                }
            });

            Assert.Equal(2, calls);
            Assert.Equal(1, _test.Rebuilds);
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
        }
    }

    [Fact]
    public void TransportLossMidScenarioWithoutRecoveryFailsHonestly()
    {
        var previous = MobileDeviceTest.TransportRecovery;
        MobileDeviceTest.TransportRecovery = _ => false;
        var calls = 0;
        var failure = new UnknownErrorException("adb: device offline");
        try
        {
            var thrown = Assert.Throws<UnknownErrorException>(() => _test.Execute(() =>
            {
                calls++;
                throw failure;
            }));

            Assert.Same(failure, thrown);
            Assert.Equal(1, calls);
            Assert.Equal(0, _test.Rebuilds);
        }
        finally
        {
            MobileDeviceTest.TransportRecovery = previous;
        }
    }

    [Fact]
    public void LaunchEnvironmentReachesTheSession()
    {
        var session = new FakeSession(_artifacts);
        var test = new EnvironmentDeviceTest(new ListOutput(_log), session);

        test.Reacquire();

        Assert.Equal("1", session.LastEnvironment?["BIBLE_E2E_PERUSHIM"]);
    }

    [Fact]
    public void StartupIdentityReachesTheRestartAlongsideScenarioEnvironment()
    {
        var session = new FakeSession(_artifacts);
        var test = new EnvironmentDeviceTest(new ListOutput(_log), session);
        var launchId = Guid.NewGuid().ToString("D");

        test.Reacquire(launchId);

        Assert.Equal("1", session.LastEnvironment?["BIBLE_E2E_PERUSHIM"]);
        Assert.Equal(launchId, session.LastEnvironment?[ReaderStartupReadiness.LaunchIdEnvironmentVariable]);
    }

    private sealed class ListOutput(List<string> lines) : ITestOutputHelper
    {
        public string Output => string.Join("\n", lines);
        public void Write(string message) => lines.Add(message);
        public void Write(string format, params object[] args) => lines.Add(string.Format(format, args));
        public void WriteLine(string message) => lines.Add(message);
        public void WriteLine(string format, params object[] args) => lines.Add(string.Format(format, args));
    }

    private sealed class FakeSession(string artifacts) : IMobileDeviceSession
    {
        public MobilePlatformAdapter Adapter { get; } =
            MobilePlatformAdapter.For(MobilePlatform.Android);
        public MobileTestConfiguration Configuration { get; } = new(
            MobilePlatform.Android, "/test/app", "test-device", artifacts,
            new Uri("http://127.0.0.1:4723"));
        public AppiumDriver? Driver => null;
        public bool LastAcquireSoftReset => false;
        public void InvalidateProcessEnvironment()
        {
            // The fake never soft-resets, so there is no process
            // environment signature to forget.
        }
        public int Acquisitions { get; private set; }
        public IReadOnlyDictionary<string, string>? LastEnvironment { get; private set; }
        public void Acquire(IReadOnlyDictionary<string, string>? environment)
        {
            Acquisitions++;
            LastEnvironment = environment;
        }
    }

    private sealed class FakeDeviceTest(ITestOutputHelper output, IMobileDeviceSession session)
        : MobileDeviceTest(output, session)
    {
        public int Rebuilds { get; private set; }
        public Queue<Exception> ConnectFailures { get; } = new();
        protected override void Connect()
        {
            Rebuilds++;
            if (ConnectFailures.Count > 0)
            {
                throw ConnectFailures.Dequeue();
            }
        }
        public void Execute(Action run) => Scenario(run);
        public ValueTask Start() => InitializeAsync();
    }

    private sealed class EnvironmentDeviceTest(ITestOutputHelper output, IMobileDeviceSession session)
        : MobileDeviceTest(output, session)
    {
        protected override IReadOnlyDictionary<string, string> LaunchEnvironment =>
            new Dictionary<string, string> { ["BIBLE_E2E_PERUSHIM"] = "1" };
        public void Reacquire() => AcquireSession();
        public void Reacquire(string launchId) => AcquireSession(launchId);
    }

    private sealed class ReadinessDeviceTest(ITestOutputHelper output, IMobileDeviceSession session)
        : MobileDeviceTest(output, session)
    {
        public int Connects { get; private set; }
        protected override void Connect()
        {
            Connects++;
            AcquireSession();
            var elapsed = TimeSpan.Zero;
            ReaderStartupReadiness.WaitForReady("7cc4c496-4e24-478c-93eb-d62e9ec0077c", TimeSpan.FromSeconds(45),
                _ =>
                {
                    elapsed = TimeSpan.FromSeconds(45);
                    throw new HttpRequestException("Connection refused (127.0.0.1:4787)");
                }, () => elapsed, _ => throw new InvalidOperationException("The readiness budget is already exhausted."));
        }
    }

    private sealed class StartupFaultDeviceTest(ITestOutputHelper output, IMobileDeviceSession session,
        ReaderStartupTimeoutException failure) : MobileDeviceTest(output, session)
    {
        public int Connects { get; private set; }
        protected override void Connect()
        {
            Connects++;
            AcquireSession();
            throw failure;
        }
    }
}
