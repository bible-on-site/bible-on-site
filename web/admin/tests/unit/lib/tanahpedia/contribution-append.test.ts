import { describe, expect, it } from "vitest";
import { appendContributionChanges } from "~/lib/tanahpedia/contribution-append";
import {
	type ArticleLinkChange,
	projectArticleLinks,
} from "~/lib/tanahpedia/contribution-article-links";
import type {
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";

const id = "12345678-1234-4000-8000-123456789abc";
const other = "12345678-1234-4000-8000-123456789abd";
const entry = "12345678-1234-4000-8000-123456789abe";
const before = {
	personId: id,
	name: "משה",
	nameType: "NICKNAME",
	altGroupId: null,
};
const fixture = (
	kind: ReviewedChange["kind"],
	targetId: string,
	after: ChangeState | null,
	base: ChangeState | null = null,
): ReviewedChange => ({
	kind,
	targetId,
	after,
	before: base,
	labels: {},
});

describe("append work to a contribution", () => {
	it("combines changes to independent fields and rows on the same object", () => {
		const left = fixture(
			"person_name",
			id,
			{ ...before, name: "משה רבנו" },
			before,
		);
		const right = fixture(
			"person_name",
			id,
			{ ...before, nameType: "ADDITIONAL" },
			before,
		);
		const date = fixture("person_birth_date", other, {
			personId: id,
			birthDate: 18000000,
			altGroupId: null,
		});
		expect(appendContributionChanges([left], [right, date])).toEqual({
			changed: true,
			changes: [
				{
					kind: left.kind,
					targetId: id,
					after: { ...before, name: "משה רבנו", nameType: "ADDITIONAL" },
				},
				{ kind: date.kind, targetId: other, after: date.after },
			],
		});
	});

	it("rejects competing edits or a deletion against an edit without mutating the earlier proposal", () => {
		const earlier = fixture(
			"person_name",
			id,
			{ ...before, name: "משה רבנו" },
			before,
		);
		const current = structuredClone(earlier);
		for (const replacement of [{ ...before, name: "משה בן עמרם" }, null])
			expect(() =>
				appendContributionChanges(
					[earlier],
					[fixture("person_name", id, replacement, before)],
				),
			).toThrow(/מתנגשת/);
		expect(earlier).toEqual(current);
	});

	it("is idempotent for independent submissions of the same new record", () => {
		const record = fixture("person_name", id, before);
		const repeated = { ...record, targetId: other };
		expect(appendContributionChanges([record], [repeated])).toEqual({
			changed: false,
			changes: [{ kind: record.kind, targetId: id, after: before }],
		});
	});

	it("combines distinct article text anchors, ignores duplicates, and detects overlap or stale revisions", () => {
		const contentHash = "a".repeat(64);
		const first = {
			spanStart: 10,
			spanEnd: 13,
			entryId: entry,
			quote: "משה",
			prefix: "",
			suffix: "",
		};
		const second = {
			spanStart: 14,
			spanEnd: 17,
			entryId: entry,
			quote: "דתן",
			prefix: "",
			suffix: "",
		};
		const article = (links: ChangeState[], hash = contentHash) =>
			fixture("article_mentions", "27", { contentHash: hash, links });
		expect(
			appendContributionChanges([article([first])], [article([second])])
				.changes,
		).toEqual([
			{
				kind: "article_mentions",
				targetId: "27",
				after: { contentHash, links: [first, second] },
			},
		]);
		expect(
			appendContributionChanges([article([first, second])], [article([first])])
				.changed,
		).toBe(false);
		expect(() =>
			appendContributionChanges(
				[article([first])],
				[article([{ ...first, entryId: other }])],
			),
		).toThrow(/מתנגשת/);
		expect(() =>
			appendContributionChanges(
				[article([first])],
				[article([second], "b".repeat(64))],
			),
		).toThrow(/מתנגשת/);
	});

	it("combines changes to different alias destinations and rejects competing labels", () => {
		const alias = { name: "דתן", targets: [{ entryId: id, label: "איש" }] };
		const left = fixture(
			"alias_mapping",
			entry,
			{
				...alias,
				targets: [...alias.targets, { entryId: other, label: "מקום" }],
			},
			alias,
		);
		const right = fixture(
			"alias_mapping",
			entry,
			{
				...alias,
				targets: [{ entryId: id, label: "האיש" }],
			},
			alias,
		);
		const result = appendContributionChanges([left], [right]);
		expect(result.changes).toEqual([
			{
				kind: "alias_mapping",
				targetId: entry,
				after: {
					name: alias.name,
					targets: [
						{ entryId: id, label: "האיש" },
						{ entryId: other, label: "מקום" },
					],
				},
			},
		]);
		expect(() =>
			appendContributionChanges(
				[right],
				[
					fixture(
						"alias_mapping",
						entry,
						{
							...alias,
							targets: [{ entryId: id, label: "האדם" }],
						},
						alias,
					),
				],
			),
		).toThrow(/מתנגשת/);
	});

	it("combines distinct word spans proposed for the same new place", () => {
		const first = {
			perekId: 52,
			pasukNumber: 1,
			segmentStart: 0,
			segmentEnd: 1,
			text: "מצרים",
		};
		const second = { ...first, segmentStart: 3, segmentEnd: 3 };
		const place = { uniqueName: "מצרים", title: "מצרים", displayName: "מצרים" };
		const left = fixture("place_profile", id, {
			entry: place,
			identification: null,
			occurrences: [first],
		});
		const right = fixture("place_profile", other, {
			entry: place,
			identification: null,
			occurrences: [second],
		});
		expect(appendContributionChanges([left], [right]).changes).toEqual([
			{
				kind: "place_profile",
				targetId: id,
				after: {
					entry: place,
					identification: null,
					occurrences: [first, second],
				},
			},
		]);
	});

	it("appends commuting article relationship commands without deleting repeated ordered set operations", () => {
		const base = {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		};
		const perek = {
			relationshipKey: "primaryPerek",
			action: "replace",
			target: { perekId: 3 },
		} as const;
		const add = {
			relationshipKey: "moadim",
			action: "add",
			target: { moedIds: [4] },
		};
		const remove = { ...add, action: "remove" };
		const article = (commands: ChangeState[]) =>
			fixture("article_links", "27", { commands }, base);
		const { changes } = appendContributionChanges(
			[article([perek])],
			[article([perek, add])],
		);
		const after = changes[0].after as ArticleLinkChange;
		expect(projectArticleLinks(base, after)).toMatchObject({
			perekId: 3,
			moedIds: [4],
		});
		expect(() =>
			appendContributionChanges(
				[article([add, remove, perek])],
				[article([add])],
			),
		).toThrow(/מתנגשת/);
		const removeBoth = { ...remove, target: { moedIds: [4, 5] } };
		// These plans commute, but dropping the repeated add leaves the new removal in effect.
		expect(() =>
			appendContributionChanges(
				[article([removeBoth, add])],
				[article([remove, add, perek])],
			),
		).toThrow(/מתנגשת/);
	});
});

describe("compatibility against retained and concurrent work", () => {
	it("rejects competing creations at the same address and handles an empty batch", () => {
		const newer = fixture("entry", id, {
			title: "New",
			displayName: "New",
			uniqueName: "New-address",
			entityType: "PERSON",
		});
		const competing = fixture("entry", other, {
			title: "Different",
			displayName: "Different",
			uniqueName: "new-address",
			entityType: "PERSON",
		});
		expect(() => appendContributionChanges([newer], [competing])).toThrow(
			/מתנגשת/,
		);
		expect(appendContributionChanges([], [])).toEqual({
			changed: false,
			changes: [],
		});
	});

	it("reuses pending deletions of the same alias address", () => {
		const current = {
			name: "Alt-address",
			targets: [{ entryId: entry, label: "" }],
		};
		const removal = fixture("alias_mapping", id, null, current);
		expect(
			appendContributionChanges([removal], [{ ...removal, targetId: other }]),
		).toEqual({
			changed: false,
			changes: [{ kind: "alias_mapping", targetId: id, after: null }],
		});
	});

	it("rejects attempts to append work for a renamed or invalid alias", () => {
		const current = { name: "Address", targets: [{ entryId: id, label: "" }] };
		const left = fixture(
			"alias_mapping",
			id,
			{
				...current,
				targets: [{ entryId: other, label: "" }],
			},
			current,
		);
		const renamed = fixture(
			"alias_mapping",
			id,
			{ ...current, name: "Other-address" },
			current,
		);
		expect(() => appendContributionChanges([left], [renamed])).toThrow(
			/מתנגשת/,
		);
		expect(() =>
			appendContributionChanges([{ ...left, after: { name: null } }], [left]),
		).toThrow(/מתנגשת/);
	});

	it("removes only the selected alias target while retaining independent destinations", () => {
		const person = { entryId: id, label: "Person" };
		const location = { entryId: other, label: "Place" };
		const adjacent = { entryId: entry, label: "Neighbor" };
		const current = { name: "Alt-address", targets: [person, location] };
		const left = fixture(
			"alias_mapping",
			id,
			{
				...current,
				targets: [person],
			},
			current,
		);
		const right = fixture(
			"alias_mapping",
			entry,
			{
				...current,
				targets: [person, location, adjacent],
			},
			current,
		);
		expect(appendContributionChanges([left], [right]).changes).toEqual([
			{
				kind: "alias_mapping",
				targetId: id,
				after: { ...current, targets: [person, adjacent] },
			},
		]);
	});

	it("rejects edits from divergent bases and discards retired fields from a shared base", () => {
		const legacy = { ...before, retired: "Old field" };
		const left = fixture("person_name", id, { ...before, name: "New" }, legacy);
		const right = fixture(
			"person_name",
			id,
			{ ...before, nameType: "ADDITIONAL" },
			legacy,
		);
		expect(() =>
			appendContributionChanges([left], [{ ...right, before }]),
		).toThrow(/מתנגשת/);
		expect(appendContributionChanges([left], [right]).changes[0].after).toEqual(
			{
				...before,
				name: "New",
				nameType: "ADDITIONAL",
			},
		);
	});

	it("combines article coverage without repeating the same effect and rejects a stale article base", () => {
		const base = {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		};
		const reference = { perekId: 1, pasuk: 3 };
		const perek = {
			relationshipKey: "primaryPerek",
			action: "replace",
			target: { perekId: 2 },
		};
		const coverage = {
			relationshipKey: "coveringSources",
			action: "add",
			target: { pasukCoordinates: [reference] },
		};
		const article = (commands: ChangeState[]) =>
			fixture("article_links", "27", { commands }, base);
		const combined = appendContributionChanges(
			[article([perek])],
			[article([coverage])],
		);
		expect(
			projectArticleLinks(base, combined.changes[0].after as ArticleLinkChange),
		).toMatchObject({ perekId: 2, coveringSources: [reference] });
		expect(
			appendContributionChanges(
				[article([perek, coverage])],
				[article([coverage])],
			).changed,
		).toBe(false);
		expect(() =>
			appendContributionChanges(
				[article([perek])],
				[{ ...article([coverage]), before: { ...base, authorId: 3 } }],
			),
		).toThrow(/מתנגשת/);
	});

	it("appends new article links when both proposals repeat coverage or moed commands", () => {
		const base = {
			contentHash: "a".repeat(32),
			sourceHash: "b".repeat(64),
			perekId: 1,
			authorId: 2,
			coverageVerified: false,
			coveringSources: [],
			dedicationAssignments: [],
			moedIds: [],
		};
		const reference = { perekId: 1, pasuk: 3 };
		const coverage = {
			relationshipKey: "coveringSources",
			action: "add",
			target: { pasukCoordinates: [reference] },
		};
		const moed = {
			relationshipKey: "moadim",
			action: "add",
			target: { moedIds: [4] },
		};
		const perek = {
			relationshipKey: "primaryPerek",
			action: "replace",
			target: { perekId: 2 },
		};
		const article = (commands: ChangeState[]) =>
			fixture("article_links", "27", { commands }, base);
		const withMoed = appendContributionChanges(
			[article([coverage])],
			[article([coverage, moed])],
		);
		expect(withMoed).toEqual({
			changed: true,
			changes: [
				{
					kind: "article_links",
					targetId: "27",
					after: { commands: [coverage, moed] },
				},
			],
		});
		const withPerek = appendContributionChanges(
			[article([coverage, moed])],
			[article([coverage, moed, perek])],
		);
		expect(withPerek).toEqual({
			changed: true,
			changes: [
				{
					kind: "article_links",
					targetId: "27",
					after: { commands: [coverage, moed, perek] },
				},
			],
		});
		expect(
			projectArticleLinks(
				base,
				withPerek.changes[0].after as ArticleLinkChange,
			),
		).toMatchObject({
			perekId: 2,
			coveringSources: [reference],
			moedIds: [4],
		});
	});

	it("retains matching place words and coordinates while rejecting disputed overlaps", () => {
		const occurrence = {
			perekId: 52,
			pasukNumber: 1,
			segmentStart: 0,
			segmentEnd: 1,
			text: "מצרים",
		};
		const identification = {
			modernName: "Modern place",
			latitude: 33,
			longitude: 35,
			basis: "consensus",
			citation: "Catalogue",
			coordinateCitation: "Map",
		};
		const disjoint = { ...occurrence, pasukNumber: 2 };
		const profile = (occurrences: ChangeState[], place: ChangeState | null) =>
			fixture("place_profile", id, {
				entry: null,
				occurrences,
				identification: place,
			});
		const current = profile([occurrence], identification);
		expect(
			appendContributionChanges(
				[current],
				[profile([occurrence, disjoint], null)],
			).changes[0].after,
		).toMatchObject({
			identification,
			occurrences: [occurrence, disjoint],
		});
		for (const disagreement of [
			profile([occurrence], { ...identification, latitude: 34 }),
			profile([{ ...occurrence, text: "ארץ מצרים" }], identification),
			profile([{ ...occurrence, segmentStart: 1, segmentEnd: 2 }], null),
		])
			expect(() =>
				appendContributionChanges([current], [disagreement]),
			).toThrow(/מתנגשת/);
		expect(
			appendContributionChanges([profile([occurrence], null)], [current])
				.changes[0].after,
		).toMatchObject({ identification });
	});

	it("rejects partially overlapping article anchors even when one endpoint matches", () => {
		const contentHash = "a".repeat(64);
		const anchor = {
			entryId: entry,
			spanStart: 4,
			spanEnd: 7,
			quote: "משה",
			prefix: "",
			suffix: "",
		};
		const article = (link: ChangeState) =>
			fixture("article_mentions", "27", { contentHash, links: [link] });
		for (const changed of [
			{ ...anchor, spanStart: 5, quote: "שה" },
			{ ...anchor, spanEnd: 8, quote: "משהו" },
		])
			expect(() =>
				appendContributionChanges([article(anchor)], [article(changed)]),
			).toThrow(/מתנגשת/);
	});
});
