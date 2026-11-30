"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Keep hash-selected verses highlighted in a reading-unit view. Unit
 * pasuk anchors carry canonical coordinates (`pasuk-{perekId}-{pasuk}`)
 * so units crossing perakim — and auxiliary readings pointing into
 * other sefarim — address original verses unambiguously. `scope` marks
 * which unit-text article this instance manages when a page renders
 * several (e.g. Torah text plus separate Haftarah variants).
 */
export function ScrollToUnitPasuk({ scope = "" }: { scope?: string }) {
	const searchParams = useSearchParams();

	// biome-ignore lint/correctness/useExhaustiveDependencies: Next.js supplies a new searchParams object on hash-only navigation, which must reselect the hash target.
	useEffect(() => {
		const article = document.querySelector<HTMLElement>(
			`[data-unit-text="${scope}"]`,
		);
		if (!article) return;
		const scopeArticle = article;
		scopeArticle.dataset.pasukNavigationReady = "";
		let frame: number | undefined;

		function selectPasuk() {
			if (frame !== undefined) cancelAnimationFrame(frame);
			for (const verse of scopeArticle.querySelectorAll(
				"[data-pasuk-highlight]",
			)) {
				verse.removeAttribute("data-pasuk-highlight");
				verse.removeAttribute("aria-current");
			}
			const match = /^#pasuk-([1-9]\d*)-([1-9]\d*)(?:-(.+))?$/.exec(
				window.location.hash,
			);
			if (!match) return;
			const requestedScope = match[3];
			const resolveIn = (article: HTMLElement) => {
				// The [data-unit-text] selector guarantees the attribute, so
				// dataset.unitText is always a string here — only its value varies.
				const articleScope = article.dataset.unitText;
				if (requestedScope) {
					// An explicitly scoped share target selects that reading
					// occurrence rather than the first canonical occurrence (#3885).
					if (requestedScope !== articleScope) return null;
					const exact = document.getElementById(
						`pasuk-${match[1]}-${match[2]}-${requestedScope}`,
					);
					return exact && article.contains(exact) ? exact : null;
				}
				const canonical = document.getElementById(`pasuk-${match[1]}-${match[2]}`);
				if (canonical && article.contains(canonical)) return canonical;
				if (articleScope && articleScope !== "torah") {
					// Auxiliary readings scope-suffix their anchors so several
					// variants can render the same canonical pasuk on one page.
					const scoped = document.getElementById(
						`pasuk-${match[1]}-${match[2]}-${articleScope}`,
					);
					if (scoped && article.contains(scoped)) return scoped;
				}
				return null;
			};
			// Every article mounts this scroller, but one hash has one target:
			// the first reading occurrence in document order owns the scroll.
			// Without this arbitration a Torah match and a Haftarah fallback
			// both scroll, landing the user in whichever article happened to
			// schedule last instead of the shared reading occurrence (#3885).
			const owner = Array.from(
				document.querySelectorAll<HTMLElement>("[data-unit-text]"),
			)
				.map((article) => ({ article, verse: resolveIn(article) }))
				.find((candidate) => candidate.verse != null);
			if (owner?.article !== scopeArticle || !owner.verse) return;
			const verse = owner.verse;
			verse.dataset.pasukHighlight = "";
			verse.setAttribute("aria-current", "location");
			frame = requestAnimationFrame(() => {
				verse.scrollIntoView({ behavior: "instant", block: "start" });
			});
		}

		selectPasuk();
		window.addEventListener("hashchange", selectPasuk);
		window.addEventListener("popstate", selectPasuk);
		return () => {
			if (frame !== undefined) cancelAnimationFrame(frame);
			window.removeEventListener("hashchange", selectPasuk);
			window.removeEventListener("popstate", selectPasuk);
		};
	}, [searchParams, scope]);

	return null;
}
