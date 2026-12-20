/** @jest-environment node */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getAllMasoraUnits } from "@/data/masora/masora-units";
import { getAllParashaUnits } from "@/data/parasha/parasha-units";
import type { ReadingUnit } from "@/lib/reading/contract";

it("keeps editor primary targets identical to the website's canonical reading divisions", () => {
	const module = pathToFileURL(
		resolve(
			__dirname,
			"../../../../../../devops/perek-images/editor/reading-units.mjs",
		),
	).href;
	const corpus = resolve(
			__dirname,
			"../../../../src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
		),
		weekly = resolve(
			__dirname,
			"../../../../src/data/parasha/parasha-division.json",
		);
	const code =
		'import {readFile} from "node:fs/promises";const {deriveReadingImageUnits}=await import(process.argv[1]);const units=deriveReadingImageUnits(JSON.parse(await readFile(process.argv[2],"utf8")),JSON.parse(await readFile(process.argv[3],"utf8")));console.log(JSON.stringify(units.filter(unit=>unit.division!=="perek").map(({division,unitId,ranges})=>({division,unitId,ranges}))));';
	const actual = JSON.parse(
		execFileSync(
			process.execPath,
			["--input-type=module", "-e", code, module, corpus, weekly],
			{ encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
		),
	);
	const normalize = (
		unit: Pick<ReadingUnit, "division" | "unitId" | "ranges">,
	) => ({ division: unit.division, unitId: unit.unitId, ranges: unit.ranges });
	expect(actual).toEqual(
		[...getAllMasoraUnits(), ...getAllParashaUnits()].map(normalize),
	);
});
