import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { mergeLcovTexts } from "./merge-lcov.mts";

const UNIT = `TN:
SF:src/server.tsx
FN:10,handler
FNDA:3,handler
DA:1,5
DA:2,5
DA:3,0
BRDA:5,0,0,2
BRDA:5,0,1,0
FNF:1
FNH:1
BRF:2
BRH:1
LF:3
LH:2
end_of_record
`;

const E2E = `TN:
SF:web/admin/src/server.tsx
FN:10,handler
FNDA:0,handler
DA:1,1
DA:2,0
DA:3,2
DA:9,7
BRDA:5,0,0,0
BRDA:5,0,1,4
FNF:1
FNH:0
BRF:2
BRH:1
LF:4
LH:3
end_of_record
TN:
SF:web/admin/src/other.ts
DA:1,1
DA:2,1
LF:2
LH:2
end_of_record
`;

describe("mergeLcovTexts", () => {
	it("unions hit counts per file instead of keeping duplicate SF blocks", () => {
		const out = mergeLcovTexts([UNIT, E2E], "web/admin/");
		const sfs = out.match(/^SF:.+$/gm);
		assert.deepEqual(sfs, [
			"SF:web/admin/src/other.ts",
			"SF:web/admin/src/server.tsx",
		]);
		const serverBlock = out.split("end_of_record")[1];
		assert.ok(serverBlock.includes("LF:4\nLH:4\n"), serverBlock);
		assert.ok(serverBlock.includes("BRF:2\nBRH:2\n"), serverBlock);
		assert.ok(serverBlock.includes("FNDA:3,handler"), serverBlock);
		assert.ok(
			serverBlock.includes("BRDA:5,0,0,2\nBRDA:5,0,1,4\n"),
			serverBlock,
		);
	});

	it("prefixes bare SF:src/ paths and normalizes backslashes", () => {
		const win = "TN:\nSF:src\\lib\\a.ts\nDA:1,1\nLF:1\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts([win], "web/admin/");
		assert.match(out, /^SF:web\/admin\/src\/lib\/a\.ts$/m);
	});

	it("canonicalizes shared-source paths relative to the module root", () => {
		const shared =
			"TN:\nSF:..\\shared\\reading-metrics\\text.ts\nDA:1,1\nLF:1\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts([shared], "web/admin/");
		assert.match(out, /^SF:web\/shared\/reading-metrics\/text\.ts$/m);
	});

	it("trims absolute paths down to the prefix when it appears mid-path", () => {
		const abs =
			"TN:\nSF:/home/runner/work/x/web/admin/src/a.ts\nDA:1,1\nLF:1\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts([abs], "web/admin/");
		assert.match(out, /^SF:web\/admin\/src\/a\.ts$/m);
	});

	it("emits nothing for no inputs", () => {
		assert.equal(mergeLcovTexts([]), "");
	});

	it("relocates absolute SF paths from different runners onto the needle", () => {
		// #1232: mobile E2E coverage is produced on Linux (Android) and macOS
		// (iOS) runners, so the same source file arrives under different roots.
		const linux =
			"TN:\nSF:/home/runner/work/bible-on-site/bible-on-site/app/BibleOnSite/Helpers/AppLinkHelper.cs\nDA:1,3\nDA:2,0\nLF:2\nLH:1\nend_of_record\n";
		const macos =
			"TN:\nSF:/Users/runner/work/bible-on-site/bible-on-site/app/BibleOnSite/Helpers/AppLinkHelper.cs\nDA:1,0\nDA:2,7\nLF:2\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts([linux, macos], undefined, ["app/BibleOnSite/"]);
		const sfs = out.match(/^SF:.+$/gm);
		assert.deepEqual(sfs, ["SF:app/BibleOnSite/Helpers/AppLinkHelper.cs"]);
		assert.ok(out.includes("DA:1,3\nDA:2,7\n"), out);
	});

	it("leaves already-relative SF paths untouched by relocate", () => {
		const rel =
			"TN:\nSF:app/BibleOnSite/Helpers/AppLinkHelper.cs\nDA:1,1\nLF:1\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts([rel], undefined, ["app/BibleOnSite/"]);
		assert.match(out, /^SF:app\/BibleOnSite\/Helpers\/AppLinkHelper\.cs$/m);
	});

	it("restricts an untrusted input to the canonical line universe (#2270)", () => {
		// The e2e app build instruments a far larger universe than the
		// unit/integration report. Only hits on coordinates the canonical
		// layer already declared may merge — never foreign lines or files.
		const out = mergeLcovTexts([UNIT, E2E], "web/admin/", [], new Set([1]));
		assert.deepEqual(out.match(/^SF:.+$/gm), ["SF:web/admin/src/server.tsx"]);
		// Line 3 was uncovered in unit — the e2e hit confirms it. Line 9 is
		// e2e-only enumeration and cannot enter.
		assert.ok(out.includes("DA:1,5\nDA:2,5\nDA:3,2\n"), out);
		assert.ok(!out.includes("DA:9"), out);
		assert.ok(out.includes("LF:3\nLH:3\n"), out);
		// BRDA tuples are per-instrumenter coordinates: even an identical key
		// cannot be trusted to name the same arm, so no e2e arm merges.
		assert.ok(out.includes("BRDA:5,0,0,2\nBRDA:5,0,1,0\n"), out);
		assert.ok(out.includes("BRF:2\nBRH:1\n"), out);
		assert.ok(out.includes("FNDA:3,handler"), out);
	});

	it("keeps the merged universe identical with or without an untrusted input", () => {
		// The invariant the e2e merge needs: denominators and the file set are
		// exactly the canonical layers' — an e2e layer can only raise hits.
		const canonical = mergeLcovTexts([UNIT], "web/admin/");
		const merged = mergeLcovTexts([UNIT, E2E], "web/admin/", [], new Set([1]));
		assert.deepEqual(merged.match(/^SF:.+$/gm), canonical.match(/^SF:.+$/gm));
		const denominators = (s: string) => s.match(/^(?:LF|BRF|FNF):\d+$/gm) ?? [];
		assert.deepEqual(denominators(merged), denominators(canonical));
	});

	it("drops an untrusted file entirely — hits included — when canonical never enumerated it", () => {
		// Pages/*.xaml.cs-style files exist only in the e2e build's universe:
		// keeping their hit lines would report a mostly-uncovered file as 100%.
		const e2eForeign =
			"TN:\nSF:app/BibleOnSite/Pages/ColdPage.xaml.cs\nFN:5,ctor\nFNDA:1,ctor\nDA:5,3\nDA:6,0\nBRDA:7,0,0,1\nFNF:1\nFNH:1\nLF:2\nLH:1\nBRF:1\nBRH:1\nend_of_record\n";
		const unitWarm =
			"TN:\nSF:app/BibleOnSite/Services/Hot.cs\nDA:1,4\nLF:1\nLH:1\nend_of_record\n";
		const out = mergeLcovTexts(
			[unitWarm, e2eForeign],
			undefined,
			["app/BibleOnSite/"],
			new Set([1]),
		);
		assert.deepEqual(out.match(/^SF:.+$/gm), [
			"SF:app/BibleOnSite/Services/Hot.cs",
		]);
	});

	it("never merges untrusted branch arms — equal tuples can name different arms", () => {
		// BRDA block/branch indices are per-instrumenter coordinates. The
		// e2e tuple 20,0,0 may be a different arm than the canonical 20,0,0,
		// so even a matching key must not credit the canonical arm.
		const canonical =
			"TN:\nSF:app/BibleOnSite/Pages/PerekPage.xaml.cs\nDA:20,1\nBRDA:20,0,0,0\nBRDA:20,0,1,0\nLF:1\nLH:1\nBRF:2\nBRH:0\nend_of_record\n";
		const e2e =
			"TN:\nSF:app/BibleOnSite/Pages/PerekPage.xaml.cs\nDA:20,1\nDA:21,0\nBRDA:20,0,0,1\nBRDA:20,0,1,0\nBRDA:30,0,0,9\nLF:2\nLH:1\nBRF:3\nBRH:2\nend_of_record\n";
		const out = mergeLcovTexts(
			[canonical, e2e],
			undefined,
			["app/BibleOnSite/"],
			new Set([1]),
		);
		assert.ok(out.includes("BRDA:20,0,0,0\nBRDA:20,0,1,0\n"), out);
		assert.ok(!out.includes("BRDA:30"), out);
		assert.ok(!out.includes("DA:21"), out);
		assert.ok(out.includes("BRF:2\nBRH:0\n"), out);
	});

	it("confirms function hits only when the untrusted def matches canonical line and name", () => {
		const canonical =
			"TN:\nSF:app/BibleOnSite/MauiProgram.cs\nFN:10,boot\nFN:20,dormant\nFNDA:0,boot\nFNDA:0,dormant\nDA:11,0\nLF:1\nLH:0\nFNF:2\nFNH:0\nend_of_record\n";
		const e2e =
			"TN:\nSF:app/BibleOnSite/MauiProgram.cs\nFN:10,boot\nFN:99,e2eOnly\nFNDA:2,boot\nFNDA:7,e2eOnly\nDA:11,2\nDA:50,4\nLF:2\nLH:2\nFNF:2\nFNH:2\nend_of_record\n";
		const out = mergeLcovTexts(
			[canonical, e2e],
			undefined,
			["app/BibleOnSite/"],
			new Set([1]),
		);
		assert.ok(out.includes("FN:10,boot\nFN:20,dormant\n"), out);
		assert.ok(out.includes("FNDA:2,boot"), out);
		assert.ok(!out.includes("e2eOnly"), out);
		assert.ok(!out.includes("DA:50"), out);
		assert.ok(out.includes("FNF:2\nFNH:1\n"), out);
	});

	it("drops an untrusted function hit whose foreign def sits on a different line", () => {
		// Same name, different FN line — the foreign compilation's "boot"
		// is not provably the canonical "boot", so the hit cannot merge.
		const canonical =
			"TN:\nSF:app/BibleOnSite/MauiProgram.cs\nFN:10,boot\nFNDA:0,boot\nDA:11,0\nLF:1\nLH:0\nFNF:1\nFNH:0\nend_of_record\n";
		const e2e =
			"TN:\nSF:app/BibleOnSite/MauiProgram.cs\nFN:99,boot\nFNDA:2,boot\nDA:11,2\nLF:1\nLH:1\nFNF:1\nFNH:1\nend_of_record\n";
		const out = mergeLcovTexts(
			[canonical, e2e],
			undefined,
			["app/BibleOnSite/"],
			new Set([1]),
		);
		assert.ok(out.includes("FNDA:0,boot"), out);
		assert.ok(out.includes("FNF:1\nFNH:0\n"), out);
		assert.ok(out.includes("DA:11,2"), out);
	});

	it("reports the foreign file blocks an untrusted input enumerated", () => {
		// Dropped blocks lose their hits silently by design — the report
		// surfaces them so an unexpected shape (new virtual chunk, a source
		// the canonical layers stopped measuring) stays visible (#2707).
		const dropped = new Set<string>();
		mergeLcovTexts([UNIT, E2E], "web/admin/", [], new Set([1]), dropped);
		// server.tsx is canonical; other.ts exists only in the untrusted input.
		assert.deepEqual([...dropped], ["web/admin/src/other.ts"]);
	});

	it("reports no foreign files when the untrusted input stays inside the universe", () => {
		const dropped = new Set<string>();
		mergeLcovTexts([UNIT, UNIT], "web/admin/", [], new Set([1]), dropped);
		assert.equal(dropped.size, 0);
	});

	it("is deterministic — identical inputs merge to identical output", () => {
		const first = mergeLcovTexts([UNIT, E2E], "web/admin/", [], new Set([1]));
		const second = mergeLcovTexts([UNIT, E2E], "web/admin/", [], new Set([1]));
		assert.equal(first, second);
	});

	it("fails the CLI when a --require input is missing", () => {
		const script = fileURLToPath(new URL("./merge-lcov.mts", import.meta.url));
		const out = join(mkdtempSync(join(tmpdir(), "lcov-")), "merged.info");
		assert.throws(
			() =>
				execFileSync(
					process.execPath,
					[script, "--out", out, "--require", "does-not-exist/lcov.info"],
					{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
				),
			(error) => {
				const err = error as { status?: number; stderr?: string };
				assert.equal(err.status, 1);
				assert.match(
					String(err.stderr),
					/Required coverage input\(s\) missing:[\s\S]*does-not-exist\/lcov\.info/,
				);
				return true;
			},
		);
	});
});
