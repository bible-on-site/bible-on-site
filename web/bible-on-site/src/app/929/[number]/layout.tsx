import "@/lib/download/register-tanach";
import { BOOK_VIEW_BOOTSTRAP_JS } from "@/lib/book-view-bootstrap";
import type React from "react";
import { PageShell } from "@/app/components/PageShell";
import catalog from "@/data/db/client-catalog.generated.json";
import PerekSwipeNavigation from "./components/PerekSwipeNavigation";
import ReaderSettings from "./components/ReaderSettings";
import { hebrewSerif, taameyD } from "./hebrew-font";
import "./layout.css";

// Must live in layout (not page) so Next.js passes parent params to
// child generateStaticParams in [slug]/page.tsx.
/* istanbul ignore next: only runs during next build */
export function generateStaticParams() {
	return Array.from({ length: 929 }, (_, i) => ({ number: String(i + 1) }));
}

export default async function PerekLayout({
	children,
	params,
}: {
	children: React.ReactNode;
	params: Promise<{ number: string }>;
}) {
	const perekId = Number((await params).number);
	const bookFile = catalog.books.find(
		(book) => perekId >= book.perekFrom && perekId <= book.perekTo,
	)?.file;
	return (
		<PageShell
			header="solid"
			className={`perek-layout ${hebrewSerif.variable} ${taameyD.variable}`}
		>
			{/* Inline on purpose: it must execute while the document parses,
			    before first paint — a lazily loaded chunk would arrive after
			    the flat chapter already entered the rendering pipeline. */}
			<script data-book-file={bookFile}>{BOOK_VIEW_BOOTSTRAP_JS}</script>
			<PerekSwipeNavigation>
				<ReaderSettings />
				{children}
			</PerekSwipeNavigation>
		</PageShell>
	);
}
