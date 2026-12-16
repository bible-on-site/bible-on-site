const compareKeys = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Serialize JSON-compatible values with sorted object keys.
 * Standalone devops entry points cannot assume package dependencies exist. */
export default function stableStringify(value) {
	const seen = new Set();
	const serialize = (node) => {
		if (node && typeof node.toJSON === "function")
			return serialize(node.toJSON());
		if (node === undefined) return undefined;
		if (typeof node === "number")
			return Number.isFinite(node) ? String(node) : "null";
		if (typeof node !== "object" || node === null) return JSON.stringify(node);
		if (seen.has(node))
			throw new TypeError("Converting circular structure to JSON");
		seen.add(node);
		try {
			if (Array.isArray(node))
				return `[${node.map((item) => serialize(item) ?? "null").join(",")}]`;
			return `{${Object.entries(node)
				.filter(([, item]) => item !== undefined)
				.sort(([a], [b]) => compareKeys(a, b))
				.map(([key, item]) => `${JSON.stringify(key)}:${serialize(item)}`)
				.join(",")}}`;
		} finally {
			seen.delete(node);
		}
	};
	return serialize(value);
}
