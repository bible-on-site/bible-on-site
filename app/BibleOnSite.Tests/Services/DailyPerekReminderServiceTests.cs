using System.Text.Json;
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
        private bool _failSchedule;
        private bool _failCancel;
        public void SetScheduleFailure(bool fail) => _failSchedule = fail;
        public void SetCancelFailure(bool fail) => _failCancel = fail;
        public int PermissionRequests { get; private set; }
        public List<IReadOnlyList<PlannedDailyPerekReminder>> ScheduledWindows { get; } = [];
        public List<PlannedDailyPerekReminder> PendingReminders { get; private set; } = [];
        public Func<Task> BeforeScheduleReturns { get; set; } = static () => Task.CompletedTask;
        public int CancelCalls { get; private set; }
        public int PendingCancelCalls { get; private set; }

        public bool IsSupported => Supported;
        public Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            return Task.FromResult(Permission);
        }
        public Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            PermissionRequests++;
            return Task.FromResult(RequestResult);
        }
        public Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (_failSchedule)
            {
                throw new IOException("scheduler unavailable");
            }
            ScheduledWindows.Add(reminders);
            PendingReminders = reminders.ToList();
            return BeforeScheduleReturns();
        }
        public Task CancelAsync(CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            CancelCalls++;
            if (_failCancel)
            {
                return Task.FromException(new IOException("cancel unavailable"));
            }
            PendingReminders = [];
            return Task.CompletedTask;
        }
        public Task CancelPendingAsync(CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            PendingCancelCalls++;
            if (_failCancel)
            {
                return Task.FromException(new IOException("pending cancel unavailable"));
            }
            PendingReminders = [];
            return Task.CompletedTask;
        }
        public int ConsumeLaunchReminderCalls { get; private set; }
        public string? PendingLaunchUrl { get; set; }
        public void ConsumeLaunchReminder()
        {
            ConsumeLaunchReminderCalls++;
            if (PendingLaunchUrl is not null)
            {
                RaiseTapped(PendingLaunchUrl);
            }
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
        public void RaiseSystemTimeChanged() => _systemTimeChanged?.Invoke(this, EventArgs.Empty);
    }

    private sealed class FakeRetirement : ILegacyDailyPerekPushRetirement
    {
        public bool Result { get; set; } = true;
        public Task<bool>? PendingResult { get; set; } = null;
        public int Calls { get; private set; }
        public Task<bool> RetireAsync(CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            Calls++;
            return PendingResult ?? Task.FromResult(Result);
        }
    }

    private sealed class FaultingStateStore : IPushStateStore
    {
        private readonly Dictionary<string, string> _values = [];
        public bool FailGet { get; set; }
        public bool FailSet { get; set; }
        public string? FailSetKey { get; set; }
        public void Seed(string key, string value) => _values[key] = value;
        public Task<string?> GetAsync(string key, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (FailGet)
            {
                return Task.FromException<string?>(new IOException("state read failed"));
            }
            return Task.FromResult(_values.TryGetValue(key, out var value) ? value : null);
        }
        public Task SetAsync(string key, string value, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            if (FailSet || key == FailSetKey)
            {
                return Task.FromException(new IOException("state write failed"));
            }
            _values[key] = value;
            return Task.CompletedTask;
        }
        public Task RemoveAsync(string key, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            _values.Remove(key);
            return Task.CompletedTask;
        }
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

    private static async Task<Fixture> CreateFixtureAsync(
        DateTimeOffset? now = null,
        string? pendingLaunchUrl = null,
        TimeZoneInfo? deviceTimeZone = null,
        bool omitFirstPerekRow = false)
    {
        var storage = new TestStorage();
        var db = await storage.CreateDatabaseAsync(DbName, PerekDataServiceTests.Schema);
        await db.ExecuteAsync("INSERT INTO tanah_sefer VALUES (1,'בראשית','Genesis',1,929)");
        var firstPerekRow = omitFirstPerekRow ? 2 : 1;
        await db.ExecuteAsync($"WITH RECURSIVE chapters(id) AS (SELECT {firstPerekRow} UNION ALL SELECT id+1 FROM chapters WHERE id<929) " +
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
        var scheduler = new FakeScheduler { PendingLaunchUrl = pendingLaunchUrl };
        var retirement = new FakeRetirement();
        var service = new DailyPerekReminderService(
            scheduler, prefs, state, retirement, schedule, perakim,
            () => now ?? DateTimeOffset.Now, deviceTimeZone ?? TimeZoneInfo.Utc);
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

    private static TimeZoneInfo CreateSpringClockChangeZone()
    {
        var springForward = TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 2, 0, 0), 12, 23);
        var fallBack = TimeZoneInfo.TransitionTime.CreateFixedDateRule(new DateTime(1, 1, 1, 2, 0, 0), 12, 24);
        var adjustment = TimeZoneInfo.AdjustmentRule.CreateAdjustmentRule(
            new DateTime(2014, 1, 1), new DateTime(2014, 12, 31),
            TimeSpan.FromHours(5), springForward, fallBack);
        return TimeZoneInfo.CreateCustomTimeZone(
            "spring clock-change test", TimeSpan.FromHours(-8),
            "spring clock-change test", "spring clock-change test", "spring clock-change daylight",
            [adjustment]);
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

    [Fact]
    public async Task PlannerBehindJerusalem_UsesTheLearningDayAtDeliveryTime()
    {
        await using var fixture = await CreateFixtureAsync();
        await fixture.Perakim.LoadAsync();
        var pacificWinter = TimeZoneInfo.CreateCustomTimeZone(
            "Pacific winter test", TimeSpan.FromHours(-8), "Pacific winter test", "Pacific winter test");
        var now = new DateTimeOffset(2014, 12, 22, 9, 30, 0, TimeSpan.FromHours(-8));

        var reminders = DailyPerekReminderPlanner.Build(
            fixture.Schedule, fixture.Perakim, now, pacificWinter);

        reminders[0].NotifyAt.Should().Be(new DateTimeOffset(2014, 12, 22, 10, 0, 0, TimeSpan.FromHours(-8)),
            "the upcoming local morning is in range even though Jerusalem has already passed nightfall");
        reminders[0].PerekId.Should().Be(3,
            "at 10:00 Pacific it is after Jerusalem nightfall, so the reader is already on the next assignment");
        reminders[0].Url.Should().Be("/929/3");
        var jerusalem = TimeZoneInfo.FindSystemTimeZoneById(HebrewDateHelper.GetIsraelTimeZoneId());
        var expiryJerusalemLocal = new DateTime(2014, 12, 23).Add(
            HebrewDateHelper.GetTzeitTimeOfDay(new DateTime(2014, 12, 23)));
        reminders[0].ExpiresAt.Should().Be(new DateTimeOffset(
            expiryJerusalemLocal, jerusalem.GetUtcOffset(expiryJerusalemLocal)),
            "a reminder expires at the end of the learning day whose perek it carries");
    }

    [Fact]
    public async Task PlannerSpringClockChange_KeepsTheEarliestSlotForADuplicatedLearningDay()
    {
        await using var fixture = await CreateFixtureAsync();
        await fixture.Perakim.LoadAsync();
        var deviceZone = CreateSpringClockChangeZone();
        var now = new DateTimeOffset(2014, 12, 22, 9, 30, 0, TimeSpan.FromHours(-8));

        var reminders = DailyPerekReminderPlanner.Build(
            fixture.Schedule, fixture.Perakim, now, deviceZone);

        deviceZone.GetUtcOffset(new DateTime(2014, 12, 23, 10, 0, 0)).Should().Be(TimeSpan.FromHours(-3));
        var duplicated = reminders.Where(r => r.PerekId == 3).Should().ContainSingle(
            "the first morning is after Jerusalem nightfall and the post-transition morning is before it, but both name the same learning day").Subject;
        duplicated.NotifyAt.Should().Be(new DateTimeOffset(2014, 12, 22, 10, 0, 0, TimeSpan.FromHours(-8)),
            "the earlier occurrence is the one that must be kept");
        reminders.Select(r => r.NotificationId).Should().OnlyHaveUniqueItems();
    }

    [Fact]
    public async Task RestartAfterTappingTheFirstDuplicateSlot_DoesNotPostTheSecondSlot()
    {
        var deviceZone = CreateSpringClockChangeZone();
        var beforeFirst = new DateTimeOffset(2014, 12, 22, 9, 30, 0, TimeSpan.FromHours(-8));
        await using var fixture = await CreateFixtureAsync(beforeFirst, deviceTimeZone: deviceZone);
        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Enabled);
        fixture.Scheduler.ScheduledWindows[0].Single(r => r.PerekId == 3).NotifyAt
            .Should().Be(new DateTimeOffset(2014, 12, 22, 10, 0, 0, TimeSpan.FromHours(-8)));

        fixture.Scheduler.PendingLaunchUrl = "/929/3";
        var afterFirst = new DateTimeOffset(2014, 12, 22, 10, 30, 0, TimeSpan.FromHours(-8));
        using var restarted = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => afterFirst, deviceZone);
        try
        {
            await restarted.ApplyEnabledPreferenceAsync(CancellationToken.None);

            fixture.Scheduler.ScheduledWindows.Should().HaveCount(2);
            fixture.Scheduler.ScheduledWindows[1].Should().NotContain(r => r.PerekId == 3,
                "the first occurrence already reached the reader before this cold-start rebuild");
        }
        finally
        {
            AppLinkHelper.PendingTarget = null;
        }
    }

    [Fact]
    public async Task OptInBetweenDuplicateSlots_KeepsTheSecondSlotAsTheInitialReminder()
    {
        var deviceZone = CreateSpringClockChangeZone();
        var afterFirst = new DateTimeOffset(2014, 12, 22, 10, 30, 0, TimeSpan.FromHours(-8));
        await using var fixture = await CreateFixtureAsync(afterFirst, deviceTimeZone: deviceZone);

        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Enabled);

        var reminder = fixture.Scheduler.ScheduledWindows[0].Single(r => r.PerekId == 3);
        reminder.NotifyAt.Should().Be(new DateTimeOffset(2014, 12, 23, 10, 0, 0, TimeSpan.FromHours(-3)),
            "a reader who had no first occurrence still receives the learning-day reminder once");
    }

    [Fact]
    public async Task OptOutBeforeTheFirstDuplicateSlot_ReenableBetweenSlotsKeepsTheSecondSlot()
    {
        var deviceZone = CreateSpringClockChangeZone();
        var beforeFirst = new DateTimeOffset(2014, 12, 22, 9, 30, 0, TimeSpan.FromHours(-8));
        await using var fixture = await CreateFixtureAsync(beforeFirst, deviceTimeZone: deviceZone);
        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Enabled);
        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);

        var afterFirst = new DateTimeOffset(2014, 12, 22, 10, 30, 0, TimeSpan.FromHours(-8));
        using var reenabled = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => afterFirst, deviceZone);
        (await reenabled.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Enabled);

        var reminder = fixture.Scheduler.ScheduledWindows[^1].Single(r => r.PerekId == 3);
        reminder.NotifyAt.Should().Be(new DateTimeOffset(2014, 12, 23, 10, 0, 0, TimeSpan.FromHours(-3)),
            "the canceled first occurrence never reached the reader, so it must not suppress the initial reminder");
    }

    [Fact]
    public async Task CorruptOccurrenceHistory_IsIgnoredAndSchedulingContinues()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        await fixture.State.SetAsync(DailyPerekReminderService.ScheduledOccurrencesKey, "not-json", CancellationToken.None);

        (await fixture.Service.SetEnabledAsync(true, CancellationToken.None)).Should().Be(PushEnableResult.Enabled);

        fixture.Scheduler.ScheduledWindows.Should().ContainSingle();
        (await fixture.State.GetAsync(DailyPerekReminderService.ScheduledOccurrencesKey, CancellationToken.None))
            .Should().NotBe("not-json", "a successful rebuild replaces the corrupt history");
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
    public async Task OfflineUpgradeMigration_DoesNotBlockOptOutOrScheduleAfterIt()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        fixture.Prefs.DailyPerekReminderEnabled = true; // restored pre-split key
        var retirementGate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Retirement.PendingResult = retirementGate.Task;

        var applyTask = fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        fixture.Retirement.Calls.Should().Be(1);
        var optOutTask = fixture.Service.SetEnabledAsync(false, CancellationToken.None);
        try
        {
            (await Task.WhenAny(optOutTask, Task.Delay(1000))).Should().BeSameAs(optOutTask,
                "the local opt-out must not wait for Firebase's offline topic operation");
            (await optOutTask).Should().Be(PushEnableResult.Disabled);
            fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
            fixture.Scheduler.CancelCalls.Should().Be(1);
        }
        finally
        {
            retirementGate.TrySetResult(true);
        }

        await applyTask;
        fixture.Scheduler.ScheduledWindows.Should().BeEmpty(
            "migration re-reads the preference after retirement instead of reviving the pre-opt-out state");
    }

    [Fact]
    public async Task OptOutDuringPendingEnableMigration_KeepsTheNewerPreference()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Prefs.DailyPerekReminderEnabled = false; // leave the pre-split key present
        var retirementGate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Retirement.PendingResult = retirementGate.Task;

        var enableTask = fixture.Service.SetEnabledAsync(true, CancellationToken.None);
        fixture.Retirement.Calls.Should().Be(1);
        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);
        retirementGate.SetResult(true);

        (await enableTask).Should().Be(PushEnableResult.Disabled,
            "the newer opt-out supersedes the older enable before the local window is persisted");
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.CancelCalls.Should().Be(1);
        fixture.Scheduler.PendingReminders.Should().BeEmpty(
            "the losing enable may schedule before it observes the opt-out, but the winning opt-out must cancel that window");
    }

    [Fact]
    public async Task OptOutCancelsPendingRemindersAndRetriesFailedCancellation()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        await fixture.Service.SetEnabledAsync(true, CancellationToken.None);
        fixture.Scheduler.SetCancelFailure(true);

        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);

        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.CancelCalls.Should().Be(1);
        fixture.Scheduler.SetCancelFailure(false);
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
        fixture.Scheduler.SetScheduleFailure(true);

        var result = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Failed);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
    }

    [Fact]
    public async Task Enable_WhenOccurrenceHistoryWriteFails_CancelsTheInstalledWindow()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        var faulting = new FaultingStateStore { FailSetKey = DailyPerekReminderService.ScheduledOccurrencesKey };
        using var service = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, faulting, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero), TimeZoneInfo.Utc);

        var result = await service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Failed);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.ScheduledWindows.Should().ContainSingle("the platform write precedes occurrence persistence");
        fixture.Scheduler.CancelCalls.Should().Be(0, "rollback must preserve delivered reminders");
        fixture.Scheduler.PendingCancelCalls.Should().Be(1);
        fixture.Scheduler.PendingReminders.Should().BeEmpty("a failed opt-in must not leave reminders installed");
    }

    [Fact]
    public async Task Enable_WhenEveryStateWriteFails_StillAttemptsPendingRollback()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        var faulting = new FaultingStateStore { FailSet = true };
        faulting.Seed(DailyPerekReminderService.LegacyMigrationCompleteKey, "1");
        using var service = new DailyPerekReminderService(
            fixture.Scheduler, fixture.Prefs, faulting, fixture.Retirement,
            fixture.Schedule, fixture.Perakim, () => new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero), TimeZoneInfo.Utc);

        var result = await service.SetEnabledAsync(true, CancellationToken.None);

        result.Should().Be(PushEnableResult.Failed);
        fixture.Scheduler.CancelCalls.Should().Be(0, "rollback must preserve delivered reminders");
        fixture.Scheduler.PendingCancelCalls.Should().Be(1, "a missing retry marker must not skip the immediate rollback");
        fixture.Scheduler.PendingReminders.Should().BeEmpty();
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
    public async Task PlannerFallsBackToNumericPerekNameWhenCatalogRowIsMissing()
    {
        await using var fixture = await CreateFixtureAsync(
            new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero), omitFirstPerekRow: true);
        await fixture.Perakim.LoadAsync();

        var reminders = DailyPerekReminderPlanner.Build(
            fixture.Schedule, fixture.Perakim,
            new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero), TimeZoneInfo.Utc);

        reminders[0].PerekId.Should().Be(1);
        reminders[0].Body.Should().Contain("פרק 1");
    }

    [Fact]
    public async Task ConstructorRejectsNullDependencies()
    {
        await using var fixture = await CreateFixtureAsync();
        Func<DateTimeOffset> now = () => DateTimeOffset.Now;
        Func<TimeZoneInfo> zone = () => TimeZoneInfo.Utc;

        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(null!, fixture.Prefs, fixture.State, fixture.Retirement, fixture.Schedule, fixture.Perakim, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, null!, fixture.State, fixture.Retirement, fixture.Schedule, fixture.Perakim, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, null!, fixture.Retirement, fixture.Schedule, fixture.Perakim, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, fixture.State, null!, fixture.Schedule, fixture.Perakim, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement, null!, fixture.Perakim, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement, fixture.Schedule, null!, now, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement, fixture.Schedule, fixture.Perakim, null!, zone));
        Assert.Throws<ArgumentNullException>(() => new DailyPerekReminderService(fixture.Scheduler, fixture.Prefs, fixture.State, fixture.Retirement, fixture.Schedule, fixture.Perakim, now, (Func<TimeZoneInfo>)null!));
    }

    [Fact]
    public async Task OptOutRecordedDuringScheduling_WinsAndRollsBackTheLosingWindow()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        Task<PushEnableResult>? optOutTask = null;
        fixture.Scheduler.BeforeScheduleReturns = () =>
        {
            optOutTask = fixture.Service.SetEnabledAsync(false, CancellationToken.None);
            return Task.CompletedTask;
        };

        var enableResult = await fixture.Service.SetEnabledAsync(true, CancellationToken.None);
        var optOutResult = await optOutTask!;

        enableResult.Should().Be(PushEnableResult.Disabled);
        optOutResult.Should().Be(PushEnableResult.Disabled);
        fixture.Prefs.DailyPerekReminderEnabled.Should().BeFalse();
        fixture.Scheduler.PendingReminders.Should().BeEmpty();
    }

    [Fact]
    public async Task ApplyWhenSchedulingFails_IsContainedAndKeepsOptInForRetry()
    {
        await using var fixture = await CreateFixtureAsync(new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero));
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Scheduler.SetScheduleFailure(true);

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Prefs.DailyPerekReminderEnabled.Should().BeTrue();
        fixture.Scheduler.PendingCancelCalls.Should().Be(1);
    }

    [Fact]
    public async Task BackgroundMigrationFailure_IsContainedAfterOptOut()
    {
        await using var fixture = await CreateFixtureAsync();
        fixture.Prefs.DailyPerekReminderEnabled = true;
        fixture.Prefs.DailyPerekReminderEnabled = false;
        fixture.Retirement.PendingResult = Task.FromException<bool>(new IOException("Firebase offline"));

        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);

        fixture.Retirement.Calls.Should().Be(1);
    }

    [Fact]
    public async Task PendingRollbackCancellationFailure_IsRetainedForTheNextLaunch()
    {
        await using var fixture = await CreateFixtureAsync();
        await fixture.State.SetAsync("reminder.rollback_cancel_pending", "1", CancellationToken.None);
        fixture.Scheduler.SetCancelFailure(true);

        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);

        fixture.Scheduler.PendingCancelCalls.Should().Be(1);
        (await fixture.State.GetAsync("reminder.rollback_cancel_pending", CancellationToken.None)).Should().Be("1");
    }

    [Fact]
    public async Task ExplicitOptOut_RetainsOnlyTheElapsedLearningDayOccurrence()
    {
        var now = new DateTimeOffset(2014, 12, 21, 12, 0, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        await fixture.State.SetAsync(DailyPerekReminderService.ScheduledOccurrencesKey,
            """[{"perekId":1,"notifyAt":"2014-12-21T10:00:00+00:00","expiresAt":"2014-12-21T18:00:00+00:00"},{"perekId":2,"notifyAt":"2014-12-22T10:00:00+00:00","expiresAt":"2014-12-22T18:00:00+00:00"},{"perekId":3,"notifyAt":"2014-12-20T10:00:00+00:00","expiresAt":"2014-12-20T18:00:00+00:00"}]""",
            CancellationToken.None);

        (await fixture.Service.SetEnabledAsync(false, CancellationToken.None)).Should().Be(PushEnableResult.Disabled);

        var json = await fixture.State.GetAsync(DailyPerekReminderService.ScheduledOccurrencesKey, CancellationToken.None);
        var occurrences = JsonSerializer.Deserialize(json!, DailyPerekReminderJsonContext.Default.DailyPerekReminderOccurrences);
        occurrences.Should().Equal(new[]
        {
            new DailyPerekReminderOccurrence(
                1,
                new DateTimeOffset(2014, 12, 21, 10, 0, 0, TimeSpan.Zero),
                new DateTimeOffset(2014, 12, 21, 18, 0, 0, TimeSpan.Zero)),
        });
    }

    [Fact]
    public async Task SystemTimeChangedEvent_StartsTheRefreshBoundary()
    {
        var now = new DateTimeOffset(2014, 12, 21, 9, 30, 0, TimeSpan.Zero);
        await using var fixture = await CreateFixtureAsync(now);
        fixture.Prefs.DailyPerekReminderEnabled = true;
        await fixture.Service.ApplyEnabledPreferenceAsync(CancellationToken.None);
        var secondScheduleStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Scheduler.BeforeScheduleReturns = () =>
        {
            secondScheduleStarted.TrySetResult();
            return Task.CompletedTask;
        };

        fixture.Scheduler.RaiseSystemTimeChanged();

        await secondScheduleStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task NullScheduler_EventAccessorsAndPendingCancelAreSafe()
    {
        var scheduler = new NullLocalDailyPerekScheduler();
        var taps = 0;
        EventHandler<string> onTap = (_, _) => taps++;
        EventHandler onTime = (_, _) => { };
        scheduler.ReminderTapped += onTap;
        scheduler.SystemTimeChanged += onTime;

        await scheduler.CancelPendingAsync(CancellationToken.None);
        scheduler.RaiseTapped("/929/1");
        scheduler.ReminderTapped -= onTap;
        scheduler.SystemTimeChanged -= onTime;
        scheduler.RaiseTapped("/929/1");

        taps.Should().Be(1);
    }

    [Fact]
    public async Task ColdLaunchReminder_IsConsumedAfterHandlerSubscription()
    {
        await using var fixture = await CreateFixtureAsync(pendingLaunchUrl: "/929/123");
        try
        {
            fixture.Scheduler.ConsumeLaunchReminderCalls.Should().Be(1);
            AppLinkHelper.PendingTarget.Should().Be(new AppLinkHelper.AppLinkTarget(123, null));
        }
        finally
        {
            AppLinkHelper.PendingTarget = null;
        }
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
