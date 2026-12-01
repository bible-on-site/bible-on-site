"use client";

import { useEffect } from "react";
import {
	getStoredReaderSettings,
	READER_SETTINGS_EVENT,
	READER_SETTINGS_STORAGE_KEY,
} from "@/lib/reader-settings";
import {
	applyTanahpediaLinkPreferences,
	TANAHPEDIA_DISABLED_LINK_SELECTOR,
	TANAHPEDIA_LINKS_APPLIED_EVENT,
} from "@/lib/tanahpedia/link-preferences";

/**
 * Document-level applier for the reader's Tanahpedia link-density choices.
 * The anchors themselves can come from server components or sanitized stored
 * HTML, so the preference cannot be a React render prop: this delegate marks
 * reading scopes, observes client-side page/flipbook content swaps, and
 * reversibly unlinks ineligible anchors in place.
 */
export function TanahpediaLinkPreferences() {
	useEffect(() => {
		let frame: number | null = null;
		// A blocked storage write still broadcasts the same-tab choice. Keep it
		// for this session so the mutation-scan pass does not re-read stale storage
		// and undo the user's just-selected density.
		let currentSettings = getStoredReaderSettings();
		const apply = (settings = currentSettings) => {
			currentSettings = { ...currentSettings, ...settings };
			applyTanahpediaLinkPreferences(document, currentSettings);
			document.dispatchEvent(new Event(TANAHPEDIA_LINKS_APPLIED_EVENT));
		};
		const scheduleApply = () => {
			if (frame != null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				apply();
			});
		};

		// The initial application is synchronous within the first effect tick;
		// later content insertions are batched by mutation callbacks + rAF.
		apply();
		// Hydration and client components can restore render-time attributes after
		// this first synchronous pass; one framed pass plus attribute mutations
		// below keep the reader preference authoritative without a timing delay.
		scheduleApply();
		const observer = new MutationObserver(scheduleApply);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["href", "tabindex"],
		});

		const preferencesChanged = (event: Event) => {
			apply(
				event instanceof CustomEvent ? event.detail : getStoredReaderSettings(),
			);
		};
		const storageChanged = (event: StorageEvent) => {
			if (event.key === null || event.key === READER_SETTINGS_STORAGE_KEY) {
				currentSettings = getStoredReaderSettings();
				apply(currentSettings);
			}
		};
		// React-rendered Next links keep their render-time href in a client
		// navigation handler even after the DOM href is removed. Intercepting
		// the capture phase keeps an unlinked occurrence text-only for pointer
		// input too; keyboard navigation is already impossible without href.
		const blockDisabledClick = (event: MouseEvent) => {
			if (!(event.target instanceof Element)) return;
			if (!event.target.closest(TANAHPEDIA_DISABLED_LINK_SELECTOR)) return;
			event.preventDefault();
			event.stopPropagation();
		};

		window.addEventListener(READER_SETTINGS_EVENT, preferencesChanged);
		window.addEventListener("storage", storageChanged);
		document.addEventListener("click", blockDisabledClick, true);
		return () => {
			observer.disconnect();
			if (frame != null) cancelAnimationFrame(frame);
			window.removeEventListener(READER_SETTINGS_EVENT, preferencesChanged);
			window.removeEventListener("storage", storageChanged);
			document.removeEventListener("click", blockDisabledClick, true);
		};
	}, []);
	return null;
}
