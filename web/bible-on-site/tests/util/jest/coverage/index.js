const { CoverageReport } = require("monocart-coverage-reports");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
	mergeIstanbulCoverage,
} = require("../../coverage/merge-istanbul-coverage");

// ESM sanitize-coverage module - loaded dynamically since this is CommonJS
let sanitizeCoverageModule = null;

const COVERAGE_DIR = path.join(process.cwd(), ".coverage", "unit");
const LEGACY_COVERAGE_FILE = "istanbul-coverage.json";
const COVERAGE_SHARD_PATTERN = /^istanbul-coverage-.+\.json$/;

function coverageFileExists(file) {
	return fs.existsSync(file); // nosemgrep -- coverage shard path constrained by coverageFile()/listCoverageFiles to the package-owned coverage directory
}

function readCoverageFile(file) {
	return fs.readFileSync(file, "utf8"); // nosemgrep -- coverage shard path constrained by coverageFile()/listCoverageFiles to the package-owned coverage directory
}

function removeCoverageFile(file) {
	fs.unlinkSync(file); // nosemgrep -- coverage shard path constrained by coverageFile()/listCoverageFiles to the package-owned coverage directory
}

function listCoverageFiles() {
	if (!coverageFileExists(COVERAGE_DIR)) {
		return [];
	}
	// Fixed package-owned coverage directory.
	const entries = fs.readdirSync(COVERAGE_DIR); // nosemgrep -- fixed package-owned .coverage/unit directory
	return entries
		.filter(
			(file) =>
				file === LEGACY_COVERAGE_FILE || COVERAGE_SHARD_PATTERN.test(file),
		)
		.sort()
		.map((file) => path.join(COVERAGE_DIR, file));
}

/**
 * Custom Jest reporter that collects coverage from SWC's coverage instrumentation plugin.
 * This uses the same `swc-plugin-coverage-instrument` as Next.js, ensuring consistent
 * branch line mappings between unit and e2e tests.
 *
 * The coverage data is written to a file by jest.coverage-setup.js after tests complete,
 * and this reporter reads it to generate the LCOV report.
 */
class MonocartCoverageReporter {
	constructor(globalConfig, reporterOptions) {
		this.globalConfig = globalConfig;
		this.reporterOptions = reporterOptions;
	}

	onRunStart() {
		// Unique shard names survive interrupted runs. Remove stale shards before
		// workers start so only the current run contributes coverage.
		for (const coverageFile of listCoverageFiles()) {
			removeCoverageFile(coverageFile);
		}
	}

	// biome-ignore lint/correctness/noUnusedFunctionParameters: framework required function signature
	async onRunComplete(testContexts, results) {
		// Load ESM sanitize-coverage module (dynamic import required from CommonJS)
		if (!sanitizeCoverageModule) {
			const modulePath = path.resolve(
				__dirname,
				"../../coverage/sanitize-coverage.mjs",
			);
			sanitizeCoverageModule = await import(pathToFileURL(modulePath).href);
		}
		const sanitizeCoverage =
			sanitizeCoverageModule.sanitizeCoverage ||
			sanitizeCoverageModule.default?.sanitizeCoverage ||
			sanitizeCoverageModule.default;

		// Read the isolated coverage shards written by jest.coverage-setup.js.
		const coverageFiles = listCoverageFiles();
		if (coverageFiles.length === 0) {
			console.warn(
				`[MonocartCoverageReporter] Coverage files not found in: ${COVERAGE_DIR}`,
			);
			return;
		}

		let coverageData = {};
		for (const coverageFile of coverageFiles) {
			const suiteCoverage = JSON.parse(readCoverageFile(coverageFile));
			coverageData = mergeIstanbulCoverage(coverageData, suiteCoverage);
		}

		if (!coverageData || Object.keys(coverageData).length === 0) {
			console.warn("[MonocartCoverageReporter] No coverage data in file");
			return;
		}

		console.log(
			`[MonocartCoverageReporter] Processing coverage for ${Object.keys(coverageData).length} files`,
		);

		sanitizeCoverage(coverageData);

		const coverageReport = new CoverageReport(this.reporterOptions);
		coverageReport.cleanCache();
		await coverageReport.add(coverageData);
		await coverageReport.generate();

		// Fixes path formatting in LCOV files for Windows paths
		const lcovPath = ".coverage/unit/lcov.info";
		if (fs.existsSync(lcovPath)) {
			const content = fs.readFileSync(lcovPath, "utf8");
			// TODO: support any drive letter, not just C:
			const fixedContent = content.replace(/SF:C\\/g, "SF:C:\\");
			fs.writeFileSync(lcovPath, fixedContent);
		}

		// Clean up the intermediate coverage shards.
		for (const coverageFile of coverageFiles) {
			if (coverageFileExists(coverageFile)) {
				removeCoverageFile(coverageFile);
			}
		}
	}
}

module.exports = MonocartCoverageReporter;
