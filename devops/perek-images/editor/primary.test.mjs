import assert from "node:assert/strict";
import {
	mkdtemp,
	mkdir,
	readFile,
	writeFile,
	readdir,
	rm,
	unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createStore } from "./model.mjs";
import { startEditor } from "./server.mjs";
import { mergeReadingUnits, primaryTargets } from "./public/primary.js";

const chapters = new Map([
	[51, { id: 51, label: "שמות א", verses: Array(22).fill("פסוק") }],
]);
const readingUnits = [
	{
		division: "perek",
		unitId: 51,
		heading: "שמות א",
		ranges: [
			{ start: { perekId: 51, pasuk: 1 }, end: { perekId: 51, pasuk: 22 } },
		],
	},
	{
		division: "parasha",
		unitId: 13,
		heading: "פרשת שמות",
		ranges: [
			{ start: { perekId: 51, pasuk: 1 }, end: { perekId: 51, pasuk: 5 } },
		],
	},
];
async function fixture(t) {
	const root = await mkdtemp(join(tmpdir(), "primary-image-editor-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const [slug, verse] of [
		["a-v1", 3],
		["b-v1", 7],
	]) {
		const folder = join(root, "51", slug);
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, "original.png"), "fixture");
		await writeFile(
			join(folder, "manifest.json"),
			JSON.stringify({
				perek_id: 51,
				editorial: {
					perek_id: 51,
					alt_text: "איור",
					caption: "כיתוב",
					description: null,
					verse_ranges: [{ perek_id: 51, pasuk_from: verse, pasuk_to: verse }],
				},
			}),
		);
	}
	return {
		root,
		store: await createStore({
			root,
			from: 51,
			to: 51,
			chapters,
			readingUnits,
		}),
	};
}
test("primary choices are unique per target, independent across divisions, and do not modify image manifests", async (t) => {
	const { root, store } = await fixture(t),
		file = join(root, "primary-image-selections.json");
	const before = await readFile(join(root, "51/a-v1/manifest.json"), "utf8");
	let state = (await store.catalog()).primary;
	state = await store.savePrimary({
		division: "perek",
		unit_id: 51,
		image_id: "51/a-v1",
		revision: state.revision,
	});
	state = await store.savePrimary({
		division: "parasha",
		unit_id: 13,
		image_id: "51/a-v1",
		revision: state.revision,
	});
	const backedUp = await readFile(file, "utf8");
	state = await store.savePrimary({
		division: "perek",
		unit_id: 51,
		image_id: "51/b-v1",
		revision: state.revision,
	});
	assert.equal(state.selections.length, 2);
	assert.equal(
		state.selections.find((choice) => choice.division === "perek").image_id,
		"51/b-v1",
	);
	assert.equal(
		state.selections.find((choice) => choice.division === "parasha").image_id,
		"51/a-v1",
	);
	assert.equal(
		await readFile(join(root, "51/a-v1/manifest.json"), "utf8"),
		before,
	);
	const copies = await Promise.all(
		(await readdir(join(root, ".metadata-editor-backups"))).map((name) =>
			readFile(join(root, ".metadata-editor-backups", name), "utf8"),
		),
	);
	assert.ok(copies.includes(backedUp));
	state = await store.savePrimary({
		division: "perek",
		unit_id: 51,
		image_id: null,
		revision: state.revision,
	});
	assert.equal(
		state.selections.filter((choice) => choice.image_id !== null).length,
		1,
	);
	assert.equal(
		state.selections.find((choice) => choice.division === "perek").image_id,
		null,
	);
});
test("primary choices require saved verse overlap and stale writers cannot replace a newer choice", async (t) => {
	const { store } = await fixture(t),
		state = (await store.catalog()).primary;
	await assert.rejects(
		store.savePrimary({
			division: "perek",
			unit_id: "51",
			image_id: "51/a-v1",
			revision: state.revision,
		}),
		{ status: 422 },
	);
	assert.deepEqual((await store.catalog()).primary, state);
	await assert.rejects(
		store.savePrimary({
			division: "parasha",
			unit_id: 13,
			image_id: "51/b-v1",
			revision: state.revision,
		}),
		{ status: 422 },
	);
	await assert.rejects(
		store.savePrimary({
			division: "perek",
			unit_id: 52,
			image_id: "51/a-v1",
			revision: state.revision,
		}),
		{ status: 422 },
	);
	const outcomes = await Promise.allSettled(
		["51/a-v1", "51/b-v1"].map((image_id) =>
			store.savePrimary({
				division: "perek",
				unit_id: 51,
				image_id,
				revision: state.revision,
			}),
		),
	);
	assert.equal(
		outcomes.filter((outcome) => outcome.status === "fulfilled").length,
		1,
	);
	assert.equal(
		outcomes.find((outcome) => outcome.status === "rejected").reason.status,
		409,
	);
});
test("corrupt primary choices do not block image editing or get overwritten", async (t) => {
	const { root, store } = await fixture(t);
	await writeFile(join(root, "primary-image-selections.json"), "broken JSON");
	const catalog = await store.catalog();
	assert.equal(catalog.images.length, 2);
	assert.match(catalog.primary.error, /JSON/u);
	await assert.rejects(
		store.savePrimary({
			division: "perek",
			unit_id: 51,
			image_id: "51/a-v1",
			revision: "invalid",
		}),
		{ status: 422 },
	);
	assert.equal(
		await readFile(join(root, "primary-image-selections.json"), "utf8"),
		"broken JSON",
	);
});

test("separate editor stores serialize the whole library write and preserve both readings on retry", async (t) => {
	const { root, store } = await fixture(t);
	const other = await createStore({
		root,
		from: 51,
		to: 51,
		chapters,
		readingUnits,
	});
	const revision = (await store.catalog()).primary.revision;
	const requests = [
		{ division: "perek", unit_id: 51, image_id: "51/b-v1", revision },
		{ division: "parasha", unit_id: 13, image_id: "51/a-v1", revision },
	];
	const results = await Promise.allSettled([
		store.savePrimary(requests[0]),
		other.savePrimary(requests[1]),
	]);
	assert.equal(
		results.filter((result) => result.status === "fulfilled").length,
		1,
	);
	const losing = results.findIndex((result) => result.status === "rejected");
	assert.equal(results[losing].reason.status, 409);
	await other.savePrimary({
		...requests[losing],
		revision: (await other.catalog()).primary.revision,
	});
	assert.equal((await store.catalog()).primary.selections.length, 2);
	assert.ok(!(await readdir(root)).includes(".primary-image-selections.lock"));
	const lock = join(root, ".primary-image-selections.lock");
	await writeFile(lock, "another editor owns this lock");
	await assert.rejects(
		store.savePrimary({
			...requests[0],
			revision: (await store.catalog()).primary.revision,
		}),
		{ status: 409 },
	);
	assert.equal(await readFile(lock, "utf8"), "another editor owns this lock");
	await unlink(lock);
});

test("cross-chapter readings outside the folder window remain selectable and stale selections remain resettable", async (t) => {
	const { root } = await fixture(t);
	const file = join(root, "51/a-v1/manifest.json");
	const manifest = JSON.parse(await readFile(file, "utf8"));
	manifest.editorial.verse_ranges = [
		{ perek_id: 51, pasuk_from: 3, pasuk_to: 3 },
		{ perek_id: 52, pasuk_from: 1, pasuk_to: 1 },
	];
	await writeFile(file, JSON.stringify(manifest));
	const outside = {
		division: "masora",
		unitId: 160,
		heading: "קריאה בפרק הבא",
		ranges: [
			{ start: { perekId: 52, pasuk: 1 }, end: { perekId: 52, pasuk: 5 } },
		],
	};
	const extendedChapters = new Map([
		...chapters,
		[52, { id: 52, label: "שמות ב", verses: Array(5).fill("פסוק") }],
	]);
	const store = await createStore({
		root,
		from: 51,
		to: 51,
		chapters: extendedChapters,
		readingUnits: [...readingUnits, outside],
	});
	let catalog = await store.catalog();
	assert.ok(
		catalog.readingUnits.some(
			(unit) => unit.division === "masora" && unit.unitId === 160,
		),
	);
	assert.ok(catalog.images[0].eligiblePrimaryScopes.includes("masora:160"));
	await store.savePrimary({
		division: "masora",
		unit_id: 160,
		image_id: "51/a-v1",
		revision: catalog.primary.revision,
	});
	const current = await store.image("51/a-v1");
	await store.save(
		current.id,
		{
			...current.editorial,
			verse_ranges: [{ perek_id: 51, pasuk_from: 3, pasuk_to: 3 }],
		},
		current.revision,
	);
	catalog = await store.catalog();
	assert.ok(!catalog.images[0].eligiblePrimaryScopes.includes("masora:160"));
	assert.ok(
		catalog.readingUnits.some(
			(unit) => unit.division === "masora" && unit.unitId === 160,
		),
	);
	await store.savePrimary({
		division: "masora",
		unit_id: 160,
		image_id: null,
		revision: catalog.primary.revision,
	});
	assert.equal((await store.catalog()).primary.selections[0].image_id, null);
});
test("HTTP primary saves share the editor origin and request guards", async (t) => {
	const { root } = await fixture(t),
		server = await startEditor({
			root,
			from: 51,
			to: 51,
			chapters,
			readingUnits,
			port: 0,
		});
	t.after(
		() =>
			new Promise((done) => {
				server.closeAllConnections();
				server.close(done);
			}),
	);
	const base = `http://127.0.0.1:${server.address().port}`,
		catalog = await (await fetch(`${base}/api/catalog`)).json();
	const body = JSON.stringify({
		division: "perek",
		unit_id: 51,
		image_id: "51/a-v1",
		revision: catalog.primary.revision,
	});
	assert.equal(
		(
			await fetch(`${base}/api/primary`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body,
			})
		).status,
		403,
	);
	const result = await fetch(`${base}/api/primary`, {
		method: "PUT",
		headers: { "Content-Type": "application/json", "X-Image-Editor": "1" },
		body,
	});
	assert.equal(result.status, 200);
	assert.equal((await result.json()).selections.length, 1);
});

test("the first qualifying range save supplies new primary controls without a catalogue refresh", async (t) => {
	const { root } = await fixture(t);
	const newlyCovered = {
		division: "masora",
		unitId: 200,
		heading: "פרשה חדשה",
		ranges: [
			{ start: { perekId: 51, pasuk: 15 }, end: { perekId: 51, pasuk: 18 } },
		],
	};
	const store = await createStore({
		root,
		from: 51,
		to: 51,
		chapters,
		readingUnits: [...readingUnits, newlyCovered],
	});
	const clientCatalog = await store.catalog();
	assert.ok(!clientCatalog.readingUnits.some((unit) => unit.unitId === 200));
	const current = clientCatalog.images[0];
	const saved = await store.save(
		current.id,
		{
			...current.editorial,
			verse_ranges: [{ perek_id: 51, pasuk_from: 15, pasuk_to: 15 }],
		},
		current.revision,
	);
	clientCatalog.readingUnits = mergeReadingUnits(
		clientCatalog.readingUnits,
		saved.readingUnits,
	);
	assert.ok(
		primaryTargets(clientCatalog, saved).some(
			(unit) => unit.division === "masora" && unit.unitId === 200,
		),
	);
	const primary = await store.savePrimary({
		division: "masora",
		unit_id: 200,
		image_id: saved.id,
		revision: clientCatalog.primary.revision,
	});
	assert.equal(primary.selections[0].image_id, saved.id);
	assert.equal(
		mergeReadingUnits(clientCatalog.readingUnits, saved.readingUnits).length,
		clientCatalog.readingUnits.length,
	);
});
