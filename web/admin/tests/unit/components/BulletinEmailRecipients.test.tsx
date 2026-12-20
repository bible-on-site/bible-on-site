import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BulletinRecipientRow } from "~/lib/bulletin-email";

const mocks = vi.hoisted(() => ({ recipients: vi.fn() }));
vi.mock("~/server/bulletin-email", () => ({
	getDailyBulletinEmailRecipients: mocks.recipients,
}));

import { BulletinEmailRecipients } from "~/components/BulletinEmailRecipients";

function row(overrides: Partial<BulletinRecipientRow>): BulletinRecipientRow {
	return {
		subscriberId: 1,
		email: "current@example.com",
		audience: "real",
		consentStatus: "confirmed",
		rolloutStatus: "admitted",
		rolloutPosition: 3,
		rolloutAdmissionDate: "2026-10-01",
		delivery: null,
		...overrides,
	};
}
function renderTable() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<BulletinEmailRecipients date="2026-10-08" />
		</QueryClientProvider>,
	);
}

describe("BulletinEmailRecipients", () => {
	beforeEach(() => {
		mocks.recipients.mockReset().mockResolvedValue({
			rows: [],
			total: 0,
			page: 0,
			pageSize: 25,
		});
	});
	afterEach(() => cleanup());

	it("renders the immutable recipient snapshot beside the current address", async () => {
		mocks.recipients.mockResolvedValue({
			rows: [
				row({
					delivery: {
						email: "snapshot@example.com",
						status: "delivered",
						tracked: true,
						startedAt: "2026-10-08T07:00:00Z",
						deliveredAt: "2026-10-08T07:01:00Z",
						openedAt: "2026-10-08T08:01:00Z",
						clickedAt: null,
						lastError: null,
					},
				}),
				row({
					subscriberId: 2,
					email: "not-sent@example.com",
					rolloutStatus: null,
					rolloutPosition: null,
					rolloutAdmissionDate: null,
				}),
			],
			total: 2,
			page: 0,
			pageSize: 25,
		});
		renderTable();
		expect(await screen.findByText("snapshot@example.com")).toBeInTheDocument();
		expect(screen.getByText(/נוכחית: current@example.com/)).toBeInTheDocument();
		expect(screen.getAllByText("נמסר").length).toBeGreaterThan(0);
		expect(screen.getByText("לא נשלח בעלון זה")).toBeInTheDocument();
		expect(screen.getByText("2 נמענים · עמוד 1 מתוך 1")).toBeInTheDocument();
	});

	it("debounces search, keeps filters in the request, and paginates", async () => {
		mocks.recipients.mockResolvedValue({
			rows: [],
			total: 30,
			page: 0,
			pageSize: 25,
		});
		renderTable();
		await waitFor(() => expect(mocks.recipients).toHaveBeenCalledTimes(1));
		fireEvent.change(screen.getByLabelText("חיפוש כתובת"), {
			target: { value: "reader@example.com" },
		});
		await waitFor(() =>
			expect(mocks.recipients).toHaveBeenLastCalledWith({
				data: expect.objectContaining({ q: "reader@example.com", page: 0 }),
			}),
		);
		fireEvent.change(screen.getByLabelText("קהל"), {
			target: { value: "test" },
		});
		await waitFor(() =>
			expect(mocks.recipients).toHaveBeenLastCalledWith({
				data: expect.objectContaining({ audience: "test", page: 0 }),
			}),
		);
		fireEvent.change(screen.getByLabelText("מסירה"), {
			target: { value: "delivered" },
		});
		fireEvent.change(screen.getByLabelText("מעקב"), {
			target: { value: "opened" },
		});
		await waitFor(() =>
			expect(mocks.recipients).toHaveBeenLastCalledWith({
				data: expect.objectContaining({
					delivery: "delivered",
					engagement: "opened",
				}),
			}),
		);
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "הבא" })).toBeEnabled(),
		);
		fireEvent.click(screen.getByRole("button", { name: "הבא" }));
		await waitFor(() =>
			expect(mocks.recipients).toHaveBeenLastCalledWith({
				data: expect.objectContaining({ page: 1 }),
			}),
		);
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "הקודם" })).toBeEnabled(),
		);
		fireEvent.click(screen.getByRole("button", { name: "הקודם" }));
		await waitFor(() =>
			expect(mocks.recipients).toHaveBeenLastCalledWith({
				data: expect.objectContaining({ page: 0 }),
			}),
		);
	});

	it("renders fallback labels, untracked states, and delivery errors", async () => {
		mocks.recipients.mockResolvedValue({
			rows: [
				row({
					subscriberId: 10,
					consentStatus: "custom-consent",
					rolloutStatus:
						"custom-rollout" as BulletinRecipientRow["rolloutStatus"],
					rolloutPosition: null,
					rolloutAdmissionDate: null,
					delivery: {
						email: "current@example.com",
						status: "custom-delivery",
						tracked: false,
						startedAt: null,
						deliveredAt: null,
						openedAt: null,
						clickedAt: null,
						lastError: "smtp failure",
					},
				}),
				row({
					subscriberId: 11,
					audience: "test",
					rolloutStatus: null,
					rolloutPosition: null,
					rolloutAdmissionDate: null,
					delivery: {
						email: "failed@example.com",
						status: "failed",
						tracked: true,
						startedAt: null,
						deliveredAt: null,
						openedAt: null,
						clickedAt: null,
						lastError: null,
					},
				}),
			],
			total: 2,
			page: 0,
			pageSize: 25,
		});
		renderTable();
		expect(
			await screen.findByText("custom-delivery · עלון ללא מדידה"),
		).toBeInTheDocument();
		expect(screen.getByText("smtp failure")).toBeInTheDocument();
		expect(screen.getByText("custom-consent")).toBeInTheDocument();
		expect(screen.getByText("custom-rollout")).toBeInTheDocument();
		expect(screen.getByText("נמען ניסיון")).toBeInTheDocument();
		expect(screen.getAllByText("לא נמדד")).not.toHaveLength(0);
		expect(screen.getAllByText("נכשל")).not.toHaveLength(0);
	});

	it("shows recipient loading failures", async () => {
		mocks.recipients.mockRejectedValue(new Error("recipient query failed"));
		renderTable();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"recipient query failed",
		);
	});
});
