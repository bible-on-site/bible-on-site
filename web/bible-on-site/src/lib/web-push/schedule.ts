import { Temporal } from "temporal-polyfill/full";

export const DAILY_REMINDER_TIME_ZONE = "Asia/Jerusalem";
export const DAILY_REMINDER_HOUR = 10;

// An evening trigger could select and claim the next study day after tzeit.
// The morning window gives delayed GitHub jobs time to catch up (#3924).
const DAILY_REMINDER_LAST_HOUR = 11;
export const DAILY_REMINDER_TIME = `${DAILY_REMINDER_HOUR}:00 ${DAILY_REMINDER_TIME_ZONE}`;

export interface DailyReminderContext {
	/** Jerusalem civil date (`YYYY-MM-DD`) whose study day the reminder belongs to. */
	dateKey: string;
	/** Whether the trigger is inside the Jerusalem morning reminder window. */
	due: boolean;
	jerusalemTime: string;
}

/** Resolves the daily reminder's Jerusalem date/time for a trigger instant. */
export function dailyReminderContext(now: Date): DailyReminderContext {
	const zoned = Temporal.Instant.fromEpochMilliseconds(
		now.getTime(),
	).toZonedDateTimeISO(DAILY_REMINDER_TIME_ZONE);
	return {
		dateKey: zoned.toPlainDate().toString(),
		due:
			(zoned.dayOfWeek <= 4 || zoned.dayOfWeek === 7) &&
			zoned.hour >= DAILY_REMINDER_HOUR &&
			zoned.hour <= DAILY_REMINDER_LAST_HOUR,
		jerusalemTime: `${zoned.hour.toString().padStart(2, "0")}:${zoned.minute
			.toString()
			.padStart(2, "0")}`,
	};
}
