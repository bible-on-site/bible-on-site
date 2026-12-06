import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	assemblePackageDir,
	packageLambda,
	verifyLambdaZip,
	zipPackageDir,
} from "./package-lambda.mts";

// Structural stand-in for the RDS truststore download: the network fetch is
// the one step a hermetic test cannot repeat, so the override path exercises
// everything after it.
const FIXTURE_PEM =
	"-----BEGIN CERTIFICATE-----\n" +
	"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=\n" +
	"-----END CERTIFICATE-----\n";

const HANDLER_SOURCE = path.resolve(
	import.meta.dirname,
	"../../../docs/aws/cloudformation/data-deploy/data-deploy-lambda.py",
);

function fixtureDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), "package-lambda-test-"));
}

function writeFixturePem(dir: string): string {
	const pem = path.join(dir, "fixture-ca.pem");
	fs.writeFileSync(pem, FIXTURE_PEM);
	return pem;
}

// The verification negatives only exercise zip structure and byte identity,
// so a hand-built tree with the three required root entries is enough; the
// real pip install runs once in the end-to-end test.
function fakePackageTree(dir: string): string {
	const packageDir = path.join(dir, "lambda-package");
	fs.mkdirSync(path.join(packageDir, "pymysql"), { recursive: true });
	fs.copyFileSync(HANDLER_SOURCE, path.join(packageDir, "index.py"));
	fs.writeFileSync(path.join(packageDir, "rds-ca.pem"), FIXTURE_PEM);
	fs.writeFileSync(path.join(packageDir, "pymysql", "__init__.py"), "");
	return packageDir;
}

describe("packageLambda", () => {
	it("builds a verified deployment zip with the handler, CA bundle and pymysql at the root", async () => {
		const dir = fixtureDir();
		try {
			const outZip = path.join(dir, "lambda.zip");
			await packageLambda(outZip, writeFixturePem(dir), () => {});

			assert.ok(fs.existsSync(outZip));
			// verifyLambdaZip already ran inside packageLambda; a corrupt or
			// misrooted archive would have thrown before returning.
			await assert.doesNotReject(verifyLambdaZip(outZip));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects a CA bundle that is not PEM before installing anything", async () => {
		const dir = fixtureDir();
		try {
			const bad = path.join(dir, "not-a-bundle.pem");
			fs.writeFileSync(bad, "this is not a certificate bundle");
			await assert.rejects(
				assemblePackageDir(dir, bad),
				/not a PEM certificate bundle/,
			);
			assert.ok(!fs.existsSync(path.join(dir, "lambda-package", "pymysql")));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects a zip whose index.py drifts from the checked-in handler", async () => {
		const dir = fixtureDir();
		try {
			const packageDir = fakePackageTree(dir);
			fs.appendFileSync(path.join(packageDir, "index.py"), "\n# tampered\n");
			const outZip = path.join(dir, "lambda.zip");
			await zipPackageDir(packageDir, outZip);
			await assert.rejects(
				verifyLambdaZip(outZip),
				/does not match the checked-in handler/,
			);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects an archive missing the pymysql connector", async () => {
		const dir = fixtureDir();
		try {
			const packageDir = fakePackageTree(dir);
			fs.rmSync(path.join(packageDir, "pymysql"), {
				recursive: true,
				force: true,
			});
			const outZip = path.join(dir, "lambda.zip");
			await zipPackageDir(packageDir, outZip);
			await assert.rejects(verifyLambdaZip(outZip), /pymysql\/__init__\.py/);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("accepts a hand-built tree with exactly the required root entries", async () => {
		const dir = fixtureDir();
		try {
			const outZip = path.join(dir, "lambda.zip");
			await zipPackageDir(fakePackageTree(dir), outZip);
			await assert.doesNotReject(verifyLambdaZip(outZip));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
