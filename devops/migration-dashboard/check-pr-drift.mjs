import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const NATIVE_APP_DIRS = ["app/", "app-android/", "app-ios/"];
const PROGRESS_PATH = "docs/app/migration/progress.json";

function hasNoImpactReason(body) {
	return body.split(/\r?\n/).some((line) => {
		const match = line.match(
			/^Migration-Dashboard: no-impact(?:[ \t]*—(.*)|[ \t]*\((.*)\))[ \t]*$/,
		);
		return Boolean((match?.[1] ?? match?.[2])?.trim());
	});
}

export function migrationDriftError(paths, body = "") {
	const changesNativeApp = paths.some((path) =>
		NATIVE_APP_DIRS.some((dir) => path.startsWith(dir)),
	);
	if (
		changesNativeApp &&
		!paths.includes(PROGRESS_PATH) &&
		!hasNoImpactReason(body)
	) {
		return `Native app changes must update ${PROGRESS_PATH} or include "Migration-Dashboard: no-impact — <reason>" on its own line in the PR body, with a non-empty explanation.`;
	}
}

if (import.meta.main) {
	const { pull_request: pr } = JSON.parse(
		readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
	);
	const paths = execFileSync(
		"git",
		[
			"diff",
			"--name-only",
			"--no-renames",
			"-z",
			`${pr.base.sha}...${pr.head.sha}`,
			"--",
			...NATIVE_APP_DIRS,
			PROGRESS_PATH,
		],
		{ encoding: "utf8" },
	).split("\0");
	const error = migrationDriftError(paths, pr.body ?? "");
	if (error) {
		console.error(error);
		process.exitCode = 1;
	}
}
