import { NextResponse } from "next/server";
import {
	toPreviewHtml,
	truncatePreviewSnippet,
} from "@/lib/tanahpedia/preview-format";
import type {
	TanahpediaPreviewData,
	TanahpediaPreviewFact,
} from "@/lib/tanahpedia/preview-types";
import { selectedPediaImageLink } from "@/lib/tanahpedia/image-selection";
import {
	ENTITY_TYPE_LABELS,
	get3DModels,
	getEntityImagesForEntry,
	getEntryByUniqueName,
	getEntryImages,
	getPersonPlaceFacts,
	getPersonRoles,
	getPlaceMapMarkersForEntry,
} from "@/lib/tanahpedia/service";
import type { PediaImageLink, PersonRole } from "@/lib/tanahpedia/types";
import { normalizedUniqueNameFromParam } from "@/lib/tanahpedia/unique-name-param";

const MAX_SNIPPET_LENGTH = 350;

const ROLE_FACT_LABELS: Record<PersonRole, string> = {
	PROPHET: "נביא",
	KING: "מלך",
	TANAH_COMMENTATOR: 'מפרש התנ"ך',
};

/** Enrichment is optional: a missing additive table or media lookup failure
 * must never take down the title/opening excerpt that already worked. */
async function optional<T>(
	label: string,
	load: Promise<T>,
	fallback: T,
	failures: string[],
) {
	try {
		return await load;
	} catch (error) {
		console.warn(`Tanahpedia preview ${label} unavailable`, error);
		failures.push(label);
		return fallback;
	}
}

function primaryPublishedImage(
	entities: readonly { entityId: string }[],
	entryImages: PediaImageLink[],
	entityImages: PediaImageLink[],
) {
	// Match the public entry page representative image exactly: an entry-scope
	// selection wins; an inherited entity image represents only an unambiguous
	// single-subject entry.
	const link =
		selectedPediaImageLink(entryImages) ??
		(entities.length === 1
			? selectedPediaImageLink(entityImages, entities[0].entityId)
			: null);
	if (!link) return null;
	const { image } = link;
	return {
		url: image.url,
		altText: image.altText,
		caption: image.caption,
		credit: image.creditLine || image.creator || image.sourceName,
		width: image.width,
		height: image.height,
		creator: image.creator,
		sourceName: image.sourceName,
		sourceUrl: image.sourceUrl,
		licenseName: image.licenseName,
		licenseUrl: image.licenseUrl,
		isPublicDomain: image.isPublicDomain,
		modifications: image.modifications,
	};
}

export async function GET(
	_request: Request,
	{ params }: { params: Promise<{ uniqueName: string }> },
) {
	const { uniqueName } = await params;
	const entry = await getEntryByUniqueName(
		normalizedUniqueNameFromParam(uniqueName),
	);
	if (!entry) {
		return NextResponse.json(null, { status: 404 });
	}
	const personEntity = entry.entities.find((e) => e.entityType === "PERSON");
	const enrichmentFailures: string[] = [];
	const [
		markers,
		personPlaces,
		personRoles,
		entryImages,
		entityImages,
		modelsByEntity,
	] = await Promise.all([
		optional(
			"map markers",
			getPlaceMapMarkersForEntry(entry.id),
			[],
			enrichmentFailures,
		),
		personEntity
			? optional(
					"person facts",
					getPersonPlaceFacts(personEntity.entityId),
					null,
					enrichmentFailures,
				)
			: Promise.resolve(null),
		personEntity
			? optional(
					"person roles",
					getPersonRoles(personEntity.entityId),
					[],
					enrichmentFailures,
				)
			: Promise.resolve([]),
		optional(
			"entry images",
			getEntryImages(entry.id),
			[],
			enrichmentFailures,
		),
		optional(
			"entity images",
			getEntityImagesForEntry(entry.id),
			[],
			enrichmentFailures,
		),
		optional(
			"3D models",
			Promise.all(entry.entities.map((entity) => get3DModels(entity.entityId))),
			[],
			enrichmentFailures,
		),
	]);

	const facts: TanahpediaPreviewFact[] = [];
	if (personRoles.length > 0) {
		facts.push({
			label: "תפקיד",
			value: personRoles.map((role) => ROLE_FACT_LABELS[role]).join(", "),
		});
	}
	if (personPlaces?.birth) {
		facts.push({
			label: "מקום לידה",
			value: personPlaces.birth.label,
			entryUniqueName: personPlaces.birth.entryUniqueName,
		});
	}
	for (const activity of personPlaces?.activity.slice(0, 2) ?? []) {
		facts.push({
			label: "מקום פעילות",
			value: activity.label,
			entryUniqueName: activity.entryUniqueName,
		});
	}
	if (personPlaces?.death) {
		facts.push({
			label: "מקום פטירה",
			value: personPlaces.death.label,
			entryUniqueName: personPlaces.death.entryUniqueName,
		});
	}
	if (!personEntity && entry.entities.length > 0) {
		facts.push({
			label: "סוג",
			value: entry.entities
				.map(
					(entity) =>
						ENTITY_TYPE_LABELS[entity.entityType] ?? entity.entityType,
				)
				.join(", "),
		});
	}

	const models = modelsByEntity.flat();
	const model = models.find((item) => item.altGroupId === null) ?? models[0];
	const image = primaryPublishedImage(
		entry.entities,
		entryImages,
		entityImages,
	);
	const response: TanahpediaPreviewData = {
		title: entry.title,
		snippet: truncatePreviewSnippet(
			toPreviewHtml(entry.content || ""),
			MAX_SNIPPET_LENGTH,
		),
		...(markers.length > 0 ? { markers } : {}),
		...(facts.length > 0 ? { facts: facts.slice(0, 5) } : {}),
		...(image ? { image } : {}),
		...(model
			? {
					model: {
						label: model.label?.trim() || entry.title,
						format: model.format,
						thumbnailUrl: `/api/tanahpedia/model-thumbnail/${encodeURIComponent(model.id)}`,
					},
				}
			: {}),
		...(enrichmentFailures.length > 0 ? { enrichmentIncomplete: true } : {}),
	};
	return NextResponse.json(response);
}
