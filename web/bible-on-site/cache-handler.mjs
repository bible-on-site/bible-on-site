// Preserve the logical cache keys and seed promotion while mapping filenames
// that Windows cannot represent and restoring published ISR tag expirations.
import FileSystemCacheModule from "next/dist/server/lib/incremental-cache/file-system-cache.js";
import TagsManifestModule from "next/dist/server/lib/incremental-cache/tags-manifest.external.js";

const { tagsManifest } = TagsManifestModule;
const refreshPublications = Symbol.for("bible-on-site.isr-cache-publications");
// The build snapshot can predate both a publication and the build output
// written using that snapshot. Treat pre-boot publications as effective at
// process start so they expire even those newer build seeds.
const serverStartedAt = Math.floor(performance.timeOrigin);

function expirePublishedTags(tags, publishedAt) {
	const expired = Math.max(serverStartedAt, publishedAt);
	for (const tag of tags) {
		const existing = tagsManifest.get(tag);
		if ((existing?.expired ?? 0) < expired) {
			tagsManifest.set(tag, { ...existing, expired });
		}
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
	async get(...args) {
		// Use the same manifest as the external Next filesystem cache so the
		// inherited reads apply the framework's normal route and fetch rules.
		const pending = globalThis[refreshPublications]?.(expirePublishedTags);
		if (pending) await pending;
		return super.get(...args);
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
