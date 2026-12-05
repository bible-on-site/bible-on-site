import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ISR_TELEMETRY_EVENT } from "../isr-telemetry.mjs";

export function parseIsrLog(input) {
	const text = input.trimStart();
	// AWS CLI's --query 'events[].message' returns a JSON array of strings.
	const messages = text.startsWith("[")
		? JSON.parse(text)
		: text.split(/\r?\n/);
	return messages
		.filter((line) => line.includes(`"${ISR_TELEMETRY_EVENT}"`))
		.map((line) => JSON.parse(line))
		.filter((record) => record.event === ISR_TELEMETRY_EVENT);
}

function summarizeCohort() {
	return {
		publications: 0,
		publishedTags: 0,
		regenerations: 0,
		regenerationElapsedMs: 0,
	};
}

function cohortOf(publication) {
	if (!publication) return "unmatched";
	if (publication.mode === "queued") return "queuedFlushes";
	return publication.queueEligible ? "immediateEdits" : "immediateExceptions";
}

function validateRecord(record) {
	const at = Date.parse(record.at);
	const validBase =
		Number.isFinite(at) &&
		typeof record.processId === "string" &&
		Number.isSafeInteger(record.sequence) &&
		record.sequence > 0 &&
		typeof record.publicationId === "string" &&
		/^[1-9]\d*$/.test(record.publicationId);
	if (validBase && record.type === "invalidation") {
		if (
			(record.mode === "immediate" || record.mode === "queued") &&
			typeof record.queueEligible === "boolean" &&
			Number.isSafeInteger(record.tagCount) &&
			record.tagCount >= 0
		) {
			return at;
		}
	}
	if (validBase && record.type === "regeneration") {
		if (
			(record.kind === "APP_PAGE" || record.kind === "PAGES") &&
			/^[0-9a-f]{64}$/.test(record.cacheKeyHash) &&
			Number.isFinite(record.elapsedMs) &&
			record.elapsedMs >= 0
		) {
			return at;
		}
	}
	throw new Error("Invalid ISR telemetry record");
}

function parseUtcBoundary(value, option) {
	// A calendar date has length 10. A UTC timestamp has length 20, or
	// 22 to 24 when it includes one to three fractional second digits.
	if (
		typeof value === "string" &&
		[10, 20, 22, 23, 24].includes(value.length)
	) {
		const date = new Date(value);
		if (Number.isFinite(date.getTime())) {
			const iso = date.toISOString();
			const canonical =
				value.length === 10
					? iso.slice(0, 10)
					: `${iso.slice(0, value.length - 1)}Z`;
			if (iso.length === 24 && value === canonical) return date;
		}
	}
	throw new Error(
		`${option} must be YYYY-MM-DD or an ISO UTC timestamp ending in Z`,
	);
}

function reportRange({ month, from, to }) {
	if (month === undefined && from !== undefined && to !== undefined) {
		const start = parseUtcBoundary(from, "--from");
		const end = parseUtcBoundary(to, "--to");
		if (end <= start) throw new Error("--to must be after --from");
		return { start, end };
	}
	if (month === undefined || from !== undefined || to !== undefined) {
		throw new Error("Use --month or both --from and --to");
	}
	if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(month)) {
		throw new Error("--month must be a UTC calendar month in YYYY-MM format");
	}
	const start = new Date(`${month}-01T00:00:00.000Z`);
	const end = new Date(start);
	end.setUTCMonth(end.getUTCMonth() + 1);
	return { start, end };
}

export function summarizeIsrMonth(
	records,
	{ month, from, to, batchMinutes = 1440 },
) {
	const { start, end } = reportRange({ month, from, to });
	const batchMs = batchMinutes * 60_000;
	if (
		!Number.isInteger(batchMinutes) ||
		batchMinutes < 1 ||
		!Number.isSafeInteger(batchMs)
	) {
		throw new Error(
			"--batch-minutes must be a positive whole number of minutes",
		);
	}
	const inMonth = (at) => at >= start.getTime() && at < end.getTime();
	const cohorts = {
		immediateEdits: summarizeCohort(),
		immediateExceptions: summarizeCohort(),
		queuedFlushes: summarizeCohort(),
		unmatched: summarizeCohort(),
	};
	const publications = new Map();
	const regenerations = [];
	const seen = new Set();
	let duplicateExportRecords = 0;
	for (const record of records) {
		const at = validateRecord(record);
		const eventKey = `${record.processId}:${record.sequence}`;
		if (seen.has(eventKey)) {
			duplicateExportRecords++;
			continue;
		}
		seen.add(eventKey);
		if (record.type === "invalidation") {
			if (publications.has(record.publicationId)) {
				throw new Error("More than one invalidation log for a publication ID");
			}
			publications.set(record.publicationId, { ...record, at });
			if (inMonth(at)) {
				const cohort = cohorts[cohortOf(record)];
				cohort.publications++;
				cohort.publishedTags += record.tagCount;
			}
		} else if (inMonth(at)) {
			regenerations.push(record);
		}
	}

	const shadowGroups = new Map();
	let distinctPublicationRegenerations = 0;
	for (const record of regenerations) {
		const publication = publications.get(record.publicationId);
		const cohortName = cohortOf(publication);
		const cohort = cohorts[cohortName];
		cohort.regenerations++;
		cohort.regenerationElapsedMs += record.elapsedMs;
		if (cohortName !== "immediateEdits") continue;

		const batch = Math.floor(publication.at / batchMs);
		const groupKey = [
			batch,
			record.processId,
			record.kind,
			record.cacheKeyHash,
		].join("/");
		let generations = shadowGroups.get(groupKey);
		if (!generations) {
			generations = new Set();
			shadowGroups.set(groupKey, generations);
		}
		if (!generations.has(record.publicationId)) {
			generations.add(record.publicationId);
			distinctPublicationRegenerations++;
		}
	}
	for (const cohort of Object.values(cohorts)) {
		cohort.regenerationElapsedMs =
			Math.round(cohort.regenerationElapsedMs * 1_000) / 1_000;
	}

	const potentiallyCoalesced =
		distinctPublicationRegenerations - shadowGroups.size;
	const observedRegenerations = cohorts.immediateEdits.regenerations;
	const hasImmediateData =
		observedRegenerations > 0 || cohorts.immediateEdits.publications > 0;
	return {
		month,
		startUtc: start.toISOString(),
		endUtcExclusive: end.toISOString(),
		duplicateExportRecords,
		cohorts,
		shadowBatch: {
			batchMinutes,
			observedRegenerations,
			distinctPublicationRegenerations,
			potentiallyCoalesced: hasImmediateData ? potentiallyCoalesced : null,
			projectedRegenerations: hasImmediateData
				? observedRegenerations - potentiallyCoalesced
				: null,
		},
	};
}

function main() {
	const { values } = parseArgs({
		options: {
			month: { type: "string" },
			from: { type: "string" },
			to: { type: "string" },
			"batch-minutes": { type: "string", default: "1440" },
			input: { type: "string" },
			help: { type: "boolean" },
		},
	});
	if (values.help) {
		console.log(
			"node scripts/isr-monthly-report.mjs (--month YYYY-MM | --from UTC --to UTC) [--batch-minutes 1440] [--input export.json]",
		);
		return;
	}
	const range = { month: values.month, from: values.from, to: values.to };
	reportRange(range);
	const records = parseIsrLog(readFileSync(values.input ?? 0, "utf8"));
	const report = summarizeIsrMonth(records, {
		...range,
		batchMinutes: Number(values["batch-minutes"]),
	});
	console.log(JSON.stringify(report, null, 2));
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	try {
		main();
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
