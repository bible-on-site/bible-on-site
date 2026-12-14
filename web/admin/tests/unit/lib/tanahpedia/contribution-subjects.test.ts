import { describe, expect, it } from "vitest";
import {
	contributionSourceFactOwner,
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
		expect(() =>
			validateContributionSubjectKey({
				kind: "article",
				id: "27",
				label: "forged",
			}),
		).toThrow("Invalid contribution subject");
		for (const invalid of [null, [], "article", { kind: "article", id: 27 }]) {
			expect(parseContributionSubjectKey(invalid)).toBeUndefined();
		}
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

	it("keeps historical article imports searchable without duplicating indexed operations", () => {
		const legacyArticleLinks = { articleId: 27, proposalIds: [id] };
		expect(contributionSubjects({ ...stored([]), legacyArticleLinks })).toEqual(
			[{ kind: "article", id: "27", label: "מאמר 27" }],
		);
		const changes = [
			change("article_links", { targetId: "27", labels: undefined }),
			change("article_mentions", {
				targetId: "27",
				labels: { articleTitle: "שם נכון" },
			}),
			change("article_links", { targetId: "not-an-article" }),
		];
		expect(
			contributionSubjects({ ...stored(changes), legacyArticleLinks }),
		).toEqual([{ kind: "article", id: "27", label: "שם נכון" }]);
		expect(
			contributionSubjects({
				...stored([]),
				legacyArticleLinks: { ...legacyArticleLinks, articleId: 0 },
			}),
		).toEqual([]);
		expect(
			contributionSubjects({
				...stored(changes),
				kind: "issue",
				legacyArticleLinks,
			}),
		).toEqual([]);
	});

	it("retains facts with unmatched snapshots for the server to resolve", () => {
		const changes = [
			change("source_reference", {
				before: { targetKind: "person_birth_place", targetId: entry },
				after: { targetKind: "entry", targetId: other },
				labels: { [other]: "מקור הערך" },
				sourceTarget: {
					kind: "person_birth_place",
					id,
					state: { personId: id },
				},
			}),
			change("source_reference", {
				after: { targetKind: "person_birth_place", targetId: id },
				sourceTarget: {
					kind: "person_birth_place",
					id,
					state: { personId: null },
				},
			}),
		];
		expect(contributionSubjectReferences(stored(changes))).toEqual([
			{ kind: "entry", id: other, label: "מקור הערך" },
			{ kind: "fact", factKind: "person_birth_place", id: entry },
			{ kind: "fact", factKind: "person_birth_place", id },
		]);
	});

	it("projects a place profile through its existing place or its historical created entry", () => {
		const existing = change("place_profile", {
			after: { occurrences: [] },
			labels: { place: "חברון" },
		});
		expect(contributionSubjectReferences(stored([existing]))).toEqual([
			{ kind: "place", id, label: "חברון" },
		]);
		const created = change("place_profile", {
			targetId: entry,
			after: { entry: { uniqueName: "חברון", displayName: "חברון הקדומה" } },
		});
		expect(
			contributionSubjects({ ...stored([created]), state: "merged" }),
		).toEqual([
			{ kind: "address", id: "חברון", label: "חברון הקדומה" },
			{ kind: "entry", id: entry, label: "חברון הקדומה" },
		]);
	});

	it("leaves malformed historical payloads unclaimed instead of inventing an object", () => {
		const changes = [
			null,
			{},
			change("alias_mapping", { after: { name: "bad/slug" } }),
			change("union", { after: { person1Id: null, person2Id: null } }),
			change("source_reference", { after: { targetKind: "entry" } }),
			change("source_reference", {
				after: { targetKind: "old_unknown_target", targetId: entity },
			}),
			change("legacy_unknown_kind" as ReviewedChange["kind"], {
				after: { id },
			}),
		] as ReviewedChange[];
		expect(contributionSubjects(stored(changes))).toEqual([]);
		expect(
			contributionSubjects({ ...stored([]), changes: null as never }),
		).toEqual([]);
	});
});

describe("historical proposals and fact ownership", () => {
	it.each([
		null,
		[],
		27,
		{},
		{ kind: "article", id: 27 },
		{ kind: "address", id: " " },
	])("does not coerce invalid object keys (%s)", (key) => {
		expect(parseContributionSubjectKey(key)).toBeUndefined();
		expect(() => validateContributionSubjectKey(key)).toThrow(
			"Invalid contribution subject",
		);
	});
	it("rejects a valid subject key containing unrelated fields", () => {
		expect(() =>
			validateContributionSubjectKey({
				kind: "article",
				id: "27",
				label: "Title",
			}),
		).toThrow("Invalid contribution subject");
	});

	it("retains legacy article history, with or without a migrated operation", () => {
		const legacyArticleLinks = { articleId: 27, proposalIds: [id] };
		expect(contributionSubjects({ ...stored([]), legacyArticleLinks })).toEqual(
			[{ kind: "article", id: "27", label: "מאמר 27" }],
		);
		expect(
			contributionSubjects({
				...stored([
					change("article_mentions", { targetId: "27" }),
					change("article_links", {
						targetId: "27",
						labels: { "article:27": "Title" },
					}),
				]),
				legacyArticleLinks,
			}),
		).toEqual([{ kind: "article", id: "27", label: "Title" }]);
		expect(
			contributionSubjects({
				...stored([change("article_links", { targetId: "027" })]),
				legacyArticleLinks: { ...legacyArticleLinks, articleId: -1 },
			}),
		).toEqual([]);
		expect(
			contributionSubjects({
				...stored([]),
				kind: "issue",
				legacyArticleLinks,
			}),
		).toEqual([]);
	});

	it("retains merged place history while resolving existing place profiles by entity", () => {
		const newProfile = change("place_profile", {
			targetId: entry,
			after: { entry: { uniqueName: "דתן", displayName: "דתן העתיקה" } },
		});
		expect(
			contributionSubjects({ ...stored([newProfile]), state: "merged" }),
		).toEqual([
			{ kind: "address", id: "דתן", label: "דתן העתיקה" },
			{ kind: "entry", id: entry, label: "דתן העתיקה" },
		]);
		const existing = change("place_profile", {
			after: { entry: null },
			labels: { place: "דתן העתיקה" },
		});
		expect(contributionSubjectReferences(stored([existing]))).toEqual([
			{ kind: "place", id, label: "דתן העתיקה" },
		]);
		expect(
			contributionSubjects(stored([existing]), (ref) =>
				ref.kind === "place"
					? { kind: "entity", id: entity, label: "" }
					: undefined,
			),
		).toEqual([{ kind: "entity", id: entity, label: "דתן העתיקה" }]);
	});

	it("uses a fact receipt only for its own identity and preserves a direct source owner", () => {
		const movement = change("source_reference", {
			before: { targetKind: "entry", targetId: entry },
			after: { targetKind: "person_birth_date", targetId: id },
			sourceTarget: {
				kind: "person_birth_date",
				id: other,
				state: { personId: other },
			},
			labels: { [entry]: "Published entry" },
		});
		expect(contributionSubjectReferences(stored([movement]))).toEqual([
			{ kind: "fact", factKind: "person_birth_date", id },
			{ kind: "entry", id: entry, label: "Published entry" },
		]);
		expect(contributionSubjects(stored([movement]))).toEqual([
			{ kind: "entry", id: entry, label: "Published entry" },
		]);
		expect(
			contributionSubjectReferences(
				stored([
					{
						...movement,
						before: { targetId: entry },
						after: { targetKind: "retired_fact", targetId: id },
					},
				]),
			),
		).toEqual([]);
	});

	it("resolves a source attached to a place identification and ignores missing owners", () => {
		expect(
			contributionSourceFactOwner("place_identification", id, {
				placeId: other,
			}),
		).toMatchObject({ kind: "place", id: other });
		expect(
			contributionSourceFactOwner("alias_mapping", id, { name: "Address" }),
		).toBeUndefined();
		expect(
			contributionSourceFactOwner("person_birth_date", id, { personId: "" }),
		).toBeUndefined();
	});

	it("retains a legacy article filter even when the old operations cannot be decoded", () => {
		const migrated = stored([
			null as unknown as ReviewedChange,
			{ targetId: "27" } as unknown as ReviewedChange,
		]);
		const legacyArticleLinks = { articleId: 27, proposalIds: [id] };
		expect(contributionSubjects({ ...migrated, legacyArticleLinks })).toEqual([
			{ kind: "article", id: "27", label: "מאמר 27" },
		]);
		expect(
			contributionSubjects({
				...migrated,
				changes: null as unknown as ReviewedChange[],
				legacyArticleLinks,
			}),
		).toEqual([{ kind: "article", id: "27", label: "מאמר 27" }]);
	});
});
