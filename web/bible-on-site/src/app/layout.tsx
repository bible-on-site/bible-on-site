import type { Metadata, Viewport } from "next";
import packageJson from "../../package.json";
import "./globals.css";

import { READER_SETTINGS_BOOTSTRAP } from "@/lib/reader-settings";
import {
	buildGraph,
	organizationNode,
	SITE_DESCRIPTION,
	SITE_NAME,
	SITE_ORIGIN,
	websiteNode,
} from "@/lib/seo/jsonld";
import { siteOpenGraph } from "@/lib/seo/opengraph";
import { SITE_A11Y_BOOTSTRAP } from "@/lib/site-a11y-settings";
import { alHeperek } from "./brand-font";
import { AhrefsAnalytics } from "./components/AhrefsAnalytics";
import { GoogleAnalytics } from "./components/GoogleAnalytics";
import { JsonLd } from "./components/JsonLd";
import { NavBar } from "./components/NavBar";
import { TanahpediaEntryPreview } from "./components/TanahpediaEntryPreview";
import { TanahpediaLinkPreferences } from "./components/TanahpediaLinkPreferences";
import { TopNav } from "./components/TopNav";

export const metadata: Metadata = {
	metadataBase: new URL(SITE_ORIGIN),
	title: SITE_NAME,
	applicationName: SITE_NAME,
	description: SITE_DESCRIPTION,
	// Probed by crawlers and Lighthouse; real files under public/ so the
	// requests resolve instead of 404ing through the app router (#1022).
	// No manifest link: the website is not promoted as an installable app
	// (#2936); /manifest.json stays served only for legacy clients.
	icons: { apple: "/apple-touch-icon.png" },
	openGraph: siteOpenGraph({
		title: SITE_NAME,
		description: SITE_DESCRIPTION,
		canonical: "/",
	}),
};

// Let Android and foldable keyboards shrink the layout viewport instead of
// covering fixed reader controls and dialog actions.
export const viewport: Viewport = {
	interactiveWidget: "resizes-content",
};

const siteJsonLd = buildGraph([organizationNode(), websiteNode()]);

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html
			lang="he"
			className={alHeperek.variable}
			dir="rtl"
			data-scroll-behavior="smooth"
			/* The root layout's inline bootstrap applies stored reader settings
			   (CSS vars) to <html> before first paint - suppress the resulting
			   hydration-mismatch warning on this element's attributes. */
			suppressHydrationWarning
		>
			<head>
				<link rel="privacy-policy" href="/#privacyPolicy" />
				{/* ARD/AI Catalog discovery (issue #3257): registries and the
				    readiness scanner resolve these rels in page head. */}
				<link rel="ard" href="/.well-known/ard.json" />
				<link rel="ai-catalog" href="/.well-known/ai-catalog.json" />
				{/* Run on the initial document so client-side chapter navigation
				    inherits saved settings too, before the reader's first paint. */}
				<script>{READER_SETTINGS_BOOTSTRAP}</script>
				{/* Site-wide accessibility preferences (contrast/links) - same
				    pre-paint contract for the root data attributes (#2767). */}
				<script>{SITE_A11Y_BOOTSTRAP}</script>
				{/* Without JavaScript the over-content scroll listener never
				    runs, so an overlay bar would keep white controls transparent
				    over light sections (#3872). The no-JS fallback keeps the brand
				    fill everywhere — slightly flatter over the hero, always readable. */}
				<noscript>
					<style>
						{
							'html body:has(> [data-page-header="overlay"]) > .top-nav { background-color: var(--accent-600); }'
						}
					</style>
				</noscript>
				<AhrefsAnalytics />
				<GoogleAnalytics />
				<JsonLd data={siteJsonLd} />
			</head>
			<body>
				<TopNav />

				<NavBar version={packageJson.version} />
				{children}
				{/* Reader-controlled entity-link density (#3877) and the shared
				    hover/focus preview delegate (#3712). */}
				<TanahpediaLinkPreferences />
				<TanahpediaEntryPreview />
			</body>
		</html>
	);
}
