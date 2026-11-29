import { createServerFn } from "@tanstack/react-start";
import { execute, query, queryOne } from "./db";
import { resolveAuthorPortraitUrl, resolveAuthorPortraitUrls } from "./s3";
import { authorChange, revalidateWebsite } from "./website-revalidate";

// imageUrl is resolved at runtime from the author ID — the active portrait
// selection mirrors the public website (released transparent PNG, versioned
// replacement JPEG, or the legacy fallback). There is NO image_url column in
// tanah_author — do not add one.
export interface Author {
	id: number;
	name: string;
	details: string;
	imageUrl: string;
}

export interface AuthorOption {
	id: number;
	name: string;
}

export interface AuthorFormData {
	name: string;
	details: string;
}

interface AuthorRow {
	id: number;
	name: string;
	details: string;
}

function toAuthor(row: AuthorRow, imageUrl: string): Author {
	return {
		id: row.id,
		name: row.name,
		details: row.details,
		imageUrl,
	};
}

async function toResolvedAuthor(row: AuthorRow): Promise<Author> {
	return toAuthor(row, await resolveAuthorPortraitUrl(row.id));
}

// Lightweight author choices for pickers that do not render portraits.
export const getAuthorOptions = createServerFn({ method: "GET" }).handler(
	async (): Promise<AuthorOption[]> =>
		query<AuthorOption>("SELECT id, name FROM tanah_author ORDER BY name"),
);

// Get all authors
export const getAuthors = createServerFn({ method: "GET" }).handler(
	async () => {
		const rows = await query<AuthorRow>(
			"SELECT id, name, details FROM tanah_author ORDER BY name",
		);
		const imageUrls = await resolveAuthorPortraitUrls(
			rows.map((row) => row.id),
		);
		return rows.map((row, index) => toAuthor(row, imageUrls[index]));
	},
);

// Get author by ID
export const getAuthor = createServerFn({ method: "GET" })
	.validator((data: number) => data)
	.handler(async ({ data: id }) => {
		const row = await queryOne<AuthorRow>(
			"SELECT id, name, details FROM tanah_author WHERE id = ?",
			[id],
		);

		if (!row) {
			throw new Error("Author not found");
		}

		return toResolvedAuthor(row);
	});

// Create author
export const createAuthor = createServerFn({ method: "POST" })
	.validator((data: AuthorFormData) => data)
	.handler(async ({ data }) => {
		if (!data.name) {
			throw new Error("Name is required");
		}

		const result = await execute(
			"INSERT INTO tanah_author (name, details) VALUES (?, ?)",
			[data.name, data.details || ""],
		);

		const row = await queryOne<AuthorRow>(
			"SELECT id, name, details FROM tanah_author WHERE id = ?",
			[result.insertId],
		);

		if (!row) {
			throw new Error("Failed to retrieve created author");
		}

		const author = await toResolvedAuthor(row);
		// Post-commit: expire the website's author/article caches so the new
		// author becomes public without a redeploy (see server/website-revalidate.ts).
		await revalidateWebsite([
			authorChange({ id: author.id, name: author.name }),
		]);
		return author;
	});

// Update author
export const updateAuthor = createServerFn({ method: "POST" })
	.validator((data: { id: number } & AuthorFormData) => data)
	.handler(async ({ data }) => {
		if (!data.name) {
			throw new Error("Name is required");
		}

		// A rename changes the author's public slug — capture the old one so
		// the stale URL is notified alongside the new one.
		const previous = await queryOne<{ name: string }>(
			"SELECT name FROM tanah_author WHERE id = ?",
			[data.id],
		);
		await execute(
			"UPDATE tanah_author SET name = ?, details = ? WHERE id = ?",
			[data.name, data.details || "", data.id],
		);

		const row = await queryOne<AuthorRow>(
			"SELECT id, name, details FROM tanah_author WHERE id = ?",
			[data.id],
		);

		if (!row) {
			throw new Error("Failed to retrieve updated author");
		}

		const author = await toResolvedAuthor(row);
		await revalidateWebsite([
			authorChange({
				id: author.id,
				name: author.name,
				...(previous && previous.name !== author.name
					? { oldName: previous.name }
					: {}),
			}),
		]);
		return author;
	});

// Delete author
export const deleteAuthor = createServerFn({ method: "POST" })
	.validator((data: number) => data)
	.handler(async ({ data: id }) => {
		// Resolve the public URL before the delete — the row is gone after.
		const previous = await queryOne<{ name: string }>(
			"SELECT name FROM tanah_author WHERE id = ?",
			[id],
		);
		await execute("DELETE FROM tanah_author WHERE id = ?", [id]);
		// The author's pages and their articles' surfaces expire; the website
		// resolves the orphaned articles by id.
		if (previous) {
			await revalidateWebsite([authorChange({ id, name: previous.name })]);
		}
		return { success: true };
	});
