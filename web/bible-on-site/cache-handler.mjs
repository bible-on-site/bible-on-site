// Preserve the logical cache keys and seed promotion while mapping filenames
// that Windows cannot represent and restoring published ISR tag expirations.
import NextConstants from "next/dist/lib/constants.js";
import FileSystemCacheModule from "next/dist/server/lib/incremental-cache/file-system-cache.js";
import TagsManifestModule from "next/dist/server/lib/incremental-cache/tags-manifest.external.js";

const { tagsManifest } = TagsManifestModule;
const { NEXT_CACHE_TAGS_HEADER, NEXT_META_SUFFIX } = NextConstants;
const MAX_TRACKED_HTML_READS = 64;
const READ_WARNING_INTERVAL_MS = 60_000;
const publishedTags = new Map();
let appliedPublication = 0n;
let lastReadWarning = -Infinity;

function expirePublishedTags(tags, _publishedAt, id) {
	const version = BigInt(id);
	if (version <= appliedPublication) return;
	// A task expires pre-existing entries when it observes the committed
	// publication. Use the same local clock as Next's cache timestamps.
	const expired = performance.timeOrigin + performance.now();
	for (const tag of tags) {
		publishedTags.set(tag, { id, version, expired });
		tagsManifest.set(tag, { ...tagsManifest.get(tag), expired });
	}
	appliedPublication = version;
}

function isHtml(kind) {
	return kind === "APP_PAGE" || kind === "PAGES";
}

function warnPublicationReadUnavailable() {
	const now = performance.now();
	if (now - lastReadWarning < READ_WARNING_INTERVAL_MS) return;
	lastReadWarning = now;
	console.warn(
		"Website ISR publication check unavailable. Using locally known expirations for cached HTML.",
	);
}

function latestTagPublication(headers, lastModified = -Infinity) {
	const tags = headers?.[NEXT_CACHE_TAGS_HEADER];
	if (typeof tags !== "string") return;
	let latest;
	for (const tag of tags.split(",")) {
		const publication = publishedTags.get(tag);
		if (
			publication &&
			publication.expired > lastModified &&
			(!latest || publication.version > latest.version)
		) {
			latest = publication;
		}
	}
	return latest;
}

const FileSystemCache = [
	FileSystemCacheModule.default,
	FileSystemCacheModule.default?.default,
	FileSystemCacheModule.FileSystemCache,
	FileSystemCacheModule,
].find((candidate) => typeof candidate === "function");

// Unicode and interior spaces are valid filenames and are used by Next's
// existing build seeds. Encode "%" too so a literal "%22" slug cannot alias a quote.
const UNSAFE_CHAR = /["*:<>?\\|%]/;
// Next adds suffixes before getFilePath. Keep those suffixes literal so Next
// can still replace .html with .meta and .segments for ancillary files.
const WINDOWS_RESERVED_BASENAME =
	/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i;
const textEncoder = new TextEncoder();
const toPercent = (byte) =>
	`%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
const encodeBytes = (text) =>
	[...textEncoder.encode(text)].map(toPercent).join("");

const encodeSegment = (segment, preservePercent = false) => {
	if (segment === "." || segment === "..") return encodeBytes(segment);
	const reserved = segment.match(WINDOWS_RESERVED_BASENAME)?.[0] ?? "";
	let encoded = "";
	let offset = 0;
	for (const char of segment) {
		const trailingDotOrSpace =
			offset + char.length === segment.length && (char === "." || char === " ");
		encoded +=
			offset < reserved.length ||
			char.codePointAt(0) < 32 ||
			(UNSAFE_CHAR.test(char) && !(preservePercent && char === "%")) ||
			trailingDotOrSpace
				? encodeBytes(char)
				: char;
		offset += char.length;
	}
	return encoded;
};

const encodePath = (key, preservePercent) =>
	key
		.split("/")
		.map((segment) => encodeSegment(segment, preservePercent))
		.join("/");

export const filesystemSafeCacheKey = (key) => encodePath(key, false);

export default class FilesystemSafeCacheHandler extends FileSystemCache {
	#htmlReads = new Map();

	async get(key, ctx) {
		const refresh = globalThis.bibleOnSiteRefreshCachePublications;
		const strict = Boolean(refresh && isHtml(ctx.kind));
		const pending = refresh?.(expirePublishedTags, strict);
		if (pending) {
			// When the ledger is unavailable, retain cache availability for
			// entries that have no locally known expiry. Next still blocks
			// on every already observed publication.
			if (strict) await pending.catch(warnPublicationReadUnavailable);
			else await pending;
		}
		const version = appliedPublication;
		// Next's filesystem cache turns a matched hard-expired tag (including
		// implicit path tags) into a miss, so its ResponseCache waits for HTML.
		const cached = await super.get(key, ctx);
		if (strict) {
			const regeneration =
				!cached &&
				globalThis.bibleOnSiteRecordISRCacheEvent &&
				publishedTags.size > 0
					? await this.#readExpiredHtml(key, ctx.kind)
					: undefined;
			this.#htmlReads.delete(key);
			if (this.#htmlReads.size === MAX_TRACKED_HTML_READS) {
				this.#htmlReads.delete(this.#htmlReads.keys().next().value);
			}
			this.#htmlReads.set(key, { version, regeneration });
		}
		return cached;
	}

	async set(key, data, ctx) {
		const read = this.#htmlReads.get(key);
		const refresh = globalThis.bibleOnSiteRefreshCachePublications;
		this.#htmlReads.delete(key);
		if (refresh && isHtml(data?.kind)) {
			// A render started before a publication may gather old data. Verify
			// it cannot overwrite the cache with a newer timestamp after commit.
			try {
				await refresh(expirePublishedTags, true);
			} catch {
				// Next can return the completed render, but its freshness is
				// unverified and must not become the subsequent cached response.
				return;
			}
			const publication = latestTagPublication(data.headers);
			if (publication && (!read || publication.version > read.version)) return;
			if (
				publication?.expired >
				Math.floor(performance.timeOrigin + performance.now())
			) {
				// Next writes a whole-millisecond timestamp. A replacement in
				// the same millisecond must be newer than the fractional expiry.
				await new Promise((resolve) => setTimeout(resolve, 1));
				const laterPublication = latestTagPublication(data.headers);
				if (
					laterPublication &&
					(!read || laterPublication.version > read.version)
				)
					return;
			}
		}

		await super.set(key, data, ctx);
		const regeneration = read?.regeneration;
		if (regeneration && isHtml(data?.kind)) {
			globalThis.bibleOnSiteRecordISRCacheEvent?.({
				cacheKey: key,
				kind: data.kind,
				elapsedMs: performance.now() - regeneration.startedAt,
				publicationId: regeneration.id,
			});
		}
	}

	async #readExpiredHtml(key, kind) {
		// The framework deliberately hides expired entries. Inspect only the
		// metadata of a known slot for attribution, never its rendered body.
		const memory = FileSystemCache.memoryCache?.get(key);
		let headers = memory?.value?.headers;
		let lastModified = memory?.lastModified;
		if (!memory) {
			const marker = key.indexOf("/$/");
			const seed =
				marker !== -1 &&
				!this.fs.existsSync(this.getFilePath(`${key}.html`, kind));
			const readKey = seed ? key.slice(marker + 2) : key;
			try {
				const meta = JSON.parse(
					await this.fs.readFile(
						this.getFilePath(`${readKey}${NEXT_META_SUFFIX}`, kind),
						"utf8",
					),
				);
				if (seed && meta.routeCache?.key !== key) return;
				headers = meta.headers;
				lastModified =
					meta.routeCacheLastModified ??
					(
						await this.fs.stat(this.getFilePath(`${readKey}.html`, kind))
					).mtime.getTime();
			} catch {
				return;
			}
		}
		if (lastModified === undefined) return;
		const publication = latestTagPublication(headers, lastModified);
		if (publication)
			return { id: publication.id, startedAt: performance.now() };
	}

	getFilePath(key, kind) {
		// Immutable build seeds already contain literal percent-encoded params.
		// Scoped mutable entries escape percent to keep quote/literal-percent
		// keys distinct; their logical identity stays owned by Next.
		const legacyResponseSeed =
			["APP_PAGE", "APP_ROUTE", "PAGES"].includes(kind) &&
			!key.startsWith("/route-cache/");
		return super.getFilePath(encodePath(key, legacyResponseSeed), kind);
	}
}
