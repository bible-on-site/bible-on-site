import { appendFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function featureBandFor(major, minor, patch) {
	const featurePatch = Math.floor(Number(patch) / 100) * 100;
	return `${major}.${minor}.${featurePatch}`;
}

export function resolveDotnetToolchain(globalJson) {
	const sdk = globalJson?.sdk;
	const sdkVersion = sdk?.version;
	if (typeof sdkVersion !== "string" || sdkVersion.length === 0)
		throw new Error("global.json does not declare sdk.version");
	const match = /^(\d+)\.(\d+)\.(\d{3})$/.exec(sdkVersion);
	if (!match)
		throw new Error(`Unsupported .NET SDK version in global.json: ${sdkVersion}`);
	const featureBand = featureBandFor(match[1], match[2], match[3]);
	return Object.freeze({
		sdkVersion,
		featureBand,
	});
}

function isDecimalDigits(value) {
	if (value.length === 0) return false;
	for (const character of value)
		if (character < "0" || character > "9") return false;
	return true;
}

export function assertWorkloadSetInBand(workloadSet, featureBand) {
	const parts = workloadSet.split(".");
	if (
		parts.length !== 4 ||
		parts.some((part) => !isDecimalDigits(part)) ||
		parts[2].length !== 3
	)
		throw new Error(`Unsupported MAUI workload set version: ${workloadSet}`);
	if (featureBandFor(parts[0], parts[1], parts[2]) !== featureBand)
		throw new Error(
			`MAUI workload set ${workloadSet} does not belong to .NET SDK manifest band ${featureBand}`,
		);
}

export function verifyResolvedSdk(sdkVersion, resolvedVersion) {
	const message = `Resolved .NET SDK: ${resolvedVersion} (pinned: ${sdkVersion})`;
	if (resolvedVersion !== sdkVersion) throw new Error(message);
	return message;
}

export function toolchainValue(toolchain, name) {
	const values = {
		"sdk-version": toolchain.sdkVersion,
		sdkVersion: toolchain.sdkVersion,
		"feature-band": toolchain.featureBand,
		featureBand: toolchain.featureBand,
	};
	if (!Object.hasOwn(values, name))
		throw new Error(`Unknown toolchain value: ${name}`);
	return values[name];
}

function parseArgs(args) {
	const options = { globalJson: "global.json" };
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index];
		const value = () => {
			if (index + 1 >= args.length)
				throw new Error(`Missing value for ${arg}`);
			return args[++index];
		};
		if (arg === "--global-json") options.globalJson = value();
		else if (arg === "--github-output") options.githubOutput = value();
		else if (arg === "--value") options.value = value();
		else if (arg === "--verify-resolved") options.verifyResolved = true;
		else if (arg === "--validate-workload-set") options.validateWorkloadSet = value();
		else throw new Error(`Unknown argument: ${arg}`);
	}
	return options;
}

export function runCli(args, io = {}) {
	const options = parseArgs(args);
	const readFile = io.readFile ?? readFileSync;
	const globalJson = JSON.parse(readFile(options.globalJson, "utf8"));
	const toolchain = resolveDotnetToolchain(globalJson);
	if (options.validateWorkloadSet)
		assertWorkloadSetInBand(options.validateWorkloadSet, toolchain.featureBand);

	if (options.verifyResolved) {
		const spawn = io.spawn ?? spawnSync;
		const resolved = spawn("dotnet", ["--version"], { encoding: "utf8" });
		if (resolved.error) throw resolved.error;
		if (resolved.status !== 0)
			throw new Error(
				`dotnet --version failed with exit code ${resolved.status}: ${resolved.stderr.trim()}`,
			);
		console.log(
			verifyResolvedSdk(toolchain.sdkVersion, resolved.stdout.trim()),
		);
	}

	if (options.githubOutput) {
		const appendFile = io.appendFile ?? appendFileSync;
		appendFile(
			options.githubOutput,
			`sdk-version=${toolchain.sdkVersion}\nfeature-band=${toolchain.featureBand}\n`,
		);
	}
	if (options.value) console.log(toolchainValue(toolchain, options.value));
	if (
		!options.githubOutput &&
		!options.value &&
		!options.verifyResolved &&
		!options.validateWorkloadSet
	)
		console.log(JSON.stringify(toolchain));
	return toolchain;
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	try {
		runCli(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	}
}
