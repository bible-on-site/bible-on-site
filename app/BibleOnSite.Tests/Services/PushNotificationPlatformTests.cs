using System.Net;
using System.Text.Json;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using FluentAssertions;
using Microsoft.Maui.Storage;
using Moq;
using Xunit;

namespace BibleOnSite.Tests.Services;

public class HttpPushDeviceRegistryTests
{
    private sealed class CaptureHandler(
        HttpStatusCode status,
        string responseBody = "{\"registered\":true,\"legacyMigrated\":false,\"legacyUnresolved\":false}") : HttpMessageHandler
    {
        public HttpRequestMessage? LastRequest;
        public string? LastBody;

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken ct)
        {
            LastRequest = request;
            LastBody = request.Content is null
                ? null
                : await request.Content.ReadAsStringAsync(ct);
            return new HttpResponseMessage(status) { Content = new StringContent(responseBody) };
        }
    }

    private static HttpPushDeviceRegistry CreateRegistry(HttpClient http) =>
        new(http, () => "https://site.example");

    [Fact]
    public async Task RegisterAsync_PostsContractPayloadToDeviceRoute()
    {
        var handler = new CaptureHandler(HttpStatusCode.OK);
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);
        var registration = new PushDeviceRegistration(
            "user-1", "fid-1", "token-1", "android", ["daily_perek"], "5.1.8");

        var result = await registry.RegisterAsync(registration, "firebase-id-token", CancellationToken.None);

        result.Should().Be(new PushDeviceRegistrationResult(false, false));
        handler.LastRequest.Should().NotBeNull();
        handler.LastRequest!.Method.Should().Be(HttpMethod.Post);
        handler.LastRequest.RequestUri!.ToString().Should().Be("https://site.example/api/push/device");
        handler.LastRequest.Headers.Authorization.Should().NotBeNull();
        handler.LastRequest.Headers.Authorization!.Scheme.Should().Be("Bearer");
        handler.LastRequest.Headers.Authorization.Parameter.Should().Be("firebase-id-token");
        using var doc = JsonDocument.Parse(handler.LastBody!);
        var root = doc.RootElement;
        root.GetProperty("userId").GetString().Should().Be("user-1");
        root.GetProperty("installationId").GetString().Should().Be("fid-1");
        root.GetProperty("token").GetString().Should().Be("token-1");
        root.GetProperty("platform").GetString().Should().Be("android");
        root.GetProperty("topics").EnumerateArray().Select(e => e.GetString()).Should().Equal("daily_perek");
        root.GetProperty("appVersion").GetString().Should().Be("5.1.8");
    }

    [Fact]
    public async Task RegisterAsync_ReadsUnresolvedLegacyOutcome()
    {
        var handler = new CaptureHandler(
            HttpStatusCode.Created,
            "{\"registered\":true,\"legacyMigrated\":false,\"legacyUnresolved\":true}");
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);

        var result = await registry.RegisterAsync(
            new PushDeviceRegistration("u", "i", "t", "android", [], "1", "legacy"),
            "auth",
            CancellationToken.None);

        result.Should().Be(new PushDeviceRegistrationResult(false, true));
    }

    [Fact]
    public async Task RegisterAsync_WithoutOutcomeField_KeepsLegacyKeyConservatively()
    {
        var handler = new CaptureHandler(
            HttpStatusCode.Created,
            "{\"registered\":true,\"legacyMigrated\":false}");
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);

        var result = await registry.RegisterAsync(
            new PushDeviceRegistration("u", "i", "t", "android", [], "1", "legacy"),
            "auth",
            CancellationToken.None);

        result.LegacyUnresolved.Should().BeTrue(
            "an older server cannot confirm migration, so cleanup evidence is retained conservatively");
    }

    [Fact]
    public async Task UnregisterAsync_DeletesWithUserIdBody()
    {
        var handler = new CaptureHandler(HttpStatusCode.OK);
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);

        await registry.UnregisterAsync("user-1", "firebase-id-token", CancellationToken.None);

        handler.LastRequest!.Method.Should().Be(HttpMethod.Delete);
        handler.LastRequest.RequestUri!.ToString().Should().Be("https://site.example/api/push/device");
        handler.LastRequest.Headers.Authorization.Should().NotBeNull();
        handler.LastRequest.Headers.Authorization!.Parameter.Should().Be("firebase-id-token");
        using var doc = JsonDocument.Parse(handler.LastBody!);
        doc.RootElement.GetProperty("userId").GetString().Should().Be("user-1");
    }

    [Fact]
    public async Task UnregisterAsync_WithoutCredentialOmitsAuthorizationHeader()
    {
        var handler = new CaptureHandler(HttpStatusCode.OK);
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);

        await registry.UnregisterAsync("legacy-user", null, CancellationToken.None);

        handler.LastRequest!.Method.Should().Be(HttpMethod.Delete);
        handler.LastRequest.Headers.Authorization.Should().BeNull();
        using var doc = JsonDocument.Parse(handler.LastBody!);
        doc.RootElement.GetProperty("userId").GetString().Should().Be("legacy-user");
    }

    [Fact]
    public async Task RegisterAsync_OnNonSuccess_ThrowsForCallerToLog()
    {
        var handler = new CaptureHandler(HttpStatusCode.NotFound);
        using var http = new HttpClient(handler);
        var registry = CreateRegistry(http);

        await registry
            .Invoking(r => r.RegisterAsync(
                new PushDeviceRegistration("u", "i", "t", "android", [], "1"), "auth", CancellationToken.None))
            .Should().ThrowAsync<HttpRequestException>();
    }
}

public class MauiPushStateStoreTests
{
    [Fact]
    public async Task SecureStore_IsUsedWhenPlatformChoosesKeychain()
    {
        var secure = new Mock<ISecureStorage>();
        var preferences = new Mock<IPreferences>();
        secure.Setup(s => s.GetAsync("k")).ReturnsAsync("v");
        var store = new MauiPushStateStore(secure.Object, preferences.Object, useSecure: true);

        (await store.GetAsync("k", CancellationToken.None)).Should().Be("v");
        await store.SetAsync("k", "v2", CancellationToken.None);
        await store.RemoveAsync("k", CancellationToken.None);

        secure.Verify(s => s.SetAsync("k", "v2"), Times.Once);
        secure.Verify(s => s.Remove("k"), Times.Once);
        preferences.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task PreferencesStore_IsUsedWhenPlatformChoosesBackup()
    {
        var secure = new Mock<ISecureStorage>();
        var preferences = new Mock<IPreferences>();
        preferences.Setup(p => p.Get<string?>("k", null, null)).Returns("v");
        var store = new MauiPushStateStore(secure.Object, preferences.Object, useSecure: false);

        (await store.GetAsync("k", CancellationToken.None)).Should().Be("v");
        await store.SetAsync("k", "v2", CancellationToken.None);
        await store.RemoveAsync("k", CancellationToken.None);

        preferences.Verify(p => p.Set("k", "v2", null), Times.Once);
        preferences.Verify(p => p.Remove("k", null), Times.Once);
        secure.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task SecureReadFailure_ReturnsNullSoIdentityReseeds()
    {
        var secure = new Mock<ISecureStorage>();
        secure.Setup(s => s.GetAsync("k")).ThrowsAsync(new InvalidOperationException("corrupt"));
        var store = new MauiPushStateStore(secure.Object, Mock.Of<IPreferences>(), useSecure: true);

        (await store.GetAsync("k", CancellationToken.None)).Should().BeNull();
    }
}

public class PerekPreferencesViewModelNotificationTests
{
    private sealed class FakePush : IPushNotificationService
    {
        public PushEnableResult NextResult = PushEnableResult.Enabled;
        public bool Supported = true;
        public Task<PushEnableResult>? PendingResult { get; set; }
        public bool Fail { get; set; }
        public List<bool> SetCalls { get; } = [];
        public bool IsSupported => Supported;
        public string? CurrentToken => null;
        public string? NotificationUserId => null;
#pragma warning disable S1172 // Fake satisfies the service contract; unused arguments are interface-required.
        public Task<PushEnableResult> SetEnabledAsync(bool enabled, CancellationToken ct)
        {
            SetCalls.Add(enabled);
            return Fail ? Task.FromException<PushEnableResult>(new IOException("push unavailable")) : PendingResult ?? Task.FromResult(NextResult);
        }
        public Task ApplyEnabledPreferenceAsync(CancellationToken ct) => Task.CompletedTask;
        public void DispatchNotificationTap(IReadOnlyDictionary<string, string>? data)
        {
            // No-op: preference tests do not exercise system-alert taps.
        }
        public Task EnsureInitializedAsync(CancellationToken ct) => Task.CompletedTask;
#pragma warning restore S1172
    }

    private sealed class FakeDailyReminders : IDailyPerekReminderService
    {
        public PushEnableResult NextResult = PushEnableResult.Enabled;
        public bool Supported = true;
        public Task<PushEnableResult>? PendingResult { get; set; }
        public bool Fail { get; set; }
        public List<bool> SetCalls { get; } = [];
        public bool IsSupported => Supported;
#pragma warning disable S1172 // Fake satisfies the service contract; ct is interface-required.
        public Task<PushEnableResult> SetEnabledAsync(bool enabled, CancellationToken ct)
        {
            SetCalls.Add(enabled);
            return Fail ? Task.FromException<PushEnableResult>(new IOException("reminders unavailable")) : PendingResult ?? Task.FromResult(NextResult);
        }
        public Task ApplyEnabledPreferenceAsync(CancellationToken ct) => Task.CompletedTask;
#pragma warning restore S1172
    }

    private sealed class FakeNavigator(bool choiceResult) : IAppNavigator
    {
        public int ChoiceCalls;
        public int AlertCalls;
#pragma warning disable S1172 // Fake satisfies the navigator contract; route/text arguments unused.
        public Task GoToAsync(string route) => Task.CompletedTask;
        public Task GoToAsync(string route, bool animate, IDictionary<string, object>? parameters) => Task.CompletedTask;
        public Task GoToQueuedAsync(string route) => Task.CompletedTask;
        public Task DisplayAlertAsync(string title, string message, string cancel)
        {
            AlertCalls++;
            return Task.CompletedTask;
        }
        public Task<bool> DisplayChoiceAsync(string title, string message, string accept, string cancel)
        {
            ChoiceCalls++;
            return Task.FromResult(choiceResult);
        }
        public Task<bool> DisplayDestructiveChoiceAsync(string title, string message, string destructive, string cancel) =>
            Task.FromResult(choiceResult);
#pragma warning restore S1172
    }

    private static (PerekPreferencesViewModel ViewModel, PreferencesService Prefs, FakePush Push,
        FakeDailyReminders Daily, FakeNavigator Navigator) CreateViewModel(
        PushEnableResult pushResult = PushEnableResult.Enabled,
        PushEnableResult dailyResult = PushEnableResult.Enabled)
    {
        var prefs = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        prefs.Load();
        var push = new FakePush { NextResult = pushResult };
        var daily = new FakeDailyReminders { NextResult = dailyResult };
        var navigator = new FakeNavigator(false);
        return (new PerekPreferencesViewModel(prefs, push, navigator, daily), prefs, push, daily, navigator);
    }

    [Fact]
    public async Task DailyReminderSetTrue_DelegatesToLocalReminderServiceOnly()
    {
        var (vm, _, push, daily, _) = CreateViewModel();

        await vm.SetDailyPerekReminderAsync(true);

        daily.SetCalls.Should().Equal(true);
        push.SetCalls.Should().BeEmpty("the daily reminder lane is local and independent");
    }

    [Fact]
    public async Task SystemNotificationsSetTrue_DelegatesToPushServiceOnly()
    {
        var (vm, _, push, daily, _) = CreateViewModel();

        await vm.SetSystemNotificationsAsync(true);

        push.SetCalls.Should().Equal(true);
        daily.SetCalls.Should().BeEmpty("system alerts are central and independent");
    }

    [Fact]
    public async Task DailyReminderWhenDenied_OpensExplanationAndLeavesPreferenceOff()
    {
        var (vm, prefs, _, _, navigator) = CreateViewModel(dailyResult: PushEnableResult.PermissionDenied);

        await vm.SetDailyPerekReminderAsync(true);

        navigator.ChoiceCalls.Should().Be(1);
        prefs.DailyPerekReminderEnabled.Should().BeFalse();
        prefs.SystemNotificationsEnabled.Should().BeFalse();
    }

    [Fact]
    public async Task SystemNotificationsWhenFailed_ShowsAlertAndLeavesPreferenceOff()
    {
        var (vm, prefs, _, _, navigator) = CreateViewModel(pushResult: PushEnableResult.Failed);

        await vm.SetSystemNotificationsAsync(true);

        navigator.AlertCalls.Should().Be(1);
        prefs.SystemNotificationsEnabled.Should().BeFalse();
    }

    [Fact]
    public void SupportProperties_MirrorTheirIndependentLanes()
    {
        var prefs = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        prefs.Load();
        var vm = new PerekPreferencesViewModel(prefs,
            new FakePush { Supported = false }, new FakeNavigator(false), new FakeDailyReminders { Supported = true });

        vm.DailyRemindersSupported.Should().BeTrue();
        vm.SystemNotificationsSupported.Should().BeFalse();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void NotificationSetters_WhenUnchanged_DoNotCallEitherService(bool enabled)
    {
        var (vm, prefs, push, daily, _) = CreateViewModel();
        prefs.DailyPerekReminderEnabled = enabled;
        prefs.SystemNotificationsEnabled = enabled;

        vm.DailyPerekReminderEnabled = enabled;
        vm.SystemNotificationsEnabled = enabled;

        daily.SetCalls.Should().BeEmpty();
        push.SetCalls.Should().BeEmpty();
    }

    [Fact]
    public async Task InFlightDailyChange_DoesNotBlockIndependentSystemChange()
    {
        var completion = new TaskCompletionSource<PushEnableResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var (vm, _, push, daily, _) = CreateViewModel();
        daily.PendingResult = completion.Task;

        var dailyChange = vm.SetDailyPerekReminderAsync(true);
        vm.SystemNotificationsEnabled = true;

        push.SetCalls.Should().Equal(true);
        completion.SetResult(PushEnableResult.Enabled);
        await dailyChange;
    }

    [Fact]
    public async Task DailyReminderWhenServiceThrows_NotifiesAndAllowsRetry()
    {
        var (vm, _, _, daily, _) = CreateViewModel();
        daily.Fail = true;
        var properties = new List<string?>();
        vm.PropertyChanged += (_, e) => properties.Add(e.PropertyName);

        await vm.SetDailyPerekReminderAsync(true);

        properties.Should().Contain(nameof(PerekPreferencesViewModel.DailyPerekReminderEnabled));
        vm.DailyPerekReminderEnabled.Should().BeFalse();
        daily.Fail = false;
        vm.DailyPerekReminderEnabled = true;
        daily.SetCalls.Should().Equal(true, true);
    }

    [Fact]
    public async Task SystemNotificationsWhenServiceThrows_NotifiesAndAllowsRetry()
    {
        var (vm, _, push, _, _) = CreateViewModel();
        push.Fail = true;
        var properties = new List<string?>();
        vm.PropertyChanged += (_, e) => properties.Add(e.PropertyName);

        await vm.SetSystemNotificationsAsync(true);

        properties.Should().Contain(nameof(PerekPreferencesViewModel.SystemNotificationsEnabled));
        vm.SystemNotificationsEnabled.Should().BeFalse();
        push.Fail = false;
        vm.SystemNotificationsEnabled = true;
        push.SetCalls.Should().Equal(true, true);
    }

    [Fact]
    public async Task NotificationPermissionDenied_WhenUserAcceptsSystemSettings_CompletesTheSettingsPath()
    {
        var navigator = new FakeNavigator(true);
        var prefs = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        prefs.Load();
        var settingsOpens = 0;
        var acceptingVm = new PerekPreferencesViewModel(
            prefs,
            new FakePush { NextResult = PushEnableResult.PermissionDenied },
            navigator,
            new FakeDailyReminders(),
            () => settingsOpens++);

        await acceptingVm.SetSystemNotificationsAsync(true);

        navigator.ChoiceCalls.Should().Be(1);
        settingsOpens.Should().Be(1);
    }
}
