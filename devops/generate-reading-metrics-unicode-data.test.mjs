import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("checked-in reading-metrics Unicode tables match their generator", () => {
	const devopsDirectory = dirname(fileURLToPath(import.meta.url));
	execFileSync(
		process.execPath,
		[
			join(devopsDirectory, "generate-reading-metrics-unicode-data.mjs"),
			"--check",
		],
		{ cwd: devopsDirectory, stdio: "pipe" },
	);
});
