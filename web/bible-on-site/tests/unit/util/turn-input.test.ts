/** @jest-environment node */
import { setTimeout as delay } from "node:timers/promises";
import type { CDPSession } from "@playwright/test";
import { dispatchTurnInput } from "../../util/turn-input";

jest.mock("node:timers/promises", () => ({ setTimeout: jest.fn() }));

it.each(["drag", "toolbar"] as const)(
	"queues only the first drag move before the press acknowledgement (%s)",
	async (gesture) => {
		const pressed = Promise.withResolvers<void>();
		const ack = Promise.withResolvers<void>();
		const send = jest.fn((_command: string, event: { type: string }) => {
			if (event.type !== "mousePressed") return Promise.resolve();
			pressed.resolve();
			return ack.promise;
		});
		// A 140px page makes each of the 14 drag steps exactly (+14, -1).
		const point = { x: 20, y: 100, width: 140 };
		const client = { send } as unknown as CDPSession;
		const done = dispatchTurnInput(client, gesture, point);
		await pressed.promise;
		const queued = send.mock.calls.length;
		ack.resolve();
		await done;

		expect(queued).toBe(gesture === "drag" ? 3 : 2);
		const { x, y } = point;
		const steps = gesture === "drag" ? 14 : 0;
		const click = { button: "left", clickCount: 1 };
		expect(send.mock.calls).toEqual(
			[
				{ type: "mouseMoved", x, y },
				{ type: "mousePressed", x, y, ...click, buttons: 1 },
				...Array.from({ length: steps }, (_, i) => ({
					type: "mouseMoved",
					x: x + 14 * (i + 1),
					y: y - (i + 1),
					buttons: 1,
				})),
				{
					type: "mouseReleased",
					x: x + 14 * steps,
					y: y - steps,
					...click,
					buttons: 0,
				},
			].map((event) => ["Input.dispatchMouseEvent", event]),
		);
		expect(jest.mocked(delay).mock.calls).toEqual(Array(steps).fill([11]));
	},
);
