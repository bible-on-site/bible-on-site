#!/usr/bin/env node
// Builds the static migration dashboard from docs/app/spec and docs/app/migration.
// Usage: node build.mjs [--out <dir>] | --accept
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PLATFORMS = [
	{ id: "android", label: "Android / Kotlin", issue: 4169 },
	{ id: "ios", label: "iOS / Swift", issue: 4170 },
];
export const STATUSES = ["unassessed", "in-progress", "implemented", "verified"];

const REPO_URL = "https://github.com/bible-on-site/bible-on-site";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SPEC_DIR = "docs/app/spec";
const DATA_DIR = "docs/app/migration";

export function parseSpec(markdown, file) {
	const lines = markdown.split("\n").map((line) => line.trimEnd());
	const heading = lines.find((line) => line.startsWith("# "));
	const criteria = [];
	let inSection = false;
	let current = null;
	for (const line of lines) {
		if (line.startsWith("## ")) {
			inSection = line === "## Acceptance criteria";
			current = null;
		} else if (!inSection) {
			continue;
		} else if (line.startsWith("- ")) {
			const colon = line.indexOf(":");
			const id = line.slice(2, colon);
			const number = Number(id.slice(3));
			if (colon < 0 || !id.startsWith("AC-") || !Number.isInteger(number)) {
				throw new Error(`${file}: malformed acceptance criterion "${line}"`);
			}
			if (criteria.some((criterion) => criterion.id === id)) {
				throw new Error(`${file}: duplicate ${id}`);
			}
			current = { id, text: line.slice(colon + 1).trim() };
			criteria.push(current);
		} else if (current && line.startsWith("  ")) {
			current.text += ` ${line.trim()}`;
		} else {
			current = null;
		}
	}
	const slug = file.slice(0, -".md".length);
	return { slug, title: heading ? heading.slice(2) : slug, criteria };
}

export function textHash(text) {
	const normalized = text.split(" ").filter(Boolean).join(" ");
	return createHash("sha256").update(normalized).digest("hex").slice(0, 12);
}

export function lockFor(specs) {
	return Object.fromEntries(
		specs.flatMap((spec) =>
			spec.criteria.map((criterion) => [
				`${spec.slug}#${criterion.id}`,
				textHash(criterion.text),
			]),
		),
	);
}

function checkEvidence(evidence, where) {
	for (const url of evidence) {
		if (!url.startsWith("https://")) {
			throw new Error(`${where}: evidence must be an https URL, got "${url}"`);
		}
	}
}

function checkStatus(status, where) {
	if (!STATUSES.includes(status)) {
		throw new Error(`${where}: unknown status "${status}"`);
	}
}

function checkPlatform(platform, where) {
	if (!PLATFORMS.some(({ id }) => id === platform)) {
		throw new Error(`${where}: unknown platform "${platform}"`);
	}
}

// Maps "spec#AC-n|platform" to the data entry, rejecting typos and overlaps.
function indexEntries(entries, known, name) {
	const index = new Map();
	for (const entry of entries) {
		for (const platform of entry.platforms) {
			checkPlatform(platform, name);
			for (const key of entry.criteria) {
				if (!known.has(key)) {
					throw new Error(`${name}: unknown criterion "${key}"`);
				}
				if (index.has(`${key}|${platform}`)) {
					throw new Error(`${name}: ${key} listed twice for ${platform}`);
				}
				index.set(`${key}|${platform}`, entry);
			}
		}
	}
	return index;
}

function emptyTotals() {
	return {
		applicable: 0,
		excluded: 0,
		verified: 0,
		implemented: 0,
		"in-progress": 0,
		unassessed: 0,
		missingEvidence: 0,
		needsReview: 0,
	};
}

function assess(state, change) {
	const { exclusion, entry } = state;
	if (exclusion) {
		return { excluded: exclusion.reason };
	}
	const status = entry?.status ?? "unassessed";
	const evidence = entry?.evidence ?? [];
	const missingEvidence =
		(status === "implemented" || status === "verified") && evidence.length === 0;
	// A "verified" claim only counts with evidence against the current wording.
	const counted =
		status === "verified" && (missingEvidence || change) ? "implemented" : status;
	return {
		status,
		counted,
		evidence,
		missingEvidence,
		needsReview: status === "verified" && Boolean(change),
		note: entry?.note,
		blocker: entry?.blocker,
	};
}

export function buildModel(specs, data, lock) {
	const current = new Set(Object.keys(lockFor(specs)));
	const removed = Object.keys(lock).filter((key) => !current.has(key));
	// Entries for removed criteria stay valid until the removal is accepted.
	const known = new Set([...current, ...removed]);
	for (const entry of data.progress) {
		checkStatus(entry.status, "progress");
		checkEvidence(entry.evidence ?? [], "progress");
	}
	const progress = indexEntries(data.progress, known, "progress");
	const exclusions = indexEntries(data.exclusions, known, "exclusions");
	const totals = Object.fromEntries(
		PLATFORMS.map(({ id }) => [id, emptyTotals()]),
	);
	const changes = { new: 0, changed: 0 };

	const rows = specs.map((spec) => {
		const specTotals = Object.fromEntries(
			PLATFORMS.map(({ id }) => [id, emptyTotals()]),
		);
		const criteria = spec.criteria.map((criterion) => {
			const key = `${spec.slug}#${criterion.id}`;
			let change = null;
			if (!(key in lock)) {
				change = "new";
			} else if (lock[key] !== textHash(criterion.text)) {
				change = "changed";
			}
			if (change) {
				changes[change] += 1;
			}
			const platforms = {};
			for (const { id } of PLATFORMS) {
				const result = assess(
					{
						exclusion: exclusions.get(`${key}|${id}`),
						entry: progress.get(`${key}|${id}`),
					},
					change,
				);
				platforms[id] = result;
				for (const sum of [specTotals[id], totals[id]]) {
					if (result.excluded) {
						sum.excluded += 1;
						continue;
					}
					sum.applicable += 1;
					sum[result.counted] += 1;
					sum.missingEvidence += result.missingEvidence ? 1 : 0;
					sum.needsReview += result.needsReview ? 1 : 0;
				}
			}
			return { ...criterion, change, platforms };
		});
		return { ...spec, criteria, totals: specTotals };
	});

	const gates = data.gates.map((gate) => {
		const platforms = {};
		for (const { id } of PLATFORMS) {
			const state = gate[id] ?? { status: "unassessed" };
			checkStatus(state.status, gate.title);
			checkEvidence(state.evidence ?? [], gate.title);
			platforms[id] = assess({ entry: state }, null);
		}
		return { title: gate.title, platforms };
	});

	return { specs: rows, totals, changes, removed, gates };
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(value) {
	return Array.from(String(value), (char) => HTML_ESCAPES[char] ?? char).join(
		"",
	);
}

class Markup {
	constructor(html) {
		this.html = html;
	}
}

// Everything that is not already Markup is escaped.
function render(node) {
	if (node instanceof Markup) return node.html;
	if (Array.isArray(node)) return node.map(render).join("");
	return escapeHtml(node ?? "");
}

function h(tag, attributes, ...children) {
	const attrs = Object.entries(attributes).map(([name, value]) =>
		[" ", name, '="', escapeHtml(value), '"'].join(""),
	);
	return new Markup(
		["<", tag, ...attrs, ">", render(children), "</", tag, ">"].join(""),
	);
}

// Joins the present parts with single spaces.
function spaced(parts) {
	return parts.filter(Boolean).flatMap((part, i) => (i ? [" ", part] : [part]));
}

function link(url, label) {
	return h("a", { href: url }, label);
}

function muted(text) {
	return h("span", { class: "muted" }, text);
}

function badge(label, kind) {
	return h("span", { class: kind ? `badge ${kind}` : "badge" }, label);
}

function evidenceLabel(url) {
	const parts = url.split("/");
	const kind = parts.at(-2);
	if (kind === "pull") return `PR #${parts.at(-1)}`;
	if (kind === "issues") return `issue #${parts.at(-1)}`;
	if (kind === "runs") return `run ${parts.at(-1)}`;
	return "evidence";
}

function percent(totals) {
	return totals.applicable
		? Math.floor((totals.verified * 100) / totals.applicable)
		: 0;
}

function score(totals) {
	if (!totals.applicable) return muted("n/a");
	return spaced([
		h("strong", {}, `${totals.verified}/${totals.applicable}`),
		[
			muted(`${percent(totals)}%`),
			h("progress", {
				max: totals.applicable,
				value: totals.verified,
				"aria-label": "verified",
			}),
		],
	]);
}

function stateDetails(result) {
	if (result.excluded) return [badge("excluded"), result.excluded];
	return [
		badge(result.counted, result.counted),
		result.needsReview && badge("needs re-verification", "warn"),
		result.missingEvidence && badge("missing evidence", "warn"),
		!result.missingEvidence &&
			result.evidence.length === 0 &&
			muted("no evidence yet"),
		...result.evidence.map((url) => link(url, evidenceLabel(url))),
		result.blocker && h("em", {}, "Blocker: ", result.blocker),
		result.note,
	];
}

function platformState(platform, result) {
	return h(
		"div",
		{ class: "state" },
		spaced([h("b", {}, platform.label), ...stateDetails(result)]),
	);
}

function platformStates(platforms) {
	return PLATFORMS.map((platform) =>
		platformState(platform, platforms[platform.id]),
	);
}

function criterionItem(spec, criterion) {
	const heading = spaced([
		h("b", {}, `${spec.slug} ${criterion.id}`),
		criterion.change && badge(criterion.change, "warn"),
		criterion.text,
	]);
	return h("li", {}, h("p", {}, heading), platformStates(criterion.platforms));
}

function specRows(spec, commit) {
	const source = `${REPO_URL}/blob/${commit}/${SPEC_DIR}/${spec.slug}.md`;
	const flagged = spec.criteria.filter((criterion) => criterion.change).length;
	const title = spaced([
		link(source, spec.title),
		flagged > 0 && badge(`${flagged} new/changed`, "warn"),
	]);
	const details = h(
		"details",
		{},
		h("summary", {}, `${spec.criteria.length} acceptance criteria`),
		h(
			"ul",
			{},
			spec.criteria.map((criterion) => criterionItem(spec, criterion)),
		),
	);
	return h(
		"tbody",
		{ id: spec.slug },
		h(
			"tr",
			{},
			h("th", { scope: "row" }, title),
			PLATFORMS.map(({ id }) => h("td", {}, score(spec.totals[id]))),
		),
		h("tr", {}, h("td", { colspan: PLATFORMS.length + 1 }, details)),
	);
}

function platformCard(platform, totals) {
	return h(
		"section",
		{ class: "card" },
		h(
			"h2",
			{},
			link(`${REPO_URL}/issues/${platform.issue}`, platform.label),
		),
		h("p", {}, score(totals)),
		h("p", {}, "Verified of applicable criteria."),
		h(
			"p",
			{},
			`${totals.implemented} implemented · ${totals["in-progress"]} in progress · ${totals.unassessed} unassessed`,
		),
		h(
			"p",
			{},
			`${totals.excluded} excluded · ${totals.missingEvidence} missing evidence · ${totals.needsReview} need re-verification`,
		),
	);
}

const STYLE = `
:root{color-scheme:light dark;--line:#8884;--muted:#777}
body{font:16px/1.45 system-ui,sans-serif;max-width:64rem;margin:0 auto;padding:1rem;overflow-wrap:anywhere}
h1{font-size:1.5rem;line-height:1.2}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr));gap:1rem}
.card{border:1px solid var(--line);border-radius:.5rem;padding:0 1rem 1rem}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{text-align:start;vertical-align:top;padding:.5rem .35rem}
thead th:first-child{width:44%}
tbody{border-top:1px solid var(--line)}
progress{display:block;width:100%;max-width:12rem}
summary{cursor:pointer;color:var(--muted)}
ul{padding-inline-start:1rem}
li{margin-bottom:1rem}
.state{margin:.25rem 0;padding-inline-start:.5rem;border-inline-start:3px solid var(--line)}
.muted{color:var(--muted)}
.badge{display:inline-block;border:1px solid currentColor;border-radius:1rem;padding:0 .5rem;font-size:.8rem}
.verified{color:#1a7f37}.implemented{color:#0969da}.in-progress{color:#9a6700}.warn{color:#cf222e}
`;

export function renderHtml(model, meta) {
	const updated = h("time", { datetime: meta.updated }, meta.updated);
	const header = h(
		"header",
		{},
		h("h1", {}, "Native app migration dashboard"),
		h(
			"p",
			{},
			"How far along is each native app, and what is still missing? Only verified acceptance criteria count toward completion.",
		),
		h(
			"p",
			{ class: "muted" },
			"Source commit ",
			link(`${REPO_URL}/commit/${meta.commit}`, meta.commit.slice(0, 9)),
			" · last updated ",
			updated,
			" · ",
			link(
				`${REPO_URL}/blob/${meta.commit}/${DATA_DIR}/README.md`,
				"how to update",
			),
		),
	);
	const gates = model.gates.map((gate) =>
		h(
			"li",
			{},
			h("p", {}, h("b", {}, gate.title)),
			platformStates(gate.platforms),
		),
	);
	const columns = ["Spec", ...PLATFORMS.map(({ label }) => label)];
	const main = h(
		"main",
		{},
		h(
			"div",
			{ class: "cards" },
			PLATFORMS.map((platform) =>
				platformCard(platform, model.totals[platform.id]),
			),
		),
		h("h2", {}, "Release and store cutover readiness"),
		h(
			"p",
			{},
			"Tracked separately from feature coverage. Trimming MAUI to Windows only (",
			link(`${REPO_URL}/issues/4171`, "#4171"),
			") waits for both cutovers to be verified.",
		),
		h("ul", {}, gates),
		h("h2", {}, "Specs"),
		h(
			"p",
			{},
			`${model.changes.new} new and ${model.changes.changed} changed criteria since the last review.`,
		),
		model.removed.length > 0
			? h(
					"p",
					{ class: "warn" },
					`Removed since last review: ${model.removed.join(", ")}`,
				)
			: null,
		h(
			"table",
			{},
			h(
				"thead",
				{},
				h(
					"tr",
					{},
					columns.map((column) => h("th", { scope: "col" }, column)),
				),
			),
			model.specs.map((spec) => specRows(spec, meta.commit)),
		),
	);
	const head = h(
		"head",
		{},
		new Markup('<meta charset="utf-8">'),
		new Markup(
			'<meta name="viewport" content="width=device-width,initial-scale=1">',
		),
		h("title", {}, "Bible On Site - native app migration"),
		h("style", {}, new Markup(STYLE)),
	);
	const page = h("html", { lang: "en" }, head, h("body", {}, header, main));
	return ["<!doctype html>", page.html, ""].join("\n");
}

export function loadSpecs(root) {
	const dir = join(root, SPEC_DIR);
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md") && file !== "README.md")
		.sort()
		.map((file) => parseSpec(readFileSync(join(dir, file), "utf8"), file));
}

function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

export function main(args, root = ROOT) {
	const specs = loadSpecs(root);
	const lockPath = join(root, DATA_DIR, "criteria.lock.json");
	if (args.includes("--accept")) {
		writeFileSync(lockPath, `${JSON.stringify(lockFor(specs), null, "\t")}\n`);
		return lockPath;
	}
	const model = buildModel(
		specs,
		readJson(join(root, DATA_DIR, "progress.json")),
		readJson(lockPath),
	);
	const [commit, updated] = execFileSync(
		"git",
		["log", "-1", "--format=%H%n%cI"],
		{ cwd: root, encoding: "utf8" },
	)
		.trim()
		.split("\n");
	const flag = args.indexOf("--out");
	const out =
		flag < 0
			? join(root, "devops/migration-dashboard/dist", "index.html")
			: join(args[flag + 1], "index.html");
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, renderHtml(model, { commit, updated }));
	return out;
}

if (import.meta.main) {
	console.log(main(process.argv.slice(2)));
}
