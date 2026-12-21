/** Derive editor targets from the same canonical corpus/weekly source as the readers. */
export function deriveReadingImageUnits(books, weekly, number = String) {
	const targets = [],
		bookStarts = new Map();
	let masoraId = 0;
	for (const book of books) {
		const parts = book.additionals ?? [book],
			chapters = parts.flatMap((part) =>
				part.perakim.map((perek, index) => ({
					id: part.perekFrom + index,
					perek,
				})),
			);
		bookStarts.set(book.name, parts[0].perekFrom);
		let start = { perekId: chapters[0].id, pasuk: 1 },
			order = 0;
		const emit = (end) => {
			order++;
			masoraId++;
			targets.push({
				division: "masora",
				unitId: masoraId,
				heading: `${book.name} פרשה ${number(order)}`,
				ranges: [{ start, end }],
			});
		};
		for (const [chapterIndex, { id, perek }] of chapters.entries()) {
			const part = parts.find(
				(part) => id >= part.perekFrom && id <= part.perekTo,
			);
			const label = `${part.name ?? book.name} ${number(id - part.perekFrom + 1)}`;
			targets.push({
				division: "perek",
				unitId: id,
				heading: label,
				ranges: [
					{
						start: { perekId: id, pasuk: 1 },
						end: { perekId: id, pasuk: perek.pesukim.length },
					},
				],
			});
			for (const [verseIndex, verse] of perek.pesukim.entries())
				for (const [segmentIndex, segment] of verse.segments.entries()) {
					if (!["ptuha", "stuma"].includes(segment.type)) continue;
					emit({ perekId: id, pasuk: verseIndex + 1, segmentIndex });
					if (segmentIndex + 1 < verse.segments.length)
						start = {
							perekId: id,
							pasuk: verseIndex + 1,
							segmentIndex: segmentIndex + 1,
						};
					else if (verseIndex + 1 < perek.pesukim.length)
						start = { perekId: id, pasuk: verseIndex + 2 };
					else if (chapters[chapterIndex + 1])
						start = { perekId: chapters[chapterIndex + 1].id, pasuk: 1 };
					else throw new Error("Canonical break after a sefer's final verse");
				}
		}
		const last = chapters.at(-1);
		emit({ perekId: last.id, pasuk: last.perek.pesukim.length });
	}
	for (const [index, unit] of (weekly?.units ?? []).entries()) {
		const offset = bookStarts.get(unit.sefer) - 1;
		if (!Number.isInteger(offset))
			throw new Error("Unknown weekly parasha sefer");
		targets.push({
			division: "parasha",
			unitId: index + 1,
			heading: `פרשת ${unit.name}`,
			ranges: [
				{
					start: {
						perekId: offset + unit.start.perek,
						pasuk: unit.start.pasuk,
					},
					end: { perekId: offset + unit.end.perek, pasuk: unit.end.pasuk },
				},
			],
		});
	}
	return targets;
}

export function imageMatchesReadingTarget(image, target) {
	if (image.error || image.issues?.length) return false;
	if (target.division === "perek") return image.perek_id === target.unitId;
	return (image.editorial?.verse_ranges ?? []).some((range) =>
		target.ranges.some(
			({ start, end }) =>
				range.perek_id >= start.perekId &&
				range.perek_id <= end.perekId &&
				range.pasuk_to >=
					(range.perek_id === start.perekId ? start.pasuk : 1) &&
				range.pasuk_from <=
					(range.perek_id === end.perekId
						? end.pasuk
						: Number.MAX_SAFE_INTEGER),
		),
	);
}
