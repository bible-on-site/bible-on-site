import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	query: vi.fn(),
	queryOne: vi.fn(),
	transaction: vi.fn(),
	txQueryOne: vi.fn(),
	txExecute: vi.fn(),
	runtime: vi.fn(),
}));
vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("~/server/db", () => mocks);
vi.mock("~/server/ses-settings.server", () => ({
	loadEmailRuntime: mocks.runtime,
}));
vi.mock("~/server/ses-delivery.server", () => ({
	isMissingEngagementSchema: (error: unknown) =>
		typeof error === "object" &&
		error !== null &&
		["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(
			(error as { code?: string }).code ?? "",
		),
}));

import {
	confirmInactivityUnsubscribe,
	readBulletinEmailRecipients,
	readEmailEngagementPanel,
} from "~/server/bulletin-engagement.server";

const runtime = {
	region: "il-central-1",
	fromAddress: "bulletin@example.com",
	contactListName: "bulletin",
	configurationSetName: "events",
	queueUrl: "https://sqs.il-central-1.amazonaws.com/123456789012/bulletin",
	accountId: "123456789012",
	trackingEnabled: true,
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.runtime.mockReturnValue(runtime);
	mocks.transaction.mockImplementation(async (callback) => callback({}));
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("engagement panel", () => {
	it("maps tracked edition stats and the inactivity review list", async () => {
		mocks.query
			.mockResolvedValueOnce([
				{
					job_id: "job-1",
					date: "2026-10-28",
					tracked: 1,
					delivered: "50",
					opened: "20",
					clicked: "5",
				},
				{
					job_id: "job-0",
					date: "2026-10-27",
					tracked: 0,
					delivered: "48",
					opened: "0",
					clicked: "0",
				},
			])
			.mockResolvedValueOnce([
				{
					id: 7,
					email: "silent@example.com",
					first_tracked_delivery: "2025-10-28",
					tracked_last_year: "40",
				},
			]);
		expect(await readEmailEngagementPanel()).toEqual({
			editions: [
				{
					jobId: "job-1",
					date: "2026-10-28",
					tracked: true,
					delivered: 50,
					opened: 20,
					clicked: 5,
				},
				{
					jobId: "job-0",
					date: "2026-10-27",
					tracked: false,
					delivered: 48,
					opened: 0,
					clicked: 0,
				},
			],
			inactive: [
				{
					id: 7,
					email: "silent@example.com",
					firstTrackedDelivery: "2025-10-28",
					trackedLastYear: 40,
				},
			],
			reviewEnabled: true,
		});
	});
	it("pauses the review while tracking is disabled and still shows historical editions", async () => {
		mocks.runtime.mockReturnValue({ ...runtime, trackingEnabled: false });
		mocks.query.mockResolvedValueOnce([]);
		expect(await readEmailEngagementPanel()).toEqual({
			editions: [],
			inactive: [],
			reviewEnabled: false,
		});
		expect(mocks.query).toHaveBeenCalledOnce();
	});
	it("degrades to null rather than zero while the schema is not deployed", async () => {
		mocks.query.mockRejectedValue(
			Object.assign(new Error("unknown column"), {
				code: "ER_BAD_FIELD_ERROR",
			}),
		);
		expect(await readEmailEngagementPanel()).toBeNull();
	});
	it("propagates real failures rather than masking them as undeployed", async () => {
		mocks.query.mockRejectedValue(new Error("connection lost"));
		await expect(readEmailEngagementPanel()).rejects.toThrow("connection lost");
	});
	it("limits the edition set before joining recipient history", async () => {
		mocks.query.mockResolvedValue([]);
		await readEmailEngagementPanel();
		const sql = String(mocks.query.mock.calls[0][0]);
		const limit = sql.indexOf("LIMIT 30");
		const recipientJoin = sql.indexOf("tanah_daily_bulletin_email_recipient");
		expect(limit).toBeGreaterThan(-1);
		expect(recipientJoin).toBeGreaterThan(limit);
	});
});

describe("inactivity unsubscribe confirmation", () => {
	function eligibleSubscriber(overrides: Record<string, unknown> = {}) {
		mocks.txQueryOne
			.mockResolvedValueOnce({
				id: 7,
				email: "silent@example.com",
				consent_status: "confirmed",
				admin_action: null,
				...overrides,
			})
			.mockResolvedValueOnce({ id: 7, email: "silent@example.com" });
		mocks.txExecute.mockResolvedValue({ affectedRows: 1 });
	}
	it("rechecks eligibility, records the production opt-out and the acting admin", async () => {
		eligibleSubscriber();
		await confirmInactivityUnsubscribe(7, "admin-1234");
		const update = mocks.txExecute.mock.calls.find((call) =>
			String(call[1]).includes("inactivity-unsubscribe"),
		);
		expect(update?.[2]).toEqual(["admin-1234", 7]);
	});
	it("refuses a subscriber that no longer exists", async () => {
		mocks.txQueryOne.mockResolvedValueOnce(null);
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"אינו פעיל",
		);
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});
	it("fails cleanly when the guarded update matches nothing", async () => {
		mocks.txQueryOne
			.mockResolvedValueOnce({
				id: 7,
				email: "silent@example.com",
				consent_status: "confirmed",
				admin_action: null,
			})
			.mockResolvedValueOnce({ id: 7, email: "silent@example.com" });
		mocks.txExecute.mockResolvedValue({ affectedRows: 0 });
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"אינו פעיל",
		);
	});
	it("rejects a subscriber whose eligibility vanished after listing", async () => {
		mocks.txQueryOne
			.mockResolvedValueOnce({
				id: 7,
				email: "silent@example.com",
				consent_status: "confirmed",
				admin_action: null,
			})
			.mockResolvedValueOnce(null);
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"אינו עומד בתנאי ההסרה",
		);
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});
	it.each([
		{ consent_status: "unsubscribed", admin_action: null },
		{ consent_status: "pending", admin_action: null },
		{ consent_status: "bounced", admin_action: null },
	])("refuses non-active consent %j without writing consent", async (row) => {
		mocks.txQueryOne.mockResolvedValueOnce({
			id: 7,
			email: "silent@example.com",
			...row,
		});
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"אינו פעיל",
		);
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});
	it("preserves the original audit record on repeated confirmation", async () => {
		mocks.txQueryOne.mockResolvedValueOnce({
			id: 7,
			email: "silent@example.com",
			consent_status: "unsubscribed",
			admin_action: "inactivity-unsubscribe",
		});
		await confirmInactivityUnsubscribe(7, "admin-1234");
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});
	it("rejects a new removal while tracking is disabled", async () => {
		eligibleSubscriber();
		mocks.runtime.mockReturnValue({ ...runtime, trackingEnabled: false });
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"סקירת חוסר פעילות מושהית",
		);
		expect(mocks.txQueryOne).toHaveBeenCalledOnce();
		expect(mocks.txExecute).not.toHaveBeenCalled();
	});
	it("refuses to run without a configured mail runtime", async () => {
		mocks.runtime.mockReturnValue(null);
		await expect(confirmInactivityUnsubscribe(7, "admin-1234")).rejects.toThrow(
			"טרם הוגדר",
		);
		expect(mocks.transaction).not.toHaveBeenCalled();
	});
});

describe("recipient filtering and mapping", () => {
	const baseInput = {
		date: "2026-12-09",
		audience: "real" as const,
		q: "",
		page: 0,
		pageSize: 25,
	};
	const fullSchema = [
		{ table_name: "tanah_daily_bulletin_email_job", column_name: "tracked" },
		{
			table_name: "tanah_daily_bulletin_email_recipient",
			column_name: "opened_at",
		},
		{
			table_name: "tanah_daily_bulletin_email_recipient",
			column_name: "clicked_at",
		},
		{
			table_name: "tanah_daily_bulletin_email_recipient",
			column_name: "delivered_at",
		},
		{
			table_name: "tanah_daily_bulletin_email_cohort",
			column_name: "status",
		},
	];
	function mockRecipientQuery(schemaRows: unknown[], rows: unknown[]) {
		mocks.query.mockImplementation(async (sql: string) =>
			String(sql).includes("information_schema.COLUMNS") ? schemaRows : rows,
		);
	}
	function recipientRow(overrides: Record<string, unknown> = {}) {
		return {
			id: "7",
			email: "subscriber@example.invalid",
			audience: "real",
			consent_status: "confirmed",
			rollout_status: "admitted",
			rollout_position: "3",
			rollout_admission_date: "2026-01-01",
			recipient_email: "recipient@example.invalid",
			recipient_status: "delivered",
			tracked: 1,
			started_at: "2026-12-09T08:00:00.000000Z",
			delivered_at: "2026-12-09T08:01:00.000000Z",
			opened_at: null,
			clicked_at: null,
			last_error: null,
			...overrides,
		};
	}
	function recipientSql() {
		return String(mocks.query.mock.calls.at(-1)?.[0]);
	}

	it("builds every delivery and engagement predicate against the full schema", async () => {
		mockRecipientQuery(fullSchema, []);
		mocks.queryOne.mockResolvedValue({ n: "0" });
		const deliveryFragments = {
			"not-sent": "r.id IS NULL",
			pending: "r.status IN ('queued','sending','accepted')",
			delivered: "r.status = 'delivered'",
			failed: "r.status IN ('failed','bounced','complained')",
			uncertain: "r.status = 'uncertain'",
			suppressed: "r.status = 'suppressed'",
		} as const;
		for (const [delivery, fragment] of Object.entries(deliveryFragments) as [
			keyof typeof deliveryFragments,
			string,
		][]) {
			await readBulletinEmailRecipients({
				...baseInput,
				q: delivery === "not-sent" ? "Subscriber" : "",
				delivery,
				engagement: "all",
			});
			expect(recipientSql()).toContain(fragment);
		}
		expect(
			mocks.query.mock.calls.some(([sql]) =>
				String(sql).includes("LOCATE(LOWER(?)"),
			),
		).toBe(true);

		const engagementFragments = {
			opened: "r.status = 'delivered' AND r.opened_at IS NOT NULL",
			clicked: "r.status = 'delivered' AND r.clicked_at IS NOT NULL",
			"no-activity":
				"j.tracked = 1 AND r.status = 'delivered' AND r.opened_at IS NULL AND r.clicked_at IS NULL",
			untracked: "r.id IS NOT NULL AND j.tracked = 0",
		} as const;
		for (const [engagement, fragment] of Object.entries(
			engagementFragments,
		) as [keyof typeof engagementFragments, string][]) {
			await readBulletinEmailRecipients({
				...baseInput,
				delivery: "all",
				engagement,
			});
			expect(recipientSql()).toContain(fragment);
		}
		expect(recipientSql()).toContain("j.tracked AS tracked");
		expect(recipientSql()).toContain("rollout_status");
	});

	it("uses safe empty predicates and null columns before schema rollout", async () => {
		mockRecipientQuery([], [
			recipientRow({
				rollout_status: null,
				rollout_position: null,
				rollout_admission_date: null,
				recipient_email: null,
				recipient_status: null,
				tracked: null,
			}),
		]);
		mocks.queryOne.mockResolvedValue(null);
		for (const engagement of [
			"opened",
			"clicked",
			"no-activity",
			"untracked",
		] as const) {
			const page = await readBulletinEmailRecipients({
				...baseInput,
				delivery: "all",
				engagement,
			});
			expect(recipientSql()).toContain("1 = 0");
			expect(recipientSql()).toContain("NULL AS tracked");
			expect(recipientSql()).toContain("NULL AS rollout_status");
			expect(page.rows[0].delivery).toBeNull();
			expect(page.rows[0].rolloutStatus).toBeNull();
			expect(page.rows[0].rolloutPosition).toBeNull();
			expect(page.total).toBe(0);
		}
	});

	it("maps nullable recipient snapshots and numeric mysql values", async () => {
		mockRecipientQuery(fullSchema, [
			recipientRow({ recipient_status: null, tracked: null }),
			recipientRow({
				id: 8,
				recipient_status: "delivered",
				tracked: "0",
				rollout_position: null,
			}),
		]);
		mocks.queryOne.mockResolvedValue({ n: "2" });
		const page = await readBulletinEmailRecipients({
			...baseInput,
			delivery: "all",
			engagement: "all",
		});
		expect(page.total).toBe(2);
		expect(page.rows[0].delivery).toMatchObject({
			status: "queued",
			tracked: null,
		});
		expect(page.rows[0].rolloutPosition).toBe(3);
		expect(page.rows[1].delivery).toMatchObject({
			status: "delivered",
			tracked: false,
		});
		expect(page.rows[1].rolloutPosition).toBeNull();
	});
});
