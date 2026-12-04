import { createServerFn } from "@tanstack/react-start";
import type mysql from "mysql2/promise";
import { ARTICLE_CONTENT_CONFLICT } from "~/lib/article-content-conflict";
import { canonicalJson } from "~/lib/canonical-json";
import {
	ARTICLE_LINK_ORIGIN,
	articleContentFingerprint,
	enqueueArticleSearch,
	ensureArticleSearchQueue,
	syncArticleContentWrite,
} from "./article-content-write.server";
import {
	type CoveringSource,
	isCoveringSourceSchemaMissing,
	normalizeCoveringSources,
} from "./covering-sources";
import {
	assertCoveringSourcesExist,
	replaceCoveringSources,
	updateCoverageVerified,
} from "./covering-sources-store.server";
import {
	query,
	queryOne,
	transaction,
	txExecute,
	txQuery,
	txQueryOne,
} from "./db";
import { syncDedicationExpiry } from "./dedication-expiry";
import {
	ensureDedicationExpirySnapshots,
	preserveDeletedDedicationTarget,
} from "./dedication-expiry-snapshots.server";
import {
	assertHebrewDateArticleEligible,
	assertHebrewDatesAvailable,
	type HebrewDateAssignment,
	invalidateUnsentBulletinsForHebrewDates,
	isHebrewDateSchemaMissing,
	normalizeHebrewDates,
	replaceHebrewDates,
} from "./hebrew-dates";
import {
	loadArticleMoedIds,
	txReplaceArticleMoadim,
} from "./moadim-links.server";

import {
	articleChange,
	mergeCoveringSpans,
	moedChange,
	revalidateWebsite,
} from "./website-revalidate";

export interface Article {
	id: number;
	perek_id: number;
	author_id: number;
	abstract: string | null;
	name: string;
	priority: number;
	distributable: boolean;
	/**
	 * Verified verse-level coverage state (#2189): TRUE means the
	 * coveringSources rows are the article's verified coverage and drive
	 * verse/range lookups; FALSE means coverage is unknown and consumers
	 * fall back to the primary perek association. FALSE is also returned
	 * when the covering-source schema is not deployed yet.
	 */
	coverage_verified: boolean;
	/**
	 * The article's persisted covering sources, ordered by coordinate.
	 * `undefined` means the covering-source schema is not deployed — never
	 * "the article covers no pesukim"; an explicitly empty array means no
	 * rows are mapped (coverage unknown or cleared).
	 */
	coveringSources?: CoveringSource[];
	/**
	 * The article's recurring Hebrew-date assignments (#3098), ordered by
	 * month/day. `undefined` means the Hebrew-date schema is not deployed —
	 * never "the article has no dates"; an explicitly empty array means no
	 * assignments.
	 */
	hebrewDates?: HebrewDateAssignment[];
	/**
	 * Number of covering-source rows, populated by the list queries for
	 * review badges; `undefined` when the schema is not deployed.
	 */
	covering_count?: number;
	/**
	 * The moadim explicitly linked to this article (#3101). `undefined`
	 * means the moed schema is not deployed — never "linked to nothing".
	 */
	moedIds?: number[];
	content?: string | null;
	/** Returned with detail/write responses for guarded editor saves. */
	editFingerprint?: string;
	author_name?: string; // Populated when joined with authors table
}

export interface ArticleFormData {
	perek_id: number;
	author_id: number;
	abstract: string;
	name: string;
	priority: number;
	distributable: boolean;
	content: string;
	/**
	 * Covering-source update semantics:
	 * - omitted: coverage state is left untouched — older clients and
	 *   unrelated edits can never wipe mappings.
	 * - array (including []): atomically replaces the persisted set after
	 *   coordinate/duplicate/existence validation; `coverageVerified`
	 *   decides the verified flag for the new set.
	 * - `coverageVerified` alone toggles the flag on the persisted set;
	 *   TRUE requires at least one stored covering row.
	 */
	coveringSources?: CoveringSource[];
	coverageVerified?: boolean;
	/**
	 * Hebrew-date assignment semantics (#3098):
	 * - omitted: the article's date assignments are left untouched.
	 * - array (including []): atomically replaces the persisted set after
	 *   shape/calendar/conflict validation; at most one article may hold a
	 *   given recurring date.
	 */
	hebrewDates?: HebrewDateAssignment[];
	/**
	 * Article↔moed link semantics (#3101): omitted preserves the stored
	 * link set; a supplied array (including []) atomically replaces it
	 * after id validation — the shared relationship contract's `replace`
	 * semantics for the `moadim` entry.
	 */
	moedIds?: number[];
}

const ARTICLE_COLUMNS =
	"id, perek_id, author_id, abstract, name, priority, distributable";
const ARTICLE_COVERAGE_COLUMNS = `${ARTICLE_COLUMNS}, coverage_verified`;
const ARTICLE_COVERAGE_COLUMNS_JOINED =
	"a.id, a.perek_id, a.author_id, a.abstract, a.name, a.priority, a.distributable, a.coverage_verified";
const ARTICLE_COLUMNS_JOINED =
	"a.id, a.perek_id, a.author_id, a.abstract, a.name, a.priority, a.distributable";
const ARTICLE_COVERING_COUNT_SQL = "COUNT(cs.article_id) AS covering_count";
const ARTICLE_COVERING_COUNT_JOIN =
	"LEFT JOIN tanah_article_covering_source cs ON cs.article_id = a.id";

type ArticleRow = Omit<Article, "coveringSources">;

/**
 * Loads the article's persisted covering sources. Returns undefined when
 * the covering-source table is not deployed — distinct from an explicitly
 * empty set — so save round-trips omit the field instead of wiping.
 */
async function loadCoveringSources(
	articleId: number,
): Promise<CoveringSource[] | undefined> {
	try {
		return await query<CoveringSource>(
			"SELECT perek_id, pasuk FROM tanah_article_covering_source WHERE article_id = ? ORDER BY perek_id, pasuk",
			[articleId],
		);
	} catch (error) {
		if (!isCoveringSourceSchemaMissing(error)) throw error;
		return undefined;
	}
}

/**
 * Loads covering sources inside a save transaction for the read-back of a
 * just-written article; undefined when the schema is not deployed.
 */
async function txLoadCoveringSources(
	conn: mysql.PoolConnection,
	articleId: number,
): Promise<CoveringSource[] | undefined> {
	try {
		return await txQuery<CoveringSource>(
			conn,
			"SELECT perek_id, pasuk FROM tanah_article_covering_source WHERE article_id = ? ORDER BY perek_id, pasuk",
			[articleId],
		);
	} catch (error) {
		if (!isCoveringSourceSchemaMissing(error)) throw error;
		return undefined;
	}
}

/**
 * Loads the article's Hebrew-date assignments (#3098). Returns undefined when
 * the Hebrew-date table is not deployed — distinct from an explicitly empty
 * set — so save round-trips omit the field instead of wiping.
 */
async function loadHebrewDates(
	articleId: number,
): Promise<HebrewDateAssignment[] | undefined> {
	try {
		return await query<HebrewDateAssignment>(
			"SELECT hebrew_month, hebrew_day FROM tanah_article_hebrew_date WHERE article_id = ? ORDER BY hebrew_month, hebrew_day",
			[articleId],
		);
	} catch (error) {
		if (!isHebrewDateSchemaMissing(error)) throw error;
		return undefined;
	}
}

/** Loads Hebrew-date assignments inside a save transaction; see loadHebrewDates. */
async function txLoadHebrewDates(
	conn: mysql.PoolConnection,
	articleId: number,
): Promise<HebrewDateAssignment[] | undefined> {
	try {
		return await txQuery<HebrewDateAssignment>(
			conn,
			"SELECT hebrew_month, hebrew_day FROM tanah_article_hebrew_date WHERE article_id = ? ORDER BY hebrew_month, hebrew_day",
			[articleId],
		);
	} catch (error) {
		if (!isHebrewDateSchemaMissing(error)) throw error;
		return undefined;
	}
}

type ArticleQueryOne = (
	sql: string,
	params?: unknown[],
) => Promise<ArticleRow | null>;

/**
 * Selects an article including coverage_verified; degrades to the
 * pre-upgrade column list (coverage reported as unverified) when the
 * column does not exist yet, so edits keep working before the deploy.
 */
async function queryArticleRow(
	queryOneFn: ArticleQueryOne,
	id: number,
	lock = false,
): Promise<ArticleRow | null> {
	const suffix = lock ? " FOR UPDATE" : "";
	try {
		const row = await queryOneFn(
			`SELECT ${ARTICLE_COVERAGE_COLUMNS}, content FROM tanah_article WHERE id = ?${suffix}`,
			[id],
		);
		return row;
	} catch (error) {
		if (!isCoveringSourceSchemaMissing(error)) throw error;
		const row = await queryOneFn(
			`SELECT ${ARTICLE_COLUMNS}, content FROM tanah_article WHERE id = ?${suffix}`,
			[id],
		);
		return row ? { ...row, coverage_verified: false } : null;
	}
}

function withArticleEditFingerprint(article: Article) {
	const version = [
		article.perek_id,
		article.author_id,
		article.name,
		article.abstract ?? "",
		article.priority,
		Boolean(article.distributable),
		article.content ?? "",
		Boolean(article.coverage_verified),
		article.coveringSources ?? null,
		article.hebrewDates ?? null,
		article.moedIds ?? null,
	];
	return {
		...article,
		editFingerprint: articleContentFingerprint(canonicalJson(version)),
	};
}

// Get all articles (without content for performance)
export const getArticles = createServerFn({ method: "GET" }).handler(
	async () => {
		try {
			return await query<ArticleRow>(
				`SELECT ${ARTICLE_COVERAGE_COLUMNS_JOINED}, ${ARTICLE_COVERING_COUNT_SQL} FROM tanah_article a ${ARTICLE_COVERING_COUNT_JOIN} GROUP BY a.id ORDER BY a.perek_id, a.priority`,
			);
		} catch (error) {
			if (!isCoveringSourceSchemaMissing(error)) throw error;
			const rows = await query<ArticleRow>(
				`SELECT ${ARTICLE_COLUMNS_JOINED} FROM tanah_article a ORDER BY a.perek_id, a.priority`,
			);
			return rows.map((row) => ({ ...row, coverage_verified: false }));
		}
	},
);

// Get articles by perek
export const getArticlesByPerek = createServerFn({ method: "GET" })
	.validator((data: number) => data)
	.handler(async ({ data: perekId }) => {
		try {
			return await query<ArticleRow>(
				`SELECT ${ARTICLE_COVERAGE_COLUMNS_JOINED}, au.name as author_name, ${ARTICLE_COVERING_COUNT_SQL}
				 FROM tanah_article a
				 LEFT JOIN tanah_author au ON a.author_id = au.id
				 ${ARTICLE_COVERING_COUNT_JOIN}
				 WHERE a.perek_id = ?
				 GROUP BY a.id ORDER BY a.priority`,
				[perekId],
			);
		} catch (error) {
			if (!isCoveringSourceSchemaMissing(error)) throw error;
			return await query<ArticleRow>(
				`SELECT ${ARTICLE_COLUMNS_JOINED}, au.name as author_name
				 FROM tanah_article a
				 LEFT JOIN tanah_author au ON a.author_id = au.id
				 WHERE a.perek_id = ? ORDER BY a.priority`,
				[perekId],
			);
		}
	});

// Get article by ID (with content)
export const getArticle = createServerFn({ method: "GET" })
	.validator((data: number) => data)
	.handler(async ({ data: id }) =>
		transaction(async (conn) => {
			// The editor's fingerprint must describe one database snapshot.
			const article = await queryArticleRow(
				(sql, params) => txQueryOne<ArticleRow>(conn, sql, params),
				id,
			);
			if (!article) throw new Error("Article not found");
			return withArticleEditFingerprint({
				...article,
				coveringSources: await txLoadCoveringSources(conn, id),
				hebrewDates: await txLoadHebrewDates(conn, id),
				moedIds: await loadArticleMoedIds(id, conn),
			});
		}),
	);

// Create article
export const createArticle = createServerFn({ method: "POST" })
	.validator((data: ArticleFormData) => data)
	.handler(async ({ data }) => {
		if (!data.name || !data.perek_id || !data.author_id) {
			throw new Error("Name, perek_id, and author_id are required");
		}
		// Client-side shape errors surface before any database write.
		const coveringRows =
			data.coveringSources === undefined
				? undefined
				: normalizeCoveringSources(data.coveringSources);
		const hebrewRows =
			data.hebrewDates === undefined
				? undefined
				: normalizeHebrewDates(data.hebrewDates);

		await ensureArticleSearchQueue();
		const affectedMoadim: { id: number; slug: string }[] = [];
		const created = await transaction(async (conn) => {
			if (coveringRows !== undefined) {
				await assertCoveringSourcesExist(conn, coveringRows);
			}
			const result = await txExecute(
				conn,
				"INSERT INTO tanah_article (perek_id, author_id, abstract, name, priority, distributable, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
				[
					data.perek_id,
					data.author_id,
					data.abstract || null,
					data.name,
					data.priority || 1,
					data.distributable === true,
					data.content || null,
				],
			);

			if (coveringRows !== undefined) {
				await replaceCoveringSources(
					conn,
					result.insertId,
					coveringRows,
					data.coverageVerified === true,
				);
			} else if (data.coverageVerified !== undefined) {
				await updateCoverageVerified(
					conn,
					result.insertId,
					data.coverageVerified,
				);
			}
			if (hebrewRows !== undefined) {
				await assertHebrewDatesAvailable(conn, result.insertId, hebrewRows);
				await replaceHebrewDates(conn, result.insertId, hebrewRows);
			}

			if (data.moedIds !== undefined) {
				affectedMoadim.push(
					...((await txReplaceArticleMoadim(
						conn,
						result.insertId,
						data.moedIds,
					)) ?? []),
				);
			}

			const newArticle = await queryArticleRow(
				(sql, params) => txQueryOne<ArticleRow>(conn, sql, params),
				result.insertId,
			);

			if (!newArticle) {
				throw new Error("Failed to retrieve created article");
			}
			await syncArticleContentWrite(
				conn,
				newArticle.id,
				newArticle.content ?? null,
			);
			const hebrewDates = await txLoadHebrewDates(conn, newArticle.id);
			// Post-write eligibility (#3098): an article left holding recurring
			// dates must stay distributable with a body — the bulletin treats
			// an ineligible owner as broken data. Runs inside the transaction
			// whose write already locks the row, so a violation rolls back.
			assertHebrewDateArticleEligible(
				{
					id: newArticle.id,
					name: data.name,
					distributable: data.distributable === true,
					content: data.content,
				},
				hebrewDates,
			);
			return withArticleEditFingerprint({
				...newArticle,
				coveringSources: await txLoadCoveringSources(conn, newArticle.id),
				hebrewDates,
				moedIds: await loadArticleMoedIds(newArticle.id, conn),
			});
		});
		// Post-commit: expire the website's article caches so the new article
		// becomes public without a redeploy (see server/website-revalidate.ts).
		await revalidateWebsite([
			articleChange({
				id: created.id,
				perekIds: [created.perek_id],
				authorIds: [created.author_id],
			}),
			// One moed change per explicitly-linked moed — those detail pages
			// now list the new article in their union result.
			...affectedMoadim.map((moed) =>
				moedChange({ id: moed.id, slug: moed.slug }),
			),
		]);
		if (hebrewRows !== undefined) {
			await invalidateUnsentBulletinsForHebrewDates(hebrewRows);
		}
		return created;
	});

// Update article
export const updateArticle = createServerFn({ method: "POST" })
	.validator(
		(
			data: {
				id: number;
				expectedEditFingerprint?: string;
			} & ArticleFormData,
		) => data,
	)
	.handler(async ({ data }) => {
		if (!data.name || !data.perek_id || !data.author_id) {
			throw new Error("Name, perek_id, and author_id are required");
		}
		const coveringRows =
			data.coveringSources === undefined
				? undefined
				: normalizeCoveringSources(data.coveringSources);
		const hebrewRows =
			data.hebrewDates === undefined
				? undefined
				: normalizeHebrewDates(data.hebrewDates);

		await ensureArticleSearchQueue();
		let previousPerekId: number | null = null;
		let previousAuthorId: number | null = null;
		// The covering rows destroyed by a replace — the website unions them
		// with the live rows to expire every touched reading unit.
		let previousCovering: CoveringSource[] = [];
		// The Hebrew dates destroyed by a replace — unsent prepared bulletins
		// for either side must regenerate post-commit (#3098).
		let previousHebrewDates: HebrewDateAssignment[] = [];
		const affectedMoadim: { id: number; slug: string }[] = [];
		const updatedArticle = await transaction(async (conn) => {
			const current = await queryArticleRow(
				(sql, params) => txQueryOne<ArticleRow>(conn, sql, params),
				data.id,
				true,
			);
			const coveringSources = await txLoadCoveringSources(conn, data.id);
			const currentHebrewDates = await txLoadHebrewDates(conn, data.id);
			if (data.expectedEditFingerprint !== undefined) {
				if (
					!current ||
					withArticleEditFingerprint({
						...current,
						coveringSources,
						hebrewDates: currentHebrewDates,
						moedIds: await loadArticleMoedIds(data.id, conn),
					}).editFingerprint !== data.expectedEditFingerprint
				)
					throw new Error(ARTICLE_CONTENT_CONFLICT);
			} else if (
				current?.content !== data.content &&
				current?.content?.includes(
					['<a href="', ARTICLE_LINK_ORIGIN, "/pedia/"].join(""),
				)
			) {
				// A tab loaded during an earlier release can still call this RPC
				// without a fingerprint. Preserve any links merged since it loaded.
				throw new Error(ARTICLE_CONTENT_CONFLICT);
			}
			// Capture the old associations under the same lock as the guard.
			previousPerekId = current?.perek_id ?? null;
			previousAuthorId = current?.author_id ?? null;
			previousCovering = coveringSources ?? [];
			previousHebrewDates = currentHebrewDates ?? [];

			if (coveringRows !== undefined) {
				await assertCoveringSourcesExist(conn, coveringRows);
			}
			await txExecute(
				conn,
				"UPDATE tanah_article SET perek_id = ?, author_id = ?, abstract = ?, name = ?, priority = ?, distributable = ?, content = ? WHERE id = ?",
				[
					data.perek_id,
					data.author_id,
					data.abstract || null,
					data.name,
					data.priority || 1,
					data.distributable === true,
					data.content || null,
					data.id,
				],
			);

			if (coveringRows !== undefined) {
				await replaceCoveringSources(
					conn,
					data.id,
					coveringRows,
					data.coverageVerified === true,
				);
			} else if (data.coverageVerified !== undefined) {
				await updateCoverageVerified(conn, data.id, data.coverageVerified);
			}
			if (hebrewRows !== undefined) {
				await assertHebrewDatesAvailable(conn, data.id, hebrewRows);
				await replaceHebrewDates(conn, data.id, hebrewRows);
			}

			if (data.moedIds !== undefined) {
				affectedMoadim.push(
					...((await txReplaceArticleMoadim(conn, data.id, data.moedIds)) ??
						[]),
				);
			}

			const updated = await queryArticleRow(
				(sql, params) => txQueryOne<ArticleRow>(conn, sql, params),
				data.id,
			);

			if (!updated) {
				throw new Error("Failed to retrieve updated article");
			}
			await syncArticleContentWrite(conn, data.id, updated.content ?? null);
			const hebrewDates = await txLoadHebrewDates(conn, data.id);
			// Post-write eligibility (#3098): whether the assignments were just
			// replaced or pre-existed, an article left holding recurring dates
			// must stay distributable with a body — the bulletin treats an
			// ineligible owner as broken data. Runs inside the transaction
			// whose write already locks the row, so a violation rolls back.
			assertHebrewDateArticleEligible(
				{
					id: data.id,
					name: data.name,
					distributable: data.distributable === true,
					content: data.content,
				},
				hebrewDates,
			);
			return withArticleEditFingerprint({
				...updated,
				coveringSources: await txLoadCoveringSources(conn, data.id),
				hebrewDates,
				moedIds: await loadArticleMoedIds(data.id, conn),
			});
		});
		// Old ∪ new associations: a perek/author move or a coverage replace
		// leaves the old surfaces stale — the change carries both sides.
		const perekIds = new Set([updatedArticle.perek_id]);
		if (previousPerekId !== null) perekIds.add(previousPerekId);
		const authorIds = new Set([updatedArticle.author_id]);
		if (previousAuthorId !== null) authorIds.add(previousAuthorId);
		await revalidateWebsite([
			articleChange({
				id: updatedArticle.id,
				perekIds: [...perekIds],
				authorIds: [...authorIds],
				...(previousCovering.length > 0
					? { coveringSpans: mergeCoveringSpans(previousCovering) }
					: {}),
			}),
			// old ∪ new explicit link set — every touched moed page expires.
			...affectedMoadim.map((moed) =>
				moedChange({ id: moed.id, slug: moed.slug }),
			),
		]);
		if (hebrewRows !== undefined) {
			// Both sides of the replace can govern a prepared bulletin's date.
			await invalidateUnsentBulletinsForHebrewDates([
				...previousHebrewDates,
				...hebrewRows,
			]);
		}
		return updatedArticle;
	});

// Delete article
export const deleteArticle = createServerFn({ method: "POST" })
	.validator((data: number) => data)
	.handler(async ({ data }) => {
		await ensureArticleSearchQueue();
		await ensureDedicationExpirySnapshots();
		// Resolve the associations before the delete — afterwards the row,
		// its perek/author and its covering rows can no longer be enumerated.
		const deleted = await queryOne<{ perek_id: number; author_id: number }>(
			"SELECT perek_id, author_id FROM tanah_article WHERE id = ?",
			[data],
		);
		const deletedCovering = (await loadCoveringSources(data)) ?? [];
		// Assignment rows cascade-delete with the article — captured now so
		// unsent prepared bulletins for those dates regenerate (#3098).
		const deletedHebrewDates = (await loadHebrewDates(data)) ?? [];
		// The article's moed links cascade with the row — capture the moed
		// slugs now so those detail pages expire their union lists.
		const deletedMoedIds = (await loadArticleMoedIds(data)) ?? [];
		const deletedMoeds =
			deletedMoedIds.length > 0
				? await query<{ id: number; slug: string }>(
						`SELECT id, slug FROM tanah_moed WHERE id IN (${deletedMoedIds.map(() => "?").join(",")})`,
						deletedMoedIds,
					)
				: [];
		const affectedDedications = await transaction(async (conn) => {
			const expiryIds = await preserveDeletedDedicationTarget(conn, {
				kind: "article",
				articleId: data,
			});
			// Coverage rows are removed with the article — explicitly (the FK
			// ON DELETE CASCADE is the backstop) so cleanup does not depend on
			// constraint enforcement order. A pre-upgrade database has no
			// covering-source table and therefore nothing to clean.
			try {
				await txExecute(
					conn,
					"DELETE FROM tanah_article_covering_source WHERE article_id = ?",
					[data],
				);
			} catch (error) {
				if (!isCoveringSourceSchemaMissing(error)) throw error;
			}
			await txExecute(conn, "DELETE FROM tanah_article WHERE id = ?", [data]);
			// Enqueue the deleted id too: the worker observes the missing row and
			// purges it from the index — deleted articles must stop matching.
			await enqueueArticleSearch(conn, data);
			return expiryIds;
		});
		for (const id of affectedDedications) void syncDedicationExpiry(id, false);
		// The deleted row's perek/author/coverage surfaces expire; the
		// destroyed associations ride along so no stale surface remains.
		if (deleted) {
			await revalidateWebsite([
				articleChange({
					id: data,
					perekIds: [deleted.perek_id],
					authorIds: [deleted.author_id],
					...(deletedCovering.length > 0
						? { coveringSpans: mergeCoveringSpans(deletedCovering) }
						: {}),
				}),
				// The cascaded article↔moed links expire the moed union lists.
				...deletedMoeds.map((moed) =>
					moedChange({ id: moed.id, slug: moed.slug }),
				),
			]);
		}
		await invalidateUnsentBulletinsForHebrewDates(deletedHebrewDates);
		return { success: true };
	});
