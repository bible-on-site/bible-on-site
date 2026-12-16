export function record(
	value: unknown,
	field = "input",
): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error(`${field}: object required`);
	return value as Record<string, unknown>;
}
