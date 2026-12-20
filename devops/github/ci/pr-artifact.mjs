import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ARTIFACT_NAME = "PR context";
export const MAX_BODY_BYTES = 55_000;
const MAX_METADATA_BYTES = 1_024;
const MAX_SOURCE_METADATA_BYTES = 256;
const MAX_WORKFLOW_PULL_REQUESTS = 100;
const MAX_WORKFLOW_PULL_REQUESTS_BYTES = 16_384;
const API_VERSION = "2026-03-10";
const REPOSITORY_PART_PATTERN = /^[A-Za-z0-9_.-]+$/;
const RUN_ID_PATTERN = /^\d+$/;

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

export function validatePullNumber(value, name = "PR_NUMBER") {
	const pullNumber = Number(value);
	if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0)
		throw new Error(`${name} must be a positive integer`);
	return pullNumber;
}

function isPositiveInteger(value) {
	return Number.isSafeInteger(value) && value > 0;
}

export function validateRepositoryId(value, name = "SOURCE_HEAD_REPOSITORY_ID") {
	const textValue = String(value ?? "");
	const numeric = Number(textValue);
	if (!RUN_ID_PATTERN.test(textValue) || !isPositiveInteger(numeric))
		throw new Error(`${name} must be a positive integer`);
	return numeric;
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

function isHeadBranchValue(value) {
	return (
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= 255 &&
		!Array.from(value).some((character) => {
			const code = character.charCodeAt(0);
			return code <= 31 || code === 127;
		})
	);
}

export function validateHeadBranch(value) {
	if (!isHeadBranchValue(value))
		throw new Error("SOURCE_HEAD_BRANCH must be a non-empty branch name");
	return value;
}

function validateBoundedText(value, name) {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		utf8Bytes(value) > MAX_SOURCE_METADATA_BYTES
	)
		throw new Error(`${name} must be bounded text`);
	return value;
}

function validateTimestamp(value, name) {
	if (typeof value !== "string" || Number.isNaN(Date.parse(value)))
		throw new Error(`${name} must be a valid timestamp`);
	return value;
}

export function validateRunCreatedAt(value) {
	return validateTimestamp(value, "SOURCE_RUN_CREATED_AT");
}

function validateWorkflowPullRequestReference(value) {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new Error("workflow_run pull request metadata must be an object");
	return {
		number: validatePullNumber(
			value.number,
			"workflow_run pull request number",
		),
		headSha: validateCommitOid(
			value.head?.sha,
			"workflow_run pull request head.sha",
		),
		headBranch: validateHeadBranch(value.head?.ref),
		headRepositoryId: validateRepositoryId(
			value.head?.repo?.id,
			"workflow_run pull request head.repo.id",
		),
	};
}

export function parseWorkflowRunPullRequests(source) {
	if (typeof source !== "string" || source.length === 0)
		throw new Error("SOURCE_PULL_REQUESTS must be JSON text");
	if (utf8Bytes(source) > MAX_WORKFLOW_PULL_REQUESTS_BYTES)
		throw new Error("SOURCE_PULL_REQUESTS exceeds the size limit");
	let payload;
	try {
		payload = JSON.parse(source);
	} catch (error) {
		throw new Error("SOURCE_PULL_REQUESTS must be valid JSON", { cause: error });
	}
	if (!Array.isArray(payload) || payload.length > MAX_WORKFLOW_PULL_REQUESTS)
		throw new Error("SOURCE_PULL_REQUESTS must be a bounded array");
	return payload.map(validateWorkflowPullRequestReference);
}

function matchesTrustedWorkflowHead(
	reference,
	{ headSha, headRepositoryId, headBranch },
) {
	return (
		reference.headSha === headSha &&
		reference.headBranch === headBranch &&
		reference.headRepositoryId === headRepositoryId
	);
}

function validateWorkflowPullRequestList(value) {
	if (
		!Array.isArray(value) ||
		value.length > MAX_WORKFLOW_PULL_REQUESTS ||
		value.some(
			(reference) =>
				!isPositiveInteger(reference?.number) ||
				!isCommitOid(reference.headSha) ||
				typeof reference.headBranch !== "string" ||
				!isPositiveInteger(reference.headRepositoryId),
		)
	)
		throw new Error("workflow_run pull request metadata is malformed");
	return value;
}

export function selectWorkflowRunPullRequest(
	workflowPullRequests,
	{ headSha, headRepositoryId, headBranch },
) {
	validateWorkflowPullRequestList(workflowPullRequests);
	validateCommitOid(headSha, "SOURCE_HEAD_SHA");
	const validatedHeadRepositoryId = validateRepositoryId(headRepositoryId);
	validateHeadBranch(headBranch);
	const matches = [
		...new Set(
			workflowPullRequests
				.filter((reference) =>
					matchesTrustedWorkflowHead(reference, {
						headSha,
						headRepositoryId: validatedHeadRepositoryId,
						headBranch,
					}),
				)
				.map((reference) => reference.number),
		),
	];
	if (matches.length === 1)
		return { status: "resolved", pullNumber: matches[0] };
	if (matches.length > 1)
		return {
			status: "skipped",
			reason: "the trusted workflow run head is shared by multiple pull requests",
		};
	return { status: "missing" };
}

function pullRequestCreatedTime(pull) {
	const createdTime =
		typeof pull?.created_at === "string"
			? Date.parse(pull.created_at)
			: Number.NaN;
	if (Number.isNaN(createdTime))
		throw new Error("GitHub returned malformed pull request timing metadata");
	return createdTime;
}

export function pullRequestExistedAt(pull, runCreatedAt) {
	const runTime = Date.parse(validateRunCreatedAt(runCreatedAt));
	return pullRequestCreatedTime(pull) <= runTime;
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
	eventName,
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
			const statusText = metadataText(item?.status ?? "");
			const filenameText = metadataText(filename);
			const details = [statusText, filenameText].filter(Boolean).join(" ");
			return `- ${details} (+${count(item?.additions)} / -${count(item?.deletions)})`;
		});
		if (rows.length === 0 && files.length === 0)
			rows.push("- No changed files returned");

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
		const source = sourceRunUrl
			? ` from [source run](${sourceRunUrl})`
			: "";
		const lines = [
			"# PR context",
			"",
			`Generated \`${formatUtc(generatedAt)}\` for commit \`${headSha}\` by [this publisher run](${runUrl})${source}.`,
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
			`- Trigger: ${metadataText(eventName)} by ${metadataText(`@${actor}`)}`,
			"",
			"## Changed files",
			"",
			...rows,
		];
		const omittedFileCount = Math.max(
			0,
			count(pull.changed_files, files.length) - displayedFileCount,
		);
		if (omittedFileCount > 0)
			lines.push(
				"",
				`${omittedFileCount} additional changed file(s) are omitted from this list.`,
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
		!["open", "closed"].includes(pull.state) ||
		!pull.head ||
		typeof pull.head !== "object" ||
		!pull.base ||
		typeof pull.base !== "object" ||
		!isCommitOid(pull.head.sha) ||
		!isCommitOid(pull.base.sha) ||
		typeof pull.head.ref !== "string" ||
		pull.head.ref.length === 0 ||
		!isPositiveInteger(pull.head.repo?.id) ||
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
	{ headRepository, headRepositoryId, headBranch },
) {
	validateRepository(headRepository);
	const validatedHeadRepositoryId = validateRepositoryId(headRepositoryId);
	validateHeadBranch(headBranch);
	assertPull(pull);
	if (
		pull.head.ref !== headBranch ||
		pull.head.repo.full_name !== headRepository ||
		pull.head.repo.id !== validatedHeadRepositoryId
	)
		throw new Error(
			"The pull request does not match the trusted workflow run head",
		);
	return pull;
}

function assertPullListItem(candidate) {
	if (
		!candidate ||
		typeof candidate !== "object" ||
		!isPositiveInteger(candidate.number) ||
		!["open", "closed"].includes(candidate.state) ||
		!candidate.head ||
		typeof candidate.head !== "object" ||
		!isCommitOid(candidate.head.sha) ||
		!isHeadBranchValue(candidate.head.ref) ||
		!isPositiveInteger(candidate.head.repo?.id) ||
		!isRepositoryName(candidate.head.repo?.full_name)
	)
		throw new Error("GitHub returned malformed pull request candidate metadata");
	return candidate;
}

async function findPullRequestCandidates({
	repository,
	headSha,
	headRepository,
	headRepositoryId,
	headBranch,
	runCreatedAt,
	request,
	maximumPages,
}) {
	const owner = headRepository.split("/")[0];
	const runTime = Date.parse(validateRunCreatedAt(runCreatedAt));
	const matches = new Map();
	let complete = false;
	let previousCreatedTime = null;
	for (let page = 1; page <= maximumPages; page += 1) {
		const query = new URLSearchParams({
			state: "all",
			head: `${owner}:${headBranch}`,
			sort: "created",
			direction: "asc",
			per_page: "100",
			page: String(page),
		});
		const chunk = await request(`repos/${repository}/pulls?${query}`);
		if (!Array.isArray(chunk))
			throw new Error("GitHub returned malformed pull request candidate metadata");
		let reachedPostRunHistory = false;
		for (const candidate of chunk.map(assertPullListItem)) {
			const createdTime = pullRequestCreatedTime(candidate);
			if (previousCreatedTime !== null && createdTime < previousCreatedTime)
				throw new Error("GitHub returned malformed pull request candidate metadata");
			previousCreatedTime = createdTime;
			if (
				createdTime <= runTime &&
				candidate.head.sha === headSha &&
				candidate.head.ref === headBranch &&
				candidate.head.repo.id === headRepositoryId &&
				candidate.head.repo.full_name === headRepository
			)
				matches.set(candidate.number, candidate);
			if (createdTime > runTime) reachedPostRunHistory = true;
		}
		if (reachedPostRunHistory || chunk.length < 100) {
			complete = true;
			break;
		}
	}
	return { candidates: [...matches.values()], complete };
}

async function resolveTrustedPullNumber({
	repository,
	headSha,
	headRepository,
	headRepositoryId,
	headBranch,
	workflowPullRequests,
	runCreatedAt,
	request,
	maximumPages = 10,
}) {
	const selection = selectWorkflowRunPullRequest(workflowPullRequests, {
		headSha,
		headRepositoryId,
		headBranch,
	});
	if (selection.status === "resolved")
		return { status: "ready", pullNumber: selection.pullNumber };
	if (selection.status === "skipped" || workflowPullRequests.length > 0)
		return {
			status: "skipped",
			reason:
				"the trusted workflow run does not identify exactly one matching pull request",
		};

	// GitHub leaves workflow_run.pull_requests empty for fork-origin pull_request
	// runs. The list endpoint exposes only the current state and one closed_at
	// instant, not the close/reopen interval that existed when this run started.
	// Count every exact-head pull request that already existed then: otherwise
	// closing the source pull request and reopening a same-head sibling can make
	// that sibling look unique and redirect the artifact. Creation-ascending
	// pagination keeps later pull requests from displacing that pre-run history.
	// This deliberately sacrifices fork branch-reuse availability whenever
	// exact-head history is indistinguishable.
	const { candidates, complete } = await findPullRequestCandidates({
		repository,
		headSha,
		headRepository,
		headRepositoryId,
		headBranch,
		runCreatedAt,
		request,
		maximumPages,
	});
	if (!complete)
		return {
			status: "skipped",
			reason:
				"the bounded pull request search could not establish a unique trusted workflow run target",
		};
	const eligible = candidates.filter((candidate) =>
		pullRequestExistedAt(candidate, runCreatedAt),
	);
	const matches = [...new Set(eligible.map((candidate) => candidate.number))];
	if (matches.length === 1) {
		const selected = eligible.find((candidate) => candidate.number === matches[0]);
		if (selected.state !== "open")
			return {
				status: "skipped",
				reason: "the trusted workflow run target is no longer open",
			};
		return { status: "ready", pullNumber: matches[0] };
	}
	return {
		status: "skipped",
		reason:
			matches.length === 0
				? "no pull request that existed when the source run started exactly matches the trusted workflow run head"
				: "multiple pull requests that existed when the source run started exactly match the trusted workflow run head",
	};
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
	headSha,
	headRepository,
	headRepositoryId,
	headBranch,
	serverUrl,
	runId,
	sourceRunId,
	workflowPullRequests,
	runCreatedAt,
	actor,
	request,
	generatedAt = new Date(),
	dryRun = false,
}) {
	validateRepository(repository);
	const validatedHeadSha = validateCommitOid(headSha);
	validateRepository(headRepository);
	const validatedHeadRepositoryId = validateRepositoryId(headRepositoryId);
	validateHeadBranch(headBranch);
	validateRunCreatedAt(runCreatedAt);
	const validatedActor = validateBoundedText(actor, "SOURCE_ACTOR");
	const runUrl = buildRunUrl({ serverUrl, repository, runId });
	const sourceRunUrl = buildRunUrl({
		serverUrl,
		repository,
		runId: sourceRunId,
	});
	const resolution = await resolveTrustedPullNumber({
		repository,
		headSha: validatedHeadSha,
		headRepository,
		headRepositoryId: validatedHeadRepositoryId,
		headBranch,
		workflowPullRequests,
		runCreatedAt,
		request,
	});
	if (resolution.status === "skipped") return resolution;
	const validatedPullNumber = resolution.pullNumber;
	const snapshot = await collectPullContext({
		repository,
		pullNumber: validatedPullNumber,
		headSha: validatedHeadSha,
		request,
	});
	if (snapshot.status === "skipped") return snapshot;
	if (snapshot.pull.state !== "open")
		return {
			status: "skipped",
			reason: "the trusted workflow run target is no longer open",
		};
	validatePullMatchesProvenance(snapshot.pull, {
		headRepository,
		headRepositoryId: validatedHeadRepositoryId,
		headBranch,
	});
	const body = renderContext({
		pull: snapshot.pull,
		files: snapshot.files,
		headSha: validatedHeadSha,
		runUrl,
		sourceRunUrl,
		eventName: "pull_request",
		actor: validatedActor,
		generatedAt,
	});
	if (dryRun)
		return {
			status: "dry-run",
			body,
			pull: snapshot.pull,
			pullNumber: validatedPullNumber,
		};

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
		!isPositiveInteger(published?.number) ||
		published.name !== ARTIFACT_NAME ||
		published.type !== "generic" ||
		published.commit_oid !== validatedHeadSha
	)
		throw new Error("GitHub returned a malformed pull request artifact response");
	return {
		status: "published",
		body,
		pull: snapshot.pull,
		pullNumber: validatedPullNumber,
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

function parseTrustedActor(value) {
	if (value === undefined)
		throw new Error(
			"SOURCE_ACTOR is required for trusted PR context publication",
		);
	return validateBoundedText(value, "SOURCE_ACTOR");
}

export function readEnvironmentConfig(environment) {
	const repository = validateRepository(
		environment.REPO ?? environment.GITHUB_REPOSITORY,
	);
	return {
		repository,
		serverUrl: environment.SERVER_URL ?? environment.GITHUB_SERVER_URL,
		runId: validateRunId(environment.RUN_ID ?? environment.GITHUB_RUN_ID),
		sourceRunId: validateRunId(environment.SOURCE_RUN_ID),
		sourceHeadSha: validateCommitOid(environment.SOURCE_HEAD_SHA),
		headRepository: validateRepository(environment.SOURCE_HEAD_REPOSITORY),
		headRepositoryId: validateRepositoryId(environment.SOURCE_HEAD_REPOSITORY_ID),
		headBranch: validateHeadBranch(environment.SOURCE_HEAD_BRANCH),
		runCreatedAt: validateRunCreatedAt(environment.SOURCE_RUN_CREATED_AT),
		workflowPullRequests: parseWorkflowRunPullRequests(
			environment.SOURCE_PULL_REQUESTS,
		),
		sourceActor: parseTrustedActor(environment.SOURCE_ACTOR),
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
		repository: config.repository,
		headSha: config.sourceHeadSha,
		headRepository: config.headRepository,
		headRepositoryId: config.headRepositoryId,
		headBranch: config.headBranch,
		serverUrl: config.serverUrl,
		runId: config.runId,
		sourceRunId: config.sourceRunId,
		workflowPullRequests: config.workflowPullRequests,
		runCreatedAt: config.runCreatedAt,
		actor: config.sourceActor,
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
		`Published ${ARTIFACT_NAME} artifact #${result.artifactNumber} on ${config.repository}#${result.pullNumber}.`,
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
