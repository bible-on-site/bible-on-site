import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ARTIFACT_NAME = "PR context";
export const MAX_BODY_LENGTH = 55_000;
const API_VERSION = "2026-03-10";
const REPOSITORY_PART_PATTERN = /^[A-Za-z0-9_.-]+$/;
const RUN_ID_PATTERN = /^\d+$/;

const ENTITY_ESCAPES = new Map(
	Object.entries({
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		"\\": "&#92;",
		"`": "&#96;",
		"*": "&#42;",
		_: "&#95;",
		"[": "&#91;",
		"]": "&#93;",
		"(": "&#40;",
		")": "&#41;",
		"!": "&#33;",
		"|": "&#124;",
		":": "&#58;",
	}),
);

export function inert(value) {
	const normalized = String(value)
		.replace(/[\r\n]+/g, " ")
		// Control and directional-formatting characters have no meaning in the
		// rendered report and can otherwise alter terminal or Markdown presentation.
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ");
	return Array.from(
		normalized,
		(character) => ENTITY_ESCAPES.get(character) ?? character,
	).join("");
}

function text(value) {
	return inert(value);
}

function short(value) {
	return (value ?? "").slice(0, 7);
}

function count(value, fallback = 0) {
	return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

export function truncateArtifactBody(body, maximum = MAX_BODY_LENGTH) {
	if (!Number.isSafeInteger(maximum) || maximum < 100)
		throw new Error("Invalid artifact body length limit");
	const suffix = "\n\nArtifact truncated to stay within publish limits.\n";
	if (body.length <= maximum) return body;
	return `${body.slice(0, maximum - suffix.length).trimEnd()}${suffix}`;
}

function pullIdentity(pullRequest) {
	const head = pullRequest?.head ?? {};
	const base = pullRequest?.base ?? {};
	return [head.ref, head.sha, base.ref, base.sha];
}

function samePullIdentity(left, right) {
	const leftIdentity = pullIdentity(left);
	const rightIdentity = pullIdentity(right);
	return leftIdentity.every(
		(value, index) => value === rightIdentity[index],
	);
}

export function validateRepository(repository) {
	if (
		typeof repository !== "string" ||
		repository.split("/").length !== 2 ||
		!repository
			.split("/")
			.every((part) => REPOSITORY_PART_PATTERN.test(part))
	)
		throw new Error("GITHUB_REPOSITORY must be an owner/repository pair");
	return repository;
}

export function validatePullNumber(value) {
	const pullNumber = Number(value);
	if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0)
		throw new Error("PR_NUMBER must be a positive integer");
	return pullNumber;
}

function isLowercaseHexadecimal(value) {
	for (let index = 0; index < value.length; index += 1) {
		const code = value.charCodeAt(index);
		const digit = code >= 48 && code <= 57;
		const lowercaseHexadecimal = code >= 97 && code <= 102;
		if (!digit && !lowercaseHexadecimal) return false;
	}
	return true;
}

function isCommitOid(value) {
	return (
		typeof value === "string" &&
		(value.length === 40 || value.length === 64) &&
		isLowercaseHexadecimal(value)
	);
}

export function validateCommitOid(value, name = "HEAD_SHA") {
	if (!isCommitOid(value))
		throw new Error(`${name} must be a lowercase hexadecimal commit object ID`);
	return value;
}

export function validateRunId(value) {
	const textValue = String(value ?? "");
	if (!RUN_ID_PATTERN.test(textValue))
		throw new Error("GITHUB_RUN_ID must be a decimal run ID");
	return textValue;
}

export function buildRunUrl({ serverUrl, repository, runId }) {
	validateRepository(repository);
	validateRunId(runId);
	const base = new URL(serverUrl);
	if (base.protocol !== "https:" || base.pathname !== "/" || base.search || base.hash)
		throw new Error("GITHUB_SERVER_URL must be an HTTPS origin");
	return `${base.origin}/${repository}/actions/runs/${runId}`;
}

export function formatUtc(date) {
	if (!(date instanceof Date) || Number.isNaN(date.getTime()))
		throw new Error("Artifact generation time must be a valid Date");
	return date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

export function renderContext({
	pull,
	files,
	headSha,
	runUrl,
	eventAction,
	actor,
	generatedAt,
}) {
	validateCommitOid(headSha);
	if (!pull || typeof pull !== "object")
		throw new Error("Pull request metadata is missing");
	if (!Array.isArray(files)) throw new Error("Changed files must be an array");

	const displayedFileCount = Math.min(files.length, 200);
	const rows = files.slice(0, displayedFileCount).map((item) => {
		let filename = item?.filename ?? "";
		const previous = item?.previous_filename;
		if (previous && previous !== filename)
			filename = `${previous} -> ${filename}`;
		return `| ${text(item?.status ?? "")} | ${text(filename)} | +${count(item?.additions)} / -${count(item?.deletions)} |`;
	});
	if (rows.length === 0) rows.push("| none | No changed files returned |  |");

	const mergeable = pull.mergeable;
	let mergeText =
		mergeable === null || mergeable === undefined
			? "unknown"
			: mergeable
				? "no conflicts reported"
				: "conflicts reported";
	if (pull.mergeable_state) mergeText += ` (${pull.mergeable_state})`;

	const base = pull.base ?? {};
	const head = pull.head ?? {};
	const user = pull.user ?? {};
	const lines = [
		"# PR context",
		"",
		`Generated \`${formatUtc(generatedAt)}\` for commit \`${headSha}\` by [this workflow run](${runUrl}).`,
		"",
		"## Pull request",
		"",
		`- Title: ${text(pull.title ?? "")}`,
		`- Author: @${text(user.login ?? "unknown")}`,
		`- Base: ${text(base.ref ?? "")} (${text(short(base.sha))})`,
		`- Head: ${text(head.label ?? head.ref ?? "")} (${text(short(head.sha))})`,
		`- Diff: ${count(pull.changed_files, files.length)} changed file(s), +${count(pull.additions)} / -${count(pull.deletions)} lines`,
		`- Draft: ${pull.draft ? "yes" : "no"}`,
		`- Mergeability at generation time: ${text(mergeText)}`,
		`- Trigger: ${text(eventAction)} by @${text(actor)}`,
		"",
		"## Changed files",
		"",
		"| Status | File | Diff |",
		"|---|---|---:|",
		...rows,
	];
	const omittedFileCount = Math.max(
		0,
		count(pull.changed_files, files.length) - displayedFileCount,
	);
	if (omittedFileCount > 0)
		lines.push(
			"",
			`${omittedFileCount} additional changed file(s) are omitted from this table.`,
		);
	lines.push(
		"",
		"This artifact is generated from GitHub metadata only. It does not run or replace CI verification.",
	);
	return truncateArtifactBody(`${lines.join("\n").trim()}\n`);
}

function assertPull(pull) {
	if (
		!pull ||
		typeof pull !== "object" ||
		!pull.head ||
		typeof pull.head !== "object" ||
		!pull.base ||
		typeof pull.base !== "object" ||
		!isCommitOid(pull.head.sha) ||
		!isCommitOid(pull.base.sha)
	)
		throw new Error("GitHub returned malformed pull request metadata");
	return pull;
}

export async function collectPullContext({
	repository,
	pullNumber,
	headSha,
	request,
	maximumPages = 10,
}) {
	const pullEndpoint = `repos/${repository}/pulls/${pullNumber}`;
	const firstPull = assertPull(await request(pullEndpoint));
	if (firstPull.head?.sha !== headSha)
		return {
			status: "skipped",
			reason: "the event head is no longer the live pull request head",
		};

	const files = [];
	for (let page = 1; page <= maximumPages; page += 1) {
		const chunk = await request(
			`${pullEndpoint}/files?per_page=100&page=${page}`,
		);
		if (!Array.isArray(chunk))
			throw new Error("GitHub returned malformed changed-file metadata");
		for (const item of chunk) {
			if (
				!item ||
				typeof item !== "object" ||
				typeof item.filename !== "string" ||
				(item.additions !== undefined &&
					(!Number.isSafeInteger(item.additions) || item.additions < 0)) ||
				(item.deletions !== undefined &&
					(!Number.isSafeInteger(item.deletions) || item.deletions < 0))
			)
				throw new Error("GitHub returned malformed changed-file metadata");
		}
		files.push(...chunk);
		if (chunk.length < 100) break;
	}

	const currentPull = assertPull(await request(pullEndpoint));
	if (
		currentPull.head?.sha !== headSha ||
		!samePullIdentity(currentPull, firstPull)
	)
		return {
			status: "skipped",
			reason: "the pull request changed while metadata was collected",
		};
	return { status: "ready", pull: currentPull, files };
}

export async function publishPrContext({
	repository,
	pullNumber,
	headSha,
	serverUrl,
	runId,
	eventAction,
	actor,
	request,
	generatedAt = new Date(),
	dryRun = false,
}) {
	validateRepository(repository);
	const validatedPullNumber = validatePullNumber(pullNumber);
	const validatedHeadSha = validateCommitOid(headSha);
	const runUrl = buildRunUrl({ serverUrl, repository, runId });
	const snapshot = await collectPullContext({
		repository,
		pullNumber: validatedPullNumber,
		headSha: validatedHeadSha,
		request,
	});
	if (snapshot.status === "skipped") return snapshot;

	const body = renderContext({
		pull: snapshot.pull,
		files: snapshot.files,
		headSha: validatedHeadSha,
		runUrl,
		eventAction,
		actor,
		generatedAt,
	});
	if (dryRun) return { status: "dry-run", body, pull: snapshot.pull };

	const artifactKey = encodeURIComponent(ARTIFACT_NAME);
	const published = await request(
		`repos/${repository}/pulls/${validatedPullNumber}/artifacts/${artifactKey}`,
		{
			method: "PUT",
			body: {
				type: "generic",
				commit_oid: validatedHeadSha,
				body,
			},
		},
	);
	if (!Number.isSafeInteger(published?.number))
		throw new Error("GitHub returned a malformed pull request artifact response");
	return {
		status: "published",
		body,
		pull: snapshot.pull,
		artifactNumber: published.number,
		published,
	};
}

function oneLine(value, maximum = 300) {
	return String(value ?? "")
		.replace(/[\r\n]+/g, " ")
		.slice(0, maximum);
}

export function createGitHubRequest({
	token,
	apiUrl = "https://api.github.com",
	fetchImpl = fetch,
}) {
	if (!token) throw new Error("GITHUB_TOKEN is required");
	const baseUrl = String(apiUrl).replace(/\/+$/, "");
	return async function request(endpoint, { method = "GET", body } = {}) {
		const response = await fetchImpl(`${baseUrl}/${endpoint}`, {
			method,
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${token}`,
				"content-type": "application/json; charset=utf-8",
				"user-agent": "bible-on-site-pr-artifact",
				"x-github-api-version": API_VERSION,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const responseText = await response.text();
		let payload;
		try {
			payload = responseText ? JSON.parse(responseText) : null;
		} catch {
			if (response.ok)
				throw new Error(
					`GitHub API ${method} ${endpoint} returned invalid JSON`,
				);
		}
		if (!response.ok)
			throw new Error(
				`GitHub API ${method} ${endpoint} failed with HTTP ${response.status}: ${oneLine(payload?.message ?? responseText)}`,
			);
		return payload;
	};
}

export function readEnvironmentConfig(environment) {
	const repository = validateRepository(
		environment.REPO ?? environment.GITHUB_REPOSITORY,
	);
	return {
		repository,
		pullNumber: validatePullNumber(environment.PR_NUMBER),
		headSha: validateCommitOid(environment.HEAD_SHA),
		serverUrl: environment.SERVER_URL ?? environment.GITHUB_SERVER_URL,
		runId: validateRunId(environment.RUN_ID ?? environment.GITHUB_RUN_ID),
		eventAction: environment.EVENT_ACTION ?? "unknown",
		actor: environment.ACTOR ?? environment.GITHUB_TRIGGERING_ACTOR ?? "unknown",
	};
}

export function parseCliOptions(argv) {
	const options = { dryRun: false, output: undefined };
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--dry-run") options.dryRun = true;
		else if (argument === "--output") {
			index += 1;
			if (!argv[index]) throw new Error("--output requires a file path");
			options.output = argv[index];
		} else if (argument.startsWith("--output=")) {
			options.output = argument.slice("--output=".length);
			if (!options.output) throw new Error("--output requires a file path");
		} else throw new Error(`Unknown argument: ${argument}`);
	}
	return options;
}

export async function runFromEnvironment({
	environment = process.env,
	argv = process.argv.slice(2),
	fetchImpl = fetch,
	writeFile = writeFileSync,
	log = console.log,
} = {}) {
	const cli = parseCliOptions(argv);
	const config = readEnvironmentConfig(environment);
	const request = createGitHubRequest({
		token: environment.GITHUB_TOKEN ?? environment.GH_TOKEN,
		apiUrl: environment.GITHUB_API_URL,
		fetchImpl,
	});
	const result = await publishPrContext({
		...config,
		request,
		dryRun: cli.dryRun,
	});
	if (result.status === "skipped") {
		log(
			`::notice::Skipping PR context publication because ${result.reason}.`,
		);
		return result;
	}
	if (result.status === "dry-run") {
		if (cli.output) {
			writeFile(cli.output, result.body, "utf8");
			log(`Wrote the PR context artifact body to ${cli.output}.`);
		} else {
			log(result.body);
		}
		return result;
	}
	log(
		`Published ${ARTIFACT_NAME} artifact #${result.artifactNumber} on ${config.repository}#${config.pullNumber}.`,
	);
	if (result.pull?.html_url)
		log(`Artifact URL: ${result.pull.html_url}/artifacts/${result.artifactNumber}`);
	return result;
}

if (
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	runFromEnvironment().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
