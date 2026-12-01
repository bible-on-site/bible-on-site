import { Temporal } from "temporal-polyfill/full";

export const DAILY_REMINDER_TIME_ZONE = "Asia/Jerusalem";
export const DAILY_REMINDER_HOUR = 7;

export interface DailyReminderContext {
	/** Jerusalem civil date (`YYYY-MM-DD`) whose study day the reminder belongs to. */
	dateKey: string;
	/** Whether the trigger is at or after 07:00 in Jerusalem. */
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
		due: zoned.hour >= DAILY_REMINDER_HOUR,
		jerusalemTime: `${zoned.hour.toString().padStart(2, "0")}:${zoned.minute
			.toString()
			.padStart(2, "0")}`,
	};
}
