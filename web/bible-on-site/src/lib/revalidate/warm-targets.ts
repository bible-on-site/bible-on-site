import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	NEXT_CACHE_IMPLICIT_TAG_ID,
	NEXT_CACHE_SOFT_TAG_MAX_LENGTH,
} from "next/dist/lib/constants";
import { encodeHeaderSafe } from "next/dist/server/lib/encode-header-safe";
import { denormalizePagePath } from "next/dist/shared/lib/page-path/denormalize-page-path";
import { removeTrailingSlash } from "next/dist/shared/lib/router/utils/remove-trailing-slash";
import type { InvalidationWork } from "./queue";

const ROUTE_CACHE_KEY =
	/^(\/route-cache\/(?:APP_PAGE|APP_ROUTE)\/[0-9a-f]{64}\/\$)(\/.*)$/;
const ARTIFACT = "website-isr-warm-targets.json";
const SITEMAP = "/sitemap.xml";
const CANONICAL_ROOTS = new Map([
	["calendar", "לוח"],
	["moadim", "מועדים"],
	["parasha", "פרשה"],
]);
const SOURCE_ROOTS = new Map(
	[...CANONICAL_ROOTS].map(([source, canonical]) => [
		encodeURIComponent(canonical),
		source,
	]),
);

type BuildIndex = {
	version: number;
	tags: string[];
	owners: [prefix: string, sourceRoute: string][];
	entries: [owner: number, suffix: string, tags: number[]][];
};

type RuntimeTarget = {
	cacheKey: string;
	tags: readonly string[];
	sourceRoute?: string;
};

type WarmWork = Pick<InvalidationWork, "tags" | "paths" | "patterns">;

function publicPath(segments: string[]): string | undefined {
	const root = segments[1];
	if (
		root?.startsWith("_") ||
		root?.includes("/") ||
		root === "api" ||
		root === "dev" ||
		segments.slice(1, -1).some((segment) => !segment) ||
		segments.some(
			(segment) =>
				segment === "." || segment === ".." || /[\p{Cc}\\]/u.test(segment),
		)
	) {
		return;
	}
	if (root) segments[1] = CANONICAL_ROOTS.get(root) ?? root;
	return removeTrailingSlash(segments.map(encodeURIComponent).join("/"));
}

/** Return a same-origin public pathname in URL-escaped form. */
export function normalizeWarmTargetPath(path: string): string | undefined {
	if (!path.startsWith("/") || path.startsWith("//") || /[?#\\]/.test(path)) {
		return;
	}
	try {
		const parts = path
			.replace(/%(?![\da-f]{2})/gi, "%25")
			.split("/")
			.map(decodeURIComponent);
		return publicPath(parts);
	} catch {
		return;
	}
}

/** Keep concrete Next invalidation tags across the configured public rewrites. */
export function warmTargetPathAliases(path: string): string[] {
	const canonical = normalizeWarmTargetPath(path);
	if (!canonical) return [path];
	const [, root, ...suffix] = canonical.split("/");
	const source = SOURCE_ROOTS.get(root);
	return source ? [canonical, ["", source, ...suffix].join("/")] : [path];
}

/** Translate the framework's scoped storage key to the exact same URL form. */
export function warmPathFromCacheKey(cacheKey: string): string | undefined {
	const suffix = cacheKey.match(ROUTE_CACHE_KEY)?.[2];
	if (!suffix) return;
	// Next's decoded page key keeps path delimiters escaped. Reverse just
	// those escapes before encoding segments, so quotes and literal percent
	// sequences remain distinct. The framework maps its /index key to /.
	const parts = denormalizePagePath(suffix)
		.split("/")
		.map((part) =>
			part.replace(/%(?:25)?(?:2f|23|3f|5c)/gi, decodeURIComponent),
		);
	return publicPath(parts);
}

type IndexedTarget = {
	path: string;
	tags: readonly string[];
	sourceRoute?: string;
};

class WarmTargets {
	readonly #targetsByKey = new Map<string, IndexedTarget>();
	readonly #paths = new Set<string>();
	readonly #keysByTag = new Map<string, Set<string>>();

	add({ cacheKey, tags, sourceRoute }: RuntimeTarget) {
		const path = warmPathFromCacheKey(cacheKey);
		if (!path) return;
		const previous = this.#targetsByKey.get(cacheKey);
		for (const tag of previous?.tags ?? []) {
			const keys = this.#keysByTag.get(tag);
			keys?.delete(cacheKey);
			if (!keys?.size) this.#keysByTag.delete(tag);
		}
		this.#paths.add(path);
		this.#targetsByKey.set(cacheKey, {
			path,
			tags,
			sourceRoute: sourceRoute ?? previous?.sourceRoute,
		});
		for (const tag of tags) {
			const keys = this.#keysByTag.get(tag) ?? new Set<string>();
			keys.add(cacheKey);
			this.#keysByTag.set(tag, keys);
		}
	}

	has(path: string): boolean {
		const normalized = normalizeWarmTargetPath(path);
		return normalized !== undefined && this.#paths.has(normalized);
	}

	resolve({ tags, paths, patterns }: WarmWork): string[] {
		const targets = new Set<string>();
		for (const path of paths) {
			const normalized = normalizeWarmTargetPath(path);
			if (normalized) targets.add(normalized);
		}
		const selectedTags = tags.map(encodeHeaderSafe);
		for (const { path, type } of patterns) {
			if (path.length > NEXT_CACHE_SOFT_TAG_MAX_LENGTH) continue;
			const base = encodeHeaderSafe(removeTrailingSlash(path));
			selectedTags.push(
				`${NEXT_CACHE_IMPLICIT_TAG_ID}${base.endsWith("/") ? base : `${base}/`}${type}`,
			);
		}
		for (const tag of selectedTags) {
			for (const key of this.#keysByTag.get(tag) ?? []) {
				const target = this.#targetsByKey.get(key);
				if (target) targets.add(target.path);
			}
		}
		const sitemapFirst = targets.delete(SITEMAP);
		return sitemapFirst ? [SITEMAP, ...targets] : [...targets];
	}
}

let index: Promise<WarmTargets> | undefined;
let loaded: WarmTargets | undefined;
const pendingTargets = new Map<string, RuntimeTarget>();

async function loadIndex(): Promise<WarmTargets> {
	const targets = new WarmTargets();
	const filename = join(process.cwd(), ".next", "server", ARTIFACT);
	let data: string | undefined;
	try {
		data = await readFile(filename, "utf8");
	} catch (error) {
		if (
			process.env.WEBSITE_ISR_CHECKPOINT ||
			(error as NodeJS.ErrnoException).code !== "ENOENT"
		) {
			throw error;
		}
	}
	if (data) {
		const build = JSON.parse(data) as BuildIndex;
		if (build.version !== 1) throw new Error("Unsupported ISR target index");
		for (const [owner, suffix, tags] of build.entries) {
			const [prefix, sourceRoute] = build.owners[owner];
			targets.add({
				cacheKey: prefix + suffix,
				sourceRoute,
				tags: tags.map((tag) => build.tags[tag]),
			});
		}
	}
	for (const target of pendingTargets.values()) targets.add(target);
	pendingTargets.clear();
	loaded = targets;
	return targets;
}

function getIndex(): Promise<WarmTargets> {
	index ??= loadIndex().catch((error: unknown) => {
		index = undefined;
		throw error;
	});
	return index;
}

export async function resolveWarmTargets(work: WarmWork): Promise<string[]> {
	return (await getIndex()).resolve(work);
}

export async function isIndexedWarmTarget(path: string): Promise<boolean> {
	return (await getIndex()).has(path);
}

/** Call after Next successfully stores a concrete response on this task. */
export function registerRuntimeWarmTarget(target: RuntimeTarget): void {
	if (loaded) loaded.add(target);
	else pendingTargets.set(target.cacheKey, target);
}
