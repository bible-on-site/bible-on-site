export type ReaderSettingsAnchorBox = {
	left: number;
	top: number;
	bottom: number;
};

export type ReaderSettingsPanelSize = {
	width: number;
	height: number;
};

export type ReaderSettingsViewport = {
	width: number;
	height: number;
};

/**
 * Keep the settings popover attached to its opener without leaving the
 * viewport. Bottom-toolbar openers usually have no room below, so the panel
 * opens upward when that side has more space — the same placement policy as
 * the book download menu.
 */
export function computeReaderSettingsPosition(
	anchor: ReaderSettingsAnchorBox,
	panel: ReaderSettingsPanelSize,
	viewport: ReaderSettingsViewport,
	{ gap = 8, margin = 12 } = {},
): { left: number; top: number; maxHeight: number } {
	const maxLeft = Math.max(margin, viewport.width - panel.width - margin);
	const left = Math.max(margin, Math.min(anchor.left, maxLeft));
	const spaceBelow = viewport.height - anchor.bottom - gap - margin;
	const spaceAbove = anchor.top - gap - margin;
	const openAbove = spaceBelow < panel.height && spaceAbove > spaceBelow;
	const availableHeight = openAbove ? spaceAbove : spaceBelow;
	const maxHeight = Math.max(
		0,
		Math.min(panel.height, availableHeight, viewport.height - margin * 2),
	);
	const height = Math.min(panel.height, maxHeight);
	const preferredTop = openAbove
		? anchor.top - gap - height
		: anchor.bottom + gap;
	const maxTop = Math.max(margin, viewport.height - height - margin);
	const top = Math.max(margin, Math.min(preferredTop, maxTop));
	return { left, top, maxHeight };
}
