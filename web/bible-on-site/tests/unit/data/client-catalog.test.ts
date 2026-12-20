import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import catalog from "../../../src/data/db/client-catalog.generated.json";
import { sefarim } from "../../../src/data/db/sefarim";
import { getAllPerakim } from "../../../src/data/sefer-dto";

it("retains canonical book order, names and chapter ranges", () => {
	expect(catalog.books.map(({ file: _file, ...book }) => book)).toEqual(
		sefarim.map(({ name, helek, perekFrom, perekTo }) => ({
			name,
			helek,
			perekFrom,
			perekTo,
		})),
	);
});
it("retains every chapter's learning dates in canonical order", () => {
	expect(catalog.schedule).toEqual(
		getAllPerakim().map(({ date, perekId }) => ({ perekId, date })),
	);
});
it("keeps scripture and timing data outside the small browser catalog", () => {
	const bytes = readFileSync(
		resolve(__dirname, "../../../src/data/db/client-catalog.generated.json"),
	);
	expect(bytes.length).toBeLessThan(128 * 1024);
	expect(bytes.toString()).not.toMatch(
		/pesukim|segments|recordingTimeFrame|audioUrl/,
	);
});

it("retains citation volumes and their exact chapter ranges", () => {
	expect(catalog.volumes).toEqual(
		sefarim.flatMap((sefer) =>
			("perakim" in sefer ? [sefer] : sefer.additionals).map((part) => ({
				name: part.name,
				sourceName:
					"letter" in part ? `${sefer.name} ${part.letter}` : sefer.name,
				perekFrom: part.perekFrom,
				perekTo: part.perekFrom + part.perakim.length - 1,
			})),
		),
	);
});

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const stripKeysRecursively = (
	value: unknown,
	keys: ReadonlySet<string>,
): unknown => {
	if (Array.isArray(value))
		return value.map((entry) => stripKeysRecursively(entry, keys));
	if (!isObject(value)) return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key]) => !keys.has(key))
			.map(([key, entry]) => [key, stripKeysRecursively(entry, keys)]),
	);
};

const RECORDING_FIELDS = [
	"version",
	"audioUrl",
	"audioSha256",
	"textSha256",
	"durationMs",
	"alignmentStatus",
] as const;

/** Canonical shape after the runtime payload contract removes alignment bulk. */
const stripCanonicalRuntimeBulk = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(stripCanonicalRuntimeBulk);
	if (!isObject(value)) return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key]) => key !== "recordingTimeFrame")
			.map(([key, entry]) => [
				key,
				key === "recitation" && isObject(entry)
					? Object.fromEntries(
							RECORDING_FIELDS.map((field) => [field, entry[field]]),
						)
					: stripCanonicalRuntimeBulk(entry),
			]),
	);
};

const digest = (value: unknown): string =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");

const countKey = (value: unknown, wantedKey: string): number => {
	if (Array.isArray(value))
		return value.reduce(
			(count, entry) => count + countKey(entry, wantedKey),
			0,
		);
	if (!isObject(value)) return 0;
	return Object.entries(value).reduce(
		(count, [key, entry]) =>
			count + (key === wantedKey ? 1 : 0) + countKey(entry, wantedKey),
		0,
	);
};

const recitationStats = (
	value: unknown,
): { count: number; fingerprinted: number } => {
	if (Array.isArray(value)) {
		return value.reduce(
			(stats, entry) => {
				const nested = recitationStats(entry);
				return {
					count: stats.count + nested.count,
					fingerprinted: stats.fingerprinted + nested.fingerprinted,
				};
			},
			{ count: 0, fingerprinted: 0 },
		);
	}
	if (!isObject(value)) return { count: 0, fingerprinted: 0 };
	return Object.entries(value).reduce(
		(stats, [key, entry]) => {
			const nested = recitationStats(entry);
			const isRecitation = key === "recitation" && isObject(entry);
			return {
				count: stats.count + nested.count + (isRecitation ? 1 : 0),
				fingerprinted:
					stats.fingerprinted +
					nested.fingerprinted +
					(isRecitation &&
					typeof entry.recitationSha256 === "string" &&
					/^[0-9a-f]{64}$/.test(entry.recitationSha256)
						? 1
						: 0),
			};
		},
		{ count: 0, fingerprinted: 0 },
	);
};

it("reader assets preserve scripture while serving stripped timing payloads", () => {
	for (const [index, book] of catalog.books.entries()) {
		// The public URL keeps the raw payload hash; the served file is that
		// same name under public/generated/sefarim holding Brotli bytes that
		// next.config.mjs labels Content-Encoding: br (#3095).
		const file = resolve(
			__dirname,
			"../../../public/generated/sefarim",
			basename(book.file),
		);
		const compressed = readFileSync(file);
		const raw = brotliDecompressSync(compressed).toString("utf8");
		const asset = JSON.parse(raw) as unknown;

		// Word timing objects dominate the canonical payload but duplicate the
		// server-side recitation manifest; everything else, including scripture
		// and recording availability metadata, must survive byte-for-byte.
		expect(
			digest(stripKeysRecursively(asset, new Set(["recitationSha256"]))),
		).toBe(digest(stripCanonicalRuntimeBulk(sefarim[index])));
		expect(countKey(asset, "recordingTimeFrame")).toBe(0);
		const assetStats = recitationStats(asset);
		expect(assetStats.count).toBe(recitationStats(sefarim[index]).count);
		expect(assetStats.fingerprinted).toBe(assetStats.count);

		// Regression budget for the reader startup path: even the largest
		// sefer stays small enough that download and JSON.parse do not crowd
		// out first-spread rendering on a throttled CPU.
		expect(compressed.length).toBeLessThan(160 * 1024);
		expect(raw.length).toBeLessThan(1.5 * 1024 * 1024);
	}
	expect(recitationStats(sefarim).count).toBeGreaterThan(0);
});
