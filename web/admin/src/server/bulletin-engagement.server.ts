import "@tanstack/react-start/server-only";
import type {
	BulletinRecipientPage,
	BulletinRecipientRow,
	EmailEditionStats,
	EmailEngagementPanel,
	InactiveSubscriber,
} from "~/lib/bulletin-email";
import { query, queryOne, transaction, txExecute, txQueryOne } from "./db";
import { isMissingEngagementSchema } from "./ses-delivery.server";
import { loadEmailRuntime } from "./ses-settings.server";

/**
 * Open/click engagement views and the one-year inactivity review (#3707).
 *
 * Engagement is measured per delivery attempt from SES tracked events:
 * `opened_at`/`clicked_at` keep the latest recorded activity of each kind and
 * the counters keep raw event counts. Every metric counts a recipient once
 * per edition, only confirmed deliveries form the denominator, and editions
 * enqueued before tracking was enabled (`tracked = 0`) report as untracked
 * history rather than a measured zero. Test-audience jobs stay out of every
 * production number below.
 *
 * The inactivity review never trusts an edition's nominal `bulletin_date`: a
 * backdated bulletin sent yesterday is a recent delivery, not a year of
 * history. Eligibility runs on the earliest timestamp that actually proved
 * each delivery — `delivered_at`, stamped by the Delivery event or by the
 * first tracked open/click that itself proved delivery, falling back to the
 * recorded `event_at` for rows written before that column existed.
 */

/**
 * Delivered real editions with per-edition tracked engagement. The latest 30
 * real editions are materialized before the recipient join — aggregating the
 * whole recipient history and limiting afterwards would scan every row ever
 * written to show one page.
 */
const EDITION_STATS_SQL = `SELECT j.id AS job_id, DATE_FORMAT(j.bulletin_date, '%Y-%m-%d') AS date,
	j.tracked, j.cnt_delivered AS delivered,
	COALESCE(SUM(r.status = 'delivered' AND r.opened_at IS NOT NULL), 0) AS opened,
	COALESCE(SUM(r.status = 'delivered' AND r.clicked_at IS NOT NULL), 0) AS clicked
	FROM (
		SELECT id, bulletin_date, tracked, cnt_delivered, created_at
		FROM tanah_daily_bulletin_email_job
		WHERE audience = 'real'
		ORDER BY bulletin_date DESC, created_at DESC
		LIMIT 30
	) j
	LEFT JOIN tanah_daily_bulletin_email_recipient r ON r.job_id = j.id
	GROUP BY j.id, j.bulletin_date, j.tracked, j.cnt_delivered, j.created_at
	ORDER BY j.bulletin_date DESC, j.created_at DESC`;

/** Earliest proven delivery instant for the joined attempt row `r`. */
const DELIVERY_EVIDENCE = "COALESCE(r.delivered_at, r.event_at)";

/**
 * The shared inactivity predicate, used verbatim by both the review list and
 * the confirmation recheck so a listed subscriber is confirmed under the same
 * rule: no delivered-but-untracked edition inside the trailing year (an
 * outage there cannot prove inactivity) and no recorded open or click during
 * that year (a tracked content click counts as activity even without opens).
 * An outage can affect engagements on older editions. Its recorded end
 * time also counts as a gap in the trailing year. Untracked deliveries and
 * unresolved attempts with unknown times are treated as inside the window.
 */
const INACTIVITY_FILTER = `
	AND NOT EXISTS (
		SELECT 1 FROM tanah_daily_bulletin_email_recipient ux
		JOIN tanah_daily_bulletin_email_job uj ON uj.id = ux.job_id
		WHERE ux.subscriber_id = s.id AND uj.audience = 'real' AND (
			(ux.status = 'delivered' AND uj.tracked = 0 AND (
				COALESCE(ux.delivered_at, ux.event_at) IS NULL
				OR COALESCE(ux.delivered_at, ux.event_at) >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)))
			OR (ux.status IN ('sending', 'accepted', 'uncertain') AND (
				ux.started_at IS NULL OR ux.started_at >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)))
			OR (ux.status IN ('delivered', 'sending', 'accepted', 'uncertain')
				AND uj.tracking_gap_at >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR))))
	AND NOT EXISTS (
		SELECT 1 FROM tanah_daily_bulletin_email_recipient ax
		JOIN tanah_daily_bulletin_email_job aj ON aj.id = ax.job_id
		WHERE ax.subscriber_id = s.id AND aj.audience = 'real'
			AND (ax.opened_at >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)
				OR ax.clicked_at >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)))`;

/**
 * Eligible subscribers: at least one year of reliable tracked delivery
 * history (earliest proven delivery a full year back), at least one actual
 * tracked delivery inside the trailing year, and no recorded activity
 * during it — measured from delivery, not from signup or cohort membership.
 * A verified rejoin after an admin removal starts a new period of delivery.
 */
const INACTIVITY_TABLES = `
	FROM tanah_daily_bulletin_subscriber s
	JOIN tanah_daily_bulletin_email_recipient r
		ON r.subscriber_id = s.id AND r.status = 'delivered'
		AND (s.admin_action_at IS NULL OR ${DELIVERY_EVIDENCE} >= s.last_event_at)
	JOIN tanah_daily_bulletin_email_job j
		ON j.id = r.job_id AND j.audience = 'real' AND j.tracked = 1`;

const INACTIVITY_GROUP = `
	GROUP BY s.id, s.email
	HAVING MIN(${DELIVERY_EVIDENCE}) <= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)
		AND COALESCE(SUM(${DELIVERY_EVIDENCE} >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)), 0) >= 1`;

const INACTIVITY_LIST_SQL = `SELECT s.id, s.email,
	DATE_FORMAT(MIN(${DELIVERY_EVIDENCE}), '%Y-%m-%d') AS first_tracked_delivery,
	COALESCE(SUM(${DELIVERY_EVIDENCE} >= (UTC_TIMESTAMP(3) - INTERVAL 1 YEAR)), 0) AS tracked_last_year
	${INACTIVITY_TABLES}
	WHERE s.audience = 'real' AND s.consent_status = 'confirmed'
	${INACTIVITY_FILTER}
	${INACTIVITY_GROUP}
	ORDER BY first_tracked_delivery, s.id
	LIMIT 200`;

const INACTIVITY_RECHECK_SQL = `SELECT s.id, s.email
	${INACTIVITY_TABLES}
	WHERE s.id = ? AND s.audience = 'real' AND s.consent_status = 'confirmed'
	${INACTIVITY_FILTER}
	${INACTIVITY_GROUP}`;

type RecipientRequest = {
	date: string;
	audience: "test" | "real";
	q: string;
	delivery:
		| "all"
		| "not-sent"
		| "pending"
		| "delivered"
		| "failed"
		| "uncertain"
		| "suppressed";
	engagement: "all" | "opened" | "clicked" | "no-activity" | "untracked";
	page: number;
	pageSize: number;
};

async function bulletinSchemaSupport(): Promise<{
	engagement: boolean;
	rollout: boolean;
}> {
	const rows = await query<{ table_name: string; column_name: string }>(
		`SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
		 FROM information_schema.COLUMNS
		 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (
				'tanah_daily_bulletin_email_job',
				'tanah_daily_bulletin_email_recipient',
				'tanah_daily_bulletin_email_cohort'
		 )`,
	);
	const columns = new Set(
		rows.map((row) => `${row.table_name}.${row.column_name}`.toLowerCase()),
	);
	return {
		engagement: [
			"tanah_daily_bulletin_email_job.tracked",
			"tanah_daily_bulletin_email_recipient.opened_at",
			"tanah_daily_bulletin_email_recipient.clicked_at",
			"tanah_daily_bulletin_email_recipient.delivered_at",
		].every((key) => columns.has(key)),
		rollout: columns.has("tanah_daily_bulletin_email_cohort.status"),
	};
}

/**
 * Paginated recipient-level delivery and engagement behind the admin session.
 * The edition side of the join is the latest job of the same audience for the
 * selected bulletin date; retained recipient rows supply the immutable address
 * snapshot while current subscriber rows supply subscription/rollout state.
 */
export async function readBulletinEmailRecipients(
	input: RecipientRequest,
): Promise<BulletinRecipientPage> {
	const support = await bulletinSchemaSupport();
	const where = ["s.audience = ?"];
	const params: unknown[] = [input.audience];
	if (input.q) {
		where.push("LOCATE(LOWER(?), LOWER(COALESCE(r.email, s.email))) > 0");
		params.push(input.q);
	}
	const deliverySql: Record<
		"not-sent" | "pending" | "delivered" | "failed" | "uncertain" | "suppressed",
		string
	> = {
		"not-sent": "r.id IS NULL",
		pending: "r.status IN ('queued','sending','accepted')",
		delivered: "r.status = 'delivered'",
		failed: "r.status IN ('failed','bounced','complained')",
		uncertain: "r.status = 'uncertain'",
		suppressed: "r.status = 'suppressed'",
	};
	if (input.delivery !== "all") where.push(deliverySql[input.delivery]);
	const openColumn = support.engagement ? "r.opened_at" : "NULL";
	const clickColumn = support.engagement ? "r.clicked_at" : "NULL";
	const deliveredColumn = support.engagement ? "r.delivered_at" : "NULL";
	if (input.engagement === "opened")
		where.push(
			support.engagement
				? "r.status = 'delivered' AND r.opened_at IS NOT NULL"
				: "1 = 0",
		);
	else if (input.engagement === "clicked")
		where.push(
			support.engagement
				? "r.status = 'delivered' AND r.clicked_at IS NOT NULL"
				: "1 = 0",
		);
	else if (input.engagement === "no-activity")
		where.push(
			support.engagement
				? "j.tracked = 1 AND r.status = 'delivered' AND r.opened_at IS NULL AND r.clicked_at IS NULL"
				: "1 = 0",
		);
	else if (input.engagement === "untracked")
		where.push(
			support.engagement
				? "r.id IS NOT NULL AND j.tracked = 0"
				: "1 = 0",
		);
	const trackedColumn = support.engagement ? "j.tracked" : "NULL";
	const rolloutSelect = support.rollout
		? "c.status AS rollout_status, c.position AS rollout_position, DATE_FORMAT(c.admission_date, '%Y-%m-%d') AS rollout_admission_date"
		: "NULL AS rollout_status, NULL AS rollout_position, NULL AS rollout_admission_date";
	const rolloutJoin = support.rollout
		? "LEFT JOIN tanah_daily_bulletin_email_cohort c ON c.subscriber_id = s.id AND c.cohort = 'original'"
		: "";
	const fromSql = `
		FROM tanah_daily_bulletin_subscriber s
		LEFT JOIN (
			SELECT * FROM (
				SELECT j0.*, ROW_NUMBER() OVER (
					PARTITION BY j0.audience ORDER BY j0.created_at DESC, j0.id DESC
				) AS audience_row
				FROM tanah_daily_bulletin_email_job j0
				WHERE j0.bulletin_date = ?
			) ranked WHERE ranked.audience_row = 1
		) j ON j.audience = s.audience
		LEFT JOIN tanah_daily_bulletin_email_recipient r
			ON r.job_id = j.id AND r.subscriber_id = s.id
		${rolloutJoin}
		WHERE ${where.join(" AND ")}`;
	const totalRow = await queryOne<{ n: number | string }>(
		`SELECT COUNT(*) AS n ${fromSql}`,
		[input.date, ...params],
	);
	const rows = await query<{
		id: number | string;
		email: string;
		audience: "test" | "real";
		consent_status: string;
		rollout_status: "pending" | "admitted" | "excluded" | null;
		rollout_position: number | string | null;
		rollout_admission_date: string | null;
		recipient_email: string | null;
		recipient_status: string | null;
		tracked: number | null;
		started_at: string | null;
		delivered_at: string | null;
		opened_at: string | null;
		clicked_at: string | null;
		last_error: string | null;
	}>(
		`SELECT s.id, s.email, s.audience, s.consent_status,
			${rolloutSelect},
			r.email AS recipient_email, r.status AS recipient_status, ${trackedColumn} AS tracked,
			DATE_FORMAT(r.started_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS started_at,
			DATE_FORMAT(${deliveredColumn}, '%Y-%m-%dT%H:%i:%s.%fZ') AS delivered_at,
			DATE_FORMAT(${openColumn}, '%Y-%m-%dT%H:%i:%s.%fZ') AS opened_at,
			DATE_FORMAT(${clickColumn}, '%Y-%m-%dT%H:%i:%s.%fZ') AS clicked_at,
			r.last_error
		 ${fromSql}
		 ORDER BY s.id
		 LIMIT ? OFFSET ?`,
		[input.date, ...params, input.pageSize, input.page * input.pageSize],
	);
	return {
		rows: rows.map(
			(row): BulletinRecipientRow => ({
				subscriberId: Number(row.id),
				email: row.email,
				audience: row.audience,
				consentStatus: row.consent_status,
				rolloutStatus: row.rollout_status,
				rolloutPosition:
					row.rollout_position === null ? null : Number(row.rollout_position),
				rolloutAdmissionDate: row.rollout_admission_date,
				delivery: row.recipient_email
					? {
							email: row.recipient_email,
							status: row.recipient_status ?? "queued",
							tracked:
								row.tracked === null ? null : Boolean(Number(row.tracked)),
							startedAt: row.started_at,
							deliveredAt: row.delivered_at,
							openedAt: row.opened_at,
							clickedAt: row.clicked_at,
							lastError: row.last_error,
						}
					: null,
			}),
		),
		total: Number(totalRow?.n ?? 0),
		page: input.page,
		pageSize: input.pageSize,
	};
}

/** Aggregate engagement panel; `null` while the engagement schema is absent. */
export async function readEmailEngagementPanel(): Promise<EmailEngagementPanel | null> {
	try {
		const reviewEnabled = loadEmailRuntime()?.trackingEnabled === true;
		const [editions, inactive] = await Promise.all([
			query<{
				job_id: string;
				date: string;
				tracked: number;
				delivered: number | string;
				opened: number | string;
				clicked: number | string;
			}>(EDITION_STATS_SQL),
			reviewEnabled
				? query<{
						id: number;
						email: string;
						first_tracked_delivery: string;
						tracked_last_year: number | string;
					}>(INACTIVITY_LIST_SQL)
				: Promise.resolve([]),
		]);
		return {
			editions: editions.map(
				(row): EmailEditionStats => ({
					jobId: row.job_id,
					date: row.date,
					tracked: Boolean(Number(row.tracked)),
					delivered: Number(row.delivered),
					opened: Number(row.opened),
					clicked: Number(row.clicked),
				}),
			),
			reviewEnabled,
			inactive: inactive.map(
				(row): InactiveSubscriber => ({
					id: Number(row.id),
					email: row.email,
					firstTrackedDelivery: row.first_tracked_delivery,
					trackedLastYear: Number(row.tracked_last_year),
				}),
			),
		};
	} catch (error) {
		if (isMissingEngagementSchema(error)) return null;
		throw error;
	}
}

/**
 * Confirms the admin inactivity unsubscribe for one subscriber (#3707).
 * Eligibility is re-derived under the subscriber lock — the same lock every
 * engagement, bounce, complaint and subscription writer takes before it can
 * commit activity for that subscriber, so a late open or click cancels the
 * action. The local opt-out is the production send gate and keeps the
 * original-list rollout from re-admitting the subscriber. SES UpdateContact
 * replaces topic preferences without a conditional write, so using it here
 * could overwrite a concurrent recipient change or affect other audiences.
 */
export async function confirmInactivityUnsubscribe(
	subscriberId: number,
	actor: string,
): Promise<void> {
	const runtime = loadEmailRuntime();
	if (!runtime) throw new Error("שירות הדיוור טרם הוגדר");
	await transaction(async (connection) => {
		const subscriber = await txQueryOne<{
			consent_status: string;
			admin_action: string | null;
		}>(
			connection,
			"SELECT consent_status, admin_action FROM tanah_daily_bulletin_subscriber WHERE id = ? AND audience = 'real' FOR UPDATE",
			[subscriberId],
		);
		if (!subscriber) throw new Error("המנוי אינו פעיל או שאינו נמצא");
		if (
			subscriber.consent_status === "unsubscribed" &&
			subscriber.admin_action === "inactivity-unsubscribe"
		)
			return;
		if (!runtime.trackingEnabled)
			throw new Error("סקירת חוסר פעילות מושהית כאשר המדידה כבויה");
		if (subscriber.consent_status !== "confirmed")
			throw new Error("המנוי אינו פעיל או שאינו נמצא");
		// First consistent read of this transaction: its snapshot is taken after
		// the subscriber lock above was granted, so it sees every engagement
		// write committed before that moment. A writer that has not passed the
		// shared subscriber lock yet can only land after this decision.
		const eligible = await txQueryOne<{ id: number; email: string }>(
			connection,
			INACTIVITY_RECHECK_SQL,
			[subscriberId],
		);
		if (!eligible)
			throw new Error(
				"המנוי כבר אינו עומד בתנאי ההסרה. נרשמה פעילות או שההיסטוריה אינה מלאה.",
			);
		const removed = await txExecute(
			connection,
			`UPDATE tanah_daily_bulletin_subscriber SET consent_status = 'unsubscribed',
			 last_event_at = UTC_TIMESTAMP(3),
			 admin_action = 'inactivity-unsubscribe', admin_actor = ?, admin_action_at = UTC_TIMESTAMP(3)
			 WHERE id = ? AND consent_status = 'confirmed'`,
			[actor.slice(0, 120), subscriberId],
		);
		if (removed.affectedRows !== 1)
			throw new Error("המנוי אינו פעיל או שאינו נמצא");
	});
}
