import { toLetters } from "gematry";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReaderSettings from "@/app/929/[number]/components/ReaderSettings";
import { hebrewSerif, taameyD } from "@/app/929/[number]/hebrew-font";
import { JsonLd } from "@/app/components/JsonLd";
import {
	HaftaraSection,
	HaftaraVariants,
} from "@/app/parasha/[unit]/components/HaftaraSection";
import { resolveParashaSegment } from "@/data/parasha/parasha-slugs";
import {
	getAdjacentParashaUnits,
	getAllParashaUnits,
	getParashaUnitById,
	PARASHA_DIVISION,
	parashaRefSpan,
} from "@/data/parasha/parasha-units";
import {
	getOccasionReadings,
	getParashaDivisions,
	type OccasionReading,
} from "@/data/parasha/tiqqun-readings";
import {
	getScrollColumns,
	getScrollColumnsForUnit,
} from "@/data/parasha/torah-scroll";
import type { ReadingUnit } from "@/lib/reading/contract";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { buildTiqqunGraph } from "@/lib/seo/tiqqun-jsonld";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "@/lib/tiqqun";
import cloth from "../cloth.module.css";
import { ScrollStage } from "./components/ScrollColumn";
import { TiqqunReader } from "./components/TiqqunReader";
import styles from "./tiqqun.module.css";

// Parashot and special days are a closed list — no fallback rendering.
export const dynamicParams = false;

export function generateStaticParams() {
	return [
		...getAllParashaUnits().map((unit) => ({ unit: unit.slug })),
		...[...getOccasionReadings().keys()].map((unit) => ({ unit })),
	];
}

/** Canonical slugs only; the proxy redirects aliases and numeric ids. */
function resolveReading(
	param: string,
): { unit: ReadingUnit } | { special: OccasionReading } {
	let segment = param;
	try {
		segment = decodeURIComponent(param);
	} catch {
		notFound();
	}
	const special = getOccasionReadings().get(segment);
	if (special) return { special };
	const resolved = resolveParashaSegment(segment);
	if (resolved?.kind !== "canonical") notFound();
	return { unit: getParashaUnitById(resolved.unitId) };
}

const parashaDescription = (unit: ReadingUnit) =>
	`תיקון קוראים לפרשת ${unit.heading} (${parashaRefSpan(unit)}) אונליין וללא תשלום: כתב ספר התורה מול ניקוד וטעמי המקרא, עם העליות וההפטרה, להכנה לקריאה בתורה.`;

function specialDescription({ occasion, scrolls }: OccasionReading) {
	const parts = [
		...(scrolls.length > 0 ? ["קריאת התורה לפי שורות ספר התורה"] : []),
		...(occasion.haftarot.length > 0 ? ["ההפטרה לפי מנהגי העדות"] : []),
	];
	return `${TIQQUN_LABEL}, ${occasion.name}, אונליין וללא תשלום: ${parts.join(", ")}.`;
}

export async function generateMetadata({
	params,
}: {
	params: Promise<{ unit: string }>;
}): Promise<Metadata> {
	const reading = resolveReading((await params).unit);
	if ("special" in reading) {
		const { occasion } = reading.special;
		return pageMetadata({
			title: `${TIQQUN_LABEL} - ${occasion.name} | ${SITE_NAME}`,
			description: specialDescription(reading.special),
			canonical: tiqqunHref(occasion.slug),
		});
	}
	const { unit } = reading;
	return pageMetadata({
		title: `${TIQQUN_LABEL} - פרשת ${unit.heading} | ${SITE_NAME}`,
		description: parashaDescription(unit),
		canonical: tiqqunHref(unit.slug),
	});
}

function ParashaReading({ unit }: { unit: ReadingUnit }) {
	const { prev, next } = getAdjacentParashaUnits(unit.unitId);
	const columns = getScrollColumnsForUnit(unit);
	return (
		<>
			<JsonLd
				data={buildTiqqunGraph(parashaDescription(unit), {
					slug: unit.slug,
					name: `פרשת ${unit.heading}`,
				})}
			/>
			<nav className={styles.breadcrumb} aria-label="מיקום באתר">
				<Link href={TIQQUN_ROOT}>{TIQQUN_LABEL}</Link>
				<span aria-hidden="true">›</span>
				<Link href={`${PARASHA_DIVISION.rootPath}/${unit.slug}`}>
					לימוד פרשת {unit.heading}
				</Link>
			</nav>
			<h1 className={styles.heading}>
				<span className={cloth.embroidered}>
					{TIQQUN_LABEL} לפרשת {unit.heading}
				</span>
				<span className={styles.refSpan}>
					{parashaRefSpan(unit)}, עמודים {toLetters(columns[0].number)}-
					{toLetters(columns[columns.length - 1].number)}
				</span>
			</h1>
			<TiqqunReader
				title={`פרשת ${unit.heading}`}
				divisions={getParashaDivisions(unit)}
				startLabel="לתחילת הפרשה"
			>
				<ScrollStage columns={columns} />
			</TiqqunReader>
			<div className={styles.haftarah}>
				<HaftaraSection unit={unit} entityRefsByPerek={{}} />
			</div>
			<nav className={styles.unitNav} aria-label="ניווט בין פרשיות">
				{prev && (
					<Link href={tiqqunHref(prev.slug)} rel="prev">
						לפרשת {prev.heading}
					</Link>
				)}
				{next && (
					<Link
						href={tiqqunHref(next.slug)}
						rel="next"
						className={styles.unitNavNext}
					>
						לפרשת {next.heading}
					</Link>
				)}
			</nav>
		</>
	);
}

function SpecialReading({ reading }: { reading: OccasionReading }) {
	const { occasion, scrolls, divisions } = reading;
	const { withWeeklyParasha, haftarot, notes } = occasion;
	return (
		<>
			<JsonLd data={buildTiqqunGraph(specialDescription(reading), occasion)} />
			<nav className={styles.breadcrumb} aria-label="מיקום באתר">
				<Link href={TIQQUN_ROOT}>{TIQQUN_LABEL}</Link>
			</nav>
			<h1 className={styles.heading}>
				<span className={cloth.embroidered}>
					{TIQQUN_LABEL} - {occasion.name}
				</span>
			</h1>
			<ul className={styles.notes}>
				{withWeeklyParasha && (
					<li>
						{scrolls.length > 0
							? "בספר הראשון קוראים את פרשת השבוע."
							: "קוראים בתורה את פרשת השבוע."}{" "}
						<Link href={TIQQUN_ROOT}>לרשימת הפרשות</Link>
					</li>
				)}
				{notes.map((note) => (
					<li key={note}>{note}</li>
				))}
			</ul>
			{scrolls.length > 0 && (
				<TiqqunReader
					title={occasion.name}
					divisions={divisions}
					startLabel="לתחילת הקריאה"
				>
					{scrolls.map((ranges, index) => (
						<ScrollStage
							// biome-ignore lint/suspicious/noArrayIndexKey: scrolls are positional
							key={index}
							columns={getScrollColumns(ranges)}
							index={index}
							titleOffset={
								withWeeklyParasha ? 1 : scrolls.length > 1 ? 0 : undefined
							}
						/>
					))}
				</TiqqunReader>
			)}
			{haftarot.length > 0 && (
				<div className={styles.haftarah}>
					<HaftaraVariants
						haftarot={haftarot}
						notes={[]}
						entityRefsByPerek={{}}
					/>
				</div>
			)}
		</>
	);
}

export default async function TiqqunUnitPage({
	params,
}: {
	params: Promise<{ unit: string }>;
}) {
	const reading = resolveReading((await params).unit);
	const fonts = [hebrewSerif, taameyD].map((font) => font.variable).join(" ");
	return (
		<main className={`${styles.page} ${cloth.cloth} ${fonts}`}>
			<ReaderSettings />
			{"special" in reading ? (
				<SpecialReading reading={reading.special} />
			) : (
				<ParashaReading unit={reading.unit} />
			)}
		</main>
	);
}
