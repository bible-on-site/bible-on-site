import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import edition from "../../../../shared/niqqud/reading.json";
import { attachNiqqud } from "../../lib/tanach/niqqud";
import type { Sefarim } from "./tanah-view-types";

const canonicalCache = Symbol.for("bible-on-site.canonical-sefarim");
const server = globalThis as typeof globalThis & {
	[canonicalCache]?: Sefarim;
};

function canonicalSefarim(): Sefarim {
	if (server[canonicalCache]) return server[canonicalCache];
	// Read the original number literals directly. Embedding this text in route
	// JavaScript adds compilation work and separate runtime copies at startup.
	// The prebuild Brotli copy strips recitation timing/diagnostic bulk and is
	// a small fraction of the source size, so a cold file cache does not stall
	// the first request on a 40 MB read (issue #2881).
	const data = JSON.parse(
		brotliDecompressSync(
			readFileSync(
				resolve(
					process.cwd(),
					"src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json.br",
				),
			),
		).toString("utf8"),
	) as Sefarim;
	attachNiqqud(data, edition);
	server[canonicalCache] = data;
	return data;
}

function sourceSefarim(): Sefarim {
	if (process.env.IS_TEST_ENV) {
		// Keep Jest's fixture-module replacement separate from the production file.
		// biome-ignore lint/security/noGlobalEval: fixed local module, only in the test environment
		return eval(
			"require('./sefaria-dump-5784-sivan-4.tanah_view.json')",
		) as Sefarim;
	}
	// A compile-time branch keeps the development dependency available for HMR
	// while excluding its 40 MB JSON from production bundles. An early return
	// leaves the later require reachable to webpack's dependency parser.
	const loaded =
		process.env.NODE_ENV === "production"
			? canonicalSefarim()
			: (require("./sefaria-dump-5784-sivan-4.tanah_view.json") as
					| string
					| Sefarim
					| { default: string | Sefarim });
	const data =
		typeof loaded === "object" && "default" in loaded ? loaded.default : loaded;
	return typeof data === "string" ? (JSON.parse(data) as Sefarim) : data;
}

const sefarim: Sefarim = Array.from(sourceSefarim());
if (process.env.NODE_ENV !== "production" || process.env.IS_TEST_ENV) {
	attachNiqqud(sefarim, edition);
}

export { sefarim };
