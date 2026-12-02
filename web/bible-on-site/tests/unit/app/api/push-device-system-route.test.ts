/** @jest-environment node */
const mockSend = jest.fn();
const mockConfigured = jest.fn();
jest.mock("@/lib/app-push", () => {
	const actual = jest.requireActual("@/lib/app-push/service");
	return {
		...actual,
		isAppPushConfigured: () => mockConfigured(),
		sendSystemAlertToDevices: (...args: unknown[]) => mockSend(...args),
	};
});
jest.mock("server-only", () => ({}));

import { POST } from "@/app/api/push/device/system/route";

const TOKEN = `fcm-token:${"x".repeat(140)}`;
const ALERT = { title: "עדכון מערכת", body: "נוספה התראה חדשה", url: "/929/1" };
const call = (authorization?: string, body: unknown = ALERT) =>
	POST(
		new Request("http://localhost/api/push/device/system", {
			method: "POST",
			headers: authorization ? { authorization } : {},
			body: JSON.stringify(body),
		}),
	);

describe("POST /api/push/device/system", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mockConfigured.mockReturnValue(true);
		process.env.PUSH_SEND_SECRET = "s3cret";
		mockSend.mockResolvedValue({ sent: 1, removed: 0, failed: 0 });
	});
	afterEach(() => delete process.env.PUSH_SEND_SECRET);

	it("requires configuration and authorization", async () => {
		mockConfigured.mockReturnValue(false);
		expect((await call("Bearer s3cret")).status).toBe(503);
		mockConfigured.mockReturnValue(true);
		expect((await call("Bearer wrong")).status).toBe(401);
		expect((await call()).status).toBe(401);
		expect(mockSend).not.toHaveBeenCalled();
	});

	it("broadcasts a validated system alert", async () => {
		const response = await call("Bearer s3cret");
		expect(response.status).toBe(200);
		expect(mockSend).toHaveBeenCalledWith(ALERT, undefined);
		expect(await response.json()).toEqual({ sent: 1, removed: 0, failed: 0 });
	});

	it("targets one token when requested", async () => {
		const response = await call("Bearer s3cret", { ...ALERT, token: TOKEN });
		expect(response.status).toBe(200);
		expect(mockSend).toHaveBeenCalledWith(ALERT, TOKEN);
	});

	it("rejects a misspelled token field instead of broadcasting", async () => {
		const response = await call("Bearer s3cret", { ...ALERT, tokne: TOKEN });
		expect(response.status).toBe(400);
		expect(mockSend).not.toHaveBeenCalled();
	});

	it.each([
		{},
		{ ...ALERT, title: "" },
		{ ...ALERT, url: "javascript:alert(1)" },
		{ ...ALERT, token: "short" },
	])("rejects invalid input %#", async (body) => {
		expect((await call("Bearer s3cret", body)).status).toBe(400);
		expect(mockSend).not.toHaveBeenCalled();
	});

	it("rejects malformed JSON before validation", async () => {
		const response = await POST(
			new Request("http://localhost/api/push/device/system", {
				method: "POST",
				headers: { authorization: "Bearer s3cret" },
				body: "not-json",
			}),
		);
		expect(response.status).toBe(400);
		expect(mockSend).not.toHaveBeenCalled();
	});

	it("returns 500 when the sender throws unexpectedly", async () => {
		mockSend.mockRejectedValueOnce(new Error("oauth down"));
		const error = jest.spyOn(console, "error").mockImplementation(() => {});

		expect((await call("Bearer s3cret")).status).toBe(500);

		error.mockRestore();
	});

	it("maps delivery failure and targeted misses to non-green statuses", async () => {
		mockSend.mockResolvedValueOnce({ sent: 0, removed: 0, failed: 1 });
		expect((await call("Bearer s3cret")).status).toBe(502);
		mockSend.mockResolvedValueOnce({ sent: 0, removed: 1, failed: 0 });
		expect(
			(await call("Bearer s3cret", { ...ALERT, token: TOKEN })).status,
		).toBe(404);
	});
});
