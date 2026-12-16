import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const credentialFile = "api-signing-key.txt";

/** Returns packaged credential copies without following directory symlinks. */
export function findPackagedCredentials(roots) {
	const matches = [];
	const visit = (directory) => {
		let entries;
		try {
			entries = readdirSync(directory, { withFileTypes: true });
		} catch (error) {
			if (error?.code === "ENOENT") return;
			throw error;
		}
		for (const entry of entries) {
			const path = join(directory, entry.name);
			if (entry.isDirectory()) {
				visit(path);
			} else if (
				(entry.isFile() || entry.isSymbolicLink()) &&
				entry.name === credentialFile
			) {
				matches.push(path);
			}
		}
	};
	for (const root of roots) {
		visit(root);
	}
	return matches.sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const roots = process.argv.slice(2);
	if (roots.length === 0) {
		console.error(
			"usage: node assert-no-packaged-credential.mjs <intermediate-root>...",
		);
		process.exit(2);
	}
	const matches = findPackagedCredentials(roots);
	if (matches.length > 0) {
		console.error(
			"Packaged API signing credential intermediates must not enter the shared cache:",
		);
		for (const match of matches) {
			console.error(`  ${match}`);
		}
		process.exit(1);
	}
	console.log(
		`No packaged API signing credential intermediates under ${roots.join(", ")}`,
	);
}
