import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import { resolveBunCommand } from "./windows-bun.mjs";

const npmPrefix = path.join("C:", "npm");

function lookupWithCandidates(candidates) {
	return () => ({ stdout: `${candidates.join("\r\n")}\r\n` });
}

describe("resolveBunCommand", () => {
	it("returns the POSIX command without probing where", () => {
		assert.equal(
			resolveBunCommand(
				"linux",
				() => {
					throw new Error("where must not run on POSIX");
				},
				() => false,
			),
			"bun",
		);
	});

	it("uses a real exe already on PATH", () => {
		const exe = path.join(npmPrefix, "bun.exe");
		assert.equal(
			resolveBunCommand(
				"win32",
				lookupWithCandidates([path.join(npmPrefix, "bun.cmd"), exe]),
				(candidate) => candidate === exe,
			),
			exe,
		);
	});

	it("finds the npm-global binary beside a cmd shim", () => {
		const shim = path.join(npmPrefix, "bun.cmd");
		const nested = path.join(npmPrefix, "node_modules", "bun", "bin", "bun.exe");
		assert.equal(
			resolveBunCommand(
				"win32",
				lookupWithCandidates([shim]),
				(candidate) => candidate === nested,
			),
			nested,
		);
	});

	it("falls back to the command name when no real exe is discoverable", () => {
		assert.equal(
			resolveBunCommand("win32", lookupWithCandidates([]), () => false),
			"bun",
		);
	});
});
