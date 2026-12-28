import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	freshestMtimeMs,
	parseDays,
	scanStaleAvds,
	sweepAvds,
	sweepCargoIncremental,
	sweepTemp,
} from "./machine-hygiene.mts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

function fixture(): string {
	return mkdtempSync(join(tmpdir(), "machine-hygiene-test-"));
}

function touch(path: string, ageMs: number): void {
	const time = new Date(NOW - ageMs);
	utimesSync(path, time, time);
}

function writeAged(path: string, ageMs: number): void {
	writeFileSync(path, "x");
	touch(path, ageMs);
}

describe("parseDays", () => {
	it("falls back on missing, non-numeric and negative input", () => {
		assert.equal(parseDays(undefined, 3), 3);
		assert.equal(parseDays("abc", 3), 3);
		assert.equal(parseDays("-2", 3), 3);
		assert.equal(parseDays("5", 3), 5);
	});
});

describe("sweepTemp", () => {
	it("removes entries older than the gate and keeps fresh ones", () => {
		const dir = fixture();
		try {
			writeAged(join(dir, "old-scratch.txt"), 3 * DAY);
			mkdirSync(join(dir, "old-dir"));
			writeFileSync(join(dir, "old-dir", "payload.bin"), "x");
			touch(join(dir, "old-dir"), 2 * DAY);
			writeAged(join(dir, "fresh.txt"), 60 * 1000);

			const result = sweepTemp(dir, DAY, NOW, true);
			assert.equal(result.scanned, 2);
			assert.equal(result.removed, 2);
			assert.ok(!existsSync(join(dir, "old-scratch.txt")));
			assert.ok(!existsSync(join(dir, "old-dir")));
			assert.ok(existsSync(join(dir, "fresh.txt")));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("dry-run reports without deleting", () => {
		const dir = fixture();
		try {
			writeAged(join(dir, "old.txt"), 3 * DAY);
			const result = sweepTemp(dir, DAY, NOW, false);
			assert.equal(result.removed, 1);
			assert.ok(existsSync(join(dir, "old.txt")));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("sweepCargoIncremental", () => {
	it("sweeps stale incremental subdirs across profiles only", () => {
		const dir = fixture();
		try {
			const inc = join(dir, "debug", "incremental");
			mkdirSync(join(inc, "stale-crate"), { recursive: true });
			writeFileSync(join(inc, "stale-crate", "bin.o"), "x");
			mkdirSync(join(inc, "fresh-crate"));
			touch(join(inc, "stale-crate"), 5 * DAY);
			touch(join(inc, "fresh-crate"), 1000);
			const relInc = join(dir, "release", "incremental");
			mkdirSync(join(relInc, "stale-rel"), { recursive: true });
			touch(join(relInc, "stale-rel"), 4 * DAY);
			mkdirSync(join(dir, "debug", "deps"), { recursive: true });

			const result = sweepCargoIncremental(dir, 3 * DAY, NOW, true);
			assert.equal(result.removed, 2);
			assert.ok(!existsSync(join(inc, "stale-crate")));
			assert.ok(!existsSync(join(relInc, "stale-rel")));
			assert.ok(existsSync(join(inc, "fresh-crate")));
			assert.ok(existsSync(join(dir, "debug", "deps")));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("scanStaleAvds", () => {
	it("measures idleness from the freshest top-level file, not the dir", () => {
		const dir = fixture();
		try {
			const avd = join(dir, "bos_test.avd");
			mkdirSync(avd);
			writeAged(join(avd, "userdata-qemu.img.qcow2"), 60 * 1000);
			touch(avd, 30 * DAY); // dir mtime lies — the disk file is hot

			const stale = scanStaleAvds(dir, 7 * DAY, NOW);
			assert.equal(stale.length, 0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("flags fully-idle AVDs", () => {
		const dir = fixture();
		try {
			const avd = join(dir, "bos_old.avd");
			mkdirSync(avd);
			writeAged(join(avd, "userdata-qemu.img.qcow2"), 10 * DAY);
			touch(avd, 10 * DAY);

			const stale = scanStaleAvds(dir, 7 * DAY, NOW);
			assert.equal(stale.length, 1);
			assert.equal(stale[0].name, "bos_old.avd");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("sweepAvds", () => {
	it("removes the stale avd and its ini, keeps fresh ones", () => {
		const dir = fixture();
		try {
			const oldAvd = join(dir, "bos_old.avd");
			mkdirSync(oldAvd);
			writeAged(join(oldAvd, "userdata-qemu.img.qcow2"), 10 * DAY);
			touch(oldAvd, 10 * DAY);
			writeAged(join(dir, "bos_old.ini"), 10 * DAY);
			const freshAvd = join(dir, "bos_new.avd");
			mkdirSync(freshAvd);
			writeAged(join(freshAvd, "userdata-qemu.img.qcow2"), 1000);
			writeAged(join(dir, "bos_new.ini"), 1000);

			const result = sweepAvds(dir, 7 * DAY, NOW, true);
			assert.equal(result.removed, 1);
			assert.ok(!existsSync(oldAvd));
			assert.ok(!existsSync(join(dir, "bos_old.ini")));
			assert.ok(existsSync(freshAvd));
			assert.ok(existsSync(join(dir, "bos_new.ini")));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
