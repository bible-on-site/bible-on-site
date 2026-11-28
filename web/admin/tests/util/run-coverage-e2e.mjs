import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const playwright = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
const args = process.argv.slice(process.argv[2] === "--" ? 3 : 2);
const ci = Boolean(process.env.CI);
const env = ci
	? { ...process.env, TANAHPEDIA_DEV_ACTOR: "local" }
	: process.env;

function run(testArgs, testEnv) {
	const result = spawnSync(
		process.execPath,
		[playwright, "test", ...testArgs],
		{
			env: testEnv,
			stdio: "inherit",
		},
	);
	if (result.error) throw result.error;
	return result.status ?? 1;
}

const coverageStatus = run(args, env);
process.exitCode = coverageStatus;
// Impact discovery only enumerates tests. Actual CI runs already populated the
// disposable fixture and can exercise the reviewer path with a fresh server.
if (coverageStatus === 0 && ci && !args.includes("--list")) {
	process.exitCode = run(["--config", "playwright.reviewer.config.ts"], {
		...env,
		MEASURE_COV: "0",
	});
}
