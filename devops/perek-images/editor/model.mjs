import { imageMatchesReadingTarget } from "./reading-units.mjs";
import { createHash, randomUUID } from "node:crypto";
import {
	lstat,
	mkdir,
	readFile,
	readdir,
	realpath,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { createPrimaryStore } from "./primary-store.mjs";

export class EditorError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}
const hash = (value) => createHash("sha256").update(value).digest("hex");
const count = (text) => [...text].length;
const missing = (error) => error.code === "ENOENT";
const invalidFilePart = (value) =>
	/[\\/:]/u.test(value) ||
	[...value].some((character) => character.codePointAt(0) < 32);
const inside = (root, path) => {
	const rel = relative(root, path);
	return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
};

export function hebrewNumber(number) {
	let result = "";
	for (const [value, letter] of [
		[400, "ת"],
		[300, "ש"],
		[200, "ר"],
		[100, "ק"],
		[90, "צ"],
		[80, "פ"],
		[70, "ע"],
		[60, "ס"],
		[50, "נ"],
		[40, "מ"],
		[30, "ל"],
		[20, "כ"],
	]) {
		while (number >= value) {
			result += letter;
			number -= value;
		}
	}
	if (number === 15) return `${result}טו`;
	if (number === 16) return `${result}טז`;
	if (number >= 10) {
		result += "י";
		number -= 10;
	}
	return result + ("אבגדהוזחט"[number - 1] ?? "");
}

export async function readBible(file, books = null) {
	books ??= JSON.parse(await readFile(file, "utf8"));
	const chapters = new Map();
	for (const book of books)
		for (const volume of book.additionals ?? [book]) {
			for (const [index, chapter] of volume.perakim.entries()) {
				const id = volume.perekFrom + index;
				const name = volume.name ?? book.name;
				chapters.set(id, {
					id,
					label: `${name} ${hebrewNumber(index + 1)}`,
					verses: chapter.pesukim.map((verse) =>
						verse.segments
							.filter((segment) => segment.type === "qri")
							.map((segment) => segment.value)
							.join(" ")
							.replace(/־\s+/gu, "־"),
					),
				});
			}
		}
	return chapters;
}

export function validateEditorial(input, anchor, chapters) {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw new EditorError(422, "נתוני העריכה חסרים");
	for (const [field, max, required, label] of [
		["alt_text", 500, true, "טקסט חלופי"],
		["caption", 20000, true, "כיתוב"],
		["description", 500, false, "תיאור"],
		["credit", 255, false, "קרדיט"],
		["caption_markdown", 24000, false, "כיתוב מודגש"],
	]) {
		const value = input[field];
		if (value != null && typeof value !== "string")
			throw new EditorError(422, `${label}: יש להזין טקסט`);
		if (required && !value?.trim())
			throw new EditorError(422, `${label}: שדה חובה`);
		if (value && count(value) > max)
			throw new EditorError(422, `${label}: עד ${max} תווים`);
	}
	if (
		input.caption_markdown &&
		input.caption_markdown.replace(/\*\*(.+?)\*\*/gsu, "$1") !== input.caption
	)
		throw new EditorError(422, "הכיתוב המודגש אינו תואם לכיתוב הרגיל");
	if (
		!Array.isArray(input.verse_ranges) ||
		!input.verse_ranges.length ||
		input.verse_ranges.length > 100
	)
		throw new EditorError(422, "יש להוסיף לפחות טווח פסוקים אחד (עד 100)");
	const ranges = input.verse_ranges
		.map((range) => {
			const { perek_id, pasuk_from, pasuk_to } = range ?? {};
			const chapter = chapters.get(perek_id);
			if (
				!Number.isInteger(perek_id) ||
				!chapter ||
				!Number.isInteger(pasuk_from) ||
				!Number.isInteger(pasuk_to) ||
				pasuk_from < 1 ||
				pasuk_to < pasuk_from ||
				pasuk_to > chapter.verses.length
			)
				throw new EditorError(
					422,
					"טווח פסוקים לא תקין. יש לבדוק את הפרק ואת מספרי הפסוקים",
				);
			return { ...range, perek_id, pasuk_from, pasuk_to };
		})
		.sort((a, b) => a.perek_id - b.perek_id || a.pasuk_from - b.pasuk_from);
	if (!ranges.some((range) => range.perek_id === anchor))
		throw new EditorError(422, "לפחות טווח אחד חייב להשתייך לפרק של התמונה");
	for (let index = 1; index < ranges.length; index++)
		if (
			ranges[index].perek_id === ranges[index - 1].perek_id &&
			ranges[index].pasuk_from <= ranges[index - 1].pasuk_to
		)
			throw new EditorError(422, "טווחי הפסוקים חופפים");
	return {
		perek_id: anchor,
		alt_text: input.alt_text,
		caption: input.caption,
		caption_markdown: input.caption_markdown || null,
		description: input.description ?? null,
		credit: input.credit || null,
		verse_ranges: ranges,
	};
}

export async function createStore({ root, from, to, chapters, readingUnits }) {
	root = await realpath(root);
	readingUnits ??= [...chapters.values()].map(({ id, label, verses }) => ({
		division: "perek",
		unitId: id,
		heading: label,
		ranges: [
			{
				start: { perekId: id, pasuk: 1 },
				end: { perekId: id, pasuk: verses.length },
			},
		],
	}));
	const primaryStore = createPrimaryStore({ root, units: readingUnits, image });
	const locks = new Map();
	async function folder(id) {
		const [chapter, slug, ...extra] = id.split("/");
		const perek = Number(chapter);
		if (
			extra.length ||
			!/^\d+$/u.test(chapter) ||
			!Number.isInteger(perek) ||
			perek < from ||
			perek > to ||
			!slug ||
			slug.startsWith(".") ||
			invalidFilePart(slug)
		)
			throw new EditorError(404, "התמונה לא נמצאה");
		const path = await realpath(join(root, chapter, slug));
		if (!inside(root, path) || !(await lstat(path)).isDirectory())
			throw new EditorError(404, "התמונה לא נמצאה");
		return { path, perek, slug };
	}
	async function rawManifest(path) {
		const file = join(path, "manifest.json");
		try {
			if (!(await lstat(file)).isFile())
				throw new EditorError(422, "קובץ הנתונים אינו קובץ רגיל");
			return await readFile(file, "utf8");
		} catch (error) {
			if (missing(error)) return null;
			throw error;
		}
	}
	function parse(raw, perek) {
		if (raw === null) return { schema_version: 2, perek_id: perek };
		let manifest;
		try {
			manifest = JSON.parse(raw.replace(/^\uFEFF/u, ""));
		} catch {
			throw new EditorError(
				422,
				"קובץ הנתונים אינו JSON תקין. לא ניתן לדרוס אותו בעורך",
			);
		}
		if (
			!manifest ||
			Array.isArray(manifest) ||
			typeof manifest !== "object" ||
			(manifest.perek_id != null && manifest.perek_id !== perek) ||
			(manifest.editorial?.perek_id != null &&
				manifest.editorial.perek_id !== perek)
		)
			throw new EditorError(422, "מזהה הפרק בקובץ הנתונים אינו תואם לתיקייה");
		return manifest;
	}
	async function image(id) {
		const { path, perek, slug } = await folder(id);
		const raw = await rawManifest(path);
		let manifest = {},
			error = null;
		try {
			manifest = parse(raw, perek);
		} catch (failure) {
			error = failure.message;
		}
		const files = (await readdir(path, { withFileTypes: true }))
			.filter(
				(entry) =>
					entry.isFile() && /\.(png|jpe?g|webp|avif)$/iu.test(entry.name),
			)
			.map((entry) => entry.name);
		const preferred = manifest.variants?.find(
			(variant) => variant.format === "webp",
		)?.file;
		const preview = files.includes(preferred)
			? preferred
			: (files.find((name) => /^original\./iu.test(name)) ?? files[0]);
		const editorial = manifest.editorial ?? {
			perek_id: perek,
			alt_text: "",
			caption: "",
			description: "",
			credit: null,
			verse_ranges: [],
		};
		let issues = [];
		try {
			validateEditorial(editorial, perek, chapters);
		} catch (failure) {
			issues = [failure.message];
		}
		const entry = {
			id,
			perek_id: perek,
			slug,
			revision: hash(raw ?? ""),
			editorial,
			error,
			issues,
			preview: preview
				? `/media/${perek}/${encodeURIComponent(slug)}/${encodeURIComponent(preview)}`
				: null,
			dimensions: manifest.master
				? `${manifest.master.width} × ${manifest.master.height}`
				: null,
			variants: manifest.variants?.length ?? 0,
		};
		entry.eligiblePrimaryScopes = readingUnits
			.filter((target) => imageMatchesReadingTarget(entry, target))
			.map((target) => `${target.division}:${target.unitId}`);
		return entry;
	}
	async function catalog() {
		const entries = [];
		for (let perek = from; perek <= to; perek++) {
			let directories = [];
			try {
				directories = await readdir(join(root, String(perek)), {
					withFileTypes: true,
				});
			} catch (error) {
				if (!missing(error)) throw error;
			}
			for (const entry of directories
				.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
				.sort((a, b) => a.name.localeCompare(b.name))) {
				try {
					entries.push(await image(`${perek}/${entry.name}`));
				} catch (error) {
					entries.push({
						id: `${perek}/${entry.name}`,
						perek_id: perek,
						slug: entry.name,
						error: error.status ? error.message : "לא ניתן לקרוא את התמונה",
						issues: [],
					});
				}
			}
		}
		const primary = await primaryStore
			.state()
			.catch((error) => ({ error: error.message, selections: [] }));
		const exposedScopes = new Set(
			entries.flatMap((entry) => entry.eligiblePrimaryScopes ?? []),
		);
		const imageIds = new Set(entries.map((entry) => entry.id));
		for (const choice of primary.selections)
			if (imageIds.has(choice.image_id))
				exposedScopes.add(`${choice.division}:${choice.unit_id}`);
		return {
			library_id: hash(root).slice(0, 16),
			readingUnits: readingUnits.filter((unit) =>
				exposedScopes.has(`${unit.division}:${unit.unitId}`),
			),
			primary,
			from,
			to,
			images: entries,
			chapters: [...chapters.values()].map(({ id, label, verses }) => ({
				id,
				label,
				verse_count: verses.length,
			})),
		};
	}
	async function save(id, input, revision) {
		const previous = locks.get(id) ?? Promise.resolve();
		const operation = previous
			.catch(() => {})
			.then(async () => {
				const { path, perek } = await folder(id);
				const raw = await rawManifest(path);
				if (typeof revision !== "string" || revision !== hash(raw ?? ""))
					throw new EditorError(
						409,
						"הקובץ השתנה מחוץ לעורך. יש לטעון מחדש לפני שמירה; הטיוטה שלך נשמרת בדפדפן",
					);
				const manifest = parse(raw, perek);
				const editorial = validateEditorial(input, perek, chapters);
				const updated = {
					...manifest,
					editorial: { ...manifest.editorial, ...editorial },
				};
				const backup = join(root, ".metadata-editor-backups");
				await mkdir(backup, { recursive: true });
				if (!inside(root, await realpath(backup)))
					throw new EditorError(
						422,
						"תיקיית הגיבוי נמצאת מחוץ לתיקיית התמונות",
					);
				if (raw !== null)
					await writeFile(
						join(backup, `${hash(id).slice(0, 16)}-${hash(raw)}.json`),
						raw,
						{ flag: "wx" },
					).catch((error) => {
						if (error.code !== "EEXIST") throw error;
					});
				const temp = join(path, `.manifest-${randomUUID()}.tmp`);
				try {
					await writeFile(temp, `${JSON.stringify(updated, null, 2)}\n`, {
						flag: "wx",
					});
					if (hash((await rawManifest(path)) ?? "") !== revision)
						throw new EditorError(
							409,
							"הקובץ השתנה בזמן השמירה. יש לטעון מחדש",
						);
					await rename(temp, join(path, "manifest.json"));
				} finally {
					await unlink(temp).catch((error) => {
						if (!missing(error)) throw error;
					});
				}
				const saved = await image(id);
				return {
					...saved,
					readingUnits: readingUnits.filter((unit) =>
						saved.eligiblePrimaryScopes.includes(
							`${unit.division}:${unit.unitId}`,
						),
					),
				};
			});
		locks.set(id, operation);
		try {
			return await operation;
		} finally {
			if (locks.get(id) === operation) locks.delete(id);
		}
	}
	async function media(id, name) {
		const { path } = await folder(id);
		if (
			!name ||
			invalidFilePart(name) ||
			name.startsWith(".") ||
			!/\.(png|jpe?g|webp|avif)$/iu.test(name)
		)
			throw new EditorError(404, "הקובץ לא נמצא");
		const file = join(path, name);
		if (!(await lstat(file)).isFile() || !inside(root, await realpath(file)))
			throw new EditorError(404, "הקובץ לא נמצא");
		return file;
	}
	return { catalog, image, save, media, savePrimary: primaryStore.save };
}
