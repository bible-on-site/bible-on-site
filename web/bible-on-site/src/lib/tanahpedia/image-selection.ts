import type { PediaImageLink } from "./types";

/** The selected image link of a scope: its explicit primary row, else the
 * first image the public gallery displays. */
export function selectedPediaImageLink(
	links: PediaImageLink[],
	ownerId?: string,
): PediaImageLink | null {
	const scoped =
		ownerId === undefined
			? links
			: links.filter((link) => link.ownerId === ownerId);
	return scoped.find((link) => link.isPrimary) ?? scoped[0] ?? null;
}
