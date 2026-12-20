import assert from "node:assert/strict";
import {
	mkdtemp,
	mkdir,
	readFile,
	readdir,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { test } from "node:test";
import {
	createStore,
	hebrewNumber,
	readBible,
	validateEditorial,
} from "./model.mjs";
import { startEditor } from "./server.mjs";
import {
	clearMatchingDraft,
	replaceMatchingDraft,
	editedRanges,
	toggleBold,
} from "./public/state.js";

test("draft completion clears only the exact submitted recovery record", () => {
	const records = new Map([["image", "tab A draft"]]);
	const storage = {
		getItem: (key) => records.get(key) ?? null,
		setItem: (key, value) => records.set(key, value),
		removeItem: (key) => records.delete(key),
	};
	// Another tab (or a newer edit while a reload/save is pending) owns this record.
	storage.setItem("image", "tab B newer draft");
	assert.equal(clearMatchingDraft(storage, "image", "tab A draft"), false);
	assert.equal(
		replaceMatchingDraft(storage, "image", "tab A draft", "new revision"),
		false,
	);
	assert.equal(storage.getItem("image"), "tab B newer draft");
	assert.equal(clearMatchingDraft(storage, "image", "tab B newer draft"), true);
});
test("repeating Bold toggles emphasis without adding caption asterisks", () => {
	const first = toggleBold("משה", 0, 3);
	assert.equal(first.text, "**משה**");
	assert.deepEqual(toggleBold(first.text, first.start, first.end), {
		text: "משה",
		start: 0,
		end: 3,
	});
	assert.equal(toggleBold(first.text, 0, first.text.length).text, "משה");
	assert.equal(toggleBold("משה", 0, 0).text, "משה");
	const mixed = "**משה** פגש את **אהרן**";
	assert.equal(toggleBold(mixed, 0, mixed.length).text, "**משה פגש את אהרן**");
	assert.equal(toggleBold("**משה**", 3, 4).text, "**מ**ש**ה**");
	const literal = "משה ** אהרן",
		firstLiteral = toggleBold(literal, 0, 4);
	const guarded = toggleBold(firstLiteral.text, 8, firstLiteral.text.length);
	assert.ok(guarded.warning);
	assert.equal(guarded.text, firstLiteral.text);
	const caption = guarded.text.replace(/\*\*(.+?)\*\*/gsu, "$1");
	assert.equal(caption, literal);
	assert.equal(
		validateEditorial(
			{ ...editorial(), caption, caption_markdown: guarded.text },
			51,
			chapters,
		).caption,
		literal,
	);
});
test("range extensions survive a credit-only edit and coordinate changes", () => {
	const original = [
		{ perek_id: 51, pasuk_from: 7, pasuk_to: 7, note: "selection rationale" },
	];
	const updated = editedRanges(original, [
		{ perek_id: 51, pasuk_from: 7, pasuk_to: 8 },
	]);
	assert.equal(
		validateEditorial({ ...editorial(), verse_ranges: updated }, 51, chapters)
			.verse_ranges[0].note,
		"selection rationale",
	);
});

const chapters = new Map([
	[51, { id: 51, label: "שמות א", verses: Array(22).fill("וּבְנֵ֣י יִשְׂרָאֵ֗ל") }],
	[52, { id: 52, label: "שמות ב", verses: Array(25).fill("טקסט") }],
	[69, { id: 69, label: "שמות יט", verses: Array(25).fill("טקסט") }],
	[70, { id: 70, label: "שמות כ", verses: Array(23).fill("טקסט") }],
]);
const editorial = () => ({
	perek_id: 51,
	alt_text: "תינוקות במצרים",
	caption: "וּבְנֵ֣י יִשְׂרָאֵ֗ל",
	caption_markdown: "**וּבְנֵ֣י יִשְׂרָאֵ֗ל**",
	description: "וּבְנֵ֣י יִשְׂרָאֵ֗ל",
	credit: null,
	verse_ranges: [{ perek_id: 51, pasuk_from: 7, pasuk_to: 7 }],
});
async function fixture(t) {
	const root = await mkdtemp(join(tmpdir(), "perek-editor-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const directory = join(root, "51", "test-v1");
	await mkdir(directory, { recursive: true });
	const manifest = {
		schema_version: 2,
		perek_id: 51,
		source: { sha256: "source", width: 1600, height: 900 },
		master: { width: 1600, height: 900 },
		variants: [
			{
				format: "webp",
				file: "preview.webp",
				sha256: "asset-hash",
				s3_key: "existing-key",
			},
		],
		future_field: { preserve: true },
		editorial: { ...editorial(), future_editorial: "preserve" },
	};
	const raw = `${JSON.stringify(manifest, null, 2)}\n`;
	await writeFile(join(directory, "manifest.json"), raw);
	await writeFile(
		join(directory, "preview.webp"),
		Buffer.from("image fixture"),
	);
	return {
		root,
		directory,
		manifest,
		raw,
		store: await createStore({ root, from: 51, to: 70, chapters }),
	};
}

test("range validation supports disjoint and cross-chapter references and preserves scripture", () => {
	const input = editorial();
	input.verse_ranges = [
		{ perek_id: 52, pasuk_from: 1, pasuk_to: 3 },
		{ perek_id: 51, pasuk_from: 10, pasuk_to: 10 },
		...input.verse_ranges,
	];
	const result = validateEditorial(input, 51, chapters);
	assert.deepEqual(
		result.verse_ranges.map((range) => range.pasuk_from),
		[7, 10, 1],
	);
	assert.equal(result.caption, input.caption);
	assert.equal(result.caption_markdown, input.caption_markdown);
	for (const ranges of [
		[],
		[{ perek_id: 51, pasuk_from: 0, pasuk_to: 1 }],
		[{ perek_id: 51, pasuk_from: 7, pasuk_to: 23 }],
		[{ perek_id: 51, pasuk_from: 8, pasuk_to: 7 }],
		[{ perek_id: 52, pasuk_from: 1, pasuk_to: 1 }],
		[{ perek_id: 51, pasuk_from: 7.5, pasuk_to: 8 }],
		[
			{ perek_id: 51, pasuk_from: 7, pasuk_to: 8 },
			{ perek_id: 51, pasuk_from: 8, pasuk_to: 9 },
		],
	])
		assert.throws(() =>
			validateEditorial({ ...input, verse_ranges: ranges }, 51, chapters),
		);
});
test("DB field limits allow long captions and reject oversized descriptions and mismatched emphasis", () => {
	assert.doesNotThrow(() =>
		validateEditorial(
			{ ...editorial(), caption: "א".repeat(1200), caption_markdown: null },
			51,
			chapters,
		),
	);
	assert.throws(
		() =>
			validateEditorial(
				{ ...editorial(), description: "א".repeat(501) },
				51,
				chapters,
			),
		/500/u,
	);
	assert.throws(
		() => validateEditorial({ ...editorial(), alt_text: " " }, 51, chapters),
		/חובה/u,
	);
	assert.throws(
		() =>
			validateEditorial(
				{ ...editorial(), credit: "א".repeat(256) },
				51,
				chapters,
			),
		/255/u,
	);
	assert.throws(
		() =>
			validateEditorial(
				{ ...editorial(), caption_markdown: "**אחר**" },
				51,
				chapters,
			),
		/תואם/u,
	);
});
test("saving preserves all technical and unknown fields, writes a verbatim backup, and detects stale revisions", async (t) => {
	const { root, directory, manifest, raw, store } = await fixture(t);
	const image = await store.image("51/test-v1");
	const updated = await store.save(
		image.id,
		{ ...editorial(), credit: "מאייר" },
		image.revision,
	);
	const actual = JSON.parse(
		await readFile(join(directory, "manifest.json"), "utf8"),
	);
	assert.deepEqual(actual, {
		...manifest,
		editorial: { ...manifest.editorial, credit: "מאייר" },
	});
	const backups = await readdir(join(root, ".metadata-editor-backups"));
	assert.equal(backups.length, 1);
	assert.equal(
		await readFile(
			join(root, ".metadata-editor-backups", backups.at(0)),
			"utf8",
		),
		raw,
	);
	assert.notEqual(updated.revision, image.revision);
	await assert.rejects(store.save(image.id, editorial(), image.revision), {
		status: 409,
	});
	assert.deepEqual((await readdir(directory)).sort(), [
		"manifest.json",
		"preview.webp",
	]);
});
test("concurrent writes with the same revision cannot silently overwrite each other", async (t) => {
	const { store } = await fixture(t),
		image = await store.image("51/test-v1");
	const results = await Promise.allSettled([
		store.save(image.id, { ...editorial(), credit: "א" }, image.revision),
		store.save(image.id, { ...editorial(), credit: "ב" }, image.revision),
	]);
	assert.equal(
		results.filter((result) => result.status === "fulfilled").length,
		1,
	);
	assert.equal(
		results.find((result) => result.status === "rejected").reason.status,
		409,
	);
});
test("new folders are discovered and original-only folders can receive staging metadata", async (t) => {
	const { root, store } = await fixture(t);
	assert.equal((await store.catalog()).images.length, 1);
	await mkdir(join(root, "69", "new-v1"), { recursive: true });
	await writeFile(join(root, "69", "new-v1", "original.png"), "fixture");
	const added = (await store.catalog()).images.find(
		(image) => image.perek_id === 69,
	);
	assert.equal(added.preview, "/media/69/new-v1/original.png");
	assert.equal(added.issues.length, 1);
	await store.save(
		added.id,
		{
			...editorial(),
			verse_ranges: [{ perek_id: 69, pasuk_from: 4, pasuk_to: 4 }],
		},
		added.revision,
	);
	const manifest = JSON.parse(
		await readFile(join(root, "69", "new-v1", "manifest.json"), "utf8"),
	);
	assert.equal(manifest.editorial.perek_id, 69);
	assert.equal(manifest.variants, undefined);
});
test("corrupt manifests remain untouched and path traversal or symlink escapes are rejected", async (t) => {
	const { root, directory, store } = await fixture(t);
	await writeFile(join(directory, "manifest.json"), "not JSON");
	const broken = await store.image("51/test-v1");
	assert.match(broken.error, /JSON/u);
	await assert.rejects(store.save(broken.id, editorial(), broken.revision), {
		status: 422,
	});
	assert.equal(
		await readFile(join(directory, "manifest.json"), "utf8"),
		"not JSON",
	);
	for (const id of [
		"51/../../outside",
		"50/test-v1",
		"51/..",
		"51/a\\b",
		"51/a:b",
	])
		await assert.rejects(store.image(id), { status: 404 });
	await assert.rejects(store.media("51/test-v1", "../manifest.json"), {
		status: 404,
	});
	const outside = await mkdtemp(join(tmpdir(), "perek-editor-outside-"));
	t.after(() => rm(outside, { recursive: true, force: true }));
	await symlink(outside, join(root, "51", "escape"), "junction");
	await assert.rejects(store.image("51/escape"), { status: 404 });
});
test("HTTP editor serves the app and media and blocks foreign origins and unmarked writes", async (t) => {
	const { root, raw, directory } = await fixture(t),
		server = await startEditor({ root, chapters, port: 0 });
	t.after(
		() =>
			new Promise((done) => {
				server.closeAllConnections();
				server.close(done);
			}),
	);
	const base = `http://127.0.0.1:${server.address().port}`;
	const response = await fetch(base);
	assert.equal(response.status, 200);
	assert.match(await response.text(), /dir="rtl"/u);
	assert.match(
		response.headers.get("content-security-policy"),
		/frame-ancestors 'none'/u,
	);
	const catalog = await (await fetch(`${base}/api/catalog`)).json();
	const image = catalog.images.at(0);
	assert.equal(catalog.images.length, 1);
	assert.equal(
		await (await fetch(`${base}${image.preview}`)).text(),
		"image fixture",
	);
	assert.equal(
		(
			await fetch(`${base}/api/catalog`, {
				headers: { Origin: "https://evil.example" },
			})
		).status,
		403,
	);
	const foreignHostStatus = await new Promise((done, reject) => {
		const req = request(
			`${base}/api/catalog`,
			{ headers: { Host: "evil.example" } },
			(res) => {
				res.resume();
				res.on("end", () => done(res.statusCode));
			},
		);
		req.on("error", reject);
		req.end();
	});
	assert.equal(foreignHostStatus, 403);
	const payload = {
		id: image.id,
		revision: image.revision,
		editorial: editorial(),
	};
	assert.equal(
		(
			await fetch(`${base}/api/image`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			})
		).status,
		403,
	);
	assert.equal(await readFile(join(directory, "manifest.json"), "utf8"), raw);
	const updated = await fetch(`${base}/api/image`, {
		method: "PUT",
		headers: { "Content-Type": "application/json", "X-Image-Editor": "1" },
		body: JSON.stringify({
			...payload,
			editorial: { ...payload.editorial, credit: "נשמר" },
		}),
	});
	assert.equal(updated.status, 200);
	assert.equal((await updated.json()).editorial.credit, "נשמר");
});
test("UTF-8 scripture survives HTTP chunks split inside a Hebrew character", async (t) => {
	const { root, store } = await fixture(t),
		server = await startEditor({ root, chapters, port: 0 });
	t.after(
		() =>
			new Promise((done) => {
				server.closeAllConnections();
				server.close(done);
			}),
	);
	const image = await store.image("51/test-v1"),
		payload = Buffer.from(
			JSON.stringify({
				id: image.id,
				revision: image.revision,
				editorial: { ...editorial(), credit: "שָׁלוֹם" },
			}),
		);
	const status = await new Promise((done, reject) => {
		const req = request(
			{
				hostname: "127.0.0.1",
				port: server.address().port,
				path: "/api/image",
				method: "PUT",
				headers: { "Content-Type": "application/json", "X-Image-Editor": "1" },
			},
			(res) => {
				res.resume();
				res.on("end", () => done(res.statusCode));
			},
		);
		req.on("error", reject);
		const split = payload.indexOf(Buffer.from("שָׁלוֹם")) + 1;
		req.write(payload.subarray(0, split));
		setImmediate(() => req.end(payload.subarray(split)));
	});
	assert.equal(status, 200);
	assert.equal((await store.image(image.id)).editorial.credit, "שָׁלוֹם");
});
test("canonical loader handles volume boundaries and keeps Hebrew references plain", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "perek-bible-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const file = join(root, "bible.json");
	await writeFile(
		file,
		JSON.stringify([
			{
				name: "שמות",
				perekFrom: 51,
				perakim: [
					{
						pesukim: [
							{
								segments: [
									{ type: "qri", value: "בְנֵי־" },
									{ type: "qri", value: "יִשְׂרָאֵל" },
									{ type: "ktiv", value: "excluded" },
								],
							},
						],
					},
				],
			},
		]),
	);
	const actual = await readBible(file);
	assert.equal(actual.get(51).label, "שמות א");
	assert.equal(actual.get(51).verses[0], "בְנֵי־יִשְׂרָאֵל");
	assert.equal(hebrewNumber(15), "טו");
	assert.equal(hebrewNumber(16), "טז");
	assert.equal(hebrewNumber(70), "ע");
});
