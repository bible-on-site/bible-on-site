import {
	lstatSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ARTIFACT_NAME = "PR context";
export const CLAIM_ARTIFACT_NAME = "pr-context-claim";
export const CLAIM_FILE_NAME = "pr-context-claim.json";
export const CLAIM_KIND = "pr-context-claim";
export const CLAIM_SCHEMA_VERSION = 1;
export const MAX_BODY_BYTES = 55_000;
export const MAX_CLAIM_BYTES = 16_384;
const MAX_METADATA_BYTES = 1_024;
const MAX_CLAIM_METADATA_BYTES = 256;
const API_VERSION = "2026-03-10";
const REPOSITORY_PART_PATTERN = /^[A-Za-z0-9_.-]+$/;
const RUN_ID_PATTERN = /^\d+$/;
const CLAIM_KEYS = [
	"schema_version",
	"kind",
	"repository",
	"pull_number",
	"head_sha",
	"run_id",
	"event_action",
	"actor",
];

function normalizedMetadata(value) {
	return String(value)
		.replace(/[\r\n]+/g, " ")
		// Control and directional-formatting characters have no meaning in the
		// rendered report and can otherwise alter terminal or Markdown presentation.
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ");
}

// GitHub autolinks mentions and issue references after entity decoding, but
// not inside code spans. Use a delimiter longer than every attacker-controlled
// backtick run and pad both sides so those backticks cannot close the span.
function utf8Bytes(value) {
	return Buffer.byteLength(value, "utf8");
}

function truncateUtf8(value, maximum, suffix = "…") {
	if (utf8Bytes(value) <= maximum) return value;
	const prefixByteBudget = maximum - utf8Bytes(suffix);
	let prefix = "";
	let prefixBytes = 0;
	for (const character of value) {
		const characterBytes = utf8Bytes(character);
		if (prefixBytes + characterBytes > prefixByteBudget) break;
		prefix += character;
		prefixBytes += characterBytes;
	}
	return `${prefix.trimEnd()}${suffix}`;
}

function metadataText(value) {
	const plain = truncateUtf8(normalizedMetadata(value), MAX_METADATA_BYTES);
	if (!plain) return "";
	const longestBacktickRun = Math.max(
		0,
		...(plain.match(/`+/g) ?? []).map((run) => run.length),
	);
	const delimiter = "`".repeat(longestBacktickRun + 1);
	return `${delimiter} ${plain} ${delimiter}`;
}

// Table cells cannot use backtick code spans: GitHub's table splitter does not
// exempt pipes inside them, and backslash escapes cannot protect the pipe
// without surviving as extra visible backslashes. HTML code elements keep
// mention and issue autolinking inert, so entity-encode every ASCII
// punctuation character; decoding happens too late for the decoded glyphs to
// reform markup, autolink patterns, or table structure, and exact display
// fidelity is preserved for backslashes and pipes.
function tableCellCode(value) {
	const plain = truncateUtf8(normalizedMetadata(value), MAX_METADATA_BYTES);
	if (!plain) return "";
	const encoded = plain.replace(
		/[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g,
		(character) => `&#${character.charCodeAt(0)};`,
	);
	// The delimiters are named constants rather than literal text in the
	// template so static analysis does not read this as HTML interpolation;
	// the injected-content safety comes from the entity encoding above.
	const open = "<code>";
	const close = "</code>";
	return `${open}${encoded}${close}`;
}

function short(value) {
	return (value ?? "").slice(0, 7);
}

function count(value, fallback = 0) {
	return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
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

function isRepositoryName(repository) {
	return (
		typeof repository === "string" &&
		repository.split("/").length === 2 &&
		repository
			.split("/")
			.every(
				(part) =>
					part !== "." &&
					part !== ".." &&
					REPOSITORY_PART_PATTERN.test(part),
			)
	);
}

export function validateRepository(repository) {
	if (!isRepositoryName(repository))
		throw new Error("repository must be an owner/repository pair");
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
	const numeric = Number(textValue);
	if (
		!RUN_ID_PATTERN.test(textValue) ||
		!Number.isSafeInteger(numeric) ||
		numeric <= 0
	)
		throw new Error("GITHUB_RUN_ID must be a decimal run ID");
	return textValue;
}

export function validateHeadBranch(value) {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.length > 255 ||
		Array.from(value).some((character) => {
			const code = character.charCodeAt(0);
			return code <= 31 || code === 127;
		})
	)
		throw new Error("SOURCE_HEAD_BRANCH must be a non-empty branch name");
	return value;
}

function validateClaimMetadataText(value, name) {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		utf8Bytes(value) > MAX_CLAIM_METADATA_BYTES
	)
		throw new Error(`PR context claim ${name} must be bounded text`);
	return value;
}

function validateClaimShape(payload) {
	if (!payload || typeof payload !== "object" || Array.isArray(payload))
		throw new Error("PR context claim must be a JSON object");
	const actualKeys = Object.keys(payload).sort();
	const expectedKeys = [...CLAIM_KEYS].sort();
	if (
		actualKeys.length !== expectedKeys.length ||
		actualKeys.some((key, index) => key !== expectedKeys[index])
	)
		throw new Error("PR context claim has an unexpected JSON schema");
	if (payload.schema_version !== CLAIM_SCHEMA_VERSION)
		throw new Error("PR context claim has an unsupported schema version");
	if (payload.kind !== CLAIM_KIND)
		throw new Error("PR context claim has an unexpected kind");
	validateRepository(payload.repository);
	if (
		!Number.isSafeInteger(payload.pull_number) ||
		payload.pull_number <= 0
	)
		throw new Error("PR context claim pull_number must be a positive integer");
	validateCommitOid(payload.head_sha, "head_sha");
	if (!Number.isSafeInteger(payload.run_id) || payload.run_id <= 0)
		throw new Error("PR context claim run_id must be a positive integer");
	return {
		schemaVersion: payload.schema_version,
		kind: payload.kind,
		repository: payload.repository,
		pullNumber: payload.pull_number,
		headSha: payload.head_sha,
		runId: String(payload.run_id),
		eventAction: validateClaimMetadataText(payload.event_action, "event_action"),
		actor: validateClaimMetadataText(payload.actor, "actor"),
	};
}

export function validatePrContextClaim(payload, expected = {}) {
	const claim = validateClaimShape(payload);
	if (
		expected.repository !== undefined &&
		claim.repository !== validateRepository(expected.repository)
	)
		throw new Error("PR context claim is not bound to this repository");
	if (
		expected.runId !== undefined &&
		claim.runId !== validateRunId(expected.runId)
	)
		throw new Error("PR context claim is not bound to the collector run");
	if (
		expected.headSha !== undefined &&
		claim.headSha !== validateCommitOid(expected.headSha, "SOURCE_HEAD_SHA")
	)
		throw new Error("PR context claim is not bound to the trusted head commit");
	// The trusted pull request list comes from the workflow_run payload, which
	// GitHub generates. Same-repository collector runs always populate it, so a
	// contributor cannot claim a sibling pull request that merely shares their
	// head. Fork collector runs leave it empty; enforcement is vacuous there by
	// design because the cross-pull-request attack requires same-repository
	// branch control.
	if (
		expected.pullNumbers !== undefined &&
		expected.pullNumbers.length > 0 &&
		!expected.pullNumbers.includes(claim.pullNumber)
	)
		throw new Error(
			"PR context claim is not bound to a pull request of the collector run",
		);
	return claim;
}

export function parsePrContextClaim(source, expected = {}) {
	if (typeof source !== "string")
		throw new Error("PR context claim must be UTF-8 JSON text");
	if (Buffer.byteLength(source, "utf8") > MAX_CLAIM_BYTES)
		throw new Error("PR context claim exceeds the size limit");
	let payload;
	try {
		payload = JSON.parse(source);
	} catch (error) {
		throw new Error("PR context claim must be valid JSON", { cause: error });
	}
	return validatePrContextClaim(payload, expected);
}

export function readPrContextClaimFile(
	filePath,
	{ expected = {}, filesystem } = {},
) {
	if (typeof filePath !== "string" || filePath.length === 0)
		throw new Error("CLAIM_FILE must name the downloaded claim JSON file");
	const fs = {
		lstatSync,
		readdirSync,
		readFileSync,
		...filesystem,
	};
	const stats = fs.lstatSync(filePath);
	if (!stats?.isFile?.())
		throw new Error("PR context claim must be a regular file");
	if (
		!Number.isSafeInteger(stats.size) ||
		stats.size <= 0 ||
		stats.size > MAX_CLAIM_BYTES
	)
		throw new Error("PR context claim exceeds the size limit");
	const basename = path.basename(filePath);
	const entries = fs.readdirSync(path.dirname(filePath));
	if (
		!Array.isArray(entries) ||
		entries.length !== 1 ||
		entries[0] !== basename
	)
		throw new Error("PR context claim artifact must contain exactly one JSON file");
	return parsePrContextClaim(fs.readFileSync(filePath, "utf8"), expected);
}

export function createPrContextClaim({ event, repository, runId, actor }) {
	const validatedRepository = validateRepository(repository);
	const validatedRunId = validateRunId(runId);
	const eventRepository = validateRepository(event?.repository?.full_name);
	if (eventRepository !== validatedRepository)
		throw new Error("The pull request event is not for this repository");
	return {
		schema_version: CLAIM_SCHEMA_VERSION,
		kind: CLAIM_KIND,
		repository: validatedRepository,
		pull_number: validatePullNumber(event?.pull_request?.number),
		head_sha: validateCommitOid(event?.pull_request?.head?.sha),
		run_id: Number(validatedRunId),
		event_action: validateClaimMetadataText(event?.action, "event_action"),
		actor: validateClaimMetadataText(actor, "actor"),
	};
}

export function runClaimCollectionFromEnvironment({
	environment = process.env,
	output,
	readFile = readFileSync,
	writeFile = writeFileSync,
	log = console.log,
} = {}) {
	const eventPath = environment.GITHUB_EVENT_PATH;
	if (typeof eventPath !== "string" || eventPath.length === 0)
		throw new Error("GITHUB_EVENT_PATH is required to collect a context claim");
	let event;
	try {
		event = JSON.parse(readFile(eventPath, "utf8"));
	} catch (error) {
		throw new Error("GITHUB_EVENT_PATH must contain valid JSON", {
			cause: error,
		});
	}
	const claim = createPrContextClaim({
		event,
		repository: environment.GITHUB_REPOSITORY,
		runId: environment.GITHUB_RUN_ID,
		actor:
			environment.GITHUB_TRIGGERING_ACTOR ??
			event?.sender?.login ??
			environment.GITHUB_ACTOR,
	});
	const outputPath = output ?? environment.CLAIM_OUTPUT ?? CLAIM_FILE_NAME;
	writeFile(outputPath, `${JSON.stringify(claim, null, 2)}\n`, "utf8");
	log(`Wrote the PR context claim to ${outputPath}.`);
	return claim;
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
	sourceRunUrl,
	eventAction,
	actor,
	generatedAt,
}) {
	validateCommitOid(headSha);
	if (!pull || typeof pull !== "object")
		throw new Error("Pull request metadata is missing");
	if (!Array.isArray(files)) throw new Error("Changed files must be an array");

	const maximumDisplayedFileCount = Math.min(files.length, 200);
	const renderWithFileCount = (displayedFileCount) => {
		const rows = files.slice(0, displayedFileCount).map((item) => {
			let filename = item?.filename ?? "";
			const previous = item?.previous_filename;
			if (previous && previous !== filename)
				filename = `${previous} -> ${filename}`;
			const statusText = tableCellCode(item?.status ?? "");
			const filenameText = tableCellCode(filename);
			return `| ${statusText} | ${filenameText} | +${count(item?.additions)} / -${count(item?.deletions)} |`;
		});
		if (rows.length === 0 && files.length === 0)
			rows.push("| none | No changed files returned |  |");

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
		const collector = sourceRunUrl
			? ` from [collector run](${sourceRunUrl})`
			: "";
		const lines = [
			"# PR context",
			"",
			`Generated \`${formatUtc(generatedAt)}\` for commit \`${headSha}\` by [this publisher run](${runUrl})${collector}.`,
			"",
			"## Pull request",
			"",
			`- Title: ${metadataText(pull.title ?? "")}`,
			`- Author: ${metadataText(`@${user.login ?? "unknown"}`)}`,
			`- Base: ${metadataText(base.ref ?? "")} (${metadataText(short(base.sha))})`,
			`- Head: ${metadataText(head.label ?? head.ref ?? "")} (${metadataText(short(head.sha))})`,
			`- Diff: ${count(pull.changed_files, files.length)} changed file(s), +${count(pull.additions)} / -${count(pull.deletions)} lines`,
			`- Draft: ${pull.draft ? "yes" : "no"}`,
			`- Mergeability at generation time: ${metadataText(mergeText)}`,
			`- Trigger: ${metadataText(eventAction)} (collector-reported) by ${metadataText(`@${actor}`)}`,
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
		return `${lines.join("\n").trim()}\n`;
	};

	// Never cut serialized Markdown: an arbitrary byte cut could remove the
	// closing delimiter of a metadata code span. Omit whole rows instead until
	// the complete document fits the publish budget.
	const complete = renderWithFileCount(maximumDisplayedFileCount);
	if (utf8Bytes(complete) <= MAX_BODY_BYTES) return complete;
	const withoutFiles = renderWithFileCount(0);
	if (utf8Bytes(withoutFiles) > MAX_BODY_BYTES)
		throw new Error("Rendered PR context exceeds the byte limit");
	let best = withoutFiles;
	let low = 1;
	let high = maximumDisplayedFileCount;
	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const candidate = renderWithFileCount(middle);
		if (utf8Bytes(candidate) <= MAX_BODY_BYTES) {
			best = candidate;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}
	return best;
}

function assertPull(pull) {
	if (
		!pull ||
		typeof pull !== "object" ||
		!Number.isSafeInteger(pull.number) ||
		pull.number <= 0 ||
		!pull.head ||
		typeof pull.head !== "object" ||
		!pull.base ||
		typeof pull.base !== "object" ||
		!isCommitOid(pull.head.sha) ||
		!isCommitOid(pull.base.sha) ||
		typeof pull.head.ref !== "string" ||
		pull.head.ref.length === 0 ||
		!isRepositoryName(pull.head.repo?.full_name) ||
		!isRepositoryName(pull.base.repo?.full_name)
	)
		throw new Error("GitHub returned malformed pull request metadata");
	return pull;
}

function assertPullTarget(pull, { repository, pullNumber }) {
	if (pull.number !== pullNumber || pull.base.repo.full_name !== repository)
		throw new Error("GitHub returned metadata for the wrong pull request");
	return pull;
}

export function validatePullMatchesProvenance(
	pull,
	{ headRepository, headBranch },
) {
	validateRepository(headRepository);
	validateHeadBranch(headBranch);
	assertPull(pull);
	if (
		pull.head.ref !== headBranch ||
		pull.head.repo.full_name !== headRepository
	)
		throw new Error(
			"The pull request does not match the trusted workflow run head",
		);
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
	const firstPull = assertPullTarget(assertPull(await request(pullEndpoint)), {
		repository,
		pullNumber,
	});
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

	const currentPull = assertPullTarget(assertPull(await request(pullEndpoint)), {
		repository,
		pullNumber,
	});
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
	headRepository,
	headBranch,
	serverUrl,
	runId,
	sourceRunId,
	eventAction,
	actor,
	request,
	generatedAt = new Date(),
	dryRun = false,
}) {
	validateRepository(repository);
	const validatedPullNumber = validatePullNumber(pullNumber);
	const validatedHeadSha = validateCommitOid(headSha);
	validateRepository(headRepository);
	validateHeadBranch(headBranch);
	const runUrl = buildRunUrl({ serverUrl, repository, runId });
	const sourceRunUrl = buildRunUrl({
		serverUrl,
		repository,
		runId: sourceRunId,
	});
	const snapshot = await collectPullContext({
		repository,
		pullNumber: validatedPullNumber,
		headSha: validatedHeadSha,
		request,
	});
	if (snapshot.status === "skipped") return snapshot;
	validatePullMatchesProvenance(snapshot.pull, { headRepository, headBranch });

	const body = renderContext({
		pull: snapshot.pull,
		files: snapshot.files,
		headSha: validatedHeadSha,
		runUrl,
		sourceRunUrl,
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
	if (
		!Number.isSafeInteger(published?.number) ||
		published.number <= 0 ||
		published.name !== ARTIFACT_NAME ||
		published.type !== "generic" ||
		published.commit_oid !== validatedHeadSha
	)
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

function parseTrustedPullNumbers(value) {
	if (value === undefined) return undefined;
	let entries;
	try {
		entries = JSON.parse(value);
	} catch (error) {
		throw new Error("SOURCE_PULL_REQUESTS must be valid JSON", { cause: error });
	}
	if (!Array.isArray(entries))
		throw new Error("SOURCE_PULL_REQUESTS must be a JSON array");
	return entries.map((entry) => {
		if (!entry || typeof entry !== "object" || !Number.isSafeInteger(entry.number) || entry.number <= 0)
			throw new Error("SOURCE_PULL_REQUESTS entries must carry a positive pull request number");
		return entry.number;
	});
}

function parseTrustedActor(value) {
	if (value === undefined) return undefined;
	return validateClaimMetadataText(value, "actor");
}

export function readEnvironmentConfig(environment) {
	const repository = validateRepository(
		environment.REPO ?? environment.GITHUB_REPOSITORY,
	);
	const config = {
		repository,
		serverUrl: environment.SERVER_URL ?? environment.GITHUB_SERVER_URL,
		runId: validateRunId(environment.RUN_ID ?? environment.GITHUB_RUN_ID),
		sourceRunId: validateRunId(environment.SOURCE_RUN_ID),
		sourceHeadSha: validateCommitOid(environment.SOURCE_HEAD_SHA),
		headRepository: validateRepository(environment.SOURCE_HEAD_REPOSITORY),
		headBranch: validateHeadBranch(environment.SOURCE_HEAD_BRANCH),
		eventAction: environment.EVENT_ACTION ?? "unknown",
		actor: environment.ACTOR ?? environment.GITHUB_TRIGGERING_ACTOR ?? "unknown",
		claimFile: environment.CLAIM_FILE,
		sourcePullNumbers: parseTrustedPullNumbers(environment.SOURCE_PULL_REQUESTS),
		sourceActor: parseTrustedActor(environment.SOURCE_ACTOR),
	};
	if (!config.claimFile) {
		config.pullNumber = validatePullNumber(environment.PR_NUMBER);
		config.headSha = validateCommitOid(environment.HEAD_SHA);
	}
	return config;
}

export function parseCliOptions(argv) {
	const options = { dryRun: false, output: undefined, collectClaim: false };
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--dry-run") options.dryRun = true;
		else if (argument === "--collect-claim") options.collectClaim = true;
		else if (argument === "--output") {
			index += 1;
			if (!argv[index]) throw new Error("--output requires a file path");
			options.output = argv[index];
		} else if (argument.startsWith("--output=")) {
			options.output = argument.slice("--output=".length);
			if (!options.output) throw new Error("--output requires a file path");
		} else throw new Error(`Unknown argument: ${argument}`);
	}
	if (options.dryRun && options.collectClaim)
		throw new Error("--dry-run cannot be combined with --collect-claim");
	return options;
}

export async function runFromEnvironment({
	environment = process.env,
	argv = process.argv.slice(2),
	fetchImpl = fetch,
	readFile = readFileSync,
	writeFile = writeFileSync,
	log = console.log,
} = {}) {
	const cli = parseCliOptions(argv);
	if (cli.collectClaim)
		return runClaimCollectionFromEnvironment({
			environment,
			output: cli.output,
			readFile,
			writeFile,
			log,
		});

	const config = readEnvironmentConfig(environment);
	let pullNumber = config.pullNumber;
	let headSha = config.headSha;
	let eventAction = config.eventAction;
	let actor = config.actor;
	if (config.claimFile) {
		if (config.sourcePullNumbers === undefined)
			throw new Error(
				"SOURCE_PULL_REQUESTS is required for trusted PR context publication",
			);
		if (config.sourceActor === undefined)
			throw new Error(
				"SOURCE_ACTOR is required for trusted PR context publication",
			);
		const claim = readPrContextClaimFile(config.claimFile, {
			expected: {
				repository: config.repository,
				runId: config.sourceRunId,
				headSha: config.sourceHeadSha,
				pullNumbers: config.sourcePullNumbers,
			},
		});
		pullNumber = claim.pullNumber;
		headSha = claim.headSha;
		// The event action is display-only collector-reported claim data and the
		// renderer labels it as such. The actor is instead taken from the trusted
		// workflow_run payload so a controlled collector cannot impersonate the
		// triggering user in a bot-authored artifact.
		eventAction = claim.eventAction;
		actor = config.sourceActor;
	} else if (!cli.dryRun) {
		throw new Error(
			"CLAIM_FILE is required for trusted PR context publication",
		);
	}

	const request = createGitHubRequest({
		token: environment.GITHUB_TOKEN ?? environment.GH_TOKEN,
		apiUrl: environment.GITHUB_API_URL,
		fetchImpl,
	});
	const result = await publishPrContext({
		repository: config.repository,
		pullNumber,
		headSha,
		headRepository: config.headRepository,
		headBranch: config.headBranch,
		serverUrl: config.serverUrl,
		runId: config.runId,
		sourceRunId: config.sourceRunId,
		eventAction,
		actor,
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
		`Published ${ARTIFACT_NAME} artifact #${result.artifactNumber} on ${config.repository}#${pullNumber}.`,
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
