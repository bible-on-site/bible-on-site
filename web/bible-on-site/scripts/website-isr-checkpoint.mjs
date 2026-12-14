import mysql from "mysql2/promise";
import { parseDbUrl } from "../src/lib/db-config.ts";

if (!process.env.DB_URL) throw new Error("DB_URL is required");

const connection = await mysql.createConnection(parseDbUrl(process.env.DB_URL));
try {
	// Match the queue's database clock and retain its full precision. Capture
	// this before the dump, so content saved during packaging stays pending.
	const [[{ checkpoint }]] = await connection.query(
		"SELECT DATE_FORMAT(UTC_TIMESTAMP(6), '%Y-%m-%dT%H:%i:%s.%fZ') AS checkpoint",
	);
	process.stdout.write(`checkpoint=${checkpoint}\n`);
} finally {
	await connection.end();
}
