import "server-only";
import { createHash } from "node:crypto";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";
import {
	execute,
	lockedTransaction,
	query,
	transaction,
	txExecute,
	txQuery,
} from "@/lib/api-client";
import { dailyPerekPayload } from "./payload";

/**
 * Web Push for the daily perek reminder (#1096).
 *
 * A row in `tanah_web_push_subscription` is the opt-in; deleting it is the
 * opt-out. VAPID keys and the sender secret come from the runtime
 * environment, and the feature reports itself unconfigured when any is unset.
 */

export interface WebPushSubscription {
	endpoint: string;
	keys: { p256dh: string; auth: string };
}

export interface DailySendResult {
	sent: number;
	removed: number;
	failed: number;
	duplicates: number;
}

// The server POSTs to stored endpoints, so only known browser push services are
// accepted (Chrome/Edge-Chromium/Opera/Samsung via FCM, Firefox, Edge on
// Windows, Safari) — never an arbitrary URL.
// Chrome on desktop currently issues jmt17.google.com/fcm/send/... endpoints.
const PUSH_SERVICE_HOST =
	/^(?:fcm\.googleapis\.com|android\.googleapis\.com|jmt\d+\.google\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com)$/;
const MAX_ENDPOINT_LENGTH = 1024;
const SEND_BATCH_SIZE = 50;
const DAILY_TTL_SECONDS = 12 * 60 * 60;

export function getVapidPublicKey(): string | null {
	return process.env.VAPID_PUBLIC_KEY || null;
}

function isBase64Url(value: unknown, maxLength: number): value is string {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= maxLength &&
		// Browsers emit canonical unpadded base64url; a round trip rejects anything else.
		Buffer.from(value, "base64url").toString("base64url") === value
	);
}

export function isPushServiceEndpoint(value: unknown): value is string {
	if (typeof value !== "string" || value.length > MAX_ENDPOINT_LENGTH)
		return false;
	try {
		const url = new URL(value);
		return url.protocol === "https:" && PUSH_SERVICE_HOST.test(url.hostname);
	} catch {
		return false;
	}
}

/** Validate an untrusted `PushSubscription.toJSON()` body. */
export function parseSubscription(body: unknown): WebPushSubscription | null {
	if (typeof body !== "object" || body === null) return null;
	const { endpoint, keys } = body as Record<string, unknown>;
	if (!isPushServiceEndpoint(endpoint)) return null;
	if (typeof keys !== "object" || keys === null) return null;
	const { p256dh, auth } = keys as Record<string, unknown>;
	if (!isBase64Url(p256dh, 255) || !isBase64Url(auth, 64)) return null;
	return { endpoint, keys: { p256dh, auth } };
}

const endpointHash = (endpoint: string) =>
	createHash("sha256").update(endpoint).digest("hex");

/**
 * Hard bound on stored subscriptions (#3500): the endpoint is anonymous,
 * so a per-IP limit alone cannot stop a flood spread over many addresses.
 * Well above the real subscriber count; upserts of an existing endpoint
 * stay allowed past the cap — only brand-new endpoints are refused.
 */
const MAX_STORED_SUBSCRIPTIONS = 25_000;

/** The subscription table hit its bound; only existing keys may update. */
export class SubscriptionStoreFullError extends Error {}

export async function saveSubscription(
	subscription: WebPushSubscription,
): Promise<void> {
	const { endpoint, keys } = subscription;
	const hash = endpointHash(endpoint);
	const params = [
		hash,
		endpoint,
		keys.p256dh,
		keys.auth,
		keys.p256dh,
		keys.auth,
	];
	const upsert = `INSERT INTO tanah_web_push_subscription (endpoint_hash, endpoint, p256dh, auth)
		 VALUES (?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE p256dh = ?, auth = ?`;
	// Fast path: an existing endpoint's upsert needs no capacity check.
	const existing = await query(
		"SELECT endpoint_hash FROM tanah_web_push_subscription WHERE endpoint_hash = ?",
		[hash],
	);
	if (existing.length > 0) {
		await query(upsert, params);
		return;
	}
	// New endpoint: the capacity check and the insert hold a table-wide
	// named lock together, so concurrent registrations cannot read the
	// same remaining capacity and overshoot the bound.
	await lockedTransaction("tanah_web_push_subscription:save", async (conn) => {
		// Another transaction may have claimed this endpoint while waiting
		// for the lock — then it is an upsert and the cap does not apply.
		const claimed = await txQuery(
			conn,
			"SELECT endpoint_hash FROM tanah_web_push_subscription WHERE endpoint_hash = ?",
			[hash],
		);
		if (claimed.length === 0) {
			const rows = await txQuery<{ total: number }>(
				conn,
				"SELECT COUNT(*) AS total FROM tanah_web_push_subscription",
			);
			if (Number(rows[0]?.total ?? 0) >= MAX_STORED_SUBSCRIPTIONS) {
				throw new SubscriptionStoreFullError();
			}
		}
		await txExecute(conn, upsert, params);
	});
}

/** A background refresh must never recreate an opt-out or clear a daily claim. */
export async function refreshSubscriptionKeys({
	endpoint,
	keys,
}: WebPushSubscription): Promise<void> {
	await execute(
		"UPDATE tanah_web_push_subscription SET p256dh = ?, auth = ? WHERE endpoint_hash = ?",
		[keys.p256dh, keys.auth, endpointHash(endpoint)],
	);
}

export async function deleteSubscription(endpoint: string): Promise<void> {
	await query(
		"DELETE FROM tanah_web_push_subscription WHERE endpoint_hash = ?",
		[endpointHash(endpoint)],
	);
}

type DeliveryKeys = WebPushSubscription["keys"];
const READ_KEYS =
	"SELECT p256dh, auth FROM tanah_web_push_subscription WHERE endpoint_hash = ?";

/** Hold the row lock only through the key read, never across provider I/O. */
function claimDailyKeys(hash: string, reminderDate: string) {
	return transaction(async (conn) => {
		const claim = await txExecute(
			conn,
			"UPDATE tanah_web_push_subscription SET last_daily_reminder_date = ? WHERE endpoint_hash = ? AND (last_daily_reminder_date IS NULL OR last_daily_reminder_date < ?)",
			[reminderDate, hash, reminderDate],
		);
		if (claim.affectedRows === 0) return null;
		const [keys] = await txQuery<DeliveryKeys>(conn, READ_KEYS, [hash]);
		if (!keys) throw new Error("Missing keys for claimed browser reminder");
		return keys;
	});
}

/**
 * Send today's perek to every stored subscription — or to only the
 * subscription stored for `endpoint` when given, for the controlled
 * one-browser delivery check run before the daily schedule is armed.
 * Subscriptions the push service reports as gone (404/410) are deleted;
 * other failures are logged and counted so one bad endpoint never blocks
 * the rest.
 */
export async function sendDailyPerek(
	perekId: number,
	reminderDate: string,
	endpoint?: string,
	studyDayEndsAt?: Date,
): Promise<DailySendResult> {
	setVapidDetails(
		process.env.VAPID_SUBJECT as string,
		process.env.VAPID_PUBLIC_KEY as string,
		process.env.VAPID_PRIVATE_KEY as string,
	);
	const payload = JSON.stringify(dailyPerekPayload(perekId));
	const rows =
		endpoint === undefined
			? await query<{ endpoint: string }>(
					"SELECT endpoint FROM tanah_web_push_subscription",
				)
			: [{ endpoint }];
	const result: DailySendResult = {
		sent: 0,
		removed: 0,
		failed: 0,
		duplicates: 0,
	};
	for (let i = 0; i < rows.length; i += SEND_BATCH_SIZE) {
		await Promise.all(
			rows.slice(i, i + SEND_BATCH_SIZE).map(async (row) => {
				let claimed = false;
				try {
					const hash = endpointHash(row.endpoint);
					// A targeted operator check never takes a scheduled claim.
					const keys =
						endpoint === undefined
							? await claimDailyKeys(hash, reminderDate)
							: (await query<DeliveryKeys>(READ_KEYS, [hash]))[0];
					if (!keys) {
						if (endpoint === undefined) result.duplicates++;
						return;
					}
					claimed = endpoint === undefined;
					const ttl = studyDayEndsAt
						? Math.min(
								DAILY_TTL_SECONDS,
								Math.floor((studyDayEndsAt.getTime() - Date.now()) / 1000),
							)
						: DAILY_TTL_SECONDS;
					if (ttl <= 0) return;
					await sendNotification(
						{
							endpoint: row.endpoint,
							keys,
						},
						payload,
						{ TTL: ttl, topic: "daily-perek", urgency: "normal" },
					);
					result.sent++;
				} catch (error) {
					const providerError = error instanceof WebPushError ? error : null;
					if (
						providerError?.statusCode === 404 ||
						providerError?.statusCode === 410
					) {
						await deleteSubscription(row.endpoint);
						result.removed++;
						return;
					}
					// A 429 confirms rejection. Keep the claim if delivery is
					// uncertain or the provider requested a retry delay.
					if (
						claimed &&
						providerError?.statusCode === 429 &&
						providerError.headers["retry-after"] === undefined
					) {
						try {
							await execute(
								"UPDATE tanah_web_push_subscription SET last_daily_reminder_date = NULL WHERE endpoint_hash = ? AND last_daily_reminder_date = ?",
								[endpointHash(row.endpoint), reminderDate],
							);
						} catch (releaseError) {
							console.warn("Web push claim release failed", {
								message:
									releaseError instanceof Error ? releaseError.message : null,
							});
						}
					}
					// Provider errors contain the subscription endpoint and response
					// details. Keep those private while retaining the failure status.
					console.warn("Web push delivery failed", {
						statusCode: providerError?.statusCode ?? null,
					});
					result.failed++;
				}
			}),
		);
	}
	return result;
}

export function isWebPushConfigured(): boolean {
	return Boolean(
		process.env.VAPID_PUBLIC_KEY &&
			process.env.VAPID_PRIVATE_KEY &&
			process.env.VAPID_SUBJECT &&
			process.env.PUSH_SEND_SECRET,
	);
}
