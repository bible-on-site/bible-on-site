import { Temporal } from "temporal-polyfill/full";

export const DAILY_REMINDER_TIME_ZONE = "Asia/Jerusalem";
export const DAILY_REMINDER_HOUR = 7;

/// The reminder is a morning nudge. Sends must stop before the evening:
/// after tzeit the Hebrew date has already advanced to the next study day,
/// so an evening send would deliver tomorrow's perek early and burn its
/// idempotency claim, suppressing the actual morning reminder (#3924).
export const DAILY_REMINDER_LAST_HOUR = 11;

export interface DailyReminderContext {
	/** Jerusalem civil date (`YYYY-MM-DD`) whose study day the reminder belongs to. */
	dateKey: string;
	/** Whether the trigger is inside the Jerusalem morning reminder window. */
	due: boolean;
	jerusalemTime: string;
}

/** Resolves the daily reminder's Jerusalem date/time for a trigger instant. */
export function dailyReminderContext(now: Date): DailyReminderContext {
	const zoned = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(
		DAILY_REMINDER_TIME_ZONE,
	);
	return {
		dateKey: zoned.toPlainDate().toString(),
		due: zoned.hour >= DAILY_REMINDER_HOUR && zoned.hour <= DAILY_REMINDER_LAST_HOUR,
		jerusalemTime: `${zoned.hour.toString().padStart(2, "0")}:${zoned.minute
			.toString()
			.padStart(2, "0")}`,
	};
}
