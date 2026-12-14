import { describe, expect, it } from "vitest";
import { applyArticleLinkDismissals } from "~/lib/tanahpedia/contribution-article-dismissals";
import {
	type ArticleLinkCommand,
	type ArticleLinkState,
	projectArticleLinks,
	validateArticleLinkChange,
} from "~/lib/tanahpedia/contribution-article-links";
import type {
	ChangeState,
	ReviewedChange,
} from "~/lib/tanahpedia/contributions";

const first = { perekId: 51, pasuk: 11 };
const second = { perekId: 62, pasuk: 37 };
const third = { perekId: 67, pasuk: 7 };
const base: ArticleLinkState = {
	contentHash: "a".repeat(32),
	sourceHash: "b".repeat(64),
	perekId: 51,
	authorId: 4,
	coverageVerified: true,
	coveringSources: [first, second],
	dedicationAssignments: [{ dedicationId: 7, expiresAt: null }],
	moedIds: [3, 5],
};
const chapter: ArticleLinkCommand = {
	relationshipKey: "primaryPerek",
	action: "replace",
	target: { perekId: 62 },
};
const coverage: ArticleLinkCommand = {
	relationshipKey: "coveringSources",
	action: "replace",
	target: { pasukCoordinates: [third], coverageVerified: false },
};
const point: ArticleLinkCommand = {
	relationshipKey: "dedicationAssignments",
	action: "replace",
	target: { dedicationId: 7, expiresAt: "2030-01-02 03:04:05" },
};
const moadim: ArticleLinkCommand = {
	relationshipKey: "moadim",
	action: "replace",
	target: { moedIds: [6] },
};
function reviewed(
	commands: ArticleLinkCommand[],
	before = base,
): ReviewedChange {
	return {
		kind: "article_links",
		targetId: "42",
		before: before as unknown as ChangeState,
		after: { commands } as unknown as ChangeState,
		labels: { "article:42": "מאמר" },
	};
}

function narrowedCommands(result: ReviewedChange | null): ArticleLinkCommand[] {
	if (!result) throw new Error("Expected remaining article changes");
	return validateArticleLinkChange({
		kind: result.kind,
		targetId: result.targetId,
		after: result.after,
	}).after.commands;
}

describe("article-link dismissal projections", () => {
	it("dismisses one scalar while preserving unselected link commands and verified base", () => {
		const change = reviewed([chapter, coverage, point, moadim]);
		const result = applyArticleLinkDismissals(change, [
			{ kind: "property", property: "perekId" },
		]);
		expect(narrowedCommands(result)).toEqual([coverage, point, moadim]);
		expect(result?.before).toBe(change.before);
		expect(result?.labels).toBe(change.labels);
		expect(change.after).toEqual({
			commands: [chapter, coverage, point, moadim],
		});
	});

	it("restores selected removals, discards selected additions and retains unrelated links after rebase", () => {
		const result = applyArticleLinkDismissals(reviewed([coverage, moadim]), [
			{ kind: "set_member", property: "coveringSources", memberKey: "51:11" },
			{ kind: "set_member", property: "moedIds", memberKey: "6" },
			{ kind: "set_member", property: "moedIds", memberKey: "3" },
		]);
		const commands = narrowedCommands(result);
		expect(commands).toEqual([
			{
				relationshipKey: "coveringSources",
				action: "add",
				target: { pasukCoordinates: [third] },
			},
			{
				relationshipKey: "coveringSources",
				action: "remove",
				target: { pasukCoordinates: [second], coverageVerified: false },
			},
			{ relationshipKey: "moadim", action: "remove", target: { moedIds: [5] } },
		]);
		const unrelated = { perekId: 80, pasuk: 1 };
		expect(
			projectArticleLinks(
				{
					...base,
					coveringSources: [...base.coveringSources, unrelated],
					moedIds: [3, 5, 8],
				},
				{ commands },
			),
		).toMatchObject({
			coveringSources: [first, third, unrelated],
			coverageVerified: false,
			moedIds: [3, 8],
		});
	});

	it("keeps an additions-only holiday delta after dismissing all removals", () => {
		const result = applyArticleLinkDismissals(reviewed([moadim]), [
			{ kind: "set_member", property: "moedIds", memberKey: "3" },
			{ kind: "set_member", property: "moedIds", memberKey: "5" },
		]);
		const commands = narrowedCommands(result);
		expect(commands).toEqual([
			{ relationshipKey: "moadim", action: "add", target: { moedIds: [6] } },
		]);
		expect(
			projectArticleLinks({ ...base, moedIds: [3, 5, 8] }, { commands })
				.moedIds,
		).toEqual([3, 5, 6, 8]);
	});

	it("dismisses an updated dedication by ID without affecting another assignment", () => {
		const added: ArticleLinkCommand = {
			relationshipKey: "dedicationAssignments",
			action: "add",
			target: { dedicationId: 9, expiresAt: null },
		};
		const result = applyArticleLinkDismissals(reviewed([point, added]), [
			{ kind: "set_member", property: "dedicationAssignments", memberKey: "7" },
		]);
		const commands = narrowedCommands(result);
		expect(commands).toEqual([added]);
		expect(
			projectArticleLinks(base, { commands }).dedicationAssignments,
		).toEqual([
			{ dedicationId: 7, expiresAt: null },
			{ dedicationId: 9, expiresAt: null },
		]);
	});

	it("dismisses the verification change and preserves it while replacing the final linked Pasuk", () => {
		const singleton = { ...base, coveringSources: [first] };
		const result = applyArticleLinkDismissals(reviewed([coverage], singleton), [
			{ kind: "property", property: "coverageVerified" },
		]);
		const commands = narrowedCommands(result);
		expect(commands.map(({ action }) => action)).toEqual(["add", "remove"]);
		expect(projectArticleLinks(singleton, { commands })).toMatchObject({
			coveringSources: [third],
			coverageVerified: true,
		});
	});

	it("preserves verification after dismissing an addition and leaves later unrelated links untouched", () => {
		const before = {
			...base,
			coveringSources: [first],
			coverageVerified: false,
		};
		const result = applyArticleLinkDismissals(
			reviewed(
				[
					{
						relationshipKey: "coveringSources",
						action: "add",
						target: { pasukCoordinates: [third], coverageVerified: true },
					},
				],
				before,
			),
			[{ kind: "set_member", property: "coveringSources", memberKey: "67:7" }],
		);
		const commands = narrowedCommands(result);
		expect(commands).toEqual([
			{
				relationshipKey: "coveringSources",
				action: "add",
				target: { pasukCoordinates: [], coverageVerified: true },
			},
		]);
		expect(projectArticleLinks(before, { commands })).toMatchObject({
			coveringSources: [first],
			coverageVerified: true,
		});
		expect(
			projectArticleLinks(
				{ ...before, coveringSources: [first, second] },
				{ commands },
			),
		).toMatchObject({
			coveringSources: [first, second],
			coverageVerified: true,
		});
		expect(() =>
			projectArticleLinks({ ...before, coveringSources: [] }, { commands }),
		).toThrow(/Verified coverage requires at least one coordinate/);
	});

	it("removes verification independently when retaining or dismissing coverage changes", () => {
		const changed = applyArticleLinkDismissals(reviewed([coverage]), [
			{ kind: "property", property: "coveringSources" },
		]);
		expect(narrowedCommands(changed)).toEqual([
			{
				relationshipKey: "coveringSources",
				action: "add",
				target: { pasukCoordinates: [], coverageVerified: false },
			},
		]);
		expect(() =>
			applyArticleLinkDismissals(
				reviewed([
					{
						relationshipKey: "coveringSources",
						action: "clear",
						target: { pasukCoordinates: [] },
					},
				]),
				[{ kind: "property", property: "coverageVerified" }],
			),
		).toThrow(/מחייב לפחות פסוק מקושר/);
		expect(
			applyArticleLinkDismissals(reviewed([coverage]), [
				{ kind: "property", property: "coveringSources" },
				{ kind: "property", property: "coverageVerified" },
			]),
		).toBeNull();
	});

	it("rejects properties and members that do not identify changes in the reviewed diff", () => {
		const change = reviewed([chapter, moadim]);
		const member = {
			kind: "set_member",
			property: "moedIds",
			memberKey: "6",
		} as const;
		const property = { kind: "property", property: "moedIds" } as const;
		expect(() =>
			applyArticleLinkDismissals(change, [
				{ kind: "property", property: "authorId" },
			]),
		).toThrow(/Unsupported article-link dismissal property/);
		expect(() =>
			applyArticleLinkDismissals(change, [
				{ kind: "property", property: "coverageVerified" },
			]),
		).toThrow(/selected article link did not change/);
		expect(() =>
			applyArticleLinkDismissals(change, [{ ...member, memberKey: "2" }]),
		).toThrow(/selected article link member did not change/);
		for (const overlap of [
			[property, member],
			[member, property],
		])
			expect(() => applyArticleLinkDismissals(change, overlap)).toThrow(
				/overlap/,
			);
		expect(() => applyArticleLinkDismissals(change, [member, member])).toThrow(
			/twice/,
		);
	});
});
