/** Toggle the flip-book dependency, safely restoring registry files for npm mode. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	findLocalReactPackage,
	localReactManifest,
} from "./copy-local-flip-book.mjs";
import { prepareDevDependencies } from "./predev-deps.mjs";

const projectDirectory = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
export const NPM_VERSION = "0.0.0-alpha.133"; // Update this when upgrading

export function restorationMarker(projectRoot) {
	return path.join(projectRoot, ".flip-book-was-local");
}

function localReactRef(projectRoot, current, fileReference) {
	const selected = fileReference ?? current;
	if (
		selected?.startsWith("file:") &&
		localReactManifest(
			path.resolve(projectRoot, selected.slice("file:".length)),
		)
	)
		return selected;
	if (fileReference)
		throw new Error(
			`Cannot restore missing local flip-book package at ${fileReference}. Run bun run flip-book:local or bun run flip-book:npm.`,
		);
	const react = findLocalReactPackage(projectRoot);
	if (!react)
		throw new Error(
			"Local flip-book package is missing. Check out doradsoft/flip-book beside bible-on-site.",
		);
	return `file:${path.relative(projectRoot, react).split(path.sep).join("/")}`;
}

export function toggleFlipBookDependency(
	mode,
	{
		projectRoot = projectDirectory,
		env = process.env,
		run,
		fileReference,
		forCommit = false,
	} = {},
) {
	if (!["local", "npm", "check"].includes(mode)) {
		throw new Error("Usage: node toggle-flip-book-dep.mjs <local|npm|check>");
	}
	const pkgPath = path.join(projectRoot, "package.json");
	const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
	const current = pkg.dependencies?.["html-flip-book-react"];
	if (mode === "check") {
		if (current?.startsWith("file:")) {
			throw new Error(
				"❌ html-flip-book-react is set to local. Run: bun run flip-book:npm",
			);
		}
		return;
	}
	const target =
		mode === "local"
			? localReactRef(projectRoot, current, fileReference)
			: NPM_VERSION;
	if (current !== target) {
		pkg.dependencies["html-flip-book-react"] = target;
		fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`);
		console.log(`html-flip-book-react switched to ${mode}: ${target}`);
	} else {
		console.log(`html-flip-book-react already set to ${mode} (${target})`);
	}
	if (mode === "npm") {
		// A local copied build deliberately leaves package.json pinned to npm.
		// Restore its files even when that pin/version has not changed, and
		// override an inherited local opt-in for the install's postinstall hook.
		prepareDevDependencies(projectRoot, {
			env: { ...env, USE_LOCAL_FLIP_BOOK: "0" },
			run,
		});
	} else if (current !== target) {
		console.log("Run: bun install");
	}
	// An explicit choice supersedes any restoration left by a failed commit.
	if (!forCommit) fs.rmSync(restorationMarker(projectRoot), { force: true });
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try {
		toggleFlipBookDependency(process.argv[2]);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
