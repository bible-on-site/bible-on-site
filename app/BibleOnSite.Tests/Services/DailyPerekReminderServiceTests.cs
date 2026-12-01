using BibleOnSite.Helpers;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using FluentAssertions;
using Xunit;

namespace BibleOnSite.Tests.Services;

public class DailyPerekReminderServiceTests
{
    private const string DbName = "sefaria-dump-5784-sivan-4.tanah_view.sqlite";

    private sealed class FakeScheduler : ILocalDailyPerekScheduler
    {
        public bool Supported { get; set; } = true;
        public PushPermissionState Permission { get; set; } = PushPermissionState.Granted;
        public PushPermissionState RequestResult { get; set; } = PushPermissionState.Granted;
        public bool FailSchedule { get; set; }
        public bool FailCancel { get; set; }
        public int PermissionRequests { get; private set; }
        public List<IReadOnlyList<PlannedDailyPerekReminder>> ScheduledWindows { get; } = [];
        public int CancelCalls { get; private set; }

        public bool IsSupported => Supported;
        public Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct) => Task.FromResult(Permission);
        public Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct)
        {
            PermissionRequests++;
            return Task.FromResult(RequestResult);
        }
        public Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct)
        {
            if (FailSchedule)
            {
                throw new IOException("scheduler unavailable");
            }
            ScheduledWindows.Add(reminders);
            return Task.CompletedTask;
        }
        public Task CancelAsync(CancellationToken ct)
        {
            CancelCalls++;
            return FailCancel ? Task.FromException(new IOException("cancel unavailable")) : Task.CompletedTask;
        }

        private EventHandler<string>? _reminderTapped;
        public event EventHandler<string>? ReminderTapped
        {
            add => _reminderTapped += value;
            remove => _reminderTapped -= value;
        }
        public void RaiseTapped(string url) => _reminderTapped?.Invoke(this, url);

#pragma warning disable S1144 // Interface-required event unused by the fake.
        private EventHandler? _systemTimeChanged;
#pragma warning restore S1144
        public event EventHandler? SystemTimeChanged
        {
            add => _systemTimeChanged += value;
            remove => _systemTimeChanged -= value;
        }
    }

    private sealed class FakeRetirement : ILegacyDailyPerekPushRetirement
    {
        public bool Result { get; set; } = true;
        public int Calls { get; private set; }
        public Task<bool> RetireAsync(CancellationToken ct)
        {
            Calls++;
            return Task.FromResult(Result);
        }
    }

    private sealed class FaultingStateStore : IPushStateStore
    {
        public bool FailGet { get; set; }
        public Task<string?> GetAsync(string key, CancellationToken ct) =>
            FailGet ? Task.FromException<string?>(new IOException("state read failed")) : Task.FromResult<string?>(null);
        public Task SetAsync(string key, string value, CancellationToken ct) => Task.CompletedTask;
        public Task RemoveAsync(string key, CancellationToken ct) => Task.CompletedTask;
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public required TestStorage Storage { get; init; }
        public required PerekScheduleService Schedule { get; init; }
        public required PerekDataService Perakim { get; init; }
        public required PreferencesService Prefs { get; init; }
        public required InMemoryPushStateStore State { get; init; }
        public required FakeScheduler Scheduler { get; init; }
        public required FakeRetirement Retirement { get; init; }
        public required DailyPerekReminderService Service { get; init; }

        public async ValueTask DisposeAsync()
        {
            Service.Dispose();
            await Storage.DisposeAsync();
        }
    }

    private static async Task<Fixture> CreateFixtureAsync(DateTimeOffset? now = null)
    {
        var storage = new TestStorage();
        var db = await storage.CreateDatabaseAsync(DbName, PerekDataServiceTests.Schema);
        await db.ExecuteAsync("INSERT INTO tanah_sefer VALUES (1,'בראשית','Genesis',1,929)");
        await db.ExecuteAsync("WITH RECURSIVE chapters(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM chapters WHERE id<929) " +
            "INSERT INTO tanah_perek SELECT id,id,'פרק' FROM chapters");
        foreach (var row in new[]
        {
            "INSERT INTO tanah_perek_date VALUES (1,1,'57750329','57750329','17:16')",
            "INSERT INTO tanah_perek_date VALUES (2,1,'57750330','57750330','17:17')",
            "INSERT INTO tanah_perek_date VALUES (3,1,'57750401','57750401','17:17')",
            "INSERT INTO tanah_perek_date VALUES (4,1,'57750402','57750402','17:18')",
            "INSERT INTO tanah_perek_date VALUES (5,1,'57750403','57750403','17:19')"
        })
        {
            await db.ExecuteAsync(row);
        }
        var localDb = new LocalDatabaseService(storage.FileSystem.Object);
        var schedule = new PerekScheduleService(localDb);
        var perakim = new PerekDataService(localDb, schedule);
        var prefs = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        prefs.Load();
        var state = new InMemoryPushStateStore();
        var scheduler = new FakeScheduler();
        var retirement = new FakeRetirement();
        var service = new DailyPerekReminderService(
            scheduler, prefs, state, retirement, schedule, perakim,
            () => now ?? DateTimeOffset.Now, TimeZoneInfo.Utc);
        return new Fixture
        {
            Storage = storage,
            Schedule = schedule,
            Perakim = perakim,
            Prefs = prefs,
            State = state,
            Scheduler = scheduler,
            Retirement = retirement,
            Service = service,
        };
    }

    [Fact]
    public async Task PlannerBuildsRollingStudyDaysAndSkipsReviewDays()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        await fixture.Perakim.LoadAsync();

        var reminders = DailyPerekReminderPlanner.Build(
            fixture.Schedule, fixture.Perakim,
            new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero), TimeZoneInfo.Utc);

        reminders.Should().HaveCount(5);
        reminders.Select(r => r.PerekId).Should().Equal(1, 2, 3, 4, 5);
        reminders.Select(r => r.NotifyAt).Should().OnlyContain(t => t.Hour == 10 && t.Offset == TimeSpan.Zero);
        reminders.Select(r => r.NotifyAt.Date).Should().NotContain(new DateTime(2014, 12, 26), "Friday is review");
        reminders.Select(r => r.NotifyAt.Date).Should().NotContain(new DateTime(2014, 12, 27), "Shabbat is review");
        reminders[0].Url.Should().Be("/929/1");
        reminders[0].NotificationId.Should().Be(DailyPerekReminderPlanner.NotificationIdBase + 1);
        reminders[0].Body.Should().Contain("בראשית א");
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void FourSwitchCombinations_AreIndependentStoredPreferences(bool daily, bool system)
    {
        var prefs = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        prefs.Load();

        prefs.DailyPerekReminderEnabled = daily;
        prefs.SystemNotificationsEnabled = system;

        prefs.DailyPerekReminderEnabled.Should().Be(daily);
        prefs.SystemNotificationsEnabled.Should().Be(system);
    }

    [Fact]
    public async Task FreshOptInSchedulesLocallyWithoutLegacyRetirement()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));

        var result = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Enabled);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeTrue();
        fixture.Retirement.Calls.Should().Be(0);
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
        fixture.Scheduler.ScheduledWindows[0].Select(r => r.PerekId).Should().Equal(1, 2, 3, 4, 5);
    }

    [Fact]
    public async Task LegacyMigrationSuccess_RetiresBeforeSchedulingReplacement()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        fixture.Prefs.DailyPerekReminderEnabled = true; // restored pre-split key

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Retirement.Calls.Should().Be(1);
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
        (await fixture.State.GetAsync(DailyPerekReminderService.LegacyMigrationCompleteKey, CancellationToken.None)).Should().Be("1");
    }

    [Fact]
    public async Task LegacyMigrationFailure_DoesNotScheduleLocalReplacement()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Retirement.Result = false;

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Retirement.Calls.Should().Be(1);
        fixture.Scheduler.ScheduledWindows.Should().BeEmpty("local scheduling is blocked while duplicate delivery remains possible");
        (await fixture.State.GetAsync(DailyPerekReminderService.LegacyMigrationCompleteKey, CancellationToken.None)).Should().BeNull();

        fixture.Retirement.Result = true;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Retirement.Calls.Should().Be(2);
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
    }

    [Fact]
    public async Task PermissionDenial_DoesNotScheduleOrPersistOptIn()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Scheduler.Permission = PushPermissionState.NotDetermined;
        fixture.Scheduler.RequestResult = PushPermissionState.Denied;

        var result = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.PermissionDenied);
        fixture.Scheduler.PermissionRequests.Should().Be(1);
        fixture.Scheduler.ScheduledWindows.Should().BeEmpty();
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
    }

    [Fact]
    public async Task OptOutCancelsPendingRemindersAndRetriesFailedCancellation()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        await fixture.Service.SetEnabledAsync(true, CancellationToken.None);
        fixture.Scheduler.FailCancel = true;

        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);

        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.CancelCalls.Should().Be(1);
        fixture.Scheduler.FailCancel = false;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Scheduler.CancelCalls.Should().Be(2);
    }

    [Fact]
    public async Task ApplyRunsOncePerInstanceButNewRestartReconcilesRollingWindow()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();

        using var restarted = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => now, TimeZoneInfo.Utc);
        await restarted.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().HaveCount(2);
    }

    [Fact]
    public async Task UnsupportedPlatform_ReportsUnsupportedAndApplyIsANoOp()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Scheduler.Supported = false;

        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Unsupported);
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().BeEmpty();
        fixture.Retirement.Calls.Should().Be(0);
    }

    [Fact]
    public async Task UnsupportedPermission_ReportsUnsupported()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Scheduler.Permission = PushPermissionState.Unsupported;

        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Unsupported);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
    }

    [Fact]
    public async Task Enable_WhenLegacyMigrationIsPending_ReturnsFailedWithoutSchedulingOrOptIn()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Prefs.DailyPerekReminderEnabled = false; // leave the pre-split key present without opting in first
        fixture.Retirement.Result = false;

        var result = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Failed);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.ScheduledWindows.Should().BeEmpty();
    }

    [Fact]
    public async Task Enable_WhenSchedulingFails_ReturnsFailedWithoutPersistingOptIn()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Scheduler.FailSchedule = true;

        var result = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Failed);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
    }

    [Fact]
    public async Task MigrationStateReadFailure_IsContainedAndDoesNotSchedule()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Prefs.DailyPerekReminderEnabled = true;
        var faulting = new FaultingStateStore { FailGet = true };
        using var service = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, faulting, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => DateTimeOffset.Now, TimeZoneInfo.Utc);

        await service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().BeEmpty();
        fixture.Retirement.Calls.Should().Be(0);
    }

    [Fact]
    public async Task PermissionChangeToGranted_ReconcilesWithoutRestartingProcess()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Scheduler.Permission = PushPermissionState.Denied;

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Scheduler.ScheduledWindows.Should().BeEmpty();
        fixture.Scheduler.Permission = PushPermissionState.Granted;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
    }

    [Fact]
    public async Task PermissionRegainedAfterSettledScheduling_RefreshesPendingReminders()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();

        fixture.Scheduler.Permission = PushPermissionState.Denied;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Scheduler.Permission = PushPermissionState.Granted;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().HaveCount(2);
    }

    [Fact]
    public async Task RoutineReapplyAfterSettledScheduling_DoesNotRewriteTheWindow()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
    }

    [Fact]
    public async Task SystemTimeChange_RefreshesTheSettledRollingWindow()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();

        await fixture.Service.HandleSystemTimeChangedAsync();

        fixture.Scheduler.ScheduledWindows.Should().HaveCount(2);
    }

    [Fact]
    public async Task NullScheduler_ExposesTheUnsupportedBoundary()
    {
        var scheduler = NullLocalDailyPerekScheduler.Instance;
        scheduler.IsSupported.Should().BeFalse();
        (await scheduler.GetPermissionStateAsync(CancellationToken.None)).Should().Be(PushPermissionState.Unsupported);
        (await scheduler.RequestPermissionAsync(CancellationToken.None)).Should().Be(PushPermissionState.Unsupported);
        await scheduler.ScheduleAsync([], CancellationToken.None);
        await scheduler.CancelAsync(CancellationToken.None);
        scheduler.RaiseTapped("/929/1"); // no subscriber: the no-op event path is safe
    }

    [Fact]
    public async Task MalformedReminderTap_IsIgnored()
    {
        await using var fixture = await CreateFixtureAsync();
        AppLinkHelper.PendingTarget = null;
        fixture.Scheduler.RaiseTapped("https://example.com/not-a-perek");
        AppLinkHelper.PendingTarget.Should().BeNull();
    }

    [Fact]
    public async Task ReminderTapRoutesToPlannedPerek()
    {
        await using var fixture = await CreateFixtureAsync();
        AppLinkHelper.PendingTarget = null;
        try
        {
            fixture.Scheduler.RaiseTapped("/929/123");

            AppLinkHelper.PendingTarget.Should().Be(new AppLinkHelper.AppLinkTarget(123, null));
        }
        finally
        {
            AppLinkHelper.PendingTarget = null;
        }
    }
}
