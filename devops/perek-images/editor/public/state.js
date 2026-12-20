function parseCaption(text) {
	const markers = new Set(),
		rawBold = Array(text.length).fill(false);
	for (const match of text.matchAll(/\*\*(.+?)\*\*/gsu)) {
		const left = match.index,
			right = left + match[0].length;
		for (const index of [left, left + 1, right - 2, right - 1])
			markers.add(index);
		rawBold.fill(true, left + 2, right - 2);
	}
	let plain = "";
	const bold = [],
		offsets = [];
	for (let index = 0; index < text.length; index++) {
		offsets[index] = plain.length;
		if (!markers.has(index)) {
			plain += text[index];
			bold.push(rawBold[index]);
		}
	}
	offsets[text.length] = plain.length;
	// The legacy PMD parser mistakes returned object literals for lone blocks.
	const parsed = { plain, bold, offsets };
	return parsed;
}

export const toggleBold = (text, start, end) => {
	const unchanged = { text, start, end };
	if (start === end) return unchanged;
	const { plain, bold, offsets } = parseCaption(text);
	const first = offsets[start],
		last = offsets[end];
	if (first === last) return unchanged;
	const remove = bold.slice(first, last).every(Boolean);
	bold.fill(!remove, first, last);
	let output = "",
		active = false;
	const starts = [],
		ends = [];
	for (let index = 0; index < plain.length; index++) {
		if (bold[index] !== active) {
			output += "**";
			active = bold[index];
		}
		starts[index] = output.length;
		output += plain[index];
		ends[index + 1] = output.length;
	}
	if (active) output += "**";
	const checked = parseCaption(output);
	if (
		checked.plain !== plain ||
		checked.bold.some((value, index) => value !== bold[index])
	) {
		unchanged.warning =
			"לא ניתן להדגיש את הבחירה בלי לשנות כוכביות בטקסט. יש לבחור מילים בלבד";
		return unchanged;
	}
	const formatted = { text: output, start: starts[first], end: ends[last] };
	return formatted;
};

// Compare the exact stored recovery record, not a revision from another tab.
export function clearMatchingDraft(storage, key, expected) {
	if (storage.getItem(key) !== expected) return false;
	storage.removeItem(key);
	return true;
}
export function replaceMatchingDraft(storage, key, expected, next) {
	if (storage.getItem(key) !== expected) return false;
	storage.setItem(key, next);
	return true;
}
export function editedRanges(previous, coordinates) {
	// Keep extension keys as data properties, including a literal __proto__ key.
	return coordinates.map((range, index) =>
		Object.fromEntries(
			Object.entries(previous[index] || {}).concat(Object.entries(range)),
		),
	);
}
