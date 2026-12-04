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
			{
				key: "Escape",
			},
		);
		expect(opener).toHaveFocus();
		expect(opener).toHaveAttribute("aria-expanded", "false");
		expect(
			screen.queryByRole("region", { name: "תור עדכוני האתר" }),
		).toBeNull();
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
});
