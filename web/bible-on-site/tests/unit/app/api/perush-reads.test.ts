/**
 * @jest-environment node
 */
import {
	getNoteProgressUnitsForPerekBatch,
	getPerushNotesForPerekBatch,
} from "../../../../src/app/929/[number]/components/perush-reads";
import { POST } from "../../../../src/app/api/tanah/perush-reads/route";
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

function post(body: unknown) {
	return POST(
		new Request("http://localhost/api/tanah/perush-reads", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: typeof body === "string" ? body : JSON.stringify(body),
		}),
	);
}

describe("perush reads", () => {
	beforeEach(() => jest.clearAllMocks());
	afterEach(() => jest.restoreAllMocks());

	describe("route", () => {
		it("returns the notes of the requested perushim", async () => {
			const batch = { 1: [{ pasuk: 3, noteIdx: 0, noteContent: "x" }] };
			mockNotes.mockResolvedValue(batch);

			const response = await post({
				read: "notes",
				perekId: 14,
				perushIds: [1, 2],
			});

			expect(await response.json()).toEqual(batch);
			expect(mockNotes).toHaveBeenCalledWith(14, [1, 2]);
		});

		it("returns the stored note units keyed by perush id", async () => {
			const units = [{ key: "3:1", wordCount: 7, cumulativeWords: 7 }];
			mockUnits.mockResolvedValue(new Map([[10, units]]));

			const response = await post({
				read: "units",
				perekId: 5,
				perushIds: [10],
			});

			expect(await response.json()).toEqual({ "10": units });
			expect(mockUnits).toHaveBeenCalledWith(5, [10]);
		});

		it("deduplicates perushIds before querying", async () => {
			mockNotes.mockResolvedValue({});

			const response = await post({
				read: "notes",
				perekId: 14,
				perushIds: [1, 2, 1],
			});

			expect(response.status).toBe(200);
			expect(mockNotes).toHaveBeenCalledWith(14, [1, 2]);
		});

		it.each([0, 930, "x"])("rejects perek %s", async (perekId) => {
			const response = await post({ read: "notes", perekId, perushIds: [1] });

			expect(response.status).toBe(404);
		});

		it("rejects malformed JSON bodies", async () => {
			const response = await post("{bad json");

			expect(response.status).toBe(400);
			expect(mockNotes).not.toHaveBeenCalled();
		});

		it("rejects queries with more than 100 unique perushIds", async () => {
			const perushIds = Array.from({ length: 101 }, (_, i) => i + 1);
			const response = await post({ read: "notes", perekId: 1, perushIds });

			expect(response.status).toBe(400);
			expect(mockNotes).not.toHaveBeenCalled();
		});

		it.each([
			{ read: "notes", perekId: 1 },
			{ read: "notes", perekId: 1, perushIds: [] },
			{ read: "notes", perekId: 1, perushIds: [1, "x"] },
			{ read: "other", perekId: 1, perushIds: [1] },
		])("rejects invalid body %j", async (body) => {
			const response = await post(body);

			expect(response.status).toBe(400);
			expect(mockNotes).not.toHaveBeenCalled();
		});
	});

	describe("client", () => {
		it("posts the selection and returns the parsed batch", async () => {
			const fetchSpy = jest
				.spyOn(global, "fetch")
				.mockResolvedValue(Response.json({ 1: [] }));

			expect(await getPerushNotesForPerekBatch(14, [1])).toEqual({ 1: [] });
			expect(fetchSpy).toHaveBeenCalledWith("/api/tanah/perush-reads", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ read: "notes", perekId: 14, perushIds: [1] }),
			});
		});

		it("posts unit reads to the same endpoint", async () => {
			const fetchSpy = jest
				.spyOn(global, "fetch")
				.mockResolvedValue(Response.json({ 1: [] }));

			expect(await getNoteProgressUnitsForPerekBatch(5, [10])).toEqual({
				1: [],
			});
			expect(fetchSpy).toHaveBeenCalledWith("/api/tanah/perush-reads", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ read: "units", perekId: 5, perushIds: [10] }),
			});
		});

		it("rejects on a failed response so the panel offers a retry", async () => {
			jest
				.spyOn(global, "fetch")
				.mockResolvedValue(new Response(null, { status: 500 }));

			await expect(getPerushNotesForPerekBatch(14, [1])).rejects.toThrow("500");
		});
	});
});
