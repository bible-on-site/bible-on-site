import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const archivePath = "/tmp/sefaria-mongo-image.tar";
const attempts = 5;

class ReportedFailure extends Error {}

function statusOf(result) {
	if (result.error) throw result.error;
	return result.status ?? 1;
}

/**
 * Pull the registry image with the CI retry policy, or load the artifact image
 * produced in the same run when merge-queue registry publication is unavailable.
 */
export async function pullSefariaMongoImage({
	env = process.env,
	spawn = spawnSync,
	wait = pause,
	remove = rmSync,
} = {}) {
	const invoke = (command, args, input) =>
		statusOf(
			spawn(command, args, {
				env,
				input,
				stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
			}),
		);
	const checked = (command, args) => {
		if (invoke(command, args) !== 0) throw new ReportedFailure();
	};

	if (
		env.IS_SEFARIA_MONGO_AVAILABLE !== "true" &&
		env.CAN_PUBLISH_SEFARIA_MONGO !== "true"
	) {
		checked("gh", [
			"run",
			"download",
			env.GITHUB_RUN_ID ?? "",
			"-n",
			env.SEFARIA_MONGO_IMAGE_ARTIFACT_NAME ?? "",
			"-D",
			"/tmp",
		]);
		checked("docker", ["load", "--input", archivePath]);
		remove(archivePath, { force: true });
	} else {
		let pulled = false;
		for (let attempt = 1; attempt <= attempts; attempt++) {
			const login = invoke("docker", [
				"login",
				"ghcr.io",
				"-u",
				env.GITHUB_ACTOR ?? "",
				"--password-stdin",
			], `${env.GH_TOKEN ?? ""}\n`);
			const pull =
				login === 0
					? invoke("docker", ["pull", env.SEFARIA_MONGO_IMAGE ?? ""])
					: 1;
			if (pull === 0) {
				pulled = true;
				break;
			}
			if (attempt === attempts) break;
			const retryDelay = attempt * 5;
			console.log(
				`::warning::docker login/pull failed on attempt ${attempt}/5; retrying in ${retryDelay}s`,
			);
			await wait(retryDelay * 1000);
		}
		if (!pulled) {
			console.log(
				`::error::Failed to pull ${env.SEFARIA_MONGO_IMAGE ?? ""} after 5 attempts`,
			);
			throw new ReportedFailure();
		}
	}
	checked("df", ["-h", "/"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		await pullSefariaMongoImage();
	} catch (error) {
		if (!(error instanceof ReportedFailure)) {
			console.error(error instanceof Error ? error.message : error);
		}
		process.exitCode = 1;
	}
}
