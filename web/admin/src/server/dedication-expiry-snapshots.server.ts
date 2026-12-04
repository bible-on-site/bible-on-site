import type { PoolConnection } from "mysql2/promise";
import { execute, txExecute, txQuery, txQueryOne } from "./db";
import type { DedicationTargetInput } from "./dedications";
import { isMysqlSchemaMissing } from "./mysql-errors";

export interface DedicationExpirySnapshot {
	id: string;
	targets: DedicationTargetInput[];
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

function effectiveExpiry(
	binding: DedicationBindings,
	target: DedicationTargetInput,
) {
	if (!binding.expiresAt) return target.expiresAt ?? null;
	if (!target.expiresAt || binding.expiresAt < target.expiresAt)
		return binding.expiresAt;
	return target.expiresAt;
}

export function dedicationTargetKey(target: DedicationTargetInput): string {
	return JSON.stringify([
		target.kind,
		target.perekIdLow,
		target.perekIdHigh,
		target.seferId,
		target.helekId,
		target.parashaId,
		target.articleId,
		target.entryId?.trim().toLowerCase(),
	]);
}

/** Preserve original clocks that the post-commit live rows can no longer supply. */
export async function preserveDedicationExpirySnapshots(
	connection: PoolConnection,
	dedicationId: number,
	before: DedicationBindings,
	after: DedicationBindings,
): Promise<void> {
	const current = new Map(
		after.targets.map((target) => [
			dedicationTargetKey(target),
			effectiveExpiry(after, target),
		]),
	);
	const deadlines = new Map<string, DedicationTargetInput[]>();
	for (const target of before.targets) {
		const expiry = effectiveExpiry(before, target);
		if (!expiry || expiry === current.get(dedicationTargetKey(target)))
			continue;
		const targets = deadlines.get(expiry) ?? [];
		targets.push(target);
		deadlines.set(expiry, targets);
	}
	for (const [expiry, targets] of deadlines) {
		await recordSnapshot(connection, dedicationId, expiry, targets);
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
	for (const { id, expiry } of rows) {
		await recordSnapshot(connection, id, expiry, [snapshotTarget]);
	}
	return rows.map(({ id }) => id);
}

export async function completeDedicationExpirySnapshots(
	snapshots: DedicationExpirySnapshot[],
): Promise<void> {
	await execute(
		`DELETE FROM website_dedication_expiry_snapshot
		WHERE id IN (SELECT id FROM JSON_TABLE(?, '$[*]' COLUMNS (id CHAR(36) PATH '$')) ids)`,
		[JSON.stringify(snapshots.map(({ id }) => id))],
	);
}
