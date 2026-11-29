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
	});
});
