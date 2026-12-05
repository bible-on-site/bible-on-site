import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import NextConstants from "next/dist/lib/constants.js";
import { standaloneAppDir } from "./standalone-app-dir.mjs";

const { NEXT_CACHE_TAGS_HEADER, NEXT_META_SUFFIX } = NextConstants;
const FILE_NAME = "website-isr-warm-targets.json";
const ROUTE_CACHE_KEY =
	/^(\/route-cache\/(?:APP_PAGE|APP_ROUTE)\/[0-9a-f]{64}\/\$)(\/.*)$/;

function intern(value, ids, values) {
	const existing = ids.get(value);
	if (existing !== undefined) return existing;
	const id = values.length;
	ids.set(value, id);
	values.push(value);
	return id;
}

/** Collect the metadata emitted by Next's App Router prerender pass once. */
export async function buildWarmTargetIndex(serverDir) {
	const app = join(serverDir, "app");
	const files = (await readdir(app, { recursive: true, withFileTypes: true }))
		.filter((entry) => entry.isFile() && entry.name.endsWith(NEXT_META_SUFFIX))
		.map((entry) => join(entry.parentPath, entry.name))
		.sort();
	const tags = [];
	const owners = [];
	const entries = [];
	const tagIds = new Map();
	const ownerIds = new Map();

	for (let offset = 0; offset < files.length; offset += 64) {
		const metadata = await Promise.all(
			files
				.slice(offset, offset + 64)
				.map(async (file) => JSON.parse(await readFile(file, "utf8"))),
		);
		for (const entry of metadata) {
			const route = entry.routeCache;
			if (route?.isFallback !== false) continue;
			const match = route.key?.match(ROUTE_CACHE_KEY);
			const sourceRoute = route.owner?.sourceRoute;
			if (!match || typeof sourceRoute !== "string") continue;

			const [, prefix, suffix] = match;
			const owner = ownerIds.get(prefix) ?? owners.length;
			if (!ownerIds.has(prefix)) {
				ownerIds.set(prefix, owner);
				owners.push([prefix, sourceRoute]);
			}
			const header = entry.headers?.[NEXT_CACHE_TAGS_HEADER];
			const tagNumbers =
				typeof header === "string"
					? [...new Set(header.split(",").filter(Boolean))].map((tag) =>
							intern(tag, tagIds, tags),
						)
					: [];
			entries.push([owner, suffix, tagNumbers]);
		}
	}

	return { version: 1, tags, owners, entries };
}

async function writeWarmTargetIndex(root) {
	const serverDir = join(root, ".next", "server");
	const filename = join(serverDir, FILE_NAME);
	const index = await buildWarmTargetIndex(serverDir);
	await writeFile(filename, JSON.stringify(index));
	await copyFile(
		filename,
		join(standaloneAppDir(root), ".next", "server", FILE_NAME),
	);
	console.log(`Indexed ${index.entries.length} ISR warm targets`);
}

const filename = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === filename) {
	await writeWarmTargetIndex(resolve(dirname(filename), ".."));
}
