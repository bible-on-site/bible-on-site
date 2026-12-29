#!/usr/bin/env node
// Imports the Sefer Torah layout — the exact word on which every row of
// the common 245-column, 42-row scroll begins and ends — into the shared
// curated source `web/bible-on-site/src/data/parasha/torah-scroll-layout.json`.
//
// Source: tikkun.io `src/data/pages/torah/{1..245}.json` (MIT), pinned to a
// reviewed commit. Only the layout and the consonantal spelling are used:
// every source word is matched to a canonical corpus segment, and the JSON
// stores coordinates. Wherever the scroll's letters differ from the corpus
// (which follows the Leningrad codex) a `spelling` override is stored. See
// docs/data/torah-scroll-layout.md for provenance and verification.
//
//   node devops/import-torah-scroll-layout.mjs [--source <checkout>]
//   node devops/import-torah-scroll-layout.mjs --check
//
// Without --source the pinned files are fetched from GitHub. --check is
// offline: it re-verifies the committed JSON against the canonical corpus.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "web/bible-on-site/src/data");
const OUT = join(DATA, "parasha/torah-scroll-layout.json");
const COMMIT = "57ba104e8de055cf92d3cf6aa91245bd92b34d60";
const RAW_URL = `https://raw.githubusercontent.com/akivajgordon/tikkun.io/${COMMIT}/src/data/pages/torah`;

/** Open and closed sections in the Torah, as counted by the Rambam. */
const OPEN_SECTIONS = 290;
const CLOSED_SECTIONS = 379;
const COLUMNS = 245;
const ROWS = 42;
const SEFER_GAP_ROWS = 4;
const SONG_OF_THE_SEA = { column: 78, firstRow: 6, lastRow: 35 };

/** Letters per sefer in Ashkenazi and Sephardi scrolls — 304,805 in all. */
const LETTERS = {
	בראשית: 78064,
	שמות: 63529,
	ויקרא: 44790,
	במדבר: 63530,
	דברים: 54892,
};

/**
 * The nine places where Yemenite scrolls (whose spelling the source follows)
 * differ from Ashkenazi and Sephardi ones: `perekId:pasuk` → [source, ours].
 */
const COMMON_READINGS = {
	"4:13": ["מנשא", "מנשוא"],
	"7:11": ["מעינת", "מעינות"],
	"9:29": ["ויהיו", "ויהי"],
	"75:31": ["תעשה", "תיעשה"],
	"78:26": ["האפד", "האפוד"],
	"118:17": ["בשמת", "בשמות"],
	"127:10": ["חדשיכם", "חדשכם"],
	"139:5": ["בער", "בעור"],
	"176:2": ["דכא", "דכה"],
};

/**
 * Row ends where the source differs from the printed 245-column tiqqun:
 * [column, row, words]. 1 takes the first word of the next row, -1 gives the
 * last word to it. Applied in order.
 */
const PRINTED_ROW_ENDS = [
	[16, 37, -1],
	[82, 22, 1],
	[82, 23, 1],
	[83, 12, 1],
	[83, 13, 1],
	[83, 14, 1],
	[83, 28, -1],
	[83, 29, -1],
	[83, 30, -1],
	[83, 31, -1],
	[88, 15, 1],
];

/**
 * Letters written unusually — `perekId:pasuk`, word, letter index, form.
 * Only the forms the Jewish Encyclopedia's Masoretic table lists without
 * reservation; disputed large letters are deliberately left out.
 */
const SPECIAL_LETTERS = [
	["1:1", "בראשית", 0, "large"],
	["2:4", "בהבראם", 1, "small"],
	["23:2", "ולבכתה", 3, "small"],
	["27:46", "קצתי", 0, "small"],
	["84:7", "נצר", 0, "large"],
	["84:14", "אחר", 2, "large"],
	["91:1", "ויקרא", 4, "small"],
	["96:2", "מוקדה", 0, "small"],
	["101:42", "גחון", 2, "large"],
	["103:33", "והתגלח", 3, "large"],
	["131:17", "יגדל", 0, "large"],
	["142:11", "פינחס", 1, "small"],
	["142:12", "שלום", 2, "broken"],
	["144:5", "משפטן", 4, "large"],
	["159:4", "שמע", 2, "large"],
	["159:4", "אחד", 2, "large"],
	["162:24", "ממרים", 0, "small"],
	["182:27", "וישלכם", 3, "large"],
	["185:6", "ה", 0, "large"],
	["185:18", "תשי", 2, "small"],
];

const letters = (text) => text.replace(/[^א-ת]/g, "");

function fail(message) {
	throw new Error(`torah scroll layout: ${message}`);
}

/** Scroll words of the Torah in order: ktiv where it differs from the qri. */
function corpusWords() {
	const dump = readdirSync(join(DATA, "db")).find((name) =>
		/^sefaria-dump-.+\.tanah_view\.json$/.test(name),
	);
	if (!dump) fail("canonical corpus not found");
	const words = [];
	const sefarim = JSON.parse(readFileSync(join(DATA, "db", dump), "utf8"));
	for (const sefer of sefarim.filter((item) => item.name in LETTERS)) {
		sefer.perakim.forEach((perek, perekIndex) => {
			perek.pesukim.forEach((pasuk, pasukIndex) => {
				const verse = `${sefer.perekFrom + perekIndex}:${pasukIndex + 1}`;
				pasuk.segments.forEach((segment, index) => {
					if (segment.type !== "ktiv" && segment.type !== "qri") return;
					if (segment.type === "qri" && segment.ktivOffset !== undefined) {
						// The qri is read from the same scroll word as its ktiv.
						words.at(-1).last = index;
						return;
					}
					const text = letters(segment.value);
					if (text === "") {
						// An inverted nun stands in the space after its section.
						words.at(-1).last = index;
						return;
					}
					words.push({
						sefer: sefer.name,
						verse,
						first: index,
						last: index,
						text,
					});
				});
			});
		});
	}
	return words;
}

const ref = (word, edge) => `${word.verse}:${word[edge]}`;

/** Source row → blocks of consonantal words plus its spacing. */
function parseSourceRow(row, column, rowNumber) {
	const isSong =
		row.text.length > 1 ||
		(column === SONG_OF_THE_SEA.column &&
			rowNumber >= SONG_OF_THE_SEA.firstRow &&
			rowNumber <= SONG_OF_THE_SEA.lastRow);
	const parts = row.text.flat();
	// A trailing empty part (the end of the Torah) separates nothing.
	if (parts.length > 1 && letters(parts.at(-1)) === "") parts.pop();
	const blocks = parts.map((part) =>
		part
			.replace(/#\[[^\]]*\]/g, " ")
			.split(/[\s־]+/)
			.map(letters)
			// The source marks an open section as "#(פ)" on the last word.
			.map((word, index, all) =>
				index === all.length - 1 && part.includes("#(פ)")
					? word.slice(0, -1)
					: word,
			)
			.filter(Boolean),
	);
	return {
		blocks,
		separator: isSong ? "/" : "|",
		open: parts.some((part) => part.includes("#(פ)")),
	};
}

function normalizeColumn(rows, column) {
	const isBlank = (row) => row.blocks.every((block) => block.length === 0);
	const blank = { blocks: [[]], separator: "|", open: false };
	const result = [];
	let run = 0;
	rows.forEach((row, index) => {
		run = isBlank(row) ? run + 1 : 0;
		// Four empty rows part the sefarim; the source displays five.
		if (run > SEFER_GAP_ROWS) return;
		const rowNumber = index + 1;
		const isSea = column === SONG_OF_THE_SEA.column;
		// An empty row sets the song apart above and below.
		if (isSea && rowNumber === SONG_OF_THE_SEA.firstRow) result.push(blank);
		result.push(row);
		if (isSea && rowNumber === SONG_OF_THE_SEA.lastRow) result.push(blank);
	});
	if (result.length !== ROWS)
		fail(`column ${column} has ${result.length} rows`);
	for (const [target, row, words] of PRINTED_ROW_ENDS) {
		if (target !== column) continue;
		const end = result[row - 1].blocks.at(-1);
		const start = result[row].blocks[0];
		if (words > 0) end.push(start.shift());
		else start.unshift(end.pop());
	}
	return result;
}

function buildLayout(source) {
	const words = corpusWords();
	const spelling = {};
	const applied = new Set();
	let next = 0;
	const takeWord = (sourceText) => {
		const word = words[next++];
		if (!word) fail(`source continues past the corpus at "${sourceText}"`);
		const [from, to] = COMMON_READINGS[word.verse] ?? [];
		const text = sourceText === from ? to : sourceText;
		if (sourceText === from) applied.add(word.verse);
		let last = word;
		// Names such as צורישדי are one scroll word but two corpus segments.
		const following = words[next];
		if (text !== word.text && text === word.text + following?.text) {
			last = following;
			next++;
			spelling[ref(word, "first")] = text;
			spelling[ref(following, "first")] = "";
		} else if (text !== word.text) {
			// Only plene/defective spelling and a few י/ו, א/ה swaps may differ.
			const skeleton = (value) => value.replace(/[אהוי]/g, "");
			if (skeleton(text) !== skeleton(word.text)) {
				fail(`"${text}" does not match ${word.verse} "${word.text}"`);
			}
			spelling[ref(word, "first")] = text;
		}
		return { first: ref(word, "first"), last: ref(last, "last") };
	};
	const columns = source.map((rows, columnIndex) =>
		normalizeColumn(
			rows.map((row, index) => parseSourceRow(row, columnIndex + 1, index + 1)),
			columnIndex + 1,
		).map(({ blocks, separator, open }) => {
			const refs = blocks.map((block) => {
				if (block.length === 0) return "";
				const taken = block.map(takeWord);
				return `${taken[0].first}-${taken.at(-1).last}`;
			});
			return refs.join(separator) + (open ? "." : "");
		}),
	);
	if (next !== words.length) fail(`${words.length - next} corpus words unused`);
	const specialLetters = {};
	for (const [verse, text, letter, form] of SPECIAL_LETTERS) {
		const found = words.filter(
			(word) =>
				word.verse === verse &&
				(spelling[ref(word, "first")] ?? word.text) === text,
		);
		if (found.length !== 1) fail(`${found.length} × ${text} in ${verse}`);
		specialLetters[ref(found[0], "first")] = { letter, form };
	}
	if (applied.size !== Object.keys(COMMON_READINGS).length) {
		fail(`common readings applied: ${[...applied].join(", ")}`);
	}
	return {
		version: 1,
		provenance: {
			name: "tikkun.io — src/data/pages/torah",
			repository: "https://github.com/akivajgordon/tikkun.io",
			license: "MIT",
			copyright: "Copyright (c) 2015 Akiva Gordon",
			commit: COMMIT,
			retrieved: "2026-12-29",
		},
		rowsPerColumn: ROWS,
		spelling,
		specialLetters,
		columns,
	};
}

/** Every scroll word appears once, in order, and the letters add up. */
function verify(layout) {
	const words = corpusWords();
	const indexByFirst = new Map(words.map((w, i) => [ref(w, "first"), i]));
	const indexByLast = new Map(words.map((w, i) => [ref(w, "last"), i]));
	if (layout.columns.length !== COLUMNS) fail("wrong number of columns");
	let next = 0;
	for (const [index, rows] of layout.columns.entries()) {
		if (rows.length !== ROWS) fail(`column ${index + 1}: ${rows.length} rows`);
		for (const row of rows) {
			for (const block of row.replace(/\.$/, "").split(/[|/]/)) {
				if (block === "") continue;
				const [first, last] = block.split("-");
				if (indexByFirst.get(first) !== next) {
					fail(`column ${index + 1}: gap or overlap at ${first}`);
				}
				const end = indexByLast.get(last);
				if (end === undefined || end < next) fail(`bad row end ${last}`);
				next = end + 1;
			}
		}
	}
	if (next !== words.length) fail("rows do not reach the end of the Torah");
	const rows = layout.columns.flat();
	const open = rows.filter((row) => row.endsWith(".")).length;
	const closed = rows.reduce((sum, row) => sum + row.split("|").length - 1, 0);
	if (open !== OPEN_SECTIONS || closed !== CLOSED_SECTIONS) {
		fail(`${open} open and ${closed} closed sections`);
	}
	const totals = {};
	for (const word of words) {
		const text = layout.spelling[ref(word, "first")] ?? word.text;
		totals[word.sefer] = (totals[word.sefer] ?? 0) + text.length;
	}
	for (const key of Object.keys(layout.spelling)) {
		if (!indexByFirst.has(key)) fail(`spelling for unknown word ${key}`);
	}
	for (const key of Object.keys(layout.specialLetters)) {
		if (!indexByFirst.has(key)) fail(`special letter in unknown word ${key}`);
	}
	for (const [sefer, expected] of Object.entries(LETTERS)) {
		if (totals[sefer] !== expected) {
			fail(`${sefer} has ${totals[sefer]} letters, expected ${expected}`);
		}
	}
}

async function loadSource(checkout) {
	const load = async (column) => {
		if (checkout) {
			const file = join(checkout, `src/data/pages/torah/${column}.json`);
			return JSON.parse(readFileSync(file, "utf8"));
		}
		const response = await fetch(`${RAW_URL}/${column}.json`);
		if (!response.ok) fail(`column ${column}: HTTP ${response.status}`);
		return response.json();
	};
	const source = [];
	for (let column = 1; column <= COLUMNS; column++) {
		source.push(await load(column));
	}
	return source;
}

const args = process.argv.slice(2);
if (args.includes("--check")) {
	verify(JSON.parse(readFileSync(OUT, "utf8")));
	console.log("torah-scroll-layout.json is consistent with the corpus");
} else {
	const sourceIndex = args.indexOf("--source");
	const layout = buildLayout(
		await loadSource(sourceIndex >= 0 ? args[sourceIndex + 1] : null),
	);
	verify(layout);
	writeFileSync(OUT, `${JSON.stringify(layout, null, "\t")}\n`);
	console.log(
		`Wrote ${layout.columns.length} columns, ${Object.keys(layout.spelling).length} spelling overrides`,
	);
}
