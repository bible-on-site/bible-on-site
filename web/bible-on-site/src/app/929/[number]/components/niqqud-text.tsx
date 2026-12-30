import type { ReactNode } from "react";

/**
 * Keep the entire word in one shaping run when every instance of a mark
 * wants the same variant. For mixed words split only between base letters,
 * preserving the marks with their bases. A split removes the font's context
 * for double pashta, so both of its verified positions also get ss06.
 */
export function niqqudText(value: string, flags: string): ReactNode {
	if (!flags) return value;
	const letters = [...value.matchAll(/[א-ת]/gu)];
	let enabled = 0;
	let disabled = 0;
	for (const [i, letter] of letters.entries()) {
		const cluster = value.slice(letter.index, letters[i + 1]?.index);
		const mask = Number(flags[i]) || 0;
		const present =
			(cluster.includes("ְ") ? 1 : 0) | (cluster.includes("ּ") ? 2 : 0);
		enabled |= present & mask;
		disabled |= present & ~mask;
	}
	if (!enabled) return value;
	if (!(enabled & disabled)) return <span data-niqqud={enabled}>{value}</span>;

	const runs: ReactNode[] = [];
	let start = 0;
	let mask = Number(flags[0]);
	function appendRun(end: number) {
		const text = value.slice(start, end);
		runs.push(
			mask ? (
				<span key={start} data-niqqud={mask}>
					{text}
				</span>
			) : (
				text
			),
		);
		start = end;
	}
	for (let i = 1; i < letters.length; i++) {
		const next = Number(flags[i]) || 0;
		if (next === mask) continue;
		appendRun(letters[i].index);
		mask = next;
	}
	appendRun(value.length);
	return runs;
}
