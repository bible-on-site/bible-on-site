import { describe, expect, it } from "vitest";
import {
	contributionSubjectReferences,
	contributionSubjects,
	parseContributionSubjectKey,
	validateContributionSubjectKey,
} from "~/lib/tanahpedia/contribution-subjects";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";

const id = "12345678-1234-4000-8000-123456789abc";
const other = "12345678-1234-4000-8000-123456789abd";
const entry = "12345678-1234-4000-8000-123456789abe";
const entity = "12345678-1234-4000-8000-123456789abf";
const stored = (changes: ReviewedChange[]) => ({
	kind: "pr" as const,
	changes,
});
function change(
	kind: ReviewedChange["kind"],
	values: Partial<ReviewedChange> = {},
): ReviewedChange {
	return {
		kind,
		targetId: id,
		before: null,
		after: null,
		labels: {},
		...values,
	};
}

describe("contribution subject identities", () => {
	it("validates and normalizes exact object identities", () => {
		expect(
			validateContributionSubjectKey({ kind: "article", id: "27" }),
		).toEqual({ kind: "article", id: "27" });
		expect(
			validateContributionSubjectKey({
				kind: "entry",
				id: entry.toUpperCase(),
			}),
		).toEqual({ kind: "entry", id: entry });
		expect(
			validateContributionSubjectKey({
				kind: "address",
				id: "%D7%93%D7%AA%D7%9F",
			}),
		).toEqual({ kind: "address", id: "דתן" });
		expect(parseContributionSubjectKey({ kind: "place", id })).toBeUndefined();
		expect(
			parseContributionSubjectKey({ kind: "article", id: "027" }),
		).toBeUndefined();
		expect(
			parseContributionSubjectKey({ kind: "address", id: "bad%2Fslug" }),
		).toBeUndefined();
		expect(() =>
			validateContributionSubjectKey({ kind: "entry", id: "27" }),
		).toThrow();
	});

	it("groups both article operation kinds by the article body owner", () => {
		const result = contributionSubjects(
			stored([
				change("article_mentions", {
					targetId: "27",
					after: { links: [{ entryId: entry }] },
					labels: { articleTitle: "המאמר" },
				}),
				change("article_links", {
					targetId: "27",
					after: { commands: [] },
					labels: { "article:27": "המאמר" },
				}),
				change("article_links", { targetId: "28", after: { commands: [] } }),
			]),
		);
		expect(result).toEqual([
			{ kind: "article", id: "27", label: "המאמר" },
			{ kind: "article", id: "28", label: "מאמר 28" },
		]);
	});

	it("reserves the public address of a pending creation and retains merged entry history", () => {
		const changes = [
			change("entry", {
				targetId: entry,
				after: { uniqueName: "דתן", title: "דתן" },
			}),
			change("alias_mapping", {
				after: { name: "דתן", targets: [{ entryId: other }] },
			}),
		];
		expect(contributionSubjects(stored(changes))).toEqual([
			{ kind: "address", id: "דתן", label: "דתן" },
		]);
		expect(
			contributionSubjects({ ...stored(changes), state: "merged" }),
		).toContainEqual({ kind: "entry", id: entry, label: "דתן" });
		expect(
			contributionSubjects(
				stored([
					change("place_profile", {
						targetId: entry,
						after: { entry: { uniqueName: "דתן", title: "דתן" } },
					}),
				]),
			),
		).toEqual([{ kind: "address", id: "דתן", label: "דתן" }]);
	});

	it("resolves person, place, and fact ownership without counting unrelated references", () => {
		const item = stored([
			change("metadata", {
				targetId: entity,
				after: { displayName: "מקבילה" },
			}),
			change("person_birth_place", {
				after: { personId: id, placeId: other },
				labels: { [`personId:${id}`]: "הדמות" },
			}),
			change("source_reference", {
				after: { targetKind: "person_birth_place", targetId: entry },
				sourceTarget: {
					kind: "person_birth_place",
					id: entry,
					state: { personId: id, placeId: other },
				},
			}),
			change("parent_child", { after: { parentId: other, childId: id } }),
			change("union", { after: { person1Id: other, person2Id: id } }),
		]);
		expect(contributionSubjectReferences(item)).toEqual([
			{ kind: "entity", id: entity, label: "מקבילה" },
			{ kind: "person", id, label: "הדמות" },
		]);
		expect(
			contributionSubjects(item, (ref) =>
				ref.kind === "person"
					? { kind: "entity", id: entity, label: "הדמות" }
					: undefined,
			),
		).toHaveLength(1);
	});

	it("uses the active reviewed draft and preserves both owners of a moved legacy fact", () => {
		const item = {
			...stored([change("article_mentions", { targetId: "27" })]),
			reviewDraft: {
				replacements: [],
				changes: [
					change("person_name", {
						before: { personId: id },
						after: { personId: other },
					}),
				],
			},
		};
		expect(contributionSubjectReferences(item)).toMatchObject([
			{ kind: "person", id: other },
			{ kind: "person", id },
		]);
	});
});
