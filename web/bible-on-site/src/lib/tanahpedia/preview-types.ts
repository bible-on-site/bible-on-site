import type { PlaceMapMarker } from "./types";

/** Supplemental structured payload for the shared Tanahpedia hover preview. */
export interface TanahpediaPreviewFact {
	label: string;
	value: string;
	entryUniqueName?: string | null;
}

export interface TanahpediaPreviewImage {
	url: string;
	altText: string;
	caption: string | null;
	credit: string | null;
	width: number | null;
	height: number | null;
	creator: string | null;
	sourceName: string | null;
	sourceUrl: string | null;
	licenseName: string | null;
	licenseUrl: string | null;
	isPublicDomain: boolean;
	modifications: string | null;
}

export interface TanahpediaPreviewModel {
	label: string;
	format: string;
	thumbnailUrl: string;
}

export interface TanahpediaPreviewData {
	title: string;
	snippet: string;
	/** Present when optional enrichment failed; render but do not cache. */
	enrichmentIncomplete?: true;
	markers?: PlaceMapMarker[];
	facts?: TanahpediaPreviewFact[];
	image?: TanahpediaPreviewImage | null;
	model?: TanahpediaPreviewModel | null;
}
