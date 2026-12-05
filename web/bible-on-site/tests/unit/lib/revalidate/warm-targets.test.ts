/** @jest-environment node */

import { readFile } from "node:fs/promises";
import {
	NEXT_CACHE_IMPLICIT_TAG_ID,
	NEXT_CACHE_SOFT_TAG_MAX_LENGTH,
} from "next/dist/lib/constants";
import { encodeHeaderSafe } from "next/dist/server/lib/encode-header-safe";
import { getImplicitTags } from "next/dist/server/lib/implicit-tags";
import { getRouteCacheKey } from "next/dist/server/lib/route-cache-key";
import {
	isIndexedWarmTarget,
	normalizeWarmTargetPath,
	registerRuntimeWarmTarget,
	resolveWarmTargets,
	warmPathFromCacheKey,
	warmTargetPathAliases,
} from "@/lib/revalidate/warm-targets";

jest.mock("node:fs/promises", () => ({ readFile: jest.fn() }));

type CacheOwner = Parameters<typeof getRouteCacheKey>[1];
const article = owner("APP_PAGE", "/929/[number]/page");
const alternate = owner("APP_PAGE", "/(alternate)/929/[number]/page");
const sitemap = owner("APP_ROUTE", "/sitemap.xml/route");
const part = owner("APP_PAGE", "/parasha/[unit]/page");
const noWork = { tags: [], paths: [], patterns: [] };

function owner(
	kind: "APP_PAGE" | "APP_ROUTE",
	sourceRoute: string,
): CacheOwner {
	return { kind: kind as CacheOwner["kind"], sourceRoute };
}

function ownerPrefix(route: CacheOwner) {
	return getRouteCacheKey("/", route).replace(/\/index$/, "");
}

afterEach(() => {
	jest.restoreAllMocks();
	jest.mocked(readFile).mockReset();
});

test("unions concrete paths, exact tags and Next page/layout patterns across route owners", async () => {
	const pathTag = encodeHeaderSafe("author:אברהם");
	jest.mocked(readFile).mockResolvedValue(
		JSON.stringify({
			version: 1,
			tags: [
				pathTag,
				"articles",
				"_N_T_/929/[number]/page",
				"_N_T_/929/layout",
				"_N_T_/parasha/[unit]/page",
			],
			owners: [
				[ownerPrefix(article), article.sourceRoute],
				[ownerPrefix(sitemap), sitemap.sourceRoute],
				[ownerPrefix(part), part.sourceRoute],
				[ownerPrefix(alternate), alternate.sourceRoute],
			],
			entries: [
				[0, "/929/1", [0, 1, 2, 3]],
				[0, "/929/2", [2, 3]],
				[1, "/sitemap.xml", [1]],
				[2, "/parasha/נח", [4]],
				[3, "/929/1", [1, 3]],
			],
		}),
	);
	expect(
		await resolveWarmTargets({
			tags: ["author:אברהם", "articles"],
			paths: ["/929/1", "/פרשה/נח", "/pedia/שם-חדש", "//example.com/hidden"],
			patterns: [
				{ path: "/929/[number]", type: "page" },
				{ path: "/parasha", type: "layout" },
			],
		}),
	).toEqual([
		"/sitemap.xml",
		"/929/1",
		"/%D7%A4%D7%A8%D7%A9%D7%94/%D7%A0%D7%97",
		"/pedia/%D7%A9%D7%9D-%D7%97%D7%93%D7%A9",
		"/929/2",
	]);
	expect(
		await resolveWarmTargets({
			...noWork,
			patterns: [{ path: "/929", type: "layout" }],
		}),
	).toEqual(["/929/1", "/929/2"]);
	expect(await isIndexedWarmTarget("/parasha/נח")).toBe(true);
	expect(await isIndexedWarmTarget("/pedia/שם-חדש")).toBe(false);

	registerRuntimeWarmTarget({
		cacheKey: getRouteCacheKey("/929/1", article),
		tags: ["new-author", "_N_T_/929/[number]/page"],
	});
	registerRuntimeWarmTarget({
		cacheKey: getRouteCacheKey("/929/3", article),
		tags: ["new-author", "_N_T_/929/[number]/page"],
	});
	expect(
		await resolveWarmTargets({ ...noWork, tags: ["author:אברהם"] }),
	).toEqual([]);
	expect(await resolveWarmTargets({ ...noWork, tags: ["articles"] })).toEqual([
		"/sitemap.xml",
		"/929/1",
	]);
	expect(await resolveWarmTargets({ ...noWork, tags: ["new-author"] })).toEqual(
		["/929/1", "/929/3"],
	);
	expect(await isIndexedWarmTarget("/929/3/")).toBe(true);
	expect(readFile).toHaveBeenCalledTimes(1);
});

test("uses safe local URL paths and preserves exact percent/quote distinctions", () => {
	expect(warmPathFromCacheKey(getRouteCacheKey("/", article))).toBe("/");
	expect(warmPathFromCacheKey(getRouteCacheKey("/index", article))).toBe(
		"/index",
	);
	const quoted = warmPathFromCacheKey(getRouteCacheKey('/929/1/רש"י', article));
	expect(quoted).toBe(normalizeWarmTargetPath('/929/1/רש"י/'));
	expect(quoted).toBe("/929/1/%D7%A8%D7%A9%22%D7%99");
	expect(warmPathFromCacheKey(getRouteCacheKey("/929/1/רש%22י", article))).toBe(
		"/929/1/%D7%A8%D7%A9%2522%D7%99",
	);
	expect(warmPathFromCacheKey(getRouteCacheKey("/calendar", article))).toBe(
		normalizeWarmTargetPath("/לוח"),
	);
	for (const path of [
		"https://example.com/929/1",
		"//example.com/x",
		"/\\example.com/x",
		"/api/health",
		"/api%2Fhealth",
		"/_next/cache",
		"/dev/example",
		"/929//1",
		"/929/../other",
		"/929/%2e%2e/other",
		"/929/1?external=1",
		"/929/1#content",
		"/pedia/מי אמר?",
		"/pedia/שם#כינוי",
		"/929/%0d%0a",
		"/929/%5cother",
		"/929/%ff",
	]) {
		expect(normalizeWarmTargetPath(path)).toBeUndefined();
	}
	expect(normalizeWarmTargetPath("/pedia/מי אמר%3F")).toBe(
		"/pedia/%D7%9E%D7%99%20%D7%90%D7%9E%D7%A8%3F",
	);
	expect(normalizeWarmTargetPath("/pedia/שם%23כינוי")).toBe(
		"/pedia/%D7%A9%D7%9D%23%D7%9B%D7%99%D7%A0%D7%95%D7%99",
	);
});

test("returns both public and source pathname tags for literal rewrites", () => {
	const feast = "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%A0%D7%97";
	const part = "/%D7%A4%D7%A8%D7%A9%D7%94/%D7%A0%D7%97";
	expect(warmTargetPathAliases("/מועדים/נח/")).toEqual([
		feast,
		"/moadim/%D7%A0%D7%97",
	]);
	expect(warmTargetPathAliases("/parasha/נח")).toEqual([
		part,
		"/parasha/%D7%A0%D7%97",
	]);
	expect(warmTargetPathAliases("/calendar")).toEqual([
		"/%D7%9C%D7%95%D7%97",
		"/calendar",
	]);
	expect(warmTargetPathAliases("/api/recitation")).toEqual(["/api/recitation"]);
});

test("uses exact alternate literal paths when a local build index is absent", async () => {
	jest.replaceProperty(process, "env", {
		...process.env,
		WEBSITE_ISR_CHECKPOINT: "",
	});
	jest.mocked(readFile).mockRejectedValueOnce(
		Object.assign(new Error("Missing local target index"), {
			code: "ENOENT",
		}),
	);

	await jest.isolateModulesAsync(async () => {
		const targets = await import("@/lib/revalidate/warm-targets");
		targets.registerRuntimeWarmTarget({
			cacheKey: getRouteCacheKey("/929/3", article),
			tags: ["runtime-only"],
		});
		expect(
			await targets.resolveWarmTargets({
				...noWork,
				tags: ["runtime-only"],
				paths: [
					"/calendar/",
					"/לוח",
					"/parasha/נח/",
					"/%d7%a4%d7%a8%d7%a9%d7%94/%d7%a0%d7%97",
					"/pedia/50% ",
					"/929/%ff",
				],
			}),
		).toEqual([
			"/%D7%9C%D7%95%D7%97",
			"/%D7%A4%D7%A8%D7%A9%D7%94/%D7%A0%D7%97",
			"/pedia/50%25%20",
			"/929/3",
		]);
		expect(await targets.isIndexedWarmTarget("/calendar")).toBe(false);
		expect(await targets.isIndexedWarmTarget("/929/3")).toBe(true);
	});
});

test.each([
	["ENOENT", "2026-12-05T00:00:00.000000Z"],
	["EACCES", ""],
])(
	"rejects unverified target work when the index read fails with %s",
	async (code, checkpoint) => {
		jest.replaceProperty(process, "env", {
			...process.env,
			WEBSITE_ISR_CHECKPOINT: checkpoint,
		});
		const error = Object.assign(new Error("Index unavailable"), { code });
		jest.mocked(readFile).mockRejectedValueOnce(error);

		await jest.isolateModulesAsync(async () => {
			const targets = await import("@/lib/revalidate/warm-targets");
			await expect(
				targets.resolveWarmTargets({ ...noWork, paths: ["/929/1"] }),
			).rejects.toBe(error);
		});
	},
);

test("rejects an unsupported build index version even for explicit paths", async () => {
	jest
		.mocked(readFile)
		.mockResolvedValueOnce(
			JSON.stringify({ version: 2, tags: [], owners: [], entries: [] }),
		);

	await jest.isolateModulesAsync(async () => {
		const targets = await import("@/lib/revalidate/warm-targets");
		await expect(
			targets.resolveWarmTargets({ ...noWork, paths: ["/929/1"] }),
		).rejects.toThrow("Unsupported ISR target index");
	});
});

test("a transient artifact read failure allows later resolution to retry", async () => {
	const error = Object.assign(new Error("Index temporarily unavailable"), {
		code: "EIO",
	});
	jest
		.mocked(readFile)
		.mockRejectedValueOnce(error)
		.mockResolvedValueOnce(
			JSON.stringify({
				version: 1,
				tags: ["articles"],
				owners: [[ownerPrefix(article), article.sourceRoute]],
				entries: [[0, "/929/1", [0]]],
			}),
		);

	await jest.isolateModulesAsync(async () => {
		const targets = await import("@/lib/revalidate/warm-targets");
		await Promise.all([
			expect(targets.isIndexedWarmTarget("/929/1")).rejects.toBe(error),
			expect(
				targets.resolveWarmTargets({ ...noWork, tags: ["articles"] }),
			).rejects.toBe(error),
		]);
		expect(readFile).toHaveBeenCalledTimes(1);

		expect(
			await targets.resolveWarmTargets({ ...noWork, tags: ["articles"] }),
		).toEqual(["/929/1"]);
		expect(await targets.isIndexedWarmTarget("/929/1")).toBe(true);
		expect(readFile).toHaveBeenCalledTimes(2);
	});
});

test("matches the root layout and ignores out-of-scope cache slots and overlong patterns", async () => {
	jest
		.mocked(readFile)
		.mockResolvedValueOnce(
			JSON.stringify({ version: 1, tags: [], owners: [], entries: [] }),
		);

	await jest.isolateModulesAsync(async () => {
		const targets = await import("@/lib/revalidate/warm-targets");
		const rootLayoutTag = `${NEXT_CACHE_IMPLICIT_TAG_ID}/layout`;
		const page = "/929/4";
		const privatePage = owner("APP_PAGE", "/_not-found/page");
		const { tags } = await getImplicitTags(article.sourceRoute, page, null);
		targets.registerRuntimeWarmTarget({
			cacheKey: getRouteCacheKey(page, article),
			tags,
		});
		targets.registerRuntimeWarmTarget({
			cacheKey: getRouteCacheKey("/_not-found", privatePage),
			tags: [rootLayoutTag],
		});
		targets.registerRuntimeWarmTarget({
			cacheKey: "/929/legacy-unscoped",
			tags: [rootLayoutTag],
		});
		expect(
			targets.warmPathFromCacheKey("/929/legacy-unscoped"),
		).toBeUndefined();
		expect(
			await targets.resolveWarmTargets({
				...noWork,
				patterns: [{ path: "/", type: "layout" }],
			}),
		).toEqual([page]);

		const directory = "/reading".repeat(
			Math.floor(NEXT_CACHE_SOFT_TAG_MAX_LENGTH / "/reading".length) + 1,
		);
		const pattern = `${directory}/[slug]`;
		const concrete = `${directory}/example`;
		const route = owner("APP_PAGE", `${pattern}/page`);
		const patternTag = `${NEXT_CACHE_IMPLICIT_TAG_ID}${route.sourceRoute}`;
		targets.registerRuntimeWarmTarget({
			cacheKey: getRouteCacheKey(concrete, route),
			tags: [patternTag],
		});
		expect(
			await targets.resolveWarmTargets({ ...noWork, tags: [patternTag] }),
		).toEqual([concrete]);
		expect(
			await targets.resolveWarmTargets({
				...noWork,
				patterns: [{ path: pattern, type: "page" }],
			}),
		).toEqual([]);
	});
});
