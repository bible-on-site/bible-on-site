/**
 * @jest-environment node
 */
import { getPerushNotesForPerekBatch } from "../../../../src/app/929/[number]/components/perush-reads";
import { GET } from "../../../../src/app/api/tanah/perush-reads/[perekId]/route";
import { getPerushNotesBatch } from "../../../../src/lib/perushim";
import { getPerushProgressUnitsBatch } from "../../../../src/lib/reading-metrics/service";

jest.mock("../../../../src/lib/perushim", () => ({
	getPerushNotesBatch: jest.fn(),
}));
jest.mock("../../../../src/lib/reading-metrics/service", () => ({
	getPerushProgressUnitsBatch: jest.fn(),
}));

const mockNotes = jest.mocked(getPerushNotesBatch);
const mockUnits = jest.mocked(getPerushProgressUnitsBatch);

function get(perekId: string, query: string) {
	return GET(new Request(`http://localhost/?${query}`), {
		params: Promise.resolve({ perekId }),
	});
}

describe("perush reads", () => {
	beforeEach(() => jest.clearAllMocks());
	afterEach(() => jest.restoreAllMocks());

	describe("route", () => {
		it("returns the notes of the requested perushim", async () => {
			const batch = { 1: [{ pasuk: 3, noteIdx: 0, noteContent: "x" }] };
			mockNotes.mockResolvedValue(batch);

			const response = await get("14", "read=notes&perushIds=1,2");

			expect(await response.json()).toEqual(batch);
			expect(mockNotes).toHaveBeenCalledWith(14, [1, 2]);
		});

		it("returns the stored note units keyed by perush id", async () => {
			const units = [{ key: "3:1", wordCount: 7, cumulativeWords: 7 }];
			mockUnits.mockResolvedValue(new Map([[10, units]]));

			const response = await get("5", "read=units&perushIds=10");

			expect(await response.json()).toEqual({ "10": units });
			expect(mockUnits).toHaveBeenCalledWith(5, [10]);
		});

		it.each(["0", "930", "x"])("rejects perek %s", async (perekId) => {
			const response = await get(perekId, "read=notes&perushIds=1");

			expect(response.status).toBe(404);
		});

		it("deduplicates perushIds before querying", async () => {
			mockNotes.mockResolvedValue({});

			const response = await get("14", "read=notes&perushIds=1,2,1");

			expect(response.status).toBe(200);
			expect(mockNotes).toHaveBeenCalledWith(14, [1, 2]);
		});

		it("rejects queries with more than 100 unique perushIds", async () => {
			const ids = Array.from({ length: 101 }, (_, i) => i + 1).join(",");
			const response = await get("1", `read=notes&perushIds=${ids}`);

			expect(response.status).toBe(400);
			expect(mockNotes).not.toHaveBeenCalled();
		});

		it.each([
			"",
			"read=notes",
			"read=notes&perushIds=1,x",
			"read=other&perushIds=1",
		])("rejects query %s", async (query) => {
			const response = await get("1", query);

			expect(response.status).toBe(400);
			expect(mockNotes).not.toHaveBeenCalled();
		});
	});

	describe("client", () => {
		it("requests the selection and returns the parsed batch", async () => {
			const fetchSpy = jest
				.spyOn(global, "fetch")
				.mockResolvedValue(Response.json({ 1: [] }));

			expect(await getPerushNotesForPerekBatch(14, [1])).toEqual({ 1: [] });
			expect(fetchSpy).toHaveBeenCalledWith(
				"/api/tanah/perush-reads/14?read=notes&perushIds=1",
			);
		});

		it("rejects on a failed response so the panel offers a retry", async () => {
			jest
				.spyOn(global, "fetch")
				.mockResolvedValue(new Response(null, { status: 500 }));

			await expect(getPerushNotesForPerekBatch(14, [1])).rejects.toThrow("500");
		});

		it("rejects invalid perekId before fetching", async () => {
			const fetchSpy = jest.spyOn(global, "fetch");

			await expect(getPerushNotesForPerekBatch(0, [1])).rejects.toThrow(
				RangeError,
			);
			expect(fetchSpy).not.toHaveBeenCalled();
		});
	});
});
