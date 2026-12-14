/**
 * @jest-environment node
 */
jest.mock("@/lib/tanahpedia/service", () => ({
	ENTITY_TYPE_LABELS: { PERSON: "אישיות", PLACE: "מקום", OBJECT: "כלי" },
	getEntryByUniqueName: jest.fn(),
	getPlaceMapMarkersForEntry: jest.fn(),
	getPersonPlaceFacts: jest.fn(),
	getPersonRoles: jest.fn(),
	getEntryImages: jest.fn(),
	getEntityImagesForEntry: jest.fn(),
	get3DModels: jest.fn(),
}));

import { GET } from "@/app/api/tanahpedia/preview/[uniqueName]/route";
import {
	get3DModels,
	getEntityImagesForEntry,
	getEntryByUniqueName,
	getEntryImages,
	getPersonPlaceFacts,
	getPersonRoles,
	getPlaceMapMarkersForEntry,
} from "@/lib/tanahpedia/service";

const mocks = {
	entry: jest.mocked(getEntryByUniqueName),
	markers: jest.mocked(getPlaceMapMarkersForEntry),
	places: jest.mocked(getPersonPlaceFacts),
	roles: jest.mocked(getPersonRoles),
	entryImages: jest.mocked(getEntryImages),
	entityImages: jest.mocked(getEntityImagesForEntry),
	models: jest.mocked(get3DModels),
};

const entry = (overrides = {}) => ({
	id: "entry-1",
	uniqueName: "שמשון",
	title: "שמשון",
	content: "<p>נזיר</p>",
	createdAt: "",
	updatedAt: "",
	entities: [],
	...overrides,
});

const request = (uniqueName = "שמשון") =>
	GET(new Request("http://localhost"), {
		params: Promise.resolve({ uniqueName }),
	});

const imageLink = (
	ownerKind: "ENTRY" | "ENTITY",
	id = "image-link",
	overrides: {
		ownerId?: string;
		isPrimary?: boolean;
		imageId?: string;
		url?: string;
		creator?: string | null;
		creditLine?: string | null;
		sourceName?: string | null;
	} = {},
) => ({
	id,
	ownerKind,
	ownerId: overrides.ownerId ?? "owner",
	sortOrder: 0,
	isPrimary: overrides.isPrimary ?? true,
	image: {
		imageId: overrides.imageId ?? "image-1",
		url: overrides.url ?? "https://images.example/primary.jpg",
		width: 800,
		height: 450,
		altText: "תיאור נגיש",
		caption: "כיתוב",
		creator: overrides.creator !== undefined ? overrides.creator : null,
		creditLine:
			overrides.creditLine !== undefined ? overrides.creditLine : "קרדיט",
		sourceName:
			overrides.sourceName !== undefined ? overrides.sourceName : null,
		sourceUrl: null,
		licenseName: null,
		licenseUrl: null,
		modifications: null,
		isPublicDomain: true,
	},
});

describe("GET /api/tanahpedia/preview/[uniqueName]", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mocks.markers.mockResolvedValue([]);
		mocks.places.mockResolvedValue(null);
		mocks.roles.mockResolvedValue([]);
		mocks.entryImages.mockResolvedValue([]);
		mocks.entityImages.mockResolvedValue([]);
		mocks.models.mockResolvedValue([]);
	});

	it("returns 404 when entry missing", async () => {
		mocks.entry.mockResolvedValue(null);
		const res = await request("nope");
		expect(res.status).toBe(404);
		expect(await res.json()).toBeNull();
		expect(mocks.entry).toHaveBeenCalledWith("nope");
	});

	it("returns title and snippet when entry exists", async () => {
		mocks.entry.mockResolvedValue(entry());
		const res = await request(encodeURIComponent("שמשון"));
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json).toEqual({
			title: "שמשון",
			snippet: expect.stringContaining("נזיר"),
		});
	});

	it("truncates long content in snippet", async () => {
		const longText = "א".repeat(500);
		mocks.entry.mockResolvedValue(
			entry({
				uniqueName: "x",
				title: "t",
				content: ["<p>", longText, "</p>"].join(""),
			}),
		);
		const res = await request("x");
		const json = await res.json();
		expect(json.snippet.length).toBeLessThan(longText.length + 50);
		expect(json.snippet).toContain("…");
	});

	it.each([null, ""])(
		"returns an empty text-only payload for content %s",
		async (content) => {
			mocks.entry.mockResolvedValue(
				entry({ uniqueName: "empty", title: "Empty", content }),
			);
			const response = await request("empty");
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ title: "Empty", snippet: "" });
		},
	);

	it("includes place markers without disturbing the excerpt", async () => {
		mocks.entry.mockResolvedValue(entry());
		mocks.markers.mockResolvedValue([
			{
				placeId: "identification-1",
				placeName: "צרעה",
				modernName: "Zorah",
				lat: 31.7,
				lng: 35.0,
				polygon: null,
				entryUniqueName: "צרעה",
			},
		]);
		const json = await (await request()).json();
		expect(json.snippet).toContain("נזיר");
		expect(json.markers).toHaveLength(1);
		expect(json.markers[0]).toMatchObject({ lat: 31.7, modernName: "Zorah" });
	});

	it("includes compact person roles and place facts", async () => {
		mocks.entry.mockResolvedValue(
			entry({
				entities: [
					{
						id: "ee1",
						entryId: "entry-1",
						entityId: "person-entity",
						entityType: "PERSON",
						entityName: "שמשון",
					},
				],
			}),
		);
		mocks.roles.mockResolvedValue(["PROPHET", "KING"]);
		mocks.places.mockResolvedValue({
			birth: { label: "צרעה", entryUniqueName: "צרעה" },
			activity: [
				{ label: "תמנה", entryUniqueName: "תמנה" },
				{ label: "עזה", entryUniqueName: null },
			],
			death: { label: "עזה", entryUniqueName: null },
		});
		const json = await (await request()).json();
		expect(json.facts).toEqual([
			{ label: "תפקיד", value: "נביא, מלך" },
			{ label: "מקום לידה", value: "צרעה", entryUniqueName: "צרעה" },
			{ label: "מקום פעילות", value: "תמנה", entryUniqueName: "תמנה" },
			{ label: "מקום פעילות", value: "עזה", entryUniqueName: null },
			{ label: "מקום פטירה", value: "עזה", entryUniqueName: null },
		]);
	});

	it("uses the first merged published image with its alt text and concise credit", async () => {
		mocks.entry.mockResolvedValue(entry());
		mocks.entryImages.mockResolvedValue([imageLink("ENTRY")]);
		const json = await (await request()).json();
		expect(json.image).toEqual({
			url: "https://images.example/primary.jpg",
			altText: "תיאור נגיש",
			caption: "כיתוב",
			credit: "קרדיט",
			width: 800,
			height: 450,
			creator: null,
			sourceName: null,
			sourceUrl: null,
			licenseName: null,
			licenseUrl: null,
			isPublicDomain: true,
			modifications: null,
		});
	});

	it("falls back through creator and source metadata for the concise image credit", async () => {
		mocks.entry.mockResolvedValue(entry());
		const cases = [
			[{ creditLine: null, creator: "הצלם", sourceName: "האוסף" }, "הצלם"],
			[{ creditLine: null, creator: null, sourceName: "האוסף" }, "האוסף"],
			[{ creditLine: null, creator: null, sourceName: null }, null],
		] as const;

		for (const [index, [imageOverrides, expectedCredit]] of cases.entries()) {
			mocks.entryImages.mockResolvedValue([
				imageLink("ENTRY", `image-${index}`, imageOverrides),
			]);
			const json = await (await request()).json();
			expect(json.image.credit).toBe(expectedCredit);
		}
	});

	it("uses the entry scope's explicit primary rather than its gallery order", async () => {
		mocks.entry.mockResolvedValue(entry());
		mocks.entryImages.mockResolvedValue([
			imageLink("ENTRY", "secondary", {
				isPrimary: false,
				imageId: "secondary",
				url: "https://images.example/secondary.jpg",
			}),
			imageLink("ENTRY", "primary"),
		]);
		const json = await (await request()).json();
		expect(json.image.url).toBe("https://images.example/primary.jpg");
	});

	it("uses a single subject's primary entity image and hides ambiguous inherited images", async () => {
		const entity = {
			id: "ee1",
			entryId: "entry-1",
			entityId: "object-entity",
			entityType: "OBJECT",
			entityName: "כלי",
		};
		mocks.entry.mockResolvedValue(entry({ entities: [entity] }));
		mocks.entityImages.mockResolvedValue([
			imageLink("ENTITY", "entity-primary", {
				ownerId: "object-entity",
				imageId: "entity-image",
				url: "https://images.example/entity.jpg",
			}),
			imageLink("ENTITY", "other-entity", {
				ownerId: "other-entity",
				imageId: "other-image",
				url: "https://images.example/other.jpg",
			}),
		]);
		const singleSubject = await (await request()).json();
		expect(singleSubject.image.url).toBe("https://images.example/entity.jpg");

		mocks.entry.mockResolvedValue(
			entry({
				entities: [entity, { ...entity, id: "ee2", entityId: "second-entity" }],
			}),
		);
		const ambiguous = await (await request()).json();
		expect(ambiguous.image).toBeUndefined();
	});

	it("includes a generated thumbnail URL for a canonical published model", async () => {
		mocks.entry.mockResolvedValue(
			entry({
				entities: [
					{
						id: "ee1",
						entryId: "entry-1",
						entityId: "object-entity",
						entityType: "OBJECT",
						entityName: "כלי",
					},
				],
			}),
		);
		mocks.models.mockResolvedValue([
			{
				id: "model-1",
				entityId: "object-entity",
				blobKey: "heavy/model.glb",
				format: "glb",
				label: "משוכה",
				altGroupId: null,
			},
		]);
		const json = await (await request()).json();
		expect(json.model).toEqual({
			label: "משוכה",
			format: "glb",
			thumbnailUrl: "/api/tanahpedia/model-thumbnail/model-1",
		});
		expect(mocks.models).toHaveBeenCalledWith("object-entity");
	});

	it("uses the entry title when a model label is missing or blank", async () => {
		mocks.entry.mockResolvedValue(
			entry({
				entities: [
					{
						id: "ee1",
						entryId: "entry-1",
						entityId: "object-entity",
						entityType: "OBJECT",
						entityName: "כלי",
					},
				],
			}),
		);

		for (const label of [null, "   "] as const) {
			mocks.models.mockResolvedValue([
				{
					id: "model-blank",
					entityId: "object-entity",
					blobKey: "heavy/model.glb",
					format: "glb",
					label,
					altGroupId: null,
				},
			]);
			const json = await (await request()).json();
			expect(json.model.label).toBe("שמשון");
		}
	});

	it("keeps the text preview usable when optional enrichment fails", async () => {
		mocks.entry.mockResolvedValue(entry());
		mocks.markers.mockRejectedValue(new Error("missing table"));
		mocks.entryImages.mockRejectedValue(new Error("media down"));
		const response = await request();
		expect(response.status).toBe(200);
		const json = await response.json();
		expect(json.title).toBe("שמשון");
		expect(json.snippet).toContain("נזיר");
		expect(json.markers).toBeUndefined();
		expect(json.image).toBeUndefined();
		expect(json.enrichmentIncomplete).toBe(true);
	});
});
