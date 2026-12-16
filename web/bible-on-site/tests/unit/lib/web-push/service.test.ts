/** @jest-environment node */
jest.mock("server-only", () => ({}));

const mockQuery = jest.fn();
const mockTransaction = jest.fn();
const mockLockedTransaction = jest.fn();
const mockTxQuery = jest.fn();
const mockTxExecute = jest.fn();
const mockExecute = jest.fn();
jest.mock("@/lib/api-client", () => ({
	execute: (...args: unknown[]) => mockExecute(...args),
	query: (...args: unknown[]) => mockQuery(...args),
	transaction: (...args: unknown[]) => mockTransaction(...args),
	lockedTransaction: (...args: unknown[]) => mockLockedTransaction(...args),
	txQuery: (...args: unknown[]) => mockTxQuery(...args),
	txExecute: (...args: unknown[]) => mockTxExecute(...args),
}));

const mockSend = jest.fn();
const mockSetVapid = jest.fn();
jest.mock("web-push", () => ({
	__esModule: true,
	sendNotification: (...args: unknown[]) => mockSend(...args),
	setVapidDetails: (...args: unknown[]) => mockSetVapid(...args),
	WebPushError: class extends Error {
		constructor(
			public statusCode: number,
			public headers: Record<string, string> = {},
		) {
			super(`status ${statusCode}`);
		}
	},
}));

import {
	dailyPerekPayload,
	deleteSubscription,
	getVapidPublicKey,
	isPushServiceEndpoint,
	isWebPushConfigured,
	parseSubscription,
	refreshSubscriptionKeys,
	SubscriptionStoreFullError,
	saveSubscription,
	sendDailyPerek,
} from "@/lib/web-push";

const { WebPushError: MockWebPushError } = jest.requireMock("web-push") as {
	WebPushError: new (
		statusCode: number,
		headers?: Record<string, string>,
	) => Error;
};

const FCM = "https://fcm.googleapis.com/fcm/send/abc";
const validBody = {
	endpoint: FCM,
	keys: { p256dh: "BNcR_x-1", auth: "tBH-8w" },
};
const ENV_KEYS = [
	"VAPID_PUBLIC_KEY",
	"VAPID_PRIVATE_KEY",
	"VAPID_SUBJECT",
	"PUSH_SEND_SECRET",
] as const;

describe("web-push service", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockExecute.mockResolvedValue({ affectedRows: 1 });
		for (const key of ENV_KEYS) process.env[key] = `${key}-value`;
	});
	afterEach(() => {
		for (const key of ENV_KEYS) delete process.env[key];
	});

	describe("configuration", () => {
		it("is configured only when every key is set", () => {
			expect(isWebPushConfigured()).toBe(true);
			expect(getVapidPublicKey()).toBe("VAPID_PUBLIC_KEY-value");
			delete process.env.PUSH_SEND_SECRET;
			expect(isWebPushConfigured()).toBe(false);
			delete process.env.VAPID_PUBLIC_KEY;
			expect(getVapidPublicKey()).toBeNull();
		});
	});

	describe("isPushServiceEndpoint", () => {
		it.each([
			FCM,
			"https://jmt17.google.com/fcm/send/x",
			"https://updates.push.services.mozilla.com/wpush/v2/x",
			"https://wns2-par02p.notify.windows.com/w/?token=x",
			"https://web.push.apple.com/QGx",
		])("accepts the browser push service %s", (url) => {
			expect(isPushServiceEndpoint(url)).toBe(true);
		});

		it.each([
			"http://fcm.googleapis.com/fcm/send/abc",
			"https://evil.example/fcm.googleapis.com",
			"https://fcm.googleapis.com.evil.example/x",
			"https://mail.google.com/x",
			"not a url",
			42,
		])("rejects %s", (url) => {
			expect(isPushServiceEndpoint(url)).toBe(false);
		});

		it("rejects endpoints longer than the stored column", () => {
			expect(
				isPushServiceEndpoint(`https://fcm.googleapis.com/${"a".repeat(1100)}`),
			).toBe(false);
		});
	});

	describe("parseSubscription", () => {
		it("returns the validated subscription", () => {
			expect(parseSubscription({ ...validBody, extra: 1 })).toEqual(validBody);
		});

		it.each([
			null,
			"string",
			{ endpoint: "https://evil.example/x", keys: validBody.keys },
			{ endpoint: FCM },
			{ endpoint: FCM, keys: null },
			{ endpoint: FCM, keys: { p256dh: "has space", auth: "x" } },
			{ endpoint: FCM, keys: { p256dh: "x", auth: "" } },
			{ endpoint: FCM, keys: { p256dh: "BNcR_x-1", auth: "tBH-8w==" } },
			{ endpoint: FCM, keys: { p256dh: "BNcR_x-1", auth: "tBH-8x" } },
			{ endpoint: FCM, keys: { p256dh: "x", auth: "a".repeat(65) } },
		])("rejects invalid body #%#", (body) => {
			expect(parseSubscription(body)).toBeNull();
		});
	});

	describe("persistence", () => {
		beforeEach(() => {
			mockQuery.mockResolvedValue([]);
			mockTxQuery.mockResolvedValue([]);
			mockLockedTransaction.mockImplementation((_lock, fn) => fn({}));
		});

		it("upserts by endpoint hash", async () => {
			await saveSubscription(validBody);
			// New endpoint: existence probe, then the locked re-check, the
			// capacity count and the insert inside one transaction.
			expect(mockQuery.mock.calls[0][0]).toContain(
				"SELECT endpoint_hash FROM tanah_web_push_subscription WHERE endpoint_hash = ?",
			);
			expect(mockLockedTransaction).toHaveBeenCalledWith(
				"tanah_web_push_subscription:save",
				expect.any(Function),
			);
			expect(mockTxQuery.mock.calls[1][1]).toContain(
				"SELECT COUNT(*) AS total FROM tanah_web_push_subscription",
			);
			const [, sql, params] = mockTxExecute.mock.calls[0];
			expect(sql).toContain("ON DUPLICATE KEY UPDATE");
			expect(params[0]).toMatch(/^[0-9a-f]{64}$/);
			expect(params.slice(1)).toEqual([
				FCM,
				"BNcR_x-1",
				"tBH-8w",
				"BNcR_x-1",
				"tBH-8w",
			]);
		});

		it("updates only the keys at the existing endpoint without recreating deleted rows", async () => {
			await deleteSubscription(FCM);
			const hash = mockQuery.mock.calls[0][1][0];
			mockExecute.mockResolvedValueOnce({ affectedRows: 0 });
			await refreshSubscriptionKeys(validBody);
			expect(mockExecute).toHaveBeenCalledTimes(1);
			expect(mockExecute).toHaveBeenCalledWith(
				"UPDATE tanah_web_push_subscription SET p256dh = ?, auth = ? WHERE endpoint_hash = ?",
				[validBody.keys.p256dh, validBody.keys.auth, hash],
			);
			expect(mockQuery).toHaveBeenCalledTimes(1);
			expect(mockLockedTransaction).not.toHaveBeenCalled();
		});

		it("deletes by the same endpoint hash", async () => {
			await saveSubscription(validBody);
			await deleteSubscription(FCM);
			// save issues one plain SELECT (existence probe); the delete is
			// the next pool-level query after it.
			expect(mockQuery.mock.calls[1][0]).toContain("DELETE");
			expect(mockQuery.mock.calls[1][1]).toEqual([
				mockQuery.mock.calls[0][1][0],
			]);
		});

		it("refuses a new subscription when the store is at its bound (#3500)", async () => {
			mockTxQuery
				.mockReset()
				.mockResolvedValueOnce([]) // endpoint not yet stored
				.mockResolvedValueOnce([{ total: 25_000 }]);

			await expect(saveSubscription(validBody)).rejects.toBeInstanceOf(
				SubscriptionStoreFullError,
			);
			expect(mockTxExecute).not.toHaveBeenCalled();
		});

		it("still upserts an existing endpoint at the store bound", async () => {
			mockQuery
				.mockReset()
				.mockResolvedValueOnce([{ endpoint_hash: "x".repeat(64) }])
				.mockResolvedValue([]);

			await saveSubscription(validBody);

			expect(mockQuery).toHaveBeenCalledTimes(2);
			expect(mockQuery.mock.calls[1][0]).toContain(
				"INSERT INTO tanah_web_push_subscription",
			);
			expect(mockLockedTransaction).not.toHaveBeenCalled();
		});

		it("upserts an endpoint claimed while waiting for the store lock", async () => {
			mockTxQuery
				.mockReset()
				.mockResolvedValueOnce([{ endpoint_hash: "x".repeat(64) }]);

			await saveSubscription(validBody);

			// Claimed inside the lock: no capacity count, straight to insert.
			expect(mockTxQuery).toHaveBeenCalledTimes(1);
			expect(mockTxExecute).toHaveBeenCalledTimes(1);
		});
	});

	describe("dailyPerekPayload", () => {
		it.each([
			[1, "בראשית א"],
			[842, "עזרא ע א"],
			[852, "עזרא נ א"],
		])("links to perek %i and names its canonical source", (perekId, source) => {
			expect(dailyPerekPayload(perekId)).toEqual({
				title: 'הפרק היומי - תנ"ך על הפרק',
				body: `הפרק של היום: ${source}`,
				url: `/929/${perekId}`,
				tag: "daily-perek",
			});
		});
	});

	describe("sendDailyPerek", () => {
		const conn = {};
		beforeEach(() => {
			mockTransaction.mockImplementation((fn) => fn(conn));
			mockTxExecute.mockResolvedValue({ affectedRows: 1 });
			mockTxQuery.mockResolvedValue([{ p256dh: "p", auth: "a" }]);
		});
		afterEach(() => jest.restoreAllMocks());

		const row = (n: number) => ({
			endpoint: `${FCM}${n}`,
			p256dh: "p",
			auth: "a",
		});

		it("sends to every subscriber, prunes gone ones and counts failures", async () => {
			const rows = Array.from({ length: 53 }, (_, i) => row(i));
			mockQuery.mockResolvedValueOnce(rows).mockResolvedValue([]);
			const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
			mockSend.mockImplementation(
				async (subscription: { endpoint: string }) => {
					if (subscription.endpoint === `${FCM}1`)
						throw new MockWebPushError(410);
					if (subscription.endpoint === `${FCM}2`)
						throw new MockWebPushError(404);
					if (subscription.endpoint === `${FCM}3`)
						throw new MockWebPushError(500);
					if (subscription.endpoint === `${FCM}4`) throw new Error("network");
				},
			);

			const result = await sendDailyPerek(1, "2026-11-01");

			expect(result).toEqual({
				sent: 49,
				removed: 2,
				failed: 2,
				duplicates: 0,
			});
			expect(mockSetVapid).toHaveBeenCalledWith(
				"VAPID_SUBJECT-value",
				"VAPID_PUBLIC_KEY-value",
				"VAPID_PRIVATE_KEY-value",
			);
			expect(mockSend).toHaveBeenCalledTimes(53);
			const [, payload, options] = mockSend.mock.calls[0];
			expect(JSON.parse(payload).url).toBe("/929/1");
			expect(options).toEqual({
				TTL: 43200,
				topic: "daily-perek",
				urgency: "normal",
			});
			const deletes = mockQuery.mock.calls.filter(([sql]) =>
				String(sql).startsWith("DELETE"),
			);
			expect(deletes).toHaveLength(2);
			expect(warn).toHaveBeenCalledTimes(2);
			warn.mockRestore();
		});

		it("reads keys under the claim lock after a refresh between enumeration and delivery", async () => {
			const rotated = { p256dh: "new-key", auth: "new-auth" };
			const sequence: string[] = [];
			mockQuery.mockImplementationOnce(async () => {
				sequence.push("enumerate");
				return [row(7)];
			});
			mockTransaction.mockImplementationOnce(async (fn) => {
				sequence.push("refresh");
				mockTxQuery.mockResolvedValueOnce([rotated]);
				const result = await fn(conn);
				sequence.push("commit");
				return result;
			});
			mockSend.mockImplementationOnce(async () => {
				sequence.push("send");
			});
			expect((await sendDailyPerek(1, "2026-11-01")).sent).toBe(1);
			expect(sequence).toEqual(["enumerate", "refresh", "commit", "send"]);
			expect(mockTxExecute.mock.invocationCallOrder[0]).toBeLessThan(
				mockTxQuery.mock.invocationCallOrder[0],
			);
			expect(mockTxQuery).toHaveBeenCalledWith(
				conn,
				expect.stringContaining("SELECT p256dh, auth"),
				[mockTxExecute.mock.calls[0][2][1]],
			);
			expect(mockSend.mock.calls[0][0]).toEqual({
				endpoint: row(7).endpoint,
				keys: rotated,
			});
		});

		it("rolls back instead of sending when the key read fails", async () => {
			mockQuery.mockResolvedValueOnce([row(7)]);
			mockTxQuery.mockResolvedValueOnce([]);
			jest.spyOn(console, "warn").mockImplementation(() => {});
			expect((await sendDailyPerek(1, "2026-11-01")).failed).toBe(1);
			await expect(mockTransaction.mock.results[0].value).rejects.toThrow(
				"Missing keys",
			);
			expect(mockSend).not.toHaveBeenCalled();
		});

		it("does not count a missing targeted endpoint as a scheduled duplicate", async () => {
			mockQuery.mockResolvedValueOnce([]);
			expect(await sendDailyPerek(1, "2026-11-01", FCM)).toEqual({
				sent: 0,
				removed: 0,
				failed: 0,
				duplicates: 0,
			});
			expect(mockTransaction).not.toHaveBeenCalled();
			expect(mockSend).not.toHaveBeenCalled();
		});

		it("queries only the targeted subscription without reading or writing a scheduled claim", async () => {
			mockQuery.mockResolvedValueOnce([row(7)]);
			mockSend.mockResolvedValue({});
			mockExecute.mockResolvedValue({ affectedRows: 1 });

			const result = await sendDailyPerek(1, "2026-11-01", `${FCM}7`);

			expect(mockQuery.mock.calls[0][0]).toContain("WHERE endpoint_hash = ?");
			expect(mockQuery.mock.calls[0][1]).toEqual([
				expect.stringMatching(/^[0-9a-f]{64}$/),
			]);
			expect(mockSend).toHaveBeenCalledTimes(1);
			expect(mockTransaction).not.toHaveBeenCalled();
			expect(mockExecute).not.toHaveBeenCalled();
			expect(result).toEqual({ sent: 1, removed: 0, failed: 0, duplicates: 0 });
		});

		it.each([500, null])(
			"keeps subscription details out of delivery warnings (%s)",
			async (statusCode) => {
				mockQuery.mockResolvedValueOnce([row(7)]);
				const error =
					statusCode === null
						? new Error(`Network failure for ${FCM}`)
						: Object.assign(new MockWebPushError(statusCode), {
								endpoint: FCM,
								headers: { authorization: "private" },
								body: "provider details",
							});
				mockSend.mockRejectedValue(error);
				const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

				expect(await sendDailyPerek(1, "2026-11-01", FCM)).toEqual({
					sent: 0,
					removed: 0,
					failed: 1,
					duplicates: 0,
				});
				expect(warn).toHaveBeenCalledWith("Web push delivery failed", {
					statusCode,
				});
				warn.mockRestore();
			},
		);
		it("skips subscriptions with a claim for the same or a later Jerusalem date", async () => {
			mockQuery.mockResolvedValueOnce([row(7)]);
			mockTxExecute.mockResolvedValue({ affectedRows: 0 });

			expect(await sendDailyPerek(1, "2026-11-01")).toEqual({
				sent: 0,
				removed: 0,
				failed: 0,
				duplicates: 1,
			});
			expect(mockSend).not.toHaveBeenCalled();
			expect(mockTxQuery).not.toHaveBeenCalled();
			expect(mockTxExecute).toHaveBeenCalledWith(
				conn,
				expect.stringContaining("last_daily_reminder_date < ?"),
				["2026-11-01", expect.stringMatching(/^[0-9a-f]{64}$/), "2026-11-01"],
			);
		});

		it("releases the scheduled claim for a confirmed rate limit without a retry delay", async () => {
			mockQuery.mockResolvedValueOnce([row(7)]);
			mockExecute.mockResolvedValue({ affectedRows: 1 });
			mockSend.mockRejectedValue(new MockWebPushError(429));
			const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

			expect(await sendDailyPerek(1, "2026-11-01")).toEqual({
				sent: 0,
				removed: 0,
				failed: 1,
				duplicates: 0,
			});
			expect(mockExecute).toHaveBeenNthCalledWith(
				1,
				expect.stringContaining("SET last_daily_reminder_date = NULL"),
				[expect.stringMatching(/^[0-9a-f]{64}$/), "2026-11-01"],
			);
			warn.mockRestore();
		});

		it.each([
			["a lost response", new Error("network")],
			["an ambiguous server failure", new MockWebPushError(502)],
			[
				"an explicit cooldown",
				new MockWebPushError(429, { "retry-after": "1800" }),
			],
		])("keeps the claim after %s", async (_label, error) => {
			mockQuery.mockResolvedValue([row(7)]);
			mockTxExecute
				.mockResolvedValueOnce({ affectedRows: 1 })
				.mockResolvedValueOnce({ affectedRows: 0 });
			mockSend.mockRejectedValueOnce(error);
			jest.spyOn(console, "warn").mockImplementation(() => {});

			expect(await sendDailyPerek(1, "2026-11-01")).toMatchObject({
				failed: 1,
				duplicates: 0,
			});
			expect(await sendDailyPerek(1, "2026-11-01")).toMatchObject({
				sent: 0,
				failed: 0,
				duplicates: 1,
			});
			expect(mockSend).toHaveBeenCalledTimes(1);
			expect(mockExecute).not.toHaveBeenCalled();
			expect(mockTxExecute).toHaveBeenCalledTimes(2);
			expect(mockTxExecute.mock.calls[1][1]).toContain(
				"last_daily_reminder_date = ?",
			);
		});

		it("sets a shorter provider TTL when the study day ends before 12 hours", async () => {
			const now = Date.parse("2026-11-01T08:00:00Z");
			jest.spyOn(Date, "now").mockReturnValue(now);
			mockQuery.mockResolvedValue([row(7)]);
			mockSend.mockResolvedValue({});

			await sendDailyPerek(
				1,
				"2026-11-01",
				undefined,
				new Date(now + 3600_000),
			);

			expect(mockSend).toHaveBeenCalledWith(
				expect.any(Object),
				expect.any(String),
				expect.objectContaining({ TTL: 3600 }),
			);
		});

		it("skips provider delivery after the study day ends", async () => {
			const now = Date.parse("2026-11-01T15:00:00Z");
			jest.spyOn(Date, "now").mockReturnValue(now);
			mockQuery.mockResolvedValue([row(7)]);

			expect(
				await sendDailyPerek(1, "2026-11-01", undefined, new Date(now)),
			).toMatchObject({ sent: 0 });
			expect(mockSend).not.toHaveBeenCalled();
		});

		it("keeps the claim when its release also fails", async () => {
			mockQuery.mockResolvedValueOnce([row(7)]);
			mockExecute.mockRejectedValueOnce(new Error("db down"));
			mockSend.mockRejectedValue(new MockWebPushError(429));
			const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

			expect(await sendDailyPerek(1, "2026-11-01")).toEqual({
				sent: 0,
				removed: 0,
				failed: 1,
				duplicates: 0,
			});
			expect(warn).toHaveBeenCalledWith("Web push claim release failed", {
				message: "db down",
			});
			warn.mockRestore();
		});
	});
});
