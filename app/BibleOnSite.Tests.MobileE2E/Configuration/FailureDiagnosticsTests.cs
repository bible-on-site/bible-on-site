using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[CollectionDefinition("Failure diagnostics environment", DisableParallelization = true)]
public sealed class FailureDiagnosticsCollection;

[Collection("Failure diagnostics environment")]
[Trait("Category", "Unit")]
[Trait("HostTiming", "Sensitive")]
public sealed class FailureDiagnosticsTests : IDisposable
{
    private readonly string _directory = Path.Join(Path.GetTempPath(), $"failure-diagnostics-{Guid.NewGuid():N}");
    private readonly string? _previous = Environment.GetEnvironmentVariable(FailureDiagnostics.DirectoryVariable);
    private readonly string? _previousPort = Environment.GetEnvironmentVariable(FailureDiagnostics.PortVariable);
    private readonly List<string> _log = [];

    public FailureDiagnosticsTests()
    {
        Directory.CreateDirectory(_directory);
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, null);
        Environment.SetEnvironmentVariable(FailureDiagnostics.PortVariable, null);
    }

    [Fact]
    public void DisabledHandshakeDoesNotCreateFiles()
    {
        FailureDiagnostics.BeforeFailure("test", "session", _log.Add);
        Assert.Empty(Directory.GetFiles(_directory));
        Assert.Empty(_log);
    }

    [Fact]
    public void MissingSupervisorDirectoryIsReportedWithoutCreatingIt()
    {
        var missing = Path.Join(_directory, "absent");
        FailureDiagnostics.WaitForCapture(missing, "test", null, _log.Add, TimeSpan.FromMilliseconds(50));
        Assert.False(Directory.Exists(missing));
        Assert.Contains(_log, line => line.Contains("handshake failed"));
        Assert.DoesNotContain(_log, line => line.Contains("could not be retained"));
    }

    [Fact]
    public async Task ListeningSupervisorAcknowledgesAtomicPublicationWithoutFilesystemEvents()
    {
        using var supervisor = new Supervisor(_directory, (id, stream, cancellation) =>
        {
            Acknowledge(Path.Join(_directory, $"{id}.request.json"));
            Reply(id, stream, cancellation);
            return Task.CompletedTask;
        });
        await StartClient(() => FailureDiagnostics.WaitForCapture(_directory, "test identity", "session identity", _log.Add,
            TimeSpan.FromSeconds(1), request =>
            {
                using var json = JsonDocument.Parse(File.ReadAllText(request));
                var root = json.RootElement;
                var id = root.GetProperty("id").GetString()!;
                Assert.Equal(Guid.ParseExact(id, "N").ToString("N"), id);
                Assert.Equal($"{id}.request.json", Path.GetFileName(request));
                Assert.Equal("test identity", root.GetProperty("test").GetString());
                Assert.Equal("session identity", root.GetProperty("sessionId").GetString());
                Assert.Equal(JsonValueKind.Null, root.GetProperty("scenarioStartedAtUtc").ValueKind);
                Assert.False(root.TryGetProperty("failurePhase", out _));
                Assert.False(root.TryGetProperty("launchId", out _));
                Assert.Equal(TimeSpan.FromSeconds(1),
                    root.GetProperty("deadlineUtc").GetDateTimeOffset() - root.GetProperty("failedAtUtc").GetDateTimeOffset());
                Assert.False(File.Exists(request + ".tmp"));
            }, supervisor.Port));
        await supervisor.Completion.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Empty(_log);
        Assert.Single(Directory.GetFiles(_directory, "*.request.json"));
    }

    [Fact]
    public async Task MissingAcknowledgementIsBoundedAndRetainsRequest()
    {
        using var supervisor = new Supervisor(_directory, async (_, stream, cancellation) =>
        {
            await stream.ReadAsync(new byte[1], cancellation);
        });
        var timer = Stopwatch.StartNew();
        await StartClient(() => FailureDiagnostics.WaitForCapture(_directory, "test", null, _log.Add,
            TimeSpan.FromMilliseconds(50), notificationPort: supervisor.Port));
        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(2));
        Assert.Contains(_log, line => line.Contains("acknowledgement was not received"));
        Assert.Single(Directory.GetFiles(_directory, "*.request.json"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("0")]
    [InlineData("65536")]
    [InlineData("-1")]
    [InlineData("localhost:123")]
    public void InvalidNotificationPortRetainsTheRequestAndReportsFailure(string? port)
    {
        FailureDiagnostics.WaitForCapture(_directory, "test", null, _log.Add,
            TimeSpan.FromMilliseconds(50), notificationPort: port);
        Assert.Contains(_log, line => line.Contains("notification port is missing or invalid"));
        Assert.Single(Directory.GetFiles(_directory, "*.request.json"));
        Assert.Single(Directory.GetFiles(_directory, "*.error.txt"));
    }

    [Theory]
    [InlineData("different")]
    [InlineData("not-retained")]
    [InlineData("closed")]
    [InlineData("extra")]
    public async Task InvalidAcknowledgementCannotCompleteTheHandshake(string failure)
    {
        using var supervisor = new Supervisor(_directory, (id, stream, cancellation) =>
        {
            if (failure == "closed")
            {
                return Task.CompletedTask;
            }
            if (failure != "not-retained")
            {
                Acknowledge(Path.Join(_directory, $"{id}.request.json"));
            }
            // Publish the entire invalid frame before the client can reject
            // and close it; a second write races the client's disconnect.
            Reply(failure == "different" ? new string('0', 32) : id, stream, cancellation,
                extra: failure == "extra" ? "\u0001" : "");
            return Task.CompletedTask;
        });
        await StartClient(() => FailureDiagnostics.WaitForCapture(_directory, "test", null, _log.Add,
            TimeSpan.FromSeconds(1), notificationPort: supervisor.Port));
        await supervisor.Completion.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Contains(_log, line => line.Contains("handshake failed"));
        Assert.Single(Directory.GetFiles(_directory, "*.error.txt"));
    }

    [Fact]
    public async Task FailedScenarioWaitsBeforeCoverageAndDiagnosticsThenRethrowsOriginal()
    {
        var artifacts = Path.Join(_directory, "artifacts");
        var observed = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var supervisor = new Supervisor(_directory, async (id, stream, cancellation) =>
        {
            var request = Path.Join(_directory, $"{id}.request.json");
            observed.TrySetResult(request);
            await release.Task.WaitAsync(cancellation);
            Acknowledge(request);
            Reply(id, stream, cancellation);
        });
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, _directory);
        Environment.SetEnvironmentVariable(FailureDiagnostics.PortVariable, supervisor.Port);
        var failure = new InvalidOperationException("original scenario failure");
        var scenario = new FakeDeviceTest(new ListOutput(_log), new FakeSession(artifacts));
        var beforeScenario = DateTimeOffset.UtcNow;
        DateTimeOffset bodyStartedAt = default;
        var continuation = StartClient(() => Assert.Throws<InvalidOperationException>(() => scenario.Execute(() =>
        {
            bodyStartedAt = DateTimeOffset.UtcNow;
            throw failure;
        })));
        var observedRequest = await observed.Task.WaitAsync(TimeSpan.FromSeconds(5));
        using (var json = JsonDocument.Parse(File.ReadAllText(observedRequest)))
        {
            var root = json.RootElement;
            var scenarioStart = root.GetProperty("scenarioStartedAtUtc").GetDateTimeOffset();
            Assert.InRange(scenarioStart, beforeScenario, bodyStartedAt);
            Assert.True(scenarioStart <= root.GetProperty("failedAtUtc").GetDateTimeOffset());
            Assert.Equal(TimeSpan.FromSeconds(15),
                root.GetProperty("deadlineUtc").GetDateTimeOffset() - root.GetProperty("failedAtUtc").GetDateTimeOffset());
        }
        Assert.False(continuation.IsCompleted);
        Assert.False(Directory.Exists(artifacts));
        release.SetResult();
        Assert.Same(failure, await continuation.WaitAsync(TimeSpan.FromSeconds(5)));
        await supervisor.Completion.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Single(Directory.GetFiles(Path.Join(artifacts, "coverage-evidence"), "*-failed.json"));
        Assert.Single(Directory.GetFiles(artifacts, "*-failed-diagnostics-error.txt"));
    }

    [Fact]
    public void HandshakeErrorsPreserveOriginalScenarioException()
    {
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, Path.Join(_directory, "absent"));
        var failure = new InvalidOperationException("original scenario failure");
        var scenario = new FakeDeviceTest(new ListOutput(_log), new FakeSession(Path.Join(_directory, "artifacts")));
        Assert.Same(failure, Assert.Throws<InvalidOperationException>(() => scenario.Execute(() => throw failure)));
        Assert.Contains(_log, line => line.Contains("handshake failed"));
    }

    [Fact]
    public void SkippedScenarioCompletesAsPassedWithoutAFailureRequest()
    {
        var artifacts = Path.Join(_directory, "artifacts");
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, _directory);
        Environment.SetEnvironmentVariable(FailureDiagnostics.PortVariable, "1");
        var scenario = new FakeDeviceTest(new ListOutput(_log), new FakeSession(artifacts));
        // Assert.Throws cannot intercept a skip — it propagates to the
        // runner — so catch it directly.
        var skipped = false;
        try
        {
            scenario.Execute(() => Assert.Skip("density cannot overshoot"));
        }
        catch (Xunit.Sdk.SkipException)
        {
            skipped = true;
        }
        Assert.True(skipped);
        Assert.Empty(Directory.GetFiles(_directory, "*.request.json"));
        Assert.Single(Directory.GetFiles(Path.Join(artifacts, "coverage-evidence"), "*-passed.json"));
        Assert.Single(Directory.GetFiles(artifacts, "*-passed-diagnostics-error.txt"));
        Assert.DoesNotContain(_log, line => line.Contains("handshake"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ReadinessFailureCapturesCurrentLaunchBeforeAnyScreenshot(bool afterDriverRecovery)
    {
        var artifacts = Path.Join(_directory, "startup-artifacts");
        var observed = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var supervisor = new Supervisor(_directory, async (id, stream, cancellation) =>
        {
            var request = Path.Join(_directory, $"{id}.request.json");
            observed.TrySetResult(request);
            await release.Task.WaitAsync(cancellation);
            Acknowledge(request);
            Reply(id, stream, cancellation);
        });
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, _directory);
        Environment.SetEnvironmentVariable(FailureDiagnostics.PortVariable, supervisor.Port);
        var executor = new StartupExecutor();
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var session = new StartupSession(artifacts, driver);
        var test = new StartupDeviceTest(new ListOutput(_log), session, afterDriverRecovery);
        var previousRecovery = MobileDeviceTest.TransportRecovery;
        var recoveries = 0;
        MobileDeviceTest.TransportRecovery = _ =>
        {
            recoveries++;
            return false;
        };
        try
        {
            var beforeConnect = DateTimeOffset.UtcNow;
            var continuation = StartClient(() => Assert.Throws<ReaderStartupTimeoutException>(
                () => test.InitializeAsync().GetAwaiter().GetResult()));
            var request = await observed.Task.WaitAsync(TimeSpan.FromSeconds(5));
            DateTimeOffset readinessStartedAt;
            using (var json = JsonDocument.Parse(File.ReadAllText(request)))
            {
                var root = json.RootElement;
                Assert.Equal("reader-startup", root.GetProperty("failurePhase").GetString());
                Assert.Equal(StartupDeviceTest.LaunchId, root.GetProperty("launchId").GetString());
                Assert.Equal("startup-session", root.GetProperty("sessionId").GetString());
                readinessStartedAt = root.GetProperty("scenarioStartedAtUtc").GetDateTimeOffset();
                Assert.InRange(readinessStartedAt, beforeConnect, root.GetProperty("failedAtUtc").GetDateTimeOffset());
                Assert.Equal(TimeSpan.FromSeconds(15),
                    root.GetProperty("deadlineUtc").GetDateTimeOffset() - root.GetProperty("failedAtUtc").GetDateTimeOffset());
            }
            Assert.False(continuation.IsCompleted);
            Assert.False(Directory.Exists(artifacts));
            Assert.DoesNotContain(DriverCommand.Screenshot, executor.Commands);
            Assert.DoesNotContain(DriverCommand.GetPageSource, executor.Commands);
            Assert.Equal(afterDriverRecovery ? 2 : 1, session.Acquisitions);
            Assert.Equal(StartupDeviceTest.LaunchId,
                session.LastEnvironment?[ReaderStartupReadiness.LaunchIdEnvironmentVariable]);
            Assert.Equal(afterDriverRecovery ? 2 : 1, test.Connects);
            Assert.Equal(afterDriverRecovery ? 1 : 0, recoveries);

            release.SetResult();
            var failure = await continuation.WaitAsync(TimeSpan.FromSeconds(5));
            await supervisor.Completion.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(readinessStartedAt, failure.StartedAtUtc);
            Assert.Equal(StartupDeviceTest.LaunchId, failure.LaunchId);
            Assert.Single(Directory.GetFiles(_directory, "*.request.json"));
            Assert.Single(Directory.GetFiles(artifacts, "SessionStartup-*-failed.png"));
            Assert.Single(Directory.GetFiles(artifacts, "SessionStartup-*-failed.xml"));
        }
        finally
        {
            release.TrySetResult();
            MobileDeviceTest.TransportRecovery = previousRecovery;
        }
    }

    [Fact]
    public void OutputErrorsDoNotEscapeTheDiagnosticBoundary()
    {
        var originalError = Console.Error;
        using var captured = new StringWriter();
        try
        {
            Console.SetError(captured);
            FailureDiagnostics.WaitForCapture(Path.Join(_directory, "absent"), "test", null,
                _ => throw new IOException("closed output"), TimeSpan.FromMilliseconds(50));
        }
        finally
        {
            Console.SetError(originalError);
        }
        var stderr = captured.ToString();
        Assert.Contains("Failure diagnostics handshake failed:", stderr);
        Assert.Contains("closed output", stderr);
        Assert.DoesNotContain("could not be retained", stderr);
    }

    [Fact]
    public void RetentionErrorsAreLoggedWithoutEscaping()
    {
        FailureDiagnostics.PreserveFailure(
            () => throw new InvalidOperationException("handshake failed"),
            _log.Add,
            "Failure diagnostics handshake",
            _ => throw new IOException("disk full"));
        Assert.Contains(_log, line => line.Contains("Failure diagnostics handshake failed:"));
        Assert.Contains(_log, line => line.Contains("Failure diagnostics error could not be retained: disk full"));
    }

    [Fact]
    public void DoublyFailedOutputPreservesTheOriginalException()
    {
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, Path.Join(_directory, "absent"));
        var originalError = Console.Error;
        using var unavailableConsole = new UnavailableConsoleWriter();
        var outputFailures = 0;
        var original = new InvalidOperationException("original scenario failure");
        var output = new ListOutput(_log, _ =>
        {
            outputFailures++;
            throw new IOException("test output unavailable");
        });
        var scenario = new FakeDeviceTest(output, new FakeSession(Path.Join(_directory, "artifacts")));
        try
        {
            Console.SetError(unavailableConsole);
            Assert.Same(original, Assert.Throws<InvalidOperationException>(() => scenario.Execute(() => throw original)));
            Assert.True(outputFailures > 0);
            Assert.True(unavailableConsole.FailedWrites > 0);
        }
        finally
        {
            Console.SetError(originalError);
        }
    }

    [Fact]
    public void OccupiedArtifactPathCannotReplaceTheOriginalScenarioFailure()
    {
        var artifacts = Path.Join(_directory, "artifacts");
        File.WriteAllText(artifacts, "existing file must survive");
        var original = new InvalidOperationException("original scenario failure");
        var scenario = new FakeDeviceTest(new ListOutput(_log), new FakeSession(artifacts));

        Assert.Same(original, Assert.Throws<InvalidOperationException>(() => scenario.Execute(() => throw original)));

        Assert.Equal("existing file must survive", File.ReadAllText(artifacts));
        Assert.Contains(_log, message => message.Contains("Failure diagnostics failed"));
    }
    [Fact]
    public void ArtifactWriteFailureStillFailsAnOtherwisePassingScenario()
    {
        var artifacts = Path.Join(_directory, "artifacts");
        File.WriteAllText(artifacts, "existing file must survive");
        var scenario = new FakeDeviceTest(new ListOutput(_log), new FakeSession(artifacts));

        Assert.ThrowsAny<IOException>(() => scenario.Execute(() =>
        {
            // The scenario succeeds; only writing its evidence is expected to fail.
        }));

        Assert.Equal("existing file must survive", File.ReadAllText(artifacts));
    }
    // The synchronous client must not occupy the pool used by this in-process
    // asynchronous supervisor. Production uses a separate supervisor process.
    private static Task StartClient(Action operation) =>
        Task.Factory.StartNew(operation, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);

    private static Task<T> StartClient<T>(Func<T> operation) =>
        Task.Factory.StartNew(operation, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);

    private static void Acknowledge(string request)
    {
        var ack = request.Replace(".request.json", ".ack.json", StringComparison.Ordinal);
        File.WriteAllText(ack + ".tmp", "{}");
        File.Move(ack + ".tmp", ack);
    }

    public void Dispose()
    {
        Environment.SetEnvironmentVariable(FailureDiagnostics.DirectoryVariable, _previous);
        Environment.SetEnvironmentVariable(FailureDiagnostics.PortVariable, _previousPort);
        Directory.Delete(_directory, true);
    }

    private static void Reply(string id, NetworkStream stream, CancellationToken cancellation, string extra = "")
    {
        cancellation.ThrowIfCancellationRequested();
        try
        {
            stream.Write(Encoding.ASCII.GetBytes(id + "\n" + extra));
        }
        catch (Exception dropped) when (dropped is IOException or ObjectDisposedException)
        {
            // The client's own budget may already have closed the socket; a reply
            // write that loses that race is a missed request, not a supervisor
            // fault — the client log decides the test outcome.
        }
    }

    private sealed class Supervisor : IDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
        private static readonly TimeSpan Budget = TimeSpan.FromSeconds(5);
        private readonly CancellationTokenSource _deadline = new(Budget);
        private readonly ManualResetEventSlim _listening = new();
        public string Port { get; }
        public Task Completion { get; }

        public Supervisor(string directory, Func<string, NetworkStream, CancellationToken, Task> receive)
        {
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port.ToString(CultureInfo.InvariantCulture);
            var cancellation = _deadline.Token;
            // Production runs the supervisor in a separate process. Give this
            // in-process stand-in its own thread too: async socket continuations
            // on a loaded simulator host must not consume the client's one-second
            // protocol budget merely waiting for the test pool to schedule them.
            Completion = Task.Factory.StartNew(Receive, CancellationToken.None,
                TaskCreationOptions.LongRunning, TaskScheduler.Default);
            _listening.Wait(cancellation);
            void Receive()
            {
                using var stop = cancellation.Register(_listener.Stop);
                _listening.Set();
                using var client = _listener.AcceptTcpClient();
                // The accepted socket is never killed by the watchdog: disposing it
                // mid-exchange produced a clean EOF that the client read as a false
                // `EndOfStreamException` handshake fault on loaded hosts. The client's
                // own budget always closes its side, which releases ReadExactly; the
                // deadline still frees a never-connecting Accept and the receive
                // callbacks through their cooperative token.
                using var stream = client.GetStream();
                var notification = new byte[33];
                try
                {
                    stream.ReadExactly(notification);
                }
                catch (Exception dropped) when (dropped is EndOfStreamException or IOException or ObjectDisposedException)
                {
                    // A client whose budget lapses between connect and notification closes the
                    // socket without sending; a real supervisor must treat that as a missed
                    // request, not a protocol fault.
                    return;
                }
                Assert.Equal((byte)'\n', notification[32]);
                var id = Encoding.ASCII.GetString(notification, 0, 32);
                Assert.Matches("^[a-f0-9]{32}$", id);
                if (!Regex.IsMatch(id, "^[a-f0-9]{32}$", RegexOptions.CultureInvariant))
                {
                    throw new InvalidDataException("Invalid request id.");
                }
                var requestPath = Path.Join(directory, $"{id}.request.json");
                Assert.True(File.Exists(requestPath));
                receive(id, stream, cancellation).GetAwaiter().GetResult();
            }
        }

        public void Dispose()
        {
            _deadline.Cancel();
            _listener.Stop();
            _deadline.Dispose();
            _listening.Dispose();
        }
    }

    private sealed class UnavailableConsoleWriter : StringWriter
    {
        public int FailedWrites { get; private set; }
        public override void WriteLine(string? value)
        {
            FailedWrites++;
            throw new IOException($"console error unavailable: {value}");
        }
    }
    private sealed class ListOutput(List<string> lines, Action<string>? beforeWrite = null) : ITestOutputHelper
    {
        public string Output => string.Join("\n", lines);
        public void Write(string message)
        {
            beforeWrite?.Invoke(message);
            lines.Add(message);
        }
        public void Write(string format, params object[] args) => Write(string.Format(format, args));
        public void WriteLine(string message) => Write(message);
        public void WriteLine(string format, params object[] args) => Write(string.Format(format, args));
    }

    private sealed class FakeSession(string artifacts) : IMobileDeviceSession
    {
        public MobilePlatformAdapter Adapter { get; } = MobilePlatformAdapter.For(MobilePlatform.IOS);
        public MobileTestConfiguration Configuration { get; } = new(MobilePlatform.IOS,
            "/test/app", "test-device", artifacts, new Uri("http://127.0.0.1:4723"));
        public AppiumDriver? Driver => null;
        public bool LastAcquireSoftReset => false;
        public void InvalidateProcessEnvironment()
        {
            // The fake never soft-resets, so there is no process
            // environment signature to forget.
        }
        public void Acquire(IReadOnlyDictionary<string, string>? environment)
        {
            // This fixture exercises failure handling without creating a native device session.
        }
    }

    private sealed class FakeDeviceTest(ITestOutputHelper output, IMobileDeviceSession session)
        : MobileDeviceTest(output, session)
    {
        public void Execute(Action body) => Scenario(body);
    }

    private sealed class StartupSession(string artifacts, AppiumDriver driver) : IMobileDeviceSession
    {
        public MobilePlatformAdapter Adapter { get; } = new IosPlatformAdapter();
        public MobileTestConfiguration Configuration { get; } = new(MobilePlatform.IOS,
            "/test/app", "test-device", artifacts, new Uri("http://127.0.0.1:4723"));
        public AppiumDriver Driver { get; } = driver;
        public bool LastAcquireSoftReset => false;
        public void InvalidateProcessEnvironment()
        {
            // These scenarios never invalidate; the stub only needs the interface shape.
        }
        public int Acquisitions { get; private set; }
        public IReadOnlyDictionary<string, string>? LastEnvironment { get; private set; }
        public void Acquire(IReadOnlyDictionary<string, string>? environment)
        {
            Acquisitions++;
            LastEnvironment = environment;
        }
    }

    private sealed class StartupDeviceTest(ITestOutputHelper output, IMobileDeviceSession session, bool driverFailureFirst)
        : MobileDeviceTest(output, session)
    {
        internal const string LaunchId = "7cc4c496-4e24-478c-93eb-d62e9ec0077c";
        public int Connects { get; private set; }
        protected override void Connect()
        {
            Connects++;
            AcquireSession(LaunchId);
            if (driverFailureFirst && Connects == 1)
            {
                throw new UnknownErrorException("invalid session id");
            }
            var elapsed = TimeSpan.Zero;
            ReaderStartupReadiness.WaitForReady(LaunchId, TimeSpan.FromSeconds(45), _ =>
            {
                elapsed = TimeSpan.FromSeconds(45);
                throw new HttpRequestException("Connection refused (127.0.0.1:4787)");
            }, () => elapsed, _ => throw new InvalidOperationException("The readiness budget is already exhausted."));
        }
    }

    private sealed class StartupExecutor : ICommandExecutor
    {
        private readonly Dictionary<string, CommandInfo> _commands = [];
        public List<string> Commands { get; } = [];
        public bool TryAddCommand(string name, CommandInfo? info) =>
            info != null && _commands.TryAdd(name, info);
        public void Dispose() => _commands.Clear();
        public Response Execute(Command command) => ExecuteAsync(command).GetAwaiter().GetResult();
        public Task<Response> ExecuteAsync(Command command)
        {
            Commands.Add(command.Name);
            object? value = command.Name switch
            {
                var name when name == DriverCommand.NewSession => new Dictionary<string, object> { ["platformName"] = "iOS" },
                var name when name == DriverCommand.Screenshot => "AA==",
                var name when name == DriverCommand.GetPageSource => "<App />",
                _ => null
            };
            return Task.FromResult(new Response("startup-session", value, WebDriverResult.Success));
        }
    }
}
