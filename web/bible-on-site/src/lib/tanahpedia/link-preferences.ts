import type {
	ReaderSettings,
	TanahpediaLinkChoice,
} from "@/lib/reader-settings";
import { categoryKeyFromSlug } from "@/lib/tanahpedia/category-slug";

/** Attribute present while a Tanahpedia anchor is temporarily unlinked. */
export const TANAHPEDIA_LINK_DISABLED_ATTR = "data-tanahpedia-link-disabled";
/** Selector used by click interception and the preview delegate. */
export const TANAHPEDIA_DISABLED_LINK_SELECTOR =
	"a[data-tanahpedia-link-disabled]";
/** Canonical normalized entry key remembered after `href` is removed. */
export const TANAHPEDIA_ENTRY_KEY_ATTR = "data-tanahpedia-entry-key";
/** Emitted after the document link state is re-applied. */
export const TANAHPEDIA_LINKS_APPLIED_EVENT = "tanahpedia-links-applied";

const STORED_HREF_ATTR = "data-tanahpedia-original-href";
const STORED_TABINDEX_ATTR = "data-tanahpedia-original-tabindex";
const PESUKIM_SCOPE_SELECTOR = "[data-tanahpedia-pesukim-scope]";
const ARTICLE_SCOPE_SELECTOR = "[data-tanahpedia-article-scope]";
const PASUK_LINK_SELECTOR = "a[data-tanahpedia-entry]";
const ARTICLE_LINK_CANDIDATE_SELECTOR = `a[href], a[${TANAHPEDIA_ENTRY_KEY_ATTR}]`;

type LinkPreferenceState = Pick<
	ReaderSettings,
	"tanahpediaPesukim" | "tanahpediaArticles"
>;

/** Decode one route segment and compare Unicode-equivalent spellings together. */
export function normalizeTanahpediaEntryKey(segment: string): string {
	const trimmed = segment.trim();
	let decoded = trimmed;
	try {
		decoded = decodeURIComponent(trimmed);
	} catch (error) {
		// Malformed escapes are not valid entry references; keep a stable key.
		console.warn("Malformed Tanahpedia entry escape", error);
	}
	return decoded.normalize("NFC");
}

function entryKeyFromSlug(slug: string): string | null {
	const key = normalizeTanahpediaEntryKey(slug);
	// `/pedia/{slug}` is overloaded: category slugs render listings there,
	// so only non-category segments denote entries.
	if (categoryKeyFromSlug(key) != null) return null;
	// The proxy canonicalizes the legacy English Jerusalem entry alias.
	return key === "jerusalem" ? "ירושלים" : key;
}


/**
 * Fragments are author navigation targets, not navigation inputs. Restore
 * only simple identifiers instead of reinterpreting DOM text as URL syntax.
 */
function safeRestoredFragment(hash: string): string {
	if (!hash.startsWith("#")) return "";
	let decoded: string;
	try {
		decoded = decodeURIComponent(hash.slice(1));
	} catch (error) {
		console.warn("Malformed Tanahpedia fragment escape", error);
		return "";
	}
	if (!/^[\p{L}\p{M}\p{N}_.:-]+$/u.test(decoded)) return "";
	return `#${encodeURIComponent(decoded)}`;
}

/**
 * Normalize an on-site `/pedia/{entry}` href for first-occurrence matching.
 * The legacy `/tanahpedia/jerusalem` alias is the only bare legacy entry URL
 * the proxy still resolves; `/tanahpedia/entry/{slug}` is a configured entry
 * redirect, while other legacy non-category slugs land on the index. Query
 * strings, trailing slashes, percent-encoding and Unicode composition
 * differences all identify the same entry; category aliases, off-site or
 * deeper paths are not Tanahpedia entry links.
 */
export function tanahpediaEntryKeyFromHref(
	href: string,
	baseUrl: string,
): string | null {
	const target = href.trim();
	// Fragment or query-only navigation stays within the current entry.
	if (!target || target.startsWith("#") || target.startsWith("?")) return null;

	let url: URL;
	let base: URL;
	try {
		base = new URL(baseUrl);
		url = new URL(target, base);
	} catch (error) {
		console.warn("Malformed Tanahpedia entry reference", error);
		return null;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return null;
	const siteHosts = new Set(["xn--febl3a.co.il", "xn--febl3a.com"]);
	const sameSite =
		url.origin === base.origin ||
		(siteHosts.has(url.hostname) && siteHosts.has(base.hostname));
	if (!sameSite) return null;
	const segments = url.pathname.split("/").filter(Boolean);
	if (segments.length === 2) {
		const key = normalizeTanahpediaEntryKey(segments[1]);
		if (segments[0] === "tanahpedia") {
			// The proxy preserves only the legacy English Jerusalem alias as a
			// bare legacy entry; other legacy non-category slugs land on the index.
			return key === "jerusalem" ? "ירושלים" : null;
		}
		if (segments[0] !== "pedia") return null;
		return entryKeyFromSlug(segments[1]);
	}
	if (
		segments.length === 3 &&
		segments[0] === "tanahpedia" &&
		segments[1] === "entry"
	)
		return entryKeyFromSlug(segments[2]);
	return null;
}

function scopeElements(root: ParentNode, selector: string): Element[] {
	const scopes: Element[] = [];
	if (root instanceof Element && root.matches(selector)) scopes.push(root);
	scopes.push(...root.querySelectorAll(selector));
	return scopes;
}

function enabledForMode(
	mode: TanahpediaLinkChoice,
	key: string,
	seen: Set<string>,
): boolean {
	const first = !seen.has(key);
	if (first) seen.add(key);
	return mode === "all" || (mode === "first" && first);
}

/**
 * Disable or restore an anchor in place. Removing `href` (and any explicit
 * tabindex) takes it out of keyboard navigation while leaving every child,
 * inline formatting element, niqqud and taamim byte untouched. Restoration
 * rebuilds the canonical entry URL from the stored key rather than trusting
 * the remembered attribute as navigation input.
 */
export function setTanahpediaLinkEnabled(
	anchor: HTMLAnchorElement,
	enabled: boolean,
): void {
	if (enabled) {
		const storedHref = anchor.getAttribute(STORED_HREF_ATTR);
		const storedTabIndex = anchor.getAttribute(STORED_TABINDEX_ATTR);
		if (
			storedHref == null &&
			storedTabIndex == null &&
			!anchor.hasAttribute(TANAHPEDIA_LINK_DISABLED_ATTR)
		)
			return;
		const baseUrl =
			typeof document !== "undefined" ? document.baseURI : "http://localhost/";
		const storedEntryKey =
			storedHref != null
				? tanahpediaEntryKeyFromHref(storedHref, baseUrl)
				: null;
		// Rebuild a fixed-shape canonical URL rather than reinterpreting the
		// stored attribute as HTML navigation input. The fragment is author-chosen
		// article navigation, not a navigability input, so it survives the rebuild.
		const storedHash =
			storedEntryKey != null && storedHref != null
				? safeRestoredFragment(new URL(storedHref, baseUrl).hash)
				: "";
		const safeStoredHref =
			storedEntryKey != null
				? `/pedia/${encodeURIComponent(storedEntryKey)}${storedHash}`
				: null;
		if (safeStoredHref != null && anchor.getAttribute("href") !== safeStoredHref)
			anchor.setAttribute("href", safeStoredHref);
		if (storedTabIndex != null) {
			if (anchor.getAttribute("tabindex") !== storedTabIndex)
				anchor.setAttribute("tabindex", storedTabIndex);
		} else if (anchor.hasAttribute("tabindex")) anchor.removeAttribute("tabindex");
		anchor.removeAttribute(STORED_HREF_ATTR);
		anchor.removeAttribute(STORED_TABINDEX_ATTR);
		anchor.removeAttribute(TANAHPEDIA_LINK_DISABLED_ATTR);
		return;
	}

	if (
		anchor.hasAttribute(TANAHPEDIA_LINK_DISABLED_ATTR) &&
		!anchor.hasAttribute("href") &&
		!anchor.hasAttribute("tabindex")
	)
		return;
	const href = anchor.getAttribute("href");
	if (href != null && anchor.getAttribute(STORED_HREF_ATTR) !== href)
		anchor.setAttribute(STORED_HREF_ATTR, href);
	const tabIndex = anchor.getAttribute("tabindex");
	if (tabIndex != null && anchor.getAttribute(STORED_TABINDEX_ATTR) !== tabIndex)
		anchor.setAttribute(STORED_TABINDEX_ATTR, tabIndex);
	if (href != null) anchor.removeAttribute("href");
	if (tabIndex != null) anchor.removeAttribute("tabindex");
	if (!anchor.hasAttribute(TANAHPEDIA_LINK_DISABLED_ATTR))
		anchor.setAttribute(TANAHPEDIA_LINK_DISABLED_ATTR, "");
}

function pesukimEntryKey(anchor: HTMLAnchorElement, baseUrl: string) {
	const explicit = anchor.getAttribute("data-tanahpedia-entry");
	if (explicit != null) return normalizeTanahpediaEntryKey(explicit);
	return articleEntryKey(anchor, baseUrl);
}

function articleEntryKey(anchor: HTMLAnchorElement, baseUrl: string) {
	const href = anchor.getAttribute("href");
	if (href != null) {
		const key = tanahpediaEntryKeyFromHref(href, baseUrl);
		if (key != null) anchor.setAttribute(TANAHPEDIA_ENTRY_KEY_ATTR, key);
		else anchor.removeAttribute(TANAHPEDIA_ENTRY_KEY_ATTR);
		return key;
	}
	return anchor.getAttribute(TANAHPEDIA_ENTRY_KEY_ATTR);
}

/**
 * Apply the reader's independent Tanahpedia link-density preferences below a
 * document or subtree. Each marked pesukim reading scope and article body is
 * processed in DOM (reading) order; repeating the scan is stateless, so leaving
 * and re-entering the same content starts a fresh first-occurrence scope.
 */
export function applyTanahpediaLinkPreferences(
	root: ParentNode,
	preferences: LinkPreferenceState,
	baseUrl?: string,
): void {
	const base =
		baseUrl ??
		(typeof document !== "undefined" ? document.baseURI : "http://localhost/");
	for (const scope of scopeElements(root, PESUKIM_SCOPE_SELECTOR)) {
		const seen = new Set<string>();
		for (const anchor of scope.querySelectorAll<HTMLAnchorElement>(
			PASUK_LINK_SELECTOR,
		)) {
			const key = pesukimEntryKey(anchor, base);
			if (!key) continue;
			setTanahpediaLinkEnabled(
				anchor,
				enabledForMode(preferences.tanahpediaPesukim, key, seen),
			);
		}
	}
	for (const scope of scopeElements(root, ARTICLE_SCOPE_SELECTOR)) {
		const seen = new Set<string>();
		for (const anchor of scope.querySelectorAll<HTMLAnchorElement>(
			ARTICLE_LINK_CANDIDATE_SELECTOR,
		)) {
			const key = articleEntryKey(anchor, base);
			if (!key) continue;
			setTanahpediaLinkEnabled(
				anchor,
				enabledForMode(preferences.tanahpediaArticles, key, seen),
			);
		}
	}
}
