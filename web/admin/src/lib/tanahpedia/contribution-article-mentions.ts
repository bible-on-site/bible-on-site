import { contributionArticleId } from "./contribution-article-links";
import {
	contributionIdentifierKey,
	contributionRecordId,
} from "./contribution-identifiers";

export const MAX_ARTICLE_MENTION_CONTEXT = 80;
export const MAX_ARTICLE_MENTION_QUOTE = 255;
export const MAX_ARTICLE_MENTION_LINKS = 250;

export interface ArticleMentionAnchor {
	spanStart: number;
	spanEnd: number;
	quote: string;
	prefix: string;
	suffix: string;
}

export interface ArticleMentionLink extends ArticleMentionAnchor {
	entryId: string;
}

export interface ArticleMentionLinkInput extends ArticleMentionLink {
	/** The exact article revision in which an editor explicitly picked this occurrence. */
	selectedContentHash?: string;
}

type MentionPosition = Pick<
	ArticleMentionLink,
	"entryId" | "spanStart" | "spanEnd"
>;

export interface ArticleMentionBase {
	contentHash: string;
	perekId: number;
	authorId: number;
	existing: MentionPosition[];
}

export interface ArticleMentionChange {
	contentHash: string;
	links: ArticleMentionLink[];
}

export interface ArticleMentionChangeInput {
	kind: "article_mentions";
	targetId: string;
	after: Omit<ArticleMentionChange, "links"> & {
		links: ArticleMentionLinkInput[];
	};
}

function fields(value: unknown, allowed: readonly string[], label: string) {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error(label + " must be an object");
	const result = value as Record<string, unknown>;
	if (Object.keys(result).some((key) => !allowed.includes(key)))
		throw new Error(label + " contains unsupported fields");
	return result;
}

function contentHash(value: unknown): string {
	if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
		throw new Error("Select a reference from the current article text");
	return value;
}

function exactText(value: unknown, max: number, label: string): string {
	if (typeof value !== "string" || value.length > max)
		throw new Error("Invalid article reference " + label);
	return value;
}

export function validateArticleMentionSpan(start: unknown, end: unknown) {
	if (
		typeof start !== "number" ||
		typeof end !== "number" ||
		!Number.isSafeInteger(start) ||
		!Number.isSafeInteger(end) ||
		start < 0 ||
		end <= start ||
		end > 16_777_215
	)
		throw new Error("Invalid article reference range");
	return { spanStart: start, spanEnd: end };
}

function position(input: Record<string, unknown>): MentionPosition {
	return {
		...validateArticleMentionSpan(input.spanStart, input.spanEnd),
		entryId: contributionRecordId(input.entryId, "entryId"),
	};
}

function sortAndCheck<T extends MentionPosition>(positions: T[]): T[] {
	const sorted = positions.sort((a, b) => a.spanStart - b.spanStart);
	for (let index = 1; index < sorted.length; index++) {
		if (sorted[index].spanStart < sorted[index - 1].spanEnd)
			throw new Error("Article reference ranges must not overlap");
	}
	return sorted;
}

export function validateArticleMentionChange(
	raw: Record<string, unknown>,
	options: { allowUnresolvedOverlap?: boolean } = {},
): ArticleMentionChangeInput {
	const after = fields(
		raw.after,
		["contentHash", "links"],
		"Article reference proposal",
	);
	if (
		!Array.isArray(after.links) ||
		!after.links.length ||
		after.links.length > MAX_ARTICLE_MENTION_LINKS
	)
		throw new Error(
			"Select between 1 and " +
				MAX_ARTICLE_MENTION_LINKS +
				" article references",
		);
	const allowedLinkFields = [
		"entryId",
		"spanStart",
		"spanEnd",
		"quote",
		"prefix",
		"suffix",
	];
	if (options.allowUnresolvedOverlap)
		allowedLinkFields.push("selectedContentHash");
	const links = after.links.map((value) => {
		const input = fields(value, allowedLinkFields, "Article reference");
		const quote = exactText(input.quote, MAX_ARTICLE_MENTION_QUOTE, "quote");
		if (!quote.trim())
			throw new Error("Select a nonempty quote in the article");
		return {
			...position(input),
			quote,
			prefix: exactText(input.prefix, MAX_ARTICLE_MENTION_CONTEXT, "prefix"),
			suffix: exactText(input.suffix, MAX_ARTICLE_MENTION_CONTEXT, "suffix"),
			...(input.selectedContentHash === undefined
				? {}
				: { selectedContentHash: contentHash(input.selectedContentHash) }),
		};
	});
	return {
		kind: "article_mentions",
		targetId: contributionArticleId(raw.targetId),
		after: {
			contentHash: contentHash(after.contentHash),
			// The editor may temporarily hold anchors from more than one revision.
			links: options.allowUnresolvedOverlap ? links : sortAndCheck(links),
		},
	};
}

export function validateArticleMentionBase(raw: unknown): ArticleMentionBase {
	const input = fields(
		raw,
		["contentHash", "perekId", "authorId", "existing"],
		"Article reference base",
	);
	if (
		typeof input.perekId !== "number" ||
		!Number.isSafeInteger(input.perekId) ||
		input.perekId < 1
	)
		throw new Error("Invalid article Perek");
	if (
		typeof input.authorId !== "number" ||
		!Number.isSafeInteger(input.authorId) ||
		input.authorId < 1
	)
		throw new Error("Invalid article author");
	if (!Array.isArray(input.existing))
		throw new Error("Invalid existing article references");
	return {
		contentHash: contentHash(input.contentHash),
		perekId: input.perekId,
		authorId: input.authorId,
		existing: sortAndCheck(
			input.existing.map((value) =>
				position(
					fields(
						value,
						["entryId", "spanStart", "spanEnd"],
						"Existing article reference",
					),
				),
			),
		),
	};
}

export function articleMentionPositionKey(
	span: Pick<ArticleMentionAnchor, "spanStart" | "spanEnd">,
) {
	return String(span.spanStart) + ":" + String(span.spanEnd);
}

export function articleMentionsHaveEffect(
	before: ArticleMentionBase,
	after: ArticleMentionChange,
): boolean {
	const already = new Map(
		before.existing.map((link) => [
			articleMentionPositionKey(link),
			contributionIdentifierKey(link.entryId),
		]),
	);
	return after.links.some(
		(link) =>
			already.get(articleMentionPositionKey(link)) !==
			contributionIdentifierKey(link.entryId),
	);
}
