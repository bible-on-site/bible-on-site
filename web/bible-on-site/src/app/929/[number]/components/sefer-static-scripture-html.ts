export const FLAT_PEREK_TEXT_ATTR = "data-flat-perek-text";

type SeferStaticScriptureClasses = {
	verse: string;
	pasuk: string;
	pasukNum: string;
	qri: string;
	tanahpediaLink: string;
};

const PASUK_ID = /^pasuk-(\d+)$/;
const STATIC_TANAHPEDIA_LINK_SELECTOR =
	'a[data-tanahpedia-entry][href^="/pedia/"]:not([data-tanahpedia-link-disabled])';

/** Internal entry href activated from the cloned static scripture, or null. */
export function seferStaticTanahpediaHref(
	target: EventTarget | null,
): string | null {
	if (!(target instanceof Element)) return null;
	const anchor = target.closest<HTMLAnchorElement>(
		STATIC_TANAHPEDIA_LINK_SELECTOR,
	);
	const href = anchor?.getAttribute("href");
	return href?.startsWith("/pedia/") ? href : null;
}

export function buildSeferStaticScriptureHtml(
	source: HTMLElement,
	classes: SeferStaticScriptureClasses,
): string | null {
	const clone = source.cloneNode(true) as HTMLElement;
	for (const element of Array.from(clone.querySelectorAll("script, figure"))) {
		element.remove();
	}
	const pasukElements = Array.from(
		clone.querySelectorAll<HTMLElement>('[id^="pasuk-"]'),
	);
	let transformedPesukim = 0;
	for (const pasukElement of pasukElements) {
		const pasukNumber = PASUK_ID.exec(pasukElement.id)?.[1];
		if (!pasukNumber) continue;
		transformedPesukim++;
		for (const attribute of Array.from(pasukElement.attributes)) {
			pasukElement.removeAttribute(attribute.name);
		}
		pasukElement.className = classes.verse;
		pasukElement.dataset.seferPasuk = pasukNumber;
		const numberElement = pasukElement.firstElementChild;
		if (numberElement?.tagName === "SPAN") {
			numberElement.className = classes.pasukNum;
			const pasukWrapper = source.ownerDocument.createElement("span");
			pasukWrapper.className = classes.pasuk;
			pasukElement.insertBefore(pasukWrapper, numberElement);
			pasukWrapper.appendChild(numberElement);
		}
	}
	if (transformedPesukim === 0) return null;
	for (const element of Array.from(clone.querySelectorAll("[id]"))) {
		element.removeAttribute("id");
	}
	for (const label of Array.from(clone.querySelectorAll("[data-qri-label]"))) {
		(label.parentElement as HTMLElement).className = classes.qri;
	}
	for (const anchor of Array.from(
		clone.querySelectorAll("a[data-tanahpedia-entry]"),
	)) {
		anchor.className = classes.tanahpediaLink;
	}
	return clone.innerHTML;
}
