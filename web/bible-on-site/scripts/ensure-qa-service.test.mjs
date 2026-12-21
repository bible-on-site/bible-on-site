import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import {
	parseQaPort,
	qaServiceBinaryPath,
	resolveCargoTargetDir,
} from "./ensure-qa-service.mjs";

test("parseQaPort accepts the default and valid explicit ports", () => {
	assert.equal(parseQaPort(undefined), 3004);
	assert.equal(parseQaPort("3005"), 3005);
});

test("parseQaPort rejects ports outside the TCP range", () => {
	for (const raw of ["0", "65536", "not-a-port"]) {
		assert.equal(parseQaPort(raw), null);
	}
});

test("resolveCargoTargetDir defaults to the service-local target directory", () => {
	const serviceDir = resolve("service");
	assert.equal(
		resolveCargoTargetDir(serviceDir, undefined),
		resolve(serviceDir, "target"),
	);
});

test("resolveCargoTargetDir preserves an absolute cargo target override", () => {
	const serviceDir = resolve("service");
	const shared =
		process.platform === "win32" ? "C:\\shared\\cargo-target" : "/shared/cargo-target";
	assert.equal(resolveCargoTargetDir(serviceDir, shared), resolve(shared));
});

test("resolveCargoTargetDir normalizes an MSYS drive path on Windows", () => {
	const serviceDir = resolve("service");
	const resolved = resolveCargoTargetDir(serviceDir, "/c/shared/cargo-target");
	assert.equal(
		resolved,
		process.platform === "win32"
			? resolve("C:/shared/cargo-target")
			: resolve("/c/shared/cargo-target"),
	);
});

test("qaServiceBinaryPath uses the platform executable name", () => {
	assert.equal(
		qaServiceBinaryPath("/target", "win32"),
		resolve("/target", "release", "qa-service.exe"),
	);
	assert.equal(
		qaServiceBinaryPath("/target", "linux"),
		resolve("/target", "release", "qa-service"),
	);
});
