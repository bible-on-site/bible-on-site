import { mergeReadingUnits, renderPrimaryPanel } from "./primary.js";
import {
	toggleBold,
	clearMatchingDraft,
	replaceMatchingDraft,
	editedRanges,
} from "./state.js";
const find = (selector) => document.querySelector(selector);
const plain = (text) => text.replace(/\*\*(.+?)\*\*/gsu, "$1");
const size = (text) => [...text].length;
const editorId = crypto.randomUUID();
let primaryBusy = false;
let renderedNavKey = "";
let catalog,
	selectedChapter,
	selectedId,
	draft,
	dirty = false,
	saving = false,
	query = "",
	verseRequest = 0;
const verses = new Map();
const draftKey = (id) => `perek-editor:${catalog.library_id}:${id}`;
const image = () => catalog.images.find((entry) => entry.id === selectedId);
const chapter = (id) =>
	catalog.chapters.find((entry) => entry.id === Number(id));
const matching = (entry) =>
	!query ||
	[
		entry.slug,
		entry.editorial?.caption,
		entry.editorial?.alt_text,
		chapter(entry.perek_id)?.label,
	].some((text) => text?.toLocaleLowerCase().includes(query));
const chapterImages = () =>
	catalog.images.filter(
		(entry) => entry.perek_id === selectedChapter && matching(entry),
	);
function node(tag, props = {}, ...children) {
	const element = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (key.startsWith("aria-")) element.setAttribute(key, String(value));
		else element[key] = value;
	}
	element.append(...children);
	return element;
}
function notice(message = "", error = false) {
	const element = find("#notice");
	element.textContent = message;
	element.className = `notice${error ? " error" : ""}`;
}
function storedDraft(id) {
	try {
		return JSON.parse(localStorage.getItem(draftKey(id)));
	} catch {
		return null;
	}
}
function hasDraft(id) {
	try {
		return Boolean(localStorage.getItem(draftKey(id)));
	} catch {
		return false;
	}
}
function persistDraft() {
	try {
		draft.editor_id = editorId;
		draft.draft_id = crypto.randomUUID();
		localStorage.setItem(draftKey(selectedId), JSON.stringify(draft));
	} catch {
		notice("הדפדפן אינו שומר טיוטות. יש לשמור לקובץ לפני סגירת העמוד", true);
	}
}
function renderNav() {
	const key = `${selectedChapter}|${query}|${catalog.images.map((entry) => `${entry.id}:${entry.revision}:${entry.error}`).join("|")}`;
	if (key === renderedNavKey) return;
	renderedNavKey = key;
	const visible = catalog.chapters.filter(
		(entry) => entry.id >= catalog.from && entry.id <= catalog.to,
	);
	find("#collection").textContent =
		`${chapter(catalog.from)?.label} - ${chapter(catalog.to)?.label}`;
	find("#totals").textContent =
		`${visible.length} פרקים · ${catalog.images.length} תמונות`;
	find("#chapters").replaceChildren(
		...visible.map((entry) => {
			const entries = catalog.images.filter(
				(item) => item.perek_id === entry.id && matching(item),
			);
			const ready =
				entries.length &&
				entries.every((item) => !item.error && !item.issues.length);
			const button = node(
				"button",
				{
					type: "button",
					className: `chapter ${selectedChapter === entry.id ? "active" : ""}`,
				},
				node("i", { className: `dot ${ready ? "ready" : ""}` }),
				node(
					"span",
					{ className: "chapter-name" },
					entry.label,
					" ",
					node("small", {}, ` / ${entry.id}`),
				),
				node("span", {
					className: "chapter-count",
					textContent: String(entries.length),
				}),
			);
			if (selectedChapter === entry.id)
				button.setAttribute("aria-current", "true");
			button.onclick = () => selectChapter(entry.id);
			return button;
		}),
	);
}
function renderGallery() {
	const gallery = find("#gallery");
	if (!gallery) return;
	gallery.replaceChildren(
		...chapterImages().map((entry, index) => {
			const button = node("button", {
				type: "button",
				className: `thumb ${entry.id === selectedId ? "selected" : ""}`,
				"aria-label": `תמונה ${index + 1}: ${entry.editorial?.alt_text || entry.slug}`,
				"aria-pressed": entry.id === selectedId,
				title: entry.editorial?.caption || entry.slug,
			});
			if (entry.preview)
				button.append(
					node("img", { src: entry.preview, alt: "", loading: "lazy" }),
				);
			else button.append(node("span", { textContent: "אין תצוגה מקדימה" }));
			if (
				catalog.primary?.selections.some(
					(choice) =>
						choice.division === "perek" &&
						choice.unit_id === entry.perek_id &&
						choice.image_id === entry.id,
				)
			)
				button.append(
					node("i", {
						className: "primary-badge",
						title: "תמונה ראשית לפרק",
						textContent: "★",
					}),
				);
			if (hasDraft(entry.id))
				button.append(node("i", { className: "draft-badge", title: "טיוטה" }));
			button.append(
				node("small", { textContent: `${index + 1} / ${entry.slug}` }),
			);
			button.onclick = () => selectImage(entry.id);
			return button;
		}),
	);
}
function selectChapter(id, preferredId) {
	selectedChapter = id;
	const entries = chapterImages();
	selectedId =
		entries.find((entry) => entry.id === preferredId)?.id ?? entries[0]?.id;
	const current = image(),
		saved = current ? storedDraft(current.id) : null,
		metadata = current?.editorial ?? {};
	draft = saved?.editorial
		? saved
		: {
				revision: current?.revision,
				editorial: structuredClone(metadata),
				linked: (metadata.description ?? "") === (metadata.caption ?? ""),
			};
	dirty = Boolean(saved);
	notice();
	renderNav();
	renderWorkspace();
	if (selectedId)
		history.replaceState(null, "", `#${encodeURIComponent(selectedId)}`);
}
function selectImage(id) {
	selectChapter(selectedChapter, id);
}
function rangeRow(range, index) {
	const select = node("select", { "aria-label": `פרק בטווח ${index + 1}` });
	select.dataset.rangeField = "perek_id";
	select.append(
		...catalog.chapters.map((entry) =>
			node("option", {
				value: String(entry.id),
				textContent: entry.label,
				selected: entry.id === range.perek_id,
			}),
		),
	);
	const row = node("div", { className: "range-row" });
	row.dataset.range = String(index);
	row.append(node("label", {}, "פרק", select));
	for (const [field, label] of [
		["pasuk_from", "מפסוק"],
		["pasuk_to", "עד פסוק"],
	]) {
		const input = node("input", {
			type: "number",
			min: "1",
			max: String(chapter(range.perek_id)?.verse_count ?? 176),
			step: "1",
			value: String(range[field]),
			required: true,
			"aria-label": `${label} בטווח ${index + 1}`,
		});
		input.dataset.rangeField = field;
		row.append(node("label", {}, label, input));
	}
	const remove = node("button", {
		type: "button",
		"aria-label": `הסרת טווח ${index + 1}`,
		textContent: "×",
	});
	remove.onclick = () => {
		draft.editorial.verse_ranges.splice(index, 1);
		renderRanges();
		changed();
	};
	row.append(remove);
	return row;
}
function renderPrimaries() {
	const panel = find("#primary-panel");
	if (panel && image())
		renderPrimaryPanel(panel, {
			catalog,
			image: image(),
			busy: primaryBusy,
			onSelect: savePrimary,
		});
}

async function savePrimary(target, value) {
	if (primaryBusy) return;
	primaryBusy = true;
	renderPrimaries();
	try {
		const response = await fetch("/api/primary", {
			method: "PUT",
			headers: { "Content-Type": "application/json", "X-Image-Editor": "1" },
			body: JSON.stringify({
				division: target.division,
				unit_id: target.unitId,
				image_id: value,
				revision: catalog.primary?.revision,
			}),
		});
		const data = await response.json();
		if (!response.ok) throw new Error(data.error || "בחירת התמונה לא נשמרה");
		catalog.primary = data;
		notice(`התמונה הראשית של ${target.heading} נשמרה מקומית`);
		renderGallery();
	} catch (error) {
		notice(error.message, true);
	} finally {
		primaryBusy = false;
		renderPrimaries();
	}
}

function renderRanges() {
	find("#range-rows").replaceChildren(
		...(draft.editorial.verse_ranges ?? []).map(rangeRow),
	);
}
function renderWorkspace() {
	const entries = chapterImages(),
		current = image();
	find("#workspace").replaceChildren(
		find("#workspace-template").content.cloneNode(true),
	);
	find("#chapter-id").textContent = `פרטי התמונה / פרק ${selectedChapter}`;
	find("#chapter-title").textContent = chapter(selectedChapter)?.label ?? "";
	find("#image-count").textContent =
		`${entries.length} תמונות בפרק${query ? " לפי החיפוש" : ""}`;
	find("#previous").disabled = selectedChapter <= catalog.from;
	find("#next").disabled = selectedChapter >= catalog.to;
	find("#previous").onclick = () => selectChapter(selectedChapter - 1);
	find("#next").onclick = () => selectChapter(selectedChapter + 1);
	renderGallery();
	if (!current) {
		find("#editor").append(
			node(
				"div",
				{ className: "empty" },
				node("h2", { textContent: "אין תמונות להצגה" }),
				node("p", { textContent: "תמונות חדשות בתיקייה יופיעו כאן אוטומטית." }),
			),
		);
		return;
	}
	if (current.error) {
		find("#editor").append(
			node(
				"div",
				{ className: "empty" },
				node("h2", { textContent: "לא ניתן לערוך את הקובץ" }),
				node("p", { textContent: current.error }),
				node("p", { dir: "ltr", textContent: current.slug }),
			),
		);
		return;
	}
	find("#editor").append(find("#editor-template").content.cloneNode(true));
	const metadata = draft.editorial;
	find(".slug").textContent = current.slug;
	if (current.preview) {
		find(".hero").src = current.preview;
		find("#full-image").href = current.preview;
	} else {
		find(".image-wrap").replaceChildren(
			node("div", { className: "empty", textContent: "אין תמונה זמינה" }),
		);
		find("#full-image").hidden = true;
	}
	find("#dimensions").textContent =
		`${current.dimensions ?? "מקור"}${current.variants ? ` · ${current.variants} קבצים` : ""}`;
	find("#caption").value = metadata.caption_markdown || metadata.caption || "";
	find("#description").value = metadata.description ?? "";
	find("#alt").value = metadata.alt_text ?? "";
	find("#credit").value = metadata.credit ?? "";
	find("#linked").checked = draft.linked;
	find("#description").disabled = draft.linked;
	renderRanges();
	find("#metadata-form").addEventListener("input", changed);
	find("#metadata-form").addEventListener("submit", save);
	find("#linked").addEventListener("change", () => {
		find("#description").disabled = find("#linked").checked;
		changed();
	});
	find("#add-range").onclick = () => {
		draft.editorial.verse_ranges ??= [];
		draft.editorial.verse_ranges.push({
			perek_id: selectedChapter,
			pasuk_from: 1,
			pasuk_to: 1,
		});
		renderRanges();
		changed();
	};
	find("#bold").onclick = () => {
		const field = find("#caption"),
			next = toggleBold(field.value, field.selectionStart, field.selectionEnd);
		if (next.warning) {
			notice(next.warning, true);
			return;
		}
		field.value = next.text;
		field.setSelectionRange(next.start, next.end);
		field.focus();
		changed();
	};
	find("#discard").onclick = discard;
	updatePreview();
	renderPrimaries();
	if (dirty) notice("הטיוטה המקומית שוחזרה. יש לשמור כדי לעדכן את הקובץ");
}
function readForm() {
	const caption = find("#caption").value;
	draft.linked = find("#linked").checked;
	draft.editorial = {
		...draft.editorial,
		caption: plain(caption),
		caption_markdown: caption === plain(caption) ? null : caption,
		description: draft.linked ? plain(caption) : find("#description").value,
		alt_text: find("#alt").value,
		credit: find("#credit").value || null,
		verse_ranges: editedRanges(
			draft.editorial.verse_ranges ?? [],
			[...document.querySelectorAll("[data-range]")].map((row) =>
				Object.fromEntries(
					[...row.querySelectorAll("[data-range-field]")].map((field) => [
						field.dataset.rangeField,
						Number(field.value),
					]),
				),
			),
		),
	};
	if (draft.linked) find("#description").value = draft.editorial.description;
}
function changed() {
	readForm();
	dirty = true;
	persistDraft();
	find("#form-error").textContent = "";
	updatePreview();
}
function updatePreview() {
	if (!find("#caption-preview")) return;
	const metadata = draft.editorial;
	find("#caption-preview").replaceChildren();
	const text = metadata.caption_markdown || metadata.caption || "";
	for (const [index, part] of text.split(/\*\*(.+?)\*\*/gsu).entries()) {
		if (index % 2) {
			const bold = document.createElement("strong");
			bold.textContent = part;
			find("#caption-preview").append(bold);
		} else find("#caption-preview").append(document.createTextNode(part));
	}
	find("#description-preview").textContent = draft.linked
		? ""
		: (metadata.description ?? "");
	const hero = find(".hero");
	if (hero) hero.alt = metadata.alt_text ?? "";
	find("#range-tags").replaceChildren();
	for (const range of metadata.verse_ranges ?? []) {
		const tag = document.createElement("span");
		tag.textContent = reference(range);
		find("#range-tags").append(tag);
	}
	for (const [field, max] of [
		["description", 500],
		["alt", 500],
		["credit", 255],
	]) {
		const value = field === "alt" ? metadata.alt_text : metadata[field];
		const counter = find(`#${field}-count`);
		counter.textContent = `${size(value ?? "")} / ${max}`;
		counter.className = `counter${size(value ?? "") > max ? " over" : ""}`;
	}
	find("#save-state").textContent = dirty
		? "טיוטה מקומית · טרם נשמר לקובץ"
		: "פרטי הקובץ";
	find("#save").disabled = saving;
	find("#save").textContent = saving ? "שומר..." : "שמירת הפרטים";
	document.querySelectorAll("[data-range]").forEach((row) => {
		const entry = chapter(row.querySelector("select").value);
		row.querySelectorAll("input").forEach((input) => {
			input.max = entry?.verse_count ?? 176;
		});
	});
	updateVerses();
}
function hebrew(number) {
	if (!Number.isInteger(number) || number < 1 || number > 1000)
		return String(number);
	let value = "";
	for (const [n, letter] of [
		[400, "ת"],
		[300, "ש"],
		[200, "ר"],
		[100, "ק"],
		[90, "צ"],
		[80, "פ"],
		[70, "ע"],
		[60, "ס"],
		[50, "נ"],
		[40, "מ"],
		[30, "ל"],
		[20, "כ"],
	])
		while (number >= n) {
			value += letter;
			number -= n;
		}
	if (number === 15) return `${value}טו`;
	if (number === 16) return `${value}טז`;
	if (number >= 10) {
		value += "י";
		number -= 10;
	}
	return value + ("אבגדהוזחט"[number - 1] ?? "");
}
function reference(range) {
	return `${chapter(range.perek_id)?.label ?? "פרק"} ${hebrew(range.pasuk_from)}${range.pasuk_to !== range.pasuk_from ? `-${hebrew(range.pasuk_to)}` : ""}`;
}
async function updateVerses() {
	const request = ++verseRequest,
		ranges = structuredClone(draft.editorial.verse_ranges ?? []);
	try {
		for (const range of ranges)
			if (!verses.has(range.perek_id)) {
				const response = await fetch(`/api/chapters/${range.perek_id}`);
				if (!response.ok) continue;
				verses.set(range.perek_id, await response.json());
			}
		if (request !== verseRequest || !find("#verse-box")) return;
		find("#verse-box").replaceChildren();
		for (const range of ranges) {
			const source = verses.get(range.perek_id);
			if (
				!source ||
				range.pasuk_from < 1 ||
				range.pasuk_to > source.verses.length ||
				range.pasuk_from > range.pasuk_to
			)
				continue;
			const label = document.createElement("b");
			label.textContent = reference(range);
			const paragraph = document.createElement("p");
			paragraph.textContent = source.verses
				.slice(range.pasuk_from - 1, range.pasuk_to)
				.join(" ");
			find("#verse-box").append(label, paragraph);
		}
	} catch {
		/* The editor remains usable if the optional verse preview cannot load. */
	}
}
async function save(event) {
	event?.preventDefault();
	if (saving || !find("#metadata-form")) return;
	if (!find("#metadata-form").reportValidity()) return;
	readForm();
	saving = true;
	updatePreview();
	const id = selectedId,
		sent = JSON.stringify(draft),
		payload = { id, revision: draft.revision, editorial: draft.editorial };
	try {
		const response = await fetch("/api/image", {
			method: "PUT",
			headers: { "Content-Type": "application/json", "X-Image-Editor": "1" },
			body: JSON.stringify(payload),
		});
		const data = await response.json();
		if (!response.ok) throw new Error(data.error || "השמירה נכשלה");
		catalog.readingUnits = mergeReadingUnits(
			catalog.readingUnits,
			data.readingUnits,
		);
		catalog.images = catalog.images.map((entry) =>
			entry.id === id ? data : entry,
		);
		try {
			clearMatchingDraft(localStorage, draftKey(id), sent);
		} catch {
			/* Saved to disk; a recovery record may remain. */
		}
		if (id === selectedId) {
			if (JSON.stringify(draft) === sent) {
				dirty = false;
				draft.revision = data.revision;
			} else if (
				draft.editor_id === editorId &&
				draft.revision === payload.revision
			) {
				const previous = JSON.stringify(draft);
				draft.revision = data.revision;
				try {
					replaceMatchingDraft(
						localStorage,
						draftKey(id),
						previous,
						JSON.stringify(draft),
					);
				} catch {
					/* Keep the existing recovery record. */
				}
			}
		} else {
			const queued = storedDraft(id);
			if (
				queued?.editor_id === editorId &&
				queued.revision === payload.revision
			) {
				const previous = JSON.stringify(queued);
				queued.revision = data.revision;
				try {
					replaceMatchingDraft(
						localStorage,
						draftKey(id),
						previous,
						JSON.stringify(queued),
					);
				} catch {
					/* Keep the existing recovery record. */
				}
			}
		}
		notice(
			`הפרטים נשמרו מקומית · ${new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit" }).format(new Date())}`,
		);
		renderNav();
		renderGallery();
	} catch (error) {
		notice(error.message, true);
		if (id === selectedId) find("#form-error").textContent = error.message;
	} finally {
		saving = false;
		updatePreview();
		renderPrimaries();
	}
}
async function discard() {
	if (
		dirty &&
		!window.confirm("לטעון את הפרטים מהקובץ? השינויים בטיוטה הנוכחית יימחקו.")
	)
		return;
	const id = selectedId,
		confirmed = JSON.stringify(draft);
	let recovery;
	try {
		recovery = localStorage.getItem(draftKey(id));
	} catch {
		/* Disk reload still works without browser storage. */
	}
	try {
		const response = await fetch("/api/catalog");
		if (!response.ok) throw new Error();
		catalog = await response.json();
		try {
			clearMatchingDraft(localStorage, draftKey(id), recovery);
		} catch {
			/* Never remove an unconfirmed recovery record. */
		}
		if (selectedId === id && JSON.stringify(draft) === confirmed)
			selectImage(id);
		else {
			renderNav();
			notice("הקובץ נטען. השינויים החדשים בטיוטה נשמרו");
		}
	} catch {
		notice("לא ניתן לטעון את הקובץ כרגע. הטיוטה נשמרה", true);
	}
}
async function refresh() {
	try {
		const response = await fetch("/api/catalog");
		if (!response.ok) throw new Error();
		const next = await response.json();
		find("#connection").textContent = "התיקייה מתעדכנת אוטומטית";
		if (!catalog) {
			catalog = next;
			let requested;
			try {
				requested = decodeURIComponent(location.hash.slice(1));
			} catch {
				/* Ignore an invalid deep link. */
			}
			const entry = catalog.images.find((item) => item.id === requested);
			selectChapter(entry?.perek_id ?? catalog.from, entry?.id);
			return;
		}
		const previousPrimary = catalog.primary?.revision ?? catalog.primary?.error;
		const previousReadingUnits = JSON.stringify(catalog.readingUnits);
		const previous = image(),
			previousIds = chapterImages()
				.map((entry) => entry.id)
				.join("|");
		catalog = next;
		const primaryChanged =
			previousPrimary !== (catalog.primary?.revision ?? catalog.primary?.error);
		renderNav();
		if (primaryChanged) renderGallery();
		if (
			previousReadingUnits !== JSON.stringify(catalog.readingUnits) ||
			previousPrimary !==
				(catalog.primary?.revision ?? catalog.primary?.error) ||
			previous?.eligiblePrimaryScopes?.join() !==
				image()?.eligiblePrimaryScopes?.join()
		)
			renderPrimaries();
		if (
			!dirty &&
			!saving &&
			(image()?.revision !== previous?.revision || !selectedId || !image())
		) {
			selectChapter(selectedChapter, selectedId);
		} else if (
			previousIds !==
			chapterImages()
				.map((entry) => entry.id)
				.join("|")
		) {
			renderGallery();
			const count = find(".section-head p");
			if (count) count.textContent = `${chapterImages().length} תמונות בפרק`;
		}
	} catch {
		find("#connection").textContent = "אין חיבור לעורך המקומי. מנסה שוב...";
		if (!catalog)
			notice("העורך המקומי אינו זמין. יש להשאיר את השרת פועל ולרענן", true);
	}
}
find("#search").addEventListener("input", (event) => {
	query = event.target.value.toLocaleLowerCase().trim();
	if (catalog) selectChapter(selectedChapter, chapterImages()[0]?.id);
});
window.addEventListener("keydown", (event) => {
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
		event.preventDefault();
		save();
	}
});
window.addEventListener("beforeunload", (event) => {
	if (saving) {
		event.preventDefault();
		event.returnValue = "";
	}
});
await refresh();
setInterval(refresh, 5000);
