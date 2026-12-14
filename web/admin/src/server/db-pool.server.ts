import "@tanstack/react-start/server-only";
import type { Pool } from "mysql2/promise";

const POOL = Symbol.for("tanah.admin.mysql.pool");
const globals = globalThis as typeof globalThis & { [POOL]?: Pool };

export function shareProductionPool(createPool: () => Pool): Pool {
	// Nitro's boot plugin and TanStack's SSR bundle each include this module.
	globals[POOL] ??= createPool();
	return globals[POOL];
}

export async function closeProductionPool(): Promise<void> {
	const pool = globals[POOL];
	delete globals[POOL];
	await pool?.end();
}
