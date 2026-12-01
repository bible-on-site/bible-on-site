import {
	DAILY_REMINDER_HOUR,
	DAILY_REMINDER_TIME_ZONE,
	dailyReminderContext,
} from "@/lib/web-push/schedule";

describe("dailyReminderContext", () => {
	it("uses Asia/Jerusalem and the configured 10:00 hour", () => {
		expect(DAILY_REMINDER_TIME_ZONE).toBe("Asia/Jerusalem");
		expect(DAILY_REMINDER_HOUR).toBe(10);
	});

	it.each([
		["winter before", "2026-11-01T07:59:00Z", "2026-11-01", "09:59", false],
		["winter due", "2026-11-01T08:00:00Z", "2026-11-01", "10:00", true],
		["summer before", "2026-07-01T06:59:00Z", "2026-07-01", "09:59", false],
		["summer due", "2026-07-01T07:00:00Z", "2026-07-01", "10:00", true],
	])(
		"keeps 10:00 Jerusalem across DST (%s)",
		(_label, iso, dateKey, time, due) => {
			expect(dailyReminderContext(new Date(iso))).toEqual({
				dateKey,
				due,
				jerusalemTime: time,
			});
		},
	);

	it.each([
		["late morning still due", "2026-11-01T09:59:59Z", true],
		["noon is outside the window", "2026-11-01T10:00:00Z", false],
		["evening is outside the window", "2026-11-01T17:30:00Z", false],
		["Friday morning is outside the window", "2026-11-06T08:00:00Z", false],
		["Shabbat morning is outside the window", "2026-11-07T08:00:00Z", false],
		["Thursday morning is inside the window", "2026-11-05T08:00:00Z", true],
	])("restricts sends to the morning window (%s)", (_label, iso, due) => {
		// Winter offsets keep the examples simple: UTC+2 in November.
		expect(dailyReminderContext(new Date(iso)).due).toBe(due);
	});
});
