const $ = (selector) => document.querySelector(selector);
const escape = (text) =>
	String(text ?? "").replace(
		/[&<>"']/gu,
		(character) =>
			({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
				character
			],
	);
const plain = (text) => text.replace(/\*\*(.+?)\*\*/gsu, "$1");
const size = (text) => [...text].length;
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

function notice(message = "", error = false) {
	const node = $("#notice");
	node.textContent = message;
	node.className = `notice${error ? " error" : ""}`;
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
		localStorage.setItem(draftKey(selectedId), JSON.stringify(draft));
	} catch {
		notice(
			"הדפדפן אינו שומר טיוטות. יש לשמור את השינויים לקובץ לפני סגירת העמוד",
			true,
		);
	}
}
function renderNav() {
	const visible = catalog.chapters.filter(
		(entry) => entry.id >= catalog.from && entry.id <= catalog.to,
	);
	$("#collection").textContent =
		`${chapter(catalog.from)?.label} - ${chapter(catalog.to)?.label}`;
	$("#totals").textContent =
		`${visible.length} פרקים · ${catalog.images.length} תמונות`;
	$("#chapters").innerHTML = visible
		.map((entry) => {
			const entries = catalog.images.filter(
				(item) => item.perek_id === entry.id && matching(item),
			);
			const ready =
				entries.length &&
				entries.every((item) => !item.error && !item.issues.length);
			return `<button type="button" class="chapter ${selectedChapter === entry.id ? "active" : ""}" data-chapter="${entry.id}" ${selectedChapter === entry.id ? 'aria-current="true"' : ""}><i class="dot ${ready ? "ready" : ""}"></i><span class="chapter-name">${escape(entry.label)} <small> / ${entry.id}</small></span><span class="chapter-count">${entries.length}</span></button>`;
		})
		.join("");
	$("#chapters")
		.querySelectorAll("button")
		.forEach((button) =>
			button.addEventListener("click", () =>
				selectChapter(Number(button.dataset.chapter)),
			),
		);
}
function renderGallery() {
	const gallery = $("#gallery");
	if (!gallery) return;
	gallery.innerHTML = chapterImages()
		.map(
			(entry, index) =>
				`<button type="button" class="thumb ${entry.id === selectedId ? "selected" : ""}" data-id="${escape(entry.id)}" aria-label="תמונה ${index + 1}: ${escape(entry.editorial?.alt_text || entry.slug)}" ${entry.id === selectedId ? 'aria-pressed="true"' : 'aria-pressed="false"'} title="${escape(entry.editorial?.caption || entry.slug)}">${entry.preview ? `<img src="${escape(entry.preview)}" alt="" loading="lazy">` : "<span>אין תצוגה מקדימה</span>"}${hasDraft(entry.id) ? '<i class="draft-badge" title="טיוטה"></i>' : ""}<small>${index + 1} / ${escape(entry.slug)}</small></button>`,
		)
		.join("");
	gallery
		.querySelectorAll("button")
		.forEach((button) =>
			button.addEventListener("click", () => selectImage(button.dataset.id)),
		);
}
function selectChapter(id, preferredId) {
	selectedChapter = id;
	const entries = chapterImages();
	selectedId =
		entries.find((entry) => entry.id === preferredId)?.id ?? entries[0]?.id;
	const current = image();
	const saved = current ? storedDraft(current.id) : null;
	const metadata = current?.editorial ?? {};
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
	return `<div class="range-row" data-range="${index}"><label>פרק<select data-range-field="perek_id" aria-label="פרק בטווח ${index + 1}">${catalog.chapters.map((entry) => `<option value="${entry.id}" ${range.perek_id === entry.id ? "selected" : ""}>${escape(entry.label)}</option>`).join("")}</select></label><label>מפסוק<input type="number" min="1" max="${chapter(range.perek_id)?.verse_count ?? 176}" step="1" data-range-field="pasuk_from" value="${escape(range.pasuk_from)}" aria-label="מפסוק בטווח ${index + 1}" required></label><label>עד פסוק<input type="number" min="1" max="${chapter(range.perek_id)?.verse_count ?? 176}" step="1" data-range-field="pasuk_to" value="${escape(range.pasuk_to)}" aria-label="עד פסוק בטווח ${index + 1}" required></label><button type="button" data-remove="${index}" aria-label="הסרת טווח ${index + 1}">×</button></div>`;
}
function renderWorkspace() {
	const entries = chapterImages(),
		current = image(),
		active = chapter(selectedChapter);
	$("#workspace").innerHTML =
		`<div class="section-head"><div><span class="eyebrow">פרטי התמונה / פרק ${selectedChapter}</span><h2>${escape(active?.label)}</h2><p>${entries.length} תמונות בפרק${query ? " לפי החיפוש" : ""}</p></div><div class="arrows"><button type="button" id="previous" aria-label="הפרק הקודם" ${selectedChapter <= catalog.from ? "disabled" : ""}>→</button><button type="button" id="next" aria-label="הפרק הבא" ${selectedChapter >= catalog.to ? "disabled" : ""}>←</button></div></div><div id="gallery" class="gallery" aria-label="תמונות בפרק"></div><div id="editor"></div>`;
	$("#previous").onclick = () => selectChapter(selectedChapter - 1);
	$("#next").onclick = () => selectChapter(selectedChapter + 1);
	renderGallery();
	if (!current) {
		$("#editor").innerHTML =
			'<div class="empty"><h2>אין תמונות להצגה</h2><p>תמונות חדשות בתיקייה יופיעו כאן אוטומטית.</p></div>';
		return;
	}
	if (current.error) {
		$("#editor").innerHTML =
			`<div class="empty"><h2>לא ניתן לערוך את הקובץ</h2><p>${escape(current.error)}</p><p dir="ltr">${escape(current.slug)}</p></div>`;
		return;
	}
	const metadata = draft.editorial;
	const caption = metadata.caption_markdown || metadata.caption || "";
	$("#editor").innerHTML =
		`<div class="editor-grid"><div class="visual"><p class="slug">${escape(current.slug)}</p><div class="image-wrap">${current.preview ? `<img class="hero" src="${escape(current.preview)}" alt="${escape(metadata.alt_text)}">` : '<div class="empty">אין תמונה זמינה</div>'}</div><div class="image-meta"><span dir="ltr">${escape(current.dimensions ?? "מקור")} ${current.variants ? `· ${current.variants} קבצים` : ""}</span>${current.preview ? `<a href="${escape(current.preview)}" target="_blank" rel="noopener">פתיחת התמונה בגודל מלא ↗</a>` : ""}</div><div class="preview"><span class="eyebrow">תצוגה מקדימה של הכיתוב</span><p id="caption-preview" class="preview-caption"></p><p id="description-preview" class="preview-description"></p><div id="range-tags" class="range-tags"></div></div></div><form id="metadata-form" class="form"><div class="form-heading"><h3>פרטי התמונה</h3><span class="save-state" id="save-state"></span></div><div class="field"><div class="label-row"><label for="caption">כיתוב מתחת לתמונה *</label><button type="button" class="quiet" id="bold">הדגשה <b>B</b></button></div><textarea id="caption" name="caption" rows="4" required>${escape(caption)}</textarea><p class="hint">אפשר להדגיש מילים עם **שתי כוכביות**. הניקוד והטעמים נשמרים כפי שהוזנו.</p></div><div class="field"><div class="label-row"><label for="description">תיאור</label><span id="description-count" class="counter"></span></div><label class="check"><input type="checkbox" id="linked" ${draft.linked ? "checked" : ""}> התיאור זהה לכיתוב</label><textarea id="description" rows="3" ${draft.linked ? "disabled" : ""}>${escape(metadata.description ?? "")}</textarea></div><div class="field"><div class="label-row"><label for="alt">טקסט חלופי *</label><span id="alt-count" class="counter"></span></div><textarea id="alt" rows="3" required>${escape(metadata.alt_text ?? "")}</textarea><p class="hint">תיאור של מה שרואים בתמונה, עבור קוראי מסך.</p></div><div class="field"><div class="label-row"><label for="credit">קרדיט</label><span id="credit-count" class="counter"></span></div><input id="credit" type="text" value="${escape(metadata.credit ?? "")}"></div><div class="ranges"><h4>טווחי פסוקים *</h4><p class="hint">אפשר להוסיף כמה טווחים, גם בפרקים שונים. המספרים כוללים את הפסוק הראשון והאחרון.</p><div id="range-rows"></div><button type="button" class="add-range" id="add-range">+ הוספת טווח</button><details><summary>הצגת הפסוקים שסומנו</summary><div id="verse-box" class="verse-box"></div></details></div><div id="form-error" class="inline-error" role="alert"></div><div class="actions"><button type="submit" id="save" class="primary">שמירת הפרטים</button><button type="button" id="discard" class="quiet">טעינה מהקובץ</button></div><p class="save-help">שמירה מקומית עם גיבוי. הפרסום לאתר ייעשה בנפרד.</p></form></div>`;
	renderRanges();
	$("#metadata-form").addEventListener("input", changed);
	$("#metadata-form").addEventListener("submit", save);
	$("#linked").addEventListener("change", () => {
		$("#description").disabled = $("#linked").checked;
		changed();
	});
	$("#add-range").onclick = () => {
		draft.editorial.verse_ranges ??= [];
		draft.editorial.verse_ranges.push({
			perek_id: selectedChapter,
			pasuk_from: 1,
			pasuk_to: 1,
		});
		renderRanges();
		changed();
	};
	$("#bold").onclick = () => {
		const field = $("#caption"),
			start = field.selectionStart,
			end = field.selectionEnd;
		field.setRangeText(
			`**${field.value.slice(start, end)}**`,
			start,
			end,
			"select",
		);
		field.focus();
		changed();
	};
	$("#discard").onclick = discard;
	updatePreview();
	if (dirty) notice("הטיוטה המקומית שוחזרה. יש לשמור כדי לעדכן את הקובץ");
}
function renderRanges() {
	$("#range-rows").innerHTML = (draft.editorial.verse_ranges ?? [])
		.map(rangeRow)
		.join("");
	$("#range-rows")
		.querySelectorAll("[data-remove]")
		.forEach((button) => {
			button.onclick = () => {
				draft.editorial.verse_ranges.splice(Number(button.dataset.remove), 1);
				renderRanges();
				changed();
			};
		});
}
function readForm() {
	const caption = $("#caption").value;
	draft.linked = $("#linked").checked;
	draft.editorial = {
		...draft.editorial,
		caption: plain(caption),
		caption_markdown: caption === plain(caption) ? null : caption,
		description: draft.linked ? plain(caption) : $("#description").value,
		alt_text: $("#alt").value,
		credit: $("#credit").value || null,
		verse_ranges: [...document.querySelectorAll("[data-range]")].map((row) =>
			Object.fromEntries(
				[...row.querySelectorAll("[data-range-field]")].map((field) => [
					field.dataset.rangeField,
					Number(field.value),
				]),
			),
		),
	};
	if (draft.linked) $("#description").value = draft.editorial.description;
}
function changed() {
	readForm();
	dirty = true;
	persistDraft();
	$("#form-error").textContent = "";
	updatePreview();
}
function updatePreview() {
	if (!$("#caption-preview")) return;
	const metadata = draft.editorial;
	$("#caption-preview").replaceChildren();
	const text = metadata.caption_markdown || metadata.caption || "";
	for (const [index, part] of text.split(/\*\*(.+?)\*\*/gsu).entries()) {
		if (index % 2) {
			const bold = document.createElement("strong");
			bold.textContent = part;
			$("#caption-preview").append(bold);
		} else $("#caption-preview").append(document.createTextNode(part));
	}
	$("#description-preview").textContent = draft.linked
		? ""
		: (metadata.description ?? "");
	const hero = $(".hero");
	if (hero) hero.alt = metadata.alt_text ?? "";
	$("#range-tags").replaceChildren();
	for (const range of metadata.verse_ranges ?? []) {
		const tag = document.createElement("span");
		tag.textContent = reference(range);
		$("#range-tags").append(tag);
	}
	for (const [field, max] of [
		["description", 500],
		["alt", 500],
		["credit", 255],
	]) {
		const value = field === "alt" ? metadata.alt_text : metadata[field];
		const counter = $(`#${field}-count`);
		counter.textContent = `${size(value ?? "")} / ${max}`;
		counter.className = `counter${size(value ?? "") > max ? " over" : ""}`;
	}
	$("#save-state").textContent = dirty
		? "טיוטה מקומית · טרם נשמר לקובץ"
		: "פרטי הקובץ";
	$("#save").disabled = saving;
	$("#save").textContent = saving ? "שומר..." : "שמירת הפרטים";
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
		if (request !== verseRequest || !$("#verse-box")) return;
		$("#verse-box").replaceChildren();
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
			$("#verse-box").append(label, paragraph);
		}
	} catch {
		/* The editor remains usable if the optional verse preview cannot load. */
	}
}
async function save(event) {
	event?.preventDefault();
	if (saving || !$("#metadata-form")) return;
	if (!$("#metadata-form").reportValidity()) return;
	readForm();
	dirty = true;
	persistDraft();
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
		catalog.images = catalog.images.map((entry) =>
			entry.id === id ? data : entry,
		);
		if (id === selectedId && JSON.stringify(draft) === sent) {
			dirty = false;
			draft.revision = data.revision;
			try {
				localStorage.removeItem(draftKey(id));
			} catch {
				/* Already saved to disk. */
			}
		} else if (id === selectedId) {
			draft.revision = data.revision;
			persistDraft();
		} else {
			const queued = storedDraft(id);
			if (JSON.stringify(queued) === sent) {
				try {
					localStorage.removeItem(draftKey(id));
				} catch {
					/* Already saved to disk. */
				}
			} else if (queued) {
				queued.revision = data.revision;
				try {
					localStorage.setItem(draftKey(id), JSON.stringify(queued));
				} catch {
					/* Existing draft remains. */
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
		if (id === selectedId) $("#form-error").textContent = error.message;
	} finally {
		saving = false;
		updatePreview();
	}
}
async function discard() {
	if (
		dirty &&
		!window.confirm("לטעון את הפרטים מהקובץ? השינויים בטיוטה הנוכחית יימחקו.")
	)
		return;
	try {
		const response = await fetch("/api/catalog");
		if (!response.ok) throw new Error();
		catalog = await response.json();
		localStorage.removeItem(draftKey(selectedId));
		selectImage(selectedId);
	} catch {
		notice("לא ניתן לטעון את הקובץ כרגע. הטיוטה נשמרה", true);
	}
}
async function refresh() {
	try {
		const response = await fetch("/api/catalog");
		if (!response.ok) throw new Error();
		const next = await response.json();
		$("#connection").textContent = "התיקייה מתעדכנת אוטומטית";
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
		const previous = image(),
			previousIds = chapterImages()
				.map((entry) => entry.id)
				.join("|");
		catalog = next;
		renderNav();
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
			const count = $(".section-head p");
			if (count) count.textContent = `${chapterImages().length} תמונות בפרק`;
		}
	} catch {
		$("#connection").textContent = "אין חיבור לעורך המקומי. מנסה שוב...";
		if (!catalog)
			notice("העורך המקומי אינו זמין. יש להשאיר את השרת פועל ולרענן", true);
	}
}
$("#search").addEventListener("input", (event) => {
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
