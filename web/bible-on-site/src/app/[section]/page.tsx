import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { pageHeader } from "@/app/components/PageShell";
import { getBookshelfDedicationLines } from "@/lib/dedications/loaders";
import { SITE_NAME } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/opengraph";
import { TIQQUN_LABEL, TIQQUN_ROOT } from "@/lib/tiqqun";
import { AppSection } from "../components/AppSection";
import { ContactSection } from "../components/ContactSection";
import { DailyBulletinSection } from "../components/DailyBulletinSection";
import { Footer } from "../components/Footer";
import { NumbersSection } from "../components/NumbersSection";
import { ScrollToSection } from "../components/ScrollToSection";
import { TanahSefarimSection } from "../components/TanahSefarimSection";
import { TosSection } from "../components/TosSection";
import styles from "./page.module.css";

// Sections are a closed list. The daily bulletin and WhatsApp group landing
// pages scroll to the bulletin join section (#2941); donation still scrolls
// to contact, where donations are arranged.
const SECTIONS = {
	dailyBulletin: {
		title: "עלון יומי",
		description:
			'עלון יומי של תנ"ך על הפרק - לימוד הפרק היומי במייל, בטלגרם ובווטסאפ. הצטרפו דרך האתר.',
		scrollTarget: "bulletin",
	},
	whatsappGroup: {
		title: "קבוצת ווטסאפ",
		description:
			'קבוצת הווטסאפ של תנ"ך על הפרק - העלון היומי ישירות לטלפון. הצטרפו דרך האתר.',
		scrollTarget: "bulletin-whatsapp",
	},
	tos: {
		title: "תנאי שימוש",
		description: 'תנאי השימוש ומדיניות הפרטיות של תנ"ך על הפרק.',
		scrollTarget: "tos",
	},
	app: {
		title: "יישומון",
		description:
			'יישומון תנ"ך על הפרק לאנדרואיד, iOS ו-Windows - לימוד תנ"ך בנוחות מכל מקום.',
		scrollTarget: "app",
	},
	contact: {
		title: "צור קשר",
		description: 'יצירת קשר עם תנ"ך על הפרק בווטסאפ, בטלפון, בדוא"ל ובטלגרם.',
		scrollTarget: "contact",
	},
	donation: {
		title: "תרומות",
		description:
			'תרומה לתנ"ך על הפרק - האתר והיישומון ללא פרסומות, וההכנסות קודש ללימוד. ניתן להקדיש לימוד לעילוי נשמה, לרפואה ועוד.',
		scrollTarget: "contact",
	},
	"tanah-sefarim": {
		title: 'ספרי התנ"ך',
		description: 'כל ספרי התנ"ך - תורה, נביאים וכתובים - לקריאה ולימוד.',
		scrollTarget: "tanah-sefarim",
	},
} as const satisfies Record<
	string,
	{ title: string; description: string; scrollTarget: string }
>;

type Section = keyof typeof SECTIONS;

export const dynamicParams = false;

// this reserverd function is a magic for caching
/* istanbul ignore next: only runs during next build */
export function generateStaticParams() {
	return Object.keys(SECTIONS).map((section) => ({ section }));
}

type Props = { params: Promise<{ section?: string }> };

const getSection = (section: string | undefined) =>
	section && Object.hasOwn(SECTIONS, section)
		? SECTIONS[section as Section]
		: undefined;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const { section } = await params;
	const meta = getSection(section);
	if (!meta) notFound();
	return pageMetadata({
		title: `${meta.title} | ${SITE_NAME}`,
		description: meta.description,
		canonical: `/${section}`,
	});
}

export default async function Home({ params }: Props) {
	const { section } = await params;
	const meta = getSection(section);
	if (section !== undefined && !meta) notFound();
	const scrollTarget = meta?.scrollTarget;
	// Shelf dedications (#2731) — tag-cached, so a dedication change expires
	// this render through `dedications:bookshelf`.
	const dedications = await getBookshelfDedicationLines();
	return (
		<>
			{/* The alHaperek hero paints the brand backdrop under the bar, so
			    this family opts out of the solid bar — the declared overlay
			    policy keeps it intentionally transparent (issue #3161). */}
			<main {...pageHeader("overlay")} className={styles.page}>
				{scrollTarget && <ScrollToSection sectionId={scrollTarget} />}
				<section className={styles.alHaperekSection}>
					<header className={styles.sectionHeader}>
						<h1 className={styles.sectionTitle}>תנ&quot;ך על הפרק</h1>
						<h2 className={styles.sectionSubtitle}>לימוד תנ&quot;ך יומי</h2>
					</header>
					<section
						className={`${styles.alHaperekHeadlines} ${styles.headlinesGrid}`}
					>
						<article className={styles.headlineArticle}>
							<h2 className={styles.headlineTitle}>
								<Link href="/929/">
									<Image
										className="icon-white"
										src="/icons/calendar-today.svg"
										alt=""
										unoptimized
										width={48}
										height={48}
									/>
									<span>לימוד יומי על הפרק</span>
								</Link>
							</h2>
							<p>
								בתנ&quot;ך על הפרק לומדים במקביל ללימוד של 929 - פרק ליום.
								הלימוד נעים, מעמיק ומחכים.
							</p>
						</article>
						<article className={styles.headlineArticle}>
							<h2 className={styles.headlineTitle}>
								<Link href={TIQQUN_ROOT}>
									<Image
										className="icon-white"
										src="/icons/scroll.svg"
										alt=""
										unoptimized
										width={48}
										height={48}
									/>
									<span>{TIQQUN_LABEL}</span>
								</Link>
							</h2>
							<p>
								הכנה לקריאה בתורה לכל פרשות השבוע: כתב ספר התורה מול ניקוד
								וטעמים, שורה מול שורה.
							</p>
						</article>
						<article className={styles.headlineArticle}>
							<h2 className={styles.headlineTitle}>
								<Link href="/app">
									<Image
										className="icon-white"
										src="/icons/smartphone.svg"
										alt=""
										unoptimized
										width={48}
										height={48}
									/>
									<span>ישומון תנ&quot;ך על הפרק</span>
								</Link>
							</h2>
							<p>
								לתנ&quot;ך על הפרק ישנה אפליקציה לכל סוגי הסמארטפונים העיקריים.
								באפליקציה תוכלו ללמוד תנ&quot;ך בנוחות.
							</p>
						</article>
					</section>
					{/* The divider is the mobile LCP element but paints via CSS
					    background, which the preload scanner discovers late. Preload the
					    breakpoint-matched SVG so it is discoverable at high priority.
					    Ranges are non-overlapping and mirror the stylesheet, where the
					    larger variant wins at each exact breakpoint. */}
					<link
						rel="preload"
						as="image"
						media="(max-width: 959.98px)"
						href="/root/al-haperek-devider-xs.svg"
						fetchPriority="high"
					/>
					<link
						rel="preload"
						as="image"
						media="(min-width: 960px) and (max-width: 1279.98px)"
						href="/root/al-haperek-devider-s.svg"
						fetchPriority="high"
					/>
					<link
						rel="preload"
						as="image"
						media="(min-width: 1280px) and (max-width: 1919.98px)"
						href="/root/al-haperek-devider-m.svg"
						fetchPriority="high"
					/>
					<link
						rel="preload"
						as="image"
						media="(min-width: 1920px) and (max-width: 2559.98px)"
						href="/root/al-haperek-devider-l.svg"
						fetchPriority="high"
					/>
					<link
						rel="preload"
						as="image"
						media="(min-width: 2560px)"
						href="/root/al-haperek-devider-xl.svg"
						fetchPriority="high"
					/>
					<div className={styles.alHaperekDivider} />
				</section>
				<DailyBulletinSection />
				<TanahSefarimSection dedications={dedications} />
				<NumbersSection />
				<AppSection />
				<TosSection />
				<ContactSection />
			</main>
			<Footer />
		</>
	);
}
