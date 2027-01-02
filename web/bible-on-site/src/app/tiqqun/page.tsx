import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { JsonLd } from "@/app/components/JsonLd";
import {
	getParashaFirstUnitBySefer,
	getParashaUnitsForSefer,
	parashaRefSpan,
	rangesRefSpans,
} from "@/data/parasha/parasha-units";
import { getOccasionReadings } from "@/data/parasha/tiqqun-readings";
import { getWeeklyParasha } from "@/data/parasha/weekly-parasha";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { buildTiqqunGraph } from "@/lib/seo/tiqqun-jsonld";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "@/lib/tiqqun";
import { getCurrentDate } from "@/util/date";
import { constructTsetAwareHDate } from "@/util/hebdates-util";
import scroll from "./[unit]/tiqqun.module.css";
import { AboutTiqqun } from "./AboutTiqqun";
import cloth from "./cloth.module.css";
import styles from "./hub.module.css";

const DESCRIPTION =
	"תיקון קוראים אונליין וללא תשלום לכל פרשות התורה, לחגים, לצומות ולשבתות מיוחדות, עם ההפטרות: כתב ספר התורה מול ניקוד וטעמי המקרא, להכנה לקריאת פרשת השבוע ולבר מצווה.";

export async function generateMetadata(): Promise<Metadata> {
	return pageMetadata({
		title: `${TIQQUN_LABEL} אונליין לכל פרשות התורה | ${SITE_NAME}`,
		description: DESCRIPTION,
		canonical: TIQQUN_ROOT,
	});
}

/** The crown embroidered on a Torah mantle. */
function Crown() {
	return (
		<svg
			className={styles.crown}
			viewBox="0 0 96 60"
			aria-hidden="true"
			focusable="false"
		>
			<defs>
				<linearGradient id="tiqqun-gold" x2="0" y2="1">
					<stop stopColor="#fbeebf" />
					<stop offset=".55" stopColor="#d0a04a" />
					<stop offset="1" stopColor="#f3d993" />
				</linearGradient>
			</defs>
			<g fill="url(#tiqqun-gold)">
				<path d="M14 46 6 18l18 12L34 8l14 18L62 8l10 22 18-12-8 28z" />
				<rect x="12" y="49" width="72" height="8" rx="2" />
				<circle cx="6" cy="14" r="4" />
				<circle cx="34" cy="5" r="4" />
				<circle cx="62" cy="5" r="4" />
				<circle cx="90" cy="14" r="4" />
			</g>
			<g fill="#7c1b2c">
				<circle cx="28" cy="53" r="2.5" />
				<circle cx="48" cy="53" r="2.5" />
				<circle cx="68" cy="53" r="2.5" />
			</g>
		</svg>
	);
}

/** A scroll whose columns are lists of readings. */
function OpenScroll({ children }: { children: ReactNode }) {
	const roller = (
		<span className={`${scroll.roller} ${styles.roller}`}>
			<span className={scroll.roll} />
		</span>
	);
	return (
		<div className={`${scroll.stage} ${styles.stage}`} data-casing="rollers">
			{roller}
			<div className={`${scroll.scroll} ${styles.sefarim}`}>{children}</div>
			{roller}
		</div>
	);
}

/** The weekly plate moves on during the hour after nightfall on Shabbat. */
export const revalidate = 3600;

export default function TiqqunLanding() {
	const weekly = getWeeklyParasha(constructTsetAwareHDate(getCurrentDate()));
	const weeklyIds = weekly.units.map(({ unitId }) => unitId);
	const occasionGroups = Map.groupBy(
		getOccasionReadings().values(),
		({ occasion }) => occasion.group,
	);
	return (
		<main className={`${styles.page} ${cloth.cloth}`}>
			<JsonLd data={buildTiqqunGraph(DESCRIPTION)} />
			<header className={styles.header}>
				<Crown />
				<h1 className={`${styles.heading} ${cloth.embroidered}`}>
					{TIQQUN_LABEL}
				</h1>
				<p className={styles.intro}>
					הכנה לקריאה בתורה לפי העמודים והשורות של ספר תורה: הכתיב שבספר מול
					ניקוד וטעמים, שורה מול שורה.
				</p>
				<section className={styles.shield} aria-labelledby="weekly-parasha">
					<h2 id="weekly-parasha" className={styles.shieldDate}>
						השבת הקרובה, {weekly.shabbat.toTraditionalHebrewString()}
					</h2>
					{weekly.units.map((unit) => (
						<Link
							key={unit.unitId}
							href={tiqqunHref(unit.slug)}
							className={styles.plate}
						>
							<span className={styles.plateName}>פרשת {unit.heading}</span>
							<span className={styles.plateRef}>{parashaRefSpan(unit)}</span>
						</Link>
					))}
				</section>
			</header>
			<OpenScroll>
				{getParashaFirstUnitBySefer().map(({ seferName }) => (
					<section key={seferName} className={styles.sefer}>
						<h2 className={styles.seferHeading}>ספר {seferName}</h2>
						<ol className={styles.parashot}>
							{getParashaUnitsForSefer(seferName).map((unit) => (
								<li key={unit.unitId}>
									<Link
										href={tiqqunHref(unit.slug)}
										className={styles.parasha}
										aria-current={
											weeklyIds.includes(unit.unitId) ? "date" : undefined
										}
									>
										<span className={styles.parashaName}>
											<span className={styles.visuallyHidden}>פרשת </span>
											{unit.heading}
										</span>
										<span className={styles.parashaRef}>
											{parashaRefSpan(unit)}
										</span>
									</Link>
								</li>
							))}
						</ol>
					</section>
				))}
			</OpenScroll>
			<h2 className={`${styles.scrollName} ${cloth.embroidered}`}>
				ימים מיוחדים
			</h2>
			<OpenScroll>
				{[...occasionGroups].map(([group, readings]) => (
					<section key={group} className={styles.sefer}>
						<h3 className={styles.seferHeading}>{group}</h3>
						<ul className={styles.parashot}>
							{readings.map(({ occasion, scrolls, divisions }) => (
								<li key={occasion.slug}>
									<Link
										href={tiqqunHref(occasion.slug)}
										className={styles.parasha}
									>
										<span className={styles.parashaName}>{occasion.name}</span>
										<span className={styles.parashaRef}>
											{/* ראש חודש may add a scroll before the day's own. */}
											{rangesRefSpans(
												scrolls[divisions[0]?.aliyot[0].scroll ?? 0] ?? [],
											).join(", ") || "הפטרה"}
										</span>
									</Link>
								</li>
							))}
						</ul>
					</section>
				))}
			</OpenScroll>
			<AboutTiqqun />
		</main>
	);
}
