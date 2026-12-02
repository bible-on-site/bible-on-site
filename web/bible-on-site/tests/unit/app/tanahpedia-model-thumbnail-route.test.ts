/**
 * @jest-environment node
 */
jest.mock("@/lib/tanahpedia/service", () => ({
	get3DModelById: jest.fn(),
}));

import { GET } from "@/app/api/tanahpedia/model-thumbnail/[id]/route";
import { get3DModelById } from "@/lib/tanahpedia/service";

const modelById = jest.mocked(get3DModelById);

const request = (id = "model-1") =>
	GET(new Request("http://localhost"), {
		params: Promise.resolve({ id }),
	});

describe("GET /api/tanahpedia/model-thumbnail/[id]", () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("returns 404 when the model is missing", async () => {
		modelById.mockResolvedValue(null);

		const response = await request("missing");

		expect(response.status).toBe(404);
		expect(await response.json()).toBeNull();
	});

	it("returns a lightweight escaped SVG thumbnail without reading the model payload", async () => {
		modelById.mockResolvedValue({
			id: "model-1",
			entityId: "entity-1",
			blobKey: "private/heavy-model.glb",
			format: "glb",
			label: 'מנורת <המשכן> & "צורתה"',
			altGroupId: null,
		});

		const response = await request();
		const svg = await response.text();

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("image/svg+xml");
		expect(response.headers.get("cache-control")).toContain("max-age=3600");
		expect(svg).toContain("מנורת &lt;המשכן&gt; &amp; &quot;צורתה&quot;");
		expect(svg).toContain("GLB");
		expect(svg).not.toContain("private/heavy-model.glb");
	});

	it("uses the fallback label when the model label is missing or blank", async () => {
		for (const label of [null, "   "] as const) {
			modelById.mockResolvedValue({
				id: "model-1",
				entityId: "entity-1",
				blobKey: "private/heavy-model.glb",
				format: "glb",
				label,
				altGroupId: null,
			});

			const response = await request();
			const svg = await response.text();

			expect(response.status).toBe(200);
			expect(svg).toContain("מודל תלת-ממד");
		}
	});
});
