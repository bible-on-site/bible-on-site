import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { executeMock, queryMock, queryOneMock, resolveAuthorPortraitUrlsMock } =
	vi.hoisted(() => ({
		executeMock: vi.fn(),
		queryMock: vi.fn(),
		queryOneMock: vi.fn(),
		resolveAuthorPortraitUrlsMock: vi.fn(),
	}));

vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => ({
		validator: (validate: (data: unknown) => unknown) => ({
			handler:
				(fn: (args: { data: unknown }) => unknown) =>
				(args: { data: unknown }) =>
					fn({ data: validate(args.data) }),
		}),
		handler: (fn: unknown) => fn,
	}),
}));

vi.mock("~/server/db", () => ({
	execute: executeMock,
	query: queryMock,
	queryOne: queryOneMock,
}));

vi.mock("~/server/s3", () => ({
	getAuthorImageUrl: (id: number) => `https://img.example.com/${id}.jpg`,
	resolveAuthorPortraitUrl: (id: number) =>
		Promise.resolve(`https://img.example.com/${id}.jpg`),
	resolveAuthorPortraitUrls: resolveAuthorPortraitUrlsMock,
}));

import {
	createAuthor,
	deleteAuthor,
	getAuthor,
	getAuthorOptions,
	getAuthors,
	updateAuthor,
} from "~/server/authors";
import { __resetRevalidateForTests } from "~/server/website-revalidate";

describe("authors api", () => {
	beforeEach(() => {
		executeMock.mockReset().mockResolvedValue({ insertId: 7 });
		queryMock.mockReset().mockResolvedValue([]);
		queryOneMock.mockReset();
		resolveAuthorPortraitUrlsMock
			.mockReset()
			.mockImplementation((ids: number[]) =>
				Promise.resolve(ids.map((id) => `https://img.example.com/${id}.jpg`)),
			);
	});

	it("lists authors with derived image urls", async () => {
		queryMock.mockResolvedValue([{ id: 1, name: 'רש"י', details: "פירוש" }]);

		await expect(getAuthors()).resolves.toEqual([
			{
				id: 1,
				name: 'רש"י',
				details: "פירוש",
				imageUrl: "https://img.example.com/1.jpg",
			},
		]);
		expect(resolveAuthorPortraitUrlsMock).toHaveBeenCalledWith([1]);
	});

	it("lists picker options without resolving portraits", async () => {
		queryMock.mockResolvedValue([{ id: 1, name: 'רש"י' }]);

		await expect(getAuthorOptions()).resolves.toEqual([
			{ id: 1, name: 'רש"י' },
		]);
		expect(queryMock).toHaveBeenCalledWith(
			"SELECT id, name FROM tanah_author ORDER BY name",
		);
		expect(resolveAuthorPortraitUrlsMock).not.toHaveBeenCalled();
	});

	it("returns one author by id", async () => {
		queryOneMock.mockResolvedValue({ id: 2, name: 'רמב"ם', details: "" });

		await expect(getAuthor({ data: 2 })).resolves.toEqual({
			id: 2,
			name: 'רמב"ם',
			details: "",
			imageUrl: "https://img.example.com/2.jpg",
		});
		expect(queryOneMock.mock.calls[0]?.[1]).toEqual([2]);
	});

	it("throws for a missing author", async () => {
		queryOneMock.mockResolvedValue(null);

		await expect(getAuthor({ data: 99 })).rejects.toThrow("Author not found");
	});

	it("requires a name when creating", async () => {
		await expect(
			createAuthor({ data: { name: "", details: "x" } }),
		).rejects.toThrow("Name is required");
		expect(executeMock).not.toHaveBeenCalled();
	});

	it("inserts and returns the created author", async () => {
		queryOneMock.mockResolvedValue({ id: 7, name: "אבן עזרא", details: "" });

		await expect(
			createAuthor({ data: { name: "אבן עזרא", details: "" } }),
		).resolves.toMatchObject({ id: 7 });
		expect(executeMock).toHaveBeenCalledWith(
			"INSERT INTO tanah_author (name, details) VALUES (?, ?)",
			["אבן עזרא", ""],
		);
	});

	it("throws when the created row cannot be read back", async () => {
		queryOneMock.mockResolvedValue(null);

		await expect(
			createAuthor({ data: { name: "אבן עזרא", details: "" } }),
		).rejects.toThrow("Failed to retrieve created author");
	});

	it("requires a name when updating", async () => {
		await expect(
			updateAuthor({ data: { id: 3, name: "", details: "x" } }),
		).rejects.toThrow("Name is required");
		expect(executeMock).not.toHaveBeenCalled();
	});

	it("updates and returns the author", async () => {
		queryOneMock.mockResolvedValue({ id: 3, name: 'רד"ק', details: "ד" });

		await expect(
			updateAuthor({ data: { id: 3, name: 'רד"ק', details: "ד" } }),
		).resolves.toMatchObject({ id: 3, name: 'רד"ק' });
		expect(executeMock).toHaveBeenCalledWith(
			"UPDATE tanah_author SET name = ?, details = ? WHERE id = ?",
			['רד"ק', "ד", 3],
		);
	});

	it("throws when the updated row cannot be read back", async () => {
		queryOneMock.mockResolvedValue(null);

		await expect(
			updateAuthor({ data: { id: 3, name: 'רד"ק', details: "" } }),
		).rejects.toThrow("Failed to retrieve updated author");
	});

	it("deletes an author", async () => {
		executeMock.mockResolvedValue({ affectedRows: 1 });

		await expect(deleteAuthor({ data: 4 })).resolves.toEqual({
			success: true,
		});
		expect(executeMock).toHaveBeenCalledWith(
			"DELETE FROM tanah_author WHERE id = ?",
			[4],
		);
	});
});

describe("author saves invalidate the website", () => {
	const ENV_KEYS = ["VITE_WEBSITE_URL", "REVALIDATE_SECRET"] as const;
	let savedEnv: Record<string, string | undefined>;
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		savedEnv = {};
		for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
		process.env.VITE_WEBSITE_URL = "https://site.test";
		process.env.REVALIDATE_SECRET = "s3cr3t";
		__resetRevalidateForTests();
		fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response("{}", { status: 200 }));
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			if (savedEnv[key] === undefined) delete process.env[key];
			else process.env[key] = savedEnv[key];
		}
		fetchSpy.mockRestore();
	});

	/** The typed entity changes posted to the website across all calls. */
	function sentChanges(): Record<string, unknown>[] {
		return fetchSpy.mock.calls.flatMap((call: unknown[]) => {
			const body = (call[1] as RequestInit | undefined)?.body;
			return body ? (JSON.parse(String(body)).changes ?? []) : [];
		});
	}

	it("sends the author change after a commit", async () => {
		queryOneMock
			.mockResolvedValueOnce({ name: 'רד"ק' })
			.mockResolvedValueOnce({ id: 3, name: 'רד"ק', details: "ד" });

		await updateAuthor({ data: { id: 3, name: 'רד"ק', details: "ד" } });

		expect(sentChanges()).toEqual([{ kind: "author", id: 3, name: 'רד"ק' }]);
	});

	it("carries the pre-rename name so the stale slug expires", async () => {
		queryOneMock
			.mockResolvedValueOnce({ name: "ישן" })
			.mockResolvedValueOnce({ id: 3, name: "חדש", details: "ד" });

		await updateAuthor({ data: { id: 3, name: "חדש", details: "ד" } });

		expect(sentChanges()).toEqual([
			{ kind: "author", id: 3, name: "חדש", oldName: "ישן" },
		]);
	});

	it("carries only the new name when the previous row is missing", async () => {
		queryOneMock
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ id: 3, name: "חדש", details: "ד" });

		await updateAuthor({ data: { id: 3, name: "חדש", details: "ד" } });

		expect(sentChanges()).toEqual([{ kind: "author", id: 3, name: "חדש" }]);
	});

	it("carries the removed author's name after a delete", async () => {
		queryOneMock.mockResolvedValue({ name: "נמחק" });

		await deleteAuthor({ data: 3 });

		expect(sentChanges()).toEqual([{ kind: "author", id: 3, name: "נמחק" }]);
	});

	it("sends nothing when the deleted author row was already gone", async () => {
		queryOneMock.mockResolvedValue(null);

		await deleteAuthor({ data: 3 });

		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
