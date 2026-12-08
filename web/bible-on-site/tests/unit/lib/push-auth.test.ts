/** @jest-environment node */
jest.mock("server-only", () => ({}));

import { isPushSendAuthorized } from "@/lib/push-auth";

const request = (authorization?: string) =>
	new Request("http://localhost/api/push/device/daily", {
		method: "POST",
		headers: authorization ? { authorization } : {},
	});

describe("isPushSendAuthorized", () => {
	beforeEach(() => {
		process.env.PUSH_SEND_SECRET = "s3cret";
	});
	afterEach(() => {
		delete process.env.PUSH_SEND_SECRET;
	});

	it("accepts only the exact bearer secret", () => {
		expect(isPushSendAuthorized(request("Bearer s3cret"))).toBe(true);
		expect(isPushSendAuthorized(request("Bearer wrong"))).toBe(false);
		expect(isPushSendAuthorized(request("s3cret"))).toBe(false);
		expect(isPushSendAuthorized(request())).toBe(false);
	});
});
