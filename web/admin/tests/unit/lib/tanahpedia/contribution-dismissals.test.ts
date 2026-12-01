import { describe, expect, it } from "vitest";
import {
	applyContributionDismissals,
	validateContributionDismissals,
} from "~/lib/tanahpedia/contribution-dismissals";
import {
	type PlaceProfileBase,
	type PlaceProfileChange,
	placeOccurrenceKey,
} from "~/lib/tanahpedia/contribution-place-profile";
import {
	type ChangeState,
	contributionHasEffect,
	type ReviewedChange,
	validateChanges,
} from "~/lib/tanahpedia/contributions";

const targetId = "00000000-0000-4000-8000-000000000001";
const first = {
	perekId: 51,
	pasukNumber: 11,
	segmentStart: 1,
	segmentEnd: 1,
	text: "צֹר",
};
const repeated = { ...first, segmentStart: 4, segmentEnd: 4 };
const overlapping = { ...first, segmentEnd: 2, text: "צֹר וְצִידוֹן" };
const entry = { title: "צור", uniqueName: "צור", displayName: "צור" };
const point: NonNullable<PlaceProfileChange["identification"]> = {
	modernName: "צור",
	latitude: 33.27,
	longitude: 35.2,
	basis: "consensus",
	citation: "מקור זיהוי",
	coordinateCitation: "מקור מדידה",
};
const base: PlaceProfileBase = {
	entryAddresses: ["צור"],
	occurrences: [],
	identification: null,
};
function profile(
	after: Partial<PlaceProfileChange> = {},
	before: PlaceProfileBase | null = base,
): ReviewedChange {
	return {
		kind: "place_profile",
		targetId,
		before: structuredClone(before) as unknown as ChangeState | null,
		after: {
			entry: null,
			occurrences: [first, repeated],
			identification: point,
			...after,
		} as unknown as ChangeState,
		labels: {
			place: "צור",
			[placeOccurrenceKey(first)]: "שמות א יא",
			[placeOccurrenceKey(repeated)]: "שמות א יא",
		},
	};
}
const occurrence = (key = placeOccurrenceKey(first)) => ({
	kind: "place_occurrence",
	changeIndex: 0,
	occurrenceKey: key,
});
const identification = { kind: "place_identification", changeIndex: 0 };

describe("reviewer dismissal selection", () => {
	it("removes only an exact repeated-word span and retains the other facts and labels", () => {
		const original = profile();
		const snapshot = structuredClone(original);
		const result = applyContributionDismissals([original], [occurrence()]);
		expect(result.changes).toHaveLength(1);
		expect(result.changes[0].after).toEqual({
			entry: null,
			occurrences: [repeated],
			identification: point,
		});
		expect(result.changes[0].labels).toEqual({
			place: "צור",
			[placeOccurrenceKey(repeated)]: "שמות א יא",
		});
		expect(original).toEqual(snapshot);
	});
	it("does not dismiss another occurrence merely because its range overlaps", () => {
		const result = applyContributionDismissals(
			[profile({ occurrences: [first, overlapping] })],
			[occurrence()],
		);
		expect(result.changes[0].after?.occurrences).toEqual([overlapping]);
	});
	it("retains canonical base spans while a distinct proposed span is dismissed", () => {
		const original = profile({}, { ...base, occurrences: [first] });
		const result = applyContributionDismissals(
			[original],
			[occurrence(placeOccurrenceKey(repeated))],
		);
		expect(result.changes[0].before).toEqual({ ...base, occurrences: [first] });
		expect(original.before?.occurrences).toEqual([first]);
	});
	it("rejects dismissal of a canonical word span rather than claiming to remove it", () => {
		expect(() =>
			applyContributionDismissals(
				[profile({}, { ...base, occurrences: [first] })],
				[occurrence()],
			),
		).toThrow("Only proposed word occurrences");
	});
	it("rejects dismissal of an identification whose cited facts are all already canonical", () => {
		const before = {
			...base,
			identification: {
				id: targetId,
				citations: [point.citation, point.coordinateCitation],
			},
		};
		expect(() =>
			applyContributionDismissals([profile({}, before)], [identification]),
		).toThrow("Only proposed identification facts");
	});
	it("can dismiss the optional identification while retaining occurrences", () => {
		const before = {
			...base,
			identification: { id: targetId, citations: [point.citation] },
		};
		const result = applyContributionDismissals(
			[profile({}, before)],
			[identification],
		);
		expect(result.changes[0].after).toEqual({
			entry: null,
			occurrences: [first, repeated],
			identification: null,
		});
		expect(result.changes[0].before).toEqual(base);
	});
	it("removes entry-address preconditions when only the identification remains", () => {
		const result = applyContributionDismissals(
			[profile()],
			[occurrence(), occurrence(placeOccurrenceKey(repeated))],
		);
		expect(result.changes[0].after?.identification).toEqual(point);
		expect(result.changes[0].before?.entryAddresses).toEqual([]);
	});
	it("returns no remaining operation once all proposed existing-place facts are dismissed", () => {
		expect(
			applyContributionDismissals(
				[profile()],
				[
					occurrence(),
					occurrence(placeOccurrenceKey(repeated)),
					identification,
				],
			).changes,
		).toEqual([]);
	});
	it("does not retain an existing-place aggregate whose only remaining facts are already canonical", () => {
		const original = profile(
			{ identification: null },
			{ ...base, occurrences: [repeated] },
		);
		expect(
			applyContributionDismissals([original], [occurrence()]).changes,
		).toEqual([]);
	});
	it("retains a new place as an ordinary entry shell when its optional facts are all dismissed", () => {
		const result = applyContributionDismissals(
			[profile({ entry, occurrences: [first] }, null)],
			[occurrence(), identification],
		);
		expect(result.changes).toEqual([
			{
				kind: "entry",
				targetId,
				before: null,
				after: { ...entry, entityType: "PLACE" },
				labels: {},
			},
		]);
		expect(contributionHasEffect(result.changes[0])).toBe(true);
		expect(
			validateChanges(
				result.changes.map(({ kind, targetId, after }) => ({
					kind,
					targetId,
					after,
				})),
			),
		).toEqual([
			{ kind: "entry", targetId, after: { ...entry, entityType: "PLACE" } },
		]);
	});
	it("rejects a proposed creation with a contradictory existing base", () => {
		expect(() =>
			applyContributionDismissals(
				[profile({ entry, occurrences: [first] })],
				[occurrence(), identification],
			),
		).toThrow("entry base");
	});
	it("removes a whole typed row while preserving the order and exact remainder", () => {
		const firstRow: ReviewedChange = {
			kind: "metadata",
			targetId,
			before: { displayName: "old" },
			after: { displayName: "new" },
			labels: { name: "שם" },
		};
		const secondRow = {
			...firstRow,
			targetId: "00000000-0000-4000-8000-000000000002",
		};
		const lastRow = {
			...firstRow,
			targetId: "00000000-0000-4000-8000-000000000003",
		};
		expect(
			applyContributionDismissals(
				[firstRow, secondRow, lastRow],
				[{ kind: "change", changeIndex: 1 }],
			).changes,
		).toEqual([firstRow, lastRow]);
	});
	it.each([
		{ selections: [{ kind: "change", changeIndex: 0 }, occurrence()] },
		{ selections: [occurrence(), { kind: "change", changeIndex: 0 }] },
		{
			selections: [
				{ kind: "change", changeIndex: 0 },
				{ kind: "change", changeIndex: 0 },
			],
		},
		{ selections: [occurrence(), occurrence()] },
		{ selections: [identification, identification] },
	])(
		"rejects overlapping or duplicate selections $selections",
		({ selections }) => {
			expect(() =>
				applyContributionDismissals([profile()], selections),
			).toThrow(/overlap|twice/);
		},
	);
	it.each([
		{ selections: [{ kind: "change", changeIndex: 1 }] },
		{ selections: [occurrence("51:11:9:9")] },
	])(
		"rejects selections absent from the exact reviewed sequence $selections",
		({ selections }) => {
			expect(() =>
				applyContributionDismissals([profile()], selections),
			).toThrow("no longer exists");
		},
	);
	it("rejects identification dismissal when that optional fact is absent", () => {
		expect(() =>
			applyContributionDismissals(
				[profile({ identification: null })],
				[identification],
			),
		).toThrow("no longer exists");
	});
	it("does not allow place-only partial selectors on another typed row", () => {
		const original: ReviewedChange = {
			kind: "metadata",
			targetId,
			before: null,
			after: { displayName: "new" },
			labels: {},
		};
		expect(() =>
			applyContributionDismissals([original], [occurrence()]),
		).toThrow("Only a place profile");
	});
	it("does not mutate an earlier row when a later selection is invalid", () => {
		const original = [profile()];
		const snapshot = structuredClone(original);
		expect(() =>
			applyContributionDismissals(original, [occurrence(), occurrence("bad")]),
		).toThrow();
		expect(original).toEqual(snapshot);
	});
	it.each([
		{ label: "null", value: null },
		{ label: "empty", value: [] },
		{ label: "null selection", value: [null] },
		{
			label: "too many selections",
			value: Array(1641).fill({ kind: "change", changeIndex: 0 }),
		},
		{ label: "unknown kind", value: [{ kind: "unsupported", changeIndex: 0 }] },
		{ label: "negative index", value: [{ kind: "change", changeIndex: -1 }] },
		{
			label: "fractional index",
			value: [{ kind: "change", changeIndex: 0.5 }],
		},
		{ label: "string index", value: [{ kind: "change", changeIndex: "0" }] },
		{
			label: "empty span",
			value: [{ kind: "place_occurrence", changeIndex: 0, occurrenceKey: "" }],
		},
		{
			label: "unbounded span",
			value: [
				{
					kind: "place_occurrence",
					changeIndex: 0,
					occurrenceKey: "a".repeat(101),
				},
			],
		},
		{
			label: "replacement field",
			value: [{ kind: "change", changeIndex: 0, after: {} }],
		},
	])("rejects malformed or unbounded dismissal inputs: $label", ({ value }) => {
		expect(() => validateContributionDismissals(value)).toThrow();
	});
	it("copies the receipt selection instead of retaining caller-owned objects", () => {
		const selections = [occurrence()];
		const result = applyContributionDismissals([profile()], selections);
		selections[0].occurrenceKey = "changed";
		expect(result.dismissals).toEqual([occurrence()]);
	});
});

describe("property and collection dismissal", () => {
	it("retains a required new place field for replacement while removing an independent occurrence", () => {
		const original = profile({ entry }, null);
		const result = applyContributionDismissals(
			[original],
			[
				{ kind: "property", changeIndex: 0, property: "entry.title" },
				occurrence(),
			],
		);
		expect(result.replacements).toEqual([
			{ kind: "place_profile", targetId, property: "entry.title" },
		]);
		expect(result.changes[0].after?.occurrences).toEqual([repeated]);
		expect(result.changes[0].after?.entry).toEqual(entry);
		const shell = applyContributionDismissals(
			result.changes,
			[occurrence(placeOccurrenceKey(repeated)), identification],
			result.replacements,
		);
		expect(shell.replacements).toEqual([
			{ kind: "entry", targetId, property: "title" },
		]);
	});
	it("only offers new point fields or newly attached citations", () => {
		const existing = profile(
			{},
			{
				...base,
				identification: { id: targetId, citations: [point.citation] },
			},
		);
		const select = (property: string) => [
			{ kind: "property", changeIndex: 0, property },
		];
		expect(() =>
			applyContributionDismissals(
				[existing],
				select("identification.coordinates"),
			),
		).toThrow("Only current");
		expect(() =>
			applyContributionDismissals(
				[existing],
				select("identification.citation"),
			),
		).toThrow("Only current");
		const held = applyContributionDismissals(
			[existing],
			select("identification.coordinateCitation"),
		);
		expect(held.replacements[0].property).toBe(
			"identification.coordinateCitation",
		);
		expect(
			applyContributionDismissals(
				held.changes,
				[identification],
				held.replacements,
			).replacements,
		).toEqual([]);
	});
	it("restores one updated field to its stored base and keeps the other proposed field", () => {
		const original: ReviewedChange = {
			kind: "place",
			targetId,
			labels: {},
			before: {
				placeId: targetId,
				modernName: "old",
				latitude: null,
				longitude: null,
				altGroupId: null,
			},
			after: {
				placeId: targetId,
				modernName: "new",
				latitude: 33.27,
				longitude: 35.2,
				altGroupId: null,
			},
		};
		const result = applyContributionDismissals(
			[original],
			[{ kind: "property", changeIndex: 0, property: "modernName" }],
		);
		expect(result.replacements).toEqual([]);
		expect(result.changes[0].after).toEqual({
			...original.after,
			modernName: "old",
		});
	});
	it("dismisses one added alias target and independently restores a removed target", () => {
		const a = { entryId: targetId, label: "ראשון" };
		const b = { entryId: "00000000-0000-4000-8000-000000000002", label: "שני" };
		const c = {
			entryId: "00000000-0000-4000-8000-000000000003",
			label: "שלישי",
		};
		const original: ReviewedChange = {
			kind: "alias_mapping",
			targetId,
			labels: {},
			before: { name: "שם ישן", targets: [a, b] },
			after: { name: "כינוי חדש", targets: [b, c] },
		};
		const select = (memberKey: string) => ({
			kind: "set_member",
			changeIndex: 0,
			property: "targets",
			memberKey,
		});
		const result = applyContributionDismissals(
			[original],
			[select(c.entryId), select(a.entryId)],
		);
		expect(result.changes[0].after).toEqual({
			name: "כינוי חדש",
			targets: [a, b],
		});
		expect(() =>
			applyContributionDismissals([original], [select(b.entryId)]),
		).toThrow("no longer differs");
		expect(() =>
			applyContributionDismissals(
				[original],
				[
					select(a.entryId),
					{ kind: "property", changeIndex: 0, property: "targets" },
				],
			),
		).toThrow("overlap");
	});
});

it("drops a dismissed metadata rename even when the canonical MAIN name differs from the display name", () => {
	const change: ReviewedChange = {
		kind: "metadata",
		targetId,
		before: { displayName: "דוד" },
		after: { displayName: "דוד בן ישי" },
		labels: {},
		personNames: [{ id: targetId, name: "דוד המלך" }],
	};
	expect(
		applyContributionDismissals(
			[change],
			[{ kind: "property", changeIndex: 0, property: "displayName" }],
		).changes,
	).toEqual([]);
});

it("dismisses a new alias when its last proposed target is removed and rejects duplicated selections", () => {
	const change: ReviewedChange = {
		kind: "alias_mapping",
		targetId,
		labels: {},
		before: null,
		after: { name: "כינוי", targets: [{ entryId: targetId, label: "ערך" }] },
	};
	const member = {
		kind: "set_member",
		changeIndex: 0,
		property: "targets",
		memberKey: targetId,
	};
	expect(() => applyContributionDismissals([change], [member, member])).toThrow(
		"selected twice",
	);
	expect(applyContributionDismissals([change], [member]).changes).toEqual([]);
});

it("rejects overlapping and stale property selections", () => {
	const change = profile();
	const field = {
		kind: "property",
		changeIndex: 0,
		property: "identification.modernName",
	};
	const held = applyContributionDismissals([change], [field]);
	for (const selections of [
		[identification, field],
		[field, identification],
		[field, field],
	]) {
		expect(() => applyContributionDismissals([change], selections)).toThrow(
			"overlap",
		);
	}
	expect(() =>
		applyContributionDismissals(held.changes, [field], held.replacements),
	).toThrow("Only current");
	expect(() =>
		applyContributionDismissals(
			[change],
			[
				{
					kind: "set_member",
					changeIndex: 0,
					property: "occurrences",
					memberKey: placeOccurrenceKey(first),
				},
			],
		),
	).toThrow("exact word occurrence");
	expect(() =>
		applyContributionDismissals(
			[change],
			[{ ...field, property: "__proto__" }],
		),
	).toThrow("Invalid dismissed property");
});

it("narrows an article coverage set through the common review service", () => {
	const change: ReviewedChange = {
		kind: "article_links",
		targetId: "43",
		labels: {},
		before: {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 51,
			authorId: 1,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		},
		after: {
			commands: [
				{
					relationshipKey: "coveringSources",
					action: "add",
					target: {
						pasukCoordinates: [
							{ perekId: 51, pasuk: 10 },
							{ perekId: 51, pasuk: 11 },
						],
					},
				},
			],
		},
	};
	const member = (pasuk: number) => ({
		kind: "set_member",
		changeIndex: 0,
		property: "coveringSources",
		memberKey: `51:${pasuk}`,
	});
	const result = applyContributionDismissals([change], [member(10)]);
	expect(result.changes[0].after?.commands).toEqual([
		{
			relationshipKey: "coveringSources",
			action: "add",
			target: { pasukCoordinates: [{ perekId: 51, pasuk: 11 }] },
		},
	]);
	expect(
		applyContributionDismissals([change], [member(10), member(11)]).changes,
	).toEqual([]);
});

const dismissProperty = (property: string) => [
	{ kind: "property", changeIndex: 0, property },
];

it("clears a held latitude when the reviewer also dismisses longitude later", () => {
	const change: ReviewedChange = {
		kind: "place",
		targetId,
		labels: {},
		before: {
			placeId: targetId,
			modernName: null,
			latitude: null,
			longitude: null,
			altGroupId: null,
		},
		after: {
			placeId: targetId,
			modernName: "צור",
			latitude: 33,
			longitude: 35,
			altGroupId: null,
		},
	};
	const held = applyContributionDismissals(
		[change],
		dismissProperty("latitude"),
	);
	expect(held.replacements).toEqual([
		{ kind: "place", targetId, property: "latitude" },
	]);
	expect(held.changes).toEqual([change]);
	const revised = applyContributionDismissals(
		held.changes,
		dismissProperty("longitude"),
		held.replacements,
	);
	expect(revised.replacements).toEqual([]);
	expect(revised.changes).toEqual([
		{ ...change, after: { ...change.before, modernName: "צור" } },
	]);
});

it("clears a held linked place when its old text is also dismissed later", () => {
	const before = {
		personId: targetId,
		placeId: null,
		placeText: "לשון המקור",
		altGroupId: null,
	};
	const change: ReviewedChange = {
		kind: "person_birth_place",
		targetId,
		labels: {},
		before,
		after: { ...before, placeId: targetId, placeText: null },
	};
	const held = applyContributionDismissals(
		[change],
		dismissProperty("placeId"),
	);
	expect(held.replacements).toEqual([
		{ kind: "person_birth_place", targetId, property: "placeId" },
	]);
	const revised = applyContributionDismissals(
		held.changes,
		dismissProperty("placeText"),
		held.replacements,
	);
	expect(revised.replacements).toEqual([]);
	expect(revised.changes).toEqual([]);
});

it.each(["source_reference", "entity_source"] as const)(
	"checks chapter bounds when dismissing only part of a %s citation",
	(kind) => {
		const citation: ChangeState =
			kind === "source_reference"
				? {
						targetKind: "entity",
						targetId,
						sourceType: "tanah",
						perushId: null,
						sourceText: null,
					}
				: { entityId: targetId, segmentStart: null, segmentEnd: null };
		const change: ReviewedChange = {
			kind,
			targetId,
			labels: {},
			before: { ...citation, perekId: 2, pasukNumber: 20 },
			after: { ...citation, perekId: 1, pasukNumber: 30 },
		};
		const bounds = new Map([
			[1, 31],
			[2, 25],
		]);
		const held = applyContributionDismissals(
			[change],
			dismissProperty("perekId"),
			[],
			bounds,
		);
		expect(held.replacements).toEqual([
			{ kind, targetId, property: "perekId" },
		]);
		expect(held.changes).toEqual([change]);

		const restored = applyContributionDismissals(
			held.changes,
			dismissProperty("pasukNumber"),
			held.replacements,
			bounds,
		);
		expect(restored.replacements).toEqual([]);
		expect(restored.changes).toEqual([]);

		const validHybrid = applyContributionDismissals(
			[change],
			dismissProperty("pasukNumber"),
			[],
			bounds,
		);
		expect(validHybrid.replacements).toEqual([]);
		expect(validHybrid.changes).toEqual([
			{ ...change, after: { ...change.after, pasukNumber: 20 } },
		]);
	},
);

it("reverts a coordinate pair together while holding a separate required place reference", () => {
	const original: ReviewedChange = {
		kind: "place",
		targetId,
		before: null,
		labels: {},
		after: {
			placeId: targetId,
			modernName: "צור",
			latitude: 33,
			longitude: 35,
			altGroupId: null,
		},
	};
	const result = applyContributionDismissals(
		[original],
		["placeId", "latitude", "longitude"].map((property) => ({
			kind: "property",
			changeIndex: 0,
			property,
		})),
	);
	expect(result.changes[0].after).toEqual({
		...original.after,
		latitude: null,
		longitude: null,
	});
	expect(result.replacements).toEqual([
		{ kind: "place", targetId, property: "placeId" },
	]);
});
