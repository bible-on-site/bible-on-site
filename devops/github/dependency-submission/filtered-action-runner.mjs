import { spawn } from "node:child_process";
import path from "node:path";

/**
 * Runs a third-party node action's bundle in-process and filters its stdout
 * line by line before anything reaches the step log. Workflow commands are
 * interpreted by the runner from raw step output, so upstream `core.notice` /
 * cosmetic `core.warning` noise becomes real run annotations unless the lines
 * are demoted here first.
 *
 * Demotion policy (deliberately narrow — real signal must survive):
 * - every `::notice::` loses its command framing and is re-emitted as plain
 *   text (percent-decoded, so multi-line payloads stay readable in the log).
 *   These actions notice() progress chatter and the entire snapshot payload.
 * - `::warning::No package found for component in dependency graph …` is a
 *   documented upstream false positive: scanned project files are graph nodes
 *   but not packages (advanced-security/component-detection-dependency-
 *   submission-action#277). Demoted to plain text like the notices.
 * - everything else — errors, unknown warnings, group/output commands, plain
 *   output — passes through byte-identical.
 *
 * Inputs reach the child through the INPUT_* environment contract exactly as
 * the runner would set them; pass pairs as `--input name=value`. Hyphenated
 * input names keep their hyphens in the env key, matching @actions/core's
 * lookup (`INPUT_<NAME uppercased, spaces as underscores>` — hyphens intact).
 */

export function escapeDecode(text) {
	// @actions/core encodes % first, then CR/LF, so a single left-to-right
	// pass with the longest token first decodes unambiguously (%250A → %0A).
	return text.replace(/%25|%0D|%0A/g, (token) =>
		token === "%25" ? "%" : token === "%0D" ? "\r" : "\n",
	);
}

/** Splits a raw workflow-command line into { command, message } or null. */
export function parseCommand(line) {
	const match = /^::([a-zA-Z]+)(?:\s[^:]*)?::(.*)$/.exec(line);
	if (!match) {
		// Commands with properties use `::name prop=x::msg`; the regex above
		// already covers them, but a bare `::name::msg` must too.
		const bare = /^::([a-zA-Z]+)::(.*)$/.exec(line);
		if (!bare) return null;
		return { command: bare[1].toLowerCase(), message: bare[2] };
	}
	return { command: match[1].toLowerCase(), message: match[2] };
}

const NO_PACKAGE_NOISE = "No package found for component in dependency graph";

/**
 * The one decision point of the filter: given a raw child-output line, return
 * the lines to forward (empty array drops the line). Exported for tests.
 */
export function transformLine(line) {
	const parsed = parseCommand(line);
	if (!parsed) return [line];
	if (parsed.command === "notice") {
		return [escapeDecode(parsed.message)];
	}
	if (
		parsed.command === "warning" &&
		escapeDecode(parsed.message).startsWith(NO_PACKAGE_NOISE)
	) {
		return [escapeDecode(parsed.message)];
	}
	return [line];
}

/** Line-splitting transform over a stream chunk, keeping the tail partial. */
export function makeLineTransformer(write) {
	let tail = "";
	return {
		push(chunk) {
			const text = tail + chunk;
			const parts = text.split("\n");
			tail = parts.pop();
			for (const raw of parts) {
				const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
				for (const out of transformLine(line)) write(out);
			}
		},
		flush() {
			if (tail.length) {
				for (const out of transformLine(tail)) write(out);
				tail = "";
			}
		},
	};
}

export function inputEnvName(name) {
	return `INPUT_${name.replace(/ /g, "_").toUpperCase()}`;
}

export function buildChildEnv(baseEnv, inputs) {
	const env = { ...baseEnv };
	for (const [name, value] of Object.entries(inputs)) {
		env[inputEnvName(name)] = value;
	}
	return env;
}

function parseArgs(argv) {
	const args = { bundle: null, inputs: {} };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--input" && argv[i + 1]) {
			const eq = argv[i + 1].indexOf("=");
			if (eq === -1) throw new Error(`--input expects name=value, got: ${argv[i + 1]}`);
			args.inputs[argv[i + 1].slice(0, eq)] = argv[i + 1].slice(eq + 1);
			i++;
		} else if (!args.bundle) {
			args.bundle = argv[i];
		} else {
			throw new Error(`Unexpected argument: ${argv[i]}`);
		}
	}
	if (!args.bundle) throw new Error("Usage: filtered-action-runner.mjs <bundle.js> [--input name=value …]");
	return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith("filtered-action-runner.mjs");
if (isMain) {
	const { bundle, inputs } = parseArgs(process.argv.slice(2));
	const stdoutT = makeLineTransformer((line) => process.stdout.write(`${line}\n`));
	// Workflow commands are honored on either stream; filter both identically
	// while keeping each stream faithful for log readability.
	const stderrT = makeLineTransformer((line) => process.stderr.write(`${line}\n`));
	const child = spawn(process.execPath, [bundle], {
		env: buildChildEnv(process.env, inputs),
		stdio: ["ignore", "pipe", "pipe"],
	});
	let settled = false;
	const finish = (code) => {
		if (settled) return;
		settled = true;
		stdoutT.flush();
		stderrT.flush();
		// process.exit can truncate pipe-buffered writes; the child is gone and
		// no work remains, so the loop drains and exits with this code instead.
		process.exitCode = code;
	};
	child.stdout.on("data", (chunk) => stdoutT.push(chunk.toString("utf8")));
	child.stderr.on("data", (chunk) => stderrT.push(chunk.toString("utf8")));
	child.on("error", (error) => {
		process.stderr.write(`filtered-action-runner: failed to spawn action bundle: ${error.message}\n`);
		finish(1);
	});
	child.on("close", (code, signal) => {
		if (signal) {
			process.stderr.write(`filtered-action-runner: action bundle terminated by ${signal}\n`);
			finish(1);
			return;
		}
		finish(code ?? 1);
	});
}
