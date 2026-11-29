/**
 * @jest-environment node
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

it("checks a real PDF without any filesystem write permission", () => {
	const dir = join(tmpdir(), `calendar-pdf-check-${randomUUID()}`);
	// tsx namespaces its cache by effective uid where available and by username
	// otherwise. Grant exactly that cache directory; the artifact directory stays
	// outside it, so a real PDF write remains permission-denied.
	const tsxOwner = process.geteuid ? process.geteuid() : userInfo().username;
	const tsxCacheDir = join(tmpdir(), `tsx-${tsxOwner}`);
	const result = spawnSync(
		process.execPath,
		[
			"--permission",
			"--allow-fs-read=*",
			"--allow-child-process",
			"--allow-worker",
			`--allow-fs-write=${tsxCacheDir}`,
			"--import",
			"tsx",
			"scripts/generate-calendar-pdfs.mts",
			"--check",
			"--sample",
			"1",
			"--render-key",
			"month:578512",
			"--dir",
			dir,
		],
		{
			cwd: process.cwd(),
			encoding: "utf8",
			timeout: 60_000,
		},
	);
	if (result.error || result.status !== 0) {
		throw new Error(result.stderr, { cause: result.error });
	}
	const report = JSON.parse(result.stdout.trim());
	expect(report.mode).toBe("check");
	expect(report.sampleSmokeOnly).toBe(1);
	expect(report.sampleMismatched).toEqual([]);
	expect(existsSync(dir)).toBe(false);
}, 65_000);
