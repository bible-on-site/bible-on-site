export function toggleBold(text, start, end) {
	const selected = text.slice(start, end);
	if (!selected) return { text, start, end };
	if (
		selected.startsWith("**") &&
		selected.endsWith("**") &&
		selected.length > 4
	)
		return {
			text: text.slice(0, start) + selected.slice(2, -2) + text.slice(end),
			start,
			end: end - 4,
		};
	if (
		text.slice(start - 2, start) === "**" &&
		text.slice(end, end + 2) === "**"
	)
		return {
			text: text.slice(0, start - 2) + selected + text.slice(end + 2),
			start: start - 2,
			end: end - 2,
		};
	return {
		text: `${text.slice(0, start)}**${selected}**${text.slice(end)}`,
		start: start + 2,
		end: end + 2,
	};
}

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
	return coordinates.map((range, index) => ({ ...previous[index], ...range }));
}
