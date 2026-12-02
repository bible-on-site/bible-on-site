import mysql from "mysql2/promise";
import { resolveMysqlUrl } from "./db-config";
import { databaseConnectionOptions } from "./db-tls.server";
import { productionRuntime } from "./environment.server";

const POOL = Symbol.for("tanah.admin.mysql.pool");
const globals = globalThis as typeof globalThis & { [POOL]?: mysql.Pool };

function createPool(): mysql.Pool {
	return mysql.createPool({
		...databaseConnectionOptions(new URL(resolveMysqlUrl())),
		waitForConnections: true,
		connectionLimit: 10,
		queueLimit: 0,
	});
}

function resolvePool(): mysql.Pool {
	if (!productionRuntime()) return createPool();
	// Nitro's boot plugin and TanStack's SSR bundle each include this module.
	globals[POOL] ??= createPool();
	return globals[POOL];
}

export const pool = resolvePool();

export async function query<T>(sql: string, params?: unknown[]): Promise<T[]> {
	// nosemgrep: javascript.lang.security.audit.db.formatted-sql-string -- sql is always a parameterized literal from callers
	// biome-ignore lint/suspicious/noExplicitAny: mysql2 v3.17 narrowed QueryValues; unknown[] is not assignable to QueryValues
	const [rows] = await pool.execute(sql, (params ?? []) as any);
	return rows as T[];
}

export async function queryOne<T>(
	sql: string,
	params?: unknown[],
): Promise<T | null> {
	const rows = await query<T>(sql, params);
	return rows[0] ?? null;
}

export async function execute(
	sql: string,
	params?: unknown[],
): Promise<mysql.ResultSetHeader> {
	// nosemgrep: javascript.lang.security.audit.db.formatted-sql-string -- sql is always a parameterized literal from callers
	// biome-ignore lint/suspicious/noExplicitAny: mysql2 v3.17 narrowed QueryValues; unknown[] is not assignable to QueryValues
	const [result] = await pool.execute(sql, (params ?? []) as any);
	return result as mysql.ResultSetHeader;
}

/** Runs `fn` inside a MySQL transaction on a dedicated pooled connection. */
export async function transaction<T>(
	fn: (conn: mysql.PoolConnection) => Promise<T>,
): Promise<T> {
	const conn = await pool.getConnection();
	try {
		await conn.beginTransaction();
		const result = await fn(conn);
		await conn.commit();
		return result;
	} catch (err) {
		await conn.rollback();
		throw err;
	} finally {
		conn.release();
	}
}

/** `query` variant bound to a transaction connection. */
export async function txQuery<T>(
	conn: mysql.PoolConnection,
	sql: string,
	params?: unknown[],
): Promise<T[]> {
	// biome-ignore lint/suspicious/noExplicitAny: mysql2 v3.17 narrowed QueryValues; unknown[] is not assignable to QueryValues
	const [rows] = await conn.execute(sql, (params ?? []) as any); // nosemgrep: javascript.lang.security.audit.db.formatted-sql-string -- sql is always a parameterized literal from callers
	return rows as T[];
}

/** `queryOne` variant bound to a transaction connection. */
export async function txQueryOne<T>(
	conn: mysql.PoolConnection,
	sql: string,
	params?: unknown[],
): Promise<T | null> {
	const rows = await txQuery<T>(conn, sql, params);
	return rows[0] ?? null;
}

/** `execute` variant bound to a transaction connection. */
export async function txExecute(
	conn: mysql.PoolConnection,
	sql: string,
	params?: unknown[],
): Promise<mysql.ResultSetHeader> {
	// biome-ignore lint/suspicious/noExplicitAny: mysql2 v3.17 narrowed QueryValues; unknown[] is not assignable to QueryValues
	const [result] = await conn.execute(sql, (params ?? []) as any); // nosemgrep: javascript.lang.security.audit.db.formatted-sql-string -- sql is always a parameterized literal from callers
	return result as mysql.ResultSetHeader;
}
