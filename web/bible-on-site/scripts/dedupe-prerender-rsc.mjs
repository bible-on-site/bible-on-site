import { existsSync } from "node:fs";
import {
	link,
	lstat,
	readFile,
	readdir,
	rm,
	symlink,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { standaloneAppDir } from "./standalone-app-dir.mjs";

const IO_CONCURRENCY = 32;

async function collectCandidates(serverAppDir) {
	const candidates = [];
	const pending = [serverAppDir];
	while (pending.length > 0) {
		const batch = pending.splice(0, IO_CONCURRENCY);
		await Promise.all(
			batch.map(async (dir) => {
				for (const entry of await readdir(dir, { withFileTypes: true })) {
					const entryPath = path.join(dir, entry.name);
					if (entry.isDirectory()) {
						pending.push(entryPath);
						continue;
					}
					if (
						!entry.isFile() ||
						!entry.name.endsWith(".rsc") ||
						entry.name.endsWith(".segment.rsc")
					) {
						continue;
					}
					candidates.push({
						sourcePath: entryPath,
						duplicatePath: `${entryPath.slice(0, -".rsc".length)}.segments/_full.segment.rsc`,
					});
				}
			}),
		);
	}
	return candidates;
}

async function sameBytes(sourcePath, duplicatePath) {
	const [source, duplicate] = await Promise.all([
		readFile(sourcePath),
		readFile(duplicatePath),
	]);
	return source.length === duplicate.length && source.equals(duplicate);
}

async function replaceWithLink(sourcePath, duplicatePath) {
	await rm(duplicatePath);
	if (process.platform === "win32") {
		await link(sourcePath, duplicatePath);
		return;
	}
	await symlink(`../${path.basename(sourcePath)}`, duplicatePath);
}

async function processCandidate(candidate, result) {
	if (!existsSync(candidate.duplicatePath)) return;
	result.checked += 1;
	const duplicateStat = await lstat(candidate.duplicatePath);
	if (
		duplicateStat.isSymbolicLink() ||
		(process.platform === "win32" && !duplicateStat.isFile())
	) {
		result.alreadyLinked += 1;
		return;
	}
	const sourceStat = await lstat(candidate.sourcePath);
	if (sourceStat.size !== duplicateStat.size) return;
	if (!(await sameBytes(candidate.sourcePath, candidate.duplicatePath))) return;
	result.bytes += duplicateStat.size;
	await replaceWithLink(candidate.sourcePath, candidate.duplicatePath);
	result.deduped += 1;
}

export async function dedupePrerenderRsc(serverAppDir) {
	const result = { checked: 0, deduped: 0, alreadyLinked: 0, bytes: 0 };
	const candidates = await collectCandidates(serverAppDir);
	let next = 0;
	await Promise.all(
		Array.from({ length: IO_CONCURRENCY }, async () => {
			while (next < candidates.length) {
				const candidate = candidates[next];
				next += 1;
				await processCandidate(candidate, result);
			}
		}),
	);
	return result;
}

export async function dedupeBuildOutputs(packageRoot) {
	const roots = [path.join(packageRoot, ".next", "server", "app")];
	const appDir = standaloneAppDir(packageRoot);
	roots.push(path.join(appDir, ".next", "server", "app"));
	const results = [];
	for (const root of roots.filter((root) => existsSync(root))) {
		results.push({ root, ...(await dedupePrerenderRsc(root)) });
	}
	return results;
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
	const packageRoot = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		"..",
	);
	for (const result of await dedupeBuildOutputs(packageRoot)) {
		console.log(
			`dedupe-prerender-rsc: ${result.deduped}/${result.checked} duplicates linked in ${result.root}; saved ${result.bytes} bytes`,
		);
	}
}
