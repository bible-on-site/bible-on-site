import {
	DAILY_REMINDER_HOUR,
	DAILY_REMINDER_TIME_ZONE,
	dailyReminderContext,
} from "@/lib/web-push/schedule";

describe("dailyReminderContext", () => {
	it("uses Asia/Jerusalem and the configured 07:00 hour", () => {
		expect(DAILY_REMINDER_TIME_ZONE).toBe("Asia/Jerusalem");
		expect(DAILY_REMINDER_HOUR).toBe(7);
	});

	it.each([
		["winter before", "2026-11-01T04:59:00Z", "2026-11-01", "06:59", false],
		["winter due", "2026-11-01T05:00:00Z", "2026-11-01", "07:00", true],
		["summer before", "2026-07-01T03:59:00Z", "2026-07-01", "06:59", false],
		["summer due", "2026-07-01T04:00:00Z", "2026-07-01", "07:00", true],
	])("keeps 07:00 Jerusalem across DST (%s)", (_label, iso, dateKey, time, due) => {
		expect(dailyReminderContext(new Date(iso))).toEqual({
			dateKey,
			due,
			jerusalemTime: time,
		});
	});

	it.each([
		["late morning still due", "2026-11-01T08:59:00Z", true],
		["noon is outside the window", "2026-11-01T10:00:00Z", false],
		["evening is outside the window", "2026-11-01T17:30:00Z", false],
	])("restricts sends to the morning window (%s)", (_label, iso, due) => {
		// Winter offsets keep the examples simple: UTC+2 in November.
		expect(dailyReminderContext(new Date(iso)).due).toBe(due);
	});
});
