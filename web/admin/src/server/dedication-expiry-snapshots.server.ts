import type { PoolConnection } from "mysql2/promise";
import { execute, txExecute } from "./db";
import type { DedicationTargetInput } from "./dedications";

export interface DedicationExpirySnapshot {
	id: string;
	targets: DedicationTargetInput[];
}

// The API also writes this table. A snapshot must survive deletion of the
// dedication and its links, so there is deliberately no foreign key.
let schemaReady: Promise<void> | undefined;
export function ensureDedicationExpirySnapshots(): Promise<void> {
	schemaReady ??=
		execute(`CREATE TABLE IF NOT EXISTS website_dedication_expiry_snapshot (
		id CHAR(36) CHARACTER SET ascii NOT NULL PRIMARY KEY,
		dedication_id INT NOT NULL,
		expires_at DATETIME NOT NULL,
		targets JSON NOT NULL,
		INDEX dedication_expiry_snapshot_dedication (dedication_id, expires_at),
		INDEX dedication_expiry_snapshot_deadline (expires_at)
	) ENGINE=InnoDB`).then(
			() => undefined,
			(error: unknown) => {
				schemaReady = undefined;
				throw error;
			},
		);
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
		await txExecute(
			connection,
			`INSERT INTO website_dedication_expiry_snapshot
			(id, dedication_id, expires_at, targets) VALUES (?, ?, ?, ?)`,
			[crypto.randomUUID(), dedicationId, expiry, JSON.stringify(targets)],
		);
	}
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
