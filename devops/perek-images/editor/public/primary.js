function element(tag, text, className) {
	const node = document.createElement(tag);
	node.textContent = text ?? "";
	if (className) node.className = className;
	return node;
}

export function mergeReadingUnits(existing = [], incoming = []) {
	const units = new Map(
		existing.map((unit) => [`${unit.division}:${unit.unitId}`, unit]),
	);
	for (const unit of incoming)
		units.set(`${unit.division}:${unit.unitId}`, unit);
	return [...units.values()];
}

export function primaryTargets(catalog, image) {
	return (catalog.readingUnits ?? []).filter(
		(target) =>
			image.eligiblePrimaryScopes?.includes(
				`${target.division}:${target.unitId}`,
			) ||
			catalog.primary?.selections.some(
				(choice) =>
					choice.division === target.division &&
					choice.unit_id === target.unitId &&
					choice.image_id === image.id,
			),
	);
}

export function renderPrimaryPanel(panel, { catalog, image, busy, onSelect }) {
	panel.replaceChildren(
		element("h4", "תמונה ראשית"),
		element(
			"p",
			"בחירה נפרדת לכל פרק או פרשה, עבור JSON-LD ותצוגות מקדימות. סדר התמונות נשאר כפי שהוא.",
			"hint",
		),
	);
	if (catalog.primary?.error) {
		panel.append(element("p", catalog.primary.error, "inline-error"));
		return;
	}
	const targets = primaryTargets(catalog, image);
	if (!targets.length) {
		panel.append(
			element(
				"p",
				"יש לשמור פרטים וטווחי פסוקים תקינים לפני בחירה בתמונה ראשית.",
				"hint",
			),
		);
		return;
	}
	for (const [division, label] of [
		["perek", "פרק"],
		["parasha", "פרשת השבוע"],
		["masora", "חלוקת המסורה"],
	]) {
		const applicable = targets.filter((target) => target.division === division);
		if (!applicable.length) continue;
		const group = element(
			division === "masora" ? "details" : "div",
			null,
			"primary-group",
		);
		group.append(element(division === "masora" ? "summary" : "h5", label));
		for (const target of applicable) {
			const choice = catalog.primary?.selections.find(
				(choice) =>
					choice.division === division && choice.unit_id === target.unitId,
			);
			const selected = choice?.image_id === image.id;
			const eligible = image.eligiblePrimaryScopes?.includes(
				`${division}:${target.unitId}`,
			);
			const row = element("div", null, "primary-row");
			row.append(element("span", target.heading));
			const button = element(
				"button",
				selected ? "ראשית ✓" : "בחירה כראשית",
				selected ? "primary-selected" : "",
			);
			button.type = "button";
			button.disabled = busy;
			button.setAttribute(
				"aria-label",
				`${selected ? "ביטול בחירה ראשית" : "בחירה כראשית"}: ${target.heading}`,
			);
			button.onclick = () => onSelect(target, selected ? null : image.id);
			row.append(button);
			group.append(row);
			if (selected && !eligible)
				group.append(
					element(
						"p",
						"טווחי הפסוקים השתנו. אפשר לבטל את הבחירה או לבחור תמונה מתאימה אחרת.",
						"hint",
					),
				);
		}
		panel.append(group);
	}
	panel.append(
		element(
			"p",
			"הבחירה נשמרת בנפרד ובאופן מקומי. היא מתייחסת לטווחי הפסוקים שכבר נשמרו. ללא בחירה מפורשת תוצג התמונה המתאימה הראשונה.",
			"hint",
		),
	);
}
