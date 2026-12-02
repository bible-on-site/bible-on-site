/**
 * Jest setup file for collecting SWC coverage instrumentation data.
 * This file is only used when MEASURE_COV=1 is set.
 *
 * The SWC coverage plugin instruments code to store coverage in global.__coverage__.
 * However, Jest reporters run in a separate process and can't access test globals directly.
 * We use this setup file to write coverage to a file after all tests complete.
 */

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
	CoverageAccumulator,
} = require("./tests/util/coverage/coverage-accumulator");

const accumulator = new CoverageAccumulator();

const COVERAGE_DIR = path.join(process.cwd(), ".coverage", "unit");

function coverageFile() {
	return path.join(
		COVERAGE_DIR,
		`istanbul-coverage-${process.env.JEST_WORKER_ID || "main"}-${process.pid}-${randomUUID()}.json`,
	);
}

function coverageDirectoryExists() {
	return fs.existsSync(COVERAGE_DIR); // nosemgrep -- fixed package-owned .coverage/unit directory
}

// Create the coverage directory if it doesn't exist
if (!coverageDirectoryExists()) {
	fs.mkdirSync(COVERAGE_DIR, { recursive: true }); // nosemgrep -- fixed package-owned .coverage/unit directory
}

function collectCoverage() {
	// Access the global coverage object that SWC's plugin creates
	// biome-ignore lint/suspicious/noShadowRestrictedNames: we need to use the exact global name to call its constructor
	const Function = (() => {}).constructor;
	// biome-ignore lint/suspicious/noShadowRestrictedNames: we need the real globalThis, not the one from the test environment
	const globalThis = new Function("return this")();
	accumulator.collect(globalThis.__coverage__);
}

// A fresh module instance replaces its coverage object. Capture each test's
// deltas before the next test reloads modules; do not count cumulative hits twice.
afterEach(collectCoverage);

// Write the accumulated suite coverage after all tests complete.
afterAll(() => {
	collectCoverage();
	const coverage = accumulator.coverage;

	if (coverage && Object.keys(coverage).length > 0) {
		console.log(
			`[jest.coverage-setup] Writing coverage for ${Object.keys(coverage).length} files`,
		);
		fs.writeFileSync(coverageFile(), JSON.stringify(coverage)); // nosemgrep -- shard filename is constrained to the package-owned coverage directory and UUID/worker pattern above
	} else {
		console.log("[jest.coverage-setup] No coverage data found");
	}
});
