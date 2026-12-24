export function resolveBunCommand(
	platform?: string,
	lookup?: (command: string) => { stdout?: string | null },
	fileExists?: (path: string) => boolean,
): string;
