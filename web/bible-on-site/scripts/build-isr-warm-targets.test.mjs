import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import ImplicitTags from "next/dist/server/lib/implicit-tags.js";
import RouteCacheKey from "next/dist/server/lib/route-cache-key.js";
import { buildWarmTargetIndex } from "./build-isr-warm-targets.mjs";

test("indexes exact Next prerendered HTML and sitemap metadata and skips fallback templates", async (t) => {
	const dist = await mkdtemp(join(tmpdir(), "isr-target-index-"));
	t.after(() => rm(dist, { recursive: true, force: true }));
	const metadata = async ({
		filename,
		pathname,
		owner,
		isFallback = false,
	}) => {
		const file = join(dist, "app", filename);
		await mkdir(dirname(file), { recursive: true });
		const { tags } = await ImplicitTags.getImplicitTags(
			owner.sourceRoute,
			pathname,
			null,
		);
		await writeFile(
			file,
			JSON.stringify({
				headers: { "x-next-cache-tags": [...tags, "common-tag"].join(",") },
				routeCache: {
					key: RouteCacheKey.getRouteCacheKey(pathname, owner),
					owner,
					isFallback,
				},
			}),
		);
	};
	const owner = { kind: "APP_PAGE", sourceRoute: "/pedia/[slug]/page" };
	await metadata({ filename: "pedia/נח.meta", pathname: "/pedia/נח", owner });
	await metadata({
		filename: "pedia/[slug].meta",
		pathname: "/pedia/[slug]",
		owner,
		isFallback: true,
	});
	await metadata({
		filename: "sitemap.xml.meta",
		pathname: "/sitemap.xml",
		owner: { kind: "APP_ROUTE", sourceRoute: "/sitemap.xml/route" },
	});
	await writeFile(join(dist, "app", "not-a-prerender.meta"), "{}");

	const index = await buildWarmTargetIndex(dist);
	assert.equal(index.version, 1);
	assert.deepEqual(
		index.owners.map(([, source]) => source),
		["/pedia/[slug]/page", "/sitemap.xml/route"],
	);
	assert.deepEqual(
		index.entries.map(([, suffix]) => suffix),
		["/pedia/נח", "/sitemap.xml"],
	);
	assert.ok(index.tags.includes("_N_T_/pedia/[slug]/page"));
	assert.ok(index.tags.includes("_N_T_/pedia/%D7%A0%D7%97"));
	assert.equal(index.tags.filter((tag) => tag === "common-tag").length, 1);
});
