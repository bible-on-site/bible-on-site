import { toLetters } from "gematry";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReaderSettings from "@/app/929/[number]/components/ReaderSettings";
import { hebrewSerif, taameyD } from "@/app/929/[number]/hebrew-font";
import { JsonLd } from "@/app/components/JsonLd";
import { resolveParashaSegment } from "@/data/parasha/parasha-slugs";
import {
	getAdjacentParashaUnits,
	getAllParashaUnits,
	getParashaUnitById,
	PARASHA_DIVISION,
	parashaRefSpan,
} from "@/data/parasha/parasha-units";
import {
	getScrollColumnsForUnit,
	SCROLL_COLUMN_COUNT,
} from "@/data/parasha/torah-scroll";
import type { ReadingUnit } from "@/lib/reading/contract";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { buildTiqqunGraph } from "@/lib/seo/tiqqun-jsonld";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "@/lib/tiqqun";
import { ScrollColumn } from "./components/ScrollColumn";
import { TiqqunReader } from "./components/TiqqunReader";
import styles from "./tiqqun.module.css";

// Parashot are a closed list of 54 units — no fallback rendering.
export const dynamicParams = false;

export function generateStaticParams() {
	return getAllParashaUnits().map((unit) => ({ unit: unit.slug }));
}

/** Canonical slugs only; the proxy redirects aliases and numeric ids. */
function resolveUnit(param: string) {
	let segment = param;
	try {
		segment = decodeURIComponent(param);
	} catch {
		notFound();
	}
	const resolved = resolveParashaSegment(segment);
	if (resolved?.kind !== "canonical") notFound();
	return getParashaUnitById(resolved.unitId);
}

const unitDescription = (unit: ReadingUnit) =>
	`תיקון קוראים לפרשת ${unit.heading} (${parashaRefSpan(unit)}) אונליין וללא תשלום: כתב ספר התורה מול ניקוד וטעמי המקרא, עם חלוקה לעליות, להכנה לקריאה בתורה.`;

export async function generateMetadata({
	params,
}: {
	params: Promise<{ unit: string }>;
}): Promise<Metadata> {
	const unit = resolveUnit((await params).unit);
	return pageMetadata({
		title: `${TIQQUN_LABEL} - פרשת ${unit.heading} | ${SITE_NAME}`,
		description: unitDescription(unit),
		canonical: tiqqunHref(unit.slug),
	});
}

export default async function TiqqunUnitPage({
	params,
}: {
	params: Promise<{ unit: string }>;
}) {
	const unit = resolveUnit((await params).unit);
	const { prev, next } = getAdjacentParashaUnits(unit.unitId);
	const columns = getScrollColumnsForUnit(unit);
	const fonts = [hebrewSerif, taameyD].map((font) => font.variable).join(" ");

	return (
		<main className={`${styles.page} ${fonts}`}>
			<JsonLd data={buildTiqqunGraph(unitDescription(unit), unit)} />
			<ReaderSettings />
			<nav className={styles.breadcrumb} aria-label="מיקום באתר">
				<Link href={TIQQUN_ROOT}>{TIQQUN_LABEL}</Link>
				<span aria-hidden="true">›</span>
				<Link href={`${PARASHA_DIVISION.rootPath}/${unit.slug}`}>
					לימוד פרשת {unit.heading}
				</Link>
			</nav>
			<h1 className={styles.heading}>
				{TIQQUN_LABEL} לפרשת {unit.heading}
				<span className={styles.refSpan}>
					{parashaRefSpan(unit)}, עמודים {toLetters(columns[0].number)}-
					{toLetters(columns[columns.length - 1].number)}
				</span>
			</h1>
			<TiqqunReader
				rolledBefore={(columns[0].number - 1) / SCROLL_COLUMN_COUNT}
				rolledAfter={
					1 - columns[columns.length - 1].number / SCROLL_COLUMN_COUNT
				}
			>
				{columns.map((column) => (
					<ScrollColumn key={column.number} column={column} />
				))}
			</TiqqunReader>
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
		</main>
	);
}
