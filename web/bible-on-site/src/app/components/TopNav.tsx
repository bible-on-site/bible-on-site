"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type MouseEvent, useEffect, useRef } from "react";
import { TopNavAccessibility } from "./TopNavAccessibility";
import { TopNavSearch } from "./TopNavSearch";

/**
 * Site header bar shown on every page: the logo links home from the center
 * and an icon-only search button is pinned to the physical left edge,
 * opposite the hamburger trigger at the right edge.
 * Server-rendered so the entry points stay crawlable; only the small
 * route-aware search link hydrates (it is absent on the על הפרק reader).
 * The accessibility-adjustments trigger sits beside it — or beside the
 * reader preferences gear on reader unit routes, or at the left edge where
 * a reader-section route mounts neither control — issue #2396.
 */
export function TopNav() {
	const navRef = useRef<HTMLElement>(null);
	const pathname = usePathname();
	const router = useRouter();
	const resetHomeScroll = useRef(false);

	// A section landing page smooth-scrolls deep into the shared homepage
	// layout. Freeze that glide where the visitor left the source route, but
	// wait for the homepage navigation to commit before moving home to the top;
	// jumping first would overwrite the source entry's scroll restoration.
	const scrollHome = (event: MouseEvent<HTMLAnchorElement>) => {
		if (
			event.button !== 0 ||
			event.metaKey ||
			event.altKey ||
			event.ctrlKey ||
			event.shiftKey
		)
			return;
		// A real pointer press cancels a native smooth scroll without performing
		// the anchor's activation behavior, so primary navigation must be explicit.
		event.preventDefault();
		window.scrollTo({ top: window.scrollY, behavior: "instant" });
		if (pathname === "/") {
			window.scrollTo({ top: 0, behavior: "instant" });
			if (window.location.search || window.location.hash) {
				router.push("/", { scroll: false });
			}
			return;
		}
		resetHomeScroll.current = true;
		router.push("/", { scroll: false });
	};

	useEffect(() => {
		if (pathname !== "/" || !resetHomeScroll.current) return;
		resetHomeScroll.current = false;
		window.scrollTo({ top: 0, behavior: "instant" });
	}, [pathname]);

	// Overlay routes (the homepage hero) keep the bar transparent only while
	// their own dark backdrop is behind it. Once scrolling puts ordinary page
	// content under the fixed bar, mark it so CSS restores the brand fill.
	useEffect(() => {
		const nav = navRef.current;
		if (!nav) return;
		// Scroll bursts share one document query and layout measurement per
		// animation frame; the initial measurement stays synchronous.
		let frame: number | null = null;
		const measure = () => {
			frame = null;
			const hero = document.querySelector(
				'body > [data-page-header="overlay"]',
			)?.firstElementChild;
			const overContent = hero
				? hero.getBoundingClientRect().bottom <= nav.offsetHeight
				: window.scrollY > 0;
			nav.dataset.overContent = overContent ? "true" : "false";
		};
		const schedule = () => {
			if (frame == null) frame = window.requestAnimationFrame(measure);
		};
		measure();
		window.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("resize", schedule);
		return () => {
			if (frame != null) window.cancelAnimationFrame(frame);
			window.removeEventListener("scroll", schedule);
			window.removeEventListener("resize", schedule);
		};
	}, []);

	return (
		<nav ref={navRef} className="top-nav" aria-label="ניווט עליון">
			<Link href="/" className="top-nav-logo" onClick={scrollHome}>
				<Image
					src="/images/logos/header-logo-reversed.svg"
					alt='תנ"ך על הפרק'
					loading="eager"
					unoptimized
					width={1131}
					height={340}
					style={{
						// The floor must yield before the centered logo reaches the
						// narrow-layout side controls: at ≤480px the leftmost control
						// band ends at 104px, so an 80px floor overlapped it from
						// 280px viewports down (#4000). The calc reserve already
						// shrinks the logo ahead of the controls everywhere else.
						width: "clamp(64px, calc(100vw - 250px), 180px)",
						height: "auto",
					}}
				/>
			</Link>
			<TopNavSearch />
			<TopNavAccessibility />
		</nav>
	);
}
