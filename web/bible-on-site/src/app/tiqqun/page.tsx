import type { Metadata } from "next";
import Link from "next/link";
import {
	getParashaFirstUnitBySefer,
	getParashaUnitsForSefer,
	parashaRefSpan,
} from "@/data/parasha/parasha-units";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { TIQQUN_LABEL, TIQQUN_ROOT, tiqqunHref } from "@/lib/tiqqun";
import styles from "../parasha/page.module.css";

export async function generateMetadata(): Promise<Metadata> {
	return pageMetadata({
		title: `${TIQQUN_LABEL} | ${SITE_NAME}`,
		description:
			"תיקון קוראים לכל פרשות התורה: כתיב ספר התורה מול ניקוד וטעמים, לפי העמודים והשורות של ספר תורה.",
		canonical: TIQQUN_ROOT,
	});
}

export default function TiqqunLanding() {
	return (
		<main className={styles.container}>
			<h1 className={styles.heading}>{TIQQUN_LABEL}</h1>
			<p className={styles.intro}>
				הכנה לקריאה בתורה לפי העמודים והשורות של ספר תורה: הכתיב שבספר מול ניקוד
				וטעמים, שורה מול שורה.
			</p>
			{getParashaFirstUnitBySefer().map(({ seferName }) => (
				<section key={seferName} className={styles.helekSection}>
					<h2 className={styles.helekHeading}>ספר {seferName}</h2>
					<ol className={styles.parashaList}>
						{getParashaUnitsForSefer(seferName).map((unit) => (
							<li key={unit.unitId} className={styles.parashaItem}>
								<Link href={tiqqunHref(unit.slug)} className={styles.seferLink}>
									<span className={styles.seferName}>פרשת {unit.heading}</span>
									<span className={styles.unitCount}>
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
