import type { PoolConnection } from "mysql2/promise";
import { execute, transaction, txExecute, txQuery, txQueryOne } from "./db";
import type { DedicationTargetInput } from "./dedications";
import { isMysqlSchemaMissing } from "./mysql-errors";

export interface DedicationExpirySnapshot {
	id: string;
	expiresAt: string;
	targets: DedicationTargetInput[];
}

export interface DedicationExpiryReceipt {
	expiresAt: string;
	scopeKey: string;
}

// The API also writes this table. A snapshot must survive deletion of the
// dedication and its links, so there is deliberately no foreign key.
let schemaReady: Promise<void> | undefined;
export function ensureDedicationExpirySnapshots(): Promise<void> {
	schemaReady ??= (async () => {
		await execute(`CREATE TABLE IF NOT EXISTS website_dedication_expiry_snapshot (
		id CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
		dedication_id INT NOT NULL,
		expires_at DATETIME NOT NULL,
		targets JSON NOT NULL,
		INDEX dedication_expiry_snapshot_dedication (dedication_id, expires_at),
		INDEX dedication_expiry_snapshot_deadline (expires_at)
	) ENGINE=InnoDB`);
		await execute(`CREATE TABLE IF NOT EXISTS website_dedication_expiry_receipt (
			dedication_id INT NOT NULL,
			expires_at DATETIME NOT NULL,
			scope_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
			PRIMARY KEY (dedication_id, expires_at, scope_key)
		) ENGINE=InnoDB`);
	})().catch((error: unknown) => {
		schemaReady = undefined;
		throw error;
	});
	return schemaReady;
}

interface DedicationBindings {
	expiresAt: string | null;
	targets: DedicationTargetInput[];
}

export function effectiveDedicationExpiry(
	expiresAt: string | null,
	target: DedicationTargetInput,
) {
	if (!expiresAt) return target.expiresAt ?? null;
	if (!target.expiresAt || expiresAt < target.expiresAt) return expiresAt;
	return target.expiresAt;
}

export function dedicationTargetKey(target: DedicationTargetInput): string {
	switch (target.kind) {
		case "perek":
			return `perek:${target.perekIdLow}:${target.perekIdHigh}`;
		case "sefer":
			return `sefer:${target.seferId}`;
		case "helek":
			return `helek:${target.helekId}`;
		case "parasha":
			return `parasha:${target.parashaId}`;
		case "article":
			return `article:${target.articleId}`;
		case "entry":
			return `entry:${target.entryId?.trim().toLowerCase()}`;
		case "masora":
			return "masora";
	}
}

export function expiryReceiptKey(expiresAt: string, scopeKey: string): string {
	return `${expiresAt}|${scopeKey}`;
}

export function readDedicationExpiryReceipts(
	connection: PoolConnection,
	id: number,
): Promise<DedicationExpiryReceipt[]> {
	return txQuery<DedicationExpiryReceipt>(
		connection,
		`SELECT
		CAST(expires_at AS CHAR) AS expiresAt, scope_key AS scopeKey
		FROM website_dedication_expiry_receipt WHERE dedication_id = ?`,
		[id],
	);
}

function changedDeadlines(
	from: DedicationBindings,
	to: DedicationBindings,
): Map<string, DedicationTargetInput[]> {
	const current = new Map(
		to.targets.map((target) => [
			dedicationTargetKey(target),
			effectiveDedicationExpiry(to.expiresAt, target),
		]),
	);
	const deadlines = new Map<string, DedicationTargetInput[]>();
	for (const target of from.targets) {
		const expiry = effectiveDedicationExpiry(from.expiresAt, target);
		if (!expiry || expiry === current.get(dedicationTargetKey(target)))
			continue;
		const targets = deadlines.get(expiry) ?? [];
		targets.push(target);
		deadlines.set(expiry, targets);
	}
	return deadlines;
}

/** Preserve changed old deadlines and register newly introduced future clocks. */
export async function preserveDedicationExpirySnapshots(
	connection: PoolConnection,
	dedicationId: number,
	before: DedicationBindings,
	after: DedicationBindings,
): Promise<void> {
	const removed = changedDeadlines(before, after);
	const introduced = changedDeadlines(after, before);
	const delivered = removed.size
		? await readDedicationExpiryReceipts(connection, dedicationId)
		: [];
	const acknowledged = new Set(
		delivered.map(({ expiresAt, scopeKey }) =>
			expiryReceiptKey(expiresAt, scopeKey),
		),
	);
	for (const [expiry, targets] of removed) {
		const outstanding = targets.filter(
			(target) =>
				!acknowledged.has(
					expiryReceiptKey(expiry, dedicationTargetKey(target)),
				),
		);
		if (outstanding.length)
			await recordSnapshot(connection, dedicationId, expiry, outstanding);
	}
	for (const [expiry, targets] of introduced) {
		// A newly authored past date is an ordinary queued edit. Only the
		// database's current clock can safely distinguish a new future deadline.
		await txExecute(
			connection,
			`INSERT INTO website_dedication_expiry_snapshot
			(id, dedication_id, expires_at, targets)
			SELECT ?, ?, ?, ? WHERE CAST(? AS DATETIME) > UTC_TIMESTAMP()`,
			[
				crypto.randomUUID(),
				dedicationId,
				expiry,
				JSON.stringify(targets),
				expiry,
			],
		);
	}
}

async function recordSnapshot(
	connection: PoolConnection,
	dedicationId: number,
	expiry: string,
	targets: DedicationTargetInput[],
): Promise<void> {
	await txExecute(
		connection,
		`INSERT INTO website_dedication_expiry_snapshot
		(id, dedication_id, expires_at, targets) VALUES (?, ?, ?, ?)`,
		[crypto.randomUUID(), dedicationId, expiry, JSON.stringify(targets)],
	);
}

/** Keep failed scheduler work independently of subsequent edits to its live rows. */
export async function retainFailedDedicationExpiries(
	dedicationId: number,
	deadlines: ReadonlyMap<string, DedicationTargetInput[]>,
): Promise<void> {
	if (!deadlines.size) return;
	await transaction(async (connection) => {
		for (const [expiry, targets] of deadlines)
			await recordSnapshot(connection, dedicationId, expiry, targets);
	});
}

/** Keep expiry obligations that deletion will cascade off the live target. */
export async function preserveDeletedDedicationTarget(
	connection: PoolConnection,
	target:
		| { kind: "article"; articleId: number }
		| { kind: "entry"; entryId: string },
): Promise<number[]> {
	// An exclusive parent lock prevents new FK links between the read and cascade.
	const exists =
		target.kind === "article"
			? await txQueryOne<{ id: number }>(
					connection,
					"SELECT id FROM tanah_article WHERE id = ? FOR UPDATE",
					[target.articleId],
				)
			: await txQueryOne<{ id: string }>(
					connection,
					"SELECT id FROM tanahpedia_entry WHERE id = ? FOR UPDATE",
					[target.entryId],
				);
	if (!exists) return [];
	type ExpiryRow = { id: number; expiry: string };
	let rows: ExpiryRow[];
	try {
		rows =
			target.kind === "article"
				? await txQuery<ExpiryRow>(
						connection,
						`SELECT d.id,
				CAST(COALESCE(LEAST(d.expires_at, link.expires_at), d.expires_at, link.expires_at) AS CHAR) AS expiry
				FROM tanah_article_dedication link JOIN tanah_dedication d ON d.id = link.dedication_id
				WHERE link.article_id = ? AND (d.expires_at IS NOT NULL OR link.expires_at IS NOT NULL)`,
						[target.articleId],
					)
				: await txQuery<ExpiryRow>(
						connection,
						`SELECT d.id,
				CAST(COALESCE(LEAST(d.expires_at, link.expires_at), d.expires_at, link.expires_at) AS CHAR) AS expiry
				FROM tanahpedia_entry_dedication link JOIN tanah_dedication d ON d.id = link.dedication_id
				WHERE link.entry_id = ? AND (d.expires_at IS NOT NULL OR link.expires_at IS NOT NULL)`,
						[target.entryId],
					);
	} catch (error) {
		if (
			!isMysqlSchemaMissing(error, {
				codes: ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"],
				errnos: [1146, 1054],
			})
		)
			throw error;
		// Older schemas without this link or expiry column had no clock to keep.
		return [];
	}

	const snapshotTarget =
		target.kind === "entry"
			? { ...target, entryId: String(exists.id) }
			: target;
	const outstanding = [];
	const scopeKey = dedicationTargetKey(snapshotTarget);
	for (const { id, expiry } of rows) {
		const delivered = await txQuery<unknown>(
			connection,
			`SELECT 1
			FROM website_dedication_expiry_receipt
			WHERE dedication_id = ? AND expires_at = ? AND scope_key = ?`,
			[id, expiry, scopeKey],
		);
		if (delivered.length > 0) continue;
		await recordSnapshot(connection, id, expiry, [snapshotTarget]);
		outstanding.push(id);
	}
	return outstanding;
}

export async function acknowledgeDedicationExpiry(
	dedicationId: number,
	receipts: DedicationExpiryReceipt[],
	snapshots: DedicationExpirySnapshot[],
): Promise<void> {
	await transaction(async (connection) => {
		if (receipts.length > 0) {
			await txExecute(
				connection,
				`INSERT IGNORE INTO website_dedication_expiry_receipt
				(dedication_id, expires_at, scope_key)
				SELECT ?, item.expires_at, item.scope_key
				FROM JSON_TABLE(?, '$[*]' COLUMNS (
					expires_at DATETIME PATH '$.expiresAt',
					scope_key VARCHAR(96) PATH '$.scopeKey'
				)) item`,
				[dedicationId, JSON.stringify(receipts)],
			);
		}
		if (snapshots.length > 0) {
			await txExecute(
				connection,
				`DELETE FROM website_dedication_expiry_snapshot
				WHERE id IN (SELECT id FROM JSON_TABLE(?, '$[*]' COLUMNS (id CHAR(36) PATH '$')) ids)`,
				[JSON.stringify(snapshots.map(({ id }) => id))],
			);
		}
	});
}
