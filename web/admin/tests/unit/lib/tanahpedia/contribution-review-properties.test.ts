import { describe, expect, it } from "vitest";
import {
	aliasTargetKey,
	aliasTargets,
	dismissReviewedProperties,
	matchesReplacement,
	proposedAliasMember,
	proposedProperty,
	reviewedPropertyValue,
} from "~/lib/tanahpedia/contribution-review-properties";
import type {
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";

const targetId = "00000000-0000-4000-8000-000000000001";
const firstId = "aaaaaaaa-0000-4000-8000-000000000002";
const secondId = "bbbbbbbb-0000-4000-8000-000000000003";
const thirdId = "cccccccc-0000-4000-8000-000000000004";

function reviewed(
	kind: ReviewedChange["kind"],
	before: ChangeState | null,
	after: ChangeState | null,
): ReviewedChange {
	return { kind, targetId, before, after, labels: {} };
}

function dismiss(change: ReviewedChange, ...properties: string[]) {
	return dismissReviewedProperties(change, new Set(properties), new Map());
}

function dismissAliasMembers(change: ReviewedChange, ...keys: string[]) {
	return dismissReviewedProperties(
		change,
		new Set(),
		new Map([["targets", new Set(keys)]]),
	);
}

describe("readable review properties", () => {
	it("distinguishes missing, nullable, nested and compound values", () => {
		const state: ChangeState = {
			displayName: null,
			entry: { title: "מקום" },
			identification: { latitude: 0, longitude: 34.5 },
			other: "טקסט",
			targets: [{ label: "יעד" }],
		};
		expect(reviewedPropertyValue(null, "displayName")).toBeUndefined();
		expect(reviewedPropertyValue(state, "displayName")).toBeNull();
		expect(reviewedPropertyValue(state, "entry.title")).toBe("מקום");
		expect(reviewedPropertyValue(state, "identification.coordinates")).toEqual([
			0, 34.5,
		]);
		for (const property of [
			"missing",
			"missing.title",
			"displayName.title",
			"other.title",
			"targets.label",
			"entry.missing",
		])
			expect(reviewedPropertyValue(state, property)).toBeUndefined();
	});

	it("matches the same kind and identifier using the domain collation", () => {
		const change = { kind: "entry", targetId: firstId } as const;
		const replacement = {
			...change,
			targetId: firstId.toUpperCase(),
			property: "title",
		};
		expect(matchesReplacement(change, replacement)).toBe(true);
		expect(
			matchesReplacement(change, { ...replacement, targetId: secondId }),
		).toBe(false);
		expect(
			matchesReplacement(change, { ...replacement, kind: "metadata" }),
		).toBe(false);
	});

	it("allows proposed place fields and only new citations on a canonical point", () => {
		const point = {
			modernName: "זיהוי",
			latitude: 0,
			longitude: 34.5,
			basis: "consensus",
			citation: "מקור קיים",
			coordinateCitation: "מקור נוסף",
		};
		const place = reviewed("place_profile", null, {
			entry: { title: "מקום" },
			occurrences: [],
			identification: point,
		});
		expect(proposedProperty(place, "entry.title")).toBe(true);
		expect(proposedProperty(place, "identification.coordinates")).toBe(true);
		expect(proposedProperty(place, "identification.unknown")).toBe(false);
		const existing = reviewed(
			"place_profile",
			{
				entryAddresses: ["מקום"],
				occurrences: [],
				identification: { id: firstId, citations: [point.citation] },
			},
			{ entry: null, occurrences: [], identification: point },
		);
		expect(proposedProperty(existing, "entry.title")).toBe(false);
		expect(proposedProperty(existing, "identification.coordinates")).toBe(
			false,
		);
		expect(proposedProperty(existing, "identification.basis")).toBe(false);
		expect(proposedProperty(existing, "identification.citation")).toBe(false);
		expect(
			proposedProperty(existing, "identification.coordinateCitation"),
		).toBe(true);
		expect(
			proposedProperty(
				{
					...place,
					after: { entry: null, occurrences: [], identification: null },
				},
				"identification.coordinateCitation",
			),
		).toBe(false);
	});

	it("recognizes a proposed null without treating missing or unchanged fields as diffs", () => {
		const change = reviewed(
			"person_birth_place",
			{
				personId: firstId,
				placeId: null,
				placeText: "לשון המקור",
			},
			{ personId: firstId, placeId: secondId, placeText: null },
		);
		expect(proposedProperty(change, "placeText")).toBe(true);
		expect(proposedProperty(change, "personId")).toBe(false);
		expect(proposedProperty(change, "unknown")).toBe(false);
		expect(proposedProperty({ ...change, after: null }, "placeText")).toBe(
			false,
		);
	});
});

describe("narrowing reviewed values", () => {
	it("clears a nullable creation field while retaining a dismissed required value for replacement", () => {
		const after = {
			personId: firstId,
			birthDate: 19480101,
			altGroupId: secondId,
		};
		const change = reviewed("person_birth_date", null, after);
		const result = dismiss(change, "birthDate", "altGroupId", "birthDate");
		expect(result).toEqual({
			after: { ...after, altGroupId: null },
			required: ["birthDate"],
		});
		expect(
			proposedProperty({ ...change, after: result.after }, "altGroupId"),
		).toBe(false);
		expect(change.after).toEqual(after);
	});

	it("only restores linked-place and free-text alternatives together when both are required", () => {
		const before = {
			personId: firstId,
			placeId: null,
			placeText: "לשון המקור",
			altGroupId: null,
		};
		const after = { ...before, placeId: secondId, placeText: null };
		const change = reviewed("person_birth_place", before, after);
		expect(dismiss(change, "placeText")).toEqual({
			after,
			required: ["placeText"],
		});
		expect(dismiss(change, "placeId", "placeText")).toEqual({
			after: before,
			required: [],
		});
	});

	it("requires whole-change dismissal when the proposal deletes the record", () => {
		const deletion = reviewed(
			"person_birth_date",
			{
				personId: firstId,
				birthDate: 19480101,
				altGroupId: null,
			},
			null,
		);
		expect(() => dismiss(deletion, "birthDate")).toThrow(
			/dismissed as a whole/,
		);
		expect(() =>
			dismissAliasMembers({ ...deletion, after: deletion.before }, firstId),
		).toThrow(/does not support individual members/);
	});

	const scripture = {
		targetKind: "person_birth_date",
		targetId: firstId,
		sourceType: "tanah",
		perekId: 51,
		pasukNumber: 11,
		perushId: null,
		sourceText: null,
	};
	const bibliography = {
		...scripture,
		sourceType: "other",
		perekId: null,
		pasukNumber: null,
		sourceText: "מקור חדש",
	};

	it("retains unresolved source form changes and restores a complete source of the same fact", () => {
		const change = reviewed("source_reference", scripture, bibliography);
		expect(dismiss(change, "sourceType")).toEqual({
			after: bibliography,
			required: ["sourceType"],
		});
		expect(
			dismiss(change, "sourceType", "perekId", "pasukNumber", "sourceText"),
		).toEqual({ after: scripture, required: [] });
	});

	it.each([
		{ field: "targetId", value: secondId },
		{ field: "targetKind", value: "person_death_date" },
	])(
		"does not silently change the factual source precondition via $field",
		({ field, value }) => {
			const before = { ...bibliography, sourceText: "מקור קודם" };
			const after = { ...bibliography, [field]: value };
			const change = {
				...reviewed("source_reference", before, after),
				sourceTarget: {
					kind: after.targetKind,
					id: after.targetId,
					state: {
						personId: thirdId,
						[after.targetKind === "person_birth_date"
							? "birthDate"
							: "deathDate"]: 19480101,
					},
				},
			};
			const result = dismiss(change, field, "sourceText");
			expect(result).toEqual({
				after: { ...after, sourceText: before.sourceText },
				required: [field],
			});
			expect(change.sourceTarget).toMatchObject({
				kind: after.targetKind,
				id: after.targetId,
			});
		},
	);
});

describe("alias membership dismissal", () => {
	const first = { entryId: firstId, label: "יעד קודם" };
	const second = { entryId: secondId, label: "יעד שני" };
	const third = { entryId: thirdId, label: "יעד חדש" };

	it("uses reviewed entry identity for additions, removals and label updates", () => {
		const before = { name: "כתובת קודמת", targets: [first, second] };
		const updated = { ...first, label: "תווית מעודכנת" };
		const after = { name: "כתובת מעודכנת", targets: [updated, third] };
		const change = reviewed("alias_mapping", before, after);
		expect(aliasTargetKey({ ...first, entryId: firstId.toUpperCase() })).toBe(
			firstId,
		);
		expect([...aliasTargets(before).keys()]).toEqual([firstId, secondId]);
		expect(aliasTargets(null).size).toBe(0);
		for (const key of [firstId, secondId, thirdId])
			expect(proposedAliasMember(change, key)).toBe(true);
		expect(proposedAliasMember(change, targetId)).toBe(false);
		expect(dismissAliasMembers(change, firstId, secondId, thirdId)).toEqual({
			after: { ...after, targets: [first, second] },
			required: [],
		});
		expect(change.after).toEqual(after);
		expect(() => dismissAliasMembers(change, targetId)).toThrow(
			/no longer differs/,
		);
	});

	it("drops a new alias without targets and protects existing aliases that still need a valid target set", () => {
		const current = { name: "כתובת", targets: [first] };
		const candidate = { ...current, targets: [third] };
		expect(
			dismissAliasMembers(reviewed("alias_mapping", null, candidate), thirdId),
		).toEqual({ after: null, required: [] });
		expect(() =>
			dismissAliasMembers(
				reviewed("alias_mapping", current, candidate),
				thirdId,
			),
		).toThrow(/Keep at least one valid alias target/);
		const oneWithoutLabel = { ...current, targets: [{ ...first, label: "" }] };
		expect(() =>
			dismissAliasMembers(
				reviewed("alias_mapping", oneWithoutLabel, {
					...current,
					targets: [first, third],
				}),
				firstId,
			),
		).toThrow(/Keep at least one valid alias target/);
	});

	it.each([
		{ value: null },
		{ value: "יעד" },
		{ value: [] },
		{ value: { entryId: 1 } },
	])("rejects a malformed alias target $value", ({ value }) => {
		expect(() => aliasTargetKey(value)).toThrow(
			/Invalid reviewed alias target/,
		);
	});
});
