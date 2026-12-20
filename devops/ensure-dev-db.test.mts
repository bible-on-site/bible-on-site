import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
	isCheckpointCurrent,
	parseTableTimes,
} from "./dev-db-checkpoint.mts";
import { checkTanahBootstrapped } from "./ensure-dev-db.mts";
import { parseDbUrl } from "./website-mysql.mts";

const require = createRequire(import.meta.url);
const mysql = require("mysql2/promise") as typeof import("mysql2/promise");

const T = "2026-10-24 10:00:00";
const T2 = "2026-10-24 11:00:00";

test("dev tools use verified TLS for RDS and preserve local defaults", () => {
	const remote = parseDbUrl(
		"mysql://user:p%40ss@db.test.rds.amazonaws.com/tanah",
	);
	assert.equal(remote.password, "p@ss");
	assert.equal(remote.ssl?.verifyIdentity, true);
	assert.equal(remote.ssl?.rejectUnauthorized, true);
	const local = parseDbUrl("mysql://localhost:3307");
	assert.equal(local.port, 3307);
	assert.equal(local.user, "root");
	assert.equal(local.database, "tanah-dev");
	assert.equal(local.ssl, undefined);
});

test("checkTanahBootstrapped accepts an initialized article-free database", async () => {
	const originalCreateConnection = mysql.createConnection;
	const queries: string[] = [];
	const fakeConnection = {
		execute: async (sql: string) => {
			queries.push(sql);
			// The regression this guards is an article row count becoming part of
			// the destructive-bootstrap predicate. If it returns, this empty result
			// makes the predicate false and the final assertion fails.
			return sql.includes("tanah_article") ? [[]] : [[{ ok: 1 }]];
		},
		end: async () => {},
	};
	mysql.createConnection = (async () =>
		fakeConnection) as typeof mysql.createConnection;
	try {
		assert.equal(
			await checkTanahBootstrapped("mysql://root:test_123@127.0.0.1/tanah-dev", [
				"tanah_sefer",
				"tanahpedia_entry",
			]),
			true,
		);
		assert.equal(
			queries.some((sql) => sql.includes("tanah_article")),
			false,
		);
	} finally {
		mysql.createConnection = originalCreateConnection;
	}
});

test("isCheckpointCurrent", async (t) => {
	await t.test("returns true when prod matches the recorded checkpoint", () => {
		const stored = new Map([
			["a", T],
			["b", null],
		]);
		assert.equal(isCheckpointCurrent(stored, new Map(stored)), true);
	});

	await t.test("returns false when a prod table advanced", () => {
		const stored = new Map([
			["a", T],
			["b", null],
		]);
		const prod = new Map([
			["a", T2],
			["b", null],
		]);
		assert.equal(isCheckpointCurrent(stored, prod), false);
	});

	await t.test("returns false when prod gained or lost a table", () => {
		const stored = new Map([["a", T]]);
		assert.equal(
			isCheckpointCurrent(
				stored,
				new Map([
					["a", T],
					["b", null],
				]),
			),
			false,
		);
		assert.equal(isCheckpointCurrent(stored, new Map()), false);
	});

	await t.test("returns false when never synced", () => {
		assert.equal(isCheckpointCurrent(new Map(), new Map([["a", T]])), false);
	});

	await t.test("returns false when prod cannot report watermarks", () => {
		// An engine that never sets UPDATE_TIME can't prove freshness —
		// syncing is the safe answer.
		const stored = new Map([
			["a", null],
			["b", null],
		]);
		assert.equal(isCheckpointCurrent(stored, new Map(stored)), false);
	});
});

test("parseTableTimes", async (t) => {
	await t.test("parses tab-separated rows with NULL as null", () => {
		assert.deepEqual(
			parseTableTimes(`a\t${T}\nb\tNULL\nc\t${T2}\n`),
			new Map([
				["a", T],
				["b", null],
				["c", T2],
			]),
		);
	});

	await t.test("skips blank lines and nameless rows", () => {
		// "\tt" has no table name → skipped; "a" has no UPDATE_TIME → null.
		assert.deepEqual(
			parseTableTimes(`\n\tt\na\n\n`),
			new Map([["a", null]]),
		);
	});
});
