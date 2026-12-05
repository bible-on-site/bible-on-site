// Preserve the logical cache keys and seed promotion while mapping filenames
// that Windows cannot represent and restoring published ISR tag expirations.
import NextConstants from "next/dist/lib/constants.js";
import FileSystemCacheModule from "next/dist/server/lib/incremental-cache/file-system-cache.js";
import TagsManifestModule from "next/dist/server/lib/incremental-cache/tags-manifest.external.js";

const { tagsManifest } = TagsManifestModule;
const { NEXT_CACHE_TAGS_HEADER, NEXT_META_SUFFIX } = NextConstants;
const MAX_TRACKED_HTML_READS = 64;
const MAX_TRACKED_FETCH_READS = 256;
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

function isResponseCache(kind) {
	return isHtml(kind) || kind === "APP_ROUTE";
}

function warnPublicationReadUnavailable() {
	const now = performance.now();
	if (now - lastReadWarning < READ_WARNING_INTERVAL_MS) return;
	lastReadWarning = now;
	console.warn(
		"Website ISR publication check unavailable. Using locally known expirations for cached HTML.",
	);
}

function latestTagPublication(tags, lastModified = -Infinity) {
	let latest;
	for (const tag of tags) {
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

function responseTags(headers) {
	const tags = headers?.[NEXT_CACHE_TAGS_HEADER];
	return typeof tags === "string" ? tags.split(",") : [];
}

function cacheTimestamp() {
	return Math.floor(performance.timeOrigin + performance.now());
}

async function waitForCacheTimestamp(expired) {
	// Next stores whole milliseconds. A timer can fire before this clock
	// crosses the fractional expiry, so check the actual clock after waking.
	while (cacheTimestamp() < expired) {
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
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
	#fetchReads = new Map();

	async get(key, ctx) {
		const refresh = globalThis.bibleOnSiteRefreshCachePublications;
		const track = Boolean(refresh && isResponseCache(ctx.kind));
		const isWarmTarget = globalThis.bibleOnSiteIsWarmTarget;
		// The background regeneration request synchronizes the ledger before
		// rendering. Ordinary traffic can use the existing throttled check.
		const strict =
			track && (isWarmTarget ? isWarmTarget(key) : isHtml(ctx.kind));
		const pending = refresh?.(expirePublishedTags, strict);
		if (pending) {
			// When the ledger is unavailable, retain cache availability for
			// entries that have no locally known expiry. Next still blocks
			// on every already observed publication.
			if (strict) await pending.catch(warnPublicationReadUnavailable);
			else await pending;
		}
		const version = appliedPublication;
		if (refresh && ctx.kind === "FETCH") {
			// Next passes the fetch index on both sides of a data fill. Two
			// callers for one cache key must keep their own starting version.
			const fetchKey = `${ctx.fetchIdx}:${key}`;
			if (this.#fetchReads.size === MAX_TRACKED_FETCH_READS) {
				this.#fetchReads.delete(this.#fetchReads.keys().next().value);
			}
			const read = {
				version,
				tags: ctx.tags,
				softTags: ctx.softTags,
				reading: true,
			};
			this.#fetchReads.set(fetchKey, read);
			try {
				return await super.get(key, ctx);
			} finally {
				read.reading = false;
			}
		}
		// Next's filesystem cache turns a matched hard-expired tag (including
		// implicit path tags) into a miss, so its ResponseCache waits for HTML.
		const cached = await super.get(key, ctx);
		if (track) {
			const regeneration =
				isHtml(ctx.kind) &&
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
			if (cached) {
				globalThis.bibleOnSiteObserveWarmCache?.({
					cacheKey: key,
					publicationId: String(version),
					kind: ctx.kind,
					written: false,
				});
			}
		}
		return cached;
	}

	async set(key, data, ctx) {
		const refresh = globalThis.bibleOnSiteRefreshCachePublications;
		if (refresh && data?.kind === "FETCH") {
			const fetchKey = `${ctx.fetchIdx}:${key}`;
			const read = this.#fetchReads.get(fetchKey);
			// An unseen publication will expire this write when it is applied.
			// An observed publication needs a fence before Next stamps the data
			// as fresh. A fill with no read cannot recover its implicit tags.
			if (!read && publishedTags.size > 0) return;
			const tags = [
				...(ctx.tags ?? []),
				...(data.tags ?? []),
				...(read?.tags ?? []),
				...(read?.softTags ?? []),
			];
			const publication = latestTagPublication(tags);
			if (read?.reading) {
				// Next can update a disk entry's tag metadata during the read.
				// Preserve its old timestamp when a publication may expire it.
				if (publication) return;
			} else {
				this.#fetchReads.delete(fetchKey);
				if (publication && (!read || publication.version > read.version))
					return;
				if (publication?.expired > cacheTimestamp()) {
					await waitForCacheTimestamp(publication.expired);
					const later = latestTagPublication(tags);
					if (later && (!read || later.version > read.version)) return;
				}
			}
			return super.set(key, data, ctx);
		}
		const read = this.#htmlReads.get(key);
		this.#htmlReads.delete(key);
		if (refresh && isResponseCache(data?.kind)) {
			// A render started before a publication may gather old data. Verify
			// it cannot overwrite the cache with a newer timestamp after commit.
			try {
				await refresh(expirePublishedTags, true);
			} catch {
				// Next can return the completed render, but its freshness is
				// unverified and must not become the subsequent cached response.
				return;
			}
			const tags = responseTags(data.headers);
			const publication = latestTagPublication(tags);
			if (publication && (!read || publication.version > read.version)) return;
			if (publication?.expired > cacheTimestamp()) {
				await waitForCacheTimestamp(publication.expired);
				const laterPublication = latestTagPublication(tags);
				if (
					laterPublication &&
					(!read || laterPublication.version > read.version)
				)
					return;
			}
		}

		await super.set(key, data, ctx);
		if (isResponseCache(data?.kind) && (data.status ?? 200) < 400) {
			globalThis.bibleOnSiteRegisterWarmTarget?.({
				cacheKey: key,
				tags: responseTags(data.headers),
			});
			globalThis.bibleOnSiteObserveWarmCache?.({
				cacheKey: key,
				publicationId: String(read?.version ?? appliedPublication),
				kind: data.kind,
				written: true,
			});
		}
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
		const publication = latestTagPublication(
			responseTags(headers),
			lastModified,
		);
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
