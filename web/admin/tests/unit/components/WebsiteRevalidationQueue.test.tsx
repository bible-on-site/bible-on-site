import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function openQueue() {
	const client = new QueryClient();
	render(
		<QueryClientProvider client={client}>
			<WebsiteRevalidationQueue />
		</QueryClientProvider>,
	);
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

	it("lets the editor retry a delivery failure with an empty durable queue", async () => {
		mocks.status.mockResolvedValue({ ...empty, deliveryFailed: true });
		mocks.run.mockResolvedValue(empty);
		openQueue();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"ממתינים למסירה לתור",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "רענן את העמודים עכשיו" }),
		);
		await waitFor(() => expect(mocks.run).toHaveBeenCalledOnce());
	});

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
