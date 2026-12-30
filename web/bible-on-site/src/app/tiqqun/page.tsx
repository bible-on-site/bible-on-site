import type { Metadata } from "next";
import Link from "next/link";
import {
	getParashaFirstUnitBySefer,
	getParashaUnitsForSefer,
	parashaRefSpan,
} from "@/data/parasha/parasha-units";
import { getWeeklyParasha } from "@/data/parasha/weekly-parasha";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "@/lib/tiqqun";
import { getCurrentDate } from "@/util/date";
import { constructTsetAwareHDate } from "@/util/hebdates-util";
import styles from "./hub.module.css";

export async function generateMetadata(): Promise<Metadata> {
	return pageMetadata({
		title: `${TIQQUN_LABEL} | ${SITE_NAME}`,
		description:
			"תיקון קוראים לכל פרשות התורה: כתיב ספר התורה מול ניקוד וטעמים, לפי העמודים והשורות של ספר תורה.",
		canonical: TIQQUN_ROOT,
	});
}

/** The weekly card moves on during the hour after nightfall on Shabbat. */
export const revalidate = 3600;

export default function TiqqunLanding() {
	const weekly = getWeeklyParasha(constructTsetAwareHDate(getCurrentDate()));
	const weeklyIds = weekly.units.map(({ unitId }) => unitId);
	return (
		<main className={styles.container}>
			<h1 className={styles.heading}>{TIQQUN_LABEL}</h1>
			<p className={styles.intro}>
				הכנה לקריאה בתורה לפי העמודים והשורות של ספר תורה: הכתיב שבספר מול ניקוד
				וטעמים, שורה מול שורה.
			</p>
			<section className={styles.weekly} aria-labelledby="weekly-parasha">
				<span className={styles.roll} />
				<span className={styles.roll} />
				<h2 id="weekly-parasha" className={styles.weeklyLabel}>
					השבת הקרובה, {weekly.shabbat.toTraditionalHebrewString()}
				</h2>
				<div className={styles.weeklyLinks}>
					{weekly.units.map((unit) => (
						<Link
							key={unit.unitId}
							href={tiqqunHref(unit.slug)}
							className={styles.weeklyLink}
						>
							<span className={styles.weeklyName}>פרשת {unit.heading}</span>
							<span className={styles.weeklyRef}>{parashaRefSpan(unit)}</span>
						</Link>
					))}
				</div>
			</section>
			<nav className={styles.sefarim} aria-label="חמשת החומשים">
				{getParashaFirstUnitBySefer().map(({ seferName }) => (
					<a key={seferName} href={`#${seferName}`}>
						{seferName}
					</a>
				))}
			</nav>
			{getParashaFirstUnitBySefer().map(({ seferName }) => (
				<section key={seferName} className={styles.sefer}>
					<h2 id={seferName} className={styles.seferHeading}>
						ספר {seferName}
					</h2>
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
										פרשת {unit.heading}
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
		</main>
	);
}
