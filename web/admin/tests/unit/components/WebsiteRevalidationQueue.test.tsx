import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ status: vi.fn(), run: vi.fn() }));

vi.mock("~/server/website-revalidation-queue", () => ({
	WEBSITE_REVALIDATION_QUEUE_KEY: ["website-revalidation-queue"],
	getWebsiteRevalidationQueue: mocks.status,
	runWebsiteRevalidationQueue: mocks.run,
}));

import { WebsiteRevalidationQueue } from "~/components/WebsiteRevalidationQueue";

const empty = {
	queue: { pending: 0, running: false, lastFailure: null, kinds: {} },
	deliveryFailed: false,
	unavailable: null,
};
const disabledEmpty = { ...empty, queue: { ...empty.queue, enabled: false } };
const automaticEmpty = {
	...disabledEmpty,
	queue: { ...disabledEmpty.queue, warming: 0 },
};

function renderQueue() {
	const client = new QueryClient();
	render(
		<QueryClientProvider client={client}>
			<WebsiteRevalidationQueue />
		</QueryClientProvider>,
	);
	return client;
}

function openQueue() {
	renderQueue();
	const opener = screen.getByRole("button", { name: /^תור עדכוני האתר/ });
	fireEvent.click(opener);
	return opener;
}

describe("WebsiteRevalidationQueue", () => {
	beforeEach(() => {
		mocks.status.mockReset().mockResolvedValue(empty);
		mocks.run.mockReset();
	});

	it("shows an empty queue and restores focus on Escape", async () => {
		const opener = openQueue();
		const run = screen.getByRole("button", { name: "רענן את העמודים עכשיו" });
		expect(await screen.findByText("התור ריק")).toBeVisible();
		expect(run).toBeDisabled();

		fireEvent.keyDown(
			screen.getByRole("button", { name: "סגירת תור עדכוני האתר" }),
			{ key: "Tab" },
		);
		expect(opener).toHaveAttribute("aria-expanded", "true");
		fireEvent.keyDown(
			screen.getByRole("button", { name: "סגירת תור עדכוני האתר" }),
			{
				key: "Escape",
			},
		);
		expect(opener).toHaveFocus();
		expect(opener).toHaveAttribute("aria-expanded", "false");
		expect(
			screen.queryByRole("region", { name: "תור עדכוני האתר" }),
		).toBeNull();
		fireEvent.click(opener);
		await waitFor(() => expect(mocks.status).toHaveBeenCalledTimes(2));
		fireEvent.click(opener);
		expect(opener).toHaveAttribute("aria-expanded", "false");
		expect(mocks.status).toHaveBeenCalledTimes(2);
	});

	it("hides an empty disabled queue and stops polling until its status is refreshed", async () => {
		vi.useFakeTimers();
		try {
			mocks.status.mockResolvedValue(disabledEmpty);
			const client = renderQueue();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1);
			});
			expect(
				screen.queryByRole("button", { name: /^תור עדכוני האתר/ }),
			).toBeNull();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(60_000);
			});
			expect(mocks.status).toHaveBeenCalledOnce();

			mocks.status.mockResolvedValue({
				...empty,
				queue: { ...empty.queue, enabled: true },
			});
			await act(async () => {
				await client.invalidateQueries();
				await vi.advanceTimersByTimeAsync(1);
			});
			expect(
				screen.getByRole("button", { name: /^תור עדכוני האתר/ }),
			).toBeVisible();
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows the pending kinds and runs the batch only after a click", async () => {
		mocks.status.mockResolvedValue({
			...empty,
			queue: { ...empty.queue, pending: 3, kinds: { article: 2, moed: 1 } },
		});
		let finish: () => void = () => {
			throw new Error("The batch has not started");
		};
		mocks.run.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = () => resolve(empty);
				}),
		);
		openQueue();
		expect(await screen.findByText("מאמרים")).toBeVisible();
		expect(screen.getByText("מועדים")).toBeVisible();
		expect(mocks.run).not.toHaveBeenCalled();
		fireEvent.click(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		);
		const running = await screen.findByRole("button", {
			name: "מרענן את העמודים…",
		});
		expect(running).toBeDisabled();
		fireEvent.click(running);
		expect(mocks.run).toHaveBeenCalledTimes(1);

		mocks.status.mockResolvedValue(empty);
		finish();
		await waitFor(() => expect(screen.getByText("התור ריק")).toBeVisible());
	});

	it("runs a pending batch while future changes use immediate refresh", async () => {
		mocks.status.mockResolvedValue({
			...disabledEmpty,
			queue: { ...disabledEmpty.queue, pending: 1, kinds: { article: 1 } },
		});
		mocks.run.mockResolvedValue(disabledEmpty);
		openQueue();
		expect(
			await screen.findByText("שינויים חדשים נשלחים לרענון מיידי."),
		).toBeVisible();
		expect(screen.getByText("מאמרים")).toBeVisible();
		expect(mocks.run).not.toHaveBeenCalled();
		mocks.status.mockResolvedValue(disabledEmpty);
		fireEvent.click(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		);
		await waitFor(() =>
			expect(
				screen.queryByRole("button", { name: /^תור עדכוני האתר/ }),
			).toBeNull(),
		);
		expect(mocks.run).toHaveBeenCalledOnce();
	});

	it("discovers automatically scheduled regeneration while the panel is hidden", async () => {
		vi.useFakeTimers();
		try {
			mocks.status.mockResolvedValue(automaticEmpty);
			renderQueue();
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1);
			});
			expect(
				screen.queryByRole("button", { name: /^תור עדכוני האתר/ }),
			).toBeNull();

			mocks.status.mockResolvedValue({
				...automaticEmpty,
				queue: { ...automaticEmpty.queue, warming: 3, running: true },
			});
			await act(async () => {
				await vi.advanceTimersByTimeAsync(30_001);
			});
			const opener = screen.getByRole("button", {
				name: "תור עדכוני האתר, נותרו 3 עמודים לרענון",
			});
			fireEvent.click(opener);
			expect(screen.getByText("רענון העמודים מתבצע כעת")).toBeVisible();
			expect(screen.getByText("נותרו 3 עמודים לרענון")).toBeVisible();
			expect(
				screen.getByRole("button", { name: "מרענן את העמודים…" }),
			).toBeDisabled();

			mocks.status.mockResolvedValue(automaticEmpty);
			await act(async () => {
				await vi.advanceTimersByTimeAsync(3001);
			});
			expect(opener).not.toBeInTheDocument();
			expect(mocks.run).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it("retries failed regeneration while automatic mode has no pending edits", async () => {
		mocks.status.mockResolvedValue({
			...automaticEmpty,
			queue: {
				...automaticEmpty.queue,
				warming: 1,
				lastFailure: "2026-12-03T22:00:00.000Z",
			},
		});
		const running = {
			...automaticEmpty,
			queue: { ...automaticEmpty.queue, warming: 1, running: true },
		};
		mocks.run.mockResolvedValue(running);
		openQueue();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"הרענון האחרון נכשל",
		);
		expect(screen.getByRole("status")).toHaveTextContent(
			"נותר עמוד אחד לרענון",
		);
		expect(screen.queryByText("התור ריק")).toBeNull();
		mocks.status.mockResolvedValue(running);
		fireEvent.click(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		);
		expect(await screen.findByText("רענון העמודים מתבצע כעת")).toBeVisible();
		await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
		expect(mocks.run).toHaveBeenCalledOnce();
	});

	it("shows a persisted error and keeps the pending batch retryable", async () => {
		mocks.status.mockResolvedValue({
			...empty,
			queue: {
				...empty.queue,
				pending: 1,
				lastFailure: "2026-12-03T22:00:00.000Z",
				kinds: { dedication: 1 },
			},
		});
		openQueue();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"הרענון האחרון נכשל",
		);
		expect(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		).toBeEnabled();
	});

	it.each([
		["older website", empty],
		["disabled", disabledEmpty],
	])(
		"lets the editor retry a delivery failure with an empty durable queue (%s)",
		async (_mode, view) => {
			mocks.status.mockResolvedValue({ ...view, deliveryFailed: true });
			mocks.run.mockResolvedValue(view);
			openQueue();
			expect(await screen.findByRole("alert")).toHaveTextContent(
				"ממתינים למסירה לאתר",
			);
			fireEvent.click(
				screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
			);
			await waitFor(() => expect(mocks.run).toHaveBeenCalledOnce());
		},
	);

	it.each([
		["unconfigured", "החיבור לתור עדכוני האתר אינו מוגדר בשרת."],
		["unreachable", "לא ניתן לטעון את מצב התור כעת."],
	])(
		"can check again when queue status is %s",
		async (unavailable, message) => {
			mocks.status.mockResolvedValueOnce({
				...empty,
				queue: null,
				unavailable,
			});
			openQueue();
			expect(await screen.findByRole("alert")).toHaveTextContent(message);
			fireEvent.click(
				screen.getByRole("button", { name: "בדיקה חוזרת של התור" }),
			);
			expect(await screen.findByText("התור ריק")).toBeVisible();
			expect(screen.queryByRole("alert")).toBeNull();
			expect(mocks.run).not.toHaveBeenCalled();
		},
	);

	it("shows a running batch from another editor and disables a duplicate run", async () => {
		mocks.status.mockResolvedValue({
			...empty,
			queue: {
				...empty.queue,
				pending: 2,
				running: true,
				kinds: { "new-kind": 2 },
			},
		});
		openQueue();
		expect(await screen.findByText("רענון העמודים מתבצע כעת")).toBeVisible();
		expect(screen.getByText("new-kind")).toBeVisible();
		expect(
			screen.getByRole("button", { name: "מרענן את העמודים…" }),
		).toBeDisabled();
		expect(mocks.run).not.toHaveBeenCalled();
	});

	it("preserves the pending work and allows a retry when requesting a run throws", async () => {
		mocks.status.mockResolvedValue({
			...empty,
			queue: { ...empty.queue, pending: 1, kinds: { article: 1 } },
		});
		mocks.run
			.mockRejectedValueOnce(new Error("connection reset"))
			.mockResolvedValueOnce(empty);
		openQueue();
		expect(await screen.findByText("מאמרים")).toBeVisible();
		fireEvent.click(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"לא התקבל אישור להפעלת הרענון.",
		);
		const retry = screen.getByRole("button", { name: "רענן את העמודים עכשיו" });
		expect(retry).toBeEnabled();
		mocks.status.mockResolvedValue(empty);
		fireEvent.click(retry);
		expect(await screen.findByText("התור ריק")).toBeVisible();
		expect(mocks.run).toHaveBeenCalledTimes(2);
	});
});
