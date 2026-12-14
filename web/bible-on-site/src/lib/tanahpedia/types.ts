// The taxonomy itself is the shared contract in `web/shared/tanahpedia/` (#3710).
import type {
	AnimalKind,
	AnimalPurity,
	EntityType,
} from "../../../../shared/tanahpedia/index";
import type { GeoJsonPolygon } from "../../../../shared/tanahpedia/geojson";
import type { ReadingMetric } from "../reading-metrics";

export type {
	AnimalKind,
	AnimalPurity,
	CategoryKey,
	EntityType,
	PersonRole,
} from "../../../../shared/tanahpedia/index";

export type AnimalClassification = AnimalKind | AnimalPurity;

export type Sex = "MALE" | "FEMALE" | "UNKNOWN";

export type LayoutType = "LIST" | "MAP" | "GALLERY" | "TIMELINE";

// ─── Entry System ──────────────────────────────────────────

export interface Entry {
	id: string;
	uniqueName: string;
	title: string;
	content: string | null;
	createdAt: string;
	updatedAt: string;
	/**
	 * Stored reading metric over the entry content (#2607). `null`/absent =
	 * not computed; zeros = verified empty body.
	 */
	metric?: ReadingMetric | null;
}

export interface EntrySynonym {
	id: string;
	name: string;
	entryId: string;
}

export interface EntrySynonymDisambiguation {
	id: string;
	synonymId: string;
	entryId: string;
	disambiguationLabel: string;
}

/** An entry a synonym resolves to; `label` distinguishes ambiguous matches. */
export interface SynonymTarget {
	entryId: string;
	uniqueName: string;
	title: string;
	label: string | null;
}

export interface EntryEntity {
	id: string;
	entryId: string;
	entityId: string;
}

// ─── Sources ───────────────────────────────────────────────

export interface SourceGroup {
	id: string;
	targetTable: string;
	targetId: string;
}

export interface TanahSource {
	id: string;
	sourceGroupId: string;
	perushId: number | null;
	perekId: number | null;
	pasukNumber: number | null;
}

export interface NonTanahSource {
	id: string;
	sourceGroupId: string;
	sourceText: string;
}

// ─── Entity Base ──────────────────────────────────────────

export interface TanahpediaEntity {
	id: string;
	entityType: EntityType;
	name: string;
	createdAt: string;
	updatedAt: string;
}

// ─── Entity-Level Tanah Source ────────────────────────────
// Direct Tanah text references (no perush). Sub-pasuk resolution via segments.

export interface EntityTanahSource {
	id: string;
	entityId: string;
	perekId: number;
	pasukNumber: number;
	segmentStart: number | null;
	segmentEnd: number | null;
}

// ─── Person ────────────────────────────────────────────────

export interface Person {
	id: string;
	entityId: string;
}

export interface PersonName {
	id: string;
	personId: string;
	name: string;
	nameTypeId: string;
	altGroupId: string | null;
}

export interface PersonNameGiverPerson {
	id: string;
	personNameId: string;
	giverPersonId: string;
	altGroupId: string | null;
}

export interface PersonNameGiverGod {
	id: string;
	personNameId: string;
	godId: string;
	altGroupId: string | null;
}

export interface PersonSex {
	id: string;
	personId: string;
	sex: Sex;
	altGroupId: string | null;
}

export interface PersonBirthDate {
	id: string;
	personId: string;
	birthDate: number;
	altGroupId: string | null;
}

export interface PersonDeathDate {
	id: string;
	personId: string;
	deathDate: number;
	altGroupId: string | null;
}

export interface PersonDeathCause {
	id: string;
	personId: string;
	deathCause: string;
	altGroupId: string | null;
}

export interface PersonBirthPlace {
	id: string;
	personId: string;
	placeId: string;
	altGroupId: string | null;
}

// ─── Place ─────────────────────────────────────────────────

export interface Place {
	id: string;
	entityId: string;
}

export interface PlaceIdentification {
	id: string;
	placeId: string;
	modernName: string | null;
	latitude: number | null;
	longitude: number | null;
	/** Optional GeoJSON Polygon geometry, longitude/latitude order. */
	polygon: GeoJsonPolygon | null;
	altGroupId: string | null;
}

// ─── Event ─────────────────────────────────────────────────

export interface TanahpediaEvent {
	id: string;
	entityId: string;
}

export interface EventPlace {
	id: string;
	eventId: string;
	placeId: string;
	altGroupId: string | null;
}

export interface EventDateRange {
	id: string;
	eventId: string;
	startDate: number | null;
	endDate: number | null;
	altGroupId: string | null;
}

// ─── War (extends Event) ──────────────────────────────────

export interface War {
	id: string;
	eventId: string;
	entityId: string;
}

export interface WarSide {
	id: string;
	warId: string;
	sideNumber: number;
}

export interface WarSideParticipantPerson {
	id: string;
	warSideId: string;
	personId: string;
	altGroupId: string | null;
}

export interface WarSideParticipantNation {
	id: string;
	warSideId: string;
	nationId: string;
	altGroupId: string | null;
}

// ─── Nation ────────────────────────────────────────────────

export interface Nation {
	id: string;
	entityId: string;
}

export interface NationSourceNation {
	id: string;
	nationId: string;
	sourceNationId: string;
	altGroupId: string | null;
}

export interface NationTerritory {
	id: string;
	nationId: string;
	placeId: string;
	startDate: number | null;
	endDate: number | null;
	altGroupId: string | null;
}

// ─── Animal ────────────────────────────────────────────────

export interface Animal {
	id: string;
	entityId: string;
}

// ─── Object ────────────────────────────────────────────────

export interface TanahpediaObject {
	id: string;
	entityId: string;
}

// ─── Temple Tool (extends Object) ─────────────────────────

export interface TempleTool {
	id: string;
	objectId: string;
	entityId: string;
}

// ─── 3D Model ──────────────────────────────────────────────

export type ThreeDModelEntityType =
	| "OBJECT"
	| "TEMPLE_TOOL"
	| "ANIMAL"
	| "PLANT";

export interface ThreeDModel {
	id: string;
	entityId: string;
	blobKey: string;
	format: string;
	label: string | null;
	altGroupId: string | null;
}

// ─── Category Homepage ────────────────────────────────────

export interface CategoryHomepage {
	id: string;
	entityType: EntityType;
	layoutType: LayoutType;
	config: Record<string, unknown> | null;
	content: string | null;
	updatedAt: string;
}

// ─── Plant ─────────────────────────────────────────────────

export interface Plant {
	id: string;
	entityId: string;
}

export interface PlantCreationDay {
	id: string;
	plantId: string;
	creationDay: number;
	altGroupId: string | null;
}

// ─── Astronomical Object ──────────────────────────────────

export interface AstronomicalObject {
	id: string;
	entityId: string;
}

export interface AstronomicalObjectCreationDay {
	id: string;
	astronomicalObjectId: string;
	creationDay: number;
	altGroupId: string | null;
}

// ─── Sefer (Tanahpedia) ──────────────────────────────────

export interface TanahpediaSefer {
	id: string;
	entityId: string;
}

export interface SeferTanahMatch {
	id: string;
	seferId: string;
	tanahSeferId: number;
	altGroupId: string | null;
}

// ─── Saying ────────────────────────────────────────────────

export interface Saying {
	id: string;
	entityId: string;
	content: string | null;
	sayingDate: number | null;
}

export interface SayingLocation {
	id: string;
	sayingId: string;
	placeId: string;
	altGroupId: string | null;
}

export interface SayingSpeakerPerson {
	id: string;
	sayingId: string;
	personId: string;
	altGroupId: string | null;
}

export interface SayingSpeakerNation {
	id: string;
	sayingId: string;
	nationId: string;
	altGroupId: string | null;
}

export interface SayingSpeakerGod {
	id: string;
	sayingId: string;
	godId: string;
	altGroupId: string | null;
}

export interface SayingAudiencePerson {
	id: string;
	sayingId: string;
	personId: string;
	altGroupId: string | null;
}

export interface SayingAudienceNation {
	id: string;
	sayingId: string;
	nationId: string;
	altGroupId: string | null;
}

// ─── Prophecy (extends Saying) ────────────────────────────

export interface Prophecy {
	id: string;
	sayingId: string;
	entityId: string;
}

export interface ProphecyIsGood {
	id: string;
	prophecyId: string;
	isGood: boolean;
	altGroupId: string | null;
}

export interface ProphecyProphet {
	id: string;
	prophecyId: string;
	personId: string;
	altGroupId: string | null;
}

export interface ProphecyRecipientPerson {
	id: string;
	prophecyId: string;
	personId: string;
	altGroupId: string | null;
}

export interface ProphecyRecipientNation {
	id: string;
	prophecyId: string;
	nationId: string;
	altGroupId: string | null;
}

// ─── Family Relationships ─────────────────────────────────

export interface LookupUnionType {
	id: string;
	name: string;
}

export interface LookupUnionEndReason {
	id: string;
	name: string;
}

export interface PersonUnion {
	id: string;
	person1Id: string;
	person2Id: string;
	unionTypeId: string;
	unionOrder: number | null;
	startDate: number | null;
	endDate: number | null;
	endReasonId: string | null;
	altGroupId: string | null;
}

export interface LookupParentChildType {
	id: string;
	name: string;
}

export interface LookupParentRole {
	id: string;
	name: string;
}

export interface PersonParentChild {
	id: string;
	parentId: string;
	childId: string;
	relationshipTypeId: string;
	parentRoleId: string;
	altGroupId: string | null;
}

// ─── Lookup: Name Types ───────────────────────────────────

export interface LookupNameType {
	id: string;
	name: string;
}

// ─── God (singleton) ──────────────────────────────────────

export interface God {
	id: string;
}

// ─── Composite / Display Types ────────────────────────────

export interface EntityWithEntries {
	entityType: EntityType;
	entityId: string;
	entityName: string;
	linkedEntries: EntryStub[];
}

export interface EntryStub {
	id: string;
	uniqueName: string;
	title: string;
}

export interface EntryWithEntities extends Entry {
	entities: (EntryEntity & { entityType: EntityType; entityName: string })[];
}

// ─── Person family (non-entry entity data on website) ─────

export interface PersonFamilyRelatedPerson {
	personId: string;
	entityId: string;
	displayName: string;
	entryUniqueName: string | null;
	entryTitle: string | null;
	/** MALE / FEMALE / UNKNOWN מ־tanahpedia_person_sex (שורה ללא alt_group) */
	sex: string | null;
	/** YYYYMMDD מ־tanahpedia_person_birth_date (ללא alt_group) — לחלוקת אחים מבוגרים/צעירים */
	birthDateYyyymmdd?: number | null;
	/** מקור לקישור תנ"ך — מ־parent_child של האח מול הורה משותף (אם קיים) */
	sourceCitation?: string | null;
}

export interface PersonFamilyParentEdge {
	related: PersonFamilyRelatedPerson;
	parentRole: string;
	relationshipType: string;
	altGroupId: string | null;
	sourceCitation: string | null;
}

export interface PersonFamilyChildEdge {
	related: PersonFamilyRelatedPerson;
	parentRole: string;
	relationshipType: string;
	altGroupId: string | null;
	sourceCitation: string | null;
	/** Positive, one-based birth order from the parent-child relationship. */
	birthOrder?: number | null;
	/** הורה נוסף בצמד (למשל האם כשהמוקד אב) — לקיבוץ ילדים לפי בת זוג */
	coParentEntityId: string | null;
	coParentDisplayName: string | null;
	/** סדר זיווג מול ההורה הנוסף (תואם כרטיסי בנות זוג) */
	coParentUnionOrder: number | null;
}

export interface PersonFamilySpouseEdge {
	related: PersonFamilyRelatedPerson;
	unionType: string;
	unionOrder: number | null;
	altGroupId: string | null;
	/** מקור לסיווג הזוגיות עצמה (למשל פרשנות המסווגת אותה כנישואין) */
	sourceCitation: string | null;
	/** מקור אישי לבת/בן הזוג עצמם (כשנבדל ממקור סיווג הזוגיות) */
	personSourceCitation: string | null;
	/** Lookup code e.g. DEATH, DIVORCE when union ended */
	unionEndReason: string | null;
	/** YYYYMMDD when modeled (MySQL may return string) */
	unionStartDate: number | string | null;
	unionEndDate: number | string | null;
}

export interface PersonFamilySummary {
	focalPersonId: string;
	focalEntityId: string;
	focalDisplayName: string;
	/** From tanahpedia_person_sex when present (MALE / FEMALE). */
	focalSex: string | null;
	/** תאריך לידה של המוקד (YYYYMMDD) לחלוקת אחים; null אם אין במסד */
	focalBirthYyyymmdd: number | null;
	parents: PersonFamilyParentEdge[];
	children: PersonFamilyChildEdge[];
	spouses: PersonFamilySpouseEdge[];
	siblings: PersonFamilyRelatedPerson[];
}

/** One resolved person place fact: linked entry or the stored free text. */
export interface PersonPlaceFact {
	/** יישות המקום או הטקסט החופשי כפי ששמר העורך */
	label: string;
	/** הערך הראשון של יישות המקום (כשהעובדה מקושרת); null לטקסט חופשי */
	entryUniqueName: string | null;
}

/**
 * מקום לידה / מקומות פעילות / מקום פטירה של איש — שורות קנוניות בלבד
 * (alt_group_id IS NULL), כל אחת מקום מקושר או טקסט חופשי.
 */
export interface PersonPlaceFacts {
	birth: PersonPlaceFact | null;
	activity: PersonPlaceFact[];
	death: PersonPlaceFact | null;
}

/** Marker for Tanahpedia places map (OpenStreetMap; no API key). */
export interface PlaceMapMarker {
	placeId: string;
	placeName: string;
	modernName: string | null;
	/** Optional polygon geometry; lon/lat coordinate order. */
	polygon: GeoJsonPolygon | null;
	/** Pin coordinates; null for polygon-only identifications. */
	lat: number | null;
	lng: number | null;
	entryUniqueName: string | null;
}

// ─── Images (#3769) ────────────────────────────────────────

/**
 * Public render view of a `tanahpedia_image` asset — everything an entry
 * gallery, JSON-LD `ImageObject` or image viewer needs. The private
 * `permission_evidence`/`is_public` editorial fields never leave the editor
 * surfaces.
 */
export interface PediaImage {
	imageId: string;
	/** Served asset URL (CDN/S3 public object or external host). */
	url: string;
	width: number | null;
	height: number | null;
	altText: string;
	caption: string | null;
	/** Artist / photographer when known. */
	creator: string | null;
	/** Concise display credit line. */
	creditLine: string | null;
	/** Holding collection/site, e.g. Wikimedia Commons. */
	sourceName: string | null;
	/** Source item page URL. */
	sourceUrl: string | null;
	/** License / rights statement; null when public domain. */
	licenseName: string | null;
	licenseUrl: string | null;
	isPublicDomain: boolean;
	/** Changes from the source item, e.g. crops. */
	modifications: string | null;
}

/** A public image link — `ENTRY` scopes `tanahpedia_entry_image`, `ENTITY`
 * scopes `tanahpedia_entity_image`. Only `is_public` assets are returned. */
export interface PediaImageLink {
	id: string;
	ownerKind: "ENTRY" | "ENTITY";
	ownerId: string;
	sortOrder: number;
	isPrimary: boolean;
	image: PediaImage;
}
