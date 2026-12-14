/**
 * Packages the bible-on-site-db-populator Lambda zip from the checked-in
 * dual-contract handler (docs/aws/cloudformation/data-deploy/).
 *
 * Cross-platform replacement for the unix-only procedure in the handler
 * docstring: the operator workstation is Windows, which has no `zip` — and
 * manual packaging mistakes are what the verified artifact layout prevents.
 * Python is already required for pip, so archiving reuses it; no dependency
 * is added. Everything here runs without AWS access — the only live step
 * left after packaging is `aws lambda update-function-code` itself
 * (procedure: devops/deploy/README.md, "db-populator redeploy").
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const CA_BUNDLE_URL =
	"https://truststore.pki.rds.amazonaws.com/il-central-1/il-central-1-bundle.pem";

const CLOUDFORMATION_DIR = path.resolve(
	import.meta.dirname,
	"../../../docs/aws/cloudformation/data-deploy",
);
const HANDLER_SOURCE = path.join(CLOUDFORMATION_DIR, "data-deploy-lambda.py");
const REQUIREMENTS = path.join(CLOUDFORMATION_DIR, "requirements.txt");

let pythonCommand: string | null = null;

async function python(): Promise<string> {
	if (pythonCommand) return pythonCommand;
	for (const candidate of ["python", "python3"]) {
		try {
			// pip is the actual requirement — packaging cannot proceed without it.
			await run(candidate, ["-m", "pip", "--version"]);
			pythonCommand = candidate;
			return candidate;
		} catch {
			// try the next interpreter name
		}
	}
	throw new Error(
		"No python interpreter with pip found on PATH (tried python, python3)",
	);
}

function run(
	command: string,
	args: string[],
	cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(command, args, { cwd });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk;
		});
		child.on("error", rejectPromise);
		child.on("close", (code) => {
			if (code === 0) {
				resolvePromise({ stdout, stderr });
			} else {
				rejectPromise(
					new Error(
						`${command} ${args.join(" ")} exited with code ${code}:\n${stderr || stdout}`,
					),
				);
			}
		});
	});
}

async function runPython(args: string[], cwd?: string) {
	return run(await python(), args, cwd);
}

function assertPemBundle(content: string, origin: string): void {
	if (
		!content.startsWith("-----BEGIN CERTIFICATE-----") ||
		!content.includes("-----END CERTIFICATE-----")
	) {
		throw new Error(
			`${origin} is not a PEM certificate bundle; refusing to package it as rds-ca.pem`,
		);
	}
}

/**
 * Installs the pinned requirements and the handler into a fresh package
 * directory inside buildDir, laid out exactly as the Lambda zip root must be:
 * index.py, rds-ca.pem and the pymysql package side by side.
 * caBundlePath overrides the download — offline rehearsals and tests only;
 * the real artifact always uses the RDS truststore bundle for il-central-1.
 */
export async function assemblePackageDir(
	buildDir: string,
	caBundlePath?: string,
): Promise<string> {
	const packageDir = path.join(buildDir, "lambda-package");
	fs.mkdirSync(packageDir, { recursive: true });

	// Resolve the CA bundle first: a bad override or unreachable truststore
	// must fail before the slower pip install.
	let bundle: string;
	if (caBundlePath) {
		bundle = fs.readFileSync(caBundlePath, "utf-8");
		assertPemBundle(bundle, caBundlePath);
	} else {
		const response = await fetch(CA_BUNDLE_URL);
		if (!response.ok) {
			throw new Error(
				`RDS CA bundle download failed: HTTP ${response.status} from ${CA_BUNDLE_URL}`,
			);
		}
		bundle = await response.text();
		assertPemBundle(bundle, CA_BUNDLE_URL);
	}

	await runPython([
		"-m",
		"pip",
		"install",
		"--requirement",
		REQUIREMENTS,
		"--target",
		packageDir,
		"--quiet",
	]);

	fs.copyFileSync(HANDLER_SOURCE, path.join(packageDir, "index.py"));
	fs.writeFileSync(path.join(packageDir, "rds-ca.pem"), bundle);

	return packageDir;
}

/** Archives the package directory contents at the zip root (no parent prefix). */
export async function zipPackageDir(
	packageDir: string,
	outZip: string,
): Promise<void> {
	// shutil.make_archive always appends the format extension itself.
	const baseName = outZip.replace(/\.zip$/i, "");
	await runPython([
		"-c",
		"import shutil, sys; shutil.make_archive(sys.argv[1], 'zip', sys.argv[2])",
		baseName,
		packageDir,
	]);
	if (!fs.existsSync(outZip)) {
		throw new Error(`zip creation did not produce ${outZip}`);
	}
}

type ZipInspection = {
	names: string[];
	index_sha256: string | null;
};

async function inspectZip(zipPath: string): Promise<ZipInspection> {
	const script = [
		"import json, sys, zipfile",
		"from hashlib import sha256",
		"archive = zipfile.ZipFile(sys.argv[1])",
		"names = archive.namelist()",
		"index = archive.read('index.py') if 'index.py' in names else None",
		"print(json.dumps({'names': names, 'index_sha256': sha256(index).hexdigest() if index else None}))",
	].join("; ");
	const { stdout } = await runPython(["-c", script, zipPath]);
	return JSON.parse(stdout.trim().split("\n").pop() ?? "") as ZipInspection;
}

function sha256File(filePath: string): string {
	return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

/**
 * Structural verification of the artifact that update-function-code receives:
 * the handler at the zip root byte-identical to the checked-in source, the
 * RDS CA bundle beside it, and the pymysql connector importable at the root.
 */
export async function verifyLambdaZip(zipPath: string): Promise<void> {
	const inspection = await inspectZip(zipPath);
	for (const required of ["index.py", "rds-ca.pem", "pymysql/__init__.py"]) {
		if (!inspection.names.includes(required)) {
			throw new Error(`${zipPath} is missing required root entry ${required}`);
		}
	}
	const sourceHash = sha256File(HANDLER_SOURCE);
	if (inspection.index_sha256 !== sourceHash) {
		throw new Error(
			`${zipPath} index.py does not match the checked-in handler ${HANDLER_SOURCE}`,
		);
	}
	// Zip-root leakage of the build directory shape breaks index.handler resolution.
	if (inspection.names.some((name) => name.startsWith("lambda-package"))) {
		throw new Error(`${zipPath} entries must sit at the zip root, not under a parent`);
	}
}

export async function packageLambda(
	outZip: string,
	caBundlePath?: string,
	info: (message: string) => void = console.info,
): Promise<void> {
	const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), "db-populator-package-"));
	try {
		info("Installing the pinned Lambda requirements with pip...");
		const packageDir = await assemblePackageDir(buildDir, caBundlePath);
		info("Archiving the deployment zip...");
		await zipPackageDir(packageDir, outZip);
		await verifyLambdaZip(outZip);
		info(`Verified deployment artifact: ${path.resolve(outZip)}`);
	} finally {
		fs.rmSync(buildDir, { recursive: true, force: true });
	}
}

function parseArgs(argv: string[]): { outZip: string; caBundle?: string } {
	let outZip = "lambda.zip";
	let caBundle: string | undefined;
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (arg === "--out" && argv[index + 1]) {
			outZip = argv[++index];
		} else if (arg === "--ca-bundle" && argv[index + 1]) {
			caBundle = argv[++index];
		} else {
			throw new Error(
				`Unknown or incomplete argument: ${arg}\n` +
					"Usage: node package-lambda.mts [--out lambda.zip] [--ca-bundle bundle.pem]",
			);
		}
	}
	return { outZip, caBundle };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const { outZip, caBundle } = parseArgs(process.argv.slice(2));
	await packageLambda(outZip, caBundle);
}
