/** @jest-environment node */
jest.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
jest.mock("@/lib/api-client", () => ({ query: jest.fn() }));
import { query } from "@/lib/api-client";
import {
	getPerekImagesByChapter,
	getReadingImagesByChapter,
} from "@/lib/seo/perek-images-data";

const mockedQuery = jest.mocked(query);
const imageRows = [1, 2].map((id) => ({
	id,
	perek_id: 1,
	alt_text: "איור",
	caption: "כיתוב",
	caption_markdown: null,
	description: null,
	credit: null,
	role: "display",
	format: "webp",
	width: 1600,
	height: 900,
	s3_key: `perakim/1/${id}.webp`,
}));
beforeEach(() => {
	mockedQuery.mockImplementation(async (sql) => {
		if (sql.includes("FROM tanah_perek_image i")) return imageRows as never;
		if (sql.includes("FROM tanah_perek_image_range"))
			return [
				{ image_id: 2, perek_id: 2, pasuk_from: 3, pasuk_to: 5 },
			] as never;
		return [{ division: "perek", unit_id: 1, image_id: 2 }] as never;
	});
});
it("loads representatives in one bulk query and indexes covered verses without per-unit queries", async () => {
	const images = await getReadingImagesByChapter();
	expect(images[2][0].id).toBe(2);
	expect(images[2][0].primaryFor).toEqual([{ division: "perek", unitId: 1 }]);
	expect(mockedQuery).toHaveBeenCalledTimes(3);
});
it("retains legacy fallback behavior until the additive primary table is present", async () => {
	mockedQuery.mockImplementation(async (sql) => {
		if (sql.includes("FROM tanah_reading_primary_image"))
			throw Object.assign(new Error("not provisioned"), {
				code: "ER_NO_SUCH_TABLE",
			});
		if (sql.includes("FROM tanah_perek_image i")) return imageRows as never;
		return [] as never;
	});
	expect((await getPerekImagesByChapter())[1][0].primaryFor).toBeUndefined();
});
it("propagates database failures other than a missing optional primary table", async () => {
	const failure = new Error("database unavailable");
	mockedQuery.mockRejectedValue(failure);
	await expect(getPerekImagesByChapter()).rejects.toBe(failure);
});

it.each([
	null,
	"unavailable",
	Object.assign(new Error("denied"), { code: "ER_ACCESS_DENIED_ERROR" }),
])("does not hide other database failure shapes", async (failure) => {
	mockedQuery.mockRejectedValue(failure);
	await expect(getPerekImagesByChapter()).rejects.toBe(failure);
});
