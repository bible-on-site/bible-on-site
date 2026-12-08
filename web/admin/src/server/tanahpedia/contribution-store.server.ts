import type { PoolConnection } from "mysql2/promise";
import {
	type Contribution,
	type ContributionListRequest,
	type ContributionPage,
	validateContributionList,
} from "~/lib/tanahpedia/contributions";
import { execute, query, transaction, txExecute, txQueryOne } from "../db";
import { productionRuntime } from "../environment.server";
import { contributionAffectedness } from "./contribution-affectedness.server";
import {
	ensureContributionSubjectTables,
	indexContributionSubjects,
	reconcileContributionSubjectIndex,
} from "./contribution-subjects-store.server";

// DDL is outside transactions: MySQL implicitly commits schema statements.
// IF NOT EXISTS preserves review history across restarts and repeat deployments.
export const CONTRIBUTION_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution (
	id CHAR(36) NOT NULL PRIMARY KEY,
	number BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
	kind VARCHAR(8) NOT NULL,
	state VARCHAR(12) NOT NULL,
	title VARCHAR(255) NOT NULL,
	issue_id CHAR(36) NULL,
	version INT UNSIGNED NOT NULL DEFAULT 1,
	data JSON NOT NULL,
	created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
	KEY idx_contribution_queue (kind, state, number),
	KEY idx_contribution_issue (issue_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const CONTRIBUTION_AGENT_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution_agent (
	id CHAR(36) NOT NULL PRIMARY KEY,
	version INT UNSIGNED NOT NULL DEFAULT 1,
	data JSON NOT NULL,
	created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const CONTRIBUTION_AGENT_BUNDLE_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution_agent_bundle (
	hash CHAR(64) NOT NULL PRIMARY KEY,
	version VARCHAR(100) NOT NULL,
	data JSON NOT NULL,
	created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const ARTICLE_LINK_IMPORT_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_article_link_import (
	proposal_id CHAR(36) NOT NULL PRIMARY KEY,
	contribution_id CHAR(36) NOT NULL,
	article_id INT NOT NULL,
	original JSON NOT NULL,
	created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	KEY idx_article_link_import_pr (contribution_id),
	KEY idx_article_link_import_article (article_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const ARTICLE_LINK_IMPORT_LOCK_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_article_link_import_lock (
	article_id INT NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

export const CONTRIBUTION_AFFECTED_INDEX_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution_affected_index (
	number BIGINT UNSIGNED NOT NULL,
	reference_key VARCHAR(255) NOT NULL,
	is_open BOOLEAN NOT NULL,
	migration_blocked BOOLEAN NOT NULL,
	address_sensitive BOOLEAN NOT NULL,
	forced_refresh BOOLEAN NOT NULL,
	collision_number BIGINT UNSIGNED NULL,
	PRIMARY KEY (number, reference_key),
	KEY idx_contribution_affected_reference (reference_key, is_open, number),
	KEY idx_contribution_affected_flags (is_open, forced_refresh, migration_blocked, collision_number, number),
	CONSTRAINT fk_contribution_affected_number FOREIGN KEY (number) REFERENCES tanahpedia_contribution(number) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const CONTRIBUTION_GENERATION_QUEUE_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution_generation_queue (
	number BIGINT UNSIGNED NOT NULL PRIMARY KEY,
	id CHAR(36) NOT NULL UNIQUE,
	kind VARCHAR(8) NOT NULL,
	provider VARCHAR(16) NOT NULL,
	status VARCHAR(16) NOT NULL,
	lease_expires_at VARCHAR(40) NOT NULL DEFAULT '',
	task VARCHAR(64) NULL,
	bundle_hash VARCHAR(128) NULL,
	bundle_version VARCHAR(100) NULL,
	api_version INT UNSIGNED NULL,
	agent_id VARCHAR(128) NULL,
	evidence_count INT UNSIGNED NOT NULL DEFAULT 0,
	KEY idx_contribution_generation_claim (provider, status, kind, number),
	KEY idx_contribution_generation_expiry (status, lease_expires_at, number),
	CONSTRAINT fk_contribution_generation_number FOREIGN KEY (number) REFERENCES tanahpedia_contribution(number) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const CONTRIBUTION_ISSUE_LINK_SCHEMA = `CREATE TABLE IF NOT EXISTS tanahpedia_contribution_issue_link (
	pr_id CHAR(36) NOT NULL,
	issue_id CHAR(36) NOT NULL,
	PRIMARY KEY (pr_id, issue_id),
	KEY idx_contribution_issue_link_issue (issue_id, pr_id),
	CONSTRAINT fk_contribution_issue_link_pr FOREIGN KEY (pr_id) REFERENCES tanahpedia_contribution(id) ON DELETE CASCADE,
	CONSTRAINT fk_contribution_issue_link_issue FOREIGN KEY (issue_id) REFERENCES tanahpedia_contribution(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

let schemaPromise: Promise<void> | undefined;
let queuePromise: Promise<void> | undefined;

function ensureContributionTables(): Promise<void> {
	schemaPromise ??= (async () => {
		await execute(CONTRIBUTION_SCHEMA);
		await execute(CONTRIBUTION_ISSUE_LINK_SCHEMA);
		await execute(CONTRIBUTION_AGENT_SCHEMA);
		await execute(CONTRIBUTION_AGENT_BUNDLE_SCHEMA);
		await execute(ARTICLE_LINK_IMPORT_SCHEMA);
		await execute(ARTICLE_LINK_IMPORT_LOCK_SCHEMA);
		await ensureContributionSubjectTables();
		await execute(CONTRIBUTION_GENERATION_QUEUE_SCHEMA);
		await execute(CONTRIBUTION_AFFECTED_INDEX_SCHEMA);
	})().catch((error: unknown) => {
		schemaPromise = undefined;
		throw error;
	});
	return schemaPromise;
}

export class ContributionQueueActivationPending extends Error {
	constructor() {
		super(
			"תור ה-PRs ממתין לסיום עדכון מערכת הניהול. אפשר לרענן לאחר סיום העדכון.",
		);
	}
}

export async function ensureContributionSchema(): Promise<void> {
	await ensureContributionTables();
	queuePromise ??= (async () => {
		if (!productionRuntime()) {
			await reconcileContributionSubjectIndex(decode);
			await reconcileContributionGenerationQueue(decode);
			await reconcileContributionAffectedIndex(decode);
			return;
		}
		// The empty kind is reserved for schema metadata. Production has one
		// cutover after the pre-index writers have stopped during deployment.
		const [active] = await query<{ active: number }>(
			"SELECT 1 AS active FROM tanahpedia_contribution_subject_lock WHERE subject_kind = '' AND subject_id = 'queue-v2'",
		);
		if (!active) throw new ContributionQueueActivationPending();
	})().catch((error: unknown) => {
		queuePromise = undefined;
		throw error;
	});
	await queuePromise;
}

export async function activateContributionQueue(): Promise<{ active: true }> {
	await ensureContributionTables();
	await reconcileContributionSubjectIndex(decode);
	await reconcileContributionGenerationQueue(decode);
	await reconcileContributionAffectedIndex(decode);
	await execute(
		"INSERT INTO tanahpedia_contribution_subject_lock (subject_kind, subject_id, open_numbers) VALUES ('', 'queue-v2', JSON_ARRAY()) ON DUPLICATE KEY UPDATE subject_id = subject_id",
	);
	return { active: true };
}

interface ContributionRow {
	id: string;
	number: number;
	kind: Contribution["kind"];
	state: Contribution["state"];
	title: string;
	version: number;
	data: string | Contribution;
}

function decode(row: ContributionRow): Contribution {
	const data: Contribution =
		typeof row.data === "string" ? JSON.parse(row.data) : row.data;
	return {
		...data,
		id: row.id,
		number: Number(row.number),
		kind: row.kind,
		state: row.state,
		title: row.title,
		version: row.version,
	};
}

export async function readContribution(
	conn: PoolConnection,
	id: string,
	lock = false,
): Promise<Contribution> {
	const row = await txQueryOne<ContributionRow>(
		conn,
		`SELECT id, number, kind, state, title, version, data FROM tanahpedia_contribution WHERE id = ?${lock ? " FOR UPDATE" : ""}`,
		[id],
	);
	if (!row) throw new Error("Issue or PR not found");
	return decode(row);
}

export async function syncContributionAffectedIndex(
	conn: PoolConnection,
	item: Contribution,
	options: { created?: boolean } = {},
): Promise<void> {
	if (!options.created)
		await txExecute(
			conn,
			"DELETE FROM tanahpedia_contribution_affected_index WHERE number=?",
			[item.number],
		);
	if (item.kind !== "pr") return;
	const projection = contributionAffectedness(item);
	const references = projection.references.size
		? [...projection.references]
		: [`contribution:${item.number}`];
	const rows = references
		.sort()
		.map((reference) => [
			item.number,
			reference,
			item.state === "open",
			projection.migrationBlocked,
			projection.addressSensitive,
			projection.forcedRefresh,
			projection.collisionNumber,
		]);
	if (rows.length)
		await txExecute(
			conn,
			`INSERT INTO tanahpedia_contribution_affected_index
			(number,reference_key,is_open,migration_blocked,address_sensitive,forced_refresh,collision_number)
			VALUES ${rows.map(() => "(?,?,?,?,?,?,?)").join(",")}`,
			rows.flat(),
		);
}

export async function reconcileContributionAffectedIndex(
	decodeContribution: (row: ContributionRow) => Contribution,
): Promise<void> {
	const rows = await query<ContributionRow>(
		"SELECT id,number,kind,state,title,version,data FROM tanahpedia_contribution ORDER BY number",
	);
	await transaction(async (conn) => {
		await txExecute(conn, "DELETE FROM tanahpedia_contribution_affected_index");
		for (const row of rows)
			await syncContributionAffectedIndex(conn, decodeContribution(row));
	});
}

function generationQueueActive(item: Contribution) {
	return (
		item.state === "open" &&
		item.generation &&
		["queued", "running"].includes(item.generation.status)
	);
}

export async function syncContributionGenerationQueue(
	conn: PoolConnection,
	item: Contribution,
): Promise<void> {
	await txExecute(
		conn,
		"DELETE FROM tanahpedia_contribution_generation_queue WHERE number=?",
		[item.number],
	);
	const job = item.generation;
	if (!job || !generationQueueActive(item)) return;
	const provider = job.provider ?? item.assignee.kind;
	if (provider !== "local_llm" && provider !== "aws_llm") return;
	await txExecute(
		conn,
		`INSERT INTO tanahpedia_contribution_generation_queue
		(number,id,kind,provider,status,lease_expires_at,task,bundle_hash,bundle_version,api_version,agent_id,evidence_count)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		[
			item.number,
			item.id,
			item.kind,
			provider,
			job.status,
			job.leaseExpiresAt ?? "",
			job.task ?? null,
			job.bundleHash ?? null,
			job.bundleVersion ?? null,
			job.apiVersion ?? null,
			job.agentId ??
				("agentId" in item.assignee ? item.assignee.agentId : null) ??
				null,
			item.evidence.length,
		],
	);
}

export async function reconcileContributionGenerationQueue(
	decodeContribution: (row: ContributionRow) => Contribution,
): Promise<void> {
	const rows = await query<ContributionRow>(
		"SELECT id,number,kind,state,title,version,data FROM tanahpedia_contribution ORDER BY number",
	);
	await transaction(async (conn) => {
		await txExecute(
			conn,
			"DELETE FROM tanahpedia_contribution_generation_queue",
		);
		for (const row of rows)
			await syncContributionGenerationQueue(conn, decodeContribution(row));
	});
}

export async function insertContribution(
	conn: PoolConnection,
	item: Contribution,
	options: { historical?: boolean } = {},
): Promise<Contribution> {
	await txExecute(
		conn,
		"INSERT INTO tanahpedia_contribution (id, kind, state, title, issue_id, version, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
		[
			item.id,
			item.kind,
			item.state,
			item.title,
			item.issueId,
			item.version,
			JSON.stringify(item),
		],
	);
	const stored = await readContribution(conn, item.id);
	await indexContributionSubjects(conn, stored, { ...options, created: true });
	await syncContributionGenerationQueue(conn, stored);
	await syncContributionAffectedIndex(conn, stored, { created: true });
	return stored;
}

export async function saveContribution(
	conn: PoolConnection,
	item: Contribution,
): Promise<Contribution> {
	const previousVersion = item.version;
	item.version += 1;
	item.updatedAt = new Date().toISOString();
	const result = await txExecute(
		conn,
		"UPDATE tanahpedia_contribution SET state = ?, title = ?, version = ?, data = ? WHERE id = ? AND version = ?",
		[
			item.state,
			item.title,
			item.version,
			JSON.stringify(item),
			item.id,
			previousVersion,
		],
	);
	if (result.affectedRows !== 1)
		throw new Error("The issue or PR changed. Reload before retrying.");
	await indexContributionSubjects(conn, item);
	await syncContributionGenerationQueue(conn, item);
	await syncContributionAffectedIndex(conn, item);
	return item;
}

export async function indexContributionIssueLink(
	conn: PoolConnection,
	prId: string,
	issueId: string,
): Promise<void> {
	await txExecute(
		conn,
		"INSERT INTO tanahpedia_contribution_issue_link (pr_id, issue_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE pr_id = pr_id",
		[prId, issueId],
	);
}

export async function listContributions(
	raw: ContributionListRequest = {},
): Promise<ContributionPage> {
	await ensureContributionSchema();
	const input = validateContributionList(raw),
		where: string[] = [],
		bodyFilters: string[] = [],
		values: (string | number)[] = [];
	if (input.kind) {
		where.push("kind = ?");
		values.push(input.kind);
	}
	const subjectFilterIndex = where.length;
	const subjectRows =
		"SELECT number FROM tanahpedia_contribution_subject_index WHERE subject_kind = ? AND subject_id = ?";
	if (input.subject) {
		where.push(["number IN (", subjectRows, ")"].join(""));
		values.push(input.subject.kind, input.subject.id);
	}
	if (input.assignee) {
		bodyFilters.push("JSON_UNQUOTE(JSON_EXTRACT(data, '$.assignee.kind')) = ?");
		values.push(input.assignee);
	}
	if (input.q) {
		bodyFilters.push(
			"LOCATE(LOWER(?), LOWER(CONCAT_WS(' ', title, number, JSON_UNQUOTE(JSON_EXTRACT(data, '$.description')), JSON_UNQUOTE(JSON_EXTRACT(data, '$.author.name')), JSON_UNQUOTE(JSON_EXTRACT(data, '$.assignee.name')), JSON_UNQUOTE(JSON_EXTRACT(data, '$.assignee.id')), REPLACE(JSON_UNQUOTE(JSON_EXTRACT(data, '$.assignee.kind')), '_', ' '), CASE JSON_UNQUOTE(JSON_EXTRACT(data, '$.assignee.kind')) WHEN 'unassigned' THEN 'ללא שיוך' WHEN 'human' THEN 'עורך אנושי' ELSE '' END))) > 0",
		);
		values.push(input.q);
	}
	const bodyFilter = bodyFilters.join(" AND ");
	const bodyFilterIndex = where.length;
	if (bodyFilter) where.push(bodyFilter);
	if (input.relatedTo) {
		where.push(
			"(id = ? OR issue_id = ? OR id = (SELECT issue_id FROM tanahpedia_contribution related WHERE related.id = ?)" +
				" OR id IN (SELECT pr_id FROM tanahpedia_contribution_issue_link WHERE issue_id = ?)" +
				" OR id IN (SELECT issue_id FROM tanahpedia_contribution_issue_link WHERE pr_id = ?))",
		);
		values.push(
			input.relatedTo,
			input.relatedTo,
			input.relatedTo,
			input.relatedTo,
			input.relatedTo,
		);
	}
	const base = where.length ? where.join(" AND ") : "1 = 1";
	const [totals] = await query<{ open: number; closed: number; all: number }>(
		`SELECT COALESCE(SUM(state = 'open'),0) AS open, COALESCE(SUM(state <> 'open'),0) AS closed, COUNT(*) AS \`all\` FROM tanahpedia_contribution WHERE ${base}`,
		[...values],
	);
	const [global] = await query<{ issues: number; prs: number }>(
		"SELECT COALESCE(SUM(kind = 'issue' AND state = 'open'),0) AS issues, COALESCE(SUM(kind = 'pr' AND state = 'open'),0) AS prs FROM tanahpedia_contribution",
	);
	if (bodyFilter) {
		// Keep the JSON reads off the table alias whose values MySQL sorts.
		where[bodyFilterIndex] = `(SELECT ${bodyFilter}
			 FROM tanahpedia_contribution AS body
			 WHERE body.number = candidate.number LIMIT 1)`;
	}
	if (input.state && input.state !== "all") {
		const open = input.state === "open";
		where.push(open ? "state = 'open'" : "state <> 'open'");
		if (input.subject) {
			where[subjectFilterIndex] = [
				"number IN (",
				subjectRows,
				open ? " AND is_open = TRUE)" : " AND is_open = FALSE)",
			].join("");
		}
	}
	if (input.before) {
		where.push("number < ?");
		values.push(input.before);
	}
	// The bounded derived table sorts narrow keys before reading contribution JSON.
	const rows = await query<ContributionRow>(
		`SELECT c.id, c.number, c.kind, c.state, c.title, c.version, c.data
		 FROM (
			 SELECT number FROM tanahpedia_contribution AS candidate
			 WHERE ${where.length ? where.join(" AND ") : "1 = 1"}
			 ORDER BY number DESC LIMIT 101
		 ) AS page
		 JOIN tanahpedia_contribution AS c ON c.number = page.number`,
		values,
	);
	// The outer join has no ORDER BY, so restore the bounded page order here.
	rows.sort((a, b) => Number(b.number) - Number(a.number));
	const items = rows.slice(0, 100).map(decode);
	return {
		items,
		nextCursor: rows.length > 100 ? items[items.length - 1].number : null,
		counts: {
			issues: Number(global.issues),
			prs: Number(global.prs),
			open: Number(totals.open),
			closed: Number(totals.closed),
			all: Number(totals.all),
		},
	};
}

export async function withContributions<T>(
	fn: (conn: PoolConnection) => Promise<T>,
): Promise<T> {
	await ensureContributionSchema();
	return transaction(fn);
}
