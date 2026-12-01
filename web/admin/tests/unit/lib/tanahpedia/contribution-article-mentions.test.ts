import { describe, expect, it } from "vitest";
import {
	type ArticleMentionLink,
	articleMentionsHaveEffect,
	validateArticleMentionBase,
	validateArticleMentionChange,
	validateArticleMentionSpan,
} from "~/lib/tanahpedia/contribution-article-mentions";
import { applyContributionDismissals } from "~/lib/tanahpedia/contribution-dismissals";
import type { ReviewedChange } from "~/lib/tanahpedia/contributions";

const entryId = "b625162a-5d70-4a2e-9653-7cf840ad9209";
const otherId = "a625162a-5d70-4a2e-9653-7cf840ad9209";
const contentHash = "ab".repeat(32);
const first: ArticleMentionLink = {
	entryId,
	spanStart: 6,
	spanEnd: 13,
	quote: " ירושלים",
	prefix: "בדרך",
	suffix: " עטורת הרים",
};
const second: ArticleMentionLink = {
	...first,
	spanStart: 30,
	spanEnd: 37,
};
const overlap: ArticleMentionLink = { ...second, spanStart: 12 };
const payload = (links: unknown, hash: unknown = contentHash) => ({
	kind: "article_mentions",
	targetId: "42",
	after: { contentHash: hash, links },
});
const position = ({ spanStart, spanEnd, entryId }: ArticleMentionLink) => ({
	spanStart,
	spanEnd,
	entryId,
});
const request = (link: ArticleMentionLink) => ({
	kind: "article_mention",
	changeIndex: 0,
	spanStart: link.spanStart,
	spanEnd: link.spanEnd,
});

describe("article reference changes", () => {
	it("keeps exact excerpts and canonicalizes current positions", () => {
		expect(validateArticleMentionChange(payload([second, first]))).toEqual(
			payload([first, second]),
		);
		expect(() =>
			validateArticleMentionChange({ ...payload([first]), targetId: entryId }),
		).toThrow();
		expect(() =>
			validateArticleMentionChange(payload([first, overlap])),
		).toThrow("must not overlap");
		expect(
			validateArticleMentionChange(payload([overlap, first]), {
				allowUnresolvedOverlap: true,
			}),
		).toEqual(payload([overlap, first]));
	});

	it("accepts selection provenance only on authoring input", () => {
		const selected = { ...first, selectedContentHash: contentHash };
		expect(
			validateArticleMentionChange(payload([selected]), {
				allowUnresolvedOverlap: true,
			}),
		).toEqual(payload([selected]));
		expect(() => validateArticleMentionChange(payload([selected]))).toThrow(
			"unsupported fields",
		);
		expect(() =>
			validateArticleMentionChange(
				payload([{ ...selected, selectedContentHash: "stale" }]),
				{ allowUnresolvedOverlap: true },
			),
		).toThrow("current article text");
	});

	it.each([
		[undefined, contentHash],
		[[], contentHash],
		[Array.from({ length: 251 }, () => first), contentHash],
		[[null], contentHash],
		[[{ ...first, url: "untrusted" }], contentHash],
		[[{ ...first, quote: " " }], contentHash],
		[[{ ...first, prefix: "x".repeat(81) }], contentHash],
		[[{ ...first, suffix: null }], contentHash],
		[[{ ...first, entryId: "slug" }], contentHash],
		[[first], "AB".repeat(32)],
		[[first], 123],
	])("rejects an invalid reference payload %#", (links, hash) => {
		expect(() => validateArticleMentionChange(payload(links, hash))).toThrow();
	});
	it("rejects unsupported properties and non-object after values", () => {
		expect(() => validateArticleMentionChange({ after: null })).toThrow(
			"must be an object",
		);
		expect(() =>
			validateArticleMentionChange({
				after: { contentHash, links: [first], other: true },
			}),
		).toThrow("unsupported fields");
	});
	it.each([
		["0", 8],
		[0, "8"],
		[0.5, 8],
		[0, 8.8],
		[-1, 8],
		[8, 8],
		[0, 16_777_216],
	])("rejects invalid positions %s through %s", (start, end) => {
		expect(() => validateArticleMentionSpan(start, end)).toThrow("range");
	});

	it("validates existing canonical spans and compares stable destinations", () => {
		const base = {
			contentHash,
			perekId: 42,
			authorId: 3,
			existing: [position(second), position(first)],
		};
		const canonical = validateArticleMentionBase(base);
		expect(canonical.existing).toEqual([position(first), position(second)]);
		expect(
			articleMentionsHaveEffect(canonical, { contentHash, links: [first] }),
		).toBe(false);
		expect(
			articleMentionsHaveEffect(canonical, {
				contentHash,
				links: [{ ...first, entryId: otherId }],
			}),
		).toBe(true);
		expect(() =>
			validateArticleMentionBase({ ...base, perekId: "42" }),
		).toThrow("Invalid article Perek");
		expect(() => validateArticleMentionBase({ ...base, perekId: 0 })).toThrow(
			"Invalid article Perek",
		);
		expect(() => validateArticleMentionBase({ ...base, authorId: 0 })).toThrow(
			"Invalid article author",
		);
		expect(() =>
			validateArticleMentionBase({ ...base, existing: null }),
		).toThrow("Invalid existing");
		expect(() =>
			validateArticleMentionBase({
				...base,
				existing: [position(first), position(overlap)],
			}),
		).toThrow("must not overlap");
	});

	it("dismisses only the exact selected link and its scoped before state", () => {
		const toOtherEntry = { ...second, entryId: otherId };
		const keptLabels = {
			articleTitle: "מאמר",
			[`entryTitle:${otherId}`]: "חברון",
			[`entryUniqueName:${otherId}`]: "חברון",
		};
		const change: ReviewedChange = {
			...payload([first, toOtherEntry]),
			kind: "article_mentions",
			after: { contentHash, links: [{ ...first }, toOtherEntry] },
			before: {
				contentHash,
				perekId: 42,
				authorId: 3,
				existing: [position(first)],
			},
			labels: {
				...keptLabels,
				[`entryTitle:${entryId}`]: "ירושלים",
				[`entryUniqueName:${entryId}`]: "ירושלים",
			},
		};
		const dismissed = applyContributionDismissals([change], [request(first)]);
		expect(dismissed.changes).toEqual([
			{
				...change,
				before: { ...change.before, existing: [] },
				after: { contentHash, links: [toOtherEntry] },
				labels: keptLabels,
			},
		]);
		expect(
			applyContributionDismissals([change], [request(first), request(second)])
				.changes,
		).toEqual([]);
		expect(() =>
			applyContributionDismissals([change], [request(overlap)]),
		).toThrow();
		expect(() =>
			applyContributionDismissals([change], [request(first), request(first)]),
		).toThrow();
		expect(() =>
			applyContributionDismissals(
				[change],
				[{ ...request(first), spanStart: -1 }],
			),
		).toThrow();
		expect(() =>
			applyContributionDismissals(
				[change],
				[{ kind: "property", changeIndex: 0, property: "links" }],
			),
		).toThrow("Select each proposed article reference by its span");
		expect(() =>
			applyContributionDismissals(
				[{ ...change, kind: "metadata" }],
				[request(first)],
			),
		).toThrow("Only an article reference proposal supports this selection");
	});

	it("keeps an already-applied occurrence as context but removes a proposal with no new links", () => {
		const last = { ...second, spanStart: 48, spanEnd: 55 };
		const change: ReviewedChange = {
			...payload([first, second, last]),
			kind: "article_mentions",
			after: { contentHash, links: [{ ...first }, { ...second }, last] },
			before: {
				contentHash,
				perekId: 42,
				authorId: 3,
				existing: [position(last)],
			},
			labels: { articleTitle: "מאמר", [`entryTitle:${entryId}`]: "ירושלים" },
		};
		expect(
			applyContributionDismissals([change], [request(second)]).changes,
		).toEqual([{ ...change, after: { contentHash, links: [first, last] } }]);
		expect(
			applyContributionDismissals([change], [request(first), request(second)])
				.changes,
		).toEqual([]);
	});
});
