import type { PoolConnection } from "mysql2/promise";
import type {
	ContributionSubject,
	ContributionSubjectKey,
} from "~/lib/tanahpedia/contribution-subjects";
import type { Contribution } from "~/lib/tanahpedia/contributions";
import {
	execute,
	query,
	transaction,
	txExecute,
	txQuery,
	txQueryOne,
} from "../db";
import {
	loadContributionSubjects,
	oneContributionSubjectGroup,
} from "./contribution-subjects.server";

const INDEX_SCHEMA =
	"CREATE TABLE IF NOT EXISTS tanahpedia_contribution_subject_index (" +
	"number BIGINT UNSIGNED NOT NULL, subject_kind VARCHAR(16) NOT NULL, subject_id VARCHAR(255) NOT NULL, " +
	"label VARCHAR(255) NOT NULL, is_open BOOLEAN NOT NULL, source_version INT UNSIGNED NOT NULL, " +
	"subject_snapshot JSON NULL, " +
	"PRIMARY KEY (number, subject_kind, subject_id), " +
	"KEY idx_contribution_subject_queue (subject_kind, subject_id, is_open, number), " +
	"CONSTRAINT fk_contribution_subject_number FOREIGN KEY (number) REFERENCES tanahpedia_contribution(number) ON DELETE CASCADE" +
	") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const LOCK_SCHEMA =
	"CREATE TABLE IF NOT EXISTS tanahpedia_contribution_subject_lock (" +
	"subject_kind VARCHAR(16) NOT NULL, subject_id VARCHAR(255) NOT NULL, open_numbers JSON NOT NULL, PRIMARY KEY (subject_kind, subject_id)" +
	") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const BATCH_SIZE = 50;

interface ProjectionRow extends ContributionSubject {
	isOpen: number;
}

export class ContributionSubjectConflict extends Error {
	constructor(
		readonly subject: ContributionSubjectKey,
		readonly contributionNumber: number,
	) {
		super(
			"כבר פתוח PR #" +
				contributionNumber +
				" עבור מושא השינוי. אפשר להוסיף אליו עבודה תואמת.",
		);
		this.name = "ContributionSubjectConflict";
	}
}

function key(subject: ContributionSubjectKey) {
	return [subject.kind, subject.id].join(":");
}

async function lockSubject(
	conn: PoolConnection,
	subject: ContributionSubjectKey,
) {
	// The row remains available to serialize future claim/release transactions.
	await txExecute(
		conn,
		"INSERT INTO tanahpedia_contribution_subject_lock (subject_kind, subject_id, open_numbers) VALUES (?, ?, JSON_ARRAY()) ON DUPLICATE KEY UPDATE subject_id = subject_id",
		[subject.kind, subject.id],
	);
}

export async function openSubjectContributions(
	conn: PoolConnection,
	subject: ContributionSubjectKey,
) {
	const rows = await txQuery<
		Pick<Contribution, "id" | "number" | "title" | "version">
	>(
		conn,
		"SELECT c.id, c.number, c.title, c.version FROM tanahpedia_contribution_subject_index s JOIN tanahpedia_contribution c ON c.number = s.number WHERE s.subject_kind = ? AND s.subject_id = ? AND s.is_open = TRUE AND c.state = 'open' ORDER BY s.number LIMIT 2",
		[subject.kind, subject.id],
	);
	return rows.map((row) => ({ ...row, number: Number(row.number) }));
}

async function setSubjectClaim(
	conn: PoolConnection,
	subject: ContributionSubjectKey,
	number: number,
	open: boolean,
	historical: boolean,
) {
	// Only the exact mutex row is locked. A locking range query on an
	// empty projection could make unrelated inserts contend on one gap.
	const current = await txQueryOne<{ openNumbers: number[] | string }>(
		conn,
		"SELECT open_numbers AS openNumbers FROM tanahpedia_contribution_subject_lock WHERE subject_kind = ? AND subject_id = ? FOR UPDATE",
		[subject.kind, subject.id],
	);
	if (!current) throw new Error("Missing contribution subject lock");
	const numbers: number[] =
		typeof current.openNumbers === "string"
			? JSON.parse(current.openNumbers)
			: current.openNumbers;
	const present = numbers.includes(number);
	if (present === open) return;
	if (open && !historical && numbers.length > 0)
		throw new ContributionSubjectConflict(subject, numbers[0]);
	const next = open
		? [...numbers, number].sort((a, b) => a - b)
		: numbers.filter((entry) => entry !== number);
	await txExecute(
		conn,
		"UPDATE tanahpedia_contribution_subject_lock SET open_numbers = ? WHERE subject_kind = ? AND subject_id = ?",
		[JSON.stringify(next), subject.kind, subject.id],
	);
}

async function readPreviousSubjects(
	conn: PoolConnection,
	number: number,
): Promise<ProjectionRow[]> {
	// Acquire the existing PR's exact marker before reading it. An old PR may
	// have no marker yet; upsert avoids a shared locking read of an empty gap.
	await txExecute(
		conn,
		"INSERT INTO tanahpedia_contribution_subject_index (number, subject_kind, subject_id, label, is_open, source_version, subject_snapshot) VALUES (?, '', '', '', FALSE, 0, JSON_ARRAY()) ON DUPLICATE KEY UPDATE source_version = source_version",
		[number],
	);
	const marker = await txQueryOne<{ snapshot: ProjectionRow[] | string }>(
		conn,
		"SELECT subject_snapshot AS snapshot FROM tanahpedia_contribution_subject_index WHERE number = ? AND subject_kind = '' AND subject_id = '' FOR UPDATE",
		[number],
	);
	if (!marker)
		throw new Error("Missing contribution subject projection marker");
	return typeof marker.snapshot === "string"
		? JSON.parse(marker.snapshot)
		: marker.snapshot;
}

/**
 * Index changes in the same transaction as the PR. New open subjects acquire
 * a claim. Pre-existing duplicate and multi-object PRs keep their claims so
 * migration never closes or rewrites proposals.
 */
export async function indexContributionSubjects(
	conn: PoolConnection,
	item: Contribution,
	options: { historical?: boolean; created?: boolean } = {},
) {
	if (item.kind !== "pr") return;
	const previous = options.created
		? []
		: await readPreviousSubjects(conn, item.number);
	const derived = await loadContributionSubjects(conn, item);
	const subjects = derived.length > 0 ? derived : previous;
	const open = item.state === "open";
	if (options.created && open && !oneContributionSubjectGroup(subjects)) {
		throw new Error("כל PR חדש יכול לשנות מושא אחד בלבד");
	}
	const existing = new Map(previous.map((subject) => [key(subject), subject]));
	const sameSubjects =
		subjects.length === previous.length &&
		subjects.every((subject) => {
			const old = existing.get(key(subject));
			return old?.label === subject.label && Boolean(old.isOpen) === open;
		});
	if (!sameSubjects) {
		const existingOpen = new Set(
			previous.filter((subject) => subject.isOpen).map(key),
		);
		const newClaims = open
			? subjects.filter((subject) => !existingOpen.has(key(subject)))
			: [];
		if (
			!options.historical &&
			newClaims.length > 0 &&
			!oneContributionSubjectGroup(subjects)
		) {
			throw new Error("כל PR חדש יכול לשנות מושא אחד בלבד");
		}
		const locks = new Map(
			[...previous, ...subjects].map((subject) => [key(subject), subject]),
		);
		for (const [, subject] of [...locks].sort(([a], [b]) => a.localeCompare(b)))
			await lockSubject(conn, subject);
		const active = new Set(open ? subjects.map(key) : []);
		for (const subject of previous) {
			if (subject.isOpen && !active.has(key(subject)))
				await setSubjectClaim(
					conn,
					subject,
					item.number,
					false,
					Boolean(options.historical),
				);
		}
		if (open) {
			for (const subject of subjects)
				await setSubjectClaim(
					conn,
					subject,
					item.number,
					true,
					Boolean(options.historical),
				);
		}
		for (const subject of previous) {
			await txExecute(
				conn,
				"DELETE FROM tanahpedia_contribution_subject_index WHERE number = ? AND subject_kind = ? AND subject_id = ?",
				[item.number, subject.kind, subject.id],
			);
		}
		for (const subject of subjects) {
			await txExecute(
				conn,
				"INSERT INTO tanahpedia_contribution_subject_index (number, subject_kind, subject_id, label, is_open, source_version) VALUES (?, ?, ?, ?, ?, ?)",
				[
					item.number,
					subject.kind,
					subject.id,
					subject.label.slice(0, 255),
					open,
					item.version,
				],
			);
		}
	}
	// The exact marker records the prior slots and the source version, even
	// for held or legacy empty PRs.
	const snapshot = JSON.stringify(
		subjects.map(({ kind, id, label }) => ({
			kind,
			id,
			label: label.slice(0, 255),
			isOpen: Number(open),
		})),
	);
	await txExecute(
		conn,
		"INSERT INTO tanahpedia_contribution_subject_index (number, subject_kind, subject_id, label, is_open, source_version, subject_snapshot) VALUES (?, '', '', '', FALSE, ?, ?) ON DUPLICATE KEY UPDATE source_version = ?, subject_snapshot = ?",
		[item.number, item.version, snapshot, item.version, snapshot],
	);
}

type IndexSourceRow = Pick<
	Contribution,
	"id" | "number" | "kind" | "state" | "title" | "version"
> & { data: string | Contribution };

export async function ensureContributionSubjectTables() {
	await execute(INDEX_SCHEMA);
	await execute(LOCK_SCHEMA);
}

export async function reconcileContributionSubjectIndex(
	decode: (row: IndexSourceRow) => Contribution,
) {
	let after = 0;
	for (;;) {
		const candidates = await query<{ number: number }>(
			"SELECT c.number FROM tanahpedia_contribution c LEFT JOIN tanahpedia_contribution_subject_index s ON s.number = c.number AND s.subject_kind = '' AND s.subject_id = '' WHERE c.kind = 'pr' AND c.number > ? AND (s.number IS NULL OR s.source_version <> c.version) ORDER BY c.number LIMIT ?",
			[after, BATCH_SIZE],
		);
		if (candidates.length === 0) return;
		const numbers = candidates.map((candidate) => Number(candidate.number));
		for (const number of numbers) {
			// Release this PR and its subject locks before waiting for the next PR.
			await transaction(async (conn) => {
				const row = await txQueryOne<IndexSourceRow>(
					conn,
					"SELECT id, number, kind, state, title, version, data FROM tanahpedia_contribution WHERE number = ? FOR UPDATE",
					[number],
				);
				if (row)
					await indexContributionSubjects(conn, decode(row), {
						historical: true,
					});
			});
		}
		after = numbers[numbers.length - 1];
	}
}

export async function prepareContributionSubjectIndex(
	decode: (row: IndexSourceRow) => Contribution,
) {
	await ensureContributionSubjectTables();
	await reconcileContributionSubjectIndex(decode);
}

export async function searchContributionSubjects(input: {
	q: string;
	kind?: ContributionSubject["kind"];
	selected?: ContributionSubjectKey;
}): Promise<ContributionSubject[]> {
	const { q, kind, selected } = input;
	if (!selected && q.length < 2) return [];
	const filters: string[] = ["subject_kind <> ''"];
	const params: string[] = [];
	if (selected) {
		filters.push("subject_kind = ? AND subject_id = ?");
		params.push(selected.kind, selected.id);
	} else if (kind) {
		filters.push("subject_kind = ?");
		params.push(kind);
	}

	// Resolve names only for indexed subjects. The newest proposal supplies
	// a fallback for proposed addresses and objects removed from live data.
	const candidates =
		"SELECT s.subject_kind AS kind, s.subject_id AS id, " +
		"COALESCE(NULLIF(a.name, ''), NULLIF(e.title, ''), NULLIF(t.name, ''), s.label) AS label, " +
		"matched.has_open, matched.number FROM " +
		"(SELECT subject_kind, subject_id, MAX(number) AS number, MAX(is_open) AS has_open " +
		"FROM tanahpedia_contribution_subject_index WHERE " +
		filters.join(" AND ") +
		" GROUP BY subject_kind, subject_id) matched " +
		"JOIN tanahpedia_contribution_subject_index s ON s.number = matched.number " +
		"AND s.subject_kind = matched.subject_kind AND s.subject_id = matched.subject_id " +
		"LEFT JOIN tanah_article a ON s.subject_kind = 'article' AND a.id = " +
		"CAST(CASE WHEN s.subject_kind = 'article' THEN s.subject_id END AS UNSIGNED) " +
		"LEFT JOIN tanahpedia_entry e ON s.subject_kind = 'entry' AND e.id = s.subject_id " +
		"LEFT JOIN tanahpedia_entity t ON s.subject_kind = 'entity' AND t.id = s.subject_id";
	const matchName = selected
		? ""
		: " WHERE (LOCATE(LOWER(?), LOWER(candidate.label)) > 0 OR candidate.id = ?)";
	if (!selected) params.push(q, q);
	return query<ContributionSubject>(
		"SELECT candidate.kind, candidate.id, LEFT(candidate.label, 255) AS label " +
			"FROM (" +
			candidates +
			") candidate" +
			matchName +
			" ORDER BY candidate.has_open DESC, candidate.number DESC, candidate.kind, candidate.id LIMIT 20",
		params,
	);
}
