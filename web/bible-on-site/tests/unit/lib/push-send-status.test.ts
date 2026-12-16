import { pushSendStatus } from "@/lib/push-send-status";

describe("pushSendStatus", () => {
	it("maps a completely failed send to 502 before any targeted miss", () => {
		expect(pushSendStatus({ sent: 0, failed: 1 }, false)).toBe(502);
		expect(pushSendStatus({ sent: 0, failed: 1 }, true)).toBe(502);
	});

	it("maps only a targeted empty send to 404", () => {
		expect(pushSendStatus({ sent: 0, failed: 0 }, true)).toBe(404);
		expect(pushSendStatus({ sent: 0, failed: 0 }, false)).toBe(200);
	});

	it("keeps partial and successful sends green", () => {
		expect(pushSendStatus({ sent: 1, failed: 1 }, true)).toBe(200);
		expect(pushSendStatus({ sent: 1, failed: 0 }, false)).toBe(200);
	});
});
