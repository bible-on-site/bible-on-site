import { NextResponse } from "next/server";
import {
	isAppPushConfigured,
	isDeviceToken,
	parseSystemAlertMessage,
	sendSystemAlertToDevices,
} from "@/lib/app-push";
import { MAX_JSON_BODY_BYTES, readBoundedJson } from "@/lib/bounded-json";
import { isPushSendAuthorized } from "@/lib/push-auth";
import { pushSendStatus } from "@/lib/push-send-status";

export const dynamic = "force-dynamic";

const SYSTEM_ALERT_FIELDS = new Set(["title", "body", "url", "token"]);

/**
 * Sends an operator-authored central app announcement to the `system_alerts`
 * FCM topic (#3937). The route is manually invoked with the same
 * `Authorization: Bearer $PUSH_SEND_SECRET` mechanism as the other sender
 * routes. `{"token":"..."}` targets one registration for a controlled
 * delivery check; omitting `token` broadcasts to the topic.
 */
export async function POST(request: Request) {
	if (!isAppPushConfigured()) {
		return NextResponse.json(
			{ error: "App push is not configured" },
			{ status: 503 },
		);
	}
	if (!isPushSendAuthorized(request)) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}
	const result = await readBoundedJson(request, MAX_JSON_BODY_BYTES);
	if (result.status !== "parsed") {
		return NextResponse.json({ error: "Invalid body" }, { status: 400 });
	}
	const body = result.value as Record<string, unknown>;
	const alert = parseSystemAlertMessage(body);
	if (alert === null) {
		return NextResponse.json(
			{ error: "Invalid system alert" },
			{ status: 400 },
		);
	}
	if (Object.keys(body).some((key) => !SYSTEM_ALERT_FIELDS.has(key))) {
		return NextResponse.json({ error: "Unexpected alert field" }, { status: 400 });
	}
	let token: string | undefined;
	if ("token" in body) {
		if (!isDeviceToken(body.token)) {
			return NextResponse.json({ error: "Invalid token" }, { status: 400 });
		}
		token = body.token;
	}
	try {
		const send = await sendSystemAlertToDevices(alert, token);
		const status = pushSendStatus(send, token !== undefined);
		return NextResponse.json(send, { status });
	} catch {
		console.error("System alert push failed");
		return NextResponse.json({ error: "Send failed" }, { status: 500 });
	}
}
