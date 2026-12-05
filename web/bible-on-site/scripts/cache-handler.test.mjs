import "next/dist/server/node-environment-baseline.js";
import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import implicitTagsModule from "next/dist/server/lib/implicit-tags.js";
import IncrementalCacheModule from "next/dist/server/lib/incremental-cache/index.js";
import nodeFsModule from "next/dist/server/lib/node-fs-methods.js";
import routeCacheKeyModule from "next/dist/server/lib/route-cache-key.js";
import RenderResultModule from "next/dist/server/render-result.js";
import ResponseCacheModule from "next/dist/server/response-cache/index.js";
import UnstableCacheModule from "next/dist/server/web/spec-extension/unstable-cache.js";
import Handler, { filesystemSafeCacheKey } from "../cache-handler.mjs";

const nodeFs = nodeFsModule.nodeFs;
const ROUTE_PREFIX = "/route-cache/APP_PAGE/deadbeef/$";

test("ASCII storage keys pass through unchanged", () => {
	for (const key of [
		`${ROUTE_PREFIX}/929/1/686`,
		"/route-cache/PAGES/a1b2/$/about",
		"9f2c1aa0cafe",
		"/route-cache/APP_PAGE/00/$/calendar.segments",
	]) {
		assert.equal(filesystemSafeCacheKey(key), key);
	}
});

test("quoted slugs become legal filenames while Unicode stays unchanged", () => {
	assert.equal(
		filesystemSafeCacheKey(`${ROUTE_PREFIX}/929/1/רש"י`),
		`${ROUTE_PREFIX}/929/1/רש%22י`,
	);
	assert.equal(
		filesystemSafeCacheKey(`${ROUTE_PREFIX}/929/1/רמבן`),
		`${ROUTE_PREFIX}/929/1/רמבן`,
	);
	// Preserve legal Unicode and spaces; encode only filesystem-unsafe bytes.
	assert.equal(
		filesystemSafeCacheKey(`${ROUTE_PREFIX}/x/a b?c*d`),
		`${ROUTE_PREFIX}/x/a b%3Fc%2Ad`,
	);
});

test("segments hostile to path resolution are fully encoded", () => {
	for (const segment of [".", "..", "CON", "com1", "LPT9"]) {
		const key = `${ROUTE_PREFIX}/dir/${segment}`;
		assert.equal(
			filesystemSafeCacheKey(key).split("/").pop(),
			[...new TextEncoder().encode(segment)]
				.map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`)
				.join(""),
		);
	}
});

test("characters legal on Windows keep their literal form", () => {
	// `$` markers, URI-unreserved bytes and Windows-legal punctuation are not
	// encoded — matching the encodeURIComponent convention build output uses,
	// except `*`, which NTFS forbids and is therefore encoded.
	assert.equal(
		filesystemSafeCacheKey(`${ROUTE_PREFIX}/x/$d$number-._~'()!`),
		`${ROUTE_PREFIX}/x/$d$number-._~'()!`,
	);
});

test("set/get persist scoped entries under filesystem-safe names", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-"));
	try {
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		const key = `${ROUTE_PREFIX}/929/1/רש"י`;
		await handler.set(
			key,
			{
				kind: "APP_PAGE",
				html: "<html>רש״י</html>",
				rscData: Buffer.from("rsc"),
				segmentData: new Map([
					["/929/$d$number/$d$slug/__PAGE__", Buffer.from("seg")],
				]),
				headers: {},
				status: 200,
				postponed: undefined,
			},
			{ kind: "APP_PAGE", isFallback: false, isRoutePPREnabled: false },
		);
		// The persisted artifacts use the encoded slug — NTFS-legal — while the
		// route-cache namespace and source-route hash are preserved.
		const encoded = `${dist}/route-cache/APP_PAGE/deadbeef/$/929/1/רש%22י`;
		assert.equal(readFileSync(`${encoded}.html`, "utf8"), "<html>רש״י</html>");
		assert.equal(readFileSync(`${encoded}.rsc`, "utf8"), "rsc");
		assert.equal(
			readFileSync(
				`${encoded}.segments/929/$d$number/$d$slug/__PAGE__.segment.rsc`,
				"utf8",
			),
			"seg",
		);
		// Reading back through the public (decoded) key resolves the same entry.
		const cached = await handler.get(key, { kind: "APP_PAGE" });
		assert.equal(cached.value.html, "<html>רש״י</html>");
		assert.equal(cached.value.rscData.toString(), "rsc");
		assert.equal(
			cached.value.segmentData
				.get("/929/$d$number/$d$slug/__PAGE__")
				.toString(),
			"seg",
		);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("an ASCII slug still persists under its readable name", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-"));
	try {
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		const key = `${ROUTE_PREFIX}/929/1/686`;
		await handler.set(
			key,
			{
				kind: "APP_PAGE",
				html: "<html>perek</html>",
				rscData: Buffer.from("rsc"),
				segmentData: undefined,
				headers: {},
				status: 200,
				postponed: undefined,
			},
			{ kind: "APP_PAGE", isFallback: false, isRoutePPREnabled: false },
		);
		assert.equal(
			readFileSync(
				`${dist}/route-cache/APP_PAGE/deadbeef/$/929/1/686.html`,
				"utf8",
			),
			"<html>perek</html>",
		);
		const cached = await handler.get(key, { kind: "APP_PAGE" });
		assert.equal(cached.value.html, "<html>perek</html>");
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("filename-safe Unicode and spaces preserve existing seed paths", () => {
	assert.equal(
		filesystemSafeCacheKey(`${ROUTE_PREFIX}/parasha/בא`),
		`${ROUTE_PREFIX}/parasha/בא`,
	);
	assert.equal(
		filesystemSafeCacheKey("/pedia/name with spaces"),
		"/pedia/name with spaces",
	);
	assert.equal(filesystemSafeCacheKey("/x/CON.html"), "/x/%43%4F%4E.html");
	assert.equal(filesystemSafeCacheKey("/x/com1.meta"), "/x/%63%6F%6D%31.meta");
	assert.equal(
		filesystemSafeCacheKey("/x/folder./child "),
		"/x/folder%2E/child%20",
	);
	assert.notEqual(
		filesystemSafeCacheKey('/x/a"b'),
		filesystemSafeCacheKey("/x/a%22b"),
	);
});

test("raw Hebrew seeds retain logical identity and promote every artifact", async (t) => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-seed-"));
	try {
		const owner = { kind: "APP_PAGE", sourceRoute: "/parasha/[unit]/page" };
		const key = routeCacheKeyModule.getRouteCacheKey("/parasha/בא", owner);
		const legacy = join(dist, "app", "parasha", "בא");
		const segmentPath = "/parasha/$d$unit/__PAGE__";
		mkdirSync(dirname(legacy), { recursive: true });
		writeFileSync(`${legacy}.html`, "<html>unchanged seed</html>");
		writeFileSync(`${legacy}.rsc`, "seed-rsc");
		mkdirSync(dirname(`${legacy}.segments${segmentPath}`), { recursive: true });
		writeFileSync(
			`${legacy}.segments${segmentPath}.segment.rsc`,
			"seed-segment",
		);
		writeFileSync(
			`${legacy}.meta`,
			JSON.stringify({
				headers: { "x-next-cache-tags": "private-cache-seed-test" },
				segmentPaths: [segmentPath],
				routeCache: { key, owner, isFallback: false },
				routeCacheLastModified: 1,
			}),
		);
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		const ctx = {
			kind: "APP_PAGE",
			isFallback: false,
			isRoutePPREnabled: false,
		};
		const seed = await handler.get(key, ctx);
		assert.equal(seed.value.html, "<html>unchanged seed</html>");
		assert.equal(seed.value.rscData.toString(), "seed-rsc");
		assert.equal(
			seed.value.segmentData.get(segmentPath).toString(),
			"seed-segment",
		);
		const scoped = join(dist, key);
		assert.equal(
			readFileSync(`${scoped}.html`, "utf8"),
			"<html>unchanged seed</html>",
		);
		assert.equal(readFileSync(`${scoped}.rsc`, "utf8"), "seed-rsc");
		assert.equal(
			readFileSync(`${scoped}.segments${segmentPath}.segment.rsc`, "utf8"),
			"seed-segment",
		);
		const promoted = JSON.parse(readFileSync(`${scoped}.meta`, "utf8"));
		assert.equal(promoted.routeCache.key, key);
		assert.deepEqual(promoted.routeCache.owner, owner);
		assert.equal(promoted.routeCacheLastModified, 1);
		assert.equal(
			(await handler.get(key, ctx)).value.html,
			"<html>unchanged seed</html>",
		);
		// Next writes expiration with Date.now but checks it against the
		// performance epoch. Align the clocks so wall-clock skew cannot make
		// immediate expiration appear to be scheduled in the future.
		t.mock.method(Date, "now", () =>
			Math.floor(performance.timeOrigin + performance.now()),
		);
		await handler.revalidateTag("private-cache-seed-test");
		assert.equal(await handler.get(key, ctx), null);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("reserved basenames and suffixes persist through the real filesystem", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-reserved-"));
	try {
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		for (const slug of [
			"CON",
			"CON.txt",
			"com1.meta",
			"folder./entry",
			"name ",
			"control\u0001name",
			"control\u001Fname",
		]) {
			const key = `${ROUTE_PREFIX}/x/${slug}`;
			const ctx = {
				kind: "APP_PAGE",
				isFallback: false,
				isRoutePPREnabled: false,
			};
			await handler.set(
				key,
				{
					kind: "APP_PAGE",
					html: "<html>legal</html>",
					rscData: Buffer.from("rsc"),
					headers: {},
					status: 200,
					postponed: undefined,
				},
				ctx,
			);
			assert.equal(
				(await handler.get(key, ctx)).value.html,
				"<html>legal</html>",
			);
		}
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("existing percent-encoded seeds retain the default read and promotion", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-encoded-seed-"));
	try {
		const owner = {
			kind: "APP_PAGE",
			sourceRoute: "/929/[number]/[slug]/page",
		};
		const slug = encodeURIComponent('רש"י');
		const key = routeCacheKeyModule.getRouteCacheKey(`/929/1/${slug}`, owner);
		const legacy = join(dist, "app", "929", "1", slug);
		mkdirSync(dirname(legacy), { recursive: true });
		writeFileSync(`${legacy}.html`, "<html>encoded seed</html>");
		writeFileSync(`${legacy}.rsc`, "encoded-rsc");
		writeFileSync(
			`${legacy}.meta`,
			JSON.stringify({
				headers: {},
				routeCache: { key, owner, isFallback: false },
			}),
		);
		const options = {
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		};
		const ctx = {
			kind: "APP_PAGE",
			isFallback: false,
			isRoutePPREnabled: false,
		};
		const DefaultCache = Object.getPrototypeOf(Handler);
		const original = await new DefaultCache({
			...options,
			flushToDisk: false,
		}).get(key, ctx);
		assert.equal(original.value.html, "<html>encoded seed</html>");
		const handler = new Handler(options);
		const cached = await handler.get(key, ctx);
		assert.equal(cached.value.html, original.value.html);
		assert.equal(cached.value.rscData.toString(), "encoded-rsc");
		assert.equal((await handler.get(key, ctx)).value.html, original.value.html);
		const promoted = JSON.parse(
			readFileSync(handler.getFilePath(`${key}.meta`, "APP_PAGE"), "utf8"),
		);
		assert.equal(promoted.routeCache.key, key);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("scoped quote and literal-percent keys remain distinct on disk", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-distinct-"));
	try {
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		const ctx = {
			kind: "APP_PAGE",
			isFallback: false,
			isRoutePPREnabled: false,
		};
		const quote = `${ROUTE_PREFIX}/x/a"b`;
		const percent = `${ROUTE_PREFIX}/x/a%22b`;
		for (const [key, html] of [
			[quote, "quote"],
			[percent, "percent"],
		]) {
			await handler.set(
				key,
				{
					kind: "APP_PAGE",
					html,
					rscData: Buffer.from(html),
					headers: {},
					status: 200,
					postponed: undefined,
				},
				ctx,
			);
		}
		assert.equal((await handler.get(quote, ctx)).value.html, "quote");
		assert.equal((await handler.get(percent, ctx)).value.html, "percent");
		assert.notEqual(
			handler.getFilePath(`${quote}.html`, "APP_PAGE"),
			handler.getFilePath(`${percent}.html`, "APP_PAGE"),
		);
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

test("shared ISR publications expire build seeds through Next's own manifest", async () => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-publications-"));
	const tag = "test-durable-article";
	try {
		const handler = new Handler({
			dev: false,
			fs: nodeFs,
			flushToDisk: true,
			serverDistDir: dist,
			revalidatedTags: [],
			maxMemoryCacheSize: 0,
		});
		const key = `${ROUTE_PREFIX}/post`;
		const ctx = {
			kind: "APP_PAGE",
			isFallback: false,
			isRoutePPREnabled: false,
		};
		const page = {
			kind: "APP_PAGE",
			html: "<html>cached</html>",
			rscData: Buffer.from("rsc"),
			headers: { "x-next-cache-tags": tag },
			status: 200,
		};
		await handler.set(key, page, ctx);
		const metadataPath = handler.getFilePath(`${key}.meta`, "APP_PAGE");
		const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
		const beforeBoot = Math.floor(performance.timeOrigin) - 1;
		metadata.routeCacheLastModified = beforeBoot;
		writeFileSync(metadataPath, JSON.stringify(metadata));

		assert.equal((await handler.get(key, ctx)).value.html, page.html);

		// The publication occurred during packaging, before the cache file
		// was generated from the older build database snapshot.
		globalThis.bibleOnSiteRefreshCachePublications = (apply) =>
			apply([tag], beforeBoot - 1, "1");
		assert.equal(await handler.get(key, ctx), null);

		// ISR only invalidates until a render using the current data is saved.
		await handler.set(key, page, ctx);
		assert.equal((await handler.get(key, ctx)).value.html, page.html);
	} finally {
		delete globalThis.bibleOnSiteRefreshCachePublications;
		rmSync(dist, { recursive: true, force: true });
	}
});

test("Next waits for new HTML on the first path or entity-tag hit after publication", async (t) => {
	const { getImplicitTags } = implicitTagsModule;
	const { IncrementalCache } = IncrementalCacheModule;
	const ResponseCache = ResponseCacheModule.default;
	const RenderResult = RenderResultModule.default;
	const route = { kind: "APP_PAGE", sourceRoute: "/post/[slug]/page" };
	const cacheControl = { revalidate: 3600 };
	const ctx = { kind: "APP_PAGE", route, cacheControl };
	const source = "private-isr-entity-test";

	const dist = mkdtempSync(join(tmpdir(), "route-cache-blocking-"));
	t.after(() => {
		delete globalThis.bibleOnSiteRefreshCachePublications;
		delete globalThis.bibleOnSiteRecordISRCacheEvent;
		rmSync(dist, { recursive: true, force: true });
	});
	const responseCache = new ResponseCache({ minimalMode: false, route });
	const cache = new IncrementalCache({
		fs: nodeFs,
		flushToDisk: true,
		serverDistDir: dist,
		requestHeaders: {},
		previewProps: { previewModeId: "test" },
		prerenderManifest: { routes: {}, dynamicRoutes: {}, notFoundRoutes: [] },
		CurCacheHandler: Handler,
	});
	const events = [];
	globalThis.bibleOnSiteRecordISRCacheEvent = (event) => events.push(event);
	let publication;
	globalThis.bibleOnSiteRefreshCachePublications = async (apply, strict) => {
		assert.equal(strict, true);
		if (publication) apply(publication.tags, 0, publication.id);
	};

	for (const kind of ["path", "entity"]) {
		const pathname = `/post/${kind}`;
		const softTags = (await getImplicitTags(route.sourceRoute, pathname, null))
			.tags;
		const tags = kind === "path" ? softTags : [...softTags, source];
		const page = {
			kind: "APP_PAGE",
			html: "before",
			rscData: Buffer.from("rsc"),
			headers: { "x-next-cache-tags": tags.join(",") },
			status: 200,
		};
		await cache.set(pathname, page, ctx);

		const unusedRender = () =>
			assert.fail("Fresh cached HTML should not render");
		const before = await responseCache.get(pathname, unusedRender, {
			incrementalCache: cache,
		});
		assert.equal(await before.value.html.toUnchunkedString(), "before");
		const id = kind === "path" ? "2" : "3";
		publication = {
			id,
			tags: [kind === "path" ? softTags.at(-1) : source],
		};

		const rendering = Promise.withResolvers();
		const completeRender = Promise.withResolvers();
		let responseSettled = false;
		const response = responseCache
			.get(
				pathname,
				async ({ previousCacheEntry, hasResolved }) => {
					rendering.resolve();
					assert.equal(previousCacheEntry, null);
					assert.equal(hasResolved, false);
					await completeRender.promise;
					return {
						cacheControl,
						value: {
							...page,
							html: RenderResult.fromStatic("after", "text/html"),
						},
					};
				},
				{ incrementalCache: cache },
			)
			.finally(() => {
				responseSettled = true;
			});
		await Promise.race([rendering.promise, response]);
		assert.equal(responseSettled, false);
		assert.equal(events.length, kind === "path" ? 0 : 1);

		completeRender.resolve();
		assert.equal(
			await (await response).value.html.toUnchunkedString(),
			"after",
		);
		const after = await responseCache.get(pathname, unusedRender, {
			incrementalCache: cache,
		});
		assert.equal(await after.value.html.toUnchunkedString(), "after");
		assert.equal(events.at(-1).publicationId, id);
		assert.equal(events.at(-1).kind, "APP_PAGE");
		assert.ok(events.at(-1).elapsedMs >= 0);
	}
	assert.equal(events.length, 2);
});

test("a publication committed while HTML is rendering prevents a stale cache write", async (t) => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-commit-"));
	t.after(() => {
		delete globalThis.bibleOnSiteRefreshCachePublications;
		rmSync(dist, { recursive: true, force: true });
	});
	const handler = new Handler({
		fs: nodeFs,
		flushToDisk: true,
		serverDistDir: dist,
		revalidatedTags: [],
	});
	const key = `${ROUTE_PREFIX}/publish-during-render`;
	const ctx = { kind: "APP_PAGE" };
	const tag = "in-flight-isr-publication";
	const page = {
		kind: "APP_PAGE",
		html: "old data",
		rscData: Buffer.from("rsc"),
		headers: { "x-next-cache-tags": tag },
	};
	let published = false;
	globalThis.bibleOnSiteRefreshCachePublications = async (apply, strict) => {
		assert.equal(strict, true);
		if (published) apply([tag], 0, "4");
	};

	assert.equal(await handler.get(key, ctx), null);
	const evictedKey = `${ROUTE_PREFIX}/evicted-in-flight`;
	assert.equal(await handler.get(evictedKey, ctx), null);
	for (let index = 0; index < 64; index++) {
		await handler.get(`${ROUTE_PREFIX}/unrelated-${index}`, ctx);
	}
	// One lookup has a recorded baseline while the evicted lookup does not.
	assert.equal(await handler.get(key, ctx), null);
	published = true;
	await handler.set(key, page, ctx);
	await handler.set(evictedKey, page, ctx);
	assert.equal(existsSync(handler.getFilePath(`${key}.html`, ctx.kind)), false);
	assert.equal(
		existsSync(handler.getFilePath(`${evictedKey}.html`, ctx.kind)),
		false,
	);
	assert.equal(await handler.get(key, ctx), null);
	await handler.set(key, { ...page, html: "new data" }, ctx);
	assert.equal((await handler.get(key, ctx)).value.html, "new data");
});

test("an unavailable publication read preserves known expirations and refuses unverified writes", async (t) => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-degraded-"));
	t.after(() => {
		delete globalThis.bibleOnSiteRefreshCachePublications;
		rmSync(dist, { recursive: true, force: true });
	});
	const handler = new Handler({
		fs: nodeFs,
		flushToDisk: true,
		serverDistDir: dist,
		revalidatedTags: [],
	});
	const key = `${ROUTE_PREFIX}/degraded-reads`;
	const ctx = { kind: "APP_PAGE" };
	const tag = "degraded-isr-publication";
	const page = {
		kind: "APP_PAGE",
		html: "cached HTML",
		rscData: Buffer.from("rsc"),
		headers: { "x-next-cache-tags": tag },
	};
	await handler.set(key, page, ctx);
	const log = t.mock.method(console, "warn", () => {});
	let known = false;
	globalThis.bibleOnSiteRefreshCachePublications = async (apply) => {
		if (known) apply([tag], 0, "5");
		throw new Error("connection details");
	};
	assert.equal((await handler.get(key, ctx)).value.html, "cached HTML");
	assert.equal((await handler.get(key, ctx)).value.html, "cached HTML");
	assert.equal(log.mock.callCount(), 1);
	assert.match(
		log.mock.calls[0].arguments[0],
		/^Website ISR publication check unavailable/,
	);
	assert.doesNotMatch(log.mock.calls[0].arguments[0], /connection details/);

	known = true;
	assert.equal(await handler.get(key, ctx), null);
	await handler.set(key, { ...page, html: "unverified replacement" }, ctx);
	assert.equal(
		readFileSync(handler.getFilePath(`${key}.html`, ctx.kind), "utf8"),
		"cached HTML",
	);
	assert.equal(log.mock.callCount(), 1);
});

test("Next does not write a data fill that was in flight when its article changed", async (t) => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-fetch-fill-"));
	t.after(() => {
		delete globalThis.__incrementalCache;
		delete globalThis.bibleOnSiteRefreshCachePublications;
		rmSync(dist, { recursive: true, force: true });
	});
	const cache = new IncrementalCacheModule.IncrementalCache({
		fs: nodeFs,
		flushToDisk: true,
		serverDistDir: join(dist, "server"),
		requestHeaders: {},
		previewProps: { previewModeId: "test" },
		prerenderManifest: { routes: {}, dynamicRoutes: {}, notFoundRoutes: [] },
		CurCacheHandler: Handler,
	});
	globalThis.__incrementalCache = cache;
	const tag = "article:in-flight-fetch-fill";
	let published = false;
	let loads = 0;
	const enter = Promise.withResolvers();
	const finish = Promise.withResolvers();
	const getArticle = UnstableCacheModule.unstable_cache(
		async () => {
			loads++;
			const row = published ? "updated article" : "old article";
			if (loads === 1) {
				enter.resolve();
				await finish.promise;
			}
			return row;
		},
		["article-data-fill"],
		{ tags: [tag] },
	);
	globalThis.bibleOnSiteRefreshCachePublications = async (apply, strict) => {
		if (strict && published) apply([tag], 0, "6");
	};
	const oldFill = getArticle();
	await enter.promise;
	published = true;
	await cache.cacheHandler.get(`${ROUTE_PREFIX}/observe-article`, {
		kind: "APP_PAGE",
	});
	// Leave the publication's millisecond so the old write would outlive it.
	await delay(2);
	finish.resolve();
	assert.equal(await oldFill, "old article");
	assert.equal(await getArticle(), "updated article");
	assert.equal(await getArticle(), "updated article");
	assert.equal(loads, 2);
});

test("Next retains each fetch's implicit tags and avoids re-stamping expired data during a read", async (t) => {
	const dist = mkdtempSync(join(tmpdir(), "route-cache-fetch-retag-"));
	t.after(() => {
		delete globalThis.bibleOnSiteRefreshCachePublications;
		rmSync(dist, { recursive: true, force: true });
	});
	const handler = new Handler({
		fs: nodeFs,
		flushToDisk: true,
		serverDistDir: join(dist, "server"),
		revalidatedTags: [],
	});
	const key = "fetch-implicit-path";
	const tag = "_N_T_/article/updated";
	const entry = {
		kind: "FETCH",
		data: { headers: {}, body: "old article", status: 200, url: "" },
		revalidate: 3600,
	};
	await handler.set(key, entry, { fetchCache: true, tags: ["old-tags"] });
	let published = false;
	globalThis.bibleOnSiteRefreshCachePublications = async (apply) => {
		if (published) apply([tag], 0, "7");
	};
	const getCtx = { kind: "FETCH", tags: ["current-tags"], softTags: [tag] };
	assert.equal(
		await handler.get(`${key}-uncached`, { ...getCtx, fetchIdx: 1 }),
		null,
	);
	published = true;
	await handler.get(`${ROUTE_PREFIX}/observe-implicit-path`, {
		kind: "APP_PAGE",
	});
	await delay(2);
	assert.equal(await handler.get(key, { ...getCtx, fetchIdx: 2 }), null);
	assert.equal(await handler.get(key, { ...getCtx, fetchIdx: 3 }), null);
	assert.equal(
		await handler.get(`${key}-uncached`, { ...getCtx, fetchIdx: 4 }),
		null,
	);
	await handler.set(`${key}-uncached`, entry, {
		fetchCache: true,
		tags: ["current-tags"],
		fetchIdx: 1,
	});
	assert.equal(
		await handler.get(`${key}-uncached`, { ...getCtx, fetchIdx: 5 }),
		null,
	);
	await handler.set(
		key,
		{ ...entry, data: { ...entry.data, body: "new" } },
		{
			fetchCache: true,
			tags: ["current-tags"],
			fetchIdx: 3,
		},
	);
	assert.equal(
		(await handler.get(key, { ...getCtx, fetchIdx: 6 })).value.data.body,
		"new",
	);
});
