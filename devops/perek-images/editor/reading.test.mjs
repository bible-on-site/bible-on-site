import assert from "node:assert/strict";
import { test } from "node:test";
import {
	deriveReadingImageUnits,
	imageMatchesReadingTarget,
} from "./reading-units.mjs";
test("editor targets preserve Masoretic segment boundaries, chapter identities and weekly ranges", () => {
	const books = [
		{
			name: "בראשית",
			perekFrom: 1,
			perekTo: 2,
			perakim: [
				{
					pesukim: [
						{
							segments: [
								{ type: "qri", value: "א" },
								{ type: "stuma" },
								{ type: "qri", value: "ב" },
							],
						},
						{ segments: [{ type: "qri", value: "ג" }, { type: "ptuha" }] },
					],
				},
				{ pesukim: [{ segments: [{ type: "qri", value: "ד" }] }] },
			],
		},
	];
	const units = deriveReadingImageUnits(books, {
		units: [
			{
				name: "בראשית",
				sefer: "בראשית",
				start: { perek: 1, pasuk: 1 },
				end: { perek: 2, pasuk: 1 },
			},
		],
	});
	const masora = units.filter((unit) => unit.division === "masora");
	assert.equal(masora.length, 3);
	assert.deepEqual(masora[0].ranges[0].end, {
		perekId: 1,
		pasuk: 1,
		segmentIndex: 1,
	});
	assert.deepEqual(masora[1].ranges[0].start, {
		perekId: 1,
		pasuk: 1,
		segmentIndex: 2,
	});
	assert.deepEqual(masora[2].ranges[0].start, { perekId: 2, pasuk: 1 });
	const weekly = units.find((unit) => unit.division === "parasha");
	assert.equal(weekly.unitId, 1);
	assert.deepEqual(weekly.ranges[0].end, { perekId: 2, pasuk: 1 });
	assert.ok(
		imageMatchesReadingTarget(
			{
				perek_id: 1,
				editorial: {
					verse_ranges: [{ perek_id: 2, pasuk_from: 1, pasuk_to: 1 }],
				},
			},
			weekly,
		),
	);
	assert.equal(
		imageMatchesReadingTarget(
			{ perek_id: 1, editorial: { verse_ranges: [] } },
			weekly,
		),
		false,
	);
});
