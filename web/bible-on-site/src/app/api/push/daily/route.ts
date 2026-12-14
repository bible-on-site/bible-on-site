import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { resolveCalendarDay } from "@/data/learning-schedule";
import { MAX_JSON_BODY_BYTES, readBoundedJson } from "@/lib/bounded-json";
import {
	isPushServiceEndpoint,
	isWebPushConfigured,
	sendDailyPerek,
} from "@/lib/web-push";
import {
	DAILY_REMINDER_TIME,
	dailyReminderContext,
} from "@/lib/web-push/schedule";
import { getCurrentDate } from "@/util/date";
import {
	constructTsetAwareHDate,
	getNextJerusalemNightfall,
} from "@/util/hebdates-util";

export const dynamic = "force-dynamic";

const digest = (value: string) => createHash("sha256").update(value).digest();

function isAuthorized(request: Request): boolean {
	const header = request.headers.get("authorization") ?? "";
	const expected = `Bearer ${process.env.PUSH_SEND_SECRET}`;
	return timingSafeEqual(digest(header), digest(expected));
}

/**
 * Sends today's perek to every push subscriber (#1096). Called on study mornings by
 * `.github/workflows/web-push-daily.yml` with `Authorization: Bearer
 * $PUSH_SEND_SECRET`.
 *
 * An optional JSON body `{"endpoint": "<push service URL>"}` restricts the
 * send to that single subscription — the controlled one-browser delivery
 * check the operator runs before the daily schedule is armed. An empty or
 * absent body broadcasts to every subscriber; any supplied body must name a
 * valid `endpoint`, so a malformed, oversized, non-object or mistyped body
 * is rejected and can never broadcast by accident.
 *
 * Only study days notify: Shabbat, review days and days without a scheduled
 * perek return `{ skipped }` so subscribers are never pinged on those days,
 * whatever the caller's schedule.
 */
export async function POST(request: Request) {
	if (!isWebPushConfigured()) {
		return NextResponse.json(
			{ error: "Web push is not configured" },
			{ status: 503 },
		);
	}
	if (!isAuthorized(request)) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}
	// An empty body is the broadcast path; anything non-empty must be
	// well-formed JSON within the size limit, so a malformed request can
	// never silently broadcast to every subscriber.
	const result = await readBoundedJson(request, MAX_JSON_BODY_BYTES);
	if (result.status === "unreadable") {
		console.warn("Push daily request body read failed");
	}
	const ok = result.status === "parsed" || result.status === "empty";
	const body = result.status === "parsed" ? result.value : undefined;
	if (
		!ok ||
		(body !== undefined &&
			(body === null || typeof body !== "object" || Array.isArray(body)))
	) {
		return NextResponse.json({ error: "Invalid body" }, { status: 400 });
	}
	// Only the absent-body broadcast may omit `endpoint`: a supplied body is a
	// targeting request, so a missing or mistyped key fails closed as 400.
	let endpoint: string | undefined;
	if (body !== undefined) {
		const candidate = (body as { endpoint?: unknown }).endpoint;
		if (!isPushServiceEndpoint(candidate)) {
			return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
		}
		endpoint = candidate;
	}
	const now = getCurrentDate();
	const reminder = dailyReminderContext(now);
	if (endpoint === undefined && !reminder.due) {
		return NextResponse.json({
			skipped: "outside-jerusalem-reminder-window",
			configuredTime: DAILY_REMINDER_TIME,
			reminderDate: reminder.dateKey,
			jerusalemTime: reminder.jerusalemTime,
		});
	}
	const day = resolveCalendarDay(constructTsetAwareHDate(now));
	if (day.status !== "study" || day.perekId === undefined) {
		return NextResponse.json({
			skipped: day.status,
			reminderDate: reminder.dateKey,
			jerusalemTime: reminder.jerusalemTime,
		});
	}
	try {
		const studyDayKey = String(day.dateNumber);
		const result = await sendDailyPerek(
			day.perekId,
			reminder.dateKey,
			endpoint,
			getNextJerusalemNightfall(now),
		);
		// `curl --fail-with-body` is the only signal the scheduled workflow
		// has: a run where every attempted send failed must come back
		// non-2xx (#3499), and a targeted delivery check that matched
		// nothing live (unknown or just-pruned endpoint) reports the miss
		// rather than a green `{sent: 0}`.
		const status =
			result.sent === 0 && result.failed > 0
				? 502
				: endpoint !== undefined && result.sent === 0
					? 404
					: 200;
		return NextResponse.json(
			{
				perekId: day.perekId,
				...result,
				reminderDate: reminder.dateKey,
				studyDayKey,
				jerusalemTime: reminder.jerusalemTime,
				sentAt: new Date().toISOString(),
			},
			{ status },
		);
	} catch {
		console.error("Daily web push failed");
		return NextResponse.json({ error: "Send failed" }, { status: 500 });
	}
}
