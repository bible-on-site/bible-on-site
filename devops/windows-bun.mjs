/**
 * Resolves Bun's real Windows executable without a shell. npm-global installs
 * expose bun.cmd on PATH while the PE binary lives beside it under
 * node_modules/bun/bin; direct CreateProcess execution cannot use the .cmd shim.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export function resolveBunCommand(
	platform = process.platform,
	lookup = (command) => spawnSync("where", [command], { encoding: "utf8" }),
	fileExists = existsSync,
) {
	if (platform !== "win32") return "bun";
	const lookupResult = lookup("bun");
	const candidates = (lookupResult.stdout ?? "")
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	return (
		candidates
			.flatMap((candidate) => [
				candidate,
				path.join(path.dirname(candidate), "node_modules", "bun", "bin", "bun.exe"),
			])
			.find((candidate) => /\.exe$/i.test(candidate) && fileExists(candidate)) ??
		"bun"
	);
}
